// The business events of Brightmart and every system that hears about each one. A business action (an order placed, a
// parcel shipped, a price changed, a colleague hired) is published once on the event backbone, the Kafka cluster
// brightmart-events, and each subscribing system gets its own copy through its own integration app: a consumer group per
// subscriber, or a subscription of the Azure Service Bus topic retail-events for the store systems. Each copy is
// written with the state functions of the system, so it shows on that system's own console screen (VA03, Object
// Manager, SQL query, Snowsight, Blob containers, SFTP folders, Partner Manager tracking, Splunk search, and so on).
//
// How the pattern follows real retail estates (see the report of the change for the sources): one canonical event per
// business fact on a domain topic, keyed by the business id so one order stays in order; ERP postings (outbound
// delivery, goods issue 601, billing document, accounting document; returns with 651 and a credit memo; goods receipt
// 101, scrapping 551, receipt without PO 501, inventory differences 701 and 702; condition records PR00), CRM
// activities, the reporting database and the warehouse of data fed like change data capture, a raw archive of every
// event, EDI to carriers and suppliers (856, 850), files for the store tills, security and audit events for the SIEM,
// and an incident when a subscriber stops taking its messages.
//
// Failure is the realistic kind. A consumer app that is stopped takes nothing: the message waits, the lag of its
// group grows, nothing is retried and nothing is dead-lettered. A consumer that runs while its system is down takes
// the message, fails and tries again each lab minute; after the maximum delivery count (10, the Service Bus default and
// the 10 attempts of Spring Kafka's DefaultErrorHandler) the message goes to the dead-letter queue (Service Bus) or the
// dead-letter topic <topic>.dlt (Kafka), and ServiceNow gets an incident. eventsTick, called from advance() of
// platform.js every lab minute, delivers what can be delivered now. A Kafka cluster that is down keeps the event in
// the outbox of the source app until it is back.
//
// Pure apart from the draft that eventsTick changes in place. It imports only the import-free system modules, so
// platform.js can import it without a cycle.
//
// State: state.eventBus = { seq, events: [event], incidents: { key: number } }
//   event = { id, type, title, t, cid, source: { system, app }, topic, key, partition, offset, produced, payload, refs,
//             copies: [copy] }
//   copy  = { sub, system, name, app, via, status, attempts, record: { id, text }, error, since, at, byLab, note }
//   status: origin (written by the source system itself) | sync (written by the API call that made the event) |
//           delivered | waiting (the consumer is not running, or the event waits in the outbox) | retrying | dead
import { deepClone } from './clone.js'
import { createTopic, endOf, kafkaCtx, startOf } from './platform-kafka.js'
import { dbDraft, runSqlIn, serverOf, tablesOf, upgradeDatabases } from './platform-db.js'
import { fillSnowflake, script, asUser } from './platform-snowflake.js'
import { addContainer, putFileIn } from './platform-systems.js'
import { fillSap } from './platform-sap.js'
import { BRIGHTMART_CUSTOMERS, ensureOrgs } from './platform-salesforce.js'
import { addIncident, addUser, ciId, fillServicenow, groupId, userOf } from './platform-servicenow.js'
import { fill as fillObservability, defaultObservability, loggingOf } from './platform-observability.js'
import { explorerSend, newEntity, upgradeServiceBus } from './platform-servicebus.js'
import { b2bCtx, KESTREL, KESTREL_856 } from './platform-b2b.js'
import { fillAws, sendFromConsole, uploadObject } from './platform-aws.js'
import { fillMsgraph, newRow } from './platform-msgraph.js'
import { webSend } from './platform-mailserver.js'
import { membersIn, orderMail } from './platform-shop.js'
import { SYSTEMS as LANDSCAPE } from './landscape-model.js'
import { ENTERPRISE_BACKENDS } from './platform-enterprise-packages.js'

export const ENV = 'Sandbox' // the environment of the Brightmart apps (SHOP_ENV of brightmart-shop.js)
export const CLUSTER = 'brightmart-events'
export const NAMESPACE = 'brightmart-bus'
export const SB_TOPIC = 'retail-events'
export const MAX_ATTEMPTS = 10
export const LAG_ALERT_MS = 30 * 60000 // the lag alert of the monitoring opens an incident after 30 minutes
const MINUTE = 60000
// Retention, so a saved console stays small with the background activity of brightmart-traffic.js. The figures are
// lab-made, the policies are the usual ones: the newest events of each topic, a size limit on the Kafka partitions, a
// lifecycle rule on the archive container, a purge of old rows. What belongs to the learner (customer C-7) is kept
// longer, so the events, tasks and rows of the learner's recent orders are still there.
const LEARNER = 'C-7'
const BUS_PER_TOPIC = 25 // finished events of other customers, per topic
const BUS_LEARNER = 60 // events of the learner's own customer
const BUS_MAX = 300 // hard limit, events still being delivered included
const TOPIC_BYTES = 32768 // retention.bytes of the Brightmart topics, per partition (about 45 order events)
const ARCHIVE_KEEP = 150 // blobs of the event archive
const TASKS_PER_ACCOUNT = 30
const SF_ORDERS = 200
const DW_ROWS = 300 // rows per Snowflake fact table
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
const BASE = Date.UTC(2026, 10, 2) // the epoch of the lab clock (platform.js)
const SQL = 'brightmart-sql'
const ORA = 'brightmart-ora'
const SFTP = 'sftp.brightmart.lab'
const STORAGE = 'brightmartstore'
const ARCHIVE = 'event-archive'
const DW = 'BRIGHTMART_DW.EVENTS'
const MAILS = { 'C-7': 'mara.quinn@mail.example' }
const NAMES = { 'C-7': 'Mara Quinn' }
// a customer as Salesforce knows it (the Account with the Brightmart customer ID and the e-mail of its Contact), so every
// customer of the shop gets their own mails and documents; the seeded retail customers when the org has no record
function customerOf(s, id) {
  const org = s.salesforce?.orgs?.[ENV]
  const acc = org?.records?.Account?.find((a) => a.Brightmart_Customer_Id__c === id)
  const email = acc ? org.records.Contact?.find((c) => c.AccountId === acc.Id)?.Email : null
  const seed = BRIGHTMART_CUSTOMERS.find((c) => c[1] === id)
  return { name: acc?.Name || seed?.[0] || NAMES[id] || null, email: email || seed?.[5] || MAILS[id] || null }
}

// ---------- small helpers ----------

