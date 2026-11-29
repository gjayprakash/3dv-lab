import type { ComponentType } from 'react'
import { Eye, FileText, Image, PaintBucket, Palette, Shapes, SlidersHorizontal, Sparkles } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { DecorateSection } from './DecorateSection'
import { FloorPlanSection } from './FloorPlanSection'
import { MoodBoardSection } from './MoodBoardSection'
import { ObjectLibrary } from './ObjectLibrary'
import { SceneInspector } from './SceneInspector'
import { ThemeColorPicker } from './ThemeColorPicker'
import { ThemePicker } from './ThemePicker'
import { ViewControls } from './ViewControls'

/**
 * What the studio's tools are, in one list, and how they group.
 *
 * There are two arrangements of the same panels: a rail of eight on a screen
 * wide enough to keep one open beside the room, and four groups on a phone,
 * where eight headings would be the whole screen before any control appeared.
 * Both read this list, so a panel added here appears in both and a panel
 * renamed here is renamed in both — the failure mode being avoided is a tool
 * that exists on a desktop and quietly does not on a phone.
 */

export type StudioPanelId =
  | 'floorPlan'
  | 'moodBoard'
  | 'view'
  | 'theme'
  | 'surfaces'
  | 'decorate'
  | 'decor'
  | 'placed'

export type StudioSectionId = 'plan' | 'style' | 'objects' | 'selected'

export interface StudioPanel {
  readonly id: StudioPanelId
  /** The heading the rail gives it. */
  readonly title: string
  readonly icon: LucideIcon
  readonly Component: ComponentType
  /** Counted in the rail's badge; resolved by the caller, which holds the stores. */
  readonly badge?: 'walls' | 'decor'
  /** The rail opens most panels; these start closed. */
  readonly closed?: boolean
  /** Opened when a mood board lands, which is when theming becomes worth doing. */
  readonly revealOnMoodBoard?: boolean
  readonly tourId?: string
  /** Wrapped in an error boundary under this heading; the PDF panels can throw. */
  readonly boundary?: string
  /** What to clear when that boundary is reset. */
  readonly reset?: 'plan' | 'moodBoard'
}

export interface StudioSection {
  readonly id: StudioSectionId
  readonly title: string
  readonly icon: LucideIcon
  /** In the order the phone should show them, which is not always the rail's. */
  readonly panels: readonly StudioPanelId[]
}

/** Every panel, in the order the rail has always shown them. */
export const STUDIO_PANELS: readonly StudioPanel[] = [
  {
    id: 'floorPlan',
    title: 'Floor Plan',
    icon: FileText,
    Component: FloorPlanSection,
    badge: 'walls',
    tourId: 'section-floor-plan',
    boundary: 'Floor plan failed',
    reset: 'plan',
  },
  {
    id: 'moodBoard',
    title: 'Mood Board',
    icon: Image,
    Component: MoodBoardSection,
    tourId: 'section-mood-board',
    boundary: 'Mood board failed',
    reset: 'moodBoard',
  },
  { id: 'view', title: 'View', icon: Eye, Component: ViewControls },
  { id: 'theme', title: 'Theme', icon: Palette, Component: ThemePicker, tourId: 'section-theme' },
  {
    id: 'surfaces',
    title: 'Surfaces',
    icon: PaintBucket,
    Component: ThemeColorPicker,
    closed: true,
    revealOnMoodBoard: true,
    tourId: 'section-surfaces',
  },
  {
    id: 'decorate',
    title: 'Decorate with AI',
    icon: Sparkles,
    Component: DecorateSection,
    revealOnMoodBoard: true,
    tourId: 'section-decorate',
    boundary: 'Decorate failed',
  },
  {
    id: 'decor',
    title: 'Decor',
    icon: Shapes,
    Component: ObjectLibrary,
    closed: true,
    revealOnMoodBoard: true,
    tourId: 'section-decor',
  },
  {
    id: 'placed',
    title: 'Placed Items',
    icon: SlidersHorizontal,
    Component: SceneInspector,
    badge: 'decor',
    closed: true,
    tourId: 'section-placed',
  },
]

/**
 * The same panels in four groups, for a screen that can only show one thing.
 *
 * Named for what someone is trying to do rather than for the panels inside:
 * "Style" is where you go to make the room look a certain way, whichever of
 * the three panels turns out to do it.
 */
export const STUDIO_SECTIONS: readonly StudioSection[] = [
  { id: 'plan', title: 'Floor plan', icon: FileText, panels: ['floorPlan'] },
  { id: 'style', title: 'Style', icon: Palette, panels: ['moodBoard', 'theme', 'surfaces'] },
  { id: 'objects', title: 'Objects', icon: Shapes, panels: ['decor', 'decorate'] },
  { id: 'selected', title: 'Selected', icon: SlidersHorizontal, panels: ['placed'] },
]

const BY_ID = new Map(STUDIO_PANELS.map((panel) => [panel.id, panel]))

export function panelsOf(section: StudioSection): StudioPanel[] {
  return section.panels.flatMap((id) => {
    const panel = BY_ID.get(id)
    return panel ? [panel] : []
  })
}
