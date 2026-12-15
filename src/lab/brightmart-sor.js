// The systems of record that have no console screen of their own: order management, warehouse, product information,
// payment provider, carriers, loyalty, price and promotion engine and commerce platform. Pure: every action takes the
// state and returns { state, ok, message }; a refused action returns the state it was given.
//
// Orders and their status are state.shop.orders, stock is state.sap.materials[sku].unrestricted (and state.shop.stock,
// which moves by the same amount). What only these systems know is in state.systemsOfRecord:
//   { oms: { [orderId]: { notes, priority } }, wms: { waves: [], jobs: { [orderId]: job } }, pim: { [sku]: fields },
//     psp: { declineMode, ops: { [paymentId]: {...} } }, carriers: { [orderId]: [scan] }, loyalty: { members, entries },
//     pricing: { prices: { [sku]: {list, sale} }, promos: [promo] | undefined, history: [] }, commerce: { [cartId]: cart }, seq }
//
// For the shop to use the master data of these systems: productView / productsView (PIM and price), quoteWith (prices and
// promotions) and paymentDecline (decline mode of the payment provider). They are the functions of platform-shop.js that
// the APIs answer with, so what is changed here is what the web shop and the phone get.
import { deepClone } from './clone.js'
import * as after from './brightmart-after.js'
import * as shop from './brightmart-shop.js'
import { DECLINE_MODES, declineIn, membersIn, nextRefundId, paymentDeclineIn, PICKUP_DAYS, PICKUP_REMINDER, priceIn, productIn, promosIn, quoteIn, TIERS } from './platform-shop.js'
import { advance, appNamed, callApi, DAY, HOUR, MINUTE, registerDailyJob, replicaName, stamp } from './platform.js'
import { orderPayload, publishAll, statusEvents } from './brightmart-events.js'

const ENV = 'Sandbox'
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
const cents = (n) => Math.round(n * 100) / 100
export const money = (n) => `EUR ${Number(n ?? 0).toFixed(2)}`
export const when = (t) => (t ? String(stamp(t)).replace('T', ' ').slice(0, 16) : '-')

export const SYSTEMS = [
  { id: 'oms', name: 'Order management', backend: 'oms', app: 'orders-sys-api', role: 'Orders from every channel: holds, releases and cancellations' },
  { id: 'wms', name: 'Warehouse management', backend: 'wms', app: 'warehouse-sys-api', role: 'Waves, picking, packing, shipping and stock counts' },
  { id: 'pim', name: 'Product information', backend: 'pim', app: 'products-sys-api', role: 'The names, texts and attributes of every article' },
  { id: 'psp', name: 'Payments', backend: 'psp', app: 'payments-sys-api', role: 'Authorisations, captures, voids and refunds' },
  { id: 'carriers', name: 'Carriers', backend: 'carriers', app: 'carriers-sys-api', role: 'Labels, scans and proof of delivery' },
  { id: 'loyalty', name: 'Loyalty', backend: 'loyalty', app: 'loyalty-sys-api', role: 'Members, tiers and the points ledger' },
  { id: 'pricing', name: 'Prices and promotions', backend: 'pricing', app: 'prices-sys-api', role: 'Price book and promotion codes' },
  { id: 'commerce', name: 'Commerce (carts)', backend: 'commerce', app: 'carts-sys-api', role: 'The carts customers have not paid for' },
]
export const systemOf = (id) => SYSTEMS.find((x) => x.id === id) ?? SYSTEMS[0]
// the Backends page of the console can stop a system
export const isUp = (state, id) => state.backends?.[systemOf(id).backend]?.up !== false
export const appStatus = (state, id) => appNamed(state, systemOf(id).app, ENV)?.status ?? 'not deployed'

const sor = (state) => state.systemsOfRecord ?? {}
const products = () => shop.PRODUCTS ?? []
const baseProduct = (sku) => products().find((p) => p.sku === sku) ?? null
export const ordersOf = (state) => state.shop?.orders ?? []
export const orderOf = (state, orderId) => ordersOf(state).find((o) => o.orderId === orderId) ?? null
const atStore = (o) => o?.fulfilment === 'pickup' || o?.fulfilment === 'curbside'
const isClosed = (o) => ['CANCELLED', 'RETURNED', 'DELIVERED'].includes(o?.status)
const customerName = (id) => (id === 'C-7' || !id ? 'Mara Quinn' : id)
export const statusLabel = (o) => after.statusText?.(o) ?? o.status

// ---------- how an action runs ----------

class Refused extends Error {}
const need = (ok, message) => {
  if (!ok) throw new Refused(message)
}

function logTo(s, name, level, text) {
  const app = appNamed(s, name, ENV)
  if (!app || app.status !== 'Running') return
  app.logs.push({ t: s.clock, level, text, logger: LOGGER, config: app.config, pod: replicaName(app) })
  if (app.logs.length > 120) app.logs = app.logs.slice(-120)
}

// fn(s, ctx) changes a copy of the state and returns the message. ctx.log adds a line for the System API of this system.
function act(state, system, fn) {
  const info = systemOf(system)
  if (!isUp(state, system)) return { state, ok: false, message: `${info.name} is stopped (see Backends in the console), so nothing was changed.` }
  let s = deepClone(state)
  s.systemsOfRecord ??= {}
  const lines = []
  const events = []
  // emit: the business event of the action, published to every subscribing system (brightmart-events.js)
  const ctx = { log: (text, level = 'INFO', app = info.app) => lines.push([app, level, text]), replace: (next) => (s = next), emit: (type, payload, extra = {}) => events.push({ type, payload, source: info.app, ...extra }), emitAll: (list) => events.push(...list.map((x) => ({ source: info.app, ...x }))) }
  try {
    const message = fn(s, ctx)
    for (const [app, level, text] of lines) logTo(s, app, level, text)
    if (events.length) s = publishAll(s, events)
    // an action that sends no business event (planning a wave, picking one line) would leave no mark in Live trace: keep a short note of it
    else if (typeof message === 'string') (s.systemsOfRecord ??= {}).work = [...(s.systemsOfRecord.work ?? []), { t: s.clock, system: info.name, text: message }].slice(-40)
    return { state: advance(s, MINUTE), ok: true, message }
  } catch (e) {
    if (!(e instanceof Refused)) throw e
    return { state, ok: false, message: e.message }
  }
}

