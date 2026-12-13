const express = require('express');
const dal = require('../services/dal');
const { requireAuth, requireRole } = require('../middleware/auth');
const { getDbMode } = require('../config/db');

const router = express.Router();

router.get('/', requireAuth, async (req, res) => {
  try {
    let settings = await dal.settings.findOne({ key: 'default' });
    if (!settings) {
      settings = await dal.settings.create({
        key: 'default',
        competitionName: 'THIRAN 2027',
        institution: 'Sri Eshwar College of Engineering (SECE)',
        marksPerCorrectCell: 1,
        negativeMarksPerIncorrectCell: 0,
        maxScore: 81,
        allowDuplicateSubmissions: false,
        lowConfidenceThreshold: 70,
        round1TargetCount: 150,
        round2TargetCount: 100,
      });
    }
    return res.json({ settings, dbMode: getDbMode() });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.put('/', requireAuth, async (req, res) => {
  try {
    const allowed = [
      'competitionName',
      'institution',
      'marksPerCorrectCell',
      'negativeMarksPerIncorrectCell',
      'allowDuplicateSubmissions',
      'lowConfidenceThreshold',
      'round1TargetCount',
      'round2TargetCount',
    ];
    const patch = { updatedAt: new Date().toISOString() };
    for (const key of allowed) {
      if (req.body[key] !== undefined) patch[key] = req.body[key];
    }
    if (patch.marksPerCorrectCell !== undefined) {
      patch.maxScore = 81 * Number(patch.marksPerCorrectCell);
    }

    const updated = await dal.settings.findOneAndUpdate(
      { key: 'default' },
      { $set: patch },
      { upsert: true }
    );

    await dal.auditLogs.create({
      action: 'UPDATE_SETTINGS',
      entityType: 'settings',
      entityId: 'default',
      adminEmail: req.admin.email,
      details: patch,
    });

    return res.json({ settings: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/audit-logs', requireAuth, requireRole('SUPER_ADMIN'), async (req, res) => {
  try {
    const logs = await dal.auditLogs.find({}, { sort: { timestamp: -1 }, limit: 100 });
    return res.json({ logs });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/dashboard-overview', requireAuth, async (req, res) => {
  try {
    const [questions, participants, submissions, evaluations] = await Promise.all([
      dal.questions.find({}),
      dal.participants.find({}),
      dal.submissions.find({}, { sort: { createdAt: -1 } }),
      dal.evaluations.find({}, { sort: { evaluatedAt: -1 } }),
    ]);

    const r1Questions = questions.filter((q) => q.round === 1).length;
    const r2Questions = questions.filter((q) => q.round === 2).length;

    const r1Evals = evaluations.filter((e) => e.round === 1);
    const r2Evals = evaluations.filter((e) => e.round === 2);

    const avg = (arr, field) =>
      arr.length === 0 ? 0 : Math.round((arr.reduce((s, x) => s + (x[field] || 0), 0) / arr.length) * 10) / 10;

    return res.json({
      stats: {
        totalQuestions: questions.length,
        round1Questions: r1Questions,
        round2Questions: r2Questions,
        totalParticipants: participants.length,
        sheetsScanned: submissions.length,
        evaluationsCompleted: evaluations.length,
      },
      recentScans: submissions.slice(0, 6),
      recentEvaluations: evaluations.slice(0, 6),
      roundPerformance: [
        {
          round: 'Round 1 (Easy)',
          avgScore: avg(r1Evals, 'score'),
          avgCorrect: avg(r1Evals, 'correctCells'),
          avgIncorrect: avg(r1Evals, 'incorrectCells'),
          submissions: r1Evals.length,
        },
        {
          round: 'Round 2 (Medium)',
          avgScore: avg(r2Evals, 'score'),
          avgCorrect: avg(r2Evals, 'correctCells'),
          avgIncorrect: avg(r2Evals, 'incorrectCells'),
          submissions: r2Evals.length,
        },
      ],
      answerBreakdown: {
        correct: evaluations.reduce((s, e) => s + (e.correctCells || 0), 0),
        incorrect: evaluations.reduce((s, e) => s + (e.incorrectCells || 0), 0),
        missing: evaluations.reduce((s, e) => s + (e.missingCells || 0), 0),
      },
      dbMode: getDbMode(),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
