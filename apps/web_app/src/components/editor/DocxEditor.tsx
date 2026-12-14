import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Undo2, Redo2, FileDown, FileText, AlertCircle } from 'lucide-react';
import { LoadedDocument } from '../../types/document';
import { DocxBlock, DocxRun, DocxTable, ParagraphStyle, TextAlignment } from '../../types/docx';
import {
  DocxService,
  applyFormatToRange,
  applyParagraphProps,
  createEmptyParagraph,
  createEmptyTable,
  deleteTextRange,
  genId,
  makeRun,
  mergeWithPreviousParagraph,
  replaceTextTracked,
  splitParagraphAtOffset,
  splitRunsAtOffset,
  FormatOp,
} from '../../services/docxService';
import { convertDocxToPdf } from '../../services/conversionService';
import { downloadBytes } from '../../services/downloadHelper';
import { HistoryService } from '../../services/historyService';
import { RecoveryService, RecoverySession } from '../../services/recoveryService';
import { ExportModal } from './ExportModal';
import { SaveControls, SaveStatus } from './SaveControls';
import { DocxToolbar } from './docx/DocxToolbar';
import { ParagraphBlock } from './docx/ParagraphBlock';
import { TableBlock } from './docx/TableBlock';
import { HeaderBlockView } from './docx/HeaderBlockView';
import { ImageResizeOverlay, MoveTarget } from './docx/ImageResizeOverlay';
import { EditableFieldsPanel } from '../sidebar/EditableFieldsPanel';
import { useSidebarFieldsPanel } from '../sidebar/SidebarFieldsContext';
import {
  ActiveFormat,
  getSelectionRangeInParagraph,
  readFormatAtSelection,
  setSelectionRangeInParagraph,
} from './docx/domSelection';

interface DocxEditorProps {
  doc: LoadedDocument;
  initialBlocks: DocxBlock[];
  /** Read-only header content (logo etc.) rendered above the body. */
  headerBlocks?: DocxBlock[];
  onBack: () => void;
  /** Reports the editable-field values currently applied (token -> value). */
  onValuesSnapshot?: (values: Record<string, string>) => void;
  /** Reports the current blocks on every edit (used to export the edited docx at send time). */
  onBlocksSnapshot?: (blocks: DocxBlock[]) => void;
}

interface ToastMessage {
  kind: 'error' | 'info';
  text: string;
}

interface SelectionInfo {
  el: HTMLElement;
  blockId: string;
  start: number;
  end: number;
}

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
};

/** Maximum image width in points (printable width of the editor page). */
const MAX_IMAGE_WIDTH_PT = 460;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('File could not be read.'));
    reader.readAsDataURL(file);
  });
}

function loadImageDimensions(dataUrl: string): Promise<{ widthPx: number; heightPx: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ widthPx: img.naturalWidth, heightPx: img.naturalHeight });
    img.onerror = () => reject(new Error('Image could not be decoded.'));
    img.src = dataUrl;
  });
}

/** Tokens HR never fills: employee identity/date are merged automatically when the candidate signs. */
const EMPLOYEE_SIGNING_TOKENS = new Set(['[EMPLOYEE FULL LEGAL NAME]', '[EMPLOYEE ACCEPTANCE DATE]']);

/**
 * Replaces every occurrence of `token` inside table cell text (cells are plain
 * strings, unlike paragraph runs) and reports the touched cell ids, so later
 * keystrokes can update exactly those cells in place.
 */
function replaceTokenInTables(
  blocks: DocxBlock[],
  token: string,
  value: string,
): { blocks: DocxBlock[]; cellIds: string[] } {
  const cellIds: string[] = [];
  let changed = false;
  const next = blocks.map(b => {
    if (b.type !== 'table') return b;
    let tableChanged = false;
    const rows = b.data.rows.map(row => ({
      ...row,
      cells: row.cells.map(cell => {
        if (!cell.text.includes(token)) return cell;
        tableChanged = true;
        cellIds.push(cell.id);
        return { ...cell, text: cell.text.split(token).join(value) };
      }),
    }));
    if (!tableChanged) return b;
    changed = true;
    return { ...b, data: { ...b.data, rows } };
  });
  return { blocks: changed ? next : blocks, cellIds };
}

const DEFAULT_FORMAT: ActiveFormat = {
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
  fontFamily: 'Calibri',
  fontSizePt: 12,
  colorHex: '#000000',
  highlightHex: null,
};

