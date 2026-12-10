// Customer service cases of Brightmart: the service console of the Operations portal (modules/cases.jsx) works on these.
// A case is what a customer asks about (a late parcel, a damaged item, a refund that did not come, a declined card),
// with its conversation, internal notes, owner, priority, SLA milestones, escalation and resolution.
//
// How it follows real service desks (Salesforce Service Cloud, Zendesk): a case has an entitlement with two milestones,
// First response and Resolution, whose targets come from the priority; customers of the Gold and Platinum tiers have the
// Premium entitlement (half the time). First response keeps running whatever the status (Zendesk's first reply time does
// not pause on Pending); the Resolution clock stops while the case waits on the customer and runs again when the customer
// answers. A milestone is At risk in its last quarter and Breached past its target. Replies are sent as real mail from
// the service mailbox of the practice mail server (Roundcube submission on 587), escalation opens a real ServiceNow
// incident, refunds are the refund of the payment provider (brightmart-sor.js).
//
// Source of truth: state.serviceCases. The Case object of the Salesforce Sandbox org (written by the events fan-out for
// returns) has no owner, thread or milestones, so it cannot hold a service case; every case is mirrored to a Salesforce
// Case record (Subject, Status, Origin, Reason, Priority, AccountId, Description) the way brightmart-events.js writes its
// Cases, and the closed return Cases of Salesforce are taken in as closed cases. Nothing else of the lab is changed.
//
// State: state.serviceCases = { seq, cases: [case], seeded }
//   case = { id, subject, description, category, channel, priority, status, owner: { user, name } | null, customerId,
//            orderId, createdAt, updatedAt, firstResponseAt, resolvedAt, closedAt, waitingSince, pausedMs,
//            resolution: { reason, note } | null, escalation: { incident, reason, at, by } | null,
//            sf: { id, number } | null, source: 'Service console' | 'Salesforce',
//            messages: [{ id, t, dir: 'in' | 'out' | 'note', author, channel, subject, text, delivery, messageId, error }],
//            history: [{ t, by, text }] }
// Every action is pure: (state, ...) -> { state, ok, message }; a refused action returns the state it was given.
import { deepClone } from './clone.js'
import { HOUR, MINUTE } from './platform.js'
import { BRIGHTMART_CUSTOMERS, ensureOrgs, iso } from './platform-salesforce.js'
import { newIncident } from './platform-servicenow.js'
import { addMailAccount, webSend } from './platform-mailserver.js'
import { eventsFor } from './brightmart-events.js'
import { members, money, omsOrders, payments, refund } from './brightmart-sor.js'

const ENV = 'Sandbox'
export const SERVICE_MAILBOX = 'service@brightmart.example'
const SERVICE_NAME = 'Brightmart Customer Service'
const SERVICE_PASSWORD = 'Service-Desk-2611' // lab-made, like the other practice mailboxes
const KEEP = 300

export const STATUSES = ['New', 'Open', 'Waiting on customer', 'Escalated', 'Resolved', 'Closed']
export const OPEN_STATUSES = ['New', 'Open', 'Waiting on customer', 'Escalated']
export const PRIORITIES = ['Urgent', 'High', 'Normal', 'Low']
export const CATEGORIES = ['Late delivery', 'Damaged item', 'Refund missing', 'Payment declined', 'Return', 'Order change', 'Account', 'Other']
export const CHANNELS = ['Email', 'Web', 'Phone', 'Chat', 'Store']
export const CLOSE_REASONS = ['Resolved: refund issued', 'Resolved: replacement sent', 'Resolved: information given', 'Resolved: order delivered', 'Duplicate case', 'No answer from the customer', 'Not a Brightmart issue']
export const ESCALATION_REASONS = ['System fault (an integration or API)', 'Payment provider problem', 'Carrier lost the parcel', 'Complaint for a team leader', 'Fraud suspicion']

// the entitlement process: targets per priority, in ms
export const POLICY = {
  Urgent: { response: 1 * HOUR, resolution: 8 * HOUR },
  High: { response: 2 * HOUR, resolution: 24 * HOUR },
  Normal: { response: 8 * HOUR, resolution: 48 * HOUR },
  Low: { response: 24 * HOUR, resolution: 72 * HOUR },
}
const PREMIUM_TIERS = ['Gold', 'Platinum']
const AT_RISK = 0.25

const isOpen = (c) => OPEN_STATUSES.includes(c?.status)
const pad = (n, w) => String(n).padStart(w, '0')
const now = (s) => s.clock ?? 0
const cents = (n) => Math.round(n * 100) / 100
export const isActive = isOpen

// ---------- reading ----------

