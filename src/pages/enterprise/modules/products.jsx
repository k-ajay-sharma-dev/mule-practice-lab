// Products: the product information (PIM) of every article. A change is kept as a draft until it is published; then
// products-sys-api answers with it, so the web shop and the mobile app show it (src/lab/brightmart-sor.js).
// Routes: '' product list, '<sku>' product data of one article.
import { useState } from 'react'
import { appStatus, isUp, money, PIM_FIELDS, pimRows, priceOf, productView, publishProduct, saveProduct, when } from '../../../lab/brightmart-sor.js'
import { DEPARTMENTS } from '../../../lab/brightmart-shop.js'
import { canOpen } from '../auth.js'
import { routeOf } from '../modules.js'
import { Button, DataTable, EmptyState, FormField, ListReport, ObjectPage, Page, StatusBadge, TextArea, TextInput, Timeline, useConfirm, useToast } from '../ui.jsx'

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

const EDITORS = ['Merchandiser', 'Operations administrator']
const may = (user) => canOpen(user, 'products') && EDITORS.includes(user?.role)
const DENIED = 'Your role cannot change product data.'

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

// name, description and pack size are needed to publish
const REQUIRED = ['name', 'about', 'unit']
const LONG = ['about', 'storage']
const HINTS = { name: 'As customers see it in the shop.', about: 'One or two sentences for the product page.', unit: 'E.g. 1 L carton, 500 g bag.', origin: 'Where it comes from.', storage: 'How to keep it.', allergens: 'Allergens, or None to declare.' }
const CHANNELS = [
  { id: 'web', name: 'Web shop', api: 'web-shop-exp-api' },
  { id: 'mobile', name: 'Mobile app', api: 'mobile-app-exp-api' },
]
const filled = (data, key) => Boolean(String(data?.[key] ?? '').trim())
const completenessTone = (n) => (n >= 100 ? 'success' : n >= 67 ? 'warning' : 'danger')
const stateOf = (r) => (r.draft ? 'Draft' : 'Published')

// ---------- list report ----------

const FILTERS = [
  { key: 'department', label: 'Department', options: DEPARTMENTS.map((d) => d.name) },
  { key: 'state', label: 'Status', options: ['Draft', 'Published'], get: stateOf },
  { key: 'incomplete', label: 'Incomplete only', type: 'toggle', get: (r) => r.completeness < 100 },
]
const VARIANTS = [
  { id: 'drafts', name: 'Drafts not published', filters: { state: 'Draft' } },
  { id: 'published', name: 'Published', filters: { state: 'Published' } },
  { id: 'incomplete', name: 'Incomplete product data', filters: { incomplete: true }, sort: { key: 'completeness', dir: 'asc' } },
]

function ProductList({ state, user, navigate, query, run }) {
  const confirm = useConfirm()
  const rows = pimRows(state).map((r) => ({ ...r, name: r.data.name, unit: r.data.unit, state: stateOf(r), price: priceOf(state, r.sku).sale, missing: PIM_FIELDS.filter(([key]) => !filled(r.data, key)).map(([, label]) => label) }))
  const publish = async (list) => {
    if (!may(user)) return run(() => ({ ok: false, message: DENIED }))
    const drafts = list.filter((r) => r.draft)
    if (!drafts.length) return run(() => ({ ok: false, message: 'None of the selected articles has a draft.' }))
    if (await confirm({ title: `Publish ${drafts.length} draft${drafts.length === 1 ? '' : 's'}?`, message: 'The web shop and the mobile app show the new product data at once.', confirmLabel: 'Publish' })) for (const r of drafts) run(publishProduct, r.sku)
  }
  return (
    <ListReport
      id="products"
      title="Products"
      subtitle="Product information of every article. Changes are drafts until they are published to the channels."
      rows={rows}
      rowKey="sku"
      filters={FILTERS}
      variants={VARIANTS}
      initialVariant={query.get('view') ?? undefined}
      searchPlaceholder="Article number or name"
      searchText={(r) => `${r.sku} ${r.name} ${r.department}`}
      onRowClick={(r) => navigate(r.sku)}
      rowActions={(r) => [{ label: may(user) ? 'Edit' : 'Open', onClick: () => navigate(r.sku) }, ...(r.draft && may(user) ? [{ label: 'Publish', onClick: () => publish([r]) }] : [])]}
      bulkActions={may(user) ? [{ label: 'Publish drafts', onClick: publish, disabled: (list) => !list.some((r) => r.draft) }] : undefined}
      emptyText="No articles match the filters. Clear the filters to see all."
      columns={[
        { key: 'sku', label: 'Article', mono: true },
        { key: 'name', label: 'Name' },
        { key: 'department', label: 'Department' },
        { key: 'unit', label: 'Pack size', hidden: true },
        { key: 'price', label: 'Selling price', align: 'end', hidden: true, render: (r) => money(r.price) },
        { key: 'completeness', label: 'Completeness', align: 'end', render: (r) => <StatusBadge tone={completenessTone(r.completeness)}>{`${r.completeness}%`}</StatusBadge> },
        { key: 'missing', label: 'Missing', sortValue: (r) => r.missing.length, render: (r) => (r.missing.length ? r.missing.join(', ') : '-') },
        { key: 'state', label: 'Status', render: (r) => <StatusBadge tone={r.draft ? 'accent' : 'success'}>{r.state}</StatusBadge> },
        { key: 'changed', label: 'Last change', nowrap: true, sortValue: (r) => r.changed ?? -1, render: (r) => when(r.changed) },
      ]}
    />
  )
}