const part = (s, key, empty = {}) => (s.systemsOfRecord[key] ??= empty)
const nextNo = (s) => (s.systemsOfRecord.seq = (s.systemsOfRecord.seq ?? 0) + 1)
const patchOrder = (s, orderId, patch) => {
  s.shop.orders = s.shop.orders.map((o) => (o.orderId === orderId ? { ...o, ...patch } : o))
}
const mustOrder = (s, orderId) => {
  const o = orderOf(s, orderId)
  need(o, `There is no order ${orderId}.`)
  return o
}

// Moves an order forward and notes the stages of "After the order" it has now passed, so that tab goes on from here.
function moveOrder(s, orderId, status, system) {
  const before = mustOrder(s, orderId)
  const rank = after.statusesOf?.(before) ?? []
  const upto = rank.indexOf(status)
  const journey = { ...before.journey }
  for (const stage of after.stagesOf?.(s, before) ?? []) {
    const at = rank.indexOf(stage.status)
    if (stage.id === 'copies' || journey[stage.id] || at < 0 || at > upto) continue
    journey[stage.id] = { stage: stage.id, title: stage.title, from: stage.from, to: stage.to, system: stage.system, what: `Done in ${system}.`, note: null, records: [`Order ${orderId}: ${status}`], links: [], blocked: false, t: s.clock }
  }
  patchOrder(s, orderId, { status, journey, ...(status === 'READY' && { fulfilmentStep: 'READY_FOR_PICKUP' }) })
}

// ---------- order management ----------

export const HOLD_REASONS = ['Payment review', 'Address check', 'Customer asked', 'Stock problem', 'Fraud suspicion']

export function omsOrders(state) {
  const extra = sor(state).oms ?? {}
  return [...ordersOf(state)].reverse().map((o) => ({ ...o, customer: customerName(o.customerId), notes: extra[o.orderId]?.notes ?? [], priority: Boolean(extra[o.orderId]?.priority) }))
}

export const holdOrder = (state, orderId, reason) =>
  act(state, 'oms', (s, ctx) => {
    const o = mustOrder(s, orderId)
    need(!isClosed(o) && o.status !== 'IN_TRANSIT', `Order ${orderId} is ${statusLabel(o).toLowerCase()} and can no longer be held.`)
    need(!o.hold, `Order ${orderId} is already on hold.`)
    patchOrder(s, orderId, { hold: { reason: reason || HOLD_REASONS[0], t: s.clock } })
    ctx.log(`OMS event order.held orderId=${orderId} reason="${reason || HOLD_REASONS[0]}"`, 'WARN')
    ctx.emit('order.held', orderPayload(orderOf(s, orderId), { reason: reason || HOLD_REASONS[0] }))
    return `Order ${orderId} is on hold. The warehouse cannot pick it until it is released.`
  })

export const releaseOrder = (state, orderId) =>
  act(state, 'oms', (s, ctx) => {
    need(mustOrder(s, orderId).hold, `Order ${orderId} is not on hold.`)
    patchOrder(s, orderId, { hold: null })
    ctx.log(`OMS event order.released orderId=${orderId}`)
    ctx.emit('order.released', orderPayload(orderOf(s, orderId)))
    return `Order ${orderId} is released.`
  })

export function cancelOrder(state, orderId, reason = 'Cancelled by customer service') {
  return act(state, 'oms', (s, ctx) => {
    const o = mustOrder(s, orderId)
    need((shop.CANCELLABLE ?? ['CONFIRMED', 'PICKING']).includes(o.status), `Order ${orderId} cannot be cancelled: it is ${statusLabel(o).toLowerCase()}.`)
    const captured = payments(s).find((p) => p.orderId === orderId)?.captured ?? 0
    // the same calls as a cancellation of the customer: stock released, money refunded, mail sent
    const r = shop.shopCall(s, { type: 'cancel', orderId })
    need(r.ok, `The cancellation did not go through the APIs (${r.status || 'no answer'}${r.data?.message ? `: ${r.data.message}` : ''}). Look at the logs.`)
    ctx.replace(r.state)
    ctx.log(`OMS event order.cancelled orderId=${orderId} reason="${reason}"`)
    return `Order ${orderId} is cancelled. Stock is released and ${captured ? `${money(captured)} is being refunded` : 'the card authorisation is voided: no money was taken'}.`
  })
}

export const addNote = (state, orderId, text) =>
  act(state, 'oms', (s, ctx) => {
    mustOrder(s, orderId)
    need(text?.trim(), 'Write the note first.')
    const rec = (part(s, 'oms')[orderId] ??= {})
    rec.notes = [...(rec.notes ?? []), { t: s.clock, text: text.trim() }]
    ctx.log(`OMS note added orderId=${orderId}`)
    return 'Note added.'
  })

export const togglePriority = (state, orderId) =>
  act(state, 'oms', (s, ctx) => {
    mustOrder(s, orderId)
    const rec = (part(s, 'oms')[orderId] ??= {})
    rec.priority = !rec.priority
    ctx.log(`OMS priority=${rec.priority ? 'express' : 'standard'} orderId=${orderId}`)
    return `Order ${orderId} now has ${rec.priority ? 'express' : 'standard'} priority.`
  })

// ---------- warehouse ----------

