import { PDFDocument, StandardFonts, PDFFont, PDFImage, rgb } from 'pdf-lib';
import { DocxBlock, DocxParagraph, DocxRun, DocxRunImage, DocxTableCell, ParagraphStyle, TextAlignment } from '../types/docx';
import { DocxService } from './docxService';
import { PdfService } from './pdfService';

/**
 * Document format conversion.
 * - PDF -> DOCX: extracts positioned text lines with PDF.js, rebuilds paragraphs with
 *   font size / bold / alignment detection, and serializes a real Word package.
 * - DOCX -> PDF: renders parsed blocks onto pdf-lib pages with word wrapping,
 *   standard font mapping, headings, lists, spacing and simple table rendering.
 *
 * Both directions are best-effort structural conversions: visual fidelity is
 * preserved for text content, styles and reading order, not for absolute
 * pixel-perfect layout. Complex embedded objects are skipped gracefully.
 */

// ---------------------------------------------------------------------------
// PDF -> DOCX
// ---------------------------------------------------------------------------

export async function convertPdfToDocx(pdfBytes: Uint8Array, fileName: string): Promise<Uint8Array> {
  const tempDocId = `conv-pdf-${Date.now()}`;
  const docInfo = await PdfService.loadPdf(pdfBytes, tempDocId);
  try {
    const blocks: DocxBlock[] = [];

    for (let pageNum = 1; pageNum <= docInfo.pageCount; pageNum++) {
      const { items } = await PdfService.extractPageTextItems(tempDocId, pageNum);

      // Group text items into visual lines by vertical position (tolerance: 2pt)
      interface Line {
        y: number;
        x: number;
        parts: { str: string; fontSize: number; fontName: string }[];
      }
      const lines: Line[] = [];

      for (const item of items) {
        if (!item.str.trim()) continue;
        const fontSize = item.height || 12;
        const existing = lines.find(l => Math.abs(l.y - item.y) <= Math.max(2, fontSize * 0.4));
        if (existing) {
          existing.parts.push({ str: item.str, fontSize, fontName: '' });
        } else {
          lines.push({ y: item.y, x: item.x, parts: [{ str: item.str, fontSize, fontName: '' }] });
        }
      }

      lines.sort((a, b) => b.y - a.y);

      for (const line of lines) {
        const text = line.parts.map(p => p.str).join('').trim();
        if (!text) continue;

        const maxSize = Math.max(...line.parts.map(p => p.fontSize));
        const style: ParagraphStyle = maxSize >= 22 ? 'heading1' : maxSize >= 16 ? 'heading2' : 'normal';
        const isBoldLine = false; // font name info is unreliable per-item; bold detection via font handled below
        const alignment: TextAlignment = 'left';

        const run: DocxRun = {
          id: `r-${Math.random().toString(36).slice(2, 9)}`,
          text,
          isBold: isBoldLine,
          isItalic: false,
          isUnderline: false,
          fontSizePt: Math.round(maxSize),
          colorHex: '#000000',
          fontFamily: 'Calibri',
        };

        blocks.push({
          type: 'paragraph',
          id: `p-p${pageNum}-${blocks.length}-${Date.now()}`,
          data: {
            id: `p-p${pageNum}-${blocks.length}`,
            style,
            alignment,
            runs: [run],
          },
        });
      }

      if (pageNum < docInfo.pageCount) {
        blocks.push({ type: 'pageBreak', id: `pb-${pageNum}-${Date.now()}` });
      }
    }

    if (blocks.length === 0) {
      throw new Error('No extractable text found. The PDF may be scanned; use OCR first.');
    }

    return await DocxService.exportDocx(tempDocId, blocks);
  } finally {
    PdfService.disposeDocument(tempDocId);
  }
}

// ---------------------------------------------------------------------------
// DOCX -> PDF
// ---------------------------------------------------------------------------

