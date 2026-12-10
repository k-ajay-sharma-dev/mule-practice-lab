// The Anypoint console of the Platform Lab: design, Exchange, Studio, API Manager, Runtime Manager, MQ and Monitoring on
// one virtual clock. Pure: every action takes a state and returns a new one, so a lab can be played again in a check.
import { deepClone } from './clone.js'
import { parseRaml } from '../raml/parse.js'
import { newRuntime, newTopology, send } from './engine.js'
import { defaultSettings } from './policies.js'
import { BACKENDS } from './platform-led.js'
import { info, line as logLine, muleError, warn } from './platform-log.js'
import { attemptsOf, clientApps, DEFAULT_GROUP, deliverable, expire, groupOf, isFifo, lockTtlOf } from './platform-mq.js'
import { packageOf, routeOf } from './platform-packages.js'
import { systemsCtx } from './platform-systems.js'
import { kafkaCtx, kafkaTick } from './platform-kafka.js'
import { dbCtx, dbTick } from './platform-db.js'
import { mailboxCtx, mailServerTick } from './platform-mailserver.js'
import { serviceBusCtx, serviceBusTick } from './platform-servicebus.js'
import { jmsCtx, jmsTick, WAREHOUSE_TASKS_SETTING } from './platform-jms.js'
import { housekeep, HOUSEKEEPING_AT } from './brightmart-housekeeping.js'
import { networkCtx, networkTick } from './platform-network.js'
import { salesforceCtx, salesforceTick } from './platform-salesforce.js'
import { availableOf, openQtys, sapCtx, sapTick } from './platform-sap.js'
import { rtfDeploy, rtfDeployErrors, rtfEndpoint, rtfTick } from './platform-rtf.js'
import { flexApiStatus, flexTick, FLEX_RUNTIME } from './platform-flex.js'
import { b2bCtx, b2bTick } from './platform-b2b.js'
import { answered, observabilityTick, spanStart } from './platform-observability.js'
import { publishGate } from './platform-governance.js'
import { releaseGateError, releaseTick, routerTarget } from './platform-release.js'
import { epicCtx, epicTick } from './platform-epic.js'
import { hl7Ctx, hl7Tick } from './platform-hl7.js'
import { workdayCtx, workdayTick } from './platform-workday.js'
import { ciId, fillServicenow, groupId, servicenowCtx, servicenowTick } from './platform-servicenow.js'
import { snowflakeCtx, snowflakeTick } from './platform-snowflake.js'
import { awsCtx, awsTick } from './platform-aws.js'
import { msgraphCtx, msgraphTick } from './platform-msgraph.js'
import { shopifyCtx, shopifyTick } from './platform-shopify.js'
import { eachSide, inSide } from './platform-sides.js'
import { deployProblems, parseMule, problemText } from './platform-xml.js'
import { addInstance, batchInstanceOf, stopInstance } from './platform-batch.js'
import { replicaIds } from './platform-capacity.js'
import { capacityHold, holdText, nodeOf, readyCount, setAllocations } from './platform-replicas.js'
import { CLUSTER, eventsTick, fileOrQueue, infraTick } from './brightmart-events.js'

export const MINUTE = 60000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
const BASE = Date.UTC(2026, 10, 2) // Monday 2 November 2026
const MAX_EVENTS = 900
const MAX_LOGS = 120
const MAX_STEP = 8 * DAY

export const ENVS = ['Sandbox', 'Production']
// the replica sizes of CloudHub 2.0 in vCores; their memory is in platform-capacity.js
export const REPLICA_SIZES = [0.1, 0.2, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]
export const RUNTIME_VERSIONS = { Edge: ['4.10', '4.9'], LTS: ['4.9', '4.6'] } // sample versions
export const TIME_ZONES = { UTC: 0, 'America/New_York': -300, 'Europe/London': 0, 'Asia/Kolkata': 330 } // offsets of November
export const LOG_LEVELS = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG']
export const OPERATORS = ['Above', 'Below', 'Above or equal to', 'Below or equal to', 'Equal to']
export const APP_METRICS = ['Message Count', 'Message Error Count', 'Average Response Time', 'CPU Utilization', 'Memory Utilization', 'Thread Count']
export const API_METRICS = ['Total Request Count', 'Average Response Time', 'Response Codes', 'Policy Violations']
export const MON_SEVERITIES = ['Low', 'Medium', 'High', 'Critical']
export const API_ALERT_TYPES = ['Policy Violation', 'Request Count', 'Response Code', 'Response Time']
export const API_ALERT_CODES = [400, 401, 403, 404, 408, 500, 502, 503]
export const RM_SEVERITIES = ['Info', 'Warning', 'Critical']
export const RM_CONDITIONS = ['Deployment success', 'Deployment failure', 'Replica not ready']

const pad = (n) => String(n).padStart(2, '0')
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const dateOf = (t) => new Date(BASE + t)
export const timeText = (t) => `${pad(dateOf(t).getUTCHours())}:${pad(dateOf(t).getUTCMinutes())}:${pad(dateOf(t).getUTCSeconds())}`
export const dateText = (t) => `${dateOf(t).getUTCFullYear()}-${pad(dateOf(t).getUTCMonth() + 1)}-${pad(dateOf(t).getUTCDate())}`
export const stamp = (t) => `${dateText(t)} ${timeText(t)}`
export const dayText = (t) => `${DAYS[dateOf(t).getUTCDay()]} ${dateText(t)} ${timeText(t).slice(0, 5)}`

export const at = (days, hours = 0, minutes = 0) => days * DAY + hours * HOUR + minutes * MINUTE

// ---------- state ----------

export const newPlatform = (extra = {}) => ({
  clock: at(1, 9),
  env: 'Sandbox',
  nextId: 1,
  creds: {
    Sandbox: { id: 'sbx-4f1c9a', secret: 'sbx-secret-7d20' },
    Production: { id: 'prd-81b0e2', secret: 'prd-secret-c4aa' },
  },
  projects: [],
  assets: [],
  studio: [],
  apps: [],
  apis: [],
  clients: [],
  queues: [],
  rmAlerts: [],
  monAlerts: [],
  mail: [],
  events: [],
  traffic: [],
  gateways: {},
  seen: {},
  ...extra,
})

const edit = (state, fn) => {
  const s = deepClone(state)
  fn(s)
  return s
}
const idOf = (s, prefix) => `${prefix}${s.nextId++}`
export const appNamed = (s, name, env = s.env) => s.apps.find((a) => a.name === name && a.env === env)
export const apiById = (s, id) => s.apis.find((a) => a.id === String(id))
export const mark = (state, key) => (state.seen[key] ? state : edit(state, (s) => void (s.seen[key] = s.clock)))

// Logs, properties and schedules a lab needs before it starts
export const newApp = (name, extra = {}) => ({
  name,
  pkg: name,
  jar: `${name}-1.0.0-mule-application.jar`,
  env: 'Sandbox',
  target: 'Shared Space',
  channel: 'LTS',
  version: '4.9',
  java: '17',
  replicas: 1,
  vCores: 0.1,
  model: 'Rolling update',
  cluster: false,
  objectStore: true,
  publicEndpoint: true,
  props: {},
  secrets: {},
  status: 'Running',
  config: 1,
  updated: 0,
  error: null,
  logs: [],
  schedules: schedulesOf(extra.pkg ?? name, 0),
  ...extra,
})
// The replicas keep their names when only their number changes: app.podConfig is the configuration they started with,
// kept by an update that only scales. Any other update starts new replicas with new names.
export const podConfigOf = (app) => app.podConfig ?? app.config
export const replicaName = (app) => `${app.name.slice(0, 18)}-${(app.name.length * 7919 + podConfigOf(app) * 31).toString(16).slice(0, 5)}-x2k9p`
// An application on the company's own servers is reached through the company's own load balancer
const dcOf = (app) => `https://${app.name}-lab1a2.dc-${app.env === 'Sandbox' ? 'sbx' : 'prd'}.brightmart.lab`
export const endpointOf = (app) => (app.targetType ? dcOf(app) : app.rtf ? rtfEndpoint(app) : `https://${app.name}-lab1a2.${app.env === 'Sandbox' ? 'sbx' : 'prd'}.usa-e2.cloudhub.example`)
// Each application also has an address that only other applications of the network reach
export const internalOf = (app) => (app.targetType ? `${dcOf(app)}/api` : `https://${app.name}-lab1a2.internal-${app.env === 'Sandbox' ? 'sbx' : 'prd'}.usa-e2.cloudhub.example/api`)
export const propsOf = (app) => ({ ...app.props, ...app.secrets })
// The memory of one CloudHub 2.0 replica (app.mem[replica]): an in-memory cache, an object store with persistent false,
// a VM queue that is not persistent. Each replica has its own, and a restart or redeploy of the replica empties it. In
// Runtime Cluster Mode the replicas share it, the way a Mule cluster shares its in-memory stores; a redeploy still
// empties it. A persistent object store with Object Store V2 is app.store, shared by every replica.
export const replicaMemory = (app, r = 1) => ((app.mem ??= {})[app.cluster ? 'cluster' : r] ??= {})
// The platform restarts one replica, for example after a node of the shared space was replaced
export const restartReplica = (state, name, r = 1, why = 'The node of the replica was replaced.') =>
  edit(state, (s) => {
    const app = appNamed(s, name)
    if (!app || app.status !== 'Running' || app.targetType) return
    const id = replicaIds(replicaName(app), app.replicas)[r - 1] ?? replicaName(app)
    if (app.mem && !(app.cluster && app.replicas > 1)) delete app.mem[app.cluster ? 'cluster' : r]
    log(s, app, [line('WARN', `Replica ${id} restarted. ${why}`), info(`Starting replica ${id}`), info(`Application ${app.name} started`)])
    app.restarts = (app.restarts ?? 0) + 1
  })
// `store` is what the application keeps between runs, such as a watermark. A package says with volatileStore() when
// that store lives in memory, so a restart or redeploy empties it.
// every database call of an app is drawn in Visualizer as a link from the app to that database
const DB_CALLS = ['select', 'insert', 'update', 'delete', 'bulkInsert', 'executeDdl', 'transaction']
function linkedDb(s, app) {
  const db = dbCtx(s, app)
  const out = { ...db }
  for (const k of DB_CALLS) {
    if (typeof db[k] !== 'function') continue
    out[k] = (name, ...rest) => {
      const r = db[k](name, ...rest)
      linked(s, app.name, `${name} database`, app.env, r?.ok ? 200 : r?.hung ? 504 : 500, r?.ms ?? 0)
      return r
    }
  }
  return out
}

const ctxOf = (s, app, extra = {}) => {
  const network = networkCtx(s, app)
  return { app, props: propsOf(app), now: s.clock, store: app.store ?? {}, systems: systemsCtx(s, s.network ? { ...app, outboundIp: network.egress } : app), kafka: kafkaCtx(s, app, extra.node), db: linkedDb(s, app), mailbox: mailboxCtx(s, app), serviceBus: serviceBusCtx(s, app), jms: jmsCtx(s, app), network, xml: app.xml ? parseMule(app.xml) : null, salesforce: salesforceCtx(s, app), sap: sapCtx(s, app), b2b: b2bCtx(s, app), epic: epicCtx(s, app), hl7: hl7Ctx(s, app), workday: workdayCtx(s, app), servicenow: servicenowCtx(s, app), snowflake: snowflakeCtx(s, app), aws: awsCtx(s, app), msgraph: msgraphCtx(s, app), shopify: shopifyCtx(s, app), ...extra }
}

function schedulesOf(pkg, now) {
  return (packageOf(pkg)?.schedules ?? []).map((x) => ({ ...x, at: now + (x.type === 'fixed' ? everyMs(x) : 0), busyUntil: 0, last: null }))
}

// `node` is the server that wrote the line, for an application on the company's own servers
const log = (s, app, lines, t = s.clock, node) => {
  for (const l of lines) app.logs.push({ t, level: l.level, text: l.text, logger: l.logger, config: app.config, pod: replicaName(app), ...(node && { node }) })
  if (app.logs.length > MAX_LOGS) app.logs.splice(0, app.logs.length - MAX_LOGS)
}
const event = (s, e) => {
  s.events.push({ t: s.clock, ...e })
  if (s.events.length > MAX_EVENTS) s.events.splice(0, s.events.length - MAX_EVENTS)
}
const mail = (s, to, subject, body, source) => {
  s.mail.push({ t: s.clock, to, subject, body, source })
  if (s.mail.length > 40) s.mail.shift()
}

// ---------- schedules ----------

const UNITS = { milliseconds: 1, seconds: 1000, minutes: MINUTE, hours: HOUR, days: DAY }
export const UNIT_NAMES = Object.keys(UNITS)
export const everyMs = (x) => Number(x.value) * UNITS[x.unit]