export const binOf = (sku) => {
  const n = Number(String(sku).replace(/\D/g, '')) || 0
  return `${'ABCDEFGH'[Math.floor(n / 100) % 8]}-${String((n % 100) + 1).padStart(2, '0')}-${(n % 4) + 1}`
}
const wmsOf = (state) => ({ waves: [], jobs: {}, ...sor(state).wms })
// to do: not in a wave yet; waved; picking; picked; packed; shipped
const jobStage = (o, job) => {
  if (job?.stage) return job.stage
  if (['IN_TRANSIT', 'READY', 'DELIVERED', 'RETURNED'].includes(o.status)) return 'shipped'
  return o.status === 'PICKING' ? 'picking' : 'to do'
}

export function wmsOrders(state) {
  const { jobs } = wmsOf(state)
  return [...ordersOf(state)]
    .reverse()
    .filter((o) => o.status !== 'CANCELLED')
    .map((o) => {
      const job = jobs[o.orderId] ?? {}
      return { ...o, stage: jobStage(o, job), wave: job.wave ?? null, picked: job.picked ?? [], cartons: job.cartons, weight: job.weight, lines: o.items.map((i) => ({ ...i, bin: binOf(i.sku) })).sort((a, b) => a.bin.localeCompare(b.bin)) }
    })
}
export const wmsWaves = (state) => [...wmsOf(state).waves].reverse()

const wmsPart = (s) => {
  const w = part(s, 'wms')
  w.waves ??= []
  w.jobs ??= {}
  return w
}
const jobOf = (s, orderId) => (wmsPart(s).jobs[orderId] ??= { picked: [] })
const view = (s, orderId) => wmsOrders(s).find((o) => o.orderId === orderId)

export const createWave = (state, orderIds) =>
  act(state, 'wms', (s, ctx) => {
    const ok = orderIds.map((id) => view(s, id)).filter((o) => o && o.stage === 'to do' && !o.hold)
    need(ok.length, 'No order can go into a wave: each is held, already waved or finished.')
    const id = `WV-${14 + nextNo(s)}`
    wmsPart(s).waves.push({ id, orders: ok.map((o) => o.orderId), status: 'PLANNED', t: s.clock })
    for (const o of ok) Object.assign(jobOf(s, o.orderId), { wave: id, stage: 'waved' })
    ctx.log(`WMS wave ${id} planned with ${ok.map((o) => o.orderId).join(', ')}`)
    return `Wave ${id} planned with ${ok.length} order(s). Release it to make the pick tasks.`
  })

export const releaseWave = (state, waveId) =>
  act(state, 'wms', (s, ctx) => {
    const wave = wmsPart(s).waves.find((w) => w.id === waveId)
    need(wave?.status === 'PLANNED', `Wave ${waveId} is not waiting to be released.`)
    const go = wave.orders.map((id) => orderOf(s, id)).filter((o) => o && !o.hold && ['CONFIRMED', 'PICKING'].includes(o.status))
    need(go.length, `Every order of ${waveId} is on hold or finished.`)
    for (const o of go) {
      moveOrder(s, o.orderId, 'PICKING', 'the warehouse management system')
      jobOf(s, o.orderId).stage = 'picking'
    }
    wave.status = 'RELEASED'
    ctx.log(`WMS wave ${waveId} released, ${go.reduce((n, o) => n + o.items.length, 0)} pick tasks`)
    return `Wave ${waveId} released. ${go.length} order(s) are now being picked.`
  })

const picking = (s, orderId) => {
  const o = view(s, orderId)
  need(o, `There is no order ${orderId}.`)
  need(!o.hold, `Order ${orderId} is on hold in order management (${o.hold?.reason}).`)
  need(o.stage === 'picking' && o.status === 'PICKING', `Order ${orderId} has no open pick tasks.`)
  return o
}

export const confirmPick = (state, orderId, sku) =>
  act(state, 'wms', (s, ctx) => {
    const o = picking(s, orderId)
    const job = jobOf(s, orderId)
    const skus = sku ? [sku] : o.items.map((i) => i.sku)
    job.picked = [...new Set([...(job.picked ?? []), ...skus])]
    const done = o.items.every((i) => job.picked.includes(i.sku))
    job.stage = done ? 'picked' : 'picking'
    ctx.log(`WMS pick confirmed orderId=${orderId} ${skus.map((x) => `${x}@${binOf(x)}`).join(' ')}`)
    if (done) ctx.emit('order.picked', orderPayload(orderOf(s, orderId), { wave: job.wave ?? null }))
    return done ? `All lines of ${orderId} are picked. Pack it next.` : `${skus.join(', ')} picked.`
  })

export function shortPick(state, orderId, sku) {
  return act(state, 'wms', (s, ctx) => {
    picking(s, orderId)
    need(after.outOfStock, 'Short picks are not available.')
    const r = after.outOfStock(s, orderId, sku)
    need(r.event && !r.event.blocked, r.event?.what ?? `${sku} cannot be reported short on ${orderId}.`)
    ctx.replace(r.state)
    ctx.log(`WMS short pick orderId=${orderId} sku=${sku} bin=${binOf(sku)}`, 'WARN')
    return r.event.what
  })
}

export const packOrder = (state, orderId, cartons, weight) =>
  act(state, 'wms', (s, ctx) => {
    const o = view(s, orderId)
    need(o?.stage === 'picked' && !o.hold, `Order ${orderId} is not ready to pack: pick every line first, and it must not be on hold.`)
    const n = Math.floor(Number(cartons))
    const kg = Number(weight)
    need(n >= 1 && kg > 0, 'Enter the number of cartons and the weight.')
    Object.assign(jobOf(s, orderId), { stage: 'packed', cartons: n, weight: kg })
    ctx.log(`WMS packed orderId=${orderId} cartons=${n} weightKg=${kg}`)
    ctx.emit('order.packed', orderPayload(orderOf(s, orderId), { cartons: n, weight: kg }))
    return `Order ${orderId} is packed.`
  })

