import { useRef, useState } from 'react'
import { LoaderCircle, Upload } from 'lucide-react'

/**
 * Drag-and-drop file target, shared by the PDF libraries and the object upload.
 *
 * Only the presentation and the drop plumbing live here — keyboard activation,
 * the hidden input, the drag-over state. What a dropped file *means* belongs to
 * the caller, which owns its own store and its own wording, and checks the
 * file itself: `accept` is a hint to the browser's picker, not a guarantee.
 */
export function FileDropzone({
  accept,
  onFile,
  busy = false,
  label,
  busyLabel,
  hint,
  compact = false,
  capture,
}: {
  /** The picker's filter, as the `accept` attribute takes it: `application/pdf,.pdf`. */
  readonly accept: string
  readonly onFile: (file: File) => void | Promise<void>
  /** Left out by a caller that does its work after the picker closes, not during it. */
  readonly busy?: boolean
  readonly label: string
  readonly busyLabel?: string
  /** Second line, shown only at full size. */
  readonly hint?: string
  readonly compact?: boolean
  /**
   * Asks a phone to offer its camera as well as the gallery. `environment` is
   * the back camera — the one pointed at a venue. Desktops ignore it.
   */
  readonly capture?: 'environment' | 'user'
}): React.JSX.Element {
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const take = (file: File | undefined): void => {
    if (file) void onFile(file)
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => inputRef.current?.click()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click()
      }}
      onDragOver={(event) => {
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        take(event.dataTransfer.files[0])
      }}
      className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed text-center transition ${
        compact ? 'px-3 py-6' : 'px-4 py-10'
      } ${
        dragging
          ? 'border-amber-400 bg-amber-400/10 text-amber-200'
          : 'border-ink-600 bg-ink-950 text-slate-400 hover:border-amber-400/60 hover:text-slate-200'
      }`}
    >
      {busy ? (
        <LoaderCircle size={compact ? 18 : 22} className="animate-spin" />
      ) : (
        <Upload size={compact ? 18 : 22} />
      )}
      <span className="text-[12px]">{busy ? (busyLabel ?? label) : label}</span>
      {!compact && hint ? <span className="text-[11px] text-slate-600">{hint}</span> : null}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        {...(capture ? { capture } : {})}
        hidden
        onChange={(event) => take(event.target.files?.[0])}
      />
    </div>
  )
}
