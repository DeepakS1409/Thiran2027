require('dotenv').config();
const { connectDB } = require('../config/db');
const dal = require('../services/dal');

const CONFIRM_TOKEN = 'DELETE_EVAL_DEEPAK_01';

async function main() {
  const args = process.argv.slice(2);
  const confirmArg = args.find((a) => a.startsWith('--confirm-delete='));
  const confirmed = confirmArg && confirmArg.split('=')[1] === CONFIRM_TOKEN;
  const includeSubmission = args.includes('--include-submission');

  const mode = await connectDB();
  if (process.env.MONGODB_URI && process.env.MONGODB_URI.trim() && mode !== 'mongodb-atlas') {
    throw new Error('Could not connect to MongoDB Atlas. Refusing to fall back to local-json.');
  }

  const allEvals = await dal.evaluations.find({});
  const matchedEvals = allEvals.filter(
    (e) =>
      Number(e.round) === 1 &&
      (String(e.registerNumber || '').trim() === '01' ||
        /^deepak\s*s$/i.test(String(e.participantName || '').trim()))
  );

  const subIds = new Set(matchedEvals.map((e) => String(e.submissionId)).filter(Boolean));
  const allSubs = await dal.submissions.find({});
  const linkedSubs = allSubs.filter((s) => subIds.has(String(s._id)));

  console.log(`\n=== LEADERBOARD ENTRY READ-ONLY AUDIT (${mode}) ===`);
  console.log('Collection: evaluations (Model: Evaluation)');
  console.log(`Matching evaluation documents (${matchedEvals.length}):`);
  for (const e of matchedEvals) {
    console.log({
      _id: e._id,
      submissionId: e.submissionId,
      participantName: e.participantName,
      registerNumber: e.registerNumber,
      round: e.round,
      score: e.score,
      maxScore: e.maxScore,
      approvedForPublish: e.approvedForPublish,
      questionId: e.questionId,
    });
  }

  console.log(`\nLinked submission documents in 'submissions' (${linkedSubs.length}):`);
  for (const s of linkedSubs) {
    console.log({
      _id: s._id,
      registerNumber: s.registerNumber,
      participantName: s.participantName,
      round: s.round,
      questionId: s.questionId,
      status: s.status,
    });
  }

  if (!confirmed) {
    console.log('\nRead-only audit complete. No documents were deleted.');
    process.exit(0);
  }

  for (const e of matchedEvals) {
    await dal.evaluations.deleteOne({ _id: e._id });
  }
  if (includeSubmission) {
    for (const s of linkedSubs) {
      await dal.submissions.deleteOne({ _id: s._id });
    }
  }

  const [remainingEvals, qCount] = await Promise.all([
    dal.evaluations.countDocuments({}),
    dal.questions.countDocuments({}),
  ]);
  console.log(`\n✓ Deleted ${matchedEvals.length} evaluation(s)${includeSubmission ? ` and ${linkedSubs.length} linked submission(s)` : ''}.`);
  console.log(`  - Remaining evaluations: ${remainingEvals}`);
  console.log(`  - Preserved questions: ${qCount}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
