// Runs a business scenario through the real state of a lab and builds its trace: every hop with its answer, the logs of
// each app for the correlation ID, the records that landed in each system, and what was not reached.
import { deepClone } from './clone.js'
import { advance, appNamed, callApi, mark, MINUTE, runNow, stamp } from './platform.js'
import { CHANNELS as CLIENTS } from './platform-enterprise.js'
import { putFile } from './platform-systems.js'
import { sendTest, TEST_MRN } from './platform-hl7.js'
import { requestTest as requestB2bTest } from './platform-b2b.js'
import { createTestOrder } from './platform-shopify.js'
import { sideView } from './platform-sides.js'
import { TRADE_ACCOUNTS } from './platform-shop.js'
import { SCAN_HEADER } from './failures/setup-azure-files.pkg.js'
import { gauges, landed, NAMES, snapshot } from './landscape-probes.js'
import { defOf, layerOf, planApps, planOf, routeOf, systemsOfApp, SYSTEMS } from './landscape-model.js'

const PRD = 'Production'
const PARTNER_ID = 'bayside-foods'
// the trade account of the partner that orders by REST (Driftwood Cafes, B-1001): a business customer, not a shopper
const TRADE = TRADE_ACCOUNTS[0]
const DEFAULTS = { customerId: 'C-7', sku: 'H-100', orderId: 'O-2001', storeId: 'S-12' }
const treeApps = (h) => [h.app, ...h.children.flatMap(treeApps)]
const clip = (t, n = 240) => (String(t).length > n ? `${String(t).slice(0, n)}...` : String(t))

// one request of a scenario. `as` is the client: a channel (by name), 'process' or 'experience' (the client of the apps), or null
export const api = (o) => ({ kind: 'api', ...o })
export const flow = (o) => ({ kind: 'flow', ...o })
export const custom = (o) => ({ kind: 'custom', ...o })
const when = (n) => `${stamp(n).slice(5, 16).replace(/[-: ]/g, '')}`

