// The read model of the live trace drawer: every business action of the practice environment, newest first, with the API
// hops it made, the systems it reached (done, waiting or failed) and the log lines of its correlation IDs. Pure, so the
// checks can run it in Node. It only reads the state:
//   state.shopTrace   the calls of the web shop and the phone (useShop.js, a step of landscape-run.js runStep)
//   state.eventBus    the business events and their copies per subscriber (brightmart-events.js, through eventsFor)
//   state.apps[].logs the log lines of the Sandbox apps, 'event:<cid> ...'
//   order.journey     the stages of "After the order" (brightmart-after.js)
//   state.bmTraffic   the background activity (brightmart-traffic.js)
//   state.wholesale   the trade orders of the partner portal (WO-...), titled as wholesale orders of their customer
//
// actions(state, { since, app, mine, limit }) -> [action], newest first
//   action = { id, t, when, kind: 'call' | 'event' | 'stage' | 'traffic', title, detail, status: 'done' | 'wait' | 'failed',
//              app: 'shop' | 'phone' | null, traffic: bool, mine: bool, orderId, cids: [cid], refs,
//              hops: [hop], systems: [sys], logs: [line], links: [{ label, href }], text }
//   hop  = { depth, app, layer, m, p, code, ms, cid, state, error, href }
//   sys  = { name, what, state, error, href, link }
//   line = { t, when, app, level, text, href }
import { eventsFor } from '../../lab/brightmart-break.js'
import { SUBSCRIBERS } from '../../lab/brightmart-events.js'
import { activityOf } from '../../lab/brightmart-traffic.js'
import { SYSTEMS as LANDSCAPE } from '../../lab/landscape-model.js'
import { endOf } from '../../lab/platform-kafka.js'
import { stamp } from '../../lab/platform.js'
import { encodePlace } from '../anypoint/console-route.js'

export const ENV = 'Sandbox'
const CLUSTER = 'brightmart-events'
const LEARNER = 'C-7' // the customer of the learner; the background customers have other IDs
const MINUTE = 60000
const QUEUE = 'order-events'

// ---------- links ----------

// a place of the practice console ({ product, ... }) in a tab of the Platform Lab
// the Brightmart apps write to the Sandbox org of Salesforce: a link there opens that org, not Production (the page default)
export const labHref = (place) => `#/platform-lab?${new URLSearchParams({ sys: 'Anypoint Platform', at: encodePlace(place?.product === 'Salesforce' && !place.org ? { ...place, org: 'Sandbox' } : place) })}`
export const opsHref = (path) => `#/ops/${path}`
const logsPlace = (app) => ({ product: 'Runtime Manager', app, tab: 'Logs' })
export const when = (t) => (Number.isFinite(t) ? String(stamp(t)).replace('T', ' ').slice(0, 19) : '')

// a record place of brightmart-events.js, made exact where the console can open deeper (a table, a consumer group)
function exactPlace(place, text = '') {
  if (!place?.product) return null
  if (place.product === 'Databases') {
    const table = /,\s*([A-Za-z_]+\.[A-Za-z_]+):/.exec(text)?.[1]
    const { server, ...rest } = place
    return { ...rest, ...(server && { db: server }), ...(table && { view: 'table', table }) }
  }
  // the transaction the record names ("SAP GUI: VA03"), when the event did not give one
  if (place.product === 'SAP' && !place.tcode) {
    const tcode = /SAP GUI: (\w+)/.exec(text)?.[1]
    return tcode ? { ...place, tcode } : place
  }
  return place
}

// ---------- statuses ----------

const okCode = (n) => n >= 200 && n < 400
const RANK = { failed: 3, wait: 2, done: 1 }
const worst = (list) => list.reduce((w, x) => (RANK[x] > RANK[w] ? x : w), 'done')
function copyState(c) {
  if (c.status === 'dead' || c.status === 'lost') return 'failed'
  if (c.status === 'waiting' || c.status === 'retrying') return 'wait'
  return c.error ? 'failed' : 'done'
}

