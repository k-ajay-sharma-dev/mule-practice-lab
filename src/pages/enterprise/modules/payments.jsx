// Payments: the authorisations, captures, voids and refunds of the payment provider, read from and changed through the
// payment system of record (src/lab/brightmart-sor.js), so a capture or a refund shows in the order, the web shop and the
// logs of payments-sys-api. Declined attempts are read from the log of payments-sys-api: the provider keeps no payment
// for a declined card.
// Routes: '' list report, 'settings' provider test mode (administrator), 'settlement' the daily settlement of Finance
// (settlement.jsx), '<payment id>' object page.
import { useState } from 'react'
import { addNote, appStatus, capture, DECLINE_MODES, declineMode, isUp, money, omsOrders, payments, refund, setDeclineMode, statusLabel, voidPayment, when } from '../../../lab/brightmart-sor.js'
import { SHOP_ENV } from '../../../lab/brightmart-shop.js'
import { appNamed } from '../../../lab/platform.js'
import { canOpen } from '../auth.js'
import { routeOf } from '../modules.js'
import { Button, DataTable, Dialog, EmptyState, FormField, Kpi, KpiGroup, ListReport, NumberInput, ObjectPage, Page, Section, Select, StatusBadge, statusTone, TextArea, Timeline, useConfirm, useToast } from '../ui.jsx'
import Settlement, { maySettle } from './settlement.jsx'

// the event trail of another module, when it is there: a missing file or export must not break this page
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

const FINANCE = ['Finance analyst', 'Operations administrator']
const MAY = {
  capture: FINANCE,
  void: FINANCE,
  refund: ['Customer service agent', ...FINANCE],
  note: ['Customer service agent', ...FINANCE],
  settings: ['Operations administrator'],
}
const may = (user, what) => canOpen(user, 'payments') && (MAY[what] ?? []).includes(user?.role)
const DENIED = {
  capture: 'Only finance can capture a payment.',
  void: 'Only finance can void an authorisation.',
  refund: 'Your role cannot refund payments.',
  note: 'Your role cannot add notes.',
  settings: 'Only an operations administrator can change the provider test mode.',
}

const REFUND_REASONS = ['Goodwill', 'Damaged item', 'Missing item', 'Late delivery', 'Price adjustment', 'Wrong item', 'Other']
const cents = (n) => Math.round(Number(n) * 100) / 100
const left = (p) => cents(p.captured - p.refunded - (p.pending ?? 0))
const STAGE = { AUTHORISED: 'Authorised', CAPTURED: 'Captured', 'PARTLY CAPTURED': 'Captured', REFUNDED: 'Refunded', 'PARTLY REFUNDED': 'Refunded', 'REFUND PENDING': 'Refund pending', VOIDED: 'Voided', DECLINED: 'Declined' }
// a refund the provider has not made yet (returns-prc-api retries it) is its own stage: money owed, not paid back
const pendingOf = (list) => list.filter((p) => p.pending > 0)
const label = (status) => status.charAt(0) + status.slice(1).toLowerCase()
const tone = (status) => (status === 'VOIDED' ? 'neutral' : status === 'REFUND PENDING' ? 'warning' : statusTone(status))

// Declined attempts: the provider answers 402 and keeps nothing, so they are the PSP:DECLINED errors in the log of
// payments-sys-api (the most recent ones the log still holds).
function declined(state) {
  const app = appNamed(state, 'payments-sys-api', SHOP_ENV)
  return (app?.logs ?? [])
    .filter((l) => l.level === 'ERROR' && /PSP:DECLINED/.test(l.text))
    .map((l, i) => {
      const cid = /event:([0-9a-f]+)/.exec(l.text)?.[1] ?? String(i)
      return { paymentId: `DECLINED-${cid}`, kind: 'declined', orderId: '-', customer: '-', status: 'DECLINED', authorised: null, captured: null, refunded: null, t: l.t, reason: /Message\s*:\s*(.+)/.exec(l.text)?.[1]?.trim() ?? 'Declined by the provider', card: '**** 4242' }
    })
    .reverse()
}

