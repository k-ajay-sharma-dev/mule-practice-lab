// The daily settlement of Brightmart's card payments, the way Finance closes every day. Each practice night Tidewater
// Pay, the payment provider, puts its settlement report for the day before on sftp.brightmart.lab (/in/settlement): one
// line per capture, refund and void of that day with the merchant reference (the order or the till receipt), the fee
// of each line and the payout to Brightmart's bank. The lines come from the provider's own journal
// (state.systemsOfRecord.psp.journal, written when the money moved: brightmart-events.js), so the report holds what the
// practice day really did. settlement-nightly-job (Sandbox) picks the file up at 04:00 while it is Running and its
// schedule is enabled in Runtime Manager, matches every line with the line items of the card clearing account 113100 in
// SAP FI (state.sap.clearing, written by the SAP postings of payment.captured and payment.refunded) and with the order
// systems, posts the fees and the payout in SAP, archives the file and lists the exceptions. A night it did not run
// (stopped, SAP or SFTP down) is caught up by the next run.
//
// Pure: every function takes the state and returns a new one. What the job keeps is state.settlement =
//   { days: { [day]: report }, audit: [entry] }
// report = { day, batch, file, status 'RECONCILED'|'FAILED', message, t, cid, lines, exceptions, psp: totals, sap: totals, agree }
// exception = { id, kind (KINDS), reason, type 'CAPTURE'|'REFUND', ref, psp, sap, doc, delta, status 'OPEN'|'EXPLAINED'|'CORRECTED'|'MATCHED', note, by, at, correction }
import { deepClone } from './clone.js'
import { advance, appNamed, DAY, HOUR, MINUTE, registerDailyJob, replicaName, stamp } from './platform.js'
import { fillSap } from './platform-sap.js'
import { moveFile, putFile } from './platform-systems.js'
import { ciId, fillServicenow, groupId } from './platform-servicenow.js'
import { fileOrQueue } from './brightmart-events.js'

const ENV = 'Sandbox'
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
export const SETTLEMENT_JOB = 'settlement-nightly-job'
export const SETTLEMENT_FLOW = 'settlement-reconcile-flow'
export const PROVIDER = 'Tidewater Pay'
export const SFTP_HOST = 'sftp.brightmart.lab'
export const IN_FOLDER = '/in/settlement'
export const ARCHIVE_FOLDER = '/archive/settlement'
const MERCHANT = 'BRIGHTMART-EU'
const CATCH_UP = 7 // days a run looks back for a report it has not settled
const KEEP = 30 // reports kept
const KEEP_AUDIT = 300

// The fees of the provider per capture: card not present (web shop, mobile app) and card present (the till).
// A refund costs nothing; the fee of the capture stays with the provider.
export const FEES = { online: { pct: 1.4, fixed: 0.25 }, store: { pct: 0.9, fixed: 0.05 } }
// The G/L accounts of company code 1000
export const ACCOUNTS = { clearing: '113100', bank: '113200', fees: '479100' }
export const KINDS = {
  PSP_NOT_SAP: 'In the settlement report, not in SAP',
  SAP_NOT_PSP: 'In SAP, not in the settlement report',
  AMOUNT: 'Amount differs',
  REFUND_NO_CAPTURE: 'Refund without a capture',
  DUPLICATE: 'Duplicate',
  NO_ORDER: 'No order or receipt with this reference',
}

