/**
 * Generates the furniture catalogue as glTF 2.0 binary (.glb) files.
 *
 * Every model is authored in real-world metres, Y-up, with its origin on the
 * floor at the footprint centre, so a model dropped at y=0 rests on the floor
 * and its dimensions are directly comparable to the extruded 2.8 m walls.
 *
 * Each model is a set of axis-aligned boxes. A single unit-cube mesh is shared
 * by every part; parts differ only by node translation/scale and material.
 * That keeps the files ~2 KB each and keeps `colliders="hull"` cheap.
 *
 * Run: node scripts/generate-models.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The API owns the default models now: the seed uploads them from here.
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'api', 'prisma', 'models')

/** Unit cube centred on the origin: 24 vertices (per-face normals), 36 indices. */
function unitCube() {
  /** @type {[number[], number[]][]} axis normal + the 4 corner signs of that face */
  const faces = [
    [[0, 0, 1], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]],
    [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
    [[1, 0, 0], [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]],
    [[-1, 0, 0], [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]],
    [[0, 1, 0], [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]],
    [[0, -1, 0], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]],
  ]
  const positions = []
  const normals = []
  const indices = []
  for (const [normal, corners] of faces) {
    const base = positions.length / 3
    for (const [x, y, z] of corners) {
      positions.push(x * 0.5, y * 0.5, z * 0.5)
      normals.push(...normal)
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  return { positions, normals, indices }
}

const CUBE = unitCube()
const POS_BYTES = CUBE.positions.length * 4
const NRM_BYTES = CUBE.normals.length * 4
const IDX_BYTES = CUBE.indices.length * 2

/** Shared binary payload: positions, then normals, then indices (all 4-byte aligned). */
function cubeBuffer() {
  const buf = Buffer.alloc(POS_BYTES + NRM_BYTES + IDX_BYTES)
  CUBE.positions.forEach((v, i) => buf.writeFloatLE(v, i * 4))
  CUBE.normals.forEach((v, i) => buf.writeFloatLE(v, POS_BYTES + i * 4))
  CUBE.indices.forEach((v, i) => buf.writeUInt16LE(v, POS_BYTES + NRM_BYTES + i * 2))
  return buf
}

function pad4(n) {
  return (4 - (n % 4)) % 4
}

/**
 * @param {{parts: {size: [number,number,number], at: [number,number,number], material: string}[]}} model
 * @param {Record<string, [number,number,number]>} palette
 */
function buildGlb(model, palette) {
  const used = [...new Set(model.parts.map((p) => p.material))]
  const bin = cubeBuffer()

  const gltf = {
    asset: { version: '2.0', generator: '3d-floorplan-builder/generate-models' },
    scene: 0,
    scenes: [{ nodes: model.parts.map((_, i) => i) }],
    // Nodes carry their material name. GLTFLoader copies node names onto the
    // Object3D it builds, which is what lets a catalogue entry bind a mesh to a
    // material slot by name (see `nodeSlots`). Unnamed nodes would leave the
    // theming system with nothing to match on.
    nodes: model.parts.map((part, index) => ({
      name: `${part.material}_${index}`,
      mesh: used.indexOf(part.material),
      translation: part.at,
      scale: part.size,
    })),
    // One mesh per material, all sharing the same cube accessors.
    meshes: used.map((name) => ({
      name,
      primitives: [
        { attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: used.indexOf(name) },
      ],
    })),
    materials: used.map((name) => ({
      name,
      doubleSided: false,
      pbrMetallicRoughness: {
        baseColorFactor: [...palette[name], 1],
        metallicFactor: name === 'metal' ? 0.9 : 0.0,
        roughnessFactor: name === 'metal' ? 0.35 : 0.85,
      },
    })),
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: CUBE.positions.length / 3,
        type: 'VEC3',
        min: [-0.5, -0.5, -0.5],
        max: [0.5, 0.5, 0.5],
      },
      { bufferView: 1, componentType: 5126, count: CUBE.normals.length / 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: CUBE.indices.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: POS_BYTES, target: 34962 },
      { buffer: 0, byteOffset: POS_BYTES, byteLength: NRM_BYTES, target: 34962 },
      { buffer: 0, byteOffset: POS_BYTES + NRM_BYTES, byteLength: IDX_BYTES, target: 34963 },
    ],
    buffers: [{ byteLength: bin.length }],
  }

  const json = Buffer.from(JSON.stringify(gltf), 'utf8')
  const jsonPad = Buffer.alloc(pad4(json.length), 0x20) // spaces
  const binPad = Buffer.alloc(pad4(bin.length), 0)
  const jsonChunk = Buffer.concat([json, jsonPad])
  const binChunk = Buffer.concat([bin, binPad])

  const header = Buffer.alloc(12)
  header.write('glTF', 0, 'ascii')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8)

  const jsonHeader = Buffer.alloc(8)
  jsonHeader.writeUInt32LE(jsonChunk.length, 0)
  jsonHeader.writeUInt32LE(0x4e4f534a, 4) // 'JSON'

  const binHeader = Buffer.alloc(8)
  binHeader.writeUInt32LE(binChunk.length, 0)
  binHeader.writeUInt32LE(0x004e4942, 4) // 'BIN\0'

  return Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk])
}

