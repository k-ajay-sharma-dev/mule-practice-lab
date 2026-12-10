// Wholesale: the trade orders of a business customer in the Partner portal. An order goes through the partner API
// (brightmart-ops.js 'b2b-order': partner-b2b-exp-api, SAP, the order database, Kafka and SQS), so it shows in every
// system and in the logs of Runtime Manager. The orders are kept in the shared practice state as state.wholesale.orders.
// A wholesale buyer sees the orders of their own company; the operations administrator sees and places them for all.
// Each company has its own trade account (B-1001 and so on, TRADE_ACCOUNTS of platform-shop.js) and buys at the trade
// price list: by the case, at the list price less the B2B discount of the department. Orders are numbered WO-5001 and up.
// Routes: '' the order list, '<order>' one order.
import { useState } from 'react'
import { operationOf } from '../../../lab/brightmart-ops.js'
import { money, when } from '../../../lab/brightmart-sor.js'
import { serverOf, tablesOf, upgradeDatabases } from '../../../lab/platform-db.js'
import { PRODUCTS, TRADE_ACCOUNTS, tradePriceIn, tradeQuoteIn } from '../../../lab/platform-shop.js'
import { canOpen, USERS } from '../auth.js'
import { Button, DataTable, Kpi, KpiGroup, ListReport, StatusBadge, useConfirm, useToast } from '../ui.jsx'
import { loggedEvents, NotFoundPage, noteRecord, OperationDialog, recordsIn, runIntoHistory, RunPage, valueText } from './store.jsx'

const OP = 'b2b-order'
const NS = 'wholesale'
const LIST = 'orders'
// the account number of each wholesale customer at Brightmart
const ACCOUNTS = Object.fromEntries(TRADE_ACCOUNTS.map((a) => [a.name, a.id]))
const soldToOf = (partner) => TRADE_ACCOUNTS.find((a) => a.name === partner)?.soldTo ?? '-'
// the value of an order: what it was charged, or for an order kept before the trade prices, the trade price of today
const valueOf = (sor, o) => o.total ?? tradeQuoteIn(sor, o.sku, o.qty).total ?? 0
const pieces = (n) => `${n} piece${n === 1 ? '' : 's'}`
const STATUS_TONE = { CONFIRMED: 'info', 'NEEDS ATTENTION': 'warning', REJECTED: 'danger', 'CANCELLATION REQUESTED': 'warning', CANCELLED: 'neutral', DELIVERED: 'success' }
const OPEN = (o) => !['DELIVERED', 'CANCELLED', 'REJECTED'].includes(o.status)
const words = (status) => status.charAt(0) + status.slice(1).toLowerCase()

// the company of the signed-in user; null for staff, who act for every company
const companyOf = (user) => {
  const team = USERS.find((u) => u.user === user.user)?.team
  return user.role === 'Wholesale buyer' && ACCOUNTS[team] ? team : null
}

// What the order went through, read from the steps of the run
const MILESTONES = [
  { to: 'partner-b2b-exp-api', label: 'Received by Brightmart' },
  { to: 'SAP', label: 'Stock reserved' },
  { to: 'Mail server', label: 'Confirmation mail sent' },
  { to: 'SQL Server', label: 'Stored in the order database' },
  { to: 'Kafka', label: 'Announced to the other systems' },
  { to: 'AWS SQS', label: 'Sent to the warehouse planner' },
]

// the line of the order in the order database, or null
function databaseRow(state, orderId) {
  try {
    const s = upgradeDatabases(structuredClone({ databases: state.databases }))
    return tablesOf(serverOf(s, 'brightmart-sql'))?.['dbo.orders']?.rows?.find((r) => r.order_id === orderId) ?? null
  } catch {
    return null
  }
}

