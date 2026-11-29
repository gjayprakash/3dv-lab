import { useState } from 'react'
import { Check, Pencil } from 'lucide-react'

/**
 * A name that becomes a text field when the pencil is clicked.
 *
 * The same control was written twice, character for character, on the mood
 * board cards and the floor plan cards; venues and their folders would have
 * made it four. Two behaviours in it are load-bearing and easy to lose in a
 * rewrite, so they live here once:
 *
 *  - the submit button cancels the input's `blur` with `onMouseDown`, or the
 *    blur tears the form down before the click is ever delivered;
 *  - blurring anywhere else abandons the edit, which is what makes "only one
 *    card is editing at a time" true without any coordinating state.
 *
 * The editing flag is the component's own, so a page holding a list of these
 * keeps no `editing`/`draft` pair of its own.
 */
export function InlineRename({
  value,
  onCommit,
  as: Tag = 'h2',
  className = 'text-[13px] font-medium text-slate-100',
  maxLength,
  label = 'Rename',
}: {
  readonly value: string
  /** Called only with a trimmed, non-empty name that is actually different. */
  readonly onCommit: (next: string) => void
  /** What the name is rendered as when it is not being edited. */
  readonly as?: 'h2' | 'h3' | 'span'
  readonly className?: string
  /**
   * The server's limit for this particular name, so the field stops where the
   * API would refuse. It has no default: the four things renamed through here
   * are not capped alike, and a default would quietly truncate the ones with
   * more room.
   */
  readonly maxLength: number
  readonly label?: string
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)

  if (editing) {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const next = draft.trim()
          if (next && next !== value) onCommit(next)
          setEditing(false)
        }}
        className="flex min-w-0 flex-1 gap-1.5"
      >
        <input
          autoFocus
          value={draft}
          maxLength={maxLength}
          aria-label={label}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setEditing(false)
          }}
          className="min-w-0 flex-1 rounded-md border border-ink-600 bg-ink-950 px-2 py-1 text-[12px] text-slate-100 outline-none focus:border-amber-400"
        />
        <button
          type="submit"
          aria-label="Save name"
          // Commit before the input's blur can cancel the edit.
          onMouseDown={(event) => event.preventDefault()}
          className="rounded-md border border-ink-700 px-1.5 text-slate-300 hover:border-amber-400/50"
        >
          <Check size={13} />
        </button>
      </form>
    )
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <Tag className={`min-w-0 flex-1 truncate ${className}`}>{value}</Tag>
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={() => {
          setDraft(value)
          setEditing(true)
        }}
        className="rounded p-1 text-slate-600 hover:text-slate-200"
      >
        <Pencil size={12} />
      </button>
    </div>
  )
}