const bookOf = (state) => state?.serviceCases ?? { seq: 1000, cases: [] }
export const allCases = (state) => bookOf(state).cases ?? []
export const caseOf = (state, id) => allCases(state).find((c) => c.id === id || c.sf?.number === id) ?? null

const sfOrg = (state) => state?.salesforce?.orgs?.[ENV] ?? null
const accountOf = (state, customerId) => sfOrg(state)?.records?.Account?.find((a) => a.Brightmart_Customer_Id__c === customerId) ?? null

// The customer as the service agent sees it: Salesforce account and contact, loyalty membership, orders, events.
export function customer360(state, customerId) {
  const id = customerId || 'C-7'
  const org = sfOrg(state)
  const account = accountOf(state, id)
  const contact = account ? (org.records.Contact ?? []).find((c) => c.AccountId === account.Id) ?? null : null
  const seed = BRIGHTMART_CUSTOMERS.find((c) => c[1] === id)
  const member = safe(() => members(state), []).find((m) => m.id === id || (contact?.Email && String(m.email).toLowerCase() === String(contact.Email).toLowerCase())) ?? null
  const orders = safe(() => omsOrders(state), []).filter((o) => (o.customerId ?? 'C-7') === id)
  const tier = member?.tier ?? account?.Loyalty_Tier__c ?? seed?.[2] ?? null
  return {
    id,
    name: account?.Name ?? seed?.[0] ?? member?.name ?? id,
    email: contact?.Email ?? seed?.[5] ?? member?.email ?? null,
    phone: contact?.Phone ?? account?.Phone ?? null,
    city: account?.BillingCity ?? seed?.[3] ?? null,
    country: account?.BillingCountry ?? seed?.[4] ?? null,
    tier,
    premium: PREMIUM_TIERS.includes(tier),
    member,
    account,
    contact,
    orders,
    spent: cents(orders.filter((o) => o.status !== 'CANCELLED').reduce((n, o) => n + (Number(o.total) || 0), 0)),
    events: safe(() => eventsFor(state, { customerId: id }), []).slice(0, 25),
    cases: allCases(state).filter((c) => c.customerId === id),
  }
}
function safe(fn, fallback) {
  try {
    return fn()
  } catch {
    return fallback
  }
}

export const entitlementOf = (state, c) => (customer360(state, c.customerId).premium ? 'Premium support' : 'Standard support')
const targetsOf = (state, c) => {
  const p = POLICY[c.priority] ?? POLICY.Normal
  const f = entitlementOf(state, c) === 'Premium support' ? 0.5 : 1
  return { response: p.response * f, resolution: p.resolution * f }
}

// One milestone: { name, target (ms), due (clock), status: On track | At risk | Breached | Met | Missed | Paused, left (ms) }
function milestone(name, total, start, done, used, paused) {
  const due = start + total
  if (done !== null && done !== undefined) {
    const late = used(done) > total
    return { name, target: total, due, status: late ? 'Missed' : 'Met', left: 0, doneAt: done }
  }
  const left = total - used()
  if (left < 0) return { name, target: total, due, status: 'Breached', left }
  if (paused) return { name, target: total, due, status: 'Paused', left }
  return { name, target: total, due, status: left < total * AT_RISK ? 'At risk' : 'On track', left }
}

// The SLA of a case now: { entitlement, milestones: [first response, resolution], status, left }
export function slaOf(state, c) {
  const t = now(state)
  const targets = targetsOf(state, c)
  const pausedTo = (to) => (c.pausedMs ?? 0) + (c.waitingSince !== null && c.waitingSince !== undefined ? Math.max(0, to - c.waitingSince) : 0)
  const response = milestone('First response', targets.response, c.createdAt, c.firstResponseAt, (to = t) => to - c.createdAt, false)
  const doneAt = c.resolvedAt ?? c.closedAt ?? null
  const resolution = milestone('Resolution', targets.resolution, c.createdAt, doneAt, (to = t) => to - c.createdAt - pausedTo(to), c.status === 'Waiting on customer')
  const list = [response, resolution]
  const rank = ['Breached', 'At risk', 'On track', 'Paused', 'Missed', 'Met']
  const open = list.filter((m) => !['Met', 'Missed'].includes(m.status))
  const status = open.length ? rank.find((r) => open.some((m) => m.status === r)) : list.some((m) => m.status === 'Missed') ? 'Missed' : 'Met'
  const running = open.filter((m) => m.status !== 'Paused')
  const left = running.length ? Math.min(...running.map((m) => m.left)) : null
  return { entitlement: entitlementOf(state, c), milestones: list, status, left }
}
export const breaching = (state, c) => isOpen(c) && ['Breached', 'At risk'].includes(slaOf(state, c).status)

