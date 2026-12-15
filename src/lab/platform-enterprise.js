// The enterprise estate of Brightmart in the open console. Brightmart sells online and in stores and runs its own supply
// chain. 37 APIs over the three API-led layers, each with an Exchange asset, an API instance and an application in
// Sandbox, and the 13 of phase 1 also in Production. Five planned APIs are only in Exchange. The definitions and the packages are in platform-enterprise-packages.js.
//
// What a learner finds on the first morning (the welcome mail lists it):
// - Pelican Wholesale waits for approval of its contract on partner-b2b-exp-api in Sandbox.
// - Northwind Supplies is on the Bronze tier of supplier-exp-api and gets 429 answers. It asked for Silver.
// - products-sys-api runs v1 and v2 side by side. store-ops-prc-api still calls v1.
// - customers-sys-api v1 is deprecated and retires on 31 January 2027. returns-prc-api still calls it.
// - catalog-prc-api 2.2.0 runs in Sandbox, Production still runs 2.1.0.
// - Bayline publishes a new carrier key for Production: it is in brightmart-kv and carriers-sys-api already uses it.
// Every system and app is healthy on the first morning; the faults to find are the support tickets (brightmart-break.js).
// - five APIs of phase 3 are designed and published in Exchange as development versions, and not deployed yet.
// - replenishment-nightly-job runs every night at 02:30.
import { deepClone } from './clone.js'
import { at, callApi, newApi, newApp } from './platform.js'
import { change, creds, OPS, policy } from './platform-kit.js'
import { LAYER_PROPERTY } from './platform-led.js'
import { callsOf, DEPLOYED, ESTATE, CHANNEL_APIS, SAMPLE, secretOf, urlKey } from './platform-enterprise-packages.js'
import { ensureMerch } from './brightmart-merch.js'
import { merchApps } from './brightmart-merch-feeds.js'
import { BRIGHTMART_BUSINESS, BRIGHTMART_CUSTOMERS, seedAccounts } from './platform-salesforce.js'
import { TRADE_SOLD_TO } from './platform-sap.js'
import { HCM_ISU, TENANT, WD_HOST } from './platform-workday.js'

const SPACE = 'brightmart-ps' // the private space of Brightmart, the same as PRIVATE_SPACE of platform-project.js
const short = (env) => (env === 'Sandbox' ? 'sbx' : 'prd')
const internal = (name, env) => `https://${name}-lab1a2.internal-${short(env)}.usa-e2.cloudhub.example/api`
// scattered like real API instance IDs, not a run of consecutive numbers
const apiIdOf = (i, env) => `${env === 'Sandbox' ? 188 : 189}${10000 + ((i * 7919 + 4231) % 89989)}`
const hash = (text) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, '0')

// ---------- Exchange ----------

const fill = (value) => JSON.stringify(value).replace(/\{(\w+)\}/g, (all, k) => SAMPLE[k] ?? all)
const typeOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'nil' : typeof v)
export function ramlOf(def) {
  const props = Object.entries(def.routes[0].out).map(([k, v]) => `      ${k}: ${typeOf(v)}`)
  const paths = [...new Set(def.routes.map((x) => x.p))]
  const resources = paths.map((p) => {
    const methods = def.routes.filter((x) => x.p === p).map((x) => {
      const typed = x === def.routes[0] ? `          type: ${def.type}\n` : ''
      return `  ${x.m.toLowerCase()}:\n    responses:\n      ${x.status}:\n        body:\n${typed}          example: ${fill(x.out)}\n`
    })
    return `${p}:\n${methods.join('')}`
  })
  return `#%RAML 1.0\ntitle: ${def.title}\nversion: ${def.apiVersion ?? 'v1'}\ndescription: ${JSON.stringify(def.who)}\nmediaType: application/json\ntypes:\n  ${def.type}:\n    properties:\n${props.join('\n')}\n${resources.join('')}`
}
const versionOf = (def) => def.version ?? def.build
const assetOf = (def, i) => ({
  assetId: def.asset ?? def.name, name: def.title, version: versionOf(def), apiVersion: def.apiVersion ?? 'v1', lifecycle: def.planned ? 'development' : (def.lifecycle ?? 'stable'), raml: ramlOf(def),
  t: at(-(def.apiVersion === 'v1' && def.asset ? 120 : 20 + ((i * 11) % 60)), 10), team: def.team, tags: [def.layer, def.domain],
})

