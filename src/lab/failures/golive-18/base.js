// Production failures in the live Brightmart landscape (go-live part 26): the start state and the names every chapter shares.
//
// The start is the solved state of part 16 (everything live in Production). It is built lazily, so this file needs nothing
// of the internals of golive.lab.js: the first start plays the 16 parts once and keeps a saved copy. On top of it the
// failures of one bad morning are injected with the engine's own functions, and the Brightmart traffic keeps running.
import { advance, appNamed, at, MINUTE } from '../../platform.js'
import { call, change, OPS } from '../../platform-kit.js'
import { newTicketData } from '../../platform-release.js'
import { produceMessage, removeAcl } from '../../platform-kafka.js'
import { putFile, regenerateHostKey } from '../../platform-systems.js'
import { HEADER as STOCK_HEADER } from '../setup-sftp.pkg.js'

export const PRD = 'Production'
export const DAY0 = 19
export const CHANGE = 'CHG0041237'

export const PAY = 'payments-sys-api'
export const PAY_KEY = 'psp.api.key'
export const PAY_OLD = 'psp-prd-2025'
export const PAY_NEW = 'psp-prd-2026'
export const ORD = 'orders-prc-api'
export const WEB = 'web-shop-exp-api'
export const MOBILE = 'mobile-app-exp-api'
export const LOY = 'loyalty-sys-api'
export const LOY_KEY = 'loyalty.url'
export const WMS = 'warehouse-sys-api'
export const WEB_CLIENT = 'Brightmart Web Shop'
export const MOBILE_CLIENT = 'Brightmart Mobile App'
export const LOY_SANDBOX = 'https://loyalty-test.brightmart.lab'
export const LOY_PRD = 'https://loyalty.brightmart.lab'
export const K_CLUSTER = 'brightmart-events-prd'
export const K_TOPIC = 'order-events.v1'
export const K_DLT = 'order-events.v1.DLT'
export const K_GROUP = 'warehouse-orders'
export const K_APP = 'warehouse-events-sys-api'
export const K_USER = 'User:svc-warehouse'
export const PARTNER = 'partner-b2b-exp-api'
export const PARTNER_CLIENT = 'Driftwood Cafes'
export const SFTP_HOST = 'sftp-prd.brightmart.lab'
export const SFTP_APP = 'stock-files-sys-api'
export const STOCK_FILE = 'stock-brightline-20261119.csv'
export const STOCK_PATH = `/partners/brightline/in/${STOCK_FILE}`
export const HOTFIX_TIMEOUT = '1000'
export const WMS_MS = 1800
export const POISON_PARTITION = 2
export const POISON = 'CANCEL|8801|legacy-feed'
export const PROVE_ORDER = 'O-7701'
export const orderBody = (id) => JSON.stringify({ orderId: id, cartId: 'K-55', customerId: 'C-7', payment: 'card', lines: [{ sku: 'H-100', qty: 2 }] })

// the apps the emergency change covers
export const CHANGED = [PAY, ORD, WEB, K_APP, SFTP_APP, PARTNER, MOBILE, LOY, 'customers-prc-api']

// a change of some properties or protected properties of a Production app, the rest stays as it is
export const editApp = (state, name, { props = {}, secrets = {} }) => {
  const a = appNamed(state, name, PRD)
  return change(state, name, { props: { ...a.props, ...props }, secrets: { ...a.secrets, ...secrets } })
}

const saved = (s) => JSON.parse(JSON.stringify(s))
const cut = (list, n) => (Array.isArray(list) ? list.slice(-n) : list)
const each = (obj, fn) => Object.values(obj ?? {}).forEach(fn)

// the next morning: logs, events and calls of the go-live go, configuration and system state stay
function trim(state) {
  const s = saved(state)
  s.seen = {}
  s.lastCalls = []
  s.events = []
  s.links = {}
  s.mail = cut(s.mail, 1)
  for (const a of s.apps) {
    a.logs = []
    delete a.history
  }
  if (s.mailServer) s.mailServer.log = cut(s.mailServer.log, 3)
  each(s.systems?.servers, (x) => (x.log = cut(x.log, 4)))
  each(s.systems?.storage, (x) => (x.log = cut(x.log, 2)))
  each(s.systems?.vaults, (x) => (x.log = cut(x.log, 2)))
  if (s.systems) s.systems.transfers = cut(s.systems.transfers, 2)
  each(s.serviceBus?.namespaces, (x) => (x.requests = cut(x.requests, 2)))
  if (s.snowflake) for (const k of ['queries', 'logins']) s.snowflake[k] = cut(s.snowflake[k], 2)
  each(s.databases?.servers, (x) => (x.errorlog = cut(x.errorlog, 3)))
  each(s.salesforce?.orgs, (o) => {
    o.apiLog = cut(o.apiLog, 3)
    o.loginHistory = cut(o.loginHistory, 3)
  })
  if (s.sap) for (const k of ['gwlog', 'calls', 'requests']) s.sap[k] = cut(s.sap[k], 2)
  if (s.access) s.access.audit = cut(s.access.audit, 2)
  if (s.observability?.splunk) s.observability.splunk.events = []
  if (s.observability) s.observability.traces = []
  for (const k of ['tokenLog', 'audit']) if (s.epic?.[k]) s.epic[k] = cut(s.epic[k], 2)
  for (const k of ['audit', 'tx', 'syslog']) if (s.servicenow?.[k]) s.servicenow[k] = cut(s.servicenow[k], 2)
  if (s.b2b) s.b2b.tx = cut(s.b2b.tx, 2)
  if (s.aws) s.aws.trail = cut(s.aws.trail, 2)
  if (s.hl7) s.hl7.log = cut(s.hl7.log, 2)
  if (s.workday) s.workday.log = cut(s.workday.log, 2)
  if (s.msgraph) s.msgraph.log = cut(s.msgraph.log, 2)
  return s
}

