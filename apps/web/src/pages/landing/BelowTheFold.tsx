import { Cards } from './Cards'
import { Close } from './Close'
import { Doors } from './Doors'
import { HowItWorks } from './HowItWorks'
import { Looks } from './Looks'
import { Studio } from './Studio'

/**
 * Every section after the hero, in one chunk.
 *
 * Split off so the first screen does not wait on GSAP, ScrollTrigger or the
 * gallery. The import starts two frames after the hero paints, which on a
 * phone is well before anyone has scrolled and on a desktop is imperceptible.
 */
export function BelowTheFold(): React.JSX.Element {
  return (
    <>
      <Doors />
      <HowItWorks />
      <Looks />
      <Studio />
      <Cards />
      <Close />
    </>
  )
}
