// The inbound supply chain of Brightmart, after the purchase order (brightmart-control.js replenish): the supplier
// confirms it (EDI 855 or the supplier portal), announces the delivery with a shipping notice (EDI 856, an inbound
// delivery in SAP), the warehouse receives it (receiveGoods of brightmart-control.js, movement type 101, partial
// receipts allowed) and the supplier's invoice is matched three ways in SAP (MIRO): the price against the purchase
// order, the quantity against what was received. An invoice outside the tolerances is posted with payment block R and
// waits for Finance to release it (MRBR) or reject it.
//
// Pure: every operation takes the state and returns { state, ok, summary, hops, records, apps } like the operations of
// brightmart-ops.js (INBOUND_OPERATIONS has the same shape, so the registry can take them), and the Finance actions
// return { state, ok, message }.
//
// SAP keeps what this file writes on the purchase order (see brightmart-control.js) and in
// state.sap.invoices[doc] = { doc, number, poId, vendor, lines, amount, net, variance, status 'POSTED'|'BLOCKED'|'REJECTED',
//   block, reasons, t, by, released, rejected }.
import { deepClone } from './clone.js'
import { advance, appNamed, callApi, DAY, HOUR, MINUTE, registerDailyJob, replicaName, stamp } from './platform.js'
import { fillSap } from './platform-sap.js'
import { estateDef } from './platform-enterprise-packages.js'
import { sendTo } from './platform-jms.js'
import { putFile } from './platform-systems.js'
import { webSend } from './platform-mailserver.js'
import { ciId, fillServicenow, groupId } from './platform-servicenow.js'
import { fill as fillObservability, defaultObservability, loggingOf } from './platform-observability.js'
import { EVENTS, fileOrQueue, publishAll } from './brightmart-events.js'
import { confirmationOf, inventory, isPoClosed, poLines, poStatus, replenish } from './brightmart-control.js'
// the nightly settlement of Finance (settlement-nightly-job, 04:00) is registered wherever the nightly replenishment is
import './brightmart-settlement.js'
import './brightmart-driver.js'
// and the price changes planned ahead (prices-sys-api, store-ops-prc-api)
import './brightmart-pricing.js'

const ENV = 'Sandbox'
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
const AMQ = 'brightmart-artemis'
const SUPPLIER = 'Northwind Supplies'
const PORTAL = 'Supplier portal'
const KEEP_INVOICES = 40

// The tolerances of the invoice check (SAP tolerance keys PP and DQ, company code 1000). A price above the purchase
// order price blocks the invoice when the difference on the line is more than 2% or more than EUR 5; a lower price
// only gives a warning. A quantity above what was received blocks it.
export const TOLERANCE = { pct: 2, eur: 5 }
export const BLOCK_REASONS = { PRICE: 'Price variance (PP)', QUANTITY: 'Quantity variance: invoiced more than received (DQ)', NOT_ON_PO: 'Article not on the purchase order', AMOUNT: 'The amount is not the sum of the lines' }

const round2 = (x) => Math.round((Number(x) || 0) * 100) / 100
const need = (cond, message) => {
  if (!cond) throw new Error(message)
}
const hex = (text) => {
  let h = 2166136261
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}
const poOf = (state, poId) => state?.sap?.pos?.[String(poId ?? '').trim()] ?? null
// lines given as [{ sku, qty }] (or a text "H-100:20, H-200:5"): whole quantities, 0 allowed where noted
function linesIn(v, { zero = false, price = false } = {}) {
  const raw = Array.isArray(v)
    ? v
    : String(v ?? '')
        .split(/[,;\n]+/)
        .map((x) => x.trim())
        .filter(Boolean)
        .map((x) => {
          const [sku, qty, p] = x.split(/[:\s@]+/).filter(Boolean)
          return { sku, qty, price: p }
        })
  return raw.map((l) => {
    const qty = Number(l.qty)
    need(l.sku && String(l.qty ?? '').trim() !== '' && Number.isInteger(qty) && qty >= (zero ? 0 : 1) && qty <= 100000, `Each line needs an article and a whole quantity${zero ? ' of 0 or more' : ' of 1 or more'}.`)
    const out = { sku: String(l.sku).trim().toUpperCase(), qty }
    if (price && l.price !== undefined && l.price !== '') {
      const p = Number(l.price)
      need(Number.isFinite(p) && p > 0 && p < 100000, `The price of ${out.sku} is a number above 0.`)
      out.price = round2(p)
    }
    return out
  })
}

// ---------- the run of one operation (the same as brightmart-ops.js, which keeps its own private) ----------

