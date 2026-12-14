import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import { PdfService } from '../../../services/pdfService';

interface ThumbnailsSidebarProps {
  docId: string;
  pageCount: number;
  pageWidthsPt: number[];
  docVersion: number;
  currentPage: number;
  busy: boolean;
  onSelectPage: (page: number) => void;
  onRotatePage: (page: number, delta: number) => void;
  onDeletePage: (page: number) => void;
  onMovePage: (from: number, to: number) => void;
}

const THUMB_MAX_WIDTH = 150;

/** Renders one thumbnail lazily when scrolled into view. */
const Thumbnail: React.FC<{
  docId: string;
  pageNumber: number;
  widthPt: number;
  docVersion: number;
  active: boolean;
  onSelect: () => void;
}> = ({ docId, pageNumber, widthPt, docVersion, active, onSelect }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const scale = Math.min(0.25, THUMB_MAX_WIDTH / widthPt);

  useEffect(() => {
    const el = holderRef.current;
    if (!el || visible) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible || !canvasRef.current) return;
    let cancelled = false;
    PdfService.renderPageToCanvas(docId, pageNumber, canvasRef.current, scale).catch(() => {
      if (!cancelled) {
        /* thumbnail rendering is best-effort; the main viewer shows real errors */
      }
    });
    return () => {
      cancelled = true;
    };
  }, [visible, docId, pageNumber, scale, docVersion]);

  return (
    <div ref={holderRef} style={{ minHeight: 40 }}>
      {visible ? (
        <canvas
          ref={canvasRef}
          onClick={onSelect}
          className={`w-full rounded-md border-2 cursor-pointer block transition-colors ${
            active ? 'border-indigo-500' : 'border-slate-200 hover:border-indigo-300'
          }`}
        />
      ) : (
        <div
          onClick={onSelect}
          className={`w-full rounded-md border-2 cursor-pointer bg-slate-100 animate-pulse ${
            active ? 'border-indigo-500' : 'border-slate-200'
          }`}
          style={{ aspectRatio: '1 / 1.3' }}
        />
      )}
    </div>
  );
};

export const ThumbnailsSidebar: React.FC<ThumbnailsSidebarProps> = ({
  docId,
  pageCount,
  pageWidthsPt,
  docVersion,
  currentPage,
  busy,
  onSelectPage,
  onRotatePage,
  onDeletePage,
  onMovePage,
}) => {
  const iconBtn =
    'p-1 rounded text-slate-500 hover:bg-white hover:text-indigo-600 hover:shadow-sm disabled:opacity-40 disabled:cursor-not-allowed transition-all';

  return (
    <aside className="w-44 shrink-0 bg-slate-100 border-r border-slate-200 overflow-y-auto">
      <div className="p-2.5 space-y-2.5">
        {Array.from({ length: pageCount }, (_, i) => i + 1).map(page => (
          <div key={page} className="relative group">
            <Thumbnail
              docId={docId}
              pageNumber={page}
              widthPt={pageWidthsPt[page - 1] || 595}
              docVersion={docVersion}
              active={page === currentPage}
              onSelect={() => onSelectPage(page)}
            />
            <div className="flex items-center justify-between mt-1 px-0.5">
              <span className={`text-[11px] font-semibold ${page === currentPage ? 'text-indigo-600' : 'text-slate-500'}`}>
                {page}
              </span>
              <div className="flex items-center space-x-0.5 opacity-60 group-hover:opacity-100 transition-opacity">
                <button
                  disabled={busy}
                  title="Rotate left"
                  className={iconBtn}
                  onClick={() => onRotatePage(page, -90)}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  disabled={busy}
                  title="Rotate right"
                  className={iconBtn}
                  onClick={() => onRotatePage(page, 90)}
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
                <button
                  disabled={busy || page === 1}
                  title="Move up"
                  className={iconBtn}
                  onClick={() => onMovePage(page, page - 1)}
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
                <button
                  disabled={busy || page === pageCount}
                  title="Move down"
                  className={iconBtn}
                  onClick={() => onMovePage(page, page + 1)}
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
                <button
                  disabled={busy}
                  title="Delete page"
                  className={`${iconBtn} hover:!text-rose-600`}
                  onClick={() => onDeletePage(page)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
};
