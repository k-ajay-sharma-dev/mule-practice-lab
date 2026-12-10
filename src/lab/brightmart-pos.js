// The store till (point of sale) of Brightmart. A sale at the till goes to the store server, store-ops-prc-api, which books
// it in the POS database (SQL Server brightmart-sql through pos-sys-api), lowers the shelf stock of the store, posts the
// goods issue and the takings to SAP, credits the loyalty points and publishes the business event on Kafka, so every
// subscriber hears about it. Each step writes log lines with the correlation ID of the sale in Runtime Manager and Splunk.
//
// Offline mode works like a real store-and-forward till: when the store server or the POS database does not answer, the
// till finishes the sale for the customer (cash, or a card approved offline up to the floor limit), keeps it in its own
// journal and queues it. The queue is sent in order, with the same receipt number and correlation ID, at the start of the
// next sale or by syncQueue once the server is back; a receipt that is already in the POS database is not booked twice.
// A step that fails after the booking (SAP, loyalty) stays pending on the receipt and is retried the same way.
//
// The end of day: tillReport is the X report (a read, closes nothing); tillClose is the Z report. It counts the takings
// per tender against the counted drawer, reconciles the till journal with what the POS database holds, and runs the
// close-the-till operation of brightmart-ops.js with the Z figures (legacy export, daily sales, data warehouse).
//
// Returns: returnSale takes goods back with the receipt (at most what was bought minus what went back already, at what
// was paid per line after the promotion, to the original tender) or without one (a supervisor approves, the current
// price, cash or store credit up to a limit). exchange is a return and a new sale in one basket: the customer pays or
// gets the difference. A return is a receipt of kind 'return' in the same journal and queue, so it is booked, posted
// to SAP (movement 252, the reversal of the till's 251) and reversed in loyalty the same way and once. The card refund
// goes to the payment provider at the till, on the authorisation of the sale; when the provider does not answer the
// refund is pending ('psp') and the store server retries it. An online order (O-nnnn) brought to the till goes through
// returns-prc-api as the store tablet's return does (onlineReturn).
//
// Pure: every function takes the state and returns { state, ok, ... }; a refused action returns the state it was given.
// state.pos = { seq: { [store]: n }, receipts: [receipt], voids: [void], suspended: [basket], tills: { [store]: till },
//               zReports: [report], credits: [store credit] }
// receipt = { id, kind?: 'return' | 'online-return', store, till, cashier, t, cid, lines: [line], subtotal, savings,
//             total, items, payment (a sale) | refund (a return), of (the receipt returned), loyaltyId, points,
//             pending: ['psp' | 'posdb' | 'sap' | 'loyalty'], status: 'QUEUED' | 'POSTED', tries, lastError, z }
// line    = { sku, name, qty, list, unit, amount, saving, override: { from, to, by, reason } | null, void }
//           a returned line also has { n: the line of the sale, reason, damaged }
// payment = { method: 'cash' | 'card' | 'exchange', tendered, change, auth, standIn, credit?: what a return paid of it }
// refund  = { method: 'cash' | 'card' | 'credit' | 'exchange', amount: to the tender, credit: to the new sale of an
//             exchange, auth, refundId, creditId }
import { deepClone } from './clone.js'
import { advance, appNamed, callApi, MINUTE, registerDailyJob, replicaName, stamp } from './platform.js'
import { dbDraft, runSqlIn, tableOf } from './platform-db.js'
import { fillSap } from './platform-sap.js'
import { fill as fillObservability, defaultObservability, loggingOf } from './platform-observability.js'
import { publishAll } from './brightmart-events.js'
import { operationOf } from './brightmart-ops.js'
import { membersIn, paymentDeclineIn, priceIn, productIn, PRODUCTS, promosIn, refundDueIn } from './platform-shop.js'

export const ENV = 'Sandbox'
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
const SQL = 'brightmart-sql'
export const STORE_APP = 'store-ops-prc-api'
export const POS_APP = 'pos-sys-api'
const SAP_APP = 'inventory-sys-api'
const LOYALTY_APP = 'loyalty-sys-api'
// The business event of a sale. The catalogue of brightmart-events.js has no 'pos.sale' yet; 'order.collected' is the
// store's own event (source store-ops-prc-api): the goods were handed over at the store and paid for.
export const SALE_EVENT = 'order.collected'
export const FLOOR_LIMIT = 50 // a card is approved offline (stand-in, code Y1) up to this amount while the card network is down
export const DEFAULT_FLOAT = 150 // the cash the drawer starts the day with
export const MAX_QTY = 99
const KEEP_CLOSED = 60 // receipts kept after their Z report
const KEEP_Z = 20
// a return without a receipt: a supervisor approves it, at most this much back, and in cash at most the lower limit
export const NO_RECEIPT_LIMIT = 100
export const NO_RECEIPT_CASH_LIMIT = 30
// the reason codes of a return; a damaged item does not go back on the shelf but to the damaged location (blocked stock)
export const RETURN_REASONS = [
  { id: 'unwanted', text: 'Not wanted' },
  { id: 'wrong-item', text: 'Wrong item' },
  { id: 'damaged', text: 'Damaged or faulty', damaged: true },
  { id: 'expired', text: 'Past its date', damaged: true },
]
const reasonOf = (id) => RETURN_REASONS.find((x) => x.id === id) ?? RETURN_REASONS[0]

export const STORES = [
  { id: 'S-14', name: 'Store 014, Harbour Street', plant: 'S014' },
  { id: 'S-12', name: 'Store 012, Pier 01', plant: 'S012' },
]
export const storeOf = (id) => STORES.find((x) => x.id === id) ?? null
// the store of a staff member, from the team of the directory ('Store 014, Harbour Street' -> S-14)
export function storeOfTeam(team) {
  const n = /store\s+0*(\d+)/i.exec(String(team ?? ''))?.[1]
  return (n && storeOf(`S-${n}`)?.id) || STORES[0].id
}

// Price look-up codes of the loose fruit and veg, keyed in at the till instead of a barcode
export const PLU = { 4011: 'H-400', 4133: 'H-401', 4562: 'H-402' }
const pluOf = (sku) => Object.entries(PLU).find(([, s]) => s === sku)?.[0] ?? null

