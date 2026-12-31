import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  detectChanges,
  REMOTE_MTIME_TOLERANCE_MS,
  sha256File,
  type SyncEntry,
} from '../src/main/cloud-sync-diff'

const T0 = 1_700_000_000_000
const PREV: SyncEntry = {
  localMtimeMs: T0,
  remoteMtimeMs: T0,
  sizeBytes: 5,
  sha256: 'hash-abc',
}

let dir = ''
let file = ''

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'jianjingoffice-sync-diff-'))
  file = join(dir, 'note.txt')
  writeFileSync(file, 'hello')
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('detectChanges', () => {
  it('treats an unseen file as changed on both sides', () => {
    expect(
      detectChanges(
        undefined,
        { path: file, mtimeMs: T0, sizeBytes: 5 },
        {
          mtimeMs: T0,
          sizeBytes: 5,
        },
      ),
    ).toEqual({ localChanged: true, remoteChanged: true })
  })

  it('skips a file whose size and mtime are unchanged', () => {
    expect(
      detectChanges(
        PREV,
        { path: file, mtimeMs: T0 + 200, sizeBytes: 5 },
        { mtimeMs: T0, sizeBytes: 5 },
      ),
    ).toEqual({ localChanged: false, remoteChanged: false })
  })

  it('uploads when the local size differs', () => {
    expect(
      detectChanges(PREV, { path: file, mtimeMs: T0, sizeBytes: 6 }, { mtimeMs: T0, sizeBytes: 5 }),
    ).toMatchObject({ localChanged: true, remoteChanged: false })
  })

  it('does not upload a touched file whose content hash still matches', () => {
    const old = new Date(T0)
    utimesSync(file, old, old)
    const sha = sha256File(file)
    const prev = { ...PREV, sha256: sha }
    const verdict = detectChanges(
      prev,
      { path: file, mtimeMs: T0 + 60_000, sizeBytes: 5 },
      {
        mtimeMs: T0,
        sizeBytes: 5,
      },
    )
    expect(verdict.localChanged).toBe(false)
    expect(verdict.sha256).toBe(sha)
  })

  it('uploads a moved file whose content hash no longer matches', () => {
    const prev = { ...PREV, sha256: 'a-different-hash' }
    const verdict = detectChanges(
      prev,
      { path: file, mtimeMs: T0 + 60_000, sizeBytes: 5 },
      {
        mtimeMs: T0,
        sizeBytes: 5,
      },
    )
    expect(verdict.localChanged).toBe(true)
  })

  it('tolerates small remote timestamp drift but notices a real bump', () => {
    const drifted = detectChanges(
      PREV,
      { path: file, mtimeMs: T0, sizeBytes: 5 },
      {
        mtimeMs: T0 + 1_000,
        sizeBytes: 5,
      },
    )
    expect(drifted.remoteChanged).toBe(false)

    const bumped = detectChanges(
      PREV,
      { path: file, mtimeMs: T0, sizeBytes: 5 },
      {
        mtimeMs: T0 + REMOTE_MTIME_TOLERANCE_MS + 1,
        sizeBytes: 5,
      },
    )
    expect(bumped.remoteChanged).toBe(true)
  })

  it('notices a remote size change regardless of timestamps', () => {
    const verdict = detectChanges(
      PREV,
      { path: file, mtimeMs: T0, sizeBytes: 5 },
      {
        mtimeMs: T0,
        sizeBytes: 9,
      },
    )
    expect(verdict.remoteChanged).toBe(true)
  })
})
