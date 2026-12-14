import React from 'react';
import { Save, Check, Loader2, PencilLine } from 'lucide-react';

export type SaveStatus = 'saved' | 'unsaved' | 'saving';

interface SaveControlsProps {
  status: SaveStatus;
  onSave: () => void;
}

/**
 * Save status chip + explicit Save button shown in the editor top bar.
 * "Saved" means the edited bytes are persisted to this browser's storage
 * (recent documents) — not uploaded anywhere.
 */
export const SaveControls: React.FC<SaveControlsProps> = ({ status, onSave }) => {
  const label =
    status === 'saved'
      ? 'All changes saved'
      : status === 'saving'
        ? 'Saving…'
        : 'Unsaved changes';

  return (
    <>
      <span
        className={`hidden sm:inline-flex items-center gap-1.5 text-xs font-medium px-2 py-1 rounded-full border ${
          status === 'saved'
            ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
            : status === 'saving'
              ? 'text-indigo-700 bg-indigo-50 border-indigo-200'
              : 'text-amber-700 bg-amber-50 border-amber-200'
        }`}
        title="Changes are saved to this browser's storage"
      >
        {status === 'saved' ? (
          <Check className="w-3.5 h-3.5" />
        ) : status === 'saving' ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <PencilLine className="w-3.5 h-3.5" />
        )}
        {label}
      </span>
      <button
        onClick={onSave}
        disabled={status !== 'unsaved'}
        title="Save (Ctrl+S)"
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 rounded-lg border border-slate-200 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
      >
        <Save className="w-4 h-4" /> Save
      </button>
    </>
  );
};
