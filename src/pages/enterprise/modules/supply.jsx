// Supply: the Partner portal of a supplier. The purchase orders Brightmart sent (SAP purchase orders, created by the
// Inventory app) and what the supplier sends back: the order confirmation (EDI 855), shipping notices with the articles
// on the truck (EDI 856, an inbound delivery in SAP) and invoices, which SAP matches three ways against the order and
// the goods receipts (src/lab/brightmart-inbound.js), and a stock file (brightmart-ops.js). Every document is kept in
// the shared practice state as state.supply.records.
// Routes: '' purchase orders, '<purchase order>' one order, 'documents' every document sent, 'documents/<id>' one document.
import { useState } from 'react'
import { arrivalDefault, checkInvoice, practiceDay, purchaseOrderViews } from '../../../lab/brightmart-inbound.js'
import { money, when } from '../../../lab/brightmart-sor.js'
import { canOpen } from '../auth.js'
import { Button, DataTable, Dialog, FormField, formatDateTime, Kpi, KpiGroup, ListReport, Menu, NumberInput, ObjectPage, Select, StatusBadge, Tabs, TextInput, Timeline, useToast } from '../ui.jsx'
import { loggedEvents, NotFoundPage, noteRecord, OperationDialog, recordsIn, ResultBadge, resultOf, RunPage } from './store.jsx'
import { SupplierReturns } from './returns-ui.jsx'
import { CONFIRMATION, InvoiceBadge, linesText, MatchTable, PO_STATUS, PoBadge, reasonText, runInbound, toleranceText } from './inbound-ui.jsx'

const NS = 'supply'
const DOCS = {
  'confirm-po': { prefix: 'OC', name: 'Order confirmation', button: 'Confirm a purchase order' },
  'send-asn': { prefix: 'ASN', name: 'Shipping notice', button: 'Send shipping notice' },
  'supplier-invoice': { prefix: 'INV', name: 'Invoice', button: 'Upload invoice' },
  'stock-file': { prefix: 'SF', name: 'Stock file', button: 'Upload stock file' },
}
const TABS = [
  { id: 'orders', label: 'Purchase orders' },
  { id: 'documents', label: 'Documents sent' },
  { id: 'returns', label: 'Returns' },
]
const poOf = (rec) => rec.values?.poId ?? rec.meta?.poId ?? ''
function detailOf(rec) {
  const v = rec.values ?? {}
  if (rec.op === 'stock-file') return `${v.sku}: ${v.available} units at ${v.warehouse}`
  if (rec.op === 'confirm-po') return `${CONFIRMATION[rec.meta?.status] ?? 'Confirmation'}${linesText(v.lines) ? `: ${linesText(v.lines)}` : ''}`
  if (rec.op === 'send-asn') return [linesText(v.lines), v.cartons && `${v.cartons} cartons`, v.eta && `arrives ${v.eta}`].filter(Boolean).join(', ')
  return [v.number, v.amount !== '' && v.amount !== undefined && `EUR ${Number(v.amount).toFixed(2)}`, rec.meta?.out?.status && (rec.meta.out.status === 'POSTED' ? 'matched' : 'blocked')].filter(Boolean).join(', ')
}
const canConfirm = (po) => (po.status === 'OPEN' || po.status === 'CONFIRMED') && po.received === 0
const canShip = (po) => !['RECEIVED', 'REJECTED'].includes(po.status) && po.lines.some((l) => l.open > Math.max(0, l.shipped - l.received))
const canInvoice = (po) => po.lines.some((l) => l.received > l.invoiced)

// The purchase orders of SAP, newest first, with what the supplier sent for each
export function purchaseOrders(state) {
  const docs = recordsIn(state, NS)
  return purchaseOrderViews(state).map((po) => {
    const mine = docs.filter((d) => poOf(d) === po.id)
    const live = po.invoices.filter((x) => x.status !== 'REJECTED')
    return { ...po, docs: mine, products: po.lines.map((l) => l.sku).join(', '), units: po.ordered, notices: po.asns.length, invoiced: live.length > 0, blocked: live.some((x) => x.status === 'BLOCKED') }
  })
}

