import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@jianjioffice/i18n'
import { App } from './App'
import { installKeyLayer } from './key-layer'
import { setAuthorName } from './author-name'
import { LocaleProvider, setModuleLang } from './i18n/locale'
import type { DocTheme, UiTheme } from '../shared/ipc'
import '@jianjioffice/ui/tokens.css'
import '@jianjioffice/ui/word-glyph.css'
import '@jianjioffice/ui/ink-pens.css'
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
import '@jianjioffice/ui/image-viewer.css'
import '@jianjioffice/ui/jianjioffice-panel.css'
import '@jianjioffice/ui/ai-panel-look.css'
import '@jianjioffice/ui/ai-composer.css'
import '@jianjioffice/ui/ai-ask-popover.css'
import '@jianjioffice/ui/dialog-base.css'
import './styles.css'
import '@jianjioffice/ui/dialog.css'
import './dialogs.css'
import './dialogs-format.css'
import './dialogs-page.css'
import './dialogs-insert.css'
import './dialogs-review.css'
import './fonts/fonts.css'
import {
  applyAiPanelPrefs,
  registerAiPanelPrefsWriter,
  installDialogDrag,
  installScreenTips,
} from '@jianjioffice/ui'
import { connectAppWideMeasurementUnit } from './units'
import { setAltChunkHtmlConverter } from '@jianjioffice/docx-engine'

installScreenTips()
installDialogDrag()
installKeyLayer()
if (window.desktop?.convertAltChunkHtml) {
  setAltChunkHtmlConverter((html) => window.desktop.convertAltChunkHtml(html))
}

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

function applyDocumentTheme(theme: DocTheme): void {
  // data-doc-theme drives the canvas/paper (jianjioffice#1811); absent means 'follow' the UI theme
  if (theme === 'follow') document.documentElement.removeAttribute('data-doc-theme')
  else document.documentElement.setAttribute('data-doc-theme', theme)
}

async function bootstrap(): Promise<void> {
  let lang: Lang = 'zh'
  let theme: UiTheme = 'system'
  let docTheme: DocTheme = 'follow'
  try {
    // per-promise catch: standalone runs have no app:get-theme handler, and
    // that rejection must not drop a resolved language
    ;[lang, theme, docTheme] = await Promise.all([
      window.desktop.getLanguage().catch(() => 'zh' as const),
      window.desktop.getTheme().catch(() => 'system' as const),
      window.desktop.getDocumentTheme?.().catch(() => 'follow' as const),
    ])
  } catch {
    /* dev renderer without the preload bridge */
  }
  setModuleLang(lang)
  document.documentElement.lang = htmlLang(lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  applyDocumentTheme(docTheme ?? 'follow')
  window.desktop?.onThemeChanged(applyTheme)
  window.desktop?.onDocumentThemeChanged?.(applyDocumentTheme)
  // the app-wide unit (Settings ▸ General); before it answers, the locale default
  const desktop = window.desktop
  if (
    desktop?.getMeasurementUnit &&
    desktop.setMeasurementUnit &&
    desktop.onMeasurementUnitChanged
  ) {
    connectAppWideMeasurementUnit({
      get: () => desktop.getMeasurementUnit!(),
      set: (unit) => desktop.setMeasurementUnit!(unit),
      onChanged: (handler) => desktop.onMeasurementUnitChanged!(handler),
    })
  }
  await window.desktop
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.desktop?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  registerAiPanelPrefsWriter(
    (patch) => window.desktop?.setAiPanelPrefs?.(patch) ?? Promise.resolve(),
  )
  await window.desktop
    ?.getAuthorName?.()
    .then(setAuthorName)
    .catch(() => {})
  window.desktop?.onAuthorNameChanged?.(setAuthorName)
  const root = createRoot(document.getElementById('root')!)
  flushSync(() =>
    root.render(
      <LocaleProvider initial={lang}>
        <App />
      </LocaleProvider>,
    ),
  )
}

void bootstrap()