function begin(state) {
  const run = { s: state, hops: [], records: [], lines: new Map(), events: [], cid: `${hex(`${state.clock}:${state.nextId}:inbound`)}-b0p5-11f1` }
  const running = (name) => appNamed(run.s, name, ENV)?.status === 'Running'
  const hop = (from, to, what, ok, sim) => run.hops.push({ from, to, what, ok, ...(sim && { sim: true }) })
  const log = (app, level, text) => {
    if (!run.lines.has(app)) run.lines.set(app, [])
    run.lines.get(app).push({ level, text })
  }
  const record = (system, product, text) => run.records.push({ system, product, text })
  const emit = (type, payload, extra = {}) => run.events.push({ type, payload, cid: run.cid, ...extra })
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
  const call = ({ from, app, method, path, body, as, token, what }) => {
    const client = run.s.clients?.find((c) => c.name === as)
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
    log(app, ok ? 'INFO' : 'ERROR', `${method} ${path} from ${client?.name ?? 'no client'} answered ${res.status} (correlation ${res.cid ?? run.cid})`)
    return { ok, status: res.status, body: parsed }
  }
  const finish = (summary) => {
    const ok = run.hops.every((h) => h.ok)
    let s = deepClone(run.s)
    s.observability ??= defaultObservability(s.clock)
    const sp = fillObservability(s.observability).splunk
    for (const [name, lines] of run.lines) {
      const app = appNamed(s, name, ENV)
      if (!app) continue
      const forwards = loggingOf(app).custom
      for (const l of lines) {
        app.logs.push({ t: s.clock, level: l.level, text: `event:${run.cid} ${l.text}`, logger: LOGGER, config: app.config, pod: replicaName(app) })
        if (!forwards) sp.events.push({ _time: s.clock, index: 'mule', sourcetype: 'mule:app', source: 'http:mule-apps', host: name, app: name, env: ENV, level: l.level, loggerName: LOGGER, message: l.text.slice(0, 300), correlationId: run.cid })
      }
      if (app.logs.length > 120) app.logs = app.logs.slice(-120)
    }
    if (sp.events.length > 250) sp.events = sp.events.slice(-250)
    // a type the event backbone does not know yet is left out (see the pending registration of the inbound events)
    const known = run.events.filter((e) => EVENTS[e.type])
    if (known.length) s = publishAll(s, known.map((e, i) => (i ? e : { ...e, sync: run.records.map((x) => ({ system: x.system, text: x.text })) })))
    s = advance(s, MINUTE)
    const failed = run.hops.filter((h) => !h.ok).length
    return { state: s, ok, summary: ok ? summary : `${failed} of ${run.hops.length} steps failed. ${run.hops.find((h) => !h.ok).what}`, hops: run.hops, records: run.records, apps: [...run.lines.keys()], ...(run.out && { out: run.out }) }
  }
  return Object.assign(run, { running, hop, log, record, emit, write, call, finish })
}

const f = (key, label, type = 'text', def = '', options) => ({ key, label, type, default: def, ...(options && { options }) })
const op = (id, app, title, blurb, fields, body) => ({
  id,
  app,
  title,
  blurb,
  fields,
  run: (state, values = {}) => {
    const v = { ...Object.fromEntries(fields.map((x) => [x.key, x.default])), ...values }
    const r = begin(state)
    try {
      return r.finish(body(r, v))
    } catch (e) {
      return { state, ok: false, summary: e.message, hops: r.hops, records: r.records, apps: [] }
    }
  },
})

// The documents of the supplier are recorded in SAP in the same call: with SAP out of reach purchasing-prc-api answers
// 503 before it takes anything, so nothing is half recorded (no EDI document without its SAP record) and the supplier
// sends it again later. Returns false (with the failed hop and the error in the log) when SAP does not answer.
function sapAnswers(r, what, call, poId) {
  if (r.s.backends?.erp?.up !== false) return true
  const why = 'SAP S/4HANA (HRP) does not answer: RFC_COMMUNICATION_FAILURE'
  r.hop(PORTAL, 'purchasing-prc-api', `${what}: ${call} answered 503, ${why}. Nothing was recorded: send it again when SAP answers`, false)
  r.log('purchasing-prc-api', 'ERROR', `${call} for ${poId} refused with 503: ${why}. Nothing was taken or recorded (correlation ${r.cid})`)
  return false
}

// a route of an API of the estate, so a call is made only where the API has it
const hasRoute = (app, method, path) => Boolean(estateDef(app)?.routes?.some((x) => x.m === method && x.p === path))
// the newest inbound EDI document of the supplier for a purchase order (an 856 carries the order in PRF, not in BSN)
const ediTx = (s, type, poId) => [...(s.b2b?.tx ?? [])].reverse().find((t) => t.dir === 'in' && t.type === type && (t.ref === poId || t.src?.po === poId) && t.status !== 'Failed') ?? null

// ---------- 1. the order confirmation ----------

