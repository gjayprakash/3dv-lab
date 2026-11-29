import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { baseScaleFor, followSize, isGlbHeader, measureModel, partsOf, rememberColors, restoreColors, roundMetres } from './decorUpload'

function glbBytes(magic = 'glTF', length = 12): ArrayBuffer {
  const bytes = new Uint8Array(length)
  for (let index = 0; index < 4; index += 1) bytes[index] = magic.charCodeAt(index)
  return bytes.buffer
}

describe('isGlbHeader', () => {
  it('accepts the glTF magic with a full header', () => {
    expect(isGlbHeader(glbBytes())).toBe(true)
    expect(isGlbHeader(glbBytes('glTF', 4096))).toBe(true)
  })

  it('refuses other files and truncated headers', () => {
    expect(isGlbHeader(glbBytes('%PDF'))).toBe(false)
    expect(isGlbHeader(glbBytes('{"as'))).toBe(false)
    expect(isGlbHeader(glbBytes('glTF', 8))).toBe(false)
    expect(isGlbHeader(new ArrayBuffer(0))).toBe(false)
  })
})

describe('baseScaleFor', () => {
  it('brings a centimetre model to metres', () => {
    expect(baseScaleFor(1.8, 180)).toBeCloseTo(0.01)
  })

  it('leaves a model at native scale when there is no width to go by', () => {
    expect(baseScaleFor(1.8, 0)).toBe(1)
    expect(baseScaleFor(0, 180)).toBe(1)
    expect(baseScaleFor(1.8, Number.NaN)).toBe(1)
  })
})

describe('followSize', () => {
  it('scales the other two axes with the edited one', () => {
    expect(followSize([180, 90, 45], 0, 1.8)).toEqual([1.8, 0.9, 0.45])
    const [width, height, depth] = followSize([180, 90, 45], 1, 0.45)
    expect(width).toBeCloseTo(0.9)
    expect(height).toBeCloseTo(0.45)
    expect(depth).toBeCloseTo(0.225)
  })

  it('ignores an edit on an axis the model has no extent along', () => {
    expect(followSize([2, 0, 1], 1, 0.5)).toEqual([2, 0, 1])
    expect(followSize([2, 1, 1], 0, 0)).toEqual([2, 1, 1])
  })
})

describe('measureModel', () => {
  it('reads the bounds and counts triangles across indexed and plain meshes', () => {
    const root = new THREE.Group()
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 0.5))
    box.position.set(1, 0.5, 0)
    root.add(box)
    const plain = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2).toNonIndexed())
    plain.position.set(-1, 0.1, 0)
    root.add(plain)

    const measure = measureModel(root)
    expect(measure.size[0]).toBeCloseTo(3.1)
    expect(measure.size[1]).toBeCloseTo(1)
    expect(measure.size[2]).toBeCloseTo(0.5)
    expect(measure.center[0]).toBeCloseTo(0.45)
    // A box is 12 triangles whichever way its geometry is stored.
    expect(measure.triangles).toBe(24)
  })
})

describe('roundMetres', () => {
  it('keeps three decimals', () => {
    expect(roundMetres(0.4567)).toBe(0.457)
    expect(roundMetres(1.8)).toBe(1.8)
  })
})

/** A two-part model: a plain seat and a textured frame made of two meshes that share a name. */
function lantern(): { root: THREE.Group; seat: THREE.Mesh; frameA: THREE.Mesh; frameB: THREE.Mesh } {
  const root = new THREE.Group()
  const seat = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: '#112233' }))
  seat.name = 'Seat'
  const textured = new THREE.MeshStandardMaterial({ color: '#445566', map: new THREE.Texture() })
  const frameA = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), textured)
  frameA.name = 'Frame'
  const frameB = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), new THREE.MeshStandardMaterial({ color: '#778899' }))
  frameB.name = 'Frame'
  root.add(seat, frameA, frameB)
  return { root, seat, frameA, frameB }
}

describe('partsOf', () => {
  it('groups meshes by the name the studio paints by, counting triangles and noting textures', () => {
    const { root } = lantern()
    expect(partsOf(root)).toEqual([
      { name: 'Seat', meshes: 1, triangles: 12, textured: false },
      { name: 'Frame', meshes: 2, triangles: 24, textured: true },
    ])
  })
})

describe('rememberColors / restoreColors', () => {
  it('puts the file colours back on unmapped parts only, whatever material the mesh holds now', () => {
    const { root, seat, frameA, frameB } = lantern()
    const remembered = rememberColors(root)
    const paint = (mesh: THREE.Mesh, hex: string): void => {
      // The slot painter clones before painting; restoring must not care.
      const clone = (mesh.material as THREE.MeshStandardMaterial).clone()
      clone.color.set(hex)
      mesh.material = clone
    }
    paint(seat, '#ff0000')
    paint(frameA, '#ff0000')
    paint(frameB, '#ff0000')

    restoreColors(root, remembered, new Set(['Frame']))
    expect((seat.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('112233')
    expect((frameA.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('ff0000')
    expect((frameB.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('ff0000')

    restoreColors(root, remembered, new Set())
    expect((frameA.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('445566')
    expect((frameB.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('778899')
  })
})
