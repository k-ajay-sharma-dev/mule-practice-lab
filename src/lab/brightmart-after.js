// "After the order": what happens to a Brightmart order once the customer has paid, later and without anyone waiting.
// Each stage uses the practice console where it has the part (the order-events queue and its consumer, the warehouse,
// carriers, shipments and notifications APIs, the mail server and SQL Server). What the console does not have (the
// carrier's own side, the copy jobs) is done by the lab in their place, and the event says so.
//
// The path depends on order.fulfilment: 'delivery' (default) and 'ship' go by carrier; 'pickup' and 'curbside' are picked
// up at the store, with the status READY and then DELIVERED, and the finer label in order.fulfilmentStep. While an order is
// PICKING, outOfStock(state, orderId, sku) substitutes or refunds one line, recorded in order.substitutionLog.
//
// Pure: nextStage(state, orderId) -> { state, event }. The progress of an order is kept on the order itself (order.journey).
// event: { stage, title, from, to, what, system, product, records: [text], links: [{label, place}], note, blocked, t }
//   product: the console product to open; note: what the lab simulates; blocked: the step could not be done, status stays.
import { deepClone } from './clone.js'
import { advance, appNamed, callApi, MINUTE, registerDailyJob, replicaName, stamp } from './platform.js'
import { dbDraft, runSqlIn } from './platform-db.js'
import { BRIGHTMART_CUSTOMERS } from './platform-salesforce.js'
import { PRODUCTS, productOf } from './platform-shop.js'
import { orderPayload, publishAll, statusEvents } from './brightmart-events.js'
import { availableOf } from './platform-sap.js'
import { issueGoods } from './brightmart-sor.js'
import { queueRefund } from './brightmart-ops.js'

const ENV = 'Sandbox'
const QUEUE = 'order-events'
const CONSUMER = 'warehouse-consumer'
const DB = 'brightmart-sql'
const CUSTOMER = { id: 'C-7', name: 'Mara Quinn', email: 'mara.quinn@mail.example' }

const logsPlace = (app) => ({ product: 'Runtime Manager', app, tab: 'Logs' })
const logLink = (app) => ({ label: `Logs of ${app}`, place: logsPlace(app) })
const productLink = (product) => ({ label: `Open ${product}`, place: { product } })
const money = (n) => `EUR ${Number(n ?? 0).toFixed(2)}`
const cents = (n) => Math.round(n * 100) / 100
const atStore = (order) => order?.fulfilment === 'pickup' || order?.fulfilment === 'curbside'
// The customer of an order as customers-sys-api reads it from Salesforce (the Sandbox org): the Account with the
// Brightmart customer ID and the e-mail of its Contact. An order without a customer is the learner's (C-7).
export function customerOf(state, order) {
  const id = order?.customerId ?? CUSTOMER.id
  const org = state?.salesforce?.orgs?.[ENV]
  const acc = org?.records?.Account?.find((a) => a.Brightmart_Customer_Id__c === id)
  const email = acc ? org.records.Contact?.find((c) => c.AccountId === acc.Id)?.Email : null
  const seed = BRIGHTMART_CUSTOMERS.find((c) => c[1] === id)
  const known = seed ? { name: seed[0], email: seed[5] } : { name: id, email: null }
  return { id, name: acc?.Name || known.name, email: email || known.email }
}
const MAIL_TO = (c) => c.email ?? `customer ${c.id}`
const itemsText = (order) => (order.items ?? []).map((i) => `${i.qty} x ${i.name}`).join(', ') || 'no items listed'

// One real request from an app of the console to another one, inside the private space, with the caller's client
// credentials. The log lines it wrote in the target app are returned as records.
function request(state, app, method, path, as, body, withCid) {
  const client = state.clients.find((c) => c.name === as)
  const before = appNamed(state, app, ENV)?.logs.at(-1)
  const r = callApi(state, { env: ENV, app, method, path, body: body ? JSON.stringify(body) : '', client: client?.name, clientId: client?.clientId, clientSecret: client?.clientSecret, inside: true, ...(withCid && { cid: withCid }) })
  const { status, cid } = r.response
  const logs = appNamed(r.state, app, ENV)?.logs ?? []
  const fresh = logs.slice(logs.lastIndexOf(before) + 1).filter((l) => !cid || l.text.startsWith(`event:${cid} `))
  const records = [`${as} called ${method} ${path} on ${app}: ${status || 'no answer'}${cid ? `, correlation ID ${cid}` : ''}`, ...fresh.slice(0, 6).map((l) => `${app} log: ${l.text.replace(/^event:\S+ /, '').replace(/https:\/\/([a-z0-9-]+)-lab1a2\.\S*?\/api/, '$1 ').slice(0, 180)}`)]
  let data = null
  try {
    data = JSON.parse(r.response.body)
  } catch {
    // an answer that is not JSON has no data
  }
  return { state: r.state, ok: status >= 200 && status < 300, status, data, records }
}

