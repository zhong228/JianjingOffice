import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@jianjioffice/i18n'
import App from './App'
import { PresentView } from './PresentView'
import { LocaleProvider } from './i18n/locale'
import type { UiTheme } from '../shared/ipc'
import {
  applyAiPanelPrefs,
  registerAiPanelPrefsWriter,
  installDialogDrag,
  installScreenTips,
} from '@jianjioffice/ui'
import '@jianjioffice/ui/tokens.css'
import '@jianjioffice/ui/word-glyph.css'
import '@jianjioffice/ui/screentip.css'
import '@jianjioffice/ui/ai-model-picker.css'
import '@jianjioffice/ui/ai-queue-strip.css'
import '@jianjioffice/ui/ai-usage.css'
import '@jianjioffice/ui/ai-skills.css'
import '@jianjioffice/ui/dropdown.css'
import '@jianjioffice/ui/find-panel.css'
import '@jianjioffice/ui/color-picker.css'
import '@jianjioffice/ui/ribbon-collapse.css'
import '@jianjioffice/ui/ribbon-edge-scroll.css'
import '@jianjioffice/ui/ai-panel-prefs.css'
import '@jianjioffice/ui/ai-scope-quote.css'
import '@jianjioffice/ui/ai-panel-look.css'
import '@jianjioffice/ui/ai-composer.css'
import '@jianjioffice/ui/ai-ask-popover.css'
import '@jianjioffice/ui/image-dialogs.css'
import 'katex/dist/katex.min.css'
import '@jianjioffice/ui/dialog-base.css'
import './styles.css'
import '@jianjioffice/ui/dialog.css'
import './dialogs.css'

installScreenTips()
installDialogDrag()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

void (async () => {
  const [lang, theme] = await Promise.all([
    window.htmlApi.getLanguage().catch(() => 'zh' as const),
    window.htmlApi.getTheme().catch(() => 'system' as const),
  ])
  document.documentElement.lang = htmlLang(lang as Lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  window.htmlApi.onThemeChanged(applyTheme)
  await window.htmlApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.htmlApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  registerAiPanelPrefsWriter(
    (patch) => window.htmlApi?.setAiPanelPrefs?.(patch) ?? Promise.resolve(),
  )
  // a present tab/window (opened by Present → New tab) renders only its owner's preview
  const params = new URLSearchParams(location.search)
  const present = params.has('present')
  createRoot(document.getElementById('root')!).render(
    <LocaleProvider initial={lang}>
      {present ? <PresentView title={params.get('title') ?? ''} /> : <App />}
    </LocaleProvider>,
  )
})()
