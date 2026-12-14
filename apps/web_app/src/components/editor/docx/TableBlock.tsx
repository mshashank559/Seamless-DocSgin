import React from 'react';
import { Plus, Minus, Trash2 } from 'lucide-react';
import { DocxBlock, DocxRun, DocxTable } from '../../../types/docx';

const ALIGN: Record<string, string> = { left: 'left', center: 'center', right: 'right', justify: 'justify' };

const RunSpan: React.FC<{ run: DocxRun }> = ({ run }) => {
  if (run.image) {
    const w = run.image.widthPt > 0 ? `${(run.image.widthPt * 4) / 3}px` : undefined;
    const h = run.image.heightPt > 0 ? `${(run.image.heightPt * 4) / 3}px` : undefined;
    return (
      <img
        src={run.image.dataUrl}
        alt=""
        style={{ width: w, height: h, maxWidth: '100%', verticalAlign: 'bottom' }}
      />
    );
  }
  return (
    <span
      style={{
      fontWeight: run.isBold ? 700 : undefined,
      fontStyle: run.isItalic ? 'italic' : undefined,
      textDecoration: run.isUnderline ? 'underline' : undefined,
      textDecorationLine: run.isStrikethrough ? 'line-through' : undefined,
      fontSize: run.fontSizePt ? `${(run.fontSizePt * 4) / 3}px` : undefined,
      fontFamily: run.fontFamily || undefined,
      color: run.colorHex && run.colorHex !== '#000000' ? run.colorHex : undefined,
      backgroundColor: run.highlightHex || undefined,
    }}
  >
    {run.text}
  </span>
  );
};

/** Renders a cell that carries full paragraphs (fonts, sizes, spacing). */
const RichCellContent: React.FC<{ paragraphs: NonNullable<DocxTable['rows'][0]['cells'][0]['paragraphs']> }> = ({ paragraphs }) => (
  <div className="px-2.5 py-1.5">
    {paragraphs.map((p, i) => (
      <div
        key={i}
        style={{
          textAlign: (ALIGN[p.alignment] || 'left') as React.CSSProperties['textAlign'],
          marginTop: p.spaceBeforePt && p.spaceBeforePt > 0 ? `${(p.spaceBeforePt * 4) / 3}px` : undefined,
          marginBottom: p.spaceAfterPt && p.spaceAfterPt > 0 ? `${(p.spaceAfterPt * 4) / 3}px` : undefined,
          lineHeight:
            p.lineHeightPt && p.lineHeightPt > 0
              ? `${(p.lineHeightPt * 4) / 3}px`
              : p.lineSpacing && p.lineSpacing > 0
                ? p.lineSpacing
                : 1.15,
          marginLeft: p.indentTwips && p.indentTwips > 0
            ? `${((p.indentTwips / 20) * 4) / 3}px`
            : p.indentLevel
              ? `${p.indentLevel * 24}px`
              : undefined,
        }}
      >
        {p.runs.map((run, j) => (
          <RunSpan key={j} run={run} />
        ))}
      </div>
    ))}
  </div>
);

interface TableBlockProps {
  block: Extract<DocxBlock, { type: 'table' }>;
  onChange: (blockId: string, data: DocxTable) => void;
  onDelete: (blockId: string) => void;
  onFocusBlock: (blockId: string) => void;
}

/**
 * Editable cell-by-cell table rendered as a light-themed grid. The model is
 * normalized so every row has the same number of cells.
 */
