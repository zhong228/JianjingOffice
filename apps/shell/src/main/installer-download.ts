import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, unlink } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'

/**
 * Installer download from several interchangeable sources (GitHub mirrors and
 * the release host itself). Sources are probed in parallel, then the file is
 * fetched as parallel HTTP Range chunks spread over the fastest ones. Every
 * byte is still guarded by the release digest, so a slow, flaky or tampering
 * mirror can at worst fail its own chunks and be dropped.
 */

export interface InstallerSource {
  url: string
  /** host label used in log lines */
  label: string
}

export interface InstallerDownloadOptions {
  sources: InstallerSource[]
  destination: string
  /** base64 sha512 from latest.yml */
  sha512?: string
  /** hex sha256 from SHA256SUMS */
  sha256?: string
  onPercent?: (percent: number) => void
  /** injectable fetch (Electron net.fetch rides the system proxy) */
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>
  concurrency?: number
  chunkSize?: number
  probeBytes?: number
  probeTimeoutMs?: number
  responseTimeoutMs?: number
  chunkTimeoutMs?: number
  stallTimeoutMs?: number
}

const USER_AGENT = 'JianjingOffice-Updater'
const DEFAULT_CONCURRENCY = 8
const DEFAULT_CHUNK_SIZE = 1024 * 1024
const DEFAULT_PROBE_BYTES = 64 * 1024
const DEFAULT_PROBE_TIMEOUT_MS = 8_000
const DEFAULT_RESPONSE_TIMEOUT_MS = 30_000
const DEFAULT_CHUNK_TIMEOUT_MS = 60_000
const DEFAULT_STALL_TIMEOUT_MS = 30_000
// a source that keeps failing chunks is dropped for the rest of the download
const SOURCE_FAILURE_LIMIT = 3
// below this size a single stream is simpler and just as fast
const MIN_PARALLEL_BYTES = 2 * 1024 * 1024

interface ProbedSource extends InstallerSource {
  /** measured bytes per millisecond during the probe */
  speed: number
  /** file size announced by the response, 0 when unknown */
  total: number
  rangeSupported: boolean
}

function parseTotal(res: Response): number {
  const range = res.headers.get('content-range')
  const match = range ? /\/(\d+)\s*$/.exec(range) : null
  if (match) return Number(match[1])
  const length = Number(res.headers.get('content-length') ?? '0')
  return Number.isFinite(length) && length > 0 ? length : 0
}

async function probeSource(
  source: InstallerSource,
  fetchImpl: NonNullable<InstallerDownloadOptions['fetchImpl']>,
  probeBytes: number,
  timeoutMs: number,
): Promise<ProbedSource | null> {
  const started = Date.now()
  try {
    const res = await fetchImpl(source.url, {
      headers: { Range: `bytes=0-${probeBytes - 1}`, 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    const total = parseTotal(res)
    let received = 0
    if (res.body) {
      const reader = res.body.getReader()
      while (received < probeBytes) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) received += value.byteLength
      }
      await reader.cancel().catch(() => {})
    } else {
      received = (await res.arrayBuffer()).byteLength
    }
    if (received <= 0) return null
    const elapsed = Math.max(1, Date.now() - started)
    return {
      ...source,
      speed: received / elapsed,
      total,
      rangeSupported: res.status === 206 && total > probeBytes,
    }
  } catch {
    return null
  }
}

/**
 * Downloads the file as parallel Range chunks. Chunk `i` starts from a
 * different source than chunk `i - 1` so the aggregate bandwidth of every
 * healthy mirror is used, and falls back to the rest when a source fails.
 */
async function downloadChunks(
  sources: ProbedSource[],
  destination: string,
  total: number,
  options: {
    chunkSize: number
    concurrency: number
    fetchImpl: NonNullable<InstallerDownloadOptions['fetchImpl']>
    chunkTimeoutMs: number
    onBytes: (bytes: number) => void
  },
): Promise<void> {
  const chunkCount = Math.ceil(total / options.chunkSize)
  const failures = new Map<string, number>()
  const handle = await open(destination, 'w')
  // one write in flight per handle: Node forbids concurrent writes on a single handle
  let writeQueue: Promise<void> = Promise.resolve()
  const writeAt = (buf: Buffer, position: number): Promise<void> => {
    const run = writeQueue.then(async () => {
      const { bytesWritten } = await handle.write(buf, 0, buf.length, position)
      if (bytesWritten !== buf.length) throw new Error('short write')
    })
    writeQueue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }
  let next = 0
  let completed = 0
  const work = async (): Promise<void> => {
    for (;;) {
      const index = next++
      if (index >= chunkCount) return
      const start = index * options.chunkSize
      const end = Math.min(total, start + options.chunkSize) - 1
      const expected = end - start + 1
      const offset = index % sources.length
      const ordered = [...sources.slice(offset), ...sources.slice(0, offset)]
      let lastError: unknown = new Error('no healthy download source')
      let done = false
      for (const source of ordered) {
        if ((failures.get(source.url) ?? 0) >= SOURCE_FAILURE_LIMIT) continue
        try {
          const res = await options.fetchImpl(source.url, {
            headers: { Range: `bytes=${start}-${end}`, 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(options.chunkTimeoutMs),
          })
          if (res.status !== 206) throw new Error(`chunk HTTP ${res.status}`)
          const buf = Buffer.from(await res.arrayBuffer())
          if (buf.length !== expected) throw new Error(`short chunk ${buf.length}/${expected}`)
          await writeAt(buf, start)
          failures.set(source.url, 0)
          completed += expected
          options.onBytes(completed)
          lastError = null
          done = true
          break
        } catch (error) {
          lastError = error
          failures.set(source.url, (failures.get(source.url) ?? 0) + 1)
        }
      }
      if (!done) throw lastError instanceof Error ? lastError : new Error(String(lastError))
    }
  }
  try {
    const workers = Math.min(options.concurrency, chunkCount)
    await Promise.all(Array.from({ length: workers }, () => work()))
  } finally {
    await handle.close().catch(() => {})
  }
}

/** Streams a whole response to disk, aborting when the socket goes silent. */
async function streamSource(
  source: InstallerSource,
  destination: string,
  options: {
    fetchImpl: NonNullable<InstallerDownloadOptions['fetchImpl']>
    responseTimeoutMs: number
    stallTimeoutMs: number
    onBytes: (bytes: number) => void
  },
): Promise<void> {
  const controller = new AbortController()
  let connectTimer: ReturnType<typeof setTimeout> | undefined
  let response: Response
  try {
    connectTimer = setTimeout(
      () => controller.abort(new Error('connect timeout')),
      options.responseTimeoutMs,
    )
    response = await options.fetchImpl(source.url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    })
  } finally {
    if (connectTimer) clearTimeout(connectTimer)
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  if (!response.body) throw new Error('empty response body')

  await mkdir(path.dirname(destination), { recursive: true })
  const out = createWriteStream(destination)
  let streamError: Error | null = null
  out.on('error', (err) => {
    streamError = err
  })
  const input = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0])
  let stallTimer: ReturnType<typeof setTimeout> | undefined
  const armStall = (): void => {
    if (stallTimer) clearTimeout(stallTimer)
    stallTimer = setTimeout(() => {
      controller.abort(new Error('download stalled'))
      input.destroy(new Error('download stalled'))
    }, options.stallTimeoutMs)
  }
  let received = 0
  try {
    armStall()
    for await (const chunk of input) {
      armStall()
      const buf = Buffer.from(chunk as Uint8Array)
      if (!out.write(buf)) {
        await new Promise<void>((resolve) => out.once('drain', resolve))
      }
      received += buf.length
      options.onBytes(received)
      if (streamError) throw streamError
    }
    if (stallTimer) clearTimeout(stallTimer)
    await new Promise<void>((resolve, reject) => {
      out.on('error', reject)
      out.end(resolve)
    })
  } catch (error) {
    if (stallTimer) clearTimeout(stallTimer)
    out.destroy()
    throw error instanceof Error ? error : new Error(String(error))
  }
}

