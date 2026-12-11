// Store: the work of a store associate. Click and collect orders (ready, customer here, handed over) and the operations of
// the store tablet (count stock, take a return, close the till, register a pharmacy patient), each with its history.
// Every operation runs the real engine (src/lab/brightmart-ops.js), so it changes the systems behind the APIs and writes
// log lines in Runtime Manager. The history is kept in the shared practice state as state.store.records.
// Routes: '' click and collect, 'counts' | 'returns' | 'tills' | 'pharmacy' the history of one operation,
// 'collect/<order>' one order, '<tab>/<record id>' one operation that was run.
//
// The pieces shared with the partner modules (wholesale.jsx, supply.jsx) are exported from here: running an operation
// into a history, the form of an operation, the page of one run and the "where it went" of the event log.
import { useState } from 'react'
import { operationOf } from '../../../lab/brightmart-ops.js'
import { advanceShipment, nextStepOf, timeline as orderTimeline } from '../../../lab/brightmart-control.js'
import { addNote, money, omsOrders, statusLabel, when } from '../../../lab/brightmart-sor.js'
import { canOpen } from '../auth.js'
import ShelfLabels from './shelf-labels.jsx'
import { Button, DataTable, Dialog, EmptyState, FormField, formatDateTime, ListReport, NumberInput, ObjectPage, Page, Select, StatusBadge, Tabs, TextArea, TextInput, Timeline, useConfirm, useToast } from '../ui.jsx'

// ---------- the event log of another part of the lab, when it is there ----------

const EVENT_MODULES = import.meta.glob('../../../lab/brightmart-events.js', { eager: true })

