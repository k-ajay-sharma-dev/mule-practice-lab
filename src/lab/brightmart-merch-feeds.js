// The integrations of Merchandise Hub (brightmart-merch.js): three Mule apps carry the data of SAP, the shop and the
// stores to the hub, and bring back what the planner approved.
//
// merch-masterdata-sync        suppliers, stores, items and prices to the hub API, within a minute of a change
// merch-sales-inventory-job    01:30: sales (web, app, till) and stock as CSV files to sftp.brightmart.lab /out/merch;
//                              the hub picks them up, archives them and makes a new planning run
// merch-orders-prc-api         purchase orders and goods receipts to the hub; approved proposals become purchase orders
//                              through the supplier flow of the Back office, approved allocations move stock to the stores
//
// What still has to go out is not queued: it is the difference between the source and what was sent (state.merchSync),
// so a hub, SAP or app outage waits by itself and applies once. A record the hub refuses goes to state.merch.rejects.
//
// The apps run in Sandbox. The lab of go-live part 15 (state.merchLab) also runs them in Production, against the Production
// side of the state (platform-sides.js), where state.merchEnv says so.
import { deepClone } from './clone.js'
import { appNamed, MINUTE, newApp, registerDailyJob, replicaName, stamp } from './platform.js'
import { sideView } from './platform-sides.js'
import { LAYER_PROPERTY } from './platform-led.js'
import { defaultObservability, fill as fillObservability, loggingOf } from './platform-observability.js'
import { putFile } from './platform-systems.js'
import { dbDraft, runSqlIn, tableOf } from './platform-db.js'
import { productIn, PRODUCTS } from './platform-shop.js'
import { adjustStock, inventory, netPriceOf, replenish } from './brightmart-control.js'
import { priceOf } from './brightmart-sor.js'
import { STORES } from './brightmart-pos.js'
import { DEPARTMENT_OF, ensureMerch, newMerch, proposeOrders } from './brightmart-merch.js'

export const MASTER_APP = 'merch-masterdata-sync'
export const SALES_APP = 'merch-sales-inventory-job'
export const ORDERS_APP = 'merch-orders-prc-api'
export const SALES_FLOW = 'merch-sales-inventory-flow'
const ENV = 'Sandbox'
const SPACE = 'brightmart-ps' // the private space of the Brightmart apps (platform-enterprise.js)
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
const SFTP_HOST = 'sftp.brightmart.lab'
const OUT = '/out/merch'
const ARCHIVE = '/archive/merch'
const HUB_URL = 'https://merchandise-hub.brightmart.lab/api'
const SQL = 'brightmart-sql'
const STORE_STOCK = 'dbo.pos_store_stock'
const NORTHWIND = '300100' // the vendor of Northwind Supplies in SAP, the one supplier the order flow serves
const SUPPLIERS = { [NORTHWIND]: 'Northwind Supplies' }
const KEEP_REJECTS = 40
const KEEP_ARCHIVE = 4
const KEEP_OUT = 30

export const FEEDS = [
  { name: 'suppliers', app: MASTER_APP, way: 'to the hub' },
  { name: 'stores', app: MASTER_APP, way: 'to the hub' },
  { name: 'items', app: MASTER_APP, way: 'to the hub' },
  { name: 'prices', app: MASTER_APP, way: 'to the hub' },
  { name: 'sales', app: SALES_APP, way: 'to the hub' },
  { name: 'stock', app: SALES_APP, way: 'to the hub' },
  { name: 'purchase-orders', app: ORDERS_APP, way: 'to the hub' },
  { name: 'receipts', app: ORDERS_APP, way: 'to the hub' },
  { name: 'proposals', app: ORDERS_APP, way: 'from the hub' },
  { name: 'allocations', app: ORDERS_APP, way: 'from the hub' },
]
const MASTER = ['suppliers', 'stores', 'items', 'prices']
const ORDER_FEEDS = ['purchase-orders', 'receipts']

