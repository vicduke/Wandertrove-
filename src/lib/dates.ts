/** Format a date-only string such as "2027-02-01" without any time-zone shifting. */
export function formatDate(iso: string, locale?: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatRange(start: string | null, end: string | null, locale?: string): string {
  if (!start || !end) return 'No dates yet'
  return start === end ? formatDate(start, locale) : `${formatDate(start, locale)} - ${formatDate(end, locale)}`
}

/** Today's date where the user is, as "2027-02-01". */
export function todayIso(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** True for text shaped like a real calendar date, e.g. from a URL. */
export function isIsoDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d
}

/** A moment as short friendly text: "just now", "5 min ago", "3 h ago", "2 d ago", then the date. */
export function timeAgo(iso: string, now = new Date(), locale?: string): string {
  const then = new Date(iso)
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60000)
  if (Number.isNaN(minutes)) return ''
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days} d ago`
  return then.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
}

/** The calendar date of "day N" of a trip starting on the given date: day 1 is the start date itself. */
export function dateOfDay(start: string, day: number): string {
  const [y, m, d] = start.split('-').map(Number)
  return todayIso(new Date(y, m - 1, d + day - 1))
}
