// Returns to suppliers. The warehouse sends damaged goods (from blocked stock) or surplus goods (from unrestricted stock)
// back against the purchase order they came with: a return delivery in SAP, movement type 122. The supplier sees it in
// the Partner portal, acknowledges it and sends its credit note, which SAP posts as a credit memo: it reduces what
// Brightmart owes. Damaged goods are first moved to blocked stock (movement type 344).
//
// Pure: every action takes the state and returns { state, ok, message, out? }, a refused one the state it was given
// (with the error in the log when an app could not reach a system).
//
// state.sap.vendorReturns[id] = { id, poId, vendor, supplier, lines: [{ item, sku, qty, price, value }], stockType,
//   reason, note, amount, status 'SENT'|'ACKNOWLEDGED'|'CREDITED', t, by, matDoc, acknowledged: { by, t, edi },
//   credit: { doc, number, amount, by, t } }, and state.sap.materials[sku].blocked is the blocked stock.
import { deepClone } from './clone.js'
import { advance, appNamed, callApi, MINUTE, replicaName } from './platform.js'
import { fillSap } from './platform-sap.js'
import { webSend } from './platform-mailserver.js'
import { fill as fillObservability, defaultObservability, loggingOf } from './platform-observability.js'
import { publishAll } from './brightmart-events.js'
import { inventory, poLines } from './brightmart-control.js'
import { invoicesOf } from './brightmart-inbound.js'

const ENV = 'Sandbox'
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
const SUPPLIER = 'Northwind Supplies'
const SUPPLIER_MAIL = 'accounts@northwindsupplies.example'
const AP_MAIL = 'ap-team@brightmart.example'
const KEEP_CREDITED = 40

export const RETURN_REASONS = { DAMAGED: 'Damaged goods', SURPLUS: 'Surplus, more than needed', WRONG: 'Wrong article' }
export const STOCK_TYPES = { unrestricted: 'Unrestricted stock', blocked: 'Blocked stock' }

const round2 = (x) => Math.round((Number(x) || 0) * 100) / 100
const need = (cond, message) => {
  if (!cond) throw new Error(message)
}
const hex = (text) => {
  let h = 2166136261
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}
const whole = (v) => {
  const n = Number(v)
  return String(v ?? '').trim() !== '' && Number.isInteger(n) && n >= 1 && n <= 100000 ? n : null
}
const words = (v, max = 100) => String(v ?? '').trim().slice(0, max)

// ---------- reading ----------

export const returnsOf = (state) => Object.values(state?.sap?.vendorReturns ?? {}).sort((a, b) => (b.t ?? 0) - (a.t ?? 0) || b.id.localeCompare(a.id))
export const blockedOf = (state, sku) => state?.sap?.materials?.[sku]?.blocked ?? 0
// what can leave unrestricted stock: what is not reserved for customer orders
export function freeOf(state, sku) {
  const row = inventory(state).find((x) => x.sku === sku)
  return row ? Math.max(0, row.onHand - row.reserved) : 0
}
export const blockedStockRows = (state) => inventory(state).map((x) => ({ sku: x.sku, name: x.name, blocked: blockedOf(state, x.sku) })).filter((x) => x.blocked > 0)

// The lines of a purchase order with what was received, already returned and can still be returned from each stock
export function returnableLines(state, poId) {
  const po = state?.sap?.pos?.[poId]
  if (!po) return []
  const sent = returnsOf(state).filter((x) => x.poId === poId).flatMap((x) => x.lines)
  return poLines(state, po).map((l) => {
    const returned = sent.filter((x) => x.item === l.item).reduce((n, x) => n + x.qty, 0)
    return { item: l.item, sku: l.sku, name: l.name, price: l.price, received: l.received, returned, left: Math.max(0, l.received - returned), free: freeOf(state, l.sku), blocked: blockedOf(state, l.sku) }
  })
}
export const returnablePos = (state) => Object.keys(state?.sap?.pos ?? {}).filter((id) => returnableLines(state, id).some((l) => l.left > 0)).reverse()

