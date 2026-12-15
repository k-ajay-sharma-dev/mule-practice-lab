// The customer's account in the web shop: an overview, the orders with one order and its tracking, returns, the
// delivery address, the payment method and the personal details. Reading the account and saving it are API calls.
import { useState } from 'react'
import { CANCELLABLE, CUSTOMER, fulfilmentOf, productOf } from '../../lab/brightmart-shop.js'
import { A, day, Icon, isClosed, itemCount, LINE_STATES, linesOf, money, offerOf, placedOn, plural, ProductArt, short, statusLabel, statusTone, stepsOf, STORE, wayIcon } from './shop-parts.jsx'
import NextStep from './NextStep.jsx'
import { AddressForm } from './WebShopCheckout.jsx'

// a return whose refund waits for the payment provider shows as a warning, in words too ("Returned, refund pending")
export const Badge = ({ order, status = order?.status }) => <span className={`ws-badge is-${order?.refundPending && status === order.status ? 'warn' : statusTone(status)}`}>{statusLabel(order, status)}</span>

export function Failure({ title, failure, onRetry, busy }) {
  return (
    <div className="ws-alert is-bad" role="alert">
      <Icon name="alert" />
      <div>
        <p><strong>{title}</strong></p>
        <p>{failure?.message ?? 'Something went wrong on our side. Please try again in a moment.'}</p>
        <p className="ws-fine">Reference: HTTP {failure?.status || 'no response'}</p>
        {onRetry && <button type="button" className="ws-btn is-secondary is-sm" onClick={onRetry} disabled={busy}>Try again</button>}
      </div>
    </div>
  )
}

export function Skeleton({ label, rows = 3 }) {
  return (
    <div className="ws-panel" role="status" aria-label={label}>
      <div className="ws-bone is-title" />
      {Array.from({ length: rows }, (_, i) => <div key={i} className="ws-bone is-line" />)}
      <div className="ws-bone is-button" />
    </div>
  )
}

const NAV = [['account', 'Overview', 'home'], ['orders', 'Orders', 'receipt'], ['returns', 'Returns', 'return'], ['addresses', 'Addresses', 'pin'], ['payment', 'Payment methods', 'card'], ['details', 'Account details', 'user']]

// the frame of every account page: the menu on the side, the page beside it. customer: who is signed in (customer.js)
export function AccountFrame({ page, profile, customer, onSignOut, children }) {
  const current = ['order', 'tracking'].includes(page) ? 'orders' : page
  const name = profile?.name ?? customer?.name ?? CUSTOMER.name
  return (
    <div className="ws-account">
      <nav className="ws-account-nav" aria-label="Your account">
        <div className="ws-account-who">
          <span className="ws-avatar" aria-hidden="true">{name.split(' ').map((w) => w[0]).join('').slice(0, 2)}</span>
          <div><strong>{name}</strong><span className="ws-muted">{customer?.email ?? CUSTOMER.email}</span></div>
        </div>
        <ul>
          {NAV.map(([key, label, icon]) => (
            <li key={key}><A to={{ name: key }} aria-current={current === key ? 'page' : undefined}><Icon name={icon} />{label}</A></li>
          ))}
          {onSignOut && <li><button type="button" className="ws-account-signout" onClick={onSignOut}><Icon name="back" />Sign out</button></li>}
        </ul>
      </nav>
      <div className="ws-account-main">{children}</div>
    </div>
  )
}

const summaryOf = (o) => `${plural(itemCount(o.items), 'item')} · ${money(o.total)} · ${fulfilmentOf(o.fulfilment).name}`

function OrderCard({ o }) {
  return (
    <li className="ws-panel ws-order-card">
      <div className="ws-order-card-head">
        <div>
          <span className="ws-muted">Placed {placedOn(o)}</span>
          <strong>Order {o.orderId}</strong>
        </div>
        <div><span className="ws-muted">Total</span><strong>{money(o.total)}</strong></div>
        <div><span className="ws-muted">{fulfilmentOf(o.fulfilment).name}</span><strong>{o.channel === 'mobile' ? 'Ordered in the app' : 'Ordered online'}</strong></div>
        <A to={{ name: 'order', id: o.orderId }} className="ws-btn is-secondary is-sm">View order<span className="ws-sr"> {o.orderId}</span></A>
      </div>
      <div className="ws-order-card-body">
        <p className="ws-order-state"><Badge order={o} />{o.hold && <span className="ws-badge is-warn">On hold</span>}</p>
        <ul className="ws-thumb-row" aria-label={`Items in order ${o.orderId}`}>
          {o.items.slice(0, 6).map((i) => <li key={i.sku}><ProductArt product={productOf(i.sku)} /><span className="ws-sr">{i.qty} × {short(i.name)}</span></li>)}
          {o.items.length > 6 && <li className="ws-thumb-more">+{o.items.length - 6}</li>}
        </ul>
      </div>
    </li>
  )
}

