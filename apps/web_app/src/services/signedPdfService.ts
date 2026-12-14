/**
 * Builds the signed copy of a document as a PDF (client-side, pdf-lib) right
 * after the candidate signs it on the public sign page. When the full document
 * blocks are provided, the PDF is the complete signed letter — HR's filled
 * values, the candidate's details and the signature image all merged in, laid
 * out like the real page. Falls back to a compact summary sheet when blocks
 * are unavailable. No server, no paid API — pdf-lib runs entirely in the browser.
 */

import { PDFDocument, PDFFont, PDFImage, StandardFonts, rgb, type PDFPage } from 'pdf-lib';
import { DocxBlock, DocxParagraph, DocxRun, DocxTableRow } from '../types/docx';
import { replaceTextEverywhere } from './docxService';

export interface CandidateSigningInfo {
  name: string;
  address: string;
  contact: string;
}

export interface SignedPdfDetails {
  clientName: string;
  clientCompany: string | null;
  docLabel: string;
  signedAtIso: string;
  signatureDataUrl: string;
  /** Editable-field values filled by HR (shown as a document summary). */
  fields?: Record<string, string>;
  /** Full document (HR values already merged). When present, the PDF is the whole signed letter. */
  blocks?: DocxBlock[] | null;
  /** Document header (company logo etc.), rendered above the body. */
  headerBlocks?: DocxBlock[];
  /** Details the candidate typed on the sign portal, merged into the letter. */
  candidate?: CandidateSigningInfo | null;
}

const ORANGE = rgb(0.918, 0.345, 0.047); // #ea580c brand orange
const DARK = rgb(0.12, 0.16, 0.22);
const GREY = rgb(0.45, 0.5, 0.56);
const A4: [number, number] = [595.28, 841.89];
const MARGIN = 64;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] ?? '';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToDataUrl(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return `data:application/pdf;base64,${btoa(binary)}`;
}

