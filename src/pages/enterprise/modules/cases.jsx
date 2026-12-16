// Cases: the customer service console. A list report of the cases with work queues (My open, Unassigned, Breaching SLA,
// Escalated, Closed) and an object page per case: the conversation with the customer, replies from templates, internal
// notes, owner, priority, SLA milestones, escalation to ServiceNow, resolve and close with a reason, the linked order
// (open it, refund it) and the customer 360 (profile, loyalty, orders, other cases, events of the systems).
// Routes: '' list report, '<case id>' object page. The logic is src/lab/brightmart-cases.js; replies are real mail from
// service@brightmart.example on the practice mail server, escalations real ServiceNow incidents, refunds the refund of
// the payment provider. Every case is mirrored to a Salesforce Case of the Sandbox org.
import { useEffect, useState } from 'react'
import * as C from '../../../lab/brightmart-cases.js'
import { eventsFor } from '../../../lab/brightmart-events.js'
import { money, payments, statusLabel, when } from '../../../lab/brightmart-sor.js'
import { canOpen, USERS } from '../auth.js'
import { routeOf } from '../modules.js'
import { Button, DataTable, Dialog, EmptyState, FormField, Icon, KeyFacts, Kpi, KpiGroup, ListReport, Menu, NumberInput, ObjectPage, Page, Select, StatusBadge, statusTone, Tabs, TextArea, TextInput, Timeline, useConfirm, useToast } from '../ui.jsx'

// ---------- who may do what ----------

const CSA = 'Customer service agent'
const ADMIN = 'Operations administrator'
const WORKERS = [CSA, ADMIN]
const may = (user) => WORKERS.includes(user?.role)
const AGENTS = USERS.filter((u) => WORKERS.includes(u.role)).map((u) => ({ user: u.user, name: u.name }))
const byOf = (user) => (user ? { user: user.user, name: user.name } : null)

function useRun(state, update, user) {
  const toast = useToast()
  return (fn) => {
    if (!may(user)) {
      toast(`Your role (${user?.role}) may not work on customer service cases.`, 'error')
      return null
    }
    let r
    try {
      r = fn(state, byOf(user))
    } catch (e) {
      r = { state, ok: false, message: `The action failed: ${e.message}` }
    }
    // a reply the mail server refused is kept on the case, so a refused action can still change the state
    if (r?.state && r.state !== state) update(() => r.state)
    if (r?.message) toast(r.message, r.ok ? 'success' : 'error')
    return r
  }
}

// The cases are seeded and the return Cases of Salesforce taken in once, and Email-to-Case takes any customer mail
// still unread in the service mailbox; until saved, the page shows the synced state
function useSynced(state, update) {
  const synced = C.emailToCase(C.syncCases(state)).state
  const needed = synced !== state
  useEffect(() => {
    if (needed) update((s) => C.emailToCase(C.syncCases(s)).state)
  }, [needed, update])
  return synced
}

// ---------- tones and cells ----------

const STATUS_TONE = { New: 'info', Open: 'accent', 'Waiting on customer': 'warning', Escalated: 'danger', Resolved: 'success', Closed: 'neutral' }
const PRIORITY_TONE = { Urgent: 'danger', High: 'warning', Normal: 'neutral', Low: 'neutral' }
const SLA_TONE = { Breached: 'danger', 'At risk': 'warning', 'On track': 'success', Paused: 'info', Met: 'success', Missed: 'danger' }
const SLA_ORDER = ['Breached', 'At risk', 'On track', 'Paused', 'Missed', 'Met']

const Status = ({ status }) => <StatusBadge tone={STATUS_TONE[status] ?? 'neutral'}>{status}</StatusBadge>
const Priority = ({ priority }) => <StatusBadge tone={PRIORITY_TONE[priority] ?? 'neutral'}>{priority}</StatusBadge>
function SlaCell({ sla }) {
  return (
    <>
      <StatusBadge tone={SLA_TONE[sla.status] ?? 'neutral'}>{sla.status}</StatusBadge>
      {sla.left !== null && ['On track', 'At risk', 'Breached'].includes(sla.status) && <span className="ent-muted"> {sla.left < 0 ? `${C.duration(-sla.left)} over` : `${C.duration(sla.left)} left`}</span>}
    </>
  )
}

// a case from a sender Salesforce does not know (Email-to-Case) has no customer: it names the sender
const customerName = (c, who) => (c.customerId === null ? `${c.supplied?.name ?? c.supplied?.email ?? 'Unknown sender'} (not a customer)` : who.name)