export const SCENARIOS = [
  { id: 'web-checkout', channel: 'web', title: 'Web shop checkout', blurb: 'A customer pays for a cart. Orders Process API reads the customer in Salesforce, authorizes the payment, reserves the stock as a sales order in SAP, books the order, releases the warehouse, buys the carrier label and sends the confirmation mail. Then the order event goes to Kafka and the order history is copied to SQL Server.', steps: [
    api({ title: 'The customer pays', as: 'Brightmart Web Shop', app: 'web-shop-exp-api', m: 'POST', p: () => '/checkout', body: (x) => JSON.stringify({ cartId: 'K-55', payment: 'card', customerId: x.customerId, sku: x.sku, qty: 1 }) }),
    api({ title: 'The order event is published', app: 'order-events-sys-api', m: 'POST', p: () => '/orders/test-events?count=1', wait: 2, listeners: ['warehouse-events-sys-api'] }),
    flow({ title: 'The order history is copied', app: 'order-history-sys-api', flow: 'history-sync-flow' }),
  ] },
  { id: 'web-browse', channel: 'web', title: 'Web shop product page', blurb: 'A visitor opens a product. Catalog joins the product (PIM), the price and the availability (SAP stock and the store count from SQL Server).', steps: [
    api({ title: 'The visitor opens the product', as: 'Brightmart Web Shop', app: 'web-shop-exp-api', m: 'GET', p: (x) => `/products/${x.sku}` }),
  ] },
  { id: 'mobile-tracking', channel: 'mobile', title: 'Mobile app: where is my parcel', blurb: 'The customer opens the tracking of an order. Shipments reads the order and asks the carrier. When the carrier does not answer, the answer has the order status only.', steps: [
    api({ title: 'The customer opens the tracking', as: 'Brightmart Mobile App', app: 'mobile-app-exp-api', m: 'GET', p: (x) => `/orders/${x.orderId}/tracking` }),
    api({ title: 'The carrier posts a proof of delivery', app: 'pod-aws-sys-api', m: 'POST', p: () => '/pod', body: (x) => JSON.stringify({ shipment: `SL-${x.n}`, order: x.orderId, deliveredAt: '2026-11-19T10:00:00Z', signedBy: 'M. Quinn' }), wait: 2 }),
  ] },
  { id: 'mobile-loyalty', channel: 'mobile', title: 'Mobile app: loyalty points', blurb: 'The customer opens the profile. Customers joins the Salesforce account with the loyalty account. The loyalty members are also upserted into Salesforce by a schedule.', steps: [
    api({ title: 'The customer opens the profile', as: 'Brightmart Mobile App', app: 'mobile-app-exp-api', m: 'GET', p: (x) => `/me/${x.customerId}` }),
    flow({ title: 'The loyalty members are upserted', app: 'loyalty-crm-sys-api', flow: 'loyalty-customer-sync' }),
  ] },
  { id: 'tablet-stock', channel: 'tablet', title: 'Store tablet: stock and sales of the store', blurb: 'A store assistant checks the stock of a product and the sales of the day. Both read SQL Server (the POS tables), the stock also reads SAP.', steps: [
    api({ title: 'The assistant checks the stock', as: 'Store Tablet', app: 'store-tablet-exp-api', m: 'GET', p: (x) => `/availability/${x.sku}` }),
    api({ title: 'The assistant opens the store dashboard', as: 'Store Tablet', app: 'store-tablet-exp-api', m: 'GET', p: (x) => `/stores/${x.storeId}/dashboard` }),
  ] },
  { id: 'tablet-return', channel: 'tablet', title: 'Store tablet: a return and its refund', blurb: 'A customer returns a parcel in a store. Returns reads the order and the customer, books the receipt in the warehouse, asks the payment provider for the refund and mails the customer. The refund goes to Anypoint MQ and to the ActiveMQ ledger, and the store pickup is announced on Service Bus.', steps: [
    api({ title: 'The assistant registers the return', as: 'Store Tablet', app: 'store-tablet-exp-api', m: 'POST', p: () => '/returns', body: (x) => JSON.stringify({ orderId: x.orderId, customerId: x.customerId, reason: 'damaged' }) }),
    api({ title: 'The refund request goes to Anypoint MQ', app: 'returns-queue-sys-api', m: 'POST', p: () => '/returns/test?count=1', wait: 2, listeners: ['returns-queue-sys-api'] }),
    api({ title: 'The refund is booked in the ledger', app: 'refund-ledger-sys-api', m: 'POST', p: () => '/refunds/test?count=1', wait: 1 }),
    api({ title: 'The pickup is announced', app: 'store-pickup-sys-api', m: 'POST', p: () => '/pickups/test?count=1', wait: 2 }),
  ] },
  { id: 'b2b-rest', channel: 'partner', title: 'Partner B2B order by REST', blurb: `${TRADE.name} (trade account ${TRADE.id}) orders through the partner API. It uses the same Orders Process API as the web shop, so the order reaches SAP, the payment provider, the warehouse and the carrier.`, steps: [
    api({ title: 'The partner posts an order', as: TRADE.name, token: 'valid', app: 'partner-b2b-exp-api', m: 'POST', p: () => '/orders', body: (x) => JSON.stringify({ cartId: 'K-77', payment: 'invoice', customerId: TRADE.id, sku: x.sku, qty: 24 }) }),
  ] },
  { id: 'b2b-edi', channel: 'partner', title: 'B2B EDI 850 order from Partner Manager to the SAP IDoc', blurb: 'Bayside Foods sends an X12 850 over AS2. Partner Manager validates it and answers a 997. The order API creates an order for it and the order is sent to SAP as an ORDERS05 IDoc.', steps: [
    custom({ title: 'Bayside Foods sends a test 850', apps: ['b2b-orders-sys-api'], systems: ['b2b'], run: (s, env) => (env === PRD ? sideView(requestB2bTest(sideView(s, PRD), PARTNER_ID), PRD) : requestB2bTest(s, PARTNER_ID)), wait: 5, listeners: ['b2b-orders-sys-api'] }),
    api({ title: 'The order is sent to SAP', app: 'sap-orders-sys-api', m: 'POST', p: () => '/orders', body: () => '{"customer":"4712","material":"H-1300","qty":2}' }),
  ] },
  { id: 'supplier-po', channel: 'supplier', title: 'Purchase order to a supplier', blurb: 'Replenishment buys stock. Purchasing creates the purchase order in SAP and sends the EDI 850 to Northwind over AS2. The supplier reads the purchase order through its own API.', steps: [
    api({ title: 'Purchasing creates the purchase order', as: 'experience', app: 'purchasing-prc-api', m: 'POST', p: () => '/purchase-orders', body: () => '{"sku":"H-100","qty":480}' }),
    api({ title: 'The supplier reads the purchase order', as: 'Northwind Supplies', token: 'valid', app: 'supplier-exp-api', m: 'GET', p: () => '/purchase-orders/PO-7781' }),
  ] },
  { id: 'supplier-stock-file', channel: 'supplier', title: 'Supplier stock file on SFTP', blurb: 'Brightline Supply drops a stock CSV into its SFTP folder. The listener reads it, loads the stock lines and moves the file to the archive. The stock snapshot goes to Snowflake.', steps: [
    custom({ title: 'The supplier uploads a stock file', apps: ['stock-files-sys-api'], systems: ['sftp'], listeners: ['stock-files-sys-api'], wait: 2, run: (s, env) => {
      const a = appNamed(s, 'stock-files-sys-api', env)
      const p = { ...a?.props }
      return putFile(s, p['sftp.host'] ?? NAMES[env].sftp, `${p['sftp.inDir'] ?? '/partners/brightline/in'}/stock-${when(s.clock)}.csv`, 'sku,warehouse,available\nH-100,DUB-1,240\nH-200,DUB-1,75\nH-300,ROT-2,310\n')
    } }),
    flow({ title: 'The stock snapshot is loaded into Snowflake', app: 'stock-dw-sys-api', flow: 'stock-snapshot-flow' }),
  ] },
  { id: 'store-sales-files', channel: 'internal', title: 'Store sales zip and warehouse scans', blurb: 'The legacy POS server writes a sales zip to FTP and the handheld scanners write counts to an Azure file share. Two listeners book them.', steps: [
    custom({ title: 'The POS exports the sales zip', apps: ['pos-export-sys-api'], systems: ['ftp'], listeners: ['pos-export-sys-api'], wait: 6, run: (s, env) => {
      const p = { ...appNamed(s, 'pos-export-sys-api', env)?.props }
      return putFile(s, p['ftp.host'] ?? NAMES[env].ftp, `${p['ftp.inDir'] ?? '/export/outbox'}/pos-sales-${when(s.clock)}.zip`, '', { size: 18432, binary: true })
    } }),
    custom({ title: 'A scanner writes a count file', apps: ['scanner-files-sys-api'], systems: ['azfiles'], listeners: ['scanner-files-sys-api'], wait: 2, run: (s, env) => {
      const p = { ...appNamed(s, 'scanner-files-sys-api', env)?.props }
      return putFile(s, `share:${p['share.account'] ?? NAMES[env].files}/${p['share.name'] ?? 'scanner-files'}`, `${p['share.scansDir'] ?? 'scans'}/scan-${when(s.clock)}.csv`, `${SCAN_HEADER}\nA-01-03,H-100,4\nA-02-11,H-200,1\n`)
    } }),
  ] },
  { id: 'patient-adt', channel: 'hospital', title: 'Patient ADT message', blurb: 'Epic at Bayview Health sends an HL7 ADT A04 over MLLP. The intake validates it and forwards it to the LIS, and the LIS answers with the ACK. The patient sync reads the patient back from the Epic FHIR API.', steps: [
    custom({ title: 'Epic sends the ADT A04', apps: ['hl7-adt-sys-api'], systems: ['hl7'], listeners: ['hl7-adt-sys-api'], wait: 2, run: (s, env) => sendTest(s, NAMES[env].iface, 'A04').state }),
    flow({ title: 'The patient sync reads Epic', app: 'epic-patients-sys-api', flow: 'patient-sync-flow' }),
    api({ title: 'A nurse reads one patient', app: 'epic-patients-sys-api', m: 'GET', p: (x) => `/patients/${x.mrn}` }),
  ] },
  { id: 'new-worker', channel: 'internal', title: 'New worker from Workday', blurb: 'HR hires a worker in Workday. The worker feed sends the active workers to the identity hub, so the worker gets an account. The customer export also runs for the CRM team.', steps: [
    flow({ title: 'The worker feed runs', app: 'workday-workers-sys-api', flow: 'worker-feed-flow' }),
    flow({ title: 'The customer export runs', app: 'customer-export-sys-api', flow: 'customer-export-flow' }),
  ] },
  { id: 'warehouse-alert', channel: 'internal', title: 'Warehouse alert to ServiceNow', blurb: 'Monitoring of the warehouse raises an alert. The incident bridge opens an incident, or adds a work note when the alert is already open. The customer record is also mirrored to Dynamics.', steps: [
    api({ title: 'The monitoring posts an alert', app: 'servicenow-incidents-sys-api', m: 'POST', p: () => '/alerts', body: (x) => JSON.stringify({ key: `WMS-${x.n}`, ci: 'wms-dub1', summary: 'Pick queue above 500 orders', impact: '2' }) }),
    api({ title: 'The customer is mirrored to Dynamics', app: 'dynamics-customers-sys-api', m: 'POST', p: () => '/customers', body: (x) => JSON.stringify({ accountNumber: `C-${x.n}`, name: 'Brightmart Test Customer', city: 'Leeds' }) }),
  ] },
  { id: 'shopify-order', channel: 'shopify', title: 'Order in the Shopify store', blurb: 'A buyer orders in the live Shopify store. The webhook reaches the bridge, which checks the signature and puts the order on Anypoint MQ. The order API stores it.', steps: [
    custom({ title: 'A test order is made in Shopify', apps: ['shopify-webhooks-sys-api', 'shopify-orders-sys-api'], systems: ['shopify', 'mq'], listeners: ['shopify-webhooks-sys-api', 'shopify-orders-sys-api'], wait: 2, run: (s, env) => (env === PRD ? sideView(createTestOrder(sideView(s, PRD), { sku: 'H-1250', qty: 1 }).state, PRD) : createTestOrder(s, { sku: 'H-1250', qty: 1 }).state) }),
  ] },
  { id: 'carrier-events', channel: 'carrier', title: 'Carrier tracking event in Oracle', blurb: 'Bayline posts a tracking event. The API inserts it and sets the status of the shipment in one transaction.', steps: [
    api({ title: 'The carrier posts a tracking event', app: 'carrier-events-sys-api', m: 'POST', p: () => '/tracking-events', body: () => '{"shipmentId":500103,"status":"PICKED_UP","location":"Rotterdam"}' }),
  ] },
  { id: 'order-mail', channel: 'web', title: 'Order confirmation by the mail System API', blurb: 'The order mail System API sends a confirmation over SMTP to a mailbox and reads the replies over IMAP.', steps: [
    api({ title: 'The confirmation is sent', app: 'order-mail-sys-api', m: 'POST', p: (x) => `/orders/${x.orderId}/confirmation`, body: () => '{"email":"qa-shop@brightmart.example","name":"QA shop"}' }),
  ] },
]
export const scenarioOf = (id) => SCENARIOS.find((x) => x.id === id)

