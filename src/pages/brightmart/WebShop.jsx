// The Brightmart web shop as its customer sees it: a pretend external website in a browser window. It owns only what
// the customer is looking at; every call to the shop's API goes through onAction, which returns the shopCall result.
import { useEffect, useRef, useState } from 'react'
import { CUSTOMER, PRODUCT } from '../../lab/brightmart-shop.js'
import './webshop.css'

const HOST = 'shop.brightmart.example'
const MAX_QTY = 10
const PENDING_MS = 400 // long enough to see that the shop is waiting for its API
const CATEGORIES = ['Fruit & veg', 'Bakery', 'Household'] // on the menu like any grocer's, but this shop has nothing in them yet

function money(amount, currency) {
  try {
    return new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(amount)
  } catch {
    return `${amount} ${currency ?? ''}`.trim()
  }
}

// IN_TRANSIT -> In transit
const words = (code) => (code ? String(code).replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) : 'Not known')

function day(iso) {
  const date = new Date(iso)
  if (!iso || Number.isNaN(date.getTime())) return iso || 'Not known'
  return date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

function Carton() {
  return (
    <svg className="ws-carton" viewBox="0 0 120 160" role="img" aria-label="A carton of oat milk">
      <ellipse cx="62" cy="150" rx="42" ry="6" fill="#000" opacity="0.1" />
      <path d="M28 46 L44 20 H82 L94 46 Z" fill="#e9dfc8" />
      <path d="M82 20 L94 46 L104 40 L90 17 Z" fill="#d3c6a8" />
      <rect x="44" y="12" width="38" height="9" rx="2" fill="#d3c6a8" />
      <path d="M94 46 L104 40 V140 L94 148 Z" fill="#084c3b" />
      <rect x="28" y="46" width="66" height="102" fill="#fbf6ea" />
      <rect x="28" y="96" width="66" height="52" fill="#0b6b53" />
      <text x="61" y="64" textAnchor="middle" fontSize="9" fontWeight="700" fill="#0b6b53">Brightmart</text>
      <text x="61" y="82" textAnchor="middle" fontSize="17" fontWeight="800" fill="#22302b">OAT</text>
      <text x="61" y="93" textAnchor="middle" fontSize="9" fill="#22302b">MILK</text>
      <g stroke="#f2b705" strokeWidth="2" fill="#f2b705">
        <path d="M61 136 V108" fill="none" />
        {[112, 120, 128].map((y) => (
          <g key={y} stroke="none">
            <ellipse cx="55" cy={y} rx="6" ry="3" transform={`rotate(35 55 ${y})`} />
            <ellipse cx="67" cy={y} rx="6" ry="3" transform={`rotate(-35 67 ${y})`} />
          </g>
        ))}
      </g>
      <text x="61" y="144" textAnchor="middle" fontSize="8" fill="#fff">1 L</text>
    </svg>
  )
}

const ICONS = {
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" /></>,
  cart: <><path d="M3 4h2l2.4 11h10.2L20 8H6" /><circle cx="9" cy="20" r="1.4" /><circle cx="17" cy="20" r="1.4" /></>,
  truck: <><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7" /><circle cx="7" cy="18" r="1.8" /><circle cx="17" cy="18" r="1.8" /></>,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  alert: <><path d="M12 4 2.5 20h19z" /><path d="M12 10v4M12 17v.5" /></>,
  minus: <path d="M5 12h14" />,
  plus: <path d="M12 5v14M5 12h14" />,
  chevron: <path d="m9 6 6 6-6 6" />,
}

function Icon({ name }) {
  return <svg className="ws-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{ICONS[name]}</svg>
}

function Skeleton({ label, picture = false }) {
  return (
    <div className={picture ? 'ws-skeleton ws-detail' : 'ws-skeleton'} role="status">
      <span className="ws-sr">{label}</span>
      {picture && <div className="ws-bone is-picture" />}
      <div className="ws-stack">
        <div className="ws-bone is-title" />
        <div className="ws-bone" />
        <div className="ws-bone is-short" />
        <div className="ws-bone is-button" />
      </div>
    </div>
  )
}

function Badge({ tone, children }) {
  return <span className={`ws-badge is-${tone}`}>{children}</span>
}

function Steps({ current }) {
  return (
    <ol className="ws-steps" aria-label="Checkout progress">
      {['Cart', 'Checkout', 'Confirmation'].map((label, i) => (
        <li key={label} className={i < current ? 'is-done' : i === current ? 'is-now' : ''} aria-current={i === current ? 'step' : undefined}>
          <span className="ws-step-dot">{i < current ? <Icon name="check" /> : i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  )
}

// the shop charges the item price times the quantity: nothing is added for delivery, and the price includes VAT
function Summary({ amount, currency, children }) {
  return (
    <section className="ws-card ws-stack" aria-label="Order summary">
      <h3>Order summary</h3>
      <dl className="ws-sums">
        <dt>Subtotal</dt><dd>{money(amount, currency)}</dd>
        <dt>Delivery</dt><dd>No extra charge</dd>
        <dt>VAT</dt><dd>Included</dd>
        <dt className="ws-grand">Total</dt><dd className="ws-grand">{money(amount, currency)}</dd>
      </dl>
      {children}
    </section>
  )
}

// built only from what the tracking call answered: a step is marked when the status says it happened
function Timeline({ status }) {
  const now = { IN_TRANSIT: 1, DELIVERED: 2 }[status] ?? 0
  return (
    <ol className="ws-timeline" aria-label="Delivery progress">
      {['Order placed', 'In transit', 'Delivered'].map((label, i) => {
        const state = i === 0 || i < now || status === 'DELIVERED' ? 'done' : i === now ? 'now' : 'next'
        return (
          <li key={label} className={`is-${state}`} aria-current={i === now ? 'step' : undefined}>
            <span className="ws-step-dot">{state === 'done' && <Icon name="check" />}{state === 'now' && <Icon name="truck" />}</span>
            <span>{label}<span className="ws-sr">{{ done: ', done', now: ', current', next: ', not reached' }[state]}</span></span>
          </li>
        )
      })}
    </ol>
  )
}

function Failure({ title, status, onRetry, busy }) {
  return (
    <div className="ws-error" role="alert">
      <Icon name="alert" />
      <div>
        <strong>{title}</strong>
        <span>Please try again in a moment.</span>
        <small>{status ? `Error: HTTP ${status}` : 'Error: no response'}</small>
        <button type="button" className="ws-btn ws-btn-quiet" onClick={onRetry} disabled={busy}>Try again</button>
      </div>
    </div>
  )
}

function Quantity({ value, onChange, disabled }) {
  return (
    <div className="ws-qty" role="group" aria-label="Quantity">
      <button type="button" onClick={() => onChange(value - 1)} disabled={disabled || value <= 1} aria-label="One less"><Icon name="minus" /></button>
      <output aria-live="polite">{value}</output>
      <button type="button" onClick={() => onChange(value + 1)} disabled={disabled || value >= MAX_QTY} aria-label="One more"><Icon name="plus" /></button>
    </div>
  )
}

export default function WebShop({ onAction, busy = false }) {
  const [page, setPage] = useState('home')
  const [product, setProduct] = useState(null)
  const [qty, setQty] = useState(1)
  const [cartQty, setCartQty] = useState(0)
  const [order, setOrder] = useState(null)
  const [tracking, setTracking] = useState(null)
  const [error, setError] = useState(null) // { type, status }
  const [pending, setPending] = useState(null) // the type of the call the customer is waiting for
  const heading = useRef(null)
  const timer = useRef(null)
  const moved = useRef(false)

  // after the customer moves to another page, or an answer arrives, a keyboard or screen reader starts at its heading
  useEffect(() => {
    if (moved.current && !pending) heading.current?.focus()
  }, [page, pending])

  useEffect(() => () => clearTimeout(timer.current), [])

  const waiting = busy || pending != null // nothing else can be clicked until the answer is shown

  const go = (next) => {
    moved.current = true
    setError(null)
    setPage(next)
  }

  // The call is made at once and the shop shows its answer a moment later.
  // An answer counts only when it is a success with a body the shop can read
  const call = (op, show) => {
    moved.current = true
    setError(null)
    setPending(op.type)
    const result = onAction(op)
    const ok = Boolean(result?.ok && result.data)
    timer.current = setTimeout(() => {
      setPending(null)
      if (!ok) setError({ type: op.type, status: result?.status ?? 0 })
      show(ok ? result.data : null)
    }, PENDING_MS)
  }

  const view = () => {
    go('product')
    call({ type: 'product' }, setProduct)
  }

  const addToCart = () => {
    setCartQty(qty)
    go('cart')
  }

  const pay = () => {
    const count = cartQty
    call({ type: 'checkout', qty: count }, (data) => {
      if (!data) return
      setOrder({ ...data, qty: count, name, unit: price, currency: product?.currency })
      setTracking(null)
      setCartQty(0)
      setQty(1)
      go('confirmation')
    })
  }

  const track = () => {
    go('tracking')
    call({ type: 'tracking', orderId: order.orderId }, setTracking)
  }

  const name = product?.name ?? PRODUCT.name
  const price = typeof product?.price === 'number' ? product.price : null
  const stock = product?.available
  const path = {
    home: '/',
    product: `/products/${PRODUCT.sku}`,
    cart: '/cart',
    checkout: '/checkout',
    confirmation: `/orders/${order?.orderId}`,
    tracking: `/orders/${order?.orderId}/tracking`,
  }[page]
  const failed = (type) => error?.type === type
  const title = (text) => <h2 ref={heading} tabIndex={-1}>{text}</h2>
  const sku = product?.sku ?? PRODUCT.sku
  const locked = pending != null
  const trail = {
    home: [],
    product: [['Drinks'], [name]],
    cart: [['Cart']],
    checkout: [['Cart', 'cart'], ['Checkout']],
    confirmation: [['My order']],
    tracking: [['My order', 'confirmation'], ['Tracking']],
  }[page]

  return (
    <div className="ws">
      <div className="ws-chrome">
        <span className="ws-dots" aria-hidden="true"><i /><i /><i /></span>
        <div className="ws-address" aria-label={`Address: https://${HOST}${path}`}>
          <Icon name="lock" />
          <span><b>{HOST}</b>{path}</span>
        </div>
      </div>

      <div className="ws-site">
        <header className="ws-header">
          <button type="button" className="ws-logo" onClick={() => go('home')} disabled={locked}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect width="24" height="24" rx="6" fill="#0b6b53" /><circle cx="12" cy="12" r="5" fill="#f2b705" /></svg>
            Brightmart
          </button>
          <div className="ws-search">
            <Icon name="search" />
            <input type="search" disabled placeholder="Search is unavailable" aria-label="Search products (unavailable)" />
          </div>
          <div className="ws-account">
            <Icon name="user" />
            <span><span className="ws-sr">Signed in as </span>{CUSTOMER.name}</span>
          </div>
          <button type="button" className="ws-cart" onClick={() => go('cart')} disabled={locked}>
            <span className="ws-cart-icon"><Icon name="cart" /><span className="ws-count" aria-label={`${cartQty} items`}>{cartQty}</span></span>
            <span className="ws-cart-label">Cart</span>
          </button>
        </header>

        <nav className="ws-nav" aria-label="Shop">
          <button type="button" onClick={() => go('home')} disabled={locked} aria-current={page === 'home' || page === 'product' ? 'true' : undefined}>All products</button>
          {CATEGORIES.map((c) => <button key={c} type="button" className="ws-nav-off" disabled title="Not available in this shop yet">{c}</button>)}
          {order && (
            <button type="button" className="ws-nav-order" onClick={() => go('confirmation')} disabled={locked} aria-current={page === 'confirmation' || page === 'tracking' ? 'true' : undefined}>My order</button>
          )}
        </nav>

        <main className="ws-main" aria-busy={waiting}>
          {trail.length > 0 && (
            <nav className="ws-crumbs" aria-label="Breadcrumb">
              <ol>
                <li><button type="button" onClick={() => go('home')} disabled={locked}>Home</button></li>
                {trail.map(([label, to], i) => (
                  <li key={label}>
                    <Icon name="chevron" />
                    {to ? <button type="button" onClick={() => go(to)} disabled={locked}>{label}</button> : <span aria-current={i === trail.length - 1 ? 'page' : undefined}>{label}</span>}
                  </li>
                ))}
              </ol>
            </nav>
          )}

          {page === 'home' && (
            <>
              <div className="ws-hero">
                {title('Fresh groceries, to your door')}
                <p>Order today from your neighbourhood Brightmart.</p>
              </div>
              <h3>Drinks</h3>
              <div className="ws-grid">
                <article className="ws-card ws-tile">
                  <div className="ws-picture"><Carton /></div>
                  <h4>{PRODUCT.name}</h4>
                  <p className="ws-muted">Dairy-free drink, 1 litre carton</p>
                  <button type="button" className="ws-btn" onClick={view} disabled={waiting}>View product<span className="ws-sr">: {PRODUCT.name}</span></button>
                </article>
              </div>
            </>
          )}

          {page === 'product' && (
            <>
              {pending === 'product' && <>{title('Product')}<Skeleton label="Loading the product" picture /></>}
              {failed('product') && <>{title('Product')}<Failure title="We couldn't load this product" status={error.status} onRetry={view} busy={waiting} /></>}
              {!locked && product && (
                <div className="ws-detail">
                  <div className="ws-picture is-large"><Carton /></div>
                  <div className="ws-stack">
                    <div>
                      {title(name)}
                      <p className="ws-muted">SKU {sku}</p>
                    </div>
                    <p className="ws-price">
                      {price == null ? 'Price not available' : <>{money(price, product.currency)} <span>{product.currency}, VAT included</span></>}
                    </p>
                    <Badge tone={stock === true ? 'ok' : stock === false ? 'warn' : 'neutral'}>
                      {stock === true ? 'In stock' : stock === false ? 'Out of stock' : 'Availability not known'}
                    </Badge>
                    <div className="ws-buy">
                      <Quantity value={qty} onChange={setQty} disabled={waiting} />
                      <button type="button" className="ws-btn" onClick={addToCart} disabled={waiting || price == null || stock !== true}>
                        <Icon name="cart" />Add to cart
                      </button>
                    </div>
                    <div className="ws-note"><Icon name="truck" /><span><strong>Home delivery</strong>Follow your parcel from your order page.</span></div>
                  </div>
                </div>
              )}
            </>
          )}

          {page === 'cart' && (
            <>
              {title('Your cart')}
              {cartQty > 0 ? (
                <div className="ws-columns">
                  <div className="ws-card">
                    <table className="ws-table">
                      <caption className="ws-sr">Items in your cart</caption>
                      <thead>
                        <tr><th scope="col">Item</th><th scope="col">Quantity</th><th scope="col">Total</th></tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td>
                            <div className="ws-item">
                              <div className="ws-thumb"><Carton /></div>
                              <div>
                                <strong>{name}</strong>
                                <div className="ws-muted">SKU {sku}</div>
                                <div className="ws-muted">{money(price, product?.currency)} each</div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <Quantity value={cartQty} onChange={setCartQty} disabled={waiting} />
                            <button type="button" className="ws-link" onClick={() => setCartQty(0)} disabled={waiting}>Remove<span className="ws-sr"> {name}</span></button>
                          </td>
                          <td className="ws-amount">{money(price * cartQty, product?.currency)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <Summary amount={price * cartQty} currency={product?.currency}>
                    <button type="button" className="ws-btn" onClick={() => go('checkout')} disabled={waiting}>Go to checkout</button>
                  </Summary>
                </div>
              ) : (
                <div className="ws-card ws-empty">
                  <Icon name="cart" />
                  <p>Your cart is empty.</p>
                  <button type="button" className="ws-btn" onClick={() => go('home')}>Continue shopping</button>
                </div>
              )}
            </>
          )}

          {page === 'checkout' && (
            <>
              <Steps current={1} />
              {title('Checkout')}
              <div className="ws-columns">
                <div className="ws-stack">
                  <section className="ws-card ws-stack">
                    <h3><span className="ws-num">1</span>Delivery</h3>
                    <dl className="ws-facts">
                      <dt>Method</dt><dd>Home delivery</dd>
                      <dt>Recipient</dt><dd>{CUSTOMER.name}</dd>
                      <dt>Contact</dt><dd>{CUSTOMER.email}</dd>
                    </dl>
                  </section>
                  <section className="ws-card ws-stack">
                    <h3><span className="ws-num">2</span>Payment</h3>
                    <div className="ws-pay">
                      <span>•••• •••• •••• 4242</span>
                      <Badge tone="warn">Test card</Badge>
                    </div>
                    <p className="ws-muted">A fixed pretend card. No real money is involved.</p>
                  </section>
                  <section className="ws-card ws-stack">
                    <h3><span className="ws-num">3</span>Review</h3>
                    <div className="ws-item">
                      <div className="ws-thumb"><Carton /></div>
                      <div>
                        <strong>{name}</strong>
                        <div className="ws-muted">Quantity {cartQty}, {money(price, product?.currency)} each</div>
                      </div>
                    </div>
                  </section>
                </div>
                <Summary amount={price * cartQty} currency={product?.currency}>
                  {failed('checkout') && <Failure title="We couldn't complete your order" status={error.status} onRetry={pay} busy={waiting} />}
                  <button type="button" className="ws-btn" onClick={pay} disabled={waiting || cartQty < 1}>
                    {waiting ? <><span className="ws-spinner" aria-hidden="true" />Please wait…</> : <><Icon name="lock" />Pay {money(price * cartQty, product?.currency)}</>}
                  </button>
                  <span className="ws-sr" role="status">{pending === 'checkout' ? 'Placing your order' : ''}</span>
                </Summary>
              </div>
            </>
          )}

          {page === 'confirmation' && order && (
            <>
              <Steps current={2} />
              <div className="ws-done">
                <span className="ws-done-mark"><Icon name="check" /></span>
                <div>
                  {title('Thank you for your order')}
                  <p className="ws-muted">Order {order.orderId}</p>
                </div>
              </div>
              <section className="ws-card ws-stack">
                <h3>Order summary</h3>
                <dl className="ws-facts">
                  <dt>Order</dt><dd>{order.orderId}</dd>
                  <dt>Status</dt><dd><Badge tone="ok">{words(order.status)}</Badge></dd>
                  <dt>Tracking number</dt><dd>{order.trackingId ?? 'Not known yet'}</dd>
                  <dt>Items</dt><dd>{order.qty} × {order.name}</dd>
                  {order.unit != null && <><dt>Delivery</dt><dd>No extra charge</dd><dt className="ws-grand">Total (VAT included)</dt><dd className="ws-grand">{money(order.unit * order.qty, order.currency)}</dd></>}
                </dl>
                <button type="button" className="ws-btn" onClick={track} disabled={waiting}><Icon name="truck" />Track order</button>
              </section>
            </>
          )}

          {page === 'tracking' && order && (
            <>
              {title('Track your order')}
              {pending === 'tracking' && <div className="ws-card"><Skeleton label="Loading your tracking" /></div>}
              {failed('tracking') && <Failure title="We couldn't get your tracking" status={error.status} onRetry={track} busy={waiting} />}
              {!locked && tracking && (
                <section className="ws-card ws-stack">
                  {tracking.status === 'TRACKING_UNAVAILABLE' && (
                    <div className="ws-note is-warn"><Icon name="alert" /><span>Live tracking is unavailable at the moment. Your order is placed; please check again later.</span></div>
                  )}
                  <dl className="ws-facts">
                    <dt>Status</dt><dd><Badge tone={tracking.status === 'TRACKING_UNAVAILABLE' ? 'warn' : 'ok'}>{words(tracking.status)}</Badge></dd>
                    <dt>Expected arrival</dt><dd>{day(tracking.eta)}</dd>
                    <dt>Tracking number</dt><dd>{tracking.trackingId ?? order.trackingId ?? 'Not known yet'}</dd>
                    <dt>Order</dt><dd>{tracking.orderId ?? order.orderId}</dd>
                  </dl>
                  <Timeline status={tracking.status} />
                  <button type="button" className="ws-btn ws-btn-quiet" onClick={track} disabled={waiting}>Refresh</button>
                </section>
              )}
            </>
          )}
        </main>

        <footer className="ws-footer">
          <div>
            <strong>Brightmart</strong>
            <p>Groceries from your neighbourhood store.</p>
          </div>
          <ul>
            <li><Icon name="truck" />Home delivery</li>
            <li><Icon name="lock" />Test payments only</li>
          </ul>
          <p className="ws-legal">© 2026 Brightmart. A made-up shop for practice.</p>
        </footer>
      </div>
    </div>
  )
}
