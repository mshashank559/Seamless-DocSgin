import { createWorker } from 'tesseract.js';
import { PDFDocument, rgb } from 'pdf-lib';

export interface OcrBoundingBox {
  text: string;
  confidence: number;
  bbox: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  };
}

export interface OcrResult {
  fullText: string;
  confidence: number;
  words: OcrBoundingBox[];
  lines: OcrBoundingBox[];
}

export class OcrService {
  /**
   * Recognizes text from an image element or image data URL using Tesseract.js in a Web Worker.
   * Supports 'eng', 'hin' (Devanagari), and 'ara' (Arabic).
   */
  static async recognizeImage(
    imageSource: string | HTMLCanvasElement | HTMLImageElement,
    language: 'eng' | 'hin' | 'ara' = 'eng',
    onProgress?: (progress: number, status: string) => void
  ): Promise<OcrResult> {
    const worker = await createWorker(language, 1, {
      logger: m => {
        if (m.status === 'recognizing text' && m.progress !== undefined) {
          onProgress?.(Math.round(m.progress * 100), 'Recognizing text...');
        } else if (m.status) {
          onProgress?.(10, m.status);
        }
      },
    });

    try {
      const ret = await worker.recognize(imageSource);
      const data: any = ret.data;

      const words: OcrBoundingBox[] = ((data.words || []) as any[]).map((w: any) => ({
        text: w.text,
        confidence: w.confidence,
        bbox: {
          x0: w.bbox.x0,
          y0: w.bbox.y0,
          x1: w.bbox.x1,
          y1: w.bbox.y1,
        },
      }));

      const lines: OcrBoundingBox[] = ((data.lines || []) as any[]).map((l: any) => ({
        text: l.text,
        confidence: l.confidence,
        bbox: {
          x0: l.bbox.x0,
          y0: l.bbox.y0,
          x1: l.bbox.x1,
          y1: l.bbox.y1,
        },
      }));

      return {
        fullText: data.text,
        confidence: data.confidence,
        words,
        lines,
      };
    } finally {
      await worker.terminate();
    }
  }

  /**
   * Embeds an invisible text layer (opacity: 0) directly over an existing PDF page
   * using the recognized bounding boxes, rendering it searchable without altering visuals.
   */
  static async createSearchablePdf(
    originalPdfBytes: Uint8Array,
    pageIndex: number,
    ocrResult: OcrResult,
    pageWidthPt: number,
    pageHeightPt: number,
    imageWidthPx: number,
    imageHeightPx: number
  ): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.load(originalPdfBytes);
    const pages = pdfDoc.getPages();
    if (pageIndex < 0 || pageIndex >= pages.length) {
      throw new Error(`Invalid page index: ${pageIndex}`);
    }

    const page = pages[pageIndex];
    const scaleX = pageWidthPt / imageWidthPx;
    const scaleY = pageHeightPt / imageHeightPx;

    // Draw words with invisible color or tiny opacity so text is searchable & selectable
    for (const word of ocrResult.words) {
      if (!word.text.trim()) continue;

      // Coordinate transformation from image top-left (0,0) to PDF bottom-left (0,0)
      const pdfX = word.bbox.x0 * scaleX;
      const pdfY = pageHeightPt - (word.bbox.y1 * scaleY);
      const boxHeight = (word.bbox.y1 - word.bbox.y0) * scaleY;
      const fontSize = Math.max(8, Math.min(24, Math.round(boxHeight)));

      try {
        page.drawText(word.text, {
          x: pdfX,
          y: pdfY,
          size: fontSize,
          opacity: 0.001, // Near invisible text layer
          color: rgb(0, 0, 0),
        });
      } catch (e) {
        // Skip un-encodable glyphs in standard font
      }
    }

    return await pdfDoc.save();
  }
}