// The goods issue of an order in SAP (stock down, the sales order no longer open), once. Every path on which the goods
// leave the warehouse posts it here: the warehouse (shipOrder), the carrier's collection scan and "After the order".
// Changes the SAP data of `s` (a copy); returns the sales order, or null when the order has none.
export function issueGoods(s, orderId) {
  const o = orderOf(s, orderId)
  const salesOrder = o?.salesOrder ?? s.shop?.sales?.[orderId]
  const sales = s.sap?.orders?.[salesOrder]
  if (!sales) return null
  if (!sales.goodsIssued) {
    for (const item of sales.items.filter((i) => !i.rejected)) {
      const m = s.sap.materials[item.matnr]
      if (m) m.unrestricted -= item.qty
      item.delivered = item.qty
      item.qty = 0
    }
    sales.goodsIssued = s.clock
  }
  return salesOrder
}

// Goods leave the warehouse: SAP gets the goods issue, the order moves on.
export const shipOrder = (state, orderId) =>
  act(state, 'wms', (s, ctx) => {
    const o = view(s, orderId)
    need(o?.stage === 'packed' && !o.hold, `Order ${orderId} is not ready to ship: pack it first, and it must not be on hold.`)
    // the bags of a pickup order wait at the store in Brightmart's hands: the goods issue (and the capture) is at the
    // collection, so an order nobody collects goes back to stock without a reversal
    const sales = atStore(o) ? null : issueGoods(s, orderId)
    const status = atStore(o) ? 'READY' : 'IN_TRANSIT'
    moveOrder(s, orderId, status, 'the warehouse management system')
    jobOf(s, orderId).stage = 'shipped'
    ctx.log(`WMS shipped orderId=${orderId} status=${status}${sales ? ` goodsIssue=${sales}` : ''}`)
    // mailPending: moveOrder marked the mail stage of "After the order" done, so the bus sends the "on its way" or
    // "ready for pickup" mail
    ctx.emitAll(statusEvents(orderOf(s, orderId), status, { weight: jobOf(s, orderId).weight ?? null, mailPending: true }, s).map((e) => ({ ...e, source: 'warehouse-sys-api' })))
    return atStore(o) ? `Order ${orderId} is waiting at the store for the customer.` : `Order ${orderId} left the dock with tracking ${o.trackingId}.`
  })

export function stockRows(state) {
  return products().map((p) => {
    const m = state.sap?.materials?.[p.sku]
    const shelf = state.shop?.stock?.[p.sku]
    const open = Object.values(state.sap?.orders ?? {}).reduce((n, o) => n + (o.items ?? []).filter((i) => i.matnr === p.sku && !i.rejected).reduce((k, i) => k + i.qty, 0), 0)
    const onHand = m?.unrestricted ?? shelf ?? p.stock ?? 0
    return { sku: p.sku, name: productView(state, p.sku).name, bin: binOf(p.sku), onHand, allocated: open, available: shelf ?? Math.max(0, onHand - open), inSap: Boolean(m) }
  })
}

export const countStock = (state, sku, counted, reason = 'Cycle count') =>
  act(state, 'wms', (s, ctx) => {
    const m = s.sap?.materials?.[sku]
    need(m, 'The stock records of SAP are made when the shop is first used. Place an order or open a product in the web shop, then count.')
    const n = Number(counted)
    need(Number.isInteger(n) && n >= 0 && String(counted).trim() !== '', 'Enter the counted quantity, 0 or more.')
    const delta = n - m.unrestricted
    need(delta, 'The count matches the system. Nothing to adjust.')
    m.unrestricted = n
    if (s.shop?.stock?.[sku] !== undefined) s.shop.stock[sku] = Math.max(0, s.shop.stock[sku] + delta)
    ctx.log(`WMS stock adjusted sku=${sku} bin=${binOf(sku)} delta=${delta > 0 ? '+' : ''}${delta} reason="${reason}"`, 'WARN')
    ctx.emit('stock.counted', { sku, qty: n, delta, reason, bin: binOf(sku) })
    return `${sku} is now ${n} on hand (${delta > 0 ? '+' : ''}${delta}). The web shop moved by the same amount.`
  })

// ---------- product information ----------

export const PIM_FIELDS = [
  ['name', 'Product name'],
  ['about', 'Description'],
  ['unit', 'Pack size'],
  ['origin', 'Origin'],
  ['storage', 'Storage advice'],
  ['allergens', 'Allergens'],
]

// The article as the PIM has it now: the shop article with the published changes and the price of the price engine.
export const productView = (state, sku) => productIn(sor(state), sku)
export const productsView = (state) => products().map((p) => productView(state, p.sku))

export function pimRows(state) {
  return products().map((p) => {
    const rec = sor(state).pim?.[p.sku] ?? {}
    const data = { ...p, ...rec.published, ...rec.draft }
    const filled = PIM_FIELDS.filter(([key]) => String(data[key] ?? '').trim()).length
    return { sku: p.sku, department: p.category, data, draft: Boolean(rec.draft), changed: rec.t ?? null, completeness: Math.round((filled / PIM_FIELDS.length) * 100) }
  })
}

export const saveProduct = (state, sku, values) =>
  act(state, 'pim', (s, ctx) => {
    const base = baseProduct(sku)
    need(base, `There is no article ${sku}.`)
    const rec = (part(s, 'pim')[sku] ??= {})
    const now = { ...base, ...rec.published }
    const draft = Object.fromEntries(PIM_FIELDS.map(([key]) => [key, String(values[key] ?? '').trim()]).filter(([key, v]) => v !== String(now[key] ?? '')))
    rec.draft = Object.keys(draft).length ? draft : undefined
    rec.t = s.clock
    ctx.log(`PIM draft saved sku=${sku} fields=${Object.keys(draft).join(',') || 'none'}`)
    return rec.draft ? `Draft of ${sku} saved. Publish it to send it to the channels.` : 'Nothing differs from the published article.'
  })