const no = (state, message) => ({ state, ok: false, message })
const q = (v) => `'${String(v).replace(/'/g, "''")}'`
const hex = (text) => {
  let h = 2166136261
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}
const cidFor = (s, what) => `${hex(`${what}:${s.clock}`)}-3mh1-11f1`
// the environment whose system side is the one at hand: Sandbox, or Production on the side of it
const envOf = (s) => s.merchEnv ?? ENV
const running = (s, name) => appNamed(s, name, envOf(s))?.status === 'Running'
// the SFTP server the nightly job writes to: the one of its property
const hostOf = (s) => appNamed(s, SALES_APP, envOf(s))?.props?.['sftp.host'] || SFTP_HOST
const hubUp = (s) => s.merch?.up !== false
const sapDown = (s) => s.backends?.erp?.up === false
const sftpUp = (s) => s.systems?.servers?.[hostOf(s)]?.up !== false
// in the lab the job logs in with its own user, so a wrong password or host fails
function sftpLogin(s) {
  if (!s.merchLab) return true
  const app = appNamed(s, SALES_APP, envOf(s))
  const user = s.systems?.servers?.[hostOf(s)]?.users?.[app?.props?.['sftp.user']]
  return Boolean(user) && user.password === app.secrets?.['sftp.password']
}
const vendorOf = (s, sku) => s.sap?.materials?.[sku]?.vendor ?? NORTHWIND

// the lines of an app in Runtime Manager and, through the forwarder, in Splunk; changes the draft
function log(s, name, level, text, cid) {
  const env = envOf(s)
  const app = appNamed(s, name, env)
  if (!app) return
  app.logs = [...(app.logs ?? []), { t: s.clock, level, text: `event:${cid} ${text}`, logger: LOGGER, config: app.config, pod: replicaName(app) }].slice(-120)
  if (loggingOf(app).custom) return
  s.observability ??= defaultObservability(s.clock)
  const sp = fillObservability(s.observability).splunk
  if (sp.up !== false) sp.events = [...sp.events, { _time: s.clock, index: 'mule', sourcetype: 'mule:app', source: 'http:mule-apps', host: name, app: name, env, level, loggerName: LOGGER, message: text.slice(0, 300), correlationId: cid }].slice(-250)
}

// ---------- the state of the integrations, and the apps ----------

const newFeed = () => ({ lastRun: 0, sent: 0, accepted: 0, rejected: 0, waiting: 0 })
// changes a draft: state.merch with a row for every feed, and state.merchSync
function prepare(s) {
  s.merch = { ...newMerch(), ...s.merch }
  for (const f of FEEDS) s.merch.feeds[f.name] ??= newFeed()
  s.merchSync ??= {}
  s.merchSync.sent ??= {}
  for (const f of [...MASTER, ...ORDER_FEEDS]) s.merchSync.sent[f] ??= {}
  return s
}

// Adds the three apps to the open console, once (platform-enterprise.js). state.merchSync.apps remembers that, so an app
// the learner deleted stays deleted.
export function merchApps(state) {
  if (state.merchSync?.apps || !state.apps.some((a) => a.name === 'mobile-app-exp-api')) return state
  const s = prepare(deepClone(state))
  const add = (name, props, secrets) => {
    if (s.apps.some((a) => a.name === name && a.env === ENV)) return
    s.apps.push(newApp(name, { target: SPACE, publicEndpoint: false, updated: (s.clock ?? 0) - 3 * 86400000, props: { [LAYER_PROPERTY]: 'Process', 'merch.hub.url': HUB_URL, 'merch.client.id': name, ...props }, secrets: { 'merch.client.secret': 'lab', ...secrets } }))
    s.jars.push(name)
  }
  add(MASTER_APP, {}, {})
  add(SALES_APP, { 'sftp.host': SFTP_HOST, 'merch.folder': OUT }, { 'sftp.password': 'lab' })
  add(ORDERS_APP, {}, {})
  s.merchSync.apps = true
  return s
}

// ---------- what goes to the hub API ----------

