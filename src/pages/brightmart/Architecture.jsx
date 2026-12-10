// How Brightmart is wired: the channels, the Experience, Process and System APIs, the event backbone and the systems of
// record of the practice environment, as one architecture map with the live status of every box. Hover or focus a box to
// see its lines; pick an event type to see every hop it takes. A box opens where it lives: a channel in a tab of its own,
// an app on its logs in Runtime Manager, a topic, a queue or a system on its console screen.
import { useId, useMemo, useRef, useState } from 'react'
import { EVENTS, eventTypes } from '../../lab/brightmart-events.js'
import { BOX_H, BOX_W, architecture, edgePath, eventPath } from './architecture-model.js'
import './architecture.css'

const STATUS_WORD = { ok: 'healthy', warn: 'needs attention', bad: 'not working', off: 'not there' }
const KIND_WORD = { channel: 'Channel', app: 'API', topic: 'Kafka topic', bus: 'Messaging', system: 'System of record' }
const LINES = [
  ['call', 'Calls (HTTP)'],
  ['publish', 'Publishes an event'],
  ['consume', 'Consumes an event'],
  ['write', 'Writes to the system'],
  ['bad', 'Broken: the box at one end is down'],
]
const STATES = [
  ['ok', 'Running, up'],
  ['warn', 'Starting, lag or messages waiting'],
  ['bad', 'Stopped, failed, down or dead letters'],
  ['off', 'Not deployed or not created yet'],
]

const plain = (e) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey

function labelOf(model, n) {
  const what = n.kind === 'app' ? `${n.layer} API` : KIND_WORD[n.kind]
  const metrics = n.metrics.map((m) => m.text).join(', ')
  const near = [...model.adjacency.get(n.id).nodes].filter((id) => id !== n.id).map((id) => model.byId.get(id)?.label)
  const lines = near.length ? `Connected to ${near.slice(0, 8).join(', ')}${near.length > 8 ? ` and ${near.length - 8} more` : ''}.` : 'No lines.'
  const open = n.kind === 'channel' ? 'Opens in a new tab.' : n.kind === 'app' ? 'Opens its logs in Runtime Manager.' : `Opens ${n.place?.product ?? 'the console'}.`
  return `${n.label}, ${what}: ${n.statusText}${metrics ? `, ${metrics}` : ''} (${STATUS_WORD[n.status]}). ${lines} ${open}`
}

function Box({ model, node, lit, dim, onEnter, onLeave, go }) {
  const cls = `bmw-box is-${node.status} k-${node.kind}${lit ? ' is-lit' : ''}${dim ? ' is-dim' : ''}`
  const style = { left: node.x, top: node.y, width: BOX_W, height: BOX_H }
  const body = (
    <>
      <span className="bmw-name" title={node.label}>
        {node.label}
      </span>
      <span className="bmw-state">
        <span className="bmw-dot" aria-hidden="true" />
        <span className="bmw-st">{node.statusText}</span>
        {node.metrics.map((m) => (
          <span key={m.text} className={`bmw-metric t-${m.tone}`}>
            {m.text}
          </span>
        ))}
      </span>
    </>
  )
  const common = { className: cls, style, 'data-id': node.id, 'aria-label': labelOf(model, node), onMouseEnter: () => onEnter(node.id), onMouseLeave: onLeave, onFocus: () => onEnter(node.id), onBlur: onLeave }
  if (node.kind === 'channel')
    return (
      <a {...common} href={node.href} target={node.target} rel="noopener">
        {body}
      </a>
    )
  return (
    <a
      {...common}
      href={node.href}
      onClick={(e) => {
        if (!plain(e) || !node.place) return
        e.preventDefault()
        go(node.place)
      }}
    >
      {body}
    </a>
  )
}

