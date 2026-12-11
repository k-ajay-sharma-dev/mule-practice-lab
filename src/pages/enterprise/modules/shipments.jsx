// Shipments: the parcels of the orders delivered by a carrier, with their label and the scans of the carrier; one object
// page per parcel where a scan is recorded or the order is moved to its next step. The scans are those of the carrier
// system (src/lab/brightmart-sor.js), the next step the one of "After the order" (src/lab/brightmart-control.js), so the
// customer's tracking page, order management and the logs of carriers-sys-api move with them.
// Routes: '' parcels (list report), '<order id>' one parcel.
import { useState } from 'react'
import { advanceShipment, nextStepOf, timeline } from '../../../lab/brightmart-control.js'
import { money, orderOf, parcels, scanParcel, SCANS, statusLabel, when, wmsOrders } from '../../../lab/brightmart-sor.js'
import { canOpen } from '../auth.js'
import { routeOf } from '../modules.js'
import { Button, DataTable, Dialog, EmptyState, FormField, KeyFacts, ListReport, Menu, ObjectPage, Page, Section, Select, StatusBadge, statusTone, TextInput, Timeline, useConfirm, useToast } from '../ui.jsx'

// the events module is written by another team: when it is there, the object page shows where the parcel went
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

const RIGHTS = { scan: ['Warehouse operator', 'Operations administrator'], advance: ['Warehouse operator', 'Operations administrator'] }
const may = (user, right) => (RIGHTS[right] ?? []).includes(user?.role)

function useRun({ state, update, user }) {
  const toast = useToast()
  return (right, fn, ...args) => {
    if (!may(user, right)) {
      toast(`Your role (${user?.role ?? 'none'}) may not change shipments.`, 'error')
      return null
    }
    let r
    try {
      r = fn(state, ...args)
    } catch (e) {
      toast(`The carrier system did not answer: ${e.message}`, 'error')
      return null
    }
    if (r?.ok) update(() => r.state)
    if (r?.message) toast(r.message, r.ok ? 'success' : 'error')
    return r
  }
}

// ---------- words ----------

const STATUSES = ['Label created', 'In network', 'Out for delivery', 'Attempt failed', 'Delivered', 'Returned', 'Cancelled']
const CARRIERS = ['Bayline Logistics', 'Kestrel Parcel']
const ParcelStatus = ({ p }) => (p.hold && !['Delivered', 'Returned', 'Cancelled'].includes(p.status) ? <StatusBadge tone="warning">On hold</StatusBadge> : <StatusBadge tone={['Cancelled', 'Returned'].includes(p.status) ? 'neutral' : statusTone(p.status)}>{p.status}</StatusBadge>)
const unitsOf = (p) => (p.items ?? []).reduce((n, i) => n + (Number(i.qty) || 0), 0)

// the scans a parcel can take now: once the warehouse has shipped it (the order is in transit), collected first
function scansFor(p) {
  if (!p || ['Cancelled', 'Delivered', 'Returned'].includes(p.status) || p.hold || p.orderStatus !== 'IN_TRANSIT') return []
  return SCANS.filter((s) => s.id !== 'collected' || !p.scans.length)
}

function rowsOf(state) {
  const wms = new Map(wmsOrders(state).map((o) => [o.orderId, o]))
  return parcels(state).map((p) => {
    const order = orderOf(state, p.orderId)
    const job = wms.get(p.orderId)
    let next = null
    try {
      next = order ? nextStepOf(state, order) : null
    } catch {
      next = null
    }
    return { ...p, units: unitsOf(p), lastScan: p.scans.at(-1) ?? null, scanCount: p.scans.length, cartons: job?.cartons, weight: job?.weight, stage: job?.stage, total: order?.total, next }
  })
}

// ---------- the actions ----------

