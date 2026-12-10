// The work of the warehouse handheld, read from and posted to the real Brightmart systems: the warehouse management
// system (brightmart-sor.js) for waves, picks, packing, shipping and counts, and the stock control of SAP
// (brightmart-control.js) for goods receipts and adjustments. Pure: every action takes the state and returns
// { state, ok, message }, a refused action the state it was given.
//
// What only the handheld knows (putaway tasks of received pallets, when each location was last counted) is kept in
// state.handheld = { putaway: [task], counts: { [sku]: { t, by, qty, delta } }, seq }, so every tab sees it too.
import * as sor from '../../lab/brightmart-sor.js'
import * as control from '../../lab/brightmart-control.js'
import { advance, appNamed, MINUTE, replicaName } from '../../lab/platform.js'

const ENV = 'Sandbox'
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
export const RECEIVING_DOOR = 'RCV-01'
export const PACK_STATION = 'PACK-01'

// ---------- scanning ----------

// A label read by the scanner or typed: prefixes the labels print ("LOC B-01-1", "SKU:H-100") are dropped
export const norm = (code) =>
  String(code ?? '')
    .trim()
    .toUpperCase()
    .replace(/^(LOC|SKU|PO|LPN|ORD|DOOR)[:\s]+/, '')
    .replace(/\s+/g, '')
export const same = (a, b) => norm(a) !== '' && norm(a) === norm(b)

const handheldOf = (state) => ({ putaway: [], counts: {}, seq: 0, ...state.handheld })
const withHandheld = (state, fn) => ({ ...state, handheld: fn(handheldOf(state)) })
const fail = (state, message) => ({ state, ok: false, message })

// ---------- pick ----------

const oldestFirst = (orders) => [...orders].reverse()

// Every open pick line of the released waves, express orders first, then in wave order and walking order (by bin)
export function pickWork(state) {
  const orders = oldestFirst(sor.wmsOrders(state))
  const express = new Set(sor.omsOrders(state).filter((o) => o.priority).map((o) => o.orderId))
  const active = orders.filter((o) => o.stage === 'picking' && o.status === 'PICKING')
  const open = active.filter((o) => !o.hold).sort((a, b) => Number(express.has(b.orderId)) - Number(express.has(a.orderId)))
  const tasks = open.flatMap((o) =>
    o.lines
      .map((l, i) => ({ orderId: o.orderId, wave: o.wave, sku: l.sku, name: l.name, qty: l.qty, bin: l.bin, lineNo: i + 1, lines: o.lines.length, express: express.has(o.orderId), substitutedFor: l.substitutedFor ?? null }))
      .filter((t) => !o.picked.includes(t.sku)),
  )
  const waiting = orders.filter((o) => o.stage === 'to do' && !o.hold && o.status === 'CONFIRMED')
  const planned = sor.wmsWaves(state).filter((w) => w.status === 'PLANNED')
  return { tasks, orders: open.length, held: active.length - open.length, waiting, planned }
}

export const pickTask = (state, orderId, sku) => pickWork(state).tasks.find((t) => t.orderId === orderId && t.sku === sku) ?? null

// The supervisor's job on the floor: plan a wave of the waiting orders (or take the planned one) and release it
export function releaseWork(state) {
  const { waiting, planned } = pickWork(state)
  let s = state
  let waveId = planned.at(-1)?.id
  if (!waveId) {
    if (!waiting.length) return fail(state, 'No orders are waiting to be picked.')
    const made = sor.createWave(s, waiting.map((o) => o.orderId))
    if (!made.ok) return made
    s = made.state
    waveId = sor.wmsWaves(s)[0].id
  }
  // a refused release keeps the planned wave: the state it was given
  return sor.releaseWave(s, waveId)
}

export const confirmPick = (state, orderId, sku) => sor.confirmPick(state, orderId, sku)

// A line not found on the shelf goes to order management (refund or substitute). When the lines left are all picked,
// the order is closed for picking too.
export function shortPick(state, orderId, sku) {
  const r = sor.shortPick(state, orderId, sku)
  if (!r.ok) return r
  const o = sor.wmsOrders(r.state).find((x) => x.orderId === orderId)
  if (o && o.stage === 'picking' && o.status === 'PICKING' && o.items.length && o.items.every((i) => o.picked.includes(i.sku))) {
    const done = sor.confirmPick(r.state, orderId)
    if (done.ok) return { ...done, message: `${r.message} ${done.message}` }
  }
  return r
}

export const orderState = (state, orderId) => sor.wmsOrders(state).find((o) => o.orderId === orderId) ?? null

// ---------- pack and load ----------

