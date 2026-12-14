import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.js?url';
import { PDFDocument, PDFName, PDFRef, PDFArray, rgb, degrees, StandardFonts, PDFFont } from 'pdf-lib';
import * as pako from 'pako';
import { PageViewportInfo, PdfTextItem, PlacedObject } from '../types/document';
import { PdfContentStreamTokenizer } from './pdfContentStreamTokenizer';
import { decodeAscii85, encodeAscii85 } from './ascii85';

// Configure Mozilla PDF.js local offline worker
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

export class PdfService {
  private static pdfDocMap = new Map<string, pdfjsLib.PDFDocumentProxy>();
  /** Active render task + monotonic sequence per target canvas, to serialize renders safely. */
  private static activeRenders = new Map<HTMLCanvasElement, { task: pdfjsLib.RenderTask; seq: number }>();
  private static renderSeqCounter = 0;

  /** True when a render rejection is just a cancellation of a superseded render. */
  private static isRenderCancelled(err: unknown): boolean {
    const e = err as { name?: string; message?: string } | undefined;
    return e?.name === 'RenderingCancelledException' || /cancel/i.test(e?.message || '');
  }

  /** Frees the cached PDF.js document for the given doc id. */
  static disposeDocument(docId: string): void {
    const doc = this.pdfDocMap.get(docId);
    if (doc) {
      doc.destroy().catch(() => undefined);
      this.pdfDocMap.delete(docId);
    }
  }

  /**
   * Loads a PDF from Uint8Array bytes using Mozilla PDF.js.
   */
  static async loadPdf(bytes: Uint8Array, docId: string): Promise<{ pageCount: number; viewports: PageViewportInfo[] }> {
    const copiedBytes = bytes.slice().buffer;
    const loadingTask = pdfjsLib.getDocument({
      data: copiedBytes,
      cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/',
      cMapPacked: true,
    });

    const pdfDoc = await loadingTask.promise;
    this.pdfDocMap.set(docId, pdfDoc);

    const viewports: PageViewportInfo[] = [];
    for (let i = 1; i <= pdfDoc.numPages; i++) {
      const page = await pdfDoc.getPage(i);
      const vp = page.getViewport({ scale: 1.0 });
      viewports.push({
        pageNumber: i,
        width: vp.width,
        height: vp.height,
        rotation: vp.rotation,
      });
    }

    return {
      pageCount: pdfDoc.numPages,
      viewports,
    };
  }

  /**
   * Renders a specific page onto an HTML5 Canvas.
   *
   * Robust against overlapping calls (rapid page/zoom changes or docVersion
   * bumps after byte-level ops): any in-flight render targeting the same
   * canvas is cancelled first, the page is rendered into a fresh offscreen
   * canvas, and only the latest call blits its result onto the target canvas
   * via drawImage. Cancellation rejections are swallowed.
   */
  static async renderPageToCanvas(
    docId: string,
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale: number
  ): Promise<void> {
    const pdfDoc = this.pdfDocMap.get(docId);
    if (!pdfDoc) throw new Error('PDF document not loaded');

    const page = await pdfDoc.getPage(pageNumber);
    const viewport = page.getViewport({ scale });

    // Cancel any previous render still targeting this canvas.
    const active = this.activeRenders.get(canvas);
    if (active) {
      try {
        active.task.cancel();
      } catch {
        // cancel() itself never throws in practice; ignore defensively.
      }
      this.activeRenders.delete(canvas);
    }

    // Render into a fresh offscreen canvas so concurrent calls can never
    // collide on a shared canvas inside PDF.js.
    const offscreen = document.createElement('canvas');
    offscreen.width = Math.max(1, Math.floor(viewport.width));
    offscreen.height = Math.max(1, Math.floor(viewport.height));
    const ctx = offscreen.getContext('2d');
    if (!ctx) throw new Error('Could not get 2D canvas context');

    const seq = ++this.renderSeqCounter;
    const renderTask = page.render({ canvasContext: ctx, viewport } as any);
    this.activeRenders.set(canvas, { task: renderTask, seq });

    try {
      await renderTask.promise;
    } catch (err) {
      if (this.isRenderCancelled(err)) return; // superseded by a newer render
      throw err;
    } finally {
      const current = this.activeRenders.get(canvas);
      if (current && current.task === renderTask) this.activeRenders.delete(canvas);
    }

    // Skip the blit if a newer render request for this canvas superseded us.
    const latest = this.activeRenders.get(canvas);
    if (latest && latest.seq !== seq) return;

    canvas.width = offscreen.width;
    canvas.height = offscreen.height;
    const targetCtx = canvas.getContext('2d');
    if (!targetCtx) throw new Error('Could not get 2D canvas context');
    targetCtx.clearRect(0, 0, canvas.width, canvas.height);
    targetCtx.drawImage(offscreen, 0, 0);
  }

