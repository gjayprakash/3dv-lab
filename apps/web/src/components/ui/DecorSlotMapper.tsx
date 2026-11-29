import { useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { Canvas, useFrame } from '@react-three/fiber'
import { Image } from 'lucide-react'
import type { DecorSlotDefinition, DecorSlotId } from '@venue/shared'
import { STANDARD_SLOTS } from '@venue/shared'
import { colorsFromSlots } from '../../utils/decorCatalog'
import { restoreColors } from '../../utils/decorUpload'
import type { FileColors, ModelMeasure, ModelPart } from '../../utils/decorUpload'
import { useDecorSlots } from '../venue/useDecorSlots'

/** A model the browser holds for previewing: parsed, measured, and remembering the colours it came with. */
export interface PreviewModel {
  readonly scene: THREE.Group
  readonly measure: ModelMeasure
  readonly fileColors: FileColors
}

export type NodeSlots = Readonly<Record<string, DecorSlotId>>

/** The three slots in their fixed order, taking labels and colours from `slots` where it names them. */
export function fullSlots(slots: readonly DecorSlotDefinition[]): DecorSlotDefinition[] {
  return STANDARD_SLOTS.map((standard) => slots.find((slot) => slot.id === standard.id) ?? standard)
}

/**
 * The model as the studio will paint it. The slot painter is the studio's
 * own hook, so what the user sees here is what a placement will show; the
 * layout effect before it, declared first so it runs first, gives parts taken
 * out of a slot their file colours back — the painter only ever paints what
 * is mapped.
 */
function Painted({ model, slots, nodeSlots }: { readonly model: PreviewModel; readonly slots: readonly DecorSlotDefinition[]; readonly nodeSlots: NodeSlots }): React.JSX.Element {
  const ref = useRef<THREE.Group>(null)
  const colors = useMemo(() => colorsFromSlots(slots), [slots])
  const mapped = useMemo(() => new Set(Object.keys(nodeSlots)), [nodeSlots])
  useLayoutEffect(() => {
    restoreColors(model.scene, model.fileColors, mapped)
  }, [model, mapped, colors])
  useDecorSlots(ref, colors, nodeSlots)
  return (
    <group ref={ref}>
      <primitive object={model.scene} />
    </group>
  )
}

/** Framed to a fixed size and turning slowly, whatever the model's native units. */
function Turntable({ model, children }: { readonly model: PreviewModel; readonly children: React.ReactNode }): React.JSX.Element {
  const group = useRef<THREE.Group>(null)
  useFrame((_, delta) => {
    if (group.current) group.current.rotation.y += delta * 0.6
  })
  const { size, center } = model.measure
  const fit = 1.7 / Math.max(size[0], size[1], size[2], 1e-6)
  return (
    <group ref={group}>
      <group scale={fit} position={[-center[0] * fit, -center[1] * fit, -center[2] * fit]}>
        {children}
      </group>
    </group>
  )
}

/**
 * The turning preview, lit and painted by slot. `onRenderer` hands out the
 * renderer so a caller can read the canvas as an image — the upload's
 * thumbnail is this view at submit, colours included.
 */
export function ModelPreview({
  model,
  slots,
  nodeSlots,
  onRenderer,
}: {
  readonly model: PreviewModel
  readonly slots: readonly DecorSlotDefinition[]
  readonly nodeSlots: NodeSlots
  readonly onRenderer?: (renderer: THREE.WebGLRenderer) => void
}): React.JSX.Element {
  return (
    <div className="relative aspect-square overflow-hidden rounded-xl border border-ink-700 bg-ink-950">
      <Canvas
        dpr={[1, 1.5]}
        camera={{ position: [2.4, 1.7, 2.6], fov: 32 }}
        // The buffer is kept between frames so the thumbnail can be read off it at submit.
        gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true }}
        onCreated={({ gl }) => onRenderer?.(gl)}
      >
        <hemisphereLight args={['#fff5e6', '#3a2f26', 0.9]} />
        <directionalLight position={[3, 5, 2]} intensity={1.6} />
        <directionalLight position={[-3, 2, -2]} intensity={0.5} />
        <Turntable model={model}>
          <Painted model={model} slots={slots} nodeSlots={nodeSlots} />
        </Turntable>
      </Canvas>
    </div>
  )
}

