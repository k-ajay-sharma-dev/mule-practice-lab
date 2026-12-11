// Inventory: the stock of every article as SAP has it (on hand, reserved for orders, available), the reorder points and
// what is on order from suppliers; one object page per article with its stock movements, goods receipts against
// purchase orders, adjustments with a reason, counts and replenishment orders. The actions post to SAP through the
// System APIs (src/lab/brightmart-control.js, brightmart-sor.js), so the web shop, the phone and the logs move with them.
// Routes: '' stock list (list report), '<sku>' one article.
import { useState } from 'react'
import { adjustStock, inventory, openPurchaseOrders, receiveGoods, replenish } from '../../../lab/brightmart-control.js'
import { binOf, countStock, when, wmsOrders } from '../../../lab/brightmart-sor.js'
import { canOpen } from '../auth.js'
import { routeOf } from '../modules.js'
import { Button, DataTable, Dialog, EmptyState, FormField, ListReport, Menu, NumberInput, ObjectPage, Page, Select, StatusBadge, TextInput, Timeline, useConfirm, useToast } from '../ui.jsx'

// the events module is written by another team: when it is there, the object page shows where the stock went
const EVENTS = Object.values(import.meta.glob('../../../lab/brightmart-events.js', { eager: true }))[0] ?? null
const eventsFor = (state, key) => {
  try {
    const list = EVENTS?.eventsFor?.(state, key)
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

// ---------- who may do what ----------

const ADMIN = 'Operations administrator'
const RIGHTS = {
  receive: ['Warehouse operator', ADMIN],
  adjust: ['Warehouse operator', 'Store associate', ADMIN],
  count: ['Warehouse operator', 'Store associate', ADMIN],
  replenish: ['Warehouse operator', 'Merchandiser', ADMIN],
}
const may = (user, right) => (RIGHTS[right] ?? []).includes(user?.role)
const RIGHT_TEXT = { receive: 'post goods receipts', adjust: 'adjust stock', count: 'record stock counts', replenish: 'order from suppliers' }

function useRun({ state, update, user }) {
  const toast = useToast()
  return (right, fn, ...args) => {
    if (!may(user, right)) {
      toast(`Your role (${user?.role ?? 'none'}) may not ${RIGHT_TEXT[right] ?? 'do this'}.`, 'error')
      return null
    }
    let r
    try {
      r = fn(state, ...args)
    } catch (e) {
      toast(`SAP did not answer: ${e.message}`, 'error')
      return null
    }
    if (r?.ok) update(() => r.state)
    if (r?.message) toast(r.message, r.ok ? 'success' : 'error')
    return r
  }
}

// ---------- words ----------

const LEVELS = { ok: { label: 'In stock', tone: 'success' }, low: { label: 'Low', tone: 'warning' }, out: { label: 'Out of stock', tone: 'danger' } }
const Level = ({ status }) => <StatusBadge tone={LEVELS[status]?.tone}>{LEVELS[status]?.label ?? status}</StatusBadge>
const below = (r) => r.available <= r.reorderPoint
const REASONS = ['Damaged', 'Expired', 'Found in another bin', 'Theft or loss', 'Returned to stock', 'Correction of an error']
const rowsOf = (state) => inventory(state).map((r) => ({ ...r, bin: binOf(r.sku) }))
const posFor = (state, sku) =>
  openPurchaseOrders(state)
    .filter((po) => po.items.some((i) => i.sku === sku))
    .map((po) => {
      const raw = state.sap?.pos?.[po.id] ?? {}
      return { id: po.id, vendor: raw.vendor ?? 'Northwind Supplies', t: raw.t, qty: po.items.filter((i) => i.sku === sku).reduce((n, i) => n + i.qty, 0) }
    })

// ---------- the dialogs of the actions ----------

function ActionDialog({ title, submit, disabled, onClose, onSubmit, children }) {
  return (
    <Dialog
      open
      size="sm"
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="inv-action-form" disabled={disabled}>
            {submit}
          </Button>
        </>
      }
    >
      <form
        id="inv-action-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!disabled) onSubmit()
        }}
      >
        {children}
      </form>
    </Dialog>
  )
}

const whole = (v) => String(v).trim() !== '' && Number.isInteger(Number(v))

