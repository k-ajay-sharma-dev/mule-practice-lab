// The pieces of the inbound supply chain shared by Supply (the supplier's portal), Supplier invoices (Finance) and the
// Inbound tab of Warehouse: the words and tones of the statuses, the table of a three-way match, and running an
// operation of brightmart-inbound.js into a history the way runIntoHistory of store.jsx does for brightmart-ops.js.
import { operationOf } from '../../../lab/brightmart-ops.js'
import { BLOCK_REASONS, inboundOperationOf, TOLERANCE } from '../../../lab/brightmart-inbound.js'
import { money } from '../../../lab/brightmart-sor.js'
import { DataTable, StatusBadge } from '../ui.jsx'

export const PO_STATUS = {
  OPEN: { label: 'Open', tone: 'info' },
  CONFIRMED: { label: 'Confirmed', tone: 'info' },
  SHIPPED: { label: 'Shipped', tone: 'accent' },
  PARTIAL: { label: 'Partly received', tone: 'warning' },
  RECEIVED: { label: 'Received', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
}
export const PoBadge = ({ status }) => <StatusBadge tone={PO_STATUS[status]?.tone ?? 'neutral'}>{PO_STATUS[status]?.label ?? status}</StatusBadge>

export const INVOICE_STATUS = { POSTED: { label: 'Posted', tone: 'success' }, BLOCKED: { label: 'Blocked for payment', tone: 'danger' }, REJECTED: { label: 'Rejected', tone: 'neutral' } }
export const InvoiceBadge = ({ status }) => <StatusBadge tone={INVOICE_STATUS[status]?.tone ?? 'neutral'}>{INVOICE_STATUS[status]?.label ?? status}</StatusBadge>

export const CONFIRMATION = { AC: 'Accepted as ordered', AE: 'Accepted with changes', RJ: 'Rejected' }
export const reasonText = (r) => BLOCK_REASONS[r] ?? r
export const toleranceText = `A price above the purchase order blocks the invoice when it is more than ${TOLERANCE.pct}% or more than ${money(TOLERANCE.eur)} on a line. Invoicing more than was received blocks it too.`

// The lines of a three-way match: purchase order price and quantity received against the invoice
export function MatchTable({ rows = [] }) {
  return (
    <DataTable
      columnChooser={false}
      pageSize={0}
      rowKey="sku"
      rows={rows}
      emptyText="No lines."
      columns={[
        { key: 'sku', label: 'Article', mono: true },
        { key: 'qty', label: 'Invoiced', align: 'end' },
        { key: 'received', label: 'Received', align: 'end', render: (x) => (x.poPrice === null ? '-' : `${x.received}${x.invoicedBefore ? ` (${x.invoicedBefore} invoiced before)` : ''}`) },
        { key: 'price', label: 'Invoice price', align: 'end', render: (x) => money(x.price) },
        { key: 'poPrice', label: 'Order price', align: 'end', render: (x) => (x.poPrice === null ? '-' : money(x.poPrice)) },
        { key: 'variance', label: 'Price variance', align: 'end', render: (x) => (x.variance ? `${money(x.variance)} (${x.pct > 0 ? '+' : ''}${x.pct}%)` : '-') },
        { key: 'reasons', label: 'Check', render: (x) => (x.reasons.length ? <StatusBadge tone="danger">{x.reasons.map(reasonText).join('; ')}</StatusBadge> : <StatusBadge tone={x.warning ? 'warning' : 'success'}>{x.warning ?? 'Matches'}</StatusBadge>) },
      ]}
    />
  )
}

const KEEP = 200
// Runs the operation opId (brightmart-inbound.js first, else brightmart-ops.js) and keeps the run in state[ns].records.
// Returns { state, record, result }; record is null when the input was refused before anything was sent.
export function runInbound(state, ns, { opId, values, prefix, user, meta = {} }) {
  const op = inboundOperationOf(opId) ?? operationOf(opId)
  if (!op) return { state, record: null, result: { ok: false, summary: 'This operation is not available.' } }
  const result = op.run(state, values)
  if (!result.hops?.length) return { state, record: null, result }
  const box = state[ns] ?? {}
  const seq = (box.seq ?? 0) + 1
  const record = {
    id: `${prefix}-${String(seq).padStart(4, '0')}`,
    op: opId,
    title: op.title,
    values: { ...Object.fromEntries(op.fields.map((f) => [f.key, f.default])), ...values },
    meta: { ...meta, ...(result.out && { out: result.out }) },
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
  const next = result.state
  return { state: { ...next, [ns]: { ...(next[ns] ?? {}), seq, records: [...(next[ns]?.records ?? []), record].slice(-KEEP) } }, record, result }
}

// the lines of a run as text: [{ sku, qty, price? }] or the text the field took
export const linesText = (lines) => (Array.isArray(lines) ? lines.map((l) => `${l.qty} x ${l.sku}${l.price ? ` at ${money(l.price)}` : ''}`).join(', ') : String(lines ?? '').trim())
