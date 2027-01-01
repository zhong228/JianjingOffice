import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { atomicWriteFile } from '../src/atomic-write'
import {
  clearDocumentWriteListeners,
  emitDocumentWrite,
  onDocumentWrite,
} from '../src/document-write-hook'

let dir = ''

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'jianjingoffice-write-hook-'))
})

afterAll(() => {
  clearDocumentWriteListeners()
  rmSync(dir, { recursive: true, force: true })
})

describe('document-write-hook', () => {
  it('notifies subscribers on atomic writes and supports unsubscribing', async () => {
    const listener = vi.fn()
    const off = onDocumentWrite(listener)
    const target = join(dir, 'saved.md')
    await atomicWriteFile(target, Buffer.from('hello', 'utf8'))
    expect(listener).toHaveBeenCalledWith(target)
    off()
    await atomicWriteFile(target, Buffer.from('world', 'utf8'))
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('keeps the save alive when a listener throws', () => {
    const good = vi.fn()
    onDocumentWrite(() => {
      throw new Error('observer failed')
    })
    onDocumentWrite(good)
    expect(() => emitDocumentWrite(join(dir, 'x.md'))).not.toThrow()
    expect(good).toHaveBeenCalledTimes(1)
    clearDocumentWriteListeners()
  })
})
