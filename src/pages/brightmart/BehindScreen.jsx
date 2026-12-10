// "Behind the screen": what happened inside Brightmart's APIs after one action in the web shop. It reads the steps that
// shopCall returns (src/lab/brightmart-shop.js) and changes nothing.
import { useEffect, useState } from 'react'
import { SYSTEMS } from '../../lab/landscape-model.js'
import './behind.css'

// the job of each app that the product, checkout and tracking pages reach
const JOBS = {
  'web-shop-exp-api': 'The front door for the web shop. It takes the shop\'s request and passes it to the right Process API.',
  'catalog-prc-api': 'Builds the product page: it joins the product, its price and its availability into one answer.',
  'availability-prc-api': 'Works out if the article is in stock, from the warehouse stock and the store stock.',
  'orders-prc-api': 'Runs the checkout: customer, payment, stock reservation, order, warehouse, parcel label and mail.',
  'shipments-prc-api': 'Answers "where is my parcel": it reads the order, then asks the carrier.',
  'products-sys-api': 'Reads the product data from the PIM, the system that holds product information.',
  'prices-sys-api': 'Asks the price and promotion engine what the article costs now.',
  'inventory-sys-api': 'Reads the stock in SAP and reserves it there as a sales order.',
  'pos-sys-api': 'Reads the store stock from the till (point of sale) tables in SQL Server.',
  'customers-sys-api': 'Reads the customer from Salesforce.',
  'payments-sys-api': 'Asks the payment provider to authorize the payment.',
  'orders-sys-api': 'Books and reads orders in the order management system.',
  'warehouse-sys-api': 'Tells the warehouse system to release the goods for picking.',
  'carriers-sys-api': 'Talks to the carriers: buys the parcel label and reads the tracking.',
  'notifications-sys-api': 'Sends the mail (or SMS) to the customer.',
}

const LAYER_JOBS = {
  Experience: 'shapes the answer for one channel',
  Process: 'combines data and runs the business steps',
  System: 'hides one real system behind an API',
}

const failed = (h) => Boolean(h.stopped) || h.status === null || h.status === 0 || h.status >= 400
const tone = (h) => (failed(h) ? (h.soft ? 'warn' : 'bad') : 'ok')
const layerName = (h) => (h.kind === 'listener' ? 'Listener' : h.kind === 'event' ? 'Event' : h.layer ?? 'App')
const statusText = (h) => {
  if (h.kind === 'event') return 'sent'
  if (h.stopped) return `${h.status || 'no answer'} (app ${h.stopped})`
  return h.status || 'no answer'
}
const errorText = (h) => {
  const line = h.lines?.find((l) => l.level === 'ERROR')?.text
  return h.error ?? line?.match(/Message: ([^\n]+)/)?.[1] ?? null
}
const systemName = (id) => SYSTEMS[id]?.name ?? id
const keyOf = (step) => `${step.cid ?? ''}|${step.t ?? ''}|${step.title}`

// every hop of the tree in the order of the calls, with its caller
function inCallOrder(hop, from, out) {
  out.push({ hop, from })
  hop.children.forEach((c) => inCallOrder(c, hop.app, out))
  return out
}

export default function BehindScreen({ steps = [], go }) {
  const [choice, setChoice] = useState(null)
  if (!steps.length) {
    return (
      <section className="bs">
        <h3 className="bs-title">Behind the screen</h3>
        <p className="bs-empty">Nothing to show yet. Do something in the shop (open the product, pay, or track an order), then come back here to see what the APIs and systems did.</p>
      </section>
    )
  }
  // a pick holds until the shop does something new
  const newest = keyOf(steps[steps.length - 1])
  const picked = choice?.newest === newest ? steps.find((s) => keyOf(s) === choice.key) : null
  const step = picked ?? steps[steps.length - 1]
  const current = keyOf(step)

  return (
    <section className="bs">
      <h3 className="bs-title">Behind the screen</h3>
      {steps.length > 1 && (
        <div className="bs-picker" role="group" aria-label="Actions in the shop, newest first">
          {steps.map((s, i) => ({ s, i })).reverse().map(({ s, i }) => (
            <button key={`${keyOf(s)}${i}`} type="button" className={`bs-pick${keyOf(s) === current ? ' is-on' : ''}${s.ok ? '' : ' is-bad'}`} aria-pressed={keyOf(s) === current} onClick={() => setChoice({ newest, key: keyOf(s) })}>
              {i + 1}. {s.title}
              {!s.ok && <span className="bs-pick-flag">failed</span>}
            </button>
          ))}
        </div>
      )}
      <StepView key={current} step={step} go={go} />
    </section>
  )
}

