import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

const here = dirname(fileURLToPath(import.meta.url))

// Pin resolution to this repo's workspace sources (matches tsconfig paths;
// avoids bundling stale implementations when node_modules links point elsewhere)
const workspaceAlias = {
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
  '@jianjingoffice/pptx-engine/custgeom': resolve(
    here,
    '../../packages/pptx-engine/src/custgeom.ts',
  ),
  '@jianjingoffice/pptx-engine/background-promote': resolve(
    here,
    '../../packages/pptx-engine/src/background-promote.ts',
  ),
  '@jianjingoffice/pptx-engine/chart-subkind': resolve(
    here,
    '../../packages/pptx-engine/src/chart-subkind.ts',
  ),
  '@jianjingoffice/pptx-engine/model3d': resolve(here, '../../packages/pptx-engine/src/model3d.ts'),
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
  '@jianjingoffice/pptx-ops/font-size': resolve(here, '../../packages/pptx-ops/src/font-size.ts'),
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
  '@jianjingoffice/pipelines/slides': resolve(here, '../../packages/pipelines/src/slides/index.ts'),
  // Metafile (EMF/WMF) rasterizer shared with the docs engine (renderer-only: needs canvas)
  '@jianjingoffice/docx-engine/metafile': resolve(
    here,
    '../../packages/docx-engine/src/metafile.ts',
  ),
  '@jianjingoffice/docx-engine/math': resolve(here, '../../packages/docx-engine/src/math.ts'),
}

export default defineConfig({
  // Main process/preload must bundle @jianjingoffice/* sources (they are pulled in as TS
  // source with extensionless relative imports; externalizing them under Node
  // yields ERR_MODULE_NOT_FOUND).
  main: {
    resolve: { alias: workspaceAlias },
    // Bundle opentype.js too (the packaged app ships only out/**, so external deps are unresolvable at runtime)
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@jianjingoffice/pptx-engine',
          '@jianjingoffice/pptx-ops',
          '@jianjingoffice/pptx-render',
          '@jianjingoffice/pipelines',
          '@jianjingoffice/ai-search',
          '@jianjingoffice/file-parse',
          '@jianjingoffice/xlsx-gateway',
          '@jianjingoffice/electron-utils',
          'opentype.js',
        ],
      }),
    ],
  },
  preload: {
    // electron-utils ships raw TS source — must be bundled, not left external
    plugins: [externalizeDepsPlugin({ exclude: ['@jianjingoffice/electron-utils'] })],
  },
  renderer: {
    resolve: { alias: workspaceAlias },
    plugins: [react()],
    server: {
      port: Number(process.env.SLIDES_DEV_PORT) || 5175,
      strictPort: Boolean(process.env.SLIDES_DEV_PORT),
    },
  },
})
