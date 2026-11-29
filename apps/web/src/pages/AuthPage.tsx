import { Suspense, lazy, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { Eye, EyeOff, LoaderCircle, TriangleAlert } from 'lucide-react'
import { useAuthStore } from '../store/useAuthStore'
import { AuthPlanMotif } from '../components/auth/AuthPlanMotif'
import { BrandMark } from '../components/brand/BrandMark'
import { useMediaQuery } from '../utils/motion'
import { SIGNED_IN_HOME } from '../components/layout/navItems'

/**
 * The 3D venue, fetched only once a screen turns out to be wide enough for it.
 *
 * Imported statically it rode along with this page, so a phone downloaded a
 * 3D engine to render a form — the one screen in the app where nothing has
 * been asked for yet and the connection is least likely to be good. The
 * narrow layout draws the same building in SVG instead.
 */
const AuthScene = lazy(() => import('../components/auth/AuthScene').then((module) => ({ default: module.AuthScene })))

export type AuthMode = 'login' | 'signup'

const COPY: Record<AuthMode, { title: string; subtitle: string; action: string }> = {
  login: {
    title: 'Welcome back',
    subtitle: 'Your venues are just as you left them.',
    action: 'Sign in',
  },
  signup: {
    title: 'Plan the day in 3D',
    subtitle: 'Bring the venue\u2019s floor plan and your mood board; the room builds itself.',
    action: 'Create account',
  },
}

/**
 * Sign-in and sign-up, sharing one layout.
 *
 * Both modes render the same form so the branding, spacing and error handling
 * stay identical; only the copy, the extra name field and the submit action
 * differ, which is not enough to justify two components.
 */
export function AuthPage({ mode }: { readonly mode: AuthMode }): React.JSX.Element {
  const status = useAuthStore((state) => state.status)
  const busy = useAuthStore((state) => state.busy)
  const error = useAuthStore((state) => state.error)
  const login = useAuthStore((state) => state.login)
  const signup = useAuthStore((state) => state.signup)
  const clearError = useAuthStore((state) => state.clearError)

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const location = useLocation()
  // The brand panel is display:none below lg, and a canvas inside a hidden
  // element gets a zero-sized drawing buffer, so the scene is not mounted.
  const wide = useMediaQuery('(min-width: 1024px)')

  // Where the user was headed before being bounced to sign in. "/" is the
  // landing page now, so signing in with nowhere to return to lands on the work.
  const from = (location.state as { from?: string } | null)?.from ?? SIGNED_IN_HOME
  if (status === 'authenticated') return <Navigate to={from} replace />

  const copy = COPY[mode]

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (mode === 'login') void login({ email, password })
    else void signup({ email, password, name })
  }

  return (
    <div className="flex min-h-full w-full">
      {/* Brand panel. Hidden on narrow screens, where it would push the form
          below the fold for no informational gain. */}
      <aside className="relative hidden w-[46%] flex-col overflow-hidden bg-ink-900 p-10 lg:flex">
        {/* Two warm washes drifting against each other on a 22s loop, under
            the venue. Also the whole of the panel's colour if the scene cannot
            render, which is why it is painted rather than replaced. */}
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-[0.18] [animation:drift_22s_ease-in-out_infinite]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 20% 20%, #e0b64a 0, transparent 45%), radial-gradient(circle at 80% 70%, #cf6a5a 0, transparent 45%)',
          }}
        />

        {/* The product's own output, built by the product's own code: a plan
            extruded into a room, rising as it would in the studio. No
            fallback: the wash above is the panel's own colour, which is what
            it already falls back to when the scene cannot render at all. */}
        {wide ? (
          <Suspense fallback={null}>
            <AuthScene />
          </Suspense>
        ) : null}

        {/* The copy sits over the venue, so it needs its own ground to stay
            legible as the camera swings a pale wall underneath it. Confined to
            the lower half, which is why the camera aims the building high. */}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-ink-900 via-ink-900/92 to-transparent"
        />
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-ink-900 to-transparent"
        />
        <div className="anim-rise relative z-10 flex items-center gap-3">
          <BrandMark size={40} className="drop-shadow-[0_4px_14px_rgba(224,182,74,0.3)]" />
          <span className="font-display text-[19px] tracking-wide text-slate-50">
            Wedding Venue Studio
          </span>
        </div>

        <div
          className="anim-rise anim-stagger relative z-10 mt-auto max-w-sm"
          style={{ '--i': 2 } as CSSProperties}
        >
          {/* "Walk the aisle" is both the wedding and the feature: the 3D view
              lets you do literally that, before the day. */}
          <h2 className="font-display text-[31px] leading-[1.15] text-slate-50">
            Walk the aisle <em className="text-amber-300 not-italic">before the day</em>.
          </h2>
          <p className="mt-3 text-[13px] leading-relaxed text-slate-400">
            Upload the venue&apos;s floor plan and your mood board. The hall rises in 3D, your
            palette dresses every table and drape, and you walk it — ceremony to reception —
            before a single chair is set.
          </p>
          <p className="mt-6 flex items-center gap-2 text-[11.5px] text-slate-500">
            <span className="h-1 w-1 rounded-full bg-amber-400/70" aria-hidden="true" />
            Venue plans · Mood boards · Table layouts · Walkthroughs
          </p>
        </div>
      </aside>

      {/*
        Below `lg` the page is a column with room to breathe rather than one
        block adrift in the middle of a black screen, and the venue behind it
        is drawn rather than built — see `AuthPlanMotif`. It scrolls, so a
        keyboard covering half the screen cannot bury the submit button.
      */}
      {/*
        Below `lg` this is a single column carrying one message: the brand, the
        one headline the product has, one sentence saying what it does, and the
        form. The panel's second headline and the form's own title said the
        same thing twice over on a screen with room for neither.
      */}
      <main className="relative flex min-h-dvh flex-1 flex-col items-center justify-center overflow-y-auto px-6 pt-[calc(2rem+env(safe-area-inset-top))] pb-[calc(2rem+env(safe-area-inset-bottom))] lg:min-h-0 lg:pt-6 lg:pb-6">
        <div className="lg:hidden">
          <AuthPlanMotif />
        </div>

        <div className="anim-rise relative z-10 mx-auto flex w-full max-w-[420px] flex-1 flex-col lg:max-w-sm lg:flex-none">
          {/* The page's best line is on the panel a phone never sees, so it
              moves here rather than being written twice or lost. */}
          <div className="lg:hidden">
            <div className="flex items-center gap-2.5">
              <BrandMark size={24} />
              <span className="font-display text-[15px] tracking-wide text-slate-300">
                Wedding Venue Studio
              </span>
            </div>
            {/* The only serif headline on the screen, so it is unmistakably
                the thing being said. */}
            <h2
              className="anim-rise anim-stagger mt-7 font-display text-[32px] leading-[1.12] -tracking-[0.01em] text-slate-50"
              style={{ '--i': 1 } as CSSProperties}
            >
              Walk the aisle <em className="text-amber-300 not-italic">before the day</em>.
            </h2>
            <p
              className="anim-rise anim-stagger mt-3 max-w-[34ch] text-[15px] leading-[1.55] text-slate-400"
              style={{ '--i': 2 } as CSSProperties}
            >
              Upload a floor plan and a mood board — the hall rises in 3D before a chair is set.
            </p>
          </div>

          <div>
          {/* The wide layout's own title. A phone has the headline above and a
              submit button that already names the action, so it is left out
              there rather than repeated in smaller type. */}
          <h1 className="hidden font-display text-[26px] text-slate-50 lg:block">{copy.title}</h1>
          <p className="hidden text-[13px] text-slate-400 lg:mt-1 lg:block">{copy.subtitle}</p>

          <form onSubmit={submit} className="mt-10 flex flex-col gap-5 lg:mt-6 lg:gap-3.5">
            {mode === 'signup' ? (
              <Field
                index={0}
                label="Name"
                type="text"
                value={name}
                autoComplete="name"
                onChange={(value) => {
                  setName(value)
                  clearError()
                }}
              />
            ) : null}

            <Field
              index={mode === 'signup' ? 1 : 0}
              label="Email"
              type="email"
              value={email}
              autoComplete="email"
              onChange={(value) => {
                setEmail(value)
                clearError()
              }}
            />

            <Field
              index={mode === 'signup' ? 2 : 1}
              label="Password"
              type="password"
              secret
              value={password}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              hint={mode === 'signup' ? 'At least 8 characters.' : undefined}
              onChange={(value) => {
                setPassword(value)
                clearError()
              }}
            />

            {error ? (
              <p
                role="alert"
                className="anim-rise flex items-start gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-[12px] text-red-200"
              >
                <TriangleAlert size={14} className="mt-px shrink-0" />
                <span>{error}</span>
              </p>
            ) : null}

            <button
              type="submit"
              disabled={busy}
              style={{ '--i': mode === 'signup' ? 4 : 3 } as CSSProperties}
              className="anim-rise anim-stagger mt-2 flex h-12 items-center justify-center gap-2 rounded-[10px] bg-amber-400 text-[15px] font-semibold text-ink-950 transition-all duration-200 hover:bg-amber-300 hover:shadow-lg hover:shadow-amber-400/20 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100 lg:mt-1 lg:h-auto lg:rounded-lg lg:py-2.5 lg:text-[13px]"
            >
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : null}
              {copy.action}
            </button>
          </form>
          </div>

          {/* Pinned to the foot of the column on a phone, so the form keeps
              its rhythm and the spare height collects in one place. */}
          <p className="mt-auto pt-8 text-[14px] text-slate-400 lg:mt-5 lg:pt-0 lg:text-[12.5px]">
            {mode === 'login' ? (
              <>
                New here?{' '}
                <Link
                  to="/signup"
                  className="inline-flex min-h-[44px] items-center font-medium text-amber-400 hover:text-amber-300 lg:min-h-0"
                >
                  Create an account
                </Link>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <Link
                  to="/login"
                  className="inline-flex min-h-[44px] items-center font-medium text-amber-400 hover:text-amber-300 lg:min-h-0"
                >
                  Sign in
                </Link>
              </>
            )}
          </p>
        </div>
      </main>
    </div>
  )
}

