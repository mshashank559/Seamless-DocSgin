import JSZip from 'jszip';
import { DocxBlock, DocxParagraph, DocxRun, DocxRunImage, DocxTable, ParsedDocxDocument } from '../types/docx';

// ---------------------------------------------------------------------------
// Shared constants / helpers
// ---------------------------------------------------------------------------

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PIC_NS = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const WP_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** OOXML EMUs per point (1pt = 12700 EMU). */
export const EMU_PER_PT = 12700;

const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
  webp: 'image/webp',
};

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/webp': 'webp',
};

export function mimeFromMediaPath(path: string): string {
  const m = path.toLowerCase().match(/\.([a-z0-9]+)$/);
  return (m && MIME_BY_EXTENSION[m[1]]) || 'application/octet-stream';
}

export function extensionFromMime(mime: string): string {
  return EXT_BY_MIME[mime] || 'png';
}

/** Extracts the raw base64 payload from a data URL (empty when not a data URL). */
export function base64FromDataUrl(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  if (idx === -1) return '';
  return dataUrl.slice(idx + 1);
}

/**
 * Normalizes a relationship target to a package path for a media part.
 * Returns null for non-media or external targets.
 */
export function normalizeMediaTarget(target: string): string | null {
  if (!target) return null;
  const t = target.trim().replace(/^\//, '');
  if (/^(https?:|mailto:|data:)/i.test(t)) return null;
  const full = t.startsWith('word/') ? t : `word/${t}`;
  return full.startsWith('word/media/') ? full : null;
}

export interface DocxRelationship {
  id: string;
  target: string;
  external: boolean;
}

interface LoadedMediaResource {
  dataUrl: string;
  mediaPath: string;
  mimeType: string;
}

function xmlAttr(tag: string, name: string): string {
  const m = tag.match(new RegExp(`${name}\\s*=\\s*"([^"]*)"`)) ||
            tag.match(new RegExp(`${name}\\s*=\\s*'([^']*)'`));
  return m ? m[1] : '';
}

/** Parses word/_rels/document.xml.rels without DOMParser (regex-based, standard shape). */
export function parseDocumentRels(relsXml: string): DocxRelationship[] {
  const rels: DocxRelationship[] = [];
  if (!relsXml) return rels;
  const tagRe = /<Relationship\b[^>]*>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(relsXml)) !== null) {
    const tag = m[0];
    const id = xmlAttr(tag, 'Id');
    const target = xmlAttr(tag, 'Target');
    if (!id || !target) continue;
    const external = /TargetMode\s*=\s*"External"/.test(tag);
    rels.push({ id, target, external });
  }
  return rels;
}

