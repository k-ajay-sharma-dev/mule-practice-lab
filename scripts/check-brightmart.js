// Brightmart regression suite: the business rules of the retailer that broke once and must stay fixed. Every section
// starts from a fresh practice console, drives the shop, the warehouse, the payment provider, the bus, the till and the
// sign-in the way the screens do, and checks what every system says afterwards. Runs every section even when one
// fails, lists each failed assertion, and exits 1 if there was any.
import assert from 'node:assert/strict'
import { openConsole } from '../src/lab/platform-project.js'
import { advance, DAY, finishDeploys, HOUR, MINUTE, registerDailyJob, setBackend, startApp, stopApp } from '../src/lab/platform.js'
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
import * as RET from '../src/lab/brightmart-supplier-returns.js'
import * as customer from '../src/pages/brightmart/customer.js'
import * as SB from '../src/lab/platform-servicebus.js'
import * as SN from '../src/lab/platform-servicenow.js'
import { setMailServer } from '../src/lab/platform-mailserver.js'
import { startBroker, stopBroker } from '../src/lab/platform-kafka.js'
import { monitoringView } from '../src/pages/enterprise/monitoring-model.js'
import * as CS from '../src/lab/brightmart-cases.js'
import * as MS from '../src/lab/platform-mailserver.js'
import * as WD from '../src/lab/platform-workday.js'
import * as STAFF from '../src/lab/brightmart-staff.js'
import * as AUTH from '../src/pages/enterprise/auth.js'
import * as ST from '../src/lab/brightmart-settlement.js'
import { upgradeState } from '../src/lab/state-upgrade.js'
import * as BRK from '../src/lab/brightmart-break.js'
import { PATH_IDS, TICKET_PATH } from '../src/lab/brightmart-ticket-path.js'
import * as DRV from '../src/lab/brightmart-driver.js'
import * as PR from '../src/lab/brightmart-pricing.js'
import * as MH from '../src/lab/brightmart-merch.js'
import * as MF from '../src/lab/brightmart-merch-feeds.js'
import * as SEC from '../src/lab/brightmart-secrets.js'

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
  // BM_ONLY=<words of a section name> runs only the sections whose name has them
  if (process.env.BM_ONLY && !name.includes(process.env.BM_ONLY)) return
  // BM_LIST=1 lists the section names without running them; BM_PARTS=<name>|<name> runs exactly those (check-all shards)
  if (process.env.BM_LIST) return void console.log(`PART ${name}`)
  if (process.env.BM_PARTS && !process.env.BM_PARTS.split('|').includes(name)) return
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