const DOW = { SUN: 1, MON: 2, TUE: 3, WED: 4, THU: 5, FRI: 6, SAT: 7 }
function fieldOk(field, value, min, names = {}) {
  const number = (x) => names[x.toUpperCase()] ?? Number(x)
  return field.split(',').some((part) => {
    if (part === '*' || part === '?') return true
    const [range, step] = part.split('/')
    const [from, to] = range === '*' ? [min, Infinity] : range.includes('-') ? range.split('-').map(number) : [number(range), step ? Infinity : number(range)]
    return value >= from && value <= to && (!step || (value - from) % Number(step) === 0)
  })
}
const PART = /^(\*|\?|[A-Za-z]{3}|\d+)(-([A-Za-z]{3}|\d+))?(\/\d+)?(,(\*|[A-Za-z]{3}|\d+)(-([A-Za-z]{3}|\d+))?(\/\d+)?)*$/
export function cronError(text) {
  const f = String(text).trim().split(/\s+/)
  if (f.length < 6 || f.length > 7) return 'A cron expression has 6 or 7 fields: seconds, minutes, hours, day of month, month, day of week, and an optional year.'
  return f.every((x) => PART.test(x)) ? null : 'This cron expression has a field that cannot be read.'
}
// the lab clock moves in whole minutes, so the seconds field is not read
export function cronMatches(text, tz, t) {
  if (cronError(text)) return false
  const [, min, hour, dom, month, dow] = text.trim().split(/\s+/)
  const d = dateOf(t + (TIME_ZONES[tz] ?? 0) * MINUTE)
  return fieldOk(min, d.getUTCMinutes(), 0) && fieldOk(hour, d.getUTCHours(), 0) && fieldOk(dom, d.getUTCDate(), 1) && fieldOk(month, d.getUTCMonth() + 1, 1) && fieldOk(dow, d.getUTCDay() + 1, 1, DOW)
}
const minuteAfter = (t) => Math.floor(t / MINUTE) * MINUTE + MINUTE
export function nextRun(schedule, now) {
  if (!schedule.enabled) return null
  if (schedule.type === 'fixed') return schedule.at
  for (let t = minuteAfter(now); t <= now + MAX_STEP; t += MINUTE) if (cronMatches(schedule.value, schedule.tz, t)) return t
  return null
}
const EVERY = { '0 * * * * ?': 'Every minute' }
export const scheduleText = (x) => (x.type === 'fixed' ? `Every ${x.value} ${Number(x.value) === 1 ? x.unit.slice(0, -1) : x.unit}` : (EVERY[x.value] ?? `${x.value} (${x.tz})`))

function runJob(s, app, schedule, manual = false, node) {
  const now = s.clock
  if (schedule.noOverlap && now < schedule.busyUntil) {
    log(s, app, [info(`Flow '${schedule.flow}' is already running and 'disallowConcurrentExecution' is set to 'true'. Execution skipped.`, 'org.mule.runtime.core.internal.construct.FlowBackPressure')], s.clock, node)
    schedule.skipped = (schedule.skipped ?? 0) + 1
    event(s, { k: 'skip', app: app.name, env: app.env, fl: schedule.flow })
    return
  }
  const result = inSide(s, app.env, () => packageOf(app.pkg).run[schedule.flow](ctxOf(s, app, { node, backend: (id) => backendOf(s, app, id) })))
  log(s, app, result.log, s.clock, node)
  schedule.busyUntil = now + result.ms
  schedule.last = { t: now, ok: result.ok, manual, error: result.errorType ?? null }
  event(s, { k: 'job', app: app.name, env: app.env, fl: schedule.flow, s: result.ok ? 'ok' : 'failed', ms: result.ms, e: result.errorType, n: result.errors ?? (result.ok ? 0 : 1), hp: result.heap })
  if (result.batch) {
    app.batch = { ...result.batch, t: now }
    recordBatch(s, app, batchInstanceOf(result.batch, { app, flow: schedule.flow, now, ms: result.ms, ok: result.ok, taken: app.batches ?? [] }))
  }
  if (result.store) app.store = { ...app.store, ...result.store }
  // the broker refuses a publish with credentials that match no client app: nothing is sent or moved
  const mqDenied = (result.send || result.move) && mqAuthError(s, app)
  if (mqDenied) log(s, app, [line('ERROR', `Publish to queue ${result.send?.queue ?? result.move.to} failed. ${mqDenied}`, 'org.mule.extension.mq.internal.AnypointMqPublisher')], s.clock, node)
  else if (result.send) result.send.bodies.forEach((body, i) => put(s, result.send.queue, body, result.send.groups?.[i]))
  if (result.move && !mqDenied) {
    const from = s.queues.find((q) => q.name === result.move.from)
    for (const m of from?.messages.splice(0) ?? []) put(s, result.move.to, m.body)
  }
  if (result.mail) for (const m of [].concat(result.mail)) mail(s, m.to, m.subject, m.body, m.source ?? app.name)
  if (result.restart) {
    log(s, app, [line('FATAL', 'JVM exited after OutOfMemoryError. The replica is restarted.'), info(`Application ${app.name} started`)])
    app.restarts = (app.restarts ?? 0) + 1
    if (app.mem && !(app.cluster && app.replicas > 1)) delete app.mem[app.cluster ? 'cluster' : (result.replica ?? 1)]
  }
}
const line = (level, text, logger = 'com.mulesoft.cloudhub.runtime') => logLine(level, text, logger)

// ---------- batch job instances ----------

// Batch events live in their own list, so they do not count as messages in the Monitoring metrics
const MAX_BATCH_EVENTS = 200
const batchEvent = (s, e) => {
  s.batchEvents ??= []
  s.batchEvents.push({ t: s.clock, ...e })
  if (s.batchEvents.length > MAX_BATCH_EVENTS) s.batchEvents.splice(0, s.batchEvents.length - MAX_BATCH_EVENTS)
}
function recordBatch(s, app, inst) {
  app.batches = addInstance(app.batches, inst)
  // `end` and `s` are where the instance will finish unless someone stops it
  batchEvent(s, { k: 'batch', app: app.name, env: app.env, job: inst.job, id: inst.id, end: inst.end, s: inst.status, n: inst.failed })
}
// The kept instances of an application, newest first
export const batchHistory = (s, name, env = s.env) => appNamed(s, name, env)?.batches ?? []
// Stop of an executing instance from the batch view. `app` is the application or its name.
export const stopBatch = (state, app, instanceId) =>
  edit(state, (s) => {
    const a = appNamed(s, typeof app === 'string' ? app : app?.name, typeof app === 'string' ? s.env : (app?.env ?? s.env))
    const i = a?.batches?.findIndex((x) => x.id === instanceId) ?? -1
    const stopped = i >= 0 ? stopInstance(a.batches[i], s.clock) : null
    if (!stopped) return
    a.batches[i] = stopped
    const x = a.schedules.find((y) => y.flow === stopped.flow)
    if (x && x.busyUntil > s.clock) x.busyUntil = s.clock
    log(s, a, [info(`Stopping execution of instance '${stopped.id}' of job '${stopped.job}'. Records processed: ${stopped.processed}. Successful records: ${stopped.successful}. Failed records: ${stopped.failed}. ${stopped.total - stopped.processed} records were not processed.`, 'com.mulesoft.mule.runtime.module.batch.engine.DefaultBatchEngine')])
    batchEvent(s, { k: 'batch-stop', app: a.name, env: a.env, job: stopped.job, id: stopped.id, s: 'STOPPED', n: stopped.failed })
  })

// `group` is the Message Group ID that a publisher sets for a FIFO queue; none means the default group
function put(s, queue, body, group) {
  const q = s.queues.find((x) => x.name === queue)
  if (q) q.messages.push({ id: idOf(s, 'm-'), body, deliveries: 0, t: s.clock, ...(isFifo(q) && { group: String(group ?? '').trim() || DEFAULT_GROUP }) })
}

// Anypoint MQ: the connector gets an access token with the client ID and secret of a client app of its environment
// before it publishes or consumes. An app that names no client ID (mq.clientId) is not checked, so the older labs that
// set none keep working. Returns the error text, or null when the credentials match a client app.
// lab made: the wording of the 401 the broker answers.
const MQ_ERROR = 'ANYPOINT-MQ:CONNECTIVITY'
export function mqAuthError(s, app) {
  const p = propsOf(app)
  const id = String(p['mq.clientId'] ?? '').trim()
  if (!id) return null
  const secret = String(p['mq.clientSecret'] ?? '').trim()
  const c = clientApps(s, app.env).find((x) => x.clientId === id)
  if (c && c.clientSecret === secret) return null
  const url = String(p['mq.url'] ?? 'https://mq-us-east-1.anypoint.mulesoft.com/api/v1').trim().replace(/\/$/, '')
  return `${MQ_ERROR}: Unable to get an access token from ${url}/authorize: 401 Unauthorized. {"error":"invalid_client","error_description":"Client authentication failed: ${c ? 'the client secret is not valid' : `no client app with the client ID ${id.slice(0, 4)}... in environment ${app.env}`}"}`
}
// a publish that the broker refuses raises the error in the flow
class MqDenied extends Error {}
const mqPut = (s, app, queue, body, group) => {
  const gone = mqAuthError(s, app)
  if (gone) {
    linked(s, app.name, queue, app.env, 401, 5)
    throw new MqDenied(gone)
  }
  put(s, queue, body, group)
  linked(s, app.name, queue, app.env, 200, 5)
}

function consumeQueues(s) {
  for (const app of s.apps.filter((a) => a.status === 'Running' && packageOf(a.pkg)?.consume && (!a.targetType || liveNodes(s, a).length > 0))) {
    const pkg = packageOf(app.pkg)
    const q = s.queues.find((x) => x.name === propsOf(app)[pkg.consumes])
    // the Subscriber cannot connect with credentials the broker refuses: it takes nothing, and says so once
    const denied = q ? mqAuthError(s, app) : null
    if (denied) {
      const key = `${app.config}|${denied}`
      if (app.mqDenied !== key) log(s, app, [line('ERROR', `Subscriber of queue ${q.name} cannot connect. ${denied}`, 'org.mule.extension.mq.internal.AnypointMqSubscriber')])
      app.mqDenied = key
      continue
    }
    delete app.mqDenied
    if (!q?.messages.length) continue
    // a package with a rate takes that many messages a minute per replica, and the rest waits
    // locked (in flight) messages are skipped; a FIFO group waits behind its in-flight message
    const free = deliverable(q, q.messages, s.clock)
    const now = pkg.rate ? free.slice(0, pkg.rate * app.replicas) : free
    q.messages = q.messages.filter((m) => !now.includes(m))
    // a queue without a set number of attempts uses the default of Anypoint MQ, so the loop always ends
    const attempts = attemptsOf(q)
    const ctx = () =>
      ctxOf(s, app, {
        backend: (id) => backendOf(s, app, id),
        put: (queue, body, group) => mqPut(s, app, queue, body, group),
        queue: { name: q.name, lockMs: lockTtlOf(q), fifo: isFifo(q) },
      })
    const back = []
    const held = new Set()
    for (const m of now) {
      // a FIFO message waits behind the failed message of its group until that one is acknowledged or has left the queue
      if (isFifo(q) && held.has(groupOf(m))) {
        back.push(m)
        continue
      }
      // a message past its attempts on a queue with no dead letter queue: Anypoint MQ keeps redelivering it until its
      // TTL ends. The lab gives it one delivery per back off and logs that delivery once (see below).
      const again = (m.deliveries ?? 0) >= attempts
      let done = false
      while (!done) {
        m.deliveries = (m.deliveries ?? 0) + 1
        const result = inSide(s, app.env, () => pkg.consume(ctx(), m))
        linked(s, q.name, app.name, app.env, result.ok ? 200 : 500, 120)
        event(s, { k: 'msg', app: app.name, env: app.env, fl: result.flow ?? result.error?.flow ?? 'order-events-flow', s: result.ok ? 'ok' : 'failed', ms: 120, e: result.errorType, n: result.ok ? 0 : 1 })
        if (result.ok) {
          log(s, app, result.log)
          done = true
        } else {
          // the same error ten times would fill the log, so the lab writes the first and the last attempt
          if (again) log(s, app, [warn(`Message ${m.id}, redelivery ${m.deliveries}. The queue ${q.name} has no dead letter queue, so the message comes back until its TTL ends. ${result.errorType ?? result.error?.type ?? 'Error'}: ${result.error?.message ?? 'the flow failed'}`)])
          else if (m.deliveries === 1 || m.deliveries >= attempts) log(s, app, [warn(`Message ${m.id}, delivery attempt ${m.deliveries}`), muleError(result.error)])
          if (m.deliveries >= attempts) {
            const dlq = s.queues.find((x) => x.name === q.dlq)
            if (dlq) dlq.messages.push({ ...m, from: q.name, t: s.clock })
            else {
              // lab made back off: the acknowledgement timeout of the queue, doubled for each redelivery, at most an hour
              const k = Math.max(0, m.deliveries - attempts)
              m.lockedUntil = s.clock + Math.min((q.lockTtl ?? 2 * MINUTE) * 2 ** Math.min(k, 5), HOUR)
              back.push(m)
              held.add(groupOf(m))
            }
            done = true
          }
        }
      }
    }
    // back at the head of the queue, so a FIFO group keeps its order behind the message
    if (back.length) q.messages = [...back, ...q.messages]
  }
}

// ---------- API gateway ----------

// What the runtime of an application has agreed with API Manager
export function pairing(s, app) {
  if (!app?.autodiscovery) return { state: 'none' }
  const props = propsOf(app)
  const creds = s.creds[app.env]
  const id = app.autodiscovery.apiId.replace(/^\$\{(.+)\}$/, (_, key) => props[key] ?? '')
  if (props['anypoint.platform.client_id'] !== creds.id || props['anypoint.platform.client_secret'] !== creds.secret)
    return { state: 'credentials', id, text: 'API Manager answered 401 Unauthorized. Check anypoint.platform.client_id and anypoint.platform.client_secret of this environment.' }
  const api = s.apis.find((a) => a.id === id && a.env === app.env)
  if (!api) return { state: 'unknown', id, text: `API ID ${id || '(empty)'} was not found in API Manager for the environment ${app.env}.` }
  return { state: 'paired', id, api }
}

