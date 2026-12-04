import { useState } from 'react'
import { effectRows } from '../../sim/run-text.js'

export const pretty = (v) => {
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

// 2xx green, 3xx blue, 4xx orange, 5xx red
export const tone = (status) => (status >= 500 ? 'bad' : status >= 400 ? 'warn' : status >= 300 ? 'info' : status >= 200 ? 'ok' : 'neutral')

const sizeText = (n) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`)

function StepRow({ e, max }) {
  const [open, setOpen] = useState(false)
  const has = ['payload', 'vars', 'attributes'].some((k) => e[k] !== undefined)
  const pad = (e.depth ?? 0) * 12
  const ms = e.ms ?? 0
  return (
    <li className="st-cl-step">
      <div className={`st-cl-steprow${e.kind === 'error' ? ' is-error' : ''}`} style={{ paddingLeft: 4 + pad }}>
        {has ? (
          <button type="button" className="st-cl-twist" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? '▾' : '▸'}</button>
        ) : (
          <span className="st-cl-twist" />
        )}
        <span className="st-cl-steptext" title={e.flow}>{e.text}</span>
        {e.ms !== undefined && (
          <span className="st-cl-bar" title={`${ms} ms`}>
            <span style={{ width: `${max ? Math.max(2, (ms / max) * 100) : 0}%` }} />
          </span>
        )}
        {e.t !== undefined && <span className="st-cl-ms">{e.ms !== undefined ? `${ms} ms` : `at ${e.t} ms`}</span>}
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
  const [tab, setTab] = useState('Body')
  const rows = result.effects ? effectRows(result.effects) : []
  const trace = result.trace ?? []
  const total = trace.length ? Math.max(...trace.map((e) => e.t ?? 0)) : 0
  const max = Math.max(0, ...trace.map((e) => e.ms ?? 0))
  const err = result.error && (typeof result.error === 'string' ? result.error : result.error.message ?? pretty(result.error))
  const body = res ? pretty(res.body) : ''
  const headers = Object.entries(res?.headers ?? {})
  const hasJson = typeof res?.body === 'object' || /^\s*[[{]/.test(String(res?.body ?? ''))
  return (
    <div className="st-cl-result">
      <div className="st-cl-status">
        {res ? <span className={`st-cl-badge is-${tone(res.status)}`}>{res.status} {res.reason}</span> : <span className="st-cl-badge is-neutral">No response</span>}
        <span className="st-cl-meta">Time: {total} ms</span>
        <span className="st-cl-meta">Size: {sizeText(body.length)}</span>
      </div>
      {err && <div className="st-cl-note is-bad">{err}</div>}
      {result.limit && <div className="st-cl-note is-warn">{String(result.limit)}</div>}
      <div className="st-cl-tabs" role="tablist">
        {['Body', 'Headers', 'Trace'].map((n) => (
          <button key={n} type="button" role="tab" aria-selected={tab === n} className={tab === n ? 'is-on' : ''} onClick={() => setTab(n)}>
            {n}{n === 'Headers' ? ` (${headers.length})` : n === 'Trace' ? ` (${trace.length})` : ''}
          </button>
        ))}
      </div>
      {tab === 'Body' && (res ? <pre className={`st-cl-pre st-cl-body${hasJson ? ' is-json' : ''}`}>{body || '(empty body)'}</pre> : <div className="st-cl-hint">The flow did not answer.</div>)}
      {tab === 'Headers' && (
        headers.length ? (
          <table className="st-cl-htable"><tbody>{headers.map(([k, v]) => <tr key={k}><th>{k}</th><td>{String(v)}</td></tr>)}</tbody></table>
        ) : (
          <div className="st-cl-hint">The response has no headers.</div>
        )
      )}
      {tab === 'Trace' && (
        <>
          <div className="st-cl-hint">The components the message went through, in order. The bar is the time of the component.</div>
          {trace.length ? <ul className="st-cl-steps">{trace.map((e, i) => <StepRow key={i} e={e} max={max} />)}</ul> : <div className="st-cl-hint">No trace.</div>}
          {rows.length > 0 && (
            <Fold title="Sent to other systems" count={rows.length}>
              <ul className="st-cl-steps">{rows.map((r, i) => <li key={i} className="st-cl-steprow">{r}</li>)}</ul>
            </Fold>
          )}
        </>
      )}
    </div>
  )
}