export const DocxEditor: React.FC<DocxEditorProps> = ({ doc, initialBlocks, headerBlocks = [], onBack, onValuesSnapshot, onBlocksSnapshot }) => {
  const [blocks, setBlocks] = useState<DocxBlock[]>(initialBlocks);
  const [fmt, setFmt] = useState<ActiveFormat>(DEFAULT_FORMAT);
  const [activeParagraphId, setActiveParagraphId] = useState<string | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [historyInfo, setHistoryInfo] = useState({ canUndo: false, canRedo: false });
  const [renderVersions, setRenderVersions] = useState<Record<string, number>>({});
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [selectedImage, setSelectedImage] = useState<{
    img: HTMLImageElement;
    blockId: string;
    mediaPath: string;
  } | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const blocksRef = useRef<DocxBlock[]>(initialBlocks);
  const pastRef = useRef<DocxBlock[][]>([]);
  const futureRef = useRef<DocxBlock[][]>([]);
  const lastCommitRef = useRef<{ key: string; time: number } | null>(null);
  const lastFocusedBlockRef = useRef<string | null>(null);

  // ------------------------------------------------------------------ toasts
  const showToast = useCallback((text: string, kind: ToastMessage['kind'] = 'error') => {
    setToast({ kind, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // ------------------------------------------------------- history & commits
  const commitBlocks = useCallback((next: DocxBlock[], coalesceKey?: string) => {
    const prev = blocksRef.current;
    if (next === prev) return;
    const now = Date.now();
    const last = lastCommitRef.current;
    const coalesce = !!coalesceKey && !!last && last.key === coalesceKey && now - last.time < 900;
    if (!coalesce) {
      pastRef.current = [...pastRef.current.slice(-149), prev];
      futureRef.current = [];
    }
    lastCommitRef.current = coalesceKey ? { key: coalesceKey, time: now } : null;
    blocksRef.current = next;
    setBlocks(next);
    setHistoryInfo({ canUndo: pastRef.current.length > 0, canRedo: false });
  }, []);

  const bumpVersions = useCallback((blockIds: string[]) => {
    setRenderVersions(prev => {
      const next = { ...prev };
      let changed = false;
      for (const id of blockIds) {
        next[id] = (next[id] || 0) + 1;
        changed = true;
      }
      return changed ? next : prev;
    });
  }, []);

  const undo = useCallback(() => {
    const prev = pastRef.current.pop();
    if (!prev) return;
    futureRef.current.push(blocksRef.current);
    blocksRef.current = prev;
    setBlocks(prev);
    lastCommitRef.current = null;
    setHistoryInfo({ canUndo: pastRef.current.length > 0, canRedo: true });
    bumpVersions(prev.map(b => b.id));
  }, [bumpVersions]);

  const redo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) return;
    pastRef.current.push(blocksRef.current);
    blocksRef.current = next;
    setBlocks(next);
    lastCommitRef.current = null;
    setHistoryInfo({ canUndo: true, canRedo: futureRef.current.length > 0 });
    bumpVersions(next.map(b => b.id));
  }, [bumpVersions]);

  // ------------------------------------------------------- recovery & autosave
  useEffect(() => {
    const pending = (window as unknown as { __ude_pending_recovery?: RecoverySession }).__ude_pending_recovery;
    if (pending && pending.documentMode === 'docx' && pending.docxData?.blocks && pending.docxData.blocks.length > 0) {
      const recovered = pending.docxData.blocks;
      blocksRef.current = recovered;
      setBlocks(recovered);
      bumpVersions(recovered.map(b => b.id));
    }
    delete (window as unknown as { __ude_pending_recovery?: RecoverySession }).__ude_pending_recovery;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      RecoveryService.saveSnapshot({
        docId: doc.docId,
        documentMode: 'docx',
        fileName: doc.fileName,
        timestamp: Date.now(),
        docxData: { blocks },
      });
    }, 800);
    return () => clearTimeout(t);
  }, [blocks, doc.docId, doc.fileName]);

  // ------------------------------------------------------------- save to browser
  const handleSave = useCallback(
    async (options?: { silent?: boolean }) => {
      setSaveStatus('saving');
      try {
        const bytes = await DocxService.exportDocx(doc.docId, blocksRef.current);
        await HistoryService.addRecent({
          docId: doc.docId,
          mode: 'docx',
          fileName: doc.fileName,
          bytes,
          openedAt: doc.openedAt,
        });
        setSaveStatus('saved');
        if (!options?.silent) showToast('Document saved to this browser.', 'info');
      } catch (err) {
        setSaveStatus('unsaved');
        showToast(err instanceof Error ? err.message : 'Saving failed.', 'error');
      }
    },
    [doc.docId, doc.fileName, doc.openedAt, showToast]
  );

  // Auto-save: persist to recent documents 3s after the last edit.
  const initialBlocksRef = useRef(initialBlocks);
  useEffect(() => {
    if (blocks === initialBlocksRef.current) return;
    setSaveStatus(prev => (prev === 'saved' ? 'unsaved' : prev));
    const t = setTimeout(() => {
      void handleSave({ silent: true });
    }, 3000);
    return () => clearTimeout(t);
  }, [blocks, handleSave]);

  // ------------------------------------------------------------- selection
  const getSelectionInfo = useCallback((): SelectionInfo | null => {
    const sel = window.getSelection();
    const canvas = canvasRef.current;
    if (!sel || sel.rangeCount === 0 || !sel.anchorNode || !canvas || !canvas.contains(sel.anchorNode)) {
      return null;
    }
    const node = sel.anchorNode;
    const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    const blockEl = element?.closest('[data-block-id]');
    if (!blockEl || blockEl.getAttribute('data-block-type') !== 'paragraph') return null;
    const range = getSelectionRangeInParagraph(blockEl as HTMLElement);
    if (!range) return null;
    return {
      el: blockEl as HTMLElement,
      blockId: blockEl.getAttribute('data-block-id') || '',
      start: range.start,
      end: range.end,
    };
  }, []);

  // Keep toolbar format indicators in sync with the caret / selection.
  useEffect(() => {
    let raf = 0;
    const handler = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const sel = window.getSelection();
        const node = sel?.anchorNode;
        if (!node || !canvasRef.current?.contains(node)) return;
        const nextFmt = readFormatAtSelection();
        if (nextFmt) {
          setFmt(prev =>
            JSON.stringify(prev) === JSON.stringify(nextFmt) ? prev : nextFmt
          );
        }
        const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
        const blockEl = element?.closest('[data-block-id]');
        if (blockEl?.getAttribute('data-block-type') === 'paragraph') {
          const id = blockEl.getAttribute('data-block-id');
          if (id) setActiveParagraphId(prev => (prev === id ? prev : id));
        }
      });
    };
    document.addEventListener('selectionchange', handler);
    return () => {
      document.removeEventListener('selectionchange', handler);
      cancelAnimationFrame(raf);
    };
  }, []);

  const onFocusBlock = useCallback((blockId: string) => {
    lastFocusedBlockRef.current = blockId;
  }, []);

  /** Focuses a paragraph element and places the caret after the DOM re-syncs. */
  const focusParagraphSoon = useCallback((blockId: string, offset: number) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = canvasRef.current?.querySelector(
          `[data-block-id="${blockId}"] [contenteditable]`
        ) as HTMLElement | null;
        if (el) {
          el.focus();
          setSelectionRangeInParagraph(el, offset, offset);
        }
      });
    });
  }, []);

  // --------------------------------------------------------- editing actions
  const handleCommitRuns = useCallback(
    (blockId: string, runs: DocxRun[]) => {
      const next = blocksRef.current.map(b =>
        b.id === blockId && b.type === 'paragraph' ? { ...b, data: { ...b.data, runs } } : b
      );
      commitBlocks(next, `edit:${blockId}`);
    },
    [commitBlocks]
  );

  const handleSplit = useCallback(
    (blockId: string, start: number, end: number) => {
      let next = blocksRef.current;
      if (end > start) {
        next = next.map(b =>
          b.id === blockId && b.type === 'paragraph'
            ? { ...b, data: { ...b.data, runs: deleteTextRange(b.data.runs, start, end) } }
            : b
        );
      }
      next = splitParagraphAtOffset(next, blockId, start);
      const idx = next.findIndex(b => b.id === blockId);
      const newBlockId = idx >= 0 && next[idx + 1] ? next[idx + 1].id : null;
      commitBlocks(next);
      bumpVersions([blockId, ...(newBlockId ? [newBlockId] : [])]);
      if (newBlockId) focusParagraphSoon(newBlockId, 0);
    },
    [commitBlocks, bumpVersions, focusParagraphSoon]
  );

  const handleMergeBack = useCallback(
    (blockId: string) => {
      const result = mergeWithPreviousParagraph(blocksRef.current, blockId);
      if (!result) return;
      const idx = result.blocks.findIndex(b => b.id === blockId);
      const prevId = idx > 0 ? result.blocks[idx - 1].id : null;
      commitBlocks(result.blocks);
      bumpVersions(result.blocks.map(b => b.id));
      if (prevId) focusParagraphSoon(prevId, result.caretOffset);
    },
    [commitBlocks, bumpVersions, focusParagraphSoon]
  );

  const handleTableChange = useCallback(
    (blockId: string, data: DocxTable) => {
      const next = blocksRef.current.map(b =>
        b.id === blockId && b.type === 'table' ? { ...b, data } : b
      );
      commitBlocks(next, `table:${blockId}`);
    },
    [commitBlocks]
  );

  const handleImageMove = useCallback(
    (fromBlockId: string, mediaPath: string, rawTarget: MoveTarget) => {
      // Safe destination: if an inline target names a block that is not a
      // real top-level block (e.g. a nested table-cell paragraph), place the
      // image as its own paragraph at the document end instead of silently
      // cancelling the move — a drop must never look like it did nothing.
      const target: MoveTarget =
        rawTarget.kind === 'inline' &&
        !(rawTarget.blockId && blocksRef.current.some(b => b.id === rawTarget.blockId))
          ? { kind: 'own', blockId: null, align: 'left' }
          : rawTarget;
      // 1. Lift the image run out of its source paragraph.
      let imageRun: DocxRun | null = null;
      let stripped = blocksRef.current.map(b => {
        if (b.id !== fromBlockId || b.type !== 'paragraph') return b;
        const runs: DocxRun[] = [];
        for (const r of b.data.runs) {
          if (r.image && r.image.mediaPath === mediaPath && !imageRun) {
            imageRun = r;
            continue;
          }
          runs.push(r);
        }
        return { ...b, data: { ...b.data, runs: runs.length > 0 ? runs : [makeRun('')] } };
      });
      if (!imageRun) return;
      const movedRun = imageRun;

      /** A paragraph with no text and no images is a leftover blank line. */
      const isBlank = (b: DocxBlock) =>
        b.type === 'paragraph' && b.data.runs.every(r => !r.image && r.text.length === 0);
      /** Drops the source paragraph if the move left it empty. */
      const withBlankRemoved = (blocks: DocxBlock[], placedIn: string | null): DocxBlock[] => {
        if (placedIn === fromBlockId) return blocks;
        if (blocks.length <= 1) return blocks;
        const src = blocks.find(b => b.id === fromBlockId);
        if (src && isBlank(src)) return blocks.filter(b => b.id !== fromBlockId);
        return blocks;
      };

      // 2. Insert at the drop position.
      if (target.kind === 'own') {
        // Empty/margin drop: the image gets its own paragraph, aligned by the
        // drop x, above or below the paragraph under the point (or at the end).
        const p = createEmptyParagraph();
        p.alignment = target.align;
        p.runs = [movedRun];
        const newBlock = { type: 'paragraph', id: p.id, data: p } as DocxBlock;
        if (target.blockId) {
          const idx = stripped.findIndex(b => b.id === target.blockId);
          const next = [...stripped];
          const at = idx === -1 ? next.length : target.insertBefore ? idx : idx + 1;
          next.splice(at, 0, newBlock);
          stripped = withBlankRemoved(next, null);
          bumpVersions([fromBlockId, target.blockId]);
        } else {
          stripped = withBlankRemoved([...stripped, newBlock], null);
          bumpVersions([fromBlockId]);
        }
      } else if (target.afterMediaPath || target.beforeMediaPath) {
        // Side-by-side drop: place right before/after the anchored image.
        const anchorPath = target.afterMediaPath || target.beforeMediaPath;
        const next = stripped.map(b => {
          if (b.id !== target.blockId || b.type !== 'paragraph') return b;
          const runs = [...b.data.runs];
          const idx = runs.findIndex(r => r.image && r.image.mediaPath === anchorPath);
          if (idx === -1) runs.push(movedRun);
          else runs.splice(target.afterMediaPath ? idx + 1 : idx, 0, movedRun);
          return { ...b, data: { ...b.data, runs } };
        });
        stripped = withBlankRemoved(next, target.blockId);
        bumpVersions([fromBlockId, target.blockId]);
      } else {
        const next = stripped.map(b => {
          if (b.id !== target.blockId || b.type !== 'paragraph') return b;
          const total = b.data.runs.reduce((n, r) => n + r.text.length, 0);
          const pos = Math.max(0, Math.min(target.offset, total));
          const { before, after } = splitRunsAtOffset(b.data.runs, pos);
          return { ...b, data: { ...b.data, runs: [...before, movedRun, ...after] } };
        });
        stripped = withBlankRemoved(next, target.blockId);
        bumpVersions([fromBlockId, target.blockId]);
      }
      commitBlocks(stripped);
      setSelectedImage(null);
    },
    [commitBlocks, bumpVersions]
  );

  const handleImageDelete = useCallback(
    (blockId: string, mediaPath: string) => {
      let removed = false;
      let next = blocksRef.current.map(b => {
        if (b.id !== blockId || b.type !== 'paragraph') return b;
        const runs: DocxRun[] = [];
        for (const r of b.data.runs) {
          if (!removed && r.image && r.image.mediaPath === mediaPath) {
            removed = true;
            continue;
          }
          runs.push(r);
        }
        return { ...b, data: { ...b.data, runs: runs.length > 0 ? runs : [makeRun('')] } };
      });
      if (!removed) return;
      // Drop the paragraph if the delete left it blank (unless it is the
      // only block left, so the document never becomes empty).
      const isBlank = (b: DocxBlock) =>
        b.type === 'paragraph' && b.data.runs.every(r => !r.image && r.text.length === 0);
      const srcIdx = next.findIndex(b => b.id === blockId);
      // Park the caret in a neighbouring paragraph so Ctrl+Z (and typing)
      // work immediately after the delete.
      const neighborId = (next[srcIdx + 1] || next[srcIdx - 1])?.id ?? null;
      if (srcIdx >= 0 && isBlank(next[srcIdx]) && next.length > 1) next = next.filter(b => b.id !== blockId);
      commitBlocks(next);
      bumpVersions([blockId]);
      setSelectedImage(null);
      if (neighborId) focusParagraphSoon(neighborId, 0);
    },
    [commitBlocks, bumpVersions, focusParagraphSoon]
  );

  const handleTableDelete = useCallback(
    (blockId: string) => {
      commitBlocks(blocksRef.current.filter(b => b.id !== blockId));
    },
    [commitBlocks]
  );

  const applyInlineOp = useCallback(
    (op: FormatOp) => {
      const info = getSelectionInfo();
      if (!info) {
        showToast('Place the caret inside a paragraph to apply formatting.', 'info');
        return;
      }
      const next = applyFormatToRange(blocksRef.current, info.blockId, info.start, info.end, op);
      commitBlocks(next);
      bumpVersions([info.blockId]);
      if (info.end > info.start) {
        // Re-run after the paragraph DOM is rebuilt from the new runs.
        requestAnimationFrame(() => {
          setSelectionRangeInParagraph(info.el, info.start, info.end);
        });
      }
    },
    [getSelectionInfo, commitBlocks, bumpVersions, showToast]
  );

  const applyParagraphOp = useCallback(
    (patch: Parameters<typeof applyParagraphProps>[2], successMessage?: string) => {
      const info = getSelectionInfo();
      const blockId = info?.blockId || lastFocusedBlockRef.current;
      if (!blockId || !blocksRef.current.some(b => b.id === blockId && b.type === 'paragraph')) {
        showToast('Click inside a paragraph first.', 'info');
        return;
      }
      const next = applyParagraphProps(blocksRef.current, blockId, patch);
      commitBlocks(next);
      bumpVersions([blockId]);
      if (successMessage) showToast(successMessage, 'info');
    },
    [getSelectionInfo, commitBlocks, bumpVersions, showToast]
  );

  const handleAlignment = useCallback(
    (a: TextAlignment) => applyParagraphOp({ alignment: a }),
    [applyParagraphOp]
  );

  const handleListStyle = useCallback(
    (s: ParagraphStyle) => applyParagraphOp({ style: s }),
    [applyParagraphOp]
  );

  const handleLineSpacing = useCallback(
    (n: number) => applyParagraphOp({ lineSpacing: n }),
    [applyParagraphOp]
  );

  const handleSpaceBefore = useCallback(
    (pt: number) => applyParagraphOp({ spaceBeforePt: pt }),
    [applyParagraphOp]
  );

  const handleSpaceAfter = useCallback(
    (pt: number) => applyParagraphOp({ spaceAfterPt: pt }),
    [applyParagraphOp]
  );

  const handleIndent = useCallback(
    (delta: 1 | -1) => {
      const info = getSelectionInfo();
      const blockId = info?.blockId || lastFocusedBlockRef.current;
      const block = blocksRef.current.find(b => b.id === blockId);
      if (!block || block.type !== 'paragraph') {
        showToast('Click inside a paragraph first.', 'info');
        return;
      }
      const current = block.data.indentLevel ?? 0;
      const nextLevel = Math.max(0, Math.min(8, current + delta));
      if (nextLevel === current) return;
      applyParagraphOp({ indentLevel: nextLevel });
    },
    [getSelectionInfo, applyParagraphOp, showToast]
  );

  const insertBlockAfterActive = useCallback(
    (newBlock: DocxBlock) => {
      const info = getSelectionInfo();
      const anchorId = info?.blockId || lastFocusedBlockRef.current;
      const idx = blocksRef.current.findIndex(b => b.id === anchorId);
      const next = [...blocksRef.current];
      next.splice(idx === -1 ? next.length : idx + 1, 0, newBlock);
      commitBlocks(next);
    },
    [getSelectionInfo, commitBlocks]
  );

  const handleInsertTable = useCallback(
    (rows: number, cols: number) => {
      const table = createEmptyTable(rows, cols);
      insertBlockAfterActive({ type: 'table', id: table.id, data: table });
    },
    [insertBlockAfterActive]
  );

  const handleInsertPageBreak = useCallback(() => {
    insertBlockAfterActive({ type: 'pageBreak', id: genId('pb') });
  }, [insertBlockAfterActive]);

  // ------------------------------------------------------- click to type
  /** Creates a paragraph at the clicked empty page area and focuses it. */
  const handleClickToType = useCallback(
    (clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      // Anchor: the last block whose top edge is above the click point.
      let anchorId: string | null = null;
      for (const b of blocksRef.current) {
        const el = canvas.querySelector(`[data-block-id="${b.id}"]`);
        if (el && el.getBoundingClientRect().top <= clientY) anchorId = b.id;
      }
      const p = createEmptyParagraph();
      const anchorIdx = anchorId
        ? blocksRef.current.findIndex(b => b.id === anchorId)
        : blocksRef.current.length - 1;
      const next = [...blocksRef.current];
      next.splice(anchorIdx + 1, 0, { type: 'paragraph', id: p.id, data: p } as DocxBlock);
      commitBlocks(next);
      focusParagraphSoon(p.id, 0);
    },
    [commitBlocks, focusParagraphSoon]
  );

  // ------------------------------------------------------------- image resize
  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent) => {
      const target = e.target as HTMLElement;
      const imgEl = target.closest('img[data-media-path]') as HTMLImageElement | null;
      if (imgEl) {
        const blockEl = imgEl.closest('[data-block-id]');
        const blockId = blockEl?.getAttribute('data-block-id') || null;
        const mediaPath = imgEl.getAttribute('data-media-path');
        if (blockId && mediaPath) {
          setSelectedImage({ img: imgEl, blockId, mediaPath });
          return;
        }
      }
      setSelectedImage(prev => (prev ? null : prev));
      // Click on empty page area (not inside any block): add text there.
      if (!target.closest('[data-block-id]') && canvasRef.current?.contains(target)) {
        handleClickToType(e.clientY);
      }
    },
    [handleClickToType]
  );

  const handleImageResizeCommit = useCallback(
    (blockId: string, mediaPath: string, widthPt: number, heightPt: number) => {
      const next = blocksRef.current.map(b => {
        if (b.id !== blockId || b.type !== 'paragraph') return b;
        const runs = b.data.runs.map(r =>
          r.image && r.image.mediaPath === mediaPath
            ? { ...r, image: { ...r.image, widthPt, heightPt } }
            : r
        );
        return { ...b, data: { ...b.data, runs } };
      });
      commitBlocks(next);
      bumpVersions([blockId]);
      setSelectedImage(null);
    },
    [commitBlocks, bumpVersions]
  );

  const handleInsertImage = useCallback(
    async (file: File) => {
      const ext = IMAGE_MIME_TO_EXT[file.type];
      if (!ext) {
        showToast('Unsupported image format. Use PNG, JPG, GIF, WebP, BMP or SVG.', 'error');
        return;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const dims = await loadImageDimensions(dataUrl);
        // px -> pt at 96 dpi; scale down to the printable width.
        let widthPt = (dims.widthPx || 213) * 0.75;
        let heightPt = (dims.heightPx || 160) * 0.75;
        if (widthPt > MAX_IMAGE_WIDTH_PT) {
          heightPt *= MAX_IMAGE_WIDTH_PT / widthPt;
          widthPt = MAX_IMAGE_WIDTH_PT;
        }
        const imageRun: DocxRun = {
          id: genId('img'),
          text: '',
          isBold: false,
          isItalic: false,
          isUnderline: false,
          isStrikethrough: false,
          fontSizePt: 12,
          colorHex: '#000000',
          fontFamily: 'Calibri',
          image: {
            dataUrl,
            widthPt: Math.round(widthPt * 100) / 100,
            heightPt: Math.round(heightPt * 100) / 100,
            mediaPath: `word/media/ude-img-${genId('m')}.${ext}`,
            mimeType: file.type,
          },
        };

        const info = getSelectionInfo();
        if (info) {
          const block = blocksRef.current.find(b => b.id === info.blockId);
          if (block && block.type === 'paragraph') {
            const cleared =
              info.end > info.start
                ? deleteTextRange(block.data.runs, info.start, info.end)
                : block.data.runs;
            const caret = Math.min(info.start, cleared.reduce((n, r) => n + r.text.length, 0));
            const { before, after } = splitRunsAtOffset(cleared, caret);
            const runs = [...before, imageRun, ...after];
            const next = blocksRef.current.map(b =>
              b.id === info.blockId && b.type === 'paragraph'
                ? { ...b, data: { ...b.data, runs } }
                : b
            );
            commitBlocks(next);
            bumpVersions([info.blockId]);
            return;
          }
        }

        // No caret inside a paragraph: insert the image as its own paragraph.
        const p = createEmptyParagraph();
        p.runs = [imageRun];
        insertBlockAfterActive({ type: 'paragraph', id: p.id, data: p });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Image could not be inserted.', 'error');
      }
    },
    [getSelectionInfo, commitBlocks, bumpVersions, insertBlockAfterActive, showToast]
  );

  const handleAddParagraph = useCallback(() => {
    const p = createEmptyParagraph();
    insertBlockAfterActive({ type: 'paragraph', id: p.id, data: p });
    focusParagraphSoon(p.id, 0);
  }, [insertBlockAfterActive, focusParagraphSoon]);

  // --------------------------------------------------------------- shortcuts
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        if (saveStatus === 'unsaved') void handleSave();
        return;
      }
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (key === 'y') {
        e.preventDefault();
        redo();
      } else if (key === 'b' || key === 'i' || key === 'u') {
        const target = e.target as HTMLElement;
        if (!target.closest('[data-block-type="paragraph"]')) return;
        e.preventDefault();
        if (key === 'b') applyInlineOp({ type: 'bold' });
        else if (key === 'i') applyInlineOp({ type: 'italic' });
        else applyInlineOp({ type: 'underline' });
      }
    },
    [undo, redo, applyInlineOp, saveStatus, handleSave]
  );

  // ------------------------------------------------------------------ export
  const handleExport = useCallback(
    async (format: 'pdf' | 'docx') => {
      if (format === 'docx') {
        const bytes = await DocxService.exportDocx(doc.docId, blocksRef.current);
        downloadBytes(bytes, `edited_${doc.fileName}`, DOCX_MIME);
      } else {
        const bytes = await convertDocxToPdf(blocksRef.current);
        downloadBytes(bytes, doc.fileName.replace(/\.docx$/i, '') + '.pdf', 'application/pdf');
      }
    },
    [doc.docId, doc.fileName]
  );

  // ----------------------------------------------------------------- markers
  const markers: (string | null)[] = [];
  {
    let numberedCounter = 0;
    for (const b of blocks) {
      if (b.type === 'paragraph' && b.data.style === 'numbered') {
        numberedCounter += 1;
        markers.push(`${numberedCounter}.`);
      } else {
        numberedCounter = 0;
        markers.push(b.type === 'paragraph' && b.data.style === 'bullet' ? '\u2022' : null);
      }
    }
  }

  // Derived toolbar paragraph state
  const activeBlock = blocks.find(b => b.id === activeParagraphId);
  const paraAlignment: TextAlignment =
    activeBlock && activeBlock.type === 'paragraph' ? activeBlock.data.alignment : 'left';
  const paraStyle: ParagraphStyle =
    activeBlock && activeBlock.type === 'paragraph' ? activeBlock.data.style : 'normal';
  const paraLineSpacing =
    activeBlock && activeBlock.type === 'paragraph' ? activeBlock.data.lineSpacing ?? 1.15 : 1.15;
  const paraSpaceBefore =
    activeBlock && activeBlock.type === 'paragraph' ? activeBlock.data.spaceBeforePt ?? 0 : 0;
  const paraSpaceAfter =
    activeBlock && activeBlock.type === 'paragraph' ? activeBlock.data.spaceAfterPt ?? 0 : 0;
  const paraIndentLevel =
    activeBlock && activeBlock.type === 'paragraph' ? activeBlock.data.indentLevel ?? 0 : 0;

  // ------------------------------------------------- editable fields (sidebar)
  /** Placeholder tokens like [CANDIDATE FULL NAME], in document order. Employee name/date excluded — auto-filled at signing. */
  const editableFields = useMemo(() => {
    const found: string[] = [];
    const seen = new Set<string>();
    const collect = (text: string) => {
      for (const m of text.matchAll(/\[[^[\]\n]{1,80}\]/g)) {
        if (EMPLOYEE_SIGNING_TOKENS.has(m[0].toUpperCase())) continue;
        if (!seen.has(m[0]) && found.length < 60) {
          seen.add(m[0]);
          found.push(m[0]);
        }
      }
    };
    for (const b of blocks) {
      if (b.type === 'paragraph') {
        collect(b.data.runs.map(r => r.text).join(''));
      } else if (b.type === 'table') {
        for (const row of b.data.rows) for (const cell of row.cells) collect(cell.text);
      }
    }
    return found;
  }, [blocks]);

  const [appliedValues, setAppliedValues] = useState<Record<string, string>>({});
  const appliedValuesRef = useRef(appliedValues);
  appliedValuesRef.current = appliedValues;

  // Run ids created when each token was first replaced. While the user keeps
  // typing we update only these runs, so a partial value like "S" never
  // overwrites every matching letter elsewhere in the document.
  const appliedRunIdsRef = useRef<Map<string, Set<string>>>(new Map());

  // Same tracking for table cells (plain text strings): token -> cell ids.
  const appliedCellIdsRef = useRef<Map<string, Set<string>>>(new Map());

  // Fresh document in the editor: reset per-document field values.
  useEffect(() => {
    setAppliedValues({});
    appliedRunIdsRef.current = new Map();
    appliedCellIdsRef.current = new Map();
  }, [doc.docId]);

  // Report applied values upward so the draft (and the public view page) can
  // persist what was filled in.
  useEffect(() => {
    onValuesSnapshot?.(appliedValues);
  }, [appliedValues, onValuesSnapshot]);

  // Report the latest blocks upward (commits, undo/redo, recovery) so the
  // parent can export the edited document when mailing it.
  useEffect(() => {
    onBlocksSnapshot?.(blocks);
  }, [blocks, onBlocksSnapshot]);

  const handleFieldApply = useCallback(
    (token: string, value: string) => {
      const tracked = appliedRunIdsRef.current.get(token);
      const trackedCells = appliedCellIdsRef.current.get(token);
      const lastValue = appliedValuesRef.current[token] ?? '';
      if (!value) {
        // Empty input: put the placeholder token back where the value was.
        if ((!tracked || tracked.size === 0) && (!trackedCells || trackedCells.size === 0)) return;
        const oldById = new Map(blocksRef.current.map(b => [b.id, b] as const));
        const next = blocksRef.current.map(b => {
          if (b.type === 'paragraph') {
            if (!b.data.runs.some(r => tracked?.has(r.id))) return b;
            return { ...b, data: { ...b.data, runs: b.data.runs.map(r => (tracked?.has(r.id) ? { ...r, text: token } : r)) } };
          }
          if (b.type === 'table' && trackedCells && trackedCells.size > 0) {
            const rows = b.data.rows.map(row => ({
              ...row,
              cells: row.cells.map(cell => {
                if (!trackedCells.has(cell.id)) return cell;
                return { ...cell, text: cell.text.split(lastValue).join(token) };
              }),
            }));
            return { ...b, data: { ...b.data, rows } };
          }
          return b;
        });
        appliedRunIdsRef.current.delete(token);
        appliedCellIdsRef.current.delete(token);
        setAppliedValues(v => {
          const n = { ...v };
          delete n[token];
          return n;
        });
        const nextById = new Map(next.map(b => [b.id, b] as const));
        const changedIds = [...oldById.keys()].filter(id => oldById.get(id) !== nextById.get(id));
        if (changedIds.length === 0) return;
        commitBlocks(next, `field:${token}`);
        bumpVersions(changedIds);
        return;
      }
      let changedIds: string[] = [];
      let next: typeof blocksRef.current;
      if ((tracked && tracked.size > 0) || (trackedCells && trackedCells.size > 0)) {
        // Update the runs created by earlier keystrokes in place.
        const oldById = new Map(blocksRef.current.map(b => [b.id, b] as const));
        next = blocksRef.current.map(b => {
          if (b.type !== 'paragraph' || !tracked || tracked.size === 0) return b;
          const runs = b.data.runs;
          if (!runs.some(r => tracked.has(r.id))) return b;
          return { ...b, data: { ...b.data, runs: runs.map(r => (tracked.has(r.id) ? { ...r, text: value } : r)) } };
        });
        // Catch token occurrences still present (e.g. after an undo).
        if (tracked && tracked.size > 0) {
          const reappeared = replaceTextTracked(next, token, value);
          if (reappeared.runIds.length > 0) {
            next = reappeared.blocks;
            for (const id of reappeared.runIds) tracked.add(id);
          }
        }
        // Same in-place update for the table cells filled earlier.
        if (trackedCells && trackedCells.size > 0) {
          next = next.map(b => {
            if (b.type !== 'table') return b;
            const rows = b.data.rows.map(row => ({
              ...row,
              cells: row.cells.map(cell => {
                if (!trackedCells.has(cell.id)) return cell;
                const updated = lastValue
                  ? cell.text.split(lastValue).join(value)
                  : cell.text.includes(token)
                    ? cell.text.split(token).join(value)
                    : cell.text;
                return updated === cell.text ? cell : { ...cell, text: updated };
              }),
            }));
            return { ...b, data: { ...b.data, rows } };
          });
        }
        const nextById = new Map(next.map(b => [b.id, b] as const));
        changedIds = [...oldById.keys()].filter(id => oldById.get(id) !== nextById.get(id));
      } else {
        // First fill: replace the token, remembering which runs/cells it became.
        const first = replaceTextTracked(blocksRef.current, token, value);
        const cells = replaceTokenInTables(first.blocks, token, value);
        if (cells.blocks === blocksRef.current) return;
        next = cells.blocks;
        appliedRunIdsRef.current.set(token, new Set(first.runIds));
        appliedCellIdsRef.current.set(token, new Set(cells.cellIds));
        const oldById = new Map(blocksRef.current.map(b => [b.id, b] as const));
        changedIds = cells.blocks.filter(b => oldById.get(b.id) !== b).map(b => b.id);
      }
      if (next === blocksRef.current || changedIds.length === 0) return;
      commitBlocks(next, `field:${token}`);
      bumpVersions(changedIds);
      setAppliedValues(v => ({ ...v, [token]: value }));
      // On the first fill of a field, bring the changed text into view.
      if (!appliedValuesRef.current[token] && changedIds.length > 0) {
        const firstId = changedIds[0];
        requestAnimationFrame(() => {
          canvasRef.current
            ?.querySelector(`[data-block-id="${firstId}"]`)
            ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        });
      }
    },
    [commitBlocks, bumpVersions]
  );

  const fieldsNode = useMemo(
    () => (
      <EditableFieldsPanel
        key={doc.docId}
        fields={editableFields}
        values={appliedValues}
        onApply={handleFieldApply}
      />
    ),
    [doc.docId, editableFields, appliedValues, handleFieldApply]
  );
  useSidebarFieldsPanel(fieldsNode);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-100" onKeyDown={handleKeyDown}>
      {/* Top bar */}
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5 shrink-0">
        <div className="flex items-center space-x-2">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-600 rounded-lg hover:bg-slate-100 hover:text-slate-900 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" /> Back
          </button>
        </div>
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-blue-600 shrink-0" />
          <span className="text-sm font-semibold text-slate-700 truncate max-w-sm">{doc.fileName}</span>
        </div>
        <div className="flex items-center space-x-2">
          <SaveControls status={saveStatus} onSave={() => void handleSave()} />
          <button
            onClick={undo}
            disabled={!historyInfo.canUndo}
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            onClick={redo}
            disabled={!historyInfo.canRedo}
            title="Redo (Ctrl+Shift+Z)"
            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Redo2 className="w-4 h-4" />
          </button>
          <button
            onClick={() => setShowExport(true)}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-semibold shadow-sm transition-all"
          >
            <FileDown className="w-4 h-4" /> Export
          </button>
        </div>
      </header>

      {/* Formatting toolbar */}
      <DocxToolbar
        fmt={fmt}
        alignment={paraAlignment}
        listStyle={paraStyle}
        lineSpacing={paraLineSpacing}
        spaceBefore={paraSpaceBefore}
        spaceAfter={paraSpaceAfter}
        indentLevel={paraIndentLevel}
        onInlineOp={applyInlineOp}
        onAlignment={handleAlignment}
        onListStyle={handleListStyle}
        onLineSpacing={handleLineSpacing}
        onSpaceBefore={handleSpaceBefore}
        onSpaceAfter={handleSpaceAfter}
        onIndent={handleIndent}
        onInsertTable={handleInsertTable}
        onInsertPageBreak={handleInsertPageBreak}
        onInsertImage={handleInsertImage}
        onAddParagraph={handleAddParagraph}
      />

      {/* Paper canvas */}
      <main className="flex-1 overflow-auto" onPointerDownCapture={handleCanvasPointerDown}>
        <div
          ref={canvasRef}
          className="mx-auto my-8 bg-white shadow-xl rounded-sm"
          style={{ width: 816, minHeight: 1056, padding: '96px 88px', position: 'relative' }}
        >
          <HeaderBlockView blocks={headerBlocks} />
          {blocks.map((block, i) => (
            <React.Fragment key={block.id}>
              {block.type === 'paragraph' && (
                <ParagraphBlock
                  block={block}
                  renderKey={renderVersions[block.id] || 0}
                  marker={markers[i] || null}
                  onCommitRuns={handleCommitRuns}
                  onSplit={handleSplit}
                  onMergeBack={handleMergeBack}
                  onFocusBlock={onFocusBlock}
                />
              )}
              {block.type === 'table' && (
                <TableBlock
                  block={block}
                  onChange={handleTableChange}
                  onDelete={handleTableDelete}
                  onFocusBlock={onFocusBlock}
                />
              )}
              {block.type === 'pageBreak' && (
                <div className="my-6 flex items-center gap-3" data-block-id={block.id} data-block-type="pageBreak">
                  <div className="h-px flex-1 border-t-2 border-dashed border-slate-300" />
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Page break
                  </span>
                  <div className="h-px flex-1 border-t-2 border-dashed border-slate-300" />
                </div>
              )}
            </React.Fragment>
          ))}
        </div>
      </main>

      {/* Export modal */}
      {showExport && (
        <ExportModal mode="docx" onClose={() => setShowExport(false)} onExport={handleExport} />
      )}

      {/* Image resize overlay */}
      {selectedImage && (
        <ImageResizeOverlay
          img={selectedImage.img}
          blockId={selectedImage.blockId}
          mediaPath={selectedImage.mediaPath}
          onCommit={handleImageResizeCommit}
          onMove={handleImageMove}
          onDelete={handleImageDelete}
          onClose={() => setSelectedImage(null)}
        />
      )}

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm shadow-lg border max-w-sm ${
            toast.kind === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-700'
              : 'bg-white border-slate-200 text-slate-700'
          }`}
        >
          <AlertCircle className={`w-4 h-4 shrink-0 ${toast.kind === 'error' ? 'text-rose-500' : 'text-indigo-500'}`} />
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
};
