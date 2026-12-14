import React from 'react';
import { CheckCircle2, Loader2, X, XCircle } from 'lucide-react';
import { OcrResult } from '../../../services/ocrService';

export interface StatusMessage {
  type: 'success' | 'error' | 'info';
  text: string;
}

/** Floating status toast at the bottom center of the editor. */
export const StatusToast: React.FC<{ status: StatusMessage; onDismiss: () => void }> = ({ status, onDismiss }) => {
  const styles =
    status.type === 'success'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
      : status.type === 'error'
      ? 'bg-rose-50 border-rose-200 text-rose-800'
      : 'bg-slate-50 border-slate-200 text-slate-700';
  const Icon = status.type === 'success' ? CheckCircle2 : status.type === 'error' ? XCircle : Loader2;

  return (
    <div className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex items-center space-x-2 border rounded-xl px-4 py-2.5 text-sm shadow-lg max-w-lg ${styles}`}>
      <Icon className={`w-4 h-4 shrink-0 ${status.type === 'info' ? 'animate-spin' : ''}`} />
      <span className="whitespace-pre-wrap">{status.text}</span>
      <button onClick={onDismiss} className="ml-2 opacity-60 hover:opacity-100">
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

/** Full-area overlay shown while a byte-level operation runs. */
export const BusyOverlay: React.FC<{ label: string; progress?: number | null }> = ({ label, progress }) => (
  <div className="absolute inset-0 z-40 bg-white/70 backdrop-blur-[1px] flex flex-col items-center justify-center space-y-3">
    <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />
    <p className="text-sm font-semibold text-slate-700">{label}</p>
    {typeof progress === 'number' && (
      <div className="w-56 h-2 bg-slate-200 rounded-full overflow-hidden">
        <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progress}%` }} />
      </div>
    )}
  </div>
);

/** Modal asking for confirmation (e.g. OCR on a page that already has text). */
export const ConfirmDialog: React.FC<{
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ title, message, confirmLabel, onConfirm, onCancel }) => (
  <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4" onClick={onCancel}>
    <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-5" onClick={e => e.stopPropagation()}>
      <h3 className="text-base font-bold text-slate-900 mb-1.5">{title}</h3>
      <p className="text-sm text-slate-600 mb-4">{message}</p>
      <div className="flex justify-end space-x-2">
        <button onClick={onCancel} className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 hover:bg-slate-100">
          Cancel
        </button>
        <button onClick={onConfirm} className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-semibold shadow-sm">
          {confirmLabel}
        </button>
      </div>
    </div>
  </div>
);

/** Floating panel showing OCR results for the current page. */
export const OcrResultPanel: React.FC<{ result: OcrResult; onClose: () => void }> = ({ result, onClose }) => {
  const wordCount = result.words.filter(w => w.text.trim()).length;
  return (
    <div className="absolute bottom-4 right-4 z-30 w-80 bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col max-h-[50vh]">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
        <div>
          <p className="text-sm font-bold text-slate-900">OCR result</p>
          <p className="text-xs text-slate-500">
            {wordCount} words · {Math.round(result.confidence)}% confidence
          </p>
        </div>
        <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="px-4 py-3 overflow-y-auto text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
        {result.fullText.trim() || '(No text recognized)'}
      </div>
    </div>
  );
};
