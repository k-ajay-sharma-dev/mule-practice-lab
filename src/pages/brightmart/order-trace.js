// The data of the Order tracer: every system one order reached, read from the practice state. Pure, so the checks can
// run it in Node. traceOrder(state, orderId) -> { order, systems: [row], subscribers: [row], timeline: [row], logs: [line], source }
//   orderId: an order of the shop or the phone (O-...), or a wholesale order of the partner portal (WO-..., tradeOrders);
//   a wholesale order has wholesale: true, channel 'partner' and statusText (its status in words)
//   systems row:  { id, system, what, status: 'ok' | 'wait' | 'bad' | 'none', place?, href?, link? }
//   subscribers:  the same rows, one per system that subscribes to the business events of the order (brightmart-events.js)
//   timeline row: { t, depth, who, what, status, place?, href?, link? }
//   log line:     { t, app, level, text, place }
//   source: 'events' when brightmart-events.js answered, else 'trace' (the shop trace, the journey and the logs)
import { eventsFor } from '../../lab/brightmart-break.js'
import { binOf, orderOf, parcels, payments, statusLabel, when, wmsOrders } from '../../lab/brightmart-sor.js'
import { SYSTEMS as LANDSCAPE } from '../../lab/landscape-model.js'
import { serverOf, tablesOf, upgradeDatabases } from '../../lab/platform-db.js'
import { endOf } from '../../lab/platform-kafka.js'
import { rowsOf } from '../../lab/platform-snowflake.js'

const ENV = 'Sandbox'
const QUEUE = 'order-events'
const KAFKA = 'brightmart-events'
const SINK = 'snowflake-orders-sink'
const OPS = (path) => `#/signin?next=/ops/${path}`
const logsOf = (app) => ({ product: 'Runtime Manager', app, tab: 'Logs' })
const okStatus = (n) => n >= 200 && n < 400

// the shop calls of this order: the checkout that made it, and every call that named it
export function stepsOf(state, orderId) {
  const quoted = `"orderId":"${orderId}"`
  return (state.shopTrace ?? []).filter((st) => !st.screen && st.channel !== 'screen' && String(st.req?.p ?? '').includes(`/${orderId}`) || String(st.req?.body ?? '').includes(quoted) || String(st.res?.body ?? '').includes(quoted))
}

function hopRows(hop, t, depth, rows) {
  if (!hop) return
  const failed = hop.stopped || hop.error || !okStatus(hop.status)
  rows.push({
    t,
    depth,
    who: hop.app,
    what: `${hop.m ?? ''} ${hop.p ?? ''}`.trim() + (hop.stopped ? ' (the app is not running)' : hop.error ? ` (${hop.error})` : ''),
    status: failed ? 'bad' : 'ok',
    code: hop.status || null,
    ms: hop.ms ?? null,
    place: logsOf(hop.app),
    link: `Logs of ${hop.app}`,
  })
  for (const id of hop.systems ?? []) {
    const sys = LANDSCAPE[id]
    if (sys) rows.push({ t, depth: depth + 1, who: sys.name, what: failed ? 'Reached, the call did not succeed' : 'Reached', status: failed ? 'bad' : 'ok', place: { product: sys.product }, link: `Open ${sys.product}` })
  }
  for (const child of hop.children ?? []) hopRows(child, t, depth + 1, rows)
}

// the status of a copy of an event (brightmart-events.js) as a tracer status
function copyStatus(c) {
  if (c.status === 'waiting' || c.status === 'retrying') return 'wait'
  return c.status === 'dead' || c.error ? 'bad' : 'ok'
}
const placeOfCopy = (c) => c.record?.place ?? (c.product ? { product: c.product } : LANDSCAPE[c.system] ? { product: LANDSCAPE[c.system].product } : null)

// a business event of the order and every system that got (or still waits for) its copy
function eventRows(e) {
  const where = e.produced ? ` on ${e.topic}, partition ${e.partition}, offset ${e.offset}` : ' (still in the outbox, not on Kafka yet)'
  const rows = [{ t: e.t ?? null, depth: 0, who: e.source?.app ?? 'Event', what: `${e.title ?? e.type} (${e.type})${where}${e.cid ? `, correlation ID ${e.cid}` : ''}`, status: e.produced === false ? 'wait' : 'ok', head: true, ...(e.source?.app && { place: logsOf(e.source.app), link: `Logs of ${e.source.app}` }) }]
  for (const c of e.copies ?? []) {
    const place = placeOfCopy(c)
    const what = c.record?.text ?? c.error ?? c.statusText ?? c.status
    rows.push({ t: c.at ?? e.t ?? null, depth: 1, who: c.name ?? c.system, what: `${c.statusText ?? c.status}${c.app ? ` by ${c.app}` : ''}: ${what}${c.deadLetter ? ` (dead letter: ${c.deadLetter})` : ''}`, status: copyStatus(c), ...(place && { place, link: `Open ${place.product}` }) })
  }
  return rows
}

