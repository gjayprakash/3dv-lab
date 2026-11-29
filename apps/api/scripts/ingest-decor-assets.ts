import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { getBounds, NodeIO, type Document } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, flatten, join, meshopt, prune, simplify, textureCompress, weld } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'
import { DECOR_DEFAULTS } from '../src/decor/decor-defaults'

/**
 * Fetches the catalogue's meshes and makes them fit to wear.
 *
 * Only licences that permit redistribution, because every file this writes is
 * re-uploaded to our own bucket and served to our users, and that is
 * redistribution. CC0 needs nothing; CC-BY needs the author named, which
 * `decor-attribution.json` does. A non-commercial or share-alike licence is
 * refused outright, and so is a source whose licence cannot be read
 * mechanically. A slug with no confirmed source keeps its parametric stand-in,
 * which is the right answer rather than a failure.
 *
 * Two sources. Poly Haven is CC0 throughout and excellent, and has nothing at
 * all for the half of a wedding that makes it a wedding. Objaverse is a
 * snapshot of Sketchfab with the licence recorded per object, which is where
 * the flowers are — at a quality that varies from a photogrammetry scan to a
 * student's first upload, so what comes from it is chosen by eye, one at a
 * time, never in bulk.
 *
 * Re-runnable: downloads land in a gitignored cache and are reused, so a second
 * run costs nothing and only rebuilds what changed.
 *
 *   npm run decor:ingest -w @venue/api            # everything in the manifest
 *   npm run decor:ingest -w @venue/api -- chair   # only slugs matching "chair"
 */

const API = 'https://api.polyhaven.com'
const OBJAVERSE = 'https://huggingface.co/datasets/allenai/objaverse/resolve/main'
/** The only licences that let us hand the file on. Everything else is refused. */
const REDISTRIBUTABLE = new Set(['CC0-1.0', 'CC-BY-4.0'])
const ROOT = path.resolve(__dirname, '..')
const CACHE = path.join(ROOT, 'prisma/models/.cache')
const OUT = path.join(ROOT, 'prisma/models')

/** Bytes a default may weigh. Every user downloads these, so it is not the upload limit. */
const MAX_BYTES = 1_500_000
/** Triangles to aim for. Enough for a chair read at walking distance, not a hero render. */
const TARGET_TRIS = 12_000
/**
 * Texture side, chosen by how big the thing is in the room.
 *
 * A 1k map on a twelve-centimetre lantern is a thousand pixels across a
 * hand's breadth, and it is most of the file. Size follows the piece.
 */
function textureSide(longest: number): 512 | 1024 {
  return longest >= 1 ? 1024 : 512
}

interface Source {
  /** `polyhaven` or `objaverse`. */
  readonly source: string
  /** Objaverse only: the object's path inside the dataset. */
  readonly objectPath?: string
  readonly assetId: string
  readonly name: string
  readonly license: string
  readonly authors: readonly string[]
  readonly sourceUrl: string
  readonly resolution: string
  readonly notes: string
  /**
   * Take this asset even though the fit rule would turn it away.
   *
   * The rule is a rough one and it is meant to be. A slim vase in a wider
   * arrangement fails it and is still the right object; a lone diya in a row
   * of nine fails it and is not. Only a person can tell those apart, so when
   * one has looked and decided, the decision is recorded here with its reason
   * in `notes` rather than argued for by moving the threshold and letting
   * something else through.
   */
  readonly looseFit?: boolean
  /**
   * Repeat the asset across the piece instead of stretching one of it to fit.
   *
   * A garland is forty flowers on a rope and a flower wall is four hundred on a
   * frame. Fitting one bloom to either box gives a single bloom the size of a
   * door, and fitting a whole scanned clump gives a clump — neither is the
   * thing. `bloom` is how big one flower is in metres; the rest is laid out
   * from the item's own footprint.
   */
  readonly tile?: {
    readonly shape: 'wall' | 'arch' | 'swag'
    readonly bloom: number
    /** Nought to one: how tightly they sit. 1 packs them edge to edge. */
    readonly density?: number
  }
}

