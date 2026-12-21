// The request that went into one API call of a trace and the answer that came back, for the panels that explain a trace
// (Live trace and Behind the screen). Pure.
//
// What the lab really keeps: the request and the answer of the FIRST call of an action (the shop or the phone calls
// the Experience API), and for every call inside it the method, the path, the status and the time. It does not keep the
// bodies of the calls inside. Those bodies are built here from the real order (its id, items, total, tracking ID) and
// the ids in the path, and the panel says so ("built from this order"), so nobody takes them for recorded data.

const STATUS = {
  200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
  409: 'Conflict', 422: 'Unprocessable Entity', 429: 'Too Many Requests', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
}
export const statusName = (code) => (code ? `${code} ${STATUS[code] ?? ''}`.trim() : 'no answer')

const parse = (text) => {
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]))
const items = (o) => (Array.isArray(o.items) ? o.items.map((i) => pick(i, ['sku', 'qty'])) : undefined)
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))

// the facts of the action that the inner calls carry: the answer and the request of the first call, and the ids in a path
function facts(rootReq, rootRes, path) {
  const answer = parse(rootRes?.body) ?? {}
  const asked = parse(rootReq?.body) ?? {}
  const order = /\/orders\/(O-\d+)/.exec(path ?? '')?.[1] ?? /\/orders\/(O-\d+)/.exec(rootReq?.p ?? '')?.[1]
  return { ...asked, ...answer, orderId: answer.orderId ?? order, customerId: asked.customerId ?? answer.customerId ?? /\/customers\/([\w-]+)/.exec(path ?? '')?.[1] }
}

// [app, method, path pattern, (facts, path match) => { req, res }]
const SHAPES = [
  ['orders-prc-api', 'POST', /^\/orders$/, (f) => ({ req: clean({ customerId: f.customerId, items: items(f), fulfilment: f.fulfilment, payment: f.payment }), res: clean({ orderId: f.orderId, status: f.status ?? 'CONFIRMED', total: f.total }) })],
  ['customers-sys-api', 'GET', /^\/customers\/([\w-]+)/, (f, m) => ({ req: null, res: clean({ id: m[1], name: f.name, email: f.email }) })],
  ['payments-sys-api', 'POST', /^\/payments/, (f) => ({ req: clean({ orderId: f.orderId, amount: f.total, currency: f.currency }), res: clean({ orderId: f.orderId, status: 'AUTHORIZED', amount: f.total }) })],
  ['inventory-sys-api', 'POST', /^\/reservations/, (f) => ({ req: clean({ orderId: f.orderId, items: items(f) }), res: clean({ orderId: f.orderId, reserved: true, items: items(f) }) })],
  ['orders-sys-api', 'POST', /^\/orders$/, (f) => ({ req: clean({ orderId: f.orderId, customerId: f.customerId, items: items(f), total: f.total }), res: clean({ orderId: f.orderId, status: 'CONFIRMED' }) })],
  ['orders-sys-api', 'GET', /^\/orders\/([\w-]+)/, (f, m) => ({ req: null, res: clean({ orderId: m[1], status: f.status, total: f.total, items: f.items, trackingId: f.trackingId }) })],
  ['warehouse-sys-api', 'POST', /^\/releases/, (f) => ({ req: clean({ orderId: f.orderId, items: items(f) }), res: clean({ orderId: f.orderId, released: true }) })],
  ['carriers-sys-api', 'POST', /^\/labels/, (f) => ({ req: clean({ orderId: f.orderId, fulfilment: f.fulfilment }), res: clean({ orderId: f.orderId, trackingId: f.trackingId }) })],
  ['carriers-sys-api', 'GET', /^\/tracking\/([\w-]+)/, (f, m) => ({ req: null, res: clean({ trackingId: m[1], ...pick(f, ['carrier', 'status', 'eta', 'events']) }) })],
  ['notifications-sys-api', 'POST', /^\/emails/, (f) => ({ req: clean({ to: f.email, template: 'order-confirmation', orderId: f.orderId }), res: { queued: true } })],
  ['shipments-prc-api', 'GET', /^\/shipments\/([\w-]+)/, (f, m) => ({ req: null, res: clean({ orderId: m[1], ...pick(f, ['trackingId', 'carrier', 'status', 'eta', 'events']) }) })],
  ['products-sys-api', 'GET', /^\/products\/([\w-]+)/, (f, m) => ({ req: null, res: clean({ sku: m[1], name: f.items?.find((i) => i.sku === m[1])?.name ?? f.name, ...pick(f, ['description', 'unit']) }) })],
  ['prices-sys-api', 'GET', /^\/prices\/([\w-]+)/, (f, m) => ({ req: null, res: clean({ sku: m[1], price: f.items?.find((i) => i.sku === m[1])?.price ?? f.price, currency: f.currency }) })],
  ['availability-prc-api', 'GET', /^\/availability\/([\w-]+)/, (f, m) => ({ req: null, res: clean({ sku: m[1], ...pick(f, ['available', 'stock', 'storeShelf']) }) })],
  ['inventory-sys-api', 'GET', /^\/stock\/([\w-]+)/, (f, m) => ({ req: null, res: clean({ sku: m[1], stock: f.stock }) })],
  ['pos-sys-api', 'GET', /^\/stores\/([\w-]+)\/stock\/([\w-]+)/, (f, m) => ({ req: null, res: clean({ store: m[1], sku: m[2], onShelf: f.storeShelf }) })],
]

