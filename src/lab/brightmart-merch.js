// Merchandise Hub: the planning core. The hub is an outside system Brightmart subscribes to: it keeps the item
// hierarchy, a financial plan per department and month, the assortment of each store, a sales forecast, and proposes
// orders and store allocations that a planner approves. Approving only marks the row; the feeds module
// (brightmart-merch-feeds.js, which imports from here and never the other way) sends it on to SAP and the stores.
// Pure: every action takes a state and returns a new one.
//
// state.merch = {
//   up,                                        false: the hub does not answer
//   items:     { sku: { sku, name, department, category, supplier, cost, price } }   what the feeds delivered
//   suppliers: { id: { id, name } },  stores: { id: { id, name } }
//   plan:      { department: { 'YYYY-MM': { salesPlan, marginPlan (0..1), openToBuy } } }   money in EUR, at cost
//   assortment:{ storeId: [sku] },  forecast: { sku: units a week }
//   proposals: [{ id, sku, qty, supplier, status: proposed|approved|rejected|sent|failed, po, note }]
//   allocations: [{ id, sku, split: { storeId: qty }, status: proposed|approved|sent }]
//   rejects:   [{ id, feed, key, reason, t, status: open|resent }],  feeds: { name: { lastRun, sent, accepted, rejected, waiting } }
//   known:     [sku] already offered to the assortment, so a delisted article stays delisted
// }
import { deepClone } from './clone.js'
import { stamp } from './platform.js'
import { availableOf } from './platform-sap.js'
import { PRODUCTS } from './platform-shop.js'

// The middle of the item hierarchy is the shop's department (the category); this is the level above it
export const DEPARTMENT_OF = { 'fruit-veg': 'Fresh', bakery: 'Fresh', 'dairy-eggs': 'Fresh', drinks: 'Grocery', pantry: 'Grocery', frozen: 'Frozen', household: 'Non-food', care: 'Non-food' }
export const MARGIN_PLAN = 0.52
const CASE = 12 // a supplier delivers whole cases
const COVER_WEEKS = 4
const MAX_PROPOSED = 12
const KEEP_PROPOSALS = 40
const KEEP_ALLOCATIONS = 20
const DAY = 86400000

export const newMerch = () => ({ up: true, items: {}, suppliers: {}, stores: {}, plan: {}, assortment: {}, forecast: {}, proposals: [], allocations: [], rejects: [], feeds: {}, known: [] })
export const monthOf = (state, t = state?.clock) => stamp(t ?? 0).slice(0, 7)
const cents = (n) => Math.round(n * 100) / 100
const productOf = (sku) => PRODUCTS.find((p) => p.sku === sku)
// the planning history of an article: what the hub expects a week before it has seen sales
const baselineOf = (sku) => Math.max(6, Math.round((productOf(sku)?.store ?? 10) * 1.2))

// ---------- what Brightmart sold, bought and holds ----------

// [{ sku, qty, amount, t }] of the web shop, the app and the till
function salesLines(state) {
  const web = (state.shop?.orders ?? []).filter((o) => o.status !== 'CANCELLED' && o.status !== 'RETURNED').flatMap((o) => (o.items ?? []).map((i) => ({ sku: i.sku, qty: Number(i.qty) || 0, amount: (Number(i.qty) || 0) * (Number(i.price) || 0), t: o.placedAt ?? 0 })))
  const till = (state.pos?.receipts ?? []).filter((r) => !r.kind).flatMap((r) => (r.lines ?? []).filter((l) => !l.void).map((l) => ({ sku: l.sku, qty: Number(l.qty) || 0, amount: Number(l.amount) || 0, t: r.t ?? 0 })))
  return [...web, ...till]
}

// the purchase order lines of SAP: { sku, open, received, t of the last receipt }
function poRows(state) {
  return Object.values(state.sap?.pos ?? {}).flatMap((po) =>
    (po.items ?? []).map((i) => {
      const ordered = Number(i.qty) || 0
      const received = Number(i.received) || 0
      const open = po.received || po.confirmation?.status === 'RJ' ? 0 : Math.max(0, ordered - received)
      return { sku: i.matnr, open, received, t: (po.receipts ?? []).filter((r) => r.sku === i.matnr).at(-1)?.t }
    }),
  )
}

// what can be sold in the distribution centre and lies on the shelf of one store
function stockOf(state, sku) {
  const dc = state.sap?.materials?.[sku] ? availableOf(state.sap, sku) : (state.shop?.stock?.[sku] ?? productOf(sku)?.stock ?? 0)
  return { dc, shelf: productOf(sku)?.store ?? 0 }
}

// the units already ordered or approved for an article and not yet here
const comingOf = (state, sku, pos = poRows(state)) => pos.filter((x) => x.sku === sku).reduce((n, x) => n + x.open, 0) + (state.merch?.proposals ?? []).filter((p) => p.sku === sku && p.status === 'approved').reduce((n, p) => n + p.qty, 0)

// ---------- plan against actual ----------

