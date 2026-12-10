// The background life of Brightmart: other customers shop in the web shop and the mobile app, the warehouse works through
// the orders, the carrier scans the parcels, suppliers deliver and the back office reorders what runs low. Every action is
// a call of the real engine functions (brightmart-shop.js, brightmart-after.js, brightmart-sor.js, brightmart-control.js),
// so the logs, the events on Kafka, the queues, SQL Server, Snowflake and the SAP stock change as if a person had done it.
// A stopped app or system makes the activity fail as real traffic would: the error is in the logs of the apps, never
// worked around. The learner's own orders (customer C-7) are never touched.
//
// Pure: tick(state, minutes, rng?) -> state. `minutes` of practice time pass (the clock moves on); without rng, the
// randomness comes from the seed, so the same seed and the same calls give the same activity.
//
// state.bmTraffic = { pace: 'off' | 'quiet' | 'normal' | 'busy', seed, n, last: { t, text, ok } | null,
//   counts: { [kind]: number }, log: [{ t, kind, text, ok }], plans: { [orderId]: plan }, waits: { [key]: t },
//   seen: { [poId]: t }, pool: boolean, archived, ahead: ms the clock is ahead of the real time }
// (state.traffic is taken: it is the list of steady API traffic flows of the console, see platform.js)
import { deepClone } from './clone.js'
import { advance, MINUTE, stamp } from './platform.js'
import { runStep } from './landscape-run.js'
import { ensureOrgs, seedAccounts } from './platform-salesforce.js'
import { CANCELLABLE, CUSTOMER, PRODUCTS, productOf, SHOP_ENV, shopCall, shopStock } from './brightmart-shop.js'
import { isClosed, nextStage, orderOf, stagesOf } from './brightmart-after.js'
import { scanParcel } from './brightmart-sor.js'
import { inventory, openPurchaseOrders, replenish } from './brightmart-control.js'
import { orderPayload, publishAll } from './brightmart-events.js'
import { sendAsn } from './brightmart-inbound.js'
import { productIn, promosIn, quoteIn } from './platform-shop.js'
// the receiving and putaway of the warehouse handheld: pure functions over the state, no screen
import { putaway, putawayTasks, receive } from '../pages/handheld/tasks.js'

// what customers see of an article: the name the PIM published (the shop shows the same)
const articleName = (s, sku) => String(productIn(s.systemsOfRecord, sku)?.name ?? productOf(sku)?.name ?? sku).replace('Brightmart ', '')

export const PACES = [
  { id: 'off', name: 'Off', orders: 0, steps: 0, blurb: 'Nobody else uses Brightmart' },
  { id: 'quiet', name: 'Quiet', orders: 2, steps: 1, blurb: 'About 2 orders an hour' },
  { id: 'normal', name: 'Normal', orders: 6, steps: 1, blurb: 'About 6 orders an hour' },
  { id: 'busy', name: 'Busy', orders: 15, steps: 2, blurb: 'About 15 orders an hour' },
]
export const paceOf = (id) => PACES.find((p) => p.id === id) ?? PACES[0]
export const DEFAULT_PACE = 'off' // the learner switches it on: it grows the saved environment
// one real second is this many seconds of practice time, so a working day goes by in about an hour and a half
export const TIME_SCALE = 5

// The other customers. C-8 and C-9 are in Salesforce already; the loyalty members are added to Salesforce once, as the
// sales team would add accounts (seedAccounts), so customers-sys-api finds them.
export const POOL = [
  { id: 'C-8', name: 'Tess Harlow', email: 'tess.harlow@mail.example', city: 'Saltmere', country: 'Denmark', tier: 'Silver' },
  { id: 'C-9', name: 'Noel Brandt', email: 'noel.brandt@mail.example', city: 'Brightwater', country: 'Sweden', tier: null },
  { id: 'C-12', name: 'Tomas Berg', email: 'tomas.berg@mail.example', city: 'Harborview', country: 'Norway', tier: 'Silver' },
  { id: 'C-19', name: 'Aisha Rahman', email: 'aisha.rahman@mail.example', city: 'Saltmere', country: 'Denmark', tier: 'Bronze' },
  { id: 'C-23', name: 'Liam Doyle', email: 'liam.doyle@mail.example', city: 'Brightwater', country: 'Sweden', tier: 'Gold' },
]
const nameOf = (id) => POOL.find((c) => c.id === id)?.name ?? id
const isLearners = (o) => (o?.customerId ?? CUSTOMER.id) === CUSTOMER.id
const mine = (o) => !isLearners(o)

