import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { api } from './utils/api';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import QuestionBankPage from './pages/QuestionBankPage';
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
  const [activePage, setActivePage] = useState('dashboard');
  const [participantDetails, setParticipantDetails] = useState(null);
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

  const renderPage = () => {
    switch (activePage) {
      case 'dashboard':
        return <DashboardPage onNavigate={setActivePage} />;
      case 'control':
        return <CompetitionControlPage />;
      case 'distribution':
        return <PaperDistributionPage />;
      case 'round1':
        return <QuestionBankPage fixedRound={1} onNavigate={setActivePage} />;
      case 'round2':
        return <QuestionBankPage fixedRound={2} onNavigate={setActivePage} />;
      case 'question-bank':
        return <QuestionBankPage onNavigate={setActivePage} />;
      case 'generate':
        return <GenerateQuestionsPage onNavigate={setActivePage} />;
      case 'print':
        return <PrintPapersPage />;
      case 'scan':
        return <ScanAnswerSheetsPage />;
      case 'verification':
        return <VerificationCenterPage />;
      case 'participants':
        return (
          <ParticipantsPage
            onOpenParticipantDetails={(details) => {
              setParticipantDetails(details);
              setActivePage('participant-details');
            }}
          />
        );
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
        return <ReportsPage onNavigate={setActivePage} />;
      case 'manage-team':
        return admin?.role === 'SUPER_ADMIN' ? (
          <ManageTeamPage />
        ) : (
          <DashboardPage onNavigate={setActivePage} />
        );
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage onNavigate={setActivePage} />;
    }
  };

  return (
    <Layout activePage={activePage} onNavigate={setActivePage} health={health}>
      {renderPage()}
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
