import { Injectable, Logger, NotFoundException } from '@nestjs/common'
import type { VenueAnalysis, VenueAnalysisRequest } from '@venue/shared'
import { VENUE_ANALYSIS_SCHEMA } from '@venue/shared'
import { MeshService } from '../../mesh/mesh.service'
import { PrismaService } from '../../prisma/prisma.service'
import { sanitiseVenueAnalysis } from './tour-semantics.sanitiser'
import { jsonFromReply } from '../../mesh/reply-json'

/**
 * What the plan cannot say about itself: which opening is the front door, what
 * the rooms are called, and the order a visitor would see them in.
 *
 * Every camera position in a tour is arithmetic on the geometry. This is the
 * only part a model is asked for, and even this is optional — the browser
 * carries a geometric answer of its own and merges whatever comes back over the
 * top of it. So the rules here are: answer from the cache when the plan has not
 * changed, give up quickly when the model is slow, and never turn a bad answer
 * into a failed download.
 */

/** Cheap and good at naming things from a list; this is not a reasoning problem. */
const DEFAULT_TOUR_MODEL = 'openai/gpt-4o-mini'
/** A tour is waiting on this. Past here the geometric answer is the better one. */
const TIMEOUT_MS = 10_000
const MAX_TOKENS = 900

const SYSTEM_PROMPT = `You are reading a wedding venue floor plan: naming its rooms, saying what each is for, and ordering a walk through it. A walkthrough film is narrated from your answer and the venue is dressed from it, so a room typed wrongly is a room furnished wrongly.

You are given rooms with their area in square metres and the furniture standing in each, the openings between them, and — when the caller sends them — the plan's wall ids. Every id is one you must use exactly; never invent one.

- entranceOpeningId: the opening a guest arrives through. Prefer one marked exterior, and the one that reads as a main entrance rather than a fire exit or a service door.
- rooms: a short human name for each ("Ballroom", "Entrance Lobby", "Bar"), the closest type from the list, and importance from 0 to 1 — how much of the film it deserves. A room with a stage and forty covers matters; a corridor does not.
- headWallId: the wall a room faces — where a stage, a head table or a backdrop belongs, and what the seating turns towards. Use a wall id from the list, or "" when no wall is clearly the head or none were given. A hall faces its longest uninterrupted wall away from the door; a dining room usually faces nothing in particular.
- visitOrder: the order a guest would naturally see them, starting at the room the entrance leads into.

Judge from the furniture. A room full of dining tables is dining; one with a stage and rows of chairs is ceremony; an empty narrow room is circulation. An empty room is typed by what it could hold: the biggest is the reception or the ceremony, a small one off it is a lounge or a bar, a long thin one is circulation, and a room behind the service side of a kitchen or bar is service — which is left undressed, so do not use it for a room guests see.`

@Injectable()
export class TourSemanticsService {
  private readonly logger = new Logger(TourSemanticsService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly mesh: MeshService,
  ) {}

  /**
   * The answer for this plan, from the cache when the geometry has not moved.
   *
   * Null rather than an exception whenever the model cannot help: the browser
   * already has a usable tour and is only asking whether this one can be
   * better.
   */
  async describe(userId: string, projectId: string, asked: VenueAnalysisRequest): Promise<VenueAnalysis | null> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ownerId: userId },
      select: { id: true, venueAnalysis: true, venueAnalysisHash: true },
    })
    if (!project) throw new NotFoundException('Project not found.')

    if (project.venueAnalysisHash === asked.planHash && project.venueAnalysis) {
      const cached = sanitiseVenueAnalysis(project.venueAnalysis, asked)
      if (cached) return cached
    }
    if (asked.rooms.length === 0) return null

    const answer = await this.ask(userId, projectId, asked)
    if (!answer) return null

    await this.prisma.project
      .update({
        where: { id: projectId },
        // Spread through JSON: the answer is readonly all the way down, and
        // Prisma's JSON input type will not take a readonly array.
        data: { venueAnalysis: JSON.parse(JSON.stringify(answer)) as object, venueAnalysisHash: asked.planHash },
      })
      // A cache that could not be written is a slower next time, not a failure.
      .catch((cause: unknown) => {
        this.logger.warn(`could not cache tour semantics for ${projectId}: ${message(cause)}`)
      })

    return answer
  }

  private async ask(userId: string, projectId: string, asked: VenueAnalysisRequest): Promise<VenueAnalysis | null> {
    const model = this.mesh.model('MESH_TOUR_MODEL', DEFAULT_TOUR_MODEL)
    const plan = {
      rooms: asked.rooms.map((room) => ({
        id: room.id,
        areaSqm: Math.round(room.area),
        furniture: room.furniture.slice(0, 12),
      })),
      openings: asked.openings.map((opening) => ({
        id: opening.id,
        joins: opening.rooms,
        exterior: opening.exterior,
        widthMetres: Number(opening.width.toFixed(2)),
      })),
      // Only when the caller has them: the tour never names a wall.
      ...(asked.walls && asked.walls.length > 0 ? { walls: asked.walls.slice(0, 400) } : {}),
    }

    // Raced rather than awaited: a model thinking for half a minute is a
    // download that has not started, and the fallback is already good.
    const deadline = new Promise<null>((resolve) => setTimeout(() => resolve(null), TIMEOUT_MS))
    const call = this.mesh
      .complete(
        { userId, projectId, feature: 'tour', purpose: 'semantics' },
        {
          model,
          temperature: 0,
          max_tokens: MAX_TOKENS,
          response_format: { type: 'json_schema', json_schema: { name: 'tour_semantics', schema: VENUE_ANALYSIS_SCHEMA } },
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: JSON.stringify(plan) },
          ],
        },
      )
      .catch((cause: unknown) => {
        this.logger.warn(`tour semantics for ${projectId}: ${model} refused (${message(cause)})`)
        return null
      })

    const completion = await Promise.race([call, deadline])
    if (!completion) {
      this.logger.warn(`tour semantics for ${projectId}: no answer within ${TIMEOUT_MS}ms; using the plan's own`)
      return null
    }

    const content = completion.response.choices[0]?.message.content
    if (typeof content !== 'string' || content.trim() === '') {
      await this.mesh.markInvalidOutput(completion.eventId, 'The answer was empty.')
      return null
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(jsonFromReply(content))
    } catch {
      await this.mesh.markInvalidOutput(completion.eventId, 'The answer was not JSON.')
      return null
    }

    const clean = sanitiseVenueAnalysis(parsed, asked)
    if (!clean) await this.mesh.markInvalidOutput(completion.eventId, 'The answer named nothing the plan has.')
    return clean
  }
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