// ---------- the pieces of an action ----------

function hopsOf(hop, depth, cid, out = []) {
  if (!hop) return out
  const failed = Boolean(hop.stopped || hop.error) || !okCode(hop.status)
  out.push({
    depth,
    app: hop.app,
    layer: hop.layer ?? null,
    m: hop.m ?? (hop.kind === 'listener' ? 'LISTEN' : ''),
    p: hop.p ?? '',
    code: hop.status || null,
    ms: hop.ms ?? null,
    cid: cid ?? null,
    state: failed ? 'failed' : 'done',
    error: hop.stopped ? `${hop.app} is not running (${hop.stopped})` : (hop.error ?? null),
    href: hop.app ? labHref(logsPlace(hop.app)) : null,
  })
  for (const child of hop.children ?? []) hopsOf(child, depth + 1, cid, out)
  for (const s of hop.skipped ?? []) out.push({ depth: depth + 1, app: s.app, layer: null, m: s.m ?? '', p: '', code: null, ms: null, cid: cid ?? null, state: 'failed', error: 'Not called: the call before it failed', href: s.app ? labHref(logsPlace(s.app)) : null })
  return out
}

// how far the consumer group of a subscriber is behind on the partition of the event
function lagOf(state, e, sub) {
  const group = SUBSCRIBERS[sub]?.group
  const c = state.kafka?.clusters?.[CLUSTER]
  const p = c?.topics?.[e.topic]?.partitions?.find((x) => x.id === e.partition)
  if (!group || !p) return null
  const committed = c.groups?.[group]?.offsets?.[e.topic]?.[e.partition] ?? 0
  try {
    return Math.max(0, endOf(p) - committed)
  } catch {
    return null
  }
}

// the systems one business event reached: the Kafka record, then every copy of a subscriber
function eventSystems(state, e) {
  const out = []
  for (const c of e.copies ?? []) {
    const st = copyState(c)
    const sub = SUBSCRIBERS[c.sub]
    let place = exactPlace(c.record?.place, c.record?.text) ?? (c.product ? { product: c.product } : null)
    let what = c.record?.text ?? c.statusText ?? c.status
    if (c.sub === 'kafka') {
      place = { product: 'Kafka', cluster: CLUSTER, view: 'topics', topic: e.topic, tab: 'Messages' }
      what = e.produced ? `${e.topic}, partition ${e.partition}, offset ${e.offset}` : `In the outbox of ${e.source?.app ?? 'the source app'}, not on Kafka yet`
    } else if (st === 'wait') {
      const lag = c.via === 'kafka' ? lagOf(state, e, c.sub) : null
      const since = Number.isFinite(c.since) && Number.isFinite(state.clock) ? Math.round((state.clock - c.since) / MINUTE) : null
      const how = c.via === 'servicebus' ? `subscription ${sub?.group ?? c.sub} of retail-events` : `consumer group ${sub?.group ?? c.sub}`
      what = `${c.status === 'retrying' ? `Retrying (attempt ${c.attempts})` : 'Queued'}: ${how}${lag ? `, consumer lag ${lag}` : ''}${since !== null ? `, waiting ${since} min` : ''}`
      if (c.via === 'kafka' && sub) place = { product: 'Kafka', cluster: CLUSTER, view: 'consumers', group: sub.group }
      else if (c.via === 'servicebus') place = { product: 'Azure Service Bus' }
    } else if (c.status === 'lost') what = 'Lost (topic retention)'
    else if (st === 'failed') what = c.deadLetter ? `Dead-lettered to ${c.deadLetter}${c.incident ? `, incident ${c.incident}` : ''}` : (c.record?.text ?? 'Failed')
    out.push({ name: c.name ?? LANDSCAPE[c.system]?.name ?? c.system, what, state: st, error: st === 'done' ? null : (c.error ?? null), app: c.app ?? null, href: place ? labHref(place) : null, link: place ? `Open ${place.product}` : null })
    // a dead letter opens an incident in ServiceNow
    if (c.incident) out.push({ name: 'ServiceNow', what: `Incident ${c.incident}`, state: 'failed', error: c.error ?? null, app: null, href: labHref({ product: 'ServiceNow', page: 'incident' }), link: 'Open ServiceNow' })
  }
  return out
}

