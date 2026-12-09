// Go-live part 17: the playground. The whole Brightmart landscape runs in Production (the solved state of part 16) and the
// learner sends business events through it, reads the trace of each hop, finds the record in each system, breaks one piece
// and sees which channels and scenarios stop. The screen is Landscape in the console (src/pages/anypoint/Landscape.jsx).
import { LABS as GOLIVE } from './golive.lab.js'
import { finishDeploys, mark, startApp, stopApp } from '../platform.js'
import { ask } from '../platform-kit.js'
import { markDepends, markOpened, runScenario } from '../landscape-run.js'

const LEAD = 'Lena Dorsey, integration lead'
const PAYMENTS = 'payments-sys-api'
const NOTIFY = 'notifications-sys-api'
const saved = (s) => JSON.parse(JSON.stringify(s))

// the solved state of part 16, played once and kept; taken from the registered labs when the lab starts, so no import cycle
let SOLVED = null
const solved16 = () => {
  if (!SOLVED) {
    const l = GOLIVE.find((x) => x.id === 'p-golive-16')
    SOLVED = saved(l.solve(saved(l.start())))
  }
  return structuredClone(SOLVED)
}

const runs = (s) => s.landscape?.runs ?? []
const okRun = (s, id, after = -1) => runs(s).some((r) => r.id === id && r.ok && r.t > after)
const failRun = (s, id, app) => runs(s).find((r) => r.id === id && !r.ok && r.failed.includes(app))
const opened = (s, product) => Boolean(s.seen[`landscape:open:${product}`])
const run = (s, id) => runScenario(s, id).state
const back = (s, name) => finishDeploys(startApp(s, name))

