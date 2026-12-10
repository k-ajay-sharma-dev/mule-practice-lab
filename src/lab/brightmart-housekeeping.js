// The nightly housekeeping of the Brightmart systems, as each real system does its own: SAP archives closed sales
// orders and old clearing items, the payment provider keeps its journal only until the day is settled, the Object Store
// of notifications-sys-api has a maximum number of entries, the S3 bucket of the exports has a lifecycle rule, the SQS
// queue a retention period, Salesforce keeps closed cases for a while. Anything still open or still needed stays: open
// sales orders, the orders the shop, an open case or an open settlement exception refers to, the journal and clearing
// items of every day the settlement job has not reconciled yet (it catches up 7 days), mails waiting in the outbox.
// So a saved console stays small for any number of practice days. The figures are lab-made.
//
// housekeep(s) changes the draft s in place; platform.js runs it once a practice day at HOUSEKEEPING_AT.
// Import free, so platform.js can import it.

const DAY = 86400000
export const HOUSEKEEPING_AT = 3 * 3600000 // 03:00, before the settlement job at 04:00
const CATCH_UP = 7 // days the settlement job looks back (brightmart-settlement.js)
const KEEP_RECENT = 2 * DAY // journal and clearing items kept after their day is reconciled
const SAP_CLOSED_KEEP = 60 // closed sales orders kept besides the ones something refers to
const SAP_CLOSED_AGE = DAY // ... and only those of the last day
const SALES_KEEP = 1200 // order number -> sales order of the shop: more than CATCH_UP days of Normal traffic
const MAILED_KEEP = 400 // maxEntries of the Object Store of notifications-sys-api
const CLOSED_CASES_KEEP = 40
export const POD_EXPIRY_DAYS = 2 // lifecycle rule of brightmart-data-exports for pod/
export const ORDERS_QUEUE_RETENTION = 86400 // seconds, the retention period of the SQS queue brightmart-orders
const OLD_SQS_DEFAULT = 345600
const SETTLE_DAYS_KEEP = 30
const REPORT_LINES_DAYS = 3

const dayOf = (t) => new Date(Date.UTC(2026, 10, 2) + (t ?? 0)).toISOString().slice(0, 10) // the lab epoch (platform.js)
const ORDER_ID = /\bO-\d+\b/g

// what is still needed: order numbers of the shop, of open cases and of open settlement exceptions
function neededOrders(s) {
  const ids = new Set((s.shop?.orders ?? []).map((o) => o.orderId))
  for (const c of s.salesforce?.orgs?.Sandbox?.records?.Case ?? []) if (c.Status !== 'Closed') for (const m of `${c.Subject ?? ''} ${c.Description ?? ''}`.match(ORDER_ID) ?? []) ids.add(m)
  for (const r of Object.values(s.settlement?.days ?? {})) for (const x of r.exceptions ?? []) if (x.status === 'OPEN' && x.ref) ids.add(x.ref)
  return ids
}
const reconciled = (s) => new Set(Object.values(s.settlement?.days ?? {}).filter((r) => r.status === 'RECONCILED').map((r) => r.day))
function usedDocs(s) {
  const used = new Set()
  for (const r of Object.values(s.settlement?.days ?? {})) {
    for (const l of r.lines ?? []) if (l.sapDoc) used.add(l.sapDoc)
    for (const x of r.exceptions ?? []) if (x.doc) used.add(x.doc)
  }
  return used
}

function sapOrders(s, needed) {
  const y = s.sap
  if (!y?.orders) return
  const now = s.clock ?? 0
  const shopSales = new Set((s.shop?.orders ?? []).map((o) => o.salesOrder ?? s.shop?.sales?.[o.orderId]).filter(Boolean))
  const isOpen = (o) => (o.items ?? []).some((i) => !i.rejected && i.qty > 0)
  const closed = Object.values(y.orders).filter((o) => !isOpen(o) && !shopSales.has(o.vbeln) && !needed.has(o.po))
  const keep = new Set(closed.filter((o) => now - (o.t ?? 0) < SAP_CLOSED_AGE).sort((a, b) => (b.t ?? 0) - (a.t ?? 0)).slice(0, SAP_CLOSED_KEEP).map((o) => o.vbeln))
  for (const o of closed) if (!keep.has(o.vbeln)) delete y.orders[o.vbeln]
}