// { sales, margin (0..1), onOrder, openToBuy } of a department in a month ('YYYY-MM'). Open-to-buy is what the
// department may still spend on stock: the planned sales at cost, less what was received this month and what is on order.
export function actuals(state, dept, month = monthOf(state)) {
  const items = state.merch?.items ?? {}
  const mine = (sku) => items[sku]?.department === dept
  let sales = 0
  let cost = 0
  for (const l of salesLines(state)) {
    if (!mine(l.sku) || monthOf(state, l.t) !== month) continue
    sales += l.amount
    cost += l.qty * items[l.sku].cost
  }
  const pos = poRows(state)
  const received = pos.filter((x) => mine(x.sku) && x.t !== undefined && monthOf(state, x.t) === month).reduce((n, x) => n + x.received * items[x.sku].cost, 0)
  // what is still to come counts against the running month only
  const onOrder = month === monthOf(state) ? Object.keys(items).filter(mine).reduce((n, sku) => n + comingOf(state, sku, pos) * items[sku].cost, 0) : 0
  const plan = state.merch?.plan?.[dept]?.[month]
  const budget = plan ? plan.salesPlan * (1 - plan.marginPlan) : 0
  return { sales: cents(sales), margin: sales ? Math.round(((sales - cost) / sales) * 1000) / 1000 : 0, onOrder: cents(onOrder), openToBuy: cents(budget - received - onOrder) }
}

// ---------- keeping the hub complete ----------

function missing(state) {
  const m = state.merch
  if (!m || Object.keys(newMerch()).some((k) => !(k in m))) return true
  const month = monthOf(state)
  const items = Object.values(m.items)
  if (items.some((i) => !m.plan[i.department]?.[month])) return true
  const stores = Object.keys(m.stores)
  return stores.length > 0 && (stores.some((id) => !m.assortment[id]) || items.some((i) => !m.known.includes(i.sku)))
}

// changes a draft in place
function complete(s) {
  const m = (s.merch = { ...newMerch(), ...s.merch })
  const month = monthOf(s)
  const stores = Object.keys(m.stores)
  for (const id of stores) m.assortment[id] ??= [...m.known]
  // an article seen for the first time is carried by every store
  if (stores.length)
    for (const sku of Object.keys(m.items)) {
      if (m.known.includes(sku)) continue
      m.known.push(sku)
      for (const id of stores) if (!m.assortment[id].includes(sku)) m.assortment[id].push(sku)
    }
  const fresh = []
  for (const dept of new Set(Object.values(m.items).map((i) => i.department))) {
    if (m.plan[dept]?.[month]) continue
    const salesPlan = Math.round(Object.values(m.items).filter((i) => i.department === dept).reduce((n, i) => n + baselineOf(i.sku) * i.price * 4.3, 0) / 10) * 10
    m.plan[dept] = { ...m.plan[dept], [month]: { salesPlan, marginPlan: MARGIN_PLAN, openToBuy: 0 } }
    for (const old of Object.keys(m.plan[dept]).sort().slice(0, -3)) delete m.plan[dept][old]
    fresh.push(dept)
  }
  refreshOtb(s, fresh)
  return s
}
function refreshOtb(s, depts = Object.keys(s.merch.plan)) {
  const month = monthOf(s)
  for (const dept of depts) if (s.merch.plan[dept]?.[month]) s.merch.plan[dept][month].openToBuy = actuals(s, dept, month).openToBuy
}

// The state with state.merch in shape: the structure, a plan for every department of the running month and every new
// article in the assortment of every store. The same object when there is nothing to add.
export function ensureMerch(state) {
  return missing(state) ? complete(deepClone(state)) : state
}

// ---------- forecast and proposals ----------

const nextId = (list, prefix, i = 1) => `${prefix}-${String(list.reduce((n, x) => Math.max(n, Number(String(x.id).split('-')[1]) || 0), 0) + i).padStart(4, '0')}`
// the oldest decided rows go first
function trim(list, keep) {
  const drop = new Set(list.filter((x) => ['rejected', 'sent'].includes(x.status)).slice(0, Math.max(0, list.length - keep)))
  return list.filter((x) => !drop.has(x))
}