// one row per subscribing system: the copy of the latest event about the order, the worst status first
function subscriberRows(events) {
  const bySystem = new Map()
  const rank = { bad: 3, wait: 2, ok: 1 }
  for (const e of [...events].sort((a, b) => (a.t ?? 0) - (b.t ?? 0))) {
    for (const c of e.copies ?? []) {
      const key = c.sub ?? `${c.system}|${c.name}`
      const status = copyStatus(c)
      const prev = bySystem.get(key)
      if (prev && rank[prev.status] > rank[status] && prev.status !== 'ok') continue
      const place = placeOfCopy(c)
      bySystem.set(key, { id: `ev-${key}`, system: c.name ?? c.system, what: `${e.title ?? e.type}: ${c.statusText ?? c.status}${c.error && status !== 'ok' ? `, ${c.error}` : ''}`, status, ...(place && { place, link: `Open ${place.product}` }) })
    }
  }
  return [...bySystem.values()]
}

// the log lines of the Sandbox apps about this order: the correlation IDs of its calls, or the order number itself
function logLines(state, orderId, cids) {
  const lines = []
  for (const app of state.apps ?? []) {
    if (app.env !== ENV) continue
    for (const l of app.logs ?? []) {
      const text = String(l.text ?? '')
      const cid = /^event:(\S+) /.exec(text)?.[1]
      if ((cid && cids.has(cid)) || text.includes(orderId)) lines.push({ t: l.t, app: app.name, level: l.level, text: text.replace(/^event:\S+ /, ''), place: logsOf(app.name) })
    }
  }
  return lines.sort((a, b) => a.t - b.t).slice(-60)
}

function kafkaRow(state, orderId) {
  const c = state.kafka?.clusters?.[KAFKA]
  const t = c?.topics?.['orders.v1']
  const hit = t?.partitions.flatMap((p) => p.messages.filter((m) => m.key === orderId).map((m) => ({ partition: p.id, offset: m.offset, p })))[0]
  const place = { product: 'Kafka' }
  // orders.v1 is the topic of the Snowflake sink; the business events have their own topic (see the events below)
  if (!hit) return null
  const g = c.groups?.[SINK]
  const at = `partition ${hit.partition}, offset ${hit.offset}`
  if (!g) return { id: 'kafka', system: 'Kafka orders.v1', what: `Order event at ${at}`, status: 'ok', place, link: 'Open Kafka' }
  const committed = g.offsets?.['orders.v1']?.[hit.partition] ?? endOf(hit.p)
  return committed > hit.offset
    ? { id: 'kafka', system: 'Kafka orders.v1', what: `Order event at ${at}, read by ${SINK}`, status: 'ok', place, link: 'Open Kafka' }
    : { id: 'kafka', system: 'Kafka orders.v1', what: `Order event at ${at}, not yet read by ${SINK} (it is at offset ${committed})`, status: 'wait', place, link: 'Open Kafka' }
}

function snowflakeRow(state, orderId) {
  const place = { product: 'Snowflake' }
  let rows = []
  try {
    rows = state.snowflake?.account ? rowsOf(state.snowflake, 'BRIGHTMART_DW.RAW.ORDER_EVENTS') ?? [] : []
  } catch {
    rows = []
  }
  if (!rows.length) return null
  const found = rows.some((r) => Object.values(r).includes(orderId))
  return { id: 'snowflake', system: 'Snowflake', what: found ? 'Row in BRIGHTMART_DW.RAW.ORDER_EVENTS' : 'Not in BRIGHTMART_DW.RAW.ORDER_EVENTS', status: found ? 'ok' : 'wait', place, link: 'Open Snowflake' }
}

