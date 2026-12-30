const assert = require('assert');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');

const dal = require('../services/dal');
const { JWT_SECRET } = require('../middleware/auth');
const { countSolutions, validatePuzzle } = require('../utils/sudoku');

function reqJson(baseUrl, method, reqPath, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : '';
    const req = http.request(
      `${baseUrl}${reqPath}`,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let parsed = {};
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            parsed = { raw };
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function run() {
  const origAdmins = dal.admins.findOne;
  const origPartsFind = dal.participants.find;
  const origPartsFindOne = dal.participants.findOne;
  const origPartsUpdate = dal.participants.findOneAndUpdate;
  const origQFind = dal.questions.find;
  const origQFindOne = dal.questions.findOne;
  const origQInsert = dal.questions.insertMany;
  const origAkFindOne = dal.answerKeys.findOne;
  const origAkInsert = dal.answerKeys.insertMany;
  const origAssignFind = dal.paperAssignments.find;
  const origAssignFindOne = dal.paperAssignments.findOne;
  const origAssignCreate = dal.paperAssignments.create;
  const origSubFindOne = dal.submissions.findOne;
  const origSubFind = dal.submissions.find;
  const origSubCreate = dal.submissions.create;
  const origSubUpdate = dal.submissions.findOneAndUpdate;
  const origEvalFind = dal.evaluations.find;
  const origEvalUpdate = dal.evaluations.findOneAndUpdate;
  const origSettingsFindOne = dal.settings.findOne;
  const origSettingsUpdate = dal.settings.findOneAndUpdate;
  const origAuditCreate = dal.auditLogs.create;

  const mockParts = [
    { _id: 'p1', registerNumber: 'R01', name: 'Clear Winner', college: 'SECE', department: 'IT', isEligible: true, qualifiedForRound2: true, qualifiedForRound3: false, round3Score: null, manualWinnerRank: null },
    { _id: 'p2', registerNumber: 'R02', name: 'Tied One', college: 'SECE', department: 'CSE', isEligible: true, qualifiedForRound2: true, qualifiedForRound3: true, round3TieReason: 'Tie for #2–#3', round3Score: null, manualWinnerRank: null },
    { _id: 'p3', registerNumber: 'R03', name: 'Tied Two', college: 'SECE', department: 'ECE', isEligible: true, qualifiedForRound2: true, qualifiedForRound3: true, round3TieReason: 'Tie for #2–#3', round3Score: null, manualWinnerRank: null },
  ];
  const mockQuestions = [];
  const mockKeys = [];
  const mockAssignments = [];
  const mockSubs = [];
  const mockEvals = [
    { _id: 'er2_1', registerNumber: 'R01', participantName: 'Clear Winner', round: 2, score: 80 },
    { _id: 'er2_2', registerNumber: 'R02', participantName: 'Tied One', round: 2, score: 75 },
    { _id: 'er2_3', registerNumber: 'R03', participantName: 'Tied Two', round: 2, score: 75 },
  ];
  let mockSettings = { key: 'default', round1TargetCount: 250, round2TargetCount: 150, round3TargetCount: 10, winnerSelectionTarget: 2, allowDuplicateSubmissions: false, lowConfidenceThreshold: 70 };

  try {
    dal.admins.findOne = async ({ email }) => {
      if (email === 'owner@sece.ac.in') return { _id: 'a1', email, role: 'SUPER_ADMIN', isActive: true };
      if (email === 'staff@sece.ac.in') return { _id: 'a2', email, role: 'STAFF', isActive: true };
      return null;
    };
    dal.participants.find = async () => mockParts.map((p) => ({ ...p }));
    dal.participants.findOne = async ({ _id, registerNumber }) =>
      mockParts.find((p) => (_id ? p._id === _id : p.registerNumber === registerNumber)) || null;
    dal.participants.findOneAndUpdate = async (q, { $set }) => {
      const idx = mockParts.findIndex((p) => (q._id ? p._id === q._id : p.registerNumber === q.registerNumber));
      if (idx === -1) return null;
      mockParts[idx] = { ...mockParts[idx], ...$set };
      return { ...mockParts[idx] };
    };
    dal.questions.find = async (q = {}) => mockQuestions.filter((x) => (q.round ? x.round === q.round : true));
    dal.questions.findOne = async (q = {}) =>
      mockQuestions.find((x) => x.questionId === q.questionId && (!q.round || x.round === q.round)) || null;
    dal.questions.insertMany = async (items) => {
      mockQuestions.push(...items);
      return items;
    };
    dal.answerKeys.findOne = async (q = {}) =>
      mockKeys.find((x) => x.questionId === q.questionId && (!q.round || x.round === q.round)) || null;
    dal.answerKeys.insertMany = async (items) => {
      mockKeys.push(...items);
      return items;
    };
    dal.paperAssignments.find = async (q = {}) => mockAssignments.filter((x) => (q.round ? x.round === q.round : true));
    dal.paperAssignments.findOne = async (q = {}) =>
      mockAssignments.find((x) => x.questionId === q.questionId && (!q.round || x.round === q.round)) || null;
    dal.paperAssignments.create = async (item) => {
      const doc = { _id: `asg_${mockAssignments.length + 1}`, ...item };
      mockAssignments.push(doc);
      return doc;
    };
    dal.submissions.find = async (q = {}) => mockSubs.filter((x) => (q.round ? x.round === q.round : true));
    dal.submissions.findOne = async (q = {}) =>
      mockSubs.find((x) => (q._id ? x._id === q._id : x.registerNumber === q.registerNumber && x.round === q.round)) || null;
    dal.submissions.create = async (item) => {
      const doc = { _id: `sub_${mockSubs.length + 1}`, ...item };
      mockSubs.push(doc);
      return doc;
    };
    dal.submissions.findOneAndUpdate = async ({ _id }, { $set }) => {
      const idx = mockSubs.findIndex((s) => s._id === _id);
      if (idx === -1) return null;
      mockSubs[idx] = { ...mockSubs[idx], ...$set };
      return mockSubs[idx];
    };
    dal.evaluations.find = async (q = {}) => mockEvals.filter((x) => (q.round ? x.round === q.round : true));
    dal.evaluations.findOneAndUpdate = async ({ submissionId }, { $set }) => {
      const idx = mockEvals.findIndex((e) => e.submissionId === submissionId);
      if (idx >= 0) {
        mockEvals[idx] = { ...mockEvals[idx], ...$set };
        return mockEvals[idx];
      }
      const doc = { _id: `ev_${mockEvals.length + 1}`, ...$set };
      mockEvals.push(doc);
      return doc;
    };
    dal.settings.findOne = async () => ({ ...mockSettings });
    dal.settings.findOneAndUpdate = async (_q, { $set }) => {
      mockSettings = { ...mockSettings, ...$set };
      return mockSettings;
    };
    dal.auditLogs.create = async (e) => e;

    const app = express();
    app.use(express.json());
    app.use('/api/questions', require('../routes/questions'));
    app.use('/api/distributions', require('../routes/distributions'));
    app.use('/api/submissions', require('../routes/submissions'));
    app.use('/api/evaluations', require('../routes/evaluations'));
    app.use('/api/round3', require('../routes/round3'));

    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const superToken = jwt.sign({ id: 'a1', email: 'owner@sece.ac.in', role: 'SUPER_ADMIN' }, JWT_SECRET);
    const staffToken = jwt.sign({ id: 'a2', email: 'staff@sece.ac.in', role: 'STAFF' }, JWT_SECRET);

    try {
      // 1. RBAC: STAFF cannot generate Round 3 questions or view answer key
      const staffGen = await reqJson(baseUrl, 'POST', '/api/questions/generate', { round: 3, count: 10 }, staffToken);
      assert.strictEqual(staffGen.status, 403);

      // 2. SUPER_ADMIN generates 10 unique Round 3 puzzles with unique solutions & answer keys
      const superGen = await reqJson(baseUrl, 'POST', '/api/questions/generate', { round: 3, count: 10 }, superToken);
      assert.strictEqual(superGen.status, 200);
      assert.strictEqual(mockQuestions.length, 10);
      assert.strictEqual(mockKeys.length, 10);
      for (let i = 0; i < 10; i++) {
        assert.strictEqual(mockQuestions[i].questionId, `THIRAN-R3-${String(i + 1).padStart(3, '0')}`);
        assert.strictEqual(validatePuzzle(mockQuestions[i].puzzle, mockKeys[i].solution).valid, true);
        assert.strictEqual(countSolutions(mockQuestions[i].puzzle, 2), 1);
      }

      // Answer key protected from STAFF
      const staffKey = await reqJson(baseUrl, 'GET', '/api/round3/answer-key/THIRAN-R3-001', null, staffToken);
      assert.strictEqual(staffKey.status, 403);

      // 3. Overview shows ONLY qualified tie participants (R02 & R03, never R01)
      const ov1 = await reqJson(baseUrl, 'GET', '/api/round3/overview', null, staffToken);
      assert.strictEqual(ov1.status, 200);
      assert.strictEqual(ov1.body.stats.qualifiedCount, 2);
      assert.deepStrictEqual(
        ov1.body.qualifiedParticipants.map((p) => p.registerNumber),
        ['R02', 'R03']
      );

      // 4. Unqualified participant assignment blocked (403); qualified assignment succeeds (201)
      const unqAssign = await reqJson(
        baseUrl,
        'POST',
        '/api/distributions/assign',
        { round: 3, participantId: 'p1', questionId: 'THIRAN-R3-001' },
        staffToken
      );
      assert.strictEqual(unqAssign.status, 403);

      const qAsg1 = await reqJson(
        baseUrl,
        'POST',
        '/api/distributions/assign',
        { round: 3, participantId: 'p2', questionId: 'THIRAN-R3-001' },
        staffToken
      );
      assert.strictEqual(qAsg1.status, 201);

      const qAsg2 = await reqJson(
        baseUrl,
        'POST',
        '/api/distributions/assign',
        { round: 3, participantId: 'p3', questionId: 'THIRAN-R3-002' },
        staffToken
      );
      assert.strictEqual(qAsg2.status, 201);

      // 5. QR lookup resolves assigned participant
      const qrLookup = await reqJson(baseUrl, 'GET', '/api/round3/assignment-by-question/THIRAN-R3-001', null, staffToken);
      assert.strictEqual(qrLookup.status, 200);
      assert.strictEqual(qrLookup.body.participant.registerNumber, 'R02');

      // 6. Scan/submit 81 cells & evaluate Round 3 -> resolves winner tie automatically when scores differ!
      const sub1 = await reqJson(
        baseUrl,
        'POST',
        '/api/submissions',
        {
          registerNumber: 'R02',
          participantName: 'Tied One',
          questionId: 'THIRAN-R3-001',
          recognizedGrid: mockKeys[0].solution, // 81/81
        },
        staffToken
      );
      assert.strictEqual(sub1.status, 201);
      const ev1 = await reqJson(baseUrl, 'POST', `/api/evaluations/evaluate/${sub1.body.submission._id}`, {}, staffToken);
      assert.strictEqual(ev1.status, 200);
      assert.strictEqual(ev1.body.evaluation.score, 81);

      const sub2 = await reqJson(
        baseUrl,
        'POST',
        '/api/submissions',
        {
          registerNumber: 'R03',
          participantName: 'Tied Two',
          questionId: 'THIRAN-R3-002',
          recognizedGrid: mockQuestions[1].puzzle, // clues only (< 81)
        },
        staffToken
      );
      assert.strictEqual(sub2.status, 201);
      const ev2 = await reqJson(baseUrl, 'POST', `/api/evaluations/evaluate/${sub2.body.submission._id}`, {}, staffToken);
      assert.strictEqual(ev2.status, 200);
      assert.ok(ev2.body.evaluation.score < 81);

      const ov2 = await reqJson(baseUrl, 'GET', '/api/round3/overview', null, superToken);
      assert.strictEqual(ov2.status, 200);
      assert.strictEqual(ov2.body.stats.evaluationsCompletedCount, 2);
      assert.strictEqual(ov2.body.leaderboard.length, 2);
      assert.strictEqual(ov2.body.leaderboard[0].registerNumber, 'R02');
      assert.strictEqual(ov2.body.stats.confirmedWinnersCount, 2);
      assert.strictEqual(ov2.body.confirmedWinners[1].registerNumber, 'R02');
    } finally {
      server.close();
    }

    console.log('✓ Complete Round 3 workflow (10 questions, QR lookup, 81-cell eval, winner resolution, RBAC) verified!');
  } finally {
    dal.admins.findOne = origAdmins;
    dal.participants.find = origPartsFind;
    dal.participants.findOne = origPartsFindOne;
    dal.participants.findOneAndUpdate = origPartsUpdate;
    dal.questions.find = origQFind;
    dal.questions.findOne = origQFindOne;
    dal.questions.insertMany = origQInsert;
    dal.answerKeys.findOne = origAkFindOne;
    dal.answerKeys.insertMany = origAkInsert;
    dal.paperAssignments.find = origAssignFind;
    dal.paperAssignments.findOne = origAssignFindOne;
    dal.paperAssignments.create = origAssignCreate;
    dal.submissions.findOne = origSubFindOne;
    dal.submissions.find = origSubFind;
    dal.submissions.create = origSubCreate;
    dal.submissions.findOneAndUpdate = origSubUpdate;
    dal.evaluations.find = origEvalFind;
    dal.evaluations.findOneAndUpdate = origEvalUpdate;
    dal.settings.findOne = origSettingsFindOne;
    dal.settings.findOneAndUpdate = origSettingsUpdate;
    dal.auditLogs.create = origAuditCreate;
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
