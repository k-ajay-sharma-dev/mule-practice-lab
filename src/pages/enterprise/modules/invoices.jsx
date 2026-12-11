// Supplier invoices: the work of accounts payable. Every invoice a supplier sent is posted in SAP with the three-way
// match of src/lab/brightmart-inbound.js: the price against the purchase order, the quantity against the goods receipts.
// An invoice outside the tolerances carries payment block R; Finance releases it (MRBR) or rejects it, and the supplier
// gets it back. Routes: '' the invoices (list report), '<SAP document>' one invoice.
import { invoicesOf, purchaseOrderViews, rejectInvoice, releaseInvoice } from '../../../lab/brightmart-inbound.js'
import { money, when } from '../../../lab/brightmart-sor.js'
import { canOpen } from '../auth.js'
import { routeOf } from '../modules.js'
import { Button, DataTable, EmptyState, Kpi, KpiGroup, ListReport, ObjectPage, Page, Tabs, useConfirm, useToast } from '../ui.jsx'
import { FinanceReturns } from './returns-ui.jsx'
import { InvoiceBadge, MatchTable, PoBadge, reasonText, toleranceText } from './inbound-ui.jsx'

const FINANCE = ['Finance analyst', 'Operations administrator']
const may = (user) => FINANCE.includes(user?.role)

function useDecide({ state, update, user }) {
  const toast = useToast()
  const confirm = useConfirm()
  const run = (fn, args) => {
    if (!may(user)) return toast('Only finance can release or reject a supplier invoice.', 'error')
    const r = fn(state, { ...args, by: user.name })
    if (r.ok) update(() => r.state)
    toast(r.message, r.ok ? 'success' : 'error')
  }
  const release = async (x) => {
    const ok = await confirm({ title: `Release invoice ${x.number}?`, message: `Payment block R is lifted and ${money(x.amount)} is paid to ${x.supplier} on the next payment run, although: ${x.reasons.map(reasonText).join('; ')}.`, confirmLabel: 'Release for payment' })
    if (ok) run(releaseInvoice, { doc: x.doc })
  }
  const reject = async (x) => {
    const reason = await confirm({ title: `Reject invoice ${x.number}?`, message: `SAP reverses document ${x.doc} and ${x.supplier} is asked for a credit note or a corrected invoice. This cannot be undone.`, confirmLabel: 'Reject invoice', tone: 'danger', input: { label: 'Reason for the supplier', initial: x.reasons.includes('PRICE') ? 'The price is not the price of the purchase order.' : 'Invoiced more than was delivered.', required: true } })
    if (reason) run(rejectInvoice, { doc: x.doc, reason: typeof reason === 'string' ? reason : 'Rejected by finance' })
  }
  return { release, reject }
}

const tabsOf = (value, navigate) => (
  <Tabs label="Supplier invoices" value={value} onChange={(id) => navigate(id === 'invoices' ? '' : id)} tabs={[{ id: 'invoices', label: 'Invoices' }, { id: 'returns', label: 'Returns and credit memos' }]} />
)

function InvoiceList({ state, update, user, navigate, query }) {
  const rows = invoicesOf(state)
  const d = useDecide({ state, update, user })
  const blocked = rows.filter((x) => x.status === 'BLOCKED')
  return (
    <ListReport
      id="supplier-invoices"
      title="Supplier invoices"
      subtitle={`Invoices of the suppliers, matched in SAP with the purchase order and the goods receipts. ${toleranceText}`}
      headerContent={
        <>
        {tabsOf('invoices', navigate)}
        <KpiGroup>
          <Kpi label="Blocked for payment" value={blocked.length} tone={blocked.length ? 'danger' : 'neutral'} hint="Payment block R" />
          <Kpi label="Blocked amount" value={money(blocked.reduce((n, x) => n + x.amount, 0))} />
          <Kpi label="Posted, free for payment" value={rows.filter((x) => x.status === 'POSTED').length} tone="success" />
          <Kpi label="Rejected" value={rows.filter((x) => x.status === 'REJECTED').length} />
        </KpiGroup>
        </>
      }
      rows={rows}
      rowKey="doc"
      initialVariant={query.get('view') ?? undefined}
      variants={[
        { id: 'blocked', name: 'Blocked for payment', filters: { status: 'BLOCKED' } },
        { id: 'posted', name: 'Posted', filters: { status: 'POSTED' } },
      ]}
      filters={[
        { key: 'status', label: 'Status', options: [{ value: 'BLOCKED', label: 'Blocked for payment' }, { value: 'POSTED', label: 'Posted' }, { value: 'REJECTED', label: 'Rejected' }] },
        { key: 'reason', label: 'Block reason', options: [{ value: 'PRICE', label: 'Price variance' }, { value: 'QUANTITY', label: 'Quantity variance' }, { value: 'AMOUNT', label: 'Amount' }, { value: 'NOT_ON_PO', label: 'Not on the order' }], test: (x, v) => x.reasons.includes(v) },
      ]}
      searchPlaceholder="Invoice, SAP document, purchase order or supplier"
      searchText={(x) => `${x.number} ${x.doc} ${x.poId} ${x.supplier}`}
      onRowClick={(x) => navigate(x.doc)}
      rowActions={(x) => (x.status === 'BLOCKED' && may(user) ? [{ label: 'Release', onClick: () => d.release(x) }, { label: 'Reject', tone: 'danger', onClick: () => d.reject(x) }] : [{ label: 'Open', onClick: () => navigate(x.doc) }])}
      emptyText={rows.length ? undefined : 'No supplier invoices yet. A supplier sends one from the Partner portal, Supply, after the delivery.'}
      columns={[
        { key: 'doc', label: 'SAP document', mono: true },
        { key: 'number', label: 'Invoice', mono: true },
        { key: 'supplier', label: 'Supplier' },
        { key: 'poId', label: 'Purchase order', mono: true },
        { key: 't', label: 'Received', nowrap: true, render: (x) => when(x.t), sortValue: (x) => x.t ?? 0 },
        { key: 'amount', label: 'Amount', align: 'end', render: (x) => money(x.amount) },
        { key: 'variance', label: 'Price variance', align: 'end', render: (x) => (x.variance ? money(x.variance) : '-') },
        { key: 'status', label: 'Status', render: (x) => <InvoiceBadge status={x.status} /> },
        { key: 'reasons', label: 'Block reason', render: (x) => (x.status === 'BLOCKED' ? x.reasons.map(reasonText).join('; ') : '-'), sortable: false },
      ]}
    />
  )
}

