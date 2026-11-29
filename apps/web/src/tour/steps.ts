import type { TourId } from '@venue/shared'

/**
 * The guided tours, as content.
 *
 * A step points at an element by its `data-tour` attribute and says one thing
 * about it. The attribute is the whole contract between the tour and the UI:
 * a component marks itself with `data-tour="save"` and never learns what the
 * tour says about it, and a step whose element is not on screen — a collapsed
 * sidebar, an empty page — is shown centred rather than skipped, so the words
 * still land.
 *
 * Two tours, one per page a newcomer arrives at: Projects, where an account
 * starts, and the Studio, where the work happens. Each runs once per account
 * and can be replayed from the rail.
 */

export type Placement = 'top' | 'right' | 'bottom' | 'left'

export interface TourStep {
  /** `data-tour` value of the element to spotlight; none for a centred card. */
  readonly target?: string
  readonly title: string
  readonly body: string
  /** Where the card sits relative to the element; falls back to what fits. */
  readonly placement?: Placement
}

export interface Tour {
  readonly id: TourId
  readonly name: string
  readonly steps: readonly TourStep[]
}

export const TOURS: Readonly<Record<TourId, Tour>> = {
  projects: {
    id: 'projects',
    name: 'Getting started',
    steps: [
      {
        title: 'Welcome to Wedding Venue Studio',
        body: 'A floor plan PDF becomes a venue you can theme, decorate and walk through. This is a two-minute tour — skip it any time, replay it from the rail.',
      },
      {
        target: 'new-project',
        title: 'Start with a project',
        body: 'Each project is one venue: its floor plan, the mood board and everything you place in the room. Create one to open the studio.',
        placement: 'bottom',
      },
      {
        target: 'nav-plans',
        title: 'Your libraries',
        body: 'Floor plans and mood boards live in libraries, so one drawing or one board can serve many weddings. Both are also reachable from inside a project.',
        placement: 'right',
      },
    ],
  },
  studio: {
    id: 'studio',
    name: 'The studio',
    steps: [
      {
        target: 'section-floor-plan',
        title: 'The floor plan',
        body: 'Choose a plan from your library or upload a vector PDF. Walls, doorways and the drawing’s scale are read from it and the room rises in 3D.',
        placement: 'right',
      },
      {
        target: 'section-mood-board',
        title: 'The mood board',
        body: 'Apply the couple’s board and its palette becomes the room’s colours. The stylist reads the board too when it dresses the room.',
        placement: 'right',
      },
      {
        target: 'view-modes',
        title: 'Orbit, Walk, Tour',
        body: 'Drag to orbit and scroll to zoom. Walk puts you at eye level — W A S D to move, C to crawl. Tour plays a flythrough you can show a client.',
        placement: 'right',
      },
      {
        target: 'section-theme',
        title: 'Theme and surfaces',
        body: 'Built-in wedding palettes until a board is applied. Surfaces paints any wall, the floor or the ceiling — pick one here or click it in the room.',
        placement: 'right',
      },
      {
        target: 'section-decorate',
        title: 'Decorate with AI',
        body: 'A preset dresses the whole room in one click. Then the stylist refines it — richer colours, more florals and light — and never removes what the preset placed. Undo is always there.',
        placement: 'right',
      },
      {
        target: 'section-decor',
        title: 'The decor library',
        body: 'Drag any piece into the room, or click it to arm it and click where it goes. Wall pieces turn to face the room; ceiling pieces hang from above.',
        placement: 'right',
      },
      {
        target: 'section-placed',
        title: 'Placed items',
        body: 'Everything in the room, in one list. Select an item here or by clicking it in the room, then move, rotate, recolour or delete it.',
        placement: 'right',
      },
      {
        target: 'save',
        title: 'Save your work',
        body: 'Save, or Cmd/Ctrl+S, keeps the project. That is the tour — the ? in the rail plays it again whenever you like.',
        placement: 'bottom',
      },
    ],
  },
}
