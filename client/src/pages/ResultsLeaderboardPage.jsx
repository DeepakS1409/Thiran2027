import { useCallback, useEffect, useState } from 'react';
import { Trophy, Search, FileSpreadsheet, FileText, CheckCheck } from 'lucide-react';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';

export default function ResultsLeaderboardPage() {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [roundFilter, setRoundFilter] = useState('all');
  const [search, setSearch] = useState('');

  const fetchLeaderboard = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (roundFilter !== 'all') params.set('round', roundFilter);
      if (search.trim()) params.set('search', search.trim());
      const res = await api.get(`/evaluations/leaderboard?${params.toString()}`);
      setRows(res.leaderboard || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [roundFilter, search, toast]);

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
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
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
    </div>
  );
}
