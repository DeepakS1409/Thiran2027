const assert = require('assert');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');

const dal = require('../services/dal');
const { JWT_SECRET } = require('../middleware/auth');

function getJson(baseUrl, reqPath, token) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${baseUrl}${reqPath}`,
      {
        method: 'GET',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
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
  const origAdmins = dal.admins.findOne;
  const origSubFindOne = dal.submissions.findOne;
  const origSubFind = dal.submissions.find;
  const origAssignFindOne = dal.paperAssignments.findOne;
  const origAssignFind = dal.paperAssignments.find;
  const origPartFindOne = dal.participants.findOne;
  const origEvalFind = dal.evaluations.find;
  const origQFindOne = dal.questions.findOne;

  try {
    dal.admins.findOne = async ({ email }) => {
      if (email === 'staff@sece.ac.in') {
        return { _id: 's1', email, name: 'Staff', role: 'STAFF', isActive: true };
      }
      return null;
    };

    const mockSubs = [
      {
        _id: 'sub_r1',
        participantId: 'p1',
        registerNumber: '23CS001',
        participantName: 'Deepak S',
        college: 'SECE',
        department: 'IT',
        mobileNumber: '9876543210',
        round: 1,
        questionId: 'THIRAN-R1-005',
        recognizedGrid: Array.from({ length: 9 }, () => Array(9).fill(1)),
        status: 'evaluated',
      },
      {
        _id: 'sub_r2',
        participantId: 'p1',
        registerNumber: '23CS001',
        participantName: 'Deepak S',
        college: 'SECE',
        department: 'IT',
        mobileNumber: '9876543210',
        round: 2,
        questionId: 'THIRAN-R2-003',
        recognizedGrid: Array.from({ length: 9 }, () => Array(9).fill(2)),
        status: 'evaluated',
      },
    ];

    dal.submissions.findOne = async ({ questionId }) =>
      mockSubs.find((s) => s.questionId === questionId) || null;
    dal.submissions.find = async ({ registerNumber }) =>
      mockSubs.filter((s) => s.registerNumber === registerNumber);
    dal.paperAssignments.findOne = async () => null;
    dal.paperAssignments.find = async () => [];
    dal.participants.findOne = async ({ registerNumber }) =>
      registerNumber === '23CS001'
        ? {
            _id: 'p1',
            name: 'Deepak S',
            registerNumber: '23CS001',
            college: 'SECE',
            department: 'IT',
            mobileNumber: '9876543210',
          }
        : null;
    dal.evaluations.find = async ({ registerNumber }) =>
      registerNumber === '23CS001'
        ? [
            { _id: 'e1', submissionId: 'sub_r1', score: 75, maxScore: 81, correctCells: 75, incorrectCells: 2, missingCells: 4, approvedForPublish: true },
            { _id: 'e2', submissionId: 'sub_r2', score: 60, maxScore: 81, correctCells: 60, incorrectCells: 5, missingCells: 16, approvedForPublish: false },
          ]
        : [];
    dal.questions.findOne = async ({ questionId }) => ({
      questionId,
      puzzle: Array.from({ length: 9 }, () => Array(9).fill(0)),
    });

    const participantRoutes = require('../routes/participants');
    const app = express();
    app.use('/api/participants', participantRoutes);

    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const staffToken = jwt.sign({ id: 's1', email: 'staff@sece.ac.in', role: 'STAFF' }, JWT_SECRET);

    try {
      const unauth = await getJson(baseUrl, '/api/participants/by-question/THIRAN-R1-005');
      assert.strictEqual(unauth.status, 401);

      const badFormat = await getJson(baseUrl, '/api/participants/by-question/INVALID', staffToken);
      assert.strictEqual(badFormat.status, 400);

      const notFound = await getJson(baseUrl, '/api/participants/by-question/THIRAN-R1-999', staffToken);
      assert.strictEqual(notFound.status, 404);

      const okRes = await getJson(baseUrl, '/api/participants/by-question/THIRAN-R1-005', staffToken);
      assert.strictEqual(okRes.status, 200);
      assert.strictEqual(okRes.body.matchedQuestionId, 'THIRAN-R1-005');
      assert.strictEqual(okRes.body.participant.name, 'Deepak S');
      assert.strictEqual(okRes.body.participant.mobileNumber, '9876543210');
      assert.strictEqual(okRes.body.rounds.length, 2);
      assert.strictEqual(okRes.body.rounds[0].round, 1);
      assert.strictEqual(okRes.body.rounds[0].evaluation.score, 75);
      assert.strictEqual(okRes.body.rounds[1].round, 2);
      assert.strictEqual(okRes.body.rounds[1].evaluation.score, 60);
    } finally {
      server.close();
    }

    console.log('✓ QR Question ID lookup auth (401), validation (400/404), and multi-round details verified');
  } finally {
    dal.admins.findOne = origAdmins;
    dal.submissions.findOne = origSubFindOne;
    dal.submissions.find = origSubFind;
    dal.paperAssignments.findOne = origAssignFindOne;
    dal.paperAssignments.find = origAssignFind;
    dal.participants.findOne = origPartFindOne;
    dal.evaluations.find = origEvalFind;
    dal.questions.findOne = origQFindOne;
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
