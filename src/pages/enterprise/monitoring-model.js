// Monitoring: the read model of the operations monitoring screen (modules/monitoring.jsx), the way a NOC or an
// observability tool shows an estate. Pure: every function reads the shared practice state and returns plain data.
//
// What it follows (see the report of the change for the sources):
//  - the four golden signals of Google SRE: traffic (calls a minute), errors (4xx, 5xx), latency (p95) and saturation
//    (consumer lag, queue depth, dead letters), over the last practice hour of the lab clock;
//  - an availability SLO with an error budget: the share of calls without a server error against a target, and how much
//    of the hour's budget the 5xx calls used (burn rate 1 = the budget is used exactly at the end of the window);
//  - alerts from simple rules (5xx rate above 5%, an API stopped or failed, a consumer lagging for 30 minutes, a
//    dead-letter queue that is not empty, a system of record down), each with a link to where it is fixed, and an
//    acknowledgement that a responder works on it (triggered -> acknowledged; an alert whose cause is gone resolves).
//
// Sources of the numbers in the state (platform.js and brightmart-events.js):
//  - state.events: { k: 'in', app, env, s: status, ms, t } per call, { k: 'msg', app, env, s: 'ok'|'failed', t } per
//    message an app took; a call to an app that is not running is recorded with 503, status 0 means connection refused;
//  - state.apps: status (Running, Stopped, Failed, Starting ...) and logs [{ t, level, text }];
//  - state.eventBus: the copies of each business event per subscriber (backlog(), since = waiting since);
//  - state.kafka.clusters['brightmart-events']: consumer groups with committed offsets (lagOf), the <topic>.dlt topics;
//  - state.serviceBus: subscriptions and queues with their $DeadLetterQueue (countsOf);
//  - state.queues: Anypoint MQ queues and their dead letter queues;
//  - state.backends: a system of record stopped ({ up: false }) or slowed ({ ms }) on the Backends page;
//  - state.servicenow: the incidents the monitoring and the consumers raised.
//
// State of its own: state.monitoring.acks = { [alertId]: { by, at } }, written by acknowledge() / unacknowledge().
import { HOUR, MINUTE } from '../../lab/platform.js'
import { backlog, CLUSTER, LAG_ALERT_MS, SB_TOPIC, SUBSCRIBERS } from '../../lab/brightmart-events.js'
import { lagOf, topicCount } from '../../lab/platform-kafka.js'
import { countsOf, DLQ } from '../../lab/platform-servicebus.js'
import { CHOICES, displayOf, rowsOf } from '../../lab/platform-servicenow.js'
import { ENTERPRISE_BACKENDS } from '../../lab/platform-enterprise-packages.js'
import { SYSTEMS as SOR } from '../../lab/brightmart-sor.js'

export const ENV = 'Sandbox'
export const WINDOW = HOUR // the practice hour the signals are counted over
export const BUCKETS = 12 // points of a sparkline (5 lab minutes each)
export const SLO = 99.5 // availability target of the Sandbox APIs, in percent of calls without a server error
export const RULES = [
  { id: 'api-5xx', name: 'Server errors above 5%', text: 'More than 5% of the calls of an API in the last hour answered 5xx or were refused.', severity: 'High' },
  { id: 'app-down', name: 'API not running', text: 'An API of Sandbox is stopped or failed: every call to it answers 503.', severity: 'Critical' },
  { id: 'consumer-lag', name: 'Consumer lag for 30 minutes', text: 'A consumer has had messages waiting for 30 minutes or more.', severity: 'High' },
  { id: 'dead-letters', name: 'Dead letters', text: 'A dead-letter queue or topic holds messages: someone has to fix the cause and replay them.', severity: 'Medium' },
  { id: 'system-down', name: 'System of record down', text: 'A system of record does not answer, or answers very slowly.', severity: 'Critical' },
]
export const SEVERITY_ORDER = { Critical: 0, High: 1, Medium: 2, Low: 3 }
const OPEN_INCIDENT = ['1', '2', '3'] // New, In Progress, On Hold

