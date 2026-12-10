// The staff control screens of Brightmart: inventory, shipments and the health of the integrations. Pure: every action
// takes the state of the practice environment and returns { state, ok, message, apps }.
//
// Stock is read from SAP: `unrestricted` less the sales orders that are not rejected is what can still be sold. The lab
// posts no goods issue, so the quantity of a shipped order is taken off "on hand" and "reserved" here.
import * as after from './brightmart-after.js'
import * as ops from './brightmart-ops.js'
import * as shop from './brightmart-shop.js'
import { advance, appNamed, MINUTE, replicaName } from './platform.js'
import { fillSap, orderedOf } from './platform-sap.js'
import { defaultObservability, fill as fillObservability, loggingOf } from './platform-observability.js'
import { publish } from './brightmart-events.js'

const ENV = 'Sandbox'
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'

const products = () => shop.PRODUCTS ?? []
const productOf = (sku) => products().find((p) => p.sku === sku)
const ordersOf = (state) => state?.shop?.orders ?? []
const itemsOf = (order) => (Array.isArray(order?.items) ? order.items : [])
const SHIPPED = ['IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'COLLECTED', 'RETURNED']
const CLOSED = ['DELIVERED', 'COLLECTED', 'CANCELLED', 'RETURNED']

export const isClosed = (status) => CLOSED.includes(status)
// the words for a status; pickup orders have their own ("Collected")
export const words = (status, order) => {
  if (order && after.statusText) return after.statusText(order)
  const t = String(status ?? 'unknown').replace(/_/g, ' ').toLowerCase()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

// ---------- inventory ----------

export const reorderPointOf = (p) => p.reorderPoint ?? Math.max(5, Math.ceil((p.stock ?? 20) / 4))

const qtyOf = (lines, sku) => lines.filter((i) => i.sku === sku).reduce((n, i) => n + (Number(i.qty) || 0), 0)
const shippedOf = (state, sku) => qtyOf(ordersOf(state).filter((o) => SHIPPED.includes(o.status)).flatMap(itemsOf), sku)
// A line the pickers did not find stays on its SAP sales order, and a substitute is on none
const pickingOf = (state, sku) => {
  const log = ordersOf(state).flatMap((o) => o.substitutionLog ?? [])
  return { missing: qtyOf(log, sku), substitutes: qtyOf(log.filter((x) => x.substitute).map((x) => ({ sku: x.substitute.sku, qty: x.qty })), sku) }
}

export const openPurchaseOrders = (state) =>
  Object.values(state?.sap?.pos ?? {})
    .filter((po) => !po.received)
    .map((po) => ({ id: po.ebeln, items: (po.items ?? []).map((i) => ({ sku: i.matnr, qty: Number(i.qty) || 0 })) }))

function stockRow(state, p) {
  const sap = state?.sap
  const material = sap?.materials?.[p.sku]
  let onHand
  let reserved = 0
  let available
  if (material) {
    const { missing, substitutes } = pickingOf(state, p.sku)
    const ordered = (sap.orders ? orderedOf(sap, p.sku) : 0) + substitutes
    reserved = Math.max(0, ordered - missing - shippedOf(state, p.sku))
    available = Math.max(0, (material.unrestricted ?? 0) - ordered)
    onHand = available + reserved
  } else {
    // SAP does not know the article yet: the shop's own figure
    available = state?.shop?.stock?.[p.sku] ?? p.stock ?? 0
    onHand = available
  }
  return { available, reserved, onHand, inSap: Boolean(material), lockedBy: material?.lockedBy ?? null }
}

export function inventory(state) {
  const open = openPurchaseOrders(state)
  return products().map((p) => {
    const row = stockRow(state, p)
    const reorderPoint = reorderPointOf(p)
    const onOrder = open.reduce((n, po) => n + po.items.filter((i) => i.sku === p.sku).reduce((k, i) => k + i.qty, 0), 0)
    const status = row.available <= 0 ? 'out' : row.available <= reorderPoint ? 'low' : 'ok'
    return { sku: p.sku, name: String(p.name ?? p.sku).replace(/^Brightmart /, ''), category: p.category ?? '', unit: p.unit ?? '', ...row, reorderPoint, onOrder, status, suggested: Math.max(1, reorderPoint * 3 - row.available - onOrder) }
  })
}

const no = (state, message) => ({ state, ok: false, message, apps: [] })

const wholeNumber = (v, min, max) => {
  const n = Number(v)
  return String(v ?? '').trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? n : null
}

// A copy of the state in which SAP knows the article and the shop has its stock figures, so both stay in step
function prepared(state, sku) {
  const s = structuredClone(state)
  s.sap = fillSap(s.sap)
  s.shop = { orders: [], seq: 0, ...s.shop }
  s.shop.stock = { ...Object.fromEntries(products().map((p) => [p.sku, stockRow(state, p).available])), ...s.shop.stock }
  const p = productOf(sku)
  s.sap.materials[sku] ??= { text: p.name, plant: '1000', sloc: '0001', unrestricted: orderedOf(s.sap, sku) + s.shop.stock[sku], lockedBy: null }
  return s
}

function writeLogs(s, lines, cid) {
  s.observability ??= defaultObservability(s.clock)
  const splunk = fillObservability(s.observability).splunk
  for (const [name, text] of lines) {
    const app = appNamed(s, name, ENV)
    if (!app) continue
    app.logs.push({ t: s.clock, level: 'INFO', text: `event:${cid} ${text}`, logger: LOGGER, config: app.config, pod: replicaName(app) })
    if (app.logs.length > 120) app.logs = app.logs.slice(-120)
    // an app with its own log4j2.xml forwards by itself
    if (!loggingOf(app).custom) splunk.events.push({ _time: s.clock, index: 'mule', sourcetype: 'mule:app', source: 'http:mule-apps', host: name, app: name, env: ENV, level: 'INFO', loggerName: LOGGER, message: text.slice(0, 300), correlationId: cid })
  }
  if (splunk.events.length > 250) splunk.events = splunk.events.slice(-250)
}

// A change of SAP stock, posted by the application `owner`, which has to be running
function post(state, { sku, delta, owner, text, kind, after: then, event }) {
  const p = productOf(sku)
  if (!p) return no(state, 'Choose a product.')
  const app = appNamed(state, owner, ENV)
  if (app?.status !== 'Running') return no(state, `Not posted: ${owner} is ${(app?.status ?? 'not deployed').toLowerCase()} in ${ENV}.`)
  const s = prepared(state, sku)
  const material = s.sap.materials[sku]
  if (material.lockedBy) return no(state, `Not posted: ${material.lockedBy} is changing material ${sku} in SAP.`)
  const free = material.unrestricted - orderedOf(s.sap, sku) - pickingOf(s, sku).substitutes
  if (free + delta < 0) return no(state, `Not posted: only ${Math.max(0, free)} can be taken off, the rest is reserved for orders.`)
  material.unrestricted += delta
  s.shop.stock[sku] = Math.max(0, s.shop.stock[sku] + delta)
  then?.(s)
  const doc = `MD-${5000 + (s.shop.movementSeq = (s.shop.movementSeq ?? 0) + 1)}`
  s.shop.movements = [{ doc, t: s.clock, sku, delta, kind, text }, ...(s.shop.movements ?? [])].slice(0, 30)
  const line = `${doc}: ${text} Material ${sku}, plant 1000, unrestricted stock now ${material.unrestricted}.`
  const apps = [...new Set([owner, 'inventory-sys-api'])].filter((name) => appNamed(s, name, ENV))
  const cid = `${doc.toLowerCase()}-${Math.floor(s.clock / 1000).toString(16)}`
  writeLogs(s, apps.map((name) => [name, line]), cid)
  // the movement is a business event for every subscribing system (brightmart-events.js); SAP writes its material document
  const published = event ? publish(s, { ...event, cid, source: owner, payload: { ...event.payload, sku, delta, doc } }).state : s
  return { state: advance(published, MINUTE), ok: true, message: `${doc} posted. ${text}`, apps }
}

export function receiveGoods(state, { sku, qty, poId = '', note = '' }) {
  const n = wholeNumber(qty, 1, 100000)
  if (n === null) return no(state, 'Quantity is a whole number from 1 to 100000.')
  const po = poId ? openPurchaseOrders(state).find((x) => x.id === poId && x.items.some((i) => i.sku === sku)) : null
  if (poId && !po) return no(state, `Purchase order ${poId} is not open for ${sku}.`)
  const ref = [po && `purchase order ${po.id}`, String(note).trim().slice(0, 100)].filter(Boolean).join(', ')
  return post(state, {
    sku,
    delta: n,
    owner: 'warehouse-sys-api',
    kind: 'receipt',
    text: `Goods receipt of ${n} x ${sku}${ref ? ` (${ref})` : ''}.`,
    after: po && ((s) => void (s.sap.pos[po.id] = { ...s.sap.pos[po.id], received: true, receivedQty: n })),
    event: { type: 'stock.received', payload: { poId: po?.id ?? null, reason: String(note).trim().slice(0, 100) || null } },
  })
}

export function adjustStock(state, { sku, delta, reason = '' }) {
  const n = wholeNumber(delta, -100000, 100000)
  if (!n) return no(state, 'Enter the change as a whole number, for example -3 or 12.')
  const why = String(reason).trim().slice(0, 100)
  if (!why) return no(state, 'Give a reason for the adjustment.')
  return post(state, { sku, delta: n, owner: 'inventory-sys-api', kind: 'adjustment', text: `Stock adjustment of ${n > 0 ? '+' : ''}${n} x ${sku}: ${why}.`, event: { type: 'stock.adjusted', payload: { reason: why } } })
}

// The purchase order of the Back office: purchasing-prc-api creates it in SAP and sends it to the supplier
export function replenish(state, { sku, qty }) {
  if (!productOf(sku)) return no(state, 'Choose a product.')
  const op = ops.operationOf?.('purchase-order')
  if (!op) return no(state, 'The purchase order service is not available.')
  const result = op.run(prepared(state, sku), { sku, qty })
  const hops = result.hops ?? []
  // nothing reached an API: leave the environment as it was
  return { state: hops.length ? result.state : state, ok: result.ok, message: result.summary || hops.find((h) => !h.ok)?.what || 'The purchase order was not created.', apps: result.apps ?? [] }
}

// ---------- shipments ----------

export const carrierOf = (order) => {
  if (order.carrier) return order.carrier
  if (order.fulfilment === 'pickup' || order.fulfilment === 'curbside') return 'Store collection'
  if (order.status === 'CANCELLED') return '-'
  return 'Bayline Logistics'
}

const stagesFor = (state, order) => {
  try {
    return after.stagesOf?.(state, order) ?? []
  } catch {
    return []
  }
}

// The step an order can take next, or null. A cancelled order takes none.
export function nextStepOf(state, order) {
  if (!after.nextStage || order.status === 'CANCELLED' || order.status === 'RETURNED') return null
  return stagesFor(state, order).find((x) => x.next) ?? null
}

export function shipments(state) {
  return [...ordersOf(state)].reverse().map((o) => ({ ...o, status: o.status ?? 'CONFIRMED', carrier: carrierOf(o), next: nextStepOf(state, o), units: itemsOf(o).reduce((n, i) => n + (Number(i.qty) || 0), 0) }))
}

export function timeline(state, order) {
  const list = [{ id: 'placed', title: `Order placed${order.channel ? ` in the ${order.channel === 'mobile' ? 'mobile app' : 'web shop'}` : ''}`, t: order.placedAt, done: true, what: '' }]
  const stopped = order.status === 'CANCELLED' || order.status === 'RETURNED'
  for (const x of stagesFor(state, order)) {
    if (stopped && !x.done) continue
    list.push({ id: x.id, title: x.title, t: x.event?.t, done: x.done, next: !stopped && x.next, what: x.event?.what ?? '' })
  }
  if (order.status === 'CANCELLED') list.push({ id: 'cancelled', title: 'Order cancelled', done: true, what: order.refundId ? `Refund ${order.refundId}` : '' })
  if (order.status === 'RETURNED') list.push({ id: 'returned', title: 'Order returned', done: true, what: [order.returnId && `Return ${order.returnId}`, order.refundId && `refund ${order.refundId}`].filter(Boolean).join(', ') })
  for (const x of order.substitutionLog ?? []) list.push({ id: `stock-${x.sku}`, title: x.event?.title ?? `${x.name} out of stock`, t: x.t, done: true, what: x.event?.what ?? '' })
  return list
}

// the lines a picker can report as not on the shelf
export const missingLines = (order) => (after.outOfStock ? (after.missingChoices?.(order) ?? []) : [])

export function reportMissing(state, orderId, sku) {
  const result = after.outOfStock?.(state, orderId, sku)
  if (!result?.event) return no(state, 'This line cannot be reported now.')
  const { state: next, event } = result
  const apps = (event.links ?? []).map((l) => l.place?.app).filter(Boolean)
  return { state: next, ok: !event.blocked, message: `${event.title}. ${event.what ?? ''}`.trim(), apps }
}

export function advanceShipment(state, orderId) {
  const order = ordersOf(state).find((o) => o.orderId === orderId)
  if (!order || !nextStepOf(state, order)) return no(state, 'There is no further step for this order.')
  try {
    const { state: next, event } = after.nextStage(state, orderId)
    if (!event) return no(state, 'There is no further step for this order.')
    const apps = (event.links ?? []).map((l) => l.place).filter((p) => p?.app).map((p) => p.app)
    return { state: next, ok: !event.blocked, message: `${event.title}. ${event.what ?? ''}`.trim(), apps, event }
  } catch (e) {
    return no(state, `The step failed: ${e.message}`)
  }
}

// ---------- integrations ----------

const link = (source, api, system, product) => ({ source, api, system, product })
const INTEGRATIONS = [
  link('Brightmart Web Shop', 'web-shop-exp-api', 'Process APIs'),
  link('Brightmart Mobile App', 'mobile-app-exp-api', 'Process APIs'),
  link('web-shop-exp-api', 'orders-prc-api', 'Process APIs'),
  link('orders-prc-api', 'inventory-sys-api', 'SAP', 'SAP'),
  link('orders-prc-api', 'customers-sys-api', 'Salesforce', 'Salesforce'),
  link('orders-prc-api', 'payments-sys-api', 'Payment provider'),
  link('orders-prc-api', 'orders-sys-api', 'Order database', 'Databases'),
  link('orders-prc-api', 'warehouse-sys-api', 'Warehouse'),
  link('orders-prc-api', 'carriers-sys-api', 'Carrier'),
  link('orders-prc-api', 'notifications-sys-api', 'Mail server', 'Mail server'),
  link('order-events queue', 'warehouse-consumer', 'Anypoint MQ', 'MQ'),
  link('purchasing-prc-api', 'purchase-orders-sys-api', 'SAP', 'SAP'),
  link('purchasing-prc-api', 'edi-sys-api', 'Supplier (EDI)', 'Partner Manager'),
]

const isOk = (e) => (e.k === 'in' ? e.s > 0 && e.s < 400 : e.s === 'ok')

// One row for each connection, counted from the calls and messages of the environment that are still kept
export function integrations(state) {
  const rows = new Map(INTEGRATIONS.map((x) => [`${x.source}>${x.api}`, { ...x, ok: 0, failed: 0, last: null, lastOk: null }]))
  for (const e of state?.events ?? []) {
    if (e.env !== ENV || !e.app || (e.k !== 'in' && e.k !== 'msg')) continue
    const source = e.k === 'msg' ? 'order-events queue' : e.c || 'Unknown client'
    const key = `${source}>${e.app}`
    if (!rows.has(key)) rows.set(key, { ...link(source, e.app, INTEGRATIONS.find((x) => x.api === e.app)?.system ?? 'API', INTEGRATIONS.find((x) => x.api === e.app)?.product), ok: 0, failed: 0, last: null, lastOk: null })
    const row = rows.get(key)
    row[isOk(e) ? 'ok' : 'failed'] += 1
    if (row.last === null || e.t >= row.last) {
      row.last = e.t
      row.lastOk = isOk(e)
    }
  }
  return [...rows.values()].map((r) => ({ ...r, appStatus: appNamed(state, r.api, ENV)?.status ?? 'Not deployed' }))
}
