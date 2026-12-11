// The business operations of the staff, store and partner side of Brightmart. Each one changes the target systems of the
// practice environment, so the change shows on their console pages, and writes log lines for the apps involved.
// Pure: run(state, values) -> { state, ok, summary, hops, records, apps, out? } (out: what the operation made, see b2b-order).
//
// A hop is real when it is a call of an API of the console (callApi). A hop with `sim: true` is written by the lab with
// the state functions of the system, because no application of the console does that step. A simulated step that names
// an application is done only while that application runs.
import { deepClone } from './clone.js'
import { advance, appNamed, callApi, MINUTE, replicaName, sendMessage, stamp, startService, stopService } from './platform.js'
import { seedAccounts, ensureOrgs, recordsOf } from './platform-salesforce.js'
import { upgradeSap, availableOf, fillSap, orderedOf } from './platform-sap.js'
import { hireWorker, upgradeWorkday } from './platform-workday.js'
import { isDown, newIncident } from './platform-servicenow.js'
import { runWorksheet } from './platform-snowflake.js'
import { runSql, tableOf } from './platform-db.js'
import { createTopic, produceMessage } from './platform-kafka.js'
import { sendTo } from './platform-jms.js'
import { createQueue } from './platform-mq.js'
import { explorerSend } from './platform-servicebus.js'
import { addMailAccount, webSend } from './platform-mailserver.js'
import { addSecretVersion, putFile } from './platform-systems.js'
import { sendFromConsole, uploadObject } from './platform-aws.js'
import { fillMsgraph, newItem, newRow } from './platform-msgraph.js'
import { setAvailable, upgradeShopify, variantOfSku, WAREHOUSE } from './platform-shopify.js'
import { upgradeEpic } from './platform-epic.js'
import { ackOf, adtMessage, parse, upgradeHl7 } from './platform-hl7.js'
import { fill as fillObservability, defaultObservability, loggingOf } from './platform-observability.js'
import { createBranch, openPullRequest, repoOf } from './github.js'
import { orderPayload, publishAll, queueIncident, queueServiceBus } from './brightmart-events.js'
import { INBOUND_OPERATIONS } from './brightmart-inbound.js'
import { FIRST_TRADE_ORDER, PRODUCTS, refundDueIn, TRADE_ACCOUNTS, TRADE_PREFIX, tradeAccountOf, tradeQuoteIn } from './platform-shop.js'

const ENV = 'Sandbox'
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
const KAFKA = 'brightmart-events'
const AMQ = 'brightmart-artemis'
const SQL = 'brightmart-sql'
const ORA = 'brightmart-ora'

const clone = (state) => deepClone(state)
const q = (v) => `'${String(v ?? '').replace(/'/g, "''")}'`
const need = (cond, message) => {
  if (!cond) throw new Error(message)
}
const textOf = (v, name) => {
  const t = String(v ?? '').trim()
  need(t, `Enter ${name}.`)
  return t.slice(0, 200)
}
const numberOf = (v, name, { min = 0, max = 1000000, whole = true } = {}) => {
  const n = Number(v)
  need(String(v).trim() !== '' && Number.isFinite(n) && n >= min && n <= max && (!whole || Number.isInteger(n)), `${name} is ${whole ? 'a whole number' : 'a number'} from ${min} to ${max}.`)
  return n
}
const hex = (text) => {
  let h = 2166136261
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}

// ---------- the run of one operation ----------

function begin(state) {
  const run = { s: state, hops: [], records: [], lines: new Map(), events: [], cid: `${hex(`${state.clock}:${state.nextId}`)}-b0p5-11f1` }
  const running = (name) => appNamed(run.s, name, ENV)?.status === 'Running'
  const hop = (from, to, what, ok, sim) => run.hops.push({ from, to, what, ok, ...(sim && { sim: true }) })
  const log = (app, level, text) => {
    if (!run.lines.has(app)) run.lines.set(app, [])
    run.lines.get(app).push({ level, text })
  }
  const record = (system, product, text) => run.records.push({ system, product, text })
  // the business event of the operation, published to its subscribers when the operation finishes (brightmart-events.js)
  const emit = (type, payload, extra = {}) => run.events.push({ type, payload, cid: run.cid, ...extra })

  // A step the lab writes itself. fn(state) returns { state, text } and throws with the reason when it fails.
  // `app` gets the log line; with `needs` the step is done only while that app runs.
  const write = ({ from, to, what, app, needs = true, system, product }, fn) => {
    if (app && needs && !running(app)) {
      const status = appNamed(run.s, app, ENV)?.status ?? 'not deployed'
      hop(from, to, `${what}: not done, ${app} is ${status}`, false, true)
      log(app, 'ERROR', `${what} was not processed. The application is ${status}.`)
      return false
    }
    try {
      const r = fn(run.s)
      run.s = r.state
      hop(from, to, what, true, true)
      record(system, product, r.text)
      if (app) log(app, 'INFO', `${what}. ${r.text}`)
      return true
    } catch (e) {
      hop(from, to, `${what}: ${e.message}`, false, true)
      if (app) log(app, 'ERROR', `${what} failed: ${e.message}`)
      return false
    }
  }

  // A real call of an API of the console, with the client application `as`. The back office is on the private network of
  // Brightmart, so it can call an application that has no public endpoint.
  const call = ({ from, app, method, path, body, as, token, what }) => {
    const client = run.s.clients.find((c) => c.name === as)
    const target = appNamed(run.s, app, ENV)
    if (!target) {
      hop(from, app, `${what}: ${app} is not deployed`, false)
      return { ok: false, status: 0, body: {} }
    }
    const r = callApi(run.s, { env: ENV, app, method, path, body: body ? JSON.stringify(body) : '', token, inside: !target.publicEndpoint, client: client?.name, clientId: client?.clientId, clientSecret: client?.clientSecret })
    run.s = r.state
    const res = r.response
    const ok = res.status > 0 && res.status < 400
    hop(from, app, `${what}: ${method} ${path} answered ${res.status}`, ok)
    let parsed = {}
    try {
      parsed = JSON.parse(res.body)
    } catch {
      parsed = {}
    }
    // the API writes its own lines in Runtime Manager; Splunk and a refused request get a line here
    log(app, ok ? 'INFO' : 'ERROR', `${method} ${path} from ${client?.name ?? 'no client'} answered ${res.status} (correlation ${res.cid ?? run.cid})`)
    return { ok, status: res.status, body: parsed, cid: res.cid }
  }

  const finish = (summary) => {
    const ok = run.hops.every((h) => h.ok)
    let s = clone(run.s)
    s.observability ??= defaultObservability(s.clock)
    const sp = fillObservability(s.observability).splunk
    for (const [name, lines] of run.lines) {
      const app = appNamed(s, name, ENV)
      if (!app) continue
      // an app with its own log4j2.xml forwards by itself, so the lab does not add a second copy to Splunk
      const forwards = loggingOf(app).custom
      for (const l of lines) {
        app.logs.push({ t: s.clock, level: l.level, text: `event:${run.cid} ${l.text}`, logger: LOGGER, config: app.config, pod: replicaName(app) })
        if (!forwards) sp.events.push({ _time: s.clock, index: 'mule', sourcetype: 'mule:app', source: 'http:mule-apps', host: name, app: name, env: ENV, level: l.level, loggerName: LOGGER, message: l.text.slice(0, 300), correlationId: run.cid })
      }
      if (app.logs.length > 120) app.logs = app.logs.slice(-120)
    }
    if (sp.events.length > 250) sp.events = sp.events.slice(-250)
    // what the operation wrote itself is the sync part of its first event
    if (run.events.length) s = publishAll(s, run.events.map((e, i) => (i ? e : { ...e, sync: run.records.map((x) => ({ system: x.system, text: x.text })) })))
    s = advance(s, MINUTE)
    const failed = run.hops.filter((h) => !h.ok).length
    return { state: s, ok, summary: ok ? summary : `${failed} of ${run.hops.length} steps failed. ${run.hops.find((h) => !h.ok).what}`, hops: run.hops, records: run.records, apps: [...run.lines.keys()], ...(run.out && { out: run.out }) }
  }
  return Object.assign(run, { running, hop, log, record, emit, write, call, finish })
}

