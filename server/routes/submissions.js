const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const dal = require('../services/dal');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
};

function hasValidImageMagicBytes(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, buf, 0, 12, 0);
    if (bytesRead < 4) return false;
    // PNG: 89 50 4E 47
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
    // WEBP: RIFF....WEBP
    if (
      bytesRead >= 12 &&
      buf.slice(0, 4).toString('ascii') === 'RIFF' &&
      buf.slice(8, 12).toString('ascii') === 'WEBP'
    ) {
      return true;
    }
    return false;
  } finally {
    fs.closeSync(fd);
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = MIME_TO_EXT[file.mimetype.toLowerCase()] || '.png';
    const safeName = `scan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
    cb(null, safeName);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (MIME_TO_EXT[file.mimetype?.toLowerCase()]) cb(null, true);
    else cb(new Error('Only PNG, JPG, or WEBP images are allowed.'));
  },
});

const INDIAN_MOBILE_PATTERN = /^[6-9]\d{9}$/;

function normalizeIndianMobile(raw) {
  const digits = String(raw || '').replace(/[\s\-()+]/g, '');
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  return digits;
}

function validateGrid(grid) {
  if (!Array.isArray(grid) || grid.length !== 9) return false;
  for (const row of grid) {
    if (!Array.isArray(row) || row.length !== 9) return false;
    for (const cell of row) {
      if (!Number.isInteger(cell) || cell < 0 || cell > 9) return false;
    }
  }
  return true;
}

router.get('/', requireAuth, async (req, res) => {
  try {
    const { round, status } = req.query;
    const query = {};
    if (round === '1' || round === '2' || round === '3') query.round = Number(round);
    if (status) query.status = status;

    const submissions = await dal.submissions.find(query, { sort: { createdAt: -1 } });
    return res.json({ submissions });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/upload-image', requireAuth, upload.single('image'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No image file provided.' });
    if (!hasValidImageMagicBytes(req.file.path)) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'Invalid image file signature. Only real PNG, JPG, or WEBP files are accepted.' });
    }
    return res.json({ scanImageUrl: `/uploads/${req.file.filename}` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/', requireAuth, async (req, res) => {
  try {
    const {
      registerNumber,
      participantName,
      college,
      department,
      mobileNumber,
      questionId,
      assignmentId,
      recognizedGrid,
      confidenceGrid,
      scanImageUrl,
      completionTimeSeconds,
      timeReliablyCaptured,
      ocrSummary,
      allowDuplicateOverride,
    } = req.body || {};

    if (!registerNumber || !participantName || !questionId || !recognizedGrid) {
      return res.status(400).json({
        error: 'registerNumber, participantName, questionId, and recognizedGrid are required.',
      });
    }

    const normMobile = normalizeIndianMobile(mobileNumber || '');
    if (normMobile && !INDIAN_MOBILE_PATTERN.test(normMobile)) {
      return res.status(400).json({
        error: 'Mobile Number must be a valid 10-digit Indian mobile number (starting with 6–9).',
      });
    }

    if (!validateGrid(recognizedGrid)) {
      return res.status(400).json({ error: 'recognizedGrid must be a valid 9x9 matrix of integers 0-9.' });
    }

    const question = await dal.questions.findOne({ questionId: String(questionId).trim() });
    if (!question) {
      return res.status(404).json({ error: `Question ID ${questionId} not found in Question Bank.` });
    }

    const reg = String(registerNumber).trim().toUpperCase();
    let matchedAssignment = null;
    if (assignmentId) {
      matchedAssignment = await dal.paperAssignments.findOne({ _id: assignmentId });
      if (!matchedAssignment) {
        return res.status(404).json({ error: 'Paper assignment not found.' });
      }
      if (
        String(matchedAssignment.questionId).toUpperCase() !== question.questionId ||
        Number(matchedAssignment.round) !== Number(question.round)
      ) {
        return res.status(400).json({
          error: `Assignment mismatch: expected ${matchedAssignment.questionId} (Round ${matchedAssignment.round}), got ${question.questionId} (Round ${question.round}).`,
        });
      }
      if (String(matchedAssignment.registerNumber).trim().toUpperCase() !== reg) {
        return res.status(403).json({
          error: `Participant mismatch: paper ${question.questionId} is assigned to ${matchedAssignment.registerNumber}, not ${reg}.`,
        });
      }
    } else {
      const existingAssignment = await dal.paperAssignments.findOne({ questionId: question.questionId });
      if (existingAssignment) {
        if (String(existingAssignment.registerNumber).trim().toUpperCase() !== reg) {
          return res.status(403).json({
            error: `Paper ${question.questionId} is assigned to ${existingAssignment.registerNumber}, not ${reg}.`,
          });
        }
        matchedAssignment = existingAssignment;
      }
    }

    const settings = (await dal.settings.findOne({ key: 'default' })) || {
      allowDuplicateSubmissions: false,
      lowConfidenceThreshold: 70,
    };

    // Prevent duplicate submissions for the same participant and round unless allowed
    const existingSub = await dal.submissions.findOne({
      registerNumber: reg,
      round: question.round,
    });

    if (existingSub && !settings.allowDuplicateSubmissions && !allowDuplicateOverride) {
      return res.status(409).json({
        error: `Duplicate submission blocked: ${reg} already has a submission for Round ${question.round}.`,
        duplicate: true,
      });
    }

    // Ensure participant record exists or create one automatically (Round 3 requires qualified tie participant)
    let participant = await dal.participants.findOne({ registerNumber: reg });
    if (question.round === 3) {
      if (!participant || participant.isEligible === false || !participant.qualifiedForRound3) {
        return res.status(403).json({
          error: `Participant ${reg} is not qualified for Round 3 tie resolution.`,
        });
      }
    }
    if (!participant) {
      participant = await dal.participants.create({
        name: String(participantName).trim(),
        registerNumber: reg,
        college: String(college || 'Sri Eshwar College of Engineering').trim(),
        department: String(department || 'General').trim(),
        phone: normMobile,
        mobileNumber: normMobile,
        roundAssigned: question.round,
      });
    } else if (normMobile && !participant.mobileNumber && !participant.phone) {
      participant = await dal.participants.findOneAndUpdate(
        { _id: participant._id },
        { $set: { mobileNumber: normMobile, phone: normMobile } }
      );
    }

    const confGrid = Array.isArray(confidenceGrid) && confidenceGrid.length === 9
      ? confidenceGrid
      : Array.from({ length: 9 }, () => Array(9).fill(100));

    const threshold = settings.lowConfidenceThreshold ?? 70;
    const lowConfidenceCells = [];
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        // Only flag non-given cells that have a recognized digit with low confidence
        if (question.puzzle[r][c] === 0 && recognizedGrid[r][c] !== 0 && confGrid[r][c] < threshold) {
          lowConfidenceCells.push({ row: r, col: c, confidence: confGrid[r][c] });
        }
      }
    }

    const status = lowConfidenceCells.length > 0 ? 'pending_verification' : 'verified';

    const created = await dal.submissions.create({
      participantId: participant._id,
      registerNumber: reg,
      participantName: participant.name,
      college: participant.college,
      department: participant.department,
      mobileNumber: normMobile || participant.mobileNumber || participant.phone || '',
      questionId: question.questionId,
      assignmentId: matchedAssignment?._id || '',
      round: question.round,
      recognizedGrid,
      confidenceGrid: confGrid,
      lowConfidenceCells,
      scanImageUrl: scanImageUrl || '',
      completionTimeSeconds: completionTimeSeconds != null ? Number(completionTimeSeconds) : null,
      timeReliablyCaptured: Boolean(timeReliablyCaptured),
      status,
      ocrSummary: ocrSummary || '',
    });

    await dal.auditLogs.create({
      action: 'CREATE_SUBMISSION',
      entityType: 'submission',
      entityId: created._id,
      adminEmail: req.admin.email,
      details: {
        registerNumber: reg,
        questionId: question.questionId,
        round: question.round,
        lowConfidenceCount: lowConfidenceCells.length,
      },
    });

    return res.status(201).json({ submission: created, lowConfidenceCells });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Manual correction of recognized grid and/or participant mobileNumber (audit-logged)
router.put('/:id/correct', requireAuth, async (req, res) => {
  try {
    const { recognizedGrid, completionTimeSeconds, timeReliablyCaptured, verify, mobileNumber } = req.body || {};
    const existing = await dal.submissions.findOne({ _id: req.params.id });
    if (!existing) return res.status(404).json({ error: 'Submission not found.' });

    if (!validateGrid(recognizedGrid)) {
      return res.status(400).json({ error: 'recognizedGrid must be a valid 9x9 matrix.' });
    }

    const hasMobileUpdate = mobileNumber !== undefined;
    const normMobile = hasMobileUpdate ? normalizeIndianMobile(mobileNumber) : undefined;
    if (hasMobileUpdate && normMobile && !INDIAN_MOBILE_PATTERN.test(normMobile)) {
      return res.status(400).json({
        error: 'Mobile Number must be a valid 10-digit Indian mobile number (starting with 6–9).',
      });
    }

    const changes = [];
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        if (existing.recognizedGrid[r][c] !== recognizedGrid[r][c]) {
          changes.push({
            row: r,
            col: c,
            from: existing.recognizedGrid[r][c],
            to: recognizedGrid[r][c],
          });
        }
      }
    }

    const prevHistory = Array.isArray(existing.correctionHistory) ? existing.correctionHistory : [];
    const stamp = new Date().toISOString();
    const newEntries = changes.map((ch) => ({ ...ch, by: req.admin.email, at: stamp }));

    const updated = await dal.submissions.findOneAndUpdate(
      { _id: req.params.id },
      {
        $set: {
          recognizedGrid,
          lowConfidenceCells: [],
          correctionHistory: [...prevHistory, ...newEntries],
          status: verify === false ? existing.status : 'verified',
          ...(completionTimeSeconds !== undefined ? { completionTimeSeconds } : {}),
          ...(timeReliablyCaptured !== undefined ? { timeReliablyCaptured } : {}),
          ...(hasMobileUpdate ? { mobileNumber: normMobile } : {}),
        },
      }
    );

    if (hasMobileUpdate && existing.participantId) {
      await dal.participants.findOneAndUpdate(
        { _id: existing.participantId },
        { $set: { mobileNumber: normMobile, phone: normMobile } }
      );
    }

    await dal.auditLogs.create({
      action: 'MANUAL_CORRECTION',
      entityType: 'submission',
      entityId: req.params.id,
      adminEmail: req.admin.email,
      details: {
        registerNumber: existing.registerNumber,
        questionId: existing.questionId,
        cellsChanged: changes.length,
        changes,
      },
    });

    return res.json({ submission: updated, cellsChanged: changes.length });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
