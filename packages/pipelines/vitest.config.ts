import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const here = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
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
      '@jianjingoffice/pptx-engine/custgeom': resolve(here, '../pptx-engine/src/custgeom.ts'),
      '@jianjingoffice/pptx-engine': resolve(here, '../pptx-engine/src/index.ts'),
      '@jianjingoffice/pptx-render/preset-geometry': resolve(
        here,
        '../pptx-render/src/preset-geometry.ts',
      ),
      '@jianjingoffice/pptx-render': resolve(here, '../pptx-render/src/index.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
