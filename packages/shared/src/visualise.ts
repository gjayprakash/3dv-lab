/**
 * Dressing a photograph of a venue.
 *
 * A decorator stands in an empty hall with a phone and a mood board, and the
 * question the couple are about to ask is "what would it look like?". This is
 * the answer: their photo, redrawn with the board's palette and pieces in it,
 * the walls and pillars exactly where they were.
 *
 * The nouns follow the screen. A *canvas* is one venue photo. A *theme* is
 * what gets applied to it — a mood board from the library, or one of the
 * house presets for someone who has no board yet. A *run* is one application
 * of a theme to a canvas: two model calls, a brief and then a render, ending
 * in a few looks. A canvas keeps every run, so switching back to a theme
 * shows what it already made rather than paying for it again.
 *
 * The brief — the stylist's reading of the room and its instructions to the
 * image model — is still written and still stored; it is just a detail to
 * open, not a step to pass.
 *
 * Shared because the browser uploads the inputs and polls for the outputs,
 * and the API validates everything in between.
 */

/** Which part of the wedding the room is being dressed for. */
export type EventFunction = 'haldi' | 'mehendi' | 'sangeet' | 'pheras' | 'reception' | 'other'
export const EVENT_FUNCTIONS: readonly EventFunction[] = ['haldi', 'mehendi', 'sangeet', 'pheras', 'reception', 'other']

/** What kind of space the photo shows; it steers lighting and what can hang. */
export type AreaKind = 'hall' | 'lawn' | 'rooftop' | 'poolside' | 'other'
export const AREA_KINDS: readonly AreaKind[] = ['hall', 'lawn', 'rooftop', 'poolside', 'other']

/** How far a run has got. `briefing` is the cheap call, `rendering` the expensive one. */
export type VisualisationStatus = 'pending' | 'briefing' | 'rendering' | 'ready' | 'failed'

/** Statuses the client should keep polling through. */
export const VISUALISATION_IN_PROGRESS: readonly VisualisationStatus[] = ['pending', 'briefing', 'rendering']

/**
 * What the stylist model read, and what it told the image model to do.
 *
 * `concept` is for the user; `editPrompt` is for the renderer. Kept apart
 * because they want opposite registers — one is a paragraph a couple would
 * nod at, the other is concrete nouns, materials and light for a model that
 * paints what it is told and nothing it is not.
 */
/**
 * When the render is lit. `as-photographed` keeps the photo's own light;
 * anything else is a change the render is told to make and then judged on.
 */
export type TimeOfDay = 'as-photographed' | 'morning' | 'afternoon' | 'golden-hour' | 'dusk' | 'night'
export const TIMES_OF_DAY: readonly TimeOfDay[] = ['as-photographed', 'morning', 'afternoon', 'golden-hour', 'dusk', 'night']

export interface DesignBrief {
  readonly venueRead: {
    /** "indoor banquet hall with a stage on the far wall, coffered ceiling…" */
    readonly kind: string
    /** Where the hero piece goes and why. */
    readonly focalArea: string
    /** What the photograph's light is doing — a description, not a decision. See `lighting` for that. */
    readonly lighting: string
    /** Architecture that must not change. Every entry reappears in `editPrompt` as unchanged. */
    readonly keep: readonly string[]
    /**
     * The photo already shows an event's temporary decoration — drapes,
     * garlands, dressed tables, a rigged stage. Restyling over it produces
     * mud, so the canvas suggests cleaning first; it never cleans on its own.
     */
    readonly alreadyDecorated: boolean
    /** One line on what was seen, or empty. */
    readonly decoratedReason: string
  }
  /**
   * The lighting decision. Decided by precedence — the couple's notes or an
   * edited concept, then a preset's direction, then the function's default,
   * then the photograph — and `reason` says which rule fired.
   */
  readonly lighting: {
    readonly timeOfDay: TimeOfDay
    /** "warm string lights and candle light, the room otherwise dark" */
    readonly source: string
    /** One line: which input decided it ("the notes say night time"). */
    readonly reason: string
  }
  /** The board's pieces the render must visibly show; each is sent to the image model as its own picture and judged afterwards. */
  readonly mustShow: readonly { readonly objectId: string; readonly label: string }[]
  /** The board's pieces left out, each with a reason ("a swing needs a lawn; this is a hall"). */
  readonly mayOmit: readonly { readonly objectId: string; readonly reason: string }[]
  readonly concept: string
  readonly editPrompt: string
  readonly negativePrompt: string
  /** `#rrggbb`, from the theme. */
  readonly palette: readonly string[]
  /** Catalogue names the brief intends the picture to show. */
  readonly pieces: readonly string[]
}