// ---------- API Manager ----------

const TIERS = [
  { name: 'Gold', requests: 120, periodMs: 60000, autoApprove: false },
  { name: 'Silver', requests: 30, periodMs: 60000, autoApprove: true },
  { name: 'Bronze', requests: 3, periodMs: 60000, autoApprove: true },
]
const PARTNER = ['partner-b2b-exp-api', 'supplier-exp-api']
function policiesOf(def) {
  if (PARTNER.includes(def.name)) return [policy('jwt'), policy('rate-limit-sla')]
  if (def.name === 'web-shop-exp-api') return [policy('client-id'), policy('header-inject', { inbound: 'x-brightmart-channel: web', outbound: '' })]
  if (def.layer === 'Experience') return [policy('client-id')]
  const list = [policy('client-id'), policy('ip-allow', { list: '10.0.0.0/8' })]
  // the promotion engine is fragile, so a spike control protects it. It has no steady traffic, so its window stays small.
  return def.name === 'promotions-sys-api' ? [...list, policy('spike', { requests: 10, periodMs: 1000 })] : list
}
// the client applications of the channels and partners, and who holds a contract on which Experience API
export const CHANNELS = [
  { name: 'Brightmart Web Shop', clientId: 'hws-41a7', clientSecret: 'hws-secret-58' },
  { name: 'Brightmart Mobile App', clientId: 'hma-90c3', clientSecret: 'hma-secret-12' },
  { name: 'Store Tablet', clientId: 'stt-27e1', clientSecret: 'stt-secret-36' },
  { name: 'Driftwood Cafes', clientId: 'dwc-6b52', clientSecret: 'dwc-secret-71' },
  { name: 'Pelican Wholesale', clientId: 'pel-3d08', clientSecret: 'pel-secret-94' },
  { name: 'Northwind Supplies', clientId: 'nws-b419', clientSecret: 'nws-secret-27' },
  { name: 'Marlow Paper Goods', clientId: 'mpg-5f60', clientSecret: 'mpg-secret-43' },
  { name: 'Bayline Logistics', clientId: 'byl-8e25', clientSecret: 'byl-secret-65' },
  { name: 'Kestrel Parcel', clientId: 'kst-1c94', clientSecret: 'kst-secret-08' },
]
const ok = (client, tier = '', extra = {}) => ({ client, tier, status: 'approved', ...extra })
const CHANNEL_CONTRACTS = {
  'web-shop-exp-api': () => [ok('Brightmart Web Shop')],
  'mobile-app-exp-api': () => [ok('Brightmart Mobile App')],
  'store-tablet-exp-api': () => [ok('Store Tablet')],
  ...Object.fromEntries(CHANNEL_APIS.map((d) => [d.name, () => [ok(d.client.name)]])),
  'carrier-exp-api': () => [ok('Bayline Logistics'), ok('Kestrel Parcel')],
  // a new partner is waiting in Sandbox: Gold needs a manual approval
  'partner-b2b-exp-api': (env) => [ok('Driftwood Cafes', 'Gold'), ...(env === 'Sandbox' ? [{ client: 'Pelican Wholesale', tier: 'Gold', status: 'pending', t: at(0, 16, 20) }] : [])],
  // Northwind asked to move from Bronze to Silver. Silver approves itself, so the lab shows it as a request to look at.
  'supplier-exp-api': (env) => [ok('Northwind Supplies', 'Bronze', env === 'Sandbox' ? { wanted: 'Silver', change: true } : {}), ok('Marlow Paper Goods', 'Silver')],
}
// Each environment has its own client application, so Sandbox and Production never share a client secret
const clientName = (def, env) => (env === 'Production' && LIVE.has(def.name) ? `${def.name}-prd` : def.name)
const clientOf = (def, env) => {
  const name = clientName(def, env)
  const h = hash(name)
  return { name, clientId: `${h.slice(0, 4)}-${h.slice(4, 8)}`, clientSecret: `${h.slice(2, 6)}-secret-${parseInt(h.slice(6), 16) % 90 + 10}` }
}
const callers = DEPLOYED.filter((d) => callsOf(d).length)
function apiOf(def, i, env) {
  const contracts = [...(CHANNEL_CONTRACTS[def.name]?.(env) ?? []), ...callers.filter((c) => callsOf(c).includes(def.name)).map((c) => ok(clientName(c, env)))]
  return newApi(apiIdOf(i, env), {
    name: def.title, assetId: def.asset ?? def.name, version: versionOf(def), apiVersion: def.apiVersion ?? 'v1', env, label: `${def.name}-${short(env)}`, seen: true, t: at(-30 + (i % 20), 11),
    policies: policiesOf(def), tiers: PARTNER.includes(def.name) ? structuredClone(TIERS) : [], contracts,
  })
}

