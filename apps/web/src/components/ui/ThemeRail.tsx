import { useState } from 'react'
import type { CSSProperties } from 'react'
import { Check, LoaderCircle, Plus, RefreshCw, X } from 'lucide-react'
import type { HousePreset, MoodBoardDetail, MoodBoardSummary, StyleSource } from '@venue/shared'
import { HOUSE_PRESETS } from '@venue/shared'
import { SOURCE_OPTIONS, helperText } from '../../utils/styleSource'
import { paletteGradient } from '../../utils/visualiseCanvas'
import { FileDropzone } from './FileDropzone'
import { MoodBoardDropzone } from './MoodBoardDropzone'
import { SegmentedControl } from './SegmentedControl'

/**
 * Where the look comes from, and the themes a canvas can be dressed in.
 *
 * At the top, the source: one reference photo, or a mood board. Under it,
 * for a reference, the photo itself with a way to replace it; for a board,
 * the user's mood boards, then the house presets under a small heading, and
 * a way to add a board without leaving the canvas.
 *
 * One list, drawn two ways. Beside a canvas it is a column of rows — a
 * thumbnail, a name, and for a board its palette — because that is how a
 * decorator scans a dozen looks. Under a canvas on a phone it is a strip of
 * tiles that snaps, because a column would push the photo off the screen. A
 * theme with a look already made on this canvas is marked: picking it is free.
 */
