import { Box, LayoutGrid, Palette, Receipt, Ruler, Wand2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export interface NavItem {
  readonly to: string
  /** The full name, for the rail's tooltip and the accessible label. */
  readonly label: string
  /** What fits under an icon at a fifth of a phone's width. */
  readonly short: string
  readonly Icon: LucideIcon
  /** Anchor for the guided tour, so a step can point at this destination. */
  readonly tour: string
}

/**
 * Where a signed-in visitor lands when they have not asked for anywhere else:
 * after signing in, and on "/", which is the public landing page.
 *
 * It is the rail's first destination on purpose. Three places used to answer
 * this question separately — the sign-in redirect, the root route and the
 * idle prefetch — and one constant is how they stay in agreement.
 */
export const SIGNED_IN_HOME = '/visualise'

/**
 * The app's six destinations, in one place.
 *
 * The rail and the bottom bar are the same navigation drawn two ways, so a
 * route added to one and forgotten in the other is a bug waiting to happen —
 * they read this list instead of each keeping their own.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  // Visualise leads: dressing a venue photograph is what people open the app
  // to do, and the rail's first slot is the one the hand goes to.
  { to: '/visualise', label: 'Visualise', short: 'Visualise', Icon: Wand2, tour: 'nav-visualise' },
  { to: '/projects', label: 'Projects', short: 'Projects', Icon: LayoutGrid, tour: 'nav-projects' },
  { to: '/plans', label: 'Floor Plans', short: 'Plans', Icon: Ruler, tour: 'nav-plans' },
  { to: '/themes', label: 'Themes', short: 'Themes', Icon: Palette, tour: 'nav-themes' },
  { to: '/objects', label: 'Objects', short: 'Objects', Icon: Box, tour: 'nav-objects' },
  { to: '/usage', label: 'AI Usage', short: 'Usage', Icon: Receipt, tour: 'nav-usage' },
]
