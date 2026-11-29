import type { CSSProperties } from 'react'
import type { Point2D } from '../../types'
import { useReducedMotion } from '../../utils/motion'
import { DEMO_PLAN } from './demoPlan'

/** Metres of breathing room around the plan, so no wall is flush with an edge. */
const PAD = 2
/**
 * Where the drawing fades out, as a fraction of the band.
 *
 * It has to reach nothing, not merely get faint: a wall passing under a label
 * is the thing this replaced. The fade completes around the foot of the
 * headline, which leaves the sentence below it and every field clear.
 */
const MASK = 'linear-gradient(to bottom, #000 0%, #000 34%, transparent 58%)'

/** The outer shell is drawn first and takes longest; the partitions follow it in. */
const TRACE_MS = 1800
const TRACE_STAGGER_MS = 120

/** Banquet rounds, in plan metres, laid out down the hall either side of the aisle. */
const TABLES: readonly Point2D[] = [
  { x: -5.5, y: 2.6 },
  { x: -5.5, y: -2.6 },
  { x: -1.5, y: 3.2 },
  { x: -1.5, y: -3.2 },
  { x: 2, y: 2.6 },
  { x: 2, y: -2.6 },
  { x: -3.5, y: 0 },
  { x: 0.5, y: 0 },
]

/** Candlelight: the alcove, the aisle, and the lounge end. */
const CANDLES: readonly Point2D[] = [
  { x: -7.6, y: 0 },
  { x: -2, y: 1.6 },
  { x: 3.2, y: -1.2 },
]

/** Plan space is Y-up and SVG is Y-down, so the drawing is the plan with its y negated. */
function toSvg(point: Point2D): Point2D {
  return { x: point.x, y: -point.y }
}

function pathData(points: readonly Point2D[], closed: boolean): string {
  const drawn = points.map(toSvg)
  const [first, ...rest] = drawn
  if (!first) return ''
  return `M ${first.x} ${first.y} ${rest.map((p) => `L ${p.x} ${p.y}`).join(' ')}${closed ? ' Z' : ''}`
}

/**
 * How long a wall is, in the drawing's own units.
 *
 * Worked out rather than measured with `getTotalLength`: every path here is a
 * polyline, so the sum of its segments is exact, and knowing it before the
 * first paint is what lets the dash be set in the same render as the element.
 */
function pathLength(points: readonly Point2D[], closed: boolean): number {
  let total = 0
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1]
    const to = points[index]
    if (from && to) total += Math.hypot(to.x - from.x, to.y - from.y)
  }
  const first = points[0]
  const last = points[points.length - 1]
  if (closed && first && last) total += Math.hypot(first.x - last.x, first.y - last.y)
  return total
}

/** The plan's extent in drawing coordinates. Worked out here rather than with
 *  `planBounds`, whose module pulls three in — and no part of this page below
 *  `lg` is allowed to cost a 3D engine. */
function viewBox(): string {
  const points = DEMO_PLAN.flatMap((path) => path.points.map(toSvg))
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const width = Math.max(...xs) - minX
  const height = Math.max(...ys) - minY
  return `${minX - PAD} ${minY - PAD} ${width + PAD * 2} ${height + PAD * 2}`
}

const VIEW_BOX = viewBox()

/**
 * The venue, traced across the top of the sign-in screen on a phone.
 *
 * The wide layout shows the room built in 3D; a phone gets the same building
 * as a line drawing, because the alternative on the first screen of the app is
 * half a megabyte of 3D engine parsed before anything has been signed into.
 * Flat SVG costs nothing, arrives with the markup, and says the same thing:
 * this is a tool for drawing a venue.
 *
 * Purely decorative, so it is hidden from assistive technology and cannot be
 * hit, and it is masked away entirely above the form rather than dimmed
 * behind it.
 */
export function AuthPlanMotif(): React.JSX.Element {
  const reduced = useReducedMotion()

  return (
    <div
      aria-hidden="true"
      /*
        A band across the top rather than a wash behind everything. Behind a
        form, a traced wall passing under a label reads as a rendering fault
        rather than as texture, however faint it is — so the drawing is given
        the headline's half of the screen and is gone by the time the first
        field starts.
      */
      className="pointer-events-none absolute inset-x-0 top-0 h-[42%] overflow-hidden"
    >
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox={VIEW_BOX}
        // Fitted, not filled: cropping a hall that is twice as wide as it is
        // deep into a phone leaves disconnected fragments, which read as a
        // mistake. Whole and faint reads as a plan.
        preserveAspectRatio="xMidYMid meet"
        fill="none"
        style={{
          // Dissolved rather than dimmed. A partially transparent overlay
          // still leaves a stroke detectable against flat ink; a mask removes
          // the pixels, so there is nothing left to notice behind the form.
          maskImage: MASK,
          WebkitMaskImage: MASK,
        }}
      >
        <defs>
          <filter id="auth-candle-glow" x="-200%" y="-200%" width="500%" height="500%">
            <feGaussianBlur stdDeviation="0.55" />
          </filter>
        </defs>

        {DEMO_PLAN.map((path, index) => {
          const length = pathLength(path.points, path.closed)
          return (
            <path
              key={path.id}
              d={pathData(path.points, path.closed)}
              stroke="var(--color-accent)"
              strokeOpacity={0.09}
              strokeWidth={0.1}
              strokeLinecap="round"
              strokeLinejoin="round"
              style={
                reduced
                  ? undefined
                  : ({
                      strokeDasharray: length,
                      strokeDashoffset: length,
                      animation: `trace ${TRACE_MS}ms var(--ease-soft) ${index * TRACE_STAGGER_MS}ms forwards`,
                    } as CSSProperties)
              }
            />
          )
        })}

        {/* Tables and candles only once the room they stand in exists. */}
        {TABLES.map((table, index) => {
          const { x, y } = toSvg(table)
          return (
            <circle
              key={`table-${index}`}
              cx={x}
              cy={y}
              r={0.78}
              stroke="var(--color-accent)"
              strokeOpacity={0.07}
              strokeWidth={0.08}
              style={
                reduced
                  ? undefined
                  : ({
                      animation: `fade 700ms var(--ease-soft) ${TRACE_MS + index * 90}ms both`,
                    } as CSSProperties)
              }
            />
          )
        })}

        {CANDLES.map((candle, index) => {
          const { x, y } = toSvg(candle)
          return (
            <circle
              key={`candle-${index}`}
              cx={x}
              cy={y}
              r={0.5}
              fill="#e0b64a"
              fillOpacity={0.16}
              filter="url(#auth-candle-glow)"
              style={
                reduced
                  ? undefined
                  : ({
                      // Staggered and prime-ish lengths, so the three never breathe in unison.
                      animation: `candle ${4.4 + index * 0.7}s var(--ease-soft) ${TRACE_MS + index * 500}ms infinite`,
                    } as CSSProperties)
              }
            />
          )
        })}
      </svg>

      {/* A little warmth at the very top, where the brand sits. */}
      <div
        className="absolute inset-0"
        style={{ backgroundImage: 'radial-gradient(130% 80% at 50% -20%, rgba(224,182,74,0.10) 0, transparent 62%)' }}
      />
    </div>
  )
}
