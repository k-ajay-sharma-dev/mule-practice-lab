// The ten sample applications of the lab p-led-build: five System APIs, three Process APIs and two Experience APIs of Brightmart.
// Each one behaves from its properties. A System API answers from its backend (host, user and password must be right), a
// Process API calls the System APIs with its own client ID, and an Experience API calls the Process APIs only, after it
// checked the OAuth 2.0 token of the caller. Imports only platform-log.js and platform-led.js, so the engine can load it.
import { needs } from '../platform-log.js'
import { answer, notFound, number, system } from '../platform-led.js'

export const HOSTS = {
  customer: 'sql-cust01.brightmart.lab',
  order: 'ora-ord01.brightmart.lab',
  inventory: 'pg-inv01.brightmart.lab',
  catalog: 'sftp-cat01.brightmart.lab',
  loyalty: 'sql-loy01.brightmart.lab',
}
export const AUDIENCE = { mobile: 'api://brightmart-mobile', partner: 'api://brightmart-partner' }
export const CALLERS = { mobile: 'Brightmart Mobile App', partner: 'Brightmart Partner Portal' }
const CUSTOMER = 'C-2001'
const SKU = 'SKU-3001'
const json = (value) => JSON.stringify(value)
const segment = (req, i) => req.path.split('?')[0].split('/')[i]

// ---------- System APIs ----------

function sys({ file, backend, hostKey, sample, routes, note, login }) {
  return { note, ...system({ backend, hostKey, host: HOSTS[file.split('-')[1]], file, sample, routes }), boot: needs(hostKey, ...login) }
}
const DB = ['db.user', 'db.password']
const FTP = ['sftp.user', 'sftp.password']

const PRODUCTS = [{ sku: 'SKU-3001', name: 'Olive oil 1 L', price: 6.9, category: 'Pantry' }, { sku: 'SKU-3002', name: 'Sea salt 500 g', price: 1.2, category: 'Pantry' }]

export const SYSTEM = {
  'brightmart-customer-sapi': sys({
    file: 'brightmart-customer-sapi', backend: 'sqlserver', hostKey: 'db.host', login: DB, note: 'Customer System API in front of SQL Server.', sample: { method: 'GET', path: `/customers/${CUSTOMER}` },
    routes: [
      { method: 'GET', path: /^\/customers\/[\w-]+$/, flow: 'get:\\customers\\(customerId)', run: (id, ms, flow) => (id === 'C-9999' ? notFound(flow, ms) : answer(200, ms, flow, { customerId: id, name: 'Harbor Grocers', email: 'orders@harborgrocers.example', tier: 'GOLD' })) },
      { method: 'GET', path: /^\/customers\/[\w-]+\/addresses$/, flow: 'get:\\customers\\(customerId)\\addresses', run: (_, ms, flow, req) => answer(200, ms, flow, [{ customerId: segment(req, 2), type: 'shipping', city: 'Dublin' }]) },
    ],
  }),
  'brightmart-order-sapi': sys({
    file: 'brightmart-order-sapi', backend: 'oracle', hostKey: 'db.host', login: DB, note: 'Order System API in front of Oracle.', sample: { method: 'GET', path: '/orders/O-5001' },
    routes: [
      { method: 'GET', path: /^\/orders\/[\w-]+$/, flow: 'get:\\orders\\(orderId)', run: (id, ms, flow) => (/^O-9/.test(id) ? notFound(flow, ms) : answer(200, ms, flow, { orderId: id, status: 'PACKED', customerId: CUSTOMER, sku: SKU, total: 42.5 })) },
      { method: 'POST', path: /^\/orders$/, flow: 'post:\\orders', run: (_, ms, flow) => answer(201, ms, flow, { orderId: 'O-5050' }) },
      { method: 'GET', path: /^\/order-history\/[\w-]+$/, flow: 'get:\\order-history\\(customerId)', run: (_, ms, flow) => answer(200, ms, flow, [{ orderId: 'O-5001', total: 42.5, status: 'PACKED' }, { orderId: 'O-5002', total: 18, status: 'SHIPPED' }]) },
    ],
  }),
  'brightmart-inventory-sapi': sys({
    file: 'brightmart-inventory-sapi', backend: 'postgres', hostKey: 'db.host', login: DB, note: 'Inventory System API in front of PostgreSQL.', sample: { method: 'GET', path: `/stock/${SKU}` },
    routes: [
      { method: 'GET', path: /^\/stock\/[\w-]+$/, flow: 'get:\\stock\\(sku)', run: (id, ms, flow) => (id === 'SKU-0000' ? notFound(flow, ms) : answer(200, ms, flow, { sku: id, available: 24, warehouse: 'DUB-1' })) },
      { method: 'POST', path: /^\/reservations$/, flow: 'post:\\reservations', run: (_, ms, flow) => answer(201, ms, flow, { reservationId: 'R-7001' }) },
    ],
  }),
  'brightmart-catalog-sapi': sys({
    file: 'brightmart-catalog-sapi', backend: 'sftp', hostKey: 'sftp.host', login: FTP, note: 'Product Catalog System API that reads the catalog file over SFTP.', sample: { method: 'GET', path: `/products/${SKU}` },
    routes: [
      { method: 'GET', path: /^\/products$/, flow: 'get:\\products', run: (_, ms, flow) => answer(200, ms, flow, PRODUCTS.map(({ sku, name }) => ({ sku, name }))) },
      { method: 'GET', path: /^\/products\/[\w-]+$/, flow: 'get:\\products\\(sku)', run: (id, ms, flow) => (id === 'SKU-0000' ? notFound(flow, ms) : answer(200, ms, flow, { ...(PRODUCTS.find((p) => p.sku === id) ?? PRODUCTS[0]), sku: id })) },
    ],
  }),
  'brightmart-loyalty-sapi': sys({
    file: 'brightmart-loyalty-sapi', backend: 'sqlserver', hostKey: 'db.host', login: DB, note: 'Loyalty System API in front of its own SQL Server database.', sample: { method: 'GET', path: `/members/${CUSTOMER}/points` },
    routes: [
      { method: 'GET', path: /^\/members\/[\w-]+\/points$/, flow: 'get:\\members\\(customerId)\\points', run: (_, ms, flow, req) => answer(200, ms, flow, { customerId: segment(req, 2), points: 1240, level: 'GOLD' }) },
      { method: 'GET', path: /^\/members\/[\w-]+\/rewards$/, flow: 'get:\\members\\(customerId)\\rewards', run: (_, ms, flow) => answer(200, ms, flow, [{ reward: 'Free delivery', cost: 500 }]) },
    ],
  }),
}

