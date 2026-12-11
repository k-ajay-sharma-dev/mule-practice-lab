// The start state of go-live part 13: the whole Brightmart of the practice console on the evening of a trading day, without
// the six store apps. The learner builds and deploys those. A few till sales of the day are already booked, so the nightly
// settlement has something to settle, one article is low in SAP, and the planning export is on the SFTP server.
import { openConsole } from '../../platform-project.js'
import { advance, at, deployApp, finishDeploys, HOUR } from '../../platform.js'
import { sale } from '../../brightmart-pos.js'
import { fillSap, SAP_HOST } from '../../platform-sap.js'
import { addSecretVersion, putFileIn } from '../../platform-systems.js'
import { seedVaultSecrets } from '../../brightmart-secrets.js'
import { APIS, ETL_PASSWORD, FORECAST, OPS_API, POS, PRD, PRD_API_ID, SAP_PASSWORD, SBX, SFTP_HOST, SIX, SETTLE, STOCK, TAB, urlOf, VAULT } from './names.js'
import { OPS } from '../../platform-kit.js'
import { withStudioProjects } from './studio.js'

export const START = at(1, 17)
export const LEAD = 'Lena Dorsey, integration lead'

// ---------- the deploy sheet ----------
export const SECRET_PLACEHOLDER = 'from-key-vault'
const clientId = (state, name) => state.clients.find((c) => c.name === name)?.clientId
const API_IDS = { Sandbox: { [POS]: '18850946', [OPS_API]: '18863904', [TAB]: '18895580' }, Production: { [POS]: '18950946', ...PRD_API_ID } }
export function sheetOf(state, app, env) {
  const prd = env === PRD
  const own = app
  const of = {
    'pos-sys-api': { props: { 'pos.db.host': prd ? 'posdb.brightmart.lab' : 'posdb-test.brightmart.lab' }, secrets: ['pos.db.password'] },
    'store-ops-prc-api': { props: { 'pos-sys.url': urlOf('pos-sys-api', env), 'products-sys-v1.url': urlOf('products-sys-api-v1', env), 'client.id': clientId(state, own) }, secrets: ['client.secret'] },
    'store-tablet-exp-api': { props: { 'store-ops-prc.url': urlOf('store-ops-prc-api', env), 'availability-prc.url': urlOf('availability-prc-api', env), 'returns-prc.url': urlOf('returns-prc-api', env), 'client.id': clientId(state, own) }, secrets: ['client.secret'] },
    'stock-file-poll': { props: { 'sftp.host': SFTP_HOST, 'db.host': 'sql.brightmart.lab' }, secrets: ['sftp.password', 'stockdb.password'] },
    'replenishment-nightly-job': { props: { 'sftp.host': SFTP_HOST, 'forecast.folder': '/planning/outbound', 'inventory-sys.url': urlOf('inventory-sys-api', env), 'purchasing-prc.url': urlOf('purchasing-prc-api', env) }, secrets: ['sftp.password'] },
    'settlement-nightly-job': { props: { 'sftp.host': SFTP_HOST, 'settlement.folder': '/in/settlement', 'sap.clearing.account': '113100', 'sap.host': SAP_HOST, 'sap.user': 'MULE_RFC' }, secrets: ['sftp.password', 'sap.password'] },
  }
  const it = of[app]
  // an API is linked to its instance of API Manager with the credentials of the environment
  if (APIS.includes(app)) {
    Object.assign(it.props, { 'api.id': API_IDS[env][app], 'anypoint.platform.client_id': state.creds[env].id })
    it.secrets.push('anypoint.platform.client_secret')
  }
  return it
}
export const sheetText = (state, app, env) => {
  const s = sheetOf(state, app, env)
  return [...Object.entries(s.props).map(([k, v]) => `${k}=${v}`), ...s.secrets.map((k) => `${k}=${SECRET_PLACEHOLDER}   (press Protect)`)].join('\n')
}

