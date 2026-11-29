import { useEffect, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  LayoutGrid,
  LoaderCircle,
  Plus,
  Shapes,
  Sparkles,
  Trash2,
  TriangleAlert,
  Wallpaper,
} from 'lucide-react'
import { useAuthStore } from '../store/useAuthStore'
import { useProjectsStore } from '../store/useProjectsStore'
import { useProjectStore } from '../store/useProjectStore'
import { SkeletonGrid } from '../components/ui/Skeleton'
import { PageHeader } from '../components/ui/PageHeader'
import { useAutoTour } from '../tour/useAutoTour'
import { formatUsd } from '../utils/aiUsageFormat'

function formatWhen(iso: string): string {
  const then = new Date(iso).getTime()
  const minutes = Math.round((Date.now() - then) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d ago`
  return new Date(iso).toLocaleDateString()
}

/** Home: the signed-in user's venue projects. */
export function ProjectsPage(): React.JSX.Element {
  const user = useAuthStore((state) => state.user)
  const items = useProjectsStore((state) => state.items)
  const status = useProjectsStore((state) => state.status)
  const error = useProjectsStore((state) => state.error)
  const creating = useProjectsStore((state) => state.creating)
  const load = useProjectsStore((state) => state.load)
  const create = useProjectsStore((state) => state.create)
  const remove = useProjectsStore((state) => state.remove)
  const closeProject = useProjectStore((state) => state.close)

  const [name, setName] = useState('')
  const [composing, setComposing] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const navigate = useNavigate()

  // A new account lands here first; the tour waits for the list to settle —
  // or for a cached one to be on screen, which is just as much to point at.
  useAutoTour('projects', status !== 'loading' || items.length > 0)

  useEffect(() => {
    void load()
    // Landing here means no project is open; clear the studio so a stale scene
    // cannot bleed into the next project that is opened.
    closeProject()
  }, [load, closeProject])

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    const id = await create(trimmed)
    if (id) {
      setName('')
      setComposing(false)
      navigate(`/projects/${id}`)
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-8 py-10">
        <PageHeader
          icon={LayoutGrid}
          title={user ? `${user.name.split(' ')[0]}'s projects` : 'Projects'}
          subtitle="Each project holds a floor plan, a mood board and everything you place in the room."
        >
          {!composing ? (
            <button
              type="button"
              onClick={() => setComposing(true)}
              data-tour="new-project"
              className="group flex items-center gap-2 rounded-lg bg-amber-400 px-3.5 py-2 text-[13px] font-semibold text-ink-950 transition-all duration-200 hover:bg-amber-300 hover:shadow-lg hover:shadow-amber-400/20 active:scale-[0.97]"
            >
              <Plus size={15} className="transition-transform duration-300 group-hover:rotate-90" /> New
              project
            </button>
          ) : null}
        </PageHeader>

        {composing ? (
          <form
            onSubmit={(event) => void submit(event)}
            className="anim-rise mt-6 flex flex-wrap items-center gap-2 rounded-xl border border-ink-700 bg-ink-900 p-3"
          >
            <input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Project name — e.g. Rose Garden Wedding"
              className="min-w-0 flex-1 rounded-lg border border-ink-600 bg-ink-950 px-3 py-2 text-[13px] text-slate-100 outline-none transition-all duration-200 placeholder:text-slate-600 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20"
            />
            <button
              type="submit"
              disabled={creating || !name.trim()}
              className="flex items-center gap-2 rounded-lg bg-amber-400 px-3.5 py-2 text-[13px] font-semibold text-ink-950 transition-all duration-200 hover:bg-amber-300 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100"
            >
              {creating ? <LoaderCircle size={14} className="animate-spin" /> : null}
              Create
            </button>
            <button
              type="button"
              onClick={() => {
                setComposing(false)
                setName('')
              }}
              className="rounded-lg border border-ink-700 px-3 py-2 text-[13px] text-slate-400 transition-colors hover:border-slate-500 hover:text-slate-200"
            >
              Cancel
            </button>
          </form>
        ) : null}

        {error ? (
          <p className="anim-rise mt-5 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-[12.5px] text-red-200">
            <TriangleAlert size={15} className="mt-px shrink-0" /> {error}
          </p>
        ) : null}

        {/* Only for a genuinely cold list. A revisit already has one, and
            replacing it with a skeleton to fetch the same rows again is a
            flicker that says "gone" about something that is still there. The
            refresh happens behind it. */}
        {status === 'loading' && items.length === 0 ? <SkeletonGrid count={6} media={false} /> : null}

        {status === 'ready' && items.length === 0 ? (
          <div className="anim-rise mt-10 flex flex-col items-center gap-3 rounded-xl border border-dashed border-ink-700 py-16 text-center">
            <LayoutGrid size={26} className="animate-[breathe_3s_ease-in-out_infinite] text-amber-400" />
            <p className="text-[14px] font-medium text-slate-200">No projects yet</p>
            <p className="max-w-sm text-[12.5px] text-slate-500">
              Create one, then upload a floor plan PDF to extrude it into a room you can theme and
              walk through.
            </p>
          </div>
        ) : null}

        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((project, index) => (
            <article
              key={project.id}
              style={{ '--i': index } as CSSProperties}
              className="anim-rise anim-stagger group flex flex-col rounded-xl border border-ink-700 bg-ink-900 transition-all duration-200 hover:-translate-y-0.5 hover:border-amber-400/50 hover:shadow-xl hover:shadow-black/40"
            >
              <button
                type="button"
                onClick={() => navigate(`/projects/${project.id}`)}
                className="flex-1 p-4 text-left"
              >
                <h2 className="truncate text-[14px] font-semibold text-slate-100 transition-colors group-hover:text-amber-400">
                  {project.name}
                </h2>
                {project.description ? (
                  <p className="mt-1 line-clamp-2 text-[12px] text-slate-500">
                    {project.description}
                  </p>
                ) : null}
                <dl className="mt-4 flex items-center gap-4 text-[11.5px] text-slate-400">
                  <div className="flex items-center gap-1.5">
                    <Wallpaper size={13} className="text-slate-600" />
                    <dt className="sr-only">Walls</dt>
                    <dd>{project.wallCount} walls</dd>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Shapes size={13} className="text-slate-600" />
                    <dt className="sr-only">Decor items</dt>
                    <dd>{project.decorCount} items</dd>
                  </div>
                  {project.aiRequests > 0 ? (
                    <div
                      className="flex items-center gap-1 rounded-md bg-amber-400/10 px-1.5 py-0.5 text-[10.5px] text-amber-300"
                      title={`${project.aiRequests} AI call${project.aiRequests === 1 ? '' : 's'} on this project`}
                    >
                      <Sparkles size={11} />
                      <dt className="sr-only">AI spend</dt>
                      <dd>AI {formatUsd(project.aiCostUsd)}</dd>
                    </div>
                  ) : null}
                </dl>
              </button>

              <footer className="flex items-center justify-between border-t border-ink-700 px-4 py-2">
                <span className="text-[11px] text-slate-600">
                  Edited {formatWhen(project.updatedAt)}
                </span>
                {/* Two-step delete: the second click confirms, so a project is
                    never lost to a single misclick and no modal is needed. */}
                <button
                  type="button"
                  onClick={() => {
                    if (pendingDelete === project.id) {
                      void remove(project.id)
                      setPendingDelete(null)
                    } else {
                      setPendingDelete(project.id)
                    }
                  }}
                  onBlur={() => setPendingDelete((id) => (id === project.id ? null : id))}
                  className={`flex items-center gap-1 rounded px-1.5 py-1 text-[11px] transition ${
                    pendingDelete === project.id
                      ? 'bg-red-500/20 text-red-300'
                      : 'text-slate-600 hover:text-red-300'
                  }`}
                >
                  <Trash2 size={12} />
                  {pendingDelete === project.id ? 'Confirm' : 'Delete'}
                </button>
              </footer>
            </article>
          ))}
        </div>
      </div>
    </div>
  )
}
