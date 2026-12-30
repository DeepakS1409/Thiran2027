const mongoose = require('mongoose');

const adminSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  role: {
    type: String,
    enum: ['SUPER_ADMIN', 'STAFF', 'coordinator', 'admin'],
    default: 'STAFF',
  },
  isActive: { type: Boolean, default: true },
  lastLoginAt: { type: Date, default: null },
  createdBy: { type: String, default: 'system' },
  createdAt: { type: Date, default: Date.now },
});

const participantSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  registerNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
  college: { type: String, required: true, trim: true },
  department: { type: String, required: true, trim: true },
  roundAssigned: { type: Number, enum: [1, 2, 3], default: 1 },
  isEligible: { type: Boolean, default: true },
  qualifiedForRound2: { type: Boolean, default: false },
  round2SelectionReason: { type: String, default: '' },
  qualifiedForRound3: { type: Boolean, default: false },
  round3TieReason: { type: String, default: '' },
  round3Score: { type: Number, default: null },
  manualWinnerRank: { type: Number, default: null },
  winnerStatus: {
    type: String,
    enum: ['none', 'confirmed', 'tie_round3', 'manual_decision_required'],
    default: 'none',
  },
  finalWinnerRank: { type: Number, default: null },
  winnerSelectionReason: { type: String, default: '' },
  email: { type: String, trim: true, default: '' },
  phone: { type: String, trim: true, default: '' },
  mobileNumber: { type: String, trim: true, default: '' },
  createdAt: { type: Date, default: Date.now },
});

const questionSchema = new mongoose.Schema({
  questionId: { type: String, required: true, unique: true, index: true },
  round: { type: Number, enum: [1, 2, 3], required: true, index: true },
  difficulty: { type: String, enum: ['Easy', 'Medium', 'Hard'], required: true },
  clueCount: { type: Number, required: true },
  puzzle: { type: [[Number]], required: true },
  hash: { type: String, required: true, unique: true },
  isValid: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
});

// Stored in separate collection `answer_keys` and never exposed to participant APIs/PDFs
const answerKeySchema = new mongoose.Schema({
  questionId: { type: String, required: true, unique: true, index: true },
  round: { type: Number, enum: [1, 2, 3], required: true },
  solution: { type: [[Number]], required: true },
  createdAt: { type: Date, default: Date.now },
});

const submissionSchema = new mongoose.Schema({
  participantId: { type: String, required: true },
  registerNumber: { type: String, required: true, uppercase: true, index: true },
  participantName: { type: String, required: true },
  college: { type: String, default: '' },
  department: { type: String, default: '' },
  mobileNumber: { type: String, trim: true, default: '' },
  questionId: { type: String, required: true, index: true },
  round: { type: Number, enum: [1, 2, 3], required: true },
  recognizedGrid: { type: [[Number]], required: true },
  confidenceGrid: { type: [[Number]], default: () => Array.from({ length: 9 }, () => Array(9).fill(100)) },
  lowConfidenceCells: { type: [{ row: Number, col: Number, confidence: Number }], default: [] },
  scanImageUrl: { type: String, default: '' },
  completionTimeSeconds: { type: Number, default: null },
  timeReliablyCaptured: { type: Boolean, default: false },
  status: {
    type: String,
    enum: ['pending_verification', 'verified', 'evaluated'],
    default: 'pending_verification',
  },
  ocrSummary: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
});

const evaluationSchema = new mongoose.Schema({
  submissionId: { type: String, required: true, unique: true },
  participantId: { type: String, required: true },
  registerNumber: { type: String, required: true, uppercase: true },
  participantName: { type: String, required: true },
  college: { type: String, default: '' },
  department: { type: String, default: '' },
  mobileNumber: { type: String, trim: true, default: '' },
  questionId: { type: String, required: true },
  round: { type: Number, enum: [1, 2, 3], required: true, index: true },
  totalFilled: { type: Number, required: true },
  correctCells: { type: Number, required: true },
  incorrectCells: { type: Number, required: true },
  missingCells: { type: Number, required: true },
  score: { type: Number, required: true },
  maxScore: { type: Number, default: 81 },
  completionTimeSeconds: { type: Number, default: null },
  timeReliablyCaptured: { type: Boolean, default: false },
  tieBreakRank: { type: Number, default: null },
  status: {
    type: String,
    enum: ['Evaluated', 'Manual Review', 'Finalized'],
    default: 'Finalized',
  },
  approvedForPublish: { type: Boolean, default: false },
  manualCorrectionsCount: { type: Number, default: 0 },
  evaluatedBy: { type: String, default: 'System' },
  evaluatedAt: { type: Date, default: Date.now },
});

