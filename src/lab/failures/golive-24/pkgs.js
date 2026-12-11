// The variants of five live apps that the production failures of go-live part 32 need. Each one is the package of the live app
// with one more behaviour that fails for a real reason of the console: a FIFO queue with a message that cannot be read, a lock
// that ends before the work does, a long transaction and two writers of two tables in opposite order on SQL Server, a bulk load
// with one block for the whole file, and a consumer whose batch takes longer than max.poll.interval.ms. The apps reach the
// systems through the engine (ctx.db, ctx.kafka, the queues), so the consoles show what they do.
// They are registered when this file loads. An app keeps its variant through Apply Changes, because the console sends the
// package of the app again unless another file is chosen.
import { PACKAGES as MQ_PACKAGES, readReturn } from '../setup-anypoint-mq.pkg.js'
import { PACKAGES as SFTP_PACKAGES } from '../setup-sftp.pkg.js'
import { PACKAGES as KAFKA_PACKAGES, clusterOf, readEvent } from '../setup-kafka.pkg.js'
import { info, muleError, needs, warn } from '../../platform-log.js'
import { registerPackages } from '../../platform-packages.js'

export const RQ = 'returns-queue-sys-api'
export const OH = 'order-history-sys-api'
export const SF = 'stock-files-sys-api'
export const WE = 'warehouse-events-sys-api'
export const RQ_VARIANT = `${RQ}-fifo`
export const OH_VARIANT = `${OH}-sql`
export const SF_VARIANT = `${SF}-bulk`
export const WE_VARIANT = `${WE}-poll`

