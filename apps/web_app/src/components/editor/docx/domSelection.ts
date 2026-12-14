import { DocxRun, DocxRunImage } from '../../../types/docx';

/**
 * DOM <-> model helpers for the contentEditable paragraph editor.
 *
 * Each paragraph renders as a contentEditable div whose children are spans,
 * one per run, carrying inline styles. Selection offsets are expressed in
 * plain-text coordinates across the whole paragraph so the model layer
 * (splitRunsAtOffset / mapOffsetsToRuns / applyFormatToRange) can operate on
 * them directly.
 */

const DEFAULT_FONT_FAMILY = 'Calibri';
const DEFAULT_FONT_SIZE_PT = 12;
const DEFAULT_COLOR = '#000000';

/** Padding of the DOCX paper canvas (DocxEditor page div: 96px 88px). */
export const DOCX_PAGE_PAD_X_PX = 88;
export const DOCX_PAGE_PAD_Y_PX = 96;
/** EMU per CSS pixel at 96 dpi (914400 EMU per inch). */
const EMU_PER_PX = 9525;

/** Collects all text nodes under `el` in document order. */
export function textNodesIn(el: Node): Text[] {
  const out: Text[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out.push(node as Text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const elem = node as Element;
    if (elem.tagName === 'BR') return;
    for (let i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i]);
  };
  walk(el);
  return out;
}

/** Converts a (node, offset) pair inside `el` to a plain-text paragraph offset. */
export function offsetOfPosition(el: HTMLElement, node: Node, offset: number): number {
  if (node === el) {
    // Element-relative offset: sum lengths of the first `offset` children.
    let sum = 0;
    for (let i = 0; i < offset && i < el.childNodes.length; i++) {
      sum += textLengthOf(el.childNodes[i]);
    }
    return sum;
  }
  const texts = textNodesIn(el);
  let sum = 0;
  for (const t of texts) {
    if (t === node) return sum + offset;
    sum += t.textContent?.length ?? 0;
  }
  // Node not found (e.g. selection in a nested non-text element): best effort.
  return sum;
}

function textLengthOf(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent?.length ?? 0;
  let sum = 0;
  for (let i = 0; i < node.childNodes.length; i++) sum += textLengthOf(node.childNodes[i]);
  return sum;
}

/** Total plain-text length of a paragraph element's contents. */
export function runsTextLengthDom(el: HTMLElement): number {
  return el.textContent?.length ?? 0;
}

export interface CaretHit {
  offset: number;
  /** True when the point lies within the horizontal bounds of the text line. */
  withinText: boolean;
}

/**
 * Computes a plain-text caret offset within blockEl for a viewport point,
 * using the browser's caret-hit-testing, plus whether the point sits inside
 * the text line itself (vs. the empty margin area of the paragraph).
 * Returns null when the point is outside blockEl or the browser has no
 * caret API.
 */
