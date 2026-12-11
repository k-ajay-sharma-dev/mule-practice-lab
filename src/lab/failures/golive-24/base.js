// Production failures of FIFO queues, SQL Server locks, bulk loads and Kafka rebalances (go-live part 32): the names every
// chapter shares and the start state of the morning.
//
// The start is the solved state of part 24 (everything live in Production, built lazily from golive.lab.js). On top of it the
// night is played with the engine: a nightly bulk load that rolls back, a FIFO queue that gets a return request that cannot be
// read, an order history whose archive job keeps a transaction open and whose two writers deadlock, and a consumer group that
// is removed from its group every minute. The failures are not scripted: the apps, the queues, SQL Server and Kafka of the
// engine produce the logs and the screens.
import { advance, appNamed, at, everyMs, MINUTE, stopApp } from '../../platform.js'
import { packageOf } from '../../platform-packages.js'
import { change, OPS } from '../../platform-kit.js'
import { newTicketData } from '../../platform-release.js'
import { createQueue } from '../../platform-mq.js'
import { produceMessage } from '../../platform-kafka.js'
import { addDeadlock, newSqlServer, dbCtx } from '../../platform-db.js'
import { lighten, PRD } from '../golive-18/base.js'
import { BAD_VALUE, BAD_SKU, BAD_ROW, FIFO, FIFO_DLQ, HELD, OH, OH_VARIANT, RQ, RQ_VARIANT, SF, SF_VARIANT, SQL, WE, WE_VARIANT, ROWS } from './pkgs.js'

export { PRD }
export { BAD_SKU, BAD_ROW, FIFO, FIFO_DLQ, HELD, OH, RQ, SF, SQL, WE, ROWS }
export const DAY0 = 25
export const CHANGE = 'CHG0041333'
export const OE = 'order-events-sys-api'
export const K_CLUSTER = 'brightmart-events-prd'
export const K_TOPIC = 'order-events.v1'
export const K_DLT = 'order-events.v1.DLT'
export const K_GROUP = 'warehouse-orders'
export const POISON_PARTITION = 2
export const POISON_ID = 'm-p1'
export const POISON_RETURN = 'R-5099'
export const SQL_HOST = 'sql-prd.brightmart.lab'

// the apps the emergency change covers
export const CHANGED = [RQ, OH, SF, WE, OE]

const saved = (s) => JSON.parse(JSON.stringify(s))
const cut = (list, n) => (Array.isArray(list) ? list.slice(-n) : list)
const each = (obj, fn) => Object.values(obj ?? {}).forEach(fn)

// the next morning: logs, events and calls of the go-live go, configuration and system state stay
function trim(state) {
  const s = saved(state)
  s.seen = {}
  s.lastCalls = []
  s.events = []
  s.links = {}
  s.mail = cut(s.mail, 1)
  s.traffic = []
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

// a change of the package, some properties or protected properties of a Production app; the rest stays as it is
export const editApp = (state, name, { pkg, props = {}, secrets = {} }) => {
  const a = appNamed(state, name, PRD)
  return change(state, name, { ...(pkg && { pkg }), props: { ...a.props, ...props }, secrets: { ...a.secrets, ...secrets } })
}

// an app that moves to another package keeps the schedules of the old one: the flows of the new package replace them
const withSchedules = (s, name) => {
  const a = appNamed(s, name, PRD)
  const pkg = packageOf(a.pkg)
  const wanted = pkg.schedules ?? []
  a.schedules = [
    ...a.schedules.filter((x) => wanted.some((w) => w.flow === x.flow)),
    ...wanted.filter((w) => !a.schedules.some((x) => x.flow === w.flow)).map((w) => ({ ...w, at: s.clock + (w.type === 'fixed' ? everyMs(w) : 0), busyUntil: 0, last: null })),
  ]
  return s
}

// The logs and the records of the other systems that the go-live parts filled keep their newest lines only. The lists that this
// lab reads (apps, queues, SQL Server, Kafka) are not touched.
const LOGLIKE = new Set(['log', 'requests', 'queries', 'copies', 'logins', 'apiLog', 'loginHistory', 'audit', 'obs', 'tokenLog', 'trail', 'gwlog', 'calls', 'signons', 'tx', 'syslog', 'transfers'])
const THIN = ['mailServer', 'serviceBus', 'snowflake', 'systems', 'epic', 'aws', 'hl7', 'workday', 'servicenow', 'b2b', 'sap', 'shopify', 'msgraph', 'salesforce', 'jms']
function thinOf(obj, n, depth = 0) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    if (Array.isArray(v) && LOGLIKE.has(k)) obj[k] = v.slice(-n)
    else if (v && typeof v === 'object' && !Array.isArray(v) && depth < 4) thinOf(v, n, depth + 1)
  }
}

