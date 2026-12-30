const assert = require('assert');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');

const dal = require('../services/dal');
const { JWT_SECRET } = require('../middleware/auth');

function reqJson(baseUrl, method, reqPath, token) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${baseUrl}${reqPath}`,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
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
    req.end();
  });
}

async function run() {
  const origAdminsFindOne = dal.admins.findOne;
  const origPartsFind = dal.participants.find;
  const origQuestionsFind = dal.questions.find;
  const origAssignFind = dal.paperAssignments.find;
  const origAssignFindOne = dal.paperAssignments.findOne;

  const emptyPuzzle = Array.from({ length: 9 }, () => Array(9).fill(0));
  emptyPuzzle[0][0] = 5;
  const secretSolution = Array.from({ length: 9 }, () => Array(9).fill(1));

  const mockParticipants = [
    {
      _id: 'p-1',
      name: 'Aarav Kumar',
      registerNumber: '24IT001',
      college: 'Sri Eshwar College of Engineering',
      department: 'IT',
      mobileNumber: '9876543210',
    },
    {
      _id: 'p-2',
      name: 'Divya Priya',
      registerNumber: '24CS002',
      college: 'PSG Tech',
      department: 'CSE',
      mobileNumber: '9123456789',
    },
    {
      _id: 'p-3',
      name: 'Karthik Raja',
      registerNumber: '24EC003',
      college: 'KCT',
      department: 'ECE',
      mobileNumber: '9988776655',
    },
  ];

  const mockQuestions = [
    {
      _id: 'q-1',
      questionId: 'THIRAN-R1-007',
      round: 1,
      difficulty: 'easy',
      puzzle: emptyPuzzle,
      answerKey: secretSolution,
      solution: secretSolution,
    },
    {
      _id: 'q-2',
      questionId: 'THIRAN-R2-012',
      round: 2,
      difficulty: 'medium',
      puzzle: emptyPuzzle,
      answerKey: secretSolution,
      solution: secretSolution,
    },
    {
      _id: 'q-3',
      questionId: 'THIRAN-R3-003',
      round: 3,
      difficulty: 'medium',
      puzzle: emptyPuzzle,
      answerKey: secretSolution,
      solution: secretSolution,
    },
  ];

  const mockAssignments = [
    {
      _id: 'a-1',
      participantId: 'p-1',
      registerNumber: '24IT001',
      participantName: 'Aarav Kumar',
      round: 1,
      questionId: 'THIRAN-R1-007',
      assignedAt: '2027-01-10T09:00:00.000Z',
    },
    {
      _id: 'a-2',
      participantId: 'p-2',
      registerNumber: '24CS002',
      participantName: 'Divya Priya',
      round: 2,
      questionId: 'THIRAN-R2-012',
      assignedAt: '2027-01-10T11:00:00.000Z',
    },
    {
      _id: 'a-3',
      participantId: 'p-3',
      registerNumber: '24EC003',
      participantName: 'Karthik Raja',
      round: 3,
      questionId: 'THIRAN-R3-003',
      assignedAt: '2027-01-10T14:00:00.000Z',
    },
    {
      _id: 'a-orphan',
      participantId: 'p-missing',
      registerNumber: '24XX999',
      participantName: 'Missing Student',
      round: 1,
      questionId: 'THIRAN-R1-007',
      assignedAt: '2027-01-10T09:05:00.000Z',
    },
  ];

  dal.admins.findOne = async ({ email }) =>
    email === 'staff@sece.ac.in'
      ? { _id: 'staff-1', email: 'staff@sece.ac.in', name: 'Staff', role: 'STAFF', isActive: true }
      : null;

  dal.participants.find = async () => mockParticipants;
  dal.questions.find = async () => mockQuestions;
  dal.paperAssignments.find = async (query = {}) =>
    mockAssignments.filter((a) => {
      if (query.round !== undefined && a.round !== query.round) return false;
      if (query.questionId !== undefined && a.questionId !== query.questionId) return false;
      if (query.registerNumber !== undefined && a.registerNumber !== query.registerNumber) return false;
      return true;
    });
  dal.paperAssignments.findOne = async (query = {}) =>
    mockAssignments.find((a) => (query._id ? a._id === query._id : false)) || null;

  const distributionsRouter = require('../routes/distributions');
  const app = express();
  app.use(express.json());
  app.use('/api/distributions', distributionsRouter);

  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const token = jwt.sign({ id: 'staff-1', email: 'staff@sece.ac.in', role: 'STAFF' }, JWT_SECRET);

  try {
    // 1. Unauthenticated rejected
    const unauth = await reqJson(baseUrl, 'GET', '/api/distributions/print-payload?round=1');
    assert.strictEqual(unauth.status, 401);

    // 2. Invalid round rejected
    const badRound = await reqJson(baseUrl, 'GET', '/api/distributions/print-payload?round=4', token);
    assert.strictEqual(badRound.status, 400);

    // 3. Bulk Round 1: returns 1 valid item and skips 1 orphan assignment
    const r1Bulk = await reqJson(baseUrl, 'GET', '/api/distributions/print-payload?round=1', token);
    assert.strictEqual(r1Bulk.status, 200);
    assert.strictEqual(r1Bulk.body.validCount, 1);
    assert.strictEqual(r1Bulk.body.invalidCount, 1);
    const item1 = r1Bulk.body.items[0];
    assert.strictEqual(item1.participant.name, 'Aarav Kumar');
    assert.strictEqual(item1.participant.registerNumber, '24IT001');
    assert.strictEqual(item1.participant.college, 'Sri Eshwar College of Engineering');
    assert.strictEqual(item1.participant.department, 'IT');
    assert.strictEqual(item1.participant.mobileNumber, '9876543210');
    assert.strictEqual(item1.question.questionId, 'THIRAN-R1-007');
    assert.strictEqual(item1.paperNumber, 7);
    assert.strictEqual(item1.qrPayload, JSON.stringify({ questionId: 'THIRAN-R1-007', round: 1 }));
    assert.strictEqual(item1.question.answerKey, undefined);
    assert.strictEqual(item1.question.solution, undefined);

    // 4. Individual Round 2 by Question ID
    const r2Single = await reqJson(
      baseUrl,
      'GET',
      '/api/distributions/print-payload?round=2&questionId=THIRAN-R2-012',
      token
    );
    assert.strictEqual(r2Single.status, 200);
    assert.strictEqual(r2Single.body.items.length, 1);
    assert.strictEqual(r2Single.body.items[0].participant.name, 'Divya Priya');
    assert.strictEqual(r2Single.body.items[0].paperNumber, 12);
    assert.strictEqual(
      r2Single.body.items[0].qrPayload,
      JSON.stringify({ questionId: 'THIRAN-R2-012', round: 2 })
    );

    // 5. Individual Round 3 by Register Number
    const r3Single = await reqJson(
      baseUrl,
      'GET',
      '/api/distributions/print-payload?round=3&registerNumber=24EC003',
      token
    );
    assert.strictEqual(r3Single.status, 200);
    assert.strictEqual(r3Single.body.items.length, 1);
    assert.strictEqual(r3Single.body.items[0].question.questionId, 'THIRAN-R3-003');
    assert.strictEqual(r3Single.body.items[0].paperNumber, 3);

    // 6. Prevent Round 1 question from being printed as Round 2
    const wrongRoundQ = await reqJson(
      baseUrl,
      'GET',
      '/api/distributions/print-payload?round=2&questionId=THIRAN-R1-007',
      token
    );
    assert.strictEqual(wrongRoundQ.status, 400);

    // 7. Prevent Round 1 assignmentId from being printed as Round 3
    const wrongRoundAssign = await reqJson(
      baseUrl,
      'GET',
      '/api/distributions/print-payload?round=3&assignmentId=a-1',
      token
    );
    assert.strictEqual(wrongRoundAssign.status, 400);

    // 8. Missing assignment returns 404
    const missingAssign = await reqJson(
      baseUrl,
      'GET',
      '/api/distributions/print-payload?round=1&questionId=THIRAN-R1-099',
      token
    );
    assert.strictEqual(missingAssign.status, 404);

    // 9. Single orphan assignment returns 400
    const orphanSingle = await reqJson(
      baseUrl,
      'GET',
      '/api/distributions/print-payload?round=1&assignmentId=a-orphan',
      token
    );
    assert.strictEqual(orphanSingle.status, 400);

    console.log('print.payload.test.js PASSED (9/9 assertions)');
  } finally {
    dal.admins.findOne = origAdminsFindOne;
    dal.participants.find = origPartsFind;
    dal.questions.find = origQuestionsFind;
    dal.paperAssignments.find = origAssignFind;
    dal.paperAssignments.findOne = origAssignFindOne;
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
