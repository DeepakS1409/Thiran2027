import { useEffect, useState } from 'react';
import { Save, Database, Download, Upload, KeyRound, Eye, EyeOff, Trash2 } from 'lucide-react';
import { api } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { validatePasswordChange } from '../utils/passwordValidation';
import ConfirmDialog from '../components/ConfirmDialog';

export default function SettingsPage() {
  const { admin } = useAuth();
  const isSuperAdmin = admin?.role === 'SUPER_ADMIN';
  const toast = useToast();
  const [settings, setSettings] = useState(null);
  const [dbMode, setDbMode] = useState('');
  const [saving, setSaving] = useState(false);

  // Change Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState({ current: false, next: false, confirm: false });
  const [changingPass, setChangingPass] = useState(false);
  const [passFeedback, setPassFeedback] = useState({ type: '', text: '' });
  const [resetAudit, setResetAudit] = useState(null);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    api
      .get('/settings')
      .then((res) => {
        setSettings(res.settings);
        setDbMode(res.dbMode);
      })
      .catch((err) => toast.error(err.message));
  }, [toast]);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.put('/settings', settings);
      setSettings(res.settings);
      toast.success('Competition settings saved.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleExportBackup = async () => {
    try {
      const snapshot = await api.get('/backup/export');
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `THIRAN_2027_Backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Database backup downloaded.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleRestoreBackup = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api.post('/backup/restore', parsed);
      toast.success(res.message);
    } catch (err) {
      toast.error('Restore failed: ' + err.message);
    } finally {
      e.target.value = '';
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPassFeedback({ type: '', text: '' });

    const validationError = validatePasswordChange({
      currentPassword,
      newPassword,
      confirmPassword,
    });
    if (validationError) {
      setPassFeedback({ type: 'error', text: validationError });
      toast.error(validationError);
      return;
    }

    setChangingPass(true);
    try {
      const res = await api.post('/auth/change-password', {
        currentPassword,
        newPassword,
      });
      const msg = res.message || 'Password updated successfully.';
      setPassFeedback({ type: 'success', text: msg });
      toast.success(msg);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPass({ current: false, next: false, confirm: false });
    } catch (err) {
      setPassFeedback({ type: 'error', text: err.message });
      toast.error(err.message);
    } finally {
      setChangingPass(false);
    }
  };

  const handlePreviewReset = async () => {
    try {
      const audit = await api.get('/cleanup/competition-reset');
      setResetAudit(audit);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleConfirmReset = async () => {
    if (!resetAudit || resetting) return;
    setResetting(true);
    try {
      const res = await api.post('/cleanup/competition-reset', {
        confirmToken: 'RESET_ALL_COMPETITION_DATA',
      });
      toast.success(res.message);
      setResetAudit(null);
      const refreshed = await api.get('/settings');
      setSettings(refreshed.settings);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setResetting(false);
    }
  };

  if (!settings) {
    return <div className="p-8 text-sm text-slate-500">Loading settings...</div>;
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600/15 text-blue-600 dark:text-cyan-400 flex items-center justify-center">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Database Connection</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {dbMode === 'mongodb-atlas'
                ? 'Connected to MongoDB Atlas'
                : 'Using Local Persistent JSON Store (set MONGODB_URI in server/.env for MongoDB Atlas)'}
            </p>
          </div>
        </div>
        <span
          className={`px-3 py-1 rounded-full text-xs font-semibold ${
            dbMode === 'mongodb-atlas'
              ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
              : 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
          }`}
        >
          {dbMode}
        </span>
      </div>

      <form
        onSubmit={handleSave}
        className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-4"
      >
        <h3 className="text-base font-bold text-slate-900 dark:text-white">
          Evaluation &amp; Competition Configuration
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Competition Name</label>
            <input
              value={settings.competitionName || ''}
              onChange={(e) => setSettings({ ...settings, competitionName: e.target.value })}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">Institution</label>
            <input
              value={settings.institution || ''}
              onChange={(e) => setSettings({ ...settings, institution: e.target.value })}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">
              Marks per Correct Cell
            </label>
            <input
              type="number"
              step="0.5"
              min="0.5"
              value={settings.marksPerCorrectCell ?? 1}
              onChange={(e) =>
                setSettings({ ...settings, marksPerCorrectCell: Number(e.target.value) })
              }
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">
              Negative Marks per Incorrect Cell
            </label>
            <input
              type="number"
              step="0.25"
              min="0"
              value={settings.negativeMarksPerIncorrectCell ?? 0}
              onChange={(e) =>
                setSettings({ ...settings, negativeMarksPerIncorrectCell: Number(e.target.value) })
              }
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1">
              OCR Low-Confidence Threshold (%)
            </label>
            <input
              type="number"
              min="30"
              max="99"
              value={settings.lowConfidenceThreshold ?? 70}
              onChange={(e) =>
                setSettings({ ...settings, lowConfidenceThreshold: Number(e.target.value) })
              }
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>
          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(settings.allowDuplicateSubmissions)}
                onChange={(e) =>
                  setSettings({ ...settings, allowDuplicateSubmissions: e.target.checked })
                }
              />
              Allow duplicate submissions per participant/round
            </label>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </form>

      {/* Change Password */}
      <form
        onSubmit={handleChangePassword}
        className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-4"
      >
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-violet-600/15 text-violet-600 dark:text-violet-400 flex items-center justify-center">
            <KeyRound className="w-4.5 h-4.5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Change Password</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Update your coordinator account password (minimum 8 characters).
            </p>
          </div>
        </div>

        {passFeedback.text && (
          <div
            className={`p-3 rounded-xl text-xs font-medium border ${
              passFeedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
            }`}
          >
            {passFeedback.text}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[
            {
              label: 'Current Password',
              value: currentPassword,
              setter: setCurrentPassword,
              key: 'current',
              autoComplete: 'current-password',
            },
            {
              label: 'New Password',
              value: newPassword,
              setter: setNewPassword,
              key: 'next',
              autoComplete: 'new-password',
            },
            {
              label: 'Confirm New Password',
              value: confirmPassword,
              setter: setConfirmPassword,
              key: 'confirm',
              autoComplete: 'new-password',
            },
          ].map((field) => (
            <div key={field.key}>
              <label className="block text-xs font-medium text-slate-500 mb-1">
                {field.label}
              </label>
              <div className="relative">
                <input
                  type={showPass[field.key] ? 'text' : 'password'}
                  required
                  autoComplete={field.autoComplete}
                  value={field.value}
                  onChange={(e) => field.setter(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-3.5 pr-9 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
                <button
                  type="button"
                  onClick={() =>
                    setShowPass((prev) => ({ ...prev, [field.key]: !prev[field.key] }))
                  }
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  aria-label={`Toggle ${field.label} visibility`}
                >
                  {showPass[field.key] ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          ))}
        </div>

        <button
          type="submit"
          disabled={changingPass}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold disabled:opacity-50"
        >
          <KeyRound className="w-4 h-4" />
          {changingPass ? 'Updating Password...' : 'Update Password'}
        </button>
      </form>

      {/* Backup & Restore (SUPER_ADMIN only) */}
      {isSuperAdmin && (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-3">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Database Backup &amp; Restoration
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Export a full JSON snapshot of questions, answer keys, participants, submissions, and evaluations, or restore from a backup file.
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <button
              type="button"
              onClick={handleExportBackup}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              <Download className="w-4 h-4" /> Export Full Backup (JSON)
            </button>
            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700">
              <Upload className="w-4 h-4" /> Restore Backup (JSON)
              <input type="file" accept=".json,application/json" onChange={handleRestoreBackup} className="hidden" />
            </label>
          </div>
        </div>
      )}

      {/* Fresh Competition Data Reset (SUPER_ADMIN only) */}
      {isSuperAdmin && (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-rose-200 dark:border-rose-900/60 p-6 space-y-3">
          <h3 className="text-base font-bold text-rose-700 dark:text-rose-400">
            Fresh Competition Data Reset
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Permanently delete all questions, answer keys, participants, submissions, evaluations, paper assignments, sessions, and uploaded scan images. SUPER_ADMIN/STAFF accounts, settings, and audit logs are preserved.
          </p>
          <button
            type="button"
            onClick={handlePreviewReset}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
          >
            <Trash2 className="w-4 h-4" /> Preview &amp; Reset Competition Data
          </button>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(resetAudit)}
        title="Confirm Complete Competition Data Reset"
        message={
          resetAudit
            ? `Permanently delete ${resetAudit.totalToDelete} total competition record(s)? (Questions: ${resetAudit.counts.questions}, Answer Keys: ${resetAudit.counts.answerKeys}, Participants: ${resetAudit.counts.participants}, Submissions: ${resetAudit.counts.submissions}, Evaluations: ${resetAudit.counts.evaluations}, Paper Assignments: ${resetAudit.counts.paperAssignments}, Sessions: ${resetAudit.counts.sessions}, Scan Images: ${resetAudit.counts.uploadFiles}). Preserved: ${resetAudit.preservedCounts.admins} admin/staff account(s), settings, and ${resetAudit.preservedCounts.auditLogs} audit log(s).`
            : ''
        }
        confirmLabel={resetting ? 'Resetting...' : 'Delete Permanently'}
        variant="danger"
        onConfirm={handleConfirmReset}
        onCancel={() => {
          if (!resetting) setResetAudit(null);
        }}
      />
    </div>
  );
}
