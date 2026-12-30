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

async function run() {
  const origAdmins = dal.admins.findOne;
  const origPartsFind = dal.participants.find;
  const origPartsFindOne = dal.participants.findOne;
  const origPartsCreate = dal.participants.create;
  const origQFindOne = dal.questions.findOne;
  const origAssignFind = dal.paperAssignments.find;
  const origAssignFindOne = dal.paperAssignments.findOne;
  const origAssignCreate = dal.paperAssignments.create;
  const origSubFind = dal.submissions.find;
  const origSubFindOne = dal.submissions.findOne;
  const origEvalFind = dal.evaluations.find;

  const mockParts = [];
  const mockAssignments = [];
  const mockQuestions = [
    { questionId: 'THIRAN-R1-005', round: 1, puzzle: Array.from({ length: 9 }, () => Array(9).fill(0)) },
    { questionId: 'THIRAN-R2-001', round: 2, puzzle: Array.from({ length: 9 }, () => Array(9).fill(0)) },
  ];

  try {
    dal.admins.findOne = async ({ email }) =>
      email === 'staff@sece.ac.in' ? { _id: 's1', email, role: 'STAFF', isActive: true } : null;

    dal.participants.find = async () => mockParts.map((p) => ({ ...p }));
    dal.participants.findOne = async (q = {}) =>
      mockParts.find((p) => (q._id ? p._id === q._id : p.registerNumber === q.registerNumber)) || null;
    dal.participants.create = async (item) => {
      const doc = { _id: `p_${mockParts.length + 1}`, ...item };
      mockParts.push(doc);
      return doc;
    };
    dal.questions.findOne = async (q = {}) =>
      mockQuestions.find((x) => x.questionId === q.questionId && (!q.round || x.round === q.round)) || null;
    dal.paperAssignments.find = async (q = {}) =>
      mockAssignments.filter((a) => {
        if (q.round && a.round !== q.round) return false;
        if (q.registerNumber && a.registerNumber !== q.registerNumber) return false;
        return true;
      });
    dal.paperAssignments.findOne = async (q = {}) =>
      mockAssignments.find((a) => a.questionId === q.questionId && (!q.round || a.round === q.round)) || null;
    dal.paperAssignments.create = async (item) => {
      const doc = { _id: `asg_${mockAssignments.length + 1}`, ...item };
      mockAssignments.push(doc);
      return doc;
    };
    dal.submissions.find = async () => [];
    dal.submissions.findOne = async () => null;
    dal.evaluations.find = async () => [];

    const app = express();
    app.use(express.json());
    app.use('/api/participants', require('../routes/participants'));
    app.use('/api/distributions', require('../routes/distributions'));

    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const staffToken = jwt.sign({ id: 's1', email: 'staff@sece.ac.in', role: 'STAFF' }, JWT_SECRET);

    try {
      // 1. Round 1 registration with paper serial number "5" -> THIRAN-R1-005
      const regRes = await reqJson(
        baseUrl,
        'POST',
        '/api/participants',
        {
          name: 'Deepak S',
          registerNumber: '23CS001',
          college: 'SECE',
          department: 'IT',
          mobileNumber: '9876543210',
          round1PaperNumber: '5',
          qualifiedForRound2: true,
        },
        staffToken
      );
      assert.strictEqual(regRes.status, 201);
      assert.strictEqual(regRes.body.assignment.questionId, 'THIRAN-R1-005');
      assert.strictEqual(regRes.body.assignment.assignedBy, 'staff@sece.ac.in');

      // 2. Duplicate R1 paper assignment blocked (409); wrong-round blocked (400)
      const dupPaper = await reqJson(
        baseUrl,
        'POST',
        '/api/participants',
        {
          name: 'Other Student',
          registerNumber: '23CS002',
          college: 'SECE',
          department: 'CSE',
          mobileNumber: '9876543211',
          round1PaperNumber: 'THIRAN-R1-005',
        },
        staffToken
      );
      assert.strictEqual(dupPaper.status, 409);

      const wrongRound = await reqJson(
        baseUrl,
        'POST',
        '/api/participants',
        {
          name: 'Other Student',
          registerNumber: '23CS002',
          college: 'SECE',
          department: 'CSE',
          mobileNumber: '9876543211',
          round1PaperNumber: 'THIRAN-R2-001',
        },
        staffToken
      );
      assert.strictEqual(wrongRound.status, 400);

      // 3. Round 2 partial search by mobile number & name finds existing participant without duplicate creation
      const searchMobile = await reqJson(baseUrl, 'GET', '/api/participants?search=98765', null, staffToken);
      assert.strictEqual(searchMobile.status, 200);
      assert.strictEqual(searchMobile.body.participants.length, 1);
      assert.strictEqual(searchMobile.body.participants[0].registerNumber, '23CS001');

      // 4. Round 2 paper assignment via QR Question ID
      const r2Assign = await reqJson(
        baseUrl,
        'POST',
        '/api/distributions/assign',
        { round: 2, participantId: regRes.body.participant._id, questionId: 'THIRAN-R2-001' },
        staffToken
      );
      assert.strictEqual(r2Assign.status, 201);
      assert.strictEqual(mockParts.length, 1, 'Round 2 assignment must never create a duplicate participant');

      // 5. QR lookup on distributions & participant details shows both Round 1 and Round 2 separately
      const qrDist = await reqJson(baseUrl, 'GET', '/api/distributions/by-question/THIRAN-R1-005', null, staffToken);
      assert.strictEqual(qrDist.status, 200);
      assert.strictEqual(qrDist.body.participant.registerNumber, '23CS001');

      const details = await reqJson(baseUrl, 'GET', '/api/participants/by-question/THIRAN-R1-005', null, staffToken);
      assert.strictEqual(details.status, 200);
      assert.strictEqual(details.body.rounds.length, 2);
      assert.strictEqual(details.body.rounds[0].paperNumber, 5);
      assert.strictEqual(details.body.rounds[1].paperNumber, 1);
    } finally {
      server.close();
    }

    console.log('✓ Round 1 registration + paper #5, Round 2 partial search + QR assign, and QR lookup verified!');
  } finally {
    dal.admins.findOne = origAdmins;
    dal.participants.find = origPartsFind;
    dal.participants.findOne = origPartsFindOne;
    dal.participants.create = origPartsCreate;
    dal.questions.findOne = origQFindOne;
    dal.paperAssignments.find = origAssignFind;
    dal.paperAssignments.findOne = origAssignFindOne;
    dal.paperAssignments.create = origAssignCreate;
    dal.submissions.find = origSubFind;
    dal.submissions.findOne = origSubFindOne;
    dal.evaluations.find = origEvalFind;
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
