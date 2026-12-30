import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@jianjioffice/i18n'
import App from './App'
import { LocaleProvider } from './i18n/locale'
import type { DocTheme, UiTheme } from '../shared/ipc'
import '@jianjioffice/ui/tokens.css'
import '@jianjioffice/ui/word-glyph.css'
import '@jianjioffice/ui/screentip.css'
import '@jianjioffice/ui/ai-model-picker.css'
import '@jianjioffice/ui/ai-queue-strip.css'
import '@jianjioffice/ui/ai-usage.css'
import '@jianjioffice/ui/ai-skills.css'
import '@jianjioffice/ui/dropdown.css'
import '@jianjioffice/ui/find-panel.css'
import '@jianjioffice/ui/ribbon-collapse.css'
import '@jianjioffice/ui/ribbon-edge-scroll.css'
import '@jianjioffice/ui/markdown.css'
import '@jianjioffice/ui/ai-panel-prefs.css'
import '@jianjioffice/ui/ai-scope-quote.css'
import '@jianjioffice/ui/ai-panel-look.css'
import '@jianjioffice/ui/ai-composer.css'
import '@jianjioffice/ui/ai-ask-popover.css'
import '@jianjioffice/ui/image-viewer.css'
import 'katex/dist/katex.min.css'
import '@jianjioffice/ui/dialog-base.css'
import './styles.css'
import '@jianjioffice/ui/dialog.css'
import './dialogs.css'
import './markdown-themes.css'
import {
  applyAiPanelPrefs,
  registerAiPanelPrefsWriter,
  installDialogDrag,
  installScreenTips,
} from '@jianjioffice/ui'
import { applyMarkdownTheme } from './user-theme'

installScreenTips()
installDialogDrag()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

function applyDocumentTheme(theme: DocTheme): void {
  // data-doc-theme drives the preview paper (jianjioffice#1811); absent means 'follow' the UI theme
  if (theme === 'follow') document.documentElement.removeAttribute('data-doc-theme')
  else document.documentElement.setAttribute('data-doc-theme', theme)
}

void (async () => {
  const [lang, theme, docTheme, mdTheme] = await Promise.all([
    window.markdownApi.getLanguage().catch(() => 'zh' as const),
    window.markdownApi.getTheme().catch(() => 'system' as const),
    window.markdownApi.getDocumentTheme?.().catch(() => 'follow' as const),
    window.markdownApi.getMarkdownTheme?.().catch(() => 'default' as const),
  ])
  document.documentElement.lang = htmlLang(lang as Lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  applyDocumentTheme(docTheme ?? 'follow')
  void applyMarkdownTheme(mdTheme)
  window.markdownApi.onThemeChanged(applyTheme)
  window.markdownApi.onDocumentThemeChanged?.(applyDocumentTheme)
  await window.markdownApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.markdownApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  registerAiPanelPrefsWriter(
    (patch) => window.markdownApi?.setAiPanelPrefs?.(patch) ?? Promise.resolve(),
  )
  createRoot(document.getElementById('root')!).render(
    <LocaleProvider initial={lang}>
      <App />
    </LocaleProvider>,
  )
})()
