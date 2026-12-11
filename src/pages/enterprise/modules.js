// The registry of the modules of Operations and the Partner portal. Each module is one file under ./modules/ with a
// default export: function Module({ state, update, act, user, portal, navigate, href, path, query, openPlatform }).
// Who may open a module is decided by the roles in auth.js (ROLES[].modules); roles here is derived from it.
import { lazy } from 'react'
import { PORTALS, ROLES } from './auth.js'

export const GROUPS = [
  { id: 'overview', name: 'Overview' },
  { id: 'service', name: 'Sales and service' },
  { id: 'supply-chain', name: 'Supply chain' },
  { id: 'merchandising', name: 'Merchandising' },
  { id: 'stores', name: 'Stores' },
  { id: 'platform', name: 'Platform' },
  { id: 'partners', name: 'Partners' },
]

const LIST = [
  { id: 'home', name: 'Home', group: 'overview', portals: ['ops', 'partners'], text: 'Your work queues and apps', component: lazy(() => import('./modules/home.jsx')) },
  { id: 'orders', name: 'Orders', group: 'service', portals: ['ops'], text: 'Orders of every channel: hold, release, cancel', component: lazy(() => import('./modules/orders.jsx')) },
  { id: 'cases', name: 'Cases', group: 'service', portals: ['ops'], text: 'Customer service cases, SLAs and escalations', component: lazy(() => import('./modules/cases.jsx')) },
  { id: 'customers', name: 'Customers', group: 'service', portals: ['ops'], text: 'Customer and loyalty accounts', component: lazy(() => import('./modules/customers.jsx')) },
  { id: 'payments', name: 'Payments', group: 'service', portals: ['ops'], text: 'Authorisations, captures, voids and refunds', component: lazy(() => import('./modules/payments.jsx')) },
  { id: 'carts', name: 'Carts', group: 'service', portals: ['ops'], text: 'Carts customers have not checked out', component: lazy(() => import('./modules/carts.jsx')) },
  { id: 'warehouse', name: 'Warehouse', group: 'supply-chain', portals: ['ops'], text: 'Waves, picking, packing and shipping', component: lazy(() => import('./modules/warehouse.jsx')) },
  { id: 'inventory', name: 'Inventory', group: 'supply-chain', portals: ['ops'], text: 'Stock, reorder points, goods receipts', component: lazy(() => import('./modules/inventory.jsx')) },
  { id: 'invoices', name: 'Supplier invoices', group: 'supply-chain', portals: ['ops'], text: 'Invoices of the suppliers, three-way match and payment blocks', component: lazy(() => import('./modules/invoices.jsx')) },
  { id: 'shipments', name: 'Shipments', group: 'supply-chain', portals: ['ops'], text: 'Parcels, carriers and scans', component: lazy(() => import('./modules/shipments.jsx')) },
  { id: 'products', name: 'Products', group: 'merchandising', portals: ['ops'], text: 'Product information and publishing', component: lazy(() => import('./modules/products.jsx')) },
  { id: 'pricing', name: 'Pricing', group: 'merchandising', portals: ['ops'], text: 'Price book and promotions', component: lazy(() => import('./modules/pricing.jsx')) },
  { id: 'planning', name: 'Merchandise planning', group: 'merchandising', portals: ['ops'], text: 'Plan against actual, order proposals and allocations', component: lazy(() => import('./modules/planning.jsx')) },
  { id: 'store', name: 'Store', group: 'stores', portals: ['ops'], text: 'Click and collect at the store', component: lazy(() => import('./modules/store.jsx')) },
  { id: 'integrations', name: 'Integrations', group: 'platform', portals: ['ops'], text: 'The APIs and links between the systems', component: lazy(() => import('./modules/integrations.jsx')) },
  { id: 'monitoring', name: 'Monitoring', group: 'platform', portals: ['ops'], text: 'Health of the APIs, messaging and systems; alerts and incidents', component: lazy(() => import('./modules/monitoring.jsx')) },
  { id: 'administration', name: 'Administration', group: 'platform', portals: ['ops'], text: 'Users, roles and the sign-in audit', component: lazy(() => import('./modules/administration.jsx')) },
  { id: 'wholesale', name: 'Wholesale', group: 'partners', portals: ['partners'], text: 'Trade orders of business customers', component: lazy(() => import('./modules/wholesale.jsx')) },
  { id: 'supply', name: 'Supply', group: 'partners', portals: ['partners'], text: 'Purchase orders for suppliers', component: lazy(() => import('./modules/supply.jsx')) },
]

// path: the URL segment after the portal base (home is the base itself)
export const MODULES = LIST.map((m) => ({ ...m, path: m.id === 'home' ? '' : m.id, icon: m.id, roles: ROLES.filter((r) => r.modules.includes(m.id)).map((r) => r.id) }))
export const moduleOf = (id) => MODULES.find((m) => m.id === id) ?? null
export const moduleAt = (portal, segment) => MODULES.find((m) => m.portals.includes(portal) && m.path === (segment ?? '')) ?? null
export const modulesIn = (portal, role) => MODULES.filter((m) => m.portals.includes(portal) && m.roles.includes(role))

// The route of a module in the portal it belongs to, e.g. routeOf('orders', 'O-3001') -> '/ops/orders/O-3001',
// routeOf('orders', '', 'on-hold') -> '/ops/orders?view=on-hold'. Prefix '#' for an href.
export function routeOf(moduleId, rest = '', view) {
  const m = moduleOf(moduleId)
  const path = [PORTALS[m?.portals[0] ?? 'ops'].base, m?.path, rest].filter(Boolean).join('/')
  return view ? `${path}?view=${encodeURIComponent(view)}` : path
}