// What Brightmart owes its suppliers: the posted invoices (blocked ones too, they are only not paid yet) less the credit memos
export function owedToSuppliers(state) {
  const invoiced = round2(invoicesOf(state).filter((x) => x.status !== 'REJECTED').reduce((n, x) => n + x.amount, 0))
  const credited = round2(returnsOf(state).reduce((n, x) => n + (x.credit?.amount ?? 0), 0))
  return { invoiced, credited, owed: round2(invoiced - credited) }
}

// ---------- the run of one action ----------

function logLines(s, lines, cid) {
  s.observability ??= defaultObservability(s.clock)
  const splunk = fillObservability(s.observability).splunk
  for (const [name, level, text] of lines) {
    const app = appNamed(s, name, ENV)
    if (!app) continue
    app.logs = [...(app.logs ?? []), { t: s.clock, level, text: `event:${cid} ${text}`, logger: LOGGER, config: app.config, pod: replicaName(app) }].slice(-120)
    if (!loggingOf(app).custom) splunk.events.push({ _time: s.clock, index: 'mule', sourcetype: 'mule:app', source: 'http:mule-apps', host: name, app: name, env: ENV, level, loggerName: LOGGER, message: text.slice(0, 300), correlationId: cid })
  }
  if (splunk.events.length > 250) splunk.events = splunk.events.slice(-250)
}

const sapAway = (state) => {
  if (state.backends?.erp?.up === false) return 'SAP S/4HANA (HRP) does not answer: RFC_COMMUNICATION_FAILURE'
  const door = appNamed(state, 'inventory-sys-api', ENV)
  return door && door.status !== 'Running' ? `inventory-sys-api is ${door.status.toLowerCase()}` : null
}
// the application that posts has to run and SAP has to answer; else nothing is booked and the log says why
function reach(state, owner, what, cid) {
  const app = appNamed(state, owner, ENV)
  if (app?.status !== 'Running') return { state, ok: false, message: `Not posted: ${owner} is ${(app?.status ?? 'not deployed').toLowerCase()} in ${ENV}.` }
  const why = sapAway(state)
  if (!why) return null
  const s = deepClone(state)
  logLines(s, [[owner, 'ERROR', `${what} failed: ${why}. Nothing was posted.`]], cid)
  return { state: s, ok: false, message: `Not posted: ${why}. Nothing was booked in SAP; post it again when SAP answers.` }
}

// A mail the server does not take waits in the outbox of notifications-sys-api and goes out once from the bus
// (brightmart-events.js, notification.queued)
function mail(s, { key, to, subject, text, cid }) {
  const r = s.mailServer ? webSend(s, 'no-reply@brightmart.example', { to: [to], subject, text }) : null
  if (r?.result?.ok) return Object.assign(s, r.state)
  const app = appNamed(s, 'notifications-sys-api', ENV)
  if (!app) return s
  app.store = { ...app.store, outbox: [...(app.store?.outbox ?? []), { key, to, subject, text, orderId: null, customerId: null, cid, t: s.clock, error: r?.result?.error ?? r?.result?.text ?? 'The mail server did not answer' }] }
  logLines(s, [['notifications-sys-api', 'ERROR', `Mail "${subject}" not sent. Kept in the outbox and sent again until the mail server takes it.`]], cid)
  return s
}

// runs fn(draft) after the checks of the caller: it changes the draft and says what happened
function commit(state, { cid, owner, message, out }, fn) {
  const s = deepClone(state)
  s.sap = fillSap(s.sap)
  const done = fn(s)
  logLines(s, done.apps.map((name) => [name, 'INFO', done.log]), cid)
  if (done.mail) mail(s, { ...done.mail, cid })
  const next = publishAll(s, [{ ...done.event, cid, source: owner, sync: [{ system: 'sap', text: done.log }] }])
  return { state: advance(next, MINUTE), ok: true, message: message(done), ...(out && { out: out(done) }) }
}