// ---------- places of the console (the shapes of live-trace.js labHref) ----------

export const places = {
  logs: (app) => ({ product: 'Runtime Manager', app, tab: 'Logs' }),
  app: (app) => ({ product: 'Runtime Manager', app }),
  group: (group) => ({ product: 'Kafka', cluster: CLUSTER, view: 'consumers', group }),
  topic: (topic) => ({ product: 'Kafka', cluster: CLUSTER, view: 'topics', topic, tab: 'Messages' }),
  serviceBus: () => ({ product: 'Azure Service Bus' }),
  mq: (queue) => ({ product: 'MQ', queue }),
  backends: () => ({ product: 'Backends' }),
  incident: (id) => (id ? { product: 'ServiceNow', rec: { table: 'incident', id } } : { product: 'ServiceNow', page: 'incident' }),
  monitoring: () => ({ product: 'Monitoring' }),
}

// ---------- small helpers ----------

const pct = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : null)
export const isServerError = (e) => e.k === 'in' && (e.s === 0 || (typeof e.s === 'number' && e.s >= 500))
export const isClientError = (e) => e.k === 'in' && typeof e.s === 'number' && e.s >= 400 && e.s < 500
export function percentile(values, p) {
  const list = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  if (!list.length) return null
  return list[Math.min(list.length - 1, Math.max(0, Math.ceil((p / 100) * list.length) - 1))]
}
const windowOf = (state) => {
  const to = state?.clock ?? 0
  return { from: to - WINDOW, to }
}
const inWindow = (state) => {
  const { from, to } = windowOf(state)
  return (state?.events ?? []).filter((e) => e.env === ENV && e.t > from && e.t <= to)
}
const sandboxApps = (state) => (state?.apps ?? []).filter((a) => a.env === ENV)
const appOf = (state, name) => sandboxApps(state).find((a) => a.name === name) ?? null
const isDown = (status) => status === 'Stopped' || status === 'Failed'

// calls and errors in BUCKETS equal pieces of the window, oldest first
function sparkOf(events, from, to) {
  const size = (to - from) / BUCKETS
  const calls = Array(BUCKETS).fill(0)
  const errors = Array(BUCKETS).fill(0)
  for (const e of events) {
    if (e.k !== 'in') continue
    const i = Math.min(BUCKETS - 1, Math.max(0, Math.floor((e.t - from - 1) / size)))
    calls[i] += 1
    if (isServerError(e)) errors[i] += 1
  }
  return { calls, errors }
}

// ---------- golden signals ----------

function signalsOf(events, minutes) {
  const calls = events.filter((e) => e.k === 'in')
  const c4xx = calls.filter(isClientError).length
  const c5xx = calls.filter(isServerError).length
  return {
    calls: calls.length,
    c4xx,
    c5xx,
    errorRate: pct(c5xx, calls.length),
    availability: calls.length ? Math.round(((calls.length - c5xx) / calls.length) * 1000) / 10 : null,
    p95: percentile(calls.map((e) => Number(e.ms)), 95),
    perMinute: Math.round((calls.length / Math.max(1, minutes)) * 10) / 10,
    messages: events.filter((e) => e.k === 'msg').length,
    messagesFailed: events.filter((e) => e.k === 'msg' && e.s !== 'ok').length,
  }
}

// The KPI strip: availability, p95 latency, 5xx error rate and throughput of every Sandbox API over the practice hour,
// with the error budget of the availability SLO.
export function overview(state) {
  const { from, to } = windowOf(state)
  const sig = signalsOf(inWindow(state), (to - Math.max(0, from)) / MINUTE)
  const budget = sig.calls * (1 - SLO / 100) // server errors the hour may have
  const burn = sig.calls ? Math.round((sig.c5xx / budget) * 10) / 10 : null
  const budgetLeft = sig.calls ? Math.max(0, Math.round((1 - sig.c5xx / budget) * 1000) / 10) : null
  return { ...sig, from, to, slo: SLO, burn, budgetLeft, sloMet: sig.availability === null ? null : sig.availability >= SLO }
}

