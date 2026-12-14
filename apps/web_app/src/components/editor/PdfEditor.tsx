import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  InsertedImageObject,
  InsertedTextObject,
  LoadedDocument,
  PageViewportInfo,
  PdfTextItem,
  PlacedObject,
  SignatureObject,
  ToolMode,
} from '../../types/document';
import { PdfService } from '../../services/pdfService';
import { OcrService, OcrResult } from '../../services/ocrService';
import { RecoveryService } from '../../services/recoveryService';
import { HistoryService } from '../../services/historyService';
import { convertPdfToDocx } from '../../services/conversionService';
import { downloadBytes, stripExtension } from '../../services/downloadHelper';
import { ExportModal } from './ExportModal';
import { SignatureModal } from './SignatureModal';
import { SaveStatus } from './SaveControls';
import { TopBar, ToolsBar } from './pdf/EditorToolbar';
import { PageViewer, PendingImage, TextEditTarget } from './pdf/PageViewer';
import { ThumbnailsSidebar } from './pdf/ThumbnailsSidebar';
import { PropertiesPanel } from './pdf/PropertiesPanel';
import { BusyOverlay, ConfirmDialog, OcrResultPanel, StatusMessage, StatusToast } from './pdf/EditorOverlays';
import { generateObjectId, useEditorHistory } from './pdf/useEditorHistory';

const DEFAULT_TEXT_SIZE = 14;

