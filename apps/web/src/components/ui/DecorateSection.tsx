import { useEffect, useMemo, useRef, useState } from 'react'
import { LoaderCircle, RotateCcw, Sparkles, Trash2, TriangleAlert, Undo2, Wand2 } from 'lucide-react'
import type { AiUsageReceipt as Receipt, DecorPreset, DecorateDensity, DecorateLayout, DecorationPlan, RoomBrief, RoomType } from '@venue/shared'
import { asksForBlack } from '@venue/shared'
import { ApiRequestError, api, apiErrorMessage } from '../../api/client'
import { getTheme } from '../../assets/themes'
import { useAiUsageStore } from '../../store/useAiUsageStore'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'
import { useDecorPresetsStore } from '../../store/useDecorPresetsStore'
import { useMoodBoardScanStore } from '../../store/useMoodBoardScanStore'
import { useVenueAnalysisStore } from '../../store/useVenueAnalysisStore'
import { useProjectStore } from '../../store/useProjectStore'
import { useStore } from '../../store/useStore'
import { selectPalette, useVenueStore } from '../../store/useVenueStore'
import { SegmentedControl } from './SegmentedControl'
import { boardObjectsFromScan, buildRoomBrief } from '../../utils/decorate/brief'
import { rasterizeFloor, roomAt } from '../../utils/decorate/floor'
import { expandPlan } from '../../utils/decorate/expand'
import { PRESETS, presetById, presetPlan, type PresetId } from '../../utils/decorate/presets'
import { refinePlan } from '../../utils/decorate/refine'
import { surfacesFor } from '../../utils/decorate/surfaces'
import { validatePlacement } from '../../utils/decorate/validate'
import { planBounds } from '../../utils/wallGeometry'
import { AiUsageReceipt } from './AiUsageReceipt'

const DENSITIES: readonly { readonly id: DecorateDensity; readonly label: string }[] = [
  { id: 'minimal', label: 'Minimal' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'lavish', label: 'Lavish' },
]

const LAYOUTS: readonly { readonly id: DecorateLayout; readonly label: string }[] = [
  { id: 'ceremony', label: 'Ceremony' },
  { id: 'reception', label: 'Reception' },
  { id: 'cocktail', label: 'Cocktail' },
  { id: 'ceremony-reception', label: 'Both' },
]

type Phase = 'idle' | 'pending' | 'done' | 'error'

interface Result {
  readonly styleName: string
  readonly rationale: string
  readonly count: number
  /** Whether the room shows a preset as chosen or the stylist's refinement of it. */
  readonly source: 'model' | 'preset'
}

/** What dresses the room now: the plan as last applied, and what to call it. */
interface Dressing {
  readonly name: string
  readonly layout: DecorateLayout
  readonly plan: DecorationPlan
}

/**
 * Two ways to dress the room, each complete on its own.
 *
 * A preset dresses the room in one click — instantly, deterministically, no
 * model. Without a mood board the presets are the built-in Indian-wedding
 * dressings; with one, they are the dressings the stylist designed from that
 * board, saved in the library so designing is paid for once and applying is
 * free, with the built-ins a step behind.
 *
 * "Decorate with AI" designs the room itself, from the floor plan, the mood
 * board and whatever the notes ask for — "white and black" is honoured, not
 * snapped back to the house palette — in the chosen layout and density. No
 * preset is applied first. Only when the user has chosen a preset does the
 * stylist refine it instead: that plan is sent as the base and the answer is
 * folded back over it so every zone the preset placed survives. The result can
 * only be more than the preset; if the call fails the preset stays, with the
 * error beside it. Every placed item is ordinary `PlacedDecor`, so the rest of
 * the sidebar works on it unchanged.
 */