// The events of the shared event log for { orderId } | { sku } | { customerId }, as timeline items. [] when there is none.
export function loggedEvents(state, key) {
  const fn = Object.values(EVENT_MODULES)[0]?.eventsFor
  if (typeof fn !== 'function') return []
  let list = []
  try {
    list = fn(state, key)
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const text = (x) => (typeof x === 'string' || typeof x === 'number' ? String(x) : '')
  return list.map((e, i) => {
    const copies = Array.isArray(e?.copies) ? e.copies : []
    const bad = copies.some((c) => c?.status === 'dead' || c?.status === 'retrying')
    const waiting = copies.some((c) => c?.status === 'waiting')
    return {
      id: `log-${text(e?.id) || i}`,
      kind: 'event',
      title: text(e?.title) || 'Business event',
      text: copies.length ? `Sent to ${copies.length} system${copies.length === 1 ? '' : 's'}: ${copies.map((c) => `${text(c?.name) || text(c?.system)} (${text(c?.statusText) || text(c?.status)})`).join(', ')}.` : undefined,
      author: text(e?.source?.app) || text(e?.source?.system) || text(e?.topic) || 'Event backbone',
      when: typeof e?.t === 'number' ? when(e.t) : text(e?.when) || undefined,
      tone: bad ? 'danger' : waiting ? 'warning' : undefined,
    }
  })
}

// ---------- operations into a history ----------

const KEEP = 200
export const resultOf = (rec) => (rec.ok ? 'Completed' : rec.hops?.some((h) => h.ok) ? 'Partly done' : 'Failed')
const RESULT_TONE = { Completed: 'success', 'Partly done': 'warning', Failed: 'danger' }
export const ResultBadge = ({ rec }) => <StatusBadge tone={RESULT_TONE[resultOf(rec)]}>{resultOf(rec)}</StatusBadge>
export const recordsIn = (state, ns, list = 'records') => state?.[ns]?.[list] ?? []

// Runs the operation opId of brightmart-ops.js with values on state and keeps the run in state[ns].records.
// Returns { state, record, result }; record is null when the input was refused before anything was sent.
// list: the array of state[ns] it goes to; shape(record, result) adds fields of the caller.
export function runIntoHistory(state, ns, { opId, values, prefix, user, meta = {}, list = 'records', shape }) {
  const op = operationOf(opId)
  if (!op) return { state, record: null, result: { ok: false, summary: 'This operation is not available.' } }
  const result = op.run(state, values)
  if (!result.hops?.length) return { state, record: null, result }
  const box = state[ns] ?? {}
  const seq = (box.seq ?? 0) + 1
  const base = {
    id: `${prefix}-${String(seq).padStart(4, '0')}`,
    op: opId,
    title: op.title,
    values: { ...Object.fromEntries(op.fields.map((f) => [f.key, f.default])), ...values },
    meta,
    ok: result.ok,
    summary: result.summary,
    hops: result.hops,
    records: result.records ?? [],
    apps: result.apps ?? [],
    t: state.clock,
    at: new Date().toISOString(),
    by: user.user,
    byName: user.name,
    notes: [],
  }
  const record = shape ? { ...base, ...shape(base, result) } : base
  const next = result.state
  return { state: { ...next, [ns]: { ...(next[ns] ?? {}), seq, [list]: [...(next[ns]?.[list] ?? []), record].slice(-KEEP) } }, record, result }
}

// Adds a note of user to the record id of state[ns].records.
export function noteRecord(state, ns, id, text, user, list = 'records') {
  const box = state[ns] ?? {}
  const records = (box[list] ?? []).map((r) => (r.id === id ? { ...r, notes: [...(r.notes ?? []), { text: String(text).slice(0, 1000), by: user.name, at: new Date().toISOString(), t: state.clock }] } : r))
  return { ...state, [ns]: { ...box, [list]: records } }
}

// The label of a value of an operation field: the option's label for a select
export function valueText(op, key, value) {
  const f = op?.fields.find((x) => x.key === key)
  const o = f?.options?.find((x) => String(x.value) === String(value))
  return o ? o.label : value === '' || value === undefined || value === null ? '-' : String(value)
}

// ---------- the form of an operation ----------

// A dialog with the fields of the operation. locked: { key: value } shown and not editable. choices: { key: options } a
// select instead of the operation's own input. onSubmit(values) runs it; the dialog closes when it returns true.
export function OperationDialog({ open, opId, title, initial, locked, choices, hints, submitLabel, onClose, onSubmit }) {
  if (!open) return null
  return <OperationForm opId={opId} title={title} initial={initial} locked={locked} choices={choices} hints={hints} submitLabel={submitLabel} onClose={onClose} onSubmit={onSubmit} />
}

function OperationForm({ opId, title, initial = {}, locked = {}, choices = {}, hints = {}, submitLabel, onClose, onSubmit }) {
  const op = operationOf(opId)
  const [values, setValues] = useState(() => ({ ...Object.fromEntries((op?.fields ?? []).map((f) => [f.key, f.default])), ...initial, ...locked }))
  const formId = `op-${opId}`
  if (!op) return null
  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }))
  const submit = (e) => {
    e.preventDefault()
    if (onSubmit({ ...values, ...locked })) onClose()
  }
  return (
    <Dialog
      open
      title={title ?? op.title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form={formId}>
            {submitLabel ?? op.title}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit}>
        <p className="ent-muted">{op.blurb}</p>
        {op.fields.map((f) => {
          const value = values[f.key] ?? ''
          let input
          if (f.key in locked) input = <TextInput value={valueText(op, f.key, locked[f.key])} readOnly disabled />
          else if (choices[f.key]) input = <Select value={String(value)} onChange={set(f.key)} options={choices[f.key]} />
          else if (f.type === 'select') input = <Select value={String(value)} onChange={set(f.key)} options={f.options ?? []} />
          else if (f.type === 'number') input = <NumberInput value={value} onChange={set(f.key)} step="any" />
          else if (f.type === 'textarea') input = <TextArea rows={3} value={value} onChange={set(f.key)} />
          else if (f.type === 'date') input = <TextInput type="date" value={value} onChange={set(f.key)} />
          else input = <TextInput value={value} onChange={set(f.key)} />
          return (
            <FormField key={f.key} label={f.label} hint={typeof hints[f.key] === 'function' ? hints[f.key]({ ...values, ...locked }) : hints[f.key]} required={!(f.key in locked)}>
              {input}
            </FormField>
          )
        })}
      </form>
    </Dialog>
  )
}

// ---------- the page of one run ----------