const failedCall = (state, app, r) => ({
  state,
  blocked: true,
  what: `${app} answered ${r.status || 'nothing'}, so this step did not happen and the order keeps its status. Look at the app, put it right and try again.`,
  product: 'Runtime Manager',
  links: [logLink(app), productLink('API Manager')],
  records: r.records,
})

// ---------- the stages ----------

const messageOf = (order) => `m-shop-${order.orderId}`

function putEvent(state, order) {
  const s = deepClone(state)
  const q = s.queues.find((x) => x.name === QUEUE)
  if (!q) return null
  const body = JSON.stringify({ type: 'order.confirmed', orderId: order.orderId, customerId: order.customerId, total: order.total, items: (order.items ?? []).map((i) => ({ sku: i.sku, qty: i.qty })) })
  if (!q.messages.some((m) => m.id === messageOf(order))) q.messages.push({ id: messageOf(order), body, deliveries: 0, t: s.clock })
  return { state: s, body, waiting: q.messages.length }
}

function publish(state, order) {
  const put = putEvent(state, order)
  if (!put) return { state, blocked: true, what: `There is no queue ${QUEUE} in Anypoint MQ, so the order event has nowhere to go. Create the queue and try again.`, product: 'MQ', records: [] }
  return {
    state: put.state,
    what: `The order is confirmed and the customer has an answer. The rest happens without anyone waiting: an order event is now waiting on the queue ${QUEUE}.`,
    note: 'The checkout of this lab does not publish an event itself, so the lab puts the message on the queue in place of orders-prc-api. The queue and its message are real: open MQ and look.',
    product: 'MQ',
    links: [productLink('MQ')],
    records: [`Queue ${QUEUE}: message ${messageOf(order)}, ${put.waiting} waiting`, `Body: ${put.body}`],
  }
}

const queued = (s, name, id) => s.queues.find((x) => x.name === name)?.messages.some((m) => m.id === id)

function pick(state, order) {
  const id = messageOf(order)
  const dlq = state.queues.find((x) => x.name === QUEUE)?.dlq
  const consumed = (s) => s.events.some((e) => e.k === 'msg' && e.app === CONSUMER && e.s === 'ok' && e.t >= (order.journey?.event?.t ?? 0))
  let s = state
  // if the message is gone and the consumer never took one (the queue was purged), it is sent again
  if (!queued(s, QUEUE, id) && !queued(s, dlq, id) && !consumed(s)) s = putEvent(s, order)?.state ?? s
  if (queued(s, QUEUE, id)) s = advance(s, 2 * MINUTE)
  const links = [logLink(CONSUMER), productLink('MQ')]
  if (queued(s, dlq, id)) return { state: s, blocked: true, what: `${CONSUMER} could not process the message, and after its attempts the message moved to ${dlq}. Fix the cause, then move the message back to ${QUEUE}.`, product: 'MQ', links, records: [`Queue ${dlq} holds message ${id}`] }
  if (queued(s, QUEUE, id)) {
    const app = appNamed(s, CONSUMER, ENV)
    return { state: s, blocked: true, what: `The message is still waiting on ${QUEUE}: ${!app ? `${CONSUMER} is not deployed` : app.status !== 'Running' ? `${CONSUMER} is ${app.status.toLowerCase()}` : `${CONSUMER} has not managed to take it yet`}. Nothing is lost, the event waits until the warehouse side takes it.`, product: app ? 'Runtime Manager' : 'MQ', links, records: [`Queue ${QUEUE} holds message ${id}`] }
  }
  return {
    state: s,
    what: `${CONSUMER} took the order event off the queue and handed the order to the warehouse. The pickers collect ${itemsText(order)} and ${atStore(order) ? 'put the bags aside for the customer' : 'pack the parcel'}.`,
    note: 'The picking in the warehouse itself is simulated by the lab.',
    product: 'Runtime Manager',
    links,
    records: [`${CONSUMER} processed message ${id} from ${QUEUE}`, `Queue ${QUEUE}: ${s.queues.find((x) => x.name === QUEUE)?.messages.length ?? 0} waiting`],
  }
}

