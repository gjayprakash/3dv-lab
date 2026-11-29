import { useEffect, useRef, useState } from 'react'
import { Check, Link2, LoaderCircle, Share2 } from 'lucide-react'
import type { ShareSubject } from '../../utils/share'
import { canShareFile, canShareLink, shareText, whatsappHref } from '../../utils/share'

/**
 * Send this look, or this walkthrough, to someone.
 *
 * Two behaviours behind one button, because the machines differ and the
 * person should not have to know that. A phone has a share sheet with
 * WhatsApp already in it, so the button opens that and gets out of the way.
 * A desktop browser mostly does not, so the button opens a small menu with
 * the two things worth doing there: send it on WhatsApp, or copy the link.
 *
 * What travels is a link of ours, not the file's storage URL, so it can
 * carry a card in the chat and be turned off later.
 *
 * The trigger takes its shape from the caller, because the three places this
 * appears are a header icon, a button in a row of buttons, and a small icon
 * in a list. One component, three sets of classes, rather than a `variant`
 * prop that enumerates them here.
 *
 * ## Why the link is fetched before the click
 *
 * `navigator.share` only opens the sheet when it is reached inside the
 * gesture that asked for it, and awaiting a request first spends that
 * gesture on Safari. So the link is fetched on `pointerdown`, which lands
 * before `click`, and by the time the click arrives it is usually in hand.
 * When it is not, the await happens anyway and a refused sheet falls back to
 * the menu rather than doing nothing.
 *
 * Only `pointerdown`, not focus: putting a finger or a cursor on Share is a
 * decision, and tabbing past it on the way to Download is not. A link cannot
 * be taken back once it exists, so it should not be minted by a keyboard
 * passing through on its way somewhere else.
 */
