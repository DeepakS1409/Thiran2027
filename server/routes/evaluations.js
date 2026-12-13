const express = require('express');
const dal = require('../services/dal');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// Evaluate a submission against the private answer key
router.post('/evaluate/:submissionId', requireAuth, async (req, res) => {
  try {
    const { forceFinalize } = req.body || {};
    const submission = await dal.submissions.findOne({ _id: req.params.submissionId });
    if (!submission) return res.status(404).json({ error: 'Submission not found.' });

    // Never automatically finalize an evaluation when handwriting recognition confidence is low
    if (submission.lowConfidenceCells && submission.lowConfidenceCells.length > 0 && !forceFinalize) {
      return res.status(422).json({
        error: 'Low-confidence digits detected. Please verify and confirm the recognized grid before finalizing evaluation.',
        lowConfidenceCells: submission.lowConfidenceCells,
      });
    }

    const answerKey = await dal.answerKeys.findOne({ questionId: submission.questionId });
    if (!answerKey) {
      return res.status(404).json({ error: `Answer key not found for ${submission.questionId}.` });
    }

    const settings = (await dal.settings.findOne({ key: 'default' })) || {
      marksPerCorrectCell: 1,
      negativeMarksPerIncorrectCell: 0,
      maxScore: 81,
    };

    const marksPerCorrect = Number(settings.marksPerCorrectCell ?? 1);
    const negativeMarks = Number(settings.negativeMarksPerIncorrectCell ?? 0);

    let totalFilled = 0;
    let correctCells = 0;
    let incorrectCells = 0;
    let missingCells = 0;

    // Cell-by-cell status matrix ('correct' | 'incorrect' | 'missing') — does not expose solution values
    const cellStatusGrid = Array.from({ length: 9 }, () => Array(9).fill('missing'));

    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const ans = submission.recognizedGrid[r][c];
        const sol = answerKey.solution[r][c];
        if (ans === 0) {
          missingCells++;
          cellStatusGrid[r][c] = 'missing';
        } else {
          totalFilled++;
          if (ans === sol) {
            correctCells++;
            cellStatusGrid[r][c] = 'correct';
          } else {
            incorrectCells++;
            cellStatusGrid[r][c] = 'incorrect';
          }
        }
      }
    }

    const rawScore = correctCells * marksPerCorrect - incorrectCells * negativeMarks;
    const score = Math.max(0, Math.round(rawScore * 100) / 100);
    const maxScore = 81 * marksPerCorrect;

    const evalPayload = {
      submissionId: submission._id,
      participantId: submission.participantId,
      registerNumber: submission.registerNumber,
      participantName: submission.participantName,
      college: submission.college,
      department: submission.department,
      questionId: submission.questionId,
      round: submission.round,
      totalFilled,
      correctCells,
      incorrectCells,
      missingCells,
      score,
      maxScore,
      completionTimeSeconds: submission.completionTimeSeconds ?? null,
      timeReliablyCaptured: Boolean(submission.timeReliablyCaptured),
      status: 'Finalized',
      evaluatedBy: req.admin.email,
      evaluatedAt: new Date().toISOString(),
    };

    const evaluation = await dal.evaluations.findOneAndUpdate(
      { submissionId: submission._id },
      { $set: evalPayload },
      { upsert: true }
    );

    await dal.submissions.findOneAndUpdate(
      { _id: submission._id },
      { $set: { status: 'evaluated' } }
    );

    await dal.auditLogs.create({
      action: 'EVALUATE_SUBMISSION',
      entityType: 'evaluation',
      entityId: evaluation._id,
      adminEmail: req.admin.email,
      details: {
        registerNumber: submission.registerNumber,
        questionId: submission.questionId,
        score,
        correctCells,
        incorrectCells,
        missingCells,
      },
    });

    return res.json({ evaluation, cellStatusGrid });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Get sorted leaderboard
router.get('/leaderboard', requireAuth, async (req, res) => {
  try {
    const { round, search } = req.query;
    let items = await dal.evaluations.find({});

    if (round === '1' || round === '2') {
      items = items.filter((e) => Number(e.round) === Number(round));
    }

    if (search) {
      const s = String(search).trim().toLowerCase();
      items = items.filter(
        (e) =>
          e.participantName.toLowerCase().includes(s) ||
          e.registerNumber.toLowerCase().includes(s) ||
          (e.college || '').toLowerCase().includes(s) ||
          (e.questionId || '').toLowerCase().includes(s)
      );
    }

    // Sort: Highest score first, then manual tieBreakRank (if set), then completion time (if reliably captured)
    items.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;

      const aTie = a.tieBreakRank ?? Number.MAX_SAFE_INTEGER;
      const bTie = b.tieBreakRank ?? Number.MAX_SAFE_INTEGER;
      if (aTie !== bTie) return aTie - bTie;

      const aTimeOk = a.timeReliablyCaptured && a.completionTimeSeconds != null;
      const bTimeOk = b.timeReliablyCaptured && b.completionTimeSeconds != null;
      if (aTimeOk && bTimeOk && a.completionTimeSeconds !== b.completionTimeSeconds) {
        return a.completionTimeSeconds - b.completionTimeSeconds;
      }

      return new Date(a.evaluatedAt).getTime() - new Date(b.evaluatedAt).getTime();
    });

    const ranked = items.map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));

    return res.json({ leaderboard: ranked });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Manual tie resolution by coordinator
router.put('/:id/tie-break', requireAuth, async (req, res) => {
  try {
    const { tieBreakRank } = req.body || {};
    const rankVal = tieBreakRank === null || tieBreakRank === '' ? null : Number(tieBreakRank);
    const updated = await dal.evaluations.findOneAndUpdate(
      { _id: req.params.id },
      { $set: { tieBreakRank: rankVal } }
    );
    if (!updated) return res.status(404).json({ error: 'Evaluation not found.' });

    await dal.auditLogs.create({
      action: 'MANUAL_TIE_BREAK',
      entityType: 'evaluation',
      entityId: req.params.id,
      adminEmail: req.admin.email,
      details: { registerNumber: updated.registerNumber, tieBreakRank: rankVal },
    });

    return res.json({ evaluation: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Admin approval before publishing results
router.put('/:id/approve', requireAuth, async (req, res) => {
  try {
    const approved = req.body?.approved !== false;
    const updated = await dal.evaluations.findOneAndUpdate(
      { _id: req.params.id },
      { $set: { approvedForPublish: approved } }
    );
    if (!updated) return res.status(404).json({ error: 'Evaluation not found.' });

    await dal.auditLogs.create({
      action: approved ? 'APPROVE_RESULT' : 'UNAPPROVE_RESULT',
      entityType: 'evaluation',
      entityId: req.params.id,
      adminEmail: req.admin.email,
      details: { registerNumber: updated.registerNumber, round: updated.round },
    });

    return res.json({ evaluation: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/approve-all', requireAuth, async (req, res) => {
  try {
    const { round } = req.body || {};
    const query = round === 1 || round === 2 ? { round } : {};
    const items = await dal.evaluations.find(query);
    for (const item of items) {
      await dal.evaluations.findOneAndUpdate(
        { _id: item._id },
        { $set: { approvedForPublish: true } }
      );
    }

    await dal.auditLogs.create({
      action: 'APPROVE_ALL_RESULTS',
      entityType: 'evaluation',
      entityId: round ? `Round ${round}` : 'All Rounds',
      adminEmail: req.admin.email,
      details: { count: items.length },
    });

    return res.json({ approvedCount: items.length, message: `Approved ${items.length} result(s) for publishing.` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