// ---------- object page ----------

const valuesOf = (data) => Object.fromEntries(PIM_FIELDS.map(([key]) => [key, String(data?.[key] ?? '')]))

function ProductPage({ state, user, sku, navigate, run }) {
  const confirm = useConfirm()
  const row = pimRows(state).find((r) => r.sku === sku)
  const [values, setValues] = useState(() => valuesOf(row?.data))
  if (!row)
    return (
      <Page title="Article not found">
        <EmptyState title={`There is no article ${sku}`} action={<Button onClick={() => navigate('')}>All products</Button>} />
      </Page>
    )
  const editable = may(user)
  const live = productView(state, sku)
  const saved = valuesOf(row.data)
  const dirty = PIM_FIELDS.some(([key]) => values[key].trim() !== saved[key].trim())
  const filledNow = PIM_FIELDS.filter(([key]) => filled(values, key)).length
  const completeness = Math.round((filledNow / PIM_FIELDS.length) * 100)
  const missingRequired = REQUIRED.filter((key) => !filled(values, key))
  const changedFields = PIM_FIELDS.filter(([key]) => String(row.data[key] ?? '') !== String(live?.[key] ?? ''))
  const price = priceOf(state, sku)
  const up = isUp(state, 'pim')
  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }))

  const saveDraft = () => {
    if (!editable) return run(() => ({ ok: false, message: DENIED }))
    return run(saveProduct, sku, values)
  }
  const publish = async () => {
    if (!editable) return run(() => ({ ok: false, message: DENIED }))
    if (missingRequired.length) return run(() => ({ ok: false, message: 'Name, description and pack size are needed before publishing.' }))
    const fields = dirty ? PIM_FIELDS.filter(([key]) => values[key].trim() !== String(live?.[key] ?? '')).map(([, l]) => l) : changedFields.map(([, l]) => l)
    const ok = await confirm({ title: `Publish ${row.data.name}?`, message: `${fields.length ? `Changed: ${fields.join(', ')}. ` : ''}The web shop and the mobile app show the new product data at once.`, confirmLabel: 'Publish' })
    if (!ok) return
    if (dirty) {
      const r = run(saveProduct, sku, values)
      if (!r?.ok) return
    }
    run(publishProduct, sku)
  }
  const discard = () => setValues(saved)

  const timeline = [
    ...(row.changed ? [{ id: 'pim', kind: 'event', title: row.draft ? 'Draft saved' : 'Published', text: row.draft ? `Changed: ${changedFields.map(([, l]) => l).join(', ') || 'nothing'}` : 'The channels show this version.', author: 'Product information', when: when(row.changed), t: row.changed }] : []),
    ...eventsOf(state, { sku }).map((e, i) => ({ id: `e-${i}`, kind: 'event', title: e.title ?? e.text ?? e.what ?? 'Event', text: e.title ? (e.text ?? e.detail) : e.detail, author: e.system ?? e.app ?? e.from, when: e.when ?? (e.t ? when(e.t) : undefined), t: e.t ?? -1 })),
  ].sort((a, b) => b.t - a.t)

  return (
    <ObjectPage
      title={row.data.name}
      subtitle={`${sku}, ${row.department}`}
      status={[{ label: stateOf(row), tone: row.draft ? 'accent' : 'success' }, { label: `${row.completeness}% complete`, tone: completenessTone(row.completeness) }, ...(!up ? [{ label: 'Product information stopped', tone: 'danger' }] : [])]}
      actions={
        <>
          {editable && row.draft && !dirty && (
            <Button variant="primary" onClick={publish}>
              Publish
            </Button>
          )}
          {canOpen(user, 'pricing') && <Button onClick={() => navigate(routeOf('pricing', sku))}>Price</Button>}
          {canOpen(user, 'inventory') && <Button onClick={() => navigate(routeOf('inventory', sku))}>Stock</Button>}
          <Button variant="ghost" onClick={() => navigate('')}>
            All products
          </Button>
        </>
      }
      facts={[
        { label: 'Article', value: <span className="ent-mono">{sku}</span> },
        { label: 'Department', value: row.department },
        { label: 'Selling price', value: price.sale < price.list ? `${money(price.sale)} (list ${money(price.list)})` : money(price.sale) },
        { label: 'Last change', value: when(row.changed) },
      ]}
      kpis={[
        { label: 'Completeness', value: completeness, unit: '%', tone: completenessTone(completeness), hint: `${filledNow} of ${PIM_FIELDS.length} fields${dirty ? ', with your changes' : ''}` },
        { label: 'Unpublished fields', value: changedFields.length, tone: changedFields.length ? 'warning' : 'neutral' },
        { label: 'Channels', value: CHANNELS.length, hint: row.draft ? 'Show the published version' : 'Up to date' },
      ]}
      sections={[
        {
          id: 'data',
          title: 'Product data',
          content: (
            <div>
              <p className="ent-muted">{editable ? 'Save a draft to keep your changes. The channels show them once published.' : 'Read only: your role cannot change product data.'}</p>
              {PIM_FIELDS.map(([key, label]) => {
                const published = String(live?.[key] ?? '')
                const differs = values[key].trim() !== published
                const Input = LONG.includes(key) ? TextArea : TextInput
                return (
                  <FormField key={key} label={label} required={REQUIRED.includes(key)} hint={differs ? `Published: ${published || '(empty)'}` : HINTS[key]} error={REQUIRED.includes(key) && !filled(values, key) ? 'Needed before publishing.' : null}>
                    <Input value={values[key]} onChange={set(key)} readOnly={!editable} rows={LONG.includes(key) ? 3 : undefined} maxLength={key === 'about' ? 400 : 120} />
                  </FormField>
                )
              })}
            </div>
          ),
        },
        {
          id: 'completeness',
          title: 'Completeness',
          count: PIM_FIELDS.length - filledNow || undefined,
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rowKey="key"
              rows={PIM_FIELDS.map(([key, label]) => ({ key, label, ok: filled(values, key), required: REQUIRED.includes(key) }))}
              columns={[
                { key: 'label', label: 'Field' },
                { key: 'required', label: 'Needed to publish', render: (f) => (f.required ? 'Yes' : 'No') },
                { key: 'ok', label: 'Status', render: (f) => <StatusBadge tone={f.ok ? 'success' : f.required ? 'danger' : 'warning'}>{f.ok ? 'Filled' : 'Missing'}</StatusBadge> },
              ]}
            />
          ),
        },
        {
          id: 'channels',
          title: 'Channels',
          count: CHANNELS.length,
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rows={CHANNELS.map((c) => ({ ...c, shows: live?.name ?? '-', apiStatus: appStatus(state, 'pim') }))}
              columns={[
                { key: 'name', label: 'Channel' },
                { key: 'shows', label: 'Shows' },
                { key: 'api', label: 'Reads through', mono: true, render: (c) => `${c.api}, products-sys-api` },
                { key: 'apiStatus', label: 'products-sys-api', render: (c) => <StatusBadge>{c.apiStatus}</StatusBadge> },
                { key: 'sync', label: 'Version', sortable: false, render: () => (row.draft ? <StatusBadge tone="accent">Draft not published</StatusBadge> : <StatusBadge tone="success">Up to date</StatusBadge>) },
              ]}
            />
          ),
        },
        {
          id: 'activity',
          title: 'Activity',
          count: timeline.length,
          content: <Timeline items={timeline} emptyText="The product data was never changed here. It is the catalogue version." />,
        },
      ]}
      footer={
        editable &&
        dirty && (
          <>
            <Button onClick={discard}>Discard</Button>
            <Button onClick={saveDraft}>Save draft</Button>
            <Button variant="primary" disabled={missingRequired.length > 0} onClick={publish}>
              Save and publish
            </Button>
          </>
        )
      }
    />
  )
}

export default function ProductsModule({ state, update, act, user, navigate, path, query }) {
  const run = useRun(act, update)
  const sku = decodeURIComponent(path.split('/')[0] ?? '')
  if (sku) return <ProductPage key={sku} state={state} user={user} sku={sku} navigate={navigate} run={run} />
  return <ProductList state={state} user={user} navigate={navigate} query={query} run={run} />
}
