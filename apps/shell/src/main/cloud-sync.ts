import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'

import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  safeStorage,
  shell,
  webContents,
  WebContents,
  WebContentsView,
} from 'electron'
import {
  configuredDefaultSaveDir,
  DEFAULT_SAVE_DIR_KEY,
  mkdirDirs,
} from '@jianjingoffice/electron-utils/default-save-dir'
import { isHiddenExportPath } from '@jianjingoffice/electron-utils'
import { onDocumentWrite } from '@jianjingoffice/electron-utils/document-write-hook'
import { writeAppSetting } from './app-settings'
import { SyncBaseStore } from './cloud-sync-base'
import {
  detectChanges,
  sha256File,
  uploadLanded,
  type PendingUpload,
  type SyncEntry,
} from './cloud-sync-diff'
import { mergeDocument } from './cloud-sync-merge'
import { CloudSyncError, WebDavClient, type CloudRemote } from './webdav-client'
import {
  GuangyaCloudClient,
  GUANGYA_WEB_URL,
  type GuangyaSmsSession,
  type GuangyaTokens,
  type GuangyaWebFingerprint,
} from './guangya-client'
import {
  CLOUD_FOLDER_NAME,
  CLOUD_SYNC_CHANNELS,
  CLOUD_SYNC_PRESETS,
  type CloudConnectPreset,
  type CloudSyncConnectInput,
  type CloudSyncStatus,
} from '../shared/cloud-sync-api'

/**
 * JianjingOffice cloud sync engine
 *
 * Design goals (beginner-friendly):
 * - Default local sync folder works out of the box: documents live in <Documents>/JianjingOffice with no account needed
 * - Once a provider is bound, create the JianjingOffice folder automatically and handle upload, timestamp comparison and deletion propagation (in-app deletes remove the cloud copy; the provider's trash keeps it recoverable)
 * - Encrypt the secret with OS safeStorage on this device; only one provider is bound at a time
 */

const SYNC_EXTENSIONS = new Set([
  '.docx',
  '.xlsx',
  '.pptx',
  '.pdf',
  '.md',
  '.html',
  '.htm',
  '.txt',
  '.csv',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
])

const AUTO_SYNC_INTERVAL_MS = 15_000
const SYNC_DEBOUNCE_MS = 800
const MTIME_TOLERANCE_MS = 1_500
/** How long the hidden self-healing web client waits for a token capture */
const HIDDEN_REAUTH_TIMEOUT_MS = 30_000

interface StoredConfig {
  mode: 'local' | 'webdav' | 'guangya'
  preset: CloudConnectPreset
  baseUrl: string
  username: string
  /** Encrypted secret (base64); empty when OS encryption is unavailable */
  secretEnc: string
  phone: string
  accessTokenEnc: string
  refreshTokenEnc: string
  deviceId: string
  /** Encrypted web device signature ('deviceid' in web localStorage) */
  deviceSignEnc: string
  /** 'did' sent by the web client ('swangpan_web_device_id') */
  webDeviceId: string
  /** 'smid' sent by the web client ('shumei_id:v1') */
  smid: string
  localDir: string
  autoSync: boolean
  lastSyncAt: number
  syncedFiles: number
  /** Files left untouched by the last sync because neither side had changed */
  skippedFiles: number
  lastLocalNames: string[]
  /** Files opened outside the sync folder that the user expects to sync too */
  trackedPaths: string[]
  lastSynced: Record<string, SyncEntry>
}

interface LocalFileInfo {
  name: string
  path: string
  mtimeMs: number
  sizeBytes: number
}

function defaultConfig(): StoredConfig {
  return {
    mode: 'local',
    preset: 'guangya',
    baseUrl: '',
    username: '',
    secretEnc: '',
    phone: '',
    accessTokenEnc: '',
    refreshTokenEnc: '',
    deviceId: '',
    deviceSignEnc: '',
    webDeviceId: '',
    smid: '',
    localDir: '',
    autoSync: true,
    lastSyncAt: 0,
    syncedFiles: 0,
    skippedFiles: 0,
    lastLocalNames: [],
    trackedPaths: [],
    lastSynced: {},
  }
}

function configFile(): string {
  return join(app.getPath('userData'), 'cloud-sync.json')
}

function readConfig(): StoredConfig {
  try {
    const raw = JSON.parse(readFileSync(configFile(), 'utf8')) as Partial<StoredConfig>
    return { ...defaultConfig(), ...raw }
  } catch {
    return defaultConfig()
  }
}

function saveConfig(config: StoredConfig): void {
  try {
    mkdirDirs(app.getPath('userData'))
    writeFileSync(configFile(), JSON.stringify(config, null, 2), 'utf8')
  } catch (err) {
    console.warn('[cloud-sync] 保存配置失败', err)
  }
}

function encryptSecret(secret: string): string {
  if (!safeStorage.isEncryptionAvailable()) return ''
  return safeStorage.encryptString(secret).toString('base64')
}

function decryptSecret(enc: string): string {
  if (!enc || !safeStorage.isEncryptionAvailable()) return ''
  try {
    return safeStorage.decryptString(Buffer.from(enc, 'base64'))
  } catch {
    return ''
  }
}

/** Read the real device fingerprints the Guangya web app stores in localStorage. */
const WEB_FINGERPRINT_SCRIPT = `JSON.stringify({
  deviceSign: localStorage.getItem('deviceid') || '',
  webDeviceId: localStorage.getItem('swangpan_web_device_id') || '',
  smid: localStorage.getItem('shumei_id:v1') || ''
})`

function createWebFingerprint(deviceId = randomUUID().replace(/-/g, '')): GuangyaWebFingerprint {
  return {
    deviceId,
    deviceSign: `wdi10.${deviceId}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`,
    webDeviceId: randomBytes(16).toString('hex'),
    smid: '',
  }
}

function parseWebFingerprint(raw: unknown): GuangyaWebFingerprint | null {
  try {
    const value = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<
      string,
      unknown
    > | null
    if (!value || typeof value !== 'object') return null
    const deviceSign = typeof value.deviceSign === 'string' ? value.deviceSign : ''
    const match = deviceSign.match(/^wdi10\.([0-9a-f]{32})/i)
    return {
      deviceId: match?.[1] ?? '',
      deviceSign,
      webDeviceId: typeof value.webDeviceId === 'string' ? value.webDeviceId : '',
      smid: typeof value.smid === 'string' ? value.smid : '',
    }
  } catch {
    return null
  }
}

