import React, { useState } from 'react';
import { FileCheck, ArrowLeft, ArrowRight } from 'lucide-react';
import { LoadedDocument } from '../../types/document';
import {
  SENT_DOC_TYPES,
  SentDocType,
  SentDocumentRecord,
  SentDocTypeMeta,
  getSentDocMeta,
} from '../../services/sentDocsService';
import { PdfService } from '../../services/pdfService';

export interface NewDocumentWizardProps {
  /** When set, the wizard shows the summary step for this draft. */
  wizardDraftId: string | null;
  sentDocs: SentDocumentRecord[];
  staged: LoadedDocument | null;
  stagedPageCount: number;
  isLoading: boolean;
  errorMessage: string | null;
  onDismissError: () => void;
  /** Creates a draft record and opens the template in the editor. */
  onCreateDraft: (type: SentDocTypeMeta, client: { name: string; email: string; company: string }) => void;
  onOpenSent: (record: SentDocumentRecord) => void;
  onDownloadSent: (record: SentDocumentRecord) => void;
  /** Clears the in-progress draft id and returns to the type step. */
  onDoneWizard: () => void;
  onGoDashboard: () => void;
  onOpenInEditor: () => void;
}

type Step = 'type' | 'client';

export const NewDocumentWizard: React.FC<NewDocumentWizardProps> = ({
  wizardDraftId,
  sentDocs,
  staged,
  stagedPageCount,
  isLoading,
  errorMessage,
  onDismissError,
  onCreateDraft,
  onOpenSent,
  onDownloadSent,
  onDoneWizard,
  onGoDashboard,
  onOpenInEditor,
}) => {
  const [step, setStep] = useState<Step>('type');
  const [docType, setDocType] = useState<SentDocType>('experience');
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientCompany, setClientCompany] = useState('Seamless Global LLC');

  const activeDraft = wizardDraftId ? sentDocs.find(d => d.id === wizardDraftId) || null : null;

  const errorBanner = errorMessage && (
    <div className="mb-6 flex items-center justify-between bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-4 py-3 text-sm">
      <span>{errorMessage}</span>
      <button onClick={onDismissError} className="text-rose-500 hover:text-rose-700 font-semibold ml-4">
        Dismiss
      </button>
    </div>
  );

  // ------------------------------------------------------------------
  // Summary step: shown while a draft is in progress
  // ------------------------------------------------------------------
  if (activeDraft) {
    const meta = getSentDocMeta(activeDraft.docType);
    return (
      <div className="flex-1 overflow-auto bg-[#fff8f3] flex flex-col">
        <div className="max-w-4xl w-full mx-auto px-6 py-10 my-auto">
          <div className="flex items-center gap-3 mb-6">
            <button
              onClick={onDoneWizard}
              className="flex items-center gap-1.5 text-slate-500 hover:text-slate-700 text-[13px]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>
            <span className="w-px h-4 bg-slate-300" />
            <h1 className="text-[15px] font-bold text-slate-900">New Document</h1>
          </div>

          {errorBanner}

          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 max-w-xl">
            <h2 className="text-lg font-extrabold text-slate-900 mb-1">Ready to send</h2>
            <p className="text-sm text-slate-500 mb-5">
              Fill the fields in the editor, then download or send the document.
            </p>
            <div className="bg-[#fff8f3] rounded-xl p-4 mb-5 space-y-3">
              <InfoRow label="Document" value={meta.label} />
              <InfoRow label="Recipient" value={activeDraft.clientName || '—'} />
              <InfoRow label="Email" value={activeDraft.clientEmail || '—'} />
              {activeDraft.clientCompany && <InfoRow label="Company" value={activeDraft.clientCompany} />}
            </div>
            <div className="flex flex-col gap-2.5">
              <button
                onClick={() => onOpenSent(activeDraft)}
                disabled={isLoading}
                data-testid="wizard-open-editor"
                className="w-full px-4 py-3 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-bold shadow-sm transition-all disabled:opacity-50 flex items-center justify-center gap-2"
              >
                Open editor & fill fields
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                onClick={() => onDownloadSent(activeDraft)}
                disabled={isLoading}
                data-testid="wizard-download"
                className="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 hover:border-orange-300 text-slate-700 text-sm font-bold transition-all disabled:opacity-50"
              >
                Download document (DOCX)
              </button>
              <button
                disabled
                title="Email sending will be enabled in a later update. The document is saved as a Draft."
                data-testid="wizard-send"
                className="w-full px-4 py-3 rounded-xl bg-slate-100 text-slate-400 text-sm font-bold cursor-not-allowed"
              >
                Send to {activeDraft.clientEmail || 'client'} (coming soon)
              </button>
              <p className="text-[11px] text-slate-400 text-center">
                Sending is kept disabled for now — the document stays saved as a Draft on the Dashboard.
              </p>
              <button
                onClick={onDoneWizard}
                data-testid="wizard-done"
                className="w-full px-4 py-2.5 rounded-xl text-slate-500 hover:text-slate-700 text-[13px] font-semibold"
              >
                Done — back to document types
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------
  // Step 1: document type — Step 2: recipient details
  // ------------------------------------------------------------------
  return (
    <div className="flex-1 overflow-auto bg-[#fff8f3] flex flex-col">
      <div className="max-w-4xl w-full mx-auto px-6 py-10">
        <div className="flex items-center gap-3 mb-8">
          {step === 'client' ? (
            <>
              <button
                onClick={() => setStep('type')}
                data-testid="wizard-back"
                className="flex items-center gap-1.5 text-slate-500 hover:text-slate-700 text-[13px]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <span className="w-px h-4 bg-slate-300" />
            </>
          ) : (
            <button
              onClick={onGoDashboard}
              data-testid="wizard-back"
              className="flex items-center gap-1.5 text-slate-500 hover:text-slate-700 text-[13px]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>
          )}
          <span className="w-px h-4 bg-slate-300" />
          <h1 className="text-[15px] font-bold text-slate-900">New Document</h1>
        </div>

        {errorBanner}

        {step === 'type' && (
          <>
            <h2 className="text-[22px] font-extrabold text-slate-900 tracking-tight">What type of document?</h2>
            <p className="text-sm text-slate-500 mt-1 mb-7">Choose the document workflow for this document.</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              {SENT_DOC_TYPES.map(dt => (
                <button
                  key={dt.type}
                  onClick={() => { setDocType(dt.type); setStep('client'); }}
                  title={`${dt.fileName} — opens with editable fields`}
                  data-testid={`type-card-${dt.type}`}
                  className={`text-left p-5 rounded-2xl border-2 transition-all bg-white ${
                    docType === dt.type
                      ? 'border-orange-500 shadow-lg shadow-orange-600/10'
                      : 'border-slate-200 hover:border-orange-300 hover:shadow-sm'
                  }`}
                >
                  <span className="inline-block text-[11px] font-bold px-2 py-0.5 rounded-full bg-orange-50 text-orange-600 border border-orange-100 mb-3">
                    {dt.shortLabel}
                  </span>
                  <h3 className="text-[15px] font-bold text-slate-800 mb-1.5">{dt.label}</h3>
                  <p className="text-[13px] text-slate-500 leading-relaxed">{dt.desc}</p>
                </button>
              ))}
            </div>

            {/* Staged upload preview (from the sidebar Upload button) */}
            {staged && (
              <div className="mt-8 bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center space-x-3">
                    <div className="w-10 h-10 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center">
                      <FileCheck className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-slate-800 truncate max-w-xs">{staged.fileName}</p>
                      <p className="text-xs text-slate-400">
                        {staged.mode === 'pdf'
                          ? `${stagedPageCount} page${stagedPageCount === 1 ? '' : 's'} - ready to edit`
                          : 'Word document - ready to edit'}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={onOpenInEditor}
                    className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-sm font-semibold flex items-center space-x-2 shadow-sm transition-all"
                  >
                    <span>Open in Editor</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
                {staged.mode === 'pdf' ? (
                  <StagedPdfThumbWithDoc doc={staged} />
                ) : (
                  <div className="bg-slate-100 rounded-xl p-4">
                    <p className="text-xs text-slate-500">
                      Parsed {stagedPageCount} block{stagedPageCount === 1 ? '' : 's'} from the document. Full editing
                      opens in the editor workspace.
                    </p>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {step === 'client' && (
          <div className="max-w-md">
            <h2 className="text-[22px] font-extrabold text-slate-900 tracking-tight">Recipient details</h2>
            <p className="text-sm text-slate-500 mt-1 mb-7">
              The document request will be emailed to this address.
            </p>
            <div className="flex flex-col gap-4">
              <label className="block">
                <span className="block text-[13px] font-semibold text-slate-700 mb-1.5">
                  Recipient name <span className="text-rose-500">*</span>
                </span>
                <input
                  type="text"
                  value={clientName}
                  onChange={e => setClientName(e.target.value)}
                  placeholder="Full legal name or signatory name"
                  data-testid="wizard-client-name"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 placeholder:text-slate-400 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-200"
                />
              </label>
              <label className="block">
                <span className="block text-[13px] font-semibold text-slate-700 mb-1.5">
                  Email address <span className="text-rose-500">*</span>
                </span>
                <input
                  type="email"
                  value={clientEmail}
                  onChange={e => setClientEmail(e.target.value)}
                  placeholder="client@company.com"
                  data-testid="wizard-client-email"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 placeholder:text-slate-400 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-200"
                />
              </label>
              <label className="block">
                <span className="block text-[13px] font-semibold text-slate-700 mb-1.5">Company name</span>
                <input
                  type="text"
                  value={clientCompany}
                  onChange={e => setClientCompany(e.target.value)}
                  placeholder="Company LLC"
                  data-testid="wizard-client-company"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-700 placeholder:text-slate-400 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-200"
                />
              </label>
              <button
                onClick={() => {
                  const meta = getSentDocMeta(docType);
                  onCreateDraft(meta, { name: clientName.trim(), email: clientEmail.trim(), company: clientCompany.trim() });
                }}
                disabled={!clientName.trim() || !clientEmail.trim() || isLoading}
                data-testid="wizard-continue"
                className="mt-2 w-full px-4 py-3 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-[15px] font-bold shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isLoading ? 'Preparing…' : 'Continue'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/** Renders the staged PDF's first page; a silent no-op for other modes. */
function StagedPdfThumbWithDoc({ doc }: { doc: LoadedDocument }) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    let cancelled = false;
    const render = async () => {
      if (doc.mode !== 'pdf' || !canvasRef.current) return;
      try {
        await PdfService.renderPageToCanvas(doc.docId, 1, canvasRef.current, 0.5);
      } catch {
        // Thumbnail is decorative; opening still works.
      }
    };
    render();
    return () => { cancelled = true; void cancelled; };
  }, [doc]);
  return (
    <div className="flex justify-center bg-slate-100 rounded-xl p-4">
      <canvas ref={canvasRef} className="max-w-full h-auto bg-white shadow-md rounded" style={{ maxHeight: 420 }} />
    </div>
  );
}

/** Small label/value row used in the wizard summary card. */
function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-slate-500 font-medium">{label}</span>
      <span className="text-slate-900 font-bold">{value}</span>
    </div>
  );
}