export function DecorateSection(): React.JSX.Element {
  const wallPaths = useStore((state) => state.wallPaths)
  const moodBoard = useVenueStore((state) => state.moodBoard)
  const activeThemeId = useVenueStore((state) => state.activeThemeId)
  const palette = useVenueStore(selectPalette)
  const applyPlan = useVenueStore((state) => state.applyPlan)
  const undoDecorate = useVenueStore((state) => state.undoDecorate)
  const clearAiDecor = useVenueStore((state) => state.clearAiDecor)
  const canUndo = useVenueStore((state) => state.lastDecorateSnapshot !== null)
  const aiCount = useVenueStore((state) => state.decor.filter((item) => item.aiPlaced).length)

  const saved = useDecorPresetsStore((state) => state.items)
  const savedStatus = useDecorPresetsStore((state) => state.status)
  const savedError = useDecorPresetsStore((state) => state.error)
  const generating = useDecorPresetsStore((state) => state.generating)
  const loadSaved = useDecorPresetsStore((state) => state.load)
  const scan = useMoodBoardScanStore((state) => state.scan)
  const analysis = useVenueAnalysisStore((state) => state.analysis)
  const analysisCentres = useVenueAnalysisStore((state) => state.centres)
  const loadAnalysis = useVenueAnalysisStore((state) => state.load)
  const loadScan = useMoodBoardScanStore((state) => state.load)
  const generateSaved = useDecorPresetsStore((state) => state.generate)
  const removeSaved = useDecorPresetsStore((state) => state.remove)
  const clearSavedError = useDecorPresetsStore((state) => state.clearError)
  const projectId = useProjectStore((state) => state.project?.id ?? null)
  const bumpUsage = useAiUsageStore((state) => state.bump)
  const catalogue = useDecorCatalogStore((state) => state.items)

  const [density, setDensity] = useState<DecorateDensity>('balanced')
  /** For the stylist, designing or designing a preset; a chosen preset keeps its own. */
  const [layout, setLayout] = useState<DecorateLayout>('reception')
  const [applied, setApplied] = useState<string | null>(null)
  const [notes, setNotes] = useState('')
  const [keepMine, setKeepMine] = useState(false)
  const [phase, setPhase] = useState<Phase>('idle')
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** What the last stylist call cost — shown under its result, or in red under its error. */
  const [usage, setUsage] = useState<Receipt | null>(null)

  // A fresh seed per session, then +1 per "Try another": varies the answer and
  // defeats any caching in the gateway.
  const seed = useRef(Math.floor(Math.random() * 1_000_000))
  // A later click supersedes an earlier request still in flight.
  const run = useRef(0)
  const dressing = useRef<Dressing | null>(null)

  const bounds = useMemo(() => planBounds(wallPaths), [wallPaths])
  const hasPlan = wallPaths.length > 0 && bounds !== null
  const boardReady = moodBoard.status === 'ready'
  // A board from the library can have dressings filed under it; a legacy board
  // embedded in an old project cannot, and gets the built-ins.
  const boardId = boardReady ? moodBoard.id : null
  const boardName = moodBoard.fileName ?? 'your mood board'
  const sourceName = boardReady ? boardName : (getTheme(activeThemeId)?.name ?? 'the active theme')

  useEffect(() => {
    if (boardId) void loadSaved(boardId)
  }, [boardId, loadSaved])

  // The board's own scan, when it has one: the pieces it shows beat anything
  // read off a single page's pixels.
  useEffect(() => {
    if (boardId) void loadScan(boardId)
  }, [boardId, loadScan])

  // What the venue is, asked once when the plan loads rather than when a
  // preset is pressed — a preset has to stay instant and free.
  useEffect(() => {
    if (!projectId || !bounds || wallPaths.length === 0) return
    const wallIds = wallPaths.flatMap((path) => {
      const count = path.points.length
      const limit = path.closed ? count : count - 1
      return Array.from({ length: Math.max(0, limit) }, (_, index) => `${path.id}#${index}`)
    })
    void loadAnalysis(projectId, wallPaths, bounds, wallIds)
  }, [projectId, bounds, wallPaths, loadAnalysis])

  /**
   * Which room of the decorate raster an analysed room stands in.
   *
   * The two segmentations are not the same and their ids come from different
   * places; where a room's middle lands is what ties them together.
   */
  const locator = (brief: RoomBrief): ((analysisRoomId: string) => string | null) => {
    const grid = rasterizeFloor(
      brief.walls,
      { minX: brief.bounds.minX, maxX: brief.bounds.maxX, minY: -brief.bounds.maxZ, maxY: -brief.bounds.minZ },
      brief.axis.x,
      brief.axis.y,
    )
    return (id) => {
      const centre = analysisCentres[id]
      return centre ? (roomAt(grid, centre[0], centre[1])?.id ?? null) : null
    }
  }

  /**
   * What the analysis called each room, against the raster's own ids — built
   * from a brief with no types in it, which is the only way to know which
   * room is which before there is a brief to read.
   */
  const analysedTypes = useMemo(() => {
    const out = new Map<string, { type: RoomType; name: string }>()
    if (!analysis || !bounds || wallPaths.length === 0) return out
    const plain = buildRoomBrief(wallPaths, bounds, palette, null, catalogue)
    const locate = locator(plain)
    for (const room of analysis.rooms) {
      const here = locate(room.id)
      if (here !== null && !out.has(here)) out.set(here, { type: room.type, name: room.name })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis, bounds, wallPaths, palette, catalogue])

  const briefNow = (base?: DecorationPlan | null): RoomBrief | null =>
    bounds
      ? buildRoomBrief(wallPaths, bounds, palette, boardReady ? moodBoard.preview : null, catalogue, {
          layout,
          base: base ?? dressing.current?.plan ?? null,
          boardObjects: scan?.status === 'ready' ? boardObjectsFromScan(scan.objects) : [],
          roomTypes: analysedTypes,
          onCatalogueCut: (cut) => {
            if (cut.dropped > 0) {
              console.info(`decorate: catalogue cut to ${cut.sent} of ${cut.sent + cut.dropped} for this request`)
            }
          },
        })
      : null

  const apply = (plan: DecorationPlan, brief: RoomBrief): number => {
    if (!bounds) return 0
    const items = validatePlacement(
      expandPlan(plan, brief, brief.catalogue, { wallHeight: bounds.height, density }),
      brief.walls,
      brief.catalogue,
    )
    const surfaces = surfacesFor(plan, brief, wallPaths, brief.moodBoardImage !== null)
    applyPlan(items, surfaces, keepMine ? 'keep' : 'replace')
    return items.length
  }

  /** Dresses the room with a plan and remembers it as the base for the stylist. */
  const dress = (key: string, next: Dressing, tagline: string): RoomBrief | null => {
    const brief = briefNow(next.plan)
    if (!brief || !hasPlan) return null
    run.current += 1
    const count = apply(next.plan, brief)
    dressing.current = next
    setApplied(key)
    setPhase('idle')
    setError(null)
    setResult({ styleName: next.name, rationale: tagline, count, source: 'preset' })
    return brief
  }

  const applyBuiltIn = (id: PresetId): RoomBrief | null => {
    const preset = presetById(id)
    // The room graph decides what each room off the hall is for, so a preset
    // dresses the whole venue without a model call.
    const first = briefNow()
    const rooms = first?.rooms ?? []
    const locate = first ? locator(first) : undefined
    return dress(
      id,
      { name: preset.name, layout: preset.layout, plan: presetPlan(id, density, palette, rooms, analysis, locate) },
      preset.tagline,
    )
  }

  const applySaved = (preset: DecorPreset): RoomBrief | null =>
    dress(preset.id, { name: preset.name, layout: preset.layout, plan: preset.plan }, preset.tagline)

  /** One model call: the stylist designs a dressing from the board, and it is kept. */
  const generate = async (): Promise<void> => {
    const brief = briefNow()
    if (!brief || !hasPlan || !boardId) return
    run.current += 1
    setError(null)
    const created = await generateSaved({
      brief,
      layout,
      density,
      notes: notes.trim() || undefined,
      seed: seed.current,
      moodBoardId: boardId,
      ...(projectId ? { projectId } : {}),
    })
    if (created) applySaved(created)
  }

  const refine = async (): Promise<void> => {
    const brief = briefNow()
    if (!brief || !hasPlan) return
    // Only a preset the user chose is refined. Otherwise the stylist designs
    // the room itself — no preset goes down first.
    const base = applied !== null ? dressing.current : null
    const chosenLayout = base?.layout ?? layout

    const id = ++run.current
    setPhase('pending')
    setError(null)
    setUsage(null)
    try {
      const answer = await api.decorate({
        brief,
        layout: chosenLayout,
        density,
        notes: notes.trim() || undefined,
        seed: seed.current,
        ...(base ? { base: base.plan } : {}),
        ...(projectId ? { projectId } : {}),
      })
      bumpUsage()
      if (id !== run.current) return
      const plan = base ? refinePlan(base.plan, answer.plan, { keepBlack: asksForBlack(notes) }) : answer.plan
      const count = apply(plan, brief)
      dressing.current = { name: plan.styleName, layout: chosenLayout, plan }
      setResult({ styleName: plan.styleName, rationale: plan.rationale, count, source: 'model' })
      setUsage(answer.usage)
      setPhase('done')
    } catch (cause) {
      bumpUsage()
      if (id !== run.current) return
      setError(apiErrorMessage(cause))
      // A refused call is still on the bill; the receipt says how much.
      setUsage(cause instanceof ApiRequestError ? cause.usage : null)
      setPhase('error')
    }
  }

  const tryAnother = (): void => {
    seed.current += 1
    void refine()
  }

  const reset = (): void => {
    dressing.current = null
    setApplied(null)
    setResult(null)
    setError(null)
    setUsage(null)
    setPhase('idle')
  }

  const undo = (): void => {
    undoDecorate()
    reset()
  }

  const clear = (): void => {
    clearAiDecor()
    reset()
  }

  const pending = phase === 'pending' || generating
  const refining = applied !== null && dressing.current !== null
  const dressedName = dressing.current?.name ?? null
  const layoutLabel = LAYOUTS.find((option) => option.id === layout)?.label ?? layout

  return (
    <div className="flex flex-col gap-2.5">
      <SegmentedControl label="Density" options={DENSITIES} value={density} onChange={setDensity} disabled={pending} />
      <SegmentedControl label="Layout" options={LAYOUTS} value={layout} onChange={setLayout} disabled={pending} />

      {boardId ? (
        <div className="flex flex-col gap-1.5" role="group" aria-label="Presets from your mood board">
          <p className="text-[10.5px] tracking-wide text-slate-500 uppercase">
            From <span className="text-slate-300 normal-case">{boardName}</span>
          </p>
          {savedStatus === 'loading' && saved.length === 0 ? (
            <p className="flex items-center gap-2 text-[11.5px] text-slate-500">
              <LoaderCircle size={12} className="animate-spin" /> Looking up its dressings…
            </p>
          ) : null}
          {saved.map((preset) => (
            <div key={preset.id} className="flex items-stretch gap-1">
              <PresetCard
                name={preset.name}
                tagline={preset.tagline}
                meta={LAYOUTS.find((layout) => layout.id === preset.layout)?.label}
                active={applied === preset.id}
                disabled={!hasPlan || pending}
                onClick={() => applySaved(preset)}
              />
              <button
                type="button"
                onClick={() => void removeSaved(preset.id)}
                disabled={pending}
                title="Delete this preset"
                aria-label={`Delete ${preset.name}`}
                className="flex items-center rounded-lg border border-ink-700 px-2 text-slate-500 transition hover:border-red-400/50 hover:text-red-200 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          {savedStatus === 'ready' && saved.length === 0 ? (
            <p className="text-[11.5px] text-slate-500">
              No dressings designed from this board yet. Have the stylist design one — it is saved, and
              applying it again costs nothing.
            </p>
          ) : null}

          <div className="mt-0.5 flex flex-col gap-1.5 rounded-lg border border-dashed border-ink-600 p-2">
            <button
              type="button"
              onClick={() => void generate()}
              disabled={!hasPlan || pending}
              title={hasPlan ? undefined : 'Load a floor plan to decorate'}
              className="flex items-center justify-center gap-2 rounded-md border border-amber-400/60 py-2 text-[12px] font-medium text-amber-200 transition-all duration-200 hover:bg-amber-400/10 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100"
            >
              {generating ? <LoaderCircle size={14} className="animate-spin" /> : <Wand2 size={14} />}
              {generating ? 'Designing from the board…' : 'Design a preset from this board'}
            </button>
          </div>

          {savedError ? (
            <p className="anim-rise flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-[11.5px] text-red-200">
              <TriangleAlert size={14} className="mt-px shrink-0" />
              <span className="break-words">{savedError}</span>
              <button type="button" onClick={clearSavedError} className="ml-auto shrink-0 underline">
                Dismiss
              </button>
            </p>
          ) : null}

          <p className="mt-1 text-[10.5px] tracking-wide text-slate-500 uppercase">Or a built-in dressing</p>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyBuiltIn(preset.id)}
                disabled={!hasPlan || pending}
                aria-pressed={applied === preset.id}
                title={preset.tagline}
                className={`rounded-md border px-2 py-1 text-[11.5px] transition hover:border-amber-400/50 disabled:cursor-not-allowed disabled:opacity-40 ${
                  applied === preset.id ? 'border-amber-400 bg-amber-400/10 text-slate-100' : 'border-ink-700 text-slate-300'
                }`}
              >
                {preset.name}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5" role="group" aria-label="Presets">
          <p className="text-[10.5px] tracking-wide text-slate-500 uppercase">Presets · one click dresses the room</p>
          {PRESETS.map((preset) => (
            <PresetCard
              key={preset.id}
              name={preset.name}
              tagline={preset.tagline}
              active={applied === preset.id}
              disabled={!hasPlan || pending}
              onClick={() => applyBuiltIn(preset.id)}
            />
          ))}
          <p className="text-[11px] text-slate-500">
            Apply a mood board to have the stylist design presets from it instead.
          </p>
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-ink-700 pt-2.5">
        <p className="text-[10.5px] tracking-wide text-slate-500 uppercase">Or let the stylist design it</p>
        <input
          type="text"
          value={notes}
          maxLength={300}
          disabled={pending}
          onChange={(event) => setNotes(event.target.value)}
          placeholder="Notes for the stylist — e.g. white and black, more florals, softer lighting"
          className="rounded-md border border-ink-600 bg-ink-950 px-2.5 py-1.5 text-[12px] text-slate-100 outline-none transition-all duration-200 placeholder:text-slate-600 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20 disabled:opacity-60"
        />

        <label className="flex items-center gap-2 text-[12px] text-slate-400">
          <input
            type="checkbox"
            checked={keepMine}
            disabled={pending}
            onChange={(event) => setKeepMine(event.target.checked)}
            className="h-3.5 w-3.5 accent-amber-400"
          />
          Keep my items
        </label>

        <button
          type="button"
          onClick={() => void refine()}
          disabled={!hasPlan || pending}
          title={hasPlan ? undefined : 'Load a floor plan to decorate'}
          className="flex items-center justify-center gap-2 rounded-lg bg-amber-400 py-2.5 text-[12.5px] font-semibold text-ink-950 shadow-lg shadow-amber-400/20 transition-all duration-200 hover:bg-amber-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none disabled:active:scale-100"
        >
          {phase === 'pending' ? <LoaderCircle size={15} className="animate-spin" /> : <Sparkles size={15} />}
          {phase === 'pending' ? 'Styling…' : 'Decorate with AI'}
        </button>

        <p className="text-[11px] text-slate-500">
          {hasPlan ? (
            refining ? (
              <>
                Refines <span className="text-slate-300">{dressedName}</span>: richer colours, more florals, drapes and
                light. Nothing it placed is taken away. Colours from <span className="text-slate-300">{sourceName}</span>
                , or whatever your notes ask for.
              </>
            ) : (
              <>
                Designs the room from the floor plan{boardReady ? ' and your mood board' : ''} — {layoutLabel},{' '}
                {density}. Colours from <span className="text-slate-300">{sourceName}</span>, or whatever your notes
                ask for.
              </>
            )
          ) : (
            'Load a floor plan to decorate'
          )}
        </p>
      </div>

      {phase === 'pending' ? (
        <p className="anim-fade flex items-center gap-2 text-[11.5px] text-slate-400">
          <LoaderCircle size={13} className="animate-spin text-amber-400" />
          {boardReady ? 'Reading your mood board… dressing the room…' : 'Dressing the room…'}
        </p>
      ) : null}

      {error ? (
        <div className="anim-rise flex flex-col gap-1.5 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-[11.5px] text-red-200">
          <p className="flex items-start gap-2">
            <TriangleAlert size={14} className="mt-px shrink-0" />
            <span className="break-words">{error} The preset stays as it is.</span>
          </p>
          <AiUsageReceipt receipt={usage} failed />
        </div>
      ) : null}

      {result ? (
        <div className="anim-rise flex flex-col gap-2 rounded-lg border border-ink-700 bg-ink-950 p-2.5">
          <div>
            <p className="text-[12.5px] font-medium text-slate-100">{result.styleName}</p>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-400">{result.rationale}</p>
            <p className="mt-1 text-[10.5px] tracking-wide text-slate-500 uppercase">
              {result.count} items · {result.source === 'model' ? 'refined by the stylist' : 'preset'}
            </p>
            {result.source === 'model' ? <AiUsageReceipt receipt={usage} className="mt-1.5" /> : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <SmallButton onClick={tryAnother} disabled={pending || !hasPlan} icon={RotateCcw}>
              Try another
            </SmallButton>
            <SmallButton onClick={undo} disabled={!canUndo || pending} icon={Undo2}>
              Undo
            </SmallButton>
            <SmallButton onClick={clear} disabled={aiCount === 0 || pending} icon={Trash2}>
              Clear AI items
            </SmallButton>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function PresetCard({
  name,
  tagline,
  meta,
  active,
  disabled,
  onClick,
}: {
  readonly name: string
  readonly tagline: string
  readonly meta?: string | undefined
  readonly active: boolean
  readonly disabled: boolean
  readonly onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      title={disabled ? 'Load a floor plan to decorate' : undefined}
      className={`flex min-w-0 flex-1 flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-all duration-200 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100 ${
        active ? 'border-amber-400 bg-amber-400/10' : 'border-ink-700 bg-ink-950 hover:border-amber-400/50'
      }`}
    >
      <span className="flex w-full items-baseline justify-between gap-2">
        <span className="truncate text-[12.5px] font-medium text-slate-100">{name}</span>
        {meta ? <span className="shrink-0 text-[10px] tracking-wide text-slate-500 uppercase">{meta}</span> : null}
      </span>
      <span className="text-[11px] leading-snug text-slate-400">{tagline}</span>
    </button>
  )
}

function SmallButton({
  onClick,
  disabled,
  icon: Icon,
  children,
}: {
  readonly onClick: () => void
  readonly disabled: boolean
  readonly icon: typeof Sparkles
  readonly children: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-center gap-1.5 rounded-md border border-ink-700 px-2 py-1 text-[11.5px] text-slate-300 transition hover:border-amber-400/50 hover:text-slate-100 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100"
    >
      <Icon size={12} /> {children}
    </button>
  )
}