function ship(state, order) {
  const label = request(state, 'carriers-sys-api', 'GET', `/tracking/${order.trackingId}`, 'shipments-prc-api')
  if (!label.ok) return failedCall(label.state, 'carriers-sys-api', label)
  const told = request(label.state, 'shipments-prc-api', 'POST', '/shipment-events', 'web-shop-exp-api', { orderId: order.orderId, trackingId: order.trackingId, status: 'IN_TRANSIT' })
  if (!told.ok) return failedCall(told.state, 'shipments-prc-api', told)
  return {
    state: advance(told.state, MINUTE),
    what: `The carrier collected the parcel ${order.trackingId}. Shipments Process API reads the order and sends the customer a text message about it.`,
    note: 'The van, and the carrier telling Brightmart about the pickup, are simulated by the lab: the carrier API of this console (carrier-exp-api) is not deployed. The two calls below are real.',
    product: 'Runtime Manager',
    links: [logLink('shipments-prc-api'), logLink('carriers-sys-api')],
    records: [...label.records, ...told.records],
  }
}

function sendOnItsWay(state, order) {
  const who = customerOf(state, order)
  const r = request(state, 'notifications-sys-api', 'POST', '/emails', 'orders-prc-api', { email: who.email, name: who.name, orderId: order.orderId, trackingId: order.trackingId, subject: `Your Brightmart order ${order.orderId} is on its way` })
  if (!r.ok) return failedCall(r.state, 'notifications-sys-api', r)
  return {
    state: advance(r.state, MINUTE),
    what: `${who.name} gets an e-mail: the parcel is on its way, with the tracking number. The mail leaves through the Brightmart mail server.`,
    note: 'The mail has the carrier, the tracking number and the articles of the order.',
    product: 'Mail server',
    links: [productLink('Mail server'), logLink('notifications-sys-api')],
    records: [mailRecord(who, `Your Brightmart order ${order.orderId} is on its way`, r), ...r.records],
  }
}

function deliver(state, order) {
  const who = customerOf(state, order)
  const r = request(state, 'shipments-prc-api', 'POST', '/shipment-events', 'web-shop-exp-api', { orderId: order.orderId, trackingId: order.trackingId, status: 'DELIVERED', signedBy: who.name })
  if (!r.ok) return failedCall(r.state, 'shipments-prc-api', r)
  return {
    state: advance(r.state, MINUTE),
    what: `The driver hands over the parcel and ${who.name} signs. The proof of delivery comes back to Brightmart and the customer is told.`,
    note: 'The driver and the proof of delivery are simulated by the lab: this console has no app that stores the signature. The call to Shipments Process API is real.',
    product: 'Runtime Manager',
    links: [logLink('shipments-prc-api')],
    records: [`Proof of delivery for ${order.trackingId}, signed by ${who.name}`, ...r.records],
  }
}

// a mail through notifications-sys-api; it lists the articles and the total of the order as they are now
const mailCustomer = (state, order, subject, who = customerOf(state, order)) => request(state, 'notifications-sys-api', 'POST', '/emails', 'orders-prc-api', { email: who.email, name: who.name, orderId: order.orderId, subject, items: order.items, total: order.total })
const MAIL_NOTE = 'The mail says what happened and lists the order as it is now, with the promotion and the total.'
// a mail the mail server did not take is queued by notifications-sys-api and goes out from the bus once the server takes it
const mailRecord = (who, subject, r) => `Mail to ${MAIL_TO(who)}: "${subject}"${r.data?.messageId ? `, message ID ${r.data.messageId}` : r.data?.status === 'QUEUED' ? ', queued: the mail server did not take it, it goes out when it does' : ''}`

// ---------- pickup and curbside ----------

function readyForPickup(state, order) {
  const who = customerOf(state, order)
  const subject = `Your Brightmart order ${order.orderId} is ready for pickup`
  const r = mailCustomer(state, order, subject, who)
  if (!r.ok) return failedCall(r.state, 'notifications-sys-api', r)
  const curbside = order.fulfilment === 'curbside'
  return {
    state: advance(r.state, MINUTE),
    what: `The bags are waiting ${curbside ? 'for curbside pickup: the customer parks outside and a colleague brings them to the car' : 'at the pickup counter of the store'}. ${who.name} gets an e-mail that the order is ready.`,
    note: MAIL_NOTE,
    product: 'Mail server',
    links: [productLink('Mail server'), logLink('notifications-sys-api')],
    records: [mailRecord(who, subject, r), ...r.records],
  }
}

function arrived(state, order) {
  return {
    state: advance(state, MINUTE),
    what: `${customerOf(state, order).name} has parked outside and tapped "I'm here". A colleague is told to bring order ${order.orderId} to the car.`,
    note: 'The tap in the app and the message to the store are simulated by the lab.',
    records: [`Order ${order.orderId}: the customer is here`],
  }
}