// "1 h 20 min", "-35 min"
export function duration(ms) {
  if (ms === null || ms === undefined) return '-'
  const sign = ms < 0 ? '-' : ''
  const m = Math.round(Math.abs(ms) / MINUTE)
  const d = Math.floor(m / 1440)
  const h = Math.floor((m % 1440) / 60)
  const min = m % 60
  return sign + [d && `${d} d`, h && `${h} h`, (min || (!d && !h)) && `${min} min`].filter(Boolean).join(' ')
}

// ---------- templates (macros) ----------

const first = (name) => String(name ?? '').split(/\s+/)[0] || 'there'
const STATUS_WORDS = { CONFIRMED: 'confirmed and waiting for the warehouse', PICKING: 'being picked in our warehouse', IN_TRANSIT: 'with the carrier', READY: 'ready for pickup', DELIVERED: 'delivered', CANCELLED: 'cancelled', RETURNED: 'returned' }

// then: the status the case gets when the reply is sent
export const TEMPLATES = [
  { id: 'ack', name: 'Acknowledge the case', then: 'Open', subject: 'We are on it: {subject}', text: 'Hello {first},\n\nthank you for contacting Brightmart. Your case number is {number}. I am looking into it now and will come back to you by {due}.\n\nKind regards,\n{agent}\nBrightmart Customer Service' },
  { id: 'where', name: 'Where is my order', then: 'Waiting on customer', subject: 'Your order {orderId}', text: 'Hello {first},\n\nyour order {orderId} is {orderStatus}. Tracking number: {trackingId}. Most parcels arrive within 1 to 2 working days of leaving our warehouse.\n\nIf it has not arrived by the end of tomorrow, just reply to this mail and we will send a replacement.\n\nKind regards,\n{agent}\nBrightmart Customer Service' },
  { id: 'photos', name: 'Ask for photos of the damage', then: 'Waiting on customer', subject: 'Photos of the damaged item, case {number}', text: 'Hello {first},\n\nI am sorry the item of order {orderId} arrived damaged. Could you reply with a photo of the item and of the box? As soon as we have them we send a replacement or refund you, whichever you prefer.\n\nKind regards,\n{agent}\nBrightmart Customer Service' },
  { id: 'refund', name: 'Refund confirmed', then: 'Waiting on customer', subject: 'Your refund for order {orderId}', text: 'Hello {first},\n\nwe have refunded {refunded} for order {orderId} to the card you paid with. Banks take 3 to 5 working days to show it on your statement.\n\nKind regards,\n{agent}\nBrightmart Customer Service' },
  { id: 'declined', name: 'Payment declined', then: 'Waiting on customer', subject: 'Your payment at Brightmart', text: 'Hello {first},\n\nyour card payment was declined by the card issuer, so no money was taken and no order was made. Please check the card details or try another card. Your bank can tell you why it declined the payment.\n\nKind regards,\n{agent}\nBrightmart Customer Service' },
  { id: 'close', name: 'Closing the case', then: 'Resolved', subject: 'Case {number} is solved', text: 'Hello {first},\n\nI am glad we could help. I am closing case {number} now. If anything is still not right, just reply to this mail and the case opens again.\n\nKind regards,\n{agent}\nBrightmart Customer Service' },
]
export const templateOf = (id) => TEMPLATES.find((x) => x.id === id) ?? null

// The template filled in for a case: { subject, text, then }
export function fillTemplate(state, c, templateId, agent) {
  const tpl = templateOf(templateId)
  if (!tpl) return { subject: `Re: ${c.subject}`, text: '', then: 'Waiting on customer' }
  const who = customer360(state, c.customerId)
  const order = c.orderId ? omsOrders(state).find((o) => o.orderId === c.orderId) : null
  const pay = c.orderId ? safe(() => payments(state), []).find((p) => p.orderId === c.orderId) : null
  const sla = slaOf(state, c)
  const values = {
    first: first(who.name),
    name: who.name,
    number: c.sf?.number ? `${c.id} (${c.sf.number})` : c.id,
    subject: c.subject,
    orderId: c.orderId ?? '-',
    orderStatus: order ? (STATUS_WORDS[order.status] ?? order.status.toLowerCase()) : '-',
    trackingId: order?.trackingId ?? '-',
    refunded: pay ? money(pay.refunded) : '-',
    agent: agent?.name ?? SERVICE_NAME,
    due: sla.milestones[1].status === 'Met' ? 'today' : 'the end of the next working day',
  }
  const fill = (text) => text.replace(/\{(\w+)\}/g, (m, k) => values[k] ?? m)
  return { subject: fill(tpl.subject), text: fill(tpl.text), then: tpl.then }
}

// ---------- writing ----------

class Refused extends Error {}
const need = (ok, message) => {
  if (!ok) throw new Refused(message)
}
const byName = (by) => by?.name ?? by?.user ?? 'System'

