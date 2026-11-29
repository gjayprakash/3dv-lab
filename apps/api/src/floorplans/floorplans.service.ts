import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import type { FloorPlan } from '@prisma/client'
import type { FloorPlanDetail, FloorPlanSummary, OpeningKind, WallOpening, WallPath } from '@venue/shared'
import { OPENING_KINDS } from '@venue/shared'
import { PrismaService } from '../prisma/prisma.service'
import { decodeImageDataUrl } from '../storage/data-url'
import { StorageService } from '../storage/storage.service'
import type { CreateFloorPlanDto, RenameFloorPlanDto, RevertCleanupDto } from './floorplans.dto'

/**
 * Everything except `wallPaths`.
 *
 * A plan's geometry runs to thousands of coordinates; selecting it for a list
 * of twenty would be megabytes of payload to render a grid of thumbnails.
 */
const SUMMARY_SELECT = {
  id: true,
  name: true,
  fileName: true,
  thumbnailUrl: true,
  wallCount: true,
  fitSize: true,
  width: true,
  depth: true,
  pageCount: true,
  fileSize: true,
  fileUrl: true,
  cleanedWithAi: true,
  createdAt: true,
} as const

type SummaryRow = Pick<FloorPlan, keyof typeof SUMMARY_SELECT>

/** Enough for a very detailed drawing, small enough to bound one row. */
const MAX_PATHS = 20_000
const MAX_POINTS = 400_000