function collect(state, order) {
  const who = customerOf(state, order)
  return {
    state: advance(state, MINUTE),
    what: order.fulfilment === 'curbside' ? `A colleague puts the bags in the car and ${who.name} drives off. The order is collected.` : `${who.name} shows the order number at the counter and takes the bags. The order is collected.`,
    note: 'The handover in the store is simulated by the lab.',
    records: [`Order ${order.orderId} collected by ${who.name}`],
  }
}

const quoted = (v) => `'${String(v ?? '').replace(/'/g, "''")}'`

function copies(state, order) {
  const id = String(order.orderId).slice(0, 12)
  const now = stamp(state.clock)
  // the statements change a draft of the databases (dbDraft), never the state of the caller
  const s = dbDraft(state)
  const records = []
  let error = null
  const sql = (text) => {
    const r = runSqlIn(s, DB, text)
    if (r.out.error) error ??= r.out.messages[0]
    return r.out.grids[0]?.rows ?? []
  }
  const has = (table, column, value) => sql(`SELECT * FROM ${table} WHERE ${column} = ${quoted(value)}`).length > 0
  const who = customerOf(state, order)
  const customer = who.id
  if (!has('dbo.customers', 'customer_id', customer)) sql(`INSERT INTO dbo.customers (customer_id, name, country, created_at) VALUES (${quoted(customer)}, ${quoted(who.name)}, 'IE', ${quoted(now)})`)
  if (!error && !has('dbo.orders', 'order_id', id)) {
    sql(`INSERT INTO dbo.orders (order_id, customer_id, status, total, created_at, shipped_at) VALUES (${quoted(id)}, ${quoted(customer)}, 'DELIVERED', ${Number(order.total) || 0}, ${quoted(now)}, ${atStore(order) ? 'NULL' : quoted(now)})`)
    if (!error) records.push(`SQL Server, dbo.orders: ${id}, ${customer}, DELIVERED, ${money(order.total)}`)
  } else if (!error) records.push(`SQL Server, dbo.orders: ${id} is already there`)
  const payment = `P-${id}`.slice(0, 12)
  if (!error && !has('dbo.payments', 'payment_id', payment)) {
    sql(`INSERT INTO dbo.payments (payment_id, order_id, amount, status) VALUES (${quoted(payment)}, ${quoted(id)}, ${Number(order.total) || 0}, 'CAPTURED')`)
    if (!error) records.push(`SQL Server, dbo.payments (ledger): ${payment}, ${money(order.total)}, CAPTURED`)
  }
  if (error) return { state, blocked: true, what: 'SQL Server did not take the copy, so reports and finance do not have this order yet. Look at the database and try again.', product: 'Databases', links: [productLink('Databases')], records: [error] }
  return {
    state: s,
    what: 'The finished order is copied to the places that use it later: the order history for reports and the ledger for finance. The shop does not read these copies, so a late copy never slows a customer down.',
    note: 'The lab writes the rows in place of the copy jobs, which this console does not run. The rows are real: query dbo.orders and dbo.payments of BrightmartOrders.',
    product: 'Databases',
    links: [productLink('Databases')],
    records,
  }
}

const EVENT = { id: 'event', status: 'CONFIRMED', title: 'Order event on the queue', from: 'orders-prc-api', to: `queue ${QUEUE}`, system: 'Anypoint MQ', run: publish }
const PICK = { id: 'pick', status: 'PICKING', title: 'The warehouse picks the order', from: `queue ${QUEUE}`, to: CONSUMER, system: 'Anypoint MQ and the warehouse', run: pick }
const COPIES = { id: 'copies', status: 'DELIVERED', title: 'Ledger and history copies', from: 'Copy jobs', to: 'SQL Server', system: 'SQL Server brightmart-sql', run: copies }
const BY_CARRIER = [
  EVENT,
  PICK,
  { id: 'ship', status: 'IN_TRANSIT', title: 'The carrier collects the parcel', from: 'Carrier', to: 'shipments-prc-api', system: 'Carrier APIs', run: ship },
  { id: 'mail', status: 'IN_TRANSIT', title: 'The customer gets a mail', from: 'notifications-sys-api', to: MAIL_TO, system: 'Mail server', run: sendOnItsWay },
  { id: 'pod', status: 'DELIVERED', title: 'Delivered, with proof of delivery', from: 'Carrier', to: 'shipments-prc-api', system: 'Carrier APIs', run: deliver },
  COPIES,
]
const READY = { id: 'ready', status: 'READY', step: 'READY_FOR_PICKUP', title: 'Ready for pickup, the customer gets a mail', from: 'notifications-sys-api', to: MAIL_TO, system: 'Mail server', run: readyForPickup }
const HERE = { id: 'here', status: 'READY', step: 'CUSTOMER_HERE', title: 'The customer says "I\'m here"', action: "Customer: I'm here", from: 'Customer', to: 'Store', system: 'Curbside pickup', run: arrived }
const COLLECT = { id: 'collect', status: 'DELIVERED', step: 'COLLECTED', title: 'The order is collected', from: 'Store', to: 'Customer', system: 'Store', run: collect }
const PATHS = {
  delivery: BY_CARRIER,
  ship: BY_CARRIER,
  pickup: [EVENT, PICK, READY, COLLECT, COPIES],
  curbside: [EVENT, PICK, READY, HERE, COLLECT, COPIES],
}
const pathOf = (order) => PATHS[order?.fulfilment] ?? BY_CARRIER

