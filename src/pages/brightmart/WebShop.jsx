// The Brightmart web shop as its customer sees it: a pretend external website in a browser window. It owns only what
// the customer is looking at; every call to the shop's API goes through onAction, which returns the shopCall result.
import { useEffect, useRef, useState } from 'react'
import { CUSTOMER, PRODUCT } from '../../lab/brightmart-shop.js'
import './webshop.css'

const HOST = 'shop.brightmart.example'
const MAX_QTY = 10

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
      <path d="M94 46 L104 40 V140 L94 148 Z" fill="#175c46" />
      <rect x="28" y="46" width="66" height="102" fill="#fbf6ea" />
      <rect x="28" y="96" width="66" height="52" fill="#1f7a5c" />
      <text x="61" y="64" textAnchor="middle" fontSize="9" fontWeight="700" fill="#1f7a5c">Brightmart</text>
      <text x="61" y="82" textAnchor="middle" fontSize="17" fontWeight="800" fill="#22302b">OAT</text>
      <text x="61" y="93" textAnchor="middle" fontSize="9" fill="#22302b">MILK</text>
      <g stroke="#f0c75e" strokeWidth="2" fill="#f0c75e">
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

function Failure({ title, status, onRetry, busy }) {
  return (
    <div className="ws-error" role="alert">
      <strong>{title}</strong>
      <span>Please try again in a moment.</span>
      <small>{status ? `Error: HTTP ${status}` : 'Error: no response'}</small>
      <button type="button" className="ws-btn ws-btn-quiet" onClick={onRetry} disabled={busy}>Try again</button>
    </div>
  )
}