function rowsOf(state, user) {
  return C.allCases(state).map((c) => {
    const who = C.customer360(state, c.customerId)
    const sla = C.slaOf(state, c)
    return {
      ...c,
      customer: customerName(c, who),
      email: who.email ?? c.supplied?.email ?? '',
      ownerName: c.owner?.name ?? 'Unassigned',
      sla,
      slaStatus: sla.status,
      mine: Boolean(user?.user) && c.owner?.user === user.user,
      open: C.isActive(c),
      unassigned: !c.owner,
      breaching: C.isActive(c) && ['Breached', 'At risk'].includes(sla.status),
      done: c.status === 'Resolved' || c.status === 'Closed',
      sfNumber: c.sf?.number ?? '',
    }
  })
}

const FILTERS = [
  { key: 'status', label: 'Status', options: C.STATUSES },
  { key: 'priority', label: 'Priority', options: C.PRIORITIES },
  { key: 'category', label: 'Category', options: C.CATEGORIES },
  { key: 'slaStatus', label: 'SLA', options: SLA_ORDER },
  { key: 'ownerName', label: 'Owner', options: ['Unassigned', ...AGENTS.map((a) => a.name)] },
  { key: 'channel', label: 'Channel', options: C.CHANNELS },
  { key: 'mine', label: 'Mine only', type: 'toggle' },
  { key: 'open', label: 'Open only', type: 'toggle' },
  { key: 'unassigned', label: 'Unassigned', type: 'toggle' },
  { key: 'breaching', label: 'Breaching SLA', type: 'toggle' },
  { key: 'done', label: 'Resolved or closed', type: 'toggle' },
]
const bySla = { key: 'sla', dir: 'asc' }
const VARIANTS = [
  { id: 'my-open', name: 'My open cases', filters: { mine: true, open: true }, sort: bySla },
  { id: 'unassigned', name: 'Unassigned', filters: { unassigned: true, open: true }, sort: bySla },
  { id: 'breaching', name: 'Breaching SLA', filters: { breaching: true }, sort: bySla },
  { id: 'escalated', name: 'Escalated', filters: { status: 'Escalated' } },
  { id: 'closed', name: 'Resolved and closed', filters: { done: true }, sort: { key: 'updatedAt', dir: 'desc' } },
]
const slaSort = (c) => (c.open ? (c.sla.left ?? 9e12) : 9e13)
const COLUMNS = [
  { key: 'id', label: 'Case', mono: true, nowrap: true, sortValue: (c) => Number(c.id.slice(3)) },
  { key: 'subject', label: 'Subject' },
  { key: 'customer', label: 'Customer' },
  { key: 'orderId', label: 'Order', mono: true, nowrap: true, render: (c) => c.orderId ?? '-' },
  { key: 'priority', label: 'Priority', render: (c) => <Priority priority={c.priority} />, sortValue: (c) => C.PRIORITIES.indexOf(c.priority) },
  { key: 'status', label: 'Status', render: (c) => <Status status={c.status} />, sortValue: (c) => C.STATUSES.indexOf(c.status) },
  { key: 'sla', label: 'SLA', nowrap: true, render: (c) => <SlaCell sla={c.sla} />, sortValue: slaSort },
  { key: 'ownerName', label: 'Owner', render: (c) => (c.owner ? c.owner.name : <span className="ent-muted">Unassigned</span>) },
  { key: 'createdAt', label: 'Opened', nowrap: true, render: (c) => when(c.createdAt) },
  { key: 'category', label: 'Category', hidden: true },
  { key: 'channel', label: 'Channel', hidden: true },
  { key: 'updatedAt', label: 'Updated', nowrap: true, hidden: true, render: (c) => when(c.updatedAt) },
  { key: 'sfNumber', label: 'Salesforce Case', mono: true, hidden: true, render: (c) => c.sfNumber || '-' },
]

// ---------- dialogs ----------

function customersFor(state) {
  const ids = new Set(['C-7', 'C-8', 'C-9'])
  for (const a of state.salesforce?.orgs?.Sandbox?.records?.Account ?? []) if (a.Brightmart_Customer_Id__c && a.Type !== 'Business') ids.add(a.Brightmart_Customer_Id__c)
  return [...ids].map((id) => ({ value: id, label: `${C.customer360(state, id).name} (${id})` }))
}

