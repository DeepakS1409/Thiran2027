import { useCallback, useEffect, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  Plus,
  RefreshCw,
  Users,
  FileCheck2,
  ScanLine,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Activity,
  Lock,
  Unlock,
} from 'lucide-react';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';

export default function CompetitionControlPage() {
  const toast = useToast();
  const [sessions, setSessions] = useState([]);
  const [live, setLive] = useState(null);
  const [loading, setLoading] = useState(true);

  const [form, setForm] = useState({
    title: 'THIRAN 2027 – Round 1 Session',
    round: 1,
    scheduledDate: new Date().toISOString().slice(0, 10),
    scheduledTime: '10:00',
    durationMinutes: 45,
    registrationOpen: true,
  });

  const loadData = useCallback(async () => {
    try {
      const [sessRes, liveRes] = await Promise.all([
        api.get('/sessions'),
        api.get('/sessions/live-scanning'),
      ]);
      setSessions(sessRes.sessions || []);
      setLive(liveRes);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadData();
    const timer = setInterval(loadData, 10000);
    return () => clearInterval(timer);
  }, [loadData]);

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      await api.post('/sessions', form);
      toast.success('Competition session created.');
      loadData();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleControl = async (id, action) => {
    try {
      await api.put(`/sessions/${id}/control`, { action });
      toast.success(`Session ${action.replace('_', ' ')} applied.`);
      loadData();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const activeSession =
    sessions.find((s) => s.status === 'running' || s.status === 'paused') || sessions[0];
  const m = live?.metrics || {
    totalRegistered: 0,
    papersDistributed: 0,
    papersReceived: 0,
    papersScanned: 0,
    awaitingVerification: 0,
    evaluatedSuccess: 0,
    failedScans: 0,
  };

  const liveCards = [
    { label: 'Registered Participants', value: m.totalRegistered, icon: Users, color: 'text-blue-600 dark:text-cyan-400' },
    { label: 'Papers Distributed', value: m.papersDistributed, icon: FileCheck2, color: 'text-violet-600 dark:text-violet-400' },
    { label: 'Papers Scanned', value: m.papersScanned, icon: ScanLine, color: 'text-cyan-600 dark:text-cyan-300' },
    { label: 'Awaiting Verification', value: m.awaitingVerification, icon: Clock, color: 'text-amber-600 dark:text-amber-400' },
    { label: 'Evaluated Successfully', value: m.evaluatedSuccess, icon: CheckCircle2, color: 'text-emerald-600 dark:text-emerald-400' },
    { label: 'Flagged / Failed Scans', value: m.failedScans, icon: AlertTriangle, color: 'text-rose-600 dark:text-rose-400' },
  ];

  return (
    <div className="space-y-6">
      {/* Live Competition Banner */}
      {activeSession && (
        <div className="rounded-2xl bg-gradient-to-r from-blue-600/10 via-violet-600/10 to-cyan-500/10 border border-blue-500/20 dark:border-cyan-400/20 p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-bold uppercase ${
                  activeSession.status === 'running'
                    ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                    : activeSession.status === 'paused'
                      ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                      : 'bg-slate-500/20 text-slate-700 dark:text-slate-300'
                }`}
              >
                {activeSession.status}
              </span>
              <span className="text-xs font-semibold text-blue-600 dark:text-cyan-400">
                Round {activeSession.round} • {activeSession.durationMinutes} min
              </span>
              <span className="text-xs text-slate-500">
                • Reg: {activeSession.registrationOpen ? 'Open' : 'Closed'}
              </span>
            </div>
            <h2 className="mt-1.5 text-lg font-bold text-slate-900 dark:text-white">
              {activeSession.title}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Scheduled: {activeSession.scheduledDate} at {activeSession.scheduledTime}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {activeSession.status === 'scheduled' && (
              <button
                onClick={() => handleControl(activeSession._id, 'start')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" /> Start Session
              </button>
            )}
            {activeSession.status === 'running' && (
              <button
                onClick={() => handleControl(activeSession._id, 'pause')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
              >
                <Pause className="w-3.5 h-3.5" /> Pause
              </button>
            )}
            {activeSession.status === 'paused' && (
              <button
                onClick={() => handleControl(activeSession._id, 'resume')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" /> Resume
              </button>
            )}
            {(activeSession.status === 'running' || activeSession.status === 'paused') && (
              <button
                onClick={() => handleControl(activeSession._id, 'stop')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
              >
                <Square className="w-3.5 h-3.5" /> Stop
              </button>
            )}
            <button
              onClick={() => handleControl(activeSession._id, 'toggle_registration')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
            >
              {activeSession.registrationOpen ? (
                <>
                  <Lock className="w-3.5 h-3.5" /> Close Registration
                </>
              ) : (
                <>
                  <Unlock className="w-3.5 h-3.5" /> Open Registration
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Live Scanning Dashboard */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Live Scanning &amp; Competition Dashboard
          </h3>
          <button
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {liveCards.map((c) => {
            const Icon = c.icon;
            return (
              <div
                key={c.label}
                className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4"
              >
                <Icon className={`w-5 h-5 ${c.color}`} />
                <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">{c.value}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{c.label}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Create Session + Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleCreate}
          className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4"
        >
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Create New Competition Session
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs text-slate-500 mb-1">Session Title</label>
              <input
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Round</label>
              <select
                value={form.round}
                onChange={(e) => setForm({ ...form, round: Number(e.target.value) })}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
              >
                <option value={1}>Round 1 – Easy</option>
                <option value={2}>Round 2 – Medium</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Duration (minutes)</label>
              <input
                type="number"
                min={5}
                max={240}
                value={form.durationMinutes}
                onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Date</label>
              <input
                type="date"
                required
                value={form.scheduledDate}
                onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">Time</label>
              <input
                type="time"
                required
                value={form.scheduledTime}
                onChange={(e) => setForm({ ...form, scheduledTime: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={form.registrationOpen}
              onChange={(e) => setForm({ ...form, registrationOpen: e.target.checked })}
            />
            Open participant registration immediately
          </label>
          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
          >
            <Plus className="w-4 h-4" /> Create Session
          </button>
        </form>

        {/* Real-time Activity Feed */}
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center gap-2 mb-3">
            <Activity className="w-4.5 h-4.5 text-blue-600 dark:text-cyan-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Real-Time Activity Feed
            </h3>
          </div>
          {loading ? (
            <p className="text-xs text-slate-500">Loading feed...</p>
          ) : (live?.activityFeed || []).length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">No competition events yet.</p>
          ) : (
            <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
              {live.activityFeed.map((ev) => (
                <div
                  key={ev._id}
                  className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono-code font-semibold text-blue-600 dark:text-cyan-400">
                      {ev.action}
                    </span>{' '}
                    <span className="text-slate-600 dark:text-slate-300">• {ev.entityId}</span>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0">
                    {new Date(ev.timestamp || ev.createdAt).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