// a material document as SAP numbers them (the same list the other movements go to)
function materialDoc(y, t, mvt, type, items, text) {
  y.docSeq ??= {}
  y.docSeq.matdoc ??= 4900001000
  const number = String((y.docSeq.matdoc += 1)).padStart(10, '0')
  y.docs = [...(y.docs ?? []), { number, kind: 'matdoc', ref: null, type, t, by: 'MULE_RFC', mvt, items, text }].slice(-300)
  return number
}
function moveShop(s, sku, delta, doc, kind, text) {
  if (s.shop?.stock?.[sku] !== undefined) s.shop.stock[sku] = Math.max(0, s.shop.stock[sku] + delta)
  if (s.shop) s.shop.movements = [{ doc, t: s.clock, sku, delta, kind, text }, ...(s.shop.movements ?? [])].slice(0, 30)
}

// ---------- the warehouse ----------

export function blockStock(state, { sku, qty, reason = '', by = '' }) {
  const n = whole(qty)
  const material = state.sap?.materials?.[sku]
  const why = words(reason)
  if (!material) return { state, ok: false, message: 'SAP has no stock record of this article yet.' }
  if (n === null) return { state, ok: false, message: 'Quantity is a whole number of 1 or more.' }
  if (!why) return { state, ok: false, message: 'Say what is wrong with the goods.' }
  if (material.lockedBy) return { state, ok: false, message: `Not posted: ${material.lockedBy} is changing material ${sku} in SAP.` }
  const free = freeOf(state, sku)
  if (n > free) return { state, ok: false, message: `Only ${free} of ${sku} can be blocked, the rest is reserved for orders.` }
  const cid = `${hex(`${state.clock}:${state.nextId}:block:${sku}`)}-q4lt-11f1`
  const refused = reach(state, 'warehouse-sys-api', `BAPI_GOODSMVT_CREATE (344) for ${n} x ${sku}`, cid)
  if (refused) return refused
  return commit(state, { cid, owner: 'warehouse-sys-api', message: (d) => d.log }, (s) => {
    const m = s.sap.materials[sku]
    m.unrestricted -= n
    m.blocked = (m.blocked ?? 0) + n
    const doc = materialDoc(s.sap, s.clock, '344', 'Transfer to blocked stock, movement type 344', [{ posnr: '000001', matnr: sku, qty: n }], why)
    const log = `Material document ${doc}: ${n} x ${sku} moved to blocked stock (344), ${why}.`
    moveShop(s, sku, -n, doc, 'blocked', log)
    return { apps: ['warehouse-sys-api', 'inventory-sys-api'], log, event: { type: 'stock.blocked', payload: { sku, qty: n, delta: -n, doc, reason: why, by: words(by, 60) || null } } }
  })
}