function isSyncableFile(name: string): boolean {
  return (
    !name.startsWith('.') && SYNC_EXTENSIONS.has(name.slice(name.lastIndexOf('.')).toLowerCase())
  )
}

function scanLocalFiles(dir: string): LocalFileInfo[] {
  if (!existsSync(dir)) return []
  const result: LocalFileInfo[] = []
  for (const name of readdirSync(dir)) {
    if (!isSyncableFile(name)) continue
    const path = join(dir, name)
    try {
      const st = statSync(path)
      if (!st.isFile()) continue
      result.push({ name, path, mtimeMs: st.mtimeMs, sizeBytes: st.size })
    } catch {
      // File is being written or vanished; skip this pass
    }
  }
  return result
}

function scanTrackedFiles(paths: readonly string[]): LocalFileInfo[] {
  const result: LocalFileInfo[] = []
  for (const path of paths) {
    if (!isAbsolutePath(path) || !isSyncableFile(basename(path))) continue
    try {
      const st = statSync(path)
      if (!st.isFile()) continue
      result.push({ name: basename(path), path, mtimeMs: st.mtimeMs, sizeBytes: st.size })
    } catch {
      // The file was moved or deleted; drop it from the next sync pass
    }
  }
  return result
}

export class CloudSyncService {
  private config: StoredConfig
  private syncing = false
  /** A save landed while a sync pass was already running; run one more pass after it. */
  private syncPending = false
  private timer: ReturnType<typeof setInterval> | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private lastError: string | undefined
  private mergeNote: string | undefined
  private readonly baseStore: SyncBaseStore
  private quotaAvailableBytes: number | undefined
  /** Recent open order; earlier names upload first */
  private openOrder: string[] = []
  /** File names deleted inside the app; the next sync deletes them from the cloud too */
  private pendingDeleteNames: string[] = []
  /** Fallback credentials when OS safeStorage is unavailable */
  private sessionSecret = ''
  private sessionTokens: GuangyaTokens | null = null
  private smsSession: { phone: string; session: GuangyaSmsSession; createdAt: number } | null = null
  private webWindow: BrowserWindow | null = null
  /** opens the drive web app inside the main window (the cloud tab); the
   *  popup below stays as the fallback when no tab manager is attached */
  tabOpener: ((url: string) => void) | null = null
  /** Throttle automatic re-authentication after a network drop invalidates the token */
  private autoReauthAt = 0

  constructor() {
    this.config = readConfig()
    this.baseStore = new SyncBaseStore(join(app.getPath('userData'), 'cloud-sync-base'))
  }

  private get localDir(): string {
    return this.config.localDir || configuredDefaultSaveDir(app)
  }

  private ensureLocalDir(): string {
    const dir = this.localDir
    try {
      mkdirDirs(dir)
    } catch {
      // Keep the path when the directory is unavailable; status reports the issue
    }
    return dir
  }

  private client(): CloudRemote | null {
    if (this.config.mode === 'guangya') {
      const accessToken =
        decryptSecret(this.config.accessTokenEnc) || this.sessionTokens?.accessToken || ''
      if (!accessToken) return null
      const tokens: GuangyaTokens = {
        accessToken,
        refreshToken:
          decryptSecret(this.config.refreshTokenEnc) || this.sessionTokens?.refreshToken || '',
        deviceId: this.config.deviceId || this.sessionTokens?.deviceId || '',
        deviceSign:
          decryptSecret(this.config.deviceSignEnc) || this.sessionTokens?.deviceSign || '',
        webDeviceId: this.config.webDeviceId || this.sessionTokens?.webDeviceId || '',
        smid: this.config.smid || this.sessionTokens?.smid || '',
        phone: this.config.phone || this.sessionTokens?.phone || '',
      }
      // Persist tokens refreshed mid-session, otherwise the next app restart would
      // reuse the expired token and hit the same sync error again.
      return new GuangyaCloudClient(tokens, (fresh) => {
        const accessTokenEnc = encryptSecret(fresh.accessToken)
        if (accessTokenEnc) {
          this.config = {
            ...this.config,
            accessTokenEnc,
            refreshTokenEnc: encryptSecret(fresh.refreshToken),
            deviceId: fresh.deviceId || this.config.deviceId,
            deviceSignEnc: encryptSecret(fresh.deviceSign || '') || this.config.deviceSignEnc,
            webDeviceId: fresh.webDeviceId || this.config.webDeviceId,
            smid: fresh.smid || this.config.smid,
            phone: fresh.phone || this.config.phone,
          }
          saveConfig(this.config)
        } else {
          this.sessionTokens = fresh
        }
      })
    }
    if (this.config.mode === 'webdav' && this.config.baseUrl) {
      const secret = decryptSecret(this.config.secretEnc) || this.sessionSecret
      if (!secret) return null
      return new WebDavClient(this.config.baseUrl, this.config.username, secret)
    }
    return null
  }

  status(): CloudSyncStatus {
    const isCloud = this.config.mode !== 'local' && !!this.client()
    const presetMeta = CLOUD_SYNC_PRESETS.find((p) => p.id === this.config.preset)
    const label = isCloud ? (presetMeta?.label ?? '我的云盘') : '同步文件夹'
    const localDir = this.ensureLocalDir()
    const account =
      this.config.mode === 'guangya'
        ? maskPhone(this.config.phone || this.sessionTokens?.phone || '')
        : this.config.username
    return {
      mode: isCloud ? this.config.mode : 'local',
      preset: isCloud ? this.config.preset : 'localFolder',
      label,
      account: isCloud ? account || '已登录' : basename(localDir),
      localDir,
      remoteDir: isCloud ? `/${CLOUD_FOLDER_NAME}` : localDir,
      connected: true,
      syncing: this.syncing,
      lastSyncAt: this.config.lastSyncAt,
      syncedFiles: this.config.syncedFiles,
      skippedFiles: this.config.skippedFiles,
      ...(isCloud && this.quotaAvailableBytes !== undefined
        ? { quotaAvailableBytes: this.quotaAvailableBytes }
        : {}),
      ...(this.lastError ? { error: this.lastError } : {}),
      ...(this.mergeNote ? { mergeNote: this.mergeNote } : {}),
      autoSync: this.config.autoSync,
    }
  }

  private broadcast(): void {
    const status = this.status()
    for (const contents of webContents.getAllWebContents()) {
      if (!contents.isDestroyed()) contents.send(CLOUD_SYNC_CHANNELS.changed, status)
    }
  }

