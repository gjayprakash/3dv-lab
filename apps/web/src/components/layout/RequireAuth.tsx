import { LoaderCircle } from 'lucide-react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuthStore } from '../../store/useAuthStore'

/**
 * Gates the authenticated routes.
 *
 * The `unknown` status matters here: the session lives in an httpOnly cookie
 * that only the server can confirm, so on a cold load there is a moment where
 * neither answer is known. Redirecting during that moment would bounce a
 * signed-in user to the login page on every refresh.
 */
export function RequireAuth(): React.JSX.Element {
  const status = useAuthStore((state) => state.status)
  const location = useLocation()

  if (status === 'unknown') {
    return (
      <div className="flex h-full w-full items-center justify-center bg-ink-950 text-slate-500">
        <LoaderCircle size={22} className="animate-spin" />
      </div>
    )
  }

  if (status === 'anonymous') {
    // Remember the destination so signing in returns the user to it.
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }

  return <Outlet />
}