function InvoicePage({ state, update, user, navigate, doc }) {
  const d = useDecide({ state, update, user })
  const x = invoicesOf(state).find((i) => i.doc === doc)
  if (!x)
    return (
      <Page title="Invoice not found">
        <EmptyState title={`There is no invoice document ${doc}`} text="SAP keeps the newest supplier invoices of the practice environment." action={<Button onClick={() => navigate('')}>All supplier invoices</Button>} />
      </Page>
    )
  const po = purchaseOrderViews(state).find((p) => p.id === x.poId)
  const decided = x.released ? `Released by ${x.released.by} on ${when(x.released.t)}` : x.rejected ? `Rejected by ${x.rejected.by} on ${when(x.rejected.t)}: ${x.rejected.reason}` : null
  return (
    <ObjectPage
      title={`Invoice ${x.number}`}
      subtitle={`${x.supplier}, purchase order ${x.poId}`}
      status={<InvoiceBadge status={x.status} />}
      actions={
        <>
          <Button variant="ghost" icon="chevron-left" onClick={() => navigate('')}>
            Supplier invoices
          </Button>
          {x.status === 'BLOCKED' && may(user) && (
            <>
              <Button variant="danger" onClick={() => d.reject(x)}>
                Reject
              </Button>
              <Button variant="primary" onClick={() => d.release(x)}>
                Release for payment
              </Button>
            </>
          )}
        </>
      }
      facts={[
        { label: 'SAP document', value: <span className="ent-mono">{x.doc}</span> },
        { label: 'Supplier number', value: x.vendor ?? '-' },
        { label: 'Purchase order', value: <span className="ent-mono">{x.poId}</span> },
        { label: 'Payment block', value: x.block ? `${x.block} (blocked for payment)` : 'None' },
        { label: 'Received', value: when(x.t) },
        { label: 'File', value: x.file ?? '-' },
        ...(decided ? [{ label: 'Decision', value: decided }] : []),
      ]}
      kpis={[
        { label: 'Amount', value: money(x.amount) },
        { label: 'Net of the lines', value: money(x.net) },
        { label: 'Price variance', value: money(x.variance), tone: x.reasons.includes('PRICE') ? 'danger' : 'neutral' },
        { label: 'Block reasons', value: x.reasons.length, tone: x.status === 'BLOCKED' ? 'danger' : 'neutral' },
      ]}
      sections={[
        { id: 'match', title: 'Three-way match', content: (<><p className="ent-muted">{toleranceText}</p><MatchTable rows={x.lines} /></>) },
        ...(x.reasons.length ? [{ id: 'reasons', title: 'Why it was blocked', count: x.reasons.length, content: <ul>{x.reasons.map((r) => <li key={r}>{reasonText(r)}</li>)}</ul> }] : []),
        po && {
          id: 'po',
          title: `Purchase order ${po.id}`,
          actions: (
            <>
              <PoBadge status={po.status} />
              {canOpen(user, 'inventory') && (
                <Button size="sm" onClick={() => navigate(routeOf('inventory'))}>
                  Open Inventory
                </Button>
              )}
            </>
          ),
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rowKey="item"
              rows={po.lines}
              columns={[
                { key: 'sku', label: 'Article', mono: true },
                { key: 'ordered', label: 'Ordered', align: 'end' },
                { key: 'received', label: 'Received', align: 'end' },
                { key: 'invoiced', label: 'Invoiced', align: 'end' },
                { key: 'price', label: 'Order price', align: 'end', render: (l) => money(l.price) },
              ]}
            />
          ),
        },
      ].filter(Boolean)}
    />
  )
}

export default function InvoicesModule({ state, update, user, navigate, path, query }) {
  const [first] = path.split('/')
  if (first === 'returns') return <FinanceReturns state={state} tabs={tabsOf('returns', navigate)} />
  if (first) return <InvoicePage state={state} update={update} user={user} navigate={navigate} doc={decodeURIComponent(first)} />
  return <InvoiceList state={state} update={update} user={user} navigate={navigate} query={query} />
}
