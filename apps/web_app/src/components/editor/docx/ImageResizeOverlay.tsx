import React, { useCallback, useEffect, useRef, useState } from 'react';
import { caretHitFromPoint } from './domSelection';

/** Where a dragged image should land. */
export type MoveTarget =
  /**
   * Inline inside an existing paragraph — at a text offset, or right
   * before/after another image on the same line (side-by-side placement).
   */
  | { kind: 'inline'; blockId: string; offset: number; afterMediaPath?: string; beforeMediaPath?: string }
  /**
   * Its own new paragraph, aligned per the drop x, after blockId (or before
   * it when insertBefore, or at the end when blockId is null).
   */
  | { kind: 'own'; blockId: string | null; align: 'left' | 'center' | 'right'; insertBefore?: boolean };

/** Minimum image size while dragging, in CSS pixels. */
const MIN_SIZE_PX = 24;
/** Maximum image size while dragging, in CSS pixels. */
const MAX_SIZE_PX = 1600;

interface HandleDef {
  key: string;
  dirX: -1 | 1;
  dirY: -1 | 1;
  cursor: string;
}

const HANDLES: HandleDef[] = [
  { key: 'nw', dirX: -1, dirY: -1, cursor: 'nwse-resize' },
  { key: 'ne', dirX: 1, dirY: -1, cursor: 'nesw-resize' },
  { key: 'sw', dirX: -1, dirY: 1, cursor: 'nesw-resize' },
  { key: 'se', dirX: 1, dirY: 1, cursor: 'nwse-resize' },
];

interface ImageResizeOverlayProps {
  /** The live <img> element the overlay wraps. */
  img: HTMLImageElement;
  /** Block containing the image run (data-block-id of the closest paragraph). */
  blockId: string;
  mediaPath: string;
  /** Commits the final size in points (1 CSS px = 0.75 pt). */
  onCommit: (blockId: string, mediaPath: string, widthPt: number, heightPt: number) => void;
  /**
   * Moves the image run. When dropped on paragraph text the image is inserted
   * inline at the caret; when dropped in an empty/margin area it becomes its
   * own paragraph aligned by the drop x position, after the paragraph under
   * the point (or at the document end when blockId is null).
   */
  onMove: (fromBlockId: string, mediaPath: string, target: MoveTarget) => void;
  /** Removes the image run entirely (Delete / Backspace while selected). */
  onDelete: (blockId: string, mediaPath: string) => void;
  onClose: () => void;
}

/**
 * Selection frame with corner drag handles rendered over an inline image in
 * the DOCX editor. Dragging a corner resizes proportionally; the underlying
 * <img> is resized live so the user sees the result, and the final size is
 * committed to the model on pointer-up.
 */