const round2 = (x) => Math.round((Number(x) || 0) * 100) / 100
const near = (a, b) => Math.abs(round2(a) - round2(b)) < 0.005
const money = (n) => `EUR ${round2(n).toFixed(2)}`
const hex = (text) => {
  let h = 2166136261
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}
export const dayOf = (t) => stamp(t ?? 0).slice(0, 10)
const dayStart = (day) => (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${dayOf(0)}T00:00:00Z`))
export const batchOf = (day) => `TWB-${String(day).replace(/-/g, '')}`
const fileName = (day) => `tidewater-settlement-${day}.csv`
const keyOf = (x) => (x.type === 'CAPTURE' ? `C:${x.ref}` : `R:${x.refundId ?? `${x.ref}:${round2(Math.abs(x.amount))}`}`)

export const pspJournal = (state) => state?.systemsOfRecord?.psp?.journal ?? []
export const settlementDays = (state) => Object.values(state?.settlement?.days ?? {}).sort((a, b) => (a.day < b.day ? 1 : -1))
export const reportOf = (state, day) => state?.settlement?.days?.[day] ?? null
export const settlementAudit = (state) => [...(state?.settlement?.audit ?? [])].reverse()
export const openExceptions = (state) => settlementDays(state).flatMap((r) => r.exceptions.filter((x) => x.status === 'OPEN').map((x) => ({ ...x, day: r.day })))

export function feeOf(line) {
  if (line.type !== 'CAPTURE') return 0
  const f = line.channel === 'store' ? FEES.store : FEES.online
  return round2((line.amount * f.pct) / 100 + f.fixed)
}

// ---------- the provider: the report of a day ----------

const HEADER = 'merchant_id,settlement_date,batch_id,line_no,type,merchant_reference,payment_id,refund_id,channel,booked_at,gross,fee,net,currency'
export function reportText(state, day) {
  const batch = batchOf(day)
  const rows = pspJournal(state).filter((x) => x.day === day)
  let total = 0
  const lines = rows.map((x, i) => {
    const gross = x.type === 'REFUND' ? -x.amount : x.amount
    const fee = feeOf(x)
    const net = round2(gross - fee)
    total = round2(total + net)
    return [MERCHANT, day, batch, i + 1, x.type, x.ref ?? '', x.paymentId ?? '', x.refundId ?? '', x.channel ?? '', stamp(x.t), gross.toFixed(2), fee.toFixed(2), net.toFixed(2), 'EUR'].join(',')
  })
  return [`# ${PROVIDER} settlement report`, HEADER, ...lines, [MERCHANT, day, batch, '', 'PAYOUT', batch, '', '', '', `${dayOf(dayStart(day) + DAY)} 03:00:00`, '', '', total.toFixed(2), 'EUR'].join(',')].join('\n') + '\n'
}

export function parseReport(text) {
  const rows = String(text ?? '')
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.startsWith('#') && !l.startsWith('merchant_id'))
    .map((l) => l.split(','))
  const lines = rows
    .filter((c) => c[4] !== 'PAYOUT')
    .map((c) => ({ no: Number(c[3]), type: c[4], ref: c[5] || null, paymentId: c[6] || null, refundId: c[7] || null, channel: c[8] || null, booked: c[9], amount: Math.abs(Number(c[10])), fee: Number(c[11]), net: Number(c[12]) }))
  const payout = rows.find((c) => c[4] === 'PAYOUT')
  if (!payout) throw new Error('The file has no PAYOUT line: it is incomplete')
  if (lines.some((l) => !['CAPTURE', 'REFUND', 'VOID'].includes(l.type) || !Number.isFinite(l.net))) throw new Error('The file has a line that is not a capture, a refund or a void')
  const net = round2(lines.reduce((n, l) => n + l.net, 0))
  if (!near(net, Number(payout[12]))) throw new Error(`The payout ${payout[12]} is not the sum of the lines ${net.toFixed(2)}: the file is damaged`)
  return { batch: payout[2], day: payout[1], lines, payout: round2(Number(payout[12])) }
}

// Tidewater Pay puts the report of every finished day it has not sent yet on the SFTP server (at 03:00; in the lab it
// is put there when the job looks). The provider down or the server down: it sends it the next night.
function deliverReports(s) {
  const psp = s.systemsOfRecord?.psp
  if (!psp?.journalSince && psp?.journalSince !== 0) return s
  if (s.backends?.psp?.up === false) return s
  const server = s.systems?.servers?.[SFTP_HOST]
  if (!server || server.up === false) return s
  const today = dayOf(s.clock)
  const first = Math.max(dayStart(dayOf(psp.journalSince)), dayStart(today) - CATCH_UP * DAY)
  let next = s
  for (let t = first; t < dayStart(today); t += DAY) {
    const day = dayOf(t)
    if (next.systemsOfRecord.psp.reports?.[day]) continue
    const path = `${IN_FOLDER}/${fileName(day)}`
    next = putFile(next, SFTP_HOST, path, reportText(next, day), { owner: 'tidewater', who: 'tidewater' })
    const f = next.systems.servers[SFTP_HOST].files[path]
    if (f) f.t = Math.min(next.clock, dayStart(day) + DAY + 3 * HOUR)
    next.systemsOfRecord.psp.reports = { ...next.systemsOfRecord.psp.reports, [day]: { batch: batchOf(day), t: next.clock, file: path } }
  }
  return next
}

