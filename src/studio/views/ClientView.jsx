import { useEffect, useMemo, useRef, useState } from 'react'
import { useStudio } from '../store.js'
import { useHost } from '../host.js'
import { projectDesign, scenarioOf, triggersOf } from '../run.js'
import KeyValues from './client-table.jsx'
import ClientResult, { tone } from './client-result.jsx'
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
  headers: [{ key: 'Content-Type', value: 'application/json', on: false }],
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
const toObject = (rows) => Object.fromEntries(rows.filter((r) => r.on !== false && r.key.trim()).map((r) => [r.key.trim(), r.value]))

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

const showBodyFor = (f) => BODY_METHODS.includes(f.method)
const jsonHint = (text) => {
  if (!text.trim()) return null
  try {
    JSON.parse(text)
    return { ok: true, text: 'Valid JSON' }
  } catch (e) {
    return { ok: false, text: `Not valid JSON: ${String(e.message).replace(/^JSON\.parse: /, '')}. It is sent as text.` }
  }
}

const SAVED_KEY = 'studio.client.saved'
const loadSaved = () => {
  try {
    return JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]')
  } catch {
    return []
  }
}
const describe = (tr) =>
  tr.http ? `${tr.http.method} ${tr.http.path}${Object.keys(tr.http.query).length ? `?${new URLSearchParams(tr.http.query)}` : ''}`
    : tr.schedule ? `Scheduler ${tr.schedule.flow}`
      : tr.file ? `File ${tr.file.path}`
        : tr.message ? `${tr.message.kind} ${tr.message.destination}`
          : tr.source

export default function ClientView() {
  const { state, designOf, send, setScenarioCase } = useStudio()
  const host = useHost()
  // a lab task brings the backend of the lab, failure cases to switch on, and requests worth sending
  const cases = host?.task?.cases ?? []
  const suggested = (host?.task?.requests ?? []).map((r) => ({ name: r.label, trigger: r.http ? { http: { query: {}, headers: {}, ...r.http } } : r.trigger ?? r }))
  const [pick, setPick] = useState(0)
  const [forms, setForms] = useState({})
  const [sending, setSending] = useState(false)
  const [history, setHistory] = useState([])
  const [saved, setSaved] = useState(loadSaved)
  const [side, setSide] = useState('History')
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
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
  const port = scenarioOf(state.project.files).properties?.['http.port'] || '8081'
  const base = `http://localhost:${port}`
  const paths = [...new Set(triggers.filter((x) => x.kind === 'http').map((x) => x.path))]
  const doSend = (trigger) => {
    if (sending) return
    setSending(true)
    timer.current = setTimeout(() => {
      const r = send(trigger)
      setHistory((h) => [{ id: Date.now(), trigger, text: describe(trigger), status: r?.result?.response?.status ?? (r?.paused ? 'paused' : '-') }, ...h].slice(0, 15))
      setSending(false)
    }, 150)
  }
  const save = () => {
    const trigger = buildTrigger(t, f)
    const name = window.prompt('Name of the saved request', describe(trigger))
    if (!name) return
    const next = [{ name, trigger }, ...saved.filter((x) => x.name !== name)]
    setSaved(next)
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify(next))
    } catch {
      /* the list stays for this session */
    }
  }
  const unsave = (name) => {
    const next = saved.filter((x) => x.name !== name)
    setSaved(next)
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify(next))
    } catch {
      /* ignore */
    }
  }
  const hint = t.kind === 'http' && showBodyFor(f) ? jsonHint(f.body) : null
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
        {cases.length > 0 && (
          <label className="st-cl-field">
            <span className="st-cl-label">Failure scenario</span>
            <select aria-label="Failure scenario" value={state.scenarioCase} onChange={(e) => setScenarioCase(e.target.value)}>
              <option value="">Normal: every system answers</option>
              {cases.map((c) => <option key={c.label} value={c.label}>{c.label}</option>)}
            </select>
          </label>
        )}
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
              <span className="st-cl-base" title="The base URL of the HTTP Listener config">{base}</span>
              <input aria-label="URL path" className="st-cl-grow" list="st-cl-paths" value={f.path} onChange={(e) => up({ path: e.target.value })} />
              <datalist id="st-cl-paths">{paths.map((p) => <option key={p} value={p} />)}</datalist>
            </div>
            <KeyValues label="Query parameters" rows={f.query} onChange={(query) => up({ query })} />
            <KeyValues label="Headers" rows={f.headers} onChange={(headers) => up({ headers })} />
            {showBody && (
              <label className="st-cl-field">
                <span className="st-cl-label">Body</span>
                <textarea aria-label="Body" rows={4} placeholder='{ "customer": "Brightmart" }' value={f.body} onChange={(e) => up({ body: e.target.value })} />
                {hint && <span className={`st-cl-json ${hint.ok ? 'is-ok' : 'is-bad'}`}>{hint.text}</span>}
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
          <button type="button" className="st-cl-send" disabled={paused || sending} onClick={() => doSend(buildTrigger(t, f))}>
            {sending ? 'Sending…' : t.kind === 'schedule' ? 'Fire now' : 'Send'}
          </button>
          <button type="button" className="st-cl-save" onClick={save}>Save request</button>
        </div>
        <div className="st-cl-tabs" role="tablist">
          {['History', 'Saved', ...(suggested.length ? ['Suggested'] : [])].map((n) => (
            <button key={n} type="button" role="tab" aria-selected={side === n} className={side === n ? 'is-on' : ''} onClick={() => setSide(n)}>
              {n} ({n === 'History' ? history.length : n === 'Saved' ? saved.length : suggested.length})
            </button>
          ))}
        </div>
        <ul className="st-cl-list">
          {side === 'History' && history.map((h) => (
            <li key={h.id}>
              <button type="button" title="Send again" disabled={paused || sending} onClick={() => doSend(h.trigger)}>
                <span className={`st-cl-badge is-${typeof h.status === 'number' ? tone(h.status) : 'neutral'}`}>{h.status}</span> {h.text}
              </button>
            </li>
          ))}
          {side === 'Saved' && saved.map((x) => (
            <li key={x.name}>
              <button type="button" title="Send" disabled={paused || sending} onClick={() => doSend(x.trigger)}>{x.name}</button>
              <button type="button" className="st-cl-del" title="Delete" aria-label={`Delete ${x.name}`} onClick={() => unsave(x.name)}>×</button>
            </li>
          ))}
          {side === 'Suggested' && suggested.map((x) => (
            <li key={x.name}>
              <button type="button" title="Send" disabled={paused || sending} onClick={() => doSend(x.trigger)}>{x.name}</button>
            </li>
          ))}
          {side === 'History' && !history.length && <li className="st-cl-hint">Nothing sent yet.</li>}
          {side === 'Saved' && !saved.length && <li className="st-cl-hint">Use Save request to keep the request of the form.</li>}
        </ul>
      </div>
      <div className="st-cl-out">
        {paused ? (
          <div className="st-cl-note is-warn">Paused at a breakpoint in the debugger. Resume to get the response.</div>
        ) : sending ? (
          <div className="st-cl-hint">Sending…</div>
        ) : state.lastResponse ? (
          <ClientResult response={state.lastResponse} />
        ) : (
          <div className="st-cl-hint">No request sent yet.</div>
        )}
      </div>
    </div>
  )
}
