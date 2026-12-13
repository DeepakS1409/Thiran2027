const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 5058;
const BASE = `http://127.0.0.1:${PORT}`;
const STORE_PATH = path.join(__dirname, '..', 'data', 'store.json');

function startServer(extraEnv = {}) {
  return spawn('node', ['index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitForHealth(retries = 45) {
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
  if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);

  // 1. Production env validation
  await new Promise((resolve, reject) => {
    const p = startServer({ NODE_ENV: 'production', MONGODB_URI: '', JWT_SECRET: 'short', CORS_ORIGIN: '' });
    let err = '';
    p.stderr.on('data', (d) => (err += d.toString()));
    p.on('exit', (code) => {
      try {
        assert.notStrictEqual(code, 0);
        assert.ok(err.includes('Environment validation failed'));
        console.log('✓ Production env validation rejects missing MONGODB_URI, weak JWT_SECRET, and missing CORS_ORIGIN');
        resolve();
      } catch (e) {
        reject(e);
      }
    });
  });

  // 2. Start dev server & test health, /uploads auth, backup/restore, and rate limit
  const proc = startServer();
  try {
    const health = await waitForHealth();
    assert.strictEqual(health.status, 'ok');
    assert.ok(typeof health.uptimeSeconds === 'number');
    console.log('✓ /api/health returned status ok and uptime');

    // /uploads must require auth
    const uploadUnauth = await fetch(`${BASE}/uploads/test.png`);
    assert.strictEqual(uploadUnauth.status, 401);
    console.log('✓ /uploads protected against unauthenticated access (401)');

    // Login
    const loginRes = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@sece.ac.in', password: 'thiran2026' }),
    });
    const { token } = await loginRes.json();
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    // /api/health/db
    const dbHealth = await fetch(`${BASE}/api/health/db`, { headers });
    assert.strictEqual(dbHealth.status, 200);
    console.log('✓ /api/health/db returned DB diagnostics');

    // Create a question, export backup, delete question, restore backup, verify restored
    await fetch(`${BASE}/api/questions/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ round: 1, count: 2 }),
    });

    const backupRes = await fetch(`${BASE}/api/backup/export`, { headers });
    assert.strictEqual(backupRes.status, 200);
    const snapshot = await backupRes.json();
    assert.strictEqual(snapshot.collections.questions.length, 2);
    assert.ok(!('admins' in snapshot.collections), 'Backup export must exclude admin password hashes');

    await fetch(`${BASE}/api/questions/THIRAN-R1-001`, { method: 'DELETE', headers });
    const afterDel = await (await fetch(`${BASE}/api/questions/stats`, { headers })).json();
    assert.strictEqual(afterDel.total, 1);

    const restoreRes = await fetch(`${BASE}/api/backup/restore`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ collections: snapshot.collections }),
    });
    assert.strictEqual(restoreRes.status, 200);
    const afterRestore = await (await fetch(`${BASE}/api/questions/stats`, { headers })).json();
    assert.strictEqual(afterRestore.total, 2);
    console.log('✓ Backup export (excluding admin hashes) and restore verified');

    // Rate limiting on /api/auth/login (20 attempts max per 15 min)
    let got429 = false;
    for (let i = 0; i < 22; i++) {
      const r = await fetch(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@sece.ac.in', password: 'wrong' }),
      });
      if (r.status === 429) {
        got429 = true;
        break;
      }
    }
    assert.strictEqual(got429, true, 'Login rate limiter should trigger 429');
    console.log('✓ Login rate limiter (429 Too Many Requests) verified');
  } finally {
    proc.kill();
    if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  }
}

run().catch((err) => {
  console.error('PHASE 5 TEST FAILED:', err);
  process.exit(1);
});
