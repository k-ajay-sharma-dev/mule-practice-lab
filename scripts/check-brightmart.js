// Brightmart regression suite: the business rules of the retailer that broke once and must stay fixed. Every section
// starts from a fresh practice console, drives the shop, the warehouse, the payment provider, the bus, the till and the
// sign-in the way the screens do, and checks what every system says afterwards. Runs every section even when one
// fails, lists each failed assertion, and exits 1 if there was any.
import assert from 'node:assert/strict'
import { openConsole } from '../src/lab/platform-project.js'
import { advance, DAY, finishDeploys, HOUR, MINUTE, setBackend, startApp, stopApp } from '../src/lab/platform.js'
import { fillSap } from '../src/lab/platform-sap.js'
import { shopCall, stockOf, PRODUCTS, CUSTOMER, signInFailed } from '../src/lab/brightmart-shop.js'
import * as sor from '../src/lab/brightmart-sor.js'
import * as after from '../src/lab/brightmart-after.js'
import * as ctl from '../src/lab/brightmart-control.js'
import * as ev from '../src/lab/brightmart-events.js'
import * as ops from '../src/lab/brightmart-ops.js'
import * as sc from '../src/lab/brightmart-scenarios.js'
import * as tr from '../src/lab/brightmart-traffic.js'
import * as POS from '../src/lab/brightmart-pos.js'
import * as DB from '../src/lab/platform-db.js'
import * as IN from '../src/lab/brightmart-inbound.js'
import * as customer from '../src/pages/brightmart/customer.js'

const started = performance.now()
const failures = []
let passed = 0
let section = ''
// check(cond, message): a failed check is listed, the section goes on
const check = (cond, message) => {
  if (cond) passed += 1
  else failures.push(`[${section}] ${message}`)
  return Boolean(cond)
}
// run one section: an exception fails the section, not the suite
const part = (name, fn) => {
  section = name
  const t0 = performance.now()
  try {
    fn()
  } catch (e) {
    failures.push(`[${name}] threw: ${e?.stack?.split('\n').slice(0, 3).join(' | ') ?? e}`)
  }
  if (process.env.BM_TIMES) console.log(`${((performance.now() - t0) / 1000).toFixed(1)} s  ${name}`)
}

const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005
const money = (n) => Number(n ?? 0).toFixed(2)

// a driver over one state: shop calls advance the clock a minute, like the screens
function driver() {
  const d = { s: openConsole() }
  d.call = (op) => {
    const r = shopCall(d.s, op)
    d.s = advance(r.state, MINUTE)
    return r
  }
  d.step = (r, label) => {
    assert.ok(r?.ok, `${label} failed: ${r?.message ?? r?.summary ?? JSON.stringify(r).slice(0, 200)}`)
    d.s = r.state
  }
  d.order = (items, extra = {}) => {
    const r = d.call({ type: 'checkout', items, ...extra })
    assert.ok(r.ok && r.data?.orderId, `checkout of ${JSON.stringify(items)} answered ${r.status} ${JSON.stringify(r.data)}`)
    return r.data.orderId
  }
  d.pay = (id) => sor.payments(d.s).find((p) => p.orderId === id)
  d.capture = (id) => {
    const p = d.pay(id)
    d.step(sor.capture(d.s, p.paymentId, p.authorised), `capture ${id}`)
  }
  d.toPicking = (id) => {
    d.step(sor.createWave(d.s, [id]), `wave ${id}`)
    d.step(sor.releaseWave(d.s, sor.wmsWaves(d.s)[0].id), `release wave of ${id}`)
  }
  d.ship = (id) => {
    d.toPicking(id)
    d.step(sor.confirmPick(d.s, id), `pick ${id}`)
    d.step(sor.packOrder(d.s, id, 1, 2), `pack ${id}`)
    d.step(sor.shipOrder(d.s, id), `ship ${id}`)
  }
  d.deliver = (id) => {
    d.ship(id)
    d.step(sor.scanParcel(d.s, id, 'delivered', 'Mara'), `delivery scan ${id}`)
  }
  d.sales = (id) => d.s.sap.orders[d.s.shop.sales[id]]
  d.u = (sku) => d.s.sap.materials[sku]?.unrestricted
  d.order0 = (id) => d.s.shop.orders.find((o) => o.orderId === id)
  d.refundDocs = (refundIds) => (d.s.sap.docs ?? []).filter((x) => /Refund/.test(x.text ?? '') && refundIds.some((r) => (x.text ?? '').includes(r)))
  return d
}

// the refund of one order is the same amount in the PSP, on the bus and in SAP FI, and never more than was captured
function sameRefundEverywhere(d, id, label) {
  const p = d.pay(id)
  check(p, `${label}: ${id} has a payment`)
  if (!p) return
  check(p.refunded <= p.captured + 0.005, `${label}: ${id} refunded ${money(p.refunded)} but only ${money(p.captured)} was captured`)
  // before the capture a short pick lowers what is due (a row without afterCapture): no money moves, nothing to compare
  const real = p.captured > 0 ? p.refunds : []
  const sumPsp = p.refunds.reduce((n, r) => n + r.amount, 0)
  if (p.captured > 0) check(near(sumPsp, p.refunded), `${label}: ${id} PSP refund rows sum to ${money(sumPsp)}, refunded says ${money(p.refunded)}`)
  for (const r of real) {
    const evs = ev.eventsFor(d.s, { orderId: id, type: 'payment.refunded' }).filter((e) => e.payload.refundId === r.id)
    check(evs.length === 1, `${label}: refund ${r.id} of ${id} has ${evs.length} payment.refunded events, expected 1`)
    if (evs[0]) check(near(evs[0].payload.amount, r.amount), `${label}: refund ${r.id} event says ${money(evs[0].payload.amount)}, PSP says ${money(r.amount)}`)
    const docs = d.refundDocs([r.id])
    check(docs.length === 1, `${label}: refund ${r.id} has ${docs.length} SAP FI documents, expected 1`)
    if (docs[0]) check(near(docs[0].amount, r.amount), `${label}: refund ${r.id} SAP FI says ${money(docs[0].amount)}, PSP says ${money(r.amount)}`)
  }
}
const allRefundIds = (s) => sor.payments(s).flatMap((p) => p.refunds.map((r) => r.id))
const uniqueIds = (s, label) => {
  const ids = allRefundIds(s)
  const dup = ids.filter((x, i) => ids.indexOf(x) !== i)
  check(dup.length === 0, `${label}: refund ids used twice: ${[...new Set(dup)].join(', ')}`)
}

// inventory figures: Operations inventory = SAP unrestricted = WMS rows, reserved = allocated, available = what the shop sells
function sameStock(d, label) {
  const inv = ctl.inventory(d.s)
  const rows = sor.stockRows(d.s)
  const bad = []
  for (const p of PRODUCTS) {
    const m = d.s.sap?.materials?.[p.sku]
    if (!m) continue
    const i = inv.find((x) => x.sku === p.sku)
    const w = rows.find((x) => x.sku === p.sku)
    if (!i || !w) {
      bad.push(`${p.sku} missing in ${!i ? 'inventory' : 'WMS rows'}`)
      continue
    }
    if (!(i.onHand === m.unrestricted && w.onHand === m.unrestricted && i.reserved === w.allocated && i.available === stockOf(d.s, p.sku) && i.available >= 0))
      bad.push(`${p.sku} inventory ${i.onHand}/${i.reserved}/${i.available}, SAP unrestricted ${m.unrestricted}, WMS ${w.onHand}/${w.allocated}, shop ${stockOf(d.s, p.sku)}`)
  }
  check(bad.length === 0, `stock figures differ after ${label}: ${bad.join('; ')}`)
}

