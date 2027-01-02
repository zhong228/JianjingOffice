import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import logoLockup from './assets/jianjingoffice-logo.svg'
import { useModalFocus } from './use-modal-focus'
import { useI18n } from './locale'

/**
 * Help › About, drawn in the app's own dialog instead of the platform message
 * box: the native box spelled the product name in English and turned its extra
 * buttons into TaskDialog command links. Escape, an overlay click and the Close
 * button all dismiss it; the copy action puts name + version on the clipboard
 * for bug reports.
 */
export function AboutDialog({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n()
  const cardRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const [version, setVersion] = useState('')
  const [copied, setCopied] = useState(false)
  useModalFocus(cardRef, closeRef, onClose)

  const brand = lang === 'zh' || lang === 'zh-TW' ? '简境Office' : 'JianjingOffice'

  useEffect(() => {
    let alive = true
    void window.aiOffice
      .getAppVersion()
      .then((v) => {
        if (alive && v) setVersion(v)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copyInfo = () => {
    void navigator.clipboard
      ?.writeText(`${brand} ${version}`.trim())
      .then(() => setCopied(true))
      .catch(() => {})
  }

  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <div
        ref={cardRef}
        className="home-modal about-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('setSecAbout')}
        onClick={(event) => event.stopPropagation()}
      >
        <img className="about-logo" src={logoLockup} alt={brand} />
        <p className="about-version">{t('appVersion', { v: version || '—' })}</p>
        <div className="modal-buttons">
          <button type="button" className="btn btn-secondary" onClick={copyInfo}>
            {copied ? t('setMcpCopied') : t('setMcpCopy')}
          </button>
          <button ref={closeRef} type="button" className="btn btn-primary" onClick={onClose}>
            {t('skillDetailClose')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
