// Pricing: the price book and the promotions of the price and promotion engine (src/lab/brightmart-sor.js). A new price
// or promotion is what the web shop and the mobile app charge straight away, and it is logged by prices-sys-api and
// promotions-sys-api.
// Routes: '' price book, 'planned' changes with a later effective date (src/lab/brightmart-pricing.js), 'promotions'
// promotions, 'changes' log of price changes, '<sku>' price of one article.
import { useState } from 'react'
import { isUp, money, priceHistory, productsView, promotions, savePromo, setPrice, togglePromo, when } from '../../../lab/brightmart-sor.js'
import { DEPARTMENTS, departmentOf, productOf } from '../../../lab/brightmart-shop.js'
import { cancelPlan, planPrice, pricePlans, today } from '../../../lab/brightmart-pricing.js'
import { canOpen } from '../auth.js'
import { routeOf } from '../modules.js'
import { Button, DataTable, Dialog, EmptyState, FormField, ListReport, NumberInput, ObjectPage, Page, Select, StatusBadge, Tabs, TextInput, Timeline, useConfirm, useToast } from '../ui.jsx'

const EVENTS = Object.values(import.meta.glob('../../../lab/brightmart-events.js', { eager: true }))[0] ?? null
function eventsOf(state, key) {
  try {
    const list = EVENTS?.eventsFor?.(state, key)
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

// ---------- who may do what ----------

const PRICING = ['Merchandiser', 'Operations administrator']
const may = (user) => canOpen(user, 'pricing') && PRICING.includes(user?.role)
const DENIED = 'Your role cannot change prices or promotions.'

function useRun(act, update) {
  const toast = useToast()
  return (fn, ...args) => {
    if (act) return act(fn, ...args)
    let result = null
    update((s) => {
      result = fn(s, ...args)
      return result?.ok ? result.state : s
    })
    if (result?.message) toast(result.message, result.ok ? 'success' : 'error')
    return result
  }
}

const cents = (n) => Math.round(Number(n) * 100) / 100
const pct = (n) => `${Math.round(n * 100)}%`
const markdownOf = (list, sale) => (list > 0 ? Math.max(0, (list - sale) / list) : 0)
// a plain hint on the price: the engine keeps no purchase cost, so the hint is about the markdown and the catalogue price
function hintOf(r) {
  if (r.markdown >= 0.3) return { tone: 'danger', text: `Deep markdown ${pct(r.markdown)}: check the margin with buying` }
  if (r.markdown > 0) return { tone: 'warning', text: `On sale, ${pct(r.markdown)} below list` }
  if (r.vsBase < -0.15) return { tone: 'warning', text: `List price ${pct(-r.vsBase)} below the catalogue price` }
  return { tone: 'success', text: 'Regular price' }
}

const TABS = [
  { id: '', label: 'Price book' },
  { id: 'planned', label: 'Planned changes' },
  { id: 'promotions', label: 'Promotions' },
  { id: 'changes', label: 'Price changes' },
]
function PricingTabs({ value, navigate, counts }) {
  return <Tabs label="Pricing" value={value} onChange={(id) => navigate(id)} tabs={TABS.map((t) => ({ ...t, id: t.id || 'book', count: counts[t.id || 'book'] }))} />
}
const tabId = (id) => (id === 'book' ? '' : id)

// ---------- price book ----------

function priceRows(state) {
  const changes = priceHistory(state)
  return productsView(state).map((p) => {
    const base = productOf(p.sku)?.price ?? p.price
    const markdown = markdownOf(p.listPrice, p.price)
    const row = { sku: p.sku, name: p.name, department: p.category, unit: p.unit, list: p.listPrice, sale: p.price, base, markdown, vsBase: base ? (p.listPrice - base) / base : 0, changes: changes.filter((c) => c.sku === p.sku).length, last: changes.find((c) => c.sku === p.sku)?.t ?? null }
    return { ...row, hint: hintOf(row) }
  })
}

const BOOK_FILTERS = [
  { key: 'department', label: 'Department', options: DEPARTMENTS.map((d) => d.name) },
  { key: 'pricing', label: 'Price', options: ['On sale', 'Regular price'], get: (r) => (r.sale < r.list ? 'On sale' : 'Regular price') },
  { key: 'changed', label: 'Changed from the catalogue', type: 'toggle', get: (r) => r.list !== r.base || r.sale !== r.base },
]
const BOOK_VARIANTS = [
  { id: 'on-sale', name: 'On sale', filters: { pricing: 'On sale' }, sort: { key: 'markdown', dir: 'desc' } },
  { id: 'changed', name: 'Changed prices', filters: { changed: true } },
]

function PriceBook({ state, user, navigate, query, counts, run }) {
  const confirm = useConfirm()
  const rows = priceRows(state)
  const endSale = async (list) => {
    if (!may(user)) return run(() => ({ ok: false, message: DENIED }))
    const onSale = list.filter((r) => r.sale < r.list)
    if (!onSale.length) return run(() => ({ ok: false, message: 'None of the selected articles is on sale.' }))
    if (await confirm({ title: `End the sale of ${onSale.length} article${onSale.length === 1 ? '' : 's'}?`, message: 'The selling price goes back to the list price in the web shop and the mobile app at once.', confirmLabel: 'End sale', tone: 'danger' })) for (const r of onSale) run(setPrice, r.sku, r.list, r.list)
  }
  return (
    <ListReport
      id="pricing-book"
      title="Pricing"
      subtitle="List and selling prices of every article. The web shop and the mobile app charge the selling price."
      headerContent={<PricingTabs value="book" navigate={(id) => navigate(tabId(id))} counts={counts} />}
      rows={rows}
      rowKey="sku"
      filters={BOOK_FILTERS}
      variants={BOOK_VARIANTS}
      initialVariant={query.get('view') ?? undefined}
      searchPlaceholder="Article number or name"
      searchText={(r) => `${r.sku} ${r.name} ${r.department}`}
      onRowClick={(r) => navigate(r.sku)}
      rowActions={(r) => [{ label: may(user) ? 'Change price' : 'Open', onClick: () => navigate(r.sku) }]}
      bulkActions={may(user) ? [{ label: 'End sale', tone: 'danger', onClick: endSale, disabled: (list) => !list.some((r) => r.sale < r.list) }] : undefined}
      emptyText="No articles match the filters. Clear the filters to see all."
      columns={[
        { key: 'sku', label: 'Article', mono: true },
        { key: 'name', label: 'Name' },
        { key: 'department', label: 'Department' },
        { key: 'unit', label: 'Pack size', hidden: true },
        { key: 'base', label: 'Catalogue price', align: 'end', hidden: true, render: (r) => money(r.base) },
        { key: 'list', label: 'List price', align: 'end', render: (r) => money(r.list) },
        { key: 'sale', label: 'Selling price', align: 'end', render: (r) => money(r.sale) },
        { key: 'markdown', label: 'Markdown', align: 'end', render: (r) => (r.markdown ? pct(r.markdown) : '-') },
        { key: 'hint', label: 'Margin hint', sortValue: (r) => r.markdown, render: (r) => <StatusBadge tone={r.hint.tone}>{r.hint.text}</StatusBadge> },
        { key: 'changes', label: 'Changes', align: 'end', hidden: true },
        { key: 'last', label: 'Last change', nowrap: true, sortValue: (r) => r.last ?? -1, render: (r) => when(r.last) },
      ]}
    />
  )
}

// ---------- promotions ----------

const deptNames = (ids) =>
  ids
    ? ids
        .split(',')
        .map((id) => departmentOf(id)?.name ?? id)
        .join(', ')
    : 'Whole basket'
const PROMO_FILTERS = [
  { key: 'state', label: 'Status', options: ['Active', 'Ended'], get: (p) => (p.active !== false ? 'Active' : 'Ended') },
  { key: 'kind', label: 'Discount', options: [{ value: 'percent', label: 'Percent off' }, { value: 'amount', label: 'Amount off' }] },
]
const PROMO_VARIANTS = [
  { id: 'active', name: 'Active', filters: { state: 'Active' } },
  { id: 'ended', name: 'Ended', filters: { state: 'Ended' } },
]
const EMPTY_PROMO = { code: '', kind: 'percent', value: '10', min: '0', department: '' }

function PromoDialog({ onClose, onSave }) {
  const [v, setV] = useState(EMPTY_PROMO)
  const set = (key) => (e) => setV((x) => ({ ...x, [key]: e.target.value }))
  const code = v.code.trim().toUpperCase()
  const value = Number(v.value)
  const errors = {
    code: code && !/^[A-Z0-9]{3,16}$/.test(code) ? 'A code has 3 to 16 letters or digits.' : null,
    value: v.value !== '' && !(value > 0 && (v.kind !== 'percent' || value <= 90)) ? 'Enter a discount above 0 (at most 90 percent).' : null,
  }
  const ready = code && v.value !== '' && !errors.code && !errors.value
  return (
    <Dialog
      open
      title="New promotion"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="pricing-promo" disabled={!ready}>
            Create and activate
          </Button>
        </>
      }
    >
      <form
        id="pricing-promo"
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) onSave({ code, kind: v.kind, value, min: Number(v.min) || 0, department: v.department })
        }}
      >
        <FormField label="Code" required error={errors.code} hint="What the customer enters at checkout, e.g. SPRING15.">
          <TextInput value={v.code} maxLength={16} onChange={set('code')} autoFocus />
        </FormField>
        <FormField label="Discount type" required>
          <Select value={v.kind} onChange={set('kind')} options={[{ value: 'percent', label: 'Percent off' }, { value: 'amount', label: 'Amount off (EUR)' }]} />
        </FormField>
        <FormField label={v.kind === 'percent' ? 'Percent off' : 'Amount off (EUR)'} required error={errors.value}>
          <NumberInput min="0.01" step={v.kind === 'percent' ? '1' : '0.01'} value={v.value} onChange={set('value')} />
        </FormField>
        <FormField label="Minimum basket (EUR)" hint="0 for any basket.">
          <NumberInput min="0" step="0.01" value={v.min} onChange={set('min')} />
        </FormField>
        <FormField label="Applies to">
          <Select value={v.department} onChange={set('department')} options={[{ value: '', label: 'Whole basket' }, ...DEPARTMENTS.map((d) => ({ value: d.id, label: d.name }))]} />
        </FormField>
      </form>
    </Dialog>
  )
}

