/**
 * Cloud persistence for the DocSign-style document flow. Mirrors local
 * IndexedDB drafts into the Supabase `documents` table (see nbp-docsign
 * schema). All calls are best-effort: when Supabase is not configured or the
 * network is down the app keeps working from IndexedDB and failures are
 * silently ignored so the UI is never blocked.
 */

import { SentDocumentRecord } from './sentDocsService';
import { getSupabase } from './supabaseService';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only records created with a UUID id can be mirrored (Supabase PK is uuid). */
export const isSyncableId = (id: string): boolean => UUID_RE.test(id);

const toIso = (ms: number): string => new Date(ms).toISOString();

/** Finds or creates the matching row in `clients` and returns its id. */
async function resolveClientId(sb: NonNullable<ReturnType<typeof getSupabase>>, record: SentDocumentRecord): Promise<string | null> {
  const email = record.clientEmail.trim();
  if (!email) return null;

  const { data: existing } = await sb
    .from('clients')
    .select('id')
    .eq('email', email)
    .limit(1);

  if (existing && existing.length > 0) return existing[0].id as string;

  const { data: created, error } = await sb
    .from('clients')
    .insert({ name: record.clientName, email, company: record.clientCompany || null })
    .select('id')
    .single();

  if (error) return null;
  return (created?.id as string) ?? null;
}

/** Mirrors a draft record into the `documents` table (upsert by id). */
export async function syncDraftPut(record: SentDocumentRecord): Promise<void> {
  const sb = getSupabase();
  if (!sb || !isSyncableId(record.id)) return;

  try {
    const clientId = await resolveClientId(sb, record);
    const payload = {
      id: record.id,
      type: record.docType,
      status: record.status,
      client_id: clientId,
      client_name: record.clientName,
      client_email: record.clientEmail,
      client_company: record.clientCompany || null,
      fields: record.fields ?? {},
      view_count: record.viewCount,
      created_at: toIso(record.createdAt),
      // Only overwrite when the caller brings an export; otherwise keep the
      // stored one (later field-only syncs must not wipe the edited docx).
      ...(record.editedDocxB64 !== undefined ? { edited_docx: record.editedDocxB64 } : {}),
    };
    const { error } = await sb.from('documents').upsert(payload);
    if (error && record.editedDocxB64 !== undefined) {
      // Column may not exist yet (pre-migration) — retry without the export
      // so sending never breaks; the candidate then sees the template.
      const { edited_docx: _omit, ...rest } = payload;
      await sb.from('documents').upsert(rest);
    }
  } catch {
    // Best-effort: offline or blocked by RLS must never break the UI.
  }
}

/** Removes the mirrored row from `documents` (and its client link is kept). */
export async function syncDraftDelete(id: string): Promise<void> {
  const sb = getSupabase();
  if (!sb || !isSyncableId(id)) return;

  try {
    await sb.from('documents').delete().eq('id', id);
  } catch {
    // Best-effort.
  }
}

/** The document row as the public view page receives it. */
export interface PublicDocumentRow {
  id: string;
  type: string;
  status: string;
  client_name: string;
  client_email: string;
  client_company: string | null;
  fields: Record<string, string> | null;
  view_count: number | null;
  created_at: string | null;
  signing_token: string | null;
  signed_at: string | null;
  client_signature: string | null;
  /** Base64 of the HR-edited .docx — the exact document that was mailed. */
  edited_docx: string | null;
}

/** Looks a document up by its signing token (used by the public view page). */
export async function fetchDocumentByToken(token: string): Promise<PublicDocumentRow | null> {
  const sb = getSupabase();
  if (!sb || !token.trim()) return null;

  const columns = 'id, type, status, client_name, client_email, client_company, fields, view_count, created_at, signing_token, signed_at, client_signature, edited_docx';
  let { data, error } = await sb
    .from('documents')
    .select(columns)
    .eq('signing_token', token.trim())
    .maybeSingle();

  if (error) {
    // Column may not exist yet (pre-migration) — load without the export.
    ({ data, error } = await sb
      .from('documents')
      .select(columns.replace(', edited_docx', ''))
      .eq('signing_token', token.trim())
      .maybeSingle());
  }

  if (error || !data) return null;
  return { ...(data as PublicDocumentRow), edited_docx: (data as PublicDocumentRow).edited_docx ?? null };
}

/** Returns the signing token of a mirrored draft (for the dashboard share link). */
export async function fetchSigningToken(id: string): Promise<string | null> {
  const sb = getSupabase();
  if (!sb || !isSyncableId(id)) return null;

  const { data, error } = await sb
    .from('documents')
    .select('signing_token')
    .eq('id', id)
    .maybeSingle();

  if (error || !data) return null;
  return (data.signing_token as string) ?? null;
}

/** Counts one public view (best-effort; the dashboard shows this number). */
export async function incrementViewCount(id: string, current: number): Promise<void> {
  const sb = getSupabase();
  if (!sb || !isSyncableId(id)) return;

  try {
    await sb
      .from('documents')
      .update({ view_count: current + 1 })
      .eq('id', id);
  } catch {
    // Best-effort.
  }
}