// ---------- 10b. returns at the till: with and without receipt, exchange, every system, outages ----------
part('till returns', () => {
  let s = openConsole()
  const rows = (st, key) => DB.tablesOf(DB.serverOf(DB.upgradeDatabases(structuredClone(st)), 'brightmart-sql'))?.[key]?.rows ?? []
  const stockAt = (st, store, sku) => Number(rows(st, 'dbo.pos_store_stock').find((x) => x.store_id === store && x.sku === sku)?.on_hand)
  const damagedAt = (st, store, sku) => Number(rows(st, 'dbo.pos_damaged_stock').find((x) => x.store_id === store && x.sku === sku)?.qty ?? 0)
  const refunds = (st, ref) => ev.eventsFor(st, { orderId: ref, type: 'payment.refunded' })
  const base = { store: 'S-14', cashier: 'jade.murphy' }
  const take = (r, label) => {
    check(r.ok, `${label} (${r.summary})`)
    if (r.ok) s = r.state
    return r
  }
  // a card sale with the bakery promotion (FRESH10) and a loyalty card
  const sold = take(POS.sale(s, { ...base, lines: [{ sku: 'H-200', qty: 3 }, { sku: 'H-100', qty: 1 }], loyaltyId: 'C-7', payment: { method: 'card' } }), 'card sale with a promotion')
  const rc = sold.receipt
  const bread = rc.lines.find((l) => l.sku === 'H-200')
  check(bread.promo && bread.amount < 8.4, `the bread line has the promotion (${bread.amount})`)
  const shelf0 = stockAt(s, 'S-14', 'H-200')
  const points0 = POS.memberOf(s, 'C-7').points
  // what can go back: never more than bought minus returned
  let info = POS.returnableOf(s, rc.id)
  check(info.receipt?.id === rc.id && info.lines.find((l) => l.sku === 'H-200')?.left === 3, `the receipt is found with 3 loaves to return (${info.error ?? ''})`)
  check(POS.returnableOf(s, 'P14-99999').error, 'an unknown receipt number is refused')
  check(!POS.returnSale(s, { ...base, of: rc.id, lines: [{ sku: 'H-200', qty: 4, reason: 'unwanted' }] }).ok, 'returning more than was bought is refused')
  let r = take(POS.returnSale(s, { ...base, of: rc.id, lines: [{ sku: 'H-200', qty: 2, reason: 'unwanted' }] }), 'return of 2 loaves with the receipt')
  const want = Math.round(((bread.amount * 2) / 3) * 100) / 100
  check(near(r.receipt.total, want), `the refund is what was paid after the promotion: ${money(r.receipt.total)}, want ${money(want)}`)
  check(r.receipt.refund.method === 'card' && r.receipt.refund.refundId, `the refund went back to the card (${JSON.stringify(r.receipt.refund)})`)
  const ret1 = r.receipt.id
  check(refunds(s, rc.id).length === 1 && near(refunds(s, rc.id)[0].payload.amount, want) && refunds(s, rc.id)[0].payload.paymentId === rc.payment.auth, 'one payment.refunded event on the original authorisation')
  check(s.systemsOfRecord.psp.journal.some((x) => x.type === 'REFUND' && x.ref === rc.id && near(x.amount, want)), 'the payment provider journal has the refund')
  check((s.sap.clearing ?? []).some((x) => x.type === 'REFUND' && x.ref === rc.id && near(x.amount, want)), 'SAP card clearing has the refund')
  check(rows(s, 'dbo.pos_returns').filter((x) => x.return_id === ret1 && x.original_receipt === rc.id && near(x.total, want)).length === 1, 'one dbo.pos_returns row')
  check(stockAt(s, 'S-14', 'H-200') === shelf0 + 2, `2 loaves back on the shelf (${shelf0} -> ${stockAt(s, 'S-14', 'H-200')})`)
  check(s.sap.docs.some((x) => x.matnr === ret1 && x.mvt === '252') && s.sap.docs.some((x) => x.matnr === ret1 && x.kind === 'fi' && /revenue 800000 debit/.test(x.text)), 'SAP has the 252 goods movement and the FI reversal of revenue')
  check(ev.eventsFor(s, { orderId: rc.id, type: 'order.returned' }).length === 1, 'one order.returned event on Kafka')
  check(POS.memberOf(s, 'C-7').points < points0 && r.receipt.points < 0, `loyalty points reversed (${points0} -> ${POS.memberOf(s, 'C-7').points})`)
  check(!POS.returnSale(s, { ...base, of: rc.id, lines: [{ sku: 'H-200', qty: 2, reason: 'unwanted' }] }).ok, 'the 2 returned loaves cannot go back twice')
  r = take(POS.returnSale(s, { ...base, of: rc.id, lines: [{ sku: 'H-200', qty: 1, reason: 'wrong-item' }] }), 'return of the last loaf')
  check(near(r.receipt.total + want, bread.amount), `the returns add up to the line paid: ${money(r.receipt.total + want)} of ${money(bread.amount)}`)
  check(!POS.returnSale(s, { ...base, of: ret1, lines: [{ sku: 'H-200', qty: 1 }] }).ok, 'a return is not returned')

  // damaged goes to the damaged location, cash comes from the drawer
  const cashSale = take(POS.sale(s, { ...base, lines: [{ sku: 'H-300', qty: 2 }], payment: { method: 'cash', tendered: 10 } }), 'cash sale')
  const shelf3 = stockAt(s, 'S-14', 'H-300')
  r = take(POS.returnSale(s, { ...base, of: cashSale.receipt.id, lines: [{ sku: 'H-300', qty: 1, reason: 'damaged' }] }), 'damaged return in cash')
  check(r.receipt.refund.method === 'cash' && stockAt(s, 'S-14', 'H-300') === shelf3 && damagedAt(s, 'S-14', 'H-300') === 1, `damaged: refunded in cash, not on the shelf, 1 in dbo.pos_damaged_stock (${damagedAt(s, 'S-14', 'H-300')})`)
  check(s.sap.docs.some((x) => x.matnr === r.receipt.id && x.mvt === '252' && /blocked/.test(x.text)), 'SAP puts the damaged item in blocked stock')

  // without a receipt: a supervisor, the current price, a limit
  check(!POS.returnSale(s, { ...base, of: null, lines: [{ sku: 'H-500', qty: 1, reason: 'unwanted' }], refund: 'credit' }).ok, 'a return without receipt needs a supervisor')
  check(!POS.returnSale(s, { ...base, of: null, approvedBy: 'lena.dorsey', lines: [{ sku: 'H-500', qty: 20, reason: 'unwanted' }], refund: 'cash' }).ok, 'a cash refund without receipt is limited')
  r = take(POS.returnSale(s, { ...base, of: null, approvedBy: 'lena.dorsey', lines: [{ sku: 'H-500', qty: 1, reason: 'unwanted' }], refund: 'credit' }), 'return without receipt as store credit')
  check(near(r.receipt.total, POS.itemOf(s, 'H-500').price) && r.receipt.refund.creditId && POS.creditsOf(s, 'S-14').some((c) => c.id === r.receipt.refund.creditId && near(c.amount, r.receipt.total)), `store credit at the current price (${JSON.stringify(r.receipt.refund)})`)

  // exchange: the new item costs more, the customer pays the difference; then one that costs less, the till refunds it
  const small = take(POS.sale(s, { ...base, lines: [{ sku: 'H-100', qty: 1 }], payment: { method: 'cash', tendered: 2 } }), 'sale to exchange')
  r = take(POS.exchange(s, { ...base, of: small.receipt.id, returnLines: [{ sku: 'H-100', qty: 1, reason: 'wrong-item' }], lines: [{ sku: 'H-500', qty: 1 }], payment: { method: 'cash', tendered: 5 } }), 'exchange paying the difference')
  check(r.sale && near(r.sale.payment.credit, 1.99) && near(r.sale.payment.change, 5 - (3.9 - 1.99)) && r.receipt.refund.method === 'exchange', `the customer pays ${money(3.9 - 1.99)} (${JSON.stringify(r.sale?.payment)})`)
  const big = take(POS.sale(s, { ...base, lines: [{ sku: 'H-500', qty: 1 }], payment: { method: 'cash', tendered: 5 } }), 'sale to exchange down')
  r = take(POS.exchange(s, { ...base, of: big.receipt.id, returnLines: [{ sku: 'H-500', qty: 1, reason: 'unwanted' }], lines: [{ sku: 'H-100', qty: 1 }] }), 'exchange refunding the difference')
  check(near(r.receipt.refund.amount, 3.9 - 1.99) && r.receipt.refund.method === 'cash' && r.sale.payment.method === 'exchange', `the till gives back ${money(3.9 - 1.99)} in cash (${JSON.stringify(r.receipt.refund)})`)

  // the X report counts returns and refunds; the Z report balances and reconciles with the POS database
  const x = POS.tillReport(s, { store: 'S-14', float: 150 })
  const cashIn = POS.receiptsOf(s, 'S-14').filter((v) => !v.kind && v.payment.method === 'cash').reduce((n, v) => n + v.total - (v.payment.credit ?? 0), 0)
  const cashOut = POS.receiptsOf(s, 'S-14').filter((v) => v.kind === 'return' && v.refund.method === 'cash').reduce((n, v) => n + v.refund.amount, 0)
  check(x.returns.count === 6 && near(x.expectedCash, 150 + cashIn - cashOut) && near(x.returns.cash, cashOut), `X report: ${x.returns.count} returns, cash refunds ${money(x.returns.cash)}, expected cash ${money(x.expectedCash)}`)
  const z = POS.tillClose(s, { ...base, counted: x.expectedCash, float: 150 })
  check(z.ok && z.report.overShort === 0 && z.report.reconciliation.match, `Z report balances and reconciles with returns (${z.summary})`)
  s = z.state

  // outages: posdb down queues the return (the card refund is made at once), SAP down waits, the payment provider down
  const card2 = take(POS.sale(s, { ...base, lines: [{ sku: 'H-500', qty: 2 }], payment: { method: 'card' } }), 'card sale before the outages')
  s = setBackend(s, 'posdb', { up: false })
  r = take(POS.returnSale(s, { ...base, of: card2.receipt.id, lines: [{ sku: 'H-500', qty: 1, reason: 'unwanted' }] }), 'return with posdb down')
  check(r.offline && r.receipt.pending.includes('posdb') && refunds(s, card2.receipt.id).length === 1, 'posdb down: the return is queued, the card refund is made')
  s = setBackend(s, 'posdb', { up: true })
  take(POS.syncQueue(s, { store: 'S-14' }), 'sync after posdb')
  take(POS.syncQueue(s, {}), 'second sync')
  check(rows(s, 'dbo.pos_returns').filter((v) => v.return_id === r.receipt.id).length === 1 && refunds(s, card2.receipt.id).length === 1, 'the queued return is booked once and refunded once')
  s = setBackend(s, 'erp', { up: false })
  r = take(POS.returnSale(s, { ...base, of: card2.receipt.id, lines: [{ sku: 'H-500', qty: 1, reason: 'unwanted' }] }), 'return with SAP down')
  check(r.receipt.pending.includes('sap'), 'SAP down: the return waits for SAP')
  s = setBackend(s, 'erp', { up: true })
  take(POS.retryPostings(s), 'retry SAP')
  take(POS.retryPostings(s), 'retry again')
  check(s.sap.docs.filter((d) => d.matnr === r.receipt.id && d.mvt === '252').length === 1, 'the return posts to SAP once')
  const card3 = take(POS.sale(s, { ...base, lines: [{ sku: 'H-100', qty: 2 }], payment: { method: 'card' } }), 'card sale before the provider outage')
  s = setBackend(s, 'psp', { up: false })
  const refused = POS.returnSale(s, { ...base, of: card3.receipt.id, lines: [{ sku: 'H-100', qty: 1, reason: 'unwanted' }] })
  check(!refused.ok && /cash|store credit/i.test(refused.summary), `provider down: no card refund, cash or store credit offered (${refused.summary})`)
  r = take(POS.returnSale(s, { ...base, of: card3.receipt.id, lines: [{ sku: 'H-100', qty: 1, reason: 'unwanted' }], refund: 'pending' }), 'card refund kept pending')
  check(r.receipt.pending.includes('psp') && refunds(s, card3.receipt.id).length === 0, 'the card refund is pending')
  s = setBackend(s, 'psp', { up: true })
  take(POS.retryPostings(s), 'retry the refund')
  take(POS.retryPostings(s), 'retry the refund again')
  check(refunds(s, card3.receipt.id).length === 1 && !POS.receiptsOf(s, 'S-14').find((v) => v.id === r.receipt.id).pending.length, 'the pending card refund is made once')
  r = take(POS.returnSale(setBackend(s, 'psp', { up: false }), { ...base, of: card3.receipt.id, lines: [{ sku: 'H-100', qty: 1, reason: 'unwanted' }], refund: 'cash' }), 'provider down: cash instead')

  // an online order returned at the till goes through returns-prc-api (the store return of the store tablet)
  const d = driver()
  const oid = d.order([{ sku: 'H-200', qty: 2 }, { sku: 'H-100', qty: 1 }])
  d.deliver(oid)
  const on = POS.returnableOf(d.s, oid)
  check(on.online && on.lines.length === 2, `an online order is found at the till (${on.error ?? ''})`)
  const o = POS.onlineReturn(d.s, { ...base, orderId: oid, lines: [{ sku: 'H-200', qty: 1, reason: 'damaged' }] })
  check(o.ok && near(sor.payments(o.state).find((p) => p.orderId === oid)?.refunded, 2.8), `online order: 1 loaf refunded by the payment provider (${o.summary})`)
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

// ---------- 15. customer mail reaches cases: webmail -> mail server -> Email-to-Case -> the case and Salesforce ----------
part('customer mail reaches cases', () => {
  const agent = { user: 'priya.shah', name: 'Priya Shah' }
  const mara = CUSTOMER.email
  const svc = CS.SERVICE_MAILBOX
  let s = CS.syncCases(openConsole())
  const later = (x, ms) => ({ ...x, clock: (x.clock ?? 0) + ms })
  const box = (x, who, folder = 'INBOX') => x.mailServer.accounts[who]?.folders?.[folder] ?? []
  const caseNo = CS.allCases(s).find((c) => c.customerId === CUSTOMER.id && CS.isActive(c))?.id
  check(caseNo, `a seeded open case of ${CUSTOMER.id}`)
  const write = (x, subject, text, from = mara) => {
    const r = MS.customerSend(x, from, { to: [`Brightmart Customer Service <${svc}>`], subject, text })
    check(r.result?.ok, `the webmail sends "${subject}" (${r.result?.error})`)
    return r
  }

  // a fresh practice: the first mail of a customer reaches the service mailbox and opens a case at once
  const fresh = CS.customerMail(openConsole(), mara, { to: [svc], subject: 'Hello', text: 'My first question.' })
  check(fresh.result?.ok && !fresh.result.bounced.length && fresh.cases?.results?.[0]?.action === 'new', `a fresh practice: the first customer mail opens a case (${fresh.cases?.message ?? fresh.result?.bounced?.[0]?.reply})`)
  check(CS.allCases(fresh.state).length > 1, 'a fresh practice: the seeded cases are there too')

  // the agent asks for photos: the reply carries the thread token and arrives in Mara's mailbox
  let r = CS.replyToCase(s, caseNo, { ...CS.fillTemplate(s, CS.caseOf(s, caseNo), 'photos', agent), then: 'Waiting on customer' }, agent)
  check(r.ok, `the agent replies on ${caseNo} (${r.message})`)
  s = later(r.state, 2 * HOUR)
  const asked = box(s, mara).find((m) => m.subject.includes(`[${caseNo}]`))
  check(asked && /^Brightmart Customer Service <service@/.test(asked.from), `the reply with [${caseNo}] is in Mara's inbox`)

  // Mara answers: SMTP on port 25 from her provider, delivered to the service mailbox, a copy in her Sent folder
  const sent = write(s, `Re: ${asked.subject}`, 'Here are the photos of the box.')
  const mid = sent.result.messageId
  check(/@mail\.example>$/.test(mid), `the message ID is her provider's (${mid})`)
  check(box(sent.state, svc).some((m) => m.messageId === mid && !m.flags.includes('\\Seen')), 'the mail is in the service INBOX, unseen')
  check(box(sent.state, mara, 'Sent').some((m) => m.messageId === mid), 'a copy is in her Sent folder')
  const smtp = sent.state.mailServer.log.filter((l) => l.client === 'mx.mail.example').map((l) => l.text)
  check(smtp.some((x) => x.startsWith('RCPT TO:<service@')) && smtp.some((x) => /250 2\.0\.0 Ok: queued as/.test(x)), 'Postfix logs the SMTP dialogue of mx.mail.example')
  check(sent.state.mailServer.log.some((l) => l.proto === 'LMTP' && l.text.startsWith(mid) && /to=<service@/.test(l.text)), 'the delivery to the service mailbox is logged with the message ID')

  // Email-to-Case: the mail joins the case, the waiting case opens and its resolution clock runs again
  const paused = CS.caseOf(sent.state, caseNo).waitingSince
  let e = CS.emailToCase(sent.state)
  let c = CS.caseOf(e.state, caseNo)
  const got = c.messages.at(-1)
  check(e.ok && e.results.length === 1 && e.results[0].caseId === caseNo && e.results[0].action === 'reopened', `Email-to-Case files the mail on ${caseNo} (${e.message})`)
  check(got.dir === 'in' && got.channel === 'Email' && got.messageId === mid && /photos/.test(got.text), 'the conversation has the customer mail, channel Email')
  check(c.status === 'Open' && c.waitingSince === null && c.pausedMs >= 2 * HOUR && paused !== null, `Waiting on customer -> Open, the paused time is kept (${c.status}, ${c.pausedMs})`)
  check(c.history.some((h) => h.text.includes(mid)), 'the case history has a line with the message ID')
  check(box(e.state, svc).find((m) => m.messageId === mid)?.flags.includes('\\Seen'), 'Email-to-Case marks the mail \\Seen')
  check(e.state.mailServer.log.some((l) => l.client === 'Salesforce Email-to-Case' && l.proto === 'IMAP' && /UID STORE .*\\Seen/.test(l.text)), 'its IMAP session is in the mail server log')
  const org = (x) => x.salesforce.orgs.Sandbox.records
  check(org(e.state).EmailMessage?.some((m) => m.ParentId === c.sf.id && m.Incoming === true && m.MessageIdentifier === mid), 'Salesforce has the EmailMessage on the case')
  check(org(e.state).Case.find((x) => x.Id === c.sf.id)?.Status === 'Working', 'the Salesforce case is Working again')
  const again = CS.emailToCase(e.state)
  check(again.state === e.state && !again.results.length, 'a second run takes nothing twice')

  // a resolved case opens again; a closed case stays closed and the mail opens a follow-up case
  s = CS.resolveCase(e.state, caseNo, { reason: 'Resolved: replacement sent' }, agent).state
  e = CS.emailToCase(write(s, `Re: Case ${caseNo} is solved [${caseNo}]`, 'The replacement is broken too.').state)
  check(CS.caseOf(e.state, caseNo).status === 'Open' && CS.caseOf(e.state, caseNo).resolvedAt === null, `the resolved case opens again (${CS.caseOf(e.state, caseNo).status})`)
  s = CS.closeCase(CS.resolveCase(e.state, caseNo, { reason: 'Resolved: replacement sent' }, agent).state, caseNo, {}, agent).state
  e = CS.emailToCase(write(s, `Re: Case ${caseNo} is solved [${caseNo}]`, 'One more thing.').state)
  const follow = CS.caseOf(e.state, e.results[0]?.caseId)
  check(CS.caseOf(e.state, caseNo).status === 'Closed' && follow && follow.id !== caseNo && follow.parentId === caseNo && follow.customerId === CUSTOMER.id && follow.channel === 'Email', `a closed case gets a follow-up case (${e.message})`)
  check(follow && org(e.state).Case.find((x) => x.Id === follow.sf.id)?.ParentId === CS.caseOf(e.state, caseNo).sf.id, 'the Salesforce follow-up case points to its parent')

  // without a case number: a new case for the customer Salesforce knows, and the auto-response with its number
  e = CS.emailToCase(write(e.state, 'Where is my voucher?', 'I did not get the voucher from the store.').state)
  c = CS.caseOf(e.state, e.results[0]?.caseId)
  check(c && c.customerId === CUSTOMER.id && c.channel === 'Email' && c.status === 'New' && c.source === 'Email-to-Case' && c.subject === 'Where is my voucher?', `a mail without a case number opens a case for ${CUSTOMER.id} (${e.message})`)
  const ack = box(e.state, mara).find((m) => m.subject.includes(`[${c?.id}]`))
  check(ack && ack.text.includes(c.id), 'the auto-response with the case number arrives')
  check(c && c.firstResponseAt === null, 'the auto-response is no first response')

  // an unknown sender: a case without a customer, answered at the address of the mail
  e = CS.emailToCase(write(e.state, 'Do you sell gift cards?', 'Hello, do you?', 'robin.vale@mail.example').state)
  c = CS.caseOf(e.state, e.results[0]?.caseId)
  check(c && c.customerId === null && c.supplied?.email === 'robin.vale@mail.example', `an unknown sender gives a case without a customer (${c?.customerId})`)
  check(box(e.state, 'robin.vale@mail.example').some((m) => m.subject.includes(`[${c?.id}]`)), 'the unknown sender gets the auto-response')
  r = CS.replyToCase(e.state, c.id, { text: 'Yes, at every till.', then: 'Resolved' }, agent)
  check(r.ok && box(r.state, 'robin.vale@mail.example').some((m) => /Yes, at every till/.test(m.text)), `the agent answers the unknown sender (${r.message})`)

  // the mail server down: nothing reaches customer service, the customer gets the bounce
  const down = MS.customerSend(MS.setMailServer(e.state, { up: false }), mara, { to: [svc], subject: 'Hello?', text: 'Anyone?' })
  check(down.result.bounced.length === 1 && !box(down.state, svc).some((m) => m.subject === 'Hello?') && box(down.state, mara).some((m) => m.subject === 'Undelivered Mail Returned to Sender'), 'mail server down: the customer gets a bounce')

  // templates read naturally without an order, a tracking number or a refund
  const plain = CS.openCase(e.state, { subject: 'Broken mug', customerId: 'C-8', category: 'Damaged item' }, agent)
  for (const x of [plain.case, ...CS.allCases(plain.state).slice(0, 4)])
    for (const t of CS.TEMPLATES) {
      const f = CS.fillTemplate(plain.state, x, t.id, agent)
      check(!/ - |\{|\}|undefined|null|order -|-\./.test(`${f.subject}\n${f.text}`), `template ${t.id} on ${x.id} reads: ${f.subject} | ${f.text.split('\n')[2]}`)
    }
  check(CS.fillTemplate(plain.state, plain.case, 'photos', agent).text.includes('the item you ordered'), 'Ask for photos: "the item you ordered" without an order')
})

// ---------- 15. infrastructure down: an alert and one incident per outage; Service Bus and ServiceNow queue ----------
part('infrastructure outages raise one incident', () => {
  const d = driver()
  const incs = (s, key) => (s.servicenow?.tables?.incident ?? []).filter((x) => x.correlation_id === key)
  const alertOf = (s, id) => monitoringView(s).alerts.find((a) => a.id === `infra-down:${id}`)
  const errors = (s, t, re) => s.apps.filter((a) => a.env === 'Sandbox' && (a.logs ?? []).some((l) => l.t >= t && l.level === 'ERROR' && re.test(l.text))).length
  const ids = (s) => s.kafka.clusters['brightmart-events'].brokers.map((b) => b.id)

  // Kafka: every broker stopped, then started again
  let s = ids(d.s).reduce((x, id) => stopBroker(x, 'brightmart-events', id).state, d.s)
  s = advance(s, 20 * MINUTE)
  check(alertOf(s, 'kafka')?.severity === 'Critical', 'Kafka down: a Critical infrastructure alert')
  check(incs(s, 'infra:kafka').length === 1 && incs(s, 'infra:kafka')[0].state === '1', `Kafka down for 20 minutes: one incident (${incs(s, 'infra:kafka').length})`)
  check(errors(s, d.s.clock, /Kafka cluster brightmart-events is not reachable/) > 0, 'Kafka down: the producing apps log an ERROR')
  s = advance(ids(s).reduce((x, id) => startBroker(x, 'brightmart-events', id).state, s), 2 * MINUTE)
  const k = incs(s, 'infra:kafka')
  check(k.length === 1 && k[0].state === '6' && /answered again/.test(k[0].close_notes) && !alertOf(s, 'kafka'), `Kafka back: the incident is resolved with a close note, the alert is gone (${k[0]?.close_notes})`)

  // SQL Server and the mail server, the same way
  for (const [id, down, up] of [
    ['sql', (x) => ((x = structuredClone(x)), (x.databases.servers['brightmart-sql'].up = false), x), (x) => ((x = structuredClone(x)), (x.databases.servers['brightmart-sql'].up = true), x)],
    ['mail', (x) => setMailServer(x, { up: false }), (x) => setMailServer(x, { up: true })],
  ]) {
    let x = advance(down(d.s), 10 * MINUTE)
    check(alertOf(x, id) && incs(x, `infra:${id}`).length === 1, `${id} down: an alert and one incident (${incs(x, `infra:${id}`).length})`)
    x = advance(up(x), 2 * MINUTE)
    check(incs(x, `infra:${id}`).length === 1 && incs(x, `infra:${id}`)[0].state === '6' && !alertOf(x, id), `${id} back: the incident is resolved`)
  }

  // Service Bus: a pickup order's store copy waits without using up attempts, a stock count queues its message; both go once
  s = SB.setNamespaceUp(d.s, 'brightmart-bus', false)
  const placed = shopCall(s, { type: 'checkout', items: [{ sku: 'H-200', qty: 1 }], fulfilment: 'pickup' })
  check(placed.ok, `Service Bus down: a pickup order is still placed (${placed.status})`)
  const orderId = placed.data.orderId
  const store = (x) => ev.eventsFor(x, { orderId }).find((e) => e.type === 'order.placed')?.copies.find((c) => c.sub === 'store')
  s = advance(placed.state, 20 * MINUTE)
  check(store(s)?.status === 'waiting' && store(s).attempts === 0, `Service Bus down: the store copy waits, no attempt used (${store(s)?.status} ${store(s)?.attempts})`)
  check(incs(s, 'infra:servicebus').length === 1, 'Service Bus down: one incident')
  const counted = (x) => x.serviceBus.namespaces['brightmart-bus'].topics['store-events'].subscriptions.analytics.messages.filter((m) => /"onHand":17/.test(m.body)).length
  const cnt = ops.operationOf('stock-count').run(s, { storeId: 'S-12', sku: 'H-100', qty: 17 })
  check(cnt.ok && counted(cnt.state) === 0, `Service Bus down: the count is saved and its message queued (${cnt.summary})`)
  s = advance(SB.setNamespaceUp(cnt.state, 'brightmart-bus', true), HOUR)
  check(store(s)?.status === 'delivered' && counted(s) === 1, `Service Bus back: the store copy is delivered and the count sent once (${store(s)?.status}, ${counted(s)})`)
  check(incs(s, 'infra:servicebus')[0]?.state === '6', 'Service Bus back: the incident is resolved')

  // ServiceNow: nothing is written while it is down; each queued incident is created once when it is back
  const n0 = (d.s.servicenow?.tables?.incident ?? []).length
  s = advance(stopApp(SN.setServicenowUp(d.s, false), 'store-ops-prc-api', 'Sandbox'), MINUTE)
  s = advance(shopCall(s, { type: 'checkout', items: [{ sku: 'H-200', qty: 1 }], fulfilment: 'pickup' }).state, 40 * MINUTE)
  const all = (x) => (x.servicenow?.tables?.incident ?? []).length
  check(all(s) === n0 && alertOf(s, 'servicenow') && monitoringView(s).alerts.some((a) => a.rule === 'consumer-lag'), `ServiceNow down: the alerts show and no incident is written (${all(s) - n0})`)
  s = advance(finishDeploys(startApp(s, 'store-ops-prc-api', 'Sandbox')), 10 * MINUTE)
  const fault = ops.operationOf('raise-incident').run(s, { summary: 'Scale at till 2 reads wrong' })
  check(fault.ok && all(fault.state) === n0, `ServiceNow down: a reported fault is queued (${fault.summary})`)
  s = advance(SN.setServicenowUp(fault.state, true), 5 * MINUTE)
  s = advance(s, HOUR)
  const of = (re) => (s.servicenow.tables.incident ?? []).filter((x) => re.test(`${x.correlation_id} ${x.short_description}`))
  check(of(/^lag:store /).length === 1 && of(/Scale at till 2/).length === 1, `ServiceNow back: the lag incident and the fault are created once (${of(/^lag:store /).length}, ${of(/Scale at till 2/).length})`)
  check(incs(s, 'infra:servicenow').length === 1 && incs(s, 'infra:servicenow')[0].state === '6', 'ServiceNow back: its own outage is recorded once, resolved')
})

// ---------- 16. after-sales: returns and refunds survive outages, and complete once ----------
part('returns survive outages', () => {
  const inbox = (s) => s.mailServer?.accounts?.[CUSTOMER.email]?.folders?.INBOX ?? []
  const mailsOf = (s, re) => inbox(s).filter((m) => re.test(m.subject ?? '')).length
  const refundEvents = (s, id) => ev.eventsFor(s, { orderId: id, type: 'payment.refunded' })
  const delivered = (items = [{ sku: 'H-603', qty: 1 }]) => {
    const d = driver()
    const id = d.order(items)
    d.deliver(id)
    return { d, id }
  }

  // the payment provider down: the goods come back, the refund is kept as pending (visible everywhere), retried by
  // returns-prc-api and made once when the provider answers again
  {
    const { d, id } = delivered()
    const u0 = d.u('H-603')
    const cap = d.pay(id).captured
    d.s = setBackend(d.s, 'psp', { up: false })
    const r = d.call({ type: 'return', orderId: id })
    const o = d.order0(id)
    check(r.ok && r.data?.status === 'REFUND_PENDING' && near(r.data.refundPending, cap) && Number(r.data.refunded) === 0, `PSP down: the return is taken with its refund pending (${r.status} ${JSON.stringify(r.data)})`)
    check(o.status === 'RETURNED' && near(o.refundPending?.amount, cap) && d.u('H-603') === u0 + 1, `PSP down: the order is returned, the goods are back in SAP (${u0} -> ${d.u('H-603')}) and the refund is pending`)
    check(d.pay(id).refunded === 0 && d.pay(id).status === 'REFUND PENDING' && refundEvents(d.s, id).length === 0, `PSP down: no money moved, Payments says ${d.pay(id).status}`)
    check(sor.statusLabel(o) === 'Returned, refund pending', `Operations shows "${sor.statusLabel(o)}"`)
    check(ev.eventsFor(d.s, { orderId: id, type: 'order.returned' }).length === 1, 'PSP down: order.returned is published once (SAP returns order and goods receipt)')
    check(inbox(d.s).some((m) => /return for order/.test(m.subject) && /refund .* is delayed/.test(m.text ?? '')), 'PSP down: the return mail tells the customer the refund is delayed')
    check(!d.call({ type: 'return', orderId: id }).ok, 'PSP down: a second return is refused')
    const goodwill = sor.refund(setBackend(d.s, 'psp', { up: true }), d.pay(id).paymentId, 1, 'Goodwill')
    check(!goodwill.ok, `a refund by hand cannot take the pending money twice (${goodwill.message})`)
    d.s = advance(d.s, 15 * MINUTE)
    check(d.order0(id).refundPending?.tries > 1 && d.pay(id).refunded === 0, `PSP still down: returns-prc-api tried again, the refund stays pending (tries ${d.order0(id).refundPending?.tries})`)
    check((d.s.apps.find((a) => a.name === 'returns-prc-api' && a.env === 'Sandbox')?.logs ?? []).some((l) => l.level === 'WARN' && l.text.includes(`event:${o.refundPending.cid}`) && /still pending/.test(l.text)), 'returns-prc-api logs the pending refund with the correlation ID of the return')
    // the provider back while returns-prc-api is stopped: nothing until the app runs again
    d.s = advance(setBackend(stopApp(d.s, 'returns-prc-api', 'Sandbox'), 'psp', { up: true }), 15 * MINUTE)
    check(d.order0(id).refundPending && d.pay(id).refunded === 0, 'returns-prc-api stopped: the pending refund waits')
    d.s = advance(finishDeploys(startApp(d.s, 'returns-prc-api', 'Sandbox')), 15 * MINUTE)
    d.s = advance(d.s, HOUR)
    check(!d.order0(id).refundPending && d.order0(id).refundId && near(d.pay(id).refunded, cap) && d.pay(id).status === 'REFUNDED', `back: the refund ${d.order0(id).refundId} of ${money(cap)} is made (${d.pay(id).status}, ${money(d.pay(id).refunded)})`)
    check(sor.statusLabel(d.order0(id)) === 'Returned', `Operations shows "${sor.statusLabel(d.order0(id))}"`)
    check(mailsOf(d.s, /refund of EUR 9\.90 is on its way/) === 1, `back: one refund mail (${mailsOf(d.s, /refund of EUR 9\.90 is on its way/)})`)
    sameRefundEverywhere(d, id, 'pending return refund')
    uniqueIds(d.s, 'pending return refund')
    sameStock(d, 'pending return refund')
  }

  // SAP down: the warehouse cannot book the goods, so nothing is restocked and nothing refunded; taken again later once
  {
    const { d, id } = delivered()
    const u0 = d.u('H-603')
    const r = shopCall(setBackend(d.s, 'erp', { up: false }), { type: 'return', orderId: id })
    const o = r.state.shop.orders.find((x) => x.orderId === id)
    check(!r.ok && o.status === 'DELIVERED' && !o.restocked && r.state.sap.materials['H-603'].unrestricted === u0 && sor.payments(r.state).find((p) => p.orderId === id).refunded === 0, `SAP down: the return answers ${r.status} and changes nothing`)
    check((r.state.apps.find((a) => a.name === 'warehouse-sys-api' && a.env === 'Sandbox')?.logs ?? []).some((l) => l.level === 'ERROR' && /JCO_ERROR_COMMUNICATION/.test(l.text)), 'SAP down: warehouse-sys-api logs the failed goods receipt')
    const again = d.call({ type: 'return', orderId: id })
    check(again.ok && d.u('H-603') === u0 + 1, `SAP back: the return goes through once (${again.status})`)
    sameRefundEverywhere(d, id, 'return after SAP outage')
  }

  // the mail cannot leave: the return and its refund stand, the return mail goes from the bus once the app runs
  {
    const { d, id } = delivered()
    d.s = stopApp(d.s, 'notifications-sys-api', 'Sandbox')
    const r = d.call({ type: 'return', orderId: id })
    check(r.ok && d.order0(id).status === 'RETURNED' && near(d.pay(id).refunded, d.pay(id).captured), `notifications-sys-api stopped: the return and its refund go through (${r.status})`)
    d.s = advance(finishDeploys(startApp(d.s, 'notifications-sys-api', 'Sandbox')), 10 * MINUTE)
    d.s = advance(d.s, HOUR)
    check(mailsOf(d.s, new RegExp(`return for order ${id} is registered`)) === 1, `notifications-sys-api back: the return mail arrives once (${mailsOf(d.s, new RegExp(`return for order ${id}`))})`)
    check(!d.call({ type: 'return', orderId: id }).ok && d.pay(id).refunds.length === 1, 'the return is not taken (or refunded) a second time')
    sameRefundEverywhere(d, id, 'return with the mail down')
  }

  // a part return at the store with the provider down: pending, no goods booked back, no second part while pending;
  // the rest returned later restocks the order and the money adds up to what was captured
  {
    const { d, id } = delivered()
    const u0 = d.u('H-603')
    const cap = d.pay(id).captured
    const ret = (amount) => ops.operationOf('store-return').run(d.s, { orderId: id, customerId: 'C-7', amount, reason: 'damaged' })
    d.s = setBackend(d.s, 'psp', { up: false })
    let out = ret(2)
    d.s = out.state
    check(out.ok && /pending/.test(out.summary) && near(d.order0(id).refundPending?.amount, 2) && d.order0(id).status === 'DELIVERED' && d.u('H-603') === u0, `PSP down: the part return is taken, its refund pending, no goods booked back (${out.summary})`)
    check(!ret(1).ok, 'a second part return waits until the pending refund is made')
    d.s = advance(setBackend(d.s, 'psp', { up: true }), 15 * MINUTE)
    check(!d.order0(id).refundPending && near(d.pay(id).refunded, 2), `back: the part refund of 2.00 is made once (${money(d.pay(id).refunded)})`)
    out = ret(Math.round((cap - 2) * 100) / 100)
    d.s = out.state
    check(out.ok && d.order0(id).status === 'RETURNED' && d.u('H-603') === u0 + 1 && near(d.pay(id).refunded, cap), `the rest returned: RETURNED, goods back once, ${money(d.pay(id).refunded)} of ${money(cap)} refunded (${out.summary})`)
    sameRefundEverywhere(d, id, 'part return with the PSP down')
    uniqueIds(d.s, 'part return with the PSP down')
    sameStock(d, 'part return with the PSP down')
  }

  // Kafka down: the return stands, SAP and the other subscribers get its events once the brokers are back
  {
    const { d, id } = delivered()
    const brokers = d.s.kafka.clusters['brightmart-events'].brokers.map((b) => b.id)
    d.s = brokers.reduce((x, b) => stopBroker(x, 'brightmart-events', b).state ?? x, d.s)
    const r = d.call({ type: 'return', orderId: id })
    check(r.ok && d.refundDocs([d.order0(id).refundId]).length === 0, `Kafka down: the return goes through and its SAP posting waits (${r.status})`)
    d.s = advance(brokers.reduce((x, b) => startBroker(x, 'brightmart-events', b).state ?? x, d.s), 15 * MINUTE)
    sameRefundEverywhere(d, id, 'return with Kafka down')
  }

  // a short pick refunded while the mail server and the mail gateway are down: the refund mail goes out once they answer
  {
    const d = driver()
    const id = d.order([{ sku: 'H-603', qty: 1 }, { sku: 'H-100', qty: 1 }])
    d.capture(id)
    d.toPicking(id)
    const r = after.outOfStock(setBackend(setMailServer(d.s, { up: false }), 'notify', { up: false }), id, 'H-100')
    check(r.event && !r.event.blocked, `mail down: the short pick is refunded (${r.event?.what})`)
    d.s = advance(setBackend(setMailServer(r.state, { up: true }), 'notify', { up: true }), 5 * MINUTE)
    check(mailsOf(d.s, /refund of EUR 1\.99 is on its way/) === 1, `mail back: one refund mail for the short pick (${mailsOf(d.s, /refund of EUR 1\.99/)})`)
    sameRefundEverywhere(d, id, 'short pick with the mail down')
  }

  // a refund by customer service with the provider down changes nothing
  {
    const { d, id } = delivered()
    const opened = CS.openCase(d.s, { subject: 'Damaged', customerId: 'C-7', orderId: id, category: 'Damaged item' }, { user: 'priya.shah', name: 'Priya Shah' })
    const r = CS.refundForCase(setBackend(opened.state, 'psp', { up: false }), opened.case.id, 3, 'Damaged item', { user: 'priya.shah', name: 'Priya Shah' })
    check(!r.ok && sor.payments(r.state).find((p) => p.orderId === id).refunded === 0, `PSP down: the case refund is refused and nothing moves (${r.message})`)
  }
})

// ---------- 16. an online order after checkout: every system tells the same story at every step ----------
part('order life cycle everywhere', () => {
  const MAILS = [['confirmed', /is confirmed$/], ['on its way', /is on its way$/], ['ready', /is ready for pickup$/], ['delivered', /is delivered$/], ['collected', /^Thank you for collecting/], ['missed', /^We missed you/], ['reminder', /is waiting for you$/], ['cancelled', /is cancelled/], ['substituted', /replaces/], ['short', /back for|not charged/]]
  const mailsOf = (s, id) => (s.mailServer?.accounts?.[CUSTOMER.email]?.folders?.INBOX ?? []).filter((m) => (m.subject ?? '').includes(id))
  const kinds = (s, id) => mailsOf(s, id).map((m) => MAILS.find(([, re]) => re.test(m.subject))?.[0] ?? m.subject)
  const sqlRows = (s) => DB.tablesOf(DB.serverOf(DB.upgradeDatabases(structuredClone(s)), 'brightmart-sql'))?.['dbo.order_events']?.rows ?? []
  const oraRows = (s) => DB.tablesOf(DB.serverOf(DB.upgradeDatabases(structuredClone(s)), 'brightmart-ora'))?.['BRIGHTMART.SHIPMENTS']?.rows ?? []
  const dwRows = (s) => s.snowflake?.dbs?.BRIGHTMART_DW?.schemas?.EVENTS?.tables?.FACT_ORDER_EVENTS?.rows ?? []
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const SHOWN = { CONFIRMED: 'CONFIRMED', PICKING: 'PICKING', IN_TRANSIT: 'IN_TRANSIT', READY: 'READY', DELIVERED: 'DELIVERED', CANCELLED: 'CANCELLED' }
  // want: { status, issued (SAP goods issue and its documents), captured (the money taken), events, mails }
  const agree = (d, id, label, want) => {
    const o = d.order0(id)
    const tag = `${o?.fulfilment} ${id} ${label}`
    check(o?.status === want.status, `${tag}: the shop order is ${o?.status}, expected ${want.status}`)
    const tr = shopCall(d.s, { type: 'tracking', orderId: id })
    check(tr.data?.status === SHOWN[want.status], `${tag}: the tracking the customer sees says ${tr.data?.status}`)
    check(ctl.shipments(d.s).find((x) => x.orderId === id)?.status === want.status, `${tag}: Operations Orders says ${ctl.shipments(d.s).find((x) => x.orderId === id)?.status}`)
    if (want.stage) check(sor.wmsOrders(d.s).find((x) => x.orderId === id)?.stage === want.stage, `${tag}: the WMS job is ${sor.wmsOrders(d.s).find((x) => x.orderId === id)?.stage}, expected ${want.stage}`)
    // SAP: the goods issue moves the stock and posts delivery, 601, invoice and its accounting document, once
    const docs = (d.s.sap.docs ?? []).filter((x) => x.ref === o.salesOrder)
    const n = (re) => docs.filter((x) => re.test(x.type ?? '')).length
    const issued = Boolean(d.sales(id)?.goodsIssued)
    const one = want.issued ? 1 : 0
    check(issued === want.issued && n(/^Outbound delivery/) === one && n(/movement type 601/) === one && n(/^Invoice \(F2\)/) === one && n(/\(RV\)/) === one, `${tag}: SAP goods issue ${issued}, delivery ${n(/^Outbound delivery/)}, 601 ${n(/movement type 601/)}, invoice ${n(/^Invoice \(F2\)/)}, RV ${n(/\(RV\)/)} (expected ${one} each)`)
    const invoice = docs.find((x) => /^Invoice \(F2\)/.test(x.type ?? ''))
    if (invoice) check(near(invoice.amount, o.total), `${tag}: the SAP invoice is ${money(invoice.amount)}, the order total ${money(o.total)}`)
    // the money: captured once, when the goods leave for the customer (shipped or collected)
    const p = d.pay(id)
    const caps = ev.eventsFor(d.s, { orderId: id, type: 'payment.captured' })
    check(near(p.captured, want.captured ? o.total : 0) && caps.length === one && n(/Incoming payment/) === one, `${tag}: PSP captured ${money(p.captured)} (${p.status}), ${caps.length} payment.captured events, ${n(/Incoming payment/)} SAP incoming payments; expected ${want.captured ? money(o.total) : 'nothing'} once`)
    if (caps[0]) check(near(caps[0].payload.amount, o.total), `${tag}: payment.captured says ${money(caps[0].payload.amount)}, the order total ${money(o.total)}`)
    // none of these orders gives money back: no refund at the provider, on the bus or in SAP FI
    check(p.refunded === 0 && !p.refunds.length && !ev.eventsFor(d.s, { orderId: id, type: 'payment.refunded' }).length && n(/Outgoing payment/) === 0, `${tag}: a refund where no money went back (PSP ${money(p.refunded)}, ${p.refunds.length} rows, ${n(/Outgoing payment/)} SAP outgoing payments)`)
    // Salesforce: the Order follows the life of the order
    const sfStatus = { CONFIRMED: 'Activated', PICKING: 'Activated', IN_TRANSIT: 'Shipped', READY: 'Ready for Pickup', DELIVERED: o.fulfilment === 'pickup' || o.fulfilment === 'curbside' ? 'Collected' : 'Delivered', CANCELLED: 'Cancelled' }[want.status]
    const sfOrder = (d.s.salesforce?.orgs?.Sandbox?.records?.Order ?? []).find((x) => x.Brightmart_Order_Id__c === id)
    check(sfOrder?.Status === sfStatus, `${tag}: the Salesforce Order is ${sfOrder?.Status}, expected ${sfStatus}`)
    // the ship notice goes to the carrier of the order
    const edi = (d.s.b2b?.tx ?? []).filter((x) => x.type === '856' && x.dir === 'out' && JSON.stringify(x.src ?? {}).includes(`"${id}"`))
    if (want.issued && !(o.fulfilment === 'pickup' || o.fulfilment === 'curbside')) check(edi.length === 1 && edi[0].partner === (o.fulfilment === 'ship' ? 'kestrel' : 'bayline'), `${tag}: ${edi.length} EDI 856 to ${edi.map((x) => x.partner).join(', ') || 'nobody'}, expected one to ${o.fulfilment === 'ship' ? 'Kestrel Parcel' : 'Bayline Logistics'}`)
    // Kafka: the order events in order, none twice; each copy landed once in SQL Server, Snowflake and Salesforce
    const evs = ev.eventsFor(d.s, { orderId: id }).reverse()
    check(same(evs.map((e) => e.type), want.events), `${tag}: the bus has ${evs.map((e) => e.type).join(', ')}; expected ${want.events.join(', ')}`)
    const stuck = evs.flatMap((e) => e.copies.filter((c) => !['delivered', 'origin', 'sync'].includes(c.status)).map((c) => `${e.type} ${c.sub} ${c.status}`))
    check(!stuck.length, `${tag}: copies not delivered: ${stuck.join(', ')}`)
    const sql = sqlRows(d.s)
    const dw = dwRows(d.s)
    const tasks = d.s.salesforce?.orgs?.Sandbox?.records?.Task ?? []
    for (const e of evs) {
      const subs = e.copies.map((c) => c.sub)
      if (subs.includes('reporting')) check(sql.filter((r) => r.event_id === e.id).length === 1, `${tag}: SQL Server has ${sql.filter((r) => r.event_id === e.id).length} rows of ${e.type} ${e.id}`)
      if (subs.includes('dw')) check(dw.filter((r) => JSON.stringify(r).includes(`"${e.id}"`) || JSON.stringify(r).includes(`'${e.id}'`)).length === 1, `${tag}: Snowflake has ${dw.filter((r) => JSON.stringify(r).includes(e.id)).length} rows of ${e.type} ${e.id}`)
      if (subs.includes('crm')) check(tasks.filter((t) => t.Brightmart_Event_Id__c === e.id).length === 1, `${tag}: Salesforce has ${tasks.filter((t) => t.Brightmart_Event_Id__c === e.id).length} tasks of ${e.type}`)
    }
    // the mails: one per milestone, in the order they happened, each reading right
    check(same(kinds(d.s, id), want.mails), `${tag}: the customer got ${kinds(d.s, id).join(', ') || 'no mail'}; expected ${want.mails.join(', ')}`)
    const listed = mailsOf(d.s, id)
    for (const m of listed) mailReads(m, o, tag)
    // the newest mail with the articles has the order as it is now
    const newest = /^Total EUR ([\d.]+)$/m.exec(listed.filter((m) => /^Total EUR/m.test(m.text ?? '')).at(-1)?.text ?? '')
    if (newest) check(near(newest[1], o.total), `${tag}: the newest mail says a total of ${newest[1]}, the order is ${money(o.total)}`)
  }
  // a mail lists the lines so they add up to the total (promotion and delivery fee as lines), names as the shop shows
  // them; a pickup order says where to collect it and has no tracking number, a carrier order has its tracking number
  const mailReads = (m, o, tag) => {
    const text = m.text ?? ''
    const what = `${tag}: mail "${m.subject}"`
    check(!/\d+ x Brightmart /.test(text), `${what} names the articles with "Brightmart": ${text.split('\n').find((l) => / x Brightmart /.test(l))}`)
    const total = /^Total EUR ([\d.]+)$/m.exec(text)
    if (total) {
      const sum = [...text.matchAll(/^.*?(-?)EUR ([\d.]+)$/gm)].filter((x) => !x[0].startsWith('Total')).reduce((n, x) => n + (x[1] ? -1 : 1) * Number(x[2]), 0)
      check(near(sum, total[1]), `${what}: the lines add up to ${money(sum)}, the mail says a total of ${total[1]}`)
    }
    const store = o.fulfilment === 'pickup' || o.fulfilment === 'curbside'
    if (store) check(!/tracking/i.test(text) && (/cancelled|collect/i.test(m.subject) || text.includes('Quay Street')), `${what} of a pickup order: ${text.split('\n')[2]}`)
    else if (/is confirmed$|is on its way$|^We missed/.test(m.subject)) check(text.includes(o.trackingId), `${what} has no tracking number ${o.trackingId}`)
  }
  const later = (d, ms) => (d.s = advance(d.s, ms))
  const CARRIER_EVENTS = ['order.placed', 'order.picked', 'order.packed', 'order.shipped', 'payment.captured']
  const STORE_EVENTS = ['order.placed', 'order.picked', 'order.packed', 'order.ready']

  // the handheld path for every way the shop offers: wave, pick, pack, load; then the carrier or the store handover
  for (const way of ['delivery', 'ship', 'pickup', 'curbside']) {
    const d = driver()
    const store = way === 'pickup' || way === 'curbside'
    const id = d.order(way === 'ship' ? [{ sku: 'H-603', qty: 1 }, { sku: 'H-100', qty: 2 }] : [{ sku: 'H-100', qty: 2 }, { sku: 'H-200', qty: 1 }], { fulfilment: way })
    agree(d, id, 'placed', { status: 'CONFIRMED', stage: 'to do', issued: false, captured: false, events: ['order.placed'], mails: ['confirmed'] })
    d.toPicking(id)
    agree(d, id, 'released to the warehouse', { status: 'PICKING', stage: 'picking', issued: false, captured: false, events: ['order.placed'], mails: ['confirmed'] })
    d.step(sor.confirmPick(d.s, id), 'pick')
    d.step(sor.packOrder(d.s, id, 1, 2), 'pack')
    d.step(sor.shipOrder(d.s, id), 'load')
    later(d, 5 * MINUTE)
    if (!store) {
      agree(d, id, 'shipped', { status: 'IN_TRANSIT', stage: 'shipped', issued: true, captured: true, events: CARRIER_EVENTS, mails: ['confirmed', 'on its way'] })
      check(oraRows(d.s).filter((r) => r.ORDER_ID === id).map((r) => r.STATUS).join() === 'IN_TRANSIT', `${id}: the carrier's Oracle shipment is ${oraRows(d.s).filter((r) => r.ORDER_ID === id).map((r) => r.STATUS).join()}`)
      d.step(sor.scanParcel(d.s, id, 'hub'), 'hub scan')
      d.step(sor.scanParcel(d.s, id, 'out'), 'out for delivery')
      d.step(sor.scanParcel(d.s, id, 'delivered', 'Mara'), 'delivery scan')
      later(d, 5 * MINUTE)
      agree(d, id, 'delivered', { status: 'DELIVERED', issued: true, captured: true, events: [...CARRIER_EVENTS, 'order.delivered'], mails: ['confirmed', 'on its way', 'delivered'] })
      check(oraRows(d.s).filter((r) => r.ORDER_ID === id).map((r) => r.STATUS).join() === 'DELIVERED', `${id}: the carrier's Oracle shipment is ${oraRows(d.s).filter((r) => r.ORDER_ID === id).map((r) => r.STATUS).join()}`)
    } else {
      // the bags wait at the store: no goods issue and no money taken until the customer has them
      agree(d, id, 'ready for pickup', { status: 'READY', stage: 'shipped', issued: false, captured: false, events: STORE_EVENTS, mails: ['confirmed', 'ready'] })
      sameStock(d, `${way} ready`)
      for (let i = 0; i < 4 && d.order0(id).status !== 'DELIVERED'; i++) d.step(ctl.advanceShipment(d.s, id), 'store handover')
      later(d, 5 * MINUTE)
      agree(d, id, 'collected', { status: 'DELIVERED', issued: true, captured: true, events: [...STORE_EVENTS, 'order.collected', 'payment.captured'], mails: ['confirmed', 'ready', 'collected'] })
    }
    // the copy jobs of "After the order" and a quiet day after it change nothing that was told already
    const r = ctl.advanceShipment(d.s, id)
    if (r.ok) d.s = r.state
    later(d, DAY)
    check(kinds(d.s, id).length === 3 && d.pay(id).captured === d.order0(id).total, `${way} ${id}: a day later still 3 mails (${kinds(d.s, id).join(', ')}) and one capture`)
    sameStock(d, `${way} complete`)
  }

  // a pickup order from the phone with the running promotion and a time slot: the mail shows the promotion as a line
  // and says where and when to collect, without a tracking number
  {
    const d = driver()
    const r = d.call({ type: 'checkout', channel: 'mobile', items: [{ sku: 'H-400', qty: 1 }, { sku: 'H-100', qty: 1 }], fulfilment: 'pickup', promo: 'FRESH10', slot: '10am to 12pm' })
    const id = r.data?.orderId
    const text = mailsOf(d.s, id)[0]?.text ?? ''
    check(d.order0(id)?.total === 3.43 && d.order0(id)?.slot === '10am to 12pm', `the FRESH10 pickup order is 3.43 with its slot (${d.order0(id)?.total}, ${d.order0(id)?.slot})`)
    check(text.includes('FRESH10 10% off fruit, veg and bakery: -EUR 0.16') && text.includes('1 x Bananas, EUR 1.60') && text.includes('Total EUR 3.43'), `the confirmation lists the promotion: ${text.replace(/\n/g, ' | ')}`)
    check(text.includes('Brightmart Quay Street') && text.includes('10am to 12pm') && !/tracking/i.test(text), `the confirmation says where and when to collect: ${text.split('\n')[2]}`)
    d.ship(id)
    later(d, 5 * MINUTE)
    agree(d, id, 'promotion ready', { status: 'READY', issued: false, captured: false, events: STORE_EVENTS, mails: ['confirmed', 'ready'] })
  }

  // the same orders through "After the order" (the steps the background customers take)
  for (const way of ['delivery', 'pickup', 'curbside']) {
    const d = driver()
    const id = d.order([{ sku: 'H-300', qty: 1 }], { fulfilment: way })
    for (let i = 0; i < 8; i++) {
      const r = ctl.advanceShipment(d.s, id)
      if (!r.ok) break
      d.s = r.state
    }
    later(d, 5 * MINUTE)
    const store = way !== 'delivery'
    agree(d, id, 'after the order', { status: 'DELIVERED', issued: true, captured: true, events: store ? ['order.placed', 'order.picked', 'order.ready', 'order.collected', 'payment.captured'] : ['order.placed', 'order.picked', 'order.shipped', 'payment.captured', 'order.delivered'], mails: store ? ['confirmed', 'ready', 'collected'] : ['confirmed', 'on its way', 'delivered'] })
    sameStock(d, `${way} after the order`)
  }

  // short pick and substitution on the handheld: SAP, the invoice and the capture follow the new total
  for (const substitutions of [true, false]) {
    const d = driver()
    const id = d.order([{ sku: 'H-201', qty: 1 }, { sku: 'H-600', qty: 1 }], { fulfilment: 'delivery', substitutions })
    d.toPicking(id)
    d.step(sor.shortPick(d.s, id, 'H-201'), 'short pick')
    d.step(sor.confirmPick(d.s, id), 'pick')
    d.step(sor.packOrder(d.s, id, 1, 2), 'pack')
    d.step(sor.shipOrder(d.s, id), 'load')
    later(d, 5 * MINUTE)
    // before the capture nothing was taken: the authorisation is reduced (payment.voided, partial), nothing is refunded
    const refundEvent = substitutions ? [] : ['payment.voided']
    agree(d, id, `shipped after a short pick (${substitutions ? 'substituted' : 'refunded'})`, { status: 'IN_TRANSIT', issued: true, captured: true, events: ['order.placed', ...refundEvent, ...CARRIER_EVENTS.slice(1)], mails: ['confirmed', substitutions ? 'substituted' : 'short', 'on its way'] })
    const open = d.sales(id).items.filter((i) => !i.rejected).map((i) => i.matnr)
    check(!open.includes('H-201') && open.includes('H-600') && open.length === (substitutions ? 2 : 1), `SAP delivers ${open.join(', ')} after the short pick of H-201`)
    sameStock(d, 'short pick shipped')
  }

  // a delivery that fails: the carrier's exception reaches the customer and the systems; the next attempt delivers
  {
    const d = driver()
    const id = d.order([{ sku: 'H-500', qty: 1 }])
    d.ship(id)
    d.step(sor.scanParcel(d.s, id, 'out'), 'out for delivery')
    d.step(sor.scanParcel(d.s, id, 'failed'), 'delivery attempt failed')
    later(d, 5 * MINUTE)
    agree(d, id, 'delivery failed', { status: 'IN_TRANSIT', issued: true, captured: true, events: [...CARRIER_EVENTS, 'order.delivery-failed'], mails: ['confirmed', 'on its way', 'missed'] })
    check(sor.parcels(d.s).find((x) => x.orderId === id)?.status === 'Attempt failed', 'the carrier view says Attempt failed')
    check(oraRows(d.s).find((r) => r.ORDER_ID === id)?.STATUS === 'EXCEPTION', `the carrier's Oracle shipment is ${oraRows(d.s).find((r) => r.ORDER_ID === id)?.STATUS}, expected EXCEPTION`)
    d.step(sor.scanParcel(d.s, id, 'out'), 'out again')
    d.step(sor.scanParcel(d.s, id, 'delivered', 'Mara'), 'delivered the next day')
    later(d, 5 * MINUTE)
    agree(d, id, 'delivered at the second attempt', { status: 'DELIVERED', issued: true, captured: true, events: [...CARRIER_EVENTS, 'order.delivery-failed', 'order.delivered'], mails: ['confirmed', 'on its way', 'missed', 'delivered'] })
  }

  // a pickup order nobody collects: a reminder after a day, cancelled after the pickup window, nothing was taken
  {
    const d = driver()
    const start = stockOf(d.s, 'H-102')
    const id = d.order([{ sku: 'H-102', qty: 2 }], { fulfilment: 'pickup' })
    d.ship(id)
    later(d, 5 * MINUTE)
    agree(d, id, 'waiting at the store', { status: 'READY', issued: false, captured: false, events: STORE_EVENTS, mails: ['confirmed', 'ready'] })
    later(d, 26 * HOUR)
    agree(d, id, 'a day uncollected', { status: 'READY', issued: false, captured: false, events: STORE_EVENTS, mails: ['confirmed', 'ready', 'reminder'] })
    later(d, 3 * DAY)
    agree(d, id, 'not collected in time', { status: 'CANCELLED', issued: false, captured: false, events: [...STORE_EVENTS, 'order.cancelled', 'payment.voided'], mails: ['confirmed', 'ready', 'reminder', 'cancelled'] })
    const p = d.pay(id)
    check(p.status === 'VOIDED' && p.refunded === 0, `the uncollected order's payment is ${p.status}, refunded ${money(p.refunded)}`)
    check(d.sales(id).items.every((i) => i.rejected) && stockOf(d.s, 'H-102') === start, `the SAP lines are rejected and H-102 is back to ${start} (${stockOf(d.s, 'H-102')})`)
    check(/not collected/.test(mailsOf(d.s, id).at(-1)?.text ?? ''), `the cancel mail says why: ${mailsOf(d.s, id).at(-1)?.text?.split('\n')[2]}`)
    sameStock(d, 'uncollected pickup cancelled')
    later(d, 2 * DAY)
    check(kinds(d.s, id).length === 4, `two days later still 4 mails (${kinds(d.s, id).join(', ')})`)
  }
})

// ---------- daily settlement: the provider's report of a day is matched with SAP FI at 04:00 ----------
part('daily settlement reconciles', () => {
  const JOB = ST.SETTLEMENT_JOB
  const job = (s) => s.apps.find((a) => a.name === JOB && a.env === 'Sandbox')
  const files = (s) => s.systems.servers['sftp.brightmart.lab'].files
  // to 10 minutes after the next 04:00
  const toRun = (d) => {
    const next = (Math.floor((d.s.clock - 4 * HOUR) / DAY) + 1) * DAY + 4 * HOUR
    d.s = advance(d.s, next - d.s.clock + 10 * MINUTE)
  }
  const d = driver()
  check(job(d.s)?.status === 'Running' && job(d.s).schedules.some((x) => x.value === '0 0 4 * * ?' && x.enabled), `${JOB} is Running in Sandbox with its 04:00 schedule`)
  const day1 = ST.dayOf(d.s.clock)

  // a practice day of real business: a delivered web order, a captured order with a goodwill refund, a card sale at the till
  const a = d.order([{ sku: 'H-100', qty: 2 }])
  d.deliver(a)
  const b = d.order([{ sku: 'H-200', qty: 1 }])
  d.capture(b)
  d.step(sor.refund(d.s, d.pay(b).paymentId, 1.5, 'Goodwill'), 'goodwill refund')
  const till = POS.sale(d.s, { store: 'S-14', cashier: 'jade.murphy', lines: [{ sku: 'H-100', qty: 1 }], payment: { method: 'card' } })
  check(till.ok, `card sale at the till (${till.summary})`)
  d.s = till.state
  const journal = ST.pspJournal(d.s).filter((x) => x.day === day1)
  check(journal.filter((x) => x.type === 'CAPTURE').map((x) => x.ref).sort().join() === [a, b, till.receipt.id].sort().join(), `the provider journal has the 3 captures of the day (${journal.map((x) => `${x.type} ${x.ref}`).join(', ')})`)
  check(ST.settlementDays(d.s).length === 0, 'no settlement before the night')

  // 04:00: the provider's file is on SFTP, the job matched it, posted fees and payout, archived the file
  toRun(d)
  const r1 = ST.reportOf(d.s, day1)
  check(r1?.status === 'RECONCILED', `day ${day1} is reconciled (${r1?.status}: ${r1?.message})`)
  if (r1) {
    const want = journal.filter((x) => x.type === 'CAPTURE').reduce((n, x) => n + x.amount, 0)
    check(near(r1.psp.captures, want) && near(r1.psp.refunds, 1.5), `report: captures ${money(r1.psp.captures)} (want ${money(want)}), refunds ${money(r1.psp.refunds)}`)
    check(r1.psp.fees > 0 && near(r1.psp.payout, r1.psp.captures - r1.psp.refunds - r1.psp.fees), `payout ${money(r1.psp.payout)} = captures - refunds - fees ${money(r1.psp.fees)}`)
    check(near(r1.sap.captures, r1.psp.captures) && near(r1.sap.refunds, r1.psp.refunds) && near(r1.sap.open, 0) && r1.agree, `SAP agrees: captures ${money(r1.sap.captures)}, refunds ${money(r1.sap.refunds)}, open on card clearing ${money(r1.sap.open)}`)
    check(r1.exceptions.length === 0, `no exceptions on a clean day (${r1.exceptions.map((x) => `${x.kind} ${x.ref}`).join(', ')})`)
    check(r1.lines.filter((l) => l.type !== 'VOID').every((l) => l.sapDoc && l.order), 'every line has its SAP document and its order or receipt')
    const posted = d.s.sap.docs.filter((x) => x.settlement === r1.batch)
    check(posted.length === 2 && posted.some((x) => /fees/i.test(x.type) && near(x.amount, r1.psp.fees)) && posted.some((x) => /payout/i.test(x.type) && near(x.amount, r1.psp.payout)), `SAP has the fee and the payout document of ${r1.batch} (${posted.map((x) => x.type).join(', ')})`)
    check(Object.keys(files(d.s)).some((k) => k.startsWith('/archive/settlement/') && k.includes(day1)) && !Object.keys(files(d.s)).some((k) => k.startsWith('/in/settlement/')), 'the settlement file was picked up from /in/settlement and archived')
    check(job(d.s).logs.some((l) => l.text.startsWith(`event:${r1.cid} `) && l.text.includes(r1.batch)), `${JOB} logs the run with its correlation id ${r1.cid}`)
  }
  const docs0 = d.s.sap.docs.length
  d.s = advance(d.s, 6 * HOUR)
  check(ST.settlementDays(d.s).length === 1 && d.s.sap.docs.filter((x) => x.settlement).length === 2 && d.s.sap.docs.length >= docs0, 'the same night does not settle twice')

  // day 2: the SAP postings consumer (inventory-sys-api) stopped while an order ships: the capture is with the provider and not in SAP
  const day2 = ST.dayOf(d.s.clock)
  const c = d.order([{ sku: 'H-300', qty: 1 }])
  d.s = stopApp(d.s, 'inventory-sys-api', 'Sandbox')
  d.deliver(c)
  toRun(d)
  const r2 = ST.reportOf(d.s, day2)
  const ex = r2?.exceptions.find((x) => x.ref === c)
  check(ex?.kind === 'PSP_NOT_SAP' && ex.status === 'OPEN' && !r2.agree, `a capture missing in SAP is an exception (${r2?.exceptions.map((x) => `${x.kind} ${x.ref}`).join(', ')})`)
  check(r2 && near(r2.sap.open, -ex?.psp), `the card clearing account is short by the missing capture (open ${money(r2?.sap.open)})`)
  // explain needs a note; a correction posts the missing amount in SAP and the day agrees
  const fin = { user: 'ben.osei', name: 'Ben Osei' }
  check(!ST.explainException(d.s, { day: day2, id: ex?.id, by: fin.user, note: '' }).ok, 'explaining needs a note')
  const corr = ST.correctException(d.s, { day: day2, id: ex?.id, by: fin.user, note: 'Posted by hand: the SAP postings consumer was stopped' })
  check(corr.ok, `correction posted (${corr.message})`)
  d.s = corr.state
  const r2b = ST.reportOf(d.s, day2)
  check(r2b.exceptions.find((x) => x.id === ex?.id)?.status === 'CORRECTED' && r2b.agree && near(r2b.sap.open, 0), `after the correction the day agrees (open ${money(r2b.sap.open)})`)
  check(d.s.sap.docs.some((x) => x.number === r2b.exceptions[0]?.correction && /Correction/.test(x.type)), 'the correction is an FI document in SAP')
  const audit = ST.settlementAudit(d.s)
  check(audit.some((x) => x.by === fin.user && x.action === 'CORRECTED' && x.id === ex?.id) && audit.some((x) => x.action === 'RECONCILED' && x.day === day1), `the audit trail has the run and the correction (${audit.map((x) => x.action).join(', ')})`)
  d.s = startApp(d.s, 'inventory-sys-api', 'Sandbox')
  d.s = finishDeploys(d.s)

  // a duplicate capture and an amount that differs are found too (the provider's journal changed by hand: a test only)
  {
    const day3 = ST.dayOf(d.s.clock)
    const e = d.order([{ sku: 'H-100', qty: 1 }])
    d.deliver(e)
    const t = structuredClone(d.s)
    const j = t.systemsOfRecord.psp.journal
    const cap = j.find((x) => x.type === 'CAPTURE' && x.ref === e)
    j.push({ ...cap, id: `${cap.id}-dup` })
    const item = t.sap.clearing.find((x) => x.ref === e && x.type === 'CAPTURE')
    if (item) item.amount = Math.round((item.amount + 1) * 100) / 100
    const dd = { s: t }
    toRun(dd)
    const r3 = ST.reportOf(dd.s, day3)
    const kinds = (r3?.exceptions ?? []).filter((x) => x.ref === e).map((x) => x.kind).sort()
    check(kinds.join() === 'AMOUNT,DUPLICATE', `a doubled capture and a changed SAP amount are exceptions (${kinds.join(', ')})`)
    const amt = r3?.exceptions.find((x) => x.kind === 'AMOUNT')
    const exp = ST.explainException(dd.s, { day: day3, id: amt?.id, by: fin.user, note: 'Rounding agreed with the provider' })
    check(exp.ok && ST.reportOf(exp.state, day3).exceptions.find((x) => x.id === amt?.id)?.status === 'EXPLAINED', `an exception can be explained with a note (${exp.message})`)
  }

  // a stopped job settles nothing; started again, the next night catches up every day it missed
  const before = ST.settlementDays(d.s).length
  d.s = stopApp(d.s, JOB, 'Sandbox')
  toRun(d)
  check(ST.settlementDays(d.s).length === before, 'a stopped job settles nothing')
  d.s = startApp(d.s, JOB, 'Sandbox')
  d.s = finishDeploys(d.s)
  toRun(d)
  check(ST.settlementDays(d.s).length === before + 2, `started again, the next night settles both missed days (${ST.settlementDays(d.s).length - before})`)

  // a console saved before the journal, brought up by state-upgrade, with shop traffic running over 04:00: the other
  // jobs of 04:00 move the clock with their own calls, and the night is still settled; archived orders still count
  {
    const o = driver()
    const old = o.order([{ sku: 'H-100', qty: 2 }])
    o.deliver(old)
    const x = structuredClone(o.s)
    delete x.systemsOfRecord.psp.journal
    delete x.systemsOfRecord.psp.journalSince
    delete x.sap.clearing
    delete x.settlement
    delete x.dailyJobs[JOB]
    x.apps = x.apps.filter((a) => a.name !== JOB)
    x.schema = 2
    o.s = upgradeState(x)
    check(job(o.s)?.status === 'Running', 'state-upgrade brings settlement-nightly-job to a saved console')
    o.step(sor.refund(o.s, o.pay(old).paymentId, 1, 'Goodwill'), 'refund of a payment captured before the journal')
    const p = o.order([{ sku: 'H-102', qty: 1 }], { fulfilment: 'pickup' })
    o.ship(p)
    const sold = POS.sale(o.s, { store: 'S-14', cashier: 'jade.murphy', lines: [{ sku: 'H-100', qty: 1 }], payment: { method: 'card' } })
    o.s = sold.state
    const dayO = ST.dayOf(o.s.clock)
    o.s = tr.setPace(o.s, 'normal')
    const until = (Math.floor((o.s.clock - 4 * HOUR) / DAY) + 1) * DAY + 5 * HOUR
    if (until - 6 * HOUR > o.s.clock) o.s = advance(o.s, until - 6 * HOUR - o.s.clock)
    while (o.s.clock < until) o.s = tr.tick(o.s, 60)
    const ro = ST.reportOf(o.s, dayO)
    check(ro?.status === 'RECONCILED', `with traffic over 04:00 the night settles ${dayO} (${ro?.status ?? 'no report'}, job day ${o.s.dailyJobs[JOB]})`)
    check(ro && !ro.exceptions.some((e) => e.kind === 'NO_ORDER') && ro.lines.some((l) => l.ref === sold.receipt.id) && ro.lines.some((l) => l.type === 'REFUND' && l.ref === old), `the old refund and the till sale are reported, no order is unknown (${ro?.exceptions.map((e) => `${e.kind} ${e.ref}`).join(', ')})`)
    check(ro?.agree, `the busy day agrees (open ${money(ro?.sap?.open)}, ${ro?.exceptions.length} exception(s))`)
  }

  // a daily job that throws: an ERROR in its app's log, one incident, and the day counts as passed
  {
    registerDailyJob({ id: 'check-failing-job', app: JOB, env: 'Sandbox', at: 5 * HOUR, when: (s) => Boolean(s.checkFailingJob), run: () => { throw new Error('settlement file unreadable') } })
    const f = { s: { ...structuredClone(d.s), checkFailingJob: true } }
    const night = (Math.floor((f.s.clock - 5 * HOUR) / DAY) + 1) * DAY + 5 * HOUR
    f.s = advance(f.s, night - f.s.clock + 10 * MINUTE)
    const incs = (s) => (s.servicenow?.tables?.incident ?? []).filter((x) => /check-failing-job/.test(x.short_description ?? '')).length
    check(job(f.s).logs.some((l) => l.level === 'ERROR' && /check-failing-job failed: settlement file unreadable/.test(l.text)) && incs(f.s) === 1, `a failing job logs an ERROR and raises one incident (${incs(f.s)})`)
    const day = f.s.dailyJobs['check-failing-job']
    f.s = advance(f.s, 2 * HOUR)
    check(f.s.dailyJobs['check-failing-job'] === day && incs(f.s) === 1, 'it does not run again the same day')
    f.s = advance(f.s, DAY)
    check(f.s.dailyJobs['check-failing-job'] === day + 1 && incs(f.s) === 2, `the next day it runs once more (${incs(f.s)} incidents)`)
  }

  // SAP down at 04:00: nothing is posted, an ERROR and one incident; the next night settles it
  {
    const s0 = d.s
    const dayN = ST.dayOf(s0.clock)
    const n = { s: setBackend(s0, 'erp', { up: false }) }
    toRun(n)
    const incs = (n.s.servicenow?.tables?.incident ?? []).filter((x) => x.short_description?.includes(JOB))
    check(!ST.reportOf(n.s, dayN) || ST.reportOf(n.s, dayN).status !== 'RECONCILED', 'SAP down: the day is not reconciled')
    check(job(n.s).logs.some((l) => l.level === 'ERROR' && /SAP/.test(l.text)) && incs.length === 1, `SAP down: an ERROR in the job log and one incident (${incs.length})`)
    n.s = setBackend(n.s, 'erp', { up: true })
    toRun(n)
    check(ST.reportOf(n.s, dayN)?.status === 'RECONCILED', `SAP back: the next night settles ${dayN}`)
  }
})

// ---------- staff access follows Workday: joiner, mover, leaver through hr-identity-sync ----------
part('staff access follows Workday', () => {
  const APP = STAFF.SYNC_APP
  const acc = (s, user) => STAFF.staffAccounts(s).find((a) => a.user === user)
  const mirror = (s) => AUTH.setDirectory(STAFF.staffAccounts(s), { quiet: true })
  const signIn = (s, user) => (mirror(s), AUTH.checkSignIn(user, AUTH.PRACTICE_PASSWORD))
  let s = WD.upgradeWorkday(openConsole())
  check(s.apps.find((a) => a.name === APP && a.env === 'Sandbox')?.status === 'Running', `${APP} runs in Sandbox`)
  const seeded = STAFF.staffAccounts(s)
  check(seeded.length === 9 && seeded.every((a) => a.status === 'Active' && a.source === 'Workday'), `the 9 practice accounts are seeded from Workday (${seeded.length})`)
  check(AUTH.USERS.map((u) => `${u.user} ${u.role}`).sort().join() === seeded.map((a) => `${a.user} ${a.role}`).sort().join(), 'the seeded accounts are the practice accounts of the sign-in page')
  check(AUTH.USERS.every((u) => signIn(s, u.user).ok), 'every seeded practice account signs in')

  // joiner: Hire Employee on the Workday screen; Workday tells the sync at once
  const hired = STAFF.afterBusinessProcess(WD.hireWorker(s, { first: 'Maya', last: 'Lind', job: 'JP_CASHIER', loc: 'LOC_PIER_01', email: '' }))
  check(hired.result.ok && /maya\.lind account created with role Store associate/.test(hired.result.text), `the hire reports the new account: ${hired.result.text}`)
  s = hired.state
  check(s.workday.workers['21101']?.name === 'Priya Shah', 'the practice staff are workers of Workday (21101 Priya Shah)')
  const maya = acc(s, 'maya.lind')
  check(maya?.status === 'Active' && maya.role === 'Store associate' && maya.source === 'Workday' && maya.sync === s.clock, `maya.lind is an active Store associate synced now (${JSON.stringify(maya)})`)
  check(signIn(s, 'maya.lind').ok && AUTH.modulesOf(AUTH.userOf('maya.lind').role).includes('store'), 'the joiner signs in and opens Store')
  const ch = STAFF.accessChanges(s).at(-1)
  check(ch?.user === 'maya.lind' && ch.by === APP && /Workday Hire BP-\d+ by kbrand/.test(ch.bp) && ch.cid, `the audit trail says who, when and what (${JSON.stringify(ch)})`)
  const logs = s.apps.find((a) => a.name === APP && a.env === 'Sandbox').logs
  check(logs.some((l) => l.text.startsWith(`event:${ch?.cid} `) && /Account created with role Store associate/.test(l.text)), `${APP} logs the change with its correlation id`)
  check((s.observability?.splunk?.events ?? []).some((e) => e.app === APP && e.correlationId === ch?.cid), `the log line of ${APP} is in Splunk with the correlation id`)
  check(s.workday.log.some((l) => l.app === APP && l.kind === 'RaaS' && l.op === 'INT_Worker_Events' && l.user === 'ISU_BRIGHTMART_HCM' && l.ok), 'Workday shows the RaaS call of the sync as its integration system user')
  const evt = ev.eventsFor(s, { type: 'staff.access-changed' }).find((e) => e.payload.user === 'maya.lind')
  check(evt?.topic === 'brightmart.security.v1' && evt.cid === ch?.cid && evt.payload.change === 'created', 'staff.access-changed for maya.lind is on brightmart.security.v1 with the same correlation id')

  // mover: Priya moves from customer service to finance
  const moved = STAFF.afterBusinessProcess(WD.changeJobOf(s, { worker: '21101', job: 'JP_FINANCE_ANALYST' }))
  s = moved.state
  check(acc(s, 'priya.shah')?.role === 'Finance analyst', `the mover gets the new role (${acc(s, 'priya.shah')?.role})`)
  mirror(s)
  check(AUTH.modulesOf(AUTH.userOf('priya.shah').role).includes('invoices') && !AUTH.modulesOf(AUTH.userOf('priya.shah').role).includes('cases'), 'the mover sees Invoices and no longer Cases')
  check(/Role changed from Customer service agent to Finance analyst/.test(STAFF.accessChanges(s).at(-1)?.what ?? ''), 'the audit trail has the role change')

  // leaver: Ben is terminated today: he cannot sign in, and the message says why
  const left = STAFF.afterBusinessProcess(WD.terminateWorker(s, { worker: '21104', reason: 'Resignation' }))
  s = left.state
  check(acc(s, 'ben.osei')?.status === 'Disabled', `the leaver is disabled (${acc(s, 'ben.osei')?.status})`)
  const refused = signIn(s, 'ben.osei')
  check(!refused.ok && refused.reason === 'Account disabled' && /Workday ended the employment/.test(refused.message), `the leaver cannot sign in: ${refused.message}`)
  check(ev.eventsFor(s, { type: 'staff.access-changed' }).some((e) => e.payload.user === 'ben.osei' && e.payload.change === 'disabled'), 'the leaver is on the bus as disabled')

  // a future dated termination: active until the date, then the schedule of the sync disables the account
  const tomorrow = WD.wdDate(s.clock + DAY)
  s = STAFF.afterBusinessProcess(WD.terminateWorker(s, { worker: '21103', date: tomorrow })).state
  check(acc(s, 'ana.kowalski')?.status === 'Active', 'a termination dated tomorrow leaves the account active today')
  s = advance(s, DAY + 10 * MINUTE)
  check(acc(s, 'ana.kowalski')?.status === 'Disabled', `on the termination date the schedule disables it (${acc(s, 'ana.kowalski')?.status})`)

  // a job without a Brightmart role gets no account
  s = STAFF.afterBusinessProcess(WD.hireWorker(s, { first: 'Hugo', last: 'Brandt', job: 'JP_HR_ANALYST', loc: 'LOC_BRIGHTMART_HQ' })).state
  check(!acc(s, 'hugo.brandt'), 'an HR analyst gets no Brightmart account')

  // a stopped sync changes nothing; started again, it catches up from its watermark
  s = stopApp(s, APP, 'Sandbox')
  s = STAFF.afterBusinessProcess(WD.hireWorker(s, { first: 'Noor', last: 'Haddad', job: 'JP_PICKER', loc: 'LOC_DOCK_01' })).state
  check(!acc(s, 'noor.haddad'), `no account while ${APP} is stopped`)
  s = advance(finishDeploys(startApp(s, APP, 'Sandbox')), 10 * MINUTE)
  check(acc(s, 'noor.haddad')?.role === 'Warehouse operator', `started again, ${APP} creates the account it missed`)
  check(STAFF.accessChanges(s).filter((c) => c.user === 'noor.haddad').length === 1, 'and only once')

  // the seeded staff who did not move or leave still sign in
  check(['tomas.reyes', 'jade.murphy', 'lena.dorsey', 'buyer@driftwoodcafes.example', 'accounts@northwindsupplies.example'].every((u) => signIn(s, u).ok), 'the other practice accounts still sign in')
  AUTH.setDirectory(STAFF.staffAccounts(openConsole()), { quiet: true })
})

// ---------- customer mail is never lost: an SMTP failure delays the mail and never fails the order ----------
part('mail is never lost', () => {
  const d = driver()
  const NOTIFY = 'notifications-sys-api'
  const inbox = (s) => s.mailServer?.accounts?.[CUSTOMER.email]?.folders?.INBOX ?? []
  const mailsOf = (s, re) => inbox(s).filter((m) => re.test(m.subject ?? '')).length
  const logsOf = (s) => s.apps.find((a) => a.name === NOTIFY && a.env === 'Sandbox')?.logs ?? []
  const deadMailIncidents = (s) => (s.servicenow?.tables?.incident ?? []).filter((x) => /^Customer notifications \(mail\)/.test(x.short_description ?? '') && /dead-lettered/.test(x.short_description ?? ''))
  const mailWaits = (s, id) => ev.eventsFor(s, { orderId: id }).filter((e) => e.copies.some((c) => c.sub === 'notify' && ['waiting', 'retrying'].includes(c.status))).length

  // a short outage: the order is confirmed, the mail waits, and it arrives once when the server is back
  d.s = setMailServer(d.s, { up: false })
  const r = d.call({ type: 'checkout', items: [{ sku: 'H-100', qty: 1 }] })
  const id = r.data?.orderId
  const confirmed = new RegExp(`order ${id} is confirmed`)
  check(r.ok && id && d.order0(id) && d.order0(id).status !== 'CANCELLED' && d.pay(id), `mail server down: the checkout still confirms the order (${r.status} ${d.order0(id)?.status})`)
  const cid = r.step?.cid
  check(cid && logsOf(d.s).some((l) => l.level === 'ERROR' && l.text.startsWith(`event:${cid} `) && /Connection refused/.test(l.text)), 'notifications-sys-api logs an ERROR with the correlation id of the checkout and the reply of the mail server')
  check(!logsOf(d.s).some((l) => l.text.includes(CUSTOMER.email)), 'the log of notifications-sys-api has no customer address')
  check(mailsOf(d.s, confirmed) === 0, 'no confirmation while the server is down')
  check(mailWaits(d.s, id) === 1, `the confirmation waits for the mail server on the bus (${mailWaits(d.s, id)} waiting)`)
  // "After the order" goes on: the "on its way" mail waits as well, the step is not blocked
  const o2 = d.order([{ sku: 'H-400', qty: 1 }])
  let mailStep = null
  for (let i = 0; i < 6 && !mailStep; i++) {
    const n = after.nextStage(d.s, o2)
    check(!n.event?.blocked, `the step "${n.event?.title}" of ${o2} is not blocked by the mail server (${n.event?.what})`)
    if (n.event?.stage === 'mail') mailStep = n.event
    d.s = n.state
  }
  const onItsWay = new RegExp(`order ${o2} is on its way`)
  check(mailStep && d.order0(o2).status === 'IN_TRANSIT' && mailsOf(d.s, onItsWay) === 0, `${o2} passed its mail step and is in transit, its mail waits (${d.order0(o2).status})`)
  d.s = advance(setMailServer(d.s, { up: true }), 3 * MINUTE)
  check(mailsOf(d.s, confirmed) === 1 && mailsOf(d.s, onItsWay) === 1, `the server back: the waiting mails arrive (${mailsOf(d.s, confirmed)} confirmation, ${mailsOf(d.s, onItsWay)} on its way)`)
  d.s = advance(d.s, HOUR)
  check(mailsOf(d.s, confirmed) === 1 && mailsOf(d.s, onItsWay) === 1 && mailWaits(d.s, id) === 0, 'an hour later each mail arrived once and nothing waits')

  // a long outage: the cancellation stands; after the attempts its mail is dead-lettered with one incident, and a replay
  // sends it once
  d.s = setMailServer(d.s, { up: false })
  const c = d.call({ type: 'cancel', orderId: id })
  const cancelled = new RegExp(`order ${id} is cancelled`)
  check(c.ok && d.order0(id).status === 'CANCELLED', `mail server down: the cancellation stands (${c.status} ${d.order0(id).status})`)
  d.s = advance(d.s, 20 * MINUTE)
  check(mailsOf(d.s, cancelled) === 0 && ev.backlog(d.s).notify?.dead === 1, `after the attempts the cancel mail is a dead letter (${JSON.stringify(ev.backlog(d.s).notify)})`)
  check(deadMailIncidents(d.s).length === 1, `one incident for the dead-lettered mail (${deadMailIncidents(d.s).length})`)
  check((d.s.servicenow?.tables?.incident ?? []).some((x) => x.short_description === 'Mail server is down'), 'the monitoring has an incident for the mail server')
  d.s = advance(setMailServer(d.s, { up: true }), 5 * MINUTE)
  check(mailsOf(d.s, cancelled) === 0, 'a dead letter waits for its replay')
  const rp = ev.replayDeadLetters(d.s, 'notify')
  d.s = advance(rp.state, MINUTE)
  check(rp.replayed === 1 && mailsOf(d.s, cancelled) === 1 && !ev.backlog(d.s).notify?.dead, `the replay sends the cancel mail (${rp.replayed} replayed, ${mailsOf(d.s, cancelled)} arrived)`)
  check(deadMailIncidents(d.s).every((x) => x.state === '6'), 'the dead-letter incident is resolved')
  d.s = advance(d.s, HOUR)
  check(mailsOf(d.s, cancelled) === 1 && mailsOf(d.s, confirmed) === 1, 'each mail arrived exactly once')

  // the support ticket INC0041018: the mails of the outage are dead letters; the server alone does not heal it, the replay does
  const f = BRK.faultById('no-order-mails')
  let t = f.apply(openConsole())
  const tid = t.shopFault.before.orderId
  check(tid && !f.isFixed(t) && ev.backlog(t).notify?.dead === 2, `the ticket leaves ${tid} with its 2 mails dead-lettered (${JSON.stringify(ev.backlog(t).notify)})`)
  t = advance(setMailServer(t, { up: true }), 5 * MINUTE)
  check(!f.isFixed(t), 'the mail server started again does not fix the ticket: the dead letters wait')
  t = advance(ev.replayDeadLetters(t, 'notify').state, MINUTE)
  check(f.isFixed(t), 'replaying the dead letters of Customer notifications (mail) fixes the ticket')
})

part('state stays bounded', () => {
  // the nightly housekeeping (brightmart-housekeeping.js, 03:00): closed history goes, whatever is open or needed stays
  let s = shopCall(openConsole(), { type: 'checkout', items: [{ sku: 'H-100', qty: 1 }] }).state
  s = advance(s, MINUTE)
  const open = Object.values(s.sap.orders).find((o) => o.items.some((i) => !i.rejected && i.qty > 0))
  check(open, 'the checkout made an open sales order')
  const d = structuredClone(s)
  const now = d.clock
  const at = (days) => now - days * DAY
  // 300 old closed sales orders, one of them for an order with an open case; old open orders of the shop stay anyway
  for (let i = 0; i < 300; i++) d.sap.orders[`99${String(i).padStart(8, '0')}`] = { vbeln: `99${String(i).padStart(8, '0')}`, kunnr: '4711', po: `O-9${i}`, items: [{ posnr: '000010', matnr: 'H-100', qty: 0, delivered: 1 }], t: at(3), goodsIssued: at(3) }
  d.sap.orders[open.vbeln].t = at(10)
  d.salesforce.orgs.Sandbox.records.Case.push({ Id: 'X1', Subject: 'Where is order O-90', Status: 'New' })
  // the journal of the provider: a day the job reconciled 5 days ago, a day it has not settled yet (the job was stopped)
  const day = (t) => ST.dayOf(t)
  d.systemsOfRecord ??= {}
  d.systemsOfRecord.psp = { ...(d.systemsOfRecord.psp ?? {}), journalSince: at(9), journal: [{ id: 'TW1', type: 'CAPTURE', day: day(at(5)), t: at(5), ref: 'O-1', amount: 1 }, { id: 'TW2', type: 'CAPTURE', day: day(at(4)), t: at(4), ref: 'O-2', amount: 1 }, { id: 'TW3', type: 'CAPTURE', day: day(at(12)), t: at(12), ref: 'O-3', amount: 1 }] }
  d.settlement = { days: { [day(at(5))]: { day: day(at(5)), status: 'RECONCILED', lines: [{ no: 1, type: 'CAPTURE', sapDoc: 'D1' }], exceptions: [] } }, audit: [] }
  d.sap.clearing = [{ doc: 'D1', type: 'CAPTURE', ref: 'O-1', amount: 1, t: at(5) }, { doc: 'D2', type: 'CAPTURE', ref: 'O-2', amount: 1, t: at(4) }]
  const mail = d.apps.find((a) => a.name === 'notifications-sys-api' && a.env === 'Sandbox')
  mail.store = { ...mail.store, mailed: Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`k${i}`, `<m${i}>`])) }
  const before = JSON.stringify(d).length
  // the clock passes 03:00
  const next = (DAY - (now % DAY) + 3 * HOUR) % DAY || DAY
  const r = advance(d, next + MINUTE)
  check(r.sap.orders[open.vbeln], 'an open sales order stays, however old')
  check(r.sap.orders['9900000000'], 'a closed sales order an open case refers to stays')
  check(Object.keys(r.sap.orders).filter((k) => k.startsWith('99')).length === 1, `old closed sales orders are archived (${Object.keys(r.sap.orders).length} left)`)
  const ids = r.systemsOfRecord.psp.journal.map((x) => x.id)
  check(!ids.includes('TW1') && ids.includes('TW2') && !ids.includes('TW3'), `the journal keeps the day not settled yet, not the reconciled one nor one past the catch-up (${ids})`)
  check(r.sap.clearing.some((x) => x.doc === 'D2') && !r.sap.clearing.some((x) => x.doc === 'D1'), 'clearing: the item of the day not settled yet stays, the old used one goes')
  check(Object.keys(r.apps.find((a) => a.name === 'notifications-sys-api' && a.env === 'Sandbox').store.mailed).length === 400, 'the Object Store of notifications-sys-api keeps its newest 400 keys')
  check(JSON.stringify(r).length < before, 'the housekeeping made the state smaller')
  // the brokers: an old proof of delivery expires (S3 lifecycle), a stale warehouse task expires and is removed
  const exports = r.aws?.buckets?.['brightmart-data-exports']
  if (exports) check(exports.lifecycle?.[0]?.days === 2, 'brightmart-data-exports has its lifecycle rule for pod/')
  const art = r.jms?.brokers?.['brightmart-artemis']
  if (art) {
    check(art.config.addressSettings.some((a) => a.match === 'WAREHOUSE.TASKS' && a.expiryDelay > 0), 'WAREHOUSE.TASKS has an expiry-delay')
    const j = structuredClone(r)
    j.jms.brokers['brightmart-artemis'].queues['WAREHOUSE.TASKS'].messages.push({ id: 'ID:old', body: '{}', ts: j.clock - 3 * DAY, exp: 0, held: null, delivered: false, props: {} })
    const k = advance(j, MINUTE)
    const q = k.jms.brokers['brightmart-artemis'].queues
    check(!q['WAREHOUSE.TASKS'].messages.some((m) => m.id === 'ID:old') && !q.ExpiryQueue.messages.some((m) => m.id === 'ID:old'), 'a warehouse task older than two days expires and is removed')
  }
})