function useSupply({ state, update, user }) {
  const toast = useToast()
  const allowed = canOpen(user, 'supply')
  const refuse = () => toast('Your role may not send documents to Brightmart.', 'error')
  const send = (opId, values, meta = {}) => {
    if (!allowed) {
      refuse()
      return null
    }
    const r = runInbound(state, NS, { opId, values, prefix: DOCS[opId].prefix, user, meta })
    if (!r.record) {
      toast(r.result.summary || 'Nothing was sent.', 'error')
      return null
    }
    update(() => r.state)
    toast(r.result.summary, r.result.ok ? 'success' : 'error')
    return r.record
  }
  const note = (id, text) => {
    if (!allowed) return refuse()
    update((s) => noteRecord(s, NS, id, text, user))
    toast('Note posted.', 'success')
  }
  const notePo = (poId, text) => {
    if (!allowed) return refuse()
    update((s) => {
      const box = s[NS] ?? {}
      const poNotes = { ...(box.poNotes ?? {}), [poId]: [...(box.poNotes?.[poId] ?? []), { text: String(text).slice(0, 1000), by: user.name, at: new Date().toISOString(), t: s.clock }] }
      return { ...s, [NS]: { ...box, poNotes } }
    })
    toast('Note posted.', 'success')
  }
  return { allowed, send, note, notePo }
}

const newMenu = (allowed, onNew, poId) => (
  <Menu label="Send to Brightmart" variant="primary" icon="plus" items={Object.entries(DOCS).map(([opId, d]) => ({ label: `${d.button}...`, disabled: !allowed, onClick: () => onNew({ opId, poId }) }))} />
)

// ---------- the dialogs ----------

const lineTable = (rows, columns) => <DataTable columnChooser={false} pageSize={0} rowKey="sku" rows={rows} columns={columns} />
const whole = (v) => (String(v).trim() !== '' && Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null)

function PoPicker({ pos, value, onChange }) {
  return (
    <FormField label="Purchase order" required>
      <Select value={value} onChange={(e) => onChange(e.target.value)} options={pos.map((p) => ({ value: p.id, label: `${p.id} (${p.products}, ${PO_STATUS[p.status]?.label.toLowerCase() ?? p.status})` }))} placeholder={pos.length ? undefined : 'No purchase order'} />
    </FormField>
  )
}

export function ConfirmDialog({ pos, initial, onClose, onSubmit }) {
  const choices = pos.filter(canConfirm)
  const [poId, setPoId] = useState(choices.some((p) => p.id === initial) ? initial : (choices[0]?.id ?? ''))
  const po = choices.find((p) => p.id === poId)
  const [qty, setQty] = useState({})
  const [by, setBy] = useState('')
  const value = (l) => qty[`${poId}|${l.sku}`] ?? String(l.ordered)
  const lines = po?.lines.map((l) => ({ sku: l.sku, qty: whole(value(l)) })) ?? []
  const bad = !po || lines.some((l, i) => l.qty === null || l.qty > po.lines[i].ordered)
  const code = po && !bad ? (lines.every((l) => !l.qty) ? 'RJ' : lines.every((l, i) => l.qty === po.lines[i].ordered) ? 'AC' : 'AE') : null
  return (
    <Dialog
      open
      title="Confirm a purchase order"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={bad} onClick={() => onSubmit({ poId, lines, by }) && onClose()}>
            {code === 'RJ' ? 'Reject the order' : 'Send confirmation'}
          </Button>
        </>
      }
    >
      <p className="ent-muted">Tell Brightmart what you will deliver. A lower quantity is a change (855 AE); 0 on every line rejects the order (RJ). The warehouse then expects the confirmed quantities.</p>
      {choices.length ? (
        <>
          <PoPicker pos={choices} value={poId} onChange={setPoId} />
          {po &&
            lineTable(po.lines, [
              { key: 'sku', label: 'Article', mono: true },
              { key: 'name', label: 'Name' },
              { key: 'ordered', label: 'Ordered', align: 'end' },
              { key: 'qty', label: 'You deliver', align: 'end', sortable: false, render: (l) => <NumberInput aria-label={`Quantity of ${l.sku}`} min={0} max={l.ordered} step={1} value={value(l)} onChange={(e) => setQty((q) => ({ ...q, [`${poId}|${l.sku}`]: e.target.value }))} /> },
            ])}
          <FormField label="Confirmed by" hint="Your name, for Brightmart's buyer.">
            <TextInput value={by} onChange={(e) => setBy(e.target.value)} />
          </FormField>
          {code && <p>This confirmation: <StatusBadge tone={code === 'RJ' ? 'danger' : code === 'AE' ? 'warning' : 'success'}>{CONFIRMATION[code]}</StatusBadge></p>}
        </>
      ) : (
        <p>No purchase order can be confirmed now: every one is confirmed and in delivery, received or rejected.</p>
      )}
    </Dialog>
  )
}

