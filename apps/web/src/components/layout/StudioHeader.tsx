import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  Check,
  CircleHelp,
  Crosshair,
  Keyboard,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  Save,
  Sparkles,
  TriangleAlert,
} from 'lucide-react'
import { useIsMobile } from '../../hooks/useBreakpoint'
import { api } from '../../api/client'
import { useProjectStore } from '../../store/useProjectStore'
import { useProjectsStore } from '../../store/useProjectsStore'
import { useTourStore } from '../../tour/useTourStore'
import { formatUsd } from '../../utils/aiUsageFormat'
import { AiUsagePill, isEstimated, useAiSessionSummary } from '../ui/AiUsagePill'
import { DownloadTourButton } from './DownloadTourButton'

function savedAgo(iso: string | null): string {
  if (!iso) return ''
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (minutes < 1) return 'Saved just now'
  if (minutes < 60) return `Saved ${minutes}m ago`
  const hours = Math.round(minutes / 60)
  return hours < 24 ? `Saved ${hours}h ago` : `Saved ${Math.round(hours / 24)}d ago`
}

export interface StudioHeaderProps {
  /** Re-fits the camera to the plan; the menu's way back from a lost view. */
  readonly onResetView: () => void
  /** Brings the controls hint back after it has faded. */
  readonly onShowControls: () => void
}

/**
 * Studio top bar: which project is open, whether it has unsaved changes, and
 * the way to save it.
 *
 * A bar rather than a floating button — saving is the one action in the studio
 * with consequences outside the canvas, so it sits in chrome that is always
 * visible rather than competing with the 3D view.
 *
 * On a phone the same three jobs are laid out as one fixed-height row: back,
 * a name over its save state, and everything else behind a single menu. The
 * bar cannot grow, and nothing in it is positioned over anything else — a
 * long project name is truncated by the middle slot, which is the only part
 * allowed to flex.
 */
export function StudioHeader({ onResetView, onShowControls }: StudioHeaderProps): React.JSX.Element {
  const project = useProjectStore((state) => state.project)
  const saving = useProjectStore((state) => state.saving)
  const dirty = useProjectStore((state) => state.dirty)
  const error = useProjectStore((state) => state.error)
  const lastSavedAt = useProjectStore((state) => state.lastSavedAt)
  const save = useProjectStore((state) => state.save)
  const isMobile = useIsMobile()

  // Cmd/Ctrl+S is what people reach for in an editor, and the browser's own
  // "save page" is never what they mean here.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void save()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [save])

  // Browsers only show their generic prompt, but it still prevents silent loss.
  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  if (isMobile) {
    return (
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-ink-700 bg-ink-900 px-1">
        <Link
          to="/projects"
          aria-label="Back to projects"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-slate-400 transition-transform duration-200 active:scale-90"
        >
          <ArrowLeft size={20} />
        </Link>

        {/*
          `min-w-0` is what makes the truncation work: a flex child's default
          minimum is its content, so without it the name pushes the row wider
          than the screen instead of being cut, which is how the name and the
          save state ended up on top of each other.
        */}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[15px] leading-5 font-medium text-slate-100">
            {project?.name ?? 'Untitled project'}
          </h1>
          {/* One line, one message: saving, unsaved, when it last saved, or why it did not. */}
          <p className={`truncate text-[11.5px] leading-4 ${error ? 'text-red-300' : 'text-slate-500'}`}>
            {error ?? (saving ? 'Saving…' : dirty ? 'Unsaved changes' : savedAgo(lastSavedAt) || 'Up to date')}
          </p>
        </div>

        <DownloadTourButton compact />
        <StudioMenu onResetView={onResetView} onShowControls={onShowControls} />
      </header>
    )
  }

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-ink-700 bg-ink-900 px-3">
      <Link
        to="/projects"
        title="Back to projects"
        className="group flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition-all duration-200 hover:bg-ink-800 hover:text-slate-200 active:scale-90"
      >
        <ArrowLeft size={16} className="transition-transform duration-200 group-hover:-translate-x-0.5" />
      </Link>

      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[13px] font-semibold text-slate-100">
          {project?.name ?? 'Untitled project'}
        </h1>
        <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
          {dirty ? (
            <>
              <span className="anim-breathe h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
              Unsaved changes
            </>
          ) : (
            savedAgo(lastSavedAt) || 'Up to date'
          )}
        </p>
      </div>

      {error ? (
        <p className="anim-rise flex items-center gap-1.5 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-1 text-[11.5px] text-red-200">
          <TriangleAlert size={13} /> {error}
        </p>
      ) : null}

      {/* The studio is where the money is spent, so the running total sits in its chrome. */}
      <AiUsagePill />

      <DownloadTourButton />

      <button
        type="button"
        onClick={() => void save()}
        disabled={saving || !dirty}
        data-tour="save"
        title={dirty ? 'Save project (Cmd/Ctrl+S)' : 'No changes to save'}
        className={`flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold transition-all duration-200 active:scale-[0.97] ${
          dirty
            ? 'bg-amber-400 text-ink-950 shadow-lg shadow-amber-400/20 hover:bg-amber-300'
            : 'border border-ink-700 text-slate-500'
        } disabled:cursor-not-allowed disabled:active:scale-100`}
      >
        {saving ? (
          <LoaderCircle size={14} className="animate-spin" />
        ) : dirty ? (
          <Save size={14} />
        ) : (
          <Check size={14} />
        )}
        {saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
      </button>
    </header>
  )
}