// fn(s, c) changes the draft and returns the message; the case is mirrored to Salesforce afterwards
function change(state, id, by, fn) {
  try {
    let s = deepClone(state)
    s.serviceCases ??= { seq: 1000, cases: [] }
    const c = id ? caseOf(s, id) : null
    need(!id || c, `There is no case ${id}.`)
    const out = fn(s, c)
    if (out?.state) s = out.state
    const changed = out?.case ?? caseOf(s, c?.id)
    if (changed) {
      changed.updatedAt = now(s)
      mirror(s, changed)
    }
    return { state: s, ok: out?.ok ?? true, message: out?.message ?? out, case: changed }
  } catch (e) {
    if (!(e instanceof Refused)) throw e
    return { state, ok: false, message: e.message }
  }
}
const log = (s, c, by, text) => {
  c.history = [...(c.history ?? []), { t: now(s), by: byName(by), text }].slice(-80)
}
// moves the status, with the pause of the resolution clock
function setStatus(s, c, status, by) {
  if (c.status === status) return
  const t = now(s)
  if (c.status === 'Waiting on customer' && c.waitingSince !== null && c.waitingSince !== undefined) {
    c.pausedMs = (c.pausedMs ?? 0) + Math.max(0, t - c.waitingSince)
    c.waitingSince = null
  }
  if (status === 'Waiting on customer') c.waitingSince = t
  if (status === 'Resolved') c.resolvedAt = t
  if (status === 'Closed') c.closedAt = t
  if (OPEN_STATUSES.includes(status)) Object.assign(c, { resolvedAt: null, closedAt: null })
  log(s, c, by, `Status ${c.status} -> ${status}`)
  c.status = status
}
const mustBeOpen = (c) => need(c.status !== 'Closed', `Case ${c.id} is closed. A closed case does not change: open a follow-up case.`)

// Opens a case. values: { subject, description, customerId, orderId?, category, channel, priority, owner? }
export function openCase(state, values = {}, by) {
  return change(state, null, by, (s) => {
    const subject = String(values.subject ?? '').trim()
    need(subject, 'Give the case a subject.')
    need(!values.orderId || omsOrders(s).some((o) => o.orderId === values.orderId), `There is no order ${values.orderId}.`)
    const c = newCase(s, { ...values, subject }, by)
    return { case: c, message: `Case ${c.id} is open.` }
  })
}
function newCase(s, values, by, at = now(s)) {
  const book = s.serviceCases
  book.seq = (book.seq ?? 1000) + 1
  const priority = PRIORITIES.includes(values.priority) ? values.priority : 'Normal'
  const c = {
    id: `CS-${book.seq}`,
    subject: values.subject.slice(0, 255),
    description: String(values.description ?? '').trim(),
    category: CATEGORIES.includes(values.category) ? values.category : 'Other',
    channel: CHANNELS.includes(values.channel) ? values.channel : 'Email',
    priority,
    status: values.status ?? 'New',
    owner: values.owner ?? null,
    customerId: values.customerId || 'C-7',
    orderId: values.orderId || null,
    createdAt: at,
    updatedAt: at,
    firstResponseAt: null,
    resolvedAt: null,
    closedAt: null,
    waitingSince: null,
    pausedMs: 0,
    resolution: null,
    escalation: null,
    sf: null,
    source: values.source ?? 'Service console',
    messages: [],
    history: [{ t: at, by: byName(by), text: `Case opened from ${values.channel ?? 'Email'}, priority ${priority}` }],
  }
  if (c.description) c.messages.push({ id: 'm1', t: at, dir: 'in', author: customer360(s, c.customerId).name, channel: c.channel, subject: c.subject, text: c.description, delivery: 'received' })
  book.cases = [...(book.cases ?? []), c].slice(-KEEP)
  return c
}

// The mailbox of customer service, made once on the practice mail server the way postfixadmin makes one
function withMailbox(s) {
  if (!s.mailServer || s.mailServer.accounts?.[SERVICE_MAILBOX]) return s
  return addMailAccount(s, SERVICE_MAILBOX, SERVICE_NAME, SERVICE_PASSWORD)
}

