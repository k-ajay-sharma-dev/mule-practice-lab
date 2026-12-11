// The start of go-live part 10 (checkout and orders): the names, the property sheets and the day itself. It starts from
// the solved state of part 24 (everything live) with the ten applications of the checkout area taken away: the learner
// builds each in Studio and releases it. Their API instances, contracts and the secrets in Key Vault are there.
import { seedVaultSecrets, secretNameFor, VAULT } from '../../brightmart-secrets.js'
import { newTicketData } from '../../platform-release.js'
import { createQueue } from '../../platform-mq.js'
import { dbCtx } from '../../platform-db.js'
import { addSecretVersion, putFile } from '../../platform-systems.js'
import { at } from '../../platform.js'
import { OPS } from '../../platform-kit.js'
import { LABS as GOLIVE } from '../golive.lab.js'
import { lighten } from '../golive-25/base.js'
import { APPS, innerUrl } from './apps.js'
import { CUSTOMERS_TABLE, ORA_DB, ORDERS_TABLE, SQL_DB, STOCK_PATH } from './pkgs.js'

export const PRD = 'Production'
export const SBX = 'Sandbox'
export const CHANGE = 'CHG0041290'
export const SFTP = 'sftp.brightmart.lab'
export const QUEUE = 'order-events'

export const ENTERPRISE = ['orders-sys-api', 'payments-sys-api', 'inventory-sys-api', 'orders-prc-api', 'mobile-app-exp-api']
export const MY_ORDERS = ['customers-sapi', 'orders-sapi', 'inventory-sapi', 'order-fulfilment-papi', 'mobile-orders-eapi']
export const MINE = [...ENTERPRISE, ...MY_ORDERS]
export const PUBLIC = ['orders-sys-api', 'payments-sys-api', 'inventory-sys-api', 'orders-prc-api', 'mobile-app-exp-api', 'mobile-orders-eapi']

// ---------- the property sheets ----------

const SHORT = { [SBX]: 'sbx', [PRD]: 'prd' }
const ENV_CLIENT = { [SBX]: 'sbx-4f1c9a', [PRD]: 'prd-81b0e2' }
// the API instances of the five enterprise APIs in API Manager
export const API_ID = {
  [SBX]: { 'orders-sys-api': '19406850', 'payments-sys-api': '19407261', 'inventory-sys-api': '19408905', 'orders-prc-api': '19412193', 'mobile-app-exp-api': '19415344' },
  [PRD]: { 'orders-sys-api': '19421509', 'payments-sys-api': '19421646', 'inventory-sys-api': '19421920', 'orders-prc-api': '19423153', 'mobile-app-exp-api': '19426304' },
}
const PROCESS_CLIENT_ID = '334147a9c0d4' // brightmart-process-apps
const EXPERIENCE_CLIENT_ID = '382b81a9c0d4' // brightmart-experience-apps
const LAYER = 'anypoint.platform.visualizer.layer'