export function AsnDialog({ state, pos, initial, onClose, onSubmit }) {
  const choices = pos.filter(canShip)
  const [poId, setPoId] = useState(choices.some((p) => p.id === initial) ? initial : (choices[0]?.id ?? ''))
  const po = choices.find((p) => p.id === poId)
  const [qty, setQty] = useState({})
  // the dates are on the practice clock, not the real one
  const today = practiceDay(state?.clock)
  const [eta, setEta] = useState(() => arrivalDefault(state?.clock))
  const [cartons, setCartons] = useState('')
  const left = (l) => l.open - Math.max(0, l.shipped - l.received)
  const value = (l) => qty[`${poId}|${l.sku}`] ?? String(Math.max(0, left(l)))
  const lines = (po?.lines ?? []).map((l) => ({ sku: l.sku, qty: whole(value(l)), max: left(l) }))
  const etaOk = /^\d{4}-\d{2}-\d{2}$/.test(eta) && eta >= today
  const bad = !po || lines.some((l) => l.qty === null || l.qty > l.max) || !lines.some((l) => l.qty > 0) || !etaOk || (cartons !== '' && !(whole(cartons) >= 1))
  return (
    <Dialog
      open
      title="Send a shipping notice"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={bad} onClick={() => onSubmit({ poId, lines: lines.filter((l) => l.qty > 0).map(({ sku, qty: n }) => ({ sku, qty: n })), eta, cartons }) && onClose()}>
            Send shipping notice
          </Button>
        </>
      }
    >
      <p className="ent-muted">What is on this truck. The warehouse receives against it, so a pallet with more than the notice says is refused at the door. Send a further notice for the rest.</p>
      {choices.length ? (
        <>
          <PoPicker pos={choices} value={poId} onChange={setPoId} />
          {po &&
            lineTable(po.lines, [
              { key: 'sku', label: 'Article', mono: true },
              { key: 'due', label: 'Due', align: 'end' },
              { key: 'shipped', label: 'On earlier notices', align: 'end' },
              { key: 'received', label: 'Received', align: 'end' },
              { key: 'qty', label: 'On this truck', align: 'end', sortable: false, render: (l) => <NumberInput aria-label={`Quantity of ${l.sku}`} min={0} max={left(l)} step={1} value={value(l)} onChange={(e) => setQty((q) => ({ ...q, [`${poId}|${l.sku}`]: e.target.value }))} /> },
            ])}
          <FormField label="Arrives on" required hint={`The date the truck arrives at the Brightmart warehouse. Today is ${today}.`} error={etaOk ? undefined : /^\d{4}-\d{2}-\d{2}$/.test(eta) ? `The truck cannot arrive before today (${today}).` : 'Give the arrival date.'}>
            <TextInput type="date" min={today} value={eta} onChange={(e) => setEta(e.target.value)} />
          </FormField>
          <FormField label="Cartons" hint="Leave empty to count 12 units a carton.">
            <NumberInput min={1} step={1} value={cartons} onChange={(e) => setCartons(e.target.value)} />
          </FormField>
        </>
      ) : (
        <p>Nothing is left to ship: every open line is already on a shipping notice.</p>
      )}
    </Dialog>
  )
}

