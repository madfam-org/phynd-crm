/** Postgres unique_violation, possibly wrapped by Drizzle (`DrizzleQueryError.cause`). */
export function isUniqueViolation(err: unknown): boolean {
  for (let e = err as { code?: unknown; cause?: unknown } | undefined; e; ) {
    if (e.code === '23505') return true
    e = e.cause as typeof e
  }
  return false
}
