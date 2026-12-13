const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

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

async function run() {
  if (fs.existsSync(TEST_STORE)) fs.unlinkSync(TEST_STORE);

  // 1. Disabled when MIGRATION_SECRET is not set
  let proc = startServer({ MIGRATION_SECRET: '' });
  try {
    await waitForHealth();
    const disabledRes = await fetch(`${BASE}/api/migration/super-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-migration-secret': 'anything' },
    });
    assert.strictEqual(disabledRes.status, 404);
    console.log('✓ Endpoint disabled (404) when MIGRATION_SECRET is unset');
  } finally {
    proc.kill();
    await new Promise((r) => setTimeout(r, 400));
  }

  // 2. Enabled with >=24 char secret: test GET rejected, wrong secret 401, non-Atlas 503, rate limit 429
  const strongSecret = 'SuperLongRandomMigrationSecret2027XYZ!';
  proc = startServer({ MIGRATION_SECRET: strongSecret });
  try {
    await waitForHealth();

    // GET must not be allowed
    const getRes = await fetch(`${BASE}/api/migration/super-admin`);
    assert.strictEqual(getRes.status, 404);

    // Valid secret but local-json mode -> must refuse with 503
    const nonAtlasRes = await fetch(`${BASE}/api/migration/super-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-migration-secret': strongSecret },
    });
    assert.strictEqual(nonAtlasRes.status, 503);
    console.log('✓ Endpoint refuses to run when DB is not MongoDB Atlas (503)');

    // Wrong secret -> 401, and triggers 429 after 5 attempts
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
    console.log('✓ Wrong secret returns 401 and rate limiter triggers 429');
  } finally {
    proc.kill();
    if (fs.existsSync(TEST_STORE)) fs.unlinkSync(TEST_STORE);
  }
}

run().catch((err) => {
  console.error('MIGRATION ENDPOINT TEST FAILED:', err);
  process.exit(1);
});
