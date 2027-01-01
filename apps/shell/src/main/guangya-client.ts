import { randomUUID } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import OSS from 'ali-oss'

import { CloudSyncError, type WebDavItem, type WebDavProbeResult } from './webdav-client'

export const GUANGYA_WEB_URL = 'https://www.guangyapan.com/'

const ACCOUNT_BASE = 'https://account.guangyapan.com'
const API_BASE = 'https://api.guangyapan.com'
const CLIENT_ID = 'aMe-8VSlkrbQXpUR'
const REQUEST_TIMEOUT_MS = 60_000
const RATE_INTERVAL_MS = 500

export interface GuangyaTokens {
  accessToken: string
  refreshToken: string
  deviceId: string
  phone: string
  /** Real device signature from the web client's localStorage ('deviceid') */
  deviceSign?: string
  /** Web API device id from localStorage ('swangpan_web_device_id'), sent as 'did' */
  webDeviceId?: string
  /** Risk-control device id from localStorage ('shumei_id:v1'), sent as 'smid' */
  smid?: string
}

/** Device fingerprints captured from the Guangya web client so our API calls
 *  look identical to the browser's own requests (same did/smid/deviceSign). */
export interface GuangyaWebFingerprint {
  deviceId: string
  deviceSign: string
  webDeviceId: string
  smid: string
}

export interface GuangyaSmsSession {
  verificationId: string
  captchaToken: string
  deviceId: string
}

interface AccountErrorBody {
  error?: string
  error_description?: string
  captcha_token?: string
  verification_id?: string
  access_token?: string
  refresh_token?: string
  verification_token?: string
  sub?: string
}

interface CloudFile {
  fileId?: string
  fileName?: string
  fileSize?: number
  uTime?: number
  cTime?: number
  resType?: number
}

interface FileListBody extends ApiBody {
  data?: {
    total?: number
    list?: CloudFile[]
  }
}

interface ApiBody {
  code?: number
  error_code?: number
  msg?: string
  error?: string
  error_description?: string
}

interface CommonBody extends ApiBody {
  data?: {
    /** Guangya web API returns `signedURL` (capital URL) for get_res_download_url. */
    signedURL?: string
    signedUrl?: string
    downloadUrl?: string
    requestId?: string
    taskId?: string
    fileId?: string
    status?: number
    provider?: number
    region?: string
    objectPath?: string
    bucketName?: string
    endPoint?: string
    fullEndPoint?: string
    accessKeyID?: string
    accessKeyId?: string
    secretAccessKey?: string
    sessionToken?: string
    creds?: {
      accessKeyID?: string
      accessKeyId?: string
      secretAccessKey?: string
      sessionToken?: string
      expiration?: string
    }
  }
}

interface UploadToken {
  taskId: string
  objectPath: string
  bucketName: string
  endPoint: string
  region?: string
  accessKeyId: string
  secretAccessKey: string
  sessionToken: string
}

const lastRequestAt = new Map<string, number>()

function normalizePhoneE164(phone: string): string {
  const trimmed = (phone ?? '').trim()
  if (!trimmed) return ''
  const compact = trimmed.replace(/\s+/g, '')
  if (compact.startsWith('+86') && compact.length > 3) return `+86 ${compact.slice(3)}`
  if (compact.startsWith('+')) return compact
  const digits = compact.replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('1')) return `+86 ${digits}`
  return trimmed
}

function captchaMeta(e164: string): Record<string, string> {
  return {
    username: e164,
    phone_number: e164,
    VERIFICATION_PHONE: e164,
  }
}

function isCaptchaError(body: AccountErrorBody): boolean {
  const raw = `${body.error_description ?? ''} ${body.error ?? ''}`.toLowerCase()
  return raw.includes('captcha') || raw.includes('shield')
}