// The status of a confirmation from its lines: every line as ordered AC, some changed AE, nothing RJ
export function confirmationStatus(ordered, lines) {
  if (lines.every((l) => !l.qty)) return 'RJ'
  return lines.every((l, i) => l.qty === ordered[i]) ? 'AC' : 'AE'
}

function confirmBody(r, v) {
  const poId = String(v.poId ?? '').trim()
  need(poId, 'Choose the purchase order.')
  const po = poOf(r.s, poId)
  need(po, `There is no purchase order ${poId} in SAP.`)
  const status = poStatus(r.s, po)
  need(!isPoClosed(status), `Purchase order ${poId} is ${status.toLowerCase()} and cannot be confirmed.`)
  need(!poLines(r.s, po).some((l) => l.received > 0), `Purchase order ${poId} is already being received: call the buyer to change it.`)
  const ordered = po.items.map((i) => Number(i.qty) || 0)
  const given = v.reject === true || v.reject === 'true' ? po.items.map((i) => ({ sku: i.matnr, qty: 0 })) : v.lines && String(v.lines).trim() !== '' ? linesIn(v.lines, { zero: true }) : po.items.map((i) => ({ sku: i.matnr, qty: Number(i.qty) || 0 }))
  for (const l of given) {
    const it = po.items.find((i) => i.matnr === l.sku)
    need(it, `${l.sku} is not on purchase order ${poId}.`)
    need(l.qty <= (Number(it.qty) || 0), `${l.sku}: you can confirm at most the ${it.qty} ordered.`)
  }
  const lines = po.items.map((i) => ({ item: i.item, sku: i.matnr, qty: given.find((l) => l.sku === i.matnr)?.qty ?? (Number(i.qty) || 0) }))
  const code = confirmationStatus(ordered, lines)
  const by = String(v.by ?? '').trim().slice(0, 60) || SUPPLIER
  const words = { AC: 'accepted as ordered', AE: 'accepted with changes', RJ: 'rejected' }

  // the supplier portal sends the confirmation to supplier-exp-api; before that API has the acknowledgement resource the
  // portal reads the purchase order (and its 855) and purchasing-prc-api records the answer
  const ackPath = '/purchase-orders/{poId}/acknowledgement'
  if (!sapAnswers(r, 'Send the order confirmation', `POST /purchase-orders/${poId}/acknowledgement`, poId)) return ''
  const a = hasRoute('supplier-exp-api', 'POST', ackPath)
    ? r.call({ from: PORTAL, app: 'supplier-exp-api', method: 'POST', path: `/purchase-orders/${poId}/acknowledgement`, body: { poId, status: code, lines: lines.map((l, i) => ({ sku: l.sku, qty: l.qty, ordered: ordered[i] })), by }, as: SUPPLIER, token: 'valid', what: 'Send the order confirmation' })
    : r.call({ from: PORTAL, app: 'supplier-exp-api', method: 'GET', path: `/purchase-orders/${poId}`, as: SUPPLIER, token: 'valid', what: 'Read the purchase order and its 855' })
  if (!a.ok) return ''
  // the 855 of the confirmation: edi-sys-api links the one Northwind's EDI sent for the 850 when it says the same,
  // and receives a new one for a change or a rejection
  const edi = ediTx(r.s, '855', poId)
  if (edi) r.record('b2b', 'Partner Manager', `X12 855 ${code} for ${poId}: interchange ${edi.isa ?? edi.id}${a.body?.linked ? ' (the 855 Northwind sent for the 850)' : ''}`)
  const ok = r.write({ from: 'purchasing-prc-api', to: 'SAP', what: 'Record the order confirmation on the purchase order', app: 'purchasing-prc-api', system: 'sap', product: 'SAP' }, (s) => {
    const next = deepClone(s)
    next.sap = fillSap(next.sap)
    const raw = next.sap.pos[poId]
    raw.confirmation = { status: code, lines, t: next.clock, by, edi: edi?.id ?? null }
    return { state: next, text: `Purchase order ${poId}: confirmation ${code} (${words[code]}), ${lines.map((l) => `${l.qty} x ${l.sku}`).join(', ')}` }
  })
  if (!ok) return ''
  r.emit('purchase-order.confirmed', { poId, status: code, lines: lines.map((l) => ({ sku: l.sku, qty: l.qty })), supplier: SUPPLIER, sku: lines[0]?.sku, qty: lines.reduce((n, l) => n + l.qty, 0) }, { source: 'purchasing-prc-api' })
  return `Purchase order ${poId} ${words[code]}.`
}

// ---------- 2. the shipping notice ----------

// today and the default arrival (two days on) as YYYY-MM-DD on the practice clock, not the real one
export const practiceDay = (clock) => stamp(clock ?? 0).slice(0, 10)
export const arrivalDefault = (clock) => practiceDay((clock ?? 0) + 2 * DAY)