export function HopsTable({ hops = [] }) {
  return (
    <DataTable
      columnChooser={false}
      pageSize={0}
      rowKey="n"
      rows={hops.map((h, n) => ({ ...h, n: n + 1 }))}
      emptyText="Nothing was sent."
      columns={[
        { key: 'n', label: 'Step', align: 'end', width: 64 },
        { key: 'from', label: 'From', mono: true },
        { key: 'to', label: 'To', mono: true },
        { key: 'what', label: 'What happened' },
        { key: 'kind', label: 'How', render: (h) => (h.sim ? 'Written by the system' : 'API call'), sortValue: (h) => (h.sim ? 1 : 0) },
        { key: 'ok', label: 'Result', render: (h) => <StatusBadge tone={h.ok ? 'success' : 'danger'}>{h.ok ? 'OK' : 'Failed'}</StatusBadge>, sortValue: (h) => (h.ok ? 1 : 0) },
      ]}
    />
  )
}

export function WrittenTable({ records = [] }) {
  return (
    <DataTable
      columnChooser={false}
      pageSize={0}
      rowKey="n"
      rows={records.map((r, n) => ({ ...r, n }))}
      emptyText="No system kept a record of this run."
      columns={[
        { key: 'product', label: 'System' },
        { key: 'text', label: 'Record', mono: true },
      ]}
    />
  )
}

// The timeline of a run: its notes and one system event per step, newest first
export function runTimeline(rec, extra = []) {
  const notes = (rec.notes ?? []).map((n, i) => ({ id: `note-${i}`, kind: 'note', title: n.text, author: n.by, when: n.t ? when(n.t) : formatDateTime(n.at), sortAt: (n.t ?? rec.t) + 0.5 + i / 1000 }))
  const steps = (rec.hops ?? []).map((h, i) => ({ id: `hop-${i}`, kind: 'event', title: h.what, author: `${h.from} to ${h.to}`, when: when(rec.t), tone: h.ok ? undefined : 'danger', sortAt: rec.t + (i + 1) / 1000 }))
  const started = { id: 'start', kind: 'event', title: `${rec.title} started by ${rec.byName}`, author: 'Brightmart', when: when(rec.t), sortAt: rec.t }
  return [...notes, ...steps, started].sort((a, b) => b.sortAt - a.sortAt).concat(extra)
}

// Buttons to the logs of the apps the run went through, and the systems it wrote to. Nothing without openPlatform.
export function PlatformButtons({ rec, openPlatform }) {
  if (!openPlatform) return null
  const apps = rec.apps ?? []
  const products = [...new Set((rec.records ?? []).map((r) => r.product).filter(Boolean))]
  if (!apps.length && !products.length) return <p className="ent-muted">This run wrote no log lines.</p>
  return (
    <div className="ent-actions">
      {apps.map((a) => (
        <Button key={`a-${a}`} size="sm" icon="external" onClick={() => openPlatform({ product: 'Runtime Manager', app: a, tab: 'Logs' })}>
          Logs of {a}
        </Button>
      ))}
      {products.map((p) => (
        <Button key={`p-${p}`} size="sm" variant="ghost" icon="external" onClick={() => openPlatform({ product: p })}>
          Open {p}
        </Button>
      ))}
    </div>
  )
}

// The object page of one run. facts and sections are added to the standard ones; actions are the header actions.
export function RunPage({ rec, title, subtitle, facts = [], kpis, sections = [], actions, onAddNote, openPlatform, extraEvents = [] }) {
  const op = operationOf(rec.op)
  const failed = (rec.hops ?? []).filter((h) => !h.ok).length
  return (
    <ObjectPage
      title={title ?? `${rec.title} ${rec.id}`}
      subtitle={subtitle ?? rec.summary}
      status={[{ label: resultOf(rec), tone: RESULT_TONE[resultOf(rec)] }]}
      actions={actions}
      facts={[{ label: 'Reference', value: <span className="ent-mono">{rec.id}</span> }, ...facts, { label: 'Done by', value: rec.byName }, { label: 'When', value: when(rec.t) }]}
      kpis={
        kpis ?? [
          { label: 'Steps', value: rec.hops.length },
          { label: 'Failed steps', value: failed, tone: failed ? 'danger' : 'neutral' },
          { label: 'Systems written', value: new Set(rec.records.map((r) => r.product)).size },
        ]
      }
      sections={[
        {
          id: 'details',
          title: 'Details',
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rowKey="key"
              rows={(op?.fields ?? []).map((f) => ({ key: f.key, label: f.label, value: valueText(op, f.key, rec.values[f.key]) }))}
              columns={[
                { key: 'label', label: 'Field', sortable: false },
                { key: 'value', label: 'Value', sortable: false },
              ]}
            />
          ),
        },
        ...sections,
        { id: 'route', title: 'Where it went', count: rec.hops.length, content: <HopsTable hops={rec.hops} />, actions: <PlatformButtons rec={rec} openPlatform={openPlatform} /> },
        { id: 'written', title: 'Records in the systems', count: rec.records.length, content: <WrittenTable records={rec.records} /> },
        { id: 'history', title: 'History', count: (rec.notes?.length ?? 0) + rec.hops.length + 1 + extraEvents.length, content: <Timeline items={runTimeline(rec, extraEvents)} onAddNote={onAddNote} emptyText="Nothing has happened yet." /> },
      ]}
    />
  )
}