interface Report {
  slug: string
  asset: string
  fromBytes: number
  toBytes: number
  fromTris: number
  toTris: number
  scale: number
  note: string
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} → ${response.status}`)
  return (await response.json()) as T
}

/** Downloads once. The cache is keyed by the path the archive names, so re-runs are free. */
async function cached(url: string, into: string): Promise<string> {
  if (existsSync(into)) return into
  mkdirSync(path.dirname(into), { recursive: true })
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} → ${response.status}`)
  writeFileSync(into, Buffer.from(await response.arrayBuffer()))
  return into
}

type Files = Record<string, Record<string, { url: string; size: number; include?: Record<string, { url: string; size: number }> }>>

async function download(slug: string, source: Source): Promise<string> {
  if (source.source === 'objaverse') {
    if (!source.objectPath) throw new Error('no objectPath')
    // Already a packed .glb, so there is nothing to gather beside it.
    return cached(`${OBJAVERSE}/${source.objectPath}`, path.join(CACHE, slug, `${source.assetId}.glb`))
  }
  return downloadPolyHaven(slug, source)
}

/** Poly Haven ships glTF as a .gltf beside its .bin and textures; all of it has to come down. */
async function downloadPolyHaven(slug: string, source: Source): Promise<string> {
  const files = await fetchJson<Files>(`${API}/files/${source.assetId}`)
  const gltf = files.gltf?.[source.resolution]?.gltf
  if (!gltf) throw new Error(`no ${source.resolution} glTF for ${source.assetId}`)
  const dir = path.join(CACHE, slug)
  const main = path.join(dir, path.basename(new URL(gltf.url).pathname))
  await cached(gltf.url, main)
  for (const [relative, file] of Object.entries(gltf.include ?? {})) {
    await cached(file.url, path.join(dir, relative))
  }
  return main
}

function triangles(document: Document): number {
  let total = 0
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const indices = primitive.getIndices()
      const position = primitive.getAttribute('POSITION')
      total += (indices?.getCount() ?? position?.getCount() ?? 0) / 3
    }
  }
  return Math.round(total)
}

/**
 * Sits the model in the box the catalogue reserves for it.
 *
 * Scaled by one factor on all three axes, never three: a chair squashed to a
 * footprint that is not quite its proportions is a squashed chair, and the
 * footprint is a claim about floor space, not about the shape standing in it.
 * So the model is fitted inside the box and centred on it — on the floor,
 * because everything is placed by its floor contact.
 */
/**
 * Whether a fitted model is the shape its row describes.
 *
 * One uniform scale means exactly one axis touches the sides and the others
 * fall where the model's proportions put them, so the test is how many axes
 * come close — and only the largest two of them, because the third is where
 * a thing is allowed to be thin. A gate fills its width and height and is a
 * hand deep in a box a metre deep; that is a gate, not a mistake. A single
 * brass diya fitted into the box for a row of nine fills its height and
 * nothing else, and is eight centimetres of lantern adrift in ninety of
 * floor. It is a rough rule and it is meant to be: it exists to catch the
 * absurd, and a near miss is still worth a human glance at the summary.
 */
const FILLED_AXIS = 0.45

function fitToBox(
  document: Document,
  width: number,
  depth: number,
  height: number,
): { scale: number; fill: number; shares: number[] } {
  const scene = document.getRoot().getDefaultScene() ?? document.getRoot().listScenes()[0]
  if (!scene) return { scale: 1, fill: 3, shares: [1, 1, 1] }
  const box = getBounds(scene)
  const size = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]]
  if (size.some((value) => !Number.isFinite(value) || value <= 0)) return { scale: 1, fill: 3, shares: [1, 1, 1] }

  const scale = Math.min(width / size[0]!, height / size[1]!, depth / size[2]!)
  const centreX = (box.max[0]! + box.min[0]!) / 2
  const centreZ = (box.max[2]! + box.min[2]!) / 2

  const wrapper = document.createNode('fitted')
  wrapper.setScale([scale, scale, scale])
  wrapper.setTranslation([-centreX * scale, -box.min[1]! * scale, -centreZ * scale])
  for (const node of scene.listChildren()) {
    scene.removeChild(node)
    wrapper.addChild(node)
  }
  scene.addChild(wrapper)
  const shares = [(size[0]! * scale) / width, (size[1]! * scale) / height, (size[2]! * scale) / depth]
  const ranked = [...shares].sort((a, b) => b - a)
  return { scale, fill: ranked[1] ?? 0, shares }
}

