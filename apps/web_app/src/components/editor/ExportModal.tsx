import React, { useState } from 'react';
import { X, FileDown, FileText, Loader2 } from 'lucide-react';
import { DocumentMode } from '../../types/document';

interface ExportModalProps {
  mode: DocumentMode;
  onClose: () => void;
  /** Performs conversion (if needed) and triggers the download. Throws on failure. */
  onExport: (format: 'pdf' | 'docx') => Promise<void>;
}

export const ExportModal: React.FC<ExportModalProps> = ({ mode, onClose, onExport }) => {
  const [exporting, setExporting] = useState<'pdf' | 'docx' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleExport = async (format: 'pdf' | 'docx') => {
    setExporting(format);
    setError(null);
    try {
      await onExport(format);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Export failed');
    } finally {
      setExporting(null);
    }
  };

  const options: { format: 'pdf' | 'docx'; title: string; desc: string; icon: React.ReactNode }[] = [
    {
      format: 'pdf',
      title: 'PDF Document (.pdf)',
      desc: mode === 'pdf' ? 'Download the edited PDF with all changes' : 'Convert this document to PDF and download',
      icon: <FileDown className="w-5 h-5" />,
    },
    {
      format: 'docx',
      title: 'Word Document (.docx)',
      desc: mode === 'docx' ? 'Download the edited Word document with all changes' : 'Extract and convert this document to an editable Word file',
      icon: <FileText className="w-5 h-5" />,
    },
  ];

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-base font-bold text-slate-900">Export document</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-500 mb-5">
          Choose the output format. The original uploaded file is never modified.
        </p>

        <div className="space-y-3">
          {options.map(opt => (
            <button
              key={opt.format}
              onClick={() => handleExport(opt.format)}
              disabled={exporting !== null}
              className="w-full flex items-center space-x-3 border border-slate-200 rounded-xl px-4 py-3.5 text-left hover:border-indigo-400 hover:bg-indigo-50/50 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                {exporting === opt.format ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  opt.icon
                )}
              </div>
              <div>
                <p className="text-sm font-bold text-slate-800">{opt.title}</p>
                <p className="text-xs text-slate-500">{opt.desc}</p>
              </div>
            </button>
          ))}
        </div>

        {error && (
          <div className="mt-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-3 py-2 text-xs">
            {error}
          </div>
        )}
      </div>
    </div>
  );
};
