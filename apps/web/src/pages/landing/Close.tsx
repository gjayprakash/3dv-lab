import { useRef } from 'react'
import { Link } from 'react-router-dom'
import { useGSAP } from '@gsap/react'
import { ArrowRight } from 'lucide-react'
import { BRAND, FINAL, FOOTER, PRICING } from './copy'
import { reveal } from './motion'

/**
 * Pricing, the last ask, and the footer.
 *
 * One card, because there is one plan: free to start, and each render priced
 * at what the model charges, printed on the button. Three cards with a "most
 * popular" badge would be an invention, and the page does not invent — the
 * proof section the plan called for is absent here for the same reason, since
 * there are no real numbers or quotes to stand behind yet.
 */
export function Close(): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)

  useGSAP(
    () => {
      reveal('[data-close]', { trigger: root.current ?? undefined, stagger: 0.08 })
    },
    { scope: root },
  )

  return (
    <div ref={root}>
      <section id="pricing" className="scroll-mt-20 px-5 pb-20 sm:px-8 sm:pb-24">
        <div data-close className="mx-auto max-w-2xl rounded-2xl border border-ink-700 bg-ink-900 p-8 text-center sm:p-10">
          <h2 className="font-display text-[clamp(1.5rem,3.2vw,2.1rem)] tracking-tight text-slate-100">{PRICING.title}</h2>
          <p className="mx-auto mt-3 max-w-md text-[14.5px] leading-relaxed text-slate-400">{PRICING.body}</p>
          <Link
            to="/signup"
            className="mt-7 inline-flex items-center gap-2 rounded-xl bg-accent px-6 py-3 text-[15px] font-semibold text-ink-950 transition-transform duration-150 [transition-timing-function:var(--ease-spring)] hover:scale-[1.03]"
          >
            {PRICING.cta}
            <ArrowRight size={16} />
          </Link>
          <p className="mt-3 text-[12.5px] text-slate-400">{PRICING.note}</p>
        </div>
      </section>

      <section className="relative overflow-hidden border-t border-ink-800 px-5 py-24 text-center sm:px-8 sm:py-32">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[380px] bg-[radial-gradient(60%_80%_at_50%_100%,rgba(224,182,74,0.12),transparent_70%)]" />
        <div data-close className="relative mx-auto max-w-3xl">
          <h2 className="font-display text-[clamp(1.9rem,5vw,3.2rem)] leading-[1.08] tracking-tight text-slate-50">{FINAL.headline}</h2>
          <p className="mt-4 text-[15.5px] text-slate-400">{FINAL.body}</p>
          <Link
            to="/signup"
            className="mt-8 inline-flex items-center gap-2 rounded-xl bg-accent px-7 py-3.5 text-[15.5px] font-semibold text-ink-950 transition-transform duration-150 [transition-timing-function:var(--ease-spring)] hover:scale-[1.03]"
          >
            {FINAL.cta}
            <ArrowRight size={16} />
          </Link>
        </div>
      </section>

      <footer className="border-t border-ink-800 px-5 py-10 sm:px-8">
        <div className="mx-auto flex max-w-6xl flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-display text-[15px] tracking-tight text-slate-300">{BRAND}</p>
          <nav className="flex flex-wrap gap-x-6 gap-y-2" aria-label="Footer">
            {FOOTER.links.map((link) => (
              <a key={link.href} href={link.href} className="text-[13px] text-slate-400 transition-colors hover:text-slate-200">
                {link.label}
              </a>
            ))}
            <Link to="/login" className="text-[13px] text-slate-400 transition-colors hover:text-slate-200">
              Sign in
            </Link>
          </nav>
          <p className="text-[13px] text-slate-400">{FOOTER.madeIn}</p>
        </div>
      </footer>
    </div>
  )
}