// what each consumer of an event does, shown in place of the app that happens to do it
const CONSUMER = { sap: 'SAP postings', crm: 'Salesforce records', reporting: 'Reporting database', dw: 'Data warehouse', archive: 'Event archive', store: 'Store fulfilment', edi: 'Notices to carriers and suppliers', pos: 'Till and shelf-label files', carrier: 'Carrier shipments', pod: 'Proof of delivery', dataverse: 'Dynamics contacts', notify: 'Customer mail', itsm: 'IT service tickets', siem: 'Security monitoring' }

// the apps an event went through: the producer, then each consumer app that took (or waits to take) its copy. It all
// happens after the request is answered (after: true)
function eventHops(e) {
  const hops = [{ after: true, depth: 0, app: e.source?.app ?? null, layer: 'System', m: 'PUBLISH', p: `${e.topic}${e.produced ? ` [${e.partition}] @${e.offset}` : ''}`, code: null, ms: null, cid: e.cid ?? null, state: e.produced === false ? 'wait' : 'done', error: e.produced === false ? 'The event waits in the outbox' : null, href: e.source?.app ? labHref(logsPlace(e.source.app)) : null }]
  for (const c of e.copies ?? []) {
    if (!c.sub || c.sub === 'kafka') continue
    const sub = SUBSCRIBERS[c.sub]
    const app = c.app ?? sub?.apps?.[0] ?? null
    hops.push({ after: true, label: CONSUMER[c.sub] ?? sub?.name ?? c.sub, depth: 1, app: app ?? sub?.name ?? c.sub, layer: app ? 'System' : null, m: c.via === 'servicebus' ? 'RECEIVE' : c.via === 'origin' ? 'POST' : 'CONSUME', p: c.via === 'servicebus' ? `retail-events/${sub?.group ?? c.sub}` : `${e.topic} (${sub?.group ?? c.sub})`, code: null, ms: null, cid: e.cid ?? null, state: copyState(c), error: copyState(c) === 'done' ? null : (c.error ?? null), href: app ? labHref(logsPlace(app)) : null })
  }
  return hops
}

// ---------- titles ----------

// an event of a wholesale order: the partner channel, or an order number of the trade sequence (WO-5001 and up)
const TRADE_ORDER = /^WO-\d+$/
const isTradeEvent = (e) => e?.payload?.channel === 'partner' || TRADE_ORDER.test(String(e?.payload?.orderId ?? ''))
const tradeOrderOf = (state, orderId) => (orderId ? ((state.wholesale?.orders ?? []).find((o) => o.orderId === orderId) ?? null) : null)

