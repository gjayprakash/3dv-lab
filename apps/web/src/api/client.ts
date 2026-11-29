import type {
  AiUsageBreakdownRow,
  AiUsageDailyPoint,
  AiUsageEventPage,
  AiUsageEventSummary,
  AiFeature,
  AiUsageGroupBy,
  AiUsageProjectRow,
  AiUsageReceipt,
  AiUsageSessionSummary,
  AiUsageStatus,
  AiUsageSummary,
  ApiError,
  AuthResponse,
  CreateFloorPlanRequest,
  CleanupRequest,
  CleanupResponse,
  CreateMoodBoardRequest,
  DecorPreset,
  GeneratePresetRequest,
  CreateProjectRequest,
  DecorDefinition,
  DecorateRequest,
  DecorateResponse,
  DecorUsage,
  UpdateDecorRequest,
  FloorPlanDetail,
  FloorPlanSummary,
  LoginRequest,
  MoodBoardDetail,
  MoodBoardObjectSummary,
  MoodBoardScanDetail,
  MoodBoardScanSummary,
  MoodBoardSummary,
  ProjectDetail,
  ProjectSummary,
  RevertCleanupRequest,
  SignupRequest,
  TourId,
  VenueAnalysis,
  VenueAnalysisRequest,
  UpdateProjectRequest,
  CreateRunRequest,
  RebriefVisualisationRequest,
  CreateVideoRequest,
  UpdateCanvasRequest,
  VideoCapabilities,
  VideoEstimate,
  VideoResolution,
  VisualisationDetail,
  VisualisationEstimate,
  VisualiseCanvasDetail,
  VisualiseCanvasSummary,
  VisualiseFolderSummary,
  VisualiseVideoSummary,
} from '@venue/shared'

/**
 * Thin fetch wrapper for the API.
 *
 * Requests go to a relative `/api` path, which Vite proxies to the server in
 * development. That keeps the client same-origin, so the httpOnly session
 * cookie is sent automatically and there is no token for page scripts to leak.
 */

const BASE = '/api'

/**
 * One id per browser tab, sent as `X-Session-Id` on every request.
 *
 * It exists for one thing: the studio's "AI this session" total, which groups
 * the usage rows this tab caused. Kept in `sessionStorage` so a reload keeps
 * the same total, while a second tab starts its own — which is what a person
 * means by "this session". It carries no identity; the cookie does that.
 */
export const sessionId: string = (() => {
  const key = 'venue.sessionId'
  // Tests import this module in Node, where there is no tab to remember.
  const storage = typeof window === 'undefined' ? null : window.sessionStorage
  try {
    const existing = storage?.getItem(key)
    if (existing) return existing
  } catch {
    // Storage can be unavailable; a per-load id is still a session.
  }
  const fresh =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
  try {
    storage?.setItem(key, fresh)
  } catch {
    // Same: fall through with the in-memory id.
  }
  return fresh
})()

/** Thrown for any non-2xx response, carrying the server's message. */
export class ApiRequestError extends Error {
  public readonly status: number
  /** Field-level messages from class-validator, when present. */
  public readonly details: string[]
  /** On a failed AI call, what the attempt still cost. */
  public readonly usage: AiUsageReceipt | null

  public constructor(status: number, message: string, details: string[] = [], usage: AiUsageReceipt | null = null) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.details = details
    this.usage = usage
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    // Required for the session cookie to travel with the request.
    credentials: 'include',
    headers: {
      // A FormData body sets its own multipart type, boundary included.
      ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      'X-Session-Id': sessionId,
      ...init.headers,
    },
  })

  if (response.status === 204) return undefined as T

  const text = await response.text()
  const payload: unknown = text ? JSON.parse(text) : null

  if (!response.ok) {
    const error = payload as ApiError | null
    const raw = error?.message
    const details = Array.isArray(raw) ? raw : []
    const message =
      details[0] ?? (typeof raw === 'string' ? raw : `Request failed (${response.status})`)
    throw new ApiRequestError(response.status, message, details, error?.usage ?? null)
  }

  return payload as T
}