function ReceiveDialog({ state, row, po: givenPo, onClose, onDone }) {
  const pos = posFor(state, row.sku)
  const [po, setPo] = useState(givenPo ?? pos[0]?.id ?? '')
  const [qty, setQty] = useState(String(pos.find((x) => x.id === (givenPo ?? pos[0]?.id))?.qty ?? ''))
  const [note, setNote] = useState('')
  const pick = (id) => {
    setPo(id)
    const found = pos.find((x) => x.id === id)
    if (found) setQty(String(found.qty))
  }
  return (
    <ActionDialog title={`Goods receipt: ${row.name}`} submit="Post goods receipt" disabled={!whole(qty) || Number(qty) < 1} onClose={onClose} onSubmit={() => onDone({ sku: row.sku, qty, poId: po, note })}>
      <FormField label="Purchase order" hint={pos.length ? 'The purchase order is closed by the receipt.' : 'No purchase order is open for this article: the receipt is posted without one.'}>
        <Select value={po} onChange={(e) => pick(e.target.value)} placeholder="Without a purchase order" options={pos.map((x) => ({ value: x.id, label: `${x.id}, ${x.qty} ordered from ${x.vendor}` }))} />
      </FormField>
      <FormField label="Quantity received" required>
        <NumberInput min={1} step={1} value={qty} onChange={(e) => setQty(e.target.value)} />
      </FormField>
      <FormField label="Delivery note" hint="Optional, for example the number on the supplier's paperwork">
        <TextInput value={note} maxLength={100} onChange={(e) => setNote(e.target.value)} />
      </FormField>
    </ActionDialog>
  )
}

function AdjustDialog({ row, onClose, onDone }) {
  const [delta, setDelta] = useState('')
  const [reason, setReason] = useState('')
  const [other, setOther] = useState('')
  const why = reason === 'Other' ? other.trim() : reason
  const n = Number(delta)
  return (
    <ActionDialog title={`Adjust stock: ${row.name}`} submit="Post adjustment" disabled={!whole(delta) || n === 0 || !why} onClose={onClose} onSubmit={() => onDone({ sku: row.sku, delta, reason: why })}>
      <p className="ent-muted">
        On hand {row.onHand}, reserved for orders {row.reserved}, available {row.available}. Only available stock can be taken off.
      </p>
      <FormField label="Change" hint="Negative to take stock off, for example -3; positive to add" required>
        <NumberInput step={1} value={delta} onChange={(e) => setDelta(e.target.value)} />
      </FormField>
      <FormField label="Reason" required>
        <Select value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Choose a reason" options={[...REASONS, 'Other']} />
      </FormField>
      {reason === 'Other' && (
        <FormField label="Describe the reason" required>
          <TextInput value={other} maxLength={100} onChange={(e) => setOther(e.target.value)} />
        </FormField>
      )}
    </ActionDialog>
  )
}

function CountDialog({ state, row, onClose, onDone }) {
  const [counted, setCounted] = useState('')
  const system = state.sap?.materials?.[row.sku]?.unrestricted
  return (
    <ActionDialog title={`Count: ${row.name}`} submit="Record count" disabled={!whole(counted) || Number(counted) < 0} onClose={onClose} onSubmit={() => onDone(counted)}>
      <p className="ent-muted">Count every unit in bin {row.bin}, including what is set aside for orders. {system === undefined ? 'SAP has no stock record for this article yet.' : `SAP has ${system} unrestricted.`}</p>
      <FormField label="Counted quantity" required>
        <NumberInput min={0} step={1} value={counted} onChange={(e) => setCounted(e.target.value)} />
      </FormField>
    </ActionDialog>
  )
}

function OrderDialog({ row, onClose, onDone }) {
  const [qty, setQty] = useState(String(row.suggested))
  return (
    <ActionDialog title={`Order more: ${row.name}`} submit="Create purchase order" disabled={!whole(qty) || Number(qty) < 1} onClose={onClose} onSubmit={() => onDone({ sku: row.sku, qty })}>
      <p className="ent-muted">
        Available {row.available}, reorder point {row.reorderPoint}, already on order {row.onOrder}. The suggestion brings stock to three times the reorder point. The purchase order is created in SAP and sent to the supplier.
      </p>
      <FormField label="Quantity" required>
        <NumberInput min={1} step={1} value={qty} onChange={(e) => setQty(e.target.value)} />
      </FormField>
    </ActionDialog>
  )
}