function asnBody(r, v) {
  const poId = String(v.poId ?? '').trim()
  need(poId, 'Choose the purchase order.')
  const po = poOf(r.s, poId)
  need(po, `There is no purchase order ${poId} in SAP. A shipping notice must name a purchase order of Brightmart.`)
  const status = poStatus(r.s, po)
  need(!isPoClosed(status), `Purchase order ${poId} is ${status.toLowerCase()}: nothing more is to be delivered.`)
  const all = poLines(r.s, po)
  // without lines the notice announces everything still to come
  const given = v.lines && String(v.lines).trim() !== '' ? linesIn(v.lines) : all.filter((l) => l.open > l.shipped - l.received).map((l) => ({ sku: l.sku, qty: l.open - Math.max(0, l.shipped - l.received) }))
  need(given.length, `Everything still due on ${poId} is already on a shipping notice.`)
  for (const l of given) {
    const line = all.find((x) => x.sku === l.sku)
    need(line, `${l.sku} is not on purchase order ${poId}.`)
    const notified = Math.max(0, line.shipped - line.received)
    const left = line.open - notified
    need(l.qty <= left, `${l.sku}: ${line.open} still due on ${poId}${notified ? `, ${notified} of them on an earlier notice` : ''}. A notice can announce at most ${Math.max(0, left)}.`)
  }
  const cartons = v.cartons === '' || v.cartons === undefined ? Math.max(1, Math.ceil(given.reduce((n, l) => n + l.qty, 0) / 12)) : Number(v.cartons)
  need(Number.isInteger(cartons) && cartons >= 1 && cartons <= 10000, 'Cartons is a whole number from 1 to 10000.')
  // the arrival date is on the practice clock: by default two days from now, never before today
  const eta = String(v.eta ?? '').trim() || arrivalDefault(r.s.clock)
  need(/^\d{4}-\d{2}-\d{2}$/.test(eta), 'Give the arrival date.')
  need(eta >= practiceDay(r.s.clock), `The truck cannot arrive before today (${practiceDay(r.s.clock)}): give an arrival date from today on.`)
  if (!sapAnswers(r, 'Send the shipping notice', 'POST /asn', poId)) return ''
  const tx0 = new Set((r.s.b2b?.tx ?? []).map((t) => t.id))
  const a = r.call({ from: PORTAL, app: 'supplier-exp-api', method: 'POST', path: '/asn', body: { poId, cartons, eta, lines: given }, as: SUPPLIER, token: 'valid', what: 'Send the shipping notice (856 through edi-sys-api)' })
  if (!a.ok) {
    // the 856 went into Partner Manager before a later call of the chain failed: it is marked failed, so it is not
    // taken for the notice the supplier sends again (no inbound delivery, no goods-in task was made for it)
    const s = deepClone(r.s)
    for (const t of s.b2b?.tx ?? [])
      if (!tx0.has(t.id) && t.dir === 'in' && t.type === '856' && t.status !== 'Failed') {
        t.status = 'Failed'
        t.hist = [...(t.hist ?? []), { s: 'Failed', t: s.clock, note: `purchasing-prc-api answered ${a.status}: no inbound delivery was created for this notice. The supplier was told to send it again.` }]
        r.log('edi-sys-api', 'ERROR', `856 ${t.id} for ${poId} set to Failed: purchasing-prc-api answered ${a.status} after it was received (correlation ${r.cid})`)
      }
    r.s = s
    return ''
  }
  const edi = ediTx(r.s, '856', poId)
  if (edi) r.record('b2b', 'Partner Manager', `X12 856 for ${poId}: interchange ${edi.isa ?? edi.id}`)
  let id = ''
  const ok = r.write({ from: 'purchasing-prc-api', to: 'SAP', what: 'Create the inbound delivery (VL31N)', app: 'purchasing-prc-api', system: 'sap', product: 'SAP' }, (s) => {
    const next = deepClone(s)
    next.sap = fillSap(next.sap)
    next.sap.nextInbound ??= 180000100
    id = String(next.sap.nextInbound++)
    const raw = next.sap.pos[poId]
    raw.asns = [...(raw.asns ?? []), { id, lines: given, eta, cartons, t: next.clock, edi: edi?.id ?? null }].slice(-10)
    return { state: next, text: `Inbound delivery ${id} for ${poId}: ${given.map((l) => `${l.qty} x ${l.sku}`).join(', ')}, ${cartons} cartons, arrives ${eta}` }
  })
  if (!ok) return ''
  r.write({ from: 'purchasing-prc-api', to: 'ActiveMQ', what: 'Plan the goods-in task', app: 'purchasing-prc-api', system: 'activemq', product: 'ActiveMQ' }, (s) => {
    const x = sendTo(s, AMQ, { dest: 'WAREHOUSE.TASKS', body: JSON.stringify({ task: 'GOODS_IN', po: poId, delivery: id, eta, cartons, lines: given }) })
    const next = x.state ?? x
    need(next.jms?.brokers?.[AMQ]?.queues?.['WAREHOUSE.TASKS']?.messages?.length, x.text ?? 'The broker did not accept the message')
    return { state: next, text: `${AMQ} queue WAREHOUSE.TASKS: goods-in for ${poId}, delivery ${id}` }
  })
  r.out = { asn: id }
  r.emit('asn.received', { poId, asn: id, eta, cartons, lines: given, sku: given[0]?.sku, qty: given.reduce((n, l) => n + l.qty, 0), supplier: SUPPLIER }, { source: 'purchasing-prc-api' })
  return `Shipping notice ${id} for ${poId}: ${given.map((l) => `${l.qty} x ${l.sku}`).join(', ')}, arrives ${eta}.`
}