function Promotions({ state, user, navigate, query, counts, run }) {
  const confirm = useConfirm()
  const [creating, setCreating] = useState(false)
  const rows = promotions(state).map((p) => ({ ...p, applies: deptNames(p.department), status: p.active !== false ? 'Active' : 'Ended' }))
  const toggle = async (p) => {
    if (!may(user)) return run(() => ({ ok: false, message: DENIED }))
    const ending = p.active !== false
    const ok = await confirm(
      ending
        ? { title: `End promotion ${p.code}?`, message: 'Customers can no longer use the code in the web shop or the mobile app. Orders already placed keep their discount.', confirmLabel: 'End promotion', tone: 'danger' }
        : { title: `Activate promotion ${p.code}?`, message: `Customers can use ${p.code} at checkout again: ${p.text}.`, confirmLabel: 'Activate' },
    )
    if (ok) run(togglePromo, p.code)
  }
  const create = async (promo) => {
    if (!may(user)) return run(() => ({ ok: false, message: DENIED }))
    const r = run(savePromo, promo)
    if (r?.ok) setCreating(false)
  }
  const view = query.get('view')
  return (
    <>
      <ListReport
        id="pricing-promotions"
        title="Pricing"
        subtitle="Promotion codes customers enter at checkout. A new or ended promotion counts at once in every channel."
        headerContent={<PricingTabs value="promotions" navigate={(id) => navigate(tabId(id))} counts={counts} />}
        actions={
          may(user) && (
            <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
              New promotion
            </Button>
          )
        }
        rows={rows}
        rowKey="code"
        filters={PROMO_FILTERS}
        variants={PROMO_VARIANTS}
        initialVariant={view === 'active' || view === 'ended' ? view : undefined}
        searchPlaceholder="Code or description"
        searchText={(p) => `${p.code} ${p.text} ${p.applies}`}
        rowActions={(p) => (may(user) ? [p.active !== false ? { label: 'End', tone: 'danger', onClick: () => toggle(p) } : { label: 'Activate', onClick: () => toggle(p) }] : [])}
        emptyText={rows.length ? 'No promotions match the filters.' : 'No promotions yet. Create one with New promotion.'}
        columns={[
          { key: 'code', label: 'Code', mono: true },
          { key: 'text', label: 'Description' },
          { key: 'kind', label: 'Discount', render: (p) => (p.kind === 'percent' ? `${p.value}% off` : `${money(p.value)} off`), sortValue: (p) => p.value },
          { key: 'min', label: 'Minimum basket', align: 'end', render: (p) => (p.min ? money(p.min) : '-') },
          { key: 'applies', label: 'Applies to' },
          { key: 'status', label: 'Status', render: (p) => <StatusBadge tone={p.status === 'Active' ? 'success' : 'neutral'}>{p.status}</StatusBadge> },
        ]}
      />
      {creating && <PromoDialog onClose={() => setCreating(false)} onSave={create} />}
    </>
  )
}