async function verifyDigest(file: string, expected: { sha512?: string; sha256?: string }) {
  if (!expected.sha512 && !expected.sha256) return true
  const algo = expected.sha512 ? 'sha512' : 'sha256'
  const encoding = expected.sha512 ? 'base64' : 'hex'
  const hash = createHash(algo)
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  const actual = hash.digest(encoding)
  return actual === (expected.sha512 ?? expected.sha256)
}

/**
 * Downloads the installer to `destination`, checks its digest and resolves
 * with the path. Tries parallel chunked downloads first and falls back to a
 * plain stream over the remaining sources.
 */
export async function downloadInstaller(options: InstallerDownloadOptions): Promise<string> {
  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init))
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY)
  const chunkSize = Math.max(1024, options.chunkSize ?? DEFAULT_CHUNK_SIZE)
  const probeBytes = Math.max(256, options.probeBytes ?? DEFAULT_PROBE_BYTES)
  const probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS
  const responseTimeoutMs = options.responseTimeoutMs ?? DEFAULT_RESPONSE_TIMEOUT_MS
  const chunkTimeoutMs = options.chunkTimeoutMs ?? DEFAULT_CHUNK_TIMEOUT_MS
  const stallTimeoutMs = options.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS
  if (!options.sources.length) throw new Error('no download sources configured')

  const probed = (
    await Promise.all(
      options.sources.map((source) => probeSource(source, fetchImpl, probeBytes, probeTimeoutMs)),
    )
  ).filter((source): source is ProbedSource => source !== null)
  if (!probed.length) throw new Error('no reachable download source')
  probed.sort((a, b) => b.speed - a.speed)

  const total = probed.reduce((max, source) => Math.max(max, source.total), 0)
  const rangeSources = probed.filter(
    (source) => source.rangeSupported && source.total === total && total > 0,
  )

  let lastPercent = -1
  const reportPercent = (received: number): void => {
    if (!options.onPercent || total <= 0) return
    const percent = Math.min(99, Math.floor((received / total) * 100))
    if (percent !== lastPercent) {
      lastPercent = percent
      options.onPercent(percent)
    }
  }

  const expected = { sha512: options.sha512, sha256: options.sha256 }

  if (total >= MIN_PARALLEL_BYTES && rangeSources.length) {
    try {
      await downloadChunks(rangeSources, options.destination, total, {
        chunkSize,
        concurrency,
        fetchImpl,
        chunkTimeoutMs,
        onBytes: reportPercent,
      })
      if (await verifyDigest(options.destination, expected)) {
        options.onPercent?.(100)
        return options.destination
      }
      await unlink(options.destination).catch(() => {})
    } catch {
      // a chunk never landed: erase the partial file and try one stream below
      await unlink(options.destination).catch(() => {})
    }
  }

  for (const source of probed) {
    try {
      await streamSource(source, options.destination, {
        fetchImpl,
        responseTimeoutMs,
        stallTimeoutMs,
        onBytes: reportPercent,
      })
      if (await verifyDigest(options.destination, expected)) {
        options.onPercent?.(100)
        return options.destination
      }
    } catch {
      /* try the next source */
    }
    await unlink(options.destination).catch(() => {})
  }
  throw new Error('installer download failed from all sources')
}
