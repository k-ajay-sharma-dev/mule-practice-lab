// Go-live part 14: suppliers, purchasing and partners. The start of the lab: the solved state of part 24 (everything live,
// built lazily from golive.lab.js) with the six applications of this business area taken out of Runtime Manager. The
// systems behind them stay (SAP, Partner Manager, the warehouse), as do the API instances and contracts, the secrets in
// Azure Key Vault, and a platform sheet with the settings of each application in each environment.
import { at, finishDeploys, newApi } from '../../platform.js'
import { seedVaultSecrets } from '../../brightmart-secrets.js'
import { policy } from '../../platform-kit.js'
import { newTicketData } from '../../platform-release.js'
import { thin } from '../golive-23/base.js'
import { LABS as GOLIVE } from '../golive.lab.js'

export const SBX = 'Sandbox'
export const PRD = 'Production'
export const PO_SYS = 'purchase-orders-sys-api'
export const EDI = 'edi-sys-api'
export const PRC = 'purchasing-prc-api'
export const SUP = 'supplier-exp-api'
export const B2B = 'partner-b2b-exp-api'
export const ORDERS = 'partner-orders-eapi'
export const APPS = [PO_SYS, EDI, PRC, SUP, B2B, ORDERS]
// partner-orders-eapi has its own package in the Brightmart landscape (golive-32.pkg.js)
export const ORDERS_PKG = 'brightmart-partner-orders-eapi'
export const pkgOf = (name) => (name === ORDERS ? ORDERS_PKG : name)
export const VERSION = '3.0.0'
export const jarOf = (name) => `${name}-${VERSION}-mule-application.jar`
export const PLACEHOLDER = 'from-key-vault'
export const CHANGE = 'CHG0041320'
export const OWNER = 'procurement-oncall@brightmart.example'
export const SBX_URL = (api) => `https://${api}-lab1a2.internal-sbx.usa-e2.cloudhub.example/api`
export const PRD_URL = (api) => `https://${api}-lab1a2.internal-prd.usa-e2.cloudhub.example/api`
const ORDERS_IDS = { [SBX]: '19431001', [PRD]: '19431002' }
const EXP_CLIENT_ID = '382b81a9c0d4'
const DAY = 19

const saved = (s) => JSON.parse(JSON.stringify(s))

// part 24 solved, played for this lab alone: a state that other labs also hold may have gained their data (a web shop with
// orders), which changes how the System APIs answer
const part16 = () => {
  const l = GOLIVE.find((x) => x.id === 'p-golive-16')
  return l.solve(saved(l.start()))
}

// the landscape as it runs: logs, events, calls and old mail go, the configuration stays
function trim(state) {
  const s = state
  s.seen = {}
  s.lastCalls = []
  s.events = []
  s.links = {}
  s.mail = []
  s.traffic = []
  for (const a of s.apps) {
    a.logs = []
    delete a.history
  }
  thin(s, 1)
  if (s.access?.audit) s.access.audit = s.access.audit.slice(-2)
  if (s.observability?.splunk) s.observability.splunk.events = []
  if (s.observability) s.observability.traces = []
  return s
}

// what the platform team gives for each application and environment: the plain properties and the protected keys
function sheetOf(s, name, env) {
  if (name === ORDERS) {
    const client = s.apps.find((a) => a.name === B2B && a.env === env)
    return {
      props: { 'anypoint.platform.visualizer.layer': 'Experience', 'api.id': ORDERS_IDS[env], 'http.timeout': '8000', 'orders-prc.url': client.props['orders-prc.url'], 'client.id': EXP_CLIENT_ID, 'anypoint.platform.client_id': client.props['anypoint.platform.client_id'] },
      secrets: { ...client.secrets },
    }
  }
  const a = s.apps.find((x) => x.name === name && x.env === env)
  return { props: { ...a.props }, secrets: { ...a.secrets } }
}

const sheetText = (sheet) =>
  APPS.map((name) =>
    [SBX, PRD]
      .map((env) => {
        const x = sheet[name][env]
        return [`${name}, ${env}`, ...Object.entries(x.props).map(([k, v]) => `${k}=${v}`), `protected (type the value ${PLACEHOLDER}, press Protect): ${x.keys.join(', ')}`].join('\n')
      })
      .join('\n\n'),
  ).join('\n\n')