const steps = [
  { title: 'Read the handover', how: 'Open the Inbox from the menu under Lab tools.', done: (s) => Boolean(s.seen.inbox) },
  { title: 'Open the Landscape screen', how: 'Menu, Monitoring, Landscape. The map shows the channels, the three API layers, the System APIs and the systems behind them, for the environment at the top (Production).', done: (s) => Boolean(s.seen['landscape:screen']) },
  { title: 'Send the web shop checkout', how: 'Landscape, pick Web shop checkout, Send. Read the trace from the top: the Experience API, the Orders Process API, the seven System APIs, then the order event on Kafka and the order history. Every hop has its answer, its time and the correlation ID.', done: (s) => okRun(s, 'web-checkout') },
  ask(
    'Where is the reservation of the order?',
    'The checkout reserved the stock for the order. In which system, and under what, do you find it?',
    ['In the order management system, as a reservation row', 'In SAP, as a sales order of the web shop (VA03), created by inventory-sys-api', 'In Salesforce, as an Opportunity of the customer', 'In Kafka, as the first order event'],
    1,
    'The reservation is a sales order that inventory-sys-api creates in SAP with BAPI_SALESORDER_CREATEFROMDAT2. SAP counts its quantity as no longer available. The order management system keeps the order itself, Salesforce only answers the customer read, and Kafka carries the event after the order.',
  ),
  { title: 'Find the records in SAP and on the mail server', how: 'In the trace, the records that landed list the SAP sales order and the confirmation mail. Use their Open buttons: SAP GUI (VA03) and the Mail server, webmail of the customer.', done: (s) => opened(s, 'SAP') && opened(s, 'Mail server') },
  ask(
    'Why the Experience API never calls a System API',
    'web-shop-exp-api calls orders-prc-api and never a System API such as payments-sys-api. Why?',
    [
      'The gateway of Anypoint does not allow it',
      'A System API only exposes one system. The business rule that joins several of them (customer, payment, stock, warehouse, mail) lives once in the Process API, so every channel gets the same checkout, and the Experience API only shapes the answer for its channel',
      'System APIs are slower than Process APIs',
      'Experience APIs have no client ID',
    ],
    1,
    'Each layer has one job. System APIs hide a system and own its connector and credentials. Process APIs own the business flow. Experience APIs adapt it to a channel. If the web shop called payments-sys-api directly, the mobile app and the partner API would each rebuild the checkout, and the checkout would change in three places.',
  ),
  { title: 'Follow a loyalty member', how: 'Landscape, Mobile app: loyalty points, Send. The profile joins Salesforce and the loyalty platform. Then the schedule of loyalty-crm-sys-api upserts the members: find the Accounts in the records.', done: (s) => okRun(s, 'mobile-loyalty') },
  { title: 'Stop the payments System API and send the checkout', how: 'Runtime Manager, Production, payments-sys-api, Stop. Landscape, Web shop checkout, Send. The trace stops at payments-sys-api and shows what was not reached: stock, order, warehouse, label and mail.', done: (s) => Boolean(failRun(s, 'web-checkout', PAYMENTS)) },
  ask(
    'The blast radius of payments-sys-api',
    'payments-sys-api is down. Open What depends on this for it. Which scenarios and channels break?',
    [
      'Every scenario of every channel',
      'Only the web shop checkout',
      'Everything that takes or refunds money: the web shop checkout, the partner order and the store return. The product page, the tracking, the stock and the loyalty profile do not use it',
      'Nothing: the Experience API keeps an answer in a cache',
    ],
    2,
    'The impact follows the call graph of the definitions. orders-prc-api and returns-prc-api call payments-sys-api, so each Experience API above them (web shop, partner B2B, store tablet) loses that business event. A browser of products, a tracking and the stock never touch it.',
  ),
  { title: 'See what still works during the outage', how: 'With payments-sys-api still stopped, send Web shop product page: it answers 200. A stopped System API only breaks the scenarios that call it.', done: (s) => { const f = failRun(s, 'web-checkout', PAYMENTS); return Boolean(f) && okRun(s, 'web-browse', f.t) } },
  { title: 'Restore it and send the checkout again', how: 'Runtime Manager, payments-sys-api, Start. Landscape, Web shop checkout, Send: every hop is 2xx again.', done: (s) => { const f = failRun(s, 'web-checkout', PAYMENTS); return Boolean(f) && okRun(s, 'web-checkout', f.t) } },
  { title: 'Follow a B2B EDI order to the SAP IDoc', how: 'Landscape, B2B EDI 850 order from Partner Manager to the SAP IDoc, Send. Find the 850 and the 997 of Bayside Foods in Partner Manager, then the ORDERS05 IDoc in SAP (WE02).', done: (s) => okRun(s, 'b2b-edi') },
  { title: 'Follow a store return and its refund', how: 'Landscape, Store tablet: a return and its refund, Send. The return goes through returns-prc-api to the warehouse, the payment provider and the customer mail. Then the refund appears on Anypoint MQ and in the ActiveMQ ledger, and the pickup on Service Bus: read the queue depth after each message.', done: (s) => okRun(s, 'tablet-return') },
  { title: 'Follow a patient ADT message', how: 'Landscape, Patient ADT message, Send. The A04 goes from Epic over MLLP to hl7-adt-sys-api and the LIS, which answers AA. Then the patient sync reads Epic.', done: (s) => okRun(s, 'patient-adt') },
  ask(
    'Who owns the connector and the credentials',
    'The payment provider changes the API key of Brightmart. Which app has to change, and which apps above it stay untouched?',
    [
      'orders-prc-api and web-shop-exp-api, because they start the payment',
      'Only payments-sys-api, the System API that owns the connector and the key (psp.api.key). The Process and Experience APIs only know its address and their own client ID',
      'Every app that calls payments-sys-api',
      'The API Manager policy of the web shop',
    ],
    1,
    'Credentials and connectors belong to the System API of the system. The layers above call an address with a client ID and secret of their own. A rotated key is one change in one app, and the trace of the checkout shows the hop that fails if the new key is missing.',
  ),
  { title: 'A partial success: stop the notifications System API', how: 'Runtime Manager, Production, notifications-sys-api, Stop. Landscape, Web shop checkout, Send. The trace fails at the last hop, the mail, and the records show that the SAP sales order, the payment and the warehouse release already happened.', done: (s) => runs(s).some((r) => r.id === 'web-checkout' && !r.ok && r.failed.includes(NOTIFY) && r.landed.includes('sap')) },
  ask(
    'An order saved, a customer told it failed',
    'In that run the customer sees an error, but SAP holds the sales order and the payment is authorized. What is the risk, and the right protection?',
    [
      'None: SAP removes the order after the error',
      'The customer pays again and the order is created twice. The Process API needs an idempotency key (the cart ID) and the mail must not fail a confirmed order, so the order flow answers success and retries the mail later',
      'The warehouse stops',
      'The correlation ID is lost',
    ],
    1,
    'A call chain without a transaction across systems leaves partial results. A retry of the same cart must find the order it made, and a side effect such as the mail should not turn a confirmed order into an error.',
  ),
  { title: 'Restore it and read what depends on SAP', how: 'Runtime Manager, notifications-sys-api, Start. Landscape, What depends on this, the system SAP S/4HANA: it lists the apps above it and the scenarios that break when it is down. Send the checkout once more.', done: (s) => Boolean(s.seen['landscape:depends:sap']) && runs(s).some((r) => r.id === 'web-checkout' && !r.ok && r.failed.includes(NOTIFY)) && okRun(s, 'web-checkout', runs(s).findLast((r) => !r.ok)?.t ?? 0) },
]