const read = (v) => (v && typeof v === 'object' ? JSON.stringify(v, null, 2) : v ?? null)

// hop: { app, m, p, code, ms, error }. context: { cid, caller, isFirst, rootReq, rootRes }
export function exchangeOf(hop, { cid = null, caller = null, isFirst = false, rootReq = null, rootRes = null } = {}) {
  const failed = !hop.code || hop.code >= 400
  const path = hop.p ?? ''
  const real = isFirst && Boolean(rootReq || rootRes)
  let reqBody = null
  let resBody = null
  let known = real

  if (real) {
    reqBody = parse(rootReq?.body) ?? rootReq?.body ?? null
    resBody = parse(rootRes?.body) ?? rootRes?.body ?? null
  } else {
    const f = facts(rootReq, rootRes, path)
    const shape = SHAPES.find(([app, m, re]) => app === hop.app && m === hop.m && re.test(path))
    if (shape) {
      const made = shape[3](f, shape[2].exec(path))
      reqBody = Object.keys(made.req ?? {}).length ? made.req : null
      resBody = Object.keys(made.res ?? {}).length ? made.res : null
      known = true
    }
  }
  // a failed call answers with its error, whatever the success body would have been
  if (failed) resBody = hop.error ? { error: hop.error } : resBody && real ? resBody : { error: hop.code ? STATUS[hop.code] ?? 'Error' : 'No answer' }
  const asClient = isFirst ? rootReq?.as : caller
  return {
    summary: `${hop.m} ${path}  →  ${statusName(hop.code)}${hop.ms != null ? `, ${hop.ms} ms` : ''}`,
    request: {
      from: asClient ?? 'a client',
      to: hop.app,
      line: `${hop.m} ${path}`,
      headers: [['X-Correlation-ID', cid], ['client_id', asClient ?? null], ['Content-Type', reqBody ? 'application/json' : null], ['Accept', 'application/json']].filter(([, v]) => v),
      body: read(reqBody),
    },
    response: {
      line: statusName(hop.code),
      failed,
      ms: hop.ms ?? null,
      headers: [['Content-Type', resBody ? 'application/json' : null], ['X-Correlation-ID', cid]].filter(([, v]) => v),
      body: read(resBody),
    },
    // 'recorded': the body was kept by the lab; 'built': made from the order for this panel; 'none': nothing to show
    source: real ? 'recorded' : known ? 'built' : 'none',
  }
}
