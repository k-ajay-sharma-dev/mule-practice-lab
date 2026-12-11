// The staff control screens of Brightmart: inventory, shipments and the health of the integrations. Pure: every action
// takes the state of the practice environment and returns { state, ok, message, apps }.
//
// Stock is read from SAP: `unrestricted` is on hand, the open (not rejected) quantity of the sales orders is reserved, and
// the difference is what can still be sold. Every path on which an order leaves the warehouse posts the goods issue in
// SAP (issueGoods of brightmart-sor.js), and short picks and substitutions change the sales order (brightmart-after.js).
import { setBackend } from './platform.js'
import { deepClone } from './clone.js'
import * as after from './brightmart-after.js'
import * as ops from './brightmart-ops.js'
import * as shop from './brightmart-shop.js'
import { advance, appNamed, MINUTE, replicaName } from './platform.js'
import { fillSap, orderedOf } from './platform-sap.js'
import { defaultObservability, fill as fillObservability, loggingOf } from './platform-observability.js'
import { EVENTS, publishAll } from './brightmart-events.js'
import { parseX12 } from './platform-b2b.js'
import { productIn } from './platform-shop.js'

const ENV = 'Sandbox'
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
const SAP_DOOR = 'inventory-sys-api' // the System API in front of SAP S/4HANA

const products = () => shop.PRODUCTS ?? []
const productOf = (sku) => products().find((p) => p.sku === sku)
// the article as the PIM published it: Inventory and the purchase orders show the name and pack size the shop shows
const publishedOf = (state, sku) => productIn(state?.systemsOfRecord, sku) ?? productOf(sku)
const ordersOf = (state) => state?.shop?.orders ?? []
const itemsOf = (order) => (Array.isArray(order?.items) ? order.items : [])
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

// ---------- purchase orders ----------
//
// A purchase order of SAP (state.sap.pos[ebeln]) has items { item, matnr, qty } and, as the supply chain works on it:
//   confirmation { status 'AC'|'AE'|'RJ', lines: [{ item, sku, qty }], t, by, edi } the supplier's order confirmation
//   asns [{ id, lines: [{ sku, qty }], eta, cartons, t, edi }] the shipping notices (inbound deliveries)
//   items[].received, receivedQty, receipts [{ doc, t, sku, qty }] the goods receipts (movement type 101)
//   items[].invoiced the quantity of the supplier invoices posted against it
//   received: true once every line is received in full (the purchase order is closed)

// The net purchase price of an article: what Brightmart pays Northwind for one unit (the 850 says 0.92 for H-100)
export const netPriceOf = (sku) => Math.round((Number(productOf(sku)?.price) || 0) * 46) / 100

// The order confirmation of a purchase order: the one the supplier sent (portal or EDI), else the 855 that Partner
// Manager received for it (Northwind answers every 850 with one by itself). null when the supplier has not answered.
export function confirmationOf(state, po) {
  if (!po) return null
  if (po.confirmation) return po.confirmation
  const tx = [...(state?.b2b?.tx ?? [])].reverse().find((t) => t.dir === 'in' && t.type === '855' && t.ref === po.ebeln && t.status !== 'Failed')
  if (!tx) return null
  let set = []
  try {
    set = parseX12(tx.raw).groups[0]?.sets[0] ?? []
  } catch {
    set = []
  }
  const status = set.find((x) => x[0] === 'BAK')?.[2] || 'AC'
  const acks = []
  set.forEach((seg, i) => {
    if (seg[0] !== 'PO1') return
    const ack = set[i + 1]?.[0] === 'ACK' ? set[i + 1] : null
    acks.push({ sku: seg[9] || null, qty: Number(ack?.[2] ?? seg[2]) })
  })
  const lines = (po.items ?? []).map((it, i) => {
    const a = acks.find((x) => x.sku === it.matnr) ?? acks[i]
    return { item: it.item, sku: it.matnr, qty: status === 'RJ' ? 0 : Number.isFinite(a?.qty) ? a.qty : Number(it.qty) || 0 }
  })
  return { status, lines, t: tx.t, by: 'EDI 855', edi: tx.id }
}

