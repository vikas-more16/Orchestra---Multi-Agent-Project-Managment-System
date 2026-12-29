import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Logo } from '../components/Logo'
import { RequestForm } from '../components/RequestForm'
import { api } from '../lib/api'
import { REQUEST_TYPE } from '../lib/requests'
import '../styles/dashboard.css'
import '../styles/team.css'
import '../styles/forms.css'

/** Public page behind a project's client request link. No account needed. */
export default function RequestPortal() {
  const { token } = useParams()
  const [project, setProject] = useState(null)
  const [areas, setAreas] = useState([])
  const [error, setError] = useState('')
  const [sent, setSent] = useState(null)

  useEffect(() => {
    let cancelled = false
    api(`/intake/${token}`)
      .then((d) => { if (!cancelled) { setProject(d.project); setAreas(d.areas ?? []) } })
      .catch((err) => { if (!cancelled) setError(err.message) })
    return () => { cancelled = true }
  }, [token])

  async function submit(values) {
    const { request } = await api(`/intake/${token}`, { method: 'POST', body: values })
    setSent(request)
  }

  let body
  if (!project && !error) {
    body = <div className="panel-state"><span className="spinner" /> Loading…</div>
  } else if (!project) {
    body = (
      <>
        <h1>Link not available</h1>
        <p className="invite-text">{error}</p>
      </>
    )
  } else if (sent) {
    body = (
      <>
        <span className="invite-icon invite-icon-ok" aria-hidden="true">✓</span>
        <h1>Request #{sent.number} sent</h1>
        <p className="invite-text">
          Thank you. The <b>{project.name}</b> team has your {REQUEST_TYPE[sent.type]?.noun ?? 'request'}.{' '}
          {sent.type === 'question'
            ? 'They will get back to you soon.'
            : 'Orchestra’s AI is already turning it into tasks and an estimate for the team to review.'}
        </p>
        <button type="button" className="btn-primary request-submit" onClick={() => setSent(null)}>Send another request</button>
      </>
    )
  } else {
    body = (
      <>
        <p className="eyebrow eyebrow-dark">CLIENT REQUESTS · {project.key}</p>
        <h1>Send a request to the {project.name} team</h1>
        <p className="invite-text">Ask for a change, report a bug or ask a question. No account needed.</p>
        <RequestForm onSubmit={submit} areas={areas} askRequester requireRequester idPrefix="client" />
      </>
    )
  }

  return (
    <main className="invite-page">
      <Logo />
      <section className="invite-card request-portal">{body}</section>
      <p className="invite-foot">Powered by <Link to="/">Orchestra</Link> · AI project management</p>
    </main>
  )
}
