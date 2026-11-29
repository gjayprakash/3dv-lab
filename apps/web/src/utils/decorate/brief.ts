import type {
  BriefBoardObject,
  BriefRoom,
  BriefWall,
  DecorCatalogueEntry,
  DecorCategory,
  DecorateLayout,
  DecorationPlan,
  MoodBoardObjectSummary,
  RoomBrief,
  RoomType,
} from '@venue/shared'
import { MAX_BOARD_OBJECTS } from '@venue/shared'
import type { WallPath } from '../../types'
import type { DecorDefinition, Swatch } from '../../types/venue'
import type { PlanBounds } from '../wallGeometry'
import { slotsOf, suggestDecorFromText } from '../decorCatalog'
import { distanceToSegment, findSpawn, nearestHit, segmentsOf } from '../spawn'
import { rasterizeFloor, roomView, type RoomCells } from './floor'
import { roomHeadFrontage } from './expand'
import { planAnalysisImage } from './planImage'

/**
 * Everything the model is allowed to know about the room, derived on the
 * client.
 *
 * The brief is deliberately a *description* rather than the plan itself: wall
 * segments, the open axis Walk mode already computes, the largest clear
 * rectangle, the palette, the catalogue. That is what a stylist would take in
 * from a floor plan before choosing a layout, and it is small enough to send
 * on every request. Nothing in it is a coordinate the model is asked to
 * return; the expander reads the same brief to place what the model chose.
 */

/** Samples per axis when growing the open rectangle; matches `spawn.ts`. */
const GRID = 28
/** A cell is open if no wall passes closer than this, in metres. */
const CELL_CLEARANCE = 0.35
/** Rays that miss every wall are capped here rather than left infinite. */
const MAX_RAY = 200

/** Each straight piece of each wall run, with an id the plan can name. */
function briefWalls(wallPaths: readonly WallPath[]): BriefWall[] {
  const out: BriefWall[] = []
  for (const path of wallPaths) {
    const count = path.points.length
    const limit = path.closed ? count : count - 1
    for (let index = 0; index < limit; index++) {
      const a = path.points[index]
      const b = path.points[(index + 1) % count]
      if (a && b) out.push({ id: `${path.id}#${index}`, ax: a.x, ay: a.y, bx: b.x, by: b.y })
    }
  }
  return out
}

/**
 * The largest axis-aligned open rectangle around the spawn point.
 *
 * Grown one grid column or row at a time from the spawn's cell, each side
 * independently, until the next strip would contain a cell within
 * `CELL_CLEARANCE` of a wall. Coarse, and not the true maximum rectangle, but
 * it is the space a stylist would call "the room" — and it is the same grid
 * the spawn was found on, so the two agree.
 */
function openRectangle(
  wallPaths: readonly WallPath[],
  bounds: PlanBounds,
  spawnX: number,
  spawnY: number,
): RoomBrief['openRect'] {
  const segments = segmentsOf(wallPaths)
  const minX = bounds.minX
  const minY = -bounds.maxZ
  const cellW = bounds.width / GRID
  const cellD = bounds.depth / GRID

  const open = (i: number, j: number): boolean => {
    if (i < 0 || j < 0 || i >= GRID || j >= GRID) return false
    const x = minX + (i + 0.5) * cellW
    const y = minY + (j + 0.5) * cellD
    for (const segment of segments) {
      if (distanceToSegment(x, y, segment) < CELL_CLEARANCE) return false
    }
    return true
  }

  let left = Math.min(GRID - 1, Math.max(0, Math.floor((spawnX - minX) / cellW)))
  let right = left
  let bottom = Math.min(GRID - 1, Math.max(0, Math.floor((spawnY - minY) / cellD)))
  let top = bottom

  const column = (i: number): boolean => {
    for (let j = bottom; j <= top; j++) if (!open(i, j)) return false
    return true
  }
  const row = (j: number): boolean => {
    for (let i = left; i <= right; i++) if (!open(i, j)) return false
    return true
  }

  let grew = true
  while (grew) {
    grew = false
    if (column(left - 1)) {
      left -= 1
      grew = true
    }
    if (column(right + 1)) {
      right += 1
      grew = true
    }
    if (row(bottom - 1)) {
      bottom -= 1
      grew = true
    }
    if (row(top + 1)) {
      top += 1
      grew = true
    }
  }

  return {
    x: minX + left * cellW,
    y: minY + bottom * cellD,
    width: (right - left + 1) * cellW,
    depth: (top - bottom + 1) * cellD,
  }
}