// ---------- the APIs ----------

// One row per app of Sandbox (and per app that was called there but is not deployed):
// { name, status, calls, c4xx, c5xx, errorRate, p95, perMinute, messages, messagesFailed, lastError, lastCall, spark,
//   replicas, place }
export function apiRows(state) {
  const { from, to } = windowOf(state)
  const events = inWindow(state)
  const byApp = new Map()
  for (const e of events) if (e.app) (byApp.get(e.app) ?? byApp.set(e.app, []).get(e.app)).push(e)
  const names = [...new Set([...sandboxApps(state).map((a) => a.name), ...byApp.keys()])]
  return names
    .map((name) => {
      const app = appOf(state, name)
      const list = byApp.get(name) ?? []
      const errorLine = [...(app?.logs ?? [])].reverse().find((l) => l.level === 'ERROR' || l.level === 'FATAL')
      const lastCall = list.filter((e) => e.k === 'in').at(-1)?.t ?? null
      return {
        name,
        status: app?.status ?? 'Not deployed',
        replicas: app?.replicas ?? null,
        ...signalsOf(list, (to - Math.max(0, from)) / MINUTE),
        lastError: errorLine ? { t: errorLine.t, text: String(errorLine.text).split('\n')[0].replace(/^event:\S+ /, '') } : null,
        lastCall,
        spark: sparkOf(list, from, to),
        place: places.logs(name),
      }
    })
    .sort((a, b) => Number(isDown(b.status)) - Number(isDown(a.status)) || (b.c5xx ?? 0) - (a.c5xx ?? 0) || b.calls - a.calls || a.name.localeCompare(b.name))
}

// ---------- messaging ----------

const deployedConsumer = (state, sub) => sub.apps.map((n) => appOf(state, n)).find(Boolean) ?? null
function openSince(state) {
  const out = {}
  for (const e of state?.eventBus?.events ?? [])
    for (const c of e.copies ?? []) if (c.sub && (c.status === 'waiting' || c.status === 'retrying')) out[c.sub] = Math.min(out[c.sub] ?? Infinity, c.since ?? e.t)
  return out
}

