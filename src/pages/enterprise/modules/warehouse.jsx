// Warehouse: the orders of the distribution centre by stage, the wave workbench and one object page per order with its
// pick lines. Every action is an action of the warehouse management system (src/lab/brightmart-sor.js), so a wave, a
// pick, a pack or a shipment shows in every other app, in SAP stock and in the logs of warehouse-sys-api.
// Routes: '' orders (list report), 'waves' wave workbench, 'waves/<wave id>' one wave, 'inbound' the goods coming in
// (shipping notices, receipts, putaway; src/lab/brightmart-inbound.js), '<order id>' one order.
import { useState } from 'react'
import { addNote, binOf, confirmPick, createWave, money, omsOrders, packOrder, releaseWave, shipOrder, shortPick, statusLabel, when, wmsOrders, wmsWaves } from '../../../lab/brightmart-sor.js'
import { timeline } from '../../../lab/brightmart-control.js'
import { inboundWork } from '../../../lab/brightmart-inbound.js'
import { WarehouseReturns } from './returns-ui.jsx'
import { canOpen, canUseHandheld, USERS } from '../auth.js'
import { routeOf } from '../modules.js'
import { Button, DataTable, Dialog, EmptyState, FormField, Kpi, KpiGroup, ListReport, Menu, NumberInput, ObjectPage, Page, StatusBadge, Tabs, Timeline, useConfirm, useToast } from '../ui.jsx'

// the events module is written by another team: when it is there, the object page shows where the order went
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

const ALL = ['Warehouse operator', 'Operations administrator']
const RIGHTS = { wave: ALL, release: ALL, pick: ALL, short: ALL, pack: ALL, ship: ALL, note: ALL }
const may = (user, right) => (RIGHTS[right] ?? []).includes(user?.role)

// Runs an engine action on the current state: checks the role, saves the new state and reports the message.
function useRun({ state, update, user }) {
  const toast = useToast()
  return (right, fn, ...args) => {
    if (!may(user, right)) {
      toast(`Your role (${user?.role ?? 'none'}) may not do this in the warehouse.`, 'error')
      return null
    }
    let r
    try {
      r = fn(state, ...args)
    } catch (e) {
      toast(`The warehouse system did not answer: ${e.message}`, 'error')
      return null
    }
    if (r?.ok) update(() => r.state)
    if (r?.message) toast(r.message, r.ok ? 'success' : 'error')
    return r
  }
}

// ---------- words ----------

const STAGES = [
  { id: 'to do', label: 'To pick', tone: 'neutral' },
  { id: 'waved', label: 'In a wave', tone: 'info' },
  { id: 'picking', label: 'Picking', tone: 'info' },
  { id: 'picked', label: 'Picked', tone: 'accent' },
  { id: 'packed', label: 'Packed', tone: 'accent' },
  { id: 'shipped', label: 'Shipped', tone: 'success' },
]
const stageOf = (id) => STAGES.find((s) => s.id === id) ?? { id, label: id, tone: 'neutral' }
const FULFILMENT = { delivery: 'Home delivery', ship: 'Parcel', pickup: 'Click and collect', curbside: 'Curbside pickup' }
const fulfilmentOf = (o) => FULFILMENT[o.fulfilment] ?? 'Home delivery'
const atStore = (o) => o.fulfilment === 'pickup' || o.fulfilment === 'curbside'
const unitsOf = (o) => (o.items ?? []).reduce((n, i) => n + (Number(i.qty) || 0), 0)
const StageBadge = ({ o }) => (o.hold ? <StatusBadge tone="warning">On hold</StatusBadge> : <StatusBadge tone={stageOf(o.stage).tone}>{stageOf(o.stage).label}</StatusBadge>)
const inProgress = (o) => o.stage !== 'to do' && o.stage !== 'shipped'

// note text is saved as "Name: text" so the timeline can say who wrote it
const NAMES = USERS.map((u) => u.name)
const splitNote = (text) => {
  const name = NAMES.find((n) => String(text).startsWith(`${n}: `))
  return name ? { author: name, text: text.slice(name.length + 2) } : { author: 'Staff', text }
}

// the orders of the warehouse with what order management knows about them
function rowsOf(state) {
  const oms = new Map(omsOrders(state).map((o) => [o.orderId, o]))
  return wmsOrders(state).map((o) => {
    const extra = oms.get(o.orderId)
    return { ...o, customer: extra?.customer ?? o.customerId ?? '-', priority: Boolean(extra?.priority), notes: extra?.notes ?? [], units: unitsOf(o), pickedLines: o.lines.filter((l) => o.picked.includes(l.sku)).length }
  })
}

// ---------- the actions of one order ----------