// a change made before the morning, when no gate was in the way
const ungated = (s, fn) => {
  const gate = s.release.gate
  s.release.gate = false
  const out = fn(s)
  out.release.gate = gate
  return out
}

const reports = (t0) => [
  { t: at(DAY0, 4, 20), source: 'Tidewater Pay support', subject: 'Tidewater Pay: the live API key psp-prd-2025 is retired today', body: `Hello Brightmart,\n\nthe live API key ending 2025 of your account is retired today at 06:00 UTC. The new live key is ${PAY_NEW}. Please replace the old key in every integration that signs its requests with it. Requests with the old key are answered 401.\n\nTidewater Pay support` },
  { t: t0 - 18 * MINUTE, source: 'Digital team', subject: 'Customers say the web shop checkout fails', body: 'Since about 06:15 customers who press Place order get "We could not place your order". The shop, the product pages and the basket work. The conversion dropped to almost zero. Please look at it first.\nMila, Digital on call' },
  { t: t0 - 14 * MINUTE, source: 'Mobile app team', subject: 'The profile screen of the app is empty for everybody', body: 'The "My Brightmart" screen of the mobile app shows no name and no tier since this morning. Product pages in the app are fine. The app shows "Something went wrong".\nJonas, Mobile team' },
  { t: t0 - 12 * MINUTE, source: 'Warehouse Dublin', subject: 'Some orders never reach the pick screens', body: 'The pickers say that a few orders of this morning are not on the pick lists, while the orders around them are. We can find them in the web shop order history. We do not know how many are missing.\nAoife, Dublin DC' },
  { t: t0 - 9 * MINUTE, source: PARTNER_CLIENT, subject: 'Our ordering system gets "quota exceeded"', body: 'Since our renewal on Monday our catalog sync fails every few seconds with "Quota has been exceeded", while we send the same number of requests as always. Please tell us what changed on your side.\nPaddy, Driftwood IT' },
  { t: t0 - 6 * MINUTE, source: 'Supply planning', subject: 'The stock file of Brightline did not load', body: `Brightline says it uploaded ${STOCK_FILE} at 06:25. The stock levels in the data warehouse are still from yesterday and the file is still in the in folder.\nHelena, Supply planning` },
]

