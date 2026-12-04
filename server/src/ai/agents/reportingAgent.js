import { arr, chatJSON, obj, str } from '../llm.js'
import { meetingsDigest, projectDigest, teamDigest, userContextDigest } from '../memory/projectMemory.js'

/**
 * The Reporting Agent writes status reports for the manager and stakeholders. It only words the report:
 * every number and the project health come from the metrics engine, and it is told to stay within them.
 */

const MODELS = { writeStatusReport: { tier: 'fast', reasoning: 'low', maxTokens: 3000 } }
const HEALTH_LABEL = { on_track: 'On track', at_risk: 'At risk', off_track: 'Off track' }

const reportSchema = obj({
  headline: str('One sentence, at most 20 words, that tells a stakeholder how the project is doing'),
  summary: str('Two to four sentences: progress, schedule and what matters most right now'),
  highlights: arr(str(), 'Up to 5 things finished or achieved recently, citing task keys'),
  risks: arr(str(), 'Up to 5 things that could delay the project, each with its impact'),
  nextSteps: arr(str(), 'Up to 5 concrete actions for the coming week, naming the person or role when known'),
})

const clean = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const cleanList = (items) => (Array.isArray(items) ? items : []).map((t) => clean(t, 400)).filter(Boolean).slice(0, 6)

export async function writeStatusReport(ctx, { context, facts, metrics, health }) {
  const { data, usage } = await chatJSON({
    ...MODELS.writeStatusReport,
    schemaName: 'status_report',
    schema: reportSchema,
    system: 'You are the Reporting Agent of an AI project-management system. Write a concise status report for the project manager and stakeholders. '
      + 'Use only the facts given: never invent tasks, dates, people or numbers. Cite task keys and dates where they help. '
      + 'The project health has already been decided from the facts; your wording must agree with it. Plain text only, no markdown. Use an empty list when there is nothing to say.',
    user: `${projectDigest(context)}

Team:
${teamDigest(context.team)}

Current state:
${facts}

Metrics:
${metrics}

Project health: ${HEALTH_LABEL[health.health]}. ${health.reasons.join(' ')}

User context:
${userContextDigest(context.memory)}

Meeting notes (newest first):
${meetingsDigest(context.meetings)}

Write today's status report.`,
  })
  ctx.usage(usage)
  return {
    headline: clean(data.headline, 300),
    summary: clean(data.summary, 2000),
    highlights: cleanList(data.highlights),
    risks: cleanList(data.risks),
    nextSteps: cleanList(data.nextSteps),
  }
}

export const reportingAgent = {
  name: 'reporting',
  label: 'Reporting Agent',
  description: 'Writes status reports from the measured progress, velocity, schedule and risks.',
  skills: { writeStatusReport },
  uses: [{ skill: 'writeStatusReport', label: 'Words a status report from the measured progress and health', ...MODELS.writeStatusReport }],
  triggers: ['You press “Write status report” on the Reports tab'],
  settingsNote: 'Nothing to set: it writes a report only when you ask for one.',
}
