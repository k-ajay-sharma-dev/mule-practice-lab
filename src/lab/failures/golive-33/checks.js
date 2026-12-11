// What the steps of go-live part 24 read from the state: the deployments, the secrets set by the pipeline, and the data,
// files and messages that the three apps left in the systems.
import { appNamed, HOUR, mark } from '../../platform.js'
import { secretRows } from '../../brightmart-secrets.js'
import { ticketOf } from '../../platform-release.js'
import { APPS, CHANGE, DAY0, ENV, PRD, PROPS, SALES_DATE, SBX, SECRET_KEYS } from './base.js'
import { EXPORT, EXPORT_FLOW, EXPORT_PKG, HR, HR_PKG, LOAD, LOAD_FLOW, LOAD_PKG, SECURITY_TOPIC, TILL_DIR } from './pkgs.js'

const PKG = { [HR]: HR_PKG, [LOAD]: LOAD_PKG, [EXPORT]: EXPORT_PKG }
const DAY = 24 * HOUR

// the file of Studio, with the properties of the environment and every secret as a protected property
export const deployed = (s, name, env) => {
  const a = appNamed(s, name, env)
  return Boolean(a) && a.status === 'Running' && a.pkg === PKG[name] && Object.entries(PROPS[name][env]).every(([k, v]) => String(a.props?.[k] ?? '').trim() === v) && SECRET_KEYS[name].every((k) => k in (a.secrets ?? {}))
}
export const secretsSet = (s, name, env) => {
  if (!deployed(s, name, env)) return false
  const rows = secretRows(s, { env, app: name })
  return SECRET_KEYS[name].every((k) => rows.some((r) => r.key === k && r.status === 'in sync'))
}

const topicHas = (s, env, test) => (s.kafka?.clusters?.[ENV[env].kafka]?.topics?.[SECURITY_TOPIC]?.partitions ?? []).some((p) => p.messages.some((m) => test(String(m.value ?? ''))))

// ---------- hr-identity-sync ----------
// an account for a worker who did not work for Brightmart when the lab started
export const newAccount = (s) => (s.identity?.changes ?? []).some((c) => /^Account created/.test(c.what) && !(s.g33?.workers ?? []).includes(c.employeeId))
const isNew = (s, text) => {
  const id = /"employeeId":"(\d+)"/.exec(text)?.[1]
  return Boolean(id) && !(s.g33?.workers ?? []).includes(id)
}
export const hireSynced = (s) => secretsSet(s, HR, SBX) && newAccount(s) && topicHas(s, SBX, (v) => isNew(s, v))
export const prdSynced = (s) => secretsSet(s, HR, PRD) && topicHas(s, PRD, (v) => v.includes('Nora Lindqvist'))

// ---------- orders-nightly-load ----------
const TAKINGS = { [SBX]: { 'S-12': 6120.5, 'S-14': 2954.2 }, [PRD]: { 'S-12': 17402.75, 'S-14': 8830.4 } }
const salesInSql = (s, env) => {
  const t = s.databases?.servers?.[ENV[env].sqlServer]?.tables?.['dbo.pos_daily_sales']
  return Object.entries(TAKINGS[env]).every(([store, revenue]) => (t?.rows ?? []).some((r) => r.store_id === store && String(r.sales_date).startsWith(SALES_DATE) && Number(r.revenue) === revenue))
}
const salesInSnowflake = (s, env) => {
  const rows = s.snowflake?.dbs?.[ENV[env].sfDb]?.schemas?.RAW?.tables?.ORDERS?.rows ?? []
  return Object.values(TAKINGS[env]).every((revenue) => rows.some((r) => Object.values(r).map(String).includes('TILL') && Object.values(r).map(Number).includes(revenue)))
}
const tillFiles = (s, env) => Object.keys(s.systems?.servers?.[ENV[env].ftp]?.files ?? {}).filter((f) => f.startsWith(`${TILL_DIR}/`))
export const loaded = (s, env) => {
  const files = tillFiles(s, env)
  return secretsSet(s, LOAD, env) && salesInSql(s, env) && salesInSnowflake(s, env) && Object.keys(TAKINGS[env]).every((store) => files.includes(`${TILL_DIR}/done/sales_${store}_${SALES_DATE}.txt`))
}
export const badFileKept = (s) => tillFiles(s, SBX).includes(`${TILL_DIR}/error/sales_S-15_${SALES_DATE}.txt`)