// ---------- Runtime Manager ----------

const TIMEOUT = { Experience: '8000', Process: '6000', System: '4000' }
function appOf(s, def, i, env, build = def.build) {
  const sbx = env === 'Sandbox'
  const [replicas, vCores] = sbx ? [1, 0.1] : (def.prd ?? [1, 0.2])
  const c = creds(s, env)
  const calls = callsOf(def)
  const client = calls.length ? clientOf(def, env) : null
  const b = def.backend
  return newApp(def.name, {
    env, replicas, vCores, target: SPACE, publicEndpoint: def.layer === 'Experience', jar: `${def.name}-${build}-mule-application.jar`, updated: at(-1 - ((i * 7) % 25), 9 + (i % 8)),
    autodiscovery: { apiId: '${api.id}', flowRef: `${def.name}-main` },
    props: {
      [LAYER_PROPERTY]: def.layer, 'api.id': apiIdOf(i, env), ...(calls.length && { 'http.timeout': TIMEOUT[def.layer] }),
      ...Object.fromEntries(calls.map((t) => [urlKey(t), internal(t, env)])), ...(client && { 'client.id': client.clientId }), ...(b && { [b.key]: sbx ? b.sbx : b.prd }), ...c.props,
    },
    secrets: { ...(client && { 'client.secret': client.clientSecret }), ...(b && { [b.secret]: secretOf(def, env) }), ...c.secrets },
  })
}

// ---------- the staff and driver apps ----------

// Adds the Experience API of one of these apps to a Sandbox that runs the estate: the API, the application, its own
// client and the contracts on the APIs it calls, and the client of the app. A state that has it comes back as it is.
// an app put in place by an earlier version may lack the contract on an API it calls now
function withContracts(state, def) {
  const missing = callsOf(def).filter((name) => state.apis.some((a) => a.env === 'Sandbox' && a.label === `${name}-sbx` && !a.contracts.some((c) => c.client === def.name)))
  if (!missing.length) return state
  const s = deepClone(state)
  for (const name of missing) s.apis.find((a) => a.env === 'Sandbox' && a.label === `${name}-sbx`).contracts.push(ok(def.name))
  return s
}
export function withChannelApi(state, def) {
  if (!state.apps.some((a) => a.name === 'orders-prc-api')) return state
  if (state.apps.some((a) => a.name === def.name && a.env === 'Sandbox')) return withContracts(state, def)
  const s = deepClone(state)
  const at = ESTATE.length + CHANNEL_APIS.indexOf(def)
  s.assets.push(assetOf(def, at))
  s.clients.push(structuredClone(def.client), clientOf(def))
  s.apis.push(apiOf(def, at, 'Sandbox'))
  s.apps.push(appOf(s, def, at, 'Sandbox'))
  for (const name of callsOf(def)) s.apis.find((a) => a.env === 'Sandbox' && a.label === `${name}-sbx`)?.contracts.push(ok(def.name))
  return s
}

// ---------- traffic and alerts ----------

// Few flows at a low rate, so a week of the console stays small. Each one runs a main path end to end.
export const ENTERPRISE_TRAFFIC = [
  { app: 'web-shop-exp-api', env: 'Sandbox', client: 'Brightmart Web Shop', method: 'POST', path: '/checkout', body: '{"cartId":"K-55","payment":"card"}', perMinute: 1, every: 30 },
  { app: 'store-tablet-exp-api', env: 'Sandbox', client: 'Store Tablet', path: '/returns/R-310', perMinute: 1, every: 30 },
  // three calls in one minute, as many as their tier allows
  { app: 'supplier-exp-api', env: 'Sandbox', client: 'Northwind Supplies', token: 'valid', path: '/purchase-orders/PO-7781', perMinute: 3, every: 30 },
  { app: 'mobile-app-exp-api', env: 'Production', client: 'Brightmart Mobile App', path: '/products/H-100', perMinute: 1, every: 30 },
]

