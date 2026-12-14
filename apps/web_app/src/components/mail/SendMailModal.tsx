import React, { useEffect, useState } from 'react';
import { X, Send, AlertCircle } from 'lucide-react';

export interface SendMailModalProps {
  open: boolean;
  /** Prefilled from the details entered at the start of the wizard. */
  clientName: string;
  clientEmail: string;
  docLabel: string;
  onClose: () => void;
  onSend: (to: string, subject: string, cc: string) => void;
  sending: boolean;
  error: string | null;
}

/** Gmail-style compose popup for mailing the document link to the client. */
export const SendMailModal: React.FC<SendMailModalProps> = ({
  open,
  clientName,
  clientEmail,
  docLabel,
  onClose,
  onSend,
  sending,
  error,
}) => {
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState('');

  // Reset the fields every time the popup opens, prefilled from the wizard details.
  useEffect(() => {
    if (open) {
      setTo(clientEmail);
      setCc('');
      setSubject(`${clientName} - ${docLabel}`);
    }
  }, [open, clientEmail, clientName, docLabel]);

  if (!open) return null;

  // Optional CC — when filled, every comma-separated address must look valid.
  const ccList = cc.split(',').map(a => a.trim()).filter(a => a.length > 0);
  const ccInvalid = ccList.length > 0 && ccList.some(a => !/.+@.+\..+/.test(a));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end p-0 sm:p-6" data-testid="send-mail-modal">
      <div className="absolute inset-0 bg-black/40" onClick={sending ? undefined : onClose} />
      <div className="relative w-full sm:w-[640px] bg-white rounded-t-xl sm:rounded-xl shadow-2xl overflow-hidden">
        {/* Title bar */}
        <div className="flex items-center justify-between bg-[#f2f6fc] px-4 py-3">
          <p className="text-sm font-semibold text-slate-700">New Message</p>
          <button
            onClick={onClose}
            disabled={sending}
            title="Close"
            className="p-1 rounded text-slate-500 hover:bg-slate-200 transition-colors disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* To */}
        <div className="px-4 border-b border-slate-200">
          <div className="flex items-center gap-2 py-2.5">
            <span className="text-xs font-bold text-slate-400 shrink-0">To</span>
            <input
              value={to}
              onChange={e => setTo(e.target.value)}
              disabled={sending}
              data-testid="mail-to"
              placeholder="recipient@email.com"
              className="flex-1 text-sm text-slate-800 outline-none disabled:opacity-60"
            />
          </div>
        </div>

        {/* Cc — optional extra recipients who receive a copy */}
        <div className="px-4 border-b border-slate-200">
          <div className={`flex items-center gap-2 py-2.5 ${ccInvalid ? 'bg-rose-50' : ''}`}>
            <span className="text-xs font-bold text-slate-400 shrink-0">Cc</span>
            <input
              value={cc}
              onChange={e => setCc(e.target.value)}
              disabled={sending}
              data-testid="mail-cc"
              placeholder="cc@email.com (comma-separated for multiple)"
              className={`flex-1 text-sm text-slate-800 outline-none disabled:opacity-60 ${ccInvalid ? 'text-rose-600' : ''}`}
            />
          </div>
          {ccInvalid && (
            <p className="pb-2 text-xs font-semibold text-rose-600">One or more CC addresses are invalid.</p>
          )}
        </div>

        {/* Subject */}
        <div className="px-4 border-b border-slate-200">
          <input
            value={subject}
            onChange={e => setSubject(e.target.value)}
            disabled={sending}
            data-testid="mail-subject"
            placeholder="Subject"
            className="w-full py-2.5 text-sm font-semibold text-slate-800 outline-none disabled:opacity-60"
          />
        </div>

        {/* Body preview — exactly what the client receives */}
        <div className="px-6 py-5 bg-[#f5f5f5] max-h-[340px] overflow-y-auto" data-testid="mail-preview">
          <div style={{ fontFamily: 'Arial, Helvetica, sans-serif', color: '#1f2937' }}>
            <div style={{ maxWidth: 560, margin: '0 auto', background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: 10, overflow: 'hidden' }}>
              <div style={{ background: '#ea580c', padding: '20px 24px' }}>
                <p style={{ margin: '0 0 4px', fontSize: 12, color: '#ffedd5', fontWeight: 'bold', letterSpacing: 0.5 }}>Seamless Global DocSign</p>
                <p style={{ margin: 0, fontSize: 20, fontWeight: 'bold', color: '#ffffff' }}>Review and sign required</p>
              </div>
              <div style={{ padding: 24 }}>
                <p style={{ margin: '0 0 16px', fontSize: 14 }}>Hello {clientName || 'there'},</p>
                <p style={{ margin: '0 0 16px', fontSize: 14 }}>Here is your {docLabel}. Kindly review and sign it.</p>
                <hr style={{ border: 'none', borderTop: '1px solid #e5e7eb', margin: '24px 0' }} />
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <tbody>
                    <tr>
                      <td style={{ fontSize: 15, fontWeight: 'bold', padding: '8px 0' }}>{docLabel}</td>
                      <td style={{ textAlign: 'right', padding: '8px 0' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            background: '#ea580c',
                            color: '#ffffff',
                            fontSize: 14,
                            fontWeight: 'bold',
                            padding: '12px 24px',
                            borderRadius: 6,
                          }}
                        >
                          View {docLabel}
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
                <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 8, padding: '14px 18px', fontSize: 13, marginTop: 24, marginBottom: 24 }}>
                  <strong style={{ color: '#c2410c' }}>i</strong>&nbsp; Kindly review and sign the document. Your signature confirms you have read and accepted it.
                </div>
                <p style={{ margin: 0, fontSize: 14 }}>Thank you,</p>
                <p style={{ margin: '4px 0 0', fontSize: 14, fontWeight: 'bold' }}>Seamless Global LLC</p>
              </div>
            </div>
          </div>
        </div>

        {error && (
          <div className="flex items-center gap-2 px-4 py-2 bg-rose-50 border-t border-rose-100">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <p className="text-xs font-semibold text-rose-600">{error}</p>
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-4 py-3 bg-[#f2f6fc]">
          <button
            onClick={() => onSend(to.trim(), subject.trim(), ccList.join(', '))}
            disabled={sending || !to.trim() || !subject.trim() || ccInvalid || !/.+@.+\..+/.test(to)}
            data-testid="mail-send"
            className="flex items-center gap-2 px-5 py-2 rounded-full bg-orange-600 text-white text-sm font-bold hover:bg-orange-700 transition-colors disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            {sending ? 'Sending…' : 'Send'}
          </button>
        </div>
      </div>
    </div>
  );
};