export function postSupplierReturn(state, { poId, lines = [], from = 'unrestricted', reason = '', note = '', by = '' }) {
  const no = (message) => ({ state, ok: false, message })
  let rows
  try {
    const po = state.sap?.pos?.[poId]
    need(po, 'Choose the purchase order the goods came with.')
    need(STOCK_TYPES[from], 'Choose the stock the goods are taken from.')
    need(RETURN_REASONS[reason], 'Choose why the goods go back.')
    const open = returnableLines(state, poId)
    const given = lines.filter((l) => String(l.qty ?? '').trim() !== '' && Number(l.qty) !== 0)
    need(given.length, 'Enter what goes back.')
    need(new Set(given.map((l) => l.sku)).size === given.length, 'Name each article once.')
    rows = given.map((l) => {
      const line = open.find((x) => x.sku === l.sku)
      const qty = whole(l.qty)
      need(line, `${l.sku} is not on purchase order ${poId}.`)
      need(qty !== null, 'Quantity is a whole number of 1 or more.')
      need(qty <= line.left, `${l.sku}: ${line.left} of purchase order ${poId} can still be returned (${line.received} received).`)
      const have = from === 'blocked' ? line.blocked : line.free
      need(qty <= have, `${l.sku}: ${have} in ${STOCK_TYPES[from].toLowerCase()}${from === 'blocked' ? '' : ' not reserved for orders'}.`)
      need(!state.sap.materials[l.sku]?.lockedBy, `Material ${l.sku} is being changed in SAP.`)
      return { item: line.item, sku: line.sku, qty, price: line.price, value: round2(qty * line.price) }
    })
  } catch (e) {
    return no(e.message)
  }
  const cid = `${hex(`${state.clock}:${state.nextId}:return:${poId}`)}-r122-11f1`
  const refused = reach(state, 'warehouse-sys-api', `BAPI_GOODSMVT_CREATE (122) for purchase order ${poId}`, cid)
  if (refused) return refused
  return commit(state, { cid, owner: 'warehouse-sys-api', message: (d) => d.log, out: (d) => ({ id: d.id }) }, (s) => {
    s.sap.nextReturnDelivery ??= 84000100
    const id = String(s.sap.nextReturnDelivery++)
    const amount = round2(rows.reduce((n, l) => n + l.value, 0))
    const qty = rows.reduce((n, l) => n + l.qty, 0)
    const text = rows.map((l) => `${l.qty} x ${l.sku}`).join(', ')
    const matDoc = materialDoc(s.sap, s.clock, '122', 'Return delivery to vendor, movement type 122', rows.map((l, i) => ({ posnr: String((i + 1) * 10).padStart(6, '0'), matnr: l.sku, qty: l.qty })), `Return delivery ${id}, PO ${poId}, ${RETURN_REASONS[reason]}`)
    for (const l of rows) {
      s.sap.materials[l.sku][from === 'blocked' ? 'blocked' : 'unrestricted'] -= l.qty
      // blocked goods left the shop's stock when they were blocked
      moveShop(s, l.sku, from === 'blocked' ? 0 : -l.qty, `${matDoc}-${l.item}`, 'vendor-return', `Return ${l.qty} x ${l.sku} to ${SUPPLIER} (${id}).`)
    }
    const record = { id, poId, vendor: s.sap.pos[poId].vendor, supplier: SUPPLIER, lines: rows, stockType: from, reason, note: words(note, 200), amount, status: 'SENT', t: s.clock, by: words(by, 60) || 'warehouse-sys-api', matDoc }
    // open returns all stay, of the credited ones the newest
    const all = [...Object.values(s.sap.vendorReturns ?? {}), record]
    const credited = new Set(all.filter((x) => x.status === 'CREDITED').slice(-KEEP_CREDITED))
    s.sap.vendorReturns = Object.fromEntries(all.filter((x) => x.status !== 'CREDITED' || credited.has(x)).map((x) => [x.id, x]))
    const log = `Return delivery ${id} for ${poId} posted (122, material document ${matDoc}): ${text} from ${STOCK_TYPES[from].toLowerCase()}, EUR ${amount.toFixed(2)}.`
    return {
      id,
      apps: ['warehouse-sys-api', 'inventory-sys-api'],
      log,
      mail: { key: `supplier-return:${id}:posted`, to: SUPPLIER_MAIL, subject: `Return delivery ${id} for purchase order ${poId}`, text: `Hello,\n\nwe are returning ${text} from purchase order ${poId} (${RETURN_REASONS[reason].toLowerCase()}${record.note ? `: ${record.note}` : ''}), value EUR ${amount.toFixed(2)}. Please acknowledge the return and send your credit note in the Partner portal, Supply, Returns.\n\nBrightmart warehouse` },
      event: { type: 'supplier-return.posted', payload: { poId, doc: id, matDoc, sku: rows[0].sku, qty, amount, reason, stockType: from, lines: rows.map((l) => ({ sku: l.sku, qty: l.qty })), supplier: SUPPLIER } },
    }
  })
}

// ---------- the supplier ----------