// ---------- the state ----------
function build() {
  let s = openConsole()
  s = advance(s, START - s.clock)
  // the sales of the day at the tills: card payments that the settlement report of tonight will hold
  for (const [store, lines] of [['S-12', [{ sku: 'H-100', qty: 4 }, { sku: 'H-200', qty: 1 }]], ['S-12', [{ sku: 'H-500', qty: 1 }]], ['S-14', [{ sku: 'H-300', qty: 2 }]]]) {
    const r = sale(s, { store, lines, payment: { method: 'card' }, cashier: 'till.practice' })
    if (!r.ok) throw new Error(`go-live 31: the till sale of ${store} failed: ${r.summary}`)
    s = r.state
  }
  s = structuredClone(s)

  // two APIs of other teams that the store apps call are already live in Production
  for (const [name, patch] of [['products-sys-api-v1', { 'pim.host': 'pim.brightmart.lab' }], ['returns-prc-api', {}]]) {
    const a = s.apps.find((x) => x.name === name && x.env === SBX)
    const props = Object.fromEntries(Object.entries({ ...a.props, ...patch }).map(([k, v]) => [k, String(v).replace('internal-sbx', 'internal-prd')]))
    const secrets = { ...a.secrets, ...(a.secrets['pim.token'] && { 'pim.token': 'pim-prd-2026' }) }
    s = finishDeploys(deployApp({ ...s, env: PRD }, { name, pkg: a.pkg, jar: a.jar, replicas: 1, vCores: 0.1, target: a.target, publicEndpoint: false, props, secrets }).state)
    s = structuredClone({ ...s, env: SBX })
  }

  // five of the six apps are not there yet, nor their ready made files. pos-sys-api 2.0.0 of the old POS supplier runs
  // already (the mobile app needs it); the learner rebuilds it and ships 2.1.0.
  const gone = SIX.filter((n) => n !== POS)
  s.apps = s.apps.filter((a) => !gone.includes(a.name))
  s.jars = s.jars.filter((j) => !SIX.includes(typeof j === 'string' ? j : j.pkg))
  s.traffic = s.traffic.filter((t) => !gone.includes(t.app))
  s.studio = []
  s.studioTasks = {}

  // the platform team made the Production instances of the two store APIs in API Manager, with the policies and the
  // contracts of Sandbox
  for (const name of [OPS_API, TAB]) {
    const sbx = s.apis.find((a) => a.env === SBX && a.id === API_IDS.Sandbox[name])
    s.apis.push({ ...structuredClone(sbx), id: PRD_API_ID[name], env: PRD, label: `${name}-prd`, seen: false, alerts: [] })
  }

  // Key Vault holds the master copy of every secret the six apps need
  const put = (name, value, contentType) => {
    if (!s.systems.vaults[VAULT].secrets[name]) s = addSecretVersion(s, VAULT, name, value, { contentType, who: 'security-team@brightmart.example' })
  }
  put('posdb-password-sbx', 'posdb-sbx-2026', 'password')
  put('posdb-password-prd', 'posdb-prd-2026', 'password')
  for (const [suffix, env] of [['sbx', SBX], ['prd', PRD]]) {
    put(`anypoint-platform-clientsecret-${suffix}`, s.creds[env].secret, 'client secret')
    for (const name of [OPS_API, TAB]) put(`${name}-clientsecret-${suffix}`, s.clients.find((c) => c.name === name).clientSecret, 'client secret')
    put(`sftp-password-${suffix}`, 'lab', 'password')
    put(`${STOCK}-stockdb-password-${suffix}`, ETL_PASSWORD, 'password')
    put(`${SETTLE}-sap-password-${suffix}`, SAP_PASSWORD[env], 'password')
  }
  s = structuredClone(s)
  seedVaultSecrets(s)

  // the files: the planning export of tonight; the half uploaded stock file of the open console is taken away
  putFileIn(s, SFTP_HOST, FORECAST, 'sku,reorderPoint,orderQty\nH-500,5,11\nH-100,85,255\nH-200,5,15\n', { owner: 'planning', who: 'planning' })
  delete s.systems.servers[SFTP_HOST].files['/in/stock-2026-11-03-b.csv']

  // Ground Coffee runs low: SAP knows 4 bags and the reorder point is 5
  s.sap = fillSap(s.sap)
  s.sap.materials['H-500'] = { text: 'Ground Coffee 227 g', plant: '1000', sloc: '0001', unrestricted: 4, lockedBy: null }

  s.env = SBX
  s.seen = {}
  s.lastCalls = []
  s.events = []
  s.links = {}
  for (const a of s.apps) {
    a.logs = (a.logs ?? []).slice(-2)
    delete a.history
  }
  s.mail = [{ t: START - 8 * HOUR, to: OPS, source: LEAD, subject: 'Go-live part 13: the stores (till, stock, replenishment, end-of-day money)', body: briefMail(s) }]
  return withStudioProjects(s)
}

function briefMail(s) {
  const block = (app) => `${app}\n  Sandbox:\n    ${sheetText(s, app, SBX).split('\n').join('\n    ')}\n  Production:\n    ${sheetText(s, app, PRD).split('\n').join('\n    ')}`
  return [
    'Hello. Today we bring the stores live. In plain words, this is what the stores need from us:',
    '- When a store worker looks something up on the tablet, the answer comes from the real store data: how many are on the shelf and how much the store sold today.\n- The supplier warehouses send us their stock lists as files. We load them every 15 minutes.\n- Every night we order again what is running low.\n- Every morning we match the card money that the payment company paid us with our books in SAP.',
    'Six applications do this. You build every one of them in Anypoint Studio (each project has a Task tab), test it with MUnit, deploy it to Sandbox, check it in a system, and then take it to Production with a change request.',
    '1. pos-sys-api (System API): the only app that reads the store tables of the SQL Server. Version 2.0.0 of the old POS supplier runs today and the mobile app needs it: you rebuild it and ship it as 2.1.0, an upgrade of the running app (its settings stay).\n2. store-ops-prc-api (Process API): puts the sales and the top product together as the store dashboard.\n3. store-tablet-exp-api (Experience API): what the tablet of the store staff calls.\n4. stock-file-poll (scheduled job): loads stock files from SFTP.\n5. replenishment-nightly-job (02:30): orders what is low.\n6. settlement-nightly-job (04:00): matches the card money with SAP.',
    `Passwords and keys are in the Azure Key Vault brightmart-kv. Nobody types one. In Runtime Manager you add the property name with the text ${SECRET_PLACEHOLDER} and press Protect. Then the pipeline "Deploy secrets from Key Vault" (GitHub, Secrets pipeline) puts the real value in and restarts the app.`,
    'The three APIs are linked to their instance in API Manager (api.id and the credentials of the environment); the platform team made the instances, policies and contracts. The API client calls them with a client that has a contract.\n\nproducts-sys-api-v1, availability-prc-api, returns-prc-api, inventory-sys-api and purchasing-prc-api belong to other teams and run already. Ground Coffee (H-500) is nearly out of stock and the planning export of tonight is on SFTP in /planning/outbound.',
    'THE DEPLOY SHEET',
    'pos-sys-api\n  Nothing to type: it runs already with these properties.',
    ...['store-ops-prc-api', 'store-tablet-exp-api', 'stock-file-poll', 'replenishment-nightly-job', 'settlement-nightly-job'].map(block),
    'Lena',
  ].join('\n\n')
}

let base = null
export const start31 = () => {
  base ??= JSON.stringify(build())
  return JSON.parse(base)
}
