import { useEffect } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

/**
 * The dialog every modal in here is: a dimmed page, a card in the middle, an
 * icon and a title, a body that scrolls, and a row of buttons at the bottom.
 *
 * It was written three times character for character — the object upload, its
 * colours step, and now a wedding — so the parts that are easy to leave out of
 * a fourth copy live here once:
 *
 *  - Escape closes, and the listener is only attached while open;
 *  - the backdrop is a real button, so a pointer and a screen reader have the
 *    same way out as the × does;
 *  - the card is a flex column with `min-h-0` on the body, which is what lets
 *    a long body scroll inside `max-h-[88vh]` instead of pushing the footer
 *    off the screen.
 *
 * `onSubmit` makes the card a `<form>`, so Enter in a field means the primary
 * button — worth having for anything with fields in it, and the reason this
 * takes a handler rather than leaving the caller to wrap its own children.
 *
 * Not used by the video walkthrough, which is a bottom sheet on a phone and a
 * dialog on a desktop; that is a different shape, not a variant of this one.
 */
export function Modal({
  open,
  onClose,
  Icon,
  title,
  subtitle,
  onSubmit,
  footer,
  children,
}: {
  readonly open: boolean
  readonly onClose: () => void
  readonly Icon: LucideIcon
  readonly title: string
  readonly subtitle?: string
  /** Given, the card is a form and Enter submits it. */
  readonly onSubmit?: (event: FormEvent) => void
  readonly footer: ReactNode
  readonly children: ReactNode
}): React.JSX.Element | null {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const card = (
    <>
      <header className="flex items-center gap-3 border-b border-ink-700 px-5 py-3.5">
        <Icon size={16} className="text-amber-400" />
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-semibold text-slate-100">{title}</h2>
          {subtitle ? <p className="text-[11.5px] text-slate-500">{subtitle}</p> : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded-md p-1.5 text-slate-500 transition-all duration-150 hover:rotate-90 hover:bg-ink-800 hover:text-slate-200"
        >
          <X size={16} />
        </button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">{children}</div>

      <footer className="flex items-center justify-end gap-3 border-t border-ink-700 px-5 py-3">{footer}</footer>
    </>
  )

  const shell = 'anim-pop relative flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 shadow-2xl'

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-center justify-center p-6">
      <button type="button" aria-label="Close" onClick={onClose} className="anim-fade absolute inset-0 cursor-default bg-black/70 backdrop-blur-sm" />
      {onSubmit ? (
        <form onSubmit={onSubmit} className={shell}>
          {card}
        </form>
      ) : (
        <div className={shell}>{card}</div>
      )}
    </div>,
    document.body,
  )
}