// ---------- the calls of the Process and Experience layers ----------

const OUTCOME = { 'HTTP:NOT_FOUND': 404, 'HTTP:TIMEOUT': 504, 'HTTP:GATEWAY_TIMEOUT': 504, 'HTTP:CONNECTIVITY': 503, 'HTTP:SERVICE_UNAVAILABLE': 503, 'HTTP:TOO_MANY_REQUESTS': 503, 'HTTP:INTERNAL_SERVER_ERROR': 502, 'HTTP:BAD_GATEWAY': 502 }
// What a caller answers when a call to the layer below failed. A rejected credential is a fault of the caller, so it is 500.
function fail(r, ms, flow, file, name) {
  const status = OUTCOME[r.error] ?? 500
  const error = { flow, file, at: 2, name, dsl: `<http:request method="${r.method}" doc:name="${name}" config-ref="${name.replace(/\W+/g, '_')}_Config" path="${r.path}">`, type: r.error, message: `HTTP ${r.method} on resource '${r.url}${r.path}' failed: ${r.text}.` }
  return { status, ms, flow, error: r.error, log: status === 404 ? undefined : [{ level: 'ERROR', text: `${name}: ${error.message}`, logger: 'org.mule.runtime.core.internal.exception.OnErrorPropagateHandler' }], body: json({ message: status === 404 ? 'Not found' : { 504: 'A system did not answer in time', 503: 'A system is not available' }[status] ?? 'Internal server error' }) }
}
const bodyOf = (req) => {
  try {
    return JSON.parse(req.body || '{}')
  } catch {
    return {}
  }
}

// A handler for a layer that calls the layer below. `routes` get a `get(key, path)` and `send(key, path, body)` that carry the
// client ID and secret, and return { answer } or { failed } for the first call that failed.
function layer({ file, layer: name, calls, needsKeys, idKey, sample, note, secure, routes }) {
  return {
    layer: name,
    traced: true,
    note,
    sample,
    calls,
    boot: needs(...calls, idKey.id, idKey.secret, ...needsKeys),
    handle(ctx, req) {
      const path = req.path.split('?')[0]
      const route = routes.find((r) => r.method === req.method && r.path.test(path))
      if (!route) return notFound(`${file}-main`)
      if (secure) {
        const denied = secure(ctx, req, route, file)
        if (denied) return denied
      }
      const { props } = ctx
      const limit = number(props['http.timeout'], 10000)
      let ms = 20
      let failed = null
      const go = (key, method, to, body) => {
        const r = ctx.call(key, { method, path: to, body, clientId: props[idKey.id], clientSecret: props[idKey.secret] }, limit)
        ms += r.ms
        if (r.error && !failed) failed = r
        return r.error ? null : JSON.parse(r.body)
      }
      const result = route.run({ get: (key, to) => go(key, 'GET', to), post: (key, to, body) => go(key, 'POST', to, json(body)), path, body: bodyOf(req) })
      if (failed) return fail(failed, ms, route.flow, file, String(failed.url).split('//')[1]?.split('-lab1a2')[0] ?? 'Layer below')
      return answer(route.status ?? 200, ms, route.flow, result)
    },
  }
}