part('price changes reach the shelf', () => {
  const d = driver()
  d.order([{ sku: 'H-100', qty: 1 }])
  const inDays = (n, s = d.s) => ST.dayOf(s.clock + n * DAY)
  const web = (s, channel = 'web') => shopCall(s, { type: 'product', sku: 'H-100', channel }).data?.price
  const till = (s, sku = 'H-100') => POS.itemOf(s, sku).price
  const label = (s, store, sku = 'H-100') => PR.labelRows(s, store).find((x) => x.sku === sku)
  const row = (s, sku = 'H-100') => (DB.tableOf(s, 'brightmart-sql', 'dbo.pos_prices')?.rows ?? []).filter((x) => x.sku === sku)
  const changes = (s, sku = 'H-100') => ev.eventsFor(s, { sku, type: 'price.changed' })
  const planOf = (s, sku) => PR.pricePlans(s).find((p) => p.sku === sku)
  const everywhere = (s, price, sku = 'H-100') => POS.STORES.every((x) => label(s, x.id, sku).price === price && label(s, x.id, sku).till === price && label(s, x.id, sku).status === 'MATCH')
  const plan = (s, sku, list, sale, days) => PR.planPrice(s, { sku, list, sale, date: inDays(days, s), by: 'ana.kowalski' })
  const old = till(d.s)
  check(everywhere(d.s, old), 'before any change every shelf label matches the till')

  // planning: held in SAP, nothing changes before the date
  check(!plan(d.s, 'H-100', 2.1, 1.99, -1).ok, 'a date in the past is refused')
  check(!plan(d.s, 'H-100', 1.5, 1.99, 1).ok, 'a selling price above the list price is refused')
  check(!plan(setBackend(d.s, 'erp', { up: false }), 'H-100', 2.1, 1.99, 1).ok, 'with SAP down nothing is planned')
  d.step(plan(d.s, 'H-100', 2.1, 1.99, 1), 'plan H-100')
  const mine = planOf(d.s, 'H-100')
  check(mine?.status === 'PLANNED' && d.s.sap.pricePlans.length === 1, `SAP holds the planned change (${mine?.status})`)
  check(web(d.s) === old && !changes(d.s).length && everywhere(d.s, old), 'before its date no channel has the new price')

  // the date: every channel, once
  let s = advance(d.s, DAY)
  check(planOf(s, 'H-100').status === 'PUBLISHED', `published on its date (${planOf(s, 'H-100').status})`)
  check(web(s) === 1.99 && web(s, 'mobile') === 1.99 && till(s) === 1.99, `web ${web(s)}, phone ${web(s, 'mobile')}, till ${till(s)} are 1.99`)
  check(row(s).length === 1 && Number(row(s)[0].sale_price) === 1.99, `the store database holds 1.99 (${JSON.stringify(row(s))})`)
  check(everywhere(s, 1.99), 'the shelf labels of both stores show 1.99 and match the till')
  const e = changes(s)
  check(e.length === 1 && e[0].cid === mine.cid && e[0].copies.every((c) => c.status === 'delivered' || c.status === 'origin'), `one price.changed with the correlation id of the plan, delivered (${e.length}: ${e[0]?.copies.map((c) => `${c.sub} ${c.status}`)})`)
  check(['dw', 'sap'].every((x) => e[0]?.copies.some((c) => c.sub === x)), 'it reaches SAP and Snowflake')
  for (const name of ['prices-sys-api', 'store-ops-prc-api']) check(s.apps.find((a) => a.name === name && a.env === 'Sandbox').logs.some((l) => l.text.includes(mine.cid)), `${name} logs it with the correlation id`)
  s = advance(s, 2 * DAY)
  check(changes(s).length === 1 && row(s).length === 1, 'it is published only once')

  // the price engine down on the date: the change waits and applies once
  s = advance(setBackend(plan(s, 'H-200', 2.8, 2.2, 1).state, 'pricing', { up: false }), 2 * DAY)
  check(planOf(s, 'H-200').status === 'PLANNED' && !changes(s, 'H-200').length, 'with the price engine down the change waits')
  s = advance(advance(setBackend(s, 'pricing', { up: true }), 10 * MINUTE), DAY)
  check(planOf(s, 'H-200').status === 'PUBLISHED' && changes(s, 'H-200').length === 1 && everywhere(s, 2.2, 'H-200'), `back up, it is applied once (${changes(s, 'H-200').length})`)
  // SAP down, and the app stopped: the same
  s = advance(setBackend(plan(s, 'H-401', 1.9, 1.6, 1).state, 'erp', { up: false }), 2 * DAY)
  check(!changes(s, 'H-401').length, 'with SAP down the change waits')
  s = advance(setBackend(s, 'erp', { up: true }), 10 * MINUTE)
  check(changes(s, 'H-401').length === 1, 'SAP back, it is published')
  s = advance(stopApp(plan(s, 'H-402', 1.5, 1.2, 1).state, 'prices-sys-api'), 2 * DAY)
  check(!changes(s, 'H-402').length, 'with prices-sys-api stopped nothing is published')
  s = advance(finishDeploys(startApp(s, 'prices-sys-api')), 10 * MINUTE)
  check(changes(s, 'H-402').length === 1 && everywhere(s, 1.2, 'H-402'), 'started again, it is published once')
  // today's date is published within the minute
  const now = plan(s, 'H-500', 3, 2.5, 0)
  s = advance(now.state, MINUTE)
  check(now.ok && till(s, 'H-500') === 2.5 && everywhere(s, 2.5, 'H-500'), 'a change dated today is published at once')

  // the label gateway down: labels wait (the till does not), then catch up; a price changed on screen reaches them too
  s = advance(sor.setPrice(PR.setGateway(s, false), 'H-100', 2.1, 1.79).state, 10 * MINUTE)
  check(label(s, 'S-14').price === 1.99 && label(s, 'S-14').till === 1.79 && label(s, 'S-14').status === 'WAITING', `gateway down: label ${label(s, 'S-14').price}, till ${label(s, 'S-14').till}, ${label(s, 'S-14').status}`)
  s = advance(PR.setGateway(s, true), 5 * MINUTE)
  check(everywhere(s, 1.79), 'gateway back: the labels catch up')
  // the store database down
  s = advance(sor.setPrice(setBackend(s, 'posdb', { up: false }), 'H-100', 2.1, 1.69).state, 10 * MINUTE)
  check(Number(row(s)[0].sale_price) === 1.79, 'store database down: its row waits')
  s = advance(setBackend(s, 'posdb', { up: true }), 5 * MINUTE)
  check(row(s).length === 1 && Number(row(s)[0].sale_price) === 1.69 && everywhere(s, 1.69), 'back up: one row with the new price')
  // one label that does not answer: failed, resend
  s = advance(sor.setPrice(PR.setLabelReachable(s, 'S-14', 'H-100', false), 'H-100', 2.1, 1.89).state, 10 * MINUTE)
  check(label(s, 'S-14').status === 'FAILED' && label(s, 'S-14').price === 1.69 && label(s, 'S-12').price === 1.89, `the unreachable label fails, the other store updates (${label(s, 'S-14').status})`)
  check(!PR.resendLabel(s, 'S-14', 'H-100').ok, 'a resend to a label that still does not answer fails')
  s = advance(PR.setLabelReachable(s, 'S-14', 'H-100', true), 5 * MINUTE)
  check(label(s, 'S-14').status === 'FAILED', 'a failed label is not retried by itself')
  d.step(PR.resendFailed(s, 'S-14'), 'resend')
  check(everywhere(d.s, 1.89), 'resent, every label matches')

  // cancel, and the plans stay bounded
  d.step(plan(d.s, 'H-100', 2.1, 1.5, 5), 'plan to cancel')
  d.step(PR.cancelPlan(d.s, PR.pricePlans(d.s).find((p) => p.status === 'PLANNED').id, 'ana.kowalski'), 'cancel')
  check(!changes(advance(d.s, 6 * DAY)).some((x) => x.payload.sale === 1.5), 'a cancelled change is never published')
  let many = d.s
  for (let i = 0; i < 25; i++) {
    const a = plan(many, 'H-100', 2.1, 1.5, 9)
    many = PR.cancelPlan(a.state, PR.pricePlans(a.state).find((p) => p.status === 'PLANNED').id, 'ana.kowalski').state
  }
  check(many.sap.pricePlans.length <= 20, `finished plans are capped (${many.sap.pricePlans.length})`)
})