// ---------- 3. the supplier invoice and the three-way match ----------

export const invoicesOf = (state) => Object.values(state?.sap?.invoices ?? {}).sort((a, b) => (b.t ?? 0) - (a.t ?? 0))

// The three-way match of an invoice, without posting it: the lines with the purchase order price, what was received
// and invoiced before, and the reasons to block. lines without a price are at the purchase order price.
export function checkInvoice(state, { poId, lines, amount }) {
  const po = poOf(state, poId)
  if (!po) return { ok: false, error: String(poId ?? '').trim() ? `There is no purchase order ${poId} in SAP.` : 'An invoice must name the purchase order. Without one it cannot be matched and is not accepted.' }
  const all = poLines(state, po)
  const rows = lines.map((l) => {
    const line = all.find((x) => x.sku === l.sku)
    if (!line) return { ...l, poPrice: null, received: 0, invoicedBefore: 0, value: round2(l.qty * (l.price ?? 0)), variance: 0, reasons: ['NOT_ON_PO'] }
    const price = l.price ?? line.price
    const variance = round2((price - line.price) * l.qty)
    const pct = line.price ? ((price - line.price) / line.price) * 100 : 0
    const reasons = []
    if (variance > 0 && (pct > TOLERANCE.pct || variance > TOLERANCE.eur)) reasons.push('PRICE')
    if (line.invoiced + l.qty > line.received) reasons.push('QUANTITY')
    return { sku: l.sku, item: line.item, qty: l.qty, price, poPrice: line.price, pct: round2(pct), received: line.received, invoicedBefore: line.invoiced, value: round2(price * l.qty), variance, reasons, warning: variance < 0 ? 'Price below the purchase order' : null }
  })
  const net = round2(rows.reduce((n, x) => n + x.value, 0))
  const total = amount === undefined || amount === '' || amount === null ? net : round2(amount)
  const reasons = [...new Set(rows.flatMap((x) => x.reasons))]
  if (Math.abs(total - net) > 0.01) reasons.push('AMOUNT')
  return { ok: true, po, rows, net, amount: total, variance: round2(rows.reduce((n, x) => n + x.variance, 0)), reasons, status: reasons.length ? 'BLOCKED' : 'POSTED' }
}

