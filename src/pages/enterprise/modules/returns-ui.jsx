// Returns to suppliers on the screens (src/lab/brightmart-supplier-returns.js): the warehouse posts them (Warehouse,
// Returns to suppliers), the supplier acknowledges them and sends its credit note (Partner portal, Supply, Returns) and
// Finance sees what is still owed (Supplier invoices, Returns and credit memos).
import { useState } from 'react'
import { acknowledgeReturn, blockedStockRows, blockStock, creditReturn, freeOf, owedToSuppliers, postSupplierReturn, RETURN_REASONS, returnableLines, returnablePos, returnsOf, STOCK_TYPES } from '../../../lab/brightmart-supplier-returns.js'
import { inventory } from '../../../lab/brightmart-control.js'
import { money, when } from '../../../lab/brightmart-sor.js'
import { Button, DataTable, Dialog, FormField, Kpi, KpiGroup, NumberInput, Page, Select, StatusBadge, TextInput, useConfirm, useToast } from '../ui.jsx'

const RETURN_STATUS = { SENT: { label: 'Waiting for the supplier', tone: 'warning' }, ACKNOWLEDGED: { label: 'Acknowledged', tone: 'info' }, CREDITED: { label: 'Credited', tone: 'success' } }
const linesOf = (x) => x.lines.map((l) => `${l.qty} x ${l.sku}`).join(', ')

function useAction(state, update, user) {
  const toast = useToast()
  return (fn, args) => {
    const r = fn(state, { ...args, by: user.name })
    if (r.state !== state) update(() => r.state)
    toast(r.message, r.ok ? 'success' : 'error')
    return r.ok
  }
}

const columns = [
  { key: 'id', label: 'Return delivery', mono: true },
  { key: 't', label: 'Posted', nowrap: true, render: (x) => when(x.t), sortValue: (x) => x.t ?? 0 },
  { key: 'poId', label: 'Purchase order', mono: true },
  { key: 'lines', label: 'Goods', render: linesOf, sortable: false },
  { key: 'reason', label: 'Reason', render: (x) => `${RETURN_REASONS[x.reason]}${x.note ? `: ${x.note}` : ''}` },
  { key: 'amount', label: 'Value', align: 'end', render: (x) => money(x.amount) },
  { key: 'status', label: 'Status', render: (x) => <StatusBadge tone={RETURN_STATUS[x.status]?.tone}>{RETURN_STATUS[x.status]?.label ?? x.status}</StatusBadge> },
  { key: 'credit', label: 'Credit memo', render: (x) => (x.credit ? `${x.credit.doc} (${x.credit.number})` : '-'), sortable: false },
]

function ReturnTable({ state, title, extra = [], rowActions, empty }) {
  return <DataTable title={title} rows={returnsOf(state)} columns={[...columns, ...extra]} rowActions={rowActions} emptyText={empty} />
}

// ---------- the warehouse ----------

