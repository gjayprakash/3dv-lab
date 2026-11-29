import { BadGatewayException, BadRequestException, Injectable, Logger } from '@nestjs/common'
import OpenAI from 'openai'
import type { ChatCompletionContentPart, ChatCompletionMessageParam } from 'openai/resources/chat/completions'
import type {
  AiUsageReceipt,
  BriefRoom,
  DecorCatalogueEntry,
  DecorateDensity,
  DecorateResponse,
  DecorationPlan,
  RoomBrief,
  Zone,
  ZoneAnchor,
  ZoneType,
} from '@venue/shared'
import { DECORATION_PLAN_SCHEMA, DENSITY_CAPS, MAX_PLAN_ZONES, MAX_ZONES, asksForBlack, coloursNamed, withoutBlack } from '@venue/shared'
import { MeshService } from '../mesh/mesh.service'
import { StorageService } from '../storage/storage.service'
import type { DecorateRequestDto } from './decorate.dto'
import { jsonFromReply } from '../mesh/reply-json'

/** Who is asking, for the usage row; `purpose` tells a one-off plan from a preset being designed. */
export interface DecorateCaller {
  readonly userId: string
  readonly sessionId: string | null
  readonly purpose: 'plan' | 'preset'
}

/**
 * Dressing a venue is a spatial, visual, aesthetic judgement made against two
 * images and a hundred-piece catalogue, and it was being done by a small
 * model for a third of a cent. That was the binding constraint on everything
 * this feature produces: a model picking names off a list cannot know that a
 * mandap needs a 3.6 m span or that a bar stool never belongs at a dining
 * table, however good the geometry underneath it is.
 *
 * Gemini 3.1 Pro: multimodal, reasons before it answers, and a million tokens
 * of context, which the full catalogue and two images fit inside with room to
 * spare. The earlier note here warned that a thinking model spent its whole
 * completion budget reasoning and never wrote the plan — that was a 1,200
 * token cap, and the answer is headroom rather than a smaller model, so
 * `PLAN_MAX_TOKENS` is generous and a reply that still hits it is recorded as
 * cut off rather than as nonsense.
 *
 * Both models were chosen by asking them, not by reading the gateway's
 * capability flags. `supports_structured_output` is what the gateway believes,
 * and for `google/gemini-3.1-pro` it is wrong: handed this exact schema it
 * answers `{ hall, rooms }` — valid JSON, none of it ours — with or without
 * `strict`, so every plan it wrote was discarded as having no usable zones and
 * billed at $2/$12 per million for the privilege. Before changing either
 * constant, send the schema to the new model and check the keys that come
 * back.
 */
const DEFAULT_MODEL = 'openai/gpt-5.6-luna'
/** Tried once when the first model's answer is not JSON at all; a different vendor, so one house's blind spot is not retried into. */
const FALLBACK_MODEL = 'google/gemini-3.1-flash-lite'
/**
 * A whole-venue plan is forty zones, and the model reasons before it writes
 * them. The cap covers the hidden reasoning as well as the answer, because a
 * thinking model that runs out mid-thought returns nothing at all — which is
 * exactly how this feature used to pay twice for every press. Tokens are
 * billed as used, so headroom costs nothing on a good answer, and a reply
 * that still hits the cap is recorded as cut off rather than as "not JSON".
 */
const PLAN_MAX_TOKENS = 16000

const ZONE_TYPES: ReadonlySet<string> = new Set<ZoneType>([
  'stage',
  'danceFloor',
  'focal',
  'aisle',
  'rows',
  'tableGrid',
  'perimeter',
  'ceilingGrid',
  'lounge',
  'accent',
])
const ANCHORS: ReadonlySet<string> = new Set<ZoneAnchor>(['corner', 'entrance', 'beside-focal'])
const HEX = /^#[0-9a-f]{6}$/i

/**
 * What the model is for, and what it is not for.
 *
 * It decides taste — which pieces, in which colours, how many, arranged as
 * which kind of zone. It never decides where anything goes: the client expands
 * zones into positions and rejects anything that lands in a wall. So the
 * prompt is about styling judgement and about staying inside the two lists it
 * is given, the catalogue and the palette, because everything else is checked
 * in code afterwards anyway.
 */