export const dockOf = (order) => (order?.fulfilment === 'pickup' || order?.fulfilment === 'curbside' ? 'DOCK-03' : order?.fulfilment === 'ship' ? 'DOCK-02' : 'DOCK-01')
export const carrierOf = (order) => control.carrierOf?.(order) ?? 'Carrier'
export const packQueue = (state) => oldestFirst(sor.wmsOrders(state)).filter((o) => o.stage === 'picked' && !o.hold)
export const loadQueue = (state) => oldestFirst(sor.wmsOrders(state)).filter((o) => o.stage === 'packed' && !o.hold)
// a guess the packer can overwrite: half a kilo an item and the carton
export const weightGuess = (order) => Math.round(((order?.items ?? []).reduce((n, i) => n + (Number(i.qty) || 0) * 0.5, 0) + 0.3) * 10) / 10
export const packOrder = (state, orderId, cartons, weight) => sor.packOrder(state, orderId, cartons, weight)
export const shipOrder = (state, orderId) => sor.shipOrder(state, orderId)

// ---------- receive and putaway ----------

export function receiveQueue(state) {
  return control.openPurchaseOrders(state).map((po) => ({
    ...po,
    vendor: state.sap?.pos?.[po.id]?.vendor || 'Supplier',
    items: po.items.map((i) => ({ ...i, name: productName(state, i.sku), bin: sor.binOf(i.sku) })),
  }))
}

const hasNotice = (line) => line.asnQty !== null && line.asnQty !== undefined

// What this truck should bring of a line: what the shipping notice announced and is not received yet, or without a
// notice what is still open on the purchase order (line.qty: ordered or confirmed, less what was received before)
export const expectedQty = (line) => (hasNotice(line) ? line.asnQty : line.qty)

// The check at the door, the same for the screen and the booking. kind: 'over' (refused, nothing is booked), 'short'
// (booked after a confirmation; the rest stays open on the purchase order) or 'exact'
export function receiptCheck(line, poId, n) {
  const open = line.qty
  if (hasNotice(line)) {
    const asn = line.asnQty
    if (!asn && n > 0) return { kind: 'over', message: `No shipping notice announces more ${line.sku} for ${poId}. Refuse the pallet or ask the supplier for a notice.` }
    if (n > asn) return { kind: 'over', message: `Over receipt: ${n} but the shipping notice says ${asn}. Refuse the extra ${n - asn} or ask the buyer.` }
    if (n < asn) return { kind: 'short', message: `Short against the notice: ${asn} expected, ${n} received. The rest stays open on the purchase order.` }
    return { kind: 'exact', message: '' }
  }
  if (n > open) return { kind: 'over', message: `Over receipt: ${n} but purchase order ${poId} has ${open} of ${line.sku} still open. Refuse the extra ${n - open} or ask the buyer.` }
  if (n < open) return { kind: 'short', message: `Short against the order: ${open} open, ${n} received. The rest stays open on the purchase order.` }
  return { kind: 'exact', message: '' }
}

export function receive(state, { poId, sku, qty, user }) {
  const po = receiveQueue(state).find((p) => p.id === poId)
  if (!po) return fail(state, `Purchase order ${poId} is not open.`)
  const line = po.items.find((i) => i.sku === sku)
  if (!line) return fail(state, `${sku} is not on purchase order ${poId}.`)
  const n = Number(qty)
  if (!Number.isInteger(n) || n < 1) return fail(state, 'Enter the quantity received, 1 or more.')
  // a pallet with more than the notice (or, without one, the purchase order) says is refused at the door
  const check = receiptCheck(line, poId, n)
  if (check.kind === 'over') return fail(state, check.message)
  const r = control.receiveGoods(state, { sku, qty: n, poId, note: user ? `received by ${user}` : '' })
  if (!r.ok) return r
  let lpn = ''
  const next = withHandheld(r.state, (h) => {
    const seq = h.seq + 1
    lpn = `LP${String(700000 + seq)}`
    const doc = r.state.shop?.movements?.[0]?.doc ?? ''
    return { ...h, seq, putaway: [...h.putaway, { lpn, sku, name: line.name, qty: n, from: RECEIVING_DOOR, to: sor.binOf(sku), poId, doc, t: r.state.clock, by: user ?? '', done: null }] }
  })
  const rest = line.qty - n
  return { state: next, ok: true, message: `${r.message} Pallet ${lpn} is waiting at ${RECEIVING_DOOR} for putaway.${rest ? ` ${rest} of ${sku} still to come on ${poId}.` : ''}` }
}

export const putawayTasks = (state) => handheldOf(state).putaway.filter((t) => !t.done)

