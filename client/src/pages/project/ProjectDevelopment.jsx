import {
  Ellipsis, ExternalLink, GitBranch, GitCommitHorizontal, GitPullRequest, Globe, Lock, Plus, RefreshCw, Search, Unlink, Webhook,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BranchRow, CommitRow, GhAvatar, PrStatePill, PullRow } from '../../components/DevItems'
import { ConnectGitHub, RepoPicker } from '../../components/GitHubConnect'
import { GitHubMark } from '../../components/GitHubMark'
import { Menu } from '../../components/Menu'
import { ConfirmModal, Modal } from '../../components/Modal'
import { TaskDrawer } from '../../components/TaskDrawer'
import { useWorkItems } from '../../hooks/useWorkItems'
import { api, apiUrl } from '../../lib/api'
import { headlinePrState, timeAgo } from '../../lib/development'
import { initials } from '../../lib/format'
import { STATUS_LABEL } from '../../lib/workItems'

const VIEWS = [
  { id: 'tasks', label: 'By task' },
  { id: 'pulls', label: 'Pull requests', Icon: GitPullRequest },
  { id: 'branches', label: 'Branches', Icon: GitBranch },
  { id: 'commits', label: 'Commits', Icon: GitCommitHorizontal },
]
const DAY = 86_400_000
const within = (date, ms) => date && Date.now() - new Date(date) < ms

function RepoChip({ repo, onUnlink, canSync }) {
  return (
    <div className={`repo-chip${repo.syncError ? ' has-error' : ''}`}>
      {repo.private ? <Lock size={13} /> : <Globe size={13} />}
      <a href={repo.htmlUrl} target="_blank" rel="noreferrer">{repo.fullName}</a>
      {repo.webhook && <Webhook size={13} className="live" aria-label="Live updates" />}
      <small title={repo.lastSyncedAt ? new Date(repo.lastSyncedAt).toLocaleString() : undefined}>
        {repo.syncError ? 'sync failed' : repo.lastSyncedAt ? `synced ${timeAgo(repo.lastSyncedAt)}` : canSync ? 'syncing…' : 'not synced'}
      </small>
      <Menu
        align="right"
        trigger={(props) => <button type="button" className="ptab-more" aria-label={`Options for ${repo.fullName}`} {...props}><Ellipsis size={15} /></button>}
      >
        {(close) => (
          <>
            <a role="menuitem" className="menu-link" href={repo.htmlUrl} target="_blank" rel="noreferrer" onClick={close}><ExternalLink size={15} /> Open on GitHub</a>
            <button type="button" role="menuitem" className="danger" onClick={() => { close(); onUnlink(repo) }}><Unlink size={15} /> Unlink from project</button>
          </>
        )}
      </Menu>
    </div>
  )
}

function TaskActivityRow({ row, member, onOpen }) {
  const { item, dev, prState, last } = row
  return (
    <li className="dev-task-row">
      <button type="button" className="dev-task-title" onClick={() => onOpen(item.key)}>
        <span className="key-badge">{item.key}</span><span>{item.title}</span>
      </button>
      <span className={`status-pill status-pill-${item.status}`}>{STATUS_LABEL[item.status]}</span>
      <span className="dev-counts">
        <span title="Branches"><GitBranch size={14} /> {dev.branches}</span>
        <span title="Commits"><GitCommitHorizontal size={14} /> {dev.commits}</span>
        <span title="Pull requests"><GitPullRequest size={14} /> {dev.pulls}</span>
      </span>
      <span className="dev-task-pr">
        {prState ? <PrStatePill state={prState} /> : <span className="pr-pill pr-none">No PR</span>}
        {prState === 'merged' && item.status !== 'done' && <span className="ready-tag" title="The code is merged: verify the acceptance criteria and mark the task done">Ready to verify</span>}
      </span>
      <span className="dev-when">{last ? timeAgo(last) : '—'}</span>
      {member ? <span className="avatar avatar-active" title={member.name}>{initials(member.name)}</span> : <span className="avatar-spacer" />}
    </li>
  )
}