function NewCaseDialog({ state, onClose, onSave }) {
  const [v, setV] = useState({ customerId: 'C-7', orderId: '', subject: '', description: '', category: 'Late delivery', channel: 'Phone', priority: 'Normal' })
  const set = (key) => (e) => setV((x) => ({ ...x, [key]: e.target.value, ...(key === 'customerId' && { orderId: '' }) }))
  const orders = C.customer360(state, v.customerId).orders
  const ok = v.subject.trim()
  return (
    <Dialog
      open
      title="New case"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="cases-new" disabled={!ok}>
            Open case
          </Button>
        </>
      }
    >
      <form
        id="cases-new"
        onSubmit={(e) => {
          e.preventDefault()
          if (ok) onSave({ ...v, subject: v.subject.trim() })
        }}
      >
        <FormField label="Customer" required>
          <Select value={v.customerId} onChange={set('customerId')} options={customersFor(state)} />
        </FormField>
        <FormField label="Order" hint={orders.length ? undefined : 'This customer has no orders.'}>
          <Select value={v.orderId} onChange={set('orderId')} placeholder="No order" options={orders.map((o) => ({ value: o.orderId, label: `${o.orderId}, ${statusLabel(o)}, ${money(o.total)}` }))} />
        </FormField>
        <FormField label="Subject" required>
          <TextInput value={v.subject} onChange={set('subject')} maxLength={200} />
        </FormField>
        <FormField label="What the customer says">
          <TextArea rows={3} value={v.description} onChange={set('description')} />
        </FormField>
        <FormField label="Category">
          <Select value={v.category} onChange={set('category')} options={C.CATEGORIES} />
        </FormField>
        <FormField label="Channel">
          <Select value={v.channel} onChange={set('channel')} options={C.CHANNELS} />
        </FormField>
        <FormField label="Priority" hint="Sets the SLA targets: Urgent 1 h first response, High 2 h, Normal 8 h, Low 24 h. Gold and Platinum customers get half.">
          <Select value={v.priority} onChange={set('priority')} options={C.PRIORITIES} />
        </FormField>
      </form>
    </Dialog>
  )
}

function ReasonDialog({ title, intro, reasons, initial, confirmLabel, notesLabel, onClose, onSave, tone }) {
  const [reason, setReason] = useState(initial ?? reasons[0])
  const [note, setNote] = useState('')
  return (
    <Dialog
      open
      size="sm"
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} type="submit" form="cases-reason">
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        id="cases-reason"
        onSubmit={(e) => {
          e.preventDefault()
          onSave(reason, note)
        }}
      >
        {intro && <p>{intro}</p>}
        <FormField label="Reason" required>
          <Select value={reason} onChange={(e) => setReason(e.target.value)} options={reasons} />
        </FormField>
        <FormField label={notesLabel ?? 'Note'}>
          <TextArea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </FormField>
      </form>
    </Dialog>
  )
}

