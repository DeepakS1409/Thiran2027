const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const dal = require('../services/dal');
const models = require('../models');
const db = require('../config/db');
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

const UPLOADS_DIR = path.resolve(__dirname, '..', 'uploads');

function resolveSafeUploadPath(scanImageUrl) {
  if (!scanImageUrl || typeof scanImageUrl !== 'string') return null;
  const normalized = scanImageUrl.trim();
  if (!normalized.startsWith('/uploads/')) return null;
  const fileName = path.basename(normalized);
  if (!fileName || fileName === '.' || fileName === '..') return null;
  const fullPath = path.resolve(UPLOADS_DIR, fileName);
  if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) return null;
  return fullPath;
}

function isTransactionUnsupportedError(err) {
  const msg = String(err?.message || '');
  return (
    err?.code === 20 ||
    err?.codeName === 'IllegalOperation' ||
    msg.includes('Transaction numbers are only allowed on a replica set member or mongos')
  );
}

// SUPER_ADMIN-only permanent deletion of a verification/submission record and linked evaluation/leaderboard data
router.delete('/submissions/:id', requireAuth, requireRole('SUPER_ADMIN'), async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ error: 'Submission ID is required.' });
    }

    const isAtlas = db.getDbMode() === 'mongodb-atlas';
    if (isAtlas && !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid submission ID format.' });
    }

    const submission = await dal.submissions.findOne({ _id: id });
    if (!submission) {
      return res.status(404).json({ error: 'Submission not found.' });
    }

    const submissionIdStr = String(submission._id);
    const linkedEvaluations = await dal.evaluations.find({ submissionId: submissionIdStr });
    const deletedEvaluationIds = linkedEvaluations.map((e) => String(e._id));

    const auditPayload = {
      action: 'DELETE_VERIFICATION_RECORD',
      entityType: 'submission',
      entityId: submissionIdStr,
      adminEmail: req.admin.email,
      details: {
        registerNumber: submission.registerNumber,
        participantName: submission.participantName,
        round: submission.round,
        questionId: submission.questionId,
        deletedEvaluationIds,
        deletedEvaluationCount: deletedEvaluationIds.length,
        scanImageUrl: submission.scanImageUrl || '',
      },
    };

    if (isAtlas) {
      const session = await mongoose.startSession();
      try {
        session.startTransaction();
        await models.Evaluation.deleteMany({ submissionId: submissionIdStr }, { session });
        const subDel = await models.Submission.deleteOne({ _id: submission._id }, { session });
        if (!subDel || subDel.deletedCount !== 1) {
          throw new Error('Failed to delete submission record.');
        }
        await models.AuditLog.create([auditPayload], { session });
        await session.commitTransaction();
      } catch (txErr) {
        if (session.inTransaction()) {
          await session.abortTransaction().catch(() => {});
        }
        if (!isTransactionUnsupportedError(txErr)) {
          throw txErr;
        }
        // Fallback only when MongoDB topology does not support transactions (e.g. standalone mongod)
        await models.Evaluation.deleteMany({ submissionId: submissionIdStr });
        await models.Submission.deleteOne({ _id: submission._id });
        await models.AuditLog.create(auditPayload);
      } finally {
        await session.endSession();
      }
    } else {
      await dal.evaluations.deleteMany({ submissionId: submissionIdStr });
      await dal.submissions.deleteOne({ _id: submissionIdStr });
      await dal.auditLogs.create(auditPayload);
    }

    // Safely remove uploaded scan file only after DB deletion succeeds and only if no other submission references it
    let scanImageDeleted = false;
    const safeUploadPath = resolveSafeUploadPath(submission.scanImageUrl);
    if (safeUploadPath && fs.existsSync(safeUploadPath)) {
      const remainingRefs = await dal.submissions.countDocuments({ scanImageUrl: submission.scanImageUrl });
      if (remainingRefs === 0) {
        fs.unlinkSync(safeUploadPath);
        scanImageDeleted = true;
      }
    }

    return res.json({
      message: `Deleted submission for ${submission.participantName} (${submission.registerNumber}, Round ${submission.round}) and ${deletedEvaluationIds.length} linked result record(s).`,
      deletedSubmissionId: submissionIdStr,
      deletedEvaluationIds,
      deletedEvaluationCount: deletedEvaluationIds.length,
      scanImageDeleted,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