export function Overview({ orders, profile, customer }) {
  const recent = [...orders].reverse().slice(0, 2)
  const open = orders.filter((o) => !isClosed(o) && o.status !== 'DELIVERED').length
  return (
    <>
      <h1 className="ws-h1" tabIndex={-1}>Hello, {(profile?.name ?? customer?.name ?? CUSTOMER.name).split(' ')[0]}</h1>
      <div className="ws-tiles">
        <A to={{ name: 'orders' }} className="ws-panel ws-tile"><Icon name="receipt" /><strong>Orders</strong><span>{orders.length ? `${plural(orders.length, 'order')}, ${open} in progress` : 'No orders yet'}</span></A>
        <A to={{ name: 'returns' }} className="ws-panel ws-tile"><Icon name="return" /><strong>Returns</strong><span>Return a delivered order for a refund</span></A>
        <A to={{ name: 'addresses' }} className="ws-panel ws-tile"><Icon name="pin" /><strong>Addresses</strong><span>{profile?.street ? `${profile.street}, ${profile.city}` : 'Where we deliver'}</span></A>
        <A to={{ name: 'payment' }} className="ws-panel ws-tile"><Icon name="card" /><strong>Payment methods</strong><span>Test card ending 4242</span></A>
      </div>
      {profile?.points != null && (
        <section className="ws-panel ws-loyalty" aria-label="Brightmart Rewards">
          <div><span className="ws-eyebrow">Brightmart Rewards</span><strong>{profile.tier ?? 'Member'}</strong></div>
          <div><strong className="ws-loyalty-points">{Number(profile.points).toLocaleString('en-GB')}</strong><span>points</span></div>
        </section>
      )}
      <section aria-labelledby="ws-recent">
        <div className="ws-section-head"><h2 className="ws-h2" id="ws-recent">Recent orders</h2>{orders.length > 2 && <A to={{ name: 'orders' }} className="ws-link">All orders<Icon name="chevron" /></A>}</div>
        {recent.length ? <ul className="ws-order-list">{recent.map((o) => <OrderCard key={o.orderId} o={o} />)}</ul> : <NoOrders />}
      </section>
    </>
  )
}

function NoOrders() {
  return (
    <div className="ws-panel ws-empty">
      <Icon name="receipt" />
      <h2 className="ws-h3">No orders yet</h2>
      <p>Orders you place on the website or in the app appear here.</p>
      <A to={{ name: 'home' }} className="ws-btn is-primary">Start shopping</A>
    </div>
  )
}

const FILTERS = [['all', 'All'], ['open', 'In progress'], ['done', 'Completed'], ['closed', 'Cancelled and returned']]
const inFilter = (o, f) => f === 'all' || (f === 'open' && !isClosed(o) && o.status !== 'DELIVERED') || (f === 'done' && o.status === 'DELIVERED') || (f === 'closed' && isClosed(o))

export function Orders({ orders }) {
  const [filter, setFilter] = useState('all')
  const list = [...orders].reverse().filter((o) => inFilter(o, filter))
  return (
    <>
      <h1 className="ws-h1" tabIndex={-1}>Orders</h1>
      {orders.length > 0 && (
        <div className="ws-seg" role="group" aria-label="Show orders">
          {FILTERS.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{label} <span className="ws-count-muted">{orders.filter((o) => inFilter(o, key)).length}</span></button>
          ))}
        </div>
      )}
      {!orders.length ? <NoOrders /> : list.length ? <ul className="ws-order-list">{list.map((o) => <OrderCard key={o.orderId} o={o} />)}</ul> : <p className="ws-panel ws-muted">No orders here.</p>}
    </>
  )
}

