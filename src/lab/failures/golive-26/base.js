// Merchandise Hub from requirement to Production (go-live part 15): the names every step shares and the start state.
//
// The start is the solved state of part 24 (the whole landscape live, built lazily from golive.lab.js), a month later. On top
// of it: the hub (empty), its Production tenant (state.sides.Production, shown by the screen of the hub), the records of SAP
// and the web shop that feed it, the SFTP user of the nightly job on both servers, the secrets in Key Vault, the three
// Studio projects and the mail with the requirement. brightmart-merch-feeds.js does the work of the apps once they run;
// state.merchLab turns on what only this lab needs (secrets from the pipeline, the SFTP login, purchase orders in SAP).
import { at } from '../../platform.js'
import { OPS } from '../../platform-kit.js'
import { whenText } from '../../platform-release.js'
import { LAYER_PROPERTY } from '../../platform-led.js'
import { addSecretVersion, addServerUser, makeDir } from '../../platform-systems.js'
import { PRODUCTS } from '../../platform-shop.js'
import { newMerch } from '../../brightmart-merch.js'
import { FEEDS, MASTER_APP, ORDERS_APP, SALES_APP } from '../../brightmart-merch-feeds.js'
import { PIPELINE, seedVaultSecrets, VAULT } from '../../brightmart-secrets.js'
import { part16, thin } from '../golive-23/base.js'
import { withProject } from '../../studio-kit-lifecycle.js'
import { PROJECTS } from './studio.js'

export { MASTER_APP, ORDERS_APP, SALES_APP, PIPELINE, VAULT }
export const APPS = [MASTER_APP, SALES_APP, ORDERS_APP]
export const SBX = 'Sandbox'
export const PRD = 'Production'
export const DAY0 = 28
export const SFTP_USER = 'mule_merch'
export const SFTP = { [SBX]: 'sftp.brightmart.lab', [PRD]: 'sftp-prd.brightmart.lab' }
export const BAD_SKU = 'H-702'
export const VENDOR = '300100'
export const LEAD = 'Lena Dorsey, integration lead'

export const CHANGE_SHORT = 'Merchandise Hub integration to Production'
export const WINDOW_START = at(DAY0, 9, 0)
export const WINDOW_END = at(DAY0 + 4, 18, 0)

const tier = (env) => (env === PRD ? 'prd' : 'sbx')
export const urlOf = (api, env) => `https://${api}-lab1a2.internal-${tier(env)}.usa-e2.cloudhub.example/api`
export const HUB_URL = { [SBX]: 'https://merchandise-hub-sbx.brightmart.lab/api', [PRD]: 'https://merchandise-hub.brightmart.lab/api' }
export const PROCESS_APP = 'brightmart-process-apps'
const PROCESS_ID = '334147a9c0d4' // its client ID, as the end of the first go-live leaves it

// the plain properties of an app in an environment
export function propsOf(state, app, env) {
  const shared = { [LAYER_PROPERTY]: 'Process', 'merch.hub.url': HUB_URL[env], 'merch.client.id': app, 'process.client.id': state.clients.find((c) => c.name === PROCESS_APP)?.clientId ?? PROCESS_ID }
  if (app === MASTER_APP) return { ...shared, 'products.url': urlOf('products-sys-api', env) }
  if (app === ORDERS_APP) return { ...shared, 'purchasing.url': urlOf('purchase-orders-sys-api', env) }
  return { ...shared, 'orders.url': urlOf('orders-sys-api', env), 'inventory.url': urlOf('inventory-sys-api', env), 'sftp.host': SFTP[env], 'sftp.user': SFTP_USER, 'merch.folder': '/out/merch' }
}
export const sheetOf = (state, env) =>
  APPS.map((app) => `# ${app}\n${Object.entries(propsOf(state, app, env)).filter(([k]) => k !== LAYER_PROPERTY).map(([k, v]) => `${k}=${v}`).join('\n')}`).join('\n\n')

// the secrets in Key Vault, one for each app and environment, and the shared ones
function secretsOf(state, env) {
  const s = tier(env)
  const hub = (app, n) => [`${app}-clientsecret-${s}`, `mh-${s}-${n}-Q7vK2pXc9`, 'client secret']
  return [
    hub(MASTER_APP, 'items'),
    hub(SALES_APP, 'files'),
    hub(ORDERS_APP, 'orders'),
    [`process-apps-clientsecret-${s}`, state.clients.find((c) => c.name === PROCESS_APP)?.clientSecret ?? 'process-secret', 'client secret'],
    [`sftp-password-${s}`, env === PRD ? 'Merch-Prd-9fT3!wq' : 'Merch-Sbx-4kR8!mz', 'password'],
  ]
}

