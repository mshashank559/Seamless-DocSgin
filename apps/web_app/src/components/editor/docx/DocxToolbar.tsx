import React, { useState } from 'react';
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  List,
  ListOrdered,
  Indent,
  Outdent,
  Table,
  ImagePlus,
  SeparatorHorizontal,
  Plus,
  Highlighter,
  Palette,
} from 'lucide-react';
import { ParagraphStyle, TextAlignment } from '../../../types/docx';
import { FormatOp } from '../../../services/docxService';
import { OOXML_HIGHLIGHTS } from '../../../services/docxService';
import { ActiveFormat } from './domSelection';

export const FONT_FAMILIES = [
  'Calibri',
  'Arial',
  'Times New Roman',
  'Georgia',
  'Courier New',
  'Verdana',
] as const;

export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72] as const;

const HIGHLIGHT_PALETTE = [
  'yellow', 'brightGreen', 'turquoise', 'pink', 'blue', 'red',
  'darkBlue', 'teal', 'green', 'violet', 'darkRed', 'darkYellow',
  'gray50', 'gray25', 'black', 'white',
] as const;

interface DocxToolbarProps {
  fmt: ActiveFormat;
  alignment: TextAlignment;
  listStyle: ParagraphStyle;
  lineSpacing: number;
  spaceBefore: number;
  spaceAfter: number;
  indentLevel: number;
  onInlineOp: (op: FormatOp) => void;
  onAlignment: (a: TextAlignment) => void;
  onListStyle: (s: ParagraphStyle) => void;
  onLineSpacing: (n: number) => void;
  onSpaceBefore: (pt: number) => void;
  onSpaceAfter: (pt: number) => void;
  onIndent: (delta: 1 | -1) => void;
  onInsertTable: (rows: number, cols: number) => void;
  onInsertPageBreak: () => void;
  onInsertImage: (file: File) => void;
  onAddParagraph: () => void;
}

const iconBtn = (active: boolean) =>
  `p-1.5 rounded-md transition-colors ${
    active ? 'bg-indigo-100 text-indigo-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
  }`;

const selectCls =
  'h-7 text-xs border border-slate-200 rounded-md bg-white px-1.5 text-slate-700 hover:border-slate-300 focus:outline-none focus:ring-1 focus:ring-indigo-400';

const Divider = () => <div className="w-px h-5 bg-slate-200 mx-1" />;

