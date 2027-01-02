// theme tokens for update.html's own <style> (light / dark / system)
import '@jianjingoffice/ui/tokens.css'
import type { UpdateUiState, UpdateWindowApi } from '../../shared/update-api'

// exposed by src/preload/update.ts
const api = (window as unknown as { aiOfficeUpdate: UpdateWindowApi }).aiOfficeUpdate

const el = (id: string): HTMLElement => document.getElementById(id) as HTMLElement
const headline = el('headline')
const verCurrent = el('ver-current')
const verNew = el('ver-new')
const desc = el('desc')
const notes = el('notes')
const closeButton = el('close') as HTMLButtonElement
const progress = el('progress')
const bar = el('bar')
const progressText = el('progress-text')
const percentText = el('percent')
const action = el('action') as HTMLButtonElement
const later = el('later') as HTMLButtonElement

let phase: UpdateUiState['phase'] = 'available'

/** download rate for the progress line, language-neutral so no locale needs a key */
function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return ''
  if (bytesPerSecond >= 1024 * 1024) return `${(bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`
  return `${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s`
}

function render(state: UpdateUiState): void {
  phase = state.phase
  const s = state.strings

  document.documentElement.lang = state.lang
  document.title = s.title
  headline.textContent = s.headline
  verCurrent.textContent = `v${state.currentVersion}`
  verNew.textContent = `v${state.version}`
  later.textContent = s.later
  closeButton.setAttribute('aria-label', s.close)
  closeButton.title = s.close

  desc.classList.toggle('error', state.phase === 'error' || state.phase === 'manual')

  // Real changelog replaces the generic one-liner while an update is on
  // offer; failure states keep their own message.
  const notesText = (state.notes ?? '').trim()
  const showNotes =
    notesText.length > 0 &&
    (state.phase === 'available' || state.phase === 'downloading' || state.phase === 'downloaded')
  notes.textContent = showNotes ? notesText : ''
  notes.style.display = showNotes ? 'block' : 'none'
  desc.style.display = showNotes ? 'none' : ''

  switch (state.phase) {
    case 'available':
      desc.textContent = s.desc
      progress.style.display = 'none'
      action.style.display = ''
      action.textContent = s.download
      break
    case 'downloading': {
      desc.textContent = s.desc
      progress.style.display = 'flex'
      action.style.display = 'none'
      const pct = Math.max(0, Math.min(100, Math.round(state.percent)))
      bar.style.width = `${pct}%`
      const speed = formatSpeed(state.speed ?? 0)
      progressText.textContent = speed ? `${s.downloading} · ${speed}` : s.downloading
      percentText.textContent = `${pct}%`
      break
    }
    case 'downloaded':
      desc.textContent = s.desc
      progress.style.display = 'none'
      action.style.display = ''
      action.textContent = s.install
      break
    case 'error':
      desc.textContent = s.failed
      progress.style.display = 'none'
      action.style.display = ''
      action.textContent = s.retry
      break
    case 'manual':
      desc.textContent = s.manualDesc
      progress.style.display = 'none'
      action.style.display = ''
      action.textContent = s.openDownload
      break
  }
}

action.addEventListener('click', () => {
  if (phase === 'downloaded') api.install()
  else if (phase === 'manual') api.openDownload()
  else api.download()
})
later.addEventListener('click', () => api.later())
closeButton.addEventListener('click', () => api.later())

api.onState(render)
void api.getState().then((state) => {
  if (state) render(state)
})