export function apiStatus(s, api) {
  if (api.runtime === FLEX_RUNTIME) return flexApiStatus(s, api)
  const live = s.apps.some((a) => a.env === api.env && servingOf(a) && pairing(s, servingOf(a)).api?.id === api.id)
  return live ? 'Active' : api.seen ? 'Inactive' : 'Unregistered'
}

function gatewayConfig(s, api) {
  const contracts = api.contracts.map((c) => {
    const client = s.clients.find((x) => x.name === c.client)
    return { name: c.client, clientId: client?.clientId ?? '', clientSecret: client?.clientSecret ?? '', tier: c.tier, contract: c.status }
  })
  return { policies: api.policies, automated: [], tiers: api.tiers, apps: contracts, topology: newTopology() }
}

// The last calls between two applications, or an application and a backend, for the Visualizer
function linked(s, from, to, env, status, ms) {
  s.links ??= {}
  const link = (s.links[`${env}|${from}>${to}`] ??= [])
  link.push([s.clock, status, ms])
  if (link.length > 15) link.shift()
}

function backendOf(s, app, id) {
  const be = { up: true, ms: BACKENDS[id].ms, ...s.backends?.[id] }
  linked(s, app.name, id, app.env, be.up ? 200 : 500, be.ms)
  return be
}
export const setBackend = (state, id, patch) => edit(state, (s) => void (s.backends = { ...s.backends, [id]: { ...s.backends?.[id], ...patch, t: s.clock } }))

const ENV_OF = { sbx: 'Sandbox', prd: 'Production' }
// An application calls another one by its address. The answer has an error type, the way the HTTP Request operation has.
function invoke(s, from, key, req, timeout, cid) {
  const url = String(propsOf(from)[key] ?? '')
  const [, name, place, env] = url.match(/^https?:\/\/([a-z0-9-]+)-lab1a2\.(internal-|dc-)?(sbx|prd)\./) ?? []
  const internal = place === 'internal-'
  const target = name && appNamed(s, name, ENV_OF[env])
  const result = (r) => {
    linked(s, from.name, name ?? url, from.env, r.status ?? 0, r.ms)
    return { url, method: req.method, path: req.path, ...r }
  }
  if (!target) return result({ error: 'HTTP:CONNECTIVITY', text: `Couldn't connect. The host of ${url || key} cannot be resolved`, ms: 30 })
  if (!internal && !target.publicEndpoint) return result({ error: 'HTTP:CONNECTIVITY', text: 'Connection refused. The application has no public endpoint', ms: 30 })
  const client = s.clients.find((c) => c.clientId === req.clientId)?.name
  const r = callApp(s, target, { ...req, client, cid, inside: true })
  if (r.ms > timeout) return result({ error: 'HTTP:TIMEOUT', text: `Timeout exceeded after ${timeout} ms`, ms: timeout, status: 504 })
  if (r.status < 400) return result({ status: r.status, ms: r.ms, body: r.body })
  const names = { 400: 'BAD_REQUEST', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 429: 'TOO_MANY_REQUESTS', 500: 'INTERNAL_SERVER_ERROR', 502: 'BAD_GATEWAY', 503: 'SERVICE_UNAVAILABLE', 504: 'GATEWAY_TIMEOUT' }
  // a conflict of the shop (not enough stock, an order that moved on) and a declined payment keep their name and their
  // message on the way back
  const conflict = (r.status === 409 || r.status === 402) && s.shop
  const name_ = conflict ? (r.status === 402 ? 'PAYMENT_REQUIRED' : 'CONFLICT') : names[r.status] ?? 'INTERNAL_SERVER_ERROR'
  return result({ error: `HTTP:${name_}`, text: `${name_.toLowerCase().replace(/_/g, ' ')} (${r.status})`, status: r.status, ms: r.ms, ...(conflict && { body: r.body }) })
}
const newCid = (s) => `${((s.nextId++ * 2654435761) >>> 0).toString(16).padStart(8, '0')}-c7a1-11f1`

function callApp(s, target, req) {
  // during a rolling update the replicas of the previous configuration answer
  const app = servingOf(target) ?? target
  // servingOf gives a copy during a rolling update: the round robin counter and the replica memory live on the real
  // replicas, which are app.serving then
  const real = app && app !== target && target.serving ? target.serving : app
  const pkg = app && packageOf(app.pkg)
  const cid = pkg?.traced ? (req.cid ?? newCid(s)) : undefined
  if (app && !req.inside && !app.publicEndpoint) return { status: 0, ms: 0, body: 'Connection refused. This application has no public endpoint.', policy: null, trace: [], headers: [], api: null }
  // observability: the span of this request for the traces, and the time a blocking log appender adds
  const span = spanStart(s, app, req, cid)
  const done = (r) => {
    r = { ...r, ms: (r.ms ?? 5) + answered(s, span, app, r) }
    const api = pairing(s, app).api
    event(s, { k: 'in', app: app?.name, env: app?.env, api: api?.id, m: req.method, p: req.path, s: r.status, ms: r.ms ?? 5, c: req.client ?? '', e: r.error, pol: r.policy, fl: r.flow })
    return { status: r.status, ms: r.ms ?? 5, body: r.body ?? '', policy: r.policy ?? null, trace: r.trace ?? [], headers: [...(r.headers ?? []), ...(cid ? [['X-Correlation-ID', cid]] : [])], api: api?.id ?? null, cid }
  }
  if (!app || app.status !== 'Running') return done({ status: 503, body: '{"error":"Service Unavailable"}', error: 'NO_APPLICATION' })
  // on the company's own servers the load balancer of the company sends each request to a server where the app runs
  let node
  if (app.targetType) {
    const live = liveNodes(s, app)
    if (live.length === 0) return done({ status: 503, body: '{"error":"Service Unavailable. No server behind the load balancer answers."}', error: 'NO_SERVER' })
    real.rr = ((real.rr ?? -1) + 1) % live.length
    node = live[real.rr].agent.name
  }
  // CloudHub 2.0: the ingress spreads requests round robin over the replicas. Source: cloudhub-2/ch2-architecture.
  let replica = 1
  if (!app.targetType && app.replicas > 1) {
    real.rr = ((real.rr ?? -1) + 1) % app.replicas
    replica = real.rr + 1
  }
  // a replica that is not ready gets no request: the next one that is ready takes it. One that is ready but broken answers
  // with its error (app.pods, see platform-replicas.js).
  if (app.pods?.length) {
    const ready = app.pods.map((p, i) => (p.ready ? i : -1)).filter((i) => i >= 0)
    if (!ready.length) return done({ status: 503, body: '{"error":"Service Unavailable. No replica is ready."}', error: 'NO_REPLICA' })
    if (!app.pods[replica - 1]?.ready) replica = (ready.find((i) => i + 1 > replica) ?? ready[0]) + 1
    const pod = app.pods[replica - 1]
    pod.served = (pod.served ?? 0) + 1
    if (pod.fails) {
      if (!pod.lastLog || s.clock - pod.lastLog >= 10 * MINUTE) {
        pod.lastLog = s.clock
        log(s, app, [line('ERROR', pod.fails.log, pod.fails.logger)], s.clock, pod.id)
      }
      return done({ status: pod.fails.status, ms: pod.fails.ms ?? 3000, error: pod.fails.error, flow: pod.fails.flow, body: JSON.stringify({ message: pod.fails.text ?? 'Bad Gateway' }) })
    }
  }
  const pair = pairing(s, app)
  if (pair.state === 'credentials' || pair.state === 'unknown') return done({ status: 503, body: '{"error":"API is not available. The gateway is waiting for its policies."}', error: 'GATEKEEPER' })
  let extra = {}
  if (pair.state === 'paired') {
    const result = send(gatewayConfig(s, pair.api), s.gateways[pair.api.id] ?? newRuntime(), { method: req.method, ip: req.ip ?? '10.1.2.3', clientId: req.clientId ?? '', clientSecret: req.clientSecret ?? '', basicUser: '', basicPassword: '', token: req.token || 'none', scopes: req.scopes ?? '', authServer: req.authServer || 'ok', path: req.path, headers: req.headers ?? [], body: req.body ?? '' }, s.clock + (req.offset ?? 0))
    s.gateways[pair.api.id] = result.runtime
    extra = { trace: result.trace, headers: result.responseHeaders }
    if (!result.reachedBackend) {
      const policy = result.trace.at(-1)?.policy ?? 'Policy'
      return done({ status: result.status, ms: 4, policy, body: `{"error":"${result.status === 429 ? 'Quota has been exceeded' : result.status === 401 ? 'Invalid client id or secret' : 'Request rejected'}"}`, ...extra })
    }
  }
  const perMinute = s.traffic.filter((x) => x.app === app.name && x.env === app.env).reduce((n, x) => n + x.perMinute, 0)
  const lines = []
  const say = (text) => lines.push(info(`event:${cid} ${text}`))
  say(`${req.method} ${req.path} received`)
  // the stock of the shop is what SAP has available, also after a goods movement made elsewhere
  if (app.env === 'Sandbox' && s.shop?.stock && s.sap?.materials) {
    const open = openQtys(s.sap)
    for (const sku of Object.keys(s.shop.stock)) if (s.sap.materials[sku]) s.shop.stock[sku] = availableOf(s.sap, sku, open)
  }
  const ctx = ctxOf(s, app, {
    node,
    cid,
    perMinute,
    replica,
    // the data of the Brightmart web shop, once it has been used (platform-shop.js); both apps of the shop use Sandbox
    ...(app.env === 'Sandbox' && s.shop && { shop: s.shop, sor: s.systemsOfRecord, day: dateText }),
    memory: () => replicaMemory(real, replica),
    say,
    backend: (id) => backendOf(s, app, id),
    put: (queue, body, group) => mqPut(s, app, queue, body, group),
    call(key, call, timeout) {
      const a = invoke(s, app, key, { ...call, traced: req.traced, offset: req.offset }, timeout, cid)
      say(`Called ${a.url}${a.path}, ${a.error ?? a.status} in ${a.ms} ms`)
      return a
    },
  })
  let r
  try {
    r = inSide(s, app.env, () => pkg.handle?.(ctx, req)) ?? { status: 404, ms: 3, body: '' }
  } catch (e) {
    if (!(e instanceof MqDenied)) throw e
    // the flow has no error handler for it, so the default one answers 500 with the error description
    r = { status: 500, ms: 180, body: e.message, error: MQ_ERROR, log: [line('ERROR', `Message: ${e.message}\nError type: ${MQ_ERROR}\nElement: anypoint-mq:publish`, 'org.mule.runtime.core.internal.exception.OnErrorPropagateHandler')] }
  }
  say(`Answered ${r.status} in ${r.ms} ms`)
  // steady traffic that works would fill the log, so its lines are written for failures and for calls of the API client
  // a line of one replica of several carries the name of that replica
  const where = node ?? (replica > 1 || app.replicas > 1 ? replicaIds(replicaName(app), app.replicas)[replica - 1] : undefined)
  if (pkg.traced && (req.traced || r.status >= 500)) log(s, app, lines, s.clock, where)
  if (r.log) log(s, app, pkg.traced ? r.log.map((l) => ({ ...l, text: `event:${cid} ${l.text}` })) : r.log, s.clock, where)
  return done({ ...r, ...extra, ...(node && { headers: [...(extra.headers ?? r.headers ?? []), ['X-Lab-Server', node]] }) })
}

// A request from the API client. `url` is the endpoint of an application, with /api in front of the resource path.
export function callApi(state, { env, app, ...req }) {
  let response
  const next = edit(state, (s) => {
    response = callApp(s, appNamed(s, app, env), { ...req, cid: req.cid || undefined, traced: true })
    s.clock += 100
    s.lastCalls = [...(s.lastCalls ?? []), { t: s.clock, app, env, method: req.method, path: req.path, status: response.status, ms: response.ms, cid: response.cid }].slice(-30)
    checkAlerts(s)
  })
  return { state: next, response }
}

// ---------- deployments ----------

export const NAME_RULE = /^[a-z0-9](?:[a-z0-9-]{1,40})[a-z0-9]$/i

export function deployErrors(state, form, existing) {
  const errors = []
  if (!NAME_RULE.test(form.name)) errors.push('An application name has 3 to 42 letters, digits and dashes.')
  if (!existing && appNamed(state, form.name)) errors.push(`The name ${form.name} is already in use in ${state.env}.`)
  if (!form.pkg) errors.push('Choose an application file.')
  // the release gate of a lab with state.release.gate on: a Production deploy needs an approved change in its window
  const gate = releaseGateError(state, form)
  if (gate) errors.push(gate)
  if (form.targetType) {
    if (!hybridTargets(state, state.env).some((t) => t.name === form.target && t.type === form.targetType)) errors.push(`There is no ${form.targetType.toLowerCase()} named ${form.target} in ${state.env}.`)
  } else if (!(form.replicas >= 1 && form.replicas <= 8)) errors.push('The replica count is 1 to 8.')
  if (form.rtf) errors.push(...rtfDeployErrors(state, form))
  return errors
}

