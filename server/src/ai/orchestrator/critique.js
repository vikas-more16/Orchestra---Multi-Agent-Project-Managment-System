import { ISSUE_CATEGORIES, ISSUE_SEVERITIES, MAX_ISSUES } from '../agents/criticAgent.js'
import { checkPlan } from '../engine/planCheck.js'

/**
 * Plan critique: rule checks and the Critic Agent review a proposed plan, the Planning Agent revises the
 * epics with real problems once, and the revised plan is reviewed again so the manager sees what remains.
 * It never blocks planning: when an agent fails, the plan goes on as it is and the review says why.
 *
 * The agents are passed in (`review`, `revise`), so this runs the same way in tests without an LLM.
 */

export const MAX_REVISIONS = 1
export const MAX_EPICS_REVISED = 6
const MAX_STORED = 30
const RANK = { high: 0, medium: 1, low: 2 }

const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}
const bySeverity = (a, b) => RANK[a.severity] - RANK[b.severity]
const count = (issues, severity) => issues.filter((i) => i.severity === severity).length

/** Every epic gets a unique ref, so an issue points at exactly one epic. */
export function withEpicRefs(proposal) {
  const used = new Set()
  const epics = proposal.epics.map((epic, i) => {
    let ref = String(epic.ref ?? '').trim() || `E${i + 1}`
    while (used.has(ref)) ref = `${ref}'`
    used.add(ref)
    return ref === epic.ref ? epic : { ...epic, ref }
  })
  return { ...proposal, epics }
}

/** The Critic Agent's issues, validated against the plan: unknown epic refs become plan-wide notes. */
export function cleanIssues(raw, proposal) {
  const epics = new Map(proposal.epics.map((e) => [e.ref, e]))
  return (Array.isArray(raw) ? raw : [])
    .map((i) => {
      const epic = epics.get(String(i?.epicRef ?? '').trim())
      return {
        source: 'critic',
        severity: ISSUE_SEVERITIES.includes(i?.severity) ? i.severity : 'medium',
        category: ISSUE_CATEGORIES.includes(i?.category) ? i.category : 'other',
        epicRef: epic?.ref ?? '',
        epicName: epic?.name ?? '',
        target: clip(i?.target, 40),
        problem: clip(i?.problem, 400),
        suggestion: clip(i?.suggestion, 300),
      }
    })
    .filter((i) => i.problem)
    .slice(0, MAX_ISSUES)
}

/**
 * Rule issues first, then the Critic Agent's that add something. When the critic places a requirement
 * no epic covers, the rule issue takes that epic, so the requirement is planned there on revision.
 */
export function mergeIssues(ruleIssues, criticIssues) {
  const rules = ruleIssues.map((i) => ({ ...i }))
  const extra = []
  for (const issue of criticIssues) {
    const uncovered = issue.target && rules.find((r) => r.code === 'uncovered_requirement' && r.target === issue.target)
    if (uncovered) {
      if (issue.epicRef && !uncovered.epicRef) Object.assign(uncovered, { epicRef: issue.epicRef, epicName: issue.epicName })
      continue
    }
    const repeat = rules.some((r) => r.target && r.target === issue.target && r.epicRef === issue.epicRef && r.category === issue.category)
    if (!repeat) extra.push(issue)
  }
  return [...rules, ...extra].sort(bySeverity)
}

/** How many of the plan's requirements an epic's stories deliver. */
const deliveredCount = (stories, planned) => new Set(stories.flatMap((s) => s.brdRefs ?? []).filter((id) => planned.has(id))).size

/** Epics with high or medium issues, the most serious first. */
function epicsToRevise(issues) {
  const byEpic = new Map()
  for (const issue of issues) {
    if (!issue.epicRef || issue.severity === 'low') continue
    if (!byEpic.has(issue.epicRef)) byEpic.set(issue.epicRef, [])
    byEpic.get(issue.epicRef).push(issue)
  }
  return [...byEpic.entries()]
    .sort(([, a], [, b]) => count(b, 'high') - count(a, 'high') || b.length - a.length)
    .slice(0, MAX_EPICS_REVISED)
}

