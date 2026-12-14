import React from 'react';
import { DocxBlock, DocxParagraph, DocxRun } from '../../../types/docx';

interface HeaderBlockViewProps {
  blocks: DocxBlock[];
}

const HEADING_PX: Record<string, number> = {
  heading1: 32,
  heading2: 24,
  heading3: 20,
};

function RunView({ run }: { run: DocxRun }) {
  if (run.image) {
    const w = run.image.widthPt > 0 ? `${Math.round(run.image.widthPt * 4 / 3 * 100) / 100}px` : undefined;
    const h = run.image.heightPt > 0 ? `${Math.round(run.image.heightPt * 4 / 3 * 100) / 100}px` : undefined;
    return (
      <img
        src={run.image.dataUrl}
        alt=""
        draggable={false}
        style={{
          width: w,
          height: h,
          display: 'inline-block',
          verticalAlign: 'bottom',
          maxWidth: '100%',
        }}
      />
    );
  }
  if (!run.text) return null;
  return (
    <span
      style={{
        fontWeight: run.isBold ? 700 : undefined,
        fontStyle: run.isItalic ? 'italic' : undefined,
        textDecoration: [run.isUnderline ? 'underline' : '', run.isStrikethrough ? 'line-through' : '']
          .filter(Boolean)
          .join(' ') || undefined,
        fontSize: run.fontSizePt > 0 ? `${(run.fontSizePt * 4) / 3}px` : undefined,
        color: run.colorHex && run.colorHex !== '#000000' ? run.colorHex : undefined,
        fontFamily: run.fontFamily || undefined,
        backgroundColor: run.highlightHex || undefined,
      }}
    >
      {run.text}
    </span>
  );
}

function ParagraphView({ p }: { p: DocxParagraph }) {
  const isHeading = p.style.startsWith('heading');
  return (
    <div
      style={{
        textAlign: p.alignment,
        fontWeight: isHeading ? 700 : undefined,
        fontSize: isHeading ? `${HEADING_PX[p.style] || 16}px` : undefined,
        lineHeight: p.lineSpacing && p.lineSpacing > 0 ? p.lineSpacing : 1.15,
        marginTop: p.spaceBeforePt && p.spaceBeforePt > 0 ? `${(p.spaceBeforePt * 4) / 3}px` : undefined,
        marginBottom: p.spaceAfterPt && p.spaceAfterPt > 0 ? `${(p.spaceAfterPt * 4) / 3}px` : undefined,
      }}
    >
      {p.runs.map(run => (
        <RunView key={run.id} run={run} />
      ))}
    </div>
  );
}

/**
 * Read-only rendering of the DOCX document header content (logo etc.).
 * Shown above the editable body; export keeps the header part untouched.
 */
export const HeaderBlockView: React.FC<HeaderBlockViewProps> = ({ blocks }) => {
  if (blocks.length === 0) return null;
  return (
    <div contentEditable={false} className="mb-6 pb-4 border-b border-dashed border-slate-200 select-none">
      {blocks.map(block =>
        block.type === 'paragraph' ? (
          <ParagraphView key={block.id} p={block.data} />
        ) : (
          <div key={block.id} className="text-xs text-slate-400 py-1">
            [table in document header]
          </div>
        )
      )}
    </div>
  );
};