// A step of the supplier: through supplier-exp-api to purchasing-prc-api, which records it in SAP. With one of them out
// of reach the portal is refused and nothing is recorded: the supplier sends it again.
function fromPortal(state, id, status, wrong, fn) {
  const doc = state.sap?.vendorReturns?.[id]
  if (!doc) return { state, ok: false, message: `There is no return delivery ${id}.` }
  if (doc.status !== status) return { state, ok: false, message: wrong(doc) }
  const cid = `${hex(`${state.clock}:${state.nextId}:${status}:${id}`)}-r855-11f1`
  const refused = reach(state, 'purchasing-prc-api', `Return delivery ${id}`, cid)
  if (refused) return refused
  const client = state.clients?.find((c) => c.name === SUPPLIER)
  const target = appNamed(state, 'supplier-exp-api', ENV)
  if (!target) return { state, ok: false, message: 'Not sent: supplier-exp-api is not deployed.' }
  const a = callApi(state, { env: ENV, app: 'supplier-exp-api', method: 'GET', path: `/purchase-orders/${doc.poId}`, body: '', token: 'valid', inside: !target.publicEndpoint, client: client?.name, clientId: client?.clientId, clientSecret: client?.clientSecret })
  if (!(a.response.status > 0 && a.response.status < 400)) return { state: a.state, ok: false, message: `Not sent: supplier-exp-api answered ${a.response.status}. Send it again later.` }
  return commit(a.state, { cid, owner: 'purchasing-prc-api', message: (d) => d.message }, (s) => fn(s, s.sap.vendorReturns[id]))
}

const payloadOf = (x, extra) => ({ poId: x.poId, doc: x.id, sku: x.lines[0].sku, qty: x.lines.reduce((n, l) => n + l.qty, 0), amount: x.amount, supplier: x.supplier, ...extra })

export const acknowledgeReturn = (state, { id, by = '' }) =>
  fromPortal(state, id, 'SENT', (x) => `Return ${x.id} is already acknowledged.`, (s, x) => {
    const who = words(by, 60) || SUPPLIER
    Object.assign(x, { status: 'ACKNOWLEDGED', acknowledged: { by: who, t: s.clock } })
    const log = `Return delivery ${id} acknowledged by ${x.supplier} (${who}).`
    return {
      apps: ['purchasing-prc-api'],
      log,
      message: `${log} Send the credit note next.`,
      mail: { key: `supplier-return:${id}:acknowledged`, to: AP_MAIL, subject: `Return ${id} acknowledged by ${x.supplier}`, text: `${x.supplier} takes back return delivery ${id} (purchase order ${x.poId}, EUR ${x.amount.toFixed(2)}). Its credit note is expected.` },
      event: { type: 'supplier-return.acknowledged', payload: payloadOf(x, { by: who }) },
    }
  })

export function creditReturn(state, { id, number, by = '' }) {
  const ref = words(number, 30).replace(/[^a-z0-9-]+/gi, '-')
  if (!ref) return { state, ok: false, message: 'Enter the number of the credit note.' }
  if (returnsOf(state).some((x) => x.credit?.number.toUpperCase() === ref.toUpperCase())) return { state, ok: false, message: `Credit note ${ref} was already sent.` }
  const wrong = (x) => (x.status === 'SENT' ? `Acknowledge return ${x.id} first.` : `Return ${x.id} is already credited (${x.credit?.number}).`)
  return fromPortal(state, id, 'ACKNOWLEDGED', wrong, (s, x) => {
    s.sap.nextInvoice ??= 5105600100
    const doc = String(s.sap.nextInvoice++)
    Object.assign(x, { status: 'CREDITED', credit: { doc, number: ref, amount: x.amount, by: words(by, 60) || SUPPLIER, t: s.clock } })
    const log = `Credit memo ${doc} (${ref}, EUR ${x.amount.toFixed(2)}) posted for return delivery ${id}: ${x.supplier} is owed that much less.`
    return {
      apps: ['purchasing-prc-api'],
      log,
      message: log,
      mail: { key: `supplier-return:${id}:credited`, to: AP_MAIL, subject: `Credit memo ${doc} from ${x.supplier}: EUR ${x.amount.toFixed(2)}`, text: `Credit note ${ref} for return delivery ${id} (purchase order ${x.poId}) is posted as SAP credit memo ${doc}. It reduces what is owed to ${x.supplier}.` },
      event: { type: 'supplier-return.credited', payload: payloadOf(x, { doc, returnId: id, number: ref }) },
    }
  })
}
