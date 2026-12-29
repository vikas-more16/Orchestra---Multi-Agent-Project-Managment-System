import { Bug, CircleHelp, Lightbulb } from 'lucide-react'

/** Client request types, shared by the public request page and the project's Forms tab. */
export const REQUEST_TYPES = [
  { id: 'change', label: 'Change request', short: 'Change', noun: 'change request', hint: 'A new feature or a change to what is being built', Icon: Lightbulb },
  { id: 'bug', label: 'Bug report', short: 'Bug', noun: 'bug report', hint: 'Something is broken or not working as expected', Icon: Bug },
  { id: 'question', label: 'Question', short: 'Question', noun: 'question', hint: 'Ask the team anything about the project', Icon: CircleHelp },
]
export const REQUEST_TYPE = Object.fromEntries(REQUEST_TYPES.map((t) => [t.id, t]))
export const REQUEST_PRIORITIES = ['Low', 'Medium', 'High', 'Critical']

export const CHANGE_CATEGORIES = [
  'Add new feature',
  'Modify existing behavior',
  'UI / Design / Text update',
  'Workflow / Logic change',
  'Performance / Speed',
  'Integration / Export',
]

export const BUG_CATEGORIES = [
  'Button / link not working',
  'Page not loading / crash',
  'Wrong data or calculation',
  'Layout / visual issue',
  'Login / permission error',
  'Slow or freezing',
  'Form / save error',
]

export const BUG_ENVIRONMENTS = [
  'Desktop browser',
  'Mobile browser',
  'iOS / Android app',
  'API / Integration',
  'Everywhere / Not sure',
]

export const QUESTION_CATEGORIES = [
  'Timeline / Delivery date',
  'Status / Progress update',
  'Feature scope / How it works',
  'Effort / Impact',
  'Technical / Integration',
  'Access / Account',
]