// ---------- SAP ----------

function sapDoc(y, fields) {
  y.docSeq ??= {}
  y.docSeq.fi ??= 100001000
  const number = String((y.docSeq.fi += 1)).padStart(10, '0')
  const doc = { number, kind: 'fi', ref: null, by: 'MULE_RFC', ...fields }
  y.docs ??= []
  y.docs.push(doc)
  if (y.docs.length > 300) y.docs.splice(0, y.docs.length - 300)
  return doc
}
const clearing = (y, item) => {
  y.clearing = [...(y.clearing ?? []), item].slice(-3000)
}
const sapDown = (s) => s.backends?.erp?.up === false
const SAP_DOWN = 'SAP S/4HANA (HRP) does not answer: RFC_COMMUNICATION_FAILURE'

// the revenue posting of an order (billing of the sales order) or of a till receipt
function revenueOf(s, ref) {
  const docs = s.sap?.docs ?? []
  const order = (s.shop?.orders ?? []).find((o) => o.orderId === ref)
  const so = order?.salesOrder ?? s.shop?.sales?.[ref]
  const d = so ? docs.find((x) => x.ref === so && x.billing) : docs.find((x) => x.matnr === ref && /POS sales/.test(x.type ?? ''))
  return d?.number ?? null
}
// an order the shop archived keeps its SAP sales order (state.shop.sales), so order management still knows it
const orderKind = (s, ref) => ((s.shop?.orders ?? []).some((o) => o.orderId === ref) || s.shop?.sales?.[ref] ? 'order' : (s.pos?.receipts ?? []).some((r) => r.id === ref) ? 'receipt' : null)

// ---------- matching ----------

function totals(report) {
  const sum = (list, f) => round2(list.reduce((n, x) => n + f(x), 0))
  const lines = report.lines.filter((l) => l.type !== 'VOID')
  const caps = lines.filter((l) => l.type === 'CAPTURE')
  const refs = lines.filter((l) => l.type === 'REFUND')
  report.psp = { lines: report.lines.length, captures: sum(caps, (l) => l.amount), refunds: sum(refs, (l) => l.amount), fees: sum(lines, (l) => l.fee), payout: report.payout }
  // what SAP has on the card clearing account for the report: the matched documents, the ones only SAP has, the corrections
  const extra = report.exceptions.filter((x) => x.sapOnly)
  report.sap = {
    captures: round2(sum(caps, (l) => l.sapAmount ?? 0) + sum(extra.filter((x) => x.type === 'CAPTURE'), (x) => x.sap)),
    refunds: round2(sum(refs, (l) => l.sapAmount ?? 0) + sum(extra.filter((x) => x.type === 'REFUND'), (x) => x.sap)),
    fees: report.posted?.fees ?? 0,
    payout: report.posted?.payout ?? 0,
    corrections: sum(report.exceptions.filter((x) => x.status === 'CORRECTED'), (x) => x.delta),
  }
  report.sap.open = round2(report.sap.captures - report.sap.refunds + report.sap.corrections - report.sap.fees - report.sap.payout)
  report.agree = Math.abs(report.sap.open) < 0.005 && !report.exceptions.some((x) => x.status === 'OPEN')
  const open = report.exceptions.filter((x) => x.status === 'OPEN').length
  if (report.status === 'RECONCILED') report.message = open ? `${open} exception(s) to clear.` : report.exceptions.length ? `${report.agree ? 'Agrees' : 'Does not agree'}: every exception is cleared.` : `All ${report.lines.length} lines match SAP.`
  return report
}

// the SAP documents of the clearing account already used by another report
function usedDocs(s, except) {
  const used = new Set()
  for (const r of Object.values(s.settlement?.days ?? {})) {
    if (r.day === except) continue
    for (const l of r.lines ?? []) if (l.sapDoc) used.add(l.sapDoc)
    for (const x of r.exceptions ?? []) if (x.doc) used.add(x.doc)
  }
  return used
}

