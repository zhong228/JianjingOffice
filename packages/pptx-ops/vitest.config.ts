import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const here = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      // Resolve sibling sources by path (not via node_modules) so a worktree
      // whose node_modules is linked to another checkout still tests local edits.
      '@jianjingoffice/pptx-engine/table-grid': resolve(here, '../pptx-engine/src/table-grid.ts'),
      '@jianjingoffice/pptx-engine/identity': resolve(here, '../pptx-engine/src/identity.ts'),
      '@jianjingoffice/pptx-engine/background-promote': resolve(
        here,
        '../pptx-engine/src/background-promote.ts',
      ),
      '@jianjingoffice/pptx-engine/chart-subkind': resolve(
        here,
        '../pptx-engine/src/chart-subkind.ts',
      ),
      '@jianjingoffice/pptx-engine/chart-workbook': resolve(
        here,
        '../pptx-engine/src/chart-workbook.ts',
      ),
      '@jianjingoffice/pptx-engine/chart-part': resolve(here, '../pptx-engine/src/chart-part.ts'),
      '@jianjingoffice/pptx-engine/chartex-build': resolve(
        here,
        '../pptx-engine/src/chartex-build.ts',
      ),
      '@jianjingoffice/pptx-engine': resolve(here, '../pptx-engine/src/index.ts'),
      '@jianjingoffice/pptx-render': resolve(here, '../pptx-render/src/index.ts'),
      '@jianjingoffice/docx-engine/math': resolve(here, '../docx-engine/src/math.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
