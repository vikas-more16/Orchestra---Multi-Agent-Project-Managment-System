/**
 * Task keys in git: a branch, commit or pull request belongs to a task when its name or message
 * mentions the task key, e.g. "feature/MBP-12-login", "MBP-12: add login form", "Fix MBP-12 and MBP-14".
 * Matching ignores case, and "_" or "/" around the key is fine ("mbp-12_login" matches MBP-12).
 */
export function findTaskKeys(projectKey, ...texts) {
  const re = new RegExp(`(?<![A-Za-z0-9])${projectKey}-(\\d{1,6})(?![A-Za-z0-9])`, 'gi')
  const keys = new Set()
  for (const text of texts) {
    for (const m of String(text ?? '').matchAll(re)) keys.add(`${projectKey.toUpperCase()}-${Number(m[1])}`)
  }
  return [...keys]
}

/** A branch name for a task: "MBP-12-add-login-form". Git-safe and short. */
export function branchNameFor(key, title) {
  const slug = String(title ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
  return slug ? `${key}-${slug}` : key
}

/** Git's rules for ref names, simplified to what a branch name may contain. */
export function isValidBranchName(name) {
  return typeof name === 'string'
    && name.length > 0 && name.length <= 200
    && /^[A-Za-z0-9._/-]+$/.test(name)
    && !/(^[/.-])|([/.]$)|\.\.|\/\/|\/\.|@\{|\.lock$/.test(name)
}

/** First line of a commit message, trimmed for display. */
export const commitTitle = (message) => String(message ?? '').split('\n')[0].trim().slice(0, 300)
