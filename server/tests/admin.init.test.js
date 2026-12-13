const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 5066;
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_STORE = path.join(__dirname, '..', 'data', 'admin_init_test_store.json');

function startServer(extraEnv = {}) {
  return spawn('node', ['index.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(PORT),
      MONGODB_URI: '',
      STORE_FILE: TEST_STORE,
      ADMIN_EMAIL: 'init-test@sece.ac.in',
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

async function expectStartupFailure(extraEnv, expectedMsg) {
  await new Promise((resolve, reject) => {
    const p = startServer(extraEnv);
    let stderr = '';
    p.stderr.on('data', (d) => (stderr += d.toString()));
    p.on('exit', (code) => {
      try {
        assert.notStrictEqual(code, 0, 'Expected server to exit non-zero');
        assert.ok(stderr.includes(expectedMsg), `Expected error "${expectedMsg}", got: ${stderr}`);
        resolve();
      } catch (e) {
        reject(e);
      }
    });
  });
}

async function run() {
  if (fs.existsSync(TEST_STORE)) fs.unlinkSync(TEST_STORE);

  try {
    // 1. Missing ADMIN_PASSWORD must fail startup when no admin exists
    await expectStartupFailure({ ADMIN_PASSWORD: '' }, 'Set ADMIN_PASSWORD');
    console.log('✓ Startup fails cleanly when ADMIN_PASSWORD is missing for initial admin');

    // 2. Short ADMIN_PASSWORD (< 8 chars) must fail startup
    await expectStartupFailure({ ADMIN_PASSWORD: 'short' }, 'minimum 8 characters');
    console.log('✓ Startup fails cleanly when ADMIN_PASSWORD is shorter than 8 characters');

    // 3. Valid ADMIN_PASSWORD (>= 8 chars) initializes admin in development with bcrypt hash
    let proc = startServer({ ADMIN_PASSWORD: 'InitialStrongPass1' });
    let stdoutLog = '';
    proc.stdout.on('data', (d) => (stdoutLog += d.toString()));
    await waitForHealth();

    assert.ok(!stdoutLog.includes('InitialStrongPass1'), 'Password must never appear in stdout logs');
    const storeRaw = JSON.parse(fs.readFileSync(TEST_STORE, 'utf-8'));
    assert.strictEqual(storeRaw.admins.length, 1);
    assert.ok(storeRaw.admins[0].passwordHash.startsWith('$2'), 'Admin password must be bcrypt-hashed');

    const login1 = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'init-test@sece.ac.in', password: 'InitialStrongPass1' }),
    });
    assert.strictEqual(login1.status, 200);
    const { token } = await login1.json();
    console.log('✓ Development admin seeded from ADMIN_PASSWORD with bcrypt hash and no log exposure');

    // 4. Restart with DIFFERENT ADMIN_PASSWORD -> existing admin password must NOT be overwritten
    proc.kill();
    await new Promise((r) => setTimeout(r, 400));

    proc = startServer({ ADMIN_PASSWORD: 'DifferentEnvPassword99' });
    await waitForHealth();

    const tryNew = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'init-test@sece.ac.in', password: 'DifferentEnvPassword99' }),
    });
    assert.strictEqual(tryNew.status, 401, 'Existing admin password must not be overwritten by .env change');

    const tryOld = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'init-test@sece.ac.in', password: 'InitialStrongPass1' }),
    });
    assert.strictEqual(tryOld.status, 200);
    console.log('✓ Existing admin password preserved across restart despite ADMIN_PASSWORD env change');

    // 5. /api/auth/change-password continues to work
    const changeRes = await fetch(`${BASE}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        currentPassword: 'InitialStrongPass1',
        newPassword: 'UpdatedViaEndpoint2',
      }),
    });
    assert.strictEqual(changeRes.status, 200);

    const loginUpdated = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'init-test@sece.ac.in', password: 'UpdatedViaEndpoint2' }),
    });
    assert.strictEqual(loginUpdated.status, 200);
    console.log('✓ /api/auth/change-password verified');

    proc.kill();
  } finally {
    if (fs.existsSync(TEST_STORE)) fs.unlinkSync(TEST_STORE);
  }
}

run().catch((err) => {
  console.error('ADMIN INIT TEST FAILED:', err);
  process.exit(1);
});
