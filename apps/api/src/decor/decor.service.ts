import { randomUUID } from 'node:crypto'
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma, type DecorItem } from '@prisma/client'
import type {
  DecorCategory,
  DecorDefinition,
  DecorPrimitiveKind,
  DecorSlotDefinition,
  DecorSlotId,
  DecorUsage,
} from '@venue/shared'
import { DECOR_PRIMITIVE_KINDS, DECOR_SLOT_IDS, DECOR_THUMBNAIL_MAX_BYTES, STANDARD_SLOTS } from '@venue/shared'
import { isRecord } from '../common/json'
import { PrismaService } from '../prisma/prisma.service'
import { StorageService } from '../storage/storage.service'
import type { DecorMetaDto, UpdateDecorDto } from './decor.dto'

/** What multer hands over for one part of a multipart request; typed here so the API needs no types package for it. */
export interface UploadedPart {
  readonly fieldname: string
  readonly originalname: string
  readonly mimetype: string
  readonly size: number
  readonly buffer: Buffer
}

const DEFAULT_MAX_PER_USER = 50
const GLB_CONTENT_TYPE = 'model/gltf-binary'
const THUMBNAIL_EXTENSIONS: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

/**
 * The object catalogue as one user sees it: the defaults, which have no
 * owner, plus their own uploads. Archived items are left out of the list but
 * still answer by id, because a scene saved while they existed still names
 * them and must keep rendering.
 *
 * Deleting is two steps for that reason. Archiving is instant and reversible
 * and changes nothing about a saved scene. Removing the row and its files is
 * allowed only for an archived item no project of the owner's still places,
 * which is checked against the scenes themselves at the moment of deletion.
 */