// The consumers of the event backbone, the dead-letter topics, the Service Bus entities and the Anypoint MQ queues:
// { consumers: [...], deadLetterTopics: [...], serviceBus: [...], mq: [...], totals }
export function messaging(state) {
  const now = state?.clock ?? 0
  const back = backlog(state)
  const since = openSince(state)
  const cluster = state?.kafka?.clusters?.[CLUSTER] ?? null
  const groups = cluster?.groups ?? {}
  const consumers = []
  const seen = new Set()
  for (const sub of Object.values(SUBSCRIBERS)) {
    const app = deployedConsumer(state, sub)
    const g = sub.via === 'servicebus' ? null : groups[sub.group]
    const lag = g ? (g.topics ?? []).reduce((n, topic) => n + (lagOf(cluster, topic, sub.group).total ?? 0), 0) : null
    const b = back[sub.id] ?? { waiting: 0, retrying: 0, dead: 0 }
    seen.add(sub.group)
    const oldest = Number.isFinite(since[sub.id]) ? since[sub.id] : null
    consumers.push({
      id: sub.id,
      name: sub.name,
      group: sub.group,
      via: sub.via === 'servicebus' ? 'Service Bus' : 'Kafka',
      app: app?.name ?? null,
      appStatus: app?.status ?? (sub.apps.length ? 'Not deployed' : 'Lab connector'),
      lag: lag ?? b.waiting + b.retrying,
      waiting: b.waiting,
      retrying: b.retrying,
      dead: b.dead,
      oldest,
      lagMinutes: oldest === null ? 0 : Math.floor((now - oldest) / MINUTE),
      place: sub.via === 'servicebus' ? places.serviceBus() : places.group(sub.group),
    })
  }
  // other consumer groups of the cluster (a lab's own consumer)
  for (const [gid, g] of Object.entries(groups)) {
    if (seen.has(gid)) continue
    const lag = (g.topics ?? []).reduce((n, topic) => n + (lagOf(cluster, topic, gid).total ?? 0), 0)
    consumers.push({ id: `group:${gid}`, name: `Consumer group ${gid}`, group: gid, via: 'Kafka', app: g.members?.[0]?.app ?? null, appStatus: g.members?.length ? 'Running' : g.state ?? 'Empty', lag, waiting: lag, retrying: 0, dead: 0, oldest: null, lagMinutes: 0, place: places.group(gid) })
  }
  const deadLetterTopics = Object.entries(cluster?.topics ?? {})
    .filter(([name]) => /\.dlt$/i.test(name))
    .map(([name, t]) => ({ name, messages: topicCount(t), place: places.topic(name) }))
  const serviceBus = []
  for (const ns of Object.values(state?.serviceBus?.namespaces ?? {})) {
    for (const q of Object.values(ns.queues ?? {})) {
      const c = countsOf(q)
      serviceBus.push({ namespace: ns.name, path: q.name, kind: 'Queue', active: c.active, deadLetter: c.deadLetter, place: places.serviceBus() })
    }
    for (const t of Object.values(ns.topics ?? {}))
      for (const sub of Object.values(t.subscriptions ?? {})) {
        const c = countsOf(sub)
        serviceBus.push({ namespace: ns.name, path: `${t.name}/subscriptions/${sub.name}`, kind: 'Subscription', active: c.active, deadLetter: c.deadLetter, place: places.serviceBus() })
      }
  }
  const queues = (state?.queues ?? []).filter((q) => !q.env || q.env === ENV)
  const dlqNames = new Set(queues.map((q) => q.dlq).filter(Boolean))
  const mq = queues.map((q) => ({ name: q.name, depth: (q.messages ?? []).length, inFlight: (q.messages ?? []).filter((m) => m.lockedUntil > now || m.inFlight).length, isDlq: dlqNames.has(q.name) || /dlq$/i.test(q.name), dlq: q.dlq ?? null, place: places.mq(q.name) }))
  const totals = {
    lag: consumers.reduce((n, c) => n + (c.lag ?? 0), 0),
    lagging: consumers.filter((c) => c.lag > 0).length,
    deadLetters: consumers.reduce((n, c) => n + c.dead, 0) + serviceBus.reduce((n, x) => n + x.deadLetter, 0) + mq.filter((q) => q.isDlq).reduce((n, q) => n + q.depth, 0),
    dltMessages: deadLetterTopics.reduce((n, t) => n + t.messages, 0),
    mqDepth: mq.filter((q) => !q.isDlq).reduce((n, q) => n + q.depth, 0),
    sbDeadLetters: serviceBus.reduce((n, x) => n + x.deadLetter, 0),
  }
  return { cluster: cluster ? { name: CLUSTER, brokersUp: (cluster.brokers ?? []).filter((b) => b.up !== false).length, brokers: (cluster.brokers ?? []).length } : null, consumers, deadLetterTopics, serviceBus, mq, totals, sbTopic: SB_TOPIC, dlqName: DLQ }
}

// ---------- systems of record ----------

