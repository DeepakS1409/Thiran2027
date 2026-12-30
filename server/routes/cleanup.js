const express = require('express');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const {
  Evaluation,
  Submission,
  Question,
  AnswerKey,
  Participant,
  PaperAssignment,
  CompetitionSession,
  CompetitionSettings,
  Admin,
  AuditLog,
} = require('../models');
const dal = require('../services/dal');
const db = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
const CONFIRM_TOKEN = 'DELETE_DEEPAK_01_R1';
const RESET_CONFIRM_TOKEN = 'RESET_ALL_COMPETITION_DATA';
const UPLOAD_DIR = path.resolve(__dirname, '..', 'uploads');

function listUploadImageFiles() {
  if (!fs.existsSync(UPLOAD_DIR)) return [];
  return fs.readdirSync(UPLOAD_DIR).filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
}

function isTransactionUnsupportedError(err) {
  const msg = String(err?.message || '');
  return (
    err?.code === 20 ||
    err?.codeName === 'IllegalOperation' ||
    msg.includes('Transaction numbers are only allowed on a replica set member or mongos')
  );
}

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

// Read-only audit of all competition data before a full fresh reset (SUPER_ADMIN only)
router.get('/competition-reset', async (_req, res) => {
  try {
    const [
      questions,
      answerKeys,
      participants,
      submissions,
      evaluations,
      paperAssignments,
      sessions,
      admins,
      settings,
      auditLogs,
    ] = await Promise.all([
      dal.questions.countDocuments({}),
      dal.answerKeys.countDocuments({}),
      dal.participants.countDocuments({}),
      dal.submissions.countDocuments({}),
      dal.evaluations.countDocuments({}),
      dal.paperAssignments.countDocuments({}),
      dal.sessions.countDocuments({}),
      dal.admins.countDocuments({}),
      dal.settings.countDocuments({}),
      dal.auditLogs.countDocuments({}),
    ]);

    const uploadFiles = listUploadImageFiles().length;
    const totalToDelete =
      questions +
      answerKeys +
      participants +
      submissions +
      evaluations +
      paperAssignments +
      sessions +
      uploadFiles;

    return res.json({
      readOnly: true,
      confirmTokenRequired: RESET_CONFIRM_TOKEN,
      totalToDelete,
      counts: {
        questions,
        answerKeys,
        participants,
        submissions,
        evaluations,
        paperAssignments,
        sessions,
        uploadFiles,
      },
      preservedCounts: {
        admins,
        settings,
        auditLogs,
      },
    });
  } catch {
    return res.status(500).json({ error: 'Failed to audit competition data.' });
  }
});

// Confirmed permanent reset of all competition data (SUPER_ADMIN only; preserves admins, settings, and audit logs)
router.post('/competition-reset', async (req, res) => {
  try {
    const { confirmToken } = req.body || {};
    if (confirmToken !== RESET_CONFIRM_TOKEN) {
      return res.status(400).json({
        error: `Explicit confirmation required. Provide confirmToken: "${RESET_CONFIRM_TOKEN}".`,
      });
    }

    const isAtlas = db.getDbMode() === 'mongodb-atlas' && mongoose.connection.readyState === 1;

    const deletedCounts = {
      questions: 0,
      answerKeys: 0,
      participants: 0,
      submissions: 0,
      evaluations: 0,
      paperAssignments: 0,
      sessions: 0,
      uploadFiles: 0,
    };

    const auditEntry = {
      action: 'COMPETITION_DATA_RESET',
      entityType: 'system',
      entityId: 'THIRAN_2027',
      adminEmail: req.admin.email,
      details: deletedCounts,
    };

    if (isAtlas) {
      const session = await mongoose.startSession();
      try {
        session.startTransaction();
        deletedCounts.questions = (await Question.deleteMany({}, { session })).deletedCount || 0;
        deletedCounts.answerKeys = (await AnswerKey.deleteMany({}, { session })).deletedCount || 0;
        deletedCounts.participants = (await Participant.deleteMany({}, { session })).deletedCount || 0;
        deletedCounts.submissions = (await Submission.deleteMany({}, { session })).deletedCount || 0;
        deletedCounts.evaluations = (await Evaluation.deleteMany({}, { session })).deletedCount || 0;
        deletedCounts.paperAssignments = (await PaperAssignment.deleteMany({}, { session })).deletedCount || 0;
        deletedCounts.sessions = (await CompetitionSession.deleteMany({}, { session })).deletedCount || 0;
        await CompetitionSettings.findOneAndUpdate(
          { key: 'default' },
          { $set: { round1TargetCount: 250, round2TargetCount: 150, updatedAt: new Date() } },
          { session }
        );
        await AuditLog.create([auditEntry], { session });
        await session.commitTransaction();
      } catch (txErr) {
        if (session.inTransaction()) {
          await session.abortTransaction().catch(() => {});
        }
        if (!isTransactionUnsupportedError(txErr)) {
          throw txErr;
        }
        deletedCounts.questions = (await Question.deleteMany({})).deletedCount || 0;
        deletedCounts.answerKeys = (await AnswerKey.deleteMany({})).deletedCount || 0;
        deletedCounts.participants = (await Participant.deleteMany({})).deletedCount || 0;
        deletedCounts.submissions = (await Submission.deleteMany({})).deletedCount || 0;
        deletedCounts.evaluations = (await Evaluation.deleteMany({})).deletedCount || 0;
        deletedCounts.paperAssignments = (await PaperAssignment.deleteMany({})).deletedCount || 0;
        deletedCounts.sessions = (await CompetitionSession.deleteMany({})).deletedCount || 0;
        await CompetitionSettings.findOneAndUpdate(
          { key: 'default' },
          { $set: { round1TargetCount: 250, round2TargetCount: 150, updatedAt: new Date() } }
        );
        await AuditLog.create(auditEntry);
      } finally {
        await session.endSession();
      }
    } else {
      deletedCounts.questions = (await dal.questions.deleteMany({})).deletedCount || 0;
      deletedCounts.answerKeys = (await dal.answerKeys.deleteMany({})).deletedCount || 0;
      deletedCounts.participants = (await dal.participants.deleteMany({})).deletedCount || 0;
      deletedCounts.submissions = (await dal.submissions.deleteMany({})).deletedCount || 0;
      deletedCounts.evaluations = (await dal.evaluations.deleteMany({})).deletedCount || 0;
      deletedCounts.paperAssignments = (await dal.paperAssignments.deleteMany({})).deletedCount || 0;
      deletedCounts.sessions = (await dal.sessions.deleteMany({})).deletedCount || 0;
      await dal.settings.findOneAndUpdate(
        { key: 'default' },
        { $set: { round1TargetCount: 250, round2TargetCount: 150, updatedAt: new Date().toISOString() } }
      );
      await dal.auditLogs.create(auditEntry);
    }

    const uploadFiles = listUploadImageFiles();
    for (const file of uploadFiles) {
      const fullPath = path.join(UPLOAD_DIR, file);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
        deletedCounts.uploadFiles++;
      }
    }

    const [preservedAdmins, preservedSettings, preservedAuditLogs] = await Promise.all([
      dal.admins.countDocuments({}),
      dal.settings.countDocuments({}),
      dal.auditLogs.countDocuments({}),
    ]);

    return res.json({
      message: 'All competition data permanently reset. Admin accounts, settings, and audit logs preserved.',
      deletedCounts,
      preservedCounts: {
        admins: preservedAdmins,
        settings: preservedSettings,
        auditLogs: preservedAuditLogs,
      },
    });
  } catch {
    return res.status(500).json({ error: 'Competition data reset failed.' });
  }
});

module.exports = router;
