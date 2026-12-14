import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, FileText, Eye, PenTool, Mail, RefreshCw, Send } from 'lucide-react';
import {
  DocumentTrackingRow,
  fetchDocumentsAll,
} from '../../services/cloudDocsService';
import { getSentDocMeta, SentDocType } from '../../services/sentDocsService';
import { sendMailRequest } from '../../services/mailService';

/**
 * Admin reports panel: live document stats straight from the cloud (the same
 * table the public pages update), a per-client breakdown and an optional
 * email summary sent through the local SMTP middleware to the HR mailbox.
 */

const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  sent: 'Sent',
  viewed: 'Viewed',
  signed: 'Signed',
};

const STATUS_PILL: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600 border-slate-200',
  sent: 'bg-orange-100 text-orange-700 border-orange-200',
  viewed: 'bg-amber-100 text-amber-700 border-amber-200',
  signed: 'bg-emerald-100 text-emerald-700 border-emerald-200',
};

const daysAgoIso = (days: number): string => new Date(Date.now() - days * 86400000).toISOString();

const StatTile: React.FC<{ icon: React.ReactNode; label: string; value: number | string; tint: string }> = ({ icon, label, value, tint }) => (
  <div className="bg-white rounded-2xl border border-slate-200 shadow-sm px-5 py-4 flex items-center gap-3">
    <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${tint}`}>{icon}</div>
    <div>
      <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">{label}</p>
      <p className="text-2xl font-extrabold text-slate-800 tabular-nums leading-tight">{value}</p>
    </div>
  </div>
);

export interface ReportsPanelProps {
  /** Where the email summary is delivered (HR mailbox). */
  reportEmail: string;
}

export const ReportsPanel: React.FC<ReportsPanelProps> = ({ reportEmail }) => {
  const [rows, setRows] = useState<DocumentTrackingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mailing, setMailing] = useState(false);
  const [mailResult, setMailResult] = useState<{ ok: boolean; message: string } | null>(null);

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    const data = await fetchDocumentsAll();
    if (data.length === 0) {
      setLoadError('No documents found in cloud storage. Documents appear here once they are created and synced.');
    }
    setRows(data);
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  const stats = useMemo(() => {
    const weekStart = daysAgoIso(7);
    return {
      total: rows.length,
      sent: rows.filter(d => d.status !== 'draft').length,
      viewed: rows.filter(d => d.status === 'viewed' || d.status === 'signed').length,
      signed: rows.filter(d => d.status === 'signed').length,
      views: rows.reduce((sum, d) => sum + (d.view_count ?? 0), 0),
      newThisWeek: rows.filter(d => d.created_at && d.created_at >= weekStart).length,
      signedThisWeek: rows.filter(d => d.signed_at && d.signed_at >= weekStart).length,
    };
  }, [rows]);

  const byClient = useMemo(() => {
    const map = new Map<string, DocumentTrackingRow[]>();
    for (const row of rows) {
      const key = row.client_email || row.client_name || 'Unknown';
      map.set(key, [...(map.get(key) ?? []), row]);
    }
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [rows]);

  const buildReportHtml = (): string => {
    const rowsHtml = byClient
      .map(([email, docs]) => {
        const views = docs.reduce((s, d) => s + (d.view_count ?? 0), 0);
        const signed = docs.filter(d => d.status === 'signed').length;
        return `<tr>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;font-weight:bold;">${docs[0]?.client_name || '-'}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;">${email}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;">${docs.length}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;">${views}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center;">${signed}</td>
        </tr>`;
      })
      .join('');
    return `
      <div style="font-family:Arial,sans-serif;max-width:660px;margin:0 auto;background:#f5f5f5;padding:24px;">
        <div style="background:#ea580c;border-radius:12px 12px 0 0;padding:20px 24px;">
          <p style="margin:0 0 4px;color:#ffedd5;font-size:12px;font-weight:bold;letter-spacing:0.5px;">Seamless Global DocSign</p>
          <h1 style="margin:0;color:#ffffff;font-size:20px;">Document Report</h1>
        </div>
        <div style="background:#ffffff;border:1px solid #e5e5e5;border-top:0;padding:24px;">
          <p style="margin:0 0 6px;">Report generated on ${new Date().toLocaleString()}.</p>
          <p style="margin:0 0 18px;">Last 7 days: <strong>${stats.newThisWeek}</strong> new document(s), <strong>${stats.signedThisWeek}</strong> signed.</p>
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead><tr>
              <th style="text-align:left;padding:8px 12px;background:#fff7ed;border-bottom:2px solid #fed7aa;">Client</th>
              <th style="text-align:left;padding:8px 12px;background:#fff7ed;border-bottom:2px solid #fed7aa;">Email</th>
              <th style="padding:8px 12px;background:#fff7ed;border-bottom:2px solid #fed7aa;">Docs</th>
              <th style="padding:8px 12px;background:#fff7ed;border-bottom:2px solid #fed7aa;">Views</th>
              <th style="padding:8px 12px;background:#fff7ed;border-bottom:2px solid #fed7aa;">Signed</th>
            </tr></thead>
            <tbody>${rowsHtml || '<tr><td colspan="5" style="padding:12px;">No documents yet.</td></tr>'}</tbody>
          </table>
          <p style="margin:18px 0 0;font-size:12px;color:#888;">Totals: ${stats.total} document(s), ${stats.views} view(s), ${stats.signed} signed.</p>
          <p style="margin:14px 0 0;font-size:13px;"><strong>Seamless Global LLC</strong></p>
        </div>
      </div>`;
  };

  const handleEmailReport = async () => {
    setMailing(true);
    setMailResult(null);
    const error = await sendMailRequest({
      to: reportEmail,
      subject: `Document Report - ${new Date().toLocaleDateString()}`,
      html: buildReportHtml(),
    });
    setMailResult(error
      ? { ok: false, message: error }
      : { ok: true, message: `Report emailed to ${reportEmail}.` });
    setMailing(false);
  };

  return (
    <div className="flex-1 overflow-auto bg-[#fff8f3]">
      <div className="max-w-5xl w-full mx-auto px-6 py-7">
        <div className="flex items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-[22px] font-extrabold text-slate-900 tracking-tight">Reports</h1>
            <p className="mt-0.5 text-[13px] text-slate-500">Live document activity from cloud storage.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void load()}
              disabled={loading}
              data-testid="reports-refresh"
              className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-600 text-sm font-bold hover:border-orange-300 transition-all flex items-center gap-2 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              onClick={() => void handleEmailReport()}
              disabled={mailing || rows.length === 0}
              data-testid="reports-email"
              title={`Email this report to ${reportEmail}`}
              className="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-bold shadow-sm transition-all flex items-center gap-2 disabled:opacity-50"
            >
              {mailing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Email report
            </button>
          </div>
        </div>

        {mailResult && (
          <div className={`mb-5 rounded-xl px-4 py-3 text-sm font-semibold border ${mailResult.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-rose-50 border-rose-200 text-rose-700'}`}>
            {mailResult.message}
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mb-6">
          <StatTile icon={<FileText className="w-5 h-5 text-orange-600" />} label="Documents" value={stats.total} tint="bg-orange-100" />
          <StatTile icon={<Eye className="w-5 h-5 text-amber-600" />} label="Total views" value={stats.views} tint="bg-amber-100" />
          <StatTile icon={<PenTool className="w-5 h-5 text-emerald-600" />} label="Signed" value={stats.signed} tint="bg-emerald-100" />
          <StatTile icon={<BarChart3 className="w-5 h-5 text-slate-600" />} label="New this week" value={stats.newThisWeek} tint="bg-slate-100" />
        </div>

        {loading ? (
          <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-10 text-center">
            <div className="w-8 h-8 border-2 border-orange-500 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="mt-3 text-sm text-slate-500 font-medium">Loading report data…</p>
          </div>
        ) : loadError && rows.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm px-6 py-14 text-center">
            <BarChart3 className="w-10 h-10 text-slate-300 mx-auto mb-4" />
            <p className="text-sm text-slate-500">{loadError}</p>
          </div>
        ) : (
          <>
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden mb-6">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400 px-5 pt-4">All documents</p>
              <div className="px-2 pb-2 pt-2">
                {rows.slice(0, 50).map(row => (
                  <div key={row.id} className="flex items-center gap-3 px-3 py-2.5 border-b border-slate-100 last:border-0">
                    <div className="flex-1 min-w-0">
                      <p className="text-[13px] font-semibold text-slate-700 truncate">
                        {getSentDocMeta(row.type as SentDocType).label}
                        <span className="text-slate-400 font-normal"> — {row.client_name || '-'}</span>
                      </p>
                      <p className="text-xs text-slate-400 truncate">{row.client_email || '-'}</p>
                    </div>
                    <span className="text-xs text-slate-500 tabular-nums shrink-0">
                      {row.view_count ?? 0} view{(row.view_count ?? 0) === 1 ? '' : 's'}
                    </span>
                    <span className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full border shrink-0 ${STATUS_PILL[row.status] ?? STATUS_PILL.draft}`}>
                      <span className="w-1.5 h-1.5 rounded-full bg-current" />
                      {STATUS_LABELS[row.status] ?? row.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400 px-5 pt-4">By client</p>
              <div className="px-5 pb-5 pt-2">
                {byClient.slice(0, 20).map(([email, docs]) => {
                  const views = docs.reduce((s, d) => s + (d.view_count ?? 0), 0);
                  const signed = docs.filter(d => d.status === 'signed').length;
                  return (
                    <div key={email} className="flex items-center gap-3 py-2.5 border-b border-slate-100 last:border-0">
                      <Mail className="w-4 h-4 text-orange-400 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-[13px] font-semibold text-slate-700 truncate">{docs[0]?.client_name || 'Unknown'}</p>
                        <p className="text-xs text-slate-400 truncate">{email}</p>
                      </div>
                      <p className="text-xs text-slate-500 shrink-0 tabular-nums">
                        {docs.length} doc{docs.length !== 1 ? 's' : ''} · {views} view{views !== 1 ? 's' : ''} · {signed} signed
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