const pad = (n, w = 2) => String(n).padStart(w, '0')
export const stampOf = (t) => new Date(BASE + (t ?? 0)).toISOString().replace('T', ' ').slice(0, 19)
const isoOf = (t) => new Date(BASE + (t ?? 0)).toISOString()
const dayOf = (t) => stampOf(t).slice(0, 10)
const compact = (t) => stampOf(t).replace(/\D/g, '')
const q = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`)
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const money = (n) => `EUR ${num(n).toFixed(2)}`
const hex = (text) => {
  let h = 2166136261
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}
const keep = (list, item, max) => {
  list.push(item)
  if (list.length > max) list.splice(0, list.length - max)
}
// removes the oldest items (the list is oldest first) that are not protected until at most max are left, in place
const trimOldest = (list, max, kept = () => false) => {
  let over = list.length - max
  if (over <= 0) return
  const drop = new Set()
  for (const x of list) {
    if (over <= 0) break
    if (kept(x)) continue
    drop.add(x)
    over -= 1
  }
  if (drop.size) list.splice(0, list.length, ...list.filter((x) => !drop.has(x)))
}
// replaces the parts of the draft with those of a state that a pure system action returned. The bus stays the object
// the caller holds: the system actions never change it, and the copies being delivered live in it.
const swap = (s, next) => {
  if (!next || next === s) return s
  const bus = s.eventBus
  Object.assign(s, next)
  if (bus) s.eventBus = bus
  return s
}
const fail = (message) => {
  throw new Error(message)
}
const appNamed = (s, name) => (s.apps ?? []).find((a) => a.name === name && a.env === ENV)
// the replica name Runtime Manager shows (replicaName of platform.js, which this module cannot import)
const podOf = (app) => `${app.name.slice(0, 18)}-${(app.name.length * 7919 + (app.podConfig ?? app.config ?? 1) * 31).toString(16).slice(0, 5)}-x2k9p`

// ---------- the catalogue ----------

export const TOPICS = {
  orders: 'brightmart.orders.v1',
  payments: 'brightmart.payments.v1',
  inventory: 'brightmart.inventory.v1',
  purchasing: 'brightmart.purchasing.v1',
  catalog: 'brightmart.catalog.v1',
  customers: 'brightmart.customers.v1',
  hr: 'brightmart.hr.v1',
  security: 'brightmart.security.v1',
}
const atStore = (p) => p.fulfilment === 'pickup' || p.fulfilment === 'curbside'
const byCarrier = (p) => !atStore(p)

// The subscribers: the system, the consumer group (or Service Bus subscription), and the integration apps that do the
// work, the first one deployed in the environment wins. With none deployed the lab writes the copy in their place.
export const SUBSCRIBERS = {
  sap: { system: 'sap', name: 'SAP S/4HANA postings', group: 'sap-postings', apps: ['sap-orders-sys-api', 'inventory-sys-api'], backend: 'erp' },
  crm: { system: 'salesforce', name: 'Salesforce activities and records', group: 'crm-activity-sync', apps: ['loyalty-crm-sys-api', 'customers-sys-api'], backend: 'crm' },
  reporting: { system: 'sql', name: 'Reporting database (CDC sink)', group: 'reporting-cdc-sink', apps: ['order-history-sys-api', 'orders-nightly-load'], backend: 'posdb' },
  dw: { system: 'snowflake', name: 'Snowflake data warehouse', group: 'snowflake-sink', apps: ['stock-dw-sys-api', 'orders-nightly-load'], backend: 'planning' },
  archive: { system: 'azblob', name: 'Raw event archive (Blob)', group: 'event-archive', apps: ['customer-export-sys-api', 'customer-export'] },
  store: { system: 'servicebus', name: 'Store fulfilment (Service Bus)', via: 'servicebus', group: 'store-fulfilment', apps: ['store-pickup-sys-api', 'store-ops-prc-api'], backend: 'posdb' },
  edi: { system: 'b2b', name: 'EDI to carriers and suppliers', group: 'edi-outbound', apps: ['edi-sys-api'], backend: 'edi' },
  pos: { system: 'sftp', name: 'Till and shelf-label files (SFTP)', group: 'pos-file-export', apps: ['stock-files-sys-api', 'stock-file-poll'] },
  carrier: { system: 'oracle', name: 'Carrier shipments (Oracle)', group: 'carrier-tracking-sink', apps: ['carrier-events-sys-api', 'carriers-sys-api'], backend: 'carriers' },
  pod: { system: 'aws', name: 'Proof of delivery (S3 and SQS)', group: 'pod-archive', apps: ['pod-aws-sys-api', 'shipments-prc-api'] },
  dataverse: { system: 'dynamics', name: 'Dynamics 365 contacts', group: 'dataverse-sync', apps: ['dynamics-customers-sys-api', 'customers-sys-api'] },
  notify: { system: 'mail', name: 'Customer notifications (mail)', group: 'customer-notifications', apps: ['order-mail-sys-api', 'notifications-sys-api'], backend: 'notify' },
  itsm: { system: 'servicenow', name: 'ServiceNow provisioning', group: 'itsm-provisioning', apps: ['servicenow-incidents-sys-api', 'store-ops-prc-api'] },
  siem: { system: 'splunk', name: 'Splunk SIEM (audit and security)', group: 'siem-forwarder', apps: [] },
}
for (const [id, x] of Object.entries(SUBSCRIBERS)) x.id = id

// The events. subs: the subscribers; a name ending in ! is written by the source system itself at the moment of the
// event (an SAP goods movement is the posting, not a copy of it). when: subscribers that only some events of the type
// reach (a Service Bus subscription filter, a carrier-only feed).
const ORDER_SUBS = ['crm', 'reporting', 'dw', 'archive']
export const EVENTS = {
  'order.placed': { title: 'Order placed', topic: TOPICS.orders, key: 'orderId', source: 'orders-prc-api', subs: [...ORDER_SUBS, 'store'] },
  'order.held': { title: 'Order held', topic: TOPICS.orders, key: 'orderId', source: 'orders-sys-api', subs: ['crm', 'reporting', 'archive', 'store'] },
  'order.released': { title: 'Order released', topic: TOPICS.orders, key: 'orderId', source: 'orders-sys-api', subs: ['crm', 'reporting', 'archive', 'store'] },
  'order.picked': { title: 'Order picked', topic: TOPICS.orders, key: 'orderId', source: 'warehouse-sys-api', subs: ['reporting', 'dw', 'archive'] },
  'order.packed': { title: 'Order packed', topic: TOPICS.orders, key: 'orderId', source: 'warehouse-sys-api', subs: ['reporting', 'archive'] },
  'order.shipped': { title: 'Order shipped', topic: TOPICS.orders, key: 'orderId', source: 'shipments-prc-api', subs: ['sap', ...ORDER_SUBS, 'edi', 'carrier', 'notify'] },
  'order.ready': { title: 'Ready for pickup', topic: TOPICS.orders, key: 'orderId', source: 'warehouse-sys-api', subs: ['crm', 'reporting', 'archive', 'store', 'notify'] },
  'order.delivered': { title: 'Order delivered', topic: TOPICS.orders, key: 'orderId', source: 'shipments-prc-api', subs: [...ORDER_SUBS, 'carrier', 'pod', 'notify'] },
  // the carrier could not deliver (nobody in): the customer is told, the order stays in transit for the next attempt
  'order.delivery-failed': { title: 'Delivery attempt failed', topic: TOPICS.orders, key: 'orderId', source: 'carriers-sys-api', subs: [...ORDER_SUBS, 'carrier', 'notify'] },
  'order.collected': { title: 'Order collected', topic: TOPICS.orders, key: 'orderId', source: 'store-ops-prc-api', subs: ['sap', ...ORDER_SUBS, 'store', 'notify'] },
  'order.cancelled': { title: 'Order cancelled', topic: TOPICS.orders, key: 'orderId', source: 'orders-prc-api', subs: [...ORDER_SUBS, 'store', 'notify'] },
  'order.returned': { title: 'Order returned', topic: TOPICS.orders, key: 'orderId', source: 'returns-prc-api', subs: ['sap', ...ORDER_SUBS, 'carrier', 'notify'] },
  'payment.captured': { title: 'Payment captured', topic: TOPICS.payments, key: 'orderId', source: 'payments-sys-api', subs: ['sap', 'reporting', 'dw', 'archive'] },
  'payment.declined': { title: 'Payment declined', topic: TOPICS.payments, key: 'orderId', source: 'payments-sys-api', subs: ['crm', 'reporting', 'dw', 'archive', 'siem'] },
  'payment.refunded': { title: 'Payment refunded', topic: TOPICS.payments, key: 'orderId', source: 'payments-sys-api', subs: ['sap', 'crm', 'reporting', 'dw', 'archive', 'siem', 'notify'] },
  // an order cancelled before the capture: no money was taken, so no refund document in SAP and no refund mail
  'payment.voided': { title: 'Payment authorisation voided', topic: TOPICS.payments, key: 'orderId', source: 'payments-sys-api', subs: ['crm', 'reporting', 'dw', 'archive', 'siem'] },
  'stock.adjusted': { title: 'Stock adjusted', topic: TOPICS.inventory, key: 'sku', source: 'inventory-sys-api', subs: ['sap!', 'reporting', 'dw', 'archive', 'siem'] },
  'stock.counted': { title: 'Stock counted', topic: TOPICS.inventory, key: 'sku', source: 'warehouse-sys-api', subs: ['sap!', 'reporting', 'dw', 'archive'] },
  'stock.received': { title: 'Goods received', topic: TOPICS.inventory, key: 'sku', source: 'warehouse-sys-api', subs: ['sap!', 'reporting', 'dw', 'archive'] },
  'purchase-order.created': { title: 'Purchase order created', topic: TOPICS.purchasing, key: 'poId', source: 'purchasing-prc-api', subs: ['sap!', 'edi', 'reporting', 'dw', 'archive'] },
  // the inbound supply chain (brightmart-inbound.js): SAP writes each document itself, the event announces it
  'purchase-order.confirmed': { title: 'Purchase order confirmed', topic: TOPICS.purchasing, key: 'poId', source: 'purchasing-prc-api', subs: ['sap!', 'reporting', 'dw', 'archive'] },
  'asn.received': { title: 'Shipping notice received', topic: TOPICS.purchasing, key: 'poId', source: 'purchasing-prc-api', subs: ['sap!', 'reporting', 'dw', 'archive'] },
  'purchase-order.received': { title: 'Purchase order received in full', topic: TOPICS.purchasing, key: 'poId', source: 'warehouse-sys-api', subs: ['sap!', 'reporting', 'dw', 'archive'] },
  'invoice.received': { title: 'Supplier invoice received', topic: TOPICS.purchasing, key: 'poId', source: 'purchasing-prc-api', subs: ['reporting', 'dw', 'archive'] },
  'invoice.matched': { title: 'Supplier invoice matched', topic: TOPICS.purchasing, key: 'poId', source: 'purchasing-prc-api', subs: ['sap!', 'reporting', 'dw', 'archive'] },
  'invoice.blocked': { title: 'Supplier invoice blocked for payment', topic: TOPICS.purchasing, key: 'poId', source: 'purchasing-prc-api', subs: ['sap!', 'reporting', 'dw', 'archive', 'siem'] },
  // returns to suppliers (brightmart-supplier-returns.js): SAP posts each step itself
  'stock.blocked': { title: 'Stock moved to blocked stock', topic: TOPICS.inventory, key: 'sku', source: 'warehouse-sys-api', subs: ['sap!', 'reporting', 'dw', 'archive', 'siem'] },
  'supplier-return.posted': { title: 'Goods returned to the supplier', topic: TOPICS.purchasing, key: 'poId', source: 'warehouse-sys-api', subs: ['sap!', 'reporting', 'dw', 'archive'] },
  'supplier-return.acknowledged': { title: 'Return acknowledged by the supplier', topic: TOPICS.purchasing, key: 'poId', source: 'purchasing-prc-api', subs: ['sap!', 'reporting', 'dw', 'archive'] },
  'supplier-return.credited': { title: 'Supplier credit memo posted', topic: TOPICS.purchasing, key: 'poId', source: 'purchasing-prc-api', subs: ['sap!', 'reporting', 'dw', 'archive'] },
  'price.changed': { title: 'Price changed', topic: TOPICS.catalog, key: 'sku', source: 'prices-sys-api', subs: ['sap', 'pos', 'dw', 'archive', 'siem'] },
  'promotion.changed': { title: 'Promotion changed', topic: TOPICS.catalog, key: 'code', source: 'promotions-sys-api', subs: ['pos', 'dw', 'archive'] },
  'product.published': { title: 'Product published', topic: TOPICS.catalog, key: 'sku', source: 'products-sys-api', subs: ['sap', 'pos', 'dw', 'archive'] },
  'customer.created': { title: 'Customer created', topic: TOPICS.customers, key: 'customerId', source: 'customers-sys-api', subs: ['crm', 'dataverse', 'reporting', 'dw', 'archive'] },
  'customer.updated': { title: 'Customer updated', topic: TOPICS.customers, key: 'customerId', source: 'customers-sys-api', subs: ['crm', 'dataverse', 'reporting', 'dw', 'archive', 'siem'] },
  'loyalty.points-adjusted': { title: 'Loyalty points adjusted', topic: TOPICS.customers, key: 'customerId', source: 'loyalty-sys-api', subs: ['crm', 'reporting', 'dw', 'archive', 'notify'] },
  // a customer mail the mail server did not take during the call: it left the outbox of notifications-sys-api and is sent
  // from here (see drainMailOutbox)
  'notification.queued': { title: 'Customer mail queued', topic: TOPICS.customers, key: 'customerId', source: 'notifications-sys-api', subs: ['notify'] },
  'employee.hired': { title: 'Employee hired', topic: TOPICS.hr, key: 'employeeId', source: 'employees-sys-api', subs: ['itsm', 'archive', 'siem'] },
  'signin.failed': { title: 'Sign-in failed', topic: TOPICS.security, key: 'user', source: 'web-shop-exp-api', subs: ['siem', 'archive'] },
  // a staff account created, changed or disabled because of Workday (brightmart-staff.js): the SIEM keeps who may sign in
  'staff.access-changed': { title: 'Staff access changed', topic: TOPICS.security, key: 'user', source: 'hr-identity-sync', subs: ['siem', 'archive'] },
}
// subscribers that only some events of a type reach
const WHEN = {
  store: (ev) => atStore(ev.payload),
  edi: (ev) => (ev.type === 'order.shipped' ? byCarrier(ev.payload) : !ev.payload.ediSent),
  carrier: (ev) => byCarrier(ev.payload),
  pod: (ev) => byCarrier(ev.payload),
  // a cancellation or a return mails through the bus only when notifications-sys-api could not send it during the call;
  // a refund mails when the provider made it by itself, or when its mail is still owed (a late refund, a lost mail)
  // The shipped and ready mails go from the bus when the warehouse or the carrier moved the order ("After the order"
  // sends them itself); a collection mails for a pickup order, not for a sale at the till (the same event type).
  notify: (ev) => (['order.cancelled', 'order.returned', 'order.shipped', 'order.ready'].includes(ev.type) ? Boolean(ev.payload.mailPending) : ev.type === 'order.collected' ? atStore(ev.payload) : ev.type !== 'payment.refunded' || ev.payload.source === 'psp' || Boolean(ev.payload.mailPending)),
  sap: (ev) => (ev.type.startsWith('stock.') || ev.topic === TOPICS.purchasing ? true : ev.type === 'price.changed' || ev.type === 'product.published' || Boolean(ev.payload.salesOrder) || ev.type.startsWith('payment.')),
}

export const eventTypes = () => Object.keys(EVENTS)
export const subscribersOf = (type) => (EVENTS[type]?.subs ?? []).map((x) => ({ id: x.replace('!', ''), origin: x.endsWith('!'), ...SUBSCRIBERS[x.replace('!', '')] }))
export const systemName = (system) => LANDSCAPE[system]?.name ?? system
export const productOfSystem = (system) => LANDSCAPE[system]?.product ?? system

// ---------- the state ----------

const busOf = (s) => (s.eventBus ??= { seq: 0, events: [], incidents: {} })
const refsOf = (p) => ({
  orderId: p.orderId ?? null,
  skus: [...new Set([p.sku, ...(p.items ?? []).map((i) => i.sku)].filter(Boolean))],
  customerId: p.customerId ?? null,
  poId: p.poId ?? null,
  paymentId: p.paymentId ?? null,
  employeeId: p.employeeId ?? null,
})

// the integration app of a subscriber in this environment: { name, app } or null when none is deployed
function consumerOf(s, sub) {
  for (const name of sub.apps ?? []) {
    const app = appNamed(s, name)
    if (app) return { name, app }
  }
  return null
}
// why the system of a subscriber cannot take a copy now, or null
function systemDown(s, sub) {
  if (sub.backend && s.backends?.[sub.backend]?.up === false) return `${ENTERPRISE_BACKENDS[sub.backend]?.name ?? systemName(sub.system)} does not answer: Connection refused`
  const db = (name) => s.databases?.servers?.[name]
  switch (sub.system) {
    case 'sql':
      return db(SQL)?.up === false ? `SQL Server ${SQL} is down: Connection refused` : !s.databases ? 'There is no SQL Server' : null
    case 'oracle':
      return db(ORA)?.up === false ? `Oracle ${ORA} is down: ORA-12541: TNS:no listener` : !s.databases ? 'There is no Oracle database' : null
    case 'snowflake':
      return s.snowflake ? null : 'There is no Snowflake account'
    case 'azblob':
      return s.systems?.storage?.[STORAGE] ? (s.systems.storage[STORAGE].up === false ? `Storage account ${STORAGE} is unavailable` : null) : 'There is no storage account'
    case 'sftp':
      return s.systems?.servers?.[SFTP] ? (s.systems.servers[SFTP].up === false ? `${SFTP} refused the connection` : null) : 'There is no SFTP server'
    case 'servicebus':
      return s.serviceBus ? null : 'There is no Service Bus namespace'
    case 'mail':
      return !s.mailServer ? 'There is no mail server' : s.mailServer.up === false ? 'The mail server is down: Connection refused' : null
    case 'splunk': {
      const sp = s.observability?.splunk
      return sp?.up === false ? 'Splunk HEC does not answer' : null
    }
    case 'b2b':
      return s.b2b ? null : 'There is no Partner Manager'
    case 'aws':
      return s.aws ? null : 'There is no AWS account'
    case 'dynamics':
      return s.msgraph ? null : 'There is no Dataverse environment'
    case 'servicenow':
      return s.servicenow ? null : 'There is no ServiceNow instance'
    case 'salesforce':
      return s.salesforce ? null : 'There is no Salesforce org'
    case 'sap':
      return s.sap ? null : 'There is no SAP system'
    default:
      return null
  }
}

// ---------- logs: Runtime Manager and the Splunk copy ----------

function splunkOf(s) {
  s.observability ??= defaultObservability(s.clock)
  return fillObservability(s.observability).splunk
}
function logLine(s, name, level, text, cid) {
  const app = name && appNamed(s, name)
  if (!app) return
  app.logs ??= []
  app.logs.push({ t: s.clock, level, text: `event:${cid} ${text}`, logger: LOGGER, config: app.config, pod: podOf(app) })
  if (app.logs.length > 120) app.logs.splice(0, app.logs.length - 120)
  // the forwarder of the lab sends the line to Splunk; an app with its own log4j2.xml forwards by itself
  if (!loggingOf(app).custom) {
    const sp = splunkOf(s)
    if (sp.up === false) return
    keep(sp.events, { _time: s.clock, index: 'mule', sourcetype: 'mule:app', source: 'http:mule-apps', host: name, app: name, env: ENV, level, loggerName: LOGGER, message: text.slice(0, 300), correlationId: cid }, 250)
  }
}

// ---------- Kafka: the backbone ----------

function ensureTopic(s, topic, partitions = 3) {
  const c = s.kafka?.clusters?.[CLUSTER]
  if (!c) return false
  if (c.topics[topic]) return true
  const up = c.brokers.filter((b) => b.up).length
  const r = createTopic(s, CLUSTER, { name: topic, partitions, replicationFactor: Math.max(1, Math.min(3, up)), config: { 'min.insync.replicas': '1', 'retention.bytes': String(TOPIC_BYTES) } })
  swap(s, r.state)
  return Boolean(s.kafka.clusters[CLUSTER].topics[topic])
}
// produces the event; sets partition and offset, or returns the reason it could not
function produce(s, ev) {
  const c = s.kafka?.clusters?.[CLUSTER]
  if (!c) return `There is no Kafka cluster ${CLUSTER}`
  if (!c.brokers.some((b) => b.up)) return `Kafka ${CLUSTER}: no broker is up, the producer cannot reach the cluster`
  if (!ensureTopic(s, ev.topic)) return `Kafka ${CLUSTER}: the topic ${ev.topic} could not be created`
  const r = kafkaCtx(s, null).produce(CLUSTER, ev.topic, { key: ev.key, value: JSON.stringify({ eventId: ev.id, type: ev.type, occurredAt: isoOf(ev.t), correlationId: ev.cid, source: ev.source.app, data: ev.payload }), headers: { 'ce-type': `com.brightmart.${ev.type}`, 'ce-id': ev.id, 'ce-source': ev.source.app, 'x-correlation-id': ev.cid, 'content-type': 'application/json' } })
  if (!r.ok) return r.error ?? r.text ?? 'The broker refused the record'
  ev.partition = r.partition
  ev.offset = r.offset
  ev.produced = true
  return null
}
// The committed offset of a subscriber's group: the first record it has not finished, or the end of the partition.
function commit(s, ev, sub) {
  const c = s.kafka?.clusters?.[CLUSTER]
  const t = c?.topics?.[ev.topic]
  if (!t || ev.partition === undefined || ev.partition === null) return
  const g = (c.groups[sub.group] ??= { members: [], offsets: {}, positions: {}, topics: [], state: 'Empty', generation: 0, history: [] })
  if (!g.topics.includes(ev.topic)) g.topics.push(ev.topic)
  g.offsets[ev.topic] ??= {}
  for (const p of t.partitions) {
    const open = busOf(s)
      .events.filter((e) => e.topic === ev.topic && e.partition === p.id && e.produced)
      .filter((e) => e.copies.some((x) => x.sub === sub.id && x.via === 'kafka' && (x.status === 'waiting' || x.status === 'retrying')))
      .map((e) => e.offset)
    g.offsets[ev.topic][p.id] = open.length ? Math.min(...open) : endOf(p)
  }
}
// retention.bytes deletes the oldest records of a partition whether or not a group has read them. A copy still waiting
// for its consumer whose record is gone can never be consumed: it is lost, as in real Kafka (the consumer gets
// OffsetOutOfRange and resets), and the committed offset of its group moves on. Changes the draft.
function loseTrimmed(s) {
  const topics = s.kafka?.clusters?.[CLUSTER]?.topics
  if (!topics) return
  const lost = {} // per subscriber and topic: { n, app, parts: { [partition]: { from, to } } }
  for (const ev of busOf(s).events) {
    if (!ev.produced || ev.partition === null || ev.partition === undefined) continue
    const p = topics[ev.topic]?.partitions?.[ev.partition]
    if (!p || ev.offset >= startOf(p)) continue
    for (const c of ev.copies) {
      if (c.via !== 'kafka' || !isOpen(c)) continue
      const app = c.app ?? SUBSCRIBERS[c.sub].group
      Object.assign(c, { status: 'lost', at: s.clock, error: `Lost: retention.bytes of ${ev.topic} deleted partition ${ev.partition} offset ${ev.offset} before ${app} read it (the log now starts at offset ${startOf(p)}). The consumer will never see it.` })
      logLine(s, c.app, 'ERROR', `${ev.type} ${ev.key}: ${c.error}`, ev.cid)
      commit(s, ev, SUBSCRIBERS[c.sub])
      lost[c.sub] ??= []
      lost[c.sub].push({ topic: ev.topic, partition: ev.partition, offset: ev.offset, app })
    }
  }
  // The lag incident of the subscriber says so, never "caught up": one work note with the running total of what this
  // incident lost, kept up to date; resolved with it once nothing waits, else kept open In Progress.
  const bus = busOf(s)
  for (const [id, list] of Object.entries(lost)) {
    const key = `lag:${id}`
    // data loss always has an incident: the lag incident when one is open, else one opened under the same key, so a
    // later lag alert of the subscriber finds it open and does not raise a second
    const sub = SUBSCRIBERS[id]
    const dataLoss = (t, topic) => `Data loss: ${t.n} message(s) of ${topic} deleted by retention before ${t.app} read them`
    let rec = openIncident(s, key)
    if (!rec) raise(s, key, { short_description: dataLoss({ n: list.length, app: list[0].app }, list[0].topic), description: `Consumer group ${sub.group} on ${list[0].topic} did not read its messages before retention.bytes deleted them.`, category: 'software', impact: '2', urgency: '2', correlation_id: key })
    rec = openIncident(s, key)
    if (!rec) continue
    bus.lost ??= {}
    if (bus.lost[id]?.incident !== rec.number) bus.lost[id] = { incident: rec.number, topics: {}, raised: rec.short_description.startsWith('Data loss:') }
    for (const x of list) {
      const t = (bus.lost[id].topics[x.topic] ??= { n: 0, app: x.app, parts: {} })
      const r = (t.parts[x.partition] ??= { from: x.offset, to: x.offset })
      Object.assign(r, { from: Math.min(r.from, x.offset), to: Math.max(r.to, x.offset) })
      t.n += 1
    }
    // the data-loss incident keeps its headline up to date with the running total
    if (bus.lost[id].raised) rec.short_description = Object.entries(bus.lost[id].topics).map(([topic, t]) => dataLoss(t, topic)).join('; ')
    const text = lossText(bus, id)
    const old = (rec.work_notes ?? []).find((n) => n.lost)
    if (old) Object.assign(old, { t: stampOf(s.clock), text })
    else rec.work_notes = [...(rec.work_notes ?? []), { t: stampOf(s.clock), by: 'integration.monitor', text, lost: true }]
    const still = bus.events.some((e) => e.copies.some((c) => c.sub === id && isOpen(c)))
    if (still) Object.assign(rec, { state: '2', sys_updated_on: stampOf(s.clock), sys_updated_by: 'integration.monitor' })
    else resolve(s, key, text)
  }
}
// what the lag incident of a subscriber lost to retention, or null
function lossText(bus, id) {
  const topics = Object.entries(bus.lost?.[id]?.topics ?? {})
  if (!topics.length) return null
  return topics
    .map(([topic, t]) => {
      const where = Object.entries(t.parts)
        .map(([p, r]) => `partition ${p} offsets ${r.from}-${r.to}`)
        .join(', ')
      return `${t.n} message(s) lost: retention.bytes of ${topic} deleted them before ${t.app} read them (${where}). Data loss: replay from the system of record.`
    })
    .join(' ')
}
function deadLetterKafka(s, ev, sub, error) {
  const dlt = `${ev.topic}.dlt`
  if (!ensureTopic(s, dlt, 1)) return null
  const r = kafkaCtx(s, null).produce(CLUSTER, dlt, { key: ev.key, value: JSON.stringify({ eventId: ev.id, type: ev.type, data: ev.payload }), headers: { 'kafka_dlt-original-topic': ev.topic, 'kafka_dlt-original-partition': String(ev.partition), 'kafka_dlt-original-offset': String(ev.offset), 'kafka_dlt-original-consumer-group': sub.group, 'kafka_dlt-exception-message': String(error).slice(0, 200), 'x-correlation-id': ev.cid } })
  return r.ok ? `${dlt} partition ${r.partition} offset ${r.offset}` : null
}

// ---------- Service Bus: the store systems ----------

// the namespace taken down on the Platform and systems page (platform-servicebus.js setNamespaceUp)
const sbDown = (s) => s.serviceBus?.namespaces?.[NAMESPACE]?.up === false
function sbSubscription(s, sub) {
  upgradeServiceBus(s)
  const ns = s.serviceBus?.namespaces?.[NAMESPACE]
  if (!ns) return null
  const now = s.clock ?? 0
  ns.topics[SB_TOPIC] ??= { ...newEntity(SB_TOPIC, {}, now), subscriptions: {} }
  const t = ns.topics[SB_TOPIC]
  t.subscriptions[sub.group] ??= { ...newEntity(sub.group, { maxDelivery: MAX_ATTEMPTS }, now), rules: [{ name: 'store-orders', sql: "fulfilment IN ('pickup', 'curbside')" }] }
  return { ns, sub: t.subscriptions[sub.group] }
}
function sbSend(s, ev, sub) {
  const x = sbSubscription(s, sub)
  if (!x) return 'There is no Service Bus namespace'
  const messageId = `${ev.id}-${sub.group}`
  if (x.sub.messages.some((m) => m.messageId === messageId)) return null
  x.ns.seq = (x.ns.seq ?? 0) + 1
  x.sub.messages.push({ seq: x.ns.seq, messageId, body: JSON.stringify({ eventId: ev.id, type: ev.type, data: ev.payload }), contentType: 'application/json', correlationId: ev.cid, sessionId: null, subject: ev.type, properties: { eventType: ev.type, fulfilment: ev.payload.fulfilment ?? '', orderId: ev.payload.orderId ?? '' }, enqueued: s.clock ?? 0, deliveryCount: 0, state: 'Active' })
  return null
}
function sbMessage(s, ev, sub) {
  const x = sbSubscription(s, sub)
  return x ? { ...x, m: x.sub.messages.find((m) => m.messageId === `${ev.id}-${sub.group}`) } : null
}

// ---------- the writers: one copy in one system ----------

// SAP: documents of the sales document flow, the material documents and condition records
function sapDoc(y, kind, ref, fields) {
  y.docSeq ??= {}
  y.docSeq[kind] ??= { delivery: 80001000, matdoc: 4900001000, billing: 90001000, fi: 100001000, returns: 60001000, credit: 91001000, cond: 1001, change: 5001 }[kind] ?? 1
  const number = pad((y.docSeq[kind] += 1), 10)
  const doc = { number, kind, ref, t: fields.t, ...fields }
  y.docs ??= []
  keep(y.docs, doc, 300)
  const order = ref && y.orders?.[ref]
  if (order) order.flow = [...(order.flow ?? []), { type: fields.type, doc: number, t: fields.t, text: fields.text ?? '' }]
  return doc
}
const linesOf = (p) => (p.items ?? []).map((i, n) => ({ posnr: pad((n + 1) * 10, 6), matnr: i.sku, qty: num(i.qty), price: num(i.price) }))
// The line items of the card clearing account 113100 (FBL3N): every card payment and refund posted, with its merchant
// reference, for the daily settlement of brightmart-settlement.js. Kept three weeks at most; the nightly housekeeping
// (brightmart-housekeeping.js) keeps only what the settlement may still need.
const CLEARING_DAYS = 21
function clearingItem(y, item) {
  y.clearing = [...(y.clearing ?? []).filter((x) => item.t - x.t < CLEARING_DAYS * 86400000), item].slice(-3000)
}
// The journal of the payment provider (Tidewater Pay): every capture, refund and void with its time, the money that
// moved for its settlement report (brightmart-settlement.js). A refund of a payment that was never captured moved no
// money (a short pick before the capture lowers the capture instead), so the provider has no line for it.
const PSP_EVENTS = { 'payment.captured': 'CAPTURE', 'payment.refunded': 'REFUND', 'payment.voided': 'VOID' }
const SHIPPED = ['IN_TRANSIT', 'DELIVERED', 'RETURNED']
function pspRecord(s, ev) {
  const type = PSP_EVENTS[ev.type]
  if (!type) return
  const p = ev.payload
  const psp = ((s.systemsOfRecord ??= {}).psp ??= {})
  const journal = (psp.journal ??= [])
  psp.journalSince ??= ev.t
  if (type === 'REFUND') {
    const order = (s.shop?.orders ?? []).find((o) => o.orderId === p.orderId)
    const captured = journal.some((x) => x.type === 'CAPTURE' && x.ref === p.orderId) || Boolean(psp.ops?.[p.paymentId]?.captured) || SHIPPED.includes(order?.status)
    if (!captured) return
  }
  psp.seq = (psp.seq ?? 0) + 1
  journal.push({ id: `TW${pad(psp.seq, 7)}`, type, day: dayOf(ev.t), t: ev.t, ref: p.orderId ?? null, paymentId: p.paymentId ?? null, refundId: p.refundId ?? null, amount: type === 'VOID' ? 0 : num(p.amount), channel: p.channel ?? 'web', cid: ev.cid })
  psp.journal = journal.filter((x) => ev.t - x.t < CLEARING_DAYS * 86400000).slice(-3000)
}
function writeSap(s, ev) {
  const y = (s.sap = fillSap(s.sap))
  const p = ev.payload
  const t = s.clock
  const so = p.salesOrder ?? null
  const by = 'MULE_RFC'
  const done = (docs, text) => ({ id: docs.map((d) => d.number).join(', '), text, place: { product: 'SAP', tcode: so ? 'VA03' : 'FB03' } })
  switch (ev.type) {
    case 'order.shipped':
    case 'order.collected': {
      const lines = linesOf(p)
      const lf = sapDoc(y, 'delivery', so, { type: 'Outbound delivery (LF)', t, by, items: lines, text: `Shipping point 1000, ${lines.length} item(s)` })
      const gi = sapDoc(y, 'matdoc', so, { type: 'Goods issue, movement type 601', t, by, mvt: '601', items: lines, delivery: lf.number, text: `Plant 1000, storage location 0001` })
      const f2 = sapDoc(y, 'billing', so, { type: 'Invoice (F2)', t, by, amount: num(p.total), text: money(p.total) })
      const fi = sapDoc(y, 'fi', so, { type: 'Accounting document (RV)', t, by, amount: num(p.total), billing: f2.number, text: `Customer 4711 debit ${money(p.total)}, revenue 800000 credit` })
      return done([lf, gi, f2, fi], `Sales order ${so ?? '-'}: delivery ${lf.number}, goods issue ${gi.number} (601), invoice ${f2.number}, accounting document ${fi.number}`)
    }
    case 'order.returned': {
      const lines = linesOf(p)
      const re = sapDoc(y, 'returns', so, { type: 'Returns order (RE)', t, by, items: lines, text: `Return ${p.returnId ?? ''}, reason ${p.reason ?? 'not needed'}` })
      const gr = sapDoc(y, 'matdoc', so, { type: 'Returns goods receipt, movement type 651', t, by, mvt: '651', items: lines, text: 'Into blocked returns stock' })
      const g2 = sapDoc(y, 'credit', so, { type: 'Credit memo (RE)', t, by, amount: num(p.total), text: money(p.total) })
      const fi = sapDoc(y, 'fi', so, { type: 'Accounting document (RV)', t, by, amount: num(p.total), text: `Customer 4711 credit ${money(p.total)}` })
      return done([re, gr, g2, fi], `Returns order ${re.number}, goods receipt ${gr.number} (651), credit memo ${g2.number}, accounting document ${fi.number}`)
    }
    case 'payment.captured': {
      const fi = sapDoc(y, 'fi', so, { type: 'Incoming payment (DZ)', t, by, amount: num(p.amount), text: `Card settlement ${p.paymentId ?? ''}: bank clearing 113100 debit, customer 4711 credit ${money(p.amount)}` })
      clearingItem(y, { doc: fi.number, type: 'CAPTURE', ref: p.orderId ?? null, paymentId: p.paymentId ?? null, amount: num(p.amount), t })
      return done([fi], `Accounting document ${fi.number}: incoming payment ${money(p.amount)}`)
    }
    case 'payment.refunded': {
      const fi = sapDoc(y, 'fi', so, { type: 'Outgoing payment (KZ)', t, by, amount: num(p.amount), text: `Refund ${p.refundId ?? ''} to the card: customer 4711 debit, bank clearing credit ${money(p.amount)}` })
      clearingItem(y, { doc: fi.number, type: 'REFUND', ref: p.orderId ?? null, paymentId: p.paymentId ?? null, refundId: p.refundId ?? null, amount: num(p.amount), t })
      return done([fi], `Accounting document ${fi.number}: refund ${money(p.amount)}`)
    }
    case 'price.changed': {
      const c = sapDoc(y, 'cond', null, { type: 'Condition record PR00 (VK11)', t, by, matnr: p.sku, amount: num(p.sale), text: `Material ${p.sku}, sales org 1000, ${money(p.sale)} valid from ${dayOf(t)}` })
      return { id: c.number, text: `Condition record ${c.number}: PR00 ${p.sku} = ${money(p.sale)}`, place: { product: 'SAP', tcode: 'VK13' } }
    }
    case 'product.published': {
      const m = y.materials[p.sku]
      if (m && p.fields?.name) m.text = String(p.fields.name).slice(0, 40)
      const c = sapDoc(y, 'change', null, { type: 'Material master change (MM02)', t, by, matnr: p.sku, text: `Fields ${Object.keys(p.fields ?? {}).join(', ') || 'none'}` })
      return { id: c.number, text: `Material ${p.sku} changed (MM02): ${Object.keys(p.fields ?? {}).join(', ') || 'no fields'}`, place: { product: 'SAP', tcode: 'MMBE' } }
    }
    default:
      return fail(`SAP has no posting for ${ev.type}`)
  }
}
// what SAP itself posted at the moment of the event (the event is the announcement of that posting)
function originSap(s, ev) {
  const y = (s.sap = fillSap(s.sap))
  const p = ev.payload
  const t = s.clock
  if (ev.type === 'purchase-order.created') {
    const po = y.pos?.[p.poId]
    return { id: p.poId, text: po ? `Purchase order ${p.poId}: ${p.qty} x ${p.sku}, vendor ${po.vendor || 'Northwind'}` : `Purchase order ${p.poId}: ${p.qty} x ${p.sku}`, place: { product: 'SAP', tcode: 'SE37' } }
  }
  if (ev.type === 'purchase-order.confirmed') return { id: p.poId, text: `Purchase order ${p.poId}: order confirmation ${p.status} (${(p.lines ?? []).map((l) => `${l.qty} x ${l.sku}`).join(', ')})`, place: { product: 'SAP', tcode: 'ME23N' } }
  if (ev.type === 'asn.received') return { id: p.asn, text: `Inbound delivery ${p.asn} for purchase order ${p.poId}, arrives ${p.eta}`, place: { product: 'SAP', tcode: 'VL33N' } }
  if (ev.type === 'purchase-order.received') return { id: p.poId, text: `Purchase order ${p.poId} received in full: delivery completed`, place: { product: 'SAP', tcode: 'ME23N' } }
  if (ev.type === 'invoice.matched' || ev.type === 'invoice.blocked') {
    const inv = y.invoices?.[p.doc]
    return { id: p.doc, text: `Invoice document ${p.doc} (${p.number}, ${money(p.amount)}) for ${p.poId}: ${ev.type === 'invoice.matched' ? (p.released ? 'payment block released (MRBR)' : 'posted, free for payment') : `payment block R, ${(inv?.reasons ?? p.reasons ?? []).join(', ')}`}`, place: { product: 'SAP', tcode: ev.type === 'invoice.blocked' || p.released ? 'MRBR' : 'MIR4' } }
  }
  if (ev.type === 'stock.blocked') return { id: p.doc, text: `Material document ${p.doc}: movement type 344, ${p.qty} x ${p.sku} to blocked stock`, place: { product: 'SAP', tcode: 'MB51' } }
  if (ev.type === 'supplier-return.posted') return { id: p.matDoc, text: `Return delivery ${p.doc} for ${p.poId}: material document ${p.matDoc}, movement type 122`, place: { product: 'SAP', tcode: 'MB51' } }
  if (ev.type === 'supplier-return.acknowledged') return { id: p.doc, text: `Return delivery ${p.doc} for ${p.poId} acknowledged by the supplier`, place: { product: 'SAP', tcode: 'ME23N' } }
  if (ev.type === 'supplier-return.credited') return { id: p.doc, text: `Credit memo ${p.doc} (${p.number}, ${money(p.amount)}) for return delivery ${p.returnId}`, place: { product: 'SAP', tcode: 'MIR4' } }
  const delta = num(p.delta)
  const mvt = ev.type === 'stock.received' ? (p.poId ? '101' : '501') : ev.type === 'stock.counted' ? (delta >= 0 ? '701' : '702') : delta >= 0 ? '501' : '551'
  const texts = { 101: 'Goods receipt for purchase order', 501: 'Receipt without purchase order', 551: 'Withdrawal for scrapping', 701: 'Inventory difference, gain', 702: 'Inventory difference, loss' }
  const doc = sapDoc(y, 'matdoc', null, { type: `${texts[mvt]}, movement type ${mvt}`, t, by: 'MULE_RFC', mvt, items: [{ posnr: '000001', matnr: p.sku, qty: Math.abs(delta) }], text: `${p.sku}, plant 1000, ${Math.abs(delta)} PC${p.poId ? `, PO ${p.poId}` : ''}${p.reason ? `, ${p.reason}` : ''}` })
  return { id: doc.number, text: `Material document ${doc.number}: movement type ${mvt}, ${delta > 0 ? '+' : ''}${delta} x ${p.sku}`, place: { product: 'SAP', tcode: 'MB51' } }
}

// Salesforce (the Sandbox org, the org the Sandbox apps use)
const SF_SYSTEM_FIELDS = ['Id', 'CreatedDate', 'LastModifiedDate', 'SystemModstamp']
function sfObjects(org) {
  const sys = (org.objects.Contact?.fields ?? []).filter((f) => SF_SYSTEM_FIELDS.includes(f.name))
  const fd = (name, label, type, extra = {}) => ({ name, label, type, ...extra })
  org.objects.Task ??= { label: 'Task', prefix: '00T', fields: [...sys, fd('Subject', 'Subject', 'string', { length: 255, required: true }), fd('Status', 'Status', 'picklist', { values: ['Not Started', 'In Progress', 'Completed'] }), fd('Priority', 'Priority', 'picklist', { values: ['High', 'Normal', 'Low'] }), fd('ActivityDate', 'Due Date', 'date'), fd('WhatId', 'Related To ID', 'reference', { to: 'Account' }), fd('Description', 'Comments', 'textarea'), fd('Brightmart_Event_Id__c', 'Brightmart Event Id', 'string', { length: 20, custom: true, externalId: true, unique: true })], rules: [] }
  org.objects.Case ??= { label: 'Case', prefix: '500', fields: [...sys, fd('CaseNumber', 'Case Number', 'autonumber', { readonly: true }), fd('Subject', 'Subject', 'string', { length: 255 }), fd('Status', 'Status', 'picklist', { values: ['New', 'Working', 'Closed'] }), fd('Origin', 'Case Origin', 'picklist', { values: ['Web', 'Phone', 'Store'] }), fd('Reason', 'Case Reason', 'string', { length: 80 }), fd('AccountId', 'Account ID', 'reference', { to: 'Account' }), fd('Description', 'Description', 'textarea')], rules: [] }
  org.records.Task ??= []
  org.records.Case ??= []
  // an org made before the Order status followed the life of the order gets its values (platform-salesforce.js)
  const status = org.objects.Order?.fields?.find((x) => x.name === 'Status')
  if (status?.values && !status.values.includes('Shipped')) status.values = [...new Set([...status.values, ...Object.values(SF_ORDER_STATUS)])]
}
// the Salesforce Order status of each step of the order; a late copy never moves the status back (SF_ORDER_RANK)
const SF_ORDER_STATUS = { 'order.shipped': 'Shipped', 'order.ready': 'Ready for Pickup', 'order.delivered': 'Delivered', 'order.collected': 'Collected', 'order.cancelled': 'Cancelled', 'order.returned': 'Returned' }
const SF_ORDER_RANK = { Draft: 0, Activated: 1, Shipped: 2, 'Ready for Pickup': 2, Delivered: 3, Collected: 3, Cancelled: 4, Returned: 4 }
function sfOrderStatus(org, ev, t) {
  const status = SF_ORDER_STATUS[ev.type]
  const order = status && org.records.Order?.find((o) => o.Brightmart_Order_Id__c === ev.payload.orderId)
  if (order && (SF_ORDER_RANK[order.Status] ?? 0) < SF_ORDER_RANK[status]) Object.assign(sfStamp(order, t), { Status: status })
}
const sfId = (org, type) => `${org.objects[type]?.prefix ?? '000'}${org.pod ?? 'Hu0'}${pad((org.seq = (org.seq ?? 100) + 1), 9)}AAA`
const sfStamp = (rec, t) => Object.assign(rec, { CreatedDate: rec.CreatedDate ?? isoOf(t), LastModifiedDate: isoOf(t), SystemModstamp: isoOf(t) })
const learnerAccount = (org) => org.records.Account.find((a) => a.Brightmart_Customer_Id__c === LEARNER)?.Id ?? null
function sfAccount(org, customerId, p, t) {
  let acc = org.records.Account.find((a) => a.Brightmart_Customer_Id__c === customerId)
  if (!acc) {
    acc = sfStamp({ Id: sfId(org, 'Account'), Name: p.name ?? NAMES[customerId] ?? customerId, Type: 'Customer', BillingCity: p.city ?? null, BillingCountry: p.country ?? null, Brightmart_Customer_Id__c: customerId, Loyalty_Tier__c: p.tier ?? null }, t)
    org.records.Account.push(acc)
  }
  return acc
}
function writeSalesforce(s, ev) {
  ensureOrgs(s)
  const org = s.salesforce.orgs?.[ENV]
  if (!org) fail(`There is no Salesforce org ${ENV}`)
  sfObjects(org)
  const p = ev.payload
  const t = s.clock
  const customerId = p.customerId ?? 'C-7'
  const acc = sfAccount(org, customerId, p, t)
  sfOrderStatus(org, ev, t)
  const place = { product: 'Salesforce', org: 'Sandbox' } // the apps write to the Sandbox org; Production has none of it
  const task = (subject, description, priority = 'Normal') => {
    const rec = sfStamp({ Id: sfId(org, 'Task'), Subject: subject.slice(0, 255), Status: 'Completed', Priority: priority, ActivityDate: dayOf(t), WhatId: acc.Id, Description: description, Brightmart_Event_Id__c: ev.id }, t)
    org.records.Task.push(rec)
    // the newest activities of each account stay
    const mine = org.records.Task.filter((x) => x.WhatId === acc.Id)
    if (mine.length > TASKS_PER_ACCOUNT) {
      const old = new Set(mine.slice(0, mine.length - TASKS_PER_ACCOUNT))
      org.records.Task.splice(0, org.records.Task.length, ...org.records.Task.filter((x) => !old.has(x)))
    }
    trimOldest(org.records.Task, 300, (x) => x.WhatId === learnerAccount(org))
    return rec
  }
  if (ev.type === 'customer.created' || ev.type === 'customer.updated') {
    Object.assign(acc, { Name: p.name ?? acc.Name, BillingCity: p.city ?? acc.BillingCity, BillingCountry: p.country ?? acc.BillingCountry, ...(p.tier && { Loyalty_Tier__c: p.tier }) })
    sfStamp(acc, t)
    let contact = org.records.Contact.find((c) => c.AccountId === acc.Id)
    const [first, ...rest] = String(p.name ?? acc.Name).split(/\s+/)
    if (!contact) {
      contact = sfStamp({ Id: sfId(org, 'Contact'), FirstName: first, LastName: rest.join(' ') || first, Email: p.email ?? MAILS[customerId] ?? null, Phone: p.phone ?? null, AccountId: acc.Id }, t)
      org.records.Contact.push(contact)
    } else Object.assign(sfStamp(contact, t), { FirstName: first, LastName: rest.join(' ') || first, ...(p.email && { Email: p.email }), ...(p.phone !== undefined && { Phone: p.phone || null }) })
    return { id: acc.Id, text: `Account ${acc.Name} (${customerId}) and Contact ${contact.Id} ${ev.type === 'customer.created' ? 'created' : 'updated'}`, place }
  }
  if (ev.type === 'loyalty.points-adjusted' || ev.type === 'order.delivered') {
    const balance = ev.type === 'loyalty.points-adjusted' ? num(p.balance) : membersIn(s.systemsOfRecord, s.shop?.orders ?? []).find((m) => m.id === customerId)?.points
    let member = (org.records.Loyalty_Member__c ??= []).find((m) => m.Account__c === acc.Id)
    if (balance !== undefined && balance !== null) {
      if (!member) {
        member = sfStamp({ Id: sfId(org, 'Loyalty_Member__c'), Name: acc.Name, Member_Number__c: `LM-${customerId}`, Account__c: acc.Id, Tier__c: null, Points__c: balance }, t)
        org.records.Loyalty_Member__c.push(member)
      } else Object.assign(sfStamp(member, t), { Points__c: balance })
    }
    const tk = task(ev.type === 'order.delivered' ? `Order ${p.orderId} delivered` : `Loyalty points ${num(p.points) > 0 ? '+' : ''}${num(p.points)}`, ev.type === 'order.delivered' ? `Delivered${p.signedBy ? `, signed by ${p.signedBy}` : ''}. Points balance ${balance ?? '-'}.` : `${p.reason ?? ''}. Balance ${balance}.`)
    return { id: tk.Id, text: `Task ${tk.Id} on ${acc.Name}${member ? `, Loyalty Member ${member.Member_Number__c} points ${member.Points__c}` : ''}`, place }
  }
  if (ev.type === 'order.returned') {
    org.seq = (org.seq ?? 100) + 1
    const rec = sfStamp({ Id: sfId(org, 'Case'), CaseNumber: pad(org.seq, 8), Subject: `Return ${p.returnId ?? ''} for order ${p.orderId}`, Status: 'Closed', Origin: p.channel === 'store' ? 'Store' : 'Web', Reason: p.reason ?? 'not needed', AccountId: acc.Id, Description: `Refund ${p.refundId ?? '-'} of ${money(p.total)}` }, t)
    keep(org.records.Case, rec, 200)
    return { id: rec.Id, text: `Case ${rec.CaseNumber} on ${acc.Name}: return of ${p.orderId}`, place }
  }
  if (ev.type === 'order.placed') {
    let order = org.records.Order.find((o) => o.Brightmart_Order_Id__c === p.orderId)
    if (!order) {
      order = sfStamp({ Id: sfId(org, 'Order'), OrderNumber: pad(org.seq, 8), AccountId: acc.Id, EffectiveDate: dayOf(t), Status: 'Activated', TotalAmount: num(p.total), Brightmart_Order_Id__c: p.orderId }, t)
      org.records.Order.push(order)
      trimOldest(org.records.Order, SF_ORDERS, (x) => x.AccountId === learnerAccount(org))
    }
    const tk = task(`Order ${p.orderId} placed, ${money(p.total)}`, `${(p.items ?? []).map((i) => `${i.qty} x ${i.name ?? i.sku}`).join(', ')}. ${p.channel ?? 'web'}, ${p.fulfilment ?? 'delivery'}.`)
    return { id: order.Id, text: `Order ${order.OrderNumber} (${p.orderId}) and Task ${tk.Id} on ${acc.Name}`, place }
  }
  const words = { 'order.held': `Order ${p.orderId} on hold: ${p.reason ?? ''}`, 'order.released': `Order ${p.orderId} released`, 'order.shipped': `Order ${p.orderId} shipped, tracking ${p.trackingId ?? '-'}`, 'order.ready': `Order ${p.orderId} ready for pickup`, 'order.collected': `Order ${p.orderId} collected`, 'order.delivery-failed': `Delivery of ${p.orderId} failed, tracking ${p.trackingId ?? '-'}`, 'order.cancelled': `Order ${p.orderId} cancelled`, 'payment.declined': `Payment declined for ${p.orderId ?? 'a checkout'}: ${p.reason ?? ''}`, 'payment.refunded': `Refund ${p.refundId ?? ''} of ${money(p.amount)} for ${p.orderId}`, 'payment.voided': p.partial ? `Payment authorisation of ${p.orderId} reduced by ${money(p.amount)}, no money taken` : `Payment authorisation of ${p.orderId} voided, no money taken` }
  const subject = words[ev.type] ?? `${EVENTS[ev.type]?.title ?? ev.type} ${p.orderId ?? ''}`
  const tk = task(subject, `Event ${ev.id}, correlation ID ${ev.cid}`, ev.type === 'payment.declined' || ev.type === 'order.held' ? 'High' : 'Normal')
  if (ev.type === 'order.cancelled') {
    const order = org.records.Order.find((o) => o.Brightmart_Order_Id__c === p.orderId)
    if (order) Object.assign(sfStamp(order, t), { Description: 'Cancelled' })
  }
  return { id: tk.Id, text: `Task ${tk.Id} on ${acc.Name}: ${subject}`, place }
}

// SQL Server: the reporting database, fed like change data capture
const SQL_TABLES = {
  'dbo.order_events': 'CREATE TABLE dbo.order_events (event_id varchar(12) NOT NULL PRIMARY KEY, event_type varchar(32) NOT NULL, order_id varchar(12) NULL, customer_id varchar(12) NULL, status varchar(20) NULL, amount decimal(12,2) NULL, occurred_at datetime2 NOT NULL, correlation_id varchar(40) NULL)',
  'dbo.stock_movements': 'CREATE TABLE dbo.stock_movements (event_id varchar(12) NOT NULL PRIMARY KEY, event_type varchar(32) NOT NULL, sku varchar(12) NOT NULL, delta int NOT NULL, reference varchar(40) NULL, occurred_at datetime2 NOT NULL, correlation_id varchar(40) NULL)',
  'dbo.purchasing_events': 'CREATE TABLE dbo.purchasing_events (event_id varchar(12) NOT NULL PRIMARY KEY, event_type varchar(32) NOT NULL, po_id varchar(12) NOT NULL, reference varchar(30) NULL, sku varchar(12) NULL, qty int NULL, amount decimal(12,2) NULL, status varchar(20) NULL, occurred_at datetime2 NOT NULL, correlation_id varchar(40) NULL)',
  'dbo.customer_events': 'CREATE TABLE dbo.customer_events (event_id varchar(12) NOT NULL PRIMARY KEY, event_type varchar(32) NOT NULL, customer_id varchar(12) NOT NULL, detail varchar(200) NULL, occurred_at datetime2 NOT NULL, correlation_id varchar(40) NULL)',
}
// the statements run on a draft of the databases, taken over only when they worked (a failure changes nothing)
function sqlRun(s, server, text) {
  upgradeDatabases(s)
  const d = dbDraft(s)
  const r = runSqlIn(d, server, text)
  if (r.out?.error) fail(r.out.messages.filter(Boolean).join(' ') || 'The statement failed')
  if (r.connected) Object.assign(s, { databases: d.databases, apps: d.apps, seen: d.seen })
  return r.out
}
const rowsIn = (s, server, key) => tablesOf(serverOf(s, server))?.[key]?.rows ?? null
const hasTable = (s, server, key) => rowsIn(s, server, key) !== null
function writeSql(s, ev) {
  const p = ev.payload
  const at = stampOf(s.clock)
  let table
  let values
  if (ev.type.startsWith('order.') || ev.type.startsWith('payment.')) {
    table = 'dbo.order_events'
    values = `(${q(ev.id)}, ${q(ev.type)}, ${q(p.orderId ?? null)}, ${q(p.customerId ?? null)}, ${q(p.status ?? ev.type.split('.')[1].toUpperCase())}, ${num(p.amount ?? p.total)}, ${q(at)}, ${q(ev.cid)})`
  } else if (ev.topic === TOPICS.purchasing && ev.type !== 'purchase-order.created') {
    table = 'dbo.purchasing_events'
    values = `(${q(ev.id)}, ${q(ev.type)}, ${q(p.poId)}, ${q(p.asn ?? p.doc ?? p.number ?? null)}, ${q(p.sku ?? null)}, ${p.qty === undefined ? 'NULL' : Math.trunc(num(p.qty))}, ${p.amount === undefined ? 'NULL' : num(p.amount)}, ${q(p.status ?? ev.type.split('.')[1].toUpperCase())}, ${q(at)}, ${q(ev.cid)})`
  } else if (ev.type.startsWith('stock.') || ev.type === 'purchase-order.created') {
    table = 'dbo.stock_movements'
    values = `(${q(ev.id)}, ${q(ev.type)}, ${q(p.sku)}, ${Math.trunc(num(ev.type === 'purchase-order.created' ? p.qty : p.delta))}, ${q(p.poId ?? p.doc ?? p.reason ?? null)}, ${q(at)}, ${q(ev.cid)})`
  } else {
    table = 'dbo.customer_events'
    values = `(${q(ev.id)}, ${q(ev.type)}, ${q(p.customerId)}, ${q(detailOf(ev).slice(0, 200))}, ${q(at)}, ${q(ev.cid)})`
  }
  if (!hasTable(s, SQL, table)) sqlRun(s, SQL, SQL_TABLES[table])
  sqlRun(s, SQL, `INSERT INTO ${table} VALUES ${values}`)
  return { id: ev.id, text: `SQL Server ${SQL}, ${table}: row ${ev.id} (${ev.type})`, place: { product: 'Databases', server: SQL } }
}
function detailOf(ev) {
  const p = ev.payload
  if (ev.type === 'loyalty.points-adjusted') return `${num(p.points) > 0 ? '+' : ''}${num(p.points)} points, balance ${p.balance}, ${p.reason ?? ''}`
  if (ev.type.startsWith('customer.')) return ['name', 'email', 'phone', 'street', 'city', 'country', 'tier'].filter((k) => p[k]).map((k) => `${k}=${p[k]}`).join(' ')
  if (ev.type === 'price.changed') return `${p.sku} ${num(p.from).toFixed(2)} -> ${num(p.sale).toFixed(2)} (list ${num(p.list).toFixed(2)})`
  if (ev.type === 'promotion.changed') return `${p.code} ${p.active === false ? 'ended' : 'active'} ${p.text ?? ''}`
  if (ev.type === 'product.published') return `${p.sku} ${Object.keys(p.fields ?? {}).join(',')}`
  return JSON.stringify(p).slice(0, 200)
}

// Snowflake: the facts and the history of the warehouse of data
const DW_TABLES = {
  FACT_ORDER_EVENTS: 'EVENT_ID VARCHAR(12), EVENT_TYPE VARCHAR(32), ORDER_ID VARCHAR(12), CUSTOMER_ID VARCHAR(12), CHANNEL VARCHAR(10), AMOUNT NUMBER(10,2), OCCURRED_AT TIMESTAMP_NTZ',
  FACT_INVENTORY_MOVEMENTS: 'EVENT_ID VARCHAR(12), EVENT_TYPE VARCHAR(32), SKU VARCHAR(12), DELTA NUMBER(10,0), REFERENCE VARCHAR(40), OCCURRED_AT TIMESTAMP_NTZ',
  FACT_PURCHASING_EVENTS: 'EVENT_ID VARCHAR(12), EVENT_TYPE VARCHAR(32), PO_ID VARCHAR(12), REFERENCE VARCHAR(30), SKU VARCHAR(12), QTY NUMBER(10,0), AMOUNT NUMBER(12,2), OCCURRED_AT TIMESTAMP_NTZ',
  FACT_CATALOG_CHANGES: 'EVENT_ID VARCHAR(12), EVENT_TYPE VARCHAR(32), ITEM VARCHAR(20), DETAIL VARCHAR(200), OCCURRED_AT TIMESTAMP_NTZ',
  DIM_CUSTOMER_HISTORY: 'EVENT_ID VARCHAR(12), EVENT_TYPE VARCHAR(32), CUSTOMER_ID VARCHAR(12), DETAIL VARCHAR(200), OCCURRED_AT TIMESTAMP_NTZ',
}
function writeSnowflake(s, ev, consumer) {
  const y = (s.snowflake = fillSnowflake(s.snowflake))
  const now = s.clock ?? 0
  const [db, schema] = DW.split('.')
  if (!y.dbs?.[db]?.schemas?.[schema]) script(y, `CREATE SCHEMA IF NOT EXISTS ${DW}; GRANT USAGE ON SCHEMA ${DW} TO ROLE LOADER`, now)
  const p = ev.payload
  const at = stampOf(now)
  let table
  let values
  if (ev.type.startsWith('order.') || ev.type.startsWith('payment.')) {
    table = 'FACT_ORDER_EVENTS'
    values = [q(ev.id), q(ev.type), q(p.orderId ?? null), q(p.customerId ?? null), q(p.channel ?? null), num(p.amount ?? p.total), q(at)]
  } else if (ev.topic === TOPICS.purchasing && ev.type !== 'purchase-order.created') {
    table = 'FACT_PURCHASING_EVENTS'
    values = [q(ev.id), q(ev.type), q(p.poId), q(p.asn ?? p.doc ?? p.number ?? null), q(p.sku ?? null), p.qty === undefined ? 'NULL' : Math.trunc(num(p.qty)), p.amount === undefined ? 'NULL' : num(p.amount), q(at)]
  } else if (ev.type.startsWith('stock.') || ev.type === 'purchase-order.created') {
    table = 'FACT_INVENTORY_MOVEMENTS'
    values = [q(ev.id), q(ev.type), q(p.sku), Math.trunc(num(ev.type === 'purchase-order.created' ? p.qty : p.delta)), q(p.poId ?? p.reason ?? null), q(at)]
  } else if (ev.type.startsWith('customer.') || ev.type.startsWith('loyalty.')) {
    table = 'DIM_CUSTOMER_HISTORY'
    values = [q(ev.id), q(ev.type), q(p.customerId), q(detailOf(ev).slice(0, 200)), q(at)]
  } else {
    table = 'FACT_CATALOG_CHANGES'
    values = [q(ev.id), q(ev.type), q(p.sku ?? p.code ?? null), q(detailOf(ev).slice(0, 200)), q(at)]
  }
  if (!y.dbs[db].schemas[schema].tables?.[table]) script(y, `CREATE TABLE IF NOT EXISTS ${DW}.${table} (${DW_TABLES[table]}); GRANT SELECT, INSERT ON TABLE ${DW}.${table} TO ROLE LOADER`, now)
  const r = asUser(y, `INSERT INTO ${DW}.${table} VALUES (${values.join(', ')})`, now, { user: 'MULE_ETL', role: 'LOADER', wh: 'LOAD_WH', db, schema, client: consumer ?? 'snowflake-sink' })
  if (!r.ok) fail(r.error?.text ?? 'Snowflake refused the row')
  // the purge task of the warehouse: the oldest rows go, those of the learner's customer stay
  const rows = y.dbs[db].schemas[schema].tables?.[table]?.rows
  if (Array.isArray(rows)) trimOldest(rows, DW_ROWS, (row) => Array.isArray(row) && row.includes(LEARNER))
  return { id: ev.id, text: `Snowflake ${DW}.${table}: row ${ev.id} (query ${r.qid ?? r.results?.at(-1)?.qid ?? '-'})`, place: { product: 'Snowflake' } }
}

// Azure Blob Storage: the raw archive of every event, one JSON file per event
function writeArchive(s, ev) {
  const acc = s.systems.storage[STORAGE]
  if (!acc.containers[ARCHIVE]) swap(s, addContainer(s, STORAGE, ARCHIVE))
  const d = stampOf(ev.t)
  const path = `${ev.topic}/${d.slice(0, 4)}/${d.slice(5, 7)}/${d.slice(8, 10)}/${ev.id}-${ev.type}.json`
  const body = JSON.stringify({ eventId: ev.id, type: ev.type, occurredAt: isoOf(ev.t), correlationId: ev.cid, source: ev.source.app, topic: ev.topic, partition: ev.partition ?? null, offset: ev.offset ?? null, data: ev.payload }, null, 2)
  putFileIn(s, `blob:${STORAGE}/${ARCHIVE}`, path, body, { owner: 'event-archive', who: 'event-archive' })
  const blobs = s.systems.storage[STORAGE].containers[ARCHIVE]?.blobs
  if (!blobs?.[path]) fail('The container did not take the blob')
  // the lifecycle rule of the container: only the newest blobs stay
  const paths = Object.keys(blobs)
  if (paths.length > ARCHIVE_KEEP) for (const old of paths.sort((a, b) => (blobs[a].t ?? 0) - (blobs[b].t ?? 0)).slice(0, paths.length - ARCHIVE_KEEP)) delete blobs[old]
  return { id: path, text: `${STORAGE}/${ARCHIVE}/${path}`, place: { product: 'Azure Blob Storage' } }
}

// Azure Service Bus: the store systems take the message from their subscription
function writeStore(s, ev, consumer) {
  const x = sbMessage(s, ev, SUBSCRIBERS.store)
  const seq = x?.m?.seq ?? '-'
  return { id: `${ev.id}-store`, text: `${SB_TOPIC}/subscriptions/store-fulfilment: message ${seq} (${ev.type}) completed by ${consumer ?? 'the store system'}`, place: { product: 'Azure Service Bus' } }
}

// Partner Manager: EDI 856 to the carrier, 850 to the supplier
function writeEdi(s, ev, consumer) {
  const ctx = b2bCtx(s, { name: consumer ?? 'edi-sys-api', env: ENV })
  const p = ev.payload
  if (ev.type === 'order.shipped') {
    // the ship notice goes to the carrier of the order: parcels go with Kestrel Parcel, home deliveries with Bayline
    const parcel = p.fulfilment === 'ship'
    if (parcel) {
      ctx.addPartners([KESTREL])
      ctx.addFlows([KESTREL_856])
    }
    const carrier = parcel ? KESTREL.name : 'Bayline Logistics'
    const r = ctx.sendDocument(carrier, '856', { shipment: `SH-${String(p.orderId).replace(/\D/g, '')}`, po: p.orderId, bol: `BOL-${String(p.trackingId ?? p.orderId).replace(/\D/g, '')}`, ...(parcel && { carrier: 'KSTL', carrierName: 'Kestrel Parcel 3 Day' }), shipTo: customerOf(s, p.customerId).name ?? p.customerId ?? 'Customer', shipToCode: p.customerId ?? 'C-7', lines: (p.items ?? []).map((i) => ({ part: i.sku, qty: num(i.qty), uom: 'EA' })) })
    if (!r.ok) fail(r.error ?? 'Partner Manager refused the 856')
    return { id: r.id, text: `X12 856 ship notice to ${carrier}, interchange ${r.isa}, ${r.status}`, place: { product: 'Partner Manager' } }
  }
  if (ev.type === 'purchase-order.created') {
    const r = ctx.sendDocument('Northwind Supplies', '850', { po: p.poId, lines: [{ qty: num(p.qty), uom: 'EA', price: '0.92', part: `NW-${p.sku}`, item: p.sku }] })
    if (!r.ok) fail(r.error ?? 'Partner Manager refused the 850')
    return { id: r.id, text: `X12 850 purchase order ${p.poId} to Northwind Supplies, interchange ${r.isa}`, place: { product: 'Partner Manager' } }
  }
  return fail(`No EDI document for ${ev.type}`)
}

// SFTP: the price, promotion and item files the store tills and shelf-label printers pick up
function writePos(s, ev) {
  const p = ev.payload
  const c = compact(s.clock)
  let path
  let body
  if (ev.type === 'price.changed') {
    path = `/out/pos/PRICE_${p.sku}_${c}.csv`
    body = `sku,list_price,sale_price,valid_from,event_id\n${p.sku},${num(p.list).toFixed(2)},${num(p.sale).toFixed(2)},${dayOf(s.clock)},${ev.id}\n`
  } else if (ev.type === 'promotion.changed') {
    path = `/out/pos/PROMO_${p.code}_${c}.csv`
    body = `code,kind,value,min_basket,department,active,event_id\n${p.code},${p.kind ?? ''},${p.value ?? ''},${p.min ?? 0},${p.department ?? ''},${p.active === false ? 'N' : 'Y'},${ev.id}\n`
  } else {
    path = `/out/pos/ITEM_${p.sku}_${c}.csv`
    body = `sku,field,value,event_id\n${Object.entries(p.fields ?? {}).map(([k, v]) => `${p.sku},${k},"${String(v).replace(/"/g, '""')}",${ev.id}`).join('\n')}\n`
  }
  putFileIn(s, SFTP, path, body, { owner: 'mule_stock', who: 'mule_stock' })
  return { id: path, text: `${SFTP}${path}`, place: { product: 'SFTP and FTP' } }
}

// Oracle: the shipments table of the carrier system
function writeCarrier(s, ev) {
  const p = ev.payload
  if (ev.type === 'order.shipped') {
    const id = 500000 + (Number(String(p.orderId).replace(/\D/g, '')) || 0)
    const there = (rowsIn(s, ORA, 'BRIGHTMART.SHIPMENTS') ?? []).some((r) => r.ORDER_ID === p.orderId)
    const sql = there ? `UPDATE BRIGHTMART.SHIPMENTS SET STATUS = 'IN_TRANSIT' WHERE ORDER_ID = ${q(p.orderId)}` : `INSERT INTO BRIGHTMART.SHIPMENTS (SHIPMENT_ID, ORDER_ID, CARRIER_ID, STATUS, CREATED_AT, WEIGHT_KG) VALUES (${id}, ${q(p.orderId)}, ${q(p.fulfilment === 'ship' ? 'CR-2' : 'CR-1')}, 'IN_TRANSIT', ${q(stampOf(s.clock))}, ${num(p.weight) || 2.5})`
    sqlRun(s, ORA, sql)
    sqlRun(s, ORA, 'COMMIT')
    return { id: String(id), text: `Oracle ${ORA}, BRIGHTMART.SHIPMENTS: ${p.orderId} IN_TRANSIT`, place: { product: 'Databases', server: ORA } }
  }
  // a failed attempt is an exception of the shipment; the next attempt delivers it
  const status = ev.type === 'order.delivery-failed' ? 'EXCEPTION' : ev.type === 'order.returned' ? 'RETURNED' : 'DELIVERED'
  sqlRun(s, ORA, `UPDATE BRIGHTMART.SHIPMENTS SET STATUS = '${status}' WHERE ORDER_ID = ${q(p.orderId)}`)
  sqlRun(s, ORA, 'COMMIT')
  return { id: p.orderId, text: `Oracle ${ORA}, BRIGHTMART.SHIPMENTS: ${p.orderId} ${status}`, place: { product: 'Databases', server: ORA } }
}

// AWS: the proof of delivery as an S3 object and an SQS message
function writePod(s, ev) {
  const p = ev.payload
  s.aws = fillAws(s.aws)
  const key = `pod/${dayOf(s.clock)}/${p.orderId}.json`
  const body = JSON.stringify({ orderId: p.orderId, trackingId: p.trackingId ?? null, signedBy: p.signedBy ?? null, deliveredAt: isoOf(s.clock), eventId: ev.id })
  const up = uploadObject(s, 'brightmart-data-exports', key, body)
  if (up.result?.errors) fail(up.result.errors.join(' '))
  swap(s, up.state)
  if (s.aws.queues?.['brightmart-orders']) {
    const sent = sendFromConsole(s, 'brightmart-orders', { body: JSON.stringify({ type: 'pod.received', orderId: p.orderId, key }) })
    if (!sent.result?.errors) swap(s, sent.state)
  }
  return { id: key, text: `s3://brightmart-data-exports/${key}`, place: { product: 'AWS' } }
}

