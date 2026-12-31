import type { ReactElement } from 'react'

import appIcon from './assets/app-icon.png'

/// Thin dropdown chevron, copied from the slides ribbon's
/// RbCaret (replaces the ▾ text glyph).
export function CaretIcon(): ReactElement {
  return (
    <svg className="chev" width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5.5 9.25 12 15.75l6.5-6.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/// Quick-access Save / Undo / Redo: the suite's one copy of Docs' drawings
/// (@jianjingoffice/ui/chrome-icons), under the names this app reads them by.
export {
  IconSave as SaveIcon,
  IconUndo as UndoIcon,
  IconRedo as RedoIcon,
} from '@jianjingoffice/ui/chrome-icons'

/** Brand mark: the same calligraphy icon as the app icon, rendered from the
 * bundled app-icon.png so every surface shows one consistent brand image */
export function JianjingOfficeMark({ size = 18 }: { readonly size?: number }): ReactElement {
  return <img src={appIcon} width={size} height={size} alt="" />
}