// the planned apps and systems of a scenario, from the definitions, for the "what breaks" views
export function planOfScenario(sc, params = DEFAULTS) {
  const x = { ...DEFAULTS, n: 1, ...params }
  const apps = new Set()
  const systems = new Set()
  const plans = []
  for (const st of sc.steps) {
    const names = []
    if (st.kind === 'api') {
      const plan = planOf(st.app, st.m, st.p(x))
      plans.push(plan)
      names.push(...planApps(plan))
    } else {
      names.push(st.app, ...(st.apps ?? []), ...(st.listeners ?? []))
    }
    for (const n of names.filter(Boolean)) {
      apps.add(n)
      systemsOfApp(n).forEach((id) => systems.add(id))
    }
    ;(st.systems ?? []).forEach((id) => systems.add(id))
  }
  return { apps: [...apps], systems: [...systems], plans }
}
export const scenariosUsing = (kind, name, params) => SCENARIOS.filter((sc) => planOfScenario(sc, params)[kind === 'system' ? 'systems' : 'apps'].includes(name))

// ---------- the trace of a traced app: its log lines with the correlation ID ----------

const CALLED = /^Called https?:\/\/([a-z0-9-]+)-lab1a2\.\S*?\/api(\/\S*?), (\S+) in (\d+) ms$/
const RECEIVED = /^(GET|POST|PUT|DELETE|PATCH) (\S+) received$/
const ANSWERED = /^Answered (\d+) in (\d+) ms$/

