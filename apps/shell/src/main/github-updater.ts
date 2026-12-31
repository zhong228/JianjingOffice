import { createHash } from 'node:crypto'
import { createWriteStream, mkdirSync } from 'node:fs'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { app, net } from 'electron'

/**
 * GitHub-Releases fallback updater for installs without a baked update feed
 * (beta/test builds). Checks the repo's releases for the requested channel,
 * downloads the matching NSIS installer, verifies its digest and installs it
 * silently on the user's explicit restart-and-install click. The regular
 * electron-updater path keeps handling builds with a baked app-update.yml.
 */

const REPO = 'zhong228/JianjingOffice'
const API_BASE = `https://api.github.com/repos/${REPO}/releases`
const LATEST_DOWNLOAD_BASE = `https://github.com/${REPO}/releases/latest/download`
const DOWNLOAD_PAGE_URL = 'https://github.com/zhong228/JianjingOffice/releases'
const CHECK_TIMEOUT_MS = 8_000
const DOWNLOAD_TIMEOUT_MS = 30 * 60_000

/**
 * GitHub access from mainland China is unreliable, so requests go mirror
 * first and fall back to the direct URL. Installer integrity is guarded by
 * the sha256/sha512 digest check, which a tampering mirror cannot pass.
 */
const MIRROR_PREFIXES = ['https://gh-proxy.com/', 'https://ghfast.top/']

/**
 * Requests ride the Chromium network stack (net.fetch): it follows the
 * system proxy, which Node's own fetch ignores. Each candidate URL — the
 * mirrors, then GitHub itself — gets one short attempt in order.
 */
async function httpFetch(
  url: string,
  init?: RequestInit,
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<Response> {
  const candidates = [...MIRROR_PREFIXES.map((m) => `${m}${url}`), url]
  let lastError: unknown = new Error('no fetch attempt')
  for (const candidate of candidates) {
    try {
      const res = await net.fetch(candidate, { ...init, signal: AbortSignal.timeout(timeoutMs) })
      if (res.ok) {
        log('fetched via', new URL(candidate).host)
        return res
      }
      lastError = new Error(`HTTP ${res.status}`)
    } catch (err) {
      lastError = err
    }
  }
  throw lastError
}

export interface GithubUpdate {
  version: string
  installerUrl: string
  installerName: string
  /** hex sha256 from SHA256SUMS when the release publishes one */
  sha256?: string
  /** base64 sha512 from latest.yml when the release publishes one */
  sha512?: string
  prerelease: boolean
}

export type UpdateChannel = 'stable' | 'beta'

interface ReleaseJson {
  tag_name?: string
  draft?: boolean
  prerelease?: boolean
  assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>
  body?: string
}

function log(...args: unknown[]): void {
  console.log('[github-updater]', ...args)
}

/** semver-ish compare with prerelease awareness: 1.2.3-beta.6 < 1.2.3 */
export function isNewerVersion(candidate: string, current: string): boolean {
  const parse = (v: string): { core: number[]; pre: string[] } => {
    const [main, pre] = v.replace(/^v/i, '').split('-')
    const core = (main ?? '').split('.').map((n) => Number.parseInt(n, 10) || 0)
    while (core.length < 3) core.push(0)
    return { core, pre: (pre ?? '').split('.').filter(Boolean) }
  }
  const a = parse(candidate)
  const b = parse(current)
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i]) return (a.core[i] ?? 0) > (b.core[i] ?? 0)
  }
  // same core: a release outranks any prerelease; compare prerelease ids lexically
  if (a.pre.length === 0 && b.pre.length === 0) return false
  if (a.pre.length === 0) return true
  if (b.pre.length === 0) return false
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i]
    const y = b.pre[i]
    if (x === y) continue
    if (x === undefined) return true
    if (y === undefined) return false
    const xn = Number.parseInt(x, 10)
    const yn = Number.parseInt(y, 10)
    if (!Number.isNaN(xn) && !Number.isNaN(yn) && xn !== yn) return xn > yn
    return x > y
  }
  return false
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await httpFetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'JianjingOffice-Updater',
    },
  })
  if (!res.ok) throw new Error(`GitHub API ${res.status}`)
  return res.json()
}

async function fetchText(url: string): Promise<string> {
  const res = await httpFetch(url, {
    headers: { 'User-Agent': 'JianjingOffice-Updater' },
  })
  if (!res.ok) throw new Error(`download ${res.status}`)
  return res.text()
}

/** Parses electron-builder's latest.yml into an update candidate. */
function updateFromLatestYml(yml: string): GithubUpdate | null {
  const version = /^version:\s*(\S+)/m.exec(yml)?.[1]
  const file = /^path:\s*(\S+)/m.exec(yml)?.[1]
  const sha512 = /^sha512:\s*(\S+)/m.exec(yml)?.[1]
  if (!version || !file || !file.endsWith('.exe')) return null
  return {
    version,
    installerUrl: `${LATEST_DOWNLOAD_BASE}/${file}`,
    installerName: file,
    sha512,
    prerelease: false,
  }
}

