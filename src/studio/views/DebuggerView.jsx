import { useEffect, useMemo, useState } from 'react'
import { useStudio } from '../store.js'
import { UiIcon } from '../icons/StudioIcons.jsx'
import { evaluate, messageBefore, scenarioOf } from '../run.js'
import { walk } from '../../flow/model.js'
import { COMPONENTS } from '../../flow/catalog.js'
import './debugger.css'

const pretty = (v) => {
  if (v === undefined) return 'null'
  if (typeof v === 'string') return v
  try {
    return JSON.stringify(v, null, 2)
  } catch {
    return String(v)
  }
}
const typeOf = (v) => {
  if (v === null || v === undefined) return 'Null'
  if (Array.isArray(v)) return 'Array'
  if (typeof v === 'object') return 'Object'
  if (typeof v === 'string') return 'String'
  if (typeof v === 'number') return Number.isInteger(v) ? 'Integer' : 'Number'
  if (typeof v === 'boolean') return 'Boolean'
  return typeof v
}
const short = (v, n = 80) => {
  const t = typeof v === 'string' ? v : (() => { try { return JSON.stringify(v) ?? 'null' } catch { return String(v) } })()
  const one = t.replace(/\s+/g, ' ')
  return one.length > n ? `${one.slice(0, n)}...` : one
}

// a path such as payload.items[0].sku, built while the tree is drawn, so a click can fill the evaluate field
const childPath = (base, k, parent) => (Array.isArray(parent) ? `${base}[${k}]` : /^[A-Za-z_]\w*$/.test(k) ? `${base}.${k}` : `${base}."${k}"`)

function Node({ label, value, type, path, onPick, depth = 0, open: initial = false }) {
  const [open, setOpen] = useState(initial)
  const complex = value !== null && typeof value === 'object'
  const entries = complex ? Object.entries(value) : []
  const full = pretty(value)
  return (
    <div>
      <div className="st-dbg-row" style={{ paddingLeft: 4 + depth * 14 }} onDoubleClick={() => onPick(path)} title="Double click to evaluate this path">
        <span className="st-dbg-c1">
          <span
            className="st-dbg-tri"
            data-empty={!complex || entries.length === 0}
            onClick={() => complex && setOpen(!open)}
            role="button"
            aria-label={open ? 'Collapse' : 'Expand'}
          >
            {complex && entries.length > 0 ? (open ? '▾' : '▸') : ''}
          </span>
          <span className="st-dbg-key">{label}</span>
        </span>
        <span className="st-dbg-type">{type ?? typeOf(value)}</span>
        <span className="st-dbg-val" title={full}>
          {complex ? (Array.isArray(value) ? `Array[${value.length}]` : `Object{${entries.length}}`) : short(value)}
        </span>
      </div>
      {open && entries.map(([k, v]) => <Node key={k} label={k} value={v} path={childPath(path, k, value)} onPick={onPick} depth={depth + 1} />)}
    </div>
  )
}

