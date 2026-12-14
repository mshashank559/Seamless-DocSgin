import { defineConfig, loadEnv, type Plugin, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';
import nodemailer from 'nodemailer';

type MailTransport = ReturnType<typeof nodemailer.createTransport>;

let transporter: MailTransport | null = null;

function getTransporter(env: Record<string, string>): MailTransport {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(env.SMTP_PORT || 587),
      secure: Number(env.SMTP_PORT || 587) === 465,
      auth: {
        user: env.SMTP_USER,
        pass: (env.SMTP_PASS || '').replace(/\s+/g, ''),
      },
    });
  }
  return transporter;
}

/** Local send-mail endpoint (dev server middleware). Credentials stay in .env, never in the bundle. */
function sendMailPlugin(env: Record<string, string>): Plugin {
  return {
    name: 'local-send-mail',
    configureServer(server: ViteDevServer) {
      server.middlewares.use('/api/send-mail', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ ok: false, error: 'POST only' }));
          return;
        }
        let body = '';
        req.on('data', (chunk: Buffer) => { body += chunk.toString(); });
        req.on('end', async () => {
          try {
            const { to, subject, html, cc, attachments } = JSON.parse(body || '{}') as {
              to?: string;
              cc?: string;
              subject?: string;
              html?: string;
              attachments?: { filename?: string; contentBase64?: string }[];
            };
            if (!to || !/.+@.+\..+/.test(to) || !subject || !html) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: 'to, subject and html are required' }));
              return;
            }
            // Optional CC: comma-separated addresses, every one must look valid.
            const ccList = (cc || '')
              .split(',')
              .map(a => a.trim())
              .filter(a => a.length > 0);
            if (ccList.some(a => !/.+@.+\..+/.test(a))) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: 'one or more CC addresses are invalid' }));
              return;
            }
            if (!env.SMTP_USER || !env.SMTP_PASS) {
              res.statusCode = 500;
              res.end(JSON.stringify({ ok: false, error: 'SMTP credentials missing in .env' }));
              return;
            }
            // Optional base64 attachments (e.g. the signed PDF copy).
            const cleanAttachments = (attachments || [])
              .filter(a => a && typeof a.contentBase64 === 'string' && a.contentBase64.length > 0)
              .map(a => ({
                filename: a.filename || 'attachment.pdf',
                content: Buffer.from(a.contentBase64, 'base64'),
              }));
            const info = await getTransporter(env).sendMail({
              from: `"Seamless Global" <${env.SMTP_USER}>`,
              to,
              ...(ccList.length > 0 ? { cc: ccList.join(', ') } : {}),
              subject,
              html,
              ...(cleanAttachments.length > 0 ? { attachments: cleanAttachments } : {}),
            });
            res.end(JSON.stringify({ ok: true, messageId: info.messageId }));
          } catch (err: unknown) {
            res.statusCode = 502;
            res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'send failed' }));
          }
        });
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Read the whole .env (no prefix filter) — SMTP_* vars are used here only,
  // inside Node, so they are never embedded into the frontend bundle.
  const env = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [react(), sendMailPlugin(env)],
    base: './',
    server: {
      port: 3000
    },
    build: {
      target: 'esnext',
      outDir: 'dist'
    }
  };
});
