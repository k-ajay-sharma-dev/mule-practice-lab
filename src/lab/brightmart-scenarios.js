// Guided scenarios of Brightmart: how the apps, the API layers and the systems hang together, learnt by doing. Each
// scenario is a list of steps the learner does in the real apps (web shop, phone, Operations, partner portal, handheld,
// Anypoint Platform and the system screens). Every step has a check(state, ctx) that reads the shared practice state to
// confirm the step was really done: an order, its status or hold, the SAP sales order, a record on Kafka, a row in SQL
// Server, a Salesforce task, a log line with the correlation ID, and so on.
//
// Pure. The progress of a scenario is kept in the practice state, so every tab sees it:
//   state.scenarios = { runs: { [scenarioId]: run } }
//   run = { start, seq, startedAt, answers: { [stepId]: text }, done: { [stepId]: clock }, completedAt }
//     start: the lab clock when the scenario was started; seq: the order numbers the shop had used then (orders of the
//     scenario are the ones placed after); done: the steps already confirmed, kept once seen (latchScenario), so a step
//     stays done when the world moves on (a hold that is released later, a queue that drains).
//
// The checks read the state defensively: a field another part of the lab renames makes a check say it cannot see the
// step yet, never throw.
//
// A step may have after(state): what the scenario itself does once the step is first seen done, such as taking a
// backend down for the steps that follow. tickScenarios applies it, once, in the tab that drives the background activity.
import { DECLINE_MODES } from './platform-shop.js'
import { capture, payments, setDeclineMode } from './brightmart-sor.js'
import { advance, MINUTE, setBackend, stopApp } from './platform.js'
import { serverOf, tablesOf } from './platform-db.js'
import { shopCall } from './brightmart-shop.js'
import { inventory } from './brightmart-control.js'
import { invoicesOf } from './brightmart-inbound.js'
import { zReportsOf } from './brightmart-pos.js'
import { caseOf, openCase, slaOf } from './brightmart-cases.js'

export const SCENARIO_ENV = 'Sandbox' // the environment of the Brightmart apps
const FIRST_ORDER = 3001
const SQL = 'brightmart-sql'

// ---------- reading the state ----------

const norm = (v) => String(v ?? '').trim().replace(/^["'`]+|["'`]+$/g, '').trim().toLowerCase()
const noZeros = (v) => norm(v).replace(/^0+(?=.)/, '')
const list = (v) => (Array.isArray(v) ? v : [])
export const orderNo = (o) => {
  const n = Number(String(o?.orderId ?? '').replace(/^O-/, ''))
  return Number.isFinite(n) ? n - FIRST_ORDER : null
}
const ordersOf = (state) => list(state?.shop?.orders)
const LEARNER = 'C-7' // the learner's customer; the background traffic orders as other customers
// the learner's orders placed since the scenario started, oldest first
export function ordersSince(state, run) {
  if (!run) return []
  return ordersOf(state).filter((o) => {
    if (o?.customerId && o.customerId !== LEARNER) return false
    const n = orderNo(o)
    return n !== null && n >= 0 ? n >= (run.seq ?? 0) : (o.placedAt ?? -1) >= (run.start ?? 0)
  })
}
const atStore = (o) => o?.fulfilment === 'pickup' || o?.fulfilment === 'curbside'
const byCarrier = (o) => o && !atStore(o)
// how far an order has come: a cancelled one nowhere
const RANK = { CONFIRMED: 0, PICKING: 1, READY: 2, IN_TRANSIT: 2, DELIVERED: 3, RETURNED: 4 }
const rankOf = (o) => RANK[o?.status] ?? -1
const reached = (o, status) => rankOf(o) >= RANK[status]
const statusWords = (o) => String(o?.status ?? 'unknown').replace(/_/g, ' ').toLowerCase()

export const appIn = (state, name) => list(state?.apps).find((a) => a.name === name && a.env === SCENARIO_ENV) ?? null
const appStatus = (state, name) => appIn(state, name)?.status ?? 'not deployed'
const running = (state, name) => appStatus(state, name) === 'Running'

// the business events of brightmart-events.js, read from the state itself: { type, t, cid, payload, copies }
export function busEvents(state, { type, orderId, sku, since = -Infinity } = {}) {
  return list(state?.eventBus?.events).filter((e) => {
    if (!e || (e.t ?? 0) < since) return false
    if (type && (Array.isArray(type) ? !type.includes(e.type) : e.type !== type)) return false
    const p = e.payload ?? {}
    if (orderId && (e.refs?.orderId ?? p.orderId) !== orderId) return false
    if (sku && !(list(e.refs?.skus).includes(sku) || p.sku === sku || list(p.items).some((i) => i?.sku === sku))) return false
    return true
  })
}
const copyOf = (e, sub) => list(e?.copies).find((c) => c?.sub === sub) ?? null

// the calls an app of the console answered: state.events of kind 'in'
const calls = (state, apps, path, since = -Infinity) => list(state?.events).filter((e) => e?.k === 'in' && apps.includes(e.app) && e.env === SCENARIO_ENV && e.p === path && (e.t ?? 0) >= since)
const SHOP_APPS = ['web-shop-exp-api', 'mobile-app-exp-api']

const queueOf = (state, name) => list(state?.queues).find((q) => q.name === name) ?? null
const messageId = (orderId) => `m-shop-${orderId}`

function sqlRows(state, table) {
  try {
    return list(tablesOf(serverOf(state, SQL))?.[table]?.rows)
  } catch {
    return []
  }
}
const jobOf = (state, orderId) => state?.systemsOfRecord?.wms?.jobs?.[orderId] ?? null
const STAGES = ['to do', 'waved', 'picking', 'picked', 'packed', 'shipped']
const stageAtLeast = (job, stage) => STAGES.indexOf(job?.stage) >= STAGES.indexOf(stage)
const salesOrderOf = (state, o) => (o?.salesOrder ? (state?.sap?.orders?.[o.salesOrder] ?? null) : null)

// a check answers { ok, detail }
const yes = (detail = '') => ({ ok: true, detail })
const no = (detail = '') => ({ ok: false, detail })

// ---------- links ----------

const SHOP = { label: 'Web shop', href: '#/shop' }
const PHONE = { label: 'Mobile app', href: '#/phone' }
const HANDHELD = { label: 'Handheld', href: '#/handheld' }
const JOURNEY = { label: 'After the order', href: '#/platform-lab?apps=journey' }
const ops = (module, label) => ({ label: `Operations: ${label}`, href: `#/ops/${module}` })
const partners = (module, label) => ({ label: `Partner portal: ${label}`, href: `#/partners/${module}` })
const logs = (app) => ({ label: `Logs of ${app}`, place: { product: 'Runtime Manager', app, tab: 'Logs' } })
const product = (name, extra = {}) => ({ label: name, place: { product: name, ...extra } })
const RUNTIME = { label: 'Runtime Manager', place: { product: 'Runtime Manager' } }

// ---------- the scenarios ----------

// the first order of the scenario that fits
const firstOrder = (fits = () => true) => (state, ctx) => ctx.orders.find(fits) ?? null

const placed = (what, fits, words) => (state, ctx) => {
  const o = ctx.subject
  if (o) return yes(`Order ${o.orderId} placed: ${o.items?.length ?? 0} article(s), EUR ${Number(o.total ?? 0).toFixed(2)}, ${o.fulfilment ?? 'delivery'}, ${statusWords(o)}.`)
  const other = ctx.orders.find((x) => !fits(x))
  return no(other ? `Order ${other.orderId} is not ${words}. Place one that is.` : `No ${what} since the scenario started.`)
}

const ONE_ORDER = {
  id: 'one-order',
  title: 'Follow one order end to end',
  level: 'Start here',
  summary: 'Place an order as the customer and follow it through every layer and system: the API calls, SAP, Kafka, the warehouse, the carrier and the reporting copy.',
  roles: ['Customer (web shop)', 'tomas.reyes, Warehouse operator', 'lena.dorsey, Operations administrator'],
  subject: firstOrder(byCarrier),
  steps: [
    {
      id: 'place',
      title: 'Place a home delivery order in the web shop',
      do: 'Open the web shop, put two or three articles in the basket, choose Home delivery and pay.',
      open: [SHOP],
      hint: 'Any articles will do. Pay with the card that is filled in. Pick up in store does not count here: this order goes by carrier.',
      behind: 'The shop calls its Experience API, web-shop-exp-api, POST /checkout. It hands the order to the Process API orders-prc-api, which calls the System APIs: customers-sys-api (Salesforce), inventory-sys-api (SAP creates a sales order and reserves the stock), payments-sys-api (the payment provider authorises the card), orders-sys-api (order management) and notifications-sys-api (the confirmation mail). Then orders-prc-api publishes order.placed on the Kafka topic brightmart.orders.v1, and Salesforce, the reporting database, Snowflake and the event archive each take a copy through their own consumer group.',
      check: placed('home delivery order', byCarrier, 'for home delivery'),
    },
    {
      id: 'sap',
      title: 'Find the SAP sales order',
      do: 'Open SAP, transaction VA03 (or the order in Operations), and type the number of the sales order SAP created for your order.',
      open: [product('SAP', { tcode: 'VA03' }), ops('orders', 'Orders')],
      ask: { label: 'SAP sales order number', placeholder: 'for example 12004' },
      hint: 'Operations > Orders > your order shows the sales order. In SAP, VA03 with no number lists the newest sales orders; customer C-7 is Mara Quinn.',
      behind: 'inventory-sys-api is the only door to SAP: it called the SAP function that creates the sales order, so the stock is reserved in the ERP, not in the shop. The shop and the phone show what SAP has available, so both channels sell from one figure.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o?.salesOrder) return no(o ? `Order ${o.orderId} has no SAP sales order: was inventory-sys-api running?` : 'Place the order first.')
        if (!ctx.answer('sap')) return no('Type the number you found.')
        return noZeros(ctx.answer('sap')) === noZeros(o.salesOrder) ? yes(`Sales order ${o.salesOrder} reserves the stock of ${o.orderId}${salesOrderOf(state, o) ? ' in SAP' : ''}.`) : no('That is not the sales order of your order. Look again.')
      },
    },
    {
      id: 'kafka',
      title: 'Follow the correlation ID',
      do: 'Open Kafka, topic brightmart.orders.v1, and find the record keyed by your order number. Type the x-correlation-id of its headers. Then look for the same ID in the logs of web-shop-exp-api, orders-prc-api and inventory-sys-api.',
      open: [product('Kafka'), logs('orders-prc-api'), logs('web-shop-exp-api')],
      ask: { label: 'Correlation ID', placeholder: 'for example 52e8bf29-c7a1-11f1' },
      hint: 'The record key is the order number (O-30..). Its headers carry ce-type com.brightmart.order.placed and x-correlation-id. The log lines start with event:<correlation ID>.',
      behind: 'web-shop-exp-api gave the request a correlation ID and every API it called passed it on, so one ID finds the call in the logs of all three layers. The event on Kafka carries the same ID, so the copies in Salesforce, SQL Server and Snowflake can be traced back to the click in the shop.',
      check: (state, ctx) => {
        const o = ctx.subject
        const e = o && busEvents(state, { type: 'order.placed', orderId: o.orderId })[0]
        if (!e) return no(o ? `No order.placed event for ${o.orderId} yet.` : 'Place the order first.')
        if (!ctx.answer('kafka')) return no('Type the correlation ID you found.')
        if (norm(ctx.answer('kafka')) !== norm(e.cid)) return no('That is not the correlation ID of the order.placed record.')
        const seen = ['web-shop-exp-api', 'orders-prc-api', 'inventory-sys-api'].filter((a) => list(appIn(state, a)?.logs).some((l) => String(l?.text).includes(e.cid)))
        return yes(`Right. ${seen.length ? `Log lines with it: ${seen.join(', ')}.` : 'The log lines have rolled over since.'}`)
      },
    },
    {
      id: 'ship',
      title: 'Pick, pack and ship it',
      do: 'Sign in to Operations as tomas.reyes (Warehouse operator). In Warehouse, put the order in a wave and release it, confirm the picks, pack it and ship it. The handheld does the same on the floor.',
      as: 'tomas.reyes',
      open: [ops('warehouse', 'Warehouse'), HANDHELD],
      hint: 'Warehouse > orders to wave > Create wave, then Release. Each order line is picked from its bin. Pack asks for cartons and a weight. Ship puts it in transit.',
      behind: 'Operations calls the warehouse management system through warehouse-sys-api. Shipping posts the goods issue in SAP: the stock leaves the books and the sales order is delivered. order.shipped goes out on Kafka: SAP gets the outbound delivery, Partner Manager sends an EDI 856 ship notice to the carrier Bayline Logistics, the carrier system (Oracle BRIGHTMART.SHIPMENTS) gets the parcel, and payment.captured takes the money now that the goods have left.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        if (reached(o, 'IN_TRANSIT')) {
          const so = salesOrderOf(state, o)
          return yes(`Order ${o.orderId} is ${statusWords(o)}.${so?.goodsIssued ? ` SAP posted the goods issue of sales order ${o.salesOrder}.` : ''}`)
        }
        return no(`Order ${o.orderId} is ${statusWords(o)}${o.hold ? `, on hold (${o.hold.reason})` : ''}.${jobOf(state, o.orderId)?.stage ? ` Warehouse stage: ${jobOf(state, o.orderId).stage}.` : ''}`)
      },
    },
    {
      id: 'deliver',
      title: 'The carrier delivers it',
      do: 'Sign in to Operations as lena.dorsey. In Shipments, scan the parcel Out for delivery, then Delivered with the name of who signed.',
      as: 'lena.dorsey',
      open: [ops('shipments', 'Shipments')],
      hint: 'Shipments > your parcel > Scan. Delivered asks who received it: Mara Quinn.',
      behind: 'The carrier scans reach Brightmart through carriers-sys-api. order.delivered on Kafka gives Salesforce a task on the account (and the loyalty points), stores the proof of delivery in S3 with a message on SQS, marks the shipment DELIVERED in Oracle and adds a row to the reporting database and Snowflake.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        return o.status === 'DELIVERED' ? yes(`Order ${o.orderId} is delivered.`) : no(`Order ${o.orderId} is ${statusWords(o)}.`)
      },
    },
    {
      id: 'report',
      title: 'Count the reporting copies',
      do: `Open Databases, server ${SQL}, and run: SELECT COUNT(*) FROM dbo.order_events WHERE order_id = '<your order>'. Type the count.`,
      open: [product('Databases', { server: SQL }), product('Snowflake')],
      ask: { label: 'Rows in dbo.order_events', placeholder: 'a number' },
      hint: 'One row per business event of the order: placed, picked, packed, shipped, payment captured, delivered. Snowflake has the same rows in BRIGHTMART_DW.EVENTS.FACT_ORDER_EVENTS.',
      behind: 'Nobody wrote these rows by hand and the shop never reads them. The reporting consumer group of Kafka copies every order event into SQL Server, like change data capture, so reports and finance see the order without slowing down a single customer.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const rows = sqlRows(state, 'dbo.order_events').filter((r) => r.order_id === o.orderId).length
        if (!rows) return no(`dbo.order_events has no rows for ${o.orderId} yet.`)
        if (!ctx.answer('report')) return no('Type the count the query gave.')
        return Number(norm(ctx.answer('report'))) === rows ? yes(`${rows} rows: one for each event of ${o.orderId}.`) : no('That is not the count the table has now. Run the query again.')
      },
    },
  ],
}

