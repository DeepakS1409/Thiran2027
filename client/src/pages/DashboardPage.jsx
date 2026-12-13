import { useEffect, useState } from 'react';
import {
  Database,
  Grid3X3,
  Layers,
  Users,
  ScanLine,
  CheckCircle2,
  Sparkles,
  Printer,
  Trophy,
  Info,
  ArrowUpRight,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';

const DEMO_ROUND_PERF = [
  { round: 'Round 1 (Easy)', avgScore: 68.4, avgCorrect: 68.4, avgIncorrect: 6.2 },
  { round: 'Round 2 (Medium)', avgScore: 54.1, avgCorrect: 54.1, avgIncorrect: 11.8 },
];

const DEMO_BREAKDOWN = [
  { name: 'Correct', value: 1420, color: '#10b981' },
  { name: 'Incorrect', value: 215, color: '#f43f5e' },
  { name: 'Blank', value: 147, color: '#64748b' },
];

const DEMO_SCANS = [
  { _id: 'd1', participantName: 'Arun Kumar M', registerNumber: '23CS014', questionId: 'THIRAN-R1-012', round: 1, status: 'evaluated', createdAt: new Date().toISOString() },
  { _id: 'd2', participantName: 'Divya Bharathi S', registerNumber: '23EC042', questionId: 'THIRAN-R1-027', round: 1, status: 'pending_verification', createdAt: new Date().toISOString() },
  { _id: 'd3', participantName: 'Karthik Raja V', registerNumber: '23IT019', questionId: 'THIRAN-R2-005', round: 2, status: 'evaluated', createdAt: new Date().toISOString() },
];

export default function DashboardPage({ onNavigate }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadOverview = () => {
      api
        .get('/settings/dashboard-overview')
        .then(setData)
        .catch((err) => toast.error(err.message))
        .finally(() => setLoading(false));
    };
    loadOverview();
    const timer = setInterval(loadOverview, 15000);
    return () => clearInterval(timer);
  }, [toast]);

  const stats = data?.stats || {
    totalQuestions: 0,
    round1Questions: 0,
    round2Questions: 0,
    totalParticipants: 0,
    sheetsScanned: 0,
    evaluationsCompleted: 0,
  };

  const hasRealEvaluations = (data?.stats?.evaluationsCompleted || 0) > 0;
  const hasRealScans = (data?.recentScans?.length || 0) > 0;

  const roundChartData = hasRealEvaluations ? data.roundPerformance : DEMO_ROUND_PERF;
  const pieData = hasRealEvaluations
    ? [
        { name: 'Correct', value: data.answerBreakdown.correct, color: '#10b981' },
        { name: 'Incorrect', value: data.answerBreakdown.incorrect, color: '#f43f5e' },
        { name: 'Blank', value: data.answerBreakdown.missing, color: '#64748b' },
      ]
    : DEMO_BREAKDOWN;

  const recentScans = hasRealScans ? data.recentScans : DEMO_SCANS;

  const cards = [
    {
      label: 'Total Questions',
      value: stats.totalQuestions,
      sub: 'Target: 250 puzzles',
      icon: Database,
      accent: 'from-blue-600 to-cyan-500',
    },
    {
      label: 'Round 1 Questions',
      value: stats.round1Questions,
      sub: 'Target: 150 (Easy)',
      icon: Grid3X3,
      accent: 'from-emerald-500 to-teal-500',
    },
    {
      label: 'Round 2 Questions',
      value: stats.round2Questions,
      sub: 'Target: 100 (Medium)',
      icon: Layers,
      accent: 'from-violet-600 to-indigo-500',
    },
    {
      label: 'Total Participants',
      value: stats.totalParticipants,
      sub: 'Registered contestants',
      icon: Users,
      accent: 'from-cyan-500 to-blue-500',
    },
    {
      label: 'Answer Sheets Scanned',
      value: stats.sheetsScanned,
      sub: 'OCR & Camera captures',
      icon: ScanLine,
      accent: 'from-amber-500 to-orange-500',
    },
    {
      label: 'Evaluations Completed',
      value: stats.evaluationsCompleted,
      sub: 'Verified & scored',
      icon: CheckCircle2,
      accent: 'from-fuchsia-600 to-violet-600',
    },
  ];

  if (loading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 animate-pulse">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="h-28 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gradient-to-r from-blue-600/10 via-violet-600/10 to-cyan-500/10 border border-blue-500/20 dark:border-cyan-400/20 p-4 sm:p-5">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Competition Control Center
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
            Generate 250 unique puzzles, print A4 papers, scan answer sheets, and publish results.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => onNavigate('generate')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Generate Questions
          </button>
          <button
            onClick={() => onNavigate('print')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
            Print Papers
          </button>
          <button
            onClick={() => onNavigate('scan')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold shadow-sm transition-colors"
          >
            <ScanLine className="w-3.5 h-3.5" />
            Scan Answer Sheet
          </button>
          <button
            onClick={() => onNavigate('results')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors"
          >
            <Trophy className="w-3.5 h-3.5" />
            Leaderboard
          </button>
        </div>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <div
              key={c.label}
              className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800/80 p-5 shadow-xs hover:shadow-md transition-shadow"
            >
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{c.label}</p>
                  <p className="mt-2 text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {c.value}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{c.sub}</p>
                </div>
                <div
                  className={`w-11 h-11 rounded-xl bg-gradient-to-br ${c.accent} flex items-center justify-center text-white shadow-sm`}
                >
                  <Icon className="w-5 h-5" />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800/80 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Round-wise Performance
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Average score &amp; cell accuracy by round
              </p>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                hasRealEvaluations
                  ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {hasRealEvaluations ? 'Live Data' : 'Demo Preview'}
            </span>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={roundChartData}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                <XAxis dataKey="round" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} domain={[0, 81]} />
                <Tooltip />
                <Legend />
                <Bar dataKey="avgCorrect" name="Avg Correct" fill="#3b82f6" radius={[6, 6, 0, 0]} />
                <Bar dataKey="avgIncorrect" name="Avg Incorrect" fill="#f43f5e" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800/80 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Correct vs Incorrect Answers
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Aggregate cell-level evaluation breakdown
              </p>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                hasRealEvaluations
                  ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {hasRealEvaluations ? 'Live Data' : 'Demo Preview'}
            </span>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={55}
                  outerRadius={88}
                  paddingAngle={3}
                >
                  {pieData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Recent Activity */}
      <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800/80 p-5">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recent Scanning &amp; Submission Activity
            </h3>
            {!hasRealScans && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                <Info className="w-3 h-3" /> Demo Preview
              </span>
            )}
          </div>
          <button
            onClick={() => onNavigate('scan')}
            className="text-xs font-medium text-blue-600 dark:text-cyan-400 hover:underline inline-flex items-center gap-1"
          >
            Go to Scanner <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="pb-2.5 font-medium">Participant</th>
                <th className="pb-2.5 font-medium">Register No.</th>
                <th className="pb-2.5 font-medium">Question ID</th>
                <th className="pb-2.5 font-medium">Round</th>
                <th className="pb-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {recentScans.map((s) => (
                <tr key={s._id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                  <td className="py-3 font-medium text-slate-900 dark:text-white">{s.participantName}</td>
                  <td className="py-3 font-mono-code text-xs text-slate-600 dark:text-slate-300">{s.registerNumber}</td>
                  <td className="py-3 font-mono-code text-xs text-blue-600 dark:text-cyan-400">{s.questionId}</td>
                  <td className="py-3 text-xs">Round {s.round}</td>
                  <td className="py-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                        s.status === 'evaluated'
                          ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                          : s.status === 'verified'
                            ? 'bg-blue-100 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                            : 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {s.status.replace('_', ' ')}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