// The lines of a purchase order with what is confirmed, notified, received and invoiced. due: what the warehouse is to
// receive (the confirmed quantity once the supplier confirmed, else the ordered one); open: what is still to come.
export function poLines(state, po) {
  const conf = confirmationOf(state, po)
  const items = po?.items ?? []
  // a purchase order of an older save was closed with one receipt and no figures per line
  const legacy = Boolean(po?.received) && !items.some((i) => 'received' in i)
  return items.map((i) => {
    const ordered = Number(i.qty) || 0
    const c = conf?.lines?.find((l) => l.item === i.item) ?? conf?.lines?.find((l) => l.sku === i.matnr)
    const confirmed = conf?.status === 'RJ' ? 0 : c ? Number(c.qty) || 0 : conf ? ordered : null
    const due = confirmed ?? ordered
    const received = legacy ? due : Number(i.received) || 0
    const shipped = (po.asns ?? []).reduce((n, a) => n + (a.lines ?? []).filter((l) => l.sku === i.matnr).reduce((k, l) => k + (Number(l.qty) || 0), 0), 0)
    return { item: i.item, sku: i.matnr, name: String(publishedOf(state, i.matnr)?.name ?? i.matnr).replace(/^Brightmart /, ''), ordered, confirmed, due, received, open: Math.max(0, due - received), shipped, price: Number(i.price ?? netPriceOf(i.matnr)), invoiced: Number(i.invoiced) || 0 }
  })
}

// OPEN, CONFIRMED (the supplier confirmed), SHIPPED (a shipping notice came), PARTIAL (some received), RECEIVED (every
// line in full, the purchase order is closed) or REJECTED (the supplier will not deliver)
export function poStatus(state, po) {
  const conf = confirmationOf(state, po)
  const lines = poLines(state, po)
  const received = lines.some((l) => l.received > 0)
  const nothingDue = lines.every((l) => l.open === 0)
  if (po?.received || (received && nothingDue)) return 'RECEIVED'
  // rejected, or confirmed with nothing to deliver
  if (!received && conf && nothingDue) return 'REJECTED'
  if (received) return 'PARTIAL'
  if ((po?.asns ?? []).length) return 'SHIPPED'
  if (conf) return 'CONFIRMED'
  return 'OPEN'
}
export const isPoClosed = (status) => status === 'RECEIVED' || status === 'REJECTED'

// The purchase orders the warehouse still receives against: each line with what is still open (qty) and, when a
// shipping notice came, how much of what it announced is not received yet (asnQty, null without a notice)
export const openPurchaseOrders = (state) =>
  Object.values(state?.sap?.pos ?? {})
    .map((po) => ({ po, status: poStatus(state, po) }))
    .filter((x) => !isPoClosed(x.status))
    .map(({ po, status }) => ({
      id: po.ebeln,
      status,
      items: poLines(state, po)
        .filter((l) => l.open > 0)
        .map((l) => ({ item: l.item, sku: l.sku, qty: l.open, ordered: l.ordered, due: l.due, received: l.received, asnQty: l.shipped ? Math.max(0, Math.min(l.open, l.shipped - l.received)) : null })),
    }))
    .filter((po) => po.items.length)

function stockRow(state, p) {
  const sap = state?.sap
  const material = sap?.materials?.[p.sku]
  let onHand
  let reserved = 0
  let available
  if (material) {
    onHand = material.unrestricted ?? 0
    reserved = sap.orders ? orderedOf(sap, p.sku) : 0
    available = Math.max(0, onHand - reserved)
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
    const shown = publishedOf(state, p.sku)
    const reorderPoint = reorderPointOf(p)
    const onOrder = open.reduce((n, po) => n + po.items.filter((i) => i.sku === p.sku).reduce((k, i) => k + i.qty, 0), 0)
    const status = row.available <= 0 ? 'out' : row.available <= reorderPoint ? 'low' : 'ok'
    return { sku: p.sku, name: String(shown.name ?? p.sku).replace(/^Brightmart /, ''), category: p.category ?? '', unit: shown.unit ?? '', ...row, reorderPoint, onOrder, status, suggested: Math.max(1, reorderPoint * 3 - row.available - onOrder) }
  })
}

const no = (state, message) => ({ state, ok: false, message, apps: [] })

const wholeNumber = (v, min, max) => {
  const n = Number(v)
  return String(v ?? '').trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? n : null
}

