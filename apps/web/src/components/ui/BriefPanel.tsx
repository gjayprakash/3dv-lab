import type { DesignBrief } from '@venue/shared'

/**
 * The brief, as the couple read it.
 *
 * What the stylist saw ("indoor hall, stage on the far wall"), what it will
 * keep, the concept in their language, the palette it took from the board and
 * the pieces it means to show. The concept and the notes are plain textareas
 * rather than fields — "actually the stage is on the left wall" typed into
 * either should flow straight into the next brief, and a form with a box per
 * fact could not take that sentence.
 */
export function BriefPanel({
  brief,
  notes,
  concept,
  onNotes,
  onConcept,
  editable,
}: {
  readonly brief: DesignBrief
  readonly notes: string
  readonly concept: string
  readonly onNotes: (value: string) => void
  readonly onConcept: (value: string) => void
  readonly editable: boolean
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-4 text-[13px]">
      <p className="text-slate-300">
        <span className="text-slate-500">Read as </span>
        {brief.venueRead.kind || 'a venue'}
        {brief.venueRead.lighting ? <span className="text-slate-500"> · {brief.venueRead.lighting}</span> : null}
      </p>

      {/* The decision, and which input made it — so "night" in the notes can be seen to have landed before anything is paid for. */}
      <p className="text-[12.5px] text-slate-300">
        <span className="text-slate-500">Lit </span>
        {brief.lighting.timeOfDay === 'as-photographed' ? 'as photographed' : `as ${brief.lighting.timeOfDay.replace('-', ' ')}`}
        {brief.lighting.reason ? <span className="text-slate-500"> · {brief.lighting.reason}</span> : null}
      </p>

      {brief.mustShow.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11.5px] uppercase tracking-wide text-slate-500">pieces the stylist picked</span>
          {brief.mustShow.map((piece) => (
            <span key={piece.objectId} className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[11.5px] text-amber-100">
              {piece.label}
            </span>
          ))}
          {brief.mayOmit.length > 0 ? (
            <span className="text-[11.5px] text-slate-500" title={brief.mayOmit.map((piece) => piece.reason).filter(Boolean).join(' · ')}>
              · {brief.mayOmit.length} more on the board’s pages
            </span>
          ) : null}
        </div>
      ) : null}

      {brief.venueRead.keep.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11.5px] uppercase tracking-wide text-slate-500">keeping</span>
          {brief.venueRead.keep.map((item) => (
            <span key={item} className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[11.5px] text-emerald-200">
              {item}
            </span>
          ))}
        </div>
      ) : null}

      {editable ? (
        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] uppercase tracking-wide text-slate-500">Concept</span>
          <textarea
            value={concept}
            onChange={(event) => onConcept(event.target.value)}
            rows={4}
            className="w-full resize-y rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-[13px] leading-relaxed text-slate-100 outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20"
          />
        </label>
      ) : (
        <p className="leading-relaxed text-slate-200">{concept}</p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {brief.palette.length > 0 ? (
          <div className="flex items-center gap-1" aria-label="Palette">
            {brief.palette.map((hex) => (
              <span key={hex} title={hex} className="h-5 w-5 rounded-full border border-white/10" style={{ background: hex }} />
            ))}
          </div>
        ) : null}
        {brief.pieces.map((piece) => (
          <span key={piece} className="rounded-full border border-ink-700 bg-ink-900 px-2 py-0.5 text-[11.5px] text-slate-300">
            {piece}
          </span>
        ))}
      </div>

      {editable ? (
        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] uppercase tracking-wide text-slate-500">Notes — these outrank the board</span>
          <textarea
            value={notes}
            onChange={(event) => onNotes(event.target.value)}
            rows={2}
            placeholder="e.g. actually the stage is on the left wall; keep the chandeliers"
            className="w-full resize-y rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-[13px] text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20"
          />
        </label>
      ) : null}
    </div>
  )
}