/**
 * Lays one bloom out many times over the shape the piece actually is.
 *
 * The glTF is flattened to a single mesh first, so every copy is a node
 * pointing at the same mesh: four hundred flowers cost one flower of geometry
 * and four hundred transforms. Positions are jittered off the lattice, because
 * a grid of flowers at exact spacing reads as wallpaper, which is the other way
 * a bank of flowers stops looking like flowers.
 */
function tileInto(
  document: Document,
  tile: NonNullable<Source['tile']>,
  width: number,
  depth: number,
  height: number,
): number {
  const scene = document.getRoot().getDefaultScene() ?? document.getRoot().listScenes()[0]
  if (!scene) return 0

  // Every mesh in the asset, with the transform it sits at — not just the
  // first. `join` only merges meshes that share a material, so anything with a
  // petal material and a leaf material arrives in pieces, and taking one of
  // them and scaling it by the size of all of them is how a flower becomes a
  // hundred white shards the size of a room.
  const template = scene
    .listChildren()
    .filter((node) => node.getMesh())
    .map((node) => ({
      mesh: node.getMesh()!,
      translation: node.getTranslation(),
      rotation: node.getRotation(),
      scale: node.getScale(),
    }))
  if (template.length === 0) return 0

  const box = getBounds(scene)
  const span = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2])
  const unit = span > 0 ? tile.bloom / span : 1
  // Centred on its own middle, so a copy sits where it is put rather than
  // wherever the asset happened to be modelled.
  const centre: [number, number, number] = [
    (box.max[0] + box.min[0]) / 2,
    (box.max[1] + box.min[1]) / 2,
    (box.max[2] + box.min[2]) / 2,
  ]
  for (const node of scene.listChildren()) scene.removeChild(node)

  const wobble = (seed: number): number => {
    const x = Math.sin(seed * 12.9898) * 43758.5453
    return (x - Math.floor(x)) * 2 - 1
  }
  const step = tile.bloom * (tile.density ?? 0.75)
  let placed = 0
  const put = (x: number, y: number, z: number, seed: number): void => {
    const size = unit * (0.78 + 0.44 * Math.abs(wobble(seed + 7)))
    const copy = document.createNode(`bloom_${placed}`)
    copy.setTranslation([x, y, z])
    copy.setRotation(quaternionY(wobble(seed) * Math.PI))
    copy.setScale([size, size, size])
    for (const part of template) {
      const piece = document.createNode('')
      piece.setMesh(part.mesh)
      // The part's own place within the flower, shifted so the flower's middle
      // is the origin of the copy.
      piece.setTranslation([
        part.translation[0] - centre[0],
        part.translation[1] - centre[1],
        part.translation[2] - centre[2],
      ])
      piece.setRotation(part.rotation)
      piece.setScale(part.scale)
      copy.addChild(piece)
    }
    scene.addChild(copy)
    placed += 1
  }

  if (tile.shape === 'wall') {
    const cols = Math.max(1, Math.round(width / step))
    const rows = Math.max(1, Math.round(height / step))
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const seed = r * 97 + c * 13
        // Every other row offset by half, so the courses break up.
        const shift = r % 2 === 0 ? 0 : step / 2
        const x = -width / 2 + step / 2 + c * step + shift + wobble(seed + 1) * step * 0.12
        const y = tile.bloom / 2 + r * step + wobble(seed + 2) * step * 0.1
        if (x > width / 2 || y > height) continue
        put(x, y, wobble(seed + 3) * depth * 0.25, seed)
      }
    }
    return placed
  }

  if (tile.shape === 'arch') {
    // A half circle standing in the width, drawn over the top of the opening.
    const radius = width / 2
    const legs = Math.max(0, height - radius)
    const along = Math.PI * radius + legs * 2
    const count = Math.max(2, Math.round(along / step))
    for (let i = 0; i <= count; i += 1) {
      const travelled = (i / count) * along
      const seed = i * 31
      let x: number
      let y: number
      if (travelled < legs) { x = -radius; y = travelled }
      else if (travelled > legs + Math.PI * radius) { x = radius; y = along - travelled }
      else {
        const angle = Math.PI - ((travelled - legs) / (Math.PI * radius)) * Math.PI
        x = Math.cos(angle) * radius
        y = legs + Math.sin(angle) * radius
      }
      put(x + wobble(seed + 1) * step * 0.2, y + wobble(seed + 2) * step * 0.2, wobble(seed + 3) * depth * 0.3, seed)
    }
    return placed
  }

  // A swag: a rope hung between two points, sagging in the middle.
  const count = Math.max(2, Math.round(width / step))
  for (let i = 0; i <= count; i += 1) {
    const t = i / count
    const seed = i * 53
    const x = -width / 2 + t * width
    const sag = Math.sin(t * Math.PI) * height * 0.6
    put(x, height - sag + wobble(seed + 1) * step * 0.15, wobble(seed + 2) * depth * 0.3, seed)
  }
  return placed
}