export function Progress({ order }) {
  const steps = stepsOf(order)
  const at = steps.findIndex(([s]) => s === order.status)
  if (at < 0) return null
  return (
    <ol className="ws-progress" aria-label="Order progress">
      {steps.map(([key, label], i) => {
        const state = i < at || order.status === 'DELIVERED' ? 'done' : i === at ? 'now' : 'next'
        return (
          <li key={key} className={`is-${state}`} aria-current={i === at ? 'step' : undefined}>
            <span className="ws-progress-dot" aria-hidden="true">{state === 'done' && <Icon name="check" />}</span>
            <span className="ws-progress-label">{i === at ? statusLabel(order) : label}<span className="ws-sr">{{ done: ', done', now: ', current', next: ', to come' }[state]}</span></span>
          </li>
        )
      })}
    </ol>
  )
}

const CHANGES = {
  cancel: { button: 'Cancel order', title: 'Cancel this order?', text: (o) => `We release your items and refund ${money(o.total)} to your test card. This can’t be undone.`, yes: 'Yes, cancel order', done: 'Your order is cancelled' },
  return: { button: 'Return items', title: 'Return this order?', text: (o) => `Returns are for the whole order. Bring the items to ${STORE.name} or hand them to the driver; we refund ${money(o.total)} once the return is registered.`, yes: 'Yes, start the return', done: 'Your return is registered' },
}