// ---------- the driver app (brightmart-driver.js): the loaded route, each stop reaching every system, outages ----------
part('driver deliveries', () => {
  const d = driver()
  const logsOf = (s, name) => s.apps.find((a) => a.name === name && a.env === 'Sandbox')?.logs ?? []
  const events = (s, id, type) => ev.eventsFor(s, { orderId: id, type })
  const inbox = (s) => s.mailServer?.accounts?.[CUSTOMER.email]?.folders?.INBOX ?? []
  const mails = (s, re) => inbox(s).filter((m) => re.test(m.subject ?? '')).length

  // the Workday driver gets the Driver role, which opens the driver app and nothing else
  AUTH.setDirectory(STAFF.staffAccounts(d.s), { quiet: true })
  const sign = AUTH.checkSignIn('pavel.marsh', AUTH.PRACTICE_PASSWORD)
  check(sign.ok && sign.session.role === 'Driver' && sign.session.portal === 'driver', `pavel.marsh signs in as Driver (${JSON.stringify(sign.session ?? sign.reason)})`)
  const who = sign.session ?? { role: 'Driver' }
  check(AUTH.canUseDriver(who) && !AUTH.canUsePortal(who, 'ops') && !AUTH.canUsePortal(who, 'partners') && !AUTH.canUseHandheld(who) && !AUTH.canOpenPlatform(who) && !AUTH.modulesOf(who.role).length, 'the Driver role opens the driver app only')
  check(AUTH.appsFor(who).map((a) => a.id).join() === 'driver,shop', `apps of a driver (${AUTH.appsFor(who).map((a) => a.id)})`)
  check(STAFF.staffAccounts({ identity: { accounts: { 21101: { user: 'priya.shah' } } } }).some((a) => a.user === 'pavel.marsh'), 'a save with an older directory has the driver account too')

  const A = d.order([{ sku: 'H-100', qty: 1 }])
  const B = d.order([{ sku: 'H-400', qty: 1 }])
  const C = d.order([{ sku: 'H-100', qty: 1 }])
  const E = d.order([{ sku: 'H-400', qty: 1 }], { fulfilment: 'ship' })
  const F = d.order([{ sku: 'H-100', qty: 1 }])
  const P = d.order([{ sku: 'H-100', qty: 1 }], { fulfilment: 'pickup' })
  const G = d.order([{ sku: 'H-100', qty: 1 }])
  for (const id of [A, B, C, E, F, P]) d.ship(id)
  const todo = () => DRV.routeOf(d.s).todo.map((x) => x.orderId)
  check([A, B, C, E, F].every((id) => todo().includes(id)) && !todo().includes(P) && !todo().includes(G), `the route has the loaded delivery and parcel orders only (${todo()})`)

  check(!DRV.recordStop(d.s, { orderId: A, outcome: 'delivered', receiver: 'Mara', user: 'pavel.marsh' }).ok, 'no outcome before the route is started')
  d.step(DRV.startRoute(d.s, { user: 'pavel.marsh' }), 'start the route')
  check([A, B, C, E, F].every((id) => (d.s.systemsOfRecord.carriers[id] ?? []).filter((x) => x.scan === 'out').length === 1), 'starting the route scans every stop out for delivery, once')
  check(!DRV.startRoute(d.s, { user: 'pavel.marsh' }).ok, 'a started route is not started again')

  // delivered: every system hears of it, with one correlation id
  check(!DRV.recordStop(d.s, { orderId: A, outcome: 'delivered', receiver: ' ', user: 'pavel.marsh' }).ok, 'delivered needs the name of the receiver')
  let r = DRV.recordStop(d.s, { orderId: A, outcome: 'delivered', receiver: 'Mara Quinn', user: 'pavel.marsh' })
  d.step(r, 'delivered A')
  d.s = advance(d.s, 2 * MINUTE)
  let e = events(d.s, A, 'order.delivered')
  check(d.order0(A).status === 'DELIVERED' && e.length === 1 && e[0].cid === r.cid && e[0].payload.signedBy === 'Mara Quinn', `${A} delivered, one event with the correlation id (${d.order0(A).status} ${e.length})`)
  const got = new Set(e[0]?.copies.filter((c) => c.status === 'delivered').map((c) => c.system))
  check(['kafka', 'salesforce', 'sql', 'snowflake', 'oracle', 'mail'].every((x) => got.has(x)), `delivered reaches Kafka, Salesforce, SQL, Snowflake, Oracle and the mail server (${[...got]})`)
  check(logsOf(d.s, 'carriers-sys-api').some((l) => l.text.startsWith(`event:${r.cid} `) && l.text.includes(A)), 'carriers-sys-api logs the stop with the correlation id')
  check(mails(d.s, new RegExp(`order ${A} is delivered`)) === 1, 'one delivered mail')
  check(!DRV.recordStop(d.s, { orderId: A, outcome: 'delivered', receiver: 'Mara', user: 'pavel.marsh' }).ok, 'a delivered stop takes nothing more')

  // nobody home: the order stays in transit, the customer is told, the stop leaves today's to do
  const before = inbox(d.s).length
  r = DRV.recordStop(d.s, { orderId: B, outcome: 'failed', reason: 'Nobody home', user: 'pavel.marsh' })
  d.step(r, 'failed B')
  d.s = advance(d.s, 2 * MINUTE)
  e = events(d.s, B, 'order.delivery-failed')
  check(d.order0(B).status === 'IN_TRANSIT' && e.length === 1 && e[0].cid === r.cid && e[0].payload.reason === 'Nobody home', `${B} failed: one event with reason (${d.order0(B).status} ${e.length})`)
  check(inbox(d.s).length === before + 1, 'the customer gets the mail of the missed delivery')
  check(!todo().includes(B) && DRV.routeOf(d.s).done.find((x) => x.orderId === B)?.outcome === 'failed', 'the failed stop is done for today')

  // refused at the door: the return of the existing life cycle, refund and SAP returns order
  r = DRV.recordStop(d.s, { orderId: C, outcome: 'returned', reason: 'Refused by the customer', user: 'pavel.marsh' })
  d.step(r, 'returned C')
  d.s = advance(d.s, 2 * MINUTE)
  e = events(d.s, C, 'order.returned')
  check(d.order0(C).status === 'RETURNED' && d.order0(C).refundId && e.length === 1 && e[0].cid === r.cid, `${C} is returned with a refund (${d.order0(C).status} ${e.length})`)
  check(e[0]?.copies.some((c) => c.system === 'sap' && c.status === 'delivered'), 'SAP posts the return')
  check(logsOf(d.s, 'returns-prc-api').some((l) => l.text.startsWith(`event:${r.cid} `)), 'returns-prc-api logs it with the correlation id')
  check(mails(d.s, new RegExp(`return for order ${C}`)) === 1, 'one return mail')
  sameRefundEverywhere(d, C, 'refused at the door')

  // the carrier system is down: the stop is kept on the device and applied once when it is back
  d.s = setBackend(d.s, 'carriers', { up: false })
  r = DRV.recordStop(d.s, { orderId: E, outcome: 'delivered', receiver: 'Neighbour', user: 'pavel.marsh' })
  d.step(r, 'delivered E offline')
  check(r.queued && d.order0(E).status === 'IN_TRANSIT' && DRV.driverOutbox(d.s).length === 1 && !todo().includes(E), `offline: ${E} waits on the device (${d.order0(E).status})`)
  check(!DRV.recordStop(d.s, { orderId: E, outcome: 'failed', reason: 'Nobody home', user: 'pavel.marsh' }).ok, 'a stop waiting to be sent takes no second outcome')
  d.s = advance(d.s, 10 * MINUTE)
  check(events(d.s, E, 'order.delivered').length === 0, 'nothing sent while down')
  d.s = advance(setBackend(d.s, 'carriers', { up: true }), 3 * MINUTE)
  d.s = advance(d.s, HOUR)
  e = events(d.s, E, 'order.delivered')
  check(d.order0(E).status === 'DELIVERED' && e.length === 1 && e[0].cid === r.cid && !DRV.driverOutbox(d.s).length, `back up: applied once (${d.order0(E).status} ${e.length})`)

  // the returns app is stopped: the return waits, then is taken once
  d.s = stopApp(d.s, 'returns-prc-api', 'Sandbox')
  r = DRV.recordStop(d.s, { orderId: F, outcome: 'returned', reason: 'Parcel damaged', user: 'pavel.marsh' })
  d.step(r, 'returned F while returns-prc-api is stopped')
  check(r.queued && d.order0(F).status === 'IN_TRANSIT', 'the return waits for returns-prc-api')
  d.s = advance(finishDeploys(startApp(d.s, 'returns-prc-api', 'Sandbox')), 5 * MINUTE)
  d.s = advance(d.s, HOUR)
  check(d.order0(F).status === 'RETURNED' && events(d.s, F, 'order.returned').length === 1 && events(d.s, F, 'payment.refunded').length === 1 && !DRV.driverOutbox(d.s).length, `started again: returned once (${d.order0(F).status})`)
  AUTH.setDirectory(STAFF.staffAccounts(openConsole()), { quiet: true })
})