// Dynamics 365: the Dataverse contact
function writeDataverse(s, ev) {
  const p = ev.payload
  const m = (s.msgraph = fillMsgraph(s.msgraph, s.clock))
  const rows = m.dv.tables.contact.rows
  const [first, ...rest] = String(p.name ?? customerOf(s, p.customerId).name ?? p.customerId).split(/\s+/)
  const fields = { firstname: first, lastname: rest.join(' ') || first, ...(p.email && { emailaddress1: p.email }), ...(p.phone && { telephone1: p.phone }), ...(p.city && { address1_city: p.city }), brightmart_customerno: p.customerId }
  const row = rows.find((r) => r.brightmart_customerno === p.customerId)
  if (row) Object.assign(row, fields, { modifiedon: s.clock, by: 'brightmart-integration' })
  else newRow(m, 'contact', fields, s.clock, 'brightmart-integration')
  return { id: p.customerId, text: `Dataverse contact ${p.customerId} ${row ? 'updated' : 'created'} (${fields.firstname} ${fields.lastname})`, place: { product: 'Dynamics and SharePoint' } }
}

// Mail server: the customer mail
function writeMail(s, ev) {
  const p = ev.payload
  const to = p.email ?? customerOf(s, p.customerId ?? 'C-7').email ?? MAILS['C-7']
  // the mail of notifications-sys-api as it wrote it; once sent, the app knows it, so a call for it again sends nothing
  if (ev.type === 'notification.queued') {
    const r = webSend(s, 'no-reply@brightmart.example', { to: [to], subject: p.subject, text: p.text })
    if (!r.result?.ok) fail(r.result?.error ?? r.result?.text ?? 'The mail server refused the message')
    swap(s, r.state)
    const store = appNamed(s, MAIL_APP)?.store
    if (store && p.mailKey) {
      ;(store.mailed ??= {})[p.mailKey] = r.result.messageId
      if (store.mailWaiting) delete store.mailWaiting[p.mailKey]
    }
    return { id: r.result.messageId ?? p.subject, text: `Mail to ${to}: "${p.subject}", queued at ${stampOf(p.queuedAt)}`, place: { product: 'Mail server' } }
  }
  const cancelled = ev.type === 'order.cancelled'
  // a mail about the progress of a shop order: the same text notifications-sys-api writes (platform-shop.js orderMail)
  const ORDER_MAILS = { 'order.shipped': 'shipped', 'order.ready': 'ready', 'order.delivered': 'delivered', 'order.collected': 'collected', 'order.delivery-failed': 'missed', 'order.cancelled': 'cancelled' }
  const order = ORDER_MAILS[ev.type] && s.shop?.orders?.find((o) => o.orderId === p.orderId)
  if (order) {
    const m = orderMail(ORDER_MAILS[ev.type], order, { sor: s.systemsOfRecord, day: (t) => stampOf(t).slice(0, 10), now: s.clock, name: customerOf(s, order.customerId).name ?? 'customer', signedBy: p.signedBy, refundId: p.refundId, uncollected: /pickup window/.test(p.reason ?? ''), readyAt: order.journey?.ready?.t })
    const r = webSend(s, 'no-reply@brightmart.example', { to: [to], subject: m.subject, text: m.text })
    if (!r.result?.ok) fail(r.result?.error ?? r.result?.text ?? 'The mail server refused the message')
    swap(s, r.state)
    return { id: r.result.messageId ?? m.subject, text: `Mail to ${to}: "${m.subject}"`, place: { product: 'Mail server' } }
  }
  // the return mail of notifications-sys-api (platform-enterprise-packages.js), the same subject and words
  if (ev.type === 'order.returned') {
    const subject = `Your return for order ${p.orderId} is registered`
    const r = webSend(s, 'no-reply@brightmart.example', { to: [to], subject, text: `Hello,\n\nwe have registered your return for order ${p.orderId}. ${p.refundPending ? `The refund of ${money(p.refundPending)} is delayed: our payment provider is not answering. It goes back to your card automatically and we email you when it does.` : `The refund ${p.refundId ?? ''} goes back to your card.`}\n\nBrightmart` })
    if (!r.result?.ok) fail(r.result?.error ?? r.result?.text ?? 'The mail server refused the message')
    swap(s, r.state)
    return { id: r.result.messageId ?? subject, text: `Mail to ${to}: "${subject}"`, place: { product: 'Mail server' } }
  }
  const subject = cancelled ? `Your Brightmart order ${p.orderId} is cancelled` : ev.type === 'payment.refunded' ? `Your Brightmart refund of ${money(p.amount)} is on its way` : ev.type === 'loyalty.points-adjusted' ? `Your Brightmart points: ${num(p.points) > 0 ? '+' : ''}${num(p.points)}` : `Brightmart: ${EVENTS[ev.type]?.title ?? ev.type}`
  const text = cancelled ? `Hello,\n\nyour order ${p.orderId} is cancelled. ${p.refundId ? `The refund ${p.refundId} goes back to your card.` : 'No money was taken from your card: the payment is released.'}\n\nBrightmart` : ev.type === 'payment.refunded' ? `Hello,\n\nwe have refunded ${money(p.amount)} for order ${p.orderId} to your card. It shows on your statement in 3 to 5 working days.\n\nBrightmart` : `Hello,\n\nyour points balance is now ${p.balance}. ${p.reason ?? ''}\n\nBrightmart`
  const r = webSend(s, 'no-reply@brightmart.example', { to: [to], subject, text })
  if (!r.result?.ok) fail(r.result?.error ?? r.result?.text ?? 'The mail server refused the message')
  swap(s, r.state)
  return { id: r.result.messageId ?? subject, text: `Mail to ${to}: "${subject}"`, place: { product: 'Mail server' } }
}

