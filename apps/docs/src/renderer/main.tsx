import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@jianjingoffice/i18n'
import { App } from './App'
import { installKeyLayer } from './key-layer'
import { setAuthorName } from './author-name'
import { LocaleProvider, setModuleLang } from './i18n/locale'
import type { DocTheme, UiTheme } from '../shared/ipc'
import '@jianjingoffice/ui/tokens.css'
import '@jianjingoffice/ui/word-glyph.css'
import '@jianjingoffice/ui/ink-pens.css'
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
import '@jianjingoffice/ui/image-viewer.css'
import '@jianjingoffice/ui/jianjingoffice-panel.css'
import '@jianjingoffice/ui/ai-panel-look.css'
import '@jianjingoffice/ui/ai-composer.css'
import '@jianjingoffice/ui/ai-ask-popover.css'
import '@jianjingoffice/ui/dialog-base.css'
import './styles.css'
import '@jianjingoffice/ui/dialog.css'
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
} from '@jianjingoffice/ui'
import { connectAppWideMeasurementUnit } from './units'
import { setAltChunkHtmlConverter } from '@jianjingoffice/docx-engine'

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
  // data-doc-theme drives the canvas/paper (jianjingoffice#1811); absent means 'follow' the UI theme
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
