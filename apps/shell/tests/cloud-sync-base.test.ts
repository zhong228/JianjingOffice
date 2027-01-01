import { mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { SyncBaseStore } from '../src/main/cloud-sync-base'

let dir = ''

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'jianjingoffice-sync-base-'))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('SyncBaseStore', () => {
  it('stores content by hash and retrieves the exact ancestor bytes', () => {
    const store = new SyncBaseStore(join(dir, 'by-hash'))
    const bytes = Buffer.from('line 1\nline 2\n', 'utf8')
    const hash = store.put(bytes)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(store.get(hash)?.equals(bytes)).toBe(true)
    expect(store.get('not-a-hash')).toBeNull()
    expect(store.get(undefined)).toBeNull()
  })

  it('deduplicates identical bytes and keeps the current blob during pruning', () => {
    const store = new SyncBaseStore(join(dir, 'small'), 100)
    const first = store.put(Buffer.from('abc'))
    const second = store.put(Buffer.from('abc'))
    expect(second).toBe(first)
    const current = store.put(Buffer.from('defghijklmnop'))
    expect(store.get(current)?.toString()).toBe('defghijklmnop')
  })

  it('drops the oldest blobs when the budget is exceeded', () => {
    const dirPrune = join(dir, 'prune')
    const store = new SyncBaseStore(dirPrune, 10)
    const old = store.put(Buffer.from('abc'))
    const past = new Date(1_000_000_000_000)
    utimesSync(join(dirPrune, `${old}.bin`), past, past)
    const current = store.put(Buffer.from('defghijklmnop'))
    expect(readdirSync(dirPrune)).toEqual([`${current}.bin`])
    expect(store.get(current)?.toString()).toBe('defghijklmnop')
  })
})