// ---------- 1. refunds: capped, one amount everywhere, unique ids ----------
part('refund after goodwill', () => {
  const d = driver()
  const id = d.order([{ sku: 'H-603', qty: 2 }])
  d.deliver(id)
  const p = d.pay(id)
  d.step(sor.refund(d.s, p.paymentId, 5, 'Goodwill'), 'goodwill refund')
  const r = d.call({ type: 'return', orderId: id })
  check(r.ok, `return of ${id} answered ${r.status}`)
  const left = p.captured - 5
  check(near(r.data?.refunded, left), `return API refunded ${money(r.data?.refunded)}, expected captured minus goodwill ${money(left)}`)
  const ev1 = ev.eventsFor(d.s, { orderId: id, type: 'payment.refunded' }).find((e) => e.payload.refundId === r.data?.refundId)
  check(ev1 && near(ev1.payload.amount, r.data?.refunded), `payment.refunded of the return says ${money(ev1?.payload.amount)}, API says ${money(r.data?.refunded)}`)
  const after2 = d.pay(id)
  check(near(after2.refunded, after2.captured), `PSP refunded ${money(after2.refunded)} of ${money(after2.captured)} captured`)
  sameRefundEverywhere(d, id, 'goodwill + return')
  uniqueIds(d.s, 'goodwill + return')
})

part('refund above what is left is refused', () => {
  const d = driver()
  const id = d.order([{ sku: 'H-603', qty: 1 }])
  d.deliver(id)
  const p = d.pay(id)
  const over = sor.refund(d.s, p.paymentId, p.captured + 1, 'Goodwill')
  check(!over.ok, `a refund of ${money(p.captured + 1)} on ${money(p.captured)} captured was accepted`)
})

part('cancel after capture and goodwill', () => {
  const d = driver()
  d.call({ type: 'product', sku: 'H-100' })
  d.s.shop.seq = 399 // a busy shop: the refund counter must not depend on the order counter
  const a = d.order([{ sku: 'H-102', qty: 1 }])
  const b = d.order([{ sku: 'H-102', qty: 2 }])
  d.capture(a)
  d.capture(b)
  const pb = d.pay(b)
  d.step(sor.refund(d.s, pb.paymentId, 0.5, 'Goodwill'), 'goodwill on b')
  const ra = d.call({ type: 'cancel', orderId: a })
  check(ra.ok && ra.data?.refundId, `cancel of captured ${a} gives a refund id (got ${JSON.stringify(ra.data)})`)
  const rb = d.call({ type: 'cancel', orderId: b })
  check(rb.ok && near(rb.data?.refunded, pb.captured - 0.5), `cancel of ${b} refunded ${money(rb.data?.refunded)}, expected ${money(pb.captured - 0.5)}`)
  for (const id of [a, b]) sameRefundEverywhere(d, id, 'cancel after capture')
  uniqueIds(d.s, 'cancel after capture')
})

part('partial store returns (Operations)', () => {
  const d = driver()
  const id = d.order([{ sku: 'H-200', qty: 1 }])
  d.deliver(id)
  const cap = d.pay(id).captured
  const ret = (amount) => {
    const out = ops.operationOf('store-return').run(d.s, { orderId: id, customerId: 'C-7', amount, reason: 'damaged' })
    d.s = out.state
    return out
  }
  let out = ret(2)
  check(out.ok, `partial store return of 2.00 failed: ${out.summary}`)
  check(near(d.pay(id).refunded, 2), `partial store refund is the entered 2.00 (PSP refunded ${money(d.pay(id).refunded)})`)
  check(d.order0(id).status !== 'RETURNED', `a partial return leaves ${id} open (status ${d.order0(id).status})`)
  out = ret(cap) // more than what is left
  check(!out.ok, `store return of ${money(cap)} after 2.00 refunded was accepted (only ${money(cap - 2)} left)`)
  check(near(d.pay(id).refunded, 2), `the refused return refunded nothing (PSP refunded ${money(d.pay(id).refunded)})`)
  out = ret(Math.round((cap - 2) * 100) / 100)
  check(out.ok, `store return of the rest ${money(cap - 2)} failed: ${out.summary}`)
  check(near(d.pay(id).refunded, cap), `after the rest PSP refunded ${money(d.pay(id).refunded)} of ${money(cap)}`)
  check(d.order0(id).status === 'RETURNED', `fully refunded ${id} is RETURNED (status ${d.order0(id).status})`)
  out = ret(0.01)
  check(!out.ok, 'a store return on a fully refunded order was accepted')
  sameRefundEverywhere(d, id, 'store returns')
  uniqueIds(d.s, 'store returns')
  const big = driver()
  const id2 = big.order([{ sku: 'H-200', qty: 1 }])
  const o2 = ops.operationOf('store-return').run(big.s, { orderId: id2, customerId: 'C-7', amount: 500, reason: 'damaged' })
  const p2 = sor.payments(o2.state).find((p) => p.orderId === id2)
  check(p2.refunded <= p2.captured + 0.005, `store return of 500 refunded ${money(p2.refunded)} with ${money(p2.captured)} captured`)
})

// ---------- 2. cancel before capture: voided ----------
part('cancel before capture', () => {
  const d = driver()
  const id = d.order([{ sku: 'H-102', qty: 1 }])
  const r = d.call({ type: 'cancel', orderId: id })
  check(r.ok, `cancel answered ${r.status}`)
  check(r.data?.refundId == null, `cancel before capture has no refund id (got ${r.data?.refundId})`)
  check(Number(r.data?.refunded ?? 0) === 0, `cancel before capture refunded ${r.data?.refunded}`)
  const p = d.pay(id)
  check(p.status === 'VOIDED' && p.captured === 0 && p.refunded === 0 && p.refunds.length === 0, `payment is VOIDED with nothing captured or refunded (got ${JSON.stringify({ status: p.status, captured: p.captured, refunded: p.refunded, refunds: p.refunds.length })})`)
  const evs = ev.eventsFor(d.s, { orderId: id })
  check(evs.filter((e) => e.type === 'payment.voided').length === 1, 'one payment.voided event')
  check(!evs.some((e) => e.type === 'payment.refunded'), 'no payment.refunded event')
  check(!d.order0(id).refundId, `the shop order has no refund id (${d.order0(id).refundId})`)
  check(d.refundDocs(['RF-']).length === 0, 'no SAP refund document')
})

