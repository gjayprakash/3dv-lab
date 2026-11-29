import { Injectable, NotFoundException } from '@nestjs/common'
import type { DecorPreset as DecorPresetRow, Prisma } from '@prisma/client'
import type { DecorPreset, DecorateLayout, DecorationPlan } from '@venue/shared'
import { DecorateService } from '../decorate/decorate.service'
import { PrismaService } from '../prisma/prisma.service'
import type { GeneratePresetDto } from './presets.dto'

/**
 * The stylist's saved dressings.
 *
 * Generating one is a model call; applying one later is not. The plan stored
 * is zones and colours — never coordinates — so the client expands it against
 * whatever walls a project has loaded, and one preset dresses any room.
 */
@Injectable()
export class PresetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly decorate: DecorateService,
  ) {}

  private static toPreset(row: DecorPresetRow): DecorPreset {
    return {
      id: row.id,
      moodBoardId: row.moodBoardId,
      name: row.name,
      tagline: row.tagline,
      layout: row.layout as DecorateLayout,
      plan: row.plan as unknown as DecorationPlan,
      createdAt: row.createdAt.toISOString(),
    }
  }

  async list(ownerId: string, moodBoardId?: string): Promise<DecorPreset[]> {
    const rows = await this.prisma.decorPreset.findMany({
      where: { ownerId, ...(moodBoardId ? { moodBoardId } : {}) },
      orderBy: { createdAt: 'desc' },
    })
    return rows.map(PresetsService.toPreset)
  }

  /**
   * One model call, one row.
   *
   * The board must be the caller's own: presets are listed under their board,
   * and a board id from someone else's library would otherwise let a user file
   * dressings under a board they cannot see. A preset is designed from
   * scratch, so any `base` the request carries is ignored.
   */
  async generate(ownerId: string, sessionId: string | null, dto: GeneratePresetDto): Promise<DecorPreset> {
    const board = await this.prisma.moodBoard.findFirst({
      where: { id: dto.moodBoardId, ownerId },
      select: { id: true },
    })
    if (!board) throw new NotFoundException('Mood board not found.')

    const { plan } = await this.decorate.plan({ userId: ownerId, sessionId, purpose: 'preset' }, { ...dto, base: undefined })
    const row = await this.prisma.decorPreset.create({
      data: {
        ownerId,
        moodBoardId: board.id,
        name: dto.name?.trim() || plan.styleName,
        tagline: plan.rationale,
        layout: dto.layout,
        plan: plan as unknown as Prisma.InputJsonValue,
      },
    })
    return PresetsService.toPreset(row)
  }

  async remove(ownerId: string, id: string): Promise<{ id: string }> {
    const { count } = await this.prisma.decorPreset.deleteMany({ where: { id, ownerId } })
    if (count === 0) throw new NotFoundException('Preset not found.')
    return { id }
  }
}
