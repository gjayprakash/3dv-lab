import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import OpenAI from 'openai'
import type { DetectedPage } from '@venue/shared'
import { SCAN_DEFAULT_MIN_CONFIDENCE, SCAN_PAGE_SCHEMA } from '@venue/shared'
import { MeshService } from '../../mesh/mesh.service'
import { sanitisePage } from './scan-detection'
import { jsonFromReply } from '../../mesh/reply-json'

/** Vision, and cheap: a page of pictures is not a reasoning problem. */
const DEFAULT_SCAN_MODEL = 'openai/gpt-4o-mini'
/** One piece, named and measured. Nothing here is long. */
const DETECT_MAX_TOKENS = 600

const SYSTEM_PROMPT = `You are reading one page of a wedding mood board.

A board is built a page at a time and each page presents ONE thing — a decorative arch, a stage, a walkway, a chandelier, a table setting. The heading above the artwork usually names it. Your job is to say what that one thing is.

Use the page's own heading as the label when it has one, tidied up. Do not invent a name when the page names itself.

Set hasObject false, and leave the rest at sensible defaults, when the page is not a piece at all: a cover, a title page, a colour palette, a page of notes, a floor plan, a photograph of people.

kind is:
- "item" when the page shows the piece on its own — a product shot or a spec sheet, front and side views, plain background. This is a thing that could be built on its own.
- "scene" when the page shows it installed: a whole stage, a decorated walkway, a set table. Real, but an arrangement rather than one object.

A page often shows the same piece more than once — a hand sketch beside a render, or front/side/back views, labelled SKETCH, LOOK & FEEL, OPT 01 and so on. That is still ONE piece, and still hasObject true. Do not let a second panel talk you out of it.

A page titled "<something> Detail" or "<something> Details", showing swatches, materials and close-ups for a piece named on an earlier page, has no piece of its own: hasObject false.

Do NOT list the smaller things inside the picture. A stage render containing six chandeliers, drapes and florals is ONE page about a stage. The chandeliers are not your answer.

Pick the closest category from the list you are given. A stage, walling, a canopy, an arch, a mandap, a gate or a backdrop is "structures". Plants, trees, hedges and foliage are "greenery". A bar, a dessert display, a food or drink counter or a cart is "stations". Signage, statues, swings, palanquins and other ornaments that are not florals are "props". Leave "other" for a piece that genuinely fits none of them, and never refuse a page because no category fits well.

- estimatedSize is [width, depth, height] in METRES for the whole piece, your best real-world estimate. A dining chair is about [0.45, 0.5, 0.9]; a decorative arch panel about [1.5, 0.3, 2.4]. Say what it would measure in life, not on the page.
- confidence is how sure you are of what this page shows.
- colors are up to three dominant hex colours of the piece itself, not the page background.
- note is anything the page states about it — material, finish, dimensions. Copy it briefly. Empty when the page says nothing.`


const TILE_PROMPT = `You are looking at ONE picture cut out of a wedding mood board. It is a single tile from a grid, and there may be a caption under it.

Say what object the picture shows. If there is a caption, use it as the name.

Set hasObject false when the tile is not an object at all: a colour swatch, a plain fabric or material texture, a logo, a page heading, a photograph of people, or a wide scene of a whole room rather than one thing.

kind is "item" when the tile is one object photographed on its own, and "scene" when it is an arrangement or a corner of a room.

- estimatedSize is [width, depth, height] in METRES for the real thing. A dining chair is about [0.45, 0.5, 0.9].
- confidence is how sure you are of what it shows.
- colors are up to three dominant hex colours of the object.
- note is anything the caption states beyond the name. Empty otherwise.`

/**
 * What one page is about.
 *
 * One call per page rather than one for the whole board: a vision model given
 * eight pages at once returns eight pages' worth of vagueness, and a page that
 * fails should cost one page rather than the document.
 *
 * Nothing is asked about where anything sits on the page. Localising is what
 * a vision model is worst at, and a box it guessed becomes a picture of the
 * wrong thing — so the page itself is the unit, and the picture is taken from
 * the file rather than cut out of a guess.
 */
@Injectable()
export class ScanDetector {
  private readonly logger = new Logger(ScanDetector.name)
  private readonly minConfidence: number

  constructor(
    private readonly mesh: MeshService,
    config: ConfigService,
  ) {
    const configured = Number(config.get<string>('SCAN_MIN_CONFIDENCE'))
    this.minConfidence = Number.isFinite(configured) && configured > 0 && configured <= 1 ? configured : SCAN_DEFAULT_MIN_CONFIDENCE
  }