function RefundDialog({ pay, onClose, onSave }) {
  const left = Math.round((pay.captured - pay.refunded) * 100) / 100
  const [amount, setAmount] = useState(String(left))
  const [reason, setReason] = useState('Goodwill')
  const n = Number(amount)
  const error = amount === '' ? null : !(n > 0) ? 'Enter an amount above 0.' : n > left ? `At most ${money(left)} can be refunded.` : null
  return (
    <Dialog
      open
      size="sm"
      title={`Refund order ${pay.orderId}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="cases-refund" disabled={!amount || Boolean(error) || left <= 0}>
            Refund
          </Button>
        </>
      }
    >
      <form
        id="cases-refund"
        onSubmit={(e) => {
          e.preventDefault()
          if (!error) onSave(n, reason)
        }}
      >
        <p>
          Payment {pay.paymentId}, {pay.status.toLowerCase()}: captured {money(pay.captured)}, refunded {money(pay.refunded)}. {left > 0 ? `Up to ${money(left)} can go back to the card.` : 'Nothing is left to refund: the money is taken when the goods leave the warehouse.'}
        </p>
        <FormField label="Amount (EUR)" required error={error}>
          <NumberInput step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </FormField>
        <FormField label="Reason">
          <Select value={reason} onChange={(e) => setReason(e.target.value)} options={['Goodwill', 'Damaged item', 'Late delivery', 'Item missing', 'Duplicate charge']} />
        </FormField>
      </form>
    </Dialog>
  )
}

// ---------- list report ----------

function CaseList({ state, update, user, navigate, query }) {
  const run = useRun(state, update, user)
  const [creating, setCreating] = useState(false)
  const rows = rowsOf(state, user)
  const open = rows.filter((c) => c.open)
  const count = (fn) => open.filter(fn).length
  const by = byOf(user)

  const assignAll = (list, owner) =>
    run((s) => {
      let next = s
      let n = 0
      for (const c of list) {
        const r = C.assignCase(next, c.id, owner, by)
        if (r.ok) {
          next = r.state
          n += 1
        }
      }
      return { state: next, ok: n > 0, message: n ? `${n} case(s) ${owner ? `assigned to ${owner.name}` : 'put back in the queue'}.` : 'Nothing was changed.' }
    })

  const rowActions = (c) =>
    [
      { label: 'Open', onClick: () => navigate(encodeURIComponent(c.id)) },
      may(user) && c.open && !c.mine && { label: 'Assign to me', onClick: () => run((s, b) => C.assignCase(s, c.id, b, b)) },
    ].filter(Boolean)

  return (
    <>
      <ListReport
        id="cases"
        title="Cases"
        subtitle={`${open.length} open of ${rows.length} customer service cases. Mirrored to Salesforce Cases (Sandbox org); replies go out from ${C.SERVICE_MAILBOX}.`}
        actions={
          may(user) && (
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              New case
            </Button>
          )
        }
        headerContent={
          <KpiGroup>
            <Kpi label="Open" value={open.length} />
            <Kpi label="Mine" value={count((c) => c.mine)} tone="info" />
            <Kpi label="Unassigned" value={count((c) => c.unassigned)} tone={count((c) => c.unassigned) ? 'warning' : 'neutral'} />
            <Kpi label="Breaching SLA" value={count((c) => c.breaching)} tone={count((c) => c.slaStatus === 'Breached') ? 'danger' : count((c) => c.breaching) ? 'warning' : 'success'} hint={`${count((c) => c.slaStatus === 'Breached')} breached`} />
            <Kpi label="Escalated" value={count((c) => c.status === 'Escalated')} />
            <Kpi label="Waiting on customer" value={count((c) => c.status === 'Waiting on customer')} hint="Resolution clock paused" />
          </KpiGroup>
        }
        rows={rows}
        columns={COLUMNS}
        filters={FILTERS}
        variants={VARIANTS}
        initialVariant={query.get('view') ?? undefined}
        searchPlaceholder="Case, subject, customer, e-mail or order"
        searchText={(c) => `${c.id} ${c.subject} ${c.customer} ${c.email} ${c.orderId ?? ''} ${c.sfNumber}`}
        onRowClick={(c) => navigate(encodeURIComponent(c.id))}
        rowActions={rowActions}
        bulkActions={
          may(user)
            ? [
                { label: 'Assign to me', onClick: (list) => assignAll(list.filter((c) => c.open && !c.mine), by) },
                { label: 'Put back in the queue', onClick: (list) => assignAll(list.filter((c) => c.open && c.owner), null) },
              ]
            : undefined
        }
        emptyText={rows.length ? 'No cases match the filters. Clear the filters to see all.' : 'No cases yet.'}
      />
      {creating && (
        <NewCaseDialog
          state={state}
          onClose={() => setCreating(false)}
          onSave={(values) => {
            const r = run((s, b) => C.openCase(s, values, b))
            if (r?.ok) {
              setCreating(false)
              navigate(encodeURIComponent(r.case.id))
            }
          }}
        />
      )}
    </>
  )
}

// ---------- the conversation ----------

const paragraphs = (text) => String(text ?? '').split(/\n{2,}|\n/).filter((x) => x.trim())
const DIR_TITLE = { in: 'Customer', out: 'Reply', note: 'Internal note' }

function Conversation({ c }) {
  const [show, setShow] = useState('all')
  const list = [...c.messages].reverse().filter((m) => show === 'all' || (show === 'notes' ? m.dir === 'note' : m.dir !== 'note'))
  return (
    <div className="ent-timeline">
      <Tabs
        label="Show messages"
        value={show}
        onChange={setShow}
        tabs={[
          { id: 'all', label: 'All', count: c.messages.length },
          { id: 'customer', label: 'With the customer', count: c.messages.filter((m) => m.dir !== 'note').length },
          { id: 'notes', label: 'Internal notes', count: c.messages.filter((m) => m.dir === 'note').length },
        ]}
      />
      {list.length === 0 ? (
        <p className="ent-muted">Nothing here yet.</p>
      ) : (
        <ol className="ent-tl-list">
          {list.map((m) => (
            <li key={m.id} className={['ent-tl-item', m.dir === 'note' ? 'ent-tl-note' : 'ent-tl-event', m.delivery === 'failed' ? 'ent-tone-line-danger' : m.dir === 'out' ? 'ent-tone-line-success' : m.dir === 'note' ? 'ent-tone-line-warning' : ''].filter(Boolean).join(' ')}>
              <span className="ent-tl-dot" aria-hidden="true">
                <Icon name={m.dir === 'note' ? 'note' : m.dir === 'out' ? 'external' : 'user'} size={14} />
              </span>
              <div className="ent-tl-body">
                <div className="ent-tl-title">
                  <strong>
                    {DIR_TITLE[m.dir]}
                    {m.dir !== 'note' && m.channel ? ` (${m.channel})` : ''}
                    {m.subject ? `: ${m.subject}` : ''}
                  </strong>
                  <span className="ent-muted">{[m.author, when(m.t)].filter(Boolean).join(' - ')}</span>
                </div>
                {paragraphs(m.text).map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
                {m.dir === 'in' && m.messageId && <p className="ent-muted">{`Received from ${m.from ?? 'the customer'} by Email-to-Case, message ID ${m.messageId}`}</p>}
                {m.dir === 'out' && (
                  <p className="ent-muted">
                    {m.delivery === 'sent' ? `Sent to ${m.to}${m.messageId ? `, message ID ${m.messageId}` : ''}` : m.delivery === 'failed' ? <span className="ent-danger-text">Not delivered: {m.error}</span> : 'Logged before the service console sent mail'}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function Composer({ state, c, user, run }) {
  const [mode, setMode] = useState('reply')
  const [template, setTemplate] = useState('')
  const [subject, setSubject] = useState('')
  const [text, setText] = useState('')
  const [then, setThen] = useState('Waiting on customer')
  const who = C.customer360(state, c.customerId)
  const to = who.email ?? c.supplied?.email ?? null
  const closed = c.status === 'Closed'
  const pick = (id) => {
    setTemplate(id)
    if (!id) return
    const f = C.fillTemplate(state, c, id, byOf(user))
    setSubject(f.subject)
    setText(f.text)
    setThen(f.then)
  }
  const send = (e) => {
    e.preventDefault()
    const r = mode === 'reply' ? run((s, b) => C.replyToCase(s, c.id, { subject, text, then }, b)) : run((s, b) => C.addCaseNote(s, c.id, text, b))
    if (r?.ok) {
      setText('')
      setSubject('')
      setTemplate('')
    }
  }
  if (!may(user)) return null
  if (closed) return <p className="ent-muted">The case is closed. Open a follow-up case to write to the customer again.</p>
  return (
    <form className="ent-note-form" onSubmit={send}>
      <Tabs
        label="Write a reply or a note"
        value={mode}
        onChange={setMode}
        tabs={[
          { id: 'reply', label: 'Reply to the customer' },
          { id: 'note', label: 'Internal note' },
        ]}
      />
      {mode === 'reply' && (
        <>
          <FormField label="To" hint={`Sent from ${C.SERVICE_MAILBOX} through the practice mail server.`}>
            <TextInput value={to ?? 'No e-mail address'} readOnly />
          </FormField>
          <FormField label="Template">
            <Select value={template} onChange={(e) => pick(e.target.value)} placeholder="No template" options={C.TEMPLATES.map((t) => ({ value: t.id, label: t.name }))} />
          </FormField>
          <FormField label="Subject" hint={`The case number [${c.id}] is added, so the answer of the customer finds the case.`}>
            <TextInput value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={`Re: ${c.subject}`} maxLength={200} />
          </FormField>
        </>
      )}
      <FormField label={mode === 'reply' ? 'Message' : 'Note'} hint={mode === 'note' ? 'Only colleagues see notes.' : undefined}>
        <TextArea rows={mode === 'reply' ? 7 : 3} value={text} onChange={(e) => setText(e.target.value)} />
      </FormField>
      {mode === 'reply' && (
        <FormField label="After sending, set the case to">
          <Select value={then} onChange={(e) => setThen(e.target.value)} options={['Open', 'Waiting on customer', 'Resolved']} />
        </FormField>
      )}
      <div>
        <Button type="submit" variant="primary" size="sm" disabled={!text.trim() || (mode === 'reply' && !to)}>
          {mode === 'reply' ? 'Send reply' : 'Post note'}
        </Button>
      </div>
    </form>
  )
}

// ---------- object page ----------

function CasePage({ state, update, user, navigate, caseId, openPlatform }) {
  const run = useRun(state, update, user)
  const confirm = useConfirm()
  const [dialog, setDialog] = useState(null)
  const c = C.caseOf(state, caseId)
  if (!c)
    return (
      <Page title="Case not found">
        <EmptyState title={`There is no case ${caseId}`} text="The practice environment may have been reset." action={<Button onClick={() => navigate('')}>All cases</Button>} />
      </Page>
    )
  const who = C.customer360(state, c.customerId)
  const sla = C.slaOf(state, c)
  const order = c.orderId ? who.orders.find((o) => o.orderId === c.orderId) ?? null : null
  const pay = c.orderId ? payments(state).find((p) => p.orderId === c.orderId) ?? null : null
  const ordersOpen = canOpen(user, 'orders')
  const open = C.isActive(c)
  const closed = c.status === 'Closed'
  const me = byOf(user)
  const can = may(user)

  const customerReply = async () => {
    const text = await confirm({ title: 'The customer answers', message: 'The practice stands in for the customer: what they write comes in on the case. A waiting or resolved case opens again.', confirmLabel: 'Add the answer', input: { label: 'Message of the customer', required: true, placeholder: 'Thanks, here are the photos.' } })
    if (text) run((s) => C.customerReplied(s, c.id, text))
  }
  const changePriority = async () => {
    const p = await confirm({ title: 'Change the priority', message: 'The SLA targets follow the priority.', confirmLabel: 'Change', input: { label: 'Priority', options: C.PRIORITIES, initial: c.priority, required: true } })
    if (p && p !== c.priority) run((s, b) => C.setCasePriority(s, c.id, p, b))
  }

  const assignItems = [
    c.owner?.user !== me?.user && { label: 'Assign to me', onClick: () => run((s, b) => C.assignCase(s, c.id, b, b)) },
    ...AGENTS.filter((a) => a.user !== me?.user && a.user !== c.owner?.user).map((a) => ({ label: `Assign to ${a.name}`, onClick: () => run((s, b) => C.assignCase(s, c.id, a, b)) })),
    c.owner && { label: 'Put back in the queue', onClick: () => run((s, b) => C.assignCase(s, c.id, null, b)) },
  ].filter(Boolean)

  const history = [
    ...(c.history ?? []).map((h, i) => ({ id: `h-${i}`, kind: 'event', t: h.t, title: h.text, author: h.by })),
    ...(c.messages ?? []).filter((m) => m.dir === 'note').map((m) => ({ id: `n-${m.id}`, kind: 'note', t: m.t, title: 'Internal note', text: m.text, author: m.author })),
    ...(c.orderId ? eventsFor(state, { orderId: c.orderId }) : []).slice(0, 15).map((e) => ({ id: `e-${e.id}`, kind: 'event', t: e.t, title: `${e.title} (${e.type})`, text: `${e.copies.filter((x) => x.status === 'delivered' || x.status === 'sync' || x.status === 'origin').length} of ${e.copies.length} systems have it.${e.copies.some((x) => x.status === 'dead') ? ' Some copies are dead-lettered.' : ''}`, author: e.source?.app ?? 'Event bus', tone: e.copies.some((x) => x.status === 'dead') ? 'danger' : undefined })),
  ]
    .sort((a, b) => b.t - a.t)
    .map((x) => ({ ...x, when: when(x.t) }))

  const milestoneRows = sla.milestones.map((m) => ({ ...m, key: m.name }))
  const otherCases = who.cases.filter((x) => x.id !== c.id)

  return (
    <>
      <ObjectPage
        title={`${c.id} ${c.subject}`}
        subtitle={[customerName(c, who), `${c.channel}, opened ${when(c.createdAt)}`, c.sf?.number && `Salesforce Case ${c.sf.number}`].filter(Boolean).join(' - ')}
        status={[{ label: c.status, tone: STATUS_TONE[c.status] }, { label: c.priority, tone: PRIORITY_TONE[c.priority] }, { label: `SLA ${sla.status}`, tone: SLA_TONE[sla.status] }]}
        actions={
          can && (
            <>
              {open && assignItems.length > 0 && <Menu label={c.owner ? `Owner: ${c.owner.name}` : 'Assign'} items={assignItems} />}
              {open && c.status !== 'Escalated' && <Button onClick={() => setDialog('escalate')}>Escalate</Button>}
              {open && (
                <Button variant="primary" onClick={() => setDialog('resolve')}>
                  Resolve
                </Button>
              )}
              {c.status === 'Resolved' && (
                <Button variant="primary" onClick={() => setDialog('close')}>
                  Close case
                </Button>
              )}
              <Menu
                label="More"
                items={[
                  !closed && { label: 'Change priority...', onClick: changePriority },
                  !closed && { label: 'The customer answers... (practice)', onClick: customerReply },
                  c.status === 'Resolved' && { label: 'Open again', onClick: () => run((s, b) => C.reopenCase(s, c.id, b)) },
                  open && { label: 'Close without resolving...', tone: 'danger', onClick: () => setDialog('close') },
                  order && ordersOpen && { label: `Open order ${order.orderId}`, onClick: () => navigate(routeOf('orders', order.orderId)) },
                  pay && !closed && { label: 'Refund...', onClick: () => setDialog('refund') },
                  openPlatform && c.escalation && { label: `ServiceNow ${c.escalation.incident}`, onClick: () => openPlatform({ product: 'ServiceNow' }) },
                  openPlatform && { label: 'Salesforce Case', onClick: () => openPlatform({ product: 'Salesforce', org: 'Sandbox' }) },
                  openPlatform && { label: 'Mail server', onClick: () => openPlatform({ product: 'Mail server' }) },
                  { label: 'Back to all cases', onClick: () => navigate('') },
                ].filter(Boolean)}
              />
            </>
          )
        }
        facts={[
          { label: 'Customer', value: c.customerId === null ? `None: ${c.supplied?.email ?? 'unknown sender'} is not in Salesforce` : canOpen(user, 'customers') ? <Button variant="link" onClick={() => navigate(routeOf('customers', encodeURIComponent(who.id)))}>{`${who.name} (${who.id})`}</Button> : `${who.name} (${who.id})` },
          ...(c.parentId ? [{ label: 'Follow-up of', value: <Button variant="link" onClick={() => navigate(encodeURIComponent(c.parentId))}>{`${c.parentId} (closed)`}</Button> }] : []),
          { label: 'Order', value: c.orderId ? (ordersOpen ? <Button variant="link" onClick={() => navigate(routeOf('orders', c.orderId))}>{c.orderId}</Button> : c.orderId) : '-' },
          { label: 'Owner', value: c.owner?.name ?? 'Unassigned (Customer service queue)' },
          { label: 'Category', value: c.category },
          { label: 'Channel', value: c.channel },
          { label: 'Entitlement', value: sla.entitlement },
          { label: 'Salesforce Case', value: c.sf ? <span className="ent-mono">{c.sf.number}</span> : '-' },
          { label: 'Escalation', value: c.escalation ? `ServiceNow ${c.escalation.incident}` : '-' },
        ]}
        kpis={[
          ...sla.milestones.map((m) => ({ label: m.name, value: m.status, tone: SLA_TONE[m.status], hint: m.doneAt !== undefined ? `Done ${when(m.doneAt)}` : m.left < 0 ? `${C.duration(-m.left)} over target` : `${C.duration(m.left)} left${m.status === 'Paused' ? ', paused' : ''}` })),
          { label: 'Age', value: C.duration((c.closedAt ?? state.clock ?? 0) - c.createdAt) },
          { label: 'Messages', value: c.messages.filter((m) => m.dir !== 'note').length },
        ]}
        sections={[
          {
            id: 'conversation',
            title: 'Conversation',
            count: c.messages.length,
            content: (
              <>
                {c.status === 'Escalated' && (
                  <div className="ent-alert" role="status">
                    <Icon name="info" />
                    <span>
                      Escalated to {c.escalation?.reason?.startsWith('System') ? 'Integration Support' : 'the Service Desk'} as ServiceNow incident {c.escalation?.incident}: {c.escalation?.reason}. Keep the customer informed; resolve the case when the incident is solved.
                    </span>
                  </div>
                )}
                <Composer key={c.id} state={state} c={c} user={user} run={run} />
                <Conversation c={c} />
              </>
            ),
          },
          {
            id: 'sla',
            title: 'SLA',
            content: (
              <>
                <p>
                  {sla.entitlement}: {who.premium ? `${who.tier} customers get half the standard targets. ` : ''}
                  First response is met by the first reply to the customer. The resolution clock stops while the case waits on the customer{c.pausedMs ? ` (paused ${C.duration(c.pausedMs + (c.waitingSince !== null && c.waitingSince !== undefined ? (state.clock ?? 0) - c.waitingSince : 0))} so far)` : ''}.
                </p>
                <DataTable
                  columnChooser={false}
                  pageSize={0}
                  rowKey="key"
                  rows={milestoneRows}
                  columns={[
                    { key: 'name', label: 'Milestone' },
                    { key: 'target', label: 'Target', render: (m) => C.duration(m.target) },
                    { key: 'due', label: 'Due', nowrap: true, render: (m) => (m.status === 'Paused' || m.name === 'Resolution' ? `${when(m.due)}${c.pausedMs || m.status === 'Paused' ? ' plus paused time' : ''}` : when(m.due)) },
                    { key: 'status', label: 'Status', render: (m) => <StatusBadge tone={SLA_TONE[m.status]}>{m.status}</StatusBadge> },
                    { key: 'left', label: 'Time left', align: 'end', render: (m) => (m.doneAt !== undefined ? `done ${when(m.doneAt)}` : m.left < 0 ? <span className="ent-danger-text">{C.duration(-m.left)} over</span> : C.duration(m.left)) },
                  ]}
                />
              </>
            ),
          },
          {
            id: 'customer',
            title: 'Customer',
            content: (
              <>
                <KeyFacts
                  items={[
                    { label: 'Name', value: who.name },
                    { label: 'E-mail', value: who.email ?? c.supplied?.email ?? '-' },
                    { label: 'Phone', value: who.phone ?? '-' },
                    { label: 'City', value: [who.city, who.country].filter(Boolean).join(', ') || '-' },
                    { label: 'Loyalty', value: who.member ? `${who.member.tier}, ${who.member.points.toLocaleString('en-GB')} points${who.member.frozen ? ', frozen' : ''}` : who.tier ? `${who.tier} (Salesforce), not enrolled` : 'Not a member' },
                    { label: 'Orders', value: `${who.orders.length}, ${money(who.spent)} spent` },
                    { label: 'Cases', value: `${who.cases.filter(C.isActive).length} open of ${who.cases.length}` },
                    { label: 'Salesforce Account', value: who.account ? <span className="ent-mono">{who.account.Id}</span> : 'None yet' },
                  ]}
                />
                <DataTable
                  title="Orders"
                  columnChooser={false}
                  rowKey="orderId"
                  pageSize={5}
                  rows={who.orders}
                  onRowClick={ordersOpen ? (o) => navigate(routeOf('orders', o.orderId)) : undefined}
                  emptyText="No orders."
                  columns={[
                    { key: 'orderId', label: 'Order', mono: true, render: (o) => (o.orderId === c.orderId ? `${o.orderId} (this case)` : o.orderId) },
                    { key: 'placedAt', label: 'Placed', nowrap: true, render: (o) => when(o.placedAt) },
                    { key: 'status', label: 'Status', render: (o) => <StatusBadge tone={o.hold || o.refundPending ? 'warning' : statusTone(o.status)}>{statusLabel(o)}</StatusBadge> },
                    { key: 'total', label: 'Total', align: 'end', render: (o) => money(o.total) },
                  ]}
                />
                <DataTable
                  title="Other cases"
                  columnChooser={false}
                  pageSize={5}
                  rows={otherCases}
                  onRowClick={(x) => navigate(encodeURIComponent(x.id))}
                  emptyText="No other cases."
                  columns={[
                    { key: 'id', label: 'Case', mono: true },
                    { key: 'subject', label: 'Subject' },
                    { key: 'status', label: 'Status', render: (x) => <Status status={x.status} /> },
                    { key: 'createdAt', label: 'Opened', nowrap: true, render: (x) => when(x.createdAt) },
                  ]}
                />
              </>
            ),
          },
          {
            id: 'order',
            title: 'Order',
            actions: can && (
              <>
                {order && ordersOpen && (
                  <Button size="sm" onClick={() => navigate(routeOf('orders', order.orderId))}>
                    Open order
                  </Button>
                )}
                {pay && !closed && (
                  <Button size="sm" onClick={() => setDialog('refund')}>
                    Refund
                  </Button>
                )}
              </>
            ),
            content: order ? (
              <KeyFacts
                items={[
                  { label: 'Order', value: <span className="ent-mono">{order.orderId}</span> },
                  { label: 'Status', value: <StatusBadge tone={order.hold || order.refundPending ? 'warning' : statusTone(order.status)}>{statusLabel(order)}</StatusBadge> },
                  { label: 'Placed', value: when(order.placedAt) },
                  { label: 'Total', value: money(order.total) },
                  { label: 'Items', value: (order.items ?? []).map((i) => `${i.qty} x ${i.name}`).join(', ') || '-' },
                  { label: 'Delivery', value: `${order.fulfilment ?? 'delivery'}, tracking ${order.trackingId ?? '-'}` },
                  { label: 'Payment', value: pay ? `${pay.paymentId}, ${pay.status.toLowerCase()}` : '-' },
                  { label: 'Refunded', value: pay ? money(pay.refunded) : '-' },
                ]}
              />
            ) : (
              <EmptyState title="No order on this case" text={c.category === 'Payment declined' ? 'A declined payment makes no order. Look at the payment provider in Payments.' : 'The customer did not name an order.'} />
            ),
          },
          {
            id: 'activity',
            title: 'Activity',
            count: history.length,
            content: <Timeline items={history} emptyText="Nothing has happened on this case yet." />,
          },
        ]}
      />
      {dialog === 'escalate' && (
        <ReasonDialog
          title={`Escalate ${c.id}`}
          intro="Opens a ServiceNow incident for the team behind the problem (Integration Support for a system fault, the Service Desk otherwise). A Normal or Low case becomes High."
          reasons={C.ESCALATION_REASONS}
          confirmLabel="Escalate"
          notesLabel="What the team needs to know"
          onClose={() => setDialog(null)}
          onSave={(reason, note) => {
            const r = run((s, b) => C.escalateCase(s, c.id, { reason, note }, b))
            if (r?.ok) setDialog(null)
          }}
        />
      )}
      {(dialog === 'resolve' || dialog === 'close') && (
        <ReasonDialog
          title={dialog === 'resolve' ? `Resolve ${c.id}` : `Close ${c.id}`}
          intro={dialog === 'resolve' ? 'A resolved case opens again when the customer answers. Close it once the customer is happy.' : 'A closed case cannot change again.'}
          reasons={C.CLOSE_REASONS}
          initial={c.resolution?.reason}
          confirmLabel={dialog === 'resolve' ? 'Resolve' : 'Close case'}
          notesLabel="Resolution note"
          tone={dialog === 'close' && open ? 'danger' : undefined}
          onClose={() => setDialog(null)}
          onSave={(reason, note) => {
            const r = run((s, b) => (dialog === 'resolve' ? C.resolveCase(s, c.id, { reason, note }, b) : C.closeCase(s, c.id, { reason, note }, b)))
            if (r?.ok) setDialog(null)
          }}
        />
      )}
      {dialog === 'refund' && pay && (
        <RefundDialog
          pay={pay}
          onClose={() => setDialog(null)}
          onSave={(amount, reason) => {
            const r = run((s, b) => C.refundForCase(s, c.id, amount, reason, b))
            if (r?.ok) setDialog(null)
          }}
        />
      )}
    </>
  )
}

export default function CasesModule({ state: raw, update, user, navigate, path, query, openPlatform }) {
  const state = useSynced(raw, update)
  const [id] = path.split('/')
  if (id) return <CasePage state={state} update={update} user={user} navigate={navigate} caseId={decodeURIComponent(id)} openPlatform={openPlatform} />
  return <CaseList state={state} update={update} user={user} navigate={navigate} query={query} />
}