const fieldClass = 'rounded-md border border-ink-600 bg-ink-950 px-2 py-1.5 text-[12px] text-slate-100 outline-none focus:border-amber-400'

/**
 * The Colours step: which parts of the model take which slot, and what each
 * slot is called and starts as. A part left on "None" keeps the colours it
 * came with, in the studio as here. The result is the item's `slots` and
 * `nodeSlots`, which is all the studio's painter reads.
 */
export function SlotMapper({
  parts,
  slots,
  nodeSlots,
  onSlotsChange,
  onNodeSlotsChange,
}: {
  readonly parts: readonly ModelPart[]
  readonly slots: readonly DecorSlotDefinition[]
  readonly nodeSlots: NodeSlots
  readonly onSlotsChange: (slots: DecorSlotDefinition[]) => void
  readonly onNodeSlotsChange: (nodeSlots: NodeSlots) => void
}): React.JSX.Element {
  const full = fullSlots(slots)
  const counts = new Map<DecorSlotId, number>()
  for (const slot of Object.values(nodeSlots)) counts.set(slot, (counts.get(slot) ?? 0) + 1)

  const setSlot = (id: DecorSlotId, patch: Partial<DecorSlotDefinition>): void => onSlotsChange(full.map((slot) => (slot.id === id ? { ...slot, ...patch } : slot)))

  const assign = (part: string, slot: DecorSlotId | ''): void => {
    const next: Record<string, DecorSlotId> = { ...nodeSlots }
    if (slot === '') delete next[part]
    else next[part] = slot
    onNodeSlotsChange(next)
  }

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="text-[11.5px] text-slate-400">Colour slots</legend>
        <div className="flex flex-col gap-1.5">
          {full.map((slot) => (
            <div key={slot.id} className="flex items-center gap-2">
              <input
                type="color"
                aria-label={`${slot.label} default colour`}
                value={slot.defaultColor}
                onChange={(event) => setSlot(slot.id, { defaultColor: event.target.value })}
                className="h-7 w-7 shrink-0 cursor-pointer rounded-md border border-ink-600 bg-ink-950 p-0.5"
              />
              <input
                aria-label={`${slot.label} label`}
                value={slot.label}
                maxLength={40}
                onChange={(event) => setSlot(slot.id, { label: event.target.value })}
                className={`min-w-0 flex-1 ${fieldClass}`}
              />
              <span className="w-14 shrink-0 text-right text-[10.5px] text-slate-500">
                {counts.get(slot.id) ?? 0} {counts.get(slot.id) === 1 ? 'part' : 'parts'}
              </span>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-slate-500">These are the swatches the studio shows for this object, and what the mood board palette recolours.</p>
      </fieldset>

      <fieldset className="flex min-h-0 flex-col gap-1.5">
        <legend className="text-[11.5px] text-slate-400">
          Parts <span className="text-slate-600">· {parts.length}</span>
        </legend>
        <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto pr-1">
          {parts.map((part) => (
            <li key={part.name} className="flex items-center gap-2 rounded-md border border-ink-700 bg-ink-950 px-2 py-1">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-[11.5px] text-slate-200">{part.name}</span>
                <span className="flex items-center gap-1.5 text-[10.5px] text-slate-500">
                  {part.triangles.toLocaleString()} tri{part.meshes > 1 ? ` · ${part.meshes} meshes` : ''}
                  {part.textured ? (
                    <span title="Painted with an image; a slot colour tints it rather than replacing it" className="flex items-center gap-0.5 text-amber-300/80">
                      <Image size={10} /> textured
                    </span>
                  ) : null}
                </span>
              </span>
              <select
                aria-label={`Slot for ${part.name}`}
                value={nodeSlots[part.name] ?? ''}
                onChange={(event) => assign(part.name, event.target.value as DecorSlotId | '')}
                className={`w-28 shrink-0 ${fieldClass}`}
              >
                <option value="">None</option>
                {full.map((slot) => (
                  <option key={slot.id} value={slot.id}>
                    {slot.label || slot.id}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
        <p className="text-[11px] text-slate-500">A part on None keeps the colours it came with. Textured parts are tinted, not repainted.</p>
      </fieldset>
    </div>
  )
}
