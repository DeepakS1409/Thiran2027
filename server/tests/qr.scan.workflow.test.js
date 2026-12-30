const assert = require('assert');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');

const dal = require('../services/dal');
const { JWT_SECRET } = require('../middleware/auth');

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

function makeSolvedGrid() {
  const base = [
    [5, 3, 4, 6, 7, 8, 9, 1, 2],
    [6, 7, 2, 1, 9, 5, 3, 4, 8],
    [1, 9, 8, 3, 4, 2, 5, 6, 7],
    [8, 5, 9, 7, 6, 1, 4, 2, 3],
    [4, 2, 6, 8, 5, 3, 7, 9, 1],
    [7, 1, 3, 9, 2, 4, 8, 5, 6],
    [9, 6, 1, 5, 3, 7, 2, 8, 4],
    [2, 8, 7, 4, 1, 9, 6, 3, 5],
    [3, 4, 5, 2, 8, 6, 1, 7, 9],
  ];
  return base.map((r) => [...r]);
}

function makePuzzleFromSolved(solved) {
  return solved.map((row, r) => row.map((v, c) => ((r + c) % 3 === 0 ? v : 0)));
}

async function run() {
  const origAdminsFindOne = dal.admins.findOne;
  const origPartsFindOne = dal.participants.findOne;
  const origPartsFind = dal.participants.find;
  const origQFindOne = dal.questions.findOne;
  const origAkFindOne = dal.answerKeys.findOne;
  const origPartsUpdate = dal.participants.findOneAndUpdate;
  const origAssignFindOne = dal.paperAssignments.findOne;
  const origSubFindOne = dal.submissions.findOne;
  const origSubCreate = dal.submissions.create;
  const origSubUpdate = dal.submissions.findOneAndUpdate;
  const origEvalFindOne = dal.evaluations.findOne;
  const origEvalFindOneAndUpdate = dal.evaluations.findOneAndUpdate;
  const origEvalCreate = dal.evaluations.create;
  const origSettingsFindOne = dal.settings.findOne;
  const origAuditCreate = dal.auditLogs.create;

  const solved = makeSolvedGrid();
  const puzzle = makePuzzleFromSolved(solved);

  const mockParticipants = [
    {
      _id: 'p-1',
      name: 'Aarav Kumar',
      registerNumber: '24IT001',
      college: 'SECE',
      department: 'IT',
      mobileNumber: '9876543210',
      isEligible: true,
    },
    {
      _id: 'p-2',
      name: 'Divya Priya',
      registerNumber: '24CS002',
      college: 'PSG',
      department: 'CSE',
      mobileNumber: '9123456789',
      isEligible: true,
      qualifiedForRound2: true,
    },
    {
      _id: 'p-3',
      name: 'Karthik Raja',
      registerNumber: '24EC003',
      college: 'KCT',
      department: 'ECE',
      mobileNumber: '9988776655',
      isEligible: true,
      qualifiedForRound3: true,
    },
  ];

  const mockQuestions = [
    { _id: 'q-1', questionId: 'THIRAN-R1-001', round: 1, difficulty: 'easy', puzzle, answerKey: solved },
    { _id: 'q-2', questionId: 'THIRAN-R2-001', round: 2, difficulty: 'medium', puzzle, answerKey: solved },
    { _id: 'q-3', questionId: 'THIRAN-R3-001', round: 3, difficulty: 'medium', puzzle, answerKey: solved },
    { _id: 'q-unassigned', questionId: 'THIRAN-R1-050', round: 1, difficulty: 'easy', puzzle, answerKey: solved },
  ];

  const mockAssignments = [
    { _id: 'a-1', participantId: 'p-1', registerNumber: '24IT001', participantName: 'Aarav Kumar', round: 1, questionId: 'THIRAN-R1-001' },
    { _id: 'a-2', participantId: 'p-2', registerNumber: '24CS002', participantName: 'Divya Priya', round: 2, questionId: 'THIRAN-R2-001' },
    { _id: 'a-3', participantId: 'p-3', registerNumber: '24EC003', participantName: 'Karthik Raja', round: 3, questionId: 'THIRAN-R3-001' },
  ];

  const mockSubmissions = [];
  const mockEvaluations = [];

  dal.admins.findOne = async ({ email }) =>
    email === 'staff@sece.ac.in'
      ? { _id: 'staff-1', email: 'staff@sece.ac.in', name: 'Volunteer', role: 'STAFF', isActive: true }
      : null;

  dal.participants.find = async () => mockParticipants;
  dal.participants.findOne = async (q = {}) =>
    mockParticipants.find((p) => (q.registerNumber && p.registerNumber === q.registerNumber) || (q._id && p._id === q._id)) || null;

  dal.questions.findOne = async (q = {}) =>
    mockQuestions.find((item) => item.questionId === q.questionId) || null;

  dal.answerKeys.findOne = async (q = {}) => {
    const found = mockQuestions.find((item) => item.questionId === q.questionId);
    return found ? { questionId: found.questionId, round: found.round, solution: found.answerKey } : null;
  };

  dal.participants.findOneAndUpdate = async (q = {}, update = {}) => {
    const idx = mockParticipants.findIndex((p) => (q._id && p._id === q._id) || (q.registerNumber && p.registerNumber === q.registerNumber));
    if (idx === -1) return null;
    mockParticipants[idx] = { ...mockParticipants[idx], ...(update.$set || {}) };
    return mockParticipants[idx];
  };

  dal.paperAssignments.findOne = async (q = {}) =>
    mockAssignments.find((a) => (q._id && a._id === q._id) || (q.questionId && a.questionId === q.questionId)) || null;

  dal.submissions.findOne = async (q = {}) =>
    mockSubmissions.find((s) => {
      if (q._id && s._id !== q._id) return false;
      if (q.questionId && s.questionId !== q.questionId) return false;
      if (q.registerNumber && s.registerNumber !== q.registerNumber) return false;
      if (q.round !== undefined && s.round !== q.round) return false;
      return true;
    }) || null;

  dal.submissions.create = async (doc) => {
    const created = { ...doc, _id: `sub-${mockSubmissions.length + 1}`, createdAt: new Date().toISOString() };
    mockSubmissions.push(created);
    return created;
  };

  dal.submissions.findOneAndUpdate = async (q, update) => {
    const idx = mockSubmissions.findIndex((s) => s._id === q._id);
    if (idx === -1) return null;
    mockSubmissions[idx] = { ...mockSubmissions[idx], ...(update.$set || {}) };
    return mockSubmissions[idx];
  };

  dal.evaluations.findOne = async (q = {}) =>
    mockEvaluations.find((e) => (q.submissionId && e.submissionId === q.submissionId)) || null;

  dal.evaluations.findOneAndUpdate = async (q = {}, update = {}, opts = {}) => {
    const idx = mockEvaluations.findIndex((e) => q.submissionId && e.submissionId === q.submissionId);
    if (idx !== -1) {
      mockEvaluations[idx] = { ...mockEvaluations[idx], ...(update.$set || {}) };
      return mockEvaluations[idx];
    }
    if (opts.upsert) {
      const created = { ...(update.$set || {}), _id: `eval-${mockEvaluations.length + 1}` };
      mockEvaluations.push(created);
      return created;
    }
    return null;
  };

  dal.evaluations.create = async (doc) => {
    const created = { ...doc, _id: `eval-${mockEvaluations.length + 1}`, evaluatedAt: new Date().toISOString() };
    mockEvaluations.push(created);
    return created;
  };

  dal.settings.findOne = async () => ({ key: 'default', allowDuplicateSubmissions: false, lowConfidenceThreshold: 70 });
  dal.auditLogs.create = async (doc) => doc;

  const distributionsRouter = require('../routes/distributions');
  const submissionsRouter = require('../routes/submissions');
  const evaluationsRouter = require('../routes/evaluations');

  const app = express();
  app.use(express.json());
  app.use('/api/distributions', distributionsRouter);
  app.use('/api/submissions', submissionsRouter);
  app.use('/api/evaluations', evaluationsRouter);

  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const token = jwt.sign({ id: 'staff-1', email: 'staff@sece.ac.in', role: 'STAFF' }, JWT_SECRET);

  try {
    // 1. Invalid QR format -> 400
    const badQr = await reqJson(baseUrl, 'GET', '/api/distributions/by-question/THIRAN-R4-001?requireAssigned=true', null, token);
    assert.strictEqual(badQr.status, 400);

    // 2. Unassigned paper -> 404
    const unassigned = await reqJson(baseUrl, 'GET', '/api/distributions/by-question/THIRAN-R1-050?requireAssigned=true', null, token);
    assert.strictEqual(unassigned.status, 404);

    // 3. Wrong round -> 400
    const wrongRound = await reqJson(baseUrl, 'GET', '/api/distributions/by-question/THIRAN-R1-001?requireAssigned=true&expectedRound=2', null, token);
    assert.strictEqual(wrongRound.status, 400);

    // 4. Complete Round 1, Round 2, and Round 3 QR -> Submission -> Evaluation flow
    for (const [round, qId, reg] of [
      [1, 'THIRAN-R1-001', '24IT001'],
      [2, 'THIRAN-R2-001', '24CS002'],
      [3, 'THIRAN-R3-001', '24EC003'],
    ]) {
      const qrRes = await reqJson(baseUrl, 'GET', `/api/distributions/by-question/${qId}?requireAssigned=true`, null, token);
      assert.strictEqual(qrRes.status, 200);
      assert.strictEqual(qrRes.body.question.answerKey, undefined);
      assert.strictEqual(qrRes.body.participant.registerNumber, reg);
      assert.strictEqual(qrRes.body.existingSubmission, null);

      const subRes = await reqJson(
        baseUrl,
        'POST',
        '/api/submissions',
        {
          registerNumber: qrRes.body.participant.registerNumber,
          participantName: qrRes.body.participant.name,
          college: qrRes.body.participant.college,
          department: qrRes.body.participant.department,
          mobileNumber: qrRes.body.participant.mobileNumber,
          questionId: qrRes.body.question.questionId,
          assignmentId: qrRes.body.assignment._id,
          recognizedGrid: solved,
        },
        token
      );
      assert.strictEqual(subRes.status, 201);
      assert.strictEqual(subRes.body.submission.assignmentId, qrRes.body.assignment._id);
      assert.strictEqual(subRes.body.submission.round, round);

      const evalRes = await reqJson(
        baseUrl,
        'POST',
        `/api/evaluations/evaluate/${subRes.body.submission._id}`,
        { forceFinalize: true },
        token
      );
      assert.strictEqual(evalRes.status, 200);
      assert.strictEqual(evalRes.body.evaluation.score, 81);
      assert.strictEqual(evalRes.body.evaluation.maxScore, 81);

      // Finalized evaluation cannot be accidentally overwritten without allowReevaluate
      const overwriteBlocked = await reqJson(
        baseUrl,
        'POST',
        `/api/evaluations/evaluate/${subRes.body.submission._id}`,
        { forceFinalize: true },
        token
      );
      assert.strictEqual(overwriteBlocked.status, 409);

      // Manual correction + re-evaluation updates score and records correctionHistory
      const editedGrid = solved.map((row) => [...row]);
      // Change one non-clue cell to 0 (blank)
      let editedCell = null;
      for (let r = 0; r < 9 && !editedCell; r++) {
        for (let c = 0; c < 9 && !editedCell; c++) {
          if (puzzle[r][c] === 0) {
            editedGrid[r][c] = 0;
            editedCell = { r, c };
          }
        }
      }
      const corrRes = await reqJson(
        baseUrl,
        'PUT',
        `/api/submissions/${subRes.body.submission._id}/correct`,
        { recognizedGrid: editedGrid, verify: true },
        token
      );
      assert.strictEqual(corrRes.status, 200);
      assert.strictEqual(corrRes.body.changes.length, 1);
      assert.strictEqual(corrRes.body.submission.correctionHistory.length, 1);

      const reEvalRes = await reqJson(
        baseUrl,
        'POST',
        `/api/evaluations/evaluate/${subRes.body.submission._id}`,
        { forceFinalize: true, allowReevaluate: true },
        token
      );
      assert.strictEqual(reEvalRes.status, 200);
      assert.strictEqual(reEvalRes.body.evaluation.score, 80);

      // Duplicate scan detection on QR lookup + duplicate submission block
      const dupQr = await reqJson(baseUrl, 'GET', `/api/distributions/by-question/${qId}?requireAssigned=true`, null, token);
      assert.strictEqual(dupQr.status, 200);
      assert.ok(dupQr.body.existingSubmission);

      const dupSub = await reqJson(
        baseUrl,
        'POST',
        '/api/submissions',
        {
          registerNumber: qrRes.body.participant.registerNumber,
          participantName: qrRes.body.participant.name,
          questionId: qrRes.body.question.questionId,
          assignmentId: qrRes.body.assignment._id,
          recognizedGrid: solved,
        },
        token
      );
      assert.strictEqual(dupSub.status, 409);
    }

    // 5. Cross-participant assignment mismatch -> 403
    const crossParticipant = await reqJson(
      baseUrl,
      'POST',
      '/api/submissions',
      {
        registerNumber: '24CS002',
        participantName: 'Divya Priya',
        questionId: 'THIRAN-R1-001',
        assignmentId: 'a-1',
        recognizedGrid: solved,
      },
      token
    );
    assert.strictEqual(crossParticipant.status, 403);

    console.log('qr.scan.workflow.test.js PASSED (Round 1/2/3 + invalid QR + unassigned + wrong round + duplicate + mismatch)');
  } finally {
    dal.admins.findOne = origAdminsFindOne;
    dal.participants.findOne = origPartsFindOne;
    dal.participants.find = origPartsFind;
    dal.questions.findOne = origQFindOne;
    dal.answerKeys.findOne = origAkFindOne;
    dal.participants.findOneAndUpdate = origPartsUpdate;
    dal.paperAssignments.findOne = origAssignFindOne;
    dal.submissions.findOne = origSubFindOne;
    dal.submissions.create = origSubCreate;
    dal.submissions.findOneAndUpdate = origSubUpdate;
    dal.evaluations.findOne = origEvalFindOne;
    dal.evaluations.findOneAndUpdate = origEvalFindOneAndUpdate;
    dal.evaluations.create = origEvalCreate;
    dal.settings.findOne = origSettingsFindOne;
    dal.auditLogs.create = origAuditCreate;
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
