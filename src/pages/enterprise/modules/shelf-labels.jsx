// Store > Shelf labels: what each electronic shelf label of a store shows against what the till charges, a resend for the
// labels that failed, and two lab switches (the label gateway, one label that stops answering).
import { useState } from 'react'
import { money, when } from '../../../lab/brightmart-sor.js'
import { storeOfTeam, STORES } from '../../../lab/brightmart-pos.js'
import { departmentOf } from '../../../lab/brightmart-shop.js'
import { gatewayUp, labelRows, resendFailed, resendLabel, setGateway, setLabelReachable, STORE_PRICE_APP } from '../../../lab/brightmart-pricing.js'
import { Button, ListReport, Select, StatusBadge, useToast } from '../ui.jsx'

const STATUS = { MATCH: ['success', 'Matches the till'], WAITING: ['warning', 'Update waiting'], FAILED: ['danger', 'Update failed'] }
const ORDER = { FAILED: 0, WAITING: 1, MATCH: 2 }

export default function ShelfLabels({ state, update, user, tabs }) {
  const toast = useToast()
  const [store, setStore] = useState(() => storeOfTeam(user?.team))
  const rows = labelRows(state, store).sort((a, b) => ORDER[a.status] - ORDER[b.status])
  const failed = rows.filter((r) => r.status === 'FAILED').length
  const up = gatewayUp(state)
  const send = (fn, ...args) => {
    let result = null
    update((s) => {
      result = fn(s, ...args)
      return result.ok ? result.state : s
    })
    if (result?.message) toast(result.message, result.ok ? 'success' : 'error')
  }
  return (
    <ListReport
      id="store-labels"
      title="Store"
      subtitle={`Electronic shelf labels, updated by ${STORE_PRICE_APP} from the price engine. ${up ? '' : 'The label gateway is not answering: updates wait.'}`}
      headerContent={tabs}
      actions={
        <>
          <Select aria-label="Store" value={store} onChange={(e) => setStore(e.target.value)} options={STORES.map((x) => ({ value: x.id, label: x.name }))} />
          <Button variant="ghost" onClick={() => update((s) => setGateway(s, !up))}>
            {up ? 'Stop the label gateway (lab)' : 'Start the label gateway (lab)'}
          </Button>
          <Button variant="primary" disabled={!failed} onClick={() => send(resendFailed, store)}>
            {`Resend failed (${failed})`}
          </Button>
        </>
      }
      rows={rows}
      rowKey="sku"
      filters={[{ key: 'status', label: 'Status', options: Object.entries(STATUS).map(([value, [, label]]) => ({ value, label })) }]}
      searchPlaceholder="Article number or name"
      searchText={(r) => `${r.sku} ${r.name}`}
      rowActions={(r) => [
        ...(r.status === 'FAILED' ? [{ label: 'Resend', onClick: () => send(resendLabel, store, r.sku) }] : []),
        { label: r.offline ? 'Replace the battery (lab)' : 'Flatten the battery (lab)', onClick: () => update((s) => setLabelReachable(s, store, r.sku, r.offline)) },
      ]}
      emptyText="No labels match the filters."
      columns={[
        { key: 'sku', label: 'Article', mono: true },
        { key: 'name', label: 'Name' },
        { key: 'department', label: 'Department', render: (r) => departmentOf(r.department)?.name ?? r.department },
        { key: 'price', label: 'Label shows', align: 'end', render: (r) => money(r.price) },
        { key: 'till', label: 'Till charges', align: 'end', render: (r) => money(r.till) },
        { key: 'status', label: 'Status', sortValue: (r) => ORDER[r.status], render: (r) => <StatusBadge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</StatusBadge> },
        { key: 't', label: 'Label updated', nowrap: true, sortValue: (r) => r.t ?? -1, render: (r) => when(r.t) },
        { key: 'cid', label: 'Correlation ID', mono: true, hidden: true },
      ]}
    />
  )
}