// ---------- 3. declined order ----------
part('declined order number', () => {
  const d = driver()
  const first = d.order([{ sku: 'H-200', qty: 1 }])
  const stock = stockOf(d.s, 'H-200')
  d.s = sor.setDeclineMode(d.s, 'insufficient_funds').state
  const r = d.call({ type: 'checkout', items: [{ sku: 'H-200', qty: 2 }] })
  check(r.status === 402 && r.data?.status === 'DECLINED', `declined checkout answers 402 DECLINED (got ${r.status})`)
  const declined = r.data?.orderId
  check(!d.s.shop.orders.some((o) => o.orderId === declined), `declined ${declined} is not in the shop orders`)
  check(!d.s.shop.sales?.[declined], `declined ${declined} has no SAP sales order`)
  check(stockOf(d.s, 'H-200') === stock, `declined order reserved nothing (H-200 ${stock} -> ${stockOf(d.s, 'H-200')})`)
  d.s = sor.setDeclineMode(d.s, 'none').state
  const next = d.order([{ sku: 'H-200', qty: 1 }])
  check(next !== declined && next !== first, `the next order ${next} does not reuse ${declined}`)
  const pays = sor.payments(d.s).map((p) => p.orderId)
  check(new Set(pays).size === pays.length, `one payment per order number (${pays.join(', ')})`)
  check(ev.eventsFor(d.s, { orderId: declined }).every((e) => e.type === 'payment.declined'), `the bus has only payment.declined for ${declined}`)
})

// ---------- 4. open orders stay in the list ----------
part('open orders kept', () => {
  const d = driver()
  const first = d.order([{ sku: 'H-203', qty: 2 }])
  const before = stockOf(d.s, 'H-203')
  for (let i = 0; i < 55; i++) d.order([{ sku: 'H-102', qty: 1 }]) // the shop keeps 50
  check(d.s.shop.orders.some((o) => o.orderId === first), `open order ${first} dropped after 55 more orders`)
  const r = d.call({ type: 'cancel', orderId: first })
  check(r.ok, `cancel of ${first} after 55 more orders answered ${r.status} ${r.data?.message ?? ''}`)
  check(stockOf(d.s, 'H-203') === before + 2, `cancel gave H-203 back (${before} -> ${stockOf(d.s, 'H-203')})`)
})

// ---------- 5. short picks and substitution ----------
part('short pick of the only line', () => {
  const d = driver()
  const start = stockOf(d.s, 'H-200')
  const a = d.order([{ sku: 'H-200', qty: 2 }], { substitutions: false })
  d.toPicking(a)
  d.s = after.outOfStock(d.s, a, 'H-200').state
  check(after.orderOf(d.s, a).status === 'CANCELLED', `order ${a} is CANCELLED (got ${after.orderOf(d.s, a).status})`)
  check(d.sales(a).items.every((i) => i.rejected), 'the SAP line is rejected, the reservation released')
  check(stockOf(d.s, 'H-200') === start, `H-200 available is back to ${start} (got ${stockOf(d.s, 'H-200')})`)
  const p = d.pay(a)
  check(p.status === 'VOIDED' && p.captured === 0 && p.refunded === 0, `uncaptured payment voided, nothing refunded (${JSON.stringify({ status: p.status, captured: p.captured, refunded: p.refunded })})`)
  sameStock(d, 'short pick, uncaptured')
  // captured first: refunded in full, once
  const b = d.order([{ sku: 'H-200', qty: 1 }])
  d.toPicking(b)
  d.capture(b)
  d.s = after.outOfStock(d.s, b, 'H-200').state
  const pb = d.pay(b)
  check(after.orderOf(d.s, b).status === 'CANCELLED', `captured ${b} is CANCELLED`)
  check(pb.status === 'REFUNDED' && near(pb.refunded, pb.captured) && pb.refunds.length === 1, `captured short pick refunded once in full (${JSON.stringify({ status: pb.status, captured: pb.captured, refunded: pb.refunded, refunds: pb.refunds.length })})`)
  check(d.sales(b).items.every((i) => i.rejected), 'the SAP line of the captured order is rejected')
  sameRefundEverywhere(d, b, 'captured short pick')
  sameStock(d, 'short pick, captured')
  // a partial short pick, then the customer cancels: every SAP line rejected, the payment voided
  const c = d.order([{ sku: 'H-401', qty: 1 }, { sku: 'H-402', qty: 1 }, { sku: 'H-600', qty: 1 }], { substitutions: false })
  d.toPicking(c)
  d.s = after.outOfStock(d.s, c, 'H-401').state
  d.s = after.outOfStock(d.s, c, 'H-402').state
  const rc = d.call({ type: 'cancel', orderId: c })
  check(rc.ok, `cancel of ${c} after two short picks answered ${rc.status}`)
  check(d.sales(c).items.every((i) => i.rejected), 'every SAP line of the cancelled order is rejected')
  const pc = d.pay(c)
  check(pc.status === 'VOIDED' && pc.captured === 0 && pc.refunded === 0, `cancel after short picks voids (${JSON.stringify({ status: pc.status, captured: pc.captured, refunded: pc.refunded })})`)
  uniqueIds(d.s, 'short picks')
  sameStock(d, 'short picks then cancel')
})

part('substitution reaches SAP and the goods issue', () => {
  const d = driver()
  const b = d.order([{ sku: 'H-201', qty: 1 }, { sku: 'H-600', qty: 1 }], { substitutions: true })
  d.toPicking(b)
  d.s = after.outOfStock(d.s, b, 'H-201').state
  const sub = after.orderOf(d.s, b).items[0].sku
  check(sub !== 'H-201', `H-201 was substituted (first line is ${sub})`)
  const sapSkus = d.sales(b).items.filter((i) => !i.rejected).map((i) => i.matnr)
  check(sapSkus.includes(sub) && !sapSkus.includes('H-201'), `SAP open lines are ${sapSkus.join(', ')}, expected the substitute ${sub}`)
  check(d.s.shop.stock[sub] === stockOf(d.s, sub), `the shop mirror of ${sub} equals SAP available`)
  sameStock(d, 'substitution')
  const before = { sub: d.u(sub), orig: d.u('H-201') }
  d.step(sor.confirmPick(d.s, b), 'pick')
  d.step(sor.packOrder(d.s, b, 1, 2), 'pack')
  d.step(sor.shipOrder(d.s, b), 'ship')
  check(d.u(sub) === before.sub - 1, `goods issue took 1 ${sub} (${before.sub} -> ${d.u(sub)})`)
  check(d.u('H-201') === before.orig, `goods issue left H-201 alone (${before.orig} -> ${d.u('H-201')})`)
  check(d.sales(b).items.filter((i) => !i.rejected).every((i) => i.delivered > 0 && !i.qty), `every open SAP line is delivered (${JSON.stringify(d.sales(b).items)})`)
  sameStock(d, 'substitution shipped')
})