function Quantity({ value, onChange, disabled }) {
  return (
    <div className="ws-qty" role="group" aria-label="Quantity">
      <button type="button" onClick={() => onChange(value - 1)} disabled={disabled || value <= 1} aria-label="One less">−</button>
      <output aria-live="polite">{value}</output>
      <button type="button" onClick={() => onChange(value + 1)} disabled={disabled || value >= MAX_QTY} aria-label="One more">+</button>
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
  const heading = useRef(null)
  const moved = useRef(false)

  // after the customer moves to another page, a keyboard or screen reader starts at its heading
  useEffect(() => {
    if (moved.current) heading.current?.focus()
  }, [page])

  const go = (next) => {
    moved.current = true
    setError(null)
    setPage(next)
  }

  // an answer counts only when it is a success with a body the shop can read
  const call = (op) => {
    const result = onAction(op)
    const ok = Boolean(result?.ok && result.data)
    setError(ok ? null : { type: op.type, status: result?.status ?? 0 })
    return ok ? result.data : null
  }

  const view = () => {
    go('product')
    setProduct(call({ type: 'product' }))
  }

  const addToCart = () => {
    setCartQty(qty)
    go('cart')
  }

  const pay = () => {
    const data = call({ type: 'checkout', qty: cartQty })
    if (!data) return
    setOrder({ ...data, qty: cartQty, name, total: price == null ? null : money(price * cartQty, product.currency) })
    setTracking(null)
    setCartQty(0)
    setQty(1)
    go('confirmation')
  }

  const track = () => {
    go('tracking')
    setTracking(call({ type: 'tracking', orderId: order.orderId }))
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

  return (
    <div className="ws">
      <div className="ws-chrome">
        <span className="ws-dots" aria-hidden="true"><i /><i /><i /></span>
        <div className="ws-address" aria-label={`Address: https://${HOST}${path}`}>
          <svg viewBox="0 0 12 14" aria-hidden="true"><path d="M3 6V4a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" strokeWidth="1.5" /><rect x="1" y="6" width="10" height="7" rx="1.5" fill="currentColor" /></svg>
          <span><b>{HOST}</b>{path}</span>
        </div>
      </div>

      <div className="ws-site">
        <header className="ws-header">
          <button type="button" className="ws-logo" onClick={() => go('home')}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#1f7a5c" /><circle cx="12" cy="12" r="4.5" fill="#f0c75e" /></svg>
            Brightmart
          </button>
          <nav aria-label="Shop">
            {order && <button type="button" className="ws-link" onClick={() => go('confirmation')}>My order</button>}
            <button type="button" className="ws-link" onClick={() => go('cart')}>
              Cart <span className="ws-count" aria-label={`${cartQty} items`}>{cartQty}</span>
            </button>
          </nav>
        </header>

        <main className="ws-main" aria-busy={busy}>
          {page === 'home' && (
            <>
              <div className="ws-hero">
                {title('Fresh groceries, to your door')}
                <p>Order today from your neighbourhood Brightmart.</p>
              </div>
              <article className="ws-card ws-product-card">
                <div className="ws-picture"><Carton /></div>
                <div>
                  <h3>{PRODUCT.name}</h3>
                  <p className="ws-muted">Dairy-free drink, 1 litre carton</p>
                  <button type="button" className="ws-btn" onClick={view} disabled={busy}>View<span className="ws-sr"> {PRODUCT.name}</span></button>
                </div>
              </article>
            </>
          )}

          {page === 'product' && (
            <>
              <button type="button" className="ws-link ws-back" onClick={() => go('home')}>← All products</button>
              {failed('product') && <>{title('Product')}<Failure title="We couldn't load this product" status={error.status} onRetry={view} busy={busy} /></>}
              {product && (
                <div className="ws-detail">
                  <div className="ws-picture"><Carton /></div>
                  <div className="ws-stack">
                    {title(name)}
                    <p className="ws-muted">Article {product.sku ?? PRODUCT.sku}</p>
                    <p className="ws-price">
                      {price == null ? 'Price not available' : <>{money(price, product.currency)} <span>{product.currency}</span></>}
                    </p>
                    <p className={`ws-stock ${stock === true ? 'is-in' : 'is-out'}`}>
                      {stock === true ? 'In stock' : stock === false ? 'Out of stock' : 'Availability not known'}
                    </p>
                    <Quantity value={qty} onChange={setQty} disabled={busy} />
                    <button type="button" className="ws-btn" onClick={addToCart} disabled={busy || price == null || stock !== true}>Add to cart</button>
                  </div>
                </div>
              )}
              {!product && !failed('product') && <>{title('Product')}<p className="ws-muted">Loading…</p></>}
            </>
          )}

          {page === 'cart' && (
            <>
              {title('Your cart')}
              {cartQty > 0 ? (
                <div className="ws-card ws-stack">
                  <div className="ws-line">
                    <div className="ws-thumb"><Carton /></div>
                    <div className="ws-grow">
                      <strong>{name}</strong>
                      <div className="ws-muted">{money(price, product.currency)} each</div>
                    </div>
                    <strong>{money(price * cartQty, product.currency)}</strong>
                  </div>
                  <div className="ws-row">
                    <Quantity value={cartQty} onChange={setCartQty} disabled={busy} />
                    <button type="button" className="ws-link" onClick={() => setCartQty(0)} disabled={busy}>Remove</button>
                  </div>
                  <div className="ws-total"><span>Total</span><span>{money(price * cartQty, product.currency)}</span></div>
                  <button type="button" className="ws-btn" onClick={() => go('checkout')} disabled={busy}>Go to checkout</button>
                </div>
              ) : (
                <div className="ws-card ws-stack">
                  <p>Your cart is empty.</p>
                  <button type="button" className="ws-btn" onClick={() => go('home')}>Continue shopping</button>
                </div>
              )}
            </>
          )}

          {page === 'checkout' && (
            <>
              <button type="button" className="ws-link ws-back" onClick={() => go('cart')}>← Back to cart</button>
              {title('Checkout')}
              <section className="ws-card">
                <h3>Signed in as</h3>
                <p><strong>{CUSTOMER.name}</strong></p>
                <p className="ws-muted">{CUSTOMER.email}</p>
              </section>
              <section className="ws-card">
                <h3>Payment</h3>
                <div className="ws-pay">
                  <span>•••• •••• •••• 4242</span>
                  <em>Test card</em>
                </div>
                <p className="ws-muted">A fixed pretend card. No real money is involved.</p>
              </section>
              <section className="ws-card ws-stack">
                <div className="ws-total"><span>{cartQty} × {name}</span><span>{money(price * cartQty, product?.currency)}</span></div>
                {failed('checkout') && <Failure title="We couldn't complete your order" status={error.status} onRetry={pay} busy={busy} />}
                <button type="button" className="ws-btn" onClick={pay} disabled={busy || cartQty < 1}>
                  {busy ? 'Please wait…' : `Pay ${money(price * cartQty, product?.currency)}`}
                </button>
              </section>
            </>
          )}

          {page === 'confirmation' && order && (
            <>
              <div className="ws-done" aria-hidden="true">✓</div>
              {title('Thank you for your order')}
              <section className="ws-card ws-stack">
                <dl>
                  <dt>Order</dt><dd>{order.orderId}</dd>
                  <dt>Status</dt><dd>{words(order.status)}</dd>
                  <dt>Tracking number</dt><dd>{order.trackingId ?? 'Not known yet'}</dd>
                  <dt>Items</dt><dd>{order.qty} × {order.name}</dd>
                  {order.total && <><dt>Total</dt><dd>{order.total}</dd></>}
                </dl>
                <button type="button" className="ws-btn" onClick={track} disabled={busy}>Track order</button>
              </section>
            </>
          )}

          {page === 'tracking' && order && (
            <>
              <button type="button" className="ws-link ws-back" onClick={() => go('confirmation')}>← Order {order.orderId}</button>
              {title('Track your order')}
              {failed('tracking') && <Failure title="We couldn't get your tracking" status={error.status} onRetry={track} busy={busy} />}
              {tracking && (
                <section className="ws-card ws-stack">
                  <dl>
                    <dt>Status</dt><dd><strong>{words(tracking.status)}</strong></dd>
                    <dt>Expected arrival</dt><dd>{day(tracking.eta)}</dd>
                    <dt>Tracking number</dt><dd>{tracking.trackingId ?? order.trackingId}</dd>
                    <dt>Order</dt><dd>{tracking.orderId ?? order.orderId}</dd>
                  </dl>
                  <button type="button" className="ws-btn ws-btn-quiet" onClick={track} disabled={busy}>Refresh</button>
                </section>
              )}
            </>
          )}
        </main>

        <footer className="ws-footer">Brightmart is a made-up shop for practice.</footer>
      </div>
    </div>
  )
}