// Sends a reply to the customer. reply: { subject?, text, then?: status after sending }
// The mail goes through the practice mail server from service@brightmart.example; when the server refuses it, the reply
// is kept on the case as not delivered and the first response is not met.
export function replyToCase(state, id, reply = {}, by) {
  return change(state, id, by, (s0, c0) => {
    mustBeOpen(c0)
    const text = String(reply.text ?? '').trim()
    need(text, 'Write the reply first.')
    const who = customer360(s0, c0.customerId)
    need(who.email, `${who.name} has no e-mail address in Salesforce, so the reply cannot be sent. Call the customer and log it as a note.`)
    const subject = `${String(reply.subject ?? '').trim() || `Re: ${c0.subject}`} [${c0.id}]`
    let s = withMailbox(s0)
    let sent = { ok: false, error: 'There is no mail server in the practice environment' }
    if (s.mailServer) {
      const r = webSend(s, SERVICE_MAILBOX, { to: [who.email], subject, text })
      sent = r.result ?? sent
      if (sent.ok) s = r.state
    }
    const c = caseOf(s, c0.id)
    const t = now(s)
    c.messages = [...c.messages, { id: `m${c.messages.length + 1}`, t, dir: 'out', author: byName(by), channel: 'Email', subject, text, to: who.email, delivery: sent.ok ? 'sent' : 'failed', messageId: sent.messageId ?? null, error: sent.ok ? null : (sent.text ?? sent.error ?? 'refused') }]
    if (!sent.ok) {
      // kept on the case as not delivered, so the agent sees it and can send it again
      log(s, c, by, `Reply to ${who.email} not delivered: ${sent.text ?? sent.error ?? 'refused'}`)
      return { state: s, case: c, ok: false, message: `The mail server did not send the reply (${sent.text ?? sent.error ?? 'refused'}). It is kept on the case as not delivered; see Mail server in the console.` }
    }
    if (c.firstResponseAt === null || c.firstResponseAt === undefined) c.firstResponseAt = t
    if (!c.owner && by?.user) {
      c.owner = { user: by.user, name: byName(by) }
      log(s, c, by, `Assigned to ${byName(by)} (replied first)`)
    }
    log(s, c, by, `Reply sent to ${who.email}${sent.messageId ? `, message ID ${sent.messageId}` : ''}`)
    const then = STATUSES.includes(reply.then) ? reply.then : 'Waiting on customer'
    if (c.status === 'Escalated' && then !== 'Resolved') {
      // an escalated case stays escalated until the incident is solved
    } else if (then === 'Resolved') {
      c.resolution ??= { reason: 'Resolved: information given', note: 'Solved with the reply to the customer.' }
      setStatus(s, c, 'Resolved', by)
    } else setStatus(s, c, then, by)
    return { state: s, case: c, message: `Reply sent to ${who.email}. The case is ${c.status.toLowerCase()}.` }
  })
}

// The customer writes back (the practice stands in for the customer): a waiting or resolved case opens again.
export function customerReplied(state, id, text, by = { name: 'Customer' }) {
  return change(state, id, by, (s, c) => {
    mustBeOpen(c)
    const body = String(text ?? '').trim()
    need(body, 'Write what the customer says.')
    const who = customer360(s, c.customerId)
    c.messages = [...c.messages, { id: `m${c.messages.length + 1}`, t: now(s), dir: 'in', author: who.name, channel: c.channel === 'Phone' ? 'Phone' : 'Email', subject: `Re: ${c.subject} [${c.id}]`, text: body, delivery: 'received' }]
    if (c.status === 'Waiting on customer' || c.status === 'Resolved') setStatus(s, c, 'Open', { name: who.name })
    return `${who.name} answered. The case is ${c.status.toLowerCase()}.`
  })
}

export const addCaseNote = (state, id, text, by) =>
  change(state, id, by, (s, c) => {
    const body = String(text ?? '').trim()
    need(body, 'Write the note first.')
    c.messages = [...c.messages, { id: `m${c.messages.length + 1}`, t: now(s), dir: 'note', author: byName(by), text: body }]
    return 'Internal note added. The customer does not see it.'
  })

// owner: { user, name } or null for the queue
export const assignCase = (state, id, owner, by) =>
  change(state, id, by, (s, c) => {
    mustBeOpen(c)
    need((c.owner?.user ?? null) !== (owner?.user ?? null), owner ? `${owner.name} owns the case already.` : 'The case is in the queue already.')
    c.owner = owner ? { user: owner.user, name: owner.name } : null
    log(s, c, by, owner ? `Assigned to ${owner.name}` : 'Put back in the Customer service queue')
    if (owner && c.status === 'New') setStatus(s, c, 'Open', by)
    return owner ? `Case ${c.id} is assigned to ${owner.name}.` : `Case ${c.id} is back in the queue.`
  })

export const setCasePriority = (state, id, priority, by) =>
  change(state, id, by, (s, c) => {
    mustBeOpen(c)
    need(PRIORITIES.includes(priority), `${priority} is not a priority.`)
    need(c.priority !== priority, `The priority is ${priority} already.`)
    log(s, c, by, `Priority ${c.priority} -> ${priority}`)
    c.priority = priority
    return `Priority is ${priority}. The SLA targets follow it.`
  })

