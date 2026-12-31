import React from 'react'

import markUrl from './assets/jianjing-mark.png'
import { AiComposer } from './AiComposer'

export function JianjingOfficePanel({
  title,
  actions,
  leading,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<'aside'>, 'title'> & {
  title: string
  actions?: React.ReactNode
  leading?: React.ReactNode
}) {
  return (
    <aside {...props} className={`ai-panel${className ? ` ${className}` : ''}`}>
      {leading}
      <div className="ai-panel-header">
        <span className="ai-panel-title">
          <JianjingOfficeMark size={22} />
          {title}
        </span>
        <div className="ai-panel-header-actions">{actions}</div>
      </div>
      {children}
    </aside>
  )
}

export function JianjingOfficeChat(props: Omit<React.ComponentProps<'div'>, 'className'>) {
  return <div {...props} className="ai-chat" />
}

export function JianjingOfficeEmptyState({
  title,
  body,
  prompts,
}: {
  title: string
  body: React.ReactNode
  prompts: readonly { label: string; onSelect(): void }[]
}) {
  return (
    <div className="ai-chat-empty">
      <div className="ai-chat-empty-title">{title}</div>
      <div className="ai-chat-empty-body">{body}</div>
      <div className="ai-starter-list">
        {prompts.map(({ label, onSelect }) => (
          <button key={label} type="button" className="ai-starter" onClick={onSelect}>
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function JianjingOfficeComposer(
  props: Omit<
    React.ComponentProps<typeof AiComposer>,
    'iconOnly' | 'sendIconEnabled' | 'sendIconDisabled' | 'stopIcon'
  >,
) {
  return <AiComposer {...props} iconOnly />
}

export function JianjingOfficeLoginButton(
  props: Omit<React.ComponentProps<'button'>, 'className' | 'type'>,
) {
  return <button {...props} type="button" className="ai-login-btn" />
}

export function JianjingOfficeRetryIcon() {
  return (
    // 17px: the round glyph then draws level with the 18px copy glyph beside it; stroke 1.58
    // on the 24 canvas paints 1.12px, that glyph's line weight at 18px
    <svg
      style={{ width: 17, height: 17 }}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.58"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3.68881 9.85339C4.1791 8.0054 5.28205 6.30704 6.9459 5.09101C10.8046 2.27085 16.2188 3.11279 19.0389 6.97147C19.7242 7.90904 20.1932 8.93842 20.4553 10.0001" />
      <path d="M2.00452 8.46411L2.87229 10.7059C2.96814 10.9535 3.24658 11.0765 3.4942 10.9807L5.73594 10.1129" />
      <path d="M20.3308 14.4908C19.8405 16.3388 18.7376 18.0372 17.0738 19.2532C13.215 22.0734 7.80083 21.2314 4.98071 17.3728C4.22167 16.3342 3.72792 15.183 3.48686 13.9999" />
      <path d="M22.0151 15.8801L21.1474 13.6384C21.0515 13.3908 20.7731 13.2677 20.5255 13.3636L18.2837 14.2314" />
    </svg>
  )
}

/** Brand mark: the same calligraphy icon as the app icon, rendered from the
 * bundled jianjing-mark.png so every surface shows one consistent brand image */
export function JianjingOfficeMark({ size = 30 }: { size?: number }) {
  return <img src={markUrl} width={size} height={size} alt="" />
}

/** Ribbon AI entry mark: brand glyph plus a small "AI" badge, so the button
 * reads as the AI assistant rather than just a product logo. */
export function AiEntryMark({ size = 26 }: { size?: number }) {
  return (
    <span className="ai-entry-mark">
      <img src={markUrl} width={size} height={size} alt="" />
      <span className="ai-entry-mark-badge" aria-hidden="true">
        AI
      </span>
    </span>
  )
}

/** The design-supplied collapse glyph (24 grid, 1.5 line). The view box trims 2 units of
 *  its empty margin, so at 15px it draws 13px wide on a 1.13px line, level with the
 *  New chat glyph beside it. */
export function IconSidebarCollapse({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="2 2 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M5.33333 4H18.6667C19.403 4 20 4.59695 20 5.33333V18.6667C20 19.403 19.403 20 18.6667 20H5.33333C4.59695 20 4 19.403 4 18.6667V5.33333C4 4.59695 4.59695 4 5.33333 4Z" />
      <path d="M9.33337 4V20" />
      <path d="M15.5556 10.2222L13.7778 11.9999L15.5556 13.7777" />
    </svg>
  )
}

/** The design-supplied New conversation glyph, trimmed to the same view box as the
 *  collapse glyph beside it: 16 units = 12px at 15px, on the same 1.13px line */
export function IconNewChat({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="2 2 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.49992"
      aria-hidden
    >
      <path
        d="M10.0005 4.00085H8.00064C5.79162 4.00085 4.00085 5.79162 4.00085 8.00064V15.0003C4.00085 17.7616 6.23931 20 9.00059 20H16.0002C18.2092 20 20 18.2092 20 16.0003V14.0004"
        strokeLinecap="round"
      />
      <path d="M14.5933 12.558C13.4516 13.6997 11.9946 14.4741 10.4095 14.7816L10.154 14.8312C9.55116 14.9482 9.02129 14.4183 9.13827 13.8154L9.18784 13.5599C9.4954 11.9748 10.2698 10.5179 11.4115 9.37614L15.5469 5.24076C16.4255 4.36213 17.8501 4.36213 18.7287 5.24076C19.6073 6.11939 19.6073 7.54394 18.7287 8.42257L14.5933 12.558Z" />
    </svg>
  )
}