// ---------- one helper per system: each returns { state, text } or throws ----------

function sql(state, server, statements) {
  const r = runSql(state, server, statements)
  need(!r.out.error, r.out.messages.join(' ') || 'The statement failed')
  return r.state
}
const dbTable = (state, server, key) => tableOf(state, server, key)

function snow(state, statements) {
  const r = runWorksheet(state, statements)
  const bad = [r.result].flat().find((x) => x && (x.error || x.ok === false))
  const failed = r.result?.error ?? r.result?.results?.find((x) => x.error)?.error ?? bad?.error
  need(!failed, typeof failed === 'string' ? failed : (failed?.msg ?? 'The statement failed'))
  return r.state
}

function kafka(state, topic, key, value) {
  let s = state
  if (!s.kafka.clusters[KAFKA].topics[topic]) {
    const made = createTopic(s, KAFKA, { name: topic, partitions: 3, replicationFactor: 3 })
    s = made.state
    need(s.kafka.clusters[KAFKA].topics[topic], made.text ?? `Topic ${topic} could not be created`)
  }
  const size = (x) => x.kafka.clusters[KAFKA].topics[topic].partitions.reduce((n, p) => n + p.nextOffset, 0)
  const before = size(s)
  const r = produceMessage(s, KAFKA, topic, { key, value: JSON.stringify(value), headers: { source: 'brightmart-apps', 'content-type': 'application/json' } })
  need(size(r.state) > before, r.text ?? r.error ?? 'The broker did not accept the record')
  return r.state
}

function jms(state, dest, body) {
  const r = sendTo(state, AMQ, { dest, body: JSON.stringify(body) })
  const next = r.state ?? r
  need(next.jms.brokers[AMQ].queues[dest]?.messages.length, r.text ?? r.result?.text ?? 'The broker did not accept the message')
  return next
}

function mq(state, queue, body) {
  const s = state.queues.some((x) => x.name === queue) ? state : createQueue(state, { name: queue })
  const next = sendMessage(s, queue, JSON.stringify(body))
  return next
}

// { state, note }. With the namespace down the message waits in the outbox of store-ops-prc-api and goes out once it is
// back, so what the operation already saved stands and nothing is half done
function bus(state, path, body, props = {}) {
  const msg = { body: JSON.stringify(body), contentType: 'application/json', properties: props }
  if (state.serviceBus?.namespaces?.['brightmart-bus']?.up === false) return { state: queueServiceBus(state, { path, msg, app: 'store-ops-prc-api' }), note: ' (queued: Service Bus brightmart-bus is unavailable, it is sent once the namespace is back)' }
  const r = explorerSend(state, 'brightmart-bus', path, msg)
  need(!r.result?.error && r.result?.ok !== false, r.result?.message ?? r.result?.text ?? 'Service Bus refused the message')
  return { state: r.state, note: '' }
}

// The two messages a refund of a store return puts on the queues: the request on Anypoint MQ and the finance ledger on
// ActiveMQ. A refund that waited for the payment provider sends them when it is made (brightmart-after.js retryRefunds).
const refundHops = (note) => [
  [{ from: 'returns-prc-api', to: 'Anypoint MQ', what: 'Queue the refund request', app: 'returns-prc-api', system: 'mq', product: 'MQ' }, (s) => ({ state: mq(s, 'store-refunds', note), text: `Queue store-refunds: ${note.returnId}, ${note.amount.toFixed(2)} for ${note.orderId}` })],
  [{ from: 'returns-prc-api', to: 'ActiveMQ', what: 'Send the refund to the finance ledger', app: 'returns-prc-api', system: 'activemq', product: 'ActiveMQ' }, (s) => ({ state: jms(s, 'REFUNDS.LEDGER', note), text: `${AMQ} queue REFUNDS.LEDGER: ${note.returnId}` })],
]
// -> { state, failed: [text] }
export function queueRefund(state, note) {
  let s = state
  const failed = []
  for (const [hop, write] of refundHops(note)) {
    try {
      s = write(s).state
    } catch (e) {
      failed.push(`${hop.what}: ${e.message}`)
    }
  }
  return { state: s, failed }
}

function mailSend(state, from, to, subject, text) {
  const r = webSend(state, from, { to: [to], subject, text })
  need(r.result?.ok, r.result?.text ?? r.result?.error ?? 'The mail server refused the message')
  return r.state
}
// a notification that arrives in the Inbox of the console
function inbox(state, subject, body, source) {
  const s = clone(state)
  s.mail = [...s.mail, { t: s.clock, to: 'you@brightmart.example', subject, body, source }].slice(-40)
  return s
}

function file(state, target, path, content) {
  const s = putFile(state, target, path, content, { owner: 'brightmart' })
  need(JSON.stringify(s.systems) !== JSON.stringify(state.systems), `${target} does not accept the file`)
  return s
}

// { state, number }. With ServiceNow down the incident is queued and created once it answers again: number is null
function incident(state, values) {
  if (isDown(state.servicenow)) return { state: queueIncident(state, values), number: null }
  const r = newIncident(state, values)
  need(r.result?.number, r.result?.error ?? 'ServiceNow refused the incident')
  return { state: r.state, number: r.result.number }
}

function s3(state, key, body) {
  const r = uploadObject(state, 'brightmart-data-exports', key, body)
  need(!r.result?.errors, r.result?.errors?.join(' '))
  return r.state
}

function sharepoint(state, siteName, driveName, name, size) {
  const s = clone(state)
  s.msgraph = fillMsgraph(s.msgraph, s.clock)
  const drive = s.msgraph.sites.find((x) => x.name === siteName)?.drives.find((d) => d.name === driveName)
  need(drive, `No library ${driveName} on the site ${siteName}`)
  newItem(drive, name, size, s.clock, 'Brightmart Back Office')
  return s
}

// the messages the mail server holds, to see whether the APIs sent a customer mail during a call
const mails = (state) => Object.values(state.mailServer.accounts).reduce((n, a) => n + (a.folders.INBOX?.length ?? 0), 0)
const mailHop = (r, before, text) => {
  if (mails(r.s) <= before) return
  r.hop('notifications-sys-api', 'Mail server', text, true)
  r.record('mail', 'Mail server', text)
}

const csv = (rows) => `${rows.map((r) => r.join(',')).join('\n')}\n`
const nextOf = (values, prefix, floor) => `${prefix}${Math.max(floor, ...values.map((v) => Number(String(v ?? '').match(new RegExp(`^${prefix}(\\d+)$`))?.[1] ?? 0))) + 1}`
const dayOf = (t) => stamp(t).slice(0, 10)
const compact = (t) => stamp(t).replace(/\D/g, '')

// ---------- fields ----------

const f = (key, label, type = 'text', def = '', options) => ({ key, label, type, default: def, ...(options && { options }) })
const opts = (...list) => list.map((x) => (Array.isArray(x) ? { value: x[0], label: x[1] } : { value: x, label: x }))
const STORES = opts(['S-12', 'S-12 (Pier 01)'], ['S-14', 'S-14 (Pier 02)'])
const SKUS = opts(['H-100', 'H-100 Oat Milk 1L'], ['H-1250', 'H-1250 Deck chair'], ['H-1300', 'H-1300 Folding table'], ['H-2000', 'H-2000 Rope lantern'])
const SHOP_SKUS = opts(['H-1250', 'H-1250 Deck chair'], ['H-1300', 'H-1300 Folding table'], ['H-2000', 'H-2000 Rope lantern'], ['H-2100', 'H-2100'])
// the trade price list of the Partner portal sells the articles of the shop
const TRADE_SKUS = opts(...PRODUCTS.map((p) => [p.sku, `${p.sku} ${p.name.replace('Brightmart ', '')}`]))