/**
 * The brief as a response schema.
 *
 * Deliberately plain, for the same reason as `DECORATION_PLAN_SCHEMA`: Gemini
 * compiles a schema into a decoding grammar and rejects patterns, bounds and
 * type unions as "too many states". Hexes and non-empty strings are checked
 * in code on the way out instead.
 */
export const DESIGN_BRIEF_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['venueRead', 'lighting', 'mustShow', 'mayOmit', 'concept', 'editPrompt', 'negativePrompt', 'palette', 'pieces'],
  properties: {
    venueRead: {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'focalArea', 'lighting', 'keep', 'alreadyDecorated', 'decoratedReason'],
      properties: {
        kind: { type: 'string' },
        focalArea: { type: 'string' },
        lighting: { type: 'string' },
        keep: { type: 'array', items: { type: 'string' } },
        alreadyDecorated: { type: 'boolean' },
        decoratedReason: { type: 'string' },
      },
    },
    lighting: {
      type: 'object',
      additionalProperties: false,
      required: ['timeOfDay', 'source', 'reason'],
      properties: {
        timeOfDay: { type: 'string', enum: [...TIMES_OF_DAY] },
        source: { type: 'string' },
        reason: { type: 'string' },
      },
    },
    mustShow: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['objectId', 'label'], properties: { objectId: { type: 'string' }, label: { type: 'string' } } },
    },
    mayOmit: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['objectId', 'reason'], properties: { objectId: { type: 'string' }, reason: { type: 'string' } } },
    },
    concept: { type: 'string' },
    editPrompt: { type: 'string' },
    negativePrompt: { type: 'string' },
    palette: { type: 'array', items: { type: 'string' } },
    pieces: { type: 'array', items: { type: 'string' } },
  },
}

// ---------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------

/**
 * A theme the house authored, for a user with no mood board yet.
 *
 * A preset is a mood board we wrote instead of scanned: a palette, the pieces
 * the look leans on, and one sentence of direction the stylist reads in place
 * of a page. `id` is the slug that travels in the URL as the `themeId`, so a
 * canvas can be linked with its theme exactly as a board can.
 */
export interface HousePreset {
  readonly id: string
  readonly name: string
  /** One line under the name in the rail. */
  readonly tagline: string
  /** The function this look is for, applied to the canvas when it is picked; null when it suits any. */
  readonly eventFunction: EventFunction | null
  /** `#rrggbb`, darkest last is not required — the rail draws them in order. */
  readonly palette: readonly string[]
  /** Catalogue names the stylist is reminded of. */
  readonly pieces: readonly string[]
  /** What the look is, in one sentence, since a preset has no page to show. */
  readonly direction: string
}

