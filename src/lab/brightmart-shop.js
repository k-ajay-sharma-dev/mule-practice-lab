// What the Brightmart web shop and mobile app do when a customer uses them. Every action is a real call of the
// channel's Experience API in the practice console, so it runs through the API layers into the systems, and the same trace the Landscape page draws
// comes back with it. The shop data it works on is state.shop (see platform-shop.js).
import { withChannelApi } from './platform-enterprise.js'
import { estateDef } from './platform-enterprise-packages.js'
import { deepClone } from './clone.js'
import { runStep } from './landscape-run.js'
import { availableOf, fillSap, orderedOf } from './platform-sap.js'
import { PRODUCTS, productIn, productOf } from './platform-shop.js'
import { orderPayload, publish, publishAll } from './brightmart-events.js'

export { CANCELLABLE, DEPARTMENTS, departmentOf, FULFILMENT, fulfilmentOf, PRODUCTS, productOf, PROMOS, quote } from './platform-shop.js'
export const SHOP_ENV = 'Sandbox' // both apps use Sandbox, so they see the same orders: the web shop goes live in phase 2
const CHANNELS = {
  web: { as: 'Brightmart Web Shop', app: 'web-shop-exp-api' },
  mobile: { as: 'Brightmart Mobile App', app: 'mobile-app-exp-api' },
}
export const CUSTOMER = { id: 'C-7', name: 'Mara Quinn', email: 'mara.quinn@mail.example' }

export const ordersOf = (state) => state.shop?.orders ?? []
// There is one stock figure: what SAP has available. Before the shop has taught SAP an article, what it starts with.
export const stockOf = (state, sku) => (state.sap?.materials?.[sku] ? availableOf(state.sap, sku) : productOf(sku)?.stock ?? 0)
// { sku: stock } of every article, for the shop and the phone
export const shopStock = (state) => Object.fromEntries(PRODUCTS.map((p) => [p.sku, stockOf(state, p.sku)]))
// state.shop.stock is a mirror of SAP, kept for the trace and for whoever reads the saved state
const mirrored = (state) => ({ ...state, shop: { ...state.shop, stock: shopStock(state) } })

// The new release of the shop apps calls Process APIs it did not call before: each gets their address, taken from an app
// that calls them already, and a contract with their API instance
const NEW_CALLS = [
  ['web-shop-exp-api', 'customers-prc.url', 'mobile-app-exp-api'],
  ['web-shop-exp-api', 'returns-prc.url', 'store-tablet-exp-api'],
  ['mobile-app-exp-api', 'returns-prc.url', 'store-tablet-exp-api'],
  ['mobile-app-exp-api', 'orders-prc.url', 'web-shop-exp-api'],
]
const appIn = (s, name) => s.apps.find((a) => a.name === name && a.env === SHOP_ENV)
const missingCalls = (s) => NEW_CALLS.filter(([name, key, from]) => appIn(s, name) && !appIn(s, name).props?.[key] && appIn(s, from)?.props?.[key])

const unready = (state) => !state.shop?.stock || PRODUCTS.some((p) => !state.sap?.materials?.[p.sku]) || missingCalls(state).length > 0
// The shop data of the state, made on the first call. SAP learns the articles of the shop, so it can sell them.
function withShop(state) {
  if (!unready(state)) return state
  const s = deepClone(state)
  s.shop = { orders: [], seq: 0, ...s.shop }
  s.sap = fillSap(s.sap)
  // the material text is the name the PIM published, as the product.published event writes it (brightmart-events.js)
  for (const p of PRODUCTS) s.sap.materials[p.sku] ??= { text: String(productIn(s.systemsOfRecord, p.sku)?.name ?? p.name).slice(0, 40), plant: '1000', sloc: '0001', unrestricted: orderedOf(s.sap, p.sku) + p.stock, lockedBy: null }
  s.shop.stock = shopStock(s)
  for (const [name, key, from] of missingCalls(s)) {
    const app = appIn(s, name)
    app.props = { ...app.props, [key]: appIn(s, from).props[key] }
    const api = s.apis.find((a) => a.env === SHOP_ENV && a.label === `${key.replace('.url', '')}-api-sbx`)
    if (api && !api.contracts.some((c) => c.client === name)) api.contracts.push({ client: name, tier: '', status: 'approved', t: s.clock })
  }
  return s
}

