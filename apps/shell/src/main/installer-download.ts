import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  mkdir,
  open as openFile,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
  type FileHandle,
} from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'

/**
 * Installer download from several interchangeable sources (GitHub mirrors and
 * the release host itself).
 *
 * Two transports exist:
 * - node: every Range request gets a fresh HTTP/1.1 connection. Chromium's
 *   network stack (net.fetch) multiplexes all requests for one host onto a
 *   single HTTP/2 connection, which caps the whole download at what one
 *   connection can push through; that ceiling shows up on long-haul links as
 *   a download that barely moves. A socket per chunk removes it.
 * - fetch: an injected fetch (Electron net.fetch), used when a system proxy
 *   is configured so the download keeps riding that proxy, and by tests.
 *
 * Sources are probed in parallel and ranked by measured throughput. Chunks
 * are handed to the fastest source with spare capacity, re-queued on another
 * source after a failure, and tracked in a state file so a failed attempt
 * resumes where it stopped instead of restarting from byte 0. Every byte is
 * verified against the release digest before the file is handed back.
 */

export interface InstallerSource {
  url: string
  label: string
}

export interface InstallerDownloadOptions {
  sources: InstallerSource[]
  destination: string
  /** base64 sha512 from latest.yml */
  sha512?: string
  /** hex sha256 from SHA256SUMS */
  sha256?: string
  onPercent?: (percent: number, bytesPerSecond?: number) => void
  /** injected fetch (tests, or Electron net.fetch when a proxy is in use) */
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>
  /** simultaneous chunk requests */
  concurrency?: number
  chunkSize?: number
  probeBytes?: number
  probeTimeoutMs?: number
  /** wait for the response headers of one chunk request */
  responseTimeoutMs?: number
  /** a chunk body that goes silent this long is aborted and retried */
  stallTimeoutMs?: number
  /** give up when no chunk completed for this long */
  idleTimeoutMs?: number
  /** keep the resume state file between attempts (tests turn it off) */
  resume?: boolean
}

const USER_AGENT = 'JianjingOffice-Updater'
const DEFAULT_CONCURRENCY = 12
const DEFAULT_CHUNK_SIZE = 512 * 1024
const DEFAULT_PROBE_BYTES = 128 * 1024
const DEFAULT_PROBE_TIMEOUT_MS = 6_000
const DEFAULT_RESPONSE_TIMEOUT_MS = 10_000
const DEFAULT_STALL_TIMEOUT_MS = 15_000
const DEFAULT_IDLE_TIMEOUT_MS = 90_000
// consecutive chunk failures before a source is parked
const SOURCE_FAILURE_LIMIT = 5
const SOURCE_COOLDOWN_MS = 15_000
const MIN_PARALLEL_BYTES = 256 * 1024
const MAX_REDIRECTS = 6
const SAVE_STATE_INTERVAL_MS = 1_000

interface ByteRange {
  start: number
  end: number
}

interface OpenedRange {
  status: number
  /** full file size announced by the server, 0 when unknown */
  total: number
  body: AsyncIterable<Uint8Array>
}

type RangeOpener = (
  url: string,
  range: ByteRange | null,
  signal: AbortSignal,
) => Promise<OpenedRange>

interface ProbedSource extends InstallerSource {
  /** measured probe throughput, bytes per millisecond */
  speed: number
  total: number
  rangeSupported: boolean
}

interface SourceState extends ProbedSource {
  active: number
  /** exponentially weighted throughput from finished chunks, bytes per millisecond */
  rate: number
  failures: number
  cooldownUntil: number
  dead: boolean
}

