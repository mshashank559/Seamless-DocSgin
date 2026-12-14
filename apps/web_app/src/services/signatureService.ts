import { PDFDocument, rgb } from 'pdf-lib';

export type SignatureSource = 'draw' | 'type' | 'upload';

export interface SignatureStroke {
  x: number;
  y: number;
}

export const SIGNATURE_FONTS = [
  { name: 'Great Vibes (cursive)', css: "'Segoe Script', 'Brush Script MT', cursive" },
  { name: 'Handwriting', css: "'Comic Sans MS', 'Segoe Print', cursive" },
  { name: 'Elegant', css: "Georgia, 'Times New Roman', serif" },
] as const;

/**
 * Renders a drawn or typed signature onto an offscreen canvas and returns
 * a transparent PNG data URL ready for placement and PDF embedding.
 */
export function renderSignatureToDataUrl(
  source: SignatureSource,
  options: {
    strokes?: SignatureStroke[];
    text?: string;
    fontCss?: string;
    color?: string;
    uploadDataUrl?: string;
    canvasWidth?: number;
    canvasHeight?: number;
  }
): string {
  const width = options.canvasWidth ?? 600;
  const height = options.canvasHeight ?? 200;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  if (source === 'upload') {
    if (!options.uploadDataUrl) throw new Error('No signature image provided');
    // Uploaded images pass through unchanged; PNG transparency is preserved by embedding.
    return options.uploadDataUrl;
  }

  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = options.color || '#0f172a';
  ctx.fillStyle = options.color || '#0f172a';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (source === 'draw') {
    if (!options.strokes || options.strokes.length < 2) {
      throw new Error('Draw a signature before saving');
    }
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(options.strokes[0].x, options.strokes[0].y);
    for (const p of options.strokes.slice(1)) {
      ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
  } else {
    // Typed signature in a handwriting-style font
    const text = (options.text || '').trim();
    if (!text) throw new Error('Type a name for the signature');
    const fontCss = options.fontCss || SIGNATURE_FONTS[0].css;
    ctx.font = `56px ${fontCss}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, width / 2, height / 2);
  }

  return canvas.toDataURL('image/png');
}

/** Converts a canvas rendered by the signature pad into a transparent PNG data URL. */
export function canvasToSignatureDataUrl(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL('image/png');
}

/**
 * Places a signature PNG onto a PDF page at the given position (top-left origin, points).
 * Returns the modified PDF bytes.
 */
export async function embedSignatureInPdf(
  pdfBytes: Uint8Array,
  signatureDataUrl: string,
  pageNumber: number,
  x: number,
  y: number,
  width: number,
  height: number
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(pdfBytes.slice());
  const pages = pdfDoc.getPages();
  const pageIndex = pageNumber - 1;
  if (pageIndex < 0 || pageIndex >= pages.length) {
    throw new Error(`Page ${pageNumber} does not exist`);
  }
  const page = pages[pageIndex];
  const base64 = signatureDataUrl.split(',')[1];
  const pngBytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const png = await pdfDoc.embedPng(pngBytes);
  const pdfY = page.getHeight() - y - height;
  page.drawImage(png, { x, y: pdfY, width, height });
  return await pdfDoc.save();
}

/** Adds a typed-signature render as vector-like text (fallback path, keeps text selectable). */
export async function embedTypedSignatureText(
  pdfBytes: Uint8Array,
  text: string,
  pageNumber: number,
  x: number,
  y: number,
  fontSize: number
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(pdfBytes.slice());
  const pages = pdfDoc.getPages();
  const page = pages[pageNumber - 1];
  const { StandardFonts } = await import('pdf-lib');
  const font = await pdfDoc.embedFont(StandardFonts.TimesRomanItalic);
  page.drawText(text, {
    x,
    y: page.getHeight() - y - fontSize,
    size: fontSize,
    font,
    color: rgb(0.06, 0.09, 0.16),
  });
  return await pdfDoc.save();
}