// Matches the lines of the file of `day` with SAP and the order systems. Changes the draft `s`; returns the report.
function reconcile(s, day, parsed, cid, file) {
  const y = (s.sap = fillSap(s.sap))
  const items = (y.clearing ?? []).filter((x) => x.type === 'CAPTURE' || x.type === 'REFUND')
  const used = usedDocs(s, day)
  const earlierKeys = new Set(Object.values(s.settlement?.days ?? {}).filter((r) => r.day !== day && r.status === 'RECONCILED').flatMap((r) => r.lines.filter((l) => l.type !== 'VOID').map(keyOf)))
  const seen = new Set()
  const exceptions = []
  const ex = (fields) => {
    const x = { id: `${batchOf(day)}-${String(exceptions.length + 1).padStart(2, '0')}`, reason: KINDS[fields.kind], status: 'OPEN', psp: null, sap: null, doc: null, note: '', by: null, at: null, correction: null, ...fields }
    exceptions.push(x)
    return x
  }
  const sign = (type) => (type === 'CAPTURE' ? 1 : -1)
  const lines = parsed.lines.map((l) => {
    const line = { ...l, sapDoc: null, sapAmount: null, order: null, revenue: null, status: 'MATCHED' }
    if (l.type === 'VOID') return { ...line, status: 'NO MONEY' }
    line.order = orderKind(s, l.ref)
    if (l.type === 'CAPTURE') line.revenue = revenueOf(s, l.ref)
    const key = keyOf(l)
    if (seen.has(key) || earlierKeys.has(key)) {
      ex({ kind: 'DUPLICATE', type: l.type, ref: l.ref, line: l.no, psp: l.amount, delta: round2(sign(l.type) * l.amount), text: `${PROVIDER} reports ${l.type === 'CAPTURE' ? 'the capture' : `refund ${l.refundId}`} of ${l.ref} a second time` })
      return { ...line, status: 'DUPLICATE' }
    }
    seen.add(key)
    const docs = items.filter((x) => keyOf(x) === key && !used.has(x.doc)).sort((a, b) => a.t - b.t)
    if (!line.order) ex({ kind: 'NO_ORDER', type: l.type, ref: l.ref, line: l.no, psp: l.amount, delta: 0, text: `Neither order management nor the tills know ${l.ref}` })
    if (!docs.length) {
      ex({ kind: 'PSP_NOT_SAP', type: l.type, ref: l.ref, line: l.no, psp: l.amount, delta: round2(sign(l.type) * l.amount), text: `${l.type === 'CAPTURE' ? 'No incoming payment (DZ)' : `No outgoing payment (KZ) for ${l.refundId}`} of ${l.ref} on the card clearing account ${ACCOUNTS.clearing}` })
      return { ...line, status: 'PSP_NOT_SAP' }
    }
    const [doc, ...again] = docs
    used.add(doc.doc)
    Object.assign(line, { sapDoc: doc.doc, sapAmount: round2(doc.amount) })
    if (!near(doc.amount, l.amount)) {
      ex({ kind: 'AMOUNT', type: l.type, ref: l.ref, line: l.no, psp: l.amount, sap: round2(doc.amount), doc: doc.doc, delta: round2(sign(l.type) * (l.amount - doc.amount)), text: `${PROVIDER} ${money(l.amount)}, SAP document ${doc.doc} ${money(doc.amount)}` })
      line.status = 'AMOUNT'
    }
    for (const d of again) {
      used.add(d.doc)
      ex({ kind: 'DUPLICATE', type: l.type, ref: l.ref, line: l.no, sap: round2(d.amount), doc: d.doc, sapOnly: true, delta: round2(-sign(l.type) * d.amount), text: `SAP posted ${l.type === 'CAPTURE' ? 'the payment' : 'the refund'} of ${l.ref} twice: ${doc.doc} and ${d.doc}` })
    }
    return line
  })
  // what SAP posted on the day that no report of the provider has
  const journal = pspJournal(s)
  const known = new Set(journal.filter((x) => x.type !== 'VOID').map(keyOf))
  const since = s.systemsOfRecord?.psp?.journalSince ?? 0
  const from = dayStart(day)
  for (const it of items.filter((x) => x.t >= Math.max(from, since) && x.t < from + DAY && !used.has(x.doc))) {
    const key = keyOf(it)
    if (known.has(key)) {
      // posted late for a line of an earlier report: it closes that report's exception, or it is a second posting
      const earlier = Object.values(s.settlement?.days ?? {}).find((r) => r.day !== day && r.lines?.some((l) => l.type !== 'VOID' && keyOf(l) === key))
      if (!earlier) continue
      const open = earlier.exceptions.find((x) => x.kind === 'PSP_NOT_SAP' && x.status === 'OPEN' && earlier.lines.some((l) => l.no === x.line && keyOf(l) === key))
      used.add(it.doc)
      if (open) {
        lateMatch(earlier, open, it, 'settlement-nightly-job', s.clock)
        continue
      }
      ex({ kind: 'DUPLICATE', type: it.type, ref: it.ref, sap: round2(it.amount), doc: it.doc, sapOnly: true, delta: round2(-sign(it.type) * it.amount), text: `SAP document ${it.doc} posts ${it.ref} again: report ${earlier.batch} has it already` })
      continue
    }
    used.add(it.doc)
    const captured = journal.some((x) => x.type === 'CAPTURE' && x.ref === it.ref)
    const kind = it.type === 'REFUND' && !captured ? 'REFUND_NO_CAPTURE' : 'SAP_NOT_PSP'
    ex({ kind, type: it.type, ref: it.ref, sap: round2(it.amount), doc: it.doc, sapOnly: true, delta: round2(-sign(it.type) * it.amount), text: kind === 'REFUND_NO_CAPTURE' ? `SAP document ${it.doc} refunds ${money(it.amount)} on ${it.ref}, which ${PROVIDER} never captured: no money left the bank` : `SAP document ${it.doc} (${money(it.amount)} on ${it.ref}) is in no settlement report of ${PROVIDER}` })
  }
  return totals({ day, batch: parsed.batch || batchOf(day), file, status: 'RECONCILED', message: '', t: s.clock, cid, lines, exceptions, payout: parsed.payout, posted: null })
}

