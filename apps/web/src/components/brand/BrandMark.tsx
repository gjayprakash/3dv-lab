/**
 * The mark: two rings resting on a floor tile.
 *
 * Rings for the wedding, a lone isometric tile for the floor plan — the two
 * things the product is about, and nothing else. Drawn as strokes so it reads
 * at 18px in the nav rail and at 44px on the sign-in page from the same file.
 *
 * The interlock is real, not implied: the ivory ring is drawn over the gold
 * one, then a short arc of gold is redrawn over the ivory at the lower
 * crossing, so each ring passes through the other once.
 */
export function BrandMark({
  size = 36,
  className = '',
}: {
  readonly size?: number
  readonly className?: string
}): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id="brand-tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2a2216" />
          <stop offset="1" stopColor="#171410" />
        </linearGradient>
        <radialGradient id="brand-glow" cx="0.5" cy="0.35" r="0.6">
          <stop offset="0" stopColor="#e0b64a" stopOpacity="0.28" />
          <stop offset="1" stopColor="#e0b64a" stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect width="40" height="40" rx="10" fill="url(#brand-tile)" />
      <rect width="40" height="40" rx="10" fill="url(#brand-glow)" />
      <rect
        x="0.5"
        y="0.5"
        width="39"
        height="39"
        rx="9.5"
        stroke="#e0b64a"
        strokeOpacity="0.35"
      />

      {/* The floor tile, in isometric projection. */}
      <path
        d="M20 36.5 L32.5 30 L20 23.5 L7.5 30 Z"
        fill="#e0b64a"
        fillOpacity="0.08"
        stroke="#8e8f97"
        strokeWidth="1"
        strokeLinejoin="round"
      />

      {/* Gold ring, then ivory over it, then gold back over ivory at the
          lower crossing. */}
      <circle cx="15.5" cy="17" r="8" stroke="#e0b64a" strokeWidth="2.3" />
      <circle cx="24.5" cy="17" r="8" stroke="#f3e7d3" strokeWidth="2.3" />
      <path
        d="M17.57 24.73 A8 8 0 0 0 22.05 21.59"
        stroke="#e0b64a"
        strokeWidth="2.3"
        strokeLinecap="butt"
      />
    </svg>
  )
}
