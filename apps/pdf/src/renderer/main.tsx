import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@jianjioffice/i18n'
import App from './App'
import { LocaleProvider } from './i18n/locale'
import type { UiTheme } from '../shared/ipc'
import '@jianjioffice/ui/tokens.css'
import '@jianjioffice/ui/word-glyph.css'
import '@jianjioffice/ui/screentip.css'
import '@jianjioffice/ui/ai-model-picker.css'
import '@jianjioffice/ui/ai-queue-strip.css'
import '@jianjioffice/ui/ai-usage.css'
import '@jianjioffice/ui/ai-skills.css'
import '@jianjioffice/ui/color-picker.css'
import '@jianjioffice/ui/dropdown.css'
import '@jianjioffice/ui/ribbon-collapse.css'
import '@jianjioffice/ui/ribbon-edge-scroll.css'
import '@jianjioffice/ui/markdown.css'
import 'katex/dist/katex.min.css'
import '@jianjioffice/ui/ai-panel-prefs.css'
import '@jianjioffice/ui/ai-scope-quote.css'
import '@jianjioffice/ui/ai-panel-look.css'
import '@jianjioffice/ui/ai-composer.css'
import '@jianjioffice/ui/ai-ask-popover.css'
import '@jianjioffice/ui/dialog-base.css'
import './styles.css'
import '@jianjioffice/ui/dialog.css'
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
} from '@jianjioffice/ui'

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
