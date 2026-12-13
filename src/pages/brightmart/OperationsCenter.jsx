import { useMemo, useState } from 'react'
import { money, statusLabel } from '../../lab/brightmart-sor.js'
import { timeText } from '../../lab/platform.js'
import { traceOrder, tradeOrders } from './order-trace.js'

const tone = (order) => order?.hold || ['CANCELLED', 'RETURNED'].includes(order?.status) ? 'bad' : order?.status === 'DELIVERED' ? 'ok' : 'wait'

export default function OperationsCenter({ state, go, onTrace }) {
  const [filter, setFilter] = useState('all')
  const [selected, setSelected] = useState('')
  const orders = useMemo(() => [...(state.shop?.orders ?? []), ...tradeOrders(state)].sort((a, b) => (b.placedAt ?? 0) - (a.placedAt ?? 0)), [state])
  const shown = orders.filter((o) => filter === 'all' || (filter === 'attention' ? Boolean(o.hold) || ['CANCELLED', 'RETURNED'].includes(o.status) : o.status === filter))
  const order = shown.find((o) => o.orderId === selected) ?? shown[0]
  const trace = order ? traceOrder(state, order.orderId) : null
  const events = state.eventBus?.events ?? []
  const eventCount = order ? events.filter((e) => e.key === order.orderId || e.payload?.orderId === order.orderId).length : 0

  return (
    <section className="bm-ops-center" aria-labelledby="bm-ops-title">
      <header className="bm-ops-head">
        <div><p className="bm-eyebrow">Operations · Sandbox</p><h2 id="bm-ops-title">Order Operations Center</h2><p className="bm-muted">Monitor each order from checkout to fulfilment. See the API calls, events, and systems involved.</p></div>
        <div className="bm-ops-kpis"><span><b>{orders.length}</b> orders</span><span><b>{orders.filter((o) => o.status === 'DELIVERED').length}</b> complete</span><span className={orders.some((o) => o.hold) ? 'is-bad' : ''}><b>{orders.filter((o) => o.hold).length}</b> attention</span></div>
      </header>
      <div className="bm-ops-filters" role="toolbar" aria-label="Order filters">
        {['all', 'attention', 'CONFIRMED', 'PICKING', 'IN_TRANSIT', 'DELIVERED'].map((key) => <button key={key} type="button" className={filter === key ? 'is-active' : ''} onClick={() => setFilter(key)}>{key === 'all' ? 'All orders' : key === 'attention' ? 'Needs attention' : statusLabel({ status: key })}</button>)}
      </div>
      {!orders.length ? <p className="bm-empty">No orders yet. Place an order in the Web Shop or Mobile App to populate the operations view.</p> : (
        <div className="bm-ops-layout">
          <div className="bm-order-list" role="listbox" aria-label="Orders">
            {shown.map((o) => <button key={o.orderId} type="button" role="option" aria-selected={order?.orderId === o.orderId} className={`bm-order-row is-${tone(o)}`} onClick={() => setSelected(o.orderId)}><span><b>{o.orderId}</b><small>{o.customerId ?? 'Wholesale'} · {o.channel ?? 'partner'}</small></span><span><strong>{statusLabel(o)}</strong><small>{money(o.total)}</small></span></button>)}
            {!shown.length && <p className="bm-empty">No orders match this filter.</p>}
          </div>
          {order && trace && <div className="bm-order-detail">
            <div className="bm-detail-title"><div><p className="bm-eyebrow">Selected order</p><h3>{order.orderId}</h3><p className="bm-muted">{order.customerId ?? order.partner} · {money(order.total)} · {order.channel ?? 'partner portal'}</p></div><span className={`bm-status-pill is-${tone(order)}`}>{statusLabel(order)}</span></div>
            {order.hold && <div className="bm-alert"><b>Attention required:</b> {order.hold.reason ?? 'This order is on hold.'} Use the support or recovery tools to resolve it.</div>}
            <dl className="bm-order-facts"><div><dt>Correlation ID</dt><dd><code>{trace.timeline.find((x) => x.code)?.code ?? `order-${order.orderId}`}</code></dd></div><div><dt>Business events</dt><dd>{eventCount} recorded</dd></div><div><dt>Placed</dt><dd>{timeText(order.placedAt ?? 0)}</dd></div><div><dt>Fulfilment</dt><dd>{order.fulfilment ?? 'Delivery'}</dd></div></dl>
            <h4>What happened</h4>
            <ol className="bm-ops-timeline">{trace.timeline.slice(-8).map((item, i) => <li key={`${item.t ?? i}-${item.who}`} className={`is-${item.status}`}><span className="bm-timeline-dot" /><span><b>{item.who}</b><small>{item.what}{item.code ? ` · ${item.code}` : ''}</small></span><time>{item.t != null ? timeText(item.t) : ''}</time></li>)}</ol>
            <div className="bm-detail-actions"><button type="button" className="bm-primary" onClick={() => onTrace(order.orderId)}>Open full trace</button><button type="button" className="bm-outline" onClick={() => go({ product: 'Runtime Manager', app: trace.logs[0]?.app, tab: 'Logs' })}>Open logs</button><button type="button" className="bm-outline" onClick={() => go({ product: 'Kafka', cluster: 'brightmart-events', view: 'topics' })}>Open events</button></div>
          </div>}
        </div>
      )}
    </section>
  )
}
