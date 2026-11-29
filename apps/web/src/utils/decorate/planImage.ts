import type { BriefWall } from '@venue/shared'
import type { FloorCells } from './floor'

/**
 * The parsed plan, drawn for the stylist to look at.
 *
 * The model had never seen the venue. It was told the square footage, the
 * proportions and a list of room ids, and asked to lay out a wedding — which
 * is the same as asking someone to arrange a hall down the telephone. A
 * stylist looks at the plan.
 *
 * Drawn from the raster rather than from the PDF, and that is the whole
 * point: the raster is the room the expander will actually build in. A plan
 * whose parse lost a wall still looks like a venue as a page render, and the
 * model would reason about a room that is not there. Here it sees the cells,
 * the openings and the head walls exactly as the code has them — including
 * where they are wrong.
 *
 * Rooms are labelled with the ids the plan must use in `zone.room`, so the
 * picture and the JSON are talking about the same rooms.
 */

/** Longest edge of the produced image. Large enough to read the labels on. */
const SIZE = 900
const PADDING = 44
const GROUND = '#11151b'
const WALL = '#e8eef5'
const DOOR = '#ffb020'
const OUTSIDE_DOOR = '#3ddc97'
const HEAD_WALL = '#ff5f6d'

/** One flat tone per room, in the order the rooms come. Distinct at a glance, and legible under white text. */
const ROOM_TONES: readonly string[] = [
  '#2f5d8c', '#6b3f7a', '#2f7d68', '#8a5a2b', '#4a4f8c',
  '#7a3f4f', '#3f6b3f', '#7a6a2f', '#2f6b7a', '#6b2f4a',
]

export interface PlanImageOptions {
  /** The wall each room faces, by room id, outlined so the model can argue with it. */
  readonly headWalls?: ReadonlyMap<string, BriefWall>
  readonly size?: number
}

export function planAnalysisImage(
  walls: readonly BriefWall[],
  cells: FloorCells,
  options: PlanImageOptions = {},
): string | null {
  // Node has no canvas, and the offline replays and tests run there; a brief
  // without a picture is the same brief the model got before this existed.
  if (typeof document === 'undefined') return null
  const size = options.size ?? SIZE
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')

  const spanX = cells.cols * cells.size
  const spanY = cells.rows * cells.size
  if (spanX <= 0 || spanY <= 0) return null
  const scale = (size - PADDING * 2) / Math.max(spanX, spanY)
  canvas.width = Math.round(spanX * scale) + PADDING * 2
  canvas.height = Math.round(spanY * scale) + PADDING * 2
  if (!context) return null

  // Plan space is Y-up and canvas space is Y-down.
  const sx = (x: number): number => PADDING + (x - cells.minX) * scale
  const sy = (y: number): number => canvas.height - PADDING - (y - cells.minY) * scale

  context.fillStyle = GROUND
  context.fillRect(0, 0, canvas.width, canvas.height)

  // ---- each room's own floor, cell by cell -------------------------------
  const cell = cells.size * scale
  for (const [index, room] of cells.rooms.entries()) {
    context.fillStyle = ROOM_TONES[index % ROOM_TONES.length] as string
    for (let at = 0; at < room.mask.length; at++) {
      if (room.mask[at] !== 1) continue
      const i = at % cells.cols
      const j = Math.floor(at / cells.cols)
      context.fillRect(
        sx(cells.minX + i * cells.size),
        sy(cells.minY + (j + 1) * cells.size),
        Math.ceil(cell) + 1,
        Math.ceil(cell) + 1,
      )
    }
  }

  // ---- the walls, over the floor -----------------------------------------
  context.strokeStyle = WALL
  context.lineWidth = Math.max(2, scale * 0.16)
  context.lineCap = 'round'
  for (const wall of walls) {
    context.beginPath()
    context.moveTo(sx(wall.ax), sy(wall.ay))
    context.lineTo(sx(wall.bx), sy(wall.by))
    context.stroke()
  }

  // ---- the wall each room faces ------------------------------------------
  if (options.headWalls) {
    context.lineWidth = Math.max(3, scale * 0.24)
    context.strokeStyle = HEAD_WALL
    for (const wall of options.headWalls.values()) {
      context.beginPath()
      context.moveTo(sx(wall.ax), sy(wall.ay))
      context.lineTo(sx(wall.bx), sy(wall.by))
      context.stroke()
    }
  }

  // ---- the ways through --------------------------------------------------
  for (const room of cells.rooms) {
    for (const door of room.doors) {
      const outside = door.toRoomId === 'outside'
      context.fillStyle = outside ? OUTSIDE_DOOR : DOOR
      context.beginPath()
      context.arc(sx(door.x), sy(door.y), Math.max(4, scale * 0.16), 0, Math.PI * 2)
      context.fill()
      if (outside) {
        context.font = `600 ${Math.max(11, Math.round(scale * 0.34))}px sans-serif`
        context.fillText('way in', sx(door.x) + 8, sy(door.y) - 6)
      }
    }
  }

  // ---- what each room is called, and how big ------------------------------
  const label = Math.max(13, Math.round(scale * 0.42))
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  for (const room of cells.rooms) {
    const x = sx(room.centroid.x)
    const y = sy(room.centroid.y)
    context.font = `700 ${label}px sans-serif`
    // Read over any tone, without a panel that would hide the floor under it.
    context.lineWidth = 4
    context.strokeStyle = 'rgba(0,0,0,0.75)'
    context.strokeText(room.id, x, y - label * 0.55)
    context.fillStyle = '#ffffff'
    context.fillText(room.id, x, y - label * 0.55)
    context.font = `500 ${Math.round(label * 0.8)}px sans-serif`
    context.strokeText(`${Math.round(room.areaM2)} m²`, x, y + label * 0.55)
    context.fillText(`${Math.round(room.areaM2)} m²`, x, y + label * 0.55)
  }

  // JPEG: this is a photograph of flat tones going to a vision model, and a
  // lossless PNG of a 900 px canvas is several times the bytes for no gain in
  // what can be read off it.
  return canvas.toDataURL('image/jpeg', 0.9)
}
