import { useEffect, useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { Printer, Download, FileText, Info, Users, Search, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';

function normalizePdfItem(entry) {
  if (entry && entry.question) {
    return {
      question: entry.question,
      participant: entry.participant || null,
      paperNumber: entry.paperNumber ?? null,
      qrPayload: entry.qrPayload || null,
    };
  }
  return {
    question: entry,
    participant: null,
    paperNumber: null,
    qrPayload: null,
  };
}

async function buildRoundPDF(entries, roundLabel, competitionName, institution) {
  const items = entries.map(normalizePdfItem);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setProperties({
    title: `${competitionName || 'THIRAN 2027'} – ${roundLabel} Sudoku Answer Sheets`,
    subject: 'THIRAN 2027 Sudoku Challenge',
    creator: 'Sri Eshwar College of Engineering (SECE)',
  });
  const pageW = 210;

  for (let i = 0; i < items.length; i++) {
    const { question: q, participant, paperNumber, qrPayload: customQrPayload } = items[i];
    if (i > 0) doc.addPage();

    // Header
    doc.setTextColor(0, 0, 0);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text(competitionName || 'THIRAN 2027', 15, 18);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.text(institution || 'Sri Eshwar College of Engineering (SECE)', 15, 24);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    const diffLabel = q.difficulty ? q.difficulty.toUpperCase() : 'STANDARD';
    doc.text(`SUDOKU CHALLENGE  |  ROUND ${q.round} (${diffLabel})`, 15, 31);

    if (paperNumber !== null && paperNumber !== undefined) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text(`Question Paper No.: #${paperNumber}`, 15, 38);
    }

    // QR Code on top right
    const qrPayload = customQrPayload || JSON.stringify({ questionId: q.questionId, round: q.round });
    const qrDataUrl = await QRCode.toDataURL(qrPayload, {
      margin: 1,
      width: 140,
      color: { dark: '#000000', light: '#ffffff' },
    });
    doc.addImage(qrDataUrl, 'PNG', pageW - 43, 12, 28, 28);
    doc.setFont('courier', 'bold');
    doc.setFontSize(8.5);
    doc.text(q.questionId, pageW - 29, 43, { align: 'center' });

    // Divider line
    doc.setLineWidth(0.5);
    doc.line(15, 46, pageW - 15, 46);

    // Participant Details Box
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setLineWidth(0.35);
    doc.rect(15, 50, pageW - 30, 36);

    doc.text('Participant Name:', 19, 58);
    doc.line(52, 58.5, 118, 58.5);
    if (participant?.name) {
      doc.setFont('helvetica', 'bold');
      doc.text(String(participant.name).slice(0, 34), 53, 57.5);
      doc.setFont('helvetica', 'normal');
    }

    doc.text('Register No.:', 122, 58);
    doc.line(146, 58.5, 191, 58.5);
    if (participant?.registerNumber) {
      doc.setFont('courier', 'bold');
      doc.text(String(participant.registerNumber).slice(0, 20), 147, 57.5);
      doc.setFont('helvetica', 'normal');
    }

    doc.text('College Name:', 19, 67);
    doc.line(46, 67.5, 191, 67.5);
    if (participant?.college) {
      doc.text(String(participant.college).slice(0, 68), 47, 66.5);
    }

    doc.text('Department:', 19, 76);
    doc.line(43, 76.5, 118, 76.5);
    if (participant?.department) {
      doc.text(String(participant.department).slice(0, 36), 44, 75.5);
    }

    doc.text('Question ID:', 122, 76);
    doc.setFont('courier', 'bold');
    doc.text(q.questionId, 146, 76);

    doc.setFont('helvetica', 'normal');
    doc.text('Mobile No.:', 19, 83);
    doc.line(42, 83.5, 118, 83.5);
    if (participant?.mobileNumber) {
      doc.setFont('courier', 'bold');
      doc.text(String(participant.mobileNumber).slice(0, 15), 43, 82.5);
      doc.setFont('helvetica', 'normal');
    }

    if (paperNumber !== null && paperNumber !== undefined) {
      doc.text('Paper No.:', 122, 83);
      doc.setFont('courier', 'bold');
      doc.text(`#${paperNumber}`, 146, 83);
      doc.setFont('helvetica', 'normal');
    }

    // 9x9 Sudoku Grid (Centered, large 144mm x 144mm -> 16mm per cell)
    const gridSize = 144;
    const cellSize = gridSize / 9; // 16mm
    const startX = (pageW - gridSize) / 2; // 33mm
    const startY = 89;

    // Draw cells & given clues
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
          doc.setTextColor(0, 0, 0);
          doc.text(String(val), x + cellSize / 2, y + cellSize / 2 + 2.2, { align: 'center' });
        }
      }
    }

    // Thick 3x3 box borders
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.9);
    for (let k = 0; k <= 9; k += 3) {
      const offset = k * cellSize;
      doc.line(startX + offset, startY, startX + offset, startY + gridSize);
      doc.line(startX, startY + offset, startX + gridSize, startY + offset);
    }

    // Instructions
    const instY = startY + gridSize + 10;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('INSTRUCTIONS:', 15, instY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const instructions = [
      '1. Fill every row, column, and 3x3 box with digits 1 to 9 without repetition.',
      '2. Write digits clearly inside the boxes using a dark blue or black pen for accurate scanning.',
      '3. Do not overwrite or scribble on the QR code or Question ID.',
      '4. Scoring: 1 mark per correct cell (Maximum: 81 marks). No electronic devices allowed.',
    ];
    instructions.forEach((line, idx) => {
      doc.text(line, 15, instY + 6 + idx * 5);
    });

    // Footer
    doc.setFontSize(8);
    doc.setTextColor(90, 90, 90);
    doc.text(
      `THIRAN 2027 • Sri Eshwar College of Engineering • Paper ${i + 1} of ${items.length}`,
      pageW / 2,
      287,
      { align: 'center' }
    );
  }

  return doc;
}

