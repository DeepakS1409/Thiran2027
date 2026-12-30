import { useEffect, useState } from 'react';
import { ArrowLeft, User, Phone, Building2, CheckCircle2, Clock, Award, Image as ImageIcon } from 'lucide-react';
import { fetchProtectedImageUrl } from '../utils/api';
import SudokuGrid from '../components/SudokuGrid';

function RoundSubmissionCard({ roundData }) {
  const { round, questionId, paperNumber, assignment, submission, evaluation, question } = roundData;
  const [scanUrl, setScanUrl] = useState('');

  useEffect(() => {
    let activeUrl = '';
    if (submission?.scanImageUrl) {
      fetchProtectedImageUrl(submission.scanImageUrl)
        .then((url) => {
          activeUrl = url;
          setScanUrl(url);
        })
        .catch(() => setScanUrl(''));
    } else {
      setScanUrl('');
    }
    return () => {
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [submission?.scanImageUrl]);

  const verificationLabel = evaluation
    ? evaluation.approvedForPublish
      ? 'Approved & Published'
      : evaluation.status || 'Evaluated'
    : submission
      ? submission.status === 'pending_verification'
        ? 'Pending Verification'
        : submission.status
      : 'Not Submitted';

  return (
    <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-600/10 text-blue-700 dark:text-cyan-300">
            Round {round}
          </span>
          <span className="font-mono-code text-xs font-semibold text-slate-600 dark:text-slate-300">
            Question ID: {questionId} {paperNumber ? `(Paper #${paperNumber})` : ''}
          </span>
          {assignment && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Assigned {new Date(assignment.assignedAt).toLocaleString()}
              {assignment.assignedBy ? ` by ${assignment.assignedBy}` : ''}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
              evaluation?.approvedForPublish
                ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                : submission?.status === 'pending_verification'
                  ? 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {evaluation?.approvedForPublish ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
            {verificationLabel}
          </span>
        </div>

        <div className="flex items-center gap-2 text-lg font-extrabold text-emerald-600 dark:text-emerald-400">
          <Award className="w-5 h-5" />
          {evaluation ? `${evaluation.score} / ${evaluation.maxScore}` : 'Not Evaluated'}
        </div>
      </div>

      {evaluation && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] text-slate-500">Total Filled</div>
            <div className="text-lg font-bold mt-0.5">{evaluation.totalFilled} / 81</div>
          </div>
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50">
            <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Correct Cells</div>
            <div className="text-lg font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
              {evaluation.correctCells}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50">
            <div className="text-[11px] text-rose-700 dark:text-rose-300">Incorrect Cells</div>
            <div className="text-lg font-bold text-rose-700 dark:text-rose-300 mt-0.5">
              {evaluation.incorrectCells}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <div className="text-[11px] text-slate-500">Unanswered Cells</div>
            <div className="text-lg font-bold mt-0.5">{evaluation.missingCells}</div>
          </div>
        </div>
      )}

      {!submission ? (
        <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500">
          Paper assigned ({questionId}), but no answer sheet submission has been uploaded for Round {round} yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5 flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5" /> Uploaded Answer Sheet
            </h4>
            {scanUrl ? (
              <img
                src={scanUrl}
                alt={`Round ${round} Answer Sheet`}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 object-contain max-h-96 bg-slate-50 dark:bg-slate-900"
              />
            ) : (
              <div className="h-64 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 flex items-center justify-center text-xs text-slate-400">
                No scan image stored for this submission.
              </div>
            )}
          </div>

          <div className="flex flex-col items-center">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5 self-start">
              81 Sudoku Answers (Round {round})
            </h4>
            <SudokuGrid
              puzzle={question?.puzzle}
              values={submission.recognizedGrid}
              editable={false}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default function ParticipantDetailsPage({ details, onBack }) {
  if (!details?.participant) {
    return (
      <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-8 text-center space-y-3">
        <p className="text-sm text-slate-500">No participant selected.</p>
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Participants
        </button>
      </div>
    );
  }

  const { participant, matchedQuestionId, rounds = [] } = details;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Participants
        </button>
        {matchedQuestionId && (
          <span className="px-3 py-1 rounded-full text-xs font-mono-code font-semibold bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
            QR Matched: {matchedQuestionId}
          </span>
        )}
      </div>

      {/* Participant Profile Card */}
      <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-blue-600/15 text-blue-600 dark:text-cyan-400 flex items-center justify-center">
              <User className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">{participant.name}</h2>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-mono-code font-bold bg-blue-600/10 text-blue-700 dark:text-cyan-300">
                  {participant.registerNumber}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5" />
                  {participant.college || '—'} • {participant.department || '—'}
                </span>
                <span className="inline-flex items-center gap-1 font-mono-code">
                  <Phone className="w-3.5 h-3.5" />
                  {participant.mobileNumber || participant.phone || '—'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Round-wise Submissions & Evaluations */}
      {rounds.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
          No submissions recorded for this participant yet.
        </div>
      ) : (
        <div className="space-y-5">
          {rounds.map((r) => (
            <RoundSubmissionCard key={`${r.round}-${r.questionId}`} roundData={r} />
          ))}
        </div>
      )}
    </div>
  );
}