// { id, name, status: 'Up'|'Slow'|'Down', ms, normalMs, app, appStatus, place }
export function systems(state) {
  return Object.entries(ENTERPRISE_BACKENDS).map(([id, def]) => {
    const b = state?.backends?.[id] ?? {}
    const ms = Number(b.ms ?? def.ms)
    const status = b.up === false ? 'Down' : ms >= Math.max(2000, def.ms * 10) ? 'Slow' : 'Up'
    const sor = SOR.find((x) => x.backend === id)
    const app = sor ? appOf(state, sor.app) : null
    return { id, name: def.name, status, ms, normalMs: def.ms, since: b.t ?? null, app: sor?.app ?? null, appStatus: sor ? (app?.status ?? 'Not deployed') : null, place: places.backends() }
  })
}

// ---------- ServiceNow ----------

// the incidents that are not resolved, newest first: { id, number, short, priority, priorityText, state, stateText,
//   group, opened, correlation, place }
export function incidents(state) {
  const y = state?.servicenow
  return rowsOf(y, 'incident')
    .filter((r) => OPEN_INCIDENT.includes(String(r.state)))
    .map((r) => ({
      id: r.sys_id,
      number: r.number,
      short: r.short_description ?? '',
      priority: String(r.priority ?? '5'),
      priorityText: CHOICES.priority[r.priority] ?? String(r.priority ?? ''),
      state: String(r.state),
      stateText: CHOICES.state[r.state] ?? String(r.state),
      group: r.assignment_group ? displayOf(y, 'incident', 'assignment_group', r.assignment_group) : '',
      opened: r.opened_at ?? r.sys_created_on ?? '',
      correlation: r.correlation_id ?? '',
      place: places.incident(r.sys_id),
    }))
    .reverse()
}

// ---------- alerts ----------

const ruleOf = (id) => RULES.find((r) => r.id === id)
const alert = (rule, key, fields) => ({ id: `${rule}:${key}`, rule, ruleName: ruleOf(rule).name, severity: ruleOf(rule).severity, ...fields })

