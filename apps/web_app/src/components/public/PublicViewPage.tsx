import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileText, PenLine, ShieldCheck, Type, Upload, User } from 'lucide-react';
import {
  DocxBlock,
  DocxParagraph,
  DocxRun,
  DocxRunImage,
} from '../../types/docx';
import {
  DocxService,
  replaceTextEverywhere,
} from '../../services/docxService';
import {
  fetchDocumentByToken,
  incrementViewCount,
  logAuditEvent,
  markViewedByToken,
  signDocumentByToken,
  storeSignedPdfUrl,
  PublicDocumentRow,
} from '../../services/cloudDocsService';
import { buildSignedPdfDataUrl, CandidateSigningInfo, longSigningDate } from '../../services/signedPdfService';
import { convertDocxToPdf } from '../../services/conversionService';
import { sendMailRequest, MailAttachment } from '../../services/mailService';
import { getSentDocMeta, SentDocType } from '../../services/sentDocsService';
import { base64FromDataUrl } from '../../services/docxService';

const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  sent: 'Sent',
  viewed: 'Viewed',
  signed: 'Signed',
};

const STATUS_PILL: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600 border-slate-200',
  sent: 'bg-orange-100 text-orange-700 border-orange-200',
  viewed: 'bg-amber-100 text-amber-700 border-amber-200',
  signed: 'bg-emerald-100 text-emerald-700 border-emerald-200',
};

/** HR inbox that receives the signed PDF, plus the candidate's own copy. */
const HR_SIGNING_INBOX = 'hr@seamless-global.com';

/** pt -> px at 96dpi, matching the editor's paper canvas. */
const ptPx = (pt: number): number => Math.round(((pt * 4) / 3) * 100) / 100;

/** Decodes a base64 docx export back to bytes (chunk-safe for large strings). */
const bytesFromBase64 = (b64: string): Uint8Array => {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

/** Encodes PDF bytes into a data URL (for storing / emailing the signed copy). */
const bytesToPdfDataUrl = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return `data:application/pdf;base64,${btoa(binary)}`;
};

/** One styled run of text (or an inline image), exactly as the editor draws it. */
const RunView: React.FC<{ run: DocxRun }> = ({ run }) => {
  if (run.image && run.image.mediaPath === 'signature') {
    // Signature overlay: the underscores stay as the line, the image sits ON it.
    // The span keeps the run's original styling so the text size never changes.
    const textStyle: React.CSSProperties = {
      fontWeight: run.isBold ? 700 : undefined,
      fontStyle: run.isItalic ? 'italic' : undefined,
      color: run.colorHex && run.colorHex !== '#000000' ? run.colorHex : undefined,
      fontFamily: run.fontFamily || undefined,
      fontSize: run.fontSizePt ? `${ptPx(run.fontSizePt)}px` : undefined,
    };
    return (
      <span style={{ position: 'relative', display: 'inline-block', ...textStyle }}>
        {run.text}
        <img
          src={run.image.dataUrl}
          alt=""
          style={{
            position: 'absolute',
            left: 4,
            bottom: -8,
            width: Math.min(ptPx(run.image.widthPt), 180),
            maxHeight: 70,
            objectFit: 'contain',
            objectPosition: 'left bottom',
          }}
        />
      </span>
    );
  }
  if (run.image && !run.image.floating) {
    return (
      <img
        src={run.image.dataUrl}
        alt=""
        style={{ width: ptPx(run.image.widthPt), height: ptPx(run.image.heightPt), verticalAlign: 'baseline' }}
      />
    );
  }
  if (!run.text) return null;
  const style: React.CSSProperties = {
    fontWeight: run.isBold ? 700 : undefined,
    fontStyle: run.isItalic ? 'italic' : undefined,
    textDecoration: [run.isUnderline ? 'underline' : '', run.isStrikethrough ? 'line-through' : ''].filter(Boolean).join(' ') || undefined,
    color: run.colorHex && run.colorHex !== '#000000' ? run.colorHex : undefined,
    backgroundColor: run.highlightHex || undefined,
    fontFamily: run.fontFamily || undefined,
    fontSize: run.fontSizePt ? `${ptPx(run.fontSizePt)}px` : undefined,
  };
  return <span style={style}>{run.text}</span>;
};

/** Static paragraph with the same spacing/alignment rules as the editor. */
const ParagraphView: React.FC<{ p: DocxParagraph; marker: string | null }> = ({ p, marker }) => {
  const isHeading = p.style.startsWith('heading');
  const headingPx: Record<string, number> = { heading1: 32, heading2: 24, heading3: 20 };
  const indent = (p.indentLevel ?? 0) * 48;
  return (
    <div
      style={{
        paddingLeft: marker
          ? 0
          : p.indentTwips && p.indentTwips > 0
            ? `${ptPx(p.indentTwips / 20)}px`
            : (p.indentLevel ?? 0) * 48,
        marginTop: p.spaceBeforePt && p.spaceBeforePt > 0 ? `${ptPx(p.spaceBeforePt)}px` : undefined,
        marginBottom: p.spaceAfterPt && p.spaceAfterPt > 0 ? `${ptPx(p.spaceAfterPt)}px` : undefined,
        display: 'flex',
        gap: marker ? '0.5em' : undefined,
      }}
    >
      {marker && <span className="shrink-0">{marker}</span>}
      <div
        style={{
          flex: '1 1 0%',
          minWidth: 0,
          textAlign: p.alignment,
          lineHeight:
            p.lineHeightPt && p.lineHeightPt > 0
              ? `${ptPx(p.lineHeightPt)}px`
              : p.lineSpacing && p.lineSpacing > 0
                ? p.lineSpacing
                : 1.15,
          fontWeight: isHeading ? 700 : undefined,
          fontSize: isHeading ? `${headingPx[p.style]}px` : undefined,
          minHeight: '1.15em',
        }}
      >
        {p.runs.map(run => (
          <RunView key={run.id} run={run} />
        ))}
      </div>
    </div>
  );
};