function invoiceBody(r, v) {
  const number = String(v.number ?? '').trim().replace(/[^a-z0-9-]+/gi, '-').slice(0, 30)
  need(number, 'Enter the invoice number.')
  const poId = String(v.poId ?? '').trim()
  need(poId, 'An invoice must name the purchase order. Without one it cannot be matched and is not accepted.')
  const po = poOf(r.s, poId)
  need(po, `There is no purchase order ${poId} in SAP.`)
  need(!invoicesOf(r.s).some((x) => x.number.toUpperCase() === number.toUpperCase() && x.vendor === po.vendor && x.status !== 'REJECTED'), `Invoice ${number} was already sent: SAP refuses a duplicate invoice of the same supplier.`)
  // without lines the supplier invoices what was received and not invoiced yet, at the purchase order price
  const lines = v.lines && String(v.lines).trim() !== '' ? linesIn(v.lines, { price: true }) : poLines(r.s, po).filter((l) => l.received > l.invoiced).map((l) => ({ sku: l.sku, qty: l.received - l.invoiced }))
  need(lines.length, `Nothing of ${poId} was received and not invoiced yet: invoice after the delivery.`)
  const amount = v.amount === '' || v.amount === undefined || v.amount === null ? undefined : Number(v.amount)
  need(amount === undefined || (Number.isFinite(amount) && amount > 0 && amount <= 10000000), 'The amount is a number above 0.')
  const m = checkInvoice(r.s, { poId, lines, amount })
  need(m.ok, m.error)
  const P = PORTAL
  if (!sapAnswers(r, 'Upload the invoice', 'POST /invoices', poId)) return ''
  const path = `${stamp(r.s.clock).slice(0, 7).replace('-', '/')}/${number}.pdf`
  const stored = r.write({ from: P, to: 'Azure Blob Storage', what: 'Store the invoice', app: 'purchasing-prc-api', system: 'azblob', product: 'Azure Blob Storage' }, (s) => {
    const next = putFile(s, 'blob:brightmartstore/invoices', path, `Invoice ${number} for ${poId}\n${lines.map((l) => `${l.qty} x ${l.sku} at ${(l.price ?? '').toString() || 'PO price'}`).join('\n')}\nTotal EUR ${m.amount.toFixed(2)}`, { owner: 'brightmart' })
    need(JSON.stringify(next.systems) !== JSON.stringify(s.systems), 'blob:brightmartstore/invoices does not accept the file')
    return { state: next, text: `brightmartstore/invoices/${path}` }
  })
  if (!stored) return ''
  r.emit('invoice.received', { poId, number, amount: m.amount, supplier: SUPPLIER, sku: lines[0]?.sku, qty: lines.reduce((n, l) => n + l.qty, 0) }, { source: 'purchasing-prc-api' })
  let doc = ''
  const posted = r.write({ from: 'purchasing-prc-api', to: 'SAP', what: 'Post the invoice with the three-way match (MIRO)', app: 'purchasing-prc-api', system: 'sap', product: 'SAP' }, (s) => {
    const next = deepClone(s)
    next.sap = fillSap(next.sap)
    next.sap.nextInvoice ??= 5105600100
    doc = String(next.sap.nextInvoice++)
    const raw = next.sap.pos[poId]
    // a blocked invoice is posted too (with payment block R): its quantity counts as invoiced
    raw.items = raw.items.map((it) => ({ ...it, invoiced: (Number(it.invoiced) || 0) + m.rows.filter((x) => x.item === it.item).reduce((n, x) => n + x.qty, 0) }))
    const inv = { doc, number, poId, vendor: po.vendor, supplier: SUPPLIER, lines: m.rows, net: m.net, amount: m.amount, variance: m.variance, status: m.status, block: m.reasons.length ? 'R' : null, reasons: m.reasons, t: next.clock, by: 'purchasing-prc-api', file: `invoices/${path}` }
    next.sap.invoices = Object.fromEntries([...Object.entries(next.sap.invoices ?? {}), [doc, inv]].slice(-KEEP_INVOICES))
    return { state: next, text: `Invoice document ${doc} (${number}, EUR ${m.amount.toFixed(2)}): ${m.status === 'POSTED' ? 'posted, free for payment' : `posted with payment block R: ${m.reasons.map((x) => BLOCK_REASONS[x]).join('; ')}`}` }
  })
  if (!posted) return ''
  r.out = { doc, status: m.status, reasons: m.reasons, rows: m.rows }
  if (m.status === 'POSTED') r.emit('invoice.matched', { poId, number, doc, amount: m.amount, supplier: SUPPLIER, sku: lines[0]?.sku, qty: lines.reduce((n, l) => n + l.qty, 0) }, { source: 'purchasing-prc-api' })
  else {
    r.emit('invoice.blocked', { poId, number, doc, amount: m.amount, reasons: m.reasons, variance: m.variance, supplier: SUPPLIER, sku: lines[0]?.sku, qty: lines.reduce((n, l) => n + l.qty, 0) }, { source: 'purchasing-prc-api' })
    r.write({ from: 'purchasing-prc-api', to: 'Mail server', what: 'Tell accounts payable about the blocked invoice', app: 'purchasing-prc-api', system: 'mail', product: 'Mail server' }, (s) => {
      const x = webSend(s, 'no-reply@brightmart.example', { to: ['ap-team@brightmart.example'], subject: `Invoice ${number} from ${SUPPLIER} blocked for payment`, text: `SAP invoice document ${doc} for purchase order ${poId}, EUR ${m.amount.toFixed(2)}, is blocked for payment (R): ${m.reasons.map((y) => BLOCK_REASONS[y]).join('; ')}. Release or reject it in Operations, Supplier invoices.` })
      need(x.result?.ok, x.result?.text ?? x.result?.error ?? 'The mail server refused the message')
      return { state: x.state, text: `Mail to ap-team@brightmart.example about ${doc}` }
    })
  }
  return m.status === 'POSTED' ? `Invoice ${number} matched and posted as ${doc}: free for payment.` : `Invoice ${number} posted as ${doc} and blocked for payment: ${m.reasons.map((x) => BLOCK_REASONS[x]).join('; ')}.`
}

// ---------- the operations ----------