function HowLinkingWorks({ exampleKey, autoTransition, webhooks }) {
  return (
    <section className="card dev-help">
      <h2>How linking works</h2>
      <p className="card-text">Mention a task key anywhere below and the work shows up on that task. Keys are not case sensitive.</p>
      <dl className="dev-help-list">
        <div><dt>Branch</dt><dd><code>git checkout -b {exampleKey}-login-form</code></dd></div>
        <div><dt>Commit</dt><dd><code>git commit -m "{exampleKey} Add login form validation"</code></dd></div>
        <div><dt>Pull request</dt><dd><code>{exampleKey} Login form</code> as the title, or open it from a task branch</dd></div>
      </dl>
      <p className="card-text small-note">
        {autoTransition
          ? 'Automatic moves are on: a new branch, commit or draft pull request moves a To Do task to In Progress, and an opened pull request moves it to In Review. Marking a task Done stays with you, after you verify its acceptance criteria.'
          : 'Automatic moves are off: tasks only change status when someone moves them.'}
        {' '}{webhooks ? 'GitHub notifies Orchestra of every push and pull request as it happens.' : 'Orchestra checks GitHub every few minutes and whenever you open this tab.'}
      </p>
    </section>
  )
}

export default function ProjectDevelopment({ project }) {
  const [params, setParams] = useSearchParams()
  const { data: work, reload: reloadWork } = useWorkItems(project.id)
  const [dev, setDev] = useState(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [flash, setFlash] = useState(() => {
    const g = params.get('github')
    if (!g) return null
    return g === 'connected' ? { ok: true, text: 'GitHub is connected. Link a repository to start.' } : { ok: false, text: params.get('message') || 'GitHub could not be connected.' }
  })
  const [actionError, setActionError] = useState('')
  const [syncBusy, setSyncBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [confirm, setConfirm] = useState(null) // { kind: 'unlink', repo } | { kind: 'disconnect' }
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [repoFilter, setRepoFilter] = useState('all')
  const [linkedOnly, setLinkedOnly] = useState(false)
  const [showReconnect, setShowReconnect] = useState(false)
  const wasSyncing = useRef(false)

  const view = VIEWS.some((v) => v.id === params.get('view')) ? params.get('view') : 'tasks'
  const openKey = params.get('task')
  const openTask = (key) => setParams((p) => { p.set('task', key); return p })
  const closeTask = () => setParams((p) => { p.delete('task'); return p })
  const reload = () => setVersion((v) => v + 1)

  // Coming back from GitHub's OAuth page: the result was read into `flash`; drop it from the URL.
  useEffect(() => {
    if (params.has('github')) setParams((p) => { p.delete('github'); p.delete('message'); return p }, { replace: true })
  }, [params, setParams])

  useEffect(() => {
    let cancelled = false
    api(`/projects/${project.id}/development`)
      .then((res) => {
        if (cancelled) return
        setDev(res)
        setError('')
        // A background sync just finished: statuses on the board may have moved.
        if (wasSyncing.current && !res.syncing) reloadWork()
        wasSyncing.current = res.syncing
      })
      .catch((err) => { if (!cancelled) setError(err.message) })
    return () => { cancelled = true }
  }, [project.id, version, reloadWork])

  // Poll while a sync runs in the background.
  const syncing = Boolean(dev?.syncing)
  useEffect(() => {
    if (!syncing) return undefined
    const timer = setTimeout(() => setVersion((v) => v + 1), 2500)
    return () => clearTimeout(timer)
  }, [syncing, version])

  const model = useMemo(() => {
    if (!dev || !work) return null
    const known = new Map(work.items.map((i) => [i.key, i]))
    const members = new Map(work.members.map((m) => [m.id, m]))
    const { branches, pulls, commits } = dev.activity
    const lastByKey = new Map()
    const pullsByKey = new Map()
    const touch = (keys, date) => {
      for (const k of keys) if (date && (!lastByKey.has(k) || new Date(date) > lastByKey.get(k))) lastByKey.set(k, new Date(date))
    }
    for (const b of branches) touch(b.keys, b.lastCommitAt)
    for (const c of commits) touch(c.keys, c.updatedAt)
    for (const p of pulls) {
      touch(p.keys, p.updatedAt)
      for (const k of p.keys) { if (!pullsByKey.has(k)) pullsByKey.set(k, []); pullsByKey.get(k).push(p) }
    }
    const taskRows = work.items.filter((i) => i.dev).map((item) => {
      const prs = pullsByKey.get(item.key) ?? []
      const prState = headlinePrState(prs) ?? (item.dev.openPulls ? 'open' : item.dev.mergedPulls ? 'merged' : item.dev.pulls ? 'closed' : null)
      return { item, dev: item.dev, prState, last: lastByKey.get(item.key) }
    }).sort((a, b) => (b.last ?? 0) - (a.last ?? 0))
    const tasks = work.items.filter((i) => i.type === 'task')
    const defaults = new Set(dev.repos.map((r) => `${r.repoId}:${r.defaultBranch}`))
    const isDefault = (b) => defaults.has(`${b.repoId}:${b.ref}`)
    const pullByBranch = new Map()
    for (const p of pulls) if (!pullByBranch.has(`${p.repoId}:${p.headRef}`)) pullByBranch.set(`${p.repoId}:${p.headRef}`, p)
    return {
      known, members, taskRows, pullByBranch, isDefault,
      noCode: tasks.filter((t) => (t.status === 'in_progress' || t.status === 'in_review') && !t.dev),
      stats: {
        openPulls: pulls.filter((p) => p.state === 'open' || p.state === 'draft').length,
        merged30: pulls.filter((p) => p.state === 'merged' && within(p.mergedAt, 30 * DAY)).length,
        taskBranches: branches.filter((b) => b.keys.length).length,
        commits7: commits.filter((c) => within(c.updatedAt, 7 * DAY)).length,
        tasksWithCode: tasks.filter((t) => t.dev).length,
        tasks: tasks.length,
        unlinked: branches.filter((b) => !b.keys.length && !isDefault(b)).length + pulls.filter((p) => !p.keys.length).length + commits.filter((c) => !c.keys.length).length,
      },
    }
  }, [dev, work])

  async function syncNow() {
    setSyncBusy(true)
    setActionError('')
    try {
      const r = await api(`/projects/${project.id}/development/sync`, { method: 'POST' })
      const moved = r.moved.map((m) => `${m.key} → ${STATUS_LABEL[m.status]}`).join(', ')
      if (r.errors.length) setFlash({ ok: false, text: r.errors.join(' ') })
      else setFlash({ ok: true, text: `Synced ${r.repos} repositor${r.repos === 1 ? 'y' : 'ies'}: ${r.pulls} pull requests, ${r.branches} branches, ${r.commits} commits checked.${moved ? ` Moved ${moved}.` : ''}` })
      reloadWork()
    } catch (err) {
      setActionError(err.message)
    }
    reload()
    setSyncBusy(false)
  }

  async function setAuto(autoTransition) {
    setDev((d) => ({ ...d, autoTransition }))
    try {
      await api(`/projects/${project.id}/development/settings`, { method: 'PUT', body: { autoTransition } })
    } catch (err) {
      setDev((d) => ({ ...d, autoTransition: !autoTransition }))
      setActionError(err.message)
    }
  }

  async function runConfirm() {
    setConfirmBusy(true)
    try {
      if (confirm.kind === 'unlink') {
        await api(`/projects/${project.id}/development/repos/${confirm.repo.repoId}`, { method: 'DELETE' })
        setFlash({ ok: true, text: `${confirm.repo.fullName} is no longer linked to this project.` })
      } else {
        await api('/github/connection', { method: 'DELETE' })
        setFlash({ ok: true, text: 'GitHub is disconnected. Linked repositories stay on the project until you reconnect.' })
      }
      setConfirm(null)
      reload()
      reloadWork()
    } catch (err) {
      setActionError(err.message)
      setConfirm(null)
    }
    setConfirmBusy(false)
  }

  if (error) return <div className="form-alert" role="alert">{error}</div>
  if (!dev || !model) return <div className="panel-state"><span className="spinner" /> Loading development activity…</div>

  const connected = Boolean(dev.connection)
  const linkedIds = new Set(dev.repos.map((r) => r.repoId))
  const exampleKey = work.items.find((i) => i.type === 'task')?.key ?? `${project.key}-1`
  const returnTo = `/projects/${project.id}/development`

  const flashBox = flash && (
    <div className={`notice ${flash.ok ? 'notice-ok' : 'notice-warn'}`} role="status">
      <div><strong>{flash.text}</strong></div>
      <button type="button" className="icon-button" onClick={() => setFlash(null)} aria-label="Dismiss">×</button>
    </div>
  )

  if (!connected && dev.repos.length === 0) {
    return (
      <>
        {flashBox}
        <ConnectGitHub exampleKey={exampleKey} oauth={dev.oauth} returnTo={returnTo} onConnected={() => { setFlash({ ok: true, text: 'GitHub is connected. Link a repository to start.' }); reload() }} />
      </>
    )
  }

  if (connected && dev.repos.length === 0) {
    return (
      <>
        {flashBox}
        <section className="gh-connect gh-connect-left">
          <div className="gh-account">
            <GhAvatar author={dev.connection} size={28} />
            <span>Connected as <strong>@{dev.connection.login}</strong></span>
            <button type="button" className="link-button" onClick={() => setConfirm({ kind: 'disconnect' })}>Disconnect</button>
          </div>
          <h2>Link a repository</h2>
          <p>Choose the repositories this project's code lives in. You can link more than one, for example a frontend and a backend.</p>
          <RepoPicker projectId={project.id} linkedIds={linkedIds} onLinked={(repo, warning) => { setFlash(warning ? { ok: false, text: warning } : { ok: true, text: `${repo.fullName} is linked. Importing its branches, commits and pull requests…` }); reload() }} />
        </section>
        {confirm && <ConfirmModal title="Disconnect GitHub?" message="Orchestra will stop syncing your repositories until you connect again." confirmLabel="Disconnect" danger busy={confirmBusy} onConfirm={runConfirm} onClose={() => setConfirm(null)} />}
      </>
    )
  }

  // ---------- Main view ----------
  const q = query.trim().toLowerCase()
  const matches = (x, ...texts) => (repoFilter === 'all' || String(x.repoId) === repoFilter)
    && (!linkedOnly || x.keys.length > 0)
    && (!q || texts.some((t) => t?.toLowerCase().includes(q)) || x.keys.some((k) => k.toLowerCase().includes(q)))
  const pulls = dev.activity.pulls.filter((p) => matches(p, p.title, p.headRef, `#${p.ref}`, p.author?.login))
  const branches = dev.activity.branches.filter((b) => matches(b, b.ref, b.author?.login))
  const commits = dev.activity.commits.filter((c) => matches(c, c.title, c.sha, c.author?.name, c.author?.login))
  const taskRows = model.taskRows.filter((r) => !q || r.item.key.toLowerCase().includes(q) || r.item.title.toLowerCase().includes(q))
  const { stats } = model
  const repoName = new Map(dev.repos.map((r) => [r.repoId, r]))
  const defaultBranchOf = (repoId) => repoName.get(repoId)?.defaultBranch
  const failing = dev.repos.filter((r) => r.syncError)

  return (
    <div className="dev-page">
      {flashBox}
      {actionError && <div className="form-alert" role="alert">{actionError}</div>}
      {!connected && (
        <div className="banner banner-vacant"><GitHubMark size={16} />
          <div>
            <strong>GitHub is not connected</strong>
            <span>The activity below is from the last sync. <a href={dev.oauth ? apiUrl(`/github/connect?returnTo=${encodeURIComponent(returnTo)}`) : '#gh-reconnect'} onClick={dev.oauth ? undefined : (e) => { e.preventDefault(); setShowReconnect(true) }}>Reconnect GitHub</a> to resume syncing.</span>
          </div>
        </div>
      )}
      {!connected && showReconnect && <ConnectGitHub exampleKey={exampleKey} oauth={false} returnTo={returnTo} onConnected={() => { setShowReconnect(false); setFlash({ ok: true, text: 'GitHub is connected again.' }); reload() }} />}
      {failing.map((r) => (
        <div key={r.repoId} className="banner banner-risk"><RefreshCw size={16} />
          <div><strong>Could not sync {r.fullName}</strong><span>{r.syncError}</span></div>
        </div>
      ))}

      <div className="dev-head">
        <div className="dev-repos">
          {dev.repos.map((r) => <RepoChip key={r.repoId} repo={r} canSync={connected} onUnlink={(repo) => setConfirm({ kind: 'unlink', repo })} />)}
          {connected && (
            <button type="button" className="repo-add" onClick={() => setAdding(true)}><Plus size={15} /> Add repository</button>
          )}
        </div>
        {connected && (
          <div className="dev-actions">
            <label className="check-line dev-auto" title="A new branch or commit moves a To Do task to In Progress; an opened pull request moves it to In Review.">
              <input type="checkbox" checked={dev.autoTransition} onChange={(e) => setAuto(e.target.checked)} /> Move tasks automatically
            </label>
            <button type="button" className="btn-secondary dev-sync" onClick={syncNow} disabled={syncBusy || syncing}>
              <RefreshCw size={15} className={syncBusy || syncing ? 'spin' : ''} /> {syncBusy || syncing ? 'Syncing…' : 'Sync now'}
            </button>
            <Menu
              align="right"
              trigger={(props) => (
                <button type="button" className="gh-account-button" aria-label="GitHub account" {...props}>
                  <GhAvatar author={dev.connection} size={26} />
                </button>
              )}
            >
              {(close) => (
                <>
                  <p className="menu-title">Connected as @{dev.connection.login}</p>
                  <a role="menuitem" className="menu-link" href={`https://github.com/${dev.connection.login}`} target="_blank" rel="noreferrer" onClick={close}><ExternalLink size={15} /> View GitHub profile</a>
                  <button type="button" role="menuitem" className="danger" onClick={() => { close(); setConfirm({ kind: 'disconnect' }) }}><Unlink size={15} /> Disconnect GitHub</button>
                </>
              )}
            </Menu>
          </div>
        )}
      </div>

      <div className="stat-row stat-row-6 dev-stats">
        <div className="stat"><strong>{stats.openPulls}</strong><span>Open pull requests</span></div>
        <div className="stat"><strong>{stats.merged30}</strong><span>Merged in 30 days</span></div>
        <div className="stat"><strong>{stats.taskBranches}</strong><span>Task branches</span></div>
        <div className="stat"><strong>{stats.commits7}</strong><span>Commits this week</span></div>
        <div className="stat"><strong>{stats.tasksWithCode}<small>/{stats.tasks}</small></strong><span>Tasks with code</span></div>
        <div className="stat" title="Branches, commits and pull requests that do not mention a task key"><strong>{stats.unlinked}</strong><span>Not linked to a task</span></div>
      </div>

      <div className="dev-toolbar">
        <div className="segmented" role="tablist" aria-label="Development views">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" role="tab" aria-selected={view === v.id} className={view === v.id ? 'active' : ''}
              onClick={() => setParams((p) => { if (v.id === 'tasks') p.delete('view'); else p.set('view', v.id); return p })}>
              {v.Icon && <v.Icon size={14} />}{v.label}
            </button>
          ))}
        </div>
        <label className="board-search">
          <Search size={15} />
          <input type="search" placeholder={view === 'tasks' ? 'Search tasks' : 'Search activity'} title="Search by title, branch, author, commit or task key" aria-label="Search development activity" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {view !== 'tasks' && dev.repos.length > 1 && (
          <select className="text-input dev-select" value={repoFilter} onChange={(e) => setRepoFilter(e.target.value)} aria-label="Repository">
            <option value="all">All repositories</option>
            {dev.repos.map((r) => <option key={r.repoId} value={String(r.repoId)}>{r.fullName}</option>)}
          </select>
        )}
        {view !== 'tasks' && (
          <label className="check-line dev-linked-only"><input type="checkbox" checked={linkedOnly} onChange={(e) => setLinkedOnly(e.target.checked)} /> Linked to tasks only</label>
        )}
      </div>

      {syncing && dev.activity.branches.length === 0 && (
        <div className="panel-state"><span className="spinner" /> Importing branches, commits and pull requests from GitHub…</div>
      )}

      {view === 'tasks' && (
        taskRows.length === 0 ? (
          !syncing && <div className="backlog-empty">{q ? 'No task matches your search.' : `No task has linked code yet. Mention a task key such as ${exampleKey} in a branch, commit or pull request.`}</div>
        ) : (
          <ul className="dev-list dev-task-list">
            <li className="dev-task-row dev-list-head" aria-hidden="true">
              <span>Task</span><span>Status</span><span>Code</span><span>Pull request</span><span>Activity</span><span />
            </li>
            {taskRows.map((row) => <TaskActivityRow key={row.item._id} row={row} member={model.members.get(row.item.assignee)} onOpen={openTask} />)}
          </ul>
        )
      )}
      {view === 'tasks' && model.noCode.length > 0 && !q && (
        <section className="dev-nocode">
          <h3>In progress without linked code <span className="count">{model.noCode.length}</span></h3>
          <p className="muted">Open a task to create its branch, or ask the assignee to mention the key in their commits.</p>
          <div className="key-chips">
            {model.noCode.slice(0, 12).map((t) => (
              <button key={t._id} type="button" className="key-link dev-nocode-item" onClick={() => openTask(t.key)}>
                <span className="key-badge">{t.key}</span> {t.title}
              </button>
            ))}
          </div>
        </section>
      )}

      {view === 'pulls' && (pulls.length === 0
        ? !syncing && <div className="backlog-empty">No pull requests{q || linkedOnly ? ' match these filters' : ' yet'}.</div>
        : <ul className="dev-list">{pulls.map((p) => <PullRow key={p.id} pr={p} known={model.known} onOpen={openTask} showRepo={dev.repos.length > 1} />)}</ul>)}

      {view === 'branches' && (branches.length === 0
        ? !syncing && <div className="backlog-empty">No branches{q || linkedOnly ? ' match these filters' : ' yet'}.</div>
        : (
          <ul className="dev-list">
            {branches.map((b) => (
              <BranchRow key={b.id} branch={b} pull={model.pullByBranch.get(`${b.repoId}:${b.ref}`)} defaultBranch={defaultBranchOf(b.repoId)}
                known={model.known} onOpen={openTask} showRepo={dev.repos.length > 1} />
            ))}
          </ul>
        ))}

      {view === 'commits' && (commits.length === 0
        ? !syncing && <div className="backlog-empty">No commits{q || linkedOnly ? ' match these filters' : ' in the last 90 days'}.</div>
        : <ul className="dev-list">{commits.map((c) => <CommitRow key={c.id} commit={c} known={model.known} onOpen={openTask} showRepo={dev.repos.length > 1} />)}</ul>)}

      <HowLinkingWorks exampleKey={exampleKey} autoTransition={dev.autoTransition} webhooks={dev.webhooks && dev.repos.some((r) => r.webhook)} />

      {adding && (
        <Modal title="Link a repository" onClose={() => setAdding(false)} width={620}>
          <RepoPicker projectId={project.id} linkedIds={linkedIds} onLinked={(repo, warning) => {
            setAdding(false)
            setFlash(warning ? { ok: false, text: warning } : { ok: true, text: `${repo.fullName} is linked. Importing its branches, commits and pull requests…` })
            reload()
          }} />
        </Modal>
      )}
      {confirm?.kind === 'unlink' && (
        <ConfirmModal title={`Unlink ${confirm.repo.fullName}?`} danger busy={confirmBusy} confirmLabel="Unlink" onConfirm={runConfirm} onClose={() => setConfirm(null)}
          message="Its branches, commits and pull requests will be removed from this project. Nothing changes on GitHub, and you can link it again later." />
      )}
      {confirm?.kind === 'disconnect' && (
        <ConfirmModal title="Disconnect GitHub?" danger busy={confirmBusy} confirmLabel="Disconnect" onConfirm={runConfirm} onClose={() => setConfirm(null)}
          message="Orchestra will stop syncing your repositories and remove the webhooks it created. Linked repositories and their history stay on your projects." />
      )}
      {openKey && (
        <TaskDrawer projectId={project.id} itemKey={openKey} onClose={closeTask} onOpen={openTask} onChanged={() => { reloadWork(); reload() }} />
      )}
    </div>
  )
}
