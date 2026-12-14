import React, { useRef } from 'react';
import { BarChart3, FileEdit, LayoutDashboard, LogOut, Mail, Plus, Upload } from 'lucide-react';
import { UserRole } from '../../services/authService';

export type HomeView = 'dashboard' | 'new' | 'reports';

interface AppSidebarProps {
  /** Number of stored documents, shown as a badge on the Upload Doc header. */
  docCount: number;
  activeDocName: string | null;
  activeDocMode: 'pdf' | 'docx' | null;
  isLoading: boolean;
  /** Which home panel is open: Dashboard, New Document or Reports. */
  view: HomeView;
  onNavigate: (view: HomeView) => void;
  /** Panel rendered by the active editor (e.g. editable fields form). */
  fieldsPanel: React.ReactNode;
  onPickFile: (file: File) => void;
  /** Clears the HR session and returns to the login screen. */
  onSignOut: () => void;
  /** Signed-in role — staff accounts do not see Reports / Send Mail. */
  role: UserRole;
  /** A sendable document (wizard draft) is open and the role may mail. */
  sendMailEnabled: boolean;
  /** Opens the Gmail-style compose popup for the open document. */
  onSendMail: () => void;
}

const MODE_BADGE: Record<string, { label: string; className: string }> = {
  docx: { label: 'DOCX', className: 'bg-indigo-100 text-indigo-900' },
  pdf: { label: 'PDF', className: 'bg-rose-100 text-rose-700' },
};

/**
 * Permanent left sidebar in the DocSign dashboard style: dark brand column
 * with the document editor status, the Upload Doc panel (upload button only —
 * uploaded documents appear in the Prefilled Docs grid on Home), the active
 * editor's fields panel, and the (disabled) Send Mail action at the bottom.
 */