// [{ key, sig, data }] of a feed: data goes to the hub, a change of sig sends it again
function recordsOf(s, feed) {
  const row = (key, data, sig = data) => ({ key, data, sig: hex(JSON.stringify(sig)) }) // only the hash is remembered
  if (feed === 'suppliers') return Object.entries(SUPPLIERS).map(([id, name]) => row(id, { id, name }))
  if (feed === 'stores') return STORES.map((x) => row(x.id, { id: x.id, name: x.name }))
  if (feed === 'items')
    return PRODUCTS.map((p) => {
      const item = { sku: p.sku, name: String(productIn(s.systemsOfRecord, p.sku)?.name ?? p.name), department: DEPARTMENT_OF[p.department], category: p.category, supplier: vendorOf(s, p.sku) }
      return row(p.sku, { ...item, cost: netPriceOf(p.sku), price: priceOf(s, p.sku).sale }, item)
    })
  if (feed === 'prices') return Object.keys(s.merch?.items ?? {}).map((sku) => row(sku, { sku, price: priceOf(s, sku).sale, cost: netPriceOf(sku) }))
  const pos = Object.values(s.sap?.pos ?? {})
  if (feed === 'purchase-orders') return pos.map((po) => row(po.ebeln, { po: po.ebeln, vendor: po.vendor, lines: po.items.map((i) => ({ sku: i.matnr, qty: i.qty, received: i.received ?? 0 })), confirmation: po.confirmation?.status ?? null, notices: po.asns?.length ?? 0 }))
  return pos.flatMap((po) => (po.receipts ?? []).map((r) => row(`${r.doc}:${r.sku}`, { po: po.ebeln, doc: r.doc, sku: r.sku, qty: r.qty })))
}
const pendingOf = (s, feed) => recordsOf(s, feed).filter((r) => s.merchSync?.sent?.[feed]?.[r.key] !== r.sig)

// the hub takes one record (changes the draft) or says why not
function accept(s, feed, data) {
  const m = s.merch
  if (feed === 'suppliers') m.suppliers[data.id] = data
  else if (feed === 'stores') m.stores[data.id] = data
  else if (feed === 'items') {
    if (!data.supplier) return `${data.sku} ${data.name} has no supplier in the SAP material master`
    if (!SUPPLIERS[data.supplier]) return `${data.sku} ${data.name} names supplier ${data.supplier}, which the hub does not know`
    m.items[data.sku] = data
    s.merchSync.sent.prices[data.sku] = hex(JSON.stringify({ sku: data.sku, price: data.price, cost: data.cost }))
  } else if (feed === 'prices') Object.assign(m.items[data.sku], { price: data.price, cost: data.cost })
  return null
}

function addReject(s, feed, key, reason) {
  const m = s.merch
  const open = m.rejects.find((r) => r.status === 'open' && r.feed === feed && r.key === key)
  if (open) return void Object.assign(open, { reason, t: s.clock })
  s.merchSync.rejectSeq = (s.merchSync.rejectSeq ?? 0) + 1
  m.rejects.push({ id: `RJ-${String(s.merchSync.rejectSeq).padStart(4, '0')}`, feed, key, reason, t: s.clock, status: 'open' })
  // the oldest resent one goes first, else the oldest
  if (m.rejects.length > KEEP_REJECTS) m.rejects.splice(Math.max(0, m.rejects.findIndex((r) => r.status !== 'open')), 1)
}
const closeRejects = (s, feed, key) => {
  for (const r of s.merch.rejects) if (r.status === 'open' && r.feed === feed && r.key === key) r.status = 'resent'
}

function count(s, name, accepted, rejected = 0) {
  const f = (s.merch.feeds[name] ??= newFeed())
  Object.assign(f, { lastRun: s.clock, sent: f.sent + accepted + rejected, accepted: f.accepted + accepted, rejected: f.rejected + rejected })
}

// sends what is new of one API feed; changes the draft and returns { accepted, rejected }
function send(s, feed, app) {
  const records = recordsOf(s, feed)
  const sent = s.merchSync.sent[feed]
  const out = { accepted: 0, rejected: 0 }
  const cid = cidFor(s, feed)
  for (const r of records) {
    if (sent[r.key] === r.sig) continue
    const why = accept(s, feed, r.data)
    sent[r.key] = r.sig
    if (why) {
      out.rejected++
      addReject(s, feed, r.key, why)
      log(s, app, 'ERROR', `Merchandise Hub refused ${feed} ${r.key} (${s.merchLab ? 400 : 422}): ${why}`, cid)
    } else {
      out.accepted++
      closeRejects(s, feed, r.key)
    }
  }
  // a purchase order SAP no longer has needs no memory
  const keys = new Set(records.map((r) => r.key))
  for (const k of Object.keys(sent)) if (!keys.has(k)) delete sent[k]
  s.merch.feeds[feed].waiting = 0
  if (out.accepted + out.rejected) {
    count(s, feed, out.accepted, out.rejected)
    log(s, app, 'INFO', `POST ${HUB_URL}/${feed}: ${out.accepted} accepted, ${out.rejected} rejected`, cid)
  }
  return out
}