// the dialogs and actions of the module: open(kind, row, extra) shows a dialog, the dialog runs the engine action
function useStockActions({ state, update, user }) {
  const run = useRun({ state, update, user })
  const confirm = useConfirm()
  const toast = useToast()
  const [open, setOpen] = useState(null)
  const close = () => setOpen(null)
  const show = (kind, row, extra) => (may(user, kind) ? setOpen({ kind, row, extra }) : toast(`Your role (${user?.role}) may not ${RIGHT_TEXT[kind]}.`, 'error'))
  const done = (r) => r?.ok && close()

  const adjust = async (args) => {
    if (Number(args.delta) < 0) {
      const ok = await confirm({ title: `Take ${-Number(args.delta)} off ${args.sku}?`, message: `The stock in SAP goes down and the web shop sells ${-Number(args.delta)} fewer. Reason: ${args.reason}.`, confirmLabel: 'Take off stock', tone: 'danger' })
      if (!ok) return
    }
    done(run('adjust', adjustStock, args))
  }
  const count = async (row, counted) => {
    const system = state.sap?.materials?.[row.sku]?.unrestricted
    if (system !== undefined && Number(counted) < system) {
      const ok = await confirm({ title: `Record ${counted} for ${row.sku}?`, message: `SAP has ${system}. ${system - Number(counted)} unit(s) are written off.`, confirmLabel: 'Record count', tone: 'danger' })
      if (!ok) return
    }
    done(run('count', countStock, row.sku, counted, 'Cycle count'))
  }
  const orderMany = async (rows) => {
    if (!may(user, 'replenish')) return show('replenish', rows[0])
    const ok = await confirm({ title: `Order ${rows.length} article${rows.length === 1 ? '' : 's'}?`, message: `One purchase order per article, each for the suggested quantity: ${rows.map((r) => `${r.sku} x ${r.suggested}`).join(', ')}. They go to the supplier at once.`, confirmLabel: 'Create purchase orders' })
    if (!ok) return
    run('replenish', (start) => {
      let s = start
      const made = []
      const failed = []
      for (const r of rows) {
        const res = replenish(s, { sku: r.sku, qty: r.suggested })
        if (res.ok) {
          s = res.state
          made.push(r.sku)
        } else failed.push(`${r.sku}: ${res.message}`)
      }
      return { ok: made.length > 0, state: s, message: made.length ? `Purchase orders created for ${made.join(', ')}.${failed.length ? ` Not ordered: ${failed.join('; ')}` : ''}` : (failed[0] ?? 'Nothing was ordered.') }
    })
  }

  let dialog = null
  if (open?.kind === 'receive') dialog = <ReceiveDialog state={state} row={open.row} po={open.extra} onClose={close} onDone={(args) => done(run('receive', receiveGoods, args))} />
  if (open?.kind === 'adjust') dialog = <AdjustDialog row={open.row} onClose={close} onDone={adjust} />
  if (open?.kind === 'count') dialog = <CountDialog state={state} row={open.row} onClose={close} onDone={(counted) => count(open.row, counted)} />
  if (open?.kind === 'replenish') dialog = <OrderDialog row={open.row} onClose={close} onDone={(args) => done(run('replenish', replenish, args))} />

  const menu = (row) =>
    [
      may(user, 'receive') && { label: 'Post goods receipt', onClick: () => show('receive', row) },
      may(user, 'adjust') && { label: 'Adjust stock', onClick: () => show('adjust', row) },
      may(user, 'count') && { label: 'Record a count', onClick: () => show('count', row) },
      may(user, 'replenish') && { label: 'Order more', onClick: () => show('replenish', row) },
    ].filter(Boolean)
  return { show, orderMany, menu, dialog }
}

// ---------- list report ----------

const FILTERS = [
  { key: 'status', label: 'Stock level', options: Object.entries(LEVELS).map(([value, l]) => ({ value, label: l.label })) },
  { key: 'category', label: 'Category', options: [] },
  { key: 'below', label: 'Below reorder point', type: 'toggle', test: (r) => below(r) },
  { key: 'onOrder', label: 'On order', type: 'toggle', test: (r) => r.onOrder > 0 },
]
const VARIANTS = [
  { id: 'below', name: 'Below reorder point', filters: { below: true }, sort: { key: 'available', dir: 'asc' } },
  { id: 'low', name: 'Low stock', filters: { status: 'low' }, sort: { key: 'available', dir: 'asc' } },
  { id: 'out', name: 'Out of stock', filters: { status: 'out' } },
  { id: 'on-order', name: 'On order', filters: { onOrder: true } },
]

