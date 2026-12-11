// Production failures of the databases and the messaging of the live Brightmart landscape (go-live part 27): the names every
// chapter shares and the start state of the morning.
//
// The start is the solved state of part 24 (see golive-18.lab.js). On top of it the engine's own mechanisms are put to work in
// the order of a night: a rotated secret, a Kafka broker and a topic setting, a forgotten copy of an app that locks an Oracle
// user, a reporting session that holds a row, a regenerated client secret, a broker failover, a lock duration of Service Bus.
// The failures are not scripted: the apps, the pools and the brokers of the engine produce the logs and the screens.
import { advance, appNamed, at, deployApp, finishDeploys, MINUTE } from '../../platform.js'
import { OPS } from '../../platform-kit.js'
import { newTicketData } from '../../platform-release.js'
import { setTopicConfig, stopBroker } from '../../platform-kafka.js'
import { regenerateSecret } from '../../platform-mq.js'
import { restartNode, sendTo } from '../../platform-jms.js'
import { explorerSend, updateEntity } from '../../platform-servicebus.js'
import { addSecretVersion } from '../../platform-systems.js'
import { runSql } from '../../platform-db.js'
import { editApp, lighten, PRD } from '../golive-18/base.js'

export { PRD }
export const DAY0 = 24
export const CHANGE = 'CHG0041301'

// 1. SQL Server: the order history and its password in the Key Vault
export const OH = 'order-history-sys-api'
export const VAULT = 'brightmart-kv-prd'
export const SECRET = 'order-history-db-password'
export const ROTATED = 'lab-practice-db-pass-3'
// 2 and 3. Oracle: the carrier events
export const CE = 'carrier-events-sys-api'
export const LEGACY = 'carrier-poller-legacy'
export const ORA = 'brightmart-ora-prd'
export const ORA_USER = 'MULE_TRACK'
export const ORA_OLD = 'Track-Prd-2025'
export const BLOCKED = 500103
export const FREE = 500102
export const EVENT_BLOCKED = JSON.stringify({ shipmentId: BLOCKED, status: 'DELIVERED', location: 'DUB' })
export const EVENT_FREE = JSON.stringify({ shipmentId: FREE, status: 'IN_TRANSIT', location: 'DUB' })
// 4. Kafka: the producer of the order events
export const OE = 'order-events-sys-api'
export const K_CLUSTER = 'brightmart-events-prd'
export const K_TOPIC = 'order-events.v1'
export const K_GROUP = 'warehouse-orders'
export const K_DOWN = 3
// 5 and 6. Anypoint MQ: the returns queue
export const RQ = 'returns-queue-sys-api'
export const RQ_QUEUE = 'returns-refunds-prd'
export const RQ_DLQ = 'returns-refunds-prd-dlq'
export const MQ_CLIENT = 'returns-refund-prd'
export const DLQ_GOOD = ['R-5101', 'R-5102', 'R-5103']
export const DLQ_POISON = 'R-5104'
// 7 and 8. ActiveMQ: the refund ledger
export const RL = 'refund-ledger-sys-api'
export const AMQ = 'brightmart-amq-prd'
export const AMQ_Q = 'RETURNS.REFUNDS'
export const AMQ_DLQ = 'DLQ.RETURNS.REFUNDS'
export const AMQ_SINGLE = 'tcp://amq1-prd.brightmart.lab:61616?jms.prefetchPolicy.queuePrefetch=1'
export const AMQ_FAILOVER = 'failover:(tcp://amq1-prd.brightmart.lab:61616,tcp://amq2-prd.brightmart.lab:61616)?randomize=false&jms.prefetchPolicy.queuePrefetch=1'
export const AMQ_POISON = 'RF-8190'
export const AMQ_GOOD = ['RF-8188', 'RF-8189', 'RF-8191', 'RF-8192']
// 9. Azure Service Bus: the pickup notices
export const SP = 'store-pickup-sys-api'
export const SB_NS = 'brightmart-bus-prd'
export const SB_Q = 'pickup-ready'
export const PICKUPS = ['PU-8840', 'PU-8841', 'PU-8842', 'PU-8843']
export const TEST_PICKUP = 'PU-9001'
export const pickupBody = (id, n = 0) => JSON.stringify({ pickupId: id, orderId: `O-77${n}`, store: `S-1${n}`, phone: '+353 1 555 01' + n })

