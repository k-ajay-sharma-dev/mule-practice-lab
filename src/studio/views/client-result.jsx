import { useState } from 'react'
import { effectRows } from '../../sim/run-text.js'

const pretty = (v) => {
  if (v === undefined || v === null) return ''
  if (typeof v === 'string') {
    try {
      return JSON.stringify(JSON.parse(v), null, 2)
    } catch {
      return v
    }
  }
  try {
    return JSON.stringify(v, null, 2)
  } catch {
    return String(v)
  }
}

const tone = (status) => (status >= 500 ? 'bad' : status >= 400 ? 'warn' : status >= 200 && status < 300 ? 'ok' : 'neutral')

function StepRow({ e }) {
  const [open, setOpen] = useState(false)
  const has = ['payload', 'vars', 'attributes'].some((k) => e[k] !== undefined)
  const pad = (e.depth ?? 0) * 12
  return (
    <li className="st-cl-step">
      <div className={`st-cl-steprow${e.kind === 'error' ? ' is-error' : ''}`} style={{ paddingLeft: 4 + pad }}>
        {has ? (
          <button type="button" className="st-cl-twist" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? '▾' : '▸'}</button>
        ) : (
          <span className="st-cl-twist" />
        )}
        <span className="st-cl-steptext">{e.text}</span>
        {e.t !== undefined && <span className="st-cl-ms">{e.t} ms</span>}
      </div>
      {open && has && (
        <div className="st-cl-detail" style={{ marginLeft: 20 + pad }}>
          {['payload', 'vars', 'attributes'].map((k) => (
            <div key={k}>
              <div className="st-cl-label">{k}</div>
              <pre className="st-cl-pre">{pretty(e[k]) || '(nothing)'}</pre>
            </div>
          ))}
        </div>
      )}
    </li>
  )
}

function Fold({ title, count, children }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="st-cl-fold">
      <button type="button" className="st-cl-foldhead" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="st-cl-twist">{open ? '▾' : '▸'}</span> {title} ({count})
      </button>
      {open && children}
    </div>
  )
}

export default function ClientResult({ response }) {
  const { result } = response
  const res = result.response
  const rows = result.effects ? effectRows(result.effects) : []
  const trace = result.trace ?? []
  const total = trace.length ? Math.max(...trace.map((e) => e.t ?? 0)) : 0
  const err = result.error && (typeof result.error === 'string' ? result.error : result.error.message ?? pretty(result.error))
  return (
    <div className="st-cl-result">
      <div className="st-cl-status">
        {res ? <span className={`st-cl-code is-${tone(res.status)}`}>{res.status} {res.reason}</span> : <span className="st-cl-code is-neutral">No response</span>}
        <span className="st-cl-ms">{total} ms</span>
      </div>
      {err && <div className="st-cl-note is-bad">{err}</div>}
      {res && <pre className="st-cl-pre">{pretty(res.body) || '(empty body)'}</pre>}
      {result.limit && <div className="st-cl-note is-warn">{String(result.limit)}</div>}
      {trace.length > 0 && (
        <Fold title="Steps" count={trace.length}>
          <ul className="st-cl-steps">{trace.map((e, i) => <StepRow key={i} e={e} />)}</ul>
        </Fold>
      )}
      {rows.length > 0 && (
        <Fold title="Sent to other systems" count={rows.length}>
          <ul className="st-cl-steps">{rows.map((r, i) => <li key={i} className="st-cl-steprow">{r}</li>)}</ul>
        </Fold>
      )}
    </div>
  )
}
