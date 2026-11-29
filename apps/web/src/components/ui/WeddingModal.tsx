import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Heart, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import type { VisualiseFolderSummary } from '@venue/shared'
import { VISUALISE_FOLDER_DESCRIPTION_MAX, VISUALISE_FOLDER_NAME_MAX } from '@venue/shared'
import type { FolderFields } from '../../store/useVisualiseStore'
import { FileDropzone } from './FileDropzone'
import { Modal } from './Modal'
import { heicToJpeg, looksHeic } from '../../utils/heic'

/**
 * Whose wedding this is, in one dialog: a name, a line about it, and a
 * picture to know it by.
 *
 * The same dialog creates a wedding and edits one, because they ask the same
 * three questions and a detail that can only be set once is a detail that is
 * wrong forever. `wedding` is what tells them apart — null is a new one.
 *
 * All three are asked before anything is written. An empty wedding called
 * "New wedding" is one somebody has to go back and rename, and a grid of
 * identical grey cards is the thing folders exist to prevent, so the name is
 * required and the other two are offered here, where the user is already
 * thinking about this wedding, rather than left for a later visit.
 *
 * The picture is previewed from an object URL, which is revoked when it is
 * replaced or the dialog closes. Nothing is uploaded until the button: a
 * photo chosen and then cancelled costs the bucket nothing.
 */
