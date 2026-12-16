// "Break it": production faults the learner puts into the Brightmart estate, sees in the shop, on the phone or in the
// back office, finds in the trace, the logs and the screens of the systems, and fixes. Each fault comes as a support
// ticket (number, priority, who reported it and how, the report in their own words, an SLA). Every fault is a real
// change of the practice state, and isFixed (also called check) makes the same calls the apps make, or reads the system
// the way its own screen does. Pure functions: state in, state out. The faults apply to Sandbox, where the apps run.
// state.shopFault = { id, before, hints, answer, opened, openedAt?, solvedAt? } is the active ticket, so it survives a
// tab switch and a reload. opened is the lab clock at the injection; openedAt and solvedAt are wall clock times the page
// sets, for the SLA timer.
import { deepClone } from './clone.js'
import { advance, applyPolicy, callApi, deployApp, DAY, finishDeploys, MINUTE, setBackend, setContract, startApp, stopApp } from './platform.js'
import { CUSTOMER, shopCall, signInFailed } from './brightmart-shop.js'
import { countStock, holdOrder, members, orderOf, priceOf, quoteWith, savePromo, setDeclineMode, setPrice, binOf, toggleFreeze } from './brightmart-sor.js'
import { endOf, produceMessage, setTopicConfig, startOf } from './platform-kafka.js'
import { script, upgradeSnowflake } from './platform-snowflake.js'
import { tableOf } from './platform-db.js'
import { setMailServer } from './platform-mailserver.js'
import { queueOf, sale, zReportsOf } from './brightmart-pos.js'
import { caseOf, openCase } from './brightmart-cases.js'
import { nextStage } from './brightmart-after.js'
import * as bus from './brightmart-events.js'

const ENV = 'Sandbox' // SHOP_ENV of brightmart-shop.js
const WEB = { app: 'web-shop-exp-api', client: 'Brightmart Web Shop' }
const PHONE = { app: 'mobile-app-exp-api', client: 'Brightmart Mobile App' }

const PRODUCT = { method: 'GET', path: '/products/H-100' }
const TRACKING = { method: 'GET', path: '/orders/O-2001/tracking' }
const CHECKOUT = { method: 'POST', path: '/checkout', body: JSON.stringify({ cartId: 'K-55', payment: 'card', customerId: 'C-7', sku: 'H-100', qty: 1 }) }
// the checkout as the shop sends it now, with a basket: the payment provider and the stock see the articles
const BASKET = { method: 'POST', path: '/checkout', body: JSON.stringify({ cartId: 'K-55', payment: 'card', customerId: 'C-7', items: [{ sku: 'H-100', qty: 1 }], fulfilment: 'delivery' }) }

// ---------- the event log of the estate ----------
// brightmart-events.js (publish, eventsFor, backlog) is read through a namespace, and every function is checked before
// it is called, so a version of it without one of them leaves the tickets and the tracer on their own data (the shop
// trace, the Anypoint MQ queues, the logs). platform.js imports the file itself, so it is always there to import.
const EVENTS = bus
export const eventsModule = () => (typeof EVENTS?.eventsFor === 'function' ? EVENTS : null)
// The events the estate recorded about one order (or anything eventsFor filters on), or null without the module.
export function eventsFor(state, query) {
  if (typeof EVENTS?.eventsFor !== 'function') return null
  try {
    const list = EVENTS.eventsFor(state, query)
    return Array.isArray(list) ? list : null
  } catch {
    return null
  }
}

// ---------- tickets ----------

// The priorities of the Brightmart service desk, with the time to resolve. The lab timer runs on the wall clock.
export const PRIORITIES = {
  P1: { name: 'Critical', minutes: 60, text: 'Customers cannot buy, or money is at risk' },
  P2: { name: 'High', minutes: 4 * 60, text: 'A channel or a business process is down' },
  P3: { name: 'Moderate', minutes: 8 * 60, text: 'Some customers or one team are affected' },
  P4: { name: 'Low', minutes: 24 * 60, text: 'An annoyance with a workaround' },
}
// The SLA of the active ticket at wall clock time `now`: { due, left (ms), breached, paused }
export function slaOf(f, shopFault, now) {
  const p = PRIORITIES[f?.ticket?.priority] ?? PRIORITIES.P3
  if (!shopFault?.openedAt) return null
  const due = shopFault.openedAt + p.minutes * MINUTE
  const at = shopFault.solvedAt ?? now
  return { due, left: due - at, breached: at > due, paused: Boolean(shopFault.solvedAt) }
}

// A text of a ticket may depend on what the injection found (the order number, the counted stock): a function of `before`.
const resolve = (x, before) => (typeof x === 'function' ? x(before ?? {}) : x)
// The ticket as the page shows it, with every text filled in for the state it was injected into.
export function ticketView(f, state) {
  const before = state.shopFault?.id === f.id ? state.shopFault.before : null
  const r = (x) => resolve(x, before)
  return {
    ...f,
    ticket: { ...f.ticket, subject: r(f.ticket.subject), report: r(f.ticket.report), thread: (r(f.ticket.thread) ?? []).map((m) => ({ ...m, text: r(m.text) })) },
    symptom: r(f.symptom),
    tryIt: r(f.tryIt),
    where: r(f.where),
    hints: r(f.hints).map(r),
    answer: r(f.answer),
    // api: 'self' is the API instance of the ticket, read from the state
    look: (r(f.look) ?? []).map(r).map((l) => (l.place?.api === 'self' ? { ...l, place: { ...l.place, api: f.apiOf?.(state)?.id } } : l)),
  }
}

// the calls run on a copy that is thrown away, so checking writes no order and uses up no quota of the learner
function works(state, calls) {
  let s = finishDeploys(state)
  for (const [channel, req] of calls) {
    const client = s.clients.find((c) => c.name === channel.client)
    const r = callApi(s, { env: ENV, app: channel.app, ...req, client: client.name, clientId: client.clientId, clientSecret: client.clientSecret })
    if (r.response.status < 200 || r.response.status >= 300) return false
    s = r.state
  }
  return true
}

const appIn = (s, name) => s.apps.find((a) => a.name === name && a.env === ENV)
const webApi = (s) => s.apis.find((a) => a.env === ENV && a.label === 'web-shop-exp-api-sbx')
const phoneApi = (s) => s.apis.find((a) => a.env === ENV && a.label === 'mobile-app-exp-api-sbx')
// the console functions work on the environment the console shows, so they run as Sandbox and the choice stays
const inSandbox = (state, fn) => ({ ...fn({ ...state, env: ENV }), env: state.env })
const change = (state, fn) => {
  const s = deepClone(state)
  fn(s)
  return s
}
// Apply Changes in Runtime Manager with one secure property changed, and the deployment finished
const deploySecret = (state, name, key, value) =>
  inSandbox(state, (s) => {
    const app = appIn(s, name)
    const r = deployApp(s, { name, editing: true, pkg: app.pkg, replicas: app.replicas, secrets: { ...app.secrets, [key]: value } })
    return finishDeploys(r.state)
  })
const restoreSecret = (state, name, key, value) => (appIn(state, name).secrets[key] === value ? state : deploySecret(state, name, key, value))

// apply() takes one fault at a time and remembers what it changed; undo() puts that back.
// prepare(state) -> before; inject(state, before) -> state; healed(state, before) -> boolean; restore(state, before) -> state.
// inject may also return { state, before } when what it remembers is only known once it ran.
function fault({ prepare, inject, restore, healed, ...info }) {
  const f = {
    ...info,
    apply(state) {
      const active = FAULTS.find((x) => x.id === state.shopFault?.id)
      const clean = active ? active.undo(state) : state
      const prepared = prepare?.(clean) ?? null
      const out = inject(clean, prepared)
      const [next, before] = out?.state && 'before' in out ? [out.state, out.before] : [out, prepared]
      return { ...next, shopFault: { id: f.id, before, hints: 0, answer: false, opened: clean.clock } }
    },
    // `before` is what the injection remembered; it is read from the active ticket unless given
    isFixed: (state, before = state.shopFault?.id === f.id ? state.shopFault.before : null) => healed(state, before),
    undo(state) {
      if (state.shopFault?.id !== f.id) return state
      const rest = { ...restore(state, state.shopFault.before) }
      delete rest.shopFault
      return rest
    },
  }
  // the names of a ticket: inject it, check whether it is solved
  f.inject = f.apply
  f.check = f.isFixed
  return f
}

// A ticket about an order needs one that is still open: the customer orders oat milk when there is none.
const openOrders = (s) => (s.shop?.orders ?? []).filter((o) => o.status === 'CONFIRMED' && !o.hold)
function withOpenOrder(state) {
  if (openOrders(state).length) return state
  const r = shopCall(state, { type: 'checkout', items: [{ sku: 'H-100', qty: 2 }] })
  return advance(r.state, MINUTE)
}
// a page of Operations (the back office of Brightmart), which opens in a tab of its own after the sign-in
const OPS = (path = '') => `#/signin?next=/ops${path ? `/${path}` : ''}`
const logs = (app) => ({ label: `Runtime Manager, logs of ${app}`, place: { product: 'Runtime Manager', app, tab: 'Logs' } })

const KEY_NAME = 'psp-apikey-sbx'
const MAIL_SUBJECT = 'Your sandbox API key was rotated'
const LIMIT_ID = 'break-limit'
const PHONE_LIMIT_ID = 'break-phone-limit'

// A ticket where one application of Sandbox was stopped: it is fixed by starting it. `calls` are the calls that must work.
function stoppedApp({ id, no, priority, reporter, via, subject, report, app, title, symptom, tryIt, where, hints, answer, calls }) {
  return fault({
    id,
    ticket: { no, priority, reporter, via, subject, report },
    look: [logs('web-shop-exp-api'), { label: `Runtime Manager, ${app} (status)`, place: { product: 'Runtime Manager', app, tab: 'Dashboard' } }],
    title,
    symptom,
    tryIt,
    where,
    hints,
    answer,
    place: { product: 'Runtime Manager', app, tab: 'Dashboard' },
    inject: (state) => inSandbox(state, (s) => stopApp(s, app)),
    healed: (state) => works(state, calls),
    restore: (state) => (appIn(state, app).status === 'Running' ? state : inSandbox(state, (s) => finishDeploys(startApp(s, app)))),
  })
}