function lateMatch(report, x, item, by, t) {
  const line = report.lines.find((l) => l.no === x.line)
  if (line) Object.assign(line, { sapDoc: item.doc, sapAmount: round2(item.amount), status: near(item.amount, line.amount) ? 'MATCHED' : 'AMOUNT' })
  Object.assign(x, { status: 'MATCHED', doc: item.doc, sap: round2(item.amount), by, at: t, note: `SAP posted it later: document ${item.doc}` })
  totals(report)
}

// ---------- the run of the job ----------

const audit = (s, entry) => {
  s.settlement.audit = [...(s.settlement.audit ?? []), { t: s.clock, ...entry }].slice(-KEEP_AUDIT)
}
function keepReports(s) {
  const days = Object.keys(s.settlement.days).sort()
  for (const d of days.slice(0, Math.max(0, days.length - KEEP))) delete s.settlement.days[d]
}

// What settlement-nightly-job does once a night. Returns the new state.
export function runSettlement(state) {
  const app0 = appNamed(state, SETTLEMENT_JOB, ENV)
  if (app0?.schedules?.some((x) => x.flow === SETTLEMENT_FLOW && !x.enabled)) return state
  let s = deliverReports(state)
  s = deepClone(s)
  s.settlement ??= { days: {}, audit: [] }
  s.settlement.days ??= {}
  const cid = `${hex(`${s.clock}:settlement`)}-s3t1-11f1`
  const lines = []
  const say = (level, text) => lines.push({ level, text })
  const failed = []
  const server = s.systems?.servers?.[SFTP_HOST]
  if (!server || server.up === false) {
    say('ERROR', `SFTP:CONNECTIVITY Could not establish SFTP connection with host: '${SFTP_HOST}' at port: '22'. No settlement file read; the next run tries again.`)
    failed.push({ day: '-', message: `${SFTP_HOST} refused the connection` })
  } else {
    const waiting = Object.keys(server.files).filter((k) => k.startsWith(`${IN_FOLDER}/`) && k.endsWith('.csv')).sort()
    if (!waiting.length) say('INFO', `No settlement file in ${IN_FOLDER}.`)
    for (const path of waiting) {
      const day = /(\d{4}-\d{2}-\d{2})/.exec(path)?.[1]
      const file = path.split('/').pop()
      if (!day) continue
      if (reportOf(s, day)?.status === 'RECONCILED') {
        s = moveFile(s, SFTP_HOST, path, `${ARCHIVE_FOLDER}/${file}`)
        say('WARN', `${file}: day ${day} is reconciled already. Archived without posting again.`)
        continue
      }
      try {
        const parsed = parseReport(server.files[path].content)
        if (sapDown(s)) throw new Error(SAP_DOWN)
        const report = reconcile(s, day, parsed, cid, file)
        const y = s.sap
        const at = s.clock
        const fees = sapDoc(y, { t: at, type: 'PSP fees (SA)', amount: report.psp.fees, settlement: report.batch, text: `${PROVIDER} fees ${report.batch}: fees ${ACCOUNTS.fees} debit, card clearing ${ACCOUNTS.clearing} credit ${money(report.psp.fees)}` })
        const payout = sapDoc(y, { t: at, type: 'Payout to bank (SA)', amount: report.psp.payout, settlement: report.batch, text: `${PROVIDER} payout ${report.batch}: bank clearing ${ACCOUNTS.bank} debit, card clearing ${ACCOUNTS.clearing} credit ${money(report.psp.payout)}` })
        clearing(y, { doc: fees.number, type: 'FEE', ref: report.batch, amount: report.psp.fees, t: at })
        clearing(y, { doc: payout.number, type: 'PAYOUT', ref: report.batch, amount: report.psp.payout, t: at })
        report.posted = { fees: report.psp.fees, payout: report.psp.payout, feeDoc: fees.number, payoutDoc: payout.number }
        totals(report)
        s.settlement.days[day] = report
        s = moveFile(s, SFTP_HOST, path, `${ARCHIVE_FOLDER}/${file}`)
        audit(s, { day, action: 'RECONCILED', by: SETTLEMENT_JOB, cid, text: `${report.batch}: ${report.lines.length} line(s), captures ${money(report.psp.captures)}, refunds ${money(report.psp.refunds)}, fees ${money(report.psp.fees)} (${fees.number}), payout ${money(report.psp.payout)} (${payout.number}), ${report.exceptions.length} exception(s)` })
        say(report.exceptions.length ? 'WARN' : 'INFO', `${file} ${report.batch}: ${report.lines.length} line(s) matched with SAP FI. Captures ${money(report.psp.captures)}, refunds ${money(report.psp.refunds)}, fees ${money(report.psp.fees)} posted as ${fees.number}, payout ${money(report.psp.payout)} posted as ${payout.number}. ${report.exceptions.length ? `${report.exceptions.length} exception(s): ${report.exceptions.map((x) => `${x.kind} ${x.ref}`).join(', ')}` : 'No exceptions.'}`)
      } catch (e) {
        const before = reportOf(s, day)
        s.settlement.days[day] = { ...(before ?? { day, batch: batchOf(day), lines: [], exceptions: [], psp: null, sap: null, agree: false }), file, status: 'FAILED', message: e.message, t: s.clock, cid }
        audit(s, { day, action: 'FAILED', by: SETTLEMENT_JOB, cid, text: `${file}: ${e.message}` })
        failed.push({ day, message: e.message })
        say('ERROR', `${file}: not reconciled. ${e.message}. Nothing was posted; the file stays in ${IN_FOLDER} for the next run.`)
      }
    }
  }
  keepReports(s)
  const app = appNamed(s, SETTLEMENT_JOB, ENV)
  if (app) app.logs = [...(app.logs ?? []), ...lines.map((l) => ({ t: s.clock, level: l.level, text: `event:${cid} ${l.text}`, logger: LOGGER, config: app.config, pod: replicaName(app) }))].slice(-120)
  // a run that could not settle is an incident, as the job monitor raises it
  if (failed.length) {
    const y = (s.servicenow = fillServicenow(s.servicenow))
    const days = failed.map((x) => x.day).join(', ')
    fileOrQueue(s, { short_description: `${SETTLEMENT_JOB}: settlement not reconciled (${days})`.slice(0, 160), description: `The nightly settlement of ${PROVIDER} could not be reconciled with SAP FI. ${[...new Set(failed.map((x) => x.message))].join(' ')} Fix the cause; the next nightly run settles the days still open.`, category: 'software', impact: '2', urgency: '2', assignment_group: groupId(y, 'Integration Support'), cmdb_ci: ciId(y, 'BRIGHTMART-MULE-SBX'), correlation_id: cid })
  }
  return s
}

