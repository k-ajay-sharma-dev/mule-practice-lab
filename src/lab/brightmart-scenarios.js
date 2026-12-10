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
import { DECLINE_MODES } from './platform-shop.js'
import { setDeclineMode } from './brightmart-sor.js'
import { stopApp } from './platform.js'
import { serverOf, tablesOf } from './platform-db.js'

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
// the orders placed since the scenario started, oldest first
export function ordersSince(state, run) {
  if (!run) return []
  return ordersOf(state).filter((o) => {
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
      do: 'As the agent, look up the customer Mara Quinn in Salesforce (or Operations > Customers). The newest task tells why the order is held. Type the reason.',
      open: [product('Salesforce'), ops('customers', 'Customers')],
      ask: { label: 'Reason of the hold', placeholder: 'as the task says it' },
      hint: 'Salesforce > Accounts > Mara Quinn > Activity: the task "Order O-30.. on hold: ...".',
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
  roles: ['Customer (web shop)', 'ben.osei, Finance analyst'],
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
      open: [product('Salesforce'), logs('payments-sys-api'), product('Splunk')],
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
      do: 'Sign in to Operations as ben.osei. In Payments, set the test setting of the provider back to "Off: approve payments".',
      as: 'ben.osei',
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

export const SCENARIOS = [ONE_ORDER, WHERE_IS_MY_ORDER, PAYMENT_DECLINED, CLICK_COLLECT, HANDHELD_WAVE, SUPPLIER_DELIVERY, PRICE_PROMO, STOPPED_CONSUMER, LAGGING_GROUP]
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
export function latchScenario(state, id) {
  const p = progressOf(state, id)
  if (!p?.started) return state
  const fresh = p.steps.filter((x) => x.status === 'done' && (p.run.done?.[x.id] === undefined || p.run.done?.[x.id] === null))
  if (!fresh.length && !(p.complete && !p.run.completedAt)) return state
  const done = { ...p.run.done, ...Object.fromEntries(fresh.map((x) => [x.id, state.clock ?? 0])) }
  return withRun(state, id, { ...p.run, done, completedAt: p.run.completedAt ?? (p.complete ? new Date().toISOString() : null) })
}

// Latches every started scenario
export const latchAll = (state) => SCENARIOS.reduce((s, sc) => latchScenario(s, sc.id), state)

// the list of the scenarios with their progress: [{ id, title, level, summary, started, done, total, complete }]
export const overview = (state) =>
  SCENARIOS.map((sc) => {
    const p = progressOf(state, sc.id)
    return { id: sc.id, title: sc.title, level: sc.level, summary: sc.summary, started: p.started, done: p.done, total: p.total, complete: p.complete }
  })