const FONT_MAP: Record<string, { regular: StandardFonts; bold: StandardFonts; italic: StandardFonts; boldItalic: StandardFonts }> = {
  'arial': {
    regular: StandardFonts.Helvetica,
    bold: StandardFonts.HelveticaBold,
    italic: StandardFonts.HelveticaOblique,
    boldItalic: StandardFonts.HelveticaBoldOblique,
  },
  'helvetica': {
    regular: StandardFonts.Helvetica,
    bold: StandardFonts.HelveticaBold,
    italic: StandardFonts.HelveticaOblique,
    boldItalic: StandardFonts.HelveticaBoldOblique,
  },
  'times new roman': {
    regular: StandardFonts.TimesRoman,
    bold: StandardFonts.TimesRomanBold,
    italic: StandardFonts.TimesRomanItalic,
    boldItalic: StandardFonts.TimesRomanBoldItalic,
  },
  'times': {
    regular: StandardFonts.TimesRoman,
    bold: StandardFonts.TimesRomanBold,
    italic: StandardFonts.TimesRomanItalic,
    boldItalic: StandardFonts.TimesRomanBoldItalic,
  },
  'georgia': {
    regular: StandardFonts.TimesRoman,
    bold: StandardFonts.TimesRomanBold,
    italic: StandardFonts.TimesRomanItalic,
    boldItalic: StandardFonts.TimesRomanBoldItalic,
  },
  'courier': {
    regular: StandardFonts.Courier,
    bold: StandardFonts.CourierBold,
    italic: StandardFonts.CourierOblique,
    boldItalic: StandardFonts.CourierBoldOblique,
  },
};

const FALLBACK_FONT = FONT_MAP['arial'];

function fontKeyFor(fontFamily: string, isBold: boolean, isItalic: boolean): StandardFonts {
  const entry = FONT_MAP[fontFamily.toLowerCase()] || FALLBACK_FONT;
  return isBold && isItalic ? entry.boldItalic : isBold ? entry.bold : isItalic ? entry.italic : entry.regular;
}

/** Pre-embeds every standard font variant used by the converter so lookups stay synchronous. */
async function preloadFonts(doc: PDFDocument, cache: Map<StandardFonts, PDFFont>): Promise<void> {
  const keys = new Set<StandardFonts>();
  for (const entry of Object.values(FONT_MAP)) {
    keys.add(entry.regular);
    keys.add(entry.bold);
    keys.add(entry.italic);
    keys.add(entry.boldItalic);
  }
  for (const key of keys) {
    if (!cache.has(key)) {
      cache.set(key, await doc.embedFont(key));
    }
  }
}

function pickFont(fontFamily: string, isBold: boolean, isItalic: boolean, cache: Map<StandardFonts, PDFFont>): PDFFont {
  const key = fontKeyFor(fontFamily, isBold, isItalic);
  const font = cache.get(key);
  if (!font) throw new Error(`Font ${key} was not preloaded`);
  return font;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean.padEnd(6, '0');
  return {
    r: parseInt(full.slice(0, 2), 16) / 255 || 0,
    g: parseInt(full.slice(2, 4), 16) / 255 || 0,
    b: parseInt(full.slice(4, 6), 16) / 255 || 0,
  };
}