// writes the waiting figures into the draft
function noteWaiting(s, counts, app, why) {
  let added = 0
  for (const [name, n] of Object.entries(counts)) {
    added += Math.max(0, n - s.merch.feeds[name].waiting)
    s.merch.feeds[name].waiting = n
  }
  if (added) log(s, app, 'WARN', `${why}: ${Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ')} waiting`, cidFor(s, why))
}
const stale = (s, counts) => Object.entries(counts).some(([name, n]) => (s.merch?.feeds?.[name]?.waiting ?? 0) !== n)
const countsOf = (s, feeds) => Object.fromEntries(feeds.map((f) => [f, pendingOf(s, f).length]))

// ---------- master data ----------

function masterWork(s) {
  const counts = countsOf(s, MASTER)
  return hubUp(s) ? Object.values(counts).some(Boolean) : stale(s, counts)
}
function syncMaster(state) {
  const s = prepare(deepClone(state))
  if (!hubUp(s)) {
    noteWaiting(s, countsOf(s, MASTER), MASTER_APP, 'Merchandise Hub does not answer')
    return s
  }
  for (const feed of MASTER) send(s, feed, MASTER_APP)
  return ensureMerch(s)
}

// ---------- sales and stock files ----------

const fileList = (s, folder) => Object.keys(s.systems?.servers?.[hostOf(s)]?.files ?? {}).filter((k) => k.startsWith(`${folder}/`))
const feedOfFile = (path) => path.split('/').pop().split('_')[0]
const byTime = (a, b) => a.split('_').pop().localeCompare(b.split('_').pop())
const rowsIn = (s, path) => Math.max(0, String(s.systems.servers[hostOf(s)].files[path].content).trim().split('\n').length - 1)
const fileCounts = (s) => Object.fromEntries(['sales', 'stock'].map((f) => [f, fileList(s, OUT).filter((p) => feedOfFile(p) === f).reduce((n, p) => n + rowsIn(s, p), 0)]))

// the lines sold since the last file
function salesRows(s) {
  const from = s.merchSync?.salesTo ?? -1
  const fresh = (t) => t > from && t <= s.clock
  const web = (s.shop?.orders ?? []).filter((o) => o.status !== 'CANCELLED' && fresh(o.placedAt ?? 0)).flatMap((o) => (o.items ?? []).map((i) => [o.channel === 'mobile' ? 'app' : 'web', o.orderId, i.sku, i.qty, (Number(i.qty) * Number(i.price) || 0).toFixed(2), stamp(o.placedAt ?? 0)]))
  const till = (s.pos?.receipts ?? []).filter((r) => !r.kind && fresh(r.t ?? 0)).flatMap((r) => (r.lines ?? []).filter((l) => !l.void).map((l) => ['till', r.id, l.sku, l.qty, (Number(l.amount) || 0).toFixed(2), stamp(r.t ?? 0)]))
  return [...web, ...till]
}
function stockRows(s) {
  const shelf = tableOf(s, SQL, STORE_STOCK)?.rows ?? []
  return inventory(s).flatMap((x) => [
    [x.sku, 'DC', x.available],
    ...STORES.map(({ id }) => [x.sku, id, shelf.find((r) => r.store_id === id && r.sku === x.sku)?.on_hand ?? PRODUCTS.find((p) => p.sku === x.sku).store]),
  ])
}