const reports = (t0) => [
  { t: t0 - 33 * MINUTE, source: 'Supply planning', subject: 'The stock table of the morning is empty', body: 'The stock levels that the pick planning reads from the SQL Server staging table are empty since the night. The load of the stock file of 01:00 is red in Runtime Manager. The planners work with yesterday\'s file from their mail.\nHelena, Supply planning' },
  { t: t0 - 28 * MINUTE, source: 'Finance', subject: 'Refunds of the returns portal have stopped, and some are booked twice', body: 'Since about 04:50 only some returns of the portal get their refund. Customers C-11 and others wrote that nothing was booked for days, and last night the ledger showed refunds booked twice. Nora is not sure which comes first. Please look at both.\nNora, Finance' },
  { t: t0 - 22 * MINUTE, source: 'Customer Care', subject: 'The status of orders does not change, and some changes fail', body: 'Since about 05:15 an agent who sets an order to SHIPPED waits half a minute and gets "Gateway timeout" for order O-1002. For other orders the answer is sometimes an error and sometimes it works. The order history screen is the same for everybody.\nSana, Customer Care' },
  { t: t0 - 16 * MINUTE, source: 'Warehouse Dublin', subject: 'Pick lists are an hour behind and the same orders arrive again', body: 'The pick lists of Dublin run about an hour behind since 05:40. Orders that we already picked show up again on the lists. We do not see an error, the screens are just slow and repeat themselves.\nAoife, Dublin DC' },
  { t: t0 - 7 * MINUTE, source: 'Warehouse Dublin', subject: 'Some pick lists never move, even after the others catch up', body: 'After a while the pick lists of the pickers of aisle 2 stay empty, while every other aisle is fine. We looked at the orders of that aisle in the web shop, they exist.\nAoife, Dublin DC' },
]

// with the staging table the nightly stock load empties and fills
const sqlServer = () => {
  const srv = newSqlServer(SQL, { host: SQL_HOST })
  dbCtx({ clock: 0, databases: { servers: { [SQL]: srv } } }).ensureTable(SQL, 'dbo.stock_staging', { columns: [['sku', 'varchar(16)'], ['warehouse', 'varchar(8)'], ['qty', 'int']], pk: ['sku'] })
  return srv
}