function logLine(s, app, level, text) {
  const a = appNamed(s, app, ENV)
  if (!a || a.status !== 'Running') return false
  a.logs.push({ t: s.clock, level, text, logger: LOGGER, config: a.config, pod: replicaName(a) })
  if (a.logs.length > 120) a.logs = a.logs.slice(-120)
  return true
}

// The pallet is in its bin: the stock was already booked by the receipt, the warehouse system notes the move
export function putaway(state, { lpn, bin, user }) {
  const task = putawayTasks(state).find((t) => same(t.lpn, lpn))
  if (!task) return fail(state, `There is no open putaway for ${lpn}.`)
  if (!same(bin, task.to)) return fail(state, `Wrong location: ${norm(bin)}. Put ${task.lpn} away in ${task.to}.`)
  if (!sor.isUp(state, 'wms')) return fail(state, 'Warehouse management is stopped (see Backends in the console), so nothing was changed.')
  const s = structuredClone(state)
  const logged = logLine(s, 'warehouse-sys-api', 'INFO', `WMS putaway lpn=${task.lpn} sku=${task.sku} qty=${task.qty} from=${task.from} to=${task.to}${user ? ` user=${user}` : ''}`)
  const next = withHandheld(advance(s, MINUTE), (h) => ({ ...h, putaway: h.putaway.map((t) => (t.lpn === task.lpn ? { ...t, done: s.clock, doneBy: user ?? '' } : t)).slice(-40) }))
  return { state: next, ok: true, message: `${task.lpn} put away in ${task.to}: ${task.qty} x ${task.name}.${logged ? '' : ' (warehouse-sys-api is not running, so no log line was written.)'}` }
}

// ---------- count ----------

const productName = (state, sku) => String(sor.productView(state, sku)?.name ?? sku).replace(/^Brightmart /, '')

// Locations to count: never counted first, then the longest ago, in walking order
export function countTasks(state) {
  const counts = handheldOf(state).counts
  return sor
    .stockRows(state)
    .filter((r) => r.inSap)
    .map((r) => ({ ...r, name: String(r.name).replace(/^Brightmart /, ''), last: counts[r.sku] ?? null }))
    .sort((a, b) => (a.last?.t ?? -1) - (b.last?.t ?? -1) || a.bin.localeCompare(b.bin))
}

export function count(state, { sku, qty, user, reason = 'Cycle count' }) {
  const row = sor.stockRows(state).find((r) => r.sku === sku)
  if (!row) return fail(state, `There is no article ${sku}.`)
  const n = Number(qty)
  if (!Number.isInteger(n) || n < 0 || String(qty).trim() === '') return fail(state, 'Enter the counted quantity, 0 or more.')
  const r = sor.countStock(state, sku, n, user ? `${reason} by ${user}` : reason)
  const matches = !r.ok && n === row.onHand && row.inSap
  if (!r.ok && !matches) return r
  const base = r.ok ? r.state : state
  const next = withHandheld(base, (h) => ({ ...h, counts: { ...h.counts, [sku]: { t: base.clock, by: user ?? '', qty: n, delta: n - row.onHand } } }))
  return { state: next, ok: true, message: matches ? `${row.bin}: ${n} counted, the same as the system. No adjustment.` : r.message, delta: n - row.onHand }
}

// ---------- lookup and adjust ----------

export function lookup(state, code) {
  const c = norm(code)
  if (!c) return null
  const rows = sor.stockRows(state)
  const row = rows.find((r) => r.sku === c || r.bin === c)
  if (!row) return null
  const onOrder = control.openPurchaseOrders(state).reduce((n, po) => n + po.items.filter((i) => i.sku === row.sku).reduce((k, i) => k + i.qty, 0), 0)
  const picking = sor.wmsOrders(state).filter((o) => ['picking', 'waved', 'picked'].includes(o.stage) && o.items.some((i) => i.sku === row.sku)).map((o) => o.orderId)
  const putawayQty = putawayTasks(state).filter((t) => t.sku === row.sku).reduce((n, t) => n + t.qty, 0)
  return { ...row, name: String(row.name).replace(/^Brightmart /, ''), onOrder, picking, putawayQty, lastCount: handheldOf(state).counts[row.sku] ?? null }
}

export const ADJUST_REASONS = ['Damaged', 'Expired', 'Found stock', 'Theft or loss']
export function adjust(state, { sku, delta, reason, user }) {
  return control.adjustStock(state, { sku, delta, reason: `${reason}${user ? ` (${user}, handheld)` : ''}` })
}

export const locations = (state) => sor.stockRows(state).map((r) => ({ sku: r.sku, bin: r.bin, name: String(r.name).replace(/^Brightmart /, '') }))
export { binOf, when, money } from '../../lab/brightmart-sor.js'