export function WeddingModal({ open, wedding, onClose, onSave }: {
  readonly open: boolean
  /** The wedding being edited, or null to create one. */
  readonly wedding: VisualiseFolderSummary | null
  readonly onClose: () => void
  /** Resolves true when it was written; false leaves the dialog open with an error. `cover` null leaves the picture it has. */
  readonly onSave: (details: FolderFields) => Promise<boolean>
}): React.JSX.Element | null {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [cover, setCover] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  /** Turning a phone photo into something the browser will draw takes a moment. */
  const [decoding, setDecoding] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const editing = wedding !== null

  /**
   * The chosen file, as something the browser will draw.
   *
   * Anything a browser understands is shown straight from an object URL. A
   * HEIC is not: no browser renders it, so it is decoded here first, by a
   * WebAssembly decoder imported at this moment and never before. Someone
   * who only ever picks JPEGs never downloads it.
   *
   * Every URL this makes is revoked when the choice changes, and `cancelled`
   * stops a slow decode from painting over a newer pick.
   */
  useEffect(() => {
    if (!cover) {
      setPreview(null)
      setDecoding(false)
      return
    }

    let cancelled = false
    const urls: string[] = []
    const show = (blob: Blob): void => {
      const url = URL.createObjectURL(blob)
      urls.push(url)
      if (!cancelled) setPreview(url)
    }

    setError(null)
    if (!looksHeic(cover)) {
      setDecoding(false)
      show(cover)
    } else {
      setPreview(null)
      setDecoding(true)
      void heicToJpeg(cover)
        .then((blob) => show(blob))
        .catch((cause: unknown) => {
          // Said out loud rather than swallowed: the first browser decoder
          // failed on real iPhone shots and the reason was invisible.
          console.warn('HEIC could not be decoded', cause)
          if (!cancelled) unusable()
        })
        .finally(() => {
          if (!cancelled) setDecoding(false)
        })
    }

    return () => {
      cancelled = true
      for (const url of urls) URL.revokeObjectURL(url)
    }
  }, [cover])

  // Opening fills the fields from the wedding being edited, or empties them
  // for a new one. Keyed on `open` as well, so reopening after an abandoned
  // edit starts from what was saved rather than from what was typed.
  useEffect(() => {
    if (!open) return
    setName(wedding?.name ?? '')
    setDescription(wedding?.description ?? '')
    setCover(null)
    setError(null)
    setDecoding(false)
    setSaving(false)
  }, [open, wedding])

  /**
   * A file the browser cannot draw is a file the server will refuse.
   *
   * The decoder used for the preview is the same library, at the same
   * version, that the server uses for the upload. So a HEIC that fails here
   * fails there, and a format the browser will not draw at all is one the
   * server never accepted. Hedging with "save and see" would send someone
   * to a refusal we can already predict; better to say so now and let them
   * pick again.
   */
  const unusable = (): void => {
    setCover(null)
    setError('That file cannot be used as a picture. Choose a JPEG, PNG, WebP or HEIC photo.')
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed || saving) return
    setSaving(true)
    setError(null)
    const done = await onSave({ name: trimmed, description: description.trim(), cover })
    setSaving(false)
    if (done) onClose()
    else setError(editing ? 'That could not be saved. Try again in a moment.' : 'The wedding could not be created. Try again in a moment.')
  }

  const field = 'w-full rounded-md border border-ink-600 bg-ink-950 px-2.5 py-2 text-[12.5px] text-slate-100 outline-none transition-colors placeholder:text-slate-600 focus:border-amber-400'
  // What the picture box shows: a newly chosen file first, else the one it already has.
  const shown = preview ?? (cover && decoding ? 'pending' : editing ? wedding.coverUrl : null)

  return (
    <Modal
      open={open}
      onClose={onClose}
      Icon={Heart}
      title={editing ? 'Wedding details' : 'New wedding'}
      subtitle="A wedding holds its venues — haldi, mehendi, sangeet, reception."
      onSubmit={(event) => void submit(event)}
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg border border-ink-700 px-3.5 py-1.5 text-[12.5px] text-slate-300 hover:border-slate-500">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || !name.trim()}
            className="flex items-center gap-2 rounded-lg bg-amber-400 px-3.5 py-1.5 text-[12.5px] font-semibold text-ink-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? <LoaderCircle size={14} className="animate-spin" /> : null}
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Create wedding'}
          </button>
        </>
      }
    >
      <label className="flex flex-col gap-1.5">
        <span className="text-[11.5px] font-medium text-slate-300">Name</span>
        <input
          autoFocus
          value={name}
          maxLength={VISUALISE_FOLDER_NAME_MAX}
          onChange={(event) => setName(event.target.value)}
          placeholder="Soumaly and Arjun"
          className={field}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="flex items-baseline justify-between text-[11.5px] font-medium text-slate-300">
          Description
          <span className="text-[11px] font-normal text-slate-600">Optional · {VISUALISE_FOLDER_DESCRIPTION_MAX - description.length} left</span>
        </span>
        <textarea
          rows={3}
          value={description}
          maxLength={VISUALISE_FOLDER_DESCRIPTION_MAX}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Three days in December at the Palm Lawn, Jaipur. Marigold and ivory throughout."
          className={`${field} resize-none`}
        />
      </label>

      <div className="flex flex-col gap-1.5">
        <span className="text-[11.5px] font-medium text-slate-300">
          Cover picture <span className="font-normal text-slate-600">· Optional, the face of the folder</span>
        </span>
        {shown ? (
          <div className="flex items-center gap-3 rounded-lg border border-ink-700 bg-ink-950 p-2">
            {decoding ? (
              <span className="flex h-20 w-28 shrink-0 items-center justify-center rounded-md border border-ink-700 bg-ink-900 text-slate-500" aria-label="Preparing the preview">
                <LoaderCircle size={18} className="animate-spin" />
              </span>
            ) : (
              <img src={shown} alt="" onError={unusable} className="h-20 w-28 shrink-0 rounded-md object-cover" />
            )}
            <span className="min-w-0 flex-1 truncate text-[12px] text-slate-400">{cover ? cover.name : 'The picture it has now'}</span>
            {cover ? (
              <button
                type="button"
                onClick={() => setCover(null)}
                aria-label="Undo this picture"
                className="rounded-md p-1.5 text-slate-500 transition hover:bg-ink-800 hover:text-slate-200"
              >
                <X size={15} />
              </button>
            ) : null}
          </div>
        ) : null}


        <FileDropzone
          compact
          accept="image/*,.heic,.heif"
          label={shown ? 'Drop another picture to replace it' : 'Drop a picture, or click to choose'}
          onFile={(file) => setCover(file)}
        />
        <span className="text-[11px] text-slate-600">Left empty, the wedding shows its newest venue.</span>
      </div>

      {error ? (
        <p className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
          <TriangleAlert size={14} className="mt-px shrink-0" /> {error}
        </p>
      ) : null}
    </Modal>
  )
}