/** A rotation about the upright axis, as glTF wants it. */
function quaternionY(angle: number): [number, number, number, number] {
  return [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)]
}

async function ingest(slug: string, source: Source, io: NodeIO): Promise<Report> {
  const item = DECOR_DEFAULTS.find((entry) => entry.id === slug)
  if (!item) throw new Error(`${slug} is not in the catalogue`)
  if (!REDISTRIBUTABLE.has(source.license)) throw new Error(`${source.license} does not permit redistribution`)

  const main = await download(slug, source)
  const document = await io.read(main)
  const fromTris = triangles(document)
  const fromBytes = (await io.writeBinary(document)).byteLength

  let scale = 1
  let blooms = 0
  if (source.tile) {
    // Flattened and joined before laying out, so every copy is a node pointing
    // at one mesh rather than a copy of the geometry.
    await document.transform(dedup(), flatten(), join(), weld())
    blooms = tileInto(document, source.tile, item.footprint[0], item.footprint[1], item.height)
    if (blooms === 0) throw new Error('nothing to tile')
  } else {
    const fitted = fitToBox(document, item.footprint[0], item.footprint[1], item.height)
    scale = fitted.scale
    if (fitted.fill < FILLED_AXIS && source.looseFit !== true) {
      const read = fitted.shares.map((share) => `${(share * 100).toFixed(0)}%`).join(' × ')
      throw new Error(`fills ${read} of its box — too small in too many directions for this row`)
    }
  }

  const longest = Math.max(item.footprint[0], item.footprint[1], item.height)
  const side = textureSide(source.tile ? source.tile.bloom : longest)
  // One bloom's worth of triangles when tiled, because the budget is for the
  // whole piece and the mesh is about to be drawn hundreds of times.
  const budget = source.tile ? Math.max(400, Math.round(TARGET_TRIS / Math.max(1, blooms / 8))) : TARGET_TRIS
  const ratio = fromTris > budget ? budget / fromTris : 1
  await document.transform(
    dedup(),
    ...(source.tile ? [] : [flatten(), join()]),
    weld(),
    // A one per cent error bound rather than the near-lossless default: these
    // are seen from across a room, and at 0.2% the simplifier gives up less
    // than half way to the target on a scanned plant and the file stays huge.
    ...(ratio < 1 ? [simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.01 })] : []),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [side, side] }),
    prune(),
    meshopt({ encoder: MeshoptEncoder }),
  )

  const binary = await io.writeBinary(document)
  mkdirSync(OUT, { recursive: true })
  writeFileSync(path.join(OUT, `${slug}.glb`), binary)
  return {
    slug,
    asset: source.tile ? `${source.assetId} ×${blooms}` : source.assetId,
    fromBytes,
    toBytes: binary.byteLength,
    fromTris,
    toTris: triangles(document),
    scale,
    note: binary.byteLength > MAX_BYTES ? 'OVER BUDGET' : '',
  }
}