const urls = (env, keys, host) => Object.fromEntries(keys.map((k) => [`${k}.url`, innerUrl(host(k), SHORT[env])]))
const BACKEND = {
  'orders-sys-api': (env) => ({ 'oms.host': env === PRD ? 'oms.brightmart.lab' : 'oms-test.brightmart.lab' }),
  'payments-sys-api': (env) => ({ 'psp.url': env === PRD ? 'https://api.tidewaterpay.example' : 'https://sandbox.tidewaterpay.example' }),
  'inventory-sys-api': (env) => ({ 'erp.host': env === PRD ? 'erp.brightmart.lab' : 'erp-qa.brightmart.lab' }),
  'orders-prc-api': (env) => ({ 'http.timeout': '6000', ...urls(env, ['customers-sys', 'payments-sys', 'inventory-sys', 'orders-sys', 'warehouse-sys', 'carriers-sys', 'notifications-sys'], (k) => `${k}-api`), 'client.id': PROCESS_CLIENT_ID }),
  'mobile-app-exp-api': (env) => ({ 'http.timeout': '8000', ...urls(env, ['catalog-prc', 'customers-prc', 'shipments-prc', 'orders-prc'], (k) => `${k}-api`), 'client.id': EXPERIENCE_CLIENT_ID }),
  'customers-sapi': () => ({ 'db.host': 'sql.brightmart.lab', 'db.user': 'mule_reports' }),
  'orders-sapi': () => ({ 'db.host': 'ora.brightmart.lab', 'db.user': 'MULE_SHIP' }),
  'inventory-sapi': () => ({ 'sftp.host': SFTP, 'sftp.user': 'mule_stock' }),
  'order-fulfilment-papi': (env) => ({ ...urls(env, ['customers', 'orders', 'inventory'], (k) => `${k}-sapi`), 'events.queue': QUEUE, 'sapi.client_id': PROCESS_CLIENT_ID }),
  'mobile-orders-eapi': (env) => ({ 'papi.url': innerUrl('order-fulfilment-papi', SHORT[env]), 'papi.client_id': EXPERIENCE_CLIENT_ID }),
}
const SECRET_KEYS = {
  'orders-sys-api': ['oms.password', 'anypoint.platform.client_secret'],
  'payments-sys-api': ['psp.api.key', 'anypoint.platform.client_secret'],
  'inventory-sys-api': ['erp.password', 'anypoint.platform.client_secret'],
  'orders-prc-api': ['client.secret', 'anypoint.platform.client_secret'],
  'mobile-app-exp-api': ['client.secret', 'anypoint.platform.client_secret'],
  'customers-sapi': ['sqlserver.password'],
  'orders-sapi': ['oracle.password'],
  'inventory-sapi': ['sftp.password'],
  'order-fulfilment-papi': ['sapi.client_secret'],
  'mobile-orders-eapi': ['papi.client_secret'],
}
export const secretKeys = (name) => SECRET_KEYS[name]
export const sheetOf = (name, env) => ({
  [LAYER]: APPS[name].layer,
  ...(ENTERPRISE.includes(name) && { 'api.id': API_ID[env][name], 'anypoint.platform.client_id': ENV_CLIENT[env] }),
  ...BACKEND[name](env),
})
export const sheetText = (name, env) => Object.entries(sheetOf(name, env)).map(([k, v]) => `${k}=${v}`).join('\n')
export const PLACEHOLDER = 'from-key-vault'

// the passwords of the systems behind the three new System APIs, as their owners stored them in the vault
const OWNERS = { 'customers-sapi': ['sqlserver.password', 'Reports-Lab-2026'], 'orders-sapi': ['oracle.password', 'Ship-Lab-2026'], 'inventory-sapi': ['sftp.password', 'lab'] }

// ---------- the day ----------

const requirement = (t) => [
  {
    t,
    to: OPS,
    source: 'Mei Tanaka, integration lead',
    subject: 'Checkout and orders: build and release our part of Brightmart',
    body: `Hello,

the checkout of the web shop and of the mobile app is yours now. In simple words, this is what a customer does and what our applications do:

1. A customer pays. orders-prc-api runs the checkout: it takes the money through payments-sys-api (Tidewater Pay), reserves the stock through inventory-sys-api (SAP) and creates the order through orders-sys-api (the order system). The phone reaches it through mobile-app-exp-api.
2. A customer opens "My orders" on the phone. mobile-orders-eapi asks order-fulfilment-papi, which reads customers-sapi (SQL Server, table ${CUSTOMERS_TABLE}), orders-sapi (Oracle, table ${ORDERS_TABLE}) and inventory-sapi (stock file on ${SFTP}). A new order is announced on the Anypoint MQ queue ${QUEUE}.

None of these ten applications is deployed. The API instances, the contracts and the database tables are ready, and every password is in Azure Key Vault (brightmart-kv).

What I need:
- Each application built in Anypoint Studio, with a log line that has the correlationId, an error handler and at least one MUnit test.
- Release to Sandbox, then Production. Production is under the change ${CHANGE} (Change board).
- Passwords: never type one. In Runtime Manager add the protected property with the value ${PLACEHOLDER}, then run the pipeline "Deploy secrets from Key Vault" (GitHub, Secrets pipeline).
- Show me one real result for each part: an order in the web shop, the phone, SAP, the database.

Thanks, Mei`,
  },
]

const saved = (s) => JSON.parse(JSON.stringify(s))

