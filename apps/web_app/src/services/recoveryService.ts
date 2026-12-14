import { PlacedObject } from '../types/document';
import { DocxBlock } from '../types/docx';

export interface RecoverySession {
  docId: string;
  documentMode: 'pdf' | 'docx';
  fileName: string;
  timestamp: number;
  pdfData?: {
    fileBytes: Uint8Array;
    placedObjects: PlacedObject[];
  };
  docxData?: {
    blocks: DocxBlock[];
  };
}

const DB_NAME = 'universal_doc_editor_db';
const DB_VERSION = 1;
const STORE_NAME = 'recovery_snapshots';
const METADATA_KEY = 'ude_recovery_active_session';

export class RecoveryService {
  private static dbPromise: Promise<IDBDatabase> | null = null;

  private static getDB(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
          return reject(new Error('IndexedDB not supported'));
        }
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'docId' });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    return this.dbPromise;
  }

  /**
   * Saves an active snapshot to IndexedDB and records active session metadata in localStorage.
   */
  static async saveSnapshot(session: RecoverySession): Promise<void> {
    try {
      const db = await this.getDB();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      // Clone Uint8Array so it can be structured-cloned cleanly by IndexedDB
      const snapshotToStore = {
        ...session,
        timestamp: Date.now(),
      };

      store.put(snapshotToStore);

      // Record metadata in localStorage for instant cold-launch detection
      localStorage.setItem(
        METADATA_KEY,
        JSON.stringify({
          docId: session.docId,
          documentMode: session.documentMode,
          fileName: session.fileName,
          timestamp: snapshotToStore.timestamp,
        })
      );
    } catch (e) {
      console.warn('Failed to save recovery snapshot:', e);
    }
  }

  /**
   * Retrieves the most recent recovery session if one exists.
   */
  static async getActiveRecoverySession(): Promise<RecoverySession | null> {
    try {
      const meta = localStorage.getItem(METADATA_KEY);
      if (!meta) return null;

      const { docId } = JSON.parse(meta);
      const db = await this.getDB();
      return new Promise(resolve => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(docId);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch (e) {
      console.warn('Failed to retrieve recovery session:', e);
      return null;
    }
  }

  /**
   * Clears the active recovery session after clean exit or explicit discard.
   */
  static async clearActiveSession(): Promise<void> {
    try {
      const meta = localStorage.getItem(METADATA_KEY);
      if (meta) {
        const { docId } = JSON.parse(meta);
        const db = await this.getDB();
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(docId);
        localStorage.removeItem(METADATA_KEY);
      }
    } catch (e) {
      console.warn('Failed to clear recovery session:', e);
    }
  }
}
