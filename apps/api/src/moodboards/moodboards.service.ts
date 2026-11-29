import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import type { MoodBoard, Prisma } from '@prisma/client'
import type { MoodBoardDetail, MoodBoardSummary, Swatch } from '@venue/shared'
import { PrismaService } from '../prisma/prisma.service'
import { decodeImageDataUrl } from '../storage/data-url'
import { StorageService } from '../storage/storage.service'
import type { CreateMoodBoardDto, RenameMoodBoardDto } from './moodboards.dto'

/** Everything the list and the picker need; the preview's URL comes with the detail. */
const SUMMARY_SELECT = {
  id: true,
  name: true,
  fileName: true,
  swatches: true,
  thumbnailUrl: true,
  pageCount: true,
  fileSize: true,
  fileUrl: true,
  createdAt: true,
} as const

type SummaryRow = Pick<MoodBoard, keyof typeof SUMMARY_SELECT>

@Injectable()
export class MoodBoardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  private static toSummary(row: SummaryRow): MoodBoardSummary {
    return {
      id: row.id,
      name: row.name,
      fileName: row.fileName,
      swatches: row.swatches as unknown as Swatch[],
      thumbnail: row.thumbnailUrl,
      pageCount: row.pageCount,
      hasFile: row.fileUrl !== null,
      fileSize: row.fileSize,
      fileUrl: row.fileUrl,
      createdAt: row.createdAt.toISOString(),
    }
  }

  async list(ownerId: string): Promise<MoodBoardSummary[]> {
    const rows = await this.prisma.moodBoard.findMany({
      where: { ownerId },
      select: SUMMARY_SELECT,
      orderBy: { createdAt: 'desc' },
    })
    return rows.map(MoodBoardsService.toSummary)
  }

  async create(ownerId: string, dto: CreateMoodBoardDto): Promise<MoodBoardDetail> {
    const file = Buffer.from(dto.file, 'base64')
    if (file.length === 0) {
      throw new BadRequestException('That file is empty.')
    }
    // base64 is trivially forgeable, so confirm the bytes really are a PDF
    // before they can be served back with a PDF content type.
    if (file.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new BadRequestException('That file is not a PDF.')
    }

    // All three objects before the row, so a row never exists without its files.
    const stored = await this.storage.store('moodboards', ownerId, file, 'application/pdf', 'pdf')
    const preview = await this.storeImage(ownerId, dto.preview)
    const thumb = await this.storeImage(ownerId, dto.thumbnail)

    const row = await this.prisma.moodBoard.create({
      data: {
        ownerId,
        name: dto.name.trim(),
        fileName: dto.fileName,
        swatches: dto.swatches as unknown as Prisma.InputJsonValue,
        previewUrl: preview.url,
        previewKey: preview.key,
        thumbnailUrl: thumb.url,
        thumbnailKey: thumb.key,
        pageCount: dto.pageCount,
        fileSize: file.length,
        fileUrl: stored.url,
        fileKey: stored.key,
      },
    })
    return { ...MoodBoardsService.toSummary(row), preview: row.previewUrl }
  }

  /** The client's rendered image into the bucket. The DTO has already checked it is an image data URL. */
  private storeImage(ownerId: string, dataUrl: string): Promise<{ url: string; key: string }> {
    const image = decodeImageDataUrl(dataUrl)
    if (!image) throw new BadRequestException('The image is not an image data URL.')
    return this.storage.store('moodboards', ownerId, image.buffer, image.contentType, image.extension)
  }

  /**
   * Scoped by owner in the query itself, so another user's id simply finds
   * nothing — a forbidden board is indistinguishable from a missing one.
   */
  async findOne(ownerId: string, id: string): Promise<MoodBoardDetail> {
    const row = await this.prisma.moodBoard.findFirst({ where: { id, ownerId } })
    if (!row) throw new NotFoundException('Mood board not found.')
    return { ...MoodBoardsService.toSummary(row), preview: row.previewUrl }
  }

  async rename(ownerId: string, id: string, dto: RenameMoodBoardDto): Promise<MoodBoardSummary> {
    await this.findOne(ownerId, id)
    const row = await this.prisma.moodBoard.update({
      where: { id },
      data: { name: dto.name.trim() },
      select: SUMMARY_SELECT,
    })
    return MoodBoardsService.toSummary(row)
  }

  /**
   * Projects reference a board by id inside their scene JSON, which the
   * database cannot enforce. A project whose board has gone simply falls back
   * to the built-in themes on load rather than failing to open.
   */
  async remove(ownerId: string, id: string): Promise<{ id: string }> {
    const row = await this.prisma.moodBoard.findFirst({
      where: { id, ownerId },
      select: { fileKey: true, previewKey: true, thumbnailKey: true },
    })
    if (!row) throw new NotFoundException('Mood board not found.')
    await this.prisma.moodBoard.delete({ where: { id } })
    // After the row: a file with no row is an orphan, a row with no file is a bug.
    await this.storage.remove(row.fileKey)
    await this.storage.remove(row.previewKey)
    await this.storage.remove(row.thumbnailKey)
    return { id }
  }
}
