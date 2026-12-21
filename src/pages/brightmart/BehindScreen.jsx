// "Behind the screen": what happened inside Brightmart's APIs after one action in the web shop or the mobile app. It reads the steps that
// shopCall returns (src/lab/brightmart-shop.js) and changes nothing.
import { useEffect, useId, useState } from 'react'
import { exchangeOf } from '../../lab/call-exchange.js'
import { SYSTEMS } from '../../lab/landscape-model.js'
import CallExchange from './CallExchange.jsx'
import './behind.css'

// the job of each app that the product, checkout and tracking pages reach
const JOBS = {
  'web-shop-exp-api': 'The front door for the web shop. It takes the shop\'s request and passes it to the right Process API.',
  'mobile-app-exp-api': 'The front door for the mobile app. It gives the phone only the fields its screens need.',
  'customers-prc-api': 'Builds the profile: it joins the customer with the loyalty account.',
  'loyalty-sys-api': 'Reads the tier and points from the loyalty platform.',
  'catalog-prc-api': 'Builds the product page: it joins the product, its price and its availability into one answer.',
  'availability-prc-api': 'Works out if the article is in stock, from the warehouse stock and the store stock.',
  'orders-prc-api': 'Runs the checkout: customer, payment, stock reservation, order, warehouse, parcel label and mail.',
  'returns-prc-api': 'Runs a return: the warehouse books the parcel back, the payment provider refunds and the customer is mailed.',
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
const jobOf = (h) => JOBS[h.app] ?? (LAYER_JOBS[layerName(h)] ? `This app ${LAYER_JOBS[layerName(h)]}.` : undefined)
const systemName = (id) => SYSTEMS[id]?.name ?? id
const keyOf = (step) => `${step.cid ?? ''}|${step.t ?? ''}|${step.title}`

// every hop of the tree in the order of the calls, with its caller
function inCallOrder(hop, from, out) {
  out.push({ hop, from })
  hop.children.forEach((c) => inCallOrder(c, hop.app, out))
  return out
}

// where each bar of the waterfall starts. A hop only knows how long it took, so the calls of an app are laid one after the other
// inside it, and the listeners follow after the answer.
function timeline(step) {
  const spans = new Map()
  let end = 0
  const place = (hop, start) => {
    spans.set(hop, start)
    end = Math.max(end, start + (hop.ms ?? 0))
    const inner = hop.children.reduce((n, c) => n + (c.ms ?? 0), 0)
    let next = start + Math.max(0, (hop.ms ?? 0) - inner) / 2
    for (const c of hop.children) {
      place(c, next)
      next += c.ms ?? 0
    }
  }
  place(step.root, 0)
  for (const h of step.listeners ?? []) place(h, end)
  return { spans, total: Math.max(end, 1) }
}

export default function BehindScreen({ steps = [], go }) {
  const [choice, setChoice] = useState(null)
  if (!steps.length) {
    return (
      <section className="bs">
        <h3 className="bs-title">Behind the screen</h3>
        <p className="bs-empty">Nothing to show yet. Open a product, place an order, track a delivery, or open your profile in the Web Shop or Mobile App. Then return here to see the API calls and systems involved.</p>
      </section>
    )
  }
  // a pick holds until the customer does something new
  const newest = keyOf(steps[steps.length - 1])
  const picked = choice?.newest === newest ? steps.find((s) => keyOf(s) === choice.key) : null
  const step = picked ?? steps[steps.length - 1]
  const current = keyOf(step)

  return (
    <section className="bs">
      <h3 className="bs-title">Behind the screen</h3>
      {steps.length > 1 && (
        // one line however many actions there were: a list of them, newest first, and how many failed
        <div className="bs-picker">
          <label className="bs-pick-label" htmlFor="bs-pick">
            Action
          </label>
          <select id="bs-pick" className="bs-pick-select" value={current} onChange={(e) => setChoice({ newest, key: e.target.value })}>
            {steps.map((s, i) => ({ s, i })).reverse().map(({ s, i }) => (
              <option key={`${keyOf(s)}${i}`} value={keyOf(s)}>
                {i + 1}. {s.title}
                {s.ok ? '' : ' (failed)'}
              </option>
            ))}
          </select>
          {steps.some((s) => !s.ok) && (
            <span className="bs-pick-flag">
              {steps.filter((s) => !s.ok).length} of {steps.length} failed
            </span>
          )}
        </div>
      )}
      <StepView key={current} step={step} go={go} />
    </section>
  )
}

const SHOWN_RECORDS = 5
const TABS = [['overview', 'Overview'], ['logs', 'Logs']]

function StepView({ step, go }) {
  const roots = [step.root, ...(step.listeners ?? [])]
  const order = roots.flatMap((h) => inCallOrder(h, null, []))
  const [pos, setPos] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [tab, setTab] = useState('overview')
  const [jobs, setJobs] = useState(true)
  const [allRecords, setAllRecords] = useState(false)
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
  const time = timeline(step)
  const answered = step.res?.status >= 200 && step.res.status < 300

  return (
    <>
      <div className="bs-card">
        <div className="bs-request">
          <code className="bs-endpoint">{step.req.m} {step.req.p}</code>
          {step.cid && <span className="bs-muted bs-small">correlation ID <code>{step.cid}</code></span>}
        </div>
        <dl className="bs-tiles">
          <div className={`bs-tile ${answered ? 'is-ok' : 'is-bad'}`}>
            <dt>Status</dt>
            <dd>{step.res?.status || 'none'}</dd>
          </div>
          <div className="bs-tile">
            <dt>Total time</dt>
            <dd>{step.res?.ms ?? 0} <small>ms</small></dd>
          </div>
          <div className="bs-tile">
            <dt>Calls</dt>
            <dd>{order.length}</dd>
          </div>
          <div className={`bs-tile${brokenSystems.size ? ' is-bad' : ''}`}>
            <dt>Systems</dt>
            <dd>{systems.length}{brokenSystems.size > 0 && <small> {brokenSystems.size} failed</small>}</dd>
          </div>
        </dl>
        <p className={`bs-verdict ${step.ok ? 'is-ok' : 'is-bad'}`}>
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

      <div className="bs-card">
        <div className="bs-card-head">
          <h4 className="bs-h">Trace</h4>
          <label className="bs-check bs-small">
            <input type="checkbox" checked={jobs} onChange={(e) => setJobs(e.target.checked)} />
            Show each app&apos;s job
          </label>
        </div>
        <p className="bs-muted bs-small">Walk through: go through the calls one at a time, in the order they were made. You can also select any app in the trace.</p>
        <div className="bs-row">
          <button type="button" className="bs-btn" disabled={at === 0} onClick={() => show(at - 1)}>Previous</button>
          <button type="button" className="bs-btn is-main" disabled={last === 0} onClick={play}>{playing ? 'Pause' : 'Play'}</button>
          <button type="button" className="bs-btn" disabled={at === last} onClick={() => show(at + 1)}>Next</button>
          {firstBad >= 0 && <button type="button" className="bs-btn is-danger" onClick={() => show(firstBad)}>Go to the failure</button>}
          <span className="bs-muted bs-small" aria-live="polite">Call {at + 1} of {order.length}</span>
        </div>

        <ol className="bs-layers" aria-label="The layers, from the app to the real systems">
          <li>{step.req.as === 'Brightmart Mobile App' ? 'Mobile app' : 'Web shop'}</li>
          <li className="bs-l-experience">Experience</li>
          <li className="bs-l-process">Process</li>
          <li className="bs-l-system">System</li>
          <li className="bs-l-real">Real system</li>
        </ol>
        <div className="bs-axis" aria-hidden="true">
          <span>Call</span>
          <span className="bs-axis-time"><span>0 ms</span><span>{Math.round(time.total)} ms</span></span>
          <span>Status</span>
        </div>
        <ul className="bs-tree">
          {roots.map((h, i) => (
            <Node key={i} hop={h} depth={0} order={order} at={at} onPick={show} time={time} jobs={jobs} step={step} />
          ))}
        </ul>
        <p className="bs-muted bs-small">A bar is as long as the call took, including the calls below it. Where it starts follows the order of the calls.</p>
      </div>

      <HopDetail hop={active.hop} from={active.from} number={at + 1} step={step} go={go} tab={tab} setTab={setTab} />

      <div className="bs-card">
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
      </div>

      <div className="bs-card">
        <h4 className="bs-h">Records that landed{landed.length > 0 && <span className="bs-count">{landed.length}</span>}</h4>
        {landed.length === 0 ? (
          <p className="bs-muted">{step.req.m === 'GET' ? 'Nothing was written: this action only reads.' : 'No new record was written in a system that the lab shows.'}</p>
        ) : (
          <ul className="bs-landed">
            {(allRecords ? landed : landed.slice(0, SHOWN_RECORDS)).map((r, i) => (
              <li key={i}>
                <button type="button" className="bs-chip" disabled={!SYSTEMS[r.system]} title="Open this system" onClick={() => go({ product: SYSTEMS[r.system].product })}>{systemName(r.system)}</button>
                <span>{r.text}</span>
              </li>
            ))}
          </ul>
        )}
        {landed.length > SHOWN_RECORDS && (
          <button type="button" className="bs-btn" aria-expanded={allRecords} onClick={() => setAllRecords(!allRecords)}>
            {allRecords ? 'Show fewer' : `Show all ${landed.length}`}
          </button>
        )}
      </div>
    </>
  )
}

// the request, answer and logs of the call that the walk through is on
function HopDetail({ hop, from, number, step, go, tab, setTab }) {
  const id = useId()
  const error = errorText(hop)
  const caller = from ?? (hop.kind === 'listener' ? 'a message' : step.req.as)
  const layer = layerName(hop)
  const count = hop.lines?.length ?? 0
  const logErrors = hop.lines?.some((l) => l.level === 'ERROR')
  const onKey = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const next = tab === 'logs' ? 'overview' : 'logs'
    setTab(next)
    e.currentTarget.querySelector(`[data-tab="${next}"]`)?.focus()
  }
  return (
    <div className={`bs-card bs-detail bs-t-${tone(hop)}`}>
      <div className="bs-detail-head">
        <span className={`bs-tag bs-l-${layer.toLowerCase()}`} title={LAYER_JOBS[layer]}>{layer}</span>
        <h4 className="bs-h">{hop.app ?? 'sender'}</h4>
        <span className="bs-pill">{statusText(hop)}</span>
      </div>
      <p className="bs-muted bs-small">Call {number}: {caller} <span aria-label="calls">&rarr;</span> {hop.app ?? 'sender'}</p>
      {jobOf(hop) && (
        <div className="bs-explain">
          <span className="bs-label">What this app does</span>
          <p>{jobOf(hop)}</p>
        </div>
      )}
      <div className="bs-tabs" role="tablist" aria-label="Details of the call" onKeyDown={onKey}>
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" data-tab={key} id={`${id}-${key}`} aria-controls={`${id}-panel`} aria-selected={tab === key} tabIndex={tab === key ? 0 : -1} onClick={() => setTab(key)}>
            {label}
            {key === 'logs' && count > 0 && <span className={`bs-count${logErrors ? ' is-bad' : ''}`}>{count}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
        {tab === 'overview' ? (
          <>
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
            {hop.skipped?.length > 0 && <p className="bs-danger">Not reached after this: {hop.skipped.map((x) => `${x.m} ${x.app}`).join(', ')}</p>}
          </>
        ) : count > 0 ? (
          <pre className="bs-pre">
            {hop.lines.map((l, i) => (
              <span key={i} className={`bs-log-${l.level.toLowerCase()}`}>{l.level.padEnd(5)} {l.text}{'\n'}</span>
            ))}
          </pre>
        ) : (
          <p className="bs-muted">
            {hop.noLog && failed(hop) ? `The app wrote no log for this request: ${hop.stopped ? `it is ${hop.stopped}` : 'the gateway or the network refused it'}.` : 'No log lines for this call.'}
          </p>
        )}
      </div>
      {hop.app && hop.kind !== 'event' && (
        <div className="bs-row">
          <button type="button" className="bs-btn" onClick={() => go({ product: 'Runtime Manager', app: hop.app, tab: 'Logs' })}>Logs in Runtime Manager</button>
          <button type="button" className="bs-btn" onClick={() => go({ product: 'API Manager' })}>API Manager</button>
        </div>
      )}
    </div>
  )
}

// one row of the waterfall, with the rows of the calls it made below it
function Node({ hop, depth, order, at, onPick, time, jobs, step }) {
  const index = order.findIndex((o) => o.hop === hop)
  const http = /^(GET|POST|PUT|PATCH|DELETE)$/.test(hop.m ?? '')
  const data = http ? exchangeOf({ app: hop.app, m: hop.m, p: hop.p, code: hop.status, ms: hop.ms, error: errorText(hop) }, { cid: step.cid, caller: order[index]?.from, isFirst: hop === step.root, rootReq: step.req, rootRes: step.res }) : null
  const layer = layerName(hop)
  const start = time.spans.get(hop) ?? 0
  const measured = hop.ms !== null && hop.ms !== undefined
  const indent = { '--depth': Math.min(depth, 5) }
  const below = { '--depth': Math.min(depth + 1, 5) }
  return (
    <li>
      <button type="button" className={`bs-node bs-l-${layer.toLowerCase()} bs-t-${tone(hop)}${index === at ? ' is-active' : ''}`} aria-current={index === at ? 'step' : undefined} title={data ? `${data.summary}\nClick to see the request and the response` : jobOf(hop)} onClick={() => onPick(index)}>
        <span className="bs-node-name" style={indent}>
          <span className="bs-num">{index + 1}</span>
          <span className="bs-tag" title={LAYER_JOBS[layer]}>{layer}</span>
          <b>{hop.app ?? 'sender'}</b>
        </span>
        <span className="bs-track" aria-hidden="true">
          {measured && <span className="bs-bar" style={{ left: `min(${(start / time.total) * 100}%, 100% - 4px)`, width: `${(hop.ms / time.total) * 100}%` }} />}
        </span>
        <span className="bs-node-status">
          <span className="bs-status">{statusText(hop)}</span>
          <span className="bs-muted">{measured ? `${hop.ms} ms` : 'not measured'}</span>
        </span>
        {jobs && jobOf(hop) && <span className="bs-job" style={indent}>{jobOf(hop)}</span>}
      </button>
      {data && index === at && <CallExchange data={data} />}
      {(hop.children.length > 0 || hop.skipped?.length > 0 || hop.systems?.length > 0) && (
        <ul>
          {hop.systems?.map((id) => (
            <li key={id}>
              <span className={`bs-leaf bs-real${failed(hop) ? ' is-bad' : ''}`} style={below}><span className="bs-tag bs-l-real">Real system</span>{systemName(id)}</span>
            </li>
          ))}
          {hop.children.map((c, i) => (
            <Node key={`${c.app}${i}`} hop={c} depth={depth + 1} order={order} at={at} onPick={onPick} time={time} jobs={jobs} step={step} />
          ))}
          {hop.skipped?.map((x, i) => (
            <li key={`skip${i}`}>
              <span className="bs-leaf bs-skip" style={below}><span className="bs-tag">Not reached</span><b>{x.app}</b> <code>{x.m} {x.p}</code></span>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
