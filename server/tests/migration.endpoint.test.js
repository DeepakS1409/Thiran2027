const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const mongoose = require('mongoose');
const { spawn } = require('child_process');

const db = require('../config/db');
const { Admin, CompetitionSettings, AuditLog } = require('../models');

const PORT = 5068;
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_STORE = path.join(__dirname, '..', 'data', 'migration_endpoint_test_store.json');

function startServer(extraEnv = {}) {
  return spawn('node', ['index.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(PORT),
      MONGODB_URI: '',
      STORE_FILE: TEST_STORE,
      ADMIN_EMAIL: 'owner@sece.ac.in',
      ADMIN_PASSWORD: 'OwnerPassword123',
      MIGRATION_SECRET: '',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitForHealth(retries = 50) {
  for (let i = 0; i < retries; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return r.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server did not start');
}

async function testLiveGuardsAndRateLimit() {
  if (fs.existsSync(TEST_STORE)) fs.unlinkSync(TEST_STORE);

  let proc = startServer({ MIGRATION_SECRET: '' });
  try {
    await waitForHealth();
    const res = await fetch(`${BASE}/api/migration/super-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-migration-secret': 'anything' },
    });
    assert.strictEqual(res.status, 404);
    console.log('✓ Endpoint disabled (404) when MIGRATION_SECRET is unset');
  } finally {
    proc.kill();
    await new Promise((r) => setTimeout(r, 400));
  }

  const strongSecret = 'SuperLongRandomMigrationSecret2027XYZ!';
  proc = startServer({ MIGRATION_SECRET: strongSecret });
  try {
    await waitForHealth();
    assert.strictEqual((await fetch(`${BASE}/api/migration/super-admin`)).status, 404);

    // Non-Atlas refusal (503) + rate limit (5 attempts -> 6th gets 429)
    const nonAtlasRes = await fetch(`${BASE}/api/migration/super-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-migration-secret': strongSecret },
    });
    assert.strictEqual(nonAtlasRes.status, 503);
    console.log('✓ No local JSON fallback: endpoint refuses non-Atlas DB (503)');

    let got401 = false;
    let got429 = false;
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`${BASE}/api/migration/super-admin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-migration-secret': 'wrong-secret' },
      });
      if (r.status === 401) got401 = true;
      if (r.status === 429) got429 = true;
    }
    assert.strictEqual(got401, true);
    assert.strictEqual(got429, true);
    console.log('✓ Rate limit (5 attempts / 15 min) triggers 429 on 6th attempt');
  } finally {
    proc.kill();
    if (fs.existsSync(TEST_STORE)) fs.unlinkSync(TEST_STORE);
  }
}

async function testMockedAtlasScenarios() {
  const strongSecret = 'MockAtlasMigrationSecret2027VeryStrong!';
  process.env.MIGRATION_SECRET = strongSecret;
  process.env.ADMIN_EMAIL = 'owner@sece.ac.in';

  let mockSettings = null;
  let mockAdmins = [];
  let mockAudits = [];
  let simulateUpdateDelayMs = 0;
  let simulateAdminUpdateError = false;
  let simulateCompletedWriteError = false;
  let simulateAuditError = false;
  let simulateUpsertE11000Once = false;

  const origGetDbMode = db.getDbMode;
  const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  const origSettingsUpdateOne = CompetitionSettings.updateOne;
  const origSettingsFindOneAndUpdate = CompetitionSettings.findOneAndUpdate;
  const origSettingsFindOne = CompetitionSettings.findOne;
  const origAdminFindOne = Admin.findOne;
  const origAdminUpdateOne = Admin.updateOne;
  const origAdminFindById = Admin.findById;
  const origAuditCreate = AuditLog.create;

  db.getDbMode = () => 'mongodb-atlas';
  Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });

  CompetitionSettings.updateOne = async (_filter, update, options) => {
    if (simulateUpsertE11000Once) {
      simulateUpsertE11000Once = false;
      const err = new Error('E11000 duplicate key');
      err.code = 11000;
      throw err;
    }
    if (!mockSettings && options?.upsert) {
      mockSettings = { ...(update.$setOnInsert || {}) };
    }
    return { acknowledged: true };
  };

  CompetitionSettings.findOne = () => ({
    lean: async () => (mockSettings ? { ...mockSettings } : null),
  });

  CompetitionSettings.findOneAndUpdate = async (filter, update) => {
    if (!mockSettings) return null;

    if (filter.superAdminMigrationCompleted?.$ne === true && mockSettings.superAdminMigrationCompleted === true) {
      return null;
    }
    if (filter.$or) {
      const status = mockSettings.superAdminMigrationStatus;
      const allowed = status === undefined || status === 'IDLE' || status === 'FAILED';
      if (!allowed) return null;
    }
    if (filter.superAdminMigrationStatus === 'IN_PROGRESS') {
      if (mockSettings.superAdminMigrationStatus !== 'IN_PROGRESS') return null;
      if (update.$set?.superAdminMigrationStatus === 'COMPLETED' && simulateCompletedWriteError) {
        throw new Error('SIMULATED_COMPLETED_WRITE_FAILURE');
      }
    }

    mockSettings = { ...mockSettings, ...(update.$set || {}) };
    return { ...mockSettings };
  };

  Admin.findOne = async (q) => {
    const found = mockAdmins.find((a) => a.email === q.email);
    return found ? { ...found } : null;
  };

  Admin.updateOne = async (q, update) => {
    if (simulateUpdateDelayMs > 0) {
      await new Promise((r) => setTimeout(r, simulateUpdateDelayMs));
    }
    if (simulateAdminUpdateError) {
      throw new Error('SENSITIVE_DB_INTERNAL_ERROR_DO_NOT_EXPOSE');
    }
    const idx = mockAdmins.findIndex((a) => a._id === q._id);
    if (idx !== -1) {
      mockAdmins[idx] = { ...mockAdmins[idx], ...(update.$set || {}) };
    }
    return { modifiedCount: 1 };
  };

  Admin.findById = (id) => ({
    lean: async () => {
      const found = mockAdmins.find((a) => a._id === id);
      return found ? { ...found } : null;
    },
  });

  AuditLog.create = async (doc) => {
    if (simulateAuditError) throw new Error('AUDIT_WRITE_FAILED');
    mockAudits.push(doc);
    return doc;
  };

  delete require.cache[require.resolve('../routes/migration')];
  const migrationRouter = require('../routes/migration');

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/migration', migrationRouter);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(5069, '127.0.0.1', resolve));
  const mockUrl = 'http://127.0.0.1:5069/api/migration/super-admin';

  let reqCounter = 0;
  const postMigrate = (ipSuffix) => {
    reqCounter++;
    return fetch(mockUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-migration-secret': strongSecret,
        'x-forwarded-for': `10.0.0.${ipSuffix || reqCounter}`,
      },
    });
  };

  try {
    // 1. Missing settings document + concurrent initial settings creation (E11000 race)
    mockSettings = null;
    simulateUpsertE11000Once = true;
    simulateUpdateDelayMs = 60;
    mockAdmins = [
      {
        _id: 'owner1',
        name: 'SECE Event Owner',
        email: 'owner@sece.ac.in',
        passwordHash: '$2b$10$OriginalPreservedHashXYZ',
        role: 'coordinator',
        isActive: false,
      },
    ];
    const [r1, r2] = await Promise.all([postMigrate(), postMigrate()]);
    simulateUpdateDelayMs = 0;
    assert.deepStrictEqual([r1.status, r2.status].sort(), [200, 409]);
    const winnerBody = r1.status === 200 ? await r1.json() : await r2.json();
    assert.strictEqual(winnerBody.auditLogged, true);
    assert.strictEqual(mockAdmins[0].role, 'SUPER_ADMIN');
    assert.strictEqual(mockAdmins[0].passwordHash, '$2b$10$OriginalPreservedHashXYZ');
    assert.strictEqual(mockAdmins[0].email, 'owner@sece.ac.in');
    assert.strictEqual(mockAdmins[0].name, 'SECE Event Owner');
    assert.strictEqual(mockAdmins[0].isActive, false);
    assert.strictEqual(mockSettings.superAdminMigrationStatus, 'COMPLETED');
    console.log('✓ Missing settings doc + concurrent init race (200 + 409) & full field preservation');

    // 2. COMPLETED permanently rejects subsequent requests with 409
    assert.strictEqual((await postMigrate()).status, 409);
    console.log('✓ COMPLETED permanently rejects repeated migration with 409');

    // 3. Abandoned IN_PROGRESS lock is NEVER reclaimed
    mockSettings = {
      key: 'default',
      superAdminMigrationStatus: 'IN_PROGRESS',
      superAdminMigrationCompleted: false,
    };
    assert.strictEqual((await postMigrate()).status, 409);
    console.log('✓ Abandoned IN_PROGRESS lock never reclaimed (409)');

    // 4. STAFF rejection -> transitions to FAILED
    mockSettings = {
      key: 'default',
      superAdminMigrationStatus: 'IDLE',
      superAdminMigrationCompleted: false,
    };
    mockAdmins = [
      {
        _id: 'staff1',
        name: 'Volunteer',
        email: 'owner@sece.ac.in',
        passwordHash: '$2b$10$hash',
        role: 'STAFF',
        isActive: true,
      },
    ];
    assert.strictEqual((await postMigrate()).status, 403);
    assert.strictEqual(mockSettings.superAdminMigrationStatus, 'FAILED');
    console.log('✓ STAFF promotion rejected (403) and lock released to FAILED');

    // 5. FAILED recovery (pre-promotion error -> FAILED -> retry succeeds)
    mockAdmins = [
      {
        _id: 'owner1',
        name: 'SECE Event Owner',
        email: 'owner@sece.ac.in',
        passwordHash: '$2b$10$OriginalPreservedHashXYZ',
        role: 'coordinator',
        isActive: true,
      },
    ];
    simulateAdminUpdateError = true;
    const failPre = await postMigrate();
    assert.strictEqual(failPre.status, 500);
    const failPreBody = await failPre.json();
    assert.ok(!failPreBody.error.includes('SENSITIVE_DB_INTERNAL_ERROR'));
    assert.strictEqual(mockSettings.superAdminMigrationStatus, 'FAILED');
    simulateAdminUpdateError = false;

    // 6. Audit logging failure -> completes honestly with auditLogged: false
    simulateAuditError = true;
    const auditFailRes = await postMigrate();
    assert.strictEqual(auditFailRes.status, 200);
    const auditFailBody = await auditFailRes.json();
    assert.strictEqual(auditFailBody.auditLogged, false);
    assert.ok(auditFailBody.message.includes('audit log recording failed'));
    simulateAuditError = false;
    console.log('✓ FAILED recovery & honest auditLogged: false reporting verified');

    // 7. Failure AFTER owner role update does NOT reset to FAILED (blocks unsafe duplicate execution)
    mockSettings = {
      key: 'default',
      superAdminMigrationStatus: 'IDLE',
      superAdminMigrationCompleted: false,
    };
    mockAdmins = [
      {
        _id: 'owner1',
        name: 'SECE Event Owner',
        email: 'owner@sece.ac.in',
        passwordHash: '$2b$10$OriginalPreservedHashXYZ',
        role: 'coordinator',
        isActive: true,
      },
    ];
    simulateCompletedWriteError = true;
    const postPromoFail = await postMigrate();
    assert.strictEqual(postPromoFail.status, 500);
    assert.strictEqual(mockAdmins[0].role, 'SUPER_ADMIN');
    assert.strictEqual(mockSettings.superAdminMigrationStatus, 'IN_PROGRESS');
    simulateCompletedWriteError = false;
    assert.strictEqual((await postMigrate()).status, 409);
    console.log('✓ Failure after owner promotion keeps IN_PROGRESS lock (409) preventing duplicate execution');
  } finally {
    server.close();
    db.getDbMode = origGetDbMode;
    if (origReadyState) Object.defineProperty(mongoose.connection, 'readyState', origReadyState);
    CompetitionSettings.updateOne = origSettingsUpdateOne;
    CompetitionSettings.findOneAndUpdate = origSettingsFindOneAndUpdate;
    CompetitionSettings.findOne = origSettingsFindOne;
    Admin.findOne = origAdminFindOne;
    Admin.updateOne = origAdminUpdateOne;
    Admin.findById = origAdminFindById;
    AuditLog.create = origAuditCreate;
  }
}

async function run() {
  await testLiveGuardsAndRateLimit();
  await testMockedAtlasScenarios();
}

run().catch((err) => {
  console.error('MIGRATION ENDPOINT TEST FAILED:', err);
  process.exit(1);
});
