// Order tracer: pick an order (of the shop, the phone or a wholesale order of the partner portal) and see every system it reached, what each one knows of it now, the calls and events in
// time order and the log lines with its correlation IDs. The data comes from order-trace.js (the event log of the estate
// when brightmart-events.js is there, otherwise the shop trace, the journey of the order and the app logs).
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { money, statusLabel, when } from '../../lab/brightmart-sor.js'
import { timeText } from '../../lab/platform.js'
import { traceOrder, tradeOrders } from './order-trace.js'
import './tracer.css'

const STATUS = { ok: 'Done', wait: 'Waiting', bad: 'Problem', none: 'Not yet' }

function Go({ row, go }) {
  if (row.href)
    return (
      <a className="trc-link" href={row.href} target="brightmart-ops" rel="noopener">
        {row.link ?? 'Open'}
      </a>
    )
  if (!row.place) return null
  return (
    <button type="button" className="trc-link" onClick={() => go(row.place)}>
      {row.link ?? `Open ${row.place.product}`}
    </button>
  )
}

const Chip = ({ status }) => <span className={`trc-chip is-${status}`}>{STATUS[status] ?? status}</span>

const labelOf = (o) => o.statusText ?? statusLabel(o)
const placedOn = (o) => (o.channel === 'partner' ? `partner portal by ${o.byName ?? o.partner} for ${o.partner}` : o.channel === 'mobile' ? 'phone' : 'web shop')

export default function OrderTracer({ state, go }) {
  const [params] = useSearchParams()
  const orders = useMemo(() => [...(state.shop?.orders ?? [])].reverse(), [state.shop?.orders])
  const trade = useMemo(() => tradeOrders(state), [state])
  const [picked, setPicked] = useState(() => params.get('order') ?? '')
  const all = [...orders, ...trade]
  const orderId = all.some((o) => o.orderId === picked) ? picked : (orders[0]?.orderId ?? trade[0]?.orderId ?? '')
  const trace = useMemo(() => (orderId ? traceOrder(state, orderId) : null), [state, orderId])

  return (
    <section className="trc" aria-label="Order tracer">
      <h3 className="trc-title">Trace an order</h3>
      <p className="trc-muted">Choose an order to see its current status, connected systems, API calls, events, and logs.</p>
      {!all.length ? (
        <p className="trc-empty">No orders yet. Place an order in the Web Shop, Mobile App, or Partner Portal, then return here.</p>
      ) : (
        <>
          <label className="trc-pick">
            <span>Order</span>
            <select value={orderId} onChange={(e) => setPicked(e.target.value)}>
              {orders.length > 0 && (
                <optgroup label="Web shop and phone">
                  {orders.map((o) => (
                    <option key={o.orderId} value={o.orderId}>
                      {o.orderId}, {labelOf(o)}, {money(o.total)}
                    </option>
                  ))}
                </optgroup>
              )}
              {trade.length > 0 && (
                <optgroup label="Wholesale (partner portal)">
                  {trade.map((o) => (
                    <option key={o.orderId} value={o.orderId}>
                      {o.orderId}, {o.partner}, {labelOf(o)}, {money(o.total)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          {trace && <Trace trace={trace} go={go} />}
        </>
      )}
    </section>
  )
}

function Matrix({ rows, head, go }) {
  return (
    <div className="trc-scroll">
      <table className="trc-table">
        <thead>
          <tr>
            <th scope="col">System</th>
            <th scope="col">{head}</th>
            <th scope="col">Status</th>
            <th scope="col">
              <span className="trc-sr">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={`is-${r.status}`}>
              <th scope="row">{r.system}</th>
              <td>{r.what}</td>
              <td>
                <Chip status={r.status} />
              </td>
              <td>
                <Go row={r} go={go} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Trace({ trace, go }) {
  const { order, systems, subscribers, timeline, logs, source } = trace
  const all = [...systems, ...subscribers]
  const problems = all.filter((r) => r.status === 'bad').length
  const waiting = all.filter((r) => r.status === 'wait').length
  return (
    <>
      <dl className="trc-sum">
        <div>
          <dt>Status</dt>
          <dd>
            {labelOf(order)}
            {order.hold ? `, on hold (${order.hold.reason})` : ''}
          </dd>
        </div>
        <div>
          <dt>Placed</dt>
          <dd>
            {when(order.placedAt)} on the {placedOn(order)}
          </dd>
        </div>
        <div>
          <dt>Fulfilment</dt>
          <dd>{order.fulfilment ?? 'delivery'}</dd>
        </div>
        <div>
          <dt>Total</dt>
          <dd>
            {money(order.total)}
            {order.wholesale ? ', on invoice' : ''}
          </dd>
        </div>
        <div>
          <dt>Articles</dt>
          <dd>{order.items.map((i) => `${i.qty} x ${i.name}`).join(', ')}</dd>
        </div>
        {order.wholesale && (
          <div>
            <dt>Account</dt>
            <dd>
              {order.customerId}, sold-to {order.soldTo ?? '-'}, {order.cases ?? '?'} x case of {order.caseQty ?? '?'} at {money(order.unitPrice ?? 0)} a piece
              {order.salesOrder ? `, SAP sales order ${order.salesOrder}` : ''}
            </dd>
          </div>
        )}
      </dl>
      <p className="trc-muted" role="status">
        {problems ? `${problems} system(s) report a problem` : 'No system reports a problem'}
        {waiting ? `, ${waiting} still waiting` : ''}. {source === 'events' ? 'Read from the event log of the estate.' : 'Read from the shop trace, the journey of the order and the logs.'}
      </p>

      <h4 className="trc-h">Systems</h4>
      <Matrix rows={systems} head={`What it knows about ${order.orderId}`} go={go} />
      {subscribers.length > 0 && (
        <>
          <h4 className="trc-h">Systems that get its business events</h4>
          <Matrix rows={subscribers} head="Latest copy of an event about the order" go={go} />
        </>
      )}

      <h4 className="trc-h">Timeline</h4>
      {timeline.length ? (
        <ol className="trc-line">
          {timeline.map((r, i) => (
            <li key={i} className={`trc-step is-${r.status}${r.head ? ' is-head' : ''}`} style={{ '--depth': r.depth }}>
              <span className="trc-time">{r.t != null ? timeText(r.t) : ''}</span>
              <span className="trc-who">{r.who}</span>
              <span className="trc-what">
                {r.what}
                {r.code ? <b className="trc-code"> {r.code}</b> : null}
                {r.ms != null ? <span className="trc-ms"> {r.ms} ms</span> : null}
              </span>
              <Go row={r} go={go} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="trc-empty">This order has no calls in the trace any more (the trace keeps the last actions). The systems above still show where it is.</p>
      )}

      <details className="trc-logs">
        <summary>Log lines about {order.orderId} ({logs.length})</summary>
        {logs.length ? (
          <ul>
            {logs.map((l, i) => (
              <li key={i} className={`lv-${String(l.level).toLowerCase()}`}>
                <span className="trc-time">{timeText(l.t)}</span>
                <button type="button" className="trc-link" onClick={() => go(l.place)}>
                  {l.app}
                </button>
                <span className="trc-lvl">{l.level}</span>
                <span className="trc-what">{l.text}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="trc-empty">No app has a log line with this order or its correlation IDs.</p>
        )}
      </details>
    </>
  )
}