export const publishProduct = (state, sku) =>
  act(state, 'pim', (s, ctx) => {
    const rec = sor(s).pim?.[sku]
    need(rec?.draft, 'There is no draft to publish.')
    const next = { ...baseProduct(sku), ...rec.published, ...rec.draft }
    need(next.name && next.about && next.unit, 'Name, description and pack size are needed before publishing.')
    rec.published = { ...rec.published, ...rec.draft }
    ctx.log(`PIM event product.published sku=${sku} fields=${Object.keys(rec.draft).join(',')}`)
    ctx.emit('product.published', { sku, fields: { ...rec.draft } })
    delete rec.draft
    rec.t = s.clock
    return `${sku} is published.`
  })

// ---------- prices and promotions ----------

export const priceOf = (state, sku) => priceIn(sor(state), sku)
export const promotions = (state) => promosIn(sor(state))
export const priceHistory = (state) => [...(sor(state).pricing?.history ?? [])].reverse()

const pricingPart = (s) => {
  const p = part(s, 'pricing')
  p.prices ??= {}
  p.promos ??= structuredClone(promosIn(undefined))
  p.history ??= []
  return p
}

// extra: the correlation ID of a change planned ahead (brightmart-pricing.js)
export const setPrice = (state, sku, list, sale, extra = {}) =>
  act(state, 'pricing', (s, ctx) => {
    need(baseProduct(sku), `There is no article ${sku}.`)
    const next = { list: cents(Number(list)), sale: cents(Number(sale)) }
    need(next.list > 0 && next.sale > 0, 'Both prices must be above 0.')
    need(next.sale <= next.list, 'The selling price cannot be above the list price.')
    const old = priceOf(s, sku)
    const p = pricingPart(s)
    p.prices[sku] = next
    p.history = [...p.history, { t: s.clock, sku, from: old.sale, to: next.sale }].slice(-30)
    ctx.log(`Price engine event price.changed sku=${sku} list=${next.list.toFixed(2)} sale=${next.sale.toFixed(2)}`)
    ctx.emit('price.changed', { sku, list: next.list, sale: next.sale, from: old.sale }, extra)
    return `${sku} now sells at ${money(next.sale)}.`
  })

export const savePromo = (state, promo) =>
  act(state, 'pricing', (s, ctx) => {
    const code = String(promo.code ?? '').trim().toUpperCase()
    const value = Number(promo.value)
    need(/^[A-Z0-9]{3,16}$/.test(code), 'A code has 3 to 16 letters or digits.')
    need(value > 0 && (promo.kind !== 'percent' || value <= 90), 'Enter a discount above 0 (at most 90 percent).')
    const p = pricingPart(s)
    need(!p.promos.some((x) => x.code === code), `${code} exists already.`)
    const min = Math.max(0, Number(promo.min) || 0)
    // the text is what the customer, the till file and the reports read: department names, not their ids
    const where = String(promo.department ?? '').split(',').filter(Boolean).map((id) => (shop.departmentOf?.(id)?.name ?? id).toLowerCase()).join(' and ')
    const text = `${promo.kind === 'percent' ? `${value}% off` : `${money(value)} off`}${where ? ` ${where}` : ''}${min ? ` a basket of ${money(min)} or more` : ''}`
    p.promos.push({ code, kind: promo.kind, value, min, department: promo.department ?? '', text, active: true })
    ctx.log(`Promotion engine event promotion.created code=${code}`, 'INFO', 'promotions-sys-api')
    ctx.emit('promotion.changed', { ...p.promos.at(-1), change: 'created' }, { source: 'promotions-sys-api' })
    return `Promotion ${code} created.`
  })

export const togglePromo = (state, code) =>
  act(state, 'pricing', (s, ctx) => {
    const promo = pricingPart(s).promos.find((x) => x.code === code)
    need(promo, `There is no promotion ${code}.`)
    promo.active = !promo.active
    ctx.log(`Promotion engine event promotion.${promo.active ? 'activated' : 'ended'} code=${code}`, 'INFO', 'promotions-sys-api')
    ctx.emit('promotion.changed', { ...promo, change: promo.active ? 'activated' : 'ended' }, { source: 'promotions-sys-api' })
    return `Promotion ${code} is ${promo.active ? 'active' : 'ended'}.`
  })

// quote() of the shop with the prices and promotions of the engine. Same arguments after the state, same answer.
export const quoteWith = (state, items, fulfilment = 'delivery', code = '') => quoteIn(sor(state), items, fulfilment, code)

// ---------- payment provider ----------

export { DECLINE_MODES, TIERS }
export const declineMode = (state) => declineIn(sor(state))
// What payments-sys-api answers while the provider is declining, or null to approve.
export const paymentDecline = (state) => paymentDeclineIn(sor(state))