export const ImageResizeOverlay: React.FC<ImageResizeOverlayProps> = ({
  img,
  blockId,
  mediaPath,
  onCommit,
  onMove,
  onDelete,
  onClose,
}) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number }>(() => {
    const r = img.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  const rectRef = useRef(rect);
  rectRef.current = rect;

  interface GhostState {
    x: number;
    y: number;
    width: number;
    height: number;
    targetBlockId: string | null;
  }
  const [ghost, setGhost] = useState<GhostState | null>(null);

  // Keep the frame glued to the image while the page scrolls or resizes.
  useEffect(() => {
    const sync = () => {
      const r = img.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      setRect({ left: r.left, top: r.top, width: r.width, height: r.height });
    };
    window.addEventListener('scroll', sync, true);
    window.addEventListener('resize', sync);
    return () => {
      window.removeEventListener('scroll', sync, true);
      window.removeEventListener('resize', sync);
    };
  }, [img]);

  // Close when clicking anywhere outside the overlay handles or the image,
  // and let Delete / Backspace remove the selected image.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (overlayRef.current?.contains(target) || img.contains(target)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const target = e.target as HTMLElement | null;
        // Don't hijack keys meant for text/inputs elsewhere in the UI.
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
        // Capture phase: the selected image is the deletion target, so this
        // must win over paragraph backspace-merge and other key handlers.
        e.preventDefault();
        e.stopPropagation();
        onDelete(blockId, mediaPath);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [img, onClose, onDelete, blockId, mediaPath]);

  // Dragging the image itself moves it: a ghost outline follows the pointer,
  // and the drop point decides between inline insertion (over text) and a
  // new own paragraph with drop-x alignment (empty/margin area) on release.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const startRect = rectRef.current;
      let moved = false;

      const trackPointer = (ev: PointerEvent) => {
        if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
        moved = true;
        const hit = document.elementFromPoint(ev.clientX, ev.clientY);
        const targetBlock = hit?.closest('[data-block-id]') as Element | null;
        setGhost({
          x: ev.clientX - startRect.width / 2,
          y: ev.clientY - startRect.height / 2,
          width: startRect.width,
          height: startRect.height,
          targetBlockId: targetBlock?.getAttribute('data-block-id') ?? null,
        });
      };

      /** Alignment for an own-paragraph drop, derived from x within the block. */
      const alignFromPoint = (el: HTMLElement, x: number): 'left' | 'center' | 'right' => {
        const r = el.getBoundingClientRect();
        const relX = r.width > 0 ? (x - r.left) / r.width : 0;
        if (relX < 1 / 3) return 'left';
        if (relX < 2 / 3) return 'center';
        return 'right';
      };

      const finish = () => {
        window.removeEventListener('pointermove', trackPointer);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', finish);
        setGhost(null);
      };

      const onUp = (ev: PointerEvent) => {
        if (!moved) {
          finish();
          return;
        }
        const x = ev.clientX;
        const y = ev.clientY;

        /**
         * Outermost [data-block-id] ancestor of whatever is under the point:
         * the top-level block, even when the hit lands inside a table cell.
         */
        const topLevelBlockAt = (px: number, py: number): HTMLElement | null => {
          let el = document.elementFromPoint(px, py) as HTMLElement | null;
          let top: HTMLElement | null = null;
          while (el) {
            if (el.getAttribute?.('data-block-id')) top = el;
            el = el.parentElement;
          }
          return top;
        };

        const topEl = topLevelBlockAt(x, y);
        const innerParagraph = document.elementFromPoint(x, y)?.closest(
          '[data-block-id][data-block-type="paragraph"]'
        ) as HTMLElement | null;

        // Same-line snap (runs regardless of what is under the point): find
        // the closest other image whose vertical band (with tolerance)
        // contains the drop point, and anchor the image right before/after it
        // so both sit perfectly aligned on one line.
        const otherImgs = Array.from(document.querySelectorAll('img[data-media-path]')).filter(
          i => i.getAttribute('data-media-path') !== mediaPath
        ) as HTMLImageElement[];
        let snap: { img: HTMLImageElement; dist: number } | null = null;
        for (const other of otherImgs) {
          const r = other.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) continue;
          const band = Math.max(8, r.height * 0.12);
          if (y >= r.top - band && y <= r.bottom + band) {
            const dist = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
            if (!snap || dist < snap.dist) snap = { img: other, dist };
          }
        }
        // Top-level block holding the snap anchor, so a side-by-side drop
        // never targets a nested table-cell paragraph.
        let snapTop: HTMLElement | null = null;
        for (let el = snap?.img.parentElement ?? null; el; el = el.parentElement) {
          if (el.getAttribute?.('data-block-id')) snapTop = el;
        }
        if (snap && snapTop) {
          const snapType = snapTop.getAttribute('data-block-type');
          const snapId = snapTop.getAttribute('data-block-id') || '';
          if (snapType === 'paragraph') {
            const path = snap.img.getAttribute('data-media-path') || '';
            const r = snap.img.getBoundingClientRect();
            const anchor = x > r.left + r.width / 2 ? { afterMediaPath: path } : { beforeMediaPath: path };
            finish();
            onMove(blockId, mediaPath, {
              kind: 'inline',
              blockId: snapId,
              offset: 0,
              ...anchor,
            });
          } else {
            // Anchor image lives inside a table: place an own paragraph
            // above/below the table instead of moving into a cell.
            const r = snapTop.getBoundingClientRect();
            finish();
            onMove(blockId, mediaPath, {
              kind: 'own',
              blockId: snapId,
              align: 'left',
              insertBefore: y < r.top + r.height / 2,
            });
          }
          return;
        }

        if (topEl && topEl.getAttribute('data-block-type') === 'paragraph' && innerParagraph) {
          const targetBlockId = topEl.getAttribute('data-block-id') || '';

          const hit = caretHitFromPoint(innerParagraph, x, y);
          if (hit && hit.withinText) {
            // Dropped on text: insert inline at the caret offset.
            finish();
            onMove(blockId, mediaPath, { kind: 'inline', blockId: targetBlockId, offset: hit.offset });
            return;
          }
          // Dropped in the empty/margin area of a paragraph: own aligned
          // paragraph above or below it (drop y decides), at the drop x.
          const rect = topEl.getBoundingClientRect();
          const insertBefore = y < rect.top + rect.height / 2;
          finish();
          onMove(blockId, mediaPath, {
            kind: 'own',
            blockId: targetBlockId,
            align: alignFromPoint(topEl, x),
            insertBefore,
          });
          return;
        }
        if (topEl) {
          // Dropped over a non-paragraph block (table, page break): own
          // aligned paragraph above or below it.
          const rect = topEl.getBoundingClientRect();
          finish();
          onMove(blockId, mediaPath, {
            kind: 'own',
            blockId: topEl.getAttribute('data-block-id') || null,
            align: 'left',
            insertBefore: y < rect.top + rect.height / 2,
          });
          return;
        }
        // Dropped outside any paragraph (page background below content, etc.):
        // own aligned paragraph at the end of the document.
        finish();
        onMove(blockId, mediaPath, { kind: 'own', blockId: null, align: 'left' });
      };

      window.addEventListener('pointermove', trackPointer);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', finish);
    };
    img.style.cursor = 'move';
    img.addEventListener('pointerdown', onPointerDown);
    return () => {
      img.removeEventListener('pointerdown', onPointerDown);
      img.style.cursor = '';
    };
  }, [img, blockId, mediaPath, onMove]);

  const startDrag = useCallback(
    (handle: HandleDef, e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const startRect = rectRef.current;
      const startX = e.clientX;
      const startY = e.clientY;

      const onMove = (ev: PointerEvent) => {
        const dx = (ev.clientX - startX) * handle.dirX;
        const raw = startRect.width + dx;
        const newW = Math.max(MIN_SIZE_PX, Math.min(MAX_SIZE_PX, raw));
        const scale = newW / startRect.width;
        const newH = Math.max(MIN_SIZE_PX, Math.min(MAX_SIZE_PX, startRect.height * scale));
        img.style.width = `${newW}px`;
        img.style.height = `${newH}px`;
        img.setAttribute('data-width-pt', String(Math.round(newW * 0.75 * 100) / 100));
        img.setAttribute('data-height-pt', String(Math.round(newH * 0.75 * 100) / 100));
        setRect({ left: startRect.left, top: startRect.top, width: newW, height: newH });
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        const widthPt = Math.round(rectRef.current.width * 0.75 * 100) / 100;
        const heightPt = Math.round(rectRef.current.height * 0.75 * 100) / 100;
        onCommit(blockId, mediaPath, widthPt, heightPt);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [img, blockId, mediaPath, onCommit]
  );

  return (
    <>
      {ghost && (
        <div
          className={`fixed z-50 pointer-events-none border-2 border-dashed ${
            ghost.targetBlockId ? 'border-emerald-500 bg-emerald-100/30' : 'border-indigo-500 bg-indigo-100/30'
          }`}
          style={{ left: ghost.x, top: ghost.y, width: ghost.width, height: ghost.height }}
        />
      )}
      <div
        ref={overlayRef}
        className="fixed z-50 pointer-events-none"
        style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
      >
        <div className="absolute inset-0 border-2 border-indigo-500/80" />
        {HANDLES.map(h => (
          <div
            key={h.key}
            className="pointer-events-auto absolute w-2.5 h-2.5 bg-white border-2 border-indigo-600 rounded-sm shadow-sm"
            style={{
              cursor: h.cursor,
              left: h.dirX === -1 ? -6 : undefined,
              right: h.dirX === 1 ? -6 : undefined,
              top: h.dirY === -1 ? -6 : undefined,
              bottom: h.dirY === 1 ? -6 : undefined,
            }}
            onPointerDown={e => startDrag(h, e)}
          />
        ))}
      </div>
    </>
  );
};