function friendlyAccountError(body: AccountErrorBody, status: number): string {
  const raw = `${body.error_description ?? ''} ${body.error ?? ''}`.trim()
  const lower = raw.toLowerCase()
  if (lower.includes('too frequent') || lower.includes('rate limit') || status === 429) {
    return '操作太频繁了，请稍等 1 分钟再试，期间不要反复点获取验证码'
  }
  if (isCaptchaError(body)) {
    return '光鸭暂时要求人机验证，请等 1 分钟后再点「登录并自动同步」，或点「打开光鸭网页版」登录一次'
  }
  if (lower.includes('verification') || lower.includes('code') || lower.includes('sms')) {
    return '验证码不对或已过期，请重新获取验证码'
  }
  if (lower.includes('phone') || lower.includes('user')) return '手机号不对，请检查后重试'
  if (status >= 500) return '光鸭服务暂时不可用，请稍后再试'
  return raw ? `光鸭返回错误：${raw}` : '登录失败，请稍后重试'
}

/**
 * Only an explicit auth rejection is "expired". Guangsya's API uses "token" in
 * ordinary business messages (e.g. get_res_center_token, sts token), so a loose
 * substring check used to mislabel quota/format/business errors as an expired
 * login and send the user into an endless re-login loop.
 */
function isAuthFailure(body: ApiBody, status: number): boolean {
  if (status === 401 || status === 403) return true
  if (body.code === 117 || body.code === 401 || body.code === 403) return true
  if (body.error_code === 16 || body.error === 'unauthenticated') return true
  const raw = `${body.error_description ?? ''} ${body.error ?? ''} ${body.msg ?? ''}`.toLowerCase()
  return (
    raw.includes('unauthorized') ||
    raw.includes('unauthenticated') ||
    raw.includes('登录已过期') ||
    raw.includes('未登录') ||
    raw.includes('无效token')
  )
}

function friendlyApiError(body: CommonBody, status: number): string {
  const raw = `${body.error_description ?? ''} ${body.error ?? ''} ${body.msg ?? ''}`.trim()
  const lower = raw.toLowerCase()
  if (isAuthFailure(body, status)) {
    return '光鸭登录已过期，请点「重新连接光鸭」重新登录一次'
  }
  if (lower.includes('space') || lower.includes('capacity') || lower.includes('quota')) {
    return '光鸭空间不足，无法保存文件'
  }
  if (status === 429) return '操作太频繁了，请稍后再试'
  if (status >= 500) return '光鸭服务暂时不可用，请稍后再试'
  return raw ? `光鸭返回错误：${raw}` : `同步失败（${status}），请稍后重试`
}

async function requestJson<T extends object>(
  url: string,
  body: Record<string, unknown>,
  headers: Record<string, string>,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<{ status: number; data: T }> {
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    const name = err instanceof Error ? err.name : ''
    if (name === 'TimeoutError' || name === 'AbortError') {
      throw new CloudSyncError('连接光鸭超时，请检查网络后重试')
    }
    throw new CloudSyncError('连不上光鸭，请检查网络后重试')
  }
  let data: T
  try {
    data = (await response.json()) as T
  } catch {
    throw new CloudSyncError('光鸭返回了无法识别的内容，请稍后重试')
  }
  return { status: response.status, data }
}

function accountHeaders(
  deviceId: string,
  captchaToken?: string,
  deviceSign?: string,
): Record<string, string> {
  return {
    'X-Device-Model': 'chrome%2F147.0.0.0',
    'X-Device-Name': 'PC-Chrome',
    'X-Device-Sign': deviceSign || `wdi10.${deviceId}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`,
    'X-Net-Work-Type': 'NONE',
    'X-OS-Version': 'Win32',
    'X-Platform-Version': '1',
    'X-Protocol-Version': '301',
    'X-Provider-Name': 'NONE',
    'X-SDK-Version': '9.1.3',
    'X-Client-Id': CLIENT_ID,
    'X-Client-Version': '0.0.1',
    'X-Device-Id': deviceId,
    ...(captchaToken ? { 'X-Captcha-Token': captchaToken } : {}),
  }
}