export function InvoiceDialog({ state, pos, initial, onClose, onSubmit }) {
  const choices = pos.filter((p) => p.status !== 'REJECTED')
  const [poId, setPoId] = useState(choices.some((p) => p.id === initial) ? initial : (choices.find(canInvoice)?.id ?? choices[0]?.id ?? ''))
  const po = choices.find((p) => p.id === poId)
  const [number, setNumber] = useState(`NW-${10442 + Object.keys(state?.sap?.invoices ?? {}).length}`)
  const [form, setForm] = useState({})
  const [amount, setAmount] = useState('')
  const key = (l, k) => `${poId}|${l.sku}|${k}`
  const qtyOf = (l) => form[key(l, 'qty')] ?? String(Math.max(0, l.received - l.invoiced))
  const priceOf = (l) => form[key(l, 'price')] ?? l.price.toFixed(2)
  const lines = (po?.lines ?? []).map((l) => ({ sku: l.sku, qty: whole(qtyOf(l)), price: Number(priceOf(l)) })).filter((l) => l.qty !== 0)
  const bad = !po || !number.trim() || !lines.length || lines.some((l) => l.qty === null || !(l.price > 0)) || (amount !== '' && !(Number(amount) > 0))
  const match = !bad ? checkInvoice(state, { poId, lines, amount: amount === '' ? undefined : Number(amount) }) : null
  return (
    <Dialog
      open
      size="lg"
      title="Upload an invoice"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={bad} onClick={() => onSubmit({ poId, number, lines, amount: amount === '' ? '' : Number(amount) }) && onClose()}>
            Send invoice
          </Button>
        </>
      }
    >
      <p className="ent-muted">Every invoice names a Brightmart purchase order. SAP compares the price with the order and the quantity with what the warehouse received. {toleranceText}</p>
      {choices.length ? (
        <>
          <PoPicker pos={choices} value={poId} onChange={setPoId} />
          <FormField label="Invoice number" required>
            <TextInput value={number} onChange={(e) => setNumber(e.target.value)} />
          </FormField>
          {po &&
            lineTable(po.lines, [
              { key: 'sku', label: 'Article', mono: true },
              { key: 'received', label: 'Received', align: 'end' },
              { key: 'invoiced', label: 'Invoiced before', align: 'end' },
              { key: 'qty', label: 'Invoice quantity', align: 'end', sortable: false, render: (l) => <NumberInput aria-label={`Quantity of ${l.sku}`} min={0} step={1} value={qtyOf(l)} onChange={(e) => setForm((x) => ({ ...x, [key(l, 'qty')]: e.target.value }))} /> },
              { key: 'price', label: 'Unit price (EUR)', align: 'end', sortable: false, render: (l) => <NumberInput aria-label={`Price of ${l.sku}`} min={0.01} step={0.01} value={priceOf(l)} onChange={(e) => setForm((x) => ({ ...x, [key(l, 'price')]: e.target.value }))} /> },
            ])}
          <FormField label="Total amount (EUR)" hint="Leave empty for the sum of the lines.">
            <NumberInput min={0.01} step={0.01} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </FormField>
          {match?.ok && (
            <>
              <p>
                Check before sending: <StatusBadge tone={match.status === 'POSTED' ? 'success' : 'danger'}>{match.status === 'POSTED' ? `Matches, ${money(match.amount)} free for payment` : `Will be blocked: ${match.reasons.map(reasonText).join('; ')}`}</StatusBadge>
              </p>
              <MatchTable rows={match.rows} />
            </>
          )}
        </>
      ) : (
        <p>There is no purchase order to invoice.</p>
      )}
    </Dialog>
  )
}

// ---------- the lists and pages ----------