function useOrderActions({ state, update, user }) {
  const run = useRun({ state, update, user })
  const confirm = useConfirm()
  const [packing, setPacking] = useState(null)

  const wave = async (orders) => {
    const ids = orders.filter((o) => o.stage === 'to do' && !o.hold).map((o) => o.orderId)
    if (!ids.length) return run('wave', () => ({ ok: false, message: 'None of these orders can go into a wave: each is on hold, already in a wave or finished.' }))
    const ok = await confirm({ title: `Plan a wave of ${ids.length} order${ids.length === 1 ? '' : 's'}?`, message: `${ids.join(', ')} go into a new wave. Release the wave to make the pick tasks.`, confirmLabel: 'Plan wave' })
    if (ok) run('wave', createWave, ids)
  }
  const release = async (waveId) => {
    const ok = await confirm({ title: `Release wave ${waveId}?`, message: 'Its orders move to Picking in order management, and the customers see that their order is being picked.', confirmLabel: 'Release wave' })
    if (ok) run('release', releaseWave, waveId)
  }
  const pickAll = (o) => run('pick', confirmPick, o.orderId)
  const pickLine = (o, sku) => run('pick', confirmPick, o.orderId, sku)
  // confirms every pick of several orders in one go
  const pickMany = (orders) =>
    run('pick', (start) => {
      let s = start
      const done = []
      const refused = []
      for (const o of orders.filter((x) => x.stage === 'picking' && !x.hold)) {
        const r = confirmPick(s, o.orderId)
        if (r.ok) {
          s = r.state
          done.push(o.orderId)
        } else refused.push(r.message)
      }
      if (!done.length) return { ok: false, state: start, message: refused[0] ?? 'None of these orders has open pick tasks.' }
      return { ok: true, state: s, message: `Every line of ${done.join(', ')} is picked.${refused.length ? ` ${refused.length} order(s) could not be picked: ${refused[0]}` : ''}` }
    })
  const short = async (o, line) => {
    const ok = await confirm({
      title: `Report ${line.name} short?`,
      message: `The pickers did not find ${line.qty} x ${line.sku} in bin ${line.bin}. ${o.substitutions ? 'The customer allows substitutes, so a similar article is taken if there is one; ' : ''}otherwise the line is refunded to the customer${o.items.length === 1 ? ' and, as it is the only line, the order is cancelled' : ''}. This cannot be undone.`,
      confirmLabel: 'Report short',
      tone: 'danger',
    })
    if (ok) run('short', shortPick, o.orderId, line.sku)
  }
  const pack = (o) => (may(user, 'pack') ? setPacking(o) : run('pack', () => null))
  const ship = async (o) => {
    const ok = await confirm({ title: `Ship ${o.orderId}?`, message: atStore(o) ? 'The order goes to the store for the customer to collect. SAP posts the goods issue.' : `The parcel leaves the dock with ${o.trackingId ?? 'its tracking number'}. SAP posts the goods issue and stock goes down. This cannot be undone.`, confirmLabel: 'Ship order' })
    if (ok) run('ship', shipOrder, o.orderId)
  }
  const dialog = <PackDialog order={packing} onClose={() => setPacking(null)} onPack={(cartons, weight) => run('pack', packOrder, packing.orderId, cartons, weight)?.ok && setPacking(null)} />

  // the next thing to do with an order, as { label, onClick } or null
  const next = (o) => {
    if (o.hold) return null
    if (o.stage === 'to do') return { label: 'Plan a wave', onClick: () => wave([o]) }
    if (o.stage === 'waved' && o.wave) return { label: `Release ${o.wave}`, onClick: () => release(o.wave) }
    if (o.stage === 'picking') return { label: 'Confirm all picks', onClick: () => pickAll(o) }
    if (o.stage === 'picked') return { label: 'Pack', onClick: () => pack(o) }
    if (o.stage === 'packed') return { label: 'Ship', onClick: () => ship(o) }
    return null
  }
  return { wave, release, pickAll, pickLine, pickMany, short, pack, ship, next, dialog }
}