const lab = {
  id: 'p-golive-17',
  group: 'Brightmart go-live',
  title: 'Go-live part 17: the playground, an order through every layer and every system',
  minutes: 60,
  scenario: 'The go-live is done and the whole landscape runs in Production. Today you play with it. The Landscape screen sends a business event, a checkout, a return, an EDI order, an ADT message, through the real apps of Brightmart and shows every hop: Experience API, Process API, System API, system, with the answer, the time, the correlation ID and the record that landed in SAP, Salesforce, Kafka, the queues, the files and the mail. The API-led story: the 24 integration apps of parts 1 to 7 are the System APIs of the landscape (loyalty-crm-sys-api, sap-orders-sys-api, order-events-sys-api, stock-files-sys-api, hl7-adt-sys-api and the others) next to the 13 System APIs of the estate, and the Process and Experience APIs of parts 8 and up sit on top of them. Stop one app, rotate a secret, change a property, then send the same event again and read where it breaks and which channels you lose.',
  start: () => {
    const s = solved16()
    return { ...s, env: 'Production', seen: {}, landscape: undefined, mail: [...s.mail.slice(-1), { t: s.clock, to: 'you@brightmart.example', subject: 'Go-live part 17: the playground', body: 'The landscape is live. Open Landscape in the menu under Monitoring. Send the checkout of the web shop and follow it through every layer. Then break one thing and send it again: the trace shows where it stops and what you lose.\n\nLena', source: LEAD }] }
  },
  steps,
  why: 'An integration landscape is a graph. A business event enters at a channel, goes down the Experience, Process and System layers and ends in records in several systems. Reading one trace tells you which app owns which connector and credential, where the time goes, and which record to look for in which system. Breaking a piece and sending the same event again tells you its blast radius: the scenarios that call it stop, the others do not, and a partial success leaves records behind that a retry must tolerate.',
  docs: 'https://docs.mulesoft.com/general/api-led-connectivity',
  solve(start) {
    let s = mark(mark(start, 'inbox'), 'landscape:screen')
    s = run(s, 'web-checkout')
    s = markOpened(markOpened(s, 'SAP'), 'Mail server')
    s = run(s, 'mobile-loyalty')
    s = run(stopApp(s, PAYMENTS), 'web-checkout')
    s = run(s, 'web-browse')
    s = run(back(s, PAYMENTS), 'web-checkout')
    for (const id of ['b2b-edi', 'tablet-return', 'patient-adt']) s = run(s, id)
    s = run(stopApp(s, NOTIFY), 'web-checkout')
    s = markDepends(s, 'sap')
    return run(back(s, NOTIFY), 'web-checkout')
  },
  answers: Object.fromEntries(steps.map((st, i) => [i, st.right]).filter(([, r]) => r !== undefined)),
}

export const LABS = [lab]