// ---------- returns to suppliers: movement 122, the supplier acknowledges, a credit memo reduces what is owed ----------
part('returns to suppliers', () => {
  const SUPPLIER_MAIL = 'accounts@northwindsupplies.example'
  const NOTIFY = 'notifications-sys-api'
  const made = ctl.replenish(openConsole(), { sku: 'H-300', qty: 12 })
  const poId = Object.values(made.state.sap.pos).at(-1).ebeln
  let s = ctl.receiveGoods(made.state, { sku: 'H-300', qty: 12, poId }).state
  s = IN.matchInvoice(s, { poId, number: 'NW-9001' }).state
  const unit = ctl.poLines(s, s.sap.pos[poId])[0].price
  const mat = (x) => x.sap.materials['H-300']
  const u0 = mat(s).unrestricted
  const owed0 = RET.owedToSuppliers(s).owed
  check(near(owed0, unit * 12), `the invoice is owed (${money(owed0)})`)
  const mails = (x, to, re) => (x.mailServer?.accounts?.[to]?.folders?.INBOX ?? []).concat((x.mailServer?.outbound ?? []).filter((m) => JSON.stringify(m.to ?? m.rcpt ?? '').includes(to))).filter((m) => re.test(m.subject ?? '')).length
  const mvts = (x) => (x.sap.docs ?? []).filter((d) => d.mvt === '122').length
  const rows = (x, table) => JSON.stringify(x).split(table).length > 1

  // damaged goods are blocked first (344), and only what is there can be blocked or returned
  let r = RET.blockStock(s, { sku: 'H-300', qty: 3, reason: 'Crushed cartons', by: 'Tomas Reyes' })
  check(r.ok && mat(r.state).blocked === 3 && mat(r.state).unrestricted === u0 - 3, `3 go to blocked stock (${r.message})`)
  s = r.state
  check(!RET.blockStock(s, { sku: 'H-300', qty: 100000, reason: 'x' }).ok, 'more than the free stock cannot be blocked')
  check(!RET.postSupplierReturn(s, { poId, from: 'blocked', reason: 'DAMAGED', lines: [{ sku: 'H-300', qty: 4 }] }).ok, 'more than the blocked stock cannot be returned')
  check(!RET.postSupplierReturn(s, { poId, from: 'unrestricted', reason: 'SURPLUS', lines: [{ sku: 'H-300', qty: 13 }] }).ok, 'more than was received cannot be returned')

  // SAP down and the warehouse app stopped: refused, nothing booked
  const down = RET.postSupplierReturn(setBackend(s, 'erp', { up: false }), { poId, from: 'blocked', reason: 'DAMAGED', lines: [{ sku: 'H-300', qty: 3 }] })
  check(!down.ok && /SAP/.test(down.message) && mat(down.state).blocked === 3 && !RET.returnsOf(down.state).length, `SAP down: nothing booked (${down.message})`)
  check(!RET.postSupplierReturn(stopApp(s, 'warehouse-sys-api', 'Sandbox'), { poId, from: 'blocked', reason: 'DAMAGED', lines: [{ sku: 'H-300', qty: 3 }] }).ok, 'warehouse-sys-api stopped: nothing booked')

  r = RET.postSupplierReturn(s, { poId, from: 'blocked', reason: 'DAMAGED', lines: [{ sku: 'H-300', qty: 3 }], by: 'Tomas Reyes' })
  check(r.ok && r.out?.id, `the return is posted (${r.message})`)
  s = r.state
  const id = r.out?.id
  const doc = () => RET.returnsOf(s).find((x) => x.id === id)
  check(doc()?.status === 'SENT' && near(doc().amount, unit * 3) && doc().vendor === s.sap.pos[poId].vendor, 'return delivery in SAP with its value')
  check(mat(s).blocked === 0 && mat(s).unrestricted === u0 - 3 && mvts(s) === 1, `movement 122 out of blocked stock (${mat(s).blocked}, ${mvts(s)})`)
  const evt = (type) => ev.eventsFor(s, { poId, type })
  const posted = evt('supplier-return.posted')[0]
  check(posted && ['sap', 'reporting', 'dw', 'archive'].every((k) => posted.copies.some((c) => c.sub === k && ['delivered', 'origin'].includes(c.status))), 'every subscriber has the posting')
  check(rows(s, 'dbo.purchasing_events') && rows(s, 'FACT_PURCHASING_EVENTS'), 'SQL Server and Snowflake have their tables')
  const logged = (app, cid) => s.apps.find((a) => a.name === app && a.env === 'Sandbox').logs.some((l) => l.text.startsWith(`event:${cid} `))
  check(logged('warehouse-sys-api', posted?.cid), 'warehouse-sys-api logs it with the correlation id')
  check(mails(s, SUPPLIER_MAIL, new RegExp(id)) === 1, 'the supplier is mailed once')
  check(near(RET.owedToSuppliers(s).owed, owed0), 'nothing less is owed before the credit memo')
  check(!RET.creditReturn(s, { id, number: 'CN-1' }).ok, 'no credit note before the supplier acknowledged')

  // the supplier acknowledges while the reporting database and the mail server are down: queued, applied once
  s = setMailServer(s, { up: false })
  s.databases.servers['brightmart-sql'].up = false
  const sapOff = RET.acknowledgeReturn(setBackend(s, 'erp', { up: false }), { id, by: 'Nadia Brooks' })
  check(!sapOff.ok && RET.returnsOf(sapOff.state)[0].status === 'SENT', 'SAP down: the acknowledgement is refused')
  r = RET.acknowledgeReturn(s, { id, by: 'Nadia Brooks' })
  check(r.ok, `acknowledged (${r.message})`)
  s = r.state
  check(doc()?.status === 'ACKNOWLEDGED' && !RET.acknowledgeReturn(s, { id }).ok, 'once only')
  const ack = () => evt('supplier-return.acknowledged')[0]
  check(ack()?.copies.some((c) => c.sub === 'reporting' && c.status !== 'delivered'), 'SQL Server down: its copy waits')
  r = RET.creditReturn(s, { id, number: 'CN-1', by: 'Nadia Brooks' })
  check(r.ok, `credit note posted (${r.message})`)
  s = r.state
  check(doc()?.status === 'CREDITED' && doc().credit?.doc && near(doc().credit.amount, unit * 3), 'SAP credit memo for the value of the return')
  check(!RET.creditReturn(s, { id, number: 'CN-2' }).ok, 'credited once')
  const o = RET.owedToSuppliers(s)
  check(near(o.credited, unit * 3) && near(o.owed, owed0 - unit * 3), `the credit memo reduces what is owed (${money(o.owed)})`)
  const re = /credit/i
  check(mails(s, 'ap-team@brightmart.example', re) === 0, 'mail server down: no mail yet')
  s.databases.servers['brightmart-sql'].up = true
  s = advance(setMailServer(s, { up: true }), 5 * MINUTE)
  check(mails(s, 'ap-team@brightmart.example', re) === 1, `accounts payable is mailed once the server is back (${mails(s, 'ap-team@brightmart.example', re)})`)
  s = advance(s, HOUR)
  const sqlRows = (type) => DB.tablesOf(DB.serverOf(s, 'brightmart-sql'))?.['dbo.purchasing_events']?.rows.filter((x) => x.event_type === type).length
  check(['posted', 'acknowledged', 'credited'].every((k) => sqlRows(`supplier-return.${k}`) === 1), 'each step is in SQL Server once')
  check(mails(s, 'ap-team@brightmart.example', re) === 1 && logged('purchasing-prc-api', evt('supplier-return.credited')[0]?.cid), 'one mail, and purchasing-prc-api logs the credit memo')
  check(s.apps.some((a) => a.name === NOTIFY), 'notifications-sys-api carries the waiting mail')

  // surplus from unrestricted stock; the housekeeping keeps the open return and its purchase order
  r = RET.postSupplierReturn(s, { poId, from: 'unrestricted', reason: 'SURPLUS', lines: [{ sku: 'H-300', qty: 2 }] })
  check(r.ok && mat(r.state).unrestricted === u0 - 5, `surplus returned from stock (${r.message})`)
  s = advance(r.state, 3 * DAY)
  check(RET.returnsOf(s).some((x) => x.id === r.out.id && x.status === 'SENT') && s.sap.pos[poId], 'an open return stays, with its purchase order')
  check(RET.returnableLines(s, poId)[0].left === 7, 'what can still be returned is what was received less the returns')
})

