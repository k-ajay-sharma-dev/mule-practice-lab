// What the steps of the queue, database and Kafka failures lab read from the state.
import { appNamed, mark } from '../../platform.js'
import { ticketOf } from '../../platform-release.js'
import { endOf } from '../../platform-kafka.js'
import { BIG, bulkRight, bulkSettings, idempotent, lockOf, NEED_LOCK, perCustomer, pollOk, pollSettings, sameOrder, sqlSettings } from './pkgs.js'
import { CHANGE, FIFO, FIFO_DLQ, HELD, K_CLUSTER, K_GROUP, K_TOPIC, OH, POISON_ID, POISON_RETURN, PRD, RQ, SF, SQL, WE } from './base.js'

export const prd = (s, name) => appNamed(s, name, PRD)
export const running = (s, name) => prd(s, name)?.status === 'Running'
export const propOf = (s, name, key) => ({ ...prd(s, name)?.props, ...prd(s, name)?.secrets })[key]
export const propsOf = (s, name) => ({ ...prd(s, name)?.props, ...prd(s, name)?.secrets })
export const updated = (s, name) => prd(s, name)?.updated ?? Infinity
export const seen = (s, key) => Boolean(s.seen?.[key])
const store = (s, name) => prd(s, name)?.store ?? {}
const queueOf = (s, name) => (s.queues ?? []).find((q) => q.name === name)

// What the logs, the events and the newest calls show moves on while the learner works (an app that is changed again starts a
// new line of its log), so a step that reads it keeps a fact in the saved state (s.seen) once it was true. settleFacts() is the
// settle of the lab: it writes the facts after each change.
const FACTS = {
  parked: (s) => poisonParked(s) && backlogBooked(s),
  dupes: (s) => (store(s, RQ).dupes ?? []).length > 0,
  once: (s) => bookedOnce(s),
  groups: (s) => groupsSent(s),
  archive: (s) => archiveRuns(s),
  clean: (s) => cleanRun(s),
  stable: (s) => groupStable(s),
  stuck: (s) => Boolean(store(s, WE).stuck),
  drained: (s) => lagClear(s),
}
const factKey = (k) => `fact:${k}`
export const latched = (s, k) => seen(s, factKey(k)) || Boolean(FACTS[k](s))
export const settleFacts = (s) => Object.keys(FACTS).reduce((x, k) => (!seen(x, factKey(k)) && FACTS[k](x) ? mark(x, factKey(k)) : x), s)
export const alerted = (s, name, metric) => (s.monAlerts ?? []).some((a) => a.enabled && a.env === PRD && a.resource === 'Application' && a.name_ === name && a.metric === metric)

// ---------- 1. the FIFO queue ----------
const fifo = (s) => queueOf(s, FIFO)
export const dlqFixed = (s) => {
  const q = fifo(s)
  const d = queueOf(s, q?.dlq)
  return Boolean(q?.dlq) && /fifo/i.test(d?.type ?? '') && q.attempts >= 1 && q.attempts <= 10
}
export const poisonParked = (s) => (queueOf(s, FIFO_DLQ)?.messages ?? []).some((m) => m.id === POISON_ID || String(m.body).includes(POISON_RETURN)) && !(fifo(s)?.messages ?? []).some((m) => m.id === POISON_ID)
export const backlogBooked = (s) => (fifo(s)?.messages ?? []).length === 0 && (store(s, RQ).books ?? []).length >= 30
export const blocked = (s) => (fifo(s)?.messages ?? []).some((m) => (m.lockedUntil ?? 0) > s.clock) && (fifo(s)?.messages ?? []).length > 10
export const groupFixed = (s) => running(s, RQ) && perCustomer(propsOf(s, RQ))
const groupsSent = (s) => groupFixed(s) && (store(s, RQ).pubs ?? []).some((p) => p.t > updated(s, RQ) && p.groups.length >= 2)

// ---------- 2. the acknowledgement timeout ----------
export const lockNow = (s) => lockOf(propsOf(s, RQ), fifo(s)?.lockTtl ?? 120000)
export const ackFixed = (s) => running(s, RQ) && lockNow(s) >= NEED_LOCK
const bookedOnce = (s) => {
  const after = (store(s, RQ).books ?? []).filter((b) => b.lock >= NEED_LOCK)
  return ackFixed(s) && after.length >= 2 && after.every((b) => b.n === 1)
}
export const idemFixed = (s) => running(s, RQ) && idempotent(propsOf(s, RQ))
export const bigRefund = BIG