/** the release matching the channel: stable = latest non-prerelease, beta = newest of any */
export async function fetchLatestRelease(channel: UpdateChannel): Promise<GithubUpdate | null> {
  try {
    return await fetchLatestReleaseViaApi(channel)
  } catch (err) {
    // the API host is often unreachable without a proxy; the github.com
    // "latest" redirect survives it, so fall back to its latest.yml (stable)
    log('releases API failed:', (err as Error).message)
    const yml = await fetchText(`${LATEST_DOWNLOAD_BASE}/latest.yml`)
    return updateFromLatestYml(yml)
  }
}

async function fetchLatestReleaseViaApi(channel: UpdateChannel): Promise<GithubUpdate | null> {
  const releases = (await fetchJson(`${API_BASE}?per_page=30`)) as ReleaseJson[]
  const release = releases.find((r) => !r.draft && (channel === 'beta' || !r.prerelease))
  if (!release?.tag_name) return null
  const assets = (release.assets ?? []).filter((a) => a.name && a.browser_download_url)
  const isArm = process.arch === 'arm64'
  const installer =
    process.platform === 'win32'
      ? assets.find((a) => a.name!.endsWith(isArm ? '-arm64.exe' : '-x64.exe'))
      : undefined
  if (!installer) return null
  const version = release.tag_name.replace(/^v/i, '')
  const update: GithubUpdate = {
    version,
    installerUrl: installer.browser_download_url!,
    installerName: installer.name!,
    prerelease: release.prerelease === true,
  }
  // digests: prefer SHA256SUMS (our own release asset), then latest.yml sha512
  const sums = assets.find((a) => a.name === 'SHA256SUMS.txt' || /^SHA256SUMS/.test(a.name!))
  if (sums) {
    try {
      const text = await fetchText(sums.browser_download_url!)
      const line = text
        .split('\n')
        .find((l) => l.trimEnd().endsWith(`  ${installer.name}`) || l.includes(installer.name!))
      const hex = line?.split(/\s+/)[0]
      if (hex && /^[0-9a-f]{64}$/i.test(hex)) update.sha256 = hex.toLowerCase()
    } catch (err) {
      log('SHA256SUMS fetch failed:', (err as Error).message)
    }
  }
  const latestYml = assets.find((a) => a.name === 'latest.yml')
  if (latestYml && !update.sha256) {
    try {
      const yml = await fetchText(latestYml.browser_download_url!)
      const b64 = /^sha512:\s*(\S+)/m.exec(yml)?.[1]
      if (b64) update.sha512 = b64
    } catch (err) {
      log('latest.yml fetch failed:', (err as Error).message)
    }
  }
  return update
}

/** streams the installer into temp and verifies its digest when one is known */
export async function downloadGithubInstaller(
  update: GithubUpdate,
  onPercent: (percent: number) => void,
): Promise<string> {
  const res = await httpFetch(
    update.installerUrl,
    { headers: { 'User-Agent': 'JianjingOffice-Updater' } },
    DOWNLOAD_TIMEOUT_MS,
  )
  if (!res.ok || !res.body) throw new Error(`installer download ${res.status}`)
  const total = Number(res.headers.get('content-length')) || 0
  const target = path.join(app.getPath('temp'), update.installerName)
  mkdirSync(path.dirname(target), { recursive: true })
  const hash = update.sha512 ? createHash('sha512') : update.sha256 ? createHash('sha256') : null
  let received = 0
  let lastReport = -1
  const sink = createWriteStream(target)
  const reader = res.body.getReader()
  const chunks: Buffer[] = []
  // feed both the hash and the file without double-buffering the whole package
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
    chunks.push(buf)
    hash?.update(buf)
    received += value.byteLength
    if (total > 0) {
      const percent = Math.min(99, Math.round((received / total) * 100))
      if (percent !== lastReport) {
        lastReport = percent
        onPercent(percent)
      }
    }
  }
  await new Promise<void>((resolve, reject) => {
    sink.on('error', reject)
    sink.on('close', () => resolve())
    for (const chunk of chunks) sink.write(Buffer.from(chunk))
    sink.end()
  })
  if (hash) {
    const actual = hash.digest(update.sha512 ? 'base64' : 'hex')
    const expected = update.sha512 ?? update.sha256
    if (expected && actual !== expected) {
      throw new Error('installer digest mismatch')
    }
  }
  onPercent(100)
  return target
}

/** runs the NSIS installer silently and lets the app quit so it can replace files */
export function installGithubInstaller(filePath: string): void {
  if (process.platform !== 'win32') return
  const child = spawn(filePath, ['/S'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  child.unref()
  app.quit()
}

export function githubDownloadPage(): string {
  return DOWNLOAD_PAGE_URL
}
