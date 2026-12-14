/**
 * Send Mail support: builds the Gmail-style HTML email for a document and
 * posts it to the local /api/send-mail endpoint (a dev-server middleware that
 * talks to SMTP directly — credentials never reach the browser bundle).
 */

export interface MailContentInput {
  clientName: string;
  docLabel: string;
  /** Absolute URL of the /sign/:token page. */
  viewUrl: string;
}

/** The email body — card layout like the reference template, in the app's orange/white brand. */
export function buildMailHtml({ clientName, docLabel, viewUrl }: MailContentInput): string {
  const esc = (s: string): string =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const name = esc(clientName || 'there');
  const label = esc(docLabel);
  const buttonLabel = `View ${label}`;
  return `
<div style="background:#f5f5f5; padding:24px 12px; font-family: Arial, Helvetica, sans-serif; color:#1f2937;">
  <div style="max-width:660px; margin:0 auto; background:#ffffff; border:1px solid #e5e7eb; border-radius:10px; overflow:hidden;">
    <div style="background:#ea580c; padding:24px 32px;">
      <p style="margin:0 0 4px; font-size:12px; color:#ffedd5; font-weight:bold; letter-spacing:0.5px;">Seamless Global DocSign</p>
      <p style="margin:0; font-size:22px; font-weight:bold; color:#ffffff;">Review and sign required</p>
    </div>
    <div style="padding:32px;">
      <p style="margin:0 0 16px; font-size:14px;">Hello ${name},</p>
      <p style="margin:0 0 16px; font-size:14px;">Here is your ${label}. Kindly review and sign it.</p>
      <hr style="border:none; border-top:1px solid #e5e7eb; margin:24px 0;" />
      <table role="presentation" style="width:100%; border-collapse:collapse; margin:0 0 24px;">
        <tr>
          <td style="font-size:15px; font-weight:bold; padding:8px 0;">${label}</td>
          <td style="text-align:right; padding:8px 0;">
            <a href="${esc(viewUrl)}" style="display:inline-block; background:#ea580c; color:#ffffff; text-decoration:none; font-size:14px; font-weight:bold; padding:12px 24px; border-radius:6px;">${esc(buttonLabel)}</a>
          </td>
        </tr>
      </table>
      <div style="background:#fff7ed; border:1px solid #fed7aa; border-radius:8px; padding:14px 18px; font-size:13px; margin-bottom:24px;">
        <strong style="color:#c2410c;">i</strong>&nbsp; Kindly review and sign the document. Your signature confirms you have read and accepted it.
      </div>
      <p style="margin:0; font-size:14px;">Thank you,</p>
      <p style="margin:4px 0 0; font-size:14px; font-weight:bold;">Seamless Global LLC</p>
    </div>
  </div>
</div>`;
}

export interface MailAttachment {
  /** File name shown in the mail client, e.g. "Signed_Offer_Letter.pdf". */
  filename: string;
  /** Base64 content (without the data: prefix) of the attachment. */
  contentBase64: string;
}

export interface SendMailPayload {
  to: string;
  /** Optional CC recipients — comma-separated addresses, all receive a copy. */
  cc?: string;
  subject: string;
  html: string;
  attachments?: MailAttachment[];
}

/** Posts the mail to the local SMTP middleware. Never throws — returns an error string instead. */
export async function sendMailRequest(payload: SendMailPayload): Promise<string | null> {
  try {
    const res = await fetch('/api/send-mail', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (res.ok && data?.ok) return null;
    return data?.error || `Mail could not be sent (HTTP ${res.status}).`;
  } catch {
    return 'Mail server not reachable. Is the app running with npm run dev?';
  }
}
