const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 5057;
const BASE = `http://127.0.0.1:${PORT}`;
const STORE_PATH = path.join(__dirname, '..', 'data', 'store.json');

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
  const proc = spawn('node', ['index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stderr.on('data', (d) => console.error('[server stderr]', d.toString()));
  proc.stdout.on('data', (d) => console.log('[server stdout]', d.toString()));

  try {
    await waitForHealth();
    const login = await (
      await fetch(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@sece.ac.in', password: 'thiran2026' }),
      })
    ).json();
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${login.token}` };

    // 1. Session lifecycle
    const sessRes = await fetch(`${BASE}/api/sessions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'Round 1 Morning',
        round: 1,
        scheduledDate: '2026-12-12',
        scheduledTime: '10:00',
        durationMinutes: 45,
      }),
    });
    assert.strictEqual(sessRes.status, 201);
    const { session } = await sessRes.json();

    for (const action of ['start', 'pause', 'resume', 'stop']) {
      const ctrl = await fetch(`${BASE}/api/sessions/${session._id}/control`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ action }),
      });
      assert.strictEqual(ctrl.status, 200);
    }
    console.log('✓ Competition session lifecycle (create -> start -> pause -> resume -> stop) passed');

    // 2. Generate 2 R1 + 2 R2 questions
    await fetch(`${BASE}/api/questions/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ round: 1, count: 2 }),
    });
    await fetch(`${BASE}/api/questions/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ round: 2, count: 2 }),
    });

    // 3. Register participant & test validation
    const badReg = await fetch(`${BASE}/api/participants`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Bad', registerNumber: '!!', college: 'SECE', department: 'CSE' }),
    });
    assert.strictEqual(badReg.status, 400);

    const pRes = await fetch(`${BASE}/api/participants`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Divya S', registerNumber: '23EC042', college: 'SECE', department: 'ECE' }),
    });
    assert.strictEqual(pRes.status, 201);
    const { participant } = await pRes.json();

    // Unqualified participant cannot get Round 2 paper manually
    const unqualRes = await fetch(`${BASE}/api/distributions/assign`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ round: 2, participantId: participant._id, questionId: 'THIRAN-R2-001' }),
    });
    assert.strictEqual(unqualRes.status, 403);

    // Auto-assign Round 1 -> assigns 1 paper, duplicate blocked on manual
    const dist1 = await fetch(`${BASE}/api/distributions/assign`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ round: 1 }),
    });
    assert.strictEqual(dist1.status, 201);
    const dist1Data = await dist1.json();
    assert.strictEqual(dist1Data.assignedCount, 1);

    const dupDist = await fetch(`${BASE}/api/distributions/assign`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ round: 1, participantId: participant._id, questionId: 'THIRAN-R1-002' }),
    });
    assert.strictEqual(dupDist.status, 409);

    // Qualify for Round 2 -> now Round 2 auto-assign succeeds
    await fetch(`${BASE}/api/participants/${participant._id}/qualify`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ qualifiedForRound2: true }),
    });
    const dist2 = await fetch(`${BASE}/api/distributions/assign`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ round: 2 }),
    });
    assert.strictEqual((await dist2.json()).assignedCount, 1);
    console.log('✓ Round eligibility, duplicate assignment prevention, and qualification passed');

    // 4. Live scanning metrics
    const liveRes = await fetch(`${BASE}/api/sessions/live-scanning`, { headers });
    assert.strictEqual(liveRes.status, 200);
    const live = await liveRes.json();
    assert.strictEqual(live.metrics.totalRegistered, 1);
    assert.ok(live.activityFeed.length >= 1);
    console.log('✓ Live scanning dashboard & activity feed passed');
  } finally {
    proc.kill();
    if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  }
}

run().catch((err) => {
  console.error('PHASE 4 TEST FAILED:', err);
  process.exit(1);
});
