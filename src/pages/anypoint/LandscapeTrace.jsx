import { useState } from 'react'
import { SYSTEMS } from '../../lab/landscape-model.js'
import { Btn } from './parts.jsx'

const bad = (h) => h.status === null || h.status === 0 || h.status >= 400
const tone = (h) => (bad(h) ? (h.soft ? 'warn' : 'bad') : 'ok')

// one hop of the trace and the hops below it
export function Hop({ hop, depth = 0, go, env }) {
  const [open, setOpen] = useState(bad(hop))
  const stateText = hop.stopped ? `app ${hop.stopped}` : hop.noLog && bad(hop) ? 'no answer' : hop.status
  return (
    <div className="ls-hop" style={{ marginLeft: depth ? 18 : 0 }}>
      <div className={`ls-hop-head ls-${tone(hop)}`}>
        <button type="button" className="ls-hop-name" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="ls-layer">{hop.kind === 'listener' ? 'Listener' : hop.kind === 'event' ? 'Event' : hop.layer ?? ''}</span>
          <b>{hop.app ?? 'sender'}</b>
          {hop.m && hop.kind !== 'event' && <code>{hop.m} {hop.p}</code>}
          <span className="ls-status">{hop.kind === 'event' ? 'sent' : stateText}{hop.ms ? `, ${hop.ms} ms` : ''}{hop.error ? `, ${hop.error}` : ''}</span>
          {hop.soft && <span className="ls-tag">fallback allowed</span>}
        </button>
        {hop.app && hop.kind !== 'event' && <Btn onClick={() => go({ product: 'Runtime Manager', app: hop.app, tab: 'Logs', env })}>Logs</Btn>}
      </div>
      {open && (
        <div className="ls-hop-body">
          {hop.systems?.length > 0 && <p className="ls-sys">Talks to: {hop.systems.map((id) => SYSTEMS[id]?.name ?? id).join(', ')}</p>}
          {hop.lines?.length > 0 && <pre className="ls-lines">{hop.lines.map((l) => `${l.level.padEnd(5)} ${l.text}`).join('\n')}</pre>}
          {hop.noLog && bad(hop) && <p className="ls-sys">The app wrote no log for this request: {hop.stopped ? `it is ${hop.stopped}` : 'the gateway or the network refused it'}.</p>}
          {hop.skipped?.length > 0 && <p className="ls-skip">Not reached: {hop.skipped.map((x) => `${x.m} ${x.app}`).join(', ')}</p>}
        </div>
      )}
      {hop.children.map((c, i) => <Hop key={`${c.app}${i}`} hop={c} depth={depth + 1} go={go} env={env} />)}
    </div>
  )
}

export function StepCard({ step, index, go, env }) {
  return (
    <section className={`ls-step ls-${step.ok ? 'ok' : 'bad'}`}>
      <h4>
        {index + 1}. {step.title} <span className="ls-status">{step.ok ? 'every hop answered' : `failed: ${step.failed.map((f) => f.app).join(', ')}`}</span>
      </h4>
      {step.req && (
        <p className="ls-req">
          <code>{step.req.m} {step.req.p}</code> as {step.req.as}
          {step.cid && <> , correlation ID <code>{step.cid}</code></>}
          {step.res && <> , answer <b>{step.res.status}</b> in {step.res.ms} ms{step.res.policy ? `, refused by ${step.res.policy}` : ''}</>}
        </p>
      )}
      {step.req?.body && <pre className="ls-lines">Request body {step.req.body}</pre>}
      {step.res?.body && <pre className="ls-lines">Answer body {step.res.body}</pre>}
      <Hop hop={step.root} go={go} env={env} />
      {step.listeners.map((h, i) => <Hop key={`l${i}`} hop={h} go={go} env={env} />)}
      {step.gauges.length > 0 && (
        <p className="ls-gauges">
          Depth after sending: {step.gauges.map((g) => g.text).join('; ')}.<br />
          After the consumer ran: {step.gaugesAfter.map((g) => g.text).join('; ')}.
        </p>
      )}
      {step.landed.length > 0 && (
        <div className="ls-landed">
          <b>Records that landed</b>
          <ul>
            {step.landed.slice(0, 12).map((r, i) => (
              <li key={i}>
                <span className="ls-chip">{SYSTEMS[r.system]?.name ?? r.system}</span> {r.text}{' '}
                <button type="button" className="pc-link" onClick={() => go({ product: SYSTEMS[r.system]?.product, env })}>Open in {SYSTEMS[r.system]?.product}</button>
              </li>
            ))}
            {step.landed.length > 12 && <li>and {step.landed.length - 12} more</li>}
          </ul>
        </div>
      )}
    </section>
  )
}