// the morning, built from the solved state of part 16
export function inject(prd) {
  let s = trim(prd)
  s.env = PRD
  s.clock = at(DAY0, 5, 40)
  // 05:40 the night release window: the hotfix of orders-prc-api goes out with a timeout from a developer's copy of the file,
  // and loyalty-sys-api is edited by hand with the address of the Sandbox loyalty platform
  s = ungated(s, (x) => editApp(x, ORD, { props: { 'http.timeout': HOTFIX_TIMEOUT } }))
  s = ungated(s, (x) => editApp(x, LOY, { props: { [LOY_KEY]: LOY_SANDBOX } }))
  // the retired key: payments-sys-api still holds the old one
  const pay = appNamed(s, PAY, PRD)
  pay.secrets = { ...pay.secrets, [PAY_KEY]: PAY_OLD }
  s = advance(s, 35 * MINUTE)
  // 06:15 the SFTP server of Brightline moves to new hardware: a new host key. 06:25 the stock file arrives
  s = regenerateHostKey(s, SFTP_HOST, { who: 'brightline-hosting', seed: 'new-hardware' })
  s = advance(s, 10 * MINUTE)
  s = putFile(s, SFTP_HOST, STOCK_PATH, `${STOCK_HEADER}\nH-100,DUB-1,340\nH-200,DUB-1,128\nH-300,DUB-2,64\n`, { owner: 'mule_brightline' })
  // 06:25 a clean-up of the ACLs takes the right to write the dead letter topic from the warehouse user
  const acls = s.kafka.clusters[K_CLUSTER].acls
  s = removeAcl(s, K_CLUSTER, acls.findIndex((a) => a.principal === K_USER && a.name === K_DLT && a.operation === 'WRITE')).state
  // the Driftwood contract goes to Bronze at its renewal
  s.apis.find((a) => a.assetId === PARTNER && a.env === PRD).contracts.find((c) => c.client === PARTNER_CLIENT).tier = 'Bronze'
  // warehouse orders: nine good ones, a poison event on partition 2, and good orders behind it on the same partition
  const send = (partition, value) => {
    s = produceMessage(s, K_CLUSTER, K_TOPIC, { partition, key: null, value, acks: 'all' }).state
  }
  const event = (id, n) => JSON.stringify({ orderId: id, customerId: `C-${n}`, status: 'CREATED', total: 12.5 + n })
  for (let i = 0; i < 9; i++) send(i % 6, event(`O-880${i}`, i + 3))
  send(POISON_PARTITION, POISON)
  for (let i = 0; i < 5; i++) send(POISON_PARTITION, event(`O-881${i}`, i + 20))
  // the WMS is slow while the cycle count runs
  s.backends = { ...s.backends, wms: { ...s.backends?.wms, ms: WMS_MS, up: true, t: s.clock } }
  s.traffic = [
    { app: WEB, env: PRD, method: 'POST', path: '/checkout', body: orderBody('O-7001'), client: WEB_CLIENT, perMinute: 1 },
    { app: MOBILE, env: PRD, method: 'GET', path: '/me/C-7', client: MOBILE_CLIENT, perMinute: 1 },
    { app: PARTNER, env: PRD, method: 'GET', path: '/catalog/H-100', client: PARTNER_CLIENT, perMinute: 8 },
  ]
  s = advance(s, 20 * MINUTE)
  // the reports and the emergency change of the lead
  s.mail = [...s.mail, ...reports(s.clock).map((m) => ({ to: OPS, ...m }))]
  const ticket = newTicketData(41237, {
    type: 'Emergency',
    short: 'Production incidents of the morning',
    risk: 'Moderate',
    impl: 'Fix each cause with the smallest change, one app at a time, and prove it.',
    test: 'Each channel works again and its alert clears.',
    backout: 'Put the earlier value back.',
    start: at(DAY0, 6, 0),
    end: at(DAY0, 23, 0),
    rollbackMinutes: 30,
    cis: CHANGED,
    state: 'Implement',
    opened: at(DAY0, 6, 30),
  })
  ticket.approvals = ticket.approvals.map((a) => ({ ...a, state: 'Approved', t: at(DAY0, 6, 32), comment: 'Approved for the incidents of the morning.' }))
  ticket.notes = [{ t: at(DAY0, 6, 32), who: 'Priya Raman, change manager', text: 'Emergency change approved for the apps of the morning. Close it with the cause and the prevention.' }]
  s.release.tickets = [...s.release.tickets, ticket]
  // a customer who opens the profile screen right now
  s = call(s, MOBILE, s.clients.find((c) => c.name === MOBILE_CLIENT), '/me/C-7').state
  s.seen = {}
  s.lastCalls = []
  return lighten(s)
}

// the state is saved with the lab: logs and histories keep their newest lines only
export function lighten(state, logs = 2) {
  const s = state
  for (const a of s.apps) {
    const keep = a.env === PRD && KEEP_LOGS.includes(a.name) ? 30 : a.env === PRD ? logs : 0
    a.logs = keep ? (a.logs ?? []).slice(-keep) : []
  }
  s.events = s.events.slice(-250)
  if (s.mailServer) s.mailServer.log = cut(s.mailServer.log, 6)
  each(s.systems?.servers, (x) => (x.log = cut(x.log, 8)))
  each(s.systems?.storage, (x) => (x.log = cut(x.log, 3)))
  each(s.systems?.vaults, (x) => (x.log = cut(x.log, 3)))
  if (s.systems) s.systems.transfers = cut(s.systems.transfers, 3)
  if (s.snowflake) for (const k of ['queries', 'logins']) s.snowflake[k] = cut(s.snowflake[k], 3)
  if (s.observability?.splunk) {
    s.observability.splunk.events = cut(s.observability.splunk.events, 60)
    s.observability.splunk.internal = cut(s.observability.splunk.internal, 20)
    s.observability.splunk.hec = cut(s.observability.splunk.hec, 20)
  }
  each(s.salesforce?.orgs, (o) => {
    o.apiLog = cut(o.apiLog, 5)
    o.loginHistory = cut(o.loginHistory, 8)
  })
  for (const k of ['tokenLog', 'audit']) if (s.epic?.[k]) s.epic[k] = cut(s.epic[k], 3)
  return s
}

// the apps of the incidents keep more log lines
const KEEP_LOGS = [PAY, ORD, WEB, LOY, MOBILE, K_APP, SFTP_APP, PARTNER, WMS]
