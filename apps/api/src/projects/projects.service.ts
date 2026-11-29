import { Injectable, NotFoundException } from '@nestjs/common'
import type { Prisma, Project } from '@prisma/client'
import {
  emptySceneDocument,
  type ProjectDetail,
  type ProjectSummary,
  type SceneDocument,
} from '@venue/shared'
import { PrismaService } from '../prisma/prisma.service'
import type { CreateProjectDto, SceneDocumentDto, UpdateProjectDto } from './projects.dto'

/** Fields the list endpoint needs; deliberately excludes the scene payload. */
const SUMMARY_SELECT = {
  id: true,
  name: true,
  description: true,
  wallCount: true,
  decorCount: true,
  aiCostUsd: true,
  aiRequests: true,
  createdAt: true,
  updatedAt: true,
} as const

type SummaryRow = Pick<Project, keyof typeof SUMMARY_SELECT>

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  private static toSummary(row: SummaryRow): ProjectSummary {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      wallCount: row.wallCount,
      decorCount: row.decorCount,
      // A Decimal, and it stays one on the wire: the card shows a bill.
      aiCostUsd: row.aiCostUsd.toString(),
      aiRequests: row.aiRequests,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  }

  async list(ownerId: string): Promise<ProjectSummary[]> {
    const rows = await this.prisma.project.findMany({
      where: { ownerId },
      select: SUMMARY_SELECT,
      orderBy: { updatedAt: 'desc' },
    })
    return rows.map(ProjectsService.toSummary)
  }

  async create(ownerId: string, dto: CreateProjectDto): Promise<ProjectDetail> {
    const scene = emptySceneDocument('classic-gold')
    const row = await this.prisma.project.create({
      data: {
        ownerId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        scene: scene as unknown as Prisma.InputJsonValue,
        wallCount: 0,
        decorCount: 0,
      },
    })
    return { ...ProjectsService.toSummary(row), scene }
  }

  /**
   * Always scoped by `ownerId`.
   *
   * Filtering on the owner in the query rather than fetching and then comparing
   * means another user's id simply finds nothing — a missing row and a
   * forbidden row are indistinguishable from outside, so project ids cannot be
   * probed for existence.
   */
  async findOne(ownerId: string, id: string): Promise<ProjectDetail> {
    const row = await this.prisma.project.findFirst({ where: { id, ownerId } })
    if (!row) throw new NotFoundException('Project not found.')
    return {
      ...ProjectsService.toSummary(row),
      scene: row.scene as unknown as SceneDocument,
    }
  }

  async update(ownerId: string, id: string, dto: UpdateProjectDto): Promise<ProjectDetail> {
    // Confirms ownership before writing; `updateMany` would silently no-op.
    await this.findOne(ownerId, id)

    const data: Prisma.ProjectUpdateInput = {}
    if (dto.name !== undefined) data.name = dto.name.trim()
    if (dto.description !== undefined) data.description = dto.description.trim() || null

    if (dto.scene) {
      const scene = dto.scene as unknown as SceneDocument
      data.scene = scene as unknown as Prisma.InputJsonValue
      // Denormalised alongside the write, so the list never loads a scene.
      data.wallCount = scene.plan.wallPaths.length
      data.decorCount = scene.decor.length
    }

    const row = await this.prisma.project.update({ where: { id }, data })
    return {
      ...ProjectsService.toSummary(row),
      scene: row.scene as unknown as SceneDocument,
    }
  }

  async remove(ownerId: string, id: string): Promise<{ id: string }> {
    await this.findOne(ownerId, id)
    await this.prisma.project.delete({ where: { id } })
    return { id }
  }

  /** Narrowing helper kept with the service that owns the scene shape. */
  static isSceneDocument(value: SceneDocumentDto | undefined): value is SceneDocumentDto {
    return value !== undefined
  }
}