export default function PrintPapersPage() {
  const toast = useToast();
  const [stats, setStats] = useState({ round1Count: 0, round2Count: 0, round3Count: 0 });
  const [settings, setSettings] = useState(null);
  const [busyRound, setBusyRound] = useState(null);
  const [singleId, setSingleId] = useState('');

  // Assigned Answer Sheet state
  const [selectedRound, setSelectedRound] = useState(1);
  const [assignments, setAssignments] = useState([]);
  const [loadingAssignments, setLoadingAssignments] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [assignedQuery, setAssignedQuery] = useState('');
  const [validationError, setValidationError] = useState('');

  useEffect(() => {
    api.get('/questions/stats').then(setStats).catch(() => {});
    api.get('/settings').then((res) => setSettings(res.settings)).catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingAssignments(true);
    setValidationError('');
    api
      .get(`/distributions?round=${selectedRound}`)
      .then((res) => {
        if (active) setAssignments(res.assignments || []);
      })
      .catch((err) => {
        if (active) {
          setAssignments([]);
          toast.error(err.message);
        }
      })
      .finally(() => {
        if (active) setLoadingAssignments(false);
      });
    return () => {
      active = false;
    };
  }, [selectedRound, toast]);

  const filteredAssignments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return assignments;
    return assignments.filter(
      (a) =>
        String(a.participantName || '').toLowerCase().includes(q) ||
        String(a.registerNumber || '').toLowerCase().includes(q) ||
        String(a.questionId || '').toLowerCase().includes(q) ||
        String(a.college || '').toLowerCase().includes(q) ||
        String(a.department || '').toLowerCase().includes(q)
    );
  }, [assignments, searchQuery]);

  const handleDownloadAssignedBulk = async () => {
    setBusyRound(`assigned-bulk-${selectedRound}`);
    setValidationError('');
    try {
      const res = await api.get(`/distributions/print-payload?round=${selectedRound}`);
      const items = res.items || [];
      const invalid = res.invalidAssignments || [];
      if (items.length === 0) {
        const msg =
          invalid[0]?.reason || `No valid Round ${selectedRound} paper assignments found.`;
        setValidationError(msg);
        toast.error(msg);
        return;
      }
      if (invalid.length > 0) {
        setValidationError(
          `Skipped ${invalid.length} invalid assignment(s): ${invalid[0].reason}`
        );
        toast.warning(`Skipped ${invalid.length} invalid assignment(s). Printing ${items.length} valid sheets.`);
      }
      const doc = await buildRoundPDF(
        items,
        `Round ${selectedRound}`,
        settings?.competitionName,
        settings?.institution
      );
      doc.save(`THIRAN_2027_Round_${selectedRound}_Assigned_Answer_Sheets.pdf`);
      toast.success(
        `Downloaded Round ${selectedRound} Assigned Answer Sheets (${items.length} A4 pages).`
      );
    } catch (err) {
      setValidationError(err.message);
      toast.error(err.message);
    } finally {
      setBusyRound(null);
    }
  };

  const handleDownloadAssignedSingle = async (params, filenameHint) => {
    setBusyRound(`assigned-single-${params.assignmentId || params.questionId || 'lookup'}`);
    setValidationError('');
    try {
      const qs = new URLSearchParams({ round: String(selectedRound), ...params }).toString();
      const res = await api.get(`/distributions/print-payload?${qs}`);
      const items = res.items || [];
      if (items.length === 0) {
        const msg = res.invalidAssignments?.[0]?.reason || 'No valid assignment found.';
        setValidationError(msg);
        toast.error(msg);
        return;
      }
      const first = items[0];
      const doc = await buildRoundPDF(
        items,
        `Round ${selectedRound}`,
        settings?.competitionName,
        settings?.institution
      );
      const fname =
        filenameHint ||
        `THIRAN_2027_R${selectedRound}_${first.participant.registerNumber}_${first.question.questionId}.pdf`;
      doc.save(fname);
      toast.success(`Downloaded ${fname}`);
    } catch (err) {
      setValidationError(err.message);
      toast.error(err.message);
    } finally {
      setBusyRound(null);
    }
  };

  const handleAssignedLookupSubmit = async (e) => {
    e.preventDefault();
    const val = assignedQuery.trim();
    if (!val) return;
    const looksLikeQuestionOrNum = /^(THIRAN-R\d+-|\d+$)/i.test(val);
    if (looksLikeQuestionOrNum && (val.toUpperCase().startsWith('THIRAN-') || val.length <= 4)) {
      await handleDownloadAssignedSingle({ questionId: val });
    } else {
      await handleDownloadAssignedSingle({ registerNumber: val });
    }
  };

  const handleDownloadRound = async (round) => {
    setBusyRound(round);
    try {
      const res = await api.get(`/questions?round=${round}`);
      const list = res.questions || [];
      if (list.length === 0) {
        toast.warning(`No Round ${round} puzzles found. Generate puzzles first.`);
        return;
      }
      const doc = await buildRoundPDF(
        list,
        `Round ${round}`,
        settings?.competitionName,
        settings?.institution
      );
      doc.save(`THIRAN_2027_Round_${round}_Question_Papers.pdf`);
      toast.success(`Downloaded Round ${round} PDF (${list.length} A4 pages).`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyRound(null);
    }
  };

  const handleDownloadSingle = async (e) => {
    e.preventDefault();
    if (!singleId.trim()) return;
    setBusyRound('single');
    try {
      const res = await api.get(`/questions/${singleId.trim()}`);
      const doc = await buildRoundPDF(
        [res.question],
        `Round ${res.question.round}`,
        settings?.competitionName,
        settings?.institution
      );
      doc.save(`${res.question.questionId}.pdf`);
      toast.success(`Downloaded ${res.question.questionId}.pdf`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyRound(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/50 p-4 flex items-start gap-3">
        <Info className="w-5 h-5 text-blue-600 dark:text-cyan-400 shrink-0 mt-0.5" />
        <div className="text-xs sm:text-sm text-blue-900 dark:text-blue-200">
          Each A4 paper is formatted in crisp black-and-white with large 16mm Sudoku cells, registered participant details, Question Paper Number, and a unique QR code encoding the Question ID and Round. Answer keys are never included.
        </div>
      </div>

      {/* Assigned Participant Answer Sheets (Round 1 / 2 / 3) */}
      <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-blue-600 dark:text-cyan-400" />
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Assigned Participant Answer Sheets
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Auto-fills Participant Name, Register No., College, Department, Mobile No., Question ID, Paper No., and QR code from database assignments.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl">
            {[1, 2, 3].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setSelectedRound(r)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  selectedRound === r
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                Round {r}
              </button>
            ))}
          </div>
        </div>

        {validationError && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{validationError}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <form onSubmit={handleAssignedLookupSubmit} className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:flex-1 min-w-0">
            <div className="relative flex-1 min-w-0 w-full sm:min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={assignedQuery}
                onChange={(e) => setAssignedQuery(e.target.value)}
                placeholder={`Round ${selectedRound} Question ID (THIRAN-R${selectedRound}-001) or Register No.`}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs sm:text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={busyRound !== null}
              className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 disabled:opacity-50"
            >
              <Printer className="w-4 h-4" />
              Print Individual
            </button>
          </form>

          <button
            type="button"
            disabled={busyRound !== null || assignments.length === 0}
            onClick={handleDownloadAssignedBulk}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {busyRound === `assigned-bulk-${selectedRound}`
              ? 'Building Assigned PDF...'
              : `Download All Round ${selectedRound} Assigned (${assignments.length})`}
          </button>
        </div>

        {/* Filter table */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter assigned participants by name, register no., college, department, or Question ID..."
              className="w-full sm:w-96 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
            />
            <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">
              {loadingAssignments ? 'Loading...' : `${filteredAssignments.length} assignment(s)`}
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 max-h-72 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/80 text-slate-600 dark:text-slate-300 sticky top-0">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Participant</th>
                  <th className="px-3 py-2.5 font-semibold">Register No.</th>
                  <th className="px-3 py-2.5 font-semibold">College / Dept</th>
                  <th className="px-3 py-2.5 font-semibold">Question ID</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredAssignments.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-slate-500 dark:text-slate-400">
                      {loadingAssignments
                        ? `Loading Round ${selectedRound} assignments...`
                        : `No Round ${selectedRound} paper assignments found.`}
                    </td>
                  </tr>
                ) : (
                  filteredAssignments.map((a) => (
                    <tr key={a._id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                      <td className="px-3 py-2 font-medium text-slate-900 dark:text-white">
                        <div className="flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          <span>{a.participantName}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2 font-mono-code text-slate-700 dark:text-slate-300">
                        {a.registerNumber}
                      </td>
                      <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                        {a.college} • {a.department}
                      </td>
                      <td className="px-3 py-2 font-mono-code font-semibold text-blue-600 dark:text-cyan-400">
                        {a.questionId}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          disabled={busyRound !== null}
                          onClick={() => handleDownloadAssignedSingle({ assignmentId: a._id })}
                          className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-cyan-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Printer className="w-3 h-3" />
                          PDF
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Unassigned Blank Question Bank Papers */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                Round 1 – Easy
              </span>
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                {stats.round1Count} papers ready
              </span>
            </div>
            <h3 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">
              Round 1 Blank Papers PDF
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Generates one A4 PDF containing all Round 1 Easy Sudoku puzzles with blank participant lines.
            </p>
          </div>
          <button
            disabled={busyRound !== null}
            onClick={() => handleDownloadRound(1)}
            className="mt-6 w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {busyRound === 1 ? 'Building A4 PDF...' : 'Download Round 1 PDF'}
          </button>
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-violet-100 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300">
                Round 2 – Medium
              </span>
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                {stats.round2Count} papers ready
              </span>
            </div>
            <h3 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">
              Round 2 Blank Papers PDF
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Generates one A4 PDF containing all Round 2 Medium Sudoku puzzles with blank participant lines.
            </p>
          </div>
          <button
            disabled={busyRound !== null}
            onClick={() => handleDownloadRound(2)}
            className="mt-6 w-full py-2.5 px-4 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {busyRound === 2 ? 'Building A4 PDF...' : 'Download Round 2 PDF'}
          </button>
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300">
                Round 3 – Tie-Breaker
              </span>
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                {stats.round3Count || 0} papers ready
              </span>
            </div>
            <h3 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">
              Round 3 Blank Papers PDF
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Generates one A4 PDF containing all Round 3 Sudoku tie-breaker puzzles with blank participant lines.
            </p>
          </div>
          <button
            disabled={busyRound !== null}
            onClick={() => handleDownloadRound(3)}
            className="mt-6 w-full py-2.5 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {busyRound === 3 ? 'Building A4 PDF...' : 'Download Round 3 PDF'}
          </button>
        </div>
      </div>

      {/* Single Blank Question Paper Print */}
      <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6">
        <div className="flex items-center gap-2 mb-3">
          <FileText className="w-5 h-5 text-blue-600 dark:text-cyan-400" />
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Print Single Blank Question Paper
          </h3>
        </div>
        <form onSubmit={handleDownloadSingle} className="flex flex-wrap gap-3">
          <input
            type="text"
            value={singleId}
            onChange={(e) => setSingleId(e.target.value)}
            placeholder="Enter Question ID (e.g. THIRAN-R1-001)"
            className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[220px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-code"
          />
          <button
            type="submit"
            disabled={busyRound !== null}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold flex items-center gap-2 disabled:opacity-50"
          >
            <Printer className="w-4 h-4" />
            Generate Single A4 PDF
          </button>
        </form>
      </div>
    </div>
  );
}
