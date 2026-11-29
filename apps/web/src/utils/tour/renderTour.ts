import * as THREE from 'three'
import { ArrayBufferTarget, Muxer } from 'mp4-muxer'
import type { TourSpec } from './types'
import { frameCount, poseAt } from './player'
import { TOUR_ASPECT } from './director'

/**
 * Turning a tour into a file.
 *
 * Offline and frame-accurate: the loop advances by `1 / fps` regardless of how
 * long a frame took to draw, so the exported video runs at real speed on a
 * machine where the editor crawls. Recording the live canvas instead is what
 * made the previous attempt play back slowly — it captured wall-clock frames
 * from a renderer that could not keep up, so a minute of tour became several
 * minutes of video.
 *
 * Drawn by a second renderer on its own 1920x1080 canvas, sharing the scene
 * with the editor. The live canvas is never touched, so the user's viewport
 * keeps its size, its camera and its aspect while the file is being made.
 */

export const OUTPUT_WIDTH = 1920
export const OUTPUT_HEIGHT = 1080
const BITRATE = 10_000_000
/** A keyframe every two seconds: seekable, without bloating the file. */
const KEYFRAME_INTERVAL = 60
/** Frames the encoder may be behind before the loop waits for it. */
const QUEUE_LIMIT = 8
/** Interiors are close work; the default near plane clips a doorway. */
const NEAR_PLANE = 0.1
const FAR_PLANE = 1000
/** Shadow map for the export. Offline, so it can afford what the editor cannot. */
const EXPORT_SHADOW_MAP = 4096

/**
 * Codecs in order of preference.
 *
 * High 4.0 first because it is the best quality every mainstream player opens.
 * The levels matter as much as the profiles: `avc1.42E01E` is Baseline *3.0*,
 * which tops out well below 1080p and is refused at this size even where
 * Baseline itself is fine — so the step down keeps the level and drops only the
 * profile.
 */
const CODECS: readonly string[] = ['avc1.640028', 'avc1.4D4028', 'avc1.42E028']

export interface TourRenderProgress {
  readonly frame: number
  readonly total: number
  /** True while the render is waiting for the tab to come back to the front. */
  readonly waitingForTab: boolean
}

export interface TourRenderResult {
  readonly blob: Blob
  readonly extension: 'mp4' | 'webm'
  readonly frames: number
  /** True when the browser could not make an MP4 and the caller must say so. */
  readonly fellBack: boolean
}

export interface TourRenderOptions {
  readonly spec: TourSpec
  readonly scene: THREE.Scene
  readonly onProgress?: (progress: TourRenderProgress) => void
  readonly signal?: AbortSignal
}

/** Swappable, so a server-side renderer can take over without the director noticing. */
export interface TourRenderer {
  readonly renderTour: (options: TourRenderOptions) => Promise<TourRenderResult>
}

/** The first codec this browser will actually take at output size, or null for none. */
export async function pickCodec(
  width = OUTPUT_WIDTH,
  height = OUTPUT_HEIGHT,
  framerate = 30,
): Promise<string | null> {
  if (typeof VideoEncoder === 'undefined') return null
  for (const codec of CODECS) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec, width, height, bitrate: BITRATE, framerate,
        hardwareAcceleration: 'prefer-hardware', latencyMode: 'quality',
      })
      if (support.supported) return codec
    } catch {
      // An unknown codec string throws rather than answering false.
    }
  }
  return null
}

/**
 * Holds the render while the tab is in the background.
 *
 * A hidden tab has its WebGL throttled, and frames drawn in one come out black
 * — a ninety-second tour backgrounded halfway through saves as a black file
 * that took twice as long to make. Nothing about an offline render needs the
 * tab to be visible in principle, but the browser does not agree, so the loop
 * waits rather than filming the dark.
 */
