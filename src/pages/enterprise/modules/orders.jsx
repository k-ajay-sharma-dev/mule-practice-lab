// Orders: every order of the web shop, the mobile app and the partner portal, as order management holds it. A list
// report with saved views (Open, New, On hold, Express, Click and collect, In transit, Returns, Cancelled, Wholesale) and
// an object page per order. A shop order shows its items, payment, fulfilment, shipment journey, holds and a timeline of
// staff notes and system events; a wholesale order (WO-5001 and up, state.wholesale.orders, placed by the b2b-order
// operation) shows the trade account, sold-to party, trade price by the case, the SAP sales order and its events.
// Routes: '' list report, '<orderId>' object page. Every action is an engine call (src/lab), so a change shows in the web
// shop, the phone, SAP stock and the logs of the APIs in Runtime Manager.
import { useState } from 'react'
import { advanceShipment, carrierOf, nextStepOf, timeline } from '../../../lab/brightmart-control.js'
import { shopCall } from '../../../lab/brightmart-shop.js'
import { addNote, appStatus, cancelOrder, HOLD_REASONS, holdOrder, isUp, money, omsOrders, parcels, payments, refund, releaseOrder, statusLabel, togglePriority, when, wmsOrders } from '../../../lab/brightmart-sor.js'
import { serverOf, tablesOf, upgradeDatabases } from '../../../lab/platform-db.js'
import { TRADE_ACCOUNTS } from '../../../lab/platform-shop.js'
import { canOpen } from '../auth.js'
import { routeOf } from '../modules.js'
import { Button, DataTable, Dialog, EmptyState, FormField, Icon, KeyFacts, ListReport, Menu, NumberInput, ObjectPage, Page, Select, StatusBadge, statusTone, Timeline, useConfirm, useToast } from '../ui.jsx'
import { noteRecord, recordsIn } from './store.jsx'

