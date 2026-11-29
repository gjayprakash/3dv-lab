import type { DecorDefinition } from '@venue/shared'
import { DECOR_DEFAULTS, toDefinition } from '../../../../../api/src/decor/decor-defaults'

/**
 * The default catalogue as the API would serve it, for tests that need real
 * pieces to place. Read from the API's own seed data rather than copied, so a
 * default that changes there changes here.
 */
export const FIXTURE_CATALOGUE: readonly DecorDefinition[] = DECOR_DEFAULTS.map((item) => toDefinition(item, undefined))
