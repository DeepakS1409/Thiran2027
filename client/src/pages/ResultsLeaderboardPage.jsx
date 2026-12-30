import { useCallback, useEffect, useState } from 'react';
import { Trophy, Search, FileSpreadsheet, FileText, CheckCheck, AlertTriangle } from 'lucide-react';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import ConfirmDialog from '../components/ConfirmDialog';

export default function ResultsLeaderboardPage() {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [roundFilter, setRoundFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [winnerTarget, setWinnerTarget] = useState('');
  const [winnerPreview, setWinnerPreview] = useState(null);
  const [winnerState, setWinnerState] = useState(null);

  const fetchLeaderboard = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (roundFilter !== 'all') params.set('round', roundFilter);
      if (search.trim()) params.set('search', search.trim());
      const [res, r3Res] = await Promise.all([
        api.get(`/evaluations/leaderboard?${params.toString()}`),
        api.get('/evaluations/round3-ties').catch(() => null),
      ]);
      setRows(res.leaderboard || []);
      if (r3Res) {
        setWinnerState(r3Res);
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [roundFilter, search, toast]);

  const handlePreviewWinnerSelection = async () => {
    const target = Number(winnerTarget);
    if (!Number.isInteger(target) || target < 1) {
      toast.error('Enter a valid winner target count (e.g. 3, 5, 10).');
      return;
    }
    try {
      const res = await api.post('/evaluations/winner-selection', {
        winnerTarget: target,
        preview: true,
      });
      setWinnerPreview(res);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleConfirmWinnerSelection = async () => {
    if (!winnerPreview) return;
    try {
      const res = await api.post('/evaluations/winner-selection', {
        winnerTarget: winnerPreview.winnerTarget,
        preview: false,
      });
      setWinnerState(res);
      setWinnerPreview(null);
      toast.success(res.message);
      fetchLeaderboard();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleResolveRound3 = async (participantId, payload) => {
    try {
      const res = await api.put(`/evaluations/round3-ties/${participantId}/resolve`, payload);
      setWinnerState(res);
      if (res.requiresManualDecision) {
        toast.warning(res.message);
      } else {
        toast.success(res.message);
      }
      fetchLeaderboard();
    } catch (err) {
      toast.error(err.message);
    }
  };

  useEffect(() => {
    fetchLeaderboard();
    const timer = setInterval(fetchLeaderboard, 15000);
    return () => clearInterval(timer);
  }, [fetchLeaderboard]);

  const handleTieBreak = async (id, val) => {
    try {
      await api.put(`/evaluations/${id}/tie-break`, { tieBreakRank: val });
      toast.success('Tie-break rank updated.');
      fetchLeaderboard();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleApprove = async (row) => {
    try {
      await api.put(`/evaluations/${row._id}/approve`, { approved: !row.approvedForPublish });
      toast.success(
        `${row.registerNumber} ${!row.approvedForPublish ? 'approved for publishing' : 'marked pending'}.`
      );
      fetchLeaderboard();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleApproveAll = async () => {
    try {
      const res = await api.post('/evaluations/approve-all', {
        round: roundFilter === 'all' ? undefined : Number(roundFilter),
      });
      toast.success(res.message);
      fetchLeaderboard();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const exportExcel = () => {
    if (rows.length === 0) return toast.warning('No results to export.');
    const sheetData = rows.map((r) => ({
      Rank: r.rank,
      'Register No': r.registerNumber,
      'Participant Name': r.participantName,
      College: r.college,
      Department: r.department,
      Round: `Round ${r.round}`,
      'Question ID': r.questionId,
      Score: r.score,
      'Max Score': r.maxScore,
      Correct: r.correctCells,
      Incorrect: r.incorrectCells,
      Missing: r.missingCells,
      'Completion Time (s)': r.timeReliablyCaptured && r.completionTimeSeconds != null ? r.completionTimeSeconds : 'N/A',
    }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sheetData);
    XLSX.utils.book_append_sheet(wb, ws, 'Leaderboard');
    XLSX.writeFile(wb, `THIRAN_2027_Sudoku_Results_${roundFilter === 'all' ? 'All' : 'R' + roundFilter}.xlsx`);
    toast.success('Exported Excel leaderboard.');
  };

  const exportPDF = () => {
    if (rows.length === 0) return toast.warning('No results to export.');
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setFontSize(16);
    doc.text('THIRAN 2027 – Sudoku Competition Official Results', 14, 15);
    doc.setFontSize(10);
    doc.text('Sri Eshwar College of Engineering (SECE)', 14, 21);

    autoTable(doc, {
      startY: 26,
      head: [['Rank', 'Reg No', 'Name', 'College', 'Round', 'Q-ID', 'Score', 'Correct', 'Incorrect', 'Time (s)']],
      body: rows.map((r) => [
        r.rank,
        r.registerNumber,
        r.participantName,
        r.college || '-',
        `R${r.round}`,
        r.questionId,
        `${r.score}/${r.maxScore}`,
        r.correctCells,
        r.incorrectCells,
        r.timeReliablyCaptured && r.completionTimeSeconds != null ? r.completionTimeSeconds : '-',
      ]),
    });

    doc.save(`THIRAN_2027_Sudoku_Results_${roundFilter === 'all' ? 'All' : 'R' + roundFilter}.pdf`);
    toast.success('Exported PDF results report.');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0 w-full sm:w-auto">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, reg no, college..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>

          <select
            value={roundFilter}
            onChange={(e) => setRoundFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
          >
            <option value="all">All Rounds</option>
            <option value="1">Round 1 – Easy</option>
            <option value="2">Round 2 – Medium</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleApproveAll}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
          >
            <CheckCheck className="w-4 h-4" /> Approve All
          </button>
          <button
            onClick={exportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
          >
            <FileSpreadsheet className="w-4 h-4" /> Export Excel
          </button>
          <button
            onClick={exportPDF}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
          >
            <FileText className="w-4 h-4" /> Export PDF
          </button>
        </div>
      </div>

      {loading ? (
        <div className="p-10 text-center text-sm text-slate-500">Loading leaderboard...</div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-12 text-center">
          <Trophy className="w-10 h-10 mx-auto text-slate-400 mb-3" />
          <p className="text-base font-semibold text-slate-900 dark:text-white">No evaluated results yet</p>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Scan and evaluate participant answer sheets to populate the official leaderboard.
          </p>
        </div>
      ) : (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Rank</th>
                  <th className="px-4 py-3 font-medium">Participant</th>
                  <th className="px-4 py-3 font-medium">Register No.</th>
                  <th className="px-4 py-3 font-medium">College</th>
                  <th className="px-4 py-3 font-medium">Round</th>
                  <th className="px-4 py-3 font-medium">Score</th>
                  <th className="px-4 py-3 font-medium">Correct</th>
                  <th className="px-4 py-3 font-medium">Incorrect</th>
                  <th className="px-4 py-3 font-medium">Time</th>
                  <th className="px-4 py-3 font-medium">Tie-Break</th>
                  <th className="px-4 py-3 font-medium text-center">Approval</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {rows.map((r) => (
                  <tr key={r._id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-3 font-bold">
                      <span
                        className={`inline-flex items-center justify-center w-7 h-7 rounded-full text-xs ${
                          r.rank === 1
                            ? 'bg-amber-400/20 text-amber-600 dark:text-amber-300'
                            : r.rank === 2
                              ? 'bg-slate-300/30 text-slate-700 dark:text-slate-200'
                              : r.rank === 3
                                ? 'bg-orange-400/20 text-orange-600 dark:text-orange-300'
                                : 'text-slate-500'
                        }`}
                      >
                        #{r.rank}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">{r.participantName}</td>
                    <td className="px-4 py-3 font-mono-code text-xs text-blue-600 dark:text-cyan-400">
                      {r.registerNumber}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">{r.college}</td>
                    <td className="px-4 py-3 text-xs">Round {r.round}</td>
                    <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">
                      {r.score} <span className="text-xs font-normal text-slate-400">/ {r.maxScore}</span>
                    </td>
                    <td className="px-4 py-3 text-emerald-600 dark:text-emerald-400 font-medium">{r.correctCells}</td>
                    <td className="px-4 py-3 text-rose-600 dark:text-rose-400 font-medium">{r.incorrectCells}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {r.timeReliablyCaptured && r.completionTimeSeconds != null
                        ? `${r.completionTimeSeconds}s`
                        : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <input
                        type="number"
                        min={1}
                        defaultValue={r.tieBreakRank ?? ''}
                        placeholder="Auto"
                        onBlur={(e) => {
                          const val = e.target.value;
                          if (String(r.tieBreakRank ?? '') !== val) {
                            handleTieBreak(r._id, val);
                          }
                        }}
                        className="w-16 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                        title="Manual tie-break priority (lower wins)"
                      />
                    </td>
                    <td className="px-4 py-3 text-center">
                      <button
                        onClick={() => handleApprove(r)}
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          r.approvedForPublish
                            ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {r.approvedForPublish ? 'Approved' : 'Pending'}
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Winner Selection & Round 3 Tie Resolution */}
      <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Trophy className="w-5 h-5 text-amber-500" />
              Winner Selection &amp; Round 3 Tie Resolution
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enter the required winner count (e.g. 3, 5, 10). Only participants tied for winner positions qualify for Round 3.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              placeholder="Winner Target (e.g. 3)"
              value={winnerTarget}
              onChange={(e) => setWinnerTarget(e.target.value)}
              className="w-40 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            />
            <button
              type="button"
              onClick={handlePreviewWinnerSelection}
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
            >
              Preview &amp; Select Winners
            </button>
          </div>
        </div>

        {winnerState && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Winner Target</div>
                <div className="text-lg font-bold mt-0.5">{winnerState.winnerTarget}</div>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50">
                <div className="text-emerald-700 dark:text-emerald-300">Final Confirmed Winners</div>
                <div className="text-lg font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                  {winnerState.confirmedWinnersCount}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50">
                <div className="text-amber-700 dark:text-amber-300">Round 3 Tie Count</div>
                <div className="text-lg font-bold text-amber-700 dark:text-amber-300 mt-0.5">
                  {winnerState.round3Count}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Status</div>
                <div className="text-xs font-bold mt-1">
                  {winnerState.requiresManualDecision
                    ? 'Manual Decision Needed'
                    : winnerState.round3Count > 0
                      ? 'Round 3 In Progress'
                      : 'Resolved'}
                </div>
              </div>
            </div>

            {winnerState.confirmedWinners?.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Confirmed Winners ({winnerState.confirmedWinners.length})
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Rank</th>
                        <th className="py-2 pr-3">Reg No.</th>
                        <th className="py-2 pr-3">Name</th>
                        <th className="py-2 pr-3">R2 Score</th>
                        <th className="py-2">Selection Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                      {winnerState.confirmedWinners.map((w) => (
                        <tr key={w.registerNumber}>
                          <td className="py-2 pr-3 font-bold text-amber-600 dark:text-amber-400">#{w.finalWinnerRank}</td>
                          <td className="py-2 pr-3 font-mono-code font-semibold">{w.registerNumber}</td>
                          <td className="py-2 pr-3 font-medium">{w.participantName}</td>
                          <td className="py-2 pr-3 font-bold">{w.score}/81</td>
                          <td className="py-2 text-slate-500">{w.winnerSelectionReason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {winnerState.round3Participants?.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    Round 3 Tie-Resolution Participants ({winnerState.round3Participants.length})
                  </h4>
                  {winnerState.requiresManualDecision && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-[11px] font-semibold">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Round 3 still tied — Manual Admin Decision required
                    </span>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Reg No.</th>
                        <th className="py-2 pr-3">Name</th>
                        <th className="py-2 pr-3">R2 Score</th>
                        <th className="py-2 pr-3">Tie Reason</th>
                        <th className="py-2 pr-3">Round 3 Score</th>
                        <th className="py-2">Manual Decision Rank</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                      {winnerState.round3Participants.map((r3) => (
                        <tr key={r3.registerNumber}>
                          <td className="py-2 pr-3 font-mono-code font-semibold">{r3.registerNumber}</td>
                          <td className="py-2 pr-3 font-medium">{r3.participantName}</td>
                          <td className="py-2 pr-3 font-bold">{r3.score}/81</td>
                          <td className="py-2 pr-3 text-slate-500">{r3.round3TieReason}</td>
                          <td className="py-2 pr-3">
                            <input
                              type="number"
                              min={0}
                              max={81}
                              defaultValue={r3.participant?.round3Score ?? ''}
                              placeholder="R3 Score"
                              onBlur={(e) => {
                                const v = e.target.value;
                                if (r3.participant?._id && String(r3.participant?.round3Score ?? '') !== v) {
                                  handleResolveRound3(r3.participant._id, { round3Score: v });
                                }
                              }}
                              className="w-20 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                            />
                          </td>
                          <td className="py-2">
                            <input
                              type="number"
                              min={1}
                              defaultValue={r3.participant?.manualWinnerRank ?? ''}
                              placeholder="Manual Rank"
                              onBlur={(e) => {
                                const v = e.target.value;
                                if (r3.participant?._id && String(r3.participant?.manualWinnerRank ?? '') !== v) {
                                  handleResolveRound3(r3.participant._id, { manualWinnerRank: v });
                                }
                              }}
                              className="w-24 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(winnerPreview)}
        title="Confirm Winner Selection"
        message={
          winnerPreview
            ? `Winner Target: ${winnerPreview.winnerTarget} | Confirmed Winners: ${winnerPreview.confirmedWinnersCount} | Tied for Round 3: ${winnerPreview.round3Count} | Non-Eligible Excluded: ${winnerPreview.ineligibleExcludedCount}. Proceed?`
            : ''
        }
        confirmLabel="Confirm Winner Selection"
        variant="primary"
        onConfirm={handleConfirmWinnerSelection}
        onCancel={() => setWinnerPreview(null)}
      />
    </div>
  );
}