/**
 * Most catalogue pieces one request carries.
 *
 * The whole catalogue went on every call when there were twenty-four items.
 * At a hundred and six, plus a couple's own uploads, it is the largest thing
 * in the payload — but a model that reasons over a million tokens of context
 * is not the model that chose worse for reading a long list, and every piece
 * it cannot see is a piece it cannot choose. So the cut is loose now: it
 * exists to keep an unbounded pile of uploads from crowding out the
 * catalogue, not to protect the model from breadth.
 */
export const CATALOGUE_LIMIT = 90

/**
 * Which categories each layout leans on, most wanted first.
 *
 * Used as a round-robin order rather than a filter: a ceremony still gets
 * tables and a reception still gets structures, but the pieces a ceremony is
 * actually made of are drawn first and are the ones that survive the cap.
 */
const LAYOUT_CATEGORIES: Readonly<Record<DecorateLayout, readonly DecorCategory[]>> = {
  ceremony: ['structures', 'florals', 'seating', 'flooring', 'drapery', 'lighting', 'greenery', 'props', 'tables', 'stations', 'other'],
  reception: ['tables', 'seating', 'florals', 'flooring', 'drapery', 'lighting', 'stations', 'greenery', 'props', 'structures', 'other'],
  cocktail: ['stations', 'tables', 'seating', 'lighting', 'flooring', 'drapery', 'florals', 'greenery', 'props', 'structures', 'other'],
  'ceremony-reception': ['structures', 'tables', 'seating', 'florals', 'flooring', 'drapery', 'lighting', 'stations', 'greenery', 'props', 'other'],
}

/** Every decor id a plan names, whatever field it names it in. */
function idsNamedBy(plan: DecorationPlan | null | undefined): Set<string> {
  const out = new Set<string>()
  for (const zone of plan?.zones ?? []) {
    for (const id of [zone.decorId, zone.companionDecorId, zone.centerpieceDecorId]) {
      if (typeof id === 'string' && id !== '') out.add(id)
    }
  }
  return out
}

/** What a slimming pass left out, so a missing id can be told from a hallucinated one. */
export interface CatalogueCut {
  readonly sent: number
  readonly dropped: number
  readonly droppedIds: readonly string[]
}

/**
 * The pieces this request is about.
 *
 * Three things are never dropped: what the plan being refined already uses —
 * losing one would quietly delete furniture from the room — the couple's own
 * uploads, which they went to the trouble of adding, and whatever the mood
 * board's own words point at. The rest is filled in by category in the
 * layout's order, a piece at a time from each in turn, so the cap thins every
 * category evenly instead of spending itself on whichever happens to be
 * biggest.
 */