function segmentsOf(app, cid) {
  const segs = []
  for (const l of app?.logs ?? []) {
    if (!l.text.startsWith(`event:${cid} `)) continue
    const text = l.text.slice(`event:${cid} `.length)
    const m = text.match(RECEIVED)
    if (m) segs.push({ m: m[1], p: m[2], lines: [], used: false })
    else segs.at(-1)?.lines.push({ level: l.level, text })
  }
  return segs
}

function hopOf(state, env, name, m, p, cid, segsByApp) {
  const app = appNamed(state, name, env)
  const segs = (segsByApp[name] ??= segmentsOf(app, cid))
  const seg = segs.find((x) => !x.used && x.m === m && x.p === p)
  const node = { app: name, layer: layerOf(name), m, p, systems: systemsOfApp(name), children: [], skipped: [], lines: [], status: null, ms: null }
  if (!seg) {
    node.noLog = true
    node.stopped = !app ? 'not deployed' : app.status !== 'Running' ? app.status : null
    return node
  }
  seg.used = true
  const answered = seg.lines.map((l) => l.text.match(ANSWERED)).find(Boolean)
  node.status = answered ? Number(answered[1]) : null
  node.ms = answered ? Number(answered[2]) : null
  node.lines = seg.lines.filter((l) => !ANSWERED.test(l.text) && !CALLED.test(l.text)).map((l) => ({ level: l.level, text: clip(l.text, 300) })).slice(0, 14)
  const err = seg.lines.find((l) => /Error type:/.test(l.text))
  if (err) node.error = (err.text.match(/Error type: (\S+)/) ?? [])[1]
  const route = routeOf(name, m, p)
  const called = seg.lines.map((l) => l.text.match(CALLED)).filter(Boolean)
  // the calls of the route up to the one that failed; the calls after it undo the ones before (a saga, platform-shop.js
  // SHOP_UNDO), with their method from the log of the app they called or from the line that says they failed
  let made = called.length
  called.forEach((c, i) => {
    const undoing = i >= made
    const call = undoing ? null : route?.calls[i]
    const theirs = undoing && (segsByApp[c[1]] ??= segmentsOf(appNamed(state, c[1], env), cid)).find((x) => !x.used && x.p === c[2])
    const failedUndo = undoing && seg.lines.find((l) => l.text.startsWith('Compensation failed: ') && l.text.includes(`/api${c[2]} answered`))
    const m = undoing ? theirs?.m ?? failedUndo?.text.split(' ')[2] ?? 'POST' : call?.[1] ?? 'GET'
    const child = hopOf(state, env, c[1], m, c[2], cid, segsByApp)
    if (child.status === null) {
      child.status = /^\d+$/.test(c[3]) ? Number(c[3]) : 0
      child.ms = Number(c[4])
      child.error = /^\d+$/.test(c[3]) ? undefined : c[3]
    }
    // a call that may fail without failing the request: a fallback, or work kept as pending (a refund that waits)
    child.soft = call?.[3] === 'fallback' || call?.[3] === 'pending'
    if (undoing) child.compensation = true
    else if (!child.soft && (child.status === 0 || child.status >= 400)) made = i + 1
    node.children.push(child)
  })
  // what the route would have called next, and did not
  const failed = node.status >= 400 || node.status === null
  if (failed && route) node.skipped = route.calls.slice(made).map((c) => ({ app: c[0], m: c[1], p: c[2] }))
  return node
}