  /** Start the periodic sync timer (every 15 seconds when auto sync is on) */
  start(): void {
    this.ensureLocalDir()
    if (this.timer) clearInterval(this.timer)
    this.timer = setInterval(() => {
      if (this.config.autoSync && this.config.mode !== 'local') void this.syncOnce()
    }, AUTO_SYNC_INTERVAL_MS)
    this.timer.unref?.()
    if (this.config.mode !== 'local' && this.config.autoSync) void this.syncOnce()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.timer = null
    this.debounceTimer = null
  }

  /** Debounce sync requests so opening or saving several files in a row does not spam the provider */
  scheduleSync(): void {
    if (!this.config.autoSync || this.config.mode === 'local') return
    this.syncPending = true
    if (this.syncing) return
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.syncOnce()
    }, SYNC_DEBOUNCE_MS)
  }

  /** Called after any editor writes a syncable document to disk (manual save or autosave). */
  notifyDocumentSaved(path: string): void {
    if (typeof path !== 'string' || !isAbsolutePath(path)) return
    const name = basename(path)
    if (!isSyncableFile(name) || isHiddenExportPath(path)) return
    const dir = this.localDir
    const inside = path.startsWith(dir + '\\') || path.startsWith(dir + '/')
    if (!inside) {
      if (this.config.mode === 'local') return
      this.config.trackedPaths = [
        path,
        ...this.config.trackedPaths.filter((p) => p !== path),
      ].slice(0, 200)
      saveConfig(this.config)
    }
    this.openOrder = [name, ...this.openOrder.filter((n) => n !== name)].slice(0, 40)
    this.scheduleSync()
  }

  /** Called when a document opens: records open order and includes outside files in sync */
  notifyDocumentOpened(path: string): void {
    const name = basename(path)
    if (!isSyncableFile(name)) return
    const dir = this.localDir
    const inside = path.startsWith(dir + '\\') || path.startsWith(dir + '/')
    if (!inside) {
      if (this.config.mode === 'local') return
      this.config.trackedPaths = [
        path,
        ...this.config.trackedPaths.filter((p) => p !== path),
      ].slice(0, 200)
      saveConfig(this.config)
    }
    this.openOrder = [name, ...this.openOrder.filter((n) => n !== name)].slice(0, 40)
    this.scheduleSync()
  }

  /** Called after a rename inside the app: the old cloud name is retired and the
   *  renamed file uploads under its new name on the next pass */
  notifyDocumentRenamed(oldPath: string, newPath: string): void {
    const oldName = basename(oldPath)
    const newName = basename(newPath)
    if (this.config.mode === 'local' || oldName === newName || !isSyncableFile(oldName)) return
    if (this.config.trackedPaths.includes(oldPath)) {
      this.config.trackedPaths = this.config.trackedPaths.map((p) => (p === oldPath ? newPath : p))
      saveConfig(this.config)
    }
    this.openOrder = this.openOrder.map((n) => (n === oldName ? newName : n))
    this.pendingDeleteNames = [...new Set([...this.pendingDeleteNames, oldName])]
    this.scheduleSync()
  }

  /** Called after a delete inside the app: the next sync deletes the cloud copy too */
  notifyDocumentDeleted(path: string): void {
    const dir = this.localDir
    const inside = path.startsWith(dir + '\\') || path.startsWith(dir + '/')
    if (!inside) {
      if (this.config.trackedPaths.includes(path)) {
        this.config.trackedPaths = this.config.trackedPaths.filter((p) => p !== path)
        saveConfig(this.config)
      }
      const outsideName = basename(path)
      if (this.config.mode === 'local' || !isSyncableFile(outsideName)) return
      this.pendingDeleteNames = [...new Set([...this.pendingDeleteNames, outsideName])]
      this.scheduleSync()
      return
    }
    const name = basename(path)
    if (!isSyncableFile(name)) return
    this.pendingDeleteNames = [...new Set([...this.pendingDeleteNames, name])]
    this.scheduleSync()
  }

  /**
   * Restore a record whose file vanished from the disk: download the cloud
   * copy back to the file's old folder (or the sync folder when that folder
   * is gone), retarget the recents entry and return the restored path. Null
   * means the cloud has no such file either — the caller then offers the
   * remove-from-list dialog.
   */
  async restoreMissing(path: string): Promise<string | null> {
    const client = this.client()
    if (!client) return null
    const name = basename(path)
    if (!isSyncableFile(name)) return null
    let remote: { name?: string } | undefined
    try {
      remote = (await client.list([CLOUD_FOLDER_NAME])).find(
        (item) => !item.isDir && item.name === name,
      )
    } catch {
      return null
    }
    if (!remote) return null
    const dir = dirname(path)
    const targetDir = existsSync(dir) ? dir : this.localDir
    const target = join(targetDir, name)
    await client.getFile([CLOUD_FOLDER_NAME, name], target)
    if (targetDir !== this.localDir) {
      this.config.trackedPaths = [
        target,
        ...this.config.trackedPaths.filter((p) => p !== target),
      ].slice(0, 200)
      saveConfig(this.config)
    }
    this.openOrder = [name, ...this.openOrder.filter((n) => n !== name)].slice(0, 40)
    this.scheduleSync()
    replaceRecentsHook?.(path, target)
    return target
  }

  async connect(input: CloudSyncConnectInput): Promise<CloudSyncStatus> {
    const preset: CloudConnectPreset =
      input.preset === 'jianguoyun' || input.preset === 'custom' ? input.preset : 'guangya'
    const baseUrl = normalizeUrlOrThrow(input.baseUrl)
    const username = (input.username ?? '').trim()
    const secret = (input.secret ?? '').trim()
    if (!username) throw new CloudSyncError('请填写云盘账号')
    if (!secret) throw new CloudSyncError('请填写云盘密钥（不是登录密码）')

    const client = new WebDavClient(baseUrl, username, secret)
    const probe = await client.probe()
    await client.ensureDir([CLOUD_FOLDER_NAME])
    this.quotaAvailableBytes = probe.quotaAvailableBytes

    const secretEnc = encryptSecret(secret)
    this.sessionSecret = secretEnc ? '' : secret
    this.sessionTokens = null
    this.config = {
      ...this.config,
      mode: 'webdav',
      preset,
      baseUrl,
      username,
      secretEnc,
      phone: '',
      accessTokenEnc: '',
      refreshTokenEnc: '',
      deviceId: '',
      deviceSignEnc: '',
      webDeviceId: '',
      smid: '',
      autoSync: input.autoSync !== false,
      lastSyncAt: 0,
      syncedFiles: 0,
      skippedFiles: 0,
      lastLocalNames: [],
      lastSynced: {},
    }
    if (secretEnc) {
      saveConfig(this.config)
    } else {
      console.warn('[cloud-sync] 系统安全存储不可用，密钥仅保存在本次会话')
    }
    this.lastError = undefined
    this.broadcast()
    await this.syncOnce()
    return this.status()
  }

  async sendSmsCode(phone: string): Promise<void> {
    const session = await GuangyaCloudClient.sendSmsCode(phone)
    this.smsSession = { phone: (phone ?? '').trim(), session, createdAt: Date.now() }
  }

  async verifySmsCode(phone: string, code: string): Promise<CloudSyncStatus> {
    const pending = this.smsSession
    if (
      !pending ||
      pending.phone !== (phone ?? '').trim() ||
      Date.now() - pending.createdAt > 10 * 60_000
    ) {
      throw new CloudSyncError('验证码已过期，请重新获取验证码')
    }
    const tokens = await GuangyaCloudClient.loginWithSms(phone, pending.session, code)
    // Use the same device fingerprint family as the web client: did, smid and
    // deviceSign must stay consistent across SMS login and the embedded web app.
    const fp = createWebFingerprint(tokens.deviceId)
    const fullTokens: GuangyaTokens = {
      ...tokens,
      deviceId: fp.deviceId,
      deviceSign: fp.deviceSign,
      webDeviceId: fp.webDeviceId,
      smid: fp.smid,
    }
    const client = new GuangyaCloudClient(fullTokens)
    await client.probe()
    await client.ensureDir([CLOUD_FOLDER_NAME])
    this.smsSession = null
    const accessTokenEnc = encryptSecret(tokens.accessToken)
    const refreshTokenEnc = encryptSecret(tokens.refreshToken)
    this.sessionTokens = accessTokenEnc ? null : fullTokens
    this.sessionSecret = ''
    this.config = {
      ...this.config,
      mode: 'guangya',
      preset: 'guangya',
      baseUrl: '',
      username: '',
      secretEnc: '',
      phone: tokens.phone,
      accessTokenEnc,
      refreshTokenEnc,
      deviceId: fp.deviceId,
      deviceSignEnc: encryptSecret(fp.deviceSign),
      webDeviceId: fp.webDeviceId,
      smid: fp.smid,
      autoSync: true,
      lastSyncAt: 0,
      syncedFiles: 0,
      skippedFiles: 0,
      lastLocalNames: [],
      lastSynced: {},
    }
    if (accessTokenEnc) saveConfig(this.config)
    this.lastError = undefined
    this.broadcast()
    await this.syncOnce()
    return this.status()
  }

  /** Keep the embedded web client on the exact same device identity as our API calls. */
  private injectWebFingerprint(wc: WebContents): void {
    const deviceSign = decryptSecret(this.config.deviceSignEnc)
    const webDeviceId = this.config.webDeviceId
    if (!deviceSign || !webDeviceId || wc.isDestroyed()) return
    const script = `localStorage.setItem('deviceid', ${JSON.stringify(deviceSign)});localStorage.setItem('swangpan_web_device_id', ${JSON.stringify(webDeviceId)});`
    let injected = false
    wc.on('did-finish-load', () => {
      if (injected || wc.isDestroyed()) return
      injected = true
      void wc
        .executeJavaScript(script)
        .then(() => {
          if (!wc.isDestroyed()) wc.reload()
        })
        .catch(() => {})
    })
  }

  /** the web-app URL of the synced cloud folder, or the web root as a fallback */
  private async cloudWebUrl(): Promise<string> {
    if (this.config.mode !== 'guangya') return GUANGYA_WEB_URL
    const guangyaClient =
      this.client() instanceof GuangyaCloudClient ? (this.client() as GuangyaCloudClient) : null
    if (!guangyaClient) return GUANGYA_WEB_URL
    try {
      const folderId = await guangyaClient.cloudFolderId(CLOUD_FOLDER_NAME)
      return `${GUANGYA_WEB_URL.replace(/\/+$/, '')}/home/all/${folderId}-${encodeURIComponent(CLOUD_FOLDER_NAME)}`
    } catch {
      // token/network hiccup: the web root still opens, where the user can sign in
      return GUANGYA_WEB_URL
    }
  }

  /**
   * A WebContentsView for the cloud-drive tab: the web app runs in the main
   * window (no popup), shares the web session and device identity, and keeps
   * capturing fresh sign-in tokens exactly like the popup used to.
   */
  createWebTabView(url: string): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: 'persist:jianjingoffice-guangya-web',
      },
    })
    this.injectWebFingerprint(view.webContents)
    this.watchWebLoginCapture(view.webContents)
    void view.webContents.loadURL(url)
    return view
  }

  async openWebPage(): Promise<void> {
    if (this.webWindow && !this.webWindow.isDestroyed()) {
      this.webWindow.focus()
      return
    }
    // The drive opens inside the main window as a tab; the popup below only
    // remains as the fallback when no tab manager is attached (early startup).
    const url = await this.cloudWebUrl()
    if (this.tabOpener) {
      this.tabOpener(url)
      return
    }
    const win = new BrowserWindow({
      width: 1120,
      height: 760,
      minWidth: 760,
      minHeight: 520,
      title: '光鸭云盘网页版',
      autoHideMenuBar: true,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: 'persist:jianjingoffice-guangya-web',
      },
    })
    this.webWindow = win
    win.on('closed', () => {
      this.webWindow = null
    })
    this.injectWebFingerprint(win.webContents)
    this.watchWebLogin(win)
    await win.loadURL(url)
  }

  /** Capture the sign-in token and real device fingerprints from the embedded web client. */
  private watchWebLogin(win: BrowserWindow, onCaptured?: () => void): void {
    this.watchWebLoginCapture(win.webContents, {
      onCaptured,
      closeOnCapture: () => {
        if (!win.isDestroyed()) win.close()
      },
      onGone: () => {
        // The window may already be closing; nothing to detach by hand.
      },
    })
    win.on('closed', () => {
      try {
        if (!win.webContents.isDestroyed() && win.webContents.debugger.isAttached()) {
          win.webContents.debugger.detach()
        }
      } catch {
        // The window may already be closing.
      }
    })
  }

  /** Debugger-based capture shared by the popup and the in-window cloud tab. */
  private watchWebLoginCapture(
    wc: WebContents,
    opts?: {
      onCaptured?: () => void
      /** called after a token is captured; the popup closes itself, the tab stays */
      closeOnCapture?: () => void
      /** called when the host is gone (popup closed) */
      onGone?: () => void
    },
  ): void {
    const requests = new Map<string, string>()
    let handling = false
    try {
      wc.debugger.attach('1.3')
    } catch {
      return
    }
    const detach = () => {
      try {
        if (wc.debugger.isAttached()) wc.debugger.detach()
      } catch {
        // The host may already be gone.
      }
    }
    wc.debugger.on('message', (_event, method, params) => {
      if (method === 'Network.requestWillBeSent') {
        const req = params as {
          requestId?: string
          request?: { url?: string; headers?: Record<string, string> }
        }
        if (req.requestId && req.request?.headers) {
          const deviceId =
            req.request.headers['X-Device-Id'] ?? req.request.headers['x-device-id'] ?? ''
          requests.set(req.requestId, deviceId)
        }
      }
      if (method === 'Network.responseReceived') {
        const res = params as { requestId?: string; response?: { url?: string; status?: number } }
        const url = res.response?.url ?? ''
        if (handling || res.response?.status !== 200) return
        if (!/account\.guangyapan\.com\/v1\/auth\/(signin|token)/.test(url)) return
        handling = true
        void (async () => {
          try {
            const { body } = await wc.debugger.sendCommand('Network.getResponseBody', {
              requestId: res.requestId ?? '',
            })
            const data = JSON.parse(body) as { access_token?: string; refresh_token?: string }
            if (!data.access_token) return
            const rawFingerprint = await wc.executeJavaScript(WEB_FINGERPRINT_SCRIPT)
            const webFingerprint = parseWebFingerprint(rawFingerprint)
            await this.applyWebTokens(
              data.access_token,
              data.refresh_token ?? '',
              requests.get(res.requestId ?? '') ?? '',
              webFingerprint ?? undefined,
              opts?.onCaptured,
            )
            detach()
            opts?.closeOnCapture?.()
          } catch {
            // Ignore capture failures so the embedded web page keeps working normally.
          } finally {
            handling = false
          }
        })()
      }
    })
    void wc.debugger.sendCommand('Network.enable').catch(() => detach())
    wc.once('destroyed', () => opts?.onGone?.())
  }

  private async applyWebTokens(
    accessToken: string,
    refreshToken: string,
    deviceId: string,
    webFingerprint?: GuangyaWebFingerprint,
    onCaptured?: () => void,
  ): Promise<void> {
    const fp = webFingerprint ?? createWebFingerprint(deviceId)
    const effectiveDeviceId = fp.deviceId || deviceId
    const tokens: GuangyaTokens = {
      accessToken,
      refreshToken,
      deviceId: effectiveDeviceId,
      deviceSign: fp.deviceSign || decryptSecret(this.config.deviceSignEnc),
      webDeviceId: fp.webDeviceId || this.config.webDeviceId,
      smid: fp.smid || this.config.smid,
      phone: this.config.phone || '',
    }
    const accessTokenEnc = encryptSecret(accessToken)
    const refreshTokenEnc = encryptSecret(refreshToken)
    this.sessionTokens = accessTokenEnc ? null : tokens
    this.sessionSecret = ''
    this.config = {
      ...this.config,
      mode: 'guangya',
      preset: 'guangya',
      baseUrl: '',
      username: '',
      secretEnc: '',
      phone: this.config.phone || '',
      accessTokenEnc,
      refreshTokenEnc,
      deviceId: effectiveDeviceId,
      deviceSignEnc: encryptSecret(tokens.deviceSign || ''),
      webDeviceId: tokens.webDeviceId || '',
      smid: tokens.smid || '',
      autoSync: true,
    }
    // Save FIRST: a capture must never be thrown away because a check request
    // hiccuped, otherwise the user re-logs in forever and the error stays.
    if (accessTokenEnc) saveConfig(this.config)
    this.lastError = undefined
    this.broadcast()
    onCaptured?.()
    // Verify in the background, but keep the sync bookkeeping: refreshing a
    // token does not mean the account or the folder changed. Wiping lastSynced
    // here was what forced every file to be uploaded again after each refresh.
    try {
      const client = new GuangyaCloudClient(tokens)
      await client.probe()
      await client.ensureDir([CLOUD_FOLDER_NAME])
    } catch {
      // Keep the captured tokens; the next sync reports the accurate error.
    }
    void this.syncOnce()
  }

  /**
   * Silently refresh the Guangya token with an off-screen web client. The
   * embedded web session's cookies usually still hold a valid login even when
   * our stored token expired, so a hidden pass over the web app captures a
   * fresh token with no popup — the WPS-style self-healing path. Resolves
   * true only when a token was actually captured.
   */
  private async reauthViaHiddenWeb(): Promise<boolean> {
    let win: BrowserWindow | null = null
    try {
      win = new BrowserWindow({
        show: false,
        width: 900,
        height: 640,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          partition: 'persist:jianjingoffice-guangya-web',
        },
      })
      let settled = false
      let captured = false
      const outcome = new Promise<boolean>((resolve) => {
        win?.on('closed', () => {
          if (!settled) {
            settled = true
            resolve(captured)
          }
        })
        setTimeout(() => {
          if (!settled) {
            settled = true
            if (win && !win.isDestroyed()) win.destroy()
            resolve(false)
          }
        }, HIDDEN_REAUTH_TIMEOUT_MS)
      })
      this.watchWebLogin(win, () => {
        captured = true
      })
      await win.loadURL(GUANGYA_WEB_URL)
      return await outcome
    } catch {
      if (win && !win.isDestroyed()) win.destroy()
      return false
    }
  }

  async disconnect(): Promise<CloudSyncStatus> {
    this.config = {
      ...this.config,
      mode: 'local',
      secretEnc: '',
      baseUrl: '',
      username: '',
      phone: '',
      accessTokenEnc: '',
      refreshTokenEnc: '',
      deviceId: '',
      deviceSignEnc: '',
      webDeviceId: '',
      smid: '',
      lastSyncAt: 0,
      syncedFiles: 0,
      skippedFiles: 0,
      lastLocalNames: [],
      lastSynced: {},
    }
    this.quotaAvailableBytes = undefined
    this.lastError = undefined
    this.sessionSecret = ''
    this.sessionTokens = null
    this.smsSession = null
    saveConfig(this.config)
    this.broadcast()
    return this.status()
  }

  async setAutoSync(on: boolean): Promise<CloudSyncStatus> {
    this.config.autoSync = on
    saveConfig(this.config)
    if (on) this.scheduleSync()
    this.broadcast()
    return this.status()
  }

  async setLocalDir(dir: string): Promise<CloudSyncStatus> {
    if (!dir || !isAbsolutePath(dir)) throw new CloudSyncError('请选择有效的文件夹')
    mkdirDirs(dir)
    writeAppSetting(join(app.getPath('userData'), 'app-settings.json'), DEFAULT_SAVE_DIR_KEY, dir)
    this.config.localDir = dir
    this.config.lastLocalNames = []
    this.config.lastSynced = {}
    saveConfig(this.config)
    this.broadcast()
    return this.status()
  }

  async pickLocalDir(): Promise<string | null> {
    const result = await dialog.showOpenDialog({
      title: '选择简境Office的同步文件夹',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: this.localDir,
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  }

  async openLocalDir(): Promise<void> {
    await shell.openPath(this.ensureLocalDir())
  }

  async syncNow(force = false): Promise<CloudSyncStatus> {
    await this.syncOnce(force)
    return this.status()
  }

  /** Replace a local file without going through the editor's atomic writer
   *  (a sync-driven write must not look like a user save and retrigger sync). */
  private writeSyncedLocal(path: string, data: Buffer): void {
    const temp = join(dirname(path), `.jj-sync-${randomUUID()}.tmp`)
    try {
      writeFileSync(temp, data)
      renameSync(temp, path)
    } catch (err) {
      try {
        unlinkSync(temp)
      } catch {
        /* temp never created */
      }
      throw err
    }
  }

  /** Upload an in-memory merged buffer through the same provider path as a file save. */
  private async uploadData(
    client: CloudRemote,
    name: string,
    data: Buffer,
    replaceExisting: boolean,
  ): Promise<void> {
    const temp = join(tmpdir(), `jj-sync-up-${randomUUID()}.tmp`)
    try {
      writeFileSync(temp, data)
      await client.putFile([CLOUD_FOLDER_NAME, name], temp, replaceExisting)
    } finally {
      try {
        unlinkSync(temp)
      } catch {
        /* temp already removed */
      }
    }
  }

  /** One sync pass: restore deleted files, upload in open order, then reconcile by content */
  async syncOnce(force = false): Promise<void> {
    const client = this.client()
    if (!client || this.syncing) return
    this.syncing = true
    this.syncPending = false
    this.mergeNote = undefined
    this.broadcast()
    try {
      if (force) {
        // Manual full sync: drop the bookkeeping so every file is compared again.
        this.config.lastSynced = {}
        this.config.lastLocalNames = []
      }
      this.ensureLocalDir()
      await client.ensureDir([CLOUD_FOLDER_NAME])
      const probe = await client.probe().catch(() => undefined)
      if (probe?.quotaAvailableBytes !== undefined) {
        this.quotaAvailableBytes = probe.quotaAvailableBytes
      }
      const remoteItems = await client.list([CLOUD_FOLDER_NAME])
      const remoteFiles = new Map(
        remoteItems.filter((item) => !item.isDir).map((item) => [item.name, item]),
      )
      let localFiles = scanLocalFiles(this.localDir)
      let localNames = new Set(localFiles.map((f) => f.name))
      for (const extra of scanTrackedFiles(this.config.trackedPaths)) {
        if (!localNames.has(extra.name)) {
          localFiles.push(extra)
          localNames.add(extra.name)
        }
      }
      let localMap = new Map(localFiles.map((f) => [f.name, f]))
      const replaceExisting = this.config.mode === 'guangya'
      let count = 0

      // 0) Files deleted inside the app are deleted from the cloud too (the cloud
      //    provider's own trash keeps them recoverable). Skip names that reappeared
      //    locally: the user recreated the file, so the cloud copy must survive.
      for (const name of this.pendingDeleteNames) {
        if (localMap.has(name) || !remoteFiles.has(name)) continue
        await client.delete([CLOUD_FOLDER_NAME, name])
        delete this.config.lastSynced[name]
        count++
      }
      this.pendingDeleteNames = []

      const previouslySynced = new Set([
        ...this.config.lastLocalNames,
        ...Object.keys(this.config.lastSynced),
      ])

      // 0.5) A previously synced file that is gone locally was deleted or renamed
      //    outside the app. The cloud copy is KEPT so the dimmed record in the
      //    home list can restore it on click (the file may just have moved);
      //    an Explorer rename is detected by size+mtime and retires the old
      //    cloud name so no duplicate appears.
      for (const [name] of remoteFiles) {
        if (localMap.has(name) || !previouslySynced.has(name)) continue
        const prev = this.config.lastSynced[name]
        const renamedTo = prev
          ? [...localMap.values()].find(
              (f) =>
                !previouslySynced.has(f.name) &&
                f.sizeBytes === prev.sizeBytes &&
                Math.abs(f.mtimeMs - prev.localMtimeMs) <= MTIME_TOLERANCE_MS,
            )
          : undefined
        if (!renamedTo) continue
        await client.delete([CLOUD_FOLDER_NAME, name])
        delete this.config.lastSynced[name]
        count++
      }
      // Files that vanished from both sides are history: drop their bookkeeping.
      for (const name of previouslySynced) {
        if (!localMap.has(name) && !remoteFiles.has(name)) delete this.config.lastSynced[name]
      }

      // 0.6) Cloud-side deletions propagate: a previously synced file missing
      //    from the cloud was deleted in the provider's own app, so the local
      //    copy goes too (inside the sync folder) or the file stops being
      //    tracked (outside, where the user's original stays untouched). A
      //    locally modified file wins instead: step 2 re-uploads it.
      const cloudDeleted = new Set<string>()
      for (const [name, local] of [...localMap]) {
        if (remoteFiles.has(name) || !previouslySynced.has(name)) continue
        const prev = this.config.lastSynced[name]
        let changedLocally = false
        if (prev) {
          if (local.sizeBytes !== prev.sizeBytes) changedLocally = true
          else if (prev.sha256) {
            try {
              changedLocally = sha256File(local.path) !== prev.sha256
            } catch {
              changedLocally = true
            }
          } else {
            changedLocally = Math.abs(local.mtimeMs - prev.localMtimeMs) > MTIME_TOLERANCE_MS
          }
        }
        if (changedLocally) continue
        const inside =
          local.path.startsWith(this.localDir + '\\') || local.path.startsWith(this.localDir + '/')
        if (inside) {
          try {
            unlinkSync(local.path)
          } catch {
            continue
          }
        } else {
          this.config.trackedPaths = this.config.trackedPaths.filter((p) => p !== local.path)
        }
        delete this.config.lastSynced[name]
        this.openOrder = this.openOrder.filter((n) => n !== name)
        cloudDeleted.add(name)
        count++
      }
      // the removed copies must not flow into the pull/upload steps below
      if (cloudDeleted.size) {
        localFiles = localFiles.filter((f) => !cloudDeleted.has(f.name))
        localNames = new Set(localFiles.map((f) => f.name))
        localMap = new Map(localFiles.map((f) => [f.name, f]))
      }

      // 1) Pull cloud files this machine has never seen (saved on another device),
      //    so the local folder becomes a mirror of the cloud folder.
      /** Files written on either side this pass; their content hash must be recomputed. */
      const touched = new Set<string>()
      const pullCandidates = new Set(
        [...remoteFiles.keys()].filter(
          (name) => !localMap.has(name) && !previouslySynced.has(name),
        ),
      )
      for (const name of pullCandidates) {
        await client.getFile([CLOUD_FOLDER_NAME, name], join(this.localDir, name))
        touched.add(name)
        count++
      }

      // 2) Upload in open order first, then remaining files newest first
      const ordered = [...localFiles.values()].sort((a, b) => {
        const ai = this.openOrder.indexOf(a.name)
        const bi = this.openOrder.indexOf(b.name)
        if (ai !== -1 || bi !== -1) {
          if (ai === -1) return 1
          if (bi === -1) return -1
          return ai - bi
        }
        return b.mtimeMs - a.mtimeMs
      })

      const nextSynced: typeof this.config.lastSynced = {}
      /** Uploads whose cloud landing must be verified after the loop. */
      const uploads = new Map<string, PendingUpload>()
      let skipped = 0
      let mergeMessage: string | undefined
      const listRemote = async () =>
        new Map(
          (await client.list([CLOUD_FOLDER_NAME]))
            .filter((item) => !item.isDir)
            .map((item) => [item.name, item]),
        )

      for (const local of ordered) {
        const remote = remoteFiles.get(local.name)
        const prev = this.config.lastSynced[local.name]
        if (!remote) {
          await client.putFile([CLOUD_FOLDER_NAME, local.name], local.path, replaceExisting)
          uploads.set(local.name, {
            path: local.path,
            expectedSize: local.sizeBytes,
            prevId: undefined,
          })
          touched.add(local.name)
          count++
          continue
        }
        const verdict = detectChanges(prev, local, remote)
        if (!verdict.localChanged && !verdict.remoteChanged) {
          skipped++
          continue
        }
        if (verdict.localChanged && !verdict.remoteChanged) {
          await client.putFile([CLOUD_FOLDER_NAME, local.name], local.path, replaceExisting)
          uploads.set(local.name, {
            path: local.path,
            expectedSize: local.sizeBytes,
            prevId: prev?.remoteId ?? remote.id,
            prevMtimeMs: remote.mtimeMs,
          })
        } else if (verdict.remoteChanged && !verdict.localChanged) {
          await client.getFile([CLOUD_FOLDER_NAME, local.name], local.path)
        } else {
          // Both sides changed: fuse their content from the last synced ancestor.
          const remoteTemp = join(tmpdir(), `jj-sync-down-${randomUUID()}.tmp`)
          try {
            await client.getFile([CLOUD_FOLDER_NAME, local.name], remoteTemp)
            const remoteBytes = readFileSync(remoteTemp)
            const localBytes = readFileSync(local.path)
            const base = this.baseStore.get(prev?.sha256)
            const merged = base
              ? await mergeDocument(base, localBytes, remoteBytes, local.name)
              : ({
                  status: 'conflict-copy',
                  data: localBytes,
                  hasConflicts: true,
                  note: '两端同时修改且缺少共同基线，已保留云端版本副本',
                } as const)
            if (merged.status === 'conflict-copy') {
              // Preserve the remote edit under a fresh name instead of overwriting it.
              const ext = extname(local.name)
              const stamp = new Date().toTimeString().slice(0, 5).replace(':', '')
              const copyName = `${basename(local.name, ext)} (云端版本 ${stamp})${ext}`
              await this.uploadData(client, copyName, remoteBytes, replaceExisting)
              uploads.set(copyName, {
                data: remoteBytes,
                expectedSize: remoteBytes.length,
              })
              mergeMessage = merged.note
              count++
            } else {
              this.writeSyncedLocal(local.path, merged.data)
              await this.uploadData(client, local.name, merged.data, replaceExisting)
              uploads.set(local.name, {
                path: local.path,
                expectedSize: merged.data.length,
                prevId: prev?.remoteId ?? remote.id,
                prevMtimeMs: remote.mtimeMs,
              })
              mergeMessage = merged.note ?? '两端修改已自动融合'
            }
          } finally {
            try {
              unlinkSync(remoteTemp)
            } catch {
              /* temp already removed */
            }
          }
        }
        touched.add(local.name)
        count++
      }

      // Refresh remote timestamps so server clock skew does not cause repeated overwrites.
      // Re-stat the local files: a pull above replaced them, and the pre-sync snapshot
      // would make the next pass think they had been edited locally.
      let refreshed = await listRemote()
      // Verify every upload actually landed with the new content and a new provider
      // version. Guangya's instant-upload path can otherwise leave the old file
      // record (and its old update time) in place while the app reports success.
      const retryUploads: typeof uploads = new Map()
      for (const [name, item] of uploads) {
        if (!uploadLanded(item, refreshed.get(name))) retryUploads.set(name, item)
      }
      if (retryUploads.size) {
        for (const [name, item] of retryUploads) {
          if (item.path) {
            await client.putFile([CLOUD_FOLDER_NAME, name], item.path, replaceExisting)
          } else if (item.data) {
            await this.uploadData(client, name, item.data, replaceExisting)
          }
        }
        refreshed = await listRemote()
        for (const [name, item] of retryUploads) {
          if (!uploadLanded(item, refreshed.get(name))) {
            throw new CloudSyncError(
              `云端「${name}」未能确认更新（大小或更新时间未刷新），请点「全量同步」重试`,
            )
          }
        }
      }

      for (const [name, local] of localMap) {
        const remote = refreshed.get(name)
        if (!remote) continue
        let sizeBytes: number
        let localMtimeMs: number
        try {
          const st = statSync(local.path)
          sizeBytes = st.size
          localMtimeMs = st.mtimeMs
        } catch {
          continue
        }
        // Keep the known hash only for files nobody wrote this pass; an upload or
        // download changed the content, so it has to be hashed again.
        let sha256 = touched.has(name)
          ? undefined
          : (this.config.lastSynced[name]?.sha256 ?? undefined)
        if (!sha256) {
          try {
            sha256 = sha256File(local.path)
          } catch {
            sha256 = undefined
          }
        }
        nextSynced[name] = {
          localMtimeMs,
          remoteMtimeMs: remote.mtimeMs,
          sizeBytes,
          ...(sha256 ? { sha256 } : {}),
          ...(remote.id ? { remoteId: remote.id } : {}),
        }
      }
      this.config.lastSynced = nextSynced
      this.config.lastLocalNames = localFiles.map((f) => f.name)
      this.config.lastSyncAt = Date.now()
      this.config.syncedFiles = count
      this.config.skippedFiles = skipped
      this.mergeNote = mergeMessage
      this.lastError = undefined
      this.autoReauthAt = 0
      saveConfig(this.config)
      // Record the exact synced bytes as the ancestor for future three-way merges.
      for (const [name, entry] of Object.entries(nextSynced)) {
        if (!entry.sha256 || entry.sha256.length !== 64) continue
        const local = localMap.get(name)
        if (!local || local.sizeBytes > 50 * 1024 * 1024) continue
        try {
          const bytes = readFileSync(local.path)
          if (createHash('sha256').update(bytes).digest('hex') === entry.sha256) {
            this.baseStore.put(bytes)
          }
        } catch {
          /* best effort: merge falls back to keeping both copies without a base */
        }
      }
    } catch (err) {
      const message = err instanceof CloudSyncError ? err.message : '同步失败，请稍后重试'
      console.warn('[cloud-sync]', message, err)
      // Auth-shaped failures (expired token, dead signed URL, dead credentials)
      // get one WPS-style self-healing attempt: refresh the token with a hidden
      // web client and run one more pass. No popup, no error label unless the
      // silent recovery also fails — then the user sees exactly what broke.
      const looksAuth =
        message.includes('登录已过期') ||
        message.includes('无效token') ||
        message.includes('刷新光鸭登录状态失败') ||
        message.includes('凭证')
      if (this.config.mode === 'guangya' && looksAuth && Date.now() - this.autoReauthAt > 180_000) {
        this.autoReauthAt = Date.now()
        const recovered = await this.reauthViaHiddenWeb()
        if (recovered) {
          this.syncing = false
          return this.syncOnce()
        }
      }
      // Never overwrite the real failure with a generic "login expired": that
      // made quota/business/network errors look like an auth loop no amount of
      // re-logging in could fix.
      this.lastError = message
    } finally {
      this.syncing = false
      this.broadcast()
      // A save that landed during this pass must not wait for the next timer tick.
      if (this.syncPending && this.config.autoSync && this.config.mode !== 'local') {
        this.scheduleSync()
      }
    }
  }
}

function normalizeUrlOrThrow(raw: string): string {
  const value = (raw ?? '').trim()
  if (!value) throw new CloudSyncError('请先粘贴云盘地址')
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error()
    return url.toString()
  } catch {
    throw new CloudSyncError('云盘地址格式不对，请重新复制')
  }
}