part('ticket path', () => {
  const ids = BRK.FAULTS.map((f) => f.id)
  check(PATH_IDS.length === ids.length && ids.every((id) => PATH_IDS.filter((x) => x === id).length === 1), `every ticket is in the path exactly once (${ids.filter((id) => !PATH_IDS.includes(id)).join(', ') || 'none missing'})`)
  check(PATH_IDS.every((id) => ids.includes(id)), `the path names only tickets (${PATH_IDS.filter((id) => !ids.includes(id)).join(', ')})`)
  check(TICKET_PATH.every((g) => g.skill && g.tickets.length && g.tickets.every(([, line]) => line)), 'every group has a skill and every ticket a "what you practise" line')

  // the tickets about one stopped application, a revoked contract and a limit on the phone: each starts unsolved, is
  // solved by the fix a learner makes, and a reset puts the console back
  const fresh = openConsole()
  const sbx = (s, name) => s.apps.find((a) => a.name === name && a.env === 'Sandbox')
  const NEW_STOPPED = { 'catalog-app-stopped': 'catalog-prc-api', 'tracking-app-stopped': 'shipments-prc-api', 'orders-app-stopped': 'orders-prc-api', 'warehouse-app-stopped': 'warehouse-sys-api' }
  for (const [id, app] of Object.entries(NEW_STOPPED)) {
    const t = BRK.faultById(id)
    const x = t.apply(fresh)
    check(t.isFixed(fresh, null), `${id}: the shop works before the ticket`)
    check(sbx(x, app).status !== 'Running' && !t.isFixed(x), `${id}: ${app} is stopped and the ticket is unsolved`)
    check(t.isFixed(finishDeploys(startApp({ ...x, env: 'Sandbox' }, app))), `${id}: starting ${app} solves it`)
    const back = t.undo(x)
    check(sbx(back, app).status === 'Running' && !back.shopFault && t.isFixed(back, null), `${id}: reset starts ${app} again`)
  }
  for (const id of ['web-contract-revoked', 'phone-rate-limit']) {
    const t = BRK.faultById(id)
    const x = t.apply(fresh)
    check(!t.isFixed(x), `${id}: starts unsolved`)
    const back = t.undo(x)
    check(!back.shopFault && t.isFixed(back, null), `${id}: reset solves it and clears the ticket`)
  }
})