export const HOUSE_PRESETS: readonly HousePreset[] = [
  {
    id: 'marigold-morning',
    name: 'Marigold Morning',
    tagline: 'Yellow and white, low seating, flowers you can smell',
    eventFunction: 'haldi',
    palette: ['#f2b600', '#ff8a00', '#fff4d6', '#2f7d32'],
    pieces: ['Marigold Garland', 'Floor Cushion', 'Floral Backdrop'],
    direction: 'A haldi: marigold garlands hung in dense vertical strands, a low ivory seating cluster at the focal point, yellow and white florals only, the morning daylight kept as it is.',
  },
  {
    id: 'rangoli-lawn',
    name: 'Rangoli Lawn',
    tagline: 'Bright pinks and greens, parasols, cushions on the grass',
    eventFunction: 'mehendi',
    palette: ['#e91e63', '#2e9e5b', '#ff9800', '#fdf6e3'],
    pieces: ['Parasol Canopy', 'Floor Cushion', 'Swing Seat'],
    direction: 'A daytime mehendi: colourful parasol canopies, bolster cushions on dhurries, a floral swing at the focal point; fuchsia, leaf green and tangerine, and no stage.',
  },
  {
    id: 'midnight-sangeet',
    name: 'Midnight Sangeet',
    tagline: 'Deep blue and violet, a lit stage, lights overhead',
    eventFunction: 'sangeet',
    palette: ['#1a1f5e', '#6a1b9a', '#f5c518', '#0b0e2a'],
    pieces: ['Stage Backdrop', 'Dance Floor', 'Uplighter', 'Festoon Lights'],
    direction: 'A night sangeet: a lit stage backdrop at the focal point, a reflective dance floor before it, indigo and violet uplighting on the walls, warm festoon lights overhead, the room otherwise dark.',
  },
  {
    id: 'ivory-mandap',
    name: 'Ivory Mandap',
    tagline: 'Ivory, blush and gold; a four-pillar mandap',
    eventFunction: 'pheras',
    palette: ['#f6f1e8', '#f4c2c2', '#c9a227', '#8d6e63'],
    pieces: ['Four-Pillar Mandap', 'Ceremony Chair', 'Aisle Runner'],
    direction: 'A pheras: a four-pillar mandap draped in ivory with blush florals at the focal point, rows of ivory chairs facing it along an aisle runner, gold only in the metalwork.',
  },
  {
    id: 'crimson-court',
    name: 'Crimson Court',
    tagline: 'Crimson and gold, chandeliers, banquet rounds',
    eventFunction: 'reception',
    palette: ['#8b0000', '#c9a227', '#2a0a0a', '#f3e5ab'],
    pieces: ['Round Banquet Table', 'Chiavari Chair', 'Chandelier', 'Stage Backdrop'],
    direction: 'A formal reception: round banquet tables with crimson linens and gold chiavari chairs, a gold-leaf stage backdrop at the focal point, warm chandelier light.',
  },
  {
    id: 'pastel-pavilion',
    name: 'Pastel Pavilion',
    tagline: 'Soft pinks, sage and cream; draped ceilings',
    eventFunction: 'reception',
    palette: ['#f8c8dc', '#b7d7c2', '#fff8f0', '#d4af37'],
    pieces: ['Ceiling Drape', 'Round Banquet Table', 'Floral Centrepiece'],
    direction: 'A daytime reception: ceiling drapes in cream and blush, round tables with sage runners and low pastel centrepieces, soft diffused light.',
  },
  {
    id: 'monsoon-green',
    name: 'Monsoon Green',
    tagline: 'Foliage on every wall, brass, warm lanterns',
    eventFunction: null,
    palette: ['#1f5f3a', '#7cb342', '#b87333', '#f7f3e9'],
    pieces: ['Foliage Wall', 'Brass Lantern', 'Wooden Bench'],
    direction: 'Dense tropical foliage on every vertical surface, brass lanterns at ground level and hung above, natural wood seating; greens and copper only.',
  },
  {
    id: 'copper-jasmine',
    name: 'Copper & Jasmine',
    tagline: 'Copper metalwork, white jasmine, candlelight',
    eventFunction: 'reception',
    palette: ['#b87333', '#ffffff', '#3e2723', '#ffd580'],
    pieces: ['Jasmine Garland', 'Candle Cluster', 'Copper Arch'],
    direction: 'An evening reception: a copper arch at the focal point, white jasmine strung in loops, clusters of candles on every table; copper, white and candlelight.',
  },
]

/** A theme id is either a mood board's uuid or a preset's slug; this answers the slug half. */
export function presetById(id: string): HousePreset | null {
  return HOUSE_PRESETS.find((preset) => preset.id === id) ?? null
}

// ---------------------------------------------------------------------------
// Runs and canvases
// ---------------------------------------------------------------------------

/** One rendered picture. `seed` is kept so a look can be made again. */
/**
 * The fidelity gate's answer on one look: was it still the venue, lit as
 * decided, with the board's pieces in it. `unchecked` is honest rather than
 * convenient — a look nobody could judge is never shown as one that passed.
 */
export type LookVerdict = 'pass' | 'drift' | 'fail' | 'unchecked'

export interface LookCheck {
  readonly verdict: LookVerdict
  /** The output's aspect is within 1% of the venue photo's. */
  readonly frameKept: boolean
  /** How many of the venue's edges survive in the look, 0–1; null when it could not be measured. */
  readonly edgeAgreement: number | null
  readonly sameVenue: boolean | null
  /** `keep` items the judge could not find, or found changed. */
  readonly keepMissing: readonly string[]
  readonly addedArchitecture: readonly string[]
  /** The judge's own read of the look's time of day. */
  readonly timeOfDay: Exclude<TimeOfDay, 'as-photographed'> | null
  readonly lightingMatches: boolean | null
  /** `mustShow` labels the judge saw, and the ones it did not. */
  readonly shown: readonly string[]
  readonly missing: readonly string[]
  readonly people: boolean
  readonly text: boolean
  readonly notes: readonly string[]
  /** How far the check got: the judge saw it, only the frame and edges were measured, or nothing ran. */
  readonly method: 'judge' | 'frame' | 'none'
}

