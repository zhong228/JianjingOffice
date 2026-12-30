import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@jianjingoffice/i18n'
import App from './App'
import { LocaleProvider } from './i18n/locale'
import type { DocTheme, UiTheme } from '../shared/ipc'
import '@jianjingoffice/ui/tokens.css'
import '@jianjingoffice/ui/word-glyph.css'
import '@jianjingoffice/ui/screentip.css'
import '@jianjingoffice/ui/ai-model-picker.css'
import '@jianjingoffice/ui/ai-queue-strip.css'
import '@jianjingoffice/ui/ai-usage.css'
import '@jianjingoffice/ui/ai-skills.css'
import '@jianjingoffice/ui/dropdown.css'
import '@jianjingoffice/ui/find-panel.css'
import '@jianjingoffice/ui/ribbon-collapse.css'
import '@jianjingoffice/ui/ribbon-edge-scroll.css'
import '@jianjingoffice/ui/markdown.css'
import '@jianjingoffice/ui/ai-panel-prefs.css'
import '@jianjingoffice/ui/ai-scope-quote.css'
import '@jianjingoffice/ui/ai-panel-look.css'
import '@jianjingoffice/ui/ai-composer.css'
import '@jianjingoffice/ui/ai-ask-popover.css'
import '@jianjingoffice/ui/image-viewer.css'
import 'katex/dist/katex.min.css'
import '@jianjingoffice/ui/dialog-base.css'
import './styles.css'
import '@jianjingoffice/ui/dialog.css'
import './dialogs.css'
import './markdown-themes.css'
import {
  applyAiPanelPrefs,
  registerAiPanelPrefsWriter,
  installDialogDrag,
  installScreenTips,
} from '@jianjingoffice/ui'
import { applyMarkdownTheme } from './user-theme'

installScreenTips()
installDialogDrag()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

function applyDocumentTheme(theme: DocTheme): void {
  // data-doc-theme drives the preview paper (jianjingoffice#1811); absent means 'follow' the UI theme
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