export function payments(state) {
  const ops = sor(state).psp?.ops ?? {}
  const rows = [...ordersOf(state)].reverse().map((o) => {
    const paymentId = after.paymentIdOf(o)
    const op = ops[paymentId] ?? {}
    // a short pick before the capture reduced the authorisation (brightmart-after.js outOfStock): a part void, no refund
    const reduced = (o.substitutionLog ?? []).filter((x) => x.reduced).reduce((n, x) => n + x.refund, 0)
    const authorised = cents((o.subtotal ?? o.total) - (o.discount ?? 0) + (o.delivery ?? 0) - reduced)
    // money is taken when the goods leave: an order cancelled before that (and not captured by hand) has its
    // authorisation voided, with nothing to refund. A pickup order waiting at the store (READY) is taken when collected.
    const shipped = ['IN_TRANSIT', 'DELIVERED', 'RETURNED'].includes(o.status)
    const captured = op.captured ?? (shipped ? o.total : 0)
    const own = op.refunds ?? []
    // a short pick before the capture only lowers what is captured; one after the capture gives money back
    const short = (o.substitutionLog ?? []).filter((x) => x.refund > 0 && x.refundId).map((x) => ({ id: x.refundId, amount: x.refund, reason: 'Out of stock', t: x.t, ...(x.afterCapture && { afterCapture: true }) }))
    const taken = [...short.filter((r) => r.afterCapture), ...own]
    const final = o.refundId && captured ? [{ id: o.refundId, amount: Math.max(0, cents(captured - taken.reduce((n, r) => n + r.amount, 0))), reason: o.status === 'CANCELLED' ? 'Order cancelled' : 'Order returned', t: null }] : []
    const refunds = [...short, ...own, ...final]
    const refunded = cents([...taken, ...final].reduce((n, r) => n + r.amount, 0))
    // a refund of a return that the provider did not make yet (returns-prc-api retries it, brightmart-after.js)
    const pending = o.refundPending ? cents(o.refundPending.amount) : 0
    let status = 'AUTHORISED'
    if (pending) status = 'REFUND PENDING'
    else if (op.voided || (o.status === 'CANCELLED' && !captured)) status = 'VOIDED'
    else if (refunded && refunded >= captured) status = 'REFUNDED'
    else if (refunded) status = 'PARTLY REFUNDED'
    else if (captured) status = captured < o.total ? 'PARTLY CAPTURED' : 'CAPTURED'
    return { paymentId, orderId: o.orderId, customer: customerName(o.customerId), authorised, due: o.total, captured, refunded, refunds, status, t: o.placedAt, card: '**** 4242', ...(pending && { pending, note: `Refund of ${money(pending)} for return ${o.refundPending.returnId} pending since ${when(o.refundPending.since)}: ${o.refundPending.lastError ?? 'the payment provider did not answer'}`, cid: o.refundPending.cid }) }
  })
  // the authorisations of checkouts that failed after the payment (platform-shop.js pspFailedCheckout): their order
  // number was used up and there is no order. The compensation voided them, or the void failed and an incident asks
  // for it; a void by hand here closes them.
  const known = new Set(rows.map((p) => p.paymentId))
  const failed = Object.entries(ops)
    .filter(([id, op]) => op.compensation && !known.has(id))
    .map(([paymentId, op]) => {
      const voided = Boolean(op.voided)
      const at = op.failedAt ? op.failedAt.split(' ')[0] : 'a later step'
      return {
        paymentId,
        orderId: op.orderId ?? null,
        noOrder: true,
        customer: customerName(shop.CUSTOMER.id),
        authorised: cents(Number(op.authorised ?? 0)),
        due: 0,
        captured: 0,
        refunded: 0,
        refunds: [],
        status: voided ? 'VOIDED' : 'AUTHORISED',
        t: op.t ?? op.voided ?? null,
        card: '**** 4242',
        cid: op.cid ?? null,
        note: voided ? `Checkout failed at ${at}, authorisation voided ${op.voidFailed ? `by hand (${op.incident ?? 'see the incident'})` : '(compensation)'}` : `Checkout failed at ${at}, the authorisation is still open`,
        ...(op.voidFailed && !voided && { warning: `void failed, see ${op.incident ?? 'the incident in ServiceNow'}` }),
      }
    })
  return failed.length ? [...rows, ...failed].sort((a, b) => (b.t ?? 0) - (a.t ?? 0)) : rows
}

const payment = (s, id) => {
  const p = payments(s).find((x) => x.paymentId === id)
  need(p, `There is no payment ${id}.`)
  return p
}
const pspOp = (s, id) => {
  const p = part(s, 'psp')
  p.ops ??= {}
  return (p.ops[id] ??= {})
}
const amountOf = (amount) => {
  const n = cents(Number(amount))
  need(n > 0, 'Enter an amount above 0.')
  return n
}

export const capture = (state, id, amount) =>
  act(state, 'psp', (s, ctx) => {
    const p = payment(s, id)
    need(p.status === 'AUTHORISED', `${id} is ${p.status.toLowerCase()}, there is nothing to capture.`)
    need(!p.noOrder, `${id} belongs to a checkout that failed: there is no order ${p.orderId} to ship. Void it instead.`)
    const n = amountOf(amount)
    need(n <= p.authorised, `At most ${money(p.authorised)} is authorised.`)
    pspOp(s, id).captured = n
    ctx.log(`PSP webhook payment.captured paymentId=${id} orderId=${p.orderId} amount=${n.toFixed(2)}`)
    ctx.emit('payment.captured', orderPayload(orderOf(s, p.orderId), { paymentId: id, amount: n }))
    return `${money(n)} captured.${n < p.authorised ? ' The rest of the authorisation is released.' : ''}`
  })

export const voidPayment = (state, id) =>
  act(state, 'psp', (s, ctx) => {
    const p = payment(s, id)
    need(p.status === 'AUTHORISED', `Only an authorisation that is not captured can be voided. ${id} is ${p.status.toLowerCase()}.`)
    pspOp(s, id).voided = s.clock
    ctx.log(`PSP webhook payment.voided paymentId=${id} orderId=${p.orderId}`, 'WARN')
    return `${id} is voided. No money moves.`
  })

export const refund = (state, id, amount, reason = 'Goodwill') =>
  act(state, 'psp', (s, ctx) => {
    const p = payment(s, id)
    // a refund pending for a return is owed already: it is not given twice
    const left = cents(p.captured - p.refunded - (p.pending ?? 0))
    need(left > 0, p.pending ? `Nothing else is left to refund: ${money(p.pending)} is pending for a return and goes back by itself.` : 'Nothing is left to refund. A payment must be captured before it can be refunded.')
    const n = amountOf(amount)
    need(n <= left, `At most ${money(left)} can be refunded.`)
    const rid = nextRefundId(s.shop)
    const op = pspOp(s, id)
    op.captured ??= p.captured
    op.refunds = [...(op.refunds ?? []), { id: rid, amount: n, reason, t: s.clock }]
    ctx.log(`PSP webhook refund.succeeded refundId=${rid} paymentId=${id} amount=${n.toFixed(2)} reason="${reason}"`)
    ctx.emit('payment.refunded', orderPayload(orderOf(s, p.orderId), { paymentId: id, refundId: rid, amount: n, reason, source: 'psp' }))
    return `Refund ${rid} of ${money(n)} sent to the card.`
  })