export function NotFoundPage({ what, onBack, backLabel }) {
  return (
    <Page title={`${what} not found`} width="narrow">
      <EmptyState title={`There is no ${what.toLowerCase()} here`} text="It may have been removed when the practice environment was reset, or the link is incomplete." action={<Button onClick={onBack}>{backLabel}</Button>} />
    </Page>
  )
}

// ---------- the store ----------

const OPS = {
  counts: { opId: 'stock-count', prefix: 'SC', name: 'Stock counts', single: 'Stock count', button: 'Count stock' },
  returns: { opId: 'store-return', prefix: 'RT', name: 'Returns', single: 'Return', button: 'Take a return' },
  tills: { opId: 'close-till', prefix: 'TC', name: 'Till closings', single: 'Till closing', button: 'Close the till' },
  pharmacy: { opId: 'pharmacy-registration', prefix: 'PR', name: 'Pharmacy registrations', single: 'Pharmacy registration', button: 'Register a patient' },
}
const TABS = [{ id: 'collect', label: 'Click and collect' }, ...Object.entries(OPS).map(([id, o]) => ({ id, label: o.name })), { id: 'labels', label: 'Shelf labels' }]
const tabOfOp = (opId) => Object.keys(OPS).find((k) => OPS[k].opId === opId)

const atStore = (o) => o.fulfilment === 'pickup' || o.fulfilment === 'curbside'
// the steps of an order a store associate does; the others are done by the warehouse and the systems
const STORE_STEPS = { ready: 'Mark ready for pickup', here: 'Customer is here', collect: 'Hand over' }
const stageOf = (o) => (o.status === 'CANCELLED' || o.status === 'RETURNED' ? 'Closed' : o.status === 'DELIVERED' ? 'Collected' : o.status === 'READY' ? 'Ready for pickup' : 'To prepare')
const STAGE_TONE = { 'To prepare': 'info', 'Ready for pickup': 'accent', Collected: 'success', Closed: 'neutral' }

function useStoreActions({ state, update, user }) {
  const toast = useToast()
  const confirm = useConfirm()
  const allowed = canOpen(user, 'store')
  const refuse = () => toast('Your role may not do this in the store.', 'error')

  const run = (tab, values) => {
    if (!allowed) {
      refuse()
      return null
    }
    const o = OPS[tab]
    const r = runIntoHistory(state, 'store', { opId: o.opId, values, prefix: o.prefix, user })
    if (!r.record) {
      toast(r.result.summary || 'Nothing was done.', 'error')
      return null
    }
    update(() => r.state)
    toast(r.result.summary, r.result.ok ? 'success' : 'error')
    return r.record
  }
  const step = async (order) => {
    if (!allowed) return refuse()
    const next = nextStepOf(state, order)
    if (!next || !STORE_STEPS[next.id]) return toast('The store has nothing to do for this order now.', 'warning')
    if (next.id === 'collect' && !(await confirm({ title: `Hand over order ${order.orderId}?`, message: 'Check the name on the order and the pickup code. The order is closed as collected; this cannot be undone here.', confirmLabel: 'Hand over' }))) return
    const r = advanceShipment(state, order.orderId)
    if (r.ok) update(() => r.state)
    toast(r.message, r.ok ? 'success' : 'error')
  }
  const note = (order, text) => {
    if (!allowed) return refuse()
    const r = addNote(state, order.orderId, text)
    if (r.ok) update(() => r.state)
    toast(r.ok ? 'Note posted.' : r.message, r.ok ? 'success' : 'error')
  }
  const noteRun = (rec, text) => {
    if (!allowed) return refuse()
    update((s) => noteRecord(s, 'store', rec.id, text, user))
    toast('Note posted.', 'success')
  }
  return { allowed, run, step, note, noteRun }
}

