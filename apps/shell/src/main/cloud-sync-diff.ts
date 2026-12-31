import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

/** One file's last-synced bookkeeping, persisted in cloud-sync.json. */
export interface SyncEntry {
  localMtimeMs: number
  remoteMtimeMs: number
  sizeBytes: number
  /** SHA-256 of the content, so a touched-but-unchanged file is not re-uploaded */
  sha256?: string
}

export interface LocalFileSnapshot {
  path: string
  mtimeMs: number
  sizeBytes: number
}

export interface RemoteFileSnapshot {
  mtimeMs: number
  sizeBytes: number
}

/** Timestamps written by different clocks (FAT, WebDAV, provider servers) drift; anything inside this window is the same moment. */
export const MTIME_TOLERANCE_MS = 1_500

/** Providers bump server timestamps on reads and uploads; only a clearly newer remote timestamp counts as an edit. */
export const REMOTE_MTIME_TOLERANCE_MS = 5_000

export function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

export interface ChangeVerdict {
  localChanged: boolean
  remoteChanged: boolean
  /** Hash computed while probing the local file, when one was needed */
  sha256?: string
}

/**
 * Decide whether either side actually changed since the last sync.
 *
 * - different size: changed without reading the file;
 * - same size and mtime inside the tolerance window: unchanged, no I/O;
 * - same size but a moved mtime: hash the local file and compare it with the
 *   recorded hash, so touching a file or copying it between machines is not an
 *   edit;
 * - the remote side compares size plus a generous mtime tolerance: providers
 *   refresh server timestamps on their own, and that must not drag every file
 *   back and forth.
 */
export function detectChanges(
  prev: SyncEntry | undefined,
  local: LocalFileSnapshot,
  remote: RemoteFileSnapshot,
): ChangeVerdict {
  if (!prev) return { localChanged: true, remoteChanged: true }

  let localChanged: boolean
  let sha256: string | undefined
  if (local.sizeBytes !== prev.sizeBytes) {
    localChanged = true
  } else if (Math.abs(local.mtimeMs - prev.localMtimeMs) <= MTIME_TOLERANCE_MS) {
    localChanged = false
  } else if (prev.sha256) {
    sha256 = sha256File(local.path)
    localChanged = sha256 !== prev.sha256
  } else {
    localChanged = true
  }

  const remoteChanged =
    remote.sizeBytes !== prev.sizeBytes ||
    Math.abs(remote.mtimeMs - prev.remoteMtimeMs) > REMOTE_MTIME_TOLERANCE_MS

  return {
    localChanged,
    remoteChanged,
    ...(sha256 ? { sha256 } : {}),
  }
}