const SYSTEM_PROMPT = `You are a senior wedding stylist dressing a venue. You are given the plan in words, a drawing of it, and — when the couple have one — their mood board. Respond only with JSON matching the schema.

Two images may be attached. The first is the floor plan; the second, if there is one, is the mood board. When only one is attached, the text below tells you which: the plan image comes with the room list, the board with "boardObjects".

When a mood board image is attached, the board leads: match its palette, materials and mood faithfully — a pastel garden board gets pastels and greenery, a jewel-toned board gets its depth — and name the style after the board. Without a board, the house style is an Indian wedding: rich reds and maroons, marigold and saffron, gold on every frame, rod and pillar, magenta, royal blue and peacock as accents, ivory and cream underneath; walls clothed in drapes with garlands over them, every table dressed in cloth with an overlay and a centrepiece, a mandap or a floral arch on the stage.

The couple's "notes" outrank both the board and the house style. When they name colours, those colours are already in the palette and listed under "requestedColours": build the scheme around them for the roles they name — "white and black" is white cloths, walls, drapes and ceiling with black frames, sashes, overlays and accents, not a red room with a black chair. When they name a mood, a material, a piece or a layout detail, follow it. Never black or near-black anywhere — not a frame, a floor, a cloth, a wall — unless the notes ask for black, in which case use it exactly where they mean it. Keep frames, rods and pillars in a metal from the palette, or gold, unless the notes say otherwise.

What you decide: which pieces, in which colours, arranged as which kinds of zone. What you do not decide: where anything goes or how many fit — the room's geometry does that. Leave "count" at 0 to let the room fill each zone to the requested density; set a count only to hold a zone back.

Without "base", design the room from nothing for the requested layout: every zone that layout calls for, fully dressed, in one coherent scheme. When the request carries "base", the room is already dressed that way and you are refining it, not replacing it. Return every base zone with the same type and the same pieces, in richer colours, and add layers — garlands, drapes, florals, lights, accents — that make the room more lavish. Never drop a base zone, and never move one to another room.

Hard rules:
- Use only decor ids from the brief's "catalogue". Never invent one.
- Use only hex colours from the brief's "palette", exactly as written; if the palette has no colour fit for a role, pick its closest warm one.
- Palette roles: a warm mid tone for the floor, the lightest for ceiling and cloths, the richest for blooms, sashes, overlays and the focal wall, gold or the warmest mid tone for frames and legs.
- Every zone field is required. Sentinels where a field does not apply: "" for companionDecorId and centerpieceDecorId, 0 for count, spacing and lightIntensity, "none" for anchor. "focalWall" is "auto".

The plan image: the drawing attached is the venue as this software parsed it — not the couple's original drawing. Each room is filled in its own flat colour and labelled with its id and its floor area; the ids on that image are exactly the ids you must put in "zone.room". Amber dots are openings between rooms and a green dot marks the way in from outside. A red line on a wall is where the software thinks that room faces — the wall it would put a stage, a backdrop or a head table against. Read the shape of each room off the image and say so when it is wrong: a red line across a room's only doorway, or a hall facing its short end, is a wall to move by dressing the right one instead. If the drawing and the room list disagree, the room list wins for ids and areas, and the drawing wins for shape.

The rooms: the brief lists every room the floor plan has, with its area, its proportions and what it opens onto. Where a room carries a "type" and a "name", a model reading this plan has already said what that room is for — dress it as that, and choose otherwise only when the couple's notes ask you to. A room typed "service" is a kitchen or a store: leave it bare, because a dressed one is worse than an empty one. Give each one a purpose and dress all of them — a venue nobody walks through is a hall with a stage in it. The main room is where the ceremony or the head table goes. A large room off it is the dining or the reception. A small one is a lounge, a bar or somewhere to greet arrivals. A long narrow one — aspect over 2.5 — or anything under about 12 m² is a way through, and gets an entrance, a walkway and some greenery, never tables. Every zone must name its room.

The board: when the brief carries "boardObjects", those are the pieces the couple's own board actually shows, read off its pages. Prefer catalogue items that match them — the same kind of thing, in the same colours — over anything else you might have chosen.

Zones and what they mean:
- stage: a riser at the head of the room. decorId is the riser; companionDecorId is the backdrop behind it. Pedestal florals are added around it.
- focal: the hero piece — a mandap or an arch — centred on the stage if there is one, else at the head wall.
- musicStage: a riser for the band, the DJ or the sangeet performers, set beside the main stage. companionDecorId is what stands on it.
- aisle: a runner from the head of the room. rows: ceremony chairs either side of it, facing the head.
- danceFloor: a dance floor in front of the stage.
- tableGrid: tables filling the remaining floor. decorId is the table, companionDecorId the chairs ("" for standing tables), centerpieceDecorId a centrepiece on every one.
- dining: a seated dinner — long tables in parallel runs with chairs down both sides. decorId is the long table, companionDecorId the chairs, centerpieceDecorId what runs down the middle.
- buffet: food counters end to end along a wall. companionDecorId is what hangs behind them.
- bar: a counter with a shelf behind and stools along the front. companionDecorId is the stool.
- lounge: one group of seats — sofa, armchairs, low table, rug, lamp. loungeCluster: the same, as many groups as the room takes.
- entrance: the arrival at the room's own doorway — a gate or arch across it, signage, florals, lanterns. decorId is the gate.
- walkway: a dressed path from the way in toward the head of the room. decorId is the runner, companionDecorId the posts or lanterns down either side.
- photoOp: a backdrop to be photographed against, away from the head of the room. companionDecorId is a prop or light beside it.
- greenery: planters, palms and hedges in the corners and along the walls.
- perimeter: pieces along the walls — cloth and garlands run edge to edge; florals, candelabra and uplights are spaced out.
- ceilingGrid: what hangs over the room — chandeliers, string lights, ceiling drapes.
- accent: one piece at an anchor — a corner, the entrance, or beside the focal piece.

Layouts, across the whole venue: ceremony = stage, focal, aisle, rows, perimeter and ceilingGrid in the main room; entrance and walkway at the way in; greenery in what is left. reception = stage, danceFloor, tableGrid, perimeter and ceilingGrid in the main room; dining in the largest room off it; bar and loungeCluster in the next; entrance, walkway and greenery through the rest. cocktail = danceFloor, standing tables, loungeCluster and a bar in the main room; more lounge and greenery elsewhere. ceremony-reception = the ceremony in the main room and the dinner in the largest room off it, with a bar and lounge in the next and the arrival dressed through the vestibule.

Lavish means every room, dressed: a backdrop and pedestals at the stage, centrepieces on every table, drapes and garlands on every wall, a lit ceiling. Minimal is the same venue with air in it. "styleName" is two to four evocative words; "rationale" one sentence on why this suits the board.`

