// How Brightmart is wired: the channels, the Experience, Process and System APIs, the event backbone and the systems of
// record of the practice environment, as one architecture map with the live status of every box. Hover or focus a box to
// see its lines; pick an event type to see every hop it takes. A box opens where it lives: a channel in a tab of its own,
// an app on its logs in Runtime Manager, a topic, a queue or a system on its console screen.
import { useId, useMemo, useRef, useState } from 'react'
import { EVENTS, eventTypes } from '../../lab/brightmart-events.js'
import { BACKEND_SYSTEM } from '../../lab/landscape-model.js'
import { setBackend, startApp, stopApp } from '../../lab/platform.js'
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

function Box({ model, node, lit, dim, selected, onEnter, onLeave, onSelect }) {
  const cls = `bmw-box is-${node.status} k-${node.kind}${lit ? ' is-lit' : ''}${dim ? ' is-dim' : ''}${selected ? ' is-selected' : ''}`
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
  const common = { className: cls, style, 'data-id': node.id, 'aria-label': labelOf(model, node), onMouseEnter: () => onEnter(node.id), onMouseLeave: onLeave, onFocus: () => onEnter(node.id), onBlur: onLeave, onClick: (e) => { if (!plain(e)) return; e.preventDefault(); onSelect(node.id) } }
  if (node.kind === 'channel') return <a {...common} href={node.href} target={node.target} rel="noopener">{body}</a>
  return (
    <a {...common} href={node.href}>{body}</a>
  )
}

export default function Architecture({ state, update, go }) {
  const model = useMemo(() => architecture(state), [state])
  const [hover, setHover] = useState(null)
  const [selected, setSelected] = useState(null)
  const [type, setType] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const canvas = useRef(null)
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const path = useMemo(() => (type ? eventPath(model, type) : null), [model, type])

  // what to light: the box under the pointer (or in focus) and its lines, else the path of the event type
  const focus = selected && model.adjacency.has(selected) ? model.adjacency.get(selected) : hover && model.adjacency.has(hover) ? model.adjacency.get(hover) : path
  const litNode = (id) => Boolean(focus?.nodes.has(id))
  const litEdge = (id) => Boolean(focus?.edges.has(id))
  const edges = focus ? [...model.edges].sort((a, b) => litEdge(a.id) - litEdge(b.id)) : model.edges
  const selectedNode = selected ? model.byId.get(selected) : null
  const matches = (node) => {
    const q = query.trim().toLowerCase()
    const text = `${node.label} ${node.sub} ${node.kind} ${node.layer ?? ''}`.toLowerCase()
    const kind = filter === 'api' ? node.kind === 'app' : filter === 'messaging' ? ['bus', 'topic'].includes(node.kind) : filter === 'systems' ? node.kind === 'system' : filter === 'attention' ? ['warn', 'bad'].includes(node.status) : true
    return kind && (!q || text.includes(q))
  }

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
  const apiNodes = model.nodes.filter((n) => n.kind === 'app')
  const topicNodes = model.nodes.filter((n) => n.kind === 'topic' || n.kind === 'bus')
  const systemNodes = model.nodes.filter((n) => n.kind === 'system')
  const layers = ['Experience', 'Process', 'System'].map((layer) => ({ layer, count: apiNodes.filter((n) => n.layer === layer).length }))
  const focusNode = (id) => {
    setSelected(id)
    requestAnimationFrame(() => canvas.current?.querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus())
  }

  return (
    <section className="bmw" aria-labelledby={`${uid}-title`}>
      <h3 className="bmw-title" id={`${uid}-title`}>
        How Brightmart is wired
      </h3>
      <p className="bmw-muted">
        See how Brightmart apps, APIs, events, and systems connect. Select a component to highlight its dependencies, inspect its health, simulate an outage, or open the related console screen.
      </p>

      <div className="bmw-overview" aria-label="Architecture overview">
        <div className="bmw-overview-head">
          <div>
            <p className="bmw-kicker">Sandbox architecture</p>
            <h4>One request, three API layers, many systems</h4>
          </div>
          <span className="bmw-overview-note">Live from the practice state</span>
        </div>
        <div className="bmw-overview-grid">
          <article className="bmw-overview-card">
            <span className="bmw-card-icon">API</span>
            <div><strong>Request path</strong><p>{layers.map((x) => `${x.count} ${x.layer}`).join(' → ')}</p><small>Channels enter through Experience APIs, then business logic and System APIs.</small></div>
          </article>
          <article className="bmw-overview-card">
            <span className={`bmw-card-icon ${s.waiting || s.dead ? 'is-warn' : 'is-ok'}`}>EVT</span>
            <div><strong>Async backbone</strong><p>{topicNodes.length} topics and brokers</p><small>{s.waiting ? `${s.waiting} event${s.waiting === 1 ? '' : 's'} waiting` : 'No event backlog'}{s.dead ? ` · ${s.dead} dead-lettered` : ''}</small></div>
          </article>
          <article className="bmw-overview-card">
            <span className={`bmw-card-icon ${s.systemsDown.length ? 'is-bad' : 'is-ok'}`}>DATA</span>
            <div><strong>Data ownership</strong><p>{systemNodes.length} systems of record</p><small>{s.systemsDown.length ? `${s.systemsDown.length} system${s.systemsDown.length === 1 ? '' : 's'} need attention` : 'All visible systems are responding'}</small></div>
          </article>
        </div>
      </div>

      <details className="bmw-guide">
        <summary>How to read this architecture</summary>
        <div className="bmw-guide-grid">
          <div><b>1. Follow the solid lines</b><span>Synchronous HTTP calls move left to right through the API layers.</span></div>
          <div><b>2. Follow the coloured lines</b><span>Publish and consume lines show work that continues after the request ends.</span></div>
          <div><b>3. Read the status first</b><span>Green is healthy, amber means waiting or lagging, and red marks a broken dependency.</span></div>
        </div>
      </details>

      <details className="bmw-inventory">
        <summary>Component inventory <span>{apiNodes.length} APIs · {topicNodes.length} messaging components · {systemNodes.length} systems</span></summary>
        <div className="bmw-inventory-grid">
          {[['Experience APIs', apiNodes.filter((n) => n.layer === 'Experience')], ['Process APIs', apiNodes.filter((n) => n.layer === 'Process')], ['System APIs', apiNodes.filter((n) => n.layer === 'System')], ['Events and systems', [...topicNodes, ...systemNodes]]].map(([title, items]) => (
            <div key={title}>
              <h5>{title}</h5>
              <ul>{items.map((n) => <li key={n.id}><button type="button" onClick={() => focusNode(n.id)}><span className={`bmw-inventory-dot is-${n.status}`} />{n.label}<small>{n.statusText}</small></button></li>)}</ul>
            </div>
          ))}
        </div>
      </details>

      <div className="bmw-controls" role="toolbar" aria-label="Architecture controls">
        <label className="bmw-search"><span>Find a component</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search APIs or systems" /></label>
        <label><span>Filter</span><select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">All components</option><option value="api">APIs only</option><option value="messaging">Messaging only</option><option value="systems">Systems only</option><option value="attention">Needs attention</option></select></label>
      </div>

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
          <span>Trace an event</span>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Choose an event to show its path</option>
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
            Clear path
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

      {selectedNode && (
        <NodeDetails node={selectedNode} model={model} state={state} go={go} update={update} onClose={() => setSelected(null)} />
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
            return <Box key={id} model={model} node={n} lit={litNode(id)} dim={!matches(n) || Boolean(focus) && !litNode(id)} selected={selected === id} onEnter={setHover} onLeave={() => setHover(null)} onSelect={setSelected} />
          })}
        </div>
      </div>

    </section>
  )
}