function OrderList({ state, s, navigate, query, tabs, onNew }) {
  const rows = purchaseOrders(state)
  const open = rows.filter((r) => !['RECEIVED', 'REJECTED'].includes(r.status))
  return (
    <ListReport
      id="supply-orders"
      title="Supply"
      subtitle="Purchase orders of Brightmart and what you sent for them."
      actions={newMenu(s.allowed, onNew)}
      headerContent={
        <>
          {tabs}
          <KpiGroup>
            <Kpi label="To confirm" value={rows.filter((r) => r.status === 'OPEN').length} tone={rows.some((r) => r.status === 'OPEN') ? 'warning' : 'neutral'} />
            <Kpi label="Open purchase orders" value={open.length} />
            <Kpi label="Units still due" value={open.reduce((n, r) => n + r.open, 0)} />
            <Kpi label="Invoices blocked" value={rows.filter((r) => r.blocked).length} tone={rows.some((r) => r.blocked) ? 'danger' : 'neutral'} />
          </KpiGroup>
        </>
      }
      rows={rows}
      initialVariant={query.get('view') ?? undefined}
      variants={[
        { id: 'open', name: 'Open', filters: { open: true } },
        { id: 'to-confirm', name: 'To confirm', filters: { status: 'OPEN' } },
        { id: 'to-invoice', name: 'To invoice', filters: { toInvoice: true } },
      ]}
      filters={[
        { key: 'status', label: 'Status', options: Object.entries(PO_STATUS).map(([value, x]) => ({ value, label: x.label })) },
        { key: 'open', label: 'Not received', type: 'toggle', get: (r) => !['RECEIVED', 'REJECTED'].includes(r.status) },
        { key: 'toInvoice', label: 'Received, not invoiced', type: 'toggle', get: (r) => canInvoice(r) },
      ]}
      searchPlaceholder="Purchase order or product"
      searchText={(r) => `${r.id} ${r.products} ${r.lines.map((l) => l.name).join(' ')}`}
      onRowClick={(r) => navigate(r.id)}
      rowActions={(r) => [
        { label: 'Confirm order', disabled: !s.allowed || !canConfirm(r), onClick: () => onNew({ opId: 'confirm-po', poId: r.id }) },
        { label: 'Send shipping notice', disabled: !s.allowed || !canShip(r), onClick: () => onNew({ opId: 'send-asn', poId: r.id }) },
        { label: 'Upload invoice', disabled: !s.allowed || r.status === 'REJECTED', onClick: () => onNew({ opId: 'supplier-invoice', poId: r.id }) },
      ]}
      emptyText={rows.length ? undefined : 'No purchase orders yet. Brightmart sends one when its stock runs low; it shows here at once.'}
      columns={[
        { key: 'id', label: 'Purchase order', mono: true },
        { key: 't', label: 'Ordered', render: (r) => when(r.t), sortValue: (r) => r.t ?? 0, nowrap: true },
        { key: 'products', label: 'Products', mono: true },
        { key: 'units', label: 'Units', align: 'end' },
        { key: 'received', label: 'Received', align: 'end', render: (r) => `${r.received} of ${r.due}` },
        { key: 'status', label: 'Status', render: (r) => <PoBadge status={r.status} />, sortValue: (r) => Object.keys(PO_STATUS).indexOf(r.status) },
        { key: 'notices', label: 'Shipping notices', align: 'end' },
        { key: 'invoiced', label: 'Invoiced', render: (r) => (r.blocked ? <StatusBadge tone="danger">Blocked</StatusBadge> : r.invoiced ? 'Yes' : 'No') },
        { key: 'vendor', label: 'Supplier number', mono: true, hidden: true },
      ]}
    />
  )
}