function ScanDialog({ parcel, onClose, onScan }) {
  const choices = scansFor(parcel)
  const [scan, setScan] = useState(choices[0]?.id ?? '')
  const [signedBy, setSignedBy] = useState('')
  const info = SCANS.find((s) => s.id === scan)
  const missing = !scan || (scan === 'delivered' && !signedBy.trim())
  return (
    <Dialog
      open
      size="sm"
      title={`Record a scan: ${parcel.trackingId}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="shp-scan-form" disabled={missing}>
            Record scan
          </Button>
        </>
      }
    >
      <form
        id="shp-scan-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!missing) onScan(scan, signedBy)
        }}
      >
        <FormField label="Scan" hint={info ? `Place: ${info.place}` : undefined} required>
          <Select value={scan} onChange={(e) => setScan(e.target.value)} placeholder="Choose a scan" options={choices.map((s) => ({ value: s.id, label: s.name }))} />
        </FormField>
        {scan === 'delivered' && (
          <FormField label="Received by" hint="The name the carrier's driver took at the door" required>
            <TextInput value={signedBy} maxLength={60} onChange={(e) => setSignedBy(e.target.value)} />
          </FormField>
        )}
      </form>
    </Dialog>
  )
}

function useParcelActions({ state, update, user }) {
  const run = useRun({ state, update, user })
  const confirm = useConfirm()
  const toast = useToast()
  const [scanning, setScanning] = useState(null)

  const openScan = (p) => {
    if (!may(user, 'scan')) return toast(`Your role (${user?.role}) may not record scans.`, 'error')
    if (!scansFor(p).length) return toast(p.hold ? `Order ${p.orderId} is on hold, the carrier cannot take a scan.` : p.status === 'Label created' ? `The parcel of ${p.orderId} takes no scan yet: the warehouse has not shipped it.` : `The parcel of ${p.orderId} takes no more scans.`, 'error')
    setScanning(p)
  }
  const scan = async (p, id, signedBy) => {
    if (id === 'delivered') {
      const ok = await confirm({ title: `Mark ${p.trackingId} delivered?`, message: `Order ${p.orderId} is closed as delivered to ${p.to}, received by ${signedBy.trim()}. This cannot be undone.`, confirmLabel: 'Mark delivered', tone: 'danger' })
      if (!ok) return
    }
    if (run('scan', scanParcel, p.orderId, id, signedBy)?.ok) setScanning(null)
  }
  const advance = async (p) => {
    if (!p.next) return toast(`Order ${p.orderId} has no further step.`, 'error')
    const ok = await confirm({ title: `Do the next step of ${p.orderId}?`, message: `${p.next.title}. It runs through the APIs like the real step: the customer may get a mail and the order status moves on.`, confirmLabel: 'Do the next step' })
    if (ok) run('advance', advanceShipment, p.orderId)
  }
  const dialog = scanning && <ScanDialog key={scanning.orderId} parcel={scanning} onClose={() => setScanning(null)} onScan={(id, signedBy) => scan(scanning, id, signedBy)} />
  return { openScan, advance, dialog }
}

// ---------- list report ----------

const FILTERS = [
  { key: 'carrier', label: 'Carrier', options: CARRIERS },
  { key: 'status', label: 'Status', options: STATUSES },
  { key: 'held', label: 'On hold only', type: 'toggle', test: (p) => Boolean(p.hold) },
]
const VARIANTS = [
  { id: 'label-created', name: 'Label created', filters: { status: 'Label created' } },
  { id: 'in-transit', name: 'In transit', filters: { transit: true } },
  { id: 'out-for-delivery', name: 'Out for delivery', filters: { status: 'Out for delivery' } },
  { id: 'failed', name: 'Delivery attempt failed', filters: { status: 'Attempt failed' } },
  { id: 'delivered', name: 'Delivered', filters: { status: 'Delivered' } },
  { id: 'returned', name: 'Returned', filters: { status: 'Returned' } },
  ...CARRIERS.map((c) => ({ id: c.toLowerCase().replace(/\s+/g, '-'), name: c, filters: { carrier: c } })),
]
// the 'in transit' view: every parcel the carrier has, as the work queue of the home page counts them
const TRANSIT = { key: 'transit', label: 'In transit only', type: 'toggle', test: (p) => p.orderStatus === 'IN_TRANSIT' }

function ParcelList({ state, update, user, navigate, query }) {
  const rows = rowsOf(state)
  const a = useParcelActions({ state, update, user })
  return (
    <>
      <ListReport
        id="shipments-parcels"
        title="Shipments"
        subtitle="Parcels handed to the carriers, with every scan. Click and collect orders are not shipped by a carrier and are in the Store app."
        rows={rows}
        rowKey="orderId"
        filters={[...FILTERS, TRANSIT]}
        variants={VARIANTS}
        initialVariant={query.get('view') ?? undefined}
        searchPlaceholder="Tracking number, order or customer"
        searchText={(p) => `${p.trackingId ?? ''} ${p.orderId} ${p.to} ${p.carrier}`}
        onRowClick={(p) => navigate(p.orderId)}
        rowActions={(p) =>
          [
            may(user, 'scan') && scansFor(p).length > 0 && { label: 'Record scan', onClick: () => a.openScan(p) },
            may(user, 'advance') && p.next && !p.hold && { label: 'Next step', onClick: () => a.advance(p) },
            { label: 'Open', onClick: () => navigate(p.orderId) },
          ].filter(Boolean)
        }
        columns={[
          { key: 'trackingId', label: 'Tracking', mono: true, nowrap: true, render: (p) => p.trackingId ?? '-' },
          { key: 'orderId', label: 'Order', mono: true },
          { key: 'carrier', label: 'Carrier' },
          { key: 'service', label: 'Service', hidden: true },
          { key: 'to', label: 'Ship to' },
          { key: 'status', label: 'Status', render: (p) => <ParcelStatus p={p} />, sortValue: (p) => STATUSES.indexOf(p.status) },
          { key: 'lastScan', label: 'Last scan', render: (p) => (p.lastScan ? `${p.lastScan.name}, ${when(p.lastScan.t)}` : 'None yet'), sortValue: (p) => p.lastScan?.t ?? 0 },
          { key: 'scanCount', label: 'Scans', align: 'end', hidden: true },
          { key: 'units', label: 'Units', align: 'end' },
          { key: 'orderStatus', label: 'Order status', hidden: true, render: (p) => statusLabel({ ...orderOf(state, p.orderId), status: p.orderStatus }) },
          { key: 'placedAt', label: 'Placed', nowrap: true, render: (p) => when(p.placedAt) },
        ]}
        emptyText={rows.length ? undefined : 'No parcels yet. Orders for home delivery or parcel shipping placed in the web shop or the mobile app show here.'}
      />
      {a.dialog}
    </>
  )
}

// ---------- object page: one parcel ----------

function Label({ p }) {
  return (
    <KeyFacts
      columns={3}
      items={[
        { label: 'From', value: 'Brightmart distribution centre, plant 1000' },
        { label: 'To', value: p.to },
        { label: 'Carrier and service', value: `${p.carrier}, ${p.service}` },
        { label: 'Tracking number', value: <span className="ent-mono">{p.trackingId ?? '-'}</span> },
        { label: 'Cartons', value: p.cartons ?? 'Not packed yet' },
        { label: 'Weight', value: p.weight ? `${p.weight} kg` : 'Not packed yet' },
        { label: 'Reference', value: <span className="ent-mono">{p.orderId}</span> },
        { label: 'Contents', value: `${p.units} unit${p.units === 1 ? '' : 's'}, ${(p.items ?? []).length} article${(p.items ?? []).length === 1 ? '' : 's'}` },
        { label: 'Declared value', value: money(p.total) },
      ]}
    />
  )
}

function ParcelPage({ state, update, user, navigate, id }) {
  const a = useParcelActions({ state, update, user })
  const p = rowsOf(state).find((x) => x.orderId === id || x.trackingId === id)
  if (!p) {
    const order = orderOf(state, id)
    return (
      <Page title="Parcel not found">
        <EmptyState title={order ? `Order ${id} is not shipped by a carrier` : `There is no parcel for ${id}`} text={order ? 'Click and collect orders are handed over at the store.' : 'Check the order or tracking number, or open the list of parcels.'} action={<Button onClick={() => navigate('')}>All parcels</Button>} />
      </Page>
    )
  }
  const order = orderOf(state, p.orderId)
  const scans = p.scans.map((s, i) => ({ id: `scan-${i}`, kind: 'event', title: s.name, text: [s.place, s.signedBy && `Received by ${s.signedBy}`].filter(Boolean).join('. '), author: p.carrier, t: s.t, tone: s.scan === 'failed' ? 'warning' : undefined }))
  const steps = (() => {
    try {
      return timeline(state, order)
        .filter((x) => x.done)
        .map((x) => ({ id: `step-${x.id}`, kind: 'event', title: x.title, text: x.what, author: 'Order management', t: x.t }))
    } catch {
      return []
    }
  })()
  const flow = eventsFor(state, { orderId: p.orderId }).map((e, i) => ({ id: `flow-${i}`, kind: 'event', title: e.title ?? e.what ?? e.text ?? 'Event', text: e.title ? (e.text ?? e.what ?? e.detail) : undefined, author: e.system ?? e.app ?? e.source ?? 'Integration', t: e.t ?? e.when }))
  const items = [...scans, ...steps, ...flow].sort((x, y) => (Number(y.t) || 0) - (Number(x.t) || 0)).map((x) => ({ ...x, when: x.t ? when(x.t) : undefined }))
  const canScan = may(user, 'scan') && scansFor(p).length > 0
  const canAdvance = may(user, 'advance') && p.next && !p.hold
  // after delivery the next steps are back-office ones (copies, ledger): offered in the menu, not as the main action
  const advanceFirst = canAdvance && !canScan && !['Delivered', 'Returned'].includes(p.status)
  const more = [
    canAdvance && !advanceFirst && { label: `Next step: ${p.next.title}`, onClick: () => a.advance(p) },
    canOpen(user, 'warehouse') && { label: 'Open in Warehouse', onClick: () => navigate(routeOf('warehouse', p.orderId)) },
    canOpen(user, 'orders') && { label: 'Open in Orders', onClick: () => navigate(routeOf('orders', p.orderId)) },
  ].filter(Boolean)
  const days = p.scans.length ? Math.max(0, Math.round(((p.lastScan?.t ?? 0) - (p.scans[0]?.t ?? 0)) / 86400000)) : null

  return (
    <>
      <ObjectPage
        title={p.trackingId ?? `Parcel of ${p.orderId}`}
        subtitle={`Order ${p.orderId} to ${p.to}`}
        status={<ParcelStatus p={p} />}
        actions={
          <>
            <Button variant="ghost" icon="chevron-left" onClick={() => navigate('')}>
              Shipments
            </Button>
            {canScan ? (
              <Button variant="primary" onClick={() => a.openScan(p)}>
                Record scan
              </Button>
            ) : (
              advanceFirst && (
                <Button variant="primary" onClick={() => a.advance(p)}>
                  Next step
                </Button>
              )
            )}
            {more.length > 0 && <Menu label="More" items={more} />}
          </>
        }
        facts={[
          { label: 'Carrier', value: p.carrier },
          { label: 'Service', value: p.service },
          { label: 'Order status', value: order ? statusLabel(order) : '-' },
          { label: 'Warehouse stage', value: p.stage ?? '-' },
          { label: 'Placed', value: when(p.placedAt) },
          { label: 'Hold', value: p.hold ? `${p.hold.reason} (release it in order management)` : 'No' },
          { label: 'Next step', value: p.next ? p.next.title : 'None' },
        ]}
        kpis={[
          { label: 'Scans', value: p.scanCount },
          { label: 'Last scan', value: p.lastScan ? p.lastScan.name : 'None', hint: p.lastScan ? when(p.lastScan.t) : undefined, tone: p.lastScan?.scan === 'failed' ? 'warning' : p.lastScan?.scan === 'delivered' ? 'success' : 'neutral' },
          { label: 'Days in the network', value: days ?? '-' },
          { label: 'Units', value: p.units },
        ]}
        sections={[
          { id: 'label', title: 'Label', content: <Label p={p} /> },
          {
            id: 'scans',
            title: 'Tracking',
            count: items.length,
            actions: canScan && (
              <Button size="sm" onClick={() => a.openScan(p)}>
                Record scan
              </Button>
            ),
            content: (
              <>
                {p.hold && <p className="ent-muted">Order {p.orderId} is on hold in order management ({p.hold.reason}). The carrier takes no scans until it is released.</p>}
                <Timeline items={items} emptyText="No scans yet. The carrier scans the parcel when it collects it from the dock." />
              </>
            ),
          },
          {
            id: 'contents',
            title: 'Contents',
            count: (p.items ?? []).length,
            content: (
              <DataTable
                rowKey="sku"
                rows={p.items ?? []}
                pageSize={0}
                columnChooser={false}
                emptyText="The parcel is empty."
                columns={[
                  { key: 'sku', label: 'Article', mono: true },
                  { key: 'name', label: 'Name' },
                  { key: 'qty', label: 'Quantity', align: 'end' },
                  { key: 'price', label: 'Price', align: 'end', render: (i) => money(i.price) },
                ]}
              />
            ),
          },
        ]}
      >
        {!may(user, 'scan') && (
          <Section>
            <p className="ent-muted">Your role can look at parcels but not record scans.</p>
          </Section>
        )}
      </ObjectPage>
      {a.dialog}
    </>
  )
}

export default function ShipmentsModule({ state, update, user, navigate, path, query }) {
  const [first] = path.split('/')
  if (first) return <ParcelPage state={state} update={update} user={user} navigate={navigate} id={decodeURIComponent(first)} />
  return <ParcelList state={state} update={update} user={user} navigate={navigate} query={query} />
}
