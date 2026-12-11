// Go-live part 20, returns and customer service: the names the lab shares and its starting state. It starts from the
// solved state of part 16 (the whole landscape live) and takes the six apps of the business area out again, so the
// learner builds them in Studio and brings them to Sandbox and Production. Their API instances and contracts stay, and
// every secret of theirs is already in Azure Key Vault, where the pipeline reads it.
import { secretRows, seedVaultSecrets } from '../../brightmart-secrets.js'
import { LAYER_PROPERTY } from '../../platform-led.js'
import { estateDef, urlKey, callsOf } from '../../platform-enterprise-packages.js'
import { part16, thin } from '../golive-23/base.js'

export const SBX = 'Sandbox'
export const PRD = 'Production'
export const SYS = ['customers-sys-api', 'customers-sys-api-v1', 'loyalty-sys-api', 'notifications-sys-api']
export const PRC = ['customers-prc-api', 'returns-prc-api']
export const APPS = [...SYS, ...PRC]
export const PROCESS_CLIENT = 'brightmart-process-apps'
export const OPS = 'ops@brightmart.example'
export const LEAD = 'Lena Dorsey, integration lead'
export const SERVICE = 'Noor, Customer Service lead'
export const CUSTOMER_MAIL = 'mara.quinn@mail.example'
export const PLACEHOLDER = 'from-key-vault'
export const RETURN_BODY = '{"orderId":"O-2001","customerId":"C-7","reason":"The parcel arrived damaged"}'

export const versionOf = (name) => estateDef(name).build
export const jarName = (name) => `${name}-${versionOf(name)}-mule-application.jar`
const short = (env) => (env === PRD ? 'prd' : 'sbx')
const internalUrl = (name, env) => `https://${name}-lab1a2.internal-${short(env)}.usa-e2.cloudhub.example/api`

// ---------- the starting state ----------

const saved = (s) => JSON.parse(JSON.stringify(s))
const cut = (list, n) => (Array.isArray(list) ? list.slice(-n) : list)

const MAIL = (t) => [
  {
    t,
    to: OPS,
    source: SERVICE,
    subject: 'Returns and customer service: what we need before the Christmas returns',
    body: `Hello integration team,

this is what Customer Service needs. In plain words:

1. When a customer brings goods back to a store, the member of staff books the return on the tablet. The system must check the order, find the customer, tell the warehouse the goods are back, give the money back and send the customer a mail.
2. When a customer opens the mobile app, the app must show who they are and their loyalty tier and points.
3. If the payment company does not answer, the return must still be taken. The money can follow later.
4. If the loyalty platform does not answer, the customer must still see their profile, without points.

Today none of this runs. Thank you.
${SERVICE}`,
  },
  {
    t: t + 60000,
    to: OPS,
    source: LEAD,
    subject: 'Go-live part 20: the six apps, how we build them and how they reach Production',
    body: `Hello,

six apps to build, in this order, bottom layer first:

System APIs (each one talks to one system, nothing else does):
- customers-sys-api ${versionOf('customers-sys-api')}: reads the customer from Salesforce.
- customers-sys-api-v1 ${versionOf('customers-sys-api-v1')}: version 1 of the same API (Exchange asset customers-sys-api), deprecated. It answers id, fullName and email.
- loyalty-sys-api ${versionOf('loyalty-sys-api')}: reads the member and adds points on the loyalty platform.
- notifications-sys-api ${versionOf('notifications-sys-api')}: sends mail and text messages.

Process APIs (they put the System APIs together):
- customers-prc-api ${versionOf('customers-prc-api')}: the profile, from Salesforce and loyalty. The mobile app reads it through mobile-app-exp-api.
- returns-prc-api ${versionOf('returns-prc-api')}: the return. The store tablet calls it through store-tablet-exp-api.

Each app: build it in Studio (its Task tab lists the work), write one MUnit test that passes, commit. Deploy to Sandbox, then run the pipeline "Deploy secrets from Key Vault" so nobody types a secret, and prove it. Then Production, under a change. Their API instances and contracts are already in API Manager and Exchange, and the secrets are already in the Key Vault brightmart-kv.

One thing to know: returns-prc-api still calls customers-sys-api-v1. So the old version goes live with the others, and it retires on 31 January 2027.

Lena`,
  },
]

let START = null
export function start() {
  if (!START) {
    const s = saved(part16())
    // every secret of every app is in the vault, and the pipeline may read them
    seedVaultSecrets(s)
    s.apps = s.apps.filter((a) => !APPS.includes(a.name))
    // the jars of the six come from Studio only
    const mine = new Set(APPS)
    s.jars = (s.jars ?? []).filter((j) => !mine.has(typeof j === 'string' ? j : j.pkg))
    const about = (x) => APPS.includes(x.name_) || APPS.includes(x.app)
    s.monAlerts = s.monAlerts.filter((x) => !about(x))
    s.rmAlerts = s.rmAlerts.filter((x) => !about(x))
    // the morning starts quiet: the configuration stays, the logs, events and calls of the earlier days go
    s.env = SBX
    s.seen = {}
    s.lastCalls = []
    s.events = []
    s.links = {}
    s.traffic = []
    s.secretRuns = []
    s.studio = []
    s.studioTasks = {}
    s.github = { repos: {} }
    for (const a of s.apps) {
      a.logs = []
      delete a.history
      // the nightly jobs of the other areas rest, so the clock does not fill the saved lab
      for (const x of a.schedules ?? []) x.enabled = false
    }
    thin(s, 1)
    if (s.access) s.access.audit = cut(s.access.audit, 2)
    if (s.observability?.splunk) s.observability.splunk.events = []
    if (s.observability) s.observability.traces = []
    for (const k of ['outbound', 'log']) if (s.mailServer?.[k]) s.mailServer[k] = []
    s.mail = MAIL(s.clock)
    START = saved(s)
  }
  return saved(START)
}