export const setDeclineMode = (state, mode) =>
  act(state, 'psp', (s, ctx) => {
    need(DECLINE_MODES.some((m) => m.id === mode), 'Unknown decline mode.')
    part(s, 'psp').declineMode = mode
    ctx.log(`PSP test setting declineMode=${mode}`, mode === 'none' ? 'INFO' : 'WARN')
    return mode === 'none' ? 'The provider approves payments again.' : 'The provider now declines new payments in test mode.'
  })

// ---------- carriers ----------

export const SCANS = [
  { id: 'collected', name: 'Collected', place: 'Brightmart distribution centre' },
  { id: 'hub', name: 'Arrived at hub', place: 'Midlands sorting hub' },
  { id: 'out', name: 'Out for delivery', place: 'Local depot' },
  { id: 'failed', name: 'Delivery attempted', place: 'Customer address' },
  { id: 'delivered', name: 'Delivered', place: 'Customer address' },
]
const PARCEL_STATUS = { collected: 'In network', hub: 'In network', out: 'Out for delivery', failed: 'Attempt failed', delivered: 'Delivered' }

export function parcels(state) {
  const scans = sor(state).carriers ?? {}
  return [...ordersOf(state)]
    .reverse()
    .filter((o) => !atStore(o))
    .map((o) => {
      const list = scans[o.orderId] ?? []
      const last = list.at(-1)?.scan
      const status = o.status === 'CANCELLED' ? 'Cancelled' : o.status === 'DELIVERED' ? 'Delivered' : o.status === 'RETURNED' ? 'Returned' : (PARCEL_STATUS[last] ?? (o.status === 'IN_TRANSIT' ? 'In network' : 'Label created'))
      return { orderId: o.orderId, trackingId: o.trackingId, carrier: o.fulfilment === 'ship' ? 'Kestrel Parcel' : 'Bayline Logistics', service: o.fulfilment === 'ship' ? 'Parcel, 3 days' : 'Home delivery, 2 days', to: customerName(o.customerId), items: o.items, hold: o.hold, status, scans: list, orderStatus: o.status, placedAt: o.placedAt }
    })
}

// cid, reason: of the driver app (brightmart-driver.js), carried by the events and the log line of the scan
export const scanParcel = (state, orderId, scan, signedBy, { cid, reason } = {}) =>
  act(state, 'carriers', (s, ctx) => {
    const trace = { source: 'carriers-sys-api', ...(cid && { cid }) }
    const o = mustOrder(s, orderId)
    const p = parcels(s).find((x) => x.orderId === orderId)
    need(p && !['Cancelled', 'Delivered', 'Returned'].includes(p.status), `Parcel of ${orderId} takes no more scans.`)
    need(!o.hold, `Order ${orderId} is on hold, the warehouse has not handed it over.`)
    const info = SCANS.find((x) => x.id === scan)
    need(info, 'Unknown scan.')
    if (scan === 'collected') need(p.status === 'Label created' || (o.status === 'IN_TRANSIT' && !p.scans.length), 'The parcel is collected already.')
    else need(o.status === 'IN_TRANSIT', 'The parcel is not in the network yet: ship it in the warehouse or scan it as collected first.')
    if (scan === 'delivered') need(signedBy?.trim(), 'Enter who received the parcel.')
    const book = part(s, 'carriers')
    book[orderId] = [...(book[orderId] ?? []), { scan, name: info.name, place: info.place, t: s.clock, ...(scan === 'delivered' && { signedBy: signedBy.trim() }) }]
    if (scan === 'collected' && o.status !== 'IN_TRANSIT') {
      issueGoods(s, orderId)
      moveOrder(s, orderId, 'IN_TRANSIT', 'the carrier system')
      // moveOrder marked the mail stage done: the "on its way" mail goes from the bus
      ctx.emitAll(statusEvents(orderOf(s, orderId), 'IN_TRANSIT', { mailPending: true }, s).map((e) => ({ ...e, ...trace })))
    }
    // nobody in: the order stays in transit for the next attempt, the customer and the systems are told
    if (scan === 'failed') ctx.emit('order.delivery-failed', orderPayload(orderOf(s, orderId), { attempt: book[orderId].filter((x) => x.scan === 'failed').length, ...(reason && { reason }) }), trace)
    if (scan === 'delivered') {
      moveOrder(s, orderId, 'DELIVERED', 'the carrier system')
      ctx.emitAll(statusEvents(orderOf(s, orderId), 'DELIVERED', { signedBy: signedBy.trim() }, s).map((e) => ({ ...e, ...trace })))
    }
    ctx.log(`${cid ? `event:${cid} ` : ''}Carrier event ${scan} trackingId=${o.trackingId} orderId=${orderId}${reason ? ` reason="${reason}"` : ''}`, scan === 'failed' ? 'WARN' : 'INFO')
    return `${info.name}: ${o.trackingId}.`
  })

// ---------- the pickup window ----------