// ---------- Process APIs ----------

const SAPI = { id: 'sapi.client_id', secret: 'sapi.client_secret' }
const where = (path) => path.split('/')

export const PROCESS = {
  'brightmart-fulfilment-papi': layer({
    file: 'brightmart-fulfilment-papi', layer: 'Process', calls: ['customer.url', 'order.url', 'inventory.url'], needsKeys: [], idKey: SAPI, note: 'Order Fulfilment Process API. Checks the customer and the stock, reserves the stock and creates the order.', sample: { method: 'GET', path: '/fulfilments/O-5001/status' },
    routes: [
      {
        method: 'POST', path: /^\/fulfilments$/, flow: 'post:\\fulfilments', status: 201,
        run: ({ get, post, body }) => {
          const customerId = body.customerId ?? CUSTOMER
          const sku = body.sku ?? SKU
          const customer = get('customer.url', `/customers/${customerId}`)
          const stock = get('inventory.url', `/stock/${sku}`)
          if (!customer || !stock) return {}
          if (stock.available < 1) return { message: 'Out of stock' }
          const reservation = post('inventory.url', '/reservations', { sku, quantity: body.quantity ?? 1 })
          const order = post('order.url', '/orders', { customerId, sku })
          return { orderId: order?.orderId, reservationId: reservation?.reservationId }
        },
      },
      {
        method: 'GET', path: /^\/fulfilments\/[\w-]+\/status$/, flow: 'get:\\fulfilments\\(orderId)\\status',
        run: ({ get, path }) => {
          const order = get('order.url', `/orders/${where(path)[2]}`)
          if (!order) return {}
          const customer = get('customer.url', `/customers/${order.customerId}`)
          const stock = get('inventory.url', `/stock/${order.sku}`)
          return { orderId: order.orderId, status: order.status, customer: customer && { customerId: customer.customerId, name: customer.name }, stock: stock?.available }
        },
      },
    ],
  }),
  'brightmart-customer360-papi': layer({
    file: 'brightmart-customer360-papi', layer: 'Process', calls: ['customer.url', 'order.url', 'loyalty.url'], needsKeys: [], idKey: SAPI, note: 'Customer 360 Process API. Joins the customer, the loyalty points and the order history.', sample: { method: 'GET', path: `/customers/${CUSTOMER}/overview` },
    routes: [
      {
        method: 'GET', path: /^\/customers\/[\w-]+\/overview$/, flow: 'get:\\customers\\(customerId)\\overview',
        run: ({ get, path }) => {
          const id = where(path)[2]
          const customer = get('customer.url', `/customers/${id}`)
          const points = get('loyalty.url', `/members/${id}/points`)
          const orders = get('order.url', `/order-history/${id}`)
          return { customer: customer && { customerId: customer.customerId, name: customer.name, email: customer.email }, loyalty: points && { points: points.points, level: points.level }, recentOrders: orders ?? [] }
        },
      },
      {
        method: 'GET', path: /^\/customers\/[\w-]+\/orders$/, flow: 'get:\\customers\\(customerId)\\orders',
        run: ({ get, path }) => {
          const id = where(path)[2]
          const customer = get('customer.url', `/customers/${id}`)
          const orders = get('order.url', `/order-history/${id}`)
          return { customerId: id, name: customer?.name, orders: orders ?? [] }
        },
      },
    ],
  }),
  'brightmart-availability-papi': layer({
    file: 'brightmart-availability-papi', layer: 'Process', calls: ['catalog.url', 'inventory.url'], needsKeys: [], idKey: SAPI, note: 'Product Availability Process API. Joins the catalog file with the stock database.', sample: { method: 'GET', path: `/products/${SKU}/availability` },
    routes: [
      {
        method: 'GET', path: /^\/products\/[\w-]+\/availability$/, flow: 'get:\\products\\(sku)\\availability',
        run: ({ get, path }) => {
          const sku = where(path)[2]
          const product = get('catalog.url', `/products/${sku}`)
          const stock = get('inventory.url', `/stock/${sku}`)
          return { sku, name: product?.name, price: product?.price, available: stock?.available, warehouse: stock?.warehouse }
        },
      },
      {
        method: 'GET', path: /^\/products\/availability$/, flow: 'get:\\products\\availability',
        run: ({ get }) => (get('catalog.url', '/products') ?? []).map((p) => ({ sku: p.sku, name: p.name, available: get('inventory.url', `/stock/${p.sku}`)?.available })),
      },
    ],
  }),
}