function whileVisible(signal?: AbortSignal): Promise<void> {
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return Promise.resolve()
  return new Promise((resolve) => {
    const done = (): void => {
      document.removeEventListener('visibilitychange', check)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const check = (): void => {
      if (document.visibilityState !== 'hidden') done()
    }
    document.addEventListener('visibilitychange', check)
    signal?.addEventListener('abort', done, { once: true })
  })
}

class Aborted extends Error {
  constructor() {
    super('The render was cancelled.')
    this.name = 'AbortError'
  }
}

/**
 * Lets the browser paint and handle input; a two-thousand-frame loop must not
 * lock the tab.
 *
 * Not `setTimeout(0)`: browsers clamp nested timeouts to about four
 * milliseconds, which on a loop this long is minutes of waiting for nothing. A
 * message port round-trip yields to the event loop without the clamp.
 */
const channel = typeof MessageChannel === 'undefined' ? null : new MessageChannel()
function yieldToBrowser(): Promise<void> {
  if (!channel) return new Promise((resolve) => setTimeout(resolve, 0))
  return new Promise((resolve) => {
    channel.port1.onmessage = () => resolve()
    channel.port2.postMessage(null)
  })
}

/**
 * Turns shadows up for the export and hands back the way to put them back.
 *
 * The editor's settings are tuned for a live frame budget. Nothing here is
 * watching a frame rate, so it can afford a sharper map — as long as the
 * viewport gets its own settings back afterwards, whatever happens.
 */
function raiseQuality(scene: THREE.Scene): () => void {
  const changed: { light: THREE.DirectionalLight; width: number; height: number }[] = []
  scene.traverse((object) => {
    const light = object as THREE.DirectionalLight
    if (!light.isDirectionalLight || !light.castShadow) return
    changed.push({ light, width: light.shadow.mapSize.width, height: light.shadow.mapSize.height })
    light.shadow.mapSize.set(EXPORT_SHADOW_MAP, EXPORT_SHADOW_MAP)
    light.shadow.map?.dispose()
    light.shadow.map = null
  })
  return () => {
    for (const { light, width, height } of changed) {
      light.shadow.mapSize.set(width, height)
      light.shadow.map?.dispose()
      light.shadow.map = null
    }
  }
}

/**
 * Draws the shadow map once and then leaves it alone.
 *
 * Nothing in the scene moves during a tour — only the camera does — so
 * redrawing a 4096² depth pass over every object on all two thousand frames is
 * the same picture computed two thousand times. Measured on a real venue it was
 * the difference between fourteen minutes and under one.
 */
function freezeShadows(renderer: THREE.WebGLRenderer): void {
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
}

/** Points a camera at a pose from the spec. */
export function applyPose(camera: THREE.PerspectiveCamera, spec: TourSpec, seconds: number): void {
  const pose = poseAt(spec, seconds)
  camera.position.set(pose.position[0], pose.position[1], pose.position[2])
  camera.fov = pose.fov
  camera.updateProjectionMatrix()
  camera.lookAt(pose.target[0], pose.target[1], pose.target[2])
}

/**
 * The browser-side renderer.
 *
 * Every resource it makes is closed in the `finally`, including on cancel: a
 * WebGL context, an encoder and a muxer all outlive a thrown exception unless
 * something tears them down.
 */
export const browserTourRenderer: TourRenderer = {
  async renderTour({ spec, scene, onProgress, signal }: TourRenderOptions): Promise<TourRenderResult> {
    const total = frameCount(spec)
    if (spec.shots.length === 0 || total <= 0) throw new Error('There is nothing to film yet.')

    const codec = await pickCodec(OUTPUT_WIDTH, OUTPUT_HEIGHT, spec.fps)
    if (codec === null) return renderWithMediaRecorder({ spec, scene, onProgress, signal })

    const canvas = document.createElement('canvas')
    canvas.width = OUTPUT_WIDTH
    canvas.height = OUTPUT_HEIGHT

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false })
    renderer.setSize(OUTPUT_WIDTH, OUTPUT_HEIGHT, false)
    renderer.setPixelRatio(1)
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.outputColorSpace = THREE.SRGBColorSpace

    const camera = new THREE.PerspectiveCamera(60, TOUR_ASPECT, NEAR_PLANE, FAR_PLANE)
    const restoreQuality = raiseQuality(scene)
    freezeShadows(renderer)

    const muxer = new Muxer({
      target: new ArrayBufferTarget(),
      video: { codec: 'avc', width: OUTPUT_WIDTH, height: OUTPUT_HEIGHT, frameRate: spec.fps },
      fastStart: 'in-memory',
    })
    let encoderError: Error | null = null
    const encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (cause) => { encoderError = cause instanceof Error ? cause : new Error(String(cause)) },
    })
    encoder.configure({
      codec, width: OUTPUT_WIDTH, height: OUTPUT_HEIGHT, bitrate: BITRATE, framerate: spec.fps,
      hardwareAcceleration: 'prefer-hardware', latencyMode: 'quality',
    })

    try {
      for (let frame = 0; frame < total; frame += 1) {
        if (signal?.aborted) throw new Aborted()
        if (encoderError) throw encoderError

        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          onProgress?.({ frame, total, waitingForTab: true })
          await whileVisible(signal)
          if (signal?.aborted) throw new Aborted()
        }

        applyPose(camera, spec, frame / spec.fps)
        renderer.render(scene, camera)

        // Backpressure: without this the queue grows unbounded and a
        // seventy-second tour runs the tab out of memory.
        while (encoder.encodeQueueSize > QUEUE_LIMIT) {
          if (signal?.aborted) throw new Aborted()
          await yieldToBrowser()
        }

        const picture = new VideoFrame(canvas, {
          timestamp: Math.round((frame / spec.fps) * 1e6),
          duration: Math.round(1e6 / spec.fps),
        })
        try {
          encoder.encode(picture, { keyFrame: frame % KEYFRAME_INTERVAL === 0 })
        } finally {
          // Every frame, always: a VideoFrame holds GPU memory until it is closed.
          picture.close()
        }

        onProgress?.({ frame: frame + 1, total, waitingForTab: false })
        // Often enough that the page stays alive, rarely enough not to halve
        // the throughput.
        if (frame % 4 === 3) await yieldToBrowser()
      }

      await encoder.flush()
      if (encoderError) throw encoderError
      muxer.finalize()

      const { buffer } = muxer.target
      if (!buffer || buffer.byteLength === 0) throw new Error('The recording came out empty.')
      return { blob: new Blob([buffer], { type: 'video/mp4' }), extension: 'mp4', frames: total, fellBack: false }
    } finally {
      restoreQuality()
      if (encoder.state !== 'closed') encoder.close()
      renderer.dispose()
      renderer.forceContextLoss()
    }
  },
}

