import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import type { MoodBoardObject, MoodBoardScan } from '@prisma/client'
import type {
  DecorCategory,
  EstimatedSize,
  MoodBoardObjectSummary,
  MoodBoardScanDetail,
  MoodBoardScanSummary,
  MountSurface,
  ObjectStatus,
  PageKind,
  ScanStatus,
} from '@venue/shared'
import { SCAN_IN_PROGRESS } from '@venue/shared'
import { PrismaService } from '../../prisma/prisma.service'
import { StorageService } from '../../storage/storage.service'
import { MoodBoardScanService } from './moodboard-scan.service'

/**
 * The scan as the client sees it: starting one, watching it, and throwing
 * away a candidate that is not wanted.
 *
 * Every read is scoped by owner through the board, so a scan id from another
 * account is a 404 rather than a leak — the same answer as an id that never
 * existed.
 */
@Injectable()
export class ScansService {
  private readonly logger = new Logger(ScansService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly worker: MoodBoardScanService,
  ) {}

  /**
   * Queues a pass. The worker picks it up within a few seconds; this returns
   * as soon as the row exists so the client can start polling.
   */
  async start(ownerId: string, moodBoardId: string): Promise<MoodBoardScanSummary> {
    const board = await this.board(ownerId, moodBoardId)
    const active = await this.prisma.moodBoardScan.findFirst({
      where: { moodBoardId, status: { in: [...SCAN_IN_PROGRESS] } },
      orderBy: { createdAt: 'desc' },
    })
    if (active) throw new ConflictException('This board is already being scanned.')

    const scan = await this.prisma.moodBoardScan.create({ data: { moodBoardId, ownerId } })
    return this.toSummary(scan, board.pageCount)
  }

  /** Starts a pass and swallows everything: an upload must not fail because a scan could not be queued. */
  async startQuietly(ownerId: string, moodBoardId: string): Promise<void> {
    try {
      await this.start(ownerId, moodBoardId)
    } catch (cause) {
      this.logger.warn(`could not queue a scan for ${moodBoardId}: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }

  /** The latest pass with its objects; null when the board has never been scanned. */
  async latest(ownerId: string, moodBoardId: string): Promise<MoodBoardScanDetail | null> {
    const board = await this.board(ownerId, moodBoardId)
    const scan = await this.prisma.moodBoardScan.findFirst({
      where: { moodBoardId },
      orderBy: { createdAt: 'desc' },
      include: { objects: { orderBy: [{ page: 'asc' }, { createdAt: 'asc' }] } },
    })
    if (!scan) return null
    return { ...this.toSummary(scan, board.pageCount), objects: scan.objects.map(toObject) }
  }

  /**
   * Every candidate on the board, newest pass first.
   *
   * Not scoped to one scan: a rescan that found less should not make the
   * earlier finds vanish from under the user while they are looking at them.
   */
  async objects(ownerId: string, moodBoardId: string): Promise<MoodBoardObjectSummary[]> {
    await this.board(ownerId, moodBoardId)
    const rows = await this.prisma.moodBoardObject.findMany({
      where: { moodBoardId },
      orderBy: [{ createdAt: 'desc' }, { page: 'asc' }],
    })
    return rows.map(toObject)
  }

  /** Throws a candidate away, with its images: nothing else refers to them. */
  async removeObject(ownerId: string, moodBoardId: string, objectId: string): Promise<{ id: string }> {
    await this.board(ownerId, moodBoardId)
    const object = await this.prisma.moodBoardObject.findFirst({ where: { id: objectId, moodBoardId, ownerId } })
    if (!object) throw new NotFoundException('Object not found.')

    await this.prisma.moodBoardObject.delete({ where: { id: objectId } })
    await this.prisma.moodBoardScan.update({
      where: { id: object.scanId },
      data: { objectCount: { decrement: 1 } },
    }).catch(() => undefined)
    // After the row: an orphaned object costs cents, a row pointing at a
    // deleted image costs a broken card.
    await this.storage.remove(object.imageKey)
    return { id: objectId }
  }

  /** The board, if this user owns it. */
  private async board(ownerId: string, id: string): Promise<{ pageCount: number }> {
    const board = await this.prisma.moodBoard.findFirst({ where: { id, ownerId }, select: { pageCount: true } })
    if (!board) throw new NotFoundException('Mood board not found.')
    return board
  }

  private toSummary(scan: MoodBoardScan, pageCount: number): MoodBoardScanSummary {
    return {
      id: scan.id,
      moodBoardId: scan.moodBoardId,
      status: scan.status as ScanStatus,
      pagesScanned: scan.pagesScanned,
      pageTarget: this.worker.pageTarget(pageCount),
      objectCount: scan.objectCount,
      costUsd: scan.costUsd.toString(),
      error: scan.error,
      createdAt: scan.createdAt.toISOString(),
      completedAt: scan.completedAt?.toISOString() ?? null,
    }
  }
}

/** A row as the grid reads it, with the JSON columns checked rather than trusted. */
function toObject(row: MoodBoardObject): MoodBoardObjectSummary {
  return {
    id: row.id,
    page: row.page,
    label: row.label,
    category: row.category as DecorCategory,
    mount: row.mount as MountSurface,
    confidence: row.confidence,
    kind: row.kind as PageKind,
    note: row.note,
    estimatedSize: size(row.estimatedSize),
    colors: row.colors,
    imageUrl: row.imageUrl,
    width: row.width,
    height: row.height,
    status: row.status as ObjectStatus,
    createdAt: row.createdAt.toISOString(),
  }
}

/** A JSON array of exactly `length` finite numbers, or null. */
function numbers(value: unknown, length: number): number[] | null {
  if (!Array.isArray(value) || value.length !== length) return null
  return value.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (value as number[]) : null
}

/** A malformed column should give the grid a harmless size, not crash it. */
function size(value: unknown): EstimatedSize {
  const raw = numbers(value, 3)
  return raw ? [raw[0] ?? 0, raw[1] ?? 0, raw[2] ?? 0] : [0, 0, 0]
}