const backendForSystem = Object.fromEntries(Object.entries(BACKEND_SYSTEM).map(([backend, system]) => [system, backend]))

function NodeDetails({ node, model, state, go, update, onClose }) {
  const app = node.app ? state.apps?.find((x) => x.name === node.app && x.env === 'Sandbox') : null
  const connected = [...(model.adjacency.get(node.id)?.nodes ?? [])].filter((id) => id !== node.id).map((id) => model.byId.get(id)).filter(Boolean)
  const backend = node.kind === 'system' ? backendForSystem[node.id.replace(/^sys:/, '')] : null
  const canSimulate = Boolean(app || backend)
  const apply = (up) => update((s) => app ? (up ? startApp(s, app.name) : stopApp(s, app.name)) : setBackend(s, backend, { up }))
  return (
    <aside className="bmw-details" aria-label={`Details for ${node.label}`}>
      <div className="bmw-details-head"><div><span className="bmw-details-kind">{node.kind === 'app' ? `${node.layer} API` : node.kind}</span><h4>{node.label}</h4><p>{node.sub}</p></div><button type="button" className="bmw-close" onClick={onClose} aria-label="Close details">×</button></div>
      <div className="bmw-detail-grid"><div><span>Status</span><b className={`t-${node.status}`}>{node.statusText}</b></div><div><span>Scope</span><b>Sandbox</b></div>{app && <><div><span>Replicas</span><b>{app.replicas ?? 1}</b></div><div><span>Capacity</span><b>{app.vCores ?? 0.1} vCores</b></div><div><span>Recent errors</span><b>{(app.logs ?? []).filter((x) => x.level === 'ERROR').length}</b></div></>}</div>
      <h5>Dependency impact</h5><p className="bmw-detail-note">Selecting this component highlights the path that depends on it. {connected.length ? `${connected.length} connected component${connected.length === 1 ? '' : 's'} are shown below.` : 'No connected components are currently shown.'}</p>
      <div className="bmw-connected">{connected.slice(0, 12).map((x) => <button key={x.id} type="button" onClick={() => document.querySelector(`[data-id="${CSS.escape(x.id)}"]`)?.focus()}>{x.label}<small>{x.statusText}</small></button>)}</div>
      <div className="bmw-detail-actions">{node.place && <button type="button" className="bmw-detail-btn is-main" onClick={() => go(node.place)}>Open {node.place.product}</button>}{canSimulate && <><button type="button" className="bmw-detail-btn is-danger" onClick={() => apply(false)}>Stop for practice</button><button type="button" className="bmw-detail-btn" onClick={() => apply(true)}>Restore</button></>}</div>
      {canSimulate && <p className="bmw-detail-note">This changes only the practice state. Restore the component when you finish testing.</p>}
    </aside>
  )
}