@Injectable()
export class FloorPlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  private static toSummary(row: SummaryRow): FloorPlanSummary {
    return {
      id: row.id,
      name: row.name,
      fileName: row.fileName,
      thumbnail: row.thumbnailUrl,
      wallCount: row.wallCount,
      fitSize: row.fitSize,
      width: row.width,
      depth: row.depth,
      pageCount: row.pageCount,
      hasFile: row.fileUrl !== null,
      fileSize: row.fileSize,
      fileUrl: row.fileUrl,
      cleanedWithAi: row.cleanedWithAi,
      createdAt: row.createdAt.toISOString(),
    }
  }

  /** Openings ride along only when every field is what the client would read back. */
  private static openingsOf(raw: unknown): WallOpening[] | undefined {
    if (!Array.isArray(raw) || raw.length === 0) return undefined
    const out: WallOpening[] = []
    for (const entry of raw) {
      const opening = entry as Record<string, unknown> | null
      const kind = opening?.kind
      const t = opening?.t
      const width = opening?.width
      if (typeof kind !== 'string' || !(OPENING_KINDS as readonly string[]).includes(kind)) continue
      if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t > 1) continue
      if (typeof width !== 'number' || !Number.isFinite(width) || width <= 0 || width > 20) continue
      const label = typeof opening?.label === 'string' ? opening.label.slice(0, 40) : undefined
      out.push({ kind: kind as OpeningKind, t, width, ...(label ? { label } : {}) })
    }
    return out.length > 0 ? out : undefined
  }

  /**
   * Validates and canonicalises the posted geometry in one pass.
   *
   * Rebuilding each path rather than storing what arrived means the row holds
   * exactly `WallPath[]` — no extra keys a client attached, and no coordinate
   * that is not a finite number. Both matter because this JSON is read straight
   * back into geometry in the browser.
   */
  private static normalize(input: readonly unknown[]): { paths: WallPath[]; points: number } {
    if (input.length > MAX_PATHS) {
      throw new BadRequestException(`That plan has too many wall runs (${MAX_PATHS} maximum).`)
    }

    const paths: WallPath[] = []
    let points = 0

    for (const raw of input) {
      if (typeof raw !== 'object' || raw === null) {
        throw new BadRequestException('Wall paths must be objects.')
      }
      const path = raw as Record<string, unknown>
      if (typeof path.id !== 'string' || path.id.length === 0 || path.id.length > 120) {
        throw new BadRequestException('Each wall path needs an id.')
      }
      if (typeof path.height !== 'number' || !Number.isFinite(path.height) || path.height <= 0) {
        throw new BadRequestException('Each wall path needs a positive height.')
      }
      if (!Array.isArray(path.points)) {
        throw new BadRequestException('Each wall path needs a points array.')
      }

      points += path.points.length
      if (points > MAX_POINTS) {
        throw new BadRequestException(`That plan has too many points (${MAX_POINTS} maximum).`)
      }

      const cleaned = path.points.map((entry): { x: number; y: number } => {
        const point = entry as Record<string, unknown> | null
        const x = point?.x
        const y = point?.y
        if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
          throw new BadRequestException('Wall path points must be finite numbers.')
        }
        return { x, y }
      })

      const openings = FloorPlansService.openingsOf(path.openings)
      paths.push({
        id: path.id,
        height: path.height,
        closed: path.closed === true,
        points: cleaned,
        ...(openings ? { openings } : {}),
      })
    }

    if (paths.length === 0) {
      throw new BadRequestException(
        'No wall paths were found in that PDF. Scanned or image-only plans cannot be extruded.',
      )
    }
    return { paths, points }
  }

  /** Plan extents in metres, denormalised so the library grid needs no geometry. */
  private static measure(paths: readonly WallPath[]): { width: number; depth: number } {
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const path of paths) {
      for (const point of path.points) {
        if (point.x < minX) minX = point.x
        if (point.x > maxX) maxX = point.x
        if (point.y < minY) minY = point.y
        if (point.y > maxY) maxY = point.y
      }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return { width: 0, depth: 0 }
    return { width: maxX - minX, depth: maxY - minY }
  }

  async list(ownerId: string): Promise<FloorPlanSummary[]> {
    const rows = await this.prisma.floorPlan.findMany({
      where: { ownerId },
      select: SUMMARY_SELECT,
      orderBy: { createdAt: 'desc' },
    })
    return rows.map(FloorPlansService.toSummary)
  }

  async create(ownerId: string, dto: CreateFloorPlanDto): Promise<FloorPlanDetail> {
    const file = Buffer.from(dto.file, 'base64')
    if (file.length === 0) {
      throw new BadRequestException('That file is empty.')
    }
    // base64 is trivially forgeable, so confirm the bytes really are a PDF
    // before they can be served back with a PDF content type.
    if (file.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new BadRequestException('That file is not a PDF.')
    }

    const { paths } = FloorPlansService.normalize(dto.wallPaths)
    const { width, depth } = FloorPlansService.measure(paths)
    // A cleaned plan keeps the parser's own reading beside it, put through the
    // same pass, so Revert restores exactly what a plain upload would have stored.
    const cleaned = dto.cleanedWithAi === true && dto.sourceWallPaths !== undefined
    const source = cleaned ? FloorPlansService.normalize(dto.sourceWallPaths as unknown[]).paths : null

    // Both objects before the row, so a row never exists without its files.
    const stored = await this.storage.store('floorplans', ownerId, file, 'application/pdf', 'pdf')
    const thumb = await this.storeImage(ownerId, dto.thumbnail)

    const row = await this.prisma.floorPlan.create({
      data: {
        ownerId,
        name: dto.name.trim(),
        fileName: dto.fileName,
        wallPaths: paths as unknown as Prisma.InputJsonValue,
        thumbnailUrl: thumb.url,
        thumbnailKey: thumb.key,
        fitSize: dto.fitSize,
        wallCount: paths.length,
        width,
        depth,
        pageCount: dto.pageCount,
        fileSize: file.length,
        fileUrl: stored.url,
        fileKey: stored.key,
        cleanedWithAi: cleaned,
        ...(source ? { sourceWallPaths: source as unknown as Prisma.InputJsonValue } : {}),
      },
    })
    return { ...FloorPlansService.toSummary(row), wallPaths: paths, sourceWallPaths: source }
  }

  /**
   * Swaps the parser's walls back in and forgets the cleaning. The thumbnail
   * is the client's to redraw — it is drawn from the walls, and the server has
   * no canvas — so it arrives with the request or stays as it was.
   */
  async revertCleanup(ownerId: string, id: string, dto: RevertCleanupDto): Promise<FloorPlanDetail> {
    const current = await this.prisma.floorPlan.findFirst({ where: { id, ownerId } })
    if (!current) throw new NotFoundException('Floor plan not found.')
    if (!current.cleanedWithAi || !Array.isArray(current.sourceWallPaths)) {
      throw new BadRequestException('This plan was not cleaned; there is nothing to revert.')
    }
    const paths = current.sourceWallPaths as unknown as WallPath[]
    const { width, depth } = FloorPlansService.measure(paths)
    // A redrawn thumbnail replaces the stored one; the old object goes after the row points away from it.
    const thumb = dto.thumbnail ? await this.storeImage(ownerId, dto.thumbnail) : null
    const row = await this.prisma.floorPlan.update({
      where: { id },
      data: {
        wallPaths: paths as unknown as Prisma.InputJsonValue,
        sourceWallPaths: Prisma.JsonNull,
        cleanedWithAi: false,
        wallCount: paths.length,
        width,
        depth,
        ...(thumb ? { thumbnailUrl: thumb.url, thumbnailKey: thumb.key } : {}),
      },
    })
    if (thumb) await this.storage.remove(current.thumbnailKey)
    return { ...FloorPlansService.toSummary(row), wallPaths: paths, sourceWallPaths: null }
  }

  /** The client's rendered thumbnail into the bucket. The DTO has already checked it is an image data URL. */
  private storeImage(ownerId: string, dataUrl: string): Promise<{ url: string; key: string }> {
    const image = decodeImageDataUrl(dataUrl)
    if (!image) throw new BadRequestException('The thumbnail is not an image.')
    return this.storage.store('floorplans', ownerId, image.buffer, image.contentType, image.extension)
  }

  /**
   * Scoped by owner in the query itself, so another user's id simply finds
   * nothing — a forbidden plan is indistinguishable from a missing one.
   */
  async findOne(ownerId: string, id: string): Promise<FloorPlanDetail> {
    const row = await this.prisma.floorPlan.findFirst({ where: { id, ownerId } })
    if (!row) throw new NotFoundException('Floor plan not found.')
    return {
      ...FloorPlansService.toSummary(row),
      wallPaths: row.wallPaths as unknown as WallPath[],
      sourceWallPaths: Array.isArray(row.sourceWallPaths) ? (row.sourceWallPaths as unknown as WallPath[]) : null,
    }
  }

  async rename(ownerId: string, id: string, dto: RenameFloorPlanDto): Promise<FloorPlanSummary> {
    await this.findOne(ownerId, id)
    const row = await this.prisma.floorPlan.update({
      where: { id },
      data: { name: dto.name.trim() },
      select: SUMMARY_SELECT,
    })
    return FloorPlansService.toSummary(row)
  }

  /**
   * Projects keep their own copy of the walls, so deleting a plan from the
   * library never changes a venue that was built from it — it only removes the
   * source drawing and the option to start another venue from it.
   */
  async remove(ownerId: string, id: string): Promise<{ id: string }> {
    const row = await this.prisma.floorPlan.findFirst({ where: { id, ownerId }, select: { fileKey: true, thumbnailKey: true } })
    if (!row) throw new NotFoundException('Floor plan not found.')
    await this.prisma.floorPlan.delete({ where: { id } })
    // After the row: a file with no row is an orphan, a row with no file is a bug.
    await this.storage.remove(row.fileKey)
    await this.storage.remove(row.thumbnailKey)
    return { id }
  }
}
