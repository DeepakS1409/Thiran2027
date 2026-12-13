const express = require('express');
const dal = require('../services/dal');
const { requireAuth } = require('../middleware/auth');
const { generatePuzzle, validatePuzzle } = require('../utils/sudoku');

const router = express.Router();

// Get question bank statistics
router.get('/stats', requireAuth, async (req, res) => {
  try {
    const all = await dal.questions.find({});
    const round1 = all.filter((q) => q.round === 1);
    const round2 = all.filter((q) => q.round === 2);
    const invalid = all.filter((q) => !q.isValid);

    return res.json({
      total: all.length,
      round1Count: round1.length,
      round2Count: round2.length,
      invalidCount: invalid.length,
      round1Target: 150,
      round2Target: 100,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// List questions (NEVER returns answer_keys)
router.get('/', requireAuth, async (req, res) => {
  try {
    const { round, search, valid } = req.query;
    const query = {};
    if (round === '1' || round === '2') query.round = Number(round);
    if (valid === 'true') query.isValid = true;
    if (valid === 'false') query.isValid = false;

    let items = await dal.questions.find(query, { sort: { questionId: 1 } });
    if (search) {
      const s = String(search).trim().toLowerCase();
      items = items.filter((q) => q.questionId.toLowerCase().includes(s));
    }

    return res.json({ questions: items });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Get single question (participant-facing puzzle only, no solution)
router.get('/:questionId', requireAuth, async (req, res) => {
  try {
    const q = await dal.questions.findOne({ questionId: req.params.questionId });
    if (!q) return res.status(404).json({ error: 'Question not found.' });
    return res.json({ question: q });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Generate unique Sudoku puzzles for Round 1 or Round 2
router.post('/generate', requireAuth, async (req, res) => {
  try {
    const round = Number(req.body?.round);
    const rawCount = Number(req.body?.count);
    if (!Number.isInteger(rawCount) || rawCount < 1 || rawCount > 150) {
      return res.status(400).json({ error: 'Count must be an integer between 1 and 150.' });
    }
    const count = rawCount;

    if (round !== 1 && round !== 2) {
      return res.status(400).json({ error: 'Round must be 1 (Easy) or 2 (Medium).' });
    }

    const existing = await dal.questions.find({});
    const existingHashes = new Set(existing.map((q) => q.hash));
    const roundQuestions = existing.filter((q) => q.round === round);

    let maxSeq = 0;
    const prefix = `THIRAN-R${round}-`;
    for (const q of roundQuestions) {
      if (q.questionId.startsWith(prefix)) {
        const num = parseInt(q.questionId.slice(prefix.length), 10);
        if (!Number.isNaN(num) && num > maxSeq) maxSeq = num;
      }
    }

    const newQuestions = [];
    const newAnswerKeys = [];
    let attempts = 0;
    const maxAttempts = count * 15;

    while (newQuestions.length < count && attempts < maxAttempts) {
      attempts++;
      const generated = generatePuzzle(round);
      if (existingHashes.has(generated.hash)) continue;

      const check = validatePuzzle(generated.puzzle, generated.solution);
      if (!check.valid) continue;

      existingHashes.add(generated.hash);
      maxSeq++;
      const questionId = `${prefix}${String(maxSeq).padStart(3, '0')}`;

      newQuestions.push({
        questionId,
        round,
        difficulty: generated.difficulty,
        clueCount: generated.clueCount,
        puzzle: generated.puzzle,
        hash: generated.hash,
        isValid: true,
      });

      newAnswerKeys.push({
        questionId,
        round,
        solution: generated.solution,
      });
    }

    if (newQuestions.length < count) {
      return res.status(422).json({
        error: `Could not generate the requested ${count} unique puzzles (only ${newQuestions.length} generated). Nothing was saved.`,
      });
    }

    if (newQuestions.length > 0) {
      await dal.questions.insertMany(newQuestions);
      await dal.answerKeys.insertMany(newAnswerKeys);
      await dal.auditLogs.create({
        action: 'GENERATE_QUESTIONS',
        entityType: 'question',
        entityId: `Round ${round}`,
        adminEmail: req.admin.email,
        details: { round, requested: count, generated: newQuestions.length },
      });
    }

    return res.json({
      message: `Generated ${newQuestions.length} unique Round ${round} puzzles.`,
      generatedCount: newQuestions.length,
      questions: newQuestions,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Generation failed: ' + err.message });
  }
});

// Validate a puzzle against its private answer key
router.post('/:questionId/validate', requireAuth, async (req, res) => {
  try {
    const q = await dal.questions.findOne({ questionId: req.params.questionId });
    const ak = await dal.answerKeys.findOne({ questionId: req.params.questionId });
    if (!q || !ak) return res.status(404).json({ error: 'Question or answer key not found.' });

    const result = validatePuzzle(q.puzzle, ak.solution);
    await dal.questions.findOneAndUpdate(
      { questionId: q.questionId },
      { $set: { isValid: result.valid } }
    );

    return res.json({ questionId: q.questionId, ...result });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Regenerate a puzzle (replaces both puzzle and private answer key)
router.post('/:questionId/regenerate', requireAuth, async (req, res) => {
  try {
    const existing = await dal.questions.findOne({ questionId: req.params.questionId });
    if (!existing) return res.status(404).json({ error: 'Question not found.' });

    const all = await dal.questions.find({});
    const existingHashes = new Set(all.map((q) => q.hash));

    let generated = null;
    for (let i = 0; i < 20; i++) {
      const candidate = generatePuzzle(existing.round);
      if (!existingHashes.has(candidate.hash)) {
        const check = validatePuzzle(candidate.puzzle, candidate.solution);
        if (check.valid) {
          generated = candidate;
          break;
        }
      }
    }

    if (!generated) {
      return res.status(500).json({ error: 'Could not generate a unique replacement puzzle.' });
    }

    const updated = await dal.questions.findOneAndUpdate(
      { questionId: existing.questionId },
      {
        $set: {
          puzzle: generated.puzzle,
          clueCount: generated.clueCount,
          hash: generated.hash,
          isValid: true,
        },
      }
    );

    await dal.answerKeys.findOneAndUpdate(
      { questionId: existing.questionId },
      { $set: { solution: generated.solution } },
      { upsert: true }
    );

    await dal.auditLogs.create({
      action: 'REGENERATE_QUESTION',
      entityType: 'question',
      entityId: existing.questionId,
      adminEmail: req.admin.email,
      details: { round: existing.round },
    });

    return res.json({ question: updated, message: `Regenerated ${existing.questionId}` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Delete a question and its private answer key
router.delete('/:questionId', requireAuth, async (req, res) => {
  try {
    const q = await dal.questions.findOne({ questionId: req.params.questionId });
    if (!q) return res.status(404).json({ error: 'Question not found.' });

    await dal.questions.deleteOne({ questionId: req.params.questionId });
    await dal.answerKeys.deleteOne({ questionId: req.params.questionId });

    await dal.auditLogs.create({
      action: 'DELETE_QUESTION',
      entityType: 'question',
      entityId: req.params.questionId,
      adminEmail: req.admin.email,
      details: { round: q.round },
    });

    return res.json({ message: `Deleted ${req.params.questionId}` });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

module.exports = router;