function titleOf(e) {
  const p = e.payload ?? {}
  const t = e.type
  if (t.startsWith('order.')) {
    const verb = { placed: 'placed', held: 'held', released: 'released', picked: 'picked (pick confirmed)', packed: 'packed', shipped: 'shipped', ready: 'ready for pickup', delivered: 'delivered', collected: 'collected', cancelled: 'cancelled', returned: 'returned' }[t.split('.')[1]] ?? t.split('.')[1]
    // a trade order of the partner portal (WO-...) says so and names the business customer
    if (isTradeEvent(e)) return `Wholesale order ${p.orderId ?? e.key}${p.partner ? ` of ${p.partner}` : ''} ${verb}${t === 'order.placed' && Number.isFinite(p.total) ? `, EUR ${Number(p.total).toFixed(2)} on invoice` : ''}`
    // a sale at a store till (receipt P<store>-<n>) is a store sale, not a web order
    const id = String(p.orderId ?? e.key ?? '')
    if (/^P\d+-\d+$/.test(id)) return `Store sale ${id}${Number.isFinite(p.total) ? `, EUR ${Number(p.total).toFixed(2)}` : ''} at the till`
    return `Order ${p.orderId ?? e.key} ${verb}`
  }
  if (t.startsWith('payment.')) return `Payment of ${p.orderId ?? e.key} ${t.split('.')[1]}${Number.isFinite(p.amount) ? `, EUR ${Number(p.amount).toFixed(2)}` : ''}`
  if (t === 'price.changed') return `Price of ${p.sku} changed${Number.isFinite(p.from) && Number.isFinite(p.sale) ? ` from ${Number(p.from).toFixed(2)} to ${Number(p.sale).toFixed(2)}` : ''}`
  if (t === 'promotion.changed') return `Promotion ${p.code ?? e.key} changed`
  if (t === 'product.published') return `Product ${p.sku ?? e.key} published`
  if (t.startsWith('stock.')) return `${e.title} for ${p.sku ?? e.key}${Number.isFinite(p.delta) ? ` (${p.delta > 0 ? '+' : ''}${p.delta})` : Number.isFinite(p.qty) ? ` (${p.qty})` : ''}`
  if (t === 'purchase-order.created') return `Purchase order ${p.poId ?? e.key} created${p.sku ? ` for ${p.qty ?? ''} x ${p.sku}` : ''}`
  if (t.startsWith('customer.')) return `Customer ${p.customerId ?? e.key} ${t.split('.')[1]}`
  if (t === 'loyalty.points-adjusted') return `Loyalty points of ${p.customerId ?? e.key} adjusted`
  if (t === 'employee.hired') return `Employee ${p.employeeId ?? e.key} hired`
  if (t === 'signin.failed') return `Sign-in failed for ${p.user ?? e.key}`
  return `${e.title ?? t} (${e.key})`
}
const channelOf = (step) => (step.screen ? step.screen : step.channel === 'screen' ? 'ops' : /^Phone:/.test(step.title ?? '') || step.root?.app === 'mobile-app-exp-api' ? 'phone' : 'shop')
const stepTitle = (step) => String(step.title ?? `${step.req?.m} ${step.req?.p}`).replace(/^(Web|Phone):\s*/, '')

function refsOf(e) {
  const p = e?.payload ?? {}
  return { orderId: p.orderId ?? null, sku: p.sku ?? null, customerId: p.customerId ?? null, poId: p.poId ?? null }
}
function opsLinks(refs, type = '') {
  const out = []
  if (refs.orderId) out.push({ label: `Order ${refs.orderId} in Operations`, href: opsHref(`orders/${refs.orderId}`) })
  if (refs.orderId && TRADE_ORDER.test(refs.orderId)) out.push({ label: `Order ${refs.orderId} in the partner portal`, href: `#/partners/wholesale/${encodeURIComponent(refs.orderId)}` })
  if (type.startsWith('payment.')) out.push({ label: 'Payments in Operations', href: opsHref('payments') })
  if (type === 'price.changed' && refs.sku) out.push({ label: `Price of ${refs.sku} in Operations`, href: opsHref(`pricing/${refs.sku}`) })
  if (type === 'promotion.changed') out.push({ label: 'Promotions in Operations', href: opsHref('pricing/promotions') })
  if (type === 'product.published' && refs.sku) out.push({ label: `Product ${refs.sku} in Operations`, href: opsHref(`products/${refs.sku}`) })
  if ((type.startsWith('stock.') || type === 'purchase-order.created') && refs.sku) out.push({ label: `Stock of ${refs.sku} in Operations`, href: opsHref(`inventory/${refs.sku}`) })
  if (/picked|packed|shipped/.test(type)) out.push({ label: 'Warehouse in Operations', href: opsHref('warehouse') })
  if (refs.customerId && type.startsWith('customer.')) out.push({ label: `Customer ${refs.customerId} in Operations`, href: opsHref(`customers/${refs.customerId}`) })
  return out
}

// ---------- background traffic ----------