// how long a step of an order takes, in practice minutes (a little more or less for each order)
const DELAY = { event: 3, pick: 30, ship: 75, mail: 5, collected: 15, hub: 45, out: 60, pod: 45, ready: 60, here: 120, collect: 15, copies: 20 }
const SCAN_STEPS = ['collected', 'hub', 'out']
// the warehouse, the carrier and the back office look at their work every practice minute, one or two steps at a time
// (pace.steps): each step is a real call through the engine and can take a few hundred milliseconds, so they are spread out
const SLOT = 1
export const MAX_MINUTES = 12 * 60 // a tab that was asleep for long does not make up more than half a day at once
const RETRY = 30 // a step that failed is tried again after this many minutes
const KEEP_LOG = 40
const MAX_ORDERS = 40 // the shop keeps 50 orders: finished orders of other customers are archived first
const FULL = 45 // above this the other customers stop ordering, so the learner's own orders always have room

// ---------- randomness ----------

const hashOf = (text) => {
  let h = 2166136261
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return h >>> 0
}
// mulberry32: small and good enough for traffic
export function seeded(seed) {
  let a = hashOf(seed) || 1
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
// a fixed number in [0, 1) for a key, so the timing of an order does not depend on what else happens
const fixed = (seed, key) => seeded(`${seed}:${key}`)()
const pickOne = (rng, list) => list[Math.floor(rng() * list.length)]
const weighted = (rng, pairs) => {
  let r = rng() * pairs.reduce((n, [, w]) => n + w, 0)
  for (const [v, w] of pairs) if ((r -= w) < 0) return v
  return pairs.at(-1)[0]
}

// ---------- the settings ----------

export const trafficOf = (state) => ({ pace: DEFAULT_PACE, seed: 'brightmart', n: 0, last: null, counts: {}, log: [], plans: {}, waits: {}, seen: {}, pool: false, archived: 0, ahead: 0, ...state?.bmTraffic })
export const setPace = (state, pace) => ({ ...state, bmTraffic: { ...trafficOf(state), pace: paceOf(pace).id } })
export const setSeed = (state, seed) => ({ ...state, bmTraffic: { ...trafficOf(state), seed: String(seed), n: 0 } })

// what happened, for the screens: the newest first
export const activityOf = (state) => [...trafficOf(state).log].reverse()

function note(s, kind, text, ok = true) {
  const t = s.bmTraffic
  const entry = { t: s.clock, kind, text, ok }
  t.log = [...t.log, entry].slice(-KEEP_LOG)
  t.last = entry
  t.counts = { ...t.counts, [ok ? kind : 'failed']: (t.counts[ok ? kind : 'failed'] ?? 0) + 1 }
}
const withTraffic = (s, t) => ({ ...s, bmTraffic: t })
// apply an engine result and keep the traffic part of this tick
const take = (s, next) => withTraffic(next, s.bmTraffic)

// ---------- the customers ----------

// The pool in Salesforce, once: an account and a contact in every org, as the console's own customers are
function withPool(s) {
  if (s.bmTraffic.pool) return s
  const t = { ...s.bmTraffic, pool: true }
  if (!s.salesforce) return withTraffic(s, t)
  const d = deepClone(s)
  ensureOrgs(d)
  for (const [name, org] of Object.entries(d.salesforce.orgs ?? {})) {
    const known = new Set((org.records?.Account ?? []).map((a) => a.Brightmart_Customer_Id__c))
    for (const c of POOL.filter((x) => !known.has(x.id))) {
      const [account] = seedAccounts(d, name, [{ Name: c.name, Type: 'Customer', BillingCity: c.city, BillingCountry: c.country, Brightmart_Customer_Id__c: c.id, Loyalty_Tier__c: c.tier }], 'Account', 'sales.ops@brightmart.example')
      const [first, last] = c.name.split(' ')
      if (account?.success) seedAccounts(d, name, [{ FirstName: first, LastName: last, Email: c.email, AccountId: account.id }], 'Contact', 'sales.ops@brightmart.example')
    }
  }
  return withTraffic(d, t)
}

const DEPARTMENT_WEIGHT = { 'fruit-veg': 4, bakery: 3, 'dairy-eggs': 4, drinks: 3, pantry: 3, frozen: 2, household: 2, care: 1 }

// A basket a customer could really put together: only what the shop shows in stock, nothing chilled by parcel
function basketOf(rng, stock, fulfilment) {
  const lines = weighted(rng, [[1, 3], [2, 4], [3, 3], [4, 2], [5, 1]])
  const items = []
  for (let i = 0; i < lines * 3 && items.length < lines; i++) {
    const p = weighted(rng, PRODUCTS.map((x) => [x, DEPARTMENT_WEIGHT[x.department] ?? 1]))
    if (items.some((x) => x.sku === p.sku) || (fulfilment === 'ship' && p.chilled)) continue
    const qty = weighted(rng, [[1, 6], [2, 3], [3, 1]])
    if ((stock[p.sku] ?? 0) >= qty) items.push({ sku: p.sku, qty })
  }
  return items
}

const CHANNEL = { web: { as: 'Brightmart Web Shop', app: 'web-shop-exp-api', name: 'web shop' }, mobile: { as: 'Brightmart Mobile App', app: 'mobile-app-exp-api', name: 'mobile app' } }
const failedText = (step) => (step?.failed ?? []).map((f) => `${f.app} ${f.stopped ? 'stopped' : f.status || 'no answer'}`).join(', ')
const parse = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// A customer of the pool looks at an article and pays for a basket, through the Experience API of the channel
function placeOrder(s0, rng) {
  let s = withPool(s0)
  const customer = pickOne(rng, POOL)
  const channel = rng() < 0.45 ? 'mobile' : 'web'
  const fulfilment = weighted(rng, [['delivery', 50], ['pickup', 20], ['curbside', 10], ['ship', 20]])
  const ch = CHANNEL[channel]
  // the product page: the customer looks before buying (this also gives the shop its data on the first call)
  const first = PRODUCTS[Math.floor(rng() * PRODUCTS.length)]
  const look = shopCall(s, { type: 'product', channel, sku: first.sku })
  s = take(s, look.state)
  if (!look.ok) {
    note(s, 'order', `${customer.name} could not open ${articleName(s, first.sku)} in the ${ch.name}: ${look.status || 'no answer'}${failedText(look.step) ? ` (${failedText(look.step)})` : ''}`, false)
    return s
  }
  const items = basketOf(rng, shopStock(s), fulfilment)
  if (!items.length) {
    note(s, 'browse', `${customer.name} looked around the ${ch.name} and found nothing in stock to buy`)
    return s
  }
  // a customer with a code has one the price engine runs now and that fits the basket: the one that saves the most
  // (quoteIn prices it with the live price book, as the checkout will). The same draw of rng as before, so a seed gives
  // the same activity.
  const best = promosIn(s.systemsOfRecord)
    .filter((x) => x.active !== false)
    .map((x) => ({ code: x.code, off: quoteIn(s.systemsOfRecord, items, fulfilment, x.code).discount }))
    .filter((x) => x.off > 0)
    .sort((a, b) => b.off - a.off)[0]
  const promo = rng() < 0.2 ? best?.code : undefined
  const body = { cartId: `K-${200 + (s.bmTraffic.n % 800)}`, payment: rng() < 0.15 ? 'wallet' : 'card', customerId: customer.id, items, fulfilment, substitutions: rng() < 0.55, ...(promo && { promo }), ...(channel === 'mobile' && { channel }) }
  const trace = { steps: [] }
  const next = runStep(s, SHOP_ENV, {}, { kind: 'api', title: `${channel === 'mobile' ? 'Phone' : 'Web'}: ${customer.name} pays`, as: ch.as, app: ch.app, m: 'POST', p: () => '/checkout', keep: 6000, body: () => JSON.stringify(body) }, {}, trace)
  const step = trace.steps[0] ?? {}
  const status = step.res?.status ?? 0
  const data = parse(step.res?.body)
  const ok = status >= 200 && status < 300
  const order = ok && data?.orderId ? orderOf(next, data.orderId) : null
  // the business event of the checkout, as the shop publishes it (brightmart-shop.js)
  const sync = (step.landed ?? []).filter((r) => !/modified by -$/.test(r.text)).map((r) => ({ system: r.system, text: r.text, by: r.by }))
  const base = { cid: step.cid, source: ch.app }
  const events = order
    ? [{ ...base, type: 'order.placed', source: 'orders-prc-api', sync, payload: orderPayload(order) }]
    : status === 402 || data?.status === 'DECLINED'
      ? [{ ...base, type: 'payment.declined', source: 'payments-sys-api', sync, payload: { orderId: data?.orderId ?? null, customerId: customer.id, channel, amount: data?.amount ?? null, reason: data?.reason ?? 'declined', message: data?.message ?? '' } }]
      : []
  const published = events.length ? publishAll(next, events) : next
  s = take(s, { ...published, shop: published.shop && { ...published.shop, stock: shopStock(published) } })
  const lines = items.map((i) => `${i.qty} x ${articleName(s, i.sku)}`).join(', ')
  if (order) {
    note(s, 'order', `${customer.name} ordered in the ${ch.name}: ${order.orderId}, ${lines}, ${fulfilment}, EUR ${Number(order.total).toFixed(2)}`)
    // what this customer will do later: a few cancel, a few send it back
    const fate = rng()
    s.bmTraffic.plans = { ...s.bmTraffic.plans, [order.orderId]: { channel, ...(fate < 0.07 && { cancelAfter: 10 + Math.floor(rng() * 50) }), ...(fate > 0.95 && { returnAfter: 60 + Math.floor(rng() * 240) }) } }
  } else if (status === 402 || data?.status === 'DECLINED') note(s, 'declined', `${customer.name}'s payment was declined in the ${ch.name}: ${data?.message ?? 'declined'}`, false)
  else if (status === 409) note(s, 'refused', `${customer.name} could not order in the ${ch.name}: ${data?.message ?? 'refused'}`)
  else note(s, 'order', `${customer.name}'s order in the ${ch.name} failed: ${status || 'no answer'}${failedText(step) ? ` (${failedText(step)})` : ''}`, false)
  return s
}

// ---------- after the order ----------

const lastT = (s, o) => Math.max(o.placedAt ?? 0, ...Object.values(o.journey ?? {}).map((e) => e?.t ?? 0), ...(s.systemsOfRecord?.carriers?.[o.orderId] ?? []).map((x) => x.t ?? 0))
const dueIn = (seed, o, id) => DELAY[id] * MINUTE * (0.6 + 0.8 * fixed(seed, `${o.orderId}:${id}`))
const waiting = (s, key) => (s.bmTraffic.waits[key] ?? -1) > s.clock
const wait = (s, key) => void (s.bmTraffic.waits = { ...s.bmTraffic.waits, [key]: s.clock + RETRY * MINUTE })
const unwait = (s, key) => {
  if (!(key in s.bmTraffic.waits)) return
  const { [key]: _, ...rest } = s.bmTraffic.waits
  s.bmTraffic.waits = rest
}

// The next thing that happens to an order of another customer, when it is due: a carrier scan before the delivery,
// otherwise the next stage of "After the order". Returns the state, or null when nothing was due.
function progress(s, o) {
  const next = stagesOf(s, o).find((x) => x.next)
  if (!next || o.hold || waiting(s, o.orderId)) return null
  const since = s.clock - lastT(s, o)
  // the parcel goes through the carrier's network before the driver hands it over
  if (next.id === 'pod') {
    const scans = (s.systemsOfRecord?.carriers?.[o.orderId] ?? []).map((x) => x.scan)
    const scan = SCAN_STEPS.find((x) => !scans.includes(x))
    if (scan) {
      if (since < dueIn(s.bmTraffic.seed, o, scan)) return null
      const r = scanParcel(s, o.orderId, scan)
      const after = take(s, r.state)
      if (r.ok) note(after, 'scan', `Carrier: ${r.message.replace(/\.$/, '')} (${o.orderId})`)
      else {
        note(after, 'scan', `Carrier scan of ${o.orderId} failed: ${r.message}`, false)
        wait(after, o.orderId)
      }
      return after
    }
  }
  if (since < dueIn(s.bmTraffic.seed, o, next.id)) return null
  const { state, event } = nextStage(s, o.orderId)
  if (!event) return null
  const after = take(s, state)
  if (event.blocked) {
    note(after, 'stage', `${o.orderId} (${nameOf(o.customerId)}): ${event.title} did not happen. ${String(event.what ?? '').split('. ')[0]}`, false)
    wait(after, o.orderId)
  } else {
    note(after, 'stage', `${o.orderId} (${nameOf(o.customerId)}): ${event.title}`)
    unwait(after, o.orderId)
  }
  return after
}

// A customer of the pool cancels, or sends back, an order as planned when it was placed
function changeOfMind(s, o) {
  const plan = s.bmTraffic.plans[o.orderId]
  if (!plan || waiting(s, `${o.orderId}:mind`)) return null
  const since = s.clock - (o.placedAt ?? 0)
  const type = plan.cancelAfter !== undefined && CANCELLABLE.includes(o.status) && since >= plan.cancelAfter * MINUTE ? 'cancel' : plan.returnAfter !== undefined && o.status === 'DELIVERED' && s.clock - lastT(s, o) >= plan.returnAfter * MINUTE ? 'return' : null
  if (!type) return null
  const r = shopCall(s, { type, channel: plan.channel ?? 'web', orderId: o.orderId })
  const after = take(s, r.state)
  const who = nameOf(o.customerId)
  if (r.ok || r.status === 409) {
    const { [o.orderId]: _, ...rest } = after.bmTraffic.plans
    after.bmTraffic.plans = rest
  }
  if (r.ok) note(after, type === 'cancel' ? 'cancel' : 'return', `${who} ${type === 'cancel' ? 'cancelled' : 'returned'} ${o.orderId}${r.data?.refundId ? `, refund ${r.data.refundId}` : ''}`)
  else if (r.status === 409) note(after, 'refused', `${who} could not ${type} ${o.orderId}: ${r.data?.message ?? 'refused'}`)
  else {
    note(after, type === 'cancel' ? 'cancel' : 'return', `${who} tried to ${type} ${o.orderId}: ${r.status || 'no answer'}${failedText(r.step) ? ` (${failedText(r.step)})` : ''}`, false)
    wait(after, `${o.orderId}:mind`)
  }
  return after
}

// ---------- the back office and the suppliers ----------

// A supplier delivers an open purchase order a few hours after it was sent: first its shipping notice (EDI 856), then
// the truck half an hour later, received at the door against the notice; the dock team puts the pallet away after that.
// Pallets of the learner's own receipts are left for the learner.
const DOCK = 'dock-team'
function deliveries(s) {
  const open = openPurchaseOrders(s)
  const seen = { ...s.bmTraffic.seen }
  for (const po of open) seen[po.id] ??= s.clock
  for (const id of Object.keys(seen)) if (!open.some((po) => po.id === id)) delete seen[id]
  s.bmTraffic.seen = seen
  const pallet = putawayTasks(s).find((t) => t.by === DOCK && s.clock - t.t >= 20 * MINUTE && !waiting(s, t.lpn))
  if (pallet) {
    const r = putaway(s, { lpn: pallet.lpn, bin: pallet.to, user: DOCK })
    const after = take(s, r.state)
    if (r.ok) note(after, 'putaway', `${pallet.lpn} put away in ${pallet.to}: ${pallet.qty} x ${pallet.name}`)
    else {
      note(after, 'putaway', `${pallet.lpn} could not be put away: ${r.message}`, false)
      wait(after, pallet.lpn)
    }
    return after
  }
  const po = open.find((x) => s.clock - seen[x.id] >= (120 + 120 * fixed(s.bmTraffic.seed, x.id)) * MINUTE && !waiting(s, x.id) && x.items.length)
  if (!po) return null
  const line = po.items.find((i) => i.asnQty > 0)
  // nothing announced that is not received yet: the supplier sends the notice of what is still due
  if (!line) {
    const a = sendAsn(s, { poId: po.id, eta: stamp(s.clock).slice(0, 10) })
    const after = take(s, a.state)
    note(after, 'asn', a.ok ? `Northwind Supplies announced a delivery for ${po.id}: ${a.summary}` : `The shipping notice of ${po.id} failed: ${a.summary}`, a.ok)
    // the truck is on the road: the receipt follows on a later visit
    wait(after, po.id)
    return after
  }
  const { sku, asnQty: qty } = line
  const r = receive(s, { poId: po.id, sku, qty, user: DOCK })
  const after = take(s, r.state)
  if (r.ok) note(after, 'receipt', `Northwind Supplies delivered ${qty} x ${articleName(after, sku)} for ${po.id}`)
  else {
    note(after, 'receipt', `The delivery of ${po.id} could not be booked: ${r.message}`, false)
    wait(after, po.id)
  }
  return after
}

// The back office reorders an article that is at or below its reorder point and has nothing on order
function reorder(s) {
  const low = inventory(s).find((x) => x.inSap && (x.status === 'low' || x.status === 'out') && x.onOrder === 0 && !waiting(s, `po:${x.sku}`))
  if (!low) return null
  const r = replenish(s, { sku: low.sku, qty: low.suggested })
  const after = take(s, r.state)
  if (r.ok) note(after, 'po', `Back office reordered ${low.suggested} x ${low.name} (${low.available} left): ${r.message}`)
  else {
    note(after, 'po', `Reorder of ${low.name} failed: ${r.message}`, false)
    wait(after, `po:${low.sku}`)
  }
  return after
}

// A customer looks where the parcel is
function track(s, rng) {
  const open = (s.shop?.orders ?? []).filter((o) => mine(o) && ['CONFIRMED', 'PICKING', 'IN_TRANSIT', 'READY'].includes(o.status))
  if (!open.length) return null
  const o = pickOne(rng, open)
  const r = shopCall(s, { type: 'tracking', channel: s.bmTraffic.plans[o.orderId]?.channel ?? 'mobile', orderId: o.orderId })
  const after = take(s, r.state)
  note(after, 'tracking', r.ok ? `${nameOf(o.customerId)} looked up ${o.orderId}: ${r.data?.status ?? 'answered'}` : `${nameOf(o.customerId)} could not track ${o.orderId}: ${r.status || 'no answer'}${failedText(r.step) ? ` (${failedText(r.step)})` : ''}`, r.ok)
  return after
}

// The shop keeps its last 50 orders. Before it is full, the oldest finished orders of other customers are archived, so
// the learner's own orders are never the ones that drop out.
function archive(s) {
  const orders = s.shop?.orders ?? []
  if (orders.length <= MAX_ORDERS) return s
  const done = (o) => mine(o) && (o.status === 'CANCELLED' || o.status === 'RETURNED' || (o.status === 'DELIVERED' && !stagesOf(s, o).some((x) => x.next) && s.bmTraffic.plans[o.orderId]?.returnAfter === undefined))
  const drop = new Set(orders.filter(done).slice(0, orders.length - MAX_ORDERS).map((o) => o.orderId))
  if (!drop.size) return s
  const plans = Object.fromEntries(Object.entries(s.bmTraffic.plans).filter(([id]) => !drop.has(id)))
  // the carrier's scans of these parcels go with them. (The SAP sales orders stay: SAP counts the stock from them.)
  const carriers = s.systemsOfRecord?.carriers && Object.fromEntries(Object.entries(s.systemsOfRecord.carriers).filter(([id]) => !drop.has(id)))
  return {
    ...s,
    shop: { ...s.shop, orders: orders.filter((o) => !drop.has(o.orderId)) },
    ...(carriers && { systemsOfRecord: { ...s.systemsOfRecord, carriers } }),
    bmTraffic: { ...s.bmTraffic, plans, archived: s.bmTraffic.archived + drop.size },
  }
}

// the work of one slot: at most `most` steps, so one tick never does much at once. The rare jobs of the back office
// and the suppliers go first, then the oldest orders.
function work(s, rng, most) {
  let state = s
  let done = 0
  const one = (next) => {
    if (!next) return false
    state = next
    done += 1
    return true
  }
  one(deliveries(state)) || one(reorder(state))
  if (done < most && rng() < 0.03) one(track(state, rng))
  for (const o of [...(state.shop?.orders ?? [])].filter(mine)) {
    if (done >= most) break
    const now = orderOf(state, o.orderId)
    if (now && !isClosed(now)) one(changeOfMind(state, now) ?? progress(state, now))
  }
  return state
}

// ---------- the clock ----------

const moveTo = (s, t) => (s.clock < t ? take(s, advance(s, t - s.clock)) : s)

// `minutes` of practice time pass with the activity of the pace. Returns the new state.
export function tick(state, minutes, rng) {
  const t0 = trafficOf(state)
  const pace = paceOf(t0.pace)
  const asked = Math.max(0, Math.min(Number(minutes) || 0, MAX_MINUTES)) * MINUTE
  if (pace.id === 'off' || !asked) return state
  // each action moves the clock on a little by itself; that time is taken off the next spans, so the practice clock
  // keeps to the pace of the real one
  const ahead = Math.max(0, t0.ahead ?? 0)
  if (ahead >= asked) return { ...state, bmTraffic: { ...t0, ahead: ahead - asked } }
  const span = asked - ahead
  const random = rng ?? seeded(`${t0.seed}:${t0.n}`)
  let s = { ...state, bmTraffic: { ...t0, n: t0.n + 1 } }
  const start = s.clock
  const end = start + span
  // when the customers order: about pace.orders an hour (one draw for each minute of the clock in the span)
  const points = []
  for (let t = Math.ceil(start / MINUTE) * MINUTE; t < end; t += MINUTE) if (random() < pace.orders / 60) points.push({ t: Math.min(end - 1, t + Math.floor(random() * MINUTE)), kind: 'order' })
  // the warehouse, the carrier and the back office look at their work at the slots of the clock
  for (let t = Math.ceil(start / (SLOT * MINUTE)) * SLOT * MINUTE; t < end; t += SLOT * MINUTE) points.push({ t, kind: 'work' })
  points.sort((a, b) => a.t - b.t || (a.kind === 'work') - (b.kind === 'work'))
  let full = false
  for (const p of points) {
    s = moveTo(s, p.t)
    if (p.kind === 'order') {
      if ((s.shop?.orders?.length ?? 0) >= MAX_ORDERS) s = archive(s)
      if ((s.shop?.orders?.length ?? 0) >= FULL) {
        if (!full) note(s, 'busy', 'Customers are turned away: the shop has too many open orders')
        full = true
        continue
      }
      s = placeOrder(s, random)
    } else s = work(s, random, pace.steps)
  }
  s = archive(moveTo(s, end))
  const waits = Object.fromEntries(Object.entries(s.bmTraffic.waits).filter(([, t]) => t > s.clock))
  return { ...s, bmTraffic: { ...s.bmTraffic, waits, ahead: Math.min(MAX_MINUTES * MINUTE, s.clock - end) } }
}

// Counts of the activity for the screens
export function summary(state) {
  const t = trafficOf(state)
  const orders = (state?.shop?.orders ?? []).filter(mine)
  return { pace: t.pace, last: t.last, counts: t.counts, open: orders.filter((o) => !isClosed(o) && o.status !== 'DELIVERED').length, customers: new Set(orders.map((o) => o.customerId)).size, openPos: openPurchaseOrders(state).length, archived: t.archived }
}
