import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

/**
 * Lightweight WebDAV client built on Node built-ins; no extra SDK or app credentials required.
 * The user copies the endpoint and secret from their cloud client; JianjingOffice talks directly to it and keeps credentials on this device.
 */

export class CloudSyncError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CloudSyncError'
  }
}

export interface WebDavItem {
  name: string
  /** A trailing slash marks a collection */
  path: string
  isDir: boolean
  mtimeMs: number
  sizeBytes: number
  /** Provider-side file identity (Guangya fileId, WebDAV ETag) for version checks */
  id?: string
}

export interface WebDavProbeResult {
  quotaAvailableBytes?: number
  quotaUsedBytes?: number
}

export interface CloudRemote {
  probe(): Promise<WebDavProbeResult>
  ensureDir(segments: readonly string[]): Promise<void>
  list(segments?: readonly string[]): Promise<WebDavItem[]>
  putFile(segments: readonly string[], localPath: string, replaceExisting?: boolean): Promise<void>
  getFile(segments: readonly string[], localPath: string): Promise<void>
  delete(segments: readonly string[]): Promise<void>
}

const REQUEST_TIMEOUT_MS = 20000

function friendlyHttpError(status: number, method: string): string {
  if (status === 401) return '账号或密钥不对，请重新复制后再试'
  if (status === 403) return '这个账号没有读写权限，请检查云盘的设置'
  if (status === 404) return '找不到这个地址，请确认服务器地址有没有填错'
  if (status === 405 && method === 'MKCOL') return '目录已存在'
  if (status === 507) return '云盘空间不足，无法保存文件'
  if (status >= 500) return '云盘服务暂时不可用，请稍后再试'
  return `连接失败（${status}），请检查地址和密钥`
}

export function normalizeWebDavUrl(raw: string): string {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) throw new CloudSyncError('请先填写云盘地址')
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new CloudSyncError('云盘地址格式不对，请检查后重试')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new CloudSyncError('云盘地址只支持 http 或 https')
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url.toString()
}

function tagValue(block: string, tag: string): string {
  const match = new RegExp(
    `<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tag}>`,
    'i',
  ).exec(block)
  return match ? match[1].trim() : ''
}

function decodeHref(href: string): string {
  try {
    return decodeURIComponent(href)
  } catch {
    return href
  }
}

function parseMultistatus(xml: string): {
  items: WebDavItem[]
  quotaAvailableBytes?: number
  quotaUsedBytes?: number
} {
  const items: WebDavItem[] = []
  let quotaAvailableBytes: number | undefined
  let quotaUsedBytes: number | undefined
  const responses = /<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi
  let match: RegExpExecArray | null
  while ((match = responses.exec(xml)) !== null) {
    const block = match[1]
    const rawHref = tagValue(block, 'href')
    if (!rawHref) continue
    const path = decodeHref(
      rawHref.startsWith('http://') || rawHref.startsWith('https://')
        ? new URL(rawHref).pathname
        : rawHref,
    )
    const name = path.replace(/\/+$/, '').split('/').pop() ?? ''
    const resourcetype = tagValue(block, 'resourcetype')
    const isDir =
      new RegExp(`<(?:[\\w-]+:)?collection\\b`, 'i').test(resourcetype) || path.endsWith('/')
    const mtimeRaw = tagValue(block, 'getlastmodified')
    const mtimeMs = mtimeRaw ? Date.parse(mtimeRaw) || 0 : 0
    const sizeRaw = tagValue(block, 'getcontentlength')
    const sizeBytes = sizeRaw ? Number(sizeRaw) || 0 : 0
    const quotaAvail = tagValue(block, 'quota-available-bytes')
    const quotaUsed = tagValue(block, 'quota-used-bytes')
    if (quotaAvail) quotaAvailableBytes = Number(quotaAvail) || 0
    if (quotaUsed) quotaUsedBytes = Number(quotaUsed) || 0
    items.push({
      name,
      path: isDir && !path.endsWith('/') ? `${path}/` : path,
      isDir,
      mtimeMs,
      sizeBytes,
    })
  }
  return { items, quotaAvailableBytes, quotaUsedBytes }
}

