import { Bug, CircleHelp, Lightbulb } from 'lucide-react'

/** Client request types, shared by the public request page and the project's Forms tab. */
export const REQUEST_TYPES = [
  { id: 'change', label: 'Change request', short: 'Change', noun: 'change request', hint: 'A new feature or a change to what is being built', Icon: Lightbulb },
  { id: 'bug', label: 'Bug report', short: 'Bug', noun: 'bug report', hint: 'Something is broken or not working as expected', Icon: Bug },
  { id: 'question', label: 'Question', short: 'Question', noun: 'question', hint: 'Ask the team anything about the project', Icon: CircleHelp },
]
export const REQUEST_TYPE = Object.fromEntries(REQUEST_TYPES.map((t) => [t.id, t]))
export const REQUEST_PRIORITIES = ['Low', 'Medium', 'High', 'Critical']