export function ShareButton({ subject, shareKey, ready, createShare, fetchFile, className, iconSize = 15, label, up = false }: {
  readonly subject: ShareSubject
  /** False while there is nothing finished to share. */
  readonly ready: boolean
  /**
   * What is being shared: the look's or the walkthrough's own id. A change
   * means a new link, and the cached one is dropped.
   *
   * Named explicitly rather than inferred from `createShare`'s identity,
   * which is what this used to do. Two of the three callers pass an inline
   * arrow, so that identity changed on every render and the reset ran on
   * every render: the link was thrown away as soon as it arrived and the
   * menu shut the moment it opened. Sharing a walkthrough was unusable and
   * sharing a look was fine, purely because that one caller happened to
   * memoise.
   */
  readonly shareKey: string
  /** Mints the share, or returns the one this thing already has. */
  readonly createShare: () => Promise<{ id: string; url: string } | null>
  /**
   * The picture itself, for a phone that can put a file in the share sheet.
   * Absent, or resolving null, and the link is sent instead.
   */
  readonly fetchFile?: (signal: AbortSignal) => Promise<File | null>
  /** The trigger's classes, so it can sit in a header, a button row or a list. */
  readonly className: string
  readonly iconSize?: number
  /** Shown beside the icon where there is room for a word. */
  readonly label?: string
  /**
   * Open the menu above the button, for a trigger near the bottom of the
   * page. The walkthrough list is the case: its rows sit at the end of the
   * canvas, and a menu dropped below one is cut off by the viewport.
   */
  readonly up?: boolean
}): React.JSX.Element {
  const [menu, setMenu] = useState(false)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [share, setShare] = useState<{ id: string; url: string } | null>(null)
  const pending = useRef<Promise<{ id: string; url: string } | null> | null>(null)
  const abort = useRef<AbortController | null>(null)
  const root = useRef<HTMLDivElement>(null)

  // A different look, or a different walkthrough, is a different link.
  useEffect(() => {
    pending.current = null
    setShare(null)
    setMenu(false)
  }, [shareKey])

  useEffect(() => {
    if (!menu) return
    const onPointerDown = (event: PointerEvent): void => {
      if (root.current && !root.current.contains(event.target as Node)) setMenu(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMenu(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [menu])

  // A fetch in flight when the button goes away is a fetch nobody wants.
  useEffect(() => () => abort.current?.abort(), [])

  // The tick after copying goes away on its own; nobody dismisses a tick.
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])

  const text = shareText(subject)

  /** One request per look, however many times the button is touched. */
  const ensure = (): Promise<{ id: string; url: string } | null> => {
    if (share) return Promise.resolve(share)
    if (!pending.current) {
      setBusy(true)
      pending.current = createShare()
        .then((next) => {
          setShare(next)
          return next
        })
        .catch(() => null)
        .finally(() => setBusy(false))
    }
    return pending.current
  }

  /**
   * The link, and only the link.
   *
   * `navigator.share({ text, url })` looks right and is a trap: the sheet
   * hands both to the target, which decides how to join them, and some join
   * them as `url text`. The sentence then reads as part of the address, and
   * what lands in the chat is a link with "A walkthrough of Sangeet for…"
   * welded to the token — resolving to nothing, and looking fine to whoever
   * sent it.
   *
   * There is nothing to say beside it anyway. The link unfurls into a card
   * with the venue, the wedding and the theme on it, so a sentence would
   * only repeat the card. One field, nothing to join.
   */
  const send = (link: string): void => {
    if (!canShareLink()) {
      setMenu(true)
      return
    }
    // A rejected share is the person closing the sheet, which is not an
    // error; a refused one means the gesture was already spent, and the menu
    // is the way through.
    void navigator.share({ url: link }).catch((cause: unknown) => {
      if (cause instanceof Error && cause.name === 'NotAllowedError') setMenu(true)
    })
  }

  /**
   * Put the picture itself in the sheet, so it lands in the chat as an image
   * the recipient can keep, rather than a link they have to trust and tap.
   *
   * The bytes cannot be read from the bucket, which sends no cross-origin
   * header, so they come through the API's own file route. That is a real
   * download, which is why it happens on the click and not on the reach:
   * nobody should spend a few megabytes of someone's data brushing past a
   * button. The cost is the gesture, which Safari spends on the await, so a
   * refused sheet falls back to sending the link.
   */
  const sendFile = async (link: string): Promise<void> => {
    if (!fetchFile) {
      send(link)
      return
    }
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setBusy(true)
    try {
      const file = await fetchFile(controller.signal)
      if (controller.signal.aborted) return
      if (!file || !navigator.canShare({ files: [file] })) {
        send(link)
        return
      }
      await navigator.share({ files: [file], text })
    } catch (cause) {
      // AbortError is the person pressing it again; anything else means the
      // picture could not be sent, and a link is better than nothing.
      if (cause instanceof Error && cause.name === 'AbortError') return
      if (cause instanceof Error && cause.name !== 'NotAllowedError') send(link)
      else setMenu(true)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const onClick = (): void => {
    if (!ready) return
    const go = (next: { id: string; url: string }): void => {
      if (fetchFile && canShareFile()) void sendFile(next.url)
      else send(next.url)
    }
    if (share) {
      go(share)
      return
    }
    void ensure().then((next) => {
      if (next) go(next)
    })
  }


  const copy = (): void => {
    if (!share) return
    void navigator.clipboard.writeText(share.url).then(
      () => setCopied(true),
      () => undefined,
    )
    setMenu(false)
  }

  const item = 'flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-[12.5px] text-slate-200 transition hover:bg-ink-800'

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={onClick}
        onPointerDown={() => {
          if (ready) void ensure()
        }}
        disabled={!ready}
        aria-label="Share"
        aria-haspopup={canShareLink() ? undefined : 'menu'}
        aria-expanded={canShareLink() ? undefined : menu}
        title={ready ? `Share this ${subject.kind}` : `Nothing to share yet`}
        className={className}
      >
        {busy ? <LoaderCircle size={iconSize} className="animate-spin" /> : copied ? <Check size={iconSize} className="text-amber-300" /> : <Share2 size={iconSize} />}
        {label}
      </button>

      {menu && share ? (
        <div role="menu" className={`anim-pop absolute right-0 z-40 flex w-52 flex-col gap-0.5 rounded-xl border border-ink-700 bg-ink-900 p-1.5 shadow-2xl ${up ? 'bottom-full mb-1' : 'mt-1'}`}>
          <a role="menuitem" href={whatsappHref(share.url)} target="_blank" rel="noreferrer" onClick={() => setMenu(false)} className={item}>
            <WhatsAppMark /> Send on WhatsApp
          </a>
          <button role="menuitem" type="button" onClick={copy} className={item}>
            <Link2 size={14} className="text-slate-500" /> Copy link
          </button>
        </div>
      ) : null}
    </div>
  )
}

/** WhatsApp's glyph, drawn rather than fetched: one more icon set is not worth a dependency. */
function WhatsAppMark(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden className="text-emerald-400">
      <path d="M12.04 2c-5.46 0-9.9 4.44-9.9 9.9 0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.87 9.87 0 0 0 4.79 1.22h.01c5.46 0 9.9-4.44 9.9-9.9 0-2.64-1.03-5.13-2.9-7A9.82 9.82 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.17 8.17 0 0 1-1.26-4.39c0-4.54 3.7-8.23 8.25-8.23 2.2 0 4.27.86 5.83 2.41a8.19 8.19 0 0 1 2.41 5.83c0 4.54-3.7 8.24-8.24 8.24Zm4.52-6.16c-.25-.13-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.24-.64.8-.78.97-.14.16-.29.18-.54.06-.25-.13-1.05-.39-2-1.23-.74-.66-1.24-1.47-1.38-1.72-.15-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.13-.15.17-.25.25-.41.08-.17.04-.31-.02-.44-.06-.12-.56-1.35-.77-1.84-.2-.48-.4-.42-.56-.43h-.47c-.16 0-.43.06-.65.31-.22.25-.85.84-.85 2.04s.87 2.37.99 2.53c.12.17 1.71 2.61 4.15 3.66.58.25 1.03.4 1.39.51.58.19 1.11.16 1.53.1.47-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.11-.22-.17-.47-.29Z" />
    </svg>
  )
}