const op = (id, app, title, blurb, fields, run) => ({
  id,
  app,
  title,
  blurb,
  fields,
  run: (state, values = {}) => {
    const v = { ...Object.fromEntries(fields.map((x) => [x.key, x.default])), ...values }
    const r = begin(state)
    try {
      return r.finish(run(r, v))
    } catch (e) {
      // nothing was written yet, or the input is not valid
      return { state, ok: false, summary: e.message, hops: r.hops, records: r.records, apps: [] }
    }
  },
})

// ---------- the operations ----------

const OWN_OPERATIONS = [
  op('stock-count', 'Store tablet', 'Count stock', 'Save a shelf count of one product.', [f('storeId', 'Store', 'select', 'S-12', STORES), f('sku', 'Product', 'select', 'H-100', SKUS), f('qty', 'Units counted', 'number', 18)], (r, v) => {
    const qty = numberOf(v.qty, 'Units counted')
    const T = 'Store tablet'
    r.call({ from: T, app: 'store-tablet-exp-api', method: 'GET', path: `/availability/${v.sku}`, as: 'Store Tablet', what: 'Show the current stock' })
    r.write({ from: T, to: 'SQL Server', what: 'Update the store stock of the POS tables', app: 'pos-sys-api', system: 'sql', product: 'Databases' }, (s) => {
      let next = s
      if (!dbTable(next, SQL, 'dbo.pos_store_stock')) next = sql(next, SQL, 'CREATE TABLE dbo.pos_store_stock (store_id varchar(8) NOT NULL, sku varchar(12) NOT NULL, on_hand int NOT NULL, counted_at datetime2 NULL, PRIMARY KEY (store_id, sku))')
      const there = dbTable(next, SQL, 'dbo.pos_store_stock').rows.some((x) => x.store_id === v.storeId && x.sku === v.sku)
      next = sql(next, SQL, there ? `UPDATE dbo.pos_store_stock SET on_hand = ${qty}, counted_at = ${q(stamp(s.clock))} WHERE store_id = ${q(v.storeId)} AND sku = ${q(v.sku)}` : `INSERT INTO dbo.pos_store_stock (store_id, sku, on_hand, counted_at) VALUES (${q(v.storeId)}, ${q(v.sku)}, ${qty}, ${q(stamp(s.clock))})`)
      return { state: next, text: `dbo.pos_store_stock: ${v.storeId} ${v.sku} on_hand = ${qty}` }
    })
    const path = `counts/${v.storeId}-${v.sku}-${compact(r.s.clock)}.csv`
    r.write({ from: T, to: 'Azure Files', what: 'Save the count file on the stock share', app: 'store-ops-prc-api', system: 'azfiles', product: 'Azure Files' }, (s) => ({ state: file(s, 'share:brightmartstore/stock-share', path, csv([['store', 'sku', 'counted'], [v.storeId, v.sku, qty]])), text: `brightmartstore/stock-share/${path}` }))
    r.write({ from: 'store-ops-prc-api', to: 'Service Bus', what: 'Announce the count on the topic store-events', app: 'store-ops-prc-api', system: 'servicebus', product: 'Azure Service Bus' }, (s) => {
      const b = bus(s, 'store-events', { event: 'stock-counted', storeId: v.storeId, sku: v.sku, onHand: qty }, { storeId: v.storeId })
      return { state: b.state, text: `Topic store-events: stock-counted ${v.storeId} ${v.sku} ${qty}${b.note}` }
    })
    r.emit('stock.counted', { sku: v.sku, qty, delta: 0, storeId: v.storeId, reason: `Shelf count in ${v.storeId}` }, { source: 'pos-sys-api', skip: ['sap'] })
    return `Count of ${qty} units saved for ${v.sku} in ${v.storeId}.`
  }),

  op('store-return', 'Store tablet', 'Take a return', 'A customer returns a parcel at the counter and gets a refund.', [f('orderId', 'Order number', 'text', 'O-2001'), f('customerId', 'Customer number', 'text', 'C-7'), f('amount', 'Refund amount', 'number', 24.9), f('reason', 'Reason', 'select', 'damaged', opts('damaged', 'wrong item', 'not wanted'))], (r, v) => {
    const orderId = textOf(v.orderId, 'the order number')
    const customerId = textOf(v.customerId, 'the customer number')
    const amount = numberOf(v.amount, 'Refund amount', { min: 0.01, max: 10000, whole: false })
    const T = 'Store tablet'
    // an order of the web shop or the phone: no more goes back than what is left on the card
    const shopOrder = r.s.shop?.orders?.find((o) => o.orderId === orderId)
    if (shopOrder?.status === 'DELIVERED') {
      const due = refundDueIn(r.s.systemsOfRecord, shopOrder)
      need(amount <= due, `At most ${due.toFixed(2)} can be refunded for ${orderId}: that is what was captured minus what was refunded already.`)
      // the payment provider records a part refund in the systems of record
      r.s = { ...r.s, systemsOfRecord: r.s.systemsOfRecord ?? {} }
    }
    const sentBefore = mails(r.s)
    const a = r.call({ from: T, app: 'store-tablet-exp-api', method: 'POST', path: '/returns', body: { orderId, customerId, amount, reason: v.reason }, as: 'Store Tablet', what: 'Register the return' })
    if (!a.ok) return ''
    // returns-prc-api returned the shop order itself: its return and refund are the ones of the answer. A part return
    // leaves the order delivered; the return in full (the rest) makes it RETURNED.
    const partial = Boolean(shopOrder && a.body.partial)
    const returned = shopOrder && (partial ? r.s.shop.orders.find((o) => o.orderId === orderId) : r.s.shop.orders.find((o) => o.orderId === orderId && o.status === 'RETURNED' && o.returnId === a.body.returnId))
    const returnId = returned ? a.body.returnId : `R-${hex(`${orderId}${r.s.clock}`).slice(0, 5).toUpperCase()}`
    const refundId = returned ? (a.body.refundId ?? null) : null
    const refunded = returned ? Number(a.body.refunded ?? 0) : amount
    // the payment provider did not answer: the return is taken, its refund waits in returns-prc-api (brightmart-after.js
    // retryRefunds), which queues nothing for finance and mails the customer once it is made
    const pending = Boolean(returned && a.body.status === 'REFUND_PENDING')
    const note = { returnId, ...(refundId && { refundId }), orderId, customerId, amount: refunded, reason: v.reason }
    mailHop(r, sentBefore, 'The customer got the mail about the return')
    if (!pending) for (const [hop, write] of refundHops(note)) r.write(hop, write)
    // a pending refund keeps its message on the order: it is queued once, when the refund is made
    else r.s = { ...r.s, shop: { ...r.s.shop, orders: r.s.shop.orders.map((o) => (o.orderId === orderId && o.refundPending ? { ...o, refundPending: { ...o.refundPending, queue: { ...note, amount: o.refundPending.amount } } } : o)) } }
    // the mail notifications-sys-api could not send goes from the bus: with the return, or else with the refund
    const mailPending = Boolean(returned && a.body.mailPending)
    const about = returned ? orderPayload(returned, { channel: 'store', returnId, refundId, reason: v.reason, ...(partial && { partial: true }), ...(pending && { refundPending: a.body.refundPending }) }) : { orderId, customerId, channel: 'store', total: amount, returnId, reason: v.reason }
    // a part return is a refund only: the order is returned once, when the rest goes back
    if (!partial) r.emit('order.returned', { ...about, ...(mailPending && { mailPending }) }, { source: 'returns-prc-api' })
    if (!pending) r.emit('payment.refunded', { ...about, amount: refunded, source: 'store', ...(mailPending && partial && { mailPending }) }, { source: 'payments-sys-api' })
    if (pending) return `${partial ? 'Part return' : 'Return'} ${returnId} taken for order ${orderId}. The refund of ${Number(a.body.refundPending).toFixed(2)} is pending: the payment provider did not answer, returns-prc-api retries it by itself.`
    return `${partial ? 'Part return' : 'Return'} ${returnId} taken for order ${orderId}. Refund ${refundId ? `${refundId} ` : ''}of ${refunded.toFixed(2)} requested.`
  }),

  op('close-till', 'Store tablet', 'Close the till', 'End of day: the sales of the store go to the legacy export, the database and the warehouse of data.', [f('storeId', 'Store', 'select', 'S-12', STORES), f('tickets', 'Receipts today', 'number', 340), f('revenue', 'Takings', 'number', 6120.5)], (r, v) => {
    const tickets = numberOf(v.tickets, 'Receipts', { min: 1, max: 100000 })
    const revenue = numberOf(v.revenue, 'Takings', { min: 0, max: 10000000, whole: false })
    const T = 'Store tablet'
    const day = dayOf(r.s.clock)
    const name = `/export/sales_${v.storeId}_${compact(r.s.clock)}.txt`
    r.write({ from: T, to: 'FTP', what: 'Write the sales export of the legacy POS', system: 'ftp', product: 'SFTP and FTP', app: 'orders-nightly-load', needs: false }, (s) => ({ state: file(s, 'ftp.legacy.brightmart.lab', name, `${v.storeId}|${day}|${tickets}|${revenue.toFixed(2)}\n`), text: `ftp.legacy.brightmart.lab${name}` }))
    r.write({ from: 'orders-nightly-load', to: 'SQL Server', what: 'Book the daily sales', app: 'orders-nightly-load', system: 'sql', product: 'Databases' }, (s) => {
      let next = s
      if (!dbTable(next, SQL, 'dbo.pos_daily_sales')) next = sql(next, SQL, 'CREATE TABLE dbo.pos_daily_sales (store_id varchar(8) NOT NULL, sales_date date NOT NULL, tickets int NOT NULL, revenue decimal(12,2) NOT NULL, PRIMARY KEY (store_id, sales_date))')
      const there = dbTable(next, SQL, 'dbo.pos_daily_sales').rows.some((x) => x.store_id === v.storeId && String(x.sales_date).startsWith(day))
      next = sql(next, SQL, there ? `UPDATE dbo.pos_daily_sales SET tickets = ${tickets}, revenue = ${revenue} WHERE store_id = ${q(v.storeId)} AND sales_date = ${q(day)}` : `INSERT INTO dbo.pos_daily_sales (store_id, sales_date, tickets, revenue) VALUES (${q(v.storeId)}, ${q(day)}, ${tickets}, ${revenue})`)
      return { state: next, text: `dbo.pos_daily_sales: ${v.storeId} ${day}, ${tickets} receipts, ${revenue.toFixed(2)}` }
    })
    r.write({ from: 'orders-nightly-load', to: 'Snowflake', what: 'Load the takings into the data warehouse', app: 'orders-nightly-load', system: 'snowflake', product: 'Snowflake' }, (s) => {
      const id = 900000 + (Math.floor(s.clock / MINUTE) % 100000)
      return { state: snow(s, `INSERT INTO BRIGHTMART_DW.RAW.ORDERS (ORDER_ID, ORDER_DATE, CUSTOMER_ID, STORE, AMOUNT) VALUES (${id}, ${q(day)}, 'TILL', ${q(v.storeId)}, ${revenue})`), text: `BRIGHTMART_DW.RAW.ORDERS: row ${id}, ${v.storeId}, ${revenue.toFixed(2)}` }
    })
    return `Till of ${v.storeId} closed: ${tickets} receipts, ${revenue.toFixed(2)}.`
  }),

  op('pharmacy-registration', 'Store tablet', 'Register a pharmacy patient', 'The in-store clinic desk of Bayview Health registers a visitor.', [f('first', 'First name', 'text', 'Robin'), f('last', 'Last name', 'text', 'Ashdown'), f('birthDate', 'Date of birth', 'date', '1988-04-12'), f('sex', 'Sex', 'select', 'female', opts('female', 'male', 'unknown'))], (r, v) => {
    const first = textOf(v.first, 'the first name')
    const last = textOf(v.last, 'the last name')
    need(/^\d{4}-\d{2}-\d{2}$/.test(v.birthDate), 'Enter the date of birth as 1988-04-12.')
    const T = 'Store tablet'
    let mrn = ''
    const ok = r.write({ from: T, to: 'Epic', what: 'Create the patient record', system: 'epic', product: 'Epic (FHIR)', app: 'store-ops-prc-api', needs: false }, (s) => {
      const next = clone(upgradeEpic(s))
      mrn = nextOf(next.epic.patients.map((p) => p.mrn), '', 203800)
      next.epic.patients.push({ id: `e${hex(`${mrn}a`)}${hex(`${mrn}b`)}${hex(mrn).slice(0, 6)}`, mrn, family: last, given: first, gender: v.sex, birthDate: v.birthDate })
      return { state: next, text: `Patient ${last}, ${first}, MRN ${mrn}` }
    })
    if (!ok) return ''
    r.write({ from: 'Epic', to: 'HL7 engine', what: 'Send ADT^A04 to the laboratory system', system: 'hl7', product: 'HL7 interfaces', app: 'store-ops-prc-api', needs: false }, (s) => {
      const next = clone(upgradeHl7(s))
      const h = next.hl7
      const iface = h.interfaces.find((i) => i.id === 'BVH_ADT_OUT')
      need(iface && iface.status !== 'Stopped', 'The interface BVH_ADT_OUT is stopped')
      const ctl = String(h.ctl++)
      const sex = v.sex === 'female' ? 'F' : v.sex === 'male' ? 'M' : 'U'
      const raw = adtMessage({ event: 'A04', ctl, t: s.clock, ids: [{ id: mrn }], name: [last.toUpperCase(), first.toUpperCase()], dob: v.birthDate.replace(/-/g, ''), sex, cls: 'O', loc: ['OPCLIN', '', '', 'BVH'] })
      const ack = ackOf(parse(raw), 'AA', '', { t: s.clock })
      h.seq += 1
      h.log.push({ id: h.seq, t: s.clock, leg: iface.id, app: 'brightmart-store-tablet', ctl, type: 'ADT^A04', mrn, raw, ack: 'AA', ackRaw: ack.raw, status: 'AA', tries: 1 })
      h.lis.patients[mrn] = { name: `${last.toUpperCase()}^${first.toUpperCase()}`, dob: v.birthDate.replace(/-/g, ''), sex, mergedInto: null }
      return { state: next, text: `ADT^A04 ${ctl} for MRN ${mrn}, answered AA` }
    })
    return `${first} ${last} registered with MRN ${mrn}.`
  }),

  op('new-customer', 'Back office', 'Add a customer', 'Create a customer account that every channel can read.', [f('name', 'Full name', 'text', 'Jules Verano'), f('email', 'Email', 'text', 'jules.verano@mail.example'), f('city', 'City', 'text', 'Saltmere'), f('country', 'Country code', 'text', 'DK'), f('tier', 'Loyalty tier', 'select', 'Silver', opts('Silver', 'Gold', 'Platinum'))], (r, v) => {
    const name = textOf(v.name, 'the name')
    const email = textOf(v.email, 'the email')
    need(/^[^@\s]+@[^@\s]+\.[a-z]+$/i.test(email), 'The email is not valid.')
    const city = textOf(v.city, 'the city')
    const country = textOf(v.country, 'the country code').toUpperCase().slice(0, 2)
    const [first, ...rest] = name.split(/\s+/)
    const B = 'Back office'
    const org = ensureOrgs(clone(r.s)).salesforce.orgs.Sandbox
    const inSql = dbTable(r.s, SQL, 'dbo.customers')?.rows ?? []
    const id = nextOf([...recordsOf(org, 'Account').map((a) => a.Brightmart_Customer_Id__c), ...inSql.map((x) => x.customer_id)], 'C-', 200)
    const ok = r.write({ from: B, to: 'Salesforce', what: 'Create the Account and the Contact (Sandbox org)', app: 'customers-sys-api', system: 'salesforce', product: 'Salesforce' }, (s) => {
      const next = ensureOrgs(clone(s))
      const [acc] = seedAccounts(next, 'Sandbox', [{ Name: name, Type: 'Customer', BillingCity: city, BillingCountry: country, Brightmart_Customer_Id__c: id, Loyalty_Tier__c: v.tier }])
      need(acc?.id, acc?.errors?.[0]?.message ?? 'Salesforce refused the Account')
      seedAccounts(next, 'Sandbox', [{ FirstName: first, LastName: rest.join(' ') || first, Email: email, AccountId: acc.id }], 'Contact')
      return { state: next, text: `Account ${id} ${name}, ${city}` }
    })
    if (!ok) return ''
    r.call({ from: B, app: 'customers-sys-api', method: 'GET', path: `/customers/${id}`, as: 'customers-prc-api', what: 'Read the customer back from Salesforce' })
    r.write({ from: 'customers-sys-api', to: 'Dynamics', what: 'Mirror the account to Dataverse', app: 'customers-sys-api', system: 'dynamics', product: 'Dynamics and SharePoint' }, (s) => {
      const next = clone(s)
      next.msgraph = fillMsgraph(next.msgraph, next.clock)
      newRow(next.msgraph, 'account', { accountnumber: id, name, address1_city: city, emailaddress1: email }, next.clock, 'brightmart-integration')
      return { state: next, text: `Dataverse account ${id} ${name}` }
    })
    r.write({ from: 'customers-sys-api', to: 'SQL Server', what: 'Add the customer to the order database', app: 'customers-sys-api', system: 'sql', product: 'Databases' }, (s) => ({ state: sql(s, SQL, `INSERT INTO dbo.customers (customer_id, name, country, created_at) VALUES (${q(id)}, ${q(name)}, ${q(country)}, ${q(stamp(s.clock))})`), text: `dbo.customers: ${id} ${name}` }))
    r.write({ from: 'customers-sys-api', to: 'Kafka', what: 'Publish the customer event', app: 'customers-sys-api', system: 'kafka', product: 'Kafka' }, (s) => ({ state: kafka(s, 'customers.v1', id, { customerId: id, name, city, tier: v.tier }), text: `Topic customers.v1, key ${id}` }))
    r.write({ from: 'customers-sys-api', to: 'Mail server', what: 'Send the welcome mail', app: 'customers-sys-api', system: 'mail', product: 'Mail server' }, (s) => ({ state: mailSend(s, 'no-reply@brightmart.example', email, 'Welcome to Brightmart', `Hello ${first},\n\nyour customer number is ${id}.\n\nBrightmart`), text: `Welcome mail to ${email}` }))
    r.emit('customer.created', { customerId: id, name, email, city, country, tier: v.tier }, { source: 'customers-sys-api', skip: ['crm', 'dataverse', 'reporting'] })
    return `Customer ${id} ${name} created.`
  }),

  op('price-change', 'Back office', 'Change a price', 'Set the selling price of a product in the online store and publish the new price list.', [f('sku', 'Product', 'select', 'H-1250', SHOP_SKUS), f('price', 'New price', 'number', 79)], (r, v) => {
    const price = numberOf(v.price, 'New price', { min: 0.01, max: 100000, whole: false })
    const B = 'Back office'
    let old = null
    const ok = r.write({ from: B, to: 'Shopify', what: 'Change the price of the variant', app: 'prices-sys-api', system: 'shopify', product: 'Shopify' }, (s) => {
      const next = clone(upgradeShopify(s))
      const item = next.shopify.products.flatMap((p) => p.variants).find((x) => x.sku === v.sku)
      need(item, `${v.sku} is not in the Shopify store`)
      old = item.price
      item.price = typeof item.price === 'string' ? price.toFixed(2) : price
      return { state: next, text: `${v.sku} price ${old} -> ${price.toFixed(2)}` }
    })
    if (!ok) return ''
    const key = `price-lists/${v.sku}-${compact(r.s.clock)}.csv`
    r.write({ from: 'prices-sys-api', to: 'AWS S3', what: 'Upload the price list', app: 'prices-sys-api', system: 'aws', product: 'AWS' }, (s) => ({ state: s3(s, key, csv([['sku', 'old', 'new'], [v.sku, old, price.toFixed(2)]])), text: `s3://brightmart-data-exports/${key}` }))
    const sheet = `${v.sku}-price-sheet.pdf`
    r.write({ from: 'products-sys-api', to: 'SharePoint', what: 'Replace the product sheet of Merchandising', app: 'products-sys-api', system: 'dynamics', product: 'Dynamics and SharePoint' }, (s) => ({ state: sharepoint(s, 'Merchandising', 'Product sheets', sheet, 48213), text: `Merchandising / Product sheets / ${sheet}` }))
    r.write({ from: 'prices-sys-api', to: 'Kafka', what: 'Publish the price change', app: 'prices-sys-api', system: 'kafka', product: 'Kafka' }, (s) => ({ state: kafka(s, 'prices.v1', v.sku, { sku: v.sku, price }), text: `Topic prices.v1, key ${v.sku}, price ${price.toFixed(2)}` }))
    r.emit('price.changed', { sku: v.sku, list: price, sale: price, from: Number(old) || null }, { source: 'prices-sys-api' })
    return `Price of ${v.sku} is now ${price.toFixed(2)}.`
  }),

  op('stock-adjust', 'Back office', 'Adjust warehouse stock', 'Book goods in or write goods off, and keep the online store in step.', [f('sku', 'Product', 'select', 'H-1250', SKUS), f('delta', 'Change in units (minus to write off)', 'number', 25)], (r, v) => {
    const delta = numberOf(v.delta, 'The change', { min: -100000, max: 100000 })
    need(delta !== 0, 'The change cannot be 0.')
    const B = 'Back office'
    let available = 0
    const ok = r.write({ from: B, to: 'SAP', what: 'Post the goods movement', app: 'inventory-sys-api', system: 'sap', product: 'SAP' }, (s) => {
      const next = clone(upgradeSap(s))
      const m = next.sap.materials[v.sku]
      need(m, `SAP has no material ${v.sku}`)
      need(m.unrestricted + delta >= 0, `SAP has only ${m.unrestricted} units of ${v.sku}`)
      const before = m.unrestricted
      m.unrestricted += delta
      available = availableOf(next.sap, v.sku)
      return { state: next, text: `Material ${v.sku}: unrestricted stock ${before} -> ${m.unrestricted}` }
    })
    if (!ok) return ''
    if (variantOfSku(upgradeShopify(r.s).shopify, v.sku))
      r.write({ from: 'inventory-sys-api', to: 'Shopify', what: 'Set the available quantity in the online store', app: 'inventory-sys-api', system: 'shopify', product: 'Shopify' }, (s) => {
        const next = upgradeShopify(s)
        const done = setAvailable(next, variantOfSku(next.shopify, v.sku).itemId, WAREHOUSE, available)
        need(done.result, 'Shopify did not accept the quantity')
        return { state: done.state, text: `${v.sku} available at Brightmart Warehouse = ${available}` }
      })
    r.write({ from: 'inventory-sys-api', to: 'Snowflake', what: 'Record the movement in the data warehouse', app: 'inventory-sys-api', system: 'snowflake', product: 'Snowflake' }, (s) => ({
      state: snow(s, `CREATE TABLE IF NOT EXISTS BRIGHTMART_DW.RAW.STOCK_MOVES (SKU VARCHAR, DELTA NUMBER, MOVED_AT VARCHAR);\nINSERT INTO BRIGHTMART_DW.RAW.STOCK_MOVES (SKU, DELTA, MOVED_AT) VALUES (${q(v.sku)}, ${delta}, ${q(stamp(s.clock))})`),
      text: `BRIGHTMART_DW.RAW.STOCK_MOVES: ${v.sku} ${delta > 0 ? '+' : ''}${delta}`,
    }))
    r.emit('stock.adjusted', { sku: v.sku, delta, reason: 'Back office adjustment' }, { source: 'inventory-sys-api', skip: ['dw'] })
    return `Stock of ${v.sku} changed by ${delta > 0 ? '+' : ''}${delta}.`
  }),

  op('new-employee', 'Back office', 'Hire an employee', 'HR hires a new colleague: Workday, a mailbox and an IT ticket for the equipment.', [f('first', 'First name', 'text', 'Sam'), f('last', 'Last name', 'text', 'Okoro'), f('job', 'Job', 'select', 'JP_SALES_ASSOCIATE', opts(['JP_SALES_ASSOCIATE', 'Sales Associate'], ['JP_CASHIER', 'Cashier'], ['JP_STORE_MANAGER', 'Store Manager'], ['JP_PICKER', 'Picker'], ['JP_BUYER', 'Buyer'])), f('loc', 'Location', 'select', 'LOC_PIER_01', opts(['LOC_PIER_01', 'Pier 01 store'], ['LOC_PIER_02', 'Pier 02 store'], ['LOC_DOCK_01', 'Dock 01 warehouse'], ['LOC_BRIGHTMART_HQ', 'Brightmart HQ']))], (r, v) => {
    const first = textOf(v.first, 'the first name')
    const last = textOf(v.last, 'the last name')
    const base = `${first}.${last}`.toLowerCase().replace(/[^a-z0-9.]+/g, '') || 'new.hire'
    const taken = r.s.mailServer.accounts
    let email = `${base}@brightmart.example`
    for (let n = 2; taken[email]; n++) email = `${base}${n}@brightmart.example`
    const B = 'Back office'
    let id = ''
    const ok = r.write({ from: B, to: 'Workday', what: 'Run the Hire Employee process', app: 'store-ops-prc-api', needs: false, system: 'workday', product: 'Workday' }, (s) => {
      const done = hireWorker(upgradeWorkday(s), { first, last, job: v.job, loc: v.loc, email })
      need(done.result.ok, done.result.text)
      id = done.result.id
      return { state: done.state, text: done.result.text }
    })
    if (!ok) return ''
    r.write({ from: 'store-ops-prc-api', to: 'Mail server', what: 'Create the mailbox', app: 'store-ops-prc-api', system: 'mail', product: 'Mail server' }, (s) => {
      const next = addMailAccount(s, email, `${first} ${last}`, `Start-${hex(`${email}${s.clock}`)}`)
      need(next.mailServer.accounts[email], 'The mail server refused the mailbox')
      return { state: next, text: `Mailbox ${email}` }
    })
    r.write({ from: 'store-ops-prc-api', to: 'ServiceNow', what: 'Open the equipment ticket', app: 'store-ops-prc-api', system: 'servicenow', product: 'ServiceNow' }, (s) => {
      const done = incident(s, { short_description: `New joiner ${first} ${last} (${id}): tablet, badge and sign-in`, description: `Work email ${email}.`, category: 'hardware', impact: '3', urgency: '2' })
      return { state: done.state, text: `${done.number ?? 'Queued until ServiceNow answers'}: equipment for ${first} ${last}` }
    })
    r.emit('employee.hired', { employeeId: id, first, last, job: v.job, loc: v.loc, email }, { source: 'store-ops-prc-api' })
    return `${first} ${last} hired with employee ID ${id}.`
  }),

  op('raise-incident', 'Back office', 'Report a fault', 'Open an incident for a store or warehouse system.', [f('summary', 'What is wrong', 'text', 'Card terminal at till 3 does not connect'), f('store', 'Where', 'select', 'S-12', [...STORES, ...opts(['DUB-1', 'DUB-1 warehouse'])]), f('urgency', 'Urgency', 'select', '2', opts(['1', 'High'], ['2', 'Medium'], ['3', 'Low'])), f('details', 'Details', 'textarea', 'Customers can only pay in cash.')], (r, v) => {
    const summary = textOf(v.summary, 'what is wrong')
    const B = 'Back office'
    let number = ''
    const ok = r.write({ from: B, to: 'ServiceNow', what: 'Create the incident', app: 'store-ops-prc-api', system: 'servicenow', product: 'ServiceNow' }, (s) => {
      const done = incident(s, { short_description: `${v.store}: ${summary}`, description: String(v.details ?? ''), category: 'hardware', impact: v.urgency, urgency: v.urgency })
      number = done.number
      return { state: done.state, text: number ? `${number}: ${v.store}: ${summary}` : `Queued until ServiceNow answers: ${v.store}: ${summary}` }
    })
    if (!ok) return ''
    // a queued incident has no number yet: the on-call team hears of it from ServiceNow once it is created
    if (!number) return 'ServiceNow is down: the incident is queued and created once it answers again.'
    r.write({ from: 'ServiceNow', to: 'Inbox', what: 'Mail the on-call team', app: 'store-ops-prc-api', needs: false, system: 'inbox', product: 'Inbox' }, (s) => ({ state: inbox(s, `[ServiceNow] ${number} ${v.store}: ${summary}`, `A new incident was opened from the back office. ${v.details ?? ''}`, 'ServiceNow'), text: `Mail about ${number}` }))
    return `Incident ${number} opened.`
  }),

  op('purchase-order', 'Back office', 'Order from a supplier', 'Create a purchase order in SAP and send it to Northwind Supplies as an EDI 850.', [f('sku', 'Product', 'select', 'H-100', SKUS), f('qty', 'Quantity', 'number', 480)], (r, v) => {
    const qty = numberOf(v.qty, 'Quantity', { min: 1, max: 100000 })
    const B = 'Back office'
    const pos0 = new Set(Object.keys(r.s.sap?.pos ?? {}))
    const a = r.call({ from: B, app: 'purchasing-prc-api', method: 'POST', path: '/purchase-orders', body: { sku: v.sku, qty }, as: 'supplier-exp-api', what: 'Create and send the purchase order' })
    // SAP took the purchase order and only the EDI 850 after it failed: the order stands and the 850 goes out through
    // the edi-outbound consumer of purchase-order.created, which retries until Partner Manager takes it
    const made = !a.ok && Object.keys(r.s.sap?.pos ?? {}).find((id) => !pos0.has(id))
    if (made) {
      r.hops.at(-1).ok = true
      r.hop('purchasing-prc-api', 'SAP', `Purchase order ${made} created with BAPI_PO_CREATE1`, true)
      r.record('sap', 'SAP', `Purchase order ${made}: ${qty} x ${v.sku}`)
      r.hop('purchasing-prc-api', 'Partner Manager', `EDI 850 for ${made} not sent (${a.status}): queued on brightmart.purchasing.v1 for edi-outbound`, true)
      r.log('purchasing-prc-api', 'WARN', `Purchase order ${made} is in SAP; the EDI 850 failed with ${a.status} and is queued for edi-outbound`)
      r.emit('purchase-order.created', { poId: made, sku: v.sku, qty, supplier: 'Northwind Supplies', ediSent: false }, { source: 'purchasing-prc-api' })
      return `Purchase order ${made} for ${qty} x ${v.sku} created in SAP. The EDI 850 to Northwind is queued: it goes out once Partner Manager answers.`
    }
    if (!a.ok) return ''
    const poId = a.body.poId
    // what the System APIs behind the call really wrote
    const po = Boolean(r.s.sap.pos?.[poId])
    r.hop('purchasing-prc-api', 'SAP', po ? `Purchase order ${poId} created with BAPI_PO_CREATE1` : 'SAP was not reached, the API answered with an example', po)
    if (po) r.record('sap', 'SAP', `Purchase order ${poId}: ${qty} x ${v.sku}`)
    const sent = (r.s.b2b?.tx ?? []).some((t) => t.ref === poId)
    r.hop('purchasing-prc-api', 'Partner Manager', sent ? `EDI 850 for ${poId} sent over AS2` : 'No EDI 850 left Partner Manager', sent)
    if (sent) r.record('b2b', 'Partner Manager', `X12 850 for ${poId} to Northwind Supplies`)
    if (po) r.emit('purchase-order.created', { poId, sku: v.sku, qty, supplier: 'Northwind Supplies', ediSent: sent }, { source: 'purchasing-prc-api' })
    return `Purchase order ${poId} for ${qty} x ${v.sku} sent to Northwind.`
  }),

  op('customer-export', 'Back office', 'Export the customers', 'Send the customer list to the marketing agency container.', [f('note', 'File label', 'text', 'winter-campaign')], (r, v) => {
    const label = textOf(v.note, 'a file label').replace(/[^a-z0-9-]+/gi, '-')
    const path = `exports/${label}-${compact(r.s.clock)}.csv`
    const rows = (dbTable(r.s, SQL, 'dbo.customers')?.rows ?? []).map((x) => [x.customer_id, x.name, x.country])
    r.write({ from: 'Back office', to: 'Azure Blob Storage', what: `Upload ${rows.length} customers`, app: 'customer-export', system: 'azblob', product: 'Azure Blob Storage' }, (s) => ({ state: file(s, 'blob:brightmartstore/customer-exports', path, csv([['customer_id', 'name', 'country'], ...rows])), text: `brightmartstore/customer-exports/${path} (${rows.length} rows)` }))
    return `Exported ${rows.length} customers.`
  }),

  op('rotate-secret', 'Back office', 'Rotate a secret', 'Store a new version of an integration secret in the key vault.', [f('name', 'Secret', 'select', 'carrier-apikey-prd', opts('carrier-apikey-prd', 'sftp-password', 'db-password')), f('value', 'New value (a practice value)', 'text', 'practice-value-2027')], (r, v) => {
    const value = textOf(v.value, 'the new value')
    r.write({ from: 'Back office', to: 'Azure Key Vault', what: 'Add a secret version', app: 'carriers-sys-api', needs: false, system: 'keyvault', product: 'Azure Key Vault' }, (s) => {
      const next = addSecretVersion(s, 'brightmart-kv', v.name, value, { who: 'back-office' })
      need(next.systems.vaults['brightmart-kv'].secrets[v.name]?.versions.at(-1).value === value, 'The vault did not store the version')
      return { state: next, text: `brightmart-kv/${v.name}: new version` }
    })
    return `New version of ${v.name} stored. Apps use it after the pipeline "Deploy secrets from Key Vault" ran (GitHub, Secrets pipeline).`
  }),

  op('restart-server', 'Back office', 'Restart a data center server', 'Restart the Mule runtime on one of the Windows servers in the data center.', [f('host', 'Server', 'select', 'HBR-MULE-01', opts('HBR-MULE-01', 'HBR-MULE-02'))], (r, v) => {
    r.write({ from: 'Back office', to: 'Data center', what: `Restart the Mule service on ${v.host}`, app: 'warehouse-sys-api', needs: false, system: 'datacenter', product: 'Data center' }, (s) => {
      const server = s.hybrid?.servers.find((x) => x.host === v.host)
      need(server?.service === 'Running', `${v.host} is ${server?.service ?? 'unknown'}`)
      const next = startService(stopService(s, v.host), v.host)
      need(next.hybrid.servers.find((x) => x.host === v.host).service === 'Running', 'The service did not start')
      return { state: next, text: `${v.host}: Mule runtime stopped and started` }
    })
    return `${v.host} restarted.`
  }),

  op('change-request', 'Back office', 'Request an integration change', 'Open a pull request for the integration team.', [f('repo', 'Application', 'select', 'store-tablet-exp-api', opts('store-tablet-exp-api', 'web-shop-exp-api', 'partner-b2b-exp-api', 'supplier-exp-api')), f('title', 'What should change', 'text', 'Show the shelf location in the stock answer'), f('details', 'Why', 'textarea', 'Staff walk the whole shop to find an item.')], (r, v) => {
    const title = textOf(v.title, 'what should change')
    let branch = ''
    r.write({ from: 'Back office', to: 'GitHub', what: 'Create a branch and open a pull request', app: v.repo, needs: false, system: 'github', product: 'GitHub' }, (s) => {
      need(repoOf(s, v.repo), `No repository ${v.repo}`)
      branch = `request/${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}-${hex(`${title}${s.clock}`).slice(0, 4)}`
      const next = openPullRequest(createBranch(s, v.repo, branch, title), v.repo, { branch, title, body: String(v.details ?? '') })
      return { state: next, text: `${v.repo}: pull request "${title}" from ${branch}` }
    })
    return 'Pull request opened.'
  }),

  // A trade order: the account of the business customer (B-...), its sold-to party in SAP, the trade price list
  // (tradeQuoteIn of platform-shop.js) and an order number of its own (WO-5001 and up, apart from the O-3001 of the shop).
  // result.out = { orderId, customerId, partner, soldTo, salesOrder, sku, name, qty, cases, caseQty, unitPrice, listPrice, discount, total }
  op('b2b-order', 'Partner portal', 'Place a wholesale order', 'A business customer orders by the partner API, at trade prices.', [f('partner', 'Signed in as', 'select', TRADE_ACCOUNTS[0].name, opts(...TRADE_ACCOUNTS.map((a) => a.name))), f('customerId', 'Account number', 'text', TRADE_ACCOUNTS[0].id), f('sku', 'Product', 'select', 'H-100', TRADE_SKUS), f('qty', 'Quantity in pieces', 'number', 24)], (r, v) => {
    const customerId = textOf(v.customerId, 'the account number').toUpperCase()
    const account = tradeAccountOf(customerId)
    need(account, `${customerId} is not the account of a trade customer. Trade accounts: ${TRADE_ACCOUNTS.map((a) => `${a.name} ${a.id}`).join(', ')}.`)
    need(account.name === v.partner, `${customerId} is the account of ${account.name}, not of ${v.partner}.`)
    const qty = numberOf(v.qty, 'Quantity', { min: 1, max: 10000 })
    const price = tradeQuoteIn(r.s.systemsOfRecord, v.sku, qty)
    need(!price.error, price.error)
    const P = 'Partner portal'
    // the number of the order: the next of the trade sequence, whatever any system already holds
    const used = [...(dbTable(r.s, SQL, 'dbo.orders')?.rows ?? []).map((x) => x.order_id), ...(r.s.wholesale?.orders ?? []).map((o) => o.orderId), ...Object.values(r.s.sap?.orders ?? {}).map((o) => o.po)]
    const orderId = nextOf(used, TRADE_PREFIX, FIRST_TRADE_ORDER - 1)
    const total = price.total
    r.out = { orderId, customerId, partner: account.name, soldTo: account.soldTo, salesOrder: null, sku: v.sku, name: price.name, qty, cases: price.cases, caseQty: price.caseQty, unitPrice: price.unit, listPrice: price.list, discount: price.discount, total }
    // SAP sells an article of the shop once it knows it (as the web shop teaches it, see brightmart-shop.js)
    const product = PRODUCTS.find((x) => x.sku === v.sku)
    if (product && !r.s.sap?.materials?.[v.sku]) {
      r.s = clone(r.s)
      r.s.sap = fillSap(r.s.sap)
      r.s.sap.materials[v.sku] = { text: product.name, plant: '1000', sloc: '0001', unrestricted: orderedOf(r.s.sap, v.sku) + product.stock, lockedBy: null }
    }
    const sentBefore = mails(r.s)
    const body = { orderId, cartId: `K-${hex(`${customerId}${r.s.clock}`).slice(0, 5)}`, payment: 'invoice', customerId, sku: v.sku, qty, price: price.unit, total, currency: 'EUR', channel: 'partner' }
    const a = r.call({ from: P, app: 'partner-b2b-exp-api', method: 'POST', path: '/orders', body, as: v.partner, token: 'valid', what: `Send the order ${orderId}` })
    if (!a.ok) return ''
    const sales = Object.values(r.s.sap?.orders ?? {}).find((o) => o.po === orderId)
    r.out.salesOrder = sales?.vbeln ?? null
    r.hop('inventory-sys-api', 'SAP', sales ? `Sales order ${sales.vbeln} for sold-to ${sales.kunnr} created that reserves the stock` : 'SAP was not reached, the API answered with an example', Boolean(sales))
    if (sales) r.record('sap', 'SAP', `Sales order ${sales.vbeln}: ${qty} x ${v.sku} for ${account.name} (${account.soldTo}), PO ${orderId}`)
    mailHop(r, sentBefore, 'The order confirmation mail was sent')
    r.write({ from: 'orders-prc-api', to: 'SQL Server', what: 'Store the order', app: 'orders-prc-api', system: 'sql', product: 'Databases' }, (s) => {
      let next = s
      if (!dbTable(next, SQL, 'dbo.customers').rows.some((x) => x.customer_id === customerId)) next = sql(next, SQL, `INSERT INTO dbo.customers (customer_id, name, country, created_at) VALUES (${q(customerId)}, ${q(account.name)}, ${q(account.cc)}, ${q(stamp(s.clock))})`)
      next = sql(next, SQL, `INSERT INTO dbo.orders (order_id, customer_id, status, total, created_at) VALUES (${q(orderId)}, ${q(customerId)}, 'NEW', ${total.toFixed(2)}, ${q(stamp(s.clock))})`)
      return { state: next, text: `dbo.orders: ${orderId} for ${customerId}, ${total.toFixed(2)}` }
    })
    r.write({ from: 'orders-prc-api', to: 'Kafka', what: 'Publish the order event', app: 'orders-prc-api', system: 'kafka', product: 'Kafka' }, (s) => ({ state: kafka(s, 'orders.v1', orderId, { orderId, customerId, sku: v.sku, qty, price: price.unit, total, channel: 'partner' }), text: `Topic orders.v1, key ${orderId}` }))
    r.write({ from: 'orders-prc-api', to: 'AWS SQS', what: 'Queue the order for the pick planner', app: 'orders-prc-api', system: 'aws', product: 'AWS' }, (s) => {
      const done = sendFromConsole(s, 'brightmart-orders', { body: JSON.stringify({ orderId, sku: v.sku, qty }) })
      need(!done.result?.errors, done.result?.errors?.join(' '))
      return { state: done.state, text: `SQS brightmart-orders: ${orderId}` }
    })
    r.emit('order.placed', { orderId, customerId, channel: 'partner', partner: account.name, fulfilment: 'delivery', payment: 'invoice', items: [{ sku: v.sku, name: price.name, qty, price: price.unit }], total, currency: 'EUR', salesOrder: r.out.salesOrder }, { source: 'orders-prc-api' })
    return `Order ${orderId} placed: ${qty} x ${v.sku} at EUR ${price.unit.toFixed(2)}, EUR ${total.toFixed(2)}.`
  }),

  op('book-collection', 'Partner portal', 'Book a carrier collection', 'The carrier books a parcel collection and the warehouse gets the task.', [f('carrier', 'Carrier', 'select', 'CR-1', opts(['CR-1', 'CR-1'], ['CR-2', 'CR-2'], ['CR-3', 'CR-3'])), f('orderId', 'Order number', 'text', 'O-1006'), f('weight', 'Weight in kg', 'number', 12)], (r, v) => {
    const orderId = textOf(v.orderId, 'the order number')
    const weight = numberOf(v.weight, 'Weight', { min: 0.1, max: 30000, whole: false })
    const P = 'Partner portal'
    const used = (dbTable(r.s, ORA, 'BRIGHTMART.SHIPMENTS')?.rows ?? []).map((x) => x.SHIPMENT_ID)
    const id = Math.max(500100, ...used) + 1
    const ok = r.write({ from: P, to: 'Oracle', what: 'Insert the shipment', app: 'shipments-prc-api', system: 'oracle', product: 'Databases' }, (s) => ({ state: sql(s, ORA, `INSERT INTO BRIGHTMART.SHIPMENTS (SHIPMENT_ID, ORDER_ID, CARRIER_ID, STATUS, CREATED_AT, WEIGHT_KG) VALUES (${id}, ${q(orderId)}, ${q(v.carrier)}, 'BOOKED', SYSDATE, ${weight})`), text: `BRIGHTMART.SHIPMENTS ${id}: ${orderId}, ${v.carrier}, BOOKED` }))
    if (!ok) return ''
    r.write({ from: 'shipments-prc-api', to: 'ActiveMQ', what: 'Send the loading task to the warehouse', app: 'shipments-prc-api', system: 'activemq', product: 'ActiveMQ' }, (s) => ({ state: jms(s, 'WAREHOUSE.TASKS', { task: 'LOAD', shipment: id, order: orderId, weight }), text: `${AMQ} queue WAREHOUSE.TASKS: load shipment ${id}` }))
    return `Collection booked as shipment ${id}.`
  }),

  op('stock-file', 'Supplier portal', 'Upload a stock file', 'The supplier drops its stock list on SFTP and Brightmart loads it.', [f('sku', 'Product', 'select', 'H-100', SKUS), f('available', 'Units available', 'number', 240), f('warehouse', 'Supplier warehouse', 'text', 'DUB-1')], (r, v) => {
    const available = numberOf(v.available, 'Units available')
    const warehouse = textOf(v.warehouse, 'the warehouse').toUpperCase().slice(0, 8)
    const P = 'Supplier portal'
    const path = `/in/stock-${compact(r.s.clock)}.csv`
    const content = csv([['sku', 'warehouse', 'available'], [v.sku, warehouse, available]])
    const ok = r.write({ from: P, to: 'SFTP', what: 'Upload the stock file', app: 'stock-file-poll', needs: false, system: 'sftp', product: 'SFTP and FTP' }, (s) => ({ state: file(s, 'sftp.brightmart.lab', path, content), text: `sftp.brightmart.lab${path}` }))
    if (!ok) return ''
    r.write({ from: 'stock-file-poll', to: 'SQL Server', what: 'Read the file and load the stock line', app: 'stock-file-poll', system: 'sql', product: 'Databases' }, (s) => {
      const there = dbTable(s, SQL, 'dbo.stock').rows.some((x) => x.sku === v.sku)
      const next = sql(s, SQL, there ? `UPDATE dbo.stock SET qty = ${available}, warehouse = ${q(warehouse)} WHERE sku = ${q(v.sku)}` : `INSERT INTO dbo.stock (sku, warehouse, qty, reserved) VALUES (${q(v.sku)}, ${q(warehouse)}, ${available}, 0)`)
      return { state: next, text: `dbo.stock: ${v.sku} ${warehouse} qty = ${available}` }
    })
    return `Stock file uploaded: ${v.sku}, ${available} units.`
  }),
]

// with the order confirmation, the shipping notice and the invoice with its three-way match (brightmart-inbound.js).
// Joined on first use: brightmart-inbound.js imports this module through brightmart-control.js, so at load time its
// list may not exist yet.
let allOperations = null
export const operations = () => (allOperations ??= [...OWN_OPERATIONS, ...INBOUND_OPERATIONS])
export const operationOf = (id) => operations().find((x) => x.id === id)
export const APPS = ['Store tablet', 'Back office', 'Partner portal', 'Supplier portal']
