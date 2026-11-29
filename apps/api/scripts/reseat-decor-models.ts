import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'
import { DECOR_DEFAULTS } from '../src/decor/decor-defaults'

/**
 * Sits a mesh back down on the floor.
 *
 * The convention is origin on the floor at the footprint centre, and a
 * handful of the ingested meshes arrived with theirs elsewhere — a gate
 * buried 21 cm and an arch 19 cm, which in a room reads as a bug in the
 * placement code rather than in the asset. Every node in the scene is shifted
 * by the same amount, so nothing moves relative to anything else; only the
 * floor line changes.
 *
 * Floor-mounted pieces only. A wall piece's height above the floor is carried
 * by its own geometry — a garland hangs where it hangs — and flattening those
 * to zero would drop them to the skirting.
 *
 *     npx tsx scripts/reseat-decor-models.ts [--dry]
 */

/** Below this a mesh is close enough to the floor for nobody to see it. */
const SLACK = 0.02

async function main(): Promise<void> {
  await MeshoptDecoder.ready
  await MeshoptEncoder.ready
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })
  const dir = path.resolve(process.cwd(), 'prisma/models')
  const dry = process.argv.includes('--dry')

  for (const item of DECOR_DEFAULTS) {
    if (!item.modelFile || item.mount !== 'floor') continue
    const file = path.join(dir, item.modelFile)
    const document = await io.readBinary(new Uint8Array(readFileSync(file)))

    let lowest = Infinity
    for (const node of document.getRoot().listNodes()) {
      const mesh = node.getMesh()
      if (!mesh) continue
      const matrix = node.getWorldMatrix()
      for (const primitive of mesh.listPrimitives()) {
        const position = primitive.getAttribute('POSITION')
        if (!position) continue
        for (let index = 0; index < position.getCount(); index++) {
          const point = position.getElement(index, [0, 0, 0]) as number[]
          const y =
            (matrix[1] as number) * (point[0] as number) +
            (matrix[5] as number) * (point[1] as number) +
            (matrix[9] as number) * (point[2] as number) +
            (matrix[13] as number)
          if (y < lowest) lowest = y
        }
      }
    }
    if (!Number.isFinite(lowest) || Math.abs(lowest) <= SLACK) continue

    // Every root node moves together, so the model is unchanged except for
    // where its floor is.
    for (const scene of document.getRoot().listScenes()) {
      for (const node of scene.listChildren()) {
        const [x, y, z] = node.getTranslation()
        node.setTranslation([x, y - lowest, z])
      }
    }
    console.log(`${item.id}: base was ${lowest.toFixed(3)} m, now 0`)
    if (!dry) writeFileSync(file, Buffer.from(await io.writeBinary(document)))
  }
}

void main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