// The statuses an order of this kind goes through.
export const statusesOf = (order) => ['CONFIRMED', 'PICKING', atStore(order) ? 'READY' : 'IN_TRANSIT', 'DELIVERED']
// a cancelled or returned order goes no further
export const isClosed = (order) => order?.status === 'CANCELLED' || order?.status === 'RETURNED'

const LABELS = { CONFIRMED: 'Confirmed', PICKING: 'Picking', IN_TRANSIT: 'In transit', READY: 'Ready for pickup', DELIVERED: 'Delivered', CANCELLED: 'Cancelled', RETURNED: 'Returned' }
const labelOf = (order, status) => (status === 'DELIVERED' && atStore(order) ? 'Collected' : (LABELS[status] ?? status))
// The words for a status of this order; without a status, the words for where the order is now.
export function statusText(order, status) {
  if (status) return labelOf(order, status)
  if (order?.status === 'READY' && order.fulfilmentStep === 'CUSTOMER_HERE') return 'Customer is here'
  // a return whose refund waits for the payment provider (retryRefunds below)
  if (order?.refundPending) return `${labelOf(order, order.status)}, refund pending`
  return labelOf(order, order?.status ?? 'CONFIRMED')
}

export const orderOf = (state, orderId) => state.shop?.orders?.find((o) => o.orderId === orderId) ?? null
const withOrder = (state, orderId, patch) => ({ ...state, shop: { ...state.shop, orders: state.shop.orders.map((o) => (o.orderId === orderId ? { ...o, ...patch(o) } : o)) } })

// The stages of one order: { id, title, action?, from, to, system, status, done, next, event }. `status` is the status the
// order has once the stage is done; `event` is what happened, when the stage was done here.
export function stagesOf(state, order) {
  const journey = order?.journey ?? {}
  const rank = statusesOf(order)
  // an order whose status moved without a journey: the stages up to that status are over
  const moved = order?.journey ? -1 : rank.indexOf(order?.status ?? 'CONFIRMED')
  const list = pathOf(order).map(({ id, title, action, from, to, system, status }) => ({ id, title, action, from, to: toOf(state, order, to), system, status, event: journey[id] ?? null, done: Boolean(journey[id]) || (moved > 0 && rank.indexOf(status) <= moved), next: false }))
  const next = !isClosed(order) && list.find((x) => !x.done)
  if (next) next.next = true
  return list
}

// where a stage goes: a fixed place, or the customer of the order (the mail stages)
const toOf = (state, order, to) => (typeof to === 'function' ? to(customerOf(state, order)) : to)
const eventOf = (state, stage, result) => ({ stage: stage.id, title: stage.title, from: stage.from, to: stage.to, system: stage.system, note: null, blocked: false, links: [], t: state.clock, ...result })

// Does the next stage of an order. Returns { state, event }; event is null when there is no such order or nothing left.
export function nextStage(state, orderId) {
  const order = orderOf(state, orderId)
  const open = order && stagesOf(state, order).find((x) => x.next)
  if (!open) return { state, event: null }
  const stage = pathOf(order).find((x) => x.id === open.id)
  // an order held in order management (brightmart-sor.js) goes no further until it is released there
  if (order.hold) {
    const reason = order.hold.reason || 'no reason given'
    return { state, event: eventOf(state, stage, { blocked: true, what: `Order ${orderId} is on hold in order management (${reason}), so the next step (${stage.title}) cannot happen and the order keeps its status. Release the hold in the order management app and try again.`, records: [`Order management: order ${orderId} on hold, reason "${reason}"`] }) }
  }
  const { state: ran, ...result } = stage.run(state, order)
  const event = eventOf(ran, { ...stage, to: toOf(state, order, stage.to) }, result)
  if (event.blocked || !ran.shop) return { state: ran, event }
  // the goods leave Brightmart (to the carrier, or to the customer at the store): SAP gets the goods issue, as when the
  // warehouse ships; a pickup order waiting at the store is issued when collected (once: issueGoods)
  let after = ran
  if ((stage.status === 'IN_TRANSIT' || stage.status === 'DELIVERED') && order.status !== stage.status && ran.sap?.orders) {
    after = { ...ran, sap: structuredClone(ran.sap) }
    const sales = issueGoods(after, orderId)
    if (sales) event.records = [...(event.records ?? []), `SAP: goods issue posted for sales order ${sales}`]
    else after = ran
  }
  const moved = withOrder(after, orderId, (o) => ({ status: stage.status, ...(stage.step && { fulfilmentStep: stage.step }), journey: { ...o.journey, [stage.id]: event } }))
  // a new status is a business event for every system that subscribes to it (brightmart-events.js)
  const extra = stage.id === 'pod' ? { signedBy: customerOf(state, order).name } : {}
  return { state: order.status === stage.status ? moved : publishAll(moved, statusEvents(orderOf(moved, orderId), stage.status, extra, moved)), event }
}