export const DocxToolbar: React.FC<DocxToolbarProps> = ({
  fmt,
  alignment,
  listStyle,
  lineSpacing,
  spaceBefore,
  spaceAfter,
  indentLevel,
  onInlineOp,
  onAlignment,
  onListStyle,
  onLineSpacing,
  onSpaceBefore,
  onSpaceAfter,
  onIndent,
  onInsertTable,
  onInsertPageBreak,
  onInsertImage,
  onAddParagraph,
}) => {
  const [panel, setPanel] = useState<'highlight' | 'table' | null>(null);
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);

  const togglePanel = (name: 'highlight' | 'table') => setPanel(p => (p === name ? null : name));

  return (
    <div className="relative border-b border-slate-200 bg-white px-3 py-1.5 flex flex-wrap items-center gap-0.5">
      {/* Font family */}
      <select
        className={`${selectCls} w-32`}
        value={FONT_FAMILIES.includes(fmt.fontFamily as (typeof FONT_FAMILIES)[number]) ? fmt.fontFamily : FONT_FAMILIES[0]}
        onChange={e => onInlineOp({ type: 'fontFamily', value: e.target.value })}
        title="Font"
      >
        {FONT_FAMILIES.map(f => (
          <option key={f} value={f}>{f}</option>
        ))}
      </select>

      {/* Font size */}
      <select
        className={`${selectCls} w-16`}
        value={FONT_SIZES.includes(fmt.fontSizePt as (typeof FONT_SIZES)[number]) ? fmt.fontSizePt : 12}
        onChange={e => onInlineOp({ type: 'fontSize', value: Number(e.target.value) })}
        title="Font size"
      >
        {FONT_SIZES.map(s => (
          <option key={s} value={s}>{s}</option>
        ))}
      </select>

      <Divider />

      {/* Toggle formatting */}
      <button type="button" className={iconBtn(fmt.bold)} onClick={() => onInlineOp({ type: 'bold' })} title="Bold (Ctrl+B)">
        <Bold className="w-4 h-4" />
      </button>
      <button type="button" className={iconBtn(fmt.italic)} onClick={() => onInlineOp({ type: 'italic' })} title="Italic (Ctrl+I)">
        <Italic className="w-4 h-4" />
      </button>
      <button type="button" className={iconBtn(fmt.underline)} onClick={() => onInlineOp({ type: 'underline' })} title="Underline (Ctrl+U)">
        <Underline className="w-4 h-4" />
      </button>
      <button type="button" className={iconBtn(fmt.strikethrough)} onClick={() => onInlineOp({ type: 'strikethrough' })} title="Strikethrough">
        <Strikethrough className="w-4 h-4" />
      </button>

      <Divider />

      {/* Font color */}
      <label
        className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 cursor-pointer relative"
        title="Font color"
      >
        <Palette className="w-4 h-4" />
        <span
          className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-4 h-1 rounded-sm border border-slate-300"
          style={{ backgroundColor: fmt.colorHex }}
        />
        <input
          type="color"
          value={fmt.colorHex}
          onChange={e => onInlineOp({ type: 'color', value: e.target.value })}
          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
        />
      </label>

      {/* Highlight */}
      <div className="relative">
        <button
          type="button"
          className={iconBtn(!!fmt.highlightHex)}
          onClick={() => togglePanel('highlight')}
          title="Highlight color"
        >
          <Highlighter className="w-4 h-4" />
        </button>
        {panel === 'highlight' && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setPanel(null)} />
            <div className="absolute z-40 top-full left-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg p-2.5 w-56">
              <p className="text-[11px] font-semibold text-slate-500 mb-1.5">Highlight</p>
              <div className="grid grid-cols-8 gap-1">
                {HIGHLIGHT_PALETTE.map(name => (
                  <button
                    key={name}
                    type="button"
                    title={name}
                    onClick={() => {
                      onInlineOp({ type: 'highlight', value: OOXML_HIGHLIGHTS[name] });
                      setPanel(null);
                    }}
                    className="w-5 h-5 rounded border border-slate-300 hover:ring-2 hover:ring-indigo-400"
                    style={{ backgroundColor: OOXML_HIGHLIGHTS[name] }}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  onInlineOp({ type: 'highlight', value: null });
                  setPanel(null);
                }}
                className="mt-2 w-full text-[11px] font-medium text-slate-600 border border-slate-200 rounded-md py-1 hover:bg-slate-50"
              >
                No highlight
              </button>
            </div>
          </>
        )}
      </div>

      <Divider />

      {/* Alignment */}
      <button type="button" className={iconBtn(alignment === 'left')} onClick={() => onAlignment('left')} title="Align left">
        <AlignLeft className="w-4 h-4" />
      </button>
      <button type="button" className={iconBtn(alignment === 'center')} onClick={() => onAlignment('center')} title="Center">
        <AlignCenter className="w-4 h-4" />
      </button>
      <button type="button" className={iconBtn(alignment === 'right')} onClick={() => onAlignment('right')} title="Align right">
        <AlignRight className="w-4 h-4" />
      </button>
      <button type="button" className={iconBtn(alignment === 'justify')} onClick={() => onAlignment('justify')} title="Justify">
        <AlignJustify className="w-4 h-4" />
      </button>

      <Divider />

      {/* Lists */}
      <button
        type="button"
        className={iconBtn(listStyle === 'bullet')}
        onClick={() => onListStyle(listStyle === 'bullet' ? 'normal' : 'bullet')}
        title="Bulleted list"
      >
        <List className="w-4 h-4" />
      </button>
      <button
        type="button"
        className={iconBtn(listStyle === 'numbered')}
        onClick={() => onListStyle(listStyle === 'numbered' ? 'normal' : 'numbered')}
        title="Numbered list"
      >
        <ListOrdered className="w-4 h-4" />
      </button>

      {/* Line spacing */}
      <select
        className={`${selectCls} w-20 ml-1`}
        value={lineSpacing}
        onChange={e => onLineSpacing(Number(e.target.value))}
        title="Line spacing"
      >
        <option value={1}>1.0</option>
        <option value={1.15}>1.15</option>
        <option value={1.5}>1.5</option>
        <option value={2}>2.0</option>
      </select>

      {/* Paragraph spacing before / after */}
      <span className="ml-1 text-[10px] font-medium text-slate-400 select-none">Before</span>
      <select
        className={`${selectCls} w-14`}
        value={spaceBefore}
        onChange={e => onSpaceBefore(Number(e.target.value))}
        title="Spacing above the paragraph (pt)"
      >
        <option value={0}>0pt</option>
        <option value={3}>3pt</option>
        <option value={6}>6pt</option>
        <option value={12}>12pt</option>
        <option value={18}>18pt</option>
        <option value={24}>24pt</option>
      </select>
      <span className="ml-1 text-[10px] font-medium text-slate-400 select-none">After</span>
      <select
        className={`${selectCls} w-14`}
        value={spaceAfter}
        onChange={e => onSpaceAfter(Number(e.target.value))}
        title="Spacing below the paragraph (pt)"
      >
        <option value={0}>0pt</option>
        <option value={3}>3pt</option>
        <option value={6}>6pt</option>
        <option value={12}>12pt</option>
        <option value={18}>18pt</option>
        <option value={24}>24pt</option>
      </select>

      <Divider />

      {/* Indent */}
      <button
        type="button"
        className={iconBtn(false)}
        onClick={() => onIndent(-1)}
        disabled={indentLevel <= 0}
        title="Decrease indent"
      >
        <Outdent className="w-4 h-4" />
      </button>
      <button
        type="button"
        className={iconBtn(false)}
        onClick={() => onIndent(1)}
        disabled={indentLevel >= 8}
        title="Increase indent"
      >
        <Indent className="w-4 h-4" />
      </button>

      <Divider />

      {/* Insert table */}
      <div className="relative">
        <button type="button" className={iconBtn(false)} onClick={() => togglePanel('table')} title="Insert table">
          <Table className="w-4 h-4" />
        </button>
        {panel === 'table' && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setPanel(null)} />
            <div className="absolute z-40 top-full left-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg p-3 w-48">
              <p className="text-[11px] font-semibold text-slate-500 mb-2">Insert table</p>
              <div className="flex items-center gap-2 mb-2.5">
                <label className="text-xs text-slate-600">Rows</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={tableRows}
                  onChange={e => setTableRows(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                  className="w-16 h-7 text-xs border border-slate-200 rounded-md px-2 focus:outline-none focus:ring-1 focus:ring-indigo-400"
                />
                <label className="text-xs text-slate-600">Cols</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={tableCols}
                  onChange={e => setTableCols(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
                  className="w-16 h-7 text-xs border border-slate-200 rounded-md px-2 focus:outline-none focus:ring-1 focus:ring-indigo-400"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  onInsertTable(tableRows, tableCols);
                  setPanel(null);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg py-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Insert
              </button>
            </div>
          </>
        )}
      </div>

      {/* Insert image */}
      <label
        className={`${iconBtn(false)} cursor-pointer relative`}
        title="Insert image"
      >
        <ImagePlus className="w-4 h-4" />
        <input
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp,image/bmp,image/svg+xml"
          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
          onChange={e => {
            const file = e.target.files?.[0];
            if (file) onInsertImage(file);
            e.target.value = '';
          }}
        />
      </label>

      {/* Page break */}
      <button type="button" className={iconBtn(false)} onClick={onInsertPageBreak} title="Insert page break">
        <SeparatorHorizontal className="w-4 h-4" />
      </button>

      {/* Add paragraph */}
      <button
        type="button"
        onClick={onAddParagraph}
        title="Add paragraph"
        className="ml-1 inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 border border-slate-200 rounded-md hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700"
      >
        <Plus className="w-3.5 h-3.5" /> Paragraph
      </button>
    </div>
  );
};