export const AppSidebar: React.FC<AppSidebarProps> = ({
  docCount,
  activeDocName,
  activeDocMode,
  isLoading,
  view,
  onNavigate,
  fieldsPanel,
  onPickFile,
  onSignOut,
  role,
  sendMailEnabled,
  onSendMail,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <aside className="w-72 shrink-0 flex flex-col overflow-hidden bg-[#2a160b] text-white">
      {/* ---- Brand block ---- */}
      <div className="px-5 pt-5 pb-4 border-b border-white/10">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-400 to-orange-700 flex items-center justify-center shrink-0 shadow-lg shadow-orange-900/40">
            <FileEdit className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-extrabold text-white tracking-tight leading-tight">
              Doc Editor
            </div>
            <div className="text-[9.5px] font-semibold text-white/40 tracking-[0.12em] uppercase mt-0.5">
              NetBounce Placement
            </div>
          </div>
        </div>
      </div>

      {/* ---- Panel 1: navigation (Dashboard / New Document) ---- */}
      <div className="px-4 pt-4 pb-4 border-b border-white/10">
        <div className="text-[9px] font-bold uppercase tracking-[0.12em] text-white/30 mb-2 px-1">
          Navigation
        </div>
        <nav className="space-y-1">
          <button
            onClick={() => onNavigate('dashboard')}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-bold transition-all ${
              view === 'dashboard'
                ? 'bg-gradient-to-r from-orange-500 to-orange-600 text-white shadow-md shadow-orange-900/40'
                : 'text-white/70 hover:bg-white/5 hover:text-white'
            }`}
          >
            <LayoutDashboard className="w-4 h-4 shrink-0" />
            Dashboard
          </button>
          <button
            onClick={() => onNavigate('new')}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-bold transition-all ${
              view === 'new'
                ? 'bg-gradient-to-r from-orange-500 to-orange-600 text-white shadow-md shadow-orange-900/40'
                : 'text-white/70 hover:bg-white/5 hover:text-white'
            }`}
          >
            <Plus className="w-4 h-4 shrink-0" />
            New Document
          </button>
          {role === 'admin' && (
            <button
              onClick={() => onNavigate('reports')}
              data-testid="nav-reports"
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-bold transition-all ${
                view === 'reports'
                  ? 'bg-gradient-to-r from-orange-500 to-orange-600 text-white shadow-md shadow-orange-900/40'
                  : 'text-white/70 hover:bg-white/5 hover:text-white'
              }`}
            >
              <BarChart3 className="w-4 h-4 shrink-0" />
              Reports
            </button>
          )}
        </nav>
        <p className="mt-3 px-1 text-[10px] font-semibold text-white/40" data-testid="sidebar-role">
          Signed in: {role === 'admin' ? 'HR Admin' : 'Staff'}
        </p>
      </div>

      {/* ---- Panel 2: document editor status + upload ---- */}
      <div className="px-4 pt-4 pb-4 border-b border-white/10">
        <div className="text-[9px] font-bold uppercase tracking-[0.12em] text-white/30 mb-2 px-1">
          Editor
        </div>
        {activeDocName ? (
          <div className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white/5 border border-white/10">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
            <span className="text-xs font-medium text-white/90 truncate flex-1" title={activeDocName}>
              {activeDocName}
            </span>
            {activeDocMode && (
              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${MODE_BADGE[activeDocMode]?.className}`}>
                {MODE_BADGE[activeDocMode]?.label}
              </span>
            )}
          </div>
        ) : (
          <p className="text-xs text-white/40 px-1">No document open yet.</p>
        )}
      </div>

      {/* ---- Scrollable panels ---- */}
      <div className="flex-1 overflow-auto">
        {/* ---- Upload Doc: upload button + every opened document ---- */}
        <div className="px-4 pt-4 pb-1 flex items-center justify-between">
          <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-white/30">Upload Doc</span>
          <span className="text-[10px] font-semibold text-white/50 bg-white/10 rounded-full px-1.5 py-0.5">
            {docCount}
          </span>
        </div>
        <div className="px-3 pb-4">
          <button
            onClick={() => fileRef.current?.click()}
            disabled={isLoading}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-sm font-bold text-white bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-400 hover:to-orange-500 shadow-md shadow-orange-900/40 transition-all disabled:opacity-50"
          >
            <Upload className="w-4 h-4" />
            Upload Document
          </button>
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            accept=".pdf,.docx,.doc,.png,.jpg,.jpeg"
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) onPickFile(f);
              e.target.value = '';
            }}
          />
          <p className="mt-2 px-1 text-[10px] text-white/35">
            Uploaded documents appear as History on the Dashboard.
          </p>
        </div>
        {/* Fields panel slot (rendered by the active DOCX editor) — kept on a
            white inset card so its light form styling stays readable. */}
        {fieldsPanel && (
          <div className="border-t border-white/10 px-3 py-3">
            <div className="bg-white rounded-xl p-3 shadow-lg shadow-orange-950/30">{fieldsPanel}</div>
          </div>
        )}
      </div>

      {/* ---- Send Mail (needs an open wizard document) + Sign Out ---- */}
      <div className="p-3 border-t border-white/10 space-y-2">
        <button
          onClick={sendMailEnabled ? onSendMail : undefined}
          disabled={!sendMailEnabled}
          data-testid="send-mail"
          title={
            role !== 'admin'
              ? 'Send Mail is available to HR Admin accounts only.'
              : sendMailEnabled
                ? 'Email the document link to the client'
                : 'Open a document first — Send Mail works on the document you are editing.'
          }
          className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-bold bg-white/10 text-white/80 hover:bg-white/20 hover:text-white transition-colors select-none disabled:text-white/40 disabled:cursor-not-allowed disabled:hover:bg-white/10"
        >
          <Mail className="w-4 h-4" />
          Send Mail
        </button>
        <button
          onClick={onSignOut}
          title="Log out of Doc Editor"
          data-testid="sign-out"
          className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-bold bg-white/10 text-white/80 hover:bg-white/20 hover:text-white transition-colors select-none"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </div>
    </aside>
  );
};
