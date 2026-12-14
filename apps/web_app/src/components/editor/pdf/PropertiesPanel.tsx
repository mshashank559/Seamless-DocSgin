import React, { useState } from 'react';
import { Bold, Italic, Trash2, X } from 'lucide-react';
import { PDF_FONT_FAMILIES, PlacedObject } from '../../../types/document';

interface PropertiesPanelProps {
  object: PlacedObject;
  onUpdate: (patch: Partial<PlacedObject>) => void;
  onDelete: () => void;
  onClose: () => void;
}

const labelCls = 'text-[11px] font-semibold text-slate-500 uppercase tracking-wide';
const inputCls =
  'w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:border-indigo-500';

/** Right-side panel for editing the properties of the selected placed object. */
export const PropertiesPanel: React.FC<PropertiesPanelProps> = ({ object, onUpdate, onDelete, onClose }) => {
  const [error, setError] = useState<string | null>(null);

  const updateNumber = (field: 'width' | 'height' | 'fontSize' | 'strokeWidth', raw: string, min: number) => {
    const v = parseFloat(raw);
    if (isNaN(v) || v < min) {
      setError(`Value must be a number >= ${min}`);
      return;
    }
    setError(null);
    onUpdate({ [field]: v } as Partial<PlacedObject>);
  };

  return (
    <aside className="w-60 shrink-0 bg-white border-l border-slate-200 overflow-y-auto">
      <div className="p-4">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-bold text-slate-900 capitalize">
            {object.type === 'shape' ? `${object.shape} shape` : object.type}
          </h3>
          <button onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3.5">
          {object.type === 'text' && (
            <>
              <div>
                <label className={labelCls}>Content</label>
                <textarea
                  value={object.text}
                  onChange={e => onUpdate({ text: e.target.value } as Partial<PlacedObject>)}
                  rows={3}
                  className={`${inputCls} mt-1 resize-y`}
                />
              </div>
              <div>
                <label className={labelCls}>Font family</label>
                <select
                  value={object.fontFamily}
                  onChange={e => onUpdate({ fontFamily: e.target.value } as Partial<PlacedObject>)}
                  className={`${inputCls} mt-1`}
                >
                  {PDF_FONT_FAMILIES.map(f => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Font size (pt)</label>
                <input
                  type="number"
                  min={4}
                  value={object.fontSize}
                  onChange={e => updateNumber('fontSize', e.target.value, 4)}
                  className={`${inputCls} mt-1`}
                />
              </div>
              <div>
                <label className={labelCls}>Color</label>
                <input
                  type="color"
                  value={object.color}
                  onChange={e => onUpdate({ color: e.target.value } as Partial<PlacedObject>)}
                  className="mt-1 w-full h-9 rounded-lg border border-slate-300 cursor-pointer"
                />
              </div>
              <div className="flex space-x-2">
                <button
                  onClick={() => onUpdate({ isBold: !object.isBold } as Partial<PlacedObject>)}
                  className={`flex-1 flex items-center justify-center py-1.5 rounded-lg border text-sm font-semibold transition-all ${
                    object.isBold ? 'bg-indigo-50 border-indigo-400 text-indigo-700' : 'border-slate-300 text-slate-600'
                  }`}
                >
                  <Bold className="w-4 h-4" />
                </button>
                <button
                  onClick={() => onUpdate({ isItalic: !object.isItalic } as Partial<PlacedObject>)}
                  className={`flex-1 flex items-center justify-center py-1.5 rounded-lg border text-sm transition-all ${
                    object.isItalic ? 'bg-indigo-50 border-indigo-400 text-indigo-700' : 'border-slate-300 text-slate-600'
                  }`}
                >
                  <Italic className="w-4 h-4" />
                </button>
              </div>
            </>
          )}

          {(object.type === 'image' || object.type === 'signature') && (
            <>
              <img src={object.dataUrl} alt="preview" className="w-full rounded-lg border border-slate-200 bg-slate-50 object-contain max-h-28" />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={labelCls}>Width (pt)</label>
                  <input
                    type="number"
                    min={8}
                    value={Math.round(object.width)}
                    onChange={e => updateNumber('width', e.target.value, 8)}
                    className={`${inputCls} mt-1`}
                  />
                </div>
                <div>
                  <label className={labelCls}>Height (pt)</label>
                  <input
                    type="number"
                    min={8}
                    value={Math.round(object.height)}
                    onChange={e => updateNumber('height', e.target.value, 8)}
                    className={`${inputCls} mt-1`}
                  />
                </div>
              </div>
            </>
          )}

          {(object.type === 'highlight' || object.type === 'shape' || object.type === 'draw') && (
            <>
              <div>
                <label className={labelCls}>Color</label>
                <input
                  type="color"
                  value={object.color}
                  onChange={e => onUpdate({ color: e.target.value } as Partial<PlacedObject>)}
                  className="w-full h-9 rounded-lg border border-slate-300 cursor-pointer"
                />
              </div>
              {object.type !== 'highlight' && (
                <div>
                  <label className={labelCls}>Stroke width (pt)</label>
                  <input
                    type="number"
                    min={0.5}
                    step={0.5}
                    value={object.strokeWidth}
                    onChange={e => updateNumber('strokeWidth', e.target.value, 0.5)}
                    className={inputCls}
                  />
                </div>
              )}
              {object.type === 'highlight' && (
                <p className="text-xs text-slate-400">
                  Highlight is rendered semi-transparent over the page content.
                </p>
              )}
            </>
          )}

          {error && (
            <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-lg px-2.5 py-1.5 text-xs">{error}</div>
          )}

          <button
            onClick={onDelete}
            className="w-full flex items-center justify-center space-x-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 rounded-lg py-2 text-sm font-semibold"
          >
            <Trash2 className="w-4 h-4" />
            <span>Delete object</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