// tracking: { data } or { failure } of the tracking call; result: the last cancel or return, { type, data } or { type, failure }
export function OrderDetail({ order, tracking, result, pending, onTrack, onChange, showTracking }) {
  const [asking, setAsking] = useState(null)
  const offer = offerOf(order, CANCELLABLE)
  const way = fulfilmentOf(order.fulfilment)
  const collect = way.id === 'pickup' || way.id === 'curbside'
  const t = tracking?.data
  const busy = pending != null
  const lines = linesOf(order)
  const refunded = (order.substitutionLog ?? []).reduce((n, x) => n + (x.refund ?? 0), 0)
  return (
    <>
      <div className="ws-order-title">
        <div>
          <h1 className="ws-h1" tabIndex={-1}>Order {order.orderId}</h1>
          <p className="ws-muted">Placed {placedOn(order, true)} · {order.channel === 'mobile' ? 'in the app' : 'online'} · {summaryOf(order)}</p>
        </div>
        <Badge order={order} />
      </div>

      {/* the region is always there: a screen reader announces what appears in it, not a region that arrives filled */}
      <div className="ws-live" role="status">
        {result?.data && (
          <div className={`ws-alert ${result.data.status === 'REFUND_PENDING' ? 'is-warn' : 'is-ok'}`}>
            <Icon name={result.data.status === 'REFUND_PENDING' ? 'info' : 'check'} />
            <div><p><strong>{CHANGES[result.type].done}.</strong> {result.data.status === 'REFUND_PENDING' ? `Your refund of ${money(result.data.refundPending)} is delayed: our payment provider is not answering. It goes back to your card automatically and we’ll email you when it does.` : `Refund ${result.data.refundId ?? ''} of ${money(result.data.refunded)} is on its way to your card. We’ve sent you an email.`}</p></div>
          </div>
        )}
      </div>
      {result?.failure && <Failure title={result.type === 'cancel' ? 'We couldn’t cancel your order' : 'We couldn’t start your return'} failure={result.failure} />}
      {order.hold && !isClosed(order) && (
        <div className="ws-alert is-warn" role="status">
          <Icon name="info" />
          <div><p><strong>Your order is paused while we check something.</strong> {order.hold.reason === 'Address check' ? 'We are confirming your delivery address.' : order.hold.reason === 'Payment review' ? 'We are confirming your payment.' : 'Our customer team is looking at it.'} You don’t need to do anything; we’ll email you if we need you. Changes are unavailable until then.</p></div>
        </div>
      )}

      <NextStep order={order} className="ws-guide" />

      <div className="ws-cols">
        <div className="ws-stack">
          <section className="ws-panel" aria-labelledby="ws-status">
            <h2 className="ws-h3" id="ws-status">{isClosed(order) ? statusLabel(order) : collect ? `${way.name} at ${STORE.short}` : way.name}</h2>
            {isClosed(order) ? (
              <p>{order.status === 'CANCELLED' ? `This order was cancelled${order.refundId ? `; refund ${order.refundId} goes back to your card` : ''}.` : `This order was returned${order.returnId ? ` (return ${order.returnId})` : ''}${order.refundId ? `; refund ${order.refundId} goes back to your card` : ''}${order.refundPending ? `; the refund of ${money(order.refundPending.amount)} is delayed and goes back to your card automatically` : ''}.`}</p>
            ) : (
              <Progress order={order} />
            )}
            {(showTracking || t || tracking?.failure) && (
              <div className="ws-track" aria-live="polite">
                {pending === 'tracking' && <div className="ws-bone is-block" role="status" aria-label="Getting the latest tracking" />}
                {pending !== 'tracking' && tracking?.failure && <Failure title="We couldn’t get the latest tracking" failure={tracking.failure} onRetry={onTrack} busy={busy} />}
                {pending !== 'tracking' && t && (
                  <>
                    {t.status === 'TRACKING_UNAVAILABLE' && <p className="ws-hint"><Icon name="info" />Live tracking is unavailable right now. Your order is safe; check again later.</p>}
                    <dl className="ws-facts">
                      <div><dt>Latest status</dt><dd><Badge order={order} status={t.status} /></dd></div>
                      <div><dt>{collect ? 'Ready' : 'Expected'}</dt><dd>{isClosed(order) ? 'Not applicable' : day(t.eta, true)}</dd></div>
                      {/* a pickup order has no parcel to track: the store holds it */}
                      {!collect && <div><dt>Tracking number</dt><dd>{t.trackingId ?? order.trackingId}</dd></div>}
                    </dl>
                  </>
                )}
              </div>
            )}
            <div className="ws-row">
              {!isClosed(order) && <button type="button" className="ws-btn is-primary" onClick={onTrack} disabled={busy}><Icon name="truck" />{t ? 'Refresh tracking' : 'Track order'}</button>}
              {offer && asking !== offer && <button type="button" className="ws-btn is-secondary" onClick={() => setAsking(offer)} disabled={busy}>{CHANGES[offer].button}</button>}
            </div>
            {offer && asking === offer && (
              <div className="ws-confirm-box" role="alertdialog" aria-labelledby="ws-ask" aria-describedby="ws-ask-text">
                <p id="ws-ask"><strong>{CHANGES[offer].title}</strong></p>
                <p id="ws-ask-text">{CHANGES[offer].text(order)}</p>
                <div className="ws-row">
                  <button type="button" className="ws-btn is-danger" disabled={busy} onClick={() => { setAsking(null); onChange(offer) }}>{pending === offer ? 'Please wait…' : CHANGES[offer].yes}</button>
                  <button type="button" className="ws-btn is-secondary" onClick={() => setAsking(null)}>Keep my order</button>
                </div>
              </div>
            )}
            {(pending === 'cancel' || pending === 'return') && <p className="ws-muted" role="status"><span className="ws-spinner" aria-hidden="true" />Updating your order…</p>}
          </section>

          <section className="ws-panel" aria-labelledby="ws-items">
            <h2 className="ws-h3" id="ws-items">Items</h2>
            <ul className="ws-lines">
              {lines.map((i) => {
                const [label, tone] = LINE_STATES[i.state]
                return (
                  <li key={`${i.sku}-${i.state}`} className={`ws-line${i.state === 'refunded' ? ' is-gone' : ''}`}>
                    <span className="ws-line-media"><ProductArt product={productOf(i.sku)} decorative /></span>
                    <div className="ws-line-main">
                      {productOf(i.sku) ? <A to={{ name: 'product', id: i.sku }} className="ws-line-name">{short(i.name)}</A> : <span className="ws-line-name">{short(i.name)}</span>}
                      <span className="ws-muted">Qty {i.qty} · {money(i.price)} each</span>
                      {label && <span className={`ws-badge is-${tone}`}>{label}</span>}
                      {i.replaced && <span className="ws-muted">Instead of {short(i.replaced)}</span>}
                    </div>
                    <div className="ws-line-price"><strong>{i.state === 'refunded' ? `−${money(i.refund)}` : money(i.price * i.qty)}</strong></div>
                  </li>
                )
              })}
            </ul>
          </section>
        </div>

        <aside className="ws-summary" aria-label="Order details">
          <div className="ws-panel">
            <h2 className="ws-h3">{collect ? 'Pickup' : 'Delivery'}</h2>
            <p className="ws-with-icon"><Icon name={wayIcon(way.id)} /><span>{collect ? `${STORE.name}, store ${STORE.id}` : way.when}</span></p>
            <p className="ws-with-icon"><Icon name="info" /><span>Substitutions {order.substitutions ? 'allowed' : 'not allowed'}</span></p>
            <h2 className="ws-h3">Payment</h2>
            <dl className="ws-totals">
              {order.subtotal != null && <div><dt>Subtotal</dt><dd>{money(order.subtotal)}</dd></div>}
              {order.discount > 0 && <div className="is-saving"><dt>Savings{order.promo ? ` (${order.promo})` : ''}</dt><dd>−{money(order.discount)}</dd></div>}
              {order.delivery != null && <div><dt>{way.name}</dt><dd>{order.delivery ? money(order.delivery) : 'Free'}</dd></div>}
              {refunded > 0 && <div className="is-saving"><dt>Refunded, out of stock</dt><dd>−{money(refunded)}</dd></div>}
              <div className="is-total"><dt>Total</dt><dd>{money(order.total)}</dd></div>
            </dl>
            <p className="ws-fine"><Icon name="card" />Test card ending 4242</p>
            <p className="ws-fine">Need help with this order? Call 0800 555 0100 and quote {order.orderId}.</p>
          </div>
        </aside>
      </div>
      <A to={{ name: 'orders' }} className="ws-link"><Icon name="back" />All orders</A>
    </>
  )
}