export const FAULTS = [
  fault({
    id: 'stock-app-stopped',
    ticket: {
      no: 'INC0041001',
      priority: 'P1',
      reporter: { name: 'Dana Whitfield', role: 'E-commerce duty manager' },
      via: 'Phone call to the service desk',
      subject: 'Web shop down, nobody can buy anything',
      report: 'Hi, Dana from e-commerce. The web shop is basically down: product pages show "something went wrong" and every checkout fails. The app has the same problem on the product page. Started maybe ten minutes ago, Sunday evening is our busiest hour. Please treat as P1.',
    },
    look: [logs('web-shop-exp-api'), { label: 'Runtime Manager, inventory-sys-api (status)', place: { product: 'Runtime Manager', app: 'inventory-sys-api', tab: 'Dashboard' } }],
    title: 'Nobody can buy anything',
    symptom: 'The product page does not load, and paying ends in an error. It happens on the web and, for the product, on the phone.',
    tryIt: 'In the web shop, open the product. Then try to pay.',
    where: 'Follow the failed call in the trace down to the last app that was reached. Then look at that app in Runtime Manager.',
    hints: [
      'The Experience API answers, so the front door works. The failure is further down. Open "Behind the screen" and go to the failure.',
      'The product page and the checkout both need the stock. Which System API reads and reserves it?',
      'Look at the status of inventory-sys-api in Runtime Manager (Sandbox). An app that is not running writes no log for a request.',
    ],
    answer: 'inventory-sys-api was stopped in Sandbox, so every call that needs the stock got "service unavailable". Start it in Runtime Manager. In real work, then find out who stopped it and why (the audit log), and add an alert for a stopped application.',
    place: { product: 'Runtime Manager', app: 'inventory-sys-api', tab: 'Dashboard' },
    inject: (state) => inSandbox(state, (s) => stopApp(s, 'inventory-sys-api')),
    healed: (state) => works(state, [[WEB, PRODUCT], [WEB, CHECKOUT]]),
    restore: (state) => (appIn(state, 'inventory-sys-api').status === 'Running' ? state : inSandbox(state, (s) => finishDeploys(startApp(s, 'inventory-sys-api')))),
  }),
  fault({
    id: 'payment-key',
    ticket: {
      no: 'INC0041002',
      priority: 'P1',
      reporter: { name: 'Ruth Okafor', role: 'Customer Care team lead' },
      via: 'Customer Care queue',
      subject: 'Payments failing on every order',
      report: 'We have had 14 calls in half an hour. Customers fill the basket fine, but when they pay they get "Payment could not be completed, please try again". Tried with my own card on the web shop, same thing. Browsing and order tracking look normal.',
    },
    look: [logs('payments-sys-api'), { label: 'Inbox of the console', place: { product: 'Inbox' } }, { label: 'Key vault brightmart-kv', place: { product: 'Azure Key Vault' } }],
    title: 'Every payment fails',
    symptom: 'Customers can browse and track orders, but every payment ends in an error.',
    tryIt: 'In the web shop, open the product (it works). Then pay.',
    where: 'The logs of the app that calls the payment provider, then your inbox and the key vault.',
    hints: [
      'Only the checkout fails, so look for a system that only the checkout uses. Go to the failure in the trace.',
      'Open the logs of payments-sys-api. What does the payment provider answer?',
      '401 means the provider does not accept the key. Providers rotate keys: check the Inbox of the console.',
      'The new key is in the key vault brightmart-kv, secret psp-apikey-sbx. The app reads it from the secure property psp.api.key.',
    ],
    answer: 'The payment provider rotated its sandbox key and payments-sys-api still had the old one, so it got 401. The new key is already in the key vault brightmart-kv (psp-apikey-sbx), the master copy. Run the pipeline "Deploy secrets from Key Vault" for payments-sys-api (GitHub, Secrets pipeline): it sets the protected property psp.api.key and restarts the app. In real work, nobody types a key, and you plan key rotations with an overlap of both keys and an expiry alert.',
    place: { product: 'Runtime Manager', app: 'payments-sys-api', tab: 'Settings' },
    prepare: (state) => appIn(state, 'payments-sys-api').secrets['psp.api.key'],
    inject: (state) =>
      change(deploySecret(state, 'payments-sys-api', 'psp.api.key', 'psp-sbx-2025'), (s) => {
        const kv = s.systems?.vaults?.['brightmart-kv']
        // the security team stored it: normally the version the vault was filled with
        if (kv && kv.secrets[KEY_NAME]?.versions.at(-1).value !== 'psp-sbx-2026') (kv.secrets[KEY_NAME] ??= { versions: [] }).versions.push({ id: '7a3f19c2d4e84b6f9c015d2e8a41b7f0', value: 'psp-sbx-2026', created: s.clock, enabled: true, contentType: 'API key' })
        s.mail.push({
          t: s.clock,
          to: 'you@brightmart.example',
          subject: MAIL_SUBJECT,
          body: 'Hello,\n\nwe rotated the API key of your sandbox account today. The old key is no longer accepted: requests that use it get 401.\n\nYour security team stored the new key in the key vault brightmart-kv as psp-apikey-sbx.\n\nTidewater Pay',
          source: 'Tidewater Pay',
        })
      }),
    healed: (state) => works(state, [[WEB, CHECKOUT]]),
    restore: (state, before) =>
      change(restoreSecret(state, 'payments-sys-api', 'psp.api.key', before), (s) => {
        s.mail = s.mail.filter((m) => m.subject !== MAIL_SUBJECT)
      }),
  }),
  fault({
    id: 'web-rate-limit',
    ticket: {
      no: 'INC0041003',
      priority: 'P2',
      reporter: { name: 'Owen Price', role: 'Customer (by e-mail)' },
      via: 'E-mail to help@brightmart.example',
      subject: 'Your website keeps giving me errors',
      report: 'Hello, I opened your site this morning and looked at the oat milk, fine. Then I clicked anything else and it just says error, error, error. On my phone with your app it works perfectly. Is the website broken? Owen',
    },
    look: [{ label: 'API Manager, web-shop-exp-api, Policies', place: { product: 'API Manager', tab: 'Policies', api: 'self' } }],
    title: 'The shop works once, then stops',
    symptom: 'The first click of the day works. After it the web shop shows errors for everything. The phone app is fine.',
    tryIt: 'In the web shop, open the product, then pay or open it again.',
    where: 'The status code of the refused call, then the policies of the web shop API in API Manager.',
    hints: [
      'Look at the status code in the trace. No Process or System API was called.',
      '429 means "too many requests". The gateway of web-shop-exp-api refused the call before the application saw it.',
      'Open API Manager, web-shop-exp-api (Sandbox), Policies. Which policy was added, and what is its limit?',
    ],
    answer: 'A Rate Limiting policy on web-shop-exp-api allowed 1 request per hour for all callers together, so the shop got 429. Remove the policy, or raise the limit to what the shop really needs. In real work, size a limit from the measured traffic and use SLA tiers when each client needs its own quota.',
    place: { product: 'API Manager', tab: 'Policies' },
    apiOf: webApi,
    inject: (state) =>
      change(
        inSandbox(state, (s) => applyPolicy(s, webApi(s).id, 'rate-limit', { requests: 1, periodMs: 3600000 })),
        (s) => {
          webApi(s).policies.at(-1).id = LIMIT_ID
          delete s.gateways[webApi(s).id]
        },
      ),
    healed: (state) => works(state, Array.from({ length: 8 }, () => [WEB, PRODUCT])),
    restore: (state) =>
      change(state, (s) => {
        const api = webApi(s)
        api.policies = api.policies.filter((p) => p.id !== LIMIT_ID)
        delete s.gateways[api.id]
      }),
  }),
  fault({
    id: 'phone-contract',
    ticket: {
      no: 'INC0041004',
      priority: 'P2',
      reporter: { name: 'Mobile app store review, forwarded by Social Care', role: 'Customer' },
      via: 'App store review',
      subject: 'App shows nothing since this morning',
      report: '1 star. "Updated nothing, but since this morning the app can\'t load any product and my order tracking is blank. Website works fine on the same wifi. Sort it out Brightmart."',
    },
    look: [{ label: 'API Manager, mobile-app-exp-api, Contracts', place: { product: 'API Manager', tab: 'Contracts', api: 'self' } }],
    title: 'The phone app is locked out',
    symptom: 'The phone app can no longer show products or tracking. The web shop works as always.',
    tryIt: 'On the phone, open the product or track an order. Then open the product in the web shop and compare.',
    where: 'The refused call in the trace, then who may call the mobile API in API Manager.',
    hints: [
      'The web shop works, so the Process and System APIs are healthy. The difference is the front door of the phone.',
      'The call was refused by the client ID enforcement policy of mobile-app-exp-api. The app sends the same credentials as yesterday.',
      'Open API Manager, mobile-app-exp-api (Sandbox), Contracts. Check the status of the contract of Brightmart Mobile App.',
    ],
    answer: 'The contract of the client application Brightmart Mobile App was revoked on mobile-app-exp-api, so its credentials are no longer accepted. Restore the contract in API Manager, Contracts. In real work, check who calls an API before you revoke a contract.',
    place: { product: 'API Manager', tab: 'Contracts' },
    apiOf: phoneApi,
    inject: (state) => change(inSandbox(state, (s) => setContract(s, phoneApi(s).id, PHONE.client, { status: 'revoked' })), (s) => void delete s.gateways[phoneApi(s).id]),
    healed: (state) => works(state, [[PHONE, PRODUCT], [PHONE, TRACKING]]),
    restore: (state) => inSandbox(state, (s) => setContract(s, phoneApi(s).id, PHONE.client, { status: 'approved' })),
  }),
  fault({
    id: 'slow-orders',
    ticket: {
      no: 'INC0041005',
      priority: 'P2',
      reporter: { name: 'Priyanka Shah', role: 'Customer Care agent' },
      via: 'Customer Care queue',
      subject: '"Where is my order" spins forever, then fails',
      report: 'Customers say the tracking page loads for ages and then shows an error, on the app too. A couple also said paying took very long and failed. Product pages are quick. Can someone look?',
    },
    look: [logs('orders-prc-api'), { label: 'Backends (order management system)', place: { product: 'Backends' } }],
    title: 'Tracking times out',
    symptom: '"Where is my parcel" waits a long time and then fails, on the web and on the phone. Paying fails too. The product page is fine.',
    tryIt: 'Track an order in the web shop or on the phone. Look at how long the call took.',
    where: 'The bars of the trace: which call takes the time? Then the system behind that app.',
    hints: [
      'Compare the times in the trace. One caller gives up before the app below it has answered.',
      'The error is a timeout, and the slow app is orders-sys-api. The app itself is running.',
      'orders-sys-api waits for the order management system. Look at that system on the Backends page.',
    ],
    answer: 'The order management system answered in 8 seconds. The Process APIs wait at most 6 seconds (http.timeout), so they answered 504. Set the speed of the system back to Normal on the Backends page. In real work you cannot repair the other system yourself: you tell its owner, and meanwhile a fallback, a cache or a queue keeps the customer served. Raising every timeout only makes customers wait longer.',
    place: { product: 'Backends' },
    prepare: (state) => (state.backends?.oms ? { ...state.backends.oms } : null),
    inject: (state) => setBackend(state, 'oms', { ms: 8000 }),
    healed: (state) => works(state, [[WEB, TRACKING], [PHONE, TRACKING], [WEB, CHECKOUT]]),
    restore: (state, before) =>
      change(state, (s) => {
        s.backends = { ...s.backends }
        if (before) s.backends.oms = before
        else delete s.backends.oms
      }),
  }),
  fault({
    id: 'bad-release',
    ticket: {
      no: 'INC0041006',
      priority: 'P2',
      reporter: { name: 'Ruth Okafor', role: 'Customer Care team lead' },
      via: 'Customer Care queue',
      subject: 'Order tracking broken since the release last night',
      report: 'Since the maintenance window last night, "Track my order" shows an error for everybody, web and app. Customers can still buy. Was something changed?',
    },
    look: [logs('shipments-prc-api'), { label: 'Runtime Manager, shipments-prc-api, Configuration history', place: { product: 'Runtime Manager', app: 'shipments-prc-api', tab: 'History' } }],
    title: 'Tracking broke after a change last night',
    symptom: '"Where is my parcel" shows an error, on the web and on the phone. Browsing and paying work.',
    tryIt: 'Track an order in the web shop or on the phone.',
    where: 'The logs of the app that fails, then its configuration history in Runtime Manager.',
    hints: [
      'Both channels ask the same Process API for tracking. Go to the failure in the trace.',
      'shipments-prc-api calls orders-sys-api and is answered 401 Unauthorized. Other apps can call orders-sys-api.',
      'So the credentials shipments-prc-api sends are wrong. Someone applied a change to it: open its Configuration history.',
    ],
    answer: 'A change to shipments-prc-api set a wrong client.secret, so orders-sys-api refused it with 401. Roll back: in Runtime Manager, open Configuration history of shipments-prc-api and deploy the configuration before the change (or type the right secret in the properties). In real work, secrets come from the pipeline or a vault, and a smoke test after each deployment would have caught this.',
    place: { product: 'Runtime Manager', app: 'shipments-prc-api', tab: 'History' },
    prepare: (state) => appIn(state, 'shipments-prc-api').secrets['client.secret'],
    inject: (state) => deploySecret(state, 'shipments-prc-api', 'client.secret', 'changeme-secret'),
    healed: (state) => works(state, [[WEB, TRACKING], [PHONE, TRACKING]]),
    restore: (state, before) => restoreSecret(state, 'shipments-prc-api', 'client.secret', before),
  }),
  fault({
    id: 'psp-declines',
    ticket: {
      no: 'INC0041007',
      priority: 'P1',
      reporter: { name: 'Aisha Rahman', role: 'Customer (by e-mail, via Customer Care)' },
      via: 'E-mail forwarded by Customer Care',
      subject: 'Card declined on every attempt, but my bank says it is fine',
      report: 'Hi, I have tried to pay for my shopping three times with two different cards and each time your site says "The card was declined by the bank". I rang my bank and they say they never even saw the payment. Other shops work. Please fix it, I need the delivery for Saturday. Aisha',
      thread: [{ who: 'Ruth Okafor, Customer Care', text: 'Three more customers with the same message in the last 20 minutes. All different banks.' }],
    },
    look: [logs('payments-sys-api'), { label: 'Operations, Payments (provider settings)', href: OPS('payments') }],
    title: 'Every card is declined',
    symptom: 'Customers can fill the basket, but paying ends in "The card was declined by the bank", whatever card they use. The banks never see the payment.',
    tryIt: 'Pay in the web shop or on the phone. Read the status code and the message in "Behind the screen".',
    account: 'lena.dorsey (Operations administrator): only that role can change the provider settings',
    where: 'The answer of payments-sys-api in the trace and its logs, then the settings of the payment provider in Operations (Payments).',
    hints: [
      'The checkout fails at the payment. The status is 402 Payment Required, not 401 or 500: the provider answered, and it said no.',
      'The bank "never saw the payment", so the decline does not come from a bank. Read the log lines of payments-sys-api: the provider logged a change of a setting just before the declines started.',
      'The sandbox of Tidewater Pay has a test switch that declines every payment with a chosen reason. Someone left it on. Open Operations, Payments, and look at the decline mode.',
    ],
    answer: 'The decline mode of the payment provider (a test switch of its sandbox) was set to "Do not honour (05)", so Tidewater Pay declined every new payment with 402 and payments-sys-api passed that on. Set the decline mode back to "Off: approve payments" in Operations, Payments. The log line "PSP test setting declineMode=do_not_honour" of payments-sys-api shows when it changed. In real work, test switches belong in a separate test account, and a rise of declines is worth an alert: a decline rate that jumps from 3% to 100% is never the customers.',
    place: { product: 'Operations', href: OPS('payments') },
    prepare: (state) => state.systemsOfRecord?.psp?.declineMode ?? 'none',
    inject: (state) => {
      const r = setDeclineMode(state, 'do_not_honour')
      return r.ok ? r.state : change(state, (s) => void ((s.systemsOfRecord ??= {}).psp = { ...s.systemsOfRecord.psp, declineMode: 'do_not_honour' }))
    },
    healed: (state) => works(state, [[WEB, BASKET]]),
    restore: (state, before) => change(state, (s) => void ((s.systemsOfRecord ??= {}).psp = { ...s.systemsOfRecord.psp, declineMode: before ?? 'none' })),
  }),
  fault({
    id: 'order-on-hold',
    ticket: {
      no: 'INC0041008',
      priority: 'P3',
      reporter: { name: 'Mara Quinn', role: 'Customer (by e-mail)' },
      via: 'E-mail to help@brightmart.example',
      subject: (b) => `Order ${b.orderId ?? ''} never sent`,
      report: (b) => `Hello, I placed order ${b.orderId ?? ''} and paid straight away. The app still says "Confirmed" and nothing else happens: no "being picked", no parcel. My friend ordered after me and already has hers. Has my order been forgotten? Mara Quinn`,
      thread: [{ who: 'Tom Reilly, Warehouse shift lead', text: (b) => `${b.orderId ?? 'That order'} is not on any pick list here. We can only pick what order management releases to us.` }],
    },
    look: (b) => [{ label: `Operations, Orders, ${b.orderId ?? ''}`, href: OPS(`orders/${b.orderId ?? ''}`) }, logs('orders-sys-api')],
    title: 'An order is stuck at "Confirmed"',
    symptom: (b) => `Order ${b.orderId ?? ''} was paid but never moves on. The warehouse does not see it, the customer sees "Confirmed" for days.`,
    tryIt: (b) => `Open "After the order" and try to move ${b.orderId ?? 'the order'} on. Track it on the phone.`,
    account: 'priya.shah (Customer service agent) or lena.dorsey: the roles that can release a hold',
    where: 'The next step of the order in "After the order", then the order in order management (Operations, Orders) and the log of orders-sys-api.',
    hints: [
      'The payment and the confirmation went through, so the checkout is not the problem. Something stops the order after it was created.',
      (b) => `Try the next step of ${b.orderId ?? 'the order'} in "After the order": what does it say? The warehouse only picks what order management releases.`,
      (b) => `orders-sys-api logged "OMS event order.held orderId=${b.orderId ?? ''}". Open Operations, Orders: the order is on hold, reason "Fraud suspicion", and nobody released it.`,
    ],
    answer: (b) =>
      `Order ${b.orderId ?? ''} was put on hold in order management (reason "Fraud suspicion") and never released, so the warehouse could not pick it. Check the hold reason (the fraud check of the payment passed: the payment is authorised and the customer is known), then release the hold in Operations, Orders. The order goes on from where it stopped. In real work, a hold has an owner and an age alert: a work queue of "held for more than 24 hours" catches this before the customer writes in.`,
    place: { product: 'Operations', href: OPS('orders') },
    inject: (state) => {
      const s = withOpenOrder(state)
      const order = openOrders(s).at(-1)
      if (!order) return { state: s, before: { orderId: null } }
      const r = holdOrder(s, order.orderId, 'Fraud suspicion')
      const held = r.ok ? r.state : change(s, (x) => void (x.shop.orders = x.shop.orders.map((o) => (o.orderId === order.orderId ? { ...o, hold: { reason: 'Fraud suspicion', t: x.clock } } : o))))
      return { state: held, before: { orderId: order.orderId } }
    },
    healed: (state, before) => {
      const o = before?.orderId && orderOf(state, before.orderId)
      return Boolean(o && !o.hold && o.status !== 'CANCELLED')
    },
    restore: (state, before) => change(state, (s) => void (s.shop && (s.shop.orders = s.shop.orders.map((o) => (o.orderId === before?.orderId && o.hold ? { ...o, hold: null } : o))))),
  }),
  fault({
    id: 'promo-overrides-price',
    ticket: {
      no: 'INC0041009',
      priority: 'P2',
      reporter: { name: 'Grace Moyo', role: 'Store associate, Brightmart Quay Street' },
      via: 'Store support line',
      subject: 'Oat milk price change not working online',
      report: 'Hi, the new price of the oat milk (EUR 2.19) went up on our shelf labels on Monday. But customers who order online for pickup still pay a lot less, I see it on the pick slips: oat milk at EUR 1.31. One of them showed me the code OATWEEK, which was the launch week offer that ended on Sunday. Finance asked us to check.',
    },
    look: [{ label: 'Operations, Pricing (price book and promotions)', href: OPS('pricing') }],
    title: 'A finished promotion still cuts the new price',
    symptom: 'The price book has the new price of Oat Milk 1L (EUR 2.19), but with the code OATWEEK customers still pay 40% less. The offer was meant to end on Sunday.',
    tryIt: 'Put Oat Milk 1L in the basket of the web shop, enter the code OATWEEK and look at the total. Then look at the product page.',
    account: 'ana.kowalski (Merchandiser) or lena.dorsey: the roles that can change prices and promotions',
    where: 'The quote of the checkout in the trace (the discount line), then the price book and the promotions of the price and promotion engine (Operations, Pricing).',
    hints: [
      'The product page shows EUR 2.19, so the price change did reach the channels. The difference is only at the checkout, with a code.',
      'The checkout is priced by orders-prc-api with the price book and the promotions of the engine. Compare the subtotal and the discount in the answer of the checkout.',
      'Open Operations, Pricing. The price is right. Look at the promotions: is OATWEEK still active?',
    ],
    answer: 'The price book was changed correctly (Oat Milk 1L now EUR 2.19), but the launch promotion OATWEEK (40% off drinks) was never ended, so every order with the code still got 40% off the new price. End the promotion in Operations, Pricing; do not touch the price. In real work, a promotion has an end date in the engine itself, and a price change is checked against the promotions that still run on that article.',
    place: { product: 'Operations', href: OPS('pricing') },
    prepare: (state) => ({ price: state.systemsOfRecord?.pricing?.prices?.['H-100'] ?? null, promos: state.systemsOfRecord?.pricing?.promos ?? null }),
    inject: (state) => {
      const priced = setPrice(state, 'H-100', 2.19, 2.19)
      const promo = savePromo(priced.state, { code: 'OATWEEK', kind: 'percent', value: 40, min: 0, department: 'drinks' })
      return promo.state
    },
    healed: (state) => priceOf(state, 'H-100').sale === 2.19 && quoteWith(state, [{ sku: 'H-100', qty: 1 }], 'pickup', 'OATWEEK').discount === 0,
    restore: (state, before) =>
      change(state, (s) => {
        const p = s.systemsOfRecord?.pricing
        if (!p) return
        if (before?.price) p.prices = { ...p.prices, 'H-100': before.price }
        else if (p.prices) delete p.prices['H-100']
        if (before?.promos === null) delete p.promos
        else if (p.promos) p.promos = p.promos.filter((x) => x.code !== 'OATWEEK')
      }),
  }),
  fault({
    id: 'consumer-stopped',
    ticket: {
      no: 'INC0041010',
      priority: 'P2',
      reporter: { name: 'Tom Reilly', role: 'Warehouse shift lead, Dock 01' },
      via: 'Phone call to the service desk',
      subject: 'No new pick lists since lunchtime',
      report: 'Tom from the warehouse. Our pick screens have had nothing new since about lunchtime. The web shop is taking orders, I can see them on the dashboard in the office, but they never reach us. The pickers are standing around. Did something change?',
    },
    look: [{ label: 'MQ, queue order-events (messages in flight)', place: { product: 'MQ' } }, { label: 'Runtime Manager, warehouse-consumer', place: { product: 'Runtime Manager', app: 'warehouse-consumer', tab: 'Dashboard' } }],
    title: 'Orders pile up on the queue',
    symptom: 'Customers can order and get their confirmation, but no order reaches the warehouse. The order events wait on the queue order-events and there are more every minute.',
    tryIt: 'Place an order, then open "After the order" and try to move it on. Look at the queue order-events in MQ.',
    where: 'The depth of the queue order-events in Anypoint MQ, then the app that consumes it in Runtime Manager.',
    hints: [
      'The checkout works and answers at once: the warehouse part happens later, from a queue. Look at the queue, not at the trace of the checkout.',
      'MQ shows messages waiting on order-events and nothing in flight. A queue that only grows has no consumer taking from it.',
      'Which app listens on order-events? Its property queue.name says so. Look at its status in Runtime Manager (Sandbox).',
    ],
    answer: 'warehouse-consumer, the app that takes the order events off the queue order-events and hands them to the warehouse, was stopped. The checkout still published, so the queue grew and nothing was lost. Start warehouse-consumer in Runtime Manager: it works through the backlog in order. In real work, alert on the queue depth and the age of the oldest message, not only on the app status: a consumer can also be running and stuck.',
    place: { product: 'Runtime Manager', app: 'warehouse-consumer', tab: 'Dashboard' },
    inject: (state) => {
      let s = withOpenOrder(state)
      if (appIn(s, CONSUMER)?.status === 'Running') s = inSandbox(s, (x) => stopApp(x, CONSUMER))
      const ids = []
      s = change(s, (x) => {
        const q = x.queues?.find((y) => y.name === EVENTS_QUEUE)
        if (!q) return
        // the events of the open orders, as orders-prc-api publishes them; brightmart-after.js picks them up by this id
        for (const o of (x.shop?.orders ?? []).filter((y) => y.status === 'CONFIRMED' && !y.journey?.pick)) {
          const id = `m-shop-${o.orderId}`
          if (!q.messages.some((m) => m.id === id)) q.messages.push({ id, body: JSON.stringify({ type: 'order.confirmed', orderId: o.orderId, customerId: o.customerId, total: o.total, items: (o.items ?? []).map((i) => ({ sku: i.sku, qty: i.qty })) }), deliveries: 0, t: x.clock })
          ids.push(id)
        }
      })
      return { state: advance(s, 5 * MINUTE), before: { ids } }
    },
    // the consumer runs, and a few minutes later the waiting events are gone from the queue and its dead letter queue
    healed: (state, before) => {
      let s = finishDeploys(state)
      if (appIn(s, CONSUMER)?.status !== 'Running') return false
      s = advance(s, 3 * MINUTE)
      const left = (s.queues ?? []).filter((q) => q.name === EVENTS_QUEUE || q.name === `${EVENTS_QUEUE}-dlq`).flatMap((q) => q.messages)
      return !left.some((m) => (before?.ids ?? []).includes(m.id))
    },
    restore: (state, before) => {
      const s = appIn(state, CONSUMER) && appIn(state, CONSUMER).status !== 'Running' ? inSandbox(state, (x) => finishDeploys(startApp(x, CONSUMER))) : state
      return change(s, (x) => {
        for (const q of x.queues ?? []) q.messages = q.messages.filter((m) => !(before?.ids ?? []).includes(m.id))
      })
    },
  }),
  fault({
    id: 'sap-bad-count',
    ticket: {
      no: 'INC0041011',
      priority: 'P3',
      reporter: { name: 'Grace Moyo', role: 'Store associate, Brightmart Quay Street' },
      via: 'Store support line',
      subject: 'Ground coffee "out of stock" online, but we have it',
      report: 'Customers keep asking why the Brightmart Ground Coffee is "out of stock" on the website and the app. The distribution centre sent us more on Tuesday and I can see bags in the DC stock list from yesterday. Is the website wrong?',
      thread: [{ who: 'Tom Reilly, Warehouse shift lead', text: (b) => `We had a cycle count last night. The counter scanned the empty overflow bin by mistake and booked 0. I recounted the real bin ${binOf(SKU)} this morning: ${b.onHand ?? 'the'} bags are there.` }],
    },
    look: [{ label: 'SAP, stock of H-500 (MMBE)', place: { product: 'SAP' } }, logs('warehouse-sys-api'), { label: 'Operations, Inventory (stock count)', href: OPS('inventory') }],
    title: 'Stock in SAP is wrong after a bad count',
    symptom: 'Brightmart Ground Coffee (H-500) shows "out of stock" in the web shop and on the phone, while the bags are on the shelf of the distribution centre.',
    tryIt: 'Open Ground Coffee in the web shop and try to buy it. Look at the stock the answer gives.',
    account: 'tomas.reyes (Warehouse operator) or lena.dorsey: the roles that can book a stock count',
    where: 'The stock in the answer of the product, then the stock of the material in SAP and the last stock movement in the log of warehouse-sys-api.',
    hints: [
      'There is one stock figure: what SAP has available. The shop and the phone only show it.',
      'warehouse-sys-api logged "WMS stock adjusted sku=H-500 ... reason=Cycle count" with a large minus. A count books the difference between the counted figure and the system figure.',
      'The count was wrong, so book a new count with the real figure from the warehouse (in Operations, Inventory, or on the handheld), or correct the stock in SAP. Do not just add a guess.',
    ],
    answer: (b) =>
      `A cycle count booked 0 for H-500 (the counter scanned the empty overflow bin), so warehouse-sys-api posted the difference to SAP and the available stock dropped to 0: the channels show "out of stock". Book a recount with the real figure, ${b.onHand ?? 'the counted quantity'} bags in bin ${binOf(SKU)}, in Operations, Inventory (or on the handheld). SAP and the shop move by the same amount. In real work, a count that changes the stock by more than a set percentage waits for a second count before it is posted.`,
    place: { product: 'SAP' },
    inject: (state) => {
      let s = state.sap?.materials?.[SKU] ? state : shopCall(state, { type: 'product', sku: SKU }).state
      const onHand = s.sap?.materials?.[SKU]?.unrestricted ?? 0
      const counted = onHand > 0 ? onHand : 6
      if (onHand === 0) s = change(s, (x) => void (x.sap.materials[SKU].unrestricted = counted))
      const r = countStock(s, SKU, 0, 'Cycle count')
      return { state: r.ok ? r.state : change(s, (x) => void (x.sap.materials[SKU].unrestricted = 0)), before: { onHand: counted } }
    },
    healed: (state, before) => state.sap?.materials?.[SKU]?.unrestricted === before?.onHand,
    restore: (state, before) =>
      change(state, (s) => {
        const m = s.sap?.materials?.[SKU]
        if (!m || before?.onHand === undefined) return
        if (s.shop?.stock?.[SKU] !== undefined) s.shop.stock[SKU] = Math.max(0, s.shop.stock[SKU] + before.onHand - m.unrestricted)
        m.unrestricted = before.onHand
      }),
  }),
  fault({
    id: 'client-secret-expired',
    ticket: {
      no: 'INC0041012',
      priority: 'P1',
      reporter: { name: 'Monitoring (Anypoint Monitoring alert)', role: 'Automatic alert, acknowledged by Dana Whitfield' },
      via: 'Alert: web-shop-exp-api 5xx rate above 50% for 5 minutes',
      subject: 'Web shop: every page fails, the app is fine',
      report: 'ALERT web-shop-exp-api (Sandbox) answered 5xx to 100% of requests in the last 5 minutes. Dana: "Confirmed, the whole web shop shows an error page. The mobile app works. No deployment today as far as I know."',
    },
    look: [logs('web-shop-exp-api'), logs('catalog-prc-api'), { label: 'Exchange, My applications (client secrets)', place: { product: 'Exchange', page: 'My applications' } }, { label: 'Inbox of the console', place: { product: 'Inbox' } }, { label: 'Runtime Manager, web-shop-exp-api, Properties', place: { product: 'Runtime Manager', app: 'web-shop-exp-api', tab: 'Settings' } }],
    title: 'The client secret of the web shop API expired',
    symptom: 'The web shop shows an error for every page: products, checkout, tracking. The phone works, and no one deployed anything.',
    tryIt: 'Open a product in the web shop, then the same product on the phone.',
    where: 'The status that the Process APIs answer to web-shop-exp-api (in the trace and the logs), then the client application of web-shop-exp-api and the secret the app sends.',
    hints: [
      'The web shop answers 500, but look one level down in the trace: what do the Process APIs answer to web-shop-exp-api? The phone calls the same Process APIs and is fine.',
      '401 from every Process API, for one caller only: the credentials of web-shop-exp-api are refused. The app has client.id and client.secret properties for these calls.',
      'Check the Inbox of the console and Exchange, My applications: the client secret of the client application web-shop-exp-api is not the one in the properties of the app any more.',
    ],
    answer: 'The client secret of the client application web-shop-exp-api expired and a new one was issued, but the app still sent the old secret in client.secret, so every Process API refused it with 401 and the web shop answered 500. The new secret was stored in the key vault brightmart-kv (web-shop-exp-api-clientsecret-sbx), the master copy. Run the pipeline "Deploy secrets from Key Vault" for web-shop-exp-api (GitHub, Secrets pipeline): it sets the protected property client.secret and restarts the app. In real work, secrets have an expiry alert weeks ahead, and the rotation keeps the old secret valid until every app has the new one.',
    place: { product: 'Runtime Manager', app: 'web-shop-exp-api', tab: 'Settings' },
    prepare: (state) => ({ client: state.clients.find((c) => c.name === WEB.app)?.clientSecret ?? null, app: appIn(state, WEB.app)?.secrets?.['client.secret'] ?? null }),
    inject: (state, before) =>
      change(state, (s) => {
        const c = s.clients.find((x) => x.name === WEB.app)
        if (!c) return
        c.clientSecret = rotated(before.client)
        s.systems?.vaults?.['brightmart-kv']?.secrets[WEB_SECRET]?.versions.push({ id: WEB_VERSION, value: c.clientSecret, created: s.clock, enabled: true, contentType: 'client secret' })
        s.mail.push({
          t: s.clock,
          to: 'you@brightmart.example',
          subject: SECRET_MAIL,
          body: `Hello,\n\nthe client secret of the client application ${WEB.app} reached its expiry date and was rotated. The previous secret is no longer accepted.\n\nThe new secret is shown in Exchange, My applications, ${WEB.app}. Update every application that authenticates with this client ID.\n\nAnypoint Platform`,
          source: 'Anypoint Platform',
        })
      }),
    healed: (state) => works(state, [[WEB, PRODUCT], [WEB, BASKET]]),
    restore: (state, before) => {
      const s = before?.app ? restoreSecret(state, WEB.app, 'client.secret', before.app) : state
      return change(s, (x) => {
        const c = x.clients.find((y) => y.name === WEB.app)
        if (c && before?.client) c.clientSecret = before.client
        const stored = x.systems?.vaults?.['brightmart-kv']?.secrets[WEB_SECRET]
        if (stored) stored.versions = stored.versions.filter((v) => v.id !== WEB_VERSION)
        x.mail = x.mail.filter((m) => m.subject !== SECRET_MAIL)
      })
    },
  }),
  fault({
    id: 'kafka-sink-poison',
    ticket: {
      no: 'INC0041013',
      priority: 'P3',
      reporter: { name: 'Priya Natarajan', role: 'BI analyst, Data team' },
      via: 'Service desk portal',
      subject: 'Online orders missing in Snowflake since this morning',
      report: 'The "online orders today" dashboard is flat since early morning, but the shop is clearly selling. ORDER_EVENTS in BRIGHTMART_DW.RAW has no new rows. The Kafka to Snowflake sink usually lands every order within a minute. Nothing changed on our side.',
    },
    look: [{ label: 'Kafka, consumer group snowflake-orders-sink (lag and events)', place: { product: 'Kafka' } }, { label: 'Snowflake, BRIGHTMART_DW.RAW.ORDER_EVENTS', place: { product: 'Snowflake' } }],
    title: 'A bad record stops the Kafka sink to Snowflake',
    symptom: 'New orders no longer land in Snowflake (BRIGHTMART_DW.RAW.ORDER_EVENTS). The shop works; the data team sees the gap.',
    tryIt: 'In Snowflake, count the rows of BRIGHTMART_DW.RAW.ORDER_EVENTS. In Kafka, look at the consumer group snowflake-orders-sink on orders.v1.',
    where: 'The lag and the events of the consumer group snowflake-orders-sink in Kafka, then the record at the offset where it stopped.',
    hints: [
      'The orders do reach Kafka: the topic orders.v1 has the new records. The sink, the consumer group snowflake-orders-sink, does not move on. Look at its lag per partition.',
      'Read the events of the group: the sink failed on one record and stopped (errors.tolerance=none). Which partition and offset?',
      (b) => `The record at partition ${b.partition ?? '?'}, offset ${b.offset ?? '?'} is not JSON: a CSV line from the store POS bridge. Every retry fails on it. Move the group past that one record (reset the offset of that partition to ${b.offset === undefined ? 'the next offset' : b.offset + 1}), and nothing else.`,
    ],
    answer: (b) =>
      `The store POS bridge wrote one record in CSV (not JSON) to orders.v1, partition ${b.partition ?? '?'}, offset ${b.offset ?? '?'}. The Snowflake sink cannot convert it, and with errors.tolerance=none it stops at that record, so nothing after it reaches Snowflake. Reset the offsets of the group snowflake-orders-sink for partition ${b.partition ?? '?'} to ${b.offset === undefined ? 'the next offset' : b.offset + 1} (only while the group has no members), which skips that one record; the sink then loads the backlog. Do not reset to latest: that skips every good order too. In real work, give the sink a dead letter topic (errors.tolerance=all with errors.deadletterqueue.topic.name), and get the producer fixed or validated with the schema registry.`,
    place: { product: 'Kafka' },
    inject: (state) => sinkInject(state),
    healed: (state, before) => {
      const c = state.kafka?.clusters?.[KAFKA]
      const t = c?.topics?.[TOPIC]
      const g = c?.groups?.[SINK]
      if (!t || !g || before?.partition === undefined) return false
      // where the sink starts reading each partition: its committed offset, or the start of the log when that is later
      const at = (p) => Math.max(g.offsets[TOPIC]?.[p.id] ?? startOf(p), startOf(p))
      return t.partitions.every((p) => (p.id === before.partition ? at(p) === before.offset + 1 : at(p) <= (before.positions?.[p.id] ?? endOf(p))))
    },
    restore: (state) =>
      change(state, (s) => {
        const c = s.kafka?.clusters?.[KAFKA]
        if (c?.groups) delete c.groups[SINK]
        if (s.snowflake?.account) {
          try {
            script(s.snowflake, `DROP TABLE IF EXISTS ${SINK_TABLE}`, s.clock)
          } catch {
            // the table was dropped already
          }
        }
      }),
  }),
  fault({
    id: 'till-offline',
    ticket: {
      no: 'INC0041014',
      priority: 'P2',
      reporter: { name: 'Grace Moyo', role: 'Store associate, Store 014 Harbour Street' },
      via: 'Store support line',
      subject: 'Store 014: till says "sales queued", Z report will not close',
      report: (b) => `Hi, Grace from Store 014. Since this afternoon the till shows "Offline" and every sale says it is kept in the till queue. Customers can still pay, cash and small card payments, so we kept serving. Now I want to do the end of day and the Z report refuses: "${b.ids?.length ?? 'some'} sale(s) are still queued on the till". The supervisor asked me not to force it. What do I do?`,
      thread: [{ who: 'Tom Reilly, Store systems on-call', text: 'The other store (012) is quiet today, no sales to compare. The store server store-ops-prc-api shows as running in Runtime Manager.' }],
    },
    look: [{ label: 'Store till, Store 014 (status bar and queue)', href: '#/pos' }, logs('store-ops-prc-api'), logs('pos-sys-api'), { label: 'Backends (SQL Server brightmart-sql, POS)', place: { product: 'Backends' } }],
    title: 'The till of Store 014 works offline and cannot close',
    symptom: (b) => `The till of Store 014 keeps every sale in its own queue (${b.ids?.length ?? 'several'} waiting) and the Z report refuses to close the day. Sales still work for the customers.`,
    tryIt: 'Open the Store till, sign in for Store 014, and look at the status bar and the queue. Try the end of day (Z report) with the counted cash.',
    where: 'The reason the till gives in its status bar, then the logs of store-ops-prc-api and pos-sys-api, then the system behind pos-sys-api.',
    hints: [
      'The till is "store and forward": it finishes the sale for the customer and keeps it until the store server books it. The status bar of the till says why it cannot reach the server.',
      'store-ops-prc-api is running and logs the sales it receives, but pos-sys-api cannot read the shelf stock. The POS database (SQL Server brightmart-sql, backend posdb) does not answer.',
      'Bring the POS database back on the Backends page. Then send the queue from the till ("Send queue now"), and close the Z report again with the counted cash, without forcing it.',
    ],
    answer: (b) =>
      `The POS database (posdb, SQL Server brightmart-sql behind pos-sys-api) stopped answering, so store-ops-prc-api could not book the sales and the till of Store 014 kept ${b.ids?.length ?? 'them'} sale(s) in its offline queue (${(b.ids ?? []).join(', ')}). The Z report refuses to close while sales are queued, because the reconciliation would show receipts the POS database does not have. Bring posdb back on the Backends page, send the queue from the till (each receipt keeps its number and correlation ID, so nothing is booked twice), and close the Z report: the till and the POS database then agree, and SAP gets the goods issues and the takings. Forcing the close is a supervisor decision that leaves the missing receipts to be reconciled by hand. In real work, alert on the depth of the till queues, not only on the status of the apps: the apps were running all along.`,
    place: { product: 'Backends' },
    prepare: (state) => ({ posdb: state.backends?.posdb ? { ...state.backends.posdb } : null, z: zReportsOf(state, TILL_STORE).length }),
    inject: (state, prev) => {
      let s = setBackend(state, 'posdb', { up: false })
      const ids = []
      for (const [lines, payment] of TILL_SALES) {
        const r = sale(s, { store: TILL_STORE, till: 'T01', cashier: 'Grace Moyo', lines, payment })
        if (!r.ok) continue
        s = r.state
        ids.push(r.receipt.id)
      }
      return { state: s, before: { ...prev, ids } }
    },
    // the queued sales are booked, and a Z report of Store 014 that was not forced has them and agrees with the database
    healed: (state, before) => {
      if (!before?.ids?.length) return false
      if (queueOf(state, TILL_STORE).some((r) => before.ids.includes(r.id) && r.pending.includes('posdb'))) return false
      const z = zReportsOf(state, TILL_STORE).find((x) => before.ids.every((id) => x.receipts.includes(id)))
      return Boolean(z && !z.forced && z.reconciliation?.match)
    },
    restore: (state, before) =>
      change(state, (s) => {
        s.backends = { ...s.backends }
        if (before?.posdb) s.backends.posdb = before.posdb
        else delete s.backends.posdb
        if (s.pos?.receipts) s.pos.receipts = s.pos.receipts.filter((r) => !(before?.ids ?? []).includes(r.id) || r.z !== null)
      }),
  }),
  fault({
    id: 'password-guessing',
    ticket: {
      no: 'INC0041015',
      priority: 'P2',
      reporter: { name: 'ServiceNow (Splunk correlation search)', role: 'Security alert, assigned to Integration Support' },
      via: 'Alert: Splunk "Excessive Failed Logins"',
      subject: (b) => `Possible password guessing on the account of ${b.email ?? 'a customer'}`,
      report: (b) => `Splunk correlation search "Excessive Failed Logins" fired: ${b.failures ?? 'several'} failed sign-ins for ${b.email ?? 'one customer'} in 15 minutes on the shop. The sign-in form has paused the account for 15 minutes. Please investigate and decide what to do with the account.`,
      thread: [{ who: 'Ruth Okafor, Customer Care team lead', text: 'Mara Quinn called us: she has not tried to sign in today, she was at work. She is worried about her points, she is saving them for Christmas.' }],
    },
    look: [{ label: 'Splunk, index=main sourcetype=brightmart:auth', place: { product: 'Splunk' } }, { label: 'ServiceNow, the incident "Possible password guessing"', place: { product: 'ServiceNow' } }, { label: 'Operations, Customers (loyalty account)', href: OPS('customers') }],
    title: 'Someone is guessing a customer\'s password',
    symptom: (b) => `ServiceNow has a security incident: ${b.failures ?? 'several'} failed sign-ins for ${b.email ?? 'a customer'} within 15 minutes. The customer says it was not her.`,
    tryIt: 'Open the incident in ServiceNow. In Splunk, search index=main sourcetype=brightmart:auth and read the failures: which user, which address (src), which reason.',
    account: 'priya.shah (Customer service agent) or lena.dorsey: the roles that can freeze a loyalty account',
    where: 'The failed sign-ins in Splunk (sourcetype brightmart:auth), then the loyalty account of the customer in Operations, then the incident in ServiceNow.',
    hints: [
      (b) => `Search Splunk for sourcetype=brightmart:auth. Compare the src address of the failures for ${b.email ?? 'the customer'} with the addresses the customer normally uses (home broadband ${HOME_IP}, mobile ${MOBILE_IP}).`,
      () => `All the failures come from ${ATTACK_IP}, through the app, and the same address also tried other e-mail addresses ("Unknown user"). That is a password guessing (credential stuffing) attack, not a customer who forgot her password.`,
      'The sign-in lock only pauses the attack. What an attacker wants from a grocery account is the loyalty points. Freeze the loyalty account in Operations, Customers, so no points can be spent, then resolve the ServiceNow incident with a close note that says what you found and did.',
    ],
    answer: (b) =>
      `The failed sign-ins for ${b.email ?? 'the customer'} all came from ${ATTACK_IP}, an address the customer never uses, and the same address tried other e-mail addresses too: credential stuffing. The shop's sign-in form paused the account after ${LOCK_FAILURES} failures, and the SIEM (Splunk, fed by the signin.failed events on brightmart.security.v1) opened the incident. Protect what the attacker is after: freeze the loyalty account in Operations, Customers (loyalty-sys-api logs account.frozen), so the points cannot be spent, and resolve the incident in ServiceNow with a close note (source address, the other accounts tried, the account frozen). Unfreeze it once the customer has a new password. In real work, the identity provider resets the password and can block the address; it is outside the Mule landscape here, which is why the loyalty freeze is the control you have.`,
    place: { product: 'Operations', href: OPS('customers') },
    prepare: (state) => ({ email: CUSTOMER.email, memberId: CUSTOMER.id, frozen: Boolean(members(state).find((m) => m.id === CUSTOMER.id)?.frozen) }),
    inject: (state, prev) => {
      let s = state
      const tries = [
        [CUSTOMER.email, 'Wrong password'],
        ['tess.harlow@mail.example', 'Unknown user'],
        [CUSTOMER.email, 'Wrong password'],
        [CUSTOMER.email, 'Wrong password'],
        ['noel.brandt@mail.example', 'Unknown user'],
        [CUSTOMER.email, 'Wrong password'],
        [CUSTOMER.email, 'Wrong password'],
        [CUSTOMER.email, 'Wrong password'],
      ]
      for (const [email, reason] of tries) s = advance(signInFailed(s, { email, channel: 'mobile', ip: ATTACK_IP, reason }).state, MINUTE)
      const failures = tries.filter(([email]) => email === CUSTOMER.email).length
      return { state: s, before: { ...prev, failures, incident: s.eventBus?.incidents?.[`signin:${CUSTOMER.email}`] ?? null } }
    },
    // the loyalty account is frozen and the security incident is resolved or closed
    healed: (state, before) => {
      if (!before?.incident) return false
      const frozen = Boolean(members(state).find((m) => m.id === before.memberId)?.frozen)
      const rec = state.servicenow?.tables?.incident?.find((r) => r.number === before.incident)
      return frozen && ['6', '7'].includes(String(rec?.state))
    },
    restore: (state, before) => {
      let s = state
      if (before && Boolean(members(s).find((m) => m.id === before.memberId)?.frozen) !== before.frozen) s = toggleFreeze(s, before.memberId).state
      return change(s, (x) => {
        // the attempts go, so the sign-in form of the customer is not locked
        if (x.eventBus?.events) x.eventBus.events = x.eventBus.events.filter((e) => !(e.type === 'signin.failed' && e.payload?.ip === ATTACK_IP))
        const rec = x.servicenow?.tables?.incident?.find((r) => r.number === before?.incident)
        if (rec && !['6', '7'].includes(String(rec.state))) Object.assign(rec, { state: '7', close_code: 'No resolution provided', close_notes: 'Ticket withdrawn in the practice desk.' })
        if (x.eventBus?.incidents && before?.email) delete x.eventBus.incidents[`signin:${before.email}`]
      })
    },
  }),
  fault({
    id: 'case-unassigned',
    ticket: {
      no: 'INC0041016',
      priority: 'P3',
      reporter: { name: 'Ruth Okafor', role: 'Customer Care team lead' },
      via: 'Teams message to the service desk',
      subject: (b) => `Gold customer's case ${b.caseId ?? ''} breached its SLA, nobody picked it up`,
      report: (b) => `The SLA board in Operations shows case ${b.caseId ?? ''} of Mara Quinn (Gold) in red: first response breached. It came in by e-mail more than an hour ago and is still Unassigned in the queue. Gold customers have Premium support, half the normal targets. Can someone take it, answer her and close it properly? She has written to us twice this month already.`,
    },
    look: (b) => [{ label: `Operations, Cases, ${b.caseId ?? ''}`, href: OPS('cases') }, { label: 'Customer mail of Mara Quinn', href: '#/mail' }, { label: 'Mail server (service@brightmart.example)', place: { product: 'Mail server' } }],
    title: 'A Gold customer\'s case sits unassigned past its SLA',
    symptom: (b) => `Case ${b.caseId ?? ''} (High, Premium support) has no owner and no reply. Its first response milestone is breached and the resolution clock keeps running.`,
    tryIt: 'Open Operations, Cases. Filter on the cases that breach, open the case and look at its SLA milestones, owner and conversation.',
    account: 'priya.shah (Customer service agent)',
    where: 'The case in Operations, Cases: owner, milestones, the customer 360 (tier and orders), then the reply and the resolution.',
    hints: [
      'A case in the queue has no owner, so no agent sees it in "My cases". Gold and Platinum customers get Premium support: the targets of the priority are halved.',
      (b) => `Assign ${b.caseId ?? 'the case'} to yourself (or a colleague), then answer the customer: the template "Where is my order" fills in the order and the tracking number. The first response is met when the mail leaves through the mail server.`,
      'Then resolve the case with a resolution reason. A case resolved without a reply has no first response: that does not count as handled.',
    ],
    answer: (b) =>
      `Case ${b.caseId ?? ''} of Mara Quinn (Gold, Premium support: first response within 1 hour at High) came in by e-mail and stayed in the Customer service queue with no owner, so no agent worked it and the first response milestone breached. Assign it, reply to the customer (the reply goes as real mail from service@brightmart.example through the practice mail server and is mirrored to the Salesforce Case), and resolve it with a reason. The breach stays on the record as Missed: an SLA report should show it. In real work, a queue has an assignment rule (round robin or skills) and an alert when a Premium case is unassigned for a quarter of its target.`,
    place: { product: 'Operations', href: OPS('cases') },
    inject: (state) => {
      const s = withOpenOrder(state)
      const order = openOrders(s).at(-1)
      const r = openCase(s, { subject: `Order ${order?.orderId ?? ''} has not arrived`, description: `Hello, I ordered ${order?.orderId ?? 'my shopping'} and paid for delivery, but it has not arrived and the tracking has not moved. I need it for the weekend. Mara Quinn`, customerId: CUSTOMER.id, orderId: order?.orderId ?? null, category: 'Late delivery', channel: 'Email', priority: 'High' })
      if (!r.ok) return { state: s, before: { caseId: null } }
      const id = r.case.id
      // it came in 75 minutes ago and nobody touched it
      const aged = change(r.state, (x) => {
        const c = caseOf(x, id)
        const at = x.clock - CASE_AGE
        Object.assign(c, { createdAt: at, updatedAt: at })
        for (const m of c.messages) m.t = at
        for (const h of c.history) h.t = at
      })
      return { state: aged, before: { caseId: id } }
    },
    // the case has an owner, a reply the mail server sent, and is resolved or closed
    healed: (state, before) => {
      const c = before?.caseId && caseOf(state, before.caseId)
      if (!c) return false
      const replied = c.firstResponseAt !== null && c.firstResponseAt !== undefined && c.messages.some((m) => m.dir === 'out' && m.delivery === 'sent')
      return Boolean(c.owner && replied && ['Resolved', 'Closed'].includes(c.status))
    },
    restore: (state, before) =>
      change(state, (s) => {
        const c = before?.caseId && caseOf(s, before.caseId)
        if (!c) return
        s.serviceCases.cases = s.serviceCases.cases.filter((x) => x.id !== c.id)
        const org = s.salesforce?.orgs?.[ENV]
        if (c.sf?.id && org?.records?.Case) org.records.Case = org.records.Case.filter((x) => x.Id !== c.sf.id)
      }),
  }),
  fault({
    id: 'retention-lost-orders',
    ticket: {
      no: 'INC0041017',
      priority: 'P3',
      reporter: { name: 'Priya Natarajan', role: 'BI analyst, Data team' },
      via: 'Service desk portal',
      subject: 'Orders missing in the reporting database since the maintenance',
      report: (b) => `The daily sales report on the reporting database (dbo.order_events on brightmart-sql) is missing orders. Order management has ${b.orderIds?.join(' and ') ?? 'them'}, the customers got their confirmation, but the report has no "order.placed" row for them. ServiceNow also has an incident saying "Data loss". Finance closes the month on this report, so we need every order in it.`,
      thread: [{ who: 'Kafka platform team', text: 'FYI: during the disk clean-up this morning we lowered retention.ms of brightmart.orders.v1 to 15 minutes. That should be plenty for consumers that are running.' }],
    },
    look: [{ label: 'Kafka, consumer group reporting-cdc-sink and topic brightmart.orders.v1 (config)', place: { product: 'Kafka' } }, { label: 'Runtime Manager, orders-nightly-load', place: { product: 'Runtime Manager', app: 'orders-nightly-load', tab: 'Dashboard' } }, { label: 'ServiceNow, the "Data loss" incident', place: { product: 'ServiceNow' } }, { label: 'Databases, brightmart-sql (dbo.order_events)', place: { product: 'Databases', server: 'brightmart-sql' } }, { label: 'Operations, Orders (the system of record)', href: OPS('orders') }],
    title: 'Retention deleted orders before a stopped consumer read them',
    symptom: (b) => `The reporting copy (SQL Server brightmart-sql, dbo.order_events) has no order.placed row for ${b.orderIds?.join(', ') ?? 'some orders'}. The orders exist in order management and in Salesforce.`,
    tryIt: 'Query dbo.order_events on brightmart-sql in Databases. Then look at the consumer group reporting-cdc-sink on brightmart.orders.v1 in Kafka, and at "Where this went" of one of the orders in Operations.',
    where: 'The copies of the order events ("Where this went"), the consumer group reporting-cdc-sink and its app, the config of the topic brightmart.orders.v1, and the "Data loss" incident.',
    hints: [
      'Each subscriber of brightmart.orders.v1 has its own consumer group. Salesforce got the orders, the reporting database did not: the problem is the reporting consumer, not the producer.',
      (b) => `The consumer of reporting-cdc-sink is orders-nightly-load, and it is stopped. While it was stopped, retention.ms of the topic (15 minutes) deleted the records of ${b.orderIds?.join(', ') ?? 'the orders'}: their copies say "Lost (deleted by topic retention)". Starting the app reads on from the committed offset, so the lost records never come back.`,
      (b) => `Start orders-nightly-load, and put retention.ms of brightmart.orders.v1 back to 7 days (604800000). Then replay from the system of record: for each lost order, insert its order.placed row into dbo.order_events on brightmart-sql (columns event_id, event_type, order_id, customer_id, status, amount, occurred_at, correlation_id), with the figures from Operations, Orders: ${(b.orders ?? []).map((o) => `${o.orderId} ${o.customerId} EUR ${o.total}`).join('; ')}.`,
    ],
    answer: (b) =>
      `orders-nightly-load, the consumer of the groups reporting-cdc-sink (SQL Server) and snowflake-sink (Snowflake), was stopped, and retention.ms of brightmart.orders.v1 had been lowered to 15 minutes. Kafka deletes by time whether or not a group has read a record, so the order.placed records of ${b.orderIds?.join(', ') ?? 'the orders'} were gone before the consumer came back: their copies are "lost", the group's offset moved on, and ServiceNow got a Data loss incident. Restarting the consumer cannot bring them back. Start orders-nightly-load, restore retention.ms (7 days), and replay the missing orders from the system of record (order management) into dbo.order_events; the Snowflake copy needs the same. In real work, retention is sized to the longest outage a consumer may have (days, not minutes), consumer lag is alerted on in minutes, and a reconciliation job compares the reporting copy with the system of record.`,
    place: { product: 'Databases', server: 'brightmart-sql' },
    prepare: (state) => ({ retention: state.kafka?.clusters?.[bus.CLUSTER]?.topics?.[ORDERS_TOPIC]?.config?.['retention.ms'] ?? null, consumer: appIn(state, REPORTING_APP)?.status ?? null }),
    inject: (state, prev) => {
      let s = appIn(state, REPORTING_APP)?.status === 'Running' ? inSandbox(state, (x) => stopApp(x, REPORTING_APP)) : state
      const r = setTopicConfig(s, bus.CLUSTER, ORDERS_TOPIC, 'retention.ms', String(RETENTION_MS))
      s = r.state ?? s
      const placed = []
      for (const items of [[{ sku: 'H-100', qty: 2 }], [{ sku: 'H-400', qty: 3 }]]) {
        const c = shopCall(s, { type: 'checkout', items })
        s = advance(c.state, MINUTE)
        if (c.ok && c.data?.orderId) placed.push(c.data.orderId)
      }
      // the consumer stays down for longer than the topic keeps its records
      s = advance(s, RETENTION_MS + 5 * MINUTE)
      const lost = placed.filter((id) => (eventsFor(s, { orderId: id }) ?? []).some((e) => e.type === 'order.placed' && e.copies.some((c) => c.sub === 'reporting' && c.status === 'lost')))
      const orders = lost.map((id) => orderOf(s, id)).filter(Boolean).map((o) => ({ orderId: o.orderId, customerId: o.customerId ?? CUSTOMER.id, total: o.total }))
      return { state: s, before: { ...prev, orderIds: lost, orders } }
    },
    // the consumer runs again and the reporting copy has an order.placed row for every lost order
    healed: (state, before) => {
      if (!before?.orderIds?.length || appIn(state, REPORTING_APP)?.status !== 'Running') return false
      const rows = sqlRows(state, 'dbo.order_events')
      return before.orderIds.every((id) => rows.some((r) => r.order_id === id && r.event_type === 'order.placed'))
    },
    restore: (state, before) => {
      let s = before?.consumer === 'Running' && appIn(state, REPORTING_APP)?.status !== 'Running' ? inSandbox(state, (x) => finishDeploys(startApp(x, REPORTING_APP))) : state
      if (s.kafka?.clusters?.[bus.CLUSTER]?.topics?.[ORDERS_TOPIC]) s = setTopicConfig(s, bus.CLUSTER, ORDERS_TOPIC, 'retention.ms', before?.retention ?? DEFAULT_RETENTION).state ?? s
      return s
    },
  }),
  fault({
    id: 'no-order-mails',
    ticket: {
      no: 'INC0041018',
      priority: 'P2',
      reporter: { name: 'Ruth Okafor', role: 'Customer Care team lead' },
      via: 'Customer Care queue',
      subject: 'Customers get no mails from us: no confirmation, no "on its way"',
      report: (b) => `Since about an hour ago customers call because they get no mails from Brightmart. Mara Quinn ordered ${b.orderId ?? 'this morning'}, paid, the app shows it as in transit, but her mailbox has nothing: no order confirmation, no "your order is on its way". The checkout itself works fine. Can you check, and make sure the customers get their mails?`,
    },
    look: [{ label: 'Customer mail of Mara Quinn', href: '#/mail' }, logs('notifications-sys-api'), { label: 'Operations, Monitoring (systems and dead letters)', href: OPS('monitoring') }, { label: 'Mail server (status, log)', place: { product: 'Mail server' } }],
    title: 'The mail server is down and the customer mails ended in the dead letters',
    symptom: (b) => `Orders go through, but no customer gets a mail: the confirmation and the "on its way" mail of ${b.orderId ?? 'the order'} never arrived.`,
    tryIt: 'Open the customer webmail (Customer mail) of Mara Quinn and look for her latest order. Then look at Operations, Monitoring: the systems and the dead letters.',
    account: 'lena.dorsey (Operations administrator): only that role opens Monitoring',
    where: 'The log of notifications-sys-api, which sends the customer mail over SMTP, the Mail server of the console, and the dead letters in Monitoring.',
    hints: [
      'The checkout answers 201: the mail is a side effect and never fails the order. What did notifications-sys-api do with the mail? Read its log.',
      'notifications-sys-api logs an ERROR with the correlation ID: the mail was not sent, "Could not connect to SMTP host: mail.brightmart.lab, port: 587 ... Connection refused", and it was kept in the outbox. From there it went on the bus (notification.queued) to the consumer Customer notifications (mail), which tried it every minute. After 10 attempts it moved to the dead letters, with an incident.',
      'Start the Mail server again (Mail server, settings: the server is up). A dead letter does not come back by itself: in Operations, Monitoring, Dead letters, replay Customer notifications (mail). Then check that each mail of the order reached Mara Quinn once.',
    ],
    answer: (b) =>
      `The practice mail server (mail.brightmart.lab, Postfix on 587) was stopped. notifications-sys-api could not connect, logged the error with the correlation ID and kept each mail in its outbox. The orders were not failed for it: a mail is a side effect. The waiting mails went on the bus to the customer-notifications consumer, which tried each one every lab minute; after 10 attempts they moved to the dead letters and an incident was raised, next to the alert that the mail server is down. Start the mail server, then replay the dead letters of Customer notifications (mail) in Monitoring: the confirmation and the "on its way" mail of ${b.orderId ?? 'the order'} arrive, once each. A mail that waited fewer than 10 attempts goes out by itself once the server is back. In real work the mail server has its own monitor, the dead letters are watched, and replaying them is part of closing the outage.`,
    place: { product: 'Mail server' },
    prepare: (state) => ({ up: state.mailServer?.up !== false }),
    inject: (state, prev) => {
      let s = setMailServer(state, { up: false })
      const c = shopCall(s, { type: 'checkout', items: [{ sku: 'H-100', qty: 1 }] })
      s = advance(c.state, MINUTE)
      const orderId = c.ok ? c.data?.orderId : null
      // the order goes on to the carrier and past the "on its way" mail
      for (let i = 0; orderId && i < 6; i++) {
        const next = nextStage(s, orderId)
        if (!next.event || next.event.blocked) break
        s = next.state
        if (next.event.stage === 'mail') break
      }
      // the outage lasts: the waiting mails use up their attempts and move to the dead letters
      s = advance(s, 20 * MINUTE)
      return { state: s, before: { ...prev, orderId, at: s.clock } }
    },
    // The mail server runs and each mail of the order reached the customer, once: the dead letters were replayed (or the
    // mails went out by themselves, when the server came back before their attempts ran out).
    healed: (state, before) => {
      if (!before?.orderId || state.mailServer?.up === false) return false
      const mails = (inboxOf(state, CUSTOMER.email) ?? []).filter((m) => String(m.subject).includes(`order ${before.orderId} `))
      const once = (re) => mails.filter((m) => re.test(String(m.subject))).length === 1
      return once(/ is confirmed/) && once(/ is on its way/)
    },
    restore: (state, before) => (before?.up === false || state.mailServer?.up !== false ? state : setMailServer(state, { up: true })),
  }),
  fault({
    id: 'pim-token-rotated',
    ticket: {
      no: 'INC0041019',
      priority: 'P2',
      reporter: { name: 'Lena Dorsey', role: 'Integration lead' },
      via: 'Service desk portal',
      subject: 'Product pages fail since the PIM token rotation',
      report: 'The PIM vendor rotated our test token this morning, as planned. The security team has already stored the new one in Key Vault. Since then product pages in the Sandbox web shop show an error. Please get the new token into the applications the proper way, and do not type it anywhere.',
    },
    look: [logs('products-sys-api'), { label: 'Key vault brightmart-kv', place: { product: 'Azure Key Vault' } }, { label: 'GitHub, Secrets pipeline', place: { product: 'GitHub', page: 'Secrets' } }],
    title: 'A rotated token is in the vault, not in the apps',
    symptom: 'Product pages fail in the web shop. The new token is already in the key vault.',
    tryIt: 'In the web shop, open the product.',
    where: 'The logs of products-sys-api, then the secret in the key vault and the status column of the Secrets pipeline.',
    hints: [
      'Follow the failed product call down the layers. What does the PIM answer?',
      '401: the PIM no longer accepts the old token. The vault has a newer version of pim-token-sbx, but a running app keeps the properties it was deployed with.',
      'Open GitHub, Secrets pipeline. Which applications show "out of date"? More than one uses this token.',
    ],
    answer: 'The vendor rotated the token and the new version was stored in brightmart-kv (pim-token-sbx), but products-sys-api and products-sys-api-v1 still ran with the old one, so the PIM answered 401. A new version in the vault reaches an app only when it is deployed again: run "Deploy secrets from Key Vault" for the Sandbox (GitHub, Secrets pipeline). In real work, a rotation is one step in the vault and one pipeline run, with an overlap where both tokens work.',
    place: { product: 'GitHub', page: 'Secrets' },
    prepare: (state) => ({ keys: state.backends?.pim?.keys ?? null, apps: PIM_APPS.map((n) => appIn(state, n)?.secrets['pim.token']) }),
    inject: (state) =>
      change(setBackend(state, 'pim', { keys: { Sandbox: PIM_NEW } }), (s) => {
        s.systems?.vaults?.['brightmart-kv']?.secrets[PIM_SECRET]?.versions.push({ id: PIM_VERSION, value: PIM_NEW, created: s.clock, enabled: true, contentType: 'API key' })
        s.mail.push({ t: s.clock, to: 'you@brightmart.example', subject: PIM_MAIL, body: 'Hello,\n\nwe rotated the API token of your test environment. The old token is no longer accepted. Your security team has stored the new one in the key vault brightmart-kv as pim-token-sbx.\n\nThe PIM team', source: 'PIM vendor' })
      }),
    // the product page works, and both apps hold what the vault holds today
    healed: (state) => {
      const current = state.systems?.vaults?.['brightmart-kv']?.secrets[PIM_SECRET]?.versions.at(-1)
      return Boolean(current?.enabled) && PIM_APPS.every((n) => appIn(state, n)?.secrets['pim.token'] === current.value) && works(state, [[WEB, PRODUCT]])
    },
    restore: (state, before) => {
      let s = change(state, (x) => {
        if (x.backends?.pim) {
          if (before?.keys) x.backends.pim.keys = before.keys
          else delete x.backends.pim.keys
        }
        const stored = x.systems?.vaults?.['brightmart-kv']?.secrets[PIM_SECRET]
        if (stored) stored.versions = stored.versions.filter((v) => v.value !== PIM_NEW)
        x.mail = x.mail.filter((m) => m.subject !== PIM_MAIL)
      })
      PIM_APPS.forEach((n, i) => {
        if (before?.apps?.[i]) s = restoreSecret(s, n, 'pim.token', before.apps[i])
      })
      return s
    },
  }),
  // ---------- more tickets: one application stopped, a contract revoked, a limit set on the phone ----------
  stoppedApp({
    id: 'catalog-app-stopped',
    no: 'INC0041020',
    priority: 'P2',
    reporter: { name: 'Hannah Becker', role: 'Merchandising manager' },
    via: 'Chat message to the service desk',
    subject: 'Product pages are empty on the shop and in the app',
    report: 'Hi, I am checking the new autumn range and every product page says "something went wrong", on the website and in the app. The order status page is fine and I could pay for a test basket an hour ago. It is only the product pages.',
    app: 'catalog-prc-api',
    title: 'Product pages do not load',
    symptom: 'Products do not open on the web or on the phone. Tracking an order still works, and so does paying.',
    tryIt: 'Open the product in the web shop, then on the phone. Then track an order.',
    where: 'The failed call in the trace: the last app it reached. Then that app in Runtime Manager.',
    hints: [
      'Order tracking works, so the Experience APIs and the gateway are fine. What do only the product pages call?',
      'Follow the failed product call in "Behind the screen" down the layers. Which Process API does it reach last?',
      'Open Runtime Manager (Sandbox) and look at the status of catalog-prc-api.',
    ],
    answer: 'catalog-prc-api was stopped in Sandbox, so every call for a product got "service unavailable", on both channels. Start it in Runtime Manager. In real work, find out who stopped it (the audit log) and set an alert on a stopped application.',
    calls: [[WEB, PRODUCT], [PHONE, PRODUCT]],
  }),
  stoppedApp({
    id: 'tracking-app-stopped',
    no: 'INC0041021',
    priority: 'P2',
    reporter: { name: 'Priyanka Shah', role: 'Customer Care agent' },
    via: 'Customer Care queue',
    subject: '"Where is my order" shows an error for everybody',
    report: 'Since lunch every customer who opens order tracking gets an error, in the app and on the web. Browsing works and I placed a test order with no problem. Only tracking is broken, and it is most of our calls today.',
    app: 'shipments-prc-api',
    title: 'Order tracking fails for everyone',
    symptom: 'Order tracking shows an error on the web and on the phone. Browsing and paying work.',
    tryIt: 'Track an order on the phone, then in the web shop. Then open the product.',
    where: 'The failed tracking call in the trace, down to the last app it reached, then that app in Runtime Manager.',
    hints: [
      'Only tracking fails. Open "Behind the screen" on a tracking call and go to the failure.',
      'Tracking needs the parcel and the order. Which Process API gives the parcel status?',
      'Look at the status of shipments-prc-api in Runtime Manager (Sandbox).',
    ],
    answer: 'shipments-prc-api was stopped in Sandbox, so tracking got "service unavailable" on both channels while products and checkout kept working. Start it in Runtime Manager. In real work, find out who stopped it and add an alert for a stopped application.',
    calls: [[WEB, TRACKING], [PHONE, TRACKING]],
  }),
  stoppedApp({
    id: 'orders-app-stopped',
    no: 'INC0041022',
    priority: 'P1',
    reporter: { name: 'Dana Whitfield', role: 'E-commerce duty manager' },
    via: 'Phone call to the service desk',
    subject: 'Checkout fails, but the shop looks fine',
    report: 'Dana here. People can browse and track, and the payment page loads. The moment they press "Place order" they get an error. We have lost a lot of orders in the last quarter of an hour. P1 please.',
    app: 'orders-prc-api',
    title: 'Placing an order fails',
    symptom: 'Browsing and tracking work. Pressing "Place order" ends in an error, with status 503.',
    tryIt: 'In the web shop, open the product (it works). Then pay.',
    where: 'The failed checkout in the trace, then the logs and the status of the app where it stops.',
    hints: [
      'The status is 503, not 401 or 402: something did not answer at all. Read the checkout in "Behind the screen".',
      'The checkout is orchestrated by one Process API, which is the first app that cannot be reached. Which one?',
      'Open Runtime Manager (Sandbox) and look at the status of orders-prc-api.',
    ],
    answer: 'orders-prc-api, which coordinates the checkout, was stopped in Sandbox, so placing an order got "service unavailable". Start it in Runtime Manager. In real work, an alert on the status of the checkout path tells you before the customers do.',
    calls: [[WEB, CHECKOUT]],
  }),
  stoppedApp({
    id: 'warehouse-app-stopped',
    no: 'INC0041023',
    priority: 'P2',
    reporter: { name: 'Tom Reilly', role: 'Warehouse shift lead' },
    via: 'E-mail to the service desk',
    subject: 'Orders fail when stock is reserved',
    report: 'Customers say the shop accepts their basket and then fails at the last step, but the product pages show stock. Our own warehouse screens still work. It started after the night maintenance window.',
    app: 'warehouse-sys-api',
    title: 'The order fails at the stock reservation',
    symptom: 'Products open and tracking works. Placing an order fails with 503 after the basket is accepted.',
    tryIt: 'In the web shop, open the product, then pay.',
    where: 'The trace of the failed checkout: which call is the last one that got no answer. Then Runtime Manager.',
    hints: [
      'The checkout calls several Process and System APIs. Go to the failure and read which one did not answer.',
      'The reservation of the stock is done by a System API of the warehouse, not by the stock overview.',
      'Open Runtime Manager (Sandbox) and look at the status of warehouse-sys-api.',
    ],
    answer: 'warehouse-sys-api, which reserves the stock, was stopped in Sandbox, so the checkout failed at the reservation with 503. Start it in Runtime Manager. In real work, check what the maintenance window changed and add a check of the application status to the release steps.',
    calls: [[WEB, CHECKOUT]],
  }),
  fault({
    id: 'web-contract-revoked',
    ticket: {
      no: 'INC0041024',
      priority: 'P2',
      reporter: { name: 'Owen Price', role: 'Customer (by e-mail)' },
      via: 'E-mail to help@brightmart.example',
      subject: 'Website will not show me anything, the app is fine',
      report: 'Hello, since this morning your website shows an error on every page I open, even the home page products. My phone with your app works perfectly on the same wifi. I tried two browsers. Owen',
    },
    look: [{ label: 'API Manager, web-shop-exp-api, Contracts', place: { product: 'API Manager', tab: 'Contracts', api: 'self' } }],
    title: 'The web shop is locked out',
    symptom: 'The web shop shows errors for everything. The phone app works.',
    tryIt: 'Open the product in the web shop, then the same product on the phone.',
    where: 'The refused call in the trace and its status code, then who may call the web shop API in API Manager.',
    hints: [
      'The phone works, so the Process and System APIs are healthy. Look at the status code of the refused web call.',
      'The call is refused at the gateway, before the application sees it, and the shop did not change its credentials.',
      'Open API Manager, web-shop-exp-api (Sandbox), Contracts. Check the status of the contract of Brightmart Web Shop.',
    ],
    answer: 'The contract of the client application Brightmart Web Shop was revoked on web-shop-exp-api, so its credentials were no longer accepted. Restore the contract in API Manager, Contracts. In real work, check who calls an API before you revoke a contract.',
    place: { product: 'API Manager', tab: 'Contracts' },
    apiOf: webApi,
    inject: (state) => change(inSandbox(state, (s) => setContract(s, webApi(s).id, WEB.client, { status: 'revoked' })), (s) => void delete s.gateways[webApi(s).id]),
    healed: (state) => works(state, [[WEB, PRODUCT], [WEB, CHECKOUT]]),
    restore: (state) => inSandbox(state, (s) => setContract(s, webApi(s).id, WEB.client, { status: 'approved' })),
  }),
  fault({
    id: 'phone-rate-limit',
    ticket: {
      no: 'INC0041025',
      priority: 'P3',
      reporter: { name: 'Social Care', role: 'Customer (app store review)' },
      via: 'App store review',
      subject: 'App works for one tap, then nothing',
      report: '2 stars. "Open the app, first screen loads, tap anything and it fails. Close and reopen, same. The website is fine. Brightmart please fix your app."',
    },
    look: [{ label: 'API Manager, mobile-app-exp-api, Policies', place: { product: 'API Manager', tab: 'Policies', api: 'self' } }],
    title: 'The app works once, then stops',
    symptom: 'The first call of the phone app works. After it, every call fails. The web shop is fine.',
    tryIt: 'On the phone, open the product, then track an order.',
    where: 'The status code of the refused call, then the policies of the phone API in API Manager.',
    hints: [
      'Read the status code in the trace. No Process or System API was called.',
      '429 means "too many requests": the gateway of mobile-app-exp-api refused the call.',
      'Open API Manager, mobile-app-exp-api (Sandbox), Policies. Which policy was added, and what is its limit?',
    ],
    answer: 'A Rate Limiting policy on mobile-app-exp-api allowed 1 request per hour for all callers together, so the app got 429. Remove the policy, or raise the limit to what the app really needs. In real work, size a limit from the measured traffic.',
    place: { product: 'API Manager', tab: 'Policies' },
    apiOf: phoneApi,
    inject: (state) =>
      change(
        inSandbox(state, (s) => applyPolicy(s, phoneApi(s).id, 'rate-limit', { requests: 1, periodMs: 3600000 })),
        (s) => {
          phoneApi(s).policies.at(-1).id = PHONE_LIMIT_ID
          delete s.gateways[phoneApi(s).id]
        },
      ),
    healed: (state) => works(state, Array.from({ length: 8 }, () => [PHONE, PRODUCT])),
    restore: (state) =>
      change(state, (s) => {
        const api = phoneApi(s)
        api.policies = api.policies.filter((p) => p.id !== PHONE_LIMIT_ID)
        delete s.gateways[api.id]
      }),
  }),
]