const me = `/me/${CUSTOMER.id}`
const OPS = {
  profile: () => ({ title: 'The customer opens the account', m: 'GET', path: me }),
  updateProfile: ({ name, phone, street, city }) => ({ title: 'The customer saves the account details', m: 'PUT', path: me, body: { name, phone, street, city } }),
  product: ({ sku = 'H-100' }) => ({ title: `The customer opens ${productOf(sku)?.name.replace('Brightmart ', '') ?? sku}`, m: 'GET', path: `/products/${sku}` }),
  checkout: ({ items = [{ sku: 'H-100', qty: 1 }], fulfilment = 'delivery', substitutions = false, promo, channel, slot }) => ({ title: 'The customer pays', m: 'POST', path: '/checkout', body: { cartId: 'K-55', payment: 'card', customerId: CUSTOMER.id, items: items.map(({ sku, qty }) => ({ sku, qty })), fulfilment, substitutions: Boolean(substitutions), ...(promo && { promo }), ...(slot && { slot }), ...(channel === 'mobile' && { channel }) } }),
  tracking: ({ orderId }) => ({ title: `The customer tracks order ${orderId}`, m: 'GET', path: `/orders/${orderId}/tracking` }),
  cancel: ({ orderId }) => ({ title: `The customer cancels order ${orderId}`, m: 'POST', path: `/orders/${orderId}/cancel`, body: { orderId } }),
  // the store cancels a pickup order nobody collected in the pickup window (brightmart-sor.js expirePickups)
  uncollected: ({ orderId }) => ({ title: `Order ${orderId} was not collected: the store cancels it`, m: 'POST', path: `/orders/${orderId}/cancel`, body: { orderId, uncollected: true } }),
  return: ({ orderId }) => ({ title: `The customer returns order ${orderId}`, m: 'POST', path: `/orders/${orderId}/return`, body: { orderId, reason: 'not needed' } }),
}

const parse = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export const TRACE_KEEP = 30 // the calls Live trace remembers, in the state so every tab sees them

// What a staff or driver app does goes through its API too: the event it made says which call that was
const WRITES = {
  driver: { 'order.delivered': ['driver-exp-api', '/deliveries', (p) => ({ orderId: p.orderId, status: 'DELIVERED' })] },
  handheld: {
    'stock.received': ['warehouse-handheld-exp-api', '/receipts', (p) => ({ poId: p.poId, sku: p.sku, qty: p.qty ?? p.delta })],
  },
  // a return of a part of an order refunds money and returns no order
  pos: Object.fromEntries(['order.returned', 'payment.refunded'].map((type) => [type, ['store-till-exp-api', '/returns', (p) => ({ orderId: p.orderId, customerId: p.customerId, amount: p.amount ?? p.total, reason: p.reason ?? 'not wanted' })]])),
}

// releasing a wave makes no event: the orders that went to picking say it happened
function released(before, after) {
  const was = new Map((before.shop?.orders ?? []).map((o) => [o.orderId, o.status]))
  const o = (after.shop?.orders ?? []).find((x) => x.status === 'PICKING' && was.get(x.orderId) === 'CONFIRMED')
  return o && ['warehouse-handheld-exp-api', '/releases', { orderId: o.orderId }, { title: `Handheld releases the wave with order ${o.orderId}`, cid: null }]
}

