/** Date helpers and the .ics export for the project Calendar tab. Every date is a local calendar day. */

const pad = (n) => String(n).padStart(2, '0')

export const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
export const addDays = (d, n) => { const x = startOfDay(d); x.setDate(x.getDate() + n); return x }
export const dayKey = (d) => { const x = new Date(d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}` }
export const monthStart = (d) => { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth(), 1) }
export const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1)
export const isWeekend = (d) => d.getDay() === 0 || d.getDay() === 6
export const daysBetween = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / 86_400_000)

/** The Monday-first weeks that cover a month, as arrays of 7 dates. */
export function monthGrid(month) {
  const first = monthStart(month)
  const offset = (first.getDay() + 6) % 7
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const start = addDays(first, -offset)
  return Array.from({ length: Math.ceil((offset + daysInMonth) / 7) }, (_, w) => (
    Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d))
  ))
}

// ---------------- iCalendar (.ics) export ----------------

const icsDate = (d) => dayKey(d).replaceAll('-', '')
const icsText = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1')
// Lines longer than 75 characters are folded: continuation lines start with a space (RFC 5545).
const fold = (line) => (line.length <= 74 ? line : line.match(/.{1,73}/gu).join('\r\n '))

/**
 * Builds an iCalendar file of all-day events that Google Calendar, Outlook and Apple Calendar import.
 * @param {{ calendarName: string, events: { uid: string, start: Date, end?: Date, title: string, description?: string }[] }} input
 *   `end` is the last day of a multi-day event (inclusive).
 */
export function buildIcs({ calendarName, events }) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Orchestra//Project Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(calendarName)}`,
  ]
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}@orchestra`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(e.start)}`,
      `DTEND;VALUE=DATE:${icsDate(addDays(e.end ?? e.start, 1))}`, // DTEND is exclusive for all-day events
      `SUMMARY:${icsText(e.title)}`,
    )
    if (e.description) lines.push(`DESCRIPTION:${icsText(e.description)}`)
    lines.push('TRANSP:TRANSPARENT', 'END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return `${lines.map(fold).join('\r\n')}\r\n`
}

export function downloadFile(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