export function caretHitFromPoint(blockEl: HTMLElement, x: number, y: number): CaretHit | null {
  type CaretDoc = Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  const doc = document as CaretDoc;
  let range: Range | null = null;
  if (doc.caretRangeFromPoint) {
    range = doc.caretRangeFromPoint(x, y);
  } else if (doc.caretPositionFromPoint) {
    const p = doc.caretPositionFromPoint(x, y);
    if (p) {
      range = document.createRange();
      range.setStart(p.offsetNode, p.offset);
      range.collapse(true);
    }
  }
  if (!range || !blockEl.contains(range.startContainer)) return null;

  // Resolve the plain-text offset from the caret position.
  const node = range.startContainer;
  const nodeOffset = range.startOffset;
  let offset: number;
  if (node.nodeType === Node.ELEMENT_NODE && node !== blockEl) {
    const el = node as Element;
    const child = el.childNodes[nodeOffset] ?? null;
    if (child) {
      const texts = child.nodeType === Node.TEXT_NODE ? [child as Text] : textNodesIn(child);
      if (texts.length > 0) {
        offset = offsetOfPosition(blockEl, texts[0], 0);
      } else {
        const inEl = textNodesIn(el);
        offset =
          inEl.length > 0
            ? offsetOfPosition(blockEl, inEl[inEl.length - 1], inEl[inEl.length - 1].textContent?.length ?? 0)
            : runsTextLengthDom(blockEl);
      }
    } else {
      const inEl = textNodesIn(el);
      offset =
        inEl.length > 0
          ? offsetOfPosition(blockEl, inEl[inEl.length - 1], inEl[inEl.length - 1].textContent?.length ?? 0)
          : runsTextLengthDom(blockEl);
    }
  } else {
    offset = offsetOfPosition(blockEl, node, nodeOffset);
  }

  // Horizontal bounds of the caret's text line decide text vs. margin drop.
  const rects = range.getClientRects();
  const lineRect = rects.length > 0 ? rects[0] : range.getBoundingClientRect();
  const withinText =
    lineRect.width > 0 || lineRect.height > 0
      ? x >= lineRect.left - 4 && x <= lineRect.right + 4
      : false;

  return { offset, withinText };
}

/** Converts a plain-text paragraph offset back to a DOM (node, offset) position. */
export function positionOfOffset(el: HTMLElement, target: number): { node: Node; offset: number } | null {
  const texts = textNodesIn(el);
  let sum = 0;
  for (const t of texts) {
    const len = t.textContent?.length ?? 0;
    if (target <= sum + len) return { node: t, offset: target - sum };
    sum += len;
  }
  if (texts.length > 0) {
    const last = texts[texts.length - 1];
    return { node: last, offset: last.textContent?.length ?? 0 };
  }
  return null;
}

/**
 * Returns the current window selection expressed as plain-text offsets within
 * `el`, or null when the selection is empty or not fully inside `el`.
 */
export function getSelectionRangeInParagraph(el: HTMLElement): { start: number; end: number } | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null;
  const start = offsetOfPosition(el, range.startContainer, range.startOffset);
  const end = offsetOfPosition(el, range.endContainer, range.endOffset);
  return { start, end };
}

