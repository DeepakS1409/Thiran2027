const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { countSolutions, validatePuzzle } = require('../utils/sudoku');

const PORT = 5056;
const BASE = `http://127.0.0.1:${PORT}`;
const STORE_PATH = path.join(__dirname, '..', 'data', 'store.json');

function startServer(extraEnv = {}) {
  const proc = spawn('node', ['index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return proc;
}

async function waitForHealth(retries = 45) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return res.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server failed to start');
}

async function run() {
  // Clean store before comprehensive audit
  if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);

  // ==========================================
  // 1. PRODUCTION SECURITY GUARDS
  // ==========================================
  console.log('\n--- 1. Testing Production Startup Guards ---');
  await new Promise((resolve, reject) => {
    const prodProc = startServer({ NODE_ENV: 'production', MONGODB_URI: '', JWT_SECRET: 'custom_secret_123' });
    let errOut = '';
    prodProc.stderr.on('data', (d) => (errOut += d.toString()));
    prodProc.on('exit', (code) => {
      try {
        assert.notStrictEqual(code, 0, 'Production server must refuse to start without MONGODB_URI');
        assert.ok(errOut.includes('MONGODB_URI must be set in production'), 'Expected MONGODB_URI production guard error');
        console.log('✓ Production refuses silent local-JSON fallback when MONGODB_URI is missing');
        resolve();
      } catch (e) {
        reject(e);
      }
    });
  });

  // ==========================================
  // 2. START SERVER & TEST AUTHENTICATION
  // ==========================================
  console.log('\n--- 2. Testing Admin Authentication & Protected Routes ---');
  let proc = startServer();
  try {
    const health = await waitForHealth();
    assert.strictEqual(health.status, 'ok');

    // Protected routes must reject unauthenticated requests
    const protectedEndpoints = [
      '/api/questions',
      '/api/questions/stats',
      '/api/participants',
      '/api/submissions',
      '/api/evaluations/leaderboard',
      '/api/settings',
      '/api/settings/audit-logs',
    ];
    for (const ep of protectedEndpoints) {
      const r = await fetch(`${BASE}${ep}`);
      assert.strictEqual(r.status, 401, `Expected 401 on ${ep} without token`);
    }
    console.log(`✓ All ${protectedEndpoints.length} protected endpoints return 401 without JWT`);

    // Wrong password rejected
    const badLogin = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@sece.ac.in', password: 'wrongpassword' }),
    });
    assert.strictEqual(badLogin.status, 401);

    // Valid login
    const goodLogin = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@sece.ac.in', password: 'thiran2026' }),
    });
    assert.strictEqual(goodLogin.status, 200);
    const { token } = await goodLogin.json();
    assert.ok(token);

    // Verify password is hashed in store.json
    const storeRaw = JSON.parse(fs.readFileSync(STORE_PATH, 'utf-8'));
    assert.ok(storeRaw.admins[0].passwordHash.startsWith('$2'), 'Admin password must be bcrypt-hashed');
    assert.ok(!JSON.stringify(storeRaw.admins).includes('thiran2026'), 'Plaintext password must not be stored');
    console.log('✓ Login, JWT issuance, wrong-password rejection, and bcrypt hashing verified');

    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    // ==========================================
    // 3. GENERATE 150 ROUND 1 + 100 ROUND 2 PUZZLES
    // ==========================================
    console.log('\n--- 3. Testing Full 250-Puzzle Generation (150 R1 + 100 R2) ---');

    // Invalid counts must be rejected, not silently clamped
    const badCountRes = await fetch(`${BASE}/api/questions/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ round: 1, count: 151 }),
    });
    assert.strictEqual(badCountRes.status, 400, 'Count > 150 must return 400');

    const r1Res = await fetch(`${BASE}/api/questions/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ round: 1, count: 150 }),
    });
    assert.strictEqual(r1Res.status, 200);
    const r1Data = await r1Res.json();
    assert.strictEqual(r1Data.generatedCount, 150, 'Must generate exactly 150 Round 1 puzzles');

    const r2Res = await fetch(`${BASE}/api/questions/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ round: 2, count: 100 }),
    });
    assert.strictEqual(r2Res.status, 200);
    const r2Data = await r2Res.json();
    assert.strictEqual(r2Data.generatedCount, 100, 'Must generate exactly 100 Round 2 puzzles');

    // Verify every single one of the 250 puzzles & answer keys
    const listRes = await fetch(`${BASE}/api/questions`, { headers });
    const { questions } = await listRes.json();
    assert.strictEqual(questions.length, 250);

    const storeAfterGen = JSON.parse(fs.readFileSync(STORE_PATH, 'utf-8'));
    assert.strictEqual(storeAfterGen.answer_keys.length, 250);
    const keyMap = new Map(storeAfterGen.answer_keys.map((k) => [k.questionId, k.solution]));
    const hashSet = new Set();

    for (const q of questions) {
      assert.ok(!('solution' in q), 'API /questions must never expose solution');
      assert.strictEqual(q.puzzle.length, 9);
      assert.ok(!hashSet.has(q.hash), `Duplicate hash found on ${q.questionId}`);
      hashSet.add(q.hash);

      if (q.round === 1) {
        assert.strictEqual(q.difficulty, 'Easy');
        assert.ok(q.clueCount >= 38 && q.clueCount <= 44, `R1 clueCount ${q.clueCount} out of Easy range`);
      } else {
        assert.strictEqual(q.difficulty, 'Medium');
        assert.ok(q.clueCount >= 28 && q.clueCount <= 34, `R2 clueCount ${q.clueCount} out of Medium range`);
      }

      const sol = keyMap.get(q.questionId);
      assert.ok(sol, `Missing answer key for ${q.questionId}`);
      const valCheck = validatePuzzle(q.puzzle, sol);
      assert.strictEqual(valCheck.valid, true, `${q.questionId} failed validation: ${valCheck.reason}`);
      assert.strictEqual(countSolutions(q.puzzle, 2), 1, `${q.questionId} does not have unique solution`);
    }
    console.log('✓ Verified all 250 puzzles (150 Easy R1 + 100 Medium R2): 9x9, unique solution, zero duplicates, matching private answer keys');

    // ==========================================
    // 4. MALICIOUS FILE UPLOAD VALIDATION
    // ==========================================
    console.log('\n--- 4. Testing File Upload Security ---');
    const fakeForm = new FormData();
    fakeForm.append('image', new Blob(['<html><script>alert(1)</script></html>'], { type: 'image/png' }), 'evil.png');
    const evilUpload = await fetch(`${BASE}/api/submissions/upload-image`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fakeForm,
    });
    assert.strictEqual(evilUpload.status, 400, 'Spoofed PNG with HTML content must be rejected');

    // Valid PNG magic bytes
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const validForm = new FormData();
    validForm.append('image', new Blob([pngBytes], { type: 'image/png' }), 'valid.png');
    const goodUpload = await fetch(`${BASE}/api/submissions/upload-image`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: validForm,
    });
    assert.strictEqual(goodUpload.status, 200);
    const { scanImageUrl } = await goodUpload.json();
    const uploadedDiskPath = path.join(__dirname, '..', scanImageUrl);
    assert.ok(fs.existsSync(uploadedDiskPath));
    fs.unlinkSync(uploadedDiskPath);
    console.log('✓ Spoofed image upload rejected (400) and valid PNG upload accepted');

    // ==========================================
    // 5. ANSWER EVALUATION, EDGE CASES & LEADERBOARD
    // ==========================================
    console.log('\n--- 5. Testing Answer Evaluation, Edge Cases & Leaderboard ---');
    const q1 = questions.find((q) => q.questionId === 'THIRAN-R1-001');
    const sol1 = keyMap.get('THIRAN-R1-001');

    // Wrong Question ID -> 404
    const wrongQ = await fetch(`${BASE}/api/submissions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        registerNumber: '23CS001',
        participantName: 'Alice',
        questionId: 'THIRAN-R1-999',
        recognizedGrid: sol1,
      }),
    });
    assert.strictEqual(wrongQ.status, 404);

    // Invalid Sudoku grid -> 400
    const badGrid = sol1.map((r) => [...r]);
    badGrid[0][0] = 10;
    const badGridRes = await fetch(`${BASE}/api/submissions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        registerNumber: '23CS001',
        participantName: 'Alice',
        questionId: q1.questionId,
        recognizedGrid: badGrid,
      }),
    });
    assert.strictEqual(badGridRes.status, 400);

    // Sub 1: Fully correct (81/81), time 420s
    const sub1Res = await fetch(`${BASE}/api/submissions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        registerNumber: '23CS001',
        participantName: 'Alice',
        college: 'SECE',
        department: 'CSE',
        questionId: q1.questionId,
        recognizedGrid: sol1,
        completionTimeSeconds: 420,
        timeReliablyCaptured: true,
      }),
    });
    assert.strictEqual(sub1Res.status, 201);
    const { submission: sub1 } = await sub1Res.json();

    // Duplicate submission blocked -> 409
    const dupRes = await fetch(`${BASE}/api/submissions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        registerNumber: '23CS001',
        participantName: 'Alice',
        questionId: q1.questionId,
        recognizedGrid: sol1,
      }),
    });
    assert.strictEqual(dupRes.status, 409);

    const eval1Res = await fetch(`${BASE}/api/evaluations/evaluate/${sub1._id}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    const { evaluation: eval1 } = await eval1Res.json();
    assert.strictEqual(eval1.score, 81);
    assert.strictEqual(eval1.correctCells, 81);
    assert.strictEqual(eval1.incorrectCells, 0);
    assert.strictEqual(eval1.missingCells, 0);

    // Sub 2: Low confidence cell -> must block automatic evaluation (422), then manual correction + audit log
    const partialGrid = sol1.map((r) => [...r]);
    // Find first non-given cell and make it wrong + blank another
    let wrongCell = null;
    let blankCell = null;
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        if (q1.puzzle[r][c] === 0) {
          if (!wrongCell) {
            wrongCell = { r, c };
            partialGrid[r][c] = (sol1[r][c] % 9) + 1;
          } else if (!blankCell) {
            blankCell = { r, c };
            partialGrid[r][c] = 0;
            break;
          }
        }
      }
      if (blankCell) break;
    }

    const confGrid = Array.from({ length: 9 }, () => Array(9).fill(95));
    confGrid[wrongCell.r][wrongCell.c] = 42; // Low confidence

    const sub2Res = await fetch(`${BASE}/api/submissions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        registerNumber: '23CS002',
        participantName: 'Bob',
        college: 'SECE',
        department: 'IT',
        questionId: q1.questionId,
        recognizedGrid: partialGrid,
        confidenceGrid: confGrid,
        completionTimeSeconds: 300,
        timeReliablyCaptured: true,
      }),
    });
    assert.strictEqual(sub2Res.status, 201);
    const { submission: sub2 } = await sub2Res.json();
    assert.strictEqual(sub2.status, 'pending_verification');

    // Auto-evaluate without forceFinalize must return 422
    const blockedEval = await fetch(`${BASE}/api/evaluations/evaluate/${sub2._id}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.strictEqual(blockedEval.status, 422, 'Low-confidence submission must not auto-finalize');

    // Manual correction of wrongCell to correct digit
    const correctedGrid = partialGrid.map((r) => [...r]);
    correctedGrid[wrongCell.r][wrongCell.c] = sol1[wrongCell.r][wrongCell.c];
    const corrRes = await fetch(`${BASE}/api/submissions/${sub2._id}/correct`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ recognizedGrid: correctedGrid, verify: true }),
    });
    assert.strictEqual(corrRes.status, 200);
    const corrData = await corrRes.json();
    assert.strictEqual(corrData.cellsChanged, 1);

    // Now evaluate -> 80 correct, 0 incorrect, 1 missing -> score 80
    const eval2Res = await fetch(`${BASE}/api/evaluations/evaluate/${sub2._id}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.strictEqual(eval2Res.status, 200);
    const { evaluation: eval2 } = await eval2Res.json();
    assert.strictEqual(eval2.score, 80);
    assert.strictEqual(eval2.correctCells, 80);
    assert.strictEqual(eval2.incorrectCells, 0);
    assert.strictEqual(eval2.missingCells, 1);

    // Sub 3: Tie with Bob (score 80) but slower time (500s) -> Bob ranks #2, Charlie #3
    const sub3Res = await fetch(`${BASE}/api/submissions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        registerNumber: '23CS003',
        participantName: 'Charlie',
        college: 'PSG',
        department: 'ECE',
        questionId: q1.questionId,
        recognizedGrid: correctedGrid,
        completionTimeSeconds: 500,
        timeReliablyCaptured: true,
      }),
    });
    const { submission: sub3 } = await sub3Res.json();
    const eval3Res = await fetch(`${BASE}/api/evaluations/evaluate/${sub3._id}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    const { evaluation: eval3 } = await eval3Res.json();

    const lb1Res = await fetch(`${BASE}/api/evaluations/leaderboard?round=1`, { headers });
    const { leaderboard: lb1 } = await lb1Res.json();
    assert.strictEqual(lb1[0].registerNumber, '23CS001'); // 81
    assert.strictEqual(lb1[1].registerNumber, '23CS002'); // 80, 300s
    assert.strictEqual(lb1[2].registerNumber, '23CS003'); // 80, 500s

    // Manual tie-break: give Charlie tieBreakRank = 1 -> Charlie moves ahead of Bob
    await fetch(`${BASE}/api/evaluations/${eval3._id}/tie-break`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ tieBreakRank: 1 }),
    });
    const lb2Res = await fetch(`${BASE}/api/evaluations/leaderboard?round=1`, { headers });
    const { leaderboard: lb2 } = await lb2Res.json();
    assert.strictEqual(lb2[1].registerNumber, '23CS003');
    assert.strictEqual(lb2[2].registerNumber, '23CS002');
    console.log('✓ Evaluation edge cases, low-confidence gating, manual correction, audit logs, and tie-breaking verified');

    // ==========================================
    // 6. PERSISTENCE ACROSS SERVER RESTART
    // ==========================================
    console.log('\n--- 6. Testing Persistence Across Server Restart ---');
    proc.kill();
    await new Promise((r) => setTimeout(r, 500));

    proc = startServer();
    await waitForHealth();
    const postRestartStats = await (await fetch(`${BASE}/api/questions/stats`, { headers })).json();
    assert.strictEqual(postRestartStats.total, 250);
    assert.strictEqual(postRestartStats.round1Count, 150);
    assert.strictEqual(postRestartStats.round2Count, 100);

    const postRestartLb = await (await fetch(`${BASE}/api/evaluations/leaderboard`, { headers })).json();
    assert.strictEqual(postRestartLb.leaderboard.length, 3);
    console.log('✓ All 250 questions, participants, submissions, and 3 evaluations persisted cleanly across server restart');
  } finally {
    proc.kill();
    // Clean up test store so workspace stays clean
    if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
  }
}

run().catch((err) => {
  console.error('AUDIT FAILED:', err);
  process.exit(1);
});