// Adds that call to the trace of the event an action just made. before and after: the state around the action. The
// work is done already: the call changes nothing in the systems, it shows the way it took.
export function viaApi(before, after, screen) {
  const seen = new Set((before.eventBus?.events ?? []).map((e) => e.id))
  const event = (after.eventBus?.events ?? []).find((e) => !seen.has(e.id) && WRITES[screen]?.[e.type])
  const call = event ? [WRITES[screen][event.type][0], WRITES[screen][event.type][1], WRITES[screen][event.type][2](event.payload ?? {}), { title: WRITES[screen][event.type][1], cid: event.cid }] : screen === 'handheld' && released(before, after)
  if (!call) return after
  const [app, path, body, { title, cid }] = call
  const def = estateDef(app)
  const ready = withChannelApi(withShop(after), def)
  if (!ready.apps.some((a) => a.name === app)) return after
  const trace = { steps: [] }
  const next = runStep(ready.systemsOfRecord ? ready : { ...ready, systemsOfRecord: {} }, SHOP_ENV, {}, { kind: 'api', title, as: def.client.name, app, m: 'POST', p: () => path, body: () => body, keep: 600 }, {}, trace)
  const step = { ...trace.steps[0], ...(cid && { cid }), landed: [], screen }
  return { ...ready, apps: next.apps, shopTrace: [...(ready.shopTrace ?? []), step].slice(-TRACE_KEEP) }
}

// A screen of a staff app, the driver app or the partner portal reads through its API: the same run as a call of the
// shop, kept in the trace. call: { title, app, path, screen } (pages/brightmart/screen-calls.js)
export function viewCall(state, { title, app, path, screen }) {
  const trace = { steps: [] }
  const def = estateDef(app)
  const ready = def?.client ? withChannelApi(withShop(state), def) : withShop(state)
  // the app's own client, or for a partner API the partner that has a contract, with its token
  const as = def?.client?.name ?? ready.apis.find((a) => a.env === SHOP_ENV && a.label === `${app}-sbx`)?.contracts.find((c) => c.status === 'approved')?.client
  const next = runStep(ready.systemsOfRecord ? ready : { ...ready, systemsOfRecord: {} }, SHOP_ENV, {}, { kind: 'api', title, as, app, m: 'GET', p: () => path, keep: 600, ...(!def?.client && { token: 'valid' }) }, {}, trace)
  // reading changes nothing in the systems
  const step = { ...trace.steps[0], landed: [], screen }
  return { ...next, shopTrace: [...(next.shopTrace ?? []), step].slice(-TRACE_KEEP) }
}

// shopCall(state, op) -> { state, step, ok, status, data }
// op: { type, channel: 'web' | 'mobile', ... }
//   product { sku } | checkout { items: [{ sku, qty }], fulfilment: 'delivery' | 'pickup' | 'curbside' | 'ship', substitutions, promo }
//   tracking { orderId } | cancel { orderId } | return { orderId } | profile | updateProfile { name, phone, street, city }
// step: { title, req: {m, p, body, as}, cid, res: {status, ms, body, policy}, ok, root: hop, listeners: [hop],
//         landed: [{system, text, by}], failed: [{app, status, error, stopped}], gauges, gaugesAfter }
// hop:  { app, layer, kind, m, p, status, ms, error, stopped, soft, noLog, systems: [id], children: [hop], skipped: [{m, app}], lines: [{level, text}] }
// data: the parsed answer body, or null. A refused action answers 409 with { message, ... }.
export function shopCall(state, op) {
  const { title, m, path, body } = OPS[op.type](op)
  const trace = { steps: [] }
  const channel = CHANNELS[op.channel ?? 'web']
  // keep: the trace shows these bodies whole, an order of several articles is longer than the trace keeps by default
  // the systems of record are there for the APIs to write to, such as the payment provider voiding the authorisation
  // of a checkout that failed (platform-shop.js)
  const ready = withShop(state)
  const next = runStep(ready.systemsOfRecord ? ready : { ...ready, systemsOfRecord: {} }, SHOP_ENV, {}, { kind: 'api', title: `${op.channel === 'mobile' ? 'Phone' : 'Web'}: ${title}`, as: channel.as, app: channel.app, m, p: () => path, keep: 6000, ...(body && { body: () => JSON.stringify(body) }) }, {}, trace)
  // a system fills with its records the first time something touches it; those are not caused by this call
  const step = { ...trace.steps[0], landed: trace.steps[0].landed.filter((r) => !/modified by -$/.test(r.text) && !(m === 'GET' && r.system === 'sql')) }
  const status = step.res?.status ?? 0
  const data = parse(step.res?.body)
  const ok = status >= 200 && status < 300
  // the business event of the call goes to every system that subscribes to it (brightmart-events.js)
  const events = eventsOf(next, op, { ok, status, data, step })
  return { state: mirrored(events.length ? publishAll(next, events) : next), step, ok, status, data }
}