@Injectable()
export class DecorService {
  private readonly maxPerUser: number

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    config: ConfigService,
  ) {
    const configured = Number(config.get<string>('DECOR_MAX_PER_USER'))
    this.maxPerUser = Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_MAX_PER_USER
  }

  /**
   * Defaults first, then the caller's own, each in the order they were added.
   * With `includeArchived`, the caller's deleted items come too; a default is
   * never archived, so the flag only ever widens what is theirs.
   */
  async list(userId: string, includeArchived = false): Promise<DecorDefinition[]> {
    const rows = await this.prisma.decorItem.findMany({
      where: includeArchived
        ? { OR: [{ ownerId: null, archivedAt: null }, { ownerId: userId }] }
        : { archivedAt: null, OR: [{ ownerId: null }, { ownerId: userId }] },
      orderBy: [{ ownerId: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    })
    return rows.map(toDefinition)
  }

  /**
   * One item, archived or not, as long as the caller may see it. Scoped in
   * the query so another user's upload is indistinguishable from a missing id.
   */
  async findOne(userId: string, id: string): Promise<DecorDefinition> {
    const row = await this.prisma.decorItem.findFirst({ where: { id, OR: [{ ownerId: null }, { ownerId: userId }] } })
    if (!row) throw new NotFoundException('Decor item not found.')
    return toDefinition(row)
  }

  /**
   * A user's own object: the model into the bucket, the row under their name.
   *
   * The file is checked to really be a glTF binary before anything is stored,
   * because the bucket is public-read and this is the one route that lets a
   * user put a file there. The cap on active items is per owner and counts
   * only what is not archived, so archiving frees a slot.
   */
  async create(userId: string, meta: DecorMetaDto, model: UploadedPart, thumbnail: UploadedPart | undefined): Promise<DecorDefinition> {
    if (model.mimetype !== GLB_CONTENT_TYPE) throw new BadRequestException(`The model must be sent as ${GLB_CONTENT_TYPE}.`)
    if (!isGlb(model.buffer)) throw new BadRequestException('That file is not a glTF binary (.glb).')
    const thumbnailExtension = thumbnail ? THUMBNAIL_EXTENSIONS[thumbnail.mimetype] : undefined
    if (thumbnail && !thumbnailExtension) throw new BadRequestException('The thumbnail must be a PNG, JPEG or WebP.')
    if (thumbnail && thumbnail.size > DECOR_THUMBNAIL_MAX_BYTES) throw new BadRequestException('The thumbnail is too large (1 MB maximum).')

    const active = await this.prisma.decorItem.count({ where: { ownerId: userId, archivedAt: null } })
    if (active >= this.maxPerUser) {
      throw new BadRequestException(`You have ${this.maxPerUser} objects already; archive one before uploading another.`)
    }

    // Objects before the row, so a row never exists without its files.
    const stored = await this.storage.store('decor', userId, model.buffer, GLB_CONTENT_TYPE, 'glb')
    const picture = thumbnail && thumbnailExtension ? await this.storage.store('decor', userId, thumbnail.buffer, thumbnail.mimetype, thumbnailExtension) : null

    const row = await this.prisma.decorItem.create({
      data: {
        id: randomUUID(),
        ownerId: userId,
        name: meta.name.trim(),
        category: meta.category,
        mount: meta.mount,
        footprint: [meta.footprint[0], meta.footprint[1]] as Prisma.InputJsonValue,
        height: meta.height,
        shape: meta.shape ?? null,
        emitsLight: meta.emitsLight === true,
        keywords: keywordsOf(meta.keywords, meta.name),
        slots: (meta.slots && meta.slots.length > 0 ? meta.slots : STANDARD_SLOTS) as unknown as Prisma.InputJsonValue,
        nodeSlots: nodeSlotsInput(meta.nodeSlots),
        // An upload has no parametric stand-in; the studio draws a placeholder box until the model arrives.
        primitive: null,
        modelUrl: stored.url,
        modelKey: stored.key,
        modelSize: stored.size,
        baseScale: meta.baseScale ?? 1,
        thumbnailUrl: picture?.url ?? null,
        thumbnailKey: picture?.key ?? null,
      },
    })
    return toDefinition(row)
  }

  /**
   * The caller's projects that have placed an item, by name. Answered for a
   * default as readily as for an upload: the question is about the projects.
   */
  async usage(userId: string, id: string): Promise<DecorUsage> {
    await this.findOne(userId, id)
    const projects = await this.referencingProjects(userId, id)
    return { projectCount: projects.length, projects }
  }

  /** How many of the owner's projects still place an item; zero is what permanent deletion needs. */
  async countReferences(userId: string, id: string): Promise<number> {
    return (await this.referencingProjects(userId, id)).length
  }

  /**
   * Owner-only edits to what an item is, never to what it looks like on disk.
   * A deleted item is not edited in place: restoring it first keeps "deleted"
   * meaning what it says.
   */
  async update(userId: string, id: string, dto: UpdateDecorDto): Promise<DecorDefinition> {
    const current = await this.owned(userId, id)
    if (current.archivedAt) throw new ConflictException('This object is in your deleted items; restore it before editing.')
    const row = await this.prisma.decorItem.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.mount !== undefined ? { mount: dto.mount } : {}),
        ...(dto.footprint !== undefined ? { footprint: [dto.footprint[0], dto.footprint[1]] as Prisma.InputJsonValue } : {}),
        ...(dto.height !== undefined ? { height: dto.height } : {}),
        ...(dto.shape !== undefined ? { shape: dto.shape } : {}),
        ...(dto.emitsLight !== undefined ? { emitsLight: dto.emitsLight } : {}),
        ...(dto.keywords !== undefined ? { keywords: keywordsOf(dto.keywords, dto.name ?? '') } : {}),
        ...(dto.slots !== undefined ? { slots: dto.slots as unknown as Prisma.InputJsonValue } : {}),
        ...(dto.nodeSlots !== undefined ? { nodeSlots: nodeSlotsInput(dto.nodeSlots) } : {}),
        ...(dto.baseScale !== undefined ? { baseScale: dto.baseScale } : {}),
      },
    })
    return toDefinition(row)
  }

  /**
   * Archives rather than deletes, and leaves the model in the bucket: a scene
   * saved while the item existed still names it, and `findOne` still answers.
   */
  async archive(userId: string, id: string): Promise<{ id: string }> {
    const row = await this.owned(userId, id)
    if (!row.archivedAt) await this.prisma.decorItem.update({ where: { id }, data: { archivedAt: new Date() } })
    return { id }
  }

  /** Back into the library, under the same cap as a new upload: an archived item never counted against it. */
  async restore(userId: string, id: string): Promise<DecorDefinition> {
    const row = await this.owned(userId, id)
    if (!row.archivedAt) return toDefinition(row)
    const active = await this.prisma.decorItem.count({ where: { ownerId: userId, archivedAt: null } })
    if (active >= this.maxPerUser) {
      throw new BadRequestException(`You have ${this.maxPerUser} objects already; archive one before restoring another.`)
    }
    const restored = await this.prisma.decorItem.update({ where: { id }, data: { archivedAt: null } })
    return toDefinition(restored)
  }

  /**
   * The row and its files, gone for good. Only from the deleted items, and
   * only while no project of the owner's places it: a scene that names the
   * id would otherwise lose its piece, which archiving exists to prevent.
   * The files go first; an object left behind by a failed row delete costs
   * cents, a row left pointing at a missing file costs a rendering.
   */
  async destroy(userId: string, id: string): Promise<{ id: string }> {
    const row = await this.owned(userId, id)
    if (!row.archivedAt) throw new ConflictException('Delete the object from your library first; it can only be removed for good from your deleted items.')
    const references = await this.countReferences(userId, id)
    if (references > 0) {
      throw new ConflictException(`This object is still placed in ${references} of your projects; it stays in your deleted items so they keep rendering.`)
    }
    await this.storage.remove(row.modelKey)
    await this.storage.remove(row.thumbnailKey)
    await this.prisma.decorItem.delete({ where: { id } })
    return { id }
  }

  /**
   * The owner's projects whose scene places the item, by JSONB containment on
   * the scene's `decor` array — `[{"decorId": id}]` matches any element that
   * carries that pair, whatever else it carries. Owner-scoped: an item is only
   * ever placeable by its owner, and another user's scene is not this user's
   * concern.
   */
  private async referencingProjects(userId: string, id: string): Promise<{ id: string; name: string }[]> {
    return this.prisma.$queryRaw<{ id: string; name: string }[]>`
      SELECT "id", "name"
      FROM "projects"
      WHERE "ownerId" = ${userId}::uuid
        AND "scene"->'decor' @> ${JSON.stringify([{ decorId: id }])}::jsonb
      ORDER BY "updatedAt" DESC`
  }

  /**
   * The row, if the caller may change it. A default is everyone's and no
   * one's: 403. Another user's upload is invisible to this one: 404, the same
   * answer as for an id that does not exist, so ids cannot be probed.
   */
  private async owned(userId: string, id: string): Promise<DecorItem> {
    const row = await this.prisma.decorItem.findUnique({ where: { id } })
    if (!row || (row.ownerId !== null && row.ownerId !== userId)) throw new NotFoundException('Decor item not found.')
    if (row.ownerId === null) throw new ForbiddenException('The default objects cannot be changed.')
    return row
  }
}