/** Places a caret/selection at plain-text offsets within `el`. */
export function setSelectionRangeInParagraph(el: HTMLElement, start: number, end: number): void {
  const from = positionOfOffset(el, Math.min(start, end));
  const to = positionOfOffset(el, Math.max(start, end));
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  if (from) {
    range.setStart(from.node, Math.min(from.offset, from.node.textContent?.length ?? 0));
  } else {
    range.setStart(el, 0);
  }
  if (to) {
    range.setEnd(to.node, Math.min(to.offset, to.node.textContent?.length ?? 0));
  } else {
    range.setEnd(el, el.childNodes.length);
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

interface RunFormat {
  isBold?: boolean;
  isItalic?: boolean;
  isUnderline?: boolean;
  isStrikethrough?: boolean;
  fontSizePt?: number;
  colorHex?: string;
  highlightHex?: string;
  fontFamily?: string;
}

function parseColor(value: string): string | undefined {
  if (!value || value === 'transparent' || value === 'rgba(0, 0, 0, 0)') return undefined;
  const trimmed = value.trim();
  if (trimmed.startsWith('#')) {
    const clean = trimmed.slice(1);
    if (clean.length === 3) {
      return `#${clean.split('').map(c => c + c).join('')}`.toUpperCase();
    }
    return `#${clean.padEnd(6, '0').slice(0, 6)}`.toUpperCase();
  }
  const rgbMatch = trimmed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgbMatch) {
    const [, r, g, b] = rgbMatch;
    const hex = [r, g, b].map(v => parseInt(v, 10).toString(16).padStart(2, '0')).join('');
    return `#${hex.toUpperCase()}`;
  }
  return undefined;
}

function parseFontSizePx(value: string): number | undefined {
  const m = value.match(/^([\d.]+)px$/);
  if (!m) return undefined;
  return Math.max(1, Math.round(parseFloat(m[1]) * 0.75));
}

/** Reads inline formatting from a span-like element. */
function formatFromElement(el: HTMLElement): RunFormat {
  const fmt: RunFormat = {};
  const tag = el.tagName.toUpperCase();
  const style = el.style;

  if (tag === 'B' || tag === 'STRONG') fmt.isBold = true;
  if (tag === 'I' || tag === 'EM') fmt.isItalic = true;
  if (tag === 'U') fmt.isUnderline = true;
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') fmt.isStrikethrough = true;

  if (style) {
    const weight = style.fontWeight;
    if (weight === 'bold' || weight === '700' || weight === '800' || weight === '900') fmt.isBold = true;
    if (style.fontStyle === 'italic') fmt.isItalic = true;
    const deco = style.textDecorationLine || style.textDecoration || '';
    if (deco.includes('underline')) fmt.isUnderline = true;
    if (deco.includes('line-through')) fmt.isStrikethrough = true;

    const color = parseColor(style.color);
    if (color && color !== DEFAULT_COLOR) fmt.colorHex = color;
    const bg = parseColor(style.backgroundColor);
    if (bg && bg !== '#FFFFFF') fmt.highlightHex = bg;

    const size = parseFontSizePx(style.fontSize);
    if (size && size !== DEFAULT_FONT_SIZE_PT) fmt.fontSizePt = size;

    const family = style.fontFamily;
    if (family) {
      const clean = family.split(',')[0].replace(/['"]/g, '').trim();
      if (clean && clean !== DEFAULT_FONT_FAMILY) fmt.fontFamily = clean;
    }
  }
  return fmt;
}

function mergeAdjacentRuns(runs: DocxRun[]): DocxRun[] {
  const out: DocxRun[] = [];
  const sameFormat = (a: DocxRun, b: DocxRun) =>
    a.isBold === b.isBold &&
    a.isItalic === b.isItalic &&
    a.isUnderline === b.isUnderline &&
    !!a.isStrikethrough === !!b.isStrikethrough &&
    a.fontSizePt === b.fontSizePt &&
    a.colorHex === b.colorHex &&
    (a.highlightHex || undefined) === (b.highlightHex || undefined) &&
    a.fontFamily === b.fontFamily;

  for (const run of runs) {
    const prev = out[out.length - 1];
    // Image runs are never merged (different images must stay distinct).
    if (prev && !prev.image && !run.image && sameFormat(prev, run)) {
      prev.text += run.text;
    } else {
      out.push({ ...run });
    }
  }
  return out;
}

/**
 * Parses a contentEditable paragraph element back into DocxRun[], reading
 * inline styles from spans and semantic tags (B/I/U/S). Empty result yields
 * a single empty run.
 */
export function domToRuns(root: HTMLElement): DocxRun[] {
  const runs: DocxRun[] = [];
  const walk = (node: Node, fmt: RunFormat) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      if (text.length > 0) {
        runs.push({
          id: `dom-${runs.length}-${Math.floor(performance.now() * 1000) % 1e9}`,
          text,
          isBold: fmt.isBold ?? false,
          isItalic: fmt.isItalic ?? false,
          isUnderline: fmt.isUnderline ?? false,
          isStrikethrough: fmt.isStrikethrough ?? false,
          fontSizePt: fmt.fontSizePt ?? DEFAULT_FONT_SIZE_PT,
          colorHex: fmt.colorHex ?? DEFAULT_COLOR,
          highlightHex: fmt.highlightHex,
          fontFamily: fmt.fontFamily ?? DEFAULT_FONT_FAMILY,
        });
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.tagName === 'BR') return;
    if (el.tagName === 'IMG') {
      const img = el as HTMLImageElement;
      const mediaPath = img.getAttribute('data-media-path');
      const src = img.getAttribute('src') || '';
      if (mediaPath && src.startsWith('data:')) {
        const floatX = img.getAttribute('data-float-x');
        const image: DocxRunImage = {
          dataUrl: src,
          widthPt: parseFloat(img.getAttribute('data-width-pt') || '0') || 0,
          heightPt: parseFloat(img.getAttribute('data-height-pt') || '0') || 0,
          mediaPath,
          mimeType: img.getAttribute('data-mime') || 'image/png',
        };
        if (floatX !== null) {
          image.floating = {
            offsetXEmu: parseFloat(floatX) || 0,
            offsetYEmu: parseFloat(img.getAttribute('data-float-y') || '0') || 0,
            fromH: img.getAttribute('data-float-h') || 'page',
            fromV: img.getAttribute('data-float-v') || 'page',
            behindDoc: img.getAttribute('data-float-behind') === '1',
          };
        }
        runs.push({
          id: `dom-img-${runs.length}-${Math.floor(performance.now() * 1000) % 1e9}`,
          text: '',
          isBold: fmt.isBold ?? false,
          isItalic: fmt.isItalic ?? false,
          isUnderline: fmt.isUnderline ?? false,
          isStrikethrough: fmt.isStrikethrough ?? false,
          fontSizePt: fmt.fontSizePt ?? DEFAULT_FONT_SIZE_PT,
          colorHex: fmt.colorHex ?? DEFAULT_COLOR,
          fontFamily: fmt.fontFamily ?? DEFAULT_FONT_FAMILY,
          image,
        });
      }
      return;
    }
    const nextFmt = el.tagName === 'SPAN' || /^[BIUS]$/.test(el.tagName) || el.tagName === 'STRONG' || el.tagName === 'EM' || el.tagName === 'DEL'
      ? { ...fmt, ...formatFromElement(el) }
      : fmt;
    for (let i = 0; i < el.childNodes.length; i++) walk(el.childNodes[i], nextFmt);
  };
  for (let i = 0; i < root.childNodes.length; i++) walk(root.childNodes[i], {});
  const merged = mergeAdjacentRuns(runs);
  if (merged.length === 0) {
    return [{
      id: `dom-empty-${Math.floor(performance.now() * 1000) % 1e9}`,
      text: '',
      isBold: false,
      isItalic: false,
      isUnderline: false,
      isStrikethrough: false,
      fontSizePt: DEFAULT_FONT_SIZE_PT,
      colorHex: DEFAULT_COLOR,
      fontFamily: DEFAULT_FONT_FAMILY,
    }];
  }
  return merged;
}

/** Renders runs into a contentEditable paragraph element (replaces content). */
export function renderRunsInto(el: HTMLElement, runs: DocxRun[]): void {
  el.innerHTML = '';
  let wroteContent = false;
  for (const run of runs) {
    if (run.image) {
      wroteContent = true;
      const img = document.createElement('img');
      img.src = run.image.dataUrl;
      img.alt = 'Inline image';
      img.draggable = false;
      if (run.image.widthPt > 0) img.style.width = `${Math.round(run.image.widthPt * 4 / 3 * 100) / 100}px`;
      if (run.image.heightPt > 0) img.style.height = `${Math.round(run.image.heightPt * 4 / 3 * 100) / 100}px`;
      img.style.verticalAlign = 'bottom';
      // Tailwind preflight forces img { display: block }, which defeats
      // text-align center/right on the paragraph — keep images inline-level.
      img.style.display = 'inline-block';
      img.style.maxWidth = '100%';
      img.setAttribute('data-media-path', run.image.mediaPath);
      img.setAttribute('data-mime', run.image.mimeType);
      img.setAttribute('data-width-pt', String(run.image.widthPt));
      img.setAttribute('data-height-pt', String(run.image.heightPt));
      if (run.image.floating) {
        img.setAttribute('data-float-x', String(run.image.floating.offsetXEmu));
        img.setAttribute('data-float-y', String(run.image.floating.offsetYEmu));
        img.setAttribute('data-float-h', run.image.floating.fromH);
        img.setAttribute('data-float-v', run.image.floating.fromV);
        if (run.image.floating.behindDoc) img.setAttribute('data-float-behind', '1');
        // Floating (wp:anchor) images sit outside the text flow. Page-anchored
        // logos whose offset falls inside the page margin snap to the content
        // box origin, so a letterhead stays clear of the centered title line.
        img.style.position = 'absolute';
        const offsetX = Math.round(run.image.floating.offsetXEmu / EMU_PER_PX);
        const offsetY = Math.round(run.image.floating.offsetYEmu / EMU_PER_PX);
        img.style.left = run.image.floating.fromH === 'page' && offsetX < DOCX_PAGE_PAD_X_PX
          ? `${DOCX_PAGE_PAD_X_PX}px`
          : `${DOCX_PAGE_PAD_X_PX + offsetX}px`;
        img.style.top = run.image.floating.fromV === 'page' && offsetY < DOCX_PAGE_PAD_Y_PX
          ? `${DOCX_PAGE_PAD_Y_PX}px`
          : `${DOCX_PAGE_PAD_Y_PX + offsetY}px`;
        img.style.display = 'block';
        img.style.maxWidth = 'none';
        // Read-only: no drag/resize/selection so the letterhead stays put.
        img.style.pointerEvents = 'none';
        img.setAttribute('contenteditable', 'false');
      }
      el.appendChild(img);
    }
    if (!run.text) continue;
    wroteContent = true;
    const span = document.createElement('span');
    const styles: string[] = [];
    if (run.isBold) styles.push('font-weight: 700');
    if (run.isItalic) styles.push('font-style: italic');
    const decos: string[] = [];
    if (run.isUnderline) decos.push('underline');
    if (run.isStrikethrough) decos.push('line-through');
    if (decos.length > 0) styles.push(`text-decoration: ${decos.join(' ')}`);
    if (run.colorHex && run.colorHex !== DEFAULT_COLOR) styles.push(`color: ${run.colorHex}`);
    if (run.highlightHex) styles.push(`background-color: ${run.highlightHex}`);
    if (run.fontFamily && run.fontFamily !== DEFAULT_FONT_FAMILY) styles.push(`font-family: '${run.fontFamily}'`);
    if (run.fontSizePt && run.fontSizePt !== DEFAULT_FONT_SIZE_PT) {
      styles.push(`font-size: ${Math.round(run.fontSizePt * 4 / 3 * 100) / 100}px`);
    }
    if (styles.length > 0) span.setAttribute('style', styles.join('; '));
    span.textContent = run.text;
    el.appendChild(span);
  }
  if (!wroteContent) {
    el.appendChild(document.createElement('br'));
  }
}

export interface ActiveFormat {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  fontFamily: string;
  fontSizePt: number;
  colorHex: string;
  highlightHex: string | null;
}

/** Reads the formatting at the caret/selection anchor using computed style. */
export function readFormatAtSelection(): ActiveFormat | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.anchorNode) return null;
  let el: HTMLElement | null = null;
  let node: Node | null = sel.anchorNode;
  while (node) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      el = node as HTMLElement;
      break;
    }
    node = node.parentNode;
  }
  if (!el) return null;
  const cs = window.getComputedStyle(el);
  const color = parseColor(cs.color);
  const bg = parseColor(cs.backgroundColor);
  return {
    bold: cs.fontWeight === 'bold' || parseInt(cs.fontWeight, 10) >= 600,
    italic: cs.fontStyle === 'italic',
    underline: (cs.textDecorationLine || '').includes('underline'),
    strikethrough: (cs.textDecorationLine || '').includes('line-through'),
    fontFamily: cs.fontFamily.split(',')[0].replace(/['"]/g, '').trim() || DEFAULT_FONT_FAMILY,
    fontSizePt: parseFontSizePx(cs.fontSize) ?? DEFAULT_FONT_SIZE_PT,
    colorHex: color ?? DEFAULT_COLOR,
    highlightHex: bg && bg !== '#FFFFFF' ? bg : null,
  };
}
