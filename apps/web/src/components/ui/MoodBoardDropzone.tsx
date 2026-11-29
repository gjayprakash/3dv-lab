import { useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import type { MoodBoardDetail } from '@venue/shared'
import { useMoodBoardsStore } from '../../store/useMoodBoardsStore'
import { largePdfWarning } from '../../utils/largeUpload'
import { FileDropzone } from './FileDropzone'

/**
 * Upload target for a new mood board.
 *
 * Used both on the Themes page and inside the studio picker, so there is a
 * single upload path: a board is always parsed the same way and always lands in
 * the library.
 */
export function MoodBoardDropzone({
  onUploaded,
  compact = false,
}: {
  readonly onUploaded?: (board: MoodBoardDetail) => void
  readonly compact?: boolean
}): React.JSX.Element {
  const uploading = useMoodBoardsStore((state) => state.uploading)
  const upload = useMoodBoardsStore((state) => state.upload)
  // Local, not in the store: it is advice about this attempt, not a failure of
  // it, and the upload carries on regardless.
  const [warning, setWarning] = useState<string | null>(null)

  return (
    <div className="flex flex-col gap-2">
      <FileDropzone
        accept="application/pdf,.pdf"
        compact={compact}
        busy={uploading}
        label="Drop a mood board PDF, or click to browse"
        busyLabel="Reading palette…"
        hint="The palette is extracted from the page and saved to your library."
        onFile={async (file) => {
          setWarning(largePdfWarning(file))
          const board = await upload(file)
          if (board) onUploaded?.(board)
        }}
      />
      {warning ? (
        <p className="flex items-start gap-2 rounded-md border border-amber-400/40 bg-amber-400/10 px-2.5 py-2 text-[11.5px] text-amber-200">
          <TriangleAlert size={14} className="mt-px shrink-0" /> {warning}
        </p>
      ) : null}
    </div>
  )
}
