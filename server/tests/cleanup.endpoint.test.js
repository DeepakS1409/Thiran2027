const assert = require('assert');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const db = require('../config/db');
const dal = require('../services/dal');
const { JWT_SECRET } = require('../middleware/auth');
const { Evaluation, Submission, Question, AnswerKey, Admin, AuditLog } = require('../models');

async function run() {
  const origGetDbMode = db.getDbMode;
  const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  const origDalAdminsFindOne = dal.admins.findOne;

  const origEvalFind = Evaluation.find;
  const origEvalDeleteOne = Evaluation.deleteOne;
  const origEvalCount = Evaluation.countDocuments;
  const origSubFind = Submission.find;
  const origSubDeleteOne = Submission.deleteOne;
  const origQCount = Question.countDocuments;
  const origAkCount = AnswerKey.countDocuments;
  const origAdminCount = Admin.countDocuments;
  const origAuditCreate = AuditLog.create;

  let mockEvals = [
    {
      _id: 'eval_deepak_01',
      submissionId: 'sub_deepak_01',
      participantName: 'Deepak S',
      registerNumber: '01',
      round: 1,
      score: 48,
      maxScore: 81,
      approvedForPublish: true,
      questionId: 'THIRAN-R1-001',
    },
    {
      _id: 'eval_other_02',
      submissionId: 'sub_other_02',
      participantName: 'Real Student',
      registerNumber: '23CS010',
      round: 1,
      score: 75,
      maxScore: 81,
      approvedForPublish: true,
      questionId: 'THIRAN-R1-002',
    },
  ];
  let mockSubs = [
    {
      _id: 'sub_deepak_01',
      participantName: 'Deepak S',
      registerNumber: '01',
      round: 1,
      questionId: 'THIRAN-R1-001',
      status: 'evaluated',
    },
    {
      _id: 'sub_other_02',
      participantName: 'Real Student',
      registerNumber: '23CS010',
      round: 1,
      questionId: 'THIRAN-R1-002',
      status: 'evaluated',
    },
  ];
  const mockAudits = [];

  dal.admins.findOne = async ({ email }) => {
    if (email === 'owner@sece.ac.in') {
      return { _id: 'adm1', email, name: 'Owner', role: 'SUPER_ADMIN', isActive: true };
    }
    if (email === 'staff@sece.ac.in') {
      return { _id: 'stf1', email, name: 'Volunteer', role: 'STAFF', isActive: true };
    }
    return null;
  };

  Evaluation.find = () => ({
    lean: async () => mockEvals.filter((e) => e.round === 1 && (e.registerNumber === '01' || /^deepak\s*s$/i.test(e.participantName))),
  });
  Evaluation.deleteOne = async ({ _id }) => {
    mockEvals = mockEvals.filter((e) => e._id !== _id);
    return { deletedCount: 1 };
  };
  Evaluation.countDocuments = async () => mockEvals.length;

  Submission.find = (q) => ({
    lean: async () => mockSubs.filter((s) => (q._id?.$in || []).includes(s._id)),
  });
  Submission.deleteOne = async ({ _id }) => {
    mockSubs = mockSubs.filter((s) => s._id !== _id);
    return { deletedCount: 1 };
  };

  Question.countDocuments = async () => 250;
  AnswerKey.countDocuments = async () => 250;
  Admin.countDocuments = async () => 2;
  AuditLog.create = async (doc) => {
    mockAudits.push(doc);
    return doc;
  };

  const cleanupRouter = require('../routes/cleanup');
  const app = express();
  app.use(express.json());
  app.use('/api/cleanup', cleanupRouter);

  const server = http.createServer(app);
  await new Promise((r) => server.listen(5071, '127.0.0.1', r));
  const url = 'http://127.0.0.1:5071/api/cleanup/test-leaderboard-entry';

  const ownerToken = jwt.sign({ email: 'owner@sece.ac.in', role: 'SUPER_ADMIN' }, JWT_SECRET);
  const staffToken = jwt.sign({ email: 'staff@sece.ac.in', role: 'STAFF' }, JWT_SECRET);

  try {
    // 1. Unauthenticated -> 401
    assert.strictEqual((await fetch(url)).status, 401);

    // 2. STAFF -> 403
    assert.strictEqual(
      (await fetch(url, { headers: { Authorization: `Bearer ${staffToken}` } })).status,
      403
    );

    // 3. Non-Atlas -> 503
    db.getDbMode = () => 'local-json';
    assert.strictEqual(
      (await fetch(url, { headers: { Authorization: `Bearer ${ownerToken}` } })).status,
      503
    );
    console.log('✓ Auth (401), STAFF RBAC (403), and non-Atlas refusal (503) verified');

    // 4. Atlas connected -> Read-only GET audit
    db.getDbMode = () => 'mongodb-atlas';
    Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });

    const auditRes = await fetch(url, { headers: { Authorization: `Bearer ${ownerToken}` } });
    assert.strictEqual(auditRes.status, 200);
    const auditBody = await auditRes.json();
    assert.strictEqual(auditBody.readOnly, true);
    assert.strictEqual(auditBody.deletionCounts.evaluations, 1);
    assert.strictEqual(auditBody.deletionCounts.submissions, 1);
    assert.strictEqual(auditBody.matches.evaluations[0]._id, 'eval_deepak_01');
    assert.strictEqual(mockEvals.length, 2, 'Read-only audit must not delete anything');
    console.log('✓ Read-only audit returned exact IDs and did not delete records');

    // 5. POST without confirmation -> 400
    const noConfirm = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({}),
    });
    assert.strictEqual(noConfirm.status, 400);

    // 6. POST with explicit confirmation -> deletes ONLY Deepak S (01), preserves others & logs audit
    const delRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ confirmToken: 'DELETE_DEEPAK_01_R1', includeSubmission: true }),
    });
    assert.strictEqual(delRes.status, 200);
    const delBody = await delRes.json();
    assert.deepStrictEqual(delBody.deletedEvaluationIds, ['eval_deepak_01']);
    assert.deepStrictEqual(delBody.deletedSubmissionIds, ['sub_deepak_01']);
    assert.strictEqual(mockEvals.length, 1);
    assert.strictEqual(mockEvals[0]._id, 'eval_other_02');
    assert.strictEqual(mockSubs.length, 1);
    assert.strictEqual(delBody.verifiedCounts.preservedQuestions, 250);
    assert.strictEqual(delBody.verifiedCounts.preservedAnswerKeys, 250);
    assert.strictEqual(mockAudits.length, 1);
    assert.strictEqual(mockAudits[0].action, 'CLEANUP_TEST_LEADERBOARD_ENTRY');
    console.log('✓ Confirmed cleanup deleted only target entry, preserved others, and logged audit');
  } finally {
    server.close();
    db.getDbMode = origGetDbMode;
    if (origReadyState) Object.defineProperty(mongoose.connection, 'readyState', origReadyState);
    dal.admins.findOne = origDalAdminsFindOne;
    Evaluation.find = origEvalFind;
    Evaluation.deleteOne = origEvalDeleteOne;
    Evaluation.countDocuments = origEvalCount;
    Submission.find = origSubFind;
    Submission.deleteOne = origSubDeleteOne;
    Question.countDocuments = origQCount;
    AnswerKey.countDocuments = origAkCount;
    Admin.countDocuments = origAdminCount;
    AuditLog.create = origAuditCreate;
  }
}

run().catch((err) => {
  console.error('CLEANUP ENDPOINT TEST FAILED:', err);
  process.exit(1);
});