// ---------- out of stock ----------

// The lines the pickers can still report as missing: while the order is being picked, and not a substitute itself.
export const missingChoices = (order) => (order?.status === 'PICKING' ? (order.items ?? []).filter((i) => !i.substitutedFor) : [])

// what SAP has available (state.shop.stock is only its mirror)
const stockLeft = (state, p) => (state.sap?.materials?.[p.sku] ? availableOf(state.sap, p.sku) : (state.shop.stock?.[p.sku] ?? p.stock))
// The payment of an order at the payment provider (brightmart-sor.js), and what of it is captured
export const paymentIdOf = (order) => `PAY-${9002 + Number(String(order.orderId).slice(2)) - 3001}`
export const capturedOf = (state, order) => state.systemsOfRecord?.psp?.ops?.[paymentIdOf(order)]?.captured ?? 0
// Changes the open item of the order's SAP sales order for `sku` (the reservation of the line): fn(item, salesOrder).
function changeSalesLine(state, order, sku, fn) {
  const vbeln = order.salesOrder ?? state.shop?.sales?.[order.orderId]
  if (!state.sap?.orders?.[vbeln]) return state
  const sap = deepClone(state.sap)
  const sales = sap.orders[vbeln]
  const item = sales.items.find((i) => i.matnr === sku && !i.rejected && i.qty > 0)
  if (item) fn(item, sales)
  const mirror = Object.fromEntries([...new Set([sku, item?.matnr])].filter((x) => sap.materials[x]).map((x) => [x, availableOf(sap, x)]))
  return { ...state, sap, shop: { ...state.shop, stock: { ...state.shop.stock, ...mirror } } }
}
// an article of the same department, in stock and not already in the order (vegan stays vegan): first the same kind of
// pack, then the closest price
function substituteFor(state, order, line) {
  const wanted = productOf(line.sku)
  if (!wanted) return null
  const fits = (p) => p.department === wanted.department && p.sku !== line.sku && !order.items.some((i) => i.sku === p.sku) && !order.substitutionLog?.some((x) => x.sku === p.sku) && !(order.fulfilment === 'ship' && p.chilled) && !(wanted.tags.includes('Vegan') && !p.tags.includes('Vegan')) && stockLeft(state, p) >= line.qty
  return PRODUCTS.filter(fits).sort((a, b) => (b.art.kind === wanted.art.kind) - (a.art.kind === wanted.art.kind) || Math.abs(a.price - line.price) - Math.abs(b.price - line.price))[0] ?? null
}

