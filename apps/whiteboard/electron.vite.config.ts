import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@jianjioffice/electron-utils',
          '@jianjioffice/ai-provider',
          '@jianjioffice/ai-search',
          '@jianjioffice/i18n',
          '@jianjioffice/ui',
          '@jianjioffice/vsdx-reader',
          'zod',
        ],
      }),
    ],
  },
  preload: {},
  renderer: { plugins: [react()] },
})
