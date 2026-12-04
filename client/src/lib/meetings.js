/** Meeting note types and helpers, shared by the Docs tab and the note editor. */
export const MEETING_KINDS = [
  { id: 'standup', label: 'Daily stand-up', template: 'Yesterday:\n- \n\nToday:\n- \n\nBlockers:\n- ' },
  { id: 'planning', label: 'Sprint planning', template: 'Sprint goal:\n\nScope agreed:\n- \n\nRisks and capacity:\n- ' },
  { id: 'client', label: 'Client meeting', template: 'Agenda:\n- \n\nClient feedback:\n- \n\nChanges requested:\n- ' },
  { id: 'review', label: 'Review / retro', template: 'What went well:\n- \n\nWhat to improve:\n- ' },
  { id: 'note', label: 'Quick note', template: '' },
]
export const KIND = Object.fromEntries(MEETING_KINDS.map((k) => [k.id, k]))

export const openActions = (note) => note.actionItems.filter((a) => !a.done).length

/** Dates go to the API as YYYY-MM-DD. */
export const toDateInput = (d) => new Date(d).toISOString().slice(0, 10)

/** Newest meeting first; notes from the same day by when they were written. */
export function sortNotes(notes) {
  return [...notes].sort((a, b) => new Date(b.date) - new Date(a.date) || new Date(b.createdAt) - new Date(a.createdAt))
}
