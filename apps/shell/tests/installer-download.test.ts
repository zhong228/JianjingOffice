import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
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

describe('Node transport (no fetchImpl)', () => {
  it('opens one connection per Range request and follows redirects', async () => {
    let connections = 0
    let active = 0
    let peak = 0
    const server = createServer((req, res) => {
      if (req.url === '/redirect.exe') {
        res.writeHead(302, { location: '/file.exe' }).end()
        return
      }
      const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '')
      if (!match) {
        res.writeHead(200, { 'content-length': String(PAYLOAD.length) }).end(PAYLOAD)
        return
      }
      const start = Number(match[1])
      const end = Math.min(Number(match[2]), PAYLOAD.length - 1)
      const slice = PAYLOAD.subarray(start, end + 1)
      res.writeHead(206, {
        'content-range': `bytes ${start}-${end}/${PAYLOAD.length}`,
        'content-length': String(slice.length),
      })
      res.end(slice)
    })
    server.on('connection', (socket) => {
      connections += 1
      active += 1
      peak = Math.max(peak, active)
      socket.on('close', () => {
        active -= 1
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    try {
      const result = await downloadInstaller({
        sources: [{ url: `http://127.0.0.1:${port}/redirect.exe`, label: 'local' }],
        destination: destination('node.exe'),
        sha512: SHA512,
        concurrency: 4,
        chunkSize: 256 * 1024,
        probeBytes: 4096,
        resume: false,
      })
      expect((await readFile(result)).equals(PAYLOAD)).toBe(true)
      // the probe, the redirect hop and several chunks each open their own
      // TCP connection; a pooled transport would reuse one socket
      expect(connections).toBeGreaterThanOrEqual(4)
      expect(peak).toBeGreaterThanOrEqual(2)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('resume and progress', () => {
  it('resumes from the chunks already on disk after a failed attempt', async () => {
    const chunkSize = 256 * 1024
    const failingStart = 4 * chunkSize
    const failing = source('failing', { failRange: (start) => start === failingStart })
    await expect(
      downloadInstaller({
        sources: [failing.entry],
        destination: destination('resume.exe'),
        sha512: SHA512,
        fetchImpl: failing.fetchImpl,
        concurrency: 2,
        chunkSize,
        probeBytes: 4096,
        idleTimeoutMs: 300,
      }),
    ).rejects.toThrow('installer download failed')

    const stateFile = join(dir, 'resume.exe.state.json')
    const saved = JSON.parse(await readFile(stateFile, 'utf8')) as { done: number[] }
    expect(saved.done.length).toBeGreaterThan(0)
    expect(saved.done).not.toContain(4)

    const healthy = source('healthy')
    const result = await downloadInstaller({
      sources: [healthy.entry],
      destination: destination('resume.exe'),
      sha512: SHA512,
      fetchImpl: healthy.fetchImpl,
      concurrency: 2,
      chunkSize,
      probeBytes: 4096,
      idleTimeoutMs: 300,
    })
    expect((await readFile(result)).equals(PAYLOAD)).toBe(true)
    // finished chunks are not fetched again: probe plus the missing chunk only
    expect(healthy.calls).toEqual([
      `bytes=0-${4096 - 1}`,
      `bytes=${failingStart}-${failingStart + chunkSize - 1}`,
    ])
    await expect(stat(stateFile)).rejects.toThrow()
  })

  it('reports the transfer rate alongside the percent', async () => {
    const target = source('slow')
    const delayed = async (url: string, init?: RequestInit): Promise<Response> => {
      await new Promise((resolve) => setTimeout(resolve, 120))
      return target.fetchImpl(url, init)
    }
    const samples: Array<number | undefined> = []
    const result = await downloadInstaller({
      sources: [target.entry],
      destination: destination('slow.exe'),
      sha512: SHA512,
      fetchImpl: delayed,
      concurrency: 1,
      chunkSize: 256 * 1024,
      probeBytes: 4096,
      resume: false,
      onPercent: (_percent, bytesPerSecond) => samples.push(bytesPerSecond),
    })
    expect((await readFile(result)).equals(PAYLOAD)).toBe(true)
    expect(samples.some((value) => typeof value === 'number' && value > 0)).toBe(true)
  })

  it('keeps a chunk alive while bytes keep trickling in', async () => {
    // each body arrives in small pieces with pauses shorter than the stall
    // window, so only a per-chunk total deadline would wrongly kill it
    const pieces = 8
    const pieceSize = 8 * 1024
    const body = PAYLOAD.subarray(0, pieces * pieceSize)
    const digest = createHash('sha512').update(body).digest('base64')
    const fetchImpl = async (_url: string, init?: RequestInit): Promise<Response> => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      const match = headers.Range ? /bytes=(\d+)-(\d+)/.exec(headers.Range) : null
      const slice = match ? body.subarray(Number(match[1]), Number(match[2]) + 1) : body
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          for (let offset = 0; offset < slice.length; offset += pieceSize) {
            await new Promise((resolve) => setTimeout(resolve, 20))
            controller.enqueue(new Uint8Array(slice.subarray(offset, offset + pieceSize)))
          }
          controller.close()
        },
      })
      return match
        ? new Response(stream, {
            status: 206,
            headers: {
              'content-range': `bytes ${match[1]}-${match[2]}/${body.length}`,
              'content-length': String(slice.length),
            },
          })
        : new Response(stream, {
            status: 200,
            headers: { 'content-length': String(body.length) },
          })
    }
    const result = await downloadInstaller({
      sources: [{ url: 'https://trickle.test/file.exe', label: 'trickle' }],
      destination: destination('trickle.exe'),
      sha512: digest,
      fetchImpl,
      concurrency: 1,
      chunkSize: pieceSize * 4,
      probeBytes: 2048,
      responseTimeoutMs: 80,
      stallTimeoutMs: 80,
      resume: false,
    })
    expect((await readFile(result)).equals(body)).toBe(true)
  })
})