/**
 * @param proposal     { epics: [{ ref, name, brdRefs, stories }] } from the Planning Agent
 * @param requirements the requirements this plan must deliver
 * @param review       async (proposal, ruleIssues) => { summary, issues }: the Critic Agent
 * @param revise       async (epic, issues) => stories: the Planning Agent, output already sanitised
 * @param step         async (message) => void: progress for the run
 * @param maxRevisions revision rounds; 0 only reviews the plan
 * @returns { proposal, review }. Never throws for an agent failure.
 */
export async function critiquePlan({ proposal: input, requirements = [], review, revise, step = async () => {}, maxRevisions = MAX_REVISIONS }) {
  let proposal = withEpicRefs(input)
  const planned = new Set(requirements.map((r) => r.id))
  const say = async (message) => { try { await step(message) } catch { /* progress only */ } }
  const passes = []
  const revised = []
  const kept = []
  let criticError = null

  async function reviewPass(message) {
    await say(message)
    const ruleIssues = checkPlan(proposal, { requirements })
    let criticIssues = []
    let summary = ''
    // After one failure the critic is not called again in this run: the next call would most likely fail too.
    if (!criticError) {
      try {
        const result = await review(proposal, ruleIssues)
        criticIssues = cleanIssues(result?.issues, proposal)
        summary = clip(result?.summary, 600)
      } catch (err) {
        criticError = clip(err?.message || String(err), 240)
      }
    }
    const pass = { issues: mergeIssues(ruleIssues, criticIssues), summary, reviewed: !criticError }
    passes.push(pass)
    return pass
  }

  let pass = await reviewPass('Critic Agent reviewing the plan')
  for (let round = 0; round < maxRevisions; round++) {
    const targets = epicsToRevise(pass.issues)
    if (!targets.length) break
    const epics = [...proposal.epics]
    let changed = false
    for (const [n, [ref, issues]] of targets.entries()) {
      const index = epics.findIndex((e) => e.ref === ref)
      const original = epics[index]
      // A requirement the critic placed in this epic is added to it, so the revision plans it.
      const added = [...new Set(issues.map((i) => i.target).filter((t) => planned.has(t) && !original.brdRefs.includes(t)))]
      const epic = added.length ? { ...original, brdRefs: [...original.brdRefs, ...added] } : original
      await say(`Revising epic ${n + 1} of ${targets.length}: ${epic.name}`)
      try {
        const stories = await revise(epic, issues)
        if (!stories?.length) throw new Error('The revision came back empty.')
        if (deliveredCount(stories, planned) < deliveredCount(original.stories, planned)) {
          throw new Error('The revision dropped requirements the epic delivered.')
        }
        epics[index] = { ...epic, stories }
        revised.push({ ref, name: epic.name, issues: issues.length, added })
        changed = true
      } catch (err) {
        kept.push({ ref, name: original.name, reason: clip(err?.message || String(err), 240) })
      }
    }
    if (!changed) break
    proposal = { ...proposal, epics }
    pass = await reviewPass('Critic Agent checking the revised plan')
  }

  const first = passes[0]
  const last = passes.at(-1)
  return {
    proposal,
    review: {
      reviewedAt: new Date(),
      // Only the critic's latest word describes the final plan; an older summary would be out of date.
      summary: last.reviewed ? last.summary : '',
      criticError,
      found: { total: first.issues.length, high: count(first.issues, 'high') },
      revised,
      kept,
      remaining: { total: last.issues.length, high: count(last.issues, 'high'), medium: count(last.issues, 'medium'), low: count(last.issues, 'low') },
      issues: last.issues.slice(0, MAX_STORED),
    },
  }
}