function totalFrom(
  status: number,
  contentRange?: string | null,
  contentLength?: string | null,
): number {
  const match = contentRange ? /\/(\d+)\s*$/.exec(contentRange) : null
  if (match) return Number(match[1])
  // a 206 without a total tells us nothing about the full size
  if (status === 206) return 0
  const length = Number(contentLength ?? '0')
  return Number.isFinite(length) && length > 0 ? length : 0
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** turns a fetch Response body into a single async iterable of bytes */
async function* webBody(res: Response): AsyncIterable<Uint8Array> {
  const body = res.body as (ReadableStream<Uint8Array> & Partial<AsyncIterable<Uint8Array>>) | null
  if (!body) return
  if (typeof body.getReader === 'function') {
    const reader = body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return
        if (value && value.byteLength > 0) yield value
      }
    } finally {
      void reader.cancel().catch(() => {})
    }
    // an older Response whose body is only iterable (not a reader) still works
  } else if (typeof body[Symbol.asyncIterator] === 'function') {
    yield* body as AsyncIterable<Uint8Array>
  }
}

function fetchOpener(fetchImpl: NonNullable<InstallerDownloadOptions['fetchImpl']>): RangeOpener {
  return async (url, range, signal) => {
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT }
    if (range) headers.Range = `bytes=${range.start}-${range.end}`
    const res = await fetchImpl(url, { headers, signal })
    return {
      status: res.status,
      total: totalFrom(
        res.status,
        res.headers.get('content-range'),
        res.headers.get('content-length'),
      ),
      body: webBody(res),
    }
  }
}

function requestOnce(
  target: URL,
  range: ByteRange | null,
  signal: AbortSignal,
): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const lib = target.protocol === 'http:' ? http : https
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Connection: 'close' }
    if (range) headers.Range = `bytes=${range.start}-${range.end}`
    // `agent: false` builds a throwaway agent, i.e. one TCP connection per request
    const req = lib.request(target, { method: 'GET', headers, agent: false, signal }, resolve)
    req.on('error', reject)
    req.end()
  })
}

function nodeOpener(): RangeOpener {
  return async (url, range, signal) => {
    let target = new URL(url)
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await requestOnce(target, range, signal)
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume()
        target = new URL(res.headers.location, target)
        continue
      }
      return {
        status,
        total: totalFrom(status, res.headers['content-range'], res.headers['content-length']),
        body: res as AsyncIterable<Uint8Array>,
      }
    }
    throw new Error('too many redirects')
  }
}

async function probeSource(
  source: InstallerSource,
  open: RangeOpener,
  probeBytes: number,
  timeoutMs: number,
): Promise<ProbedSource | null> {
  const started = Date.now()
  try {
    const signal = AbortSignal.timeout(timeoutMs)
    const res = await open(source.url, { start: 0, end: probeBytes - 1 }, signal)
    if (res.status !== 200 && res.status !== 206) return null
    let received = 0
    for await (const chunk of res.body) {
      received += chunk.byteLength
      if (received >= probeBytes) break
    }
    if (received <= 0) return null
    const elapsed = Math.max(1, Date.now() - started)
    return {
      ...source,
      speed: received / elapsed,
      total: res.total,
      rangeSupported: res.status === 206 && res.total > probeBytes,
    }
  } catch {
    return null
  }
}

/** the size most sources agree on, so one odd mirror cannot skew the plan */
function consensusTotal(sources: ProbedSource[]): number {
  const counts = new Map<number, number>()
  for (const source of sources) {
    if (source.total > 0) counts.set(source.total, (counts.get(source.total) ?? 0) + 1)
  }
  let total = 0
  let best = 0
  for (const [size, count] of counts) {
    if (count > best || (count === best && size > total)) {
      total = size
      best = count
    }
  }
  return total
}

interface ChunkStatePayload {
  key: string
  total: number
  chunkSize: number
  done: number[]
}

interface ChunkStateFile {
  path: string
  /** digest of the file the state belongs to; a changed release starts clean */
  key: string
}