// ---------- 6. stock figures through a full order life ----------
part('stock consistency through every step', () => {
  const d = driver()
  d.call({ type: 'product', sku: 'H-100' })
  sameStock(d, 'start')
  const u0 = { a: d.u('H-100'), b: d.u('H-200') }
  const o1 = d.order([{ sku: 'H-100', qty: 2 }, { sku: 'H-200', qty: 1 }])
  sameStock(d, 'order placed')
  d.toPicking(o1)
  sameStock(d, 'wave released')
  d.step(sor.confirmPick(d.s, o1), 'pick')
  sameStock(d, 'picked')
  d.step(sor.packOrder(d.s, o1, 1, 2), 'pack')
  sameStock(d, 'packed')
  d.step(sor.shipOrder(d.s, o1), 'ship')
  sameStock(d, 'warehouse ship')
  check(d.u('H-100') === u0.a - 2 && d.u('H-200') === u0.b - 1, `ship issued the goods (H-100 ${u0.a} -> ${d.u('H-100')}, H-200 ${u0.b} -> ${d.u('H-200')})`)
  // delivery through "After the order"
  const u2 = d.u('H-300')
  const o2 = d.order([{ sku: 'H-300', qty: 3 }])
  for (let i = 0; i < 8; i++) {
    const r = ctl.advanceShipment(d.s, o2)
    if (!r.ok) break
    d.s = r.state
    sameStock(d, `delivery stage ${after.orderOf(d.s, o2).status}`)
  }
  check(after.orderOf(d.s, o2).status === 'DELIVERED' && d.u('H-300') === u2 - 3 && d.sales(o2)?.goodsIssued, `delivery: ${o2} DELIVERED, goods issued (H-300 ${u2} -> ${d.u('H-300')})`)
  // pickup
  const u3 = d.u('H-400')
  const o3 = d.order([{ sku: 'H-400', qty: 1 }], { fulfilment: 'pickup' })
  for (let i = 0; i < 8; i++) {
    const r = ctl.advanceShipment(d.s, o3)
    if (!r.ok) break
    d.s = r.state
    sameStock(d, `pickup stage ${after.orderOf(d.s, o3).status}`)
  }
  check(after.orderOf(d.s, o3).status === 'DELIVERED' && d.u('H-400') === u3 - 1, `pickup: ${o3} collected, H-400 ${u3} -> ${d.u('H-400')}`)
  // carrier collection scan straight from the yard
  const u4 = d.u('H-500')
  const o4 = d.order([{ sku: 'H-500', qty: 1 }])
  d.step(sor.scanParcel(d.s, o4, 'collected'), 'collected scan')
  sameStock(d, 'carrier collection scan')
  check(d.u('H-500') === u4 - 1, `collection scan issued the goods (H-500 ${u4} -> ${d.u('H-500')})`)
  // return of the first order
  for (let i = 0; i < 8; i++) {
    const r = ctl.advanceShipment(d.s, o1)
    if (!r.ok) break
    d.s = r.state
  }
  const ur = d.u('H-100')
  const ret = d.call({ type: 'return', orderId: o1 })
  check(ret.ok, `return of ${o1} answered ${ret.status}`)
  sameStock(d, 'return')
  check(d.u('H-100') === ur + 2, `return put H-100 back (${ur} -> ${d.u('H-100')})`)
  sameRefundEverywhere(d, o1, 'return')
  // two open orders, one shipped
  const a = d.order([{ sku: 'H-200', qty: 2 }])
  d.order([{ sku: 'H-200', qty: 3 }])
  sameStock(d, 'two open orders')
  d.ship(a)
  sameStock(d, 'one of two shipped')
})

// ---------- 7. dead letters ----------
part('dead letters kept until replayed', () => {
  let s = openConsole()
  const placed = (id, cust) => ({ type: 'order.placed', payload: { orderId: id, customerId: cust, channel: 'web', fulfilment: 'delivery', items: [{ sku: 'H-100', qty: 1, price: 1.99 }], total: 1.99 } })
  s = structuredClone(s)
  s.databases.servers['brightmart-sql'].up = false
  s = ev.publish(s, placed('O-9001', 'C-8')).state
  for (let i = 0; i < 12; i++) s = advance(s, MINUTE)
  check(ev.backlog(s).reporting?.dead === 1, `O-9001 dead-lettered at the reporting consumer (backlog ${JSON.stringify(ev.backlog(s).reporting)})`)
  const incOpen = (st) => (st.servicenow?.tables?.incident ?? []).filter((x) => /dead-lettered/.test(x.short_description ?? '') && /O-9001/.test(x.short_description ?? ''))
  check(incOpen(s).length === 1, `one incident for the dead letter (got ${incOpen(s).length})`)
  s = structuredClone(s)
  s.databases.servers['brightmart-sql'].up = true
  for (let i = 0; i < 40; i++) s = ev.publish(s, placed(`O-${9100 + i}`, i % 2 ? 'C-9' : 'C-12')).state
  for (let i = 0; i < 3; i++) s = advance(s, MINUTE)
  check(ev.eventsFor(s, { orderId: 'O-9100' }).length === 0, 'the bus trimmed the oldest finished events (else this check proves nothing)')
  check(ev.eventsFor(s, { orderId: 'O-9001' }).length === 1, 'the dead-lettered event is still on the bus after 40 newer events (25 finished ones per topic are kept)')
  check(ev.backlog(s).reporting?.dead === 1, `still one dead letter waiting (backlog ${JSON.stringify(ev.backlog(s).reporting)})`)
  const r = ev.replayDeadLetters(s, 'reporting')
  check(r.replayed === 1, `replay took 1 dead letter (took ${r.replayed})`)
  s = r.state
  const copy = ev.eventsFor(s, { orderId: 'O-9001' })[0]?.copies.find((c) => c.sub === 'reporting')
  check(copy?.status === 'delivered', `after the replay the reporting copy is delivered (${copy?.status})`)
  check(!ev.backlog(s).reporting?.dead, 'no dead letter left')
  const inc = incOpen(s)
  check(inc.length === 1 && inc.every((x) => x.state === '6'), `the dead-letter incident is resolved after the replay (${inc.map((x) => `${x.number} state ${x.state}`).join(', ')})`)
})

// ---------- 8. scenarios ignore background customers ----------
part('scenarios ignore background orders', () => {
  let s = openConsole()
  s = sc.startScenario(s, 'one-order')
  s = tr.setPace(s, 'busy')
  for (let i = 0; i < 6 && (s.shop?.orders ?? []).filter((o) => o.customerId !== CUSTOMER.id).length < 3; i++) s = tr.tick(s, 60)
  const bg = (s.shop?.orders ?? []).filter((o) => o.customerId && o.customerId !== CUSTOMER.id)
  check(bg.length > 0, 'the background traffic placed orders')
  check(sc.progressOf(s, 'one-order').steps[0].status !== 'done', `step "place" is not done by background orders of ${[...new Set(bg.map((o) => o.customerId))].join(', ')}`)
  const r = shopCall(s, { type: 'checkout', items: [{ sku: 'H-100', qty: 1 }], fulfilment: 'delivery' })
  check(r.ok, `learner checkout answered ${r.status}`)
  s = advance(r.state, MINUTE)
  const p = sc.progressOf(s, 'one-order')
  check(p.steps[0].status === 'done', `the learner's own order completes step "place" (${p.steps[0].status}: ${p.steps[0].detail})`)
})

