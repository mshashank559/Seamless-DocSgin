import React, { useEffect, useMemo, useState } from 'react';
import { FileText, Check, Pencil, Search, Trash2, X, Download, ArrowRight, Link2, History, FileDown, Calendar } from 'lucide-react';
import {
  RecentDocumentRecord,
} from '../../services/historyService';
import {
  AuditEventRow,
  DocumentTrackingRow,
} from '../../services/cloudDocsService';
import {
  SENT_DOC_TYPES,
  SentDocumentRecord,
  SentDocType,
  SentStatus,
  getSentDocMeta,
} from '../../services/sentDocsService';

/** Live tracking data for one document, loaded from the cloud on demand. */
export interface TrackingInfo {
  doc: DocumentTrackingRow;
  events: AuditEventRow[];
}

const PAGE_SIZE = 5;

const STATUS_LABELS: Record<SentStatus, string> = {
  draft: 'Draft',
  sent: 'Sent',
  viewed: 'Viewed',
  signed: 'Signed',
};

const STATUS_PILL: Record<SentStatus, string> = {
  draft: 'bg-slate-100 text-slate-600 border-slate-200',
  sent: 'bg-orange-100 text-orange-700 border-orange-200',
  viewed: 'bg-amber-100 text-amber-700 border-amber-200',
  signed: 'bg-emerald-100 text-emerald-700 border-emerald-200',
};

const STATUS_FILTERS: { key: SentStatus | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'draft', label: 'Draft' },
  { key: 'sent', label: 'Sent' },
  { key: 'viewed', label: 'Viewed' },
  { key: 'signed', label: 'Signed' },
];

const TYPE_FILTERS: { key: SentDocType | 'all'; label: string }[] = [
  { key: 'all', label: 'All types' },
  ...SENT_DOC_TYPES.map(d => ({ key: d.type, label: d.shortLabel })),
];

const DATE_PRESETS: { key: 'all' | 'today' | '7d' | '30d' | 'custom'; label: string }[] = [
  { key: 'all', label: 'All time' },
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'custom', label: 'Custom' },
];