// Why an application cannot start: a property it misses, or a server whose runtime is older than the application needs
function startError(s, app, server) {
  const need = packageOf(app.pkg).minMule
  if (server && need && versionCompare(server.runtime, need) < 0) return `This application needs Mule runtime ${need} or newer. The server ${server.agent?.name ?? server.host} runs ${server.runtime}.`
  return inSide(s, app.env, () => packageOf(app.pkg).boot?.(ctxOf(s, app, { node: server?.agent?.name }))) ?? null
}
// a version error is the lab's own wording; a missing property reads like the runtime's exception
const failLine = (app, gone) => line('ERROR', `Failed to deploy artifact [${app.name}]\n${/needs Mule runtime/.test(gone) ? gone : `org.mule.runtime.deployment.model.api.DeploymentInitException: ConfigurationPropertiesException: ${gone}`}`, 'org.mule.runtime.module.deployment')

// The agent of one server gets the application, writes it to MULE_HOME\apps and the runtime starts it
function deployOnServer(s, app, server) {
  const gone = startError(s, app, server)
  log(s, app, [info(`Deploying ${app.jar} to ${server.agent.name}`, 'com.mulesoft.agent'), info(`Initializing app '${app.name}'`, 'org.mule.runtime.deployment')], s.clock, server.agent.name)
  log(s, app, [gone ? failLine(app, gone) : info(`Started app '${app.name}'`, 'org.mule.runtime.deployment')], s.clock, server.agent.name)
  serverLog(s, server, gone ? 'ERROR' : 'INFO', gone ? `Failed to deploy artifact [${app.name}]. ${gone}` : `Started app '${app.name}' from ${app.jar}`)
  if (app.behind) delete app.behind[server.agent.name]
  server.apps[app.name] = { jar: app.jar, managed: true, config: app.config, status: gone ? 'failed' : 'deployed', error: gone }
  app.nodes[server.agent.name] = gone ? 'Failed' : 'Started'
}
// The status of an application on the company's servers comes from its servers
function settleNodes(app) {
  const states = Object.values(app.nodes ?? {})
  const failed = Object.entries(app.nodes ?? {}).find(([, x]) => x === 'Failed')
  app.status = states.includes('Started') ? 'Running' : failed ? 'Failed' : 'Waiting'
  app.error = failed ? `Failed on ${failed[0]}. Read the logs of that server.` : null
}

// The vCores of the environment are used up (state.subscription): the configuration waits, and the replicas of the one that
// runs keep serving. It starts by itself when vCores come free (retryPending).
function holdApp(s, app, hold) {
  const text = holdText(app, hold)
  const fresh = app.status !== 'Pending' || app.error !== text
  app.status = 'Pending'
  app.error = text
  if (fresh) {
    log(s, app, [line('WARN', `Config ${app.config} is Pending. ${text}`)])
    deployAlerts(s, app, 'Deployment failure', text)
  }
  const entry = app.history?.findLast((h) => h.config === app.config)
  if (entry) entry.result = 'Pending'
}
function retryPending(s) {
  for (const app of s.apps)
    if (app.status === 'Pending' && !capacityHold(s, app)) {
      app.status = 'Starting'
      app.error = null
      boot(s, app)
    }
}
// the vCores of the environments of the subscription (Access Management, Subscription)
export function setVcores(state, alloc) {
  const r = setAllocations(state, alloc)
  if (r.errors.length) return r
  return { state: edit(r.state, (s) => void retryPending(s)), errors: [] }
}
// The replicas of an application whose package says how one of them can fail (replicaFault): one entry each, kept in app.pods.
function settlePods(s, app) {
  const hook = packageOf(app.pkg).replicaFault
  if (!hook || app.status !== 'Running' || app.rtf) {
    delete app.pods
    return
  }
  const before = app.pods ?? []
  app.pods = replicaIds(replicaName(app), app.replicas).map((id, i) => {
    const f = hook({ app, props: propsOf(app), replica: i + 1, replicas: app.replicas, podConfig: podConfigOf(app), id, now: s.clock })
    const kept = f && before.find((p) => p.id === id && p.state === f.state)
    return { id, state: f?.state ?? 'Running', ready: f ? f.ready !== false : true, restarts: kept?.restarts ?? 0, node: f?.node ?? nodeOf(id), reason: f?.reason ?? '', ...(f?.fails && { fails: f.fails }), served: 0, since: s.clock }
  })
  const down = app.pods.filter((p) => !p.ready)
  for (const p of down) log(s, app, [line('ERROR', `Replica ${p.id} is not ready. ${p.reason}`, 'com.mulesoft.cloudhub.runtime')], s.clock, p.id)
  if (down.length) deployAlerts(s, app, 'Replica not ready', `${down.length} of ${app.replicas} replicas are not ready: ${down.map((p) => `${p.id} ${p.state}`).join(', ')}.`)
}
// a replica in CrashLoopBackOff is started again about every 5 minutes, and fails again
function podTick(s) {
  if ((s.clock / MINUTE) % 5 !== 0) return
  for (const app of s.apps)
    if (app.pods && app.status === 'Running')
      for (const p of app.pods)
        if (p.state === 'CrashLoopBackOff') {
          p.restarts += 1
          if ((p.logged ?? 0) < 3) {
            p.logged = (p.logged ?? 0) + 1
            log(s, app, [line('WARN', `Back-off restarting failed container of replica ${p.id} (restart ${p.restarts}). ${p.reason}`, 'com.mulesoft.cloudhub.runtime')], s.clock, p.id)
          }
        }
}

function boot(s, app) {
  const hold = !app.targetType && capacityHold(s, app)
  if (hold) {
    holdApp(s, app, hold)
    return
  }
  // A rolling update whose new configuration cannot start: CloudHub 2.0 keeps the last configuration that was deployed
  // with success until the new one deploys, and goes back to it. Source: cloudhub-2/ch2-update-apps. The lab models
  // the console status as Running with a note that the update failed, so the old replicas keep serving.
  // The scale flag belongs to this boot only, also when the update fails below.
  const scaled = app.scaled
  delete app.scaled
  const prev = app.serving
  delete app.serving
  delete app.updateFailed
  if (prev && !app.targetType) {
    const gone = startError(s, app)
    if (gone) {
      const failed = app.config
      log(s, app, [info(`Starting replica ${replicaName(app)}`, 'com.mulesoft.cloudhub.runtime'), info(`Initializing app '${app.name}'`, 'org.mule.runtime.deployment'), failLine(app, gone)])
      log(s, app, [line('WARN', `Update failed. Config ${failed} did not start. The replicas of config ${prev.config} keep running.`)])
      const entry = app.history?.findLast((h) => h.config === failed)
      if (entry) entry.result = 'Failed'
      Object.assign(app, prev, { status: 'Running', error: null, updateFailed: { config: failed, error: gone, t: s.clock } })
      deployAlerts(s, app, 'Deployment failure', `Update to config ${failed} failed. ${gone.replace(/\.?$/, '.')} Config ${prev.config} keeps running.`)
      return
    }
  }
  // a change of the replica count alone adds or removes replicas, and the running ones keep their memory. Anything else
  // starts new replicas, so the memory of every replica is gone.
  if (scaled) {
    // the replicas that served during the update are the ones that keep running, with what they hold now
    if (prev?.mem) app.mem = prev.mem
    for (const r of Object.keys(app.mem ?? {})) Number(r) > app.replicas && delete app.mem[r]
  } else {
    delete app.mem
    if (inSide(s, app.env, () => packageOf(app.pkg).volatileStore?.(ctxOf(s, app)))) app.store = {}
  }
  if (app.targetType) {
    app.nodes = {}
    app.behind = {}
    for (const server of nodesOf(s, app)) {
      const old = server.apps[app.name]
      if (serverStatus(server) === 'Running') deployOnServer(s, app, server)
      // a server that cannot be reached keeps running the version it has, until its agent connects again
      else if (old?.managed && old.status === 'deployed') {
        app.nodes[server.agent.name] = 'Started'
        app.behind[server.agent.name] = true
      } else app.nodes[server.agent.name] = 'Waiting'
    }
    settleNodes(app)
  } else {
    const gone = startError(s, app)
    log(s, app, [info(`Starting replica ${replicaName(app)}`, 'com.mulesoft.cloudhub.runtime'), info(`Initializing app '${app.name}'`, 'org.mule.runtime.deployment')])
    if (gone) log(s, app, [failLine(app, gone)])
    else log(s, app, [info(`Started app '${app.name}'`, 'org.mule.runtime.deployment')])
    app.status = gone ? 'Failed' : 'Running'
    app.error = gone
    // on Runtime Fabric the status comes from the pods: Pending, OOMKilled or CrashLoopBackOff make it Failed
    if (app.rtf) rtfDeploy(s, app)
    settlePods(s, app)
  }
  if (app.status === 'Running') {
    const pair = pairing(s, app)
    if (pair.state === 'paired') {
      pair.api.seen = true
      log(s, app, [info(`API ApiKey{id='${pair.id}'} is now unblocked (available). Policies applied.`, 'com.mulesoft.mule.runtime.gw.autodiscovery')])
    } else if (pair.state !== 'none') {
      log(s, app, [line('ERROR', `API ApiKey{id='${pair.id}'} could not be tracked. ${pair.text}`, 'com.mulesoft.mule.runtime.gw.autodiscovery'), warn(`API ApiKey{id='${pair.id}'} is now blocked (unavailable).`, 'com.mulesoft.mule.runtime.gw.gatekeeper')])
    }
  }
  // each start of the app is a new start time, so its Kafka consumers join their groups again
  if (app.status === 'Running') app.started = s.clock
  const entry = app.history?.findLast((h) => h.config === app.config)
  if (entry) entry.result = app.status === 'Running' ? 'Applied' : app.status
  deployAlerts(s, app, app.status === 'Running' ? 'Deployment success' : 'Deployment failure', app.error)
}
function deployAlerts(s, app, condition, detail) {
  for (const a of s.rmAlerts.filter((x) => x.enabled && x.env === app.env && (x.app === app.name || x.app === 'All'))) {
    if (a.condition !== condition) continue
    a.fired = [...(a.fired ?? []), s.clock].slice(-20)
    mail(s, a.recipients, a.subject || `${a.severity}: ${a.condition} for ${app.name}`, a.message || `${a.condition}. Application ${app.name}, environment ${app.env}.${detail ? ` ${detail}` : ''}`, 'Runtime Manager')
  }
}

// What the replicas of the running configuration use, kept while a rolling update starts the next one
const snapshotOf = (app) => {
  const { logs, history, store, schedules, serving, updateFailed, ...rest } = app
  return structuredClone(rest)
}
const historyEntry = (app, t) => ({ config: app.config, jar: app.jar, pkg: app.pkg, t, props: { ...app.props }, secrets: { ...app.secrets }, ...(app.autodiscovery && { autodiscovery: app.autodiscovery }), ...(app.raml && { raml: app.raml }) })
// A configuration number is never given twice, also after a failed update that went back to an older one
const nextConfig = (app) => Math.max(app.config, ...(app.history ?? []).map((h) => h.config)) + 1
// The application that answers requests now: the running one, or during a rolling update the previous configuration
export const servingOf = (app) => (app?.status === 'Running' ? app : (app?.status === 'Starting' || app?.status === 'Pending') && app.serving ? { ...app, ...app.serving, status: 'Running' } : null)

// New deployments and Apply Changes. The application is Starting until finishDeploys() is called.
export function deployApp(state, form) {
  const existing = appNamed(state, form.name)
  const errors = deployErrors(state, form, form.editing ? existing : null)
  if (errors.length) return { state, errors }
  const next = edit(state, (s) => {
    const { editing, rollbackOf, ...fields } = form
    let app = appNamed(s, form.name)
    if (fields.targetType) {
      // the runtime of the servers runs the application, so the version and the copies come from the target
      const servers = serversOf(s, hybridTargets(s, s.env).find((t) => t.name === fields.target))
      Object.assign(fields, { version: servers[0]?.runtime ?? fields.version, replicas: servers.length, vCores: 1, cluster: fields.targetType === 'Cluster', publicEndpoint: true, channel: 'Server' })
    }
    // an application that moves to other servers leaves the servers it ran on
    if (app && editing && app.targetType) for (const server of hybridServers(s)) if (server.apps[app.name]?.managed && !(fields.targetType && serversOf(s, hybridTargets(s, s.env).find((t) => t.name === fields.target)).includes(server))) undeployFrom(s, server, app.name)
    if (app && editing) {
      const before = app.config
      // Rolling update: the replicas of the running configuration keep serving until the new ones are ready.
      // Recreate: the replicas are terminated first, so requests get 503 until the new configuration starts.
      // Source: cloudhub-2/ch2-update-apps. An application on the company's own servers is updated by its servers.
      const rolling = !app.targetType && !fields.targetType && (fields.model ?? app.model) !== 'Recreate'
      const wasRunning = app.status === 'Running'
      // an application that a lab put in place has no history yet, so its current configuration is the first entry
      if (!app.history?.length) app.history = [{ ...historyEntry(app, app.updated), ...(wasRunning && { result: 'Applied' }) }]
      const serving = rolling ? (wasRunning ? snapshotOf(app) : app.status === 'Starting' ? app.serving : null) : null
      // horizontal scaling: a change of the replica count alone adds or removes replicas and restarts none of them
      const scaled = rolling && wasRunning && Number(fields.replicas) !== app.replicas && Object.entries(fields).every(([k, v]) => k === 'replicas' || k === 'project' || v === undefined || JSON.stringify(v) === JSON.stringify(app[k]))
      const pods = podConfigOf(app)
      Object.assign(app, fields, { config: nextConfig(app), updated: s.clock, status: 'Starting' })
      // the scale flag and the replica names follow only this update: a scale keeps both, anything else starts afresh
      if (scaled) Object.assign(app, { scaled: true, podConfig: pods })
      else {
        delete app.scaled
        delete app.podConfig
      }
      if (serving) app.serving = serving
      else delete app.serving
      if (serving) log(s, app, [info(`Rolling update: the replicas of config ${serving.config} keep serving until config ${app.config} is ready.`)])
      else if (wasRunning && !app.targetType) log(s, app, [info(`Recreate: the replicas of config ${before} are terminated before config ${app.config} starts. Requests get 503 until then.`)])
    } else {
      app = newApp(form.name, { ...fields, env: s.env, updated: s.clock, status: 'Starting' })
      app.schedules = schedulesOf(app.pkg, s.clock)
      s.apps.push(app)
    }
    app.logs = app.logs.slice(-MAX_LOGS)
    // which file and which properties ran in which configuration, so a rollback can deploy them again
    app.history = [...(app.history ?? []), { ...historyEntry(app, s.clock), ...(rollbackOf && { rollbackOf }) }].slice(-20)
  })
  return { state: next, errors: [] }
}
export const finishDeploys = (state) =>
  state.apps.some((a) => a.status === 'Starting')
    ? edit(state, (s) => {
        for (const app of s.apps) if (app.status === 'Starting') boot(s, app)
        if (s.subscription) retryPending(s)
        s.clock += 1000
      })
    : state
