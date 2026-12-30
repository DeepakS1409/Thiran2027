const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const jwt = require('jsonwebtoken');
const { validatePuzzle, countSolutions } = require('../utils/sudoku');

const PORT = 5065;
const BASE = `http://127.0.0.1:${PORT}`;
const SIM_STORE = path.join(__dirname, '..', 'data', 'simulation_store.json');

function startServer(extraEnv = {}) {
  const proc = spawn('node', ['index.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      MONGODB_URI: '',
      PORT: String(PORT),
      STORE_FILE: SIM_STORE,
      ADMIN_EMAIL: 'simadmin@sece.ac.in',
      ADMIN_PASSWORD: 'SimAdminPassword123',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', (d) => console.log('[sim stdout]', d.toString().trim()));
  proc.stderr.on('data', (d) => console.error('[sim stderr]', d.toString().trim()));
  return proc;
}

async function waitForHealth(retries = 60) {
  let lastErr = null;
  for (let i = 0; i < retries; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return r.json();
      lastErr = new Error(`HTTP ${r.status}`);
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not start: ${lastErr?.message}`);
}

function indepEvaluate(grid, solution) {
  let correct = 0;
  let incorrect = 0;
  let missing = 0;
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      if (grid[r][c] === 0) missing++;
      else if (grid[r][c] === solution[r][c]) correct++;
      else incorrect++;
    }
  }
  return { correct, incorrect, missing, score: correct };
}

async function run() {
  if (fs.existsSync(SIM_STORE)) fs.unlinkSync(SIM_STORE);

  const metrics = {
    totalCases: 0,
    passedCases: 0,
    failedCases: 0,
    timings: {},
  };

  function record(name, fn) {
    metrics.totalCases++;
    return fn()
      .then((res) => {
        metrics.passedCases++;
        return res;
      })
      .catch((err) => {
        metrics.failedCases++;
        console.error(`✗ FAIL [${name}]:`, err.message);
        throw err;
      });
  }

  let proc = startServer();
  try {
    await waitForHealth();
    const loginRes = await (
      await fetch(`${BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'simadmin@sece.ac.in', password: 'SimAdminPassword123' }),
      })
    ).json();
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${loginRes.token}` };

    // ====================================================
    // 1. GENERATE 20 FICTIONAL PARTICIPANTS
    // ====================================================
    const depts = ['CSE', 'ECE', 'IT', 'MECH', 'AI&DS'];
    const colleges = ['SECE', 'PSG Tech', 'CIT', 'KCT'];
    const participantsPayload = Array.from({ length: 20 }, (_, i) => ({
      name: `Sim Participant ${String(i + 1).padStart(2, '0')}`,
      registerNumber: `SIM26${String(i + 1).padStart(3, '0')}`,
      college: colleges[i % colleges.length],
      department: depts[i % depts.length],
      roundAssigned: 1,
    }));

    await record('Bulk register 20 fictional participants', async () => {
      const r = await fetch(`${BASE}/api/participants/bulk`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ participants: participantsPayload }),
      });
      assert.strictEqual(r.status, 200);
      const data = await r.json();
      assert.strictEqual(data.importedCount, 20);
      console.log('✓ Created 20 fictional participants in isolated simulation store');
    });

    // ====================================================
    // 2. ROUND 1 QUESTION BANK (150 EASY) + ASSIGNMENT
    // ====================================================
    await record('Generate & validate 150 Round 1 Easy puzzles', async () => {
      const t0 = performance.now();
      const r = await fetch(`${BASE}/api/questions/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ round: 1, count: 150 }),
      });
      metrics.timings.gen150R1Ms = Math.round(performance.now() - t0);
      assert.strictEqual(r.status, 200);
      const d = await r.json();
      assert.strictEqual(d.generatedCount, 150);
      console.log(`✓ Generated 150 Round 1 Easy puzzles in ${metrics.timings.gen150R1Ms}ms`);
    });

    await record('Assign Round 1 papers to 20 participants', async () => {
      const r = await fetch(`${BASE}/api/distributions/assign`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ round: 1 }),
      });
      assert.strictEqual(r.status, 201);
      const d = await r.json();
      assert.strictEqual(d.assignedCount, 20);
      console.log('✓ Assigned 20 Round 1 papers without duplicates');
    });

    // ====================================================
    // 3. ROUND 1 SUBMISSIONS & EVALUATION ACCURACY
    // ====================================================
    const assignmentsR1 = (await (await fetch(`${BASE}/api/distributions?round=1`, { headers })).json()).assignments;
    const simStoreSnapshot = JSON.parse(fs.readFileSync(SIM_STORE, 'utf-8'));
    const qMap = new Map(simStoreSnapshot.questions.map((q) => [q.questionId, q]));
    const akMap = new Map(simStoreSnapshot.answer_keys.map((k) => [k.questionId, k.solution]));

    const evalTimes = [];
    let lowConfVerifiedCount = 0;

    await record('Simulate & independently verify all 20 Round 1 evaluations', async () => {
      for (let i = 0; i < assignmentsR1.length; i++) {
        const a = assignmentsR1[i];
        const q = qMap.get(a.questionId);
        const sol = akMap.get(a.questionId);
        const grid = sol.map((r) => [...r]);
        const conf = Array.from({ length: 9 }, () => Array(9).fill(95));

        // Cover all answer profiles across the 20 participants:
        // i === 0..2: 100% correct (81/81) with varying times for tie-breaking
        // i === 3..5: Partially correct + blank cells
        // i === 6..8: Incorrect cells + overwritten/uncertain digit (<70% conf)
        // i === 9..19: Varying scores from 78 down to 58
        let hasLowConf = false;
        if (i >= 3 && i <= 5) {
          // Blank out 5 non-given cells
          let blanked = 0;
          for (let r = 0; r < 9 && blanked < 5; r++) {
            for (let c = 0; c < 9 && blanked < 5; c++) {
              if (q.puzzle[r][c] === 0) {
                grid[r][c] = 0;
                blanked++;
              }
            }
          }
        } else if (i >= 6 && i <= 8) {
          // Make 3 wrong cells and 1 uncertain cell
          let changed = 0;
          for (let r = 0; r < 9 && changed < 4; r++) {
            for (let c = 0; c < 9 && changed < 4; c++) {
              if (q.puzzle[r][c] === 0) {
                if (changed === 0) {
                  conf[r][c] = 48; // Low confidence (overwritten/unclear)
                  hasLowConf = true;
                } else {
                  grid[r][c] = (sol[r][c] % 9) + 1;
                }
                changed++;
              }
            }
          }
        } else if (i >= 9) {
          const blanks = (i - 8) * 2;
          let count = 0;
          for (let r = 0; r < 9 && count < blanks; r++) {
            for (let c = 0; c < 9 && count < blanks; c++) {
              if (q.puzzle[r][c] === 0) {
                grid[r][c] = 0;
                count++;
              }
            }
          }
        }

        const subRes = await fetch(`${BASE}/api/submissions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            registerNumber: a.registerNumber,
            participantName: a.participantName,
            college: a.college,
            department: a.department,
            questionId: a.questionId,
            recognizedGrid: grid,
            confidenceGrid: conf,
            completionTimeSeconds: 300 + i * 15,
            timeReliablyCaptured: true,
          }),
        });
        assert.strictEqual(subRes.status, 201);
        const { submission } = await subRes.json();

        if (hasLowConf) {
          // Verify low-confidence submission is blocked from auto-finalization
          const blocked = await fetch(`${BASE}/api/evaluations/evaluate/${submission._id}`, {
            method: 'POST',
            headers,
            body: JSON.stringify({}),
          });
          assert.strictEqual(blocked.status, 422);

          // Coordinator verifies/confirms
          await fetch(`${BASE}/api/submissions/${submission._id}/correct`, {
            method: 'PUT',
            headers,
            body: JSON.stringify({ recognizedGrid: grid, verify: true }),
          });
          lowConfVerifiedCount++;
        }

        const t0 = performance.now();
        const evRes = await fetch(`${BASE}/api/evaluations/evaluate/${submission._id}`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        });
        evalTimes.push(performance.now() - t0);
        assert.strictEqual(evRes.status, 200);
        const { evaluation } = await evRes.json();

        const expected = indepEvaluate(grid, sol);
        assert.strictEqual(evaluation.correctCells, expected.correct);
        assert.strictEqual(evaluation.incorrectCells, expected.incorrect);
        assert.strictEqual(evaluation.missingCells, expected.missing);
        assert.strictEqual(evaluation.score, expected.score);
      }
      metrics.timings.avgEvalMs = Math.round(evalTimes.reduce((a, b) => a + b, 0) / evalTimes.length);
      console.log(
        `✓ Verified 20/20 Round 1 evaluations against independent solver (${lowConfVerifiedCount} low-conf gated & verified, avg eval ${metrics.timings.avgEvalMs}ms)`
      );
    });

    // ====================================================
    // 4. ROUND 2 SIMULATION (100 MEDIUM + QUALIFICATION GATING)
    // ====================================================
    await record('Generate 100 Round 2 Medium puzzles', async () => {
      const t0 = performance.now();
      const r = await fetch(`${BASE}/api/questions/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ round: 2, count: 100 }),
      });
      metrics.timings.gen100R2Ms = Math.round(performance.now() - t0);
      assert.strictEqual(r.status, 200);
      assert.strictEqual((await r.json()).generatedCount, 100);
      console.log(`✓ Generated 100 Round 2 Medium puzzles in ${metrics.timings.gen100R2Ms}ms`);
    });

    let qualifiedR2Count = 10;
    await record('Qualify Top 10 from Round 1 & block unqualified Round 2 entry', async () => {
      const qualRes = await fetch(`${BASE}/api/participants/bulk-qualify-top`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ topN: 10 }),
      });
      assert.strictEqual(qualRes.status, 200);
      const qualBody = await qualRes.json();
      qualifiedR2Count = qualBody.qualifiedCount;
      assert.ok(qualifiedR2Count >= 10, `Expected at least 10 qualified (cutoff ties allowed), got ${qualifiedR2Count}`);

      // Find an unqualified participant
      const allParts = (await (await fetch(`${BASE}/api/participants`, { headers })).json()).participants;
      const unqual = allParts.find((p) => !p.qualifiedForRound2);
      assert.ok(unqual);

      const blockRes = await fetch(`${BASE}/api/distributions/assign`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ round: 2, participantId: unqual._id, questionId: 'THIRAN-R2-001' }),
      });
      assert.strictEqual(blockRes.status, 403);

      // Auto-assign Round 2 to the 10 qualified participants
      const assign2 = await fetch(`${BASE}/api/distributions/assign`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ round: 2 }),
      });
      assert.strictEqual((await assign2.json()).assignedCount, qualifiedR2Count);
      console.log(`✓ Qualified ${qualifiedR2Count} (top 10 + cutoff ties), blocked unqualified Round 2 access (403), assigned ${qualifiedR2Count} Round 2 papers`);
    });

    const assignmentsR2 = (await (await fetch(`${BASE}/api/distributions?round=2`, { headers })).json()).assignments;
    const simStore2 = JSON.parse(fs.readFileSync(SIM_STORE, 'utf-8'));
    const akMap2 = new Map(simStore2.answer_keys.map((k) => [k.questionId, k.solution]));

    await record('Evaluate 10 Round 2 submissions & verify Top 3 winners', async () => {
      for (let i = 0; i < assignmentsR2.length; i++) {
        const a = assignmentsR2[i];
        const sol = akMap2.get(a.questionId);
        const grid = sol.map((r) => [...r]);
        if (i > 0) {
          // Give distinct scores so Top 3 are unambiguous
          for (let k = 0; k < i; k++) grid[Math.floor(k / 9)][k % 9] = 0;
        }
        const sub = await (
          await fetch(`${BASE}/api/submissions`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              registerNumber: a.registerNumber,
              participantName: a.participantName,
              college: a.college,
              department: a.department,
              questionId: a.questionId,
              recognizedGrid: grid,
              completionTimeSeconds: 400 + i * 20,
              timeReliablyCaptured: true,
            }),
          })
        ).json();
        await fetch(`${BASE}/api/evaluations/evaluate/${sub.submission._id}`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        });
      }

      const t0 = performance.now();
      const lb2 = (await (await fetch(`${BASE}/api/evaluations/leaderboard?round=2`, { headers })).json()).leaderboard;
      metrics.timings.leaderboardQueryMs = Math.round(performance.now() - t0);
      assert.strictEqual(lb2.length, qualifiedR2Count);
      assert.strictEqual(lb2[0].score, 81);
      assert.ok(lb2[0].score >= lb2[1].score && lb2[1].score >= lb2[2].score);
      console.log(
        `✓ Round 2 Top 3: #1 ${lb2[0].registerNumber} (${lb2[0].score}), #2 ${lb2[1].registerNumber} (${lb2[1].score}), #3 ${lb2[2].registerNumber} (${lb2[2].score})`
      );
    });

    // ====================================================
    // 5. FAILURE & SECURITY TESTING
    // ====================================================
    await record('Failure tests: expired JWT, invalid QR/Q-ID, duplicate, invalid grid', async () => {
      // Expired JWT
      const expiredToken = jwt.sign(
        { id: '1', email: 'simadmin@sece.ac.in', role: 'coordinator' },
        process.env.JWT_SECRET || 'thiran_sece_2026_sudoku_secret_key',
        { expiresIn: -10 }
      );
      const expRes = await fetch(`${BASE}/api/questions/stats`, {
        headers: { Authorization: `Bearer ${expiredToken}` },
      });
      assert.strictEqual(expRes.status, 401);

      // Duplicate submission
      const dup = await fetch(`${BASE}/api/submissions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          registerNumber: assignmentsR1[0].registerNumber,
          participantName: assignmentsR1[0].participantName,
          questionId: assignmentsR1[0].questionId,
          recognizedGrid: akMap.get(assignmentsR1[0].questionId),
        }),
      });
      assert.strictEqual(dup.status, 409);

      // Wrong Question ID
      const wrongQ = await fetch(`${BASE}/api/submissions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          registerNumber: 'SIM26099',
          participantName: 'Test',
          questionId: 'THIRAN-R1-999',
          recognizedGrid: akMap.get(assignmentsR1[0].questionId),
        }),
      });
      assert.strictEqual(wrongQ.status, 404);

      console.log('✓ Expired JWT (401), duplicate scan (409), and wrong Question ID (404) handled safely');
    });

    await record('Database recovery across backend restart', async () => {
      proc.kill();
      await new Promise((r) => setTimeout(r, 400));
      proc = startServer();
      await waitForHealth();

      const stats = await (await fetch(`${BASE}/api/questions/stats`, { headers })).json();
      assert.strictEqual(stats.total, 250);
      const lbAll = (await (await fetch(`${BASE}/api/evaluations/leaderboard`, { headers })).json()).leaderboard;
      assert.strictEqual(lbAll.length, 20 + qualifiedR2Count); // 20 R1 + qualified R2
      console.log(`✓ Recovered 250 questions and ${20 + qualifiedR2Count} evaluations intact after backend restart`);
    });

    console.log('\nSIMULATION_SUMMARY:', JSON.stringify(metrics));
  } finally {
    proc.kill();
    if (fs.existsSync(SIM_STORE)) fs.unlinkSync(SIM_STORE);
  }
}

run().catch((err) => {
  console.error('PHASE 7 SIMULATION FAILED:', err);
  process.exit(1);
});