export const failedHops = (node, out = []) => {
  const bad = node.status === null || node.status >= 400 || node.status === 0
  const kids = node.children.filter((c) => !c.soft || c.status >= 400)
  const deeper = kids.flatMap((c) => failedHops(c))
  if (deeper.length) return [...out, ...deeper]
  return bad ? [...out, node] : out
}

// ---------- running ----------

const clientFor = (s, as) => {
  if (!as) return {}
  if (as === 'process' || as === 'experience') {
    const c = s.clients.find((x) => x.name === `brightmart-${as}-apps`)
    return { client: c?.name, clientId: c?.clientId, clientSecret: c?.clientSecret }
  }
  const c = CLIENTS.find((x) => x.name === as) ?? s.clients.find((x) => x.name === as)
  return { client: c?.name, clientId: c?.clientId, clientSecret: c?.clientSecret }
}

const eventsFor = (s, app, env, t0) => (s.events ?? []).filter((e) => e.app === app && e.env === env && e.t >= t0 && (e.k === 'job' || e.k === 'msg'))
const logsFor = (s, app, env, t0) => (appNamed(s, app, env)?.logs ?? []).filter((l) => l.t >= t0).slice(-12).map((l) => ({ level: l.level, text: clip(l.text, 300) }))

function listenerHop(s, env, name, t0) {
  const app = appNamed(s, name, env)
  const ev = eventsFor(s, name, env, t0)
  const lines = logsFor(s, name, env, t0)
  const bad = ev.some((e) => e.s !== 'ok') || lines.some((l) => l.level === 'ERROR')
  return { app: name, layer: layerOf(name), kind: 'listener', systems: systemsOfApp(name), children: [], skipped: [], lines, status: !app || app.status !== 'Running' ? 503 : bad ? 500 : 200, ms: ev.reduce((n, e) => n + (e.ms ?? 0), 0) || null, error: ev.find((e) => e.e)?.e, stopped: app && app.status !== 'Running' ? app.status : null, runs: ev.length }
}

