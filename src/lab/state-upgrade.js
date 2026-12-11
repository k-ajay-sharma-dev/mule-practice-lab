// Bringing a saved practice environment up to the engine of today. A console saved in the browser keeps the shape the
// engine had on the day it was saved; newer code then reads fields, records, apps or state keys that are not there (a
// checkout fails because the saved Salesforce org has no Account.Phone). When a save is loaded, upgradeState compares it
// with a fresh console and ADDS what is missing. It never changes a value that is there: a stopped app, an edited record,
// a revoked contract or a fault of a lab or a break-and-fix ticket stays as the learner left it. Something the learner
// deleted that a fresh console has may come back, once, on the upgrade; data (records, messages, logs, orders, files)
// is never added back.
// The state carries the version of its shape (state.schema). Raise SCHEMA when the engine needs a save brought up again.
import { openConsole } from './platform-project.js'
import { BRIGHTMART_BUSINESS, BRIGHTMART_CUSTOMERS, ensureOrgs } from './platform-salesforce.js'
import { fillSap } from './platform-sap.js'
import { fillAws } from './platform-aws.js'
import { fill as fillB2b } from './platform-b2b.js'
import { fillEpic } from './platform-epic.js'
import { fillHl7 } from './platform-hl7.js'
import { fill as fillMailServer } from './platform-mailserver.js'
import { fillMsgraph } from './platform-msgraph.js'
import { fill as fillObservability } from './platform-observability.js'
import { fillServicenow } from './platform-servicenow.js'
import { fillShopify } from './platform-shopify.js'
import { fillSnowflake } from './platform-snowflake.js'
import { fillWorkday } from './platform-workday.js'
import { newAccess } from './platform-access.js'
import { ensureSeed } from './platform-db.js'
import { seedVaultSecrets, VAULT } from './brightmart-secrets.js'

export const SCHEMA = 5 // 3: settlement-nightly-job, the daily settlement of Finance. 4: Merchandise Hub (state.merch). 5: every app secret in brightmart-kv
export const schemaOf = (state) => (Number.isFinite(state?.schema) ? state.schema : 0)
// a state built by the engine of today: nothing to bring up
export const stampSchema = (state) => (state && schemaOf(state) < SCHEMA ? { ...state, schema: SCHEMA } : state)

// Keys whose contents are data, history or the learner's choice: what is in them is never added to.
const SKIP = new Set([
  // the console: traffic and its measurements, the inbox, Studio, the runtime counters
  'clock', 'nextId', 'env', 'schema', 'events', 'mail', 'traffic', 'studio', 'rmAlerts', 'gateways', 'links', 'lastCalls', 'seen',
  // an API instance: its policies and alerts are what the learner set up
  'policies', 'alerts',
  // records, messages and logs of the systems
  'records', 'totals', 'virtual', 'messages', 'log', 'logs', 'history', 'hist', 'idocs', 'trfc', 'calls', 'gwlog', 'apiLog', 'delivered',
  'loginHistory', 'jobs', 'outbox', 'transfers', 'traces', 'tx', 'pending', 'feeds', 'inq', 'issues', 'trail', 'versions', 'files',
  'orders', 'sessions', 'locks', 'cursors', 'requests', 'inbox', 'deliveries', 'offsets', 'lag',
])

