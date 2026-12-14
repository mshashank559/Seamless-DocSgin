/**
 * Local persistence for the DocSign-style document flow (drafts created for
 * clients). Kept in its own database so upgrades to the editor history never
 * touch these records. No cloud, no fake data — everything here is real,
 * user-created state stored offline in IndexedDB.
 */

const DB_NAME = 'nb_docsign_local';
const DB_VERSION = 1;
const STORE_NAME = 'sent_documents';

export type SentStatus = 'draft' | 'sent' | 'viewed' | 'signed';

export type SentDocType = 'experience' | 'offer' | 'unpaid';

export interface SentDocTypeMeta {
  type: SentDocType;
  label: string;
  shortLabel: string;
  desc: string;
  /** Template source (matches PrefilledDoc.path). */
  templatePath: string;
  fileName: string;
}

export const SENT_DOC_TYPES: SentDocTypeMeta[] = [
  {
    type: 'experience',
    label: 'Experience Letter',
    shortLabel: 'Experience',
    desc: 'Experience letter with editable candidate, designation and date fields.',
    templatePath: 'prefilled/Experience_Letter.docx',
    fileName: 'Experience_Letter.docx',
  },
  {
    type: 'offer',
    label: 'Offer Letter',
    shortLabel: 'Offer',
    desc: 'Seamless Global offer letter template — opens with editable fields.',
    templatePath: 'prefilled/Seamless_Global_Editable_Offer_Letter_Template.docx',
    fileName: 'Seamless_Global_Editable_Offer_Letter_Template.docx',
  },
  {
    type: 'unpaid',
    label: 'Unpaid Letter',
    shortLabel: 'Unpaid',
    desc: 'Unpaid dues letter with editable client and amount fields.',
    templatePath: 'prefilled/Unpaid_Letter.docx',
    fileName: 'Unpaid_Letter.docx',
  },
];

export function getSentDocMeta(type: SentDocType): SentDocTypeMeta {
  return SENT_DOC_TYPES.find(d => d.type === type) || SENT_DOC_TYPES[0];
}

export interface SentDocumentRecord {
  id: string;
  docType: SentDocType;
  status: SentStatus;
  clientName: string;
  clientEmail: string;
  clientCompany: string;
  viewCount: number;
  /** Editable-field values filled in the editor, keyed by placeholder token. */
  fields?: Record<string, string>;
  /** Base64 of the HR-edited .docx (set when the document is mailed). */
  editedDocxB64?: string;
  createdAt: number;
  updatedAt: number;
}

export class SentDocsService {
  private static dbPromise: Promise<IDBDatabase> | null = null;

  private static getDB(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            store.createIndex('createdAt', 'createdAt');
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    return this.dbPromise;
  }

  static async list(): Promise<SentDocumentRecord[]> {
    try {
      const db = await this.getDB();
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      return await new Promise((resolve, reject) => {
        const request = store.getAll();
        request.onsuccess = () => {
          const rows = (request.result || []) as SentDocumentRecord[];
          rows.sort((a, b) => b.createdAt - a.createdAt);
          resolve(rows);
        };
        request.onerror = () => reject(request.error);
      });
    } catch {
      return [];
    }
  }

  static async put(record: SentDocumentRecord): Promise<void> {
    try {
      const db = await this.getDB();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
    } catch {
      // Best-effort persistence; never block the UI on it.
    }
  }

  static async remove(id: string): Promise<void> {
    try {
      const db = await this.getDB();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
    } catch {
      // ignore
    }
  }
}