function StepView({ step, go }) {
  const order = [step.root, ...(step.listeners ?? [])].flatMap((h) => inCallOrder(h, null, []))
  const [pos, setPos] = useState(0)
  const [playing, setPlaying] = useState(false)
  const last = order.length - 1
  const at = Math.min(pos, last)
  const firstBad = order.findLastIndex(({ hop }) => failed(hop) && !hop.soft)

  useEffect(() => {
    if (!playing) return undefined
    const timer = setTimeout(() => {
      setPos((p) => Math.min(p + 1, last))
      if (pos + 1 >= last) setPlaying(false)
    }, 1600)
    return () => clearTimeout(timer)
  }, [playing, pos, last])

  const show = (i) => {
    setPlaying(false)
    setPos(i)
  }
  const play = () => {
    if (playing) return setPlaying(false)
    if (at >= last) setPos(0)
    setPlaying(last > 0)
  }

  const reached = order.map(({ hop }) => hop)
  const landed = step.landed ?? []
  const systems = [...new Set([...reached.flatMap((h) => h.systems ?? []), ...landed.map((r) => r.system)])]
  const brokenSystems = new Set(reached.filter((h) => failed(h) && h.layer === 'System').flatMap((h) => h.systems ?? []))
  const active = order[at]

  return (
    <>
      <div className={`bs-summary ${step.ok ? 'is-ok' : 'is-bad'}`}>
        <p className="bs-line">
          <code>{step.req.m} {step.req.p}</code>
          <span>answer <b className={step.res?.status >= 200 && step.res.status < 300 ? 'bs-good' : 'bs-danger'}>{step.res?.status || 'none'}</b></span>
          <span>{step.res?.ms ?? 0} ms in total</span>
          {step.cid && <span>correlation ID <code>{step.cid}</code></span>}
        </p>
        <p className="bs-muted">
          {step.ok ? 'Every call was answered.' : `Failed in: ${step.failed.map((f) => `${f.app}${f.stopped ? ` (${f.stopped})` : ''}${f.error ? `, ${f.error}` : ''}`).join('; ')}.`}
          {step.res?.policy && ` Refused by the policy ${step.res.policy}.`}
        </p>
        {(step.req.body || step.res?.body) && (
          <details>
            <summary>Request and answer bodies</summary>
            {step.req.body && <pre className="bs-pre">Request  {step.req.body}</pre>}
            {step.res?.body && <pre className="bs-pre">Answer   {step.res.body}</pre>}
          </details>
        )}
      </div>

      <h4 className="bs-h">Walk through</h4>
      <p className="bs-muted">Go through the calls one at a time, in the order they were made. You can also select any app in the tree.</p>
      <div className="bs-controls">
        <button type="button" className="bs-btn" disabled={at === 0} onClick={() => show(at - 1)}>Previous</button>
        <button type="button" className="bs-btn is-main" disabled={last === 0} onClick={play}>{playing ? 'Pause' : 'Play'}</button>
        <button type="button" className="bs-btn" disabled={at === last} onClick={() => show(at + 1)}>Next</button>
        {firstBad >= 0 && <button type="button" className="bs-btn is-danger" onClick={() => show(firstBad)}>Go to the failure</button>}
        <span className="bs-muted" aria-live="polite">Call {at + 1} of {order.length}</span>
      </div>

      <HopDetail hop={active.hop} from={active.from} step={step} go={go} />

      <h4 className="bs-h">Call tree</h4>
      <ol className="bs-layers" aria-label="The layers, from the shop to the real systems">
        <li>Web shop</li>
        <li className="bs-l-experience">Experience</li>
        <li className="bs-l-process">Process</li>
        <li className="bs-l-system">System</li>
        <li className="bs-l-real">Real system</li>
      </ol>
      <ul className="bs-tree">
        {[step.root, ...(step.listeners ?? [])].map((h, i) => (
          <Node key={i} hop={h} order={order} at={at} onPick={show} />
        ))}
      </ul>

      <h4 className="bs-h">Systems touched</h4>
      {systems.length === 0 ? (
        <p className="bs-muted">No system behind the APIs was reached.</p>
      ) : (
        <div className="bs-row">
          {systems.map((id) => (
            <button key={id} type="button" className={`bs-btn${brokenSystems.has(id) ? ' is-danger' : ''}`} disabled={!SYSTEMS[id]} onClick={() => go({ product: SYSTEMS[id].product })}>
              {systemName(id)}{brokenSystems.has(id) ? ' (call failed)' : ''}
            </button>
          ))}
        </div>
      )}

      <h4 className="bs-h">Records that landed</h4>
      {landed.length === 0 ? (
        <p className="bs-muted">{step.req.m === 'GET' ? 'Nothing was written: this action only reads.' : 'No new record was written in a system that the lab shows.'}</p>
      ) : (
        <ul className="bs-landed">
          {landed.map((r, i) => (
            <li key={i}>
              <button type="button" className="bs-chip" disabled={!SYSTEMS[r.system]} title="Open this system" onClick={() => go({ product: SYSTEMS[r.system].product })}>{systemName(r.system)}</button>
              <span>{r.text}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

// the request, answer and logs of the call that the walk through is on
function HopDetail({ hop, from, step, go }) {
  const error = errorText(hop)
  const caller = from ?? (hop.kind === 'listener' ? 'a message' : step.req.as)
  return (
    <div className={`bs-detail bs-t-${tone(hop)}`}>
      <p className="bs-line">
        <span>{caller}</span>
        <span aria-label="calls">&rarr;</span>
        <b>{hop.app ?? 'sender'}</b>
      </p>
      <dl className="bs-facts">
        <dt>Request</dt>
        <dd>{hop.m ? <code>{hop.m} {hop.p}</code> : hop.kind === 'listener' ? 'picked up by a listener' : 'event'}</dd>
        <dt>Status</dt>
        <dd className={failed(hop) ? 'bs-danger' : 'bs-good'}>{statusText(hop)}</dd>
        <dt>Time</dt>
        <dd>{hop.ms === null || hop.ms === undefined ? 'not measured' : `${hop.ms} ms${hop.children.length ? ', with the calls below it' : ''}`}</dd>
        {error && (
          <>
            <dt>Error</dt>
            <dd className="bs-danger">{error}</dd>
          </>
        )}
      </dl>
      {hop.soft && failed(hop) && <p className="bs-muted">This call has a fallback: the caller can answer without it.</p>}
      {hop.lines?.length > 0 ? (
        <pre className="bs-pre">
          {hop.lines.map((l, i) => (
            <span key={i} className={`bs-log bs-log-${l.level.toLowerCase()}`}>{l.level.padEnd(5)} {l.text}{'\n'}</span>
          ))}
        </pre>
      ) : (
        <p className="bs-muted">
          {hop.noLog && failed(hop) ? `The app wrote no log for this request: ${hop.stopped ? `it is ${hop.stopped}` : 'the gateway or the network refused it'}.` : 'No log lines for this call.'}
        </p>
      )}
      {hop.skipped?.length > 0 && <p className="bs-danger">Not reached after this: {hop.skipped.map((x) => `${x.m} ${x.app}`).join(', ')}</p>}
      {hop.app && hop.kind !== 'event' && (
        <div className="bs-row">
          <button type="button" className="bs-btn" onClick={() => go({ product: 'Runtime Manager', app: hop.app, tab: 'Logs' })}>Logs in Runtime Manager</button>
          <button type="button" className="bs-btn" onClick={() => go({ product: 'API Manager' })}>API Manager</button>
        </div>
      )}
    </div>
  )
}

function Node({ hop, order, at, onPick }) {
  const index = order.findIndex((o) => o.hop === hop)
  const layer = layerName(hop)
  return (
    <li>
      <button type="button" className={`bs-node bs-l-${layer.toLowerCase()} bs-t-${tone(hop)}${index === at ? ' is-active' : ''}`} aria-current={index === at ? 'step' : undefined} onClick={() => onPick(index)}>
        <span className="bs-node-head">
          <span className="bs-num">{index + 1}</span>
          <span className="bs-layer" title={LAYER_JOBS[layer]}>{layer}</span>
          <b>{hop.app ?? 'sender'}</b>
          <span className="bs-status">{statusText(hop)}{hop.ms ? `, ${hop.ms} ms` : ''}</span>
        </span>
        <span className="bs-job">{JOBS[hop.app] ?? (LAYER_JOBS[layer] ? `This app ${LAYER_JOBS[layer]}.` : '')}</span>
      </button>
      {(hop.children.length > 0 || hop.skipped?.length > 0 || hop.systems?.length > 0) && (
        <ul>
          {hop.systems?.map((id) => (
            <li key={id}>
              <span className={`bs-real${failed(hop) ? ' is-bad' : ''}`}><span className="bs-layer">Real system</span>{systemName(id)}</span>
            </li>
          ))}
          {hop.children.map((c, i) => (
            <Node key={`${c.app}${i}`} hop={c} order={order} at={at} onPick={onPick} />
          ))}
          {hop.skipped?.map((x, i) => (
            <li key={`skip${i}`}>
              <span className="bs-skip"><span className="bs-layer">Not reached</span><b>{x.app}</b> <code>{x.m} {x.p}</code></span>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