// ---------- the deploy sheet ----------

export const clientOf = (s, name) => s.clients.find((c) => c.name === name)
export const apiOf = (s, name, env) => {
  const d = estateDef(name)
  return s.apis.find((a) => a.env === env && a.assetId === (d.asset ?? d.name) && a.version === (d.version ?? d.build))
}

const keysOfApp = (name) => {
  const d = estateDef(name)
  const calls = callsOf(d)
  return [...(calls.length ? ['client.secret'] : []), ...(d.backend ? [d.backend.secret] : []), 'anypoint.platform.client_secret']
}

// the plain properties of one app in one environment
export function propsFor(s, name, env) {
  const d = estateDef(name)
  const calls = callsOf(d)
  const b = d.backend
  return {
    [LAYER_PROPERTY]: d.layer,
    'api.id': apiOf(s, name, env)?.id ?? '',
    'mule.env': short(env),
    ...(calls.length && { 'http.timeout': '6000' }),
    ...Object.fromEntries(calls.map((t) => [urlKey(t), internalUrl(t, env)])),
    ...(calls.length && { 'client.id': clientOf(s, PROCESS_CLIENT).clientId }),
    ...(b && { [b.key]: env === PRD ? b.prd : b.sbx }),
    'anypoint.platform.client_id': s.creds[env].id,
  }
}
export const secretsFor = (name) => Object.fromEntries(keysOfApp(name).map((k) => [k, PLACEHOLDER]))

// what the learner pastes: the IDs come from API Manager and Exchange, the secrets from nowhere (the pipeline sets them)
export function sheetOf(names, env) {
  return names
    .map((name) => {
      const d = estateDef(name)
      const calls = callsOf(d)
      const b = d.backend
      return [
        `# ${name}, file ${jarName(name)}`,
        `${LAYER_PROPERTY}=${d.layer}`,
        `api.id=<API Instance ID of ${name}-${short(env)}>`,
        `mule.env=${short(env)}`,
        ...(calls.length ? ['http.timeout=6000', ...calls.map((t) => `${urlKey(t)}=${internalUrl(t, env)}`), `client.id=<Client ID of ${PROCESS_CLIENT}>`] : []),
        ...(b ? [`${b.key}=${env === PRD ? b.prd : b.sbx}`] : []),
        `anypoint.platform.client_id=<Client ID of ${env}>`,
        '# protected',
        ...keysOfApp(name).map((k) => `${k}=${PLACEHOLDER}`),
      ].join('\n')
    })
    .join('\n\n')
}

// ---------- what runs ----------

export const appIn = (s, name, env) => s.apps.find((a) => a.name === name && a.env === env)
// the app runs the jar that Studio built, with the sheet's properties, and its secrets are protected properties
export function deployed(s, name, env) {
  const a = appIn(s, name, env)
  if (!a || a.status !== 'Running' || a.pkg !== name || a.jar !== jarName(name)) return false
  const props = a.props ?? {}
  const keys = keysOfApp(name)
  return Object.entries(propsFor(s, name, env)).every(([k, v]) => props[k] === v) && keys.every((k) => a.secrets?.[k] && props[k] === undefined)
}
export const allDeployed = (s, names, env) => names.every((n) => deployed(s, n, env))

// the protected properties hold the values of the vault, set by a run of the pipeline
export function fromVault(s, names, env) {
  if (!allDeployed(s, names, env)) return false
  const rows = secretRows(s, { env }).filter((r) => names.includes(r.app))
  const ran = (s.secretRuns ?? []).some((r) => r.status === 'succeeded' && (r.env === env || r.env === 'all'))
  return ran && names.every((n) => rows.some((r) => r.app === n)) && rows.every((r) => r.status === 'in sync')
}

// the requests that reached an app, from the events of the console
export const hits = (s, name, env, method, path, status, client) =>
  (s.events ?? []).filter((e) => e.k === 'in' && e.app === name && e.env === env && e.m === method && path.test(e.p) && (Array.isArray(status) ? status.includes(e.s) : e.s === status) && (!client || e.c === client))
export const hit = (...args) => hits(...args).length > 0

export const mails = (s, subject) => (s.mailServer?.outbound ?? []).filter((m) => m.to === CUSTOMER_MAIL && subject.test(String(m.subject)) && m.client === 'notifications-sys-api')
