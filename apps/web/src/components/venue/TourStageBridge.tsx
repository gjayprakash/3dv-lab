import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import { publishTourStage } from '../../utils/tour/stage'

/**
 * Publishes the live scene so the header's render button can reach it.
 *
 * Inside the canvas because that is the only place the scene exists, and it
 * renders nothing: its whole job is to hand the object outwards and take it
 * back when the studio unmounts.
 */
export function TourStageBridge(): null {
  const scene = useThree((state) => state.scene)
  useEffect(() => {
    publishTourStage(scene)
    return () => publishTourStage(null)
  }, [scene])
  return null
}