export const stopApp = (state, name) =>
  edit(state, (s) => {
    const app = appNamed(s, name)
    app.status = 'Stopped'
    delete app.serving
    if (s.subscription) retryPending(s)
  })
export const startApp = (state, name) => edit(state, (s) => void (appNamed(s, name).status = 'Starting'))
// Restart in Runtime Manager: the replicas stop and start again with the same configuration. A production incident
// remembers the stop (lab/incident.js), as it does for Stop and then Start.
export const restartApp = (state, name) =>
  edit(state, (s) => {
    const app = appNamed(s, name)
    app.status = 'Starting'
    delete app.serving
    if (app.incident) app.store = { ...app.store, stopped: true }
  })
export const deleteApp = (state, name) =>
  edit(state, (s) => {
    const app = appNamed(s, name)
    if (app?.targetType) for (const server of hybridServers(s)) if (server.apps[name]?.managed) undeployFrom(s, server, name)
    s.apps = s.apps.filter((a) => a !== app)
    if (s.subscription) retryPending(s)
  })

// Settings, configuration history: deploy the file and the properties of an earlier configuration again. It becomes a
// new configuration, the way CloudHub 2.0 moves the chosen version to the top. Source: cloudhub-2/ch2-update-apps.
// The runtime settings (version, replicas, model) stay as they are now.
export function rollbackApp(state, name, config) {
  const app = appNamed(state, name)
  const h = app?.history?.find((x) => x.config === Number(config))
  if (!h) return { state, errors: [`Config ${config} is not in the history of ${name}.`] }
  if (app.status === 'Starting') return { state, errors: ['A deployment is in progress. Wait until it finishes.'] }
  return deployApp(state, {
    name,
    pkg: h.pkg,
    jar: h.jar,
    props: h.props ?? app.props,
    secrets: h.secrets ?? app.secrets,
    ...(h.autodiscovery && { autodiscovery: h.autodiscovery }),
    ...(h.raml && { raml: h.raml }),
    ...(h.xml && { xml: h.xml }),
    replicas: app.replicas,
    target: app.target,
    ...(app.targetType && { targetType: app.targetType }),
    rollbackOf: h.config,
    editing: true,
  })
}

// Flow editor: deploy a new Mule configuration (app.xml). The runtime checks it while the new replica starts; a config
// that fails is a failed rolling update, so the replicas of the running config keep serving. See lab/platform-xml.js.
export function deployXml(state, name, xmlText) {
  const app = appNamed(state, name)
  if (!app) return { state, errors: [`There is no application ${name} in ${state.env}.`] }
  if (app.status === 'Starting') return { state, errors: ['A deployment is in progress. Wait until it finishes.'] }
  const problems = deployProblems(xmlText, propsOf(app))
  if (!problems.length) {
    const r = deployApp(state, { name, pkg: app.pkg, replicas: app.replicas, vCores: app.vCores, model: app.model, version: app.version, xml: xmlText, editing: true })
    if (r.errors.length) return r
    return { state: edit(finishDeploys(r.state), (s) => void (appNamed(s, name).history.at(-1).xml = xmlText)), errors: [] }
  }
  const gone = problems.map(problemText).join('\n')
  const next = edit(state, (s) => {
    const a = appNamed(s, name)
    const failed = nextConfig(a)
    const running = a.status === 'Running'
    if (!a.history?.length) a.history = [{ ...historyEntry(a, a.updated), ...(running && { result: 'Applied' }) }]
    a.history = [...a.history, { ...historyEntry(a, s.clock), config: failed, xml: xmlText, result: 'Failed' }].slice(-20)
    if (running) log(s, a, [info(`Rolling update: the replicas of config ${a.config} keep serving until config ${failed} is ready.`)])
    log(s, a, [info(`Starting replica ${replicaName({ ...a, config: failed, podConfig: undefined })}`, 'com.mulesoft.cloudhub.runtime'), info(`Initializing app '${a.name}'`, 'org.mule.runtime.deployment'), line('ERROR', `Failed to deploy artifact [${a.name}]\norg.mule.runtime.deployment.model.api.DeploymentInitException: ConfigurationException: ${gone}`, 'org.mule.runtime.module.deployment')])
    a.xmlFailed = { config: failed, t: s.clock, problems }
    if (running) {
      log(s, a, [line('WARN', `Update failed. Config ${failed} did not start. The replicas of config ${a.config} keep running.`)])
      a.updateFailed = { config: failed, error: problemText(problems[0]), t: s.clock }
      deployAlerts(s, a, 'Deployment failure', `Update to config ${failed} failed. ${problemText(problems[0])} Config ${a.config} keeps running.`)
    } else {
      Object.assign(a, { config: failed, status: 'Failed', error: problemText(problems[0]), updated: s.clock })
      delete a.podConfig
      deployAlerts(s, a, 'Deployment failure', a.error)
    }
    s.clock += 1000
  })
  return { state: next, errors: problems.map(problemText) }
}

// ---------- Object Store ----------
// app.store is the lab's model of the object store of the application, such as a watermark
// The store of an incident application also holds what the lab needs to run the incident: Runtime Manager neither shows
// nor deletes those keys.
const HIDDEN_STORE_KEYS = ['sim', 'systemFixed', 'stopped']
const isHiddenKey = (store, key) => Boolean(store?.sim) && HIDDEN_STORE_KEYS.includes(key)
export const storeEntries = (app) => Object.entries(app.store ?? {}).filter(([key]) => !isHiddenKey(app.store, key))
export const deleteStoreKey = (state, name, key) =>
  edit(state, (s) => {
    const app = appNamed(s, name)
    if (!app?.store || isHiddenKey(app.store, key)) return
    delete app.store[key]
    log(s, app, [info(`Object store key '${key}' was deleted in Runtime Manager`, 'com.mulesoft.objectstore')])
  })
export const clearStore = (state, name) =>
  edit(state, (s) => {
    const app = appNamed(s, name)
    if (!app) return
    app.store = Object.fromEntries(Object.entries(app.store ?? {}).filter(([key]) => isHiddenKey(app.store, key)))
    log(s, app, [info('Every key of the object store was deleted in Runtime Manager', 'com.mulesoft.objectstore')])
  })

export const setSchedule = (state, name, flow, patch) =>
  edit(state, (s) => {
    const x = appNamed(s, name).schedules.find((y) => y.flow === flow)
    Object.assign(x, patch)
    if (x.type === 'fixed') x.at = s.clock + everyMs(x)
  })
export const runNow = (state, name, flow) =>
  edit(state, (s) => {
    const app = appNamed(s, name)
    if (app.status !== 'Running') return
    const x = app.schedules.find((y) => y.flow === flow)
    runOnNodes(s, app, x, true)
    x.byHand = s.clock
    if (x.type === 'fixed') x.at = s.clock + everyMs(x) // running it resets the timer
    s.clock += 1000
    checkAlerts(s)
  })

// ---------- time ----------

// Daily jobs: work an application does by itself once a practice day at a time of day, while it is Running in its
// environment (stopping it in Runtime Manager stops the job). Modules register them with registerDailyJob, so that
// platform.js does not import the business modules: brightmart-inbound.js registers replenishment-nightly-job.
// A job runs once for every practice day whose time the clock passes, at that time (a jump of several days runs it
// once per day crossed), and state.dailyJobs[id] keeps the last day it ran, so no day runs twice. The clock a job
// advances itself (its calls move it on) runs no daily job.
const DAILY_JOBS = []
let inDailyJob = false
// job = { id, app, env, at (ms after midnight), run(state) -> state, every?, when?(state) -> boolean }
// A job with `every` (ms, shorter than a day) is a retry loop of the app, such as a store-and-forward outbox: it runs
// only while when(state) says there is work, at most once per call of advance (at the last period the clock passes).
export function registerDailyJob(job) {
  const i = DAILY_JOBS.findIndex((j) => j.id === job.id)
  if (i >= 0) DAILY_JOBS[i] = job
  else DAILY_JOBS.push(job)
}
// the earliest time in (from, to] at which a job of a deployed app is due: { job, day, t }, or null
function dueDailyJob(state, from, to) {
  let best = null
  for (const job of DAILY_JOBS) {
    if (!appNamed(state, job.app, job.env)) continue
    if (job.when && !job.when(state)) continue
    const every = job.every ?? DAY
    const last = state.dailyJobs?.[job.id]
    const day = Math.max(every < DAY ? Math.floor((to - job.at) / every) : Math.floor((from - job.at) / every) + 1, last === undefined ? -Infinity : last + 1)
    const t = day * every + job.at
    if (t > from && t <= to && (!best || t < best.t)) best = { job, day, t }
  }
  return best
}

// A daily job that throws: the app logs the error, and one incident is raised for it (at most one a practice day per job,
// so a retry loop that keeps failing does not flood ServiceNow; queued while ServiceNow is down)
function dailyJobFailed(state, job, error) {
  return edit(state, (s) => {
    const app = appNamed(s, job.app, job.env)
    const text = `Daily job ${job.id} failed: ${error?.message ?? error}`
    const where = String(error?.stack ?? '').split('\n').slice(1, 4).join('\n')
    if (app) log(s, app, [line('ERROR', `${text}${where ? `\n${where}` : ''}`, 'org.mule.runtime.core.internal.exception.OnErrorPropagateHandler')])
    s.dailyJobErrors = { ...s.dailyJobErrors, [job.id]: { t: s.clock, message: String(error?.message ?? error) } }
    const last = s.dailyJobIncidents?.[job.id]
    if (!s.servicenow || (last !== undefined && s.clock - last < DAY)) return
    s.dailyJobIncidents = { ...s.dailyJobIncidents, [job.id]: s.clock }
    const y = (s.servicenow = fillServicenow(s.servicenow))
    fileOrQueue(s, { short_description: `${job.app}: ${text}`.slice(0, 160), description: `The scheduled work ${job.id} of ${job.app} (${job.env}) stopped with an error and did nothing: ${error?.message ?? error}. The next run tries again.`, category: 'software', impact: '2', urgency: '2', assignment_group: groupId(y, 'Integration Support'), cmdb_ci: ciId(y, 'BRIGHTMART-MULE-SBX') })
  })
}

export function advance(state, ms) {
  const end = state.clock + Math.min(ms, MAX_STEP)
  let s = state
  if (!inDailyJob) {
    // the times due are counted from the clock of this call, not from where the last job left it: a job whose own calls
    // move the clock on (pickup-window at 04:00, say) must not push a job due at the same minute to the next day
    const start = state.clock
    for (let due = dueDailyJob(s, start, end); due; due = dueDailyJob(s, start, end)) {
      s = step(s, due.t)
      s = { ...s, dailyJobs: { ...s.dailyJobs, [due.job.id]: due.day } }
      // a stopped app does not run its job; the day counts as passed
      if (appNamed(s, due.job.app, due.job.env)?.status !== 'Running') continue
      inDailyJob = true
      let failure = null
      try {
        s = due.job.run(s) ?? s
      } catch (e) {
        // a job that fails leaves the state as it was; the day counts as passed, so it does not spin
        failure = e
      } finally {
        inDailyJob = false
      }
      if (failure) s = dailyJobFailed(s, due.job, failure)
    }
  }
  return step(s, end)
}

