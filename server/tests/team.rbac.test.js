const assert = require('assert');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { spawn, execFileSync } = require('child_process');

const PORT = 5067;
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_STORE = path.join(__dirname, '..', 'data', 'team_rbac_test_store.json');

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

async function run() {
  if (fs.existsSync(TEST_STORE)) fs.unlinkSync(TEST_STORE);

  try {
    // 1. Seed a legacy store with 'coordinator' owner + another 'admin' user
    const ownerHash = await bcrypt.hash('OriginalOwnerPass99', 10);
    const otherHash = await bcrypt.hash('OtherUserPass99', 10);
    fs.mkdirSync(path.dirname(TEST_STORE), { recursive: true });
    fs.writeFileSync(
      TEST_STORE,
      JSON.stringify(
        {
          admins: [
            {
              _id: 'owner1',
              name: 'Event Owner',
              email: 'owner@sece.ac.in',
              passwordHash: ownerHash,
              role: 'coordinator',
              createdAt: new Date().toISOString(),
            },
            {
              _id: 'other1',
              name: 'Existing Other',
              email: 'other@sece.ac.in',
              passwordHash: otherHash,
              role: 'admin',
              createdAt: new Date().toISOString(),
            },
          ],
          participants: [],
          questions: [],
          answer_keys: [],
          submissions: [],
          evaluations: [],
          competition_settings: [{ _id: 'default', key: 'default', competitionName: 'THIRAN 2027' }],
          audit_logs: [],
          competition_sessions: [],
          paper_assignments: [],
        },
        null,
        2
      )
    );

    // Migration with missing owner email must fail and not create a new account
    let missingFailed = false;
    try {
      execFileSync('node', ['scripts/migrateSuperAdmin.js'], {
        cwd: path.join(__dirname, '..'),
        env: {
          ...process.env,
          NODE_ENV: 'development',
          MONGODB_URI: '',
          STORE_FILE: TEST_STORE,
          ADMIN_EMAIL: 'nonexistent@sece.ac.in',
        },
        stdio: 'pipe',
      });
    } catch {
      missingFailed = true;
    }
    assert.strictEqual(missingFailed, true, 'Migration must stop if ADMIN_EMAIL is not found');
    console.log('✓ Migration stops safely if configured ADMIN_EMAIL is not found');

    // Run migration for owner@sece.ac.in
    execFileSync('node', ['scripts/migrateSuperAdmin.js'], {
      cwd: path.join(__dirname, '..'),
      env: {
        ...process.env,
        NODE_ENV: 'development',
        MONGODB_URI: '',
        STORE_FILE: TEST_STORE,
        ADMIN_EMAIL: 'owner@sece.ac.in',
      },
      stdio: 'pipe',
    });

    // Run again to verify idempotency
    execFileSync('node', ['scripts/migrateSuperAdmin.js'], {
      cwd: path.join(__dirname, '..'),
      env: {
        ...process.env,
        NODE_ENV: 'development',
        MONGODB_URI: '',
        STORE_FILE: TEST_STORE,
        ADMIN_EMAIL: 'owner@sece.ac.in',
      },
      stdio: 'pipe',
    });

    const migratedStore = JSON.parse(fs.readFileSync(TEST_STORE, 'utf-8'));
    assert.strictEqual(migratedStore.admins.length, 2, 'Must not create duplicate owner');
    const migratedOwner = migratedStore.admins.find((a) => a.email === 'owner@sece.ac.in');
    const untouchedOther = migratedStore.admins.find((a) => a.email === 'other@sece.ac.in');
    assert.strictEqual(migratedOwner.role, 'SUPER_ADMIN');
    assert.strictEqual(migratedOwner.passwordHash, ownerHash, 'Must preserve original passwordHash');
    assert.strictEqual(untouchedOther.role, 'admin', 'Must NOT promote other users');
    console.log('✓ Idempotent SUPER_ADMIN migration upgraded only owner and preserved passwordHash');

    // 2. Start server and verify RBAC & Manage Team API
    const proc = startServer();
    try {
      await waitForHealth();

      // Owner logs in with ORIGINAL password
      const ownerLogin = await (
        await fetch(`${BASE}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'owner@sece.ac.in', password: 'OriginalOwnerPass99' }),
        })
      ).json();
      assert.strictEqual(ownerLogin.admin.role, 'SUPER_ADMIN');
      const ownerHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerLogin.token}`,
      };

      // Cannot create SUPER_ADMIN via /api/users
      const badCreate = await fetch(`${BASE}/api/users`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          name: 'Rogue',
          email: 'rogue@sece.ac.in',
          password: 'Password123',
          confirmPassword: 'Password123',
          role: 'SUPER_ADMIN',
        }),
      });
      assert.strictEqual(badCreate.status, 403);

      // Create STAFF volunteer
      const staffCreate = await fetch(`${BASE}/api/users`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          name: 'Student Volunteer 1',
          email: 'vol1@sece.ac.in',
          password: 'VolunteerPass123',
          confirmPassword: 'VolunteerPass123',
        }),
      });
      assert.strictEqual(staffCreate.status, 201);
      const { user: volunteer } = await staffCreate.json();
      assert.strictEqual(volunteer.role, 'STAFF');
      assert.ok(!('passwordHash' in volunteer), 'passwordHash must never be returned');

      // STAFF logs in
      const staffLogin = await (
        await fetch(`${BASE}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'vol1@sece.ac.in', password: 'VolunteerPass123' }),
        })
      ).json();
      assert.strictEqual(staffLogin.admin.role, 'STAFF');
      const staffHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffLogin.token}`,
      };

      // STAFF can access competition operations
      assert.strictEqual((await fetch(`${BASE}/api/questions/stats`, { headers: staffHeaders })).status, 200);
      assert.strictEqual((await fetch(`${BASE}/api/participants`, { headers: staffHeaders })).status, 200);
      assert.strictEqual((await fetch(`${BASE}/api/verification/submissions`, { headers: staffHeaders })).status, 200);

      // STAFF is blocked from Manage Team, Audit Logs, and Backup
      assert.strictEqual((await fetch(`${BASE}/api/users`, { headers: staffHeaders })).status, 403);
      assert.strictEqual((await fetch(`${BASE}/api/settings/audit-logs`, { headers: staffHeaders })).status, 403);
      assert.strictEqual((await fetch(`${BASE}/api/backup/export`, { headers: staffHeaders })).status, 403);
      console.log('✓ STAFF allowed on operational routes and blocked (403) from Manage Team, Audit Logs, and Backup');

      // SUPER_ADMIN cannot be modified or deleted via /api/users
      assert.strictEqual(
        (await fetch(`${BASE}/api/users/owner1`, { method: 'DELETE', headers: ownerHeaders })).status,
        403
      );

      // Deactivate STAFF -> existing STAFF JWT immediately blocked (403) and login blocked (403)
      await fetch(`${BASE}/api/users/${volunteer._id}/status`, {
        method: 'PUT',
        headers: ownerHeaders,
        body: JSON.stringify({ isActive: false }),
      });
      assert.strictEqual((await fetch(`${BASE}/api/questions/stats`, { headers: staffHeaders })).status, 403);
      const blockedLogin = await fetch(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'vol1@sece.ac.in', password: 'VolunteerPass123' }),
      });
      assert.strictEqual(blockedLogin.status, 403);
      console.log('✓ Deactivated STAFF token and login immediately blocked (403)');

      // Delete STAFF
      const delRes = await fetch(`${BASE}/api/users/${volunteer._id}`, {
        method: 'DELETE',
        headers: ownerHeaders,
      });
      assert.strictEqual(delRes.status, 200);
      console.log('✓ SUPER_ADMIN volunteer lifecycle (create -> edit/deactivate -> delete) verified');
    } finally {
      proc.kill();
    }
  } finally {
    if (fs.existsSync(TEST_STORE)) fs.unlinkSync(TEST_STORE);
  }
}

run().catch((err) => {
  console.error('TEAM RBAC TEST FAILED:', err);
  process.exit(1);
});