const MAIL = [
  'Welcome to the integration team. Our estate has 37 APIs in three layers. All of them run in Sandbox. Phase 1, the mobile app with every API it reaches, is live in Production. The web shop, stores, B2B, suppliers, carriers, finance and planning follow in phase 2. Start in Exchange to see the APIs by domain, then open API Manager and Runtime Manager. Here is what waits for you this week.',
  '1. Pelican Wholesale is a new partner. It asked for the Gold tier on partner-b2b-exp-api in Sandbox. Approve the contract in API Manager and send them the client ID of their application.',
  '2. Northwind Supplies is on the Bronze tier of supplier-exp-api, three calls a minute, and uses all of it. They asked for Silver.',
  '3. products-sys-api runs v1 and v2 side by side. The Instances page of the asset in Exchange shows who still uses v1. It is store-ops-prc-api.',
  '4. customers-sys-api v1 is deprecated and retires on 31 January 2027. returns-prc-api is the last consumer.',
  '5. catalog-prc-api 2.2.0 passed its tests in Sandbox. Production still runs 2.1.0. Promote it. Compare the properties of both environments first, because the hosts and the keys differ.',
  '6. Bayline rotated the Production carrier key. The new one is in the key vault brightmart-kv as carrier-apikey-prd and carriers-sys-api already uses it: check the secure property carrier.apikey, and disable the old version once no call fails.',
  '7. Everything runs healthy this morning. To practise finding faults, open Brightmart apps, Support tickets: each ticket breaks one thing on purpose, and Reset to default puts it all back.',
  '8. replenishment-nightly-job runs at 02:30 every night. Check its last run in the Schedules tab.',
  '9. Send POST /checkout to web-shop-exp-api with the API client, then open Visualizer. Follow the order from the web shop through orders-prc-api to the customer in Salesforce, payment, the stock reservation in SAP, warehouse, carrier and the customer mail. Then find the order in the systems: the sales order in SAP (VA03), the API usage of customers-sys-api in Salesforce and the mail in the webmail of the customer on the mail server.',
  'Lena Dorsey, integration lead',
].join('\n\n')

// Phase 1 of the program is live in Production: the mobile app, with every API it reaches. The web shop, stores, B2B,
// suppliers, carriers, finance and planning run in Sandbox and go live in phase 2. It also keeps a week of the console small.
const closure = (names) => {
  const seen = new Set()
  const visit = (n) => !seen.has(n) && (seen.add(n), callsOf(ESTATE.find((d) => d.name === n)).forEach(visit))
  names.forEach(visit)
  return seen
}
export const LIVE = closure(['mobile-app-exp-api'])
// catalog-prc-api 2.2.0 passed its tests in Sandbox. Production still runs 2.1.0.
const PROMOTE = 'catalog-prc-api'
const jarOf = (name, build) => ({ pkg: name, autodiscovery: { apiId: '${api.id}', flowRef: `${name}-main` }, jar: `${name}-${build}-mule-application.jar` })