// Escalation: a ServiceNow incident for the team behind the problem, the case stays escalated until it is solved.
export const escalateCase = (state, id, { reason, note } = {}, by) =>
  change(state, id, by, (s0, c0) => {
    mustBeOpen(c0)
    need(c0.status !== 'Escalated', `Case ${c0.id} is escalated already (${c0.escalation?.incident ?? 'no incident'}).`)
    const why = reason || ESCALATION_REASONS[0]
    const who = customer360(s0, c0.customerId)
    const urgent = c0.priority === 'Urgent' || c0.priority === 'High'
    const r = newIncident(s0, {
      short_description: `Customer case ${c0.id}: ${c0.subject}`.slice(0, 160),
      description: `${why}. Customer ${who.name} (${who.id})${c0.orderId ? `, order ${c0.orderId}` : ''}. ${String(note ?? '').trim() || c0.description || ''}`.trim(),
      category: why.startsWith('System') ? 'software' : 'inquiry',
      impact: '2',
      urgency: urgent ? '1' : '2',
      assignment_group: why.startsWith('System') ? 'Integration Support' : 'Service Desk',
      correlation_id: c0.id,
      correlation_display: 'Brightmart service console',
    })
    need(r.result?.number, `ServiceNow did not take the incident: ${r.result?.error ?? 'no answer'}.`)
    const s = r.state
    const c = caseOf(s, c0.id)
    c.escalation = { incident: r.result.number, sysId: r.result.sysId, reason: why, at: now(s), by: byName(by) }
    if (c.priority === 'Normal' || c.priority === 'Low') {
      log(s, c, by, `Priority ${c.priority} -> High (escalated)`)
      c.priority = 'High'
    }
    log(s, c, by, `Escalated: ${why}. ServiceNow incident ${r.result.number}`)
    setStatus(s, c, 'Escalated', by)
    return { state: s, case: c, message: `Escalated. ServiceNow incident ${r.result.number} is open for ${why.startsWith('System') ? 'Integration Support' : 'the Service Desk'}.` }
  })

export const resolveCase = (state, id, { reason, note } = {}, by) =>
  change(state, id, by, (s, c) => {
    mustBeOpen(c)
    need(isOpen(c), `Case ${c.id} is ${c.status.toLowerCase()} already.`)
    need(CLOSE_REASONS.includes(reason), 'Pick a resolution reason.')
    c.resolution = { reason, note: String(note ?? '').trim() }
    setStatus(s, c, 'Resolved', by)
    return `Case ${c.id} is resolved: ${reason}. It closes when you close it, or opens again when the customer answers.`
  })

export const closeCase = (state, id, { reason, note } = {}, by) =>
  change(state, id, by, (s, c) => {
    mustBeOpen(c)
    const why = reason ?? c.resolution?.reason
    need(CLOSE_REASONS.includes(why), 'Pick a close reason.')
    c.resolution = { reason: why, note: String(note ?? '').trim() || c.resolution?.note || '' }
    setStatus(s, c, 'Closed', by)
    return `Case ${c.id} is closed: ${why}.`
  })

export const reopenCase = (state, id, by) =>
  change(state, id, by, (s, c) => {
    mustBeOpen(c)
    need(c.status === 'Resolved', `Only a resolved case opens again. Case ${c.id} is ${c.status.toLowerCase()}.`)
    setStatus(s, c, 'Open', by)
    return `Case ${c.id} is open again.`
  })

// A refund of the order of the case, through the payment provider (the refund of brightmart-sor.js), logged on the case
export function refundForCase(state, id, amount, reason, by) {
  const c = caseOf(state, id)
  if (!c) return { state, ok: false, message: `There is no case ${id}.` }
  if (!c.orderId) return { state, ok: false, message: 'The case has no order to refund.' }
  const pay = safe(() => payments(state), []).find((p) => p.orderId === c.orderId)
  if (!pay) return { state, ok: false, message: `There is no payment of order ${c.orderId}.` }
  const r = refund(state, pay.paymentId, amount, reason || 'Goodwill')
  if (!r.ok) return r
  const logged = change(r.state, id, by, (s, cc) => {
    cc.messages = [...cc.messages, { id: `m${cc.messages.length + 1}`, t: now(s), dir: 'note', author: byName(by), text: `${r.message} Payment ${pay.paymentId}, reason ${reason || 'Goodwill'}.` }]
    log(s, cc, by, `Refund of ${money(amount)} on ${pay.paymentId}`)
    return r.message
  })
  return logged
}

// ---------- Salesforce mirror ----------