function unixMs(value: number | undefined): number {
  if (!value) return 0
  return value < 1e12 ? value * 1000 : value
}

/** Guangya cloud client using its web/API endpoints; no desktop client required. */
export class GuangyaCloudClient {
  private accessToken = ''
  private refreshToken = ''
  private readonly deviceId: string
  private readonly deviceSign: string
  private readonly webDeviceId: string
  private readonly smid: string
  private readonly phone: string
  private readonly onTokenRefreshed?: (tokens: GuangyaTokens) => void
  private refreshInFlight: Promise<void> | null = null

  constructor(tokens: GuangyaTokens, onTokenRefreshed?: (tokens: GuangyaTokens) => void) {
    this.accessToken = tokens.accessToken
    this.refreshToken = tokens.refreshToken
    this.deviceId = tokens.deviceId || randomUUID().replace(/-/g, '')
    this.deviceSign = tokens.deviceSign || `wdi10.${this.deviceId}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`
    this.webDeviceId = tokens.webDeviceId || this.deviceId
    this.smid = tokens.smid || ''
    this.phone = tokens.phone
    this.onTokenRefreshed = onTokenRefreshed
  }

  private tokens(): GuangyaTokens {
    return {
      accessToken: this.accessToken,
      refreshToken: this.refreshToken,
      deviceId: this.deviceId,
      deviceSign: this.deviceSign,
      webDeviceId: this.webDeviceId,
      smid: this.smid,
      phone: this.phone,
    }
  }

