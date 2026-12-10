// "After the order": the learner follows one order through what happens later, one step at a time. The steps and their
// side effects are in src/lab/brightmart-after.js.
import { useState } from 'react'
import { dayText } from '../../lab/platform.js'
import { isClosed, missingChoices, nextStage, outOfStock, stagesOf, statusesOf, statusText } from '../../lab/brightmart-after.js'
import './journey.css'

const HOW = { delivery: 'home delivery', pickup: 'store pickup', curbside: 'curbside pickup', ship: 'parcel post' }
const money = (n) => `EUR ${Number(n ?? 0).toFixed(2)}`

function Happened({ event, go }) {
  return (
    <>
      <p>{event.what}</p>
      <dl className="oj-route">
        <div>
          <dt>From</dt>
          <dd>{event.from}</dd>
        </div>
        <div>
          <dt>To</dt>
          <dd>{event.to}</dd>
        </div>
        <div>
          <dt>System</dt>
          <dd>{event.system}</dd>
        </div>
      </dl>
      {event.note && <p className="oj-note">{event.note}</p>}
      {event.records?.length > 0 && (
        <details>
          <summary>What was written ({event.records.length})</summary>
          <ul className="oj-records">
            {event.records.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </details>
      )}
      {event.links?.length > 0 && (
        <div className="oj-links">
          {event.links.map((l) => (
            <button key={l.label} type="button" className="oj-link" onClick={() => go(l.place)}>
              {l.label}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

export default function OrderJourney({ state, update, go }) {
  const [picked, setPicked] = useState(null)
  const [blocked, setBlocked] = useState(null) // { orderId, event } of a step that could not be done
  const [missing, setMissing] = useState('')
  const orders = [...(state.shop?.orders ?? [])].reverse()

  if (!orders.length) {
    return (
      <section className="oj">
        <h3 className="oj-title">After the order</h3>
        <p className="oj-empty">There is no order to follow yet. Place one on the web shop, then come back here to see what happens to it after the customer has paid.</p>
      </section>
    )
  }

  const order = orders.find((o) => o.orderId === picked) ?? orders[0]
  const stages = stagesOf(state, order)
  const next = stages.find((x) => x.next)
  const stuck = blocked?.orderId === order.orderId && blocked.event.stage === next?.id ? blocked.event : null
  const statuses = statusesOf(order)
  const rank = statuses.indexOf(order.status)
  const choices = missingChoices(order)
  const sku = choices.some((i) => i.sku === missing) ? missing : choices[0]?.sku
  const noRefund = blocked?.orderId === order.orderId && blocked.event.stage === 'stock' && order.status === 'PICKING' ? blocked.event : null

  const apply = (result) => {
    update(() => result.state)
    setBlocked(result.event?.blocked ? { orderId: order.orderId, event: result.event } : null)
  }
  const move = () => apply(nextStage(state, order.orderId))

  return (
    <section className="oj">
      <h3 className="oj-title">After the order</h3>
      <p className="oj-intro">The customer already has the answer. Everything below happens later, and each part can wait or fail on its own.</p>

      <div className="oj-card">
        <label className="oj-pick">
          <span>Order</span>
          <select value={order.orderId} onChange={(e) => setPicked(e.target.value)}>
            {orders.map((o) => (
              <option key={o.orderId} value={o.orderId}>
                {o.orderId}, {money(o.total)}, {statusText(o)}
              </option>
            ))}
          </select>
        </label>
        <p className="oj-summary">
          {(order.items ?? []).map((i) => `${i.qty} x ${i.name}`).join(', ')}
          <span>
            {money(order.total)}
            {order.placedAt != null && `, placed ${dayText(order.placedAt)}`}
            {order.channel && `, ${order.channel === 'mobile' ? 'mobile app' : 'web shop'}`}
            {`, ${HOW[order.fulfilment] ?? HOW.delivery}`}
            {order.trackingId && order.fulfilment !== 'pickup' && order.fulfilment !== 'curbside' && `, tracking ${order.trackingId}`}
          </span>
        </p>
        <ol className="oj-status" aria-label="Status of the order">
          {statuses.map((s, i) => (
            <li key={s} className={i <= rank ? 'is-on' : ''} aria-current={i === rank ? 'step' : undefined}>
              {statusText(order, s)}
            </li>
          ))}
        </ol>
        <div className="oj-action">
          {next ? (
            <>
              <button type="button" className="oj-move" onClick={move}>
                {next.action ?? 'Move to the next step'}
              </button>
              <span>
                Next: {next.title}
              </span>
            </>
          ) : isClosed(order) ? (
            <span role="status">This order is {statusText(order).toLowerCase()}, so nothing more happens to it.</span>
          ) : (
            <span className="oj-done" role="status">
              This order has gone all the way: {statusText(order, 'DELIVERED').toLowerCase()}, the customer told and the order copied.
            </span>
          )}
        </div>
        {choices.length > 0 && (
          <div className="oj-stock">
            <label className="oj-pick">
              <span>Missing on the shelf</span>
              <select value={sku} onChange={(e) => setMissing(e.target.value)}>
                {choices.map((i) => (
                  <option key={i.sku} value={i.sku}>
                    {i.qty} x {i.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="oj-link" onClick={() => apply(outOfStock(state, order.orderId, sku))}>
              Item is out of stock
            </button>
            <span className="oj-muted">{order.substitutions === true ? 'The customer allows substitutes.' : 'No substitutes: a missing item is refunded.'}</span>
          </div>
        )}
        {noRefund && (
          <div role="alert" className="oj-alert">
            <Happened event={noRefund} go={go} />
          </div>
        )}
      </div>

      {order.substitutionLog?.map((x) => (
        <div key={x.sku} className="oj-card">
          <div className="oj-head">
            <h4>{x.event.title}</h4>
            <span className="oj-muted">{dayText(x.t)}</span>
          </div>
          <Happened event={x.event} go={go} />
        </div>
      ))}

      <ol className="oj-line">
        {stages.map((x, i) => (
          <li key={x.id} className={`oj-step${x.done ? ' is-done' : ''}${x.next ? ' is-next' : ''}${x.next && stuck ? ' is-blocked' : ''}`}>
            <span className="oj-dot" aria-hidden="true">
              {i + 1}
            </span>
            <div className="oj-body">
              <div className="oj-head">
                <h4>{x.title}</h4>
                <span className="oj-state">{x.done ? 'Done' : x.next ? (stuck ? 'Blocked' : 'Next') : 'Later'}</span>
              </div>
              {x.event ? (
                <>
                  <p className="oj-when">{dayText(x.event.t)}</p>
                  <Happened event={x.event} go={go} />
                </>
              ) : x.next && stuck ? (
                <div role="alert">
                  <Happened event={stuck} go={go} />
                </div>
              ) : (
                <p className="oj-muted">
                  {x.from} to {x.to}
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