const REQUIREMENT = (t0) => [
  {
    t: t0 - 3600000,
    source: LEAD,
    subject: 'New: connect Merchandise Hub, from requirement to Production',
    body: `Good morning,

Brightmart now uses Merchandise Hub to plan what to buy and where to put it. The hub is an outside system, and it knows nothing about us yet. We connect it with three Mule apps. This is what the business needs, in plain words.

1. Items (master data). The hub needs our items, suppliers, stores and prices. A change reaches it within a minute. App: ${MASTER_APP}.
2. Sales and stock. Every night at 01:30 the hub needs what we sold since the last time, and the stock of today, as CSV files on SFTP in /out/merch. App: ${SALES_APP}.
3. Orders. When a planner approves an order proposal in the hub, SAP gets a purchase order for the supplier. App: ${ORDERS_APP}.

Rules:
- A record the hub refuses must be visible with a reason, and must not stop the others.
- If the hub, SFTP or SAP is down, nothing is lost. It goes when the system is back.
- Nothing arrives twice: no double sales and never two purchase orders for one proposal.
- Every secret comes from Azure Key Vault (${VAULT}) through the release pipeline, as protected properties. Nobody types a password, and none is in the code.
- The pipeline identity ${PIPELINE} may read secrets (Get and List) and nothing more.
- Each app has MUnit tests, is proven in Sandbox, and goes to Production with an approved change.

SFTP: ${SFTP[SBX]} (Sandbox) and ${SFTP[PRD]} (Production), user ${SFTP_USER}.

Lena`,
  },
  {
    t: t0 - 1800000,
    source: 'Priya Raman, change manager',
    subject: 'The change for the Merchandise Hub go-live',
    body: `Open a Normal change when Sandbox is proven.

Short description: ${CHANGE_SHORT}
Implementation: deploy ${APPS.join(', ')} to Production with the Production values, then the secrets with the pipeline.
Test: items and stock arrive in the Production hub, one approved proposal becomes one purchase order, the 01:30 run happens by itself.
Backout: stop the three apps. Nothing else uses them, and what they sent stays visible in the hub and SAP.
Window: ${whenText(WINDOW_START)} to ${whenText(WINDOW_END)}, rollback window 60 minutes.
Hypercare: until the change is closed, check the Interfaces tab and the alerts after the first night run.`,
  },
]

const shopOrders = (t0, n) =>
  Array.from({ length: n }, (_, i) => ({
    orderId: `O-48${String(10 + i)}`,
    channel: i % 3 ? 'web' : 'mobile',
    status: 'DELIVERED',
    placedAt: t0 - (20 - i) * 3600000,
    items: [0, 1].map((k) => {
      const p = PRODUCTS[(i * 3 + k) % PRODUCTS.length]
      return { sku: p.sku, qty: 1 + ((i + k) % 3), price: p.price }
    }),
  }))

// every article of the web shop is in the material master of SAP, with its supplier
function materials(sap, bad) {
  for (const p of PRODUCTS) sap.materials[p.sku] = { ...(sap.materials[p.sku] ?? { text: p.name.slice(0, 40), plant: '1000', sloc: '0001', unrestricted: p.stock, lockedBy: null }), vendor: p.sku === bad ? '' : VENDOR }
}

const newHub = () => ({ ...newMerch(), feeds: Object.fromEntries(FEEDS.map((f) => [f.name, { lastRun: 0, sent: 0, accepted: 0, rejected: 0, waiting: 0 }])) })

export function start26() {
  let s = structuredClone(part16())
  const t0 = at(DAY0, 9, 0)
  Object.assign(s, { env: SBX, clock: t0, seen: {}, lastCalls: [], events: [], links: {}, traffic: [], dailyJobs: {}, merchLab: true, merchEnv: SBX, merch: newHub(), merchSync: { apps: true, salesTo: t0 - 24 * 3600000 }, shop: { orders: shopOrders(t0, 6), seq: 6 } })
  for (const a of s.apps) {
    a.logs = []
    delete a.history
    for (const x of a.schedules ?? []) x.enabled = false
  }
  thin(s, 1)
  if (s.access) s.access.audit = s.access.audit.slice(-2)
  if (s.observability?.splunk) s.observability.splunk.events = []
  if (s.observability) s.observability.traces = []
  materials(s.sap, BAD_SKU)
  materials(s.sides.Production.sap)
  Object.assign(s.sides.Production, { merch: newHub(), merchSync: { apps: true, salesTo: t0 - 24 * 3600000 }, merchEnv: PRD, shop: { orders: shopOrders(t0, 4), seq: 4 } })
  s.backends = { ...s.backends, erp: { up: true, ...s.backends?.erp } }
  // Key Vault holds every secret; the pipeline identity has no rights yet
  seedVaultSecrets(s) // the secrets of the apps that run already, so the pipeline finds the whole company in step
  s.systems.principals = [...new Set([...(s.systems.principals ?? []), PIPELINE])]
  delete s.systems.vaults[VAULT].access[PIPELINE]
  delete s.systems.vaults[VAULT].roles[PIPELINE]
  for (const env of [SBX, PRD]) for (const [name, value, contentType] of secretsOf(s, env)) s = addSecretVersion(s, VAULT, name, value, { who: 'security-team@brightmart.example', contentType })
  for (const env of [SBX, PRD]) {
    const password = secretsOf(s, env).at(-1)[1]
    s = addServerUser(s, SFTP[env], SFTP_USER, { password, home: '/', writeDirs: ['/out/merch', '/archive/merch'] })
    for (const dir of ['/out', '/out/merch', '/archive', '/archive/merch']) s = makeDir(s, SFTP[env], dir)
  }
  for (const p of PROJECTS) s = withProject(s, structuredClone(p.project), p.task)
  // Studio opens the first open task, so these three come first
  const mine = new Set(APPS)
  s.studio = [...s.studio.filter((p) => mine.has(p.name)).sort((a, b) => APPS.indexOf(a.name) - APPS.indexOf(b.name)), ...s.studio.filter((p) => !mine.has(p.name))]
  s.mail = REQUIREMENT(t0).map((m) => ({ to: OPS, ...m }))
  return s
}