export function ThemeRail({
  boards,
  boardsStatus,
  activeThemeId,
  readyThemeIds,
  onSelect,
  onUploaded,
  source,
  onSource,
  referenceUrl,
  onReference,
  referenceUploading = false,
  horizontal = false,
}: {
  readonly boards: readonly MoodBoardSummary[]
  readonly boardsStatus: 'idle' | 'loading' | 'ready' | 'error'
  readonly activeThemeId: string | null
  readonly readyThemeIds: ReadonlySet<string>
  readonly onSelect: (themeId: string) => void
  readonly onUploaded: (board: MoodBoardDetail) => void
  readonly source: StyleSource
  readonly onSource: (source: StyleSource) => void
  readonly referenceUrl: string | null
  readonly onReference: (file: File) => void
  readonly referenceUploading?: boolean
  readonly horizontal?: boolean
}): React.JSX.Element {
  const [adding, setAdding] = useState(false)
  const [replacing, setReplacing] = useState(false)

  const uploaded = (board: MoodBoardDetail): void => {
    setAdding(false)
    onUploaded(board)
  }

  // The source, and its one line of help, sit above whichever list follows.
  const sourceBlock = (
    <div className={`flex flex-col gap-2.5 ${horizontal ? 'px-4' : 'px-2 pb-3'}`}>
      <h2 className="font-display text-[19px] leading-tight text-slate-50">Decorate your venue.</h2>
      <SegmentedControl label="Style source" options={SOURCE_OPTIONS} value={source} onChange={onSource} />
      <p className="text-[11.5px] leading-snug text-slate-500">{helperText(source)}</p>
    </div>
  )

  // The reference: a dropzone until there is one, then the photo and a way to swap it.
  const referenceBlock = (
    <div className={horizontal ? 'px-4' : 'px-2'}>
      {referenceUrl && !replacing ? (
        <div className="anim-fade relative overflow-hidden rounded-xl border border-ink-700 bg-ink-950">
          <img src={referenceUrl} alt="The reference photo" className="max-h-56 w-full object-contain" />
          <button
            type="button"
            onClick={() => setReplacing(true)}
            className="absolute top-2 right-2 flex min-h-[36px] items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-950/85 px-3 text-[12px] text-slate-200 backdrop-blur transition hover:border-amber-400/60"
          >
            <RefreshCw size={12} /> Replace
          </button>
        </div>
      ) : (
        <div className="relative">
          <FileDropzone
            accept="image/*,.heic,.heif"
            compact
            busy={referenceUploading}
            label={referenceUrl ? 'Drop the new reference photo' : 'Drop a reference photo, or click to choose'}
            busyLabel="Uploading…"
            onFile={(file) => {
              setReplacing(false)
              onReference(file)
            }}
          />
          {referenceUrl ? (
            <button type="button" onClick={() => setReplacing(false)} aria-label="Keep the current reference" className="absolute top-1 right-1 rounded-md p-1 text-slate-500 hover:text-slate-200">
              <X size={13} />
            </button>
          ) : null}
        </div>
      )}
    </div>
  )

  if (horizontal) {
    return (
      <div className="flex flex-col gap-3">
        {sourceBlock}
        {source === 'reference' ? referenceBlock : (
        <>
        <div className="flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 pb-1">
          {boards.map((board, index) => (
            <Tile key={board.id} index={index} name={board.name} active={board.id === activeThemeId} ready={readyThemeIds.has(board.id)} onSelect={() => onSelect(board.id)}>
              <img src={board.thumbnail} alt="" className="h-full w-full object-cover" loading="lazy" />
            </Tile>
          ))}
          <button
            type="button"
            onClick={() => setAdding((value) => !value)}
            aria-expanded={adding}
            className="flex w-[88px] shrink-0 snap-start flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-ink-600 text-slate-500 active:scale-[0.97]"
          >
            <Plus size={16} />
            <span className="text-[11px]">Board</span>
          </button>
          {HOUSE_PRESETS.map((preset, index) => (
            <Tile key={preset.id} index={boards.length + index} name={preset.name} active={preset.id === activeThemeId} ready={readyThemeIds.has(preset.id)} onSelect={() => onSelect(preset.id)}>
              <PresetSwatch preset={preset} />
            </Tile>
          ))}
        </div>
        {adding ? (
          <div className="anim-rise px-4">
            <MoodBoardDropzone compact onUploaded={uploaded} />
          </div>
        ) : null}
        </>
        )}
      </div>
    )
  }

  if (source === 'reference') {
    return (
      <div className="flex flex-col gap-1 p-2">
        {sourceBlock}
        {referenceBlock}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-1 p-2">
      {sourceBlock}
      <Heading>Your boards</Heading>
      {boardsStatus === 'loading' && boards.length === 0 ? (
        <p className="flex items-center gap-2 px-2 py-3 text-[12px] text-slate-500">
          <LoaderCircle size={13} className="animate-spin" /> Loading your boards…
        </p>
      ) : null}
      {boards.map((board, index) => (
        <Row key={board.id} index={index} name={board.name} active={board.id === activeThemeId} ready={readyThemeIds.has(board.id)} onSelect={() => onSelect(board.id)}
          thumb={<img src={board.thumbnail} alt="" className="h-full w-full object-cover" loading="lazy" />}
          detail={
            <span className="mt-1 flex gap-0.5">
              {board.swatches.slice(0, 6).map((swatch) => (
                <span key={swatch.hex} style={{ backgroundColor: swatch.hex }} className="h-1.5 w-4 rounded-sm border border-black/30" />
              ))}
            </span>
          }
        />
      ))}
      {boardsStatus === 'ready' && boards.length === 0 ? (
        <p className="px-2 py-1 text-[11.5px] text-slate-500">No boards yet — a house preset below works straight away.</p>
      ) : null}

      {/* Uploading from here keeps the decorator on the canvas; the board lands in the library either way. */}
      {adding ? (
        <div className="anim-rise relative mt-1">
          <MoodBoardDropzone compact onUploaded={uploaded} />
          <button type="button" onClick={() => setAdding(false)} aria-label="Cancel" className="absolute top-1 right-1 rounded-md p-1 text-slate-500 hover:text-slate-200">
            <X size={13} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="mt-1 flex min-h-[40px] items-center gap-2 rounded-lg border border-dashed border-ink-600 px-3 text-[12px] text-slate-400 transition hover:border-amber-400/50 hover:text-slate-200"
        >
          <Plus size={14} /> Upload a board
        </button>
      )}

      <Heading className="mt-4">House presets</Heading>
      {HOUSE_PRESETS.map((preset, index) => (
        <Row key={preset.id} index={boards.length + index} name={preset.name} active={preset.id === activeThemeId} ready={readyThemeIds.has(preset.id)} onSelect={() => onSelect(preset.id)}
          thumb={<PresetSwatch preset={preset} />}
          detail={<span className="mt-0.5 block truncate text-[11px] text-slate-500">{preset.tagline}</span>}
        />
      ))}
    </div>
  )
}

function Heading({ children, className = '' }: { readonly children: string; readonly className?: string }): React.JSX.Element {
  return <p className={`px-2 pb-1 text-[10.5px] font-semibold tracking-wider text-slate-500 uppercase ${className}`}>{children}</p>
}

/** A preset has no page to photograph; its palette is its picture. */
function PresetSwatch({ preset }: { readonly preset: HousePreset }): React.JSX.Element {
  return <span aria-hidden="true" className="block h-full w-full" style={{ background: paletteGradient(preset.palette) }} />
}

const ACTIVE = 'border-amber-400 bg-amber-400/10'
const IDLE = 'border-transparent hover:border-ink-600 hover:bg-ink-800/60'

function Row({ index, name, active, ready, onSelect, thumb, detail }: {
  readonly index: number
  readonly name: string
  readonly active: boolean
  readonly ready: boolean
  readonly onSelect: () => void
  readonly thumb: React.ReactNode
  readonly detail: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      style={{ '--i': index } as CSSProperties}
      className={`anim-rise anim-stagger flex w-full items-center gap-2.5 rounded-lg border px-2 py-1.5 text-left transition-colors ${active ? ACTIVE : IDLE}`}
    >
      <span className="h-9 w-12 shrink-0 overflow-hidden rounded-md bg-ink-950">{thumb}</span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[12.5px] ${active ? 'font-medium text-slate-50' : 'text-slate-200'}`}>{name}</span>
        {detail}
      </span>
      {ready ? (
        <span title="A look for this theme is already made" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-400/15 text-emerald-300">
          <Check size={11} />
        </span>
      ) : active ? (
        <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
      ) : null}
    </button>
  )
}

function Tile({ index, name, active, ready, onSelect, children }: {
  readonly index: number
  readonly name: string
  readonly active: boolean
  readonly ready: boolean
  readonly onSelect: () => void
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      style={{ '--i': index } as CSSProperties}
      className={`anim-rise anim-stagger relative flex w-[88px] shrink-0 snap-start flex-col overflow-hidden rounded-xl border text-left transition-colors active:scale-[0.97] ${active ? 'border-amber-400 ring-2 ring-amber-400/30' : 'border-ink-700'}`}
    >
      <span className="block h-[60px] w-full bg-ink-950">{children}</span>
      <span className="line-clamp-2 px-1.5 py-1 text-[10.5px] leading-tight text-slate-200">{name}</span>
      {ready ? (
        <span className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-400 text-ink-950"><Check size={10} /></span>
      ) : null}
    </button>
  )
}