  get model(): string {
    return this.mesh.model('MESH_SCAN_MODEL', DEFAULT_SCAN_MODEL)
  }

  /**
   * One page's piece, and the usage row the call was written to.
   *
   * Never throws for a bad answer: a page the model refused, cut short or
   * answered with nonsense yields null and lets the scan carry on. Only the
   * caller's own bookkeeping can fail a scan.
   */
  async detect(userId: string, page: number, png: Buffer): Promise<{ piece: DetectedPage | null; eventId: string | null }> {
    return this.ask(userId, `page ${page}`, SYSTEM_PROMPT, `Page ${page}. What does this page present?`, png, 'high')
  }

  /**
   * One question about one picture, and the usage row it was written to.
   *
   * Never throws for a bad answer: a call the model refused, cut short or
   * answered with nonsense yields null and lets the scan carry on. Only the
   * caller's own bookkeeping can fail a scan.
   */
  private async ask(
    userId: string,
    what: string,
    system: string,
    question: string,
    png: Buffer,
    detail: 'high' | 'low',
  ): Promise<{ piece: DetectedPage | null; eventId: string | null }> {
    const model = this.model
    let completion
    try {
      completion = await this.mesh.complete(
        { userId, feature: 'scan', purpose: 'detect' },
        {
          model,
          temperature: 0,
          max_tokens: DETECT_MAX_TOKENS,
          response_format: { type: 'json_schema', json_schema: { name: 'mood_board_page', schema: SCAN_PAGE_SCHEMA } },
          messages: [
            { role: 'system', content: system },
            {
              role: 'user',
              content: [
                { type: 'text', text: question },
                // The picture's own bytes rather than a link: it is not stored
                // anywhere, and a gateway fetches whatever URL it is given.
                { type: 'image_url', image_url: { url: `data:image/png;base64,${png.toString('base64')}`, detail } },
              ],
            },
          ],
        },
      )
    } catch (cause) {
      const detailed = cause instanceof OpenAI.APIError ? `${cause.status ?? 'network'} ${cause.message}` : String(cause)
      this.logger.warn(`${what}: ${model} refused the request (${detailed})`)
      return { piece: null, eventId: null }
    }

    const cutOff = MeshService.truncationOf(completion.response)
    if (cutOff) {
      this.logger.warn(`${what}: ${cutOff}`)
      await this.mesh.markInvalidOutput(completion.eventId, cutOff)
      return { piece: null, eventId: completion.eventId }
    }

    const content = completion.response.choices[0]?.message.content
    if (typeof content !== 'string' || content.trim() === '') {
      await this.mesh.markInvalidOutput(completion.eventId, 'The answer was empty.')
      return { piece: null, eventId: completion.eventId }
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(jsonFromReply(content))
    } catch {
      await this.mesh.markInvalidOutput(completion.eventId, 'The answer was not JSON.')
      return { piece: null, eventId: completion.eventId }
    }

    const piece = sanitisePage(parsed, { minConfidence: this.minConfidence })
    if (!piece) this.logger.log(`${what}: no piece — ${describe(parsed)}`)
    return { piece, eventId: completion.eventId }
  }

  /**
   * What one tile cut off a collage page shows.
   *
   * Sent at low detail: a tile is already the object, closely cropped, and a
   * name is not a reading task. That is what makes a page of twenty tiles
   * affordable.
   */
  async describeTile(userId: string, page: number, index: number, png: Buffer): Promise<{ piece: DetectedPage | null; eventId: string | null }> {
    return this.ask(userId, `page ${page} tile ${index}`, TILE_PROMPT, 'Name the object in this picture.', png, 'low')
  }
}

/**
 * Why a page yielded nothing, in the model's own words.
 *
 * A board of forty pages will legitimately skip its cover, its palette and its
 * notes, so this is not a warning. It is the only way to tell that ordinary
 * skipping apart from a whole board being thrown away by one field — a
 * confidence floor, say, or a category the enum does not have.
 */
function describe(parsed: unknown): string {
  if (typeof parsed !== 'object' || parsed === null) return 'the answer was not an object'
  const raw = parsed as Record<string, unknown>
  const shown = ['hasObject', 'label', 'category', 'mount', 'confidence']
    .map((key) => `${key}=${JSON.stringify(raw[key])}`)
    .join(' ')
  return shown
}