const mails = (sheet) => [
  {
    t: at(DAY, 8, 0),
    to: 'you',
    source: 'Lena Dorsey, integration lead',
    subject: 'Go-live: suppliers, purchasing and partners. Please build the six APIs',
    body: `Hello,

Procurement and the B2B team go live this week. Six APIs of their area are not built yet. The Mule projects are in Anypoint Studio, with only the API specification. Build them, test them, and take them to Sandbox and then Production.

What each application does, and why we need it
1. ${PO_SYS} (System). The only application that knows how to talk to purchasing in SAP. It creates a purchase order (BAPI_PO_CREATE1) and reads one (BAPI_PO_GETDETAIL1). Why: only one place holds the SAP login.
2. ${EDI} (System). The only application that talks to our supplier Northwind Supplies in EDI, through Partner Manager over AS2: it sends the 850 purchase order and receives the 855 confirmation and the 856 ship notice. Why: the business does not read EDI.
3. ${PRC} (Process). Buying from a supplier, from start to end: make the order in SAP, then send the 850. It also takes the confirmation and the ship notice and tells the warehouse. Why: the order of the steps lives in one place.
4. ${SUP} (Experience). For suppliers without EDI: they read a purchase order, confirm it and send a ship notice. Why: a partner sees only what a partner may see, behind a contract and a rate limit.
5. ${B2B} (Experience). For wholesale customers such as Driftwood Cafes: look up a product, place an order, follow it.
6. ${ORDERS} (Experience). A small read only view for partner systems: the status of an order and nothing about the person behind it.

Rules
- Layers: Experience calls Process, Process calls System. Only a System API talks to SAP or to Partner Manager.
- Every project has global.xml (connections, error handler), config.yaml (values of Sandbox, no secrets), logging at the start and the end of each flow, and at least one MUnit test.
- Secrets are in Azure Key Vault brightmart-kv. In Runtime Manager type the key with the value ${PLACEHOLDER} and press Protect. The pipeline "Deploy secrets from Key Vault" then puts the real value there.
- Change ${CHANGE} is approved for the six applications in Production.

The platform sheet with every setting follows in a second mail.
Lena`,
  },
  {
    t: at(DAY, 8, 5),
    to: 'you',
    source: 'Platform team',
    subject: 'Platform sheet: properties of the six applications',
    body: `Deploy each application from Runtime Manager in the Shared Space, 1 replica of 0.1 vCores, file <application>-${VERSION}-mule-application.jar (the jar that Studio builds). The API instances and their contracts are already in API Manager.

${sheetText(sheet)}`,
  },
]

let START = null
export function baseState() {
  if (START) return saved(START)
  let s = trim(saved(part16()))
  s = finishDeploys(s)
  const raw = Object.fromEntries(APPS.map((n) => [n, Object.fromEntries([SBX, PRD].map((env) => [env, sheetOf(s, n, env)]))]))
  const sheet = Object.fromEntries(APPS.map((n) => [n, Object.fromEntries([SBX, PRD].map((env) => [env, { props: raw[n][env].props, keys: Object.keys(raw[n][env].secrets) }]))]))
  // the master copy of every secret of the six applications, in the key vault, and the right of the pipeline to read it
  const mine = APPS.flatMap((name) => [SBX, PRD].map((env) => ({ name, env, props: raw[name][env].props, secrets: raw[name][env].secrets })))
  seedVaultSecrets({ ...s, apps: mine })
  s.apps = s.apps.filter((a) => !APPS.includes(a.name))
  s.jars = (s.jars ?? []).filter((j) => !APPS.includes(typeof j === 'string' ? j : j.pkg))
  s.monAlerts = s.monAlerts.filter((a) => !APPS.includes(a.name_))
  for (const env of [SBX, PRD]) {
    const id = ORDERS_IDS[env]
    if (!s.apis.some((a) => a.id === id)) s.apis.push(newApi(id, { name: 'Partner Orders Experience API', assetId: ORDERS, version: '1.0.0', env, label: env === PRD ? 'prd' : 'sbx', policies: [policy('client-id')], contracts: [{ client: 'Driftwood Cafes', tier: '', status: 'approved', t: at(0, 10) }] }))
  }
  s.release.gate = true
  const ticket = newTicketData(41320, {
    type: 'Normal',
    short: 'Go-live of suppliers, purchasing and partners: six APIs to Production',
    risk: 'Moderate',
    impl: 'Deploy the six APIs to Production, System APIs first, then Process, then Experience. Secrets come from Key Vault through the pipeline.',
    test: 'Each API answers in Production, one purchase order reaches SAP and Partner Manager, the alerts are in place.',
    backout: 'Stop the new applications. No other application depends on them before the go-live.',
    start: at(DAY, 8, 0),
    end: at(DAY + 5, 23, 0),
    rollbackMinutes: 30,
    cis: APPS,
    state: 'Implement',
    opened: at(DAY - 1, 15, 0),
  })
  ticket.approvals = ticket.approvals.map((x) => ({ ...x, state: 'Approved', t: at(DAY - 1, 16, 0), comment: 'Approved for the go-live.' }))
  ticket.notes = [{ t: at(DAY - 1, 16, 0), who: 'Priya Raman, change manager', text: 'Approved. Deploy System, then Process, then Experience, and close with the proofs.' }]
  s.release.tickets = [...s.release.tickets, ticket]
  s.g32 = { sheet }
  s.env = SBX
  s.clock = Math.max(s.clock, at(DAY, 9, 0))
  s.mail = mails(sheet)
  START = saved(s)
  return s
}

// the saved lab stays small: the newest log lines and events of the applications of the lab, no others
export function lighten(s) {
  for (const a of s.apps) {
    a.logs = APPS.includes(a.name) ? (a.logs ?? []).slice(-4) : []
    if (a.history) a.history = APPS.includes(a.name) ? a.history.slice(-1) : []
  }
  s.events = s.events.slice(-60)
  // the transmissions of Partner Manager are business records, not log lines: they stay
  const partners = [s.b2b, s.sides?.Production?.b2b].filter(Boolean)
  const tx = partners.map((b) => b.tx)
  thin(s, 3)
  partners.forEach((b, i) => (b.tx = tx[i]))
  if (s.observability?.splunk) {
    s.observability.splunk.events = (s.observability.splunk.events ?? []).slice(-6)
    s.observability.splunk.internal = (s.observability.splunk.internal ?? []).slice(-4)
    s.observability.splunk.hec = (s.observability.splunk.hec ?? []).slice(-4)
  }
  return s
}
