import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@jianjingoffice/i18n'
import App from './App'
import { LocaleProvider } from './i18n/locale'
import type { UiTheme } from '../shared/ipc'
import '@jianjingoffice/ui/tokens.css'
import '@jianjingoffice/ui/word-glyph.css'
import '@jianjingoffice/ui/screentip.css'
import '@jianjingoffice/ui/ai-model-picker.css'
import '@jianjingoffice/ui/ai-queue-strip.css'
import '@jianjingoffice/ui/ai-usage.css'
import '@jianjingoffice/ui/ai-skills.css'
import '@jianjingoffice/ui/color-picker.css'
import '@jianjingoffice/ui/dropdown.css'
import '@jianjingoffice/ui/ribbon-collapse.css'
import '@jianjingoffice/ui/ribbon-edge-scroll.css'
import '@jianjingoffice/ui/markdown.css'
import 'katex/dist/katex.min.css'
import '@jianjingoffice/ui/ai-panel-prefs.css'
import '@jianjingoffice/ui/ai-scope-quote.css'
import '@jianjingoffice/ui/ai-panel-look.css'
import '@jianjingoffice/ui/ai-composer.css'
import '@jianjingoffice/ui/ai-ask-popover.css'
import '@jianjingoffice/ui/dialog-base.css'
import './styles.css'
import '@jianjingoffice/ui/dialog.css'
import './dialogs.css'
import './dialogs-print.css'
import './dialogs-document.css'
import './dialogs-sign.css'
import './dialogs-pages.css'
import {
  applyAiPanelPrefs,
  registerAiPanelPrefsWriter,
  installDialogDrag,
  installScreenTips,
} from '@jianjingoffice/ui'

installScreenTips()
installDialogDrag()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

void (async () => {
  const [lang, theme] = await Promise.all([
    window.pdfApi.getLanguage().catch(() => 'zh' as const),
    window.pdfApi.getTheme().catch(() => 'system' as const),
  ])
  document.documentElement.lang = htmlLang(lang as Lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  window.pdfApi.onThemeChanged(applyTheme)
  await window.pdfApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.pdfApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  registerAiPanelPrefsWriter(
    (patch) => window.pdfApi?.setAiPanelPrefs?.(patch) ?? Promise.resolve(),
  )
  createRoot(document.getElementById('root')!).render(
    <LocaleProvider initial={lang}>
      <App />
    </LocaleProvider>,
  )
})()
