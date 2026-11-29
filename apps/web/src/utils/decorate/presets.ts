import type {
  BriefRoom,
  DecorateDensity,
  DecorateLayout,
  DecorationPlan,
  RoomType,
  VenueAnalysis,
  Zone,
  ZoneColors,
} from '@venue/shared'
import { NEAR_BLACK, WEDDING_COLOURS, noBlack, relativeLuminance } from '@venue/shared'

/**
 * The presets: complete Indian-wedding dressings that need no model.
 *
 * One click applies one, instantly and deterministically, and that is the
 * room. "Decorate with AI" then refines whatever preset is in the room — the
 * model recolours and adds layers, and the client keeps every zone the preset
 * placed — so the stylist can only ever make a preset richer. If the model
 * call fails, the preset simply stays.
 *
 * Each preset is a full dressing of its layout in the couple's palette: a
 * stage with a backdrop, a mandap or an arch, tables in cloth with overlays
 * and centrepieces, drapes and marigold garlands clothing the walls, a lit
 * ceiling. Counts are left to the room — `count` unset — so the same preset
 * seats a hall of twenty tables and a chapel of six; density decides how full
 * each gets. Frames, rods and pillars are always gold, and nothing is black.
 */

export type PresetId =
  | 'royal-mandap'
  | 'grand-reception'
  | 'sangeet-night'
  | 'vows-and-feast'
  | 'full-celebration'

/**
 * What a room off the main one is for.
 *
 * `RoomType` rather than a vocabulary of its own: the venue analysis already
 * types every room of the plan for the tour, and two words for one idea is
 * how the two drift apart. When there is no analysis the types are read off
 * the room graph instead — the biggest room off the hall is where everyone
 * eats, the next is where they drink, anything long and thin or barely a room
 * is a way through, and whatever is left is planted and given somewhere to
 * sit — so a preset still answers instantly with no network.
 */

/** A room narrower than this against its length is a corridor, not a room. */
const CORRIDOR_ASPECT = 2.5
/** Below this many square metres a room is a lobby, whatever its shape. */
const SMALL_ROOM_M2 = 12
/**
 * Placeable floor a room needs before a dinner can really be laid in it.
 * Below this a long table has nowhere to stand and the guests would have been
 * better off in the hall.
 */
const SEATS_A_DINNER_M2 = 20

export interface Preset {
  readonly id: PresetId
  readonly name: string
  readonly tagline: string
  readonly layout: DecorateLayout
}

export const PRESETS: readonly Preset[] = [
  {
    id: 'royal-mandap',
    name: 'Royal Mandap',
    tagline: 'A mandap on the stage, a marigold aisle, rows of dressed chairs.',
    layout: 'ceremony',
  },
  {
    id: 'grand-reception',
    name: 'Grand Reception',
    tagline: 'Draped walls, a dance floor, banquet tables in cloth and gold.',
    layout: 'reception',
  },
  {
    id: 'sangeet-night',
    name: 'Sangeet Night',
    tagline: 'A dance floor, cocktail tables, lounges, a canopy of lights.',
    layout: 'cocktail',
  },
  {
    id: 'vows-and-feast',
    name: 'Vows & Feast',
    tagline: 'The ceremony at the head of the hall, the feast behind it.',
    layout: 'ceremony-reception',
  },
  {
    id: 'full-celebration',
    name: 'Full Celebration',
    tagline: 'Every room of the venue dressed — ceremony, dinner, bar, lounge and the walk in.',
    layout: 'ceremony-reception',
  },
]

export function presetById(id: PresetId): Preset {
  return PRESETS.find((preset) => preset.id === id) ?? (PRESETS[1] as Preset)
}

/** The preset that dresses a layout, for callers that think in layouts. */
export function presetFor(layout: DecorateLayout): Preset {
  return PRESETS.find((preset) => preset.layout === layout) ?? (PRESETS[1] as Preset)
}

interface PaletteRoles {
  /** A warm mid tone: never near-black, which reads as a hole in the render. */
  readonly floor: string
  /** Lightest swatch, for the ceiling and the cloths. */
  readonly light: string
  /** Second-lightest, for walls. */
  readonly wall: string
  /** The richest swatch: blooms, sashes, overlays, drapes and the focal wall. */
  readonly accent: string
  /** Gold, for every frame, rod and pillar. */
  readonly gold: string
}

/** Floors and walls lighter than this are neutrals; the accent is never one of them. */
const NEUTRAL_LUMINANCE = 0.6

function chroma(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16)
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return Math.max(r, g, b) - Math.min(r, g, b)
}

