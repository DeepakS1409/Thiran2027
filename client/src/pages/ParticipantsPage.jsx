import { useCallback, useEffect, useState } from 'react';
import {
  UserPlus,
  Search,
  Trash2,
  Users,
  X,
  Upload,
  FileSpreadsheet,
  Award,
  QrCode,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';
import ConfirmDialog from '../components/ConfirmDialog';
import QrScannerModal from '../components/QrScannerModal';

export default function ParticipantsPage({ onOpenQrScanner }) {
  const toast = useToast();
  const [participants, setParticipants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roundFilter, setRoundFilter] = useState('all');
  const [collegeFilter, setCollegeFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('all');
  const [evalStatusFilter, setEvalStatusFilter] = useState('all');
  const [qualFilter, setQualFilter] = useState('all');
  const [minScore, setMinScore] = useState('');
  const [maxScore, setMaxScore] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [topN, setTopN] = useState('');
  const [round2Preview, setRound2Preview] = useState(null);
  const [round2Summary, setRound2Summary] = useState(null);

  const [form, setForm] = useState({
    name: '',
    registerNumber: '',
    college: 'Sri Eshwar College of Engineering',
    department: 'CSE',
    roundAssigned: 1,
    qualifiedForRound2: false,
    email: '',
    phone: '',
    mobileNumber: '',
    round1PaperNumber: '',
  });
  const [regQrOpen, setRegQrOpen] = useState(false);
  const [regQrError, setRegQrError] = useState('');

  const loadParticipants = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (roundFilter !== 'all') params.set('round', roundFilter);
      if (collegeFilter !== 'all') params.set('college', collegeFilter);
      if (deptFilter !== 'all') params.set('department', deptFilter);
      if (evalStatusFilter !== 'all') params.set('evalStatus', evalStatusFilter);
      if (qualFilter !== 'all') params.set('qualified', qualFilter);
      if (minScore !== '') params.set('minScore', minScore);
      if (maxScore !== '') params.set('maxScore', maxScore);
      if (search.trim()) params.set('search', search.trim());
      const res = await api.get(`/participants/advanced-search?${params.toString()}`);
      setParticipants(res.participants || []);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [roundFilter, collegeFilter, deptFilter, evalStatusFilter, qualFilter, minScore, maxScore, search, toast]);

  useEffect(() => {
    loadParticipants();
  }, [loadParticipants]);

  const colleges = Array.from(new Set(participants.map((p) => p.college).filter(Boolean)));
  const departments = Array.from(new Set(participants.map((p) => p.department).filter(Boolean)));

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!/^[6-9]\d{9}$/.test(String(form.mobileNumber || '').trim())) {
      toast.error('Please enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (!String(form.round1PaperNumber || '').trim()) {
      toast.error('Round 1 Question Paper Number is required.');
      return;
    }
    try {
      const res = await api.post('/participants', form);
      toast.success(
        `Registered ${form.name} (${form.registerNumber})${res.assignment ? ` • Paper: ${res.assignment.questionId}` : ''}`
      );
      setModalOpen(false);
      setForm({
        name: '',
        registerNumber: '',
        college: 'Sri Eshwar College of Engineering',
        department: 'CSE',
        roundAssigned: 1,
        qualifiedForRound2: false,
        email: '',
        phone: '',
        mobileNumber: '',
        round1PaperNumber: '',
      });
      loadParticipants();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleBulkImport = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf);
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws);
      const mapped = rows
        .map((r) => ({
          name: r.Name || r.name || r['Participant Name'],
          registerNumber: r['Register No'] || r['Register Number'] || r.registerNumber || r.RegNo,
          college: r.College || r.college || 'Sri Eshwar College of Engineering',
          department: r.Department || r.Dept || r.department || 'General',
          roundAssigned: Number(r.Round || r.roundAssigned) === 2 ? 2 : 1,
          email: r.Email || r.email || '',
          phone: r.Phone || r.phone || r['Mobile Number'] || r.Mobile || r.mobileNumber || '',
          mobileNumber: r['Mobile Number'] || r.Mobile || r.mobileNumber || r.Phone || r.phone || '',
        }))
        .filter((p) => p.name && p.registerNumber);

      if (mapped.length === 0) {
        toast.warning('No valid rows found. Include Name and Register Number columns.');
        return;
      }

      const res = await api.post('/participants/bulk', { participants: mapped });
      toast.success(`Imported ${res.importedCount} participants (${res.skippedCount} skipped/duplicate).`);
      loadParticipants();
    } catch (err) {
      toast.error('Import failed: ' + err.message);
    } finally {
      e.target.value = '';
    }
  };

  const handleExportExcel = () => {
    if (participants.length === 0) return toast.warning('No participants to export.');
    const ws = XLSX.utils.json_to_sheet(
      participants.map((p) => ({
        'Register Number': p.registerNumber,
        Name: p.name,
        College: p.college,
        Department: p.department,
        Round: p.roundAssigned,
        'Round 2 Qualified': p.qualifiedForRound2 ? 'Yes' : 'No',
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Participants');
    XLSX.writeFile(wb, 'THIRAN_2027_Participants.xlsx');
    toast.success('Exported participants Excel list.');
  };

  const handleToggleEligibility = async (p) => {
    const nextEligible = p.isEligible === false;
    try {
      await api.put(`/participants/${p._id}/eligibility`, { isEligible: nextEligible });
      toast.success(`${p.name} marked ${nextEligible ? 'Eligible' : 'Not Eligible'}.`);
      loadParticipants();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleToggleQualify = async (p) => {
    try {
      await api.put(`/participants/${p._id}/qualify`, {
        qualifiedForRound2: !p.qualifiedForRound2,
      });
      toast.success(
        `${p.name} ${!p.qualifiedForRound2 ? 'qualified for' : 'removed from'} Round 2.`
      );
      loadParticipants();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleQualifyTopN = async () => {
    const target = Number(topN);
    if (!Number.isInteger(target) || target < 1) {
      toast.error('Enter a valid Round 2 selection target count (minimum 1).');
      return;
    }
    try {
      const res = await api.post('/participants/bulk-qualify-top', { topN: target, preview: true });
      setRound2Preview(res);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleConfirmRound2 = async () => {
    if (!round2Preview) return;
    try {
      const res = await api.post('/participants/bulk-qualify-top', {
        topN: round2Preview.targetCount,
        preview: false,
      });
      setRound2Summary(res);
      setRound2Preview(null);
      toast.success(res.message);
      loadParticipants();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/participants/${deleteTarget._id}`);
      toast.success(`Removed ${deleteTarget.name}`);
      setDeleteTarget(null);
      loadParticipants();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0 w-full sm:w-auto">
          <div className="relative flex-1 min-w-0 w-full sm:max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, reg no, college, Q-ID, sub ID..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>

          <select
            value={roundFilter}
            onChange={(e) => setRoundFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
          >
            <option value="all">All Rounds</option>
            <option value="1">Round 1</option>
            <option value="2">Round 2</option>
          </select>

          <select
            value={collegeFilter}
            onChange={(e) => setCollegeFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs max-w-[160px]"
          >
            <option value="all">All Colleges</option>
            {colleges.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
          >
            <option value="all">All Depts</option>
            {departments.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>

          <select
            value={evalStatusFilter}
            onChange={(e) => setEvalStatusFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
          >
            <option value="all">All Eval Status</option>
            <option value="evaluated">Evaluated</option>
            <option value="pending_verification">Pending Verification</option>
            <option value="not_submitted">Not Submitted</option>
          </select>

          <select
            value={qualFilter}
            onChange={(e) => setQualFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
          >
            <option value="all">All Qualification</option>
            <option value="qualified">Round 2 Qualified</option>
            <option value="not_qualified">Not Qualified</option>
          </select>

          <input
            type="number"
            min={0}
            max={81}
            placeholder="Min Score"
            value={minScore}
            onChange={(e) => setMinScore(e.target.value)}
            className="w-20 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
          />
          <input
            type="number"
            min={0}
            max={81}
            placeholder="Max Score"
            value={maxScore}
            onChange={(e) => setMaxScore(e.target.value)}
            className="w-20 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenQrScanner?.()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
          >
            <QrCode className="w-3.5 h-3.5" /> Scan QR
          </button>
          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700">
            <Upload className="w-3.5 h-3.5" /> Import CSV/Excel
            <input type="file" accept=".csv,.xlsx,.xls" onChange={handleBulkImport} className="hidden" />
          </label>
          <button
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel
          </button>
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
          >
            <UserPlus className="w-3.5 h-3.5" /> Register
          </button>
        </div>
      </div>

      {/* Round 2 Qualification Control Bar */}
      <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <Award className="w-4 h-4 text-violet-600 dark:text-violet-400" />
            <span>
              <strong>Round 2 Selection (Eligible Only + Cutoff Tie Inclusion):</strong> Enter target count; all eligible participants tied at the cutoff score are included.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              placeholder="Target (e.g. 75)"
              value={topN}
              onChange={(e) => setTopN(e.target.value)}
              className="w-32 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            />
            <button
              onClick={handleQualifyTopN}
              className="px-3.5 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
            >
              Preview &amp; Select Round 2
            </button>
          </div>
        </div>
        {round2Summary && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900">
              Target: <strong>{round2Summary.targetCount}</strong>
            </div>
            <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300">
              Actual Selected: <strong>{round2Summary.actualSelectedCount}</strong>
            </div>
            <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300">
              Cutoff Tie Count: <strong>{round2Summary.tieCount}</strong>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900">
              Cutoff Score: <strong>{round2Summary.cutoffScore ?? '—'}</strong>
            </div>
          </div>
        )}
      </div>

      {loading ? (
        <div className="p-10 text-center text-sm text-slate-500">Loading participants...</div>
      ) : participants.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-12 text-center">
          <Users className="w-10 h-10 mx-auto text-slate-400 mb-3" />
          <p className="text-base font-semibold text-slate-900 dark:text-white">No participants registered yet</p>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Register manually, import CSV/Excel, or scan answer sheets to auto-register.
          </p>
        </div>
      ) : (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Register No.</th>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">College</th>
                  <th className="px-4 py-3 font-medium">Department</th>
                  <th className="px-4 py-3 font-medium">Mobile No.</th>
                  <th className="px-4 py-3 font-medium">Round</th>
                  <th className="px-4 py-3 font-medium">Question / Score</th>
                  <th className="px-4 py-3 font-medium text-center">Eligibility</th>
                  <th className="px-4 py-3 font-medium text-center">Round 2 Qualified</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {participants.map((p) => (
                  <tr key={p._id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="px-4 py-3 font-mono-code font-semibold text-blue-600 dark:text-cyan-400">
                      {p.registerNumber}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900 dark:text-white">{p.name}</td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">{p.college}</td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">{p.department}</td>
                    <td className="px-4 py-3 text-xs font-mono-code text-slate-600 dark:text-slate-300">
                      {p.mobileNumber || p.phone || '—'}
                    </td>
                    <td className="px-4 py-3 text-xs">Round {p.roundAssigned}</td>
                    <td className="px-4 py-3 text-xs font-mono-code">
                      {p.questionId || '—'}{' '}
                      {p.latestScore !== null && p.latestScore !== undefined && (
                        <span className="ml-1 font-sans font-bold text-emerald-600 dark:text-emerald-400">
                          ({p.latestScore}/81)
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <button
                        onClick={() => handleToggleEligibility(p)}
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          p.isEligible !== false
                            ? 'bg-blue-100 dark:bg-blue-950/50 text-blue-700 dark:text-cyan-300'
                            : 'bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {p.isEligible !== false ? 'Eligible' : 'Not Eligible'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <div className="flex flex-col items-center gap-0.5">
                        <button
                          onClick={() => handleToggleQualify(p)}
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                            p.qualifiedForRound2
                              ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                          }`}
                        >
                          {p.qualifiedForRound2 ? 'Qualified' : 'Not Qualified'}
                        </button>
                        {p.qualifiedForRound2 && p.round2SelectionReason && (
                          <span className="text-[10px] text-slate-400">{p.round2SelectionReason}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => setDeleteTarget(p)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Register Participant</h3>
              <button onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <input
                required
                placeholder="Participant Name *"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              />
              <input
                required
                placeholder="Register Number * (e.g. 23CS015)"
                value={form.registerNumber}
                onChange={(e) => setForm({ ...form, registerNumber: e.target.value.toUpperCase() })}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-mono-code"
              />
              <input
                required
                placeholder="College Name *"
                value={form.college}
                onChange={(e) => setForm({ ...form, college: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  required
                  placeholder="Department *"
                  value={form.department}
                  onChange={(e) => setForm({ ...form, department: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                />
                <select
                  value={form.roundAssigned}
                  onChange={(e) => setForm({ ...form, roundAssigned: Number(e.target.value) })}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                >
                  <option value={1}>Round 1 (Easy)</option>
                  <option value={2}>Round 2 (Medium)</option>
                </select>
              </div>
              <input
                required
                type="tel"
                inputMode="numeric"
                maxLength={10}
                placeholder="Participant's Own Mobile Number * (10-digit Indian)"
                value={form.mobileNumber}
                onChange={(e) => setForm({ ...form, mobileNumber: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-mono-code"
              />
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Round 1 Question Paper Number / ID *
                </label>
                <div className="flex gap-2">
                  <input
                    required
                    placeholder="Paper # (e.g. 1, 2, 200) or THIRAN-R1-001"
                    value={form.round1PaperNumber}
                    onChange={(e) => setForm({ ...form, round1PaperNumber: e.target.value.toUpperCase() })}
                    className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-mono-code"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setRegQrError('');
                      setRegQrOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold shrink-0"
                  >
                    <QrCode className="w-4 h-4" /> Scan QR
                  </button>
                </div>
              </div>
              <button
                type="submit"
                className="w-full mt-2 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold"
              >
                Save Participant
              </button>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove Participant"
        message={`Remove ${deleteTarget?.name} (${deleteTarget?.registerNumber})?`}
        confirmLabel="Remove"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(round2Preview)}
        title="Confirm Round 2 Selection"
        message={
          round2Preview
            ? `Target: ${round2Preview.targetCount} | Actual Selected: ${round2Preview.actualSelectedCount} | Cutoff Score: ${round2Preview.cutoffScore ?? 'N/A'} | Tied at Cutoff: ${round2Preview.tieCount} | Non-Eligible Excluded: ${round2Preview.ineligibleExcludedCount}. Proceed to update Round 2 qualification?`
            : ''
        }
        confirmLabel="Confirm Round 2 Selection"
        variant="primary"
        onConfirm={handleConfirmRound2}
        onCancel={() => setRound2Preview(null)}
      />

      <QrScannerModal
        open={regQrOpen}
        onClose={() => {
          setRegQrOpen(false);
          setRegQrError('');
        }}
        errorMessage={regQrError}
        onDetected={(qId) => {
          if (!qId) {
            setRegQrError('Invalid THIRAN QR code.');
            return;
          }
          if (!/^THIRAN-R1-\d{3}$/.test(qId)) {
            setRegQrError(`Wrong round: ${qId} is not a Round 1 question paper.`);
            return;
          }
          setForm((prev) => ({ ...prev, round1PaperNumber: qId }));
          setRegQrOpen(false);
          toast.success(`Selected Round 1 paper ${qId}`);
        }}
      />
    </div>
  );
}