// an event made by the background activity: an order of another customer, or one the activity log names at that time
function isTraffic(state, e, log) {
  const p = e.payload ?? {}
  // a wholesale order kept by the partner portal was placed there by the learner, not by the background activity
  if (isTradeEvent(e) && tradeOrderOf(state, p.orderId)) return false
  const order = p.orderId ? state.shop?.orders?.find((o) => o.orderId === p.orderId) : null
  const customer = order?.customerId ?? p.customerId
  if (customer && customer !== LEARNER && (e.type.startsWith('order.') || e.type.startsWith('payment.') || e.type === 'loyalty.points-adjusted')) return true
  return log.some((x) => x.t >= e.t && x.t - e.t <= 2 * MINUTE && ((e.key && x.text.includes(e.key)) || (p.poId && x.text.includes(p.poId)) || (x.kind === 'po' && e.type === 'purchase-order.created') || (x.kind === 'receipt' && e.type === 'stock.received')))
}

// ---------- the model ----------

// the log lines of the Sandbox apps, by correlation ID
function logIndex(state) {
  const by = new Map()
  for (const app of state.apps ?? []) {
    if (app.env !== ENV) continue
    for (const l of app.logs ?? []) {
      const cid = /^event:(\S+) /.exec(String(l.text ?? ''))?.[1]
      if (!cid) continue
      if (!by.has(cid)) by.set(cid, [])
      by.get(cid).push({ t: l.t, when: when(l.t), app: app.name, level: l.level, text: String(l.text).replace(/^event:\S+ /, ''), href: labHref(logsPlace(app.name)) })
    }
  }
  return by
}

function mqRow(state, orderId) {
  const q = state.queues?.find((x) => x.name === QUEUE && (!x.env || x.env === ENV))
  if (!q || !orderId) return null
  const id = `m-shop-${orderId}`
  const dlq = q.dlq && state.queues.find((x) => x.name === q.dlq)
  if (dlq?.messages?.some((m) => m.id === id)) return { name: `Anypoint MQ ${QUEUE}`, what: `On the dead letter queue ${dlq.name}`, state: 'failed', error: 'The consumer gave up on the message', href: labHref({ product: 'MQ', queue: dlq.name }), link: 'Open MQ' }
  if (q.messages?.some((m) => m.id === id)) return { name: `Anypoint MQ ${QUEUE}`, what: `Queued, ${q.messages.length} message(s) in ${QUEUE}`, state: 'wait', error: null, href: labHref({ product: 'MQ', queue: QUEUE }), link: 'Open MQ' }
  return null
}

