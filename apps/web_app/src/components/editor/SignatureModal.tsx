import React, { useRef, useState } from 'react';
import { X, PenTool, Keyboard, Upload, Trash2 } from 'lucide-react';
import {
  SignatureSource,
  SIGNATURE_FONTS,
  renderSignatureToDataUrl,
} from '../../services/signatureService';

interface SignatureModalProps {
  onClose: () => void;
  /** Resolves with a transparent PNG data URL of the signature. */
  onApply: (dataUrl: string) => void;
}

const PAD_WIDTH = 560;
const PAD_HEIGHT = 180;

export const SignatureModal: React.FC<SignatureModalProps> = ({ onClose, onApply }) => {
  const [tab, setTab] = useState<SignatureSource>('draw');
  const [typedName, setTypedName] = useState('');
  const [fontCss, setFontCss] = useState<string>(SIGNATURE_FONTS[0].css);
  const [hasInk, setHasInk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadedImage, setUploadedImage] = useState<string | null>(null);

  const padRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * PAD_WIDTH,
      y: ((e.clientY - rect.top) / rect.height) * PAD_HEIGHT,
    };
  };

  const startDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    lastPointRef.current = getPoint(e);
  };

  const moveDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = padRef.current?.getContext('2d');
    const last = lastPointRef.current;
    if (!ctx || !last) return;
    const p = getPoint(e);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    lastPointRef.current = p;
    setHasInk(true);
  };

  const endDraw = () => {
    drawingRef.current = false;
    lastPointRef.current = null;
  };

  const clearPad = () => {
    const ctx = padRef.current?.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, PAD_WIDTH, PAD_HEIGHT);
    setHasInk(false);
  };

  const handleUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => setUploadedImage(reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleApply = () => {
    setError(null);
    try {
      if (tab === 'draw') {
        const canvas = padRef.current;
        if (!canvas || !hasInk) {
          setError('Draw your signature in the box first.');
          return;
        }
        onApply(canvas.toDataURL('image/png'));
      } else if (tab === 'type') {
        if (!typedName.trim()) {
          setError('Type the name for your signature.');
          return;
        }
        const dataUrl = renderSignatureToDataUrl('type', {
          text: typedName,
          fontCss,
          color: '#0f172a',
          canvasWidth: PAD_WIDTH,
          canvasHeight: PAD_HEIGHT,
        });
        onApply(dataUrl);
      } else {
        if (!uploadedImage) {
          setError('Upload a signature image (PNG with transparent background works best).');
          return;
        }
        onApply(uploadedImage);
      }
    } catch (err: any) {
      setError(err?.message || 'Could not create signature');
    }
  };

  const tabs: { key: SignatureSource; label: string; icon: React.ReactNode }[] = [
    { key: 'draw', label: 'Draw', icon: <PenTool className="w-3.5 h-3.5" /> },
    { key: 'type', label: 'Type', icon: <Keyboard className="w-3.5 h-3.5" /> },
    { key: 'upload', label: 'Upload', icon: <Upload className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full p-6" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-bold text-slate-900">Add signature</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex space-x-1 bg-slate-100 rounded-xl p-1 mb-4">
          {tabs.map(t => (
            <button
              key={t.key}
              onClick={() => {
                setTab(t.key);
                setError(null);
              }}
              className={`flex-1 flex items-center justify-center space-x-1.5 py-2 rounded-lg text-xs font-semibold transition-all ${
                tab === t.key ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* Draw pad */}
        {tab === 'draw' && (
          <div>
            <canvas
              ref={padRef}
              width={PAD_WIDTH}
              height={PAD_HEIGHT}
              onPointerDown={startDraw}
              onPointerMove={moveDraw}
              onPointerUp={endDraw}
              onPointerLeave={endDraw}
              className="w-full border-2 border-dashed border-slate-300 rounded-xl bg-slate-50 touch-none cursor-crosshair"
              style={{ aspectRatio: `${PAD_WIDTH}/${PAD_HEIGHT}` }}
            />
            <div className="flex justify-between mt-2">
              <span className="text-xs text-slate-400">Draw with mouse, pen or finger</span>
              <button
                onClick={clearPad}
                className="text-xs text-slate-500 hover:text-rose-600 flex items-center space-x-1"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>
            </div>
          </div>
        )}

        {/* Typed */}
        {tab === 'type' && (
          <div className="space-y-3">
            <input
              type="text"
              value={typedName}
              onChange={e => setTypedName(e.target.value)}
              placeholder="Type your full name"
              className="w-full border border-slate-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-indigo-500"
            />
            <div className="flex flex-wrap gap-2">
              {SIGNATURE_FONTS.map(f => (
                <button
                  key={f.name}
                  onClick={() => setFontCss(f.css)}
                  className={`px-3 py-1.5 rounded-lg border text-sm transition-all ${
                    fontCss === f.css
                      ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                  style={{ fontFamily: f.css }}
                >
                  {typedName || 'Signature'}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Upload */}
        {tab === 'upload' && (
          <div>
            <label className="block border-2 border-dashed border-slate-300 rounded-xl p-6 text-center cursor-pointer hover:border-indigo-400 transition-all">
              <input
                type="file"
                accept="image/png,image/jpeg"
                className="hidden"
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (file) handleUpload(file);
                }}
              />
              {uploadedImage ? (
                <img src={uploadedImage} alt="Signature preview" className="max-h-28 mx-auto object-contain" />
              ) : (
                <div>
                  <Upload className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                  <p className="text-sm text-slate-500">Click to upload a signature image</p>
                  <p className="text-xs text-slate-400 mt-1">PNG with transparent background recommended</p>
                </div>
              )}
            </label>
          </div>
        )}

        {error && (
          <div className="mt-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-3 py-2 text-xs">
            {error}
          </div>
        )}

        <div className="flex justify-end space-x-2 mt-5">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            onClick={handleApply}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-semibold shadow-sm"
          >
            Apply signature
          </button>
        </div>
      </div>
    </div>
  );
};