// The alerts the rules raise now, most severe first:
// { id, rule, ruleName, severity, title, text, since, place, link, acked, ack: { by, at } | null }
export function alerts(state, parts = {}) {
  const now = state?.clock ?? 0
  const apis = parts.apis ?? apiRows(state)
  const msg = parts.messaging ?? messaging(state)
  const sys = parts.systems ?? systems(state)
  const events = parts.events ?? inWindow(state)
  const incidentOf = (key) => (parts.incidents ?? incidents(state)).find((i) => i.correlation === key) ?? null
  const list = []
  for (const a of apis) {
    if (isDown(a.status)) {
      const app = appOf(state, a.name)
      list.push({ ...alert('app-down', a.name, { title: `${a.name} is ${a.status.toLowerCase()}`, text: a.status === 'Failed' ? `The deployment failed${app?.error ? `: ${app.error}` : ''}. Calls answer 503.` : 'Every call to it answers 503 until it is started again.', since: app?.updated ?? null, place: places.app(a.name), link: 'Open in Runtime Manager' }), severity: a.status === 'Failed' ? 'Critical' : 'High' })
    }
    if (a.calls > 0 && a.errorRate > 5) {
      const first = events.find((e) => e.app === a.name && isServerError(e))
      list.push(alert('api-5xx', a.name, { title: `${a.name}: ${a.errorRate}% server errors`, text: `${a.c5xx} of ${a.calls} calls in the last hour answered 5xx or were refused.${a.lastError ? ` Last error: ${a.lastError.text}` : ''}`, since: first?.t ?? null, place: places.logs(a.name), link: 'Logs in Runtime Manager' }))
    }
  }
  for (const c of msg.consumers) {
    if (c.oldest !== null && now - c.oldest >= LAG_ALERT_MS && c.waiting + c.retrying > 0)
      list.push(alert('consumer-lag', c.group, {
        incident: incidentOf(`lag:${c.id}`)?.number ?? null, title: `${c.name}: ${c.waiting + c.retrying} message(s) waiting for ${c.lagMinutes} min`, text: `${c.via === 'Kafka' ? `Consumer group ${c.group}` : `Subscription ${SB_TOPIC}/${c.group}`}${c.app ? `, consumer ${c.app} is ${String(c.appStatus).toLowerCase()}` : ''}.`, since: c.oldest + LAG_ALERT_MS, place: c.app && c.appStatus !== 'Running' ? places.app(c.app) : c.place, link: c.app && c.appStatus !== 'Running' ? `Open ${c.app}` : c.via === 'Kafka' ? 'Open the consumer group' : 'Open Service Bus' }))
    if (c.dead > 0) list.push(alert('dead-letters', `sub:${c.id}`, { title: `${c.name}: ${c.dead} dead-lettered`, text: `${c.dead} event(s) went to the dead letters after the maximum delivery count. Fix the cause, then replay them.`, since: null, place: c.via === 'Kafka' ? places.group(c.group) : places.serviceBus(), link: c.via === 'Kafka' ? 'Open Kafka' : 'Open Service Bus' }))
  }
  for (const x of msg.serviceBus) if (x.deadLetter > 0 && !msg.consumers.some((c) => c.via === 'Service Bus' && c.dead > 0 && x.path.endsWith(`/${c.group}`))) list.push(alert('dead-letters', `sb:${x.path}`, { title: `Service Bus ${x.path}: ${x.deadLetter} dead letter(s)`, text: `The ${DLQ} of ${x.path} in ${x.namespace} holds messages.`, since: null, place: x.place, link: 'Open Service Bus' }))
  for (const q of msg.mq) if (q.isDlq && q.depth > 0) list.push(alert('dead-letters', `mq:${q.name}`, { title: `Anypoint MQ ${q.name}: ${q.depth} message(s)`, text: 'The dead letter queue holds messages a consumer gave up on.', since: null, place: q.place, link: 'Open MQ' }))
  for (const s of sys)
    if (s.status !== 'Up') list.push({ ...alert('system-down', s.id, { title: `${s.name} is ${s.status === 'Down' ? 'down' : 'slow'}`, text: s.status === 'Down' ? 'The system does not answer: the APIs that call it fail.' : `It answers in ${s.ms} ms instead of about ${s.normalMs} ms.`, since: s.since, place: s.place, link: 'Open Backends' }), severity: s.status === 'Down' ? 'Critical' : 'Medium' })
  const acks = state?.monitoring?.acks ?? {}
  return list
    .map((a) => {
      const ack = acks[a.id] ?? null
      // an acknowledgement holds for the alert it was given to: one that came back after it (since later) is new again
      const acked = Boolean(ack) && (a.since === null || a.since === undefined || ack.at >= a.since)
      return { ...a, ack: acked ? ack : null, acked }
    })
    .sort((a, b) => Number(a.acked) - Number(b.acked) || SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.title.localeCompare(b.title))
}

// ---------- everything at once ----------

export function monitoringView(state) {
  const apis = apiRows(state)
  const msg = messaging(state)
  const sys = systems(state)
  const inc = incidents(state)
  return { overview: overview(state), apis, messaging: msg, systems: sys, incidents: inc, alerts: alerts(state, { apis, messaging: msg, systems: sys, incidents: inc }) }
}

// ---------- the only writes: acknowledgements ----------

export function acknowledge(state, alertId, by = 'admin') {
  if (!alertId) return { state, ok: false, message: 'No alert to acknowledge.' }
  const acks = { ...(state.monitoring?.acks ?? {}), [alertId]: { by, at: state.clock ?? 0 } }
  return { state: { ...state, monitoring: { ...state.monitoring, acks } }, ok: true, message: 'Alert acknowledged.' }
}
export function unacknowledge(state, alertId) {
  const acks = { ...(state.monitoring?.acks ?? {}) }
  if (!acks[alertId]) return { state, ok: false, message: 'The alert is not acknowledged.' }
  delete acks[alertId]
  return { state: { ...state, monitoring: { ...state.monitoring, acks } }, ok: true, message: 'Acknowledgement removed.' }
}