// ServiceNow: the user of the new colleague
function writeItsm(s, ev) {
  const y = (s.servicenow = fillServicenow(s.servicenow))
  const p = ev.payload
  const userName = String(p.email ?? `${p.first}.${p.last}`).split('@')[0].toLowerCase()
  const there = userOf(y, userName)
  const rec = there ?? addUser(y, { user_name: userName, first_name: p.first ?? '', last_name: p.last ?? '', email: p.email, roles: [] }, s.clock, 'admin')
  return { id: rec.sys_id, text: `sys_user ${userName} ${there ? 'already there' : 'created'} for ${p.employeeId ?? ''}`, place: { product: 'ServiceNow' } }
}

// Splunk: the audit and security events of the SIEM
const SIGNIN_LIMIT = 5
const SIGNIN_WINDOW = 15 * MINUTE
function writeSiem(s, ev) {
  const sp = splunkOf(s)
  const p = ev.payload
  const auth = ev.type === 'signin.failed'
  const message = auth ? `action=failure app=${p.channel ?? 'web'} user=${p.user} src=${p.ip ?? '198.51.100.23'} reason="${p.reason ?? 'bad password'}"` : `action=${ev.type} ${detailOf(ev)} actor=${p.by ?? ev.source.app}`
  keep(sp.events, { _time: s.clock, index: 'main', sourcetype: auth ? 'brightmart:auth' : 'brightmart:audit', source: auth ? 'brightmart-identity' : 'brightmart-events', host: ev.source.app, app: ev.source.app, env: ENV, level: auth ? 'WARN' : 'INFO', loggerName: 'siem-forwarder', message: message.slice(0, 300), correlationId: ev.cid }, 250)
  if (!auth) return { id: ev.id, text: `Splunk index=main sourcetype=brightmart:audit ${ev.type}`, place: { product: 'Splunk' } }
  // the correlation search of the SIEM: too many failures for one user in 15 minutes opens a security incident
  const recent = busOf(s).events.filter((e) => e.type === 'signin.failed' && e.payload.user === p.user && s.clock - e.t <= SIGNIN_WINDOW).length
  const key = `signin:${p.user}`
  if (recent >= SIGNIN_LIMIT && !openIncident(s, key)) {
    const n = raise(s, key, { short_description: `Possible password guessing: ${recent} failed sign-ins for ${p.user} in 15 minutes`, description: `Splunk correlation search "Excessive Failed Logins" fired for ${p.user} (${p.channel ?? 'web'}).`, category: 'software', impact: '2', urgency: '1', correlation_id: key })
    return { id: ev.id, text: `Splunk index=main sourcetype=brightmart:auth, notable event, incident ${n}`, place: { product: 'Splunk' } }
  }
  return { id: ev.id, text: `Splunk index=main sourcetype=brightmart:auth failure for ${p.user}`, place: { product: 'Splunk' } }
}

