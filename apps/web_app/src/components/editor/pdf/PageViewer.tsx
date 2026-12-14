import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PlacedObject, PdfTextItem, ToolMode } from '../../../types/document';
import { PdfService } from '../../../services/pdfService';
import { PlacedObjectView } from './PlacedObjectView';
import { TextEditPopover } from './TextEditPopover';
import { generateObjectId } from './useEditorHistory';

export interface TextEditTarget {
  item: PdfTextItem;
}

export interface PendingImage {
  dataUrl: string;
  mimeType: 'image/png' | 'image/jpeg';
}

interface Pt {
  x: number;
  y: number;
}

interface CreatePreview {
  tool: ToolMode;
  start: Pt;
  current: Pt;
  points: Pt[];
}

interface PageViewerProps {
  docId: string;
  pageNumber: number;
  pageWidthPt: number;
  pageHeightPt: number;
  zoom: number;
  tool: ToolMode;
  docVersion: number;
  objects: PlacedObject[];
  selectedId: string | null;
  pendingImage: PendingImage | null;
  textItems: PdfTextItem[] | null;
  textEditTarget: TextEditTarget | null;
  onTextItemSelect: (item: PdfTextItem) => void;
  onTextReplace: (replacement: string) => void;
  onTextEditClose: () => void;
  onSelectObject: (id: string | null) => void;
  onUpdateObject: (id: string, patch: Partial<PlacedObject>) => void;
  onBeginGesture: () => void;
  onPlaceText: (x: number, y: number) => void;
  onPlaceImage: (x: number, y: number) => void;
  onCreateObject: (obj: PlacedObject) => void;
  onTextLayerNeeded: () => void;
}

const CURSORS: Record<ToolMode, string> = {
  select: 'default',
  addText: 'text',
  insertImage: 'copy',
  signature: 'copy',
  highlight: 'crosshair',
  draw: 'crosshair',
  shapeRect: 'crosshair',
  shapeLine: 'crosshair',
};