// "Where this went": another part of the lab may add brightmart-events.js; without it the timeline shows what the order knows
const EVENTS = Object.values(import.meta.glob('../../../lab/brightmart-events.js', { eager: true }))[0] ?? {}
function eventsFor(state, key) {
  try {
    const list = typeof EVENTS.eventsFor === 'function' ? EVENTS.eventsFor(state, key) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

// ---------- who may do what ----------

const CSA = 'Customer service agent'
const FINANCE = 'Finance analyst'
const ADMIN = 'Operations administrator'
const RULES = {
  hold: { roles: [CSA, ADMIN], text: 'put orders on hold' },
  release: { roles: [CSA, ADMIN], text: 'release orders' },
  cancel: { roles: [CSA, ADMIN], text: 'cancel orders' },
  priority: { roles: [CSA, ADMIN], text: 'change the priority of orders' },
  note: { roles: [CSA, FINANCE, ADMIN], text: 'add notes' },
  refund: { roles: [CSA, FINANCE, ADMIN], text: 'refund payments' },
  return: { roles: [CSA, ADMIN], text: 'record returns' },
  advance: { roles: [CSA, ADMIN], text: 'move orders to their next step' },
}
const may = (user, action) => canOpen(user, 'orders') && Boolean(RULES[action]?.roles.includes(user?.role))

// Runs an engine action on the state shown, saves the new state when it went through and reports the message.
function useRun(state, update, user) {
  const toast = useToast()
  return (action, fn, ...args) => {
    if (!may(user, action)) {
      toast(`Your role (${user?.role}) may not ${RULES[action]?.text ?? 'do this'}.`, 'error')
      return null
    }
    let r
    try {
      r = fn(state, ...args)
    } catch (e) {
      r = { state, ok: false, message: `The action failed: ${e.message}` }
    }
    if (r?.ok) update(() => r.state)
    if (r?.message) toast(r.message, r.ok ? 'success' : 'error')
    return r
  }
}

// A return as the customer makes it in the shop: the same API calls, refund and mail
function returnOrder(state, orderId) {
  const r = shopCall(state, { type: 'return', orderId })
  if (r.ok) return { state: r.state, ok: true, message: `Order ${orderId} is returned. The refund goes back to the card.` }
  return { state, ok: false, message: `The return did not go through the APIs (${r.status || 'no answer'}${r.data?.message ? `: ${r.data.message}` : ''}). Look at the logs.` }
}

// ---------- the rows ----------

const CLOSED = ['CANCELLED', 'RETURNED', 'DELIVERED']
const atStore = (o) => o.fulfilment === 'pickup' || o.fulfilment === 'curbside'
const FULFILMENT = { delivery: 'Home delivery', ship: 'Parcel', pickup: 'Click and collect', curbside: 'Curbside pickup' }
const CHANNEL = { web: 'Web shop', mobile: 'Mobile app', partner: 'Partner portal' }
const fulfilmentName = (o) => (o.wholesale ? 'Trade delivery' : (FULFILMENT[o.fulfilment] ?? o.fulfilment ?? '-'))
const channelName = (o) => CHANNEL[o.channel ?? 'web'] ?? o.channel
const units = (o) => (o.items ?? []).reduce((n, i) => n + (Number(i.qty) || 0), 0)
const STATUSES = ['CONFIRMED', 'PICKING', 'READY', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED', 'RETURNED']
const STATUS_WORDS = { CONFIRMED: 'Confirmed', PICKING: 'Picking', READY: 'Ready for pickup', IN_TRANSIT: 'In transit', DELIVERED: 'Delivered or collected', CANCELLED: 'Cancelled', RETURNED: 'Returned' }

const safe = (fn, fallback) => {
  try {
    return fn()
  } catch {
    return fallback
  }
}

// ---------- wholesale orders (the partner portal) ----------

// the statuses the partner portal gives a trade order (wholesale.jsx), and how order management shows them
const TRADE_TONE = { CONFIRMED: 'info', 'NEEDS ATTENTION': 'warning', REJECTED: 'danger', 'CANCELLATION REQUESTED': 'warning', CANCELLED: 'neutral', DELIVERED: 'success' }
const TRADE_CLOSED = ['DELIVERED', 'CANCELLED', 'REJECTED']
const tradeWords = (s) => String(s ?? '').charAt(0) + String(s ?? '').slice(1).toLowerCase()
const accountOf = (o) => TRADE_ACCOUNTS.find((a) => a.id === o.customerId || a.name === o.partner) ?? null
const labelOf = (o) => (o.wholesale ? tradeWords(o.status) : statusLabel(o))
// a return whose refund waits for the payment provider is a warning (its label says "refund pending")
const toneOf = (o) => (o.wholesale ? (TRADE_TONE[o.status] ?? 'neutral') : o.refundPending ? 'warning' : statusTone(o.status))

// the SAP sales order of a trade order: the one that carries its number as the purchase order (PO) of the customer
const salesOrderOf = (state, o) => Object.values(state.sap?.orders ?? {}).find((x) => x.po === o.orderId || (o.salesOrder && x.vbeln === o.salesOrder)) ?? null

// the line of the order in the order database (brightmart-sql dbo.orders), or null
function databaseRow(state, orderId) {
  return safe(() => {
    const s = upgradeDatabases(structuredClone({ databases: state.databases }))
    return tablesOf(serverOf(s, 'brightmart-sql'))?.['dbo.orders']?.rows?.find((r) => r.order_id === orderId) ?? null
  }, null)
}

// a record of the partner portal as a row of order management
function tradeRow(state, r) {
  const qty = Number(r.qty) || 0
  const unit = Number.isFinite(r.unitPrice) ? r.unitPrice : null
  const items = [{ sku: r.sku, name: r.name ?? r.sku, qty, price: unit ?? (qty ? (r.total ?? 0) / qty : 0), listPrice: r.listPrice ?? null, caseQty: r.caseQty ?? null, cases: r.cases ?? null }]
  return {
    ...r,
    wholesale: true,
    orderId: r.orderId ?? r.id,
    placedAt: r.t,
    customer: r.partner,
    channel: 'partner',
    fulfilment: 'trade',
    items,
    total: Number(r.total) || 0,
    open: !TRADE_CLOSED.includes(r.status),
    units: qty,
    payment: null,
    next: null,
    hold: null,
    priority: false,
    notes: r.notes ?? [],
    salesOrder: r.salesOrder ?? salesOrderOf(state, r)?.vbeln ?? null,
  }
}
const tradeRows = (state) => safe(() => recordsIn(state, 'wholesale', 'orders').filter((r) => r.orderId).map((r) => tradeRow(state, r)), [])

function rowsOf(state) {
  const pays = new Map(safe(() => payments(state), []).map((p) => [p.orderId, p]))
  const shopRows = safe(() => omsOrders(state), []).map((o) => ({
    ...o,
    open: !CLOSED.includes(o.status),
    units: units(o),
    payment: pays.get(o.orderId) ?? null,
    next: safe(() => nextStepOf(state, o), null),
  }))
  return [...shopRows, ...tradeRows(state)].sort((a, b) => (b.placedAt ?? 0) - (a.placedAt ?? 0))
}

function StatusCell({ order }) {
  return (
    <>
      <StatusBadge tone={toneOf(order)}>{labelOf(order)}</StatusBadge>
      {order.hold && (
        <>
          {' '}
          <StatusBadge tone="warning">On hold</StatusBadge>
        </>
      )}
    </>
  )
}

const FILTERS = [
  { key: 'state', label: 'Open or closed', options: ['Open', 'Closed'], get: (o) => (o.open ? 'Open' : 'Closed') },
  { key: 'status', label: 'Status', options: [...STATUSES.map((s) => ({ value: s, label: STATUS_WORDS[s] })), ...['NEEDS ATTENTION', 'CANCELLATION REQUESTED', 'REJECTED'].map((s) => ({ value: s, label: `${tradeWords(s)} (wholesale)` }))] },
  { key: 'held', label: 'Hold', options: [{ value: 'yes', label: 'On hold' }, { value: 'no', label: 'Not on hold' }], get: (o) => (o.hold ? 'yes' : 'no') },
  { key: 'speed', label: 'Priority', options: [{ value: 'express', label: 'Express' }, { value: 'standard', label: 'Standard' }], get: (o) => (o.priority ? 'express' : 'standard') },
  { key: 'method', label: 'Fulfilment', options: [...Object.entries(FULFILMENT).map(([value, label]) => ({ value, label })), { value: 'trade', label: 'Trade delivery' }], get: (o) => o.fulfilment },
  { key: 'channelOf', label: 'Channel', options: Object.entries(CHANNEL).map(([value, label]) => ({ value, label })), get: (o) => o.channel ?? 'web' },
]
// the ids new, on-hold are the queues of the home page (work.js)
const VARIANTS = [
  { id: 'open', name: 'Open', filters: { state: 'Open' } },
  { id: 'new', name: 'New, not on hold', filters: { status: 'CONFIRMED', held: 'no' } },
  { id: 'on-hold', name: 'On hold', filters: { state: 'Open', held: 'yes' } },
  { id: 'express', name: 'Express', filters: { state: 'Open', speed: 'express' }, sort: { key: 'placedAt', dir: 'asc' } },
  { id: 'click-collect', name: 'Click and collect', filters: { state: 'Open', method: 'pickup' } },
  { id: 'in-transit', name: 'In transit', filters: { status: 'IN_TRANSIT' } },
  { id: 'returns', name: 'Returns', filters: { status: 'RETURNED' } },
  { id: 'cancelled', name: 'Cancelled', filters: { status: 'CANCELLED' } },
  { id: 'wholesale', name: 'Wholesale', filters: { channelOf: 'partner' } },
]

const COLUMNS = [
  { key: 'orderId', label: 'Order', mono: true, nowrap: true, sortValue: (o) => o.placedAt },
  { key: 'placedAt', label: 'Placed', nowrap: true, render: (o) => when(o.placedAt) },
  { key: 'customer', label: 'Customer' },
  { key: 'channel', label: 'Channel', render: channelName, sortValue: channelName },
  { key: 'fulfilment', label: 'Fulfilment', render: fulfilmentName, sortValue: fulfilmentName },
  { key: 'units', label: 'Units', align: 'end' },
  { key: 'total', label: 'Total', align: 'end', nowrap: true, render: (o) => money(o.total) },
  { key: 'status', label: 'Status', render: (o) => <StatusCell order={o} />, sortValue: (o) => `${o.hold ? 0 : 1}${STATUSES.indexOf(o.status)}` },
  { key: 'priority', label: 'Priority', render: (o) => (o.priority ? <StatusBadge tone="accent">Express</StatusBadge> : 'Standard'), sortValue: (o) => (o.priority ? 0 : 1) },
  { key: 'paymentStatus', label: 'Payment', render: (o) => (o.wholesale ? 'Invoice, 30 days' : o.payment ? <StatusBadge>{o.payment.status}</StatusBadge> : '-'), sortValue: (o) => (o.wholesale ? 'INVOICE' : (o.payment?.status ?? '')) },
  { key: 'customerId', label: 'Account', mono: true, hidden: true, render: (o) => o.customerId ?? '-' },
  { key: 'trackingId', label: 'Tracking', mono: true, hidden: true },
  { key: 'nextStep', label: 'Next step', hidden: true, render: (o) => o.next?.title ?? '-', sortValue: (o) => o.next?.title ?? '' },
  { key: 'salesOrder', label: 'SAP sales order', mono: true, hidden: true },
  { key: 'notesCount', label: 'Notes', align: 'end', hidden: true, render: (o) => o.notes.length, sortValue: (o) => o.notes.length },
]

// ---------- shared actions ----------

function useOrderActions({ state, update, user }) {
  const run = useRun(state, update, user)
  const confirm = useConfirm()
  const hold = async (o) => {
    const reason = await confirm({ title: `Put order ${o.orderId} on hold?`, message: 'The warehouse cannot pick a held order and it goes no further until it is released.', confirmLabel: 'Put on hold', input: { label: 'Reason', options: HOLD_REASONS, required: true, initial: HOLD_REASONS[0] } })
    if (reason) run('hold', holdOrder, o.orderId, reason)
  }
  const release = (o) => run('release', releaseOrder, o.orderId)
  const priority = (o) => run('priority', togglePriority, o.orderId)
  const cancel = async (o) => {
    const ok = await confirm({ title: `Cancel order ${o.orderId}?`, message: `The stock is released and ${money(o.total)} is refunded to the customer, who gets a mail. This cannot be undone.`, confirmLabel: 'Cancel order', cancelLabel: 'Keep order', tone: 'danger' })
    if (ok) run('cancel', cancelOrder, o.orderId, `Cancelled by ${user.name}`)
  }
  const giveBack = async (o) => {
    const ok = await confirm({ title: `Record a return of order ${o.orderId}?`, message: `The order is marked returned and ${money(o.total)} goes back to the card. This cannot be undone.`, confirmLabel: 'Record return', tone: 'danger' })
    if (ok) run('return', returnOrder, o.orderId)
  }
  return { run, hold, release, priority, cancel, giveBack }
}

// the engine (brightmart-sor.js) holds, releases and cancels the orders of the shop and the phone; a wholesale order
// has none of these, so they are not offered for it
const cancellable = (o) => !o.wholesale && ['CONFIRMED', 'PICKING'].includes(o.status)
const holdable = (o) => !o.wholesale && !CLOSED.includes(o.status) && o.status !== 'IN_TRANSIT' && !o.hold

// ---------- list report ----------

function OrderList({ state, update, user, navigate, query }) {
  const actions = useOrderActions({ state, update, user })
  const confirm = useConfirm()
  const toast = useToast()
  const rows = rowsOf(state)
  const omsUp = isUp(state, 'oms')

  // bulk: one engine call per order on the state the previous one left
  const many = (action, fn, list, done) => {
    if (!may(user, action)) return toast(`Your role (${user.role}) may not ${RULES[action].text}.`, 'error')
    let s = state
    const failed = []
    for (const o of list) {
      const r = safe(() => fn(s, o.orderId), { ok: false, message: `${o.orderId}: failed` })
      if (r.ok) s = r.state
      else failed.push(r.message)
    }
    const n = list.length - failed.length
    if (n) update(() => s)
    toast(failed.length ? `${n} of ${list.length} ${done}. ${failed[0]}` : `${n} order${n === 1 ? '' : 's'} ${done}.`, failed.length ? (n ? 'warning' : 'error') : 'success')
  }

  const bulkActions = [
    may(user, 'hold') && {
      label: 'Put on hold',
      disabled: (sel) => !sel.some(holdable),
      onClick: async (sel) => {
        const list = sel.filter(holdable)
        const reason = await confirm({ title: `Put ${list.length} order${list.length === 1 ? '' : 's'} on hold?`, message: 'Orders that are closed, in transit or already held are skipped.', confirmLabel: 'Put on hold', input: { label: 'Reason', options: HOLD_REASONS, required: true, initial: HOLD_REASONS[0] } })
        if (reason) many('hold', (s, id) => holdOrder(s, id, reason), list, 'put on hold')
      },
    },
    may(user, 'release') && {
      label: 'Release',
      disabled: (sel) => !sel.some((o) => o.hold),
      onClick: (sel) => many('release', releaseOrder, sel.filter((o) => o.hold), 'released'),
    },
    may(user, 'cancel') && {
      label: 'Cancel',
      tone: 'danger',
      disabled: (sel) => !sel.some(cancellable),
      onClick: async (sel) => {
        const list = sel.filter(cancellable)
        const ok = await confirm({ title: `Cancel ${list.length} order${list.length === 1 ? '' : 's'}?`, message: `Stock is released and ${money(list.reduce((n, o) => n + o.total, 0))} is refunded in all. Orders past picking are skipped. This cannot be undone.`, confirmLabel: 'Cancel orders', cancelLabel: 'Keep orders', tone: 'danger' })
        if (ok) many('cancel', (s, id) => cancelOrder(s, id, `Cancelled by ${user.name}`), list, 'cancelled')
      },
    },
  ].filter(Boolean)

  const rowActions = (o) =>
    [
      { label: 'Open', onClick: () => navigate(o.orderId) },
      may(user, 'hold') && holdable(o) && { label: 'Put on hold', onClick: () => actions.hold(o) },
      may(user, 'release') && o.hold && { label: 'Release', onClick: () => actions.release(o) },
      may(user, 'priority') && o.open && !o.wholesale && { label: o.priority ? 'Make standard' : 'Make express', onClick: () => actions.priority(o) },
      may(user, 'cancel') && cancellable(o) && { label: 'Cancel order', tone: 'danger', onClick: () => actions.cancel(o) },
    ].filter(Boolean)

  const held = rows.filter((o) => o.open && o.hold).length
  const trade = rows.filter((o) => o.wholesale && o.open).length
  return (
    <ListReport
      id="orders"
      title="Orders"
      subtitle={`${rows.filter((o) => o.open).length} open (${trade} wholesale), ${held} on hold. Orders of the web shop, the mobile app and the partner portal, from order management.`}
      rows={rows}
      rowKey="orderId"
      columns={COLUMNS}
      filters={FILTERS}
      variants={VARIANTS}
      initialVariant={query.get('view') ?? undefined}
      searchPlaceholder="Order, customer, account or tracking number"
      searchText={(o) => `${o.orderId} ${o.customer} ${o.customerId ?? ''} ${o.trackingId ?? ''} ${o.salesOrder ?? ''} ${labelOf(o)} ${o.wholesale ? `wholesale partner ${o.sku}` : ''}`}
      onRowClick={(o) => navigate(o.orderId)}
      rowActions={rowActions}
      bulkActions={bulkActions.length ? bulkActions : undefined}
      emptyText={rows.length ? 'No orders match the filters. Clear the filters to see all.' : 'No orders yet. Orders placed in the web shop, the mobile app or the partner portal show here.'}
      headerContent={!omsUp && <SystemDown name="Order management" />}
    />
  )
}

function SystemDown({ name }) {
  return (
    <div className="ent-alert ent-alert-error" role="alert">
      <Icon name="warning" />
      <span>{name} is stopped (see Backends in the console). You can look at the data, but changes are refused until it runs again.</span>
    </div>
  )
}

// ---------- object page ----------

const REFUND_REASONS = ['Goodwill', 'Damaged item', 'Late delivery', 'Missing item', 'Price adjustment']

function RefundDialog({ payment, onClose, onRefund }) {
  const left = Math.round((payment.captured - payment.refunded) * 100) / 100
  const [amount, setAmount] = useState(String(left))
  const [reason, setReason] = useState(REFUND_REASONS[0])
  const n = Number(amount)
  const error = !(n > 0) ? 'Enter an amount above 0.' : n > left ? `At most ${money(left)} can be refunded.` : null
  return (
    <Dialog
      open
      size="sm"
      title={`Refund ${payment.paymentId}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" type="submit" form="orders-refund" disabled={Boolean(error)}>
            Refund {error ? '' : money(n)}
          </Button>
        </>
      }
    >
      <form
        id="orders-refund"
        onSubmit={(e) => {
          e.preventDefault()
          if (!error) onRefund(n, reason)
        }}
      >
        <p>
          Captured {money(payment.captured)}, refunded so far {money(payment.refunded)}. The money goes back to the card {payment.card}. A refund cannot be undone.
        </p>
        <FormField label="Amount in EUR" required error={amount === '' ? null : error}>
          <NumberInput min="0.01" step="0.01" max={left} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </FormField>
        <FormField label="Reason" required>
          <Select value={reason} onChange={(e) => setReason(e.target.value)} options={REFUND_REASONS} />
        </FormField>
      </form>
    </Dialog>
  )
}

const stepState = (x) => (x.done ? { label: 'Done', tone: 'success' } : x.next ? { label: 'Next', tone: 'info' } : { label: 'Waiting', tone: 'neutral' })

// staff notes and what the systems did, newest first
function activityOf(state, o, pay, parcel, journey) {
  const items = []
  const at = (t) => (t === null || t === undefined ? -1 : Number(t) || 0)
  items.push({ id: 'placed', kind: 'event', t: o.placedAt, title: `Order placed in the ${channelName(o).toLowerCase()}`, text: `${o.units} unit${o.units === 1 ? '' : 's'}, ${money(o.total)}, ${fulfilmentName(o).toLowerCase()}.`, author: 'Order management' })
  for (const e of Object.values(o.journey ?? {})) items.push({ id: `j-${e.stage}`, kind: 'event', t: e.t, title: e.title, text: e.what, author: e.system, tone: e.blocked ? 'warning' : undefined })
  for (const x of journey.filter((j) => j.id === 'cancelled' || j.id === 'returned')) items.push({ id: x.id, kind: 'event', t: null, title: x.title, text: x.what, author: 'Order management', tone: 'danger' })
  if (o.hold) items.push({ id: 'hold', kind: 'event', t: o.hold.t, title: 'Put on hold', text: `Reason: ${o.hold.reason}.`, author: 'Order management', tone: 'warning' })
  for (const r of pay?.refunds ?? []) items.push({ id: `r-${r.id}`, kind: 'event', t: r.t, title: `Refund ${r.id} of ${money(r.amount)}`, text: `Reason: ${r.reason}.`, author: 'Payments' })
  for (const [i, sc] of (parcel?.scans ?? []).entries()) items.push({ id: `s-${i}`, kind: 'event', t: sc.t, title: `Carrier scan: ${sc.name}`, text: [sc.place, sc.signedBy && `signed by ${sc.signedBy}`].filter(Boolean).join(', '), author: parcel.carrier, tone: sc.scan === 'failed' ? 'warning' : undefined })
  for (const [i, x] of (o.substitutionLog ?? []).entries()) items.push({ id: `x-${i}`, kind: 'event', t: x.t, title: x.event?.title ?? `${x.name} out of stock`, text: x.event?.what, author: 'Warehouse', tone: 'warning' })
  for (const [i, n] of o.notes.entries()) items.push({ id: `n-${i}`, kind: 'note', t: n.t, title: n.text, author: n.by ?? 'Customer service' })
  for (const [i, e] of eventsFor(state, { orderId: o.orderId }).entries())
    items.push({ id: `e-${i}`, kind: 'event', t: e.t ?? null, title: e.title ?? e.what ?? e.text ?? 'System event', text: e.title ? (e.text ?? e.what) : undefined, author: e.system ?? e.app ?? e.to ?? 'Integration', tone: e.ok === false || e.failed ? 'danger' : undefined })
  return items.sort((a, b) => at(b.t) - at(a.t)).map((x) => ({ ...x, when: x.t === null || x.t === undefined ? undefined : when(x.t) }))
}

function OrderPage({ state, update, user, navigate, orderId, openPlatform }) {
  const actions = useOrderActions({ state, update, user })
  const [refunding, setRefunding] = useState(false)
  const o = rowsOf(state).find((x) => x.orderId === orderId)
  if (!o)
    return (
      <Page title="Order not found">
        <EmptyState title={`There is no order ${orderId}`} text="It may have been removed when the practice environment was reset." action={<Button onClick={() => navigate('')}>All orders</Button>} />
      </Page>
    )
  if (o.wholesale) return <TradeOrderPage state={state} user={user} navigate={navigate} o={o} run={actions.run} openPlatform={openPlatform} />

  const pay = o.payment
  const wms = safe(() => wmsOrders(state), []).find((x) => x.orderId === o.orderId) ?? null
  const parcel = safe(() => parcels(state), []).find((x) => x.orderId === o.orderId) ?? null
  const journey = safe(() => timeline(state, o), [])
  const next = o.next
  const left = pay ? Math.round((pay.captured - pay.refunded) * 100) / 100 : 0
  const customerLink = canOpen(user, 'customers') && o.customerId ? <a href={`#${routeOf('customers', o.customerId)}`}>{o.customer}</a> : o.customer

  const headerActions = (
    <>
      {may(user, 'hold') && holdable(o) && <Button onClick={() => actions.hold(o)}>Put on hold</Button>}
      {may(user, 'release') && o.hold && (
        <Button variant="primary" onClick={() => actions.release(o)}>
          Release hold
        </Button>
      )}
      {may(user, 'advance') && next && (
        <Button variant={o.hold ? 'secondary' : 'primary'} onClick={() => actions.run('advance', advanceShipment, o.orderId)} title={next.title}>
          Next step
        </Button>
      )}
      <Menu
        label="More"
        items={[
          may(user, 'priority') && o.open && { label: o.priority ? 'Make standard priority' : 'Make express priority', onClick: () => actions.priority(o) },
          may(user, 'refund') && pay && { label: 'Refund...', disabled: left <= 0, onClick: () => setRefunding(true) },
          may(user, 'return') && o.status === 'DELIVERED' && { label: 'Record a return...', tone: 'danger', onClick: () => actions.giveBack(o) },
          may(user, 'cancel') && cancellable(o) && { label: 'Cancel order...', tone: 'danger', onClick: () => actions.cancel(o) },
          openPlatform && { label: 'Logs of orders-sys-api', onClick: () => openPlatform({ product: 'Runtime Manager', app: 'orders-sys-api', tab: 'Logs' }) },
          { label: 'Back to all orders', onClick: () => navigate('') },
        ].filter(Boolean)}
      />
    </>
  )

  const sections = [
    {
      id: 'items',
      title: 'Items',
      count: o.items.length,
      content: (
        <>
          <DataTable
            columnChooser={false}
            pageSize={0}
            rowKey="sku"
            rows={o.items}
            emptyText="No items left on this order."
            columns={[
              { key: 'sku', label: 'Article', mono: true },
              { key: 'name', label: 'Name', render: (i) => (i.substitutedFor ? `${i.name} (substitute for ${i.substitutedFor})` : i.name) },
              { key: 'qty', label: 'Quantity', align: 'end' },
              { key: 'price', label: 'Price', align: 'end', render: (i) => money(i.price) },
              { key: 'line', label: 'Amount', align: 'end', render: (i) => money(i.price * i.qty), sortValue: (i) => i.price * i.qty },
            ]}
          />
          <KeyFacts
            items={[
              { label: 'Subtotal', value: money(o.subtotal ?? o.total) },
              { label: 'Discount', value: o.discount ? `${money(o.discount)}${o.promo ? ` (${o.promo})` : ''}` : '-' },
              { label: 'Delivery', value: money(o.delivery ?? 0) },
              { label: 'Total', value: <strong>{money(o.total)}</strong> },
            ]}
          />
        </>
      ),
    },
    {
      id: 'payment',
      title: 'Payment',
      actions: may(user, 'refund') && pay && (
        <Button size="sm" disabled={left <= 0} title={left <= 0 ? 'Nothing captured is left to refund' : undefined} onClick={() => setRefunding(true)}>
          Refund
        </Button>
      ),
      content: pay ? (
        <>
          <KeyFacts
            items={[
              { label: 'Payment', value: <span className="ent-mono">{pay.paymentId}</span> },
              { label: 'Status', value: <StatusBadge>{pay.status}</StatusBadge> },
              { label: 'Card', value: pay.card },
              { label: 'Authorised', value: money(pay.authorised) },
              { label: 'Captured', value: money(pay.captured) },
              { label: 'Refunded', value: money(pay.refunded) },
              { label: 'Left to refund', value: money(left) },
              { label: 'Provider', value: isUp(state, 'psp') ? 'Available' : <StatusBadge tone="danger">Stopped</StatusBadge> },
            ]}
          />
          <DataTable
            title="Refunds"
            columnChooser={false}
            pageSize={0}
            rows={pay.refunds}
            emptyText={pay.captured ? 'No refunds.' : 'No refunds. The money is captured when the goods leave the warehouse.'}
            columns={[
              { key: 'id', label: 'Refund', mono: true },
              { key: 'amount', label: 'Amount', align: 'end', render: (r) => money(r.amount) },
              { key: 'reason', label: 'Reason' },
              { key: 't', label: 'When', render: (r) => when(r.t) },
            ]}
          />
        </>
      ) : (
        <EmptyState title="No payment" text="The payment provider has no payment for this order." />
      ),
    },
    {
      id: 'fulfilment',
      title: 'Fulfilment',
      content: (
        <KeyFacts
          items={[
            { label: 'Method', value: fulfilmentName(o) },
            { label: 'Substitutes allowed', value: o.substitutions ? 'Yes' : 'No' },
            { label: 'Warehouse stage', value: wms ? (o.hold ? 'Held, not picked' : wms.stage) : o.status === 'CANCELLED' ? 'Cancelled' : '-' },
            { label: 'Wave', value: wms?.wave ?? '-' },
            { label: 'Lines picked', value: !wms ? '-' : wms.stage === 'shipped' ? 'All' : `${wms.picked.length} of ${wms.lines.length}` },
            { label: 'Cartons', value: wms?.cartons ?? '-' },
            { label: 'Weight', value: wms?.weight ? `${wms.weight} kg` : '-' },
            { label: 'SAP sales order', value: o.salesOrder ? <span className="ent-mono">{o.salesOrder}</span> : '-' },
          ]}
        />
      ),
    },
    {
      id: 'shipment',
      title: atStore(o) ? 'Pickup and journey' : 'Shipment and journey',
      count: journey.length,
      actions: may(user, 'advance') && next && (
        <Button size="sm" variant="primary" onClick={() => actions.run('advance', advanceShipment, o.orderId)}>
          Do next step
        </Button>
      ),
      content: (
        <>
          <KeyFacts
            items={[
              { label: atStore(o) ? 'Collected at' : 'Carrier', value: carrierOf(o) },
              { label: 'Tracking', value: o.trackingId ? <span className="ent-mono">{o.trackingId}</span> : '-' },
              { label: 'Parcel status', value: parcel ? <StatusBadge>{parcel.status}</StatusBadge> : atStore(o) ? 'No parcel, the customer collects' : '-' },
              { label: 'Next step', value: next ? next.title : 'None' },
            ]}
          />
          <DataTable
            title="Journey"
            columnChooser={false}
            pageSize={0}
            rows={journey}
            emptyText="The journey of this order is not known."
            columns={[
              { key: 'title', label: 'Step', sortable: false },
              { key: 'state', label: 'Status', sortable: false, render: (x) => <StatusBadge tone={stepState(x).tone}>{stepState(x).label}</StatusBadge> },
              { key: 't', label: 'When', sortable: false, nowrap: true, render: (x) => when(x.t) },
              { key: 'what', label: 'What happened', sortable: false, render: (x) => x.what || '-' },
            ]}
          />
          {o.hold && next && <p className="ent-muted">The order is on hold, so the next step is refused until the hold is released.</p>}
        </>
      ),
    },
    {
      id: 'holds',
      title: 'Holds',
      count: o.hold ? 1 : 0,
      actions: (
        <>
          {may(user, 'hold') && holdable(o) && (
            <Button size="sm" onClick={() => actions.hold(o)}>
              Put on hold
            </Button>
          )}
          {may(user, 'release') && o.hold && (
            <Button size="sm" variant="primary" onClick={() => actions.release(o)}>
              Release
            </Button>
          )}
        </>
      ),
      content: o.hold ? (
        <KeyFacts
          items={[
            { label: 'Reason', value: <StatusBadge tone="warning">{o.hold.reason}</StatusBadge> },
            { label: 'Since', value: when(o.hold.t) },
            { label: 'Effect', value: 'The warehouse cannot pick it and the order takes no next step.' },
          ]}
          columns={3}
        />
      ) : (
        <EmptyState icon="check" title="Not on hold" text={holdable(o) ? 'Put the order on hold to stop the warehouse while something is checked.' : 'This order can no longer be held.'} />
      ),
    },
    {
      id: 'activity',
      title: 'Notes and events',
      content: (
        <Timeline
          items={activityOf(state, o, pay, parcel, journey)}
          onAddNote={may(user, 'note') ? (text) => actions.run('note', addNote, o.orderId, text) : undefined}
          noteLabel="Add a note for colleagues"
          emptyText="Nothing has happened to this order yet."
        />
      ),
    },
  ]

  return (
    <>
      <ObjectPage
        title={`Order ${o.orderId}`}
        subtitle={`${o.customer}, placed ${when(o.placedAt)} in the ${channelName(o).toLowerCase()}`}
        status={[{ label: statusLabel(o), tone: statusTone(o.status) }, o.hold && { label: 'On hold', tone: 'warning' }, o.priority && { label: 'Express', tone: 'accent' }].filter(Boolean)}
        actions={headerActions}
        facts={[
          { label: 'Customer', value: customerLink },
          { label: 'Customer number', value: <span className="ent-mono">{o.customerId ?? '-'}</span> },
          { label: 'Fulfilment', value: fulfilmentName(o) },
          { label: 'Order management', value: isUp(state, 'oms') ? appStatus(state, 'oms') : <StatusBadge tone="danger">Stopped</StatusBadge> },
        ]}
        kpis={[
          { label: 'Total', value: money(o.total) },
          { label: 'Units', value: o.units },
          { label: 'Captured', value: money(pay?.captured ?? 0), tone: pay?.captured ? 'success' : 'neutral' },
          { label: 'Refunded', value: money(pay?.refunded ?? 0), tone: pay?.refunded ? 'warning' : 'neutral' },
        ]}
        sections={sections}
      />
      {refunding && pay && (
        <RefundDialog
          payment={pay}
          onClose={() => setRefunding(false)}
          onRefund={(amount, reason) => {
            const r = actions.run('refund', refund, pay.paymentId, amount, reason)
            if (r?.ok) setRefunding(false)
          }}
        />
      )}
    </>
  )
}

// ---------- object page of a wholesale order ----------

// a staff note on a trade order: kept on the record of the partner portal, so the buyer's page shows it too
function noteTrade(state, id, text, user) {
  if (!String(text ?? '').trim()) return { state, ok: false, message: 'Write the note first.' }
  return { state: noteRecord(state, 'wholesale', id, String(text).trim(), user, 'orders'), ok: true, message: 'Note added.' }
}

const NO_CANCEL = 'Order management cannot cancel a trade order: the engine of the lab cancels shop and phone orders only. The buyer requests a cancellation in the partner portal and customer service agrees it with them.'

// the calls and writes of the placement, the business events, the staff and partner notes; newest first
function tradeActivity(state, o) {
  const items = []
  const at = (t) => (Number.isFinite(t) ? t : -1)
  items.push({ id: 'placed', kind: 'event', t: o.placedAt, title: `Wholesale order placed in the partner portal by ${o.byName ?? o.by ?? o.partner}`, text: `${o.qty} pieces (${o.cases ?? '?'} x case of ${o.caseQty ?? '?'}) of ${o.sku}, ${money(o.total)} on invoice.`, author: o.partner })
  for (const [i, h] of (o.hops ?? []).entries()) items.push({ id: `h-${i}`, kind: 'event', t: Number.isFinite(h.t) ? h.t : o.placedAt, title: `${h.from} to ${h.to}`, text: h.what, author: h.from, tone: h.ok ? undefined : 'danger' })
  for (const [i, e] of eventsFor(state, { orderId: o.orderId }).entries()) {
    const copies = Array.isArray(e.copies) ? e.copies : []
    const bad = copies.some((c) => c.status === 'dead' || c.status === 'retrying' || c.error)
    const waiting = copies.some((c) => c.status === 'waiting')
    items.push({ id: `e-${e.id ?? i}`, kind: 'event', t: e.t ?? null, title: `${e.title ?? 'Business event'}${e.type ? ` (${e.type})` : ''}`, text: copies.length ? `Reached ${copies.map((c) => `${c.name ?? c.system} (${c.statusText ?? c.status})`).join(', ')}.` : undefined, author: e.source?.app ?? e.topic ?? 'Event backbone', tone: bad ? 'danger' : waiting ? 'warning' : undefined })
  }
  for (const [i, n] of (o.notes ?? []).entries()) items.push({ id: `n-${i}`, kind: 'note', t: n.t, title: n.text, author: n.by ?? 'Customer service' })
  return items.sort((a, b) => at(b.t) - at(a.t)).map((x) => ({ ...x, when: Number.isFinite(x.t) ? when(x.t) : undefined }))
}

function TradeOrderPage({ state, user, navigate, o, run, openPlatform }) {
  const account = accountOf(o)
  const sales = salesOrderOf(state, o)
  const db = databaseRow(state, o.orderId)
  const line = o.items[0]
  const listValue = Number.isFinite(o.listPrice) ? Math.round(o.listPrice * o.qty * 100) / 100 : null
  const saved = listValue !== null ? Math.round((listValue - o.total) * 100) / 100 : null
  const cancelAsked = o.status === 'CANCELLATION REQUESTED'
  const portalLink = canOpen(user, 'wholesale') ? `#${routeOf('wholesale', encodeURIComponent(o.orderId))}` : null
  const customerLink = portalLink ? <a href={portalLink}>{o.partner}</a> : o.partner
  const hops = (o.hops ?? []).map((h, i) => ({ ...h, id: i }))

  const headerActions = (
    <Menu
      label="More"
      items={[
        portalLink && { label: 'Open in the partner portal', onClick: () => (globalThis.location.hash = portalLink.slice(1)) },
        // the engine cannot cancel a trade order: shown, not offered (the Cancellation section says why)
        may(user, 'cancel') && { label: 'Cancel order (not available for wholesale)', disabled: true },
        openPlatform && { label: 'Logs of partner-b2b-exp-api', onClick: () => openPlatform({ product: 'Runtime Manager', app: 'partner-b2b-exp-api', tab: 'Logs' }) },
        openPlatform && { label: 'Logs of orders-prc-api', onClick: () => openPlatform({ product: 'Runtime Manager', app: 'orders-prc-api', tab: 'Logs' }) },
        { label: 'Back to all orders', onClick: () => navigate('') },
      ].filter(Boolean)}
    />
  )

  const sections = [
    {
      id: 'items',
      title: 'Items at trade price',
      count: o.items.length,
      content: (
        <>
          <DataTable
            columnChooser={false}
            pageSize={0}
            rowKey="sku"
            rows={o.items}
            columns={[
              { key: 'sku', label: 'Article', mono: true },
              { key: 'name', label: 'Name' },
              { key: 'cases', label: 'Cases', align: 'end', render: (i) => (i.cases != null ? `${i.cases} x ${i.caseQty}` : '-') },
              { key: 'qty', label: 'Pieces', align: 'end' },
              { key: 'listPrice', label: 'List price', align: 'end', render: (i) => (i.listPrice != null ? money(i.listPrice) : '-') },
              { key: 'price', label: 'Trade price', align: 'end', render: (i) => money(i.price) },
              { key: 'line', label: 'Amount', align: 'end', render: (i) => money(i.price * i.qty), sortValue: (i) => i.price * i.qty },
            ]}
          />
          <KeyFacts
            items={[
              { label: 'At list price', value: listValue !== null ? money(listValue) : '-' },
              { label: 'B2B discount', value: o.discount != null ? `${o.discount}%${saved ? `, ${money(saved)}` : ''}` : '-' },
              { label: 'Delivery', value: 'Included in the trade terms' },
              { label: 'Total', value: <strong>{money(o.total)}</strong> },
            ]}
          />
        </>
      ),
    },
    {
      id: 'account',
      title: 'Account and billing',
      content: (
        <KeyFacts
          items={[
            { label: 'Customer', value: customerLink },
            { label: 'Trade account', value: <span className="ent-mono">{o.customerId ?? '-'}</span> },
            { label: 'SAP sold-to party', value: <span className="ent-mono">{o.soldTo ?? account?.soldTo ?? '-'}</span> },
            { label: 'Ship to', value: account ? `${account.city}, ${account.country}` : '-' },
            { label: 'Buyer', value: account ? `${account.contact.join(' ')}, ${account.email}` : (o.byName ?? '-') },
            { label: 'Payment', value: account?.terms ?? 'Invoice, 30 days' },
            { label: 'Placed by', value: o.byName ?? o.by ?? '-' },
            { label: 'Portal reference', value: <span className="ent-mono">{o.id}</span> },
          ]}
        />
      ),
    },
    {
      id: 'sap',
      title: 'SAP and fulfilment',
      content: (
        <KeyFacts
          items={[
            { label: 'SAP sales order', value: o.salesOrder ? <span className="ent-mono">{o.salesOrder}</span> : 'None, SAP was not reached' },
            { label: 'Sold-to in SAP', value: sales?.kunnr ? <span className="ent-mono">{sales.kunnr}</span> : '-' },
            { label: 'Sales area', value: sales?.area ? `${sales.area} (distribution channel 20, wholesale)` : '-' },
            { label: 'PO number of the customer', value: sales?.po ? <span className="ent-mono">{sales.po}</span> : '-' },
            { label: 'Stock', value: sales ? `Reserved: ${(sales.items ?? []).map((x) => `${x.qty} x ${x.matnr}`).join(', ') || `${o.qty} x ${o.sku}`}` : 'Not reserved' },
            { label: 'Goods issue', value: sales?.goodsIssued ? 'Posted' : sales ? 'Not yet' : '-' },
            { label: 'Order database', value: db ? `dbo.orders, ${db.status}, ${db.total}` : 'Not stored' },
            { label: 'Delivery', value: 'From the Brightmart warehouse in 2 working days' },
          ]}
        />
      ),
    },
    {
      id: 'systems',
      title: 'Systems reached',
      count: hops.length,
      content: (
        <DataTable
          columnChooser={false}
          pageSize={0}
          rowKey="id"
          rows={hops}
          emptyText="The partner portal kept no calls for this order."
          columns={[
            { key: 'from', label: 'From', sortable: false },
            { key: 'to', label: 'To', sortable: false, mono: true },
            { key: 'what', label: 'What happened', sortable: false },
            { key: 'ok', label: 'Status', sortable: false, render: (h) => (h.ok ? <StatusBadge tone="success">Done</StatusBadge> : <StatusBadge tone="danger">Failed</StatusBadge>) },
          ]}
        />
      ),
    },
    {
      id: 'cancellation',
      title: 'Cancellation',
      content: cancelAsked ? (
        <EmptyState icon="warning" title={`${o.partner} asked to cancel this order`} text={`${NO_CANCEL} The request is in the notes below.`} />
      ) : (
        <EmptyState title="Not available for wholesale orders" text={NO_CANCEL} />
      ),
    },
    {
      id: 'activity',
      title: 'Notes and events',
      content: (
        <Timeline
          items={tradeActivity(state, o)}
          onAddNote={may(user, 'note') ? (text) => run('note', noteTrade, o.id, text, user) : undefined}
          noteLabel="Add a note for colleagues (the buyer sees it in the partner portal)"
          emptyText="Nothing has happened to this order yet."
        />
      ),
    },
  ]

  return (
    <ObjectPage
      title={`Order ${o.orderId}`}
      subtitle={`${o.partner}, wholesale order placed ${when(o.placedAt)} in the partner portal`}
      status={[{ label: labelOf(o), tone: toneOf(o) }, { label: 'Wholesale', tone: 'accent' }]}
      actions={headerActions}
      facts={[
        { label: 'Customer', value: customerLink },
        { label: 'Trade account', value: <span className="ent-mono">{o.customerId ?? '-'}</span> },
        { label: 'Sold-to', value: <span className="ent-mono">{o.soldTo ?? account?.soldTo ?? '-'}</span> },
        { label: 'SAP sales order', value: o.salesOrder ? <span className="ent-mono">{o.salesOrder}</span> : '-' },
      ]}
      kpis={[
        { label: 'Total', value: money(o.total) },
        { label: 'Pieces', value: o.qty },
        { label: 'Cases', value: line?.cases != null ? `${line.cases} x ${line.caseQty}` : '-' },
        { label: 'Trade price', value: money(line?.price ?? 0), tone: 'neutral' },
      ]}
      sections={sections}
    />
  )
}

export default function OrdersModule({ state, update, user, navigate, path, query, openPlatform }) {
  const [id] = path.split('/')
  if (id) return <OrderPage state={state} update={update} user={user} navigate={navigate} orderId={decodeURIComponent(id)} openPlatform={openPlatform} />
  return <OrderList state={state} update={update} user={user} navigate={navigate} query={query} />
}