/**
 * A multipart upload that reports progress.
 *
 * `fetch` cannot say how much of a body has gone, and a venue photo from a
 * phone is the one upload here big enough for that to matter — a decorator on
 * a lawn watching a ring is a decorator who knows the tap took. Same cookie,
 * same session header, same error shape as `request`, over `XMLHttpRequest`
 * because that is the API that has `upload.onprogress`.
 */
export function uploadWithProgress<T>(path: string, form: FormData, onProgress: (fraction: number) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${BASE}${path}`)
    xhr.withCredentials = true
    xhr.setRequestHeader('X-Session-Id', sessionId)
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.min(1, event.loaded / event.total))
    }
    xhr.onerror = () => reject(new ApiRequestError(0, 'Could not reach the server.'))
    xhr.onabort = () => reject(new ApiRequestError(0, 'The upload was cancelled.'))
    xhr.onload = () => {
      let payload: unknown = null
      try {
        payload = xhr.responseText ? JSON.parse(xhr.responseText) : null
      } catch {
        payload = null
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(1)
        resolve(payload as T)
        return
      }
      const error = payload as ApiError | null
      const raw = error?.message
      const details = Array.isArray(raw) ? raw : []
      reject(new ApiRequestError(xhr.status, details[0] ?? (typeof raw === 'string' ? raw : `Request failed (${xhr.status})`), details, error?.usage ?? null))
    }
    xhr.send(form)
  })
}

/** Best available message for anything thrown by a request. */
export function apiErrorMessage(cause: unknown): string {
  if (cause instanceof ApiRequestError) return cause.message
  if (cause instanceof Error) return cause.message
  return 'Could not reach the server.'
}

export const api = {
  signup: (body: SignupRequest): Promise<AuthResponse> =>
    request('/auth/signup', { method: 'POST', body: JSON.stringify(body) }),

  login: (body: LoginRequest): Promise<AuthResponse> =>
    request('/auth/login', { method: 'POST', body: JSON.stringify(body) }),

  logout: (): Promise<{ ok: true }> => request('/auth/logout', { method: 'POST' }),

  /** Resolves the session from the cookie on boot; 401 means signed out. */
  me: (): Promise<AuthResponse> => request('/auth/me'),

  /** Records a guided tour as seen, finished or skipped. */
  completeTour: (tourId: TourId): Promise<AuthResponse> =>
    request(`/auth/tours/${tourId}`, { method: 'POST' }),

  listProjects: (): Promise<ProjectSummary[]> => request('/projects'),

  createProject: (body: CreateProjectRequest): Promise<ProjectDetail> =>
    request('/projects', { method: 'POST', body: JSON.stringify(body) }),

  getProject: (id: string): Promise<ProjectDetail> => request(`/projects/${id}`),

  updateProject: (id: string, body: UpdateProjectRequest): Promise<ProjectDetail> =>
    request(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),

  deleteProject: (id: string): Promise<{ id: string }> =>
    request(`/projects/${id}`, { method: 'DELETE' }),

  /** What the rooms are called and the order to walk them in. Null when the model could not help. */
  venueAnalysis: (id: string, body: VenueAnalysisRequest): Promise<VenueAnalysis | null> =>
    request(`/projects/${id}/tour-semantics`, { method: 'POST', body: JSON.stringify(body) }),

  /** Summaries carry thumbnails only; the full preview comes with the detail. */
  listMoodBoards: (): Promise<MoodBoardSummary[]> => request('/moodboards'),

  createMoodBoard: (body: CreateMoodBoardRequest): Promise<MoodBoardDetail> =>
    request('/moodboards', { method: 'POST', body: JSON.stringify(body) }),

  getMoodBoard: (id: string): Promise<MoodBoardDetail> => request(`/moodboards/${id}`),

  renameMoodBoard: (id: string, name: string): Promise<MoodBoardSummary> =>
    request(`/moodboards/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),

  deleteMoodBoard: (id: string): Promise<{ id: string }> =>
    request(`/moodboards/${id}`, { method: 'DELETE' }),

  /** Queues a pass over the board's pages; 409 while one is already running. */
  startMoodBoardScan: (id: string): Promise<MoodBoardScanSummary> =>
    request(`/moodboards/${id}/scan`, { method: 'POST' }),

  /** The latest pass and what it found; null when the board has never been scanned. */
  getMoodBoardScan: (id: string): Promise<MoodBoardScanDetail | null> =>
    request(`/moodboards/${id}/scan`),

  listMoodBoardObjects: (id: string): Promise<MoodBoardObjectSummary[]> =>
    request(`/moodboards/${id}/objects`),

  // ---- Visualise: a venue photo, dressed ----
  // The photo goes up through `uploadWithProgress('/visualise/canvases', …)`, so the ring can move.
  listFolders: (): Promise<VisualiseFolderSummary[]> => request('/visualise/folders'),
  /** Multipart: `name`, an optional `description`, and an optional `cover` picture. */
  createFolder: (form: FormData): Promise<VisualiseFolderSummary> =>
    request('/visualise/folders', { method: 'POST', body: form }),
  /** Multipart like the create: any of `name`, `description`, `cover`. */
  updateFolder: (id: string, form: FormData): Promise<VisualiseFolderSummary> =>
    request(`/visualise/folders/${id}`, { method: 'PATCH', body: form }),
  archiveFolder: (id: string): Promise<{ id: string }> => request(`/visualise/folders/${id}`, { method: 'DELETE' }),

  /** Hands one look out as a public link; the same look always answers with the same one. */
  shareLook: (canvasId: string, outputId: string): Promise<{ id: string; token: string; url: string }> =>
    request(`/visualise/canvases/${canvasId}/share`, { method: 'POST', body: JSON.stringify({ outputId }) }),

  /** The same, for a finished walkthrough. */
  shareVideo: (videoId: string): Promise<{ id: string; token: string; url: string }> =>
    request(`/visualise/videos/${videoId}/share`, { method: 'POST' }),

  listCanvases: (): Promise<VisualiseCanvasSummary[]> => request('/visualise/canvases'),
  getCanvas: (id: string): Promise<VisualiseCanvasDetail> => request(`/visualise/canvases/${id}`),
  updateCanvas: (id: string, body: UpdateCanvasRequest): Promise<VisualiseCanvasDetail> =>
    request(`/visualise/canvases/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  archiveCanvas: (id: string): Promise<{ id: string }> => request(`/visualise/canvases/${id}`, { method: 'DELETE' }),
  /** Asks for the bare room; a job, followed by polling the canvas. The reference photo goes up through `uploadWithProgress('/visualise/canvases/:id/reference', …)`. */
  cleanCanvas: (id: string): Promise<VisualiseCanvasDetail> => request(`/visualise/canvases/${id}/clean`, { method: 'POST' }),
  /**
   * Where a picture off a canvas is saved from — a URL to follow, not a
   * request to make. The files live in a bucket on another origin, which a
   * page may show but may not save: `download` on a link is ignored there and
   * reading the bytes needs a CORS header the bucket does not send. This
   * answers from our own origin, as an attachment, so the browser saves it.
   */
  // ---- Walkthrough videos ----
  videoCapabilities: (): Promise<VideoCapabilities> => request('/visualise/videos/capabilities'),
  videoEstimate: (durationSeconds: number, resolution: VideoResolution, audio: boolean): Promise<VideoEstimate> =>
    request(`/visualise/videos/estimate?durationSeconds=${durationSeconds}&resolution=${resolution}&audio=${audio ? 'true' : 'false'}`),
  createVideo: (canvasId: string, body: CreateVideoRequest): Promise<VisualiseVideoSummary> =>
    request(`/visualise/canvases/${canvasId}/videos`, { method: 'POST', body: JSON.stringify(body) }),
  canvasVideos: (canvasId: string): Promise<VisualiseVideoSummary[]> => request(`/visualise/canvases/${canvasId}/videos`),
  getVideo: (id: string): Promise<VisualiseVideoSummary> => request(`/visualise/videos/${id}`),
  archiveVideo: (id: string): Promise<{ id: string }> => request(`/visualise/videos/${id}`, { method: 'DELETE' }),
  restoreVideo: (id: string): Promise<VisualiseVideoSummary> => request(`/visualise/videos/${id}/restore`, { method: 'POST' }),
  /** Where a finished film is saved from. A URL to follow: the object itself says `attachment`. */
  videoFileUrl: (id: string): string => `${BASE}/visualise/videos/${id}/file`,

  visualiseFileUrl: (canvasId: string, outputId: string | undefined, name: string): string =>
    `${BASE}/visualise/canvases/${canvasId}/file?${new URLSearchParams({ ...(outputId ? { outputId } : {}), name }).toString()}`,
  createRun: (canvasId: string, body: CreateRunRequest): Promise<VisualisationDetail> =>
    request(`/visualise/canvases/${canvasId}/runs`, { method: 'POST', body: JSON.stringify(body) }),
  getVisualisation: (id: string): Promise<VisualisationDetail> => request(`/visualise/${id}`),
  /** What a run of `count` looks would cost, priced from the provider's list. */
  visualiseEstimate: (count?: number): Promise<VisualisationEstimate> =>
    request(`/visualise/estimate${count === undefined ? '' : `?count=${count}`}`),
  regenerateVisualisation: (id: string): Promise<VisualisationDetail> =>
    request(`/visualise/${id}/regenerate`, { method: 'POST' }),
  /** One look rendered once more, stricter; the run goes back through the worker and the better attempt stays. */
  retryVisualisationOutput: (id: string, outputId: string): Promise<VisualisationDetail> =>
    request(`/visualise/${id}/outputs/${outputId}/retry`, { method: 'POST' }),
  rebriefVisualisation: (id: string, body: RebriefVisualisationRequest): Promise<VisualisationDetail> =>
    request(`/visualise/${id}/rebrief`, { method: 'POST', body: JSON.stringify(body) }),

  deleteMoodBoardObject: (id: string, objectId: string): Promise<{ id: string }> =>
    request(`/moodboards/${id}/objects/${objectId}`, { method: 'DELETE' }),

  /** Summaries carry thumbnails and counts; the geometry comes with the detail. */
  listFloorPlans: (): Promise<FloorPlanSummary[]> => request('/floorplans'),

  createFloorPlan: (body: CreateFloorPlanRequest): Promise<FloorPlanDetail> =>
    request('/floorplans', { method: 'POST', body: JSON.stringify(body) }),

  getFloorPlan: (id: string): Promise<FloorPlanDetail> => request(`/floorplans/${id}`),

  renameFloorPlan: (id: string, name: string): Promise<FloorPlanSummary> =>
    request(`/floorplans/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),

  deleteFloorPlan: (id: string): Promise<{ id: string }> =>
    request(`/floorplans/${id}`, { method: 'DELETE' }),

  /** Puts the parser's own walls back on a plan the model cleaned. */
  revertFloorPlanCleanup: (id: string, body: RevertCleanupRequest): Promise<FloorPlanDetail> =>
    request(`/floorplans/${id}/revert-cleanup`, { method: 'PATCH', body: JSON.stringify(body) }),

  /** Dressings the stylist designed from a board, applied later without a model call. */
  listPresets: (moodBoardId: string): Promise<DecorPreset[]> =>
    request(`/presets?moodBoardId=${encodeURIComponent(moodBoardId)}`),

  /** One model call, saved under the board it was designed from. */
  generatePreset: (body: GeneratePresetRequest): Promise<DecorPreset> =>
    request('/presets/generate', { method: 'POST', body: JSON.stringify(body) }),

  deletePreset: (id: string): Promise<{ id: string }> =>
    request(`/presets/${id}`, { method: 'DELETE' }),

  /** The object catalogue this user may place from: the defaults plus their own uploads, and their deleted items when asked. */
  listDecor: (includeArchived = false): Promise<DecorDefinition[]> => request(includeArchived ? '/decor?includeArchived=true' : '/decor'),

  /** One item by id, archived or not, for a scene that still names it. */
  getDecor: (id: string): Promise<DecorDefinition> => request(`/decor/${encodeURIComponent(id)}`),

  /** A `.glb` as `model`, an optional image as `thumbnail`, the rest as one JSON string in `meta`. */
  uploadDecor: (form: FormData): Promise<DecorDefinition> => request('/decor', { method: 'POST', body: form }),

  updateDecor: (id: string, body: UpdateDecorRequest): Promise<DecorDefinition> =>
    request(`/decor/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),

  /** Archives; the item leaves the list but a scene that placed it still resolves it. Permanent removes the row and its files, which the server allows only for an unused archived item. */
  deleteDecor: (id: string, permanent = false): Promise<{ id: string }> =>
    request(`/decor/${encodeURIComponent(id)}${permanent ? '?permanent=true' : ''}`, { method: 'DELETE' }),

  restoreDecor: (id: string): Promise<DecorDefinition> =>
    request(`/decor/${encodeURIComponent(id)}/restore`, { method: 'POST' }),

  /** Which of the user's projects place the item. */
  decorUsage: (id: string): Promise<DecorUsage> => request(`/decor/${encodeURIComponent(id)}/usage`),

  /** Asks the drafter model to label a parsed plan's paths; only the call's receipt is stored. */
  cleanupFloorPlan: (body: CleanupRequest): Promise<CleanupResponse> =>
    request('/floorplans/cleanup', { method: 'POST', body: JSON.stringify(body) }),

  /** Asks the stylist model for a plan; only the call's receipt is stored. */
  decorate: (body: DecorateRequest): Promise<DecorateResponse> =>
    request('/decorate', { method: 'POST', body: JSON.stringify(body) }),

  // ---- AI usage: what the models have cost, always the signed-in user's own.

  aiUsageSummary: (from: string, to: string): Promise<AiUsageSummary> =>
    request(`/ai-usage/summary?${rangeQuery(from, to)}`),

  aiUsageDaily: (from: string, to: string, groupBy: AiUsageGroupBy): Promise<AiUsageDailyPoint[]> =>
    request(`/ai-usage/daily?${rangeQuery(from, to)}&groupBy=${groupBy}`),

  aiUsageBreakdown: (from: string, to: string, by: AiUsageGroupBy): Promise<AiUsageBreakdownRow[]> =>
    request(`/ai-usage/breakdown?${rangeQuery(from, to)}&by=${by}`),

  aiUsageProjects: (from: string, to: string): Promise<AiUsageProjectRow[]> =>
    request(`/ai-usage/projects?${rangeQuery(from, to)}`),

  aiUsageEvents: (query: AiUsageEventsQuery): Promise<AiUsageEventPage> => {
    const params = new URLSearchParams({ from: query.from, to: query.to })
    if (query.cursor) params.set('cursor', query.cursor)
    if (query.limit) params.set('limit', String(query.limit))
    if (query.feature) params.set('feature', query.feature)
    if (query.status) params.set('status', query.status)
    if (query.model) params.set('model', query.model)
    return request(`/ai-usage/events?${params.toString()}`)
  },

  /** One row, for a receipt to swap its estimate for the settled figure. */
  aiUsageEvent: (id: string): Promise<AiUsageEventSummary> => request(`/ai-usage/events/${id}`),

  aiUsageSession: (id: string): Promise<AiUsageSessionSummary> => request(`/ai-usage/session/${id}`),

  /** A link, not a call: the browser downloads it with the session cookie. */
  aiUsageExportUrl: (from: string, to: string): string => `${BASE}/ai-usage/export.csv?${rangeQuery(from, to)}`,
}

export interface AiUsageEventsQuery {
  readonly from: string
  readonly to: string
  readonly cursor?: string | null
  readonly limit?: number
  readonly feature?: AiFeature | ''
  readonly status?: AiUsageStatus | ''
  readonly model?: string
}

function rangeQuery(from: string, to: string): string {
  return new URLSearchParams({ from, to }).toString()
}
