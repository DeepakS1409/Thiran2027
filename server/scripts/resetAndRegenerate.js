require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { connectDB, getDbMode } = require('../config/db');
const dal = require('../services/dal');
const { generatePuzzle, validatePuzzle, countSolutions } = require('../utils/sudoku');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
const CONFIRM_TOKEN = 'THIRAN_2027_RESET';

function listUploadFiles() {
  if (!fs.existsSync(UPLOAD_DIR)) return [];
  return fs
    .readdirSync(UPLOAD_DIR)
    .filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
}

async function runAudit() {
  const mode = await connectDB();
  const [
    admins,
    participants,
    questions,
    answerKeys,
    submissions,
    evaluations,
    settings,
    sessions,
    paperAssignments,
    auditLogs,
  ] = await Promise.all([
    dal.admins.find({}),
    dal.participants.find({}),
    dal.questions.find({}),
    dal.answerKeys.find({}),
    dal.submissions.find({}),
    dal.evaluations.find({}),
    dal.settings.find({}),
    dal.sessions.find({}),
    dal.paperAssignments.find({}),
    dal.auditLogs.find({}),
  ]);

  const uploadFiles = listUploadFiles();
  const superAdmins = admins.filter((a) => a.role === 'SUPER_ADMIN' || a.role === 'coordinator').length;
  const staffUsers = admins.filter((a) => a.role === 'STAFF').length;

  console.log('\n=== THIRAN 2027 READ-ONLY DATABASE AUDIT ===');
  console.log(`Database Mode: ${mode}`);
  console.log('\n[PRESERVED COLLECTIONS]');
  console.log(`- admins: ${admins.length} (SUPER_ADMIN: ${superAdmins}, STAFF: ${staffUsers})`);
  console.log(`- competition_settings: ${settings.length}`);

  console.log('\n[COLLECTIONS TO RESET / REGENERATE]');
  console.log(`- participants: ${participants.length}`);
  console.log(`- questions: ${questions.length} (R1: ${questions.filter((q) => q.round === 1).length}, R2: ${questions.filter((q) => q.round === 2).length})`);
  console.log(`- answer_keys: ${answerKeys.length}`);
  console.log(`- submissions: ${submissions.length}`);
  console.log(`- evaluations: ${evaluations.length}`);
  console.log(`- paper_assignments: ${paperAssignments.length}`);
  console.log(`- competition_sessions: ${sessions.length}`);
  console.log(`- audit_logs: ${auditLogs.length}`);
  console.log(`- server/uploads/ image files: ${uploadFiles.length}`);
  if (participants.length > 0) {
    console.log('\nSample participant registerNumbers:', participants.slice(0, 10).map((p) => p.registerNumber).join(', '));
  }
  console.log('\nAudit complete (read-only; no data was modified).');
}

async function generateVerifiedRound(round, targetCount, existingHashes) {
  const prefix = `THIRAN-R${round}-`;
  const questions = [];
  const answerKeys = [];
  let seq = 0;
  let attempts = 0;
  const maxAttempts = targetCount * 20;

  while (questions.length < targetCount && attempts < maxAttempts) {
    attempts++;
    const gen = generatePuzzle(round);
    if (existingHashes.has(gen.hash)) continue;

    const check = validatePuzzle(gen.puzzle, gen.solution);
    if (!check.valid) continue;
    if (countSolutions(gen.puzzle, 2) !== 1) continue;

    existingHashes.add(gen.hash);
    seq++;
    const questionId = `${prefix}${String(seq).padStart(3, '0')}`;

    questions.push({
      questionId,
      round,
      difficulty: gen.difficulty,
      clueCount: gen.clueCount,
      puzzle: gen.puzzle,
      hash: gen.hash,
      isValid: true,
    });
    answerKeys.push({
      questionId,
      round,
      solution: gen.solution,
    });
  }

  if (questions.length !== targetCount) {
    throw new Error(`Failed to generate ${targetCount} unique Round ${round} puzzles (got ${questions.length}).`);
  }
  return { questions, answerKeys };
}

async function runResetAndRegenerate() {
  const mode = await connectDB();
  if (process.env.MONGODB_URI && process.env.MONGODB_URI.trim() && mode !== 'mongodb-atlas') {
    throw new Error('MONGODB_URI is configured, but MongoDB Atlas connection failed. Refusing to run reset against local-json.');
  }
  console.log(`Connected to [${mode}]. Starting fresh competition reset & regeneration...`);

  // Delete operational & test collections only (NEVER admins or competition_settings)
  await Promise.all([
    dal.participants.deleteMany({}),
    dal.submissions.deleteMany({}),
    dal.evaluations.deleteMany({}),
    dal.questions.deleteMany({}),
    dal.answerKeys.deleteMany({}),
    dal.paperAssignments.deleteMany({}),
    dal.sessions.deleteMany({}),
    dal.auditLogs.deleteMany({}),
  ]);

  // Remove uploaded test scan images
  const uploadFiles = listUploadFiles();
  for (const file of uploadFiles) {
    fs.unlinkSync(path.join(UPLOAD_DIR, file));
  }

  // Generate fresh 150 Round 1 (Easy) + 100 Round 2 (Medium) unique verified puzzles
  const hashes = new Set();
  const r1 = await generateVerifiedRound(1, 150, hashes);
  const r2 = await generateVerifiedRound(2, 100, hashes);

  await dal.questions.insertMany([...r1.questions, ...r2.questions]);
  await dal.answerKeys.insertMany([...r1.answerKeys, ...r2.answerKeys]);

  await dal.auditLogs.create({
    action: 'FRESH_COMPETITION_RESET',
    entityType: 'system',
    entityId: 'THIRAN_2027',
    adminEmail: process.env.ADMIN_EMAIL || 'system',
    details: {
      round1Generated: r1.questions.length,
      round2Generated: r2.questions.length,
      deletedUploadFiles: uploadFiles.length,
    },
  });

  console.log('✓ Fresh competition reset & regeneration complete:');
  console.log(`  - Round 1 Easy puzzles: ${r1.questions.length}`);
  console.log(`  - Round 2 Medium puzzles: ${r2.questions.length}`);
  console.log(`  - Total answer_keys: ${r1.answerKeys.length + r2.answerKeys.length}`);
  console.log(`  - Removed scan image files: ${uploadFiles.length}`);
  console.log('  - Preserved admins and competition_settings intact.');
}

async function main() {
  const args = process.argv.slice(2);
  const isAudit = args.includes('--audit');
  const confirmArg = args.find((a) => a.startsWith('--confirm-reset='));
  const confirmed = confirmArg && confirmArg.split('=')[1] === CONFIRM_TOKEN;

  if (isAudit) {
    await runAudit();
    process.exit(0);
  }

  if (!confirmed) {
    console.error(
      `Refusing to modify data. Run with --audit for read-only inspection, or --confirm-reset=${CONFIRM_TOKEN} after owner approval.`
    );
    process.exit(1);
  }

  await runResetAndRegenerate();
  process.exit(0);
}

main().catch((err) => {
  console.error('Reset script error:', err.message);
  process.exit(1);
});