// The planning run of the hub: a new forecast, and the proposals nobody decided yet are replaced. Hub down: nothing.
export function proposeOrders(state) {
  if (state.merch?.up === false) return state
  const s = complete(deepClone(state))
  const m = s.merch
  const week = new Map()
  for (const l of salesLines(s)) if (l.t > (s.clock ?? 0) - 7 * DAY) week.set(l.sku, (week.get(l.sku) ?? 0) + l.qty)
  // three parts planning history, one part the sales of the last 7 days
  m.forecast = Object.fromEntries(Object.keys(m.items).map((sku) => [sku, Math.round((3 * baselineOf(sku) + (week.get(sku) ?? baselineOf(sku))) / 4)]))
  // ids go on from the rows that are being replaced, so an id never names two proposals
  const oldProposals = m.proposals
  const oldAllocations = m.allocations
  m.proposals = oldProposals.filter((p) => p.status !== 'proposed')
  m.allocations = oldAllocations.filter((a) => a.status !== 'proposed')
  const listed = (sku) => !Object.keys(m.assortment).length || Object.values(m.assortment).some((l) => l.includes(sku))
  const pos = poRows(s)
  const short = Object.values(m.items)
    .filter((i) => i.supplier && listed(i.sku) && !m.proposals.some((p) => p.sku === i.sku && p.status === 'failed'))
    .map((item) => {
      const stock = stockOf(s, item.sku)
      return { item, need: COVER_WEEKS * m.forecast[item.sku] - stock.dc - stock.shelf * Object.keys(m.stores).length - comingOf(s, item.sku, pos) }
    })
    .filter((x) => x.need > 0)
    .sort((a, b) => b.need / m.forecast[b.item.sku] - a.need / m.forecast[a.item.sku])
    .slice(0, MAX_PROPOSED)
  m.proposals = trim([...m.proposals, ...short.map(({ item, need }, i) => ({ id: nextId(oldProposals, 'PR', i + 1), sku: item.sku, qty: Math.ceil(need / CASE) * CASE, supplier: item.supplier, status: 'proposed', po: null, note: `Forecast ${m.forecast[item.sku]} a week, ${COVER_WEEKS} weeks of cover` }))], KEEP_PROPOSALS)
  // a store whose shelf holds less than a week gets a share of the distribution centre stock
  const lines = []
  for (const sku of Object.keys(m.items)) {
    const stores = Object.keys(m.stores).filter((id) => m.assortment[id]?.includes(sku))
    if (!stores.length || m.allocations.some((a) => a.sku === sku && a.status === 'approved')) continue
    const stock = stockOf(s, sku)
    const each = Math.min(Math.max(0, m.forecast[sku] - stock.shelf), Math.floor(stock.dc / stores.length))
    if (each > 0) lines.push({ sku, split: Object.fromEntries(stores.map((id) => [id, each])) })
  }
  m.allocations = trim([...m.allocations, ...lines.slice(0, 8).map((x, i) => ({ id: nextId(oldAllocations, 'AL', i + 1), ...x, status: 'proposed' }))], KEEP_ALLOCATIONS)
  refreshOtb(s)
  return s
}

// ---------- what the planner does ----------

const no = (state, message) => ({ state, ok: false, message })
const DOWN = 'Merchandise Hub does not answer, so nothing was changed. Try again when it is up.'

function decide(state, list, id, from, status, text) {
  if (state.merch?.up === false) return no(state, DOWN)
  const row = state.merch?.[list]?.find((x) => x.id === id)
  if (!row) return no(state, `There is no ${list === 'proposals' ? 'order proposal' : 'allocation'} ${id}.`)
  if (!from.includes(row.status)) return no(state, `${id} is ${row.status} already.`)
  const s = deepClone(state)
  const mine = s.merch[list].find((x) => x.id === id)
  mine.status = status
  if (list === 'proposals') {
    mine.note = text
    refreshOtb(s)
  }
  return { state: s, ok: true, message: `${id}: ${text}.` }
}

export function approveProposal(state, id, user) {
  const done = decide(state, 'proposals', id, ['proposed', 'failed'], 'approved', `Approved by ${user ?? 'the planner'}`)
  if (!done.ok) return done
  const p = done.state.merch.proposals.find((x) => x.id === id)
  const item = done.state.merch.items[p.sku]
  const month = monthOf(done.state)
  const plan = done.state.merch.plan[item?.department]?.[month]
  return plan?.openToBuy < 0 ? { ...done, message: `${done.message} ${item.department} is now EUR ${(-plan.openToBuy).toFixed(2)} over its open-to-buy.` } : done
}
export const rejectProposal = (state, id, user) => decide(state, 'proposals', id, ['proposed', 'failed'], 'rejected', `Rejected by ${user ?? 'the planner'}`)
export const approveAllocation = (state, id, user) => decide(state, 'allocations', id, ['proposed'], 'approved', `Approved by ${user ?? 'the planner'}`)

export function setAssortment(state, storeId, sku, on) {
  if (state.merch?.up === false) return no(state, DOWN)
  if (!state.merch?.stores?.[storeId]) return no(state, `There is no store ${storeId}.`)
  if (!state.merch.items?.[sku]) return no(state, `The hub does not know the article ${sku}.`)
  const s = complete(deepClone(state))
  const list = s.merch.assortment[storeId].filter((x) => x !== sku)
  s.merch.assortment[storeId] = on ? [...list, sku] : list
  return { state: s, ok: true, message: `${s.merch.stores[storeId].name} ${on ? 'carries' : 'no longer carries'} ${sku}.` }
}

export function setHubUp(state, up) {
  const s = deepClone(state)
  s.merch = { ...newMerch(), ...s.merch, up: Boolean(up) }
  return { state: s, ok: true, message: up ? 'Merchandise Hub answers again.' : 'Merchandise Hub is down.' }
}
