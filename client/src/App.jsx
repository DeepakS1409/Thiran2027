import { useEffect, useState } from 'react';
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
    setQrError('');
    setQrOpen(true);
  };

  const handleNavigate = (pageId) => {
    if (pageId === 'qr-scanner') {
      handleOpenQrScanner();
      return;
    }
    if (qrOpen) setQrOpen(false);
    setActivePage(pageId);
  };

  const handleQrDetected = async (questionId) => {
    if (!questionId) {
      setQrError('Invalid THIRAN QR code. Expected a valid Question ID (e.g. THIRAN-R1-001).');
      return;
    }
    setQrBusy(true);
    setQrError('');
    try {
      const details = await api.get(`/participants/by-question/${encodeURIComponent(questionId)}`);
      setQrOpen(false);
      toast.success(`Loaded details for ${details.participant.name} (${questionId})`);
      setParticipantDetails(details);
      setActivePage('participant-details');
    } catch (err) {
      setQrError(err.message || `No record found for Question ID ${questionId}.`);
    } finally {
      setQrBusy(false);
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