/**
 * Whether these bytes are a glTF binary: the magic `glTF` and a 12-byte
 * header at least. Browsers do not agree on a MIME type for `.glb`, and a
 * renamed file would otherwise reach the bucket as a "model".
 */
export function isGlb(buffer: Buffer): boolean {
  return buffer.length >= 12 && buffer.subarray(0, 4).toString('latin1') === 'glTF'
}

/** Keywords as given, tidied, or the words of the name when none were. */
function keywordsOf(given: readonly string[] | undefined, name: string): string[] {
  const source = given && given.length > 0 ? given : name.split(/[\s,/-]+/)
  return [...new Set(source.map((word) => word.trim().toLowerCase()).filter((word) => word.length > 1))].slice(0, 20)
}

/** A node map for the row: only well-formed slots, `JsonNull` when nothing is left or the map is cleared. */
function nodeSlotsInput(value: Record<string, unknown> | null | undefined): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  const clean = nodeSlotsOf(value ?? null)
  return clean ? clean : Prisma.JsonNull
}

const PRIMITIVES: ReadonlySet<string> = new Set(DECOR_PRIMITIVE_KINDS)
const SLOT_IDS: ReadonlySet<string> = new Set(DECOR_SLOT_IDS)

/**
 * A row as the studio reads it. The JSON columns are read defensively: a
 * footprint that is not two positive numbers becomes a metre square rather
 * than a crash in the renderer, and a slot map keeps only well-formed slots.
 */
