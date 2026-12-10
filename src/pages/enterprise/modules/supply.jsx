// Supply: the Partner portal of a supplier. The purchase orders Brightmart sent (SAP purchase orders, created by the
// Inventory app), and what the supplier sends back through the supplier operations of brightmart-ops.js: a stock file
// (SFTP and the order database), a shipping notice (supplier-exp-api and the warehouse queue) and an invoice (blob
// storage and a mail to accounts payable). Every document is kept in the shared practice state as state.supply.records.
// Routes: '' purchase orders, '<purchase order>' one order, 'documents' every document sent, 'documents/<id>' one document.
import { useState } from 'react'
import { PRODUCTS } from '../../../lab/brightmart-shop.js'
import { when } from '../../../lab/brightmart-sor.js'
import { canOpen } from '../auth.js'
import { Button, DataTable, formatDateTime, Kpi, KpiGroup, ListReport, Menu, ObjectPage, StatusBadge, Tabs, Timeline, useToast } from '../ui.jsx'
import { loggedEvents, NotFoundPage, noteRecord, OperationDialog, recordsIn, ResultBadge, resultOf, runIntoHistory, RunPage } from './store.jsx'

const NS = 'supply'
const DOCS = {
  'stock-file': { prefix: 'SF', name: 'Stock file', button: 'Upload stock file' },
  'send-asn': { prefix: 'ASN', name: 'Shipping notice', button: 'Send shipping notice' },
  'supplier-invoice': { prefix: 'INV', name: 'Invoice', button: 'Upload invoice' },
}
const TABS = [
  { id: 'orders', label: 'Purchase orders' },
  { id: 'documents', label: 'Documents sent' },
]
const PO_TONE = { OPEN: 'info', SHIPPED: 'accent', RECEIVED: 'success' }
const nameOf = (sku) => PRODUCTS.find((p) => p.sku === sku)?.name ?? sku
const poOf = (rec) => (rec.op === 'send-asn' ? rec.values.poId : rec.meta?.poId) ?? ''
const detailOf = (rec) =>
  rec.op === 'stock-file' ? `${rec.values.sku}: ${rec.values.available} units at ${rec.values.warehouse}` : rec.op === 'send-asn' ? `${rec.values.cartons} cartons, arrives ${rec.values.eta}` : `${rec.values.number}, EUR ${Number(rec.values.amount).toFixed(2)}`

// The purchase orders of SAP, newest first, with what the supplier sent for each
function purchaseOrders(state) {
  const docs = recordsIn(state, NS)
  return Object.values(state?.sap?.pos ?? {})
    .map((po) => {
      const mine = docs.filter((d) => poOf(d) === po.ebeln)
      const shipped = mine.some((d) => d.op === 'send-asn' && d.ok)
      const items = (po.items ?? []).map((i) => ({ item: i.item, sku: i.matnr, name: nameOf(i.matnr), qty: Number(i.qty) || 0 }))
      return {
        id: po.ebeln,
        t: po.t,
        vendor: po.vendor,
        items,
        units: items.reduce((n, i) => n + i.qty, 0),
        products: items.map((i) => i.sku).join(', '),
        received: Boolean(po.received),
        receivedQty: po.receivedQty ?? null,
        status: po.received ? 'RECEIVED' : shipped ? 'SHIPPED' : 'OPEN',
        docs: mine,
        notices: mine.filter((d) => d.op === 'send-asn').length,
        invoiced: mine.some((d) => d.op === 'supplier-invoice' && d.ok),
      }
    })
    .sort((a, b) => (b.t ?? 0) - (a.t ?? 0))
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
    const r = runIntoHistory(state, NS, { opId, values, prefix: DOCS[opId].prefix, user, meta })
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
  // a note on a purchase order: kept beside the documents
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

const newMenu = (allowed, onNew, initial = {}) => (
  <Menu
    label="Send to Brightmart"
    variant="primary"
    icon="plus"
    items={Object.entries(DOCS).map(([opId, d]) => ({ label: `${d.button}...`, disabled: !allowed, onClick: () => onNew({ opId, initial: opId === 'send-asn' && initial.poId ? { poId: initial.poId } : opId === 'stock-file' && initial.sku ? { sku: initial.sku } : {}, meta: opId === 'supplier-invoice' && initial.poId ? { poId: initial.poId } : {} }) }))}
  />
)

function OrderList({ state, s, navigate, query, tabs, onNew }) {
  const rows = purchaseOrders(state)
  const open = rows.filter((r) => !r.received)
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
            <Kpi label="Open purchase orders" value={open.length} tone={open.length ? 'warning' : 'neutral'} />
            <Kpi label="Units to deliver" value={open.reduce((n, r) => n + r.units, 0)} />
            <Kpi label="Shipped, not received" value={rows.filter((r) => r.status === 'SHIPPED').length} />
            <Kpi label="Not invoiced" value={rows.filter((r) => !r.invoiced).length} />
          </KpiGroup>
        </>
      }
      rows={rows}
      initialVariant={query.get('view') ?? undefined}
      variants={[
        { id: 'open', name: 'Open', filters: { open: true } },
        { id: 'to-ship', name: 'To ship', filters: { status: 'OPEN' } },
        { id: 'to-invoice', name: 'To invoice', filters: { toInvoice: true } },
      ]}
      filters={[
        { key: 'status', label: 'Status', options: [{ value: 'OPEN', label: 'Open' }, { value: 'SHIPPED', label: 'Shipped' }, { value: 'RECEIVED', label: 'Received' }] },
        { key: 'open', label: 'Not received', type: 'toggle', get: (r) => !r.received },
        { key: 'toInvoice', label: 'Not invoiced', type: 'toggle', get: (r) => !r.invoiced },
      ]}
      searchPlaceholder="Purchase order or product"
      searchText={(r) => `${r.id} ${r.products} ${r.items.map((i) => i.name).join(' ')}`}
      onRowClick={(r) => navigate(r.id)}
      rowActions={(r) => [
        { label: 'Send shipping notice', disabled: !s.allowed || r.received, onClick: () => onNew({ opId: 'send-asn', initial: { poId: r.id } }) },
        { label: 'Upload invoice', disabled: !s.allowed, onClick: () => onNew({ opId: 'supplier-invoice', meta: { poId: r.id } }) },
      ]}
      emptyText={rows.length ? undefined : 'No purchase orders yet. Brightmart sends one when its stock runs low; it shows here at once.'}
      columns={[
        { key: 'id', label: 'Purchase order', mono: true },
        { key: 't', label: 'Ordered', render: (r) => when(r.t), sortValue: (r) => r.t ?? 0, nowrap: true },
        { key: 'products', label: 'Products', mono: true },
        { key: 'units', label: 'Units', align: 'end' },
        { key: 'status', label: 'Status', render: (r) => <StatusBadge tone={PO_TONE[r.status]}>{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</StatusBadge> },
        { key: 'notices', label: 'Shipping notices', align: 'end' },
        { key: 'invoiced', label: 'Invoiced', render: (r) => (r.invoiced ? 'Yes' : 'No') },
        { key: 'vendor', label: 'Supplier number', mono: true, hidden: true },
      ]}
    />
  )
}