  /**
   * Extracts text items with bounding boxes and string tokens from a page.
   * Coordinates are PDF points with a top-left page origin; fontSize is derived
   * from the item's transform matrix.
   */
  static async extractPageTextItems(
    docId: string,
    pageNumber: number
  ): Promise<{ text: string; items: PdfTextItem[] }> {
    const pdfDoc = this.pdfDocMap.get(docId);
    if (!pdfDoc) return { text: '', items: [] };
    const page = await pdfDoc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1.0 });
    const textContent = await page.getTextContent();
    const items: PdfTextItem[] = [];
    for (const raw of textContent.items as any[]) {
      const str: string = raw.str || '';
      if (!str) continue;
      const tx: number[] = raw.transform || [1, 0, 0, 1, 0, 0];
      const fontSize = Math.hypot(tx[2], tx[3]) || raw.height || 12;
      items.push({
        str,
        x: tx[4],
        y: viewport.height - tx[5] - fontSize, // convert baseline (bottom-left origin) to top-left origin
        width: raw.width || 0,
        height: fontSize,
        fontSize,
        fontName: raw.fontName || '',
      });
    }
    const fullText = items.map(i => i.str).join(' ');
    return { text: fullText, items };
  }

  /**
   * Performs genuine low-level stream text replacement in PDF content streams.
   * Decompresses the Flate streams, surgically replaces matching text operator tokens,
   * re-compresses with Deflate, and updates the stream dictionary.
   */
  static async replaceTextInContentStream(
    pdfBytes: Uint8Array,
    targetText: string,
    replacementText: string,
    pageNumber: number = 1
  ): Promise<{ modifiedBytes: Uint8Array; replaced: boolean }> {
    const pdfDoc = await PDFDocument.load(pdfBytes.slice());
    const pages = pdfDoc.getPages();
    const pageIndex = pageNumber - 1;
    if (pageIndex < 0 || pageIndex >= pages.length) {
      throw new Error(`Page index ${pageNumber} out of range`);
    }

    const pageNode = pages[pageIndex].node;
    const contentsRefOrStream = pageNode.Contents();
    const context = pdfDoc.context;
    let wasReplaced = false;

    const processStream = (stream: any) => {
      if (!stream) return;
      const filter = stream.dict.get(PDFName.of('Filter'));
      let decodedBytes: Uint8Array = stream.getContents();
      const rawBytes = stream.getContents();

      let isAscii85 = false;
      let isFlate = false;

      if (filter) {
        const filterStr = filter.toString();
        if (filterStr.includes('ASCII85Decode')) isAscii85 = true;
        if (filterStr.includes('FlateDecode')) isFlate = true;

        if (!isAscii85 && !isFlate) {
          console.warn(`Unsupported PDF stream filter: ${filterStr}`);
          return;
        }
      }

      // Step 1: Decode ASCII85 if chained
      if (isAscii85) {
        try {
          decodedBytes = decodeAscii85(decodedBytes);
        } catch (e) {
          console.warn('ASCII85 decode failed, using raw');
        }
      }

      // Step 2: Decode Flate
      if (isFlate) {
        try {
          decodedBytes = pako.inflate(decodedBytes);
        } catch (e) {
          console.warn('Flate inflate failed, using raw');
        }
      }

      const streamStr = new TextDecoder('latin1').decode(decodedBytes);

      // Execute robust token surgery
      const { modifiedStream, replacedCount } = PdfContentStreamTokenizer.replaceTextInStream(
        streamStr,
        targetText,
        replacementText
      );

      if (replacedCount > 0) {
        wasReplaced = true;
        let newStreamBytes: Uint8Array = new TextEncoder().encode(modifiedStream);

        // Normalize and re-encode to pure FlateDecode for 100% interoperability across all engines
        newStreamBytes = pako.deflate(newStreamBytes);
        stream.dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
        stream.dict.set(PDFName.of('Length'), context.obj(newStreamBytes.length));
        stream.contents = newStreamBytes;
      }
    };

    if (contentsRefOrStream instanceof PDFRef) {
      const stream = context.lookup(contentsRefOrStream);
      processStream(stream);
    } else if (contentsRefOrStream instanceof PDFArray) {
      for (let i = 0; i < contentsRefOrStream.size(); i++) {
        const sRef = contentsRefOrStream.get(i);
        const stream = context.lookup(sRef);
        processStream(stream);
      }
    } else {
      processStream(contentsRefOrStream);
    }

    const modifiedBytes = await pdfDoc.save();
    return { modifiedBytes, replaced: wasReplaced };
  }

  /**
   * Exports an edited PDF using pdf-lib by applying ALL placed object types:
   * text (standard font variants), image, highlight, shape (rect/line),
   * draw (polyline) and signature (PNG embed).
   * Note: Pure client-side operation on copied bytes, preserving original uploaded file.
   */
  static async exportEditedPdf(originalBytes: Uint8Array, objects: PlacedObject[]): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.load(originalBytes.slice());
    const pages = pdfDoc.getPages();
    const fontCache = new Map<StandardFonts, PDFFont>();

    const getFont = async (family: string, isBold: boolean, isItalic: boolean): Promise<PDFFont> => {
      const variants: Record<string, { regular: StandardFonts; bold: StandardFonts; italic: StandardFonts; boldItalic: StandardFonts }> = {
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
        'courier': {
          regular: StandardFonts.Courier,
          bold: StandardFonts.CourierBold,
          italic: StandardFonts.CourierOblique,
          boldItalic: StandardFonts.CourierBoldOblique,
        },
      };
      const entry = variants[(family || 'Helvetica').toLowerCase()] || variants['helvetica'];
      const key = isBold && isItalic ? entry.boldItalic : isBold ? entry.bold : isItalic ? entry.italic : entry.regular;
      let font = fontCache.get(key);
      if (!font) {
        font = await pdfDoc.embedFont(key);
        fontCache.set(key, font);
      }
      return font;
    };

    for (const obj of objects) {
      const pageIndex = obj.pageNumber - 1;
      if (pageIndex < 0 || pageIndex >= pages.length) continue;
      const page = pages[pageIndex];
      const pageHeight = page.getHeight();
      // DrawObject has no top-left anchor; its points are already in page space.
      const anchorY = obj.type === 'draw' ? Math.min(...obj.points.map(p => p.y)) : obj.y;
      const pdfY = pageHeight - anchorY; // convert top-left origin to bottom-left origin

      if (obj.type === 'text') {
        const font = await getFont(obj.fontFamily, obj.isBold, obj.isItalic);
        const clean = obj.color.replace('#', '');
        const r = parseInt(clean.substring(0, 2), 16) / 255.0 || 0;
        const g = parseInt(clean.substring(2, 4), 16) / 255.0 || 0;
        const b = parseInt(clean.substring(4, 6), 16) / 255.0 || 0;

        // Multi-line text support: split on newlines and stack lines downward
        const lines = obj.text.split('\n');
        for (let i = 0; i < lines.length; i++) {
          page.drawText(lines[i], {
            x: obj.x,
            y: pdfY - obj.fontSize - i * obj.fontSize * 1.25,
            size: obj.fontSize,
            font,
            color: rgb(r, g, b),
          });
        }
      } else if (obj.type === 'image') {
        const base64Data = obj.dataUrl.split(',')[1] || obj.dataUrl;
        const imageBytes = Uint8Array.from(atob(base64Data), c => c.charCodeAt(0));
        let embeddedImage;

        if (obj.mimeType === 'image/png' || obj.dataUrl.includes('image/png')) {
          embeddedImage = await pdfDoc.embedPng(imageBytes);
        } else {
          embeddedImage = await pdfDoc.embedJpg(imageBytes);
        }

        page.drawImage(embeddedImage, {
          x: obj.x,
          y: pdfY - obj.height,
          width: obj.width,
          height: obj.height,
        });
      } else if (obj.type === 'signature') {
        const base64Data = obj.dataUrl.split(',')[1] || obj.dataUrl;
        const pngBytes = Uint8Array.from(atob(base64Data), c => c.charCodeAt(0));
        const png = await pdfDoc.embedPng(pngBytes);
        page.drawImage(png, {
          x: obj.x,
          y: pdfY - obj.height,
          width: obj.width,
          height: obj.height,
        });
      } else if (obj.type === 'highlight') {
        const c = hexToRgbComponents(obj.color);
        page.drawRectangle({
          x: obj.x,
          y: pdfY - obj.height,
          width: obj.width,
          height: obj.height,
          color: rgb(c.r, c.g, c.b),
          opacity: 0.35,
        });
      } else if (obj.type === 'shape') {
        const c = hexToRgbComponents(obj.color);
        if (obj.shape === 'rect') {
          page.drawRectangle({
            x: obj.x,
            y: pdfY - obj.height,
            width: obj.width,
            height: obj.height,
            borderColor: rgb(c.r, c.g, c.b),
            borderWidth: obj.strokeWidth,
            opacity: 0,
            borderOpacity: 1,
          });
        } else {
          page.drawLine({
            start: { x: obj.x, y: pdfY },
            end: { x: obj.x + obj.width, y: pdfY - obj.height },
            thickness: obj.strokeWidth,
            color: rgb(c.r, c.g, c.b),
          });
        }
      } else if (obj.type === 'draw') {
        const c = hexToRgbComponents(obj.color);
        for (let i = 1; i < obj.points.length; i++) {
          const prev = obj.points[i - 1];
          const curr = obj.points[i];
          page.drawLine({
            start: { x: prev.x, y: pageHeight - prev.y },
            end: { x: curr.x, y: pageHeight - curr.y },
            thickness: obj.strokeWidth,
            color: rgb(c.r, c.g, c.b),
          });
        }
      }
    }

    return await pdfDoc.save();
  }

  // -------------------------------------------------------------------------
  // Byte-level page operations (all work on copies; callers own the result)
  // -------------------------------------------------------------------------

  /** Returns cached document info for a doc id previously passed to loadPdf. */
  static async getInfo(docId: string): Promise<{ pageCount: number; viewports: PageViewportInfo[] } | null> {
    const pdfDoc = this.pdfDocMap.get(docId);
    if (!pdfDoc) return null;
    const viewports: PageViewportInfo[] = [];
    for (let i = 1; i <= pdfDoc.numPages; i++) {
      const page = await pdfDoc.getPage(i);
      const vp = page.getViewport({ scale: 1.0 });
      viewports.push({ pageNumber: i, width: vp.width, height: vp.height, rotation: vp.rotation });
    }
    return { pageCount: pdfDoc.numPages, viewports };
  }

  /** Disposes the cached PDF.js document and re-loads it from new bytes. */
  static async reloadPdf(bytes: Uint8Array, docId: string): Promise<{ pageCount: number; viewports: PageViewportInfo[] }> {
    this.disposeDocument(docId);
    return this.loadPdf(bytes, docId);
  }

  /** Rotates a page by deltaDegrees (e.g. +90 / -90) using pdf-lib. */
  static async rotatePage(bytes: Uint8Array, pageNumber: number, deltaDegrees: number): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.load(bytes.slice());
    const page = pdfDoc.getPage(pageNumber - 1);
    const current = page.getRotation().angle;
    page.setRotation(degrees(((current + deltaDegrees) % 360 + 360) % 360));
    return await pdfDoc.save();
  }

  /** Deletes a single page (1-based) from the document. */
  static async deletePage(bytes: Uint8Array, pageNumber: number): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.load(bytes.slice());
    if (pageNumber < 1 || pageNumber > pdfDoc.getPageCount()) {
      throw new Error(`Page ${pageNumber} does not exist`);
    }
    if (pdfDoc.getPageCount() === 1) {
      throw new Error('Cannot delete the only page of the document');
    }
    pdfDoc.removePage(pageNumber - 1);
    return await pdfDoc.save();
  }

  /** Moves a page (1-based) to a new 1-based position, reordering via copyPages. */
  static async movePage(bytes: Uint8Array, fromPage: number, toPage: number): Promise<Uint8Array> {
    const src = await PDFDocument.load(bytes.slice());
    const count = src.getPageCount();
    if (fromPage < 1 || fromPage > count || toPage < 1 || toPage > count) {
      throw new Error('Invalid page position');
    }
    const order: number[] = [];
    for (let i = 0; i < count; i++) order.push(i);
    const [moved] = order.splice(fromPage - 1, 1);
    order.splice(toPage - 1, 0, moved);

    const dest = await PDFDocument.create();
    const copied = await dest.copyPages(src, order);
    for (const p of copied) dest.addPage(p);
    return await dest.save();
  }

  /** Appends all pages of another PDF to the end of this document. */
  static async mergePdf(bytes: Uint8Array, additionalBytes: Uint8Array): Promise<Uint8Array> {
    const base = await PDFDocument.load(bytes.slice());
    const extra = await PDFDocument.load(additionalBytes.slice());
    const copied = await base.copyPages(extra, extra.getPageIndices());
    for (const p of copied) base.addPage(p);
    return await base.save();
  }

  /** Extracts an inclusive 1-based page range into a new PDF. */
  static async splitPdf(bytes: Uint8Array, startPage: number, endPage: number): Promise<Uint8Array> {
    const src = await PDFDocument.load(bytes.slice());
    const count = src.getPageCount();
    if (startPage < 1 || endPage > count || startPage > endPage) {
      throw new Error(`Invalid page range ${startPage}-${endPage} for a ${count}-page document`);
    }
    const indices: number[] = [];
    for (let i = startPage - 1; i <= endPage - 1; i++) indices.push(i);
    const dest = await PDFDocument.create();
    const copied = await dest.copyPages(src, indices);
    for (const p of copied) dest.addPage(p);
    return await dest.save();
  }

  /** Adds page numbers to every page with pdf-lib standard font. */
  static async addPageNumbers(
    bytes: Uint8Array,
    options: {
      position: 'bottom-left' | 'bottom-center' | 'bottom-right';
      startNumber: number;
      fontSize: number;
    }
  ): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.load(bytes.slice());
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const margin = 28;
    const pages = pdfDoc.getPages();
    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const text = String(options.startNumber + i);
      const textWidth = font.widthOfTextAtSize(text, options.fontSize);
      let x: number;
      if (options.position === 'bottom-left') x = margin;
      else if (options.position === 'bottom-center') x = (page.getWidth() - textWidth) / 2;
      else x = page.getWidth() - margin - textWidth;
      page.drawText(text, {
        x,
        y: margin / 2 + 4,
        size: options.fontSize,
        font,
        color: rgb(0.15, 0.15, 0.15),
      });
    }
    return await pdfDoc.save();
  }
}

/** Parses a #rrggbb string into normalized rgb components. */
function hexToRgbComponents(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean.padEnd(6, '0');
  return {
    r: parseInt(full.slice(0, 2), 16) / 255 || 0,
    g: parseInt(full.slice(2, 4), 16) / 255 || 0,
    b: parseInt(full.slice(4, 6), 16) / 255 || 0,
  };
}