// writes the files of one run to SFTP; returns the new state
function writeFiles(state, feeds) {
  let s = prepare(deepClone(state))
  const cid = cidFor(s, 'files')
  // the hub has no such article, so it takes no figures of it
  const refused = new Set(s.merch.rejects.filter((r) => r.feed === 'items' && r.status === 'open' && !s.merch.items[r.key]).map((r) => r.key))
  const put = (feed, header, rows) => {
    if (!rows.length) return log(s, SALES_APP, 'INFO', `No ${feed} to send`, cid)
    // a newer stock figure replaces one that still waits
    if (feed === 'stock') for (const p of fileList(s, OUT).filter((x) => feedOfFile(x) === 'stock')) delete s.systems.servers[hostOf(s)].files[p]
    const path = `${OUT}/${feed}_${stamp(s.clock).replace(/\D/g, '')}.csv`
    s = putFile(s, hostOf(s), path, `${[header, ...rows.map((r) => r.join(','))].join('\n')}\n`, { owner: 'mule', who: SALES_APP })
    log(s, SALES_APP, 'INFO', `Wrote ${rows.length} ${feed} row(s) to ${hostOf(s)}${path}`, cid)
  }
  if (feeds.includes('sales')) {
    put('sales', 'channel,reference,sku,qty,amount,sold_at', salesRows(s).filter((r) => !refused.has(r[2])))
    s.merchSync.salesTo = s.clock
  }
  if (feeds.includes('stock')) put('stock', 'sku,location,qty', stockRows(s).filter((r) => !refused.has(r[0])))
  const out = fileList(s, OUT).sort(byTime)
  for (const p of out.slice(0, Math.max(0, out.length - KEEP_OUT))) delete s.systems.servers[hostOf(s)].files[p]
  return s
}

function nightlyFiles(state) {
  if (appNamed(state, SALES_APP, envOf(state))?.schedules?.some((x) => x.flow === SALES_FLOW && !x.enabled)) return state
  if (!sftpUp(state)) {
    const s = deepClone(state)
    log(s, SALES_APP, 'ERROR', `SFTP:CONNECTIVITY Could not connect to ${hostOf(s)}:22. The next run sends the sales since the last file.`, cidFor(s, 'files'))
    return s
  }
  if (!sftpLogin(state)) {
    const s = deepClone(state)
    log(s, SALES_APP, 'ERROR', `SFTP:INVALID_CREDENTIALS ${hostOf(s)} refused the login. Check sftp.user and the protected property sftp.password.`, cidFor(s, 'files'))
    return s
  }
  return writeFiles(state, ['sales', 'stock'])
}

// the hub takes the files that wait and archives them; a new stock figure starts its planning run
function pickUp(state) {
  const s = prepare(deepClone(state))
  if (!hubUp(s)) {
    noteWaiting(s, fileCounts(s), SALES_APP, 'Merchandise Hub does not pick up the files')
    return s
  }
  const waiting = fileList(s, OUT).sort(byTime)
  if (!waiting.length) return state
  const files = s.systems.servers[hostOf(s)].files
  for (const path of waiting) {
    const feed = feedOfFile(path)
    const rows = rowsIn(s, path)
    count(s, feed, rows)
    files[path.replace(OUT, ARCHIVE)] = files[path]
    delete files[path]
    log(s, SALES_APP, 'INFO', `Merchandise Hub took ${rows} ${feed} row(s) from ${path}; archived in ${ARCHIVE}`, cidFor(s, path))
  }
  for (const f of ['sales', 'stock']) s.merch.feeds[f].waiting = 0
  const old = fileList(s, ARCHIVE).sort(byTime)
  for (const p of old.slice(0, Math.max(0, old.length - KEEP_ARCHIVE))) delete files[p]
  return waiting.some((p) => feedOfFile(p) === 'stock') ? proposeOrders(s) : s
}
const pickUpWork = (s) => sftpUp(s) && fileList(s, OUT).length > 0 && (hubUp(s) || stale(s, fileCounts(s)))

// ---------- what comes back: approved proposals and allocations ----------

const approved = (s, list) => (s.merch?.[list] ?? []).filter((x) => x.status === 'approved')
const stopped = (s, apps) => apps.find((name) => !running(s, name))
function proposalsBlocked(s) {
  if (sapDown(s)) return 'SAP does not answer'
  const app = stopped(s, ['purchasing-prc-api', 'purchase-orders-sys-api'])
  return app ? `${app} is not running` : null
}
function allocationsBlocked(s) {
  if (sapDown(s)) return 'SAP does not answer'
  const app = stopped(s, ['inventory-sys-api'])
  if (app) return `${app} is not running`
  return !s.databases || s.databases.servers?.[SQL]?.up === false || s.backends?.posdb?.up === false ? `the store database ${SQL} does not answer` : null
}
const freeOf = (s, sku) => inventory(s).find((x) => x.sku === sku)?.available ?? 0

