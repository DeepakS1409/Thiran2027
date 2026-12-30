import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Grid3X3,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  Sparkles,
  Trophy,
  Users,
  AlertTriangle,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import { api } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import SudokuGrid from '../components/SudokuGrid';
import QrScannerModal from '../components/QrScannerModal';

export default function Round3Page({ onOpenRound3Scanner }) {
  const { admin } = useAuth();
  const isSuperAdmin = admin?.role === 'SUPER_ADMIN';
  const toast = useToast();

  const [tab, setTab] = useState('participants'); // 'participants' | 'questions' | 'assign' | 'results'
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Question generation
  const [targetInput, setTargetInput] = useState(10);
  const [genCount, setGenCount] = useState(10);
  const [generating, setGenerating] = useState(false);
  const [previewQuestion, setPreviewQuestion] = useState(null);
  const [previewSolution, setPreviewSolution] = useState(null);

  // Assignment & QR
  const [selectedParticipantId, setSelectedParticipantId] = useState('');
  const [selectedQuestionId, setSelectedQuestionId] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [qrMode, setQrMode] = useState(''); // 'assign' | 'scan-sheet' | ''
  const [qrError, setQrError] = useState('');

  const loadOverview = useCallback(async () => {
    try {
      const res = await api.get('/round3/overview');
      setOverview(res);
      setTargetInput(res.stats?.round3Target ?? 10);
      setGenCount(Math.max(1, (res.stats?.round3Target ?? 10) - (res.stats?.generatedQuestionsCount ?? 0) || 10));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleSaveTarget = async () => {
    try {
      await api.put('/round3/target', { round3TargetCount: Number(targetInput) });
      toast.success(`Round 3 target updated to ${targetInput} questions.`);
      loadOverview();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleGenerateQuestions = async (count) => {
    setGenerating(true);
    try {
      const res = await api.post('/questions/generate', { round: 3, count: Number(count) });
      toast.success(res.message);
      loadOverview();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setGenerating(false);
    }
  };

  const handleVerifyAnswerKey = async (qId) => {
    try {
      const res = await api.get(`/round3/answer-key/${encodeURIComponent(qId)}`);
      setPreviewSolution(res.solution);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleDownloadRound3PDF = async () => {
    const qs = overview?.questions || [];
    if (qs.length === 0) return toast.warning('Generate Round 3 questions first.');
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = 210;

    for (let i = 0; i < qs.length; i++) {
      const q = qs[i];
      if (i > 0) doc.addPage();

      doc.setTextColor(0, 0, 0);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(18);
      doc.text('THIRAN 2027', 15, 18);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10.5);
      doc.text('Sri Eshwar College of Engineering (SECE)', 15, 24);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.text(`SUDOKU CHALLENGE  |  ROUND 3 TIE-BREAKER (${q.difficulty.toUpperCase()})`, 15, 31);

      const qrPayload = JSON.stringify({ questionId: q.questionId, round: 3 });
      const qrDataUrl = await QRCode.toDataURL(qrPayload, { margin: 1, width: 140 });
      doc.addImage(qrDataUrl, 'PNG', pageW - 43, 12, 28, 28);
      doc.setFont('courier', 'bold');
      doc.setFontSize(8.5);
      doc.text(q.questionId, pageW - 29, 43, { align: 'center' });

      doc.setLineWidth(0.5);
      doc.line(15, 46, pageW - 15, 46);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setLineWidth(0.35);
      doc.rect(15, 50, pageW - 30, 36);
      doc.text('Participant Name:', 19, 58);
      doc.line(52, 58.5, 118, 58.5);
      doc.text('Register No.:', 122, 58);
      doc.line(146, 58.5, 191, 58.5);
      doc.text('College Name:', 19, 67);
      doc.line(46, 67.5, 191, 67.5);
      doc.text('Department:', 19, 76);
      doc.line(43, 76.5, 118, 76.5);
      doc.text('Question ID:', 122, 76);
      doc.setFont('courier', 'bold');
      doc.text(q.questionId, 146, 76);
      doc.setFont('helvetica', 'normal');
      doc.text('Mobile No.:', 19, 83);
      doc.line(42, 83.5, 118, 83.5);

      const gridSize = 144;
      const cellSize = gridSize / 9;
      const startX = (pageW - gridSize) / 2;
      const startY = 89;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(18);
      for (let r = 0; r < 9; r++) {
        for (let c = 0; c < 9; c++) {
          const x = startX + c * cellSize;
          const y = startY + r * cellSize;
          doc.setDrawColor(120, 120, 120);
          doc.setLineWidth(0.25);
          doc.rect(x, y, cellSize, cellSize);
          const val = q.puzzle[r][c];
          if (val !== 0) {
            doc.text(String(val), x + cellSize / 2, y + cellSize / 2 + 2.2, { align: 'center' });
          }
        }
      }
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.9);
      for (let k = 0; k <= 9; k += 3) {
        const offset = k * cellSize;
        doc.line(startX + offset, startY, startX + offset, startY + gridSize);
        doc.line(startX, startY + offset, startX + gridSize, startY + offset);
      }
    }
    doc.save('THIRAN_2027_Round3_TieBreaker_Papers.pdf');
    toast.success(`Generated Round 3 PDF (${qs.length} papers).`);
  };

  const handleAssignManual = async (e) => {
    e.preventDefault();
    if (!selectedParticipantId || !selectedQuestionId) {
      return toast.error('Select both a qualified Round 3 participant and a Round 3 Question ID.');
    }
    setAssigning(true);
    try {
      await api.post('/distributions/assign', {
        round: 3,
        participantId: selectedParticipantId,
        questionId: selectedQuestionId,
      });
      toast.success(`Assigned ${selectedQuestionId} for Round 3.`);
      setSelectedParticipantId('');
      setSelectedQuestionId('');
      loadOverview();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setAssigning(false);
    }
  };

  const handleAutoAssignAll = async () => {
    setAssigning(true);
    try {
      const res = await api.post('/distributions/assign', { round: 3 });
      toast.success(res.message || `Assigned ${res.assignedCount} Round 3 paper(s).`);
      loadOverview();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setAssigning(false);
    }
  };

  const handleQrDetected = async (qId) => {
    if (!qId || !/^THIRAN-R3-\d{3}$/.test(qId)) {
      setQrError('Invalid Round 3 QR code. Expected a Round 3 Question ID (THIRAN-R3-XXX).');
      return;
    }
    setQrError('');
    try {
      const res = await api.get(`/round3/assignment-by-question/${encodeURIComponent(qId)}`);
      if (qrMode === 'assign') {
        setSelectedQuestionId(res.question.questionId);
        setQrMode('');
        toast.success(`Selected Round 3 paper ${res.question.questionId} from QR.`);
      } else if (qrMode === 'scan-sheet') {
        if (!res.assignment || !res.participant) {
          setQrError(`Paper ${qId} is not yet assigned to any Round 3 participant.`);
          return;
        }
        setQrMode('');
        onOpenRound3Scanner?.({
          questionId: qId,
          registerNumber: res.participant.registerNumber,
          participantName: res.participant.name,
          college: res.participant.college,
          department: res.participant.department,
          mobileNumber: res.participant.mobileNumber || '',
          round: 3,
          skipRegionAOcr: true,
        });
      }
    } catch (err) {
      setQrError(err.message);
    }
  };

  const handleFinalizeWinners = async () => {
    try {
      const res = await api.post('/evaluations/winner-selection', {
        winnerTarget: overview?.stats?.winnerTarget || 3,
        preview: false,
      });
      toast.success(res.message);
      loadOverview();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleManualWinnerRank = async (participantId, manualWinnerRank) => {
    try {
      const res = await api.put(`/evaluations/round3-ties/${participantId}/resolve`, {
        manualWinnerRank,
      });
      toast.success(res.message);
      loadOverview();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleExportResultsExcel = () => {
    const lb = overview?.leaderboard || [];
    if (lb.length === 0) return toast.warning('No Round 3 results to export.');
    const ws = XLSX.utils.json_to_sheet(
      lb.map((r) => ({
        Rank: r.rank,
        'Register No': r.registerNumber,
        Name: r.participantName,
        College: r.college,
        Department: r.department,
        'Question ID': r.questionId,
        Score: r.score,
        'Max Score': r.maxScore,
        Tied: r.isTied ? 'Yes' : 'No',
        Status: r.status,
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Round 3 Results');
    XLSX.writeFile(wb, 'THIRAN_2027_Round3_TieBreaker_Results.xlsx');
  };

  const handleExportResultsPdf = () => {
    const lb = overview?.leaderboard || [];
    if (lb.length === 0) return toast.warning('No Round 3 results to export.');
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setFontSize(16);
    doc.text('THIRAN 2027 – Round 3 Tie-Breaker Results', 14, 15);
    doc.setFontSize(10);
    doc.text('Sri Eshwar College of Engineering (SECE)', 14, 21);
    autoTable(doc, {
      startY: 26,
      head: [['Rank', 'Reg No', 'Name', 'College', 'Q-ID', 'Score', 'Tied', 'Status']],
      body: lb.map((r) => [
        r.rank,
        r.registerNumber,
        r.participantName,
        r.college || '-',
        r.questionId,
        `${r.score}/${r.maxScore}`,
        r.isTied ? 'Yes' : 'No',
        r.status,
      ]),
    });
    doc.save('THIRAN_2027_Round3_TieBreaker_Results.pdf');
  };

  if (loading) {
    return <div className="p-8 text-sm text-slate-500">Loading Round 3 module...</div>;
  }

  const stats = overview?.stats || {};
  const qualifiedList = (overview?.qualifiedParticipants || []).filter((p) => {
    if (!search.trim()) return true;
    const s = search.trim().toLowerCase();
    return p.name.toLowerCase().includes(s) || p.registerNumber.toLowerCase().includes(s);
  });

  const statCards = [
    { label: 'Qualified (Tied)', value: stats.qualifiedCount ?? 0, icon: Users, color: 'text-amber-500' },
    { label: 'Generated Papers', value: `${stats.generatedQuestionsCount ?? 0}/${stats.round3Target ?? 10}`, icon: Grid3X3, color: 'text-blue-500' },
    { label: 'Assigned Papers', value: stats.assignedPapersCount ?? 0, icon: ClipboardList, color: 'text-violet-500' },
    { label: 'Sheets Scanned', value: stats.sheetsScannedCount ?? 0, icon: ScanLine, color: 'text-cyan-500' },
    { label: 'Evaluations Done', value: stats.evaluationsCompletedCount ?? 0, icon: CheckCircle2, color: 'text-emerald-500' },
    { label: 'Pending Evals', value: stats.pendingEvaluationsCount ?? 0, icon: AlertTriangle, color: 'text-rose-500' },
    {
      label: 'Winner Status',
      value:
        stats.winnerDecisionStatus === 'resolved'
          ? 'Resolved'
          : stats.winnerDecisionStatus === 'manual_decision_required'
            ? 'Manual Needed'
            : stats.winnerDecisionStatus === 'in_progress'
              ? 'In Progress'
              : 'Not Started',
      icon: Trophy,
      color: 'text-amber-600',
    },
  ];

  return (
    <div className="space-y-5">
      {/* Round 3 KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
        {statCards.map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.label} className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>{c.label}</span>
                <Icon className={`w-4 h-4 ${c.color}`} />
              </div>
              <div className="text-lg font-extrabold text-slate-900 dark:text-white mt-1.5">{c.value}</div>
            </div>
          );
        })}
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-3">
        <div className="flex flex-wrap gap-2">
          {[
            ['participants', 'Qualified Participants'],
            ['questions', 'Question Papers'],
            ['assign', 'Assign & Scan Sheets'],
            ['results', 'Results & Final Winners'],
          ].map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
                tab === id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          onClick={loadOverview}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {/* TAB 1: QUALIFIED PARTICIPANTS */}
      {tab === 'participants' && (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Round 3 Qualified Tie-Breaker Participants
              </h3>
              <p className="text-xs text-slate-500">
                Only eligible participants involved in a tie affecting the configured winner positions appear here.
              </p>
            </div>
            <div className="relative w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or reg no..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              />
            </div>
          </div>

          {qualifiedList.length === 0 ? (
            <div className="p-10 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-center text-sm text-slate-500">
              No participants currently require Round 3 tie resolution. Run Winner Selection in Results &amp; Leaderboard when Round 2 ties occur.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2.5 pr-3">Reg No.</th>
                    <th className="py-2.5 pr-3">Name</th>
                    <th className="py-2.5 pr-3">College / Dept</th>
                    <th className="py-2.5 pr-3">Mobile</th>
                    <th className="py-2.5 pr-3">Prev Marks</th>
                    <th className="py-2.5 pr-3">Tie Qualification Reason</th>
                    <th className="py-2.5 text-right">Round 3 Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {qualifiedList.map((p) => (
                    <tr key={p._id}>
                      <td className="py-3 pr-3 font-mono-code font-bold text-blue-600 dark:text-cyan-400">
                        {p.registerNumber}
                      </td>
                      <td className="py-3 pr-3 font-semibold">{p.name}</td>
                      <td className="py-3 pr-3 text-slate-500">{p.college} • {p.department}</td>
                      <td className="py-3 pr-3 font-mono-code">{p.mobileNumber || '—'}</td>
                      <td className="py-3 pr-3">
                        R1: <strong>{p.round1Score ?? '—'}</strong> | R2: <strong>{p.round2Score ?? '—'}</strong>
                      </td>
                      <td className="py-3 pr-3 text-amber-600 dark:text-amber-400">{p.round3TieReason}</td>
                      <td className="py-3 text-right">
                        {p.round3Assignment ? (
                          <button
                            onClick={() =>
                              onOpenRound3Scanner?.({
                                questionId: p.round3Assignment.questionId,
                                registerNumber: p.registerNumber,
                                participantName: p.name,
                                college: p.college,
                                department: p.department,
                                mobileNumber: p.mobileNumber || '',
                                round: 3,
                                skipRegionAOcr: true,
                              })
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                          >
                            <ScanLine className="w-3.5 h-3.5" /> Scan {p.round3Assignment.questionId}
                          </button>
                        ) : (
                          <button
                            onClick={() => {
                              setSelectedParticipantId(p._id);
                              setTab('assign');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                          >
                            Assign Paper
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: QUESTION PAPERS */}
      {tab === 'questions' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Round 3 Question Paper Generator (Hard • 24–30 Clues)
                </h3>
                <p className="text-xs text-slate-500">
                  Generated: <strong>{stats.generatedQuestionsCount ?? 0}</strong> / Target: <strong>{stats.round3Target ?? 10}</strong>
                </p>
              </div>
              <button
                onClick={handleDownloadRound3PDF}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
              >
                <Download className="w-4 h-4" /> Download Round 3 A4 PDF
              </button>
            </div>

            {isSuperAdmin && (
              <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Round 3 Target (Default 10)</label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={1}
                      max={250}
                      value={targetInput}
                      onChange={(e) => setTargetInput(e.target.value)}
                      className="w-24 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                    />
                    <button
                      onClick={handleSaveTarget}
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Save Target
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Generate Batch Count</label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={1}
                      max={250}
                      value={genCount}
                      onChange={(e) => setGenCount(e.target.value)}
                      className="w-24 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                    />
                    <button
                      disabled={generating}
                      onClick={() => handleGenerateQuestions(genCount)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <Sparkles className="w-4 h-4" /> {generating ? 'Generating...' : 'Generate Round 3 Questions'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
              <h4 className="text-xs font-bold uppercase text-slate-500 mb-3">
                Generated Round 3 Questions ({overview?.questions?.length || 0})
              </h4>
              {(overview?.questions?.length || 0) === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">No Round 3 questions generated yet.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {overview.questions.map((q) => (
                    <button
                      key={q.questionId}
                      onClick={() => {
                        setPreviewQuestion(q);
                        setPreviewSolution(null);
                      }}
                      className={`p-3 rounded-xl border text-left text-xs ${
                        previewQuestion?.questionId === q.questionId
                          ? 'border-blue-500 bg-blue-600/10'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="font-mono-code font-bold text-blue-600 dark:text-cyan-400">{q.questionId}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{q.clueCount} clues • {q.difficulty}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4 flex flex-col items-center">
              <h4 className="text-xs font-bold uppercase text-slate-500 mb-3 self-start">
                {previewQuestion ? `Preview: ${previewQuestion.questionId}` : 'Select a Question'}
              </h4>
              {previewQuestion ? (
                <>
                  <SudokuGrid puzzle={previewQuestion.puzzle} values={previewSolution || previewQuestion.puzzle} compact={true} />
                  {isSuperAdmin && (
                    <button
                      onClick={() => handleVerifyAnswerKey(previewQuestion.questionId)}
                      className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-xs font-semibold"
                    >
                      <Eye className="w-3.5 h-3.5" /> Verify Answer Key
                    </button>
                  )}
                </>
              ) : (
                <p className="text-xs text-slate-400 py-12">Click any Round 3 question to preview.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ASSIGN & SCAN */}
      {tab === 'assign' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Round 3 Paper Assignment &amp; Grid-Only Sheet Scanning
                </h3>
                <p className="text-xs text-slate-500">
                  Assign a generated Round 3 paper via QR or dropdown, or scan an assigned Round 3 sheet QR to recognize the 81 Sudoku cells directly (Region A skipped).
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => {
                    setQrError('');
                    setQrMode('scan-sheet');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  <ScanLine className="w-4 h-4" /> Scan Assigned Sheet QR
                </button>
                <button
                  disabled={assigning}
                  onClick={handleAutoAssignAll}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Award className="w-4 h-4" /> Auto-Assign Qualified
                </button>
              </div>
            </div>

            <form onSubmit={handleAssignManual} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">Qualified Round 3 Participant</label>
                <select
                  value={selectedParticipantId}
                  onChange={(e) => setSelectedParticipantId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                >
                  <option value="">Select qualified participant...</option>
                  {(overview?.qualifiedParticipants || []).map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.registerNumber} – {p.name} ({p.round3Assignment ? `Assigned: ${p.round3Assignment.questionId}` : 'Unassigned'})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Round 3 Question ID</label>
                <div className="flex gap-1.5">
                  <select
                    value={selectedQuestionId}
                    onChange={(e) => setSelectedQuestionId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono-code"
                  >
                    <option value="">Select Q-ID...</option>
                    {(overview?.questions || []).map((q) => (
                      <option key={q.questionId} value={q.questionId}>{q.questionId}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    title="Scan Question Paper QR"
                    onClick={() => {
                      setQrError('');
                      setQrMode('assign');
                    }}
                    className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <QrCode className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={assigning}
                className="py-2 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                Assign Paper
              </button>
            </form>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5">
            <h4 className="text-xs font-bold uppercase text-slate-500 mb-3">
              Round 3 Assignment History ({overview?.assignments?.length || 0})
            </h4>
            {(overview?.assignments?.length || 0) === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No Round 3 papers assigned yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Reg No.</th>
                      <th className="py-2 pr-3">Participant</th>
                      <th className="py-2 pr-3">Question ID</th>
                      <th className="py-2 pr-3">Assigned By</th>
                      <th className="py-2">Assigned At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {overview.assignments.map((a) => (
                      <tr key={a._id}>
                        <td className="py-2.5 pr-3 font-mono-code font-bold">{a.registerNumber}</td>
                        <td className="py-2.5 pr-3">{a.participantName}</td>
                        <td className="py-2.5 pr-3 font-mono-code text-blue-600 dark:text-cyan-400">{a.questionId}</td>
                        <td className="py-2.5 pr-3 text-slate-500">{a.assignedBy || '—'}</td>
                        <td className="py-2.5 text-slate-500">{new Date(a.assignedAt).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: ROUND 3 RESULTS & FINAL WINNERS */}
      {tab === 'results' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Round 3 Results &amp; Leaderboard
                </h3>
                <p className="text-xs text-slate-500">Separate Round 3 tie-breaker scores out of 81.</p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={handleExportResultsExcel}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                </button>
                <button
                  onClick={handleExportResultsPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                >
                  <FileText className="w-3.5 h-3.5" /> PDF
                </button>
              </div>
            </div>

            {(overview?.leaderboard?.length || 0) === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No Round 3 evaluations completed yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Rank</th>
                      <th className="py-2 pr-3">Reg No.</th>
                      <th className="py-2 pr-3">Name</th>
                      <th className="py-2 pr-3">Q-ID</th>
                      <th className="py-2 pr-3">Score</th>
                      <th className="py-2 pr-3">Tied</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {overview.leaderboard.map((r) => (
                      <tr key={r._id}>
                        <td className="py-2.5 pr-3 font-bold">#{r.rank}</td>
                        <td className="py-2.5 pr-3 font-mono-code font-bold text-blue-600 dark:text-cyan-400">{r.registerNumber}</td>
                        <td className="py-2.5 pr-3 font-medium">{r.participantName}</td>
                        <td className="py-2.5 pr-3 font-mono-code">{r.questionId}</td>
                        <td className="py-2.5 pr-3 font-bold text-emerald-600 dark:text-emerald-400">{r.score}/81</td>
                        <td className="py-2.5 pr-3">{r.isTied ? <span className="text-amber-600 font-semibold">Tied</span> : 'Clear'}</td>
                        <td className="py-2.5">{r.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Final Winner Management */}
          <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Trophy className="w-5 h-5 text-amber-500" />
                  Final Winner Resolution (Target: Top {stats.winnerTarget ?? 3})
                </h3>
                <p className="text-xs text-slate-500">
                  Confirmed Winners: <strong>{stats.confirmedWinnersCount ?? 0}</strong> | Remaining Round 3 Ties: <strong>{overview?.round3TieParticipants?.length || 0}</strong>
                </p>
              </div>
              {isSuperAdmin && (
                <button
                  onClick={handleFinalizeWinners}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                >
                  Recompute / Finalize Winners
                </button>
              )}
            </div>

            {stats.requiresManualDecision && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                Round 3 tie still remains. Automatic winner finalization is paused — {isSuperAdmin ? 'enter Manual Winner Rank below.' : 'contact SUPER_ADMIN to make the manual decision.'}
              </div>
            )}

            {(overview?.round3TieParticipants?.length || 0) > 0 && isSuperAdmin && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Reg No.</th>
                      <th className="py-2 pr-3">Name</th>
                      <th className="py-2 pr-3">R3 Score</th>
                      <th className="py-2">Manual Winner Rank (SUPER_ADMIN)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {overview.round3TieParticipants.map((r3) => (
                      <tr key={r3.registerNumber}>
                        <td className="py-2.5 pr-3 font-mono-code font-bold">{r3.registerNumber}</td>
                        <td className="py-2.5 pr-3">{r3.participantName}</td>
                        <td className="py-2.5 pr-3 font-bold">{r3.participant?.round3Score ?? 'Pending'}</td>
                        <td className="py-2.5">
                          <input
                            type="number"
                            min={1}
                            defaultValue={r3.participant?.manualWinnerRank ?? ''}
                            placeholder="Rank"
                            onBlur={(e) => {
                              const v = e.target.value;
                              if (r3.participant?._id && String(r3.participant?.manualWinnerRank ?? '') !== v) {
                                handleManualWinnerRank(r3.participant._id, v);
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
            )}

            {(overview?.confirmedWinners?.length || 0) > 0 && (
              <div className="overflow-x-auto pt-2 border-t border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Rank</th>
                      <th className="py-2 pr-3">Reg No.</th>
                      <th className="py-2 pr-3">Winner Name</th>
                      <th className="py-2">Resolution Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {overview.confirmedWinners.map((w) => (
                      <tr key={w.registerNumber}>
                        <td className="py-2 pr-3 font-bold text-amber-600">#{w.finalWinnerRank}</td>
                        <td className="py-2 pr-3 font-mono-code font-bold">{w.registerNumber}</td>
                        <td className="py-2 pr-3 font-semibold">{w.participantName}</td>
                        <td className="py-2 text-slate-500">{w.winnerSelectionReason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      <QrScannerModal
        open={Boolean(qrMode)}
        onClose={() => {
          setQrMode('');
          setQrError('');
        }}
        onDetected={handleQrDetected}
        errorMessage={qrError}
      />
    </div>
  );
}