// moves the clock on to `until`, minute by minute
function step(state, until) {
  return edit(state, (s) => {
    const end = Math.max(until, s.clock)
    for (let t = minuteAfter(s.clock); t <= end; t += MINUTE) {
      s.clock = t
      for (const app of s.apps) {
        if (app.status !== 'Running') continue
        for (const x of app.schedules) {
          if (!x.enabled) continue
          if (x.type === 'cron' ? cronMatches(x.value, x.tz, t) : x.at <= t) {
            runOnNodes(s, app, x)
            if (x.type === 'fixed') x.at = Math.max(x.at, t) + everyMs(x)
          }
        }
      }
      podTick(s)
      if (s.subscription) retryPending(s)
      for (const f of s.traffic) {
        // a flow with `every` sends only in every n-th minute
        if (f.every && (t / MINUTE) % f.every !== 0) continue
        const client = s.clients.find((c) => c.name === f.client)
        for (let i = 0; i < f.perMinute; i++) callApp(s, appNamed(s, f.router ? routerTarget(s, f) : f.app, f.env), { method: f.method ?? 'GET', path: f.path, body: f.body, ip: f.ip, client: f.client, clientId: f.clientId ?? client?.clientId, clientSecret: f.clientSecret ?? client?.clientSecret, headers: f.headers, token: f.token, scopes: f.scopes, authServer: f.authServer, offset: Math.floor((i * MINUTE) / f.perMinute) })
      }
      for (const f of s.queueTraffic ?? []) if (t % (f.everyMinutes * MINUTE) === 0) put(s, f.queue, JSON.stringify({ order: `O-${1000 + s.nextId}`, total: 42 }))
      expire(s)
      consumeQueues(s)
      if (s.kafka) kafkaTick(s)
      if (s.databases) dbTick(s)
      if (s.mailServer) mailServerTick(s)
      if (s.serviceBus) serviceBusTick(s)
      if (s.jms) jmsTick(s)
      if (s.network) networkTick(s)
      if (s.salesforce) salesforceTick(s)
      if (s.sap) sapTick(s)
      if (s.rtf) rtfTick(s)
      if (s.flex) flexTick(s, send)
      if (s.b2b) b2bTick(s)
      if (s.observability) observabilityTick(s)
      if (s.release) releaseTick(s)
      if (s.epic) epicTick(s)
      if (s.hl7) hl7Tick(s)
      if (s.workday) workdayTick(s)
      if (s.servicenow) servicenowTick(s)
      if (s.snowflake) snowflakeTick(s)
      if (s.aws) awsTick(s)
      if (s.msgraph) msgraphTick(s)
      if (s.shopify) shopifyTick(s)
      // the business events of the Brightmart apps that wait for a consumer (brightmart-events.js)
      if (s.eventBus) eventsTick(s)
      // the platforms under the Brightmart apps: an outage raises its incident, the work that waited for it goes out
      if (s.kafka?.clusters?.[CLUSTER]) infraTick(s)
      // the systems of Production kept beside the Sandbox ones (platform-sides.js)
      eachSide(s, () => {
        if (s.sap) sapTick(s)
        if (s.b2b) b2bTick(s)
        if (s.workday) workdayTick(s)
        if (s.servicenow) servicenowTick(s)
        if (s.shopify) shopifyTick(s)
      })
      checkAlerts(s)
      // the nightly housekeeping of the Brightmart systems (brightmart-housekeeping.js)
      if (t % DAY === HOUSEKEEPING_AT && s.shop) housekeep(s, { warehouseTasks: WAREHOUSE_TASKS_SETTING })
    }
    s.clock = Math.max(end, s.clock)
  })
}

export function nextJob(state) {
  const times = state.apps.filter((a) => a.status === 'Running').flatMap((a) => a.schedules.map((x) => nextRun(x, state.clock))).filter((t) => t !== null && t > state.clock)
  return times.length ? Math.min(...times) : null
}

// ---------- metrics and alerts ----------

const inRange = (s, from, to, match) => s.events.filter((e) => e.t > from && e.t <= to && match(e))
export const eventsOf = (s, { app, api, env }, from, to) => inRange(s, from, to, (e) => (api ? e.api === api : e.app === app && e.env === env))
const failed = (e) => e.n > 0 || (typeof e.s === 'number' && e.s >= 500)
export const isFailed = failed

export function cpuOf(s, app, from, to) {
  // a configuration that waits for vCores (Pending) leaves the replicas of the one that runs serving: they carry the load
  if (app.status === 'Pending' && app.serving) app = servingOf(app)
  if (app.status !== 'Running') return 0
  const minutes = Math.max(1, (to - from) / MINUTE)
  const seen = eventsOf(s, { app: app.name, env: app.env }, from, to).filter((e) => e.k === 'in').length / minutes
  // the event list is short, so a steady flow of traffic is read from the traffic itself
  const steady = s.traffic.filter((x) => x.app === app.name && x.env === app.env).reduce((n, x) => n + x.perMinute, 0)
  const per = packageOf(app.pkg).cpu ? Math.max(seen, steady) : seen / 8
  // a package with a load model (see platform-capacity.js) says what its replicas use at this many calls a minute
  if (packageOf(app.pkg).load) return packageOf(app.pkg).load(app, Math.max(seen, steady)).cpu
  return Math.min(99, Math.round(4 + (per / (Math.max(1, readyCount(app)) * app.vCores * 60)) * 72))
}
export function heapOf(s, app, from, to) {
  if (app.status === 'Pending' && app.serving) app = servingOf(app)
  if (app.status !== 'Running') return 0
  if (packageOf(app.pkg).load) {
    const seen = eventsOf(s, { app: app.name, env: app.env }, from, to).filter((e) => e.k === 'in').length / Math.max(1, (to - from) / MINUTE)
    return packageOf(app.pkg).load(app, Math.max(seen, s.traffic.filter((x) => x.app === app.name && x.env === app.env).reduce((n, x) => n + x.perMinute, 0))).heapPct
  }
  const jobs = eventsOf(s, { app: app.name, env: app.env }, from, to).filter((e) => e.hp)
  return jobs.length ? Math.max(...jobs.map((e) => e.hp)) : 34
}

export function metricValue(s, alert, from, to) {
  const target = alert.resource === 'API' ? { api: alert.name_ } : { app: alert.name_, env: alert.env }
  const list = eventsOf(s, target, from, to).filter((e) => e.k !== 'skip')
  const calls = list.filter((e) => e.k === 'in')
  const app = appNamed(s, alert.name_, alert.env)
  switch (alert.metric) {
    case 'Message Count':
      return list.length
    case 'Message Error Count':
      return list.reduce((n, e) => n + (e.n ?? (failed(e) ? 1 : 0)), 0)
    case 'Total Request Count':
      return calls.length
    case 'Average Response Time':
      return calls.length ? Math.round(calls.reduce((n, e) => n + e.ms, 0) / calls.length) : null
    case 'Response Codes':
      return calls.filter((e) => (alert.codes ?? []).includes(e.s)).length
    case 'Policy Violations':
      return calls.filter((e) => e.pol).length
    case 'CPU Utilization':
      return app ? cpuOf(s, app, from, to) : null
    case 'Memory Utilization':
      return app ? heapOf(s, app, from, to) : null
    case 'Thread Count':
      return app ? 62 : null
    default:
      return null
  }
}
export function compare(op, value, threshold) {
  if (value === null) return false
  return { Above: value > threshold, Below: value < threshold, 'Above or equal to': value >= threshold, 'Below or equal to': value <= threshold, 'Equal to': value === threshold }[op]
}

// Monitoring: the condition has to hold in each of the last N consecutive minutes
function breached(s, a) {
  for (let i = 0; i < a.minutes; i++) if (!compare(a.operator, metricValue(s, a, s.clock - (i + 1) * MINUTE, s.clock - i * MINUTE), Number(a.threshold))) return false
  return true
}

function apiAlertHit(s, api, a) {
  const period = a.period * MINUTE
  for (let i = 0; i < a.periods; i++) {
    const list = eventsOf(s, { api: api.id }, s.clock - (i + 1) * period, s.clock - i * period).filter((e) => e.k === 'in')
    const count = {
      'Policy Violation': list.filter((e) => e.pol && (a.policy === 'Any' || !a.policy || e.pol === a.policy)).length,
      'Request Count': list.length,
      'Response Code': list.filter((e) => (a.codes ?? []).includes(e.s)).length,
      'Response Time': list.filter((e) => e.ms > a.ms).length,
    }[a.type]
    if (count < a.atLeast) return false
  }
  return true
}

function checkAlerts(s) {
  for (const a of s.monAlerts) {
    if (!a.enabled) continue
    const hit = breached(s, a)
    if (hit && a.state !== 'Alerting') {
      a.lastAlerted = s.clock
      a.fired = (a.fired ?? 0) + 1
      mail(s, a.recipients, a.subject || `${a.severity}: ${a.title}`, a.message || `${a.metric} of ${a.name_} is ${a.operator.toLowerCase()} ${a.threshold} in ${a.env}.`, 'Anypoint Monitoring')
    }
    a.state = hit ? 'Alerting' : 'OK'
  }
  for (const api of s.apis) {
    for (const a of api.alerts) {
      if (!a.enabled) continue
      const hit = apiAlertHit(s, api, a)
      if (hit && a.state !== 'Alerting') {
        a.fired = (a.fired ?? 0) + 1
        a.lastAlerted = s.clock
        mail(s, a.recipients, `${a.severity}: ${a.name} on ${api.name}`, `${a.type} alert for API ${api.name} ${api.apiVersion} (${api.label || api.id}) in ${api.env}.`, 'API Manager')
      }
      a.state = hit ? 'Alerting' : 'OK'
    }
  }
}

export const addMonAlert = (state, alert) => edit(state, (s) => void s.monAlerts.push({ id: idOf(s, 'al'), enabled: true, created: s.clock, state: 'No data', env: s.env, ...alert }))
export const setMonAlert = (state, id, patch) => edit(state, (s) => void Object.assign(s.monAlerts.find((a) => a.id === id), patch))
export const removeMonAlert = (state, id) => edit(state, (s) => void (s.monAlerts = s.monAlerts.filter((a) => a.id !== id)))
export const addRmAlert = (state, alert) => edit(state, (s) => void s.rmAlerts.push({ id: idOf(s, 'rm'), enabled: true, created: s.clock, env: s.env, ...alert }))
export const setRmAlert = (state, id, patch) => edit(state, (s) => void Object.assign(s.rmAlerts.find((a) => a.id === id), patch))
export const removeRmAlert = (state, id) => edit(state, (s) => void (s.rmAlerts = s.rmAlerts.filter((a) => a.id !== id)))
export const addApiAlert = (state, apiId, alert) => edit(state, (s) => void apiById(s, apiId).alerts.push({ id: idOf(s, 'aa'), enabled: true, state: 'OK', ...alert }))
export const removeApiAlert = (state, apiId, id) =>
  edit(state, (s) => {
    const api = apiById(s, apiId)
    api.alerts = api.alerts.filter((a) => a.id !== id)
  })

// ---------- Design Center and Exchange ----------

export const slug = (text) => text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
export const starterRaml = (name) => `#%RAML 1.0\ntitle: ${name}\n`

export const createProject = (state, name) => edit(state, (s) => void s.projects.push({ id: idOf(s, 'p'), name, raml: starterRaml(name), updated: s.clock, published: null }))
// A project made from a published asset keeps no copy of the spec until it is edited: until then its spec is the
// newest version in Exchange, as in Design Center, where the project holds what was published from it.
export const projectRaml = (s, p) => p.raml ?? s.assets.findLast((a) => a.assetId === p.assetId)?.raml ?? starterRaml(p.name)
export const saveProject = (state, id, raml) => edit(state, (s) => void Object.assign(s.projects.find((p) => p.id === id), { raml, updated: s.clock }))
export const ramlErrors = (raml) => parseRaml(raml).errors.filter((e) => !e.file)

// The mocking service answers from the first 2xx response of the specification
export function mockCall(raml, method, path) {
  if (ramlErrors(raml).length) return { status: 500, body: 'The specification has errors.' }
  const route = routeOf(raml, method, path)
  return { status: route.status, body: route.error ? JSON.stringify({ message: route.error }) : route.body }
}

const SEMVER = /^\d+\.\d+\.\d+$/
export function publish(state, projectId, form) {
  const project = state.projects.find((p) => p.id === projectId)
  const errors = []
  const raml = projectRaml(state, project)
  const lint = ramlErrors(raml)
  if (lint.length) errors.push(`The specification has ${lint.length} error${lint.length === 1 ? '' : 's'}. Line ${lint[0].line}: ${lint[0].message}`)
  if (!SEMVER.test(form.version)) errors.push('The asset version needs the form 1.0.0.')
  if (!form.apiVersion.trim()) errors.push('Give the API version, such as v1.')
  if (state.assets.some((a) => a.assetId === form.assetId && a.version === form.version)) errors.push(`Version ${form.version} of ${form.assetId} exists already. A published version cannot be changed.`)
  // API Governance: a profile set to block publishing (a lab option) refuses a spec that breaks its error rules
  if (!lint.length) errors.push(...publishGate(state, form, parseRaml(raml).model))
  if (errors.length) return { state, errors }
  return {
    errors,
    state: edit(state, (s) => {
      s.assets.push({ assetId: form.assetId, name: form.name, version: form.version, apiVersion: form.apiVersion, lifecycle: form.lifecycle, raml, t: s.clock })
      s.projects.find((p) => p.id === projectId).published = form.version
    }),
  }
}
export const assetGroups = (s) => {
  const groups = new Map()
  for (const a of s.assets) groups.set(a.assetId, [a, ...(groups.get(a.assetId) ?? [])])
  return [...groups.values()]
}
export const latestAsset = (s, assetId) => s.assets.findLast((a) => a.assetId === assetId)

