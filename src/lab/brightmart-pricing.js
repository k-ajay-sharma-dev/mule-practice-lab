// Price changes with an effective date, from SAP to the shelf. A merchandiser plans a new price; SAP holds it
// (state.sap.pricePlans). On its date prices-sys-api publishes it the way every price change already goes
// (setPrice of brightmart-sor.js): the price engine that the web shop, the phone and the till read, and the event
// price.changed to SAP, the SFTP price files, Snowflake, the archive and the SIEM.
//
// Then store-ops-prc-api brings the stores up to date with the price engine, whoever changed the price: the row of the
// article in the store database (brightmart-sql, dbo.pos_prices) and its electronic shelf label in every store. What
// still has to go out is not stored, it is the difference between the engine and what the store has, so an outage
// (gateway, database, app) queues by itself and applies once. A label that does not answer is marked failed and waits
// for a resend.
//
// State: state.sap.pricePlans = [{ id, sku, list, sale, date, by, t, cid, status, publishedAt, error, noted }]
//   status 'PLANNED' | 'PUBLISHED' | 'CANCELLED' | 'FAILED'; at most MAX_OPEN planned and KEEP_DONE finished
//   state.shelfLabels = { gatewayDown, offline: { [store:sku]: true }, labels: { [store:sku]: { price, t, cid } },
//     failed: { [store:sku]: price }, noted: { [key]: price } }: one entry per store and article at most
import { deepClone } from './clone.js'
import { advance, appNamed, MINUTE, registerDailyJob, replicaName, stamp } from './platform.js'
import { fillSap } from './platform-sap.js'
import { dbDraft, runSqlIn, tableOf } from './platform-db.js'
import { fill as fillObservability, defaultObservability, loggingOf } from './platform-observability.js'
import { priceOf, productView, setPrice } from './brightmart-sor.js'
import { itemOf, STORES } from './brightmart-pos.js'
import { PRODUCTS } from './brightmart-shop.js'

export const PUBLISH_APP = 'prices-sys-api'
export const STORE_PRICE_APP = 'store-ops-prc-api'
const ENV = 'Sandbox'
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
const SQL = 'brightmart-sql'
const TABLE = 'dbo.pos_prices'
const MAX_OPEN = 30
const KEEP_DONE = 20

const cents = (n) => Math.round(Number(n) * 100) / 100
const money = (n) => `EUR ${Number(n).toFixed(2)}`
const q = (v) => `'${String(v).replace(/'/g, "''")}'`
const hex = (text) => {
  let h = 2166136261
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}
const dayOf = (t) => stamp(t ?? 0).slice(0, 10)
export const today = (state) => dayOf(state.clock)
const running = (s, name) => appNamed(s, name, ENV)?.status === 'Running'
const productOf = (sku) => PRODUCTS.find((p) => p.sku === sku)

// the lines of an app in Runtime Manager and, through the forwarder, in Splunk; changes the draft
function log(s, name, level, text, cid) {
  const app = appNamed(s, name, ENV)
  if (!app || app.status !== 'Running') return
  app.logs = [...(app.logs ?? []), { t: s.clock, level, text: `event:${cid} ${text}`, logger: LOGGER, config: app.config, pod: replicaName(app) }].slice(-120)
  if (loggingOf(app).custom) return
  s.observability ??= defaultObservability(s.clock)
  const sp = fillObservability(s.observability).splunk
  if (sp.up !== false) sp.events = [...sp.events, { _time: s.clock, index: 'mule', sourcetype: 'mule:app', source: 'http:mule-apps', host: name, app: name, env: ENV, level, loggerName: LOGGER, message: text.slice(0, 300), correlationId: cid }].slice(-250)
}

// ---------- the planned changes, held in SAP ----------

const sapDown = (s) => s.backends?.erp?.up === false
const engineDown = (s) => s.backends?.pricing?.up === false
const plansIn = (state) => state.sap?.pricePlans ?? []
// planned ones first (by date), then the finished ones, newest first
export const pricePlans = (state) => [...plansIn(state)].sort((a, b) => (a.status === 'PLANNED') !== (b.status === 'PLANNED') ? (a.status === 'PLANNED' ? -1 : 1) : a.status === 'PLANNED' ? a.date.localeCompare(b.date) || a.t - b.t : b.t - a.t)
const duePlans = (state) => plansIn(state).filter((p) => p.status === 'PLANNED' && p.date <= today(state)).sort((a, b) => a.date.localeCompare(b.date) || a.t - b.t)
const blocked = (s) => (sapDown(s) ? 'SAP does not answer: the planned price cannot be read' : engineDown(s) ? 'the price engine does not answer' : null)

