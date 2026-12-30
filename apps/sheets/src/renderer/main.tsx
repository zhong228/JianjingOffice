import ReactDOM from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@jianjioffice/i18n'
import {
  applyAiPanelPrefs,
  registerAiPanelPrefsWriter,
  installDialogDrag,
  installScreenTips,
} from '@jianjioffice/ui'

import '@jianjioffice/ui/tokens.css'
// the drawn ribbon glyphs' colour classes (read the --wd-ico-* tokens above)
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
import '@jianjioffice/ui/image-viewer.css'
import '@univerjs/preset-sheets-core/lib/index.css'
import '@jianjioffice/ui/dialog-base.css'

import { App } from './App'
import {
  installCanvasFontFallback,
  registerTextDingbatsFace,
  untilCellFontsLoaded,
} from './cell-font-fallback'
import { connectMeasurementUnit } from '@jianjioffice/ui/use-measurement-unit'
import { DATE_LOCALES, LocaleProvider, setModuleLang } from './i18n/locale'
import { separatorsForLocale, setNumberSeparators } from './number-separators'
import { setRegionalFormat } from './regional-format'
import type { DocTheme, UiTheme } from '../shared/desktop-api'
import './styles.css'
import '@jianjioffice/ui/dialog.css'
import './dialogs.css'
import './dialogs-format.css'
import './dialogs-page.css'
import './dialogs-data.css'
import './dialogs-insert.css'
import './dialogs-tools.css'
import './dialogs-objects.css'
import './dialogs-engine.css'
import { installEngineDialogs } from './engine-dialogs'

if (import.meta.hot) {
  import.meta.hot.on('vite:beforeUpdate', ({ updates }) => {
    const replacesUniverRuntime = updates.some(
      ({ path }) => path.endsWith('/App.tsx') || path.endsWith('/univer-sync.ts'),
    )
    if (replacesUniverRuntime) window.location.reload()
  })
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root.')

installScreenTips()
installDialogDrag()
installEngineDialogs()
installCanvasFontFallback()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

function applyDocumentTheme(theme: DocTheme): void {
  // data-doc-theme drives the canvas/paper (jianjioffice#1811); absent means 'follow' the UI theme
  if (theme === 'follow') document.documentElement.removeAttribute('data-doc-theme')
  else document.documentElement.setAttribute('data-doc-theme', theme)
}

// Canvas fillText never triggers @font-face downloads, so the bundled Carlito
// faces (Calibri/Aptos aliases in styles.css) must be loaded before Univer's
// first skeleton — MDW, wrap points, and #### overflow all measure with them.
// The Office-font aliases load with each workbook (openLazyWorkbook).
async function loadCellFonts(): Promise<void> {
  const loads: Promise<unknown>[] = [registerTextDingbatsFace()]
  for (const variant of ['', 'bold ', 'italic ', 'italic bold ']) {
    for (const family of ['Calibri', 'Aptos', "'Aptos Narrow'", 'Carlito']) {
      loads.push(document.fonts?.load?.(`${variant}16px ${family}`)?.catch(() => {}) ?? [])
    }
  }
  await untilCellFontsLoaded(Promise.all(loads))
}

async function bootstrap(): Promise<void> {
  let lang: Lang = 'zh'
  let theme: UiTheme = 'system'
  let docTheme: DocTheme = 'follow'
  let numberLocale: string | undefined
  let headless: boolean | undefined
  try {
    // per-promise catch: standalone runs have no app:get-theme handler, and
    // that rejection must not drop a resolved language
    ;[lang, theme, docTheme, numberLocale, headless] = await Promise.all([
      window.desktopApi.getLanguage().catch(() => 'zh' as const),
      window.desktopApi.getTheme().catch(() => 'system' as const),
      window.desktopApi.getDocumentTheme?.().catch(() => 'follow' as const),
      window.desktopApi.getNumberLocale?.().catch(() => undefined),
      window.desktopApi.isHeadlessExport?.().catch(() => false),
    ])
    setNumberSeparators(separatorsForLocale(numberLocale))
  } catch {
    /* dev renderer without the preload bridge */
  }
  setModuleLang(lang)
  if (!headless) {
    setRegionalFormat(DATE_LOCALES[lang], numberLocale)
    window.desktopApi?.onLanguageChanged((next) =>
      setRegionalFormat(DATE_LOCALES[next], numberLocale),
    )
  }
  document.documentElement.lang = htmlLang(lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  applyDocumentTheme(docTheme ?? 'follow')
  await loadCellFonts()
  // A spare view can receive a file while its renderer is still booting.
  // Check the queued path before the first React paint so it never looks Ready.
  const queuedWorkbookAtBoot = await window.desktopApi?.hasQueuedWorkbook?.().catch(() => false)
  window.desktopApi?.onThemeChanged(applyTheme)
  window.desktopApi?.onDocumentThemeChanged?.(applyDocumentTheme)
  const api = window.desktopApi
  if (api?.getMeasurementUnit && api.onMeasurementUnitChanged)
    connectMeasurementUnit({
      get: () => api.getMeasurementUnit!(),
      onChanged: (handler) => api.onMeasurementUnitChanged!(handler),
    })
  await window.desktopApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.desktopApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  registerAiPanelPrefsWriter(
    (patch) => window.desktopApi?.setAiPanelPrefs?.(patch) ?? Promise.resolve(),
  )
  ReactDOM.createRoot(root!).render(
    <LocaleProvider initial={lang}>
      <App queuedWorkbookAtBoot={queuedWorkbookAtBoot === true} />
    </LocaleProvider>,
  )
}

void bootstrap()