const cents = (n) => Math.round(Number(n) * 100) / 100
const money = (n) => `EUR ${Number(n ?? 0).toFixed(2)}`
const q = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`)
const hex = (text) => {
  let h = 2166136261
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}
const pad = (n, w) => String(n).padStart(w, '0')
const posOf = (s) => {
  s.pos ??= {}
  s.pos.seq ??= {}
  s.pos.receipts ??= []
  s.pos.voids ??= []
  s.pos.suspended ??= []
  s.pos.tills ??= {}
  s.pos.zReports ??= []
  s.pos.credits ??= []
  return s.pos
}
const sorOf = (s) => s.systemsOfRecord ?? {}
const running = (s, name) => appNamed(s, name, ENV)?.status === 'Running'
const statusOf = (s, name) => appNamed(s, name, ENV)?.status ?? 'not deployed'
const refuse = (state, message) => ({ state, ok: false, summary: message, message })

// ---------- the items and the members the till knows ----------

// An item as the till rings it up: the published article of the PIM, the selling price of the price engine
export function itemOf(state, sku) {
  const p = productIn(sorOf(state), sku)
  if (!p) return null
  const price = priceIn(sorOf(state), sku)
  return { sku, name: p.name.replace(/^Brightmart /, ''), unit: p.unit, department: p.department, category: p.category, list: cents(price.list), price: cents(price.sale), plu: pluOf(sku), chilled: p.chilled }
}
export const catalog = (state) => PRODUCTS.map((p) => itemOf(state, p.sku))

// What the scanner or the keypad gave: a SKU (H-100, h100, 100), a PLU (4011), with an optional quantity in front
// ("3*H-100", "3xH-100"). -> { item, qty } or { error }
export function lookup(state, code) {
  const raw = String(code ?? '').trim()
  if (!raw) return { error: 'Scan an item or key in its code.' }
  const m = /^(\d{1,2})\s*[*xX]\s*(.+)$/.exec(raw)
  const qty = m ? Number(m[1]) : 1
  const key = (m ? m[2] : raw).trim().toUpperCase()
  if (qty < 1 || qty > MAX_QTY) return { error: `A quantity is 1 to ${MAX_QTY}.` }
  let sku = null
  if (PLU[key]) sku = PLU[key]
  else if (/^H-?\d{3}$/.test(key)) sku = `H-${key.replace(/^H-?/, '')}`
  else if (/^\d{3}$/.test(key)) sku = `H-${key}`
  const item = sku && itemOf(state, sku)
  if (!item) return { error: `${key} is not an item of the store. Check the code, or look the item up.` }
  return { item, qty }
}

// A loyalty card: the member number (LM-C-7), the customer number (C-7) or the e-mail. -> member or null
export function memberOf(state, card) {
  const key = String(card ?? '').trim().replace(/^LM-/i, '').toUpperCase()
  if (!key) return null
  const list = membersIn(sorOf(state), state.shop?.orders ?? [])
  return list.find((m) => m.id.toUpperCase() === key || m.email.toUpperCase() === key) ?? null
}
// points a sale earns: the rate of the member's tier per whole euro
export const pointsFor = (member, total) => Math.floor(Math.max(0, total) * ({ Gold: 2, Silver: 1.5 }[member?.tier] ?? 1))

// ---------- reaching the store server ----------

// Why the till cannot reach the store server now, or null. A quick look for the status bar; a sale finds out by calling.
export function reach(state) {
  if (!running(state, STORE_APP)) return { app: STORE_APP, reason: `${STORE_APP} is ${statusOf(state, STORE_APP).toLowerCase()}` }
  if (!running(state, POS_APP)) return { app: POS_APP, reason: `${POS_APP} is ${statusOf(state, POS_APP).toLowerCase()}` }
  if (state.backends?.posdb?.up === false) return { app: POS_APP, reason: 'the POS database (posdb) does not answer' }
  if (state.databases?.servers?.[SQL]?.up === false) return { app: POS_APP, reason: `SQL Server ${SQL} is down` }
  return null
}
// what a receipt still waits for, in the words of the people at the till: 'SAP and the loyalty system'
const WAITING_FOR = { posdb: 'the store server', sap: 'SAP', loyalty: 'the loyalty system', psp: 'the card refund' }
export const pendingText = (pending = []) => pending.map((x) => WAITING_FOR[x] ?? x).join(' and ')
export const queueOf = (state, store) => (state.pos?.receipts ?? []).filter((r) => r.pending?.length && (!store || r.store === store))

// ---------- the run of one till action: hops, log lines and events, written at the end ----------

function begin(state) {
  const run = { s: deepClone(state), hops: [], lines: new Map(), events: [], records: [] }
  run.hop = (from, to, what, ok, cid, sim = true) => run.hops.push({ from, to, what, ok, cid, ...(sim && { sim: true }) })
  run.log = (app, level, text, cid) => {
    if (!app) return
    if (!run.lines.has(app)) run.lines.set(app, [])
    run.lines.get(app).push({ level, text, cid })
  }
  // a real call of an API of the console, with the correlation ID of the sale
  run.call = ({ from, app, method, path, as, what, cid }) => {
    const target = appNamed(run.s, app, ENV)
    if (!target) {
      run.hop(from, app, `${what}: ${app} is not deployed`, false, cid, false)
      return { ok: false, status: 0, body: {} }
    }
    const client = run.s.clients?.find((c) => c.name === as)
    const r = callApi(run.s, { env: ENV, app, method, path, body: '', inside: !target.publicEndpoint, client: client?.name, clientId: client?.clientId, clientSecret: client?.clientSecret, cid })
    run.s = r.state
    const res = r.response
    let body = {}
    try {
      body = JSON.parse(res.body)
    } catch {
      body = {}
    }
    const ok = res.status > 0 && res.status < 500
    run.hop(from, app, `${what}: ${method} ${path} answered ${res.status}`, ok, res.cid ?? cid, false)
    return { ok, status: res.status, body }
  }
  return run
}

function finish(run, extra = {}) {
  let s = run.s
  s.observability ??= defaultObservability(s.clock)
  const sp = fillObservability(s.observability).splunk
  for (const [name, lines] of run.lines) {
    const app = appNamed(s, name, ENV)
    // a stopped app writes nothing
    if (!app || app.status !== 'Running') continue
    const forwards = loggingOf(app).custom
    app.logs ??= []
    for (const l of lines) {
      app.logs.push({ t: s.clock, level: l.level, text: `event:${l.cid} ${l.text}`, logger: LOGGER, config: app.config, pod: replicaName(app) })
      if (!forwards && sp.up !== false) sp.events.push({ _time: s.clock, index: 'mule', sourcetype: 'mule:app', source: 'http:mule-apps', host: name, app: name, env: ENV, level: l.level, loggerName: LOGGER, message: l.text.slice(0, 300), correlationId: l.cid })
    }
    if (app.logs.length > 120) app.logs = app.logs.slice(-120)
  }
  if (sp.events.length > 250) sp.events = sp.events.slice(-250)
  if (run.events.length) s = publishAll(s, run.events)
  s = advance(s, MINUTE)
  return { state: s, hops: run.hops, records: run.records, ...extra }
}

// ---------- the POS database ----------

const POS_TABLES = {
  'dbo.pos_sales': 'CREATE TABLE dbo.pos_sales (receipt_id varchar(16) NOT NULL PRIMARY KEY, store_id varchar(8) NOT NULL, till_id varchar(4) NOT NULL, cashier varchar(40) NOT NULL, items int NOT NULL, total decimal(12,2) NOT NULL, tender varchar(8) NOT NULL, loyalty_id varchar(12) NULL, sold_at datetime2 NOT NULL, booked_at datetime2 NOT NULL, offline bit NOT NULL, correlation_id varchar(40) NULL)',
  'dbo.pos_sale_lines': 'CREATE TABLE dbo.pos_sale_lines (receipt_id varchar(16) NOT NULL, line_no int NOT NULL, sku varchar(12) NOT NULL, qty int NOT NULL, unit_price decimal(10,2) NOT NULL, amount decimal(12,2) NOT NULL, override_by varchar(40) NULL, PRIMARY KEY (receipt_id, line_no))',
  'dbo.pos_store_stock': 'CREATE TABLE dbo.pos_store_stock (store_id varchar(8) NOT NULL, sku varchar(12) NOT NULL, on_hand int NOT NULL, counted_at datetime2 NULL, PRIMARY KEY (store_id, sku))',
  'dbo.pos_returns': 'CREATE TABLE dbo.pos_returns (return_id varchar(16) NOT NULL PRIMARY KEY, store_id varchar(8) NOT NULL, till_id varchar(4) NOT NULL, cashier varchar(40) NOT NULL, original_receipt varchar(16) NULL, items int NOT NULL, total decimal(12,2) NOT NULL, refund_tender varchar(8) NOT NULL, refund_amount decimal(12,2) NOT NULL, approved_by varchar(40) NULL, returned_at datetime2 NOT NULL, booked_at datetime2 NOT NULL, offline bit NOT NULL, correlation_id varchar(40) NULL)',
  'dbo.pos_return_lines': 'CREATE TABLE dbo.pos_return_lines (return_id varchar(16) NOT NULL, line_no int NOT NULL, sku varchar(12) NOT NULL, qty int NOT NULL, amount decimal(12,2) NOT NULL, reason varchar(16) NOT NULL, damaged bit NOT NULL, PRIMARY KEY (return_id, line_no))',
  // what came back damaged: not for sale, kept apart until it is written off or sent back to the supplier
  'dbo.pos_damaged_stock': 'CREATE TABLE dbo.pos_damaged_stock (store_id varchar(8) NOT NULL, sku varchar(12) NOT NULL, qty int NOT NULL, PRIMARY KEY (store_id, sku))',
}
const rowsOf = (s, key) => tableOf(s, SQL, key)?.rows ?? null
// runs on a draft of the databases (dbDraft): a statement that fails throws, and the state of the caller stays as it was
function sql(d, text) {
  const r = runSqlIn(d, SQL, text)
  if (r.out?.error) throw new Error(r.out.messages?.filter(Boolean).join(' ') || 'The statement failed')
  return d
}
const ensure = (s, key) => (rowsOf(s, key) === null ? sql(s, POS_TABLES[key]) : s)

// books the receipt and lowers the shelf stock; a receipt the database holds already is not booked again
function bookSale(s, rc) {
  let next = ensure(ensure(ensure(dbDraft(s), 'dbo.pos_sales'), 'dbo.pos_sale_lines'), 'dbo.pos_store_stock')
  if (rowsOf(next, 'dbo.pos_sales').some((x) => x.receipt_id === rc.id)) return { state: next, text: `dbo.pos_sales: ${rc.id} is booked already, not booked twice`, again: true }
  const now = stamp(s.clock)
  const active = rc.lines.filter((l) => !l.void)
  next = sql(next, `INSERT INTO dbo.pos_sales (receipt_id, store_id, till_id, cashier, items, total, tender, loyalty_id, sold_at, booked_at, offline, correlation_id) VALUES (${q(rc.id)}, ${q(rc.store)}, ${q(rc.till)}, ${q(rc.cashier)}, ${rc.items}, ${rc.total.toFixed(2)}, ${q(rc.payment.method)}, ${q(rc.loyaltyId)}, ${q(stamp(rc.t))}, ${q(now)}, ${rc.tries > 1 ? 1 : 0}, ${q(rc.cid)})`)
  active.forEach((l, i) => {
    next = sql(next, `INSERT INTO dbo.pos_sale_lines (receipt_id, line_no, sku, qty, unit_price, amount, override_by) VALUES (${q(rc.id)}, ${i + 1}, ${q(l.sku)}, ${l.qty}, ${l.unit.toFixed(2)}, ${l.amount.toFixed(2)}, ${q(l.override?.by ?? null)})`)
  })
  // the shelf stock of the store: a line it does not have yet starts from the shelf figure of the article
  const moved = []
  const bySku = new Map()
  for (const l of active) bySku.set(l.sku, (bySku.get(l.sku) ?? 0) + l.qty)
  for (const [sku, qty] of bySku) {
    const row = rowsOf(next, 'dbo.pos_store_stock').find((x) => x.store_id === rc.store && x.sku === sku)
    const before = row ? Number(row.on_hand) : (PRODUCTS.find((p) => p.sku === sku)?.store ?? 0)
    const after = before - qty
    next = sql(next, row ? `UPDATE dbo.pos_store_stock SET on_hand = ${after} WHERE store_id = ${q(rc.store)} AND sku = ${q(sku)}` : `INSERT INTO dbo.pos_store_stock (store_id, sku, on_hand, counted_at) VALUES (${q(rc.store)}, ${q(sku)}, ${after}, NULL)`)
    moved.push(`${sku} ${before} -> ${after}`)
  }
  return { state: next, text: `dbo.pos_sales: ${rc.id}, ${rc.items} item(s), ${money(rc.total)}; dbo.pos_store_stock ${rc.store}: ${moved.join(', ')}`, moved }
}

// books a return: the goods go back on the shelf, a damaged one to the damaged location; booked once like a sale
function bookReturn(s, rc) {
  let next = ['dbo.pos_returns', 'dbo.pos_return_lines', 'dbo.pos_store_stock', 'dbo.pos_damaged_stock'].reduce(ensure, dbDraft(s))
  if (rowsOf(next, 'dbo.pos_returns').some((x) => x.return_id === rc.id)) return { state: next, text: `dbo.pos_returns: ${rc.id} is booked already, not booked twice`, again: true }
  next = sql(next, `INSERT INTO dbo.pos_returns (return_id, store_id, till_id, cashier, original_receipt, items, total, refund_tender, refund_amount, approved_by, returned_at, booked_at, offline, correlation_id) VALUES (${q(rc.id)}, ${q(rc.store)}, ${q(rc.till)}, ${q(rc.cashier)}, ${q(rc.of)}, ${rc.items}, ${rc.total.toFixed(2)}, ${q(rc.refund.method)}, ${rc.refund.amount.toFixed(2)}, ${q(rc.approvedBy)}, ${q(stamp(rc.t))}, ${q(stamp(s.clock))}, ${rc.tries > 1 ? 1 : 0}, ${q(rc.cid)})`)
  rc.lines.forEach((l, i) => {
    next = sql(next, `INSERT INTO dbo.pos_return_lines (return_id, line_no, sku, qty, amount, reason, damaged) VALUES (${q(rc.id)}, ${i + 1}, ${q(l.sku)}, ${l.qty}, ${l.amount.toFixed(2)}, ${q(l.reason)}, ${l.damaged ? 1 : 0})`)
  })
  const moved = []
  for (const l of rc.lines) {
    const table = l.damaged ? 'dbo.pos_damaged_stock' : 'dbo.pos_store_stock'
    const col = l.damaged ? 'qty' : 'on_hand'
    const row = rowsOf(next, table).find((x) => x.store_id === rc.store && x.sku === l.sku)
    const before = row ? Number(row[col]) : l.damaged ? 0 : (PRODUCTS.find((p) => p.sku === l.sku)?.store ?? 0)
    const after = before + l.qty
    next = sql(next, row ? `UPDATE ${table} SET ${col} = ${after} WHERE store_id = ${q(rc.store)} AND sku = ${q(l.sku)}` : l.damaged ? `INSERT INTO ${table} (store_id, sku, qty) VALUES (${q(rc.store)}, ${q(l.sku)}, ${after})` : `INSERT INTO ${table} (store_id, sku, on_hand, counted_at) VALUES (${q(rc.store)}, ${q(l.sku)}, ${after}, NULL)`)
    moved.push(`${l.sku} ${before} -> ${after}${l.damaged ? ' damaged' : ''}`)
  }
  return { state: next, text: `dbo.pos_returns: ${rc.id}${rc.of ? ` of ${rc.of}` : ' without receipt'}, ${rc.items} item(s), ${money(rc.total)} ${rc.refund.method}; stock ${rc.store}: ${moved.join(', ')}`, moved }
}

// ---------- SAP: the goods issue of the store plant and the takings ----------

function sapDoc(y, kind, fields) {
  y.docSeq ??= {}
  y.docSeq[kind] ??= { matdoc: 4900001000, fi: 100001000 }[kind] ?? 1
  const number = pad((y.docSeq[kind] += 1), 10)
  const doc = { number, kind, ref: null, ...fields }
  y.docs ??= []
  y.docs.push(doc)
  if (y.docs.length > 300) y.docs.splice(0, y.docs.length - 300)
  return doc
}
function postSap(s, rc) {
  if (!s.sap) throw new Error('There is no SAP system')
  if (s.backends?.erp?.up === false) throw new Error('SAP S/4HANA (HRP) does not answer: RFC_COMMUNICATION_FAILURE')
  const next = deepClone(s)
  const y = (next.sap = fillSap(next.sap))
  const plant = storeOf(rc.store)?.plant ?? rc.store
  if (rc.kind === 'return') return postReturnSap(next, y, rc, plant)
  const items = rc.lines.filter((l) => !l.void).map((l, i) => ({ posnr: pad((i + 1) * 10, 6), matnr: l.sku, qty: l.qty, price: l.unit }))
  const gi = sapDoc(y, 'matdoc', { t: s.clock, type: 'Goods issue for sale (POS), movement type 251', by: 'MULE_RFC', mvt: '251', items, matnr: rc.id, text: `Plant ${plant}, ${items.length} item(s), receipt ${rc.id}` })
  // the part of an exchange paid by the goods that came back is cleared against the return (account 199000)
  const credit = rc.payment.credit ?? 0
  const paid = cents(rc.total - credit)
  const clearing = [paid > 0 && `${rc.payment.method === 'cash' ? 'cash 100000' : 'card clearing 113100'} debit ${money(paid)}`, credit > 0 && `exchange clearing 199000 debit ${money(credit)}`].filter(Boolean).join(', ')
  const fi = sapDoc(y, 'fi', { t: s.clock, type: 'Accounting document (POS sales)', by: 'MULE_RFC', amount: rc.total, matnr: rc.id, text: `Store ${plant}: ${clearing}, revenue 800000 credit ${money(rc.total)}, receipt ${rc.id}` })
  return { state: next, text: `Material document ${gi.number} (251, plant ${plant}), accounting document ${fi.number}` }
}
// A return reverses the sale: movement 252 (the reversal of 251, the store's equivalent of the returns movements 651/653
// of a delivery) into unrestricted stock, a damaged item into blocked stock; FI debits revenue and credits the tender.
function postReturnSap(next, y, rc, plant) {
  const items = rc.lines.map((l, i) => ({ posnr: pad((i + 1) * 10, 6), matnr: l.sku, qty: l.qty, price: cents(l.amount / l.qty), stock: l.damaged ? 'blocked' : 'unrestricted' }))
  const blocked = items.filter((x) => x.stock === 'blocked').length
  const gr = sapDoc(y, 'matdoc', { t: next.clock, type: 'Return from sale (POS), movement type 252', by: 'MULE_RFC', mvt: '252', items, matnr: rc.id, text: `Plant ${plant}, ${items.length - blocked} item(s) into unrestricted stock${blocked ? `, ${blocked} damaged into blocked stock` : ''}, return ${rc.id}${rc.of ? ` of ${rc.of}` : ''}` })
  const f = rc.refund
  const account = { cash: 'cash 100000', card: 'card clearing 113100', credit: 'store credit 290000' }[f.method]
  const credits = [f.amount > 0 && account && `${account} credit ${money(f.amount)}`, f.credit > 0 && `exchange clearing 199000 credit ${money(f.credit)}`].filter(Boolean).join(', ')
  const fi = sapDoc(y, 'fi', { t: next.clock, type: 'Accounting document (POS return)', by: 'MULE_RFC', amount: rc.total, matnr: rc.id, text: `Store ${plant}: revenue 800000 debit ${money(rc.total)}, ${credits}, return ${rc.id}` })
  return { state: next, text: `Material document ${gr.number} (252, plant ${plant}), accounting document ${fi.number}` }
}

// ---------- posting one receipt ----------

// The card refund of a return: the card terminal asks the payment provider directly, on the authorisation of the sale,
// so it does not wait for the store server. payment.refunded puts it in the provider's journal and SAP's card clearing.
const pspUp = (s) => s.backends?.psp?.up !== false
function refundCard(run, rc) {
  const f = rc.refund
  const T = `Till ${rc.store}/${rc.till}`
  if (!pspUp(run.s)) {
    rc.lastError = 'the payment provider does not answer: the card refund is pending'
    run.hop(T, 'Payment provider', `Refund ${money(f.amount)} on ${f.auth} for ${rc.id}: no answer, the refund stays pending`, false, rc.cid)
    run.log(STORE_APP, 'WARN', `Card refund of ${rc.id} (${money(f.amount)}) pending: the payment provider does not answer. It is retried with the next sync`, rc.cid)
    return false
  }
  f.refundId = `RF-${hex(`${rc.id}:${run.s.clock}`).slice(0, 6).toUpperCase()}`
  const text = `Refund ${f.refundId} of ${money(f.amount)} to the card of ${rc.of} (authorisation ${f.auth})`
  run.hop(T, 'Payment provider', text, true, rc.cid)
  run.records.push({ system: 'psp', text })
  run.log('payments-sys-api', 'INFO', `${text}, return ${rc.id}`, rc.cid)
  run.events.push({ type: 'payment.refunded', cid: rc.cid, source: 'payments-sys-api', skip: rc.loyaltyId ? [] : ['crm'], payload: { orderId: rc.of, returnId: rc.id, customerId: rc.loyaltyId ?? null, channel: 'store', amount: f.amount, paymentId: f.auth, refundId: f.refundId, reason: rc.lines.map((l) => l.reason).join(', '), source: 'till' } })
  rc.pending = rc.pending.filter((x) => x !== 'psp')
  return true
}

// Tries the steps the receipt still has. The booking in the POS database comes first: without it nothing else goes.
function post(run, rc) {
  const T = `Till ${rc.store}/${rc.till}`
  const cid = rc.cid
  rc.tries = (rc.tries ?? 0) + 1
  const isReturn = rc.kind === 'return'
  const path = `/stores/${rc.store}/${isReturn ? 'returns' : 'sales'}`
  if (rc.pending.includes('psp')) refundCard(run, rc)
  if (rc.pending.includes('posdb')) {
    if (!running(run.s, STORE_APP)) {
      rc.lastError = `${STORE_APP} is ${statusOf(run.s, STORE_APP).toLowerCase()}: the store server does not answer`
      run.hop(T, STORE_APP, `POST ${path}: no answer, ${rc.lastError}. ${rc.id} stays queued on the till`, false, cid)
      return false
    }
    run.hop(T, STORE_APP, `POST ${path} for ${rc.id}, ${money(rc.total)}`, true, cid)
    run.log(STORE_APP, 'INFO', `POST ${path} received from ${T}: receipt ${rc.id}, ${rc.items} item(s), ${money(rc.total)}, ${isReturn ? `refund ${rc.refund.method}` : rc.payment.method}${rc.tries > 1 ? `, sent from the offline queue (attempt ${rc.tries})` : ''}`, cid)
    // the store server reads the shelf stock of the first item through pos-sys-api: the database answers, or it does not
    const first = rc.lines.find((l) => !l.void)
    const a = run.call({ from: STORE_APP, app: POS_APP, method: 'GET', path: `/stores/${rc.store}/stock/${first.sku}`, as: STORE_APP, what: 'Read the shelf stock', cid })
    if (!a.ok) {
      rc.lastError = `${POS_APP} answered ${a.status || 'nothing'}${a.body?.message ? `: ${a.body.message}` : ''}`
      run.log(STORE_APP, 'ERROR', `POST ${path} for ${rc.id} failed: ${rc.lastError}. The till keeps the sale and sends it again`, cid)
      return false
    }
    try {
      // the booking is a connection of pos-sys-api to the POS database, not the console of the DBA: a server that is
      // down takes nothing and the sale stays in the till queue
      if (run.s.databases?.servers?.[SQL]?.up === false) throw new Error(`SQL Server ${SQL} is down: Connection refused`)
      const r = isReturn ? bookReturn(run.s, rc) : bookSale(run.s, rc)
      run.s = r.state
      run.hop(POS_APP, 'SQL Server', r.text, true, cid)
      run.records.push({ system: 'sql', text: r.text })
      run.log(POS_APP, 'INFO', `Book ${isReturn ? 'return' : 'sale'} ${rc.id}. ${r.text}`, cid)
      rc.pending = rc.pending.filter((x) => x !== 'posdb')
      rc.bookedAt = run.s.clock
      // the business event of the return, keyed by the receipt it returns so it sits with the sale on the topic
      if (!r.again && isReturn) {
        const items = rc.lines.map((l) => ({ sku: l.sku, name: l.name, qty: l.qty, price: cents(l.amount / l.qty), reason: l.reason, damaged: l.damaged }))
        run.events.push({ type: 'order.returned', cid, source: STORE_APP, sync: [{ system: 'sql', text: r.text }], skip: ['sap', ...(rc.loyaltyId ? [] : ['crm'])], payload: { orderId: rc.of ?? rc.id, returnId: rc.id, customerId: rc.loyaltyId ?? null, channel: 'store', fulfilment: 'till', store: rc.store, till: rc.till, cashier: rc.cashier, items, total: rc.total, refund: rc.refund.method, refundId: rc.refund.refundId ?? null, reason: [...new Set(rc.lines.map((l) => l.reason))].join(', '), approvedBy: rc.approvedBy ?? null, offline: rc.tries > 1 } })
      }
      // the business event of the sale: what the database got is its sync part
      if (!r.again && !isReturn) {
        const items = rc.lines.filter((l) => !l.void).map((l) => ({ sku: l.sku, name: l.name, qty: l.qty, price: l.unit, ...(l.promo && { discount: l.promo.off, promo: l.promo.code }) }))
        run.events.push({ type: SALE_EVENT, cid, source: STORE_APP, sync: [{ system: 'sql', text: r.text }], skip: ['sap', ...(rc.loyaltyId ? [] : ['crm'])], payload: { orderId: rc.id, customerId: rc.loyaltyId ?? null, channel: 'store', fulfilment: 'till', store: rc.store, till: rc.till, cashier: rc.cashier, items, total: rc.total, payment: rc.payment.method, offline: rc.tries > 1 } })
        if (rc.payment.method === 'card') run.events.push({ type: 'payment.captured', cid, source: 'payments-sys-api', payload: { orderId: rc.id, customerId: rc.loyaltyId ?? null, channel: 'store', amount: cents(rc.total - (rc.payment.credit ?? 0)), paymentId: rc.payment.auth, standIn: rc.payment.standIn } })
      }
    } catch (e) {
      rc.lastError = e.message
      run.hop(POS_APP, 'SQL Server', `Book sale ${rc.id}: ${e.message}`, false, cid)
      run.log(POS_APP, 'ERROR', `Book sale ${rc.id} failed: ${e.message}`, cid)
      return false
    }
  }
  if (rc.pending.includes('sap')) {
    if (!running(run.s, SAP_APP)) {
      run.hop(STORE_APP, 'SAP', `Post the goods issue of ${rc.id}: ${SAP_APP} is ${statusOf(run.s, SAP_APP).toLowerCase()}, the posting waits`, false, cid)
      run.log(STORE_APP, 'WARN', `Goods issue of ${rc.id} not posted: ${SAP_APP} is ${statusOf(run.s, SAP_APP)}. It is retried with the next sync`, cid)
    } else
      try {
        const r = postSap(run.s, rc)
        run.s = r.state
        run.hop(SAP_APP, 'SAP', r.text, true, cid)
        run.records.push({ system: 'sap', text: r.text })
        run.log(SAP_APP, 'INFO', `BAPI_GOODSMVT_CREATE for ${rc.id} (GM code 03, movement ${isReturn ? '252' : '251'}). ${r.text}`, cid)
        rc.pending = rc.pending.filter((x) => x !== 'sap')
      } catch (e) {
        run.hop(SAP_APP, 'SAP', `Post the goods issue of ${rc.id}: ${e.message}`, false, cid)
        run.log(SAP_APP, 'ERROR', `BAPI_GOODSMVT_CREATE for ${rc.id} failed: ${e.message}. It is retried with the next sync`, cid)
      }
  }
  if (rc.pending.includes('loyalty')) {
    if (run.s.backends?.loyalty?.up === false) {
      run.hop(STORE_APP, 'Loyalty platform', `Credit ${rc.points} points to ${rc.loyaltyId}: the loyalty platform does not answer, the points wait`, false, cid)
      run.log(STORE_APP, 'WARN', `Points of ${rc.id} for ${rc.loyaltyId} not credited: the loyalty platform does not answer`, cid)
    } else {
      const m = memberOf(run.s, rc.loyaltyId)
      if (!m) {
        // the card was taken offline and the platform does not know it: nothing to credit
        rc.pending = rc.pending.filter((x) => x !== 'loyalty')
        run.hop(STORE_APP, 'Loyalty platform', `${rc.loyaltyId} is not a member: no points for ${rc.id}`, true, cid)
      } else {
        const s = run.s
        s.systemsOfRecord ??= {}
        const l = (s.systemsOfRecord.loyalty ??= {})
        // a return takes back the points its part of the sale earned (rc.points is negative)
        const reason = isReturn ? `Store return ${rc.id}${rc.of ? ` of ${rc.of}` : ''}` : `Store sale ${rc.id}`
        l.entries = [...(l.entries ?? []), { id: m.id, t: s.clock, points: rc.points, reason }]
        const balance = m.points + rc.points
        const text = `Member ${m.id} ${m.name}: ${rc.points >= 0 ? '+' : ''}${rc.points} points, balance ${balance}`
        run.hop(STORE_APP, 'Loyalty platform', text, true, cid)
        run.records.push({ system: 'loyalty', text })
        run.log(LOYALTY_APP, 'INFO', `Loyalty event points.adjusted memberId=${m.id} points=${rc.points} balance=${balance} receipt=${rc.id}`, cid)
        run.events.push({ type: 'loyalty.points-adjusted', cid, source: LOYALTY_APP, payload: { customerId: m.id, points: rc.points, balance, reason, email: m.email, name: m.name } })
        rc.pending = rc.pending.filter((x) => x !== 'loyalty')
      }
    }
  }
  rc.status = rc.pending.includes('posdb') ? 'QUEUED' : 'POSTED'
  if (!rc.pending.length) rc.lastError = null
  run.log(STORE_APP, 'INFO', `${isReturn ? 'Return' : 'Sale'} ${rc.id} ${rc.pending.length ? `booked, waiting for ${pendingText(rc.pending)}` : 'complete'}`, cid)
  return true
}

// sends the queue in order; stops at the first receipt the POS database still cannot take, so the order is kept
// The calls of a step give a new state, so a receipt is taken from the state of the run and put back after its post.
function drain(run, store) {
  const sent = []
  const ids = posOf(run.s).receipts.filter((r) => r.pending?.length && (!store || r.store === store)).map((r) => r.id)
  for (const id of ids) {
    const rc = structuredClone(posOf(run.s).receipts.find((r) => r.id === id))
    const wasQueued = rc.pending.includes('posdb')
    const ok = post(run, rc)
    const pos = posOf(run.s)
    pos.receipts = pos.receipts.map((r) => (r.id === id ? rc : r))
    if (!ok && wasQueued) return { sent, blocked: rc }
    if (wasQueued && !rc.pending.includes('posdb')) sent.push(rc.id)
  }
  return { sent, blocked: null }
}

// ---------- the sale ----------

function priceLines(state, lines) {
  const out = []
  for (const raw of lines ?? []) {
    const item = itemOf(state, raw?.sku)
    if (!item) throw new Error(`${raw?.sku} is not an item of the store.`)
    const qty = Number(raw.qty ?? 1)
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) throw new Error(`The quantity of ${item.name} is 1 to ${MAX_QTY}.`)
    let unit = item.price
    let override = null
    if (raw.override) {
      const to = cents(raw.override.price)
      if (!Number.isFinite(to) || to < 0 || to > item.list * 10) throw new Error(`The new price of ${item.name} is not valid.`)
      if (!String(raw.override.by ?? '').trim()) throw new Error(`A price override of ${item.name} needs a supervisor.`)
      override = { from: item.price, to, by: String(raw.override.by).trim(), reason: String(raw.override.reason ?? '').trim() || 'Price override' }
      unit = to
    }
    out.push({ sku: item.sku, name: item.name, qty, list: item.list, unit, amount: cents(unit * qty), saving: cents((item.list - unit) * qty), override, void: Boolean(raw.void) })
  }
  return withPromotion(state, out)
}

// The promotions of the price engine count at the till as they do online (quoteIn of platform-shop.js): the till gets
// them in the PROMO file, applies them without a code and, like the checkout, one per sale: the one that saves the most.
// A line with a price override by a supervisor gets none. The discount is spread over the lines it applies to, so the
// receipt line, the POS database, SAP and the payment show the same amounts.
// lines: priced lines (as priceLines makes them) -> the same lines, a discounted one with promo { code, text, off }
export function withPromotion(state, lines) {
  const active = lines.filter((l) => !l.void)
  const subtotal = cents(active.reduce((n, l) => n + l.amount, 0))
  let best = null
  for (const promo of promosIn(sorOf(state)).filter((x) => x.active !== false)) {
    if (subtotal < (promo.min ?? 0)) continue
    const departments = promo.department ? promo.department.split(',') : []
    const eligible = active.filter((l) => !l.override && (!departments.length || departments.includes(productIn(sorOf(state), l.sku)?.department)))
    const base = cents(eligible.reduce((n, l) => n + l.amount, 0))
    const off = cents(promo.kind === 'percent' ? (base * promo.value) / 100 : Math.min(promo.value, base))
    if (off > 0 && off > (best?.off ?? 0)) best = { promo, eligible, base, off }
  }
  const plain = lines.map(({ promo, ...l }) => l)
  if (!best) return plain
  // each line its share in cents, the last one what is left, so the shares add up to the discount
  let left = best.off
  const last = best.eligible.at(-1)
  return plain.map((l, i) => {
    const raw = lines[i]
    if (!best.eligible.includes(raw)) return l
    const off = raw === last ? left : cents((best.off * raw.amount) / best.base)
    left = cents(left - off)
    return { ...l, amount: cents(l.amount - off), saving: cents(l.saving + off), promo: { code: best.promo.code, text: best.promo.text, off } }
  })
}
export function totalsOf(lines) {
  const active = lines.filter((l) => !l.void)
  const subtotal = cents(active.reduce((n, l) => n + l.list * l.qty, 0))
  const total = cents(active.reduce((n, l) => n + l.amount, 0))
  return { subtotal, total, savings: cents(subtotal - total), items: active.reduce((n, l) => n + l.qty, 0) }
}

// sale(state, { store, till, lines: [{ sku, qty, override?: { price, by, reason }, void? }], payment: { method: 'cash' |
//   'card', tendered? }, loyaltyId?, cashier })
// -> { state, ok, receipt, offline, summary, hops, records } | { state, ok: false, summary }
export function sale(state, input = {}) {
  const store = storeOf(input.store)
  if (!store) return refuse(state, `${input.store} is not a Brightmart store.`)
  const cashier = String(input.cashier ?? '').trim()
  if (!cashier) return refuse(state, 'Sign in at the till first.')
  let lines
  try {
    lines = priceLines(state, input.lines)
  } catch (e) {
    return refuse(state, e.message)
  }
  const t = totalsOf(lines)
  if (!t.items) return refuse(state, 'The basket is empty.')
  const sor = sorOf(state)
  // the loyalty card: checked with the platform while it answers, taken as read while it does not
  let member = null
  const card = String(input.loyaltyId ?? '').trim()
  if (card) {
    member = memberOf(state, card)
    const loyaltyUp = state.backends?.loyalty?.up !== false
    if (loyaltyUp && !member) return refuse(state, `${card} is not a loyalty card we know.`)
    if (member?.frozen) return refuse(state, `The loyalty account of ${member.name} is frozen. Take the card off the sale.`)
  }
  const loyaltyId = member?.id ?? (card ? card.toUpperCase().replace(/^LM-/, '') : null)
  // the payment; in an exchange the goods that came back pay first (input.credit, from exchange) and the rest is due
  const credit = cents(Math.min(Math.max(0, Number(input.credit?.amount ?? 0)), t.total))
  const due = cents(t.total - credit)
  const method = due === 0 && credit > 0 ? 'exchange' : input.payment?.method
  let payment
  if (method === 'exchange') {
    payment = { method, tendered: 0, change: 0, auth: null, standIn: false }
  } else if (method === 'cash') {
    const tendered = cents(input.payment.tendered ?? due)
    if (!Number.isFinite(tendered) || tendered < due) return refuse(state, `Cash given (${money(tendered)}) is less than the ${credit ? 'difference' : 'total'} ${money(due)}.`)
    payment = { method, tendered, change: cents(tendered - due), auth: null, standIn: false }
  } else if (method === 'card') {
    if (state.backends?.psp?.up === false) {
      if (due > FLOOR_LIMIT) return refuse(state, `The card network does not answer and ${money(due)} is over the offline floor limit of ${money(FLOOR_LIMIT)}. Ask for cash or another card later.`)
      payment = { method, tendered: due, change: 0, auth: 'Y1', standIn: true }
    } else {
      const declined = paymentDeclineIn(sor)
      if (declined) return refuse(state, `${declined.out.message}. Ask for another card or cash.`)
      payment = { method, tendered: due, change: 0, auth: `A${hex(`${state.clock}:${t.total}:${cashier}`).slice(0, 6).toUpperCase()}`, standIn: false }
    }
  } else return refuse(state, 'Choose cash or card.')
  if (credit > 0) Object.assign(payment, { credit, from: input.credit.from ?? null })

  const run = begin(state)
  const pos = posOf(run.s)
  const n = (pos.seq[store.id] = (pos.seq[store.id] ?? 0) + 1)
  const id = `P${store.id.slice(2)}-${pad(n, 5)}`
  const receipt = {
    id,
    store: store.id,
    till: String(input.till ?? 'T01'),
    cashier,
    t: run.s.clock,
    cid: `${hex(`${id}:${run.s.clock}`)}-p0s1-11f1`,
    lines,
    ...t,
    payment,
    loyaltyId,
    points: member || loyaltyId ? pointsFor(member, t.total) : 0,
    pending: ['posdb', 'sap', ...(loyaltyId ? ['loyalty'] : [])],
    status: 'QUEUED',
    tries: 0,
    lastError: null,
    z: null,
  }
  pos.receipts.push(receipt)
  // the queue goes first, in order: a new sale never overtakes one the server has not booked yet
  const before = drain(run, store.id)
  const rc = posOf(run.s).receipts.find((x) => x.id === id)
  if (before.blocked && before.blocked.id !== id) {
    rc.lastError = `queued behind ${before.blocked.id}: ${before.blocked.lastError}`
    run.hop(`Till ${store.id}/${rc.till}`, STORE_APP, `${id} queued behind ${before.blocked.id}`, false, rc.cid)
  }
  trim(posOf(run.s))
  const offline = rc.pending.includes('posdb')
  const summary = offline
    ? `Sale ${id} done offline: ${money(rc.total)} ${payment.method}${payment.standIn ? ' (card approved offline)' : ''}. Kept in the till queue (${queueOf(run.s, store.id).length} waiting): ${rc.lastError}.`
    : `Sale ${id}: ${money(rc.total)} ${payment.method}${payment.change ? `, change ${money(payment.change)}` : ''}.${before.sent.filter((x) => x !== id).length ? ` Sent ${before.sent.filter((x) => x !== id).length} queued sale(s) too.` : ''}${rc.pending.length ? ` Waiting for ${pendingText(rc.pending)}.` : ''}`
  return finish(run, { ok: true, receipt: structuredClone(rc), offline, summary, cid: rc.cid, synced: before.sent.filter((x) => x !== id) })
}

function trim(pos) {
  const closed = pos.receipts.filter((r) => r.z !== null)
  if (closed.length > KEEP_CLOSED) {
    const drop = new Set(closed.slice(0, closed.length - KEEP_CLOSED))
    pos.receipts = pos.receipts.filter((r) => !drop.has(r))
  }
}

// Sends the queue of a store (or of every store) now. -> { state, ok, synced: [id], left, summary, hops }
export function syncQueue(state, { store } = {}) {
  const waiting = queueOf(state, store)
  if (!waiting.length) return { state, ok: true, synced: [], left: 0, summary: 'Nothing waits in the queue.', hops: [] }
  const run = begin(state)
  const r = drain(run, store)
  const left = queueOf(run.s, store).length
  const summary = r.blocked ? `${r.sent.length} sent, ${left} still waiting: ${r.blocked.lastError}.` : `${r.sent.length} queued sale(s) sent${left ? `, ${left} still waiting for SAP or loyalty` : ''}.`
  return finish(run, { ok: true, synced: r.sent, left, summary })
}

// The outbox of the store server: sales booked in the POS database whose SAP posting or loyalty points failed. The
// till's own queue (not booked yet) waits for the till; these store-ops-prc-api retries by itself every 5 practice
// minutes while it runs, with the receipt's correlation ID, so they complete once SAP or loyalty answer again, once each.
const serverPending = (state) => (state.pos?.receipts ?? []).filter((r) => r.pending?.length && !r.pending.includes('posdb'))
export function retryPostings(state) {
  const ids = serverPending(state).map((r) => r.id)
  if (!ids.length) return { state, ok: true, done: [], left: 0 }
  const run = begin(state)
  const done = []
  for (const id of ids) {
    const rc = structuredClone(posOf(run.s).receipts.find((r) => r.id === id))
    post(run, rc)
    posOf(run.s).receipts = posOf(run.s).receipts.map((r) => (r.id === id ? rc : r))
    if (!rc.pending.length) done.push(id)
  }
  return finish(run, { ok: true, done, left: serverPending(run.s).length })
}
registerDailyJob({ id: 'store-postings-retry', app: STORE_APP, env: ENV, at: 0, every: 5 * MINUTE, when: (s) => serverPending(s).length > 0, run: (s) => retryPostings(s).state })

// ---------- returns ----------

// What a receipt (P14-00002) or a delivered online order (O-2001) still lets come back, line by line: bought, returned
// already and left, with what was paid for the line after the promotion. -> { receipt, lines } | { online, order, due,
// lines } | { error }
export function returnableOf(state, id) {
  const key = String(id ?? '').trim().toUpperCase()
  if (!key) return { error: 'Scan the receipt or key its number.' }
  const receipts = state.pos?.receipts ?? []
  if (/^O-\d+$/.test(key)) {
    const order = (state.shop?.orders ?? []).find((o) => o.orderId === key)
    if (!order) return { error: `There is no online order ${key}.` }
    if (order.status !== 'DELIVERED') return { error: `Online order ${key} is ${String(order.status).toLowerCase()}: only a delivered order is returned at the store.` }
    // the customer paid the items after the order's discount; the delivery charge does not come back with an item
    const ratio = order.subtotal > 0 ? (order.subtotal - (order.discount ?? 0)) / order.subtotal : 1
    const back = receipts.filter((r) => r.kind === 'online-return' && r.of === key).flatMap((r) => r.lines)
    const lines = order.items.map((i, n) => {
      const returned = back.filter((x) => x.n === n).reduce((k, x) => k + x.qty, 0)
      return { n, sku: i.sku, name: i.name.replace(/^Brightmart /, ''), qty: i.qty, amount: cents(i.price * i.qty * ratio), returned, refunded: 0, left: i.qty - returned }
    })
    return { online: true, order, due: refundDueIn(sorOf(state), order), lines }
  }
  const receipt = receipts.find((r) => r.id === key)
  if (!receipt) return { error: `There is no receipt ${key} on the tills. Without the receipt a supervisor approves the return.` }
  if (receipt.kind) return { error: `${key} is a return, not a sale.` }
  const back = receipts.filter((r) => r.kind === 'return' && r.of === key).flatMap((r) => r.lines)
  const lines = receipt.lines
    .map((l, n) => ({ l, n }))
    .filter((x) => !x.l.void)
    .map(({ l, n }) => {
      const mine = back.filter((x) => x.n === n)
      const returned = mine.reduce((k, x) => k + x.qty, 0)
      return { n, sku: l.sku, name: l.name, qty: l.qty, unit: l.unit, amount: l.amount, promo: l.promo ?? null, returned, refunded: cents(mine.reduce((k, x) => k + x.amount, 0)), left: l.qty - returned }
    })
  return { receipt, lines }
}

// The returned lines of a return: each asked line { sku, qty, reason, n? } against what is left on the sale. A line
// refunds its share of what was paid; the last units of a line refund what is left of it, so the parts add up.
function returnLines(state, info, asked) {
  const left = new Map((info.lines ?? []).map((l) => [l.n, l.left]))
  const out = []
  for (const a of asked ?? []) {
    const qty = Number(a?.qty ?? 1)
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) throw new Error(`A quantity to return is 1 to ${MAX_QTY}.`)
    const reason = reasonOf(a.reason)
    if (!info.lines) {
      // without a receipt: the current price of the item
      const item = itemOf(state, a.sku)
      if (!item) throw new Error(`${a?.sku} is not an item of the store.`)
      out.push({ sku: item.sku, name: item.name, qty, list: item.list, unit: item.price, amount: cents(item.price * qty), saving: 0, override: null, void: false, n: null, reason: reason.id, damaged: Boolean(reason.damaged) })
      continue
    }
    const line = info.lines.find((l) => (a.n !== undefined && a.n !== null ? l.n === Number(a.n) : l.sku === String(a.sku ?? '').toUpperCase() && left.get(l.n) > 0)) ?? info.lines.find((l) => l.sku === String(a.sku ?? '').toUpperCase())
    if (!line) throw new Error(`${a?.sku} is not on ${info.receipt?.id ?? info.order?.orderId}.`)
    const can = left.get(line.n)
    if (qty > can) throw new Error(`${line.name}: ${line.qty} bought, ${line.qty - can} returned already, so at most ${can} can come back.`)
    left.set(line.n, can - qty)
    const fresh = out.filter((x) => x.n === line.n).reduce((k, x) => k + x.amount, 0)
    const amount = can - qty === 0 ? cents(line.amount - line.refunded - fresh) : cents((line.amount * qty) / line.qty)
    out.push({ sku: line.sku, name: line.name, qty, list: line.unit ?? cents(line.amount / line.qty), unit: cents(amount / qty), amount, saving: 0, override: null, void: false, n: line.n, reason: reason.id, damaged: Boolean(reason.damaged) })
  }
  if (!out.length) throw new Error('Pick what comes back.')
  return { lines: out, everything: info.lines ? [...left.values()].every((x) => x === 0) : false }
}

// What the return refunds and to what: the original tender with the receipt (cash for a card sale only while the payment
// provider is down), store credit if the customer wants it; without a receipt cash or store credit up to the limits.
function refundOf(state, { store, original, total, credit, refund, approvedBy }) {
  const amount = cents(total - credit)
  if (amount <= 0) return { method: 'exchange', amount: 0, credit, auth: null, pending: false }
  const drawer = () => {
    const has = tillReport(state, { store }).expectedCash
    if (amount > has + 0.005) throw new Error(`The drawer holds only ${money(has)}: refund ${money(amount)} as store credit${original?.payment?.method === 'card' ? ' or to the card' : ''}.`)
  }
  if (!original) {
    if (!String(approvedBy ?? '').trim()) throw new Error('A return without a receipt needs a supervisor.')
    const method = refund === 'cash' ? 'cash' : 'credit'
    if (refund && !['cash', 'credit', 'original'].includes(refund)) throw new Error('Without a receipt the refund is cash or store credit.')
    if (total > NO_RECEIPT_LIMIT) throw new Error(`Without a receipt at most ${money(NO_RECEIPT_LIMIT)} comes back. Take fewer items or ask for the receipt.`)
    if (method === 'cash' && amount > NO_RECEIPT_CASH_LIMIT) throw new Error(`Without a receipt at most ${money(NO_RECEIPT_CASH_LIMIT)} is refunded in cash: give store credit.`)
    if (method === 'cash') drawer()
    return { method, amount, credit, auth: null, pending: false }
  }
  const tender = original.payment.method === 'card' ? 'card' : 'cash'
  const want = !refund || refund === 'original' ? tender : refund
  if (want === 'credit') return { method: 'credit', amount, credit, auth: null, pending: false }
  if (want === 'cash') {
    if (tender === 'card' && pspUp(state)) throw new Error(`${original.id} was paid by card: the refund goes back to the card (or as store credit).`)
    drawer()
    return { method: 'cash', amount, credit, auth: null, pending: false }
  }
  if (want !== 'card' && want !== 'pending') throw new Error('Choose the refund: to the card, cash or store credit.')
  if (tender !== 'card') throw new Error(`${original.id} was paid in cash: refund in cash or as store credit.`)
  if (want === 'card' && !pspUp(state)) throw new Error('The payment provider does not answer, so the card cannot be refunded now. Refund in cash or as store credit, or keep the card refund pending.')
  // never more back to the card than it paid for this sale
  const charged = cents(original.total - (original.payment.credit ?? 0))
  const before = (state.pos?.receipts ?? []).filter((r) => r.kind === 'return' && r.of === original.id && r.refund.method === 'card').reduce((k, r) => k + r.refund.amount, 0)
  if (amount > charged - before + 0.005) throw new Error(`At most ${money(charged - before)} more goes back to the card of ${original.id}: give the rest as store credit.`)
  return { method: 'card', amount, credit, auth: original.payment.auth, pending: true }
}

// returnSale(state, { store, till, cashier, of: receipt number | null, lines: [{ sku, qty, reason, n? }], refund?:
//   'original' | 'card' | 'cash' | 'credit' | 'pending', approvedBy?, credit? (internal: the part an exchange keeps) })
// -> { state, ok, receipt, offline, summary, hops, records } | { state, ok: false, summary }
export function returnSale(state, input = {}) {
  const store = storeOf(input.store)
  if (!store) return refuse(state, `${input.store} is not a Brightmart store.`)
  const cashier = String(input.cashier ?? '').trim()
  if (!cashier) return refuse(state, 'Sign in at the till first.')
  let info = { lines: null, receipt: null }
  if (input.of) {
    info = returnableOf(state, input.of)
    if (info.error) return refuse(state, info.error)
    if (info.online) return refuse(state, `${info.order.orderId} is an online order: it goes back through the returns service (onlineReturn).`)
  }
  let picked, refund
  const original = info.receipt
  try {
    picked = returnLines(state, info, input.lines)
    const total = cents(picked.lines.reduce((n, l) => n + l.amount, 0))
    refund = refundOf(state, { store: store.id, original, total, credit: cents(Math.min(total, Math.max(0, Number(input.credit ?? 0)))), refund: input.refund, approvedBy: input.approvedBy })
  } catch (e) {
    return refuse(state, e.message)
  }
  const { lines, everything } = picked
  const total = cents(lines.reduce((n, l) => n + l.amount, 0))
  // the points this part of the sale earned go back; the last return of a sale takes back what is left of them
  let points = 0
  if (original?.loyaltyId && original.points > 0) {
    const taken = -(state.pos?.receipts ?? []).filter((r) => r.kind === 'return' && r.of === original.id).reduce((n, r) => n + (r.points ?? 0), 0)
    const rest = original.points - taken
    points = -(everything ? rest : Math.min(rest, Math.floor((original.points * total) / original.total)))
  }
  const loyaltyId = original?.loyaltyId ?? null

  const run = begin(state)
  const pos = posOf(run.s)
  const n = (pos.seq[store.id] = (pos.seq[store.id] ?? 0) + 1)
  const id = `P${store.id.slice(2)}-${pad(n, 5)}`
  const { pending: cardLater, ...rest } = refund
  const receipt = {
    id,
    kind: 'return',
    of: original?.id ?? null,
    store: store.id,
    till: String(input.till ?? 'T01'),
    cashier,
    t: run.s.clock,
    cid: `${hex(`${id}:${run.s.clock}`)}-p0r1-11f1`,
    lines,
    subtotal: total,
    savings: 0,
    total,
    items: lines.reduce((k, l) => k + l.qty, 0),
    refund: { ...rest, refundId: null, creditId: null },
    approvedBy: original ? null : String(input.approvedBy).trim(),
    loyaltyId,
    points,
    pending: [...(cardLater ? ['psp'] : []), 'posdb', 'sap', ...(points ? ['loyalty'] : [])],
    status: 'QUEUED',
    tries: 0,
    lastError: null,
    z: null,
  }
  const T = `Till ${store.id}/${receipt.till}`
  if (refund.method === 'credit') {
    // store credit is a voucher of the store: printed on the return receipt, owed by Brightmart (SAP account 290000)
    const cn = (pos.seq[`${store.id}:credit`] = (pos.seq[`${store.id}:credit`] ?? 0) + 1)
    receipt.refund.creditId = `SC${store.id.slice(2)}-${pad(cn, 5)}`
    pos.credits.push({ id: receipt.refund.creditId, store: store.id, amount: refund.amount, from: id, t: run.s.clock, by: cashier })
    run.hop(T, 'Store credit', `Voucher ${receipt.refund.creditId} of ${money(refund.amount)} for return ${id}`, true, receipt.cid)
  }
  pos.receipts.push(receipt)
  // the card refund is made now, while the customer is at the till; the booking follows the queue like a sale
  if (receipt.pending.includes('psp')) refundCard(run, receipt)
  const before = drain(run, store.id)
  const rc = posOf(run.s).receipts.find((x) => x.id === id)
  if (before.blocked && before.blocked.id !== id) {
    rc.lastError = `queued behind ${before.blocked.id}: ${before.blocked.lastError}`
    run.hop(T, STORE_APP, `${id} queued behind ${before.blocked.id}`, false, rc.cid)
  }
  trim(posOf(run.s))
  const offline = rc.pending.includes('posdb')
  const how = { card: `to the card${rc.pending.includes('psp') ? ' (pending: the payment provider does not answer)' : ` (${rc.refund.refundId})`}`, cash: 'in cash', credit: `as store credit ${rc.refund.creditId}`, exchange: 'against the new items' }[rc.refund.method]
  const parts = [rc.refund.credit > 0 && `${money(rc.refund.credit)} against the new items`, rc.refund.amount > 0 && `${money(rc.refund.amount)} ${how}`].filter(Boolean).join(', ')
  const summary = `Return ${id}${rc.of ? ` of ${rc.of}` : ' without receipt'}, ${money(rc.total)}: ${parts}.${offline ? ` Kept in the till queue: ${rc.lastError}.` : rc.pending.length ? ` Waiting for ${pendingText(rc.pending)}.` : ''}`
  return finish(run, { ok: true, receipt: structuredClone(rc), offline, summary, cid: rc.cid })
}

// exchange(state, { store, till, cashier, of, returnLines, refund?, approvedBy?, lines, payment?, loyaltyId? })
// A return and a new sale in one basket. The goods that come back pay for the new ones; the customer pays the rest
// (payment), or gets what is over back to the tender of the return (refund). Both receipts or neither.
export function exchange(state, input = {}) {
  let priced
  try {
    priced = totalsOf(priceLines(state, input.lines))
  } catch (e) {
    return refuse(state, e.message)
  }
  if (!priced.items) return refuse(state, 'Scan the new items of the exchange.')
  const back = returnSale(state, { ...input, lines: input.returnLines, credit: priced.total })
  if (!back.ok) return back
  const credit = cents(Math.min(back.receipt.total, priced.total))
  const sold = sale(back.state, { ...input, loyaltyId: input.loyaltyId ?? back.receipt.loyaltyId, credit: { amount: credit, from: back.receipt.id } })
  if (!sold.ok) return refuse(state, sold.summary)
  const due = cents(priced.total - credit)
  const summary = `Exchange: return ${back.receipt.id} ${money(back.receipt.total)}, sale ${sold.receipt.id} ${money(sold.receipt.total)}. ${due > 0 ? `The customer paid ${money(due)} ${sold.receipt.payment.method}.` : back.receipt.refund.amount > 0 ? `${money(back.receipt.refund.amount)} back ${back.receipt.refund.method === 'card' ? 'to the card' : back.receipt.refund.method === 'credit' ? 'as store credit' : 'in cash'}.` : 'Nothing to pay.'}`
  return { ...sold, receipt: back.receipt, sale: sold.receipt, hops: [...back.hops, ...sold.hops], records: [...back.records, ...sold.records], offline: back.offline || sold.offline, summary }
}

// An online order brought back to the store: the till takes the items and hands over to returns-prc-api, as the store
// tablet's 'Take a return' does (refund to the card of the order, capped at what is left of it, mail, finance queue).
// The till keeps a note of it in its journal, outside the drawer and the takings.
export function onlineReturn(state, { store, till = 'T01', cashier, orderId, lines: asked } = {}) {
  if (!storeOf(store)) return refuse(state, `${store} is not a Brightmart store.`)
  if (!String(cashier ?? '').trim()) return refuse(state, 'Sign in at the till first.')
  const info = returnableOf(state, orderId)
  if (info.error) return refuse(state, info.error)
  if (!info.online) return refuse(state, `${orderId} is not an online order.`)
  let lines
  try {
    lines = returnLines(state, info, asked).lines
  } catch (e) {
    return refuse(state, e.message)
  }
  const amount = cents(Math.min(info.due, lines.reduce((n, l) => n + l.amount, 0)))
  if (amount <= 0) return refuse(state, `Nothing is left to refund on ${info.order.orderId}.`)
  const word = { damaged: 'damaged', expired: 'damaged', 'wrong-item': 'wrong item', unwanted: 'not wanted' }[lines[0].reason]
  const r = operationOf('store-return').run(state, { orderId: info.order.orderId, customerId: info.order.customerId, amount, reason: word })
  if (!r.ok) return { ...refuse(state, r.summary), hops: r.hops }
  const s = r.state
  s.pos = structuredClone(s.pos ?? {})
  const pos = posOf(s)
  const n = (pos.seq[store] = (pos.seq[store] ?? 0) + 1)
  const id = `P${store.slice(2)}-${pad(n, 5)}`
  const receipt = { id, kind: 'online-return', of: info.order.orderId, store, till, cashier: String(cashier).trim(), t: s.clock, cid: r.hops?.[0]?.cid ?? `${hex(`${id}:${s.clock}`)}-p0r2-11f1`, lines, subtotal: amount, savings: 0, total: amount, items: lines.reduce((k, l) => k + l.qty, 0), refund: { method: 'card', amount, credit: 0, auth: null, refundId: null, creditId: null, via: 'returns-prc-api' }, loyaltyId: null, points: 0, pending: [], status: 'POSTED', tries: 1, lastError: null, z: null, note: r.summary }
  pos.receipts.push(receipt)
  return { state: s, ok: true, receipt, offline: false, summary: `Online order ${info.order.orderId}: ${r.summary}`, hops: r.hops, records: r.records }
}
// What a return would refund, for the screen while the cashier picks: -> { lines, total } | { error }
export function quoteReturn(state, of, asked) {
  const info = of ? returnableOf(state, of) : { lines: null, receipt: null }
  if (info.error) return { error: info.error }
  try {
    const { lines } = returnLines(state, info, asked)
    return { lines, total: cents(lines.reduce((n, l) => n + l.amount, 0)) }
  } catch (e) {
    return { error: e.message }
  }
}
export const creditsOf = (state, store) => (state.pos?.credits ?? []).filter((x) => !store || x.store === store)

// ---------- voids and suspended sales: the till's own journal ----------

// A whole basket voided before payment. Counted on the X and Z reports.
export function voidSale(state, { store, cashier, lines = [], by = null, reason = 'Customer changed their mind' }) {
  if (!storeOf(store)) return refuse(state, `${store} is not a Brightmart store.`)
  let priced
  try {
    priced = priceLines(state, lines)
  } catch (e) {
    return refuse(state, e.message)
  }
  const s = deepClone(state)
  posOf(s).voids.push({ store, cashier, by, reason, t: s.clock, kind: 'sale', items: totalsOf(priced).items, amount: totalsOf(priced).total, z: null })
  return { state: s, ok: true, summary: 'Sale voided.' }
}

// Parks a basket so the till can serve the next customer; any till of the store can resume it.
export function suspendSale(state, { store, cashier, lines = [], loyaltyId = null, label = '' }) {
  if (!lines.length) return refuse(state, 'There is nothing to suspend.')
  const s = deepClone(state)
  const pos = posOf(s)
  const n = (pos.seq[`${store}:suspend`] = (pos.seq[`${store}:suspend`] ?? 0) + 1)
  const id = `S${String(store).slice(2)}-${pad(n, 3)}`
  pos.suspended.push({ id, store, cashier, t: s.clock, lines: lines.map((l) => ({ ...l })), loyaltyId, label: String(label ?? '').trim().slice(0, 40) })
  return { state: s, ok: true, id, summary: `Sale suspended as ${id}.` }
}
export const suspendedOf = (state, store) => (state.pos?.suspended ?? []).filter((x) => !store || x.store === store)
export function resumeSale(state, id) {
  const basket = (state.pos?.suspended ?? []).find((x) => x.id === id)
  if (!basket) return refuse(state, `There is no suspended sale ${id}.`)
  const s = deepClone(state)
  s.pos.suspended = s.pos.suspended.filter((x) => x.id !== id)
  return { state: s, ok: true, basket, summary: `Sale ${id} resumed.` }
}

// ---------- X and Z reports ----------

// The X report of a store: everything since the last Z. Pure, closes nothing.
export function tillReport(state, { store, float, counted } = {}) {
  const till = state.pos?.tills?.[store] ?? {}
  const all = (state.pos?.receipts ?? []).filter((r) => r.store === store && r.z === null)
  // the till's own documents: sales and returns; an online order returned at the till is refunded by returns-prc-api
  const own = all.filter((r) => r.kind !== 'online-return')
  const receipts = own.filter((r) => !r.kind)
  const back = own.filter((r) => r.kind === 'return')
  const online = all.filter((r) => r.kind === 'online-return')
  const voids = (state.pos?.voids ?? []).filter((v) => v.store === store && v.z === null)
  const sum = (list, f) => cents(list.reduce((n, x) => n + f(x), 0))
  const byTender = (m) => receipts.filter((r) => r.payment.method === m)
  // what the tender took: an exchange's sale is paid in part by the goods that came back
  const cash = sum(byTender('cash'), (r) => r.total - (r.payment.credit ?? 0))
  const card = sum(byTender('card'), (r) => r.total - (r.payment.credit ?? 0))
  const refunded = (m) => sum(back.filter((r) => r.refund.method === m), (r) => r.refund.amount)
  const returns = {
    count: back.length,
    items: back.reduce((n, r) => n + r.items, 0),
    amount: sum(back, (r) => r.total),
    cash: refunded('cash'),
    card: refunded('card'),
    cardPending: sum(back.filter((r) => r.pending.includes('psp')), (r) => r.refund.amount),
    credit: refunded('credit'),
    exchange: sum(back, (r) => r.refund.credit ?? 0),
    exchanges: back.filter((r) => r.refund.credit > 0).length,
    noReceipt: back.filter((r) => !r.of).length,
    damaged: back.flatMap((r) => r.lines).filter((l) => l.damaged).reduce((n, l) => n + l.qty, 0),
    points: back.reduce((n, r) => n + (r.points ?? 0), 0),
    online: online.length,
    onlineAmount: sum(online, (r) => r.total),
  }
  const lines = receipts.flatMap((r) => r.lines)
  const overrides = lines.filter((l) => !l.void && l.override)
  const opening = Number.isFinite(Number(float)) && float !== '' && float !== null && float !== undefined ? cents(float) : (till.float ?? DEFAULT_FLOAT)
  const expectedCash = cents(opening + cash - returns.cash)
  const hasCount = counted !== undefined && counted !== null && counted !== '' && Number.isFinite(Number(counted))
  // what the POS database holds of these receipts and returns
  const booked = rowsOf(state, 'dbo.pos_sales')?.filter((x) => receipts.some((r) => r.id === x.receipt_id)) ?? []
  const bookedBack = rowsOf(state, 'dbo.pos_returns')?.filter((x) => back.some((r) => r.id === x.return_id)) ?? []
  return {
    store,
    z: (till.z ?? 0) + 1,
    from: all[0]?.t ?? till.closedAt ?? null,
    to: state.clock,
    tickets: receipts.length,
    items: receipts.reduce((n, r) => n + r.items, 0),
    gross: sum(receipts, (r) => r.subtotal),
    savings: sum(receipts, (r) => r.savings),
    sales: sum(receipts, (r) => r.total),
    // net takings: the sales less what the till's returns gave back
    net: cents(sum(receipts, (r) => r.total) - returns.amount),
    returns,
    tenders: { cash, card, cashCount: byTender('cash').length, cardCount: byTender('card').length, standIn: byTender('card').filter((r) => r.payment.standIn).length },
    overrides: { count: overrides.length, amount: sum(overrides, (l) => (l.override.from - l.override.to) * l.qty) },
    voidedLines: lines.filter((l) => l.void).length,
    voidedLinesAmount: sum(lines.filter((l) => l.void), (l) => l.amount),
    voidedSales: voids.length,
    voidedSalesAmount: sum(voids, (v) => v.amount),
    loyaltyPoints: receipts.reduce((n, r) => n + (r.points ?? 0), 0),
    float: opening,
    expectedCash,
    counted: hasCount ? cents(counted) : null,
    overShort: hasCount ? cents(Number(counted) - expectedCash) : null,
    queued: own.filter((r) => r.pending.includes('posdb')).length,
    pendingSap: own.filter((r) => r.pending.includes('sap')).length,
    pendingLoyalty: own.filter((r) => r.pending.includes('loyalty')).length,
    posdb: { tickets: booked.length, returns: bookedBack.length, revenue: cents(booked.reduce((n, x) => n + Number(x.total), 0) - bookedBack.reduce((n, x) => n + Number(x.total), 0)) },
    receipts: own.map((r) => r.id),
    cashiers: [...new Set(own.map((r) => r.cashier))],
  }
}

// tillClose(state, { store, cashier, counted, float, force }) -> { state, ok, report, summary, hops }
// The Z report: the queue is sent first; with sales still queued the till does not close unless forced (a supervisor
// decision: the reconciliation then shows what the POS database is missing). counted: the cash counted in the drawer,
// blind, before the till shows what it expects.
export function tillClose(state, { store, cashier, counted, float, force = false } = {}) {
  if (!storeOf(store)) return refuse(state, `${store} is not a Brightmart store.`)
  if (!String(cashier ?? '').trim()) return refuse(state, 'Sign in at the till first.')
  if (counted === undefined || counted === null || counted === '' || !(Number(counted) >= 0)) return refuse(state, 'Count the cash in the drawer and enter the amount.')
  let s = state
  const hops = []
  if (queueOf(s, store).length) {
    const sync = syncQueue(s, { store })
    s = sync.state
    hops.push(...sync.hops)
  }
  const report = tillReport(s, { store, float, counted })
  if (report.queued && !force) return { ...refuse(state, `${report.queued} sale(s) are still queued on the till: the store server cannot take them (${queueOf(s, store).find((r) => r.pending.includes('posdb'))?.lastError}). Bring the server back and sync, or close anyway with a supervisor.`), report }
  // the close-the-till operation of the store tablet, with the figures of this Z
  let closeTill = null
  if (report.tickets > 0) {
    const op = operationOf('close-till')
    // the daily sales export takes the net takings; a day where the refunds were more than the sales exports nothing
    closeTill = op.run(s, { storeId: store, tickets: report.tickets, revenue: Math.max(0, report.net) })
    s = closeTill.state
    hops.push(...closeTill.hops)
  }
  const reconciliation = {
    till: { tickets: report.tickets, returns: report.returns.count, revenue: report.net },
    posdb: report.posdb,
    closeTill: closeTill ? { ok: closeTill.ok, summary: closeTill.summary } : { ok: true, summary: 'No sales: nothing to export.' },
    missing: report.receipts.filter((id) => !(rowsOf(s, 'dbo.pos_sales') ?? []).some((x) => x.receipt_id === id) && !(rowsOf(s, 'dbo.pos_returns') ?? []).some((x) => x.return_id === id)),
  }
  reconciliation.match = reconciliation.missing.length === 0 && report.posdb.tickets === report.tickets && report.posdb.returns === report.returns.count && Math.abs(report.posdb.revenue - report.net) < 0.005 && reconciliation.closeTill.ok
  const final = { ...report, closedBy: String(cashier).trim(), closedAt: s.clock, forced: Boolean(force && report.queued), reconciliation }
  const next = deepClone(s)
  const pos = posOf(next)
  for (const r of pos.receipts) if (r.store === store && r.z === null) r.z = final.z
  for (const v of pos.voids) if (v.store === store && v.z === null) v.z = final.z
  pos.voids = pos.voids.filter((v) => v.z === null || v.z >= final.z - 3)
  pos.tills[store] = { ...pos.tills[store], z: final.z, closedAt: next.clock, float: report.float }
  pos.zReports.push(final)
  if (pos.zReports.length > KEEP_Z) pos.zReports = pos.zReports.slice(-KEEP_Z)
  trim(pos)
  const app = appNamed(next, STORE_APP, ENV)
  if (app?.status === 'Running') {
    const cid = `${hex(`Z:${store}:${final.z}:${next.clock}`)}-p0s9-11f1`
    app.logs.push({ t: next.clock, level: reconciliation.match ? 'INFO' : 'WARN', text: `event:${cid} Z report ${final.z} of ${store}: ${final.tickets} receipts, ${final.returns.count} returns (${money(final.returns.amount)}), net ${money(final.net)} (cash ${money(final.tenders.cash)}, card ${money(final.tenders.card)}), drawer over/short ${money(final.overShort)}. POS database ${final.posdb.tickets} receipts, ${money(final.posdb.revenue)}${reconciliation.match ? ', reconciled' : `, ${reconciliation.missing.length} receipt(s) missing`}`, logger: LOGGER, config: app.config, pod: replicaName(app) })
    if (app.logs.length > 120) app.logs = app.logs.slice(-120)
  }
  const summary = `Z ${final.z} of ${store}: ${final.tickets} receipts${final.returns.count ? `, ${final.returns.count} returns` : ''}, net ${money(final.net)}. Drawer ${final.overShort === 0 ? 'balanced' : final.overShort > 0 ? `over by ${money(final.overShort)}` : `short by ${money(-final.overShort)}`}. ${reconciliation.match ? 'The POS database agrees.' : `The POS database is missing ${reconciliation.missing.length} receipt(s).`}`
  return { state: next, ok: true, report: final, summary, hops }
}
export const zReportsOf = (state, store) => (state.pos?.zReports ?? []).filter((z) => !store || z.store === store)
export const receiptsOf = (state, store) => (state.pos?.receipts ?? []).filter((r) => !store || r.store === store)
