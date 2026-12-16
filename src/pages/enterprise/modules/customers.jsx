// Customers: the customer accounts of Salesforce (Sandbox org, the one the shop APIs use) together with the members of the
// loyalty programme. A list report with saved views (Loyalty members, Not enrolled, Frozen, Gold, With orders) and an object
// page per customer: profile, orders, loyalty points ledger and events. Routes: '' list report, '<customer number>'.
// Points, freezes and enrolments are engine calls of the loyalty system (src/lab/brightmart-sor.js); a new account goes
// through the APIs to Salesforce and the other systems (the "Add a customer" operation of src/lab/brightmart-ops.js).
import { useState } from 'react'
import { operationOf } from '../../../lab/brightmart-ops.js'
import { adjustPoints, enrolMember, isUp, members, money, omsOrders, statusLabel, TIERS, toggleFreeze, when } from '../../../lab/brightmart-sor.js'
import { orgOf, recordsOf } from '../../../lab/platform-salesforce.js'
import { SHOP_ENV } from '../../../lab/brightmart-shop.js'
import { canOpen } from '../auth.js'
import { routeOf } from '../modules.js'
import { Button, DataTable, Dialog, EmptyState, FormField, Icon, KeyFacts, ListReport, Menu, NumberInput, ObjectPage, Page, Select, StatusBadge, statusTone, TextInput, Timeline, useConfirm, useToast } from '../ui.jsx'