function ReturnDialog({ state, onClose, onPost }) {
  const pos = returnablePos(state)
  const [poId, setPoId] = useState(pos[0] ?? '')
  const [from, setFrom] = useState('unrestricted')
  const [reason, setReason] = useState('SURPLUS')
  const [note, setNote] = useState('')
  const [qty, setQty] = useState({})
  const lines = returnableLines(state, poId).filter((l) => l.left > 0)
  const value = (l) => qty[`${poId}|${l.sku}`] ?? ''
  const given = lines.map((l) => ({ sku: l.sku, qty: value(l) })).filter((l) => l.qty !== '' && Number(l.qty) !== 0)
  return (
    <Dialog
      open
      size="lg"
      title="Return goods to the supplier"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!given.length} onClick={() => onPost({ poId, from, reason, note, lines: given }) && onClose()}>
            Post return delivery
          </Button>
        </>
      }
    >
      <p className="ent-muted">SAP posts movement type 122 against the purchase order. Damaged goods leave from blocked stock (block them first), surplus goods from unrestricted stock.</p>
      {pos.length ? (
        <>
          <FormField label="Purchase order" required>
            <Select value={poId} onChange={(e) => setPoId(e.target.value)} options={pos.map((id) => ({ value: id, label: `${id} (${returnableLines(state, id).map((l) => l.sku).join(', ')})` }))} />
          </FormField>
          <FormField label="Taken from" required>
            <Select
              value={from}
              onChange={(e) => {
                setFrom(e.target.value)
                setReason(e.target.value === 'blocked' ? 'DAMAGED' : 'SURPLUS')
              }}
              options={Object.entries(STOCK_TYPES).map(([v, label]) => ({ value: v, label }))}
            />
          </FormField>
          <FormField label="Reason" required>
            <Select value={reason} onChange={(e) => setReason(e.target.value)} options={Object.entries(RETURN_REASONS).map(([v, label]) => ({ value: v, label }))} />
          </FormField>
          <DataTable
            columnChooser={false}
            pageSize={0}
            rowKey="item"
            rows={lines}
            columns={[
              { key: 'sku', label: 'Article', mono: true },
              { key: 'left', label: 'Received, not returned', align: 'end' },
              { key: 'have', label: STOCK_TYPES[from], align: 'end', render: (l) => (from === 'blocked' ? l.blocked : l.free), sortable: false },
              { key: 'qty', label: 'Send back', align: 'end', sortable: false, render: (l) => <NumberInput aria-label={`Quantity of ${l.sku} to send back`} min={0} max={l.left} step={1} value={value(l)} onChange={(e) => setQty((q) => ({ ...q, [`${poId}|${l.sku}`]: e.target.value }))} /> },
            ]}
          />
          <FormField label="Note for the supplier">
            <TextInput value={note} onChange={(e) => setNote(e.target.value)} />
          </FormField>
        </>
      ) : (
        <p>Nothing can be returned: no goods were received against a purchase order, or everything received was already returned.</p>
      )}
    </Dialog>
  )
}

function BlockDialog({ state, onClose, onBlock }) {
  const rows = inventory(state).filter((x) => freeOf(state, x.sku) > 0 && x.inSap)
  const [sku, setSku] = useState(rows[0]?.sku ?? '')
  const [qty, setQty] = useState('1')
  const [reason, setReason] = useState('')
  return (
    <Dialog
      open
      title="Block damaged stock"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!sku || !(Number(qty) > 0) || !reason.trim()} onClick={() => onBlock({ sku, qty, reason }) && onClose()}>
            Move to blocked stock
          </Button>
        </>
      }
    >
      <p className="ent-muted">Damaged goods are not for sale: SAP moves them to blocked stock (movement type 344) until they go back to the supplier.</p>
      <FormField label="Article" required>
        <Select value={sku} onChange={(e) => setSku(e.target.value)} options={rows.map((x) => ({ value: x.sku, label: `${x.sku} ${x.name} (${freeOf(state, x.sku)} free)` }))} placeholder={rows.length ? undefined : 'No article with a stock record in SAP'} />
      </FormField>
      <FormField label="Quantity" required>
        <NumberInput min={1} step={1} value={qty} onChange={(e) => setQty(e.target.value)} />
      </FormField>
      <FormField label="What is wrong" required>
        <TextInput value={reason} onChange={(e) => setReason(e.target.value)} />
      </FormField>
    </Dialog>
  )
}

