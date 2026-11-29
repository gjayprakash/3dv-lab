import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'

/**
 * Who made the bundled meshes.
 *
 * Nineteen of them are CC-BY-4.0, which allows everything this product does
 * with them — commercial use, redistribution from our own bucket, changes to
 * the geometry — on one condition: the author is named where a person using
 * the work can see it. A manifest on the server is a record of where a file
 * came from; it is not attribution. This list is.
 *
 * The CC0 pieces are here too. They ask for nothing, but they were made by
 * people as well, and one list is easier to keep honest than two.
 *
 * Collapsed by default because it is long and nobody needs it while they
 * work, and open one click from the panel they are already in — the licence
 * asks for reachable, not prominent.
 */
export function DecorCredits(): React.JSX.Element | null {
  const items = useDecorCatalogStore((state) => state.items)
  const [open, setOpen] = useState(false)

  const credited = useMemo(
    () =>
      items
        .filter((item) => item.credit !== undefined)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [items],
  )
  if (credited.length === 0) return null

  const byLicence = new Map<string, number>()
  for (const item of credited) byLicence.set(item.credit?.license ?? '', (byLicence.get(item.credit?.license ?? '') ?? 0) + 1)
  const summary = [...byLicence.entries()].map(([licence, count]) => `${count} ${licence}`).join(', ')

  return (
    <div className="flex flex-col gap-1.5 border-t border-ink-700 pt-3">
      <button
        type="button"
        onClick={() => setOpen((was) => !was)}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-left text-[11px] font-semibold tracking-wide text-slate-500 uppercase hover:text-slate-300"
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        Model credits
        <span className="ml-auto font-normal normal-case tracking-normal text-slate-600">{summary}</span>
      </button>

      {open ? (
        <div className="flex flex-col gap-1">
          <p className="text-[11px] leading-snug text-slate-500">
            The bundled models are the work of the people below, used under the licence shown. Pieces
            you upload yourself are not listed.
          </p>
          <ul className="flex flex-col gap-0.5">
            {credited.map((item) => (
              <li key={item.id} className="flex items-baseline gap-1.5 text-[11px] leading-snug">
                <span className="text-slate-300">{item.name}</span>
                <span className="text-slate-500">
                  by {item.credit?.authors.join(', ') || 'unknown'} · {item.credit?.license}
                </span>
                <a
                  href={item.credit?.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="ml-auto shrink-0 text-slate-500 hover:text-amber-400"
                  aria-label={`Source for ${item.name}`}
                >
                  <ExternalLink size={11} />
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