function StockList({ state, update, user, navigate, query }) {
  const rows = rowsOf(state)
  const a = useStockActions({ state, update, user })
  const categories = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort()
  const filters = FILTERS.map((f) => (f.key === 'category' ? { ...f, options: categories } : f))
  return (
    <>
      <ListReport
        id="inventory-stock"
        title="Inventory"
        subtitle="Stock of every article as SAP has it. Available is what the web shop and the mobile app can still sell."
        rows={rows}
        rowKey="sku"
        filters={filters}
        variants={VARIANTS}
        initialVariant={query.get('view') ?? undefined}
        searchPlaceholder="Article number, name or bin"
        searchText={(r) => `${r.sku} ${r.name} ${r.bin} ${r.category}`}
        onRowClick={(r) => navigate(r.sku)}
        rowActions={(r) => {
          const list = a.menu(r)
          const first = below(r) ? list.find((x) => x.label === 'Order more') : null
          return [...(first ? [first] : []), ...list.filter((x) => x !== first), { label: 'Open', onClick: () => navigate(r.sku) }]
        }}
        bulkActions={may(user, 'replenish') ? [{ label: 'Order the suggested quantity', onClick: (sel) => a.orderMany(sel) }] : undefined}
        columns={[
          { key: 'sku', label: 'Article', mono: true, nowrap: true },
          { key: 'name', label: 'Name' },
          { key: 'category', label: 'Category', render: (r) => r.category || '-' },
          { key: 'bin', label: 'Bin', mono: true, hidden: true },
          { key: 'onHand', label: 'On hand', align: 'end' },
          { key: 'reserved', label: 'Reserved', align: 'end' },
          { key: 'available', label: 'Available', align: 'end' },
          { key: 'reorderPoint', label: 'Reorder point', align: 'end' },
          { key: 'onOrder', label: 'On order', align: 'end' },
          { key: 'status', label: 'Level', render: (r) => <Level status={r.status} />, sortValue: (r) => ['out', 'low', 'ok'].indexOf(r.status) },
          { key: 'suggested', label: 'Suggested order', align: 'end', hidden: true },
          { key: 'inSap', label: 'In SAP', hidden: true, render: (r) => (r.inSap ? 'Yes' : 'Not yet') },
        ]}
        emptyText={rows.length ? undefined : 'There are no articles in the catalogue.'}
      />
      {a.dialog}
    </>
  )
}

// ---------- object page: one article ----------

const KIND = { receipt: 'Goods receipt', adjustment: 'Stock adjustment', blocked: 'Moved to blocked stock', 'vendor-return': 'Returned to supplier' }

