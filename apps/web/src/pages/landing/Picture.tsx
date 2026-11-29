import { PICTURES } from './pictures'

/** Whether a picture was actually produced; some slots wait on a capture a person has to supply. */
export function hasPicture(name: string): boolean {
  return name in PICTURES
}

/**
 * One of the landing page's pictures, in the best format the browser takes.
 *
 * AVIF first, WebP next, JPEG for anything older, each with the widths the
 * assets script actually rendered — and always the intrinsic size, so the
 * space is reserved before a byte of image arrives. A landing page that
 * reflows as its photographs land is the one thing the performance budget
 * cannot survive.
 *
 * `priority` marks the hero's picture: eager, high fetch priority, decoded
 * synchronously so it is the largest paint rather than something that arrives
 * after it. Everything else is lazy and async.
 *
 * A name with no file behind it renders nothing rather than a broken image:
 * the page ships with every picture the product could produce on its own, and
 * the slots that wait on a screen capture simply stay closed until there is
 * one. Sections check `hasPicture` and lay themselves out accordingly.
 */
export function Picture({
  name,
  alt,
  sizes,
  className = '',
  priority = false,
}: {
  readonly name: string
  readonly alt: string
  /** The CSS width of the slot, for the browser to choose a width with. */
  readonly sizes: string
  readonly className?: string
  readonly priority?: boolean
}): React.JSX.Element | null {
  const picture = (PICTURES as Record<string, { widths: readonly number[]; width: number; height: number } | undefined>)[name]
  if (!picture) return null
  const set = (extension: string): string => picture.widths.map((width) => `/landing/${name}-${width}.${extension} ${width}w`).join(', ')
  return (
    <picture>
      <source type="image/avif" srcSet={set('avif')} sizes={sizes} />
      <source type="image/webp" srcSet={set('webp')} sizes={sizes} />
      <img
        src={`/landing/${name}-${picture.width}.jpg`}
        srcSet={set('jpg')}
        sizes={sizes}
        alt={alt}
        width={picture.width}
        height={picture.height}
        className={className}
        loading={priority ? 'eager' : 'lazy'}
        decoding={priority ? 'sync' : 'async'}
        {...(priority ? { fetchPriority: 'high' as const } : {})}
      />
    </picture>
  )
}

/**
 * A single URL for a component that cannot take a `srcset` — the compare
 * slider, which holds two plain `<img>` tags so its two layers stay pixel-
 * aligned.
 *
 * Read once, at first render, from the viewport's own width. A phone that
 * downloads a 1200-pixel photograph for a 380-pixel frame spends half a
 * second of its largest paint on pixels it throws away, and the slider is the
 * hero, so that half second is the page's whole first impression.
 */
export function pictureUrl(name: string, slotFraction = 1): string {
  const picture = (PICTURES as Record<string, { widths: readonly number[]; width: number } | undefined>)[name]
  if (!picture) return ''
  const viewport = typeof window === 'undefined' ? 1200 : window.innerWidth
  const density = typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1)
  const wanted = viewport * slotFraction * density
  const fit = picture.widths.find((width) => width >= wanted) ?? picture.width
  return `/landing/${name}-${fit}.jpg`
}