// part 24 solved, played once. Its own copy: a lab that changes the shared one in place cannot change this start.
let SOLVED = null
const part16 = () => {
  if (!SOLVED) {
    const l = GOLIVE.find((x) => x.id === 'p-golive-16')
    SOLVED = JSON.stringify(l.solve(saved(l.start())))
  }
  return JSON.parse(SOLVED)
}

export function startState() {
  const base = part16()
  base.seen = {}
  base.lastCalls = []
  base.events = []
  base.links = {}
  base.traffic = []
  for (const a of base.apps) {
    a.logs = []
    delete a.history
  }
  let s = lighten(base)
  seedVaultSecrets(s)
  s.apps = s.apps.filter((a) => !MINE.includes(a.name))
  s.jars = (s.jars ?? []).filter((j) => !MINE.includes(typeof j === 'string' ? j : j.pkg))
  s.monAlerts = (s.monAlerts ?? []).filter((a) => !MINE.includes(a.name_))
  // the Studio workspace holds the ten projects of this part only
  s.studio = []
  s.studioTasks = {}
  for (const name of MINE) {
    const project = APPS[name].project()
    // the autodiscovery element of the files the lead hands over, so a jar built from them registers with API Manager
    if (ENTERPRISE.includes(name)) project.autodiscovery = { apiId: '${api.id}', flowRef: `${name}-main` }
    s.studio = [...s.studio, project]
    s.studioTasks[name] = APPS[name].task()
  }
  for (const [name, [key, value]] of Object.entries(OWNERS)) {
    for (const env of [SBX, PRD]) s = addSecretVersion(s, VAULT, secretNameFor(name, key, env), value, { who: 'security-team@brightmart.example', contentType: 'password' })
  }
  // the client secrets of the two callers of the "My orders" chain, issued by Exchange
  for (const [name, key, clientId] of [['order-fulfilment-papi', 'sapi.client_secret', PROCESS_CLIENT_ID], ['mobile-orders-eapi', 'papi.client_secret', EXPERIENCE_CLIENT_ID]]) {
    const secret = s.clients.find((c) => c.clientId === clientId).clientSecret
    for (const env of [SBX, PRD]) s = addSecretVersion(s, VAULT, secretNameFor(name, key, env), secret, { who: 'platform-team@brightmart.example', contentType: 'client secret' })
  }
  // the tables, the stock file and the queue of the "My orders" screen
  const db = dbCtx(s)
  db.ensureTable(SQL_DB, CUSTOMERS_TABLE, { columns: [['customer_id', 'varchar(20)'], ['name', 'varchar(80)', true], ['email', 'varchar(120)', true]], pk: ['customer_id'], rows: [{ customer_id: 'C-7', name: 'Mara Quinn', email: 'mara.quinn@mail.example' }] })
  db.ensureTable(ORA_DB, ORDERS_TABLE, { columns: [['ORDER_ID', 'VARCHAR2(20)'], ['STATUS', 'VARCHAR2(20)', true], ['CUSTOMER_ID', 'VARCHAR2(20)', true]], pk: ['ORDER_ID'], rows: [{ ORDER_ID: 'O-1001', STATUS: 'PACKED', CUSTOMER_ID: 'C-7' }] })
  // a read only login of the warehouse server for inventory-sapi
  s.systems.servers[SFTP].users.mule_stock = { password: 'lab', home: '/', readOnly: true, readDirs: ['/out'] }
  s = putFile(s, SFTP, STOCK_PATH, 'sku,warehouse,available\nH-100,DUB-1,24\nH-200,DUB-1,0\n')
  s = createQueue(s, { name: QUEUE })
  // the change for Production, drafted by the lead; the learner asks for approval
  const ticket = newTicketData(41290, {
    short: 'Release the checkout and order applications to Production',
    risk: 'Moderate',
    impl: 'System APIs first, then the Process APIs, then the Experience APIs. Passwords from Key Vault with the pipeline.',
    test: 'One checkout in the web shop API and one "My orders" call in Production answer; the logs have no error.',
    backout: 'Delete the application that fails; the channel keeps its earlier answer. 30 minutes.',
    start: at(0, 0),
    end: s.clock + 30 * 86400000,
    rollbackMinutes: 30,
    cis: MINE,
    opened: s.clock,
  })
  s.release.tickets = [...s.release.tickets, ticket]
  s.mail = requirement(s.clock)
  s.env = SBX
  return s
}
