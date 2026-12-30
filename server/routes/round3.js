const express = require('express');
const dal = require('../services/dal');
const { requireAuth, requireRole } = require('../middleware/auth');
const { computeWinnerSelection } = require('../utils/selectionEngine');

const router = express.Router();

// Complete Round 3 live overview (dashboard counts, qualified tie participants, questions, assignments, results)
router.get('/overview', requireAuth, async (_req, res) => {
  try {
    const [
      participants,
      r3Questions,
      r3Assignments,
      r3Submissions,
      r3Evaluations,
      r2Evaluations,
      r1Evaluations,
      settings,
    ] = await Promise.all([
      dal.participants.find({}),
      dal.questions.find({ round: 3 }, { sort: { questionId: 1 } }),
      dal.paperAssignments.find({ round: 3 }, { sort: { assignedAt: -1 } }),
      dal.submissions.find({ round: 3 }, { sort: { createdAt: -1 } }),
      dal.evaluations.find({ round: 3 }),
      dal.evaluations.find({ round: 2 }),
      dal.evaluations.find({ round: 1 }),
      dal.settings.findOne({ key: 'default' }),
    ]);

    const winnerTarget = Number(settings?.winnerSelectionTarget || 3);
    const round3Target = Number(settings?.round3TargetCount || 10);

    const qualified = participants.filter(
      (p) => p.isEligible !== false && Boolean(p.qualifiedForRound3)
    );

    const r1ByReg = new Map(r1Evaluations.map((e) => [String(e.registerNumber).toUpperCase(), e]));
    const r2ByReg = new Map(r2Evaluations.map((e) => [String(e.registerNumber).toUpperCase(), e]));
    const assignByReg = new Map(r3Assignments.map((a) => [String(a.registerNumber).toUpperCase(), a]));
    const subByReg = new Map(r3Submissions.map((s) => [String(s.registerNumber).toUpperCase(), s]));
    const evalByReg = new Map(r3Evaluations.map((e) => [String(e.registerNumber).toUpperCase(), e]));

    const qualifiedParticipants = qualified.map((p) => {
      const reg = String(p.registerNumber || '').toUpperCase();
      return {
        ...p,
        mobileNumber: p.mobileNumber || p.phone || '',
        round1Score: r1ByReg.get(reg)?.score ?? null,
        round2Score: r2ByReg.get(reg)?.score ?? null,
        round3Assignment: assignByReg.get(reg) || null,
        round3Submission: subByReg.get(reg) || null,
        round3Evaluation: evalByReg.get(reg) || null,
      };
    });

    const winnerRes = computeWinnerSelection(r2Evaluations, participants, winnerTarget);

    let winnerDecisionStatus = 'not_started';
    if (qualified.length === 0 && winnerRes.confirmedWinnersCount === 0) {
      winnerDecisionStatus = 'not_started';
    } else if (winnerRes.requiresManualDecision) {
      winnerDecisionStatus = 'manual_decision_required';
    } else if (winnerRes.round3Count > 0) {
      winnerDecisionStatus = 'in_progress';
    } else if (winnerRes.confirmedWinnersCount > 0) {
      winnerDecisionStatus = 'resolved';
    }

    const r3Leaderboard = [...r3Evaluations]
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return new Date(a.evaluatedAt).getTime() - new Date(b.evaluatedAt).getTime();
      })
      .map((item, idx, arr) => {
        const isTied =
          (idx > 0 && arr[idx - 1].score === item.score) ||
          (idx < arr.length - 1 && arr[idx + 1].score === item.score);
        return { ...item, rank: idx + 1, isTied };
      });

    const pendingEvaluations = Math.max(0, r3Submissions.length - r3Evaluations.length);

    return res.json({
      stats: {
        qualifiedCount: qualified.length,
        generatedQuestionsCount: r3Questions.length,
        round3Target,
        assignedPapersCount: r3Assignments.length,
        sheetsScannedCount: r3Submissions.length,
        evaluationsCompletedCount: r3Evaluations.length,
        pendingEvaluationsCount: pendingEvaluations,
        winnerDecisionStatus,
        winnerTarget,
        confirmedWinnersCount: winnerRes.confirmedWinnersCount,
        requiresManualDecision: winnerRes.requiresManualDecision,
      },
      qualifiedParticipants,
      questions: r3Questions,
      assignments: r3Assignments,
      leaderboard: r3Leaderboard,
      confirmedWinners: winnerRes.confirmedWinners,
      round3TieParticipants: winnerRes.round3Participants,
      recentActivity: r3Submissions.slice(0, 10),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Update Round 3 generation target (SUPER_ADMIN only)
router.put('/target', requireAuth, requireRole('SUPER_ADMIN'), async (req, res) => {
  try {
    const target = Number(req.body?.round3TargetCount);
    if (!Number.isInteger(target) || target < 1 || target > 250) {
      return res.status(400).json({ error: 'Round 3 target must be between 1 and 250.' });
    }
    const updated = await dal.settings.findOneAndUpdate(
      { key: 'default' },
      { $set: { round3TargetCount: target } }
    );
    return res.json({ round3TargetCount: updated?.round3TargetCount ?? target });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Verify Round 3 QR Question ID and return assigned qualified participant
router.get('/assignment-by-question/:questionId', requireAuth, async (req, res) => {
  try {
    const qId = String(req.params.questionId || '').trim().toUpperCase();
    if (!/^THIRAN-R3-\d{3}$/.test(qId)) {
      return res.status(400).json({ error: `Question ID "${qId}" is not a valid Round 3 Question ID (THIRAN-R3-XXX).` });
    }

    const question = await dal.questions.findOne({ questionId: qId, round: 3 });
    if (!question) {
      return res.status(404).json({ error: `Round 3 question ${qId} not found in Question Bank.` });
    }

    const assignment = await dal.paperAssignments.findOne({ questionId: qId, round: 3 });
    if (!assignment) {
      return res.json({
        question,
        assignment: null,
        participant: null,
      });
    }

    const participant = await dal.participants.findOne({ registerNumber: assignment.registerNumber });
    return res.json({
      question,
      assignment,
      participant: participant
        ? { ...participant, mobileNumber: participant.mobileNumber || participant.phone || '' }
        : null,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// SUPER_ADMIN-only Round 3 answer-key verification
router.get('/answer-key/:questionId', requireAuth, requireRole('SUPER_ADMIN'), async (req, res) => {
  try {
    const qId = String(req.params.questionId || '').trim().toUpperCase();
    const key = await dal.answerKeys.findOne({ questionId: qId, round: 3 });
    if (!key) return res.status(404).json({ error: `Answer key not found for ${qId}.` });
    return res.json({ questionId: qId, solution: key.solution });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