function useWholesale({ state, update, user }) {
  const toast = useToast()
  const confirm = useConfirm()
  const allowed = canOpen(user, 'wholesale')
  const company = companyOf(user)
  const refuse = () => toast('Your role may not do this in wholesale.', 'error')

  const place = (values) => {
    if (!allowed) {
      refuse()
      return null
    }
    // a buyer orders only for their own company
    const v = company ? { ...values, partner: company, customerId: ACCOUNTS[company] } : values
    const r = runIntoHistory(state, NS, {
      opId: OP,
      values: v,
      prefix: 'W',
      user,
      list: LIST,
      // the order number is the reference of the record, so the portal, SAP (PO number), the order database, Kafka,
      // Salesforce and the logs all show the same WO-... number
      shape: (rec, result) => {
        const out = result.out ?? {}
        return {
          id: out.orderId ?? rec.id,
          orderId: out.orderId ?? rec.id,
          partner: v.partner,
          customerId: out.customerId ?? v.customerId,
          sku: v.sku,
          qty: Number(v.qty),
          ...(out.orderId && { unitPrice: out.unitPrice, listPrice: out.listPrice, discount: out.discount, caseQty: out.caseQty, cases: out.cases, total: out.total, salesOrder: out.salesOrder, soldTo: out.soldTo }),
          status: result.ok ? 'CONFIRMED' : rec.hops[0]?.ok ? 'NEEDS ATTENTION' : 'REJECTED',
        }
      },
    })
    if (!r.record) {
      toast(r.result.summary || 'The order was not sent.', 'error')
      return null
    }
    update(() => r.state)
    toast(r.result.ok ? r.result.summary : `The order did not go through: ${r.result.summary}`, r.result.ok ? 'success' : 'error')
    return r.record
  }
  const cancel = async (order) => {
    if (!allowed || (company && order.partner !== company)) return refuse()
    if (!OPEN(order) || order.status === 'CANCELLATION REQUESTED') return toast('This order cannot be cancelled now.', 'warning')
    const reason = await confirm({ title: `Request cancellation of ${order.orderId}?`, message: 'Brightmart customer service stops the order if it has not left the warehouse. You get an answer by mail.', confirmLabel: 'Request cancellation', tone: 'danger', input: { label: 'Reason', required: true, placeholder: 'Why the order is no longer needed' } })
    if (!reason) return
    update((s) => {
      const box = s[NS] ?? {}
      const orders = (box[LIST] ?? []).map((o) => (o.id === order.id ? { ...o, status: 'CANCELLATION REQUESTED', notes: [...(o.notes ?? []), { text: `Cancellation requested: ${reason.trim()}`, by: user.name, at: new Date().toISOString(), t: s.clock }] } : o))
      return { ...s, [NS]: { ...box, [LIST]: orders } }
    })
    toast(`Cancellation of ${order.orderId} requested.`, 'success')
  }
  const note = (order, text) => {
    if (!allowed || (company && order.partner !== company)) return refuse()
    update((s) => noteRecord(s, NS, order.id, text, user, LIST))
    toast('Message posted.', 'success')
  }
  return { allowed, company, place, cancel, note }
}