const CONTENT_TYPES: Record<string, string> = {
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.pdf': 'application/pdf',
  '.md': 'text/markdown; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

export class WebDavClient implements CloudRemote {
  private readonly baseUrl: string
  private readonly authHeader: string

  constructor(baseUrl: string, username: string, secret: string) {
    this.baseUrl = normalizeWebDavUrl(baseUrl)
    this.authHeader = `Basic ${Buffer.from(`${username}:${secret}`).toString('base64')}`
  }

  /** Join path segments into a full WebDAV URL, encoding each segment to handle Unicode and spaces */
  urlFor(segments: readonly string[] = []): string {
    const clean = segments
      .map((s) => s.replace(/^\/+|\/+$/g, ''))
      .filter((s) => s && s !== '.' && s !== '..')
      .map((s) => encodeURIComponent(s))
    return clean.length ? `${this.baseUrl}${clean.join('/')}` : this.baseUrl
  }

  private async request(
    method: string,
    url: string,
    headers: Record<string, string> = {},
    body?: BodyInit,
  ): Promise<Response> {
    let response: Response
    try {
      response = await fetch(url, {
        method,
        headers: {
          Authorization: this.authHeader,
          'User-Agent': 'JianjingOffice/0.2',
          ...headers,
        },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (err) {
      const name = err instanceof Error ? err.name : ''
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new CloudSyncError('连接超时，请检查网络或确认云盘客户端已打开')
      }
      throw new CloudSyncError('连不上云盘，请检查网络、地址，或确认云盘客户端已打开并开启 WebDAV')
    }
    if (response.status >= 400) {
      throw new CloudSyncError(friendlyHttpError(response.status, method))
    }
    return response
  }

  /** Check connectivity and read the remote quota when available */
  async probe(): Promise<WebDavProbeResult> {
    const response = await this.request('PROPFIND', this.baseUrl, { Depth: '0' })
    const xml = await response.text()
    return parseMultistatus(xml)
  }

  /** Create directories level by level; ignore 405 when they already exist */
  async ensureDir(segments: readonly string[]): Promise<void> {
    const clean = segments.map((s) => s.replace(/^\/+|\/+$/g, '')).filter(Boolean)
    let current: string[] = []
    for (const seg of clean) {
      current = [...current, seg]
      try {
        await this.request('MKCOL', this.urlFor(current) + '/')
      } catch (err) {
        if (err instanceof CloudSyncError && err.message === '目录已存在') continue
        throw err
      }
    }
  }

  /** List direct children of a directory */
  async list(segments: readonly string[] = []): Promise<WebDavItem[]> {
    const url = this.urlFor(segments) + '/'
    const response = await this.request('PROPFIND', url, { Depth: '1' })
    if (response.status === 207 || response.status === 200) {
      const xml = await response.text()
      const { items } = parseMultistatus(xml)
      const prefix = new URL(this.urlFor(segments) + '/').pathname
      return items.filter((item) => {
        if (item.path === prefix) return false
        const relative = item.path.startsWith(prefix) ? item.path.slice(prefix.length) : ''
        return relative.length > 0 && !relative.slice(0, -1).includes('/')
      })
    }
    return []
  }

  /** Upload a local file */
  async putFile(segments: readonly string[], localPath: string): Promise<void> {
    const data = await readFile(localPath)
    const contentType =
      CONTENT_TYPES[extname(localPath).toLowerCase()] ?? 'application/octet-stream'
    await this.request('PUT', this.urlFor(segments), { 'Content-Type': contentType }, data)
  }

  /** Download to a local file via a temp file and atomic rename */
  async getFile(segments: readonly string[], localPath: string): Promise<void> {
    const response = await this.request('GET', this.urlFor(segments))
    const buffer = Buffer.from(await response.arrayBuffer())
    const temp = join(dirname(localPath), `.jj-sync-${randomUUID()}.tmp`)
    try {
      await writeFile(temp, buffer)
      await rename(temp, localPath)
    } catch (err) {
      await unlink(temp).catch(() => {})
      throw err
    }
  }

  /** Delete a remote file; ignore missing files */
  async delete(segments: readonly string[]): Promise<void> {
    try {
      await this.request('DELETE', this.urlFor(segments))
    } catch (err) {
      if (err instanceof CloudSyncError && err.message.startsWith('找不到这个地址')) return
      throw err
    }
  }
}
