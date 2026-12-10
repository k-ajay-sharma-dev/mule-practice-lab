// What waits for each role: the work queues of the home page, the notification count of the shell bar and the global
// search. All read the shared practice state through the engine (src/lab/brightmart-*.js) and never change it.
// A module builder who adds a queue for their module adds it to QUEUES below: { id, module, label, count(state), view, attention }.
import { carts, members, omsOrders, payments, pimRows, promotions, wmsOrders } from '../../lab/brightmart-sor.js'
import { integrations, inventory, openPurchaseOrders } from '../../lab/brightmart-control.js'
import { PRODUCTS } from '../../lab/brightmart-shop.js'
import { modulesOf } from './auth.js'

const openOrders = (state) => omsOrders(state).filter((o) => !['CANCELLED', 'RETURNED', 'DELIVERED'].includes(o.status))
const atStore = (o) => o.fulfilment === 'pickup' || o.fulfilment === 'curbside'
const DAY_MS = 24 * 60 * 60 * 1000

// view: the saved view (variant id) of the module's list report the queue opens, passed as ?view=<id>
// attention: counted in the notifications of the shell bar when above 0
export const QUEUES = [
  { id: 'orders-hold', module: 'orders', label: 'Orders on hold', view: 'on-hold', attention: true, count: (s) => openOrders(s).filter((o) => o.hold).length },
  { id: 'orders-new', module: 'orders', label: 'New orders', view: 'new', count: (s) => openOrders(s).filter((o) => o.status === 'CONFIRMED' && !o.hold).length },
  { id: 'customers-frozen', module: 'customers', label: 'Frozen loyalty accounts', view: 'frozen', count: (s) => members(s).filter((m) => m.frozen).length },
  { id: 'customers-all', module: 'customers', label: 'Loyalty members', count: (s) => members(s).length },
  { id: 'payments-capture', module: 'payments', label: 'Authorised, not captured', view: 'authorised', attention: true, count: (s) => payments(s).filter((p) => p.status === 'AUTHORISED').length },
  { id: 'payments-refunded', module: 'payments', label: 'Partly refunded', view: 'partly-refunded', count: (s) => payments(s).filter((p) => p.status === 'PARTLY REFUNDED').length },
  { id: 'carts-open', module: 'carts', label: 'Open carts', view: 'open', count: (s) => carts(s).filter((c) => c.status === 'OPEN').length },
  { id: 'warehouse-todo', module: 'warehouse', label: 'Orders to pick', view: 'to-pick', attention: true, count: (s) => wmsOrders(s).filter((o) => o.stage === 'to do' && !o.hold).length },
  { id: 'warehouse-picking', module: 'warehouse', label: 'Picking in progress', view: 'picking', count: (s) => wmsOrders(s).filter((o) => o.stage !== 'to do' && o.stage !== 'shipped').length },
  { id: 'inventory-low', module: 'inventory', label: 'Low stock', view: 'low', attention: true, count: (s) => inventory(s).filter((r) => r.status === 'low').length },
  { id: 'inventory-out', module: 'inventory', label: 'Out of stock', view: 'out', attention: true, count: (s) => inventory(s).filter((r) => r.status === 'out').length },
  { id: 'shipments-transit', module: 'shipments', label: 'In transit', view: 'in-transit', count: (s) => openOrders(s).filter((o) => o.status === 'IN_TRANSIT').length },
  { id: 'products-draft', module: 'products', label: 'Drafts not published', view: 'drafts', attention: true, count: (s) => pimRows(s).filter((p) => p.draft).length },
  { id: 'products-incomplete', module: 'products', label: 'Incomplete product data', view: 'incomplete', count: (s) => pimRows(s).filter((p) => p.completeness < 100).length },
  { id: 'pricing-promos', module: 'pricing', label: 'Active promotions', view: 'active', count: (s) => promotions(s).filter((p) => p.active !== false).length },
  { id: 'store-ready', module: 'store', label: 'Ready for pickup', view: 'ready', attention: true, count: (s) => openOrders(s).filter((o) => atStore(o) && o.status === 'READY').length },
  { id: 'store-coming', module: 'store', label: 'Click and collect to prepare', view: 'to-prepare', count: (s) => openOrders(s).filter((o) => atStore(o) && ['CONFIRMED', 'PICKING'].includes(o.status)).length },
  { id: 'integrations-failing', module: 'integrations', label: 'Failing integrations', view: 'failing', attention: true, count: (s) => integrations(s).filter((r) => r.lastOk === false).length },
  { id: 'integrations-down', module: 'integrations', label: 'APIs not running', view: 'not-running', attention: true, count: (s) => integrations(s).filter((r) => r.appStatus !== 'Running').reduce((set, r) => set.add(r.api), new Set()).size },
  { id: 'admin-failed', module: 'administration', label: 'Failed sign-ins, last 24 hours', view: 'audit', attention: true, count: (s) => (s.identity?.audit ?? []).filter((a) => a.result !== 'Success' && a.event === 'sign-in' && Date.now() - Date.parse(a.when) < DAY_MS).length },
  { id: 'wholesale-open', module: 'wholesale', label: 'Open wholesale orders', view: 'open', count: (s) => (s.wholesale?.orders ?? []).filter((o) => !['DELIVERED', 'CANCELLED'].includes(o.status)).length },
  { id: 'supply-open', module: 'supply', label: 'Open purchase orders', view: 'open', attention: true, count: (s) => openPurchaseOrders(s).length },
]

const safe = (fn, fallback) => {
  try {
    return fn()
  } catch {
    return fallback
  }
}

// The queues of the modules a role may open, with their counts. A queue whose engine call fails counts null.
export function queuesFor(state, role) {
  const allowed = modulesOf(role)
  return QUEUES.filter((q) => allowed.includes(q.module)).map((q) => ({ ...q, count: safe(() => q.count(state), null) }))
}

// The notifications of the shell bar: the queues that need someone and are not empty
export const notificationsFor = (state, role) => queuesFor(state, role).filter((q) => q.attention && q.count > 0)

// ---------- global search ----------

const has = (text, q) => String(text ?? '').toLowerCase().includes(q)

// Finds orders, products and customers. Returns [{ module, id, title, text }] of the modules the role may open.
export function searchAll(state, role, query, limit = 6) {
  const q = query.trim().toLowerCase()
  if (q.length < 2) return []
  const allowed = modulesOf(role)
  const out = []
  if (allowed.includes('orders'))
    out.push(
      ...safe(() => omsOrders(state), [])
        .filter((o) => has(o.orderId, q) || has(o.customer, q) || has(o.trackingId, q))
        .slice(0, limit)
        .map((o) => ({ module: 'orders', id: o.orderId, title: o.orderId, text: `${o.customer} - ${o.status}` })),
    )
  if (allowed.includes('products'))
    out.push(
      ...PRODUCTS.filter((p) => has(p.sku, q) || has(p.name, q))
        .slice(0, limit)
        .map((p) => ({ module: 'products', id: p.sku, title: p.name, text: p.sku })),
    )
  if (allowed.includes('customers'))
    out.push(
      ...safe(() => members(state), [])
        .filter((m) => has(m.id, q) || has(m.name, q) || has(m.email, q))
        .slice(0, limit)
        .map((m) => ({ module: 'customers', id: m.id, title: m.name, text: `${m.id} - ${m.email}` })),
    )
  return out
}
export const canSearch = (role) => ['orders', 'products', 'customers'].some((m) => modulesOf(role).includes(m))
