import { Globe, KeyRound, Lock, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, apiUrl } from '../lib/api'
import { timeAgo } from '../lib/development'
import { GitHubMark } from './GitHubMark'

const NEW_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo,read:user&description=Orchestra'

function TokenForm({ onConnected }) {
  const [token, setToken] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await api('/github/token', { method: 'POST', body: { token } })
      onConnected(res.connection)
    } catch (err) {
      setError(err.fields?.token ?? err.message)
    }
    setBusy(false)
  }

  return (
    <form className="gh-token-form" onSubmit={submit}>
      <label htmlFor="gh-token">Personal access token</label>
      <div className="gh-token-row">
        <input id="gh-token" className={`text-input mono${error ? ' has-error' : ''}`} type="password" autoComplete="off" spellCheck={false}
          placeholder="ghp_… or github_pat_…" value={token} onChange={(e) => setToken(e.target.value)} />
        <button type="submit" className="btn-secondary" disabled={busy || token.trim().length < 20}>{busy ? 'Checking…' : 'Connect'}</button>
      </div>
      {error && <p className="field-error">{error}</p>}
      <p className="field-note">
        <a href={NEW_TOKEN_URL} target="_blank" rel="noreferrer">Create a classic token</a> with the <code>repo</code> scope, or a fine-grained
        token with read access to contents, metadata and pull requests (add write access to contents to create branches). It is stored encrypted on the server.
      </p>
    </form>
  )
}

/** First step of the Development tab: connect the signed-in manager's GitHub account. */
export function ConnectGitHub({ oauth, returnTo, exampleKey = 'MBP-12', onConnected }) {
  const [showToken, setShowToken] = useState(!oauth)
  return (
    <section className="gh-connect">
      <span className="gh-connect-mark"><GitHubMark size={30} /></span>
      <h2>Connect GitHub</h2>
      <p>
        See every branch, commit and pull request next to the task it belongs to. Orchestra links them by the task key,
        for example <code>{exampleKey}</code> in a branch name, commit message or pull request title, and moves tasks along the board as the code moves.
      </p>
      {oauth && (
        <a className="btn-primary gh-btn link-btn" href={apiUrl(`/github/connect?returnTo=${encodeURIComponent(returnTo)}`)}>
          <GitHubMark size={17} /> Connect with GitHub
        </a>
      )}
      {oauth && !showToken && (
        <button type="button" className="link-button gh-alt" onClick={() => setShowToken(true)}>
          <KeyRound size={14} /> Use a personal access token instead
        </button>
      )}
      {showToken && <TokenForm onConnected={onConnected} />}
    </section>
  )
}

/** Searchable list of the connected account's repositories, with a Link button on each. */
export function RepoPicker({ projectId, linkedIds, onLinked }) {
  const [repos, setRepos] = useState(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [busyId, setBusyId] = useState(null)

  useEffect(() => {
    let cancelled = false
    api('/github/repos')
      .then((res) => { if (!cancelled) setRepos(res.repos) })
      .catch((err) => { if (!cancelled) setError(err.message) })
    return () => { cancelled = true }
  }, [])

  async function link(repo) {
    setBusyId(repo.id)
    setError('')
    try {
      const res = await api(`/projects/${projectId}/development/repos`, { method: 'POST', body: { fullName: repo.fullName } })
      onLinked(res.repo, res.warning)
    } catch (err) {
      setError(err.message)
    }
    setBusyId(null)
  }

  const q = query.trim().toLowerCase()
  const visible = (repos ?? []).filter((r) => !q || r.fullName.toLowerCase().includes(q) || r.description?.toLowerCase().includes(q))

  return (
    <div className="repo-picker">
      <label className="board-search repo-search">
        <Search size={15} />
        <input type="search" placeholder="Search your repositories" aria-label="Search repositories" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
      </label>
      {error && <div className="form-alert" role="alert">{error}</div>}
      {!repos && !error && <div className="panel-state"><span className="spinner" /> Loading repositories…</div>}
      {repos && visible.length === 0 && <p className="menu-empty">{repos.length ? 'No repository matches your search.' : 'This GitHub account has no repositories yet.'}</p>}
      {repos && visible.length > 0 && (
        <ul className="repo-list">
          {visible.map((r) => {
            const linked = linkedIds.has(r.id)
            return (
              <li key={r.id}>
                <span className="repo-vis" title={r.private ? 'Private' : 'Public'}>{r.private ? <Lock size={14} /> : <Globe size={14} />}</span>
                <span className="repo-id">
                  <strong>{r.fullName}</strong>
                  <small>{r.description || 'No description'} · updated {timeAgo(r.updatedAt)}{!r.canPush && ' · read only'}</small>
                </span>
                <button type="button" className="btn-secondary" disabled={linked || busyId !== null} onClick={() => link(r)}>
                  {linked ? 'Linked' : busyId === r.id ? 'Linking…' : 'Link'}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