const WHERE_IS_MY_ORDER = {
  id: 'where-is-my-order',
  title: 'Customer service: "Where is my order?"',
  level: 'Service',
  summary: 'An order is held in order management. The customer sees it stuck, the agent finds why in Salesforce and releases it, and the warehouse can pick it again.',
  roles: ['Customer (web shop or phone)', 'priya.shah, Customer service agent', 'tomas.reyes, Warehouse operator'],
  subject: firstOrder(),
  steps: [
    {
      id: 'place',
      title: 'Place an order',
      do: 'Place an order in the web shop or the mobile app, any articles, any delivery.',
      open: [SHOP, PHONE],
      hint: 'Both apps use the same Process APIs, so the order lands in the same systems.',
      behind: 'web-shop-exp-api (or mobile-app-exp-api) > orders-prc-api > customers, inventory, payments and orders System APIs. Two Experience APIs, one Process API: the channel differs, the business logic is the same.',
      check: placed('order', () => true, ''),
    },
    {
      id: 'hold',
      title: 'Put the order on hold',
      do: 'Sign in to Operations as priya.shah. In Orders, open the order and put it on hold with the reason "Address check".',
      as: 'priya.shah',
      open: [ops('orders', 'Orders')],
      hint: 'Orders > your order > Hold. The reason you pick is what the customer service team will see later.',
      behind: 'Operations calls order management through orders-sys-api, which writes "OMS event order.held". The event order.held goes out on Kafka: Salesforce gets a high priority task on the account, the reporting database and the archive get a copy. The warehouse management system will not put a held order in a wave.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const e = busEvents(state, { type: 'order.held', orderId: o.orderId })[0]
        return e || o.hold ? yes(`Order ${o.orderId} is on hold: ${e?.payload?.reason ?? o.hold?.reason ?? 'no reason'}.`) : no(`Order ${o.orderId} is not on hold.`)
      },
    },
    {
      id: 'track',
      title: 'The customer tracks the order',
      do: 'Back in the web shop (or the phone), open My account > Orders and track the order. It does not move.',
      open: [SHOP, PHONE],
      hint: 'The tracking page calls the API every time you open it. The status stays Confirmed while the order is held.',
      behind: 'web-shop-exp-api GET /orders/{id}/tracking calls shipments-prc-api, which reads orders-sys-api and carriers-sys-api. The customer sees what order management says: no parcel yet, the hold itself is internal.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const held = busEvents(state, { type: 'order.held', orderId: o.orderId })[0]
        const since = held?.t ?? ctx.run.start
        return calls(state, SHOP_APPS, `/orders/${o.orderId}/tracking`, since).length ? yes(`The customer tracked ${o.orderId}.`) : no(`No tracking call for ${o.orderId} since the hold.`)
      },
    },
    {
      id: 'reason',
      title: 'Find why it is stuck',
      do: 'As the agent, look up the customer Mara Quinn in Salesforce, Sandbox org (or Operations > Customers). The newest task tells why the order is held. Type the reason.',
      open: [product('Salesforce', { org: 'Sandbox' }), ops('customers', 'Customers')],
      ask: { label: 'Reason of the hold', placeholder: 'as the task says it' },
      hint: 'Open Salesforce in the Sandbox org (the org list at the top; the apps write there, Production stays empty). Under Accounts, scroll below the account list to Activity History: the task "Order O-30.. on hold: ..." on Mara Quinn.',
      behind: 'The agent works in the CRM, not in order management. Salesforce knows about the hold because its consumer group (crm-activity-sync, run by customers-sys-api) took the order.held event from Kafka and wrote a task. One event, many systems kept in step.',
      check: (state, ctx) => {
        const o = ctx.subject
        const e = o && busEvents(state, { type: 'order.held', orderId: o.orderId })[0]
        const reason = norm(e?.payload?.reason ?? o?.hold?.reason)
        if (!reason) return no('Put the order on hold first.')
        if (!ctx.answer('reason')) return no('Type the reason you found.')
        return norm(ctx.answer('reason')).includes(reason) || (norm(ctx.answer('reason')).length > 3 && reason.includes(norm(ctx.answer('reason')))) ? yes(`The order is held for "${e?.payload?.reason ?? o.hold?.reason}".`) : no('That is not the reason on the task.')
      },
    },
    {
      id: 'release',
      title: 'Release the hold',
      do: 'In Operations > Orders, release the hold of the order.',
      as: 'priya.shah',
      open: [ops('orders', 'Orders')],
      hint: 'Orders > your order > Release.',
      behind: 'orders-sys-api writes "OMS event order.released" and order.released goes to Salesforce, reporting and the archive. Order management is the system of record for the hold; everyone else hears about it.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const held = busEvents(state, { type: 'order.held', orderId: o.orderId })[0]
        const freed = busEvents(state, { type: 'order.released', orderId: o.orderId, since: held?.t ?? ctx.run.start })[0]
        return freed && !o.hold ? yes(`Order ${o.orderId} is released.`) : no(o.hold ? `Order ${o.orderId} is still on hold.` : 'No release since the hold.')
      },
    },
    {
      id: 'moves',
      title: 'The warehouse picks it',
      do: 'Sign in as tomas.reyes and release a wave with the order in Warehouse (or on the handheld: Pick > release work).',
      as: 'tomas.reyes',
      open: [ops('warehouse', 'Warehouse'), HANDHELD],
      hint: 'A held order was skipped by every wave. Now it can go into one.',
      behind: 'warehouse-sys-api releases the wave and the order goes to Picking. order.picked goes to reporting, Snowflake and the archive, and the customer tracking now shows Picking.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        return reached(o, 'PICKING') ? yes(`Order ${o.orderId} is ${statusWords(o)}.`) : no(`Order ${o.orderId} is ${statusWords(o)}.`)
      },
    },
  ],
}

const declined = (state, ctx) => busEvents(state, { type: 'payment.declined', since: ctx.run.start })
const modeOf = (id) => DECLINE_MODES.find((m) => m.id === id) ?? null
const PAYMENT_DECLINED = {
  id: 'payment-declined',
  title: 'Payment declined at checkout, and fixed',
  level: 'Service',
  summary: 'Starting this scenario sets the payment provider of Sandbox to decline cards. The customer cannot pay; you find why, put the provider right and the customer pays.',
  roles: ['Customer (web shop)', 'lena.dorsey, Operations administrator'],
  setup: (state) => {
    const r = setDeclineMode(state, 'insufficient_funds')
    return r.ok ? r.state : state
  },
  steps: [
    {
      id: 'try',
      title: 'The customer tries to pay',
      do: 'Fill a basket in the web shop and pay. The card is declined.',
      open: [SHOP],
      hint: 'The shop shows the answer of the payment provider. Nothing is ordered.',
      behind: 'web-shop-exp-api > orders-prc-api > payments-sys-api, which answers 402 DECLINED. orders-prc-api stops there: no SAP sales order, no stock reserved, nothing for the warehouse. payments-sys-api publishes payment.declined on brightmart.payments.v1: Salesforce gets a high priority task, the reporting database and Snowflake a row, and the Splunk SIEM an audit event.',
      check: (state, ctx) => {
        const e = declined(state, ctx)[0]
        return e ? yes(`Declined: ${e.payload?.message || e.payload?.reason || 'the card was declined'}.`) : no('No declined payment since the scenario started.')
      },
    },
    {
      id: 'find',
      title: 'Find the reason',
      do: 'Find why the card was declined: the task in Salesforce, the logs of payments-sys-api, or Splunk. Type the reason the provider gave.',
      open: [product('Salesforce', { org: 'Sandbox' }), logs('payments-sys-api'), product('Splunk')],
      ask: { label: 'Decline reason', placeholder: 'the reason or its code' },
      hint: 'The task on Mara Quinn reads "Payment declined for O-30..: <reason>". The provider answer carries the same reason.',
      behind: 'Each system tells a part of the story: the API log has the 402, Salesforce has the task for the agent, Splunk has the audit event. They all carry the same correlation ID.',
      check: (state, ctx) => {
        const e = declined(state, ctx)[0]
        if (!e) return no('Let the customer try to pay first.')
        if (!ctx.answer('find')) return no('Type the reason you found.')
        const reason = String(e.payload?.reason ?? '')
        const code = modeOf(reason)?.name.match(/\((\d+)\)/)?.[1]
        const a = norm(ctx.answer('find')).replace(/[_\s]+/g, ' ')
        const fits = [reason, reason.replace(/_/g, ' '), code].filter(Boolean).some((x) => a.includes(norm(x).replace(/[_\s]+/g, ' ')))
        return fits ? yes(`The provider said ${reason.replace(/_/g, ' ')}${code ? ` (${code})` : ''}.`) : no('That is not the reason the provider gave.')
      },
    },
    {
      id: 'fix',
      title: 'Put the provider right',
      do: 'Sign in to Operations as lena.dorsey (only an operations administrator can change the provider settings). In Payments, open Provider settings and set the test setting of the provider back to "Off: approve payments".',
      as: 'lena.dorsey',
      open: [ops('payments', 'Payments')],
      hint: 'Payments has the provider test settings. In real life the customer would use another card; here the provider itself is switched back.',
      behind: 'The setting lives in the payment provider, behind payments-sys-api. Nothing in the shop or the Experience API changes: the System API is the only thing that talks to the provider.',
      check: (state, ctx) => {
        const mode = state?.systemsOfRecord?.psp?.declineMode ?? 'none'
        if (!declined(state, ctx).length) return no('Let the customer try to pay first.')
        return mode === 'none' ? yes('The provider approves payments again.') : no(`The provider still declines (${modeOf(mode)?.name ?? mode}).`)
      },
    },
    {
      id: 'pay',
      title: 'The customer pays again',
      do: 'Pay the basket again in the web shop.',
      open: [SHOP],
      hint: 'The basket is still there.',
      behind: 'This time payments-sys-api authorises the card, inventory-sys-api creates the SAP sales order and order.placed goes out on Kafka. The declined attempt stays in the reporting database and Snowflake, so finance can count failed payments.',
      check: (state, ctx) => {
        const e = declined(state, ctx).at(-1)
        if (!e) return no('Let the customer try to pay first.')
        const o = ctx.orders.find((x) => (x.placedAt ?? 0) >= e.t)
        return o ? yes(`Order ${o.orderId} placed and paid.`) : no('No order placed since the declined payment.')
      },
    },
  ],
}

const subOf = (o) => list(o?.substitutionLog).find((x) => x?.outcome === 'substituted') ?? null
const CLICK_COLLECT = {
  id: 'click-collect',
  title: 'Click and collect, with a substitution',
  level: 'Store',
  summary: 'An order to pick up at the store. One article is not on the shelf, the picker takes a substitute, the customer is told and refunded the difference, and the store hands the bags over.',
  roles: ['Customer (web shop)', 'tomas.reyes, Warehouse operator', 'jade.murphy, Store associate'],
  subject: firstOrder(atStore),
  steps: [
    {
      id: 'place',
      title: 'Order for pickup, substitutions allowed',
      do: 'In the web shop put two or more articles in the basket (for example Bananas and a Sourdough Loaf), choose Pick up in store (or Curbside pickup), leave "Allow substitutions" on and pay.',
      open: [SHOP],
      hint: 'Substitutions are found in the same department and never cost more. Bananas have several alternatives in Fruit and veg.',
      behind: 'The same checkout as any order: web-shop-exp-api > orders-prc-api > the System APIs. The fulfilment method travels in the event: order.placed for a store order also reaches the store systems, through the Azure Service Bus topic retail-events and its subscription store-fulfilment.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no(ctx.orders.length ? 'That order is not for pickup. Place one with Pick up in store or Curbside.' : 'No pickup order since the scenario started.')
        if (o.substitutions !== true) return no(`Order ${o.orderId} does not allow substitutions. Place another with the switch on.`)
        if ((o.items?.length ?? 0) < 2 && !subOf(o)) return no(`Order ${o.orderId} has one article: with nothing left after a missing line it would be cancelled. Place one with two or more.`)
        return yes(`Order ${o.orderId}: ${o.fulfilment}, substitutions allowed, ${o.items.length} articles.`)
      },
    },
    {
      id: 'wave',
      title: 'The warehouse starts picking',
      do: 'Sign in to the handheld (or Operations > Warehouse) as tomas.reyes and release the work: the order goes to Picking.',
      as: 'tomas.reyes',
      open: [HANDHELD, ops('warehouse', 'Warehouse')],
      hint: 'Handheld > Pick > release the waiting orders.',
      behind: 'warehouse-sys-api plans and releases a wave in the warehouse management system. order.picked will follow once every line is in the tote.',
      check: (state, ctx) => (ctx.subject ? (reached(ctx.subject, 'PICKING') ? yes(`Order ${ctx.subject.orderId} is ${statusWords(ctx.subject)}.`) : no(`Order ${ctx.subject.orderId} is ${statusWords(ctx.subject)}.`)) : no('Place the order first.')),
    },
    {
      id: 'short',
      title: 'One article is not on the shelf',
      do: 'While picking, report one line as not found (handheld: Short, or Operations > Warehouse: Short pick).',
      as: 'tomas.reyes',
      open: [HANDHELD, ops('warehouse', 'Warehouse')],
      hint: 'Report the line that has alternatives (Bananas). A line without a suitable substitute is refunded instead.',
      behind: 'The warehouse tells order management, which picks a substitute of the same department at no higher price. payments-sys-api POST /refunds gives back the difference, notifications-sys-api mails the customer, and payment.refunded goes out on brightmart.payments.v1 to SAP, Salesforce, reporting and the SIEM.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const sub = subOf(o)
        if (sub) return yes(`${sub.name} replaced by ${sub.substitute?.name ?? 'a substitute'}${sub.refund ? `, EUR ${Number(sub.refund).toFixed(2)} back` : ''}.`)
        const refunded = list(o.substitutionLog).find((x) => x?.outcome === 'refunded')
        return no(refunded ? `${refunded.name} was refunded, not substituted: there was no suitable substitute. Report a line that has one, or start again.` : `No line of ${o.orderId} reported missing yet.`)
      },
    },
    {
      id: 'ready',
      title: 'Ready for pickup',
      do: 'Pick the remaining lines, pack the order and ship it: for a store order this means the bags wait at the store.',
      as: 'tomas.reyes',
      open: [HANDHELD, ops('warehouse', 'Warehouse')],
      hint: 'Handheld: Pick the rest, then Pack, then Load. Or the same buttons in Operations > Warehouse.',
      behind: 'warehouse-sys-api posts the goods issue in SAP and the order becomes Ready for pickup. order.ready goes to Salesforce, reporting, the archive and the store systems: the message waits in the Service Bus subscription store-fulfilment until the store system completes it.',
      check: (state, ctx) => (ctx.subject ? (reached(ctx.subject, 'READY') ? yes(`Order ${ctx.subject.orderId} is ${statusWords(ctx.subject)}.`) : no(`Order ${ctx.subject.orderId} is ${statusWords(ctx.subject)}.`)) : no('Place the order first.')),
    },
    {
      id: 'collect',
      title: 'Hand the bags over',
      do: 'Sign in to Operations as jade.murphy (Store associate). In Store, find the order and hand it over to the customer.',
      as: 'jade.murphy',
      open: [ops('store', 'Store')],
      hint: 'Store > the order > next step until it is collected. Curbside has one more step: the customer says "I\'m here".',
      behind: 'order.collected closes the order: SAP posts the billing, payment.captured takes the money for what was handed over (the refund of the substitution already left), and the reporting database and Snowflake get the last rows.',
      check: (state, ctx) => (ctx.subject ? (ctx.subject.status === 'DELIVERED' ? yes(`Order ${ctx.subject.orderId} is collected.`) : no(`Order ${ctx.subject.orderId} is ${statusWords(ctx.subject)}.`)) : no('Place the order first.')),
    },
  ],
}