const ROW = 'flex min-h-[44px] w-full items-center gap-2.5 px-3.5 text-left text-[13px] text-slate-200 transition-colors active:bg-ink-800 disabled:text-slate-600'

/**
 * Everything the phone's header has no room for, behind one button.
 *
 * A menu rather than a row of icons: at 390px a back arrow, a name, a save
 * state and four actions cannot share a line without one of them wrapping,
 * which is the state this replaces. The panel is anchored to its own button
 * so the bar's layout stays a plain three-slot row.
 */
function StudioMenu({ onResetView, onShowControls }: StudioHeaderProps): React.JSX.Element {
  const project = useProjectStore((state) => state.project)
  const saving = useProjectStore((state) => state.saving)
  const dirty = useProjectStore((state) => state.dirty)
  const save = useProjectStore((state) => state.save)
  const startTour = useTourStore((state) => state.start)
  const summary = useAiSessionSummary()

  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState('')
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const close = (): void => {
    setOpen(false)
    setRenaming(false)
  }

  const rename = async (): Promise<void> => {
    const name = draft.trim()
    if (!project || name === '' || name === project.name) return close()
    const updated = await api.updateProject(project.id, { name })
    // Written straight into the stores rather than through a new action: the
    // open project and the projects list both hold this row, and renaming
    // changes nothing either of them is responsible for beyond its name.
    useProjectStore.setState({ project: updated })
    useProjectsStore.getState().replace(updated)
    close()
  }

  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Project menu"
        className="flex h-11 w-11 items-center justify-center rounded-md text-slate-400 transition-transform duration-200 active:scale-90"
      >
        {/* Unsaved work is the one thing worth saying from the closed menu. */}
        {dirty ? <span className="anim-breathe absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" /> : null}
        <MoreHorizontal size={20} />
      </button>

      {open ? (
        <div
          role="menu"
          className="anim-pop absolute top-full right-0 z-40 mt-1 w-64 overflow-hidden rounded-xl border border-ink-700 bg-ink-900 py-1 shadow-2xl"
        >
          {renaming ? (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void rename()
              }}
              className="flex gap-1.5 px-3 py-2"
            >
              <input
                autoFocus
                value={draft}
                maxLength={80}
                onChange={(event) => setDraft(event.target.value)}
                aria-label="Project name"
                className="min-w-0 flex-1 rounded-md border border-ink-600 bg-ink-950 px-2 py-1.5 text-[13px] text-slate-100 outline-none focus:border-amber-400"
              />
              <button type="submit" className="rounded-md bg-amber-400 px-2.5 text-[12.5px] font-semibold text-ink-950">
                <Check size={14} />
              </button>
            </form>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                disabled={saving || !dirty}
                onClick={() => {
                  void save()
                  close()
                }}
                className={ROW}
              >
                {saving ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
                {saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setDraft(project?.name ?? '')
                  setRenaming(true)
                }}
                className={ROW}
              >
                <Pencil size={15} /> Rename
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onResetView()
                  close()
                }}
                className={ROW}
              >
                <Crosshair size={15} /> Reset view
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onShowControls()
                  close()
                }}
                className={ROW}
              >
                <Keyboard size={15} /> Show controls
              </button>

              <span className="my-1 block h-px bg-ink-700" aria-hidden="true" />

              {/* The pill's numbers, as a row: a pill floating in a 56px bar is
                  what was covering the save state. */}
              <Link to="/usage" role="menuitem" onClick={close} className={ROW}>
                <Sparkles size={15} className="text-amber-400" />
                <span className="min-w-0 flex-1 truncate">
                  {summary
                    ? `AI · ${summary.requests} call${summary.requests === 1 ? '' : 's'} · ${formatUsd(summary.costUsd, isEstimated(summary))}`
                    : 'AI usage'}
                </span>
              </Link>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  startTour('studio')
                  close()
                }}
                className={ROW}
              >
                <CircleHelp size={15} /> Restart tour
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}