const WRITERS = { sap: writeSap, crm: writeSalesforce, reporting: writeSql, dw: writeSnowflake, archive: writeArchive, store: writeStore, edi: writeEdi, pos: writePos, carrier: writeCarrier, pod: writePod, dataverse: writeDataverse, notify: writeMail, itsm: writeItsm, siem: writeSiem }

// ---------- incidents ----------

// ServiceNow taken down on the Platform and systems page (platform-servicenow.js setServicenowUp). The monitor cannot
// write to it then: what it would write waits in bus.snowQueue, oldest first, and is written once when ServiceNow
// answers again (flushIncidents). An entry is { key, number, rec, fields, notes, t }: without a number an incident to
// create (rec holds its fields, and the notes and the resolution it got while it waited); with a number the changes
// to an incident that exists (fields, notes).
const snowDown = (s) => s.servicenow?.up === false
const CLOSED = ['6', '7', '8']
const queueOf = (s) => (busOf(s).snowQueue ??= [])
function openIncident(s, key) {
  // an incident still waiting for ServiceNow counts as open, so the rules do not queue a second one
  const waiting = (s.eventBus?.snowQueue ?? []).findLast((x) => x.key === key && !x.number)
  if (waiting && !CLOSED.includes(String(waiting.rec.state))) return waiting.rec
  const number = busOf(s).incidents[key]
  if (!number || !s.servicenow) return null
  const rec = fillServicenow(s.servicenow).tables.incident.find((r) => r.number === number)
  return rec && !CLOSED.includes(String(rec.state)) ? rec : null
}
// Files an incident in the draft, or queues it while ServiceNow is down. Returns its number, or null when queued.
export function fileOrQueue(s, values, key = null) {
  if (snowDown(s)) {
    queueOf(s).push({ key, number: null, rec: { ...values, state: '1', work_notes: [] }, t: s.clock ?? 0 })
    return null
  }
  const rec = addIncident((s.servicenow = fillServicenow(s.servicenow)), values, s.clock ?? 0, 'admin')
  if (key) busOf(s).incidents[key] = rec.number
  return rec.number
}
// the same for a screen action: state in, new state out
export const queueIncident = (state, values) => {
  const s = deepClone(state)
  fileOrQueue(s, values)
  return s
}
// values.group names the assignment group (Integration Support unless said)
function raise(s, key, { group = 'Integration Support', ...values }) {
  const y = (s.servicenow = fillServicenow(s.servicenow))
  return fileOrQueue(s, { assignment_group: groupId(y, group), cmdb_ci: ciId(y, 'BRIGHTMART-MULE-SBX'), ...values }, key)
}
// the changes to an existing incident that wait for ServiceNow, one entry per incident
function waitingChange(s, key, rec) {
  const q = queueOf(s)
  let x = q.find((e) => e.number === rec.number)
  if (!x) q.push((x = { key, number: rec.number, fields: {}, notes: [], t: s.clock ?? 0 }))
  return x
}
function note(s, key, text) {
  const rec = openIncident(s, key)
  if (!rec) return
  const entry = { t: stampOf(s.clock), by: 'integration.monitor', text }
  if (rec.number && snowDown(s)) waitingChange(s, key, rec).notes.push(entry)
  else rec.work_notes = [...(rec.work_notes ?? []), entry]
}
function resolve(s, key, text) {
  const rec = openIncident(s, key)
  if (!rec) return
  const fields = { state: '6', close_code: 'Solution provided', close_notes: text, sys_updated_on: stampOf(s.clock), sys_updated_by: 'integration.monitor' }
  if (rec.number && snowDown(s)) Object.assign(waitingChange(s, key, rec).fields, fields)
  else Object.assign(rec, fields)
}
// ServiceNow answers again: each waiting incident is created once, in the order it was raised, and each waiting change
// is written to its incident
function flushIncidents(s) {
  const bus = busOf(s)
  const list = bus.snowQueue ?? []
  if (!list.length || snowDown(s)) return
  bus.snowQueue = []
  const y = (s.servicenow = fillServicenow(s.servicenow))
  for (const x of list) {
    if (x.number) {
      const rec = y.tables.incident.find((r) => r.number === x.number)
      if (!rec) continue
      Object.assign(rec, x.fields)
      if (x.notes.length) rec.work_notes = [...(rec.work_notes ?? []), ...x.notes]
      continue
    }
    const late = `Raised at ${stampOf(x.t)} while ServiceNow was down; created when it answered again.`
    const rec = addIncident(y, { ...x.rec, description: x.rec.description ? `${x.rec.description} ${late}` : late }, s.clock ?? 0, 'admin')
    if (x.key) bus.incidents[x.key] = rec.number
  }
}