const clean = (v) => String(v ?? '').trim()
const keep = (list, item, n = 40) => [...(list ?? []), item].slice(-n)
const number = (v) => (clean(v) !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
const whole = (v, fallback) => (number(v) === null ? fallback : Math.max(0, Math.floor(number(v))))
const json = (x) => JSON.stringify(x)
const pick = (t, salt) => ((((Math.floor(t / 7) + salt * 7919) * 2654435761) >>> 0) % 100000) / 100000

// ---------- 1 and 2. returns-queue-sys-api: a FIFO queue, a message that cannot be read, a slow booking ----------
export const FIFO = 'returns-refunds-prd.fifo'
export const FIFO_DLQ = 'returns-refunds-prd.fifo-dlq'
export const BOOK_MS = 150000 // a refund of 50 or more goes through the fraud check of the ledger
export const QUICK_MS = 3000
export const BIG = 50
export const NEED_LOCK = BOOK_MS + 5000
const PUBLISH = 'returns-publish-flow'
const REFUND_FLOW = 'refund-subscriber-flow'
const CUSTOMERS = ['C-7', 'C-9', 'C-11', 'C-14']
const RQ_BASE = MQ_PACKAGES[RQ]
const secs = (ms) => `${Math.round(ms / 100) / 10} s`
const field = (body, key) => String(body ?? '').match(new RegExp(`"${key}"\\s*:\\s*"?([^",}]+)`))?.[1] ?? '?'
// the lock of the Subscriber: its own acknowledgementTimeout (mq.ackTimeout, ms) or the one of the queue
export const lockOf = (props, queueMs) => number(props['mq.ackTimeout']) ?? queueMs
export const perCustomer = (props) => /customerId/.test(clean(props['mq.messageGroupId']))
export const idempotent = (props) => clean(props['booking.idempotent']).toLowerCase() === 'true'

// ---------- 3 and 4. order-history-sys-api: SQL Server ----------
export const SQL = 'brightmart-sql-prd'
export const HELD = 'O-1002'
const ARCHIVE = 'history-archive-flow'
const ORDERS_FIRST = 'orders-then-lines'
const LINES_FIRST = 'lines-then-orders'
export const cfgOf = (p) => ({ host: p['db.host'], port: p['db.port'], database: p['db.database'], user: p['db.user'], password: p['db.password'], maxPoolSize: p['db.pool.max'], maxWait: p['db.pool.maxWait'], queryTimeout: p['db.queryTimeout'], transactionTimeout: p['tx.timeout'] })
export function sqlSettings(p) {
  return {
    outside: clean(p['tx.remoteCall']).toLowerCase() === 'outside',
    queryTimeout: number(p['db.queryTimeout']) ?? 0,
    statusOrder: clean(p['status.lockOrder']) === LINES_FIRST ? LINES_FIRST : ORDERS_FIRST,
    archiveOrder: clean(p['archive.lockOrder']) === ORDERS_FIRST ? ORDERS_FIRST : LINES_FIRST,
    retryOn: clean(p['retry.on']) === '1205' ? '1205' : 'none',
    retryMax: whole(p['retry.max'], 0),
    retryWait: whole(p['retry.waitMs'], 60000),
  }
}
export const sameOrder = (set) => set.statusOrder === set.archiveOrder
const DEADLOCK = (pid) => `com.microsoft.sqlserver.jdbc.SQLServerException: Transaction (Process ID ${pid}) was deadlocked on lock resources with another process and has been chosen as the deadlock victim. Rerun the transaction.`
const archiveAlive = (ctx) => {
  const h = ctx.app.store?.held
  return Boolean(h) && (ctx.db.pool(SQL)?.sessions ?? []).includes(h.session)
}
const sqlAt = (flow, at, name, op) => ({ flow, file: OH, at, name, dsl: `<db:${op} doc:name="${name}" config-ref="SqlServer_Config" queryTimeout="\${db.queryTimeout}">` })

// ---------- 5. stock-files-sys-api: the nightly bulk load ----------
export const ROWS = 120000
export const BAD_ROW = 71207
export const BAD_SKU = 'H-2231'
export const LOAD = 'stock-load-flow'
const ROW_MS = 70
const BULK_ROW_MS = 0.6
const BLOCK_MS = 40
const LOG_GB_PER_ROW = 0.00015
const num = (n) => n.toLocaleString('en-US')
const time = (ms) => (ms < 120000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60000)} min`)
const pickOf = (v, list, fallback) => (list.includes(clean(v)) ? clean(v) : fallback)
export function bulkSettings(p) {
  return {
    mode: pickOf(p['insert.mode'], ['single', 'bulk'], 'single'),
    size: Math.max(1, whole(p['bulk.size'], 1000)),
    tx: pickOf(p['tx.scope'], ['none', 'per-block', 'whole-file'], 'none'),
    fallback: pickOf(p['bulk.fallback'], ['none', 'row-by-row'], 'none'),
  }
}
export const sizedOk = (x) => x.mode === 'bulk' && x.size >= 200 && x.size <= 5000
export const bulkRight = (x) => Boolean(x) && x.ok && sizedOk(x) && x.tx === 'per-block' && x.fallback === 'row-by-row' && x.inserted === ROWS - 1 && x.rejected === 1
const DUPLICATE = `com.microsoft.sqlserver.jdbc.SQLServerException: Violation of PRIMARY KEY constraint 'PK_stock_staging'. Cannot insert duplicate key in object 'dbo.stock_staging'. The duplicate key value is (${BAD_SKU}).`

// ---------- 6 and 7. warehouse-events-sys-api: a consumer group ----------
export const MS_PER_RECORD = 5000 // one order event in the warehouse system
export const BAD_VALUE = '0x00000000114f726465724576656e74'
const KAFKA_LOG = 'org.apache.kafka.clients.consumer.internals.ConsumerCoordinator'
const WE_BASE = KAFKA_PACKAGES[WE]
const authOf = (props) => ({ user: clean(props['kafka.username']), password: clean(props['kafka.password']) })
export function pollSettings(p) {
  return {
    records: Math.max(1, whole(p['kafka.maxPollRecords'], 500)),
    interval: Math.max(1, whole(p['kafka.maxPollIntervalMs'], 300000)),
    onError: clean(p['kafka.onDeserializeError']).toLowerCase() === 'dlt' ? 'dlt' : 'fail',
  }
}
// a batch of max.poll.records events must be worked through inside max.poll.interval.ms, and the group must still keep up
export const pollOk = (set) => set.records * MS_PER_RECORD <= set.interval && set.records >= 15
const listenDsl = '<kafka:message-listener config-ref="Kafka_Consumer_Config" ackMode="${kafka.ackMode}">'

export const PACKAGES = {
  [RQ_VARIANT]: {
    ...RQ_BASE,
    note: 'Returns of the portal on a FIFO Anypoint MQ queue. Every 5 minutes it publishes 3 return requests to mq.queue; mq.messageGroupId is the Message Group ID of the Publish operation (empty: the default group). The Subscriber books each refund in the ledger. A refund of 50 or more goes through the fraud check of the ledger and takes about 150 seconds; the Subscriber has the acknowledgement timeout of the queue, or mq.ackTimeout (ms) when it is set. booking.idempotent true skips a return that was booked already. A request that cannot be read raises MULE:EXPRESSION.',
    schedules: [{ flow: PUBLISH, type: 'fixed', value: '5', unit: 'minutes', enabled: true }],
    run: {
      [PUBLISH]: ({ props, store, now }) => {
        const n = store.nextPub ?? 5301
        const queue = clean(props['mq.queue'])
        const per = perCustomer(props)
        const bodies = []
        const groups = []
        for (let i = 0; i < 3; i++) {
          const customer = CUSTOMERS[(n + i) % CUSTOMERS.length]
          bodies.push(json({ returnId: `R-${n + i}`, customerId: customer, orderId: `O-${n + i - 2000}`, amount: i === 0 && n >= 5307 ? 60 + (n % 5) : 12 + i * 3.5, reason: 'damaged', at: now }))
          groups.push(per ? customer : '')
        }
        const distinct = [...new Set(groups.filter(Boolean))]
        return {
          ok: true,
          ms: 250,
          log: [info(`Published 3 return requests R-${n} to R-${n + 2} to ${queue}${per ? `, one Message Group ID for each customer (${distinct.join(', ')})` : ', no Message Group ID, so every message goes to the default group'}`)],
          send: { queue, bodies, groups },
          store: { nextPub: n + 3, pubs: keep(store.pubs, { t: now, groups: distinct }, 12) },
        }
      },
    },
    consume(ctx, message) {
      const store = (ctx.app.store ??= {})
      const { props, now } = ctx
      const group = message.group ?? 'default'
      const r = readReturn(message.body)
      if (!r) {
        return {
          ok: false,
          flow: REFUND_FLOW,
          errorType: 'MULE:EXPRESSION',
          error: { flow: REFUND_FLOW, file: RQ, at: 1, name: 'Read return request', dsl: '<ee:transform doc:name="Read return request">', type: 'MULE:EXPRESSION', message: `Cannot coerce String (${field(message.body, 'amount')}) to Number while reading the amount of return ${field(message.body, 'returnId')} (message ${message.id}, group ${group}).` },
        }
      }
      const lock = lockOf(props, ctx.queue?.lockMs ?? 120000)
      const big = Number(r.amount) >= BIG
      const need = big ? BOOK_MS : QUICK_MS
      const booked = (store.done ?? []).includes(r.returnId)
      const log = []
      let n = 1
      if (booked && idempotent(props)) {
        log.push(warn(`Return ${r.returnId} was booked already. The idempotency check skipped the booking. Message ${message.id}, Delivery Count ${message.deliveries}.`))
      } else {
        log.push(info(`Refund of ${Number(r.amount).toFixed(2)} booked for ${r.returnId} (order ${r.orderId}) in ${secs(need)}. Message ${message.id}, group ${group}, Delivery Count ${message.deliveries}.`))
        // the lock ends while replica 1 still waits for the ledger, so the message is visible again and replica 2 takes it
        if (need > lock) {
          log.push(warn(`Message ${message.id} was delivered again (Delivery Count ${message.deliveries + 1}) to replica 2: the booking of ${r.returnId} takes ${secs(need)} and the lock ended after ${secs(lock)}.`))
          if (idempotent(props)) log.push(warn(`Return ${r.returnId} was booked already. The idempotency check skipped the second booking (replica 2).`))
          else {
            n = 2
            log.push(info(`Refund of ${Number(r.amount).toFixed(2)} booked for ${r.returnId} (order ${r.orderId}) a second time (replica 2). The ledger now holds two bookings.`))
            store.dupes = keep(store.dupes, { id: r.returnId, t: now, amount: r.amount }, 20)
          }
        }
        store.books = keep(store.books, { id: r.returnId, n, lock, t: now, group }, 40)
      }
      store.done = keep(store.done, r.returnId, 200)
      return { ok: true, flow: REFUND_FLOW, log }
    },
  },

  [OH_VARIANT]: {
    note: `Order history on SQL Server ${SQL}. POST /orders/{orderId}/status sets the status of an order in one transaction that updates dbo.orders and dbo.order_lines, in the order of status.lockOrder (orders-then-lines or lines-then-orders). Every 10 minutes the archive flow marks ${HELD} ARCHIVING and calls the export of the data warehouse (export.url): tx.remoteCall inside keeps the transaction open during the call, outside commits first. archive.lockOrder is the order in which the archive flow takes the two tables. retry.on 1205 repeats a deadlock victim retry.max times after retry.waitMs. db.queryTimeout and tx.timeout are in seconds.`,
    sample: { method: 'GET', path: '/health' },
    boot: needs('db.host', 'db.port', 'db.database', 'db.user', 'db.password', 'db.pool.max', 'tx.remoteCall'),
    schedules: [{ flow: ARCHIVE, type: 'fixed', value: '10', unit: 'minutes', enabled: true }],
    run: {
      [ARCHIVE]: (ctx) => {
        const { props, store, now } = ctx
        const set = sqlSettings(props)
        const cfg = cfgOf(props)
        if (archiveAlive(ctx)) {
          return { ok: false, ms: 600000, errorType: 'HTTP:TIMEOUT', log: [warn(`Archive run skipped: the transaction of the run at ${new Date(store.held.t).toISOString().slice(11, 16)} (session ${store.held.session}) is still open and waits for ${props['export.url']}.`)], store }
        }
        const second = set.archiveOrder === LINES_FIRST
        const r = ctx.db.transaction(SQL, cfg, (tx) => {
          const orders = () => tx.update("UPDATE dbo.orders SET status = 'ARCHIVING' WHERE order_id = :id", { id: HELD })
          const lines = () => tx.update('UPDATE dbo.order_lines SET qty = qty + :z WHERE order_id = :id', { id: HELD, z: 0 })
          const first = second ? lines() : orders()
          if (!first.ok) return { step: sqlAt(ARCHIVE, 2, 'Lock the first table', 'update') }
          const next = second ? orders() : lines()
          if (!next.ok) return { step: sqlAt(ARCHIVE, 3, 'Lock the second table', 'update') }
          if (!set.outside) tx.hold(`The flow waits for POST ${props['export.url']} inside the transaction.`)
          return {}
        })
        if (r.held) {
          store.held = { session: r.session, t: now }
          return { ok: false, ms: 600000, errorType: 'HTTP:TIMEOUT', log: [info(`Archive: order ${HELD} is ARCHIVING in an open transaction. Calling POST ${props['export.url']}.`), warn(`POST ${props['export.url']} has not answered. The flow waits inside the Try scope, so the transaction stays open (session ${r.session}).`)], store }
        }
        if (!r.ok) return { ok: false, ms: 300, errorType: r.errorType, log: [muleError({ ...(r.value?.step ?? sqlAt(ARCHIVE, 2, 'Lock the first table', 'update')), type: r.errorType, message: r.text })], store }
        store.held = null
        store.archived = keep(store.archived, { t: now }, 12)
        return { ok: true, ms: 900, log: [info(`Archive: order ${HELD} committed in ${r.ms} ms. The export to the data warehouse runs after the commit and holds no lock.`)], store }
      },
    },
    handle(ctx, req) {
      const { props, now } = ctx
      const store = (ctx.app.store ??= {})
      const cfg = cfgOf(props)
      const path = req.path.split('?')[0]
      if (req.method === 'GET' && path === '/health') {
        const r = ctx.db.select(SQL, cfg, 'SELECT TOP 1 order_id FROM dbo.orders')
        if (!r.ok) return { status: 503, ms: (r.ms ?? 30) + 6, error: r.errorType, log: [muleError({ ...sqlAt('health-flow', 1, 'Check database', 'select'), type: r.errorType, message: r.text })], body: json({ status: 'DOWN' }) }
        return { status: 200, ms: r.ms + 6, body: json({ status: 'UP', database: cfg.database }) }
      }
      const m = path.match(/^\/orders\/([\w-]+)\/status$/)
      if (!m || req.method !== 'POST') return { status: 404, ms: 4, error: 'APIKIT:NOT_FOUND', body: json({ message: 'Resource not found' }) }
      const id = m[1]
      const set = sqlSettings(props)
      let status = 'SHIPPED'
      try {
        status = String(JSON.parse(req.body || '{}').status ?? 'SHIPPED')
      } catch {
        status = 'SHIPPED'
      }
      const flow = 'post:\\orders\\(orderId)\\status'
      const dsl = set.retryOn === 'none' ? '<db:update doc:name="Update order and lines" config-ref="SqlServer_Config">' : '<until-successful maxRetries="${retry.max}" millisBetweenRetries="${retry.waitMs}" doc:name="Update order and lines">'
      const at = { flow, file: OH, at: 2, name: 'Update order and lines', dsl }
      const t = now + (req.offset ?? 0)
      const note = (ok, code, tries = 1) => {
        store.calls = keep(store.calls, { t: now, id, ok, code, tries }, 30)
      }
      const holds = archiveAlive(ctx)
      // the row that the open transaction of the archive flow holds: the statement waits there
      if (holds && id === HELD) {
        const r = ctx.db.transaction(SQL, cfg, (tx) => {
          const a = tx.update('UPDATE dbo.orders SET status = :status WHERE order_id = :id', { status, id })
          if (!a.ok) return {}
          tx.update('UPDATE dbo.order_lines SET qty = qty + :z WHERE order_id = :id', { id, z: 0 })
          return {}
        })
        if (r.hung) {
          const minute = Math.floor(now / 60000)
          note(false, 'hung')
          const lines = store.waitLog === minute ? [] : [warn(`POST /orders/${id}/status waits for a lock that session ${r.blockedBy} holds. No answer after 30 s. ${r.text}`)]
          store.waitLog = minute
          return { status: 504, ms: 30000, flow, error: 'HTTP:TIMEOUT', log: lines, body: json({ message: 'Gateway timeout' }) }
        }
        if (!r.ok) {
          note(false, r.code ?? 'db')
          return { status: 500, ms: (r.ms ?? 30) + 20, flow, error: r.errorType, log: [muleError({ ...at, type: r.errorType, message: r.text })], body: json({ message: 'Internal server error' }) }
        }
        note(true, 201)
        return { status: 201, ms: (r.ms ?? 10) + 14, flow, body: json({ orderId: id, status }) }
      }
      // two writers that take the two tables in opposite order meet now and then: the lock monitor chooses a victim (1205)
      const chance = sameOrder(set) ? 0 : 0.4
      const tries = set.retryOn === '1205' ? set.retryMax + 1 : 1
      let attempt = 0
      while (attempt < tries && pick(t, attempt * 31 + id.length) < chance) attempt++
      const pid = 55 + (Math.floor(t / 60000) % 9)
      if (attempt >= tries) {
        note(false, 1205, tries)
        const error = set.retryOn === 'none' ? { ...at, type: 'DB:QUERY_EXECUTION', message: DEADLOCK(pid) } : { ...at, type: 'MULE:RETRY_EXHAUSTED', message: `'until-successful' retries exhausted. ${tries} attempts for ${id}. Last error: DB:QUERY_EXECUTION ${DEADLOCK(pid)}` }
        return { status: 500, ms: tries * 60 + (tries - 1) * set.retryWait + 20, flow, error: error.type, log: [muleError(error)], body: json({ message: 'Internal server error' }) }
      }
      const r = ctx.db.transaction(SQL, cfg, (tx) => {
        const orders = () => tx.update('UPDATE dbo.orders SET status = :status WHERE order_id = :id', { status, id })
        const lines = () => tx.update('UPDATE dbo.order_lines SET qty = qty + :z WHERE order_id = :id', { id, z: 0 })
        const a = set.statusOrder === ORDERS_FIRST ? orders() : lines()
        if (!a.ok) return {}
        set.statusOrder === ORDERS_FIRST ? lines() : orders()
        return {}
      })
      if (r.hung) {
        note(false, 'hung')
        return { status: 504, ms: 30000, flow, error: 'HTTP:TIMEOUT', log: [warn(`POST /orders/${id}/status waits for a lock that session ${r.blockedBy} holds. ${r.text}`)], body: json({ message: 'Gateway timeout' }) }
      }
      if (!r.ok) {
        note(false, r.code ?? 'db')
        const minute = Math.floor(now / 60000)
        const first = store.errLog !== minute
        store.errLog = minute
        return { status: 500, ms: (r.ms ?? 30) + 20, flow, error: r.errorType, log: first ? [muleError({ ...at, type: r.errorType, message: r.text })] : [warn(`${r.errorType}: ${String(r.text).slice(0, 100)}`)], body: json({ message: 'Internal server error' }) }
      }
      note(true, 201, attempt + 1)
      const lines = attempt > 0 ? [warn(`Deadlock victim (Process ID ${pid}) on attempt ${attempt} for ${id}. Until Successful ran the transaction again and it committed on attempt ${attempt + 1}.`)] : []
      return { status: 201, ms: (attempt + 1) * 60 + attempt * set.retryWait + (r.ms ?? 10), flow, log: lines, body: json({ orderId: id, status }) }
    },
  },

  [SF_VARIANT]: {
    ...SFTP_PACKAGES[SF],
    note: `${SFTP_PACKAGES[SF].note} Every night at 01:00 the stock-load-flow loads the 120,000 rows of the stock file into dbo.stock_staging on SQL Server ${SQL}. insert.mode is single or bulk (For Each with batchSize bulk.size around a Bulk insert), tx.scope is none, per-block or whole-file, and bulk.fallback row-by-row inserts the rows of a failed block one at a time to find the bad one.`,
    schedules: [...SFTP_PACKAGES[SF].schedules, { flow: LOAD, type: 'cron', value: '0 0 1 * * ?', tz: 'UTC', enabled: true }],
    run: {
      ...SFTP_PACKAGES[SF].run,
      [LOAD]: ({ props }) => {
        const set = bulkSettings(props)
        const log = [info(`Starting ${LOAD}. Read ${num(ROWS)} rows from stock.csv. Emptied dbo.stock_staging.`), info(`insert.mode ${set.mode}${set.mode === 'bulk' ? `, bulk.size ${set.size}, tx.scope ${set.tx}, bulk.fallback ${set.fallback}` : ''}`)]
        const result = (ok, ms, inserted, rejected, errors = ok ? 0 : 1) => ({ ok, ms, errors, log, store: { last: { ...set, ok, ms, inserted, rejected, t: 0 } } })
        if (set.mode === 'single') {
          const ms = ROWS * ROW_MS
          log.push(warn(`Row ${num(BAD_ROW)} (sku ${BAD_SKU}) failed: ${DUPLICATE} On Error Continue in the For Each logged it and went on.`))
          log.push(info(`Inserted ${num(ROWS - 1)} rows one at a time in ${time(ms)}: ${num(ROWS)} separate statements and round trips.`))
          return result(true, ms, ROWS - 1, 1)
        }
        const blocks = Math.ceil(ROWS / set.size)
        const b = Math.floor((BAD_ROW - 1) / set.size)
        const first = b * set.size + 1
        const length = Math.min(set.size, ROWS - b * set.size)
        const pos = BAD_ROW - first + 1
        let ms = blocks * (BLOCK_MS + set.size * BULK_ROW_MS)
        log.push(muleError({ flow: LOAD, file: SF, at: 3, name: 'Bulk insert stock', dsl: '<db:bulk-insert doc:name="Bulk insert stock" config-ref="SqlServer_Config">', type: 'DB:QUERY_EXECUTION', message: `${DUPLICATE} Block ${b + 1} of ${blocks}, rows ${num(first)} to ${num(first + length - 1)}.` }))
        if (set.tx === 'whole-file') {
          const gb = Math.round((first - 1 + pos) * LOG_GB_PER_ROW * 10) / 10
          log.push(info(`The transaction around the whole file rolled back. 0 of ${num(ROWS)} rows are in dbo.stock_staging. The transaction log of BrightmartOrders grew by ${gb} GB while the transaction was open, and the locks on the table were held for ${time(ms)}.`))
          return result(false, ms, 0, 0)
        }
        const kept = set.tx === 'none' ? pos - 1 : 0
        log.push(info(set.tx === 'none' ? `No transaction: the driver stopped at the bad row. ${num(kept)} rows of block ${b + 1} were written and ${num(length - kept)} were not.` : `The transaction of block ${b + 1} rolled back. None of its ${num(length)} rows were written.`))
        let inserted = ROWS - length + kept
        if (set.fallback === 'none') {
          log.push(info(`Finished in ${time(ms)}. ${num(inserted)} of ${num(ROWS)} rows inserted. The Bulk insert error gives the block, not the row number.`))
          return result(false, ms, inserted, 0)
        }
        ms += length * ROW_MS
        const rejected = 1 + kept
        inserted = ROWS - 1
        if (kept) log.push(warn(`The fallback inserted block ${b + 1} row by row. Rows ${num(first)} to ${num(first + kept - 1)} were already written, so they failed as duplicates and were rejected with the bad row: ${num(rejected)} rejected rows where there is 1.`))
        log.push(warn(`Rejected row ${num(BAD_ROW)} (sku ${BAD_SKU}): ${DUPLICATE} Written to the rejects file with its row number.`))
        log.push(info(`Finished in ${time(ms)}. ${num(inserted)} of ${num(ROWS)} rows inserted, ${rejected} rejected.`))
        return result(true, ms, inserted, rejected)
      },
    },
  },

  [WE_VARIANT]: {
    ...WE_BASE,
    note: 'A Kafka Message Listener in the consumer group kafka.groupId, one member for each replica. Each event is stored in the warehouse system, which takes about 5 seconds for one. kafka.maxPollRecords is max.poll.records and kafka.maxPollIntervalMs is max.poll.interval.ms: a member that needs longer than that for one batch is removed from the group, and its offsets are not committed. kafka.onDeserializeError is fail (the listener stops on a record it cannot read) or dlt (the record goes to the dead letter topic in kafka.dlt and the offset is committed).',
    run: {
      'order-events-flow': (ctx) => {
        const { app, props, now, kafka } = ctx
        const store = (app.store ??= {})
        const cluster = clusterOf(props)
        const [topic, group, dlt] = [clean(props['kafka.topic']), clean(props['kafka.groupId']), clean(props['kafka.dlt'])]
        const auth = authOf(props)
        const set = pollSettings(props)
        const replicas = app.replicas ?? 1
        const er = (r, name = 'Message listener') => muleError({ flow: 'order-events-flow', file: WE, at: 0, name, dsl: listenDsl, type: r.muleType ?? 'KAFKA:CONNECTIVITY', message: r.text })
        const r = kafka.poll(cluster, topic, group, set.records * replicas, { autoOffsetReset: 'earliest', auth })
        if (!r.ok) return { ok: false, ms: 500, errorType: r.muleType, log: [er(r)], store }
        const log = []
        if (r.rebalanced) log.push(info(`[Consumer clientId=${r.members[0]}, groupId=${group}] Successfully joined group with generation Generation{generationId=${r.generation}, protocol='range'}`, KAFKA_LOG))
        store.generation = r.generation
        store.seen ??= {}
        const recs = [...r.records].sort((a, b) => a.partition - b.partition || a.offset - b.offset)
        const handled = []
        const stuck = new Map()
        let stored = 0
        let dupes = 0
        for (const rec of recs) {
          if (stuck.has(rec.partition)) continue
          const e = readEvent(rec.value)
          if (!e) {
            if (set.onError === 'dlt') {
              const d = kafka.produce(cluster, dlt, { key: rec.key, value: rec.value, headers: { ...rec.headers, 'x-original-topic': topic, 'x-original-partition': String(rec.partition), 'x-original-offset': String(rec.offset), 'x-exception': 'RecordDeserializationException: the value is not an order event (JSON with orderId and status)' }, acks: 'all', auth })
              if (d.ok) {
                store.dlt = keep(store.dlt, { partition: rec.partition, offset: rec.offset, t: now }, 20)
                log.push(warn(`${topic}-${rec.partition} offset ${rec.offset}: the value is not an order event. Sent to ${dlt} partition ${d.partition} offset ${d.offset}, and the offset is committed.`))
                handled.push(rec)
                continue
              }
              log.push(er(d, 'Publish to dead letter topic'))
            }
            stuck.set(rec.partition, rec)
            continue
          }
          store.seen[e.orderId] = (store.seen[e.orderId] ?? 0) + 1
          if (store.seen[e.orderId] > 1) dupes++
          stored++
          handled.push(rec)
        }
        const keys = Object.keys(store.seen)
        if (keys.length > 500) for (const k of keys.slice(0, keys.length - 400)) delete store.seen[k]
        store.total = (store.total ?? 0) + stored
        store.dupeCount = (store.dupeCount ?? 0) + dupes
        // the batch takes longer than max.poll.interval.ms: the member is removed from the group before it can commit
        const work = Math.ceil(recs.length / replicas) * MS_PER_RECORD
        if (work > set.interval) {
          store.loops = (store.loops ?? 0) + 1
          store.stable = 0
          log.push(warn(`[Consumer clientId=${r.members[0]}, groupId=${group}] consumer poll timeout has expired. This means the time between subsequent calls to poll() was longer than the configured max.poll.interval.ms, which typically implies that the poll loop is spending too much time processing messages. You can address this either by increasing max.poll.interval.ms or by reducing the maximum size of batches returned in poll() with max.poll.records.`, KAFKA_LOG))
          log.push(muleError({ flow: 'order-events-flow', file: WE, at: 0, name: 'Message listener', dsl: listenDsl, type: 'KAFKA:COMMIT_FAILED', message: `org.apache.kafka.clients.consumer.CommitFailedException: Offset commit cannot be completed since the consumer is not part of an active group for auto partition assignment; it is likely that the consumer was kicked out of the group. A batch of ${recs.length} events needed about ${Math.round(work / 1000)} s, max.poll.interval.ms is ${set.interval} ms. ${stored} events were stored again (${dupes} of them for the second time or more).` }))
          kafka.close(cluster, group, `A member left: consumer poll timeout has expired (max.poll.interval.ms ${set.interval} ms exceeded)`)
          return { ok: false, ms: 59000, errorType: 'KAFKA:COMMIT_FAILED', log, store }
        }
        if (handled.length) {
          const c = kafka.commitRecords(cluster, group, handled, auth)
          if (!c.ok) log.push(er(c, 'Commit offsets'))
        }
        for (const [p, rec] of stuck) {
          kafka.seek(cluster, topic, group, p, rec.offset)
          if (!store.stuck || store.stuck.partition !== p || store.stuck.offset !== rec.offset) {
            store.stuck = { partition: p, offset: rec.offset, since: now, runs: 0 }
            store.poison = { partition: p, offset: rec.offset }
            log.push(muleError({ flow: 'order-events-flow', file: WE, at: 0, name: 'Message listener', dsl: listenDsl, type: 'KAFKA:DESERIALIZATION', message: `org.apache.kafka.common.errors.RecordDeserializationException: Error deserializing value for partition ${topic}-${p} at offset ${rec.offset}. If needed, please seek past the record to continue consumption. Caused by: the value ${String(rec.value).slice(0, 40)} is not JSON.` }))
          } else {
            store.stuck.runs++
            if (store.stuck.runs % 10 === 0) log.push(warn(`${topic}-${p} offset ${rec.offset} still cannot be read. The listener reads it again and the partition does not move.`))
          }
        }
        if (store.stuck && !stuck.has(store.stuck.partition)) {
          const lag = kafka.lag(cluster, topic, group)
          const p = lag.ok ? lag.partitions.find((x) => x.partition === store.stuck.partition) : null
          if (p && p.committed !== null && p.committed > store.stuck.offset) store.stuck = null
        }
        store.stable = r.rebalanced ? 0 : (store.stable ?? 0) + 1
        if (stored && (r.rebalanced || dupes)) log.push(info(`Stored ${stored} events in the warehouse system${dupes ? `, ${dupes} of them again` : ''}. ${r.members.length} consumers in ${group}, generation ${r.generation}.`))
        return { ok: stuck.size === 0, ms: Math.min(work, 59000), errorType: stuck.size ? 'KAFKA:DESERIALIZATION' : null, log, store }
      },
    },
  },
}

registerPackages(PACKAGES)