function OrderList({ orders, sor, w, navigate, query, onNew }) {
  const rows = [...orders].reverse()
  const open = rows.filter(OPEN)
  const value = open.reduce((n, o) => n + valueOf(sor, o), 0)
  return (
    <ListReport
      id="wholesale-orders"
      title={w.company ? `Wholesale orders of ${w.company}` : 'Wholesale orders'}
      subtitle="Orders at trade prices, delivered from the Brightmart warehouse. Payment by invoice."
      actions={
        <Button variant="primary" icon="plus" disabled={!w.allowed} onClick={() => onNew({})}>
          New order
        </Button>
      }
      headerContent={
        <KpiGroup>
          <Kpi label="Open orders" value={open.length} />
          <Kpi label="Units on open orders" value={open.reduce((n, o) => n + o.qty, 0)} />
          <Kpi label="Value of open orders" value={money(value)} />
          <Kpi label="Need attention" value={rows.filter((o) => o.status === 'NEEDS ATTENTION' || o.status === 'REJECTED').length} tone={rows.some((o) => o.status === 'NEEDS ATTENTION' || o.status === 'REJECTED') ? 'warning' : 'neutral'} />
        </KpiGroup>
      }
      rows={rows}
      rowKey="id"
      initialVariant={query.get('view') ?? undefined}
      variants={[
        { id: 'open', name: 'Open orders', filters: { open: true } },
        { id: 'attention', name: 'Need attention', filters: { status: 'NEEDS ATTENTION' } },
      ]}
      filters={[
        { key: 'status', label: 'Status', options: Object.keys(STATUS_TONE).map((s) => ({ value: s, label: words(s) })) },
        { key: 'sku', label: 'Product', options: operationOf(OP).fields.find((f) => f.key === 'sku').options },
        ...(w.company ? [] : [{ key: 'partner', label: 'Customer', options: Object.keys(ACCOUNTS) }]),
        { key: 'open', label: 'Open only', type: 'toggle', get: OPEN },
      ]}
      searchPlaceholder="Order, product or customer"
      searchText={(o) => `${o.orderId} ${o.sku} ${o.partner} ${o.byName}`}
      onRowClick={(o) => navigate(encodeURIComponent(o.orderId))}
      rowActions={(o) => [
        { label: 'Order again', disabled: !w.allowed, onClick: () => onNew({ sku: o.sku, qty: o.qty, partner: o.partner, customerId: ACCOUNTS[o.partner] }) },
        { label: 'Request cancellation', tone: 'danger', disabled: !w.allowed || !OPEN(o) || o.status === 'CANCELLATION REQUESTED', onClick: () => w.cancel(o) },
      ]}
      emptyText={rows.length ? undefined : 'No wholesale orders yet. Use "New order" to place the first one.'}
      columns={[
        { key: 'orderId', label: 'Order', mono: true },
        { key: 't', label: 'Placed', render: (o) => when(o.t), nowrap: true },
        ...(w.company ? [] : [{ key: 'partner', label: 'Customer' }]),
        { key: 'sku', label: 'Product', render: (o) => valueText(operationOf(OP), 'sku', o.sku) },
        { key: 'qty', label: 'Quantity', align: 'end' },
        { key: 'value', label: 'Value', align: 'end', render: (o) => money(valueOf(sor, o)), sortValue: (o) => valueOf(sor, o) },
        { key: 'status', label: 'Status', render: (o) => <StatusBadge tone={STATUS_TONE[o.status]}>{words(o.status)}</StatusBadge> },
        { key: 'byName', label: 'Placed by' },
        { key: 'customerId', label: 'Account', mono: true, hidden: true },
      ]}
    />
  )
}

function OrderPage({ state, order, w, navigate, openPlatform, onNew }) {
  const db = databaseRow(state, order.orderId)
  const done = new Set(order.hops.filter((h) => h.ok).map((h) => h.to))
  const failed = new Set(order.hops.filter((h) => !h.ok).map((h) => h.to))
  const value = db ? Number(db.total) : valueOf(state.systemsOfRecord, order)
  const reached = MILESTONES.filter((m) => done.has(m.to)).length
  return (
    <RunPage
      rec={order}
      title={`Wholesale order ${order.orderId}`}
      subtitle={`${order.qty} x ${valueText(operationOf(OP), 'sku', order.sku)} for ${order.partner}`}
      openPlatform={openPlatform}
      onAddNote={w.allowed ? (text) => w.note(order, text) : undefined}
      extraEvents={loggedEvents(state, { orderId: order.orderId })}
      facts={[
        { label: 'Customer', value: `${order.partner} (${order.customerId})` },
        { label: 'Status', value: <StatusBadge tone={STATUS_TONE[order.status]}>{words(order.status)}</StatusBadge> },
        { label: 'SAP sales order', value: order.salesOrder ? `${order.salesOrder}, sold-to ${order.soldTo ?? soldToOf(order.partner)}` : 'None' },
        { label: 'In the order database', value: db ? db.status : 'Not stored' },
        ...(order.unitPrice !== undefined ? [{ label: 'Trade price', value: `${money(order.unitPrice)} a piece (list ${money(order.listPrice)}, ${order.discount}% off), ${order.cases} x case of ${order.caseQty}` }] : []),
        { label: 'Payment', value: 'Invoice, 30 days' },
      ]}
      kpis={[
        { label: 'Quantity', value: order.qty },
        { label: 'Value', value: money(value) },
        { label: 'Milestones', value: `${reached} of ${MILESTONES.length}`, tone: reached === MILESTONES.length ? 'success' : 'warning' },
      ]}
      actions={
        <>
          <Button onClick={() => navigate('')}>All orders</Button>
          <Button disabled={!w.allowed || !OPEN(order) || order.status === 'CANCELLATION REQUESTED'} variant="danger" onClick={() => w.cancel(order)}>
            Request cancellation
          </Button>
          <Button variant="primary" disabled={!w.allowed} onClick={() => onNew({ sku: order.sku, qty: order.qty, partner: order.partner, customerId: ACCOUNTS[order.partner] })}>
            Order again
          </Button>
        </>
      }
      sections={[
        {
          id: 'tracking',
          title: 'Tracking',
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rowKey="to"
              rows={MILESTONES}
              columns={[
                { key: 'label', label: 'Milestone', sortable: false },
                { key: 'to', label: 'System', sortable: false, mono: true },
                { key: 'state', label: 'State', sortable: false, render: (m) => (done.has(m.to) ? <StatusBadge tone="success">Done</StatusBadge> : failed.has(m.to) ? <StatusBadge tone="danger">Failed</StatusBadge> : <StatusBadge tone="neutral">Not reached</StatusBadge>) },
              ]}
            />
          ),
        },
      ]}
    />
  )
}