function useRun(act, update) {
  const toast = useToast()
  // act of the shell runs an engine action on the newest state and reports it; without it, do the same here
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

// ---------- list report ----------

const FILTERS = [
  { key: 'stage', label: 'Stage', options: ['Authorised', 'Captured', 'Refund pending', 'Refunded', 'Voided', 'Declined'], get: (p) => STAGE[p.status] },
  { key: 'status', label: 'Status', options: ['AUTHORISED', 'CAPTURED', 'PARTLY CAPTURED', 'PARTLY REFUNDED', 'REFUND PENDING', 'REFUNDED', 'VOIDED', 'DECLINED'].map((s) => ({ value: s, label: label(s) })) },
  { key: 'open', label: 'Money left to refund', type: 'toggle', get: (p) => p.kind !== 'declined' && left(p) > 0 },
]
const VARIANTS = [
  { id: 'authorised', name: 'Authorised, not captured', filters: { stage: 'Authorised' } },
  { id: 'captured', name: 'Captured', filters: { stage: 'Captured' } },
  { id: 'refunded', name: 'Refunded', filters: { stage: 'Refunded' } },
  { id: 'partly-refunded', name: 'Partly refunded', filters: { status: 'PARTLY REFUNDED' } },
  { id: 'refund-pending', name: 'Refund pending', filters: { stage: 'Refund pending' } },
  { id: 'declined', name: 'Declined', filters: { stage: 'Declined' } },
]

function ProviderBanner({ state, user, navigate }) {
  const mode = declineMode(state)
  const up = isUp(state, 'psp')
  if (mode === 'none' && up) return null
  const info = DECLINE_MODES.find((m) => m.id === mode)
  return (
    <Section
      title="Payment provider"
      actions={
        may(user, 'settings') && (
          <Button size="sm" onClick={() => navigate('settings')}>
            Provider settings
          </Button>
        )
      }
    >
      {!up && (
        <p>
          <StatusBadge tone="danger">Stopped</StatusBadge> The payment system is stopped, so captures, voids and refunds are refused until it runs again.
        </p>
      )}
      {mode !== 'none' && (
        <p>
          <StatusBadge tone="warning">Test mode</StatusBadge> The provider declines every new payment: {info?.name ?? mode}. Customers cannot check out in the web shop or the mobile app.
        </p>
      )}
    </Section>
  )
}

function PaymentsList({ state, user, navigate, query, run }) {
  const confirm = useConfirm()
  const all = payments(state)
  const fails = declined(state)
  const rows = [...all, ...fails]
  const toCapture = all.filter((p) => p.status === 'AUTHORISED')
  const owed = pendingOf(all)
  const sum = (list, key) => cents(list.reduce((n, p) => n + (p[key] ?? 0), 0))

  const captureAll = async (list) => {
    const open = list.filter((p) => p.status === 'AUTHORISED' && !p.noOrder)
    if (!may(user, 'capture')) return run(() => ({ ok: false, message: DENIED.capture }))
    if (!open.length) return run(() => ({ ok: false, message: 'None of the selected payments is authorised and not captured.' }))
    const ok = await confirm({ title: `Capture ${open.length} payment${open.length === 1 ? '' : 's'} in full?`, message: `${money(sum(open, 'authorised'))} is taken from the customers' cards. A capture cannot be undone, only refunded.`, confirmLabel: 'Capture' })
    if (ok) for (const p of open) run(capture, p.paymentId, p.authorised)
  }

  return (
    <ListReport
      id="payments"
      title="Payments"
      subtitle="Authorisations, captures, voids and refunds of the payment provider. Changes reach the order and the web shop at once."
      actions={
        <>
          {maySettle(user) && <Button onClick={() => navigate('settlement')}>Daily settlement</Button>}
          {may(user, 'settings') && (
            <Button onClick={() => navigate('settings')} icon="administration">
              Provider settings
            </Button>
          )}
        </>
      }
      headerContent={
        <>
          <ProviderBanner state={state} user={user} navigate={navigate} />
          <KpiGroup>
            <Kpi label="Authorised, not captured" value={money(sum(toCapture, 'authorised'))} hint={`${toCapture.length} payment${toCapture.length === 1 ? '' : 's'}`} tone={toCapture.length ? 'warning' : 'neutral'} />
            <Kpi label="Captured" value={money(sum(all, 'captured'))} />
            <Kpi label="Refunded" value={money(sum(all, 'refunded'))} />
            <Kpi label="Refund pending" value={money(sum(owed, 'pending'))} hint={`${owed.length} refund${owed.length === 1 ? '' : 's'} not paid back yet`} tone={owed.length ? 'warning' : 'neutral'} />
            <Kpi label="Declined attempts" value={fails.length} tone={fails.length ? 'danger' : 'neutral'} hint="Recent, from the provider log" />
          </KpiGroup>
        </>
      }
      rows={rows}
      rowKey="paymentId"
      filters={FILTERS}
      variants={VARIANTS}
      initialVariant={query.get('view') ?? undefined}
      searchPlaceholder="Payment, order or customer"
      searchText={(p) => `${p.paymentId} ${p.orderId} ${p.customer} ${p.reason ?? ''} ${p.note ?? ''} ${p.cid ?? ''}`}
      onRowClick={(p) => p.kind !== 'declined' && navigate(p.paymentId)}
      emptyText={rows.length ? 'No payments match the filters. Clear the filters to see all.' : 'No payments yet. A payment is authorised when a customer places an order in the web shop or the mobile app.'}
      rowActions={(p) =>
        p.kind === 'declined'
          ? []
          : [
              { label: 'Open', onClick: () => navigate(p.paymentId) },
              ...(p.status === 'AUTHORISED' && !p.noOrder && may(user, 'capture')
                ? [
                    {
                      label: 'Capture in full',
                      onClick: async () => {
                        if (await confirm({ title: `Capture ${money(p.authorised)}?`, message: `The amount is taken from the card of ${p.customer} for order ${p.orderId}.`, confirmLabel: 'Capture' })) run(capture, p.paymentId, p.authorised)
                      },
                    },
                  ]
                : []),
              ...(left(p) > 0 && may(user, 'refund') ? [{ label: 'Refund...', onClick: () => navigate(`${p.paymentId}?refund=1`) }] : []),
            ]
      }
      bulkActions={may(user, 'capture') ? [{ label: 'Capture in full', onClick: captureAll, disabled: (list) => !list.some((p) => p.status === 'AUTHORISED' && !p.noOrder) }] : undefined}
      columns={[
        { key: 'paymentId', label: 'Payment', mono: true, nowrap: true },
        { key: 'orderId', label: 'Order', mono: true, render: (p) => (p.noOrder ? `${p.orderId ?? '-'} (no order)` : p.orderId) },
        { key: 'customer', label: 'Customer' },
        { key: 'status', label: 'Status', render: (p) => <StatusBadge tone={tone(p.status)}>{label(p.status)}</StatusBadge> },
        { key: 'authorised', label: 'Authorised', align: 'end', render: (p) => (p.authorised === null ? '-' : money(p.authorised)) },
        { key: 'captured', label: 'Captured', align: 'end', render: (p) => (p.captured === null ? '-' : money(p.captured)) },
        { key: 'refunded', label: 'Refunded', align: 'end', render: (p) => (p.refunded === null ? '-' : money(p.refunded)) },
        { key: 'left', label: 'Left to refund', align: 'end', hidden: true, sortValue: (p) => (p.kind === 'declined' ? -1 : left(p)), render: (p) => (p.kind === 'declined' ? '-' : money(left(p))) },
        { key: 'reason', label: 'Decline reason', hidden: true, render: (p) => p.reason ?? '-' },
        // a checkout that failed after the payment: what the compensation did, and a void that is still owed
        { key: 'note', label: 'Note', render: (p) => p.note ?? '' },
        { key: 'warning', label: 'Attention', render: (p) => (p.warning ? <StatusBadge tone="danger">{p.warning}</StatusBadge> : '') },
        { key: 'cid', label: 'Correlation ID', hidden: true, mono: true, render: (p) => p.cid ?? '-' },
        { key: 'card', label: 'Card', hidden: true, mono: true },
        { key: 't', label: 'Authorised at', nowrap: true, render: (p) => when(p.t) },
      ]}
    />
  )
}

// ---------- provider settings ----------

function ProviderSettings({ state, user, navigate, run }) {
  const confirm = useConfirm()
  const current = declineMode(state)
  const [mode, setMode] = useState(current)
  if (!may(user, 'settings'))
    return (
      <Page title="Provider settings">
        <EmptyState icon="lock" title="You cannot change the provider settings" text={DENIED.settings} action={<Button onClick={() => navigate('')}>All payments</Button>} />
      </Page>
    )
  const info = (id) => DECLINE_MODES.find((m) => m.id === id)
  const apply = async () => {
    const declining = mode !== 'none'
    const ok = await confirm({
      title: declining ? `Decline every new payment: ${info(mode)?.name}?` : 'Approve payments again?',
      message: declining ? `Every checkout in the web shop and the mobile app is refused with "${info(mode)?.message}" until you turn this off. Payments already authorised are not touched.` : 'New checkouts are approved by the provider again.',
      confirmLabel: declining ? 'Turn on test mode' : 'Approve payments',
      tone: declining ? 'danger' : undefined,
    })
    if (ok) run(setDeclineMode, mode)
  }
  return (
    <Page title="Provider settings" subtitle="Test settings of the payment provider in the Sandbox environment." actions={<Button onClick={() => navigate('')}>All payments</Button>}>
      <Section title="Payment provider" description="The system behind payments-sys-api.">
        <DataTable
          columnChooser={false}
          pageSize={0}
          rowKey="name"
          rows={[
            { name: 'Payment system', value: isUp(state, 'psp') ? <StatusBadge tone="success">Running</StatusBadge> : <StatusBadge tone="danger">Stopped</StatusBadge> },
            { name: 'payments-sys-api (Sandbox)', value: <StatusBadge>{appStatus(state, 'psp')}</StatusBadge> },
            { name: 'Decline test mode', value: <StatusBadge tone={current === 'none' ? 'success' : 'warning'}>{info(current)?.name ?? current}</StatusBadge> },
          ]}
          columns={[
            { key: 'name', label: 'Setting', sortable: false },
            { key: 'value', label: 'Now', sortable: false },
          ]}
        />
      </Section>
      <Section title="Decline test mode" description="Makes the provider decline new payments with a card error, to practise what the shop, the APIs and customer service do then.">
        <FormField label="The provider answers" hint={info(mode)?.message || 'Payments are approved.'}>
          <Select value={mode} onChange={(e) => setMode(e.target.value)} options={DECLINE_MODES.map((m) => ({ value: m.id, label: m.name }))} />
        </FormField>
        <div>
          <Button variant="primary" disabled={mode === current} onClick={apply}>
            Apply
          </Button>
        </div>
      </Section>
    </Page>
  )
}

// ---------- object page ----------

function RefundDialog({ open, payment, onClose, onRefund }) {
  const [amount, setAmount] = useState(() => String(left(payment)))
  const [reason, setReason] = useState(REFUND_REASONS[0])
  const [other, setOther] = useState('')
  const max = left(payment)
  const n = cents(amount)
  const error = !(n > 0) ? 'Enter an amount above 0.' : n > max ? `At most ${money(max)} can be refunded.` : null
  const why = reason === 'Other' ? other.trim() : reason
  return (
    <Dialog
      open={open}
      title={`Refund ${payment.paymentId}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="payment-refund" disabled={Boolean(error) || !why}>
            Refund
          </Button>
        </>
      }
    >
      <form
        id="payment-refund"
        onSubmit={(e) => {
          e.preventDefault()
          if (!error && why) onRefund(n, why)
        }}
      >
        <p className="ent-muted">
          Captured {money(payment.captured)}, refunded {money(payment.refunded)} so far. The refund goes back to card {payment.card}.
        </p>
        <FormField label="Amount (EUR)" required error={amount === '' ? null : error} hint={`A partial refund is fine. At most ${money(max)}.`}>
          <NumberInput min="0.01" step="0.01" max={max} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </FormField>
        <FormField label="Reason" required>
          <Select value={reason} onChange={(e) => setReason(e.target.value)} options={REFUND_REASONS} />
        </FormField>
        {reason === 'Other' && (
          <FormField label="Describe the reason" required>
            <TextArea rows={2} value={other} maxLength={120} onChange={(e) => setOther(e.target.value)} />
          </FormField>
        )}
      </form>
    </Dialog>
  )
}

function PaymentPage({ state, user, id, navigate, query, run }) {
  const confirm = useConfirm()
  const toast = useToast()
  const [refunding, setRefunding] = useState(() => query.get('refund') === '1')
  const p = payments(state).find((x) => x.paymentId === id)
  if (!p)
    return (
      <Page title="Payment not found">
        <EmptyState title={`There is no payment ${id}`} text="It may belong to an order that was removed when the practice environment was reset." action={<Button onClick={() => navigate('')}>All payments</Button>} />
      </Page>
    )
  const order = p.noOrder ? null : omsOrders(state).find((o) => o.orderId === p.orderId)
  const up = isUp(state, 'psp')
  const remaining = left(p)
  const guard = (what) => {
    if (may(user, what)) return true
    toast(DENIED[what], 'error')
    return false
  }

  const doCapture = async () => {
    if (!guard('capture')) return
    const value = await confirm({ title: `Capture ${p.paymentId}`, message: `Up to ${money(p.authorised)} is authorised. A smaller capture releases the rest of the authorisation. A capture cannot be undone, only refunded.`, confirmLabel: 'Capture', input: { label: 'Amount to capture (EUR)', initial: String(p.authorised), required: true } })
    if (value !== null && value !== undefined) run(capture, p.paymentId, cents(value))
  }
  const doVoid = async () => {
    if (!guard('void')) return
    if (await confirm({ title: `Void ${p.paymentId}?`, message: `The authorisation of ${money(p.authorised)} is released and nothing can be captured afterwards. This cannot be undone.`, confirmLabel: 'Void authorisation', tone: 'danger' })) run(voidPayment, p.paymentId)
  }
  const doRefund = async (amount, reason) => {
    if (!guard('refund')) return
    const ok = await confirm({ title: `Refund ${money(amount)}?`, message: `${money(amount)} goes back to card ${p.card} of ${p.customer}, reason: ${reason}. A refund cannot be undone.`, confirmLabel: 'Refund', tone: 'danger' })
    if (!ok) return
    const r = run(refund, p.paymentId, amount, reason)
    if (r?.ok) setRefunding(false)
  }

  // the history of the provider: authorisation, capture, refunds, void
  const history = [
    { id: 'auth', what: 'Authorisation', amount: p.authorised, t: p.t, ref: p.paymentId, text: `Card ${p.card}` },
    ...(p.captured ? [{ id: 'capture', what: p.captured < p.authorised ? 'Partial capture' : 'Capture', amount: p.captured, t: null, ref: p.paymentId, text: p.captured < p.authorised ? `${money(cents(p.authorised - p.captured))} of the authorisation released` : 'Taken when the goods left' }] : []),
    ...p.refunds.map((r) => ({ id: r.id, what: r.reason === 'Out of stock' ? 'Refund (substitution)' : 'Refund', amount: -r.amount, t: r.t, ref: r.id, text: r.reason })),
    ...(p.status === 'VOIDED' ? [{ id: 'void', what: 'Void', amount: 0, t: null, ref: p.paymentId, text: p.noOrder ? 'Voided by orders-prc-api when the checkout failed (compensation), no money moved' : 'Authorisation released, no money moved' }] : []),
  ]
  const timeline = [
    ...history.map((h) => ({ id: `h-${h.id}`, kind: 'event', title: `${h.what}${h.amount ? ` ${money(Math.abs(h.amount))}` : ''}`, text: h.text, author: 'Payment provider', when: h.t ? when(h.t) : undefined, t: h.t ?? (p.t ?? 0) + 1, tone: h.what === 'Void' ? 'warning' : undefined })),
    ...(order?.notes ?? []).map((n, i) => ({ id: `n-${i}`, kind: 'note', title: n.text, author: `Note on order ${p.orderId}`, when: when(n.t), t: n.t })),
    ...eventsOf(state, { orderId: p.orderId }).map((e, i) => ({ id: `e-${i}`, kind: 'event', title: e.title ?? e.text ?? e.what ?? 'Event', text: e.title ? (e.text ?? e.detail) : e.detail, author: e.system ?? e.app ?? e.from, when: e.when ?? (e.t ? when(e.t) : undefined), t: e.t ?? -1 })),
  ].sort((a, b) => b.t - a.t)
  const trail = eventsOf(state, { orderId: p.orderId })

  return (
    <ObjectPage
      title={p.paymentId}
      subtitle={p.noOrder ? `Checkout ${p.orderId ?? ''} failed, there is no order. ${p.customer}` : `Order ${p.orderId}, ${p.customer}`}
      status={[{ label: label(p.status), tone: tone(p.status) }, ...(p.warning ? [{ label: p.warning, tone: 'danger' }] : []), ...(!up ? [{ label: 'Payment system stopped', tone: 'danger' }] : [])]}
      actions={
        <>
          {p.status === 'AUTHORISED' && !p.noOrder && may(user, 'capture') && (
            <Button variant="primary" onClick={doCapture}>
              Capture
            </Button>
          )}
          {remaining > 0 && may(user, 'refund') && <Button onClick={() => setRefunding(true)}>Refund</Button>}
          {p.status === 'AUTHORISED' && may(user, 'void') && (
            <Button variant="danger" onClick={doVoid}>
              Void
            </Button>
          )}
          <Button variant="ghost" onClick={() => navigate('')}>
            All payments
          </Button>
        </>
      }
      facts={[
        { label: 'Order', value: p.noOrder ? `${p.orderId ?? '-'} (checkout failed, no order)` : canOpen(user, 'orders') ? <Button variant="link" onClick={() => navigate(routeOf('orders', p.orderId))}>{p.orderId}</Button> : p.orderId },
        { label: 'Customer', value: p.customer },
        { label: 'Card', value: <span className="ent-mono">{p.card}</span> },
        { label: 'Authorised at', value: when(p.t) },
        { label: 'Order status', value: order ? <StatusBadge tone={order.refundPending ? 'warning' : statusTone(order.status)}>{statusLabel(order)}</StatusBadge> : '-' },
        { label: 'Order total', value: money(p.due) },
        ...(p.noOrder || p.pending ? [{ label: 'Note', value: p.note }, { label: 'Correlation ID', value: <span className="ent-mono">{p.cid ?? '-'}</span> }] : []),
      ]}
      kpis={[
        { label: 'Authorised', value: money(p.authorised) },
        { label: 'Captured', value: money(p.captured), tone: p.status === 'AUTHORISED' ? 'warning' : 'neutral', hint: p.status === 'AUTHORISED' ? 'Not captured yet' : undefined },
        { label: 'Refunded', value: money(p.refunded), tone: p.refunded ? 'info' : 'neutral' },
        { label: 'Refund pending', value: money(p.pending ?? 0), tone: p.pending ? 'warning' : 'neutral', hint: p.pending ? '1 refund not paid back yet, retried by returns-prc-api' : 'None' },
        { label: 'Left to refund', value: money(remaining) },
      ]}
      sections={[
        {
          id: 'history',
          title: 'Provider history',
          count: history.length,
          content: (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rows={history}
              columns={[
                { key: 'what', label: 'Operation' },
                { key: 'ref', label: 'Reference', mono: true },
                { key: 'amount', label: 'Amount', align: 'end', render: (h) => (h.amount < 0 ? `- ${money(-h.amount)}` : money(h.amount)) },
                { key: 'text', label: 'Detail' },
                { key: 't', label: 'When', nowrap: true, sortValue: (h) => h.t ?? -1, render: (h) => (h.t ? when(h.t) : '-') },
              ]}
            />
          ),
        },
        {
          id: 'refunds',
          title: 'Refunds',
          count: p.refunds.length,
          content: p.refunds.length ? (
            <DataTable
              columnChooser={false}
              pageSize={0}
              rows={p.refunds}
              columns={[
                { key: 'id', label: 'Refund', mono: true },
                { key: 'amount', label: 'Amount', align: 'end', render: (r) => money(r.amount) },
                { key: 'reason', label: 'Reason' },
                { key: 't', label: 'When', render: (r) => (r.t ? when(r.t) : '-') },
              ]}
            />
          ) : (
            <EmptyState title="No refunds" text={p.captured ? 'Nothing was refunded on this payment.' : 'A payment must be captured before it can be refunded.'} />
          ),
        },
        {
          id: 'timeline',
          title: 'Activity',
          count: timeline.length,
          content: <Timeline items={timeline} onAddNote={may(user, 'note') && !p.noOrder ? (text) => run(addNote, p.orderId, text) : undefined} noteLabel={`Add a note to order ${p.orderId}`} emptyText="Nothing has happened on this payment yet." />,
        },
        ...(trail.length
          ? [
              {
                id: 'trail',
                title: 'Where this went',
                count: trail.length,
                content: (
                  <DataTable
                    columnChooser={false}
                    pageSize={0}
                    rows={trail.map((e, i) => ({ ...e, key: i }))}
                    rowKey="key"
                    columns={[
                      { key: 'system', label: 'System', render: (e) => e.system ?? e.app ?? e.to ?? '-' },
                      { key: 'title', label: 'What', render: (e) => e.title ?? e.text ?? e.what ?? '-' },
                      { key: 't', label: 'When', render: (e) => e.when ?? (e.t ? when(e.t) : '-') },
                    ]}
                  />
                ),
              },
            ]
          : []),
      ]}
    >
      {refunding && remaining > 0 && <RefundDialog open payment={p} onClose={() => setRefunding(false)} onRefund={doRefund} />}
    </ObjectPage>
  )
}

export default function PaymentsModule({ state, update, act, user, navigate, path, query }) {
  const run = useRun(act, update)
  const id = decodeURIComponent(path.split('/')[0] ?? '')
  if (id === 'settings') return <ProviderSettings state={state} user={user} navigate={navigate} run={run} />
  if (id === 'settlement') return <Settlement state={state} user={user} navigate={navigate} path={path} run={run} />
  if (id) return <PaymentPage key={id} state={state} user={user} id={id} navigate={navigate} query={query} run={run} />
  return <PaymentsList state={state} user={user} navigate={navigate} query={query} run={run} />
}