function settlementData(s) {
  const now = s.clock ?? 0
  const done = reconciled(s)
  const keepItem = (t, day, open) => now - t < KEEP_RECENT || (now - t < (CATCH_UP + 1) * DAY && (open || !done.has(day)))
  const psp = s.systemsOfRecord?.psp
  if (psp?.journal) psp.journal = psp.journal.filter((x) => keepItem(x.t ?? 0, x.day, false))
  if (psp?.reports) {
    const days = Object.keys(psp.reports).sort()
    for (const d of days.slice(0, Math.max(0, days.length - SETTLE_DAYS_KEEP))) delete psp.reports[d]
  }
  if (s.sap?.clearing) {
    const used = usedDocs(s)
    // a payment or refund no report has matched yet stays for the catch-up; fees, payouts and corrections only recently
    s.sap.clearing = s.sap.clearing.filter((x) => keepItem(x.t ?? 0, dayOf(x.t), (x.type === 'CAPTURE' || x.type === 'REFUND') && !used.has(x.doc)))
  }
  // a settled report with nothing open left keeps its totals and its exceptions; its matched lines are archived after
  // REPORT_LINES_DAYS (nothing can change it any more: Finance acts only on open exceptions)
  for (const r of Object.values(s.settlement?.days ?? {})) {
    if (r.status !== 'RECONCILED' || now - (r.t ?? 0) < REPORT_LINES_DAYS * DAY || (r.exceptions ?? []).some((x) => x.status === 'OPEN')) continue
    const keep = (r.lines ?? []).filter((l) => l.status !== 'MATCHED' && l.status !== 'NO MONEY')
    if (keep.length === (r.lines ?? []).length) continue
    r.archivedLines = (r.archivedLines ?? 0) + r.lines.length - keep.length
    r.lines = keep
  }
}

function shopSales(s, needed) {
  const sales = s.shop?.sales
  if (!sales) return
  const ids = Object.keys(sales)
  if (ids.length <= SALES_KEEP) return
  const kept = new Set(Object.keys(s.sap?.orders ?? {}))
  const journal = new Set((s.systemsOfRecord?.psp?.journal ?? []).map((x) => x.ref))
  const recent = new Set(ids.slice(-SALES_KEEP))
  s.shop.sales = Object.fromEntries(ids.filter((id) => recent.has(id) || needed.has(id) || journal.has(id) || kept.has(sales[id])).map((id) => [id, sales[id]]))
}

function mailedKeys(s) {
  const app = (s.apps ?? []).find((a) => a.name === 'notifications-sys-api' && a.env === 'Sandbox')
  const mailed = app?.store?.mailed
  if (!mailed) return
  const keys = Object.keys(mailed)
  if (keys.length > MAILED_KEEP) app.store.mailed = Object.fromEntries(keys.slice(-MAILED_KEEP).map((k) => [k, mailed[k]]))
}

function cases(s) {
  const org = s.salesforce?.orgs?.Sandbox
  const list = org?.records?.Case
  if (!list) return
  const closed = list.filter((c) => c.Status === 'Closed')
  if (closed.length <= CLOSED_CASES_KEEP) return
  const drop = new Set(closed.slice(0, closed.length - CLOSED_CASES_KEEP))
  org.records.Case = list.filter((c) => !drop.has(c))
}

// S3 lifecycle rule (runs once a day, as S3 does) and the retention period of the SQS queue
function aws(s) {
  const y = s.aws
  const b = y?.buckets?.['brightmart-data-exports']
  if (b) {
    b.lifecycle ??= [{ id: 'expire-proof-of-delivery', prefix: 'pod/', days: POD_EXPIRY_DAYS }]
    for (const rule of b.lifecycle) for (const [k, o] of Object.entries(b.objects ?? {})) if (k.startsWith(rule.prefix ?? '') && (s.clock ?? 0) - (o.t ?? 0) >= rule.days * DAY) delete b.objects[k]
  }
  const q = y?.queues?.['brightmart-orders']
  if (q && q.retention === OLD_SQS_DEFAULT && !q.changed) q.retention = ORDERS_QUEUE_RETENTION
}

// ActiveMQ Artemis: the expiry-delay of WAREHOUSE.TASKS (platform-jms.js) for a broker saved before it had one
function artemis(s, setting) {
  const b = s.jms?.brokers?.['brightmart-artemis']
  const list = b?.config?.addressSettings
  if (list && setting && !list.some((a) => a.match === setting.match)) list.push({ ...setting })
}

export function housekeep(s, { warehouseTasks } = {}) {
  const needed = neededOrders(s)
  sapOrders(s, needed)
  settlementData(s)
  shopSales(s, needed)
  mailedKeys(s)
  cases(s)
  aws(s)
  artemis(s, warehouseTasks)
  return s
}