function CollectList({ state, actions, navigate, query, tabs }) {
  const rows = omsOrders(state)
    .filter(atStore)
    .map((o) => {
      const next = nextStepOf(state, o)
      return { ...o, stage: stageOf(o), type: o.fulfilment === 'curbside' ? 'Curbside' : 'In store', units: (o.items ?? []).reduce((n, i) => n + (Number(i.qty) || 0), 0), next, nextText: next ? (STORE_STEPS[next.id] ?? `Waiting: ${next.title}`) : '-' }
    })
  return (
    <ListReport
      id="store-collect"
      title="Store"
      subtitle="Click and collect orders of the store and the operations of the store tablet."
      headerContent={tabs}
      rows={rows}
      rowKey="orderId"
      initialVariant={query.get('view') ?? undefined}
      variants={[
        { id: 'to-prepare', name: 'To prepare', filters: { stage: 'To prepare' } },
        { id: 'ready', name: 'Ready for pickup', filters: { stage: 'Ready for pickup' } },
        { id: 'collected', name: 'Collected', filters: { stage: 'Collected' }, sort: { key: 'placedAt', dir: 'desc' } },
      ]}
      filters={[
        { key: 'stage', label: 'Stage', options: ['To prepare', 'Ready for pickup', 'Collected', 'Closed'] },
        { key: 'type', label: 'Pickup', options: ['In store', 'Curbside'] },
      ]}
      searchPlaceholder="Order or customer"
      searchText={(o) => `${o.orderId} ${o.customer}`}
      onRowClick={(o) => navigate(`collect/${o.orderId}`)}
      rowActions={(o) => [{ label: o.next && STORE_STEPS[o.next.id] ? STORE_STEPS[o.next.id] : 'No store step', disabled: !actions.allowed || !o.next || !STORE_STEPS[o.next.id], onClick: () => actions.step(o) }]}
      emptyText={rows.length ? undefined : 'No click and collect orders yet. Orders placed in the web shop or the mobile app for pickup show here.'}
      columns={[
        { key: 'orderId', label: 'Order', mono: true },
        { key: 'customer', label: 'Customer' },
        { key: 'type', label: 'Pickup' },
        { key: 'units', label: 'Units', align: 'end' },
        { key: 'total', label: 'Total', align: 'end', render: (o) => money(o.total), sortValue: (o) => Number(o.total) || 0 },
        { key: 'stage', label: 'Stage', render: (o) => <StatusBadge tone={o.hold ? 'warning' : STAGE_TONE[o.stage]}>{o.hold ? 'On hold' : statusLabel(o)}</StatusBadge> },
        { key: 'nextText', label: 'Next step' },
        { key: 'placedAt', label: 'Placed', render: (o) => when(o.placedAt), nowrap: true },
      ]}
    />
  )
}