// ---------- Experience APIs ----------

// The token of each caller, as the identity provider issued it with the client credentials grant. The audience says which API
// the token is for. The scopes come from the call. The lab checks the audience and the scope of each resource in the flow,
// with the properties jwt.audience, scope.read and scope.write, because the Mule policy checks one scope list for the whole API.
const AUDIENCE_OF = { [CALLERS.mobile]: AUDIENCE.mobile, [CALLERS.partner]: AUDIENCE.partner }
function secure(ctx, req, route, file) {
  const { props } = ctx
  const held = String(req.scopes ?? '').split(/\s+/).filter(Boolean)
  const aud = AUDIENCE_OF[req.client]
  const reject = (status, message, detail) => ({ status, ms: 4, flow: route.flow, error: status === 401 ? 'SECURITY:UNAUTHORIZED' : 'APP:FORBIDDEN', body: json({ error: message }), log: [{ level: 'WARN', text: `Rejected with ${status}: ${message}. ${detail}`, logger: 'brightmart.security.oauth' }], headers: status === 403 ? [['WWW-Authenticate', 'Bearer error="insufficient_scope"']] : [] })
  if (aud !== String(props['jwt.audience'] ?? '').trim()) return reject(401, 'invalid_token', `Caller ${req.client || '(none)'} sent a token for ${aud ?? 'another API'} and this API needs ${props['jwt.audience']}.`)
  const needed = String(props[req.method === 'GET' ? 'scope.read' : 'scope.write'] ?? '').trim()
  if (!held.includes(needed)) return reject(403, 'insufficient_scope', `${req.method} ${req.path} needs the scope ${needed}. The token has "${held.join(' ')}".`)
  return null
}
const PAPI = { id: 'papi.client_id', secret: 'papi.client_secret' }
const OAUTH = ['jwt.audience', 'scope.read', 'scope.write']

export const EXPERIENCE = {
  'brightmart-mobile-app-eapi': layer({
    file: 'brightmart-mobile-app-eapi', layer: 'Experience', calls: ['customer360.url', 'availability.url', 'fulfilment.url'], needsKeys: OAUTH, idKey: PAPI, secure, note: 'Experience API for the mobile app. Short answers. Callers send an OAuth 2.0 access token.', sample: { method: 'GET', path: '/home' },
    routes: [
      {
        method: 'GET', path: /^\/home$/, flow: 'get:\\home',
        run: ({ get }) => {
          const o = get('customer360.url', `/customers/${CUSTOMER}/overview`)
          return o && { name: o.customer?.name, points: o.loyalty?.points, level: o.loyalty?.level, orders: o.recentOrders?.length }
        },
      },
      {
        method: 'GET', path: /^\/products\/[\w-]+$/, flow: 'get:\\products\\(sku)',
        run: ({ get, path }) => {
          const a = get('availability.url', `/products/${where(path)[2]}/availability`)
          return a && { sku: a.sku, name: a.name, inStock: a.available > 0 }
        },
      },
      { method: 'POST', path: /^\/orders$/, flow: 'post:\\orders', status: 201, run: ({ post, body }) => { const f = post('fulfilment.url', '/fulfilments', { customerId: CUSTOMER, sku: body.sku ?? SKU, quantity: 1 }); return f && { orderId: f.orderId } } },
    ],
  }),
  'brightmart-partner-eapi': layer({
    file: 'brightmart-partner-eapi', layer: 'Experience', calls: ['availability.url', 'fulfilment.url'], needsKeys: OAUTH, idKey: PAPI, secure, note: 'Experience API for the partner portal. Fuller answers. Callers send an OAuth 2.0 access token.', sample: { method: 'GET', path: `/partner/products/${SKU}` },
    routes: [
      { method: 'GET', path: /^\/partner\/products\/[\w-]+$/, flow: 'get:\\partner\\products\\(sku)', run: ({ get, path }) => get('availability.url', `/products/${where(path)[3]}/availability`) },
      { method: 'GET', path: /^\/partner\/orders\/[\w-]+\/status$/, flow: 'get:\\partner\\orders\\(orderId)\\status', run: ({ get, path }) => get('fulfilment.url', `/fulfilments/${where(path)[3]}/status`) },
      { method: 'POST', path: /^\/partner\/orders$/, flow: 'post:\\partner\\orders', status: 201, run: ({ post, body }) => post('fulfilment.url', '/fulfilments', { customerId: body.customerId ?? CUSTOMER, sku: body.sku ?? SKU, quantity: body.quantity ?? 1 }) },
    ],
  }),
}

export const PACKAGES = { ...SYSTEM, ...PROCESS, ...EXPERIENCE }
