require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { connectDB, getDbMode } = require('../config/db');
const dal = require('../services/dal');

const TARGET_REG = '01';
const TARGET_NAME_REGEX = /^deepak\s*s$/i;
const TARGET_ROUND = 1;
const CONFIRM_TOKEN = 'DELETE_DEEPAK_01_R1';

async function findTargetRecords() {
  const mode = await connectDB();
  if (process.env.MONGODB_URI && process.env.MONGODB_URI.trim() && mode !== 'mongodb-atlas') {
    throw new Error('Could not connect to MongoDB Atlas. Refusing to fall back to local-json.');
  }

  const allParticipants = await dal.participants.find({});
  const matchingParticipants = allParticipants.filter(
    (p) =>
      String(p.registerNumber || '').trim().toUpperCase() === TARGET_REG ||
      TARGET_NAME_REGEX.test(String(p.name || '').trim())
  );

  // Narrow strictly to registerNumber === '01' if present
  const exactParticipants = matchingParticipants.filter(
    (p) => String(p.registerNumber || '').trim().toUpperCase() === TARGET_REG
  );

  const regSet = new Set(exactParticipants.map((p) => p.registerNumber));
  regSet.add(TARGET_REG);

  const [allSubs, allEvals, allAssigns, allLogs] = await Promise.all([
    dal.submissions.find({}),
    dal.evaluations.find({}),
    dal.paperAssignments.find({}),
    dal.auditLogs.find({}),
  ]);

  const submissions = allSubs.filter(
    (s) =>
      Number(s.round) === TARGET_ROUND &&
      (regSet.has(String(s.registerNumber || '').trim().toUpperCase()) ||
        TARGET_NAME_REGEX.test(String(s.participantName || '').trim()))
  );
  const subIds = new Set(submissions.map((s) => String(s._id)));

  const evaluations = allEvals.filter(
    (e) =>
      Number(e.round) === TARGET_ROUND &&
      (subIds.has(String(e.submissionId)) ||
        regSet.has(String(e.registerNumber || '').trim().toUpperCase()))
  );

  const assignments = allAssigns.filter(
    (a) =>
      Number(a.round) === TARGET_ROUND &&
      regSet.has(String(a.registerNumber || '').trim().toUpperCase())
  );

  const scanFiles = submissions
    .map((s) => s.scanImageUrl)
    .filter(Boolean)
    .map((url) => path.join(__dirname, '..', url.replace(/^\//, '')));

  // Check if participant has submissions/evaluations in Round 2 before deleting participant doc
  const otherRoundSubs = allSubs.filter(
    (s) =>
      Number(s.round) !== TARGET_ROUND &&
      regSet.has(String(s.registerNumber || '').trim().toUpperCase())
  );
  const otherRoundEvals = allEvals.filter(
    (e) =>
      Number(e.round) !== TARGET_ROUND &&
      regSet.has(String(e.registerNumber || '').trim().toUpperCase())
  );

  const relatedLogs = allLogs.filter(
    (l) =>
      subIds.has(String(l.entityId)) ||
      evaluations.some((e) => String(e._id) === String(l.entityId))
  );

  return {
    mode,
    exactParticipants,
    canDeleteParticipantDoc: otherRoundSubs.length === 0 && otherRoundEvals.length === 0,
    submissions,
    evaluations,
    assignments,
    relatedLogs,
    scanFiles,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const confirmArg = args.find((a) => a.startsWith('--confirm-delete='));
  const confirmed = confirmArg && confirmArg.split('=')[1] === CONFIRM_TOKEN;

  const found = await findTargetRecords();

  console.log(`\n=== TARGETED READ-ONLY AUDIT (${found.mode}) ===`);
  console.log('Target: Deepak S | Register No: 01 | Round: 1');
  console.log(`- Matching participants (${found.exactParticipants.length}):`, found.exactParticipants.map((p) => ({ _id: p._id, name: p.name, registerNumber: p.registerNumber })));
  console.log(`- Delete participant doc safe (no Round 2 records): ${found.canDeleteParticipantDoc}`);
  console.log(`- Matching Round 1 submissions (${found.submissions.length}):`, found.submissions.map((s) => ({ _id: s._id, questionId: s.questionId, scanImageUrl: s.scanImageUrl })));
  console.log(`- Matching Round 1 evaluations (${found.evaluations.length}):`, found.evaluations.map((e) => ({ _id: e._id, score: e.score, questionId: e.questionId })));
  console.log(`- Matching Round 1 paper_assignments (${found.assignments.length}):`, found.assignments.map((a) => a._id));
  console.log(`- Related audit_logs (${found.relatedLogs.length}):`, found.relatedLogs.map((l) => l._id));
  console.log(`- Scan image files (${found.scanFiles.length}):`, found.scanFiles);

  const totalToDelete =
    (found.canDeleteParticipantDoc ? found.exactParticipants.length : 0) +
    found.submissions.length +
    found.evaluations.length +
    found.assignments.length;
  console.log(`\nTotal primary records queued for deletion: ${totalToDelete}`);

  if (!confirmed) {
    console.log('\nRead-only audit complete. No records were deleted.');
    process.exit(0);
  }

  // Execute targeted deletion by exact _id only
  for (const e of found.evaluations) {
    await dal.evaluations.deleteOne({ _id: e._id });
  }
  for (const s of found.submissions) {
    await dal.submissions.deleteOne({ _id: s._id });
  }
  for (const a of found.assignments) {
    await dal.paperAssignments.deleteOne({ _id: a._id });
  }
  if (found.canDeleteParticipantDoc) {
    for (const p of found.exactParticipants) {
      await dal.participants.deleteOne({ _id: p._id });
    }
  }
  for (const filePath of found.scanFiles) {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }

  const [qCount, akCount, pCount] = await Promise.all([
    dal.questions.countDocuments({}),
    dal.answerKeys.countDocuments({}),
    dal.participants.countDocuments({}),
  ]);

  console.log('\n✓ Targeted deletion complete. Preserved counts:');
  console.log(`  - questions: ${qCount}`);
  console.log(`  - answer_keys: ${akCount}`);
  console.log(`  - remaining participants: ${pCount}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Audit/Delete error:', err.message);
  process.exit(1);
});