const ediOf = (state, o) => {
  const e = o && busEvents(state, { type: 'order.shipped', orderId: o.orderId })[0]
  return copyOf(e, 'edi')
}
const HANDHELD_WAVE = {
  id: 'handheld-wave',
  title: 'Wave, pick, pack and ship on the handheld',
  level: 'Warehouse',
  summary: 'The warehouse floor: release a wave, pick each line by bin, pack at the station and load the parcel. Then find the EDI ship notice the carrier got.',
  roles: ['Customer (web shop or phone)', 'tomas.reyes, Warehouse operator (handheld)'],
  subject: firstOrder(byCarrier),
  steps: [
    {
      id: 'place',
      title: 'Place a home delivery order',
      do: 'Place an order for home delivery in the web shop or the mobile app.',
      open: [SHOP, PHONE],
      hint: 'Two or three articles make the pick walk more interesting.',
      behind: 'orders-prc-api creates the order in every system; the warehouse management system now has an order to do.',
      check: placed('home delivery order', byCarrier, 'for home delivery'),
    },
    {
      id: 'release',
      title: 'Release the wave',
      do: 'Open the handheld, sign in as tomas.reyes and choose Pick: release the work waiting.',
      as: 'tomas.reyes',
      open: [HANDHELD],
      hint: 'Pick shows "to release" when orders wait. The release makes the pick tasks.',
      behind: 'The handheld talks to the warehouse management system through warehouse-sys-api: a wave is planned and released, the order moves to Picking, and the pick tasks come in walking order, by bin.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const job = jobOf(state, o.orderId)
        return job?.wave && reached(o, 'PICKING') ? yes(`Order ${o.orderId} is in wave ${job.wave}.`) : no(`Order ${o.orderId} is not in a released wave yet.`)
      },
    },
    {
      id: 'pick',
      title: 'Pick every line',
      do: 'Walk the pick list: scan the bin, scan the article, confirm the quantity, for each line of the order.',
      as: 'tomas.reyes',
      open: [HANDHELD],
      hint: 'The trigger button scans what is on the screen; you can also type the bin (like F-01-1) and the article (like H-500).',
      behind: 'Each confirmed pick is a line in the log of warehouse-sys-api ("WMS pick confirmed"). When the last line is picked, order.picked goes to reporting, Snowflake and the archive.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const job = jobOf(state, o.orderId)
        return stageAtLeast(job, 'picked') ? yes(`Every line of ${o.orderId} is picked.`) : no(`${list(job?.picked).length} of ${o.items?.length ?? 0} lines picked.`)
      },
    },
    {
      id: 'pack',
      title: 'Pack it',
      do: 'Go to Pack, scan the order at PACK-01 and enter the cartons and the weight.',
      as: 'tomas.reyes',
      open: [HANDHELD],
      hint: 'The weight is suggested; you can change it.',
      behind: 'warehouse-sys-api records the cartons and weight; order.packed goes to reporting and the archive. The weight travels on to the carrier with the ship notice.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const job = jobOf(state, o.orderId)
        return stageAtLeast(job, 'packed') ? yes(`Packed${job.cartons ? `: ${job.cartons} carton(s), ${job.weight} kg` : ''}.`) : no(`Order ${o.orderId} is not packed yet.`)
      },
    },
    {
      id: 'ship',
      title: 'Load and ship',
      do: 'Go to Load, scan the order at its dock and confirm: the parcel leaves.',
      as: 'tomas.reyes',
      open: [HANDHELD],
      hint: 'Home delivery loads at DOCK-01.',
      behind: 'Shipping posts the goods issue in SAP (the stock leaves the books) and the order is In transit. order.shipped fans out on Kafka: SAP gets the outbound delivery, Oracle BRIGHTMART.SHIPMENTS the parcel, Partner Manager sends an X12 856 to Bayline Logistics, and payment.captured takes the money.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const so = salesOrderOf(state, o)
        return reached(o, 'IN_TRANSIT') ? yes(`Order ${o.orderId} left the dock${so?.goodsIssued ? `; SAP posted the goods issue of ${o.salesOrder}` : ''}.`) : no(`Order ${o.orderId} is ${statusWords(o)}.`)
      },
    },
    {
      id: 'edi',
      title: 'Find the ship notice the carrier got',
      do: 'Open Partner Manager, find the X12 856 sent to Bayline Logistics for your order and type its interchange control number.',
      open: [product('Partner Manager'), logs('edi-sys-api')],
      ask: { label: 'Interchange control number', placeholder: 'the ISA13 number' },
      hint: 'Partner Manager > tracking: the newest 856 to Bayline Logistics. The ISA segment ends with the control number; leading zeros do not matter.',
      behind: 'The carrier is not called by the handheld. The edi-outbound consumer group (edi-sys-api) took order.shipped from Kafka and Partner Manager turned it into an EDI 856 for the partner. That is how B2B partners hear about business events.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const c = ediOf(state, o)
        if (!c) return no('No ship notice for the order yet: ship it first.')
        if (c.status !== 'delivered') return no(`The ship notice is ${c.status}${c.error ? `: ${c.error}` : ''}.`)
        const isa = String(c.record?.text ?? '').match(/interchange ([^,\s]+)/)?.[1]
        if (!ctx.answer('edi')) return no('Type the control number you found.')
        return isa && noZeros(ctx.answer('edi')) === noZeros(isa) ? yes(`856 interchange ${isa} to Bayline Logistics.`) : no('That is not the control number of the 856 of your order.')
      },
    },
  ],
}

const poSince = (state, run) =>
  Object.values(state?.sap?.pos ?? {})
    .filter((p) => (p?.t ?? -1) >= (run?.start ?? 0))
    .sort((a, b) => (a.t ?? 0) - (b.t ?? 0))[0] ?? null
const poSku = (po) => po?.items?.[0]?.matnr ?? null
const putawayOf = (state, po) => list(state?.handheld?.putaway).filter((t) => t?.poId === po?.ebeln)
const SUPPLIER_DELIVERY = {
  id: 'supplier-delivery',
  title: 'Supplier delivery: from purchase order to the shelf of the shop',
  level: 'Supply chain',
  summary: 'Brightmart orders from Northwind Supplies, the supplier announces the truck, the warehouse receives and puts the pallet away, and the shop can sell the stock.',
  roles: ['tomas.reyes or ana.kowalski (Operations, Inventory)', 'accounts@northwindsupplies.example, Supplier (Partner portal)', 'tomas.reyes (handheld)', 'Customer (web shop)'],
  subject: (state, ctx) => poSince(state, ctx.run),
  steps: [
    {
      id: 'po',
      title: 'Order from the supplier',
      do: 'Sign in to Operations as tomas.reyes (or ana.kowalski). In Inventory, choose a low article (Ground Coffee runs low) and order from the supplier.',
      as: 'tomas.reyes',
      open: [ops('inventory', 'Inventory')],
      hint: 'Inventory > the article > Replenish. The quantity suggested fills it up to three times its reorder point.',
      behind: 'Operations calls the Process API purchasing-prc-api. It creates the purchase order in SAP through purchase-orders-sys-api and sends it to Northwind as an X12 850 through edi-sys-api and Partner Manager (AS2). purchase-order.created goes out on brightmart.purchasing.v1 to reporting, Snowflake and the archive.',
      check: (state, ctx) => {
        const po = ctx.subject
        return po ? yes(`Purchase order ${po.ebeln}: ${po.items?.map((i) => `${i.qty} x ${i.matnr}`).join(', ')}.`) : no('No purchase order in SAP since the scenario started.')
      },
    },
    {
      id: 'asn',
      title: 'The supplier sends the shipping notice',
      do: 'In another tab, sign in to the Partner portal as accounts@northwindsupplies.example. In Supply, open the purchase order and send a shipping notice.',
      as: 'accounts@northwindsupplies.example',
      open: [partners('supply', 'Supply')],
      hint: 'Supply > the purchase order > Send shipping notice: the cartons and the day the truck arrives.',
      behind: 'The supplier uses its own Experience API, supplier-exp-api, POST /asn. It goes to purchasing-prc-api, which plans the goods-in task: a message on the ActiveMQ queue WAREHOUSE.TASKS that the warehouse reads.',
      check: (state, ctx) => {
        const po = ctx.subject
        if (!po) return no('Create the purchase order first.')
        const sent = list(state?.supply?.records).some((r) => r?.op === 'send-asn' && r.ok && String(r.values?.poId).trim() === po.ebeln)
        const task = list(state?.jms?.brokers?.['brightmart-artemis']?.queues?.['WAREHOUSE.TASKS']?.messages).some((m) => String(m?.body).includes(`"po":"${po.ebeln}"`) && String(m?.body).includes('GOODS_IN'))
        return sent || task ? yes(`Shipping notice for ${po.ebeln} received; the goods-in task is on WAREHOUSE.TASKS.`) : no(`No shipping notice for ${po.ebeln} yet.`)
      },
    },
    {
      id: 'receive',
      title: 'Receive the delivery',
      do: 'On the handheld as tomas.reyes, choose Receive: scan the purchase order and the article and enter the quantity that arrived.',
      as: 'tomas.reyes',
      open: [HANDHELD],
      hint: 'You cannot receive more than was ordered. The pallet gets a licence plate (LP...) for the putaway.',
      behind: 'warehouse-sys-api posts the goods receipt in SAP (movement type 101 against the purchase order): unrestricted stock goes up and the purchase order is received. stock.received goes out on brightmart.inventory.v1 to the reporting database (dbo.stock_movements), Snowflake and the archive.',
      check: (state, ctx) => {
        const po = ctx.subject
        if (!po) return no('Create the purchase order first.')
        return po.received ? yes(`${po.receivedQty ?? ''} received on ${po.ebeln}; SAP now has ${state?.sap?.materials?.[poSku(po)]?.unrestricted ?? '?'} of ${poSku(po)}.`) : no(`Purchase order ${po.ebeln} is not received yet.`)
      },
    },
    {
      id: 'putaway',
      title: 'Put the pallet away',
      do: 'On the handheld choose Putaway: scan the pallet and the bin it goes to.',
      as: 'tomas.reyes',
      open: [HANDHELD],
      hint: 'The task tells the bin. A wrong bin is refused.',
      behind: 'The stock was booked by the receipt; the putaway only moves it from the receiving door to its bin, and warehouse-sys-api logs "WMS putaway". Without it the pickers would not find the goods.',
      check: (state, ctx) => {
        const po = ctx.subject
        if (!po) return no('Create the purchase order first.')
        const tasks = putawayOf(state, po)
        if (!tasks.length) return no(po.received ? 'The goods were received without a pallet to put away: receive on the handheld, which makes the putaway task.' : 'Receive the delivery first.')
        const done = tasks.find((t) => t.done)
        return done ? yes(`Pallet ${done.lpn} is in ${done.to}.`) : no(`Pallet ${tasks[0].lpn} waits at ${tasks[0].from} for ${tasks[0].to}.`)
      },
    },
    {
      id: 'shop',
      title: 'The shop sells it',
      do: 'Open the article in the web shop (or the phone): it is in stock with the new quantity.',
      open: [SHOP, PHONE],
      hint: 'Search for the article or open its department. Opening the product page asks the APIs again.',
      behind: 'The product page calls web-shop-exp-api > catalog-prc-api, which asks products-sys-api (PIM), prices-sys-api and inventory-sys-api. The stock figure is what SAP has available now: no copy, no nightly job.',
      check: (state, ctx) => {
        const po = ctx.subject
        const done = po && putawayOf(state, po).find((t) => t.done)
        if (!done && !po?.received) return no('Receive the delivery first.')
        const since = done?.done ?? putawayOf(state, po)[0]?.t ?? ctx.run.start
        return calls(state, SHOP_APPS, `/products/${poSku(po)}`, since).length ? yes(`The customer saw ${poSku(po)}: ${state?.shop?.stock?.[poSku(po)] ?? 'in stock'} available.`) : no(`No one opened ${poSku(po)} in the shop since the goods arrived.`)
      },
    },
  ],
}

// the purchase orders since the scenario started, oldest first
const posSince = (state, run) =>
  Object.values(state?.sap?.pos ?? {})
    .filter((p) => (p?.t ?? -1) >= (run?.start ?? 0))
    .sort((a, b) => (a.t ?? 0) - (b.t ?? 0))