// the morning, built from the solved state of part 24
export function inject(prd) {
  let s = trim(prd)
  s.env = PRD
  const gate = s.release.gate
  s.release.gate = false
  // the rest of the landscape keeps its apps and its history, and its jobs rest for this morning: each tick of the clock would
  // write their logs, events and records again, and the saved run would fill up
  const mine = new Set(CHANGED)
  for (const a of s.apps) if (!mine.has(a.name)) for (const x of a.schedules ?? []) x.enabled = false
  s.databases.servers[SQL] = sqlServer()
  s.clock = at(DAY0 - 1, 22, 0)
  // 22:00 the nightly bulk load of the stock file: one block for the file and one transaction around it
  s = editApp(s, SF, { pkg: SF_VARIANT, props: { 'db.host': SQL_HOST, 'insert.mode': 'bulk', 'bulk.size': '50000', 'tx.scope': 'whole-file', 'bulk.fallback': 'none' } })
  s = withSchedules(s, SF)
  // 01:00 the load runs by itself and rolls back; the transaction log of the database grows meanwhile
  s = advance(s, 183 * MINUTE)
  const srv = s.databases.servers[SQL]
  srv.errorlog.push(
    { t: at(DAY0, 1, 0) + 40000, text: "Autogrow of file 'BrightmartOrders_log' in database 'BrightmartOrders' took 4213 milliseconds. Consider using ALTER DATABASE to set a smaller FILEGROWTH for this file." },
    { t: at(DAY0, 1, 0) + 55000, text: "Autogrow of file 'BrightmartOrders_log' in database 'BrightmartOrders' took 6117 milliseconds. Consider using ALTER DATABASE to set a smaller FILEGROWTH for this file." },
    { t: at(DAY0, 1, 1) + 20000, text: "The transaction log for database 'BrightmartOrders' is 91 percent full because of ACTIVE_TRANSACTION (session 58, login mule_orders, program Microsoft JDBC Driver for SQL Server). dbo.stock_staging is locked until it ends." },
  )
  s = advance(s, 217 * MINUTE)
  // 04:40 the returns system moves to a FIFO queue; its portal publishes every 5 minutes
  s = createQueue(s, { name: FIFO, fifo: true, ttl: 7 * 24 * 60 * MINUTE, lockTtl: 2 * MINUTE, dlq: '', attempts: 10 })
  s = createQueue(s, { name: FIFO_DLQ, fifo: true, ttl: 7 * 24 * 60 * MINUTE, lockTtl: 2 * MINUTE, dlq: '', attempts: 10 })
  s = editApp(s, RQ, { pkg: RQ_VARIANT, props: { 'mq.queue': FIFO, 'mq.messageGroupId': '', 'booking.idempotent': 'false' } })
  s = withSchedules(s, RQ)
  // the warehouse consumer is stopped for the night window of the warehouse team, while the order events go on
  s = stopApp(s, WE)
  s.traffic = [{ app: OE, env: PRD, method: 'POST', path: '/orders/test-events?count=4', perMinute: 1 }]
  s = advance(s, 12 * MINUTE)
  // 04:52 the portal sends a return whose amount is text. It is delivered ten times and held back, and everything behind it waits
  s.queues.find((q) => q.name === FIFO).messages.push({ id: POISON_ID, body: JSON.stringify({ returnId: POISON_RETURN, customerId: 'C-11', orderId: 'O-3099', amount: 'twelve euro', reason: 'damaged' }), deliveries: 0, t: s.clock, group: 'default' })
  s = advance(s, 13 * MINUTE)
  // 05:05 the order history moves to SQL Server: the status API, and the archive job every 10 minutes
  s = editApp(s, OH, {
    pkg: OH_VARIANT,
    props: { 'db.host': SQL_HOST, 'db.port': '1433', 'db.database': 'BrightmartOrders', 'db.user': 'mule_orders', 'db.pool.max': '5', 'db.pool.maxWait': '10', 'db.queryTimeout': '0', 'tx.remoteCall': 'inside', 'tx.timeout': '', 'status.lockOrder': 'orders-then-lines', 'archive.lockOrder': 'lines-then-orders', 'retry.on': 'none', 'retry.max': '0', 'retry.waitMs': '1000', 'export.url': 'https://dw-export.brightmart.lab/v1/orders' },
    secrets: { 'db.password': 'Orders-Lab-2026' },
  })
  s = withSchedules(s, OH)
  const body = JSON.stringify({ status: 'SHIPPED' })
  s.traffic = [...s.traffic, ...['O-1002', 'O-1003', 'O-1004'].map((id) => ({ app: OH, env: PRD, method: 'POST', path: `/orders/${id}/status`, body, perMinute: 1 }))]
  s = advance(s, 4 * MINUTE)
  // the lock monitor of SQL Server has seen two writers that take the two tables in opposite order
  const proc = (spid, sql, owns, waits, started) => ({ spid, serial: null, login: 'mule_orders', host: 'order-history-sys-api-7f9c-x2k9p', app: OH, program: 'Microsoft JDBC Driver for SQL Server', sql, isolation: 'read committed', logused: 464, tranStarted: started, waits, owns })
  const dead = (t, a, b, victim) => {
    s = addDeadlock(s, SQL, { t, victim, processes: [proc(a, 'UPDATE dbo.order_lines SET qty = qty WHERE order_id = @p1', { t: 'dbo.orders', k: 'O-1004', mode: 'X' }, { t: 'dbo.order_lines', k: '9006', mode: 'X' }, t - 3000), proc(b, 'UPDATE dbo.orders SET status = @p1 WHERE order_id = @p2', { t: 'dbo.order_lines', k: '9006', mode: 'X' }, { t: 'dbo.orders', k: 'O-1004', mode: 'X' }, t - 2000)] })
  }
  dead(at(DAY0, 5, 9) + 20000, 58, 61, 61)
  dead(at(DAY0, 5, 6) + 40000, 58, 63, 63)
  s.databases.servers[SQL].deadlocks.sort((x, y) => x.t - y.t)
  s = advance(s, 31 * MINUTE)
  // 05:40 the warehouse consumer gets new settings of the batch, and the order events that came in since 04:40 wait for it: 4 a minute
  s = editApp(s, WE, { pkg: WE_VARIANT, props: { 'kafka.maxPollRecords': '500', 'kafka.maxPollIntervalMs': '300000', 'kafka.sessionTimeoutMs': '45000', 'kafka.onDeserializeError': 'fail' } })
  s = advance(s, 35 * MINUTE)
  // 06:15 a producer of another team sends one record in a binary format to partition 2
  s = produceMessage(s, K_CLUSTER, K_TOPIC, { partition: POISON_PARTITION, key: null, value: BAD_VALUE, acks: 'all' }).state
  s = advance(s, 30 * MINUTE)
  // the poison return was delivered again a moment ago and comes back in a few minutes
  Object.assign(s.queues.find((q) => q.name === FIFO).messages.find((m) => m.id === POISON_ID), { deliveries: 10, lockedUntil: s.clock + 5 * MINUTE })
  // the reports and the emergency change of the lead
  s.mail = [...cut(s.mail, 3), ...reports(s.clock).map((m) => ({ to: OPS, ...m }))]
  const ticket = newTicketData(41333, {
    type: 'Emergency',
    short: 'Queue, database and Kafka incidents of the morning',
    risk: 'Moderate',
    impl: 'Fix each cause with the smallest change, one system at a time, and prove it.',
    test: 'Each flow works again and its alert clears.',
    backout: 'Put the earlier value back.',
    // the window of the change is long: a learner who moves the clock by hours must still be able to apply a change
    start: at(DAY0, 6, 0),
    end: at(DAY0 + 2, 23, 0),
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
  const mine = Object.fromEntries(CHANGED.map((n) => [n, appNamed(state, n, PRD)?.logs?.slice(-24).map((l) => ({ ...l, text: l.text.slice(0, 700) })) ?? []]))
  const s = lighten(state)
  for (const n of CHANGED) {
    const a = appNamed(s, n, PRD)
    if (a) a.logs = mine[n]
  }
  s.mail = cut(s.mail, 16)
  s.events = s.events.slice(-60)
  for (const k of THIN) thinOf(s[k], 2)
  for (const side of Object.values(s.sides ?? {})) for (const k of THIN) thinOf(side[k], 2)
  if (s.snowflake?.meta) s.snowflake.meta = Object.fromEntries(Object.entries(s.snowflake.meta).slice(-4))
  // the events of the order topic keep what the console shows; the headers of the test events carry nothing the lab reads
  for (const c of Object.values(s.kafka?.clusters ?? {})) for (const t of Object.values(c.topics)) for (const p of t.partitions) for (const m of p.messages) if (m.headers?.source === OE) { m.headers = {}; m.value = JSON.stringify({ orderId: m.key, status: 'CREATED' }); m.size = 60 }
  for (const acc of Object.values(s.mailServer?.accounts ?? {})) for (const k of Object.keys(acc.folders ?? {})) acc.folders[k] = cut(acc.folders[k], 3)
  return s
}
