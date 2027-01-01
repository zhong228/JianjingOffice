import { useCallback, useEffect, useState } from 'react'
import {
  CLOUD_SYNC_PRESETS,
  type CloudConnectPreset,
  type CloudSyncStatus,
} from '../../shared/cloud-sync-api'
import './cloud-sync.css'

/**
 * Cloud sync settings pane (beginner-friendly)
 * Leads with a zero-install phone login for Guangya Cloud; WebDAV stays as a secondary option.
 */

const FALLBACK_STATUS: CloudSyncStatus = {
  mode: 'local',
  preset: 'localFolder',
  label: '同步文件夹',
  account: '简境Office',
  localDir: '',
  remoteDir: '',
  connected: true,
  syncing: false,
  lastSyncAt: 0,
  syncedFiles: 0,
  skippedFiles: 0,
  autoSync: true,
}

function formatTime(ts: number): string {
  if (!ts) return ''
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 4) return `${(bytes / 1024 ** 4).toFixed(1)} TB`
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(0)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

function CloudIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M7.2 18.5h9.6a4.2 4.2 0 0 0 .6-8.36A6 6 0 0 0 5.7 9.3a4.6 4.6 0 0 0 1.5 9.2Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M12 12.2v4.4m0 0-1.7-1.7m1.7 1.7 1.7-1.7"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export function CloudSyncPane() {
  const api = typeof window !== 'undefined' ? window.aiOfficeCloudSync : undefined
  const [status, setStatus] = useState<CloudSyncStatus>(FALLBACK_STATUS)
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [smsSent, setSmsSent] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [showOther, setShowOther] = useState(false)
  const [preset, setPreset] = useState<CloudConnectPreset>('jianguoyun')
  const [showConnect, setShowConnect] = useState(false)
  const [baseUrl, setBaseUrl] = useState('')
  const [username, setUsername] = useState('')
  const [secret, setSecret] = useState('')
  const [showSecret, setShowSecret] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!api) return
    try {
      setStatus(await api.getStatus())
    } catch {
      // Keep the previous status on transient failures
    }
  }, [api])

  useEffect(() => {
    void refresh()
    return api?.onChanged((next) => setStatus(next))
  }, [api, refresh])

  useEffect(() => {
    if (countdown <= 0) return
    const timer = setTimeout(() => setCountdown((n) => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [countdown])

  const sendCode = async () => {
    if (!api || busy || countdown > 0) return
    const clean = phone.replace(/\s+/g, '')
    if (!/^\+?\d{6,16}$/.test(clean)) {
      setError('请输入正确的手机号')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await api.sendSmsCode(clean)
      setPhone(clean)
      setSmsSent(true)
      setCountdown(60)
      setNotice('验证码已发送，请查收短信后填入下方')
    } catch (err) {
      setError(err instanceof Error ? err.message : '验证码发送失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const loginBySms = async () => {
    if (!api || busy) return
    if (!code.trim()) {
      setError('请输入短信验证码')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      setStatus(await api.verifySmsCode(phone, code.trim()))
      setCode('')
      setSmsSent(false)
      setNotice('登录成功，已自动创建「简境Office」文件夹，以后会自动同步')
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请检查验证码后重试')
    } finally {
      setBusy(false)
    }
  }

  const openWeb = async () => {
    if (!api || busy) return
    setBusy(true)
    setError(null)
    try {
      await api.openWebPage()
    } catch (err) {
      setError(err instanceof Error ? err.message : '打开网页版失败')
    } finally {
      setBusy(false)
    }
  }

  const selectPreset = (id: CloudConnectPreset) => {
    const meta = CLOUD_SYNC_PRESETS.find((p) => p.id === id)
    setPreset(id)
    setBaseUrl(meta?.urlTemplate ?? '')
    setShowConnect(true)
    setError(null)
    setNotice(null)
  }

  const connect = async () => {
    if (!api || busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const next = await api.connect({ preset, baseUrl, username, secret })
      setStatus(next)
      setShowConnect(false)
      setSecret('')
      setNotice('连接成功，已自动创建「简境Office」文件夹，以后会自动同步')
    } catch (err) {
      setError(err instanceof Error ? err.message : '连接失败，请检查后重试')
    } finally {
      setBusy(false)
    }
  }

  const disconnect = async () => {
    if (!api || busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      setStatus(await api.disconnect())
      setNotice('已断开云盘，文档仍保存在本机同步文件夹')
    } catch (err) {
      setError(err instanceof Error ? err.message : '断开失败')
    } finally {
      setBusy(false)
    }
  }

  const syncNow = async (force = false) => {
    if (!api || busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const next = await api.syncNow(force)
      setStatus(next)
      if (next.error) setError(next.error)
      else {
        const changed =
          next.syncedFiles > 0 ? `本次更新 ${next.syncedFiles} 个文件` : '所有文件均为最新'
        const skipped = next.skippedFiles > 0 ? `，跳过 ${next.skippedFiles} 个未变更文件` : ''
        setNotice(`同步完成，${changed}${skipped}`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '同步失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const changeLocalDir = async () => {
    if (!api || busy) return
    const dir = await api.pickLocalDir()
    if (!dir) return
    setBusy(true)
    try {
      setStatus(await api.setLocalDir(dir))
      setNotice('同步文件夹已更换')
    } catch (err) {
      setError(err instanceof Error ? err.message : '更换失败')
    } finally {
      setBusy(false)
    }
  }

  const toggleAutoSync = async () => {
    if (!api) return
    try {
      setStatus(await api.setAutoSync(!status.autoSync))
    } catch {
      setError('设置未保存，请重试')
    }
  }

  const activeMeta = CLOUD_SYNC_PRESETS.find((p) => p.id === preset) ?? CLOUD_SYNC_PRESETS[1]
  const isCloud = status.mode === 'webdav' || status.mode === 'guangya'
  const summary = isCloud
    ? status.syncing
      ? '正在自动同步…'
      : status.error
        ? status.error
        : status.lastSyncAt
          ? `已同步 · 上次 ${formatTime(status.lastSyncAt)}`
          : '已连接，准备同步…'
    : '文档保存在本机，换台电脑时连接云盘即可自动同步'

  return (
    <div className="cs-pane">
      <div className="set-pane-head">
        <h3 className="set-pane-title">云同步</h3>
        <div className="set-pane-actions">
          {isCloud && (
            <>
              <button
                className="set-btn"
                disabled={busy || status.syncing}
                onClick={() => void syncNow()}
              >
                {status.syncing ? '同步中…' : '立即同步'}
              </button>
              <button
                className="set-btn"
                disabled={busy || status.syncing}
                title="重新比对本地与云端的全部文件，一般不需要"
                onClick={() => void syncNow(true)}
              >
                全量同步
              </button>
            </>
          )}
        </div>
      </div>

      {/* Status card: shows connection state at a glance */}
      <div className={`cs-hero${isCloud ? ' connected' : ''}`}>
        <div className="cs-hero-icon">
          <CloudIcon />
        </div>
        <div className="cs-hero-text">
          <div className="cs-hero-title">
            {isCloud ? `已连接 ${status.label}` : '同步文件夹已就绪'}
            <span className={`cs-dot${isCloud ? ' on' : ''}`} />
          </div>
          <div className="cs-hero-sub">{summary}</div>
        </div>
      </div>

      {notice && <div className="cs-notice ok">{notice}</div>}
      {status.mergeNote && !error && !status.error && (
        <div className="cs-notice ok" role="status">
          {status.mergeNote}
        </div>
      )}
      {error && <div className="cs-notice err">{error}</div>}
      {status.error && !error && (
        <div className="cs-notice err">
          <span>{status.error}</span>
          {status.mode === 'guangya' && (
            <button className="set-btn cs-reconnect" disabled={busy} onClick={() => void openWeb()}>
              重新连接光鸭
            </button>
          )}
        </div>
      )}

      {/* Connected provider: status and common actions */}
      {isCloud ? (
        <div className="cs-card">
          <div className="cs-card-head">
            <div>
              <div className="cs-card-title">我的云盘</div>
              <div className="cs-card-desc">
                每次打开文档、保存后都会自动同步；在应用内删除的文件，云盘里也会跟着删除；在电脑上删掉的文件，云端保留副本，点「最近」里的灰色记录即可找回；在光鸭网页版删除的文件，本地也会跟着删除
              </div>
            </div>
            <span className="cs-tag">仅绑定一个</span>
          </div>
          <div className="cs-kv">
            <span>云端文件夹</span>
            <strong>简境Office</strong>
          </div>
          <div className="cs-kv">
            <span>账号</span>
            <strong>{status.account || '已登录'}</strong>
          </div>
          {status.quotaAvailableBytes !== undefined && (
            <div className="cs-kv">
              <span>剩余空间</span>
              <strong>{formatSize(status.quotaAvailableBytes)}</strong>
            </div>
          )}
          <div className="cs-kv">
            <span>本机文件夹</span>
            <strong className="cs-path">{status.localDir}</strong>
          </div>
          <div className="cs-row">
            <button className="set-btn" onClick={() => void api?.openLocalDir()}>
              打开本机文件夹
            </button>
            {status.mode === 'guangya' && (
              <button className="set-btn" disabled={busy} onClick={() => void openWeb()}>
                打开光鸭网页版
              </button>
            )}
            <button className="set-btn" disabled={busy} onClick={() => setShowOther(true)}>
              更换云盘
            </button>
            <button className="set-btn danger" disabled={busy} onClick={() => void disconnect()}>
              断开连接
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="cs-quick">
            <div className="cs-quick-head">
              <div className="cs-quick-title">手机号一键连光鸭云盘</div>
              <span className="cs-badge">免装客户端 · 免费 2TB</span>
            </div>
            <div className="cs-intro-desc">
              不用下载光鸭客户端，也不用填任何密钥。输入手机号收个验证码，简境Office
              就会自动建好「简境Office」文件夹并同步文档；若短信验证被拦截，也可点下方「网页版登录一次」，登录后会自动连上同步。
            </div>
            <div className="cs-form">
              <label className="cs-label">
                <span>手机号</span>
                <input
                  className="set-input cs-full"
                  inputMode="tel"
                  value={phone}
                  placeholder="请输入手机号，例如 13800138000"
                  onChange={(e) => {
                    setPhone(e.target.value)
                    setError(null)
                  }}
                />
              </label>
              <label className="cs-label">
                <span>短信验证码</span>
                <div className="cs-secret">
                  <input
                    className="set-input cs-full"
                    inputMode="numeric"
                    value={code}
                    placeholder={smsSent ? '请输入收到的短信验证码' : '先点右侧「获取验证码」'}
                    disabled={!smsSent}
                    onChange={(e) => setCode(e.target.value)}
                  />
                  <button
                    type="button"
                    className="set-btn"
                    disabled={busy || countdown > 0 || !phone.trim()}
                    onClick={() => void sendCode()}
                  >
                    {countdown > 0 ? `${countdown} 秒后重发` : '获取验证码'}
                  </button>
                </div>
              </label>
              <div className="cs-form-actions">
                <button
                  className="set-btn primary cs-connect-btn"
                  disabled={busy || !smsSent || !code.trim()}
                  onClick={() => void loginBySms()}
                >
                  {busy ? '正在登录…' : '登录并自动同步'}
                </button>
                <button
                  type="button"
                  className="set-btn"
                  disabled={busy}
                  onClick={() => void openWeb()}
                >
                  网页版登录一次
                </button>
              </div>
              <div className="cs-hint">
                登录信息只加密保存在本机；在网页版登录成功后会自动连上同步，不用再填验证码
              </div>
            </div>
          </div>

          <div className="cs-card cs-other-toggle">
            <button className="cs-toggle-btn" onClick={() => setShowOther((v) => !v)}>
              <span>用其他云盘？坚果云 / 其他 WebDAV</span>
              <span>{showOther ? '收起' : '展开'}</span>
            </button>
          </div>

          {showOther && (
            <div className="cs-card cs-guide">
              <div className="cs-card-head">
                <div className="cs-card-title">其他连接方式（三步完成）</div>
              </div>
              <div className="cs-presets">
                {CLOUD_SYNC_PRESETS.filter((p) => p.id === 'jianguoyun' || p.id === 'custom').map(
                  (item) => (
                    <button
                      key={item.id}
                      className={`cs-preset${showConnect && preset === item.id ? ' active' : ''}`}
                      onClick={() => selectPreset(item.id as CloudConnectPreset)}
                    >
                      <div className="cs-preset-top">
                        <span className="cs-preset-name">{item.label}</span>
                      </div>
                      <div className="cs-preset-desc">{item.shortDesc}</div>
                    </button>
                  ),
                )}
              </div>
              {showConnect && (
                <>
                  <ol className="cs-steps">
                    {activeMeta.steps.map((step, i) => (
                      <li key={i}>
                        <span className="cs-step-num">{i + 1}</span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                  <div className="cs-form">
                    <label className="cs-label">
                      <span>云盘地址</span>
                      <input
                        className="set-input cs-full"
                        value={baseUrl}
                        placeholder="粘贴云盘提供的服务器地址"
                        onChange={(e) => setBaseUrl(e.target.value)}
                      />
                    </label>
                    <label className="cs-label">
                      <span>账号</span>
                      <input
                        className="set-input cs-full"
                        value={username}
                        placeholder="云盘手机号或账号"
                        onChange={(e) => setUsername(e.target.value)}
                      />
                    </label>
                    <label className="cs-label">
                      <span>专属密钥</span>
                      <div className="cs-secret">
                        <input
                          className="set-input cs-full"
                          type={showSecret ? 'text' : 'password'}
                          value={secret}
                          placeholder="从云盘设置里复制的密钥（不是登录密码）"
                          onChange={(e) => setSecret(e.target.value)}
                        />
                        <button
                          type="button"
                          className="set-btn"
                          onClick={() => setShowSecret((v) => !v)}
                        >
                          {showSecret ? '隐藏' : '显示'}
                        </button>
                      </div>
                    </label>
                    <div className="cs-form-actions">
                      <button
                        className="set-btn primary cs-connect-btn"
                        disabled={busy || !baseUrl.trim() || !username.trim() || !secret.trim()}
                        onClick={() => void connect()}
                      >
                        {busy ? '正在连接…' : '立即连接'}
                      </button>
                      <span className="cs-hint">密钥只保存在你这台电脑上</span>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="cs-card">
            <div className="cs-kv">
              <span>本机文档放在</span>
              <strong className="cs-path">{status.localDir}</strong>
            </div>
            <div className="cs-row">
              <button className="set-btn" onClick={() => void api?.openLocalDir()}>
                打开文件夹
              </button>
              <button className="set-btn" disabled={busy} onClick={() => void changeLocalDir()}>
                更换位置
              </button>
            </div>
          </div>
        </>
      )}

      <div className="cs-field-row">
        <div>
          <div className="cs-field-title">自动同步</div>
          <div className="cs-field-desc">保存文档后自动上传，两端同时修改时自动融合内容</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={status.autoSync}
          className="set-switch"
          onClick={() => void toggleAutoSync()}
        />
      </div>
    </div>
  )
}
