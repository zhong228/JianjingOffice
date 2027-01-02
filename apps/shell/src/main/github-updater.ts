import { mkdirSync } from 'node:fs'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { app, net, session } from 'electron'
import { downloadInstaller } from './installer-download'
import { releaseNotesFromYml } from './release-notes'

/**
 * GitHub-Releases fallback updater for installs without a baked update feed
 * (beta/test builds). Checks the repo's releases for the requested channel,
 * downloads the matching NSIS installer, verifies its digest and installs it
 * silently on the user's explicit restart-and-install click. The regular
 * electron-updater path keeps handling builds with a baked app-update.yml.
 */

const REPO = 'zhong228/JianjingOffice'
const RELEASES_BASE = `https://github.com/${REPO}/releases`
const LATEST_DOWNLOAD_BASE = `${RELEASES_BASE}/latest/download`
const DOWNLOAD_PAGE_URL = 'https://github.com/zhong228/JianjingOffice/releases'
const CHECK_TIMEOUT_MS = 8_000

/**
 * GitHub access from mainland China is unreliable, so every request races
 * the mirrors and the direct URL at once; whichever answers first with valid
 * content wins. Mirror health comes and goes, so dead hosts cost nothing but
 * their own failed probe. Installer integrity is guarded by the sha256/sha512
 * digest check, which a tampering mirror cannot pass.
 */
const MIRROR_PREFIXES = [
  'https://gh-proxy.com/',
  'https://ghproxy.net/',
  'https://ghfast.top/',
  'https://ghproxy.cc/',
  'https://github.moeyy.xyz/',
]

/**
 * Requests ride the Chromium network stack (net.fetch): it follows the
 * system proxy, which Node's own fetch ignores.
 */
