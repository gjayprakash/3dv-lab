/**
 * Loading placeholders shaped like the cards they stand in for.
 *
 * A spinner says "wait"; a placeholder in the right shape says what is coming
 * and stops the page jumping when it arrives, because the grid is already the
 * right height.
 */
export function SkeletonGrid({
  count = 6,
  media = true,
}: {
  readonly count?: number
  /** Include the thumbnail block — libraries have one, projects do not. */
  readonly media?: boolean
}): React.JSX.Element {
  return (
    <div
      aria-hidden="true"
      className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
    >
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          style={{ '--i': index } as React.CSSProperties}
          className="anim-fade anim-stagger overflow-hidden rounded-xl border border-ink-700 bg-ink-900"
        >
          {media ? <div className="skeleton aspect-[4/3]" /> : null}
          <div className={`flex flex-col gap-2.5 p-3.5 ${media ? 'border-t border-ink-700' : ''}`}>
            <div className="skeleton h-3.5 w-1/2 rounded" />
            <div className="skeleton h-2.5 w-3/4 rounded" />
            <div className="skeleton mt-1 h-2.5 w-1/3 rounded" />
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * Stands in for a route while its chunk downloads.
 *
 * Deliberately not card-shaped: the same boundary covers the libraries and the
 * studio, and a grid of cards flashing before a 3D room would be a worse lie
 * than three quiet bars. It fills its parent so the shell around it does not
 * move when the page lands.
 */
export function RouteFallback(): React.JSX.Element {
  return (
    <div aria-hidden="true" className="flex h-full w-full items-center justify-center p-8">
      <div className="anim-fade flex w-full max-w-sm flex-col gap-3">
        <div className="skeleton h-3.5 w-1/3 rounded" />
        <div className="skeleton h-2.5 w-2/3 rounded" />
        <div className="skeleton h-2.5 w-1/2 rounded" />
      </div>
    </div>
  )
}

/**
 * A whole list page, before any of it exists.
 *
 * The point is that it is the *same* `SkeletonGrid` the page itself shows
 * while its data loads, inside the same container and under the same heading
 * shape. A first visit used to paint three times — a fallback while the chunk
 * downloaded, then a different-shaped skeleton while the request ran, then the
 * content — and two unlike placeholders swapping into each other is what reads
 * as a flicker. Now the first two are indistinguishable, so the chunk arriving
 * changes nothing on screen and the wait looks like one state.
 */
export function ListFallback({
  count = 6,
  media = true,
}: {
  readonly count?: number
  readonly media?: boolean
}): React.JSX.Element {
  return (
    <div aria-hidden="true" className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl px-8 py-10">
        {/* The heading block: an icon tile, a title and a subtitle, at the
            sizes `PageHeader` renders them. */}
        <div className="flex items-center gap-3">
          <div className="skeleton h-9 w-9 shrink-0 rounded-lg" />
          <div className="flex flex-col gap-2">
            <div className="skeleton h-4 w-44 rounded" />
            <div className="skeleton h-2.5 w-72 rounded" />
          </div>
        </div>
        <SkeletonGrid count={count} media={media} />
      </div>
    </div>
  )
}