const lowSku = (ctx) => norm(ctx.answer('low')).toUpperCase()
const hasSku = (po, sku) => list(po?.items).some((i) => i?.matnr === sku)
// what is still to come on a purchase order (the confirmed quantity once the supplier confirmed)
const openQty = (po) => {
  const due = list(po?.items).reduce((n, i) => {
    const c = list(po?.confirmation?.lines).find((l) => l?.item === i.item || l?.sku === i.matnr)
    return n + (c ? Number(c.qty) || 0 : Number(i.qty) || 0)
  }, 0)
  return Math.max(0, due - (Number(po?.receivedQty) || 0))
}
const invoicesFor = (state, po) => {
  try {
    return invoicesOf(state).filter((x) => x?.poId === po?.ebeln)
  } catch {
    return []
  }
}
// the invoice above the purchase order price: blocked, or released since
const priceBlocked = (state, po) => invoicesFor(state, po).find((x) => list(x.reasons).includes('PRICE') && x.status !== 'REJECTED') ?? null
const SUPPLIER_INVOICE = {
  id: 'supplier-invoice',
  title: 'Supplier delivery end to end: confirmation, two deliveries and a blocked invoice',
  level: 'Supply chain',
  summary: 'An article runs low. Brightmart orders it, Northwind Supplies confirms and announces the truck, the warehouse receives it in two parts, and the invoice comes in above the agreed price: SAP blocks it until Finance releases it.',
  roles: ['tomas.reyes or ana.kowalski (Operations, Inventory)', 'accounts@northwindsupplies.example, Supplier (Partner portal)', 'tomas.reyes (handheld)', 'ben.osei, Finance analyst (Operations, Supplier invoices)'],
  // the newest purchase order of the scenario for the article found low
  subject: (state, ctx) => {
    const sku = lowSku(ctx)
    return sku ? (posSince(state, ctx.run).filter((p) => hasSku(p, sku)).at(-1) ?? null) : null
  },
  steps: [
    {
      id: 'low',
      title: 'Find an article that runs low',
      do: 'Sign in to Operations as tomas.reyes (or ana.kowalski) and open Inventory. Find an article at or below its reorder point and type its article number.',
      as: 'tomas.reyes',
      open: [ops('inventory', 'Inventory')],
      ask: { label: 'Article number', placeholder: 'for example H-500' },
      hint: 'Filter Inventory on Low or Out. Ground Coffee (H-500) usually runs low. Available is what SAP has free after the reservations of open orders.',
      behind: 'Inventory reads SAP through inventory-sys-api: unrestricted stock less what open sales orders reserve. The reorder point is the level at which the article must be ordered again; replenishment-nightly-job orders by itself at night, Operations can order now.',
      check: (state, ctx) => {
        const sku = lowSku(ctx)
        if (!sku) return no('Type the article number of an article that runs low.')
        const row = inventory(state).find((r) => r.sku === sku)
        if (!row) return no(`${sku} is not an article of Brightmart.`)
        if (row.status !== 'ok') return yes(`${row.name} (${sku}): ${row.available} available, reorder point ${row.reorderPoint}${row.onOrder ? `, ${row.onOrder} on order` : ''}.`)
        if (ctx.subject) return yes(`${row.name} (${sku}) is on purchase order ${ctx.subject.ebeln}.`)
        return no(`${row.name} has ${row.available} available, above its reorder point of ${row.reorderPoint}. Look for one marked Low or Out.`)
      },
    },
    {
      id: 'po',
      title: 'Order more from the supplier',
      do: 'In Inventory, open the article and order from the supplier (Replenish).',
      as: 'tomas.reyes',
      open: [ops('inventory', 'Inventory')],
      hint: 'The quantity suggested fills the article up to three times its reorder point. Keep it at 10 or more, so it can arrive in two parts.',
      behind: 'purchasing-prc-api creates the purchase order in SAP through purchase-orders-sys-api and sends it to Northwind as an X12 850 through edi-sys-api and Partner Manager. Inventory now shows the quantity as on order.',
      check: (state, ctx) => {
        const po = ctx.subject
        if (po) return yes(`Purchase order ${po.ebeln}: ${list(po.items).map((i) => `${i.qty} x ${i.matnr}`).join(', ')}.`)
        const other = posSince(state, ctx.run).at(-1)
        return no(other ? `Purchase order ${other.ebeln} is for ${list(other.items).map((i) => i.matnr).join(', ')}, not ${lowSku(ctx)}.` : 'No purchase order in SAP since the scenario started.')
      },
    },
    {
      id: 'confirm',
      title: 'The supplier confirms the order',
      do: 'In another tab, sign in to the Partner portal as accounts@northwindsupplies.example. In Supply, open the purchase order and confirm it.',
      as: 'accounts@northwindsupplies.example',
      open: [partners('supply', 'Supply')],
      hint: 'Supply > the purchase order > Confirm order. Confirm the quantity as ordered, or a lower one: the warehouse then expects what was confirmed.',
      behind: 'The portal calls supplier-exp-api; purchasing-prc-api records the order confirmation on the purchase order in SAP and publishes purchase-order.confirmed. An 855 that Northwind\'s own EDI system sent for the 850 is linked to it, not counted twice.',
      check: (state, ctx) => {
        const po = ctx.subject
        if (!po) return no('Order from the supplier first.')
        const c = po.confirmation
        if (!c) return no(`Purchase order ${po.ebeln} has no confirmation from the portal yet.`)
        if (c.status === 'RJ') return no(`Northwind rejected ${po.ebeln}: nothing will come. Order again in Inventory and confirm the new purchase order.`)
        return yes(`${po.ebeln} confirmed ${c.status === 'AC' ? 'as ordered' : 'with changes'}: ${list(c.lines).map((l) => `${l.qty} x ${l.sku}`).join(', ')}.`)
      },
    },
    {
      id: 'asn',
      title: 'The supplier sends a shipping notice',
      do: 'Still in the Partner portal, send a shipping notice for the purchase order with the lines on the truck. Announce only part of the quantity: the rest comes on a second truck.',
      as: 'accounts@northwindsupplies.example',
      open: [partners('supply', 'Supply')],
      hint: 'Supply > the purchase order > Send shipping notice: article, quantity, cartons and the arrival date. A notice cannot announce more than is still due.',
      behind: 'supplier-exp-api POST /asn goes to purchasing-prc-api: SAP gets an inbound delivery (VL31N) and the goods-in task goes on the ActiveMQ queue WAREHOUSE.TASKS. The handheld will not receive more than the notices announce.',
      check: (state, ctx) => {
        const po = ctx.subject
        if (!po) return no('Order from the supplier first.')
        const asns = list(po.asns)
        if (!asns.length) return no(`No shipping notice for ${po.ebeln} yet.`)
        const a = asns[0]
        return yes(`Inbound delivery ${a.id} for ${po.ebeln}: ${list(a.lines).map((l) => `${l.qty} x ${l.sku}`).join(', ')}, arrives ${a.eta}.`)
      },
    },
    {
      id: 'part',
      title: 'Receive the first part',
      do: 'On the handheld as tomas.reyes, choose Receive: scan the purchase order and the article and enter what the first truck brought, less than the whole order.',
      as: 'tomas.reyes',
      open: [HANDHELD],
      hint: 'The handheld shows the quantity announced. Receive that much or less; the purchase order stays open for the rest.',
      behind: 'warehouse-sys-api posts the goods receipt in SAP (movement type 101) against the line of the purchase order. With something still to come the purchase order is Partially received, and Inventory shows only the rest as on order.',
      check: (state, ctx) => {
        const po = ctx.subject
        if (!po) return no('Order from the supplier first.')
        const receipts = list(po.receipts)
        if (!receipts.length) return no(`Nothing received on ${po.ebeln} yet.`)
        if (receipts.length === 1 && po.received) return no(`${po.ebeln} was received in one go. Order again in Inventory and receive the next delivery in two parts.`)
        return yes(`${receipts[0].qty} x ${receipts[0].sku} received on ${po.ebeln} (${receipts[0].doc}).${po.received ? '' : ` ${openQty(po)} still to come.`}`)
      },
    },
    {
      id: 'rest',
      title: 'Receive the rest',
      do: 'The supplier announces the rest in the Partner portal (a second shipping notice). Receive it on the handheld.',
      as: 'tomas.reyes',
      open: [partners('supply', 'Supply'), HANDHELD],
      hint: 'Without a second notice the handheld refuses more than the first one announced. Receive exactly what is still open: an over-receipt is refused too.',
      behind: 'When every line is received in full the purchase order is closed in SAP and purchase-order.received goes out on brightmart.purchasing.v1. Each pallet still has its putaway task on the handheld.',
      check: (state, ctx) => {
        const po = ctx.subject
        if (!po) return no('Order from the supplier first.')
        if (po.received) return yes(`${po.ebeln} is received in full: ${po.receivedQty} in ${list(po.receipts).length} receipts.`)
        return no(`${openQty(po)} still to come on ${po.ebeln}${list(po.asns).length < 2 ? '; it needs a second shipping notice' : ''}.`)
      },
    },
    {
      id: 'invoice',
      title: 'The invoice comes in above the price',
      do: 'In the Partner portal, upload the invoice for the purchase order with a unit price above the price of the purchase order.',
      as: 'accounts@northwindsupplies.example',
      open: [partners('supply', 'Supply')],
      hint: 'Supply > the purchase order > Upload invoice. Lines are article:quantity:price, for example H-500:12:9.90. SAP lets a difference of 2% or EUR 5 a line through; go above both.',
      behind: 'purchasing-prc-api stores the PDF in Azure Blob Storage and posts the invoice in SAP (MIRO) with the three-way match: the price against the purchase order, the quantity against the goods receipts. Outside the tolerances it is posted with payment block R, invoice.blocked goes out and accounts payable gets a mail.',
      check: (state, ctx) => {
        const po = ctx.subject
        if (!po) return no('Order from the supplier first.')
        const x = priceBlocked(state, po)
        if (x) return yes(`Invoice ${x.number} (SAP ${x.doc}, EUR ${Number(x.amount ?? 0).toFixed(2)}) is blocked for payment: price variance EUR ${Number(x.variance ?? 0).toFixed(2)}.`)
        const any = invoicesFor(state, po)[0]
        return no(any ? `Invoice ${any.number} is ${String(any.status).toLowerCase()}${list(any.reasons).length ? ` (${any.reasons.join(', ')})` : ': it matched the price of the purchase order'}. Send one above the price.` : `No invoice for ${po.ebeln} yet.`)
      },
    },
    {
      id: 'release',
      title: 'Finance releases the invoice',
      do: 'Sign in to Operations as ben.osei (Finance analyst). In Supplier invoices, open the blocked invoice, check the variance and release it for payment.',
      as: 'ben.osei',
      open: [ops('invoices', 'Supplier invoices')],
      hint: 'Only Finance can release or reject. Releasing lifts payment block R (MRBR); rejecting reverses the invoice and sends it back to the supplier, which is not this step.',
      behind: 'The release changes the invoice in SAP from blocked to posted, free for the next payment run, and publishes invoice.matched with released: true, so reporting and Snowflake see it as paid at the higher price.',
      check: (state, ctx) => {
        const po = ctx.subject
        if (!po) return no('Order from the supplier first.')
        const x = priceBlocked(state, po)
        if (!x) {
          const gone = invoicesFor(state, po).find((y) => y.status === 'REJECTED')
          return no(gone ? `Invoice ${gone.number} was rejected and went back to the supplier. Upload a new one above the price, then release it.` : 'Send the invoice first.')
        }
        if (x.status === 'POSTED' && x.released) return yes(`Invoice ${x.number} released for payment by ${x.released.by}.`)
        return no(`Invoice ${x.number} (${x.doc}) waits for Finance: payment block R.`)
      },
    },
  ],
}

