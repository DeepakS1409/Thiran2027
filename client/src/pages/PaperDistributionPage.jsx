import { useCallback, useEffect, useState } from 'react';
import { ClipboardList, FileSpreadsheet, FileText, Search, Sparkles, QrCode, UserCheck } from 'lucide-react';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import QrScannerModal from '../components/QrScannerModal';

export default function PaperDistributionPage() {
  const toast = useToast();
  const [assignments, setAssignments] = useState([]);
  const [roundFilter, setRoundFilter] = useState('1');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Round 2 existing participant search & QR assignment
  const [r2Query, setR2Query] = useState('');
  const [r2Matches, setR2Matches] = useState([]);
  const [r2Selected, setR2Selected] = useState(null);
  const [r2PaperInput, setR2PaperInput] = useState('');
  const [r2QrOpen, setR2QrOpen] = useState(false);
  const [r2QrError, setR2QrError] = useState('');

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

  const handleSearchR2Participants = async (q) => {
    setR2Query(q);
    if (!q.trim()) {
      setR2Matches([]);
      return;
    }
    try {
      const res = await api.get(`/participants?search=${encodeURIComponent(q.trim())}`);
      setR2Matches(res.participants || []);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleAssignRound2 = async (e) => {
    e.preventDefault();
    if (!r2Selected) return toast.error('Select an existing participant first.');
    if (!r2PaperInput.trim()) return toast.error('Scan a Round 2 QR code or enter paper number / Question ID.');
    setBusy(true);
    try {
      await api.post('/distributions/assign', {
        round: 2,
        participantId: r2Selected._id,
        questionId: r2PaperInput.trim(),
      });
      toast.success(`Assigned Round 2 paper to ${r2Selected.name} (${r2Selected.registerNumber}).`);
      setR2PaperInput('');
      setR2Selected(null);
      setR2Matches([]);
      setR2Query('');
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
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0 w-full sm:w-auto">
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

      {/* Round 2 Participant Search & QR Assignment (Never creates duplicate participants) */}
      {roundFilter === '2' && (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-violet-600 dark:text-cyan-400" />
              Round 2 Existing Participant Search &amp; Paper Assignment
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Search existing participants by Register Number, Own Mobile Number, or Name (partial search supported), then scan their Round 2 paper QR.
            </p>
          </div>

          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={r2Query}
              onChange={(e) => handleSearchR2Participants(e.target.value)}
              placeholder="Search Register No, Mobile No, or Name..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>

          {r2Matches.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-52 overflow-y-auto">
              {r2Matches.map((p) => (
                <button
                  key={p._id}
                  type="button"
                  onClick={() => setR2Selected(p)}
                  className={`p-3 rounded-xl border text-left text-xs transition-all ${
                    r2Selected?._id === p._id
                      ? 'border-violet-500 bg-violet-600/10'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono-code font-bold text-blue-600 dark:text-cyan-400">{p.registerNumber}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${p.qualifiedForRound2 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300' : 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'}`}>
                      {p.qualifiedForRound2 ? 'R2 Qualified' : 'Not Qualified'}
                    </span>
                  </div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">{p.name}</div>
                  <div className="text-[11px] text-slate-500">{p.college} • {p.department}</div>
                  <div className="text-[11px] font-mono-code text-slate-500 mt-0.5">{p.mobileNumber || p.phone || 'No mobile'}</div>
                </button>
              ))}
            </div>
          )}

          {r2Selected && (
            <form onSubmit={handleAssignRound2} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="text-xs">
                Selected: <strong>{r2Selected.name}</strong> (<span className="font-mono-code">{r2Selected.registerNumber}</span>) • {r2Selected.college} • {r2Selected.department} • Mobile: <span className="font-mono-code">{r2Selected.mobileNumber || r2Selected.phone || '—'}</span>
              </div>
              <div className="flex flex-wrap gap-2 items-center">
                <input
                  required
                  value={r2PaperInput}
                  onChange={(e) => setR2PaperInput(e.target.value.toUpperCase())}
                  placeholder="Round 2 Question ID (e.g. THIRAN-R2-001) or Paper #"
                  className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[220px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono-code"
                />
                <button
                  type="button"
                  onClick={() => {
                    setR2QrError('');
                    setR2QrOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
                >
                  <QrCode className="w-4 h-4" /> Scan Round 2 QR
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Assign Round 2 Paper
                </button>
              </div>
            </form>
          )}
        </div>
      )}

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
                  <th className="px-4 py-3 font-medium">Assigned By / At</th>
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
                    <td className="px-4 py-3 text-[11px] text-slate-500">
                      {a.assignedBy || 'System'} • {a.assignedAt ? new Date(a.assignedAt).toLocaleString() : '—'}
                    </td>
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

      <QrScannerModal
        open={r2QrOpen}
        onClose={() => {
          setR2QrOpen(false);
          setR2QrError('');
        }}
        errorMessage={r2QrError}
        onDetected={(qId) => {
          if (!qId) {
            setR2QrError('Invalid THIRAN QR code.');
            return;
          }
          if (!/^THIRAN-R2-\d{3}$/.test(qId)) {
            setR2QrError(`Wrong round: ${qId} is not a Round 2 question paper.`);
            return;
          }
          setR2PaperInput(qId);
          setR2QrOpen(false);
          toast.success(`Scanned Round 2 paper ${qId}`);
        }}
      />
    </div>
  );
}
