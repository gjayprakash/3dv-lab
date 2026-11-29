import type { DecorDefinition, PlacedDecor } from '../types/venue'

/**
 * The height a dragged item slides at.
 *
 * Dragging across the ground plane would send a chandelier to the floor and a
 * wall sconce into the room. Each mount has a level it belongs to, and the
 * drag happens on a horizontal plane at that level rather than at y = 0:
 * a floor piece slides on the floor, a ceiling piece under the ceiling, and a
 * wall piece keeps the height it was hung at.
 */
export function dragPlaneY(item: PlacedDecor, definition: DecorDefinition | undefined): number {
  switch (definition?.mount) {
    case 'ceiling':
      return item.position[1]
    case 'wall':
      // Whatever height it was hung at; only the gizmo's Y handle changes it.
      return item.position[1]
    default:
      return 0
  }
}

/** How far a press must travel before it is a drag rather than a click. */
export const DRAG_DEAD_ZONE_PX = 4

/**
 * Whether a press has become a drag.
 *
 * Without a dead zone every click that selects something also nudges it by a
 * fraction of a millimetre, which is invisible until a plan is measured.
 */
export function isDrag(fromX: number, fromY: number, toX: number, toY: number): boolean {
  return Math.hypot(toX - fromX, toY - fromY) >= DRAG_DEAD_ZONE_PX
}

/** True when nothing may move this item, whatever the input. */
export function isPinned(item: PlacedDecor | undefined | null): boolean {
  return item?.locked === true
}