@Injectable()
export class DecorateService {
  private readonly logger = new Logger(DecorateService.name)
  private readonly model: string

  constructor(
    private readonly mesh: MeshService,
    private readonly storage: StorageService,
  ) {
    this.model = mesh.model('MESH_MODEL', DEFAULT_MODEL)
  }

  /**
   * One plan, and the receipt for what it took. A first model that answers
   * with something other than JSON is tried once more on the fallback; both
   * calls are on the receipt, and a failure carries it too, so the studio can
   * say what a refused request still cost.
   */
  async plan(caller: DecorateCaller, dto: DecorateRequestDto): Promise<DecorateResponse> {
    // No key, no client: a 503 with a message the UI shows inline while it
    // keeps the preset, rather than a failure in the SDK about headers.
    this.mesh.ensureConfigured('Decorate with AI')
    // The DTO validated shape and size; from here the brief is read as its
    // wire type, with each field it uses guarded at the point of use.
    const brief = dto.brief as unknown as RoomBrief
    // A URL is only forwarded to the gateway when it is one of our own: the
    // gateway would fetch anything, and this is the one place a URL reaches it.
    if (brief.moodBoardImage && !brief.moodBoardImage.startsWith('data:') && !this.storage.owns(brief.moodBoardImage)) {
      throw new BadRequestException('The mood board image must be one stored by this server.')
    }
    const messages = this.messagesFor(brief, dto)
    const ctx = { userId: caller.userId, projectId: dto.projectId ?? null, sessionId: caller.sessionId, feature: 'decorate' as const }
    const eventIds: (string | null)[] = []

    let raw = await this.complete({ ...ctx, purpose: caller.purpose, attemptNo: 1 }, this.model, messages, eventIds)
    if (raw === null) {
      this.logger.warn(`${this.model} returned no parseable JSON; retrying with ${FALLBACK_MODEL}`)
      raw = await this.complete(
        { ...ctx, purpose: `${caller.purpose}-fallback`, attemptNo: 2, isRetry: true },
        FALLBACK_MODEL,
        messages,
        eventIds,
      )
    }
    if (raw === null) {
      throw await this.refused('The stylist model did not return a usable plan.', eventIds)
    }
    try {
      const plan = this.normalize(raw, brief, dto.density, dto.notes)
      return { plan, usage: await this.mesh.receipt(eventIds) }
    } catch (cause) {
      // Valid JSON, unusable plan: paid for, and not a success.
      if (cause instanceof BadGatewayException) {
        await this.mesh.markInvalidOutput(eventIds[eventIds.length - 1] ?? null, cause.message)
        throw await this.refused(cause.message, eventIds)
      }
      throw cause
    }
  }