// "Where this went": another part of the lab may add brightmart-events.js; without it the page shows what it knows
const EVENTS = Object.values(import.meta.glob('../../../lab/brightmart-events.js', { eager: true }))[0] ?? {}
function eventsFor(state, key) {
  try {
    const list = typeof EVENTS.eventsFor === 'function' ? EVENTS.eventsFor(state, key) : []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

// ---------- who may do what ----------

const CSA = 'Customer service agent'
const ADMIN = 'Operations administrator'
const RULES = {
  adjust: { roles: [CSA, ADMIN], text: 'adjust loyalty points' },
  freeze: { roles: [CSA, ADMIN], text: 'freeze or unfreeze loyalty accounts' },
  enrol: { roles: [CSA, ADMIN], text: 'enrol customers in the loyalty programme' },
  create: { roles: [CSA, ADMIN], text: 'add customer accounts' },
}
const may = (user, action) => canOpen(user, 'customers') && Boolean(RULES[action]?.roles.includes(user?.role))

function useRun(state, update, user) {
  const toast = useToast()
  return (action, fn, ...args) => {
    if (!may(user, action)) {
      toast(`Your role (${user?.role}) may not ${RULES[action]?.text ?? 'do this'}.`, 'error')
      return null
    }
    let r
    try {
      r = fn(state, ...args)
    } catch (e) {
      r = { state, ok: false, message: `The action failed: ${e.message}` }
    }
    if (r?.ok) update(() => r.state)
    if (r?.message) toast(r.message, r.ok ? 'success' : 'error')
    return r
  }
}

// The "Add a customer" operation of the back office: Salesforce, Dataverse, the order database, Kafka and a welcome mail
function createCustomer(state, values) {
  const r = operationOf('new-customer').run(state, values)
  return { state: r.state, ok: r.ok, message: r.summary || (r.ok ? 'Customer created.' : 'The customer was not created.') }
}

// ---------- the rows ----------

const safe = (fn, fallback) => {
  try {
    return fn()
  } catch {
    return fallback
  }
}
const TIER_NAMES = TIERS.map((t) => t.name)
const COUNTED = (o) => o.status !== 'CANCELLED'

function customersOf(state) {
  const org = safe(() => orgOf(state, SHOP_ENV), null)
  const accounts = safe(() => recordsOf(org, 'Account'), [])
  const contacts = safe(() => recordsOf(org, 'Contact'), [])
  const orders = safe(() => omsOrders(state), [])
  const byId = new Map()
  for (const a of accounts) {
    const id = a.Brightmart_Customer_Id__c || a.Id
    const contact = contacts.find((c) => c.AccountId === a.Id) ?? null
    byId.set(id, { id, name: a.Name, email: contact?.Email ?? '', phone: a.Phone ?? '', city: a.BillingCity ?? '', country: a.BillingCountry ?? '', account: a, contact, member: null })
  }
  const sameEmail = (x, m) => !x.member && x.email && x.email.toLowerCase() === String(m.email ?? '').toLowerCase()
  for (const m of safe(() => members(state), [])) {
    // a member enrolled later gets a number of its own: it belongs to the account with the same e-mail
    const known = byId.get(m.id) ?? [...byId.values()].find((x) => sameEmail(x, m))
    if (known) {
      known.member = m
      known.email ||= m.email
    } else byId.set(m.id, { id: m.id, name: m.name, email: m.email, phone: '', city: '', country: '', account: null, contact: null, member: m })
  }
  return [...byId.values()].map((c) => {
    const mine = orders.filter((o) => (o.customerId ?? 'C-7') === c.id)
    const m = c.member
    return {
      ...c,
      orders: mine,
      orderCount: mine.length,
      spent: Math.round(mine.filter(COUNTED).reduce((n, o) => n + (Number(o.total) || 0), 0) * 100) / 100,
      lastOrder: mine[0]?.placedAt ?? null,
      source: c.account && m ? 'Salesforce and loyalty' : c.account ? 'Salesforce' : 'Loyalty only',
      loyalty: m ? 'Member' : 'Not a member',
      tier: m?.tier ?? '',
      points: m?.points ?? null,
      frozen: Boolean(m?.frozen),
      crmTier: c.account?.Loyalty_Tier__c ?? '',
    }
  })
}

function LoyaltyCell({ c }) {
  if (!c.member) return <span className="ent-muted">Not a member</span>
  return (
    <>
      <StatusBadge tone={c.tier === 'Gold' ? 'accent' : 'neutral'}>{c.tier}</StatusBadge>
      {c.frozen && (
        <>
          {' '}
          <StatusBadge tone="warning">Frozen</StatusBadge>
        </>
      )}
    </>
  )
}

const FILTERS = [
  { key: 'loyalty', label: 'Loyalty', options: ['Member', 'Not a member'] },
  { key: 'tier', label: 'Tier', options: TIER_NAMES },
  { key: 'frozen', label: 'Frozen accounts only', type: 'toggle' },
  { key: 'source', label: 'Known in', options: ['Salesforce and loyalty', 'Salesforce', 'Loyalty only'] },
  { key: 'hasOrders', label: 'With orders only', type: 'toggle', get: (c) => c.orderCount > 0 },
]
// 'frozen' is the queue of the home page (work.js)
const VARIANTS = [
  { id: 'members', name: 'Loyalty members', filters: { loyalty: 'Member' }, sort: { key: 'points', dir: 'desc' } },
  { id: 'not-enrolled', name: 'Not enrolled', filters: { loyalty: 'Not a member' } },
  { id: 'frozen', name: 'Frozen accounts', filters: { frozen: true } },
  { id: 'gold', name: 'Gold tier', filters: { tier: 'Gold' } },
  { id: 'with-orders', name: 'With orders', filters: { hasOrders: true }, sort: { key: 'spent', dir: 'desc' } },
]
const COLUMNS = [
  { key: 'id', label: 'Customer', mono: true, nowrap: true },
  { key: 'name', label: 'Name' },
  { key: 'email', label: 'E-mail', render: (c) => c.email || '-' },
  { key: 'city', label: 'City', render: (c) => [c.city, c.country].filter(Boolean).join(', ') || '-' },
  { key: 'tier', label: 'Loyalty', render: (c) => <LoyaltyCell c={c} />, sortValue: (c) => (c.member ? TIER_NAMES.indexOf(c.tier) : 9) },
  { key: 'points', label: 'Points', align: 'end', render: (c) => (c.points === null ? '-' : c.points.toLocaleString('en-GB')), sortValue: (c) => c.points ?? -1 },
  { key: 'orderCount', label: 'Orders', align: 'end' },
  { key: 'spent', label: 'Spent', align: 'end', nowrap: true, render: (c) => money(c.spent) },
  { key: 'lastOrder', label: 'Last order', nowrap: true, hidden: true, render: (c) => when(c.lastOrder), sortValue: (c) => c.lastOrder ?? 0 },
  { key: 'source', label: 'Known in', hidden: true },
  { key: 'phone', label: 'Phone', hidden: true, render: (c) => c.phone || '-' },
  { key: 'crmTier', label: 'Tier in Salesforce', hidden: true, render: (c) => c.crmTier || '-' },
]

// ---------- dialogs ----------

const isEmail = (v) => /^[^@\s]+@[^@\s]+\.[a-z]+$/i.test(String(v ?? '').trim())

function EnrolDialog({ initial, onClose, onSave }) {
  const [name, setName] = useState(initial?.name ?? '')
  const [email, setEmail] = useState(initial?.email ?? '')
  const ok = name.trim() && isEmail(email)
  return (
    <Dialog
      open
      size="sm"
      title="Enrol in the loyalty programme"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="customers-enrol" disabled={!ok}>
            Enrol
          </Button>
        </>
      }
    >
      <form
        id="customers-enrol"
        onSubmit={(e) => {
          e.preventDefault()
          if (ok) onSave(name.trim(), email.trim())
        }}
      >
        <p>The member starts in the Bronze tier with 0 points and earns points on every delivered order.</p>
        <FormField label="Full name" required>
          <TextInput value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </FormField>
        <FormField label="E-mail" required error={email && !isEmail(email) ? 'Enter a valid e-mail address.' : null}>
          <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} />
        </FormField>
      </form>
    </Dialog>
  )
}

