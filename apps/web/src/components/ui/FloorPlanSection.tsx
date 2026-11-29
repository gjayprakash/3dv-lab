import { useCallback, useState } from 'react'
import { FileText, LoaderCircle, PenLine, Replace, Ruler, TriangleAlert, X } from 'lucide-react'
import { api } from '../../api/client'
import { useStore } from '../../store/useStore'
import { useStudioUiStore } from '../../store/useStudioUiStore'
import { useIsMobile } from '../../hooks/useBreakpoint'
import { FloorPlanPicker } from './FloorPlanPicker'

/**
 * The studio's floor plan control.
 *
 * Plans are no longer uploaded here — they live in the user's library and are
 * chosen from it, so one building can be laid out several times. Choosing one
 * fetches its parsed walls and extrudes the venue from them.
 *
 * The longest-side field stays, because a PDF records no real-world scale: it
 * is the one number nothing can infer, and it belongs to the project rather
 * than to the library plan, since two venues may want the same drawing read at
 * different sizes.
 */
export function FloorPlanSection(): React.JSX.Element {
  const openPlanEditor = useStudioUiStore((state) => state.openPlanEditor)
  const isMobile = useIsMobile()
  const floorPlanId = useStore((state) => state.floorPlanId)
  const planFileName = useStore((state) => state.planFileName)
  const result = useStore((state) => state.planResult)
  const fitSize = useStore((state) => state.planFitSize)
  const loadPlan = useStore((state) => state.loadPlan)
  const rescalePlan = useStore((state) => state.rescalePlan)
  const clearPlan = useStore((state) => state.clearPlan)

  const [pickerOpen, setPickerOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loaded = (result?.paths.length ?? 0) > 0

  const select = useCallback(
    async (id: string): Promise<void> => {
      setLoading(true)
      setError(null)
      try {
        // The list only carries thumbnails and counts; the venue needs the walls.
        const detail = await api.getFloorPlan(id)
        loadPlan({
          id: detail.id,
          fileName: detail.fileName,
          fitSize: detail.fitSize,
          // Cloned out of the readonly wire types into the store's mutable ones.
          wallPaths: detail.wallPaths.map((path) => ({
            id: path.id,
            height: path.height,
            closed: path.closed,
            points: path.points.map((point) => ({ x: point.x, y: point.y })),
            ...(path.openings ? { openings: path.openings.map((opening) => ({ ...opening })) } : {}),
          })),
          pageCount: detail.pageCount,
        })
        setPickerOpen(false)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not load that floor plan.')
      } finally {
        setLoading(false)
      }
    },
    [loadPlan],
  )

  return (
    <div className="flex flex-col gap-2.5">
      {loaded ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-ink-700 bg-ink-950 px-2.5 py-2 text-[11.5px] text-slate-400">
          <span className="truncate">{planFileName ?? 'Floor plan'}</span>
          <button
            type="button"
            onClick={clearPlan}
            title="Remove this plan"
            className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 hover:bg-ink-800 hover:text-slate-100"
          >
            <X size={11} /> Remove
          </button>
        </div>
      ) : null}

      <button
        type="button"
        onClick={() => setPickerOpen(true)}
        disabled={loading}
        className={`flex items-center justify-center gap-2 rounded-lg border py-2.5 text-[12px] font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
          loaded
            ? 'border-ink-700 text-slate-300 hover:border-amber-400/50'
            : 'border-dashed border-ink-600 bg-ink-950 text-slate-400 hover:border-amber-400/60 hover:text-slate-200'
        }`}
      >
        {loading ? (
          <LoaderCircle size={15} className="animate-spin" />
        ) : loaded ? (
          <Replace size={14} />
        ) : (
          <FileText size={15} />
        )}
        {loading ? 'Extruding…' : loaded ? 'Change floor plan' : 'Choose a floor plan'}
      </button>

      {loaded && !isMobile ? (
        <button
          type="button"
          onClick={openPlanEditor}
          className="flex items-center justify-center gap-2 rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-[12.5px] font-medium text-slate-300 hover:border-amber-400/60 hover:text-amber-300"
        >
          <PenLine size={14} />
          Edit the plan
        </button>
      ) : null}
      {loaded && isMobile ? (
        <p className="rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-[11.5px] leading-snug text-slate-500">
          Editing the plan needs a larger screen — drawing a building to scale does not fit on a phone.
        </p>
      ) : null}

      <label className="flex items-center justify-between gap-2 text-[12px] text-slate-400">
        <span className="flex items-center gap-1.5">
          <Ruler size={13} /> Longest side
        </span>
        <span className="flex items-center gap-1.5">
          <input
            type="number"
            min={2}
            max={500}
            step={1}
            value={fitSize}
            onChange={(event) => {
              const next = Number(event.target.value)
              if (!Number.isFinite(next) || next <= 0) return
              rescalePlan(next)
            }}
            className="w-20 rounded-md border border-ink-600 bg-ink-950 px-2 py-1 text-right text-slate-100 outline-none focus:border-amber-400"
          />
          <span>m</span>
        </span>
      </label>

      {error ? (
        <p className="flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-[11.5px] text-red-200">
          <TriangleAlert size={14} className="mt-px shrink-0" />
          <span className="break-words">{error}</span>
        </p>
      ) : null}

      {loaded && result ? (
        <dl className="grid grid-cols-3 gap-1.5">
          {[
            { label: 'Walls', value: String(result.paths.length) },
            {
              label: 'Extents',
              value: `${result.size.width.toFixed(1)} x ${result.size.depth.toFixed(1)} m`,
            },
            { label: 'Pages', value: String(result.pageCount) },
          ].map((stat) => (
            <div key={stat.label} className="rounded-md bg-ink-950 px-2 py-1.5">
              <dt className="text-[10px] tracking-wide text-slate-500 uppercase">{stat.label}</dt>
              <dd className="mt-0.5 font-mono text-[11.5px] text-slate-100">{stat.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-[11px] text-slate-500">
          Pick one to build the venue from its walls.
        </p>
      )}

      <FloorPlanPicker
        open={pickerOpen}
        selectedId={floorPlanId}
        canClear={loaded}
        onSelect={(id) => void select(id)}
        onClear={() => {
          clearPlan()
          setPickerOpen(false)
        }}
        onClose={() => setPickerOpen(false)}
      />
    </div>
  )
}