// the apps the emergency change covers
export const CHANGED = [OH, CE, LEGACY, OE, RQ, RL, SP]

const saved = (s) => JSON.parse(JSON.stringify(s))
const cut = (list, n) => (Array.isArray(list) ? list.slice(-n) : list)
const each = (obj, fn) => Object.values(obj ?? {}).forEach(fn)

// the next morning: logs, events and calls of the go-live go, configuration and system state stay (the error logs of the
// databases stay too: they are evidence here)
function trim(state) {
  const s = saved(state)
  s.seen = {}
  s.lastCalls = []
  s.events = []
  s.links = {}
  s.mail = cut(s.mail, 1)
  for (const a of s.apps) {
    a.logs = []
    delete a.history
  }
  if (s.mailServer) s.mailServer.log = cut(s.mailServer.log, 3)
  each(s.systems?.servers, (x) => (x.log = cut(x.log, 4)))
  each(s.systems?.storage, (x) => (x.log = cut(x.log, 2)))
  each(s.systems?.vaults, (x) => (x.log = cut(x.log, 8)))
  if (s.systems) s.systems.transfers = cut(s.systems.transfers, 2)
  each(s.serviceBus?.namespaces, (x) => (x.requests = cut(x.requests, 12)))
  if (s.snowflake) for (const k of ['queries', 'logins']) s.snowflake[k] = cut(s.snowflake[k], 2)
  each(s.salesforce?.orgs, (o) => {
    o.apiLog = cut(o.apiLog, 3)
    o.loginHistory = cut(o.loginHistory, 3)
  })
  if (s.sap) for (const k of ['gwlog', 'calls', 'requests']) s.sap[k] = cut(s.sap[k], 2)
  if (s.access) s.access.audit = cut(s.access.audit, 2)
  if (s.observability?.splunk) s.observability.splunk.events = []
  if (s.observability) s.observability.traces = []
  for (const k of ['tokenLog', 'audit']) if (s.epic?.[k]) s.epic[k] = cut(s.epic[k], 2)
  for (const k of ['audit', 'tx', 'syslog']) if (s.servicenow?.[k]) s.servicenow[k] = cut(s.servicenow[k], 2)
  if (s.b2b) s.b2b.tx = cut(s.b2b.tx, 2)
  if (s.aws) s.aws.trail = cut(s.aws.trail, 2)
  if (s.hl7) s.hl7.log = cut(s.hl7.log, 2)
  if (s.workday) s.workday.log = cut(s.workday.log, 2)
  if (s.msgraph) s.msgraph.log = cut(s.msgraph.log, 2)
  return s
}

const reports = (t0) => [
  { t: t0 - 27 * MINUTE, source: 'Customer Care', subject: 'Order history shows nothing new since the night', body: 'The order history of the web shop and the screen of the call centre agents stop at yesterday evening. Orders placed after midnight are not in the history, and customers who ask about them cannot be helped.\nSana, Customer Care' },
  { t: t0 - 24 * MINUTE, source: 'Warehouse Dublin', subject: 'No new web orders on the pick lists since 04:10', body: 'The pick lists stopped growing at about 04:10. The orders of the night are in the web shop history, but none of them reached us. We do not see an error, the screens are just quiet.\nAoife, Dublin DC' },
  { t: t0 - 20 * MINUTE, source: 'Carrier desk', subject: 'Scans of the carriers are not stored', body: 'Since about 05:20 the tracking events that the carriers push are answered with errors. Parcels show "unknown" in the tracking page of the shop. The carriers ask if we are down.\nLiam, Carrier desk' },
  { t: t0 - 17 * MINUTE, source: 'Finance', subject: 'Refunds of the returns portal are not booked', body: 'Since about 05:30 the portal accepts return requests and tells the customers that a refund is on its way, but none is booked. Six customers have written already. Last night three refunds were never booked either: R-5101, R-5102, R-5103.\nNora, Finance' },
  { t: t0 - 14 * MINUTE, source: 'Finance ledger', subject: 'The ledger gets no refunds from the returns system', body: 'The refund ledger shows no new booking since 05:35. The returns system says it sent them. Please look, the close of the day needs the ledger complete.\nKarl, Finance ledger' },
  { t: t0 - 9 * MINUTE, source: 'Store operations', subject: 'Customers get the pickup SMS five times, others none', body: 'Four customers wrote that they got the "your order is ready" text five times in a row. The pickup desk of S-10 says that the notices of the last hour are not all on their screen.\nDara, Store operations' },
]

