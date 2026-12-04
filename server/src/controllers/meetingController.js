import mongoose from 'mongoose'
import { audit } from '../ai/audit.js'
import { MEETING_KINDS, MeetingNote } from '../models/MeetingNote.js'
import { HttpError } from '../utils/HttpError.js'

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const list = (v, maxItems, maxLength) => (Array.isArray(v) ? v : []).map((x) => text(x, maxLength)).filter(Boolean).slice(0, maxItems)

/** Validates a meeting note from the Docs tab. Throws a 422 with per-field messages. */
function readNote(body = {}) {
  const fields = {}
  const title = text(body.title, 120)
  if (title.length < 2) fields.title = 'Give the note a short title'
  // Stored at midday UTC so the calendar date reads the same in every time zone.
  const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? new Date(`${body.date}T12:00:00Z`) : null
  if (!date || Number.isNaN(date.getTime())) fields.date = 'Choose the date of the meeting'
  const notes = text(body.notes, 5000)
  const decisions = list(body.decisions, 30, 300)
  const actionItems = (Array.isArray(body.actionItems) ? body.actionItems : [])
    .map((a) => ({ text: text(a?.text, 300), owner: text(a?.owner, 80), done: Boolean(a?.done) }))
    .filter((a) => a.text)
    .slice(0, 30)
  if (!notes && !decisions.length && !actionItems.length) fields.notes = 'Write some notes, a decision or an action item'
  if (Object.keys(fields).length) throw new HttpError(422, Object.values(fields)[0], fields)
  return {
    kind: MEETING_KINDS.includes(body.kind) ? body.kind : 'note',
    title, date, attendees: list(body.attendees, 30, 80), notes, decisions, actionItems,
  }
}

const toPublic = (doc) => {
  const { _id, project, createdBy, __v, ...note } = doc.toObject ? doc.toObject() : doc
  return { id: _id, ...note }
}

async function findNote(req) {
  if (!mongoose.isValidObjectId(req.params.noteId)) throw new HttpError(404, 'Note not found')
  const note = await MeetingNote.findOne({ _id: req.params.noteId, project: req.project._id })
  if (!note) throw new HttpError(404, 'Note not found')
  return note
}

export async function listMeetings(req, res) {
  const notes = await MeetingNote.find({ project: req.project._id }).sort({ date: -1, createdAt: -1 }).limit(200).lean()
  res.json({ notes: notes.map(toPublic) })
}

export async function createMeeting(req, res) {
  const note = await MeetingNote.create({ ...readNote(req.body), project: req.project._id, createdBy: req.user._id })
  await audit(req.project._id, {
    agent: 'manager', action: 'add_meeting_notes', entityType: 'MeetingNote', entityId: note._id,
    decision: `Added notes: ${note.title}`,
    reason: `${note.decisions.length} decision(s) and ${note.actionItems.length} action item(s), shared with the Orchestrator.`,
  })
  res.status(201).json({ note: toPublic(note) })
}

export async function updateMeeting(req, res) {
  const note = await findNote(req)
  note.set(readNote(req.body))
  await note.save()
  res.json({ note: toPublic(note) })
}

export async function deleteMeeting(req, res) {
  const note = await findNote(req)
  await note.deleteOne()
  await audit(req.project._id, {
    agent: 'manager', action: 'delete_meeting_notes', entityType: 'MeetingNote', entityId: note._id,
    decision: `Deleted notes: ${note.title}`, reason: 'Removed by the manager.',
  })
  res.json({ message: 'Note deleted' })
}
