import { useMemo } from 'react'
import { Clapperboard, Eye, Footprints, Pause, Play, PersonStanding, RotateCcw } from 'lucide-react'
import type { ViewMode } from '../../types'
import { useStore } from '../../store/useStore'
import { planBounds } from '../../utils/wallGeometry'
import { buildTour, tourDuration } from '../../utils/cinematicTour'

const VIEW_MODES: readonly { readonly mode: ViewMode; readonly label: string; readonly Icon: typeof Eye }[] =
  [
    { mode: 'orbit', label: 'Orbit', Icon: Eye },
    { mode: 'fps', label: 'Walk', Icon: PersonStanding },
    { mode: 'cinematic', label: 'Tour', Icon: Clapperboard },
  ]

const KEYS: readonly { readonly key: string; readonly action: string }[] = [
  { key: 'WASD', action: 'Move' },
  { key: 'Shift', action: 'Sprint' },
  { key: 'Space', action: 'Jump' },
  { key: 'C / Ctrl', action: 'Crawl' },
  { key: 'Esc', action: 'Release mouse' },
]

/**
 * Camera mode and stance.
 *
 * Crawl mirrors the C / Left-Ctrl key: both call the same store action, so the
 * button and the keyboard can never disagree about the stance.
 */
export function ViewControls(): React.JSX.Element {
  const viewMode = useStore((state) => state.viewMode)
  const isCrawling = useStore((state) => state.isCrawling)
  const wallPaths = useStore((state) => state.wallPaths)
  const tourPlaying = useStore((state) => state.tourPlaying)
  const tourShotIndex = useStore((state) => state.tourShotIndex)
  const setViewMode = useStore((state) => state.setViewMode)
  const toggleCrawling = useStore((state) => state.toggleCrawling)
  const setTourPlaying = useStore((state) => state.setTourPlaying)
  const setTourShotIndex = useStore((state) => state.setTourShotIndex)
  const restartTour = useStore((state) => state.restartTour)

  const hasPlan = wallPaths.length > 0
  const walking = viewMode === 'fps'
  const touring = viewMode === 'cinematic'

  // Built here as well as in the scene so the panel can show shot names and
  // run time; it is a cheap pure function of the plan.
  const shots = useMemo(() => buildTour(wallPaths, planBounds(wallPaths)), [wallPaths])
  const shot = shots[Math.min(tourShotIndex, Math.max(shots.length - 1, 0))]
  const totalSeconds = useMemo(() => tourDuration(shots), [shots])

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex gap-1 rounded-lg bg-ink-950 p-1" role="group" aria-label="View mode" data-tour="view-modes">
        {VIEW_MODES.map(({ mode, label, Icon }) => (
          <button
            key={mode}
            type="button"
            disabled={!hasPlan && mode !== 'orbit'}
            onClick={() => setViewMode(mode)}
            title={!hasPlan && mode !== 'orbit' ? 'Load a floor plan first' : undefined}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-[12px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
              viewMode === mode ? 'bg-amber-400 text-ink-950' : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={toggleCrawling}
        disabled={!walking}
        title={walking ? 'Toggle crawl (C)' : 'Available while walking'}
        className={`flex items-center justify-center gap-1.5 rounded-md border py-1.5 text-[12px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
          isCrawling
            ? 'border-amber-400 bg-amber-400/10 text-amber-200'
            : 'border-ink-700 text-slate-300 hover:border-amber-400/40'
        }`}
      >
        <Footprints size={13} /> {isCrawling ? 'Stand up' : 'Crawl'}
      </button>

      {touring ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTourPlaying(!tourPlaying)}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-ink-700 py-1.5 text-[12px] font-medium text-slate-200 hover:border-amber-400/40"
            >
              {tourPlaying ? <Pause size={13} /> : <Play size={13} />}
              {tourPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              type="button"
              onClick={restartTour}
              title="Restart tour"
              aria-label="Restart tour"
              className="rounded-md border border-ink-700 p-1.5 text-slate-400 hover:border-amber-400/40 hover:text-slate-100"
            >
              <RotateCcw size={13} />
            </button>
          </div>

          <label className="flex flex-col gap-1">
            <span className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="truncate">{shot?.label ?? 'Tour'}</span>
              <span className="font-mono text-slate-200">
                {shots.length === 0 ? '0/0' : `${tourShotIndex + 1}/${shots.length}`}
              </span>
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(shots.length - 1, 0)}
              step={1}
              value={Math.min(tourShotIndex, Math.max(shots.length - 1, 0))}
              onChange={(event) => setTourShotIndex(Number(event.target.value))}
              className="w-full"
              aria-label="Tour shot"
            />
          </label>

          <p className="text-[11px] text-slate-500">
            {shots.length} shots · about {Math.round(totalSeconds)}s. Every corner of the plan gets
            its own push-in; drag the slider to jump to one.
          </p>
        </div>
      ) : walking ? (
        <dl className="grid grid-cols-2 gap-1.5">
          {KEYS.map((entry) => (
            <div key={entry.key} className="rounded-md bg-ink-950 px-2 py-1.5">
              <dt className="text-[10.5px] font-semibold text-amber-400">{entry.key}</dt>
              <dd className="text-[11px] text-slate-300">{entry.action}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-[11px] text-slate-500">
          Drag to orbit, scroll to zoom. Walk views the room at eye level; Tour plays an automatic
          flythrough of every corner.
        </p>
      )}
    </div>
  )
}