function PackDialog({ order, onClose, onPack }) {
  const [cartons, setCartons] = useState('')
  const [weight, setWeight] = useState('')
  const [seen, setSeen] = useState(null)
  if (order && order.orderId !== seen) {
    setSeen(order.orderId)
    setCartons(String(Math.max(1, Math.ceil(unitsOf(order) / 6))))
    setWeight(String(Math.max(0.5, Math.round(unitsOf(order) * 0.6 * 10) / 10)))
  }
  if (!order) return null
  const ok = Number(cartons) >= 1 && Number(weight) > 0
  return (
    <Dialog
      open
      size="sm"
      title={`Pack ${order.orderId}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="wh-pack-form" disabled={!ok}>
            Pack
          </Button>
        </>
      }
    >
      <form
        id="wh-pack-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (ok) onPack(cartons, weight)
        }}
      >
        <p className="ent-muted">
          {order.items.length} line{order.items.length === 1 ? '' : 's'}, {unitsOf(order)} unit{unitsOf(order) === 1 ? '' : 's'}. The carrier label is printed with these figures.
        </p>
        <FormField label="Cartons" required>
          <NumberInput min={1} step={1} value={cartons} onChange={(e) => setCartons(e.target.value)} />
        </FormField>
        <FormField label="Weight (kg)" required>
          <NumberInput min={0.1} step={0.1} value={weight} onChange={(e) => setWeight(e.target.value)} />
        </FormField>
      </form>
    </Dialog>
  )
}

// ---------- the dashboard and tabs above the lists ----------

function Dashboard({ rows, waves }) {
  const count = (fn) => rows.filter(fn).length
  const link = (view) => `#${routeOf('warehouse', '', view)}`
  return (
    <KpiGroup>
      <Kpi label="To pick" value={count((o) => o.stage === 'to do' && !o.hold)} tone={count((o) => o.stage === 'to do' && !o.hold) ? 'warning' : 'neutral'} hint="Not in a wave yet" href={link('to-pick')} />
      <Kpi label="Waves to release" value={waves.filter((w) => w.status === 'PLANNED').length} hint="Planned, no pick tasks yet" href={`#${routeOf('warehouse', 'waves')}`} />
      <Kpi label="Picking" value={count((o) => o.stage === 'picking' && !o.hold)} href={link('picking')} />
      <Kpi label="To pack" value={count((o) => o.stage === 'picked' && !o.hold)} tone={count((o) => o.stage === 'picked' && !o.hold) ? 'info' : 'neutral'} href={link('to-pack')} />
      <Kpi label="To ship" value={count((o) => o.stage === 'packed' && !o.hold)} tone={count((o) => o.stage === 'packed' && !o.hold) ? 'info' : 'neutral'} href={link('to-ship')} />
      <Kpi label="On hold" value={count((o) => o.hold && o.stage !== 'shipped')} tone={count((o) => o.hold && o.stage !== 'shipped') ? 'warning' : 'neutral'} hint="Held in order management" href={link('on-hold')} />
    </KpiGroup>
  )
}

const TABS = [
  { id: 'orders', label: 'Orders' },
  { id: 'waves', label: 'Waves' },
  { id: 'inbound', label: 'Inbound' },
  { id: 'returns', label: 'Returns to suppliers' },
]

function HandheldLink({ user }) {
  if (!canUseHandheld(user)) return null
  return (
    <Button icon="external" href="#/handheld" target="brightmart-handheld">
      Open the handheld
    </Button>
  )
}

// ---------- list report: orders by stage ----------

const FILTERS = [
  { key: 'stage', label: 'Stage', options: STAGES.map((s) => ({ value: s.id, label: s.label })) },
  { key: 'fulfilment', label: 'Fulfilment', options: Object.entries(FULFILMENT).map(([value, label]) => ({ value, label })), get: (o) => o.fulfilment ?? 'delivery' },
  { key: 'held', label: 'Hold', options: ['On hold', 'Not on hold'], test: (o, v) => (v === 'On hold' ? Boolean(o.hold) : !o.hold) },
  { key: 'busy', label: 'In progress only', type: 'toggle', test: (o) => inProgress(o) },
  { key: 'priority', label: 'Express only', type: 'toggle', test: (o) => o.priority },
]
const VARIANTS = [
  { id: 'to-pick', name: 'To pick', filters: { stage: 'to do', held: 'Not on hold' } },
  { id: 'picking', name: 'Picking in progress', filters: { busy: true } },
  { id: 'to-pack', name: 'To pack', filters: { stage: 'picked' } },
  { id: 'to-ship', name: 'To ship', filters: { stage: 'packed' } },
  { id: 'on-hold', name: 'On hold', filters: { held: 'On hold' } },
  { id: 'shipped', name: 'Shipped', filters: { stage: 'shipped' } },
]

function OrdersList({ state, update, user, navigate, query }) {
  const rows = rowsOf(state)
  const waves = wmsWaves(state)
  const a = useOrderActions({ state, update, user })
  const columns = [
    { key: 'orderId', label: 'Order', mono: true, nowrap: true },
    { key: 'stage', label: 'Stage', render: (o) => <StageBadge o={o} />, sortValue: (o) => STAGES.findIndex((s) => s.id === o.stage) },
    { key: 'customer', label: 'Customer' },
    { key: 'fulfilment', label: 'Fulfilment', render: fulfilmentOf },
    { key: 'priority', label: 'Priority', render: (o) => (o.priority ? <StatusBadge tone="accent">Express</StatusBadge> : 'Standard') },
    { key: 'wave', label: 'Wave', mono: true, render: (o) => o.wave ?? '-' },
    { key: 'lines', label: 'Lines', align: 'end', render: (o) => o.lines.length, sortValue: (o) => o.lines.length },
    { key: 'pickedLines', label: 'Picked', align: 'end', render: (o) => `${o.stage === 'shipped' || o.stage === 'packed' ? o.lines.length : o.pickedLines} of ${o.lines.length}` },
    { key: 'units', label: 'Units', align: 'end' },
    { key: 'bins', label: 'First bin', mono: true, render: (o) => o.lines[0]?.bin ?? '-', sortValue: (o) => o.lines[0]?.bin ?? '', hidden: true },
    { key: 'status', label: 'Order status', render: (o) => statusLabel(o), hidden: true },
    { key: 'trackingId', label: 'Tracking', mono: true, hidden: true, render: (o) => o.trackingId ?? '-' },
    { key: 'placedAt', label: 'Placed', nowrap: true, render: (o) => when(o.placedAt) },
  ]
  const can = may(user, 'wave')
  return (
    <>
      <ListReport
        id="warehouse-orders"
        title="Warehouse"
        subtitle="Orders of the distribution centre by stage: wave, pick, pack and ship."
        actions={<HandheldLink user={user} />}
        headerContent={
          <>
            <Dashboard rows={rows} waves={waves} />
            <Tabs label="Warehouse" value="orders" onChange={(id) => navigate(id === 'orders' ? '' : id)} tabs={TABS.map((t) => (t.id === 'waves' ? { ...t, count: waves.filter((w) => w.status === 'PLANNED').length || undefined } : t))} />
          </>
        }
        rows={rows}
        rowKey="orderId"
        columns={columns}
        filters={FILTERS}
        variants={VARIANTS}
        initialVariant={query.get('view') ?? undefined}
        searchPlaceholder="Order, customer, article or tracking number"
        searchText={(o) => `${o.orderId} ${o.customer} ${o.trackingId ?? ''} ${o.wave ?? ''} ${o.items.map((i) => `${i.sku} ${i.name}`).join(' ')}`}
        onRowClick={(o) => navigate(o.orderId)}
        rowActions={(o) => {
          const n = can ? a.next(o) : null
          return [n, { label: 'Open', onClick: () => navigate(o.orderId) }].filter(Boolean)
        }}
        bulkActions={
          can
            ? [
                { label: 'Plan a wave', onClick: (sel) => a.wave(sel), disabled: (sel) => !sel.some((o) => o.stage === 'to do' && !o.hold) },
                { label: 'Confirm all picks', onClick: (sel) => a.pickMany(sel), disabled: (sel) => !sel.some((o) => o.stage === 'picking' && !o.hold) },
              ]
            : undefined
        }
        emptyText={rows.length ? undefined : 'No orders yet. Orders placed in the web shop or the mobile app come to the warehouse here.'}
      />
      {a.dialog}
    </>
  )
}

// ---------- the wave workbench ----------

function WavesPage({ state, update, user, navigate }) {
  const rows = rowsOf(state)
  const byId = new Map(rows.map((o) => [o.orderId, o]))
  const waves = wmsWaves(state).map((w) => {
    const orders = w.orders.map((id) => byId.get(id)).filter(Boolean)
    return { ...w, list: orders, count: orders.length, lines: orders.reduce((n, o) => n + o.lines.length, 0), picked: orders.filter((o) => ['picked', 'packed', 'shipped'].includes(o.stage)).length, shipped: orders.filter((o) => o.stage === 'shipped').length }
  })
  const a = useOrderActions({ state, update, user })
  const ready = rows.filter((o) => o.stage === 'to do' && !o.hold)
  return (
    <Page title="Warehouse" subtitle="Plan waves from the orders to pick, then release them to make the pick tasks." actions={<HandheldLink user={user} />}>
      <Dashboard rows={rows} waves={waves} />
      <Tabs label="Warehouse" value="waves" onChange={(id) => navigate(id === 'orders' ? '' : id)} tabs={TABS} />
      <DataTable
        title="Waves"
        rows={waves}
        onRowClick={(w) => navigate(`waves/${w.id}`)}
        initialSort={{ key: 't', dir: 'desc' }}
        toolbar={
          may(user, 'wave') && (
            <Button size="sm" variant="primary" icon="plus" disabled={!ready.length} onClick={() => a.wave(ready)}>
              Plan a wave of {ready.length} order{ready.length === 1 ? '' : 's'}
            </Button>
          )
        }
        rowActions={(w) => [w.status === 'PLANNED' && may(user, 'release') && { label: 'Release', onClick: () => a.release(w.id) }, { label: 'Open', onClick: () => navigate(`waves/${w.id}`) }].filter(Boolean)}
        emptyText={ready.length ? 'No waves yet. Plan a wave from the orders to pick.' : 'No waves yet, and no orders waiting to be picked.'}
        columns={[
          { key: 'id', label: 'Wave', mono: true },
          { key: 'status', label: 'Status', render: (w) => <StatusBadge tone={w.status === 'PLANNED' ? 'warning' : 'info'}>{w.status === 'PLANNED' ? 'Planned' : 'Released'}</StatusBadge> },
          { key: 'count', label: 'Orders', align: 'end' },
          { key: 'lines', label: 'Pick lines', align: 'end' },
          { key: 'picked', label: 'Picked', align: 'end', render: (w) => `${w.picked} of ${w.count}` },
          { key: 'shipped', label: 'Shipped', align: 'end', render: (w) => `${w.shipped} of ${w.count}` },
          { key: 't', label: 'Planned', nowrap: true, render: (w) => when(w.t) },
        ]}
      />
      {a.dialog}
    </Page>
  )
}

function WavePage({ state, update, user, navigate, id }) {
  const wave = wmsWaves(state).find((w) => w.id === id)
  const a = useOrderActions({ state, update, user })
  if (!wave)
    return (
      <Page title="Wave not found">
        <EmptyState title={`There is no wave ${id}`} text="It may belong to a practice environment that was reset." action={<Button onClick={() => navigate('waves')}>All waves</Button>} />
      </Page>
    )
  const byId = new Map(rowsOf(state).map((o) => [o.orderId, o]))
  const orders = wave.orders.map((x) => byId.get(x)).filter(Boolean)
  const lines = orders.flatMap((o) => o.lines.map((l) => ({ ...l, orderId: o.orderId, key: `${o.orderId}-${l.sku}`, done: o.picked.includes(l.sku) || ['packed', 'shipped'].includes(o.stage) })))
  const planned = wave.status === 'PLANNED'
  return (
    <>
      <ObjectPage
        title={`Wave ${wave.id}`}
        subtitle="Distribution centre, plant 1000"
        status={[{ label: planned ? 'Planned' : 'Released', tone: planned ? 'warning' : 'info' }]}
        actions={
          <>
            <Button variant="ghost" icon="chevron-left" onClick={() => navigate('waves')}>
              Waves
            </Button>
            {planned && may(user, 'release') && (
              <Button variant="primary" onClick={() => a.release(wave.id)}>
                Release wave
              </Button>
            )}
          </>
        }
        facts={[
          { label: 'Planned', value: when(wave.t) },
          { label: 'Orders', value: orders.map((o) => o.orderId).join(', ') },
          { label: 'Pick path', value: [...new Set(lines.map((l) => l.bin.split('-')[0]))].sort().join(' > ') || '-' },
        ]}
        kpis={[
          { label: 'Orders', value: orders.length },
          { label: 'Pick lines', value: lines.length },
          { label: 'Picked', value: lines.filter((l) => l.done).length, unit: `of ${lines.length}`, tone: lines.length && lines.every((l) => l.done) ? 'success' : 'neutral' },
          { label: 'Shipped', value: orders.filter((o) => o.stage === 'shipped').length, unit: `of ${orders.length}` },
        ]}
        sections={[
          {
            id: 'orders',
            title: 'Orders',
            count: orders.length,
            content: (
              <DataTable
                rowKey="orderId"
                rows={orders}
                pageSize={0}
                columnChooser={false}
                onRowClick={(o) => navigate(o.orderId)}
                rowActions={(o) => [may(user, 'pick') && a.next(o), { label: 'Open', onClick: () => navigate(o.orderId) }].filter(Boolean)}
                columns={[
                  { key: 'orderId', label: 'Order', mono: true },
                  { key: 'stage', label: 'Stage', render: (o) => <StageBadge o={o} /> },
                  { key: 'customer', label: 'Customer' },
                  { key: 'fulfilment', label: 'Fulfilment', render: fulfilmentOf },
                  { key: 'units', label: 'Units', align: 'end' },
                ]}
              />
            ),
          },
          {
            id: 'lines',
            title: 'Pick list',
            count: lines.length,
            content: (
              <DataTable
                rowKey="key"
                rows={lines}
                pageSize={0}
                initialSort={{ key: 'bin', dir: 'asc' }}
                emptyText="No pick lines."
                columns={[
                  { key: 'bin', label: 'Bin', mono: true },
                  { key: 'sku', label: 'Article', mono: true },
                  { key: 'name', label: 'Name' },
                  { key: 'qty', label: 'Quantity', align: 'end' },
                  { key: 'orderId', label: 'Order', mono: true },
                  { key: 'done', label: 'Picked', render: (l) => <StatusBadge tone={l.done ? 'success' : 'neutral'}>{l.done ? 'Picked' : 'Open'}</StatusBadge> },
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

// ---------- inbound: shipping notices, receipts and putaway ----------

const linesOf = (lines) => lines.map((l) => `${l.qty} x ${l.sku}`).join(', ')

function InboundPage({ state, user, navigate }) {
  const work = inboundWork(state)
  const open = work.pos.filter((p) => !['RECEIVED', 'REJECTED'].includes(p.status))
  const noNotice = open.filter((p) => !p.asns.length)
  const today = Math.floor((state.clock ?? 0) / 86400000)
  const receivedToday = work.receipts.filter((x) => Math.floor((x.t ?? 0) / 86400000) === today)
  return (
    <Page title="Warehouse" subtitle="Goods coming in: the deliveries the suppliers announced, what was received and the pallets waiting at the door. Receive and put away on the handheld." actions={<HandheldLink user={user} />}>
      <KpiGroup>
        <Kpi label="Deliveries announced" value={work.expected.length} tone={work.expected.length ? 'info' : 'neutral'} hint="Shipping notices not fully received" />
        <Kpi label="Units expected" value={work.expected.reduce((n, a) => n + a.open, 0)} />
        <Kpi label="Purchase orders without a notice" value={noNotice.length} tone={noNotice.length ? 'warning' : 'neutral'} />
        <Kpi label="Pallets to put away" value={work.putaway.length} tone={work.putaway.length ? 'warning' : 'neutral'} />
        <Kpi label="Received today" value={receivedToday.reduce((n, x) => n + x.qty, 0)} unit="units" />
      </KpiGroup>
      <Tabs label="Warehouse" value="inbound" onChange={(id) => navigate(id === 'orders' ? '' : id)} tabs={TABS.map((t) => (t.id === 'inbound' ? { ...t, count: work.expected.length + work.putaway.length || undefined } : t))} />
      <DataTable
        title="Expected deliveries"
        rows={work.expected}
        initialSort={{ key: 'eta', dir: 'asc' }}
        emptyText="No delivery is announced. A supplier's shipping notice shows here until everything on it is received."
        columns={[
          { key: 'id', label: 'Inbound delivery', mono: true },
          { key: 'poId', label: 'Purchase order', mono: true },
          { key: 'eta', label: 'Arrives', nowrap: true },
          { key: 'lines', label: 'On the truck', render: (a) => linesOf(a.lines), sortable: false },
          { key: 'cartons', label: 'Cartons', align: 'end' },
          { key: 'open', label: 'Still to receive', align: 'end', render: (a) => `${a.open} of ${a.units}` },
        ]}
      />
      <DataTable
        title="Open purchase orders"
        rows={open}
        emptyText="No purchase order is open."
        columns={[
          { key: 'id', label: 'Purchase order', mono: true },
          { key: 'status', label: 'Status', render: (p) => <StatusBadge tone={p.status === 'PARTIAL' ? 'warning' : p.status === 'SHIPPED' ? 'accent' : 'info'}>{{ OPEN: 'Open', CONFIRMED: 'Confirmed', SHIPPED: 'Shipped', PARTIAL: 'Partly received' }[p.status] ?? p.status}</StatusBadge> },
          { key: 'lines', label: 'Still due', render: (p) => linesOf(p.lines.filter((l) => l.open).map((l) => ({ sku: l.sku, qty: l.open }))), sortable: false },
          { key: 'received', label: 'Received', align: 'end', render: (p) => `${p.received} of ${p.due}` },
          { key: 'notices', label: 'Shipping notices', align: 'end', render: (p) => p.asns.length, sortValue: (p) => p.asns.length },
          { key: 't', label: 'Ordered', nowrap: true, render: (p) => when(p.t) },
        ]}
      />
      <DataTable
        title="Putaway queue"
        rowKey="lpn"
        rows={work.putaway}
        emptyText="No pallet is waiting at the receiving door."
        columns={[
          { key: 'lpn', label: 'Pallet', mono: true },
          { key: 'sku', label: 'Article', mono: true },
          { key: 'name', label: 'Name' },
          { key: 'qty', label: 'Quantity', align: 'end' },
          { key: 'from', label: 'At', mono: true },
          { key: 'to', label: 'Put away in', mono: true },
          { key: 'poId', label: 'Purchase order', mono: true },
          { key: 't', label: 'Received', nowrap: true, render: (t) => when(t.t) },
        ]}
      />
      <DataTable
        title="Goods receipts"
        rowKey="key"
        rows={work.receipts}
        initialSort={{ key: 't', dir: 'desc' }}
        emptyText="No goods received against a purchase order yet."
        columns={[
          { key: 'doc', label: 'Movement', mono: true },
          { key: 'poId', label: 'Purchase order', mono: true },
          { key: 'sku', label: 'Article', mono: true },
          { key: 'qty', label: 'Quantity', align: 'end' },
          { key: 't', label: 'Received', nowrap: true, render: (x) => when(x.t), sortValue: (x) => x.t ?? 0 },
        ]}
      />
    </Page>
  )
}

// ---------- object page: one order ----------

function OrderPage({ state, update, user, navigate, id }) {
  const a = useOrderActions({ state, update, user })
  const run = useRun({ state, update, user })
  const o = rowsOf(state).find((x) => x.orderId === id)
  if (!o) {
    const cancelled = (state.shop?.orders ?? []).find((x) => x.orderId === id)
    return (
      <Page title="Order not in the warehouse">
        <EmptyState title={cancelled ? `Order ${id} is cancelled` : `There is no order ${id}`} text={cancelled ? 'A cancelled order has no work left in the warehouse.' : 'Check the order number, or open the list of orders.'} action={<Button onClick={() => navigate('')}>All warehouse orders</Button>} />
      </Page>
    )
  }
  const next = may(user, 'pick') ? a.next(o) : null
  const pickedLines = o.lines.filter((l) => o.picked.includes(l.sku) || ['picked', 'packed', 'shipped'].includes(o.stage))
  const canPickLines = o.stage === 'picking' && !o.hold && may(user, 'pick')

  const notes = o.notes.map((n, i) => ({ id: `note-${i}`, kind: 'note', ...splitNote(n.text), title: 'Note', t: n.t }))
  const steps = (() => {
    try {
      return timeline(state, o)
        .filter((x) => x.done)
        .map((x) => ({ id: `step-${x.id}`, kind: 'event', title: x.title, text: x.what, author: 'Order management', t: x.t }))
    } catch {
      return []
    }
  })()
  const extra = [
    o.hold && { id: 'hold', kind: 'event', title: `Put on hold: ${o.hold.reason}`, text: 'The warehouse cannot work on the order until it is released in order management.', author: 'Order management', t: o.hold.t, tone: 'warning' },
    o.wave && { id: 'wave', kind: 'event', title: `In wave ${o.wave}`, author: 'Warehouse management', t: wmsWaves(state).find((w) => w.id === o.wave)?.t },
    o.cartons && { id: 'packed', kind: 'event', title: `Packed in ${o.cartons} carton${o.cartons === 1 ? '' : 's'}, ${o.weight} kg`, author: 'Warehouse management' },
  ].filter(Boolean)
  const flow = eventsFor(state, { orderId: o.orderId }).map((e, i) => ({ id: `flow-${i}`, kind: 'event', title: e.title ?? e.what ?? e.text ?? 'Event', text: e.title ? (e.text ?? e.what ?? e.detail) : undefined, author: e.system ?? e.app ?? e.source?.app ?? 'Integration', t: e.t ?? e.when }))
  const items = [...notes, ...steps, ...extra, ...flow].sort((x, y) => (Number(y.t) || 0) - (Number(x.t) || 0)).map((x) => ({ ...x, when: x.t ? when(x.t) : undefined }))

  const more = [
    canOpen(user, 'orders') && { label: 'Open in Orders', onClick: () => navigate(routeOf('orders', o.orderId)) },
    canOpen(user, 'shipments') && !atStore(o) && { label: 'Open the parcel', onClick: () => navigate(routeOf('shipments', o.orderId)) },
    o.wave && { label: `Open wave ${o.wave}`, onClick: () => navigate(`waves/${o.wave}`) },
  ].filter(Boolean)

  return (
    <>
      <ObjectPage
        title={`Order ${o.orderId}`}
        subtitle={`${o.customer}, ${fulfilmentOf(o).toLowerCase()}`}
        status={
          <>
            <StageBadge o={o} />
            {o.priority && <StatusBadge tone="accent">Express</StatusBadge>}
          </>
        }
        actions={
          <>
            <Button variant="ghost" icon="chevron-left" onClick={() => navigate('')}>
              Warehouse
            </Button>
            {next && (
              <Button variant="primary" onClick={next.onClick}>
                {next.label}
              </Button>
            )}
            {more.length > 0 && <Menu label="More" items={more} />}
          </>
        }
        facts={[
          { label: 'Order status', value: statusLabel(o) },
          { label: 'Wave', value: o.wave ? <span className="ent-mono">{o.wave}</span> : 'Not in a wave' },
          { label: 'Fulfilment', value: fulfilmentOf(o) },
          { label: 'Placed', value: when(o.placedAt) },
          { label: 'Tracking', value: o.trackingId ? <span className="ent-mono">{o.trackingId}</span> : '-' },
          { label: 'SAP sales order', value: o.salesOrder ? <span className="ent-mono">{o.salesOrder}</span> : '-' },
          { label: 'Packed', value: o.cartons ? `${o.cartons} carton${o.cartons === 1 ? '' : 's'}, ${o.weight} kg` : '-' },
          { label: 'Hold', value: o.hold ? `${o.hold.reason} (release it in order management)` : 'No' },
        ]}
        kpis={[
          { label: 'Pick lines', value: o.lines.length },
          { label: 'Picked', value: pickedLines.length, unit: `of ${o.lines.length}`, tone: pickedLines.length === o.lines.length ? 'success' : 'neutral' },
          { label: 'Units', value: o.units },
          { label: 'Order value', value: money(o.total) },
        ]}
        sections={[
          {
            id: 'lines',
            title: 'Pick lines',
            count: o.lines.length,
            actions: canPickLines && (
              <Button size="sm" onClick={() => a.pickAll(o)}>
                Confirm all picks
              </Button>
            ),
            content: (
              <>
                {o.hold && <p className="ent-muted">This order is on hold in order management ({o.hold.reason}). Nothing can be picked, packed or shipped until it is released.</p>}
                {o.stage === 'to do' && !o.hold && <p className="ent-muted">The order is not in a wave yet. Plan a wave and release it to make the pick tasks.</p>}
                {o.stage === 'waved' && !o.hold && <p className="ent-muted">The order is in wave {o.wave}. Release the wave to start picking.</p>}
                <DataTable
                  rowKey="sku"
                  rows={o.lines.map((l) => ({ ...l, done: pickedLines.includes(l) }))}
                  pageSize={0}
                  columnChooser={false}
                  rowActions={
                    canPickLines
                      ? (l) =>
                          l.done
                            ? []
                            : [
                                { label: 'Confirm pick', onClick: () => a.pickLine(o, l.sku) },
                                ...(may(user, 'short') && !l.substitutedFor ? [{ label: 'Report short', tone: 'danger', onClick: () => a.short(o, l) }] : []),
                              ]
                      : undefined
                  }
                  columns={[
                    { key: 'bin', label: 'Bin', mono: true },
                    { key: 'sku', label: 'Article', mono: true },
                    { key: 'name', label: 'Name', render: (l) => (l.substitutedFor ? `${l.name} (replaces ${l.substitutedFor})` : l.name) },
                    { key: 'qty', label: 'Quantity', align: 'end' },
                    { key: 'price', label: 'Price', align: 'end', render: (l) => money(l.price) },
                    { key: 'done', label: 'Picked', render: (l) => <StatusBadge tone={l.done ? 'success' : 'neutral'}>{l.done ? 'Picked' : 'Open'}</StatusBadge> },
                  ]}
                />
              </>
            ),
          },
          ...((o.substitutionLog ?? []).length
            ? [
                {
                  id: 'short',
                  title: 'Short picks',
                  count: o.substitutionLog.length,
                  content: (
                    <DataTable
                      rowKey="sku"
                      rows={o.substitutionLog}
                      pageSize={0}
                      columnChooser={false}
                      columns={[
                        { key: 'sku', label: 'Article', mono: true, render: (x) => `${x.sku} (bin ${binOf(x.sku)})` },
                        { key: 'name', label: 'Name' },
                        { key: 'qty', label: 'Quantity', align: 'end' },
                        { key: 'outcome', label: 'Outcome', render: (x) => (x.substitute ? `Replaced by ${x.substitute.name}` : 'Refunded') },
                        { key: 'refund', label: 'Refund', align: 'end', render: (x) => money(x.refund) },
                      ]}
                    />
                  ),
                },
              ]
            : []),
          {
            id: 'activity',
            title: 'Activity',
            count: items.length,
            content: <Timeline items={items} onAddNote={may(user, 'note') ? (text) => run('note', addNote, o.orderId, `${user.name}: ${text}`) : undefined} noteLabel="Add a note for order management and customer service" emptyText="Nothing has happened to this order yet." />,
          },
        ]}
      />
      {a.dialog}
    </>
  )
}

export default function WarehouseModule({ state, update, user, navigate, path, query }) {
  const [first, second] = path.split('/')
  if (first === 'returns') return <WarehouseReturns state={state} update={update} user={user} actions={<HandheldLink user={user} />} tabs={<Tabs label="Warehouse" value="returns" onChange={(id) => navigate(id === 'orders' ? '' : id)} tabs={TABS} />} />
  if (first === 'inbound') return <InboundPage state={state} user={user} navigate={navigate} />
  if (first === 'waves' && second) return <WavePage state={state} update={update} user={user} navigate={navigate} id={decodeURIComponent(second)} />
  if (first === 'waves') return <WavesPage state={state} update={update} user={user} navigate={navigate} />
  if (first) return <OrderPage state={state} update={update} user={user} navigate={navigate} id={decodeURIComponent(first)} />
  return <OrdersList state={state} update={update} user={user} navigate={navigate} query={query} />
}