const COUNTRIES = [
  { value: 'NO', label: 'Norway' },
  { value: 'DK', label: 'Denmark' },
  { value: 'SE', label: 'Sweden' },
  { value: 'IE', label: 'Ireland' },
  { value: 'GB', label: 'United Kingdom' },
]

function CreateDialog({ onClose, onSave }) {
  const [v, setV] = useState({ name: '', email: '', city: '', country: 'NO', tier: 'Silver' })
  const set = (key) => (e) => setV((x) => ({ ...x, [key]: e.target.value }))
  const ok = v.name.trim() && isEmail(v.email) && v.city.trim()
  return (
    <Dialog
      open
      title="Add a customer account"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="customers-create" disabled={!ok}>
            Create account
          </Button>
        </>
      }
    >
      <form
        id="customers-create"
        onSubmit={(e) => {
          e.preventDefault()
          if (ok) onSave({ ...v, name: v.name.trim(), email: v.email.trim(), city: v.city.trim() })
        }}
      >
        <p>The account is created in Salesforce through customers-sys-api and copied to Dataverse, the order database and the customer topic. The customer gets a welcome mail.</p>
        <FormField label="Full name" required>
          <TextInput value={v.name} onChange={set('name')} maxLength={80} />
        </FormField>
        <FormField label="E-mail" required error={v.email && !isEmail(v.email) ? 'Enter a valid e-mail address.' : null}>
          <TextInput type="email" value={v.email} onChange={set('email')} maxLength={120} />
        </FormField>
        <FormField label="City" required>
          <TextInput value={v.city} onChange={set('city')} maxLength={60} />
        </FormField>
        <FormField label="Country">
          <Select value={v.country} onChange={set('country')} options={COUNTRIES} />
        </FormField>
        <FormField label="Loyalty tier in Salesforce" hint="Only the Salesforce field. Enrol the customer to start earning points.">
          <Select value={v.tier} onChange={set('tier')} options={['Silver', 'Gold', 'Platinum']} />
        </FormField>
      </form>
    </Dialog>
  )
}

