// The GET call a screen of Operations makes when it is opened, so reading shows in Live trace too. It goes to the
// portal's own Experience API. Only screens with a real API behind them are listed; the others read nothing through one.

// [module, how many path parts, what to call]
const CALLS = [
  ['orders', 1, ([id]) => ['the order', `/orders/${id}`]],
  ['customers', 0, () => ['the customer list', '/customers']],
  ['customers', 1, ([id]) => ['the customer', `/customers/${id}`]],
  ['products', 0, () => ['the product list', '/products']],
  ['products', 1, ([sku]) => ['the product', `/products/${sku}`]],
  ['pricing', 0, () => ['the price lists', '/price-lists']],
  ['pricing', 1, ([sku]) => sku !== 'promotions' && ['the price', `/prices/${sku}`]],
  ['inventory', 1, ([sku]) => ['the stock', `/availability/${sku}`]],
  ['shipments', 1, ([id]) => ['the shipment', `/shipments/${id}`]],
]

// -> { title, app, path } or null. parts: the path after the module, e.g. ['O-1001']
export function screenCall(portal, moduleId, parts) {
  const hit = portal === 'ops' && CALLS.find(([m, n]) => m === moduleId && n === parts.length)
  const call = hit && hit[2](parts.map(encodeURIComponent))
  if (!call) return null
  const [what, path] = call
  return { title: `Operations opens ${what}${parts[0] ? ` ${parts[0]}` : ''}`, app: 'operations-exp-api', path }
}
