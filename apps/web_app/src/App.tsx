import React, { useCallback, useEffect, useRef, useState } from 'react';
import { HomeScreen } from './components/home/HomeScreen';
import { LoginScreen } from './components/home/LoginScreen';
import { PublicViewPage } from './components/public/PublicViewPage';
import { PdfEditor } from './components/editor/PdfEditor';
import { DocxEditor } from './components/editor/DocxEditor';
import { AppSidebar, HomeView } from './components/sidebar/AppSidebar';
import { SidebarFieldsContext } from './components/sidebar/SidebarFieldsContext';
import { LoadedDocument } from './types/document';
import { DocxBlock } from './types/docx';
import { PdfService } from './services/pdfService';
import { DocxService } from './services/docxService';
import { HistoryService, RecentDocumentRecord } from './services/historyService';
import { RecoveryService } from './services/recoveryService';
import { PrefilledDoc, PREFILLED_DOCS } from './services/prefilledDocs';
import {
  SENT_DOC_TYPES,
  SentDocTypeMeta,
  SentDocumentRecord,
  SentDocsService,
  getSentDocMeta,
} from './services/sentDocsService';
import {
  syncDraftDelete,
  syncDraftPut,
  fetchSigningToken,
  markSentById,
  logAuditEvent,
  fetchDocumentById,
  fetchAuditTrail,
  fetchSignedPdfUrl,
  AuditEventRow,
  DocumentTrackingRow,
} from './services/cloudDocsService';
import { SendMailModal } from './components/mail/SendMailModal';
import { MailSentModal } from './components/mail/MailSentModal';
import { buildMailHtml, sendMailRequest } from './services/mailService';
import { clearSession, getSessionEmail, getSessionRole, startSession, UserRole } from './services/authService';
import { downloadDataUrl } from './services/signedPdfService';
import { ReportsPanel } from './components/home/ReportsPanel';

/** Returns the template path backing a sent-document type. */
const getSentTemplatePath = (docType: SentDocumentRecord['docType']): string =>
  SENT_DOC_TYPES.find(d => d.type === docType)?.templatePath ?? '';

/** Chunk-safe base64 for docx exports (can be a few hundred KB). */
const uint8ToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
};

type PublicRoute = { page: 'view' } | { page: 'sign'; token: string } | null;

/** The public view / sign pages live outside the HR login gate. */
const getPublicRoute = (): PublicRoute => {
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path.endsWith('/view-document')) return { page: 'view' };
  const signMatch = path.match(/\/sign\/([^/]+)$/);
  if (signMatch) return { page: 'sign', token: decodeURIComponent(signMatch[1]) };
  return null;
};
import { PDFDocument } from 'pdf-lib';

const IMAGE_MIME_PDF = 'application/pdf';

