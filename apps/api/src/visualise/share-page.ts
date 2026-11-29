/**
 * The page a shared look arrives at, as a string of HTML.
 *
 * It is built here, on the server, for one reason: the crawlers that draw a
 * card in a chat do not run JavaScript. The web app is client-rendered, so a
 * link into it shows whatever the shell says, which is the landing page's own
 * card no matter what was shared. A card with the render on it has to come
 * from something that answers with the tags already in the body.
 *
 * Everything interpolated here is a name somebody typed: a venue, a wedding,
 * a mood board. All of it goes through `escapeHtml`, and the tests pin that,
 * because a wedding called `"><script>` must be a wedding called `"><script>`
 * and not a script.
 *
 * `noindex` rather than a `Disallow` rule: an unfurler has to be able to
 * fetch the page to draw the card, and some of them honour robots.txt. Asking
 * search engines not to keep it is the part that actually matters, and this
 * asks them at the page rather than at the door.
 */

/** What the page and its card say. Every name here came from a person. */
export interface SharePageContent {
  /** The venue's display name, e.g. "Palm Lawn". */
  readonly venue: string
  /** The wedding it belongs to, or null when unfiled. */
  readonly wedding: string | null
  /** The theme it was dressed as, or null when it came from a reference photo. */
  readonly theme: string | null
  /**
   * The picture the card shows: the render for a look, the first frame for a
   * walkthrough. A card is an image either way, whatever the page plays.
   */
  readonly imageUrl: string
  /** The film, when this share is a walkthrough rather than a look. */
  readonly video: SharedVideo | null
  /** This page's own address, for `og:url` and the canonical link. */
  readonly pageUrl: string
  /** Where the credit line points. */
  readonly siteUrl: string
}

/** A walkthrough, as the page plays it. */
export interface SharedVideo {
  readonly url: string
  readonly seconds: number
  /** "16:9" or "9:16", so the player holds its shape before a byte arrives. */
  readonly aspect: string
}

/** "24 seconds", or "1 minute 5 seconds": said in words, for someone deciding whether to tap. */
export function runsFor(seconds: number): string {
  const whole = Math.max(1, Math.round(seconds))
  if (whole < 60) return `${whole} second${whole === 1 ? '' : 's'}`
  const minutes = Math.floor(whole / 60)
  const rest = whole % 60
  const head = `${minutes} minute${minutes === 1 ? '' : 's'}`
  return rest === 0 ? head : `${head} ${rest} second${rest === 1 ? '' : 's'}`
}

/** The five characters that would otherwise end an attribute or open a tag. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** "Palm Lawn for Meera and Dev", or just the venue when it is unfiled. */
export function shareTitle({ venue, wedding }: Pick<SharePageContent, 'venue' | 'wedding'>): string {
  return wedding ? `${venue} for ${wedding}` : venue
}

/**
 * The line under the title, in the card and on the page.
 *
 * A walkthrough says how long it runs, because that is what someone wants to
 * know before tapping a video sent to them in a chat.
 */
export function shareDescription({ theme, video }: Pick<SharePageContent, 'theme' | 'video'>): string {
  const dressed = theme ? `Dressed as ${theme}.` : null
  const runs = video ? `A walkthrough, ${runsFor(video.seconds)}.` : null
  return [dressed, runs, 'Seen before it happens.'].filter(Boolean).join(' ')
}

export function sharePageHtml(content: SharePageContent): string {
  const title = escapeHtml(shareTitle(content))
  const description = escapeHtml(shareDescription(content))
  const image = escapeHtml(content.imageUrl)
  const page = escapeHtml(content.pageUrl)
  const site = escapeHtml(content.siteUrl)

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Wedding Venue Studio</title>
<meta name="description" content="${description}">
<meta name="robots" content="noindex, nofollow">
<link rel="canonical" href="${page}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Wedding Venue Studio">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${page}">
<meta property="og:image" content="${image}">${content.video ? `
<meta property="og:video" content="${escapeHtml(content.video.url)}">
<meta property="og:video:type" content="video/mp4">` : ''}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${image}">
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 1.25rem; padding: 1.5rem;
    background: #0b0e13; color: #e2e8f0;
    font: 400 16px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  img, video {
    max-width: min(100%, 68rem); max-height: 72vh; width: auto; border-radius: 12px;
    border: 1px solid #1e2632; box-shadow: 0 24px 60px rgb(0 0 0 / 0.55);
  }
  h1 { margin: 0; font-size: 1.25rem; font-weight: 600; text-align: center; }
  p { margin: 0; color: #94a3b8; font-size: 0.9rem; text-align: center; }
  a { color: #fbbf24; text-decoration: none; }
  a:hover { text-decoration: underline; }
</style>
</head>
<body>
${content.video ? player(content.video, image, title) : `<img src="${image}" alt="${title}">`}
<h1>${title}</h1>
<p>${description}</p>
<p><a href="${site}">Made with Wedding Venue Studio</a></p>
</body>
</html>
`
}

/**
 * The walkthrough, playing in place.
 *
 * `controls` and no autoplay: a film that starts talking on its own in
 * someone's chat browser is rude, and a phone would refuse anyway. The poster
 * fills the frame until they press play, and the stored file plays inline
 * despite being written with a download disposition, because a disposition is
 * honoured for a navigation and ignored for a subresource.
 */
function player(video: SharedVideo, poster: string, title: string): string {
  const src = escapeHtml(video.url)
  const ratio = /^\d+:\d+$/.test(video.aspect) ? escapeHtml(video.aspect.replace(':', ' / ')) : '16 / 9'
  return `<video src="${src}" poster="${poster}" controls playsinline preload="metadata" style="aspect-ratio: ${ratio}" aria-label="${title}"></video>`
}

/** What a token that matches nothing gets: a plain page, not a stack trace. */
export function shareMissingHtml(siteUrl: string): string {
  const site = escapeHtml(siteUrl)
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>This link is no longer available</title>
<meta name="robots" content="noindex, nofollow">
<style>
  :root { color-scheme: dark; }
  body {
    margin: 0; min-height: 100vh; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 0.75rem; padding: 1.5rem;
    background: #0b0e13; color: #e2e8f0; text-align: center;
    font: 400 16px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  p { margin: 0; color: #94a3b8; font-size: 0.9rem; }
  a { color: #fbbf24; text-decoration: none; }
</style>
</head>
<body>
<h1>This link is no longer available</h1>
<p>Whoever shared it can send you a new one.</p>
<p><a href="${site}">Wedding Venue Studio</a></p>
</body>
</html>
`
}