function isAbsolutePath(p: string): boolean {
  return p.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\')
}

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  if (digits.length >= 11) return `${digits.slice(0, 3)}****${digits.slice(-4)}`
  return phone
}

let service: CloudSyncService | null = null

/** opens the drive web app as a tab in the main window; set from index.ts so
 *  this module does not import the tab manager directly */
let cloudTabOpener: ((url: string) => void) | null = null

export function setCloudTabOpener(opener: ((url: string) => void) | null): void {
  cloudTabOpener = opener
  if (service) service.tabOpener = opener
}

/** Retargets the recents entry when a restored file lands on a new path; set
 *  from index.ts so this module does not import the recents store directly. */
let replaceRecentsHook: ((oldPath: string, newPath: string) => void) | null = null

export function setCloudSyncRecentsHook(
  hook: ((oldPath: string, newPath: string) => void) | null,
): void {
  replaceRecentsHook = hook
}

/** Install cloud sync IPC handlers and the timer at main-process startup */
export function installCloudSync(): CloudSyncService {
  if (service) return service
  service = new CloudSyncService()
  // Any editor's successful save lands through the shared atomic writer: wire
  // it once so saving (manual or autosave) triggers an upload right away.
  onDocumentWrite((path) => service?.notifyDocumentSaved(path))
  ipcMain.handle(CLOUD_SYNC_CHANNELS.getStatus, () => service?.status())
  ipcMain.handle(CLOUD_SYNC_CHANNELS.connect, (_event, input: unknown) =>
    service?.connect(input as CloudSyncConnectInput),
  )
  ipcMain.handle(CLOUD_SYNC_CHANNELS.sendSmsCode, (_event, phone: unknown) =>
    service?.sendSmsCode(typeof phone === 'string' ? phone : ''),
  )
  ipcMain.handle(CLOUD_SYNC_CHANNELS.verifySmsCode, (_event, phone: unknown, code: unknown) =>
    service?.verifySmsCode(
      typeof phone === 'string' ? phone : '',
      typeof code === 'string' ? code : '',
    ),
  )
  ipcMain.handle(CLOUD_SYNC_CHANNELS.openWebPage, () => service?.openWebPage())
  ipcMain.handle(CLOUD_SYNC_CHANNELS.disconnect, () => service?.disconnect())
  ipcMain.handle(CLOUD_SYNC_CHANNELS.setAutoSync, (_event, on: unknown) =>
    service?.setAutoSync(on === true),
  )
  ipcMain.handle(CLOUD_SYNC_CHANNELS.setLocalDir, (_event, dir: unknown) =>
    service?.setLocalDir(typeof dir === 'string' ? dir : ''),
  )
  ipcMain.handle(CLOUD_SYNC_CHANNELS.pickLocalDir, () => service?.pickLocalDir())
  ipcMain.handle(CLOUD_SYNC_CHANNELS.openLocalDir, () => service?.openLocalDir())
  ipcMain.handle(CLOUD_SYNC_CHANNELS.syncNow, (_event, force?: unknown) =>
    service?.syncNow(force === true),
  )
  ipcMain.handle(CLOUD_SYNC_CHANNELS.restoreMissing, (_event, path: unknown) =>
    service?.restoreMissing(typeof path === 'string' ? path : '').then((restoredPath) => ({
      restoredPath,
    })),
  )
  service.start()
  if (cloudTabOpener) service.tabOpener = cloudTabOpener
  return service
}

export function cloudSyncService(): CloudSyncService | null {
  return service
}
