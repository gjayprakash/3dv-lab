import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
import { DECOR_DEFAULTS } from '../src/decor/decor-defaults'

/**
 * Checks every shipped mesh against the size the catalogue says it is.
 *
 * The convention, from `generate-models.mjs`: real metres, Y-up, origin on
 * the floor at the footprint centre. A mesh that disagrees is not obviously
 * broken in a viewer — it is broken in a room, where a chair the size of a
 * table or a table sunk into the floor looks like a bug in the placement
 * code rather than in the asset.
 *
 *     npx tsx scripts/audit-decor-scale.ts
 */

/** How far a mesh may differ from its declared size before it is reported. */
const TOLERANCE = 0.15
/** How far off the floor a mesh's base may sit, in metres. */
const FLOOR_SLACK = 0.02

interface Row {
  readonly id: string
  readonly declared: readonly [number, number, number]
  readonly measured: readonly [number, number, number]
  readonly minY: number
  readonly bytes: number
  readonly worst: number
  readonly notes: readonly string[]
}

async function main(): Promise<void> {
  // The decoder compiles its wasm lazily; reading a meshopt-compressed file
  // before it is ready fails somewhere deep inside it.
  await MeshoptDecoder.ready
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
  const dir = path.resolve(process.cwd(), 'prisma/models')

  const rows: Row[] = []
  let bytes = 0
  for (const item of DECOR_DEFAULTS) {
    if (!item.modelFile) continue
    const file = path.join(dir, item.modelFile)
    const size = statSync(file).size
    bytes += size
    const document = await io.readBinary(new Uint8Array(readFileSync(file)))

    // The scene's own bounds, with every node's transform applied.
    let lo = [Infinity, Infinity, Infinity]
    let hi = [-Infinity, -Infinity, -Infinity]
    for (const node of document.getRoot().listNodes()) {
      const mesh = node.getMesh()
      if (!mesh) continue
      const matrix = node.getWorldMatrix()
      for (const primitive of mesh.listPrimitives()) {
        const position = primitive.getAttribute('POSITION')
        if (!position) continue
        for (let index = 0; index < position.getCount(); index++) {
          const point = position.getElement(index, [0, 0, 0]) as number[]
          const x = point[0] as number
          const y = point[1] as number
          const z = point[2] as number
          const wx = (matrix[0] as number) * x + (matrix[4] as number) * y + (matrix[8] as number) * z + (matrix[12] as number)
          const wy = (matrix[1] as number) * x + (matrix[5] as number) * y + (matrix[9] as number) * z + (matrix[13] as number)
          const wz = (matrix[2] as number) * x + (matrix[6] as number) * y + (matrix[10] as number) * z + (matrix[14] as number)
          lo = [Math.min(lo[0] as number, wx), Math.min(lo[1] as number, wy), Math.min(lo[2] as number, wz)]
          hi = [Math.max(hi[0] as number, wx), Math.max(hi[1] as number, wy), Math.max(hi[2] as number, wz)]
        }
      }
    }
    if (!Number.isFinite(lo[0])) continue

    const measured: [number, number, number] = [
      (hi[0] as number) - (lo[0] as number),
      (hi[1] as number) - (lo[1] as number),
      (hi[2] as number) - (lo[2] as number),
    ]
    const declared: [number, number, number] = [item.footprint[0], item.height, item.footprint[1]]
    const off = (a: number, b: number): number => (b <= 0 ? 0 : Math.abs(a - b) / b)
    const worst = Math.max(off(measured[0], declared[0]), off(measured[1], declared[1]), off(measured[2], declared[2]))

    const notes: string[] = []
    if (worst > TOLERANCE) notes.push(`${Math.round(worst * 100)}% off its declared size`)
    if (Math.abs(lo[1] as number) > FLOOR_SLACK) notes.push(`base at y=${(lo[1] as number).toFixed(3)}`)
    rows.push({ id: item.id, declared, measured, minY: lo[1] as number, bytes: size, worst, notes })
  }

  // `--json` emits the measurements for the fix-up to read; the table is for
  // a person.
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(rows.map((row) => ({ id: row.id, measured: row.measured, minY: row.minY }))))
    return
  }

  const bad = rows.filter((row) => row.notes.length > 0).sort((a, b) => b.worst - a.worst)
  console.log(`${rows.length} meshes, ${(bytes / 1048576).toFixed(2)} MB total, ${bad.length} to look at\n`)
  const cell = (value: number): string => value.toFixed(2).padStart(6)
  console.log('id                              declared w×h×d        measured w×h×d        minY    notes')
  for (const row of bad) {
    console.log(
      `${row.id.padEnd(30)} ${cell(row.declared[0])}${cell(row.declared[1])}${cell(row.declared[2])}  ` +
        `${cell(row.measured[0])}${cell(row.measured[1])}${cell(row.measured[2])}  ` +
        `${row.minY.toFixed(3).padStart(6)}  ${row.notes.join('; ')}`,
    )
  }
}

void main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