/** date-fns style relative time, e.g. "about 17 hours ago". */
function timeAgo(ts: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return 'less than a minute ago';
  const m = Math.floor(s / 60);
  if (m < 60) return m === 1 ? 'about 1 minute ago' : `about ${m} minutes ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return h === 1 ? 'about 1 hour ago' : `about ${h} hours ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return d === 1 ? 'about 1 day ago' : `about ${d} days ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return mo === 1 ? 'about 1 month ago' : `about ${mo} months ago`;
  const y = Math.floor(mo / 12);
  return y === 1 ? 'about 1 year ago' : `about ${y} years ago`;
}

const fmtDateTime = (iso: string | null): string => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
};

const EVENT_ICONS: Record<string, string> = {
  created: 'Created',
  sent: 'Emailed to client',
  viewed: 'Opened by client',
  signed: 'Signed by client',
};

/** Live status + audit-trail modal for one document. */
const TrackingModal: React.FC<{
  info: TrackingInfo;
  onClose: () => void;
}> = ({ info, onClose }) => {
  const { doc, events } = info;
  const lastViewed = [...events].reverse().find(e => e.event === 'viewed');
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[85vh] overflow-auto"
        onClick={e => e.stopPropagation()}
        data-testid="tracking-modal"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 sticky top-0 bg-white rounded-t-2xl">
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-slate-800 truncate">
              {getSentDocMeta(doc.type as SentDocType).label} — {doc.client_name || '—'}
            </p>
            <p className="text-xs text-slate-400">Live tracking from cloud storage</p>
          </div>
          <button onClick={onClose} data-testid="tracking-close" className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4">
          <div className="flex flex-wrap gap-x-6 gap-y-2 mb-4">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Status</p>
              <p className="text-sm font-bold text-slate-700 capitalize">{doc.status}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Views</p>
              <p className="text-sm font-bold text-slate-700 tabular-nums">{doc.view_count ?? 0}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Created</p>
              <p className="text-sm font-semibold text-slate-600">{fmtDateTime(doc.created_at)}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Emailed</p>
              <p className="text-sm font-semibold text-slate-600">{fmtDateTime(doc.sent_at)}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Last opened</p>
              <p className="text-sm font-semibold text-slate-600">{lastViewed ? fmtDateTime(lastViewed.created_at) : 'Not opened yet'}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Signed</p>
              <p className="text-sm font-semibold text-slate-600">{fmtDateTime(doc.signed_at)}</p>
            </div>
          </div>

          {doc.client_signature && (
            <div className="mb-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-1.5">Client signature</p>
              <img src={doc.client_signature} alt="Client signature" className="h-16 bg-white rounded-lg border border-slate-200" />
            </div>
          )}

          <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-2">Activity (audit trail)</p>
          {events.length === 0 ? (
            <p className="text-sm text-slate-400">No activity recorded yet.</p>
          ) : (
            <ol className="space-y-0">
              {events.map((e, i) => (
                <li key={e.id ?? i} className="flex gap-3">
                  <div className="flex flex-col items-center">
                    <span className="w-2 h-2 rounded-full bg-orange-500 mt-1.5 shrink-0" />
                    {i < events.length - 1 && <span className="w-px flex-1 bg-orange-200 my-1" />}
                  </div>
                  <div className="pb-4 min-w-0">
                    <p className="text-[13px] font-semibold text-slate-700">
                      {EVENT_ICONS[e.event] ?? e.event}
                      <span className="text-slate-400 font-normal"> — {e.actor || 'Unknown'}</span>
                    </p>
                    <p className="text-xs text-slate-400">{fmtDateTime(e.created_at)}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
};

const StatCard: React.FC<{ label: string; value: number; gradient: string }> = ({ label, value, gradient }) => (
  <div className={`rounded-2xl px-5 py-5 text-white shadow-lg shadow-orange-900/10 ${gradient}`}>
    <p className="text-sm font-semibold text-white/90">{label}</p>
    <p className="text-3xl font-extrabold mt-1 tabular-nums">{value}</p>
  </div>
);

export interface DocumentsDashboardProps {
  sentDocs: SentDocumentRecord[];
  recentDocs: RecentDocumentRecord[];
  isLoading: boolean;
  errorMessage: string | null;
  /** Staff accounts cannot delete documents. */
  canDelete: boolean;
  onDismissError: () => void;
  onNewDocument: () => void;
  onOpenSent: (record: SentDocumentRecord) => void;
  onDownloadSent: (record: SentDocumentRecord) => void;
  onCopyViewLink: (record: SentDocumentRecord) => Promise<string | null>;
  onDeleteSent: (id: string) => void;
  onFetchTracking: (id: string) => Promise<TrackingInfo | null>;
  onDownloadSignedPdf: (record: SentDocumentRecord) => void;
  onOpenRecent: (record: RecentDocumentRecord) => void;
  onRenameRecent: (docId: string, newName: string) => void;
  onRemoveRecent: (docId: string) => void;
}

export const DocumentsDashboard: React.FC<DocumentsDashboardProps> = ({
  sentDocs,
  recentDocs,
  isLoading,
  errorMessage,
  canDelete,
  onDismissError,
  onNewDocument,
  onOpenSent,
  onDownloadSent,
  onCopyViewLink,
  onDeleteSent,
  onFetchTracking,
  onDownloadSignedPdf,
  onOpenRecent,
  onRenameRecent,
  onRemoveRecent,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<SentStatus | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<SentDocType | 'all'>('all');
  const [datePreset, setDatePreset] = useState<'all' | 'today' | '7d' | '30d' | 'custom'>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // Uploads history rename state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // Live tracking modal (cloud row + audit trail)
  const [tracking, setTracking] = useState<TrackingInfo | null>(null);
  const [trackingLoadingId, setTrackingLoadingId] = useState<string | null>(null);

  const openTracking = async (id: string) => {
    setTrackingLoadingId(id);
    const info = await onFetchTracking(id);
    setTrackingLoadingId(null);
    if (info) setTracking(info);
  };

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, statusFilter, typeFilter, datePreset, customFrom, customTo]);

  const commitRename = (docId: string) => {
    const next = renameValue.trim();
    if (next) onRenameRecent(docId, next);
    setRenamingId(null);
  };

  const q = search.trim().toLowerCase();
  const dateRangeActive = datePreset !== 'all' && (datePreset !== 'custom' || customFrom !== '' || customTo !== '');
  const filtered = useMemo(() => sentDocs.filter(d => {
    const matchSearch = !q
      || d.clientName.toLowerCase().includes(q)
      || d.clientEmail.toLowerCase().includes(q)
      || d.clientCompany.toLowerCase().includes(q);
    const matchStatus = statusFilter === 'all' || d.status === statusFilter;
    const matchType = typeFilter === 'all' || d.docType === typeFilter;
    let matchDate = true;
    if (dateRangeActive) {
      const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
      const dayMs = 24 * 60 * 60 * 1000;
      if (datePreset === 'today') {
        matchDate = d.createdAt >= startOfToday.getTime();
      } else if (datePreset === '7d') {
        matchDate = d.createdAt >= startOfToday.getTime() - 6 * dayMs;
      } else if (datePreset === '30d') {
        matchDate = d.createdAt >= startOfToday.getTime() - 29 * dayMs;
      } else {
        // Custom calendar range: From = inclusive start of day, To = inclusive end of day.
        if (customFrom) matchDate = d.createdAt >= new Date(`${customFrom}T00:00:00`).getTime();
        if (matchDate && customTo) matchDate = d.createdAt <= new Date(`${customTo}T23:59:59.999`).getTime();
      }
    }
    return matchSearch && matchStatus && matchType && matchDate;
  }), [sentDocs, q, statusFilter, typeFilter, dateRangeActive, datePreset, customFrom, customTo]);

  const historyRows = useMemo(
    () => recentDocs.filter(d => !q || d.fileName.toLowerCase().includes(q)),
    [recentDocs, q],
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(currentPage, totalPages);
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const getPageNumbers = (): (number | '...')[] => {
    const maxVisible = 5;
    if (totalPages <= maxVisible) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    if (page <= 3) return [1, 2, 3, 4, '...', totalPages];
    if (page >= totalPages - 2) return [1, '...', totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
    return [1, '...', page - 1, page, page + 1, '...', totalPages];
  };

  // KPIs follow the active filters — applying the date (or any) filter updates them instantly.
  const stats = [
    { label: 'Total sent', value: filtered.length, gradient: 'bg-gradient-to-br from-orange-500 to-amber-500' },
    { label: 'Viewed', value: filtered.filter(d => d.status === 'viewed').length, gradient: 'bg-gradient-to-br from-orange-600 to-orange-400' },
    { label: 'Signed', value: filtered.filter(d => d.status === 'signed').length, gradient: 'bg-gradient-to-br from-amber-500 to-orange-600' },
  ];

  return (
    <div className="flex-1 overflow-auto bg-[#fff8f3]">
      <div className="max-w-5xl w-full mx-auto px-6 py-7">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 mb-7">
          <div>
            <h1 className="text-[22px] font-extrabold text-slate-900 tracking-tight">Documents</h1>
            <p className="mt-0.5 text-[13px] text-slate-500">
              {now.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
            </p>
          </div>
          <div className="flex items-center gap-6">
            <div className="text-right">
              <p className="text-lg font-extrabold text-orange-600 tabular-nums leading-tight">
                {now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </p>
              <p className="text-[11px] text-slate-400">
                {now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
              </p>
            </div>
            <button
              onClick={onNewDocument}
              data-testid="new-document-btn"
              className="px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-bold shadow-sm transition-all flex items-center gap-2"
            >
              <span className="text-base leading-none">+</span>
              New document
            </button>
          </div>
        </div>

        {errorMessage && (
          <div className="mb-5 flex items-center justify-between bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-4 py-3 text-sm">
            <span>{errorMessage}</span>
            <button onClick={onDismissError} className="text-rose-500 hover:text-rose-700 font-semibold ml-4">
              Dismiss
            </button>
          </div>
        )}

        {/* Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 mb-6">
          {stats.map(s => (
            <StatCard key={s.label} label={s.label} value={s.value} gradient={s.gradient} />
          ))}
        </div>

        {/* Search + filters */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm px-5 py-4 mb-3">
          <div className="relative mb-3.5">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search by client name, email, or company…"
              data-testid="docsign-search"
              className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 placeholder:text-slate-400 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-200"
            />
          </div>
          <div className="flex flex-wrap gap-2 mb-2.5">
            {STATUS_FILTERS.map(f => (
              <button
                key={f.key}
                onClick={() => setStatusFilter(f.key)}
                className={`px-4 py-1.5 rounded-full text-sm font-semibold border transition-all ${
                  statusFilter === f.key
                    ? 'bg-orange-600 border-orange-600 text-white shadow-sm'
                    : 'bg-white border-slate-200 text-slate-600 hover:border-orange-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {TYPE_FILTERS.map(f => (
              <button
                key={f.key}
                onClick={() => setTypeFilter(f.key)}
                className={`px-4 py-1.5 rounded-full text-sm font-semibold border transition-all ${
                  typeFilter === f.key
                    ? 'bg-slate-900 border-slate-900 text-white shadow-sm'
                    : 'bg-white border-slate-200 text-slate-600 hover:border-orange-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="mt-2.5 pt-2.5 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-400 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5" />
                Date
              </span>
              {DATE_PRESETS.map(f => (
                <button
                  key={f.key}
                  onClick={() => setDatePreset(f.key)}
                  data-testid={`date-preset-${f.key}`}
                  className={`px-3.5 py-1.5 rounded-full text-sm font-semibold border transition-all ${
                    datePreset === f.key
                      ? 'bg-orange-100 border-orange-400 text-orange-700'
                      : 'bg-white border-slate-200 text-slate-600 hover:border-orange-300'
                  }`}
                >
                  {f.label}
                </button>
              ))}
              {datePreset === 'custom' && (
                <div className="flex flex-wrap items-center gap-2 ml-1">
                  <input
                    type="date"
                    value={customFrom}
                    onChange={e => setCustomFrom(e.target.value)}
                    data-testid="date-from"
                    title="From date"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-200"
                  />
                  <span className="text-xs text-slate-400">to</span>
                  <input
                    type="date"
                    value={customTo}
                    onChange={e => setCustomTo(e.target.value)}
                    data-testid="date-to"
                    title="To date"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-200"
                  />
                  {(customFrom || customTo) && (
                    <button
                      onClick={() => { setCustomFrom(''); setCustomTo(''); }}
                      data-testid="date-clear"
                      title="Clear custom dates"
                      className="px-2.5 py-1.5 rounded-lg text-[13px] font-semibold text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-all"
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Results count */}
        <p className="text-xs text-slate-400 mb-2.5 ml-1">
          Showing {filtered.length} of {sentDocs.length} document{sentDocs.length !== 1 ? 's' : ''}
        </p>

        {isLoading ? (
          <div className="rounded-xl border-2 border-dashed border-slate-300 bg-white p-10 text-center">
            <div className="w-8 h-8 border-2 border-orange-500 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="mt-3 text-sm text-slate-500 font-medium">Loading documents...</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm px-6 py-16 text-center">
            <FileText className="w-10 h-10 text-slate-300 mx-auto mb-4" />
            <p className="text-base font-bold text-slate-600 mb-1.5">No documents found</p>
            <p className="text-[13px] text-slate-400 mb-5">
              {search || statusFilter !== 'all' || typeFilter !== 'all' || dateRangeActive
                ? 'Try clearing your filters'
                : 'Create your first document to get started'}
            </p>
            {!search && statusFilter === 'all' && typeFilter === 'all' && !dateRangeActive && (
              <button
                onClick={onNewDocument}
                className="px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-sm font-bold"
              >
                Create your first document
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              {pageRows.map(doc => {
                const meta = getSentDocMeta(doc.docType);
                return (
                  <div
                    key={doc.id}
                    data-testid="draft-row"
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-white border border-slate-200 border-l-4 border-l-orange-500 rounded-xl px-4 py-3 hover:border-orange-300 transition-all"
                  >
                    <div className="flex-1 min-w-[220px]">
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-orange-50 text-orange-600 border border-orange-100">
                          {meta.shortLabel}
                        </span>
                        <span className="text-sm font-semibold text-slate-700 truncate">{meta.label}</span>
                      </div>
                      <p className="text-xs text-slate-400 whitespace-nowrap">{timeAgo(doc.createdAt)}</p>
                    </div>
                    <div className="w-48 shrink-0 min-w-0">
                      <p className="text-[13px] font-semibold text-slate-700 truncate">{doc.clientName || '—'}</p>
                      <p className="text-xs text-slate-400 truncate">{doc.clientEmail || '—'}</p>
                    </div>
                    <div className="w-28 shrink-0">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full border ${STATUS_PILL[doc.status]}`}>
                        <span className="w-1.5 h-1.5 rounded-full bg-current" />
                        {STATUS_LABELS[doc.status]}
                      </span>
                    </div>
                    <div className="w-32 shrink-0">
                      <p className="text-xs text-slate-400">
                        Total Views: <strong className="text-slate-700">{doc.viewCount}</strong>
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => void openTracking(doc.id)}
                        disabled={isLoading || trackingLoadingId === doc.id}
                        title="Live tracking: views, opened and signed times (audit trail)"
                        data-testid="tracking-draft"
                        className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50 ${
                          trackingLoadingId === doc.id
                            ? 'bg-orange-50 border-orange-300 text-orange-500'
                            : 'bg-white border-orange-300 text-orange-600 hover:bg-orange-50'
                        }`}
                      >
                        <History className={`w-3 h-3 ${trackingLoadingId === doc.id ? 'animate-pulse' : ''}`} />
                        Tracking
                      </button>
                      {doc.status === 'signed' && (
                        <button
                          onClick={() => onDownloadSignedPdf(doc)}
                          disabled={isLoading}
                          title="Download the signed-copy PDF generated when the client signed"
                          data-testid="download-signed-pdf"
                          className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-700 hover:bg-emerald-100 text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50"
                        >
                          <FileDown className="w-3 h-3" />
                          Signed PDF
                        </button>
                      )}
                      <button
                        onClick={() => onOpenSent(doc)}
                        disabled={isLoading}
                        title={`${meta.fileName} — opens with editable fields`}
                        data-testid="view-draft"
                        className="px-3 py-1.5 rounded-lg bg-white border border-orange-300 text-orange-600 hover:bg-orange-50 text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50"
                      >
                        View
                        <ArrowRight className="w-3 h-3" />
                      </button>
                      <button
                        onClick={async () => {
                          const url = await onCopyViewLink(doc);
                          if (url) {
                            setCopiedId(doc.id);
                            setTimeout(() => setCopiedId((prev) => (prev === doc.id ? null : prev)), 1500);
                          }
                        }}
                        disabled={isLoading}
                        title="Copy public view link (client can read without signing in)"
                        data-testid="copy-link-draft"
                        className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-all disabled:opacity-50 ${
                          copiedId === doc.id
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-600'
                            : 'bg-white border-orange-300 text-orange-600 hover:bg-orange-50'
                        }`}
                      >
                        {copiedId === doc.id ? (
                          <>
                            Copied
                            <Check className="w-3 h-3" />
                          </>
                        ) : (
                          <>
                            Copy link
                            <Link2 className="w-3 h-3" />
                          </>
                        )}
                      </button>
                      <button
                        onClick={() => onDownloadSent(doc)}
                        disabled={isLoading}
                        title="Download document"
                        data-testid="download-draft"
                        className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-all disabled:opacity-50"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                      {canDelete && (confirmDeleteId === doc.id ? (
                        <div className="flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1">
                          <span className="text-xs text-rose-600 font-semibold">Delete?</span>
                          <button
                            onClick={() => { onDeleteSent(doc.id); setConfirmDeleteId(null); }}
                            data-testid="confirm-yes"
                            className="text-xs font-bold text-rose-600 hover:text-rose-800 px-1"
                          >
                            Yes
                          </button>
                          <button
                            onClick={() => setConfirmDeleteId(null)}
                            data-testid="confirm-no"
                            className="text-xs font-semibold text-slate-500 hover:text-slate-700 px-1"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setConfirmDeleteId(doc.id)}
                          disabled={isLoading}
                          title="Delete document"
                          data-testid="delete-draft"
                          className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-all disabled:opacity-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between flex-wrap gap-3 mt-6 pt-5 border-t border-slate-200">
                <p className="text-[13px] text-slate-400">
                  Showing <strong>{(page - 1) * PAGE_SIZE + 1}</strong> to{' '}
                  <strong>{Math.min(page * PAGE_SIZE, filtered.length)}</strong> of{' '}
                  <strong>{filtered.length}</strong> documents
                </p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setCurrentPage(p => Math.max(p - 1, 1))}
                    disabled={page === 1}
                    className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-[13px] font-semibold text-slate-600 hover:border-orange-300 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Previous
                  </button>
                  <div className="flex items-center gap-1">
                    {getPageNumbers().map((p, idx) =>
                      p === '...' ? (
                        <span key={`dots-${idx}`} className="px-2 text-slate-400 text-[13px]">...</span>
                      ) : (
                        <button
                          key={p}
                          onClick={() => setCurrentPage(p)}
                          className={`w-9 h-9 rounded-lg text-[13px] font-semibold border transition-all ${
                            page === p
                              ? 'bg-orange-600 border-orange-600 text-white'
                              : 'bg-white border-slate-200 text-slate-600 hover:border-orange-300'
                          }`}
                        >
                          {p}
                        </button>
                      ),
                    )}
                  </div>
                  <button
                    onClick={() => setCurrentPage(p => Math.min(p + 1, totalPages))}
                    disabled={page === totalPages}
                    className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-[13px] font-semibold text-slate-600 hover:border-orange-300 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* Uploaded documents history */}
        {historyRows.length > 0 && (
          <div className="mt-8 bg-white rounded-2xl border border-slate-200 shadow-sm p-4">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-2">History</p>
            <div className="space-y-2">
              {historyRows.map(d => {
                const isRenaming = renamingId === d.docId;
                return (
                  <div
                    key={d.docId}
                    className="group flex items-center gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3 hover:border-orange-300 transition-all"
                  >
                    {isRenaming ? (
                      <div className="flex items-center space-x-1.5 flex-1">
                        <input
                          autoFocus
                          data-testid="rename-input"
                          value={renameValue}
                          onChange={e => setRenameValue(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') commitRename(d.docId);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          className="flex-1 min-w-0 border border-slate-300 rounded px-2 py-1 text-sm text-slate-700 outline-none focus:border-orange-400"
                        />
                        <button
                          onClick={() => commitRename(d.docId)}
                          data-testid="rename-save"
                          title="Save name"
                          className="p-1.5 rounded hover:bg-slate-100 text-emerald-600 shrink-0"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => setRenamingId(null)}
                          title="Cancel"
                          className="p-1.5 rounded hover:bg-slate-100 text-slate-400 shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="w-9 h-9 rounded-lg flex items-center justify-center text-[10px] font-bold shrink-0 bg-orange-50 text-orange-600">
                          {d.mode === 'pdf' ? 'PDF' : 'DOCX'}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-slate-700 truncate">{d.fileName}</p>
                          <p className="text-xs text-slate-400">Uploaded {timeAgo(d.lastOpened)}</p>
                        </div>
                        <button
                          onClick={() => {
                            setRenamingId(d.docId);
                            setRenameValue(d.fileName);
                          }}
                          disabled={isLoading}
                          data-testid="rename-doc"
                          title="Rename document"
                          className="p-1.5 rounded text-slate-300 hover:text-slate-600 hover:bg-slate-100 transition-all disabled:opacity-50 shrink-0"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onRemoveRecent(d.docId)}
                          disabled={isLoading}
                          data-testid="delete-doc"
                          title="Remove document"
                          className="p-1.5 rounded text-slate-300 hover:text-rose-600 hover:bg-rose-50 transition-all disabled:opacity-50 shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onOpenRecent(d)}
                          disabled={isLoading}
                          title={`${d.fileName} — opens with editable fields`}
                          className="px-3 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold transition-all disabled:opacity-50 shrink-0"
                        >
                          Open
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Live tracking + audit trail modal */}
        {tracking && <TrackingModal info={tracking} onClose={() => setTracking(null)} />}
      </div>
    </div>
  );
};