// ---------- the Backends tool takes SQL Server down; store refunds that waited are queued once; refused parcels ----------
part('SQL Server outage, pending store refund, refused parcel', () => {
  const incs = (s) => (s.servicenow?.tables?.incident ?? []).filter((x) => x.correlation_id === 'infra:sql')
  const alert = (s) => monitoringView(s).alerts.some((a) => a.id === 'infra-down:sql')
  let s = advance(ctl.switchBackend(openConsole(), 'posdb', false), 20 * MINUTE)
  check(alert(s) && incs(s).length === 1 && incs(s)[0].state === '1', `SQL Server stopped in Backends: one alert and one incident (${incs(s).length})`)
  s = advance(ctl.switchBackend(s, 'posdb', true), 5 * MINUTE)
  check(!alert(s) && incs(s).length === 1 && incs(s)[0].state === '6', 'SQL Server started: the incident is resolved, the alert is gone')

  const d = driver()
  const id = d.order([{ sku: 'H-603', qty: 1 }])
  d.deliver(id)
  const queued = (x) => [x.queues.find((q) => q.name === 'store-refunds')?.messages ?? [], x.jms.brokers['brightmart-artemis'].queues['REFUNDS.LEDGER']?.messages ?? []].map((m) => m.filter((y) => String(y.body).includes(id)).length).join()
  const r = ops.operationOf('store-return').run(setBackend(d.s, 'psp', { up: false }), { orderId: id, customerId: d.order0(id).customerId, amount: d.pay(id).captured, reason: 'damaged' })
  check(r.ok && /pending/.test(r.summary) && queued(r.state) === '0,0', `PSP down: the store return waits, nothing queued yet (${r.summary})`)
  d.s = advance(setBackend(r.state, 'psp', { up: true }), 15 * MINUTE)
  d.s = advance(d.s, HOUR)
  check(!d.order0(id).refundPending && queued(d.s) === '1,1', `PSP back: the refund is queued once on each queue (${queued(d.s)})`)

  const p = driver()
  const refused = p.order([{ sku: 'H-100', qty: 1 }])
  p.ship(refused)
  p.step(DRV.startRoute(p.s, { user: 'pavel.marsh' }), 'route started')
  p.step(DRV.recordStop(p.s, { orderId: refused, outcome: 'returned', reason: 'Refused at the door', user: 'pavel.marsh' }), 'refused at the door')
  p.s = advance(p.s, HOUR)
  const row = DB.tablesOf(DB.serverOf(DB.upgradeDatabases(structuredClone(p.s)), 'brightmart-ora'))?.['BRIGHTMART.SHIPMENTS']?.rows.find((x) => x.ORDER_ID === refused)
  check(sor.parcels(p.s).find((x) => x.orderId === refused)?.status === 'Returned' && row?.STATUS === 'RETURNED', `Shipments and Oracle show the refused parcel as returned (${row?.STATUS})`)
})

