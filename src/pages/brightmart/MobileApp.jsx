// The Brightmart app for phones. Like a real app it calls its API when a screen opens; `onAction` makes the call and
// returns { ok, status, data, step }. orders: the customer's orders (from the app and the website), stock: { sku:
// available }, sor: the back-office data (live names, prices, promotions). In a device frame on a wide screen
// (frame), full screen on a phone. start: the tab it opens on. auth: { state, fail } of the shop's state hook (useShop),
// for the customer sign-in: Orders and Account need a signed-in customer (customer.js), the cart and a guest checkout
// do not. The session is the one of the web shop, so signing in on either signs in both.
import { useEffect, useRef, useState } from 'react'
import NextStep from './NextStep.jsx'
import { CANCELLABLE, CUSTOMER, DEPARTMENTS, departmentOf, FULFILMENT, fulfilmentOf, productOf } from '../../lab/brightmart-shop.js'
import { change, cleanLines, complaint, dayWords, departmentProducts, DepartmentArt, estimate, good, Icon, isClosed, itemCount, keep, kept, LINE_STATES, linesOf, livePromos, Logo, matches, MAX_QTY, money, offerOf, placedOn, plural, ProductArt, short, shown, statusLabel, statusTone, stepsOf, stockNote, storage, STORE, unitPrice, useCall, wayIcon, waysFor, WINDOWS, day } from './shop-parts.jsx'
import { emailOk, LOCK_AFTER, LOCK_MINUTES, PRACTICE_ACCOUNT, RESET_NOTE, signOut, useCustomer, useSignInForm } from './customer.js'
import useDrawerFocus from './useDrawerFocus.js'
import './mobile.css'

const KEY = 'bm.app.cart'
const TABS = [['home', 'Home', 'home'], ['browse', 'Browse', 'search'], ['cart', 'Cart', 'cart'], ['orders', 'Orders', 'receipt'], ['account', 'Account', 'user']]
const ROOT_TITLES = { home: 'Brightmart', browse: 'Browse', cart: 'Cart', orders: 'Orders', account: 'Account' }

// ---------- small parts ----------

function Price({ p, big }) {
  const per = unitPrice(p.unit, p.price)
  return (
    <span className={`mb-price${big ? ' is-big' : ''}`}>
      <b className={p.listPrice ? 'is-sale' : ''}>{money(p.price)}</b>
      {p.listPrice && <s>{money(p.listPrice)}</s>}
      {per && <small>{per}</small>}
    </span>
  )
}

function Stepper({ qty, name, onQty, max = MAX_QTY }) {
  return (
    <span className="mb-stepper" role="group" aria-label={`Quantity of ${name}`}>
      <button type="button" onClick={() => onQty(qty - 1)} aria-label={qty <= 1 ? `Remove ${name}` : `One less ${name}`}><Icon name={qty <= 1 ? 'close' : 'minus'} /></button>
      <output aria-live="polite">{qty}</output>
      <button type="button" onClick={() => onQty(qty + 1)} disabled={qty >= Math.min(max, MAX_QTY)} aria-label={`One more ${name}`}><Icon name="plus" /></button>
    </span>
  )
}

function Trouble({ title, failure, onRetry, busy }) {
  return (
    <div className="mb-alert is-bad" role="alert">
      <Icon name="alert" />
      <div>
        <b>{title}</b>
        <p>{failure?.message ?? 'Something went wrong. Please try again.'}</p>
        <small>Reference: HTTP {failure?.status || 'no response'}</small>
        {onRetry && <button type="button" className="mb-btn is-quiet is-sm" onClick={onRetry} disabled={busy}>Try again</button>}
      </div>
    </div>
  )
}

function Empty({ icon, title, text, action, onAction }) {
  return (
    <div className="mb-empty">
      <Icon name={icon} />
      <b>{title}</b>
      {text && <p>{text}</p>}
      {action && <button type="button" className="mb-btn" onClick={onAction}>{action}</button>}
    </div>
  )
}

function Bones({ rows = 3 }) {
  return (
    <div className="mb-group" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="mb-bone" />)}
    </div>
  )
}