// go-live part 15: purchase-orders-sys-api writes the order into SAP, once for a reference
function sapOrder(state, { sku, qty, ref }) {
  if (!state.sap?.materials?.[sku]) return { state, message: `SAP has no material ${sku}` }
  const s = deepClone(state)
  const pos = (s.sap.pos ??= {})
  if (!Object.values(pos).some((x) => x.ref === ref)) {
    s.sap.nextEbeln ??= 4500000101
    const ebeln = String(s.sap.nextEbeln++)
    pos[ebeln] = { ebeln, vendor: vendorOf(s, sku), ref, items: [{ item: '00010', matnr: sku, qty }], t: s.clock, by: ORDERS_APP }
  }
  return { state: s, message: '' }
}

// one approved proposal becomes a purchase order of SAP
function order(state, id) {
  // marked first: the order flow moves the clock, and one proposal must not be ordered twice
  const draft = deepClone(state)
  const p = draft.merch.proposals.find((x) => x.id === id)
  const before = new Set(Object.keys(draft.sap?.pos ?? {}))
  p.status = 'sent'
  const cid = cidFor(draft, id)
  const vendor = vendorOf(draft, p.sku)
  const buy = draft.merchLab ? sapOrder : replenish
  const r = vendor === NORTHWIND ? buy(draft, { sku: p.sku, qty: p.qty, ref: id }) : { state: draft, message: vendor ? `There is no order flow to supplier ${vendor}` : `${p.sku} has no supplier in the SAP material master` }
  const s = deepClone(r.state)
  const row = s.merch.proposals.find((x) => x.id === id)
  // the lab's order carries the proposal ID, so one that is there already is found again and not created twice
  const po = Object.values(s.sap?.pos ?? {}).find((x) => (s.merchLab ? x.ref === id : !before.has(x.ebeln)) && x.items.some((i) => i.matnr === p.sku))
  if (po) {
    Object.assign(row, { status: 'sent', po: po.ebeln, note: `Purchase order ${po.ebeln} in SAP` })
    count(s, 'proposals', 1)
    closeRejects(s, 'proposals', id)
    log(s, ORDERS_APP, 'INFO', `Proposal ${id}: purchase order ${po.ebeln} for ${p.qty} x ${p.sku}`, cid)
  } else {
    Object.assign(row, { status: 'failed', note: r.message })
    count(s, 'proposals', 0, 1)
    addReject(s, 'proposals', id, r.message)
    log(s, ORDERS_APP, 'ERROR', `Proposal ${id} was not ordered: ${r.message}`, cid)
  }
  return s
}

// the shelf of one store gets its share; changes the draft databases
function toShelf(d, store, sku, qty) {
  const run = (text) => {
    const r = runSqlIn(d, SQL, text)
    if (r.out?.error) throw new Error(r.out.messages?.filter(Boolean).join(' ') || 'The statement failed')
  }
  if (!tableOf(d, SQL, STORE_STOCK)) run(`CREATE TABLE ${STORE_STOCK} (store_id varchar(8) NOT NULL, sku varchar(12) NOT NULL, on_hand int NOT NULL, counted_at datetime2 NULL, PRIMARY KEY (store_id, sku))`)
  const row = tableOf(d, SQL, STORE_STOCK).rows.find((x) => x.store_id === store && x.sku === sku)
  const after = (row ? Number(row.on_hand) : PRODUCTS.find((p) => p.sku === sku).store) + qty
  run(row ? `UPDATE ${STORE_STOCK} SET on_hand = ${after} WHERE store_id = ${q(store)} AND sku = ${q(sku)}` : `INSERT INTO ${STORE_STOCK} (store_id, sku, on_hand, counted_at) VALUES (${q(store)}, ${q(sku)}, ${after}, NULL)`)
}

