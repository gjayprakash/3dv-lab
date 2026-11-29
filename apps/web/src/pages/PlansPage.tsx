import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { Eye, Ruler, Sparkles, Trash2, TriangleAlert, Undo2 } from 'lucide-react'
import type { FloorPlanSummary } from '@venue/shared'
import { FLOOR_PLAN_NAME_MAX } from '@venue/shared'
import { useFloorPlansStore } from '../store/useFloorPlansStore'
import { FloorPlanDropzone } from '../components/ui/FloorPlanDropzone'
import { InlineRename } from '../components/ui/InlineRename'
import { PdfViewer, formatFileSize } from '../components/ui/PdfViewer'
import { SkeletonGrid } from '../components/ui/Skeleton'
import { PageHeader } from '../components/ui/PageHeader'
import type { PdfViewerDoc } from '../components/ui/PdfViewer'

/** The header line under a plan's title in the viewer. */
function subtitleFor(plan: FloorPlanSummary): string {
  const size = formatFileSize(plan.fileSize)
  return [
    plan.fileName,
    `${plan.pageCount} page${plan.pageCount === 1 ? '' : 's'}`,
    ...(size ? [size] : []),
  ].join(' · ')
}

/**
 * The floor plan library.
 *
 * Plans live here rather than inside a project: one building is often laid out
 * more than once — a ceremony arrangement and a reception arrangement of the
 * same hall — and each of those is a project built from this one drawing.
 */
