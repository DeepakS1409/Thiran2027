import { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  CheckCheck,
  RefreshCw,
  Eye,
  Save,
  History,
  FileWarning,
  Trash2,
} from 'lucide-react';
import { api, fetchProtectedImageUrl } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import SudokuGrid from '../components/SudokuGrid';
import ConfirmDialog from '../components/ConfirmDialog';

export default function VerificationCenterPage() {
  const { admin } = useAuth();
  const isSuperAdmin = admin?.role === 'SUPER_ADMIN';
  const toast = useToast();
  const [tab, setTab] = useState('workspace'); // 'workspace' | 'checks' | 'approval'
  const [submissions, setSubmissions] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState(null);
  const [editedGrid, setEditedGrid] = useState(null);
  const [scanPreviewUrl, setScanPreviewUrl] = useState('');
  const [showKey, setShowKey] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const [checks, setChecks] = useState(null);
  const [leaderboard, setLeaderboard] = useState([]);

  const loadAll = useCallback(async () => {
    try {
      const [subRes, chkRes, lbRes] = await Promise.all([
        api.get('/verification/submissions'),
        api.get('/verification/checks'),
        api.get('/evaluations/leaderboard'),
      ]);
      const subs = subRes.submissions || [];
      setSubmissions(subs);
      setChecks(chkRes);
      setLeaderboard(lbRes.leaderboard || []);
      if (!selectedId && subs.length > 0) {
        setSelectedId(subs[0]._id);
      }
    } catch (err) {
      toast.error(err.message);
    }
  }, [selectedId, toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let activeUrl = '';
    api
      .get(`/verification/submissions/${selectedId}`)
      .then(async (res) => {
        setDetail(res);
        setEditedGrid(res.submission.recognizedGrid.map((r) => [...r]));
        if (res.submission.scanImageUrl) {
          activeUrl = await fetchProtectedImageUrl(res.submission.scanImageUrl);
          setScanPreviewUrl(activeUrl);
        } else {
          setScanPreviewUrl('');
        }
      })
      .catch((err) => toast.error(err.message));

    return () => {
      if (activeUrl) URL.revokeObjectURL(activeUrl);
    };
  }, [selectedId, toast]);

  const handleCellChange = (r, c, val) => {
    setEditedGrid((prev) =>
      prev.map((row, ri) => (ri === r ? row.map((v, ci) => (ci === c ? val : v)) : row))
    );
  };

  const handleSaveAndReevaluate = async () => {
    if (!detail || !editedGrid) return;
    setSaving(true);
    try {
      const corr = await api.put(`/submissions/${detail.submission._id}/correct`, {
        recognizedGrid: editedGrid,
        verify: true,
      });
      await api.post(`/evaluations/evaluate/${detail.submission._id}`, { forceFinalize: true });
      toast.success(
        `Saved ${corr.cellsChanged} correction(s) to audit log and re-evaluated.`
      );
      const refreshed = await api.get(`/verification/submissions/${detail.submission._id}`);
      setDetail(refreshed);
      loadAll();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async (evalId, current) => {
    try {
      await api.put(`/evaluations/${evalId}/approve`, { approved: !current });
      toast.success(!current ? 'Result approved for publishing.' : 'Approval revoked.');
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleApproveAll = async () => {
    try {
      const res = await api.post('/evaluations/approve-all', {});
      toast.success(res.message);
      loadAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await api.delete(`/verification/submissions/${deleteTarget._id}`);
      toast.success(res.message || 'Verification record deleted.');
      const deletedId = deleteTarget._id;
      setDeleteTarget(null);
      if (selectedId === deletedId) {
        setDetail(null);
        setEditedGrid(null);
        setScanPreviewUrl('');
        const remaining = submissions.filter((s) => s._id !== deletedId);
        setSelectedId(remaining.length > 0 ? remaining[0]._id : '');
      }
      await loadAll();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDeleting(false);
    }
  };

  const avgConfidence = detail?.submission?.confidenceGrid
    ? Math.round(
        detail.submission.confidenceGrid.flat().reduce((a, b) => a + b, 0) / 81
      )
    : 100;

  return (
    <div className="space-y-5">
      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-3">
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setTab('workspace')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
              tab === 'workspace'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            Smart Verification Workspace
          </button>
          <button
            onClick={() => setTab('checks')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              tab === 'checks'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            Pre-Publish Integrity Checks
            {checks?.summary?.totalIssues > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-500 text-white">
                {checks.summary.totalIssues}
              </span>
            )}
          </button>
          <button
            onClick={() => setTab('approval')}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
              tab === 'approval'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            Result Approval Workflow
          </button>
        </div>

        <button
          onClick={loadAll}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {/* TAB 1: SMART VERIFICATION WORKSPACE */}
      {tab === 'workspace' && (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
          {/* Submission Selector */}
          <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4 space-y-2 max-h-[75vh] overflow-y-auto">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
              Submissions ({submissions.length})
            </h3>
            {submissions.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No submissions yet.</p>
            ) : (
              submissions.map((s) => (
                <div
                  key={s._id}
                  className={`flex items-start gap-2 p-3 rounded-xl border text-xs transition-all ${
                    selectedId === s._id
                      ? 'bg-blue-600/10 border-blue-500/40 text-blue-700 dark:text-cyan-300'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedId(s._id)}
                    className="flex-1 min-w-0 text-left"
                  >
                    <div className="font-mono-code font-bold">{s.registerNumber}</div>
                    <div className="truncate font-medium text-slate-800 dark:text-slate-200">
                      {s.participantName}
                    </div>
                    <div className="flex items-center justify-between mt-1 text-[11px] text-slate-500">
                      <span>{s.questionId}</span>
                      <span>{s.evaluation ? `${s.evaluation.score}/81` : s.status}</span>
                    </div>
                  </button>
                  {isSuperAdmin && (
                    <button
                      type="button"
                      title="Delete verification record"
                      aria-label={`Delete ${s.participantName} (${s.registerNumber})`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteTarget({
                          _id: s._id,
                          participantName: s.participantName,
                          registerNumber: s.registerNumber,
                          round: s.round,
                        });
                      }}
                      className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 hover:text-rose-600 transition-colors shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Side-by-Side Comparison */}
          <div className="lg:col-span-3 space-y-5">
            {!detail ? (
              <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-12 text-center text-sm text-slate-500">
                Select a submission on the left to inspect side-by-side.
              </div>
            ) : (
              <>
                {/* Header Summary */}
                <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-code font-bold text-blue-600 dark:text-cyan-400">
                        {detail.submission.registerNumber}
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {detail.submission.participantName}
                      </span>
                      <span className="text-xs text-slate-500">
                        ({detail.submission.college} • {detail.submission.department})
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-3">
                      <span>Question: <strong className="font-mono-code">{detail.submission.questionId}</strong></span>
                      <span>Round: <strong>{detail.submission.round}</strong></span>
                      <span>Avg OCR Confidence: <strong>{avgConfidence}%</strong></span>
                      {detail.evaluation && (
                        <span>Score: <strong className="text-emerald-600 dark:text-emerald-400">{detail.evaluation.score}/{detail.evaluation.maxScore}</strong></span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setShowKey((k) => !k)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                    >
                      <Eye className="w-3.5 h-3.5" /> {showKey ? 'Hide Answer Key' : 'Show Answer Key'}
                    </button>
                    <button
                      disabled={saving}
                      onClick={handleSaveAndReevaluate}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save Correction & Re-Evaluate'}
                    </button>
                    {isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteTarget({
                            _id: detail.submission._id,
                            participantName: detail.submission.participantName,
                            registerNumber: detail.submission.registerNumber,
                            round: detail.submission.round,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-semibold"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete
                      </button>
                    )}
                  </div>
                </div>

                {/* Color Legend */}
                <div className="flex flex-wrap gap-3 text-xs">
                  <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-emerald-400/60" /> Correct</span>
                  <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-rose-400/60" /> Incorrect</span>
                  <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-slate-300 dark:bg-slate-700" /> Unanswered</span>
                  <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-amber-400/70" /> Uncertain OCR</span>
                </div>

                {/* 3-Panel Comparison */}
                <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                  {/* Original Scan */}
                  <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
                    <h4 className="text-xs font-bold text-slate-500 uppercase mb-3">
                      Original Scanned Sheet
                    </h4>
                    {scanPreviewUrl ? (
                      <img
                        src={scanPreviewUrl}
                        alt="Scanned Answer Sheet"
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 object-contain max-h-80"
                      />
                    ) : (
                      <div className="h-64 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 flex items-center justify-center text-xs text-slate-400 text-center p-4">
                        No scan image stored for this submission.
                      </div>
                    )}
                  </div>

                  {/* Recognized Grid (Editable) */}
                  <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4 flex flex-col items-center">
                    <h4 className="text-xs font-bold text-slate-500 uppercase mb-3 self-start">
                      Recognized Grid (Editable)
                    </h4>
                    <SudokuGrid
                      puzzle={detail.question?.puzzle}
                      values={editedGrid}
                      confidenceGrid={detail.submission.confidenceGrid}
                      lowConfidenceThreshold={detail.lowConfidenceThreshold}
                      cellStatusGrid={detail.cellComparison}
                      editable={true}
                      compact={true}
                      onChangeCell={handleCellChange}
                    />
                  </div>

                  {/* Official Answer Key */}
                  {showKey && detail.officialAnswerKey && (
                    <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4 flex flex-col items-center">
                      <h4 className="text-xs font-bold text-emerald-600 dark:text-emerald-400 uppercase mb-3 self-start">
                        Official Answer Key
                      </h4>
                      <SudokuGrid
                        puzzle={detail.question?.puzzle}
                        values={detail.officialAnswerKey}
                        compact={true}
                      />
                    </div>
                  )}
                </div>

                {/* Submission Audit Trail */}
                <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <History className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
                    <h4 className="text-xs font-bold uppercase text-slate-500">
                      Correction &amp; Audit History
                    </h4>
                  </div>
                  {detail.auditHistory.length === 0 ? (
                    <p className="text-xs text-slate-400">No audit entries for this submission.</p>
                  ) : (
                    <div className="space-y-1.5 text-xs">
                      {detail.auditHistory.map((log) => (
                        <div key={log._id} className="flex justify-between text-slate-600 dark:text-slate-300">
                          <span>
                            <strong className="font-mono-code text-blue-600 dark:text-cyan-400">{log.action}</strong>{' '}
                            by {log.adminEmail} — {JSON.stringify(log.details)}
                          </span>
                          <span className="text-slate-400">
                            {new Date(log.timestamp || log.createdAt).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PRE-PUBLISH INTEGRITY CHECKS */}
      {tab === 'checks' && checks && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            { title: 'Duplicate Participants', items: checks.checks.duplicateParticipants, desc: 'Matching Name + College + Department' },
            { title: 'Duplicate Submissions', items: checks.checks.duplicateSubmissions, desc: 'Multiple submissions for same Register No & Round' },
            { title: 'Missing Evaluations', items: checks.checks.missingEvaluations, desc: 'Submissions not yet evaluated' },
            { title: 'Identical Scan Images (Review)', items: checks.checks.identicalScanImages, desc: 'Identical image files — verify for accidental double upload' },
            { title: 'Manually Corrected Answers', items: checks.checks.manuallyCorrected, desc: 'Submissions edited by coordinator (audit-logged)', info: true },
            { title: 'Incomplete Participant Info', items: checks.checks.incompleteParticipants, desc: 'Missing or generic college/department/name' },
          ].map((box) => (
            <div
              key={box.title}
              className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5"
            >
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  {box.items.length === 0 ? (
                    <CheckCircle2 className="w-4.5 h-4.5 text-emerald-500" />
                  ) : box.info ? (
                    <FileWarning className="w-4.5 h-4.5 text-blue-500" />
                  ) : (
                    <AlertTriangle className="w-4.5 h-4.5 text-amber-500" />
                  )}
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">{box.title}</h4>
                </div>
                <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800">
                  {box.items.length}
                </span>
              </div>
              <p className="text-xs text-slate-500 mb-3">{box.desc}</p>
              {box.items.length === 0 ? (
                <p className="text-xs text-emerald-600 dark:text-emerald-400">No issues detected.</p>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
                  {box.items.map((it, i) => (
                    <div key={i} className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900 font-mono-code text-[11px] truncate">
                      {JSON.stringify(it)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* TAB 3: RESULT APPROVAL WORKFLOW */}
      {tab === 'approval' && (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-blue-600 dark:text-cyan-400" />
                Result Approval Workflow
              </h3>
              <p className="text-xs text-slate-500">
                Review and approve evaluated results before final publication.
              </p>
            </div>
            <button
              onClick={handleApproveAll}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              <CheckCheck className="w-4 h-4" /> Approve All Results
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                <tr>
                  <th className="pb-2.5 font-medium">Rank</th>
                  <th className="pb-2.5 font-medium">Register No.</th>
                  <th className="pb-2.5 font-medium">Name</th>
                  <th className="pb-2.5 font-medium">Round</th>
                  <th className="pb-2.5 font-medium">Score</th>
                  <th className="pb-2.5 font-medium text-right">Approval</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {leaderboard.map((r) => (
                  <tr key={r._id}>
                    <td className="py-2.5 font-bold">#{r.rank}</td>
                    <td className="py-2.5 font-mono-code text-xs text-blue-600 dark:text-cyan-400">
                      {r.registerNumber}
                    </td>
                    <td className="py-2.5">{r.participantName}</td>
                    <td className="py-2.5 text-xs">Round {r.round}</td>
                    <td className="py-2.5 font-bold">{r.score}/{r.maxScore}</td>
                    <td className="py-2.5 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          onClick={() => handleApprove(r._id, r.approvedForPublish)}
                          className={`px-3 py-1 rounded-full text-xs font-semibold ${
                            r.approvedForPublish
                              ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                              : 'bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {r.approvedForPublish ? 'Approved' : 'Approve'}
                        </button>
                        {isSuperAdmin && r.submissionId && (
                          <button
                            type="button"
                            title="Delete verification record"
                            aria-label={`Delete ${r.participantName} (${r.registerNumber})`}
                            onClick={() =>
                              setDeleteTarget({
                                _id: r.submissionId,
                                participantName: r.participantName,
                                registerNumber: r.registerNumber,
                                round: r.round,
                              })
                            }
                            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 hover:text-rose-600 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Verification Record"
        message={
          deleteTarget
            ? `Permanently delete the submission for ${deleteTarget.participantName} (Register No: ${deleteTarget.registerNumber}, Round ${deleteTarget.round})? Associated result and leaderboard data will also be permanently deleted. This action cannot be undone.`
            : ''
        }
        confirmLabel={deleting ? 'Deleting...' : 'Delete Permanently'}
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