// one approved allocation: the stock leaves the distribution centre and lands on the shelves
function allocate(state, id) {
  const draft = deepClone(state)
  const a = draft.merch.allocations.find((x) => x.id === id)
  // no store gets more than the distribution centre still has
  let left = freeOf(state, a.sku)
  const split = Object.fromEntries(
    Object.entries(a.split).map(([store, n]) => {
      const take = Math.min(n, left)
      left -= take
      return [store, take]
    }),
  )
  const total = Object.values(split).reduce((n, x) => n + x, 0)
  if (!total) return state
  Object.assign(a, { status: 'sent', split })
  const r = adjustStock(draft, { sku: a.sku, delta: -total, reason: `Allocation ${id} to the stores` })
  if (!r.ok) return state
  const s = deepClone(r.state)
  const d = dbDraft(s)
  for (const [store, n] of Object.entries(split)) if (n) toShelf(d, store, a.sku, n)
  s.databases = d.databases
  count(s, 'allocations', 1)
  log(s, ORDERS_APP, 'INFO', `Allocation ${id}: ${Object.entries(split).map(([store, n]) => `${n} x ${a.sku} to ${store}`).join(', ')}`, cidFor(s, id))
  return s
}

// the proposals and allocations that can be carried out now
const dueProposals = (s) => (hubUp(s) && approved(s, 'proposals').length && !proposalsBlocked(s) ? approved(s, 'proposals') : [])
const dueAllocations = (s) => (hubUp(s) && approved(s, 'allocations').length && !allocationsBlocked(s) ? approved(s, 'allocations').filter((a) => freeOf(s, a.sku) > 0) : [])
const orderCounts = (s) => ({ ...countsOf(s, ORDER_FEEDS), proposals: approved(s, 'proposals').length, allocations: approved(s, 'allocations').length })

function orderWork(s) {
  if (hubUp(s) && (ORDER_FEEDS.some((f) => pendingOf(s, f).length) || dueProposals(s).length || dueAllocations(s).length)) return true
  return stale(s, orderCounts(s))
}
function syncOrders(state) {
  let s = prepare(deepClone(state))
  for (const p of dueProposals(s)) s = order(s, p.id)
  for (const a of dueAllocations(s)) s = allocate(s, a.id)
  s = prepare(deepClone(s))
  if (hubUp(s)) for (const feed of ORDER_FEEDS) send(s, feed, ORDERS_APP)
  const why = !hubUp(s) ? 'Merchandise Hub does not answer' : (approved(s, 'proposals').length && proposalsBlocked(s)) || (approved(s, 'allocations').length && (allocationsBlocked(s) ?? 'the distribution centre has no free stock'))
  noteWaiting(s, orderCounts(s), ORDERS_APP, why || 'Not sent yet')
  return s
}

// ---------- the buttons of the screens ----------

export function runFeed(state, name, user) {
  const feed = FEEDS.find((f) => f.name === name)
  if (!feed) return no(state, `There is no feed ${name}.`)
  if (!running(state, feed.app)) return no(state, `${feed.app} is not running in ${envOf(state)}, so nothing was sent.`)
  const s = prepare(deepClone(state))
  log(s, feed.app, 'INFO', `Feed ${name} started by ${user ?? 'the planner'}`, cidFor(s, `run:${name}`))
  // a second run gets its own time, so its file has its own name
  const done = (next, message, ok = true) => ({ state: { ...next, clock: next.clock + 1000 }, ok, message })
  if (name === 'sales' || name === 'stock') {
    if (!sftpUp(s) || !sftpLogin(s)) return no(state, `${hostOf(s)} refuses the connection, so no ${name} file was written.`)
    const written = writeFiles(s, [name])
    return done(pickUp(written), hubUp(written) ? `The ${name} figures are in Merchandise Hub.` : `The ${name} file waits on SFTP: Merchandise Hub does not answer.`)
  }
  if (!hubUp(s)) return no(state, `Merchandise Hub does not answer. The ${name} feed waits and goes when it is back.`)
  if (name === 'proposals' || name === 'allocations') {
    const list = approved(s, name)
    if (!list.length) return done(s, `No approved ${name} wait.`)
    const why = name === 'proposals' ? proposalsBlocked(s) : allocationsBlocked(s)
    if (why) return no(state, `The approved ${name} wait: ${why}.`)
    let next = s
    for (const x of list) next = name === 'proposals' ? order(next, x.id) : allocate(next, x.id)
    const carried = list.filter((x) => next.merch[name].find((y) => y.id === x.id)?.status === 'sent').length
    return done(next, `${carried} of ${list.length} ${name} carried out.${carried < list.length ? ` See the log of ${ORDERS_APP}.` : ''}`, carried === list.length)
  }
  // prices go to articles the hub has, so the articles go first
  if (name === 'prices') send(s, 'items', feed.app)
  const r = send(s, name, feed.app)
  // a run that found nothing to send is still a run: the monitor shows when it was
  count(s, name, 0)
  return done(ensureMerch(s), r.accepted + r.rejected ? `${name}: ${r.accepted} accepted, ${r.rejected} rejected.` : `${name}: nothing new to send.`, !r.rejected)
}