async function fetchText(url: string, accept?: (text: string) => boolean): Promise<string> {
  const candidates = [...MIRROR_PREFIXES.map((m) => `${m}${url}`), url]
  const attempts = candidates.map(async (candidate) => {
    const res = await net.fetch(candidate, {
      headers: { 'User-Agent': 'JianjingOffice-Updater' },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`download ${res.status}`)
    const text = await res.text()
    if (accept && !accept(text)) throw new Error('unexpected feed content')
    log('fetched via', new URL(candidate).host)
    return text
  })
  try {
    return await Promise.any(attempts)
  } catch (error) {
    const errors = (error as { errors?: unknown[] }).errors ?? []
    const first = errors[0]
    throw first instanceof Error ? first : new Error('all update sources failed')
  }
}

export interface GithubUpdate {
  version: string
  installerUrl: string
  installerName: string
  /** hex sha256 from SHA256SUMS when the release publishes one */
  sha256?: string
  /** base64 sha512 from latest.yml when the release publishes one */
  sha512?: string
  /** markdown release notes, from latest.yml or the release's RELEASE-NOTES asset */
  releaseNotes?: string
  prerelease: boolean
}

export type UpdateChannel = 'stable' | 'beta'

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

/**
 * Parses electron-builder's latest.yml into an update candidate. `path` may
 * be a bare filename (resolved against the feed's download base) or an
 * absolute URL (the beta feed points across tags), both are accepted.
 */
function updateFromLatestYml(yml: string, downloadBase: string): GithubUpdate | null {
  const version = /^version:\s*(\S+)/m.exec(yml)?.[1]
  const file = /^path:\s*(\S+)/m.exec(yml)?.[1]
  const sha512 = /^sha512:\s*(\S+)/m.exec(yml)?.[1]
  const releaseNotes = releaseNotesFromYml(yml)
  if (!version || !file || !file.endsWith('.exe')) return null
  return {
    version,
    installerUrl: /^https?:\/\//i.test(file) ? file : `${downloadBase}/${file}`,
    installerName: file.split('/').pop() ?? file,
    sha512,
    ...(releaseNotes ? { releaseNotes } : {}),
    prerelease: false,
  }
}

/**
 * Version discovery without the GitHub API — api.github.com is unreachable
 * from many mainland networks and the release mirrors do not proxy it, while
 * github.com download URLs work everywhere. Each channel reads a fixed feed
 * file through the mirror chain:
 * - beta: releases/download/beta-feed/latest.yml — republished on every beta
 *   release, its `path` is an absolute URL into that beta's release assets;
 * - stable: releases/latest/download/latest.yml — GitHub's own redirect to
 *   the newest non-prerelease release.
 */
export async function fetchLatestRelease(channel: UpdateChannel): Promise<GithubUpdate | null> {
  if (channel === 'beta') {
    // the beta feed is authoritative; a missing or broken one falls back to
    // the stable feed so a beta user still hears about stable releases
    try {
      const yml = await fetchText(
        `${RELEASES_BASE}/download/beta-feed/latest.yml`,
        (text) => updateFromLatestYml(text, `${RELEASES_BASE}/download/beta-feed`) !== null,
      )
      const update = updateFromLatestYml(yml, `${RELEASES_BASE}/download/beta-feed`)
      if (update) return update
      log('beta feed did not parse; falling back to the stable feed')
    } catch (err) {
      log('beta feed unavailable:', (err as Error).message)
    }
  }
  const yml = await fetchText(
    `${LATEST_DOWNLOAD_BASE}/latest.yml`,
    (text) => updateFromLatestYml(text, LATEST_DOWNLOAD_BASE) !== null,
  )
  return updateFromLatestYml(yml, LATEST_DOWNLOAD_BASE)
}

/**
 * Release notes for `version`, read from the markdown asset attached to the
 * GitHub release (RELEASE-NOTES-<version>.md, then the older release-notes.md
 * name). Fetched through the same mirror race as the feed, so it works
 * wherever the update check itself works. Resolves null when no notes asset
 * exists; a missing asset must never break the update offer.
 */
export async function fetchReleaseNotes(version: string): Promise<string | null> {
  const tag = `v${version}`
  const candidates = [
    `${RELEASES_BASE}/download/${tag}/RELEASE-NOTES-${version}.md`,
    `${RELEASES_BASE}/download/${tag}/release-notes.md`,
  ]
  for (const url of candidates) {
    try {
      const text = await fetchText(url)
      if (text.trim()) return text
    } catch (err) {
      log('release notes unavailable:', (err as Error).message)
    }
  }
  return null
}

/** true when Electron would route the request through a configured proxy */
async function proxyInUse(url: string): Promise<boolean> {
  try {
    const resolved = await session?.defaultSession?.resolveProxy?.(url)
    if (!resolved) return false
    return /\b(PROXY|SOCKS)\b/i.test(resolved)
  } catch {
    return false
  }
}

/**
 * Downloads the installer through the mirror pool (parallel Range chunks over
 * the fastest sources) and verifies its digest before resolving the path.
 *
 * Without a proxy the chunks ride fresh Node connections (one per chunk),
 * because net.fetch channels every request for a host through a single
 * HTTP/2 connection. With a proxy configured the download stays on net.fetch
 * so it keeps following the system proxy, which is fast where direct GitHub
 * access is not. Should the direct stack be unusable (a TLS-intercepting
 * antivirus or proxy whose certificate only Chromium trusts), the download
 * falls back to net.fetch as well.
 */
export async function downloadGithubInstaller(
  update: GithubUpdate,
  onPercent: (percent: number, bytesPerSecond?: number) => void,
): Promise<string> {
  const target = path.join(app.getPath('temp'), update.installerName)
  mkdirSync(path.dirname(target), { recursive: true })
  const sources = [
    ...MIRROR_PREFIXES.map((prefix) => ({
      url: `${prefix}${update.installerUrl}`,
      label: new URL(prefix).host,
    })),
    { url: update.installerUrl, label: 'github.com' },
  ]
  const viaNet = (): Promise<string> =>
    downloadInstaller({
      sources,
      destination: target,
      ...(update.sha512 ? { sha512: update.sha512 } : {}),
      ...(update.sha256 ? { sha256: update.sha256 } : {}),
      onPercent,
      fetchImpl: (url, init) => net.fetch(url, init),
    })
  if (await proxyInUse(update.installerUrl)) return viaNet()
  try {
    return await downloadInstaller({
      sources,
      destination: target,
      ...(update.sha512 ? { sha512: update.sha512 } : {}),
      ...(update.sha256 ? { sha256: update.sha256 } : {}),
      onPercent,
    })
  } catch (error) {
    const message = (error as Error)?.message ?? ''
    if (!message.includes('no reachable download source')) throw error
    log('direct transport unreachable, retrying through the Chromium stack')
    return viaNet()
  }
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