/** Read-only document body: paragraphs, tables and page breaks. */
const DocumentBody: React.FC<{ blocks: DocxBlock[] }> = ({ blocks }) => {
  const markers: (string | null)[] = useMemo(() => {
    const out: (string | null)[] = [];
    let counter = 0;
    for (const b of blocks) {
      if (b.type === 'paragraph' && b.data.style === 'numbered') {
        counter += 1;
        out.push(`${counter}.`);
      } else {
        counter = 0;
        out.push(b.type === 'paragraph' && b.data.style === 'bullet' ? '\u2022' : null);
      }
    }
    return out;
  }, [blocks]);

  return (
    <>
      {blocks.map((block, i) => (
        <React.Fragment key={block.id}>
          {block.type === 'paragraph' && <ParagraphView p={block.data} marker={markers[i] || null} />}
          {block.type === 'table' && (
            <table className="w-full my-2 border-collapse">
              {block.data.colWidthsPct && block.data.colWidthsPct.length > 0 && (
                <colgroup>
                  {block.data.colWidthsPct.map((pct, c) => (
                    <col key={c} style={{ width: `${pct}%` }} />
                  ))}
                </colgroup>
              )}
              <tbody>
                {block.data.rows.map(row => (
                  <tr key={row.id}>
                    {row.cells.map(cell => (
                      <td
                        key={cell.id}
                        className={block.data.showBorders === false ? 'align-top' : 'border border-slate-300 align-top'}
                        style={{ fontWeight: cell.isBold ? 700 : 400 }}
                      >
                        {cell.paragraphs && cell.paragraphs.length > 0
                          ? cell.paragraphs.map((p, pi) => <ParagraphView key={pi} p={p} marker={null} />)
                          : cell.text}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {block.type === 'pageBreak' && (
            <div className="my-6 flex items-center gap-3">
              <div className="h-px flex-1 border-t-2 border-dashed border-slate-300" />
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Page break</span>
              <div className="h-px flex-1 border-t-2 border-dashed border-slate-300" />
            </div>
          )}
        </React.Fragment>
      ))}
    </>
  );
};

type LoadState =
  | { phase: 'loading' }
  | { phase: 'invalid'; reason: 'no-token' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; doc: PublicDocumentRow; blocks: DocxBlock[]; headerBlocks: DocxBlock[] };

const formatDate = (iso: string | null): string => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  } catch {
    return iso;
  }
};

export interface PublicViewPageProps {
  /** 'view' = read-only preview (/view-document). 'sign' = review + sign (/sign/:token). */
  mode?: 'view' | 'sign';
  /** Token taken from the /sign/:token path (sign mode). */
  initialToken?: string;
}

/* ------------------------------------------------------------------ */
/* Signature capture: Type / Draw / Upload, then Confirm               */
/* ------------------------------------------------------------------ */

const SIGNATURE_FONTS = [
  { label: 'Great Vibes', css: "'Great Vibes', cursive" },
  { label: 'Alex Brush', css: "'Alex Brush', cursive" },
  { label: 'Monsieur La Doulaise', css: "'Monsieur La Doulaise', cursive" },
];

const SIGNATURE_LINE_RE = /(?:employee|candidate)\s*signature/i;

/** Injects the candidate's signature image into one paragraph's runs,
 *  anchoring it to the underscore line run when present. Returns null when
 *  the paragraph is not a signature line (unless force is set — used to
 *  inject directly into a bare underscore line paragraph). */
function injectSignatureIntoParagraph(p: DocxParagraph, img: DocxRunImage, force = false): DocxParagraph | null {
  const text = p.runs.map(r => r.text).join('');
  if (!force && !SIGNATURE_LINE_RE.test(text)) return null;
  const lineIdx = p.runs.findIndex(r => /_{2,}/.test(r.text));
  if (lineIdx >= 0) {
    const r = p.runs[lineIdx];
    const m = /_{2,}/.exec(r.text);
    if (m && (m.index > 0 || m.index + m[0].length < r.text.length)) {
      const before = r.text.slice(0, m.index);
      const after = r.text.slice(m.index + m[0].length);
      const lineRun: DocxRun = { ...r, id: `${r.id}-sigline`, text: m[0], image: img };
      const split: DocxRun[] = [];
      if (before) split.push({ ...r, id: `${r.id}-pre`, text: before });
      split.push(lineRun);
      if (after) split.push({ ...r, id: `${r.id}-post`, text: after });
      const runs = [...p.runs];
      runs.splice(lineIdx, 1, ...split);
      return { ...p, runs };
    }
    const runs = p.runs.map((rr, i) => (i === lineIdx ? { ...rr, image: img } : rr));
    return { ...p, runs };
  }
  const run: DocxRun = {
    id: `${p.runs[0]?.id ?? 'run'}-signature`,
    text: '',
    isBold: false,
    isItalic: false,
    isUnderline: false,
    fontSizePt: 11,
    colorHex: '#000000',
    fontFamily: 'Arial',
    image: img,
  };
  return { ...p, runs: [...p.runs, run] };
}

/** Injects the candidate's signature image right after the "Employee Signature"
 *  line — in top-level paragraphs AND inside table cells (e.g. the Unpaid
 *  Letter's signature block). */
function injectSignatureIntoBlocks(blocks: DocxBlock[], dataUrl: string, dims: { w: number; h: number }): DocxBlock[] {
  let done = false;
  // Keep the signature a sensible height; shrink the width if needed.
  let widthPt = 140;
  let heightPt = (dims.h / Math.max(1, dims.w)) * widthPt;
  if (heightPt > 55) {
    heightPt = 55;
    widthPt = (dims.w / Math.max(1, dims.h)) * heightPt;
  }
  heightPt = Math.round(heightPt * 10) / 10;
  widthPt = Math.round(widthPt * 10) / 10;
  const img: DocxRunImage = { dataUrl, widthPt, heightPt, mediaPath: 'signature', mimeType: 'image/png' };

  return blocks.map(block => {
    if (done) return block;
    if (block.type === 'paragraph') {
      const updated = injectSignatureIntoParagraph(block.data, img);
      if (updated) {
        done = true;
        return { ...block, data: updated } as DocxBlock;
      }
      return block;
    }
    if (block.type === 'table') {
      let touched = false;
      const rows = block.data.rows.map(row => ({
        ...row,
        cells: row.cells.map(cell => {
          if (touched || !cell.paragraphs) return cell;
          // Find the "Candidate/Employee Signature" label paragraph; the
          // underscore line often lives in its own paragraph just above it
          // (e.g. the Unpaid Letter signature block).
          const cellText = (p: DocxParagraph) => p.runs.map(r => r.text).join('');
          const labelIdx = cell.paragraphs.findIndex(p => SIGNATURE_LINE_RE.test(cellText(p)));
          if (labelIdx < 0) return cell;
          let targetIdx = labelIdx;
          if (!/_{2,}/.test(cellText(cell.paragraphs[labelIdx]))) {
            for (let i = labelIdx - 1; i >= 0; i--) {
              if (/_{2,}/.test(cellText(cell.paragraphs[i]))) {
                targetIdx = i;
                break;
              }
            }
          }
          const updated = injectSignatureIntoParagraph(cell.paragraphs[targetIdx], img, targetIdx !== labelIdx);
          if (!updated) return cell;
          touched = true;
          const paragraphs = cell.paragraphs.map((p, i) => (i === targetIdx ? updated : p));
          return { ...cell, paragraphs };
        }),
      }));
      if (touched) {
        done = true;
        return { ...block, data: { ...block.data, rows } } as DocxBlock;
      }
      return block;
    }
    return block;
  });
}

/** Merges the candidate's portal details and acceptance date into the document
 *  and injects the signature image — producing the exact blocks shown in the
 *  sign-page live preview. The signed PDF is rendered from these same blocks
 *  so the emailed copy matches the preview one-to-one. */
function buildSignedBlocks(
  blocks: DocxBlock[],
  info: { name: string; address: string; contact: string },
  signedAtIso: string,
  signatureDataUrl: string | null,
  sigDims: { w: number; h: number } | null,
): DocxBlock[] {
  const pairs: [string, string][] = [
    ['[EMPLOYEE FULL LEGAL NAME]', info.name],
    ['[EMPLOYEE ACCEPTANCE DATE]', longSigningDate(signedAtIso)],
    ['[EMPLOYEE FULL ADDRESS]', info.address],
    ['[EMPLOYEE ADDRESS]', info.address],
    ['[EMPLOYEE CONTACT NUMBER]', info.contact],
    ['[EMPLOYEE PHONE NUMBER]', info.contact],
    ['[CANDIDATE FULL NAME]', info.name],
    ['[CANDIDATE ADDRESS]', info.address],
    ['[CANDIDATE CONTACT NUMBER]', info.contact],
    ['[CANDIDATE PHONE NUMBER]', info.contact],
  ];
  let next = blocks;
  for (const [token, value] of pairs) {
    if (value) next = replaceTextEverywhere(next, token, value);
  }
  if (signatureDataUrl && sigDims) {
    next = injectSignatureIntoBlocks(next, signatureDataUrl, sigDims);
  }
  return next;
}

/** Crops white/transparent borders off a signature image so it fills its box. */
function trimSignatureImage(dataUrl: string): Promise<string> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0);
      let data: Uint8ClampedArray;
      try {
        data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      } catch {
        resolve(dataUrl);
        return;
      }
      let minX = canvas.width, minY = canvas.height, maxX = -1, maxY = -1;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const i = (y * canvas.width + x) * 4;
          if (data[i + 3] < 10) continue;
          if (data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245) continue;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      if (maxX < 0) {
        resolve(dataUrl);
        return;
      }
      const pad = 8;
      minX = Math.max(0, minX - pad);
      minY = Math.max(0, minY - pad);
      maxX = Math.min(canvas.width - 1, maxX + pad);
      maxY = Math.min(canvas.height - 1, maxY + pad);
      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      const out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      out.getContext('2d')?.drawImage(canvas, minX, minY, w, h, 0, 0, w, h);
      resolve(out.toDataURL('image/png'));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/** Scales a signature image to an exact width (aspect ratio kept). */
function scaleSignatureToWidth(dataUrl: string, targetWidth: number): Promise<string> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const ratio = img.naturalHeight / Math.max(1, img.naturalWidth);
      const w = Math.round(targetWidth);
      const h = Math.max(1, Math.round(w * ratio));
      const out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      const ctx = out.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(out.toDataURL('image/png'));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

/** Renders the typed name onto a 720x220 canvas, like the reference signing flow. */
function createTypedSignature(text: string, fontFamily: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 220;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#1e293b';
  ctx.font = `82px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width - 30);
  return canvas.toDataURL('image/png');
}

/** Signature pad with three capture modes; the parent only receives a confirmed signature. */
const SignaturePad: React.FC<{
  disabled?: boolean;
  /** Prefill the typed name (candidate legal name). */
  defaultName?: string;
  onSignature: (dataUrl: string | null) => void;
}> = ({ disabled, defaultName, onSignature }) => {
  const [tab, setTab] = useState<'type' | 'draw' | 'upload'>('type');
  const [typedName, setTypedName] = useState(defaultName || '');
  const [fontIdx, setFontIdx] = useState(0);
  const [fontsReady, setFontsReady] = useState(false);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Final width (px) of the uploaded signature — the candidate can resize it.
  const [uploadSize, setUploadSize] = useState(320);

  // Draw tab canvas
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [hasInk, setHasInk] = useState(false);

  useEffect(() => {
    let alive = true;
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (fonts?.ready) {
      fonts.ready.then(() => {
        if (alive) setFontsReady(true);
      });
    } else {
      setFontsReady(true);
    }
    return () => {
      alive = false;
    };
  }, []);

  const pos = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    // Pointer capture can throw for synthetic/inactive pointers — never let
    // that break the signing pad.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const { x, y } = pos(e);
    drawingRef.current = true;
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || disabled) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const { x, y } = pos(e);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1e293b';
    ctx.lineTo(x, y);
    ctx.stroke();
    if (!hasInk) setHasInk(true);
  };

  const end = () => {
    drawingRef.current = false;
  };

  const clearDraw = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  };

  const handleUpload = (file: File | null) => {
    setUploadError(null);
    if (!file) return;
    if (!/^image\/(png|jpeg)$/.test(file.type)) {
      setUploadError('Please upload a PNG or JPG image.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setUploadError('Image is too large (max 4 MB).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        // Crop surrounding white space so the signature fills its box.
        void trimSignatureImage(reader.result).then(trimmed => setUploaded(trimmed));
      }
    };
    reader.onerror = () => setUploadError('Could not read that file.');
    reader.readAsDataURL(file);
  };

  // Small canvas previews for the typed options.
  const TypedPreview: React.FC<{ css: string }> = ({ css }) => {
    const ref = useRef<HTMLCanvasElement | null>(null);
    useEffect(() => {
      const canvas = ref.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#1e293b';
      ctx.font = `40px ${css}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(typedName || 'Your name', canvas.width / 2, canvas.height / 2, canvas.width - 16);
    }, [css, typedName, fontsReady]);
    return <canvas ref={ref} width={300} height={76} className="w-full" />;
  };

  const canConfirm =
    (tab === 'type' && typedName.trim().length > 0 && fontsReady) ||
    (tab === 'draw' && hasInk) ||
    (tab === 'upload' && !!uploaded);

  const confirm = async () => {
    let dataUrl: string | null = null;
    if (tab === 'type') {
      // Trim canvas margins so the ink fills the box (no phantom whitespace offsets).
      dataUrl = await scaleSignatureToWidth(
        await trimSignatureImage(createTypedSignature(typedName.trim(), SIGNATURE_FONTS[fontIdx].css)),
        320,
      );
    } else if (tab === 'draw') {
      const raw = canvasRef.current?.toDataURL('image/png') ?? null;
      if (raw) dataUrl = await scaleSignatureToWidth(await trimSignatureImage(raw), 320);
    } else if (uploaded) dataUrl = await scaleSignatureToWidth(uploaded, uploadSize);
    if (!dataUrl) return;
    setConfirmed(dataUrl);
    onSignature(dataUrl);
  };

  const reset = () => {
    setConfirmed(null);
    onSignature(null);
    clearDraw();
    setUploaded(null);
  };

  const tabBtn = (key: 'type' | 'draw' | 'upload', icon: React.ReactNode, label: string) => (
    <button
      type="button"
      onClick={() => setTab(key)}
      disabled={disabled || !!confirmed}
      data-testid={`signature-tab-${key}`}
      className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-bold rounded-lg border transition-all ${
        tab === key
          ? 'bg-orange-50 border-orange-300 text-orange-700'
          : 'bg-white border-slate-200 text-slate-500 hover:border-slate-300'
      } disabled:opacity-50`}
    >
      {icon}
      {label}
    </button>
  );

  if (confirmed) {
    return (
      <div>
        <div className="rounded-lg border-2 border-emerald-300 bg-emerald-50/50 p-2 flex items-center justify-center">
          <img src={confirmed} alt="Signature" className="h-20 object-contain" data-testid="confirmed-signature" />
        </div>
        <div className="flex items-center justify-between mt-2">
          <p className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1">
            <Check className="w-3.5 h-3.5" /> Signature confirmed
          </p>
          <button
            type="button"
            onClick={reset}
            disabled={disabled}
            className="text-xs font-bold text-slate-500 hover:text-slate-700 disabled:opacity-40 px-2 py-1"
          >
            Change
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex gap-2 mb-3">
        {tabBtn('type', <Type className="w-3.5 h-3.5" />, 'Type')}
        {tabBtn('draw', <PenLine className="w-3.5 h-3.5" />, 'Draw')}
        {tabBtn('upload', <Upload className="w-3.5 h-3.5" />, 'Upload')}
      </div>

      {tab === 'type' && (
        <div>
          <input
            value={typedName}
            onChange={e => setTypedName(e.target.value)}
            placeholder="Type your full name"
            disabled={disabled}
            data-testid="typed-signature-input"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-200 focus:border-orange-400"
          />
          <div className="grid grid-cols-3 gap-2 mt-3">
            {SIGNATURE_FONTS.map((f, i) => (
              <button
                key={f.label}
                type="button"
                onClick={() => setFontIdx(i)}
                className={`rounded-lg border-2 bg-white p-1 transition-all ${
                  fontIdx === i ? 'border-orange-400 ring-2 ring-orange-100' : 'border-slate-200 hover:border-slate-300'
                }`}
                title={f.label}
              >
                <TypedPreview css={f.css} />
              </button>
            ))}
          </div>
        </div>
      )}

      {tab === 'draw' && (
        <div>
          <canvas
            ref={canvasRef}
            width={640}
            height={180}
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={end}
            onPointerLeave={end}
            className="w-full touch-none rounded-lg border-2 border-dashed border-slate-300 bg-white cursor-crosshair disabled:opacity-60"
            style={{ height: 180 }}
          />
          <div className="flex items-center justify-between mt-2">
            <p className="text-xs text-slate-400">Sign inside the box above (mouse or finger).</p>
            <button
              type="button"
              onClick={clearDraw}
              disabled={disabled || !hasInk}
              className="text-xs font-bold text-slate-500 hover:text-slate-700 disabled:opacity-40 px-2 py-1"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {tab === 'upload' && (
        <div>
          <label
            className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed ${
              uploaded ? 'border-emerald-300 bg-emerald-50/40' : 'border-slate-300 bg-white'
            } py-8 cursor-pointer hover:border-orange-300 transition-all`}
          >
            {uploaded ? (
              <img
                src={uploaded}
                alt="Uploaded signature"
                style={{ width: uploadSize, maxWidth: '100%' }}
                className="object-contain"
              />
            ) : (
              <>
                <Upload className="w-6 h-6 text-slate-400" />
                <span className="text-sm font-semibold text-slate-600">Click to upload a signature image</span>
                <span className="text-xs text-slate-400">PNG or JPG, up to 4 MB</span>
              </>
            )}
            <input
              type="file"
              accept="image/png,image/jpeg"
              className="hidden"
              disabled={disabled}
              data-testid="signature-upload-input"
              onChange={e => handleUpload(e.target.files?.[0] ?? null)}
            />
          </label>
          {uploaded && (
            <div className="mt-3">
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-600">Signature size</label>
                <span className="text-xs text-slate-400">Drag to make it smaller or bigger</span>
              </div>
              <input
                type="range"
                min={120}
                max={560}
                value={uploadSize}
                onChange={e => setUploadSize(Number(e.target.value))}
                data-testid="signature-size-slider"
                className="w-full accent-orange-600"
              />
            </div>
          )}
          {uploadError && <p className="mt-2 text-xs font-semibold text-rose-600">{uploadError}</p>}
        </div>
      )}

      <button
        type="button"
        onClick={confirm}
        disabled={disabled || !canConfirm}
        data-testid="confirm-signature"
        className="mt-4 w-full py-2.5 rounded-xl bg-slate-900 text-white font-bold text-sm hover:bg-slate-800 transition-all disabled:opacity-40"
      >
        Confirm Signature
      </button>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* The page                                                            */
/* ------------------------------------------------------------------ */

const PublicViewPage: React.FC<PublicViewPageProps> = ({ mode = 'view', initialToken }) => {
  const isSignMode = mode === 'sign';
  const [state, setState] = useState<LoadState>({ phase: 'loading' });
  const countedForRef = useRef<string | null>(null);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  const [signedAt, setSignedAt] = useState<string | null>(null);

  // The app shell sets body overflow-hidden for the editor's internal
  // scrolling — the public page needs normal document scroll instead.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'auto';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // Candidate portal details (left panel) — merged live into the preview.
  const [candidate, setCandidate] = useState<CandidateSigningInfo>({ name: '', address: '', contact: '' });
  const [legalAccepted, setLegalAccepted] = useState(false);

  // Natural size of the confirmed signature, so it can be placed on the
  // "Employee Signature" line of the live preview at the right proportions.
  const [sigDims, setSigDims] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    if (!signatureDataUrl) {
      setSigDims(null);
      return;
    }
    let alive = true;
    const img = new Image();
    img.onload = () => {
      if (alive) setSigDims({ w: img.naturalWidth, h: img.naturalHeight });
    };
    img.src = signatureDataUrl;
    return () => {
      alive = false;
    };
  }, [signatureDataUrl]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const token = initialToken?.trim() || new URLSearchParams(window.location.search).get('token') || '';
      if (!token.trim()) {
        setState({ phase: 'invalid', reason: 'no-token' });
        return;
      }
      const row = await fetchDocumentByToken(token);
      if (cancelled) return;
      if (!row) {
        setState({ phase: 'error', message: 'This document link is not valid or the document no longer exists.' });
        return;
      }

      // Opening the link flips the dashboard status to "Viewed" (while draft/sent).
      void markViewedByToken(token);

      // Read the document the candidate is meant to see: the HR-edited export
      // when it exists (spacing/edits included), otherwise the raw template.
      try {
        const meta = getSentDocMeta(row.type as SentDocType);
        const docId = `public-view-${row.id}`;
        let parsed;
        if (row.edited_docx) {
          try {
            parsed = await DocxService.loadDocx(bytesFromBase64(row.edited_docx), docId, meta.fileName);
          } catch {
            parsed = null; // Corrupt export — fall back to the template below.
          }
        }
        if (!parsed) {
          const base = import.meta.env.BASE_URL || '/';
          const res = await fetch(`${base}${meta.templatePath}`.replace(/\/{2,}/g, '/'));
          if (!res.ok) throw new Error(`template unavailable (${res.status})`);
          const bytes = new Uint8Array(await res.arrayBuffer());
          parsed = await DocxService.loadDocx(bytes, docId, meta.fileName);
        }
        let blocks = parsed.blocks;
        const fields = row.fields && typeof row.fields === 'object' ? row.fields : {};
        for (const [tokenKey, value] of Object.entries(fields)) {
          if (value) blocks = replaceTextEverywhere(blocks, tokenKey, value);
        }
        if (cancelled) return;
        setState({ phase: 'ready', doc: row, blocks, headerBlocks: parsed.headerBlocks ?? [] });
        // Prefill the candidate name from the recipient recorded by HR.
        setCandidate(c => ({ ...c, name: row.client_name || '' }));

        // One view counted per browser session per document (best-effort).
        const countedKey = `nb_view_counted_${row.id}`;
        if (sessionStorage.getItem(countedKey) !== '1' && countedForRef.current !== row.id) {
          countedForRef.current = row.id;
          sessionStorage.setItem(countedKey, '1');
          void incrementViewCount(row.id, row.view_count ?? 0);
          // Audit trail: the client opened the document link.
          void logAuditEvent(row.id, row.client_name || 'Client', 'viewed', {
            source: isSignMode ? 'sign-page' : 'view-page',
          });
        }
      } catch (err: any) {
        if (cancelled) return;
        setState({ phase: 'error', message: `Could not load the document: ${err?.message || 'load failed'}` });
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, []);

  const alreadySigned = state.phase === 'ready' && state.doc.status === 'signed';
  const formComplete = candidate.name.trim().length > 0;
  const canSubmit = isSignMode && !!signatureDataUrl && formComplete && legalAccepted && !signing && !alreadySigned;

  // Live preview: candidate details merged in as they type (acceptance date shows today until signed).
  const previewBlocks = useMemo(() => {
    if (state.phase !== 'ready' || !isSignMode || alreadySigned) return state.phase === 'ready' ? state.blocks : [];
    const info = {
      name: candidate.name.trim(),
      address: candidate.address.trim(),
      contact: candidate.contact.trim(),
    };
    // Place the confirmed signature on the signature line.
    return buildSignedBlocks(state.blocks, info, new Date().toISOString(), signatureDataUrl, sigDims);
  }, [state, isSignMode, alreadySigned, candidate, signatureDataUrl, sigDims]);

  const sendSignedCopyMails = async (
    row: PublicDocumentRow,
    pdfDataUrl: string,
    signedIso: string,
  ): Promise<void> => {
    const label = getSentDocMeta(row.type as SentDocType).label;
    const attachment: MailAttachment = {
      filename: `Signed_${label.replace(/\s+/g, '_')}.pdf`,
      contentBase64: base64FromDataUrl(pdfDataUrl),
    };
    const signedDate = longSigningDate(signedIso);
    const hrHtml = `
<div style="background:#f5f5f5; padding:24px 12px; font-family:Arial,Helvetica,sans-serif; color:#1f2937;">
  <div style="max-width:660px; margin:0 auto; background:#ffffff; border:1px solid #e5e7eb; border-radius:10px; overflow:hidden;">
    <div style="background:#ea580c; padding:24px 32px;">
      <p style="margin:0 0 4px; font-size:12px; color:#ffedd5; font-weight:bold; letter-spacing:0.5px;">Seamless Global DocSign</p>
      <p style="margin:0; font-size:22px; font-weight:bold; color:#ffffff;">Document signed</p>
    </div>
    <div style="padding:32px;">
      <p style="margin:0 0 16px; font-size:14px;">Hello HR team,</p>
      <p style="margin:0 0 16px; font-size:14px;">
        <strong>${row.client_name || 'The candidate'}</strong> signed the <strong>${label}</strong> on ${signedDate}.
        The complete signed document is attached to this email.
      </p>
      <p style="margin:0; font-size:14px;">Seamless Global LLC — automated signing portal</p>
    </div>
  </div>
</div>`;
    const candidateHtml = `
<div style="background:#f5f5f5; padding:24px 12px; font-family:Arial,Helvetica,sans-serif; color:#1f2937;">
  <div style="max-width:660px; margin:0 auto; background:#ffffff; border:1px solid #e5e7eb; border-radius:10px; overflow:hidden;">
    <div style="background:#ea580c; padding:24px 32px;">
      <p style="margin:0 0 4px; font-size:12px; color:#ffedd5; font-weight:bold; letter-spacing:0.5px;">Seamless Global DocSign</p>
      <p style="margin:0; font-size:22px; font-weight:bold; color:#ffffff;">Your signed copy</p>
    </div>
    <div style="padding:32px;">
      <p style="margin:0 0 16px; font-size:14px;">Hello ${row.client_name || 'there'},</p>
      <p style="margin:0 0 16px; font-size:14px;">
        Thank you for signing the <strong>${label}</strong> on ${signedDate}. A copy of the signed document is attached for your records.
      </p>
      <p style="margin:0; font-size:14px;">Thank you,</p>
      <p style="margin:4px 0 0; font-size:14px; font-weight:bold;">Seamless Global LLC</p>
    </div>
  </div>
</div>`;

    // HR copy first (primary), candidate copy second. Best-effort — a mail
    // failure never blocks the signing confirmation.
    const hrErr = await sendMailRequest({
      to: HR_SIGNING_INBOX,
      subject: `${label} signed by ${row.client_name || 'candidate'} (${signedDate})`,
      html: hrHtml,
      attachments: [attachment],
    });
    if (hrErr) {
      void logAuditEvent(row.id, row.client_name || 'Client', 'email_failed', { target: HR_SIGNING_INBOX, error: hrErr });
    } else {
      void logAuditEvent(row.id, row.client_name || 'Client', 'emailed', { target: HR_SIGNING_INBOX, attachment: 'signed-pdf' });
    }
    if (row.client_email && /.+@.+\..+/.test(row.client_email)) {
      const candErr = await sendMailRequest({
        to: row.client_email,
        subject: `Your signed ${label} — Seamless Global`,
        html: candidateHtml,
        attachments: [attachment],
      });
      if (candErr) {
        void logAuditEvent(row.id, row.client_name || 'Client', 'email_failed', { target: row.client_email, error: candErr });
      } else {
        void logAuditEvent(row.id, row.client_name || 'Client', 'emailed', { target: row.client_email, attachment: 'signed-pdf' });
      }
    }
  };

  const handleSubmitSignature = async () => {
    if (!isSignMode || !initialToken || !signatureDataUrl || signing || alreadySigned || !formComplete) return;
    setSigning(true);
    setSignError(null);
    const ok = await signDocumentByToken(initialToken, signatureDataUrl);
    if (ok) {
      const signedIso = new Date().toISOString();
      setSignedAt(signedIso);
      if (state.phase === 'ready') {
        const row = state.doc;
        // Audit trail: the client signed the document.
        void logAuditEvent(row.id, candidate.name.trim() || row.client_name || 'Client', 'signed', {
          signed_at: signedIso,
          contact: candidate.contact.trim(),
        });
        // Generate the full signed-letter PDF (best-effort) and store it so HR
        // can download it from the dashboard. Rendered with the SAME pipeline
        // as the Export button, from the exact blocks the candidate saw in the
        // live preview (details merged + signature on the line).
        let pdfDataUrl: string | null = null;
        const signedInfo = {
          name: candidate.name.trim(),
          address: candidate.address.trim(),
          contact: candidate.contact.trim(),
        };
        const signedBlocks = buildSignedBlocks(state.blocks, signedInfo, signedIso, signatureDataUrl, sigDims);
        try {
          const bytes = await convertDocxToPdf([...state.headerBlocks, ...signedBlocks]);
          pdfDataUrl = bytesToPdfDataUrl(bytes);
        } catch {
          pdfDataUrl = null;
        }
        if (!pdfDataUrl) {
          // Fallback: summary renderer so the signing confirmation is never blocked.
          try {
            pdfDataUrl = await buildSignedPdfDataUrl({
              clientName: signedInfo.name || row.client_name,
              clientCompany: row.client_company,
              docLabel: getSentDocMeta(row.type as SentDocType).label,
              signedAtIso: signedIso,
              signatureDataUrl: signatureDataUrl,
              fields: row.fields ?? {},
              blocks: signedBlocks,
              headerBlocks: state.headerBlocks,
              candidate: signedInfo,
            });
          } catch {
            // Signed copy generation must never block the signing confirmation.
          }
        }
        if (pdfDataUrl) {
          void storeSignedPdfUrl(row.id, pdfDataUrl);
          await sendSignedCopyMails(row, pdfDataUrl, signedIso);
        }
      }
    } else {
      setSignError('Could not save the signature. Check your connection and try again.');
    }
    setSigning(false);
  };

  const detailsCard = state.phase === 'ready' && (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 mb-8 flex flex-wrap items-center gap-x-8 gap-y-3">
      <div className="flex items-center gap-3 min-w-0">
        <User className="w-4 h-4 text-orange-500 shrink-0" />
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Recipient</p>
          <p className="text-sm font-bold text-slate-800 truncate">{state.doc.client_name || '—'}</p>
        </div>
      </div>
      <div>
        <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Company</p>
        <p className="text-sm font-semibold text-slate-700">{state.doc.client_company || '—'}</p>
      </div>
      <div>
        <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Document</p>
        <p className="text-sm font-semibold text-slate-700">{getSentDocMeta(state.doc.type as SentDocType).label}</p>
      </div>
      <div>
        <p className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Created</p>
        <p className="text-sm font-semibold text-slate-700">{formatDate(state.doc.created_at)}</p>
      </div>
      <div className="ml-auto">
        <span className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-full border ${STATUS_PILL[state.doc.status] ?? STATUS_PILL.draft}`}>
          <span className="w-1.5 h-1.5 rounded-full bg-current" />
          {STATUS_LABELS[state.doc.status] ?? state.doc.status}
        </span>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#fff8f3] flex flex-col">
      {/* Public header — no HR navigation here */}
      <header className="bg-white border-b border-slate-200 px-6 py-3 flex items-center gap-3">
        <div className="w-9 h-9 rounded-lg bg-orange-600 text-white font-extrabold flex items-center justify-center">D</div>
        <div>
          <p className="text-sm font-bold text-slate-900 leading-tight">Doc Editor</p>
          <p className="text-xs text-slate-400 leading-tight">Seamless Global</p>
        </div>
        <span className="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 bg-slate-100 rounded-full px-3 py-1">
          <ShieldCheck className="w-3.5 h-3.5" />
          {isSignMode ? 'Review and sign' : 'Read-only preview'}
        </span>
      </header>

      <main className="flex-1 w-full">
        {state.phase === 'loading' && (
          <div className="max-w-xl mx-auto px-6 py-20 text-center text-sm text-slate-500">Loading document…</div>
        )}

        {state.phase === 'invalid' && (
          <div className="max-w-xl mx-auto px-6 py-20 text-center">
            <FileText className="w-10 h-10 mx-auto text-slate-300 mb-3" />
            <h1 className="text-lg font-bold text-slate-800 mb-1">No document link</h1>
            <p className="text-sm text-slate-500">
              This page shows a shared document. Open the link you received (it contains a <code>?token=…</code> part).
            </p>
          </div>
        )}

        {state.phase === 'error' && (
          <div className="max-w-xl mx-auto px-6 py-20 text-center">
            <FileText className="w-10 h-10 mx-auto text-slate-300 mb-3" />
            <h1 className="text-lg font-bold text-slate-800 mb-1">Document unavailable</h1>
            <p className="text-sm text-slate-500">{state.message}</p>
          </div>
        )}

        {state.phase === 'ready' && (
          <div className="max-w-[1500px] mx-auto px-6 py-8">
            {detailsCard}

            {isSignMode && !alreadySigned && !signedAt ? (
              /* Signing portal: form panel on the left, live paper preview on the right */
              <div className="flex flex-col lg:flex-row items-start gap-6">
                <div className="w-full lg:w-[400px] shrink-0 lg:sticky lg:top-6 space-y-5">
                  {/* Candidate details */}
                  <div className="bg-white border border-slate-200 shadow-sm rounded-2xl p-5">
                    <h2 className="text-base font-bold text-slate-900 mb-1">Your details</h2>
                    <p className="text-xs text-slate-500 mb-4">These are filled into the document as you type.</p>
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-bold text-slate-600 mb-1">Employee Name *</label>
                        <input
                          value={candidate.name}
                          onChange={e => setCandidate(c => ({ ...c, name: e.target.value }))}
                          disabled={signing}
                          data-testid="candidate-name"
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-200 focus:border-orange-400"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Signature */}
                  <div className="bg-white border border-slate-200 shadow-sm rounded-2xl p-5">
                    <h2 className="text-base font-bold text-slate-900 mb-3">Signature</h2>
                    <SignaturePad
                      disabled={signing}
                      defaultName={state.doc.client_name || ''}
                      onSignature={setSignatureDataUrl}
                    />
                  </div>

                  {/* Legal agreement + submit */}
                  <div className="bg-white border border-slate-200 shadow-sm rounded-2xl p-5">
                    <label className="flex items-start gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={legalAccepted}
                        onChange={e => setLegalAccepted(e.target.checked)}
                        disabled={signing || !signatureDataUrl}
                        data-testid="legal-checkbox"
                        className="mt-0.5 w-4 h-4 accent-orange-600"
                      />
                      <span className="text-xs text-slate-600 leading-relaxed">
                        I agree that this electronic signature is legally binding and that the information above is accurate.
                      </span>
                    </label>
                    {signError && <p className="mt-3 text-sm font-semibold text-rose-600">{signError}</p>}
                    <button
                      onClick={handleSubmitSignature}
                      disabled={!canSubmit}
                      data-testid="submit-signature"
                      className="mt-4 w-full py-3 rounded-xl bg-orange-600 text-white font-bold text-sm hover:bg-orange-700 transition-all disabled:opacity-50"
                    >
                      {signing ? 'Submitting…' : 'Submit & Sign'}
                    </button>
                    <p className="mt-2 text-[11px] text-slate-400 text-center">
                      A signed copy is emailed to HR and to you automatically.
                    </p>
                  </div>
                </div>

                {/* Live document preview */}
                <div className="flex-1 min-w-0">
                  <div
                    className="mx-auto bg-white shadow-xl rounded-sm origin-top"
                    style={{ width: 816, maxWidth: '100%', minHeight: 1056, padding: '96px 88px' }}
                    data-testid="document-paper"
                  >
                    <DocumentBody blocks={state.headerBlocks} />
                    <DocumentBody blocks={previewBlocks} />
                  </div>
                </div>
              </div>
            ) : (
              /* Read-only preview, or the post-signing confirmation view */
              <>
                <div
                  className="mx-auto bg-white shadow-xl rounded-sm"
                  style={{ width: 816, maxWidth: '100%', minHeight: 1056, padding: '96px 88px' }}
                >
                  <DocumentBody blocks={state.headerBlocks} />
                  <DocumentBody blocks={state.blocks} />
                </div>

                {isSignMode && (alreadySigned || signedAt) && (
                  <div className="max-w-2xl mx-auto mt-8 bg-emerald-50 border border-emerald-200 rounded-2xl p-6 text-center">
                    <ShieldCheck className="w-8 h-8 mx-auto text-emerald-600 mb-2" />
                    <h2 className="text-lg font-bold text-emerald-800 mb-1">Signed complete</h2>
                    <p className="text-sm text-emerald-700 mb-4">
                      Signed on {formatDate(signedAt ?? state.doc.signed_at)}. A copy has been emailed to you and to HR. No further action is needed.
                    </p>
                    {(signatureDataUrl || state.doc.client_signature) && (
                      <img
                        src={signatureDataUrl ?? state.doc.client_signature ?? undefined}
                        alt="Signature"
                        className="mx-auto h-20 bg-white rounded-lg border border-emerald-200"
                      />
                    )}
                  </div>
                )}
              </>
            )}

            <p className="text-center text-xs text-slate-400 mt-6">
              {isSignMode
                ? 'Fill in your details, sign, and submit to confirm you have read and accepted the document.'
                : 'This is a read-only preview. You do not need to sign anything to view this document.'}
            </p>
          </div>
        )}
      </main>
    </div>
  );
};

export { PublicViewPage };
