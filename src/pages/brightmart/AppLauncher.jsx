import { useMemo, useState } from 'react'
import { architecture } from './architecture-model.js'

const ROLES = [
  ['customer', 'Customer', 'Shop, manage orders, and track delivery'],
  ['store', 'Store colleague', 'Use the till and manage pickups'],
  ['warehouse', 'Warehouse', 'Pick, pack, and dispatch orders'],
  ['operations', 'Operations', 'Monitor orders, integrations, and incidents'],
  ['partner', 'Partner', 'Create and track wholesale orders'],
]

const APPS = [
  { id: 'shop', title: 'Web Shop', sub: 'Customer checkout and order history', href: '#/shop', target: 'brightmart-shop', roles: ['customer'], mark: 'WS' },
  { id: 'phone', title: 'Mobile App', sub: 'Mobile shopping and delivery tracking', href: '#/phone', target: 'brightmart-phone', roles: ['customer'], mark: 'MA' },
  { id: 'pos', title: 'Store Till', sub: 'Sales, stock and pickup collection', href: '#/pos', target: 'brightmart-pos', roles: ['store'], mark: 'POS' },
  { id: 'ops', title: 'Operations', sub: 'Orders, customers and fulfilment', href: '#/signin?next=/ops', target: 'brightmart-ops', roles: ['store', 'operations'], mark: 'OPS' },
  { id: 'partners', title: 'Partner Portal', sub: 'Wholesale orders and supplier access', href: '#/partners', target: 'brightmart-partners', roles: ['partner'], mark: 'B2B' },
  { id: 'handheld', title: 'Warehouse Handheld', sub: 'Pick, pack and dispatch work', href: '#/handheld', target: 'brightmart-handheld', roles: ['warehouse'], mark: 'RF' },
  { id: 'driver', title: 'Driver App', sub: 'Routes, parcels and proof of delivery', href: '#/driver', target: 'brightmart-driver', roles: ['warehouse'], mark: 'DRV' },
  { id: 'mail', title: 'Customer Mail', sub: 'Confirmations, cases and notifications', href: '#/mail', target: 'brightmart-mail', roles: ['operations', 'store'], mark: 'MAIL' },
]

const statusFor = (state, app) => {
  const names = app.id === 'shop' ? ['web-shop-exp-api'] : app.id === 'phone' ? ['mobile-app-exp-api'] : app.id === 'ops' ? ['store-ops-prc-api'] : app.id === 'pos' ? ['pos-sys-api'] : app.id === 'partners' ? ['partner-b2b-exp-api'] : app.id === 'handheld' ? ['warehouse-sys-api'] : []
  const found = names.map((name) => state.apps?.find((x) => x.name === name && x.env === 'Sandbox')).find(Boolean)
  if (!found) return ['warn', 'Ready to open']
  if (found.status === 'Running') return ['ok', 'Running']
  if (found.status === 'Starting') return ['warn', 'Starting']
  return ['bad', found.status ?? 'Unavailable']
}

export default function AppLauncher({ state, go }) {
  const [role, setRole] = useState(() => localStorage.getItem('bm.role') || 'customer')
  const model = useMemo(() => architecture(state), [state])
  const visible = APPS.filter((app) => app.roles.includes(role))
  const running = model.nodes.filter((n) => n.kind === 'app' && n.status === 'ok').length
  const total = model.nodes.filter((n) => n.kind === 'app').length
  const choose = (value) => {
    setRole(value)
    localStorage.setItem('bm.role', value)
  }

  return (
    <section className="bm-launch" aria-labelledby="bm-launch-title">
      <div className="bm-launch-hero">
        <div>
          <p className="bm-eyebrow">Brightmart digital estate · Sandbox</p>
          <h2 id="bm-launch-title">Choose a role</h2>
          <p className="bm-muted">Choose how you are working, then open the app for that role. Actions appear in the APIs, events, and systems behind the app.</p>
        </div>
        <div className="bm-estate-health" aria-label={`${running} of ${total} APIs running`}>
          <strong>{running}/{total}</strong>
          <span>APIs running</span>
        </div>
      </div>
      <div className="bm-role-bar">
        <span className="bm-role-label">Work as</span>
        <div className="bm-role-tabs" role="tablist" aria-label="Brightmart persona">
          {ROLES.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={role === id} onClick={() => choose(id)}>{label}</button>
          ))}
        </div>
        <span className="bm-role-help">{ROLES.find(([id]) => id === role)?.[2]}</span>
      </div>
      <div className="bm-app-grid">
        {visible.map((app) => {
          const [tone, status] = statusFor(state, app)
          return (
            <a key={app.id} className="bm-app-card" href={app.href} target={app.target} rel="noopener">
              <span className={`bm-app-mark is-${tone}`}>{app.mark}</span>
              <span className="bm-app-copy"><strong>{app.title}</strong><small>{app.sub}</small><em className={`is-${tone}`}><i />{status}</em></span>
              <span className="bm-app-arrow" aria-hidden="true">↗</span>
            </a>
          )
        })}
      </div>
      <div className="bm-launch-links">
        <button type="button" className="bm-outline" onClick={() => go({ product: 'Runtime Manager', tab: 'Logs' })}>Open API health</button>
        <button type="button" className="bm-outline" onClick={() => go({ product: 'Kafka', cluster: 'brightmart-events', view: 'topics' })}>Open event backbone</button>
        <span>Use the tabs above to trace an order or practise a recovery.</span>
      </div>
    </section>
  )
}
