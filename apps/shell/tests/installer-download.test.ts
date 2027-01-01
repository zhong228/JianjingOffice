import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadInstaller } from '../src/main/installer-download'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'jianjingoffice-installer-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

// large enough to cross the parallel-chunk threshold (2 MiB)
const PAYLOAD = (() => {
  const buf = Buffer.alloc(2 * 1024 * 1024 + 4321)
  for (let i = 0; i < buf.length; i++) buf[i] = (i * 31 + 7) & 0xff
  return buf
})()
const SHA512 = createHash('sha512').update(PAYLOAD).digest('base64')
const destination = (name = 'installer.exe'): string => join(dir, name)

interface ServerOptions {
  /** answer Range requests with 206 slices (default true) */
  ranges?: boolean
  /** reject a Range request before serving it */
  failRange?: (start: number, end: number) => boolean
  /** serve garbage bytes with the right length */
  corrupt?: boolean
}

/** fake release source that speaks HTTP Range over PAYLOAD */
function makeSource(options: ServerOptions = {}) {
  const calls: string[] = []
  const fetchImpl = async (_url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    const range = headers.Range
    calls.push(range ?? 'whole')
    const body = options.corrupt ? Buffer.alloc(PAYLOAD.length, 1) : PAYLOAD
    if (range && options.ranges !== false) {
      const match = /bytes=(\d+)-(\d+)/.exec(range)!
      const start = Number(match[1])
      const end = Math.min(Number(match[2]), body.length - 1)
      if (options.failRange?.(start, end)) {
        return new Response('upstream error', { status: 502 })
      }
      const slice = body.subarray(start, end + 1)
      return new Response(slice, {
        status: 206,
        headers: {
          'content-range': `bytes ${start}-${end}/${body.length}`,
          'content-length': String(slice.length),
        },
      })
    }
    return new Response(body, {
      status: 200,
      headers: { 'content-length': String(body.length) },
    })
  }
  return { fetchImpl, calls }
}

const source = (name: string, options?: ServerOptions) => {
  const s = makeSource(options)
  return { ...s, entry: { url: `https://${name}.test/file.exe`, label: name } }
}

describe('multi-source installer download', () => {
  it('downloads parallel Range chunks over several sources and verifies sha512', async () => {
    const a = source('mirror-a')
    const b = source('mirror-b')
    const c = source('direct')
    const percents: number[] = []
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      const target = url.includes('mirror-a')
        ? a.fetchImpl
        : url.includes('mirror-b')
          ? b.fetchImpl
          : c.fetchImpl
      return target(url, init)
    })
    const result = await downloadInstaller({
      sources: [a.entry, b.entry, c.entry],
      destination: destination(),
      sha512: SHA512,
      onPercent: (p) => percents.push(p),
      fetchImpl: fetchSpy,
      concurrency: 4,
      chunkSize: 256 * 1024,
      probeBytes: 4096,
    })
    expect(result).toBe(destination())
    expect((await readFile(result)).equals(PAYLOAD)).toBe(true)
    expect(percents.at(-1)).toBe(100)
    // chunks are spread over more than one source
    const ranged = fetchSpy.mock.calls.filter(([, init]) =>
      String((init?.headers as Record<string, string>)?.Range ?? '').startsWith('bytes='),
    )
    const rangedUrls = new Set(ranged.map(([url]) => url))
    expect(rangedUrls.size).toBeGreaterThan(1)
  })

  it('falls back to a single stream when the server ignores Range', async () => {
    const a = source('no-range', { ranges: false })
    const result = await downloadInstaller({
      sources: [a.entry],
      destination: destination(),
      sha512: SHA512,
      fetchImpl: a.fetchImpl,
      chunkSize: 256 * 1024,
      probeBytes: 4096,
    })
    expect((await readFile(result)).equals(PAYLOAD)).toBe(true)
  })

  it('moves chunks to another source after repeated failures', async () => {
    // every second chunk fails on the first mirror
    const flaky = source('flaky', { failRange: (start) => start % (2 * 256 * 1024) === 0 })
    const healthy = source('healthy')
    const fetchImpl = async (url: string, init?: RequestInit) =>
      url.includes('flaky') ? flaky.fetchImpl(url, init) : healthy.fetchImpl(url, init)
    const result = await downloadInstaller({
      sources: [flaky.entry, healthy.entry],
      destination: destination(),
      sha512: SHA512,
      fetchImpl,
      concurrency: 4,
      chunkSize: 256 * 1024,
      probeBytes: 4096,
    })
    expect((await readFile(result)).equals(PAYLOAD)).toBe(true)
    // the healthy source served Range chunks too, not just the probe
    expect(healthy.calls.filter((call) => call.startsWith('bytes=')).length).toBeGreaterThan(1)
  })

  it('rejects content whose digest does not match', async () => {
    const bad = source('bad', { corrupt: true })
    await expect(
      downloadInstaller({
        sources: [bad.entry],
        destination: destination('corrupt.exe'),
        sha512: SHA512,
        fetchImpl: bad.fetchImpl,
        concurrency: 2,
        chunkSize: 256 * 1024,
        probeBytes: 4096,
      }),
    ).rejects.toThrow('installer download failed')
    await expect(readFile(destination('corrupt.exe'))).rejects.toThrow()
  })

  it('fails fast when no source answers', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network unreachable')
    })
    await expect(
      downloadInstaller({
        sources: [{ url: 'https://dead.test/file.exe', label: 'dead' }],
        destination: destination('missing.exe'),
        sha512: SHA512,
        fetchImpl,
        probeTimeoutMs: 100,
      }),
    ).rejects.toThrow('no reachable download source')
  })
})
