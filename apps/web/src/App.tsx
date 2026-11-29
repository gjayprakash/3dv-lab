import { Suspense, lazy, useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from './components/layout/AppShell'
import { RequireAuth } from './components/layout/RequireAuth'
import { SIGNED_IN_HOME } from './components/layout/navItems'
import { RouteFallback } from './components/ui/Skeleton'
import { useAuthStore } from './store/useAuthStore'
import {
  loadAuthPage, loadLandingPage, loadMoodBoardPage, loadObjectsPage, loadPlansPage,
  loadProjectsPage, loadStudioPage, loadThemesPage, loadUsagePage,
  loadVisualiseCanvasPage, loadVisualiseFolderPage, loadVisualisePage,
} from './routes'

/**
 * Every page is its own chunk.
 *
 * three, rapier and pdf.js are megabytes, and each belongs to one or two
 * routes: the studio needs the physics engine, the libraries need the PDF
 * parser, the projects list needs neither. Loaded eagerly they are all in the
 * first download, which on a phone is the difference between a few seconds
 * and quite a few. The sign-in page is split for the same reason — it has a
 * 3D scene of its own — and it is the first thing a new visitor waits for.
 *
 * The `import()` calls live in `routes.ts` so the prefetch can start the same
 * download the router will later wait on; writing the path out twice would
 * give the bundler two requests and the prefetch nothing to save.
 */
const LandingPage = lazy(() => loadLandingPage().then((module) => ({ default: module.LandingPage })))
const AuthPage = lazy(() => loadAuthPage().then((module) => ({ default: module.AuthPage })))
const ProjectsPage = lazy(() => loadProjectsPage().then((module) => ({ default: module.ProjectsPage })))
const PlansPage = lazy(() => loadPlansPage().then((module) => ({ default: module.PlansPage })))
const ThemesPage = lazy(() => loadThemesPage().then((module) => ({ default: module.ThemesPage })))
const MoodBoardPage = lazy(() => loadMoodBoardPage().then((module) => ({ default: module.MoodBoardPage })))
const ObjectsPage = lazy(() => loadObjectsPage().then((module) => ({ default: module.ObjectsPage })))
const UsagePage = lazy(() => loadUsagePage().then((module) => ({ default: module.UsagePage })))
const StudioPage = lazy(() => loadStudioPage().then((module) => ({ default: module.StudioPage })))
const VisualisePage = lazy(() => loadVisualisePage().then((module) => ({ default: module.VisualisePage })))
const VisualiseFolderPage = lazy(() => loadVisualiseFolderPage().then((module) => ({ default: module.VisualiseFolderPage })))
const VisualiseCanvasPage = lazy(() => loadVisualiseCanvasPage().then((module) => ({ default: module.VisualiseCanvasPage })))

export default function App(): React.JSX.Element {
  const restore = useAuthStore((state) => state.restore)

  // One attempt on boot to turn the httpOnly session cookie into a user.
  useEffect(() => {
    void restore()
  }, [restore])

  return (
    // The outer boundary is for the pages with no shell around them — sign in
    // and sign up. Everything inside the shell is caught by the shell's own
    // boundary, which is nearer, keeps the nav on screen, and knows which page
    // is arriving so it can put up the right shape.
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<FrontDoor />} />
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/signup" element={<AuthPage mode="signup" />} />

        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/plans" element={<PlansPage />} />
            <Route path="/themes" element={<ThemesPage />} />
          <Route path="/moodboards/:id" element={<MoodBoardPage />} />
            <Route path="/visualise" element={<VisualisePage />} />
            <Route path="/visualise/folders/:folderId" element={<VisualiseFolderPage />} />
            <Route path="/visualise/:id" element={<VisualiseCanvasPage />} />
            <Route path="/objects" element={<ObjectsPage />} />
            <Route path="/usage" element={<UsagePage />} />
            <Route path="/projects/:id" element={<StudioPage />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  )
}

/**
 * What "/" is: the landing page for a visitor, the project list for a user.
 *
 * While the session is still `unknown` the landing page renders anyway. It is
 * public, it is the fast answer, and a signed-in visitor is moved on a moment
 * later — whereas holding a spinner there would make the one page a stranger
 * sees the slowest one. Nothing of the landing chunk reaches a signed-in
 * user's tab: the redirect happens before it renders once the answer is in.
 */
function FrontDoor(): React.JSX.Element {
  const status = useAuthStore((state) => state.status)
  if (status === 'authenticated') return <Navigate to={SIGNED_IN_HOME} replace />
  return <LandingPage />
}
