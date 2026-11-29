import { Check, Palette, Sparkles } from 'lucide-react'
import { WEDDING_THEMES } from '../../assets/themes'
import { useVenueStore, selectUsingPresetTheme } from '../../store/useVenueStore'

/**
 * Chooses the palette everything else paints from.
 *
 * Presets are the default so the room is themeable straight away. A loaded mood
 * board replaces them outright rather than sitting alongside them — mixing a
 * board's extracted colours with a preset's would defeat the point of
 * uploading one.
 */
export function ThemePicker(): React.JSX.Element {
  const activeThemeId = useVenueStore((state) => state.activeThemeId)
  const setActiveTheme = useVenueStore((state) => state.setActiveTheme)
  const usingPreset = useVenueStore(selectUsingPresetTheme)
  const swatches = useVenueStore((state) => state.moodBoard.swatches)

  if (!usingPreset) {
    return (
      <div className="flex flex-col gap-2">
        <p className="flex items-center gap-1.5 text-[11.5px] text-amber-300">
          <Sparkles size={13} /> Palette from your mood board
        </p>
        <div className="flex flex-wrap gap-1.5">
          {swatches.map((swatch) => (
            <span
              key={swatch.hex}
              title={`${swatch.hex} · ${(swatch.weight * 100).toFixed(0)}% of board`}
              style={{ backgroundColor: swatch.hex }}
              className="h-7 w-7 rounded-md border border-ink-600"
            />
          ))}
        </div>
        <p className="text-[11px] text-slate-500">
          Clear the mood board to go back to the built-in wedding themes.
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-1.5">
      <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
        <Palette size={12} /> Pick a theme, or upload a mood board to use its colours
      </p>
      {WEDDING_THEMES.map((theme) => {
        const active = theme.id === activeThemeId
        return (
          <button
            key={theme.id}
            type="button"
            onClick={() => setActiveTheme(theme.id)}
            className={`flex flex-col gap-1.5 rounded-lg border p-2 text-left transition ${
              active
                ? 'border-amber-400 bg-amber-400/10'
                : 'border-ink-700 bg-ink-950 hover:border-amber-400/40'
            }`}
          >
            <span className="flex items-center gap-1.5">
              {active ? <Check size={12} className="text-amber-400" /> : null}
              <span className="text-[12px] font-medium text-slate-100">{theme.name}</span>
            </span>
            <span className="flex gap-0.5">
              {theme.swatches.map((swatch) => (
                <span
                  key={swatch.hex}
                  style={{ backgroundColor: swatch.hex }}
                  className="h-4 flex-1 rounded-sm border border-black/30"
                />
              ))}
            </span>
            <span className="text-[10.5px] text-slate-500">{theme.description}</span>
          </button>
        )
      })}
    </div>
  )
}
