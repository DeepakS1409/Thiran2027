import { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, ScanLine, User, X } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider, useToast } from './context/ToastContext';
import { api } from './utils/api';
import Layout from './components/Layout';
import QrScannerModal from './components/QrScannerModal';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import QuestionBankPage from './pages/QuestionBankPage';
import Round3Page from './pages/Round3Page';
import GenerateQuestionsPage from './pages/GenerateQuestionsPage';
import PrintPapersPage from './pages/PrintPapersPage';
import ScanAnswerSheetsPage from './pages/ScanAnswerSheetsPage';
import ParticipantsPage from './pages/ParticipantsPage';
import ParticipantDetailsPage from './pages/ParticipantDetailsPage';
import ResultsLeaderboardPage from './pages/ResultsLeaderboardPage';
import ReportsPage from './pages/ReportsPage';
import SettingsPage from './pages/SettingsPage';
import CompetitionControlPage from './pages/CompetitionControlPage';
import PaperDistributionPage from './pages/PaperDistributionPage';
import VerificationCenterPage from './pages/VerificationCenterPage';
import ManageTeamPage from './pages/ManageTeamPage';

function AppShell() {
  const { admin, loading } = useAuth();
  const toast = useToast();
  const [activePage, setActivePage] = useState('dashboard');
  const [participantDetails, setParticipantDetails] = useState(null);
  const [presetScanTarget, setPresetScanTarget] = useState(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrBusy, setQrBusy] = useState(false);
  const [qrError, setQrError] = useState('');
  const [qrConfirmation, setQrConfirmation] = useState(null);
  const [health, setHealth] = useState({
    apiOnline: true,
    dbMode: 'local-json',
    dbStatus: 'local-json',
  });

  useEffect(() => {
    const checkHealth = () => {
      api
        .get('/health')
        .then((res) =>
          setHealth({
            apiOnline: res.status === 'ok',
            dbMode: res.dbMode || 'local-json',
            dbStatus: res.dbStatus || 'local-json',
          })
        )
        .catch(() =>
          setHealth((prev) => ({
            ...prev,
            apiOnline: false,
            dbStatus: 'disconnected',
          }))
        );
    };
    checkHealth();
    const timer = setInterval(checkHealth, 20000);
    return () => clearInterval(timer);
  }, [admin]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0B1120] text-sm text-slate-500">
        Loading THIRAN 2027 Portal...
      </div>
    );
  }

  if (!admin) {
    return <LoginPage />;
  }

  const handleOpenQrScanner = () => {
    if (qrOpen) return;
    setQrConfirmation(null);
    setQrError('');
    setQrOpen(true);
  };

  const handleNavigate = (pageId) => {
    if (pageId === 'qr-scanner') {
      handleOpenQrScanner();
      return;
    }
    if (qrOpen) setQrOpen(false);
    if (qrConfirmation) setQrConfirmation(null);
    setActivePage(pageId);
  };

  const handleQrDetected = async (questionId, _rawText, parsed) => {
    if (parsed?.roundMismatch) {
      setQrError('QR code round metadata does not match the Question ID.');
      return;
    }
    if (!questionId) {
      setQrError('Invalid THIRAN QR code. Expected a valid Round 1, 2, or 3 Question ID.');
      return;
    }
    setQrBusy(true);
    setQrError('');
    try {
      const details = await api.get(
        `/distributions/by-question/${encodeURIComponent(questionId)}?requireAssigned=true`
      );
      setQrOpen(false);
      setQrConfirmation(details);
      toast.success(`Identified ${details.participant.name} (${questionId})`);
    } catch (err) {
      setQrError(err.message || `No assigned record found for Question ID ${questionId}.`);
    } finally {
      setQrBusy(false);
    }
  };

  const handleContinueToAnswerScan = () => {
    if (!qrConfirmation) return;
    const { question, assignment, participant, existingSubmission } = qrConfirmation;
    setPresetScanTarget({
      participantId: participant._id,
      assignmentId: assignment._id,
      round: question.round,
      questionId: question.questionId,
      registerNumber: participant.registerNumber,
      participantName: participant.name,
      college: participant.college || '',
      department: participant.department || '',
      mobileNumber: participant.mobileNumber || '',
      existingSubmission: existingSubmission || null,
      skipRegionAOcr: true,
    });
    setQrConfirmation(null);
    setActivePage('scan');
  };

  const handleViewParticipantFromQr = async () => {
    if (!qrConfirmation) return;
    const qId = qrConfirmation.question.questionId;
    try {
      const details = await api.get(`/participants/by-question/${encodeURIComponent(qId)}`);
      setQrConfirmation(null);
      setParticipantDetails(details);
      setActivePage('participant-details');
    } catch (err) {
      toast.error(err.message || `Unable to load participant details for ${qId}.`);
    }
  };

  const renderPage = () => {
    switch (activePage) {
      case 'dashboard':
        return <DashboardPage onNavigate={handleNavigate} />;
      case 'control':
        return <CompetitionControlPage />;
      case 'distribution':
        return <PaperDistributionPage />;
      case 'round1':
        return <QuestionBankPage fixedRound={1} onNavigate={handleNavigate} />;
      case 'round2':
        return <QuestionBankPage fixedRound={2} onNavigate={handleNavigate} />;
      case 'round3':
        return (
          <Round3Page
            onOpenRound3Scanner={(target) => {
              setPresetScanTarget(target);
              setActivePage('scan');
            }}
          />
        );
      case 'question-bank':
        return <QuestionBankPage onNavigate={handleNavigate} />;
      case 'generate':
        return <GenerateQuestionsPage onNavigate={handleNavigate} />;
      case 'print':
        return <PrintPapersPage />;
      case 'scan':
        return <ScanAnswerSheetsPage presetScanTarget={presetScanTarget} />;
      case 'verification':
        return <VerificationCenterPage />;
      case 'participants':
        return <ParticipantsPage onOpenQrScanner={handleOpenQrScanner} />;
      case 'participant-details':
        return (
          <ParticipantDetailsPage
            details={participantDetails}
            onBack={() => setActivePage('participants')}
          />
        );
      case 'results':
        return <ResultsLeaderboardPage />;
      case 'reports':
        return <ReportsPage onNavigate={handleNavigate} />;
      case 'manage-team':
        return admin?.role === 'SUPER_ADMIN' ? (
          <ManageTeamPage />
        ) : (
          <DashboardPage onNavigate={handleNavigate} />
        );
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage onNavigate={setActivePage} />;
    }
  };

  return (
    <Layout activePage={activePage} onNavigate={handleNavigate} health={health}>
      {renderPage()}
      <QrScannerModal
        open={qrOpen}
        onClose={() => {
          setQrOpen(false);
          setQrError('');
        }}
        onDetected={handleQrDetected}
        busy={qrBusy}
        errorMessage={qrError}
      />

      {qrConfirmation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-3 sm:p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  QR Assignment Verified
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setQrConfirmation(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3.5 sm:p-4 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Participant Name</div>
                <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {qrConfirmation.participant.name}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Register Number</div>
                <div className="font-mono-code font-semibold text-slate-900 dark:text-white mt-0.5">
                  {qrConfirmation.participant.registerNumber}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">College</div>
                <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                  {qrConfirmation.participant.college || '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Department</div>
                <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                  {qrConfirmation.participant.department || '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Mobile Number</div>
                <div className="font-mono-code font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                  {qrConfirmation.participant.mobileNumber || '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Round &amp; Question ID</div>
                <div className="font-mono-code font-bold text-blue-600 dark:text-cyan-400 mt-0.5">
                  Round {qrConfirmation.question.round} • {qrConfirmation.question.questionId}
                </div>
              </div>
            </div>

            {qrConfirmation.existingSubmission && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3 flex items-start gap-2 text-xs text-amber-800 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Duplicate scan notice: A Round {qrConfirmation.question.round} submission already exists for{' '}
                  <strong>{qrConfirmation.participant.registerNumber}</strong> ({qrConfirmation.existingSubmission.questionId}, status: {qrConfirmation.existingSubmission.status}).
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={handleViewParticipantFromQr}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
              >
                <User className="w-3.5 h-3.5" />
                View Participant Details
              </button>
              <button
                type="button"
                onClick={handleContinueToAnswerScan}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                <ScanLine className="w-3.5 h-3.5" />
                Continue to Answer Sheet Scanning
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <AppShell />
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
