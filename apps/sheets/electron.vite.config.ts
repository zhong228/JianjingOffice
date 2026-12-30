import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import { univerFilterRowsPlugin } from './src/build/univer-filter-rows'
import { univerMacroTaskPlugin } from './src/build/univer-macro-task'

export default defineConfig({
  main: {
    // @jianjioffice/* workspace packages ship TS source (no build step, no
    // compiled entry point) — externalizing them makes Node's ESM loader try
    // to resolve their relative imports at runtime and fail. Bundle those;
    // externalize everything else (Electron, zod, node builtins).
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@jianjioffice/ai-provider',
          '@jianjioffice/agent-core',
          '@jianjioffice/ai-search',
          '@jianjioffice/docx-engine',
          '@jianjioffice/file-parse',
          '@jianjioffice/electron-utils',
          '@jianjioffice/i18n',
          '@jianjioffice/pptx-render',
          '@jianjioffice/xlsx-gateway',
        ],
      }),
    ],
  },
  preload: {
    // Sandboxed preload scripts cannot require arbitrary npm packages at
    // runtime, so the drop-open bridge and the measurement-unit channels
    // must be bundled, not externalized.
    plugins: [externalizeDepsPlugin({ exclude: ['@jianjioffice/electron-utils', '@jianjioffice/ui'] })],
  },
  renderer: {
    plugins: [react(), univerMacroTaskPlugin(), univerFilterRowsPlugin()],
  },
})
