import { DEFAULT_AI_PANEL_PREFS, normalizeAiPanelPrefs } from '@jianjingoffice/ui/ai-panel-prefs'
import { ipcMain, shell } from 'electron'
import { abortOnDestroyed } from '@jianjingoffice/electron-utils'
import {
  defaultAiSettings,
  sanitizeAiSettings,
  streamForProvider,
  type AiStreamChunk,
} from '@jianjingoffice/ai-provider'
import {
  ensureJianjingOfficeLogin,
  gskApiKey,
  hasGskAuth,
  noteGskCallFailure,
  setJianjingOfficeLoginOpener,
} from '@jianjingoffice/ai-search'
import { z } from 'zod'
import { AI_CHANNELS as ai } from '../shared/api'

const turn = z.object({
  requestId: z.string().uuid(),
  system: z.string().max(8000),
  messages: z.tuple([z.object({ role: z.literal('user'), text: z.string().max(32000) })]),
})

/** Standalone dev has no shell AI handlers. It uses the same JianjingOffice login and default model. */
export function registerStandaloneAi(): void {
  const active = new Map<string, AbortController>()
  const openLogin = (url: string) => {
    void shell.openExternal(url)
  }
  setJianjingOfficeLoginOpener(openLogin)
  let settings = defaultAiSettings()
  let panelPrefs = DEFAULT_AI_PANEL_PREFS
  ipcMain.handle(ai.settings, () => settings)
  ipcMain.handle(ai.setSettings, ({ sender, senderFrame }, value: unknown) => {
    if (senderFrame !== sender.mainFrame) return
    const next = sanitizeAiSettings(value)
    if (next?.provider !== 'jianjingoffice') return
    settings = {
      ...settings,
      providers: { ...settings.providers, jianjingoffice: next.providers.jianjingoffice },
    }
    sender.send(ai.settingsChanged)
  })
  ipcMain.handle(ai.panelPrefs, () => panelPrefs)
  ipcMain.handle(ai.setPanelPrefs, ({ sender, senderFrame }, patch: { side?: unknown }) => {
    if (senderFrame !== sender.mainFrame) return panelPrefs
    panelPrefs = normalizeAiPanelPrefs({ ...panelPrefs, side: patch?.side })
    sender.send(ai.panelPrefsChanged, panelPrefs)
    return panelPrefs
  })
  ipcMain.handle(ai.status, () => ({ loggedIn: hasGskAuth() }))
  ipcMain.handle(ai.login, ({ sender, senderFrame }) => {
    if (senderFrame === sender.mainFrame) ensureJianjingOfficeLogin(openLogin)
  })
  ipcMain.handle(ai.cancel, ({ sender }, id: unknown) => {
    if (typeof id === 'string') active.get(`${sender.id}:${id}`)?.abort()
  })
  ipcMain.handle(ai.stream, async ({ sender, senderFrame }, input: unknown) => {
    if (senderFrame !== sender.mainFrame) throw new Error('Invalid whiteboard AI frame.')
    const { requestId, system, messages } = turn.parse(input)
    const key = `${sender.id}:${requestId}`
    const send = (chunk: Omit<AiStreamChunk, 'requestId'>) => {
      if (!sender.isDestroyed()) sender.send(ai.chunk, { requestId, ...chunk })
    }
    const apiKey = gskApiKey()
    if (!apiKey) {
      send({ type: 'error', error: 'Sign in to JianjingOffice first.' })
      return
    }
    const controller = new AbortController()
    active.set(key, controller)
    const unwatch = abortOnDestroyed(sender, controller)
    try {
      const { providers } = settings
      let stopReason: string | undefined
      let lastPing = 0
      await streamForProvider(
        'jianjingoffice',
        { ...providers.jianjingoffice, apiKey },
        system,
        messages,
        [],
        4096,
        {
          signal: controller.signal,
          onDelta: (text) => send({ type: 'delta', text }),
          onToolCall: () => {},
          onStopReason: (reason) => {
            stopReason = reason
          },
          onActivity: () => {
            if (Date.now() - lastPing < 5000) return
            lastPing = Date.now()
            send({ type: 'ping' })
          },
        },
      )
      send({ type: 'done', stopReason })
    } catch (error) {
      if (controller.signal.aborted) send({ type: 'done' })
      else {
        noteGskCallFailure(apiKey, error)
        send({ type: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    } finally {
      unwatch()
      active.delete(key)
    }
  })
}
