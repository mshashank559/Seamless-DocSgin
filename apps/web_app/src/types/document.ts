export type DocumentMode = 'pdf' | 'docx';

export type ToolMode =
  | 'select'
  | 'addText'
  | 'insertImage'
  | 'signature'
  | 'highlight'
  | 'draw'
  | 'shapeRect'
  | 'shapeLine';

/** An editable PDF text run extracted from the page, used for selection-based text editing. */
export interface PdfTextItem {
  str: string;
  x: number; // PDF points, top-left origin of page
  y: number;
  width: number;
  height: number;
  fontSize: number;
  fontName: string;
}

export interface InsertedTextObject {
  id: string;
  type: 'text';
  pageNumber: number; // 1-based
  x: number; // PDF points (from top-left of page)
  y: number; // PDF points (from top-left of page)
  text: string;
  fontSize: number;
  fontFamily: string; // standard PDF font family key, e.g. 'Helvetica'
  color: string; // hex #rrggbb
  isBold: boolean;
  isItalic: boolean;
  width?: number;
  height?: number;
}

export interface InsertedImageObject {
  id: string;
  type: 'image';
  pageNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
  dataUrl: string;
  mimeType: 'image/png' | 'image/jpeg';
}

export interface HighlightObject {
  id: string;
  type: 'highlight';
  pageNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string; // hex, rendered with transparency
}

export interface ShapeObject {
  id: string;
  type: 'shape';
  shape: 'rect' | 'line';
  pageNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  strokeWidth: number;
}

export interface DrawObject {
  id: string;
  type: 'draw';
  pageNumber: number;
  points: { x: number; y: number }[]; // PDF points, top-left origin
  color: string;
  strokeWidth: number;
}

/** Signature placements persist as images so they export with the document. */
export interface SignatureObject {
  id: string;
  type: 'signature';
  pageNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
  dataUrl: string; // transparent PNG data URL
}

export type PlacedObject =
  | InsertedTextObject
  | InsertedImageObject
  | HighlightObject
  | ShapeObject
  | DrawObject
  | SignatureObject;

export interface PdfDocumentMetadata {
  fileName: string;
  fileSize: number;
  pageCount: number;
  bytes: Uint8Array;
}

export interface PageViewportInfo {
  pageNumber: number;
  width: number;
  height: number;
  rotation: number;
}

/** A loaded document moving between screens. */
export interface LoadedDocument {
  docId: string;
  mode: DocumentMode;
  fileName: string;
  bytes: Uint8Array | null; // null until DOCX is re-serialized at export
  openedAt: number;
}

export const PDF_FONT_FAMILIES = [
  'Helvetica',
  'Times New Roman',
  'Courier',
] as const;

export type PdfFontFamily = (typeof PDF_FONT_FAMILIES)[number];
