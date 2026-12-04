/** Formatting and chart helpers for the Reports tab, kept apart from the UI. */

export const HEALTH = {
  on_track: { label: 'On track' },
  at_risk: { label: 'At risk' },
  off_track: { label: 'Off track' },
}

/** The server sends calendar days as "YYYY-MM-DD"; read them as local dates so they never shift a day. */
export function parseDay(key) {
  if (!key) return null
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export const fmtDay = (key, opts = { day: 'numeric', month: 'short' }) => (key ? parseDay(key).toLocaleDateString(undefined, opts) : '—')
export const fmtRange = (from, to) => `${fmtDay(from)} – ${fmtDay(to)}`
export const fmtH = (h) => (h === null || h === undefined ? '—' : `${Math.round(h * 10) / 10} h`)
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
export const todayKey = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A round axis maximum at or above `max`, and evenly spaced ticks from zero up to it. */
export function niceScale(max, count = 4) {
  if (!(max > 0)) return { max: 10, ticks: [0, 5, 10] }
  const raw = max / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)
  const top = Math.ceil(max / step) * step
  const ticks = []
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Math.round(v * 100) / 100)
  return { max: top, ticks }
}

/**
 * Which day labels fit under a chart `colW` px per day: every day, then Mondays, then the first of
 * each month. The first day is labelled too, unless the next label would collide with it.
 */
export function dayLabelFilter(colW, minWidth = 36) {
  if (colW >= minWidth) return () => true
  const roomFor = (days) => days * colW >= minWidth
  if (colW * 7 >= minWidth) return (date, i) => date.getDay() === 1 || (i === 0 && roomFor((8 - date.getDay()) % 7))
  const toNextMonth = (date) => new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate() - date.getDate() + 1
  return (date, i) => date.getDate() === 1 || (i === 0 && roomFor(toNextMonth(date)))
}

/** A status report as plain text, ready to paste into an email or chat. */
export function reportAsText(report, projectName) {
  const lines = [
    `Status report: ${projectName}, ${new Date(report.createdAt).toLocaleDateString(undefined, { dateStyle: 'long' })}`,
    `Health: ${HEALTH[report.health]?.label ?? report.health}`,
    '',
    report.headline,
    '',
    report.summary,
  ]
  const section = (title, items) => {
    if (!items?.length) return
    lines.push('', title, ...items.map((i) => `- ${i}`))
  }
  section('Highlights', report.highlights)
  section('Risks', report.risks)
  section('Next steps', report.nextSteps)
  return lines.join('\n')
}
