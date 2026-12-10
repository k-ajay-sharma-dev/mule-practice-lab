// Home: what waits for the signed-in role. Work queues of the role's modules (counts from the shared practice state),
// the apps of the role and a short list of what to look at first.
import { inventory } from '../../../lab/brightmart-control.js'
import { money, omsOrders, when, wmsOrders } from '../../../lab/brightmart-sor.js'
import { appsFor, roleOf, USERS } from '../auth.js'
import { modulesIn, moduleOf, routeOf } from '../modules.js'
import { queuesFor } from '../work.js'
import { Button, DataTable, Icon, Kpi, KpiGroup, Page, Section, StatusBadge, statusTone } from '../ui.jsx'

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}
const safe = (fn) => {
  try {
    return fn()
  } catch {
    return []
  }
}

// the short list of the home page: the first thing the role works on
function FirstWork({ state, allowed, navigate }) {
  if (allowed.includes('orders')) {
    const rows = safe(() => omsOrders(state)).slice(0, 6)
    return (
      <DataTable
        title="Latest orders"
        columnChooser={false}
        pageSize={0}
        rowKey="orderId"
        rows={rows}
        onRowClick={(o) => navigate(routeOf('orders', o.orderId))}
        emptyText="No orders yet. Orders placed in the web shop or the mobile app show here."
        columns={[
          { key: 'orderId', label: 'Order', mono: true },
          { key: 'customer', label: 'Customer' },
          { key: 'status', label: 'Status', render: (o) => (o.hold ? <StatusBadge tone="warning">On hold</StatusBadge> : <StatusBadge>{o.status}</StatusBadge>) },
          { key: 'total', label: 'Total', align: 'end', render: (o) => money(o.total) },
          { key: 'placedAt', label: 'Placed', render: (o) => when(o.placedAt) },
        ]}
      />
    )
  }
  if (allowed.includes('warehouse')) {
    const rows = safe(() => wmsOrders(state)).filter((o) => o.stage !== 'shipped')
    return (
      <DataTable
        title="Orders in the warehouse"
        columnChooser={false}
        pageSize={0}
        rowKey="orderId"
        rows={rows.slice(0, 6)}
        onRowClick={(o) => navigate(routeOf('warehouse', o.orderId))}
        emptyText="Nothing to pick or pack."
        columns={[
          { key: 'orderId', label: 'Order', mono: true },
          { key: 'stage', label: 'Stage', render: (o) => <StatusBadge tone={o.hold ? 'warning' : 'info'}>{o.hold ? 'On hold' : o.stage}</StatusBadge> },
          { key: 'lines', label: 'Lines', align: 'end', render: (o) => o.lines.length },
          { key: 'wave', label: 'Wave', render: (o) => o.wave ?? '-' },
        ]}
      />
    )
  }
  if (allowed.includes('inventory')) {
    const rows = safe(() => inventory(state)).filter((r) => r.status !== 'ok')
    return (
      <DataTable
        title="Stock to look at"
        columnChooser={false}
        pageSize={0}
        rowKey="sku"
        rows={rows.slice(0, 6)}
        onRowClick={(r) => navigate(routeOf('inventory', r.sku))}
        emptyText="Every article is above its reorder point."
        columns={[
          { key: 'sku', label: 'Article', mono: true },
          { key: 'name', label: 'Name' },
          { key: 'available', label: 'Available', align: 'end' },
          { key: 'reorderPoint', label: 'Reorder point', align: 'end' },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge tone={statusTone(r.status)}>{r.status === 'out' ? 'Out of stock' : 'Low'}</StatusBadge> },
        ]}
      />
    )
  }
  return null
}

export default function HomeModule({ state, user, portal, navigate, openPlatform }) {
  const role = roleOf(user.role)
  const mods = modulesIn(portal, user.role).filter((m) => m.id !== 'home')
  const allowed = mods.map((m) => m.id)
  const queues = queuesFor(state, user.role).filter((q) => allowed.includes(q.module))
  const attention = queues.filter((q) => q.attention && q.count > 0).reduce((n, q) => n + q.count, 0)
  const team = USERS.find((u) => u.user === user.user)?.team
  const first = user.name.split(' ')[0]
  const byModule = mods.map((m) => ({ module: m, queues: queues.filter((q) => q.module === m.id) })).filter((g) => g.queues.length)
  const others = appsFor(user).filter((a) => a.id !== portal)

  return (
    <Page
      title={`${greeting()}, ${first}`}
      subtitle={`${user.role}${team ? `, ${team}` : ''}. ${attention ? `${attention} item${attention === 1 ? '' : 's'} need${attention === 1 ? 's' : ''} attention.` : 'Nothing needs your attention right now.'}`}
      actions={
        openPlatform && (
          <Button icon="external" onClick={() => openPlatform()}>
            Open Anypoint Platform
          </Button>
        )
      }
    >
      <div className="ent-home-grid">
        <div>
          <Section title="Work queues" description="Live counts from the systems. Open a queue to work on it.">
            {byModule.length === 0 && <p className="ent-muted">Your role has no work queues here.</p>}
            {byModule.map((g) => (
              <div key={g.module.id} className="ent-queue-group">
                <h3>{g.module.name}</h3>
                <KpiGroup>
                  {g.queues.map((q) => (
                    <Kpi key={q.id} label={q.label} value={q.count === null ? '-' : q.count} tone={q.count === null ? 'danger' : q.attention && q.count > 0 ? 'warning' : 'neutral'} hint={q.count === null ? 'The system did not answer' : undefined} href={`#${routeOf(q.module, '', q.view)}`} />
                  ))}
                </KpiGroup>
              </div>
            ))}
          </Section>
          <FirstWork state={state} allowed={allowed} navigate={navigate} />
        </div>
        <div>
          <Section title="Your apps">
            <div className="ent-tiles">
              {mods.map((m) => (
                <a key={m.id} className="ent-tile" href={`#${routeOf(m.id)}`}>
                  <Icon name={m.icon} size={20} />
                  <strong>{m.name}</strong>
                  <span>{moduleOf(m.id).text}</span>
                </a>
              ))}
            </div>
          </Section>
          {others.length > 0 && (
            <Section title="Other applications">
              <div className="ent-tiles">
                {others.map((a) => (
                  <a key={a.id} className="ent-tile" href={a.href} target={a.newTab ? `brightmart-${a.id}` : undefined}>
                    <Icon name={a.id === 'ops' ? 'warehouse' : a.id === 'partners' ? 'wholesale' : a.id} size={20} />
                    <strong>{a.name}</strong>
                    <span>{a.text}</span>
                  </a>
                ))}
              </div>
            </Section>
          )}
          <Section title="Your access">
            <p className="ent-muted">{role?.text}</p>
          </Section>
        </div>
      </div>
    </Page>
  )
}