export interface VisualisationOutput {
  readonly id: string
  readonly url: string
  readonly seed: number | null
  readonly width: number
  readonly height: number
  /** The gate's verdict; null for looks made before there was one. */
  readonly check: LookCheck | null
  /** 1, or 2 after the automatic retry, and up from there for "Try again". */
  readonly attempt: number
  readonly createdAt: string
}

/**
 * What a run will cost before it is started, for the button to say so.
 *
 * `perImageUsd` is the provider's own list price for the render model; the
 * brief call is small and estimated separately. Null when the provider is not
 * on the price list — the UI then says "unpriced" rather than "free".
 */
export interface VisualisationEstimate {
  readonly renderer: string
  readonly model: string
  readonly configured: boolean
  readonly count: number
  readonly perImageUsd: string | null
  readonly renderUsd: string | null
  readonly briefUsd: string | null
  readonly totalUsd: string | null
  /** One look through the judge. */
  readonly checkUsd: string | null
  /** The ceiling: every look retried once and judged twice. The button says so rather than surprising anyone. */
  readonly maxUsd: string | null
  /** One image through the renderer with the cleaning instruction. */
  readonly cleanUsd: string | null
}

/** One application of a theme to a canvas. */
export interface VisualisationSummary {
  readonly id: string
  readonly canvasId: string
  readonly status: VisualisationStatus
  readonly eventFunction: EventFunction
  readonly areaKind: AreaKind
  readonly notes: string | null
  /**
   * The style source: a board or a preset, in which case `themeId` is
   * whichever is set — or a reference photo, in which case both are null and
   * so is `themeId`.
   */
  readonly moodBoardId: string | null
  readonly presetId: string | null
  readonly themeId: string | null
  readonly referenceUrl: string | null
  /** The first look, or null while nothing has rendered. */
  readonly thumbnailUrl: string | null
  readonly outputCount: number
  /** Decimal string, as everywhere money crosses the wire. */
  readonly costUsd: string
  readonly error: string | null
  readonly createdAt: string
  readonly completedAt: string | null
}

export interface VisualisationDetail extends VisualisationSummary {
  readonly brief: DesignBrief | null
  readonly outputs: readonly VisualisationOutput[]
}

/** Where a run takes its look from: a theme from the rail, or one reference photo. */
export type StyleSource = 'moodboard' | 'reference'
export const STYLE_SOURCES: readonly StyleSource[] = ['moodboard', 'reference']

/** Which photo the renders start from once a cleaned one exists. */
export type BaseImage = 'original' | 'cleaned'
export const BASE_IMAGES: readonly BaseImage[] = ['original', 'cleaned']

/** The cleaning job's progress; a canvas has at most one. */
export type CleanStatus = 'idle' | 'pending' | 'running' | 'ready' | 'failed'
export const CLEAN_IN_PROGRESS: readonly CleanStatus[] = ['pending', 'running']

/**
 * A folder of venues: one wedding's worth of functions, in Visualise.
 *
 * Deliberately not the studio's `Project`, which carries a floor plan, its
 * walls and its decor. This is the lighter idea — a name and the venues filed
 * under it — and it is Visualise's own. The name is the wedding
 * ("Soumaly's wedding"); the concept is a folder.
 */
