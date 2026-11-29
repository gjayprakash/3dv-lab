import type { AiFeature } from '@venue/shared'

/**
 * Who is asking, and why — attached to every model call so its usage row can
 * be filed. `userId` is required because a call nobody can be billed for is
 * a call that should not be made.
 */
export interface MeshCallContext {
  readonly userId: string
  readonly projectId?: string | null
  /** The browser tab's `X-Session-Id`, for the studio's running total. */
  readonly sessionId?: string | null
  readonly feature: AiFeature
  /** Which call within the feature: "plan", "plan-fallback", "cleanup", "preset". */
  readonly purpose: string
  readonly attemptNo?: number
  readonly isRetry?: boolean
}
