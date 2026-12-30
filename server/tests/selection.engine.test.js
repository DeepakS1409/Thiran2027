const assert = require('assert');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');

const dal = require('../services/dal');
const { JWT_SECRET } = require('../middleware/auth');
const { selectWithCutoffTie, computeWinnerSelection } = require('../utils/selectionEngine');

function reqJson(baseUrl, method, reqPath, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : '';
    const req = http.request(
      `${baseUrl}${reqPath}`,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let parsed = {};
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            parsed = { raw };
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function run() {
  // --- PART A: Pure Selection & Tie Engine (8 Scenarios) ---

  // 1. No tie at Round 2 cutoff
  const pNoTie = ['R01', 'R02', 'R03', 'R04', 'R05'].map((reg, i) => ({
    _id: `p_${i}`,
    registerNumber: reg,
    name: `Student ${reg}`,
    isEligible: true,
  }));
  const eNoTie = [
    { registerNumber: 'R01', participantName: 'Student R01', score: 80 },
    { registerNumber: 'R02', participantName: 'Student R02', score: 75 },
    { registerNumber: 'R03', participantName: 'Student R03', score: 70 },
    { registerNumber: 'R04', participantName: 'Student R04', score: 65 },
    { registerNumber: 'R05', participantName: 'Student R05', score: 60 },
  ];
  const s1 = selectWithCutoffTie(eNoTie, pNoTie, 3);
  assert.strictEqual(s1.targetCount, 3);
  assert.strictEqual(s1.actualSelectedCount, 3);
  assert.strictEqual(s1.tieCount, 0);
  assert.strictEqual(s1.cutoffScore, 70);

  // 2. Multiple participants tied at Round 2 cutoff (target 3, 3 tied at 70 -> 5 selected)
  const eTieCutoff = [
    { registerNumber: 'R01', participantName: 'S1', score: 80 },
    { registerNumber: 'R02', participantName: 'S2', score: 75 },
    { registerNumber: 'R03', participantName: 'S3', score: 70 },
    { registerNumber: 'R04', participantName: 'S4', score: 70 },
    { registerNumber: 'R05', participantName: 'S5', score: 70 },
  ];
  const s2 = selectWithCutoffTie(eTieCutoff, pNoTie, 3);
  assert.strictEqual(s2.targetCount, 3);
  assert.strictEqual(s2.actualSelectedCount, 5);
  assert.strictEqual(s2.tieCount, 3);
  assert.strictEqual(s2.cutoffScore, 70);
  assert.strictEqual(s2.selected.filter((x) => x.selectionReason === 'Tie at Cutoff').length, 3);

  // 3. Tie at Top 3 winner cutoff
  const wTop3 = computeWinnerSelection(
    [
      { registerNumber: 'R01', participantName: 'S1', score: 80 },
      { registerNumber: 'R02', participantName: 'S2', score: 78 },
      { registerNumber: 'R03', participantName: 'S3', score: 76 },
      { registerNumber: 'R04', participantName: 'S4', score: 76 },
      { registerNumber: 'R05', participantName: 'S5', score: 70 },
    ],
    pNoTie,
    3
  );
  assert.strictEqual(wTop3.confirmedWinnersCount, 2);
  assert.strictEqual(wTop3.confirmedWinners[0].finalWinnerRank, 1);
  assert.strictEqual(wTop3.confirmedWinners[1].finalWinnerRank, 2);
  assert.strictEqual(wTop3.round3Count, 2);
  assert.deepStrictEqual(
    wTop3.round3Participants.map((r) => r.registerNumber),
    ['R03', 'R04']
  );

  // 4. Tie at Top 5 winner cutoff
  const p7 = ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07'].map((reg, i) => ({
    _id: `p_${i}`,
    registerNumber: reg,
    name: `Student ${reg}`,
    isEligible: true,
  }));
  const wTop5 = computeWinnerSelection(
    [
      { registerNumber: 'R01', participantName: 'S1', score: 81 },
      { registerNumber: 'R02', participantName: 'S2', score: 79 },
      { registerNumber: 'R03', participantName: 'S3', score: 77 },
      { registerNumber: 'R04', participantName: 'S4', score: 75 },
      { registerNumber: 'R05', participantName: 'S5', score: 74 },
      { registerNumber: 'R06', participantName: 'S6', score: 74 },
      { registerNumber: 'R07', participantName: 'S7', score: 70 },
    ],
    p7,
    5
  );
  assert.strictEqual(wTop5.confirmedWinnersCount, 4);
  assert.strictEqual(wTop5.round3Count, 2);
  assert.deepStrictEqual(
    wTop5.round3Participants.map((r) => r.registerNumber),
    ['R05', 'R06']
  );

  // 5. Tie involving multiple winner positions (e.g. 3 tied for pos #2-#3 in Top 3)
  const wMulti = computeWinnerSelection(
    [
      { registerNumber: 'R01', participantName: 'S1', score: 81 },
      { registerNumber: 'R02', participantName: 'S2', score: 76 },
      { registerNumber: 'R03', participantName: 'S3', score: 76 },
      { registerNumber: 'R04', participantName: 'S4', score: 76 },
      { registerNumber: 'R05', participantName: 'S5', score: 70 },
    ],
    pNoTie,
    3
  );
  assert.strictEqual(wMulti.confirmedWinnersCount, 1);
  assert.strictEqual(wMulti.round3Count, 3);
  assert.strictEqual(wMulti.notSelected.length, 1);

  // 6. Non-eligible participants must NEVER be selected
  const pIneligible = [
    { _id: 'p1', registerNumber: 'R01', name: 'S1', isEligible: false },
    { _id: 'p2', registerNumber: 'R02', name: 'S2', isEligible: true },
    { _id: 'p3', registerNumber: 'R03', name: 'S3', isEligible: true },
  ];
  const s6 = selectWithCutoffTie(
    [
      { registerNumber: 'R01', participantName: 'S1', score: 81 },
      { registerNumber: 'R02', participantName: 'S2', score: 75 },
      { registerNumber: 'R03', participantName: 'S3', score: 70 },
    ],
    pIneligible,
    2
  );
  assert.strictEqual(s6.ineligibleExcludedCount, 1);
  assert.strictEqual(s6.selected.some((x) => x.registerNumber === 'R01'), false);

  // --- PART B: End-to-End Backend API + Round 3 Tie + Manual Decision (Scenarios 7 & 8) ---
  const origAdmins = dal.admins.findOne;
  const origPartsFind = dal.participants.find;
  const origPartsFindOne = dal.participants.findOne;
  const origPartsUpdate = dal.participants.findOneAndUpdate;
  const origEvalsFind = dal.evaluations.find;
  const origSettingsFindOne = dal.settings.findOne;
  const origSettingsUpdate = dal.settings.findOneAndUpdate;
  const origAuditCreate = dal.auditLogs.create;

  let mockParts = [
    { _id: 'p1', registerNumber: 'R01', name: 'S1', isEligible: true, qualifiedForRound2: true, qualifiedForRound3: false, round3Score: null, manualWinnerRank: null },
    { _id: 'p2', registerNumber: 'R02', name: 'S2', isEligible: true, qualifiedForRound2: true, qualifiedForRound3: false, round3Score: null, manualWinnerRank: null },
    { _id: 'p3', registerNumber: 'R03', name: 'S3', isEligible: true, qualifiedForRound2: true, qualifiedForRound3: false, round3Score: null, manualWinnerRank: null },
    { _id: 'p4', registerNumber: 'R04', name: 'S4', isEligible: true, qualifiedForRound2: true, qualifiedForRound3: false, round3Score: null, manualWinnerRank: null },
    { _id: 'p5', registerNumber: 'R05', name: 'S5', isEligible: false, qualifiedForRound2: false, qualifiedForRound3: false, round3Score: null, manualWinnerRank: null },
  ];
  const mockEvals = [
    { _id: 'e1', registerNumber: 'R01', participantName: 'S1', round: 2, score: 80 },
    { _id: 'e2', registerNumber: 'R02', participantName: 'S2', round: 2, score: 78 },
    { _id: 'e3', registerNumber: 'R03', participantName: 'S3', round: 2, score: 76 },
    { _id: 'e4', registerNumber: 'R04', participantName: 'S4', round: 2, score: 76 },
    { _id: 'e5', registerNumber: 'R05', participantName: 'S5', round: 2, score: 81 }, // non-eligible
  ];
  let mockSettings = { key: 'default', round2SelectionTarget: 75, winnerSelectionTarget: 3 };

  try {
    dal.admins.findOne = async () => ({ _id: 'a1', email: 'admin@sece.ac.in', role: 'SUPER_ADMIN', isActive: true });
    dal.participants.find = async () => mockParts.map((p) => ({ ...p }));
    dal.participants.findOne = async ({ _id, registerNumber }) =>
      mockParts.find((p) => (_id ? p._id === _id : p.registerNumber === registerNumber)) || null;
    dal.participants.findOneAndUpdate = async ({ _id }, { $set }) => {
      const idx = mockParts.findIndex((p) => p._id === _id);
      if (idx === -1) return null;
      mockParts[idx] = { ...mockParts[idx], ...$set };
      return { ...mockParts[idx] };
    };
    dal.evaluations.find = async ({ round }) =>
      mockEvals.filter((e) => (round ? e.round === round : true));
    dal.settings.findOne = async () => ({ ...mockSettings });
    dal.settings.findOneAndUpdate = async (_q, { $set }) => {
      mockSettings = { ...mockSettings, ...$set };
      return { ...mockSettings };
    };
    dal.auditLogs.create = async (e) => e;

    const evalRoutes = require('../routes/evaluations');
    const app = express();
    app.use(express.json());
    app.use('/api/evaluations', evalRoutes);

    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const token = jwt.sign({ id: 'a1', email: 'admin@sece.ac.in', role: 'SUPER_ADMIN' }, JWT_SECRET);

    try {
      // 7. Run Winner Selection for Top 3 -> Round 3 contains ONLY R03 and R04 (not R01, R02, or ineligible R05)
      const winRes = await reqJson(
        baseUrl,
        'POST',
        '/api/evaluations/winner-selection',
        { winnerTarget: 3, preview: false },
        token
      );
      assert.strictEqual(winRes.status, 200);
      assert.strictEqual(winRes.body.confirmedWinnersCount, 2);
      assert.strictEqual(winRes.body.round3Count, 2);
      assert.strictEqual(mockParts.find((p) => p._id === 'p1').qualifiedForRound3, false);
      assert.strictEqual(mockParts.find((p) => p._id === 'p3').qualifiedForRound3, true);
      assert.strictEqual(mockParts.find((p) => p._id === 'p4').qualifiedForRound3, true);
      assert.strictEqual(mockParts.find((p) => p._id === 'p5').winnerStatus, 'none');

      // 8. Round 3 still tied (both score 72) -> stops auto finalization & requires manual admin decision
      await reqJson(baseUrl, 'PUT', '/api/evaluations/round3-ties/p3/resolve', { round3Score: 72 }, token);
      const stillTied = await reqJson(baseUrl, 'PUT', '/api/evaluations/round3-ties/p4/resolve', { round3Score: 72 }, token);
      assert.strictEqual(stillTied.status, 200);
      assert.strictEqual(stillTied.body.requiresManualDecision, true);
      assert.strictEqual(mockParts.find((p) => p._id === 'p3').winnerStatus, 'manual_decision_required');
      assert.strictEqual(mockParts.find((p) => p._id === 'p4').winnerStatus, 'manual_decision_required');

      // Manual admin decision resolves the tie cleanly
      await reqJson(baseUrl, 'PUT', '/api/evaluations/round3-ties/p3/resolve', { manualWinnerRank: 1 }, token);
      const resolved = await reqJson(baseUrl, 'PUT', '/api/evaluations/round3-ties/p4/resolve', { manualWinnerRank: 2 }, token);
      assert.strictEqual(resolved.status, 200);
      assert.strictEqual(resolved.body.confirmedWinnersCount, 3);
      assert.strictEqual(mockParts.find((p) => p._id === 'p3').finalWinnerRank, 3);
      assert.strictEqual(mockParts.find((p) => p._id === 'p3').winnerStatus, 'confirmed');
      assert.strictEqual(mockParts.find((p) => p._id === 'p4').winnerStatus, 'none');
    } finally {
      server.close();
    }

    console.log('✓ All 8 eligibility, cutoff-tie, winner-selection, Round 3, and manual decision tests passed!');
  } finally {
    dal.admins.findOne = origAdmins;
    dal.participants.find = origPartsFind;
    dal.participants.findOne = origPartsFindOne;
    dal.participants.findOneAndUpdate = origPartsUpdate;
    dal.evaluations.find = origEvalsFind;
    dal.settings.findOne = origSettingsFindOne;
    dal.settings.findOneAndUpdate = origSettingsUpdate;
    dal.auditLogs.create = origAuditCreate;
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
