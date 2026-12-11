// The driver app of home delivery and parcels (#/driver): today's route is every carrier order the warehouse loaded
// (IN_TRANSIT), and each stop ends delivered, failed (the next attempt follows) or returned (back to the depot).
// Nothing here changes an order by itself: out for delivery, delivered and failed are scans of the carrier system
// (brightmart-sor.js scanParcel: order status, events, SAP/Salesforce/SQL/Snowflake sinks, mail), a refused parcel is
// the return of returns-prc-api (refund, order.returned). One correlation ID per stop is on its events and log lines.
//
// A system that does not answer keeps the action in the outbox of the device; the driver-sync job sends it once when the
// system is back. An entry leaves the outbox before it is sent and comes back only if it did not go through, so a run
// that starts while another is sending cannot send it twice.
//
// State: state.driver = { route: { day, startedAt, by }, stops: { [orderId]: { outcome, receiver, reason, day, t, by, cid } },
//   outbox: [{ id, orderId, kind: 'out' | 'delivered' | 'failed' | 'returned', receiver, reason, by, t, cid, error }],
//   problems: [{ t, orderId, text }], seq }
import { customerOf } from './brightmart-after.js'
import { orderPayload, publishAll } from './brightmart-events.js'
import { orderOf, parcels, scanParcel, systemOf, when } from './brightmart-sor.js'
import { deepClone } from './clone.js'
import { advance, appNamed, callApi, MINUTE, registerDailyJob, replicaName } from './platform.js'

const ENV = 'Sandbox'
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
const CARRIER_APP = 'carriers-sys-api'
const RETURNS_APP = 'returns-prc-api'
const KEEP_STOPS = 100

export const FAIL_REASONS = ['Nobody home', 'No access to the building', 'Address not found', 'Nobody to show ID']
export const RETURN_REASONS = ['Refused by the customer', 'Parcel damaged', 'Wrong address, customer moved']

const driverOf = (state) => ({ route: null, stops: {}, outbox: [], problems: [], seq: 0, ...state.driver })
const withDriver = (state, fn) => ({ ...state, driver: fn(driverOf(state)) })
export const driverOutbox = (state) => driverOf(state).outbox
export const driverProblems = (state) => driverOf(state).problems
export const today = (state) => when(state.clock).slice(0, 10)
const running = (state, app) => appNamed(state, app, ENV)?.status === 'Running'
const carrierUp = (state) => state.backends?.[systemOf('carriers').backend]?.up !== false && running(state, CARRIER_APP)
const canSend = (state, entry) => (entry.kind === 'returned' ? running(state, RETURNS_APP) : carrierUp(state))
export const isOnline = carrierUp

const hex = (text) => {
  let h = 2166136261
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}

// ---------- the route ----------

export function routeOf(state) {
  const d = driverOf(state)
  const day = today(state)
  const stopOf = (p) => {
    const order = orderOf(state, p.orderId)
    const record = d.stops[p.orderId]
    const now = record?.day === day ? record : null
    return {
      orderId: p.orderId,
      trackingId: p.trackingId,
      service: p.service,
      name: order ? customerOf(state, order).name : p.to,
      slot: order?.slot ?? null,
      items: p.items ?? [],
      attempts: p.scans.filter((x) => x.scan === 'failed').length,
      outcome: now?.outcome ?? null,
      receiver: now?.receiver ?? null,
      reason: now?.reason ?? null,
      t: now?.t ?? null,
      cid: now?.cid ?? null,
      pending: d.outbox.find((x) => x.orderId === p.orderId && x.kind !== 'out') ?? null,
    }
  }
  // the oldest order first, as the van was loaded
  const all = parcels(state).reverse()
  const todo = all.filter((p) => p.orderStatus === 'IN_TRANSIT' && !p.hold).map(stopOf).filter((x) => !x.outcome && !x.pending)
  const done = all.map(stopOf).filter((x) => x.outcome || x.pending).sort((a, b) => (b.t ?? 0) - (a.t ?? 0))
  const started = d.route?.day === day
  const notScanned = started ? todo.filter((x) => !isOut(state, d, x.orderId, day)) : todo
  return { day, started, startedAt: started ? d.route.startedAt : null, todo, done, notScanned: notScanned.length }
}
// scanned out for delivery today, or the scan waits on the device
const isOut = (state, d, orderId, day) => d.outbox.some((x) => x.orderId === orderId && x.kind === 'out') || (state.systemsOfRecord?.carriers?.[orderId] ?? []).some((x) => x.scan === 'out' && when(x.t).slice(0, 10) === day)