export function WarehouseReturns({ state, update, user, tabs, actions }) {
  const run = useAction(state, update, user)
  const [open, setOpen] = useState(null)
  const rows = returnsOf(state)
  const blocked = blockedStockRows(state)
  const may = ['Warehouse operator', 'Operations administrator'].includes(user?.role)
  return (
    <Page
      title="Warehouse"
      subtitle="Goods going back to the suppliers: damaged goods from blocked stock and surplus goods from stock."
      actions={
        <>
          {actions}
          <Button disabled={!may} onClick={() => setOpen('block')}>
            Block damaged stock
          </Button>
          <Button variant="primary" disabled={!may} onClick={() => setOpen('return')}>
            Return to supplier
          </Button>
        </>
      }
    >
      <KpiGroup>
        <Kpi label="Waiting for the supplier" value={rows.filter((x) => x.status === 'SENT').length} />
        <Kpi label="Waiting for a credit note" value={rows.filter((x) => x.status === 'ACKNOWLEDGED').length} />
        <Kpi label="Units in blocked stock" value={blocked.reduce((n, x) => n + x.blocked, 0)} tone={blocked.length ? 'warning' : 'neutral'} />
      </KpiGroup>
      {tabs}
      <ReturnTable state={state} title="Return deliveries" empty="No goods were returned to a supplier yet." />
      <DataTable
        title="Blocked stock"
        rowKey="sku"
        rows={blocked}
        emptyText="No stock is blocked."
        columns={[
          { key: 'sku', label: 'Article', mono: true },
          { key: 'name', label: 'Name' },
          { key: 'blocked', label: 'Blocked', align: 'end' },
        ]}
      />
      {open === 'return' && <ReturnDialog state={state} onClose={() => setOpen(null)} onPost={(args) => run(postSupplierReturn, args)} />}
      {open === 'block' && <BlockDialog state={state} onClose={() => setOpen(null)} onBlock={(args) => run(blockStock, args)} />}
    </Page>
  )
}

// ---------- the supplier ----------

export function SupplierReturns({ state, update, user, tabs, allowed }) {
  const run = useAction(state, update, user)
  const confirm = useConfirm()
  const acknowledge = async (x) => {
    const ok = await confirm({ title: `Acknowledge return ${x.id}?`, message: `You take back ${linesOf(x)} from purchase order ${x.poId}. Send your credit note for ${money(x.amount)} afterwards.`, confirmLabel: 'Acknowledge' })
    if (ok) run(acknowledgeReturn, { id: x.id })
  }
  const credit = async (x) => {
    const number = await confirm({ title: `Credit note for return ${x.id}`, message: `Brightmart posts a credit memo of ${money(x.amount)} and owes you that much less.`, confirmLabel: 'Send credit note', input: { label: 'Credit note number', initial: `NW-CN-${x.id.slice(-4)}`, required: true } })
    if (number) run(creditReturn, { id: x.id, number })
  }
  return (
    <Page title="Supply" subtitle="Goods Brightmart sent back to you. Acknowledge each return, then send your credit note.">
      {tabs}
      <ReturnTable
        state={state}
        title="Returns"
        empty="Brightmart sent nothing back."
        rowActions={(x) => (x.status === 'SENT' ? [{ label: 'Acknowledge', disabled: !allowed, onClick: () => acknowledge(x) }] : x.status === 'ACKNOWLEDGED' ? [{ label: 'Send credit note', disabled: !allowed, onClick: () => credit(x) }] : [])}
      />
    </Page>
  )
}

// ---------- Finance ----------

export function FinanceReturns({ state, tabs }) {
  const owed = owedToSuppliers(state)
  return (
    <Page title="Supplier invoices" subtitle="Returns to the suppliers and their credit memos. A credit memo reduces what is owed.">
      <KpiGroup>
        <Kpi label="Invoiced by suppliers" value={money(owed.invoiced)} />
        <Kpi label="Credit memos" value={money(owed.credited)} />
        <Kpi label="Owed to suppliers" value={money(owed.owed)} hint={owed.owed < 0 ? 'The supplier owes Brightmart' : 'Invoices less credit memos'} />
        <Kpi label="Credit still expected" value={money(returnsOf(state).filter((x) => !x.credit).reduce((n, x) => n + x.amount, 0))} />
      </KpiGroup>
      {tabs}
      <ReturnTable state={state} title="Returns and credit memos" empty="No goods were returned to a supplier yet." />
    </Page>
  )
}
