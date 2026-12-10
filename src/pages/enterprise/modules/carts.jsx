// Carts: the carts customers filled in the web shop or the mobile app and have not paid for, as the commerce platform
// keeps them. A list report with saved views (Open, Expired, Guest carts, Mobile app) and an object page per cart where
// customer service changes quantities, removes lines and expires the cart. Routes: '' list report, '<cartId>'.
// Every change is an engine call of the commerce platform (src/lab/brightmart-sor.js) and is logged by carts-sys-api.
import { useState } from 'react'
import { carts, expireCart, isUp, members, money, setCartQty } from '../../../lab/brightmart-sor.js'
import { canOpen } from '../auth.js'
import { routeOf } from '../modules.js'
import { Button, DataTable, EmptyState, Icon, ListReport, Menu, NumberInput, ObjectPage, Page, StatusBadge, useConfirm, useToast } from '../ui.jsx'

// ---------- who may do what ----------

const CSA = 'Customer service agent'
const ADMIN = 'Operations administrator'
const RULES = {
  edit: { roles: [CSA, ADMIN], text: 'change carts' },
  expire: { roles: [CSA, ADMIN], text: 'expire carts' },
}
const may = (user, action) => canOpen(user, 'carts') && Boolean(RULES[action]?.roles.includes(user?.role))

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

// ---------- the rows ----------

const safe = (fn, fallback) => {
  try {
    return fn()
  } catch {
    return fallback
  }
}
const CHANNEL = { web: 'Web shop', mobile: 'Mobile app' }
const channelName = (c) => CHANNEL[c.channel] ?? c.channel ?? '-'
const STATUS = { OPEN: { label: 'Open', tone: 'info' }, EXPIRED: { label: 'Expired', tone: 'neutral' } }
const statusOf = (c) => STATUS[c.status] ?? { label: c.status, tone: 'neutral' }

function rowsOf(state) {
  const people = safe(() => members(state), [])
  return safe(() => carts(state), []).map((c) => {
    const member = people.find((m) => m.name === c.customer) ?? null
    return { ...c, member, guest: !member, units: c.lines.reduce((n, l) => n + l.qty, 0), lineCount: c.lines.length }
  })
}

const FILTERS = [
  { key: 'status', label: 'Status', options: [{ value: 'OPEN', label: 'Open' }, { value: 'EXPIRED', label: 'Expired' }] },
  { key: 'channel', label: 'Channel', options: Object.entries(CHANNEL).map(([value, label]) => ({ value, label })) },
  { key: 'who', label: 'Customer', options: ['Loyalty member', 'Guest or unknown'], get: (c) => (c.guest ? 'Guest or unknown' : 'Loyalty member') },
  { key: 'empty', label: 'Empty carts only', type: 'toggle', get: (c) => c.lineCount === 0 },
]
// 'open' is the queue of the home page (work.js)
const VARIANTS = [
  { id: 'open', name: 'Open', filters: { status: 'OPEN' }, sort: { key: 'total', dir: 'desc' } },
  { id: 'expired', name: 'Expired', filters: { status: 'EXPIRED' } },
  { id: 'guests', name: 'Guest carts', filters: { status: 'OPEN', who: 'Guest or unknown' } },
  { id: 'mobile', name: 'Mobile app', filters: { status: 'OPEN', channel: 'mobile' } },
]
const COLUMNS = [
  { key: 'id', label: 'Cart', mono: true },
  { key: 'customer', label: 'Customer' },
  { key: 'channel', label: 'Channel', render: channelName, sortValue: channelName },
  { key: 'lineCount', label: 'Lines', align: 'end' },
  { key: 'units', label: 'Units', align: 'end' },
  { key: 'total', label: 'Value', align: 'end', nowrap: true, render: (c) => money(c.total) },
  { key: 'status', label: 'Status', render: (c) => <StatusBadge tone={statusOf(c).tone}>{statusOf(c).label}</StatusBadge> },
  { key: 'articles', label: 'Articles', hidden: true, sortable: false, render: (c) => c.lines.map((l) => `${l.qty} x ${l.name}`).join(', ') || '-' },
]

function SystemDown() {
  return (
    <div className="ent-alert ent-alert-error" role="alert">
      <Icon name="warning" />
      <span>The commerce platform is stopped (see Backends in the console). You can look at the carts, but changes are refused until it runs again.</span>
    </div>
  )
}

function useExpire(state, update, user) {
  const run = useRun(state, update, user)
  const confirm = useConfirm()
  return {
    run,
    expire: async (c) => {
      const ok = await confirm({ title: `Expire cart ${c.id}?`, message: `The ${c.units} unit${c.units === 1 ? '' : 's'} (${money(c.total)}) are taken out of the cart of ${c.customer} and it can no longer be checked out. This cannot be undone.`, confirmLabel: 'Expire cart', tone: 'danger' })
      if (ok) run('expire', expireCart, c.id)
    },
  }
}