// ---------- 9. customer mail ----------
part('mail: own customer, one confirmation', () => {
  let s = tr.setPace(openConsole(), 'busy')
  for (let i = 0; i < 2; i++) s = tr.tick(s, 30)
  const boxes = s.mailServer?.accounts ?? {}
  const emailOf = Object.fromEntries([...tr.POOL, CUSTOMER].map((c) => [c.id, c.email]))
  const orders = s.shop?.orders ?? []
  check(orders.length > 0, 'the traffic placed orders')
  const confirmations = {}
  for (const [addr, acc] of Object.entries(boxes))
    for (const m of acc.folders?.INBOX ?? []) {
      const x = /order (O-\d+) is confirmed/.exec(m.subject ?? '')
      if (x) (confirmations[x[1]] ??= []).push(addr)
    }
  for (const o of orders) {
    const got = confirmations[o.orderId] ?? []
    check(got.length === 1, `${o.orderId} has ${got.length} confirmation mails, expected 1`)
    if (got.length) check(got[0] === emailOf[o.customerId], `confirmation of ${o.orderId} (${o.customerId}) went to ${got[0]}, expected ${emailOf[o.customerId]}`)
  }
  // a background customer returns a delivered order: the mail goes to them, not to the learner
  const o = orders.find((x) => x.customerId !== CUSTOMER.id)
  for (let i = 0; i < 8 && s.shop.orders.find((x) => x.orderId === o.orderId).status !== 'DELIVERED'; i++) s = after.nextStage(s, o.orderId)?.state ?? s
  check(s.shop.orders.find((x) => x.orderId === o.orderId).status === 'DELIVERED', `${o.orderId} was delivered`)
  const count = (st) => Object.fromEntries(Object.entries(st.mailServer?.accounts ?? {}).map(([a, acc]) => [a, (acc.folders?.INBOX ?? []).filter((m) => /return/i.test(m.subject ?? '') && (m.subject ?? '').includes(o.orderId)).length]))
  const before = count(s)
  const ret = shopCall(s, { type: 'return', orderId: o.orderId })
  check(ret.ok, `return of ${o.orderId} answered ${ret.status}`)
  const afterCount = count(ret.state)
  const got = Object.keys(afterCount).filter((a) => afterCount[a] > (before[a] ?? 0))
  check(got.length === 1 && got[0] === emailOf[o.customerId], `return mail of ${o.orderId} went to ${got.join(', ') || 'nobody'}, expected ${emailOf[o.customerId]}`)
  const again = shopCall(ret.state, { type: 'return', orderId: o.orderId })
  check(!again.ok, `a second return of ${o.orderId} is refused (answered ${again.status})`)
  const twice = count(again.state)
  check(Object.keys(twice).every((a) => twice[a] === afterCount[a]), 'the refused second return sends no mail')
})

// ---------- 10. the store till ----------
part('till sale, offline queue', () => {
  let s = openConsole()
  const rows = (st, key) => DB.tablesOf(DB.serverOf(DB.upgradeDatabases(structuredClone(st)), 'brightmart-sql'))?.[key]?.rows ?? []
const stockAt = (st, store, sku) => Number(rows(st, 'dbo.pos_store_stock').find((x) => x.store_id === store && x.sku === sku)?.on_hand)
  // a first sale puts the article of the store in dbo.pos_store_stock
  let r = POS.sale(s, { store: 'S-14', cashier: 'jade.murphy', lines: [{ sku: 'H-100', qty: 1 }], payment: { method: 'cash', tendered: 5 } })
  check(r.ok, `first till sale booked (${r.summary})`)
  s = r.state
  const h100 = stockAt(s, 'S-14', 'H-100')
  check(Number.isFinite(h100), 'the store stock of H-100 is in dbo.pos_store_stock after a sale')
  r = POS.sale(s, { store: 'S-14', cashier: 'jade.murphy', lines: [{ sku: 'H-100', qty: 2 }], payment: { method: 'cash', tendered: 10 } })
  check(r.ok && r.offline === false, `till sale booked online (${r.summary})`)
  s = r.state
  check(stockAt(s, 'S-14', 'H-100') === h100 - 2, `store stock of H-100 went ${h100} -> ${stockAt(s, 'S-14', 'H-100')}, expected ${h100 - 2}`)
  const docs = s.sap.docs.filter((x) => x.matnr === r.receipt.id)
  check(docs.some((x) => (x.mvt ?? x.kind) === '251') && docs.some((x) => (x.mvt ?? x.kind) === 'fi'), `the sale posted a 251 goods issue and an FI document to SAP (${docs.map((x) => x.mvt ?? x.kind).join(', ')})`)
  check(rows(s, 'dbo.pos_sales').filter((x) => x.receipt_id === r.receipt.id).length === 1, 'one dbo.pos_sales row for the receipt')
  // POS database down: the sale queues, nothing booked, then the queue syncs once
  s = setBackend(s, 'posdb', { up: false })
  r = POS.sale(s, { store: 'S-14', cashier: 'jade.murphy', lines: [{ sku: 'H-100', qty: 1 }], payment: { method: 'cash', tendered: 2 } })
  check(r.ok && r.offline === true, 'with posdb down the sale is taken offline')
  const queued = r.receipt.id
  s = r.state
  check(POS.queueOf(s, 'S-14').length === 1, 'one sale queued')
  check(stockAt(s, 'S-14', 'H-100') === h100 - 2, 'no booking while posdb is down')
  s = setBackend(s, 'posdb', { up: true })
  r = POS.syncQueue(s, { store: 'S-14' })
  check(r.synced?.length === 1, `the queue synced 1 sale (${r.summary})`)
  s = r.state
  check(POS.queueOf(s, 'S-14').length === 0, 'the queue is empty after the sync')
  const again = POS.syncQueue(s, {})
  check(again.synced.length === 0, 'a second sync books nothing')
  s = again.state ?? s
  check(stockAt(s, 'S-14', 'H-100') === h100 - 3, `after the sync store stock is ${h100 - 3} (got ${stockAt(s, 'S-14', 'H-100')})`)
  check(rows(s, 'dbo.pos_sales').filter((x) => x.receipt_id === queued).length === 1, `queued receipt ${queued} booked once`)
  check(s.sap.docs.filter((x) => x.matnr === queued && (x.mvt ?? x.kind) === '251').length === 1, `queued receipt ${queued} posted one goods issue to SAP`)
})

// ---------- 11. customer sign-in lockout ----------
part('sign-in lockout', () => {
  const memory = new Map()
  globalThis.window ??= { localStorage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) }, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} }
  globalThis.Event ??= class { constructor(type) { this.type = type } }
  let state = openConsole()
  const fail = (details) => (state = advance(signInFailed(state, details).state, MINUTE))
  const results = []
  for (let i = 1; i <= 7; i++) results.push(customer.signIn({ email: CUSTOMER.email, password: `wrong-${i}`, channel: i % 2 ? 'web' : 'mobile' }, { state, fail }))
  check(results.slice(0, 4).every((r) => !r.ok && !r.locked), 'the first 4 wrong passwords do not lock')
  check(results[4].locked, 'the 5th wrong password locks the account')
  check(results.slice(5).every((r) => r.locked), 'later attempts are refused by the lock')
  const incidents = (state.servicenow?.tables?.incident ?? []).filter((r) => /password guessing/i.test(r.short_description ?? ''))
  check(incidents.length === 1, `one ServiceNow incident for the lockout (got ${incidents.length})`)
  const good = customer.signIn({ email: CUSTOMER.email, password: customer.PRACTICE_ACCOUNT.password }, { state, fail })
  check(!good.ok && good.locked, 'the right password is refused while locked')
  state = advance(state, customer.LOCK_MINUTES * MINUTE)
  const later = customer.signIn({ email: CUSTOMER.email, password: customer.PRACTICE_ACCOUNT.password }, { state, fail })
  check(later.ok, 'after the lock time the right password signs in')
})

