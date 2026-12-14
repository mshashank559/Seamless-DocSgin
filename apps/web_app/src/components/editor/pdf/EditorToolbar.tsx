import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FilePlus2,
  Highlighter,
  Image as ImageIcon,
  Minus,
  MousePointer2,
  PenLine,
  Plus,
  Redo2,
  ScanText,
  Scissors,
  PenTool,
  Square,
  Slash,
  Type,
  Undo2,
} from 'lucide-react';
import { ToolMode } from '../../../types/document';
import { SaveControls, SaveStatus } from '../SaveControls';

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

interface TopBarProps {
  fileName: string;
  onBack: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  currentPage: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  onExport: () => void;
  busy: boolean;
  saveStatus: SaveStatus;
  onSave: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  fileName,
  onBack,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  zoom,
  onZoomChange,
  currentPage,
  pageCount,
  onPageChange,
  onExport,
  busy,
  saveStatus,
  onSave,
}) => {
  const btn = 'p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-all';

  return (
    <div className="h-14 shrink-0 bg-white border-b border-slate-200 flex items-center px-3 space-x-2">
      <button onClick={onBack} className={`${btn} flex items-center space-x-1.5 px-2 text-sm font-semibold text-slate-600`} title="Back to home">
        <ArrowLeft className="w-4 h-4" />
        <span className="hidden md:inline">Back</span>
      </button>

      <div className="h-6 w-px bg-slate-200" />

      <p className="text-sm font-semibold text-slate-800 truncate max-w-[180px] lg:max-w-xs" title={fileName}>
        {fileName}
      </p>

      <div className="h-6 w-px bg-slate-200" />

      <button onClick={onUndo} disabled={!canUndo || busy} className={btn} title="Undo">
        <Undo2 className="w-4 h-4" />
      </button>
      <button onClick={onRedo} disabled={!canRedo || busy} className={btn} title="Redo">
        <Redo2 className="w-4 h-4" />
      </button>

      <div className="h-6 w-px bg-slate-200" />

      <div className="flex items-center rounded-lg border border-slate-200">
        <button
          onClick={() => onZoomChange(Math.max(0.25, zoom - 0.25))}
          disabled={zoom <= 0.25}
          className={`${btn} rounded-l-lg`}
          title="Zoom out"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className="text-xs font-semibold text-slate-600 w-12 text-center">{Math.round(zoom * 100)}%</span>
        <button
          onClick={() => onZoomChange(Math.min(4, zoom + 0.25))}
          disabled={zoom >= 4}
          className={`${btn} rounded-r-lg`}
          title="Zoom in"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-center rounded-lg border border-slate-200">
        <button
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          disabled={currentPage <= 1}
          className={`${btn} rounded-l-lg`}
          title="Previous page"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
        <span className="text-xs font-semibold text-slate-600 px-1">
          <input
            type="number"
            min={1}
            max={pageCount}
            value={currentPage}
            onChange={e => {
              const v = parseInt(e.target.value, 10);
              if (!isNaN(v)) onPageChange(Math.max(1, Math.min(pageCount, v)));
            }}
            className="w-8 text-center focus:outline-none"
          />
          <span className="text-slate-400">/ {pageCount}</span>
        </span>
        <button
          onClick={() => onPageChange(Math.min(pageCount, currentPage + 1))}
          disabled={currentPage >= pageCount}
          className={`${btn} rounded-r-lg`}
          title="Next page"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1" />

      <SaveControls status={saveStatus} onSave={onSave} />

      <button
        onClick={onExport}
        disabled={busy}
        className="flex items-center space-x-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-xl px-4 py-2 text-sm font-semibold shadow-sm shadow-indigo-600/20"
      >
        <Download className="w-4 h-4" />
        <span>Export</span>
      </button>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Tools row
// ---------------------------------------------------------------------------

interface PageNumberOptions {
  position: 'bottom-left' | 'bottom-center' | 'bottom-right';
  startNumber: number;
  fontSize: number;
}

interface ToolsBarProps {
  tool: ToolMode;
  onToolChange: (tool: ToolMode) => void;
  pendingImageName: string | null;
  onPickImage: (file: File) => void;
  onSignature: () => void;
  onMergeFile: (file: File) => void;
  onApplyPageNumbers: (opts: PageNumberOptions) => void;
  onSplit: (startPage: number, endPage: number) => void;
  onOcr: () => void;
  ocrRunning: boolean;
  busy: boolean;
  pageCount: number;
}

export const ToolsBar: React.FC<ToolsBarProps> = ({
  tool,
  onToolChange,
  pendingImageName,
  onPickImage,
  onSignature,
  onMergeFile,
  onApplyPageNumbers,
  onSplit,
  onOcr,
  ocrRunning,
  busy,
  pageCount,
}) => {
  const imageInputRef = useRef<HTMLInputElement>(null);
  const mergeInputRef = useRef<HTMLInputElement>(null);
  const [showPageNumbers, setShowPageNumbers] = useState(false);
  const [showSplit, setShowSplit] = useState(false);
  const [pnPosition, setPnPosition] = useState<PageNumberOptions['position']>('bottom-center');
  const [pnStart, setPnStart] = useState('1');
  const [pnSize, setPnSize] = useState('11');
  const [splitStart, setSplitStart] = useState('1');
  const [splitEnd, setSplitEnd] = useState('1');
  const [dialogError, setDialogError] = useState<string | null>(null);

  const toolBtn = (active: boolean) =>
    `flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
      active ? 'bg-indigo-100 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'
    } disabled:opacity-50 disabled:cursor-not-allowed`;

  const tools: { key: ToolMode; label: string; icon: React.ReactNode }[] = [
    { key: 'select', label: 'Select', icon: <MousePointer2 className="w-4 h-4" /> },
    { key: 'addText', label: 'Text', icon: <Type className="w-4 h-4" /> },
    { key: 'insertImage', label: 'Image', icon: <ImageIcon className="w-4 h-4" /> },
    { key: 'signature', label: 'Sign', icon: <PenTool className="w-4 h-4" /> },
    { key: 'highlight', label: 'Highlight', icon: <Highlighter className="w-4 h-4" /> },
    { key: 'draw', label: 'Draw', icon: <PenLine className="w-4 h-4" /> },
    { key: 'shapeRect', label: 'Rect', icon: <Square className="w-4 h-4" /> },
    { key: 'shapeLine', label: 'Line', icon: <Slash className="w-4 h-4" /> },
  ];

  const applyPageNumbers = () => {
    const startNum = parseInt(pnStart, 10);
    const size = parseFloat(pnSize);
    if (isNaN(startNum) || isNaN(size) || size < 6 || size > 48) {
      setDialogError('Enter a valid start number and font size between 6 and 48.');
      return;
    }
    setDialogError(null);
    onApplyPageNumbers({ position: pnPosition, startNumber: startNum, fontSize: size });
    setShowPageNumbers(false);
  };

  const applySplit = () => {
    const s = parseInt(splitStart, 10);
    const e = parseInt(splitEnd, 10);
    if (isNaN(s) || isNaN(e) || s < 1 || e < s || e > pageCount) {
      setDialogError(`Enter a valid page range between 1 and ${pageCount}.`);
      return;
    }
    setDialogError(null);
    onSplit(s, e);
    setShowSplit(false);
  };

  return (
    <div className="h-11 shrink-0 bg-white border-b border-slate-200 flex items-center px-3 space-x-1 overflow-x-auto">
      {tools.map(t => (
        <button
          key={t.key}
          onClick={() => {
            if (t.key === 'insertImage') {
              if (tool === 'insertImage') imageInputRef.current?.click();
              else onToolChange('insertImage');
            } else if (t.key === 'signature') {
              onSignature();
            } else {
              onToolChange(t.key);
            }
          }}
          disabled={busy}
          className={toolBtn(tool === t.key)}
          title={
            t.key === 'insertImage'
              ? pendingImageName
                ? `Place image: ${pendingImageName} (click on the page)`
                : 'Pick an image, then click on the page'
              : undefined
          }
        >
          {t.icon}
          <span className="hidden lg:inline">{t.label}</span>
        </button>
      ))}

      <div className="h-5 w-px bg-slate-200 mx-1" />

      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg"
        className="hidden"
        onChange={e => {
          const file = e.target.files?.[0];
          if (file) onPickImage(file);
          e.target.value = '';
        }}
      />
      <input
        ref={mergeInputRef}
        type="file"
        accept="application/pdf"
        className="hidden"
        onChange={e => {
          const file = e.target.files?.[0];
          if (file) onMergeFile(file);
          e.target.value = '';
        }}
      />

      <button onClick={() => mergeInputRef.current?.click()} disabled={busy} className={toolBtn(false)} title="Append another PDF">
        <FilePlus2 className="w-4 h-4" />
        <span className="hidden lg:inline">Merge PDF</span>
      </button>

      <button onClick={() => { setShowSplit(v => !v); setShowPageNumbers(false); setDialogError(null); }} disabled={busy} className={toolBtn(showSplit)} title="Split pages into a new PDF">
        <Scissors className="w-4 h-4" />
        <span className="hidden lg:inline">Split</span>
      </button>

      <button onClick={() => { setShowPageNumbers(v => !v); setShowSplit(false); setDialogError(null); }} disabled={busy} className={toolBtn(showPageNumbers)} title="Add page numbers">
        <span className="text-xs font-bold">#</span>
        <span className="hidden lg:inline">Page numbers</span>
      </button>

      <button onClick={onOcr} disabled={busy} className={toolBtn(ocrRunning)} title="Recognize text on the current page (scanned PDFs)">
        <ScanText className="w-4 h-4" />
        <span className="hidden lg:inline">{ocrRunning ? 'OCR…' : 'OCR'}</span>
      </button>

      {/* Page numbers popover */}
      {showPageNumbers && (
        <div className="absolute top-[104px] left-1/2 -translate-x-1/2 z-30 bg-white rounded-xl shadow-xl border border-slate-200 p-4 w-72">
          <p className="text-sm font-bold text-slate-900 mb-3">Add page numbers</p>
          <div className="space-y-2.5">
            <div>
              <label className="text-[11px] font-semibold text-slate-500 uppercase">Position</label>
              <select
                value={pnPosition}
                onChange={e => setPnPosition(e.target.value as PageNumberOptions['position'])}
                className="w-full mt-1 border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:border-indigo-500"
              >
                <option value="bottom-left">Bottom left</option>
                <option value="bottom-center">Bottom center</option>
                <option value="bottom-right">Bottom right</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-semibold text-slate-500 uppercase">Start at</label>
                <input
                  type="number"
                  value={pnStart}
                  onChange={e => setPnStart(e.target.value)}
                  className="w-full mt-1 border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-500 uppercase">Font size</label>
                <input
                  type="number"
                  value={pnSize}
                  onChange={e => setPnSize(e.target.value)}
                  className="w-full mt-1 border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
            {dialogError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-lg px-2.5 py-1.5 text-xs">{dialogError}</div>
            )}
            <div className="flex justify-end space-x-2 pt-1">
              <button onClick={() => setShowPageNumbers(false)} className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100">
                Cancel
              </button>
              <button onClick={applyPageNumbers} className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold">
                Apply to all pages
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Split dialog */}
      {showSplit && (
        <div className="absolute top-[104px] left-1/2 -translate-x-1/2 z-30 bg-white rounded-xl shadow-xl border border-slate-200 p-4 w-72">
          <p className="text-sm font-bold text-slate-900 mb-1">Split into new PDF</p>
          <p className="text-xs text-slate-500 mb-3">Extracts the chosen page range and downloads it as a new file.</p>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] font-semibold text-slate-500 uppercase">From page</label>
              <input
                type="number"
                min={1}
                max={pageCount}
                value={splitStart}
                onChange={e => setSplitStart(e.target.value)}
                className="w-full mt-1 border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-500 uppercase">To page</label>
              <input
                type="number"
                min={1}
                max={pageCount}
                value={splitEnd}
                onChange={e => setSplitEnd(e.target.value)}
                className="w-full mt-1 border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>
          {dialogError && (
            <div className="mt-2 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg px-2.5 py-1.5 text-xs">{dialogError}</div>
          )}
          <div className="flex justify-end space-x-2 mt-3">
            <button onClick={() => setShowSplit(false)} className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100">
              Cancel
            </button>
            <button onClick={applySplit} className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold">
              Split &amp; download
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