// ---------- list report ----------

function CartList({ state, update, user, navigate, query }) {
  const { expire } = useExpire(state, update, user)
  const confirm = useConfirm()
  const toast = useToast()
  const rows = rowsOf(state)
  const open = rows.filter((c) => c.status === 'OPEN')

  const expireMany = async (sel) => {
    const list = sel.filter((c) => c.status === 'OPEN')
    if (!may(user, 'expire')) return toast(`Your role (${user.role}) may not ${RULES.expire.text}.`, 'error')
    const ok = await confirm({ title: `Expire ${list.length} cart${list.length === 1 ? '' : 's'}?`, message: `Carts worth ${money(list.reduce((n, c) => n + c.total, 0))} can no longer be checked out. Carts already expired are skipped. This cannot be undone.`, confirmLabel: 'Expire carts', tone: 'danger' })
    if (!ok) return
    let s = state
    const failed = []
    for (const c of list) {
      const r = safe(() => expireCart(s, c.id), { ok: false, message: `${c.id}: failed` })
      if (r.ok) s = r.state
      else failed.push(r.message)
    }
    const n = list.length - failed.length
    if (n) update(() => s)
    toast(failed.length ? `${n} of ${list.length} expired. ${failed[0]}` : `${n} cart${n === 1 ? '' : 's'} expired.`, failed.length ? (n ? 'warning' : 'error') : 'success')
  }

  return (
    <ListReport
      id="carts"
      title="Carts"
      subtitle={`${open.length} open cart${open.length === 1 ? '' : 's'} worth ${money(open.reduce((n, c) => n + c.total, 0))}, from the commerce platform.`}
      rows={rows}
      columns={COLUMNS}
      filters={FILTERS}
      variants={VARIANTS}
      initialVariant={query.get('view') ?? undefined}
      searchPlaceholder="Cart, customer or article"
      searchText={(c) => `${c.id} ${c.customer} ${c.lines.map((l) => `${l.sku} ${l.name}`).join(' ')}`}
      onRowClick={(c) => navigate(c.id)}
      rowActions={(c) => [{ label: 'Open', onClick: () => navigate(c.id) }, may(user, 'expire') && c.status === 'OPEN' && { label: 'Expire cart', tone: 'danger', onClick: () => expire(c) }].filter(Boolean)}
      bulkActions={may(user, 'expire') ? [{ label: 'Expire', tone: 'danger', disabled: (sel) => !sel.some((c) => c.status === 'OPEN'), onClick: expireMany }] : undefined}
      emptyText={rows.length ? 'No carts match the filters. Clear the filters to see all.' : 'No carts. Carts show here once customers add articles in the web shop or the mobile app.'}
      headerContent={!isUp(state, 'commerce') && <SystemDown />}
    />
  )
}

// ---------- object page ----------