// settlement-nightly-job runs at 04:00 every practice night while it is Running in Sandbox (platform.js advance)
registerDailyJob({ id: SETTLEMENT_JOB, app: SETTLEMENT_JOB, env: ENV, at: 4 * HOUR, run: runSettlement })

// ---------- Finance: clearing the exceptions ----------

function onException(state, { day, id, by }, fn) {
  const r = reportOf(state, day)
  const x = r?.exceptions.find((e) => e.id === id)
  if (!x) return { state, ok: false, message: `There is no exception ${id} on ${day}.` }
  if (x.status !== 'OPEN') return { state, ok: false, message: `Exception ${id} is ${x.status.toLowerCase()} already.` }
  const who = String(by ?? '').trim()
  if (!who) return { state, ok: false, message: 'Sign in first.' }
  const s = deepClone(state)
  const report = s.settlement.days[day]
  const result = fn(s, report, report.exceptions.find((e) => e.id === id), who)
  if (!result.ok) return { state, ok: false, message: result.message }
  totals(report)
  audit(s, { day, id, action: result.action, by: who, text: result.message })
  return { state: advance(s, MINUTE), ok: true, message: result.message }
}

// Explained: the difference is known and needs no posting (a timing difference, agreed with the provider). A note is needed.
export const explainException = (state, { day, id, by, note }) =>
  onException(state, { day, id, by }, (s, report, x, who) => {
    const why = String(note ?? '').trim().slice(0, 300)
    if (!why) return { ok: false, message: 'Write why the difference needs no posting.' }
    Object.assign(x, { status: 'EXPLAINED', note: why, by: who, at: s.clock })
    return { ok: true, action: 'EXPLAINED', message: `${x.id} explained by ${who}: ${why}` }
  })