/** Marks a publicly opened document as viewed (only while it is still draft/sent). */
export async function markViewedByToken(token: string): Promise<void> {
  const sb = getSupabase();
  if (!sb || !token.trim()) return;

  try {
    await sb
      .from('documents')
      .update({ status: 'viewed' })
      .eq('signing_token', token.trim())
      .in('status', ['draft', 'sent']);
  } catch {
    // Best-effort.
  }
}

/** Signs a document publicly: stores the drawn signature and flips the status. */
export async function signDocumentByToken(token: string, signatureDataUrl: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !token.trim() || !signatureDataUrl.startsWith('data:image/')) return false;

  const { error } = await sb
    .from('documents')
    .update({
      status: 'signed',
      signed_at: new Date().toISOString(),
      client_signature: signatureDataUrl,
    })
    .eq('signing_token', token.trim());

  return !error;
}

/* ------------------------------------------------------------------ */
/* Audit trail (audit_trail table: id, document_id, actor, event,      */
/* metadata, created_at) — one row per real action on a document.      */
/* ------------------------------------------------------------------ */

export interface AuditEventRow {
  id?: number;
  document_id: string;
  actor: string | null;
  event: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

/** Records one action in the audit trail (best-effort, never blocks the UI). */
export async function logAuditEvent(
  documentId: string,
  actor: string,
  event: string,
  metadata?: Record<string, unknown>,
): Promise<void> {
  const sb = getSupabase();
  if (!sb || !isSyncableId(documentId)) return;

  try {
    await sb.from('audit_trail').insert({
      document_id: documentId,
      actor,
      event,
      metadata: metadata ?? null,
    });
  } catch {
    // Best-effort: offline or blocked by RLS must never break the UI.
  }
}

/** Returns a document's audit events, oldest first. */
export async function fetchAuditTrail(documentId: string): Promise<AuditEventRow[]> {
  const sb = getSupabase();
  if (!sb || !isSyncableId(documentId)) return [];

  try {
    const { data, error } = await sb
      .from('audit_trail')
      .select('id, document_id, actor, event, metadata, created_at')
      .eq('document_id', documentId)
      .order('created_at', { ascending: true });
    if (error || !data) return [];
    return data as AuditEventRow[];
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Tracking (live status for the dashboard + reports)                  */
/* ------------------------------------------------------------------ */

/** The documents table row as the dashboard tracking panel receives it. */
export interface DocumentTrackingRow {
  id: string;
  type: string;
  status: string;
  client_name: string;
  client_email: string;
  client_company: string | null;
  view_count: number | null;
  created_at: string | null;
  sent_at: string | null;
  signed_at: string | null;
  client_signature: string | null;
  signed_pdf_url: string | null;
}

/** Live row of one document (cloud is the source of truth for status). */
export async function fetchDocumentById(id: string): Promise<DocumentTrackingRow | null> {
  const sb = getSupabase();
  if (!sb || !isSyncableId(id)) return null;

  try {
    const { data, error } = await sb
      .from('documents')
      .select('id, type, status, client_name, client_email, client_company, view_count, created_at, sent_at, signed_at, client_signature, signed_pdf_url')
      .eq('id', id)
      .maybeSingle();
    if (error || !data) return null;
    return data as DocumentTrackingRow;
  } catch {
    return null;
  }
}

/** All mirrored documents (reports page — cloud truth, newest first). */
export async function fetchDocumentsAll(): Promise<DocumentTrackingRow[]> {
  const sb = getSupabase();
  if (!sb) return [];

  try {
    const { data, error } = await sb
      .from('documents')
      .select('id, type, status, client_name, client_email, client_company, view_count, created_at, sent_at, signed_at, client_signature, signed_pdf_url')
      .order('created_at', { ascending: false });
    if (error || !data) return [];
    return data as DocumentTrackingRow[];
  } catch {
    return [];
  }
}

/** Stamps sent_at the first time the document is emailed to the client. */
export async function markSentById(id: string): Promise<void> {
  const sb = getSupabase();
  if (!sb || !isSyncableId(id)) return;

  try {
    await sb.from('documents').update({ sent_at: new Date().toISOString() }).eq('id', id);
  } catch {
    // Best-effort.
  }
}

/* ------------------------------------------------------------------ */
/* Signed PDF copy (documents.signed_pdf_url holds the data URL)       */
/* ------------------------------------------------------------------ */

/** Stores the generated signed-copy PDF (data URL) on the document row. */
export async function storeSignedPdfUrl(id: string, pdfDataUrl: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !isSyncableId(id) || !pdfDataUrl.startsWith('data:application/pdf')) return false;

  try {
    const { error } = await sb.from('documents').update({ signed_pdf_url: pdfDataUrl }).eq('id', id);
    return !error;
  } catch {
    return false;
  }
}

/** Returns the stored signed-copy PDF data URL, if one was generated. */
export async function fetchSignedPdfUrl(id: string): Promise<string | null> {
  const sb = getSupabase();
  if (!sb || !isSyncableId(id)) return null;

  try {
    const { data, error } = await sb
      .from('documents')
      .select('signed_pdf_url')
      .eq('id', id)
      .maybeSingle();
    if (error || !data) return null;
    return (data.signed_pdf_url as string) ?? null;
  } catch {
    return null;
  }
}
