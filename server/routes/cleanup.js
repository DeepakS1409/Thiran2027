const express = require('express');
const mongoose = require('mongoose');
const { Evaluation, Submission, Question, AnswerKey, Admin, AuditLog } = require('../models');
const db = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
const CONFIRM_TOKEN = 'DELETE_DEEPAK_01_R1';

// All cleanup routes require authenticated SUPER_ADMIN
router.use(requireAuth, requireRole('SUPER_ADMIN'));

function ensureAtlasConnected(res) {
  if (db.getDbMode() !== 'mongodb-atlas' || mongoose.connection.readyState !== 1) {
    res.status(503).json({
      error: 'MongoDB Atlas is not connected. Cleanup is restricted to live Atlas connections.',
    });
    return false;
  }
  return true;
}

async function findMatchingRecords() {
  const matchedEvals = await Evaluation.find({
    round: 1,
    $or: [
      { registerNumber: '01' },
      { participantName: { $regex: '^deepak\\s*s$', $options: 'i' } },
    ],
  }).lean();

  const subIds = matchedEvals.map((e) => e.submissionId).filter(Boolean);
  const linkedSubs = subIds.length
    ? await Submission.find({ _id: { $in: subIds } }).lean()
    : [];

  return { matchedEvals, linkedSubs };
}

// Step 1: Read-only audit (returns exact IDs, collections, and counts; deletes nothing)
router.get('/test-leaderboard-entry', async (_req, res) => {
  try {
    if (!ensureAtlasConnected(res)) return;

    const { matchedEvals, linkedSubs } = await findMatchingRecords();
    const [totalEvals, totalQuestions, totalAnswerKeys, totalAdmins] = await Promise.all([
      Evaluation.countDocuments({}),
      Question.countDocuments({}),
      AnswerKey.countDocuments({}),
      Admin.countDocuments({}),
    ]);

    return res.json({
      readOnly: true,
      target: { participantName: 'Deepak S', registerNumber: '01', round: 1 },
      dataSource: {
        leaderboardEndpoint: 'GET /api/evaluations/leaderboard',
        primaryCollection: 'evaluations',
        linkedCollection: 'submissions',
      },
      matches: {
        evaluations: matchedEvals.map((e) => ({
          _id: e._id,
          collection: 'evaluations',
          participantName: e.participantName,
          registerNumber: e.registerNumber,
          round: e.round,
          score: e.score,
          maxScore: e.maxScore,
          approvedForPublish: e.approvedForPublish,
          submissionId: e.submissionId,
          questionId: e.questionId,
        })),
        submissions: linkedSubs.map((s) => ({
          _id: s._id,
          collection: 'submissions',
          participantName: s.participantName,
          registerNumber: s.registerNumber,
          round: s.round,
          questionId: s.questionId,
          status: s.status,
        })),
      },
      deletionCounts: {
        evaluations: matchedEvals.length,
        submissions: linkedSubs.length,
      },
      preservedCounts: {
        otherEvaluations: Math.max(0, totalEvals - matchedEvals.length),
        questions: totalQuestions,
        answerKeys: totalAnswerKeys,
        admins: totalAdmins,
      },
    });
  } catch {
    return res.status(500).json({ error: 'Read-only audit failed.' });
  }
});

// Step 2: Explicit confirmed deletion
router.post('/test-leaderboard-entry', async (req, res) => {
  try {
    if (!ensureAtlasConnected(res)) return;

    const { confirmToken, includeSubmission = true } = req.body || {};
    if (confirmToken !== CONFIRM_TOKEN) {
      return res.status(400).json({
        error: `Explicit confirmation required. Provide confirmToken: "${CONFIRM_TOKEN}".`,
      });
    }

    const { matchedEvals, linkedSubs } = await findMatchingRecords();
    if (matchedEvals.length === 0) {
      return res.status(404).json({ error: 'No matching Round 1 evaluation found for Deepak S (01).' });
    }

    const deletedEvaluationIds = [];
    for (const ev of matchedEvals) {
      await Evaluation.deleteOne({ _id: ev._id });
      deletedEvaluationIds.push(String(ev._id));
    }

    const deletedSubmissionIds = [];
    if (includeSubmission) {
      for (const sub of linkedSubs) {
        await Submission.deleteOne({ _id: sub._id });
        deletedSubmissionIds.push(String(sub._id));
      }
    }

    await AuditLog.create({
      action: 'CLEANUP_TEST_LEADERBOARD_ENTRY',
      entityType: 'evaluation',
      entityId: deletedEvaluationIds.join(','),
      adminEmail: req.admin.email,
      details: {
        targetRegisterNumber: '01',
        targetRound: 1,
        deletedEvaluationIds,
        deletedSubmissionIds,
      },
    });

    const [remainingEvaluations, preservedQuestions, preservedAnswerKeys, preservedAdmins] =
      await Promise.all([
        Evaluation.countDocuments({}),
        Question.countDocuments({}),
        AnswerKey.countDocuments({}),
        Admin.countDocuments({}),
      ]);

    return res.json({
      message: 'Test leaderboard entry removed safely.',
      deletedEvaluationIds,
      deletedSubmissionIds,
      verifiedCounts: {
        remainingEvaluations,
        preservedQuestions,
        preservedAnswerKeys,
        preservedAdmins,
      },
    });
  } catch {
    return res.status(500).json({ error: 'Targeted cleanup failed.' });
  }
});

module.exports = router;