const priceChange = (state, run) => list(state?.systemsOfRecord?.pricing?.history).filter((h) => (h?.t ?? -1) >= (run?.start ?? 0)).at(-1) ?? null
const promoCreated = (state, run) => busEvents(state, { type: 'promotion.changed', since: run?.start ?? 0 }).filter((e) => e.payload?.change === 'created').at(-1) ?? null
const PRICE_PROMO = {
  id: 'price-promo',
  title: 'A price change and a promotion reach the shop',
  level: 'Merchandising',
  summary: 'The merchandiser lowers a price and creates a promotion code. Follow the change to the APIs, the till files of the stores, and the checkout of a customer.',
  roles: ['ana.kowalski, Merchandiser', 'Customer (web shop)'],
  subject: (state, ctx) => priceChange(state, ctx.run),
  steps: [
    {
      id: 'price',
      title: 'Lower a selling price',
      do: 'Sign in to Operations as ana.kowalski. In Pricing, lower the selling price of an article (for example Gala Apples).',
      as: 'ana.kowalski',
      open: [ops('pricing', 'Pricing')],
      hint: 'Pricing > the article > change the price. The selling price may not be above the list price.',
      behind: 'The price engine is the system of record for prices; prices-sys-api writes "price.changed" and publishes it on brightmart.catalog.v1. SAP gets a PR00 condition record, the store tills get a price file on SFTP, Snowflake keeps the history and Splunk audits who changed it.',
      check: (state, ctx) => {
        const h = ctx.subject
        return h ? yes(`${h.sku}: EUR ${Number(h.from).toFixed(2)} -> EUR ${Number(h.to).toFixed(2)}.`) : no('No price change since the scenario started.')
      },
    },
    {
      id: 'promo',
      title: 'Create a promotion code',
      do: 'In Pricing, create a promotion code that applies to the article you repriced (for example 20 percent off Fruit and veg).',
      as: 'ana.kowalski',
      open: [ops('pricing', 'Pricing')],
      hint: 'Pick the department of the article, or none for the whole basket. Keep the minimum basket low so the next step can use it.',
      behind: 'promotions-sys-api writes "promotion.created" and publishes promotion.changed: the till files get a PROMO file on SFTP and Snowflake a row. The checkout reads the promotions of the engine at the moment it prices the basket.',
      check: (state, ctx) => {
        const e = promoCreated(state, ctx.run)
        return e ? yes(`Promotion ${e.payload.code}: ${e.payload.text ?? ''}.`) : no('No promotion created since the scenario started.')
      },
    },
    {
      id: 'till',
      title: 'Find the price file of the tills',
      do: 'Open SFTP and FTP, server sftp.brightmart.lab, folder /out/pos. Type the name of the price file of your change.',
      open: [product('SFTP and FTP'), product('Kafka')],
      ask: { label: 'File name', placeholder: 'PRICE_...csv' },
      hint: 'The file name starts with PRICE_ and the article number.',
      behind: 'The stores are not called by an API. The pos-file-export consumer group took price.changed from Kafka and wrote a file the tills and shelf-label printers pick up. Same event, a different way in for an older system.',
      check: (state, ctx) => {
        const h = ctx.subject
        if (!h) return no('Change a price first.')
        const e = busEvents(state, { type: 'price.changed', sku: h.sku, since: ctx.run.start }).at(-1)
        const c = copyOf(e, 'pos')
        if (!c) return no('No till copy of the price change yet.')
        if (c.status !== 'delivered') return no(`The till file is ${c.status}${c.error ? `: ${c.error}` : ''}.`)
        const a = norm(ctx.answer('till')).split('/').at(-1)
        if (!a) return no('Type the file name you found.')
        return a.startsWith('price_') && norm(c.record?.text).endsWith(a) ? yes(`${c.record.text}`) : no('That is not the price file of your change.')
      },
    },
    {
      id: 'api',
      title: 'The shop shows the new price',
      do: 'Open the article in the web shop: the new price shows, the old one struck through.',
      open: [SHOP],
      hint: 'Open its product page, so the shop asks the APIs again.',
      behind: 'web-shop-exp-api > catalog-prc-api > prices-sys-api, which reads the price engine. There is no copy of the price in the shop to go stale.',
      check: (state, ctx) => {
        const h = ctx.subject
        if (!h) return no('Change a price first.')
        return calls(state, SHOP_APPS, `/products/${h.sku}`, h.t).length ? yes(`The shop asked the APIs for ${h.sku} after the change.`) : no(`No one opened ${h.sku} in the shop since the change.`)
      },
    },
    {
      id: 'checkout',
      title: 'A customer buys it with the code',
      do: 'Put the article in the basket, enter the promotion code and pay.',
      open: [SHOP],
      hint: 'The code goes in the basket or at checkout. If the code does not apply, check its department and minimum basket.',
      behind: 'orders-prc-api prices the basket with the price engine and the promotion engine at the moment of the order, so the SAP sales order, the payment and the order.placed event all carry the same numbers.',
      check: (state, ctx) => {
        const h = ctx.subject
        const promo = promoCreated(state, ctx.run)
        if (!h || !promo) return no('Change a price and create a promotion first.')
        const mine = ctx.orders.filter((o) => (o.placedAt ?? 0) >= h.t && list(o.items).some((i) => i.sku === h.sku))
        const good = mine.find((o) => o.promo === promo.payload.code && Math.abs(Number(o.items.find((i) => i.sku === h.sku)?.price) - Number(h.to)) < 0.005)
        if (good) return yes(`Order ${good.orderId}: ${h.sku} at EUR ${Number(h.to).toFixed(2)}, code ${good.promo}, EUR ${Number(good.discount ?? 0).toFixed(2)} off.`)
        return no(mine.length ? `Order ${mine.at(-1).orderId} has ${h.sku} but not with the code ${promo.payload.code} and the new price.` : `No order with ${h.sku} since the price change.`)
      },
    },
  ],
}

// a consumer that is not running: Starting counts as running for the restart step
const restarted = (state, name) => ['Running', 'Starting'].includes(appStatus(state, name))
const stopIn = (state, name) => {
  if (!appIn(state, name)) return state
  const r = stopApp({ ...state, env: SCENARIO_ENV }, name)
  return { ...r, env: state.env }
}

const queued = (state, ctx) => ctx.orders.filter((o) => o.journey?.event)
const STOPPED_CONSUMER = {
  id: 'stopped-consumer',
  title: 'A stopped consumer: the queue backs up',
  level: 'Operations',
  summary: 'Starting this scenario stops one consumer app in Sandbox without telling you which. Orders go through, but the warehouse never hears of them. Find the queue that backs up, the app behind it, restart it and watch the messages drain.',
  roles: ['Customer (web shop)', 'You, in Anypoint Platform'],
  setup: (state) => stopIn(state, 'warehouse-consumer'),
  steps: [
    {
      id: 'orders',
      title: 'Send two orders to the warehouse',
      do: 'Place two orders in the web shop. Then in "After the order" (or Operations > Orders > next step) do the first step of each: the order event goes on the queue.',
      open: [SHOP, JOURNEY],
      hint: 'After the order > choose the order > "Order event on the queue". Then try the next step: it says the message is still waiting.',
      behind: 'Once the customer has an answer, the rest is asynchronous: orders-prc-api puts an order event on the Anypoint MQ queue order-events, and a consumer app hands it to the warehouse. The customer never waits for the warehouse.',
      check: (state, ctx) => {
        const list2 = queued(state, ctx)
        return list2.length >= 2 ? yes(`Order events of ${list2.map((o) => o.orderId).join(', ')} are on order-events.`) : no(`${list2.length} of 2 orders have their event on the queue.`)
      },
    },
    {
      id: 'backlog',
      title: 'See the queue back up',
      do: 'Open MQ in Anypoint Platform and look at the queue order-events. Type how many messages are waiting.',
      open: [product('MQ'), JOURNEY],
      ask: { label: 'Messages waiting on order-events', placeholder: 'a number' },
      hint: 'MQ > Destinations > order-events: the in-flight and waiting counts. Nothing is lost while it waits.',
      behind: 'A queue decouples the two sides: the producer keeps sending while the consumer is away, and the messages wait. That is safe for a while, but nobody picks the orders until the consumer comes back.',
      check: (state, ctx) => {
        const q = queueOf(state, 'order-events')
        if (!q) return no('There is no queue order-events.')
        const n = list(q.messages).length
        if (!ctx.answer('backlog')) return no('Type the number you see.')
        return Number(norm(ctx.answer('backlog'))) === n && n > 0 ? yes(`${n} message(s) wait on order-events.`) : no(n ? 'That is not what the queue holds now. Look again.' : 'The queue is empty now.')
      },
    },
    {
      id: 'find',
      title: 'Find the app that should take them',
      do: 'Find which application consumes order-events and why it does not. Type its name.',
      open: [RUNTIME, product('MQ')],
      ask: { label: 'App name', placeholder: 'the name in Runtime Manager' },
      hint: 'Runtime Manager lists the apps of Sandbox with their status. The consumer of order-events has the queue in its properties.',
      behind: 'An Anypoint MQ subscriber only takes messages while its app runs. A stopped app is not an error anywhere: no failed calls, no dead letters, just a queue that grows. That is why queue depth is worth an alert.',
      check: (state, ctx) => {
        if (!ctx.answer('find')) return no('Type the name of the app.')
        return norm(ctx.answer('find')) === 'warehouse-consumer' ? yes(`warehouse-consumer is ${appStatus(state, 'warehouse-consumer').toLowerCase()}.`) : no('That app does not consume order-events.')
      },
    },
    {
      id: 'restart',
      title: 'Start it again',
      do: 'In Runtime Manager, start warehouse-consumer.',
      open: [{ label: 'warehouse-consumer in Runtime Manager', place: { product: 'Runtime Manager', app: 'warehouse-consumer' } }],
      hint: 'Open the app and press Start. It takes a few seconds to come up.',
      behind: 'When the app runs again its MQ subscriber reconnects and takes the waiting messages, oldest first.',
      check: (state) => (restarted(state, 'warehouse-consumer') ? yes(`warehouse-consumer is ${appStatus(state, 'warehouse-consumer').toLowerCase()}.`) : no(`warehouse-consumer is ${appStatus(state, 'warehouse-consumer').toLowerCase()}.`)),
    },
    {
      id: 'drain',
      title: 'The messages drain and the orders move',
      do: 'In "After the order", do the next step of each order: the warehouse takes the event and the order goes to Picking.',
      open: [JOURNEY, product('MQ'), logs('warehouse-consumer')],
      hint: 'If an order still waits, give the app a moment to finish starting and try again.',
      behind: 'warehouse-consumer took every message off order-events and logged each one; the queue is empty again. Each order goes on to Picking, and order.picked follows on Kafka.',
      check: (state, ctx) => {
        if (!running(state, 'warehouse-consumer')) return no(`warehouse-consumer is ${appStatus(state, 'warehouse-consumer').toLowerCase()}.`)
        const mine = queued(state, ctx)
        if (!mine.length) return no('Send the orders to the queue first.')
        const waiting = mine.filter((o) => list(queueOf(state, 'order-events')?.messages).some((m) => m.id === messageId(o.orderId)))
        if (waiting.length) return no(`${waiting.length} message(s) still on order-events.`)
        const late = mine.filter((o) => !reached(o, 'PICKING'))
        return late.length ? no(`The queue is empty. ${late.map((o) => o.orderId).join(', ')} still to move on to Picking.`) : yes(`Queue drained; ${mine.map((o) => o.orderId).join(', ')} are being picked.`)
      },
    },
  ],
}

const LAG_GROUPS = ['reporting-cdc-sink', 'snowflake-sink']
const waitingCopies = (state, o) => busEvents(state, { orderId: o?.orderId }).flatMap((e) => list(e.copies).filter((c) => ['reporting', 'dw'].includes(c?.sub) && (c.status === 'waiting' || c.status === 'retrying')))
const LAGGING_GROUP = {
  id: 'lagging-group',
  title: 'A Kafka consumer group falls behind',
  level: 'Operations',
  summary: 'Starting this scenario stops one integration app in Sandbox. The shop works and Salesforce is up to date, but the reports are not. Find the consumer groups with lag on Kafka, the app behind them, and let them catch up.',
  roles: ['Customer (web shop)', 'You, in Anypoint Platform and Kafka'],
  setup: (state) => stopIn(state, 'orders-nightly-load'),
  subject: firstOrder(),
  steps: [
    {
      id: 'place',
      title: 'Place an order',
      do: 'Place an order in the web shop.',
      open: [SHOP],
      hint: 'Anything will do.',
      behind: 'order.placed goes on brightmart.orders.v1 as always. Each subscriber has its own consumer group, so one that stops does not hold up the others: Salesforce gets its task at once.',
      check: placed('order', () => true, ''),
    },
    {
      id: 'lag',
      title: 'Find the lag',
      do: 'Open Kafka, cluster brightmart-events, Consumer groups. Type the name of a group with lag on brightmart.orders.v1.',
      open: [product('Kafka')],
      ask: { label: 'Consumer group', placeholder: 'the group name' },
      hint: 'Lag is the distance between the end of a partition and the offset a group has committed.',
      behind: 'Kafka keeps the records; each group remembers where it is. The reporting and Snowflake groups have not committed past your order, so their lag grows with every event, while crm-activity-sync is at the end.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        if (!ctx.answer('lag')) return no('Type the name of the group.')
        if (!LAG_GROUPS.includes(norm(ctx.answer('lag')))) return no('That group is not behind.')
        return yes(`${norm(ctx.answer('lag'))} has not taken the events of ${o.orderId}.`)
      },
    },
    {
      id: 'app',
      title: 'Find the app behind the group',
      do: 'Which application consumes for that group? Type its name.',
      open: [RUNTIME, product('Kafka')],
      ask: { label: 'App name', placeholder: 'the name in Runtime Manager' },
      hint: 'The group has no members: its app is not running. Look for a stopped app in Runtime Manager that loads orders.',
      behind: 'A stopped consumer takes nothing: no retries, no dead letters, the records just wait on the topic. After 30 lab minutes the lag alert opens a ServiceNow incident for the integration team.',
      check: (state, ctx) => {
        if (!ctx.answer('app')) return no('Type the name of the app.')
        return norm(ctx.answer('app')) === 'orders-nightly-load' ? yes(`orders-nightly-load is ${appStatus(state, 'orders-nightly-load').toLowerCase()}.`) : no('That app does not consume for the reporting groups.')
      },
    },
    {
      id: 'restart',
      title: 'Start it again',
      do: 'In Runtime Manager, start orders-nightly-load.',
      open: [{ label: 'orders-nightly-load in Runtime Manager', place: { product: 'Runtime Manager', app: 'orders-nightly-load' } }],
      hint: 'Open the app and press Start.',
      behind: 'The app rejoins its consumer groups and reads on from the committed offsets: nothing was lost and nothing is read twice.',
      check: (state) => (restarted(state, 'orders-nightly-load') ? yes(`orders-nightly-load is ${appStatus(state, 'orders-nightly-load').toLowerCase()}.`) : no(`orders-nightly-load is ${appStatus(state, 'orders-nightly-load').toLowerCase()}.`)),
    },
    {
      id: 'caught-up',
      title: 'The reports catch up',
      do: `Give it a lab minute (place another order or open a product in the shop), then check the row of your order in dbo.order_events on ${SQL}.`,
      open: [product('Databases', { server: SQL }), product('Kafka'), SHOP],
      hint: 'The consumer delivers on the next tick of the lab clock.',
      behind: 'orders-nightly-load wrote the waiting events to SQL Server and Snowflake and committed the offsets: the lag is back to 0, and an open lag incident is resolved by itself.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        if (!running(state, 'orders-nightly-load')) return no(`orders-nightly-load is ${appStatus(state, 'orders-nightly-load').toLowerCase()}.`)
        const left = waitingCopies(state, o).length
        if (left) return no(`${left} event cop${left === 1 ? 'y' : 'ies'} of ${o.orderId} still waiting.`)
        return sqlRows(state, 'dbo.order_events').some((r) => r.order_id === o.orderId) ? yes(`dbo.order_events has the events of ${o.orderId}.`) : no(`dbo.order_events has no row for ${o.orderId} yet.`)
      },
    },
  ],
}

