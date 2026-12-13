import { useCallback, useEffect, useState } from 'react';
import { ClipboardList, FileSpreadsheet, FileText, Search, Sparkles } from 'lucide-react';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';

export default function PaperDistributionPage() {
  const toast = useToast();
  const [assignments, setAssignments] = useState([]);
  const [roundFilter, setRoundFilter] = useState('1');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadAssignments = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ round: roundFilter });
      if (search.trim()) params.set('search', search.trim());
      const res = await api.get(`/distributions?${params.toString()}`);
      setAssignments(res.assignments || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [roundFilter, search, toast]);

  useEffect(() => {
    loadAssignments();
  }, [loadAssignments]);

  const handleAutoAssign = async () => {
    setBusy(true);
    try {
      const res = await api.post('/distributions/assign', { round: Number(roundFilter) });
      toast.success(res.message || `Assigned ${res.assignedCount} papers.`);
      loadAssignments();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleFlag = async (item, field) => {
    try {
      await api.put(`/distributions/${item._id}`, { [field]: !item[field] });
      loadAssignments();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const exportAttendancePDF = () => {
    if (assignments.length === 0) return toast.warning('No assignments to print.');
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFontSize(15);
    doc.text(`THIRAN 2027 – Round ${roundFilter} Attendance & Paper Sheet`, 14, 15);
    doc.setFontSize(9.5);
    doc.text('Sri Eshwar College of Engineering (SECE)', 14, 21);

    autoTable(doc, {
      startY: 26,
      head: [['S.No', 'Reg No', 'Participant Name', 'Dept', 'Question ID', 'Present', 'Signature']],
      body: assignments.map((a, idx) => [
        idx + 1,
        a.registerNumber,
        a.participantName,
        a.department,
        a.questionId,
        a.present ? 'Yes' : 'No',
        '',
      ]),
    });

    doc.save(`THIRAN_2027_Round_${roundFilter}_Attendance_Sheet.pdf`);
    toast.success('Downloaded printable attendance sheet PDF.');
  };

  const exportDistributionExcel = () => {
    if (assignments.length === 0) return toast.warning('No assignments to export.');
    const ws = XLSX.utils.json_to_sheet(
      assignments.map((a) => ({
        'Register No': a.registerNumber,
        Name: a.participantName,
        College: a.college,
        Department: a.department,
        Round: a.round,
        'Question ID': a.questionId,
        Printed: a.printed ? 'Yes' : 'No',
        Distributed: a.distributed ? 'Yes' : 'No',
        Present: a.present ? 'Yes' : 'No',
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `Round ${roundFilter}`);
    XLSX.writeFile(wb, `THIRAN_2027_Round_${roundFilter}_Paper_Distribution.xlsx`);
    toast.success('Exported paper distribution Excel report.');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
          <select
            value={roundFilter}
            onChange={(e) => setRoundFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-medium"
          >
            <option value="1">Round 1 – Easy</option>
            <option value="2">Round 2 – Medium (Qualified Only)</option>
          </select>

          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search reg no, name, Q-ID..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            disabled={busy}
            onClick={handleAutoAssign}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" /> Auto-Assign Eligible
          </button>
          <button
            onClick={exportAttendancePDF}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
          >
            <FileText className="w-3.5 h-3.5" /> Attendance PDF
          </button>
          <button
            onClick={exportDistributionExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Distribution Excel
          </button>
        </div>
      </div>

      {loading ? (
        <div className="p-10 text-center text-sm text-slate-500">Loading paper assignments...</div>
      ) : assignments.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-12 text-center">
          <ClipboardList className="w-10 h-10 mx-auto text-slate-400 mb-3" />
          <p className="text-base font-semibold text-slate-900 dark:text-white">
            No Round {roundFilter} paper assignments yet
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Click <strong>Auto-Assign Eligible</strong> to assign unique Question IDs without duplicates.
          </p>
        </div>
      ) : (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Register No.</th>
                  <th className="px-4 py-3 font-medium">Participant</th>
                  <th className="px-4 py-3 font-medium">Dept</th>
                  <th className="px-4 py-3 font-medium">Question ID</th>
                  <th className="px-4 py-3 font-medium text-center">Printed</th>
                  <th className="px-4 py-3 font-medium text-center">Distributed</th>
                  <th className="px-4 py-3 font-medium text-center">Present</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {assignments.map((a) => (
                  <tr key={a._id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-3 font-mono-code font-semibold text-blue-600 dark:text-cyan-400">
                      {a.registerNumber}
                    </td>
                    <td className="px-4 py-3 font-medium">{a.participantName}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{a.department}</td>
                    <td className="px-4 py-3 font-mono-code text-xs">{a.questionId}</td>
                    <td className="px-4 py-3 text-center">
                      <input
                        type="checkbox"
                        checked={Boolean(a.printed)}
                        onChange={() => toggleFlag(a, 'printed')}
                      />
                    </td>
                    <td className="px-4 py-3 text-center">
                      <input
                        type="checkbox"
                        checked={Boolean(a.distributed)}
                        onChange={() => toggleFlag(a, 'distributed')}
                      />
                    </td>
                    <td className="px-4 py-3 text-center">
                      <input
                        type="checkbox"
                        checked={Boolean(a.present)}
                        onChange={() => toggleFlag(a, 'present')}
                      />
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