function CollectPage({ state, orderId, actions, navigate }) {
  const order = omsOrders(state).find((o) => o.orderId === orderId && atStore(o))
  if (!order) return <NotFoundPage what="Click and collect order" onBack={() => navigate('')} backLabel="All click and collect orders" />
  const next = nextStepOf(state, order)
  const storeStep = next && STORE_STEPS[next.id]
  const units = (order.items ?? []).reduce((n, i) => n + (Number(i.qty) || 0), 0)
  const stages = orderTimeline(state, order)
  const events = [
    ...(order.notes ?? []).map((n, i) => ({ id: `n-${i}`, kind: 'note', title: n.text ?? String(n), author: n.by, when: n.t ? when(n.t) : undefined, sortT: n.t ?? 0 })),
    ...stages.filter((x) => x.done).map((x) => ({ id: `s-${x.id}`, kind: 'event', title: x.title, text: x.what || undefined, author: 'Brightmart', when: x.t ? when(x.t) : undefined, sortT: x.t ?? 0 })),
  ].sort((a, b) => b.sortT - a.sortT)
  const logged = loggedEvents(state, { orderId })
  return (
    <ObjectPage
      title={`Order ${order.orderId}`}
      subtitle={`${order.customer}, ${order.fulfilment === 'curbside' ? 'curbside pickup' : 'pickup in the store'}`}
      status={[{ label: order.hold ? 'On hold' : statusLabel(order), tone: order.hold ? 'warning' : STAGE_TONE[stageOf(order)] }]}
      actions={
        <>
          <Button onClick={() => navigate('')}>All orders</Button>
          <Button variant="primary" disabled={!actions.allowed || !storeStep} onClick={() => actions.step(order)}>
            {storeStep ?? 'No store step now'}
          </Button>
        </>
      }
      facts={[
        { label: 'Customer', value: order.customer },
        { label: 'Placed', value: when(order.placedAt) },
        { label: 'Pickup', value: order.fulfilment === 'curbside' ? 'Curbside' : 'In store' },
        { label: 'Next step', value: next ? (storeStep ?? `Waiting: ${next.title}`) : 'None' },
      ]}
      kpis={[
        { label: 'Units', value: units },
        { label: 'Total', value: money(order.total) },
        { label: 'Lines', value: (order.items ?? []).length },
      ]}
      sections={[
        {
          id: 'items',
          title: 'Items',
          count: (order.items ?? []).length,
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rowKey="sku"
              rows={order.items ?? []}
              emptyText="This order has no lines."
              columns={[
                { key: 'sku', label: 'Article', mono: true },
                { key: 'name', label: 'Name', render: (i) => i.name ?? i.sku },
                { key: 'qty', label: 'Quantity', align: 'end' },
                { key: 'price', label: 'Price', align: 'end', render: (i) => (i.price === undefined ? '-' : money(i.price)) },
              ]}
            />
          ),
        },
        {
          id: 'stages',
          title: 'Stages',
          count: stages.length,
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rowKey="id"
              rows={stages}
              columns={[
                { key: 'title', label: 'Stage', sortable: false },
                { key: 'state', label: 'State', sortable: false, render: (x) => <StatusBadge tone={x.done ? 'success' : x.next ? 'info' : 'neutral'}>{x.done ? 'Done' : x.next ? 'Next' : 'Later'}</StatusBadge> },
                { key: 't', label: 'When', sortable: false, render: (x) => (x.t ? when(x.t) : '-') },
                { key: 'what', label: 'Details', sortable: false, render: (x) => x.what || '-' },
              ]}
            />
          ),
        },
        { id: 'history', title: 'History', count: events.length + logged.length, content: <Timeline items={[...events, ...logged]} onAddNote={actions.allowed ? (text) => actions.note(order, text) : undefined} emptyText="Nothing has happened to this order yet." /> },
      ]}
    />
  )
}

const COLUMNS = {
  counts: [
    { key: 'storeId', label: 'Store', render: (r) => r.values.storeId },
    { key: 'sku', label: 'Product', mono: true, render: (r) => r.values.sku },
    { key: 'qty', label: 'Units counted', align: 'end', render: (r) => r.values.qty, sortValue: (r) => Number(r.values.qty) },
  ],
  returns: [
    { key: 'orderId', label: 'Order', mono: true, render: (r) => r.values.orderId },
    { key: 'customerId', label: 'Customer', render: (r) => r.values.customerId },
    { key: 'amount', label: 'Refund', align: 'end', render: (r) => money(r.values.amount), sortValue: (r) => Number(r.values.amount) },
    { key: 'reason', label: 'Reason', render: (r) => r.values.reason },
  ],
  tills: [
    { key: 'storeId', label: 'Store', render: (r) => r.values.storeId },
    { key: 'tickets', label: 'Receipts', align: 'end', render: (r) => r.values.tickets, sortValue: (r) => Number(r.values.tickets) },
    { key: 'revenue', label: 'Takings', align: 'end', render: (r) => money(r.values.revenue), sortValue: (r) => Number(r.values.revenue) },
  ],
  pharmacy: [
    { key: 'name', label: 'Patient', render: (r) => `${r.values.last}, ${r.values.first}` },
    { key: 'birthDate', label: 'Date of birth', render: (r) => r.values.birthDate },
    { key: 'mrn', label: 'Record number', mono: true, render: (r) => r.summary.match(/MRN (\d+)/)?.[1] ?? '-' },
  ],
}