export function selectCatalogue(
  catalogue: readonly DecorDefinition[],
  options: {
    readonly layout?: DecorateLayout
    readonly base?: DecorationPlan | null
    readonly boardText?: string
    readonly limit?: number
  } = {},
): { entries: DecorDefinition[]; cut: CatalogueCut } {
  const limit = options.limit ?? CATALOGUE_LIMIT
  const keep = idsNamedBy(options.base)
  // A piece marked `manualOnly` is never offered to the stylist and never
  // reached for by a preset: it stays in the library for somebody to place
  // deliberately. One already standing in the room survives the cut — a plan
  // that named it is a decision somebody made, and refining a room must not
  // quietly delete their work.
  catalogue = catalogue.filter((item) => item.manualOnly !== true || keep.has(item.id))
  for (const item of catalogue) if (item.ownerId !== null) keep.add(item.id)
  if (options.boardText) for (const id of suggestDecorFromText(catalogue, options.boardText)) keep.add(id)

  const chosen: DecorDefinition[] = []
  const taken = new Set<string>()
  for (const item of catalogue) {
    if (!keep.has(item.id) || taken.has(item.id)) continue
    chosen.push(item)
    taken.add(item.id)
  }

  const order = LAYOUT_CATEGORIES[options.layout ?? 'reception']
  const queues = new Map<DecorCategory, DecorDefinition[]>(order.map((category) => [category, []]))
  const spare: DecorDefinition[] = []
  for (const item of catalogue) {
    if (taken.has(item.id)) continue
    const queue = queues.get(item.category)
    if (queue) queue.push(item)
    else spare.push(item)
  }
  let moved = true
  while (chosen.length < limit && moved) {
    moved = false
    for (const category of order) {
      if (chosen.length >= limit) break
      const next = queues.get(category)?.shift()
      if (!next) continue
      chosen.push(next)
      taken.add(next.id)
      moved = true
    }
  }
  for (const item of spare) {
    if (chosen.length >= limit) break
    chosen.push(item)
    taken.add(item.id)
  }

  const droppedIds = catalogue.filter((item) => !taken.has(item.id)).map((item) => item.id)
  return { entries: chosen, cut: { sent: chosen.length, dropped: droppedIds.length, droppedIds } }
}

/** The catalogue as the planner sees it: what a piece is, not how it is drawn. */
export function catalogueEntries(definitions: readonly DecorDefinition[]): DecorCatalogueEntry[] {
  return definitions.map((definition) => ({
    id: definition.id,
    name: definition.name,
    category: definition.category,
    mount: definition.mount,
    footprint: [definition.footprint[0], definition.footprint[1]],
    height: definition.height,
    keywords: [...definition.keywords],
    ...(definition.description ? { description: definition.description } : {}),
    ...(definition.shape ? { shape: definition.shape } : {}),
    slots: [...slotsOf(definition)],
    emitsLight: definition.emitsLight === true,
  }))
}

/**
 * Each room in the words the model reads.
 *
 * Rounded, because a stylist choosing what a room is for does not need its
 * area to the square centimetre, and every digit is a token.
 */
function briefRooms(
  rooms: readonly RoomCells[],
  typed: ReadonlyMap<string, { readonly type: RoomType; readonly name: string }>,
): BriefRoom[] {
  return rooms.map((room, index) => {
    const known = typed.get(room.id)
    const widthM = room.bounds.maxX - room.bounds.minX
    const depthM = room.bounds.maxY - room.bounds.minY
    const longest = Math.max(widthM, depthM)
    const shortest = Math.max(0.5, Math.min(widthM, depthM))
    return {
      id: room.id,
      areaM2: Math.round(room.areaM2),
      widthM: Math.round(widthM * 10) / 10,
      depthM: Math.round(depthM * 10) / 10,
      aspect: Math.round((longest / shortest) * 10) / 10,
      isMain: index === 0,
      connectsTo: [...new Set(room.doors.map((door) => door.toRoomId))].sort(),
      widestDoorM: Math.round(Math.max(0, ...room.doors.map((door) => door.widthM)) * 10) / 10,
      ...(known ? { type: known.type, name: known.name } : {}),
    }
  })
}

/**
 * What the board shows, as the stylist reads it.
 *
 * A spec sheet of one piece says more than an in-situ render, so those come
 * first; a label seen on four pages is still one piece, so they are
 * deduplicated; and the list is capped, because past a point a list of labels
 * is noise rather than a brief.
 */
export function boardObjectsFromScan(objects: readonly MoodBoardObjectSummary[]): BriefBoardObject[] {
  const seen = new Set<string>()
  const out: BriefBoardObject[] = []
  for (const object of [...objects].sort((a, b) => Number(b.kind === 'item') - Number(a.kind === 'item'))) {
    const key = object.label.trim().toLowerCase()
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    out.push({
      label: object.label,
      category: object.category,
      mount: object.mount,
      colors: [...object.colors],
      note: object.note,
    })
    if (out.length >= MAX_BOARD_OBJECTS) break
  }
  return out
}

