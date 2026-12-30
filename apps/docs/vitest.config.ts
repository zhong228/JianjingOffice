import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// resolve sibling source packages by path (not via node_modules), so a git
// worktree whose node_modules is linked to another checkout still tests
// against this checkout's edits (same convention as packages/pdf2docx)
const local = (rel: string) => fileURLToPath(new URL(rel, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@jianjioffice/docx-engine/lazy-media': local('../../packages/docx-engine/src/lazy-media.ts'),
      '@jianjioffice/docx-engine/zip-splice': local('../../packages/docx-engine/src/zip-splice.ts'),
      '@jianjioffice/docx-engine': local('../../packages/docx-engine/src/index.ts'),
      '@jianjioffice/font-metrics/resolve': local('../../packages/font-metrics/src/resolve.ts'),
      '@jianjioffice/font-metrics/word-faces.json': local(
        '../../packages/font-metrics/word-faces.json',
      ),
      '@jianjioffice/font-metrics': local('../../packages/font-metrics/src/index.ts'),
      // subpath before the bare name: string aliases are prefix replacements
      '@jianjioffice/electron-utils/headless-export': local(
        '../../packages/electron-utils/src/headless-export.ts',
      ),
      '@jianjioffice/electron-utils/atomic-write': local(
        '../../packages/electron-utils/src/atomic-write.ts',
      ),
      '@jianjioffice/electron-utils/safe-external-url': local(
        '../../packages/electron-utils/src/safe-external-url.ts',
      ),
      '@jianjioffice/electron-utils/program-files': local(
        '../../packages/electron-utils/src/program-files.ts',
      ),
      '@jianjioffice/electron-utils/print-cups': local(
        '../../packages/electron-utils/src/print-cups.ts',
      ),
      '@jianjioffice/electron-utils/print-job': local(
        '../../packages/electron-utils/src/print-job.ts',
      ),
      '@jianjioffice/electron-utils/generated-images': local(
        '../../packages/electron-utils/src/generated-images.ts',
      ),
      '@jianjioffice/electron-utils/remote-image': local(
        '../../packages/electron-utils/src/remote-image.ts',
      ),
      '@jianjioffice/electron-utils/safe-remote-url': local(
        '../../packages/electron-utils/src/safe-remote-url.ts',
      ),
      '@jianjioffice/electron-utils': local('../../packages/electron-utils/src/index.ts'),
      '@jianjioffice/ai-provider/codex-app-server': local(
        '../../packages/ai-provider/src/codex-app-server.ts',
      ),
      '@jianjioffice/ai-provider/trace': local('../../packages/ai-provider/src/trace.ts'),
      '@jianjioffice/ai-provider/custom-models': local(
        '../../packages/ai-provider/src/custom-models.ts',
      ),
      '@jianjioffice/ai-provider/browser': local('../../packages/ai-provider/src/browser.ts'),
      '@jianjioffice/ai-provider': local('../../packages/ai-provider/src/index.ts'),
      '@jianjioffice/i18n': local('../../packages/i18n/src/index.ts'),
      '@jianjioffice/ui/measurement': local('../../packages/ui/src/measurement.ts'),
      '@jianjioffice/ui/view-control': local('../../packages/ui/src/view-control.ts'),
      '@jianjioffice/ui/dark-page-color': local('../../packages/ui/src/dark-page-color.ts'),
      '@jianjioffice/ui/fluent-icon': local('../../packages/ui/src/fluent-icon.tsx'),
      '@jianjioffice/ui/word-glyph.css': local('../../packages/ui/src/word-glyph.css'),
      '@jianjioffice/ui/ink-pens.css': local('../../packages/ui/src/ink-pens.css'),
      '@jianjioffice/ui/word-glyph': local('../../packages/ui/src/word-glyph.tsx'),
      '@jianjioffice/ui/office-glyphs': local('../../packages/ui/src/office-glyphs/index.tsx'),
      '@jianjioffice/ui/ribbon-metrics': local('../../packages/ui/src/ribbon-metrics.ts'),
      '@jianjioffice/ui/ribbon-group-labels': local('../../packages/ui/src/strings-ribbon-groups.ts'),
      '@jianjioffice/ui/ribbon-group-fit': local('../../packages/ui/src/ribbon-group-fit.ts'),
      '@jianjioffice/ui/ribbon-group': local('../../packages/ui/src/ribbon-group.tsx'),
      '@jianjioffice/ui': local('../../packages/ui/src/index.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // the engine's display-only `effective` keys stay out of saved-model toEqual
    setupFiles: [
      local('../../packages/docx-engine/tests/setup-equality.ts'),
      // every package a test saves must read back as strict XML
      local('../../packages/docx-engine/tests/setup-strict-xml.ts'),
      local('./tests/setup-dom.ts'),
    ],
    environment: 'jsdom',
    testTimeout: 20000,
  },
})
