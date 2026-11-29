import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { anchorFor, cardRect, GAP_PX } from './toolbarAnchor'
import type { AnchorSide, ScreenRect, Size } from './toolbarAnchor'
import { localBoxOf, projectBox } from './screenBox'

const VIEW: Size = { width: 1280, height: 800 }
const CARD: Size = { width: 210, height: 34 }

function overlaps(a: ScreenRect, b: ScreenRect): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY
}

const rect = (minX: number, minY: number, maxX: number, maxY: number): ScreenRect => ({ minX, minY, maxX, maxY })

describe('choosing a side', () => {
  it('prefers the right of the object, vertically centred on it', () => {
    const object = rect(600, 380, 680, 420)
    const anchor = anchorFor(object, CARD, VIEW)
    expect(anchor.side).toBe('right')
    expect(anchor.x).toBe(680 + GAP_PX + CARD.width / 2)
    expect(anchor.y).toBe(400)
  })

  it('goes left when the right would run off the edge', () => {
    const anchor = anchorFor(rect(1100, 380, 1180, 420), CARD, VIEW)
    expect(anchor.side).toBe('left')
  })

  it('goes above when neither side has room', () => {
    // A wide, short object: no room either side, plenty of it overhead.
    const anchor = anchorFor(rect(120, 500, 1160, 560), CARD, VIEW)
    expect(anchor.side).toBe('above')
  })

  it('goes below when there is no room above either', () => {
    const anchor = anchorFor(rect(120, 20, 1160, 300), CARD, VIEW)
    expect(anchor.side).toBe('below')
  })

  it('pins to an edge with a leader when the object fills the view', () => {
    const anchor = anchorFor(rect(-200, -200, 1480, 1000), CARD, VIEW)
    expect(anchor.side).toBe('edge')
    expect(anchor.leader).toBe(true)
    // Still on screen, whatever it is next to.
    const box = cardRect(anchor.x, anchor.y, CARD)
    expect(box.minX).toBeGreaterThanOrEqual(0)
    expect(box.maxX).toBeLessThanOrEqual(VIEW.width)
    expect(box.minY).toBeGreaterThanOrEqual(0)
    expect(box.maxY).toBeLessThanOrEqual(VIEW.height)
  })
})

describe('hysteresis', () => {
  it('keeps a side that still fits, even once another would be preferred', () => {
    // Left of centre, so 'right' is the preference — but it was on the left.
    const object = rect(300, 380, 380, 420)
    expect(anchorFor(object, CARD, VIEW).side).toBe('right')
    expect(anchorFor(object, CARD, VIEW, 'left').side).toBe('left')
  })

  it('gives up a side only once it has actually stopped fitting', () => {
    // Left needs minX >= margin + gap + card width, so 236 px. Either side of it:
    expect(anchorFor(rect(260, 380, 340, 420), CARD, VIEW, 'left').side).toBe('left')
    expect(anchorFor(rect(220, 380, 300, 420), CARD, VIEW, 'left').side).toBe('right')
  })

  it('does not flip sides anywhere in a full orbit', () => {
    // Every frame of a circle, feeding each answer back in as the previous.
    let previous: AnchorSide | null = null
    const sides = new Set<AnchorSide>()
    for (let step = 0; step < 360; step++) {
      const angle = (step / 360) * Math.PI * 2
      const cx = 640 + Math.cos(angle) * 260
      const cy = 400 + Math.sin(angle) * 160
      const anchor = anchorFor(rect(cx - 40, cy - 30, cx + 40, cy + 30), CARD, VIEW, previous)
      sides.add(anchor.side)
      previous = anchor.side
    }
    // One side for the whole circle: 'right' never stops fitting on this path.
    expect([...sides]).toEqual(['right'])
  })
})

/**
 * The assertion the old anchor could not have passed.
 *
 * A real chair-sized, chandelier-sized and rug-sized box, projected through a
 * real camera at eye level, 45°, near-overhead and straight down, and the card
 * placed by the same code the viewport uses. In none of the twelve may the card
 * touch the object.
 */
describe('a box the camera is inside', () => {
  it('is reported as filling the viewport, not refused', () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(3, 0.02, 2))
    const group = new THREE.Group()
    group.add(mesh)
    group.updateMatrixWorld(true)
    const camera = new THREE.PerspectiveCamera(50, VIEW.width / VIEW.height, 0.1, 500)
    // Standing in the middle of the rug, looking along it.
    camera.position.set(0, 0, 0)
    camera.lookAt(5, 0, 0)
    camera.updateMatrixWorld(true)
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert()

    const screen = projectBox(localBoxOf(group), group.matrixWorld, camera, VIEW)
    expect(screen).toEqual({ minX: 0, minY: 0, maxX: VIEW.width, maxY: VIEW.height })
    // Which drives the placement into its edge-and-leader branch rather than
    // leaving the card wherever it happened to be.
    const anchor = anchorFor(screen as ScreenRect, CARD, VIEW)
    expect(anchor.side).toBe('edge')
    expect(anchor.leader).toBe(true)
  })

  it('refuses only a box entirely behind the lens', () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1))
    const group = new THREE.Group()
    group.add(mesh)
    group.position.set(0, 0, 10)
    group.updateMatrixWorld(true)
    const camera = new THREE.PerspectiveCamera(50, VIEW.width / VIEW.height, 0.1, 500)
    camera.position.set(0, 0, 0)
    camera.lookAt(0, 0, -5)
    camera.updateMatrixWorld(true)
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert()
    expect(projectBox(localBoxOf(group), group.matrixWorld, camera, VIEW)).toBeNull()
  })
})

describe('the card never covers the object', () => {
  const PIECES: readonly { name: string; size: [number, number, number]; at: [number, number, number] }[] = [
    { name: 'chair', size: [0.45, 0.9, 0.5], at: [0, 0.45, 0] },
    { name: 'chandelier', size: [0.9, 1.4, 0.9], at: [0, 2.6, 0] },
    { name: 'rug', size: [3, 0.02, 2], at: [0, 0.01, 0] },
  ]
  const ANGLES: readonly { name: string; from: [number, number, number] }[] = [
    { name: 'eye level', from: [6, 1.7, 6] },
    { name: '45 degrees', from: [6, 7, 6] },
    { name: 'near overhead', from: [1.5, 12, 1.5] },
    { name: 'straight down', from: [0, 14, 0] },
  ]

  for (const piece of PIECES) {
    for (const angle of ANGLES) {
      it(`${piece.name} from ${angle.name}`, () => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(...piece.size))
        const group = new THREE.Group()
        group.add(mesh)
        group.position.set(...piece.at)
        group.rotation.y = 0.7
        group.updateMatrixWorld(true)

        const camera = new THREE.PerspectiveCamera(50, VIEW.width / VIEW.height, 0.1, 500)
        camera.position.set(...angle.from)
        camera.lookAt(0, 0.8, 0)
        camera.updateMatrixWorld(true)
        camera.updateProjectionMatrix()
        camera.matrixWorldInverse.copy(camera.matrixWorld).invert()

        const screen = projectBox(localBoxOf(group), group.matrixWorld, camera, VIEW)
        expect(screen).not.toBeNull()
        if (!screen) return
        const anchor = anchorFor(screen, CARD, VIEW)
        expect(overlaps(cardRect(anchor.x, anchor.y, CARD), screen)).toBe(false)
      })
    }
  }
})