const POS_APP = 'pos-sys-api'
const TILL = { label: 'Store till', href: '#/pos' }
const BACKENDS = product('Backends')
const posdbDown = (state) => state?.backends?.posdb?.up === false
// the till sales since the scenario started (or since the clock `since`), oldest first
const salesSince = (state, since) => list(state?.pos?.receipts).filter((r) => (r?.t ?? -1) >= since)
const breakAt = (ctx) => ctx.run.done?.sell ?? Infinity
// the sales the till kept offline: still queued, or booked later than they were sold
const offlineSales = (state, ctx) => salesSince(state, breakAt(ctx)).filter((r) => list(r.pending).includes('posdb') || (r.bookedAt ?? r.t) > r.t)
const TILL_OFFLINE = {
  id: 'till-offline',
  title: 'The store till goes offline',
  level: 'Stores',
  summary: 'Sell at the till of Store 014. Then the scenario takes the POS database down: the till keeps selling and queues the sales. Find why in the logs, bring the database back, send the queue and close the day with a Z report that agrees.',
  roles: ['jade.murphy, Store associate (Store till)', 'You, in Anypoint Platform'],
  // the POS database answers when the scenario starts
  setup: (state) => (posdbDown(state) ? setBackend(state, 'posdb', { up: true }) : state),
  subject: (state, ctx) => salesSince(state, ctx.run.start)[0] ?? null,
  steps: [
    {
      id: 'sell',
      title: 'Sell at the till',
      do: 'Open the Store till and sign in as jade.murphy (Store 014). Scan two or three articles and take the payment, cash or card.',
      as: 'jade.murphy',
      open: [TILL],
      hint: 'Type an article number or a price look-up code (4011 is bananas). The receipt says Booked when the store server took it.',
      behind: 'The till sends the sale to the store server, store-ops-prc-api, which books it in the POS database through pos-sys-api (SQL Server brightmart-sql, dbo.pos_sales), posts the goods issue and the takings to SAP and publishes the sale on Kafka. When this step is done, the scenario stops the POS database (backend posdb).',
      after: (state) => setBackend(state, 'posdb', { up: false }),
      check: (state, ctx) => {
        const r = ctx.subject
        if (!r) return no('No sale at a till since the scenario started.')
        return list(r.pending).includes('posdb') ? no(`Sale ${r.id} is queued on the till (${r.lastError ?? 'not sent'}): the store server must book the first one.`) : yes(`Sale ${r.id} at ${r.store} by ${r.cashier}: EUR ${Number(r.total ?? 0).toFixed(2)} ${r.payment?.method ?? ''}, booked in the POS database.`)
      },
    },
    {
      id: 'queued',
      title: 'Keep selling while the database is down',
      do: 'The POS database is now down. Sell two more baskets at the till: the customers pay and get their receipt, and the till keeps the sales in its queue.',
      as: 'jade.murphy',
      open: [TILL],
      hint: 'The status bar of the till turns Offline. A card is approved as usual while the card network answers; only the booking waits.',
      behind: 'The till is store and forward: it finishes the sale for the customer and keeps it in its own journal, with its receipt number and correlation ID, until the store server can book it. Nothing is lost and the customer does not wait.',
      check: (state, ctx) => {
        if (!Number.isFinite(breakAt(ctx))) return no('Do the first sale first.')
        const q = offlineSales(state, ctx)
        if (q.length >= 2) return yes(`${q.map((r) => r.id).join(', ')} kept on the till: ${q[0].lastError ?? 'queued'}.`)
        return no(`${q.length} of 2 sales queued on the till.${posdbDown(state) ? '' : ' The POS database answers again: the sales are booked at once.'}`)
      },
    },
    {
      id: 'why',
      title: 'Find why in the logs',
      do: 'Open Runtime Manager, the logs of pos-sys-api. Type the error type it gives when the store server asks for the shelf stock.',
      open: [logs(POS_APP), logs('store-ops-prc-api')],
      ask: { label: 'Error type', placeholder: 'for example HTTP:TIMEOUT' },
      hint: 'store-ops-prc-api logs the sale it got and that pos-sys-api failed. The error type of a Mule error is NAMESPACE:IDENTIFIER.',
      behind: 'Every app was running all along: store-ops-prc-api took the sales and pos-sys-api answered, with an error, because its database did not. A connector that cannot reach its system raises a CONNECTIVITY error, which is the kind worth retrying later.',
      check: (state, ctx) => {
        if (!ctx.answer('why')) return no('Type the error type you found.')
        return norm(ctx.answer('why')).replace(/\s+/g, '') === 'db:connectivity' ? yes('DB:CONNECTIVITY: pos-sys-api cannot reach the POS database.') : no('That is not the error pos-sys-api logs. Look for the error type on its ERROR lines.')
      },
    },
    {
      id: 'start',
      title: 'Bring the POS database back',
      do: 'Open Backends and start the POS database (SQL Server brightmart-sql, POS).',
      open: [BACKENDS],
      hint: 'Backends lists the systems behind the System APIs. posdb is the one behind pos-sys-api.',
      behind: 'pos-sys-api reaches its database again. The till does not know yet: it sends its queue at the next sale, or when asked to.',
      check: (state) => (posdbDown(state) ? no('The POS database (posdb) does not answer.') : yes('The POS database answers again.')),
    },
    {
      id: 'send',
      title: 'Send the queue',
      do: 'At the till, send the queue now (or ring up the next sale): the queued sales go to the store server in order.',
      as: 'jade.murphy',
      open: [TILL],
      hint: 'The queue panel of the till has "Send queue now".',
      behind: 'Each queued sale goes with its own receipt number and correlation ID, oldest first. A receipt the POS database has already is not booked twice, so sending again is safe.',
      check: (state, ctx) => {
        const q = offlineSales(state, ctx)
        if (!q.length) return no('No sale was queued.')
        const left = q.filter((r) => list(r.pending).includes('posdb'))
        return left.length ? no(`${left.length} sale(s) still on the till: ${left[0].lastError ?? 'not sent yet'}.`) : yes(`${q.map((r) => r.id).join(', ')} booked in the POS database.`)
      },
    },
    {
      id: 'close',
      title: 'Close the day with a Z report',
      do: 'At the till, do the end of day: count the cash in the drawer and close the Z report, without forcing it.',
      as: 'jade.murphy',
      open: [TILL, logs('store-ops-prc-api')],
      hint: 'The cash expected is the float plus the cash sales. A forced close is a supervisor decision that leaves receipts missing; it does not count here.',
      behind: 'The Z report counts the takings per tender against the drawer and reconciles the till journal with dbo.pos_sales. Then the close-the-till operation sends the figures on: the legacy export, the daily sales and the data warehouse.',
      check: (state, ctx) => {
        const r = ctx.subject
        const q = offlineSales(state, ctx)
        if (!r || !q.length) return no('Sell at the till first.')
        const z = zReportsOf(state, r.store).find((x) => q.every((y) => list(x.receipts).includes(y.id)))
        if (!z) return no(`No Z report of ${r.store} with the queued sales yet.`)
        if (z.forced || !z.reconciliation?.match) return no(`Z ${z.z} of ${r.store} does not reconcile${z.forced ? ': it was forced with sales still queued' : ''}. Those sales are closed now: start the scenario again.`)
        return yes(`Z ${z.z} of ${r.store}: ${z.tickets} receipts, EUR ${Number(z.net ?? 0).toFixed(2)}; the POS database agrees.`)
      },
    },
  ],
}

const MAIL = { label: 'Customer mail', href: '#/mail' }
const CASE_INTAKE = 'Mail intake' // who opens the case of the scenario
const CASE_AGE = 75 * MINUTE // a Gold customer, High: first response within an hour
const GOLD = { id: 'C-7', name: 'Mara Quinn', email: 'mara.quinn@mail.example' }
// an order of the customer with money taken and not refunded yet: its payment, or null
function refundablePayment(state) {
  let pays = []
  try {
    pays = payments(state)
  } catch {
    pays = []
  }
  const mine = new Set(ordersOf(state).filter((o) => (o?.customerId ?? GOLD.id) === GOLD.id).map((o) => o.orderId))
  return pays.filter((p) => mine.has(p?.orderId) && !p.noOrder && Number(p.captured ?? 0) > Number(p.refunded ?? 0)).at(-1) ?? null
}
// The case of the scenario on an order of Mara Quinn that was paid for. Without one the scenario places an order and the
// payment provider captures it, the way a shop that charges at checkout does.
function openGoldCase(state) {
  let s = state
  if (!refundablePayment(s)) {
    const r = shopCall(s, { type: 'checkout', items: [{ sku: 'H-300', qty: 1 }, { sku: 'H-601', qty: 1 }], fulfilment: 'delivery' })
    s = advance(r.state, MINUTE)
    const order = ordersOf(s).at(-1)
    const pay = payments(s).find((p) => p.orderId === order?.orderId && p.status === 'AUTHORISED')
    if (pay) {
      const c = capture(s, pay.paymentId, pay.authorised)
      if (c.ok) s = c.state
    }
  }
  const pay = refundablePayment(s)
  const order = pay && ordersOf(s).find((o) => o.orderId === pay.orderId)
  const shipped = order && ['IN_TRANSIT', 'DELIVERED', 'READY'].includes(order.status)
  const item = String(order?.items?.[0]?.name ?? 'the item').replace(/^Brightmart /, '')
  const id = order?.orderId ?? 'my order'
  const story = shipped
    ? { subject: `Order ${id} arrived damaged`, description: `Hello, ${item} of order ${id} arrived broken, the box was crushed. I would like my money back, not a replacement. ${GOLD.name}`, category: 'Damaged item' }
    : { subject: `Charged for order ${id}, please refund`, description: `Hello, my card was charged for order ${id} but I do not need it any more. Please cancel it and refund me. ${GOLD.name}`, category: 'Order change' }
  const r = openCase(s, { ...story, customerId: GOLD.id, orderId: order?.orderId ?? null, channel: 'Email', priority: 'High' }, { name: CASE_INTAKE })
  if (!r.ok) return s
  // it came in 75 minutes ago and nobody took it
  const next = structuredClone(r.state)
  const c = caseOf(next, r.case.id)
  const at = Math.max(0, (next.clock ?? 0) - CASE_AGE)
  Object.assign(c, { createdAt: at, updatedAt: at })
  for (const m of list(c.messages)) m.t = at
  for (const h of list(c.history)) h.t = at
  return next
}
const caseOfRun = (state) => list(state?.serviceCases?.cases).filter((c) => c?.history?.[0]?.by === CASE_INTAKE && c.customerId === GOLD.id).at(-1) ?? null
const sentReplies = (c) => list(c?.messages).filter((m) => m?.dir === 'out' && m.delivery === 'sent')
const sfCaseOf = (state, c) => list(state?.salesforce?.orgs?.[SCENARIO_ENV]?.records?.Case).find((r) => r.Id === c?.sf?.id) ?? null
const CASE_SLA = {
  id: 'case-sla',
  title: 'A Gold customer\'s case breaches its SLA',
  level: 'Customer service',
  summary: 'Starting this scenario opens a case of Mara Quinn (Gold) that came in by mail 75 minutes ago and sits unassigned: its first response is breached. Take it, answer her with a template, refund the order and resolve it; then see the reply in her mailbox and the case in Salesforce.',
  roles: ['priya.shah, Customer service agent (Operations, Cases)', 'Mara Quinn, Customer (webmail)', 'You, in Salesforce'],
  setup: openGoldCase,
  subject: (state) => caseOfRun(state),
  steps: [
    {
      id: 'find',
      title: 'Find the case that breaches',
      do: 'Sign in to Operations as priya.shah. In Cases, find the case of Mara Quinn that breaches its SLA and type its number.',
      as: 'priya.shah',
      open: [ops('cases', 'Cases')],
      ask: { label: 'Case number', placeholder: 'CS-....' },
      hint: 'Filter on Breaching SLA, or on Unassigned. The case is in the Customer service queue: no owner, so it is not in "My cases".',
      behind: 'Mara Quinn is a Gold member, so her cases have Premium support: half the targets of the priority. A High case must have a first response within 1 hour; this one came in 75 minutes ago.',
      check: (state, ctx) => {
        const c = ctx.subject
        if (!c) return no('There is no case of the scenario. Start the scenario again.')
        if (!ctx.answer('find')) return no('Type the number of the case.')
        const a = norm(ctx.answer('find'))
        if (a !== norm(c.id) && noZeros(a) !== noZeros(c.sf?.number)) return no('That is not the case of Mara Quinn that breaches.')
        const sla = slaOf(state, c)
        return yes(`${c.id}, ${c.priority}, ${sla.entitlement}: ${sla.milestones.map((m) => `${m.name} ${m.status.toLowerCase()}`).join(', ')}.`)
      },
    },
    {
      id: 'take',
      title: 'Take the case',
      do: 'Open the case and assign it to yourself.',
      as: 'priya.shah',
      open: [ops('cases', 'Cases')],
      hint: 'The case page has Assign to me. A case with an owner leaves the queue and shows in My cases.',
      behind: 'The owner is kept on the case of the service console and the case is Open. Every change is mirrored to the Case record of the Salesforce Sandbox org.',
      check: (state, ctx) => {
        const c = ctx.subject
        if (!c) return no('There is no case of the scenario.')
        return c.owner ? yes(`${c.id} is owned by ${c.owner.name}.`) : no(`${c.id} is still in the queue.`)
      },
    },
    {
      id: 'reply',
      title: 'Answer the customer with a template',
      do: 'Reply to Mara Quinn with a template (Acknowledge the case) and send it.',
      as: 'priya.shah',
      open: [ops('cases', 'Cases')],
      hint: 'The reply box has the templates; they fill in her name, the case number and the order. The reply is sent when the mail server takes it.',
      behind: 'The reply goes as real mail from service@brightmart.example through the practice mail server (submission on 587). The first response milestone stops when the mail leaves: late, so it stays Missed on the record.',
      check: (state, ctx) => {
        const c = ctx.subject
        if (!c) return no('There is no case of the scenario.')
        const out = sentReplies(c)
        const failed = list(c.messages).find((m) => m?.dir === 'out' && m.delivery === 'failed')
        if (!out.length) return no(failed ? `The reply was not delivered: ${failed.error ?? 'refused'}.` : `No reply sent on ${c.id} yet.`)
        const tpl = out.find((m) => String(m.text).includes('Brightmart Customer Service'))
        return tpl ? yes(`Reply sent to ${tpl.to}: "${String(tpl.subject).slice(0, 80)}".`) : no('The reply was not written from a template. Send one with a template.')
      },
    },
    {
      id: 'refund',
      title: 'Refund the order',
      do: 'From the case, refund the order of the case to her card.',
      as: 'priya.shah',
      open: [ops('cases', 'Cases'), ops('payments', 'Payments')],
      hint: 'On the case page, More > Refund...: the full amount or part of it, with a reason. The refund goes to the card she paid with.',
      behind: 'The refund is the refund of the payment provider, through payments-sys-api, on the payment of the order. The case gets an internal note with the payment and the amount.',
      check: (state, ctx) => {
        const c = ctx.subject
        if (!c) return no('There is no case of the scenario.')
        const h = list(c.history).find((x) => String(x?.text).startsWith('Refund of'))
        return h ? yes(`${h.text} (${c.orderId}).`) : no(`No refund on ${c.orderId ?? 'the order'} from the case yet.`)
      },
    },
    {
      id: 'resolve',
      title: 'Resolve the case',
      do: 'Resolve the case with the reason "Resolved: refund issued" (or send the template Closing the case).',
      as: 'priya.shah',
      open: [ops('cases', 'Cases')],
      hint: 'A resolved case opens again if the customer answers; Close ends it for good.',
      behind: 'The resolution milestone stops. The Salesforce Case goes to Closed with the resolution in its description.',
      check: (state, ctx) => {
        const c = ctx.subject
        if (!c) return no('There is no case of the scenario.')
        return ['Resolved', 'Closed'].includes(c.status) ? yes(`${c.id} is ${c.status.toLowerCase()}: ${c.resolution?.reason ?? ''}.`) : no(`${c.id} is ${String(c.status).toLowerCase()}.`)
      },
    },
    {
      id: 'mail',
      title: 'Read the reply as the customer',
      do: 'Open the customer mail of Mara Quinn (mara.quinn@mail.example) and open the reply of customer service.',
      open: [MAIL, product('Mail server')],
      hint: 'The subject ends with the case number in brackets.',
      behind: 'The mail went from service@brightmart.example to the mailbox of the customer on the practice mail server: the webmail shows what she really got, with the Message-ID the case keeps.',
      check: (state, ctx) => {
        const c = ctx.subject
        if (!c) return no('There is no case of the scenario.')
        const box = state?.webmail?.[GOLD.email]?.seen ?? {}
        const inbox = list(state?.mailServer?.accounts?.[GOLD.email]?.folders?.INBOX)
        const read = sentReplies(c).find((m) => m.messageId && (box[m.messageId] === true || inbox.some((x) => x?.messageId === m.messageId && list(x.flags).includes('\\Seen'))))
        return read ? yes(`Mara Quinn opened "${String(read.subject).slice(0, 80)}".`) : no(sentReplies(c).length ? 'She has not opened the reply yet.' : 'Send the reply first.')
      },
    },
    {
      id: 'salesforce',
      title: 'Find the case in Salesforce',
      do: 'Open Salesforce, the Sandbox org, object Case, and find the mirror of the case. Type its Case Number.',
      open: [product('Salesforce', { org: 'Sandbox' })],
      ask: { label: 'Case Number', placeholder: 'for example 00000105' },
      hint: 'The Subject of the Salesforce Case ends with the case number of the console in brackets.',
      behind: 'The service console is the source of truth for the case; Salesforce keeps a mirror (Subject, Status, Priority, Account) so the account team and the reports see it. Leading zeros do not matter.',
      check: (state, ctx) => {
        const c = ctx.subject
        const rec = sfCaseOf(state, c)
        if (!c || !rec) return no('The case has no Salesforce mirror yet.')
        if (!ctx.answer('salesforce')) return no('Type the Case Number you found.')
        if (noZeros(ctx.answer('salesforce')) !== noZeros(rec.CaseNumber)) return no('That is not the Case Number of the mirror.')
        return yes(`Salesforce Case ${rec.CaseNumber}: ${rec.Status}, priority ${rec.Priority}.`)
      },
    },
  ],
}

