import { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Eye,
  RefreshCw,
  Trash2,
  CheckCircle2,
  AlertCircle,
  X,
  Sparkles,
} from 'lucide-react';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import SudokuGrid from '../components/SudokuGrid';
import ConfirmDialog from '../components/ConfirmDialog';

export default function QuestionBankPage({ fixedRound = null, onNavigate }) {
  const toast = useToast();
  const [questions, setQuestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [roundFilter, setRoundFilter] = useState(fixedRound ? String(fixedRound) : 'all');
  const [search, setSearch] = useState('');
  const [previewQuestion, setPreviewQuestion] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    setRoundFilter(fixedRound ? String(fixedRound) : 'all');
  }, [fixedRound]);

  const fetchQuestions = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (roundFilter !== 'all') params.set('round', roundFilter);
      if (search.trim()) params.set('search', search.trim());
      const res = await api.get(`/questions?${params.toString()}`);
      setQuestions(res.questions || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [roundFilter, search, toast]);

  useEffect(() => {
    fetchQuestions();
  }, [fetchQuestions]);

  const handleValidate = async (qId) => {
    setBusyId(qId);
    try {
      const res = await api.post(`/questions/${qId}/validate`, {});
      if (res.valid) {
        toast.success(`${qId} verified: Unique solution (${res.clueCount} clues).`);
      } else {
        toast.error(`${qId} invalid: ${res.reason}`);
      }
      fetchQuestions();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleRegenerate = async (qId) => {
    setBusyId(qId);
    try {
      const res = await api.post(`/questions/${qId}/regenerate`, {});
      toast.success(res.message);
      fetchQuestions();
      if (previewQuestion?.questionId === qId) setPreviewQuestion(res.question);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/questions/${deleteTarget.questionId}`);
      toast.success(`Deleted ${deleteTarget.questionId}`);
      setDeleteTarget(null);
      fetchQuestions();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0 w-full sm:w-auto">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by Question ID (e.g. THIRAN-R1-001)"
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
          </div>

          {!fixedRound && (
            <select
              value={roundFilter}
              onChange={(e) => setRoundFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            >
              <option value="all">All Rounds</option>
              <option value="1">Round 1 – Easy</option>
              <option value="2">Round 2 – Medium</option>
            </select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Showing {questions.length} puzzles
          </span>
          <button
            onClick={() => onNavigate('generate')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Generate More
          </button>
        </div>
      </div>

      {/* Table / Empty state */}
      {loading ? (
        <div className="p-10 text-center text-sm text-slate-500">Loading question bank...</div>
      ) : questions.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-12 text-center">
          <p className="text-base font-semibold text-slate-900 dark:text-white">
            No Sudoku puzzles found
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Generate unique Round 1 (150 Easy) and Round 2 (100 Medium) puzzles to populate the bank.
          </p>
          <button
            onClick={() => onNavigate('generate')}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold"
          >
            <Sparkles className="w-4 h-4" /> Go to Question Generator
          </button>
        </div>
      ) : (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Question ID</th>
                  <th className="px-4 py-3 font-medium">Round</th>
                  <th className="px-4 py-3 font-medium">Difficulty</th>
                  <th className="px-4 py-3 font-medium">Initial Clues</th>
                  <th className="px-4 py-3 font-medium">Validation</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {questions.map((q) => (
                  <tr key={q.questionId} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-3 font-mono-code font-semibold text-blue-600 dark:text-cyan-400">
                      {q.questionId}
                    </td>
                    <td className="px-4 py-3">Round {q.round}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          q.round === 1
                            ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                            : 'bg-violet-100 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                        }`}
                      >
                        {q.difficulty}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{q.clueCount} / 81</td>
                    <td className="px-4 py-3">
                      {q.isValid ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Valid &amp; Unique
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                          <AlertCircle className="w-3.5 h-3.5" /> Invalid
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => setPreviewQuestion(q)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                          title="Preview Puzzle"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleValidate(q.questionId)}
                          disabled={busyId === q.questionId}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-50"
                          title="Re-validate Unique Solution"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleRegenerate(q.questionId)}
                          disabled={busyId === q.questionId}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-violet-600 hover:bg-violet-50 dark:hover:bg-violet-950/40 disabled:opacity-50"
                          title="Regenerate Puzzle"
                        >
                          <RefreshCw className={`w-4 h-4 ${busyId === q.questionId ? 'animate-spin' : ''}`} />
                        </button>
                        <button
                          onClick={() => setDeleteTarget(q)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="Delete Puzzle"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Preview Modal (participant-facing puzzle only, never exposes answer key) */}
      {previewQuestion && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white font-mono-code">
                  {previewQuestion.questionId}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Round {previewQuestion.round} ({previewQuestion.difficulty}) • {previewQuestion.clueCount} clues
                </p>
              </div>
              <button
                onClick={() => setPreviewQuestion(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex justify-center py-2">
              <SudokuGrid puzzle={previewQuestion.puzzle} />
            </div>
            <p className="mt-4 text-center text-xs text-slate-500 dark:text-slate-400">
              Answer key is stored securely in <code className="font-mono-code">answer_keys</code> and hidden from previews.
            </p>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Question"
        message={`Are you sure you want to delete ${deleteTarget?.questionId} and its private answer key? This cannot be undone.`}
        confirmLabel="Delete"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