export function Returns({ orders }) {
  const returned = [...orders].reverse().filter((o) => o.status === 'RETURNED')
  const eligible = [...orders].reverse().filter((o) => o.status === 'DELIVERED')
  return (
    <>
      <h1 className="ws-h1" tabIndex={-1}>Returns</h1>
      <p className="ws-lede">Changed your mind? Return a delivered or collected order for a full refund to your card. Chilled and frozen food can be returned if it is unopened.</p>
      <section aria-labelledby="ws-can-return">
        <h2 className="ws-h2" id="ws-can-return">Ready to return</h2>
        {eligible.length ? (
          <ul className="ws-order-list">
            {eligible.map((o) => (
              <li key={o.orderId} className="ws-panel ws-return-row">
                <div><strong>Order {o.orderId}</strong><span className="ws-muted">{statusLabel(o)} · {summaryOf(o)}</span></div>
                <A to={{ name: 'order', id: o.orderId }} className="ws-btn is-secondary is-sm">Start a return<span className="ws-sr"> for {o.orderId}</span></A>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ws-panel ws-muted">No orders can be returned right now. An order can be returned once it is delivered or collected.</p>
        )}
      </section>
      <section aria-labelledby="ws-returned">
        <h2 className="ws-h2" id="ws-returned">Your returns</h2>
        {returned.length ? (
          <ul className="ws-order-list">
            {returned.map((o) => (
              <li key={o.orderId} className="ws-panel ws-return-row">
                <div><strong>Return {o.returnId ?? ''} · Order {o.orderId}</strong><span className="ws-muted">Refund {o.refundId ?? 'pending'} of {money(o.total)}</span></div>
                <span className={`ws-badge is-${o.refundPending ? 'warn' : 'neutral'}`}>{o.refundPending ? 'Refund pending' : 'Refund issued'}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ws-panel ws-muted">You haven’t returned anything.</p>
        )}
      </section>
    </>
  )
}

// profile: the answer of the account call; the page loads it on arrival
export function Addresses({ profile, failure, pending, saved, onLoad, onSave }) {
  const [editing, setEditing] = useState(false)
  const has = Boolean(profile?.street)
  return (
    <>
      <h1 className="ws-h1" tabIndex={-1}>Addresses</h1>
      {saved && <div className="ws-alert is-ok" role="status"><Icon name="check" /><p>Address saved. We’ll deliver there from your next order.</p></div>}
      {failure && <Failure title="We couldn’t reach your account" failure={failure} onRetry={onLoad} busy={pending != null} />}
      {pending === 'profile' && <Skeleton label="Loading your addresses" />}
      {profile && pending !== 'profile' && (
        <div className="ws-address-grid">
          {has && !editing ? (
            <div className="ws-panel ws-address">
              <span className="ws-badge is-info">Default</span>
              <strong>{profile.name}</strong>
              <span>{profile.street}</span>
              <span>{profile.city}</span>
              {profile.phone && <span>{profile.phone}</span>}
              <button type="button" className="ws-link" onClick={() => setEditing(true)}><Icon name="edit" />Edit</button>
            </div>
          ) : (
            <div className="ws-panel">
              <h2 className="ws-h3">{has ? 'Edit address' : 'Add a delivery address'}</h2>
              <AddressForm key={JSON.stringify(profile)} profile={profile} saving={pending === 'updateProfile'} onCancel={has ? () => setEditing(false) : null} onSave={(d) => onSave(d, () => setEditing(false))} />
            </div>
          )}
          <div className="ws-panel ws-address is-store">
            <span className="ws-badge is-neutral">Your store</span>
            <strong>{STORE.name}</strong>
            <span>Store {STORE.id}</span>
            <span>{STORE.hours}</span>
            <span className="ws-muted">Pickup and curbside orders go here.</span>
          </div>
        </div>
      )}
    </>
  )
}

export function Payment() {
  return (
    <>
      <h1 className="ws-h1" tabIndex={-1}>Payment methods</h1>
      <div className="ws-address-grid">
        <div className="ws-panel ws-paycard">
          <span className="ws-card-chip" aria-hidden="true">TEST</span>
          <div><strong>Test card ending 4242</strong><span className="ws-muted">{CUSTOMER.name} · Default</span></div>
        </div>
      </div>
      <p className="ws-fine"><Icon name="lock" />This practice shop never asks for real card numbers. Every order is paid with the test card; the payment provider can be told to decline it from the back office.</p>
    </>
  )
}

const DETAIL_FIELDS = [['name', 'Full name', 'name', 'text'], ['phone', 'Phone', 'tel', 'tel']]

function DetailsForm({ profile, onSave, saving }) {
  const [form, setForm] = useState({ name: profile.name ?? '', phone: profile.phone ?? '' })
  const [tried, setTried] = useState(false)
  const bad = tried && !form.name.trim()
  return (
    <form
      className="ws-panel ws-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        setTried(true)
        if (form.name.trim()) onSave({ name: form.name.trim(), phone: form.phone.trim(), street: profile.street ?? '', city: profile.city ?? '' })
      }}
    >
      {DETAIL_FIELDS.map(([key, label, auto, type]) => (
        <div key={key} className={`ws-field${key === 'name' && bad ? ' is-bad' : ''}`}>
          <label htmlFor={`me-${key}`}>{label}</label>
          <input id={`me-${key}`} type={type} value={form[key]} autoComplete={auto} aria-invalid={(key === 'name' && bad) || undefined} aria-describedby={key === 'name' && bad ? 'me-name-err' : undefined} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
          {key === 'name' && bad && <p className="ws-field-note is-bad" id="me-name-err"><Icon name="alert" />Enter your name</p>}
        </div>
      ))}
      <div className="ws-field">
        <label htmlFor="me-email">Email</label>
        <input id="me-email" value={profile.email ?? CUSTOMER.email} readOnly aria-describedby="me-email-note" />
        <p className="ws-field-note" id="me-email-note">Your sign-in email can’t be changed here.</p>
      </div>
      <div className="ws-form-actions"><button type="submit" className="ws-btn is-primary" disabled={saving}>{saving ? <><span className="ws-spinner" aria-hidden="true" />Saving…</> : 'Save changes'}</button></div>
    </form>
  )
}

export function Details({ profile, failure, saved, pending, onSave, onLoad }) {
  return (
    <>
      <h1 className="ws-h1" tabIndex={-1}>Account details</h1>
      {saved && <div className="ws-alert is-ok" role="status"><Icon name="check" /><p>Saved. Your account is up to date.</p></div>}
      {failure && <Failure title="We couldn’t reach your account" failure={failure} onRetry={onLoad} busy={pending != null} />}
      {pending === 'profile' && <Skeleton label="Loading your account" />}
      {profile && pending !== 'profile' && <DetailsForm key={JSON.stringify(profile)} profile={profile} onSave={onSave} saving={pending === 'updateProfile'} />}
      {profile?.points != null && <p className="ws-muted">Brightmart Rewards: {profile.tier ?? 'Member'}, {Number(profile.points).toLocaleString('en-GB')} points.</p>}
    </>
  )
}