function OrderPage({ state, po, s, navigate, onNew }) {
  const notes = state?.[NS]?.poNotes?.[po.id] ?? []
  const items = [
    ...notes.map((n, i) => ({ id: `n-${i}`, kind: 'note', title: n.text, author: n.by, when: n.t ? when(n.t) : formatDateTime(n.at), sortAt: n.t ?? 0 })),
    ...po.docs.map((d) => ({ id: d.id, kind: 'event', title: `${DOCS[d.op]?.name ?? d.title} ${d.id}: ${resultOf(d).toLowerCase()}`, text: d.summary, author: d.byName, when: when(d.t), tone: d.ok ? undefined : 'danger', sortAt: d.t ?? 0 })),
    ...po.receipts.map((x) => ({ id: `gr-${x.doc}`, kind: 'event', title: `Goods received: ${x.qty} x ${x.sku} (${x.doc})`, author: 'Brightmart warehouse', when: when(x.t), sortAt: x.t ?? 0 })),
  ].sort((a, b) => b.sortAt - a.sortAt)
  if (po.confirmation && !po.docs.some((d) => d.op === 'confirm-po')) items.push({ id: 'edi-855', kind: 'event', title: `Order confirmation ${po.confirmation.status} (${CONFIRMATION[po.confirmation.status]}) by ${po.confirmation.by}`, author: 'Partner Manager', when: when(po.confirmation.t) })
  items.push({ id: 'created', kind: 'event', title: `Purchase order ${po.id} sent by Brightmart`, author: 'SAP', when: when(po.t) })
  items.push(...loggedEvents(state, { poId: po.id }))
  const docTable = (list, empty) => (
    <DataTable
      columnChooser={false}
      pageSize={0}
      rows={list}
      onRowClick={(d) => navigate(`documents/${d.id}`)}
      emptyText={empty}
      columns={[
        { key: 'id', label: 'Reference', mono: true },
        { key: 't', label: 'Sent', render: (d) => when(d.t), nowrap: true },
        { key: 'detail', label: 'Details', render: detailOf, sortable: false },
        { key: 'result', label: 'Result', render: (d) => <ResultBadge rec={d} />, sortValue: resultOf },
      ]}
    />
  )
  return (
    <ObjectPage
      title={`Purchase order ${po.id}`}
      subtitle={`${po.ordered} units of ${po.lines.length} product${po.lines.length === 1 ? '' : 's'} for the Brightmart warehouse.`}
      status={[{ label: PO_STATUS[po.status]?.label ?? po.status, tone: PO_STATUS[po.status]?.tone }]}
      actions={
        <>
          <Button onClick={() => navigate('')}>All purchase orders</Button>
          <Button disabled={!s.allowed || !canConfirm(po)} onClick={() => onNew({ opId: 'confirm-po', poId: po.id })}>
            Confirm order
          </Button>
          <Button disabled={!s.allowed || po.status === 'REJECTED'} onClick={() => onNew({ opId: 'supplier-invoice', poId: po.id })}>
            Upload invoice
          </Button>
          <Button variant="primary" disabled={!s.allowed || !canShip(po)} onClick={() => onNew({ opId: 'send-asn', poId: po.id })}>
            Send shipping notice
          </Button>
        </>
      }
      facts={[
        { label: 'Purchase order', value: <span className="ent-mono">{po.id}</span> },
        { label: 'Ordered', value: when(po.t) },
        { label: 'Supplier number', value: po.vendor ?? '-' },
        { label: 'Confirmation', value: po.confirmation ? `${CONFIRMATION[po.confirmation.status]} (${po.confirmation.by})` : 'Not confirmed yet' },
        { label: 'Order value', value: money(po.value) },
        { label: 'Deliver to', value: 'Brightmart warehouse, plant 1000' },
      ]}
      kpis={[
        { label: 'Units due', value: po.due, unit: po.due !== po.ordered ? `of ${po.ordered} ordered` : undefined },
        { label: 'Units received', value: po.received, tone: po.status === 'RECEIVED' ? 'success' : po.received ? 'warning' : 'neutral' },
        { label: 'Shipping notices', value: po.notices },
        { label: 'Invoiced', value: po.invoiced ? (po.blocked ? 'Blocked' : 'Yes') : 'No', tone: po.blocked ? 'danger' : po.invoiced ? 'success' : 'warning' },
      ]}
      sections={[
        {
          id: 'items',
          title: 'Items',
          count: po.lines.length,
          actions: (
            <Button size="sm" disabled={!s.allowed} onClick={() => onNew({ opId: 'stock-file', sku: po.lines[0]?.sku })}>
              Upload stock file
            </Button>
          ),
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rowKey="item"
              rows={po.lines}
              columns={[
                { key: 'item', label: 'Item', mono: true },
                { key: 'sku', label: 'Product', mono: true },
                { key: 'name', label: 'Name' },
                { key: 'ordered', label: 'Ordered', align: 'end' },
                { key: 'confirmed', label: 'Confirmed', align: 'end', render: (l) => l.confirmed ?? '-' },
                { key: 'shipped', label: 'Notified', align: 'end' },
                { key: 'received', label: 'Received', align: 'end' },
                { key: 'open', label: 'Still due', align: 'end' },
                { key: 'price', label: 'Unit price', align: 'end', render: (l) => money(l.price) },
                { key: 'invoiced', label: 'Invoiced', align: 'end' },
              ]}
            />
          ),
        },
        {
          id: 'notices',
          title: 'Shipping notices',
          count: po.asns.length,
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rows={po.asns}
              emptyText="No shipping notice sent yet. Send one when the goods leave your warehouse."
              columns={[
                { key: 'id', label: 'Inbound delivery', mono: true },
                { key: 't', label: 'Sent', render: (a) => when(a.t), nowrap: true },
                { key: 'lines', label: 'On the truck', render: (a) => linesText(a.lines), sortable: false },
                { key: 'cartons', label: 'Cartons', align: 'end' },
                { key: 'eta', label: 'Arrives' },
                { key: 'edi', label: 'EDI 856', render: (a) => (a.edi ? 'Yes' : 'Portal') },
              ]}
            />
          ),
        },
        {
          id: 'invoices',
          title: 'Invoices',
          count: po.invoices.length,
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rowKey="doc"
              rows={po.invoices}
              emptyText="No invoice for this purchase order yet."
              columns={[
                { key: 'number', label: 'Invoice', mono: true },
                { key: 'doc', label: 'SAP document', mono: true },
                { key: 'amount', label: 'Amount', align: 'end', render: (x) => money(x.amount) },
                { key: 'status', label: 'Status', render: (x) => <InvoiceBadge status={x.status} /> },
                { key: 'reasons', label: 'Why', render: (x) => (x.rejected ? `Rejected: ${x.rejected.reason}` : x.reasons.length ? x.reasons.map(reasonText).join('; ') : '-'), sortable: false },
              ]}
            />
          ),
        },
        { id: 'documents', title: 'Documents sent', count: po.docs.length, content: docTable(po.docs, 'Nothing sent for this purchase order yet.') },
        { id: 'history', title: 'History', count: items.length, content: <Timeline items={items} onAddNote={s.allowed ? (text) => s.notePo(po.id, text) : undefined} /> },
      ]}
    />
  )
}