// the morning, built from the solved state of part 24
export function inject(prd) {
  let s = trim(prd)
  s.env = PRD
  const gate = s.release.gate
  s.release.gate = false
  // last week, with no gate in the way: a hotfix took the query timeout of the carrier app away, the broker address of the
  // ledger app became one host, and a clean-up of its redelivery value went wrong
  s.clock = at(DAY0 - 6, 16, 20)
  const ce = appNamed(s, CE, PRD)
  s = editApp(s, CE, { props: { 'db.queryTimeout': '0' } })
  s = editApp(s, RL, { props: { 'jms.url': AMQ_SINGLE } })
  s.clock = at(DAY0 - 1, 15, 5)
  s = editApp(s, RL, { props: { 'jms.maxRedelivery': '-1' } })
  s.clock = at(DAY0, 2, 0)
  // 02:00 the rotation job writes a new password into the vault. The step that changes the login in SQL Server did not run.
  s = addSecretVersion(s, VAULT, SECRET, ROTATED, { who: 'secrets-rotation-job', contentType: 'password' })
  s = advance(s, 118 * MINUTE)
  // 03:58 the disk of broker 3 fails. 04:10 a hardening change raises min.insync.replicas of the order topic to 3
  s = stopBroker(s, K_CLUSTER, K_DOWN).state
  s = advance(s, 12 * MINUTE)
  s = setTopicConfig(s, K_CLUSTER, K_TOPIC, 'min.insync.replicas', '3').state
  s.traffic = [{ app: OE, env: PRD, method: 'POST', path: '/orders/test-events?count=2', perMinute: 1 }]
  s = advance(s, 62 * MINUTE)
  // 05:12 an infrastructure pipeline puts the lock duration of the pickup queue back to its default of 30 seconds
  s = updateEntity(s, SB_NS, SB_Q, { lockMs: 30000 })
  const bus = s.serviceBus.namespaces[SB_NS]
  bus.log[bus.log.length - 1].who = 'infra-pipeline'
  s = advance(s, 8 * MINUTE)
  // 05:20 the patch window starts a forgotten copy of the carrier app that still holds the old password of MULE_TRACK
  s = finishDeploys(deployApp(s, { name: LEGACY, pkg: CE, jar: ce.jar, replicas: 1, vCores: 0.1, props: { ...ce.props, 'db.queryTimeout': '5' }, secrets: { 'db.password': ORA_OLD } }).state)
  s.traffic = [...s.traffic, { app: LEGACY, env: PRD, method: 'GET', path: '/health', perMinute: 12 }]
  s = advance(s, 3 * MINUTE)
  s.traffic = [...s.traffic.filter((t) => t.app !== LEGACY), { app: LEGACY, env: PRD, method: 'GET', path: '/health', perMinute: 6 }]
  // 05:24 a report job of the BI team updates a shipment and keeps its transaction open
  s = runSql(s, ORA, `UPDATE BRIGHTMART.SHIPMENTS SET STATUS = 'HOLD' WHERE SHIPMENT_ID = ${BLOCKED}`).state
  const ora = s.databases.servers[ORA]
  Object.assign(ora.sessions.find((x) => x.id === ora.console), { login: 'MULE_REPORT', host: 'BI-GW-02', program: 'Power BI Gateway' })
  ora.console = null
  s.traffic = [...s.traffic, { app: CE, env: PRD, method: 'POST', path: '/tracking-events', body: EVENT_BLOCKED, perMinute: 2 }, { app: CE, env: PRD, method: 'POST', path: '/tracking-events', body: EVENT_FREE, perMinute: 1 }]
  s = advance(s, 7 * MINUTE)
  // 05:30 the client secret of the returns client app is regenerated, and the portal keeps sending. Three refunds from last night
  // wait in the dead letter queue: a bad release failed them three times at 23:20
  s = regenerateSecret(s, PRD, MQ_CLIENT)
  const queue = (name) => s.queues.find((x) => x.name === name)
  const ret = (id, amount) => JSON.stringify({ returnId: id, orderId: `O-${Number(id.slice(2)) - 2000}`, amount, reason: 'damaged', at: s.clock })
  DLQ_GOOD.forEach((id, i) => queue(RQ_DLQ).messages.push({ id: `m-d${i + 1}`, body: ret(id, 12 + i * 3.5), deliveries: 3, t: at(DAY0 - 1, 23, 20 + i), from: RQ_QUEUE }))
  queue(RQ_DLQ).messages.push({ id: 'm-d4', body: JSON.stringify({ returnId: DLQ_POISON, orderId: 'O-3104', amount: 'twelve euro', reason: 'damaged' }), deliveries: 3, t: at(DAY0 - 1, 23, 23), from: RQ_QUEUE })
  for (let i = 0; i < 6; i++) {
    queue(RQ_QUEUE).messages.push({ id: `m-b${i + 1}`, body: ret(`R-53${String(i + 1).padStart(2, '0')}`, 14 + i * 2.5), deliveries: 0, t: s.clock })
    s = advance(s, MINUTE)
  }
  // 05:36 amq1 is restarted for a patch and amq2 takes over; the returns system keeps sending refunds, one of them with the amount 0
  s = restartNode(s, AMQ, 'amq1', 240).state
  const refund = (id, amount) => JSON.stringify({ refundId: id, returnId: `R-${Number(id.slice(3)) - 2700}`, amount, currency: 'EUR', at: s.clock })
  for (const id of [AMQ_GOOD[0], AMQ_GOOD[1], AMQ_POISON, AMQ_GOOD[2], AMQ_GOOD[3]]) {
    s = sendTo(s, AMQ, { dest: AMQ_Q, body: refund(id, id === AMQ_POISON ? 0 : 20 + (Number(id.slice(3)) % 7)), count: 1, persistent: true }).state
    s = advance(s, MINUTE)
  }
  // 05:41 customers collect orders: four pickups, each one is sent again and again because the lock ends before the work does
  PICKUPS.forEach((id, i) => {
    s = explorerSend(s, SB_NS, SB_Q, { body: JSON.stringify({ pickupId: id, orderId: `O-77${i}`, store: `S-1${i}`, phone: `+353 1 555 01${i}`, at: s.clock }), messageId: id, contentType: 'application/json', subject: 'PickupReady' }).state
    s = advance(s, MINUTE)
  })
  s = advance(s, 26 * MINUTE)
  // the reports and the emergency change of the lead
  s.mail = [...cut(s.mail, 3), ...reports(s.clock).map((m) => ({ to: OPS, ...m }))]
  const ticket = newTicketData(41301, {
    type: 'Emergency',
    short: 'Data and messaging incidents of the morning',
    risk: 'Moderate',
    impl: 'Fix each cause with the smallest change, one system at a time, and prove it.',
    test: 'Each flow works again and its alert clears.',
    backout: 'Put the earlier value back.',
    start: at(DAY0, 6, 0),
    end: at(DAY0, 23, 0),
    rollbackMinutes: 30,
    cis: CHANGED,
    state: 'Implement',
    opened: at(DAY0, 6, 5),
  })
  ticket.approvals = ticket.approvals.map((a) => ({ ...a, state: 'Approved', t: at(DAY0, 6, 7), comment: 'Approved for the incidents of the morning.' }))
  ticket.notes = [{ t: at(DAY0, 6, 7), who: 'Priya Raman, change manager', text: 'Emergency change approved for the apps of the morning. Close it with the causes and the prevention.' }]
  s.release.tickets = [...s.release.tickets, ticket]
  s.release.gate = gate
  s.seen = {}
  s.lastCalls = []
  return light(s)
}

// the apps of the incidents keep their newest log lines (cut short), the rest of the state is lightened as in part 26
export function light(state) {
  const mine = Object.fromEntries(CHANGED.map((n) => [n, appNamed(state, n, PRD)?.logs?.slice(-14).map((l) => ({ ...l, text: l.text.slice(0, 700) })) ?? []]))
  const s = lighten(state)
  for (const n of CHANGED) {
    const a = appNamed(s, n, PRD)
    if (a) a.logs = mine[n]
  }
  s.mail = cut(s.mail, 16)
  s.events = s.events.slice(-60)
  for (const acc of Object.values(s.mailServer?.accounts ?? {})) for (const k of Object.keys(acc.folders ?? {})) acc.folders[k] = cut(acc.folders[k], 3)
  return s
}