const dedupe = (rows) => {
  const seen = new Set()
  return rows.filter((r) => {
    const k = `${r.name}|${r.what}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

function finish(a, logs) {
  a.logs = a.cids.flatMap((cid) => logs.get(cid) ?? []).sort((x, y) => x.t - y.t).slice(-40)
  a.status = worst([...a.hops.map((h) => h.state), ...a.systems.map((s) => s.state)])
  a.when = when(a.t)
  a.text = [a.title, a.detail, a.orderId, ...a.cids, ...a.hops.map((h) => `${h.label ?? ''} ${h.app} ${h.m} ${h.p}`), ...a.systems.map((s) => `${s.name} ${s.what}`)].filter(Boolean).join(' ').toLowerCase()
  return a
}

export function actions(state, { since = null, app = null, mine = null, limit = 80 } = {}) {
  if (!state) return []
  const steps = state.shopTrace ?? []
  const events = eventsFor(state, {}) ?? []
  const log = activityOf(state)
  const logs = logIndex(state)
  const out = []
  const byCid = new Map()

  // the calls of the web shop and the phone, with the events they published
  for (const st of steps) {
    const evs = st.cid ? events.filter((e) => e.cid === st.cid) : []
    const code = st.res?.status ?? 0
    const main = evs[0]
    const refs = main ? refsOf(main) : { orderId: /\/orders\/(O-\d+)/.exec(st.req?.p ?? '')?.[1] ?? /"orderId":"(O-\d+)"/.exec(st.res?.body ?? '')?.[1] ?? null, sku: /\/products\/([\w-]+)/.exec(st.req?.p ?? '')?.[1] ?? null, customerId: null, poId: null }
    const title = main ? titleOf(main) : okCode(code) ? stepTitle(st) : `${stepTitle(st)}: failed (${code || 'no answer'})`
    const hops = [...hopsOf(st.root, 0, st.cid), ...(st.listeners ?? []).flatMap((h) => hopsOf(h, 1, st.cid, [])), ...evs.flatMap(eventHops)]
    const landed = (st.landed ?? []).map((r) => {
      const place = LANDSCAPE[r.system] ? exactPlace({ product: LANDSCAPE[r.system].product }, r.text) : null
      return { name: LANDSCAPE[r.system]?.name ?? r.system, what: r.text, state: 'done', error: null, href: place ? labHref(place) : null, link: place ? `Open ${place.product}` : null }
    })
    const failedCalls = (st.failed ?? []).map((f) => ({ name: f.app, what: f.stopped ? `Not running (${f.stopped})` : `Answered ${f.status}`, state: 'failed', error: f.error ?? (f.stopped ? `${f.app} is ${String(f.stopped).toLowerCase()}` : null), href: labHref(logsPlace(f.app)), link: `Logs of ${f.app}` }))
    const systems = dedupe([...failedCalls, ...(evs.length ? [] : landed), ...evs.flatMap((e) => eventSystems(state, e)), ...(main?.type === 'order.placed' ? [mqRow(state, refs.orderId)].filter(Boolean) : [])])
    const a = { id: `call:${st.cid ?? `${st.t}:${st.req?.m}:${st.req?.p}`}`, t: st.t ?? 0, kind: 'call', title, detail: `${st.req?.m ?? ''} ${st.req?.p ?? ''} answered ${code || 'nothing'}${st.res?.ms ? ` in ${st.res.ms} ms` : ''}`, app: channelOf(st), traffic: false, orderId: refs.orderId, refs, cids: [st.cid].filter(Boolean), req: st.req ?? null, res: st.res ?? null, hops, systems, links: opsLinks(refs, main?.type ?? ''), eventIds: evs.map((e) => e.id) }
    out.push(a)
    if (st.cid) byCid.set(st.cid, a)
  }

  // the events no shop call of the trace made: Operations, the handheld, the partner portal, the background activity
  for (const e of events) {
    if (e.cid && byCid.has(e.cid)) continue
    const refs = refsOf(e)
    const systems = [...eventSystems(state, e), ...(e.type === 'order.placed' ? [mqRow(state, refs.orderId)].filter(Boolean) : [])]
    const a = { id: `event:${e.id}`, t: e.t ?? 0, kind: 'event', title: titleOf(e), detail: `${e.type} by ${e.source?.app ?? 'the source system'}, key ${e.key}`, app: null, traffic: isTraffic(state, e, log), orderId: refs.orderId, refs, cids: [e.cid].filter(Boolean), hops: eventHops(e), systems: dedupe(systems), links: opsLinks(refs, e.type), eventIds: [e.id] }
    out.push(a)
  }

  // what a screen of Operations did without sending an event: planning a wave, picking one line
  ;(state.systemsOfRecord?.work ?? []).forEach((w, i) => {
    const orderId = /\bO-\d+\b/.exec(w.text)?.[0] ?? null
    const refs = { orderId, sku: null, customerId: null, poId: null }
    out.push({ id: `work:${w.t}:${i}`, t: w.t ?? 0, kind: 'event', title: `${w.system}: ${w.text}`, detail: `${w.system}, done in Operations`, app: null, traffic: false, orderId, refs, cids: [], hops: [], systems: [{ name: w.system, what: w.text, state: 'done', error: null, href: opsHref('warehouse'), link: 'Warehouse in Operations' }], links: opsLinks(refs), eventIds: [] })
  })

  // the stages of "After the order": joined to the event of the same order and time, or an action of their own
  const hosts = new Map()
  for (const a of out) if (a.orderId && !hosts.has(`${a.orderId}|${a.t}`)) hosts.set(`${a.orderId}|${a.t}`, a)
  for (const o of state.shop?.orders ?? []) {
    for (const j of Object.values(o.journey ?? {})) {
      if (!j || !Number.isFinite(j.t)) continue
      const link = j.links?.[0]
      const place = link?.place ?? (j.product ? { product: j.product } : null)
      const row = { name: j.system ?? `${j.from ?? ''} to ${j.to ?? ''}`.trim(), what: `${j.title}${j.what ? `: ${j.what}` : ''}`, state: j.blocked ? 'failed' : 'done', error: j.blocked ? (j.note ?? j.what ?? 'Did not happen') : null, href: place ? labHref(place) : null, link: place ? (link?.label ?? `Open ${place.product}`) : null }
      const host = hosts.get(`${o.orderId}|${j.t}`)
      if (host) host.systems.push(row)
      else out.push({ id: `stage:${o.orderId}:${j.stage ?? j.title}:${j.t}`, t: j.t, kind: 'stage', title: `Order ${o.orderId}: ${j.title}${j.blocked ? ' did not happen' : ''}`, detail: `${j.from ?? ''} to ${j.to ?? ''}`.trim(), app: null, traffic: (o.customerId ?? LEARNER) !== LEARNER, orderId: o.orderId, refs: { orderId: o.orderId, sku: null, customerId: o.customerId ?? null, poId: null }, cids: [], hops: [], systems: [row], links: opsLinks({ orderId: o.orderId }), eventIds: [] })
    }
    if (o.hold && Number.isFinite(o.hold.t) && !out.some((a) => a.orderId === o.orderId && a.title.endsWith('held'))) out.push({ id: `hold:${o.orderId}:${o.hold.t}`, t: o.hold.t, kind: 'stage', title: `Order ${o.orderId} held`, detail: o.hold.reason, app: null, traffic: false, orderId: o.orderId, refs: { orderId: o.orderId, sku: null, customerId: null, poId: null }, cids: [], hops: [], systems: [{ name: 'Order management', what: `On hold: ${o.hold.reason}`, state: 'wait', error: null, href: opsHref(`orders/${o.orderId}`), link: 'Operations, Orders' }], links: opsLinks({ orderId: o.orderId }), eventIds: [] })
  }

  // what the background activity tried and could not do (what it did do shows as its events)
  log.forEach((x, i) => {
    if (x.ok !== false) return
    const orderId = /\bO-\d+\b/.exec(x.text)?.[0] ?? null
    out.push({ id: `traffic:${x.t}:${i}:${x.kind}`, t: x.t, kind: 'traffic', title: x.text, detail: `Background activity (${x.kind})`, app: null, traffic: true, orderId, refs: { orderId, sku: null, customerId: null, poId: null }, cids: [], hops: [], systems: [{ name: 'Background activity', what: x.text, state: 'failed', error: x.text, href: null, link: null }], links: orderId ? opsLinks({ orderId }) : [], eventIds: [] })
  })

  const mineSet = mine instanceof Set ? mine : new Set(mine ?? [])
  return out
    .filter((a) => since === null || a.t >= since)
    .map((a) => finish({ ...a, mine: mineSet.has(a.id) || (app !== null && a.app === app) }, logs))
    .sort((a, b) => b.t - a.t || (b.kind === 'call') - (a.kind === 'call'))
    .slice(0, limit)
}

// the action matches a search: an order number, a correlation ID, an app, a system or a word of the title
export const matches = (a, query) => {
  const q = String(query ?? '').trim().toLowerCase()
  return !q || q.split(/\s+/).every((w) => a.text.includes(w))
}

// where an action came from, as the drawer marks it: this tab, this app in another tab, another app, background
export function originOf(a, app) {
  if (a.traffic) return 'traffic'
  if (a.mine) return 'here'
  if (app && a.app === app) return 'here'
  return 'other'
}
