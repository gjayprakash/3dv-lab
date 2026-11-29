import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { escapeHtml, runsFor, shareDescription, sharePageHtml, shareTitle } from '../share-page'

const base = {
  venue: 'Palm Lawn',
  wedding: 'Meera and Dev',
  theme: 'Marigold Morning',
  imageUrl: 'https://bucket.example.com/visualise/owner/look.jpg',
  video: null,
  pageUrl: 'https://studio.example.com/s/abc123',
  siteUrl: 'https://studio.example.com',
}

const film = {
  ...base,
  video: { url: 'https://bucket.example.com/visualise/owner/walk.mp4', seconds: 24, aspect: '16:9' },
}

describe('what the card says', () => {
  it('names the venue and the wedding', () => {
    assert.equal(shareTitle(base), 'Palm Lawn for Meera and Dev')
  })

  it('drops the wedding when the venue is unfiled rather than leaving a gap', () => {
    assert.equal(shareTitle({ ...base, wedding: null }), 'Palm Lawn')
  })

  it('names the theme, and says something without one', () => {
    assert.equal(shareDescription(base), 'Dressed as Marigold Morning. Seen before it happens.')
    assert.equal(shareDescription({ theme: null, video: null }), 'Seen before it happens.')
  })
})

describe('the page', () => {
  it('carries the tags a chat app reads to draw a card', () => {
    const html = sharePageHtml(base)
    assert.match(html, /<meta property="og:title" content="Palm Lawn for Meera and Dev">/)
    assert.match(html, /<meta property="og:image" content="https:\/\/bucket\.example\.com\/visualise\/owner\/look\.jpg">/)
    assert.match(html, /<meta property="og:url" content="https:\/\/studio\.example\.com\/s\/abc123">/)
    assert.match(html, /<meta name="twitter:card" content="summary_large_image">/)
  })

  /**
   * An unfurler has to be able to fetch the page or there is no card, so the
   * page asks not to be kept rather than the door refusing to open.
   */
  it('asks search engines not to index it', () => {
    assert.match(sharePageHtml(base), /<meta name="robots" content="noindex, nofollow">/)
  })

  it('shows the render and credits the product', () => {
    const html = sharePageHtml(base)
    assert.match(html, /<img src="https:\/\/bucket\.example\.com\/visualise\/owner\/look\.jpg"/)
    assert.match(html, /Made with Wedding Venue Studio/)
  })
})

describe('names people typed', () => {
  it('escapes the five characters that would end an attribute or open a tag', () => {
    assert.equal(escapeHtml(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;')
  })

  /**
   * A wedding can be called anything. This one is called `"><script>`, and it
   * has to stay a name: the quote must not close `content=` and the bracket
   * must not open a tag, in the card or in the body.
   */
  it('cannot break out of the card or the page', () => {
    const html = sharePageHtml({ ...base, wedding: '"><script>alert(1)</script>' })
    assert.ok(!html.includes('<script>'), 'a name opened a script tag')
    assert.match(html, /&quot;&gt;&lt;script&gt;/)
  })

  it('leaves an ampersand in a name readable rather than raw', () => {
    const html = sharePageHtml({ ...base, wedding: 'Ann & Dev' })
    assert.match(html, /Ann &amp; Dev/)
    assert.ok(!/Ann & Dev/.test(html), 'a bare ampersand survived into the markup')
  })
})

describe('how long a walkthrough runs', () => {
  it('says it in words, for someone deciding whether to tap', () => {
    assert.equal(runsFor(1), '1 second')
    assert.equal(runsFor(24), '24 seconds')
    assert.equal(runsFor(60), '1 minute')
    assert.equal(runsFor(65), '1 minute 5 seconds')
    assert.equal(runsFor(125), '2 minutes 5 seconds')
  })

  /** A film is never zero seconds long, and "0 seconds" would read as broken. */
  it('never says zero', () => {
    assert.equal(runsFor(0), '1 second')
    assert.equal(runsFor(0.2), '1 second')
  })
})

describe('a shared walkthrough', () => {
  it('plays in place, with the first frame held until it is asked to', () => {
    const html = sharePageHtml(film)
    assert.match(html, /<video src="https:\/\/bucket\.example\.com\/visualise\/owner\/walk\.mp4"/)
    assert.match(html, /poster="https:\/\/bucket\.example\.com\/visualise\/owner\/look\.jpg"/)
    assert.match(html, /controls/)
    assert.ok(!html.includes('autoplay'), 'a film in someone else\'s chat browser started on its own')
  })

  it('says how long it runs, in the card and on the page', () => {
    assert.match(sharePageHtml(film), /A walkthrough, 24 seconds\./)
  })

  /** The card is an image either way: a chat app draws the poster, not the film. */
  it('still draws its card from the first frame', () => {
    const html = sharePageHtml(film)
    assert.match(html, /<meta property="og:image" content="https:\/\/bucket\.example\.com\/visualise\/owner\/look\.jpg">/)
    assert.match(html, /<meta property="og:video" content="https:\/\/bucket\.example\.com\/visualise\/owner\/walk\.mp4">/)
  })

  it('holds the player shape before a byte arrives, and refuses a junk aspect', () => {
    assert.match(sharePageHtml(film), /aspect-ratio: 16 \/ 9/)
    assert.match(sharePageHtml({ ...film, video: { ...film.video, aspect: 'nonsense' } }), /aspect-ratio: 16 \/ 9/)
    assert.match(sharePageHtml({ ...film, video: { ...film.video, aspect: '9:16' } }), /aspect-ratio: 9 \/ 16/)
  })
})
