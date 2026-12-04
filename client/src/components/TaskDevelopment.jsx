import { Check, Copy, GitBranch, GitMerge } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { STATUS_LABEL } from '../lib/workItems'
import { BranchRow, CommitRow, PullRow } from './DevItems'

function CopyCommand({ command }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard access denied (e.g. not a secure context): the command stays visible to copy by hand.
    }
  }
  return (
    <div className="copy-command">
      <code>{command}</code>
      <button type="button" className="icon-button" onClick={copy} aria-label="Copy command" title="Copy">
        {copied ? <Check size={15} className="ok" /> : <Copy size={15} />}
      </button>
    </div>
  )
}

/** "Development" section of the task drawer: linked pull requests, branches and commits, and branch creation. */
export function TaskDevelopment({ projectId, item, development, onOpen, onCreated }) {
  const { connected, repos, suggestedBranch, branches, pulls, commits } = development
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState(suggestedBranch)
  const [repoId, setRepoId] = useState(repos[0]?.repoId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState(null)
  const [allCommits, setAllCommits] = useState(false)

  const workable = item.type === 'task' || item.type === 'subtask'
  const canBranch = connected && repos.length > 0 && workable
  const showRepo = repos.length > 1
  const defaultBranchOf = (id) => repos.find((r) => r.repoId === id)?.defaultBranch
  const pullFor = (b) => pulls.find((p) => p.repoId === b.repoId && p.headRef === b.ref)
  const total = branches.length + pulls.length + commits.length

  async function create(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const res = await api(`/projects/${projectId}/work-items/${encodeURIComponent(item.key)}/branch`, { method: 'POST', body: { name: name.trim(), repoId } })
      setCreated(res)
      setCreating(false)
      onCreated()
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  if (!repos.length) {
    return (
      <section className="drawer-section">
        <h3><GitBranch size={14} /> Development</h3>
        <p className="dev-drawer-note">
          Link a GitHub repository on the <Link to={`/projects/${projectId}/development`}>Development</Link> tab to see the branches, commits and pull requests for {item.key} here.
        </p>
      </section>
    )
  }

  return (
    <section className="drawer-section dev-drawer">
      <h3>
        <GitBranch size={14} /> Development {total > 0 && <span className="count">{total}</span>}
        {canBranch && !creating && (
          <button type="button" className="link-button dev-drawer-action" onClick={() => { setCreating(true); setCreated(null) }}>Create branch</button>
        )}
      </h3>

      {pulls.some((p) => p.state === 'merged') && workable && item.status !== 'done' && (
        <div className="banner banner-merged"><GitMerge size={16} />
          <div><strong>Code merged</strong><span>Verify the acceptance criteria, then mark {item.key} done.</span></div>
        </div>
      )}

      {created && (
        <div className="notice notice-ok dev-created">
          <div>
            <strong>Branch <a href={created.branch.url} target="_blank" rel="noreferrer">{created.branch.name}</a> created in {created.branch.repo}.</strong>
            {created.moved && <p>{item.key} moved to {STATUS_LABEL[created.moved]}.</p>}
            <p>Check it out locally:</p>
            <CopyCommand command={created.checkout} />
          </div>
        </div>
      )}

      {creating && (
        <form className="dev-branch-form" onSubmit={create}>
          {repos.length > 1 && (
            <label>
              <span>Repository</span>
              <select className="text-input" value={repoId} onChange={(e) => setRepoId(Number(e.target.value))}>
                {repos.map((r) => <option key={r.repoId} value={r.repoId}>{r.fullName}</option>)}
              </select>
            </label>
          )}
          <label>
            <span>Branch name <small>from {defaultBranchOf(repoId) ?? 'the default branch'}</small></span>
            <input className={`text-input mono${error ? ' has-error' : ''}`} value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} autoFocus />
          </label>
          {error && <p className="field-error">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={() => { setCreating(false); setError('') }}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create branch'}</button>
          </div>
        </form>
      )}

      {total === 0 && !creating && !created && (
        <p className="dev-drawer-note">
          No linked code yet. {canBranch ? 'Create a branch, or mention' : 'Mention'} <code>{item.key}</code> in a branch name, commit message or pull request title.
          {!connected && <> <Link to={`/projects/${projectId}/development`}>Reconnect GitHub</Link> to create branches.</>}
        </p>
      )}

      {pulls.length > 0 && (
        <>
          <p className="dep-label">Pull requests</p>
          <ul className="dev-list dev-list-compact">{pulls.map((p) => <PullRow key={p.id} pr={p} hideKey={item.key} onOpen={onOpen} showRepo={showRepo} />)}</ul>
        </>
      )}
      {branches.length > 0 && (
        <>
          <p className="dep-label">Branches</p>
          <ul className="dev-list dev-list-compact">
            {branches.map((b) => <BranchRow key={b.id} branch={b} pull={pullFor(b)} defaultBranch={defaultBranchOf(b.repoId)} hideKey={item.key} onOpen={onOpen} showRepo={showRepo} />)}
          </ul>
        </>
      )}
      {commits.length > 0 && (
        <>
          <p className="dep-label">Commits</p>
          <ul className="dev-list dev-list-compact">
            {(allCommits ? commits : commits.slice(0, 5)).map((c) => <CommitRow key={c.id} commit={c} hideKey={item.key} onOpen={onOpen} showRepo={showRepo} />)}
          </ul>
          {commits.length > 5 && (
            <button type="button" className="link-button dev-more" onClick={() => setAllCommits(!allCommits)}>
              {allCommits ? 'Show fewer' : `Show all ${commits.length} commits`}
            </button>
          )}
        </>
      )}
    </section>
  )
}
