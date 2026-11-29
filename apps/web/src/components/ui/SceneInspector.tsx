import { Check, Copy, Eye, EyeOff, Flame, Move3d, RotateCw, Scaling, Trash2 } from 'lucide-react'
import type { Vector3Tuple } from '../../types'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'
import { useVenueStore, selectPalette } from '../../store/useVenueStore'

interface SliderRowProps {
  readonly label: string
  readonly value: number
  readonly min: number
  readonly max: number
  readonly step: number
  readonly unit?: string
  readonly format?: (value: number) => string
  readonly onChange: (value: number) => void
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  unit = '',
  format,
  onChange,
}: SliderRowProps): React.JSX.Element {
  return (
    <label className="flex flex-col gap-1">
      <span className="flex items-center justify-between text-[11px] text-slate-400">
        <span>{label}</span>
        <span className="font-mono text-slate-200">
          {format ? format(value) : value.toFixed(2)}
          {unit}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1 w-full cursor-pointer appearance-none rounded-full bg-ink-700 accent-amber-400"
      />
    </label>
  )
}

/**
 * Lists everything placed in the venue and edits the current selection.
 *
 * The per-item colour row draws from the same mood-board palette the surface
 * theming uses, so a sofa can be recoloured to match the wall it sits against.
 */
export function SceneInspector(): React.JSX.Element {
  const decor = useVenueStore((state) => state.decor)
  const selectedDecorId = useVenueStore((state) => state.selectedDecorId)
  const swatches = useVenueStore(selectPalette)
  const gizmoMode = useVenueStore((state) => state.gizmoMode)
  const selectDecor = useVenueStore((state) => state.selectDecor)
  const removeDecor = useVenueStore((state) => state.removeDecor)
  const duplicateDecor = useVenueStore((state) => state.duplicateDecor)
  const toggleVisibility = useVenueStore((state) => state.toggleDecorVisibility)
  const updateDecor = useVenueStore((state) => state.updateDecor)
  const setDecorColor = useVenueStore((state) => state.setDecorColor)
  const setDecorLight = useVenueStore((state) => state.setDecorLight)
  const setGizmoMode = useVenueStore((state) => state.setGizmoMode)
  const clearDecor = useVenueStore((state) => state.clearDecor)

  const catalogue = useDecorCatalogStore((state) => state.byId)
  const selected = decor.find((item) => item.id === selectedDecorId) ?? null
  const definition = selected ? catalogue.get(selected.decorId) : undefined

  const setAxis = (axis: 0 | 1 | 2, value: number): void => {
    if (!selected) return
    const position: Vector3Tuple = [...selected.position]
    position[axis] = value
    updateDecor(selected.id, { position })
  }

  return (
    <div className="flex flex-col gap-3">
      {decor.length === 0 ? (
        <p className="rounded-md bg-ink-950 px-2.5 py-3 text-[11.5px] text-slate-500">
          Nothing placed yet.
        </p>
      ) : (
        <>
          <div className="max-h-52 overflow-y-auto pr-0.5">
            <ul className="flex flex-col gap-1">
              {decor.map((item) => {
                const active = item.id === selectedDecorId
                return (
                  <li key={item.id}>
                    <div
                      className={`flex items-center gap-1 rounded-md border px-2 py-1.5 transition ${
                        active
                          ? 'border-amber-400/70 bg-amber-400/10'
                          : 'border-transparent bg-ink-950 hover:border-ink-600'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectDecor(item.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span
                          className={`block truncate text-[12px] ${
                            item.visible ? 'text-slate-100' : 'text-slate-500 line-through'
                          }`}
                        >
                          {item.name}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleVisibility(item.id)}
                        aria-label={item.visible ? 'Hide' : 'Show'}
                        title={item.visible ? 'Hide' : 'Show'}
                        className="rounded p-1 text-slate-500 hover:bg-ink-800 hover:text-slate-100"
                      >
                        {item.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => duplicateDecor(item.id)}
                        aria-label="Duplicate"
                        title="Duplicate"
                        className="rounded p-1 text-slate-500 hover:bg-ink-800 hover:text-slate-100"
                      >
                        <Copy size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeDecor(item.id)}
                        aria-label="Delete"
                        title="Delete"
                        className="rounded p-1 text-slate-500 hover:bg-red-500/20 hover:text-red-300"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>

          <button
            type="button"
            onClick={clearDecor}
            className="rounded-md border border-ink-700 py-1.5 text-[11.5px] text-slate-400 hover:border-red-500/50 hover:text-red-300"
          >
            Clear all {decor.length} item{decor.length === 1 ? '' : 's'}
          </button>
        </>
      )}

      {selected && definition ? (
        <div className="flex flex-col gap-3 rounded-lg border border-ink-700 border-l-2 border-l-amber-400 bg-ink-950 p-2.5">
          <input
            value={selected.name}
            onChange={(event) => updateDecor(selected.id, { name: event.target.value })}
            className="w-full rounded-md border border-ink-600 bg-ink-900 px-2 py-1.5 text-[12px] font-medium text-slate-100 outline-none focus:border-amber-400"
          />
          {definition.archivedAt ? (
            // The placement is untouched; only the library no longer offers this piece.
            <p className="-mt-1 text-[11px] text-slate-500">Removed from your library</p>
          ) : null}

          <div className="flex gap-1 rounded-lg bg-ink-900 p-1">
            {(
              [
                { mode: 'translate' as const, label: 'Move', Icon: Move3d },
                { mode: 'rotate' as const, label: 'Rotate', Icon: RotateCw },
                { mode: 'scale' as const, label: 'Scale', Icon: Scaling },
              ]
            ).map(({ mode, label, Icon }) => (
              <button
                key={mode}
                type="button"
                onClick={() => setGizmoMode(mode)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-[11.5px] font-medium transition ${
                  gizmoMode === mode ? 'bg-amber-400 text-ink-950' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Icon size={12} /> {label}
              </button>
            ))}
          </div>

          <SliderRow
            label="X"
            value={selected.position[0]}
            min={-20}
            max={20}
            step={0.05}
            unit="m"
            onChange={(value) => setAxis(0, value)}
          />
          <SliderRow
            label="Height"
            value={selected.position[1]}
            min={0}
            max={6}
            step={0.05}
            unit="m"
            onChange={(value) => setAxis(1, value)}
          />
          <SliderRow
            label="Z"
            value={selected.position[2]}
            min={-20}
            max={20}
            step={0.05}
            unit="m"
            onChange={(value) => setAxis(2, value)}
          />
          <SliderRow
            label="Rotation"
            value={selected.rotationY}
            min={-Math.PI}
            max={Math.PI}
            step={Math.PI / 180}
            unit="°"
            format={(value) => ((value * 180) / Math.PI).toFixed(0)}
            onChange={(value) => updateDecor(selected.id, { rotationY: value })}
          />
          <SliderRow
            label="Scale"
            value={selected.scale}
            min={0.3}
            max={3}
            step={0.01}
            unit="x"
            onChange={(value) => updateDecor(selected.id, { scale: value })}
          />

          {definition.emitsLight ? (
            <SliderRow
              label="Light"
              value={selected.lightIntensity}
              min={0}
              max={3}
              step={0.05}
              onChange={(value) => setDecorLight(selected.id, value)}
            />
          ) : null}

          {/* One swatch row per slot the item exposes. */}
          {definition.slots.map((slot) => (
            <div key={slot.id} className="flex flex-col gap-1.5">
              <span className="flex items-center justify-between text-[11px] text-slate-400">
                <span>{slot.label}</span>
                <span className="font-mono text-[10px] text-slate-500">{slot.id}</span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {swatches.map((swatch) => {
                  const applied =
                    swatch.hex.toLowerCase() === selected.colors[slot.id].toLowerCase()
                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      onClick={() => setDecorColor(selected.id, slot.id, swatch.hex)}
                      title={swatch.hex}
                      aria-label={`${slot.label} ${swatch.hex}`}
                      style={{ backgroundColor: swatch.hex }}
                      className={`flex h-6 w-6 items-center justify-center rounded-md border transition ${
                        applied
                          ? 'border-amber-400 ring-2 ring-amber-400/40'
                          : 'border-ink-600 hover:border-slate-300'
                      }`}
                    >
                      {applied ? <Check size={10} className="text-black/70" /> : null}
                    </button>
                  )
                })}
                <label
                  className="relative h-6 w-6 cursor-pointer overflow-hidden rounded-md border border-ink-600 hover:border-slate-300"
                  title="Custom colour"
                  style={{ backgroundColor: selected.colors[slot.id] }}
                >
                  <input
                    type="color"
                    value={selected.colors[slot.id]}
                    onChange={(event) => setDecorColor(selected.id, slot.id, event.target.value)}
                    className="absolute inset-0 cursor-pointer opacity-0"
                  />
                </label>
              </div>
            </div>
          ))}

          {definition.emitsLight ? (
            <p className="flex items-center gap-1.5 text-[10.5px] text-slate-500">
              <Flame size={11} /> The glow colour follows this item&apos;s accent swatch.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