export default function WholesaleModule({ state, update, user, navigate, path, query, openPlatform }) {
  const w = useWholesale({ state, update, user })
  const [form, setForm] = useState(null) // initial values of the new order
  const orders = recordsIn(state, NS, LIST).filter((o) => !w.company || o.partner === w.company)
  const id = path ? decodeURIComponent(path) : ''
  const order = id ? [...orders].reverse().find((o) => o.orderId === id || o.id === id) : null
  const sor = state.systemsOfRecord
  // the trade price list in the product choice: the case and its price
  const products = PRODUCTS.map((p) => {
    const t = tradePriceIn(sor, p.sku)
    return { value: p.sku, label: `${p.sku} ${t.name.replace('Brightmart ', '')}, case of ${t.caseQty}: ${money(t.casePrice)}` }
  })
  const qtyHint = (v) => {
    const t = tradeQuoteIn(sor, v.sku, v.qty)
    if (!t.caseQty) return t.error
    const terms = `Trade price ${money(t.unit)} a piece: list ${money(t.list)} less ${t.discount}% B2B discount. Sold in cases of ${t.caseQty}.`
    return t.error ? `${terms} ${t.error}.` : `${terms} ${t.cases} case${t.cases === 1 ? '' : 's'}, ${pieces(t.qty)}: ${money(t.total)}, invoiced at 30 days. Delivery in 2 working days.`
  }

  let content
  if (id && !order) content = <NotFoundPage what="Wholesale order" onBack={() => navigate('')} backLabel="All orders" />
  else if (order) content = <OrderPage state={state} order={order} w={w} navigate={navigate} openPlatform={openPlatform} onNew={setForm} />
  else content = <OrderList orders={orders} sor={state.systemsOfRecord} w={w} navigate={navigate} query={query} onNew={setForm} />

  return (
    <>
      {content}
      <OperationDialog
        open={Boolean(form)}
        opId={OP}
        title="New wholesale order"
        submitLabel="Place order"
        initial={form ?? {}}
        locked={w.company ? { partner: w.company, customerId: ACCOUNTS[w.company] } : {}}
        choices={{ sku: products }}
        hints={{ qty: qtyHint, customerId: w.company ? 'Your trade account at Brightmart' : TRADE_ACCOUNTS.map((a) => `${a.name} is ${a.id}`).join(', ') }}
        onClose={() => setForm(null)}
        onSubmit={(values) => {
          const rec = w.place(values)
          if (rec) navigate(encodeURIComponent(rec.orderId))
          return Boolean(rec)
        }}
      />
    </>
  )
}