const entryOf = (state, seq, orderId, kind, extra) => ({ id: `DRV-${seq}`, orderId, kind, t: state.clock, cid: `${hex(`${state.clock}:${orderId}:${kind}:${seq}`)}-d21v-11f1`, error: null, ...extra })

export function startRoute(state, { user } = {}) {
  const route = routeOf(state)
  const d = driverOf(state)
  const stops = route.todo.filter((x) => !isOut(state, d, x.orderId, route.day))
  if (!stops.length) return { state, ok: false, message: route.started ? 'The route is started and every stop is out for delivery.' : 'There is nothing loaded: load parcels with the handheld first (Pack and load).' }
  let seq = d.seq
  const entries = stops.map((x) => entryOf(state, ++seq, x.orderId, 'out', { by: user ?? '' }))
  const next = withDriver(state, (x) => ({ ...x, seq, route: route.started ? x.route : { day: route.day, startedAt: state.clock, by: user ?? '' }, outbox: [...x.outbox, ...entries] }))
  const sent = syncDriver(next)
  const waiting = driverOutbox(sent).filter((x) => x.kind === 'out').length
  return { state: sent, ok: true, queued: waiting > 0, message: `${stops.length} ${stops.length === 1 ? 'stop' : 'stops'} out for delivery.${waiting ? ' The carrier system does not answer: the scans are sent when it is back.' : ''}` }
}

// outcome: 'delivered' (receiver), 'failed' or 'returned' (reason)
export function recordStop(state, { orderId, outcome, receiver, reason, user } = {}) {
  const refuse = (message) => ({ state, ok: false, message })
  const route = routeOf(state)
  if (!route.started) return refuse('Start the route first.')
  if (!['delivered', 'failed', 'returned'].includes(outcome)) return refuse('Unknown outcome.')
  if (driverOutbox(state).some((x) => x.orderId === orderId && x.kind !== 'out')) return refuse(`${orderId} is recorded already and waits to be sent.`)
  const order = orderOf(state, orderId)
  if (!order || order.status !== 'IN_TRANSIT' || order.hold || !parcels(state).some((p) => p.orderId === orderId)) return refuse(`${orderId} is not on the route any more.`)
  const name = String(receiver ?? '').trim().slice(0, 40)
  const why = String(reason ?? '').trim().slice(0, 80)
  if (outcome === 'delivered' && !name) return refuse('Enter who received the parcel.')
  if (outcome !== 'delivered' && !why) return refuse('Choose a reason.')
  const seq = driverOf(state).seq + 1
  const detail = outcome === 'delivered' ? { receiver: name } : { reason: why }
  const entry = entryOf(state, seq, orderId, outcome, { ...detail, by: user ?? '' })
  const next = withDriver(state, (d) => {
    const stops = { ...d.stops }
    delete stops[orderId]
    stops[orderId] = { outcome, ...detail, day: route.day, t: state.clock, by: user ?? '', cid: entry.cid }
    return { ...d, seq, stops: Object.fromEntries(Object.entries(stops).slice(-KEEP_STOPS)), outbox: [...d.outbox, entry] }
  })
  const sent = syncDriver(next)
  const problem = driverProblems(sent).find((x) => x.id === entry.id)
  if (problem) return refuse(problem.text)
  const queued = driverOutbox(sent).some((x) => x.id === entry.id)
  const words = { delivered: `delivered to ${name}`, failed: `not delivered: ${why}`, returned: `back to the depot: ${why}` }
  return { state: sent, ok: true, queued, cid: entry.cid, message: `${orderId} ${words[outcome]}.${queued ? ' Saved on the device: it is sent when the system answers.' : ''}` }
}

// ---------- sending ----------

function log(s, name, level, text, cid) {
  const app = appNamed(s, name, ENV)
  if (!app || app.status !== 'Running') return
  app.logs.push({ t: s.clock, level, text: `event:${cid} ${text}`, logger: LOGGER, config: app.config, pod: replicaName(app) })
  if (app.logs.length > 120) app.logs = app.logs.slice(-120)
}

