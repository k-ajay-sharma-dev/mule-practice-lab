// Merchandise planning: the work of the merchandiser on the figures of Merchandise Hub (src/lab/brightmart-merch.js):
// plan against actual per department, and approving or rejecting order proposals and allocations.
import { useEffect, useState } from 'react'
import { actuals, approveAllocation, approveProposal, ensureMerch, rejectProposal } from '../../../lab/brightmart-merch.js'
import { eur, HOW, isWaiting, monthsOf, nameOf, percent, splitText } from '../../anypoint/merch-text.js'
import { Button, DataTable, EmptyState, Page, Section, Select, StatusBadge } from '../ui.jsx'

export default function Planning({ state, update, act, user }) {
  const m = state.merch
  const [month, setMonth] = useState('')

  useEffect(() => {
    if (!m) update((s) => ensureMerch(s))
  }, [m, update])

  if (!m) return <EmptyState title="Opening Merchandise Hub" text="The figures are being read." />

  const months = monthsOf(m)
  const shown = months.includes(month) ? month : months[0]
  const rows = Object.keys(m.plan)
    .filter((d) => m.plan[d][shown])
    .map((d) => ({ dept: d, ...m.plan[d][shown], ...actualsOf(state, d, shown) }))
  const by = user?.user ?? 'merchandiser'
  const money = (key, label) => ({ key, label, align: 'end', render: (r) => eur(r[key]) })
  const status = { key: 'status', label: 'Status', render: (r) => <StatusBadge>{r.status}</StatusBadge> }
  const item = { key: 'sku', label: 'Item', render: (r) => m.items[r.sku]?.name ?? r.sku }

  return (
    <Page title="Merchandise planning" subtitle="Plan against actual per department, and the proposals and allocations that wait for your decision.">
      {!m.up && <p role="alert">Merchandise Hub does not answer. These are the last figures it gave.</p>}
      <details>
        <summary>{HOW.title}</summary>
        <p>{HOW.intro}</p>
        {HOW.terms.map(([term, text]) => (
          <p key={term}>
            <b>{term}.</b> {text}
          </p>
        ))}
      </details>
      <Section title="Plan against actual" actions={shown && <Select aria-label="Month" value={shown} onChange={(e) => setMonth(e.target.value)} options={months} />}>
        <DataTable
          columnChooser={false}
          rows={rows}
          rowKey="dept"
          emptyText="No plan yet."
          columns={[{ key: 'dept', label: 'Department' }, money('salesPlan', 'Sales plan'), money('sales', 'Sales'), { key: 'marginPlan', label: 'Margin plan', align: 'end', render: (r) => percent(r.marginPlan) }, { key: 'margin', label: 'Margin', align: 'end', render: (r) => (r.sales ? percent(r.margin) : '-') }, money('onOrder', 'On order'), money('left', 'Open-to-buy left')]}
        />
      </Section>
      <Section title="Order proposals">
        <DataTable
          columnChooser={false}
          rows={[...m.proposals].reverse()}
          emptyText="No proposals. They are made in Merchandise Hub under Forecast and orders."
          columns={[
            { key: 'id', label: 'Proposal', mono: true },
            item,
            { key: 'qty', label: 'Quantity', align: 'end' },
            { key: 'supplier', label: 'Supplier', render: (r) => nameOf(m.suppliers, r.supplier) },
            status,
            { key: 'po', label: 'Purchase order', mono: true, render: (r) => r.po || '-' },
            { key: 'note', label: 'Note', render: (r) => r.note || '-' },
          ]}
          rowActions={(r) =>
            isWaiting(r)
              ? [
                  { label: 'Approve', onClick: () => act(approveProposal, r.id, by) },
                  { label: 'Reject', tone: 'danger', onClick: () => act(rejectProposal, r.id, by) },
                ]
              : []
          }
        />
      </Section>
      <Section title="Allocations">
        <DataTable
          columnChooser={false}
          rows={[...m.allocations].reverse()}
          emptyText="No allocations."
          columns={[{ key: 'id', label: 'Allocation', mono: true }, item, { key: 'split', label: 'Split by store', render: (r) => splitText(m, r) }, status]}
          rowActions={(r) => (isWaiting(r) ? [{ label: 'Approve', onClick: () => act(approveAllocation, r.id, by) }] : [])}
        />
      </Section>
      <p>
        <Button variant="link" href="#/platform-lab?sys=Merchandise+Hub" target="brightmart-lab">
          Open Merchandise Hub
        </Button>
      </p>
    </Page>
  )
}

const actualsOf = (state, dept, month) => {
  const a = actuals(state, dept, month)
  return { sales: a.sales, margin: a.margin, onOrder: a.onOrder, left: a.openToBuy }
}