  /** Exact header set the Guangya web app sends to api.guangyapan.com. */
  private apiHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.accessToken}`,
      did: this.webDeviceId,
      dt: '4',
      ...(this.smid ? { smid: this.smid } : {}),
    }
  }

  private async rateLimit(path: string): Promise<void> {
    const now = Date.now()
    const last = lastRequestAt.get(path) ?? 0
    const wait = RATE_INTERVAL_MS - (now - last)
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    lastRequestAt.set(path, Date.now())
  }

  private async accountRequest<T extends AccountErrorBody>(
    path: string,
    body: Record<string, unknown>,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; data: T }> {
    const result = await requestJson<T>(
      `${ACCOUNT_BASE}${path}`,
      body,
      accountHeaders(this.deviceId, headers['X-Captcha-Token'], this.deviceSign),
    )
    return result
  }

  private async apiRequest<T extends ApiBody>(
    path: string,
    body: Record<string, unknown>,
    retry = true,
  ): Promise<T> {
    if (!this.accessToken)
      throw new CloudSyncError('光鸭登录已过期，请点「重新连接光鸭」重新登录一次')
    await this.rateLimit(path)
    const { status, data } = await requestJson<T>(`${API_BASE}${path}`, body, this.apiHeaders())
    // A network drop/reconnect can leave the cached access token stale. Guangya's
    // API replies HTTP 401 with code 117 ("invalid token"); refresh once and
    // retry. If the refresh itself fails, surface the original API error instead
    // of replacing it with a misleading "login expired" that re-login can't fix.
    if (retry && this.refreshToken && isAuthFailure(data, status)) {
      try {
        await this.refreshAccessToken()
      } catch (refreshErr) {
        if (status >= 400) {
          const raw = `${data.msg ?? ''} ${data.error_description ?? ''} ${data.error ?? ''}`.trim()
          throw new CloudSyncError(
            raw ? `光鸭返回错误：${raw}` : `同步失败（${status}），请稍后重试`,
          )
        }
        throw refreshErr
      }
      return this.apiRequest(path, body, false)
    }
    if (status >= 400) throw new CloudSyncError(friendlyApiError(data, status))
    return data
  }

  private async refreshAccessToken(): Promise<void> {
    if (this.refreshInFlight) return this.refreshInFlight
    this.refreshInFlight = (async () => {
      const { status, data } = await requestJson<AccountErrorBody>(
        `${ACCOUNT_BASE}/v1/auth/token`,
        {
          client_id: CLIENT_ID,
          grant_type: 'refresh_token',
          refresh_token: this.refreshToken,
        },
        {
          ...accountHeaders(this.deviceId, undefined, this.deviceSign),
          'x-action': 'AUTO_REFRESH',
        },
      )
      if (status >= 400 || !data.access_token) {
        const raw = `${data.error ?? ''} ${data.error_description ?? ''}`.toLowerCase()
        if (raw.includes('invalid_grant') || raw.includes('unauthenticated')) {
          throw new CloudSyncError('光鸭登录已过期，请点「重新连接光鸭」重新登录一次')
        }
        throw new CloudSyncError('刷新光鸭登录状态失败，请稍后重试')
      }
      this.accessToken = data.access_token
      if (data.refresh_token) this.refreshToken = data.refresh_token
      this.onTokenRefreshed?.(this.tokens())
    })().finally(() => {
      this.refreshInFlight = null
    })
    return this.refreshInFlight
  }

  /** Force-refresh the access token when an endpoint returns 200 but no usable data. */
  async forceRefreshToken(): Promise<void> {
    await this.refreshAccessToken()
  }

  /** Send an SMS code to the phone number and return the one-time verification session. */
  static async sendSmsCode(phone: string): Promise<GuangyaSmsSession> {
    const e164 = normalizePhoneE164(phone)
    if (!e164) throw new CloudSyncError('请输入正确的手机号')
    const deviceId = randomUUID().replace(/-/g, '')
    const meta = captchaMeta(e164)
    const initCaptcha = async (): Promise<string> => {
      const init = await requestJson<AccountErrorBody>(
        `${ACCOUNT_BASE}/v1/shield/captcha/init`,
        { client_id: CLIENT_ID, action: 'POST:/v1/auth/verification', device_id: deviceId, meta },
        accountHeaders(deviceId),
      )
      if (init.status >= 400 || !init.data.captcha_token) {
        throw new CloudSyncError(friendlyAccountError(init.data, init.status))
      }
      return init.data.captcha_token
    }
    let captchaToken = await initCaptcha()
    let verification = await requestJson<AccountErrorBody>(
      `${ACCOUNT_BASE}/v1/auth/verification`,
      { phone_number: e164, target: 'ANY', client_id: CLIENT_ID },
      accountHeaders(deviceId, captchaToken),
    )
    if (
      (verification.status >= 400 || !verification.data.verification_id) &&
      (isCaptchaError(verification.data) ||
        verification.data.error?.includes('captcha_invalid') ||
        verification.data.error_description?.includes('captcha_token expired'))
    ) {
      captchaToken = await initCaptcha()
      verification = await requestJson<AccountErrorBody>(
        `${ACCOUNT_BASE}/v1/auth/verification`,
        { phone_number: e164, target: 'ANY', client_id: CLIENT_ID },
        accountHeaders(deviceId, captchaToken),
      )
    }
    if (verification.status >= 400 || !verification.data.verification_id) {
      throw new CloudSyncError(friendlyAccountError(verification.data, verification.status))
    }
    return { verificationId: verification.data.verification_id, captchaToken, deviceId }
  }

  /** Complete SMS login and obtain long-lived access/refresh tokens. */
  static async loginWithSms(
    phone: string,
    session: GuangyaSmsSession,
    code: string,
  ): Promise<GuangyaTokens> {
    const e164 = normalizePhoneE164(phone)
    const smsCode = (code ?? '').trim()
    if (!e164 || !smsCode) throw new CloudSyncError('请输入手机号和短信验证码')
    if (!session.verificationId) throw new CloudSyncError('请先点「获取验证码」')
    const deviceId = session.deviceId || randomUUID().replace(/-/g, '')
    const meta = captchaMeta(e164)
    let captchaToken = session.captchaToken
    const initCaptcha = async (action: string): Promise<string> => {
      const init = await requestJson<AccountErrorBody>(
        `${ACCOUNT_BASE}/v1/shield/captcha/init`,
        { client_id: CLIENT_ID, action, device_id: deviceId, meta },
        accountHeaders(deviceId),
      )
      return init.data.captcha_token ?? ''
    }
    const verifyRequest = async (token: string) =>
      requestJson<AccountErrorBody>(
        `${ACCOUNT_BASE}/v1/auth/verification/verify`,
        {
          verification_id: session.verificationId,
          verification_code: smsCode,
          client_id: CLIENT_ID,
        },
        accountHeaders(deviceId, token),
      )
    let verify = await verifyRequest(captchaToken)
    if (verify.status >= 400 && isCaptchaError(verify.data)) {
      const freshToken = await initCaptcha('POST:/v1/auth/verification/verify')
      if (freshToken) {
        captchaToken = freshToken
        verify = await verifyRequest(freshToken)
      }
    }
    const verificationToken = verify.data.verification_token ?? ''
    if (verify.status >= 400 || !verificationToken) {
      throw new CloudSyncError(friendlyAccountError(verify.data, verify.status))
    }
    const signinRequest = async (token: string) =>
      requestJson<AccountErrorBody>(
        `${ACCOUNT_BASE}/v1/auth/signin`,
        {
          verification_code: smsCode,
          verification_token: verificationToken,
          username: e164,
          client_id: CLIENT_ID,
        },
        accountHeaders(deviceId, token),
      )
    let signin = await signinRequest(captchaToken)
    if (signin.status >= 400 && isCaptchaError(signin.data)) {
      const freshToken = await initCaptcha('POST:/v1/auth/signin')
      if (freshToken) signin = await signinRequest(freshToken)
    }
    if (signin.status >= 400 || !signin.data.access_token) {
      throw new CloudSyncError(friendlyAccountError(signin.data, signin.status))
    }
    return {
      accessToken: signin.data.access_token,
      refreshToken: signin.data.refresh_token ?? '',
      deviceId,
      phone: e164,
    }
  }

  /** Validate credentials and read the signed-in account label. */
  async probe(): Promise<WebDavProbeResult> {
    let response: Response
    try {
      response = await fetch(`${ACCOUNT_BASE}/v1/user/me`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          ...this.apiHeaders(),
          ...accountHeaders(this.deviceId, undefined, this.deviceSign),
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch {
      throw new CloudSyncError('连不上光鸭，请检查网络后重试')
    }
    const data = (await response.json().catch(() => ({}))) as AccountErrorBody
    // Only a real auth rejection counts as "expired". Shape quirks (a 200
    // without the expected fields) must not discard a freshly captured login —
    // the sync itself surfaces whatever is actually wrong.
    if (isAuthFailure(data, response.status)) {
      throw new CloudSyncError('光鸭登录已过期，请重新用手机号登录一次')
    }
    return {}
  }

  private async findFolder(parentId: string, name: string): Promise<CloudFile | undefined> {
    const pageSize = 100
    for (let page = 0; ; page++) {
      const data = await this.apiRequest<FileListBody>('/userres/v1/file/get_file_list', {
        parentId,
        page,
        pageSize,
        orderBy: 3,
        sortType: 1,
        fileTypes: [],
      })
      const list = data.data?.list ?? []
      const found = list.find((item) => item.resType === 2 && item.fileName === name)
      if (found) return found
      if (
        list.length < pageSize ||
        (data.data?.total && (page + 1) * pageSize >= data.data.total)
      ) {
        return undefined
      }
    }
  }

  private async folderId(name: string): Promise<string> {
    const existing = await this.findFolder('', name)
    if (existing?.fileId) return existing.fileId
    const created = await this.apiRequest<CommonBody>('/userres/v1/file/create_dir', {
      parentId: '',
      dirName: name,
    })
    if (created.code !== undefined && created.code !== 0) {
      throw new CloudSyncError(friendlyApiError(created, 400))
    }
    const after = await this.findFolder('', name)
    if (!after?.fileId) throw new CloudSyncError('创建「简境Office」文件夹失败，请重试')
    return after.fileId
  }

  async ensureDir(segments: readonly string[]): Promise<void> {
    const name = segments.find((s) => s && s !== '.' && s !== '..')
    if (name) await this.folderId(name)
  }

  /** the cloud drive's web id of a named folder, for deep-linking the web app */
  async cloudFolderId(name: string): Promise<string> {
    return this.folderId(name)
  }

  async list(segments: readonly string[] = []): Promise<WebDavItem[]> {
    const name = segments.find((s) => s && s !== '.' && s !== '..')
    if (!name) return []
    const parentId = await this.folderId(name)
    const result: WebDavItem[] = []
    const pageSize = 100
    for (let page = 0; ; page++) {
      const data = await this.apiRequest<FileListBody>('/userres/v1/file/get_file_list', {
        parentId,
        page,
        pageSize,
        orderBy: 3,
        sortType: 1,
        fileTypes: [],
      })
      const list = data.data?.list ?? []
      for (const item of list) {
        if (!item.fileId || !item.fileName) continue
        result.push({
          name: item.fileName,
          path: `/${name}/${item.fileName}`,
          isDir: item.resType === 2,
          mtimeMs: unixMs(item.uTime ?? item.cTime),
          sizeBytes: item.fileSize ?? 0,
          id: item.fileId,
        })
      }
      if (
        list.length < pageSize ||
        (data.data?.total && (page + 1) * pageSize >= data.data.total)
      ) {
        break
      }
    }
    return result
  }

  private async waitTaskDone(taskId: string): Promise<void> {
    for (let i = 0; i < 30; i++) {
      const data = await this.apiRequest<CommonBody>('/userres/v1/get_task_status', {
        taskId,
      })
      if (data.data?.status === 2) return
      if (data.data?.status === -1 || data.data?.status === 3) {
        throw new CloudSyncError('光鸭处理文件失败，请稍后重试')
      }
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
    throw new CloudSyncError('光鸭处理文件超时，请稍后重试')
  }

  private async waitUploadTask(taskId: string): Promise<void> {
    for (let i = 0; i < 120; i++) {
      const data = await this.apiRequest<CommonBody>('/userres/v1/file/get_info_by_task_id', {
        taskId,
      })
      if (data.data?.fileId) return
      const code = data.code ?? 0
      if (![0, 145, 146, 147, 155, 163].includes(code)) {
        throw new CloudSyncError(
          data.msg ? friendlyApiError(data, 400) : '光鸭上传失败，请稍后重试',
        )
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    throw new CloudSyncError('光鸭上传超时，请稍后重试')
  }

  private async getUploadToken(
    parentId: string,
    name: string,
    size: number,
  ): Promise<{ token: UploadToken; instant: boolean }> {
    // The web client uses /userres/v2/get_res_center_token with creds.accessKeyID
    // (capital ID); capacity 2 selects Aliyun OSS, the backend this client signs for.
    const body = { capacity: 2, name, parentId, res: { fileSize: size } }
    let lastError: CloudSyncError | undefined
    for (const path of ['/userres/v2/get_res_center_token', '/userres/v1/get_res_center_token']) {
      let data: CommonBody
      try {
        data = await this.apiRequest<CommonBody>(path, body)
      } catch (err) {
        if (err instanceof CloudSyncError) lastError = err
        continue
      }
      const d = data.data
      if (!d?.taskId) {
        if (data.code && data.code !== 156) {
          lastError = new CloudSyncError(friendlyApiError(data, 400))
        }
        continue
      }
      if (data.code === 156) {
        return {
          instant: true,
          token: {
            taskId: d.taskId,
            objectPath: '',
            bucketName: '',
            endPoint: '',
            accessKeyId: '',
            secretAccessKey: '',
            sessionToken: '',
          },
        }
      }
      const creds = d.creds ?? {}
      const accessKeyId =
        d.accessKeyID || d.accessKeyId || creds.accessKeyID || creds.accessKeyId || ''
      const secretAccessKey = d.secretAccessKey || creds.secretAccessKey || ''
      const sessionToken = d.sessionToken || creds.sessionToken || ''
      if (d.objectPath && d.bucketName && accessKeyId && secretAccessKey && sessionToken) {
        return {
          instant: false,
          token: {
            taskId: d.taskId,
            objectPath: d.objectPath.replace(/^\/+/, ''),
            bucketName: d.bucketName,
            endPoint: (d.endPoint || d.fullEndPoint || '').trim(),
            region: d.region,
            accessKeyId,
            secretAccessKey,
            sessionToken,
          },
        }
      }
      lastError = new CloudSyncError('光鸭上传凭证不完整，请打开光鸭网页版确认后重试')
    }
    if (lastError?.message.includes('上传凭证不完整') && this.refreshToken) {
      await this.forceRefreshToken()
      const retry = await this.apiRequest<CommonBody>('/userres/v2/get_res_center_token', body)
      const d = retry.data
      const creds = d?.creds ?? {}
      const accessKeyId =
        d?.accessKeyID || d?.accessKeyId || creds.accessKeyID || creds.accessKeyId || ''
      if (
        d?.taskId &&
        d.objectPath &&
        d.bucketName &&
        accessKeyId &&
        d.secretAccessKey &&
        d.sessionToken
      ) {
        return {
          instant: false,
          token: {
            taskId: d.taskId,
            objectPath: d.objectPath.replace(/^\/+/, ''),
            bucketName: d.bucketName,
            endPoint: (d.endPoint || d.fullEndPoint || '').trim(),
            region: d.region,
            accessKeyId,
            secretAccessKey: d.secretAccessKey,
            sessionToken: d.sessionToken,
          },
        }
      }
    }
    throw lastError ?? new CloudSyncError('获取光鸭上传凭证失败，请稍后重试')
  }

  private async uploadToOss(token: UploadToken, buffer: Buffer): Promise<void> {
    // Use the same ali-oss SDK and endpoint/region fields as the Guangya web client;
    // hand-rolled OSS signing hit nginx 405 on Guangya's upload endpoint.
    try {
      const client = new OSS({
        region: token.region || undefined,
        endpoint: token.endPoint,
        accessKeyId: token.accessKeyId,
        accessKeySecret: token.secretAccessKey,
        stsToken: token.sessionToken,
        bucket: token.bucketName,
      })
      await client.multipartUpload(token.objectPath, buffer, {
        partSize: 8 * 1024 * 1024,
        parallel: 3,
        timeout: 120_000,
      })
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      throw new CloudSyncError(
        `上传到光鸭失败${
          detail
            ? `：${detail
                .replace(/<[^>]+>/g, '')
                .trim()
                .slice(0, 120)}`
            : ''
        }`,
      )
    }
  }

  /** Guangya does not overwrite existing files, so delete before uploading when needed. */
  async putFile(
    segments: readonly string[],
    localPath: string,
    replaceExisting = false,
  ): Promise<void> {
    const folderName = segments[0]
    const fileName = segments[1]
    if (!folderName || !fileName) throw new CloudSyncError('同步路径无效')
    const parentId = await this.folderId(folderName)
    const existingId = await this.fileIdByName(parentId, fileName)
    if (existingId) {
      if (!replaceExisting) return
      await this.delete(segments)
    }
    const buffer = await readFile(localPath)
    const { token, instant } = await this.getUploadToken(parentId, fileName, buffer.length)
    if (!instant) await this.uploadToOss(token, buffer)
    await this.waitUploadTask(token.taskId)
  }

  /** Download through a signed URL and replace the local file atomically. */
  async getFile(segments: readonly string[], localPath: string): Promise<void> {
    const folderName = segments[0]
    const fileName = segments[1]
    if (!folderName || !fileName) throw new CloudSyncError('同步路径无效')
    const parentId = await this.folderId(folderName)
    const fileId = await this.fileIdByName(parentId, fileName)
    if (!fileId) throw new CloudSyncError(`云端找不到文件「${fileName}」`)
    const fetchSignedUrl = async (): Promise<{ url: string; message: string }> => {
      const data = await this.apiRequest<CommonBody>('/userres/v1/get_res_download_url', { fileId })
      const url = data.data?.signedURL || data.data?.signedUrl || data.data?.downloadUrl || ''
      const message = `${data.msg ?? ''} ${data.error_description ?? ''} ${data.error ?? ''}`.trim()
      return { url, message }
    }
    let { url: signedUrl, message: downloadError } = await fetchSignedUrl()
    if (!signedUrl && this.refreshToken) {
      // After a network drop, the download-url endpoint may return 200 with empty
      // data instead of HTTP 401. Refresh the token and retry once before failing.
      await this.forceRefreshToken()
      ;({ url: signedUrl, message: downloadError } = await fetchSignedUrl())
    }
    if (!signedUrl) {
      throw new CloudSyncError(
        `获取光鸭下载链接失败${downloadError ? `：${downloadError}` : '，请稍后重试或点「重新连接光鸭」'}`,
      )
    }
    let response: Response | undefined
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await fetch(signedUrl, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
      } catch {
        if (attempt === 1) throw new CloudSyncError('从光鸭下载文件失败，请检查网络后重试')
        await new Promise((resolve) => setTimeout(resolve, 500))
        continue
      }
      if (response.status === 401 || response.status === 403) {
        await this.forceRefreshToken()
        const refreshed = await fetchSignedUrl()
        if (!refreshed.url) {
          throw new CloudSyncError(
            `获取光鸭下载链接失败${refreshed.message ? `：${refreshed.message}` : '，请稍后重试或点「重新连接光鸭」'}`,
          )
        }
        signedUrl = refreshed.url
        continue
      }
      if (response.status >= 500 && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 500))
        continue
      }
      break
    }
    if (!response || response.status >= 400) {
      throw new CloudSyncError('从光鸭下载文件失败，请稍后重试')
    }
    const data = Buffer.from(await response.arrayBuffer())
    const temp = join(dirname(localPath), `.jj-sync-${randomUUID()}.tmp`)
    try {
      await writeFile(temp, data)
      await rename(temp, localPath)
    } catch (err) {
      await unlink(temp).catch(() => {})
      throw err
    }
  }

  private async fileIdByName(parentId: string, name: string): Promise<string | undefined> {
    const pageSize = 100
    for (let page = 0; ; page++) {
      const data = await this.apiRequest<FileListBody>('/userres/v1/file/get_file_list', {
        parentId,
        page,
        pageSize,
        orderBy: 3,
        sortType: 1,
        fileTypes: [],
      })
      const list = data.data?.list ?? []
      const found = list.find((item) => item.fileName === name && item.resType !== 2)
      if (found?.fileId) return found.fileId
      if (
        list.length < pageSize ||
        (data.data?.total && (page + 1) * pageSize >= data.data.total)
      ) {
        return undefined
      }
    }
  }

  async delete(segments: readonly string[]): Promise<void> {
    const folderName = segments[0]
    const fileName = segments[1]
    if (!folderName || !fileName) return
    const parentId = await this.folderId(folderName)
    const fileId = await this.fileIdByName(parentId, fileName)
    if (!fileId) return
    const data = await this.apiRequest<CommonBody>('/userres/v1/file/delete_file', {
      fileIds: [fileId],
    })
    if (data.code !== undefined && data.code !== 0) {
      throw new CloudSyncError(friendlyApiError(data, 400))
    }
    if (data.data?.taskId) await this.waitTaskDone(data.data.taskId)
  }
}
