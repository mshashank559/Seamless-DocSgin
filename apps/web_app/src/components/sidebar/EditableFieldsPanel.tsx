import React, { useState } from 'react';
import { Check, X } from 'lucide-react';

interface EditableFieldsPanelProps {
  /** Placeholder tokens currently present in the document, e.g. "[CANDIDATE FULL NAME]". */
  fields: string[];
  /** Last value applied per token (a token disappears from the doc once filled). */
  values: Record<string, string>;
  /** Replaces `token` in the document with `value` (called live while typing). */
  onApply: (token: string, value: string) => void;
}

/**
 * Sidebar form for the document's placeholder fields. Clicking a field opens
 * its own input section; typing there replaces the placeholder in the
 * document live, so the result is visible on the page immediately.
 */
export const EditableFieldsPanel: React.FC<EditableFieldsPanelProps> = ({ fields, values, onApply }) => {
  const [active, setActive] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  // Tokens that were opened once — kept listed (as filled) after replacement.
  const [opened, setOpened] = useState<Record<string, boolean>>({});

  const filledExtras = Object.keys(opened).filter(t => !fields.includes(t));
  const rows = [...fields, ...filledExtras];

  const select = (token: string) => {
    setActive(token);
    setDraft('');
    setOpened(t => ({ ...t, [token]: true }));
  };

  const handleChange = (value: string) => {
    setDraft(value);
    // Empty value too: the document must fall back to the placeholder token.
    if (active) onApply(active, value);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Editable Fields</span>
        <span className="text-[10px] font-semibold text-slate-400 bg-slate-100 rounded-full px-1.5 py-0.5">
          {fields.length}
        </span>
      </div>

      {rows.length === 0 ? (
        <p className="text-xs text-slate-400 py-1">No editable fields in this document.</p>
      ) : (
        <ul className="space-y-0.5 max-h-52 overflow-auto pr-0.5">
          {rows.map(token => {
            const filled = !fields.includes(token);
            const isActive = active === token && !filled;
            return (
              <li key={token}>
                {filled ? (
                  <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-md bg-emerald-50 text-emerald-700">
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span className="text-xs truncate flex-1">{values[token] || token}</span>
                  </div>
                ) : (
                  <button
                    onClick={() => select(token)}
                    title={token}
                    className={`w-full text-left px-2 py-1.5 rounded-md text-xs truncate transition-colors ${
                      isActive
                        ? 'bg-indigo-100 text-indigo-800 font-medium'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {token}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Keep the input open while the field is active even after the token
          is replaced, so the user can finish typing the full name or date. */}
      {active && (
        <div className="mt-2 rounded-lg border border-indigo-200 bg-indigo-50/50 p-2.5">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-semibold text-indigo-900 truncate flex-1" title={active}>
              {active}
            </span>
            <button
              onClick={() => setActive(null)}
              className="p-0.5 rounded text-indigo-400 hover:text-indigo-700 hover:bg-indigo-100"
              title="Close field editor"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <input
            data-testid="field-input"
            type="text"
            value={draft}
            autoFocus
            placeholder="Type here — document updates live"
            onChange={e => handleChange(e.target.value)}
            className="w-full px-2.5 py-1.5 text-sm rounded-md border border-indigo-200 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-indigo-400"
          />
          <p className="mt-1 text-[10px] text-indigo-500">Replaces every occurrence in the document as you type.</p>
        </div>
      )}
    </div>
  );
};