// Corrected: a manual FI document (FB50) on the card clearing account brings SAP in line with the provider's report.
export const correctException = (state, { day, id, by, note }) =>
  onException(state, { day, id, by }, (s, report, x, who) => {
    if (!x.delta) return { ok: false, message: `${x.reason}: there is nothing to post in SAP. Explain it instead.` }
    if (sapDown(s)) return { ok: false, message: `${SAP_DOWN}. Nothing was posted.` }
    const why = String(note ?? '').trim().slice(0, 300) || x.reason
    const y = (s.sap = fillSap(s.sap))
    const side = x.delta > 0 ? 'debit' : 'credit'
    const doc = sapDoc(y, { t: s.clock, by: who.toUpperCase().slice(0, 12), type: 'Correction (SA)', amount: Math.abs(x.delta), correctionOf: x.id, text: `Settlement correction ${x.id} (${x.reason}) for ${x.ref ?? report.batch}: card clearing ${ACCOUNTS.clearing} ${side} ${money(Math.abs(x.delta))}, customer 4711 ${side === 'debit' ? 'credit' : 'debit'}. ${why}` })
    clearing(y, { doc: doc.number, type: 'CORRECTION', ref: x.ref, amount: x.delta, t: s.clock })
    Object.assign(x, { status: 'CORRECTED', note: why, by: who, at: s.clock, correction: doc.number })
    return { ok: true, action: 'CORRECTED', message: `${x.id} corrected by ${who}: SAP document ${doc.number}, card clearing ${ACCOUNTS.clearing} ${side} ${money(Math.abs(x.delta))}.` }
  })

// Match again: the open "not in SAP" lines of a day are looked up in SAP once more (the posting came in late).
export function rematchDay(state, { day, by }) {
  const r = reportOf(state, day)
  if (r?.status !== 'RECONCILED') return { state, ok: false, message: `${day} is not reconciled yet.` }
  if (sapDown(state)) return { state, ok: false, message: `${SAP_DOWN}. Try again when SAP answers.` }
  const s = deepClone(state)
  const report = s.settlement.days[day]
  const used = usedDocs(s, day)
  for (const l of report.lines) if (l.sapDoc) used.add(l.sapDoc)
  for (const x of report.exceptions) if (x.doc) used.add(x.doc)
  const items = (s.sap?.clearing ?? []).filter((x) => (x.type === 'CAPTURE' || x.type === 'REFUND') && !used.has(x.doc))
  const found = []
  for (const x of report.exceptions.filter((e) => e.kind === 'PSP_NOT_SAP' && e.status === 'OPEN')) {
    const line = report.lines.find((l) => l.no === x.line)
    const it = line && items.find((i) => keyOf(i) === keyOf(line) && !used.has(i.doc))
    if (!it) continue
    used.add(it.doc)
    lateMatch(report, x, it, String(by ?? 'Finance'), s.clock)
    found.push(`${x.ref} (${it.doc})`)
  }
  const message = found.length ? `Matched again: ${found.join(', ')}.` : 'Nothing new in SAP for the open lines.'
  audit(s, { day, action: 'REMATCHED', by: String(by ?? 'Finance'), text: message })
  return { state: advance(s, MINUTE), ok: true, message }
}
