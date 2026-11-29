import { Controller, Get, Header, HttpCode, Param, Res } from '@nestjs/common'
import type { Response } from 'express'
import { sharePageHtml, shareMissingHtml } from './share-page'
import { ShareService } from './share.service'

/**
 * The one route in this product that answers without a session.
 *
 * That is the point of it: a link sent to a couple on WhatsApp has to open
 * for someone who has never heard of us, and the crawler that draws the card
 * in the chat has no cookie either. It is deliberately its own controller,
 * with no guard on it, so the exception is a file you can read rather than a
 * decorator hiding among fifteen guarded routes.
 *
 * What it can reach is narrow by construction: one look, named by a random
 * token, and only the fields the page prints. There is no list, no id to
 * increment, and nothing here takes a parameter that selects a different
 * kind of row.
 *
 * It is reached at `/s/:token` in a browser. The global prefix puts it at
 * `/api/s/:token`, and the web app rewrites the short path onto it so the
 * link a person sends carries the product's own domain.
 */
@Controller('s')
export class ShareController {
  constructor(private readonly shares: ShareService) {}

  @Get(':token')
  @Header('Content-Type', 'text/html; charset=utf-8')
  // Revalidated rather than held: a revoked link has to stop working on the
  // next load, and a cached copy would keep showing the render for as long
  // as it lived. The page is a few kilobytes, so re-asking is cheap; the
  // render it points at is the part with a year-long cache on it.
  @Header('Cache-Control', 'public, max-age=0, must-revalidate')
  async page(@Param('token') token: string, @Res({ passthrough: true }) res: Response): Promise<string> {
    const content = await this.shares.pageFor(token)
    if (!content) {
      res.status(404)
      return shareMissingHtml(this.shares.siteOrigin)
    }
    return sharePageHtml(content)
  }

  /** Answered for the crawlers that ask before fetching; the page says `noindex` itself. */
  @Get()
  @HttpCode(404)
  @Header('Content-Type', 'text/html; charset=utf-8')
  index(): string {
    return shareMissingHtml(this.shares.siteOrigin)
  }
}