function DocumentList({ state, s, navigate, query, tabs, onNew }) {
  const rows = recordsIn(state, NS)
    .map((d) => ({ ...d, kind: DOCS[d.op]?.name ?? d.title, poId: poOf(d), result: resultOf(d), detail: detailOf(d) }))
    .reverse()
  return (
    <ListReport
      id="supply-documents"
      title="Supply"
      subtitle="Every confirmation, shipping notice, invoice and stock file you sent to Brightmart."
      actions={newMenu(s.allowed, onNew)}
      headerContent={tabs}
      rows={rows}
      initialVariant={query.get('view') ?? undefined}
      variants={[
        { id: 'confirmations', name: 'Order confirmations', filters: { kind: 'Order confirmation' } },
        { id: 'notices', name: 'Shipping notices', filters: { kind: 'Shipping notice' } },
        { id: 'invoices', name: 'Invoices', filters: { kind: 'Invoice' } },
        { id: 'stock-files', name: 'Stock files', filters: { kind: 'Stock file' } },
        { id: 'failed', name: 'Not completed', filters: { problem: true } },
      ]}
      filters={[
        { key: 'kind', label: 'Document', options: Object.values(DOCS).map((d) => d.name) },
        { key: 'result', label: 'Result', options: ['Completed', 'Partly done', 'Failed'] },
        { key: 'problem', label: 'Not completed', type: 'toggle', get: (d) => !d.ok },
      ]}
      searchPlaceholder="Reference, purchase order or text"
      searchText={(d) => `${d.id} ${d.poId} ${d.detail} ${d.summary}`}
      onRowClick={(d) => navigate(`documents/${d.id}`)}
      rowActions={(d) => [{ label: 'Send another', disabled: !s.allowed, onClick: () => onNew({ opId: d.op, poId: d.poId, initial: d.op === 'stock-file' ? d.values : undefined }) }]}
      emptyText={rows.length ? undefined : 'Nothing sent yet. Use "Send to Brightmart" to confirm an order, send a shipping notice or an invoice.'}
      columns={[
        { key: 'id', label: 'Reference', mono: true },
        { key: 't', label: 'Sent', render: (d) => when(d.t), nowrap: true },
        { key: 'kind', label: 'Document' },
        { key: 'poId', label: 'Purchase order', mono: true, render: (d) => d.poId || '-' },
        { key: 'detail', label: 'Details' },
        { key: 'result', label: 'Result', render: (d) => <ResultBadge rec={d} /> },
        { key: 'byName', label: 'Sent by' },
      ]}
    />
  )
}