// ---------- the log of price changes ----------

function Changes({ state, navigate, counts }) {
  const rows = priceHistory(state).map((c, i) => ({ ...c, key: `${c.t}-${i}`, name: productOf(c.sku)?.name ?? c.sku, delta: cents(c.to - c.from) }))
  return (
    <Page title="Pricing" subtitle="Every change of a selling price, newest first. The engine keeps the last 30.">
      <PricingTabs value="changes" navigate={(id) => navigate(tabId(id))} counts={counts} />
      <DataTable
        title="Price changes"
        rows={rows}
        rowKey="key"
        onRowClick={(c) => navigate(c.sku)}
        emptyText="No price was changed yet."
        columns={[
          { key: 't', label: 'When', nowrap: true, render: (c) => when(c.t) },
          { key: 'sku', label: 'Article', mono: true },
          { key: 'name', label: 'Name' },
          { key: 'from', label: 'Old selling price', align: 'end', render: (c) => money(c.from) },
          { key: 'to', label: 'New selling price', align: 'end', render: (c) => money(c.to) },
          { key: 'delta', label: 'Change', align: 'end', render: (c) => <StatusBadge tone={c.delta < 0 ? 'warning' : c.delta > 0 ? 'info' : 'neutral'}>{`${c.delta > 0 ? '+' : ''}${c.delta.toFixed(2)}`}</StatusBadge> },
        ]}
      />
    </Page>
  )
}

