/**
 * Readers for JSON from outside — a gateway's answer, a model's — that never
 * trust a field to be there or to be the type its documentation says. Each
 * returns null for anything but a well-formed value, so callers spell out
 * their fallback instead of catching a TypeError three fields deep.
 */

export type JsonRecord = Record<string, unknown>

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function readRecord(record: JsonRecord, key: string): JsonRecord | null {
  const value = record[key]
  return isRecord(value) ? value : null
}

export function readString(record: JsonRecord, key: string): string | null {
  const value = record[key]
  return typeof value === 'string' && value !== '' ? value : null
}

/** A finite number, or a string that parses to one — gateways send both. */
export function readNumber(record: JsonRecord, key: string): number | null {
  const value = record[key]
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

export function readInt(record: JsonRecord, key: string): number | null {
  const value = readNumber(record, key)
  return value === null ? null : Math.round(value)
}

export function readBool(record: JsonRecord, key: string): boolean | null {
  const value = record[key]
  return typeof value === 'boolean' ? value : null
}

/**
 * A money figure, kept as the decimal string it arrived as so it can become a
 * Prisma `Decimal` without passing through a float. A number is accepted and
 * stringified, since some rows still carry one.
 */
export function readDecimalString(record: JsonRecord, key: string): string | null {
  const value = record[key]
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

/** A string→string map, dropping any entry that is not one. */
export function readStringMap(record: JsonRecord, key: string): Readonly<Record<string, string>> {
  const value = readRecord(record, key)
  if (!value) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(value)) if (typeof v === 'string') out[k] = v
  return out
}
