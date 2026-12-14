// The GET call a screen of a Brightmart app makes when it is opened, so reading shows in Live trace too. Each app calls
// its own Experience API. Only screens with a real API behind them are listed; the others read nothing through one.
import { useEffect, useRef } from 'react'
import { viewCall } from '../../lab/brightmart-shop.js'

const WHO = { ops: 'Operations', partners: 'Partner portal', pos: 'Till', handheld: 'Handheld', driver: 'Driver app' }

// -> { title, app, path, screen } or null. what and id make the title; an id that is missing means no call
export function callOf(screen, app, what, id, path) {
  if (id === undefined || id === null || id === '') return null
  return { title: `${WHO[screen]} opens ${what}${id === true ? '' : ` ${id}`}`, app, path, screen }
}

// the screens of Operations and the partner portal: [module, how many path parts, app, what, path]
const PORTAL = {
  ops: [
    ['orders', 1, 'the order', (id) => `/orders/${id}`],
    ['customers', 0, 'the customer list', () => '/customers'],
    ['customers', 1, 'the customer', (id) => `/customers/${id}`],
    ['products', 0, 'the product list', () => '/products'],
    ['products', 1, 'the product', (sku) => `/products/${sku}`],
    ['pricing', 0, 'the price lists', () => '/price-lists'],
    ['pricing', 1, 'the price', (sku) => `/prices/${sku}`],
    ['inventory', 1, 'the stock', (sku) => `/availability/${sku}`],
    ['shipments', 1, 'the shipment', (id) => `/shipments/${id}`],
  ].map(([m, n, what, path]) => [m, n, 'operations-exp-api', what, path]),
  partners: [
    ['wholesale', 1, 'partner-b2b-exp-api', 'the wholesale order', (id) => `/orders/${id}`],
    ['supply', 1, 'supplier-exp-api', 'the purchase order', (id) => `/purchase-orders/${id}`],
  ],
}

// parts: the path after the module, e.g. ['O-1001']
export function portalCall(portal, moduleId, parts) {
  const hit = PORTAL[portal]?.find(([m, n]) => m === moduleId && n === parts.length)
  // a tab of the module is not a record
  if (!hit || ['promotions', 'documents'].includes(parts[0])) return null
  const [, , app, what, path] = hit
  return callOf(portal, app, what, parts[0] ?? true, path(encodeURIComponent(parts[0] ?? '')))
}

// makes the call once each time the screen changes to it
export function useScreenCall(call, update) {
  const key = call ? `${call.screen} ${call.app} ${call.path}` : ''
  const called = useRef('')
  useEffect(() => {
    if (called.current === key) return
    called.current = key
    if (key) update((s) => viewCall(s, call))
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
}