export const App: React.FC = () => {
  // The public view / sign pages render without the HR login gate.
  const [publicRoute] = useState<PublicRoute>(getPublicRoute);

  // HR login gate (session persists until the tab closes). The role decides
  // permissions: staff cannot delete documents or open Reports / Send Mail.
  const [authed, setAuthed] = useState<boolean>(() => sessionStorage.getItem('nb_hr_session') === '1');
  const [role, setRole] = useState<UserRole>(() => getSessionRole());
  const [view, setView] = useState<'home' | 'editor'>('home');
  // Which home panel is open: Dashboard overview or New Document.
  const [homeView, setHomeView] = useState<HomeView>('dashboard');

  // Staged document (previewed on Home before entering the editor)
  const [staged, setStaged] = useState<LoadedDocument | null>(null);
  const [stagedBlockCount, setStagedBlockCount] = useState<number>(0);

  // Active document in the editor
  const [activeDoc, setActiveDoc] = useState<LoadedDocument | null>(null);

  // DOCX blocks are parsed once at upload and handed to the editor
  const [docxBlocks, setDocxBlocks] = useState<DocxBlock[]>([]);
  // Read-only header content (logo etc.) of the active DOCX document
  const [docxHeaderBlocks, setDocxHeaderBlocks] = useState<DocxBlock[]>([]);

  const [recentDocs, setRecentDocs] = useState<RecentDocumentRecord[]>([]);
  // DocSign-style drafts (New Document wizard output)
  const [sentDocs, setSentDocs] = useState<SentDocumentRecord[]>([]);
  // Draft currently going through the wizard (summary step after editor Back)
  const [wizardDraftId, setWizardDraftId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [recoveryPrompt, setRecoveryPrompt] = useState<RecoverySessionInfo | null>(null);
  // Panel content rendered inside the sidebar by the active editor.
  const [fieldsPanel, setFieldsPanel] = useState<React.ReactNode>(null);

  // Gmail-style Send Mail popup for the open wizard draft.
  const [sendMailOpen, setSendMailOpen] = useState(false);
  const [mailSending, setMailSending] = useState(false);
  const [mailSentInfo, setMailSentInfo] = useState<{ docName: string; candidateName: string; candidateEmail: string; ccEmail?: string | null } | null>(null);
  const [mailError, setMailError] = useState<string | null>(null);

  // Editable-field values applied in the editor (token -> value), captured
  // while the editor is open so the draft keeps what was filled in.
  const latestFieldValuesRef = useRef<Record<string, string>>({});
  const handleValuesSnapshot = useCallback((values: Record<string, string>) => {
    latestFieldValuesRef.current = values;
  }, []);

  // Latest editor blocks (and which docId they belong to), captured while the
  // editor is open so "Send mail" can export the edited document — the
  // candidate must see exactly what HR edited, spacing included.
  const latestBlocksRef = useRef<{ docId: string; blocks: DocxBlock[] } | null>(null);
  const handleBlocksSnapshot = useCallback((blocks: DocxBlock[]) => {
    const docId = activeDoc?.docId ?? null;
    if (docId) latestBlocksRef.current = { docId, blocks };
  }, [activeDoc]);

  interface RecoverySessionInfo {
    fileName: string;
  }

  const refreshRecent = () => {
    HistoryService.listRecent().then(setRecentDocs);
  };

  const refreshSentDocs = () => {
    SentDocsService.list().then(setSentDocs);
  };

  useEffect(() => {
    refreshRecent();
    refreshSentDocs();
    RecoveryService.getActiveRecoverySession().then(session => {
      if (session && session.fileName) {
        setRecoveryPrompt({ fileName: session.fileName });
      }
    });
  }, []);

  /** Creates a DocSign-style draft record and opens its template in the editor. */
  const handleCreateDraft = async (
    type: SentDocTypeMeta,
    client: { name: string; email: string; company: string },
  ) => {
    const record: SentDocumentRecord = {
      id: typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `sent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      docType: type.type,
      status: 'draft',
      clientName: client.name,
      clientEmail: client.email,
      clientCompany: client.company,
      viewCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await SentDocsService.put(record);
    void syncDraftPut(record).then(() =>
      // Audit trail: HR created the document draft.
      logAuditEvent(record.id, 'HR', 'created', { type: record.docType, client: record.clientEmail }),
    );
    setSentDocs(prev => [record, ...prev]);
    setWizardDraftId(record.id);
    const template = PREFILLED_DOCS.find(p => p.path === type.templatePath);
    if (template) await handleOpenPrefilled(template);
  };

  /** Opens a draft's template in the editor (Dashboard View / wizard). */
  const handleOpenSent = async (record: SentDocumentRecord) => {
    const template = PREFILLED_DOCS.find(p => p.path === getSentTemplatePath(record.docType));
    if (!template) return;
    await handleOpenPrefilled(template);
  };

  /** Downloads the draft's document (template DOCX) via the browser. */
  const handleDownloadSent = async (record: SentDocumentRecord) => {
    const meta = SENT_DOC_TYPES.find(d => d.type === record.docType);
    if (!meta) return;
    try {
      const res = await fetch(meta.templatePath);
      if (!res.ok) throw new Error(`file not available (${res.status})`);
      const blob = await res.blob();
      const safeClient = (record.clientName || 'draft').replace(/[^\w.-]+/g, '_');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = meta.fileName.replace(/\.docx$/i, '') + `_${safeClient}.docx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setErrorMessage(`Could not download document: ${err?.message || 'download failed'}`);
    }
  };

  const handleDeleteSent = async (id: string) => {
    await SentDocsService.remove(id);
    void syncDraftDelete(id);
    setSentDocs(prev => prev.filter(d => d.id !== id));
    if (wizardDraftId === id) setWizardDraftId(null);
  };

  const handleDoneWizard = () => {
    setWizardDraftId(null);
  };

  /** Wraps an uploaded image into a single-page A4 PDF so it becomes editable. */
  const imageToPdf = async (file: File): Promise<Uint8Array> => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(new Error('Could not read image file'));
      reader.readAsDataURL(file);
    });

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const imgEl = new Image();
      imgEl.onload = () => resolve(imgEl);
      imgEl.onerror = () => reject(new Error('Invalid image file'));
      imgEl.src = dataUrl;
    });

    const pdfDoc = await PDFDocument.create();
    const pageWidth = 595;
    const pageHeight = 842;
    const margin = 24;
    const scale = Math.min(
      (pageWidth - margin * 2) / img.width,
      (pageHeight - margin * 2) / img.height,
      1
    );
    const drawWidth = img.width * scale;
    const drawHeight = img.height * scale;

    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    const base64 = dataUrl.split(',')[1];
    const imageBytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const embedded =
      file.type === 'image/png' || dataUrl.includes('image/png')
        ? await pdfDoc.embedPng(imageBytes)
        : await pdfDoc.embedJpg(imageBytes);
    page.drawImage(embedded, {
      x: (pageWidth - drawWidth) / 2,
      y: (pageHeight - drawHeight) / 2,
      width: drawWidth,
      height: drawHeight,
    });
    return await pdfDoc.save();
  };

  const handlePickFile = async (file: File) => {
    setIsLoading(true);
    setErrorMessage(null);
    setStaged(null);
    try {
      const name = file.name.toLowerCase();

      if (name.endsWith('.doc')) {
        throw new Error(
          'Legacy .doc files cannot be edited in the browser. Please save the document as .docx in Word and upload again.'
        );
      }

      if (name.endsWith('.pdf')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const docId = `doc-${Date.now()}`;
        const info = await PdfService.loadPdf(bytes, docId);
        const doc: LoadedDocument = {
          docId,
          mode: 'pdf',
          fileName: file.name,
          bytes,
          openedAt: Date.now(),
        };
        setStaged(doc);
        // Show the uploaded doc in the Prefilled Docs grid right away.
        HistoryService.addRecent(doc).then(refreshRecent);
        setStagedBlockCount(info.pageCount);
      } else if (name.endsWith('.docx')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const docId = `doc-${Date.now()}`;
        const parsed = await DocxService.loadDocx(bytes, docId, file.name);
        const doc: LoadedDocument = {
          docId,
          mode: 'docx',
          fileName: file.name,
          bytes,
          openedAt: Date.now(),
        };
        setStaged(doc);
        // Show the uploaded doc in the Prefilled Docs grid right away.
        HistoryService.addRecent(doc).then(refreshRecent);
        setDocxBlocks(parsed.blocks);
        setDocxHeaderBlocks(parsed.headerBlocks ?? []);
        setStagedBlockCount(parsed.blocks.length);
      } else if (/\.(png|jpe?g)$/.test(name) || file.type.startsWith('image/')) {
        const bytes = await imageToPdf(file);
        const docId = `doc-${Date.now()}`;
        const info = await PdfService.loadPdf(bytes, docId);
        const doc: LoadedDocument = {
          docId,
          mode: 'pdf',
          fileName: file.name.replace(/\.(png|jpe?g)$/i, '') + '.pdf',
          bytes,
          openedAt: Date.now(),
        };
        setStaged(doc);
        // Show the uploaded doc in the Prefilled Docs grid right away.
        HistoryService.addRecent(doc).then(refreshRecent);
        setStagedBlockCount(info.pageCount);
      } else {
        throw new Error('Unsupported file type. Upload a PDF, DOCX, DOC or image document.');
      }
      // Uploading from the sidebar while a doc is open: show the staged
      // preview on Home's New Document panel (a no-op when already there).
      setView('home');
      setHomeView('new');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to load document');
    } finally {
      setIsLoading(false);
    }
  };

  const handleOpenInEditor = async () => {
    if (!staged) return;
    if (staged.mode === 'docx') {
      // Re-open from bytes so the editor gets a fresh parse tied to its own session id
      const parsed = await DocxService.loadDocx(staged.bytes!, staged.docId, staged.fileName);
      setDocxBlocks(parsed.blocks);
      setDocxHeaderBlocks(parsed.headerBlocks ?? []);
    }
    setActiveDoc(staged);
    await HistoryService.addRecent(staged);
    refreshRecent();
    setView('editor');
  };

  const handleRenameRecent = async (docId: string, newName: string) => {
    await HistoryService.renameRecent(docId, newName);
    setActiveDoc(prev => (prev && prev.docId === docId ? { ...prev, fileName: newName } : prev));
    setStaged(prev => (prev && prev.docId === docId ? { ...prev, fileName: newName } : prev));
    setRecentDocs(prev => prev.map(d => (d.docId === docId ? { ...d, fileName: newName } : d)));
    refreshRecent();
  };

  const handleOpenRecent = async (record: RecentDocumentRecord) => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const doc: LoadedDocument = {
        docId: record.docId,
        mode: record.mode,
        fileName: record.fileName,
        bytes: record.bytes,
        openedAt: Date.now(),
      };
      if (record.mode === 'pdf' && record.bytes) {
        await PdfService.loadPdf(record.bytes, record.docId);
      } else if (record.mode === 'docx' && record.bytes) {
        const parsed = await DocxService.loadDocx(record.bytes, record.docId, record.fileName);
        setDocxBlocks(parsed.blocks);
        setDocxHeaderBlocks(parsed.headerBlocks ?? []);
        setStagedBlockCount(parsed.blocks.length);
      }
      setActiveDoc(doc);
      await HistoryService.addRecent(doc);
      refreshRecent();
      setView('editor');
    } catch (err: any) {
      setErrorMessage(`Could not reopen document: ${err?.message || 'data unavailable'}`);
      await HistoryService.removeRecent(record.docId);
      refreshRecent();
    } finally {
      setIsLoading(false);
    }
  };

  const handleRemoveRecent = async (docId: string) => {
    await HistoryService.removeRecent(docId);
    refreshRecent();
  };

  /** Opens a bundled template straight in the editor (fields panel included). */
  const handleOpenPrefilled = async (prefilled: PrefilledDoc) => {
    setIsLoading(true);
    setErrorMessage(null);
    latestFieldValuesRef.current = {};
    try {
      const res = await fetch(prefilled.path);
      if (!res.ok) throw new Error(`file not available (${res.status})`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const docId = `doc-${Date.now()}`;
      const parsed = await DocxService.loadDocx(bytes, docId, prefilled.fileName);
      const doc: LoadedDocument = {
        docId,
        mode: 'docx',
        fileName: prefilled.fileName,
        bytes,
        openedAt: Date.now(),
      };
      setDocxBlocks(parsed.blocks);
      setDocxHeaderBlocks(parsed.headerBlocks ?? []);
      setStagedBlockCount(parsed.blocks.length);
      setActiveDoc(doc);
      // Opening a bundled template must NOT touch history — only real
      // uploads appear in the Prefilled Docs grid.
      setView('editor');
    } catch (err: any) {
      setErrorMessage(`Could not open ${prefilled.fileName}: ${err?.message || 'load failed'}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleRestoreRecovery = async () => {
    setIsLoading(true);
    try {
      const session = await RecoveryService.getActiveRecoverySession();
      setRecoveryPrompt(null);
      if (!session) return;
      if (session.documentMode === 'pdf' && session.pdfData) {
        const docId = `doc-${Date.now()}`;
        const info = await PdfService.loadPdf(session.pdfData.fileBytes, docId);
        const doc: LoadedDocument = {
          docId,
          mode: 'pdf',
          fileName: session.fileName,
          bytes: session.pdfData.fileBytes,
          openedAt: Date.now(),
        };
        setStaged(doc);
        // Show the uploaded doc in the Prefilled Docs grid right away.
        HistoryService.addRecent(doc).then(refreshRecent);
        setStagedBlockCount(info.pageCount);
        // The PDF editor restores placed objects from the recovery snapshot
        (window as any).__ude_pending_recovery = session;
      } else if (session.documentMode === 'docx' && session.docxData) {
        await DocxService.loadDocx(new Uint8Array(0), session.docId, session.fileName).catch(() => undefined);
        const doc: LoadedDocument = {
          docId: session.docId,
          mode: 'docx',
          fileName: session.fileName,
          bytes: null,
          openedAt: Date.now(),
        };
        setDocxBlocks(session.docxData.blocks || []);
        setDocxHeaderBlocks([]);
        setStagedBlockCount((session.docxData.blocks || []).length);
        setStaged(doc);
        (window as any).__ude_pending_recovery = session;
      }
    } catch (err: any) {
      setErrorMessage(`Recovery failed: ${err?.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDiscardRecovery = async () => {
    setRecoveryPrompt(null);
    await RecoveryService.clearActiveSession();
  };

  const handleCloseEditor = () => {
    // Persist the field values filled during this editor session into the
    // draft it belongs to (the wizard summary stays open after Back).
    const values = latestFieldValuesRef.current;
    latestFieldValuesRef.current = {};
    if (wizardDraftId && Object.keys(values).length > 0) {
      setSentDocs(prev =>
        prev.map(d => (d.id === wizardDraftId ? { ...d, fields: { ...(d.fields ?? {}), ...values }, updatedAt: Date.now() } : d))
      );
      const existing = sentDocs.find(d => d.id === wizardDraftId);
      if (existing) {
        const updated: SentDocumentRecord = {
          ...existing,
          fields: { ...(existing.fields ?? {}), ...values },
          updatedAt: Date.now(),
        };
        void SentDocsService.put(updated).then(() => syncDraftPut(updated));
      }
    }
    setActiveDoc(null);
    setStaged(null);
    setView('home');
    refreshRecent();
  };

  /** Builds the public view link for a draft (requires its cloud signing token). */
  const handleCopyViewLink = async (record: SentDocumentRecord): Promise<string | null> => {
    const token = await fetchSigningToken(record.id);
    if (!token) {
      setErrorMessage('Cloud link not available for this document. It may not be synced yet — try again in a moment.');
      return null;
    }
    const url = `${window.location.origin}/view-document?token=${token}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Clipboard permission denied: fall back to a manual copy prompt.
      window.prompt('Copy the document link:', url);
    }
    return url;
  };

  /** Sends the open draft's sign link by email (local SMTP middleware). */
  const handleSendMail = async (to: string, subject: string, cc: string = '') => {
    const record = sentDocs.find(d => d.id === wizardDraftId);
    if (!record) {
      setMailError('No open document found. Open a document and try again.');
      return;
    }
    setMailSending(true);
    setMailError(null);
    // Export the edited document (HR's spacing/edits + field values) so the
    // candidate sees exactly what HR sent — not the untouched template.
    let editedDocxB64: string | undefined;
    const editor = latestBlocksRef.current;
    if (editor && activeDoc && editor.docId === activeDoc.docId) {
      try {
        const bytes = await DocxService.exportDocx(editor.docId, editor.blocks);
        editedDocxB64 = uint8ToBase64(bytes);
      } catch {
        // Export failed — fall back to the template for this send.
      }
    }
    // First send flips a draft to "sent" so the dashboard reflects the mailing.
    const nextStatus = record.status === 'draft' ? 'sent' : record.status;
    const synced: SentDocumentRecord = {
      ...record,
      status: nextStatus,
      updatedAt: Date.now(),
      ...(editedDocxB64 ? { editedDocxB64 } : {}),
    };
    await syncDraftPut(synced);
    const token = await fetchSigningToken(record.id);
    if (!token) {
      setMailError('Cloud link not available for this document. It may not be synced yet — try again in a moment.');
      setMailSending(false);
      return;
    }
    const viewUrl = `${window.location.origin}/sign/${token}`;
    const html = buildMailHtml({
      clientName: record.clientName,
      docLabel: getSentDocMeta(record.docType).label,
      viewUrl,
    });
    const sendError = await sendMailRequest({ to, ...(cc ? { cc } : {}), subject, html });
    if (sendError) {
      setMailError(sendError);
      setMailSending(false);
      return;
    }
    setSentDocs(prev => prev.map(d => (d.id === record.id ? synced : d)));
    void SentDocsService.put(synced);
    // Tracking + audit trail: stamp sent_at and record the mailing.
    void markSentById(record.id);
    void logAuditEvent(record.id, 'HR', 'sent', cc ? { to, cc } : { to });
    setMailSending(false);
    setSendMailOpen(false);
    // Confirmation popup: what went out, to whom, through which HR account.
    setMailSentInfo({
      docName: getSentDocMeta(record.docType).label,
      candidateName: record.clientName,
      candidateEmail: to,
      ccEmail: cc || null,
    });
  };

  /** Live tracking data for one document (cloud row + audit trail events). */
  const handleFetchTracking = async (id: string): Promise<{ doc: DocumentTrackingRow; events: AuditEventRow[] } | null> => {
    const doc = await fetchDocumentById(id);
    if (!doc) return null;
    const events = await fetchAuditTrail(id);
    return { doc, events };
  };

  /** Downloads the signed-copy PDF generated when the client signed. */
  const handleDownloadSignedPdf = async (record: SentDocumentRecord) => {
    const dataUrl = await fetchSignedPdfUrl(record.id);
    if (!dataUrl) {
      setErrorMessage('Signed PDF copy not available yet. It is generated automatically when the client signs.');
      return;
    }
    const safeClient = (record.clientName || 'client').replace(/[^\w.-]+/g, '_');
    downloadDataUrl(dataUrl, `Signed_${getSentDocMeta(record.docType).label.replace(/\s+/g, '_')}_${safeClient}.pdf`);
  };

  const sendMailRecord = wizardDraftId ? sentDocs.find(d => d.id === wizardDraftId) ?? null : null;

  if (publicRoute) {
    return publicRoute.page === 'sign'
      ? <PublicViewPage mode="sign" initialToken={publicRoute.token} />
      : <PublicViewPage mode="view" />;
  }

  if (!authed) {
    return (
      <LoginScreen
        onLogin={account => {
          startSession(account);
          setRole(account.role);
          setAuthed(true);
        }}
      />
    );
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#fff8f3] text-slate-800 flex-col">
      {/* Recovery banner */}
      {recoveryPrompt && view === 'home' && (
        <div className="bg-amber-50 border-b border-amber-200 px-6 py-2.5 flex items-center justify-between text-sm">
          <span className="text-amber-800">
            An unsaved editing session for <strong>{recoveryPrompt.fileName}</strong> was found in this browser.
          </span>
          <div className="flex items-center space-x-2">
            <button
              onClick={handleRestoreRecovery}
              className="px-3 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs font-semibold"
            >
              Restore
            </button>
            <button
              onClick={handleDiscardRecovery}
              className="px-3 py-1 bg-white border border-amber-300 text-amber-700 rounded-lg text-xs font-semibold hover:bg-amber-100"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        <SidebarFieldsContext.Provider value={setFieldsPanel}>
          <AppSidebar
            docCount={recentDocs.length}
            activeDocName={activeDoc?.fileName ?? null}
            activeDocMode={activeDoc?.mode ?? null}
            isLoading={isLoading}
            view={homeView}
            onNavigate={setHomeView}
            fieldsPanel={fieldsPanel}
            onPickFile={handlePickFile}
            onSignOut={() => {
              clearSession();
              setAuthed(false);
            }}
            role={role}
            sendMailEnabled={!!sendMailRecord && role === 'admin'}
            onSendMail={() => {
              setMailError(null);
              setSendMailOpen(true);
            }}
          />
          <div className="flex-1 flex flex-col overflow-hidden">
            {view === 'home' ? (
              <HomeScreen
                view={homeView}
                staged={staged}
                stagedPageCount={stagedBlockCount}
                isLoading={isLoading}
                recentDocs={recentDocs}
                errorMessage={errorMessage}
                sentDocs={sentDocs}
                wizardDraftId={wizardDraftId}
                role={role}
                onNavigate={setHomeView}
                onCreateDraft={handleCreateDraft}
                onOpenSent={handleOpenSent}
                onDownloadSent={handleDownloadSent}
                onCopyViewLink={handleCopyViewLink}
                onDeleteSent={handleDeleteSent}
                onFetchTracking={handleFetchTracking}
                onDownloadSignedPdf={handleDownloadSignedPdf}
                onDoneWizard={handleDoneWizard}
                onOpenInEditor={handleOpenInEditor}
                onOpenRecent={handleOpenRecent}
                onRenameRecent={handleRenameRecent}
                onRemoveRecent={handleRemoveRecent}
                onDismissError={() => setErrorMessage(null)}
              />
            ) : activeDoc ? (
              activeDoc.mode === 'pdf' ? (
                <PdfEditor key={activeDoc.docId} doc={activeDoc} onBack={handleCloseEditor} />
              ) : (
                <DocxEditor
                  key={activeDoc.docId}
                  doc={activeDoc}
                  initialBlocks={docxBlocks}
                  headerBlocks={docxHeaderBlocks}
                  onBack={handleCloseEditor}
                  onValuesSnapshot={handleValuesSnapshot}
                  onBlocksSnapshot={handleBlocksSnapshot}
                />
              )
            ) : null}
          </div>
        </SidebarFieldsContext.Provider>
      </div>

      {/* Gmail-style compose popup for the open wizard draft */}
      {sendMailRecord && (
        <SendMailModal
          open={sendMailOpen}
          clientName={sendMailRecord.clientName}
          clientEmail={sendMailRecord.clientEmail}
          docLabel={getSentDocMeta(sendMailRecord.docType).label}
          onClose={() => setSendMailOpen(false)}
          onSend={handleSendMail}
          sending={mailSending}
          error={mailError}
        />
      )}

      {/* Sent-confirmation popup — Done redirects to the dashboard */}
      <MailSentModal
        open={mailSentInfo !== null}
        docName={mailSentInfo?.docName ?? ''}
        candidateName={mailSentInfo?.candidateName ?? ''}
        candidateEmail={mailSentInfo?.candidateEmail ?? ''}
        ccEmail={mailSentInfo?.ccEmail ?? null}
        hrEmail={getSessionEmail()}
        onDone={() => {
          setMailSentInfo(null);
          setActiveDoc(null);
          setStaged(null);
          setHomeView('dashboard');
          setView('home');
        }}
      />
    </div>
  );
};

export default App;
