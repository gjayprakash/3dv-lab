import { randomBytes } from 'node:crypto'
import { Injectable, NotFoundException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { presetById } from '@venue/shared'
import { PrismaService } from '../prisma/prisma.service'
import type { SharePageContent } from './share-page'

/** A live link: its id so it can be stopped, its token, and the URL to send. */
export interface SharedLink {
  readonly id: string
  readonly token: string
  readonly url: string
}

/**
 * Handing one look out as a link anybody can open.
 *
 * One way. There is no screen for managing what has been shared and nothing
 * turns a link off: sharing a look is treated as sending a photograph, which
 * you also cannot take back. Reads still skip rows with `revokedAt` set,
 * because links turned off while that was possible have to stay off.
 *
 * The link is ours rather than the bucket's, which is what lets the page
 * carry a card rather than showing a bare image on a storage domain.
 *
 * Sharing the same look twice returns the same link, so tapping Share,
 * thinking better of it, and tapping again leaves one link rather than two.
 */
@Injectable()
export class ShareService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Where a share lives, from the browser's point of view.
   *
   * The web origin, not the API's: the page is reached through a rewrite so
   * the link a person sends carries the product's own domain. A link on the
   * API host would work and would look like a machine sent it.
   */
  get siteOrigin(): string {
    return (this.config.get<string>('WEB_ORIGIN') ?? 'http://localhost:5178').replace(/\/+$/, '')
  }

  shareUrl(token: string): string {
    return `${this.siteOrigin}/s/${token}`
  }

  /**
   * The share for this look, made if it is not there yet.
   *
   * Ownership is checked through the output's run, so a token can only ever
   * be minted for a look the caller's own account produced.
   */
  async shareLook(ownerId: string, canvasId: string, outputId: string): Promise<SharedLink> {
    const output = await this.prisma.visualisationOutput.findFirst({
      where: { id: outputId, visualisation: { canvasId, ownerId } },
      select: { id: true },
    })
    if (!output) throw new NotFoundException('That look could not be found.')

    const live = await this.prisma.visualiseShare.findFirst({
      where: { ownerId, outputId, revokedAt: null },
      select: { id: true, token: true },
    })
    if (live) return { id: live.id, token: live.token, url: this.shareUrl(live.token) }

    return this.mint({ ownerId, canvasId, outputId })
  }

  /**
   * The share for this walkthrough, made if it is not there yet.
   *
   * A film needs no canvas argument: it already knows which venue it is of,
   * and the page reads the venue's name from there. A film still rendering
   * has no file to show, so it cannot be shared until it does.
   */
  async shareVideo(ownerId: string, videoId: string): Promise<SharedLink> {
    const video = await this.prisma.visualiseVideo.findFirst({
      where: { id: videoId, ownerId, archivedAt: null },
      select: { id: true, canvasId: true, url: true },
    })
    if (!video) throw new NotFoundException('That walkthrough could not be found.')
    if (!video.url) throw new NotFoundException('That walkthrough is not finished yet.')

    const live = await this.prisma.visualiseShare.findFirst({
      where: { ownerId, videoId, revokedAt: null },
      select: { id: true, token: true },
    })
    if (live) return { id: live.id, token: live.token, url: this.shareUrl(live.token) }

    return this.mint({ ownerId, canvasId: video.canvasId, videoId })
  }

  /** The run that made a look, for the theme its name carries. */
  private async runBehind(outputId: string): Promise<{ presetId: string | null; moodBoard: { name: string } | null } | null> {
    const output = await this.prisma.visualisationOutput.findUnique({
      where: { id: outputId },
      select: { visualisation: { select: { presetId: true, moodBoard: { select: { name: true } } } } },
    })
    return output?.visualisation ?? null
  }

  /**
   * A new token on a new row.
   *
   * 16 bytes is past guessing, and base64url survives a URL, a QR code and
   * being read down a phone without a character needing explanation.
   */
  private async mint(target: { ownerId: string; canvasId: string; outputId?: string; videoId?: string }): Promise<SharedLink> {
    const token = randomBytes(16).toString('base64url')
    const row = await this.prisma.visualiseShare.create({ data: { token, ...target }, select: { id: true } })
    return { id: row.id, token, url: this.shareUrl(token) }
  }

  /**
   * What the public page shows, or null when the token matches nothing live.
   *
   * A revoked share is treated exactly as a missing one here; the difference
   * matters to the owner, not to whoever followed a dead link.
   */
  async pageFor(token: string): Promise<SharePageContent | null> {
    const share = await this.prisma.visualiseShare.findFirst({
      where: { token, revokedAt: null },
      select: {
        output: {
          select: {
            url: true,
            // The theme the card names: a house preset by id, or one of the
            // owner's own mood boards by name.
            visualisation: { select: { presetId: true, moodBoard: { select: { name: true } } } },
          },
        },
        video: {
          select: {
            url: true,
            posterUrl: true,
            durationSeconds: true,
            aspect: true,
            archivedAt: true,
            // A plain id, not a relation: the history outlives the run, so
            // the theme is looked up separately and only when there is one.
            outputId: true,
          },
        },
        canvas: {
          select: {
            name: true,
            folder: { select: { name: true, archivedAt: true } },
          },
        },
      },
    })
    if (!share) return null

    // A walkthrough the owner has since deleted is gone, whatever the link
    // says; the file may still be in the bucket, which is not a reason to
    // keep serving a page for it.
    if (share.video?.archivedAt) return null

    // The card's picture: the render for a look, the first frame for a film.
    // A film with no poster falls back to nothing shareable, which cannot
    // happen for a finished one but is not worth crashing over.
    const imageUrl = share.output?.url ?? share.video?.posterUrl ?? null
    const videoUrl = share.video?.url ?? null
    if (!imageUrl || (share.video && !videoUrl)) return null

    // An archived wedding stops being a wedding the look belongs to, the same
    // way it does everywhere else in Visualise.
    const folder = share.canvas.folder
    // A film names the theme of the look it was filmed from, which takes a
    // second read because a video keeps its look as an id rather than a join.
    const run = share.output?.visualisation ?? (share.video?.outputId ? await this.runBehind(share.video.outputId) : null)
    return {
      venue: share.canvas.name,
      wedding: folder && !folder.archivedAt ? folder.name : null,
      // Null for a look built from a reference photo, which has no theme to name.
      theme: run ? run.moodBoard?.name ?? (run.presetId ? presetById(run.presetId)?.name ?? null : null) : null,
      imageUrl,
      video: share.video && videoUrl
        ? { url: videoUrl, seconds: share.video.durationSeconds, aspect: share.video.aspect }
        : null,
      pageUrl: this.shareUrl(token),
      siteUrl: this.siteOrigin,
    }
  }
}