/**
 * Casts the palette into roles for an Indian wedding.
 *
 * The board's most saturated swatch is the accent — a couple who bring a
 * magenta board get magenta blooms, not red — and its lightest swatches are
 * the cloths and walls. Frames are gold whatever the board says, and any role
 * the board cannot fill without going near-black takes the wedding colour.
 */
export function paletteRoles(palette: readonly { readonly hex: string }[]): PaletteRoles {
  const hexes = palette
    .map((swatch) => swatch.hex.toLowerCase())
    .filter((hex) => /^#[0-9a-f]{6}$/.test(hex) && relativeLuminance(hex) >= NEAR_BLACK)
  const byLight = hexes.slice().sort((a, b) => relativeLuminance(a) - relativeLuminance(b))

  const accent =
    hexes.filter((hex) => chroma(hex) >= 40).reduce<string | null>(
      (best, hex) => (best === null || chroma(hex) > chroma(best) ? hex : best),
      null,
    ) ?? WEDDING_COLOURS.red
  const neutrals = byLight.filter((hex) => hex !== accent)
  const light = neutrals.find((hex) => relativeLuminance(hex) >= 0.75) ?? neutrals[neutrals.length - 1] ?? WEDDING_COLOURS.ivory
  const wall =
    neutrals.filter((hex) => hex !== light && relativeLuminance(hex) >= NEUTRAL_LUMINANCE).pop() ??
    WEDDING_COLOURS.cream
  const floor =
    neutrals.find(
      (hex) => hex !== light && hex !== wall && relativeLuminance(hex) >= 0.28 && relativeLuminance(hex) < NEUTRAL_LUMINANCE,
    ) ?? WEDDING_COLOURS.cream

  return {
    floor: noBlack(floor, 'floor'),
    light: noBlack(light, 'ceiling'),
    wall: noBlack(wall, 'wall'),
    accent: noBlack(accent, 'accent'),
    gold: WEDDING_COLOURS.gold,
  }
}

/** Counts only where a preset must hold a zone back; everything else fills. */
const HOLD: Readonly<Record<DecorateDensity, { readonly uplights: number; readonly candelabra: number; readonly accents: number }>> = {
  minimal: { uplights: 2, candelabra: 2, accents: 1 },
  balanced: { uplights: 4, candelabra: 4, accents: 2 },
  lavish: { uplights: 6, candelabra: 6, accents: 2 },
}

/**
 * Which role each room off the main one takes, by size and shape.
 *
 * Deterministic, because a preset answers instantly and the same plan must
 * come out of the same floor plan every time. `rooms` is the brief's own
 * list, main first and the rest by descending area, so the order is already
 * the order of importance.
 */
export function assignRoomRoles(
  rooms: readonly BriefRoom[],
  layout: DecorateLayout,
): Map<string, RoomType> {
  const roles = new Map<string, RoomType>()
  // A hall that seats the dinner too does not need a dining room.
  const seatsElsewhere = layout === 'reception' || layout === 'ceremony-reception'
  let major = 0
  // A venue arrives through one room; the rest of its corridors are corridors.
  let arrival = false
  for (const room of rooms) {
    if (room.isMain) continue
    if (room.aspect > CORRIDOR_ASPECT || room.areaM2 < SMALL_ROOM_M2) {
      roles.set(room.id, arrival ? 'circulation' : 'entrance')
      arrival = true
      continue
    }
    major += 1
    if (major === 1) roles.set(room.id, seatsElsewhere ? 'dining' : 'lounge')
    else if (major === 2) roles.set(room.id, 'bar')
    else roles.set(room.id, 'other')
  }
  return roles
}

/**
 * What each room is for, from the analysis when there is one.
 *
 * The analysis types the plan's own rooms, which are not the rooms the
 * decorate raster found — one segmentation may merge two of the other's, and
 * the ids come from different places. They are matched by where they are: a
 * room of the analysis belongs to whichever decorate room its middle stands
 * in, and where several land in one, the one the analysis thought most
 * important names it.
 */
export function roomTypesFrom(
  rooms: readonly BriefRoom[],
  layout: DecorateLayout,
  analysis: VenueAnalysis | null,
  /** Which decorate room one of the analysis's rooms stands in; null when none. */
  locate?: (analysisRoomId: string) => string | null,
): Map<string, RoomType> {
  const guessed = assignRoomRoles(rooms, layout)
  if (!analysis || analysis.rooms.length === 0 || !locate) return guessed

  const best = new Map<string, { type: RoomType; importance: number }>()
  for (const room of analysis.rooms) {
    const here = locate(room.id)
    if (here === null) continue
    const held = best.get(here)
    if (!held || room.importance > held.importance) best.set(here, { type: room.type, importance: room.importance })
  }
  if (best.size === 0) return guessed

  const typed = new Map<string, RoomType>()
  for (const room of rooms) {
    const found = best.get(room.id)
    if (room.isMain) {
      // The main room's own zones are the preset's; only a side room takes a
      // role template. Its type is still recorded, for the stylist to read.
      if (found) typed.set(room.id, found.type)
      continue
    }
    typed.set(room.id, found ? found.type : (guessed.get(room.id) ?? 'other'))
  }
  return typed
}

export function presetPlan(
  id: PresetId,
  density: DecorateDensity,
  palette: readonly { readonly hex: string; readonly weight: number }[],
  rooms: readonly BriefRoom[] = [],
  /** What the venue analysis concluded, when one has been fetched for this plan. */
  analysis?: VenueAnalysis | null,
  /** Which decorate room each analysed room stands in; see `roomTypesFrom`. */
  locate?: (analysisRoomId: string) => string | null,
): DecorationPlan {
  const preset = presetById(id)
  const roles = paletteRoles(palette)
  const hold = HOLD[density]
  const lavish = density === 'lavish'
  const sparse = density === 'minimal'
  const { marigold, leaf } = WEDDING_COLOURS

  // Cloths: ivory with an overlay in the accent, or — lavish — the accent
  // itself under a gold overlay. Chairs and centrepieces share the table's
  // colours, so a sash is an overlay and a bloom is an overlay too.
  const linen: ZoneColors = lavish
    ? { fabricColor: roles.accent, frameColor: roles.gold, accentColor: roles.gold }
    : { fabricColor: roles.light, frameColor: roles.gold, accentColor: roles.accent }
  const chair: ZoneColors = { fabricColor: roles.light, frameColor: roles.gold, accentColor: roles.accent }
  const floral: ZoneColors = { fabricColor: leaf, frameColor: roles.gold, accentColor: roles.accent }
  const glow: ZoneColors = { fabricColor: roles.light, frameColor: roles.gold, accentColor: roles.light }
  const warmGlow: ZoneColors = { fabricColor: roles.light, frameColor: roles.gold, accentColor: marigold }
  // Two-tone drapes: the expander hangs every other panel swapped.
  const drape: ZoneColors = { fabricColor: roles.accent, frameColor: roles.gold, accentColor: roles.gold }
  const garland: ZoneColors = { fabricColor: roles.accent, frameColor: roles.gold, accentColor: marigold }
  const canopy: ZoneColors = { fabricColor: roles.light, frameColor: roles.gold, accentColor: roles.accent }
  const dance: ZoneColors = { fabricColor: roles.light, frameColor: roles.gold, accentColor: roles.gold }
  const runner: ZoneColors = { fabricColor: roles.accent, frameColor: marigold, accentColor: roles.gold }
  const riser: ZoneColors = { fabricColor: roles.accent, frameColor: roles.floor, accentColor: roles.gold }

  const stageDraped: Zone = { type: 'stage', decorId: 'stage-riser', companionDecorId: 'drape-panel', colors: riser }
  const stageFlowered: Zone = { type: 'stage', decorId: 'stage-riser', companionDecorId: 'flower-wall', colors: riser }
  const mandap: Zone = { type: 'focal', decorId: 'mandap', colors: canopy }
  const aisle: Zone = { type: 'aisle', decorId: 'aisle-runner', colors: runner }
  const rows: Zone = { type: 'rows', decorId: 'folding-chair', colors: chair }
  const danceFloor: Zone = { type: 'danceFloor', decorId: 'dance-floor', colors: dance }
  const banquet: Zone = {
    type: 'tableGrid',
    decorId: 'round-table',
    companionDecorId: 'folding-chair',
    centerpieceDecorId: 'centerpiece',
    colors: linen,
  }
  const cocktail: Zone = {
    type: 'tableGrid',
    decorId: 'cocktail-table',
    colors: { fabricColor: roles.accent, frameColor: roles.gold, accentColor: marigold },
  }
  const pedestals: Zone = { type: 'perimeter', decorId: 'pedestal-arrangement', colors: floral }
  const drapes: Zone = { type: 'perimeter', decorId: 'drape-panel', colors: drape }
  const garlands: Zone = { type: 'perimeter', decorId: 'marigold-garland', colors: garland }
  const uplights: Zone = { type: 'perimeter', decorId: 'uplight', count: hold.uplights, colors: warmGlow, lightIntensity: 0.9 }
  const candelabra: Zone = { type: 'perimeter', decorId: 'candelabra', count: hold.candelabra, colors: glow, lightIntensity: 0.8 }
  const chandeliers: Zone = { type: 'ceilingGrid', decorId: 'chandelier', colors: glow, lightIntensity: 1.5 }
  const stringLights: Zone = { type: 'ceilingGrid', decorId: 'string-lights', colors: warmGlow }
  const ceilingDrapes: Zone = { type: 'ceilingGrid', decorId: 'ceiling-drape', colors: { fabricColor: roles.light, frameColor: roles.gold, accentColor: marigold } }
  // Several groups, not one: a cocktail room is somewhere to stand and sit
  // in pockets, and `lounge` is the single corner group.
  const lounge: Zone = { type: 'loungeCluster', decorId: 'lounge-sofa', colors: { fabricColor: roles.accent, frameColor: roles.gold, accentColor: roles.gold } }
  const entrance: Zone = { type: 'accent', decorId: 'pedestal-arrangement', anchor: 'entrance', colors: floral }
  const corners = Array.from(
    { length: hold.accents },
    (): Zone => ({ type: 'accent', decorId: 'candelabra', anchor: 'corner', colors: glow, lightIntensity: 0.8 }),
  )

  // The way in, and the walk from it — every preset dresses these now, because
  // a guest arrives before they see the stage.
  const arrival: Zone = { type: 'entrance', decorId: 'entrance-gate', companionDecorId: 'welcome-signage-easel', colors: floral }
  const path: Zone = { type: 'walkway', decorId: 'red-carpet-entry', companionDecorId: 'moroccan-lantern', colors: runner }
  const band: Zone = { type: 'musicStage', decorId: 'stage-riser', companionDecorId: 'dhol-drum', colors: riser }
  /**
   * No greenery zone anywhere below, deliberately.
   *
   * Every plant in the catalogue is marked `manualOnly`: the palm, the banana
   * pair, the olive planter, the topiary, the hedge panel and the moss runner
   * all read as green blobs from the angle a venue is looked at, and a room
   * with two of them in it looked worse than the same room with nothing.
   * Empty floor is the better answer until there are plants worth standing on
   * it.
   *
   * To bring it back: drop `manualOnly` from a plant in `decor-defaults.ts`,
   * re-seed, and add a zone here naming it. A zone naming a withheld piece
   * would place nothing and say nothing, which is worse than not asking.
   */
  const feast: Zone = {
    type: 'dining',
    decorId: 'long-banquet-table',
    companionDecorId: 'cross-back-chair',
    centerpieceDecorId: 'bud-vase-cluster',
    colors: linen,
  }
  const drinks: Zone = { type: 'bar', decorId: 'bar-counter', companionDecorId: 'bar-stool', colors: riser }
  const buffet: Zone = { type: 'buffet', decorId: 'live-food-counter', companionDecorId: 'dessert-wall', colors: linen }
  const photos: Zone = { type: 'photoOp', decorId: 'flower-wall', companionDecorId: 'moroccan-lantern', colors: floral }

  /**
   * What each kind of room is dressed with. One table rather than a run of
   * branches, so what a venue ends up looking like can be read in one place.
   *
   * The pieces named here are the hero of each room — the long table, the
   * counter, the gate. Everything they need around them is found in the
   * catalogue by what it is, in the expanders: a dining zone finds its own
   * chairs, a bar its own stools and back shelf, an entrance its own florals
   * and lanterns. Nothing here reaches for a slug it does not need to.
   */
  const ROLE_ZONES: Readonly<Record<RoomType, readonly Zone[]>> = {
    ceremony: [stageDraped, mandap, aisle, rows, drapes, pedestals, chandeliers],
    reception: [stageFlowered, danceFloor, banquet, drapes, garlands, chandeliers, ...(sparse ? [] : [uplights])],
    dining: [feast, buffet, drapes, garlands, chandeliers],
    lounge: [lounge, drapes, candelabra, pedestals],
    bar: [drinks, lounge, drapes, candelabra],
    entrance: [arrival, path, drapes, pedestals],
    circulation: [path, drapes, garlands, ...(sparse ? [] : [candelabra])],
    // A dressed kitchen is worse than an undressed one.
    service: [],
    // Cloth on the walls here too. `other` is what a room falls back to when
    // nothing has said what it is for, and on a twelve-room plan that is most
    // of the venue: seven rooms came out with a sofa, a few palms and bare
    // white plaster, which reads as a house someone has moved out of rather
    // than a wedding. Clothing a wall is the cheapest thing that makes a room
    // look dressed, and it is the one thing the house style asks for
    // everywhere.
    other: [lounge, drapes, garlands, pedestals, ...(sparse ? [] : [candelabra, chandeliers])],
  }

  // The walls are clothed at every density — that is what makes it a wedding;
  // sparse rooms lose the layers over the cloth, lavish ones get every layer.
  const mainZones: Readonly<Record<PresetId, Zone[]>> = {
    'royal-mandap': [
      stageDraped, mandap, aisle, rows, drapes, garlands, pedestals,
      ...(sparse ? [] : [uplights]), chandeliers, ...(lavish ? [ceilingDrapes] : []),
    ],
    'grand-reception': [
      stageFlowered, danceFloor, banquet, drapes, garlands, pedestals,
      ...(sparse ? [] : [uplights]), chandeliers, ...(lavish ? [stringLights] : []), entrance, ...corners,
    ],
    'sangeet-night': [
      danceFloor, cocktail, lounge, drapes, garlands, candelabra, stringLights, ...(lavish ? [chandeliers] : []),
    ],
    'vows-and-feast': [
      stageDraped, mandap, aisle, rows, banquet, drapes, garlands, pedestals,
      ...(sparse ? [] : [uplights]), chandeliers, ...(lavish ? [stringLights] : []),
    ],
    'full-celebration': [
      stageFlowered, mandap, aisle, rows, danceFloor, drapes, garlands, pedestals,
      ...(sparse ? [] : [uplights]), chandeliers, ...(lavish ? [stringLights] : []), photos, ...corners,
    ],
  }
  // The sangeet has a band; every preset has a way in, unless a side room is
  // the vestibule and takes it instead.
  const extras: Readonly<Partial<Record<PresetId, Zone[]>>> = { 'sangeet-night': [band] }

  const byRoom = roomTypesFrom(rooms, preset.layout, analysis ?? null, locate)
  // A venue with a room to arrive through dresses that rather than the hall.
  const hasVestibule = [...byRoom.values()].includes('entrance')
  const main: Zone[] = [
    ...(mainZones[id] ?? []),
    ...(extras[id] ?? []),
    // A venue with a room to arrive through dresses that instead of the hall.
    ...(hasVestibule ? [] : [arrival, path]),
  ]
  const sideZones: Zone[] = []
  for (const [room, role] of byRoom) {
    // The main room's zones are the preset's own; its type is only advice.
    if (rooms.find((entry) => entry.id === room)?.isMain) continue
    for (const zone of ROLE_ZONES[role]) sideZones.push({ ...zone, room })
  }

  // A venue that seats nobody is not a venue. A preset whose dinner lives in
  // a side room has no dinner when the plan has no side room to put it in —
  // every single-hall plan — and none either when the room it picked is too
  // small to hold a table, which the expander discovers too late to help. So
  // the hall takes the dinner back unless somewhere can really seat it.
  const seatsIn = (zone: Zone): boolean => {
    // Rows of ceremony chairs seat a congregation, and a ceremony wants no
    // tables — bolting a banquet onto one is how a chapel becomes a canteen.
    // Every other layout feeds its guests as well as marrying them.
    if (zone.type === 'rows') return preset.layout === 'ceremony'
    if (zone.type !== 'dining' && zone.type !== 'tableGrid') return false
    if (zone.room === undefined) return true
    return (rooms.find((entry) => entry.id === zone.room)?.areaM2 ?? 0) >= SEATS_A_DINNER_M2
  }
  if (![...main, ...sideZones].some(seatsIn)) main.push(banquet)

  // The wall the analysis says the main room faces, when it named one the plan
  // actually has — the sanitiser drops any other. A judgement beats the
  // geometry's guess at where a stage belongs, and `resolveFocalWall` still
  // falls back to that guess when there is nothing here.
  const head = analysis?.rooms.find((entry) => locate?.(entry.id) === 'main')?.headWallId ?? null

  return {
    styleName: preset.name,
    rationale: preset.tagline,
    focalWall: head ?? 'auto',
    surfaces: {
      floor: roles.floor,
      ceiling: roles.light,
      walls: roles.wall,
      focalWall: roles.accent,
      textureFocalWall: false,
    },
    zones: [...main, ...sideZones],
  }
}

/** The preset for a layout: what "Decorate" starts from when nothing is chosen. */
export function offlinePlan(
  layout: DecorateLayout,
  density: DecorateDensity,
  palette: readonly { readonly hex: string; readonly weight: number }[],
): DecorationPlan {
  return presetPlan(presetFor(layout).id, density, palette)
}