/**
 * A line about a piece nobody wrote one for.
 *
 * Every seeded default is described by hand — that sentence is most of what
 * the stylist knows about a piece. An upload has only what the person typed,
 * so this says the little that can be said truthfully rather than leaving the
 * model to guess from a filename.
 */
function describeUpload(row: DecorItem): string | null {
  // Only for a row somebody uploaded. A seeded default with no description is
  // a default we have not written one for yet, and "the couple uploaded this"
  // would be the stylist's only fact about it and a false one.
  if (row.ownerId === null) return null
  const where =
    row.mount === 'wall' ? 'hangs on a wall' : row.mount === 'ceiling' ? 'hangs from the ceiling' : 'stands on the floor'
  return `${row.name}: a ${CATEGORY_WORD[row.category]} the couple uploaded themselves; ${where}.`
}

/** What each category is, in the words a description is written in. */
const CATEGORY_WORD: Readonly<Record<DecorCategory, string>> = {
  seating: 'seat',
  tables: 'table',
  structures: 'structure',
  florals: 'floral piece',
  greenery: 'plant',
  drapery: 'length of cloth',
  lighting: 'light',
  flooring: 'floor covering',
  stations: 'service station',
  props: 'prop',
  other: 'decorative piece',
}

function described(row: DecorItem): { description?: string } {
  const description = row.description ?? describeUpload(row)
  return description === null ? {} : { description }
}

export function toDefinition(row: DecorItem): DecorDefinition {
  const primitive = row.primitive !== null && PRIMITIVES.has(row.primitive) ? (row.primitive as DecorPrimitiveKind) : null
  return {
    id: row.id,
    name: row.name,
    // An upload has none, so one is written from what the user did tell us:
    // enough for the stylist to know what kind of thing it is. Absent stays
    // absent for anything else.
    ...described(row),
    category: row.category,
    mount: row.mount,
    footprint: footprintOf(row.footprint),
    height: row.height > 0 ? row.height : 1,
    baseScale: row.baseScale > 0 ? row.baseScale : 1,
    ...(row.shape === 'round' ? { shape: 'round' as const } : {}),
    ...(row.emitsLight ? { emitsLight: true } : {}),
    ...(row.manualOnly ? { manualOnly: true } : {}),
    ...(row.creditLicense && row.creditUrl
      ? { credit: { license: row.creditLicense, authors: row.creditAuthors, url: row.creditUrl } }
      : {}),
    keywords: row.keywords,
    slots: slotsOf(row.slots),
    ...(nodeSlotsOf(row.nodeSlots) ? { nodeSlots: nodeSlotsOf(row.nodeSlots) as Readonly<Record<string, DecorSlotId>> } : {}),
    primitive,
    ...(row.modelUrl ? { modelUrl: row.modelUrl } : {}),
    ...(row.thumbnailUrl ? { thumbnailUrl: row.thumbnailUrl } : {}),
    ownerId: row.ownerId,
    archivedAt: row.archivedAt?.toISOString() ?? null,
  }
}

function footprintOf(value: unknown): readonly [number, number] {
  if (Array.isArray(value) && value.length === 2) {
    const [w, d] = value as unknown[]
    if (typeof w === 'number' && typeof d === 'number' && w > 0 && d > 0) return [w, d]
  }
  return [1, 1]
}

function slotsOf(value: unknown): DecorSlotDefinition[] {
  if (!Array.isArray(value)) return []
  const out: DecorSlotDefinition[] = []
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const { id, label, defaultColor } = entry
    if (typeof id !== 'string' || !SLOT_IDS.has(id) || typeof label !== 'string' || typeof defaultColor !== 'string') continue
    out.push({ id: id as DecorSlotId, label, defaultColor })
  }
  return out
}

function nodeSlotsOf(value: unknown): Record<string, DecorSlotId> | null {
  if (!isRecord(value)) return null
  const out: Record<string, DecorSlotId> = {}
  for (const [node, slot] of Object.entries(value)) if (typeof slot === 'string' && SLOT_IDS.has(slot)) out[node] = slot as DecorSlotId
  return Object.keys(out).length > 0 ? out : null
}
