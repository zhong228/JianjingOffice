import { Menu, Tray, nativeImage } from 'electron'
import trayIconPath from './assets/tray-icon.png?asset'

/**
 * Windows/Linux system tray integration (macOS uses the Dock menu).
 *
 * The shell window hides to the tray when the user clicks the window's close
 * button — the app stays alive and every open document tab keeps its state.
 * Right-clicking the tray icon exposes the WPS-like quick actions; the Exit
 * item explicitly quits the app (with the normal unsaved-changes guard).
 */
export interface TrayLabels {
  readonly title: string
  readonly showWindow: string
  readonly newDoc: string
  readonly newSheet: string
  readonly newSlide: string
  readonly newMarkdown: string
  readonly newPdf: string
  readonly openFile: string
  readonly aiAsk: string
  readonly settings: string
  readonly quit: string
}

export interface TrayActions {
  readonly reveal: () => void
  readonly newDoc: () => void
  readonly newSheet: () => void
  readonly newSlide: () => void
  readonly newMarkdown: () => void
  readonly newPdf: () => void
  readonly openFile: () => void
  readonly aiAsk: () => void
  readonly settings: () => void
  readonly quit: () => void
}

export function installTray(labels: TrayLabels, actions: TrayActions): Tray | null {
  if (process.platform === 'darwin') return null
  const image = nativeImage.createFromPath(trayIconPath)
  // The 32px tray PNG is contrast-optimized for small sizes; let Windows scale
  // it for the current DPI instead of downscaling a larger raster at runtime.
  const tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image)
  tray.setToolTip(labels.title)

  const buildMenu = () =>
    Menu.buildFromTemplate([
      { label: labels.showWindow, click: actions.reveal },
      { type: 'separator' },
      { label: labels.newDoc, click: actions.newDoc },
      { label: labels.newSheet, click: actions.newSheet },
      { label: labels.newSlide, click: actions.newSlide },
      { label: labels.newMarkdown, click: actions.newMarkdown },
      { label: labels.newPdf, click: actions.newPdf },
      { type: 'separator' },
      { label: labels.openFile, click: actions.openFile },
      { label: labels.aiAsk, click: actions.aiAsk },
      { label: labels.settings, click: actions.settings },
      { type: 'separator' },
      { label: labels.quit, click: actions.quit },
    ])

  tray.setContextMenu(buildMenu())
  tray.on('click', actions.reveal)
  tray.on('double-click', actions.reveal)
  return tray
}

export function refreshTrayMenu(tray: Tray | null, labels: TrayLabels, actions: TrayActions): void {
  if (!tray || tray.isDestroyed()) return
  tray.setToolTip(labels.title)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: labels.showWindow, click: actions.reveal },
      { type: 'separator' },
      { label: labels.newDoc, click: actions.newDoc },
      { label: labels.newSheet, click: actions.newSheet },
      { label: labels.newSlide, click: actions.newSlide },
      { label: labels.newMarkdown, click: actions.newMarkdown },
      { label: labels.newPdf, click: actions.newPdf },
      { type: 'separator' },
      { label: labels.openFile, click: actions.openFile },
      { label: labels.aiAsk, click: actions.aiAsk },
      { label: labels.settings, click: actions.settings },
      { type: 'separator' },
      { label: labels.quit, click: actions.quit },
    ]),
  )
}