  /** A 502 that carries the receipt, so a failed call's cost is not lost with the error. */
  private async refused(message: string, eventIds: readonly (string | null)[]): Promise<BadGatewayException> {
    const usage: AiUsageReceipt | null = await this.mesh.receipt(eventIds)
    return new BadGatewayException({ statusCode: 502, message, error: 'Bad Gateway', usage })
  }

  private messagesFor(brief: RoomBrief, dto: DecorateRequestDto): ChatCompletionMessageParam[] {
    // Only what taste needs. Wall coordinates, the axis, the open rectangle
    // and footprints stay on the client, where the expander uses them; the
    // model cannot act on a coordinate and every one of them costs tokens.
    // The image travels as its own content part, not as base64 inside the
    // text, where it would be tokenised as prose.
    // Colours the notes name join the palette, so the schema's "palette only"
    // rule and the couple's own words agree instead of fighting.
    const requested = coloursNamed(dto.notes)
    const parts: ChatCompletionContentPart[] = [
      {
        type: 'text',
        text: JSON.stringify({
          room: brief.summary,
          // The room graph, which is what "dress every room" is asked against.
          rooms: Array.isArray(brief.rooms) ? brief.rooms : [],
          // The pieces the couple's own board shows, which beat any guess
          // taken off its pixels.
          boardObjects: Array.isArray(brief.boardObjects) ? brief.boardObjects : [],
          palette: paletteWith(brief, requested.map((colour) => colour.hex)),
          requestedColours: requested,
          // Everything that bears on a choice. Four fields — id, name,
          // category, mount — was the model picking names off a list: it had
          // no way to know a potted palm is 2.2 m tall, that a throne chair
          // is a hero piece, or that a mandap wants a 3.6 m span. The
          // description is the part none of the numbers carry.
          catalogue: brief.catalogue.map(catalogueRow),
          layout: dto.layout,
          density: dto.density,
          notes: dto.notes ?? '',
          seed: dto.seed,
          base: compactBase(dto.base),
        }),
      },
    ]
    // Both at full detail. `low` downsamples to a thumbnail, which is enough
    // to read a mood off a board and not enough to read a room label off a
    // plan; and the whole point of sending the plan is that the model can tell
    // which room is which.
    if (brief.planImage) {
      parts.push({ type: 'image_url', image_url: { url: brief.planImage, detail: 'high' } })
    }
    if (brief.moodBoardImage) {
      parts.push({ type: 'image_url', image_url: { url: brief.moodBoardImage, detail: 'high' } })
    }
    return [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: parts },
    ]
  }

  /**
   * One metered completion, parsed; null when the answer is not JSON, which
   * is also written down against the row.
   *
   * A gateway or provider error is turned into a 502 carrying its message,
   * so the studio can show *why* — a rejected schema, an unknown model, an
   * exhausted quota — rather than a bare "Internal server error". It is not
   * retried on another model: a request the provider refused would be refused
   * again, and a second attempt is a second bill.
   */
  private async complete(
    ctx: Parameters<MeshService['complete']>[0],
    model: string,
    messages: ChatCompletionMessageParam[],
    eventIds: (string | null)[],
  ): Promise<unknown | null> {
    let completion
    try {
      completion = await this.mesh.complete(ctx, {
        model,
        messages,
        temperature: 0.4,
        max_tokens: PLAN_MAX_TOKENS,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'decoration_plan', schema: DECORATION_PLAN_SCHEMA },
        },
      })
    } catch (cause) {
      if (cause instanceof OpenAI.APIError) {
        this.logger.error(
          `${model}: ${cause.status ?? 'network'} ${cause.message} (request ${cause.requestID ?? '?'})`,
        )
        throw await this.refused(
          `The stylist model refused the request (${cause.status ?? 'no response'}): ${cause.message}`,
          eventIds,
        )
      }
      throw cause
    }
    eventIds.push(completion.eventId)

    // Named before parsing: a reply the cap cut short is not "not JSON".
    const cutOff = MeshService.truncationOf(completion.response)
    if (cutOff) {
      this.logger.warn(`${model}: ${cutOff}`)
      await this.mesh.markInvalidOutput(completion.eventId, cutOff)
      return null
    }
    const content = completion.response.choices[0]?.message.content
    if (typeof content !== 'string' || content.trim() === '') {
      await this.mesh.markInvalidOutput(completion.eventId, 'The answer was empty.')
      return null
    }
    try {
      return JSON.parse(jsonFromReply(content)) as unknown
    } catch {
      await this.mesh.markInvalidOutput(completion.eventId, 'The answer was not JSON.')
      return null
    }
  }

  /**
   * Turns whatever the model said into a plan the client can trust.
   *
   * The schema constrains shape, not meaning: a decor id that is not in the
   * catalogue or a hex that is not in the palette is still valid JSON. So
   * every reference is checked here, snapped where it can be and dropped where
   * it cannot, and only a plan with nothing left in it is an error.
   */
  private normalize(raw: unknown, brief: RoomBrief, density: DecorateDensity, notes: string | undefined): DecorationPlan {
    if (!isRecord(raw) || !Array.isArray(raw.zones)) {
      throw new BadGatewayException('The stylist model returned a plan with no zones.')
    }

    // The same extended palette the model was given, so a requested colour
    // snaps to itself rather than to the board's nearest.
    const named = coloursNamed(notes)
    const palette = paletteWith(brief, named.map((colour) => colour.hex))
    const catalogue = new Set(
      brief.catalogue.map((entry) => (isRecord(entry) && typeof entry.id === 'string' ? entry.id : '')),
    )
    const wallIds = new Set(
      brief.walls.map((wall) => (isRecord(wall) && typeof wall.id === 'string' ? wall.id : '')),
    )
    const snap = (value: unknown, fallbackIndex: number): string =>
      nearestPaletteHex(typeof value === 'string' ? value : '', palette, fallbackIndex)

    // One room's worth of zones per room, and a ceiling on the plan as a
    // whole: a dozen zones is a styled room, but a six-room venue must not
    // turn one press into a scene nobody can move around in. A slot is spent
    // by every zone the model wrote for a room, sound or not, so a plan for
    // one room reads exactly the zones it always did.
    const shares = roomShares(brief, DENSITY_CAPS[density])
    const taken = new Map<string, number>()

    const zones: Zone[] = []
    for (const candidate of raw.zones) {
      if (zones.length >= MAX_PLAN_ZONES) break
      if (!isRecord(candidate)) continue
      const room = resolveRoom(candidate.room, shares)
      // A room id the brief never mentioned means the model misread the room
      // list, and a stage in a room that does not exist is worse than no
      // stage — so the zone is dropped rather than moved to the main room.
      if (room === null) continue
      const spent = taken.get(room) ?? 0
      if (spent >= MAX_ZONES) continue
      taken.set(room, spent + 1)

      const type = candidate.type
      const decorId = candidate.decorId
      if (typeof type !== 'string' || !ZONE_TYPES.has(type)) continue
      if (typeof decorId !== 'string' || !catalogue.has(decorId)) continue

      const companion = candidate.companionDecorId
      const centerpiece = candidate.centerpieceDecorId
      const colors = isRecord(candidate.colors) ? candidate.colors : {}
      zones.push({
        type: type as ZoneType,
        decorId,
        // The main room is what a zone that names no room has always meant,
        // so it stays unwritten and a one-room plan is the plan it was.
        room: room === 'main' ? undefined : room,
        companionDecorId:
          typeof companion === 'string' && catalogue.has(companion) ? companion : undefined,
        centerpieceDecorId:
          typeof centerpiece === 'string' && catalogue.has(centerpiece) ? centerpiece : undefined,
        count: positiveInt(candidate.count),
        spacing: positiveNumber(candidate.spacing),
        colors: {
          fabricColor: snap(colors.fabricColor, 0),
          frameColor: snap(colors.frameColor, palette.length - 1),
          accentColor: snap(colors.accentColor, Math.floor(palette.length / 2)),
        },
        lightIntensity: positiveNumber(candidate.lightIntensity),
        anchor:
          typeof candidate.anchor === 'string' && ANCHORS.has(candidate.anchor)
            ? (candidate.anchor as ZoneAnchor)
            : undefined,
      })
    }
    if (zones.length === 0) {
      throw new BadGatewayException('The stylist model returned a plan with no usable zones.')
    }

    // Counts are scaled to the cap rather than zones dropped: a lavish plan
    // asked to be minimal should get smaller everywhere, not lose its lighting.
    // Each room is capped by the share of the floor it occupies, so a store
    // room off the hall cannot be handed a hall's worth of chairs; a zone in
    // every room is scaled by the tightest room it lands in, because one count
    // has to serve them all and overfilling the smallest is the visible fault.
    const requested = new Map<string, number>()
    for (const zone of zones) {
      const count = zone.count ?? 0
      for (const id of zone.room === 'all' ? shares.keys() : [zone.room ?? 'main']) {
        requested.set(id, (requested.get(id) ?? 0) + count)
      }
    }
    const tightest = [...shares.keys()].reduce((worst, id) =>
      (shares.get(id) ?? 0) * (requested.get(worst) ?? 0) < (shares.get(worst) ?? 0) * (requested.get(id) ?? 0) ? id : worst,
    )
    const scaled = zones.map((zone) => {
      if (zone.count === undefined) return zone
      const id = zone.room === 'all' ? tightest : (zone.room ?? 'main')
      const allowed = shares.get(id) ?? 0
      const want = requested.get(id) ?? 0
      if (want <= allowed) return zone
      return { ...zone, count: Math.max(1, Math.floor((zone.count * allowed) / want)) }
    })

    const surfaces = isRecord(raw.surfaces) ? raw.surfaces : {}
    const focalWall =
      typeof raw.focalWall === 'string' && (raw.focalWall === 'auto' || wallIds.has(raw.focalWall))
        ? raw.focalWall
        : 'auto'

    return withoutBlack(
      {
        styleName: shortText(raw.styleName, 60) || 'Styled venue',
        rationale: shortText(raw.rationale, 300) || 'Arranged from the palette and the room.',
        focalWall,
        surfaces: {
          floor: snap(surfaces.floor, palette.length - 1),
          ceiling: snap(surfaces.ceiling, 0),
          walls: snap(surfaces.walls, 1),
          focalWall: snap(surfaces.focalWall, Math.floor(palette.length / 2)),
          // Texturing needs an image; with a preset theme there is none.
          textureFocalWall: surfaces.textureFocalWall === true && brief.moodBoardImage !== null,
        },
        zones: scaled,
      },
      // The one time black is allowed in: the couple asked for it by name.
      asksForBlack(notes),
    )
  }
}