// One row for each system of the estate, with what it knows of the order now
function systemRows(state, order, steps) {
  const id = order.orderId
  const atStore = order.fulfilment === 'pickup' || order.fulfilment === 'curbside'
  const checkout = steps.find((st) => st.req?.m === 'POST' && st.req?.p === '/checkout')
  const rows = []
  rows.push({ id: 'channel', system: order.channel === 'mobile' ? 'Mobile app' : 'Web shop', what: `Placed ${when(order.placedAt)}${checkout?.cid ? `, correlation ID ${checkout.cid}` : ''}`, status: 'ok', place: logsOf(order.channel === 'mobile' ? 'mobile-app-exp-api' : 'web-shop-exp-api'), link: 'Logs of the Experience API' })
  rows.push({ id: 'oms', system: 'Order management', what: `${statusLabel(order)}${order.hold ? `, on hold: ${order.hold.reason}` : ''}`, status: order.hold ? 'bad' : order.status === 'CANCELLED' ? 'none' : 'ok', href: OPS(`orders/${id}`), link: 'Operations, Orders' })
  const pay = payments(state).find((p) => p.orderId === id)
  if (pay) rows.push({ id: 'psp', system: 'Payments (Tidewater Pay)', what: `${pay.paymentId}: ${pay.status.toLowerCase()}`, status: 'ok', href: OPS('payments'), link: 'Operations, Payments' })
  const sales = order.salesOrder && state.sap?.orders?.[order.salesOrder]
  rows.push({ id: 'sap', system: 'SAP S/4HANA', what: sales ? `Sales order ${order.salesOrder}${sales.goodsIssued ? ', goods issued' : ', open'}` : 'No sales order', status: sales ? 'ok' : 'none', place: { product: 'SAP' }, link: 'Open SAP' })
  const q = state.queues?.find((x) => x.name === QUEUE)
  const dlq = state.queues?.find((x) => x.name === q?.dlq)
  const msg = `m-shop-${id}`
  const mq = dlq?.messages.some((m) => m.id === msg) ? ['Event on the dead letter queue', 'bad'] : q?.messages.some((m) => m.id === msg) ? [`Event waiting on ${QUEUE} (${q.messages.length} in the queue)`, 'wait'] : order.journey?.pick ? ['Event taken by warehouse-consumer', 'ok'] : order.journey?.event ? ['Event published', 'ok'] : ['No event yet', 'none']
  rows.push({ id: 'mq', system: `Anypoint MQ ${QUEUE}`, what: mq[0], status: mq[1], place: { product: 'MQ' }, link: 'Open MQ' })
  const job = wmsOrders(state).find((o) => o.orderId === id)
  if (job) rows.push({ id: 'wms', system: 'Warehouse', what: `${job.stage}${job.wave ? `, wave ${job.wave}` : ''}, bins ${job.lines.map((l) => binOf(l.sku)).join(' ')}`, status: job.stage === 'to do' && order.status === 'CONFIRMED' ? 'wait' : 'ok', href: OPS('warehouse'), link: 'Operations, Warehouse' })
  if (!atStore) {
    const parcel = parcels(state).find((p) => p.orderId === id)
    if (parcel) rows.push({ id: 'carriers', system: parcel.carrier, what: `${parcel.trackingId}: ${parcel.status}${parcel.scans.length ? `, last scan ${parcel.scans.at(-1).name}` : ''}`, status: parcel.status === 'Label created' ? 'wait' : 'ok', href: OPS('shipments'), link: 'Operations, Shipments' })
  } else rows.push({ id: 'store', system: 'Store Quay Street', what: order.status === 'READY' ? 'Waiting at the store' : order.status === 'DELIVERED' ? 'Collected' : 'Not at the store yet', status: order.status === 'READY' || order.status === 'DELIVERED' ? 'ok' : 'wait', href: OPS('store'), link: 'Operations, Store' })
  const mails = steps.flatMap((st) => st.landed ?? []).filter((r) => r.system === 'mail' && r.by).length + Object.values(order.journey ?? {}).filter((e) => e.system === 'Mail server' && !e.blocked).length
  rows.push({ id: 'mail', system: 'Mail server', what: mails ? `${mails} mail(s) to the customer` : 'No mail seen', status: mails ? 'ok' : 'none', place: { product: 'Mail server' }, link: 'Open Mail server' })
  rows.push(...[kafkaRow(state, id), snowflakeRow(state, id)].filter(Boolean))
  const copies = order.journey?.copies
  rows.push({ id: 'sql', system: 'SQL Server (history and ledger)', what: copies ? (copies.blocked ? 'The copy failed' : 'Copied') : 'Copied once the order is delivered', status: copies ? (copies.blocked ? 'bad' : 'ok') : 'none', place: { product: 'Databases' }, link: 'Open Databases' })
  return rows
}

