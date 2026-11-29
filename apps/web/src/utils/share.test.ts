import { describe, expect, it } from 'vitest'
import { shareText, whatsappHref } from './share'

describe('the sentence that travels with a look', () => {
  it('names the venue, the wedding and the theme', () => {
    expect(shareText({ kind: 'look', venue: 'Palm Lawn', wedding: 'Soumaly and Arjun', theme: 'Marigold Morning' }))
      .toBe('Palm Lawn for Soumaly and Arjun, dressed as Marigold Morning.')
  })

  it('leaves out the wedding when the venue is unfiled, rather than leaving a gap', () => {
    expect(shareText({ kind: 'look', venue: 'Haldi', wedding: null, theme: 'Rangoli Lawn' })).toBe('Haldi, dressed as Rangoli Lawn.')
  })

  it('leaves out the theme when the look came from a reference photo', () => {
    expect(shareText({ kind: 'look', venue: 'Haldi', wedding: 'Meera and Dev', theme: null })).toBe('Haldi for Meera and Dev.')
  })

  it('still says something with nothing but a venue name', () => {
    expect(shareText({ kind: 'look', venue: 'Reception', wedding: null, theme: null })).toBe('Reception.')
  })
})

describe('a walkthrough says so', () => {
  it('says what it is, so a recipient knows a video is coming', () => {
    expect(shareText({ kind: 'walkthrough', venue: 'Palm Lawn', wedding: 'Meera and Dev', theme: 'Rangoli Lawn' }))
      .toBe('A walkthrough of Palm Lawn for Meera and Dev, dressed as Rangoli Lawn.')
    expect(shareText({ kind: 'walkthrough', venue: 'Reception', wedding: null, theme: null })).toBe('A walkthrough of Reception.')
  })
})

describe('the WhatsApp link', () => {
  const url = 'https://studio.example.com/s/abc123'

  it('carries the link, with no number so the sender picks who gets it', () => {
    const href = whatsappHref(url)
    expect(href.startsWith('https://wa.me/?text=')).toBe(true)
    expect(decodeURIComponent(href.slice('https://wa.me/?text='.length))).toBe(url)
  })

  /**
   * The link travels alone. A sentence beside it is what broke sharing: some
   * share targets join a separate text and url as `url text`, welding the
   * words onto the address. The link already unfurls into a card with the
   * venue and the wedding on it, so there was nothing to add anyway.
   */
  it('carries nothing but the link, so nothing can be welded onto it', () => {
    const sent = decodeURIComponent(whatsappHref(url).slice('https://wa.me/?text='.length))
    expect(sent).toBe(url)
    expect(sent).not.toContain(' ')
    expect(sent.split('\n')).toHaveLength(1)
  })

  /** A token can contain `-` and `_`; neither may survive as anything else. */
  it('escapes the query string, whatever the token holds', () => {
    const tricky = 'https://studio.example.com/s/a-b_c&d#e'
    expect(whatsappHref(tricky)).not.toContain('&d')
    expect(whatsappHref(tricky)).not.toContain('#e')
    expect(decodeURIComponent(whatsappHref(tricky).slice('https://wa.me/?text='.length))).toBe(tricky)
  })
})