// ---------- delivery ----------

const isOpen = (c) => c.status === 'waiting' || c.status === 'retrying'

// One attempt to hand one copy to its subscriber. Changes the draft.
function attempt(s, ev, c) {
  const sub = SUBSCRIBERS[c.sub]
  if (!ev.produced) {
    c.status = 'waiting'
    c.error = `The event waits in the outbox of ${ev.source.app}: Kafka ${CLUSTER} is not reachable`
    return
  }
  if (c.via === 'servicebus') {
    // a namespace that is down takes nothing and hands out nothing: the copy waits, no delivery attempt is used up
    if (sbDown(s)) {
      Object.assign(c, { status: 'waiting', error: `Service Bus ${NAMESPACE} is unavailable: the message waits for the subscription ${sub.group}` })
      return
    }
    // sent once, when the namespace first takes it
    if (!c.sent) {
      sbSend(s, ev, sub)
      c.sent = true
    }
  }
  const consumer = consumerOf(s, sub)
  if (consumer && consumer.app.status !== 'Running') {
    // a stopped consumer takes nothing: no attempt, no dead letter, the lag grows
    c.status = 'waiting'
    c.app = consumer.name
    c.error = `${consumer.name} is ${String(consumer.app.status).toLowerCase()}: the message waits ${c.via === 'servicebus' ? `in the subscription ${sub.group}` : `on ${ev.topic}, consumer group ${sub.group}`}`
    return
  }
  c.app = consumer?.name ?? null
  c.byLab = !consumer
  const down = systemDown(s, sub)
  let record = null
  let error = down
  if (!down) {
    try {
      record = WRITERS[c.sub](s, ev, consumer?.name)
    } catch (e) {
      error = e.message
    }
  }
  const where = c.via === 'servicebus' ? `${SB_TOPIC}/subscriptions/${sub.group}` : `${ev.topic} partition ${ev.partition} offset ${ev.offset}`
  if (record) {
    Object.assign(c, { status: 'delivered', record, error: null, at: s.clock })
    c.attempts += 1
    if (c.via === 'servicebus') {
      const x = sbMessage(s, ev, sub)
      if (x?.m) x.sub.messages = x.sub.messages.filter((m) => m !== x.m)
    }
    logLine(s, c.app, 'INFO', `Consumed ${ev.type} ${ev.key} from ${where}. ${record.text}`, ev.cid)
    return
  }
  c.attempts += 1
  c.error = error
  c.status = 'retrying'
  logLine(s, c.app, 'ERROR', `${ev.type} ${ev.key} from ${where} failed (attempt ${c.attempts} of ${MAX_ATTEMPTS}): ${error}`, ev.cid)
  if (c.via === 'servicebus') {
    const x = sbMessage(s, ev, sub)
    if (x?.m) x.m.deliveryCount = c.attempts
  }
  if (c.attempts < MAX_ATTEMPTS) return
  // the last attempt failed: dead letter, and an incident for the support team
  c.status = 'dead'
  c.at = s.clock
  if (c.via === 'servicebus') {
    const x = sbMessage(s, ev, sub)
    if (x?.m) {
      x.sub.messages = x.sub.messages.filter((m) => m !== x.m)
      keep(x.sub.dlq, { ...x.m, deliveryCount: c.attempts, deadLetterReason: 'MaxDeliveryCountExceeded', deadLetterErrorDescription: `Message could not be consumed after ${c.attempts} delivery attempts. ${error}`.slice(0, 300), deadLetterSource: sub.group, deadLettered: s.clock }, 500)
    }
    c.deadLetter = `${SB_TOPIC}/subscriptions/${sub.group}/$DeadLetterQueue`
  } else c.deadLetter = deadLetterKafka(s, ev, sub, error) ?? `${ev.topic}.dlt`
  logLine(s, c.app, 'ERROR', `${ev.type} ${ev.key} moved to ${c.deadLetter} after ${c.attempts} attempts: ${error}`, ev.cid)
  const key = `dlq:${c.sub}`
  if (openIncident(s, key)) note(s, key, `${ev.id} ${ev.type} ${ev.key} dead-lettered: ${error}`)
  else c.incident = raise(s, key, { short_description: `${sub.name}: ${ev.type} ${ev.key} dead-lettered after ${c.attempts} attempts`, description: `Consumer ${c.app ?? sub.group} could not write to ${systemName(sub.system)}: ${error}. The message is in ${c.deadLetter}. Fix the cause, then replay the dead letters.`, category: 'software', impact: '2', urgency: '2', correlation_id: ev.cid })
}