function CartPage({ state, update, user, navigate, cartId, openPlatform }) {
  const { run, expire } = useExpire(state, update, user)
  const confirm = useConfirm()
  const toast = useToast()
  const [draft, setDraft] = useState(null) // { sku: qty } while editing
  const c = rowsOf(state).find((x) => x.id === cartId)
  if (!c)
    return (
      <Page title="Cart not found">
        <EmptyState title={`There is no cart ${cartId}`} action={<Button onClick={() => navigate('')}>All carts</Button>} />
      </Page>
    )
  const editable = c.status === 'OPEN' && may(user, 'edit')
  const editing = draft !== null && c.status === 'OPEN'
  const qtyOf = (l) => (editing ? draft[l.sku] : l.qty)
  const valid = (v) => v !== '' && Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 99
  const changes = editing ? c.lines.filter((l) => String(draft[l.sku]) !== String(l.qty)) : []
  const bad = editing && c.lines.some((l) => !valid(draft[l.sku]))
  const draftTotal = editing ? c.lines.reduce((n, l) => n + l.price * (Number(draft[l.sku]) || 0), 0) : c.total

  const removeLine = async (l) => {
    const ok = await confirm({ title: `Remove ${l.name} from cart ${c.id}?`, message: `${l.qty} unit${l.qty === 1 ? '' : 's'} (${money(l.price * l.qty)}) are taken out of the cart of ${c.customer}.`, confirmLabel: 'Remove line', tone: 'danger' })
    if (ok) run('edit', setCartQty, c.id, l.sku, 0)
  }
  const save = async () => {
    if (!may(user, 'edit')) return toast(`Your role (${user.role}) may not ${RULES.edit.text}.`, 'error')
    if (!changes.length) return setDraft(null)
    const removed = changes.filter((l) => Number(draft[l.sku]) === 0)
    if (removed.length) {
      const ok = await confirm({ title: `Remove ${removed.length} line${removed.length === 1 ? '' : 's'}?`, message: `A quantity of 0 takes ${removed.map((l) => l.name).join(', ')} out of the cart.`, confirmLabel: 'Save and remove', tone: 'danger' })
      if (!ok) return
    }
    let s = state
    for (const l of changes) {
      const r = safe(() => setCartQty(s, c.id, l.sku, Number(draft[l.sku])), { ok: false, message: 'The change failed.' })
      if (!r.ok) return toast(r.message, 'error')
      s = r.state
    }
    update(() => s)
    setDraft(null)
    toast(`Cart ${c.id} updated: ${changes.length} line${changes.length === 1 ? '' : 's'} changed.`, 'success')
  }

  const customerLink = c.member && canOpen(user, 'customers') ? <a href={`#${routeOf('customers', c.member.id)}`}>{c.customer}</a> : c.customer

  return (
    <ObjectPage
      title={`Cart ${c.id}`}
      subtitle={`${c.customer}, ${channelName(c).toLowerCase()}`}
      status={[{ label: statusOf(c).label, tone: statusOf(c).tone }, editing && { label: 'Editing', tone: 'accent' }].filter(Boolean)}
      actions={
        <>
          {editable && !editing && (
            <Button variant="primary" onClick={() => setDraft(Object.fromEntries(c.lines.map((l) => [l.sku, String(l.qty)])))}>
              Edit quantities
            </Button>
          )}
          <Menu
            label="More"
            items={[
              may(user, 'expire') && c.status === 'OPEN' && { label: 'Expire cart...', tone: 'danger', onClick: () => expire(c) },
              openPlatform && { label: 'Logs of carts-sys-api', onClick: () => openPlatform({ product: 'Runtime Manager', app: 'carts-sys-api', tab: 'Logs' }) },
              { label: 'Back to all carts', onClick: () => navigate('') },
            ].filter(Boolean)}
          />
        </>
      }
      facts={[
        { label: 'Customer', value: customerLink },
        { label: 'Loyalty', value: c.member ? `${c.member.tier}, ${c.member.id}` : 'Guest or not a member' },
        { label: 'Channel', value: channelName(c) },
        { label: 'Commerce platform', value: isUp(state, 'commerce') ? 'Available' : <StatusBadge tone="danger">Stopped</StatusBadge> },
      ]}
      kpis={[
        { label: 'Value', value: money(draftTotal), hint: editing && changes.length ? `was ${money(c.total)}` : undefined },
        { label: 'Lines', value: c.lineCount },
        { label: 'Units', value: editing ? c.lines.reduce((n, l) => n + (Number(draft[l.sku]) || 0), 0) : c.units },
      ]}
      sections={[
        {
          id: 'lines',
          title: 'Lines',
          count: c.lineCount,
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rowKey="sku"
              rows={c.lines}
              rowActions={editable && !editing ? (l) => [{ label: 'Remove', tone: 'danger', onClick: () => removeLine(l) }] : undefined}
              emptyText={c.status === 'OPEN' ? 'The cart is empty.' : 'The cart is expired and empty.'}
              columns={[
                { key: 'sku', label: 'Article', mono: true },
                { key: 'name', label: 'Name' },
                { key: 'price', label: 'Price', align: 'end', render: (l) => money(l.price) },
                {
                  key: 'qty',
                  label: 'Quantity',
                  align: 'end',
                  render: (l) =>
                    editing ? (
                      <NumberInput className="ent-input-sm" aria-label={`Quantity of ${l.name}`} aria-invalid={!valid(draft[l.sku])} min="0" max="99" step="1" value={draft[l.sku]} onChange={(e) => setDraft((d) => ({ ...d, [l.sku]: e.target.value }))} />
                    ) : (
                      l.qty
                    ),
                },
                { key: 'amount', label: 'Amount', align: 'end', render: (l) => money(l.price * (Number(qtyOf(l)) || 0)), sortValue: (l) => l.price * l.qty },
              ]}
            />
          ),
        },
        {
          id: 'about',
          title: 'About this cart',
          content: (
            <p className="ent-muted">
              {c.status === 'OPEN'
                ? 'The customer has not checked out yet. Prices are the current sale prices of the price book, so a price change shows here at once. Checking out turns the cart into an order.'
                : 'The cart is expired: the customer starts a new cart the next time they shop.'}
            </p>
          ),
        },
      ]}
      footer={
        editing && (
          <>
            {bad && <span className="ent-danger-text">Quantities are whole numbers from 0 to 99.</span>}
            <Button onClick={() => setDraft(null)}>Cancel</Button>
            <Button variant="primary" disabled={bad} onClick={save}>
              Save{changes.length ? ` (${changes.length})` : ''}
            </Button>
          </>
        )
      }
    />
  )
}

export default function CartsModule({ state, update, user, navigate, path, query, openPlatform }) {
  const [id] = path.split('/')
  if (id) return <CartPage state={state} update={update} user={user} navigate={navigate} cartId={decodeURIComponent(id)} openPlatform={openPlatform} />
  return <CartList state={state} update={update} user={user} navigate={navigate} query={query} />
}