// ---------- wholesale orders (the partner portal, state.wholesale.orders, WO-5001 and up) ----------

const TRADE_WORDS = (s) => String(s ?? '').charAt(0) + String(s ?? '').slice(1).toLowerCase()

// the trade orders of the partner portal, newest first, in the shape the tracer shows an order
export function tradeOrders(state) {
  return (state.wholesale?.orders ?? [])
    .filter((r) => r.orderId)
    .map((r) => ({
      ...r,
      wholesale: true,
      channel: 'partner',
      fulfilment: 'trade delivery',
      placedAt: r.t,
      statusText: TRADE_WORDS(r.status),
      total: Number(r.total) || 0,
      items: [{ sku: r.sku, name: r.name ?? r.sku, qty: Number(r.qty) || 0, price: r.unitPrice ?? null }],
    }))
    .reverse()
}
export const tradeOrderOf = (state, orderId) => tradeOrders(state).find((o) => o.orderId === orderId) ?? null

// the line of the order in dbo.orders of brightmart-sql, or null
function dbOrderRow(state, orderId) {
  try {
    const s = upgradeDatabases(structuredClone({ databases: state.databases }))
    return tablesOf(serverOf(s, 'brightmart-sql'))?.['dbo.orders']?.rows?.find((r) => r.order_id === orderId) ?? null
  } catch {
    return null
  }
}

// what each system knows of a trade order: the portal, the partner API, SAP, the order database, Kafka, SQS, Snowflake
function tradeSystemRows(state, order) {
  const id = order.orderId
  const reached = (to) => (order.hops ?? []).find((h) => h.to === to) ?? null
  const hopRow = (rowId, system, to, done, place, link) => {
    const h = reached(to)
    return { id: rowId, system, what: h ? (h.ok ? done : `Failed: ${h.what}`) : 'Not reached', status: h ? (h.ok ? 'ok' : 'bad') : 'none', ...(place && { place, link }) }
  }
  const rows = []
  rows.push({ id: 'channel', system: 'Partner portal', what: `Placed ${when(order.placedAt)} by ${order.byName ?? order.partner} for ${order.partner} (${order.customerId})`, status: 'ok', href: `#/signin?next=/partners/wholesale/${encodeURIComponent(id)}`, link: 'Partner portal, Wholesale' })
  rows.push(hopRow('exp', 'partner-b2b-exp-api', 'partner-b2b-exp-api', 'POST /orders answered 201', logsOf('partner-b2b-exp-api'), 'Logs of partner-b2b-exp-api'))
  rows.push({ id: 'oms', system: 'Order management', what: `${order.statusText}, wholesale on invoice`, status: order.status === 'REJECTED' || order.status === 'NEEDS ATTENTION' ? 'bad' : order.status === 'CANCELLED' ? 'none' : 'ok', href: OPS(`orders/${id}`), link: 'Operations, Orders' })
  const sales = Object.values(state.sap?.orders ?? {}).find((o) => o.po === id)
  rows.push({ id: 'sap', system: 'SAP S/4HANA', what: sales ? `Sales order ${sales.vbeln} for sold-to ${sales.kunnr}, PO ${id}${sales.goodsIssued ? ', goods issued' : ', open'}` : 'No sales order', status: sales ? 'ok' : reached('SAP') ? 'bad' : 'none', place: { product: 'SAP' }, link: 'Open SAP' })
  const db = dbOrderRow(state, id)
  const dbHop = reached('SQL Server')
  rows.push({ id: 'sql', system: 'SQL Server dbo.orders', what: db ? `${db.status}, ${db.total}` : dbHop ? (dbHop.ok ? 'Stored' : `Failed: ${dbHop.what}`) : 'Not stored', status: db || dbHop?.ok ? 'ok' : dbHop ? 'bad' : 'none', place: { product: 'Databases' }, link: 'Open Databases' })
  rows.push(kafkaRow(state, id) ?? hopRow('kafka', 'Kafka orders.v1', 'Kafka', `Key ${id}`, { product: 'Kafka' }, 'Open Kafka'))
  rows.push(hopRow('sqs', 'AWS SQS brightmart-orders', 'AWS SQS', 'Queued for the pick planner', { product: 'AWS' }, 'Open AWS'))
  const mail = reached('Mail server')
  if (mail) rows.push({ id: 'mail', system: 'Mail server', what: mail.ok ? 'Confirmation mail to the buyer' : mail.what, status: mail.ok ? 'ok' : 'bad', place: { product: 'Mail server' }, link: 'Open Mail server' })
  const sf = snowflakeRow(state, id)
  if (sf) rows.push(sf)
  return rows
}

