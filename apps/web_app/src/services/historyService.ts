import { LoadedDocument } from '../types/document';

const DB_NAME = 'universal_doc_editor_db';
// v3: one-time cleanup — drops stale records left over from earlier testing
// so the Prefilled Docs grid starts with only the bundled templates.
const DB_VERSION = 3;
const STORE_NAME = 'recent_documents';
const MAX_RECENT = 12;

export interface RecentDocumentRecord extends LoadedDocument {
  lastOpened: number;
}

export class HistoryService {
  private static dbPromise: Promise<IDBDatabase> | null = null;

  private static getDB(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = (ev: IDBVersionChangeEvent) => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'docId' });
            store.createIndex('lastOpened', 'lastOpened');
          } else if (ev.oldVersion < 3) {
            // Must reuse the upgrade transaction — separate db.transaction()
            // calls throw while the upgrade is in progress.
            request.transaction!.objectStore(STORE_NAME).clear();
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    return this.dbPromise;
  }

  /** Adds or refreshes a document in the recent list (most recent first, capped). */
  static async addRecent(doc: LoadedDocument): Promise<void> {
    try {
      const db = await this.getDB();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: RecentDocumentRecord = { ...doc, lastOpened: Date.now() };
      store.put(record);

      // Prune beyond cap
      const countRequest = store.count();
      countRequest.onsuccess = () => {
        if (countRequest.result > MAX_RECENT) {
          const cursorRequest = store.index('lastOpened').openCursor();
          let toDelete = countRequest.result - MAX_RECENT;
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (cursor && toDelete > 0) {
              cursor.delete();
              toDelete--;
              cursor.continue();
            }
          };
        }
      };
    } catch {
      // History is best-effort; never block the editor on it.
    }
  }

  static async listRecent(): Promise<RecentDocumentRecord[]> {
    try {
      const db = await this.getDB();
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      return await new Promise((resolve, reject) => {
        const request = store.getAll();
        request.onsuccess = () => {
          const rows = (request.result || []) as RecentDocumentRecord[];
          rows.sort((a, b) => b.lastOpened - a.lastOpened);
          resolve(rows.slice(0, MAX_RECENT));
        };
        request.onerror = () => reject(request.error);
      });
    } catch {
      return [];
    }
  }

  static async removeRecent(docId: string): Promise<void> {
    try {
      const db = await this.getDB();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(docId);
    } catch {
      // ignore
    }
  }

  /** Renames a stored document record; no-op when the docId is unknown. */
  static async renameRecent(docId: string, fileName: string): Promise<void> {
    try {
      const db = await this.getDB();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const get = store.get(docId);
      get.onsuccess = () => {
        const record = get.result as RecentDocumentRecord | undefined;
        if (record) {
          record.fileName = fileName;
          store.put(record);
        }
      };
    } catch {
      // History is best-effort; never block the editor on it.
    }
  }
}