export function resendReject(state, id, user) {
  const reject = state.merch?.rejects?.find((r) => r.id === id)
  if (!reject) return no(state, `There is no rejected record ${id}.`)
  if (reject.status !== 'open') return no(state, `${id} was resent already.`)
  const feed = FEEDS.find((f) => f.name === reject.feed)
  if (!hubUp(state)) return no(state, 'Merchandise Hub does not answer. Resend it when it is back.')
  if (!running(state, feed.app)) return no(state, `${feed.app} is not running in ${envOf(state)}.`)
  const s = prepare(deepClone(state))
  log(s, feed.app, 'INFO', `${user ?? 'The planner'} resends ${reject.feed} ${reject.key}`, cidFor(s, id))
  if (reject.feed === 'proposals') {
    if (s.merch.proposals.find((p) => p.id === reject.key)?.status !== 'failed') return no(state, `${reject.key} is not waiting to be ordered.`)
    const why = proposalsBlocked(s)
    if (why) return no(state, `Not resent: ${why}.`)
    const next = order(s, reject.key)
    const row = next.merch.proposals.find((p) => p.id === reject.key)
    return { state: next, ok: row.status === 'sent', message: `${reject.key}: ${row.note}.` }
  }
  const record = recordsOf(s, reject.feed).find((r) => r.key === reject.key)
  if (!record) return no(state, `The source no longer has ${reject.key}.`)
  const why = accept(s, reject.feed, record.data)
  s.merchSync.sent[reject.feed][record.key] = record.sig
  count(s, reject.feed, why ? 0 : 1, why ? 1 : 0)
  if (why) {
    addReject(s, reject.feed, reject.key, why)
    log(s, feed.app, 'ERROR', `Merchandise Hub refused ${reject.feed} ${reject.key} again (422): ${why}`, cidFor(s, id))
    return { state: s, ok: false, message: `Rejected again: ${why}.` }
  }
  closeRejects(s, reject.feed, reject.key)
  return { state: ensureMerch(s), ok: true, message: `${reject.key} was accepted by Merchandise Hub.` }
}

// platform.js advance runs the apps while they are Running
registerDailyJob({ id: 'merch-masterdata', app: MASTER_APP, env: ENV, at: 0, every: MINUTE, when: masterWork, run: syncMaster })
registerDailyJob({ id: 'merch-files', app: SALES_APP, env: ENV, at: 90 * MINUTE, run: nightlyFiles })
registerDailyJob({ id: 'merch-pickup', app: SALES_APP, env: ENV, at: 0, every: MINUTE, when: pickUpWork, run: pickUp })
registerDailyJob({ id: 'merch-orders', app: ORDERS_APP, env: ENV, at: 0, every: MINUTE, when: orderWork, run: syncOrders })

// the same jobs in Production, only in the lab that has a Production tenant of the hub
const PRD = 'Production'
const onPrd = (state, fn) => sideView(fn(sideView(state, PRD)), PRD)
const prdWhen = (when) => (state) => Boolean(state.merchLab && state.sides?.[PRD]?.merch) && when(sideView(state, PRD))
registerDailyJob({ id: 'merch-masterdata-prd', app: MASTER_APP, env: PRD, at: 0, every: MINUTE, when: prdWhen(masterWork), run: (s) => onPrd(s, syncMaster) })
registerDailyJob({ id: 'merch-files-prd', app: SALES_APP, env: PRD, at: 90 * MINUTE, when: prdWhen(() => true), run: (s) => onPrd(s, nightlyFiles) })
registerDailyJob({ id: 'merch-pickup-prd', app: SALES_APP, env: PRD, at: 0, every: MINUTE, when: prdWhen(pickUpWork), run: (s) => onPrd(s, pickUp) })
registerDailyJob({ id: 'merch-orders-prd', app: ORDERS_APP, env: PRD, at: 0, every: MINUTE, when: prdWhen(orderWork), run: (s) => onPrd(s, syncOrders) })