export default function Architecture({ state, go }) {
  const model = useMemo(() => architecture(state), [state])
  const [hover, setHover] = useState(null)
  const [type, setType] = useState('')
  const canvas = useRef(null)
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const path = useMemo(() => (type ? eventPath(model, type) : null), [model, type])

  // what to light: the box under the pointer (or in focus) and its lines, else the path of the event type
  const focus = hover && model.adjacency.has(hover) ? model.adjacency.get(hover) : path
  const litNode = (id) => Boolean(focus?.nodes.has(id))
  const litEdge = (id) => Boolean(focus?.edges.has(id))
  const edges = focus ? [...model.edges].sort((a, b) => litEdge(a.id) - litEdge(b.id)) : model.edges

  // arrow keys move between the boxes: up and down in a column, left and right to the nearest box of the next column
  const onKeyDown = (e) => {
    const id = document.activeElement?.getAttribute?.('data-id')
    if (!id || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return
    const n = model.byId.get(id)
    let next = null
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') next = model.order[n.col][n.row + (e.key === 'ArrowUp' ? -1 : 1)]
    else {
      for (let c = n.col + (e.key === 'ArrowLeft' ? -1 : 1); c >= 0 && c < model.order.length && !next; c += e.key === 'ArrowLeft' ? -1 : 1) {
        const list = model.order[c].map((x) => model.byId.get(x))
        next = list.reduce((best, x) => (!best || Math.abs(x.y - n.y) < Math.abs(best.y - n.y) ? x : best), null)?.id ?? null
      }
    }
    if (!next) return
    e.preventDefault()
    canvas.current?.querySelector(`[data-id="${CSS.escape(next)}"]`)?.focus()
  }

  const s = model.summary
  const byTopic = eventTypes().reduce((acc, t) => ((acc[EVENTS[t].topic] ??= []).push(t), acc), {})

  return (
    <section className="bmw" aria-labelledby={`${uid}-title`}>
      <h3 className="bmw-title" id={`${uid}-title`}>
        How Brightmart is wired
      </h3>
      <p className="bmw-muted">
        Every application of Brightmart, the APIs it calls, the events they publish and the systems that keep the data, live from the practice environment (Sandbox). Hover or focus a box to light up its lines, or pick an event to see every hop it takes; click a box to open it.
      </p>

      <dl className="bmw-sum" aria-label="Status of the estate">
        <div>
          <dt>Apps running</dt>
          <dd className={s.running < s.apps ? 't-bad' : 't-ok'}>
            {s.running} of {s.apps}
          </dd>
        </div>
        <div>
          <dt>Not running</dt>
          <dd>{s.notRunning.length ? s.notRunning.join(', ') : 'None'}</dd>
        </div>
        <div>
          <dt>Events waiting</dt>
          <dd className={s.waiting ? 't-warn' : ''}>{s.waiting}</dd>
        </div>
        <div>
          <dt>Dead-lettered</dt>
          <dd className={s.dead ? 't-bad' : ''}>{s.dead}</dd>
        </div>
        <div>
          <dt>Systems down</dt>
          <dd className={s.systemsDown.length ? 't-bad' : ''}>{s.systemsDown.length ? s.systemsDown.join(', ') : 'None'}</dd>
        </div>
      </dl>

      <div className="bmw-tools">
        <label className="bmw-pick">
          <span>Show the path of</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">No event: hover a box to see its lines</option>
            {Object.entries(byTopic).map(([topic, types]) => (
              <optgroup key={topic} label={topic}>
                {types.map((t) => (
                  <option key={t} value={t}>
                    {t}, {EVENTS[t].title.toLowerCase()}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {type && (
          <button type="button" className="bmw-clear" onClick={() => setType('')}>
            Clear
          </button>
        )}
      </div>

      {path && (
        <ol className="bmw-steps" aria-label={`The hops of ${type}`} aria-live="polite">
          {path.steps.map((x, i) => (
            <li key={i} className={`is-${x.status}`}>
              {x.text}
            </li>
          ))}
        </ol>
      )}

      <div className="bmw-legend" aria-label="Legend">
        <ul>
          {LINES.map(([k, text]) => (
            <li key={k}>
              <svg width="38" height="10" aria-hidden="true" focusable="false">
                <path d="M2,5 L36,5" className={`bmw-edge e-${k === 'bad' ? 'call' : k}${k === 'bad' ? ' is-bad' : ''}`} />
              </svg>
              {text}
            </li>
          ))}
        </ul>
        <ul>
          {STATES.map(([k, text]) => (
            <li key={k}>
              <span className={`bmw-swatch is-${k}`} aria-hidden="true" />
              {text}
            </li>
          ))}
        </ul>
      </div>

      <div className="bmw-scroll" role="region" aria-label="Architecture map, scrolls sideways" tabIndex={0}>
        <div className={`bmw-canvas${focus ? ' has-focus' : ''}`} ref={canvas} style={{ width: model.width, height: model.height }} onKeyDown={onKeyDown}>
          {model.cols.map((c, i) => (
            <div key={c.key} className="bmw-lane" style={{ left: i * model.colW - 12, width: BOX_W + 24, height: model.height }} aria-hidden="true" />
          ))}
          {model.cols.map((c, i) => (
            <div key={c.key} className="bmw-head" style={{ left: i * model.colW, width: BOX_W }}>
              <strong>{c.title}</strong>
              <span>{c.note}</span>
            </div>
          ))}
          <svg className="bmw-lines" width={model.width} height={model.height} aria-hidden="true" focusable="false">
            <defs>
              {['call', 'publish', 'consume', 'write', 'bad', 'lit'].map((k) => (
                <marker key={k} id={`${uid}-m-${k}`} className={`bmw-mk mk-${k}`} viewBox="0 0 8 8" refX="2" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
                  <path d="M0,0 L8,4 L0,8 z" />
                </marker>
              ))}
            </defs>
            {edges.map((e) => {
              const lit = litEdge(e.id)
              const k = e.bad ? 'bad' : lit ? 'lit' : e.kind
              return <path key={e.id} d={edgePath(model.byId.get(e.from), model.byId.get(e.to))} className={`bmw-edge e-${e.kind}${e.bad ? ' is-bad' : ''}${lit ? ' is-lit' : ''}${focus && !lit ? ' is-dim' : ''}`} markerEnd={`url(#${uid}-m-${k})`} />
            })}
          </svg>
          {model.order.flat().map((id) => {
            const n = model.byId.get(id)
            return <Box key={id} model={model} node={n} lit={litNode(id)} dim={Boolean(focus) && !litNode(id)} onEnter={setHover} onLeave={() => setHover(null)} go={go} />
          })}
        </div>
      </div>

    </section>
  )
}