// ---------- 3. the open transaction on SQL Server ----------
const sql = (s) => s.databases?.servers?.[SQL]
export const hung = (s) => (sql(s)?.sessions ?? []).some((x) => x.kind === 'app' && x.blockedBy)
export const holding = (s) => (sql(s)?.sessions ?? []).some((x) => x.kind === 'app' && x.openTran && x.hold)
export const released = (s) => (sql(s)?.kills ?? []).some((k) => k.app === OH && k.openTran > 0)
export const commitFirst = (s) => running(s, OH) && sqlSettings(propsOf(s, OH)).outside && sqlSettings(propsOf(s, OH)).queryTimeout >= 1 && sqlSettings(propsOf(s, OH)).queryTimeout <= 60
const archiveRuns = (s) => {
  const a = store(s, OH)
  return commitFirst(s) && !holding(s) && (a.archived ?? []).some((x) => x.t > updated(s, OH)) && (a.calls ?? []).some((c) => c.id === HELD && c.ok && c.t > updated(s, OH))
}
export const slowAlert = (s) => alerted(s, OH, 'Average Response Time')

// ---------- 4. the deadlock ----------
export const aligned = (s) => running(s, OH) && sameOrder(sqlSettings(propsOf(s, OH)))
export const retryFixed = (s) => {
  const x = sqlSettings(propsOf(s, OH))
  return running(s, OH) && x.retryOn === '1205' && x.retryMax >= 1 && x.retryMax <= 5 && x.retryWait <= 2000
}
const cleanRun = (s) => {
  const calls = (store(s, OH).calls ?? []).filter((c) => c.t > updated(s, OH))
  return aligned(s) && commitFirst(s) && calls.length >= 6 && calls.every((c) => c.ok)
}

// ---------- 5. the bulk load ----------
export const bulkFixed = (s) => {
  const x = bulkSettings(propsOf(s, SF))
  return running(s, SF) && x.mode === 'bulk' && x.size >= 200 && x.size <= 5000 && x.tx === 'per-block'
}
export const fallbackSet = (s) => running(s, SF) && bulkSettings(propsOf(s, SF)).fallback === 'row-by-row'
export const loaded = (s) => running(s, SF) && bulkRight(store(s, SF).last)
export const ranBad = (s) => Boolean(store(s, SF).last) && !bulkRight(store(s, SF).last)

// ---------- 6. the rebalance loop ----------
export const pollFixed = (s) => running(s, WE) && pollOk(pollSettings(propsOf(s, WE)))
export const looping = (s) => (store(s, WE).loops ?? 0) > 0
const groupStable = (s) => pollFixed(s) && (store(s, WE).stable ?? 0) >= 4
const group = (s) => s.kafka?.clusters?.[K_CLUSTER]?.groups?.[K_GROUP]
export const lagOf = (s) => {
  const c = s.kafka?.clusters?.[K_CLUSTER]
  const t = c?.topics?.[K_TOPIC]
  const g = group(s)
  if (!t || !g) return null
  return t.partitions.map((p) => ({ partition: p.id, lag: Math.max(0, endOf(p) - (g.offsets[K_TOPIC]?.[p.id] ?? 0)) }))
}

// ---------- 7. the record that cannot be read ----------
const poisonAt = (s) => store(s, WE).poison
export const stuckNow = (s) => Boolean(store(s, WE).stuck)
export const passed = (s) => {
  const p = poisonAt(s)
  return Boolean(p) && (group(s)?.offsets?.[K_TOPIC]?.[p.partition] ?? 0) > p.offset
}
export const unstuck = (s) => latched(s, 'stuck') && passed(s) && !stuckNow(s)
export const dltMode = (s) => running(s, WE) && pollSettings(propsOf(s, WE)).onError === 'dlt'
const lagClear = (s) => unstuck(s) && pollFixed(s) && (lagOf(s) ?? []).every((x) => x.lag <= 3)

// ---------- the closing ----------
export const ticket = (s) => ticketOf(s, CHANGE)
export const closed = (s) => ticket(s)?.state === 'Closed' && Boolean(ticket(s).closeCode) && String(ticket(s).closeNotes ?? '').trim().length >= 60
export const alertsClear = (s) => [OH, RQ, WE].every((n) => (s.monAlerts ?? []).filter((a) => a.env === PRD && a.name_ === n).every((a) => a.state !== 'Alerting'))
