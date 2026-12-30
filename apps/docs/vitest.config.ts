import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// resolve sibling source packages by path (not via node_modules), so a git
// worktree whose node_modules is linked to another checkout still tests
// against this checkout's edits (same convention as packages/pdf2docx)
const local = (rel: string) => fileURLToPath(new URL(rel, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@jianjingoffice/docx-engine/lazy-media': local(
        '../../packages/docx-engine/src/lazy-media.ts',
      ),
      '@jianjingoffice/docx-engine/zip-splice': local(
        '../../packages/docx-engine/src/zip-splice.ts',
      ),
      '@jianjingoffice/docx-engine': local('../../packages/docx-engine/src/index.ts'),
      '@jianjingoffice/font-metrics/resolve': local('../../packages/font-metrics/src/resolve.ts'),
      '@jianjingoffice/font-metrics/word-faces.json': local(
        '../../packages/font-metrics/word-faces.json',
      ),
      '@jianjingoffice/font-metrics': local('../../packages/font-metrics/src/index.ts'),
      // subpath before the bare name: string aliases are prefix replacements
      '@jianjingoffice/electron-utils/headless-export': local(
        '../../packages/electron-utils/src/headless-export.ts',
      ),
      '@jianjingoffice/electron-utils/atomic-write': local(
        '../../packages/electron-utils/src/atomic-write.ts',
      ),
      '@jianjingoffice/electron-utils/safe-external-url': local(
        '../../packages/electron-utils/src/safe-external-url.ts',
      ),
      '@jianjingoffice/electron-utils/program-files': local(
        '../../packages/electron-utils/src/program-files.ts',
      ),
      '@jianjingoffice/electron-utils/print-cups': local(
        '../../packages/electron-utils/src/print-cups.ts',
      ),
      '@jianjingoffice/electron-utils/print-job': local(
        '../../packages/electron-utils/src/print-job.ts',
      ),
      '@jianjingoffice/electron-utils/generated-images': local(
        '../../packages/electron-utils/src/generated-images.ts',
      ),
      '@jianjingoffice/electron-utils/remote-image': local(
        '../../packages/electron-utils/src/remote-image.ts',
      ),
      '@jianjingoffice/electron-utils/safe-remote-url': local(
        '../../packages/electron-utils/src/safe-remote-url.ts',
      ),
      '@jianjingoffice/electron-utils': local('../../packages/electron-utils/src/index.ts'),
      '@jianjingoffice/ai-provider/codex-app-server': local(
        '../../packages/ai-provider/src/codex-app-server.ts',
      ),
      '@jianjingoffice/ai-provider/trace': local('../../packages/ai-provider/src/trace.ts'),
      '@jianjingoffice/ai-provider/custom-models': local(
        '../../packages/ai-provider/src/custom-models.ts',
      ),
      '@jianjingoffice/ai-provider/browser': local('../../packages/ai-provider/src/browser.ts'),
      '@jianjingoffice/ai-provider': local('../../packages/ai-provider/src/index.ts'),
      '@jianjingoffice/i18n': local('../../packages/i18n/src/index.ts'),
      '@jianjingoffice/ui/measurement': local('../../packages/ui/src/measurement.ts'),
      '@jianjingoffice/ui/view-control': local('../../packages/ui/src/view-control.ts'),
      '@jianjingoffice/ui/dark-page-color': local('../../packages/ui/src/dark-page-color.ts'),
      '@jianjingoffice/ui/fluent-icon': local('../../packages/ui/src/fluent-icon.tsx'),
      '@jianjingoffice/ui/word-glyph.css': local('../../packages/ui/src/word-glyph.css'),
      '@jianjingoffice/ui/ink-pens.css': local('../../packages/ui/src/ink-pens.css'),
      '@jianjingoffice/ui/word-glyph': local('../../packages/ui/src/word-glyph.tsx'),
      '@jianjingoffice/ui/office-glyphs': local('../../packages/ui/src/office-glyphs/index.tsx'),
      '@jianjingoffice/ui/ribbon-metrics': local('../../packages/ui/src/ribbon-metrics.ts'),
      '@jianjingoffice/ui/ribbon-group-labels': local(
        '../../packages/ui/src/strings-ribbon-groups.ts',
      ),
      '@jianjingoffice/ui/ribbon-group-fit': local('../../packages/ui/src/ribbon-group-fit.ts'),
      '@jianjingoffice/ui/ribbon-group': local('../../packages/ui/src/ribbon-group.tsx'),
      '@jianjingoffice/ui': local('../../packages/ui/src/index.ts'),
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