// An article of an order is out of stock. With order.substitutions the pickers take another one (never at a higher price),
// otherwise, or when there is nothing suitable, the line is refunded. Refunding the only line cancels the order.
// Returns { state, event }; event is null when this line cannot be reported.
export function outOfStock(state, orderId, sku) {
  const order = orderOf(state, orderId)
  const line = missingChoices(order).find((i) => i.sku === sku)
  if (!line) return { state, event: null }
  const sub = order.substitutions === true ? substituteFor(state, order, line) : null
  const price = sub && Math.min(sub.price, line.price)
  const only = !sub && order.items.length === 1
  const total = Number(order.total) || 0
  // money is taken when the goods leave: a cancelled order that was not captured yet has its authorisation voided, and
  // nothing is refunded; one that was captured gets back what was captured
  const captured = capturedOf(state, order)
  const voids = only && !captured
  const refund = sub ? cents((line.price - price) * line.qty) : only ? cents(Math.min(total, captured)) : Math.min(cents(line.price * line.qty), total)
  const items = sub ? order.items.map((i) => (i === line ? { sku: sub.sku, name: sub.name, qty: line.qty, price, substitutedFor: line.sku } : i)) : order.items.filter((i) => i !== line)
  const changed = { ...order, items, total: only ? 0 : cents(total - refund) }
  const who = customerOf(state, order)
  const stage = { id: 'stock', title: `${line.name} is out of stock`, from: 'Pickers', to: MAIL_TO(who), system: refund || voids ? 'Payments and mail' : 'Mail server' }

  let s = state
  const records = []
  const links = []
  const notes = []
  let refundId = null
  // before the capture a missing line takes no money back: nothing was taken. The authorisation is reduced (a part void)
  // and the capture at the goods issue takes only what was picked; after the capture it is a refund
  const reduces = refund > 0 && !captured
  if (reduces) records.push(`Payment provider: authorisation ${paymentIdOf(order)} reduced by ${money(refund)} to ${money(changed.total)}, no money was taken`)
  else if (refund > 0) {
    if (appNamed(s, 'payments-sys-api', ENV)) {
      const r = request(s, 'payments-sys-api', 'POST', '/refunds', 'orders-prc-api', { orderId, amount: refund, total: refund, currency: 'EUR' })
      if (!r.ok) return { state: r.state, event: eventOf(r.state, stage, failedCall(r.state, 'payments-sys-api', r)) }
      s = r.state
      refundId = r.data?.refundId ?? null
      records.push(`Refund of ${money(refund)}${refundId ? `, ${refundId}` : ''}`, ...r.records)
      links.push(logLink('payments-sys-api'))
    } else {
      records.push(`Refund of ${money(refund)} still to be made`)
      notes.push('payments-sys-api is not deployed, so no money has moved: the lab only notes the refund on the order.')
    }
  }
  if (voids) {
    const id = paymentIdOf(order)
    const psp = s.systemsOfRecord?.psp ?? {}
    s = { ...s, systemsOfRecord: { ...s.systemsOfRecord, psp: { ...psp, ops: { ...psp.ops, [id]: { ...psp.ops?.[id], voided: s.clock } } } } }
    records.push(`Payment provider: authorisation ${id} of ${money(total)} voided, no money was taken`)
    notes.push('The money is only taken when the goods leave, so the lab voids the authorisation at the payment provider: no refund is needed.')
  }
  const subject = only ? `Your Brightmart order ${orderId} is cancelled: ${line.name} is out of stock` : sub ? `Brightmart order ${orderId}: ${sub.name} replaces ${line.name}` : reduces ? `Brightmart order ${orderId}: ${line.name} is out of stock, you are not charged for it` : `Brightmart order ${orderId}: ${money(refund)} back for ${line.name}`
  const mail = mailCustomer(s, changed, subject, who)
  s = mail.state
  records.push(...(mail.ok ? [mailRecord(who, subject, mail)] : [`No mail: notifications-sys-api answered ${mail.status || 'nothing'}`]), ...mail.records)
  if (mail.ok) notes.push(MAIL_NOTE)
  links.push(mail.ok ? productLink('Mail server') : logLink('notifications-sys-api'))
  const what = sub
    ? `${line.name} is not on the shelf. The customer allows substitutes, so the pickers take ${line.qty} x ${sub.name}${refund ? (reduces ? ` and the customer is charged ${money(refund)} less` : ` and ${money(refund)} goes back`) : ', at the price already paid'}.`
    : `${line.name} is not on the shelf. ${order.substitutions === true ? 'There is no suitable substitute' : 'The customer does not want substitutes'}, so ${voids ? `the authorisation of ${money(total)} is voided` : reduces ? `the customer is not charged ${money(refund)}` : `${money(refund)} goes back`}${only ? ' and, with nothing left to pick, the order is cancelled' : ' and the rest of the order goes on'}.`
  const event = eventOf(s, stage, { what: mail.ok ? what : `${what} The mail to the customer did not leave.`, note: notes.join(' ') || null, product: 'Runtime Manager', links, records })
  const entry = { sku: line.sku, name: line.name, qty: line.qty, outcome: sub ? 'substituted' : 'refunded', substitute: sub ? { sku: sub.sku, name: sub.name, price } : null, refund, refundId, ...(refund > 0 && captured > 0 && { afterCapture: true }), ...(voids && { voided: true }), ...(reduces && { reduced: true }), t: event.t, event }
  s = withOrder(s, orderId, (o) => ({ items, total: changed.total, substitutionLog: [...(o.substitutionLog ?? []), entry], ...(only && { status: 'CANCELLED', released: true }) }))
  // SAP: the substitute takes the place of the article on the sales order, so the goods issue lowers the substitute; a
  // refunded line is rejected, which releases its reservation (as DELETE /reservations/{orderId} of inventory-sys-api)
  s = changeSalesLine(s, order, line.sku, (item) => {
    if (sub) item.matnr = sub.sku
    else item.rejected = '10'
  })
  // the refund, and the cancellation when nothing is left to pick, go to the subscribing systems
  // a mail that did not leave goes from the bus once the mail server answers: the cancellation, or else the refund
  const now = orderOf(s, orderId)
  const lost = !mail.ok
  const reduced = reduces && { type: 'payment.voided', source: 'payments-sys-api', payload: orderPayload(now, { amount: refund, partial: true, authorised: changed.total, reason: `Out of stock: ${line.name}`, source: 'short-pick' }) }
  const events = [reduced, refund > 0 && !reduces && { type: 'payment.refunded', source: 'payments-sys-api', payload: orderPayload(now, { amount: refund, refundId, reason: `Out of stock: ${line.name}`, source: 'short-pick', ...(lost && !only && { mailPending: true }) }) }, only && { type: 'order.cancelled', source: 'orders-prc-api', payload: orderPayload(now, { reason: `Out of stock: ${line.name}`, ...(lost && { mailPending: true }) }) }]
  return { state: publishAll(s, events), event }
}