// ---------- 12. nightly replenishment ----------
part('nightly replenishment', () => {
  const JOB = 'replenishment-nightly-job'
  const job = (s) => s.apps.find((a) => a.name === JOB && a.env === 'Sandbox')
  const pos = (s) => Object.values(s.sap.pos ?? {})
  const low = (s, sku, unrestricted) => {
    const x = structuredClone(s)
    x.sap = fillSap(x.sap)
    x.sap.materials[sku] = { text: sku, plant: '1000', sloc: '0001', unrestricted, lockedBy: null }
    return x
  }
  let s = openConsole()
  check(job(s)?.status === 'Running', `${JOB} is Running in Sandbox`)
  s = low(s, 'H-100', 10)
  const nextNight = (Math.floor((s.clock - 2.5 * HOUR) / DAY) + 1) * DAY + 2.5 * HOUR
  s = advance(s, nextNight - s.clock - 10 * MINUTE)
  check(pos(s).length === 0, 'no purchase order before 02:30')
  s = advance(s, 20 * MINUTE)
  const made = pos(s)
  check(made.length === 1 && made[0].items[0]?.matnr === 'H-100', `at 02:30 one purchase order for H-100 (got ${made.length})`)
  check((s.b2b?.tx ?? []).some((t) => t.ref === made[0]?.ebeln), 'the nightly purchase order left as EDI 850')
  check((s.eventBus?.events ?? []).some((e) => JSON.stringify(e).includes(made[0]?.ebeln ?? '-')), 'the nightly purchase order is on the bus')
  check((s.apps.find((a) => a.name === 'purchasing-prc-api' && a.env === 'Sandbox')?.logs ?? []).some((l) => /^event:\S+ .*correlation/.test(l.text)), 'purchasing-prc-api logs the call with a correlation id')
  check(job(s).logs.some((l) => l.text.includes(`Purchase order ${made[0]?.ebeln}`)), `${JOB} logs the purchase order`)
  s = advance(s, 6 * HOUR)
  check(pos(s).length === 1, `the same day orders nothing again (got ${pos(s).length})`)
  s = low(stopApp(s, JOB, 'Sandbox'), 'H-200', 1)
  s = advance(s, DAY)
  check(pos(s).length === 1, `a stopped ${JOB} orders nothing (got ${pos(s).length})`)
  s = advance(finishDeploys(startApp(s, JOB, 'Sandbox')), 3 * DAY)
  check(pos(s).filter((p) => p.items.some((i) => i.matnr === 'H-200')).length === 1, 'started again, a jump of three nights orders H-200 once')
})

