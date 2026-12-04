import { useMemo, useState } from 'react'
import { useStudio } from '../store.js'
import { projectDesign, triggersOf } from '../run.js'
import KeyValues from './client-table.jsx'
import ClientResult from './client-result.jsx'
import './client.css'

const BODY_METHODS = ['POST', 'PUT', 'PATCH']
const label = (t) =>
  t.kind === 'http'
    ? `${t.methods.join(', ')} ${t.path} (${t.flow})`
    : t.kind === 'schedule'
      ? `Scheduler (${t.flow})`
      : t.kind === 'file'
        ? `File arrives (${t.flow})`
        : t.kind === 'message'
          ? `Message (${t.flow})`
          : `${t.source} (${t.flow})`

const startForm = (t) => ({
  method: t.methods?.[0] ?? 'GET',
  path: t.path ?? '/',
  query: [],
  headers: [],
  body: '',
  filePath: `${String(t.directory ?? '/').replace(/\/$/, '')}/orders.csv`,
  content: '',
  destination: t.destination ?? '',
  payload: '',
})

const parse = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
const toObject = (rows) => Object.fromEntries(rows.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value]))

function buildTrigger(t, f) {
  if (t.kind === 'http') {
    const http = { method: f.method, path: f.path, query: toObject(f.query), headers: toObject(f.headers) }
    if (BODY_METHODS.includes(f.method) && f.body.trim()) http.body = parse(f.body)
    return { http }
  }
  if (t.kind === 'schedule') return { schedule: { flow: t.flow } }
  if (t.kind === 'file') return { file: { path: f.filePath, content: f.content } }
  if (t.kind === 'message') return { message: { kind: t.source, destination: f.destination, payload: parse(f.payload) } }
  return { source: t.source, payload: parse(f.payload), attributes: {} }
}

export default function ClientView() {
  const { state, designOf, send } = useStudio()
  const [pick, setPick] = useState(0)
  const [forms, setForms] = useState({})
  const triggers = useMemo(
    () => (state.running ? triggersOf(projectDesign(state.project.files, designOf)) : []),
    [state.running, state.project.files, designOf],
  )

  if (!state.running) {
    return <div className="st-cl st-cl-empty">The application is not running. Use Run &gt; Run As &gt; Mule Application, or Debug As, to start it.</div>
  }
  if (!triggers.length) return <div className="st-cl st-cl-empty">Nothing in this application can receive a request.</div>

  const idx = Math.min(pick, triggers.length - 1)
  const t = triggers[idx]
  const key = `${t.flow}:${t.kind}`
  const f = forms[key] ?? startForm(t)
  const up = (patch) => setForms({ ...forms, [key]: { ...f, ...patch } })
  const paused = Boolean(state.session)
  const showBody = t.kind === 'http' && BODY_METHODS.includes(f.method)
  const area = (name, value, field) => (
    <label className="st-cl-field">
      <span className="st-cl-label">{name}</span>
      <textarea aria-label={name} rows={4} value={value} onChange={(e) => up({ [field]: e.target.value })} />
    </label>
  )

  return (
    <div className="st-cl">
      <div className="st-cl-form">
        <label className="st-cl-field">
          <span className="st-cl-label">Send to</span>
          <select name="Send to" aria-label="Send to" value={idx} onChange={(e) => setPick(Number(e.target.value))}>
            {triggers.map((x, i) => <option key={i} value={i}>{label(x)}</option>)}
          </select>
        </label>
        {t.kind === 'http' && (
          <>
            <div className="st-cl-line">
              <select aria-label="Method" value={f.method} onChange={(e) => up({ method: e.target.value })}>
                {t.methods.map((m) => <option key={m}>{m}</option>)}
              </select>
              <input aria-label="URL path" className="st-cl-grow" value={f.path} onChange={(e) => up({ path: e.target.value })} />
            </div>
            <KeyValues label="Query parameters" rows={f.query} onChange={(query) => up({ query })} />
            <KeyValues label="Headers" rows={f.headers} onChange={(headers) => up({ headers })} />
            {showBody && (
              <label className="st-cl-field">
                <span className="st-cl-label">Body</span>
                <textarea aria-label="Body" rows={4} placeholder='{ "customer": "Brightmart" }' value={f.body} onChange={(e) => up({ body: e.target.value })} />
              </label>
            )}
          </>
        )}
        {t.kind === 'schedule' && <div className="st-cl-hint">The Scheduler runs by itself. Fire it once now.</div>}
        {t.kind === 'file' && (
          <>
            <label className="st-cl-field">
              <span className="st-cl-label">File path</span>
              <input aria-label="File path" value={f.filePath} onChange={(e) => up({ filePath: e.target.value })} />
            </label>
            {area('Content', f.content, 'content')}
          </>
        )}
        {t.kind === 'message' && (
          <>
            <label className="st-cl-field">
              <span className="st-cl-label">Destination</span>
              <input aria-label="Destination" value={f.destination} onChange={(e) => up({ destination: e.target.value })} />
            </label>
            {area('Payload', f.payload, 'payload')}
          </>
        )}
        {t.kind === 'source' && area('Payload', f.payload, 'payload')}
        <div className="st-cl-actions">
          <button type="button" className="st-cl-send" disabled={paused} onClick={() => send(buildTrigger(t, f))}>
            {t.kind === 'schedule' ? 'Fire now' : 'Send'}
          </button>
        </div>
      </div>
      <div className="st-cl-out">
        {paused ? (
          <div className="st-cl-note is-warn">Paused at a breakpoint in the debugger. Resume to get the response.</div>
        ) : state.lastResponse ? (
          <ClientResult response={state.lastResponse} />
        ) : (
          <div className="st-cl-hint">No request sent yet.</div>
        )}
      </div>
    </div>
  )
}