// Adds the estate to the open console. The guided labs do not use it.
export function addEnterprise(state) {
  let s = deepClone(state)
  // v1 before v2, so Exchange shows the newest version of each asset first
  const order = ESTATE.map((d, i) => ({ d, i })).sort((a, b) => (a.d.asset && a.d.asset === b.d.asset ? (a.d.apiVersion < b.d.apiVersion ? -1 : 1) : a.i - b.i))
  s.assets.push(...order.map(({ d, i }) => assetOf(d, i)))
  s.clients.push(...structuredClone(CHANNELS), ...callers.map((d) => clientOf(d)), ...callers.filter((d) => LIVE.has(d.name)).map((d) => clientOf(d, 'Production')))
  for (const env of ['Sandbox', 'Production']) {
    ESTATE.forEach((d, i) => {
      if (d.planned || (env === 'Production' && !LIVE.has(d.name))) return
      s.apis.push(apiOf(d, i, env))
      s.apps.push(appOf(s, d, i, env, d.name === PROMOTE ? '2.1.0' : d.build))
    })
  }
  // the nightly job of the supply chain, next to the APIs in Sandbox
  s.apps.push(newApp('replenishment-nightly-job', { target: SPACE, publicEndpoint: false, updated: at(-9, 15), props: { [LAYER_PROPERTY]: 'Process', 'sftp.host': 'sftp.brightmart.lab', 'forecast.folder': '/planning/outbound' }, secrets: { 'sftp.password': 'lab' } }))
  // the nightly settlement of Finance: the payment provider's report against SAP FI (brightmart-settlement.js)
  s.apps.push(newApp('settlement-nightly-job', { target: SPACE, publicEndpoint: false, updated: at(-6, 11), props: { [LAYER_PROPERTY]: 'Process', 'sftp.host': 'sftp.brightmart.lab', 'settlement.folder': '/in/settlement', 'sap.clearing.account': '113100' }, secrets: { 'sftp.password': 'lab' } }))
  s.jars.push(jarOf(PROMOTE, '2.1.0'), jarOf(PROMOTE, '2.2.0'), 'replenishment-nightly-job', 'settlement-nightly-job')
  s.traffic.push(...structuredClone(ENTERPRISE_TRAFFIC))
  // the Production API instance of carriers-sys-api has an alert for server errors
  s.apis.find((a) => a.env === 'Production' && a.label === 'carriers-sys-api-prd').alerts.push({ id: 'ent-al-carriers', enabled: true, state: 'OK', name: 'Carrier errors', severity: 'Critical', type: 'Response Code', codes: [500], atLeast: 1, periods: 1, period: 60, recipients: OPS })
  s.monAlerts.push({ id: 'ent-al-checkout', enabled: true, created: at(-5), state: 'No data', env: 'Sandbox', title: 'Checkout errors', resource: 'Application', name_: 'orders-prc-api', metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, recipients: OPS, minutes: 1 })
  // the new carrier key next to the old one, in the key vault of Brightmart
  const kv = s.systems?.vaults?.['brightmart-kv']
  if (kv) kv.secrets['carrier-apikey-prd'] = { versions: [
    { id: hash('carrier-old') + hash('carrier-old-2') + hash('a') + hash('b'), value: 'carriers-prd-2025', created: at(-300), enabled: true, expires: at(0, 6), contentType: 'API key' },
    { id: hash('carrier-new') + hash('carrier-new-2') + hash('c') + hash('d'), value: 'carriers-prd-2026', created: at(-2, 14), enabled: true, contentType: 'API key' },
  ] }
  // a few deployments, so the configuration history has something to show
  s = change(s, PROMOTE, { jar: `${PROMOTE}-2.2.0-mule-application.jar`, props: { ...s.apps.find((a) => a.name === PROMOTE && a.env === 'Sandbox').props, 'http.timeout': '5000' } })
  return enterpriseProjects(s)
}

// The morning the learner arrives: a customer opens the tracking of their order in the mobile app, the carrier
// lookup fails in Production and the carrier alert fires. Then the integration lead sends the welcome mail. The calls run
// here and not as steady traffic, so a week of failing calls does not fill the log of carriers-sys-api.
// Design Center: one API project for each asset of the landscape, so every API has the project it was published from.
// It adds only the projects that are missing, so it can run on a console saved before the projects existed.
export function enterpriseProjects(state) {
  state = ensureMerch(merchApps(hrSync(estateCalls(state)))) // state.merch and the apps of Merchandise Hub
  const have = new Set(state.projects.map((p) => p.assetId).filter(Boolean))
  const add = []
  for (const assetId of new Set(ESTATE.map((d) => d.asset ?? d.name))) {
    const latest = state.assets.findLast((a) => a.assetId === assetId)
    if (!latest || have.has(assetId)) continue
    add.push({ id: `ent-${assetId}`, name: latest.name, assetId, updated: latest.t, published: latest.version })
  }
  return add.length ? { ...state, projects: [...state.projects, ...add] } : state
}

// hr-identity-sync, the joiner, mover and leaver sync of the staff (brightmart-staff.js): Workday is the source of who
// may sign in to Brightmart. A console saved before it existed gets it once; state.identity.syncApp remembers that, so
// an app the learner deleted stays deleted.
export const HR_SYNC_APP = 'hr-identity-sync'
function hrSync(state) {
  if (state.identity?.syncApp || !state.apps.some((a) => a.name === 'mobile-app-exp-api')) return state
  const s = deepClone(state)
  if (!s.apps.some((a) => a.name === HR_SYNC_APP && a.env === 'Sandbox')) {
    s.apps.push(newApp(HR_SYNC_APP, {
      target: SPACE, publicEndpoint: false, updated: at(-4, 10),
      props: { [LAYER_PROPERTY]: 'Process', 'workday.host': WD_HOST, 'workday.tenant': TENANT, 'workday.username': HCM_ISU.user, 'workday.responseTimeout': '30000', 'raas.owner': HCM_ISU.owner, 'raas.report': 'INT_Worker_Events' },
      secrets: { 'workday.password': HCM_ISU.password },
    }))
    s.jars.push(HR_SYNC_APP)
  }
  s.identity = { ...s.identity, syncApp: true }
  return s
}

