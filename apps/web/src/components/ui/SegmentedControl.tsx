/**
 * Two to four options, one active: a segmented control.
 *
 * The same shape as the density and layout pickers in the studio's Decorate
 * panel and the phone's Library/Model switch, so every either-or in the app
 * reads as one convention. A pill sits inside a darker track; the active
 * pill is amber. `sm` is for a control that sits over a picture.
 */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  size = 'md',
}: {
  readonly label: string
  readonly options: readonly { readonly id: T; readonly label: string }[]
  readonly value: T
  readonly onChange: (value: T) => void
  readonly disabled?: boolean
  readonly size?: 'sm' | 'md'
}): React.JSX.Element {
  return (
    <div className={`flex gap-1 rounded-lg bg-ink-950 ${size === 'sm' ? 'p-0.5' : 'p-1'}`} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          aria-pressed={option.id === value}
          disabled={disabled}
          className={`flex flex-1 items-center justify-center rounded-md font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
            size === 'sm' ? 'min-h-[30px] px-2.5 text-[11.5px]' : 'min-h-[34px] px-3 py-1.5 text-[12px]'
          } ${option.id === value ? 'bg-amber-400 text-ink-950' : 'text-slate-400 hover:bg-ink-800 hover:text-slate-100'}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
