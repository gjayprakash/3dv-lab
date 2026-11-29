/**
 * A row of single-select chips.
 *
 * Five or six named options is exactly what chips are for — a dropdown hides
 * them, and radio buttons take a row each. Sized for a thumb: on a phone every
 * chip is at least 44 px tall and the row wraps rather than shrinks, because a
 * decorator standing in a hall is choosing with one hand.
 */
export function ChipRow<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
}: {
  readonly label: string
  readonly options: readonly { readonly id: T; readonly label: string }[]
  readonly value: T | null
  readonly onChange: (value: T) => void
  readonly disabled?: boolean
}): React.JSX.Element {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((option) => {
        const active = option.id === value
        return (
          <button
            key={option.id}
            type="button"
            onClick={() => onChange(option.id)}
            aria-pressed={active}
            disabled={disabled}
            className={`min-h-[44px] rounded-full border px-4 text-[13px] font-medium transition-all duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 md:min-h-[36px] md:px-3.5 md:text-[12.5px] ${
              active
                ? 'border-amber-400 bg-amber-400 text-ink-950 shadow-md shadow-amber-400/20'
                : 'border-ink-700 bg-ink-900 text-slate-300 hover:border-amber-400/50 hover:text-slate-100'
            }`}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
