import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { ArrowLeft, Box, LoaderCircle, TriangleAlert } from 'lucide-react'
import type { CreateDecorMeta, DecorCategory, DecorDefinition, DecorSlotDefinition, MountSurface } from '@venue/shared'
import { DECOR_CATEGORIES, DECOR_THUMBNAIL_MAX_BYTES, MOUNT_SURFACES, STANDARD_SLOTS } from '@venue/shared'
import { apiErrorMessage } from '../../api/client'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'
import { MOUNT_LABEL } from '../../utils/decorCatalog'
import {
  TRIANGLE_WARNING,
  baseScaleFor,
  disposeModel,
  followSize,
  isGlbHeader,
  measureModel,
  partsOf,
  rememberColors,
  roundMetres,
} from '../../utils/decorUpload'
import { ModelPreview, SlotMapper, fullSlots } from './DecorSlotMapper'
import type { NodeSlots, PreviewModel } from './DecorSlotMapper'
import { FileDropzone } from './FileDropzone'
import { Modal } from './Modal'

export interface DecorUploadModalProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly onUploaded: (item: DecorDefinition) => void
}

/** A model the browser has read and measured, waiting for its name, real size and colours. */
interface Parsed extends PreviewModel {
  readonly file: File
}

type Step = 'details' | 'colours'

const GLB_TYPE = 'model/gltf-binary'
const AXES: readonly { readonly axis: 0 | 1 | 2; readonly label: string }[] = [
  { axis: 0, label: 'Width' },
  { axis: 2, label: 'Depth' },
  { axis: 1, label: 'Height' },
]

/** "velvet-sofa_v2.glb" -> "Velvet sofa v2" */
function nameFromFile(fileName: string): string {
  const stem = fileName.replace(/\.glb$/i, '').replace(/[-_]+/g, ' ').trim()
  return stem ? stem.charAt(0).toUpperCase() + stem.slice(1) : 'Object'
}

/** Reads and parses a `.glb` in the browser; rejects with a sentence for anything that is not one. */
async function parseGlb(file: File): Promise<Parsed> {
  if (!file.name.toLowerCase().endsWith('.glb')) throw new Error('That file is not a .glb. Export the model as a glTF binary.')
  const bytes = await file.arrayBuffer()
  if (!isGlbHeader(bytes)) throw new Error('That file is not a glTF binary, whatever its name says.')
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    new GLTFLoader().parse(bytes, '', resolve, (cause) => reject(cause instanceof Error ? cause : new Error('The model could not be read.')))
  })
  const measure = measureModel(gltf.scene)
  if (measure.triangles === 0) throw new Error('The model has no geometry to show.')
  return { file, scene: gltf.scene, measure, fileColors: rememberColors(gltf.scene) }
}

/**
 * Adds one of the user's own models to the catalogue, in two steps.
 *
 * The `.glb` is parsed here, in the browser, before anything is sent. Details
 * first: the user sees the model turning, is told how heavy it is, and states
 * its real size in metres so a model exported in centimetres or inches lands
 * at the right scale. Then colours: which of the model's parts take which
 * slot, painted live by the studio's own painter, so the swatches and the
 * mood board palette work on this piece as they do on a built-in one. The
 * thumbnail is the preview as it stands at submit. The server checks the
 * bytes again and owns the cap on items.
 */