interface FieldProps {
  readonly label: string
  readonly type: string
  readonly value: string
  readonly autoComplete: string
  readonly hint?: string
  /** Position in the form, which sets the entrance delay. */
  readonly index: number
  /** Offers a show/hide toggle; only a password has anything to hide. */
  readonly secret?: boolean
  readonly onChange: (value: string) => void
}

function Field({
  label,
  type,
  value,
  autoComplete,
  hint,
  index,
  secret = false,
  onChange,
}: FieldProps): React.JSX.Element {
  const [revealed, setRevealed] = useState(false)
  const email = type === 'email'

  return (
    <label
      className="anim-rise anim-stagger flex flex-col gap-2 lg:gap-1.5"
      style={{ '--i': index + 1 } as CSSProperties}
    >
      <span className="text-[13px] font-medium text-slate-300 lg:text-[12px]">{label}</span>
      <span className="relative flex">
        <input
          type={secret && revealed ? 'text' : type}
          value={value}
          required
          autoComplete={autoComplete}
          // iOS Safari zooms the whole page when a field smaller than 16px
          // takes focus, and never zooms back out; the desktop size is
          // restored from `lg` up, where no such thing happens.
          {...(email
            ? { inputMode: 'email' as const, autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false }
            : {})}
          onChange={(event) => onChange(event.target.value)}
          className={`min-w-0 flex-1 rounded-[10px] border border-ink-600 bg-ink-950 px-3.5 text-[16px] text-slate-100 outline-none transition-all duration-200 h-12 placeholder:text-slate-600 hover:border-ink-600/80 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20 lg:h-auto lg:rounded-lg lg:px-3 lg:py-2 lg:text-[13px] ${
            secret ? 'pr-12 lg:pr-3' : ''
          }`}
        />
        {secret ? (
          <button
            type="button"
            onClick={() => setRevealed((current) => !current)}
            aria-label={revealed ? 'Hide password' : 'Show password'}
            aria-pressed={revealed}
            // Touch layout only: a phone hides what it types behind dots with
            // no way to check them, and the wide layout is unchanged by this
            // work. Worth offering there too, but that is a separate call.
            className="absolute inset-y-0 right-0 flex h-11 w-11 items-center justify-center self-center text-slate-500 transition-colors hover:text-slate-300 lg:hidden"
          >
            {revealed ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        ) : null}
      </span>
      {/* A step lighter on a phone: slate-500 on this background is 4.0:1,
          which is under the bar for text this size. Unchanged from `lg` up,
          where the rest of the page is not being retuned. */}
      {hint ? <span className="text-[12px] text-slate-400 lg:text-[11px] lg:text-slate-500">{hint}</span> : null}
    </label>
  )
}
