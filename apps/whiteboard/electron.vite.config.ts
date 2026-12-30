import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@jianjingoffice/electron-utils',
          '@jianjingoffice/ai-provider',
          '@jianjingoffice/ai-search',
          '@jianjingoffice/i18n',
          '@jianjingoffice/ui',
          '@jianjingoffice/vsdx-reader',
          'zod',
        ],
      }),
    ],
  },
  preload: {},
  renderer: { plugins: [react()] },
})