// A console saved before a call was added to the landscape gets the address property of the caller and its contract
// on the API it calls, once. A property the learner set is kept.
const ADDED_CALLS = [['orders-prc-api', 'customers-sys-api']] // orders-prc-api reads the customer from Salesforce
function estateCalls(state) {
  let s = state
  for (const [from, to] of ADDED_CALLS) {
    const key = urlKey(to)
    for (const env of ['Sandbox', 'Production']) {
      const app = s.apps.find((a) => a.name === from && a.env === env)
      if (!app || key in (app.props ?? {})) continue
      if (s === state) s = deepClone(state)
      s.apps.find((a) => a.name === from && a.env === env).props[key] = internal(to, env)
      const api = s.apis.find((a) => a.env === env && a.label === `${to}-${short(env)}`) // by label: older saves have older IDs
      if (api && !api.contracts.some((c) => c.client === from)) api.contracts.push(ok(from))
    }
  }
  // systems filled before they held the records of the landscape: the article of the web shop in SAP, the retail
  // customers in Salesforce. A placeholder gets them when it fills.
  if (s.sap?.sid && !s.sap.materials?.['H-100']) {
    if (s === state) s = deepClone(state)
    s.sap.materials['H-100'] = { text: 'Brightmart Oat Milk 1L', plant: '1000', sloc: '0001', unrestricted: 340, lockedBy: null }
  }
  for (const org of Object.keys(s.salesforce?.orgs ?? {})) {
    if (s.salesforce.orgs[org].records?.Account?.some((a) => a.Brightmart_Customer_Id__c === BRIGHTMART_CUSTOMERS[0][1])) continue
    if (s === state) s = deepClone(state)
    for (const [name, hc, tier, city, country, email] of BRIGHTMART_CUSTOMERS) {
      const [acc] = seedAccounts(s, org, [{ Name: name, Type: 'Customer', BillingCity: city, BillingCountry: country, Brightmart_Customer_Id__c: hc, Loyalty_Tier__c: tier }])
      const [first, last] = name.split(' ')
      if (acc?.id) seedAccounts(s, org, [{ FirstName: first, LastName: last, Email: email, AccountId: acc.id }], 'Contact')
    }
  }
  // the trade customers of the Partner portal: their sold-to party in SAP and their business account in Salesforce
  if (s.sap?.sid && Object.keys(TRADE_SOLD_TO).some((k) => !s.sap.customers?.[k])) {
    if (s === state) s = deepClone(state)
    for (const [k, c] of Object.entries(TRADE_SOLD_TO)) s.sap.customers[k] ??= structuredClone(c)
  }
  for (const org of Object.keys(s.salesforce?.orgs ?? {})) {
    const missing = BRIGHTMART_BUSINESS.filter((b) => !s.salesforce.orgs[org].records?.Account?.some((a) => a.Brightmart_Customer_Id__c === b.account.Brightmart_Customer_Id__c))
    if (!missing.length) continue
    if (s === state) s = deepClone(state)
    for (const b of missing) {
      const [acc] = seedAccounts(s, org, [b.account])
      if (acc?.id) seedAccounts(s, org, [{ ...b.contact, AccountId: acc.id }], 'Contact')
    }
  }
  return s
}

export function welcomeMail(state) {
  const c = CHANNELS.find((x) => x.name === 'Brightmart Mobile App')
  let s = state
  for (const path of ['/orders/O-2001/tracking']) s = callApi(s, { env: 'Production', app: 'mobile-app-exp-api', method: 'GET', path, client: c.name, clientId: c.clientId, clientSecret: c.clientSecret }).state
  return { ...s, lastCalls: state.lastCalls ?? [], mail: [...s.mail, { t: s.clock, to: 'you@brightmart.example', subject: 'Your first week at Brightmart', body: MAIL, source: 'Lena Dorsey' }] }
}
