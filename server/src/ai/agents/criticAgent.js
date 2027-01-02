import { arr, chatJSON, obj, oneOf, str } from '../llm.js'
import { projectDigest, requirementsDigest, teamDigest, userContextDigest } from '../memory/projectMemory.js'

/**
 * Critic Agent: reviews the Planning Agent's plan before the manager sees it or it is written to the
 * backlog. It looks for what needs judgment (missing work, missing dependencies, unrealistic estimates);
 * the structural problems are found by rules first (engine/planCheck.js) and handed to it.
 * It only reports problems. The Orchestrator decides what to send back to the Planning Agent.
 */

export const ISSUE_SEVERITIES = ['high', 'medium', 'low']
export const ISSUE_CATEGORIES = ['coverage', 'missing_work', 'dependency', 'estimate', 'acceptance', 'role', 'duplicate', 'other']
export const MAX_ISSUES = 12
const MODELS = { reviewPlan: { tier: 'planner', reasoning: 'low', maxTokens: 4000 } }

const reviewSchema = obj({
  summary: str('One or two sentences on the overall quality of the plan'),
  issues: arr(obj({
    epicRef: str('ref of the epic the problem is in, e.g. E2. Empty only when it concerns the whole plan'),
    target: str('ref of the task (e.g. T3) or ID of the requirement (e.g. FR-4) the problem is about; empty if neither'),
    severity: oneOf(ISSUE_SEVERITIES, 'high: a requirement would not be delivered, or work cannot proceed as planned. medium: likely rework or a clearly wrong estimate. low: a minor improvement'),
    category: oneOf(ISSUE_CATEGORIES),
    problem: str('What is wrong, in one sentence, citing refs'),
    suggestion: str('The concrete change that fixes it, in one sentence'),
  })),
})

const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

/** The plan as compact text: enough for a reviewer, small enough for the token budget. */
export function planDigest(proposal) {
  const compact = proposal.epics.length > 3
  const lines = []
  for (const e of proposal.epics) {
    lines.push(`Epic ${e.ref} "${clip(e.name, 80)}" [${e.priority}] requirements: ${e.brdRefs.join(', ') || '-'}; depends on: ${e.dependsOn?.join(', ') || '-'}`)
    if (e.objective && !compact) lines.push(`  Objective: ${clip(e.objective, 160)}`)
    for (const s of e.stories) {
      lines.push(`  Story ${s.ref} "${clip(s.title, 110)}" requirements: ${s.brdRefs.join(', ') || '-'}`)
      for (const t of s.tasks) {
        const after = t.dependsOn?.length ? `; after ${t.dependsOn.join(', ')}` : ''
        const criteria = t.acceptanceCriteria.length
          ? ` Criteria: ${t.acceptanceCriteria.slice(0, compact ? 2 : 5).map((c) => clip(c, compact ? 60 : 90)).join(' | ')}`
          : ' No acceptance criteria.'
        const desc = compact ? '' : ` ${clip(t.description, 140)}`
        lines.push(`    ${t.ref} [${t.requiredRole}, ${t.estimateHours} h${t.subtasks.length ? `, ${t.subtasks.length} subtasks` : ''}${after}] ${clip(t.title, 100)}.${desc}${criteria}`)
      }
    }
  }
  return lines.join('\n')
}

const ruleDigest = (issues) => (issues.length
  ? issues.map((i) => `- [${i.severity}]${i.epicRef ? ` ${i.epicRef}` : ''}${i.target ? ` ${i.target}` : ''}: ${i.problem}`).join('\n')
  : '(none)')

/**
 * Reviews a proposed plan. `requirements` are the ones it must deliver; `ruleIssues` were already found
 * by the rule checks. Returns { summary, issues } exactly as the model gave them: the Orchestrator validates.
 */
export async function reviewPlan(ctx, { proposal, requirements, context, ruleIssues = [] }) {
  const ids = new Set(requirements.map((r) => r.id))
  const nfr = context.memory.brd.requirements.filter((r) => !ids.has(r.id) && (r.type === 'non_functional' || r.type === 'constraint'))
  const { data, usage } = await chatJSON({
    ...MODELS.reviewPlan,
    schemaName: 'plan_review',
    schema: reviewSchema,
    system: `You are the Critic Agent of an AI project-management system. A Planning Agent has broken the requirements of a software project into epics, stories and tasks. Review the plan before the project manager sees it, the way an experienced tech lead would.
Look for:
- Requirements whose work is missing or only partly planned (for example the requirement needs a screen and an API, but only the API is planned).
- Technical work the planned tasks clearly need but nobody does (database schema, authentication before protected features, an integration the requirement names).
- Missing dependencies: a task that cannot start before another task in the same epic, but does not depend on it. Also dependencies that are not real.
- Estimates that are clearly unrealistic for the work described, too low or too high.
- Acceptance criteria that cannot be tested, and roles that do not fit the work.
- Non-functional requirements and constraints that the plan ignores where they clearly apply.
Rules:
- Report only problems that would cause a missed requirement, blocked work or real rework. Never ask for features the requirements do not call for, for project-management tasks, or for wording changes.
- The rule checks below have already been found; do not repeat them. The one exception: for a requirement no epic covers, report it with the ref of the epic it belongs to as epicRef and the requirement ID as target.
- Use the exact epic refs, task refs and requirement IDs from the plan.
- At most ${MAX_ISSUES} issues, the most important first. A sound plan has no issues: then return an empty list.`,
    user: `${projectDigest(context)}

Team:
${teamDigest(context.team)}

User instructions and decisions:
${userContextDigest(context.memory)}

Requirements this plan must deliver:
${requirementsDigest(requirements)}

Non-functional requirements and constraints:
${requirementsDigest(nfr, 20) || '(none)'}

The plan:
${planDigest(proposal)}

Already found by the rule checks:
${ruleDigest(ruleIssues)}`,
  })
  ctx.usage(usage)
  return data
}

export const criticAgent = {
  name: 'critic',
  label: 'Critic Agent',
  description: 'Reviews the Planning Agent’s plan for gaps, missing dependencies and unrealistic estimates, and sends it back for revision.',
  skills: { reviewPlan },
  uses: [{ skill: 'reviewPlan', label: 'Reviews a plan for gaps, missing dependencies and unrealistic estimates', ...MODELS.reviewPlan }],
  triggers: ['After the Planning Agent drafts a plan, and again after it revises one'],
  runsWithin: 'planning', // it has no runs of its own: its LLM use is counted on the planning run
}