export default function SupplyModule({ state, update, user, navigate, path, query, openPlatform }) {
  const s = useSupply({ state, update, user })
  const [form, setForm] = useState(null) // { opId, poId, sku, initial }
  const [first, second] = path.split('/').map((p) => {
    try {
      return decodeURIComponent(p)
    } catch {
      return p
    }
  })
  const tab = first === 'documents' || first === 'returns' ? first : 'orders'
  const tabs = <Tabs label="Supply" value={tab} onChange={(id) => navigate(id === 'orders' ? '' : id)} tabs={TABS.map((t) => (t.id === 'documents' ? { ...t, count: recordsIn(state, NS).length || undefined } : t))} />
  const pos = purchaseOrders(state)

  let content
  if (first === 'returns') content = <SupplierReturns state={state} update={update} user={user} tabs={tabs} allowed={s.allowed} />
  else if (first === 'documents' && second) {
    const rec = recordsIn(state, NS).find((d) => d.id === second)
    const out = rec?.meta?.out
    content = rec ? (
      <RunPage
        rec={rec}
        title={`${DOCS[rec.op]?.name ?? rec.title} ${rec.id}`}
        openPlatform={openPlatform}
        onAddNote={s.allowed ? (text) => s.note(rec.id, text) : undefined}
        extraEvents={rec.op === 'stock-file' ? loggedEvents(state, { sku: rec.values.sku }) : []}
        facts={[poOf(rec) && { label: 'Purchase order', value: <span className="ent-mono">{poOf(rec)}</span> }, linesText(rec.values?.lines) && { label: 'Lines', value: linesText(rec.values.lines) }, out?.asn && { label: 'Inbound delivery', value: <span className="ent-mono">{out.asn}</span> }, out?.doc && { label: 'SAP invoice document', value: <span className="ent-mono">{out.doc}</span> }].filter(Boolean)}
        sections={out?.rows ? [{ id: 'match', title: `Three-way match: ${out.status === 'POSTED' ? 'matched' : 'blocked for payment'}`, content: <MatchTable rows={out.rows} /> }] : []}
        actions={
          <>
            <Button onClick={() => navigate('documents')}>All documents</Button>
            {poOf(rec) && state?.sap?.pos?.[poOf(rec)] && <Button onClick={() => navigate(poOf(rec))}>Purchase order</Button>}
          </>
        }
      />
    ) : (
      <NotFoundPage what="Document" onBack={() => navigate('documents')} backLabel="All documents" />
    )
  } else if (first && first !== 'documents') {
    const po = pos.find((p) => p.id === first)
    content = po ? <OrderPage state={state} po={po} s={s} navigate={navigate} onNew={setForm} /> : <NotFoundPage what="Purchase order" onBack={() => navigate('')} backLabel="All purchase orders" />
  } else if (tab === 'documents') content = <DocumentList state={state} s={s} navigate={navigate} query={query} tabs={tabs} onNew={setForm} />
  else content = <OrderList state={state} s={s} navigate={navigate} query={query} tabs={tabs} onNew={setForm} />

  const close = () => setForm(null)
  const submit = (values) => {
    const rec = s.send(form.opId, values, { poId: values.poId })
    if (rec) navigate(`documents/${rec.id}`)
    return Boolean(rec)
  }
  let dialog = null
  if (form?.opId === 'confirm-po') dialog = <ConfirmDialog pos={pos} initial={form.poId} onClose={close} onSubmit={submit} />
  else if (form?.opId === 'send-asn') dialog = <AsnDialog state={state} pos={pos} initial={form.poId} onClose={close} onSubmit={submit} />
  else if (form?.opId === 'supplier-invoice') dialog = <InvoiceDialog state={state} pos={pos} initial={form.poId} onClose={close} onSubmit={submit} />
  else if (form?.opId === 'stock-file')
    dialog = <OperationDialog open opId="stock-file" initial={form.initial ?? (form.sku ? { sku: form.sku } : {})} hints={{ available: 'What your warehouse can deliver today.' }} onClose={close} onSubmit={submit} />
  return (
    <>
      {content}
      {dialog}
    </>
  )
}