export const INBOUND_OPERATIONS = [
  op('confirm-po', PORTAL, 'Confirm a purchase order', 'The supplier confirms what it will deliver (EDI 855): as ordered, with changed quantities, or not at all.', [f('poId', 'Purchase order', 'text', ''), f('lines', 'Quantities (article:quantity, ...)', 'text', ''), f('by', 'Confirmed by', 'text', '')], confirmBody),
  op('send-asn', PORTAL, 'Send a shipping notice', 'The supplier says what is on the truck (ASN, EDI 856): the articles and quantities of one delivery.', [f('poId', 'Purchase order', 'text', ''), f('lines', 'On the truck (article:quantity, ...)', 'text', ''), f('cartons', 'Cartons', 'number', ''), f('eta', 'Arrives on (empty: in two days)', 'date', '')], asnBody),
  op('supplier-invoice', PORTAL, 'Upload an invoice', 'The supplier invoices a purchase order. SAP matches it with the order and the goods receipts.', [f('poId', 'Purchase order', 'text', ''), f('number', 'Invoice number', 'text', 'NW-10442'), f('lines', 'Lines (article:quantity:price, ...)', 'text', ''), f('amount', 'Total amount (EUR)', 'number', '')], invoiceBody),
]
export const inboundOperationOf = (id) => INBOUND_OPERATIONS.find((x) => x.id === id) ?? null

// the functions the screens and the scripts call
export const confirmPo = (state, values) => inboundOperationOf('confirm-po').run(state, values)
export const sendAsn = (state, values) => inboundOperationOf('send-asn').run(state, values)
export const matchInvoice = (state, values) => inboundOperationOf('supplier-invoice').run(state, values)

// ---------- Finance: release or reject a blocked invoice (MRBR) ----------

function decide(state, doc, by, fn) {
  const inv = state?.sap?.invoices?.[doc]
  if (!inv) return { state, ok: false, message: `There is no invoice document ${doc}.` }
  if (inv.status !== 'BLOCKED') return { state, ok: false, message: `Invoice ${inv.number} is ${inv.status.toLowerCase()}, not blocked.` }
  const s = deepClone(state)
  const x = s.sap.invoices[doc]
  const who = String(by ?? '').trim() || 'Finance'
  const result = fn(s, x, who)
  if (!result.ok) return { state, ok: false, message: result.message }
  return { state: advance(result.events.filter((e) => EVENTS[e.type]).length ? publishAll(s, result.events.filter((e) => EVENTS[e.type])) : s, MINUTE), ok: true, message: result.message }
}

// The block is lifted and the invoice is due for payment (transaction MRBR, release manually)
export const releaseInvoice = (state, { doc, by, note = '' }) =>
  decide(state, doc, by, (s, x, who) => {
    Object.assign(x, { status: 'POSTED', block: null, released: { by: who, t: s.clock, note: String(note).slice(0, 200) } })
    return { ok: true, message: `Invoice ${x.number} (${doc}) released for payment by ${who}.`, events: [{ type: 'invoice.matched', source: 'purchasing-prc-api', payload: { poId: x.poId, number: x.number, doc, amount: x.amount, released: true, by: who, supplier: x.supplier, sku: x.lines[0]?.sku } }] }
  })

// The invoice is reversed (MR8M) and goes back to the supplier: its quantity is no longer invoiced
export const rejectInvoice = (state, { doc, by, reason = '' }) =>
  decide(state, doc, by, (s, x, who) => {
    const why = String(reason).trim().slice(0, 200)
    if (!why) return { ok: false, message: 'Give the reason for the supplier.' }
    const raw = s.sap.pos?.[x.poId]
    if (raw) raw.items = raw.items.map((it) => ({ ...it, invoiced: Math.max(0, (Number(it.invoiced) || 0) - x.lines.filter((l) => l.item === it.item).reduce((n, l) => n + l.qty, 0)) }))
    Object.assign(x, { status: 'REJECTED', block: null, rejected: { by: who, t: s.clock, reason: why } })
    if (s.mailServer) {
      const m = webSend(s, 'no-reply@brightmart.example', { to: ['ap-team@brightmart.example'], subject: `Invoice ${x.number} rejected`, text: `SAP invoice document ${doc} was reversed by ${who}: ${why}. ${x.supplier} is asked for a credit note or a corrected invoice.` })
      if (m.result?.ok) Object.assign(s, m.state)
    }
    return { ok: true, message: `Invoice ${x.number} (${doc}) rejected and reversed. ${x.supplier} gets it back: ${why}.`, events: [] }
  })

// ---------- views for the screens ----------

// The purchase orders with their lines, status and documents, newest first
export function purchaseOrderViews(state) {
  const invoices = invoicesOf(state)
  return Object.values(state?.sap?.pos ?? {})
    .map((po) => {
      const lines = poLines(state, po)
      return {
        id: po.ebeln,
        t: po.t,
        vendor: po.vendor,
        status: poStatus(state, po),
        confirmation: confirmationOf(state, po),
        lines,
        asns: po.asns ?? [],
        receipts: po.receipts ?? [],
        invoices: invoices.filter((x) => x.poId === po.ebeln),
        ordered: lines.reduce((n, l) => n + l.ordered, 0),
        due: lines.reduce((n, l) => n + l.due, 0),
        received: lines.reduce((n, l) => n + l.received, 0),
        open: lines.reduce((n, l) => n + l.open, 0),
        invoiced: lines.reduce((n, l) => n + l.invoiced, 0),
        value: round2(lines.reduce((n, l) => n + l.due * l.price, 0)),
      }
    })
    .sort((a, b) => (b.t ?? 0) - (a.t ?? 0))
}