/** Next free numeric relationship id (rId<N>), ignoring non-numeric ids. */
export function nextRelationshipId(rels: DocxRelationship[]): string {
  let max = 0;
  for (const rel of rels) {
    const m = rel.id.match(/^rId(\d+)$/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `rId${max + 1}`;
}

/**
 * Builds the inline drawing XML (wp:inline) for an image run.
 * Pure string builder so it can be unit-tested outside the browser.
 */
export function buildInlineImageXml(
  image: { widthPt: number; heightPt: number },
  embedRId: string,
  docPrId: number
): string {
  const cx = Math.max(1, Math.round(image.widthPt * EMU_PER_PT));
  const cy = Math.max(1, Math.round(image.heightPt * EMU_PER_PT));
  const name = `Picture ${docPrId}`;
  return (
    `<wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${docPrId}" name="${name}"/>` +
    `<wp:cNvGraphicFramePr/>` +
    `<a:graphic xmlns:a="${A_NS}">` +
    `<a:graphicData uri="${PIC_NS}">` +
    `<pic:pic xmlns:pic="${PIC_NS}">` +
    `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${embedRId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline>`
  );
}

/**
 * Builds the floating drawing XML (wp:anchor) for an image run that was
 * anchored in the source document, preserving its page position.
 * Pure string builder so it can be unit-tested outside the browser.
 */
export function buildAnchoredImageXml(
  image: { widthPt: number; heightPt: number; floating?: { offsetXEmu: number; offsetYEmu: number; fromH: string; fromV: string; behindDoc: boolean } },
  embedRId: string,
  docPrId: number
): string {
  const cx = Math.max(1, Math.round(image.widthPt * EMU_PER_PT));
  const cy = Math.max(1, Math.round(image.heightPt * EMU_PER_PT));
  const name = `Picture ${docPrId}`;
  const f = image.floating;
  const offX = Math.round(f?.offsetXEmu ?? 0);
  const offY = Math.round(f?.offsetYEmu ?? 0);
  const fromH = f?.fromH || 'page';
  const fromV = f?.fromV || 'page';
  const behind = f?.behindDoc ? '1' : '0';
  return (
    `<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${docPrId}"` +
    ` behindDoc="${behind}" locked="0" layoutInCell="1" allowOverlap="1">` +
    `<wp:simplePos x="0" y="0"/>` +
    `<wp:positionH relativeFrom="${fromH}"><wp:posOffset>${offX}</wp:posOffset></wp:positionH>` +
    `<wp:positionV relativeFrom="${fromV}"><wp:posOffset>${offY}</wp:posOffset></wp:positionV>` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:wrapNone/>` +
    `<wp:docPr id="${docPrId}" name="${name}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${A_NS}" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="${A_NS}">` +
    `<a:graphicData uri="${PIC_NS}">` +
    `<pic:pic xmlns:pic="${PIC_NS}">` +
    `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${embedRId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:anchor>`
  );
}

/** The 16 OOXML w:highlight named colors and their hex values. */
export const OOXML_HIGHLIGHTS: Record<string, string> = {
  yellow: '#FFFF00',
  brightGreen: '#00FF00',
  turquoise: '#00FFFF',
  pink: '#FF00FF',
  blue: '#0000FF',
  red: '#FF0000',
  darkBlue: '#00008B',
  teal: '#008B8B',
  green: '#008000',
  violet: '#9400D3',
  darkRed: '#8B0000',
  darkYellow: '#808000',
  gray50: '#808080',
  gray25: '#C0C0C0',
  black: '#000000',
  white: '#FFFFFF',
};

const HIGHLIGHT_NAME_TO_HEX: Record<string, string> = OOXML_HIGHLIGHTS;

const HIGHLIGHT_HEX_TO_NAME: Record<string, string> = Object.fromEntries(
  Object.entries(OOXML_HIGHLIGHTS).map(([name, hex]) => [hex.toUpperCase(), name])
);

/** Maps a hex color to the exact OOXML highlight name, or null when no exact match exists. */
export function highlightNameForHex(hex: string | undefined): string | null {
  if (!hex) return null;
  const clean = `#${hex.replace('#', '').toUpperCase()}`;
  return HIGHLIGHT_HEX_TO_NAME[clean] || null;
}

let idCounter = 0;

/** Generates a reasonably unique id for runs / blocks created during editing. */
export function genId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

/** Default formatting for editor-created runs. */
export function makeRun(text: string, overrides?: Partial<DocxRun>): DocxRun {
  return {
    id: genId('r'),
    text,
    isBold: false,
    isItalic: false,
    isUnderline: false,
    isStrikethrough: false,
    fontSizePt: 12,
    colorHex: '#000000',
    fontFamily: 'Calibri',
    ...overrides,
  };
}

export function createEmptyParagraph(overrides?: Partial<DocxParagraph>): DocxParagraph {
  return {
    id: genId('p'),
    style: 'normal',
    alignment: 'left',
    runs: [makeRun('')],
    ...overrides,
  };
}

export function createEmptyTable(rows: number, cols: number): DocxTable {
  const tableRows = [];
  for (let r = 0; r < Math.max(1, rows); r++) {
    const cells = [];
    for (let c = 0; c < Math.max(1, cols); c++) {
      cells.push({ id: genId('cell'), text: '', isBold: false });
    }
    tableRows.push({ id: genId('row'), cells });
  }
  return { id: genId('tbl'), rows: tableRows, showBorders: true };
}

// ---------------------------------------------------------------------------
// Run-splitting / formatting utilities
// ---------------------------------------------------------------------------

export type InlineToggleOp = {
  type: 'bold' | 'italic' | 'underline' | 'strikethrough';
  /** When undefined the op toggles based on the formatting at the range start. */
  value?: boolean;
};

export type InlineValueOp = {
  type: 'fontFamily' | 'fontSize' | 'color' | 'highlight';
  /** null for highlight removes the highlight. */
  value: string | number | null;
};

export type FormatOp = InlineToggleOp | InlineValueOp;

export interface RunSegment {
  run: DocxRun;
  runIndex: number;
  startInRun: number;
  endInRun: number;
}

/** Total plain-text length of a run list. */
export function runsTextLength(runs: DocxRun[]): number {
  return runs.reduce((sum, r) => sum + r.text.length, 0);
}

/**
 * Splits a run list so that a run boundary exists exactly at `offset`.
 * Text before the offset lands in `before`, the rest in `after`.
 */
export function splitRunsAtOffset(runs: DocxRun[], offset: number): { before: DocxRun[]; after: DocxRun[] } {
  const before: DocxRun[] = [];
  const after: DocxRun[] = [];
  let pos = 0;
  for (const run of runs) {
    const len = run.text.length;
    if (pos + len <= offset) {
      before.push(run);
    } else if (pos >= offset) {
      after.push(run);
    } else {
      const cut = offset - pos;
      before.push({ ...run, text: run.text.slice(0, cut) });
      after.push({ ...run, id: genId('r'), text: run.text.slice(cut) });
    }
    pos += len;
  }
  return { before, after };
}

/**
 * Maps a [start, end) plain-text offset range onto the runs it covers.
 * Partially covered runs are reported with startInRun / endInRun so callers
 * can split them.
 */
export function mapOffsetsToRuns(runs: DocxRun[], start: number, end: number): RunSegment[] {
  const segments: RunSegment[] = [];
  const from = Math.max(0, Math.min(start, end));
  const to = Math.max(start, end);
  let pos = 0;
  for (let i = 0; i < runs.length; i++) {
    const len = runs[i].text.length;
    const s = Math.max(from, pos);
    const e = Math.min(to, pos + len);
    if (e > s) {
      segments.push({ run: runs[i], runIndex: i, startInRun: s - pos, endInRun: e - pos });
    }
    pos += len;
  }
  return segments;
}

/** Removes the [start, end) range from a run list, merging the gap. */
export function deleteTextRange(runs: DocxRun[], start: number, end: number): DocxRun[] {
  const from = Math.min(start, end);
  const to = Math.max(start, end);
  const { before } = splitRunsAtOffset(runs, from);
  const { after } = splitRunsAtOffset(runs, to);
  return [...before, ...after];
}

/** Replaces every occurrence of `find` with `replace` in one run list. */
function replaceInRuns(runs: DocxRun[], find: string, replace: string, createdIds?: string[]): DocxRun[] {
  const full = runs.map(r => r.text).join('');
  const occurrences: number[] = [];
  let idx = full.indexOf(find);
  while (idx !== -1) {
    occurrences.push(idx);
    idx = full.indexOf(find, idx + Math.max(1, find.length));
  }
  if (occurrences.length === 0) return runs;
  let result = runs;
  // Right-to-left so earlier offsets stay valid while replacing.
  for (let i = occurrences.length - 1; i >= 0; i--) {
    const start = occurrences[i];
    const end = start + find.length;
    const head = splitRunsAtOffset(result, start);
    const tail = splitRunsAtOffset(head.after, end - start);
    // The replacement keeps the formatting of the first run it replaces.
    const template = tail.before.find(r => r.text.length > 0) || tail.before[0];
    const replacement: DocxRun = template
      ? { ...template, id: genId('r'), text: replace }
      : makeRun(replace);
    createdIds?.push(replacement.id);
    result = [...head.before, replacement, ...tail.after];
  }
  return result;
}

/**
 * Replaces every occurrence of `find` in every paragraph with `replace`,
 * keeping the formatting of the first run of each matched range. Returns the
 * original array (same identity) when nothing matched, so callers can detect
 * no-op edits.
 */
export function replaceTextInBlocks(blocks: DocxBlock[], find: string, replace: string): DocxBlock[] {
  if (!find) return blocks;
  let changed = false;
  const next = blocks.map(b => {
    if (b.type !== 'paragraph') return b;
    const runs = replaceInRuns(b.data.runs, find, replace);
    if (runs === b.data.runs) return b;
    changed = true;
    return { ...b, data: { ...b.data, runs } };
  });
  return changed ? next : blocks;
}

/**
 * Like `replaceTextInBlocks`, but also replaces inside table cell text
 * (plain strings, so a simple includes/slice replace is enough). Needed for
 * tokens like [EMPLOYEE FULL LEGAL NAME] that sit in the document's details
 * table — plain replaceTextInBlocks leaves those untouched.
 */
export function replaceTextEverywhere(blocks: DocxBlock[], find: string, replace: string): DocxBlock[] {
  if (!find) return blocks;
  let next = replaceTextInBlocks(blocks, find, replace);
  const nextTables = next.map(b => {
    if (b.type !== 'table') return b;
    let tableChanged = false;
    const rows = b.data.rows.map(row => ({
      ...row,
      cells: row.cells.map(cell => {
        let changed = false;
        let text = cell.text;
        if (text.includes(find)) {
          text = text.split(find).join(replace);
          changed = true;
        }
        let paragraphs = cell.paragraphs;
        if (paragraphs && paragraphs.some(p => p.runs.some(r => r.text.includes(find)))) {
          paragraphs = paragraphs.map(p => ({
            ...p,
            runs: p.runs.map(r =>
              r.text.includes(find) ? { ...r, text: r.text.split(find).join(replace) } : r
            ),
          }));
          changed = true;
        }
        if (!changed) return cell;
        return { ...cell, text, ...(paragraphs ? { paragraphs } : {}) };
      }),
    }));
    return tableChanged ? { ...b, data: { ...b.data, rows } } : b;
  });
  return nextTables === next ? next : nextTables;
}

/**
 * Same as `replaceTextInBlocks`, but also reports the ids of the runs that
 * were created for the replacements, so callers can update those runs in
 * place later (e.g. while the user keeps typing into a field).
 */
export function replaceTextTracked(
  blocks: DocxBlock[],
  find: string,
  replace: string,
): { blocks: DocxBlock[]; runIds: string[] } {
  const runIds: string[] = [];
  if (!find) return { blocks, runIds };
  let changed = false;
  const next = blocks.map(b => {
    if (b.type !== 'paragraph') return b;
    const runs = replaceInRuns(b.data.runs, find, replace, runIds);
    if (runs === b.data.runs) return b;
    changed = true;
    return { ...b, data: { ...b.data, runs } };
  });
  return { blocks: changed ? next : blocks, runIds };
}

function applyOpToRun(run: DocxRun, op: FormatOp, on: boolean): DocxRun {
  switch (op.type) {
    case 'bold':
      return { ...run, isBold: on };
    case 'italic':
      return { ...run, isItalic: on };
    case 'underline':
      return { ...run, isUnderline: on };
    case 'strikethrough':
      return { ...run, isStrikethrough: on };
    case 'fontFamily':
      return { ...run, fontFamily: String(op.value) };
    case 'fontSize':
      return { ...run, fontSizePt: Math.max(1, Math.round(Number(op.value) || 12)) };
    case 'color':
      return { ...run, colorHex: String(op.value) };
    case 'highlight': {
      const next = { ...run };
      if (op.value === null || op.value === undefined) {
        delete next.highlightHex;
      } else {
        next.highlightHex = String(op.value);
      }
      return next;
    }
    default:
      return run;
  }
}

function runHasOp(run: DocxRun, op: FormatOp): boolean {
  switch (op.type) {
    case 'bold':
      return !!run.isBold;
    case 'italic':
      return !!run.isItalic;
    case 'underline':
      return !!run.isUnderline;
    case 'strikethrough':
      return !!run.isStrikethrough;
    case 'fontFamily':
      return run.fontFamily === op.value;
    case 'fontSize':
      return run.fontSizePt === Number(op.value);
    case 'color':
      return run.colorHex.toLowerCase() === String(op.value).toLowerCase();
    case 'highlight':
      return !!run.highlightHex && op.value !== null && op.value !== undefined &&
        run.highlightHex.toLowerCase() === String(op.value).toLowerCase();
    default:
      return false;
  }
}

/**
 * Applies a formatting op to the [start, end) character range of one paragraph,
 * splitting runs at the boundaries so only the selected characters change.
 * With a collapsed range (start === end) the formatting applies to the single
 * run containing the caret.
 * Returns a new blocks array; the input is never mutated.
 */
export function applyFormatToRange(
  blocks: DocxBlock[],
  blockId: string,
  start: number,
  end: number,
  op: FormatOp
): DocxBlock[] {
  const idx = blocks.findIndex(b => b.id === blockId);
  if (idx === -1 || blocks[idx].type !== 'paragraph') return blocks;
  const block = blocks[idx] as Extract<DocxBlock, { type: 'paragraph' }>;
  const p = block.data;
  const total = runsTextLength(p.runs);
  const from = Math.max(0, Math.min(start, total));
  const to = Math.max(0, Math.min(end, total));

  let newRuns: DocxRun[];

  if (from === to) {
    // Collapsed selection: format the run containing the caret.
    let targetIdx = -1;
    let pos = 0;
    for (let i = 0; i < p.runs.length; i++) {
      const len = p.runs[i].text.length;
      if (from >= pos && from < pos + len) {
        targetIdx = i;
        break;
      }
      pos += len;
    }
    if (targetIdx === -1) targetIdx = Math.max(0, p.runs.length - 1);
    newRuns = p.runs.map((r, i) => (i === targetIdx ? applyOpToRun(r, op, !runHasOp(r, op)) : r));
  } else {
    const segments = mapOffsetsToRuns(p.runs, from, to);
    // Toggle semantics: if the first covered run already has the format, remove it.
    const first = segments[0]?.run;
    const toggleOn = first ? !runHasOp(first, op) : true;
    const forceOn = op.type !== 'bold' && op.type !== 'italic' && op.type !== 'underline' && op.type !== 'strikethrough'
      ? true
      : (op as InlineToggleOp).value ?? toggleOn;

    newRuns = [];
    let pos = 0;
    for (const run of p.runs) {
      const runStart = pos;
      const runEnd = pos + run.text.length;
      pos = runEnd;
      const overlapStart = Math.max(from, runStart);
      const overlapEnd = Math.min(to, runEnd);
      if (overlapEnd <= overlapStart) {
        newRuns.push(run);
        continue;
      }
      if (overlapStart > runStart) {
        newRuns.push({ ...run, text: run.text.slice(0, overlapStart - runStart) });
      }
      newRuns.push(
        applyOpToRun(
          { ...run, text: run.text.slice(overlapStart - runStart, overlapEnd - runStart) },
          op,
          forceOn
        )
      );
      if (overlapEnd < runEnd) {
        newRuns.push({ ...run, id: genId('r'), text: run.text.slice(overlapEnd - runStart) });
      }
    }
  }

  const newData: DocxParagraph = { ...p, runs: newRuns };
  const next = [...blocks];
  next[idx] = { ...block, data: newData };
  return next;
}

/** Applies whole-paragraph properties (alignment, style, spacing, indent). */
export function applyParagraphProps(
  blocks: DocxBlock[],
  blockId: string,
  patch: Partial<Pick<DocxParagraph, 'alignment' | 'style' | 'lineSpacing' | 'indentLevel' | 'spaceBeforePt' | 'spaceAfterPt'>>
): DocxBlock[] {
  const idx = blocks.findIndex(b => b.id === blockId);
  if (idx === -1 || blocks[idx].type !== 'paragraph') return blocks;
  const block = blocks[idx] as Extract<DocxBlock, { type: 'paragraph' }>;
  const next = [...blocks];
  next[idx] = { ...block, data: { ...block.data, ...patch } };
  return next;
}

/** Splits a paragraph at a caret offset into two paragraphs (Enter key). */
export function splitParagraphAtOffset(blocks: DocxBlock[], blockId: string, offset: number): DocxBlock[] {
  const idx = blocks.findIndex(b => b.id === blockId);
  if (idx === -1 || blocks[idx].type !== 'paragraph') return blocks;
  const block = blocks[idx] as Extract<DocxBlock, { type: 'paragraph' }>;
  const p = block.data;
  const pos = Math.max(0, Math.min(offset, runsTextLength(p.runs)));
  const { before, after } = splitRunsAtOffset(p.runs, pos);

  const firstRuns = before.length > 0 ? before : [makeRun('')];
  const secondRuns = after.length > 0 ? after : [makeRun('')];

  const firstData: DocxParagraph = { ...p, runs: firstRuns };
  const secondData: DocxParagraph = {
    id: genId('p'),
    style: p.style,
    alignment: p.alignment,
    lineSpacing: p.lineSpacing,
    spaceBeforePt: p.spaceBeforePt,
    spaceAfterPt: p.spaceAfterPt,
    indentLevel: p.indentLevel,
    runs: secondRuns,
  };

  const next = [...blocks];
  next[idx] = { ...block, data: firstData };
  next.splice(idx + 1, 0, { type: 'paragraph', id: secondData.id, data: secondData });
  return next;
}

/**
 * Merges a paragraph into the previous paragraph (Backspace at offset 0).
 * Returns the merged blocks plus the caret offset to restore.
 */
export function mergeWithPreviousParagraph(
  blocks: DocxBlock[],
  blockId: string
): { blocks: DocxBlock[]; caretOffset: number } | null {
  const idx = blocks.findIndex(b => b.id === blockId);
  if (idx <= 0) return null;
  const prev = blocks[idx - 1];
  const cur = blocks[idx];
  if (prev.type !== 'paragraph' || cur.type !== 'paragraph') return null;

  const caretOffset = runsTextLength(prev.data.runs);
  const mergedRuns = [...prev.data.runs, ...cur.data.runs];
  const mergedData: DocxParagraph = { ...prev.data, runs: mergedRuns };
  const next = [...blocks];
  next[idx - 1] = { ...prev, data: mergedData };
  next.splice(idx, 1);
  return { blocks: next, caretOffset };
}

// ---------------------------------------------------------------------------
// DocxService: parsing + export
// ---------------------------------------------------------------------------

export class DocxService {
  private static zipCache = new Map<string, JSZip>();
  private static sectPrCache = new Map<string, string>();

  /**
   * Loads a .docx archive, extracts word/document.xml, and parses paragraph and table blocks.
   * Caches the JSZip package so all headers, footers, styles, and media are preserved upon export.
   */
  static async loadDocx(bytes: Uint8Array, docId: string, fileName: string): Promise<ParsedDocxDocument> {
    const zip = await JSZip.loadAsync(bytes.slice());
    this.zipCache.set(docId, zip);

    const docXmlFile = zip.file('word/document.xml');
    if (!docXmlFile) {
      throw new Error('Invalid DOCX package: word/document.xml not found');
    }

    const xmlText = await docXmlFile.async('text');
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlText, 'application/xml');

    // Resolve inline images up front: relationship id -> loaded media resource.
    const relsFile = zip.file('word/_rels/document.xml.rels');
    const rels = relsFile ? parseDocumentRels(await relsFile.async('text')) : [];
    const imageByRid = await this.loadImageResources(zip, xmlDoc, rels);

    const body = xmlDoc.getElementsByTagNameNS(W_NS, 'body')[0] ||
                 xmlDoc.getElementsByTagName('w:body')[0] ||
                 xmlDoc.getElementsByTagName('body')[0];

    const blocks: DocxBlock[] = [];

    // Preserve the original section properties (page size / margins) for export.
    let sectPr: Element | null = null;
    if (body) {
      sectPr = body.getElementsByTagName('w:sectPr')[0] || null;
      if (sectPr) {
        this.sectPrCache.set(docId, new XMLSerializer().serializeToString(sectPr));
      }

      for (let i = 0; i < body.children.length; i++) {
        const child = body.children[i];
        const tag = child.localName || child.tagName.replace(/^.*:/, '');

        if (tag === 'p') {
          const paragraph = this.parseParagraphElement(child, imageByRid);
          blocks.push({
            type: 'paragraph',
            id: `p-${i}-${Date.now()}`,
            data: paragraph,
          });
        } else if (tag === 'tbl') {
          const table = this.parseTableElement(child, imageByRid);
          blocks.push({
            type: 'table',
            id: `tbl-${i}-${Date.now()}`,
            data: table,
          });
        }
      }
    }

    // Parse the document header (e.g. a company logo) so it can be shown
    // above the body in the editor. Export keeps the header part untouched.
    const headerBlocks = sectPr ? await this.parseHeaderBlocks(zip, sectPr) : [];

    // Fallback if empty document
    if (blocks.length === 0) {
      blocks.push({
        type: 'paragraph',
        id: 'p-init',
        data: createEmptyParagraph(),
      });
    }

    return headerBlocks.length > 0 ? { fileName, blocks, headerBlocks } : { fileName, blocks };
  }

  /**
   * Parses the header parts referenced by a section (w:headerReference) into
   * read-only blocks. Header relationship targets resolve against word/ just
   * like document ones, so media loading can be reused as-is.
   */
  private static async parseHeaderBlocks(zip: JSZip, sectPr: Element): Promise<DocxBlock[]> {
    const refs = Array.from(sectPr.getElementsByTagName('w:headerReference')).concat(
      Array.from(sectPr.getElementsByTagNameNS(W_NS, 'headerReference'))
    );
    const targets: string[] = [];
    for (const type of ['default', 'first', 'even']) {
      const ref = refs.find(r => r.getAttribute('w:type') === type);
      const target = ref?.getAttribute('r:id');
      if (!target) continue;
      const relsFile = zip.file('word/_rels/document.xml.rels');
      const rels = relsFile ? parseDocumentRels(await relsFile.async('text')) : [];
      const rel = rels.find(r => r.id === target && !r.external);
      if (!rel?.target) continue;
      const path = rel.target.trim().replace(/^\//, '');
      const full = path.startsWith('word/') ? path : `word/${path}`;
      if (!targets.includes(full)) targets.push(full);
    }

    const headerBlocks: DocxBlock[] = [];
    const parser = new DOMParser();
    for (const target of targets.slice(0, 3)) {
      const headerFile = zip.file(target);
      if (!headerFile) continue;
      const headerXml = parser.parseFromString(await headerFile.async('text'), 'application/xml');

      const relName = target.replace(/^word\//, '').replace(/\.xml$/, '');
      const headerRelsFile = zip.file(`word/_rels/${relName}.xml.rels`);
      const headerRels = headerRelsFile
        ? parseDocumentRels(await headerRelsFile.async('text'))
        : [];
      const imagesByRid = await this.loadImageResources(zip, headerXml, headerRels);

      const collect = (container: Element) => {
        for (let i = 0; i < container.children.length; i++) {
          const child = container.children[i];
          const tag = child.localName || child.tagName.replace(/^.*:/, '');
          if (tag === 'p') {
            const paragraph = this.parseParagraphElement(child, imagesByRid);
            const hasContent =
              paragraph.runs.some(r => r.image) || paragraph.runs.some(r => r.text.trim().length > 0);
            if (hasContent) {
              headerBlocks.push({
                type: 'paragraph',
                id: `hp-${headerBlocks.length}-${Date.now()}`,
                data: paragraph,
              });
            }
          } else if (tag === 'tbl') {
            headerBlocks.push({
              type: 'table',
              id: `htbl-${headerBlocks.length}-${Date.now()}`,
              data: this.parseTableElement(child, imagesByRid),
            });
          }
        }
      };
      const root =
        headerXml.getElementsByTagNameNS(W_NS, 'hdr')[0] ||
        headerXml.getElementsByTagName('w:hdr')[0] ||
        headerXml.documentElement;
      if (root) collect(root);
    }
    return headerBlocks;
  }

  /**
   * Loads every media part referenced by a:blip elements into data URLs,
   * keyed by relationship id. Parts shared by several rIds are loaded once.
   */
  private static async loadImageResources(
    zip: JSZip,
    xmlDoc: Document,
    rels: DocxRelationship[]
  ): Promise<Map<string, LoadedMediaResource>> {
    const imageByRid = new Map<string, LoadedMediaResource>();
    const blips = Array.from(xmlDoc.getElementsByTagName('a:blip'))
      .concat(Array.from(xmlDoc.getElementsByTagNameNS(A_NS, 'blip')));
    const byPath = new Map<string, LoadedMediaResource>();

    for (const blip of blips) {
      const rid = blip.getAttribute('r:embed') || blip.getAttribute('r:link') || '';
      if (!rid || imageByRid.has(rid)) continue;
      const rel = rels.find(r => r.id === rid && !r.external);
      if (!rel) continue;
      const mediaPath = normalizeMediaTarget(rel.target);
      if (!mediaPath) continue;

      let resource = byPath.get(mediaPath);
      if (!resource) {
        const file = zip.file(mediaPath);
        if (!file) continue;
        const b64 = await file.async('base64');
        const mimeType = mimeFromMediaPath(mediaPath);
        resource = { dataUrl: `data:${mimeType};base64,${b64}`, mediaPath, mimeType };
        byPath.set(mediaPath, resource);
      }
      imageByRid.set(rid, resource);
    }
    return imageByRid;
  }

  /** True when `el` sits inside an mc:Fallback (AlternateContent duplicate). */
  private static isInsideFallback(el: Element, root: Element): boolean {
    let cur: Node | null = el.parentNode;
    while (cur && cur !== root) {
      if (cur.nodeType === 1 && (cur as Element).tagName === 'mc:Fallback') return true;
      cur = cur.parentNode;
    }
    return false;
  }

  /** Extracts the inline image payload from a run's w:drawing, if any. */
  private static extractImageFromRun(
    rEl: Element,
    imageByRid: Map<string, LoadedMediaResource>
  ): DocxRunImage | undefined {
    const drawings = rEl.getElementsByTagName('w:drawing');
    for (const drawing of drawings) {
      const blip = drawing.getElementsByTagName('a:blip')[0] ||
                   drawing.getElementsByTagNameNS(A_NS, 'blip')[0];
      if (!blip) continue;
      const rid = blip.getAttribute('r:embed') || '';
      const resource = imageByRid.get(rid);
      if (!resource) continue;

      // Size: wp:extent (EMU), falling back to the picture shape transform.
      const extent = drawing.getElementsByTagName('wp:extent')[0] ||
                     drawing.getElementsByTagNameNS(WP_NS, 'extent')[0] ||
                     drawing.getElementsByTagName('a:ext')[0] ||
                     drawing.getElementsByTagNameNS(A_NS, 'ext')[0];
      let widthPt = 0;
      let heightPt = 0;
      if (extent) {
        const cx = parseInt(extent.getAttribute('cx') || '0', 10);
        const cy = parseInt(extent.getAttribute('cy') || '0', 10);
        if (!Number.isNaN(cx)) widthPt = Math.round((cx / EMU_PER_PT) * 100) / 100;
        if (!Number.isNaN(cy)) heightPt = Math.round((cy / EMU_PER_PT) * 100) / 100;
      }

      // Floating (wp:anchor) drawings keep their page position so the export
      // can write them back as anchors instead of flattening them to inline.
      const anchor =
        drawing.getElementsByTagName('wp:anchor')[0] ||
        drawing.getElementsByTagNameNS(WP_NS, 'anchor')[0];
      let floating: DocxRunImage['floating'];
      if (anchor) {
        const posH =
          anchor.getElementsByTagName('wp:positionH')[0] ||
          anchor.getElementsByTagNameNS(WP_NS, 'positionH')[0];
        const posV =
          anchor.getElementsByTagName('wp:positionV')[0] ||
          anchor.getElementsByTagNameNS(WP_NS, 'positionV')[0];
        const readOffset = (pos: Element | undefined): number => {
          if (!pos) return 0;
          const off =
            pos.getElementsByTagName('wp:posOffset')[0] ||
            pos.getElementsByTagNameNS(WP_NS, 'posOffset')[0];
          // posOffset carries the EMU value as text content, not an attribute.
          return parseInt(off?.textContent || '0', 10) || 0;
        };
        floating = {
          offsetXEmu: readOffset(posH),
          offsetYEmu: readOffset(posV),
          fromH: posH?.getAttribute('relativeFrom') || 'page',
          fromV: posV?.getAttribute('relativeFrom') || 'page',
          behindDoc: anchor.getAttribute('behindDoc') === '1',
        };
      }

      return {
        dataUrl: resource.dataUrl,
        widthPt,
        heightPt,
        mediaPath: resource.mediaPath,
        mimeType: resource.mimeType,
        ...(floating ? { floating } : {}),
      };
    }
    return undefined;
  }

  private static parseParagraphElement(
    pElem: Element,
    imageByRid: Map<string, LoadedMediaResource>
  ): DocxParagraph {
    let style: DocxParagraph['style'] = 'normal';
    let alignment: DocxParagraph['alignment'] = 'left';
    let lineSpacing: number | undefined;
    let lineHeightPt: number | undefined;
    let indentTwips: number | undefined;
    let spaceBeforePt: number | undefined;
    let spaceAfterPt: number | undefined;
    let indentLevel: number | undefined;

    // Check paragraph properties
    const pPr = pElem.getElementsByTagName('w:pPr')[0] || pElem.getElementsByTagNameNS('*', 'pPr')[0];
    if (pPr) {
      const pStyle = pPr.getElementsByTagName('w:pStyle')[0] || pPr.getElementsByTagNameNS('*', 'pStyle')[0];
      if (pStyle) {
        const val = pStyle.getAttribute('w:val') || pStyle.getAttribute('val') || '';
        if (val.toLowerCase().includes('heading1') || val === '1') style = 'heading1';
        else if (val.toLowerCase().includes('heading2') || val === '2') style = 'heading2';
        else if (val.toLowerCase().includes('heading3') || val === '3') style = 'heading3';
      }

      const jc = pPr.getElementsByTagName('w:jc')[0] || pPr.getElementsByTagNameNS('*', 'jc')[0];
      if (jc) {
        const val = jc.getAttribute('w:val') || jc.getAttribute('val') || '';
        if (['center', 'right', 'both'].includes(val)) {
          alignment = val === 'both' ? 'justify' : (val as DocxParagraph['alignment']);
        }
      }

      const numPr = pPr.getElementsByTagName('w:numPr')[0] || pPr.getElementsByTagNameNS('*', 'numPr')[0];
      if (numPr) {
        style = 'bullet';
        const ilvl = numPr.getElementsByTagName('w:ilvl')[0];
        if (ilvl) {
          const level = parseInt(ilvl.getAttribute('w:val') || '0', 10);
          if (!Number.isNaN(level) && level > 0) indentLevel = Math.min(8, level);
        }
      }

      const spacing = pPr.getElementsByTagName('w:spacing')[0] || pPr.getElementsByTagNameNS('*', 'spacing')[0];
      if (spacing) {
        const line = spacing.getAttribute('w:line');
        const rule = spacing.getAttribute('w:lineRule');
        if (line && (!rule || rule === 'auto')) {
          const parsed = parseInt(line, 10);
          if (!Number.isNaN(parsed) && parsed > 0) {
            lineSpacing = Math.round((parsed / 240) * 100) / 100;
          }
        } else if (line && (rule === 'exact' || rule === 'atLeast')) {
          // Fixed line height in twentieths of a point (e.g. spacer paragraphs).
          const parsed = parseInt(line, 10);
          if (!Number.isNaN(parsed) && parsed > 0) {
            lineHeightPt = Math.round((parsed / 20) * 10) / 10;
          }
        }
        // w:before / w:after are in twentieths of a point.
        const before = spacing.getAttribute('w:before');
        if (before) {
          const v = parseInt(before, 10);
          if (!Number.isNaN(v) && v > 0) spaceBeforePt = Math.round((v / 20) * 10) / 10;
        }
        const after = spacing.getAttribute('w:after');
        if (after) {
          const v = parseInt(after, 10);
          if (!Number.isNaN(v) && v > 0) spaceAfterPt = Math.round((v / 20) * 10) / 10;
        }
      }

      const ind = pPr.getElementsByTagName('w:ind')[0] || pPr.getElementsByTagNameNS('*', 'ind')[0];
      if (ind) {
        const left = ind.getAttribute('w:left');
        if (left) {
          const parsed = parseInt(left, 10);
          if (!Number.isNaN(parsed) && parsed > 0) {
            indentTwips = parsed;
            indentLevel = Math.min(8, Math.round(parsed / 720));
          }
        }
      }
    }

    // Parse runs
    const runs: DocxRun[] = [];
    const rElems = pElem.getElementsByTagName('w:r');
    for (let j = 0; j < rElems.length; j++) {
      const r = rElems[j];
      // Skip AlternateContent fallbacks: they duplicate Choice content.
      if (this.isInsideFallback(r, pElem)) continue;
      const rPr = r.getElementsByTagName('w:rPr')[0] || r.getElementsByTagNameNS('*', 'rPr')[0];

      let isBold = false;
      let isItalic = false;
      let isUnderline = false;
      let isStrikethrough = false;
      let fontSizePt = 12;
      let colorHex = '#000000';
      let highlightHex: string | undefined;
      let fontFamily = 'Arial';

      if (rPr) {
        if (rPr.getElementsByTagName('w:b')[0] || rPr.getElementsByTagNameNS('*', 'b')[0]) isBold = true;
        if (rPr.getElementsByTagName('w:i')[0] || rPr.getElementsByTagNameNS('*', 'i')[0]) isItalic = true;
        if (rPr.getElementsByTagName('w:u')[0] || rPr.getElementsByTagNameNS('*', 'u')[0]) isUnderline = true;
        if (rPr.getElementsByTagName('w:strike')[0] || rPr.getElementsByTagNameNS('*', 'strike')[0]) isStrikethrough = true;

        const sz = rPr.getElementsByTagName('w:sz')[0] || rPr.getElementsByTagNameNS('*', 'sz')[0];
        if (sz) {
          const halfPoints = parseInt(sz.getAttribute('w:val') || sz.getAttribute('val') || '24', 10);
          fontSizePt = Math.round(halfPoints / 2);
        }

        const color = rPr.getElementsByTagName('w:color')[0] || rPr.getElementsByTagNameNS('*', 'color')[0];
        if (color) {
          const val = color.getAttribute('w:val') || color.getAttribute('val') || '';
          if (val && val !== 'auto') colorHex = `#${val}`;
        }

        const highlight = rPr.getElementsByTagName('w:highlight')[0] || rPr.getElementsByTagNameNS('*', 'highlight')[0];
        if (highlight) {
          const val = highlight.getAttribute('w:val') || highlight.getAttribute('val') || '';
          if (val && val !== 'none' && HIGHLIGHT_NAME_TO_HEX[val]) {
            highlightHex = HIGHLIGHT_NAME_TO_HEX[val];
          }
        }

        const rFonts = rPr.getElementsByTagName('w:rFonts')[0] || rPr.getElementsByTagNameNS('*', 'rFonts')[0];
        if (rFonts) {
          const ascii = rFonts.getAttribute('w:ascii') || rFonts.getAttribute('ascii') || '';
          if (ascii) fontFamily = ascii;
        }
      }

      // Text elements
      const tElems = r.getElementsByTagName('w:t');
      let text = '';
      for (let k = 0; k < tElems.length; k++) {
        text += tElems[k].textContent || '';
      }

      // Inline image (w:drawing/wp:inline) carried by this run
      const image = this.extractImageFromRun(r, imageByRid);

      runs.push({
        id: `r-${j}-${Date.now()}`,
        text,
        isBold,
        isItalic,
        isUnderline,
        isStrikethrough,
        fontSizePt,
        colorHex,
        highlightHex,
        fontFamily,
        ...(image ? { image } : {}),
      });
    }

    if (runs.length === 0) {
      runs.push(makeRun('', { fontFamily: 'Arial' }));
    }

    return {
      id: `p-${Date.now()}`,
      style,
      alignment,
      lineSpacing,
      lineHeightPt,
      spaceBeforePt,
      spaceAfterPt,
      indentLevel,
      indentTwips,
      runs,
    };
  }

  private static parseTableElement(tblElem: Element, imageByRid: Map<string, LoadedMediaResource>): DocxTable {
    const rows: DocxTable['rows'] = [];
    const trElems = tblElem.getElementsByTagName('w:tr');

    for (let r = 0; r < trElems.length; r++) {
      const tr = trElems[r];
      const cells: DocxTable['rows'][number]['cells'] = [];
      const tcElems = tr.getElementsByTagName('w:tc');

      for (let c = 0; c < tcElems.length; c++) {
        const tc = tcElems[c];
        // Parse every paragraph in the cell with the full paragraph parser so
        // run formatting, alignment and spacing survive preview and export.
        const cellParas: DocxParagraph[] = [];
        const pElems = tc.getElementsByTagName('w:p');
        for (let p = 0; p < pElems.length; p++) {
          cellParas.push(this.parseParagraphElement(pElems[p], imageByRid));
        }
        const textContent = cellParas
          .map(par => par.runs.map(run => run.text).join(''))
          .join('\n');
        cells.push({
          id: `cell-${r}-${c}`,
          text: textContent.trim(),
          isBold: r === 0,
          paragraphs: cellParas,
        });
      }

      rows.push({
        id: `row-${r}`,
        cells,
      });
    }

    // Relative column widths from the table grid.
    const gridCols = Array.from(tblElem.getElementsByTagName('w:gridCol'))
      .map(col => parseInt(col.getAttribute('w:w') || col.getAttribute('w') || '0', 10))
      .filter(w => w > 0);
    let colWidthsPct: number[] | undefined;
    if (gridCols.length >= 2) {
      const total = gridCols.reduce((a, b) => a + b, 0);
      colWidthsPct = gridCols.map(w => Math.round((w / total) * 100));
    }

    // Border visibility: hidden when the table (or every cell) declares nil borders.
    // The nil value lives on the child elements (w:top, w:left, ...), not on the
    // w:tblBorders / w:tcBorders element itself.
    const borderElems = [
      ...Array.from(tblElem.getElementsByTagName('w:tblBorders')),
      ...Array.from(tblElem.getElementsByTagName('w:tcBorders')),
    ];
    const hasNilBorder = borderElems.some(el =>
      Array.from(el.children).some(child => (child.getAttribute('w:val') || '') === 'nil')
    );
    const showBorders = !hasNilBorder;

    return {
      id: `tbl-${Date.now()}`,
      rows,
      ...(colWidthsPct ? { colWidthsPct } : {}),
      showBorders,
    };
  }

  /**
   * Serializes the modified document structure into a standard OpenXML word/document.xml,
   * updates the package, and exports the clean .docx archive.
   */
  static async exportDocx(docId: string, blocks: DocxBlock[]): Promise<Uint8Array> {
    let zip = this.zipCache.get(docId);
    const isNewPackage = !zip;
    if (!zip) {
      zip = new JSZip();
      // Base OOXML package files for documents created outside loadDocx
      // (e.g. restored recovery sessions whose bytes were never loaded).
      zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n  <Default Extension="xml" ContentType="application/xml"/>\n  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>\n</Types>`);
      zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>\n</Relationships>`);
    }

    const usesLists = blocks.some(
      b => b.type === 'paragraph' && (b.data.style === 'bullet' || b.data.style === 'numbered')
    );

    let numberingIds = { bulletNumId: 0, decimalNumId: 0 };
    if (usesLists) {
      numberingIds = await this.ensureNumberingParts(zip, isNewPackage);
    }

    // Resolve / restore inline image parts and their relationships.
    const imageRidMap = await this.ensureImageParts(zip, blocks);
    const docPrRef = { n: 1 };

    // Build standard OpenXML document.xml
    let xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="${W_NS}"\n            xmlns:r="${R_NS}"\n            xmlns:wp="${WP_NS}"\n            xmlns:a="${A_NS}"\n            xmlns:pic="${PIC_NS}">\n  <w:body>`;

    for (const block of blocks) {
      if (block.type === 'paragraph') {
        xml += this.paragraphXml(block.data, numberingIds, imageRidMap, docPrRef);
      } else if (block.type === 'table') {
        const tbl = block.data;
        xml += '\n    <w:tbl>';
        xml += '\n      <w:tblPr>';
        if (tbl.colWidthsPct && tbl.colWidthsPct.length > 0) {
          xml += '\n      <w:tblW w:w="0" w:type="auto"/>';
        }
        xml += tbl.showBorders === false
          ? '\n      <w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>'
          : '\n      <w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/></w:tblBorders>';
        xml += '\n      </w:tblPr>';
        if (tbl.colWidthsPct && tbl.colWidthsPct.length > 0) {
          xml += '\n      <w:tblGrid>';
          for (const pct of tbl.colWidthsPct) {
            xml += `<w:gridCol w:w="${Math.round((pct / 100) * 10200)}"/>`;
          }
          xml += '</w:tblGrid>';
        }
        for (let rowIdx = 0; rowIdx < tbl.rows.length; rowIdx++) {
          const row = tbl.rows[rowIdx];
          xml += '\n      <w:tr>';
          for (let cellIdx = 0; cellIdx < row.cells.length; cellIdx++) {
            const cell = row.cells[cellIdx];
            xml += '\n        <w:tc>';
            if (tbl.colWidthsPct && tbl.colWidthsPct[cellIdx] !== undefined) {
              xml += `\n          <w:tcPr><w:tcW w:w="${Math.round((tbl.colWidthsPct[cellIdx] / 100) * 10200)}" w:type="dxa"/></w:tcPr>`;
            }
            if (cell.paragraphs && cell.paragraphs.length > 0) {
              for (const cellPara of cell.paragraphs) {
                xml += this.paragraphXml(cellPara, numberingIds, imageRidMap, docPrRef);
              }
            } else {
              xml += '\n          <w:p>';
              xml += '\n            <w:r>';
              if (cell.isBold) xml += '<w:rPr><w:b/></w:rPr>';
              xml += `\n              <w:t xml:space="preserve">${this.escapeXml(cell.text)}</w:t>`;
              xml += '\n            </w:r>';
              xml += '\n          </w:p>';
            }
            xml += '\n        </w:tc>';
          }
          xml += '\n      </w:tr>';
        }
        xml += '\n    </w:tbl>';
      } else if (block.type === 'pageBreak') {
        xml += '\n    <w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      }
    }

    // Restore the original section properties when re-exporting a loaded file.
    const sectPr = this.sectPrCache.get(docId);
    if (sectPr) {
      xml += `\n  ${sectPr}`;
    }

    xml += '\n  </w:body>\n</w:document>';

    zip.file('word/document.xml', xml);
    return await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  /**
   * Serializes one paragraph (with runs, spacing, alignment and inline images)
   * into OpenXML. Shared by top-level paragraphs and table cell paragraphs.
   */
  private static paragraphXml(
    p: DocxParagraph,
    numberingIds: { bulletNumId: number; decimalNumId: number },
    imageRidMap: Map<string, string>,
    docPrRef: { n: number },
  ): string {
    let xml = '\n    <w:p>';
    xml += '\n      <w:pPr>';
    if (p.style === 'heading1') xml += '<w:pStyle w:val="Heading1"/>';
    else if (p.style === 'heading2') xml += '<w:pStyle w:val="Heading2"/>';
    else if (p.style === 'heading3') xml += '<w:pStyle w:val="Heading3"/>';

    if (p.style === 'bullet' && numberingIds.bulletNumId) {
      xml += `<w:numPr><w:ilvl w:val="${p.indentLevel ?? 0}"/><w:numId w:val="${numberingIds.bulletNumId}"/></w:numPr>`;
    } else if (p.style === 'numbered' && numberingIds.decimalNumId) {
      xml += `<w:numPr><w:ilvl w:val="${p.indentLevel ?? 0}"/><w:numId w:val="${numberingIds.decimalNumId}"/></w:numPr>`;
    }

    const spacingAttrs: string[] = [];
    if (p.lineSpacing && p.lineSpacing > 0) {
      spacingAttrs.push(`w:line="${Math.round(p.lineSpacing * 240)}" w:lineRule="auto"`);
    } else if (p.lineHeightPt && p.lineHeightPt > 0) {
      spacingAttrs.push(`w:line="${Math.round(p.lineHeightPt * 20)}" w:lineRule="exact"`);
    }
    if (p.spaceBeforePt && p.spaceBeforePt > 0) {
      spacingAttrs.push(`w:before="${Math.round(p.spaceBeforePt * 20)}"`);
    }
    if (p.spaceAfterPt && p.spaceAfterPt > 0) {
      spacingAttrs.push(`w:after="${Math.round(p.spaceAfterPt * 20)}"`);
    }
    if (spacingAttrs.length > 0) {
      xml += `<w:spacing ${spacingAttrs.join(' ')}/>`;
    }
    if (p.indentTwips && p.indentTwips > 0) {
      xml += `<w:ind w:left="${Math.round(p.indentTwips)}"/>`;
    } else if (p.indentLevel && p.indentLevel > 0) {
      xml += `<w:ind w:left="${p.indentLevel * 720}"/>`;
    }

    if (p.alignment !== 'left') {
      const jcVal = p.alignment === 'justify' ? 'both' : p.alignment;
      xml += `<w:jc w:val="${jcVal}"/>`;
    }
    xml += '</w:pPr>';

    for (const run of p.runs) {
      // Inline image run: emit the drawing with the resolved relationship id.
      if (run.image) {
        const embedRId = imageRidMap.get(run.image.mediaPath);
        if (embedRId) {
          const drawingXml = run.image.floating
            ? buildAnchoredImageXml(run.image, embedRId, docPrRef.n)
            : buildInlineImageXml(run.image, embedRId, docPrRef.n);
          xml += `\n      <w:r><w:drawing>${drawingXml}</w:drawing></w:r>`;
          docPrRef.n += 1;
        }
      }

      xml += '\n      <w:r>';
      xml += '\n        <w:rPr>';
      if (run.fontFamily) xml += `<w:rFonts w:ascii="${this.escapeXml(run.fontFamily)}"/>`;
      if (run.isBold) xml += '<w:b/>';
      if (run.isItalic) xml += '<w:i/>';
      if (run.isStrikethrough) xml += '<w:strike/>';
      if (run.colorHex && run.colorHex !== '#000000') {
        xml += `<w:color w:val="${run.colorHex.replace('#', '')}"/>`;
      }
      if (run.fontSizePt) xml += `<w:sz w:val="${run.fontSizePt * 2}"/>`;
      if (run.highlightHex) {
        const highlightName = highlightNameForHex(run.highlightHex);
        if (highlightName) {
          xml += `<w:highlight w:val="${highlightName}"/>`;
        } else {
          const fill = run.highlightHex.replace('#', '').toUpperCase();
          xml += `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`;
        }
      }
      if (run.isUnderline) xml += '<w:u w:val="single"/>';
      xml += '</w:rPr>';
      xml += `\n        <w:t xml:space="preserve">${this.escapeXml(run.text)}</w:t>`;
      xml += '\n      </w:r>';
    }
    xml += '\n    </w:p>';
    return xml;
  }

  /**
   * Guarantees every image referenced by the blocks exists as a media part
   * with a relationship in word/_rels/document.xml.rels. Existing media parts
   * and original rIds are reused; missing parts are restored from the stored
   * dataUrl. Returns mediaPath -> rId.
   */
  private static async ensureImageParts(zip: JSZip, blocks: DocxBlock[]): Promise<Map<string, string>> {
    const images = new Map<string, DocxRunImage>();
    const collectRuns = (paragraphs: { runs: DocxRun[] }[]) => {
      for (const p of paragraphs) {
        for (const run of p.runs) {
          if (run.image && run.image.mediaPath && !images.has(run.image.mediaPath)) {
            images.set(run.image.mediaPath, run.image);
          }
        }
      }
    };
    for (const block of blocks) {
      if (block.type === 'paragraph') {
        collectRuns([block.data]);
      } else if (block.type === 'table') {
        // Table cells carry full paragraphs too (e.g. the signature image in
        // the Unpaid Letter block) — their images must be embedded as well.
        for (const row of block.data.rows) {
          for (const cell of row.cells) {
            if (cell.paragraphs) collectRuns(cell.paragraphs);
          }
        }
      }
    }

    const ridByPath = new Map<string, string>();
    if (images.size === 0) return ridByPath;

    // --- relationships ---
    const relsPath = 'word/_rels/document.xml.rels';
    const relsFile = zip.file(relsPath);
    let relsXml = relsFile
      ? await relsFile.async('text')
      : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
    const rels = parseDocumentRels(relsXml);
    let relsDirty = !relsFile;

    for (const [mediaPath, image] of images) {
      const existing = rels.find(r => !r.external && normalizeMediaTarget(r.target) === mediaPath);
      if (existing) {
        ridByPath.set(mediaPath, existing.id);
        continue;
      }
      const rId = nextRelationshipId(rels);
      const relTarget = mediaPath.startsWith('word/') ? mediaPath.slice('word/'.length) : mediaPath;
      rels.push({ id: rId, target: relTarget, external: false });
      const relFragment = `<Relationship Id="${rId}" Type="${R_NS}/image" Target="${this.escapeXml(relTarget)}"/>`;
      relsXml = relsXml.includes('</Relationships>')
        ? relsXml.replace('</Relationships>', `${relFragment}</Relationships>`)
        : relsXml + relFragment + '</Relationships>';
      relsDirty = true;
      ridByPath.set(mediaPath, rId);
    }
    if (relsDirty) zip.file(relsPath, relsXml);

    // --- media parts: restore only when missing (never duplicate) ---
    for (const [mediaPath, image] of images) {
      if (zip.file(mediaPath)) continue;
      const b64 = base64FromDataUrl(image.dataUrl);
      if (b64) zip.file(mediaPath, b64, { base64: true });
    }

    // --- content type defaults ---
    const exts = new Set<string>();
    for (const mediaPath of images.keys()) {
      const m = mediaPath.toLowerCase().match(/\.([a-z0-9]+)$/);
      if (m && MIME_BY_EXTENSION[m[1]]) exts.add(m[1]);
    }
    if (exts.size > 0) await this.ensureContentTypesForImages(zip, exts);

    return ridByPath;
  }

  private static async ensureContentTypesForImages(zip: JSZip, exts: Set<string>): Promise<void> {
    const ctPath = '[Content_Types].xml';
    const ctFile = zip.file(ctPath);
    if (!ctFile) {
      const defaults = Array.from(exts)
        .map(ext => `<Default Extension="${ext}" ContentType="${MIME_BY_EXTENSION[ext]}"/>`)
        .join('');
      zip.file(ctPath, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>${defaults}</Types>`);
      return;
    }
    const text = await ctFile.async('text');
    let updated = text;
    for (const ext of exts) {
      const present = new RegExp(`Extension="${ext}"[\\s/>]`).test(updated);
      if (!present) {
        const entry = `<Default Extension="${ext}" ContentType="${MIME_BY_EXTENSION[ext]}"/>`;
        updated = updated.includes('</Types>')
          ? updated.replace('</Types>', `${entry}</Types>`)
          : updated + entry + '</Types>';
      }
    }
    if (updated !== text) zip.file(ctPath, updated);
  }

  /**
   * Guarantees the package contains a numbering definition usable for bullet
   * and numbered list paragraphs. Returns the numIds to reference.
   */
  private static async ensureNumberingParts(
    zip: JSZip,
    isNewPackage: boolean
  ): Promise<{ bulletNumId: number; decimalNumId: number }> {
    const BULLET_FRAGMENT = (abstractId: number) =>
      `<w:abstractNum w:abstractNumId="${abstractId}"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="&#8226;"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>`;
    const DECIMAL_FRAGMENT = (abstractId: number) =>
      `<w:abstractNum w:abstractNumId="${abstractId}"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>`;
    const NUM_FRAGMENT = (numId: number, abstractId: number) =>
      `<w:num w:numId="${numId}"><w:abstractNumId w:val="${abstractId}"/></w:num>`;

    const parser = new DOMParser();
    let bulletNumId = 0;
    let decimalNumId = 0;
    let nextAbstractId = 0;
    let nextNumId = 1;

    const numberingFile = zip.file('word/numbering.xml');
    if (!numberingFile) {
      zip.file(
        'word/numbering.xml',
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering xmlns:w="${W_NS}">${BULLET_FRAGMENT(0)}${DECIMAL_FRAGMENT(1)}${NUM_FRAGMENT(1, 0)}${NUM_FRAGMENT(2, 1)}</w:numbering>`
      );
      bulletNumId = 1;
      decimalNumId = 2;
    } else {
      const text = await numberingFile.async('text');
      const doc = parser.parseFromString(text, 'application/xml');

      // Map abstractNumId -> numFmt of its level 0
      const abstractFormats = new Map<string, string>();
      let maxAbstract = -1;
      for (const abs of Array.from(doc.getElementsByTagName('w:abstractNum'))) {
        const id = abs.getAttribute('w:abstractNumId') || '';
        const absId = parseInt(id, 10);
        if (!Number.isNaN(absId)) maxAbstract = Math.max(maxAbstract, absId);
        const lvl0 = abs.getElementsByTagName('w:lvl')[0];
        if (lvl0) {
          const fmt = lvl0.getElementsByTagName('w:numFmt')[0];
          if (fmt) abstractFormats.set(id, fmt.getAttribute('w:val') || '');
        }
      }

      const numToAbstract = new Map<string, string>();
      let maxNum = 0;
      for (const num of Array.from(doc.getElementsByTagName('w:num'))) {
        const numId = num.getAttribute('w:numId') || '';
        const parsed = parseInt(numId, 10);
        if (!Number.isNaN(parsed)) maxNum = Math.max(maxNum, parsed);
        const absRef = num.getElementsByTagName('w:abstractNumId')[0];
        if (absRef) numToAbstract.set(numId, absRef.getAttribute('w:val') || '');
      }

      for (const [numId, absId] of numToAbstract.entries()) {
        const fmt = abstractFormats.get(absId);
        if (fmt === 'bullet' && !bulletNumId) bulletNumId = parseInt(numId, 10);
        if (fmt === 'decimal' && !decimalNumId) decimalNumId = parseInt(numId, 10);
      }

      if (!bulletNumId || !decimalNumId) {
        let abstractInsert = '';
        let numInsert = '';
        let abstractId = Math.max(maxAbstract + 1, 0);
        let numId = Math.max(maxNum + 1, 1);
        if (!bulletNumId) {
          abstractInsert += BULLET_FRAGMENT(abstractId);
          numInsert += NUM_FRAGMENT(numId, abstractId);
          bulletNumId = numId;
          abstractId += 1;
          numId += 1;
        }
        if (!decimalNumId) {
          abstractInsert += DECIMAL_FRAGMENT(abstractId);
          numInsert += NUM_FRAGMENT(numId, abstractId);
          decimalNumId = numId;
        }
        // abstractNum elements must precede all num elements in the schema.
        const firstNumIdx = text.indexOf('<w:num ');
        const insertAt = firstNumIdx === -1 ? text.lastIndexOf('</w:numbering>') : firstNumIdx;
        const updated =
          text.slice(0, insertAt) + abstractInsert + text.slice(insertAt).replace('</w:numbering>', `${numInsert}</w:numbering>`);
        zip.file('word/numbering.xml', updated);
      }
    }

    // Ensure the content types and relationships reference the numbering part.
    const NUMBERING_CONTENT_TYPE =
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>';
    const NUMBERING_REL =
      '<Relationship Id="rIdNumbering1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>';

    const ctFile = zip.file('[Content_Types].xml');
    if (!ctFile) {
      zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>${NUMBERING_CONTENT_TYPE}</Types>`);
    } else {
      const ctText = await ctFile.async('text');
      if (!ctText.includes('/word/numbering.xml')) {
        zip.file('[Content_Types].xml', ctText.replace('</Types>', `${NUMBERING_CONTENT_TYPE}</Types>`));
      }
    }

    const relsFile = zip.file('word/_rels/document.xml.rels');
    if (!relsFile) {
      zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>${NUMBERING_REL}</Relationships>`);
    } else {
      const relsText = await relsFile.async('text');
      if (!relsText.includes('numbering.xml')) {
        zip.file('word/_rels/document.xml.rels', relsText.replace('</Relationships>', `${NUMBERING_REL}</Relationships>`));
      }
    }

    void isNewPackage;
    return { bulletNumId, decimalNumId };
  }

  private static escapeXml(unsafe: string): string {
    return unsafe.replace(/[<>&'"]/g, c => {
      switch (c) {
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '&': return '&amp;';
        case '\'': return '&apos;';
        case '"': return '&quot;';
        default: return c;
      }
    });
  }
}