// Hands each open copy of an event to its subscriber and moves the committed offsets.
function deliverEvent(s, ev, only) {
  if (!ev.produced) {
    const err = produce(s, ev)
    if (err) {
      for (const c of ev.copies) if (isOpen(c)) Object.assign(c, { status: 'waiting', error: `The event waits in the outbox of ${ev.source.app}: ${err}` })
      return
    }
    logLine(s, ev.source.app, 'INFO', `Published ${ev.type} key ${ev.key} to ${ev.topic} partition ${ev.partition} offset ${ev.offset}`, ev.cid)
    // the copies for Service Bus are sent now, or by attempt() once the namespace is back
    for (const c of ev.copies)
      if (isOpen(c) && c.via === 'servicebus' && !sbDown(s)) {
        sbSend(s, ev, SUBSCRIBERS[c.sub])
        c.sent = true
      }
  }
  for (const c of ev.copies) {
    if (!isOpen(c) || (only && !only(c))) continue
    attempt(s, ev, c)
    if (c.via === 'kafka') commit(s, ev, SUBSCRIBERS[c.sub])
  }
}

// ---------- publish ----------

// publish(state, { type, payload, cid?, source?, sync?: [{ system, text }], skip?: [subscriber id] })
//   -> { state, event, results: [{ sub, system, name, status, record, error }] }
// The event is produced on its topic and each subscriber gets its copy now when it can, or later from eventsTick.
// Unknown types change nothing.
export function publish(state, input) {
  if (!EVENTS[input?.type]) return { state, event: null, results: [] }
  const s = deepClone(state)
  const ev = publishIn(s, input)
  return { state: s, event: ev, results: ev.copies.map(({ sub, system, name, status, record, error }) => ({ sub, system, name, status, record, error })) }
}
// publish on a state the caller owns (a draft), changed in place: the event, or null for an unknown type
function publishIn(s, input) {
  const def = EVENTS[input?.type]
  if (!def) return null
  const ev = addEvent(s, input, def)
  deliverEvent(s, ev)
  loseTrimmed(s)
  checkLag(s)
  return ev
}
// publishes several events, in order, on one copy of the state; the state after the last one
export function publishAll(state, list) {
  const known = list.filter((x) => x && EVENTS[x.type])
  if (!known.length) return state
  const s = deepClone(state)
  for (const x of known) publishIn(s, x)
  return s
}

function addEvent(s, input, def) {
  const bus = busOf(s)
  bus.seq += 1
  const payload = structuredClone(input.payload ?? {})
  const id = `EV${pad(bus.seq, 6)}`
  const app = input.source ?? def.source
  const ev = { id, type: input.type, title: def.title, t: s.clock ?? 0, cid: input.cid ?? `${hex(`${id}:${s.clock}`)}-e7b2-11f1`, source: { system: input.sourceSystem ?? null, app }, topic: def.topic, key: String(payload[def.key] ?? id), partition: null, offset: null, produced: false, payload, refs: refsOf(payload), copies: [] }
  // what the API call that made the event wrote itself
  const seen = new Set()
  for (const x of input.sync ?? []) if (!seen.has(`${x.system}|${x.text}`) && seen.add(`${x.system}|${x.text}`)) ev.copies.push({ sub: null, system: x.system, name: systemName(x.system), app: x.by ?? null, via: 'api', status: 'sync', attempts: 1, record: { id: null, text: x.text, place: { product: productOfSystem(x.system) } }, error: null, since: ev.t, at: ev.t })
  const skip = new Set(input.skip ?? [])
  for (const sub of subscribersOf(input.type)) {
    if (skip.has(sub.id) || (WHEN[sub.id] && !WHEN[sub.id](ev))) continue
    const c = { sub: sub.id, system: sub.system, name: sub.name, app: null, via: sub.via ?? 'kafka', status: 'waiting', attempts: 0, record: null, error: null, since: ev.t, at: null }
    if (sub.origin) {
      try {
        Object.assign(c, { via: 'origin', status: 'origin', attempts: 1, record: originSap(s, ev), at: ev.t })
      } catch (e) {
        Object.assign(c, { via: 'origin', status: 'origin', attempts: 1, error: e.message, at: ev.t })
      }
    }
    ev.copies.push(c)
  }
  bus.events.push(ev)
  retainBus(bus)
  pspRecord(s, ev)
  return ev
}

// The bus keeps the newest finished events of each topic, and those of the learner's customer for longer. An event that
// is still being delivered, or has a dead-lettered copy waiting to be replayed, stays until the hard limit.
function retainBus(bus) {
  const mine = (e) => e.refs?.customerId === LEARNER
  const open = (e) => !e.produced || e.copies.some((c) => isOpen(c) || c.status === 'dead')
  const drop = new Set()
  const learner = bus.events.filter(mine)
  for (const e of learner.slice(0, Math.max(0, learner.length - BUS_LEARNER))) if (!open(e)) drop.add(e)
  const byTopic = {}
  for (const e of bus.events) if (!mine(e)) (byTopic[e.topic] ??= []).push(e)
  for (const list of Object.values(byTopic)) for (const e of list.slice(0, Math.max(0, list.length - BUS_PER_TOPIC))) if (!open(e)) drop.add(e)
  const kept = bus.events.filter((e) => !drop.has(e)).slice(-BUS_MAX)
  if (kept.length < bus.events.length) bus.events.splice(0, bus.events.length, ...kept)
}

// ---------- the clock ----------

// Every lab minute (advance of platform.js): the events waiting in an outbox are produced, the copies a running
// consumer can take are written, the failing ones are tried again or dead-lettered. Changes the draft `s` in place.
export function eventsTick(s) {
  drainMailOutbox(s)
  const bus = s.eventBus
  if (!bus?.events?.length) return s
  const open = bus.events.filter((e) => !e.produced || e.copies.some(isOpen))
  if (!open.length) return s
  loseTrimmed(s)
  for (const ev of open) {
    // a cheap look first: only events with a copy that can move now cost a write
    const movable = !ev.produced || ev.copies.some((c) => isOpen(c) && (c.status === 'retrying' || canTake(s, c)))
    if (movable) deliverEvent(s, ev)
  }
  checkLag(s)
  return s
}
const canTake = (s, c) => {
  if (c.via === 'servicebus' && sbDown(s)) return false
  const consumer = consumerOf(s, SUBSCRIBERS[c.sub])
  return !consumer || consumer.app.status === 'Running'
}

// The customer mails notifications-sys-api could not send (the mail server down or refusing) wait in the outbox of the
// app (platform-enterprise-packages.js). Each goes on the bus once as notification.queued, with the correlation ID of the
// call: the customer-notifications consumer sends it when the server takes it, retried and dead-lettered like any copy.
const MAIL_APP = 'notifications-sys-api'
function drainMailOutbox(s) {
  const app = appNamed(s, MAIL_APP)
  const list = app?.store?.outbox
  if (!list?.length) return
  app.store.outbox = []
  const def = EVENTS['notification.queued']
  for (const m of list) {
    const ev = addEvent(s, { type: 'notification.queued', cid: m.cid ?? undefined, source: MAIL_APP, payload: { mailKey: m.key, email: m.to, subject: m.subject, text: m.text, orderId: m.orderId, customerId: m.customerId, queuedAt: m.t, reason: m.error } }, def)
    deliverEvent(s, ev)
  }
}

