import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { LoaderCircle, Palette, TriangleAlert } from 'lucide-react'
import type { DecorDefinition, DecorSlotDefinition } from '@venue/shared'
import { STANDARD_SLOTS } from '@venue/shared'
import { apiErrorMessage } from '../../api/client'
import { useDecorCatalogStore } from '../../store/useDecorCatalogStore'
import { disposeModel, measureModel, partsOf, rememberColors } from '../../utils/decorUpload'
import { Modal } from './Modal'
import { ModelPreview, SlotMapper, fullSlots } from './DecorSlotMapper'
import type { NodeSlots, PreviewModel } from './DecorSlotMapper'

export interface DecorColorsModalProps {
  /** The upload whose colours are being edited; null keeps the modal closed. */
  readonly item: DecorDefinition | null
  readonly onClose: () => void
}

/** Fetches the model from the bucket and parses it, the way the studio does when it places the piece. */
function loadModel(url: string): Promise<PreviewModel> {
  return new Promise((resolve, reject) => {
    new GLTFLoader().load(
      url,
      (gltf) => {
        const scene: THREE.Group = gltf.scene
        resolve({ scene, measure: measureModel(scene), fileColors: rememberColors(scene) })
      },
      undefined,
      (cause) => reject(cause instanceof Error ? cause : new Error('The model could not be loaded.')),
    )
  })
}

/**
 * The Colours step again, for an object already in the library — the same
 * mapper on the same painter, saved with `PATCH`. Nothing else about the
 * object changes, and every placement of it takes the new mapping on its
 * next paint.
 */
export function DecorColorsModal({ item, onClose }: DecorColorsModalProps): React.JSX.Element | null {
  const update = useDecorCatalogStore((state) => state.update)
  const [model, setModel] = useState<PreviewModel | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [slots, setSlots] = useState<DecorSlotDefinition[]>([...STANDARD_SLOTS])
  const [nodeSlots, setNodeSlots] = useState<NodeSlots>({})
  const parts = useMemo(() => (model ? partsOf(model.scene) : []), [model])

  // One load per item; the previous model is let go when the item changes or the modal closes.
  useEffect(() => {
    if (!item) return
    let current: PreviewModel | null = null
    let cancelled = false
    setModel(null)
    setError(null)
    setSlots(fullSlots(item.slots))
    setNodeSlots(item.nodeSlots ?? {})
    if (!item.modelUrl) {
      setError('This object has no model file to show.')
      return
    }
    loadModel(item.modelUrl)
      .then((loaded) => {
        if (cancelled) disposeModel(loaded.scene)
        else {
          current = loaded
          setModel(loaded)
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'The model could not be loaded.')
      })
    return () => {
      cancelled = true
      if (current) disposeModel(current.scene)
    }
  }, [item])

  if (!item) return null

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      const cleanSlots = fullSlots(slots).map((slot, index) => ({ ...slot, label: slot.label.trim() || STANDARD_SLOTS[index]?.label || slot.id }))
      // An emptied map is sent as null, which clears the row's; an absent key would leave it as it was.
      await update(item.id, { slots: cleanSlots, nodeSlots: Object.keys(nodeSlots).length > 0 ? nodeSlots : null })
      onClose()
    } catch (cause) {
      setError(apiErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      Icon={Palette}
      title={`Colours of “${item.name}”`}
      subtitle="Which parts take which slot. Every venue that placed it repaints on its next open."
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg border border-ink-700 px-3.5 py-1.5 text-[12.5px] text-slate-300 hover:border-slate-500">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!model || saving}
            className="flex items-center gap-2 rounded-lg bg-amber-400 px-3.5 py-1.5 text-[12.5px] font-semibold text-ink-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? <LoaderCircle size={14} className="animate-spin" /> : null}
            {saving ? 'Saving…' : 'Save colours'}
          </button>
        </>
      }
    >
      {model ? (
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <ModelPreview model={model} slots={slots} nodeSlots={nodeSlots} />
          <SlotMapper parts={parts} slots={slots} nodeSlots={nodeSlots} onSlotsChange={setSlots} onNodeSlotsChange={setNodeSlots} />
        </div>
      ) : !error ? (
        <p className="flex items-center gap-2 py-10 text-[13px] text-slate-500">
          <LoaderCircle size={16} className="animate-spin" /> Loading the model…
        </p>
      ) : null}
      {error ? (
        <p className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
          <TriangleAlert size={14} className="mt-px shrink-0" /> {error}
        </p>
      ) : null}
    </Modal>
  )
}