/**
 * The last resort, for a browser with no `VideoEncoder`.
 *
 * Real time and WebM, which is exactly what this feature exists to avoid — but
 * a file the user can watch beats a button that does nothing, and the caller is
 * told so it can say which they got.
 */
async function renderWithMediaRecorder({ spec, scene, onProgress, signal }: TourRenderOptions): Promise<TourRenderResult> {
  const total = frameCount(spec)
  const canvas = document.createElement('canvas')
  canvas.width = OUTPUT_WIDTH
  canvas.height = OUTPUT_HEIGHT

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  renderer.setSize(OUTPUT_WIDTH, OUTPUT_HEIGHT, false)
  renderer.setPixelRatio(1)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.outputColorSpace = THREE.SRGBColorSpace
  const camera = new THREE.PerspectiveCamera(60, TOUR_ASPECT, NEAR_PLANE, FAR_PLANE)
  const restoreQuality = raiseQuality(scene)
  freezeShadows(renderer)

  const mime = ['video/webm;codecs=vp9', 'video/webm'].find((type) => MediaRecorder.isTypeSupported(type))
  if (!mime) {
    restoreQuality()
    renderer.dispose()
    throw new Error('This browser cannot export video.')
  }

  const stream = canvas.captureStream(0)
  const track = stream.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined
  const chunks: Blob[] = []
  const recorder = new MediaRecorder(stream, { mimeType: mime })
  recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data) }
  const finished = new Promise<void>((resolve) => { recorder.onstop = () => resolve() })
  recorder.start()

  try {
    for (let frame = 0; frame < total; frame += 1) {
      if (signal?.aborted) throw new Aborted()
      await whileVisible(signal)
      if (signal?.aborted) throw new Aborted()
      applyPose(camera, spec, frame / spec.fps)
      renderer.render(scene, camera)
      // A zero-fps stream advances only when told to, which is what keeps this
      // frame-accurate rather than wall-clock.
      track?.requestFrame?.()
      onProgress?.({ frame: frame + 1, total, waitingForTab: false })
      await yieldToBrowser()
    }
  } finally {
    if (recorder.state !== 'inactive') recorder.stop()
    await finished
    for (const each of stream.getTracks()) each.stop()
    restoreQuality()
    renderer.dispose()
    renderer.forceContextLoss()
  }

  return { blob: new Blob(chunks, { type: mime }), extension: 'webm', frames: total, fellBack: true }
}