export function PlansPage(): React.JSX.Element {
  const items = useFloorPlansStore((state) => state.items)
  const status = useFloorPlansStore((state) => state.status)
  const error = useFloorPlansStore((state) => state.error)
  const load = useFloorPlansStore((state) => state.load)
  const rename = useFloorPlansStore((state) => state.rename)
  const remove = useFloorPlansStore((state) => state.remove)
  const revertCleanup = useFloorPlansStore((state) => state.revertCleanup)

  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const [pendingRevert, setPendingRevert] = useState<string | null>(null)
  const [viewing, setViewing] = useState<PdfViewerDoc | null>(null)

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-8 py-10">
        <PageHeader
          icon={Ruler}
          title="Floor Plans"
          subtitle="Upload a vector plan once and reuse it across venues. The walls are traced from the page and extruded in the studio."
        />

        <div className="anim-rise anim-stagger mt-6" style={{ '--i': 2 } as CSSProperties}>
          <FloorPlanDropzone />
        </div>

        {error ? (
          <p className="anim-rise mt-5 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-[12.5px] text-red-200">
            <TriangleAlert size={15} className="mt-px shrink-0" /> {error}
          </p>
        ) : null}

        {status === 'loading' && items.length === 0 ? <SkeletonGrid count={3} /> : null}

        {status === 'ready' && items.length === 0 ? (
          <div className="anim-rise mt-8 flex flex-col items-center gap-3 rounded-xl border border-dashed border-ink-700 py-14 text-center">
            <Ruler size={24} className="animate-[breathe_3s_ease-in-out_infinite] text-amber-400" />
            <p className="text-[14px] font-medium text-slate-200">No floor plans yet</p>
            <p className="max-w-sm text-[12.5px] text-slate-500">
              Drop a PDF above. Its wall lines become a 3D venue you can walk through and
              decorate.
            </p>
          </div>
        ) : null}

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((plan, index) => (
            <article
              key={plan.id}
              style={{ '--i': index } as CSSProperties}
              className="anim-rise anim-stagger group flex flex-col overflow-hidden rounded-xl border border-ink-700 bg-ink-900 transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-400/50 hover:shadow-xl hover:shadow-black/40"
            >
              <div className="relative aspect-[4/3] bg-ink-950">
                <img
                  src={plan.thumbnail}
                  alt={`Floor plan: ${plan.name}`}
                  className="h-full w-full object-contain p-2 transition-transform duration-500 group-hover:scale-[1.04]"
                  loading="lazy"
                />
                {/* The thumbnail is the traced walls, which is what gets built;
                    the eye opens the drawing those walls were read from. */}
                <button
                  type="button"
                  onClick={() =>
                    setViewing({
                      title: plan.name,
                      subtitle: subtitleFor(plan),
                      fileUrl: plan.fileUrl,
                      fileName: plan.fileName,
                      fallback: (
                        <p className="flex items-center gap-2 text-[13px] text-slate-400">
                          <TriangleAlert size={16} className="text-amber-400" /> The original PDF
                          was not archived for this plan.
                        </p>
                      ),
                    })
                  }
                  title={
                    plan.hasFile
                      ? 'View the original drawing'
                      : 'Original PDF not archived for this plan'
                  }
                  aria-label={`View ${plan.name}`}
                  className="absolute top-2 right-2 flex h-8 w-8 items-center justify-center rounded-lg border border-ink-600 bg-ink-950/85 text-slate-300 backdrop-blur transition hover:border-amber-400 hover:text-amber-400"
                >
                  <Eye size={15} />
                </button>
                <span className="absolute bottom-2 left-2 rounded-md bg-ink-950/85 px-1.5 py-0.5 text-[10.5px] text-slate-300 backdrop-blur">
                  {plan.wallCount} walls
                </span>
                {plan.cleanedWithAi ? (
                  <span
                    title="Cleaned by the drafter; the parser's own reading is kept and can be restored"
                    className="absolute bottom-2 right-2 flex items-center gap-1 rounded-md bg-ink-950/85 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-300 backdrop-blur"
                  >
                    <Sparkles size={10} /> AI cleaned
                  </span>
                ) : null}
              </div>

              <div className="flex flex-1 flex-col gap-2.5 border-t border-ink-700 p-3">
                <InlineRename maxLength={FLOOR_PLAN_NAME_MAX} value={plan.name} onCommit={(next) => void rename(plan.id, next)} />

                <p className="font-mono text-[11px] text-slate-500">
                  {plan.width.toFixed(1)} x {plan.depth.toFixed(1)} m at {plan.fitSize} m
                </p>

                <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                  <span className="min-w-0 truncate text-[11px] text-slate-600">{plan.fileName}</span>
                  <span className="flex shrink-0 items-center gap-1">
                  {plan.cleanedWithAi ? (
                    /* Two-step like delete: reverting throws the cleaned
                       reading away, and the drafter is not free to ask again. */
                    <button
                      type="button"
                      onClick={() => {
                        if (pendingRevert === plan.id) {
                          void revertCleanup(plan.id)
                          setPendingRevert(null)
                        } else {
                          setPendingRevert(plan.id)
                        }
                      }}
                      onBlur={() => setPendingRevert((id) => (id === plan.id ? null : id))}
                      title="Restore the parser's own walls"
                      className={`flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-[11px] transition ${
                        pendingRevert === plan.id
                          ? 'bg-amber-400/20 text-amber-200'
                          : 'text-slate-600 hover:text-amber-300'
                      }`}
                    >
                      <Undo2 size={12} />
                      {pendingRevert === plan.id ? 'Confirm' : 'Revert'}
                    </button>
                  ) : null}
                  {/* Two-step delete: the second click confirms, so a plan is
                      never lost to one misclick. */}
                  <button
                    type="button"
                    onClick={() => {
                      if (pendingDelete === plan.id) {
                        void remove(plan.id)
                        setPendingDelete(null)
                      } else {
                        setPendingDelete(plan.id)
                      }
                    }}
                    onBlur={() => setPendingDelete((id) => (id === plan.id ? null : id))}
                    className={`flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-[11px] transition ${
                      pendingDelete === plan.id
                        ? 'bg-red-500/20 text-red-300'
                        : 'text-slate-600 hover:text-red-300'
                    }`}
                  >
                    <Trash2 size={12} />
                    {pendingDelete === plan.id ? 'Confirm' : 'Delete'}
                  </button>
                  </span>
                </div>
              </div>
            </article>
          ))}
        </div>

        {items.length > 0 ? (
          <p className="mt-6 text-[11.5px] text-slate-600">
            The thumbnail shows the traced walls, not the page — a drawing that traced to nothing
            looks empty here. Venues keep their own copy of the geometry, so deleting a plan never
            changes a project already built from it.
          </p>
        ) : null}

        <PdfViewer doc={viewing} onClose={() => setViewing(null)} />
      </div>
    </div>
  )
}
