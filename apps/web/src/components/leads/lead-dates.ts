const STAFF_TIME_ZONE = 'America/Mexico_City'
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** «12 Nov 2026», as the calendar reads in Mexico City, on the server and in any browser. */
export function formatLeadDate(value: Date | string): string {
  return new Date(value).toLocaleDateString('en-GB', {
    timeZone: STAFF_TIME_ZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

/** A wait in its largest whole unit: «34 days», «1 day», «5 hours», «under 1 hour». */
export function formatWait(since: Date | string, now: Date): string {
  const elapsed = now.getTime() - new Date(since).getTime()
  const unit = (count: number, name: string) => `${count} ${name}${count === 1 ? '' : 's'}`
  if (elapsed >= DAY_MS) return unit(Math.floor(elapsed / DAY_MS), 'day')
  if (elapsed >= HOUR_MS) return unit(Math.floor(elapsed / HOUR_MS), 'hour')
  return 'under 1 hour'
}