export function runStep(s, env, sc, st, x, trace) {
  const t0 = s.clock
  const before = snapshot(s, env)
  let cur = s
  const step = { title: st.title, kind: st.kind, app: st.app ?? st.apps?.[0], root: null, listeners: [], gauges: [], t: t0 }
  if (st.kind === 'api') {
    const path = st.p(x)
    const cl = clientFor(s, st.as)
    const body = st.body ? st.body(x) : ''
    const r = callApi(cur, { env, app: st.app, method: st.m, path, body, token: st.token, ...cl })
    cur = r.state
    const res = r.response
    step.req = { m: st.m, p: path, body: clip(body, st.keep ?? 300), as: cl.client ?? (st.as ? st.as : 'no client (an internal smoke call)') }
    step.cid = res.cid
    step.res = { status: res.status, ms: res.ms, body: clip(res.body, st.keep ?? 400), policy: res.policy }
    const plain = defOf(st.app)
    const root = res.cid && plain ? hopOf(cur, env, st.app, st.m, path.split('?')[0] === path ? path : path, res.cid, {}) : null
    step.root = root ?? { app: st.app, layer: layerOf(st.app), m: st.m, p: path, systems: systemsOfApp(st.app), children: [], skipped: [], lines: logsFor(cur, st.app, env, t0), status: res.status, ms: res.ms }
    if (root?.noLog) Object.assign(step.root, { status: res.status, ms: res.ms, error: res.policy ? `Policy: ${res.policy}` : undefined, lines: [] })
    if (!root) step.root.error = res.policy ? `Policy: ${res.policy}` : undefined
  } else if (st.kind === 'flow') {
    cur = runNow(cur, st.app, st.flow)
    step.req = { m: 'RUN', p: `${st.flow}`, body: '', as: 'the scheduler of Runtime Manager' }
    step.root = listenerHop(cur, env, st.app, t0)
  } else {
    cur = st.run(cur, env, x)
    step.req = { m: 'EVENT', p: st.title, body: '', as: 'the sender' }
    step.root = { app: st.apps?.[0], layer: null, kind: 'event', systems: st.systems ?? [], children: [], skipped: [], lines: [], status: 200, ms: null }
  }
  const sysIds = new Set([...(st.systems ?? []), ...(st.app ? systemsOfApp(st.app) : []), ...(st.listeners ?? []).flatMap(systemsOfApp)])
  step.gauges = gauges(cur, env).filter((g) => sysIds.has(g.system))
  if (st.wait) cur = advance(cur, st.wait * MINUTE)
  else if (st.kind === 'api' && step.cid) cur = advance(cur, MINUTE)
  const apps = st.listeners ?? []
  step.listeners = apps.filter((a) => a !== st.app || st.kind !== 'api').map((a) => listenerHop(cur, env, a, t0))
  if (st.kind === 'api' && st.wait && !step.listeners.length && !step.root.noLog && !defOf(st.app)) step.root.lines = logsFor(cur, st.app, env, t0)
  if (st.kind === 'api' && !step.root.lines?.length && !defOf(st.app)) step.root.lines = logsFor(cur, st.app, env, t0)
  const after = snapshot(cur, env)
  const names = new Set([...treeApps(step.root), ...step.listeners.flatMap(treeApps), st.app, ...(st.apps ?? [])].filter(Boolean))
  const rel = new Set([...sysIds, ...[...names].flatMap(systemsOfApp)])
  step.landed = landed(before, after).filter((r) => rel.has(r.system) && (!r.by || names.has(r.by)) && r.system !== 'splunk')
  step.gaugesAfter = gauges(cur, env).filter((g) => sysIds.has(g.system))
  const bad = [step.root, ...step.listeners].flatMap((h) => failedHops(h))
  step.ok = bad.length === 0
  step.failed = bad.map((h) => ({ app: h.app, status: h.status, error: h.error ?? h.lines?.find((l) => l.level === 'ERROR')?.text?.match(/Message: ([^\n]+)/)?.[1] ?? null, stopped: h.stopped ?? null }))
  trace.steps.push(step)
  return cur
}