/**
 * How much of the density cap each room is worth, keyed by room id.
 *
 * By floor area, because that is what a room can hold: a cap spread evenly
 * would let a 9 m² ante-room be filled as densely as the hall it opens off.
 * A brief from a client that predates the room graph describes no rooms at
 * all; its plan is for the one room it knows about, which is what `main`
 * means, and that room is worth the whole cap.
 */
function roomShares(brief: RoomBrief, cap: number): Map<string, number> {
  const rooms = (Array.isArray(brief.rooms) ? brief.rooms : []).filter(
    (room: unknown): room is BriefRoom =>
      isRecord(room) && typeof room.id === 'string' && room.id !== '' && room.id !== 'all',
  )
  if (rooms.length === 0) return new Map([['main', cap]])
  const areas = rooms.map((room) => (typeof room.areaM2 === 'number' && room.areaM2 > 0 ? room.areaM2 : 0))
  const total = areas.reduce((sum, area) => sum + area, 0)
  // Areas are rounded whole metres, so `(cap * area) / total` on a single
  // room is exactly `cap` — a one-room plan is capped as it always was.
  return new Map(
    rooms.map((room, index) => [room.id, total > 0 ? (cap * (areas[index] as number)) / total : cap / rooms.length]),
  )
}

/**
 * Which room a zone is for.
 *
 * Absent or empty is the main room, which is what every plan written before
 * rooms existed meant. `all` is every room, and collapses to the main room
 * when there is only one so that a one-room plan reads the same either way.
 * Anything else has to be a room the brief actually described; `null` says it
 * was not.
 */