const CONSUMER = 'warehouse-consumer'
// the till ticket: Store 014, three sales the till keeps offline
const TILL_STORE = 'S-14'
const TILL_SALES = [
  [[{ sku: 'H-100', qty: 2 }, { sku: 'H-400', qty: 1 }], { method: 'cash', tendered: 20 }],
  [[{ sku: 'H-500', qty: 1 }], { method: 'card' }],
  [[{ sku: 'H-401', qty: 3 }], { method: 'cash', tendered: 10 }],
]
// the password guessing ticket: where the customer signs in from (customer.js), and the address of the attack
const HOME_IP = '198.51.100.23'
const MOBILE_IP = '203.0.113.58'
const ATTACK_IP = '192.0.2.77'
const LOCK_FAILURES = 5
// the case ticket: the case came in this long ago (High, Premium support: first response within 1 hour)
const CASE_AGE = 75 * MINUTE
// the retention ticket
const ORDERS_TOPIC = bus.TOPICS?.orders ?? 'brightmart.orders.v1'
const REPORTING_APP = 'orders-nightly-load'
const RETENTION_MS = 15 * MINUTE
const DEFAULT_RETENTION = '604800000'
const sqlRows = (state, key) => tableOf(state, 'brightmart-sql', key)?.rows ?? []
// the mail ticket: what the customer's mailbox holds
const inboxOf = (state, address) => state.mailServer?.accounts?.[address]?.folders?.INBOX ?? []
const EVENTS_QUEUE = 'order-events'
const SKU = 'H-500'
const SECRET_MAIL = 'Client secret expired: web-shop-exp-api'
const WEB_SECRET = 'web-shop-exp-api-clientsecret-sbx'
const WEB_VERSION = 'c4d81e2a9b7f4c36a1e50d9f2b6a8c17'
// the token rotation of the PIM: one vault secret, two apps
const PIM_SECRET = 'pim-token-sbx'
const PIM_APPS = ['products-sys-api', 'products-sys-api-v1']
const PIM_NEW = 'pim-sbx-2027'
const PIM_VERSION = 'e91b47d05c2a4f8bb36a7d1c58f0a924'
const PIM_MAIL = 'Your API token for the test environment was rotated'
// the next secret: the old one with a new suffix
function rotated(old) {
  const [, stem, n] = String(old ?? 'secret').match(/^(.*?)(?:-r(\d+))?$/)
  return `${stem}-r${Number(n ?? 1) + 1}`
}
const KAFKA = 'brightmart-events'
const TOPIC = 'orders.v1'
const SINK = 'snowflake-orders-sink'
const SINK_TABLE = 'BRIGHTMART_DW.RAW.ORDER_EVENTS'
const sq = (v) => `'${String(v ?? '').replace(/'/g, "''")}'`
const jsonOf = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// The Snowflake sink of orders.v1 (the Snowflake connector for Kafka, which runs in Kafka Connect, not in Mule): the
// group snowflake-orders-sink has loaded everything so far into ORDER_EVENTS. Then the store POS bridge writes one CSV
// record, the shop orders follow, and the sink stops at the bad record.
function sinkInject(state) {
  const filled = upgradeSnowflake(state)
  let s = deepClone(filled)
  const c = s.kafka?.clusters?.[KAFKA]
  const t = c?.topics?.[TOPIC]
  if (!t) return { state, before: {} }
  const loaded = t.partitions.flatMap((p) => p.messages.map((m) => ({ ...jsonOf(m.value), partition: p.id, offset: m.offset }))).filter((x) => x.orderId)
  script(
    s.snowflake,
    [`CREATE TABLE IF NOT EXISTS ${SINK_TABLE} (ORDER_ID VARCHAR(20), CUSTOMER_ID VARCHAR(20), TOTAL NUMBER(10,2), KAFKA_PARTITION NUMBER(3,0), KAFKA_OFFSET NUMBER(10,0))`, ...(loaded.length ? [`INSERT INTO ${SINK_TABLE} (ORDER_ID, CUSTOMER_ID, TOTAL, KAFKA_PARTITION, KAFKA_OFFSET) VALUES ${loaded.map((x) => `(${sq(x.orderId)}, ${sq(x.customerId)}, ${Number(x.total) || 0}, ${x.partition}, ${x.offset})`).join(', ')}`] : [])].join(';\n'),
    s.clock,
  )
  c.groups[SINK] = { members: [], offsets: { [TOPIC]: Object.fromEntries(t.partitions.map((p) => [p.id, endOf(p)])) }, positions: {}, topics: [TOPIC], state: 'Empty', generation: 6, history: [{ t: s.clock - DAY, generation: 6, why: 'Member connector-consumer-snowflake-orders-sink-0 joined. The sink loads orders.v1 into Snowflake.' }] }
  // the bad record: a CSV line from the store POS bridge
  const bad = produceMessage(s, KAFKA, TOPIC, { key: 'POS-S101-7781', value: 'POS-S101-7781;2026-12-10;C-12;7.45;EUR', headers: { source: 'store-pos-bridge', 'content-type': 'text/csv' } })
  if (!bad.ok) return { state, before: {} }
  s = advance(bad.state, MINUTE)
  // the orders of the shop follow, as orders-prc-api publishes them
  for (const o of s.shop?.orders ?? []) {
    const r = produceMessage(s, KAFKA, TOPIC, { key: o.orderId, value: JSON.stringify({ orderId: o.orderId, customerId: o.customerId ?? 'C-7', total: o.total, currency: 'EUR' }), headers: { source: 'orders-prc-api', 'content-type': 'application/json' } })
    if (r.ok) s = r.state
  }
  s = change(s, (x) => {
    const g = x.kafka.clusters[KAFKA].groups[SINK]
    g.offsets[TOPIC][bad.partition] = bad.offset
    g.history.push(
      { t: x.clock, generation: 6, why: `Task snowflake-orders-sink-0 failed: org.apache.kafka.connect.errors.DataException: Converting byte[] to Kafka Connect data failed due to serialization error of topic ${TOPIC} partition ${bad.partition} offset ${bad.offset}: Unrecognized token 'POS': was expecting JSON. Tolerance exceeded in error handler (errors.tolerance=none).` },
      { t: x.clock, generation: 6, why: 'The last member left. The group is empty.' },
    )
  })
  const positions = s.kafka.clusters[KAFKA].groups[SINK].offsets[TOPIC]
  return { state: s, before: { partition: bad.partition, offset: bad.offset, positions: { ...positions } } }
}

export const faultById = (id) => FAULTS.find((f) => f.id === id)

// the console page where the fault is fixed, for go(). The ID of an API instance is read from the state.
export const placeOf = (f, state) => (f.apiOf ? { ...f.place, api: f.apiOf(state)?.id } : f.place)