export default function DebuggerView() {
  const { state, designOf, debugResume, debugStep, debugStop, toggleBreakpoint, clearBreakpoints } = useStudio()
  const session = state.session
  const [text, setText] = useState('')
  const [out, setOut] = useState(null)
  const [history, setHistory] = useState([])

  const design = state.active ? designOf(state.active).design : null
  const names = useMemo(() => {
    const m = {}
    if (design) {
      walk(design, (item, ctx) => {
        if (item.id) m[item.id] = { name: item.config?.displayName || item.name || COMPONENTS[item.type]?.label || item.type, flow: ctx.flow?.name }
      })
    }
    return m
  }, [design])

  const entry = session ? session.result.trace[session.index] : null
  const message = useMemo(() => (session ? messageBefore(session.result, session.index) : null), [session])
  const properties = useMemo(() => scenarioOf(state.project.files).properties ?? {}, [state.project.files])

  useEffect(() => setOut(null), [session])

  const run = () => {
    if (!message || !text.trim()) return
    setOut(evaluate(text, message, properties))
    setHistory((h) => [text.trim(), ...h.filter((x) => x !== text.trim())].slice(0, 8))
  }
  const pick = (path) => {
    setText(path)
    if (message) setOut(evaluate(path, message, properties))
  }

  const stopName = entry ? names[entry.id]?.name || entry.text || entry.id : ''
  const bps = Object.keys(state.breakpoints ?? {})

  return (
    <div className="st-dbg">
      <div className="st-dbg-bar">
        <button className="st-dbg-tool" title="Resume (F8)" disabled={!session} onClick={debugResume}>
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="2.500" height="10" fill="#2e7d32" /><path d="M7 3l7 5-7 5z" fill="#2e7d32" /></svg>
          Resume
        </button>
        <button className="st-dbg-tool" title="Step Over (F6): run the next component" disabled={!session} onClick={debugStep}>
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 10a6 6 0 0 1 12 0" fill="none" stroke="#2f7fd1" strokeWidth="1.600" />
            <path d="M11.500 7.500L14 10l-3 1.500z" fill="#2f7fd1" />
            <circle cx="8" cy="13" r="1.500" fill="#2f7fd1" />
          </svg>
          Step Over
        </button>
        <button className="st-dbg-tool" title="Terminate (Ctrl+F2)" disabled={!session} onClick={debugStop}>
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10" fill="#c62828" /></svg>
          Terminate
        </button>
        <span className="st-dbg-where">
          {session && entry
            ? `Suspended at ${stopName} in flow ${entry.flow ?? names[entry.id]?.flow ?? ''} (step ${session.index + 1} of ${session.result.trace.length})`
            : 'No debug session'}
        </span>
      </div>
      {!session || !message ? (
        <div className="st-pv-empty">
          No debug session. Set a breakpoint on a component (F9 or right click, Toggle Breakpoint), start the application with Debug (F11), then send a request from the Test Client. The debugger suspends there and shows the message.
        </div>
      ) : (
        <div className="st-dbg-panes">
          <div className="st-dbg-pane">
            <div className="st-dbg-title">Mule Message</div>
            <div className="st-dbg-scroll">
              <div className="st-dbg-head"><span>Name</span><span>Type</span><span>Value</span></div>
              <Node label="Payload" path="payload" onPick={pick} value={message.payload} type={message.mime ? `${typeOf(message.payload)} (${message.mime})` : undefined} open />
              <Node label="Attributes" path="attributes" onPick={pick} value={message.attributes} type="Object" />
              <Node label="Variables" path="vars" onPick={pick} value={message.vars} type="Object" open />
              {entry?.error && <Node label="Error" path="error" onPick={pick} value={entry.error} type="Error" open />}
            </div>
          </div>
          <div className="st-dbg-pane">
            <div className="st-dbg-title">Evaluate Mule Expression</div>
            <div className="st-dbg-eval">
              <input
                className="st-dbg-input"
                value={text}
                placeholder="payload.orderId"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && run()}
              />
              <button className="st-dbg-btn" onClick={run} disabled={!text.trim()}>Evaluate</button>
            </div>
            {history.length > 0 && (
              <div className="st-dbg-hist">
                {history.map((h) => <a key={h} href="#h" className="st-dbg-link" onClick={(e) => { e.preventDefault(); setText(h) }}>{h}</a>)}
              </div>
            )}
            <div className="st-dbg-scroll">
              {!out && <div className="st-pv-empty">Type a DataWeave expression, or double click a row on the left to fill in its path. It runs on the message at this step.</div>}
              {out && (out.ok ? <pre className="st-dbg-out">{pretty(out.value)}</pre> : <pre className="st-dbg-out st-dbg-err">{out.error}</pre>)}
            </div>
          </div>
          <div className="st-dbg-pane st-dbg-bps">
            <div className="st-dbg-title">
              Breakpoints
              {bps.length > 0 && (
                <a href="#remove-all" className="st-dbg-link" onClick={(e) => { e.preventDefault(); clearBreakpoints() }}>Remove All Breakpoints</a>
              )}
            </div>
            <div className="st-dbg-scroll">
              {bps.length === 0 && <div className="st-pv-empty">No breakpoints.</div>}
              {bps.map((id) => (
                <div key={id} className="st-dbg-bp">
                  <span className="st-dbg-dot" />
                  <span className="st-dbg-bpname">{names[id] ? `${names[id].name} (${names[id].flow})` : id}</span>
                  <button className="st-vbtn" title="Remove breakpoint" onClick={() => toggleBreakpoint(id)}>x</button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {!session && bps.length > 0 && (
        <div className="st-dbg-bps-idle">
          {bps.map((id) => (
            <div key={id} className="st-dbg-bp">
              <span className="st-dbg-dot" />
              <span className="st-dbg-bpname">{names[id] ? `${names[id].name} (${names[id].flow})` : id}</span>
              <button className="st-vbtn" title="Remove breakpoint" onClick={() => toggleBreakpoint(id)}>x</button>
            </div>
          ))}
          <a href="#remove-all" className="st-dbg-link" onClick={(e) => { e.preventDefault(); clearBreakpoints() }}>Remove All Breakpoints</a>
        </div>
      )}
    </div>
  )
}