export const PageViewer: React.FC<PageViewerProps> = ({
  docId,
  pageNumber,
  pageWidthPt,
  pageHeightPt,
  zoom,
  tool,
  docVersion,
  objects,
  selectedId,
  pendingImage,
  textItems,
  textEditTarget,
  onTextItemSelect,
  onTextReplace,
  onTextEditClose,
  onSelectObject,
  onUpdateObject,
  onBeginGesture,
  onPlaceText,
  onPlaceImage,
  onCreateObject,
  onTextLayerNeeded,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [preview, setPreview] = useState<CreatePreview | null>(null);
  const previewRef = useRef<CreatePreview | null>(null);

  // Render the page canvas whenever page, zoom or document bytes change.
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    setRenderError(null);
    PdfService.renderPageToCanvas(docId, pageNumber, canvas, zoom).catch(err => {
      if (!cancelled) setRenderError(err?.message || 'Failed to render page');
    });
    return () => {
      cancelled = true;
    };
  }, [docId, pageNumber, zoom, docVersion]);

  // The text layer is only needed while the select tool is active.
  useEffect(() => {
    if (tool === 'select') onTextLayerNeeded();
  }, [tool, pageNumber, onTextLayerNeeded, docVersion]);

  const getPtFromClient = useCallback(
    (clientX: number, clientY: number): Pt => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: Math.max(0, Math.min(pageWidthPt, (clientX - rect.left) / zoom)),
        y: Math.max(0, Math.min(pageHeightPt, (clientY - rect.top) / zoom)),
      };
    },
    [zoom, pageWidthPt, pageHeightPt]
  );

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tool === 'select') {
      onSelectObject(null);
      return;
    }
    if (tool !== 'highlight' && tool !== 'draw' && tool !== 'shapeRect' && tool !== 'shapeLine') {
      return; // click-to-place tools handled by overlay click
    }
    e.preventDefault();
    const start = getPtFromClient(e.clientX, e.clientY);
    const initial: CreatePreview = { tool, start, current: start, points: [start] };
    previewRef.current = initial;
    setPreview(initial);

    const move = (ev: PointerEvent) => {
      const p = getPtFromClient(ev.clientX, ev.clientY);
      const prev = previewRef.current;
      if (!prev) return;
      const next: CreatePreview =
        prev.tool === 'draw'
          ? { ...prev, current: p, points: [...prev.points, p] }
          : { ...prev, current: p };
      previewRef.current = next;
      setPreview(next);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const p = getPtFromClient(ev.clientX, ev.clientY);
      const all = previewRef.current;
      previewRef.current = null;
      setPreview(null);
      finishCreate(p, all);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const finishCreate = (end: Pt, all: CreatePreview | null) => {
    if (!all) return;
    const s = all.start;
    if (all.tool === 'draw') {
      if (all.points.length < 2) return;
      onCreateObject({
        id: generateObjectId('draw'),
        type: 'draw',
        pageNumber,
        points: all.points,
        color: '#ef4444',
        strokeWidth: 2,
      });
      return;
    }
    const x = Math.min(s.x, end.x);
    const y = Math.min(s.y, end.y);
    const w = Math.max(4, Math.abs(end.x - s.x));
    const h = Math.max(4, Math.abs(end.y - s.y));
    if (all.tool === 'highlight') {
      onCreateObject({
        id: generateObjectId('hl'),
        type: 'highlight',
        pageNumber,
        x,
        y,
        width: w,
        height: h,
        color: '#fbbf24',
      });
    } else if (all.tool === 'shapeRect') {
      onCreateObject({
        id: generateObjectId('shp'),
        type: 'shape',
        shape: 'rect',
        pageNumber,
        x,
        y,
        width: w,
        height: h,
        color: '#6366f1',
        strokeWidth: 2,
      });
    } else if (all.tool === 'shapeLine') {
      onCreateObject({
        id: generateObjectId('shp'),
        type: 'shape',
        shape: 'line',
        pageNumber,
        x,
        y,
        width: Math.abs(end.x - s.x),
        height: Math.abs(end.y - s.y),
        color: '#6366f1',
        strokeWidth: 2,
      });
    }
  };

  const handleOverlayClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (tool === 'addText') {
      const p = getPtFromClient(e.clientX, e.clientY);
      onPlaceText(p.x, p.y);
    } else if (tool === 'insertImage') {
      if (!pendingImage) return;
      const p = getPtFromClient(e.clientX, e.clientY);
      onPlaceImage(p.x, p.y);
    }
  };

  const beginObjectGesture = (e: React.PointerEvent, obj: PlacedObject, kind: 'move' | 'resize') => {
    e.stopPropagation();
    if (tool !== 'select') return;
    onSelectObject(obj.id);
    onBeginGesture();
    const start = getPtFromClient(e.clientX, e.clientY);

    const move = (ev: PointerEvent) => {
      const p = getPtFromClient(ev.clientX, ev.clientY);
      if (kind === 'move') {
        const dx = p.x - start.x;
        const dy = p.y - start.y;
        if (obj.type === 'draw') {
          onUpdateObject(obj.id, {
            points: obj.points.map(pt => ({
              x: Math.max(0, Math.min(pageWidthPt, pt.x + dx)),
              y: Math.max(0, Math.min(pageHeightPt, pt.y + dy)),
            })),
          } as Partial<PlacedObject>);
        } else {
          onUpdateObject(obj.id, {
            x: Math.max(0, Math.min(pageWidthPt - 4, (obj as any).x + dx)),
            y: Math.max(0, Math.min(pageHeightPt - 4, (obj as any).y + dy)),
          } as Partial<PlacedObject>);
        }
      } else {
        onUpdateObject(obj.id, {
          width: Math.max(8, Math.min(pageWidthPt, (obj as any).width + (p.x - start.x))),
          height: Math.max(8, Math.min(pageHeightPt, (obj as any).height + (p.y - start.y))),
        } as Partial<PlacedObject>);
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const previewRect = () => {
    if (!preview || preview.tool === 'draw') return null;
    const x = Math.min(preview.start.x, preview.current.x);
    const y = Math.min(preview.start.y, preview.current.y);
    return {
      left: x * zoom,
      top: y * zoom,
      width: Math.abs(preview.current.x - preview.start.x) * zoom,
      height: Math.abs(preview.current.y - preview.start.y) * zoom,
    };
  };
  const rect = previewRect();

  return (
    <div className="flex justify-center py-6">
      <div
        ref={containerRef}
        className="relative bg-white shadow-lg shadow-slate-300/50 rounded-sm"
        style={{ width: pageWidthPt * zoom, height: pageHeightPt * zoom }}
      >
        <canvas ref={canvasRef} className="absolute inset-0 rounded-sm" />

        {/* Interaction + object overlay */}
        <div
          className="absolute inset-0"
          style={{ cursor: CURSORS[tool] }}
          onPointerDown={handleOverlayPointerDown}
          onClick={handleOverlayClick}
        >
          {/* Existing PDF text hover targets (selection-based editing).
              Rendered below placed objects so user objects stay grabbable. */}
          {tool === 'select' &&
            textItems?.map((item, idx) => (
              <div
                key={`t-${idx}`}
                title="Click to edit this text"
                className="absolute cursor-text hover:bg-indigo-500/10 hover:outline hover:outline-1 hover:outline-indigo-400"
                style={{
                  left: item.x * zoom,
                  top: item.y * zoom,
                  width: Math.max(2, item.width * zoom),
                  height: Math.max(4, item.height * zoom),
                }}
                onClick={e => {
                  e.stopPropagation();
                  onTextItemSelect(item);
                }}
              />
            ))}

          {objects.map(obj => (
            <PlacedObjectView
              key={obj.id}
              obj={obj}
              zoom={zoom}
              selected={obj.id === selectedId}
              editable={tool === 'select'}
              onPointerDown={(e, kind) => beginObjectGesture(e, obj, kind)}
              onSelect={onSelectObject}
            />
          ))}

          {/* Drag preview */}
          {rect && preview && (
            <div
              className="absolute pointer-events-none border-2 border-dashed"
              style={{
                ...rect,
                borderColor: preview.tool === 'highlight' ? '#f59e0b' : '#6366f1',
                backgroundColor: preview.tool === 'highlight' ? 'rgba(251,191,36,0.3)' : 'transparent',
              }}
            />
          )}
          {preview?.tool === 'draw' && preview.points.length > 1 && (
            <svg className="absolute inset-0 pointer-events-none" width="100%" height="100%">
              <polyline
                points={preview.points.map(p => `${p.x * zoom},${p.y * zoom}`).join(' ')}
                fill="none"
                stroke="#ef4444"
                strokeWidth={2}
              />
            </svg>
          )}

          {/* Inline text-replace popover */}
          {textEditTarget && (
            <TextEditPopover
              item={textEditTarget.item}
              zoom={zoom}
              onApply={onTextReplace}
              onClose={onTextEditClose}
            />
          )}
        </div>

        {renderError && (
          <div className="absolute inset-0 flex items-center justify-center bg-rose-50/90 text-rose-700 text-sm px-6 text-center">
            {renderError}
          </div>
        )}
      </div>
    </div>
  );
};
