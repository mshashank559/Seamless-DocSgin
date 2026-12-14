/** An inline image carried by a run (extracted from w:drawing/wp:inline). */
/** Positioning info of a floating (wp:anchor) drawing, kept for lossless re-export. */
export interface DocxImageFloating {
  offsetXEmu: number; // wp:positionH/wp:posOffset
  offsetYEmu: number; // wp:positionV/wp:posOffset
  fromH: string; // positionH @relativeFrom (page, column, margin, ...)
  fromV: string; // positionV @relativeFrom
  behindDoc: boolean; // wp:anchor @behindDoc
}

export interface DocxRunImage {
  dataUrl: string; // data:<mime>;base64,...
  widthPt: number; // from wp:extent @cx (EMU / 12700)
  heightPt: number; // from wp:extent @cy
  mediaPath: string; // package path, e.g. word/media/image1.png
  mimeType: string; // e.g. image/png
  /** Present when the source drawing was floating (wp:anchor) rather than inline. */
  floating?: DocxImageFloating;
}

export interface DocxRun {
  id: string;
  text: string;
  isBold: boolean;
  isItalic: boolean;
  isUnderline: boolean;
  isStrikethrough?: boolean;
  fontSizePt: number; // e.g. 12
  colorHex: string; // e.g. #000000
  highlightHex?: string; // e.g. #FFFF00; undefined = no highlight
  fontFamily: string; // e.g. Arial, Times New Roman
  image?: DocxRunImage; // inline image; rendered as <img>, exported as w:drawing
}

export type ParagraphStyle = 'normal' | 'heading1' | 'heading2' | 'heading3' | 'bullet' | 'numbered';

export type TextAlignment = 'left' | 'center' | 'right' | 'justify';

export interface DocxParagraph {
  id: string;
  style: ParagraphStyle;
  alignment: TextAlignment;
  runs: DocxRun[];
  lineSpacing?: number; // multiplier, e.g. 1, 1.15, 1.5, 2
  lineHeightPt?: number; // fixed line height (w:lineRule="exact"), in points
  spaceBeforePt?: number; // extra gap above the paragraph, in points
  spaceAfterPt?: number; // extra gap below the paragraph, in points
  indentLevel?: number; // 0-8, each level = 0.5 inch
  indentTwips?: number; // exact left indent from w:ind w:left, in twips
}

export interface DocxTableCell {
  id: string;
  text: string;
  isBold?: boolean;
  /** Full paragraphs (with run formatting) parsed from the cell. When present,
   * export/preview/PDF render these instead of the flat `text`. */
  paragraphs?: DocxParagraph[];
}

export interface DocxTableRow {
  id: string;
  cells: DocxTableCell[];
}

export interface DocxTable {
  id: string;
  rows: DocxTableRow[];
  /** Relative column widths (percent, sums to ~100). Absent = equal columns. */
  colWidthsPct?: number[];
  /** False when the source table hides its borders (e.g. layout tables). */
  showBorders?: boolean;
}

export type DocxBlock =
  | { type: 'paragraph'; id: string; data: DocxParagraph }
  | { type: 'table'; id: string; data: DocxTable }
  | { type: 'pageBreak'; id: string };

export interface ParsedDocxDocument {
  fileName: string;
  blocks: DocxBlock[];
  /** Read-only content of the document header (e.g. company logo), shown above the body. */
  headerBlocks?: DocxBlock[];
}