async function main(): Promise<void> {
  const filter = process.argv.slice(2).filter((arg) => !arg.startsWith('-'))
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'prisma/decor-sources.json'), 'utf8')) as {
    sources: Record<string, Source>
  }
  await MeshoptEncoder.ready
  await MeshoptSimplifier.ready
  // The encoder belongs to the writer, not to the transform: the extension
  // instance that compresses the buffers on write is the IO's, and without
  // this it reaches for an encoder it has not got.
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder })

  const wanted = Object.entries(manifest.sources).filter(
    ([slug]) => filter.length === 0 || filter.some((needle) => slug.includes(needle)),
  )
  const done: Report[] = []
  const failed: { slug: string; why: string }[] = []
  const attribution: Record<string, unknown> = {}

  for (const [slug, source] of wanted) {
    process.stdout.write(`${slug} … `)
    try {
      const report = await ingest(slug, source, io)
      done.push(report)
      attribution[slug] = {
        license: source.license,
        authors: source.authors,
        source: source.source,
        sourceUrl: source.sourceUrl,
        assetId: source.assetId,
        downloadedAt: new Date().toISOString().slice(0, 10),
        sha256: createHash('sha256').update(readFileSync(path.join(OUT, `${slug}.glb`))).digest('hex'),
      }
      console.log(`${(report.toBytes / 1e6).toFixed(2)} MB, ${report.toTris} tris${report.note ? ` — ${report.note}` : ''}`)
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      failed.push({ slug, why })
      // Whatever an earlier run left behind is no longer true of this slug.
      rmSync(path.join(OUT, `${slug}.glb`), { force: true })
      console.log(`skipped — ${why}`)
    }
  }

  // Carried over for slugs this run did not look at, replaced for the ones it
  // did. A slug that was ingested once and fails now must lose its line as
  // well as its file, or the record claims a licence for a mesh that is gone.
  const file = path.join(ROOT, 'prisma/decor-attribution.json')
  const kept = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {}
  for (const [slug] of wanted) delete kept[slug]
  const merged = Object.fromEntries(Object.entries({ ...kept, ...attribution }).sort(([a], [b]) => a.localeCompare(b)))
  writeFileSync(file, `${JSON.stringify(merged, null, 2)}\n`)

  console.log(`\n${'slug'.padEnd(26)}${'asset'.padEnd(28)}${'MB'.padStart(14)}${'triangles'.padStart(20)}  fit`)
  for (const r of [...done].sort((a, b) => a.slug.localeCompare(b.slug))) {
    const mb = `${(r.fromBytes / 1e6).toFixed(2)}→${(r.toBytes / 1e6).toFixed(2)}`
    const tris = `${r.fromTris}→${r.toTris}`
    console.log(`${r.slug.padEnd(26)}${r.asset.padEnd(28)}${mb.padStart(14)}${tris.padStart(20)}  ×${r.scale.toFixed(3)}${r.note ? `  ${r.note}` : ''}`)
  }
  const bytes = done.reduce((sum, r) => sum + r.toBytes, 0)
  console.log(`\n${done.length} ingested, ${failed.length} skipped, ${(bytes / 1e6).toFixed(1)} MB total`)
  for (const f of failed) console.log(`  skipped ${f.slug}: ${f.why}`)
  const over = done.filter((r) => r.note)
  if (over.length > 0) console.log(`  over ${(MAX_BYTES / 1e6).toFixed(1)} MB: ${over.map((r) => r.slug).join(', ')}`)
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : error)
  process.exitCode = 1
})
