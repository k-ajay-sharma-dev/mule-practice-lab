// What the Brightmart web shop and mobile app do when a customer uses them. Every action is a real call of the
// channel's Experience API in the practice console, so it runs through the API layers into the systems, and the same trace the Landscape page draws
// comes back with it.
import { runStep } from './landscape-run.js'

export const SHOP_ENV = 'Sandbox' // both apps use Sandbox, so they see the same order: the web shop goes live in phase 2
const CHANNELS = {
  web: { as: 'Brightmart Web Shop', app: 'web-shop-exp-api' },
  mobile: { as: 'Brightmart Mobile App', app: 'mobile-app-exp-api' },
}
export const PRODUCT = { sku: 'H-100', name: 'Brightmart Oat Milk 1L' } // the one article the sample data has so far
export const CUSTOMER = { id: 'C-7', name: 'Mara Quinn', email: 'mara.quinn@mail.example' }

const OPS = {
  profile: () => ({ title: 'The customer opens the profile', m: 'GET', path: `/me/${CUSTOMER.id}` }),
  product: () => ({ title: 'The customer opens the product', m: 'GET', path: `/products/${PRODUCT.sku}` }),
  checkout: ({ qty = 1 }) => ({ title: 'The customer pays', m: 'POST', path: '/checkout', body: JSON.stringify({ cartId: 'K-55', payment: 'card', customerId: CUSTOMER.id, sku: PRODUCT.sku, qty }) }),
  tracking: ({ orderId }) => ({ title: 'The customer tracks the order', m: 'GET', path: `/orders/${orderId}/tracking` }),
}

const parse = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// shopCall(state, { type: 'product' | 'checkout' | 'tracking' | 'profile', channel: 'web' | 'mobile', qty, orderId })
// checkout is a web action and profile a mobile one: the other channel's API does not offer them.
// -> { state, step, ok, status, data }
//    step: { title, req: {m, p, body, as}, cid, res: {status, ms, body, policy}, ok, root: hop, listeners: [hop],
//            landed: [{system, text, by}], failed: [{app, status, error, stopped}], gauges, gaugesAfter }
//    hop:  { app, layer, kind, m, p, status, ms, error, stopped, soft, noLog, systems: [id], children: [hop], skipped: [{m, app}], lines: [{level, text}] }
//    data: the parsed answer body, or null
export function shopCall(state, op) {
  const { title, m, path, body } = OPS[op.type](op)
  const trace = { steps: [] }
  const channel = CHANNELS[op.channel ?? 'web']
  const next = runStep(state, SHOP_ENV, {}, { kind: 'api', title: `${op.channel === 'mobile' ? 'Phone' : 'Web'}: ${title}`, as: channel.as, app: channel.app, m, p: () => path, ...(body && { body: () => body }) }, {}, trace)
  // a system fills with its records the first time something touches it; those are not caused by this call
  const step = { ...trace.steps[0], landed: trace.steps[0].landed.filter((r) => !/modified by -$/.test(r.text)) }
  const status = step.res?.status ?? 0
  return { state: next, step, ok: status >= 200 && status < 300, status, data: parse(step.res?.body) }
}