// ---------- 13. the merchandiser's changes reach every system ----------
part('merchandiser changes everywhere', () => {
  const d = driver()
  const sku = 'H-401'
  // SAP learns the articles on the first use of the shop: one renamed before that gets the published name
  const data = sor.pimRows(d.s).find((x) => x.sku === 'H-402').data
  d.step(sor.saveProduct(d.s, 'H-402', { ...data, name: 'Brightmart Irish Carrots' }), 'draft H-402')
  d.step(sor.publishProduct(d.s, 'H-402'), 'publish H-402')
  const old = d.order([{ sku, qty: 2 }])
  check(d.s.sap.materials['H-402']?.text === 'Brightmart Irish Carrots', `SAP material H-402 is "${d.s.sap.materials['H-402']?.text}", the published name is Brightmart Irish Carrots`)
  // a markdown: every channel sells at it, the order placed before keeps its price
  d.step(sor.setPrice(d.s, sku, 1.9, 1.5), 'price change')
  for (const channel of ['web', 'mobile']) {
    const r = d.call({ type: 'product', sku, channel })
    check(r.data?.price === 1.5 && r.data?.listPrice === 1.9, `${channel} product page shows ${r.data?.price} (list ${r.data?.listPrice}), expected 1.50 (list 1.90)`)
  }
  check(POS.itemOf(d.s, sku).price === 1.5, `the till rings ${sku} at ${POS.itemOf(d.s, sku).price}, expected 1.50`)
  const pe = ev.eventsFor(d.s, { sku, type: 'price.changed' })[0]
  check(pe?.produced && pe.copies.every((c) => c.status === 'delivered'), `price.changed on Kafka and delivered to every subscriber (${pe?.copies.map((c) => `${c.sub} ${c.status}`).join(', ')})`)
  check((d.s.sap.docs ?? []).filter((x) => x.kind === 'cond' && x.matnr === sku).at(-1)?.amount === 1.5, 'SAP has a PR00 condition record of 1.50')
  check(d.order0(old).items[0].price === 1.9 && d.pay(old).authorised === d.order0(old).total, `the order placed before keeps 1.90 (got ${d.order0(old).items[0].price}, authorised ${d.pay(old)?.authorised})`)
  const now = d.order([{ sku, qty: 2 }])
  check(d.order0(now).items[0].price === 1.5 && d.pay(now).authorised === d.order0(now).total, `a checkout after the change charges 1.50 (got ${d.order0(now).items[0].price})`)
  for (const id of [old, now]) {
    d.ship(id)
    const invoice = (d.s.sap.docs ?? []).find((x) => x.kind === 'billing' && x.ref === d.order0(id).salesOrder)
    const captured = ev.eventsFor(d.s, { orderId: id, type: 'payment.captured' })[0]?.payload.amount
    check(near(invoice?.amount, d.order0(id).total) && near(captured, d.order0(id).total) && near(d.pay(id).captured, d.order0(id).total), `${id}: SAP invoice ${invoice?.amount}, captured ${captured} and PSP ${d.pay(id).captured} equal the order total ${d.order0(id).total}`)
  }
  // the till: the new price, and the running promotion of the department (FRESH10) without a code, the same amount on
  // the receipt line, in SAP, on the payment and in the events
  const till = (lines, method = 'card') => {
    const r = POS.sale(d.s, { store: 'S-14', cashier: 'jade.murphy', lines, payment: { method, tendered: 50 } })
    d.step(r, 'till sale')
    const fi = d.s.sap.docs.find((x) => x.matnr === r.receipt.id && x.kind === 'fi')
    const sold = ev.eventsFor(d.s, { orderId: r.receipt.id, type: POS.SALE_EVENT })[0]?.payload
    return { rc: r.receipt, fi: fi?.amount, sold, paid: ev.eventsFor(d.s, { orderId: r.receipt.id, type: 'payment.captured' })[0]?.payload.amount }
  }
  let t = till([{ sku, qty: 2 }, { sku: 'H-100', qty: 1 }])
  const line = t.rc.lines[0]
  check(line.promo?.code === 'FRESH10' && near(line.promo.off, 0.3) && near(line.amount, 2.7) && !t.rc.lines[1].promo, `till: 2 x ${sku} at 1.50 with FRESH10 is 2.70 on the line, H-100 has no promotion (${line.amount}, ${line.promo?.code} ${line.promo?.off})`)
  check(near(t.rc.total, 4.69) && near(t.fi, t.rc.total) && near(t.paid, t.rc.total) && near(t.sold?.total, t.rc.total), `till total ${t.rc.total} (expected 4.69), SAP FI ${t.fi}, payment.captured ${t.paid}, ${POS.SALE_EVENT} ${t.sold?.total}`)
  check(t.sold?.items?.[0]?.promo === 'FRESH10' && near(t.sold.items[0].discount, 0.3), 'the sale event names the promotion and its discount on the line')
  check(t.rc.lines[0].promo?.text === '10% off fruit, veg and bakery', `the receipt line shows the promotion "${t.rc.lines[0].promo?.text}"`)
  // a promotion: described in words, charged while active, refused once ended
  d.step(sor.savePromo(d.s, { code: 'APPLE20', kind: 'percent', value: 20, min: 0, department: 'fruit-veg' }), 'new promotion')
  const promo = sor.promotions(d.s).find((x) => x.code === 'APPLE20')
  check(promo?.text === '20% off fruit and veg', `the promotion reads "${promo?.text}", expected department names`)
  const withCode = d.call({ type: 'checkout', items: [{ sku, qty: 2 }], promo: 'APPLE20' })
  check(withCode.data?.discount === 0.6 && d.pay(withCode.data.orderId)?.authorised === withCode.data.total, `APPLE20 takes 0.60 off and the payment is the same total (${withCode.data?.discount}, ${withCode.data?.total})`)
  t = till([{ sku, qty: 2 }], 'cash')
  check(t.rc.lines[0].promo?.code === 'APPLE20' && near(t.rc.total, 2.4) && near(t.fi, 2.4), `till takes the promotion that saves most, APPLE20: ${t.rc.lines[0].promo?.code}, total ${t.rc.total}, SAP FI ${t.fi}`)
  d.step(sor.togglePromo(d.s, 'APPLE20'), 'end promotion')
  check(!d.call({ type: 'checkout', items: [{ sku, qty: 2 }], promo: 'APPLE20' }).data?.discount, 'an ended promotion gives no discount')
  check(d.order0(withCode.data.orderId).discount === 0.6, 'an order placed with the promotion keeps its discount')
  d.step(sor.togglePromo(d.s, 'FRESH10'), 'end FRESH10')
  t = till([{ sku, qty: 2 }])
  check(!t.rc.lines[0].promo && near(t.rc.total, 3) && near(t.fi, 3) && near(t.paid, 3), `with the promotions ended the till charges 3.00 (got ${t.rc.total}, ${t.rc.lines[0].promo?.code ?? 'no promotion'})`)
  // background customers: the published catalogue and only the codes the engine runs now (FRESH10 ended above)
  d.step(sor.setPrice(d.s, 'H-200', 2.8, 2.2), 'price H-200')
  let bg = tr.setSeed(tr.setPace(d.s, 'busy'), 'merchandiser')
  const loaf = sor.pimRows(bg).find((x) => x.sku === 'H-200').data
  bg = sor.publishProduct(sor.saveProduct(bg, 'H-200', { ...loaf, name: 'Brightmart Country Sourdough' }).state, 'H-200').state
  const known = new Set(bg.shop.orders.map((o) => o.orderId))
  const once = (x) => JSON.stringify(tr.tick(x, 60).shop.orders)
  check(once(bg) === once(bg), 'the same seed gives the same background orders')
  for (let i = 0; i < 4; i++) bg = tr.tick(bg, 60)
  const theirs = bg.shop.orders.filter((o) => !known.has(o.orderId) && o.customerId !== CUSTOMER.id)
  check(theirs.length > 0, `background customers ordered (${theirs.length})`)
  check(theirs.every((o) => !o.promo || o.promo === 'WELCOME5'), `background orders use only running codes (${theirs.map((o) => o.promo).filter(Boolean).join(', ') || 'none'})`)
  // the seed 'merchandiser' puts H-200 in three of these orders: the check below must have lines to look at
  const loaves = theirs.flatMap((o) => o.items).filter((i) => i.sku === 'H-200')
  check(loaves.length > 0, 'with the seed merchandiser, background customers buy H-200 (the repriced and renamed article)')
  check(loaves.every((i) => i.price === 2.2 && i.name === 'Brightmart Country Sourdough'), `background orders buy H-200 at the new price under the published name (${loaves.map((i) => `${i.price} ${i.name}`).join('; ')})`)
  check(!tr.activityOf(bg).some((x) => /Sourdough Loaf/.test(x.text)), 'the activity feed uses the published name')
  // product data: the published name and pack size everywhere the article is shown
  const apples = sor.pimRows(d.s).find((x) => x.sku === sku).data
  d.step(sor.saveProduct(d.s, sku, { ...apples, name: 'Brightmart Gala Apples Crisp', unit: 'Bag of 8' }), 'draft')
  check(d.call({ type: 'product', sku }).data?.name === 'Brightmart Gala Apples', 'a draft does not reach the shop')
  d.step(sor.publishProduct(d.s, sku), 'publish')
  const inv = ctl.inventory(d.s).find((x) => x.sku === sku)
  const item = POS.itemOf(d.s, sku)
  check(d.call({ type: 'product', sku }).data?.name === 'Brightmart Gala Apples Crisp', 'the shop shows the published name')
  check(item.name === 'Gala Apples Crisp' && item.unit === 'Bag of 8', `the till shows ${item.name}, ${item.unit}`)
  check(inv.name === 'Gala Apples Crisp' && inv.unit === 'Bag of 8', `Inventory shows ${inv.name}, ${inv.unit}`)
  check(d.s.sap.materials[sku].text === 'Brightmart Gala Apples Crisp', `SAP material text ${d.s.sap.materials[sku].text}`)
  check(d.order0(old).items[0].name === 'Brightmart Gala Apples', 'an order placed before keeps the name it was sold under')
})