function safeText(s: string): string {
  // StandardFonts are WinAnsi — drop anything outside it instead of crashing.
  return s.replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

/** "10 December 2026" — the long date used for the employee acceptance date. */
export function longSigningDate(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return safeText(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/**
 * Merges the candidate's portal details into the document: the employee legal
 * name and acceptance date replace their placeholders, and any address /
 * contact tokens are filled too. [SIGNATURE DATE] is NOT touched — it stays an
 * HR-editable field and is already merged by the caller.
 */
export function mergeCandidateIntoBlocks(blocks: DocxBlock[], candidate: CandidateSigningInfo, signedAtIso: string): DocxBlock[] {
  const pairs: [string, string][] = [
    ['[EMPLOYEE FULL LEGAL NAME]', candidate.name],
    ['[EMPLOYEE ACCEPTANCE DATE]', longSigningDate(signedAtIso)],
    ['[EMPLOYEE FULL ADDRESS]', candidate.address],
    ['[EMPLOYEE ADDRESS]', candidate.address],
    ['[EMPLOYEE CONTACT NUMBER]', candidate.contact],
    ['[EMPLOYEE PHONE NUMBER]', candidate.contact],
    ['[CANDIDATE FULL NAME]', candidate.name],
    ['[CANDIDATE ADDRESS]', candidate.address],
    ['[CANDIDATE CONTACT NUMBER]', candidate.contact],
    ['[CANDIDATE PHONE NUMBER]', candidate.contact],
  ];
  let next = blocks;
  for (const [token, value] of pairs) {
    if (!value.trim()) continue;
    next = replaceTextEverywhere(next, token, value);
  }
  return next;
}

/* ------------------------------------------------------------------ */
/* Full-document renderer (DocxBlock[] -> pdf-lib pages)               */
/* ------------------------------------------------------------------ */

interface FontKit {
  normal: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
  serifNormal: PDFFont;
  serifBold: PDFFont;
  serifItalic: PDFFont;
  serifBoldItalic: PDFFont;
}

const SERIF_FAMILIES = ['times', 'georgia', 'garamond', 'cambria', 'serif'];

function pickFont(kit: FontKit, run: { isBold: boolean; isItalic: boolean; fontFamily?: string }, forceBold = false): PDFFont {
  const family = (run.fontFamily || '').toLowerCase();
  const serif = SERIF_FAMILIES.some(f => family.includes(f));
  const bold = run.isBold || forceBold;
  if (serif) {
    if (bold && run.isItalic) return kit.serifBoldItalic;
    if (bold) return kit.serifBold;
    if (run.isItalic) return kit.serifItalic;
    return kit.serifNormal;
  }
  if (bold && run.isItalic) return kit.boldItalic;
  if (bold) return kit.bold;
  if (run.isItalic) return kit.italic;
  return kit.normal;
}

interface WordToken {
  text: string;
  run: DocxRun;
  width: number;
  /** Inline image instead of text. */
  image?: { pdf: PDFImage; widthPt: number; heightPt: number };
}

interface Line {
  tokens: WordToken[];
  width: number;
  fontSize: number;
}

/** Splits a styled run list into laid-out lines that fit within maxWidth. */
function layoutRuns(
  runs: DocxRun[],
  kit: FontKit,
  maxWidth: number,
  images: Map<string, PDFImage>,
  forceBold = false,
): Line[] {
  const lines: Line[] = [];
  let line: WordToken[] = [];
  let lineWidth = 0;
  let lineFontSize = 0;

  const pushLine = () => {
    lines.push({ tokens: line, width: lineWidth, fontSize: lineFontSize || 11 });
    line = [];
    lineWidth = 0;
    lineFontSize = 0;
  };

  for (const run of runs) {
    if (run.image && !run.image.floating) {
      const pdfImg = images.get(run.image.mediaPath);
      if (pdfImg) {
        const w = Math.min(run.image.widthPt || 80, maxWidth);
        const h = w * (run.image.heightPt / Math.max(1, run.image.widthPt));
        if (lineWidth + w > maxWidth && line.length > 0) pushLine();
        line.push({ text: '', run, width: w, image: { pdf: pdfImg, widthPt: w, heightPt: h } });
        lineWidth += w;
        lineFontSize = Math.max(lineFontSize, h);
        continue;
      }
    }
    if (!run.text) continue;
    const size = run.fontSizePt && run.fontSizePt > 0 ? run.fontSizePt : 11;
    const font = pickFont(kit, run, forceBold);
    // Split into words, keeping one space between them. Long words are hard-cut.
    const pieces = safeText(run.text).split(/(\s+)/).filter(p => p.length > 0);
    for (const piece of pieces) {
      const isSpace = /^\s+$/.test(piece);
      let text = piece;
      let width = font.widthOfTextAtSize(text, size);
      if (!isSpace && width > maxWidth) {
        // Hard-cut a single very long word.
        const out: string[] = [];
        let cur = '';
        for (const ch of text) {
          if (font.widthOfTextAtSize(cur + ch, size) > maxWidth && cur) {
            out.push(cur);
            cur = ch;
          } else {
            cur += ch;
          }
        }
        if (cur) out.push(cur);
        for (const part of out) {
          const w = font.widthOfTextAtSize(part, size);
          if (lineWidth + w > maxWidth && line.length > 0) pushLine();
          line.push({ text: part, run, width: w });
          lineWidth += w;
          lineFontSize = Math.max(lineFontSize, size);
        }
        continue;
      }
      if (lineWidth + width > maxWidth && line.length > 0) {
        // Drop trailing space at the line end.
        if (isSpace) continue;
        pushLine();
      }
      if (isSpace && line.length === 0) continue;
      line.push({ text, run, width });
      lineWidth += width;
      lineFontSize = Math.max(lineFontSize, size);
    }
  }
  if (line.length > 0) pushLine();
  return lines;
}

/** Draws one laid-out line at baseline y; returns the line height used. */
function drawLine(
  page: PDFPage,
  line: Line,
  x: number,
  y: number,
  maxWidth: number,
  alignment: DocxParagraph['alignment'],
  kit: FontKit,
  forceBold: boolean,
): number {
  const size = Math.max(line.fontSize, 1);
  let startX = x;
  if (alignment === 'center') startX = x + (maxWidth - line.width) / 2;
  else if (alignment === 'right') startX = x + (maxWidth - line.width);

  let cx = startX;
  let lineAscent = 0;
  for (const t of line.tokens) {
    if (t.image) {
      const imgH = t.image.heightPt;
      page.drawImage(t.image.pdf, { x: cx, y: y - imgH + size * 0.2, width: t.image.widthPt, height: imgH });
      cx += t.image.widthPt + 2;
      continue;
    }
    const font = pickFont(kit, t.run, forceBold);
    const fs = t.run.fontSizePt && t.run.fontSizePt > 0 ? t.run.fontSizePt : 11;
    if (t.run.highlightHex) {
      const hex = t.run.highlightHex.replace('#', '');
      const r = parseInt(hex.slice(0, 2), 16) / 255;
      const g = parseInt(hex.slice(2, 4), 16) / 255;
      const b = parseInt(hex.slice(4, 6), 16) / 255;
      page.drawRectangle({ x: cx, y: y - fs * 0.25, width: t.width, height: fs * 1.1, color: rgb(r, g, b) });
    }
    page.drawText(t.text, { x: cx, y, size: fs, font, color: DARK });
    if (t.run.isUnderline || t.run.isStrikethrough) {
      const ruleY = t.run.isUnderline ? y - fs * 0.18 : y + fs * 0.22;
      page.drawLine({ start: { x: cx, y: ruleY }, end: { x: cx + t.width, y: ruleY }, thickness: 0.7, color: DARK });
    }
    cx += t.width;
    lineAscent = Math.max(lineAscent, fs);
  }
  return Math.max(lineAscent, size) * 1.25;
}

/** Paragraph height without drawing (used to detect if it fits on the page). */
function lineHeightOf(line: Line): number {
  return Math.max(line.fontSize, 1) * 1.25;
}

async function renderBlocksToPdf(
  pdf: PDFDocument,
  kit: FontKit,
  bodyBlocks: DocxBlock[],
  headerBlocks: DocxBlock[],
  signatureDataUrl: string | null,
): Promise<void> {
  // Collect all inline images once (logos, HR signature, candidate signature
  // injected into table cells, etc.).
  const images = new Map<string, PDFImage>();
  for (const blocks of [headerBlocks, bodyBlocks]) {
    for (const b of blocks) {
      const runLists: DocxRun[][] = [];
      if (b.type === 'paragraph') {
        runLists.push(b.data.runs);
      } else if (b.type === 'table') {
        for (const row of b.data.rows) {
          for (const cell of row.cells) {
            for (const p of cell.paragraphs ?? []) runLists.push(p.runs);
          }
        }
      }
      for (const runs of runLists) {
        for (const r of runs) {
          if (r.image && !r.image.floating && !images.has(r.image.mediaPath)) {
            try {
              const bytes = dataUrlToBytes(r.image.dataUrl);
              const img = r.image.mimeType.includes('jpeg') ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes);
              images.set(r.image.mediaPath, img);
            } catch {
              // Skip images that cannot be embedded.
            }
          }
        }
      }
    }
  }

  let sigImage: PDFImage | null = null;
  if (signatureDataUrl) {
    try {
      const bytes = dataUrlToBytes(signatureDataUrl);
      sigImage = signatureDataUrl.includes('image/jpeg') ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes);
    } catch {
      sigImage = null;
    }
  }

  const contentWidth = A4[0] - MARGIN * 2;
  let page = pdf.addPage(A4);
  let y = A4[1] - MARGIN;

  const ensureSpace = (needed: number) => {
    if (y - needed < MARGIN) {
      page = pdf.addPage(A4);
      y = A4[1] - MARGIN;
    }
  };

  const renderParagraph = (p: DocxParagraph, marker: string | null, xOffset = 0, widthOverride?: number) => {
    const isHeading = p.style.startsWith('heading');
    const headingScale: Record<string, number> = { heading1: 2, heading2: 1.5, heading3: 1.25 };
    const indent = p.indentTwips ? p.indentTwips / 20 : (p.indentLevel ?? 0) * 24;
    const paraWidth = widthOverride ?? contentWidth;
    const maxWidth = paraWidth - indent - (marker ? 16 : 0);
    const lines = layoutRuns(p.runs, kit, maxWidth, images, isHeading);
    const lineSpacing = p.lineSpacing && p.lineSpacing > 0 ? p.lineSpacing : 1.15;
    const before = p.spaceBeforePt ?? 0;
    const after = p.spaceAfterPt ?? 0;

    // The "Employee Signature: ___" paragraph gets the candidate's signature
    // drawn ON the line (overlapping the underscores), not below it.
    const paraText = p.runs.map(r => r.text).join('');
    const isSigParagraph = !!sigImage && /(?:employee|candidate)\s*signature/i.test(paraText);
    // The signature rises ABOVE the line, so push the line down by the amount
    // the image rises past the normal line box — keeps it clear of the
    // paragraph above, like the live preview.
    let sigExtraBefore = 0;
    if (isSigParagraph) {
      const w0 = Math.max(100, Math.min(135, sigImage!.width * 0.55));
      const h0 = Math.min(50, (sigImage!.height / Math.max(1, sigImage!.width)) * w0);
      sigExtraBefore = Math.max(0, h0 - 12) + 6;
    }

    // Whitespace-only spacer paragraphs occupy one line box in Word.
    const emptyLineH = p.lineHeightPt && p.lineHeightPt > 0 ? p.lineHeightPt : 11 * 1.25 * lineSpacing;
    const totalHeight =
      (lines.length > 0 ? lines.length * 14 * lineSpacing : emptyLineH) + before + after + sigExtraBefore;
    ensureSpace(Math.min(totalHeight, 160));

    y -= before + sigExtraBefore;
    const markerWidth = marker ? 16 : 0;
    let sigDrawn = false;
    if (lines.length === 0) y -= emptyLineH;
    for (const line of lines) {
      const lh = lineHeightOf(line) * lineSpacing;
      ensureSpace(lh);
      const baseX = MARGIN + xOffset + indent + (marker ? markerWidth : 0);
      if (marker) {
        const mkFont = isHeading ? kit.bold : kit.normal;
        page.drawText(marker, { x: MARGIN + xOffset + indent, y, size: 11, font: mkFont, color: DARK });
      }
      drawLine(page, line, baseX, y, maxWidth, p.alignment, kit, isHeading);
      // Draw the signature once, on the line that actually contains the
      // underscores, positioned like the live preview: bottom of the image
      // just under the baseline so the ink sits ON the line.
      const sigTokenIdx = isSigParagraph && !sigDrawn
        ? line.tokens.findIndex(t => (t.text || '').includes('___'))
        : -1;
      if (sigTokenIdx >= 0) {
        sigDrawn = true;
        let beforeWidth = 0;
        for (let i = 0; i < sigTokenIdx; i++) beforeWidth += line.tokens[i].width;
        const tok = line.tokens[sigTokenIdx];
        const tokFont = pickFont(kit, tok.run, isHeading);
        const tokSize = tok.run.fontSizePt && tok.run.fontSizePt > 0 ? tok.run.fontSizePt : 11;
        const tokOffset = tok.text.indexOf('___');
        if (tokOffset > 0) beforeWidth += tokFont.widthOfTextAtSize(tok.text.slice(0, tokOffset), tokSize);
        const imgW = Math.max(100, Math.min(135, sigImage!.width * 0.55));
        const imgH = Math.min(50, (sigImage!.height / Math.max(1, sigImage!.width)) * imgW);
        page.drawImage(sigImage!, { x: baseX + beforeWidth + 6, y: y - 4, width: imgW, height: imgH });
      }
      y -= lh;
    }
    y -= after;
  };

  const renderTable = (rows: DocxTableRow[], colWidthsPct?: number[], showBorders?: boolean) => {
    if (rows.length === 0) return;
    const colCount = Math.max(...rows.map(r => r.cells.length), 1);
    // Column widths: percentages from the parsed table, else equal split.
    const widths: number[] = [];
    if (colWidthsPct && colWidthsPct.length === colCount) {
      const total = colWidthsPct.reduce((s, v) => s + v, 0) || 100;
      for (const pct of colWidthsPct) widths.push((pct / total) * contentWidth);
    } else {
      for (let i = 0; i < colCount; i++) widths.push(contentWidth / colCount);
    }

    for (const row of rows) {
      // Lay out every cell's paragraphs and measure the tallest cell.
      const cellLayouts = row.cells.map((cell, c) => {
        const cellWidth = (widths[c] ?? contentWidth / colCount) - 10;
        const paras = cell.paragraphs ?? [];
        const laid = paras.map(p => layoutRuns(p.runs, kit, cellWidth, images));
        // Height mirrors renderParagraph: spacing + per-line heights.
        let height = paras.length > 0 ? 0 : 22;
        for (let i = 0; i < paras.length; i++) {
          const p = paras[i];
          const lineSpacing = p.lineSpacing && p.lineSpacing > 0 ? p.lineSpacing : 1.15;
          height += (p.spaceBeforePt ?? 0) + (p.spaceAfterPt ?? 0);
          if (laid[i].length === 0) {
            // Whitespace-only spacer paragraph: one line box in Word.
            height += p.lineHeightPt && p.lineHeightPt > 0 ? p.lineHeightPt : 11 * 1.25 * lineSpacing;
          } else {
            for (const line of laid[i]) height += lineHeightOf(line) * lineSpacing;
          }
        }
        return { laid, height };
      });
      const rowHeight = Math.max(...cellLayouts.map(l => l.height), 24) + 8;
      ensureSpace(Math.min(rowHeight, 400));
      const rowTopY = y;
      for (let c = 0; c < row.cells.length && c < colCount; c++) {
        const cx = MARGIN + widths.slice(0, c).reduce((s, v) => s + v, 0);
        if (showBorders) {
          page.drawRectangle({ x: cx, y: rowTopY - rowHeight + 4, width: widths[c], height: rowHeight, borderColor: rgb(0.78, 0.8, 0.83), borderWidth: 0.8 });
        }
        const layout = cellLayouts[c];
        if (!layout || layout.laid.length === 0) continue;
        // Top-align: start at the row top and walk down paragraph by paragraph.
        let cy = rowTopY + 4;
        for (let pi = 0; pi < layout.laid.length; pi++) {
          const p = row.cells[c].paragraphs![pi];
          const lineSpacing = p.lineSpacing && p.lineSpacing > 0 ? p.lineSpacing : 1.15;
          cy -= (p.spaceBeforePt ?? 0);
          if (layout.laid[pi].length === 0) {
            cy -= p.lineHeightPt && p.lineHeightPt > 0 ? p.lineHeightPt : 11 * 1.25 * lineSpacing;
          }
          for (const line of layout.laid[pi]) {
            const lh = lineHeightOf(line) * lineSpacing;
            drawLine(page, line, cx + 5, cy, widths[c] - 10, p.alignment, kit, false);
            cy -= lh;
          }
          cy -= (p.spaceAfterPt ?? 0);
        }
      }
      y -= rowHeight;
    }
  };

  const allBlocks = [...headerBlocks, ...bodyBlocks];
  let numberedCounter = 0;
  for (const block of allBlocks) {
    if (block.type === 'pageBreak') {
      page = pdf.addPage(A4);
      y = A4[1] - MARGIN;
      numberedCounter = 0;
      continue;
    }
    if (block.type === 'table') {
      numberedCounter = 0;
      renderTable(block.data.rows, block.data.colWidthsPct, block.data.showBorders);
      y -= 6;
      continue;
    }
    // Paragraph
    const p = block.data;
    const marker =
      p.style === 'numbered' ? `${(numberedCounter += 1)}.` : ((numberedCounter = 0), p.style === 'bullet' ? '\u2022' : null);
    renderParagraph(p, marker);
  }
}

/** Renders the full signed letter PDF (or the summary fallback) as a data URL. */
export async function buildSignedPdfDataUrl(details: SignedPdfDetails): Promise<string> {
  const pdf = await PDFDocument.create();
  const kit: FontKit = {
    normal: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await pdf.embedFont(StandardFonts.HelveticaBoldOblique),
    serifNormal: await pdf.embedFont(StandardFonts.TimesRoman),
    serifBold: await pdf.embedFont(StandardFonts.TimesRomanBold),
    serifItalic: await pdf.embedFont(StandardFonts.TimesRomanItalic),
    serifBoldItalic: await pdf.embedFont(StandardFonts.TimesRomanBoldItalic),
  };

  if (details.blocks && details.blocks.length > 0) {
    try {
      const merged = details.candidate
        ? mergeCandidateIntoBlocks(details.blocks, details.candidate, details.signedAtIso)
        : details.blocks;
      await renderBlocksToPdf(pdf, kit, merged, details.headerBlocks ?? [], details.signatureDataUrl);
      const bytes = await pdf.save();
      return bytesToDataUrl(bytes);
    } catch {
      // Full render failed — fall through to the summary sheet so the signing
      // confirmation is never blocked.
    }
  }
  return buildSummaryPdf(pdf, kit, details);
}

/* ------------------------------------------------------------------ */
/* Summary fallback (previous behaviour, kept for safety)              */
/* ------------------------------------------------------------------ */

async function buildSummaryPdf(pdf: PDFDocument, kit: FontKit, details: SignedPdfDetails): Promise<string> {
  const font = kit.normal;
  const bold = kit.bold;

  const page = pdf.addPage(A4); // A4
  const { width } = page.getSize();

  // Brand header band
  page.drawRectangle({ x: 0, y: 762, width, height: 80, color: ORANGE });
  page.drawText('Seamless Global DocSign', { x: 48, y: 812, size: 10, font: bold, color: rgb(1, 0.93, 0.86) });
  page.drawText('Signed document copy', { x: 48, y: 782, size: 20, font: bold, color: rgb(1, 1, 1) });

  let y = 716;
  const metaRow = (label: string, value: string) => {
    page.drawText(safeText(label), { x: 48, y, size: 11, font: bold, color: GREY });
    page.drawText(safeText(value || '-'), { x: 190, y, size: 11, font, color: DARK });
    y -= 22;
  };

  metaRow('Document', details.docLabel);
  metaRow('Signed by', details.clientName);
  metaRow('Company', details.clientCompany || '-');
  if (details.candidate) {
    if (details.candidate.address.trim()) metaRow('Address', details.candidate.address);
    if (details.candidate.contact.trim()) metaRow('Contact', details.candidate.contact);
  }
  metaRow('Signed at', new Date(details.signedAtIso).toLocaleString());
  metaRow('Generated', new Date().toLocaleString());

  // Field values filled by HR (if any)
  const fields = Object.entries(details.fields ?? {}).filter(([, v]) => v && v.trim());
  if (fields.length > 0) {
    y -= 12;
    page.drawText('Document details', { x: 48, y, size: 13, font: bold, color: DARK });
    y -= 22;
    for (const [key, value] of fields.slice(0, 12)) {
      metaRow(safeText(key), safeText(value).slice(0, 60));
    }
  }

  // Signature block
  y = Math.min(y - 24, 320);
  page.drawText('Client signature', { x: 48, y, size: 13, font: bold, color: DARK });
  y -= 12;
  try {
    const bytes = dataUrlToBytes(details.signatureDataUrl);
    const png = details.signatureDataUrl.includes('image/jpeg') ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes);
    const imgW = 300;
    const imgH = Math.min(90, (png.height / png.width) * imgW);
    page.drawRectangle({
      x: 48, y: y - imgH - 8, width: imgW + 16, height: imgH + 16,
      borderColor: rgb(0.85, 0.87, 0.9), borderWidth: 1, color: rgb(1, 1, 1),
    });
    page.drawImage(png, { x: 56, y: y - imgH, width: imgW, height: imgH });
    y -= imgH + 34;
  } catch {
    page.drawText('(signature image unavailable)', { x: 48, y, size: 10, font, color: GREY });
    y -= 24;
  }

  // Footer note
  page.drawLine({ start: { x: 48, y: 92 }, end: { x: width - 48, y: 92 }, thickness: 1, color: rgb(0.9, 0.9, 0.9) });
  page.drawText(
    'Digitally signed via Seamless Global DocSign. The signature above confirms the client reviewed and accepted the document.',
    { x: 48, y: 72, size: 9, font, color: GREY, maxWidth: width - 96, lineHeight: 12 },
  );

  const bytes = await pdf.save();
  return bytesToDataUrl(bytes);
}

/** Triggers a browser download of a stored data URL (PDF or image). */
export function downloadDataUrl(dataUrl: string, fileName: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