function OrderPage({ state, po, s, navigate, onNew }) {
  const notes = state?.[NS]?.poNotes?.[po.id] ?? []
  const items = [
    ...notes.map((n, i) => ({ id: `n-${i}`, kind: 'note', title: n.text, author: n.by, when: n.t ? when(n.t) : formatDateTime(n.at), sortAt: n.t ?? 0 })),
    ...po.docs.map((d) => ({ id: d.id, kind: 'event', title: `${DOCS[d.op].name} ${d.id}: ${resultOf(d).toLowerCase()}`, text: d.summary, author: d.byName, when: when(d.t), tone: d.ok ? undefined : 'danger', sortAt: d.t ?? 0 })),
  ].sort((a, b) => b.sortAt - a.sortAt)
  items.push({ id: 'created', kind: 'event', title: `Purchase order ${po.id} sent by Brightmart`, author: 'SAP', when: when(po.t) })
  items.push(...loggedEvents(state, { poId: po.id }))
  if (po.received) items.unshift({ id: 'received', kind: 'event', title: `Goods received${po.receivedQty ? `: ${po.receivedQty} units` : ''}`, author: 'Brightmart warehouse' })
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
      subtitle={`${po.units} units of ${po.items.length} product${po.items.length === 1 ? '' : 's'} for the Brightmart warehouse.`}
      status={[{ label: po.status.charAt(0) + po.status.slice(1).toLowerCase(), tone: PO_TONE[po.status] }]}
      actions={
        <>
          <Button onClick={() => navigate('')}>All purchase orders</Button>
          <Button disabled={!s.allowed} onClick={() => onNew({ opId: 'supplier-invoice', meta: { poId: po.id } })}>
            Upload invoice
          </Button>
          <Button variant="primary" disabled={!s.allowed || po.received} onClick={() => onNew({ opId: 'send-asn', initial: { poId: po.id } })}>
            Send shipping notice
          </Button>
        </>
      }
      facts={[
        { label: 'Purchase order', value: <span className="ent-mono">{po.id}</span> },
        { label: 'Ordered', value: when(po.t) },
        { label: 'Supplier number', value: po.vendor ?? '-' },
        { label: 'Deliver to', value: 'Brightmart warehouse, plant 1000' },
      ]}
      kpis={[
        { label: 'Units ordered', value: po.units },
        { label: 'Units received', value: po.received ? (po.receivedQty ?? po.units) : 0, tone: po.received ? 'success' : 'neutral' },
        { label: 'Shipping notices', value: po.notices },
        { label: 'Invoiced', value: po.invoiced ? 'Yes' : 'No', tone: po.invoiced ? 'success' : 'warning' },
      ]}
      sections={[
        {
          id: 'items',
          title: 'Items',
          count: po.items.length,
          actions: (
            <Button size="sm" disabled={!s.allowed} onClick={() => onNew({ opId: 'stock-file', initial: { sku: po.items[0]?.sku } })}>
              Upload stock file
            </Button>
          ),
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rowKey="item"
              rows={po.items}
              columns={[
                { key: 'item', label: 'Item', mono: true },
                { key: 'sku', label: 'Product', mono: true },
                { key: 'name', label: 'Name' },
                { key: 'qty', label: 'Quantity', align: 'end' },
              ]}
            />
          ),
        },
        { id: 'notices', title: 'Shipping notices', count: po.notices, content: docTable(po.docs.filter((d) => d.op === 'send-asn'), 'No shipping notice sent yet. Send one when the goods leave your warehouse.') },
        { id: 'invoices', title: 'Invoices', count: po.docs.filter((d) => d.op === 'supplier-invoice').length, content: docTable(po.docs.filter((d) => d.op === 'supplier-invoice'), 'No invoice uploaded for this purchase order yet.') },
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
      subtitle="Every stock file, shipping notice and invoice you sent to Brightmart."
      actions={newMenu(s.allowed, onNew)}
      headerContent={tabs}
      rows={rows}
      initialVariant={query.get('view') ?? undefined}
      variants={[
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
      rowActions={(d) => [{ label: 'Send again', disabled: !s.allowed, onClick: () => onNew({ opId: d.op, initial: d.values, meta: d.meta }) }]}
      emptyText={rows.length ? undefined : 'Nothing sent yet. Use "Send to Brightmart" to upload a stock file, a shipping notice or an invoice.'}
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
  const [form, setForm] = useState(null) // { opId, initial, meta }
  const [first, second] = path.split('/').map((p) => {
    try {
      return decodeURIComponent(p)
    } catch {
      return p
    }
  })
  const tab = first === 'documents' ? 'documents' : 'orders'
  const tabs = <Tabs label="Supply" value={tab} onChange={(id) => navigate(id === 'orders' ? '' : id)} tabs={TABS.map((t) => (t.id === 'documents' ? { ...t, count: recordsIn(state, NS).length || undefined } : t))} />
  const open = purchaseOrders(state).filter((p) => !p.received)

  let content
  if (first === 'documents' && second) {
    const rec = recordsIn(state, NS).find((d) => d.id === second)
    content = rec ? (
      <RunPage
        rec={rec}
        title={`${DOCS[rec.op]?.name ?? rec.title} ${rec.id}`}
        openPlatform={openPlatform}
        onAddNote={s.allowed ? (text) => s.note(rec.id, text) : undefined}
        extraEvents={rec.op === 'stock-file' ? loggedEvents(state, { sku: rec.values.sku }) : []}
        facts={poOf(rec) ? [{ label: 'Purchase order', value: <span className="ent-mono">{poOf(rec)}</span> }] : []}
        actions={
          <>
            <Button onClick={() => navigate('documents')}>All documents</Button>
            {poOf(rec) && state?.sap?.pos?.[poOf(rec)] && <Button onClick={() => navigate(poOf(rec))}>Purchase order</Button>}
            <Button variant="primary" disabled={!s.allowed} onClick={() => setForm({ opId: rec.op, initial: rec.values, meta: rec.meta })}>
              Send again
            </Button>
          </>
        }
      />
    ) : (
      <NotFoundPage what="Document" onBack={() => navigate('documents')} backLabel="All documents" />
    )
  } else if (first && first !== 'documents') {
    const po = purchaseOrders(state).find((p) => p.id === first)
    content = po ? <OrderPage state={state} po={po} s={s} navigate={navigate} onNew={setForm} /> : <NotFoundPage what="Purchase order" onBack={() => navigate('')} backLabel="All purchase orders" />
  } else if (tab === 'documents') content = <DocumentList state={state} s={s} navigate={navigate} query={query} tabs={tabs} onNew={setForm} />
  else content = <OrderList state={state} s={s} navigate={navigate} query={query} tabs={tabs} onNew={setForm} />

  const poChoices = open.length ? open.map((p) => ({ value: p.id, label: `${p.id} (${p.products}, ${p.units} units)` })) : null
  return (
    <>
      {content}
      {form && (
        <OperationDialog
          open
          opId={form.opId}
          title={form.meta?.poId && form.opId === 'supplier-invoice' ? `Invoice for purchase order ${form.meta.poId}` : undefined}
          initial={form.opId === 'send-asn' && poChoices && !form.initial?.poId ? { poId: poChoices[0].value } : form.initial}
          choices={form.opId === 'send-asn' && poChoices ? { poId: poChoices.some((c) => c.value === form.initial?.poId) || !form.initial?.poId ? poChoices : [...poChoices, form.initial.poId] } : {}}
          hints={{ eta: 'The date the truck arrives at the Brightmart warehouse.', available: 'What your warehouse can deliver today.' }}
          onClose={() => setForm(null)}
          onSubmit={(values) => {
            const rec = s.send(form.opId, values, form.meta ?? {})
            if (rec) navigate(`documents/${rec.id}`)
            return Boolean(rec)
          }}
        />
      )}
    </>
  )
}