// ---------- customer-export ----------
export const exported = (s, env) => {
  const blobs = s.systems?.storage?.[ENV[env].blob]?.containers?.['customer-exports']?.blobs ?? {}
  return secretsSet(s, EXPORT, env) && Object.entries(blobs).some(([name, f]) => name.startsWith('marketing/customers-') && String(f.content).startsWith('customer_id,name,country\n') && String(f.content).includes('C-100'))
}

// ---------- hypercare ----------
export const alerted = (s, name) => (s.monAlerts ?? []).some((a) => a.enabled && a.env === PRD && a.resource === 'Application' && a.name_ === name && a.metric === 'Message Error Count' && Number(a.threshold) <= 5)
export const allAlerted = (s) => APPS.every((name) => alerted(s, name))
// the last run of the job was started by its schedule, in a night after the release (a Run by hand does not count)
const nightRun = (s, name, flow) => {
  const last = appNamed(s, name, PRD)?.schedules.find((x) => x.flow === flow)?.last
  return Boolean(last?.ok) && !last.manual && last.t >= (DAY0 + 1) * DAY
}
const FACTS = {
  nightLoad: (s) => secretsSet(s, LOAD, PRD) && nightRun(s, LOAD, LOAD_FLOW),
  nightExport: (s) => secretsSet(s, EXPORT, PRD) && nightRun(s, EXPORT, EXPORT_FLOW),
}
// the state is saved with the lab, so the logs, the events and the mail keep their newest entries
const LOG_LINES = 30
const EVENTS = 60
// The engine of the staff sync publishes without the SASL login of the cluster, so its copy of an access change stays in an
// outbox. The app of this lab publishes the message itself (pkgs.js), so that copy goes: it would raise an incident.
const stuck = (e) => e.type === 'staff.access-changed' && !e.produced
const long = (s) => (s.eventBus?.events ?? []).some(stuck) || (s.events ?? []).length > EVENTS || s.apps.some((a) => (a.logs ?? []).length > LOG_LINES)
function lighten(state) {
  if (!long(state)) return state
  const s = structuredClone(state)
  for (const a of s.apps) {
    a.logs = APPS.includes(a.name) ? (a.logs ?? []).slice(-LOG_LINES) : []
    if (a.history) a.history = a.history.slice(-3)
  }
  s.events = (s.events ?? []).slice(-EVENTS)
  if (s.eventBus) s.eventBus.events = s.eventBus.events.filter((e) => !stuck(e))
  for (const account of Object.values(s.mailServer?.accounts ?? {})) for (const folder of Object.values(account.folders ?? {})) if (Array.isArray(folder)) folder.splice(0, Math.max(0, folder.length - 3))
  if (s.mailServer?.log) s.mailServer.log = s.mailServer.log.slice(-5)
  if (s.observability?.splunk) for (const k of ['events', 'internal', 'hec']) s.observability.splunk[k] = (s.observability.splunk[k] ?? []).slice(-10)
  return s
}
export const settleFacts = (state) => lighten(Object.keys(FACTS).reduce((x, k) => (!x.seen?.[`fact:${k}`] && FACTS[k](x) ? mark(x, `fact:${k}`) : x), state))
export const nightProved = (s) => Object.keys(FACTS).every((k) => s.seen?.[`fact:${k}`] || FACTS[k](s))

export const closed = (s) => {
  const t = ticketOf(s, CHANGE)
  return t?.state === 'Closed' && Boolean(t.closeCode) && String(t.closeNotes ?? '').trim().length >= 60 && APPS.every((name) => deployed(s, name, PRD))
}