const ADJUST_REASONS = ['Goodwill', 'Missing points of an order', 'Complaint', 'Correction', 'Points expired']

function AdjustDialog({ member, onClose, onSave }) {
  const [points, setPoints] = useState('')
  const [reason, setReason] = useState(ADJUST_REASONS[0])
  const n = Number(points)
  const error = points === '' ? null : !Number.isInteger(n) || n === 0 ? 'Enter whole points, with a minus to take points away.' : member.points + n < 0 ? `The balance is ${member.points}, it cannot go below 0.` : null
  const ok = points !== '' && !error
  return (
    <Dialog
      open
      size="sm"
      title={`Adjust the points of ${member.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant={n < 0 ? 'danger' : 'primary'} type="submit" form="customers-adjust" disabled={!ok}>
            {n < 0 ? 'Take away points' : 'Add points'}
          </Button>
        </>
      }
    >
      <form
        id="customers-adjust"
        onSubmit={(e) => {
          e.preventDefault()
          if (ok) onSave(n, reason)
        }}
      >
        <p>
          Balance now: {member.points.toLocaleString('en-GB')} points, {member.tier} tier.
          {ok && ` After the adjustment: ${(member.points + n).toLocaleString('en-GB')} points.`}
        </p>
        <FormField label="Points" required hint="A minus takes points away, for example -50." error={error}>
          <NumberInput step="1" value={points} onChange={(e) => setPoints(e.target.value)} />
        </FormField>
        <FormField label="Reason" required>
          <Select value={reason} onChange={(e) => setReason(e.target.value)} options={ADJUST_REASONS} />
        </FormField>
      </form>
    </Dialog>
  )
}

function SystemDown({ name }) {
  return (
    <div className="ent-alert ent-alert-error" role="alert">
      <Icon name="warning" />
      <span>{name} is stopped (see Backends in the console). You can look at the data, but changes are refused until it runs again.</span>
    </div>
  )
}

function useCustomerActions({ state, update, user }) {
  const run = useRun(state, update, user)
  const confirm = useConfirm()
  const freeze = async (c) => {
    const m = c.member
    if (!m) return
    const ok = await confirm(
      m.frozen
        ? { title: `Unfreeze the loyalty account of ${m.name}?`, message: 'The member can earn and spend points again.', confirmLabel: 'Unfreeze' }
        : { title: `Freeze the loyalty account of ${m.name}?`, message: 'While frozen, no points can be added or taken away. Use it when an account is misused or disputed.', confirmLabel: 'Freeze account', tone: 'danger' },
    )
    if (ok) run('freeze', toggleFreeze, m.id)
  }
  return { run, freeze }
}

// ---------- list report ----------

function CustomerList({ state, update, user, navigate, query }) {
  const { run, freeze } = useCustomerActions({ state, update, user })
  const [enrolling, setEnrolling] = useState(null)
  const [creating, setCreating] = useState(false)
  const rows = customersOf(state)
  const memberCount = rows.filter((c) => c.member).length

  const rowActions = (c) =>
    [
      { label: 'Open', onClick: () => navigate(encodeURIComponent(c.id)) },
      may(user, 'enrol') && !c.member && { label: 'Enrol in loyalty', onClick: () => setEnrolling(c) },
      may(user, 'freeze') && c.member && { label: c.frozen ? 'Unfreeze account' : 'Freeze account', tone: c.frozen ? undefined : 'danger', onClick: () => freeze(c) },
    ].filter(Boolean)

  return (
    <>
      <ListReport
        id="customers"
        title="Customers"
        subtitle={`${rows.length} customers, ${memberCount} in the loyalty programme. Accounts from Salesforce (${SHOP_ENV} org) and the loyalty system.`}
        actions={
          <>
            {may(user, 'enrol') && <Button onClick={() => setEnrolling({})}>Enrol a member</Button>}
            {may(user, 'create') && (
              <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
                Add customer
              </Button>
            )}
          </>
        }
        rows={rows}
        columns={COLUMNS}
        filters={FILTERS}
        variants={VARIANTS}
        initialVariant={query.get('view') ?? undefined}
        searchPlaceholder="Name, e-mail or customer number"
        searchText={(c) => `${c.id} ${c.name} ${c.email} ${c.city} ${c.country}`}
        onRowClick={(c) => navigate(encodeURIComponent(c.id))}
        rowActions={rowActions}
        emptyText={rows.length ? 'No customers match the filters. Clear the filters to see all.' : 'No customers yet. Add one, or enrol a loyalty member.'}
        headerContent={!isUp(state, 'loyalty') && <SystemDown name="The loyalty system" />}
      />
      {enrolling && (
        <EnrolDialog
          initial={enrolling}
          onClose={() => setEnrolling(null)}
          onSave={(name, email) => {
            const r = run('enrol', enrolMember, name, email)
            if (r?.ok) setEnrolling(null)
          }}
        />
      )}
      {creating && (
        <CreateDialog
          onClose={() => setCreating(false)}
          onSave={(values) => {
            const r = run('create', createCustomer, values)
            if (r?.ok) setCreating(false)
          }}
        />
      )}
    </>
  )
}

// ---------- object page ----------

function CustomerPage({ state, update, user, navigate, customerId, openPlatform }) {
  const { run, freeze } = useCustomerActions({ state, update, user })
  const [adjusting, setAdjusting] = useState(false)
  const [enrolling, setEnrolling] = useState(false)
  // the member number opens the customer too (the global search finds members by it)
  const all = customersOf(state)
  const c = all.find((x) => x.id === customerId) ?? all.find((x) => x.member?.id === customerId)
  if (!c)
    return (
      <Page title="Customer not found">
        <EmptyState title={`There is no customer ${customerId}`} text="The account may be in another Salesforce org, or the practice environment was reset." action={<Button onClick={() => navigate('')}>All customers</Button>} />
      </Page>
    )
  const m = c.member
  const ordersOpen = canOpen(user, 'orders')
  const a = c.account

  const events = [
    ...(m?.ledger ?? []).filter((e) => e.t !== null).map((e, i) => ({ id: `l-${i}`, kind: 'event', t: e.t, title: `${e.points > 0 ? '+' : ''}${e.points} points`, text: e.reason, author: 'Loyalty' })),
    ...c.orders.map((o) => ({ id: `o-${o.orderId}`, kind: 'event', t: o.placedAt, title: `Order ${o.orderId} placed, ${money(o.total)}`, text: `Now ${statusLabel(o).toLowerCase()}.`, author: 'Order management' })),
    ...eventsFor(state, { customerId: c.id }).map((e, i) => ({ id: `e-${i}`, kind: 'event', t: e.t ?? null, title: e.title ?? e.what ?? e.text ?? 'System event', text: e.title ? (e.text ?? e.what) : undefined, author: e.system ?? e.app ?? 'Integration', tone: e.ok === false ? 'danger' : undefined })),
  ]
    .sort((x, y) => (Number(y.t) || -1) - (Number(x.t) || -1))
    .map((x) => ({ ...x, when: x.t === null ? undefined : when(x.t) }))

  const loyaltyActions = m ? (
    <>
      {may(user, 'adjust') && (
        <Button size="sm" disabled={m.frozen} title={m.frozen ? 'The account is frozen' : undefined} onClick={() => setAdjusting(true)}>
          Adjust points
        </Button>
      )}
      {may(user, 'freeze') && (
        <Button size="sm" variant={m.frozen ? 'primary' : 'danger'} onClick={() => freeze(c)}>
          {m.frozen ? 'Unfreeze' : 'Freeze'}
        </Button>
      )}
    </>
  ) : (
    may(user, 'enrol') && (
      <Button size="sm" variant="primary" onClick={() => setEnrolling(true)}>
        Enrol
      </Button>
    )
  )

  const tierInfo = m ? TIERS.find((t) => t.name === m.tier) : null
  const nextTier = m ? [...TIERS].reverse().find((t) => t.from > m.points) : null

  return (
    <>
      <ObjectPage
        title={c.name}
        subtitle={[c.id, c.email].filter(Boolean).join(' - ')}
        status={[m ? { label: `${m.tier} member`, tone: m.tier === 'Gold' ? 'accent' : 'info' } : { label: 'Not a loyalty member', tone: 'neutral' }, m?.frozen && { label: 'Frozen', tone: 'warning' }].filter(Boolean)}
        actions={
          <>
            {may(user, 'enrol') && !m && (
              <Button variant="primary" onClick={() => setEnrolling(true)}>
                Enrol in loyalty
              </Button>
            )}
            {may(user, 'adjust') && m && (
              <Button variant="primary" disabled={m.frozen} onClick={() => setAdjusting(true)}>
                Adjust points
              </Button>
            )}
            <Menu
              label="More"
              items={[
                may(user, 'freeze') && m && { label: m.frozen ? 'Unfreeze account' : 'Freeze account...', tone: m.frozen ? undefined : 'danger', onClick: () => freeze(c) },
                ordersOpen && c.orderCount > 0 && { label: 'Open orders list', onClick: () => navigate(routeOf('orders')) },
                openPlatform && { label: 'Logs of loyalty-sys-api', onClick: () => openPlatform({ product: 'Runtime Manager', app: 'loyalty-sys-api', tab: 'Logs' }) },
                openPlatform && a && { label: 'Open Salesforce', onClick: () => openPlatform({ product: 'Salesforce', org: 'Sandbox' }) },
                { label: 'Back to all customers', onClick: () => navigate('') },
              ].filter(Boolean)}
            />
          </>
        }
        facts={[
          { label: 'Customer number', value: <span className="ent-mono">{c.id}</span> },
          { label: 'E-mail', value: c.email || '-' },
          { label: 'Phone', value: c.phone || '-' },
          { label: 'City', value: [c.city, c.country].filter(Boolean).join(', ') || '-' },
        ]}
        kpis={[
          { label: 'Orders', value: c.orderCount },
          { label: 'Spent', value: money(c.spent) },
          { label: 'Points', value: m ? m.points.toLocaleString('en-GB') : '-', tone: m?.frozen ? 'warning' : 'neutral', hint: m?.frozen ? 'Frozen' : nextTier ? `${nextTier.from - m.points} to ${nextTier.name}` : m ? 'Top tier' : 'Not a member' },
          { label: 'Member since', value: m?.since ?? '-' },
        ]}
        sections={[
          {
            id: 'profile',
            title: 'Profile',
            content: a ? (
              <KeyFacts
                items={[
                  { label: 'Account name', value: a.Name },
                  { label: 'Account type', value: a.Type ?? '-' },
                  { label: 'Salesforce Id', value: <span className="ent-mono">{a.Id}</span> },
                  { label: 'Contact', value: c.contact ? [c.contact.FirstName, c.contact.LastName].filter(Boolean).join(' ') : '-' },
                  { label: 'Billing city', value: a.BillingCity ?? '-' },
                  { label: 'Billing country', value: a.BillingCountry ?? '-' },
                  { label: 'Tier in Salesforce', value: a.Loyalty_Tier__c ?? '-' },
                  { label: 'Last changed', value: a.LastModifiedDate ? a.LastModifiedDate.slice(0, 16).replace('T', ' ') : '-' },
                ]}
              />
            ) : (
              <EmptyState title="No Salesforce account" text={`Only the loyalty system knows ${c.name}. The account is created when the customer first shops with their e-mail, or add one from the customer list.`} />
            ),
          },
          {
            id: 'orders',
            title: 'Orders',
            count: c.orderCount,
            content: (
              <DataTable
                columnChooser={false}
                rowKey="orderId"
                pageSize={10}
                rows={c.orders}
                onRowClick={ordersOpen ? (o) => navigate(routeOf('orders', o.orderId)) : undefined}
                emptyText="This customer has no orders in the web shop or the mobile app."
                columns={[
                  { key: 'orderId', label: 'Order', mono: true, sortValue: (o) => o.placedAt },
                  { key: 'placedAt', label: 'Placed', nowrap: true, render: (o) => when(o.placedAt) },
                  { key: 'status', label: 'Status', render: (o) => <StatusBadge tone={o.hold || o.refundPending ? 'warning' : statusTone(o.status)}>{o.hold ? `${statusLabel(o)}, on hold` : statusLabel(o)}</StatusBadge> },
                  { key: 'total', label: 'Total', align: 'end', render: (o) => money(o.total) },
                ]}
              />
            ),
          },
          {
            id: 'loyalty',
            title: 'Loyalty points',
            count: m ? m.ledger.length : undefined,
            actions: loyaltyActions,
            content: m ? (
              <>
                <KeyFacts
                  items={[
                    { label: 'Member number', value: <span className="ent-mono">{m.id}</span> },
                    { label: 'Tier', value: m.tier },
                    { label: 'Tier benefit', value: tierInfo?.perk ?? '-' },
                    { label: 'Account', value: m.frozen ? <StatusBadge tone="warning">Frozen</StatusBadge> : <StatusBadge tone="success">Active</StatusBadge> },
                  ]}
                />
                <DataTable
                  title="Points ledger"
                  columnChooser={false}
                  pageSize={10}
                  rows={m.ledger.map((e, i) => ({ ...e, key: i }))}
                  rowKey="key"
                  emptyText="No points yet."
                  columns={[
                    { key: 't', label: 'When', nowrap: true, render: (e) => (e.t === null ? 'Opening' : when(e.t)), sortValue: (e) => e.t ?? -1 },
                    { key: 'reason', label: 'What' },
                    { key: 'points', label: 'Points', align: 'end', render: (e) => <span className={e.points < 0 ? 'ent-danger-text' : undefined}>{`${e.points > 0 ? '+' : ''}${e.points.toLocaleString('en-GB')}`}</span> },
                  ]}
                />
              </>
            ) : (
              <EmptyState title="Not a loyalty member" text="Enrol the customer to collect points on delivered orders." action={may(user, 'enrol') && <Button onClick={() => setEnrolling(true)}>Enrol</Button>} />
            ),
          },
          {
            id: 'activity',
            title: 'Events',
            count: events.length,
            content: <Timeline items={events} emptyText="Nothing has happened on this account yet." />,
          },
        ]}
      />
      {adjusting && m && (
        <AdjustDialog
          member={m}
          onClose={() => setAdjusting(false)}
          onSave={(points, reason) => {
            const r = run('adjust', adjustPoints, m.id, points, reason)
            if (r?.ok) setAdjusting(false)
          }}
        />
      )}
      {enrolling && !m && (
        <EnrolDialog
          initial={c}
          onClose={() => setEnrolling(false)}
          onSave={(name, email) => {
            const r = run('enrol', enrolMember, name, email)
            if (r?.ok) setEnrolling(false)
          }}
        />
      )}
    </>
  )
}

export default function CustomersModule({ state, update, user, navigate, path, query, openPlatform }) {
  const [id] = path.split('/')
  if (id) return <CustomerPage state={state} update={update} user={user} navigate={navigate} customerId={decodeURIComponent(id)} openPlatform={openPlatform} />
  return <CustomerList state={state} update={update} user={user} navigate={navigate} query={query} />
}
