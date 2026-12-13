const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 5059;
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

    // Generate 1 puzzle
    const gen = await (
      await fetch(`${BASE}/api/questions/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ round: 1, count: 1 }),
      })
    ).json();
    const q = gen.questions[0];

    // Submit with low confidence on first blank cell
    const conf = Array.from({ length: 9 }, () => Array(9).fill(95));
    const grid = q.puzzle.map((r) => [...r]);
    let blankCell = null;
    for (let r = 0; r < 9 && !blankCell; r++) {
      for (let c = 0; c < 9 && !blankCell; c++) {
        if (q.puzzle[r][c] === 0) {
          blankCell = { r, c };
          grid[r][c] = 1;
          conf[r][c] = 45;
        }
      }
    }

    const subRes = await (
      await fetch(`${BASE}/api/submissions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          registerNumber: '23CS101',
          participantName: 'Kiran S',
          college: 'SECE',
          department: 'General',
          questionId: q.questionId,
          recognizedGrid: grid,
          confidenceGrid: conf,
        }),
      })
    ).json();
    const subId = subRes.submission._id;

    // 1. Verification workspace payload
    const verRes = await fetch(`${BASE}/api/verification/submissions/${subId}`, { headers });
    assert.strictEqual(verRes.status, 200);
    const ver = await verRes.json();
    assert.ok(Array.isArray(ver.officialAnswerKey), 'Coordinator verification must include officialAnswerKey');
    assert.strictEqual(ver.cellComparison[blankCell.r][blankCell.c], 'uncertain');
    console.log('✓ Verification workspace returns officialAnswerKey and uncertain cell highlight');

    // 2. Integrity checks (should detect missing evaluation & generic General department)
    const chkRes = await (await fetch(`${BASE}/api/verification/checks`, { headers })).json();
    assert.strictEqual(chkRes.checks.missingEvaluations.length, 1);
    assert.strictEqual(chkRes.checks.incompleteParticipants.length, 1);
    console.log('✓ Result Verification Center detected missing evaluation & incomplete participant info');

    // Correct & evaluate, then test advanced search
    await fetch(`${BASE}/api/submissions/${subId}/correct`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ recognizedGrid: ver.officialAnswerKey, verify: true }),
    });
    await fetch(`${BASE}/api/evaluations/evaluate/${subId}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ forceFinalize: true }),
    });

    const adv1 = await (
      await fetch(`${BASE}/api/participants/advanced-search?search=${q.questionId}&minScore=80&maxScore=81`, {
        headers,
      })
    ).json();
    assert.strictEqual(adv1.participants.length, 1);
    assert.strictEqual(adv1.participants[0].latestScore, 81);
    console.log('✓ Advanced participant search by Question ID and score range passed');
  } finally {
    proc.kill();
    if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  }
}

run().catch((err) => {
  console.error('PHASE 6 TEST FAILED:', err);
  process.exit(1);
});
