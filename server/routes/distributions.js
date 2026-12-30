const express = require('express');
const dal = require('../services/dal');
const { requireAuth } = require('../middleware/auth');
const { resolveQuestionIdInput } = require('../utils/questionId');

const router = express.Router();

// Lookup assigned participant & question by scanned QR Question ID
router.get('/by-question/:questionId', requireAuth, async (req, res) => {
  try {
    const qId = String(req.params.questionId || '').trim().toUpperCase();
    if (!/^THIRAN-R[123]-\d{3}$/.test(qId)) {
      return res.status(400).json({ error: `Invalid Question ID "${qId}".` });
    }
    const question = await dal.questions.findOne({ questionId: qId });
    if (!question) {
      return res.status(404).json({ error: `Question ${qId} not found in Question Bank.` });
    }
    const assignment = await dal.paperAssignments.findOne({ questionId: qId });
    let participant = null;
    if (assignment) {
      participant =
        (await dal.participants.findOne({ registerNumber: assignment.registerNumber })) ||
        (await dal.participants.findOne({ _id: assignment.participantId }));
    }
    return res.json({
      question,
      assignment: assignment || null,
      participant: participant
        ? { ...participant, mobileNumber: participant.mobileNumber || participant.phone || '' }
        : null,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// List paper assignments
router.get('/', requireAuth, async (req, res) => {
  try {
    const { round, search } = req.query;
    let items = await dal.paperAssignments.find({}, { sort: { assignedAt: -1 } });
    if (round === '1' || round === '2' || round === '3') {
      items = items.filter((a) => Number(a.round) === Number(round));
    }
    if (search) {
      const s = String(search).trim().toLowerCase();
      items = items.filter(
        (a) =>
          a.registerNumber.toLowerCase().includes(s) ||
          a.participantName.toLowerCase().includes(s) ||
          a.questionId.toLowerCase().includes(s)
      );
    }
    return res.json({ assignments: items });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Auto-assign or manually assign Question IDs to eligible participants for a round
router.post('/assign', requireAuth, async (req, res) => {
  try {
    const round = Number(req.body?.round);
    const { participantId, questionId, paperNumber } = req.body || {};

    if (round !== 1 && round !== 2 && round !== 3) {
      return res.status(400).json({ error: 'Round must be 1, 2, or 3.' });
    }

    const existingAssignments = await dal.paperAssignments.find({ round });
    const assignedParticipantIds = new Set(existingAssignments.map((a) => a.participantId));
    const assignedQuestionIds = new Set(existingAssignments.map((a) => a.questionId));

    // Manual / QR single assignment
    if (participantId && (questionId || paperNumber)) {
      if (assignedParticipantIds.has(participantId)) {
        return res.status(409).json({
          error: `Participant is already assigned a paper for Round ${round}. Duplicate assignment blocked.`,
        });
      }
      const resolved = resolveQuestionIdInput(round, questionId || paperNumber);
      if (!resolved.ok) {
        return res.status(400).json({ error: resolved.error });
      }
      if (assignedQuestionIds.has(resolved.questionId)) {
        return res.status(409).json({
          error: `Question paper ${resolved.questionId} is already assigned to another participant in Round ${round}.`,
        });
      }
      const participant = await dal.participants.findOne({ _id: participantId });
      if (!participant) return res.status(404).json({ error: 'Participant not found.' });
      if (round === 2 && !participant.qualifiedForRound2) {
        return res.status(403).json({
          error: `${participant.name} (${participant.registerNumber}) is not qualified for Round 2.`,
        });
      }
      if (round === 3 && (participant.isEligible === false || !participant.qualifiedForRound3)) {
        return res.status(403).json({
          error: `${participant.name} (${participant.registerNumber}) is not qualified for Round 3 tie resolution.`,
        });
      }
      const question = await dal.questions.findOne({ questionId: resolved.questionId, round });
      if (!question) return res.status(404).json({ error: `Question ${resolved.questionId} not found in Round ${round}.` });

      const created = await dal.paperAssignments.create({
        participantId: participant._id,
        registerNumber: participant.registerNumber,
        participantName: participant.name,
        college: participant.college,
        department: participant.department,
        round,
        questionId: question.questionId,
        printed: false,
        distributed: false,
        present: false,
        assignedBy: req.admin.email,
        assignedAt: new Date().toISOString(),
      });
      return res.status(201).json({ assignedCount: 1, assignments: [created] });
    }

    // Auto-assign to all eligible unassigned participants in this round
    const allParticipants = await dal.participants.find({});
    const eligible = allParticipants.filter((p) => {
      if (assignedParticipantIds.has(p._id)) return false;
      if (p.isEligible === false) return false;
      if (round === 2) return Boolean(p.qualifiedForRound2);
      if (round === 3) return Boolean(p.qualifiedForRound3);
      return true;
    });

    if (eligible.length === 0) {
      return res.json({ assignedCount: 0, message: `No unassigned eligible participants for Round ${round}.` });
    }

    const roundQuestions = await dal.questions.find({ round }, { sort: { questionId: 1 } });
    if (roundQuestions.length === 0) {
      return res.status(400).json({ error: `No Round ${round} questions available in Question Bank.` });
    }

    const toCreate = eligible.map((p, idx) => ({
      participantId: p._id,
      registerNumber: p.registerNumber,
      participantName: p.name,
      college: p.college,
      department: p.department,
      round,
      questionId: roundQuestions[idx % roundQuestions.length].questionId,
      printed: false,
      distributed: false,
      present: false,
      assignedAt: new Date().toISOString(),
    }));

    const inserted = await dal.paperAssignments.insertMany(toCreate);

    await dal.auditLogs.create({
      action: 'ASSIGN_PAPERS',
      entityType: 'paper_assignment',
      entityId: `Round ${round}`,
      adminEmail: req.admin.email,
      details: { round, assignedCount: inserted.length },
    });

    return res.status(201).json({
      assignedCount: inserted.length,
      message: `Assigned Round ${round} papers to ${inserted.length} eligible participants.`,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Update printed / distributed / present flags
router.put('/:id', requireAuth, async (req, res) => {
  try {
    const { printed, distributed, present } = req.body || {};
    const patch = {};
    if (printed !== undefined) patch.printed = Boolean(printed);
    if (present !== undefined) patch.present = Boolean(present);
    if (distributed !== undefined) {
      patch.distributed = Boolean(distributed);
      if (patch.distributed) patch.distributedAt = new Date().toISOString();
    }

    const updated = await dal.paperAssignments.findOneAndUpdate({ _id: req.params.id }, { $set: patch });
    if (!updated) return res.status(404).json({ error: 'Assignment not found.' });
    return res.json({ assignment: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