function Sheet({ title, onClose, children }) {
  const ref = useRef(null)
  // the focus goes to the sheet, Tab stays in it, and closing gives it back to the control that opened it
  useDrawerFocus(true, ref, { focusPanel: true })
  return (
    <div className="mb-sheet-wrap" onClick={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="mb-sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <span className="mb-grabber" aria-hidden="true" />
        <div className="mb-sheet-head"><b>{title}</b><button type="button" className="mb-icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
        {children}
      </div>
    </div>
  )
}

function Row({ icon, title, note, onClick, badge }) {
  return (
    <li>
      <button type="button" className="mb-row" onClick={onClick}>
        {icon && <span className="mb-row-icon"><Icon name={icon} /></span>}
        <span className="mb-row-text"><b>{title}</b>{note && <small>{note}</small>}</span>
        {badge}
        <Icon name="chevron" className="bm-icon mb-chev" />
      </button>
    </li>
  )
}

// ---------- the app ----------

export default function MobileApp({ onAction, orders = [], stock = {}, sor, frame = true, start = 'home', auth }) {
  const [saved0] = useState(() => kept(KEY, { cart: [], saved: [], fulfilment: 'pickup', substitutions: true, slot: '', promo: '' }))
  const [tab, setTab] = useState(TABS.some(([key]) => key === start) ? start : 'home')
  const [stacks, setStacks] = useState({ home: [], browse: [], cart: [], orders: [], account: [] })
  const [cart, setCart] = useState(() => cleanLines(saved0.cart))
  const [saved, setSaved] = useState(() => (Array.isArray(saved0.saved) ? saved0.saved.filter((s) => productOf(s)) : []))
  const [fulfilment, setFulfilmentRaw] = useState(FULFILMENT.some((f) => f.id === saved0.fulfilment) ? saved0.fulfilment : 'pickup')
  const [substitutions, setSubstitutions] = useState(saved0.substitutions !== false)
  const [slot, setSlot] = useState(saved0.slot ?? '')
  const [promo, setPromo] = useState(saved0.promo ?? '')
  const [query, setQuery] = useState('')
  const [answers, setAnswers] = useState({})
  const [profile, setProfile] = useState(null)
  const [tracking, setTracking] = useState({})
  const [failure, setFailure] = useState(null) // { what, failure }
  const [toast, setToast] = useState(null)
  const [sheet, setSheet] = useState(null) // 'way' | { ask: 'cancel' | 'return', orderId }
  const [placed, setPlaced] = useState(null)
  const [guest, setGuest] = useState({ email: '', street: '', city: '', phone: '' }) // a guest checkout, for this visit
  const customer = useCustomer()
  const me = customer ? profile : null // what the account API answered, for the customer signed in now
  const [pending, call] = useCall(onAction)
  const toastTimer = useRef(null)
  const screenRef = useRef(null)

  useEffect(() => keep(KEY, { cart, saved, fulfilment, substitutions, slot, promo }), [cart, saved, fulfilment, substitutions, slot, promo])
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const stack = stacks[tab]
  const top = stack[stack.length - 1] ?? { screen: tab }
  const busy = pending != null
  const count = itemCount(cart)
  const sums = estimate(cart, fulfilment, promo, sor)
  const say = (text, action, warn = false) => {
    setToast({ text, action, warn })
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 3200)
  }
  const scrollTop = () => setTimeout(() => screenRef.current?.scrollTo?.(0, 0), 0)

  // ---- the calls ----
  const send = (what, op, then) => {
    setFailure(null)
    call(op, (r) => (good(r) ? then(r.data) : setFailure({ what, failure: complaint(r) })))
  }
  const loadProduct = (sku) => send('product', { type: 'product', sku }, (data) => setAnswers((x) => ({ ...x, [sku]: data })))
  const loadProfile = () => customer && send('profile', { type: 'profile' }, setProfile)
  const track = (orderId) => send('tracking', { type: 'tracking', orderId }, (data) => setTracking((x) => ({ ...x, [orderId]: data })))

  // ---- moving around ----
  const arrive = (entry) => {
    setFailure(null)
    if (entry.screen === 'product') loadProduct(entry.id)
    if (entry.screen === 'order') track(entry.id)
    if (['account', 'details', 'addresses'].includes(entry.screen) || (entry.screen === 'checkout' && !me)) loadProfile()
    scrollTop()
  }
  const push = (entry, inTab = tab) => {
    setStacks((s) => ({ ...s, [inTab]: [...s[inTab], entry] }))
    if (inTab !== tab) setTab(inTab)
    arrive(entry)
  }
  const back = () => {
    setFailure(null)
    setStacks((s) => ({ ...s, [tab]: s[tab].slice(0, -1) }))
    scrollTop()
  }
  const openTab = (key) => {
    setFailure(null)
    setSheet(null)
    // tapping the tab you are on goes back to its start
    if (key === tab) setStacks((s) => ({ ...s, [key]: [] }))
    setTab(key)
    if (key === 'account' && (key !== tab || stacks.account.length)) loadProfile()
    scrollTop()
  }
  const reset = (inTab, entries) => {
    setStacks((s) => ({ ...s, [inTab]: entries }))
    setTab(inTab)
  }

  // ---- the cart ----
  const setFulfilment = (f) => {
    setFulfilmentRaw(f)
    setSlot('')
  }
  const onQty = (sku, qty) => setCart((c) => change(c, sku, qty))
  const onAdd = (sku, qty = 1) => {
    const have = cart.find((x) => x.sku === sku)?.qty ?? 0
    setCart((c) => change(c, sku, have + qty))
    setSaved((s) => s.filter((x) => x !== sku))
    say(`${short(shown(sku, answers, stock, sor).name)} added`, 'cart')
  }
  const saveForLater = (sku) => {
    setCart((c) => change(c, sku, 0))
    setSaved((s) => [sku, ...s.filter((x) => x !== sku)])
  }

  const place = () =>
    send('checkout', { type: 'checkout', items: cart, fulfilment, substitutions, ...(sums.promo && { promo: sums.promo }), ...(WINDOWS[fulfilment]?.includes(slot) && { slot }) }, (data) => {
      setPlaced({ ...data, slot, email: customer?.email ?? guest.email.trim() })
      setCart([])
      setPromo('')
      setSlot('')
      reset('cart', [{ screen: 'done', id: data.orderId }])
      scrollTop()
    })
  const modify = (type, orderId) =>
    send(type, { type, orderId }, (data) => {
      setTracking((x) => ({ ...x, [orderId]: undefined }))
      if (data.status === 'REFUND_PENDING') say(`Return started · the ${money(data.refundPending)} refund is delayed, we’ll email you when it goes back`, undefined, true)
      else say(`${type === 'cancel' ? 'Order cancelled' : 'Return started'} · ${money(data.refunded)} refund on its way`)
    })
  const saveGuestAddress = (details, then) => {
    setGuest((g) => ({ ...g, street: details.street, city: details.city, phone: details.phone }))
    then?.()
  }
  const checkoutProfile = customer ? me : guest.street ? { name: 'Guest', ...guest } : null
  const signedIn = () => {
    setProfile(null)
    setStacks((s) => ({ ...s, orders: [], account: [] }))
    say(`Signed in as ${PRACTICE_ACCOUNT.email}`)
    if (tab === 'account') send('profile', { type: 'profile' }, setProfile)
  }
  const leave = () => {
    signOut()
    setProfile(null)
    setTracking({})
    setStacks((s) => ({ ...s, orders: [], account: [] }))
    say('Signed out')
  }
  const saveProfile = (details, then) =>
    send('updateProfile', { type: 'updateProfile', ...details }, (data) => {
      setProfile((p) => ({ ...p, ...data }))
      say('Saved')
      then?.()
    })

  const failed = (what) => (failure?.what === what ? failure.failure : null)
  const title = top.screen === tab ? ROOT_TITLES[tab]
    : { product: short(shown(top.id, answers, stock, sor)?.name ?? ''), list: top.dept ? departmentOf(top.dept)?.name : `“${top.q}”`, checkout: 'Checkout', done: 'Order placed', order: `Order ${top.id}`, details: 'Personal details', addresses: 'Addresses', payment: 'Payment methods', returns: 'Returns' }[top.screen]
  const isRoot = stack.length === 0

  // ---- the screens ----
  const products = (list) => (
    <ul className="mb-list">
      {list.map((sku) => {
        const p = shown(sku, answers, stock, sor)
        const qty = cart.find((x) => x.sku === sku)?.qty
        const note = stockNote(p.left)
        return (
          <li key={sku} className="mb-item">
            <button type="button" className="mb-item-open" onClick={() => push({ screen: 'product', id: sku })}>
              <span className="mb-thumb"><ProductArt product={p} decorative /></span>
              <span className="mb-item-text">
                <b>{short(p.name)}</b>
                <small>{p.unit}</small>
                <Price p={p} />
                {note.tone !== 'ok' && <small className={`mb-stock is-${note.tone}`}>{note.text}</small>}
              </span>
            </button>
            {qty ? <Stepper qty={qty} name={short(p.name)} onQty={(n) => onQty(sku, n)} max={p.left} /> : (
              <button type="button" className="mb-add" onClick={() => onAdd(sku)} disabled={p.left <= 0} aria-label={`Add ${short(p.name)} to cart`}><Icon name="plus" /></button>
            )}
          </li>
        )
      })}
    </ul>
  )
  const rail = (heading, skus) => skus.length > 0 && (
    <section className="mb-section" aria-label={heading}>
      <h2 className="mb-h2">{heading}</h2>
      <ul className="mb-rail">
        {skus.map((sku) => {
          const p = shown(sku, answers, stock, sor)
          const qty = cart.find((x) => x.sku === sku)?.qty
          return (
            <li key={sku} className="mb-tile">
              <button type="button" className="mb-tile-open" onClick={() => push({ screen: 'product', id: sku })}>
                <ProductArt product={p} decorative />
                <Price p={p} />
                <span className="mb-tile-name">{short(p.name)}</span>
              </button>
              {qty ? <Stepper qty={qty} name={short(p.name)} onQty={(n) => onQty(sku, n)} max={p.left} /> : (
                <button type="button" className="mb-btn is-sm is-quiet" onClick={() => onAdd(sku)} disabled={p.left <= 0}>{p.left <= 0 ? 'Sold out' : <><Icon name="plus" />Add<span className="mb-sr"> {short(p.name)}</span></>}</button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )

  const wayChip = (
    <button type="button" className="mb-way-chip" onClick={() => setSheet('way')} aria-haspopup="dialog">
      <Icon name={wayIcon(fulfilment)} />
      <span><small>{fulfilmentOf(fulfilment).name}</small><b>{fulfilment === 'pickup' || fulfilment === 'curbside' ? STORE.name : checkoutProfile?.street ? `${checkoutProfile.street}, ${checkoutProfile.city}` : 'Your address'}</b></span>
      <Icon name="down" />
    </button>
  )

  let body = null
  if (top.screen === 'home') {
    const again = [...new Set([...orders].reverse().flatMap((o) => o.items.map((i) => i.sku)))].filter((sku) => productOf(sku)).slice(0, 8)
    body = (
      <>
        <div className="mb-home-head">
          <p>{customer ? `Hi, ${(me?.name ?? customer.name).split(' ')[0]}` : 'Welcome to Brightmart'}</p>
          {wayChip}
          <button type="button" className="mb-search-fake" onClick={() => { setTab('browse'); setStacks((s) => ({ ...s, browse: [] })) }}><Icon name="search" />Search Brightmart</button>
        </div>
        <ul className="mb-promos" aria-label="Offers">
          {livePromos(sor).map((x) => (
            <li key={x.code}><Icon name="tag" /><span><b>{x.text}</b><small>Code {x.code}</small></span></li>
          ))}
          <li className="is-green"><Icon name="car" /><span><b>Free curbside pickup</b><small>Order by 10pm, collect tomorrow</small></span></li>
        </ul>
        <section className="mb-section" aria-label="Departments">
          <h2 className="mb-h2">Departments</h2>
          <ul className="mb-depts">
            {DEPARTMENTS.map((d) => (
              <li key={d.id}><button type="button" onClick={() => push({ screen: 'list', dept: d.id })}><DepartmentArt id={d.id} /><span>{d.name}</span></button></li>
            ))}
          </ul>
        </section>
        {rail('Buy it again', again)}
        {rail('Fresh this week', [...departmentProducts('fruit-veg'), ...departmentProducts('bakery')].map((p) => p.sku))}
        {rail('Cupboard staples', departmentProducts('pantry').map((p) => p.sku))}
      </>
    )
  }

  if (top.screen === 'browse') {
    const found = matches(query, answers, sor).map((p) => p.sku)
    body = (
      <>
        <div className="mb-searchbar">
          <Icon name="search" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search products" aria-label="Search products" enterKeyHint="search" />
          {query && <button type="button" onClick={() => setQuery('')} aria-label="Clear search"><Icon name="close" /></button>}
        </div>
        {query.trim() ? (
          found.length ? <><p className="mb-count" role="status">{plural(found.length, 'result')}</p>{products(found)}</> : <Empty icon="search" title={`No results for “${query.trim()}”`} text="Check the spelling or browse a department." />
        ) : (
          <ul className="mb-group">
            {DEPARTMENTS.map((d) => (
              <li key={d.id}>
                <button type="button" className="mb-row" onClick={() => push({ screen: 'list', dept: d.id })}>
                  <span className="mb-row-art"><DepartmentArt id={d.id} /></span>
                  <span className="mb-row-text"><b>{d.name}</b><small>{d.blurb}</small></span>
                  <Icon name="chevron" className="bm-icon mb-chev" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </>
    )
  }

  if (top.screen === 'list') body = <ListScreen key={top.dept} dept={top.dept} render={products} answers={answers} stock={stock} sor={sor} />

  if (top.screen === 'product') {
    const p = shown(top.id, answers, stock, sor)
    const ways = waysFor(p, answers[top.id])
    const chosen = ways.find((w) => w.id === fulfilment)
    const inCart = cart.find((x) => x.sku === top.id)?.qty ?? 0
    body = <ProductScreen key={top.id} p={p} ways={ways} chosen={chosen} fulfilment={fulfilment} setFulfilment={setFulfilment} inCart={inCart} loading={pending === 'product' && !answers[top.id]} failure={!answers[top.id] && failed('product')} onRetry={() => loadProduct(top.id)} onAdd={onAdd} />
  }

  if (top.screen === 'cart')
    body = cart.length || saved.length ? (
      <>
        {cart.length > 0 && (
          <>
            <div className="mb-seg" role="radiogroup" aria-label="How do you want your order?">
              {FULFILMENT.map((f) => (
                <button key={f.id} type="button" role="radio" aria-checked={fulfilment === f.id} onClick={() => setFulfilment(f.id)}>
                  <Icon name={wayIcon(f.id)} />{{ delivery: 'Delivery', pickup: 'Pickup', curbside: 'Curbside', ship: 'Parcel' }[f.id]}
                </button>
              ))}
            </div>
            <p className="mb-note-line">{fulfilmentOf(fulfilment).when}</p>
            {sums.chilledForParcel.length > 0 && <div className="mb-alert is-warn" role="alert"><Icon name="alert" /><div><b>Chilled and frozen items can’t go by parcel</b><p>Choose delivery or pickup, or save them for later.</p></div></div>}
            {sums.toFree > 0 && <div className="mb-free"><span>Add <b>{money(sums.toFree)}</b> for free delivery</span><progress max={fulfilmentOf(fulfilment).freeOver} value={sums.subtotal} aria-label="Progress to free delivery" /></div>}
            <ul className="mb-list">
              {cart.map(({ sku, qty }) => {
                const p = shown(sku, answers, stock, sor)
                const parcelOff = fulfilment === 'ship' && p.chilled
                return (
                  <li key={sku} className="mb-item is-line">
                    <button type="button" className="mb-item-open" onClick={() => push({ screen: 'product', id: sku })}>
                      <span className="mb-thumb"><ProductArt product={p} decorative /></span>
                      <span className="mb-item-text">
                        <b>{short(p.name)}</b>
                        <small>{p.unit} · {money(p.price)} each</small>
                        {(qty > p.left || parcelOff) && <small className="mb-stock is-bad">{parcelOff ? 'Can’t go by parcel' : p.left > 0 ? `Only ${p.left} available` : 'Out of stock'}</small>}
                        <b>{money(p.price * qty)}</b>
                      </span>
                    </button>
                    <span className="mb-line-tools">
                      <Stepper qty={qty} name={short(p.name)} onQty={(n) => onQty(sku, n)} />
                      <button type="button" className="mb-link" onClick={() => saveForLater(sku)}>Save for later</button>
                    </span>
                  </li>
                )
              })}
            </ul>
          </>
        )}
        {!cart.length && <Empty icon="cart" title="Your cart is empty" text={`${plural(saved.length, 'item')} saved for later.`} />}
        {saved.length > 0 && (
          <section className="mb-section" aria-label="Saved for later">
            <h2 className="mb-h2">Saved for later</h2>
            <ul className="mb-list">
              {saved.map((sku) => {
                const p = shown(sku, answers, stock, sor)
                return (
                  <li key={sku} className="mb-item">
                    <span className="mb-thumb"><ProductArt product={p} decorative /></span>
                    <span className="mb-item-text"><b>{short(p.name)}</b><Price p={p} /></span>
                    <button type="button" className="mb-btn is-sm is-quiet" onClick={() => onAdd(sku)} disabled={p.left <= 0}>Move to cart</button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
        {cart.length > 0 && (
          <div className="mb-group mb-sums">
            <Sums sums={sums} fulfilment={fulfilment} />
          </div>
        )}
      </>
    ) : (
      <Empty icon="cart" title="Your cart is empty" text="Add something and it waits for you here, on this phone." action="Start shopping" onAction={() => openTab('home')} />
    )

  if (top.screen === 'checkout')
    body = <CheckoutScreen sums={sums} fulfilment={fulfilment} setFulfilment={setFulfilment} slot={slot} setSlot={setSlot} substitutions={substitutions} setSubstitutions={setSubstitutions} promo={promo} setPromo={setPromo} profile={checkoutProfile} pending={pending} profileFailure={customer ? failed('profile') : null} onLoadProfile={loadProfile} onSaveProfile={customer ? saveProfile : saveGuestAddress} refused={failed('checkout')} cart={cart} onQty={onQty} sor={sor} customer={customer} guest={customer ? null : { email: guest.email, setEmail: (email) => setGuest((g) => ({ ...g, email })), onSignIn: () => openTab('account') }} />

  if (top.screen === 'done') {
    const done = placed?.orderId === top.id ? placed : orders.find((o) => o.orderId === top.id)
    const way = fulfilmentOf(done?.fulfilment)
    body = done && (
      <div className="mb-done">
        <span className="mb-done-mark"><Icon name="check" /></span>
        <h2>Thanks! Your order is in</h2>
        <p>Order <b>{done.orderId}</b> · {money(done.total)}</p>
        <div className="mb-group mb-pad">
          <p className="mb-with-icon"><Icon name={wayIcon(way.id)} /><span><b>{way.name}</b><small>{dayWords(way.days)}{done.slot ? `, ${done.slot}` : ''}{way.id === 'pickup' || way.id === 'curbside' ? ` at ${STORE.name}` : ''}</small></span></p>
          <p className="mb-with-icon"><Icon name="bell" /><span><b>We’ll keep you posted</b><small>Confirmation sent to {done.email || customer?.email || CUSTOMER.email}</small></span></p>
        </div>
        <button type="button" className="mb-btn is-block" onClick={() => { reset('cart', []); push({ screen: 'order', id: done.orderId }, 'orders') }}>Track order</button>
        <button type="button" className="mb-btn is-quiet is-block" onClick={() => { reset('cart', []); openTab('home') }}>Keep shopping</button>
      </div>
    )
  }

  if (top.screen === 'orders') body = <OrdersScreen orders={orders} onOpen={(id) => push({ screen: 'order', id })} onShop={() => openTab('home')} />

  if (top.screen === 'order') {
    const order = orders.find((o) => o.orderId === top.id)
    body = order ? <OrderScreen order={order} tracking={tracking[order.orderId]} pending={pending} failure={failed('tracking')} changeFailure={failed('cancel') ?? failed('return')} onTrack={() => track(order.orderId)} onAsk={(ask) => setSheet({ ask, orderId: order.orderId })} onProduct={(sku) => push({ screen: 'product', id: sku }, 'browse')} /> : <Empty icon="receipt" title="Order not found" />
  }

  if (top.screen === 'account') {
    const name = me?.name ?? customer?.name ?? CUSTOMER.name
    body = (
      <>
        <div className="mb-me">
          <span className="mb-avatar" aria-hidden="true">{name.split(' ').map((w) => w[0]).join('').slice(0, 2)}</span>
          <span><b>{name}</b><small>{customer?.email ?? CUSTOMER.email}</small></span>
        </div>
        {pending === 'profile' && !me && <Bones rows={1} />}
        {failed('profile') && <Trouble title="We couldn’t load your account" failure={failed('profile')} onRetry={loadProfile} busy={busy} />}
        {me?.points != null && (
          <div className="mb-rewards">
            <span><small>Brightmart Rewards</small><b>{me.tier ?? 'Member'}</b></span>
            <span><b>{Number(me.points).toLocaleString('en-GB')}</b><small>points</small></span>
          </div>
        )}
        <ul className="mb-group">
          <Row icon="receipt" title="Orders" note={orders.length ? plural(orders.length, 'order') : 'No orders yet'} onClick={() => openTab('orders')} />
          <Row icon="return" title="Returns" onClick={() => push({ screen: 'returns' })} />
          <Row icon="pin" title="Addresses" note={me?.street ? `${me.street}, ${me.city}` : 'Add a delivery address'} onClick={() => push({ screen: 'addresses' })} />
          <Row icon="card" title="Payment methods" note="Test card ending 4242" onClick={() => push({ screen: 'payment' })} />
          <Row icon="user" title="Personal details" onClick={() => push({ screen: 'details' })} />
        </ul>
        <ul className="mb-group">
          <Row icon="store" title="Your store" note={`${STORE.name} · ${STORE.hours}`} onClick={() => setSheet('way')} />
          <Row icon="help" title="Help" note="Call 0800 555 0100" onClick={() => say('Help: call 0800 555 0100')} />
        </ul>
        <button type="button" className="mb-btn is-quiet is-block is-danger-text" onClick={leave}>Sign out</button>
        <p className="mb-fine">Brightmart app · a fictional retailer for practice</p>
      </>
    )
  }

  if (top.screen === 'details' || top.screen === 'addresses')
    body = (
      <>
        {pending === 'profile' && <Bones rows={3} />}
        {failed('profile') && <Trouble title="We couldn’t load your account" failure={failed('profile')} onRetry={loadProfile} busy={busy} />}
        {me && pending !== 'profile' && <ProfileForm key={`${top.screen}-${JSON.stringify(me)}`} kind={top.screen} profile={me} saving={pending === 'updateProfile'} onSave={(d) => saveProfile(d, back)} />}
      </>
    )

  if (top.screen === 'payment')
    body = (
      <>
        <div className="mb-paycard"><span>TEST</span><b>•••• 4242</b><small>{CUSTOMER.name}</small></div>
        <p className="mb-fine">This practice app never asks for real card numbers. Every order is paid with the test card.</p>
      </>
    )

  if (top.screen === 'returns') {
    const can = [...orders].reverse().filter((o) => o.status === 'DELIVERED')
    const done = [...orders].reverse().filter((o) => o.status === 'RETURNED')
    body = (
      <>
        <p className="mb-fine is-top">Return a delivered or collected order for a full refund to your card.</p>
        <h2 className="mb-h2">Ready to return</h2>
        {can.length ? <ul className="mb-group">{can.map((o) => <Row key={o.orderId} icon="receipt" title={`Order ${o.orderId}`} note={`${statusLabel(o)} · ${money(o.total)}`} onClick={() => push({ screen: 'order', id: o.orderId }, 'orders')} />)}</ul> : <p className="mb-fine">Nothing to return right now.</p>}
        <h2 className="mb-h2">Your returns</h2>
        {done.length ? <ul className="mb-group">{done.map((o) => <li key={o.orderId} className="mb-row is-static"><span className="mb-row-text"><b>Order {o.orderId}</b><small>Return {o.returnId ?? ''} · refund {o.refundId ?? 'pending'}</small></span><b>{money(o.total)}</b></li>)}</ul> : <p className="mb-fine">You haven’t returned anything.</p>}
      </>
    )
  }

  // Orders and Account are the customer's own: signed out, their tab asks to sign in first
  const gated = !customer && (tab === 'orders' || tab === 'account')
  if (gated) body = <PhoneSignIn key={tab} auth={auth} why={tab === 'orders' ? 'Sign in to see and track your orders, from the app and the website.' : 'Sign in to see your account, addresses and Rewards points.'} onSignedIn={signedIn} />

  // the bar at the bottom of a screen: checkout and add to cart stay in reach of the thumb
  let bar = null
  if (top.screen === 'cart' && cart.length) bar = <button type="button" className="mb-btn is-block is-big" disabled={sums.chilledForParcel.length > 0} onClick={() => push({ screen: 'checkout' })}>Checkout · {money(sums.total)}</button>
  if (top.screen === 'checkout' && cart.length && !gated) {
    const how = fulfilmentOf(fulfilment)
    const collect = how.id === 'pickup' || how.id === 'curbside'
    const ok = (WINDOWS[how.id].length === 0 || WINDOWS[how.id].includes(slot)) && (collect || Boolean(checkoutProfile?.street) || Boolean(customer && failed('profile'))) && !sums.chilledForParcel.length && (customer || emailOk(guest.email))
    bar = <button type="button" className="mb-btn is-block is-big" disabled={busy || !ok} onClick={place}>{pending === 'checkout' ? <><span className="mb-spinner" aria-hidden="true" />Placing order…</> : ok ? <><Icon name="lock" />Place order · {money(sums.total)}</> : 'Complete the steps above'}</button>
  }

  const order = sheet?.ask && orders.find((o) => o.orderId === sheet.orderId)

  return (
    <div className={`mb${frame ? ' is-framed' : ''}`} role="group" aria-label="Brightmart app">
      {frame && (
        <div className="mb-status" aria-hidden="true">
          <span>9:41</span>
          <i className="mb-island" />
          <span className="mb-status-icons"><b>5G</b><i className="mb-battery" /></span>
        </div>
      )}
      <header className={`mb-nav${isRoot ? ' is-root' : ''}${top.screen === 'home' ? ' is-home' : ''}`}>
        {!isRoot && !gated && <button type="button" className="mb-back" onClick={back}><Icon name="back" /><span>{stack.length > 1 ? 'Back' : ROOT_TITLES[tab]}</span></button>}
        {top.screen === 'home' ? <span className="mb-brand"><Logo />brightmart</span> : <h1 className={isRoot ? 'mb-large' : 'mb-title'}>{gated ? 'Sign in' : title}</h1>}
        {top.screen !== 'cart' && top.screen !== 'checkout' && (
          <button type="button" className="mb-icon-btn mb-nav-cart" onClick={() => openTab('cart')} aria-label={`Cart, ${plural(count, 'item')}`}><Icon name="bag" />{count > 0 && <i>{count}</i>}</button>
        )}
      </header>

      <div className="mb-screen" ref={screenRef} aria-busy={busy}>
        {failure && !['product', 'profile', 'tracking'].includes(failure.what) && (
          <Trouble title={failure.what === 'checkout' ? (failure.failure.declined ? 'Payment declined' : 'We couldn’t place your order') : failure.what === 'cancel' ? 'We couldn’t cancel your order' : failure.what === 'return' ? 'We couldn’t start the return' : failure.what === 'updateProfile' ? 'We couldn’t save your details' : 'Something went wrong'} failure={failure.failure.declined ? { ...failure.failure, message: `${failure.failure.message ?? 'Your bank declined the payment.'} You have not been charged.` } : failure.failure} />
        )}
        {body}
      </div>

      {bar && <div className="mb-bar">{bar}</div>}

      <nav className="mb-tabs" aria-label="App sections">
        {TABS.map(([key, label, icon]) => (
          <button key={key} type="button" aria-current={tab === key ? 'page' : undefined} onClick={() => openTab(key)}>
            <span className="mb-tab-icon"><Icon name={icon} />{key === 'cart' && count > 0 && <i aria-hidden="true">{count}</i>}</span>
            <span>{label}{key === 'cart' && count > 0 && <span className="mb-sr">, {plural(count, 'item')}</span>}</span>
          </button>
        ))}
      </nav>

      {/* the live region is always there, so what comes into it is read out */}
      <div role="status">
        {toast && (
          <div className="mb-toast">
            <Icon name={toast.warn ? 'info' : 'check'} /><span>{toast.text}</span>
            {toast.action === 'cart' && <button type="button" onClick={() => { setToast(null); openTab('cart') }}>View cart</button>}
          </div>
        )}
      </div>

      {sheet === 'way' && (
        <Sheet title="How do you want your order?" onClose={() => setSheet(null)}>
          <ul className="mb-options">
            {FULFILMENT.map((f) => (
              <li key={f.id}>
                <button type="button" aria-pressed={fulfilment === f.id} onClick={() => { setFulfilment(f.id); setSheet(null) }}>
                  <Icon name={wayIcon(f.id)} />
                  <span><b>{f.name}</b><small>{f.when}</small></span>
                  {fulfilment === f.id && <Icon name="check" />}
                </button>
              </li>
            ))}
          </ul>
          <p className="mb-with-icon"><Icon name="store" /><span><b>{STORE.name}</b><small>Store {STORE.id} · {STORE.hours}</small></span></p>
        </Sheet>
      )}
      {order && (
        <Sheet title={sheet.ask === 'cancel' ? 'Cancel this order?' : 'Return this order?'} onClose={() => setSheet(null)}>
          <p className="mb-sheet-text">{sheet.ask === 'cancel' ? `We release your items and refund ${money(order.total)} to your card. This can’t be undone.` : `Returns are for the whole order. We refund ${money(order.total)} once the return is registered.`}</p>
          <button type="button" className="mb-btn is-danger is-block" disabled={busy || offerOf(order, CANCELLABLE) !== sheet.ask} onClick={() => { const { ask, orderId } = sheet; setSheet(null); modify(ask, orderId) }}>{sheet.ask === 'cancel' ? 'Cancel order' : 'Start return'}</button>
          <button type="button" className="mb-btn is-quiet is-block" onClick={() => setSheet(null)}>Keep my order</button>
        </Sheet>
      )}
    </div>
  )
}

// ---------- screens with state of their own ----------

function Sums({ sums, fulfilment }) {
  return (
    <dl className="mb-sum">
      <div><dt>Subtotal</dt><dd>{money(sums.subtotal)}</dd></div>
      {sums.discount > 0 && <div className="is-saving"><dt>Savings{sums.promo ? ` (${sums.promo})` : ''}</dt><dd>−{money(sums.discount)}</dd></div>}
      <div><dt>{fulfilmentOf(fulfilment).name}</dt><dd>{sums.delivery ? money(sums.delivery) : 'Free'}</dd></div>
      <div className="is-total"><dt>Estimated total</dt><dd>{money(sums.total)}</dd></div>
    </dl>
  )
}

const SORTS = [['best', 'Best match', () => 0], ['low', 'Price low', (a, b) => a.price - b.price], ['high', 'Price high', (a, b) => b.price - a.price]]

function ListScreen({ dept, render, answers, stock, sor }) {
  const [sort, setSort] = useState('best')
  const [vegan, setVegan] = useState(false)
  const [inStock, setInStock] = useState(false)
  const list = departmentProducts(dept).map((p) => shown(p.sku, answers, stock, sor)).filter((p) => (!vegan || p.tags.includes('Vegan')) && (!inStock || p.left > 0)).sort(SORTS.find(([k]) => k === sort)[2])
  return (
    <>
      <div className="mb-chips" role="group" aria-label="Sort and filter">
        {SORTS.map(([key, label]) => <button key={key} type="button" aria-pressed={sort === key} onClick={() => setSort(key)}>{label}</button>)}
        <button type="button" aria-pressed={vegan} onClick={() => setVegan(!vegan)}>Vegan</button>
        <button type="button" aria-pressed={inStock} onClick={() => setInStock(!inStock)}>In stock</button>
      </div>
      <p className="mb-count" role="status">{plural(list.length, 'product')}</p>
      {list.length ? render(list.map((p) => p.sku)) : <Empty icon="filter" title="Nothing matches" text="Turn a filter off to see more." />}
    </>
  )
}

const VIEWS = [['front', 'Front'], ['close', 'Label'], ['back', 'Back']]

function ProductScreen({ p, ways, chosen, fulfilment, setFulfilment, inCart, loading, failure, onRetry, onAdd }) {
  const [view, setView] = useState('front')
  const [qty, setQty] = useState(1)
  const name = short(p.name)
  const note = stockNote(p.left)
  return (
    <div className="mb-pdp">
      <div className="mb-pdp-media">
        <ProductArt product={p} view={view} />
        <div className="mb-dots" role="group" aria-label="Pictures">
          {VIEWS.map(([key, label]) => <button key={key} type="button" aria-pressed={view === key} aria-label={label} onClick={() => setView(key)} />)}
        </div>
      </div>
      <div className="mb-pad">
        <p className="mb-eyebrow">{p.category}</p>
        <h2 className="mb-pdp-name">{name}</h2>
        <p className="mb-muted">{p.unit}</p>
        {loading ? <div className="mb-bone is-price" role="status" aria-label="Checking price and stock" /> : <Price p={p} big />}
        {failure && <Trouble title="Price and stock could not be refreshed" failure={failure} onRetry={onRetry} />}
        <p className={`mb-stock is-${note.tone}`}>{note.text}{inCart > 0 && ` · ${inCart} in your cart`}</p>
      </div>
      <h3 className="mb-h3">How you can get it</h3>
      <ul className="mb-group mb-ways">
        {ways.map((w) => (
          <li key={w.id}>
            <button type="button" className={`mb-row${w.ok ? '' : ' is-off'}`} aria-pressed={fulfilment === w.id} onClick={() => setFulfilment(w.id)}>
              <span className="mb-row-icon"><Icon name={wayIcon(w.id)} /></span>
              <span className="mb-row-text"><b>{w.name}</b><small>{w.note}</small></span>
              {fulfilment === w.id ? <Icon name="check" className="bm-icon mb-tick" /> : <span className={`mb-pill is-${w.ok ? 'ok' : 'bad'}`}>{w.ok ? 'Available' : 'No'}</span>}
            </button>
          </li>
        ))}
      </ul>
      <details className="mb-details" open>
        <summary>About this product</summary>
        <p>{p.about}</p>
      </details>
      <details className="mb-details">
        <summary>Ingredients and allergens</summary>
        <p>{p.allergens === 'None to declare' ? 'No allergens to declare.' : `Contains: ${p.allergens}`}</p>
      </details>
      <details className="mb-details">
        <summary>Storage and origin</summary>
        <p>{p.storage}. {p.origin}. {storage(p)} aisle.</p>
      </details>
      <div className="mb-pdp-buy">
        <Stepper qty={qty} name={name} onQty={(n) => setQty(Math.max(1, n))} max={Math.max(1, p.left - inCart)} />
        <button type="button" className="mb-btn is-grow is-big" disabled={!chosen.ok || p.left - inCart <= 0} onClick={() => { onAdd(p.sku, qty); setQty(1) }}>
          {p.left <= 0 ? 'Out of stock' : !chosen.ok ? 'Unavailable this way' : `Add · ${money(p.price * qty)}`}
        </button>
      </div>
    </div>
  )
}

const FIELDS = {
  details: [['name', 'Full name', 'name', true], ['phone', 'Phone', 'tel', false]],
  addresses: [['street', 'Street and number', 'street-address', true], ['city', 'Town or city', 'address-level2', true], ['phone', 'Phone, for the driver', 'tel', false]],
}
function ProfileForm({ kind, profile, saving, onSave, submit = 'Save' }) {
  const [form, setForm] = useState({ name: profile?.name ?? CUSTOMER.name, phone: profile?.phone ?? '', street: profile?.street ?? '', city: profile?.city ?? '' })
  const [tried, setTried] = useState(false)
  const missing = FIELDS[kind].filter(([key, , , need]) => need && !String(form[key]).trim()).map(([key]) => key)
  return (
    <form
      className="mb-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        setTried(true)
        if (!missing.length) onSave({ name: form.name.trim(), phone: form.phone.trim(), street: form.street.trim(), city: form.city.trim() })
      }}
    >
      <div className="mb-group">
        {FIELDS[kind].map(([key, label, auto, need]) => {
          const bad = tried && missing.includes(key)
          return (
            <label key={key} className={`mb-field${bad ? ' is-bad' : ''}`}>
              <span>{label}{!need && ' (optional)'}</span>
              <input value={form[key]} autoComplete={auto} type={key === 'phone' ? 'tel' : 'text'} aria-invalid={bad || undefined} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
              {bad && <small role="alert">Enter your {label.toLowerCase()}</small>}
            </label>
          )
        })}
      </div>
      {kind === 'details' && <p className="mb-fine">Email: {profile?.email ?? CUSTOMER.email}</p>}
      <button type="submit" className="mb-btn is-block" disabled={saving}>{saving ? <><span className="mb-spinner" aria-hidden="true" />Saving…</> : submit}</button>
    </form>
  )
}

function CheckoutScreen({ sums, fulfilment, setFulfilment, slot, setSlot, substitutions, setSubstitutions, promo, setPromo, profile, pending, profileFailure, onLoadProfile, onSaveProfile, refused, cart, sor, customer, guest }) {
  const [code, setCode] = useState(promo)
  const [editing, setEditing] = useState(false)
  const [guestTried, setGuestTried] = useState(false)
  const guestBad = guest && guestTried && !emailOk(guest.email)
  const how = fulfilmentOf(fulfilment)
  const collect = how.id === 'pickup' || how.id === 'curbside'
  const windows = WINDOWS[how.id]
  const stockLine = refused?.data?.sku && productOf(refused.data.sku)
  if (!cart.length) return <Empty icon="cart" title="Your cart is empty" />
  return (
    <>
      {guest ? (
        <>
          <h2 className="mb-h2">Your e-mail</h2>
          <div className="mb-group">
            <label className={`mb-field${guestBad ? ' is-bad' : ''}`}>
              <span>E-mail for the order confirmation</span>
              <input type="email" inputMode="email" autoComplete="email" value={guest.email} onChange={(e) => guest.setEmail(e.target.value)} onBlur={() => setGuestTried(true)} aria-invalid={guestBad || undefined} />
              {guestBad && <small role="alert">Enter an e-mail address like name@example.com</small>}
            </label>
          </div>
          <p className="mb-fine">Checking out as a guest. <button type="button" className="mb-link" onClick={guest.onSignIn}>Sign in</button></p>
        </>
      ) : (
        <p className="mb-fine is-top"><Icon name="user" />Signed in as {customer?.email ?? CUSTOMER.email}</p>
      )}
      <h2 className="mb-h2">1. How</h2>
      <div className="mb-seg" role="radiogroup" aria-label="How do you want your order?">
        {FULFILMENT.map((f) => (
          <button key={f.id} type="button" role="radio" aria-checked={fulfilment === f.id} onClick={() => setFulfilment(f.id)}>
            <Icon name={wayIcon(f.id)} />{{ delivery: 'Delivery', pickup: 'Pickup', curbside: 'Curbside', ship: 'Parcel' }[f.id]}
          </button>
        ))}
      </div>
      <div className="mb-group mb-pad">
        {collect ? (
          <p className="mb-with-icon"><Icon name="store" /><span><b>{STORE.name}</b><small>{how.id === 'curbside' ? 'Tap “I’m here” when you park; we bring it out.' : 'Collect at the pickup desk.'}</small></span></p>
        ) : pending === 'profile' ? (
          <div className="mb-bone" role="status" aria-label="Loading your address" />
        ) : profileFailure && !profile ? (
          <Trouble title="We couldn’t load your address" failure={{ ...profileFailure, message: 'Your order will go to the address on your account.' }} onRetry={onLoadProfile} />
        ) : profile?.street && !editing ? (
          <p className="mb-with-icon"><Icon name="pin" /><span><b>{profile.street}</b><small>{profile.city}{profile.phone ? ` · ${profile.phone}` : ''}</small></span><button type="button" className="mb-link" onClick={() => setEditing(true)}>Edit</button></p>
        ) : (
          <ProfileForm key={JSON.stringify(profile)} kind="addresses" profile={profile} saving={pending === 'updateProfile'} onSave={(d) => onSaveProfile(d, () => setEditing(false))} submit="Use this address" />
        )}
      </div>
      {sums.chilledForParcel.length > 0 && <div className="mb-alert is-warn" role="alert"><Icon name="alert" /><div><b>Chilled and frozen items can’t go by parcel</b><p>Choose another way, or go back to your cart.</p></div></div>}

      <h2 className="mb-h2">2. When</h2>
      {windows.length ? (
        <>
          <p className="mb-note-line">{dayWords(how.days)}{collect ? ` at ${STORE.short}` : ''}</p>
          <div className="mb-slots" role="radiogroup" aria-label="Time window">
            {windows.map((w) => <button key={w} type="button" role="radio" aria-checked={slot === w} onClick={() => setSlot(w)}>{w}</button>)}
          </div>
        </>
      ) : (
        <p className="mb-note-line">Parcel post, arrives in {how.days} working days.</p>
      )}

      <h2 className="mb-h2">3. Pay</h2>
      <div className="mb-group mb-pad"><p className="mb-with-icon"><span className="mb-cardchip" aria-hidden="true">TEST</span><span><b>Test card ending 4242</b><small>{customer ? customer.name : 'For this order only'}</small></span><Icon name="check" className="bm-icon mb-tick" /></p></div>

      <h2 className="mb-h2">4. Review</h2>
      <div className="mb-group">
        <label className="mb-toggle">
          <span><b>Allow substitutions</b><small>We pick a similar item at the same price or less</small></span>
          <input type="checkbox" role="switch" checked={substitutions} onChange={(e) => setSubstitutions(e.target.checked)} />
        </label>
        <form className="mb-promo" onSubmit={(e) => { e.preventDefault(); setPromo(code.trim().toUpperCase()) }}>
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder={`Promo code, e.g. ${livePromos(sor)[0]?.code ?? ''}`} aria-label="Promo code" autoComplete="off" />
          <button type="submit" className="mb-btn is-sm is-quiet">Apply</button>
        </form>
        {promo && <p className={`mb-promo-state is-${sums.promoError ? 'bad' : 'ok'}`} role="status">{sums.promoError ?? `${promo} applied: ${sums.promoText ?? 'saving applied'}`}</p>}
        <div className="mb-pad"><Sums sums={sums} fulfilment={fulfilment} /></div>
      </div>
      <p className="mb-fine">{plural(itemCount(cart), 'item')}. The total is confirmed when you place the order.</p>
      {stockLine && refused?.data?.available != null && <p className="mb-fine is-bad">{short(stockLine.name)}: only {refused.data.available} available. Change it in your cart.</p>}
    </>
  )
}

const ACTIVE = (o) => !isClosed(o) && o.status !== 'DELIVERED'

function OrdersScreen({ orders, onOpen, onShop }) {
  const [show, setShow] = useState('active')
  const list = [...orders].reverse().filter((o) => (show === 'active' ? ACTIVE(o) : !ACTIVE(o)))
  if (!orders.length) return <Empty icon="receipt" title="No orders yet" text="Orders from the app and the website show up here." action="Start shopping" onAction={onShop} />
  return (
    <>
      <div className="mb-seg is-two" role="tablist" aria-label="Orders">
        <button type="button" role="tab" aria-selected={show === 'active'} onClick={() => setShow('active')}>In progress ({orders.filter(ACTIVE).length})</button>
        <button type="button" role="tab" aria-selected={show === 'past'} onClick={() => setShow('past')}>Past ({orders.filter((o) => !ACTIVE(o)).length})</button>
      </div>
      {list.length ? (
        <ul className="mb-group">
          {list.map((o) => (
            <li key={o.orderId}>
              <button type="button" className="mb-row mb-order-row" onClick={() => onOpen(o.orderId)}>
                <span className="mb-row-art is-stack">{o.items.slice(0, 3).map((i) => <ProductArt key={i.sku} product={productOf(i.sku)} decorative />)}</span>
                <span className="mb-row-text">
                  <b>{statusLabel(o)}{o.hold ? ' · on hold' : ''}</b>
                  <small>{o.orderId} · {placedOn(o)} · {money(o.total)}</small>
                  <small>{fulfilmentOf(o.fulfilment).name}{o.channel === 'web' ? ' · ordered online' : ''}</small>
                </span>
                <Icon name="chevron" className="bm-icon mb-chev" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-fine">{show === 'active' ? 'Nothing on its way right now.' : 'No past orders yet.'}</p>
      )}
    </>
  )
}

function OrderScreen({ order, tracking, pending, failure, changeFailure, onTrack, onAsk, onProduct }) {
  const steps = stepsOf(order)
  const at = steps.findIndex(([s]) => s === order.status)
  const offer = offerOf(order, CANCELLABLE)
  const way = fulfilmentOf(order.fulfilment)
  return (
    <>
      <div className="mb-order-head">
        <span className={`mb-pill is-${order.refundPending ? 'warn' : statusTone(order.status)}`}>{statusLabel(order)}</span>
        <b>{money(order.total)}</b>
        <small>Placed {placedOn(order)} · {plural(itemCount(order.items), 'item')}</small>
      </div>
      {order.hold && !isClosed(order) && <div className="mb-alert is-warn" role="status"><Icon name="info" /><div><b>Paused while we check something</b><p>You don’t need to do anything; we’ll email you if we need you.</p></div></div>}
      {order.refundPending && <div className="mb-alert is-warn"><Icon name="info" /><div><b>Your refund is delayed</b><p>{`The refund${order.refundPending.amount ? ` of ${money(order.refundPending.amount)}` : ''} goes back to your card automatically once our payment provider answers. We’ll email you when it does.`}</p></div></div>}
      {changeFailure && <Trouble title="We couldn’t change your order" failure={changeFailure} />}
      {!isClosed(order) && at >= 0 && (
        <ol className="mb-timeline" aria-label="Order progress">
          {steps.map(([key, label], i) => (
            <li key={key} className={i < at || order.status === 'DELIVERED' ? 'is-done' : i === at ? 'is-now' : ''} aria-current={i === at ? 'step' : undefined}>
              {/* done, current or to come in words too, not by the colour of the dot only (as on the web shop) */}
              <b>{i === at ? statusLabel(order) : label}<span className="mb-sr">{i < at || order.status === 'DELIVERED' ? ', done' : i === at ? ', current' : ', to come'}</span></b>
              {i === at && tracking?.eta && order.status !== 'DELIVERED' && <small>{way.id === 'pickup' || way.id === 'curbside' ? 'Ready' : 'Expected'} {day(tracking.eta)}</small>}
            </li>
          ))}
        </ol>
      )}
      <NextStep order={order} className="mb-guide" />
      {pending === 'tracking' && <div className="mb-bone" role="status" aria-label="Getting the latest tracking" />}
      {failure && <Trouble title="Tracking isn’t available right now" failure={failure} onRetry={onTrack} busy={pending != null} />}
      {tracking?.status === 'TRACKING_UNAVAILABLE' && <p className="mb-fine">Live tracking is unavailable right now. Your order is safe.</p>}
      <ul className="mb-group">
        <li className="mb-row is-static"><span className="mb-row-icon"><Icon name={wayIcon(way.id)} /></span><span className="mb-row-text"><b>{way.name}</b><small>{way.id === 'pickup' || way.id === 'curbside' ? STORE.name : `Tracking ${order.trackingId}`}</small></span></li>
        <li className="mb-row is-static"><span className="mb-row-icon"><Icon name="card" /></span><span className="mb-row-text"><b>Test card ending 4242</b><small>{order.discount > 0 ? `Saved ${money(order.discount)}${order.promo ? ` with ${order.promo}` : ''} · ` : ''}{order.delivery ? `${money(order.delivery)} delivery` : 'Free delivery'}</small></span></li>
      </ul>
      <h2 className="mb-h2">Items</h2>
      <ul className="mb-list">
        {linesOf(order).map((i) => {
          const [label, tone] = LINE_STATES[i.state]
          return (
            <li key={`${i.sku}-${i.state}`} className="mb-item">
              <button type="button" className="mb-item-open" onClick={() => productOf(i.sku) && onProduct(i.sku)}>
                <span className="mb-thumb"><ProductArt product={productOf(i.sku)} decorative /></span>
                <span className="mb-item-text">
                  <b>{short(i.name)}</b>
                  <small>{i.qty} × {money(i.price)}{i.replaced ? ` · instead of ${short(i.replaced)}` : ''}</small>
                  {label && <span className={`mb-pill is-${tone}`}>{label}</span>}
                </span>
              </button>
              <b className="mb-line-total">{i.state === 'refunded' ? `−${money(i.refund)}` : money(i.price * i.qty)}</b>
            </li>
          )
        })}
      </ul>
      <div className="mb-actions">
        {!isClosed(order) && <button type="button" className="mb-btn is-quiet is-block" disabled={pending != null} onClick={onTrack}><Icon name="truck" />Refresh tracking</button>}
        {offer && <button type="button" className="mb-btn is-quiet is-block is-danger-text" disabled={pending != null} onClick={() => onAsk(offer)}>{offer === 'cancel' ? 'Cancel order' : 'Return items'}</button>}
        {(pending === 'cancel' || pending === 'return') && <p className="mb-fine" role="status"><span className="mb-spinner" aria-hidden="true" />Updating your order…</p>}
      </div>
    </>
  )
}

// ---------- signing in ----------

// The sign-in screen of the app: e-mail and password, "Keep me signed in", and a forgotten password. why: what the
// customer gets by signing in here. onSignedIn runs after a good sign-in.
function PhoneSignIn({ auth, why, onSignedIn }) {
  const [mode, setMode] = useState('signin') // 'signin' | 'forgot' | 'sent'
  const [show, setShow] = useState(false)
  const [resetEmail, setResetEmail] = useState('')
  const [resetTried, setResetTried] = useState(false)
  const form = useSignInForm({ auth, channel: 'mobile', onSignedIn })
  const bad = (key) => form.tried && form.problems[key]

  if (mode === 'sent')
    return (
      <div className="mb-signin">
        <div className="mb-empty"><Icon name="check" /><b>Check your inbox</b><p>If there’s a Brightmart account for {resetEmail.trim()}, we’ve sent it a link to reset the password.</p></div>
        <div className="mb-alert is-warn"><Icon name="info" /><div><b>Practice app</b><p>{RESET_NOTE}</p></div></div>
        <button type="button" className="mb-btn is-block" onClick={() => setMode('signin')}>Back to sign in</button>
      </div>
    )
  if (mode === 'forgot')
    return (
      <form
        className="mb-signin mb-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          setResetTried(true)
          if (emailOk(resetEmail)) setMode('sent')
        }}
      >
        <p className="mb-fine is-top">Enter the e-mail of your account and we’ll send you a link to choose a new password.</p>
        <div className="mb-group">
          <label className={`mb-field${resetTried && !emailOk(resetEmail) ? ' is-bad' : ''}`}>
            <span>E-mail</span>
            <input type="email" inputMode="email" autoComplete="username" value={resetEmail} onChange={(e) => setResetEmail(e.target.value)} aria-invalid={(resetTried && !emailOk(resetEmail)) || undefined} />
            {resetTried && !emailOk(resetEmail) && <small role="alert">Enter an e-mail address like name@example.com</small>}
          </label>
        </div>
        <button type="submit" className="mb-btn is-block is-big">Send reset link</button>
        <button type="button" className="mb-btn is-quiet is-block" onClick={() => setMode('signin')}>Back to sign in</button>
      </form>
    )
  return (
    <form className="mb-signin mb-form" noValidate onSubmit={form.submit}>
      <div className="mb-signin-head"><Logo /><b>Sign in to Brightmart</b><small>{why}</small></div>
      {form.message && (
        <div className={`mb-alert ${form.locked ? 'is-warn' : 'is-bad'}`} role="alert">
          <Icon name={form.locked ? 'lock' : 'alert'} />
          <div><b>{form.locked ? 'Signing in is paused' : 'We couldn’t sign you in'}</b><p>{form.message}</p></div>
        </div>
      )}
      <div className="mb-group">
        <label className={`mb-field${bad('email') ? ' is-bad' : ''}`}>
          <span>E-mail</span>
          <input type="email" inputMode="email" autoComplete="username" value={form.email} onChange={(e) => form.setEmail(e.target.value)} aria-invalid={Boolean(bad('email')) || undefined} />
          {bad('email') && <small role="alert">{form.problems.email}</small>}
        </label>
        <label className={`mb-field${bad('password') ? ' is-bad' : ''}`}>
          <span>Password</span>
          <span className="mb-password">
            <input type={show ? 'text' : 'password'} autoComplete="current-password" value={form.password} onChange={(e) => form.setPassword(e.target.value)} aria-invalid={Boolean(bad('password')) || undefined} />
            <button type="button" className="mb-link" onClick={() => setShow(!show)} aria-pressed={show}>{show ? 'Hide' : 'Show'}</button>
          </span>
          {bad('password') && <small role="alert">{form.problems.password}</small>}
        </label>
        <label className="mb-toggle">
          <span><b>Keep me signed in</b><small>For 30 days on this phone</small></span>
          <input type="checkbox" role="switch" checked={form.remember} onChange={(e) => form.setRemember(e.target.checked)} />
        </label>
      </div>
      <button type="submit" className="mb-btn is-block is-big" disabled={form.busy || form.locked}>{form.busy ? <><span className="mb-spinner" aria-hidden="true" />Signing in…</> : 'Sign in'}</button>
      <button type="button" className="mb-link mb-center" onClick={() => { setResetEmail(form.email); setMode('forgot') }}>Forgot password?</button>
      <div className="mb-alert is-info">
        <Icon name="info" />
        <div>
          <b>Practice account</b>
          <p>{PRACTICE_ACCOUNT.email}<br />Password: {PRACTICE_ACCOUNT.password}</p>
          <small>A wrong password is reported to Splunk; after {LOCK_AFTER} the app locks sign-in for {LOCK_MINUTES} practice minutes.</small>
        </div>
      </div>
    </form>
  )
}