async function loadChunkState(
  file: ChunkStateFile,
  total: number,
  chunkSize: number,
): Promise<number[] | null> {
  try {
    const parsed = JSON.parse(await readFile(file.path, 'utf8')) as Partial<ChunkStatePayload>
    if (parsed.key !== file.key || parsed.total !== total || parsed.chunkSize !== chunkSize) {
      return null
    }
    if (!Array.isArray(parsed.done)) return null
    return parsed.done.filter(
      (index): index is number =>
        typeof index === 'number' && Number.isInteger(index) && index >= 0,
    )
  } catch {
    return null
  }
}

async function writeChunkState(file: ChunkStateFile, payload: ChunkStatePayload): Promise<void> {
  const temp = `${file.path}.tmp`
  await writeFile(temp, JSON.stringify(payload))
  await rename(temp, file.path)
}

/** time-boxed promise step; `onTimeout` tears the underlying request down */
async function withDeadline<T>(
  step: Promise<T>,
  ms: number,
  onTimeout: () => void,
  reason: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout()
      reject(new Error(reason))
    }, ms)
  })
  try {
    return await Promise.race([step, deadline])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function closeIterator(iterator: AsyncIterator<Uint8Array> | null): void {
  if (!iterator || typeof iterator.return !== 'function') return
  try {
    void iterator.return().catch(() => {})
  } catch {
    /* already closed */
  }
}

interface ChunkEnginePlan {
  sources: SourceState[]
  open: RangeOpener
  destination: string
  total: number
  chunkSize: number
  concurrency: number
  responseTimeoutMs: number
  stallTimeoutMs: number
  idleTimeoutMs: number
  stateFile: ChunkStateFile | null
  onBytes: (bytes: number) => void
}

interface ChunkOutcome {
  completed: boolean
  /** bytes of finished chunks sitting on disk */
  bytes: number
}

/**
 * Fetches the file as parallel Range chunks spread over every healthy source.
 * Never throws on network trouble: resolves with `completed: false` once the
 * idle watchdog fires, leaving the finished chunks and their state on disk.
 */
async function downloadChunks(plan: ChunkEnginePlan): Promise<ChunkOutcome> {
  const { total, chunkSize } = plan
  const chunkCount = Math.ceil(total / chunkSize)
  const chunkLength = (index: number): number =>
    Math.min(total, (index + 1) * chunkSize) - index * chunkSize
  const done = new Uint8Array(chunkCount)

  // resume: keep the file only when the saved state belongs to the same release
  let resume = false
  let finishedBytes = 0
  if (plan.stateFile) {
    try {
      const info = await stat(plan.destination)
      if (info.size === total) {
        const saved = await loadChunkState(plan.stateFile, total, chunkSize)
        if (saved) {
          resume = true
          for (const index of saved) {
            if (index < chunkCount && !done[index]) done[index] = 1
          }
        }
      }
    } catch {
      /* first attempt: nothing on disk yet */
    }
  }
  let completedChunks = 0
  for (let index = 0; index < chunkCount; index++) {
    if (done[index]) {
      completedChunks += 1
      finishedBytes += chunkLength(index)
    }
  }

  await mkdir(path.dirname(plan.destination), { recursive: true })
  const handle: FileHandle = await openFile(plan.destination, resume ? 'r+' : 'w+')
  if (completedChunks > 0) plan.onBytes(finishedBytes)
  if (completedChunks === chunkCount) {
    await handle.close().catch(() => {})
    return { completed: true, bytes: finishedBytes }
  }

  const parent = new AbortController()
  let fatal: Error | null = null
  let lastProgressAt = Date.now()
  let cursor = 0
  const retryQueue: number[] = []
  const waiters: Array<() => void> = []
  let writeChain: Promise<void> = Promise.resolve()
  let saveChain: Promise<void> = Promise.resolve()
  let lastSavedAt = 0

  const wake = (): void => {
    while (waiters.length) waiters.shift()!()
  }

  const saveState = (force: boolean): Promise<void> => {
    const state = plan.stateFile
    if (!state) return Promise.resolve()
    const now = Date.now()
    if (!force && now - lastSavedAt < SAVE_STATE_INTERVAL_MS) return saveChain
    lastSavedAt = now
    const indices: number[] = []
    for (let index = 0; index < chunkCount; index++) if (done[index]) indices.push(index)
    saveChain = saveChain
      .then(() => writeChunkState(state, { key: state.key, total, chunkSize, done: indices }))
      .catch(() => {})
    return saveChain
  }

  // one write in flight per handle: Node forbids concurrent writes on one handle
  const writeAt = (buf: Uint8Array, position: number): Promise<void> => {
    const run = writeChain.then(async () => {
      const { bytesWritten } = await handle.write(buf, 0, buf.byteLength, position)
      if (bytesWritten !== buf.byteLength) throw new Error('short write')
    })
    writeChain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  const claimChunk = (): number | null => {
    // fresh chunks first: a chunk that keeps failing must not hold up the
    // rest of the file behind it
    while (cursor < chunkCount) {
      const index = cursor++
      if (!done[index]) return index
    }
    while (retryQueue.length) {
      const index = retryQueue.pop()!
      if (!done[index]) return index
    }
    return null
  }

  const pickSource = (): SourceState | null => {
    const now = Date.now()
    let best: SourceState | null = null
    let bestScore = Number.POSITIVE_INFINITY
    for (const source of plan.sources) {
      if (source.dead || source.cooldownUntil > now) continue
      // fewer in-flight requests per unit of throughput wins: fast sources
      // collect more chunks, slow ones still contribute what they can
      const score = (source.active + 1) / Math.max(source.rate, 0.02)
      if (score < bestScore) {
        bestScore = score
        best = source
      }
    }
    return best
  }

  const reviveSources = (): void => {
    const until = Date.now() + SOURCE_COOLDOWN_MS
    for (const source of plan.sources) {
      source.dead = false
      source.failures = 0
      source.cooldownUntil = until
    }
  }

  const waitForWake = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      let settled = false
      function finish(): void {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(finish, ms)
      waiters.push(finish)
    })

  const fetchChunk = async (source: SourceState, index: number): Promise<void> => {
    const start = index * chunkSize
    const end = Math.min(total, start + chunkSize) - 1
    const expected = end - start + 1
    const controller = new AbortController()
    const abortFromParent = (): void => controller.abort(parent.signal.reason)
    if (parent.signal.aborted) controller.abort(parent.signal.reason)
    else parent.signal.addEventListener('abort', abortFromParent, { once: true })
    const startedAt = Date.now()
    let iterator: AsyncIterator<Uint8Array> | null = null
    let offset = start
    try {
      const response = await withDeadline(
        plan.open(source.url, { start, end }, controller.signal),
        plan.responseTimeoutMs,
        () => controller.abort(new Error('response timeout')),
        'response timeout',
      )
      if (response.status !== 206) throw new Error(`chunk HTTP ${response.status}`)
      iterator = response.body[Symbol.asyncIterator]()
      for (;;) {
        const step = await withDeadline(
          iterator.next(),
          plan.stallTimeoutMs,
          () => controller.abort(new Error('chunk stalled')),
          'chunk stalled',
        )
        if (step.done) break
        const piece = step.value
        if (!piece || piece.byteLength === 0) continue
        if (offset + piece.byteLength > end + 1) throw new Error('chunk oversized')
        await writeAt(piece, offset)
        offset += piece.byteLength
        if (offset === end + 1) break
      }
      if (offset !== end + 1) throw new Error(`short chunk ${offset - start}/${expected}`)
      done[index] = 1
      completedChunks += 1
      finishedBytes += expected
      lastProgressAt = Date.now()
      const elapsed = Math.max(1, Date.now() - startedAt)
      source.rate = source.rate * 0.65 + (expected / elapsed) * 0.35
      source.failures = 0
      source.cooldownUntil = 0
      plan.onBytes(finishedBytes)
      void saveState(false)
      wake()
    } finally {
      closeIterator(iterator)
      parent.signal.removeEventListener('abort', abortFromParent)
    }
  }

  const recordFailure = (source: SourceState, index: number): void => {
    source.failures += 1
    source.cooldownUntil =
      Date.now() + Math.min(SOURCE_COOLDOWN_MS, 500 * 2 ** Math.min(source.failures - 1, 5))
    if (source.failures >= SOURCE_FAILURE_LIMIT) source.dead = true
    retryQueue.push(index)
    wake()
  }

  const worker = async (): Promise<void> => {
    for (;;) {
      if (fatal || parent.signal.aborted) return
      if (completedChunks >= chunkCount) return
      const index = claimChunk()
      if (index === null) {
        await waitForWake(250)
        continue
      }
      const source = pickSource()
      if (!source) {
        retryQueue.push(index)
        if (!plan.sources.some((item) => !item.dead)) reviveSources()
        await delay(250)
        continue
      }
      source.active += 1
      try {
        await fetchChunk(source, index)
      } catch {
        recordFailure(source, index)
      } finally {
        source.active -= 1
      }
    }
  }

  const watchdog = setInterval(() => {
    if (fatal || completedChunks >= chunkCount) return
    if (Date.now() - lastProgressAt > plan.idleTimeoutMs) {
      fatal = new Error('installer download stalled')
      parent.abort(fatal)
      wake()
    }
  }, 500)

  try {
    const workers = Math.min(plan.concurrency, chunkCount - completedChunks)
    await Promise.all(Array.from({ length: workers }, () => worker()))
  } finally {
    clearInterval(watchdog)
    await saveState(true)
    await handle.close().catch(() => {})
  }
  return { completed: completedChunks >= chunkCount, bytes: finishedBytes }
}

/** Single-stream fallback for servers that do not speak Range at all. */
async function streamWhole(
  source: InstallerSource,
  destination: string,
  open: RangeOpener,
  options: {
    responseTimeoutMs: number
    stallTimeoutMs: number
    onBytes: (bytes: number) => void
  },
): Promise<void> {
  await mkdir(path.dirname(destination), { recursive: true })
  const controller = new AbortController()
  const response = await withDeadline(
    open(source.url, null, controller.signal),
    options.responseTimeoutMs,
    () => controller.abort(new Error('connect timeout')),
    'connect timeout',
  )
  if (response.status !== 200 && response.status !== 206) throw new Error(`HTTP ${response.status}`)

  const handle = await openFile(destination, 'w')
  const iterator = response.body[Symbol.asyncIterator]()
  let received = 0
  try {
    for (;;) {
      const step = await withDeadline(
        iterator.next(),
        options.stallTimeoutMs,
        () => controller.abort(new Error('download stalled')),
        'download stalled',
      )
      if (step.done) break
      const piece = step.value
      if (!piece || piece.byteLength === 0) continue
      const { bytesWritten } = await handle.write(piece, 0, piece.byteLength, received)
      if (bytesWritten !== piece.byteLength) throw new Error('short write')
      received += piece.byteLength
      options.onBytes(received)
    }
  } finally {
    closeIterator(iterator)
    await handle.close().catch(() => {})
  }
}

async function verifyDigest(
  file: string,
  expected: { sha512?: string; sha256?: string },
): Promise<boolean> {
  if (!expected.sha512 && !expected.sha256) return true
  const algo = expected.sha512 ? 'sha512' : 'sha256'
  const encoding = expected.sha512 ? 'base64' : 'hex'
  const hash = createHash(algo)
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest(encoding) === (expected.sha512 ?? expected.sha256)
}

async function discard(destination: string, stateFile: ChunkStateFile | null): Promise<void> {
  await unlink(destination).catch(() => {})
  if (stateFile) await unlink(stateFile.path).catch(() => {})
}

/**
 * Downloads the installer to `destination`, checks its digest and resolves
 * with the path. Range-capable sources are fetched as parallel chunks over
 * fresh connections; everything else falls back to a plain stream.
 */
export async function downloadInstaller(options: InstallerDownloadOptions): Promise<string> {
  if (!options.sources.length) throw new Error('no download sources configured')
  const open: RangeOpener = options.fetchImpl ? fetchOpener(options.fetchImpl) : nodeOpener()
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY)
  const chunkSize = Math.max(1024, options.chunkSize ?? DEFAULT_CHUNK_SIZE)
  const probeBytes = Math.max(256, options.probeBytes ?? DEFAULT_PROBE_BYTES)
  const probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS
  const responseTimeoutMs = options.responseTimeoutMs ?? DEFAULT_RESPONSE_TIMEOUT_MS
  const stallTimeoutMs = options.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS

  const seen = new Set<string>()
  const sources = options.sources.filter((source) => {
    if (seen.has(source.url)) return false
    seen.add(source.url)
    return true
  })

  const probed = (
    await Promise.all(
      sources.map((source) => probeSource(source, open, probeBytes, probeTimeoutMs)),
    )
  ).filter((source): source is ProbedSource => source !== null)
  if (!probed.length) throw new Error('no reachable download source')
  probed.sort((first, second) => second.speed - first.speed)

  const total = consensusTotal(probed)
  const rangeSources = probed.filter(
    (source) => source.rangeSupported && source.total === total && total > 0,
  )

  let lastPercent = -1
  let speedEstimate = 0
  let speedBytes = 0
  let speedAt = Date.now()
  const reportBytes = (bytes: number): void => {
    if (total <= 0) return
    const now = Date.now()
    const elapsed = now - speedAt
    if (elapsed >= 300) {
      const instant = ((bytes - speedBytes) * 1000) / elapsed
      speedEstimate = speedEstimate > 0 ? speedEstimate * 0.5 + instant * 0.5 : instant
      speedBytes = bytes
      speedAt = now
    }
    const percent = Math.min(99, Math.floor((bytes / total) * 100))
    if (percent !== lastPercent) {
      lastPercent = percent
      options.onPercent?.(percent, speedEstimate > 0 ? Math.round(speedEstimate) : undefined)
    }
  }

  const expected = { sha512: options.sha512, sha256: options.sha256 }
  const stateFile: ChunkStateFile | null =
    options.resume === false
      ? null
      : { path: `${options.destination}.state.json`, key: options.sha512 ?? options.sha256 ?? '' }

  if (total >= MIN_PARALLEL_BYTES && rangeSources.length) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const outcome = await downloadChunks({
        sources: rangeSources.map((source) => ({
          ...source,
          active: 0,
          rate: source.speed,
          failures: 0,
          cooldownUntil: 0,
          dead: false,
        })),
        open,
        destination: options.destination,
        total,
        chunkSize,
        concurrency,
        responseTimeoutMs,
        stallTimeoutMs,
        idleTimeoutMs,
        stateFile,
        onBytes: reportBytes,
      })
      if (!outcome.completed) {
        if (outcome.bytes > 0) {
          // finished chunks and their state stay on disk: the retry button
          // continues from here instead of starting over
          throw new Error('installer download failed')
        }
        break
      }
      if (await verifyDigest(options.destination, expected)) {
        if (stateFile) await unlink(stateFile.path).catch(() => {})
        options.onPercent?.(100)
        return options.destination
      }
      // bytes on disk belong to no matching release: drop everything and refetch clean
      await discard(options.destination, stateFile)
    }
  }

  for (const source of probed) {
    try {
      await streamWhole(source, options.destination, open, {
        responseTimeoutMs,
        stallTimeoutMs,
        onBytes: reportBytes,
      })
      if (await verifyDigest(options.destination, expected)) {
        if (stateFile) await unlink(stateFile.path).catch(() => {})
        options.onPercent?.(100)
        return options.destination
      }
    } catch {
      /* try the next source */
    }
    await unlink(options.destination).catch(() => {})
  }
  if (stateFile) await unlink(stateFile.path).catch(() => {})
  throw new Error('installer download failed from all sources')
}
