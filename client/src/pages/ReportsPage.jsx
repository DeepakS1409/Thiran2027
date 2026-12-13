import { useEffect, useState } from 'react';
import { History, FileBarChart, FileText, FileSpreadsheet } from 'lucide-react';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { api } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export default function ReportsPage({ onNavigate }) {
  const { admin } = useAuth();
  const toast = useToast();
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const isSuperAdmin = admin?.role === 'SUPER_ADMIN';

  useEffect(() => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }
    api
      .get('/settings/audit-logs')
      .then((res) => setLogs(res.logs || []))
      .catch((err) => toast.error(err.message))
      .finally(() => setLoading(false));
  }, [isSuperAdmin, toast]);

  const exportAttendanceReport = async () => {
    try {
      const [partRes, distRes] = await Promise.all([
        api.get('/participants'),
        api.get('/distributions'),
      ]);
      const participants = partRes.participants || [];
      const assignments = distRes.assignments || [];
      if (participants.length === 0) return toast.warning('No participants registered.');

      const assignMap = new Map(assignments.map((a) => [`${a.registerNumber}-R${a.round}`, a]));
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      doc.setFontSize(15);
      doc.text('THIRAN 2027 – Participant Attendance Report', 14, 15);
      doc.setFontSize(9.5);
      doc.text('Sri Eshwar College of Engineering (SECE)', 14, 21);

      autoTable(doc, {
        startY: 26,
        head: [['S.No', 'Reg No', 'Name', 'College', 'Dept', 'R1 Present', 'R2 Present']],
        body: participants.map((p, i) => [
          i + 1,
          p.registerNumber,
          p.name,
          p.college,
          p.department,
          assignMap.get(`${p.registerNumber}-R1`)?.present ? 'Present' : 'Absent/NA',
          assignMap.get(`${p.registerNumber}-R2`)?.present ? 'Present' : p.qualifiedForRound2 ? 'Absent' : '-',
        ]),
      });

      doc.save('THIRAN_2027_Participant_Attendance_Report.pdf');
      toast.success('Exported Participant Attendance Report (PDF).');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const exportDistributionReport = async () => {
    try {
      const res = await api.get('/distributions');
      const assignments = res.assignments || [];
      if (assignments.length === 0) return toast.warning('No paper assignments recorded.');

      const ws = XLSX.utils.json_to_sheet(
        assignments.map((a) => ({
          'Register No': a.registerNumber,
          Name: a.participantName,
          College: a.college,
          Department: a.department,
          Round: `Round ${a.round}`,
          'Question ID': a.questionId,
          Printed: a.printed ? 'Yes' : 'No',
          Distributed: a.distributed ? 'Yes' : 'No',
          Present: a.present ? 'Yes' : 'No',
        }))
      );
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Paper Distribution');
      XLSX.writeFile(wb, 'THIRAN_2027_Paper_Distribution_Report.xlsx');
      toast.success('Exported Paper Distribution Report (Excel).');
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-violet-600/15 text-violet-600 dark:text-violet-400 flex items-center justify-center">
            <FileBarChart className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Competition Exports &amp; Audit Trail
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Generate attendance, paper distribution, and official results reports.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={exportAttendanceReport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
          >
            <FileText className="w-3.5 h-3.5" /> Attendance Report (PDF)
          </button>
          <button
            onClick={exportDistributionReport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Paper Distribution (Excel)
          </button>
          <button
            onClick={() => onNavigate('results')}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
          >
            Results &amp; Leaderboard
          </button>
        </div>
      </div>

      {isSuperAdmin && (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center gap-2 mb-4">
            <History className="w-4.5 h-4.5 text-blue-600 dark:text-cyan-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Audit Logs (Manual Corrections, Evaluations &amp; Sessions)
            </h3>
          </div>

        {loading ? (
          <div className="py-8 text-center text-sm text-slate-500">Loading audit logs...</div>
        ) : logs.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500">No audit events recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                <tr>
                  <th className="pb-2.5 font-medium">Timestamp</th>
                  <th className="pb-2.5 font-medium">Action</th>
                  <th className="pb-2.5 font-medium">Entity</th>
                  <th className="pb-2.5 font-medium">Admin</th>
                  <th className="pb-2.5 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {logs.map((log) => (
                  <tr key={log._id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 text-xs text-slate-500 whitespace-nowrap">
                      {new Date(log.timestamp || log.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 font-mono-code text-xs font-semibold text-blue-600 dark:text-cyan-400">
                      {log.action}
                    </td>
                    <td className="py-2.5 text-xs">{log.entityId}</td>
                    <td className="py-2.5 text-xs">{log.adminEmail}</td>
                    <td className="py-2.5 text-xs text-slate-500 max-w-xs truncate">
                      {JSON.stringify(log.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        </div>
      )}
    </div>
  );
}