function ArticlePage({ state, update, user, navigate, sku }) {
  const a = useStockActions({ state, update, user })
  const row = rowsOf(state).find((r) => r.sku === sku)
  if (!row)
    return (
      <Page title="Article not found">
        <EmptyState title={`There is no article ${sku}`} text="Check the article number, or open the stock list." action={<Button onClick={() => navigate('')}>All articles</Button>} />
      </Page>
    )
  const pos = posFor(state, sku)
  const material = state.sap?.materials?.[sku]
  const movements = (state.shop?.movements ?? []).filter((m) => m.sku === sku).map((m) => ({ id: m.doc, kind: 'event', title: `${KIND[m.kind] ?? 'Stock movement'} ${m.delta > 0 ? '+' : ''}${m.delta}`, text: `${m.doc}: ${m.text}`, author: 'SAP', t: m.t, tone: m.delta < 0 ? 'warning' : undefined }))
  const waiting = wmsOrders(state).filter((o) => o.stage !== 'shipped' && o.items.some((i) => i.sku === sku))
  const picks = waiting.map((o) => ({ id: `order-${o.orderId}`, kind: 'event', title: `Reserved for order ${o.orderId}`, text: `${o.items.filter((i) => i.sku === sku).reduce((n, i) => n + i.qty, 0)} unit(s), ${o.stage === 'to do' ? 'not picked yet' : o.stage}.`, author: 'Order management', t: o.placedAt }))
  const flow = eventsFor(state, { sku }).map((e, i) => ({ id: `flow-${i}`, kind: 'event', title: e.title ?? e.what ?? e.text ?? 'Event', text: e.title ? (e.text ?? e.what ?? e.detail) : undefined, author: e.system ?? e.app ?? e.source ?? 'Integration', t: e.t ?? e.when }))
  const items = [...movements, ...picks, ...flow].sort((x, y) => (Number(y.t) || 0) - (Number(x.t) || 0)).map((x) => ({ ...x, when: x.t ? when(x.t) : undefined }))
  const menu = a.menu(row)
  const primary = below(row) ? menu.find((x) => x.label === 'Order more') : pos.length ? menu.find((x) => x.label === 'Post goods receipt') : null
  const rest = menu.filter((x) => x !== primary)
  const more = [...rest, canOpen(user, 'products') && { label: 'Open the product', onClick: () => navigate(routeOf('products', sku)) }].filter(Boolean)

  return (
    <>
      <ObjectPage
        title={row.name}
        subtitle={[row.sku, row.category, `bin ${row.bin}`].filter(Boolean).join(', ')}
        status={[{ label: LEVELS[row.status].label, tone: LEVELS[row.status].tone }, ...(material?.lockedBy ? [{ label: `Locked by ${material.lockedBy}`, tone: 'warning' }] : [])]}
        actions={
          <>
            <Button variant="ghost" icon="chevron-left" onClick={() => navigate('')}>
              Inventory
            </Button>
            {primary && (
              <Button variant="primary" onClick={primary.onClick}>
                {primary.label}
              </Button>
            )}
            {more.length > 0 && <Menu label="More" items={more} />}
          </>
        }
        facts={[
          { label: 'Article', value: <span className="ent-mono">{row.sku}</span> },
          { label: 'Category', value: row.category },
          { label: 'Bin', value: <span className="ent-mono">{row.bin}</span> },
          { label: 'Unit', value: row.unit },
          { label: 'Plant', value: material ? `${material.plant ?? '1000'}, storage location ${material.sloc ?? '0001'}` : 'Not in SAP yet' },
          { label: 'SAP unrestricted', value: material?.unrestricted ?? '-' },
          { label: 'Suggested order', value: below(row) ? row.suggested : 'None needed' },
        ]}
        kpis={[
          { label: 'On hand', value: row.onHand },
          { label: 'Reserved', value: row.reserved, hint: 'For orders not shipped' },
          { label: 'Available', value: row.available, tone: row.status === 'out' ? 'danger' : row.status === 'low' ? 'warning' : 'success' },
          { label: 'Reorder point', value: row.reorderPoint },
          { label: 'On order', value: row.onOrder, tone: row.onOrder ? 'info' : 'neutral' },
        ]}
        sections={[
          {
            id: 'movements',
            title: 'Stock movements',
            count: items.length,
            content: <Timeline items={items} emptyText="No stock has moved for this article yet. Receipts, adjustments and orders show here." />,
          },
          {
            id: 'purchase-orders',
            title: 'Open purchase orders',
            count: pos.length,
            actions: may(user, 'replenish') && (
              <Button size="sm" onClick={() => a.show('replenish', row)}>
                Order more
              </Button>
            ),
            content: (
              <DataTable
                rows={pos}
                pageSize={0}
                columnChooser={false}
                emptyText="Nothing is on order for this article."
                rowActions={may(user, 'receive') ? (po) => [{ label: 'Receive', onClick: () => a.show('receive', row, po.id) }] : undefined}
                columns={[
                  { key: 'id', label: 'Purchase order', mono: true },
                  { key: 'vendor', label: 'Supplier' },
                  { key: 'qty', label: 'Quantity', align: 'end' },
                  { key: 't', label: 'Created', nowrap: true, render: (po) => when(po.t) },
                ]}
              />
            ),
          },
          {
            id: 'orders',
            title: 'Orders waiting for this article',
            count: waiting.length,
            content: (
              <DataTable
                rowKey="orderId"
                rows={waiting}
                pageSize={0}
                columnChooser={false}
                emptyText="No open order needs this article."
                onRowClick={canOpen(user, 'warehouse') ? (o) => navigate(routeOf('warehouse', o.orderId)) : undefined}
                columns={[
                  { key: 'orderId', label: 'Order', mono: true },
                  { key: 'qty', label: 'Quantity', align: 'end', render: (o) => o.items.filter((i) => i.sku === sku).reduce((n, i) => n + i.qty, 0) },
                  { key: 'stage', label: 'Warehouse stage', render: (o) => (o.hold ? <StatusBadge tone="warning">On hold</StatusBadge> : o.stage === 'to do' ? 'To pick' : o.stage.charAt(0).toUpperCase() + o.stage.slice(1)) },
                  { key: 'placedAt', label: 'Placed', render: (o) => when(o.placedAt) },
                ]}
              />
            ),
          },
        ]}
      />
      {a.dialog}
    </>
  )
}

export default function InventoryModule({ state, update, user, navigate, path, query }) {
  const [first] = path.split('/')
  if (first) return <ArticlePage state={state} update={update} user={user} navigate={navigate} sku={decodeURIComponent(first)} />
  return <StockList state={state} update={update} user={user} navigate={navigate} query={query} />
}
