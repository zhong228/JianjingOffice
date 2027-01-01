/**
 * JianjingOffice cloud sync (beginner-friendly)
 *
 * Defaults to a local sync folder with zero account setup: documents land in one predictable directory.
 * For cross-device use, the Settings page guides the user through binding one WebDAV provider (Guangya / Jianguoyun / custom) in three steps,
 * with only one provider bound at a time. The app creates the JianjingOffice folder automatically and handles upload, compare and restore.
 */

export type CloudPresetId = 'guangya' | 'jianguoyun' | 'custom' | 'localFolder'

export type CloudConnectPreset = Exclude<CloudPresetId, 'localFolder'>

export interface CloudSyncStatus {
  /** local = built-in sync folder; webdav = WebDAV provider; guangya = Guangya cloud API; off = disabled */
  mode: 'local' | 'webdav' | 'guangya' | 'off'
  preset: CloudPresetId
  /** Display name shown in the UI, e.g. Guangya Cloud or Sync Folder */
  label: string
  /** Account or folder label (never the secret) */
  account: string
  /** Local sync directory */
  localDir: string
  /** Remote directory name */
  remoteDir: string
  connected: boolean
  syncing: boolean
  /** Last successful sync timestamp in ms (0 when never synced) */
  lastSyncAt: number
  /** Number of files updated (uploaded, downloaded or deleted) in the last sync */
  syncedFiles: number
  /** Files left untouched by the last sync because neither side had changed */
  skippedFiles: number
  /** Available remote space (only when the provider reports quota) */
  quotaAvailableBytes?: number
  /** Human-readable status or error message */
  error?: string
  /** Last automatic content merge notice, when both sides edited the same file */
  mergeNote?: string
  /** Automatic sync toggle */
  autoSync: boolean
}

export interface CloudSyncConnectInput {
  preset: CloudConnectPreset
  baseUrl: string
  username: string
  secret: string
  autoSync?: boolean
}

export interface CloudSyncEvent {
  phase: 'syncing' | 'synced' | 'error'
  status: CloudSyncStatus
}

export interface CloudSyncPresetMeta {
  id: CloudPresetId
  label: string
  shortDesc: string
  /** Pre-fillable WebDAV endpoint; Guangya requires copying it from its desktop client */
  urlTemplate: string
  /** Official help URL */
  helpUrl: string
  /** Three-step beginner guide (Chinese UI copy) */
  steps: readonly string[]
}

export const CLOUD_FOLDER_NAME = '简境Office'

export const CLOUD_SYNC_PRESETS: readonly CloudSyncPresetMeta[] = [
  {
    id: 'guangya',
    label: '光鸭云盘',
    shortDesc: '免费 2TB，国内直连，推荐',
    urlTemplate: '',
    helpUrl: 'https://www.guangyapan.com/',
    steps: [
      '输入手机号，点「获取验证码」，用短信验证码直接登录光鸭（不用安装光鸭客户端）',
      '登录成功后会自动创建「简境Office」文件夹，并把本机文档同步上去',
      '换电脑时用同一个手机号登录，文档会自动回来，删掉的文件也能从云端找回',
    ],
  },
  {
    id: 'jianguoyun',
    label: '坚果云',
    shortDesc: '稳定可靠，适合办公文档',
    urlTemplate: 'https://dav.jianguoyun.com/dav/',
    helpUrl: 'https://www.jianguoyun.com/',
    steps: [
      '登录坚果云网页版，点右上角「账户信息」→「安全选项」',
      '在「第三方应用管理」里添加一个应用，生成「应用密码」（不是登录密码）',
      '填入坚果云账号和刚生成的应用密码，点「立即连接」即可',
    ],
  },
  {
    id: 'custom',
    label: '其他云盘',
    shortDesc: '支持所有标准 WebDAV 服务',
    urlTemplate: '',
    helpUrl: '',
    steps: [
      '在你使用的云盘官网或客户端里找到「WebDAV」设置',
      '复制 WebDAV 服务器地址、账号和访问密钥',
      '粘贴到下面，点「立即连接」',
    ],
  },
]

export const CLOUD_SYNC_CHANNELS = {
  getStatus: 'cloud-sync:get-status',
  connect: 'cloud-sync:connect',
  sendSmsCode: 'cloud-sync:send-sms-code',
  verifySmsCode: 'cloud-sync:verify-sms-code',
  openWebPage: 'cloud-sync:open-web-page',
  disconnect: 'cloud-sync:disconnect',
  setAutoSync: 'cloud-sync:set-auto-sync',
  setLocalDir: 'cloud-sync:set-local-dir',
  pickLocalDir: 'cloud-sync:pick-local-dir',
  openLocalDir: 'cloud-sync:open-local-dir',
  syncNow: 'cloud-sync:sync-now',
  restoreMissing: 'cloud-sync:restore-missing',
  changed: 'cloud-sync:changed',
} as const

export interface CloudSyncApi {
  getStatus(): Promise<CloudSyncStatus>
  connect(input: CloudSyncConnectInput): Promise<CloudSyncStatus>
  sendSmsCode(phone: string): Promise<void>
  verifySmsCode(phone: string, code: string): Promise<CloudSyncStatus>
  openWebPage(): Promise<void>
  disconnect(): Promise<CloudSyncStatus>
  setAutoSync(on: boolean): Promise<CloudSyncStatus>
  setLocalDir(dir: string): Promise<CloudSyncStatus>
  pickLocalDir(): Promise<string | null>
  openLocalDir(): Promise<void>
  /** Incremental sync; pass true to forget the bookkeeping and compare every file again */
  syncNow(force?: boolean): Promise<CloudSyncStatus>
  /** Download a record's cloud copy back onto the disk; null when the cloud
   *  has no such file (the caller then offers the remove-from-list dialog). */
  restoreMissing(path: string): Promise<{ restoredPath: string | null }>
  onChanged(handler: (status: CloudSyncStatus) => void): () => void
}