export function DecorUploadModal({ open, onClose, onUploaded }: DecorUploadModalProps): React.JSX.Element | null {
  const uploading = useDecorCatalogStore((state) => state.uploading)
  const upload = useDecorCatalogStore((state) => state.upload)

  const [reading, setReading] = useState(false)
  const [parsed, setParsed] = useState<Parsed | null>(null)
  const [step, setStep] = useState<Step>('details')
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [category, setCategory] = useState<DecorCategory>('other')
  const [mount, setMount] = useState<MountSurface>('floor')
  /** Real size in metres along x, y, z; the fields are its rounded view. */
  const [size, setSize] = useState<readonly [number, number, number]>([1, 1, 1])
  const [fields, setFields] = useState<readonly [string, string, string]>(['1', '1', '1'])
  const [slots, setSlots] = useState<DecorSlotDefinition[]>([...STANDARD_SLOTS])
  const [nodeSlots, setNodeSlots] = useState<NodeSlots>({})
  const renderer = useRef<THREE.WebGLRenderer | null>(null)
  const parts = useMemo(() => (parsed ? partsOf(parsed.scene) : []), [parsed])

  const reset = (): void => {
    if (parsed) disposeModel(parsed.scene)
    setParsed(null)
    setStep('details')
    setError(null)
    setReading(false)
    setSlots([...STANDARD_SLOTS])
    setNodeSlots({})
  }

  // A closed modal holds no model: the GPU memory goes with it.
  useEffect(() => {
    if (open) return
    setParsed((current) => {
      if (current) disposeModel(current.scene)
      return null
    })
    setStep('details')
    setError(null)
    setSlots([...STANDARD_SLOTS])
    setNodeSlots({})
  }, [open])

  if (!open) return null

  const onFile = async (file: File): Promise<void> => {
    reset()
    setReading(true)
    try {
      const next = await parseGlb(file)
      setParsed(next)
      setName(nameFromFile(file.name))
      // Pre-filled with the model's own units, which is right when it was exported in metres.
      const native = next.measure.size
      setSize(native)
      setFields([String(roundMetres(native[0])), String(roundMetres(native[1])), String(roundMetres(native[2]))])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The model could not be read.')
    } finally {
      setReading(false)
    }
  }

  const onSizeChange = (axis: 0 | 1 | 2, raw: string): void => {
    if (!parsed) return
    const metres = Number(raw)
    const followed = Number.isFinite(metres) && metres > 0 ? followSize(parsed.measure.size, axis, metres) : null
    if (followed) setSize(followed)
    setFields((current) => {
      const next: [string, string, string] = [current[0], current[1], current[2]]
      for (const other of [0, 1, 2] as const) {
        next[other] = other === axis ? raw : followed ? String(roundMetres(followed[other])) : current[other]
      }
      return next
    })
  }

  const thumbnail = (): Promise<Blob | null> =>
    new Promise((resolve) => {
      const canvas = renderer.current?.domElement
      if (!canvas) return resolve(null)
      canvas.toBlob((blob) => resolve(blob && blob.size <= DECOR_THUMBNAIL_MAX_BYTES ? blob : null), 'image/png')
    })

  const detailsValid = parsed !== null && name.trim() !== '' && size.every((value) => value > 0)

  const onSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (!parsed || uploading) return
    // Enter in a details field means "next", never "upload without choosing colours".
    if (step === 'details') {
      if (!detailsValid) setError('Give the object a name and a real width, depth and height in metres.')
      else {
        setError(null)
        setStep('colours')
      }
      return
    }
    setError(null)
    const [width, height, depth] = size
    // A blank label falls back to the slot's standard name rather than failing on the server.
    const cleanSlots = fullSlots(slots).map((slot, index) => ({ ...slot, label: slot.label.trim() || STANDARD_SLOTS[index]?.label || slot.id }))
    const meta: CreateDecorMeta = {
      name: name.trim(),
      category,
      mount,
      footprint: [roundMetres(width), roundMetres(depth)],
      height: roundMetres(height),
      emitsLight: category === 'lighting',
      baseScale: baseScaleFor(width, parsed.measure.size[0]),
      slots: cleanSlots,
      ...(Object.keys(nodeSlots).length > 0 ? { nodeSlots } : {}),
    }
    const form = new FormData()
    // Browsers do not agree on a type for .glb; the server insists on this one.
    form.append('model', new File([parsed.file], parsed.file.name, { type: GLB_TYPE }))
    const picture = await thumbnail()
    if (picture) form.append('thumbnail', picture, 'thumbnail.png')
    form.append('meta', JSON.stringify(meta))
    try {
      const created = await upload(form)
      onUploaded(created)
      reset()
      onClose()
    } catch (cause) {
      setError(apiErrorMessage(cause))
    }
  }

  const heavy = parsed ? parsed.measure.triangles > TRIANGLE_WARNING : false
  const fieldClass =
    'w-full rounded-md border border-ink-600 bg-ink-950 px-2 py-1.5 text-[12.5px] text-slate-100 outline-none focus:border-amber-400'

  const footer = (
    <>
      {parsed ? (
        <span className="text-[11.5px] text-slate-500">
          Step {step === 'details' ? 1 : 2} of 2 · {step === 'details' ? 'Details' : 'Colours'}
        </span>
      ) : null}
      <span className="flex-1" />
      {step === 'colours' ? (
        <button
          type="button"
          onClick={() => setStep('details')}
          className="flex items-center gap-1.5 rounded-lg border border-ink-700 px-3.5 py-1.5 text-[12.5px] text-slate-300 hover:border-slate-500"
        >
          <ArrowLeft size={13} /> Back
        </button>
      ) : (
        <button type="button" onClick={onClose} className="rounded-lg border border-ink-700 px-3.5 py-1.5 text-[12.5px] text-slate-300 hover:border-slate-500">
          Cancel
        </button>
      )}
      {step === 'details' ? (
        <button
          type="submit"
          disabled={!detailsValid}
          className="rounded-lg bg-amber-400 px-3.5 py-1.5 text-[12.5px] font-semibold text-ink-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Next: colours
        </button>
      ) : (
        <button
          type="submit"
          disabled={uploading}
          className="flex items-center gap-2 rounded-lg bg-amber-400 px-3.5 py-1.5 text-[12.5px] font-semibold text-ink-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {uploading ? <LoaderCircle size={14} className="animate-spin" /> : null}
          {uploading ? 'Uploading…' : 'Add to my library'}
        </button>
      )}
    </>
  )

  return (
    <Modal
      open={open}
      onClose={onClose}
      Icon={Box}
      title="Upload an object"
      subtitle="A glTF binary (.glb), up to 25 MB. It joins your library and can be placed in any venue."
      onSubmit={(event) => void onSubmit(event)}
      footer={footer}
    >
      {!parsed ? (
        <FileDropzone
          accept="model/gltf-binary,.glb"
          busy={reading}
          label="Drop a .glb model, or click to browse"
          busyLabel="Reading model…"
          hint="Exported from Blender, SketchUp or any glTF tool. Textures must be embedded in the file."
          onFile={onFile}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-2">
            <ModelPreview
              model={parsed}
              slots={slots}
              nodeSlots={nodeSlots}
              onRenderer={(gl) => {
                renderer.current = gl
              }}
            />
            <p className="text-[11px] text-slate-500">
              {parsed.file.name} · {(parsed.file.size / 1024 / 1024).toFixed(2)} MB ·{' '}
              {parsed.measure.triangles.toLocaleString()} triangles
              <br />
              Native size {parsed.measure.size.map((value) => value.toFixed(2)).join(' × ')} (x · y · z)
            </p>
            {heavy ? (
              <p className="flex items-start gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-[11.5px] text-amber-200">
                <TriangleAlert size={14} className="mt-px shrink-0" />
                Over {TRIANGLE_WARNING.toLocaleString()} triangles. It will place, but a room full of these will be slow; a decimated export renders the same at a glance.
              </p>
            ) : null}
            <button type="button" onClick={reset} className="self-start text-[12px] text-slate-400 transition hover:text-slate-200">
              Choose a different file
            </button>
          </div>

          {step === 'details' ? (
            <div className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-[11.5px] text-slate-400">
                Name
                <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required className={fieldClass} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 text-[11.5px] text-slate-400">
                  Category
                  <select value={category} onChange={(event) => setCategory(event.target.value as DecorCategory)} className={fieldClass}>
                    {DECOR_CATEGORIES.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[11.5px] text-slate-400">
                  Sits on
                  <select value={mount} onChange={(event) => setMount(event.target.value as MountSurface)} className={fieldClass}>
                    {MOUNT_SURFACES.map((surface) => (
                      <option key={surface} value={surface}>
                        {MOUNT_LABEL[surface]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <fieldset className="flex flex-col gap-1.5">
                <legend className="text-[11.5px] text-slate-400">Real size, in metres</legend>
                <div className="grid grid-cols-3 gap-2">
                  {AXES.map(({ axis, label }) => (
                    <label key={axis} className="flex flex-col gap-1 text-[10.5px] text-slate-500">
                      {label}
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0.01}
                        max={50}
                        // Three decimals, the same as the fields are filled in with; a coarser step makes the browser refuse its own values.
                        step={0.001}
                        value={fields[axis]}
                        onChange={(event) => onSizeChange(axis, event.target.value)}
                        required
                        className={fieldClass}
                      />
                    </label>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500">
                  Change one and the others follow; the model keeps its proportions. Scale to metres:{' '}
                  {baseScaleFor(size[0], parsed.measure.size[0]).toPrecision(3)}×
                </p>
              </fieldset>
            </div>
          ) : (
            <SlotMapper parts={parts} slots={slots} nodeSlots={nodeSlots} onSlotsChange={setSlots} onNodeSlotsChange={setNodeSlots} />
          )}
        </div>
      )}

      {error ? (
        <p className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
          <TriangleAlert size={14} className="mt-px shrink-0" /> {error}
        </p>
      ) : null}
    </Modal>
  )
}