function RecordList({ state, tab, actions, navigate, query, tabs, onNew }) {
  const o = OPS[tab]
  const rows = recordsIn(state, 'store')
    .filter((r) => r.op === o.opId)
    .map((r) => ({ ...r, result: resultOf(r) }))
    .reverse()
  return (
    <ListReport
      id={`store-${tab}`}
      title="Store"
      subtitle={operationOf(o.opId)?.blurb}
      headerContent={tabs}
      actions={
        <Button variant="primary" icon="plus" disabled={!actions.allowed} onClick={() => onNew({})}>
          {o.button}
        </Button>
      }
      rows={rows}
      initialVariant={query.get('view') ?? undefined}
      variants={[{ id: 'failed', name: 'Not completed', filters: { problem: true } }]}
      filters={[
        { key: 'result', label: 'Result', options: ['Completed', 'Partly done', 'Failed'] },
        { key: 'problem', label: 'Not completed', type: 'toggle', get: (r) => !r.ok },
        { key: 'byName', label: 'Done by', options: [...new Set(rows.map((r) => r.byName))] },
      ]}
      searchPlaceholder="Reference, product, order or text"
      searchText={(r) => `${r.id} ${Object.values(r.values).join(' ')} ${r.summary}`}
      onRowClick={(r) => navigate(`${tab}/${r.id}`)}
      rowActions={(r) => [{ label: 'Do again', disabled: !actions.allowed, onClick: () => onNew(r.values) }]}
      emptyText={rows.length ? undefined : `No ${o.name.toLowerCase()} yet. Use "${o.button}" to do the first one.`}
      columns={[
        { key: 'id', label: 'Reference', mono: true },
        { key: 't', label: 'When', render: (r) => when(r.t), nowrap: true },
        ...COLUMNS[tab],
        { key: 'result', label: 'Result', render: (r) => <ResultBadge rec={r} /> },
        { key: 'byName', label: 'Done by' },
        { key: 'summary', label: 'Outcome', hidden: true },
      ]}
    />
  )
}

export default function StoreModule({ state, update, user, navigate, path, query, openPlatform }) {
  const actions = useStoreActions({ state, update, user })
  const [form, setForm] = useState(null) // { tab, initial }
  const [first, second] = path.split('/')
  const tab = TABS.some((t) => t.id === first) ? first : 'collect'
  const tabs = <Tabs label="Store" value={tab} onChange={(id) => navigate(id === 'collect' ? '' : id)} tabs={TABS.map((t) => (!OPS[t.id] ? t : { ...t, count: recordsIn(state, 'store').filter((r) => r.op === OPS[t.id].opId).length || undefined }))} />
  const dialog = form && (
    <OperationDialog
      open
      opId={OPS[form.tab].opId}
      initial={form.initial}
      onClose={() => setForm(null)}
      onSubmit={(values) => {
        const rec = actions.run(form.tab, values)
        if (rec) navigate(`${form.tab}/${rec.id}`)
        return Boolean(rec)
      }}
    />
  )

  let content
  if (first === 'collect' && second) content = <CollectPage state={state} orderId={decodeURIComponent(second)} actions={actions} navigate={navigate} />
  else if (OPS[first] && second) {
    const rec = recordsIn(state, 'store').find((r) => r.id === decodeURIComponent(second) && tabOfOp(r.op) === first)
    content = rec ? (
      <RunPage
        rec={rec}
        title={`${OPS[first].single} ${rec.id}`}
        openPlatform={openPlatform}
        onAddNote={actions.allowed ? (text) => actions.noteRun(rec, text) : undefined}
        extraEvents={rec.op === 'store-return' ? loggedEvents(state, { orderId: rec.values.orderId }) : rec.op === 'stock-count' ? loggedEvents(state, { sku: rec.values.sku }) : []}
        actions={
          <>
            <Button onClick={() => navigate(first)}>All {OPS[first].name.toLowerCase()}</Button>
            <Button variant="primary" disabled={!actions.allowed} onClick={() => setForm({ tab: first, initial: rec.values })}>
              Do again
            </Button>
          </>
        }
      />
    ) : (
      <NotFoundPage what={OPS[first].single} onBack={() => navigate(first)} backLabel={`All ${OPS[first].name.toLowerCase()}`} />
    )
  } else if (tab === 'labels') content = <ShelfLabels state={state} update={update} user={user} tabs={tabs} />
  else if (tab === 'collect') content = <CollectList state={state} actions={actions} navigate={navigate} query={query} tabs={tabs} />
  else content = <RecordList state={state} tab={tab} actions={actions} navigate={navigate} query={query} tabs={tabs} onNew={(initial) => setForm({ tab, initial })} />

  return (
    <>
      {content}
      {dialog}
    </>
  )
}