// The events a call of the shop makes: what the API call wrote itself is the sync part of the event
function eventsOf(state, op, { ok, status, data, step }) {
  const sync = (step.landed ?? []).map((r) => ({ system: r.system, text: r.text, by: r.by }))
  const base = { cid: step.cid, source: CHANNELS[op.channel ?? 'web'].app }
  const order = data?.orderId && state.shop?.orders?.find((o) => o.orderId === data.orderId)
  if (op.type === 'checkout' && ok && order) return [{ ...base, type: 'order.placed', source: 'orders-prc-api', sync, payload: orderPayload(order) }]
  if (op.type === 'checkout' && (status === 402 || data?.status === 'DECLINED')) return [{ ...base, type: 'payment.declined', source: 'payments-sys-api', sync, payload: { orderId: data?.orderId ?? null, customerId: CUSTOMER.id, channel: op.channel ?? 'web', amount: data?.amount ?? null, reason: data?.reason ?? 'declined', message: data?.message ?? '' } }]
  if ((op.type === 'cancel' || op.type === 'uncollected' || op.type === 'return') && ok && order) {
    const type = op.type === 'return' ? 'order.returned' : 'order.cancelled'
    const p = orderPayload(order, { returnId: data.returnId ?? null, refundId: data.refundId ?? null, reason: op.type === 'return' ? 'not needed' : op.type === 'uncollected' ? 'Not collected in the pickup window' : 'Cancelled by the customer', ...(data.refundPending && { refundPending: data.refundPending }) })
    // the refund is what was left on the card (nothing for an order cancelled before the capture: it is voided)
    const refunded = Number(data.refunded ?? 0)
    const voided = data.paymentStatus === 'VOIDED' && { ...base, type: 'payment.voided', source: 'payments-sys-api', payload: { ...p, amount: 0, authorised: order.total, source: op.type } }
    // the cancellation mail that notifications-sys-api could not send goes out from the bus, retried until it can
    const hops = (h) => (h ? [h, ...(h.children ?? []).flatMap(hops)] : [])
    // (returns-prc-api says so in its answer); a refund still pending goes out later with its own event (brightmart-after.js)
    const mailPending = op.type !== 'return' ? hops(step.root).some((h) => h.app === 'notifications-sys-api' && !(h.status >= 200 && h.status < 300)) : Boolean(data.mailPending)
    return [{ ...base, type, source: op.type === 'return' ? 'returns-prc-api' : 'orders-prc-api', sync, payload: mailPending ? { ...p, mailPending } : p }, refunded > 0 && { ...base, type: 'payment.refunded', source: 'payments-sys-api', payload: { ...p, amount: refunded, source: op.type } }, voided].filter(Boolean)
  }
  if (op.type === 'updateProfile' && ok) return [{ ...base, type: 'customer.updated', source: 'customers-sys-api', sync, skip: sync.some((x) => x.system === 'salesforce') ? ['crm'] : [], payload: { customerId: CUSTOMER.id, name: op.name, phone: op.phone, street: op.street, city: op.city, email: data?.email ?? CUSTOMER.email } }]
  return []
}

// A sign-in that failed in the web shop or the phone: the identity provider reports it, the SIEM counts it.
// signInFailed(state, { email, channel: 'web' | 'mobile', ip, reason }) -> { state, event }
export function signInFailed(state, { email = CUSTOMER.email, channel = 'web', ip = '198.51.100.23', reason = 'Wrong password' } = {}) {
  const r = publish(state, { type: 'signin.failed', source: CHANNELS[channel]?.app ?? CHANNELS.web.app, payload: { user: email, channel, ip, reason } })
  return { state: r.state, event: r.event }
}
