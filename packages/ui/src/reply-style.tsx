import { useCallback, useRef, useState, type CSSProperties } from 'react'
import type React from 'react'
import type { Lang } from '@jianjingoffice/i18n'
import { AI_REPLY_STYLES, type AiReplyStyle } from './ai-panel-prefs'
import { AI_REPLY_STYLE_LABELS } from './ai-reply-style'
import { setAiPanelReplyStyle, useAiPanelPrefs } from './ai-panel-prefs-store'
import { useDismissablePopover, useEscapeLayer } from './popover-dismiss'

/**
 * Compact reply-style selector for the shared AI composer. Controls only the
 * voice of chat replies (via the system-prompt suffix), never document edits.
 * Uses a themed pill and anchored popover instead of an OS-drawn <select>, so
 * it matches the model chip beside it in both light and dark themes.
 */
export function ReplyStylePicker({ lang }: { readonly lang: Lang }): React.JSX.Element {
  const { replyStyle } = useAiPanelPrefs()
  const labels = AI_REPLY_STYLE_LABELS[lang] ?? AI_REPLY_STYLE_LABELS.en
  const [open, setOpen] = useState(false)
  const [popStyle, setPopStyle] = useState<CSSProperties>()
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismissablePopover(open, close, { inside: () => [btnRef.current, popRef.current] })
  useEscapeLayer(open, close)

  const toggle = () => {
    if (!open) {
      const rect = btnRef.current?.getBoundingClientRect()
      if (rect) {
        setPopStyle({ left: rect.left, bottom: window.innerHeight - rect.top + 6 })
      }
    }
    setOpen((v) => !v)
  }

  const pick = (style: AiReplyStyle) => {
    setOpen(false)
    void setAiPanelReplyStyle(style)
    btnRef.current?.focus()
  }

  return (
    <div
      className="ai-reply-style"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          setOpen(false)
          btnRef.current?.focus()
        }
      }}
    >
      <button
        ref={btnRef}
        type="button"
        className={`ai-reply-style-pill${open ? ' open' : ''}`}
        onClick={toggle}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={labels.title}
        aria-label={labels.title}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
          <path d="M19 17l.7 1.8L21.5 19.5l-1.8.7L19 22l-.7-1.8-1.8-.7 1.8-.7L19 17z" />
        </svg>
        <span className="ai-reply-style-value">{labels[replyStyle]}</span>
        <svg
          className="ai-reply-style-caret"
          width="12"
          height="12"
          viewBox="0 0 12 12"
          aria-hidden="true"
        >
          <path
            d="M3 4.5 6 7.5l3-3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open && (
        <div
          ref={popRef}
          className="ai-reply-style-pop"
          role="listbox"
          aria-label={labels.title}
          style={popStyle}
        >
          {AI_REPLY_STYLES.map((style) => (
            <button
              key={style}
              type="button"
              role="option"
              aria-selected={replyStyle === style}
              className={`ai-reply-style-item${replyStyle === style ? ' selected' : ''}`}
              onClick={() => pick(style)}
            >
              <span>{labels[style]}</span>
              {replyStyle === style && (
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                  <path
                    d="M3.2 8.4 6.4 11.6 12.8 4.8"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
