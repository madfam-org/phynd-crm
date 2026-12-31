import { formatLeadDate } from '@/components/leads/lead-dates'

/** Time on pages: «1 h 12 min», «3 min», «under 1 min»; «—» when it was never measured. */
export function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—'
  if (seconds < 60) return 'under 1 min'
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  if (hours === 0) return `${minutes} min`
  return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`
}

/** «12 Nov 2026» from the calendar day `2026-11-12`, with no change of time zone. */
export function formatDay(day: string): string {
  return formatLeadDate(`${day}T18:00:00.000Z`)
}

export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}