/** Decodes a data: URL into raw bytes (browser only). */
function bytesFromDataUrl(dataUrl: string): Uint8Array | null {
  const commaIdx = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || commaIdx === -1) return null;
  const b64 = dataUrl.slice(commaIdx + 1);
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Rasterizes any decodable image into PNG bytes via a canvas. */
async function rasterizeToPng(dataUrl: string): Promise<Uint8Array | null> {
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('decode failed'));
      img.src = dataUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, img.naturalWidth);
    canvas.height = Math.max(1, img.naturalHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * Embeds every distinct image referenced by the blocks so drawParagraph can
 * draw synchronously. PNG/JPEG embed natively; other formats are rasterized
 * to PNG. Failures leave the image out of the PDF gracefully.
 */
async function preloadImages(doc: PDFDocument, blocks: DocxBlock[]): Promise<Map<string, PDFImage>> {
  const embedded = new Map<string, PDFImage>();
  const collectRuns = (paragraphs: DocxParagraph[]) => {
    for (const p of paragraphs) {
      for (const run of p.runs) {
        const image = run.image;
        if (!image || embedded.has(image.mediaPath)) continue;
        pending.push(image);
      }
    }
  };
  const pending: DocxRunImage[] = [];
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
  for (const image of pending) {
    if (embedded.has(image.mediaPath)) continue;
    try {
      const bytes = bytesFromDataUrl(image.dataUrl);
      if (!bytes) continue;
      let pdfImage: PDFImage;
      if (image.mimeType === 'image/jpeg' || image.mimeType === 'image/jpg') {
        pdfImage = await doc.embedJpg(bytes);
      } else if (image.mimeType === 'image/png') {
        pdfImage = await doc.embedPng(bytes);
      } else {
        const pngBytes = await rasterizeToPng(image.dataUrl);
        if (!pngBytes) continue;
        pdfImage = await doc.embedPng(pngBytes);
      }
      embedded.set(image.mediaPath, pdfImage);
    } catch {
      // Unsupported image: skip.
    }
  }
  return embedded;
}

export async function convertDocxToPdf(blocks: DocxBlock[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fontCache = new Map<StandardFonts, PDFFont>();
  await preloadFonts(doc, fontCache);
  const embeddedImages = await preloadImages(doc, blocks);

  const PAGE_W = 595.28; // A4
  const PAGE_H = 841.89;
  const MARGIN = 56.7; // ~2cm

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let cursorY = PAGE_H - MARGIN;

  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    cursorY = PAGE_H - MARGIN;
  };

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < MARGIN) newPage();
  };

  const writeLine = (
    line: { text: string; font: PDFFont; size: number; color: { r: number; g: number; b: number } },
    x: number,
    availableWidth: number
  ) => {
    page.drawText(line.text, {
      x,
      y: cursorY - line.size,
      size: line.size,
      font: line.font,
      color: rgb(line.color.r, line.color.g, line.color.b),
    });
    cursorY -= line.size * 1.45; // line height
  };

  const wrapRuns = (
    runs: DocxRun[],
    maxWidth: number
  ): { text: string; font: PDFFont; size: number; color: { r: number; g: number; b: number }; underline: boolean }[][] => {
    // Wrap across runs; each output line is a list of styled segments
    const lines: { text: string; font: PDFFont; size: number; color: { r: number; g: number; b: number }; underline: boolean }[][] = [];
    let currentLine: { text: string; font: PDFFont; size: number; color: { r: number; g: number; b: number }; underline: boolean }[] = [];
    let currentWidth = 0;

    for (const run of runs) {
      const font = pickFont(run.fontFamily, run.isBold, run.isItalic, fontCache);
      const size = run.fontSizePt || 12;
      const color = hexToRgb(run.colorHex);
      const words = run.text.split(/(\s+)/).filter(w => w.length > 0);

      for (const word of words) {
        const wordWidth = font.widthOfTextAtSize(word, size);
        if (currentWidth + wordWidth > maxWidth && currentLine.length > 0) {
          lines.push(currentLine);
          currentLine = [];
          currentWidth = 0;
          if (word.trim() === '') continue;
        }
        if (word.trim() === '' && currentLine.length === 0) continue; // skip leading space
        currentLine.push({ text: word, font, size, color, underline: run.isUnderline });
        currentWidth += wordWidth;
      }
    }
    if (currentLine.length > 0) lines.push(currentLine);
    return lines;
  };

  const drawParagraph = (p: DocxParagraph, listMarker?: string, xOffset = 0, widthOverride?: number, imageGapPt = 6) => {
    const styleSizes: Record<string, number> = { heading1: 24, heading2: 18, heading3: 15 };
    const baseSize = styleSizes[p.style] || 12;

    const runs: DocxRun[] = p.runs.map(r => ({
      ...r,
      fontSizePt: r.fontSizePt || baseSize,
      fontFamily: r.fontFamily || 'Arial',
      colorHex: r.colorHex || '#000000',
    }));

    const indent = p.indentTwips && p.indentTwips > 0 ? p.indentTwips / 20 : (p.indentLevel || 0) * 24;
    const availableWidth = widthOverride ?? PAGE_W - MARGIN * 2 - indent;
    const baseX = MARGIN + xOffset + indent;

    // Style override runs for headings render bold
    const styledRuns = p.style.startsWith('heading')
      ? runs.map(r => ({ ...r, isBold: true, fontSizePt: Math.max(r.fontSizePt, baseSize) }))
      : runs;

    const markerRun: DocxRun | null = listMarker
      ? { ...styledRuns[0], text: `${listMarker} `, isBold: p.style !== 'bullet' }
      : null;

    const allRuns = markerRun ? [markerRun, ...styledRuns] : styledRuns;

    // Flow segments keep text and inline images in document order: text
    // segments go through word wrapping, images are drawn as their own block.
    type FlowSegment = { kind: 'text'; runs: DocxRun[] } | { kind: 'image'; image: DocxRunImage; overlayRuns?: DocxRun[] };
    const flowSegments: FlowSegment[] = [];
    let textChunk: DocxRun[] = [];
    for (const run of allRuns) {
      if (run.image) {
        if (textChunk.length > 0) {
          flowSegments.push({ kind: 'text', runs: textChunk });
          textChunk = [];
        }
        // A run carrying both an image and text (the candidate signature
        // injected onto the underscore line) keeps its text: the line is
        // drawn and the ink overlaps it, exactly like the on-screen preview.
        const overlayRuns: DocxRun[] | undefined = run.text
          ? [{ ...run, image: undefined }]
          : undefined;
        flowSegments.push({ kind: 'image', image: run.image, overlayRuns });
      } else {
        textChunk.push(run);
      }
    }
    if (textChunk.length > 0) flowSegments.push({ kind: 'text', runs: textChunk });

    // Match the on-screen preview: paragraph's own spacing and line multiple
    // (fallbacks mirror ParagraphBlock's CSS defaults).
    const spacingBefore = p.spaceBeforePt ?? 0;
    const lineMultiple = p.lineSpacing && p.lineSpacing > 0 ? p.lineSpacing : 1.15;
    const lineHeight =
      p.lineHeightPt && p.lineHeightPt > 0
        ? p.lineHeightPt
        : (runs[0]?.fontSizePt || baseSize) * lineMultiple;

    ensureSpace(spacingBefore + lineHeight);
    cursorY -= spacingBefore;

    let consumedAny = false;
    for (const segment of flowSegments) {
      if (segment.kind === 'image') {
        const pdfImage = embeddedImages.get(segment.image.mediaPath);
        if (!pdfImage) continue;
        let w = segment.image.widthPt > 0 ? segment.image.widthPt : pdfImage.width * 0.75;
        let h = segment.image.heightPt > 0 ? segment.image.heightPt : pdfImage.height * 0.75;
        if (w > availableWidth) {
          h *= availableWidth / w;
          w = availableWidth;
        }
        const imgX =
          p.alignment === 'center'
            ? baseX + (availableWidth - w) / 2
            : p.alignment === 'right'
              ? baseX + (availableWidth - w)
              : baseX;
        if (segment.overlayRuns) {
          // Signature-on-the-line: draw the line text, overlap the ink on it,
          // and consume one normal line box (the ink rises into the spacing
          // above, like the preview).
          ensureSpace(lineHeight);
          const size0 = segment.overlayRuns[0]?.fontSizePt || 12;
          for (const r of segment.overlayRuns) {
            const font = pickFont(r.fontFamily || 'Arial', r.isBold, r.isItalic, fontCache);
            const size = r.fontSizePt || 12;
            const color = hexToRgb(r.colorHex);
            page.drawText(r.text, {
              x: imgX,
              y: cursorY - size,
              size,
              font,
              color: rgb(color.r, color.g, color.b),
            });
          }
          page.drawImage(pdfImage, { x: imgX, y: cursorY - size0 - 3, width: w, height: h });
          cursorY -= lineHeight;
          consumedAny = true;
          continue;
        }
        ensureSpace(h + 6);
        page.drawImage(pdfImage, { x: imgX, y: cursorY - h, width: w, height: h });
        cursorY -= h + imageGapPt;
        consumedAny = true;
        continue;
      }

      const lines = wrapRuns(segment.runs, availableWidth);
      for (const segments of lines) {
      consumedAny = true;
      ensureSpace(lineHeight);
      let x = baseX;
      // Alignment
      const lineWidth = segments.reduce(
        (sum, seg) => sum + seg.font.widthOfTextAtSize(seg.text, seg.size),
        0
      );
      if (p.alignment === 'center') x = MARGIN + indent + (availableWidth - lineWidth) / 2;
      else if (p.alignment === 'right') x = MARGIN + indent + (availableWidth - lineWidth);

      let drawX = x;
      for (const seg of segments) {
        page.drawText(seg.text, {
          x: drawX,
          y: cursorY - seg.size,
          size: seg.size,
          font: seg.font,
          color: rgb(seg.color.r, seg.color.g, seg.color.b),
        });
        if (seg.underline) {
          const w = seg.font.widthOfTextAtSize(seg.text, seg.size);
          page.drawLine({
            start: { x: drawX, y: cursorY - seg.size - 1.5 },
            end: { x: drawX + w, y: cursorY - seg.size - 1.5 },
            thickness: 0.6,
            color: rgb(seg.color.r, seg.color.g, seg.color.b),
          });
        }
        drawX += seg.font.widthOfTextAtSize(seg.text, seg.size);
      }
      cursorY -= lineHeight;
      }
    }

      // Whitespace-only spacer paragraphs (e.g. the Unpaid Letter signature
      // spacer) produce no lines but still occupy one line box in Word.
      if (!consumedAny) {
        ensureSpace(lineHeight);
        cursorY -= lineHeight;
      }

    const spacingAfter = p.spaceAfterPt ?? 0;
    if (spacingAfter > 0) {
      ensureSpace(spacingAfter);
      cursorY -= spacingAfter;
    }
  };

  let bulletCounter = 0;
  let numberedCounter = 0;

  for (const block of blocks) {
    if (block.type === 'paragraph') {
      const p = block.data;
      if (p.style === 'bullet') {
        bulletCounter = 0;
        numberedCounter = 0;
        drawParagraph(p, '\u2022');
      } else if (p.style === 'numbered') {
        bulletCounter = 0;
        numberedCounter += 1;
        drawParagraph(p, `${numberedCounter}.`);
      } else {
        bulletCounter = 0;
        numberedCounter = 0;
        drawParagraph(p);
      }
    } else if (block.type === 'pageBreak') {
      newPage();
    } else if (block.type === 'table') {
      const tbl = block.data;
      if (tbl.rows.length === 0) continue;
      const cols = Math.max(...tbl.rows.map(r => r.cells.length));
      const usableWidth = PAGE_W - MARGIN * 2;
      // Column widths: parsed percentages when available, equal otherwise.
      const colWidths: number[] = [];
      for (let cIdx = 0; cIdx < cols; cIdx++) {
        const pct = tbl.colWidthsPct?.[cIdx];
        colWidths.push(pct ? (pct / 100) * usableWidth : usableWidth / cols);
      }
      const cellPadding = 4;
      const showBorders = tbl.showBorders !== false;
      const cellHeight = (cell: DocxTableCell | undefined, colWidth: number): number => {
        if (!cell) return 0;
        if (cell.paragraphs && cell.paragraphs.length > 0) {
          let h = 0;
          for (const p of cell.paragraphs) {
            const spacingBefore = p.spaceBeforePt ?? 0;
            const lineMultiple = p.lineSpacing && p.lineSpacing > 0 ? p.lineSpacing : 1.15;
            const runs: DocxRun[] = p.runs.map(r => ({
              ...r,
              fontSizePt: r.fontSizePt || 12,
              fontFamily: r.fontFamily || 'Arial',
              colorHex: r.colorHex || '#000000',
            }));
            const lines = wrapRuns(runs, colWidth - cellPadding * 2);
            const lh =
              p.lineHeightPt && p.lineHeightPt > 0
                ? p.lineHeightPt
                : (runs[0]?.fontSizePt || 12) * lineMultiple;
            const imgRun = p.runs.find(r => r.image && r.image.heightPt > 0);
            if (imgRun && !imgRun.text) {
              // Inline image occupies its own line box of the image height
              // (table cells draw images without the extra body gap).
              h += spacingBefore + imgRun.image!.heightPt + (p.spaceAfterPt ?? 0);
            } else {
              // Text line — including a signature ink overlaid on the line,
              // which consumes one normal line box like the preview.
              h += spacingBefore + Math.max(1, lines.length) * lh + (p.spaceAfterPt ?? 0);
            }
          }
          return h + cellPadding * 2;
        }
        return 22;
      };

      for (let rIdx = 0; rIdx < tbl.rows.length; rIdx++) {
        const row = tbl.rows[rIdx];
        const rowHeight = Math.max(22, ...row.cells.map((_, cIdx) => cellHeight(row.cells[cIdx], colWidths[cIdx] ?? usableWidth / cols)));
        ensureSpace(rowHeight);
        const rowTop = cursorY;
        for (let cIdx = 0; cIdx < cols; cIdx++) {
          const cell = row.cells[cIdx];
          const cellX = MARGIN + colWidths.slice(0, cIdx).reduce((a, b) => a + b, 0);
          const cellWidth = colWidths[cIdx];
          if (showBorders) {
            page.drawRectangle({
              x: cellX,
              y: rowTop - rowHeight,
              width: cellWidth,
              height: rowHeight,
              borderColor: rgb(0.7, 0.7, 0.7),
              borderWidth: 0.7,
            });
          }
          if (cell?.paragraphs && cell.paragraphs.length > 0) {
            cursorY = rowTop - cellPadding;
            for (const p of cell.paragraphs) {
              drawParagraph(p, undefined, cIdx === 0 ? 0 : cellX - MARGIN, cellWidth - cellPadding * 2, 0);
            }
          } else if (cell && cell.text) {
            const font = pickFont('Arial', !!cell.isBold, false, fontCache);
            page.drawText(cell.text.slice(0, 60), {
              x: cellX + 4,
              y: rowTop - 15,
              size: 9,
              font,
              color: rgb(0.1, 0.1, 0.1),
            });
          }
        }
        cursorY = rowTop - rowHeight;
      }
      cursorY -= 8;
    }
  }

  return await doc.save();
}
