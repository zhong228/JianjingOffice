/**
 * Lightweight main-process signal fired after a document write lands on disk.
 *
 * The editor main modules and the shell's cloud sync live in the same Electron
 * process but in separate bundles, so this pure-TS registry lets the shared
 * atomic writer notify cloud sync without importing Electron or creating a
 * dependency cycle. Listeners are expected to be cheap and non-throwing.
 */

type DocumentWriteListener = (filePath: string) => void

const listeners = new Set<DocumentWriteListener>()

export function onDocumentWrite(listener: DocumentWriteListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function emitDocumentWrite(filePath: string): void {
  for (const listener of listeners) {
    try {
      listener(filePath)
    } catch {
      // A failed observer must never fail the save that just completed.
    }
  }
}

/** Test helper: remove all observers without touching production code paths. */
export function clearDocumentWriteListeners(): void {
  listeners.clear()
}
