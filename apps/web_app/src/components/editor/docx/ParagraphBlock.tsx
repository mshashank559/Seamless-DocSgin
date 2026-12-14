import React, { useEffect, useRef } from 'react';
import { DocxBlock, DocxParagraph, DocxRun, ParagraphStyle, TextAlignment } from '../../../types/docx';
import {
  domToRuns,
  getSelectionRangeInParagraph,
  renderRunsInto,
  runsTextLengthDom,
} from './domSelection';

interface ParagraphBlockProps {
  block: Extract<DocxBlock, { type: 'paragraph' }>;
  /** Changes force the DOM to re-sync from the model (after toolbar ops / undo / redo). */
  renderKey: number;
  /** List marker rendered outside the editable region ('•', '1.', ...). */
  marker: string | null;
  onCommitRuns: (blockId: string, runs: DocxRun[]) => void;
  onSplit: (blockId: string, start: number, end: number) => void;
  onMergeBack: (blockId: string) => void;
  onFocusBlock: (blockId: string) => void;
}

const HEADING_BASE_PX: Record<ParagraphStyle, number> = {
  normal: 16,
  heading1: 32,
  heading2: 24,
  heading3: 20,
  bullet: 16,
  numbered: 16,
};

function paragraphStyles(p: DocxParagraph): { wrapper: React.CSSProperties; inner: React.CSSProperties } {
  const isHeading = p.style.startsWith('heading');
  const indent = (p.indentLevel ?? 0) * 48; // 720 twips = 0.5in = 48px
  // Headings render at the size the document actually specifies (largest run
  // in the paragraph); the hardcoded base is only a fallback for docs whose
  // style sizes carry no run-level size.
  const headingRunPt = Math.max(0, ...p.runs.map(r => r.fontSizePt ?? 0));
  const fontSizePx = isHeading
    ? headingRunPt > 0
      ? `${Math.round((headingRunPt * 4) / 3 * 100) / 100}px`
      : `${HEADING_BASE_PX[p.style]}px`
    : undefined;
  return {
    wrapper: {
      paddingLeft: indent,
      marginTop: p.spaceBeforePt && p.spaceBeforePt > 0 ? `${(p.spaceBeforePt * 4) / 3}px` : undefined,
      marginBottom: p.spaceAfterPt && p.spaceAfterPt > 0 ? `${(p.spaceAfterPt * 4) / 3}px` : undefined,
    },
    inner: {
      // Fill the wrapper so text-align (center/right) acts on the full
      // content width; otherwise the flex item shrinks to its content.
      flex: '1 1 0%',
      minWidth: 0,
      textAlign: p.alignment,
      lineHeight: p.lineSpacing && p.lineSpacing > 0 ? p.lineSpacing : 1.15,
      fontWeight: isHeading ? 700 : undefined,
      fontSize: fontSizePx ? `${fontSizePx}px` : undefined,
      minHeight: '1.15em',
      outline: 'none',
    },
  };
}

/**
 * A single editable paragraph. The DOM is uncontrolled: innerHTML is seeded
 * from the runs on mount / renderKey change, and edits are parsed back to
 * runs on input without re-rendering the div (which would move the caret).
 */
export const ParagraphBlock: React.FC<ParagraphBlockProps> = ({
  block,
  renderKey,
  marker,
  onCommitRuns,
  onSplit,
  onMergeBack,
  onFocusBlock,
}) => {
  const elRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (elRef.current) {
      renderRunsInto(elRef.current, block.data.runs);
    }
    // block.data is intentionally not a dependency: commits during typing
    // would otherwise reset innerHTML and jump the caret.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block.id, renderKey]);

  const handleInput = () => {
    if (elRef.current) {
      onCommitRuns(block.id, domToRuns(elRef.current));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      // Split the paragraph at the caret (deleting any selected range first).
      e.preventDefault();
      const el = elRef.current;
      if (!el) return;
      const range = getSelectionRangeInParagraph(el);
      const total = runsTextLengthDom(el);
      const start = range ? Math.min(range.start, range.end) : total;
      const end = range ? Math.max(range.start, range.end) : total;
      onSplit(block.id, start, end);
      return;
    }
    if (e.key === 'Backspace') {
      const el = elRef.current;
      if (!el) return;
      const range = getSelectionRangeInParagraph(el);
      if (range && range.start === 0 && range.end === 0) {
        // Merge into the previous paragraph instead of relying on the browser.
        e.preventDefault();
        onMergeBack(block.id);
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    // Insert plain text only so inline run formatting stays intact.
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    document.execCommand('insertText', false, text);
  };

  const { wrapper, inner } = paragraphStyles(block.data);

  return (
    <div
      className="group flex items-start"
      data-block-id={block.id}
      data-block-type="paragraph"
      style={wrapper}
      onFocusCapture={() => onFocusBlock(block.id)}
    >
      {marker && (
        <span
          className="select-none shrink-0 text-slate-800"
          style={{ minWidth: '1.6em' }}
          aria-hidden="true"
        >
          {marker}
        </span>
      )}
      <div
        ref={elRef}
        contentEditable
        suppressContentEditableWarning
        spellCheck
        className="flex-1 min-w-0 whitespace-pre-wrap break-words text-slate-900"
        style={inner}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
      />
    </div>
  );
};