part('merchandise hub core', () => {
  let s = openConsole()
  const step = (r, label) => {
    check(r?.ok, `${label}: ${r?.message}`)
    s = r.state
    return r
  }
  check(s.merch?.up === true && !s.merch.rejects.length && MH.ensureMerch(s) === s, 'a fresh console has a healthy hub')
  const old = openConsole()
  delete old.merch
  old.schema = 3
  check(upgradeState(old).merch?.up === true, 'a console saved before gets state.merch')

  // what the feeds deliver, written here by hand
  for (const p of PRODUCTS) s.merch.items[p.sku] = { sku: p.sku, name: p.name, department: MH.DEPARTMENT_OF[p.department], category: p.category, supplier: p.sku === 'H-200' ? '' : 'NW', cost: ctl.netPriceOf(p.sku), price: p.price }
  s.merch.suppliers = { NW: { id: 'NW', name: 'Northwind Supplies' } }
  s.merch.stores = Object.fromEntries(POS.STORES.map((x) => [x.id, { id: x.id, name: x.name }]))
  s = MH.ensureMerch(s)
  const month = MH.monthOf(s)
  const depts = Object.keys(s.merch.plan)
  check(depts.length === 4 && depts.every((d) => s.merch.plan[d][month].salesPlan > 0 && Number.isFinite(s.merch.plan[d][month].openToBuy)), 'a plan per department')
  check(POS.STORES.every((x) => s.merch.assortment[x.id]?.length === PRODUCTS.length), 'every store carries every article at first')
  s = shopCall(s, { type: 'checkout', items: [{ sku: 'H-100', qty: 2 }] }).state
  const grocery = MH.actuals(s, 'Grocery', month)
  check(grocery.sales > 0 && grocery.margin > 0 && grocery.margin < 1, `the web order is an actual (${JSON.stringify(grocery)})`)

  s = MH.proposeOrders(s)
  const proposals = () => s.merch.proposals
  check(Object.keys(s.merch.forecast).length === PRODUCTS.length && proposals().length > 1 && proposals().every((p) => p.status === 'proposed' && p.qty % 12 === 0), 'forecast and order proposals in whole cases')
  check(!proposals().some((p) => p.sku === 'H-200'), 'no proposal for an article without supplier')
  const [p, q] = proposals()
  const dept = s.merch.items[p.sku].department
  const otb = MH.actuals(s, dept, month).openToBuy
  step(MH.approveProposal(s, p.id, 'Ana Kowalski'), 'approve')
  check(proposals().find((x) => x.id === p.id).status === 'approved' && !s.sap.pos?.[p.po] && MH.actuals(s, dept, month).openToBuy < otb && s.merch.plan[dept][month].openToBuy < otb, 'approving marks it and lowers the open-to-buy')
  check(!MH.approveProposal(s, p.id, 'x').ok, 'approved once')
  step(MH.rejectProposal(s, q.id, 'Ana Kowalski'), 'reject')
  const al = s.merch.allocations[0]
  check(al && Object.values(al.split).every((n) => n > 0), 'an allocation proposal')
  if (al) step(MH.approveAllocation(s, al.id, 'Ana Kowalski'), 'approve the allocation')

  step(MH.setAssortment(s, 'S-12', 'H-703', false), 'delist')
  s = MH.proposeOrders(s)
  check(!s.merch.assortment['S-12'].includes('H-703') && s.merch.assortment['S-14'].includes('H-703'), 'a delisted article stays delisted')
  check(new Set(proposals().map((x) => x.id)).size === proposals().length && proposals().some((x) => x.id === p.id && x.status === 'approved'), 'a new run keeps the decided proposals, ids stay unique')

  s = MH.setHubUp(s, false).state
  const open = proposals().find((x) => x.status === 'proposed')
  check(!MH.approveProposal(s, open?.id, 'x').ok && !MH.setAssortment(s, 'S-12', 'H-100', false).ok && MH.proposeOrders(s) === s, 'hub down: nothing changes')
  check(MH.setHubUp(s, true).state.merch.up, 'hub back')
  s = MH.setHubUp(s, true).state
  for (let i = 0; i < 30; i++) s = MH.proposeOrders(s)
  check(s.merch.proposals.length <= 40 && s.merch.allocations.length <= 20, 'bounded')
})
// ---------- Merchandise Hub: the feeds of the Mule apps and what comes back ----------
part('merchandise feeds', () => {
  const APPS = ['merch-masterdata-sync', 'merch-sales-inventory-job', 'merch-orders-prc-api']
  const HOST = 'sftp.brightmart.lab'
  let s = openConsole()
  const go = (ms = 2 * MINUTE) => void (s = advance(s, ms))
  const step = (r, label) => {
    check(r?.ok, `${label}: ${r?.message}`)
    s = r.state
    return r
  }
  const files = (folder) => Object.keys(s.systems?.servers?.[HOST]?.files ?? {}).filter((k) => k.startsWith(folder))
  const feed = (name) => s.merch.feeds[name]
  check(APPS.every((a) => s.apps.find((x) => x.name === a && x.env === 'Sandbox')?.status === 'Running'), 'the three merchandise apps run in a fresh console')
  check(MF.FEEDS.every((f) => feed(f.name)?.rejected === 0 && APPS.includes(f.app)), 'every feed is listed, nothing rejected')
  go()
  check(PRODUCTS.every((p) => s.merch.items[p.sku]?.supplier === '300100' && s.merch.items[p.sku].price > 0 && s.merch.items[p.sku].cost > 0), 'the hub has every article with supplier, price and cost')
  check(s.merch.suppliers['300100'] && POS.STORES.every((x) => s.merch.stores[x.id]), 'the hub has the supplier and the stores')
  check(s.apps.find((a) => a.name === APPS[0] && a.env === 'Sandbox').logs.some((l) => /^event:\S+ /.test(l.text)), 'the app logs with a correlation id')
  const sent = feed('items').sent
  go(10 * MINUTE)
  check(feed('items').sent === sent, 'an unchanged article is not sent again')

  step(sor.setPrice(s, 'H-100', 2.5, 2.2), 'new price')
  go()
  check(s.merch.items['H-100'].price === 2.2, `the price change reaches the hub (${s.merch.items['H-100'].price})`)

  s = shopCall(s, { type: 'checkout', items: [{ sku: 'H-100', qty: 2 }] }).state
  go(DAY)
  check(feed('sales').accepted > 0 && feed('stock').accepted > PRODUCTS.length, `the nightly sales and stock files arrive (${feed('sales').accepted}, ${feed('stock').accepted})`)
  check(files('/out/merch/').length === 0 && files('/archive/merch/').length >= 2, 'the hub picked up and archived the files')

  step(ctl.replenish(s, { sku: 'H-300', qty: 24 }), 'a purchase order of the back office')
  const po = Object.keys(s.sap.pos).at(-1)
  go()
  const before = feed('receipts').accepted
  check(feed('purchase-orders').accepted > 0, 'the purchase order reaches the hub')
  step(ctl.receiveGoods(s, { sku: 'H-300', qty: 24, poId: po }), 'goods receipt')
  go()
  check(feed('receipts').accepted === before + 1, 'the goods receipt reaches the hub')

  // an approved proposal becomes a purchase order of SAP, once
  const ordersFor = (sku) => Object.values(s.sap.pos ?? {}).filter((x) => x.items.some((i) => i.matnr === sku)).length
  s = MH.proposeOrders(s)
  const [p1, p2] = s.merch.proposals.filter((p) => p.status === 'proposed')
  const proposal = (p) => s.merch.proposals.find((x) => x.id === p.id)
  let n = ordersFor(p1.sku)
  step(MH.approveProposal(s, p1.id, 'Ana Kowalski'), 'approve')
  go()
  go(HOUR)
  check(proposal(p1).status === 'sent' && s.sap.pos[proposal(p1).po]?.items[0].qty === p1.qty && ordersFor(p1.sku) === n + 1, `one SAP purchase order for the approved proposal (${proposal(p1).status} ${proposal(p1).note})`)

  // SAP down: the approved proposal waits and is ordered once
  step(MH.approveProposal(s, p2.id, 'Ana Kowalski'), 'approve with SAP down next')
  s = setBackend(s, 'erp', { up: false })
  n = ordersFor(p2.sku)
  go(10 * MINUTE)
  check(proposal(p2).status === 'approved' && ordersFor(p2.sku) === n && feed('proposals').waiting === 1, 'SAP down: the proposal waits')
  s = setBackend(s, 'erp', { up: true })
  go(10 * MINUTE)
  check(proposal(p2).status === 'sent' && ordersFor(p2.sku) === n + 1, 'SAP back: ordered once')

  // an approved allocation leaves the distribution centre for the shelves
  s = MH.proposeOrders(s)
  const al = s.merch.allocations.find((a) => a.status === 'proposed')
  if (check(al, 'there is an allocation to approve')) {
    const total = Object.values(al.split).reduce((k, q) => k + q, 0)
    const shelf = (id) => Number(DB.tablesOf(DB.serverOf(s, 'brightmart-sql'))['dbo.pos_store_stock']?.rows.find((r) => r.store_id === id && r.sku === al.sku)?.on_hand ?? PRODUCTS.find((p) => p.sku === al.sku).store)
    const had = Object.keys(al.split).map(shelf)
    const dc = s.sap.materials[al.sku]?.unrestricted ?? stockOf(s, al.sku)
    step(MH.approveAllocation(s, al.id, 'Ana Kowalski'), 'approve the allocation')
    go()
    go(HOUR)
    check(s.merch.allocations.find((a) => a.id === al.id).status === 'sent', 'the allocation is sent')
    check(Object.keys(al.split).every((id, i) => shelf(id) === had[i] + al.split[id]), 'each store got its share, once')
    check(s.sap.materials[al.sku].unrestricted === dc - total, 'the distribution centre stock is lower by the total')
  }

  // an article without a supplier is rejected with the reason, and can be sent again
  s = { ...s, sap: structuredClone(fillSap(s.sap)) }
  s.sap.materials['H-200'] = { text: 'Sourdough Loaf', plant: '1000', sloc: '0001', unrestricted: 20, lockedBy: null, ...s.sap.materials['H-200'], vendor: '' }
  go()
  go()
  const rejects = () => s.merch.rejects.filter((r) => r.feed === 'items' && r.key === 'H-200')
  check(rejects().length === 1 && rejects()[0].status === 'open' && /supplier/i.test(rejects()[0].reason), 'rejected once: no supplier')
  const still = MF.resendReject(s, rejects()[0]?.id, 'merch.admin')
  check(!still.ok && /supplier/i.test(still.message), 'resending it as it is fails')
  s = structuredClone(still.state)
  delete s.sap.materials['H-200'].vendor
  step(MF.resendReject(s, rejects()[0]?.id, 'merch.admin'), 'resend after the fix')
  check(rejects()[0].status === 'resent' && !MF.resendReject(s, rejects()[0].id, 'merch.admin').ok, 'resent once')

  // the hub down: everything waits and is applied once
  // the planning runs since then made new proposals
  const p3 = s.merch.proposals.find((p) => p.status === 'proposed')
  step(MH.approveProposal(s, p3?.id, 'Ana Kowalski'), 'approve before the hub goes down')
  s = MH.setHubUp(s, false).state
  step(sor.setPrice(s, 'H-100', 2.5, 2.1), 'new price with the hub down')
  n = ordersFor(p3.sku)
  const accepted = feed('prices').accepted
  go(DAY)
  check(s.merch.items['H-100'].price === 2.2 && proposal(p3).status === 'approved' && ordersFor(p3.sku) === n, 'hub down: nothing arrives, nothing is ordered')
  check(feed('prices').waiting === 1 && feed('sales').waiting + feed('stock').waiting > 0 && files('/out/merch/').length > 0, 'what waits is counted, the files stay on SFTP')
  check(!MF.runFeed(s, 'prices', 'merch.admin').ok, 'run now says the hub does not answer')
  s = MH.setHubUp(s, true).state
  go()
  go(HOUR)
  check(s.merch.items['H-100'].price === 2.1 && feed('prices').accepted === accepted + 1 && proposal(p3).status === 'sent' && ordersFor(p3.sku) === n + 1, 'hub back: applied once')
  check(files('/out/merch/').length === 0 && feed('prices').waiting === 0 && feed('stock').waiting === 0, 'nothing waits any more')

  step(MF.runFeed(s, 'stock', 'merch.admin'), 'run the stock feed now')
  check(!MF.runFeed(s, 'nothing', 'x').ok, 'an unknown feed')
  s = stopApp(s, 'merch-masterdata-sync')
  check(!MF.runFeed(s, 'items', 'x').ok, 'a stopped app sends nothing')
  go(10 * DAY)
  check(files('/archive/merch/').length <= 4 && files('/out/merch/').length === 0 && s.merch.rejects.length <= 40, `bounded (${files('/archive/merch/').length} files)`)
  check(!Object.keys(s.dailyJobErrors ?? {}).some((k) => k.startsWith('merch')), `no job failed (${JSON.stringify(s.dailyJobErrors)})`)
})

// ---------- secrets come from the vault: Key Vault is the master copy, the pipeline sets the protected properties ----------
part('secrets come from the vault', () => {
  const fresh = openConsole()
  const kv = (s) => s.systems.vaults[SEC.VAULT]
  const rows = SEC.secretRows(fresh)
  const bad = (list) => list.filter((r) => r.status !== 'in sync').map((r) => `${r.env} ${r.app} ${r.key}: ${r.status}`)
  const total = fresh.apps.reduce((n, a) => n + Object.keys(a.secrets).length, 0)
  check(rows.length === total && total > 80, `every secret of every app has a row (${rows.length} of ${total})`)
  check(bad(rows).length === 0, `a fresh console is in sync (${bad(rows).slice(0, 5).join('; ')})`)
  check(rows.every((r) => /^[a-z0-9-]+-(sbx|prd)$/.test(r.name) && r.name.endsWith(r.env === 'Sandbox' ? '-sbx' : '-prd')), 'the naming rule <owner>-<kind>-<sbx|prd> holds')
  const value = (name) => kv(fresh).secrets[name]?.versions.at(-1).value
  const prd = rows.filter((r) => r.env === 'Production')
  const same = prd.filter((r) => { const sbx = r.name.replace(r.app + '-', r.app + '-').replace(/-prd$/, '-sbx'); return value(sbx) !== undefined && value(sbx) === value(r.name) })
  check(prd.length > 20 && same.length === 0, `Sandbox and Production have separate values (${same.map((r) => r.name).slice(0, 5).join(', ')})`)
  check(fresh.apps.every((a) => Object.keys(a.props).every((k) => !/password|secret|token|apikey|api\.key/i.test(k))), 'no secret is an ordinary property')
  check(['merch-masterdata-sync', 'hr-identity-sync', 'settlement-nightly-job', 'orders-nightly-load', 'mobile-orders-eapi'].every((n) => rows.some((r) => r.app === n)), 'the newer apps are covered')
  check(JSON.stringify(kv(fresh).access[SEC.PIPELINE]) === '["get","list"]', `the pipeline identity may only get and list (${kv(fresh).access[SEC.PIPELINE]})`)

  // a run: reads every secret, changes nothing when all is current, and never logs a value
  const leaked = (run, s) => Object.values(kv(s).secrets).flatMap((x) => x.versions.map((v) => v.value)).filter((v) => v.length > 3 && run.lines.some((l) => l.text.includes(v)))
  const noop = SEC.deploySecrets(fresh, {})
  check(noop.run.status === 'succeeded' && noop.run.restarted.length === 0 && noop.state.apps.every((a, i) => a.config === fresh.apps[i].config), 'deploy all with nothing new restarts nothing')
  check(leaked(noop.run, fresh).length === 0, 'no value in the log of a run')

  // a new version in the vault: drift, then one app, then all of them
  let s = SEC.addVersion(fresh, 'erp-password-sbx', 'erp-sbx-2027')
  const drifted = SEC.secretRows(s).filter((r) => r.status === 'out of date')
  check(drifted.map((r) => r.app).sort().join() === 'inventory-sys-api,purchase-orders-sys-api', `drift on the two apps of the secret (${drifted.map((r) => r.app)})`)
  const one = SEC.deploySecrets(s, { app: 'inventory-sys-api', env: 'Sandbox' })
  check(one.run.restarted.length === 1 && SEC.secretRows(one.state).filter((r) => r.status === 'out of date').length === 1, 'one app deployed, the other still drifts')
  const all = SEC.deploySecrets(one.state, { env: 'Sandbox' })
  const app = all.state.apps.find((a) => a.name === 'purchase-orders-sys-api' && a.env === 'Sandbox')
  check(app.secrets['erp.password'] === 'erp-sbx-2027' && app.status === 'Running' && bad(SEC.secretRows(all.state)).length === 0, 'all in sync after the run, the app is running')
  check(leaked(all.run, all.state).length === 0, 'no value in the log of a run that sets secrets')
  check(all.state.env === s.env && all.state.secretRuns.length === 2, 'the environment on screen is unchanged, both runs are kept')

  // without access the run fails and changes nothing
  const denied = structuredClone(s)
  delete denied.systems.vaults[SEC.VAULT].access[SEC.PIPELINE]
  const no = SEC.deploySecrets(denied, { env: 'Sandbox' })
  check(no.run.status === 'failed' && no.run.restarted.length === 0 && /403/.test(no.run.lines.map((l) => l.text).join()), 'no access policy: 403, nothing deployed')
  let many = noop.state
  for (let i = 0; i < 30; i++) many = SEC.deploySecrets(many, { env: 'Sandbox', app: 'inventory-sys-api' }).state
  check(many.secretRuns.length <= 12, 'the run history is bounded')

  // a console saved before: gets the vault entries, in sync, nothing of the learner changed
  const old = structuredClone(fresh)
  old.schema = 4
  for (const n of Object.keys(kv(old).secrets)) if (/-(sbx|prd)$/.test(n) && n !== 'carrier-apikey-prd') delete kv(old).secrets[n]
  delete kv(old).access[SEC.PIPELINE]
  old.apps.find((a) => a.name === 'catalog-prc-api' && a.env === 'Production').secrets['client.secret'] = 'cb94-secret-93'
  old.apps.find((a) => a.name === 'catalog-prc-api' && a.env === 'Production').props['client.id'] = old.clients.find((c) => c.name === 'catalog-prc-api').clientId
  old.apps.find((a) => a.name === 'shipments-prc-api' && a.env === 'Sandbox').secrets['client.secret'] = 'changeme-secret'
  const up = upgradeState(old)
  check(bad(SEC.secretRows(up)).join() === 'Sandbox shipments-prc-api client.secret: not from the vault', `saved console: in sync except the fault it was saved with (${bad(SEC.secretRows(up)).slice(0, 4).join('; ')})`)
  check(kv(up).access[SEC.PIPELINE]?.length === 2, 'saved console: the pipeline has access')

  // the rotation ticket
  const f = BRK.faultById('pim-token-rotated')
  if (!check(f, 'there is a rotation ticket')) return
  const broken = f.apply(fresh)
  check(!f.isFixed(broken), 'the ticket starts unsolved')
  check(SEC.secretRows(broken).filter((r) => r.status === 'out of date').length === 2, 'the vault is newer than two apps')
  const half = SEC.deploySecrets(broken, { env: 'Sandbox', app: 'products-sys-api' }).state
  check(!f.isFixed(half), 'one of the two apps is not enough')
  const done = SEC.deploySecrets(broken, { env: 'Sandbox' }).state
  check(f.isFixed(done), 'deploying the secrets from Key Vault solves it')
  const reverted = SEC.addVersion(broken, 'pim-token-sbx', 'pim-sbx-2026')
  check(!f.isFixed(reverted), 'putting the old value back in the vault does not solve it')
  const back = f.undo(broken)
  check(bad(SEC.secretRows(back)).length === 0 && !back.backends?.pim?.keys, 'reset to default puts it all back')

  // the older rotation tickets leave the vault as the master copy
  for (const id of ['payment-key', 'client-secret-expired', 'bad-release']) {
    const t = BRK.faultById(id)
    const x = t.apply(fresh)
    check(!t.isFixed(x), `${id}: starts unsolved`)
    check(t.isFixed(SEC.deploySecrets(x, { env: 'Sandbox' }).state), `${id}: the pipeline solves it`)
    check(bad(SEC.secretRows(t.undo(x))).length === 0, `${id}: reset leaves apps and vault in step`)
  }
})

const seconds =((performance.now() - started) / 1000).toFixed(1)
if (failures.length) {
  console.error(`Brightmart: ${failures.length} failed, ${passed} passed (${seconds} s)`)
  for (const f of failures) console.error('  FAIL ' + f)
  process.exit(1)
}
console.log(`Brightmart: all ${passed} checks passed in ${seconds} s.`)
