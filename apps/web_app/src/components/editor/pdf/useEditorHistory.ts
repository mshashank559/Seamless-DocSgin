import { useCallback, useRef, useState } from 'react';
import { PlacedObject } from '../../../types/document';

/** A single undoable snapshot: byte-level file state plus placed objects. */
export interface EditorSnapshot {
  fileBytes: Uint8Array | null;
  placedObjects: PlacedObject[];
}

const MAX_HISTORY = 60;

/**
 * Unified undo/redo history over both placed-object edits and byte-level
 * operations (rotate/delete/merge/stream surgery/page numbers). Byte-level
 * ops always replace bytes with fresh immutable copies, so sharing references
 * between snapshots is safe.
 */
export function useEditorHistory(initialBytes: Uint8Array | null, initialObjects: PlacedObject[]) {
  const [state, setState] = useState<EditorSnapshot>({
    fileBytes: initialBytes,
    placedObjects: initialObjects,
  });
  const stateRef = useRef(state);
  stateRef.current = state;

  const pastRef = useRef<EditorSnapshot[]>([]);
  const futureRef = useRef<EditorSnapshot[]>([]);
  const [, bumpVersion] = useState(0);

  /** Snapshots the current committed state so subsequent mutations are undoable. */
  const checkpoint = useCallback(() => {
    pastRef.current.push({ ...stateRef.current });
    if (pastRef.current.length > MAX_HISTORY) pastRef.current.shift();
    futureRef.current = [];
    bumpVersion(v => v + 1);
  }, []);

  /** Replaces state without touching history (initial load, recovery seed). */
  const replaceState = useCallback((next: EditorSnapshot) => {
    pastRef.current = [];
    futureRef.current = [];
    stateRef.current = next;
    setState(next);
  }, []);

  const undo = useCallback(() => {
    const prev = pastRef.current.pop();
    if (!prev) return;
    futureRef.current.push({ ...stateRef.current });
    stateRef.current = prev;
    setState(prev);
    bumpVersion(v => v + 1);
  }, []);

  const redo = useCallback(() => {
    const next = futureRef.current.pop();
    if (!next) return;
    pastRef.current.push({ ...stateRef.current });
    stateRef.current = next;
    setState(next);
    bumpVersion(v => v + 1);
  }, []);

  return {
    state,
    stateRef,
    setState,
    checkpoint,
    replaceState,
    undo,
    redo,
    canUndo: pastRef.current.length > 0,
    canRedo: futureRef.current.length > 0,
  };
}

let idCounter = 0;
export function generateObjectId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}
