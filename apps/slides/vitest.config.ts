import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const here = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  // Pin resolution to this repo's workspace sources (matches tsconfig paths)
  resolve: {
    alias: {
      // Subpath before the bare name: string aliases are prefix replacements
      '@jianjingoffice/pptx-engine/table-grid': resolve(
        here,
        '../../packages/pptx-engine/src/table-grid.ts',
      ),
      '@jianjingoffice/pptx-engine/identity': resolve(
        here,
        '../../packages/pptx-engine/src/identity.ts',
      ),
      '@jianjingoffice/pptx-engine/named-action': resolve(
        here,
        '../../packages/pptx-engine/src/named-action.ts',
      ),
      '@jianjingoffice/pptx-engine/transition-kinds': resolve(
        here,
        '../../packages/pptx-engine/src/transition-kinds.ts',
      ),
      '@jianjingoffice/pptx-engine/background-promote': resolve(
        here,
        '../../packages/pptx-engine/src/background-promote.ts',
      ),
      '@jianjingoffice/pptx-engine/chart-subkind': resolve(
        here,
        '../../packages/pptx-engine/src/chart-subkind.ts',
      ),
      '@jianjingoffice/pptx-engine/custgeom': resolve(
        here,
        '../../packages/pptx-engine/src/custgeom.ts',
      ),
      '@jianjingoffice/pptx-engine/model3d': resolve(
        here,
        '../../packages/pptx-engine/src/model3d.ts',
      ),
      '@jianjingoffice/pptx-engine/anim-presets': resolve(
        here,
        '../../packages/pptx-engine/src/anim-presets.ts',
      ),
      '@jianjingoffice/pptx-engine/anim-behaviors': resolve(
        here,
        '../../packages/pptx-engine/src/anim-behaviors.ts',
      ),
      '@jianjingoffice/pptx-engine/chart-workbook': resolve(
        here,
        '../../packages/pptx-engine/src/chart-workbook.ts',
      ),
      '@jianjingoffice/pptx-engine/chart-part': resolve(
        here,
        '../../packages/pptx-engine/src/chart-part.ts',
      ),
      '@jianjingoffice/pptx-engine/chartex-build': resolve(
        here,
        '../../packages/pptx-engine/src/chartex-build.ts',
      ),
      '@jianjingoffice/pptx-engine': resolve(here, '../../packages/pptx-engine/src/index.ts'),
      '@jianjingoffice/pptx-ops/op-docs': resolve(here, '../../packages/pptx-ops/src/op-docs.ts'),
      '@jianjingoffice/pptx-ops/font-size': resolve(
        here,
        '../../packages/pptx-ops/src/font-size.ts',
      ),
      '@jianjingoffice/pptx-ops': resolve(here, '../../packages/pptx-ops/src/index.ts'),
      '@jianjingoffice/pptx-render/preset-geometry': resolve(
        here,
        '../../packages/pptx-render/src/preset-geometry.ts',
      ),
      '@jianjingoffice/pptx-render': resolve(here, '../../packages/pptx-render/src/index.ts'),
      '@jianjingoffice/pipelines/slides/layout-audit': resolve(
        here,
        '../../packages/pipelines/src/slides/layout-audit.ts',
      ),
      '@jianjingoffice/pipelines/slides/design-parts': resolve(
        here,
        '../../packages/pipelines/src/slides/design-parts.ts',
      ),
      '@jianjingoffice/pipelines/slides/prompts': resolve(
        here,
        '../../packages/pipelines/src/slides/prompts.ts',
      ),
      '@jianjingoffice/pipelines/slides/page-patch': resolve(
        here,
        '../../packages/pipelines/src/slides/page-patch.ts',
      ),
      '@jianjingoffice/pipelines/slides/deck-style': resolve(
        here,
        '../../packages/pipelines/src/slides/deck-style.ts',
      ),
      '@jianjingoffice/pipelines/slides/font-resolve': resolve(
        here,
        '../../packages/pipelines/src/slides/font-resolve.ts',
      ),
      '@jianjingoffice/pipelines/slides/outline': resolve(
        here,
        '../../packages/pipelines/src/slides/outline.ts',
      ),
      '@jianjingoffice/pipelines/slides': resolve(
        here,
        '../../packages/pipelines/src/slides/index.ts',
      ),
      '@jianjingoffice/docx-engine/metafile': resolve(
        here,
        '../../packages/docx-engine/src/metafile.ts',
      ),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'jsdom',
    testTimeout: 20000,
  },
})