// The bags of a pickup or curbside order wait PICKUP_DAYS at the store. store-ops-prc-api looks every practice hour
// while it runs (and a pickup order is waiting, so a jump of the clock still finds the work at its end): after a day the customer gets one reminder; after the window the store cancels the order through
// orders-prc-api like any cancellation. Nothing was taken (the money is taken at the collection), so the authorisation
// is voided, the reservation goes back to stock and the customer gets the cancel mail with the reason.
const STORE_APP = 'store-ops-prc-api'
const readyAt = (o) => o.journey?.ready?.t ?? null
const overdue = (s, o) => s.clock - readyAt(o) >= PICKUP_DAYS * DAY
const remind = (s, o) => !o.pickupReminder && s.clock - readyAt(o) >= PICKUP_REMINDER
const waiting = (state) => ordersOf(state).filter((o) => o.status === 'READY' && atStore(o) && !o.hold && readyAt(o) !== null)
export const pickupWork = (state) => waiting(state).filter((o) => overdue(state, o) || remind(state, o))
export function expirePickups(state) {
  let s = state
  for (const o of pickupWork(state)) {
    if (overdue(s, o)) {
      // an API that does not answer leaves the order waiting for the next run
      const r = shop.shopCall(s, { type: 'uncollected', orderId: o.orderId })
      if (r.ok) s = r.state
      continue
    }
    const who = after.customerOf(s, o)
    // the order mails go through notifications-sys-api with the client of orders-prc-api, as every order mail
    const client = s.clients.find((c) => c.name === 'orders-prc-api')
    const r = callApi(s, { env: ENV, app: 'notifications-sys-api', method: 'POST', path: '/emails', body: JSON.stringify({ email: who.email, name: who.name, orderId: o.orderId, subject: `Your Brightmart order ${o.orderId} is waiting for you` }), client: client?.name, clientId: client?.clientId, clientSecret: client?.clientSecret, inside: true })
    s = r.state
    if (r.response.status >= 200 && r.response.status < 300) s = { ...s, shop: { ...s.shop, orders: s.shop.orders.map((x) => (x.orderId === o.orderId ? { ...x, pickupReminder: s.clock } : x)) } }
  }
  return s
}
registerDailyJob({ id: 'pickup-window', app: STORE_APP, env: ENV, at: 0, every: HOUR, when: (s) => waiting(s).length > 0, run: expirePickups })

// ---------- loyalty ----------

export const members = (state) => membersIn(sor(state), ordersOf(state))

export const adjustPoints = (state, id, points, reason) =>
  act(state, 'loyalty', (s, ctx) => {
    const m = members(s).find((x) => x.id === id)
    need(m, `There is no member ${id}.`)
    need(!m.frozen, 'The account is frozen.')
    const n = Number(points)
    need(Number.isInteger(n) && n !== 0, 'Enter whole points, with a minus to take away.')
    need(reason?.trim(), 'Give a reason for the adjustment.')
    need(m.points + n >= 0, `The balance is ${m.points}, it cannot go below 0.`)
    const l = part(s, 'loyalty')
    l.entries = [...(l.entries ?? []), { id, t: s.clock, points: n, reason: reason.trim() }]
    ctx.log(`Loyalty event points.adjusted memberId=${id} points=${n} balance=${m.points + n}`)
    ctx.emit('loyalty.points-adjusted', { customerId: id, points: n, balance: m.points + n, reason: reason.trim(), email: m.email, name: m.name })
    return `${m.name} now has ${m.points + n} points.`
  })

export const toggleFreeze = (state, id) =>
  act(state, 'loyalty', (s, ctx) => {
    const l = part(s, 'loyalty')
    l.frozen = { ...l.frozen, [id]: !l.frozen?.[id] }
    ctx.log(`Loyalty event account.${l.frozen[id] ? 'frozen' : 'unfrozen'} memberId=${id}`, 'WARN')
    return `Account ${id} is ${l.frozen[id] ? 'frozen' : 'active'}.`
  })

export const enrolMember = (state, name, email) =>
  act(state, 'loyalty', (s, ctx) => {
    need(name?.trim() && /^\S+@\S+\.\S+$/.test(email ?? ''), 'Enter a name and an e-mail address.')
    need(!members(s).some((m) => m.email === email), 'That e-mail is a member already.')
    const id = `C-${100 + nextNo(s)}`
    const l = part(s, 'loyalty')
    l.members = [...(l.members ?? []), { id, name: name.trim(), email, opening: 0, since: when(s.clock).slice(0, 10) }]
    ctx.log(`Loyalty event member.enrolled memberId=${id}`)
    ctx.emit('customer.created', { customerId: id, name: name.trim(), email, tier: 'Bronze', origin: 'loyalty enrolment' }, { source: 'loyalty-sys-api' })
    return `${name.trim()} enrolled as ${id}.`
  })

// ---------- commerce platform (carts) ----------

const CARTS = [
  { id: 'K-55', customer: 'Mara Quinn', channel: 'web', items: [{ sku: 'H-100', qty: 2 }] },
  { id: 'K-61', customer: 'Tomas Berg', channel: 'mobile', items: [{ sku: 'H-200', qty: 1 }, { sku: 'H-500', qty: 1 }] },
  { id: 'K-64', customer: 'Guest', channel: 'web', items: [{ sku: 'H-400', qty: 3 }] },
]

export function carts(state) {
  const changed = sor(state).commerce ?? {}
  return CARTS.map((c) => {
    const cart = { status: 'OPEN', ...c, ...changed[c.id] }
    const lines = cart.items.map((i) => ({ ...i, name: productView(state, i.sku)?.name ?? i.sku, price: priceOf(state, i.sku).sale }))
    return { ...cart, lines, total: cents(lines.reduce((n, i) => n + i.price * i.qty, 0)) }
  })
}

const editCart = (state, id, fn) =>
  act(state, 'commerce', (s, ctx) => {
    const cart = carts(s).find((c) => c.id === id)
    need(cart?.status === 'OPEN', `Cart ${id} is not open.`)
    const { patch, text } = fn(cart)
    part(s, 'commerce')[id] = { ...sor(s).commerce?.[id], ...patch }
    ctx.log(`Commerce event cart.${text} cartId=${id}`)
    return `Cart ${id} ${text}.`
  })

export const setCartQty = (state, id, sku, qty) =>
  editCart(state, id, (cart) => {
    const n = Math.max(0, Math.floor(Number(qty) || 0))
    return { patch: { items: cart.items.map((i) => (i.sku === sku ? { ...i, qty: n } : i)).filter((i) => i.qty > 0) }, text: 'updated' }
  })
export const expireCart = (state, id) => editCart(state, id, () => ({ patch: { status: 'EXPIRED' }, text: 'expired' }))