// The Case object as brightmart-events.js defines it, with the standard Priority field and the picklist values the
// service console uses (Escalated; Email and Chat as origins) added where they are missing.
function caseObject(org) {
  const sys = (org.objects.Contact?.fields ?? []).filter((f) => ['Id', 'CreatedDate', 'LastModifiedDate', 'SystemModstamp'].includes(f.name))
  const fd = (name, label, type, extra = {}) => ({ name, label, type, ...extra })
  org.objects.Case ??= { label: 'Case', prefix: '500', fields: [...sys, fd('CaseNumber', 'Case Number', 'autonumber', { readonly: true }), fd('Subject', 'Subject', 'string', { length: 255 }), fd('Status', 'Status', 'picklist', { values: ['New', 'Working', 'Closed'] }), fd('Origin', 'Case Origin', 'picklist', { values: ['Web', 'Phone', 'Store'] }), fd('Reason', 'Case Reason', 'string', { length: 80 }), fd('AccountId', 'Account ID', 'reference', { to: 'Account' }), fd('Description', 'Description', 'textarea')], rules: [] }
  org.records.Case ??= []
  const obj = org.objects.Case
  const widen = (name, values) => {
    const f = obj.fields.find((x) => x.name === name)
    if (f) f.values = [...new Set([...(f.values ?? []), ...values])]
  }
  widen('Status', ['Escalated'])
  widen('Origin', ['Email', 'Chat'])
  if (!obj.fields.some((x) => x.name === 'Priority')) obj.fields.push(fd('Priority', 'Priority', 'picklist', { values: ['High', 'Medium', 'Low'] }))
}
const SF_STATUS = { New: 'New', Open: 'Working', 'Waiting on customer': 'Working', Escalated: 'Escalated', Resolved: 'Closed', Closed: 'Closed' }
const SF_PRIORITY = { Urgent: 'High', High: 'High', Normal: 'Medium', Low: 'Low' }

function mirror(s, c) {
  ensureOrgs(s)
  const org = s.salesforce?.orgs?.[ENV]
  if (!org?.objects || !org.records) return
  caseObject(org)
  const t = now(s)
  const fields = { Subject: `${c.subject} [${c.id}]`.slice(0, 255), Status: SF_STATUS[c.status] ?? 'Working', Origin: c.channel, Reason: c.category, Priority: SF_PRIORITY[c.priority] ?? 'Medium', AccountId: accountOf(s, c.customerId)?.Id ?? null, Description: [c.description, c.orderId && `Order ${c.orderId}`, c.escalation && `ServiceNow ${c.escalation.incident}`, c.resolution && `Resolution: ${c.resolution.reason}`].filter(Boolean).join('\n') }
  let rec = c.sf?.id ? org.records.Case.find((r) => r.Id === c.sf.id) : null
  if (!rec) {
    org.seq = (org.seq ?? 100) + 1
    const number = pad(org.seq, 8)
    org.seq += 1
    rec = { Id: `500${org.pod ?? 'Hu0'}${pad(org.seq, 9)}AAA`, CaseNumber: number, CreatedDate: iso(c.createdAt) }
    org.records.Case.push(rec)
    if (org.records.Case.length > 200) org.records.Case.splice(0, org.records.Case.length - 200)
    c.sf = { id: rec.Id, number }
  }
  Object.assign(rec, fields, { LastModifiedDate: iso(t), SystemModstamp: iso(t) })
}

// ---------- seeds and Salesforce intake ----------

const SEED_BY = { name: 'Customer service queue' }

// The cases a service desk has on a normal morning, on real orders of the shop where there are some. Only when the
// state has no cases yet. Return Cases of Salesforce that the console does not know are taken in as closed cases.
export function syncCases(state) {
  const book = state.serviceCases
  const sfCases = sfOrg(state)?.records?.Case ?? []
  const known = new Set(allCases(state).map((c) => c.sf?.id).filter(Boolean))
  const intake = sfCases.filter((r) => !known.has(r.Id))
  if (book?.seeded && !intake.length) return state
  const s = deepClone(state)
  s.serviceCases ??= { seq: 1000, cases: [] }
  if (!s.serviceCases.seeded) {
    if (!s.serviceCases.cases.length) seed(s)
    s.serviceCases.seeded = true
  }
  const org = sfOrg(s)
  for (const r of intake) {
    const acc = org.records.Account?.find((a) => a.Id === r.AccountId)
    const orderId = String(r.Subject ?? '').match(/order (\S+)/)?.[1] ?? null
    const at = Math.max(0, Date.parse(String(r.CreatedDate ?? '').replace(/\+0000$/, 'Z')) - Date.parse(iso(0).replace(/\+0000$/, 'Z'))) || now(s)
    const c = newCase(s, { subject: r.Subject ?? 'Salesforce case', description: r.Description ?? '', customerId: acc?.Brightmart_Customer_Id__c ?? 'C-7', orderId, category: /return/i.test(r.Subject ?? '') ? 'Return' : 'Other', channel: r.Origin === 'Store' ? 'Store' : 'Web', priority: 'Low', source: 'Salesforce' }, { name: 'Salesforce' }, at)
    c.sf = { id: r.Id, number: r.CaseNumber }
    if (r.Status === 'Closed') Object.assign(c, { status: 'Closed', closedAt: at, firstResponseAt: at, resolution: { reason: 'Resolved: refund issued', note: `Return handled by returns-prc-api (${r.Reason ?? '-'})` } })
    c.history.push({ t: at, by: 'Salesforce', text: `Taken in from Salesforce Case ${r.CaseNumber}` })
  }
  return s
}