// ---------- changes planned for a date ----------

const PLAN_TONE = { PLANNED: 'info', PUBLISHED: 'success', CANCELLED: 'neutral', FAILED: 'danger' }

function Planned({ state, user, navigate, counts, run }) {
  const rows = pricePlans(state).map((p) => ({ ...p, name: productOf(p.sku)?.name ?? p.sku }))
  return (
    <Page title="Pricing" subtitle="Held in SAP. prices-sys-api publishes each change on its effective date to every channel and the stores.">
      <PricingTabs value="planned" navigate={(id) => navigate(tabId(id))} counts={counts} />
      <DataTable
        title="Planned price changes"
        rows={rows}
        rowKey="id"
        onRowClick={(p) => navigate(p.sku)}
        rowActions={(p) => (p.status === 'PLANNED' && may(user) ? [{ label: 'Cancel', tone: 'danger', onClick: () => run(cancelPlan, p.id, user.name) }] : [])}
        emptyText="Nothing is planned. Open an article, enter the new price and an effective date."
        columns={[
          { key: 'id', label: 'Plan', mono: true },
          { key: 'date', label: 'Effective date', nowrap: true },
          { key: 'sku', label: 'Article', mono: true },
          { key: 'name', label: 'Name' },
          { key: 'list', label: 'List price', align: 'end', render: (p) => money(p.list) },
          { key: 'sale', label: 'Selling price', align: 'end', render: (p) => money(p.sale) },
          { key: 'by', label: 'Planned by' },
          { key: 'status', label: 'Status', render: (p) => <StatusBadge tone={PLAN_TONE[p.status]}>{p.status === 'PLANNED' && p.noted ? `Waiting: ${p.noted}` : p.status.charAt(0) + p.status.slice(1).toLowerCase()}</StatusBadge> },
          { key: 'cid', label: 'Correlation ID', mono: true, hidden: true },
        ]}
      />
    </Page>
  )
}