// The playground is run again and again, so each run ends by cutting the histories to their newest lines, the way a new
// day of the go-live does (golive.lab.js nextDay). Configuration and data stay.
export function trimmed(state) {
  const s = deepClone(state)
  const cut = (list, n) => (Array.isArray(list) && list.length > n ? list.slice(-n) : list)
  for (const a of s.apps) a.logs = cut(a.logs, 14)
  s.events = cut(s.events, 120)
  const sp = s.observability?.splunk
  if (sp) {
    sp.events = cut(sp.events, 12)
    sp.hec = cut(sp.hec, 12)
  }
  if (s.observability) s.observability.traces = cut(s.observability.traces, 3)
  if (s.mailServer) s.mailServer.log = cut(s.mailServer.log, 12)
  if (s.snowflake) for (const k of ['queries', 'logins']) s.snowflake[k] = cut(s.snowflake[k], 6)
  if (s.epic) for (const k of ['audit', 'tokenLog']) s.epic[k] = cut(s.epic[k], 20)
  for (const o of Object.values(s.salesforce?.orgs ?? {})) for (const k of ['apiLog', 'loginHistory']) o[k] = cut(o[k], 30)
  for (const x of Object.values(s.systems?.servers ?? {})) x.log = cut(x.log, 8)
  for (const x of Object.values(s.systems?.storage ?? {})) x.log = cut(x.log, 8)
  return s
}

// Sends a scenario through the lab: { state, trace }. The state keeps the last trace and a list of runs.
export function runScenario(state, id, params = {}) {
  const sc = scenarioOf(id)
  const env = state.env
  const mrn = String(appNamed(state, 'epic-patients-sys-api', env)?.props?.['sync.mrns'] ?? '').split(',')[0] || TEST_MRN
  const x = { ...DEFAULTS, mrn, ...params, n: 9000 + Math.floor(state.clock / MINUTE) % 900 }
  const trace = { id, title: sc.title, channel: sc.channel, env, t: state.clock, steps: [] }
  let s = state
  for (const st of sc.steps) s = runStep(s, env, sc, st, x, trace)
  trace.ok = trace.steps.every((st) => st.ok)
  trace.failed = trace.steps.flatMap((st) => st.failed)
  trace.systems = [...new Set(trace.steps.flatMap((st) => [...st.landed.map((r) => r.system)]))]
  const plan = planOfScenario(sc, x)
  trace.plan = { apps: plan.apps, systems: plan.systems }
  const runs = [...(s.landscape?.runs ?? []), { id, env, t: trace.t, ok: trace.ok, failed: trace.failed.map((f) => f.app), landed: trace.systems }].slice(-40)
  s = trimmed(s)
  s = { ...mark(mark(s, `landscape:run:${id}`), trace.ok ? `landscape:ok:${id}` : `landscape:fail:${id}`), landscape: { ...s.landscape, runs, last: trace } }
  return { state: s, trace }
}

// the learner looked at what depends on an app or a system (a mark for the steps of the lab)
export const markDepends = (state, name) => mark(state, `landscape:depends:${name}`)
export const markOpened = (state, product) => mark(state, `landscape:open:${product}`)
export const systemName = (id) => SYSTEMS[id]?.name ?? id
export const runsOf = (state, id) => (state.landscape?.runs ?? []).filter((r) => r.id === id)