// A copy of the state in which SAP knows the article and the shop has its stock figures, so both stay in step
function prepared(state, sku) {
  const s = deepClone(state)
  s.sap = fillSap(s.sap)
  s.shop = { orders: [], seq: 0, ...s.shop }
  s.shop.stock = { ...Object.fromEntries(products().map((p) => [p.sku, stockRow(state, p).available])), ...s.shop.stock }
  const p = productOf(sku)
  s.sap.materials[sku] ??= { text: String(publishedOf(state, sku)?.name ?? p.name).slice(0, 40), plant: '1000', sloc: '0001', unrestricted: orderedOf(s.sap, sku) + s.shop.stock[sku], lockedBy: null }
  return s
}

function writeLogs(s, lines, cid, level = 'INFO') {
  s.observability ??= defaultObservability(s.clock)
  const splunk = fillObservability(s.observability).splunk
  for (const [name, text] of lines) {
    const app = appNamed(s, name, ENV)
    if (!app) continue
    app.logs.push({ t: s.clock, level, text: `event:${cid} ${text}`, logger: LOGGER, config: app.config, pod: replicaName(app) })
    if (app.logs.length > 120) app.logs = app.logs.slice(-120)
    // an app with its own log4j2.xml forwards by itself
    if (!loggingOf(app).custom) splunk.events.push({ _time: s.clock, index: 'mule', sourcetype: 'mule:app', source: 'http:mule-apps', host: name, app: name, env: ENV, level, loggerName: LOGGER, message: text.slice(0, 300), correlationId: cid })
  }
  if (splunk.events.length > 250) splunk.events = splunk.events.slice(-250)
}

// A change of SAP stock, posted by the application `owner`, which has to be running
function post(state, { sku, delta, owner, text, kind, after: then, event, more }) {
  const p = productOf(sku)
  if (!p) return no(state, 'Choose a product.')
  const app = appNamed(state, owner, ENV)
  if (app?.status !== 'Running') return no(state, `Not posted: ${owner} is ${(app?.status ?? 'not deployed').toLowerCase()} in ${ENV}.`)
  // the posting is a synchronous BAPI call through inventory-sys-api: with SAP out of reach nothing is booked, the
  // owner logs the error with its correlation id and the user is told to post again
  const door = appNamed(state, SAP_DOOR, ENV)
  const sapDown = state.backends?.erp?.up === false ? 'SAP S/4HANA (HRP) does not answer: RFC_COMMUNICATION_FAILURE' : door && door.status !== 'Running' ? `${SAP_DOOR} is ${door.status.toLowerCase()}` : null
  if (sapDown) {
    const s = deepClone(state)
    writeLogs(s, [[owner, `BAPI_GOODSMVT_CREATE for ${delta > 0 ? '+' : ''}${delta} x ${sku} failed: ${sapDown}. Nothing was posted.`]], `${kind}-${Math.floor(s.clock / 1000).toString(16)}`, 'ERROR')
    return no(s, `Not posted: ${sapDown}. Nothing was booked in SAP; post it again when SAP answers.`)
  }
  const s = prepared(state, sku)
  const material = s.sap.materials[sku]
  if (material.lockedBy) return no(state, `Not posted: ${material.lockedBy} is changing material ${sku} in SAP.`)
  const free = material.unrestricted - orderedOf(s.sap, sku)
  if (free + delta < 0) return no(state, `Not posted: only ${Math.max(0, free)} can be taken off, the rest is reserved for orders.`)
  material.unrestricted += delta
  s.shop.stock[sku] = Math.max(0, s.shop.stock[sku] + delta)
  const doc = `MD-${5000 + (s.shop.movementSeq = (s.shop.movementSeq ?? 0) + 1)}`
  then?.(s, doc)
  s.shop.movements = [{ doc, t: s.clock, sku, delta, kind, text }, ...(s.shop.movements ?? [])].slice(0, 30)
  const line = `${doc}: ${text} Material ${sku}, plant 1000, unrestricted stock now ${material.unrestricted}.`
  const apps = [...new Set([owner, 'inventory-sys-api'])].filter((name) => appNamed(s, name, ENV))
  const cid = `${doc.toLowerCase()}-${Math.floor(s.clock / 1000).toString(16)}`
  writeLogs(s, apps.map((name) => [name, line]), cid)
  // the movement is a business event for every subscribing system (brightmart-events.js); SAP writes its material document
  // more(s): the events that follow from the movement (a purchase order received in full); a type the event backbone
  // does not know yet is left out
  const list = [event && { ...event, cid, source: owner, payload: { ...event.payload, sku, delta, doc } }, ...(more?.(s) ?? []).map((x) => ({ cid, source: owner, ...x }))].filter((x) => x && EVENTS[x.type])
  const published = list.length ? publishAll(s, list) : s
  return { state: advance(published, MINUTE), ok: true, message: `${doc} posted. ${text}`, apps }
}

