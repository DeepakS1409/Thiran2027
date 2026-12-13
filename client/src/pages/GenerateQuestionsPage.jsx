import { useEffect, useState } from 'react';
import { Sparkles, CheckCircle2, Layers, Grid3X3 } from 'lucide-react';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';

export default function GenerateQuestionsPage({ onNavigate }) {
  const toast = useToast();
  const [stats, setStats] = useState({ total: 0, round1Count: 0, round2Count: 0 });
  const [round, setRound] = useState(1);
  const [count, setCount] = useState(25);
  const [generating, setGenerating] = useState(false);
  const [lastResult, setLastResult] = useState(null);

  const loadStats = () => {
    api
      .get('/questions/stats')
      .then(setStats)
      .catch((err) => toast.error(err.message));
  };

  useEffect(() => {
    loadStats();
  }, []);

  const handleGenerate = async (targetRound, targetCount) => {
    setGenerating(true);
    setLastResult(null);
    try {
      const res = await api.post('/questions/generate', {
        round: targetRound,
        count: targetCount,
      });
      toast.success(res.message);
      setLastResult(res);
      loadStats();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setGenerating(false);
    }
  };

  const r1Remaining = Math.max(0, 150 - stats.round1Count);
  const r2Remaining = Math.max(0, 100 - stats.round2Count);

  return (
    <div className="space-y-6">
      {/* Progress Overview */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <Grid3X3 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Round 1 – Easy Sudoku</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Target: 150 unique puzzles (38–44 clues)</p>
              </div>
            </div>
            <span className="text-lg font-bold text-slate-900 dark:text-white">
              {stats.round1Count} / 150
            </span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all"
              style={{ width: `${Math.min(100, (stats.round1Count / 150) * 100)}%` }}
            />
          </div>
          {r1Remaining > 0 && (
            <button
              disabled={generating}
              onClick={() => handleGenerate(1, r1Remaining)}
              className="mt-4 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {generating ? 'Generating...' : `Fill Remaining ${r1Remaining} Round 1 Puzzles`}
            </button>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center">
                <Layers className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Round 2 – Medium Sudoku</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Target: 100 unique puzzles (28–34 clues)</p>
              </div>
            </div>
            <span className="text-lg font-bold text-slate-900 dark:text-white">
              {stats.round2Count} / 100
            </span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-violet-600 to-indigo-500 transition-all"
              style={{ width: `${Math.min(100, (stats.round2Count / 100) * 100)}%` }}
            />
          </div>
          {r2Remaining > 0 && (
            <button
              disabled={generating}
              onClick={() => handleGenerate(2, r2Remaining)}
              className="mt-4 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold disabled:opacity-50"
            >
              {generating ? 'Generating...' : `Fill Remaining ${r2Remaining} Round 2 Puzzles`}
            </button>
          )}
        </div>
      </div>

      {/* Custom Batch Generator */}
      <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6">
        <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
          Custom Batch Generator
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
          Each puzzle is algorithmically generated, verified for a single unique solution, deduplicated via SHA-256 hash, and its solution is stored privately in <code className="font-mono-code">answer_keys</code>.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Competition Round
            </label>
            <select
              value={round}
              onChange={(e) => setRound(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            >
              <option value={1}>Round 1 – Easy (38–44 clues)</option>
              <option value={2}>Round 2 – Medium (28–34 clues)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Number of Puzzles (1–150)
            </label>
            <input
              type="number"
              min={1}
              max={150}
              value={count}
              onChange={(e) => setCount(Math.min(150, Math.max(1, Number(e.target.value) || 1)))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>

          <button
            disabled={generating}
            onClick={() => handleGenerate(round, count)}
            className="py-2.5 px-5 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-700 hover:to-violet-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Sparkles className="w-4 h-4" />
            {generating ? 'Generating & Validating...' : 'Generate Puzzles'}
          </button>
        </div>

        {lastResult && (
          <div className="mt-5 p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-2.5 text-sm text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <span>{lastResult.message}</span>
            </div>
            <button
              onClick={() => onNavigate('question-bank')}
              className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 underline"
            >
              View in Question Bank →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
