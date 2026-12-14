import React, { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { PdfTextItem } from '../../../types/document';

interface TextEditPopoverProps {
  item: PdfTextItem;
  zoom: number;
  onApply: (replacement: string) => void;
  onClose: () => void;
}

/**
 * Inline popover shown when clicking an existing PDF text run. Shows the
 * original string and a replacement input; applying performs genuine
 * content-stream surgery via PdfService.replaceTextInContentStream.
 */
export const TextEditPopover: React.FC<TextEditPopoverProps> = ({ item, zoom, onApply, onClose }) => {
  const [replacement, setReplacement] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const apply = () => {
    if (!replacement.trim()) return;
    onApply(replacement);
  };

  const left = Math.max(4, item.x * zoom);
  const top = Math.max(4, (item.y + item.height) * zoom + 6);

  return (
    <div
      className="absolute z-20 bg-white rounded-xl shadow-xl border border-slate-200 p-3 w-64"
      style={{ left, top }}
      onClick={e => e.stopPropagation()}
      onPointerDown={e => e.stopPropagation()}
    >
      <div className="flex items-center justify-between mb-2">
        <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Edit PDF text</p>
        <button onClick={onClose} className="p-0.5 rounded text-slate-400 hover:bg-slate-100 hover:text-slate-600">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 mb-2 truncate">
        {item.str || '(empty)'}
      </p>
      <input
        ref={inputRef}
        type="text"
        value={replacement}
        onChange={e => setReplacement(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') apply();
          if (e.key === 'Escape') onClose();
        }}
        placeholder="Replacement text"
        className="w-full border border-slate-300 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:border-indigo-500"
      />
      <button
        onClick={apply}
        disabled={!replacement.trim()}
        className="mt-2 w-full flex items-center justify-center space-x-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg py-1.5 text-xs font-semibold"
      >
        <Check className="w-3.5 h-3.5" />
        <span>Replace in document</span>
      </button>
    </div>
  );
};
