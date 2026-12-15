const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const db = require('../config/db');
const dal = require('../services/dal');
const models = require('../models');
const { JWT_SECRET } = require('../middleware/auth');

function requestJson(baseUrl, method, reqPath, token) {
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
  const origGetDbMode = db.getDbMode;
  const origStartSession = mongoose.startSession;

  const origDalAdminsFindOne = dal.admins.findOne;
  const origDalSubsFind = dal.submissions.find;
  const origDalSubsFindOne = dal.submissions.findOne;
  const origDalSubsCount = dal.submissions.countDocuments;
  const origDalSubsDeleteOne = dal.submissions.deleteOne;
  const origDalEvalsFind = dal.evaluations.find;
  const origDalEvalsDeleteMany = dal.evaluations.deleteMany;
  const origDalAuditFind = dal.auditLogs.find;
  const origDalAuditCreate = dal.auditLogs.create;

  const uploadsDir = path.resolve(__dirname, '..', 'uploads');
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
  const testFile1 = path.join(uploadsDir, 'test_delete_unique.png');
  const testFileShared = path.join(uploadsDir, 'test_delete_shared.png');
  fs.writeFileSync(testFile1, 'fake-png-1');
  fs.writeFileSync(testFileShared, 'fake-png-shared');

  const sub1Id = new mongoose.Types.ObjectId().toString();
  const sub2Id = new mongoose.Types.ObjectId().toString();
  const eval1Id = new mongoose.Types.ObjectId().toString();
  const eval2Id = new mongoose.Types.ObjectId().toString();

  let mockSubs = [
    {
      _id: sub1Id,
      participantId: 'part_1',
      participantName: 'Test Student',
      registerNumber: '23CS999',
      college: 'SECE',
      department: 'CSE',
      round: 1,
      questionId: 'THIRAN-R1-001',
      recognizedGrid: Array.from({ length: 9 }, () => Array(9).fill(0)),
      scanImageUrl: '/uploads/test_delete_unique.png',
      status: 'evaluated',
    },
    {
      _id: sub2Id,
      participantId: 'part_2',
      participantName: 'Real Student',
      registerNumber: '23CS010',
      college: 'SECE',
      department: 'CSE',
      round: 1,
      questionId: 'THIRAN-R1-002',
      recognizedGrid: Array.from({ length: 9 }, () => Array(9).fill(0)),
      scanImageUrl: '/uploads/test_delete_shared.png',
      status: 'evaluated',
    },
  ];

  let mockEvals = [
    {
      _id: eval1Id,
      submissionId: sub1Id,
      participantId: 'part_1',
      participantName: 'Test Student',
      registerNumber: '23CS999',
      round: 1,
      score: 45,
      maxScore: 81,
      approvedForPublish: true,
      questionId: 'THIRAN-R1-001',
    },
    {
      _id: eval2Id,
      submissionId: sub2Id,
      participantId: 'part_2',
      participantName: 'Real Student',
      registerNumber: '23CS010',
      round: 1,
      score: 79,
      maxScore: 81,
      approvedForPublish: true,
      questionId: 'THIRAN-R1-002',
    },
  ];

  const mockAudits = [];

  try {
    db.getDbMode = () => 'local-json';

    dal.admins.findOne = async ({ email }) => {
      if (email === 'owner@sece.ac.in') {
        return { _id: 'super_1', email: 'owner@sece.ac.in', name: 'Owner', role: 'SUPER_ADMIN', isActive: true };
      }
      if (email === 'volunteer@sece.ac.in') {
        return { _id: 'staff_1', email: 'volunteer@sece.ac.in', name: 'Volunteer', role: 'STAFF', isActive: true };
      }
      return null;
    };

    dal.submissions.find = async (query = {}) => {
      return mockSubs.filter((s) =>
        Object.entries(query).every(([k, v]) => String(s[k]) === String(v))
      );
    };
    dal.submissions.findOne = async (query = {}) => {
      return (
        mockSubs.find((s) => Object.entries(query).every(([k, v]) => String(s[k]) === String(v))) ||
        null
      );
    };
    dal.submissions.countDocuments = async (query = {}) => {
      return mockSubs.filter((s) =>
        Object.entries(query).every(([k, v]) => String(s[k]) === String(v))
      ).length;
    };
    dal.submissions.deleteOne = async ({ _id }) => {
      const before = mockSubs.length;
      mockSubs = mockSubs.filter((s) => String(s._id) !== String(_id));
      return { deletedCount: before - mockSubs.length };
    };

    dal.evaluations.find = async (query = {}) => {
      return mockEvals.filter((e) =>
        Object.entries(query).every(([k, v]) => String(e[k]) === String(v))
      );
    };
    dal.evaluations.deleteMany = async ({ submissionId }) => {
      const before = mockEvals.length;
      mockEvals = mockEvals.filter((e) => String(e.submissionId) !== String(submissionId));
      return { deletedCount: before - mockEvals.length };
    };

    dal.auditLogs.find = async () => mockAudits;
    dal.auditLogs.create = async (entry) => {
      const created = { _id: `audit_${mockAudits.length + 1}`, ...entry };
      mockAudits.push(created);
      return created;
    };

    const verificationRoutes = require('../routes/verification');
    const evaluationRoutes = require('../routes/evaluations');
    const app = express();
    app.use(express.json());
    app.use('/api/verification', verificationRoutes);
    app.use('/api/evaluations', evaluationRoutes);

    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const superToken = jwt.sign({ id: 'super_1', email: 'owner@sece.ac.in', role: 'SUPER_ADMIN' }, JWT_SECRET);
    const staffToken = jwt.sign({ id: 'staff_1', email: 'volunteer@sece.ac.in', role: 'STAFF' }, JWT_SECRET);

    try {
      // 1. Unauthenticated & STAFF blocked
      const unauth = await requestJson(baseUrl, 'DELETE', `/api/verification/submissions/${sub1Id}`);
      assert.strictEqual(unauth.status, 401);

      const staffDel = await requestJson(baseUrl, 'DELETE', `/api/verification/submissions/${sub1Id}`, staffToken);
      assert.strictEqual(staffDel.status, 403);
      assert.strictEqual(mockSubs.length, 2);
      assert.strictEqual(mockEvals.length, 2);

      // 2. Non-existent ID returns 404
      const missingRes = await requestJson(
        baseUrl,
        'DELETE',
        `/api/verification/submissions/${new mongoose.Types.ObjectId().toString()}`,
        superToken
      );
      assert.strictEqual(missingRes.status, 404);

      // 3. SUPER_ADMIN deletes sub1Id -> removes submission, linked evaluation, unique scan file, logs audit
      const delRes = await requestJson(baseUrl, 'DELETE', `/api/verification/submissions/${sub1Id}`, superToken);
      assert.strictEqual(delRes.status, 200);
      assert.strictEqual(delRes.body.deletedSubmissionId, sub1Id);
      assert.strictEqual(delRes.body.deletedEvaluationCount, 1);
      assert.strictEqual(delRes.body.scanImageDeleted, true);
      assert.strictEqual(fs.existsSync(testFile1), false, 'Unique scan image should be deleted');
      assert.strictEqual(fs.existsSync(testFileShared), true, 'Unrelated scan image must be preserved');

      // 4. Verification Center list & Leaderboard no longer contain deleted record, while sub2/eval2 remain
      const vcRes = await requestJson(baseUrl, 'GET', '/api/verification/submissions', superToken);
      assert.strictEqual(vcRes.status, 200);
      assert.strictEqual(vcRes.body.submissions.length, 1);
      assert.strictEqual(vcRes.body.submissions[0]._id, sub2Id);

      const lbRes = await requestJson(baseUrl, 'GET', '/api/evaluations/leaderboard', superToken);
      assert.strictEqual(lbRes.status, 200);
      assert.strictEqual(lbRes.body.leaderboard.length, 1);
      assert.strictEqual(lbRes.body.leaderboard[0]._id, eval2Id);

      assert.strictEqual(mockAudits.length, 1);
      assert.strictEqual(mockAudits[0].action, 'DELETE_VERIFICATION_RECORD');
      assert.strictEqual(mockAudits[0].entityId, sub1Id);

      // 5. Atlas transaction path + invalid ObjectId check + rollback on failure
      db.getDbMode = () => 'mongodb-atlas';
      const invalidIdRes = await requestJson(baseUrl, 'DELETE', '/api/verification/submissions/not-an-object-id', superToken);
      assert.strictEqual(invalidIdRes.status, 400);

      let txStarted = false;
      let txAborted = false;
      let txEnded = false;
      mongoose.startSession = async () => ({
        inTransaction: () => txStarted && !txAborted,
        startTransaction: () => {
          txStarted = true;
        },
        commitTransaction: async () => {},
        abortTransaction: async () => {
          txAborted = true;
        },
        endSession: async () => {
          txEnded = true;
        },
      });

      const origEvalModelDelMany = models.Evaluation.deleteMany;
      const origSubModelDelOne = models.Submission.deleteOne;
      models.Evaluation.deleteMany = async () => ({ deletedCount: 1 });
      models.Submission.deleteOne = async () => {
        throw new Error('Simulated Atlas write failure');
      };

      const failRes = await requestJson(baseUrl, 'DELETE', `/api/verification/submissions/${sub2Id}`, superToken);
      assert.strictEqual(failRes.status, 500);
      assert.strictEqual(txStarted, true);
      assert.strictEqual(txAborted, true);
      assert.strictEqual(txEnded, true);
      assert.strictEqual(fs.existsSync(testFileShared), true, 'Scan file must not be deleted if DB tx fails');

      models.Evaluation.deleteMany = origEvalModelDelMany;
      models.Submission.deleteOne = origSubModelDelOne;
    } finally {
      server.close();
    }

    console.log('✓ Verification Center DELETE RBAC (401/403), validation (400/404) verified');
    console.log('✓ Linked submission, evaluation, leaderboard sync, scan file cleanup, and audit log verified');
    console.log('✓ MongoDB Atlas transaction rollback on failure verified');
  } finally {
    db.getDbMode = origGetDbMode;
    mongoose.startSession = origStartSession;
    dal.admins.findOne = origDalAdminsFindOne;
    dal.submissions.find = origDalSubsFind;
    dal.submissions.findOne = origDalSubsFindOne;
    dal.submissions.countDocuments = origDalSubsCount;
    dal.submissions.deleteOne = origDalSubsDeleteOne;
    dal.evaluations.find = origDalEvalsFind;
    dal.evaluations.deleteMany = origDalEvalsDeleteMany;
    dal.auditLogs.find = origDalAuditFind;
    dal.auditLogs.create = origDalAuditCreate;
    if (fs.existsSync(testFile1)) fs.unlinkSync(testFile1);
    if (fs.existsSync(testFileShared)) fs.unlinkSync(testFileShared);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