// ---------- refunds of returns that wait for the payment provider ----------

// A return whose refund the payment provider could not make (platform-shop.js shopDone) keeps it on the order as
// refundPending. returns-prc-api tries it again by itself every 5 practice minutes while it runs, with the correlation ID
// of the return: once the refund is made the order has its refund id, payment.refunded goes to SAP and the other
// subscribers, and the customer gets the refund mail, once. A refund the provider still does not make stays pending.
const RETURNS_APP = 'returns-prc-api'
export const pendingRefunds = (state) => (state.shop?.orders ?? []).filter((o) => o.refundPending)
function logLine(s, name, level, text, cid) {
  const app = appNamed(s, name, ENV)
  if (!app || app.status !== 'Running') return
  app.logs.push({ t: s.clock, level, text: `event:${cid} ${text}`, logger: 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor', config: app.config, pod: replicaName(app) })
  if (app.logs.length > 120) app.logs = app.logs.slice(-120)
}
// -> { state, done: [orderId], left }
export function retryRefunds(state) {
  let s = state
  const done = []
  for (const o of pendingRefunds(state)) {
    const p = o.refundPending
    const cid = p.cid ?? `refund-${o.orderId}`
    const r = request(s, 'payments-sys-api', 'POST', '/refunds', RETURNS_APP, { orderId: o.orderId, amount: p.amount, total: p.amount, currency: 'EUR', returnId: p.returnId, ...(p.partial && { partial: true, reason: p.reason ?? 'Part return' }) }, p.cid)
    s = deepClone(r.state)
    const refundId = r.ok ? r.data?.refundId : null
    if (!refundId) {
      const lastError = `payments-sys-api answered ${r.status || 'nothing'}`
      s = withOrder(s, o.orderId, (x) => ({ refundPending: { ...x.refundPending, tries: (x.refundPending.tries ?? 1) + 1, lastError, at: s.clock } }))
      logLine(s, RETURNS_APP, 'WARN', `Refund of ${money(p.amount)} for return ${p.returnId} of ${o.orderId} still pending (attempt ${(p.tries ?? 1) + 1}): ${lastError}`, cid)
      continue
    }
    s = withOrder(s, o.orderId, () => ({ refundPending: null, ...(!p.partial && { refundId }) }))
    logLine(s, RETURNS_APP, 'INFO', `Refund ${refundId} of ${money(p.amount)} for return ${p.returnId} of ${o.orderId} made at attempt ${(p.tries ?? 1) + 1}`, cid)
    done.push(o.orderId)
    if (p.queue) {
      const queued = queueRefund(s, { ...p.queue, refundId })
      s = queued.state
      for (const text of queued.failed) logLine(s, RETURNS_APP, 'ERROR', `${text} (return ${p.returnId})`, cid)
    }
    s = publishAll(s, [{ type: 'payment.refunded', cid, source: 'payments-sys-api', payload: orderPayload(orderOf(s, o.orderId), { amount: p.amount, refundId, returnId: p.returnId, reason: p.reason ?? 'Return', source: 'return', mailPending: true, ...(p.partial && { partial: true }) }) }])
  }
  return { state: s, done, left: pendingRefunds(s).length }
}
registerDailyJob({ id: 'returns-refund-retry', app: RETURNS_APP, env: ENV, at: 0, every: 5 * MINUTE, when: (s) => pendingRefunds(s).length > 0, run: (s) => retryRefunds(s).state })