function trim(y) {
  const done = y.pricePlans.filter((p) => p.status !== 'PLANNED')
  const drop = new Set(done.slice(0, Math.max(0, done.length - KEEP_DONE)))
  if (drop.size) y.pricePlans = y.pricePlans.filter((p) => !drop.has(p))
}
const refused = (state, message) => ({ state, ok: false, message })

export function planPrice(state, { sku, list, sale, date, by }) {
  if (sapDown(state)) return refused(state, 'SAP does not answer, so the price change cannot be saved. Nothing was planned.')
  if (!productOf(sku)) return refused(state, `There is no article ${sku}.`)
  const l = cents(list)
  const v = cents(sale)
  if (!(l > 0 && v > 0)) return refused(state, 'Both prices must be above 0.')
  if (v > l) return refused(state, 'The selling price cannot be above the list price.')
  const day = String(date ?? '')
  const parsed = Date.parse(`${day}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== day) return refused(state, 'Enter the effective date as YYYY-MM-DD.')
  if (day < today(state)) return refused(state, `The effective date cannot be before today, ${today(state)}.`)
  const open = plansIn(state).filter((p) => p.status === 'PLANNED')
  if (open.some((p) => p.sku === sku && p.date === day)) return refused(state, `${sku} has a planned change on ${day} already. Cancel it first.`)
  if (open.length >= MAX_OPEN) return refused(state, `There are ${MAX_OPEN} planned changes already.`)
  const s = deepClone(state)
  const y = (s.sap = fillSap(s.sap))
  y.pricePlans ??= []
  y.pricePlanSeq = (y.pricePlanSeq ?? 0) + 1
  const id = `PP-${String(y.pricePlanSeq).padStart(4, '0')}`
  const cid = `${hex(`${id}:${s.clock}`)}-9r1c-11f1`
  y.pricePlans.push({ id, sku, list: l, sale: v, date: day, by: by ?? 'Merchandiser', t: s.clock, cid, status: 'PLANNED' })
  log(s, PUBLISH_APP, 'INFO', `Price change ${id} saved in SAP: ${sku} sells at ${money(v)} from ${day} (list ${money(l)}), planned by ${by ?? 'Merchandiser'}`, cid)
  return { state: advance(s, MINUTE), ok: true, message: `${id}: ${sku} sells at ${money(v)} from ${day}.` }
}

export function cancelPlan(state, id, by) {
  if (sapDown(state)) return refused(state, 'SAP does not answer, so nothing was cancelled.')
  if (!plansIn(state).some((p) => p.id === id && p.status === 'PLANNED')) return refused(state, `${id} is not a planned change.`)
  const s = deepClone(state)
  const plan = s.sap.pricePlans.find((p) => p.id === id)
  Object.assign(plan, { status: 'CANCELLED', t: s.clock })
  log(s, PUBLISH_APP, 'INFO', `Price change ${id} of ${plan.sku} cancelled by ${by ?? 'Merchandiser'}`, plan.cid)
  trim(s.sap)
  return { state: advance(s, MINUTE), ok: true, message: `${id} is cancelled.` }
}

// what prices-sys-api does with the changes whose date has come
export function publishDuePrices(state) {
  const due = duePlans(state)
  if (!due.length || !running(state, PUBLISH_APP)) return state
  let s = state
  const why = blocked(state)
  if (why) {
    if (due.every((p) => p.noted === why)) return state
    s = deepClone(state)
    for (const p of s.sap.pricePlans.filter((x) => due.some((d) => d.id === x.id) && x.noted !== why)) {
      p.noted = why
      log(s, PUBLISH_APP, 'WARN', `Price change ${p.id} of ${p.sku} is due and waits: ${why}`, p.cid)
    }
    return s
  }
  for (const { id } of due) {
    // marked before the price goes out: the publication moves the clock, and the change must not go out twice
    const draft = deepClone(s)
    const plan = draft.sap.pricePlans.find((p) => p.id === id)
    if (plan?.status !== 'PLANNED') continue
    Object.assign(plan, { status: 'PUBLISHED', publishedAt: draft.clock, t: draft.clock })
    delete plan.noted
    log(draft, PUBLISH_APP, 'INFO', `Publishing price change ${id}: ${plan.sku} ${money(plan.sale)}, effective ${plan.date}`, plan.cid)
    const r = setPrice(draft, plan.sku, plan.list, plan.sale, { cid: plan.cid })
    if (r.ok) s = r.state
    else {
      Object.assign(plan, { status: 'FAILED', error: r.message })
      log(draft, PUBLISH_APP, 'ERROR', `Price change ${id} was refused: ${r.message}`, plan.cid)
      s = draft
    }
    s = { ...s, sap: { ...s.sap } }
    trim(s.sap)
  }
  return s
}

// ---------- the stores: the database and the shelf labels ----------

export const gatewayUp = (state) => !state.shelfLabels?.gatewayDown
const dbUp = (s) => Boolean(s.databases) && s.databases.servers?.[SQL]?.up !== false && s.backends?.posdb?.up !== false
const keyOf = (store, sku) => `${store}:${sku}`
const shownPrice = (state, store, sku) => state.shelfLabels?.labels?.[keyOf(store, sku)]?.price ?? productOf(sku).price
const dbRows = (state) => tableOf(state, SQL, TABLE)?.rows ?? []
// only an article with a price in the engine, or with a label or a row of an earlier price, can differ
function pricedSkus(state) {
  const skus = new Set(Object.keys(state.systemsOfRecord?.pricing?.prices ?? {}))
  for (const key of Object.keys(state.shelfLabels?.labels ?? {})) skus.add(key.split(':')[1])
  return [...skus].filter(productOf)
}
function rowStale(state, rows, sku) {
  const row = rows.find((x) => x.sku === sku)
  const base = productOf(sku).price
  const now = priceOf(state, sku)
  return Number(row?.sale_price ?? base) !== now.sale || Number(row?.list_price ?? base) !== now.list
}

// every article of one store: what its label shows against what the till charges
export function labelRows(state, store) {
  const x = state.shelfLabels ?? {}
  return PRODUCTS.map(({ sku, category }) => {
    const key = keyOf(store, sku)
    const price = shownPrice(state, store, sku)
    const till = itemOf(state, sku).price
    const status = price === till ? 'MATCH' : x.failed?.[key] !== undefined ? 'FAILED' : 'WAITING'
    return { sku, name: productView(state, sku).name, department: category, price, till, status, offline: Boolean(x.offline?.[key]), t: x.labels?.[key]?.t ?? null, cid: x.labels?.[key]?.cid ?? null }
  })
}

// whether store-ops-prc-api has something to do now (or something new to report as waiting)
function storeWork(state) {
  const x = state.shelfLabels ?? {}
  const skus = pricedSkus(state)
  if (!skus.length) return false
  const rows = dbRows(state)
  return skus.some((sku) => {
    const sale = priceOf(state, sku).sale
    if (rowStale(state, rows, sku) && (dbUp(state) || x.noted?.[`db:${sku}`] !== sale)) return true
    return STORES.some(({ id }) => {
      const key = keyOf(id, sku)
      return shownPrice(state, id, sku) !== sale && (gatewayUp(state) ? x.failed?.[key] !== sale : x.noted?.[key] !== sale)
    })
  })
}

const labelsIn = (s) => {
  const x = (s.shelfLabels ??= {})
  x.labels ??= {}
  x.offline ??= {}
  x.failed ??= {}
  x.noted ??= {}
  return x
}
const cidOf = (s, sku) => s.eventBus?.events?.findLast((e) => e.type === 'price.changed' && e.payload.sku === sku)?.cid ?? `${hex(`${sku}:${s.clock}`)}-5he1-11f1`

// one label gets the price; changes the draft. Returns false when the label does not answer.
function push(s, store, sku, sale, cid) {
  const x = labelsIn(s)
  const key = keyOf(store, sku)
  if (x.offline[key]) {
    x.failed[key] = sale
    log(s, STORE_PRICE_APP, 'ERROR', `ESL:TIMEOUT The shelf label of ${sku} in ${store} does not answer: it still shows ${money(shownPrice(s, store, sku))}, the till charges ${money(sale)}. Resend it from Operations > Store > Shelf labels.`, cid)
    return false
  }
  x.labels[key] = { price: sale, t: s.clock, cid }
  delete x.failed[key]
  delete x.noted[key]
  return true
}

function writeRow(s, sku, cid) {
  const now = priceOf(s, sku)
  const d = dbDraft(s)
  const run = (text) => {
    const r = runSqlIn(d, SQL, text)
    if (r.out?.error) throw new Error(r.out.messages?.filter(Boolean).join(' ') || 'The statement failed')
  }
  if (!tableOf(d, SQL, TABLE)) run(`CREATE TABLE ${TABLE} (sku varchar(12) NOT NULL PRIMARY KEY, list_price decimal(10,2) NOT NULL, sale_price decimal(10,2) NOT NULL, updated_at datetime2 NOT NULL, correlation_id varchar(40) NULL)`)
  run(dbRows(d).some((r) => r.sku === sku)
    ? `UPDATE ${TABLE} SET list_price = ${now.list.toFixed(2)}, sale_price = ${now.sale.toFixed(2)}, updated_at = ${q(stamp(s.clock))}, correlation_id = ${q(cid)} WHERE sku = ${q(sku)}`
    : `INSERT INTO ${TABLE} (sku, list_price, sale_price, updated_at, correlation_id) VALUES (${q(sku)}, ${now.list.toFixed(2)}, ${now.sale.toFixed(2)}, ${q(stamp(s.clock))}, ${q(cid)})`)
  s.databases = d.databases
  log(s, STORE_PRICE_APP, 'INFO', `${SQL} ${TABLE}: ${sku} is ${money(now.sale)}`, cid)
}

// what store-ops-prc-api does: every difference between the price engine and the stores goes out
export function syncStorePrices(state) {
  if (!running(state, STORE_PRICE_APP) || !storeWork(state)) return state
  const s = deepClone(state)
  const x = labelsIn(s)
  for (const sku of pricedSkus(s)) {
    const sale = priceOf(s, sku).sale
    const cid = cidOf(s, sku)
    if (rowStale(s, dbRows(s), sku)) {
      if (dbUp(s)) {
        writeRow(s, sku, cid)
        delete x.noted[`db:${sku}`]
      } else if (x.noted[`db:${sku}`] !== sale) {
        x.noted[`db:${sku}`] = sale
        log(s, STORE_PRICE_APP, 'WARN', `DB:CONNECTIVITY ${SQL} does not answer: the price of ${sku} waits`, cid)
      }
    }
    const sent = []
    for (const { id } of STORES) {
      const key = keyOf(id, sku)
      if (shownPrice(s, id, sku) === sale) continue
      if (!gatewayUp(s)) {
        if (x.noted[key] !== sale) log(s, STORE_PRICE_APP, 'WARN', `ESL:CONNECTIVITY The shelf label gateway does not answer: the label of ${sku} in ${id} waits`, cid)
        x.noted[key] = sale
      } else if (x.failed[key] !== sale && push(s, id, sku, sale, cid)) sent.push(id)
    }
    if (sent.length) log(s, STORE_PRICE_APP, 'INFO', `Shelf labels of ${sku} show ${money(sale)} in ${sent.join(', ')}`, cid)
  }
  return s
}

// ---------- the store screen ----------

function resend(state, store, skus) {
  if (!running(state, STORE_PRICE_APP)) return refused(state, `${STORE_PRICE_APP} is not running, so nothing was sent.`)
  if (!gatewayUp(state)) return refused(state, 'The shelf label gateway does not answer. The labels are updated when it is back.')
  const s = deepClone(state)
  const sent = skus.filter((sku) => {
    const cid = cidOf(s, sku)
    const ok = push(s, store, sku, priceOf(s, sku).sale, cid)
    if (ok) log(s, STORE_PRICE_APP, 'INFO', `Resent: the shelf label of ${sku} in ${store} shows ${money(priceOf(s, sku).sale)}`, cid)
    return ok
  })
  const left = skus.length - sent.length
  if (!sent.length) return refused(state, `No answer from ${left === 1 ? 'the label' : `${left} labels`}. Check the label on the shelf (battery), then resend.`)
  return { state: advance(s, MINUTE), ok: true, message: `Resent ${sent.join(', ')}.${left ? ` ${left} still without an answer.` : ''}` }
}
export const resendLabel = (state, store, sku) => resend(state, store, [sku])
export function resendFailed(state, store) {
  const skus = labelRows(state, store).filter((r) => r.status === 'FAILED').map((r) => r.sku)
  return skus.length ? resend(state, store, skus) : refused(state, 'No label of this store failed.')
}

// lab switches: the label gateway, and one label that stops answering (a flat battery)
export function setGateway(state, up) {
  const s = deepClone(state)
  labelsIn(s).gatewayDown = !up
  return advance(s, MINUTE)
}
export function setLabelReachable(state, store, sku, reachable) {
  const s = deepClone(state)
  const x = labelsIn(s)
  if (reachable) delete x.offline[keyOf(store, sku)]
  else x.offline[keyOf(store, sku)] = true
  return advance(s, MINUTE)
}

// shortly after midnight the changes of the day go out; a change that could not (an outage, a stopped app, a change
// dated today) goes out on the next practice minute it can. platform.js advance runs both.
const publishable = (s) => duePlans(s).some((p) => !blocked(s) || p.noted !== blocked(s))
registerDailyJob({ id: 'price-publish', app: PUBLISH_APP, env: ENV, at: 5 * MINUTE, run: publishDuePrices })
registerDailyJob({ id: 'price-publish-retry', app: PUBLISH_APP, env: ENV, at: 0, every: MINUTE, when: publishable, run: publishDuePrices })
registerDailyJob({ id: 'store-price-sync', app: STORE_PRICE_APP, env: ENV, at: 0, every: MINUTE, when: storeWork, run: syncStorePrices })
