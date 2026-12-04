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

function Node({ label, value, type, depth = 0, open: initial = false }) {
  const [open, setOpen] = useState(initial)
  const complex = value !== null && typeof value === 'object'
  const entries = complex ? Object.entries(value) : []
  const full = pretty(value)
  return (
    <div>
      <div className="st-dbg-row" style={{ paddingLeft: 4 + depth * 14 }}>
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
        <span className="st-dbg-type">{type ?? typeOf(value)}</span>
        {!complex || !open ? (
          <span className="st-dbg-val" title={full}>
            {complex ? (Array.isArray(value) ? `[${value.length}]` : `{${entries.length}}`) : short(value)}
          </span>
        ) : null}
      </div>
      {open && entries.map(([k, v]) => <Node key={k} label={k} value={v} depth={depth + 1} />)}
    </div>
  )
}

export default function DebuggerView() {
  const { state, designOf, debugResume, debugStep, debugStop, toggleBreakpoint, clearBreakpoints } = useStudio()
  const session = state.session
  const [text, setText] = useState('')
  const [out, setOut] = useState(null)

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
  }

  const stopName = entry ? names[entry.id]?.name || entry.text || entry.id : ''
  const bps = Object.keys(state.breakpoints ?? {})

  return (
    <div className="st-dbg">
      <div className="st-dbg-bar">
        <button className="st-vbtn" title="Resume (F8)" disabled={!session} onClick={debugResume}>
          <UiIcon name="run" size={14} />
        </button>
        <button className="st-vbtn" title="Step Over (F6)" disabled={!session} onClick={debugStep}>
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.500 10.500a5.500 5.500 0 0 1 11 0M11 8l2.800 2.600L16 8" fill="none" stroke="#2f7fd1" strokeWidth="1.500" strokeLinecap="round" strokeLinejoin="round" transform="translate(-1 -2)" />
            <circle cx="8" cy="13" r="1.600" fill="#2f7fd1" />
          </svg>
        </button>
        <button className="st-vbtn" title="Terminate (Ctrl+F2)" disabled={!session} onClick={debugStop}>
          <UiIcon name="stop" size={14} />
        </button>
        <span className="st-dbg-where">
          {session && entry ? `Stopped at ${stopName} in flow ${entry.flow ?? names[entry.id]?.flow ?? ''}` : 'No debug session'}
        </span>
      </div>
      {!session || !message ? (
        <div className="st-pv-empty">Run the application in debug mode and send a request to stop at a breakpoint.</div>
      ) : (
        <div className="st-dbg-panes">
          <div className="st-dbg-pane">
            <div className="st-dbg-title">Mule Message</div>
            <div className="st-dbg-scroll">
              <Node label="Payload" value={message.payload} type={message.mime ? `${typeOf(message.payload)} (${message.mime})` : undefined} open />
              <Node label="Attributes" value={message.attributes} type="Object" />
              <Node label="Variables" value={message.vars} type="Object" open />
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
            <div className="st-dbg-scroll">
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
