import React from 'react';
import { CheckCircle2 } from 'lucide-react';

export interface MailSentModalProps {
  open: boolean;
  docName: string;
  candidateName: string;
  candidateEmail: string;
  /** Optional CC recipients shown in the confirmation, when any were added. */
  ccEmail?: string | null;
  hrEmail: string;
  /** Clicking OK / Done — the app redirects to the dashboard. */
  onDone: () => void;
}

/** Confirmation popup shown right after a document mail is sent successfully. */
export const MailSentModal: React.FC<MailSentModalProps> = ({
  open,
  docName,
  candidateName,
  candidateEmail,
  ccEmail,
  hrEmail,
  onDone,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" data-testid="mail-sent-modal">
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative w-full max-w-md bg-white rounded-xl shadow-2xl overflow-hidden">
        <div className="flex flex-col items-center gap-3 px-8 pt-8 pb-2 text-center">
          <CheckCircle2 className="w-12 h-12 text-emerald-500" />
          <p className="text-lg font-bold text-slate-800">Mail Sent</p>
          <p className="text-sm text-slate-600 leading-relaxed">
            <span className="font-bold text-slate-800">&ldquo;{docName}&rdquo;</span> has been sent to{' '}
            <span className="font-bold text-slate-800">&ldquo;{candidateName}&rdquo;</span> on this{' '}
            <span className="font-bold text-slate-800">{candidateEmail}</span> through{' '}
            <span className="font-bold text-slate-800">{hrEmail || 'your HR mail account'}</span>.
            {ccEmail && (
              <>
                {' '}CC copy also sent to <span className="font-bold text-slate-800">{ccEmail}</span>.
              </>
            )}
          </p>
        </div>
        <div className="flex justify-center px-8 py-5">
          <button
            onClick={onDone}
            autoFocus
            data-testid="mail-sent-done"
            className="px-10 py-2.5 rounded-full bg-orange-600 text-white text-sm font-bold hover:bg-orange-700 transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