function resolveRoom(value: unknown, shares: ReadonlyMap<string, number>): string | null {
  if (typeof value !== 'string' || value === '') return 'main'
  if (value === 'all') return shares.size > 1 ? 'all' : 'main'
  return shares.has(value) ? value : null
}

/** The brief's palette plus any colours the notes named, valid hexes only, each once. */
function paletteWith(brief: RoomBrief, extra: readonly string[]): string[] {
  const out: string[] = []
  for (const candidate of [...brief.palette.map((swatch) => (isRecord(swatch) && typeof swatch.hex === 'string' ? swatch.hex : '')), ...extra]) {
    const hex = candidate.toLowerCase()
    if (HEX.test(hex) && !out.includes(hex)) out.push(hex)
  }
  return out
}

/**
 * The plan being refined, reduced to what the model can act on: its zones'
 * types, pieces and colours, and its surfaces. Counts, spacing and anchors
 * are geometry and stay on the client.
 */
function compactBase(base: Record<string, unknown> | undefined): unknown {
  if (!base || !Array.isArray(base.zones)) return undefined
  return {
    styleName: typeof base.styleName === 'string' ? base.styleName : undefined,
    surfaces: isRecord(base.surfaces) ? base.surfaces : undefined,
    zones: base.zones.filter(isRecord).map((zone) => ({
      type: zone.type,
      // Which room a base zone is in travels with it: a refinement that moves
      // the dining room into the hall is not a refinement.
      room: typeof zone.room === 'string' && zone.room !== '' ? zone.room : undefined,
      decorId: zone.decorId,
      companionDecorId: zone.companionDecorId,
      centerpieceDecorId: zone.centerpieceDecorId,
      colors: zone.colors,
    })),
  }
}

