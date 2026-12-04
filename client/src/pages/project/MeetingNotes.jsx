import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { Modal } from '../../components/Modal'
import { KIND, MEETING_KINDS, openActions, toDateInput } from '../../lib/meetings'
import { fmtDate } from '../../lib/workItems'

/** Meeting notes for the Docs tab: the printable note page and the editor dialog. */

const today = () => new Date().toLocaleDateString('en-CA') // YYYY-MM-DD in local time
const lines = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean)
const isTemplate = (notes) => !notes.trim() || MEETING_KINDS.some((k) => k.template && notes === k.template)
const isDefaultTitle = (title) => !title.trim() || MEETING_KINDS.some((k) => title === k.label)

// ---------------- Printable note ----------------

export function MeetingNoteDoc({ note, project, onToggle, busy }) {
  const open = openActions(note)
  return (
    <>
      <header className="doc-header">
        <p className="doc-kicker">{KIND[note.kind]?.label ?? 'Meeting notes'}</p>
        <h1>{note.title}</h1>
        <dl className="doc-meta">
          <div><dt>Date</dt><dd>{fmtDate(note.date, { dateStyle: 'long' })}</dd></div>
          <div><dt>Project</dt><dd>{project.name} · {project.key}</dd></div>
          <div><dt>Attendees</dt><dd>{note.attendees.length || '—'}</dd></div>
          <div><dt>Action items</dt><dd>{note.actionItems.length ? `${open} open of ${note.actionItems.length}` : '—'}</dd></div>
        </dl>
      </header>

      {note.attendees.length > 0 && (
        <section className="doc-section">
          <h2>Attendees</h2>
          <div className="doc-chips">{note.attendees.map((a) => <span key={a} className="doc-chip">{a}</span>)}</div>
        </section>
      )}

      {note.notes && (
        <section className="doc-section">
          <h2>Notes</h2>
          <p className="meeting-text">{note.notes}</p>
        </section>
      )}

      {note.decisions.length > 0 && (
        <section className="doc-section">
          <h2>Decisions</h2>
          <ul>{note.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul>
        </section>
      )}

      {note.actionItems.length > 0 && (
        <section className="doc-section">
          <h2>Action items</h2>
          <ul className="meeting-actions">
            {note.actionItems.map((a, i) => (
              <li key={i} className={a.done ? 'done' : ''}>
                <label>
                  <input type="checkbox" checked={a.done} disabled={busy} onChange={() => onToggle(i)} />
                  <span>{a.text}</span>
                </label>
                <span className="meeting-owner">{a.owner || 'Unassigned'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="doc-footer">
        {KIND[note.kind]?.label ?? 'Notes'} for {project.name}, recorded in Orchestra on {fmtDate(note.createdAt, { dateStyle: 'long' })}.
        Decisions and action items from the latest notes are shared with the Orchestrator agent.
      </footer>
    </>
  )
}

// ---------------- Editor ----------------

function initialForm(note, memberNames) {
  if (!note) {
    return { kind: 'standup', title: KIND.standup.label, date: today(), attendees: [], others: '', notes: KIND.standup.template, decisions: '', actionItems: [{ text: '', owner: '' }] }
  }
  return {
    kind: note.kind,
    title: note.title,
    date: toDateInput(note.date),
    attendees: note.attendees.filter((a) => memberNames.includes(a)),
    others: note.attendees.filter((a) => !memberNames.includes(a)).join(', '),
    notes: note.notes,
    decisions: note.decisions.join('\n'),
    actionItems: note.actionItems.length ? note.actionItems.map((a) => ({ ...a })) : [{ text: '', owner: '' }],
  }
}

export function MeetingNoteEditor({ note, members, onSave, onClose }) {
  const memberNames = members.map((m) => m.name)
  const [form, setForm] = useState(() => initialForm(note, memberNames))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [fields, setFields] = useState({})
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))

  function changeKind(kind) {
    // Swap in the new template and title only while the user has not written their own yet.
    set({
      kind,
      ...(isTemplate(form.notes) && { notes: KIND[kind].template }),
      ...(isDefaultTitle(form.title) && { title: KIND[kind].label }),
    })
  }

  const toggleAttendee = (name) => set({ attendees: form.attendees.includes(name) ? form.attendees.filter((a) => a !== name) : [...form.attendees, name] })
  const setAction = (i, patch) => set({ actionItems: form.actionItems.map((a, j) => (j === i ? { ...a, ...patch } : a)) })
  const owners = [...new Set([...memberNames, ...form.others.split(',').map((s) => s.trim()).filter(Boolean)])]

  async function submit(e) {
    e.preventDefault()
    setSaving(true)
    setError('')
    setFields({})
    try {
      await onSave({
        kind: form.kind,
        title: form.title,
        date: form.date,
        attendees: [...new Set([...form.attendees, ...form.others.split(',').map((s) => s.trim()).filter(Boolean)])],
        notes: isTemplate(form.notes) && form.notes === KIND[form.kind].template ? '' : form.notes,
        decisions: lines(form.decisions),
        actionItems: form.actionItems.filter((a) => a.text.trim()),
      })
    } catch (err) {
      setError(err.message)
      setFields(err.fields ?? {})
      setSaving(false)
    }
  }

  return (
    <Modal title={note ? 'Edit notes' : 'New meeting notes'} onClose={onClose} width={680}>
      <form className="meeting-form" onSubmit={submit} noValidate>
        {error && <div className="form-alert" role="alert">{error}</div>}

        <div className="meeting-form-row">
          <div className="field">
            <label htmlFor="mn-kind">Type</label>
            <select id="mn-kind" className="text-input" value={form.kind} onChange={(e) => changeKind(e.target.value)}>
              {MEETING_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="mn-date">Date</label>
            <input id="mn-date" type="date" className={`text-input${fields.date ? ' has-error' : ''}`} value={form.date} onChange={(e) => set({ date: e.target.value })} />
          </div>
        </div>

        <div className="field">
          <label htmlFor="mn-title">Title</label>
          <input id="mn-title" className={`text-input${fields.title ? ' has-error' : ''}`} value={form.title} maxLength={120}
            onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Kick-off call with the client" />
        </div>

        <div className="field">
          <span className="meeting-label">Attendees</span>
          {members.length > 0 && (
            <div className="meeting-people">
              {members.map((m) => (
                <button key={m.id} type="button" className={`meeting-person${form.attendees.includes(m.name) ? ' on' : ''}`}
                  aria-pressed={form.attendees.includes(m.name)} onClick={() => toggleAttendee(m.name)}>
                  {m.name}
                </button>
              ))}
            </div>
          )}
          <input className="text-input" value={form.others} onChange={(e) => set({ others: e.target.value })}
            placeholder={members.length ? 'Others, separated by commas (e.g. client name)' : 'Names, separated by commas'} aria-label="Other attendees" />
        </div>

        <div className="field">
          <label htmlFor="mn-notes">Notes</label>
          <textarea id="mn-notes" rows={7} className={`text-input text-area${fields.notes ? ' has-error' : ''}`} value={form.notes} maxLength={5000}
            onChange={(e) => set({ notes: e.target.value })} placeholder="Short notes: what was discussed" />
        </div>

        <div className="field">
          <label htmlFor="mn-decisions">Decisions <small className="muted">one per line</small></label>
          <textarea id="mn-decisions" rows={3} className="text-input text-area" value={form.decisions}
            onChange={(e) => set({ decisions: e.target.value })} placeholder="e.g. Use UPI as the first payment method" />
        </div>

        <div className="field">
          <span className="meeting-label">Action items</span>
          <ul className="meeting-action-rows">
            {form.actionItems.map((a, i) => (
              <li key={i}>
                <input className="text-input" value={a.text} maxLength={300} onChange={(e) => setAction(i, { text: e.target.value })}
                  placeholder="What needs to happen" aria-label={`Action item ${i + 1}`} />
                <select className="text-input" value={a.owner ?? ''} onChange={(e) => setAction(i, { owner: e.target.value })} aria-label={`Owner of action item ${i + 1}`}>
                  <option value="">Unassigned</option>
                  {[...new Set([...owners, ...(a.owner ? [a.owner] : [])])].map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
                <button type="button" className="icon-button" aria-label={`Remove action item ${i + 1}`}
                  onClick={() => set({ actionItems: form.actionItems.filter((_, j) => j !== i) })}><X size={16} /></button>
              </li>
            ))}
          </ul>
          <button type="button" className="link-button" onClick={() => set({ actionItems: [...form.actionItems, { text: '', owner: '' }] })}>
            <Plus size={14} /> Add action item
          </button>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save notes'}</button>
        </div>
      </form>
    </Modal>
  )
}
