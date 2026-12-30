import { useState } from 'react';
import {
  LayoutDashboard,
  Grid3X3,
  Layers,
  Database,
  Sparkles,
  Printer,
  ScanLine,
  Users,
  Trophy,
  FileBarChart,
  Settings,
  Radio,
  ClipboardList,
  Sun,
  Moon,
  LogOut,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
  ShieldCheck,
  UserCog,
  QrCode,
  Award,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';

export const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'control', label: 'Competition Control', icon: Radio },
  { id: 'round1', label: 'Round 1 – Easy Sudoku', icon: Grid3X3 },
  { id: 'round2', label: 'Round 2 – Medium Sudoku', icon: Layers },
  { id: 'round3', label: 'Round 3 – Tie Breaker', icon: Award },
  { id: 'question-bank', label: 'Question Bank', icon: Database },
  { id: 'generate', label: 'Generate Questions', icon: Sparkles },
  { id: 'print', label: 'Print Question Papers', icon: Printer },
  { id: 'distribution', label: 'Paper Distribution', icon: ClipboardList },
  { id: 'scan', label: 'Scan Answer Sheets', icon: ScanLine },
  { id: 'verification', label: 'Verification Center', icon: ShieldCheck },
  { id: 'participants', label: 'Participants', icon: Users },
  { id: 'qr-scanner', label: 'QR Scanner', icon: QrCode },
  { id: 'results', label: 'Results & Leaderboard', icon: Trophy },
  { id: 'reports', label: 'Reports', icon: FileBarChart },
  { id: 'manage-team', label: 'Manage Team', icon: UserCog, superAdminOnly: true },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function Layout({ activePage, onNavigate, health, children }) {
  const dbMode = health?.dbMode || 'local-json';
  const apiOnline = health?.apiOnline !== false;
  const dbStatus = health?.dbStatus || dbMode;
  const { theme, toggleTheme } = useTheme();
  const { admin, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const currentNav = NAV_ITEMS.find((n) => n.id === activePage) || NAV_ITEMS[0];

  const handleNav = (id) => {
    onNavigate(id);
    setMobileOpen(false);
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen flex flex-col bg-white dark:bg-[#0F172A] border-r border-slate-200 dark:border-slate-800/80 transition-all duration-200 w-[82vw] max-w-[17rem] ${
          collapsed ? 'lg:w-20' : 'lg:w-68'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        {/* Brand */}
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800/80 shrink-0">
          <div className="flex items-center gap-3 overflow-hidden">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 via-violet-600 to-cyan-500 flex items-center justify-center text-white font-bold shadow-md shadow-blue-600/20 shrink-0">
              T
            </div>
            {!collapsed && (
              <div className="truncate">
                <div className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
                  THIRAN 2027
                </div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                  SECE Sudoku Suite
                </div>
              </div>
            )}
          </div>
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="hidden lg:flex p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
          <button
            onClick={() => setMobileOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-1">
          {NAV_ITEMS.filter((item) => !item.superAdminOnly || admin?.role === 'SUPER_ADMIN').map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleNav(item.id)}
                title={collapsed ? item.label : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                  active
                    ? 'bg-gradient-to-r from-blue-600/15 via-violet-600/10 to-cyan-500/10 text-blue-700 dark:text-cyan-300 border border-blue-500/20 dark:border-cyan-400/20 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon
                  className={`w-4.5 h-4.5 shrink-0 ${
                    active ? 'text-blue-600 dark:text-cyan-400' : ''
                  }`}
                />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        {/* Footer / Admin */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800/80 shrink-0">
          {!collapsed && (
            <div className="mb-2.5 px-2.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800/60 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-blue-600/15 dark:bg-cyan-500/15 text-blue-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold truncate text-slate-900 dark:text-white">
                  {admin?.name || 'Coordinator'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {admin?.role || 'STAFF'} • {admin?.email || ''}
                </div>
              </div>
            </div>
          )}
          <button
            onClick={logout}
            title="Sign Out"
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-sm font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!collapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 flex items-center justify-between bg-white/85 dark:bg-[#0F172A]/85 backdrop-blur-md border-b border-slate-200 dark:border-slate-800/80">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate">
                {currentNav.label}
              </h1>
              <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400">
                Sri Eshwar College of Engineering (SECE) • THIRAN Competition Portal
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
                apiOnline
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${apiOnline ? 'bg-emerald-500' : 'bg-rose-500'}`} />
              {apiOnline ? 'API Online' : 'API Unreachable'}
            </span>

            <span
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
                dbStatus === 'disconnected'
                  ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                  : dbMode === 'mongodb-atlas'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  dbStatus === 'disconnected'
                    ? 'bg-rose-500'
                    : dbMode === 'mongodb-atlas'
                      ? 'bg-emerald-500'
                      : 'bg-amber-500'
                }`}
              />
              {dbStatus === 'disconnected'
                ? 'DB Disconnected'
                : dbMode === 'mongodb-atlas'
                  ? 'MongoDB Atlas'
                  : 'Local Store'}
            </span>

            <button
              onClick={() => handleNav('qr-scanner')}
              className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shrink-0"
              title="Open QR Scanner"
            >
              <QrCode className="w-4 h-4" />
              <span className="hidden min-[375px]:inline">QR</span>
            </button>

            <button
              onClick={toggleTheme}
              className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Mode`}
            >
              {theme === 'dark' ? <Sun className="w-4.5 h-4.5 text-amber-400" /> : <Moon className="w-4.5 h-4.5 text-slate-700" />}
            </button>
          </div>
        </header>

        {/* Mobile Quick Nav Strip for QR Scanner & Rounds */}
        <div className="lg:hidden flex items-center gap-1.5 px-3 py-2 bg-white/90 dark:bg-[#0F172A]/90 border-b border-slate-200 dark:border-slate-800/80 overflow-x-auto">
          {[
            { id: 'dashboard', label: 'Home' },
            { id: 'qr-scanner', label: 'QR Scan' },
            { id: 'round1', label: 'Round 1' },
            { id: 'round2', label: 'Round 2' },
            { id: 'round3', label: 'Round 3' },
            { id: 'scan', label: 'Scan Sheet' },
            { id: 'results', label: 'Results' },
          ].map((quick) => {
            const isAct = activePage === quick.id;
            return (
              <button
                key={quick.id}
                type="button"
                onClick={() => handleNav(quick.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  isAct
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {quick.label}
              </button>
            );
          })}
        </div>

        {/* Page Body */}
        <main className="flex-1 p-3 sm:p-6 max-w-7xl w-full mx-auto min-w-0">{children}</main>
      </div>
    </div>
  );
}