export function receiveGoods(state, { sku, qty, poId = '', note = '' }) {
  const n = wholeNumber(qty, 1, 100000)
  if (n === null) return no(state, 'Quantity is a whole number from 1 to 100000.')
  const po = poId ? openPurchaseOrders(state).find((x) => x.id === poId && x.items.some((i) => i.sku === sku)) : null
  if (poId && !po) return no(state, `Purchase order ${poId} is not open for ${sku}.`)
  const open = po ? po.items.filter((i) => i.sku === sku).reduce((k, i) => k + i.qty, 0) : 0
  // tolerance 0 for over-delivery (SAP: the over-delivery tolerance of the item is not set)
  if (po && n > open) return no(state, `Over-receipt: purchase order ${po.id} has ${open} of ${sku} still to receive. Refuse the extra ${n - open} or ask the buyer to change the order.`)
  const ref = [po && `purchase order ${po.id}`, String(note).trim().slice(0, 100)].filter(Boolean).join(', ')
  let closed = false
  return post(state, {
    sku,
    delta: n,
    owner: 'warehouse-sys-api',
    kind: 'receipt',
    text: `Goods receipt of ${n} x ${sku}${ref ? ` (${ref})` : ''}.`,
    after: po && ((s, doc) => void (closed = bookReceipt(s, po.id, sku, n, doc))),
    event: { type: 'stock.received', payload: { poId: po?.id ?? null, reason: String(note).trim().slice(0, 100) || null } },
    more: (s) => (closed ? [{ type: 'purchase-order.received', payload: { poId: po.id, sku, qty: s.sap.pos[po.id].receivedQty, lines: poLines(s, s.sap.pos[po.id]).map((l) => ({ sku: l.sku, ordered: l.ordered, received: l.received })) } }] : []),
  })
}

// Books a goods receipt on the lines of the purchase order (the oldest open line of the article first). Returns true
// when the purchase order is now received in full and closed.
function bookReceipt(s, poId, sku, n, doc) {
  const raw = s.sap.pos[poId]
  const lines = poLines(s, raw)
  let left = n
  raw.items = raw.items.map((it, i) => {
    const l = lines[i]
    if (it.matnr !== sku || !left || !l.open) return { ...it, received: l.received }
    const take = Math.min(left, l.open)
    left -= take
    return { ...it, received: l.received + take }
  })
  raw.receivedQty = raw.items.reduce((k, it) => k + (it.received || 0), 0)
  raw.receipts = [...(raw.receipts ?? []), { doc, t: s.clock, sku, qty: n }].slice(-20)
  raw.received = poLines(s, raw).every((l) => l.open === 0)
  return raw.received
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
  // a cancelled order was not captured unless someone captured it by hand: its authorisation is voided
  const refunded = order.refundId && after.capturedOf?.(state, order)
  if (order.status === 'CANCELLED') list.push({ id: 'cancelled', title: 'Order cancelled', done: true, what: refunded ? `Refund ${order.refundId}` : order.refundId ? 'Payment authorisation voided' : '' })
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

// Stop or Start of a backend in the lab's Backends tool. posdb is the SQL Server brightmart-sql itself, so the server
// goes down and comes back with it, and its infrastructure alert and incident follow (infraTick of brightmart-events.js).
export function switchBackend(state, id, up) {
  const next = setBackend(state, id, { up })
  if (id !== 'posdb' || !next.databases?.servers?.['brightmart-sql']) return next
  const s = deepClone(next)
  s.databases.servers['brightmart-sql'].up = up
  return s
}
