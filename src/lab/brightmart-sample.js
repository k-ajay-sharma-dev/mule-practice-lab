// Sample work for the shared practice environment, so every Brightmart app has something to show: orders at each
// stage of the warehouse, a parcel delivered and one on the road, purchase orders, a wholesale order and till sales.
// It is all made by the same engines the apps use, so the records agree across the systems. Added once.
// The labs start from their own states and do not get it.
import { operationOf } from './brightmart-ops.js'
import { recordStop, routeOf, startRoute } from './brightmart-driver.js'
import { sale } from './brightmart-pos.js'
import { shopCall } from './brightmart-shop.js'
import { confirmPick, createWave, packOrder, releaseWave, shipOrder, wmsWaves } from './brightmart-sor.js'

// each order and how far it gets
const ORDERS = [
  { stage: 'delivered', items: [{ sku: 'H-100', qty: 2 }, { sku: 'H-200', qty: 1 }] },
  { stage: 'transit', items: [{ sku: 'H-300', qty: 1 }, { sku: 'H-100', qty: 1 }] },
  { stage: 'transit', channel: 'mobile', items: [{ sku: 'H-200', qty: 3 }] },
  { stage: 'packed', items: [{ sku: 'H-100', qty: 4 }] },
  { stage: 'picked', channel: 'mobile', items: [{ sku: 'H-300', qty: 2 }] },
  { stage: 'picking', items: [{ sku: 'H-200', qty: 1 }, { sku: 'H-300', qty: 1 }] },
  { stage: 'new', fulfilment: 'pickup', items: [{ sku: 'H-100', qty: 1 }] },
]
const LEVEL = { new: 0, picking: 1, picked: 2, packed: 3, transit: 4, delivered: 4 }

// a step that is refused leaves the state as it was: the sample is only as full as the environment allows
const step = (state, run) => {
  try {
    const r = run(state)
    return r?.ok ? r.state : state
  } catch {
    return state
  }
}

function addOrder(state, spec) {
  let s = state
  let orderId
  try {
    const r = shopCall(s, { type: 'checkout', items: spec.items, fulfilment: spec.fulfilment ?? 'delivery', channel: spec.channel })
    if (!r.ok) return s
    s = r.state
    orderId = r.data?.orderId
  } catch {
    return state
  }
  const level = LEVEL[spec.stage]
  if (!orderId || level < 1) return s
  s = step(s, (x) => createWave(x, [orderId]))
  const wave = wmsWaves(s)[0]?.id
  s = step(s, (x) => releaseWave(x, wave))
  if (level >= 2) s = step(s, (x) => confirmPick(x, orderId))
  if (level >= 3) s = step(s, (x) => packOrder(x, orderId, 1, 2.5))
  if (level >= 4) s = step(s, (x) => shipOrder(x, orderId))
  return s
}

// a wholesale order, kept in the list of the partner portal the way its Order button keeps it
function wholesaleOrder(state) {
  const op = operationOf('b2b-order')
  const values = Object.fromEntries(op.fields.map((f) => [f.key, f.default]))
  try {
    const r = op.run(state, values)
    if (!r.ok || !r.out?.orderId) return state
    const { orderId, customerId, unitPrice, listPrice, discount, caseQty, cases, total, salesOrder, soldTo } = r.out
    const record = {
      id: orderId, orderId, op: op.id, title: op.title, values, meta: {}, ok: true, summary: r.summary, hops: r.hops, records: r.records ?? [], apps: r.apps ?? [],
      t: state.clock, at: new Date().toISOString(), by: 'sample', byName: 'Sample data', notes: [],
      partner: values.partner, customerId, sku: values.sku, qty: Number(values.qty), unitPrice, listPrice, discount, caseQty, cases, total, salesOrder, soldTo, status: 'CONFIRMED',
    }
    return { ...r.state, wholesale: { ...r.state.wholesale, seq: 1, orders: [record] } }
  } catch {
    return state
  }
}

const operation = (state, id, values) => step(state, (s) => operationOf(id).run(s, values))

export function withSampleData(state) {
  if (state.sample) return state
  // somebody has worked in it already: leave their records alone
  if (state.shop?.orders?.length) return { ...state, sample: true }
  let s = state
  for (const spec of ORDERS) s = addOrder(s, spec)
  // the driver takes the van out and hands over the first parcel
  s = step(s, (x) => startRoute(x, { user: 'pavel.marsh' }))
  const first = routeOf(s).todo[0]?.orderId
  s = step(s, (x) => recordStop(x, { orderId: first, outcome: 'delivered', receiver: 'Mara Quinn', user: 'pavel.marsh' }))
  s = operation(s, 'purchase-order', { sku: 'H-100', qty: 40 })
  s = operation(s, 'purchase-order', { sku: 'H-300', qty: 24 })
  s = wholesaleOrder(s)
  s = step(s, (x) => sale(x, { store: 'S-12', cashier: 'sam.okafor', lines: [{ sku: 'H-100', qty: 2 }, { sku: 'H-200', qty: 1 }], payment: { method: 'cash', tendered: 50 } }))
  s = step(s, (x) => sale(x, { store: 'S-12', cashier: 'sam.okafor', lines: [{ sku: 'H-300', qty: 1 }], payment: { method: 'card' } }))
  // nobody made these calls just now: Live trace starts empty
  return { ...s, sample: true, shopTrace: [] }
}