const PALETTE = {
  wood: [0.55, 0.37, 0.22],
  darkWood: [0.29, 0.19, 0.12],
  fabric: [0.35, 0.42, 0.52],
  cream: [0.88, 0.85, 0.79],
  metal: [0.62, 0.64, 0.67],
  white: [0.92, 0.92, 0.93],
}

/** box(width X, height Y, depth Z) centred at (x, y, z) where y is the box centre height. */
const box = (material, [w, h, d], [x, y, z]) => ({ material, size: [w, h, d], at: [x, y, z] })

const LEG = 0.07

/** Four legs inset from the footprint corners, running from the floor to `top`. */
function legs(material, w, d, top, thickness = LEG) {
  const ox = w / 2 - thickness
  const oz = d / 2 - thickness
  return [
    [ox, oz],
    [-ox, oz],
    [ox, -oz],
    [-ox, -oz],
  ].map(([x, z]) => box(material, [thickness, top, thickness], [x, top / 2, z]))
}

/** @type {Record<string, {parts: any[]}>} */
const MODELS = {
  // 0.72 m clearance under the top — comfortably crawlable at the 0.4 m crawl height.
  'dining-table': {
    parts: [
      box('wood', [1.6, 0.05, 0.9], [0, 0.745, 0]),
      ...legs('darkWood', 1.6, 0.9, 0.72),
    ],
  },
  'coffee-table': {
    parts: [
      box('wood', [1.1, 0.04, 0.6], [0, 0.4, 0]),
      ...legs('darkWood', 1.1, 0.6, 0.38, 0.05),
    ],
  },
  desk: {
    parts: [
      box('wood', [1.4, 0.04, 0.7], [0, 0.73, 0]),
      ...legs('metal', 1.4, 0.7, 0.71, 0.05),
      box('darkWood', [1.3, 0.3, 0.02], [0, 0.55, -0.33]),
    ],
  },
  chair: {
    parts: [
      box('fabric', [0.45, 0.06, 0.45], [0, 0.45, 0]),
      box('fabric', [0.45, 0.5, 0.06], [0, 0.73, -0.2]),
      ...legs('darkWood', 0.45, 0.45, 0.42, 0.05),
    ],
  },
  sofa: {
    parts: [
      box('fabric', [2.0, 0.25, 0.85], [0, 0.35, 0]), // seat
      box('fabric', [2.0, 0.55, 0.2], [0, 0.55, -0.33]), // back
      box('fabric', [0.2, 0.3, 0.85], [0.9, 0.55, 0]), // arms
      box('fabric', [0.2, 0.3, 0.85], [-0.9, 0.55, 0]),
      box('darkWood', [1.9, 0.22, 0.75], [0, 0.11, 0]), // plinth
    ],
  },
  bed: {
    parts: [
      box('darkWood', [1.62, 0.3, 2.02], [0, 0.18, 0]), // base
      box('cream', [1.6, 0.22, 2.0], [0, 0.44, 0]), // mattress
      box('white', [1.4, 0.1, 0.45], [0, 0.6, -0.72]), // pillows
      box('darkWood', [1.62, 0.8, 0.06], [0, 0.4, -1.04]), // headboard
    ],
  },
  bookshelf: {
    parts: [
      box('wood', [0.04, 1.8, 0.3], [0.43, 0.9, 0]),
      box('wood', [0.04, 1.8, 0.3], [-0.43, 0.9, 0]),
      box('wood', [0.9, 0.03, 0.02], [0, 0.9, -0.14]),
      ...[0.02, 0.45, 0.9, 1.35, 1.78].map((y) => box('wood', [0.82, 0.03, 0.3], [0, y, 0])),
    ],
  },
  wardrobe: {
    parts: [
      box('wood', [1.2, 2.0, 0.6], [0, 1.0, -0.01]),
      box('metal', [0.03, 0.18, 0.03], [0.06, 1.05, 0.3]),
      box('metal', [0.03, 0.18, 0.03], [-0.06, 1.05, 0.3]),
    ],
  },
  nightstand: {
    parts: [
      box('wood', [0.45, 0.04, 0.4], [0, 0.53, 0]),
      box('wood', [0.41, 0.3, 0.38], [0, 0.35, 0]),
      ...legs('darkWood', 0.45, 0.4, 0.2, 0.04),
    ],
  },
  'floor-lamp': {
    parts: [
      box('metal', [0.28, 0.03, 0.28], [0, 0.015, 0]),
      box('metal', [0.04, 1.5, 0.04], [0, 0.75, 0]),
      box('cream', [0.34, 0.28, 0.34], [0, 1.62, 0]),
    ],
  },
}

mkdirSync(OUT_DIR, { recursive: true })
for (const [name, model] of Object.entries(MODELS)) {
  const glb = buildGlb(model, PALETTE)
  writeFileSync(join(OUT_DIR, `${name}.glb`), glb)
  console.log(`${name}.glb  ${glb.length} bytes  (${model.parts.length} parts)`)
}