export const PdfEditor: React.FC<{ doc: LoadedDocument; onBack: () => void }> = ({ doc, onBack }) => {
  const { state, setState, stateRef, checkpoint, replaceState, undo, redo, canUndo, canRedo } = useEditorHistory(
    doc.bytes,
    []
  );

  const [viewports, setViewports] = useState<PageViewportInfo[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [tool, setTool] = useState<ToolMode>('select');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingImage, setPendingImage] = useState<PendingImage | null>(null);
  const [textItems, setTextItems] = useState<PdfTextItem[] | null>(null);
  const [textEditTarget, setTextEditTarget] = useState<TextEditTarget | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [showSignature, setShowSignature] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusMessage | null>(null);
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<number | null>(null);
  const [ocrResult, setOcrResult] = useState<OcrResult | null>(null);
  const [ocrConfirmOpen, setOcrConfirmOpen] = useState(false);
  const [docVersion, setDocVersion] = useState(0);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');

  const loadedBytesRef = useRef<Uint8Array | null>(doc.bytes);
  const textItemsPageRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const coalesceRef = useRef<{ key: string; time: number } | null>(null);

  const pageCount = viewports.length;
  const currentViewport = viewports[currentPage - 1];

  // ---- Mount: recovery seed + document info -------------------------------
  useEffect(() => {
    mountedRef.current = true;
    const boot = async () => {
      const recovery = (window as any).__ude_pending_recovery;
      if (
        recovery &&
        recovery.documentMode === 'pdf' &&
        recovery.fileName === doc.fileName &&
        recovery.pdfData?.placedObjects
      ) {
        // Bytes come from doc (already loaded by App); only placed objects are restored.
        replaceState({ fileBytes: doc.bytes, placedObjects: recovery.pdfData.placedObjects as PlacedObject[] });
        delete (window as any).__ude_pending_recovery;
        setStatus({ type: 'info', text: 'Recovered your unsaved edits from the previous session.' });
      }

      try {
        const info = (await PdfService.getInfo(doc.docId)) || (doc.bytes ? await PdfService.loadPdf(doc.bytes, doc.docId) : null);
        if (!mountedRef.current) return;
        if (info) setViewports(info.viewports);
      } catch (err: any) {
        setStatus({ type: 'error', text: `Failed to load document: ${err?.message || 'unknown error'}` });
      }
    };
    boot();
    return () => {
      mountedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Reload PDF.js whenever working bytes change -------------------------
  useEffect(() => {
    const bytes = state.fileBytes;
    if (!bytes || bytes === loadedBytesRef.current) return;
    let cancelled = false;
    (async () => {
      try {
        const info = await PdfService.reloadPdf(bytes, doc.docId);
        if (cancelled) return;
        loadedBytesRef.current = bytes;
        setViewports(info.viewports);
        setCurrentPage(p => Math.min(p, info.pageCount));
        setDocVersion(v => v + 1);
        textItemsPageRef.current = null;
        setTextItems(null);
        setTextEditTarget(null);
      } catch (err: any) {
        if (!cancelled) setStatus({ type: 'error', text: `Failed to update viewer: ${err?.message || 'unknown error'}` });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [state.fileBytes, doc.docId]);

  // ---- Autosave (debounced 1.5s) -------------------------------------------
  useEffect(() => {
    const timer = setTimeout(() => {
      if (state.fileBytes) {
        RecoveryService.saveSnapshot({
          docId: doc.docId,
          documentMode: 'pdf',
          fileName: doc.fileName,
          timestamp: Date.now(),
          pdfData: { fileBytes: state.fileBytes, placedObjects: state.placedObjects },
        });
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [state, doc.docId, doc.fileName]);

  // ---- Auto-dismiss non-error status messages ------------------------------
  useEffect(() => {
    if (!status || status.type === 'error') return;
    const timer = setTimeout(() => setStatus(null), 5000);
    return () => clearTimeout(timer);
  }, [status]);

  // ---- Save status tracking -------------------------------------------------
  const firstStateRef = useRef(true);
  useEffect(() => {
    if (firstStateRef.current) {
      firstStateRef.current = false;
      return;
    }
    setSaveStatus('unsaved');
  }, [state]);

  const handleSave = useCallback(async () => {
    const bytes = stateRef.current.fileBytes;
    if (!bytes) return;
    setSaveStatus('saving');
    try {
      const out = await PdfService.exportEditedPdf(bytes, stateRef.current.placedObjects);
      await HistoryService.addRecent({ ...doc, bytes: out });
      setSaveStatus('saved');
      setStatus({ type: 'success', text: 'Document saved to this browser.' });
    } catch (err: any) {
      setSaveStatus('unsaved');
      setStatus({ type: 'error', text: `Saving failed: ${err?.message || 'unknown error'}` });
    }
  }, [doc]);

  // ---- Keyboard shortcuts ---------------------------------------------------
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      } else if (e.key === 'Escape') {
        setTextEditTarget(null);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [undo, redo, handleSave]);

  // ---- Generic byte-level operation runner ---------------------------------
  const runByteOp = useCallback(
    async (
      label: string,
      op: (bytes: Uint8Array) => Promise<Uint8Array>,
      options?: { remapObjects?: (objects: PlacedObject[]) => PlacedObject[]; successMessage?: string }
    ) => {
      const bytes = stateRef.current.fileBytes;
      if (!bytes) return;
      setBusy(label);
      setStatus(null);
      try {
        const next = await op(bytes);
        if (!mountedRef.current) return;
        checkpoint();
        setState(prev => ({
          fileBytes: next,
          placedObjects: options?.remapObjects ? options.remapObjects(prev.placedObjects) : prev.placedObjects,
        }));
        if (options?.successMessage) setStatus({ type: 'success', text: options.successMessage });
      } catch (err: any) {
        setStatus({ type: 'error', text: err?.message || 'Operation failed' });
      } finally {
        setBusy(null);
      }
    },
    [checkpoint, setState, stateRef]
  );

  // ---- Placed object mutation ----------------------------------------------
  const checkpointCoalesced = useCallback(
    (key: string) => {
      const now = Date.now();
      const last = coalesceRef.current;
      if (!last || last.key !== key || now - last.time > 1200) checkpoint();
      coalesceRef.current = { key, time: now };
    },
    [checkpoint]
  );

  const updateObject = useCallback(
    (id: string, patch: Partial<PlacedObject>) => {
      setState(prev => ({
        ...prev,
        placedObjects: prev.placedObjects.map(o => (o.id === id ? ({ ...o, ...patch } as PlacedObject) : o)),
      }));
    },
    [setState]
  );

  const deleteObject = useCallback(
    (id: string) => {
      checkpoint();
      setState(prev => ({ ...prev, placedObjects: prev.placedObjects.filter(o => o.id !== id) }));
      setSelectedId(null);
    },
    [checkpoint, setState]
  );

  const appendObject = useCallback(
    (obj: PlacedObject, options?: { switchToSelect?: boolean }) => {
      checkpoint();
      setState(prev => ({ ...prev, placedObjects: [...prev.placedObjects, obj] }));
      setSelectedId(obj.id);
      if (options?.switchToSelect) setTool('select');
    },
    [checkpoint, setState]
  );

  const pageObjects = state.placedObjects.filter(o => o.pageNumber === currentPage);
  const selectedObject = state.placedObjects.find(o => o.id === selectedId) || null;

  // ---- Click-to-place tools -------------------------------------------------
  const handlePlaceText = (x: number, y: number) => {
    const obj: InsertedTextObject = {
      id: generateObjectId('txt'),
      type: 'text',
      pageNumber: currentPage,
      x,
      y,
      text: 'New text',
      fontSize: DEFAULT_TEXT_SIZE,
      fontFamily: 'Helvetica',
      color: '#111827',
      isBold: false,
      isItalic: false,
    };
    appendObject(obj, { switchToSelect: true });
  };

  const handlePlaceImage = async (x: number, y: number) => {
    if (!pendingImage) return;
    const img = pendingImage;
    setPendingImage(null);
    try {
      const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve({ w: el.width, h: el.height });
        el.onerror = () => reject(new Error('Invalid image data'));
        el.src = img.dataUrl;
      });
      // Render at 96 DPI -> PDF points (72/96) with a sane size cap.
      let w = dims.w * 0.75;
      let h = dims.h * 0.75;
      const maxW = (currentViewport?.width || 595) * 0.8;
      const maxH = (currentViewport?.height || 842) * 0.8;
      if (w > maxW) {
        h = (h * maxW) / w;
        w = maxW;
      }
      if (h > maxH) {
        w = (w * maxH) / h;
        h = maxH;
      }
      const obj: InsertedImageObject = {
        id: generateObjectId('img'),
        type: 'image',
        pageNumber: currentPage,
        x,
        y,
        width: Math.round(w),
        height: Math.round(h),
        dataUrl: img.dataUrl,
        mimeType: img.mimeType,
      };
      appendObject(obj, { switchToSelect: true });
    } catch (err: any) {
      setStatus({ type: 'error', text: err?.message || 'Could not place image' });
    }
  };

  const handleSignatureApply = async (dataUrl: string) => {
    setShowSignature(false);
    try {
      const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve({ w: el.width, h: el.height });
        el.onerror = () => reject(new Error('Invalid signature data'));
        el.src = dataUrl;
      });
      const pageW = currentViewport?.width || 595;
      const pageH = currentViewport?.height || 842;
      const width = 170;
      const height = Math.max(40, (width * dims.h) / dims.w);
      const obj: SignatureObject = {
        id: generateObjectId('sig'),
        type: 'signature',
        pageNumber: currentPage,
        x: (pageW - width) / 2,
        y: pageH * 0.4,
        width,
        height,
        dataUrl,
      };
      appendObject(obj, { switchToSelect: true });
      setStatus({ type: 'info', text: 'Signature placed — drag it into position.' });
    } catch (err: any) {
      setStatus({ type: 'error', text: err?.message || 'Could not place signature' });
    }
  };

  // ---- Text-layer selection editing ----------------------------------------
  const loadTextItems = useCallback(async () => {
    if (textItemsPageRef.current === currentPage) return;
    try {
      const { items } = await PdfService.extractPageTextItems(doc.docId, currentPage);
      textItemsPageRef.current = currentPage;
      setTextItems(items);
    } catch {
      textItemsPageRef.current = currentPage;
      setTextItems([]);
    }
  }, [doc.docId, currentPage]);

  const handleTextReplace = async (replacement: string) => {
    const bytes = stateRef.current.fileBytes;
    if (!bytes || !textEditTarget) return;
    setBusy('Replacing text…');
    setStatus(null);
    try {
      const { modifiedBytes, replaced } = await PdfService.replaceTextInContentStream(
        bytes,
        textEditTarget.item.str,
        replacement,
        currentPage
      );
      if (!replaced) {
        setStatus({
          type: 'error',
          text: 'This text uses an embedded font encoding that cannot be edited directly.',
        });
      } else {
        checkpoint();
        setState(prev => ({ ...prev, fileBytes: modifiedBytes }));
        setStatus({ type: 'success', text: 'Text replaced successfully.' });
      }
      setTextEditTarget(null);
    } catch (err: any) {
      setStatus({ type: 'error', text: err?.message || 'Text replacement failed' });
    } finally {
      setBusy(null);
    }
  };

  // ---- Page / document operations -------------------------------------------
  const handleRotate = (page: number, delta: number) =>
    runByteOp('Rotating page…', b => PdfService.rotatePage(b, page, delta), { successMessage: `Page ${page} rotated.` });

  const handleDeletePage = (page: number) =>
    runByteOp('Deleting page…', b => PdfService.deletePage(b, page), {
      remapObjects: objects =>
        objects
          .filter(o => o.pageNumber !== page)
          .map(o => (o.pageNumber > page ? ({ ...o, pageNumber: o.pageNumber - 1 } as PlacedObject) : o)),
      successMessage: `Page ${page} deleted.`,
    });

  const handleMovePage = (from: number, to: number) => {
    setCurrentPage(to);
    return runByteOp('Moving page…', b => PdfService.movePage(b, from, to), {
      remapObjects: objects =>
        objects.map(o => {
          if (o.pageNumber === from) return { ...o, pageNumber: to } as PlacedObject;
          if (from < to && o.pageNumber > from && o.pageNumber <= to)
            return { ...o, pageNumber: o.pageNumber - 1 } as PlacedObject;
          if (from > to && o.pageNumber >= to && o.pageNumber < from)
            return { ...o, pageNumber: o.pageNumber + 1 } as PlacedObject;
          return o;
        }),
      successMessage: `Page moved from ${from} to ${to}.`,
    });
  };

  const handleMergeFile = async (file: File) => {
    try {
      const extra = new Uint8Array(await file.arrayBuffer());
      await runByteOp('Merging PDF…', b => PdfService.mergePdf(b, extra), {
        successMessage: `Merged ${file.name} into this document.`,
      });
    } catch (err: any) {
      setStatus({ type: 'error', text: `Could not read ${file.name}: ${err?.message || 'invalid PDF'}` });
    }
  };

  const handleSplit = async (startPage: number, endPage: number) => {
    const bytes = stateRef.current.fileBytes;
    if (!bytes) return;
    setBusy('Splitting…');
    setStatus(null);
    try {
      const out = await PdfService.splitPdf(bytes, startPage, endPage);
      const range = startPage === endPage ? `page-${startPage}` : `pages-${startPage}-${endPage}`;
      downloadBytes(out, `${stripExtension(doc.fileName)}_${range}.pdf`, 'application/pdf');
      setStatus({ type: 'success', text: `Split ${range} into a new PDF.` });
    } catch (err: any) {
      setStatus({ type: 'error', text: err?.message || 'Split failed' });
    } finally {
      setBusy(null);
    }
  };

  const handleApplyPageNumbers = (opts: { position: 'bottom-left' | 'bottom-center' | 'bottom-right'; startNumber: number; fontSize: number }) =>
    runByteOp('Adding page numbers…', b => PdfService.addPageNumbers(b, opts), {
      successMessage: 'Page numbers added to all pages.',
    });

  // ---- OCR -------------------------------------------------------------------
  const runOcr = async () => {
    const bytes = stateRef.current.fileBytes;
    const vp = currentViewport;
    if (!bytes || !vp) return;
    setOcrRunning(true);
    setOcrProgress(0);
    setOcrResult(null);
    try {
      const scale = 2;
      const canvas = document.createElement('canvas');
      await PdfService.renderPageToCanvas(doc.docId, currentPage, canvas, scale);
      const result = await OcrService.recognizeImage(canvas, 'eng', (progress: number) => setOcrProgress(progress));
      const next = await OcrService.createSearchablePdf(
        bytes,
        currentPage - 1,
        result,
        vp.width,
        vp.height,
        canvas.width,
        canvas.height
      );
      const wordCount = result.words.filter(w => w.text.trim()).length;
      checkpoint();
      setState(prev => ({ ...prev, fileBytes: next }));
      setOcrResult(result);
      setStatus({ type: 'success', text: `OCR complete — ${wordCount} words recognized on page ${currentPage}.` });
    } catch (err: any) {
      setStatus({ type: 'error', text: `OCR failed: ${err?.message || 'unknown error'}` });
    } finally {
      setOcrRunning(false);
      setOcrProgress(null);
    }
  };

  const handleOcr = async () => {
    // Check for existing text first; ask before running on text pages.
    try {
      const { items } = await PdfService.extractPageTextItems(doc.docId, currentPage);
      if (items.length > 0) {
        setOcrConfirmOpen(true);
        return;
      }
    } catch {
      /* proceed with OCR if text extraction fails */
    }
    runOcr();
  };

  // ---- Export ----------------------------------------------------------------
  const handleExport = async (format: 'pdf' | 'docx') => {
    const bytes = stateRef.current.fileBytes;
    if (!bytes) throw new Error('No document bytes available');
    if (format === 'pdf') {
      const out = await PdfService.exportEditedPdf(bytes, stateRef.current.placedObjects);
      downloadBytes(out, `edited_${doc.fileName}`, 'application/pdf');
    } else {
      const out = await convertPdfToDocx(bytes, doc.fileName);
      downloadBytes(
        out,
        `${stripExtension(doc.fileName)}.docx`,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
    }
  };

  // ---- Image picking -----------------------------------------------------------
  const handlePickImage = async (file: File) => {
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error('Could not read image file'));
        reader.readAsDataURL(file);
      });
      const mime: PendingImage['mimeType'] = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      setPendingImage({ dataUrl, mimeType: mime });
      setTool('insertImage');
      setStatus({ type: 'info', text: 'Click on the page to place the image.' });
    } catch (err: any) {
      setStatus({ type: 'error', text: err?.message || 'Could not load image' });
    }
  };

  if (!currentViewport) {
    return (
      <div className="flex-1 flex items-center justify-center bg-slate-50">
        <div className="text-sm text-slate-500">Loading document…</div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden relative">
      <TopBar
        fileName={doc.fileName}
        onBack={onBack}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        zoom={zoom}
        onZoomChange={setZoom}
        currentPage={currentPage}
        pageCount={pageCount}
        onPageChange={setCurrentPage}
        onExport={() => setShowExport(true)}
        busy={!!busy}
        saveStatus={saveStatus}
        onSave={() => void handleSave()}
      />

      <ToolsBar
        tool={tool}
        onToolChange={t => {
          setTool(t);
          setTextEditTarget(null);
        }}
        pendingImageName={pendingImage ? 'image ready' : null}
        onPickImage={handlePickImage}
        onSignature={() => setShowSignature(true)}
        onMergeFile={handleMergeFile}
        onApplyPageNumbers={handleApplyPageNumbers}
        onSplit={handleSplit}
        onOcr={handleOcr}
        ocrRunning={ocrRunning}
        busy={!!busy || ocrRunning}
        pageCount={pageCount}
      />

      <div className="flex-1 flex overflow-hidden">
        <ThumbnailsSidebar
          docId={doc.docId}
          pageCount={pageCount}
          pageWidthsPt={viewports.map(v => v.width)}
          docVersion={docVersion}
          currentPage={currentPage}
          busy={!!busy || ocrRunning}
          onSelectPage={setCurrentPage}
          onRotatePage={handleRotate}
          onDeletePage={handleDeletePage}
          onMovePage={handleMovePage}
        />

        <div className="flex-1 overflow-auto bg-slate-100 relative">
          <PageViewer
            docId={doc.docId}
            pageNumber={currentPage}
            pageWidthPt={currentViewport.width}
            pageHeightPt={currentViewport.height}
            zoom={zoom}
            tool={tool}
            docVersion={docVersion}
            objects={pageObjects}
            selectedId={selectedId}
            pendingImage={pendingImage}
            textItems={textItems}
            textEditTarget={textEditTarget}
            onTextItemSelect={item => setTextEditTarget({ item })}
            onTextReplace={handleTextReplace}
            onTextEditClose={() => setTextEditTarget(null)}
            onSelectObject={setSelectedId}
            onUpdateObject={updateObject}
            onBeginGesture={checkpoint}
            onPlaceText={handlePlaceText}
            onPlaceImage={handlePlaceImage}
            onCreateObject={obj => appendObject(obj)}
            onTextLayerNeeded={loadTextItems}
          />

          {ocrResult && <OcrResultPanel result={ocrResult} onClose={() => setOcrResult(null)} />}
          {busy && <BusyOverlay label={busy} progress={ocrRunning ? ocrProgress : null} />}
        </div>

        {selectedObject && (
          <PropertiesPanel
            object={selectedObject}
            onUpdate={patch => {
              checkpointCoalesced(`${selectedObject.id}:${Object.keys(patch).join(',')}`);
              updateObject(selectedObject.id, patch);
            }}
            onDelete={() => deleteObject(selectedObject.id)}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>

      {showExport && (
        <ExportModal mode="pdf" onClose={() => setShowExport(false)} onExport={handleExport} />
      )}

      {showSignature && (
        <SignatureModal onClose={() => setShowSignature(false)} onApply={handleSignatureApply} />
      )}

      {ocrConfirmOpen && (
        <ConfirmDialog
          title="Page already contains text"
          message={`Page ${currentPage} appears to have an existing text layer. Running OCR will add an invisible recognition layer on top. Continue?`}
          confirmLabel="Run OCR anyway"
          onConfirm={() => {
            setOcrConfirmOpen(false);
            runOcr();
          }}
          onCancel={() => setOcrConfirmOpen(false)}
        />
      )}

      {status && <StatusToast status={status} onDismiss={() => setStatus(null)} />}
    </div>
  );
};