function seed(s) {
  const t = now(s)
  const orders = safe(() => omsOrders(s), [])
  const pick = (...statuses) => orders.find((o) => statuses.includes(o.status) && !used.has(o.orderId))
  const used = new Set()
  const take = (o) => (o ? (used.add(o.orderId), o) : null)
  const late = take(pick('IN_TRANSIT', 'PICKING', 'CONFIRMED') ?? pick('DELIVERED'))
  const damaged = take(pick('DELIVERED', 'IN_TRANSIT') ?? pick('CONFIRMED', 'PICKING'))
  const refunded = take(pick('CANCELLED', 'RETURNED') ?? pick('DELIVERED', 'IN_TRANSIT', 'CONFIRMED'))
  const cust = (o, fallback) => o?.customerId ?? fallback
  // a case comes after its order: on a young environment the case is as old as the order allows
  const make = (values, ago) => {
    const placed = orders.find((o) => o.orderId === values.orderId)?.placedAt
    return newCase(s, values, SEED_BY, Math.max(0, t - ago, placed === undefined ? 0 : Math.min(t, placed + 10 * MINUTE)))
  }
  const priya = { user: 'priya.shah', name: 'Priya Shah' }

  const a = make({ subject: late ? `Order ${late.orderId} has not arrived` : 'My order has not arrived', description: `Hello, I ordered ${late ? `on the web shop (order ${late.orderId})` : 'last week'} and it still has not arrived. The tracking page has not changed since yesterday. I need it for the weekend.`, customerId: cust(late, 'C-8'), orderId: late?.orderId, category: 'Late delivery', channel: 'Email', priority: 'High' }, 5 * HOUR)
  a.status = 'New'

  const b = make({ subject: 'Item arrived damaged', description: `The ${damaged?.items?.[0]?.name?.replace('Brightmart ', '') ?? 'item I ordered'} arrived broken${damaged ? ` (order ${damaged.orderId})` : ''}. The box was crushed on one corner.`, customerId: cust(damaged, 'C-7'), orderId: damaged?.orderId, category: 'Damaged item', channel: 'Phone', priority: 'Normal', owner: priya }, 90 * MINUTE)
  b.status = 'Open'
  b.firstResponseAt = Math.min(t, b.createdAt + 10 * MINUTE)
  b.messages.push({ id: 'm2', t: b.firstResponseAt, dir: 'note', author: priya.name, text: 'Customer called. Asked for photos by mail; offered a replacement or a refund.' })
  b.history.push({ t: b.firstResponseAt, by: priya.name, text: 'Phone call logged as first response' })

  const c = make({ subject: refunded ? `Refund for order ${refunded.orderId} not received` : 'Refund not received', description: `I ${refunded?.status === 'RETURNED' ? 'returned' : 'cancelled'} ${refunded ? `order ${refunded.orderId}` : 'my order'} more than a week ago and the refund is still not on my card.`, customerId: cust(refunded, 'C-9'), orderId: refunded?.orderId, category: 'Refund missing', channel: 'Email', priority: 'Normal', owner: priya }, 26 * HOUR)
  c.firstResponseAt = Math.min(t, Math.max(c.createdAt + 2 * HOUR, t - 24 * HOUR))
  c.messages.push({ id: 'm2', t: c.firstResponseAt, dir: 'out', author: priya.name, channel: 'Email', subject: `Re: ${c.subject} [${c.id}]`, text: 'Hello, thank you for your patience. Could you send us the last four digits of the card you paid with, so we can trace the refund with our payment provider?', delivery: 'recorded' })
  c.status = 'Waiting on customer'
  c.waitingSince = c.firstResponseAt
  c.history.push({ t: c.firstResponseAt, by: priya.name, text: 'Status Open -> Waiting on customer' })

  const d = make({ subject: 'Card declined at checkout', description: 'My card was declined three times in the app but my bank says there is nothing wrong. Was I charged?', customerId: 'C-8', category: 'Payment declined', channel: 'Chat', priority: 'High' }, 100 * MINUTE)
  d.status = 'New'

  for (const x of [a, b, c, d]) mirror(s, x)
}
