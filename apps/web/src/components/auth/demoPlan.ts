import type { WallPath } from '../../types'

/**
 * A small venue, hand-authored in plan space.
 *
 * The same shape a parsed PDF produces — metres, Y-up, centred on the origin —
 * so it goes through the app's own `buildWallGeometries` rather than a bespoke
 * mesh. The sign-in page is then showing the real thing the product makes, and
 * it cannot drift from what the studio renders.
 *
 * It lives in its own file because two views draw it: the 3D scene on a wide
 * screen, and a traced SVG behind the form on a narrow one. One definition
 * means the drawing and the room can never disagree about the building.
 *
 * A hall with a ceremony alcove at its head, a lounge and a vestibule off the
 * far end, and a runner between the two.
 */
export const WALL_HEIGHT = 2.8

export const DEMO_PLAN: readonly WallPath[] = [
  {
    id: 'shell',
    height: WALL_HEIGHT,
    closed: true,
    points: [
      { x: -9, y: -5.5 },
      { x: 9, y: -5.5 },
      { x: 9, y: 5.5 },
      { x: -9, y: 5.5 },
      // The alcove, stepped out of the head wall.
      { x: -9, y: 2.5 },
      { x: -11.6, y: 2.5 },
      { x: -11.6, y: -2.5 },
      { x: -9, y: -2.5 },
    ],
  },
  // Lounge, top right.
  { id: 'lounge-a', height: WALL_HEIGHT, closed: false, points: [{ x: 4.6, y: 5.5 }, { x: 4.6, y: 1.2 }] },
  { id: 'lounge-b', height: WALL_HEIGHT, closed: false, points: [{ x: 4.6, y: 1.2 }, { x: 9, y: 1.2 }] },
  // Vestibule, bottom right.
  { id: 'entry-a', height: WALL_HEIGHT, closed: false, points: [{ x: 5.6, y: -5.5 }, { x: 5.6, y: -2.2 }] },
  { id: 'entry-b', height: WALL_HEIGHT, closed: false, points: [{ x: 5.6, y: -2.2 }, { x: 9, y: -2.2 }] },
]