// ---------- 14. outages: nothing half done, the queued work completes once when the system is back ----------
part('outages degrade and recover once', () => {
  const d = driver()
  const appLogs = (s, app) => s.apps.find((a) => a.name === app && a.env === 'Sandbox')?.logs ?? []
  const errorIn = (s, app, re) => appLogs(s, app).some((l) => l.level === 'ERROR' && /^event:\S+ /.test(l.text) && re.test(l.text))
  const tx856 = (s) => (s.b2b?.tx ?? []).filter((t) => t.dir === 'in' && t.type === '856' && t.status !== 'Failed').length
  const asnsOf = (s, id) => (s.sap.pos[id].asns ?? []).length
  const made = ctl.replenish(d.s, { sku: 'H-300', qty: 12 })
  check(made.ok, `a purchase order to work on (${made.message})`)
  d.s = made.state
  const poId = Object.values(d.s.sap.pos).at(-1).ebeln

  // SAP down: the shipping notice and the goods receipt are refused with the reason and logged; nothing is recorded
  let s = setBackend(d.s, 'erp', { up: false })
  const asn = IN.sendAsn(s, { poId })
  check(!asn.ok && /SAP/.test(asn.summary) && asnsOf(asn.state, poId) === 0 && tx856(asn.state) === tx856(s), `SAP down: the shipping notice is refused before its 856 is taken (${asn.summary})`)
  check(errorIn(asn.state, 'purchasing-prc-api', /refused with 503/), 'SAP down: purchasing-prc-api logs the refused notice with its correlation id')
  const u0 = s.sap.materials['H-300'].unrestricted
  const gr = ctl.receiveGoods(s, { sku: 'H-300', qty: 12, poId })
  check(!gr.ok && /SAP/.test(gr.message) && gr.state.sap.materials['H-300'].unrestricted === u0 && !(gr.state.sap.pos[poId].receipts ?? []).length, `SAP down: the goods receipt books nothing (${gr.message})`)
  check(errorIn(gr.state, 'warehouse-sys-api', /BAPI_GOODSMVT_CREATE/), 'SAP down: warehouse-sys-api logs the failed posting')
  // the till: the sale is booked in the POS database, its SAP posting waits on the store server and goes once SAP is back
  const gi = (x, id) => (x.sap.docs ?? []).filter((y) => y.matnr === id && (y.mvt ?? y.kind) === '251').length
  const sale = POS.sale(s, { store: 'S-14', cashier: 'jade.murphy', lines: [{ sku: 'H-100', qty: 1 }], payment: { method: 'cash', tendered: 5 } })
  const rid = sale.receipt?.id
  check(sale.ok && !sale.offline && sale.receipt.pending.includes('sap') && gi(sale.state, rid) === 0, `SAP down: the till sale is booked and its goods issue waits (${sale.summary})`)
  s = advance(sale.state, 20 * MINUTE)
  check(gi(s, rid) === 0, 'SAP down: no goods issue while SAP does not answer')
  s = advance(setBackend(s, 'erp', { up: true }), 10 * MINUTE)
  check(gi(s, rid) === 1, `SAP back: store-ops-prc-api posts the waiting goods issue by itself (${gi(s, rid)} documents)`)
  s = advance(s, HOUR)
  check(gi(s, rid) === 1 && !POS.queueOf(s).some((r) => r.id === rid), `SAP back: the goods issue of ${rid} is posted once (${gi(s, rid)})`)
  // with SQL Server down the till does not book into it: the sale waits in the till queue
  const sql = structuredClone(s)
  sql.databases.servers['brightmart-sql'].up = false
  const off = POS.sale(sql, { store: 'S-14', cashier: 'jade.murphy', lines: [{ sku: 'H-100', qty: 1 }], payment: { method: 'cash', tendered: 5 } })
  const booked = DB.tablesOf(DB.serverOf(DB.upgradeDatabases(structuredClone(off.state)), 'brightmart-sql'))?.['dbo.pos_sales']?.rows ?? []
  check(off.ok && off.offline && !booked.some((x) => x.receipt_id === off.receipt.id), `SQL Server down: the till sale is queued, not booked (${off.summary})`)

  // a cancellation: with the payment provider down nothing changes; with notifications-sys-api stopped the cancellation
  // stands and its mail goes out once from the bus when the app runs again
  const id = d.order([{ sku: 'H-603', qty: 1 }])
  d.capture(id)
  const linesOpen = (x) => x.sap.orders[x.shop.sales[id]]?.items.every((i) => !i.rejected)
  const psp = shopCall(setBackend(d.s, 'psp', { up: false }), { type: 'cancel', orderId: id })
  const o1 = psp.state.shop.orders.find((x) => x.orderId === id)
  check(!psp.ok && o1.status !== 'CANCELLED' && !o1.released && linesOpen(psp.state) && stockOf(psp.state, 'H-603') === stockOf(d.s, 'H-603'), `PSP down: the cancel answers ${psp.status} and leaves the order, its reservation and its SAP lines as they were`)
  const mails = (x) => (x.mailServer?.accounts?.[CUSTOMER.email]?.folders?.INBOX ?? []).filter((m) => m.subject === `Your Brightmart order ${id} is cancelled`).length
  const nc = shopCall(stopApp(d.s, 'notifications-sys-api', 'Sandbox'), { type: 'cancel', orderId: id })
  check(nc.ok && nc.state.shop.orders.find((x) => x.orderId === id).status === 'CANCELLED' && !linesOpen(nc.state), `notifications-sys-api stopped: the cancel still goes through (${nc.status})`)
  let m = advance(nc.state, 5 * MINUTE)
  check(mails(m) === 0, 'notifications-sys-api stopped: the cancel mail waits')
  m = advance(finishDeploys(startApp(m, 'notifications-sys-api', 'Sandbox')), 5 * MINUTE)
  m = advance(m, HOUR)
  check(mails(m) === 1, `notifications-sys-api back: the cancel mail arrives once (${mails(m)})`)

  // the WMS down after the 856 was taken: the notice fails and its 856 is marked Failed; sent again, it is recorded once
  const wms = IN.sendAsn(setBackend(d.s, 'wms', { up: false }), { poId })
  check(!wms.ok && asnsOf(wms.state, poId) === 0 && tx856(wms.state) === tx856(d.s), `WMS down: the shipping notice fails and leaves no 856 to act on (${wms.summary})`)
  const again = IN.sendAsn(setBackend(wms.state, 'wms', { up: true }), { poId })
  check(again.ok && asnsOf(again.state, poId) === 1 && tx856(again.state) === tx856(d.s) + 1, `WMS back: the notice sent again is recorded once (${again.summary})`)

  // Partner Manager down: the purchase order is in SAP and its 850 is queued, sent once when it answers
  const edi = ctl.replenish(setBackend(d.s, 'edi', { up: false }), { sku: 'H-500', qty: 10 })
  const po2 = Object.values(edi.state.sap.pos).at(-1)?.ebeln
  const n850 = (x) => (x.b2b?.tx ?? []).filter((t) => t.dir === 'out' && t.type === '850' && t.ref === po2).length
  check(edi.ok && /queued/.test(edi.message) && n850(edi.state) === 0, `EDI down: the purchase order stands and its 850 is queued (${edi.message})`)
  let e = advance(setBackend(edi.state, 'edi', { up: true }), 5 * MINUTE)
  e = advance(e, HOUR)
  check(n850(e) === 1, `EDI back: the 850 of ${po2} left once (${n850(e)})`)

  // the nightly job with SAP down: an ERROR in its log and an incident; the next night orders once
  let n = structuredClone(d.s)
  n.sap = fillSap(n.sap)
  n.sap.materials['H-100'] = { ...n.sap.materials['H-100'], unrestricted: 1 }
  const ofH100 = (x) => Object.values(x.sap.pos ?? {}).filter((p) => p.items.some((i) => i.matnr === 'H-100')).length
  const night = (Math.floor((n.clock - 2.5 * HOUR) / DAY) + 1) * DAY + 2.5 * HOUR
  n = advance(setBackend(n, 'erp', { up: false }), night - n.clock + 10 * MINUTE)
  const incs = (n.servicenow?.tables?.incident ?? []).filter((x) => /replenishment-nightly-job/.test(x.short_description ?? ''))
  check(ofH100(n) === 0 && appLogs(n, IN.NIGHTLY_JOB).some((l) => l.level === 'ERROR' && /H-100/.test(l.text)) && incs.length === 1, `SAP down at 02:30: no purchase order, an ERROR in the job log and one incident (${incs.length})`)
  n = advance(setBackend(n, 'erp', { up: true }), DAY)
  check(ofH100(n) === 1, `SAP back: the next night orders H-100 once (${ofH100(n)})`)
})

const seconds =((performance.now() - started) / 1000).toFixed(1)
if (failures.length) {
  console.error(`Brightmart: ${failures.length} failed, ${passed} passed (${seconds} s)`)
  for (const f of failures) console.error('  FAIL ' + f)
  process.exit(1)
}
console.log(`Brightmart: all ${passed} checks passed in ${seconds} s.`)
