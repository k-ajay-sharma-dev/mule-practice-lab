// The Brightmart mobile app, drawn as a phone. Like a real app it calls its API when a screen opens. `onAction` makes
// the call and returns the result; `order` is the order placed on the web shop, if any.
import { useEffect, useRef, useState } from 'react'
import { CUSTOMER, PRODUCT } from '../../lab/brightmart-shop.js'
import './mobile.css'

const TABS = [
  ['shop', 'Shop', 'M4 8h16l-1.5 11h-13zM9 8V6a3 3 0 0 1 6 0v2'],
  ['order', 'My order', 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10'],
  ['profile', 'Profile', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0'],
]
const Icon = ({ d }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
)
// where the parcel is, from the status the API returns
const STAGES = ['Order confirmed', 'In transit', 'Delivered']
const STAGE_OF = { IN_TRANSIT: 1, DELIVERED: 2 }
const PENDING_MS = 400
const money = (value, currency) => `${currency === 'EUR' ? '€' : `${currency} `}${Number(value).toFixed(2)}`
const day = (iso) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : 'Not known yet')

export default function MobileApp({ onAction, order }) {
  const [tab, setTab] = useState('shop')
  const [seen, setSeen] = useState({}) // the last answer of each screen
  const [pending, setPending] = useState(null) // the screen that is loading
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  const load = (key, op) => {
    const result = onAction(op)
    // the answer shows after a moment, as it would on a phone network
    setPending(key)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setSeen((s) => ({ ...s, [key]: result }))
      setPending(null)
    }, PENDING_MS)
  }
  const orderOp = () => ({ type: 'tracking', orderId: order.orderId })
  const open = (key) => {
    setTab(key)
    if (key === 'profile') load('profile', { type: 'profile' })
    if (key === 'order' && order) load('order', orderOp())
  }

  const result = seen[tab]
  const data = result?.ok ? result.data : null
  const loading = pending === tab
  const stage = STAGE_OF[data?.status] ?? 0

  return (
    <div className="mb" role="group" aria-label="Brightmart mobile app">
      <div className="mb-status" aria-hidden="true">
        <span>9:41</span>
        <i />
        <span>5G</span>
      </div>
      <header className="mb-top">
        <small>Brightmart</small>
        <b>{TABS.find(([key]) => key === tab)[1]}</b>
      </header>
      <div className="mb-screen" aria-busy={loading}>
        {tab === 'shop' && (
          <div className="mb-card">
            <span className="mb-over">SKU {PRODUCT.sku}</span>
            <b className="mb-title">{PRODUCT.name}</b>
            {data ? (
              <>
                <div className="mb-row">
                  <span className="mb-price">{money(data.price, data.currency)}</span>
                  <span className={`mb-badge${data.available ? '' : ' is-bad'}`}>{data.available ? 'In stock' : 'Out of stock'}</span>
                </div>
                <p className="mb-muted">To order, use the web shop. This app browses and tracks.</p>
              </>
            ) : (
              <p className="mb-muted">View the product to see the price and the stock.</p>
            )}
            <button type="button" className="mb-btn" disabled={loading} onClick={() => load('shop', { type: 'product' })}>
              {data ? 'Refresh' : 'View product'}
            </button>
          </div>
        )}

        {tab === 'order' &&
          (order ? (
            <div className="mb-card">
              <span className="mb-over">Order</span>
              <b className="mb-title">{order.orderId}</b>
              {data && (
                <>
                  {data.status === 'TRACKING_UNAVAILABLE' ? (
                    <p className="mb-badge is-warn">Tracking is not available right now</p>
                  ) : (
                    <ol className="mb-track">
                      {STAGES.map((label, i) => (
                        <li key={label} className={i <= stage ? 'is-done' : ''} aria-current={i === stage ? 'step' : undefined}>
                          {label}
                        </li>
                      ))}
                    </ol>
                  )}
                  <dl>
                    <div>
                      <dt>Expected</dt>
                      <dd>{day(data.eta)}</dd>
                    </div>
                    <div>
                      <dt>Tracking number</dt>
                      <dd>{data.trackingId}</dd>
                    </div>
                  </dl>
                </>
              )}
              <button type="button" className="mb-btn is-quiet" disabled={loading} onClick={() => load('order', orderOp())}>
                Refresh
              </button>
            </div>
          ) : (
            <div className="mb-empty">
              <Icon d={TABS[1][2]} />
              <b>No order yet</b>
              <p>Place an order on the web shop and it appears here.</p>
            </div>
          ))}

        {tab === 'profile' && (
          <>
            <div className="mb-card mb-person">
              <span className="mb-avatar" aria-hidden="true">
                {CUSTOMER.name.split(' ').map((w) => w[0]).join('')}
              </span>
              <div>
                <b className="mb-title">{data?.name ?? CUSTOMER.name}</b>
                <p className="mb-muted">{CUSTOMER.email}</p>
              </div>
            </div>
            {data && (
              <div className="mb-loyalty">
                <span>{data.tier} member</span>
                <b>{Number(data.points).toLocaleString('en-GB')}</b>
                <span>loyalty points</span>
              </div>
            )}
            <button type="button" className="mb-btn is-quiet" disabled={loading} onClick={() => load('profile', { type: 'profile' })}>
              Refresh
            </button>
          </>
        )}

        {loading && <p className="mb-spin" role="status">Loading</p>}
        {!loading && result && !result.ok && (
          <p className="mb-error" role="alert">
            <b>We couldn't load this</b>
            Please try again in a moment.
            <small>Error: HTTP {result.status || 'none'}</small>
          </p>
        )}
      </div>
      <nav className="mb-tabs" aria-label="App sections">
        {TABS.map(([key, label, icon]) => (
          <button key={key} type="button" aria-current={tab === key ? 'page' : undefined} onClick={() => open(key)}>
            <Icon d={icon} />
            {label}
          </button>
        ))}
      </nav>
    </div>
  )
}
