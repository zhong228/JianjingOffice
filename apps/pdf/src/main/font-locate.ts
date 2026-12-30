/**
 * System font location moved to @jianjingoffice/font-metrics (shared with the docs
 * metrics pipeline); re-exported here to keep pdf-main import paths stable.
 */
export {
  findFontCovering,
  findSystemFont,
  installedFamilies,
  isTruetype,
} from '@jianjingoffice/font-metrics'