function traceTrade(state, order) {
  const timeline = []
  const events = eventsFor(state, { orderId: order.orderId })
  if (events) timeline.push(...events.flatMap(eventRows))
  timeline.push({ t: order.placedAt, depth: 0, who: 'Partner portal', what: `${order.byName ?? order.partner} placed ${order.orderId}: ${order.qty} x ${order.sku} at ${Number.isFinite(order.unitPrice) ? order.unitPrice.toFixed(2) : '?'} (${order.cases ?? '?'} x case of ${order.caseQty ?? '?'})`, status: 'ok', head: true, href: OPS(`orders/${order.orderId}`), link: 'Operations, Orders' })
  for (const h of order.hops ?? []) {
    const app = /-api$/.test(h.from ?? '') ? h.from : /-api$/.test(h.to ?? '') ? h.to : null
    timeline.push({ t: Number.isFinite(h.t) ? h.t : order.placedAt, depth: 1, who: `${h.from} to ${h.to}`, what: h.what, status: h.ok ? 'ok' : 'bad', ...(app && { place: logsOf(app), link: `Logs of ${app}` }) })
  }
  for (const n of order.notes ?? []) timeline.push({ t: n.t ?? null, depth: 0, who: n.by ?? 'Note', what: n.text, status: /^Cancellation requested/.test(n.text ?? '') ? 'wait' : 'ok' })
  timeline.sort((a, b) => (a.t ?? 0) - (b.t ?? 0))
  const cids = new Set((events ?? []).map((e) => e.cid).filter(Boolean))
  return { order, systems: tradeSystemRows(state, order), subscribers: events ? subscriberRows(events) : [], timeline, logs: logLines(state, order.orderId, cids), source: events ? 'events' : 'trace' }
}

export function traceOrder(state, orderId) {
  const trade = orderOf(state, orderId) ? null : tradeOrderOf(state, orderId)
  if (trade) return traceTrade(state, trade)
  const order = orderOf(state, orderId)
  if (!order) return null
  const steps = stepsOf(state, orderId)
  const timeline = []
  const events = eventsFor(state, { orderId })
  if (events) timeline.push(...events.flatMap(eventRows))
  for (const st of steps) {
    const code = st.res?.status ?? 0
    timeline.push({ t: st.t, depth: 0, who: st.title, what: `${st.req?.m ?? ''} ${st.req?.p ?? ''}${st.cid ? `, correlation ID ${st.cid}` : ''}`, status: okStatus(code) ? 'ok' : 'bad', code: code || null, head: true })
    hopRows(st.root, st.t, 1, timeline)
    for (const r of st.landed ?? []) timeline.push({ t: st.t, depth: 1, who: LANDSCAPE[r.system]?.name ?? r.system, what: r.text, status: 'ok', ...(LANDSCAPE[r.system] && { place: { product: LANDSCAPE[r.system].product }, link: `Open ${LANDSCAPE[r.system].product}` }) })
  }
  for (const e of Object.values(order.journey ?? {})) {
    const link = e.links?.[0]
    timeline.push({ t: e.t, depth: 0, who: `${e.from ?? ''} to ${e.to ?? ''}`.trim(), what: `${e.title}${e.what ? `: ${e.what}` : ''}`, status: e.blocked ? 'bad' : 'ok', ...(link ? { place: link.place, link: link.label } : e.product ? { place: { product: e.product }, link: `Open ${e.product}` } : {}) })
  }
  for (const x of order.substitutionLog ?? []) timeline.push({ t: x.t, depth: 0, who: 'Pickers', what: `${x.name}: ${x.outcome}${x.refund ? `, refund ${x.refund.toFixed(2)}` : ''}`, status: 'ok' })
  if (order.hold) timeline.push({ t: order.hold.t, depth: 0, who: 'Order management', what: `Put on hold: ${order.hold.reason}`, status: 'bad', href: OPS(`orders/${orderId}`), link: 'Operations, Orders' })
  // a stable sort keeps the calls of one step in their order
  timeline.sort((a, b) => (a.t ?? 0) - (b.t ?? 0))
  const cids = new Set([...steps.map((st) => st.cid), ...(events ?? []).map((e) => e.cid)].filter(Boolean))
  return { order, systems: systemRows(state, order, steps), subscribers: events ? subscriberRows(events) : [], timeline, logs: logLines(state, orderId, cids), source: events ? 'events' : 'trace' }
}