// The inbound work of the warehouse: shipping notices still to arrive, the receipts and the pallets to put away
export function inboundWork(state) {
  const pos = purchaseOrderViews(state)
  const expected = pos
    .filter((po) => !['RECEIVED', 'REJECTED'].includes(po.status))
    .flatMap((po) => {
      // what is received counts against the oldest notice first
      const got = Object.fromEntries(po.lines.map((l) => [l.sku, l.received]))
      return po.asns.map((a) => {
        const lines = a.lines.map((l) => {
          const done = Math.min(l.qty, got[l.sku] ?? 0)
          got[l.sku] = Math.max(0, (got[l.sku] ?? 0) - l.qty)
          return { ...l, received: done, open: l.qty - done }
        })
        return { id: a.id, poId: po.id, eta: a.eta, cartons: a.cartons, t: a.t, lines, units: lines.reduce((n, l) => n + l.qty, 0), open: lines.reduce((n, l) => n + l.open, 0) }
      })
    })
    .filter((a) => a.open > 0)
  const receipts = pos.flatMap((po) => po.receipts.map((x) => ({ ...x, poId: po.id, key: `${po.id}-${x.doc}` }))).sort((a, b) => (b.t ?? 0) - (a.t ?? 0))
  const putaway = (state?.handheld?.putaway ?? []).filter((t) => !t.done)
  return { expected, receipts, putaway, pos }
}

// ---------- the nightly replenishment ----------

// What replenishment-nightly-job does once a night: a purchase order for every article at or below its reorder point
// with nothing on order. Returns { state, created: [message] }.
export function nightlyReplenish(state) {
  let s = state
  const created = []
  const failed = []
  for (const row of inventory(state).filter((x) => x.inSap && x.status !== 'ok' && x.onOrder === 0)) {
    const r = replenish(s, { sku: row.sku, qty: row.suggested })
    if (r.ok) s = r.state
    else failed.push({ sku: row.sku, message: r.message })
    created.push(r.message)
  }
  return { state: s, created, failed }
}

// replenishment-nightly-job runs nightlyReplenish by itself every practice night at 02:30 while it is Running in
// Sandbox (platform.js advance); stopping it in Runtime Manager stops the nightly purchase orders. What it ordered goes
// in its own log; each purchase order has its correlation id in the logs of the APIs it went through.
export const NIGHTLY_JOB = 'replenishment-nightly-job'
registerDailyJob({
  id: NIGHTLY_JOB,
  app: NIGHTLY_JOB,
  env: ENV,
  at: 2 * HOUR + 30 * MINUTE,
  run: (state) => {
    const { state: next, created, failed } = nightlyReplenish(state)
    const s = deepClone(next)
    const app = appNamed(s, NIGHTLY_JOB, ENV)
    const cid = `${hex(`${s.clock}:nightly`)}-n1g7-11f1`
    if (app) {
      const text = created.length ? `Nightly replenishment: ${created.join(' ')}` : 'Nightly replenishment: every article is above its reorder point or already on order.'
      const skus = failed.map((x) => x.sku).join(', ')
      app.logs = [...(app.logs ?? []), { t: s.clock, level: failed.length ? 'ERROR' : 'INFO', text: failed.length ? `event:${cid} ${text} Not ordered tonight: ${skus}; the next run orders them.` : text, logger: LOGGER, config: app.config, pod: replicaName(app) }].slice(-120)
    }
    // a batch run that could not order everything is an incident, as the job monitor raises it
    if (failed.length) {
      const y = (s.servicenow = fillServicenow(s.servicenow))
      const skus = failed.map((x) => x.sku).join(', ')
      // with ServiceNow down it is queued and created once it answers again (brightmart-events.js)
      fileOrQueue(s, { short_description: `${NIGHTLY_JOB}: ${failed.length} purchase order(s) not created on ${practiceDay(s.clock)} (${skus})`.slice(0, 160), description: `The nightly replenishment could not order ${skus}. ${[...new Set(failed.map((x) => x.message))].join(' ')} Fix the cause; the next nightly run orders what is still low.`, category: 'software', impact: '2', urgency: '2', assignment_group: groupId(y, 'Integration Support'), cmdb_ci: ciId(y, 'BRIGHTMART-MULE-SBX'), correlation_id: cid })
    }
    return s
  },
})