export const TableBlock: React.FC<TableBlockProps> = ({ block, onChange, onDelete, onFocusBlock }) => {
  const table = block.data;
  const colCount = Math.max(1, ...table.rows.map(r => r.cells.length));

  const setCellText = (rowIdx: number, colIdx: number, text: string) => {
    const rows = table.rows.map((row, r) => {
      if (r !== rowIdx) return row;
      const cells = row.cells.map((cell, c) => (c === colIdx ? { ...cell, text } : cell));
      return { ...row, cells };
    });
    onChange(block.id, { ...table, rows });
  };

  const addRow = () => {
    const cells = Array.from({ length: colCount }, () => ({ id: `cell-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text: '', isBold: false }));
    onChange(block.id, { ...table, rows: [...table.rows, { id: `row-${Date.now()}`, cells }] });
  };

  const addColumn = () => {
    const rows = table.rows.map(row => ({
      ...row,
      cells: [...row.cells, { id: `cell-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text: '', isBold: false }],
    }));
    onChange(block.id, { ...table, rows });
  };

  const deleteRow = () => {
    if (table.rows.length <= 1) return;
    onChange(block.id, { ...table, rows: table.rows.slice(0, -1) });
  };

  const deleteColumn = () => {
    if (colCount <= 1) return;
    const rows = table.rows.map(row => ({ ...row, cells: row.cells.slice(0, -1) }));
    onChange(block.id, { ...table, rows });
  };

  return (
    <div className="my-3 group/table" data-block-id={block.id} data-block-type="table">
      {/* Table controls — hidden for borderless layout tables (e.g. signature
          blocks) so they read as plain content, not as a table widget. */}
      {table.showBorders !== false && (
        <div className="mb-1 flex items-center gap-1 opacity-60 hover:opacity-100 transition-opacity">
        <button
          type="button"
          onClick={addRow}
          title="Add row"
          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-md hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700"
        >
          <Plus className="w-3 h-3" /> Row
        </button>
        <button
          type="button"
          onClick={addColumn}
          title="Add column"
          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-md hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700"
        >
          <Plus className="w-3 h-3" /> Column
        </button>
        <button
          type="button"
          onClick={deleteRow}
          title="Delete last row"
          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-md hover:bg-rose-50 hover:border-rose-300 hover:text-rose-600"
        >
          <Minus className="w-3 h-3" /> Row
        </button>
        <button
          type="button"
          onClick={deleteColumn}
          title="Delete last column"
          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-md hover:bg-rose-50 hover:border-rose-300 hover:text-rose-600"
        >
          <Minus className="w-3 h-3" /> Column
        </button>
        <button
          type="button"
          onClick={() => onDelete(block.id)}
          title="Delete table"
          className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-500 bg-slate-50 border border-slate-200 rounded-md hover:bg-rose-50 hover:border-rose-300 hover:text-rose-600"
        >
          <Trash2 className="w-3 h-3" /> Table
        </button>
        </div>
      )}

      <table className="w-full border-collapse">
        <colgroup>
          {table.colWidthsPct && table.colWidthsPct.length === colCount
            ? table.colWidthsPct.map((pct, c) => <col key={c} style={{ width: `${pct}%` }} />)
            : Array.from({ length: colCount }, (_, c) => <col key={c} style={{ width: `${100 / colCount}%` }} />)}
        </colgroup>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={row.id || r}>
              {Array.from({ length: colCount }, (_, c) => {
                const cell = row.cells[c];
                const rich = cell?.paragraphs && cell.paragraphs.length > 0;
                return (
                  <td
                    key={cell?.id || c}
                    className={`${table.showBorders === true ? 'border border-slate-300' : ''} p-0 align-top`}
                    style={{ backgroundColor: !rich && r === 0 ? '#F8FAFC' : undefined }}
                  >
                    {rich ? (
                      <RichCellContent paragraphs={cell!.paragraphs!} />
                    ) : (
                      <input
                        type="text"
                        value={cell?.text ?? ''}
                        onChange={e => setCellText(r, c, e.target.value)}
                        onFocus={() => onFocusBlock(block.id)}
                        className={`w-full px-2.5 py-1.5 text-sm outline-none focus:ring-2 focus:ring-inset focus:ring-indigo-300 rounded-sm ${
                          r === 0 ? 'font-semibold text-slate-800' : 'text-slate-700'
                        }`}
                        placeholder=""
                      />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
