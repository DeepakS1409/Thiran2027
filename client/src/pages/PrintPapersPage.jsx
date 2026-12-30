import { useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { Printer, Download, FileText, Info } from 'lucide-react';
import { api } from '../utils/api';
import { useToast } from '../context/ToastContext';

async function buildRoundPDF(questions, roundLabel, competitionName, institution) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setProperties({
    title: `${competitionName || 'THIRAN 2027'} – ${roundLabel} Sudoku Question Papers`,
    subject: 'THIRAN 2027 Sudoku Challenge',
    creator: 'Sri Eshwar College of Engineering (SECE)',
  });
  const pageW = 210;

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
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
    doc.text(`SUDOKU CHALLENGE  |  ROUND ${q.round} (${q.difficulty.toUpperCase()})`, 15, 31);

    // QR Code on top right
    const qrPayload = JSON.stringify({ questionId: q.questionId, round: q.round });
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
    for (let i = 0; i <= 9; i += 3) {
      const offset = i * cellSize;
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
      `THIRAN 2027 • Sri Eshwar College of Engineering • Paper ${i + 1} of ${questions.length}`,
      pageW / 2,
      287,
      { align: 'center' }
    );
  }

  return doc;
}

export default function PrintPapersPage() {
  const toast = useToast();
  const [stats, setStats] = useState({ round1Count: 0, round2Count: 0 });
  const [settings, setSettings] = useState(null);
  const [busyRound, setBusyRound] = useState(null);
  const [singleId, setSingleId] = useState('');

  useEffect(() => {
    api.get('/questions/stats').then(setStats).catch(() => {});
    api.get('/settings').then((res) => setSettings(res.settings)).catch(() => {});
  }, []);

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
          Each A4 paper is formatted in crisp black-and-white with large 16mm Sudoku cells, participant detail fields, and a unique QR code encoding the Question ID and Round for reliable post-exam scanning. Answer keys are never included.
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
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
              Round 1 Question Papers PDF
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Generates one A4 PDF containing all Round 1 Easy Sudoku puzzles, one puzzle per page.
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
              Round 2 Question Papers PDF
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Generates one A4 PDF containing all Round 2 Medium Sudoku puzzles, one puzzle per page.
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
      </div>

      {/* Single Question Paper Print */}
      <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6">
        <div className="flex items-center gap-2 mb-3">
          <FileText className="w-5 h-5 text-blue-600 dark:text-cyan-400" />
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Print Single Question Paper
          </h3>
        </div>
        <form onSubmit={handleDownloadSingle} className="flex flex-wrap gap-3">
          <input
            type="text"
            value={singleId}
            onChange={(e) => setSingleId(e.target.value)}
            placeholder="Enter Question ID (e.g. THIRAN-R1-001)"
            className="flex-1 min-w-[220px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-code"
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
