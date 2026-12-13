const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dal = require('../services/dal');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// List all submissions enriched with evaluation & correction metadata
router.get('/submissions', requireAuth, requireRole('SUPER_ADMIN', 'STAFF'), async (_req, res) => {
  try {
    const [submissions, evaluations, logs] = await Promise.all([
      dal.submissions.find({}, { sort: { createdAt: -1 } }),
      dal.evaluations.find({}),
      dal.auditLogs.find({ action: 'MANUAL_CORRECTION' }),
    ]);

    const evalMap = new Map(evaluations.map((e) => [e.submissionId, e]));
    const corrCountMap = new Map();
    for (const l of logs) {
      corrCountMap.set(l.entityId, (corrCountMap.get(l.entityId) || 0) + 1);
    }

    const enriched = submissions.map((s) => {
      const ev = evalMap.get(s._id) || null;
      return {
        ...s,
        evaluation: ev,
        manualCorrectionsCount: corrCountMap.get(s._id) || 0,
      };
    });

    return res.json({ submissions: enriched });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Coordinator-only side-by-side verification payload (includes official answer key)
router.get('/submissions/:id', requireAuth, requireRole('SUPER_ADMIN', 'STAFF'), async (req, res) => {
  try {
    const submission = await dal.submissions.findOne({ _id: req.params.id });
    if (!submission) return res.status(404).json({ error: 'Submission not found.' });

    const [question, answerKey, evaluation, settings, logs] = await Promise.all([
      dal.questions.findOne({ questionId: submission.questionId }),
      dal.answerKeys.findOne({ questionId: submission.questionId }),
      dal.evaluations.findOne({ submissionId: submission._id }),
      dal.settings.findOne({ key: 'default' }),
      dal.auditLogs.find({ entityId: submission._id }, { sort: { timestamp: -1 } }),
    ]);

    const threshold = settings?.lowConfidenceThreshold ?? 70;
    const cellComparison = Array.from({ length: 9 }, () => Array(9).fill('unanswered'));

    if (answerKey) {
      for (let r = 0; r < 9; r++) {
        for (let c = 0; c < 9; c++) {
          const isGiven = question?.puzzle?.[r]?.[c] > 0;
          const ans = submission.recognizedGrid[r][c];
          const sol = answerKey.solution[r][c];
          const conf = submission.confidenceGrid?.[r]?.[c] ?? 100;

          if (!isGiven && ans !== 0 && conf < threshold) {
            cellComparison[r][c] = 'uncertain';
          } else if (ans === 0) {
            cellComparison[r][c] = 'unanswered';
          } else if (ans === sol) {
            cellComparison[r][c] = 'correct';
          } else {
            cellComparison[r][c] = 'incorrect';
          }
        }
      }
    }

    return res.json({
      submission,
      question,
      officialAnswerKey: answerKey ? answerKey.solution : null,
      evaluation,
      cellComparison,
      auditHistory: logs,
      lowConfidenceThreshold: threshold,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Pre-publish Result Verification Center integrity checks
router.get('/checks', requireAuth, requireRole('SUPER_ADMIN', 'STAFF'), async (_req, res) => {
  try {
    const [participants, submissions, evaluations, logs] = await Promise.all([
      dal.participants.find({}),
      dal.submissions.find({}),
      dal.evaluations.find({}),
      dal.auditLogs.find({ action: 'MANUAL_CORRECTION' }),
    ]);

    // 1. Duplicate participant records (by registerNumber or exact name+college+dept)
    const regCounts = new Map();
    const identityMap = new Map();
    const duplicateParticipants = [];
    const incompleteParticipants = [];

    for (const p of participants) {
      regCounts.set(p.registerNumber, (regCounts.get(p.registerNumber) || 0) + 1);
      const idKey = `${p.name.toLowerCase()}|${p.college.toLowerCase()}|${p.department.toLowerCase()}`;
      if (!identityMap.has(idKey)) identityMap.set(idKey, []);
      identityMap.get(idKey).push(p);

      if (!p.name || !p.registerNumber || !p.college || !p.department || p.department === 'General') {
        incompleteParticipants.push({
          _id: p._id,
          registerNumber: p.registerNumber,
          name: p.name,
          reason: 'Missing or generic department/college/name',
        });
      }
    }
    for (const [key, list] of identityMap.entries()) {
      if (list.length > 1) {
        duplicateParticipants.push({
          identity: key,
          count: list.length,
          registerNumbers: list.map((x) => x.registerNumber),
        });
      }
    }

    // 2. Duplicate submissions (same registerNumber + round)
    const subRoundMap = new Map();
    const evalSubIds = new Set(evaluations.map((e) => e.submissionId));
    const missingEvaluations = [];
    const imageHashMap = new Map();

    for (const s of submissions) {
      const key = `${s.registerNumber}-R${s.round}`;
      if (!subRoundMap.has(key)) subRoundMap.set(key, []);
      subRoundMap.get(key).push(s);

      if (!evalSubIds.has(s._id)) {
        missingEvaluations.push({
          submissionId: s._id,
          registerNumber: s.registerNumber,
          questionId: s.questionId,
          status: s.status,
        });
      }

      if (s.scanImageUrl) {
        const filePath = path.join(__dirname, '..', s.scanImageUrl.replace(/^\//, ''));
        if (fs.existsSync(filePath)) {
          const hash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
          if (!imageHashMap.has(hash)) imageHashMap.set(hash, []);
          imageHashMap.get(hash).push({
            submissionId: s._id,
            registerNumber: s.registerNumber,
            questionId: s.questionId,
          });
        }
      }
    }

    const duplicateSubmissions = [];
    for (const [key, list] of subRoundMap.entries()) {
      if (list.length > 1) {
        duplicateSubmissions.push({
          key,
          count: list.length,
          submissionIds: list.map((x) => x._id),
        });
      }
    }

    const identicalScanImages = [];
    for (const [hash, list] of imageHashMap.entries()) {
      if (list.length > 1) {
        identicalScanImages.push({
          hashPrefix: hash.slice(0, 12),
          count: list.length,
          note: 'Identical image file detected — review for accidental duplicate upload.',
          submissions: list,
        });
      }
    }

    const manuallyCorrected = logs.map((l) => ({
      submissionId: l.entityId,
      adminEmail: l.adminEmail,
      timestamp: l.timestamp || l.createdAt,
      details: l.details,
    }));

    return res.json({
      checks: {
        duplicateParticipants,
        duplicateSubmissions,
        missingEvaluations,
        identicalScanImages,
        manuallyCorrected,
        incompleteParticipants,
      },
      summary: {
        totalIssues:
          duplicateParticipants.length +
          duplicateSubmissions.length +
          missingEvaluations.length +
          identicalScanImages.length +
          incompleteParticipants.length,
        manualCorrectionsCount: manuallyCorrected.length,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