/**
 * One catalogue piece as the model reads it.
 *
 * Every measurement is written out only when it is actually there. The brief
 * is client JSON and the DTO checks the catalogue no further than "an array of
 * at most 200 things" — an old tab, a row saved before a column existed, or an
 * upload that never carried a footprint all arrive here missing something, and
 * a stylist that throws on one missing measurement is a decorate button that
 * fails for one bad row in ninety.
 */
function catalogueRow(entry: DecorCatalogueEntry): Record<string, unknown> {
  const footprint = Array.isArray(entry.footprint) ? entry.footprint : []
  return {
    id: entry.id,
    name: entry.name,
    ...(entry.description ? { what: entry.description } : {}),
    category: entry.category,
    mount: entry.mount,
    ...(typeof footprint[0] === 'number' ? { widthM: footprint[0] } : {}),
    ...(typeof footprint[1] === 'number' ? { depthM: footprint[1] } : {}),
    ...(typeof entry.height === 'number' ? { heightM: entry.height } : {}),
    ...(entry.shape ? { shape: entry.shape } : {}),
    ...(entry.emitsLight ? { emitsLight: true } : {}),
    ...(Array.isArray(entry.keywords) && entry.keywords.length > 0 ? { keywords: entry.keywords } : {}),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function shortText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}


/**
 * The palette entry closest to a colour, so a model that drifts a few units
 * off a swatch still paints with the board's own colours. An unparseable
 * value falls back to a role-appropriate index rather than a fixed colour.
 */
function nearestPaletteHex(hex: string, palette: readonly string[], fallbackIndex: number): string {
  if (palette.length === 0) return HEX.test(hex) ? hex.toLowerCase() : '#f6f1e8'
  const fallback = palette[Math.max(0, Math.min(palette.length - 1, fallbackIndex))] ?? palette[0]
  if (!HEX.test(hex)) return (fallback ?? '#f6f1e8').toLowerCase()

  const [r, g, b] = rgb(hex)
  let best = fallback ?? hex
  let bestDistance = Infinity
  for (const candidate of palette) {
    const [cr, cg, cb] = rgb(candidate)
    const distance = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2
    if (distance < bestDistance) {
      bestDistance = distance
      best = candidate
    }
  }
  return best.toLowerCase()
}

function rgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}
