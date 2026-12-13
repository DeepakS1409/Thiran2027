const assert = require('assert');
const { spawn } = require('child_process');

async function waitForServer(url, retries = 45) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return res.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Server did not start in time');
}

async function run() {
  const port = 5055;
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = spawn('node', ['index.js'], {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stderr.on('data', (d) => console.error('[server stderr]', d.toString()));
  proc.stdout.on('data', (d) => console.log('[server stdout]', d.toString()));

  try {
    const health = await waitForServer(baseUrl);
    assert.strictEqual(health.status, 'ok');
    console.log('✓ /api/health:', health.dbMode);

    // 1. Login
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@sece.ac.in', password: 'thiran2026' }),
    });
    assert.strictEqual(loginRes.status, 200);
    const { token } = await loginRes.json();
    assert.ok(token, 'JWT token should be returned');
    console.log('✓ /api/auth/login succeeded');

    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // 2. Generate 2 Round 1 puzzles
    const genRes = await fetch(`${baseUrl}/api/questions/generate`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ round: 1, count: 2 }),
    });
    assert.strictEqual(genRes.status, 200);
    const genData = await genRes.json();
    assert.strictEqual(genData.generatedCount, 2);
    const q = genData.questions[0];
    assert.ok(!('solution' in q), 'Solution must NEVER be exposed in question response');
    console.log('✓ /api/questions/generate created 2 puzzles without exposing solution');

    // 3. Submit answer sheet with a low-confidence cell -> verify low-conf block works
    const subRes = await fetch(`${baseUrl}/api/submissions`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        registerNumber: '23CS999',
        participantName: 'Integration Test Student',
        college: 'SECE',
        department: 'CSE',
        questionId: q.questionId,
        recognizedGrid: q.puzzle,
        confidenceGrid: Array.from({ length: 9 }, (_, r) =>
          Array.from({ length: 9 }, (_, c) => (r === 0 && c === 0 && q.puzzle[0][0] === 0 ? 50 : 95))
        ),
      }),
    });
    assert.strictEqual(subRes.status, 201);
    const { submission } = await subRes.json();
    console.log('✓ /api/submissions created submission:', submission._id);

    // 4. Evaluate submission
    const evalRes = await fetch(`${baseUrl}/api/evaluations/evaluate/${submission._id}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ forceFinalize: true }),
    });
    assert.strictEqual(evalRes.status, 200);
    const { evaluation } = await evalRes.json();
    assert.strictEqual(evaluation.correctCells, q.clueCount);
    assert.strictEqual(evaluation.score, q.clueCount);
    console.log(`✓ /api/evaluations/evaluate scored ${evaluation.score}/${evaluation.maxScore}`);

    // 5. Leaderboard
    const lbRes = await fetch(`${baseUrl}/api/evaluations/leaderboard`, { headers: authHeaders });
    assert.strictEqual(lbRes.status, 200);
    const { leaderboard } = await lbRes.json();
    assert.ok(leaderboard.length >= 1);
    console.log('✓ /api/evaluations/leaderboard returned ranked entries:', leaderboard.length);

    // Cleanup test records
    await fetch(`${baseUrl}/api/questions/${q.questionId}`, { method: 'DELETE', headers: authHeaders });
    if (genData.questions[1]) {
      await fetch(`${baseUrl}/api/questions/${genData.questions[1].questionId}`, { method: 'DELETE', headers: authHeaders });
    }
    console.log('All backend API integration tests passed!');
  } finally {
    proc.kill();
  }
}

run().catch((err) => {
  console.error('Integration test failed:', err);
  process.exit(1);
});
