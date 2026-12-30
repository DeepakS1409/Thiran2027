const express = require('express');
const dal = require('../services/dal');
const { requireAuth } = require('../middleware/auth');
const { selectWithCutoffTie } = require('../utils/selectionEngine');
const { resolveQuestionIdInput, extractPaperNumber } = require('../utils/questionId');

const router = express.Router();

const REG_NO_PATTERN = /^[A-Z0-9]{4,20}$/;
const INDIAN_MOBILE_PATTERN = /^[6-9]\d{9}$/;

function normalizeIndianMobile(raw) {
  const digits = String(raw || '').replace(/[\s\-()+]/g, '');
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  return digits;
}

// Advanced search across participants, submissions, and evaluations
router.get('/advanced-search', requireAuth, async (req, res) => {
  try {
    const { search, round, evalStatus, minScore, maxScore, qualified, college, department } = req.query;
    const [participants, submissions, evaluations] = await Promise.all([
      dal.participants.find({}, { sort: { createdAt: -1 } }),
      dal.submissions.find({}),
      dal.evaluations.find({}),
    ]);

    const subByReg = new Map();
    for (const s of submissions) {
      if (!subByReg.has(s.registerNumber)) subByReg.set(s.registerNumber, []);
      subByReg.get(s.registerNumber).push(s);
    }

    const evalByReg = new Map();
    for (const e of evaluations) {
      if (!evalByReg.has(e.registerNumber)) evalByReg.set(e.registerNumber, []);
      evalByReg.get(e.registerNumber).push(e);
    }

    let results = participants.map((p) => {
      const pSubs = subByReg.get(p.registerNumber) || [];
      const pEvals = evalByReg.get(p.registerNumber) || [];
      const latestSub = pSubs[0] || null;
      const latestEval = pEvals[0] || null;
      return {
        ...p,
        mobileNumber: p.mobileNumber || p.phone || '',
        submissionId: latestSub?._id || '',
        questionId: latestSub?.questionId || '',
        evaluationStatus: latestEval ? 'evaluated' : latestSub ? latestSub.status : 'not_submitted',
        latestScore: latestEval ? latestEval.score : null,
      };
    });

    if (round === '1' || round === '2') {
      results = results.filter((p) => Number(p.roundAssigned) === Number(round));
    }
    if (college && college !== 'all') {
      results = results.filter((p) => p.college.toLowerCase() === String(college).toLowerCase());
    }
    if (department && department !== 'all') {
      results = results.filter((p) => p.department.toLowerCase() === String(department).toLowerCase());
    }
    if (qualified === 'qualified') {
      results = results.filter((p) => Boolean(p.qualifiedForRound2));
    } else if (qualified === 'not_qualified') {
      results = results.filter((p) => !p.qualifiedForRound2);
    }
    if (evalStatus && evalStatus !== 'all') {
      results = results.filter((p) => p.evaluationStatus === evalStatus);
    }
    if (minScore !== undefined && minScore !== '') {
      const min = Number(minScore);
      results = results.filter((p) => p.latestScore !== null && p.latestScore >= min);
    }
    if (maxScore !== undefined && maxScore !== '') {
      const max = Number(maxScore);
      results = results.filter((p) => p.latestScore !== null && p.latestScore <= max);
    }
    if (search) {
      const s = String(search).trim().toLowerCase();
      results = results.filter(
        (p) =>
          p.name.toLowerCase().includes(s) ||
          p.registerNumber.toLowerCase().includes(s) ||
          p.college.toLowerCase().includes(s) ||
          p.department.toLowerCase().includes(s) ||
          (p.mobileNumber || p.phone || '').includes(s) ||
          p.questionId.toLowerCase().includes(s) ||
          p.submissionId.toLowerCase().includes(s)
      );
    }

    return res.json({ participants: results });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/lookup', requireAuth, async (req, res) => {
  try {
    const reg = String(req.query.registerNumber || '').trim().toUpperCase();
    if (!reg) return res.status(400).json({ error: 'registerNumber is required.' });
    const participant = await dal.participants.findOne({ registerNumber: reg });
    if (!participant) return res.status(404).json({ error: 'Participant not found.' });
    return res.json({
      participant: {
        ...participant,
        mobileNumber: participant.mobileNumber || participant.phone || '',
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Lookup participant + all round submissions/evaluations from a scanned Question ID (QR code)
router.get('/by-question/:questionId', requireAuth, async (req, res) => {
  try {
    const qId = String(req.params.questionId || '').trim().toUpperCase();
    if (!/^THIRAN-R[123]-\d{3}$/.test(qId)) {
      return res.status(400).json({ error: 'Invalid Question ID format in QR code.' });
    }

    const [matchedSubmission, matchedAssignment] = await Promise.all([
      dal.submissions.findOne({ questionId: qId }),
      dal.paperAssignments.findOne({ questionId: qId }),
    ]);

    if (!matchedSubmission && !matchedAssignment) {
      return res.status(404).json({
        error: `No participant or submission record found for Question ID ${qId}.`,
      });
    }

    const targetReg = String(
      matchedSubmission?.registerNumber || matchedAssignment?.registerNumber || ''
    )
      .trim()
      .toUpperCase();
    const targetPartId = matchedSubmission?.participantId || matchedAssignment?.participantId || '';

    let participant = null;
    if (targetReg) {
      participant = await dal.participants.findOne({ registerNumber: targetReg });
    }
    if (!participant && targetPartId) {
      participant = await dal.participants.findOne({ _id: targetPartId });
    }

    // Fallback synthesized profile if submission/assignment exists without participant row
    const profile = participant
      ? {
          ...participant,
          mobileNumber: participant.mobileNumber || participant.phone || matchedSubmission?.mobileNumber || '',
        }
      : {
          _id: targetPartId || '',
          name: matchedSubmission?.participantName || matchedAssignment?.participantName || 'Unknown',
          registerNumber: targetReg,
          college: matchedSubmission?.college || matchedAssignment?.college || '',
          department: matchedSubmission?.department || matchedAssignment?.department || '',
          mobileNumber: matchedSubmission?.mobileNumber || '',
          roundAssigned: matchedSubmission?.round || matchedAssignment?.round || 1,
          qualifiedForRound2: false,
        };

    const [allSubs, allEvals, allAssigns] = await Promise.all([
      targetReg ? dal.submissions.find({ registerNumber: targetReg }, { sort: { round: 1, createdAt: -1 } }) : [],
      targetReg ? dal.evaluations.find({ registerNumber: targetReg }) : [],
      targetReg ? dal.paperAssignments.find({ registerNumber: targetReg }) : [],
    ]);

    const evalBySubId = new Map(allEvals.map((e) => [String(e.submissionId), e]));
    const roundsMap = new Map();

    for (const s of allSubs) {
      if (!roundsMap.has(s.round)) {
        const q = await dal.questions.findOne({ questionId: s.questionId });
        const asg = allAssigns.find((a) => a.round === s.round && a.questionId === s.questionId) ||
          allAssigns.find((a) => a.round === s.round) ||
          null;
        roundsMap.set(s.round, {
          round: s.round,
          questionId: s.questionId,
          paperNumber: extractPaperNumber(s.questionId),
          assignment: asg,
          submission: s,
          evaluation: evalBySubId.get(String(s._id)) || null,
          question: q || null,
        });
      }
    }

    for (const a of allAssigns) {
      if (!roundsMap.has(a.round)) {
        const q = await dal.questions.findOne({ questionId: a.questionId });
        roundsMap.set(a.round, {
          round: a.round,
          questionId: a.questionId,
          paperNumber: extractPaperNumber(a.questionId),
          assignment: a,
          submission: null,
          evaluation: null,
          question: q || null,
        });
      }
    }

    const rounds = Array.from(roundsMap.values()).sort((a, b) => a.round - b.round);

    return res.json({
      matchedQuestionId: qId,
      participant: profile,
      rounds,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/', requireAuth, async (req, res) => {
  try {
    const { search, round, college, department, qualified } = req.query;
    let list = await dal.participants.find({}, { sort: { createdAt: -1 } });
    if (round === '1' || round === '2') {
      list = list.filter((p) => Number(p.roundAssigned) === Number(round));
    }
    if (college && college !== 'all') {
      list = list.filter((p) => p.college.toLowerCase() === String(college).toLowerCase());
    }
    if (department && department !== 'all') {
      list = list.filter((p) => p.department.toLowerCase() === String(department).toLowerCase());
    }
    if (qualified === 'true') {
      list = list.filter((p) => Boolean(p.qualifiedForRound2));
    }
    if (search) {
      const s = String(search).trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.name.toLowerCase().includes(s) ||
          p.registerNumber.toLowerCase().includes(s) ||
          p.college.toLowerCase().includes(s) ||
          p.department.toLowerCase().includes(s) ||
          (p.mobileNumber || p.phone || '').toLowerCase().includes(s)
      );
    }
    return res.json({ participants: list });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/', requireAuth, async (req, res) => {
  try {
    const {
      name,
      registerNumber,
      college,
      department,
      roundAssigned,
      qualifiedForRound2,
      email,
      phone,
      mobileNumber,
      round1QuestionId,
      round1PaperNumber,
    } = req.body || {};
    if (!name || !registerNumber || !college || !department) {
      return res.status(400).json({ error: 'Name, Register Number, College, and Department are required.' });
    }

    const reg = String(registerNumber).trim().toUpperCase();
    if (!REG_NO_PATTERN.test(reg)) {
      return res.status(400).json({ error: 'Register Number must be 4–20 alphanumeric characters (e.g. 23CS001).' });
    }

    const normMobile = normalizeIndianMobile(mobileNumber ?? phone ?? '');
    if (normMobile && !INDIAN_MOBILE_PATTERN.test(normMobile)) {
      return res.status(400).json({ error: 'Mobile Number must be a valid 10-digit Indian mobile number (starting with 6–9).' });
    }

    const paperInput = round1QuestionId || round1PaperNumber;
    let resolvedR1QuestionId = '';
    if (paperInput !== undefined && String(paperInput).trim() !== '') {
      const resolved = resolveQuestionIdInput(1, paperInput);
      if (!resolved.ok) {
        return res.status(400).json({ error: resolved.error });
      }
      const qDoc = await dal.questions.findOne({ questionId: resolved.questionId, round: 1 });
      if (!qDoc) {
        return res.status(404).json({ error: `Round 1 question ${resolved.questionId} not found in Question Bank.` });
      }
      const existingPaperAssign = await dal.paperAssignments.findOne({
        questionId: resolved.questionId,
        round: 1,
      });
      if (existingPaperAssign) {
        return res.status(409).json({
          error: `Round 1 paper ${resolved.questionId} is already assigned to ${existingPaperAssign.participantName} (${existingPaperAssign.registerNumber}).`,
        });
      }
      resolvedR1QuestionId = resolved.questionId;
    }

    const existing = await dal.participants.findOne({ registerNumber: reg });
    if (existing) {
      return res.status(409).json({ error: `Participant with Register Number ${reg} already exists.` });
    }

    const created = await dal.participants.create({
      name: String(name).trim(),
      registerNumber: reg,
      college: String(college).trim(),
      department: String(department).trim(),
      roundAssigned: Number(roundAssigned) === 2 ? 2 : 1,
      qualifiedForRound2: Boolean(qualifiedForRound2),
      email: email ? String(email).trim() : '',
      phone: normMobile,
      mobileNumber: normMobile,
    });

    let assignment = null;
    if (resolvedR1QuestionId) {
      assignment = await dal.paperAssignments.create({
        participantId: created._id,
        registerNumber: created.registerNumber,
        participantName: created.name,
        college: created.college,
        department: created.department,
        round: 1,
        questionId: resolvedR1QuestionId,
        printed: false,
        distributed: true,
        present: true,
        assignedBy: req.admin.email,
        assignedAt: new Date().toISOString(),
      });
    }

    return res.status(201).json({ participant: created, assignment });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/bulk', requireAuth, async (req, res) => {
  try {
    const { participants } = req.body || {};
    if (!Array.isArray(participants) || participants.length === 0) {
      return res.status(400).json({ error: 'Provide an array of participants.' });
    }

    const existing = await dal.participants.find({});
    const existingRegs = new Set(existing.map((p) => p.registerNumber.toUpperCase()));
    const toInsert = [];

    for (const p of participants) {
      if (!p.name || !p.registerNumber || !p.college || !p.department) continue;
      const reg = String(p.registerNumber).trim().toUpperCase();
      if (existingRegs.has(reg)) continue;
      existingRegs.add(reg);
      toInsert.push({
        name: String(p.name).trim(),
        registerNumber: reg,
        college: String(p.college).trim(),
        department: String(p.department).trim(),
        roundAssigned: Number(p.roundAssigned) === 2 ? 2 : 1,
        email: p.email ? String(p.email).trim() : '',
        phone: p.phone ? String(p.phone).trim() : '',
      });
    }

    if (toInsert.length > 0) {
      await dal.participants.insertMany(toInsert);
    }

    return res.json({ importedCount: toInsert.length, skippedCount: participants.length - toInsert.length });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.put('/:id', requireAuth, async (req, res) => {
  try {
    const { name, college, department, roundAssigned, email, phone, mobileNumber } = req.body || {};
    const hasMobileUpdate = mobileNumber !== undefined || phone !== undefined;
    const normMobile = hasMobileUpdate ? normalizeIndianMobile(mobileNumber ?? phone ?? '') : undefined;
    if (hasMobileUpdate && normMobile && !INDIAN_MOBILE_PATTERN.test(normMobile)) {
      return res.status(400).json({ error: 'Mobile Number must be a valid 10-digit Indian mobile number (starting with 6–9).' });
    }

    const updated = await dal.participants.findOneAndUpdate(
      { _id: req.params.id },
      {
        $set: {
          ...(name !== undefined ? { name: String(name).trim() } : {}),
          ...(college !== undefined ? { college: String(college).trim() } : {}),
          ...(department !== undefined ? { department: String(department).trim() } : {}),
          ...(roundAssigned !== undefined ? { roundAssigned: Number(roundAssigned) === 2 ? 2 : 1 } : {}),
          ...(email !== undefined ? { email: String(email).trim() } : {}),
          ...(hasMobileUpdate ? { phone: normMobile, mobileNumber: normMobile } : {}),
        },
      }
    );
    if (!updated) return res.status(404).json({ error: 'Participant not found.' });
    return res.json({ participant: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.put('/:id/eligibility', requireAuth, async (req, res) => {
  try {
    const isEligible = Boolean(req.body?.isEligible);
    const updated = await dal.participants.findOneAndUpdate(
      { _id: req.params.id },
      {
        $set: {
          isEligible,
          ...(isEligible
            ? {}
            : {
                qualifiedForRound2: false,
                round2SelectionReason: '',
                qualifiedForRound3: false,
                round3TieReason: '',
                winnerStatus: 'none',
                finalWinnerRank: null,
                winnerSelectionReason: '',
              }),
        },
      }
    );
    if (!updated) return res.status(404).json({ error: 'Participant not found.' });

    await dal.auditLogs.create({
      action: 'UPDATE_PARTICIPANT_ELIGIBILITY',
      entityType: 'participant',
      entityId: req.params.id,
      adminEmail: req.admin.email,
      details: { registerNumber: updated.registerNumber, isEligible },
    });

    return res.json({ participant: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.put('/:id/qualify', requireAuth, async (req, res) => {
  try {
    const { qualifiedForRound2 } = req.body || {};
    const existing = await dal.participants.findOne({ _id: req.params.id });
    if (!existing) return res.status(404).json({ error: 'Participant not found.' });
    if (qualifiedForRound2 && existing.isEligible === false) {
      return res.status(400).json({ error: 'Non-eligible participants cannot be qualified for Round 2.' });
    }
    const updated = await dal.participants.findOneAndUpdate(
      { _id: req.params.id },
      {
        $set: {
          qualifiedForRound2: Boolean(qualifiedForRound2),
          round2SelectionReason: qualifiedForRound2 ? 'Manual Qualification' : '',
          ...(qualifiedForRound2 ? { roundAssigned: 2 } : {}),
        },
      }
    );
    if (!updated) return res.status(404).json({ error: 'Participant not found.' });

    await dal.auditLogs.create({
      action: 'QUALIFY_PARTICIPANT',
      entityType: 'participant',
      entityId: updated.registerNumber,
      adminEmail: req.admin.email,
      details: { qualifiedForRound2: Boolean(qualifiedForRound2) },
    });

    return res.json({ participant: updated });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.post('/bulk-qualify-top', requireAuth, async (req, res) => {
  try {
    const rawTarget = Number(req.body?.topN);
    if (!Number.isInteger(rawTarget) || rawTarget < 1) {
      return res.status(400).json({ error: 'Round 2 selection target must be a positive integer.' });
    }
    const preview = Boolean(req.body?.preview);

    const [r1Evals, participants] = await Promise.all([
      dal.evaluations.find({ round: 1 }),
      dal.participants.find({}),
    ]);

    const result = selectWithCutoffTie(r1Evals, participants, rawTarget);

    if (preview) {
      return res.json({
        preview: true,
        targetCount: result.targetCount,
        actualSelectedCount: result.actualSelectedCount,
        cutoffScore: result.cutoffScore,
        tieCount: result.tieCount,
        qualifiedThroughTieCount: result.qualifiedThroughTieCount,
        ineligibleExcludedCount: result.ineligibleExcludedCount,
        selected: result.selected.map((s) => ({
          registerNumber: s.registerNumber,
          participantName: s.participantName,
          score: s.score,
          selectionReason: s.selectionReason,
          qualifiedViaTie: s.qualifiedViaTie,
        })),
      });
    }

    const selectedByReg = new Map(result.selected.map((s) => [s.registerNumber, s]));
    let qualifiedCount = 0;

    for (const p of participants) {
      const reg = String(p.registerNumber || '').trim().toUpperCase();
      const sel = selectedByReg.get(reg);
      if (sel && p.isEligible !== false) {
        await dal.participants.findOneAndUpdate(
          { _id: p._id },
          {
            $set: {
              qualifiedForRound2: true,
              roundAssigned: 2,
              round2SelectionReason: sel.selectionReason,
            },
          }
        );
        qualifiedCount++;
      } else if (p.qualifiedForRound2) {
        await dal.participants.findOneAndUpdate(
          { _id: p._id },
          {
            $set: {
              qualifiedForRound2: false,
              round2SelectionReason: '',
            },
          }
        );
      }
    }

    await dal.settings.findOneAndUpdate(
      { key: 'default' },
      { $set: { round2SelectionTarget: rawTarget } }
    );

    await dal.auditLogs.create({
      action: 'BULK_QUALIFY_ROUND2',
      entityType: 'participant',
      entityId: 'Round 2',
      adminEmail: req.admin.email,
      details: {
        targetCount: result.targetCount,
        actualSelectedCount: qualifiedCount,
        cutoffScore: result.cutoffScore,
        tieCount: result.tieCount,
        qualifiedThroughTieCount: result.qualifiedThroughTieCount,
      },
    });

    return res.json({
      preview: false,
      targetCount: result.targetCount,
      qualifiedCount,
      actualSelectedCount: qualifiedCount,
      cutoffScore: result.cutoffScore,
      tieCount: result.tieCount,
      qualifiedThroughTieCount: result.qualifiedThroughTieCount,
      ineligibleExcludedCount: result.ineligibleExcludedCount,
      message: `Selected ${qualifiedCount} Round 2 participant(s) (Target: ${result.targetCount}${result.tieCount > 0 ? `, including ${result.tieCount} tied at cutoff score ${result.cutoffScore}` : ''}).`,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const resDel = await dal.participants.deleteOne({ _id: req.params.id });
    if (resDel.deletedCount === 0) return res.status(404).json({ error: 'Participant not found.' });
    return res.json({ message: 'Participant deleted.' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
