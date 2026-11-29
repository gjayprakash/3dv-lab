import { useMemo } from 'react'
import { Check, Image, Layers, PaintBucket, RotateCcw } from 'lucide-react'
import type { SurfaceMeta } from '../../types/venue'
import { useStore } from '../../store/useStore'
import { useVenueStore, selectPalette } from '../../store/useVenueStore'
import { defaultColorFor, deriveSurfaces } from '../../utils/venueSurfaces'

/**
 * Theme customizer for the venue's own surfaces.
 *
 * The surface list is derived from the uploaded floor plan — each parsed wall
 * run is themable on its own, plus the floor and ceiling — so it reflects the
 * actual building rather than a generic room.
 */
export function ThemeColorPicker(): React.JSX.Element {
  const wallPaths = useStore((state) => state.wallPaths)
  const swatches = useVenueStore(selectPalette)
  const hasTexture = useVenueStore((state) => state.moodBoard.texture !== null)
  const surfaceColors = useVenueStore((state) => state.surfaceColors)
  const texturedSurfaces = useVenueStore((state) => state.texturedSurfaces)
  const selectedSurfaceId = useVenueStore((state) => state.selectedSurfaceId)
  const selectSurface = useVenueStore((state) => state.selectSurface)
  const setSurfaceColor = useVenueStore((state) => state.setSurfaceColor)
  const setManySurfaceColors = useVenueStore((state) => state.setManySurfaceColors)
  const toggleSurfaceTexture = useVenueStore((state) => state.toggleSurfaceTexture)
  const resetSurfaces = useVenueStore((state) => state.resetSurfaces)

  const surfaces = useMemo(() => deriveSurfaces(wallPaths), [wallPaths])
  const active: SurfaceMeta | null =
    surfaces.find((surface) => surface.id === selectedSurfaceId) ?? null
  const isTextured = active ? texturedSurfaces.includes(active.id) : false
  const colorOf = (surface: SurfaceMeta): string =>
    surfaceColors[surface.id] ?? defaultColorFor(surface.kind)

  const wallIds = useMemo(
    () => surfaces.filter((surface) => surface.kind === 'wall').map((surface) => surface.id),
    [surfaces],
  )

  if (surfaces.length === 0) {
    return (
      <p className="flex items-start gap-2 rounded-md bg-ink-950 px-2.5 py-3 text-[11.5px] text-slate-500">
        <Layers size={14} className="mt-px shrink-0" />
        Load a floor plan above — its walls become the surfaces you can theme.
      </p>
    )
  }

  /** Paints every wall at once; the common case is one palette for the room. */
  const paintAllWalls = (hex: string): void => {
    setManySurfaceColors(wallIds, hex)
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] text-slate-400">
          {surfaces.length} surfaces from your plan — pick one, or click it in the room
        </span>
        <div className="max-h-44 overflow-y-auto pr-0.5">
          <div className="grid grid-cols-2 gap-1">
            {surfaces.map((surface) => {
              const selected = surface.id === active?.id
              return (
                <button
                  key={surface.id}
                  type="button"
                  onClick={() => selectSurface(selected ? null : surface.id)}
                  className={`flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-[11.5px] transition ${
                    selected
                      ? 'border-amber-400 bg-amber-400/10 text-slate-100'
                      : 'border-ink-700 bg-ink-950 text-slate-300 hover:border-amber-400/40'
                  }`}
                >
                  <span
                    className="h-3.5 w-3.5 shrink-0 rounded-sm border border-black/40"
                    style={{ backgroundColor: colorOf(surface) }}
                  />
                  <span className="truncate">{surface.label}</span>
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {active ? (
        <div className="flex flex-col gap-2.5 rounded-lg border border-ink-700 border-l-2 border-l-amber-400 bg-ink-950 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-slate-100">{active.label}</span>
            <span className="font-mono text-[10px] text-slate-500">{active.kind}</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {swatches.map((swatch) => {
              const applied = !isTextured && swatch.hex.toLowerCase() === colorOf(active).toLowerCase()
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  onClick={() => {
                    if (isTextured) toggleSurfaceTexture(active.id)
                    setSurfaceColor(active.id, swatch.hex)
                  }}
                  title={`${swatch.hex} · ${(swatch.weight * 100).toFixed(0)}% of board`}
                  aria-label={`Apply ${swatch.hex} to ${active.label}`}
                  style={{ backgroundColor: swatch.hex }}
                  className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
                    applied
                      ? 'border-amber-400 ring-2 ring-amber-400/40'
                      : 'border-ink-600 hover:border-slate-300'
                  }`}
                >
                  {applied ? <Check size={12} className="text-black/70" /> : null}
                </button>
              )
            })}

            {/* Escape hatch for a colour the board did not contain. */}
            <label
              className="relative h-7 w-7 cursor-pointer overflow-hidden rounded-md border border-ink-600 hover:border-slate-300"
              title="Custom colour"
              style={{ backgroundColor: colorOf(active) }}
            >
              <input
                type="color"
                value={colorOf(active)}
                onChange={(event) => {
                  if (isTextured) toggleSurfaceTexture(active.id)
                  setSurfaceColor(active.id, event.target.value)
                }}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
            </label>
          </div>

          <button
            type="button"
            disabled={!hasTexture}
            onClick={() => toggleSurfaceTexture(active.id)}
            title={hasTexture ? 'Use the mood board image as a texture' : 'Upload a mood board first'}
            className={`flex items-center justify-center gap-1.5 rounded-md border py-1.5 text-[11.5px] transition disabled:cursor-not-allowed disabled:opacity-40 ${
              isTextured
                ? 'border-amber-400 bg-amber-400/10 text-amber-200'
                : 'border-ink-700 text-slate-300 hover:border-amber-400/40'
            }`}
          >
            <Image size={12} /> {isTextured ? 'Using mood board image' : 'Apply mood board image'}
          </button>

          {active.kind === 'wall' ? (
            <button
              type="button"
              onClick={() => paintAllWalls(colorOf(active))}
              className="rounded-md border border-ink-700 py-1.5 text-[11.5px] text-slate-300 hover:border-amber-400/40"
            >
              Apply this colour to all {wallIds.length} walls
            </button>
          ) : null}
        </div>
      ) : (
        <p className="flex items-center gap-2 rounded-md bg-ink-950 px-2.5 py-3 text-[11.5px] text-slate-500">
          <PaintBucket size={14} /> Select a surface to theme it.
        </p>
      )}

      <button
        type="button"
        onClick={resetSurfaces}
        className="flex items-center justify-center gap-1.5 rounded-md border border-ink-700 py-1.5 text-[11.5px] text-slate-400 hover:border-slate-500 hover:text-slate-200"
      >
        <RotateCcw size={12} /> Reset surfaces
      </button>
    </div>
  )
}