// the refused or damaged parcel comes back: the return of returns-prc-api, as the returns desk of a store takes one
function sendReturn(state, entry) {
  const order = orderOf(state, entry.orderId)
  const client = state.clients.find((c) => c.name === 'store-tablet-exp-api')
  const r = callApi(state, { env: ENV, app: RETURNS_APP, method: 'POST', path: '/returns', body: JSON.stringify({ orderId: order.orderId, customerId: order.customerId, reason: entry.reason, refused: true }), client: client?.name, clientId: client?.clientId, clientSecret: client?.clientSecret, inside: true, cid: entry.cid })
  const { status } = r.response
  let data = {}
  try {
    data = JSON.parse(r.response.body) ?? {}
  } catch {
    // an answer that is not JSON has no data
  }
  // a refusal of the business (409) will not change by trying again; anything else is tried again
  if (!(status >= 200 && status < 300)) return { state: r.state, ok: false, final: status === 409 || status === 404, message: data.message ?? `${RETURNS_APP} answered ${status || 'nothing'}` }
  let s = deepClone(r.state)
  const about = orderPayload(orderOf(s, order.orderId), { returnId: data.returnId ?? null, refundId: data.refundId ?? null, reason: entry.reason, ...(data.refundPending && { refundPending: data.refundPending }), ...(data.mailPending && { mailPending: true }) })
  const book = ((s.systemsOfRecord ??= {}).carriers ??= {})
  book[order.orderId] = [...(book[order.orderId] ?? []), { scan: 'refused', name: 'Returned to depot', place: 'Customer address', t: s.clock }]
  log(s, CARRIER_APP, 'WARN', `Carrier event returned trackingId=${order.trackingId} orderId=${order.orderId} reason="${entry.reason}"`, entry.cid)
  const refunded = Number(data.refunded ?? 0)
  s = publishAll(s, [
    { type: 'order.returned', cid: entry.cid, source: RETURNS_APP, payload: about },
    refunded > 0 && { type: 'payment.refunded', cid: entry.cid, source: 'payments-sys-api', payload: { ...about, amount: refunded, source: 'return' } },
  ])
  return { state: advance(s, MINUTE), ok: true }
}

function send(state, entry) {
  const order = orderOf(state, entry.orderId)
  if (entry.kind === 'returned' && order?.status === 'RETURNED') return { state, ok: true }
  if (order?.status !== 'IN_TRANSIT') return { state, ok: false, final: true, message: `${entry.orderId} is ${String(order?.status ?? 'gone').toLowerCase().replace('_', ' ')}: the ${entry.kind === 'out' ? 'scan' : 'stop'} was not sent.` }
  if (entry.kind === 'returned') return sendReturn(state, entry)
  const r = scanParcel(state, entry.orderId, entry.kind, entry.receiver, { cid: entry.cid, reason: entry.reason })
  return r.ok ? r : { ...r, final: true }
}

// Sends what waits on the device, in order; the actions of one stop never overtake each other.
export function syncDriver(state) {
  let s = state
  const blocked = new Set()
  const tried = new Set()
  for (;;) {
    const outbox = driverOutbox(s)
    const entry = outbox.find((x) => !tried.has(x.id) && !blocked.has(x.orderId))
    if (!entry) return s
    tried.add(entry.id)
    if (!canSend(s, entry)) {
      blocked.add(entry.orderId)
      continue
    }
    const taken = withDriver(s, (d) => ({ ...d, outbox: d.outbox.filter((x) => x.id !== entry.id) }))
    const r = send(taken, entry)
    if (r.ok) {
      s = r.state
      continue
    }
    if (r.final) {
      s = withDriver(r.state, (d) => {
        const stops = { ...d.stops }
        if (entry.kind !== 'out' && stops[entry.orderId]?.cid === entry.cid) delete stops[entry.orderId]
        return { ...d, stops, problems: [...d.problems, { id: entry.id, t: s.clock, orderId: entry.orderId, text: r.message }].slice(-5) }
      })
      continue
    }
    blocked.add(entry.orderId)
    s = withDriver(r.state, (d) => ({ ...d, outbox: [...d.outbox, { ...entry, error: r.message }].sort((a, b) => Number(a.id.slice(4)) - Number(b.id.slice(4))) }))
  }
}

registerDailyJob({ id: 'driver-sync', app: CARRIER_APP, env: ENV, at: 0, every: MINUTE, when: (s) => driverOutbox(s).some((x) => canSend(s, x)), run: syncDriver })
