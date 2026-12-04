import { ExternalLink, GitBranch, GitCommitHorizontal } from 'lucide-react'
import { initials } from '../lib/format'
import { PR_STATES, shortSha, timeAgo } from '../lib/development'

export function GhAvatar({ author, size = 22 }) {
  if (!author?.login && !author?.name) return null
  const label = author.login ? `${author.name ?? author.login} (@${author.login})` : author.name
  return author.avatarUrl
    ? <img className="gh-avatar" src={author.avatarUrl} alt="" title={label} width={size} height={size} loading="lazy" referrerPolicy="no-referrer" />
    : <span className="avatar gh-avatar-fallback" style={{ width: size, height: size }} title={label}>{initials(author.name ?? author.login)}</span>
}

/**
 * Task keys an item mentions. Known keys open the task; unknown ones (typos, deleted tasks) are muted.
 * Without a `known` map every key is treated as openable.
 */
export function KeyChips({ keys, known, onOpen, hide }) {
  const shown = keys.filter((k) => k !== hide)
  if (!shown.length) return hide ? null : <span className="no-key" title="Mention a task key to link it">No task</span>
  return (
    <span className="key-chips">
      {shown.map((k) => (!known || known.has(k)
        ? <button key={k} type="button" className="key-badge key-chip" onClick={() => onOpen(k)} title={known?.get(k)?.title}>{k}</button>
        : <span key={k} className="key-badge key-chip key-chip-unknown" title="No work item with this key in the project">{k}</span>))}
    </span>
  )
}

export function PrStatePill({ state }) {
  const s = PR_STATES[state] ?? PR_STATES.open
  return <span className={`pr-pill pr-${state}`}><s.Icon size={12} /> {s.label}</span>
}

const External = ({ href, children, className = 'dev-title' }) => (
  <a className={className} href={href} target="_blank" rel="noreferrer"><span className="dev-title-text">{children}</span><ExternalLink size={11} className="ext" aria-hidden="true" /></a>
)

export function PullRow({ pr, known, onOpen, hideKey, showRepo = true }) {
  const s = PR_STATES[pr.state] ?? PR_STATES.open
  const when = pr.state === 'merged' ? `merged ${timeAgo(pr.mergedAt)}` : pr.state === 'closed' ? `closed ${timeAgo(pr.closedAt)}` : `updated ${timeAgo(pr.updatedAt)}`
  return (
    <li className="dev-row">
      <span className={`dev-icon pr-${pr.state}`} title={s.label}><s.Icon size={16} /></span>
      <span className="dev-main">
        <External href={pr.url}>{pr.title}</External>
        <span className="dev-meta">
          #{pr.ref}{showRepo && <> · {pr.repo}</>} · <code>{pr.headRef}</code> → <code>{pr.baseRef}</code> · {when}
        </span>
      </span>
      <KeyChips keys={pr.keys} known={known} onOpen={onOpen} hide={hideKey} />
      <PrStatePill state={pr.state} />
      <GhAvatar author={pr.author} />
    </li>
  )
}

export function BranchRow({ branch, pull, defaultBranch, known, onOpen, hideKey, showRepo = true }) {
  const isDefault = branch.ref === defaultBranch
  return (
    <li className="dev-row">
      <span className="dev-icon dev-icon-branch"><GitBranch size={16} /></span>
      <span className="dev-main">
        <External href={branch.url}><span className="mono">{branch.ref}</span></External>
        <span className="dev-meta">
          {[
            showRepo && branch.repo,
            isDefault ? 'default branch' : branch.aheadBy != null && (
              <span key="ab">
                <span title={`Commits not on ${defaultBranch ?? 'the default branch'}`}>{branch.aheadBy} ahead</span>,{' '}
                <span title={`Commits on ${defaultBranch ?? 'the default branch'} not on this branch`}>{branch.behindBy} behind</span>
              </span>
            ),
            branch.lastCommitAt && `last commit ${timeAgo(branch.lastCommitAt)}`,
          ].filter(Boolean).map((part, i) => <span key={i}>{i > 0 && ' · '}{part}</span>)}
        </span>
      </span>
      {isDefault ? <span className="pr-pill pr-none">Default</span> : (
        <>
          <KeyChips keys={branch.keys} known={known} onOpen={onOpen} hide={hideKey} />
          {pull ? <PrStatePill state={pull.state} /> : <span className="pr-pill pr-none">No PR</span>}
        </>
      )}
      <GhAvatar author={branch.author} />
    </li>
  )
}

export function CommitRow({ commit, known, onOpen, hideKey, showRepo = true }) {
  return (
    <li className="dev-row">
      <span className="dev-icon dev-icon-commit"><GitCommitHorizontal size={16} /></span>
      <span className="dev-main">
        <External href={commit.url}>{commit.title || '(no message)'}</External>
        <span className="dev-meta">
          <code>{shortSha(commit.sha)}</code>{showRepo && <> · {commit.repo}</>}
          {commit.branches?.length > 0 && <> · on <span className="mono">{commit.branches.slice(0, 2).join(', ')}{commit.branches.length > 2 ? '…' : ''}</span></>}
          {' · '}{commit.author?.name ?? commit.author?.login ?? 'unknown'} · {timeAgo(commit.updatedAt)}
        </span>
      </span>
      <KeyChips keys={commit.keys} known={known} onOpen={onOpen} hide={hideKey} />
      <GhAvatar author={commit.author} />
    </li>
  )
}