// ---------- the price of one article ----------

function PricePage({ state, user, sku, navigate, run }) {
  const confirm = useConfirm()
  const row = priceRows(state).find((r) => r.sku === sku)
  const [list, setList] = useState(() => String(row?.list ?? ''))
  const [sale, setSale] = useState(() => String(row?.sale ?? ''))
  const [date, setDate] = useState('')
  if (!row)
    return (
      <Page title="Article not found">
        <EmptyState title={`There is no article ${sku}`} action={<Button onClick={() => navigate('')}>Price book</Button>} />
      </Page>
    )
  const product = productOf(sku)
  const editable = may(user)
  const nList = cents(list)
  const nSale = cents(sale)
  const dirty = nList !== row.list || nSale !== row.sale
  const error = !(nList > 0 && nSale > 0) ? 'Both prices must be above 0.' : nSale > nList ? 'The selling price cannot be above the list price.' : null
  const preview = markdownOf(nList, nSale)
  const history = priceHistory(state).filter((c) => c.sku === sku)
  const promos = promotions(state).filter((p) => p.active !== false && (!p.department || p.department.split(',').includes(product?.department)))
  const timeline = [
    ...history.map((c, i) => ({ id: `c-${i}`, kind: 'event', title: `Selling price ${money(c.from)} to ${money(c.to)}`, author: 'Price engine', when: when(c.t), t: c.t, tone: c.to < c.from ? 'warning' : undefined })),
    ...eventsOf(state, { sku }).map((e, i) => ({ id: `e-${i}`, kind: 'event', title: e.title ?? e.text ?? e.what ?? 'Event', text: e.title ? (e.text ?? e.detail) : e.detail, author: e.system ?? e.app ?? e.from, when: e.when ?? (e.t ? when(e.t) : undefined), t: e.t ?? -1 })),
  ].sort((a, b) => b.t - a.t)

  const save = async () => {
    if (!editable) return run(() => ({ ok: false, message: DENIED }))
    if (error || !dirty) return
    if (date) {
      if (run(planPrice, { sku, list: nList, sale: nSale, date, by: user.name })?.ok) {
        reset()
        navigate('planned')
      }
      return
    }
    const down = nSale < row.sale
    const ok = await confirm({
      title: `Change the price of ${row.name}?`,
      message: `List ${money(row.list)} to ${money(nList)}, selling ${money(row.sale)} to ${money(nSale)}. The web shop and the mobile app charge the new price from the next basket${preview >= 0.3 ? `. This is a markdown of ${pct(preview)}: check the margin first` : ''}.`,
      confirmLabel: 'Change price',
      tone: down && preview >= 0.3 ? 'danger' : undefined,
    })
    if (ok) run(setPrice, sku, nList, nSale)
  }
  const reset = () => {
    setList(String(row.list))
    setSale(String(row.sale))
    setDate('')
  }

  return (
    <ObjectPage
      title={row.name}
      subtitle={`${row.sku}, ${row.department}, ${row.unit}`}
      status={[{ label: row.sale < row.list ? 'On sale' : 'Regular price', tone: row.sale < row.list ? 'warning' : 'success' }, ...(!isUp(state, 'pricing') ? [{ label: 'Price engine stopped', tone: 'danger' }] : [])]}
      actions={
        <>
          {canOpen(user, 'products') && <Button onClick={() => navigate(routeOf('products', sku))}>Product data</Button>}
          <Button variant="ghost" onClick={() => navigate('')}>
            Price book
          </Button>
        </>
      }
      facts={[
        { label: 'Article', value: <span className="ent-mono">{row.sku}</span> },
        { label: 'Department', value: row.department },
        { label: 'Catalogue price', value: money(row.base) },
        { label: 'Last change', value: when(row.last) },
      ]}
      kpis={[
        { label: 'List price', value: money(row.list) },
        { label: 'Selling price', value: money(row.sale), tone: row.sale < row.list ? 'warning' : 'neutral' },
        { label: 'Markdown', value: row.markdown ? pct(row.markdown) : '0%', tone: row.hint.tone === 'danger' ? 'danger' : 'neutral', hint: row.hint.text },
        { label: 'Price changes', value: history.length },
      ]}
      sections={[
        {
          id: 'price',
          title: 'Price',
          content: editable ? (
            <div>
              <FormField label="List price (EUR)" required hint="The reference price, shown crossed out when the article is on sale.">
                <NumberInput min="0.01" step="0.01" value={list} onChange={(e) => setList(e.target.value)} />
              </FormField>
              <FormField label="Selling price (EUR)" required error={dirty ? error : null} hint={dirty && !error ? `Markdown after the change: ${pct(preview)}. ${hintOf({ markdown: preview, vsBase: row.base ? (nList - row.base) / row.base : 0 }).text}.` : 'What the customer pays.'}>
                <NumberInput min="0.01" step="0.01" value={sale} onChange={(e) => setSale(e.target.value)} />
              </FormField>
              <FormField label="Effective date" hint="Leave empty to change the price now. With a date, SAP holds the change and it is published on that day.">
                <TextInput type="date" min={today(state)} value={date} onChange={(e) => setDate(e.target.value)} />
              </FormField>
            </div>
          ) : (
            <EmptyState icon="lock" title="Read only" text={DENIED} />
          ),
        },
        {
          id: 'promotions',
          title: 'Promotions that apply',
          count: promos.length,
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rowKey="code"
              rows={promos}
              emptyText="No active promotion applies to this article."
              columns={[
                { key: 'code', label: 'Code', mono: true },
                { key: 'text', label: 'Description' },
                { key: 'min', label: 'Minimum basket', align: 'end', render: (p) => (p.min ? money(p.min) : '-') },
              ]}
            />
          ),
        },
        {
          id: 'history',
          title: 'Price history',
          count: timeline.length,
          content: <Timeline items={timeline} emptyText="The price was never changed. It is the catalogue price." />,
        },
      ]}
      footer={
        editable &&
        dirty && (
          <>
            <Button onClick={reset}>Discard</Button>
            <Button variant="primary" disabled={Boolean(error)} onClick={save}>
              {date ? 'Plan price change' : 'Save price'}
            </Button>
          </>
        )
      }
    />
  )
}

export default function PricingModule({ state, update, act, user, navigate, path, query }) {
  const run = useRun(act, update)
  const first = decodeURIComponent(path.split('/')[0] ?? '')
  const view = query.get('view')
  const counts = { planned: pricePlans(state).filter((p) => p.status === 'PLANNED').length || undefined, promotions: promotions(state).filter((p) => p.active !== false).length || undefined, changes: priceHistory(state).length || undefined }
  if (first === 'promotions' || (!first && (view === 'active' || view === 'ended'))) return <Promotions state={state} user={user} navigate={navigate} query={query} counts={counts} run={run} />
  if (first === 'planned') return <Planned state={state} user={user} navigate={navigate} counts={counts} run={run} />
  if (first === 'changes') return <Changes state={state} navigate={navigate} counts={counts} />
  if (first) return <PricePage key={first} state={state} user={user} sku={first} navigate={navigate} run={run} />
  return <PriceBook state={state} user={user} navigate={navigate} query={query} counts={counts} run={run} />
}