/** What a request knows beyond the room itself. */
export interface BriefOptions {
  /** The layout being asked for; decides which catalogue pieces are worth sending. */
  readonly layout?: DecorateLayout
  /** The plan already dressing the room. Every piece it names is kept in the catalogue. */
  readonly base?: DecorationPlan | null
  /** What the board's scan read off it, already trimmed to what the model should see. */
  readonly boardObjects?: readonly BriefBoardObject[]
  /** Called with what the catalogue cut left out, for the log. */
  readonly onCatalogueCut?: (cut: CatalogueCut) => void
  /** What the venue analysis called each room, keyed by this raster's room ids. */
  readonly roomTypes?: ReadonlyMap<string, { readonly type: RoomType; readonly name: string }>
}

export function buildRoomBrief(
  wallPaths: readonly WallPath[],
  bounds: PlanBounds,
  swatches: readonly Swatch[],
  preview: string | null,
  catalogue: readonly DecorDefinition[],
  options: BriefOptions = {},
): RoomBrief {
  const spawn = findSpawn(wallPaths, bounds)
  const x = spawn.position[0]
  const y = -spawn.position[2]

  // The yaw came from `yawToward(dx, dy) = atan2(-dx, dy)`, so it inverts to this.
  const dx = -Math.sin(spawn.yaw)
  const dy = Math.cos(spawn.yaw)
  const segments = segmentsOf(wallPaths)
  const ahead = Math.min(MAX_RAY, nearestHit(x, y, dx, dy, segments))
  const behind = Math.min(MAX_RAY, nearestHit(x, y, -dx, -dy, segments))

  const boardObjects = (options.boardObjects ?? []).slice(0, MAX_BOARD_OBJECTS)
  // The board's own words, so a piece it names by label is never cut.
  const boardText = boardObjects.map((object) => `${object.label} ${object.note ?? ''}`).join(' ')
  const { entries: sent, cut } = selectCatalogue(catalogue, {
    ...(options.layout ? { layout: options.layout } : {}),
    base: options.base ?? null,
    boardText,
  })
  options.onCatalogueCut?.(cut)

  const walls = briefWalls(wallPaths)
  // The main room as the expander will see it, so the words the model reads
  // describe the floor the furniture will actually stand on.
  const cells = rasterizeFloor(
    walls,
    { minX: bounds.minX, maxX: bounds.maxX, minY: -bounds.maxZ, maxY: -bounds.minZ },
    x,
    y,
  )
  const box = cells.mainBounds

  // The wall each room faces, drawn on the plan so the model can disagree with
  // it — it sees the whole room and the code only sees the longest clear run.
  const headWalls = new Map<string, BriefWall>()
  for (const room of cells.rooms) {
    const head = roomHeadFrontage(room, roomView(cells, room), walls)
    if (head) headWalls.set(room.id, head)
  }

  return {
    bounds: { minX: bounds.minX, maxX: bounds.maxX, minZ: bounds.minZ, maxZ: bounds.maxZ },
    walls,
    axis: { x, y, yaw: spawn.yaw, length: ahead + behind },
    openRect: openRectangle(wallPaths, bounds, x, y),
    palette: swatches.map((swatch) => ({ hex: swatch.hex, weight: swatch.weight })),
    moodBoardImage: preview,
    planImage: planAnalysisImage(walls, cells, { headWalls }),
    catalogue: catalogueEntries(sent),
    boardObjects,
    rooms: briefRooms(cells.rooms, options.roomTypes ?? new Map()),
    summary: {
      areaM2: Math.round(cells.mainCount * cells.size * cells.size),
      widthM: Math.round((box ? box.maxX - box.minX : bounds.width) * 10) / 10,
      depthM: Math.round((box ? box.maxY - box.minY : bounds.depth) * 10) / 10,
      sideRooms: Math.max(0, cells.rooms.length - 1),
    },
  }
}
