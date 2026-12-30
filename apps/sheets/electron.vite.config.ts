import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import { univerFilterRowsPlugin } from './src/build/univer-filter-rows'
import { univerMacroTaskPlugin } from './src/build/univer-macro-task'

export default defineConfig({
  main: {
    // @jianjingoffice/* workspace packages ship TS source (no build step, no
    // compiled entry point) — externalizing them makes Node's ESM loader try
    // to resolve their relative imports at runtime and fail. Bundle those;
    // externalize everything else (Electron, zod, node builtins).
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@jianjingoffice/ai-provider',
          '@jianjingoffice/agent-core',
          '@jianjingoffice/ai-search',
          '@jianjingoffice/docx-engine',
          '@jianjingoffice/file-parse',
          '@jianjingoffice/electron-utils',
          '@jianjingoffice/i18n',
          '@jianjingoffice/pptx-render',
          '@jianjingoffice/xlsx-gateway',
        ],
      }),
    ],
  },
  preload: {
    // Sandboxed preload scripts cannot require arbitrary npm packages at
    // runtime, so the drop-open bridge and the measurement-unit channels
    // must be bundled, not externalized.
    plugins: [
      externalizeDepsPlugin({ exclude: ['@jianjingoffice/electron-utils', '@jianjingoffice/ui'] }),
    ],
  },
  renderer: {
    plugins: [react(), univerMacroTaskPlugin(), univerFilterRowsPlugin()],
  },
})