const competitionSettingsSchema = new mongoose.Schema({
  key: { type: String, default: 'default', unique: true },
  competitionName: { type: String, default: 'THIRAN 2027' },
  institution: { type: String, default: 'Sri Eshwar College of Engineering (SECE)' },
  marksPerCorrectCell: { type: Number, default: 1 },
  negativeMarksPerIncorrectCell: { type: Number, default: 0 },
  maxScore: { type: Number, default: 81 },
  allowDuplicateSubmissions: { type: Boolean, default: false },
  lowConfidenceThreshold: { type: Number, default: 70 },
  round1TargetCount: { type: Number, default: 250 },
  round2TargetCount: { type: Number, default: 150 },
  round3TargetCount: { type: Number, default: 10 },
  round2SelectionTarget: { type: Number, default: 75 },
  winnerSelectionTarget: { type: Number, default: 3 },
  superAdminMigrationStatus: {
    type: String,
    enum: ['IDLE', 'IN_PROGRESS', 'COMPLETED', 'FAILED'],
    default: 'IDLE',
  },
  superAdminMigrationStartedAt: { type: Date, default: null },
  superAdminMigrationCompleted: { type: Boolean, default: false },
  superAdminMigratedAt: { type: Date, default: null },
  superAdminMigratedEmail: { type: String, default: '' },
  updatedAt: { type: Date, default: Date.now },
});

const auditLogSchema = new mongoose.Schema({
  action: { type: String, required: true },
  entityType: { type: String, required: true },
  entityId: { type: String, required: true },
  adminEmail: { type: String, required: true },
  details: { type: mongoose.Schema.Types.Mixed, default: {} },
  timestamp: { type: Date, default: Date.now },
});

const competitionSessionSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true },
  round: { type: Number, enum: [1, 2, 3], required: true },
  scheduledDate: { type: String, required: true },
  scheduledTime: { type: String, required: true },
  durationMinutes: { type: Number, default: 45 },
  registrationOpen: { type: Boolean, default: true },
  status: { type: String, enum: ['scheduled', 'running', 'paused', 'stopped'], default: 'scheduled' },
  startedAt: { type: Date, default: null },
  pausedAt: { type: Date, default: null },
  elapsedPausedSeconds: { type: Number, default: 0 },
  endedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
});

const paperAssignmentSchema = new mongoose.Schema({
  participantId: { type: String, required: true },
  registerNumber: { type: String, required: true, uppercase: true },
  participantName: { type: String, required: true },
  college: { type: String, default: '' },
  department: { type: String, default: '' },
  round: { type: Number, enum: [1, 2, 3], required: true },
  questionId: { type: String, required: true },
  assignedBy: { type: String, default: '' },
  printed: { type: Boolean, default: false },
  distributed: { type: Boolean, default: false },
  present: { type: Boolean, default: false },
  assignedAt: { type: Date, default: Date.now },
  distributedAt: { type: Date, default: null },
});

module.exports = {
  Admin: mongoose.model('Admin', adminSchema, 'admins'),
  Participant: mongoose.model('Participant', participantSchema, 'participants'),
  Question: mongoose.model('Question', questionSchema, 'questions'),
  AnswerKey: mongoose.model('AnswerKey', answerKeySchema, 'answer_keys'),
  Submission: mongoose.model('Submission', submissionSchema, 'submissions'),
  Evaluation: mongoose.model('Evaluation', evaluationSchema, 'evaluations'),
  CompetitionSettings: mongoose.model('CompetitionSettings', competitionSettingsSchema, 'competition_settings'),
  AuditLog: mongoose.model('AuditLog', auditLogSchema, 'audit_logs'),
  CompetitionSession: mongoose.model('CompetitionSession', competitionSessionSchema, 'competition_sessions'),
  PaperAssignment: mongoose.model('PaperAssignment', paperAssignmentSchema, 'paper_assignments'),
};