// The lag alert: a subscriber with a copy waiting for 30 minutes gets an incident, which is resolved once it caught up.
function checkLag(s) {
  const bus = busOf(s)
  const waiting = {}
  for (const ev of bus.events) for (const c of ev.copies) if (isOpen(c)) (waiting[c.sub] ??= []).push({ ev, c })
  for (const [id, list] of Object.entries(waiting)) {
    const key = `lag:${id}`
    const oldest = Math.min(...list.map((x) => x.c.since))
    if ((s.clock ?? 0) - oldest < LAG_ALERT_MS || openIncident(s, key)) continue
    const sub = SUBSCRIBERS[id]
    const first = list[0]
    raise(s, key, { short_description: `${sub.name}: ${list.length} event(s) waiting for more than 30 minutes`, description: `${first.c.error ?? 'The consumer does not take its messages.'} Consumer group ${sub.group}${sub.via === 'servicebus' ? ` (Service Bus subscription ${SB_TOPIC}/${sub.group})` : ` on ${first.ev.topic}`}.`, category: 'software', impact: '2', urgency: '2', correlation_id: key })
  }
  for (const id of Object.keys(SUBSCRIBERS)) {
    if (waiting[id]) continue
    const rec = openIncident(s, `lag:${id}`)
    if (!rec) continue
    // messages lost to retention on the way (loseTrimmed) were not delivered
    const loss = bus.lost?.[id]?.incident === rec.number ? lossText(bus, id) : null
    resolve(s, `lag:${id}`, loss ? `The consumer caught up at ${stampOf(s.clock)}, but not every event was delivered. ${loss}` : `The consumer caught up at ${stampOf(s.clock)}: every waiting event was delivered.`)
  }
}

// ---------- the infrastructure under the apps ----------

// The shared platforms the Brightmart apps stand on. When one stops answering, the monitoring raises an alert at once
// and one incident for the team that owns it, and the apps that use it log the lost connection; the consumer lag and
// the dead letters it causes come later and on their own. has: the platform is in the console; down: why it does not
// answer, or null; apps: the apps that use it (the running ones log).
const unique = (list) => [...new Set(list)]
export const INFRA = [
  { id: 'kafka', name: `Kafka cluster ${CLUSTER}`, product: 'Kafka', group: 'Integration Support', category: 'software', has: (s) => Boolean(s.kafka?.clusters?.[CLUSTER]), down: (s) => (s.kafka?.clusters?.[CLUSTER]?.brokers?.some((b) => b.up) === false ? `no broker of ${CLUSTER} is up, producers and consumers cannot reach the cluster` : null), apps: () => unique(Object.values(EVENTS).map((e) => e.source)) },
  { id: 'sql', name: `SQL Server ${SQL}`, product: 'Databases', group: 'Database', category: 'database', has: (s) => Boolean(s.databases?.servers?.[SQL]), down: (s) => (s.databases?.servers?.[SQL]?.up === false ? `SQL Server ${SQL} refuses connections` : null), apps: () => ['pos-sys-api', ...SUBSCRIBERS.reporting.apps] },
  { id: 'oracle', name: `Oracle ${ORA}`, product: 'Databases', group: 'Database', category: 'database', has: (s) => Boolean(s.databases?.servers?.[ORA]), down: (s) => (s.databases?.servers?.[ORA]?.up === false ? `Oracle ${ORA} refuses connections (ORA-12541: TNS:no listener)` : null), apps: () => SUBSCRIBERS.carrier.apps },
  { id: 'mail', name: 'Mail server', product: 'Mail server', group: 'Network', category: 'network', has: (s) => Boolean(s.mailServer), down: (s) => (s.mailServer?.up === false ? 'the mail server refuses SMTP connections' : null), apps: () => unique(['notifications-sys-api', ...SUBSCRIBERS.notify.apps]) },
  { id: 'servicebus', name: `Azure Service Bus ${NAMESPACE}`, product: 'Azure Service Bus', group: 'Integration Support', category: 'software', has: (s) => Boolean(s.serviceBus?.namespaces?.[NAMESPACE]), down: (s) => (sbDown(s) ? `the namespace ${NAMESPACE} is unavailable, senders and receivers cannot connect` : null), apps: () => SUBSCRIBERS.store.apps },
  { id: 'servicenow', name: 'ServiceNow', product: 'ServiceNow', group: 'Service Desk', category: 'software', has: (s) => Boolean(s.servicenow), down: (s) => (snowDown(s) ? 'the instance answers 503 Service Unavailable' : null), apps: () => SUBSCRIBERS.itsm.apps },
]

// Every lab minute (advance of platform.js): an outage that starts raises its incident and logs in the apps once; one
// that ends resolves it with a close note. Then the work that waited for ServiceNow and Service Bus goes out. Changes
// the draft `s` in place.
export function infraTick(s) {
  for (const x of INFRA) {
    const why = x.has(s) ? x.down(s) : null
    const was = s.eventBus?.infra?.[x.id]
    if (Boolean(why) === Boolean(was)) continue
    const key = `infra:${x.id}`
    const apps = x.apps().filter((n) => appNamed(s, n)?.status === 'Running')
    const cid = `${hex(`${key}:${s.clock}`)}-1nf7-11f1`
    const bus = busOf(s)
    bus.infra ??= {}
    if (why) {
      bus.infra[x.id] = { since: s.clock, reason: why }
      if (!openIncident(s, key))
        raise(s, key, { group: x.group, short_description: `${x.name} is down`, description: `The monitoring found ${x.name} not answering at ${stampOf(s.clock)}: ${why}. Apps that use it: ${apps.join(', ') || 'none running'}. Their work waits or retries until it is back.`, category: x.category, impact: '1', urgency: '1', cmdb_ci: '', correlation_id: key })
      for (const n of apps) logLine(s, n, 'ERROR', `${x.name} is not reachable: ${why}. Requests that need it fail or wait until it is back.`, cid)
    } else {
      const mins = Math.max(1, Math.round(((s.clock ?? 0) - was.since) / MINUTE))
      resolve(s, key, `${x.name} answered again at ${stampOf(s.clock)} after ${mins} minute(s) down (${was.reason}). The work that waited goes on by itself.`)
      for (const n of apps) logLine(s, n, 'INFO', `${x.name} is reachable again.`, cid)
      delete bus.infra[x.id]
    }
  }
  flushIncidents(s)
  flushServiceBus(s)
  return s
}

// What infraStatus reads for Monitoring, without changing the state:
//   [{ id, name, product, group, status: 'Up'|'Down', reason, since, incident: number|null, queued }]
export function infraStatus(state) {
  const bus = state?.eventBus
  const y = state?.servicenow
  return INFRA.filter((x) => x.has(state)).map((x) => {
    const why = x.down(state)
    const key = `infra:${x.id}`
    const number = bus?.incidents?.[key]
    const rec = number && (y?.tables?.incident ?? []).find((r) => r.number === number && !CLOSED.includes(String(r.state)))
    const queued = (bus?.snowQueue ?? []).some((q) => q.key === key && !q.number && !CLOSED.includes(String(q.rec.state)))
    return { id: x.id, name: x.name, product: x.product, group: x.group, status: why ? 'Down' : 'Up', reason: why, since: why ? (bus?.infra?.[x.id]?.since ?? null) : null, incident: rec ? number : null, queued }
  })
}

// Service Bus taken down while a store app announces something on it: the message waits in the outbox of the app
// (bus.sbOutbox) and is sent once when the namespace is back. Returns the new state.
export function queueServiceBus(state, { path, msg, app }) {
  const s = deepClone(state)
  ;(busOf(s).sbOutbox ??= []).push({ path, msg, app, t: s.clock ?? 0 })
  return s
}
function flushServiceBus(s) {
  const list = s.eventBus?.sbOutbox
  if (!list?.length || sbDown(s)) return
  s.eventBus.sbOutbox = []
  for (const x of list) {
    const r = explorerSend(s, NAMESPACE, x.path, x.msg)
    swap(s, r.state)
    const ok = r.result?.ok !== false
    logLine(s, x.app, ok ? 'INFO' : 'ERROR', ok ? `Sent the message to ${x.path} that waited since ${stampOf(x.t)} for Service Bus ${NAMESPACE}` : `The message to ${x.path} that waited since ${stampOf(x.t)} was refused: ${r.result?.text ?? 'no answer'}`, `${hex(`${x.path}:${x.t}`)}-sb0x-11f1`)
  }
}

// Replay the dead letters of one subscriber (or of all): each goes back to its consumer with a fresh delivery count,
// as a team does once the cause is fixed. Returns { state, replayed }.
export function replayDeadLetters(state, subId) {
  const s = deepClone(state)
  let replayed = 0
  for (const ev of busOf(s).events)
    for (const c of ev.copies) {
      if (c.status !== 'dead' || (subId && c.sub !== subId)) continue
      if (c.via === 'servicebus') {
        const x = sbSubscription(s, SUBSCRIBERS[c.sub])
        const i = x?.sub.dlq.findIndex((m) => m.messageId === `${ev.id}-${SUBSCRIBERS[c.sub].group}`) ?? -1
        if (i >= 0) {
          const [m] = x.sub.dlq.splice(i, 1)
          const back = { ...m, deliveryCount: 0 }
          for (const k of ['deadLetterReason', 'deadLetterErrorDescription', 'deadLetterSource', 'deadLettered']) delete back[k]
          x.sub.messages.push(back)
        }
      }
      Object.assign(c, { status: 'retrying', attempts: 0, error: `Replayed from ${c.deadLetter}`, since: s.clock })
      replayed += 1
    }
  for (const ev of busOf(s).events) if (ev.copies.some((c) => c.status === 'retrying' && c.attempts === 0)) deliverEvent(s, ev, (c) => c.attempts === 0)
  for (const id of Object.keys(SUBSCRIBERS)) if (!busOf(s).events.some((e) => e.copies.some((c) => c.sub === id && c.status === 'dead'))) resolve(s, `dlq:${id}`, `Dead letters replayed and delivered at ${stampOf(s.clock)}.`)
  return { state: s, replayed }
}

// ---------- the read model ----------

const STATUS_TEXT = { origin: 'Posted by the source system', sync: 'Written by the API call', delivered: 'Delivered', waiting: 'Waiting', retrying: 'Retrying', dead: 'Dead-lettered', lost: 'Lost (deleted by topic retention)' }
// The events about an order, an article or a customer, newest first, with where each copy landed:
// eventsFor(state, { orderId } | { sku } | { customerId } | { type } | {}) ->
//   [{ id, type, title, t, when, cid, source, topic, partition, offset, key, produced, payload,
//      copies: [{ sub, system, name, product, app, via, status, statusText, attempts, record, error, at, byLab, deadLetter, incident }] }]
export function eventsFor(state, filter = {}) {
  const list = state?.eventBus?.events ?? []
  return list
    .filter((e) => (!filter.orderId || e.refs.orderId === filter.orderId) && (!filter.sku || e.refs.skus.includes(filter.sku)) && (!filter.customerId || e.refs.customerId === filter.customerId) && (!filter.type || e.type === filter.type) && (!filter.poId || e.refs.poId === filter.poId))
    .slice()
    .reverse()
    .map((e) => ({
      id: e.id,
      type: e.type,
      title: e.title,
      t: e.t,
      when: stampOf(e.t),
      cid: e.cid,
      source: e.source,
      topic: e.topic,
      partition: e.partition,
      offset: e.offset,
      key: e.key,
      produced: e.produced,
      payload: e.payload,
      copies: [
        { sub: 'kafka', system: 'kafka', name: `Kafka ${CLUSTER}`, product: 'Kafka', app: e.source.app, via: 'producer', status: e.produced ? 'delivered' : 'waiting', statusText: e.produced ? 'Published' : 'In the outbox', attempts: 1, record: e.produced ? { id: `${e.topic}/${e.partition}/${e.offset}`, text: `${e.topic} partition ${e.partition} offset ${e.offset}`, place: { product: 'Kafka' } } : null, error: null, at: e.t },
        ...e.copies.map((c) => ({ ...c, product: c.record?.place?.product ?? productOfSystem(c.system), statusText: STATUS_TEXT[c.status] ?? c.status })),
      ],
    }))
}
// how many copies are not delivered yet, per subscriber: { [sub]: { waiting, retrying, dead } }
export function backlog(state) {
  const out = {}
  for (const e of state?.eventBus?.events ?? [])
    for (const c of e.copies) {
      if (!c.sub || !['waiting', 'retrying', 'dead'].includes(c.status)) continue
      const x = (out[c.sub] ??= { waiting: 0, retrying: 0, dead: 0 })
      x[c.status] += 1
    }
  return out
}
// the event-to-system matrix of the catalogue: [{ type, title, topic, systems: [{ sub, system, name, origin, only }] }]
export const MATRIX = () => Object.entries(EVENTS).map(([type, d]) => ({ type, title: d.title, topic: d.topic, systems: subscribersOf(type).map((x) => ({ sub: x.id, system: x.system, name: x.name, origin: x.origin, only: Boolean(WHEN[x.id]) })) }))

// ---------- helpers for the callers ----------

// the payload of an order event from a shop order
export const orderPayload = (o, extra = {}) =>
  o && { orderId: o.orderId, customerId: o.customerId ?? 'C-7', channel: o.channel ?? 'web', fulfilment: o.fulfilment ?? 'delivery', status: o.status, items: (o.items ?? []).map((i) => ({ sku: i.sku, name: i.name, qty: i.qty, price: i.price })), total: o.total, currency: 'EUR', salesOrder: o.salesOrder ?? null, trackingId: o.trackingId ?? null, paymentId: o.orderId ? `PAY-${9002 + Number(String(o.orderId).slice(2)) - 3001}` : null, ...extra }
// the event of the stage of "After the order" or of a status the order moved to
export const STATUS_EVENTS = { PICKING: 'order.picked', IN_TRANSIT: 'order.shipped', READY: 'order.ready', DELIVERED: 'order.delivered', CANCELLED: 'order.cancelled', RETURNED: 'order.returned' }
// the events of an order whose status moved: the status event, and the capture of the money when the goods leave
// (unless the payment team captured it by hand before: pass the state to know)
export function statusEvents(order, status, extra = {}, state = null) {
  const type = status === 'DELIVERED' && atStore(order) ? 'order.collected' : STATUS_EVENTS[status]
  if (!type) return []
  const p = orderPayload({ ...order, status }, extra)
  const list = [{ type, payload: p }]
  const byHand = Boolean(state?.systemsOfRecord?.psp?.ops?.[p.paymentId]?.captured)
  if ((type === 'order.shipped' || type === 'order.collected') && !byHand) list.push({ type: 'payment.captured', payload: { ...p, amount: p.total } })
  return list
}