// the systems that a fresh console keeps as a placeholder ({ created }) and fills when first used
const FILLERS = {
  salesforce: (y) => ensureOrgs({ salesforce: y, clock: 0 }).salesforce,
  sap: fillSap,
  aws: fillAws,
  b2b: fillB2b,
  epic: fillEpic,
  hl7: fillHl7,
  mailServer: fillMailServer,
  msgraph: fillMsgraph,
  observability: fillObservability,
  servicenow: fillServicenow,
  shopify: fillShopify,
  snowflake: fillSnowflake,
  workday: fillWorkday,
  access: (y) => ({ ...newAccess(y.created ?? 0), ...y }),
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const prim = (v) => typeof v === 'string' || typeof v === 'number'

// How the elements of a list are told apart. A list is only added to when every element of both sides has the key and
// the fresh one names each element once; a list of anything else (log lines, numbers, strings) is left as it is.
const IDENTITIES = [['env', 'name'], ['env', 'label'], ['name'], ['host'], ['username'], ['client'], ['sku'], ['prn'], ['mestyp'], ['assetId', 'version'], ['id']]
function identityOf(fresh, saved) {
  if (!fresh.length) return null
  for (const keys of IDENTITIES) {
    const has = (x) => isObj(x) && keys.every((k) => prim(x[k]) && x[k] !== '')
    if (!fresh.every(has) || !saved.every(has)) continue
    const key = (x) => keys.map((k) => x[k]).join('|')
    if (new Set(fresh.map(key)).size === fresh.length) return key
  }
  return null
}

// Adds to `saved` what `fresh` has and it lacks, in place. Returns the number of things added.
function addMissing(saved, fresh) {
  let n = 0
  if (isObj(saved) && isObj(fresh)) {
    for (const [k, v] of Object.entries(fresh)) {
      if (SKIP.has(k)) continue
      if (!(k in saved)) {
        saved[k] = structuredClone(v)
        n++
      } else n += addMissing(saved[k], v)
    }
  } else if (Array.isArray(saved) && Array.isArray(fresh)) {
    const key = identityOf(fresh, saved)
    if (!key) return 0
    const byKey = new Map(saved.map((x) => [key(x), x]))
    for (const x of fresh) {
      const mine = byKey.get(key(x))
      if (mine) n += addMissing(mine, x)
      else {
        saved.push(structuredClone(x))
        n++
      }
    }
  }
  return n
}

// ---------- the console lists, told apart by what does not change between two builds of the console ----------

const appKey = (a) => `${a.env}|${a.name}`
// an API instance gets its id from a counter, so two builds number them differently: the label names it
const apiKey = (a) => `${a.env}|${a.label || `${a.name}|${a.apiVersion}`}`
const LISTS = {
  apps: appKey,
  apis: apiKey,
  clients: (c) => c.name,
  projects: (p) => p.name,
  assets: (a) => `${a.assetId}|${a.version}`,
  queues: (q) => q.name,
  monAlerts: (a) => `${a.env}|${a.title}`,
  jars: (j) => (typeof j === 'string' ? j : j?.pkg),
}

function addList(s, fresh, name) {
  if (!Array.isArray(s[name]) || !Array.isArray(fresh[name])) return { n: 0, added: [] }
  const key = LISTS[name]
  const mine = new Map(s[name].map((x) => [key(x), x]))
  const added = []
  let n = 0
  for (const x of fresh[name]) {
    const have = mine.get(key(x))
    if (have) n += isObj(have) ? addMissing(have, x) : 0
    else {
      const copy = structuredClone(x)
      s[name].push(copy)
      added.push(copy)
      n++
    }
  }
  return { n, added }
}

// a new API instance whose id the saved console already uses for another one gets a new id, and the apps added with it
// point at the new id
function renumberApis(s, apis, apps) {
  const used = new Set(s.apis.filter((a) => !apis.includes(a)).map((a) => String(a.id)))
  for (const api of apis) {
    if (!used.has(String(api.id))) {
      used.add(String(api.id))
      continue
    }
    const old = String(api.id)
    let id = Number(s.nextId) || 1
    while (used.has(String(id))) id++
    s.nextId = id + 1
    api.id = String(id)
    used.add(api.id)
    for (const app of apps) {
      for (const k of Object.keys(app.props ?? {})) if (app.props[k] === old) app.props[k] = api.id
      if (app.autodiscovery?.apiId === old) app.autodiscovery = { ...app.autodiscovery, apiId: api.id }
    }
  }
}

// ---------- known cases ----------

// the retail customers of the web shop and the business customers of the Partner portal, matched by their External ID;
// a record is added only under an Id that is free (platform-enterprise.js adds a business account under a new Id)
function addCustomers(saved, fresh) {
  let n = 0
  for (const [name, org] of Object.entries(saved?.orgs ?? {})) {
    const from = fresh?.orgs?.[name]
    if (!from || !org.records) continue
    const ids = new Set(Object.values(org.records).flat().map((r) => r?.Id))
    org.records.Account ??= []
    org.records.Contact ??= []
    for (const hc of [...BRIGHTMART_CUSTOMERS.map((c) => c[1]), ...BRIGHTMART_BUSINESS.map((b) => b.account.Brightmart_Customer_Id__c)]) {
      if (org.records.Account.some((r) => r.Brightmart_Customer_Id__c === hc)) continue
      const acc = from.records?.Account?.find((r) => r.Brightmart_Customer_Id__c === hc)
      if (!acc || ids.has(acc.Id)) continue
      org.records.Account.push(structuredClone(acc))
      ids.add(acc.Id)
      n++
      for (const c of from.records.Contact ?? []) if (c.AccountId === acc.Id && !ids.has(c.Id)) org.records.Contact.push(structuredClone(c))
    }
  }
  return n
}

// a database server that keeps its tables in the state is compared with the full seed of a fresh one
function seedServers(saved, fresh) {
  for (const [name, srv] of Object.entries(saved?.servers ?? {})) {
    const f = fresh?.servers?.[name]
    if (f && isObj(srv) && Object.keys(srv).some((k) => !(k in f))) ensureSeed(f)
  }
}

// ---------- the upgrade ----------

// upgradeState(saved, make = openConsole) -> the saved state with what is missing added, and state.schema = SCHEMA.
// A state that is up to date comes back as it is (the same object). `make` builds the fresh console to compare with.
export function upgradeState(saved, make = openConsole) {
  if (!isObj(saved) || schemaOf(saved) >= SCHEMA) return saved
  const s = structuredClone(saved)
  const fresh = make()
  // new state keys (shop, systems of record, identity, ...) as a fresh console has them
  for (const [k, v] of Object.entries(fresh)) if (!(k in s) && !SKIP.has(k)) s[k] = structuredClone(v)
  // the lists of the console
  const apps = addList(s, fresh, 'apps')
  const apis = addList(s, fresh, 'apis')
  renumberApis(s, apis.added, apps.added)
  for (const name of Object.keys(LISTS)) if (name !== 'apps' && name !== 'apis') addList(s, fresh, name)
  // every secret of the apps in the key vault, from what this console was issued (brightmart-secrets.js)
  if (isObj(s.systems?.vaults)) seedVaultSecrets(s, fresh.systems?.vaults?.[VAULT]?.secrets)
  // the systems: a placeholder in the fresh console is filled when the save has filled its own
  for (const [k, v] of Object.entries(fresh)) {
    if (SKIP.has(k) || LISTS[k] || !isObj(v) || !isObj(s[k])) continue
    let f = v
    if (FILLERS[k] && Object.keys(s[k]).some((x) => !(x in v))) f = FILLERS[k](structuredClone(v))
    if (k === 'databases') seedServers(s[k], (f = structuredClone(v)))
    addMissing(s[k], f)
    if (k === 'salesforce') addCustomers(s[k], f)
  }
  s.schema = SCHEMA
  return s
}