export interface VisualiseFolderSummary {
  readonly id: string
  readonly name: string
  /** A line or two about the wedding, shown under its name. Null when none was written. */
  readonly description: string | null
  /** Venues filed here that have not been archived. */
  readonly venueCount: number
  /**
   * The wedding's face: the picture chosen when it was created, and failing
   * that the newest venue's photo, so a wedding with venues always shows one.
   * Null only for an empty wedding with no picture of its own.
   */
  readonly coverUrl: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

/*
 * There is no request interface for the folder routes. Both are multipart —
 * the cover picture travels with the text — and `FormData.append` takes a
 * string whatever a type says, so an interface over it would describe a
 * guarantee it cannot make. The DTOs in the API are the contract, and the
 * client builds the body in one place (`folderForm`).
 */

/** One venue photo, and everything remembered about how it is being dressed. */
export interface VisualiseCanvasSummary {
  readonly id: string
  readonly name: string
  /**
   * The folder this venue is filed under, or null for Unfiled.
   *
   * An id that is not among the live folders — because that folder was
   * archived — also reads as Unfiled. The grouping is the client's, so
   * restoring a folder restores its venues without touching a canvas row.
   */
  readonly folderId: string | null
  readonly venueUrl: string
  readonly venueWidth: number
  readonly venueHeight: number
  /** Remembered per canvas, so the next theme is generated with the same answers. */
  readonly eventFunction: EventFunction
  readonly areaKind: AreaKind
  /** Remembered too: reopening the canvas shows the source that was used. */
  readonly source: StyleSource
  /** The one reference photo, when the source is a reference; stays when the source is switched. */
  readonly referenceUrl: string | null
  /**
   * The bare room, once the existing decoration has been stripped. A second
   * image beside the upload, never in its place — the original is always
   * there to go back to.
   */
  readonly cleanedUrl: string | null
  readonly cleanStatus: CleanStatus
  readonly cleanError: string | null
  /** Decimal string; what the cleaning cost, once it settled. */
  readonly cleanCostUsd: string
  /** Which photo renders read from. `cleaned` is only offered once one exists. */
  readonly baseImage: BaseImage
  /** The newest run, for the card: its picture and how far it got. */
  readonly lastRun: VisualisationSummary | null
  readonly runCount: number
  /** How many walkthrough films this canvas has; the list shows a badge when there are any. */
  readonly videoCount: number
  readonly createdAt: string
  readonly updatedAt: string
}

export interface VisualiseCanvasDetail extends VisualiseCanvasSummary {
  /**
   * Every run on this canvas, newest first. This is the cache the theme rail
   * reads: the newest run for a theme is what picking that theme shows, and a
   * theme with one is never generated again by accident.
   */
  readonly runs: readonly VisualisationDetail[]
}

/**
 * The run a source shows: the newest that did not fail, else the newest
 * failure — a failure is still an answer. `null` asks for the reference runs.
 */
export function latestRunFor<T extends VisualisationSummary>(runs: readonly T[], themeId: string | null): T | null {
  const mine = runs.filter((run) => run.themeId === themeId)
  return mine.find((run) => run.status !== 'failed') ?? mine[0] ?? null
}

/**
 * Starts a run on a canvas. With a `themeId` the look comes from that board
 * or preset; without one it comes from the canvas's reference photo, which
 * must have been uploaded. The function and area, when given, are also
 * remembered on the canvas.
 */
export interface CreateRunRequest {
  readonly themeId?: string
  readonly eventFunction?: EventFunction
  readonly areaKind?: AreaKind
  readonly notes?: string
  /** How many looks to render; the server caps it. */
  readonly count?: number
}

export interface UpdateCanvasRequest {
  readonly name?: string
  readonly eventFunction?: EventFunction
  readonly areaKind?: AreaKind
  readonly source?: StyleSource
  /** `cleaned` is refused until a cleaned image exists. */
  readonly baseImage?: BaseImage
  /**
   * Which folder to file this venue under. Absent leaves it where it is;
   * `null` takes it out of every folder.
   */
  readonly folderId?: string | null
}

/** Edits that call for a new brief. Either may be given; the notes outrank the theme. */
export interface RebriefVisualisationRequest {
  readonly notes?: string
  readonly concept?: string
}

// ---------------------------------------------------------------------------
// Walkthrough videos
// ---------------------------------------------------------------------------

/**
 * A short film of a dressed venue, made from one look.
 *
 * There is one kind of film: a slow walk through the venue with a camera, as
 * if someone had recorded it there today. The look is the first frame, shown
 * whole — never cropped — and the walk carries on from it through the rest
 * of the room. The length, quality, shape and sound are the user's to pick
 * from what the model actually supports, and every finished film is watched
 * by a second model before it is called a walkthrough.
 */
export type VisualiseVideoStatus = 'queued' | 'generating' | 'checking' | 'saving' | 'ready' | 'failed'
export const VIDEO_IN_PROGRESS: readonly VisualiseVideoStatus[] = ['queued', 'generating', 'checking', 'saving']

export type VideoResolution = '720p' | '1080p'
export const VIDEO_RESOLUTIONS: readonly VideoResolution[] = ['720p', '1080p']

export type VideoAspect = '16:9' | '9:16'
export const VIDEO_ASPECTS: readonly VideoAspect[] = ['16:9', '9:16']

/** What the modal asks for, and what the API validates against the model. */
export interface VideoSettings {
  readonly durationSeconds: number
  readonly resolution: VideoResolution
  readonly aspect: VideoAspect
  readonly audio: boolean
}

/**
 * What the configured model can actually do. The modal offers this and
 * nothing else, so a control never promises something the provider refuses.
 */
export interface VideoCapabilities {
  readonly configured: boolean
  /** Why not, when it is not: which variable is missing. */
  readonly reason: string | null
  readonly provider: string
  readonly model: string
  /** Shortest first: the default, because a short clip drifts least. */
  readonly durations: readonly number[]
  readonly resolutions: readonly VideoResolution[]
  readonly aspects: readonly VideoAspect[]
  readonly audio: boolean
}

/**
 * The second model's answer on whether the film is still the same venue.
 *
 * `unchecked` is honest rather than convenient: a film nobody could check is
 * never shown as one that passed.
 */
export type VideoVerdict = 'pass' | 'drift' | 'fail' | 'unchecked'

export interface VideoCheck {
  readonly verdict: VideoVerdict
  /** 0–1, how much of the venue survived; null when unchecked. */
  readonly score: number | null
  /** What changed, named: "a second chandelier appears", "the pillars bend". */
  readonly notes: readonly string[]
  /** How it was judged: the whole clip, stills from it, or not at all. */
  readonly method: 'video' | 'frames' | 'none'
}

export interface VisualiseVideoSummary {
  readonly id: string
  readonly canvasId: string
  /** The look it started from; null once that run has been removed. */
  readonly outputId: string | null
  /** The shot, as the server described it to the model. */
  readonly prompt: string
  readonly durationSeconds: number
  readonly resolution: VideoResolution
  readonly aspect: VideoAspect
  readonly audio: boolean
  readonly provider: string
  readonly model: string
  readonly status: VisualiseVideoStatus
  readonly error: string | null
  /** Where the film is, once it is stored. */
  readonly url: string | null
  /** The look, which is also the film's first frame. */
  readonly posterUrl: string | null
  readonly bytes: number | null
  readonly width: number | null
  readonly height: number | null
  readonly durationMs: number | null
  /** Decimal string, as everywhere money crosses the wire. */
  readonly costUsd: string
  readonly check: VideoCheck | null
  readonly createdAt: string
  readonly completedAt: string | null
}

/** The shot is always the walk; the request says what to film it at. */
export interface CreateVideoRequest extends VideoSettings {
  /** The look to start from; it must be on this canvas and ready. */
  readonly outputId: string
}

/**
 * What a walkthrough costs before it is asked for. `max` is two attempts,
 * because a film that drifts is retried once — the button says so rather than
 * surprising anyone with a second charge.
 */
export interface VideoEstimate {
  readonly configured: boolean
  readonly perAttemptUsd: string | null
  readonly maxUsd: string | null
}

/** A phone photo is a few megabytes; twenty leaves room for a good camera. */
export const VISUALISE_IMAGE_MAX_BYTES = 20 * 1024 * 1024
/** Anything bigger is downscaled on the way in: the models take ~1–2 MP and the rest is upload time. */
export const VISUALISE_MAX_PIXELS = 12_000_000
/** One look per Generate: each is judged and possibly retried, and a second look is a second click, not a default. */
export const VISUALISE_DEFAULT_OUTPUTS = 1
export const VISUALISE_NOTES_MAX = 600
export const VISUALISE_CANVAS_NAME_MAX = 80
/** A folder is named after a wedding; the same room as a venue name is plenty. */
export const VISUALISE_FOLDER_NAME_MAX = 80
/** A sentence or two under the name — who is marrying whom, when, where. Not an essay. */
export const VISUALISE_FOLDER_DESCRIPTION_MAX = 280
/**
 * A cover is a card-sized picture, never a source image, so it is capped far
 * below `VISUALISE_MAX_PIXELS`: every card on the Visualise index loads one,
 * and a 12 MP JPEG behind a 400 px thumbnail is pure page weight.
 */
export const VISUALISE_COVER_MAX_PIXELS = 1_200_000
/** What a canvas is dressed for until the user says otherwise; a preset with a function overrides it when picked. */
export const VISUALISE_DEFAULT_FUNCTION: EventFunction = 'reception'
export const VISUALISE_DEFAULT_AREA: AreaKind = 'hall'
