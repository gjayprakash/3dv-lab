import type { CSSProperties, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

/**
 * The heading block every full-page view opens with.
 *
 * Shared so Projects, Floor Plans and Themes read as one product rather than
 * three pages that happen to sit behind the same nav — the icon tile, the
 * measure of the subtitle and the space below it were drifting apart when each
 * page rolled its own.
 */
export function PageHeader({
  icon: Icon,
  title,
  subtitle,
  children,
}: {
  readonly icon: LucideIcon
  readonly title: string
  readonly subtitle: string
  /** Actions aligned to the right, e.g. a primary button. */
  readonly children?: ReactNode
}): React.JSX.Element {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="anim-rise flex min-w-0 items-start gap-3.5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-400/20 bg-amber-400/10 text-amber-400">
          <Icon size={20} />
        </span>
        <div className="min-w-0">
          <h1 className="font-display text-[26px] leading-tight text-slate-50">{title}</h1>
          <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-slate-400">{subtitle}</p>
        </div>
      </div>
      {children ? (
        <div
          className="anim-rise anim-stagger flex shrink-0 items-center gap-2"
          style={{ '--i': 2 } as CSSProperties}
        >
          {children}
        </div>
      ) : null}
    </header>
  )
}