// ---------- the driver, wholesale, returns, hiring and stock counts ----------

const DRIVER = { label: 'Driver app', href: '#/driver' }
const delivery = (state, ctx) => ctx.orders.find(byCarrier) ?? null
const since = (ctx) => ctx.run.start ?? 0
const eventOf = (state, ctx, type, fits = () => true) => busEvents(state, { type, since: since(ctx) }).find(fits) ?? null
const shippedCheck = (state, ctx) => {
  const o = ctx.subject
  if (!o) return no('Place the order first.')
  return reached(o, 'IN_TRANSIT') ? yes(`Order ${o.orderId} is ${statusWords(o)}.`) : no(`Order ${o.orderId} is ${statusWords(o)}.`)
}
const placeStep = (words) => ({
  id: 'place',
  title: 'Place a home delivery order',
  do: words,
  open: [SHOP, PHONE],
  hint: 'Choose Home delivery and pay with the card that is filled in.',
  behind: 'The shop calls its Experience API, which hands the order to orders-prc-api: SAP reserves the stock, the payment is authorised and order.placed goes out.',
  check: placed('home delivery order', byCarrier, 'for home delivery'),
})
const shipStep = {
  id: 'ship',
  title: 'Get the parcel on its way',
  do: 'Sign in to Operations as tomas.reyes. In Warehouse, release the order in a wave, pick, pack and ship it. The handheld does the same.',
  as: 'tomas.reyes',
  open: [ops('warehouse', 'Warehouse'), HANDHELD],
  hint: 'Warehouse > Create wave > Release, then pick every line, pack and ship.',
  behind: 'warehouse-sys-api drives the warehouse system. Shipping posts the goods issue in SAP, gives the carrier the parcel and captures the payment.',
  check: shippedCheck,
}

const DRIVER_DAY = {
  id: 'driver-day',
  title: 'The driver delivers a parcel',
  level: 'Delivery',
  summary: 'Follow a parcel onto the van: the driver starts the route, hands it over, and the customer sees it.',
  roles: ['Customer (web shop)', 'tomas.reyes, Warehouse operator', 'pavel.marsh, Driver'],
  subject: delivery,
  steps: [
    placeStep('Place a home delivery order in the web shop.'),
    shipStep,
    {
      id: 'route',
      title: 'Start the route',
      do: 'Sign in to the Driver app as pavel.marsh and press Start route.',
      as: 'pavel.marsh',
      open: [DRIVER],
      hint: 'Start route scans every loaded parcel out for delivery.',
      behind: 'The phone of the driver keeps each scan and sends it to the carrier system through carriers-sys-api. Without a connection the scan waits on the device.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const out = list(state?.systemsOfRecord?.carriers?.[o.orderId]).some((x) => x.scan === 'out')
        return out || reached(o, 'DELIVERED') ? yes(`${o.orderId} is out for delivery.`) : no(`${o.orderId} is not scanned out for delivery yet.`)
      },
    },
    {
      id: 'handover',
      title: 'Hand the parcel over',
      do: 'In the Driver app, open the stop of your order, choose Delivered and type who received it.',
      as: 'pavel.marsh',
      open: [DRIVER],
      hint: 'Type Mara Quinn as the receiver.',
      behind: 'order.delivered goes out: the proof of delivery is stored, Salesforce gets a task, and the reporting copies are updated.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const stop = state?.driver?.stops?.[o.orderId]
        return reached(o, 'DELIVERED') ? yes(`${o.orderId} delivered${stop?.receiver ? ` to ${stop.receiver}` : ''}.`) : no(`${o.orderId} is ${statusWords(o)}.`)
      },
    },
    {
      id: 'tracking',
      title: 'The customer sees it',
      do: 'Back in the web shop, open your orders and look at the tracking of the parcel.',
      open: [SHOP],
      hint: 'Open the order, then its tracking.',
      behind: 'The shop asks its Experience API for the tracking: the shipment comes from the carrier system, not from a copy in the shop.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const done = state?.driver?.stops?.[o.orderId]?.t ?? since(ctx)
        return calls(state, SHOP_APPS, `/orders/${o.orderId}/tracking`, done).length ? yes(`The shop read the tracking of ${o.orderId}.`) : no(`Nobody opened the tracking of ${o.orderId} since the delivery.`)
      },
    },
  ],
}

const tradeOrder = (state, ctx) => list(state?.wholesale?.orders).find((o) => (o.t ?? 0) >= since(ctx) && o.salesOrder) ?? null
const WHOLESALE = {
  id: 'wholesale-order',
  title: 'A wholesale order from a business customer',
  level: 'Partners',
  summary: 'A trade customer orders in the partner portal at trade prices and pays on invoice. Find the order in SAP and in the order database.',
  roles: ['buyer@driftwoodcafes.example, Wholesale buyer', 'lena.dorsey, Operations administrator'],
  subject: tradeOrder,
  steps: [
    {
      id: 'order',
      title: 'Place the order in the partner portal',
      do: 'Sign in to the partner portal as buyer@driftwoodcafes.example. In Wholesale, place a new order.',
      as: 'buyer@driftwoodcafes.example',
      open: [partners('wholesale', 'Wholesale')],
      hint: 'The article and quantity that are filled in will do.',
      behind: 'The portal calls partner-b2b-exp-api with the token of the partner. The trade price, SAP, the order database, Kafka and SQS follow.',
      check: (state, ctx) => {
        const o = ctx.subject
        return o ? yes(`Order ${o.orderId}: ${o.qty} x ${o.sku}, EUR ${Number(o.total).toFixed(2)} on invoice.`) : no('No wholesale order since the scenario started.')
      },
    },
    {
      id: 'sap',
      title: 'Find the SAP sales order',
      do: 'Open SAP, transaction VA03, and find the sales order of your wholesale order. Type its number.',
      open: [product('SAP', { tcode: 'VA03' }), ops('orders', 'Orders')],
      ask: { label: 'SAP sales order number', placeholder: 'for example 12004' },
      hint: 'The order number WO-... is the purchase order number of the SAP sales order.',
      behind: 'The sales order is for the sold-to account of the trade customer, not for a web shop customer.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        if (!ctx.answer('sap')) return no('Type the number you found.')
        return noZeros(ctx.answer('sap')) === noZeros(o.salesOrder) ? yes(`Sales order ${o.salesOrder} carries ${o.orderId}.`) : no('That is not the sales order of your order.')
      },
    },
    {
      id: 'database',
      title: 'Find the row in the order database',
      do: 'Open Databases, brightmart-sql, table dbo.orders. Find your order number and type its total.',
      open: [product('Databases')],
      ask: { label: 'Total in dbo.orders', placeholder: 'for example 39.12' },
      hint: 'SELECT * FROM dbo.orders, then look for the WO- number.',
      behind: 'orders-prc-api keeps the order in SQL Server. Reports and the back office read it from there.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        const row = sqlRows(state, 'dbo.orders').find((x) => x.order_id === o.orderId)
        if (!row) return no(`No row of ${o.orderId} in dbo.orders.`)
        return Math.abs(Number(norm(ctx.answer('database')).replace(/[^0-9.]/g, '')) - Number(row.total)) < 0.005 ? yes(`dbo.orders holds ${o.orderId} with ${Number(row.total).toFixed(2)}.`) : no(ctx.answer('database') ? 'That is not the total of your order.' : 'Type the total you found.')
      },
    },
  ],
}

const refundOf = (state, ctx) => ctx.subject && eventOf(state, ctx, 'payment.refunded', (e) => e.payload?.orderId === ctx.subject.orderId)
const CUSTOMER_RETURN = {
  id: 'customer-return',
  title: 'A customer returns an order and gets a refund',
  level: 'Customer service',
  summary: 'Deliver an order, return it as the customer and follow the money back.',
  roles: ['Customer (web shop)', 'tomas.reyes, Warehouse operator', 'lena.dorsey, Operations administrator'],
  subject: delivery,
  steps: [
    placeStep('Place a home delivery order in the web shop.'),
    shipStep,
    {
      id: 'deliver',
      title: 'Deliver it',
      do: 'Deliver the parcel: in the Driver app (pavel.marsh), or in Operations > Shipments (lena.dorsey).',
      open: [DRIVER, ops('shipments', 'Shipments')],
      hint: 'Start the route, or scan Out for delivery, then Delivered.',
      behind: 'Only a delivered order can be returned.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        return reached(o, 'DELIVERED') ? yes(`${o.orderId} is delivered.`) : no(`${o.orderId} is ${statusWords(o)}.`)
      },
    },
    {
      id: 'return',
      title: 'Return it as the customer',
      do: 'In the web shop, open the order, press Return items and confirm.',
      open: [SHOP],
      hint: 'Your orders > the order > Return.',
      behind: 'The shop calls its Experience API, which hands the return to returns-prc-api.',
      check: (state, ctx) => {
        const o = ctx.subject
        if (!o) return no('Place the order first.')
        return o.status === 'RETURNED' || eventOf(state, ctx, 'order.returned', (e) => e.payload?.orderId === o.orderId) ? yes(`${o.orderId} is returned.`) : no(`${o.orderId} is ${statusWords(o)}.`)
      },
    },
    {
      id: 'refund',
      title: 'Follow the money back',
      do: 'Find the refund of your order: in Operations > Payments, or on the Kafka topic of the payments. Type the refunded amount.',
      open: [ops('payments', 'Payments'), product('Kafka')],
      ask: { label: 'Refunded amount in EUR', placeholder: 'for example 7.40' },
      hint: 'Look for the payment of your order number and its refund.',
      behind: 'payments-sys-api asks the payment provider to give the money back, and payment.refunded tells SAP, Salesforce and the reporting copies.',
      check: (state, ctx) => {
        const e = refundOf(state, ctx)
        if (!e) return no('No refund of the order yet.')
        const a = Number(norm(ctx.answer('refund')).replace(/[^0-9.]/g, ''))
        return Math.abs(a - Number(e.payload.amount)) < 0.005 ? yes(`EUR ${Number(e.payload.amount).toFixed(2)} refunded.`) : no(ctx.answer('refund') ? 'That is not the refunded amount.' : 'Type the amount you found.')
      },
    },
  ],
}