// Exchange, Manage versions: the lifecycle of one asset version. The allowed changes are development to stable,
// stable to deprecated and deprecated to stable. A version does not go back to development. A deprecated version is
// otherwise the same as a stable one, so API instances that use it keep working.
// Sources: exchange/lifecycle, exchange/to-deprecate-asset
export const LIFECYCLES = ['development', 'stable', 'deprecated']
export const LIFECYCLE_MOVES = { development: ['stable'], stable: ['deprecated'], deprecated: ['stable'] }
export function setLifecycle(state, assetId, version, lifecycle) {
  const asset = state.assets.find((a) => a.assetId === assetId && a.version === version)
  if (!asset) return { state, errors: [`Version ${version} of ${assetId} is not in Exchange.`] }
  // a version published before lifecycles were kept is stable
  const now = asset.lifecycle ?? 'stable'
  if (!LIFECYCLES.includes(lifecycle)) return { state, errors: [`${lifecycle} is not a lifecycle state. Use one of: ${LIFECYCLES.join(', ')}.`] }
  if (now === lifecycle) return { state, errors: [] }
  if (!(LIFECYCLE_MOVES[now] ?? []).includes(lifecycle)) return { state, errors: [`A ${now} version cannot change to ${lifecycle}. Allowed: ${(LIFECYCLE_MOVES[now] ?? []).join(', ') || 'none'}.`] }
  const next = edit(state, (s) => {
    const a = s.assets.find((x) => x.assetId === assetId && x.version === version)
    a.lifecycle = lifecycle
    a.lifecycleT = s.clock
    s.seen[`lifecycle:${assetId}:${version}:${lifecycle}`] = s.clock
  })
  return { state: next, errors: [] }
}

export const createClient = (state, name) =>
  edit(state, (s) => {
    const n = (s.nextId * 7919 + name.length * 104729).toString(16)
    s.clients.push({ name, clientId: `${n}a9c0d4`, clientSecret: `S3c${n}F0b1` })
    s.nextId++
  })
export function requestAccess(state, apiId, client, tier) {
  return edit(state, (s) => {
    const api = apiById(s, apiId)
    const chosen = api.tiers.find((t) => t.name === tier)
    const status = !chosen || chosen.autoApprove ? 'approved' : 'pending'
    const old = api.contracts.find((c) => c.client === client)
    if (old) Object.assign(old, { wanted: tier, status: old.status === 'approved' && status === 'pending' ? 'approved' : status, change: status === 'pending', ...(status === 'approved' && { tier }) })
    else api.contracts.push({ client, tier: tier ?? '', status, t: s.clock })
  })
}
export const setContract = (state, apiId, client, patch) => edit(state, (s) => void Object.assign(apiById(s, apiId).contracts.find((c) => c.client === client), patch))

// ---------- Studio ----------

export function importSpec(state, assetId) {
  const asset = latestAsset(state, assetId)
  return edit(state, (s) => {
    s.studio = s.studio.filter((p) => p.name !== assetId)
    // lab: a lab can name the package that stands for the flows its team builds on this spec (state.studioPkgs), so the
    // exported jar runs that integration and not the generic API answer
    s.studio.push({ name: assetId, assetId, version: asset.version, raml: asset.raml, autodiscovery: null, jar: null, ...(s.studioPkgs?.[assetId] && { pkg: s.studioPkgs[assetId] }), ...(s.studioXml?.[assetId] && { xml: s.studioXml[assetId] }) })
  })
}
export const setStudio = (state, name, patch) => edit(state, (s) => void Object.assign(s.studio.find((p) => p.name === name), { jar: null, ...patch }))
// the files of the Studio project as the learner left them (they do not undo a commit: the jar stays until the next one)
export const saveStudioFiles = (state, name, files) => edit(state, (s) => void (s.studio.find((p) => p.name === name).files = files))
// the Studio task of the lab (state.studioTasks) is done: the project has the components of the model answer
export const markStudioTask = (state, name) => edit(state, (s) => void (s.studio.find((p) => p.name === name).taskDone = true))
export const packageJar = (state, name) => edit(state, (s) => void (s.studio.find((p) => p.name === name).jar = `${name}-${s.studio.find((p) => p.name === name).version}-mule-application.jar`))
export const studioFlows = (project) => [
  `${project.name}-main`,
  ...(parseRaml(project.raml).model?.resources ?? []).flatMap((r) => Object.keys(r.methods).map((m) => `${m}:${r.path.replace(/\//g, '\\').replace(/\{(\w+)\}/g, '($1)')}:${project.name}-config`)),
]
// The files the Deploy Application page can choose
export const jarsOf = (s) =>
  [
    ...s.studio.filter((p) => p.jar).map((p) => ({ jar: p.jar, pkg: p.pkg ?? 'api', project: p.name, raml: p.raml, autodiscovery: p.autodiscovery, ...(p.xml && { xml: p.xml }) })),
    // a name, or { pkg, autodiscovery } for an application that is linked to API Manager
    ...(s.jars ?? []).map((j) => (typeof j === 'string' ? { pkg: j } : j)).map((j) => ({ jar: `${j.pkg}-1.0.0-mule-application.jar`, ...j })),
    // a file is listed once: the jar a Studio project built stands for the prepared file of the same name (go-live labs)
  ].filter((j, i, all) => all.findIndex((x) => x.jar === j.jar) === i)

// ---------- API Manager ----------

export const newApi = (id, extra = {}) => ({ id: String(id), name: '', assetId: '', version: '1.0.0', apiVersion: 'v1', env: 'Sandbox', label: '', upstream: '', consumer: '', mule4: true, proxy: 'basic', policies: [], tiers: [], contracts: [], alerts: [], seen: false, ...extra })
export function addApi(state, form) {
  return edit(state, (s) => {
    const asset = latestAsset(s, form.assetId)
    const id = String(19400000 + s.nextId * 137)
    s.nextId++
    // the API version comes from the asset version the instance uses, not from the latest one
    const chosen = s.assets.find((a) => a.assetId === form.assetId && a.version === (form.version ?? asset.version)) ?? asset
    s.apis.push(newApi(id, { name: asset.name, assetId: asset.assetId, version: chosen.version, apiVersion: chosen.apiVersion, env: s.env, label: form.label, upstream: form.upstream, consumer: form.consumer, muleVersion: form.muleVersion, t: s.clock }))
    s.lastApi = id
  })
}
export function promoteApi(state, sourceId, include) {
  return edit(state, (s) => {
    const from = apiById(s, sourceId)
    const id = String(19400000 + s.nextId * 137)
    s.nextId++
    const copy = (list) => structuredClone(list)
    s.apis.push(newApi(id, { ...from, id, env: s.env, seen: false, contracts: [], policies: include.policies ? copy(from.policies) : [], tiers: include.tiers ? copy(from.tiers) : [], alerts: include.alerts ? copy(from.alerts).map((a) => ({ ...a, state: 'OK', fired: 0 })) : [], t: s.clock }))
    s.lastApi = id
  })
}
export const setApi = (state, id, patch) => edit(state, (s) => void Object.assign(apiById(s, id), patch))
export const applyPolicy = (state, id, type, settings = {}) => edit(state, (s) => void apiById(s, id).policies.push({ id: idOf(s, 'po'), type, settings: { ...defaultSettings(type), ...settings } }))
export const addTier = (state, id, tier) => edit(state, (s) => void apiById(s, id).tiers.push(tier))
// An instance moves only within its major version; another major needs a new API instance.
// Source: api-manager/latest/manage-versions-instances-concept
export const sameMajor = (a, b) => String(a).split('.')[0] === String(b).split('.')[0]
export function reviseApi(state, id, version) {
  if (!sameMajor(apiById(state, id)?.version, version)) return state
  return edit(state, (s) => {
    const api = apiById(s, id)
    const asset = s.assets.find((a) => a.assetId === api.assetId && a.version === version)
    Object.assign(api, { version, apiVersion: asset.apiVersion })
  })
}

// The applications whose API Autodiscovery points at this instance
export const pairedApps = (s, api) => s.apps.filter((a) => a.env === api.env && pairing(s, a).api?.id === api.id)
// API Manager, Delete API. The contracts, policies, tiers and alerts go with the instance. An application whose
// Autodiscovery still points at the ID can no longer track it, so its gateway blocks the API and answers 503.
export const deleteApi = (state, id) =>
  edit(state, (s) => {
    const api = apiById(s, id)
    if (!api) return
    const paired = pairedApps(s, api)
    s.apis = s.apis.filter((a) => a !== api)
    delete s.gateways[api.id]
    s.deletedApis = [...(s.deletedApis ?? []), { id: api.id, name: api.name, env: api.env, contracts: api.contracts.length, apps: paired.map((a) => a.name), t: s.clock }]
    for (const app of paired.filter((a) => a.status === 'Running')) {
      const pair = pairing(s, app)
      log(s, app, [line('ERROR', `API ApiKey{id='${pair.id}'} could not be tracked. ${pair.text}`, 'com.mulesoft.mule.runtime.gw.autodiscovery'), warn(`API ApiKey{id='${pair.id}'} is now blocked (unavailable).`, 'com.mulesoft.mule.runtime.gw.gatekeeper')])
    }
  })

// ---------- MQ ----------

export const viewMessages = (state, queue) => mark(state, `mq:${queue}`)
export const sendMessage = (state, queue, body) =>
  edit(state, (s) => {
    put(s, queue, body)
    consumeQueues(s)
    checkAlerts(s)
  })
export const purge = (state, queue) => edit(state, (s) => void (s.queues.find((q) => q.name === queue).messages = []))

// ---------- logs ----------

