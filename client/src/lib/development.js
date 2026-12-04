import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'

export const PR_STATES = {
  open: { label: 'Open', Icon: GitPullRequest },
  draft: { label: 'Draft', Icon: GitPullRequestDraft },
  merged: { label: 'Merged', Icon: GitMerge },
  closed: { label: 'Closed', Icon: GitPullRequestClosed },
}

/** "just now", "5m ago", "3h ago", "2d ago", then a date. */
export function timeAgo(date) {
  if (!date) return '—'
  const s = Math.round((Date.now() - new Date(date)) / 1000)
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`
  if (s < 7 * 86_400) return `${Math.round(s / 86_400)}d ago`
  return new Date(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: s > 300 * 86_400 ? 'numeric' : undefined })
}

export const shortSha = (sha) => String(sha ?? '').slice(0, 7)

/** One line for a board card tooltip: "2 branches · 5 commits · 1 pull request". */
export function devSummaryText(dev) {
  const part = (n, word) => (n ? `${n} ${word}${n === 1 ? '' : word.endsWith('h') ? 'es' : 's'}` : null)
  return [part(dev.branches, 'branch'), part(dev.commits, 'commit'), part(dev.pulls, 'pull request')].filter(Boolean).join(' · ')
}

/** The most telling state of a task's pull requests: open beats merged beats closed. */
export function headlinePrState(pulls) {
  for (const s of ['open', 'draft', 'merged', 'closed']) if (pulls.some((p) => p.state === s)) return s
  return null
}