const newPo = (state, ctx) => eventOf(state, ctx, 'purchase-order.created')?.payload ?? null
const vendorReturn = (state, ctx) => Object.values(state?.sap?.vendorReturns ?? {}).find((x) => (x.t ?? 0) >= since(ctx)) ?? null
const returnStep = (id, title, words, as, open, hint, behind, ok, said) => ({
  id, title, do: words, as, open, hint, behind,
  check: (state, ctx) => {
    const x = vendorReturn(state, ctx)
    if (!x) return no('Send goods back first.')
    return ok(x) ? yes(said(x)) : no(`Return ${x.id} is ${String(x.status).toLowerCase()}.`)
  },
})
const SUPPLIER_RETURN = {
  id: 'supplier-return',
  title: 'Send goods back to the supplier',
  level: 'Supply',
  summary: 'Goods arrive, some go back: the return posts in SAP, the supplier acknowledges it and sends a credit note.',
  roles: ['lena.dorsey, Operations administrator', 'tomas.reyes, Warehouse operator', 'accounts@northwindsupplies.example, Supplier'],
  steps: [
    {
      id: 'order',
      title: 'Order from the supplier',
      do: 'In Operations > Inventory, reorder an article (or create a purchase order).',
      as: 'lena.dorsey',
      open: [ops('inventory', 'Inventory')],
      hint: 'Any article and quantity.',
      behind: 'purchasing-prc-api creates the purchase order in SAP and sends it to the supplier.',
      check: (state, ctx) => {
        const p = newPo(state, ctx)
        return p ? yes(`Purchase order ${p.poId} created.`) : no('No purchase order since the scenario started.')
      },
    },
    {
      id: 'receive',
      title: 'Receive the goods',
      do: 'On the handheld, sign in as tomas.reyes and receive the purchase order.',
      as: 'tomas.reyes',
      open: [HANDHELD],
      hint: 'Receive > your purchase order > confirm the quantity.',
      behind: 'warehouse-sys-api posts the goods receipt in SAP, so the stock is there to send back.',
      check: (state, ctx) => {
        const p = newPo(state, ctx)
        if (!p) return no('Order from the supplier first.')
        return eventOf(state, ctx, 'stock.received', (e) => e.payload?.poId === p.poId) ? yes(`Goods of ${p.poId} received.`) : no(`Nothing of ${p.poId} is received yet.`)
      },
    },
    {
      id: 'send',
      title: 'Send some of it back',
      do: 'On the handheld choose Return to supplier (or Operations > Warehouse > Returns to suppliers) and send part of the delivery back.',
      as: 'tomas.reyes',
      open: [HANDHELD, ops('warehouse/returns', 'Returns to suppliers')],
      hint: 'Pick the purchase order, the quantity and the reason.',
      behind: 'SAP posts the return delivery (movement type 122): the stock leaves the books and the supplier gets a mail.',
      check: (state, ctx) => {
        const x = vendorReturn(state, ctx)
        return x ? yes(`Return ${x.id} of ${x.poId}, EUR ${Number(x.amount).toFixed(2)}.`) : no('No return to the supplier since the scenario started.')
      },
    },
    returnStep('acknowledge', 'The supplier acknowledges it', 'Sign in to the partner portal as accounts@northwindsupplies.example and acknowledge the return.', 'accounts@northwindsupplies.example', [partners('supply/returns', 'Returns')], 'Supply > Returns > Acknowledge.', 'The supplier goes through supplier-exp-api to purchasing-prc-api, which records it in SAP.', (x) => x.status !== 'SENT', (x) => `Return ${x.id} acknowledged.`),
    returnStep('credit', 'The supplier sends the credit note', 'Still in the partner portal, send the credit note of the return.', 'accounts@northwindsupplies.example', [partners('supply/returns', 'Returns')], 'Type any credit note number, such as CN-1001.', 'The credit note posts in SAP, so finance owes the supplier less.', (x) => x.status === 'CREDITED', (x) => `Credit note ${x.credit?.number} posted for return ${x.id}.`),
  ],
}

const hired = (state, ctx) => {
  const c = list(state?.identity?.changes).find((x) => (x.t ?? 0) >= since(ctx) && String(x.what).startsWith('Account created'))
  return c ? (state.identity.accounts?.[c.employeeId] ?? null) : null
}
const NEW_EMPLOYEE = {
  id: 'new-employee',
  title: 'HR hires someone and the account appears',
  level: 'Operations',
  summary: 'Nobody creates a Brightmart account by hand: hire in Workday, and the integration gives the new colleague a sign-in with the role of the job.',
  roles: ['HR, in Workday', 'lena.dorsey, Operations administrator', 'The new colleague'],
  subject: hired,
  steps: [
    {
      id: 'hire',
      title: 'Hire a person in Workday',
      do: 'Open Workday, type Hire Employee in its search box, and hire someone with today as the hire date and a job such as Cashier or Picker.',
      open: [product('Workday')],
      hint: 'Keep the hire date today: a later date makes an account that is not active yet.',
      behind: 'Workday tells hr-identity-sync, which reads the worker, maps the job profile to a Brightmart role and creates the account. It also publishes staff.access-changed.',
      check: (state, ctx) => (ctx.subject ? yes(`Account ${ctx.subject.user} created with role ${ctx.subject.role}.`) : no('No new account since the scenario started. Is hr-identity-sync running?')),
    },
    {
      id: 'account',
      title: 'Find the new account',
      do: 'In Operations > Administration, find the new person. Type the user name.',
      as: 'lena.dorsey',
      open: [ops('administration', 'Administration'), logs('hr-identity-sync')],
      ask: { label: 'New user name', placeholder: 'first.last' },
      hint: 'The access changes list shows what the sync created.',
      behind: 'The sign-in reads these accounts, so a leaver can no longer get in and a mover gets the screens of the new role.',
      check: (state, ctx) => {
        const a = ctx.subject
        if (!a) return no('Hire someone first.')
        return norm(ctx.answer('account')) === norm(a.user) ? yes(`${a.name}, ${a.role}.`) : no(ctx.answer('account') ? 'That is not the new user name.' : 'Type the user name you found.')
      },
    },
    {
      id: 'signin',
      title: 'The new colleague signs in',
      do: 'Sign out, then sign in with the new user name and the practice password.',
      open: [ops('', 'Home')],
      hint: 'The practice password is the one shown on the sign-in page.',
      behind: 'The role decides which screens open. Every sign-in is written to the audit.',
      check: (state, ctx) => {
        const a = ctx.subject
        if (!a) return no('Hire someone first.')
        const ok = list(state?.identity?.audit).some((x) => x.who === a.user && x.when >= ctx.run.startedAt && /^success|^signed in/i.test(x.result))
        return ok ? yes(`${a.user} signed in.`) : no(`${a.user} has not signed in yet.`)
      },
    },
  ],
}

const counted = (state, ctx) => busEvents(state, { type: 'stock.counted', since: since(ctx) }).filter((e) => e.payload?.storeId).at(-1)?.payload ?? null
const STOCK_COUNT = {
  id: 'stock-count',
  title: 'A store counts its stock',
  level: 'Stores',
  summary: 'Count a shelf in a store and find the figure in the database and the file on the stock share.',
  roles: ['jade.murphy, Store associate', 'You, in the system screens'],
  subject: counted,
  steps: [
    {
      id: 'count',
      title: 'Count a product',
      do: 'Sign in to Operations as jade.murphy. In Store, choose Stock counts and count one product.',
      as: 'jade.murphy',
      open: [ops('store/counts', 'Stock counts')],
      hint: 'Choose a store, a product and the units on the shelf.',
      behind: 'store-tablet-exp-api shows the stock, then the count goes to the database, a file share, Service Bus and Kafka.',
      check: (state, ctx) => (ctx.subject ? yes(`${ctx.subject.storeId}: ${ctx.subject.qty} x ${ctx.subject.sku} counted.`) : no('No stock count since the scenario started.')),
    },
    {
      id: 'database',
      title: 'Find the figure in the database',
      do: 'Open Databases, brightmart-sql, table dbo.pos_store_stock. Type the on_hand of your store and product.',
      open: [product('Databases')],
      ask: { label: 'on_hand', placeholder: 'a number' },
      hint: 'SELECT * FROM dbo.pos_store_stock',
      behind: 'This is the table the tills read the stock of their store from.',
      check: (state, ctx) => {
        const c = ctx.subject
        if (!c) return no('Count a product first.')
        return ctx.answer('database') && Number(norm(ctx.answer('database'))) === Number(c.qty) ? yes(`on_hand is ${c.qty}.`) : no(ctx.answer('database') ? 'That is not the figure of your count.' : 'Type the figure you found.')
      },
    },
    {
      id: 'file',
      title: 'Find the count file',
      do: 'Open Azure Files, account brightmartstore, share stock-share, folder counts. Type the name of your file.',
      open: [product('Azure Files')],
      ask: { label: 'File name', placeholder: 'S-12-H-100-...csv' },
      hint: 'The name starts with the store and the product.',
      behind: 'An older system of the stores picks the counts up as files. The same count, a second way out.',
      check: (state, ctx) => {
        const c = ctx.subject
        if (!c) return no('Count a product first.')
        const a = norm(ctx.answer('file')).split('/').at(-1)
        if (!a) return no('Type the file name you found.')
        return a.startsWith(norm(`${c.storeId}-${c.sku}-`)) && a.endsWith('.csv') ? yes(a) : no('That is not the file of your count.')
      },
    },
  ],
}

export const SCENARIOS = [ONE_ORDER, WHERE_IS_MY_ORDER, PAYMENT_DECLINED, CLICK_COLLECT, HANDHELD_WAVE, SUPPLIER_DELIVERY, SUPPLIER_INVOICE, PRICE_PROMO, STOPPED_CONSUMER, LAGGING_GROUP, TILL_OFFLINE, CASE_SLA, DRIVER_DAY, WHOLESALE, CUSTOMER_RETURN, SUPPLIER_RETURN, NEW_EMPLOYEE, STOCK_COUNT]
export const scenarioOf = (id) => SCENARIOS.find((x) => x.id === id) ?? null

// ---------- progress ----------

export const runOf = (state, id) => state?.scenarios?.runs?.[id] ?? null
const withRun = (state, id, run) => ({ ...state, scenarios: { ...state.scenarios, runs: { ...state.scenarios?.runs, [id]: run } } })

// Starts (or starts again) a scenario: its own setup, then the baseline its checks count from. The world is not undone.
export function startScenario(state, id) {
  const sc = scenarioOf(id)
  if (!sc) return state
  let s = state
  try {
    s = sc.setup ? sc.setup(state) : state
  } catch {
    s = state
  }
  return withRun(s, id, { start: s.clock ?? 0, seq: s.shop?.seq ?? 0, startedAt: new Date().toISOString(), answers: {}, done: {}, completedAt: null })
}
export const resetScenario = startScenario

// Forgets a scenario
export function leaveScenario(state, id) {
  if (!runOf(state, id)) return state
  const runs = { ...state.scenarios.runs }
  delete runs[id]
  return { ...state, scenarios: { ...state.scenarios, runs } }
}

export function answerStep(state, id, stepId, text) {
  const run = runOf(state, id)
  if (!run) return state
  return withRun(state, id, { ...run, answers: { ...run.answers, [stepId]: String(text ?? '').slice(0, 200) } })
}

function contextOf(state, sc, run) {
  const ctx = { run, orders: ordersSince(state, run), answer: (stepId) => run.answers?.[stepId] ?? '', subject: null }
  try {
    ctx.subject = sc.subject ? sc.subject(state, ctx) : null
  } catch {
    ctx.subject = null
  }
  return ctx
}

function evaluate(step, state, ctx) {
  try {
    const r = step.check(state, ctx)
    return typeof r === 'boolean' ? { ok: r, detail: '' } : { ok: Boolean(r?.ok), detail: String(r?.detail ?? '') }
  } catch (e) {
    return { ok: false, detail: `The check cannot read the state yet (${e.message}).` }
  }
}

// progressOf(state, id) -> { scenario, run, started, steps: [{ ...step, status: 'done' | 'current' | 'todo', detail, at }],
//   done, total, complete, current }
// Steps are done in order: a step counts only once the steps before it are done. A step seen done stays done
// (run.done), the step being worked on is checked live.
export function progressOf(state, id) {
  const sc = scenarioOf(id)
  if (!sc) return null
  const run = runOf(state, id)
  if (!run) return { scenario: sc, run: null, started: false, steps: sc.steps.map((st) => ({ ...st, status: 'todo', detail: '', at: null })), done: 0, total: sc.steps.length, complete: false, current: null }
  const ctx = contextOf(state, sc, run)
  let open = true
  const steps = sc.steps.map((st) => {
    if (!open) return { ...st, status: 'todo', detail: '', at: null }
    const latched = run.done?.[st.id] !== undefined && run.done?.[st.id] !== null
    const r = evaluate(st, state, ctx)
    if (latched || r.ok) return { ...st, status: 'done', detail: r.ok ? r.detail : 'Done.', at: run.done?.[st.id] ?? null }
    open = false
    return { ...st, status: 'current', detail: r.detail, at: null }
  })
  const done = steps.filter((x) => x.status === 'done').length
  return { scenario: sc, run, started: true, steps, done, total: steps.length, complete: done === steps.length, current: steps.find((x) => x.status === 'current') ?? null }
}

// Keeps the steps now seen done, so they stay done. Returns the same state when nothing is new.
// With apply, also does what the scenario does itself (the after() of a done step), once: run.applied keeps the steps
// whose after() ran. Only the tab that drives the background activity applies (tickScenarios), so two tabs cannot both.
export function latchScenario(state, id, { apply = false } = {}) {
  const p = progressOf(state, id)
  if (!p?.started) return state
  const fresh = p.steps.filter((x) => x.status === 'done' && (p.run.done?.[x.id] === undefined || p.run.done?.[x.id] === null))
  const due = apply ? p.steps.filter((x) => x.status === 'done' && x.after && !p.run.applied?.[x.id]) : []
  if (!fresh.length && !due.length && !(p.complete && !p.run.completedAt)) return state
  const done = { ...p.run.done, ...Object.fromEntries(fresh.map((x) => [x.id, state.clock ?? 0])) }
  const applied = { ...p.run.applied, ...Object.fromEntries(due.map((x) => [x.id, state.clock ?? 0])) }
  let s = withRun(state, id, { ...p.run, done, ...(due.length && { applied }), completedAt: p.run.completedAt ?? (p.complete ? new Date().toISOString() : null) })
  for (const st of due) {
    try {
      s = st.after(s) ?? s
    } catch {
      // the step stays done; the world is left as it was
    }
  }
  return s
}

// Latches every started scenario (the Scenarios page: it does not apply the after() of the steps)
export const latchAll = (state) => SCENARIOS.reduce((s, sc) => latchScenario(s, sc.id), state)

// The beat of the background activity (useTraffic, in the one tab that drives it): latches the scenarios still running
// and applies what they do themselves, wherever the learner is. Cheap when no scenario runs: the same state back.
export function tickScenarios(state) {
  const runs = state?.scenarios?.runs
  if (!runs) return state
  let s = state
  for (const sc of SCENARIOS) {
    const run = runs[sc.id]
    if (!run || (run.completedAt && !sc.steps.some((x) => x.after && (run.done?.[x.id] ?? null) !== null && !run.applied?.[x.id]))) continue
    s = latchScenario(s, sc.id, { apply: true })
  }
  return s
}

// the list of the scenarios with their progress: [{ id, title, level, summary, started, done, total, complete }]
export const overview = (state) =>
  SCENARIOS.map((sc) => {
    const p = progressOf(state, sc.id)
    return { id: sc.id, title: sc.title, level: sc.level, summary: sc.summary, started: p.started, done: p.done, total: p.total, complete: p.complete }
  })