export function searchLogs(app, { text = '', levels = LOG_LEVELS, from = -Infinity, to = Infinity }) {
  const words = text.trim().toLowerCase()
  return app.logs.filter((l) => levels.includes(l.level) && l.t >= from && l.t <= to && (!words || `${l.logger} ${l.text}`.toLowerCase().includes(words)))
}
// Monitoring log search: `priority: ERROR AND "timed out"`. Fields and words, all joined with AND.
export function queryLogs(s, query, env = s.env) {
  const terms = query.split(/\s+AND\s+/).map((x) => x.trim()).filter(Boolean)
  const rows = s.apps.filter((a) => a.env === env).flatMap((a) => a.logs.map((l) => ({ ...l, app: a.name, replica: replicaName(a) })))
  const test = (row, term) => {
    const m = term.match(/^(appId|application|log-level|log level|priority|logger|class|message)\s*:\s*(.+)$/i)
    const want = (m ? m[2] : term).replace(/^"|"$/g, '').toLowerCase()
    const key = m?.[1].toLowerCase()
    const value = (key === 'appid' || key === 'application' ? row.app : /level|priority/.test(key ?? '') ? row.level : /logger|class/.test(key ?? '') ? row.logger : key === 'message' ? row.text : `${row.app} ${row.level} ${row.logger} ${row.text}`).toLowerCase()
    if (!want.includes('*')) return value.includes(want)
    return new RegExp(`^${want.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's').test(value)
  }
  return rows.filter((row) => terms.every((t) => test(row, t))).sort((a, b) => b.t - a.t)
}

// ---------- the company's own servers (hybrid) ----------
// Anypoint is the control plane. The Mule runtimes run on the company's servers. The Runtime Manager agent on each
// server makes an outbound HTTPS connection, then a secure WebSocket on port 443, to Runtime Manager, so nothing needs
// to reach the server from outside. Sources: runtime-manager/runtime-manager-agent, runtime-manager/servers-create,
// runtime-manager/server-group-about, mule-runtime/latest/hot-deployment and mule-high-availability-ha-clusters.
export const CONTROL_PLANE = 'wss://runtime-manager.anypoint.mulesoft.com:443/mule'
// The Add Server page of each environment gives its own token. These are lab values.
export const REG_TOKENS = { Sandbox: 'HBR-REG-SBX-7f3a91', Production: 'HBR-REG-PRD-c20e54' }
export const newServer = (host, extra = {}) => {
  const runtime = extra.runtime ?? '4.9.0'
  const server = { host, ip: '10.20.1.11', os: 'Windows Server 2022', runtime, java: '17', agentVersion: '2.7.0', home: `C:\\mule\\mule-enterprise-standalone-${runtime}`, service: 'Running', outbound: true, agent: null, agentFiles: false, pendingRestart: false, apps: {}, log: [], ...extra }
  if (server.agent) server.agentFiles = true
  return server
}
export const newHybrid = (servers = [], extra = {}) => ({ servers, groups: [], clusters: [], ...extra })

const H = (s) => s.hybrid ?? { servers: [], groups: [], clusters: [] }
export const hybridServers = (s) => H(s).servers
export const serverByHost = (s, host) => H(s).servers.find((x) => x.host === host)
export const serverNamed = (s, env, name) => H(s).servers.find((x) => x.agent?.env === env && x.agent.name === name)
export function versionCompare(a, b) {
  const x = String(a).split('.').map(Number)
  const y = String(b).split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}

// What Runtime Manager shows for a server. A server that is stopped, or cannot reach the control plane, is Disconnected.
// Registering a running server needs a restart before it connects.
export function serverStatus(server) {
  if (!server.agent) return 'Not registered'
  return server.service !== 'Running' || !server.outbound || server.pendingRestart || !server.agentFiles ? 'Disconnected' : 'Running'
}
// The places Runtime Manager can deploy to in one environment: servers on their own, server groups and clusters
export function hybridTargets(s, env = s.env) {
  const h = H(s)
  const sets = [...h.groups, ...h.clusters].filter((g) => g.env === env)
  const taken = new Set(sets.flatMap((g) => g.servers))
  return [
    ...h.servers.filter((x) => x.agent?.env === env && !taken.has(x.agent.name)).map((x) => ({ name: x.agent.name, type: 'Server', env, servers: [x.agent.name] })),
    ...h.groups.filter((g) => g.env === env).map((g) => ({ name: g.name, type: 'Server Group', env, servers: g.servers })),
    ...h.clusters.filter((g) => g.env === env).map((g) => ({ name: g.name, type: 'Cluster', env, servers: g.servers })),
  ]
}
export const serversOf = (s, target) => (target?.servers ?? []).map((n) => serverNamed(s, target.env, n)).filter(Boolean)
export const nodesOf = (s, app) => serversOf(s, hybridTargets(s, app.env).find((t) => t.name === app.target && t.type === app.targetType))
// The servers where the application runs now and that answer the load balancer. The control plane does not matter here:
// applications keep serving traffic while Runtime Manager is unreachable.
export const liveNodes = (s, app) => nodesOf(s, app).filter((x) => x.service === 'Running' && app.nodes?.[x.agent.name] === 'Started' && x.apps[app.name]?.status === 'deployed')

function runOnNodes(s, app, x, manual = false) {
  if (!app.targetType) return runJob(s, app, x, manual)
  const live = liveNodes(s, app)
  // a cluster runs its schedulers on the primary node only; servers that are not clustered each run their own
  const nodes = app.targetType === 'Cluster' ? live.slice(0, 1) : live
  const busy = x.busyUntil
  for (const n of nodes) {
    x.busyUntil = busy
    runJob(s, app, x, manual, n.agent.name)
  }
}

function serverLog(s, server, level, text) {
  server.log.push({ t: s.clock, level, text })
  if (server.log.length > 200) server.log.splice(0, server.log.length - 200)
}
function undeployFrom(s, server, name) {
  delete server.apps[name]
  serverLog(s, server, 'INFO', `Undeployed app '${name}'`)
  const app = server.agent && appNamed(s, name, server.agent.env)
  if (app?.nodes?.[server.agent.name]) {
    delete app.nodes[server.agent.name]
    settleNodes(app)
  }
}
// When a server connects, the lab gives it the deployments of Runtime Manager it does not have yet
function connectServer(s, server) {
  if (serverStatus(server) !== 'Running') return
  serverLog(s, server, 'INFO', `Runtime Manager agent connected to ${CONTROL_PLANE}`)
  for (const app of s.apps.filter((a) => a.targetType && a.env === server.agent.env && a.status !== 'Stopped' && a.status !== 'Starting')) {
    if (!nodesOf(s, app).includes(server)) continue
    const have = server.apps[app.name]
    if (have?.managed && have.config === app.config && app.nodes?.[server.agent.name] === 'Started') continue
    app.nodes ??= {}
    deployOnServer(s, app, server)
    settleNodes(app)
  }
}
const onServer = (state, host, fn) =>
  edit(state, (s) => {
    const server = serverByHost(s, host)
    if (server) fn(s, server)
  })
// The Windows service of the Mule runtime: mule.bat install, then mule.bat start
export const installService = (state, host) => onServer(state, host, (s, x) => void (x.service = x.service === 'Not installed' ? 'Stopped' : x.service))
export const stopService = (state, host) =>
  onServer(state, host, (s, x) => {
    if (x.service !== 'Running') return
    x.service = 'Stopped'
    serverLog(s, x, 'INFO', 'Mule runtime stopped')
  })
export const startService = (state, host) =>
  onServer(state, host, (s, x) => {
    if (x.service !== 'Stopped') return
    x.service = 'Running'
    x.pendingRestart = false
    serverLog(s, x, 'INFO', `Mule runtime ${x.runtime} started`)
    for (const [name, a] of Object.entries(x.apps)) {
      if (a.status === 'dropped') a.status = 'deployed'
      serverLog(s, x, a.status === 'deployed' ? 'INFO' : 'ERROR', a.status === 'deployed' ? `Started app '${name}'` : `App '${name}' failed to start. ${a.error ?? ''}`.trim())
    }
    if (x.agent) {
      if (x.outbound) connectServer(s, x)
      else serverLog(s, x, 'ERROR', `Runtime Manager agent could not connect to ${CONTROL_PLANE}. Connection timed out.`)
    }
  })
// The firewall of the data center: outbound HTTPS on 443 to the control plane
export const setOutbound = (state, host, allowed) =>
  onServer(state, host, (s, x) => {
    x.outbound = allowed
    if (allowed) connectServer(s, x)
    else if (x.agent && x.service === 'Running') serverLog(s, x, 'WARN', 'Runtime Manager agent lost its connection to the control plane. Retrying.')
  })
// amc_setup -H <token> <server-name>. Returns the lines the command prints.
export function registerServer(state, host, token, name) {
  const server = serverByHost(state, host)
  const env = Object.keys(REG_TOKENS).find((e) => REG_TOKENS[e] === token)
  if (!server) return { state, out: ['No such server.'] }
  if (server.agentFiles) return { state, out: ['This server is already registered with Runtime Manager.', 'To register it again, delete conf\\mule-agent.yml and conf\\mule-agent.jks first.'] }
  if (!env) return { state, out: ['The registration token is not valid. Copy the command from Runtime Manager, Servers, Add Server.'] }
  if (!NAME_RULE.test(name ?? '')) return { state, out: ['Give the server a name: amc_setup -H <token> <server-name>'] }
  if (serverNamed(state, env, name)) return { state, out: [`A server named ${name} already exists in ${env}.`] }
  const next = edit(state, (s) => {
    const x = serverByHost(s, host)
    x.agent = { env, name }
    x.agentFiles = true
    x.removed = false
    x.pendingRestart = x.service === 'Running'
    serverLog(s, x, 'INFO', `Runtime Manager agent registered as ${name} in ${env}`)
  })
  return { state: next, out: ['Registering the Mule agent with Runtime Manager...', `Wrote conf\\mule-agent.yml and conf\\mule-agent.jks. Server ${name}, environment ${env}.`, server.service === 'Running' ? 'The runtime is running. Restart it to connect to Runtime Manager.' : 'Start the runtime to connect to Runtime Manager.'] }
}
// Deleting the agent files cuts the server off. Runtime Manager keeps its record, shown as Disconnected, until
// someone removes the server there.
export const forgetAgent = (state, host) =>
  onServer(state, host, (s, x) => {
    if (!x.agentFiles) return
    serverLog(s, x, 'INFO', 'Runtime Manager agent configuration removed')
    x.agentFiles = false
    x.pendingRestart = false
  })
// Hot deployment by hand: a jar copied into MULE_HOME\apps is unpacked into a folder named after the file, with an anchor file
export const copyToApps = (state, host, jar) =>
  onServer(state, host, (s, x) => {
    const name = jar.replace(/\.jar$/i, '')
    x.apps[name] = { jar, managed: false, config: 0, status: x.service === 'Running' ? 'deployed' : 'dropped', error: null }
    if (x.service === 'Running') serverLog(s, x, 'INFO', `Started app '${name}' from ${jar}`)
  })
export const removeAnchor = (state, host, name) => onServer(state, host, (s, x) => void (x.apps[name] && undeployFrom(s, x, name)))

// Runtime Manager, Servers: groups and clusters
export function createServerSet(state, { name, servers, type }) {
  const errors = []
  const list = servers.map((n) => serverNamed(state, state.env, n)).filter(Boolean)
  const taken = [...H(state).groups, ...H(state).clusters].filter((g) => g.env === state.env)
  if (!NAME_RULE.test(name)) errors.push('A name has 3 to 42 letters, digits and dashes.')
  if (hybridTargets(state).some((t) => t.name === name)) errors.push(`The name ${name} is already in use in ${state.env}.`)
  if (list.length < (type === 'Cluster' ? 2 : 1)) errors.push(type === 'Cluster' ? 'A cluster has at least two servers.' : 'Choose at least one server.')
  for (const x of list) {
    if (taken.some((g) => g.servers.includes(x.agent.name))) errors.push(`${x.agent.name} is already in a server group or cluster.`)
    if (Object.keys(x.apps).length) errors.push(`${x.agent.name} has applications. First stop and delete the applications from the server.`)
  }
  for (const key of ['runtime', 'agentVersion', 'java']) {
    if (new Set(list.map((x) => x[key])).size > 1) errors.push(`All servers must run the same ${key === 'runtime' ? 'Mule runtime' : key === 'java' ? 'Java' : 'Runtime Manager agent'} version: ${list.map((x) => `${x.agent.name} has ${x[key]}`).join(', ')}.`)
  }
  if (errors.length) return { state, errors }
  const next = edit(state, (s) => {
    s.hybrid[type === 'Cluster' ? 'clusters' : 'groups'].push({ name, env: s.env, servers: list.map((x) => x.agent.name).sort(), t: s.clock })
  })
  return { state: next, errors: [] }
}
export const deleteServerSet = (state, name) =>
  edit(state, (s) => {
    for (const key of ['groups', 'clusters']) s.hybrid[key] = s.hybrid[key].filter((g) => !(g.env === s.env && g.name === name))
  })
const setNamed = (s, name) => [...H(s).groups.map((g) => ['Server Group', g]), ...H(s).clusters.map((g) => ['Cluster', g])].find(([, g]) => g.env === s.env && g.name === name)
// Add Server to a group or cluster: the same rules as Create. When it joins, it gets the applications of the set.
// Sources: runtime-manager/server-group-about, runtime-manager/cluster-about
export function addToServerSet(state, setName, serverName) {
  const errors = []
  const found = setNamed(state, setName)
  const x = serverNamed(state, state.env, serverName)
  if (!found) return { state, errors: [`There is no server group or cluster named ${setName} in ${state.env}.`] }
  if (!x) return { state, errors: [`There is no server named ${serverName} in ${state.env}.`] }
  const [type, set] = found
  const members = set.servers.map((n) => serverNamed(state, state.env, n)).filter(Boolean)
  const taken = [...H(state).groups, ...H(state).clusters].filter((g) => g.env === state.env)
  if (taken.some((g) => g.servers.includes(serverName))) errors.push(`${serverName} is already in a server group or cluster.`)
  if (Object.keys(x.apps).length) errors.push(`${serverName} has applications. First stop and delete the applications from the server.`)
  for (const key of ['runtime', 'agentVersion', 'java']) {
    const want = members[0]?.[key]
    if (want !== undefined && x[key] !== want) errors.push(`All servers of ${setName} must run the same ${key === 'runtime' ? 'Mule runtime' : key === 'java' ? 'Java' : 'Runtime Manager agent'} version: ${setName} has ${want}, ${serverName} has ${x[key]}.`)
  }
  if (errors.length) return { state, errors }
  const next = edit(state, (s) => {
    const [, g] = setNamed(s, setName)
    g.servers = [...g.servers, serverName].sort()
    const server = serverNamed(s, s.env, serverName)
    serverLog(s, server, 'INFO', `Added to ${type === 'Cluster' ? 'cluster' : 'server group'} ${setName}`)
    for (const app of s.apps.filter((a) => a.env === s.env && a.targetType === type && a.target === setName && a.status !== 'Stopped' && a.status !== 'Starting')) {
      app.nodes ??= {}
      app.replicas = g.servers.length
      if (serverStatus(server) === 'Running') deployOnServer(s, app, server)
      else app.nodes[serverName] = 'Waiting'
      settleNodes(app)
    }
  })
  return { state: next, errors: [] }
}
// Remove a server from a group or cluster: the applications of the set are undeployed from it. A cluster keeps at least
// two servers, and a group at least one; to end it, delete the group instead.
export function removeFromServerSet(state, setName, serverName) {
  const found = setNamed(state, setName)
  if (!found || !found[1].servers.includes(serverName)) return { state, errors: [`${serverName} is not in ${setName}.`] }
  const [type, set] = found
  if (type === 'Cluster' && set.servers.length <= 2) return { state, errors: ['A cluster has at least two servers. Add another server first, or delete the cluster.'] }
  if (type !== 'Cluster' && set.servers.length <= 1) return { state, errors: ['A server group has at least one server. Delete the group instead.'] }
  const next = edit(state, (s) => {
    const [, g] = setNamed(s, setName)
    g.servers = g.servers.filter((n) => n !== serverName)
    const server = serverNamed(s, s.env, serverName)
    serverLog(s, server, 'INFO', `Removed from ${type === 'Cluster' ? 'cluster' : 'server group'} ${setName}`)
    for (const app of s.apps.filter((a) => a.env === s.env && a.targetType === type && a.target === setName)) {
      app.replicas = g.servers.length
      if (server.apps[app.name]?.managed) undeployFrom(s, server, app.name)
      if (app.nodes?.[serverName]) {
        delete app.nodes[serverName]
        if (app.status !== 'Stopped' && app.status !== 'Starting') settleNodes(app)
      }
      if (app.behind) delete app.behind[serverName]
    }
  })
  return { state: next, errors: [] }
}

// Runtime Manager, Servers, Remove: the server leaves Runtime Manager. Its agent files stay until someone deletes them.
export const removeServer = (state, name) =>
  edit(state, (s) => {
    const x = serverNamed(s, s.env, name)
    if (!x) return
    for (const g of [...s.hybrid.groups, ...s.hybrid.clusters]) if (g.env === s.env) g.servers = g.servers.filter((n) => n !== name)
    x.agent = null
    x.pendingRestart = false
    x.removed = true
  })
