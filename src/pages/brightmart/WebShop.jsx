// The Brightmart web shop as its customers see it. At /shop it is a website of its own with its own page addresses;
// inside the Platform Lab it keeps its pages to itself, so the lab keeps its URL. It owns only what the customer is
// looking at: every call to the shop's API goes through onAction, which returns { ok, status, data, step }.
// orders: the customer's orders, stock: { sku: available }, sor: the back-office data (live names, prices, promotions).
// auth: { state, fail } of the shop's state hook (useShop), for the customer sign-in. The account pages need a signed-in
// customer (customer.js); the cart and a guest checkout do not.
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { DEPARTMENTS, departmentOf, fulfilmentOf, FULFILMENT, productOf } from '../../lab/brightmart-shop.js'
import { A, addressOf, change, cleanLines, complaint, departmentProducts, estimate, good, Icon, itemCount, keep, kept, Logo, matches, money, NavContext, pageAt, ProductArt, short, shown, STORE, useCall, wayIcon, WINDOWS } from './shop-parts.jsx'
import { Detail, DetailSkeleton, Home, Listing, ShopContext } from './WebShopCatalog.jsx'
import { Added, CartPage, Checkout, Confirmation } from './WebShopCheckout.jsx'
import { AccountFrame, Addresses, Details, Failure, OrderDetail, Orders, Overview, Payment, Returns } from './WebShopAccount.jsx'
import { SignIn } from './WebShopSignIn.jsx'
import { safeNext, signOut, useCustomer } from './customer.js'
import useDrawerFocus from './useDrawerFocus.js'
import './webshop.css'

const HOST = 'www.brightmart.example'
const CART_KEY = 'bm.cart'
const SLOTS_KEY = 'bm.slots'
const POPULAR = ['milk', 'bread', 'eggs', 'coffee', 'bananas', 'pasta']
const ACCOUNT = ['account', 'orders', 'order', 'tracking', 'returns', 'addresses', 'payment', 'details']

// ---------- the header ----------

// The search box with suggestions: arrows move through them, Enter opens one or searches, Escape closes them
function Search({ go, query, answers, sor }) {
  const [text, setText] = useState(query)
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(-1)
  const q = text.trim().toLowerCase()
  const found = q
    ? [
        ...matches(q, answers, sor).slice(0, 6).map((p) => {
          const x = shown(p.sku, answers, {}, sor)
          return { key: p.sku, label: short(x.name), note: `${x.unit} · ${money(x.price)}`, product: x, to: { name: 'product', id: p.sku } }
        }),
        ...DEPARTMENTS.filter((d) => d.name.toLowerCase().includes(q)).map((d) => ({ key: d.id, label: d.name, note: 'Department', icon: 'grid', to: { name: 'department', id: d.id } })),
        { key: '__all', label: `Search for “${text.trim()}”`, note: 'All results', icon: 'search', to: { name: 'search', id: text.trim() } },
      ]
    : POPULAR.map((w) => ({ key: w, label: w, note: 'Popular search', icon: 'search', to: { name: 'search', id: w } }))
  const listOpen = open && found.length > 0
  const pick = (to) => {
    setOpen(false)
    setAt(-1)
    if (to.name !== 'search') setText('')
    else setText(to.id)
    go(to)
  }
  const onKey = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      setAt((n) => (e.key === 'ArrowDown' ? (n + 1) % found.length : (n <= 0 ? found.length : n) - 1))
    } else if (e.key === 'Escape') {
      setOpen(false)
      setAt(-1)
    }
  }
  return (
    <form
      className="ws-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        if (found[at] && open) pick(found[at].to)
        else if (q) pick({ name: 'search', id: text.trim() })
      }}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
    >
      <label htmlFor="ws-q" className="ws-sr">Search Brightmart</label>
      <input
        id="ws-q"
        type="search"
        value={text}
        placeholder="Search products and departments"
        role="combobox"
        aria-expanded={listOpen}
        aria-controls="ws-suggest"
        aria-autocomplete="list"
        aria-activedescendant={listOpen && at >= 0 ? `ws-s-${found[at]?.key}` : undefined}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
          setAt(-1)
        }}
        onKeyDown={onKey}
      />
      {text && <button type="button" className="ws-search-clear" onClick={() => { setText(''); setAt(-1) }} aria-label="Clear search"><Icon name="close" /></button>}
      <button type="submit" className="ws-search-go" aria-label="Search"><Icon name="search" /></button>
      {listOpen && (
        <ul className="ws-suggest" id="ws-suggest" role="listbox" aria-label={q ? 'Suggestions' : 'Popular searches'}>
          {!q && <li className="ws-suggest-head" role="presentation">Popular searches</li>}
          {found.map((s, i) => (
            <li key={s.key} id={`ws-s-${s.key}`} role="option" aria-selected={i === at} className={i === at ? 'is-active' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(s.to)}>
              <span className="ws-suggest-media">{s.product ? <ProductArt product={s.product} decorative /> : <Icon name={s.icon} />}</span>
              <span className="ws-suggest-text"><span>{s.label}</span><small>{s.note}</small></span>
            </li>
          ))}
        </ul>
      )}
    </form>
  )
}

// the departments menu: the departments on the left, what is in the one in focus on the right
function MegaMenu({ onClose, sor }) {
  const [active, setActive] = useState(DEPARTMENTS[0].id)
  const d = departmentOf(active)
  return (
    <div className="ws-mega" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <ul className="ws-mega-list">
        {DEPARTMENTS.map((x) => (
          <li key={x.id}>
            <A to={{ name: 'department', id: x.id }} className={x.id === active ? 'is-active' : ''} onMouseEnter={() => setActive(x.id)} onFocus={() => setActive(x.id)}>
              {x.name}<Icon name="chevron" />
            </A>
          </li>
        ))}
      </ul>
      <div className="ws-mega-panel">
        <div className="ws-mega-panel-head">
          <h2 className="ws-h3">{d.name}</h2>
          <A to={{ name: 'department', id: d.id }} className="ws-link">Shop all {d.name.toLowerCase()}<Icon name="chevron" /></A>
        </div>
        <p className="ws-muted">{d.blurb}</p>
        <ul className="ws-mega-products">
          {departmentProducts(d.id).map((p) => {
            const x = shown(p.sku, {}, {}, sor)
            return (
              <li key={p.sku}>
                <A to={{ name: 'product', id: p.sku }}><ProductArt product={x} decorative /><span>{short(x.name)}</span></A>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

// how the customer wants the order, chosen in the header: it carries into the product pages, the cart and the checkout
function WayPicker({ fulfilment, setFulfilment, profile, onClose }) {
  const first = useRef(null)
  useEffect(() => first.current?.focus(), [])
  return (
    <div className="ws-pop" role="dialog" aria-label="How do you want your order?" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <h2 className="ws-h4">How do you want your order?</h2>
      <ul className="ws-pop-list">
        {FULFILMENT.map((f, i) => (
          <li key={f.id}>
            <button ref={i === 0 ? first : null} type="button" aria-pressed={fulfilment === f.id} onClick={() => { setFulfilment(f.id); onClose() }}>
              <Icon name={wayIcon(f.id)} />
              <span><strong>{f.name}</strong><small>{f.when}</small></span>
              {fulfilment === f.id && <Icon name="check" />}
            </button>
          </li>
        ))}
      </ul>
      <div className="ws-pop-foot">
        <p><Icon name="store" /><span><strong>{STORE.name}</strong><small>{STORE.hours}</small></span></p>
        <p><Icon name="pin" /><span><strong>Delivery address</strong><small>{profile?.street ? `${profile.street}, ${profile.city}` : 'Add it at checkout or in your account'}</small></span></p>
      </div>
    </div>
  )
}

// the account menu of the header: who is signed in, the account pages and Sign out; or Sign in
function AccountMenu({ customer, onSignIn, onSignOut, onClose }) {
  const first = useRef(null)
  useEffect(() => first.current?.focus(), [])
  return (
    <div className="ws-pop ws-account-pop" role="dialog" aria-label="Your account" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      {customer ? (
        <>
          <p className="ws-account-pop-who"><span className="ws-avatar" aria-hidden="true">{customer.name.split(' ').map((w) => w[0]).join('').slice(0, 2)}</span><span><strong>{customer.name}</strong><small>{customer.email}</small></span></p>
          <ul className="ws-account-pop-list">
            <li><A to={{ name: 'account' }} ref={first}><Icon name="home" />Your account</A></li>
            <li><A to={{ name: 'orders' }}><Icon name="receipt" />Orders and tracking</A></li>
            <li><A to={{ name: 'returns' }}><Icon name="return" />Returns</A></li>
            <li><A to={{ name: 'details' }}><Icon name="user" />Account details</A></li>
          </ul>
          <button type="button" className="ws-btn is-secondary is-block" onClick={onSignOut}>Sign out</button>
        </>
      ) : (
        <>
          <button ref={first} type="button" className="ws-btn is-primary is-block" onClick={onSignIn}>Sign in</button>
          <p className="ws-muted ws-account-pop-note">New customer? You can check out as a guest, no account needed.</p>
          <ul className="ws-account-pop-list">
            <li><A to={{ name: 'orders' }}><Icon name="receipt" />Orders and tracking</A></li>
            <li><A to={{ name: 'returns' }}><Icon name="return" />Returns</A></li>
          </ul>
        </>
      )}
    </div>
  )
}

const TITLES = {
  home: () => 'Brightmart | Groceries online: delivery, pickup and curbside',
  department: (p) => departmentOf(p.id)?.name,
  search: (p) => (p.id ? `Search results for “${p.id}”` : 'Search'),
  product: (p) => short(productOf(p.id)?.name),
  cart: () => 'Cart',
  checkout: () => 'Checkout',
  confirmation: (p) => `Order ${p.id} confirmed`,
  account: () => 'Your account',
  orders: () => 'Orders',
  order: (p) => `Order ${p.id}`,
  tracking: (p) => `Track order ${p.id}`,
  returns: () => 'Returns',
  addresses: () => 'Addresses',
  payment: () => 'Payment methods',
  details: () => 'Account details',
  signin: () => 'Sign in',
  missing: () => 'Page not found',
}
const titleOf = (page, sor) => (page.name === 'home' ? TITLES.home() : `${page.name === 'product' ? short(shown(page.id, {}, {}, sor)?.name) : TITLES[page.name]?.(page) ?? 'Page not found'} | Brightmart`)

export default function WebShop({ onAction, busy = false, orders = [], stock = {}, sor, auth }) {
  // at /shop the pages are addresses of the site; inside the Platform Lab they are kept here and the lab keeps its URL
  const location = useLocation()
  const navigate = useNavigate()
  const how = useNavigationType()
  const routed = location.pathname === '/shop' || location.pathname.startsWith('/shop/')
  const [local, setLocal] = useState({ name: 'home', n: 0 })
  const at = routed ? pageAt(location.pathname, location.search) : local
  const unknown = (at.name === 'product' && !productOf(at.id)) || (at.name === 'department' && !departmentOf(at.id))
  const customer = useCustomer()
  // an account page asks a signed-out customer to sign in first, and comes back after
  const gated = ACCOUNT.includes(at.name) && !customer
  const page = unknown ? { name: 'missing' } : gated ? { name: 'signin', next: addressOf(at), reason: 'account' } : at
  const visit = routed ? location.key : local.n

  const [saved0] = useState(() => kept(CART_KEY, { cart: [], saved: [], fulfilment: 'delivery', substitutions: true, promo: '', slot: '' }))
  const [cart, setCart] = useState(() => cleanLines(saved0.cart))
  const [saved, setSaved] = useState(() => (Array.isArray(saved0.saved) ? saved0.saved.filter((sku) => productOf(sku)) : []))
  const [fulfilment, setFulfilmentRaw] = useState(FULFILMENT.some((f) => f.id === saved0.fulfilment) ? saved0.fulfilment : 'delivery')
  const [substitutions, setSubstitutions] = useState(saved0.substitutions !== false)
  const [promo, setPromo] = useState(saved0.promo ?? '')
  const [slot, setSlot] = useState(saved0.slot ?? '')
  const [slots, setSlots] = useState(() => kept(SLOTS_KEY, {}))
  const [answers, setAnswers] = useState({}) // sku -> the answer of the product call
  const [profile, setProfile] = useState(null)
  const [profileFailure, setProfileFailure] = useState(null)
  const [tracking, setTracking] = useState({}) // orderId -> { data } or { failure }
  const [result, setResult] = useState(null) // the last cancel or return
  const [failure, setFailure] = useState(null) // of the product shown
  const [refused, setRefused] = useState(null) // the last order that could not be placed
  const [placed, setPlaced] = useState(null) // the answer of the last checkout
  const [savedNote, setSavedNote] = useState(false)
  const [guest, setGuest] = useState({ email: '', street: '', city: '', phone: '' }) // a guest checkout: kept for this visit only
  const [accountMenu, setAccountMenu] = useState(false)
  const [menu, setMenu] = useState(false)
  const [picker, setPicker] = useState(false)
  const [drawer, setDrawer] = useState(false) // the navigation of a narrow screen
  const [added, setAdded] = useState(null) // { sku, qty } just added
  const [pending, call] = useCall(onAction)
  const main = useRef(null)
  const moved = useRef(false)
  const addedTimer = useRef(null)

  useEffect(() => keep(CART_KEY, { cart, saved, fulfilment, substitutions, promo, slot }), [cart, saved, fulfilment, substitutions, promo, slot])
  useEffect(() => () => clearTimeout(addedTimer.current), [])
  // after the customer moves to another page, or an answer arrives, a keyboard or screen reader starts at its heading
  useEffect(() => {
    if (moved.current && !pending) main.current?.querySelector('h1')?.focus({ preventScroll: true })
  }, [visit, pending])
  // the menu of a narrow screen: the focus goes into it, stays there and goes back to the button (a page it opens takes
  // the focus to its heading, above)
  const burger = useRef(null)
  const drawerRef = useRef(null)
  useDrawerFocus(drawer, drawerRef, { toggle: burger, onClose: () => setDrawer(false) })
  // set a moment later, so that the title of the page wins over the one of the application around it
  const pageTitle = routed ? titleOf(page, sor) : null
  // leaving the shop for another part of the site puts back the title it found
  useEffect(() => {
    if (!routed) return undefined
    const before = document.title
    return () => {
      document.title = before
    }
  }, [routed])
  useEffect(() => {
    if (!pageTitle) return undefined
    const timer = setTimeout(() => (document.title = pageTitle), 0)
    return () => clearTimeout(timer)
  }, [pageTitle])

  // the address of a guest sends the customer back here, with the sign-in page in place of the account page
  const gatedTo = gated && routed ? addressOf(page) : null
  useEffect(() => {
    if (gatedTo) navigate(gatedTo, { replace: true })
  }, [gatedTo, navigate])
  const me = customer ? profile : null // what the account API answered, for the customer signed in now

  const waiting = busy || pending != null
  const count = itemCount(cart)
  const sums = estimate(cart, fulfilment, promo, sor)

  const setFulfilment = (f) => {
    setFulfilmentRaw(f)
    setSlot('')
    setRefused(null)
  }
  const loadProduct = (sku) => {
    setFailure(null)
    call({ type: 'product', sku }, (r) => (good(r) ? setAnswers((x) => ({ ...x, [sku]: r.data })) : setFailure(complaint(r))))
  }
  const loadProfile = () => {
    setProfileFailure(null)
    call({ type: 'profile' }, (r) => (good(r) ? setProfile(r.data) : setProfileFailure(complaint(r))))
  }
  const track = (orderId) => call({ type: 'tracking', orderId }, (r) => setTracking((x) => ({ ...x, [orderId]: good(r) ? { data: r.data } : { failure: complaint(r) } })))

  const go = (next) => {
    moved.current = true
    setMenu(false)
    setPicker(false)
    setDrawer(false)
    setAccountMenu(false)
    setAdded(null)
    if (routed) navigate(addressOf(next))
    else setLocal((p) => ({ ...next, n: p.n + 1 }))
  }
  // every arrival at a page, also by Back, Forward or a reload, makes the call that page needs
  /* eslint-disable react-hooks/exhaustive-deps */
  useEffect(() => {
    const timer = setTimeout(() => {
      setMenu(false)
      setPicker(false)
      setDrawer(false)
      setFailure(null)
      setResult(null)
      setSavedNote(false)
      if (page.name !== 'checkout') setRefused(null)
      if (page.name === 'product') loadProduct(page.id)
      if (page.name === 'tracking' && orders.some((o) => o.orderId === page.id)) track(page.id)
      setAccountMenu(false)
      if (customer && (['account', 'details', 'addresses'].includes(page.name) || (page.name === 'checkout' && !me && cart.length))) loadProfile()
    }, 0)
    if (routed && how !== 'POP' && typeof window !== 'undefined') window.scrollTo(0, 0)
    return () => clearTimeout(timer)
    // only an arrival counts: what the page then shows may change without a new call
  }, [visit])
  /* eslint-enable react-hooks/exhaustive-deps */

  const onQty = (sku, qty) => {
    setCart((c) => change(c, sku, qty))
    setRefused(null)
  }
  const onAdd = (sku, qty) => {
    const have = cart.find((x) => x.sku === sku)?.qty ?? 0
    setCart((c) => change(c, sku, have + qty))
    setSaved((s) => s.filter((x) => x !== sku))
    setRefused(null)
    setAdded({ sku, qty })
    clearTimeout(addedTimer.current)
    addedTimer.current = setTimeout(() => setAdded(null), 6000)
  }
  const onSave = (sku) => {
    setCart((c) => change(c, sku, 0))
    setSaved((s) => [sku, ...s.filter((x) => x !== sku)])
  }
  const onUnsave = (sku) => {
    setSaved((s) => s.filter((x) => x !== sku))
    setCart((c) => (c.some((x) => x.sku === sku) ? c : change(c, sku, 1)))
  }
  const onDropSaved = (sku) => setSaved((s) => s.filter((x) => x !== sku))

  const place = (estimateAtPay) => {
    setRefused(null)
    call({ type: 'checkout', items: cart, fulfilment, substitutions, ...(estimateAtPay.promo && { promo: estimateAtPay.promo }), ...(WINDOWS[fulfilment]?.includes(slot) && { slot }) }, (r) => {
      if (!good(r)) return setRefused(complaint(r))
      const next = { ...slots, ...(slot && { [r.data.orderId]: slot }) }
      setSlots(next)
      keep(SLOTS_KEY, next)
      setPlaced({ ...r.data, email: customer?.email ?? guest.email.trim() })
      setCart([])
      setPromo('')
      setSlot('')
      go({ name: 'confirmation', id: r.data.orderId })
    })
  }
  const changeOrder = (type, orderId) => {
    setResult(null)
    call({ type, orderId }, (r) => {
      setResult(good(r) ? { type, data: r.data } : { type, failure: complaint(r) })
      setTracking((x) => ({ ...x, [orderId]: undefined }))
    })
  }
  const saveProfile = (details, then) => {
    setSavedNote(false)
    setRefused((x) => (x?.address ? null : x))
    call({ type: 'updateProfile', ...details }, (r) => {
      if (!good(r)) return page.name === 'checkout' ? setRefused({ ...complaint(r), address: true }) : setProfileFailure(complaint(r))
      setProfile((p) => ({ ...p, ...r.data }))
      setProfileFailure(null)
      setSavedNote(true)
      then?.()
    })
  }

  // back to where the customer was going: an address of the shop, the account by default
  const afterSignIn = () => {
    const next = safeNext(page.next)
    moved.current = true
    setProfile(null)
    setProfileFailure(null)
    if (routed) navigate(next, { replace: true })
    else {
      const [path, search = ''] = next.split('?')
      setLocal((x) => ({ ...pageAt(path, search ? `?${search}` : ''), n: x.n + 1 }))
    }
  }
  const signInHere = () => go({ name: 'signin', next: page.name === 'signin' || page.name === 'missing' || page.name === 'confirmation' ? '' : addressOf(page) })
  const leave = () => {
    signOut()
    setProfile(null)
    setProfileFailure(null)
    setTracking({})
    setResult(null)
    setAccountMenu(false)
    // the account pages are private: signing out on one of them goes to the home page
    if (ACCOUNT.includes(page.name)) go({ name: 'home' })
  }
  const saveGuestAddress = (details, then) => {
    setGuest((g) => ({ ...g, street: details.street, city: details.city, phone: details.phone }))
    then?.()
  }
  const checkoutProfile = customer ? me : guest.street ? { name: 'Guest', ...guest } : null

  const order = orders.find((o) => o.orderId === page.id)
  const path = addressOf(page).replace('/shop', '') || '/'
  // after a reload the confirmation is made from the order itself
  const done = placed?.orderId === page.id ? placed : order
  const shop = { answers, stock, sor, cart, saved, onQty, onAdd, onSave, onUnsave, onDropSaved, fulfilment, setFulfilment, substitutions, setSubstitutions, promo, setPromo, slot, setSlot, go }
  const p = page.name === 'product' ? shown(page.id, answers, stock, sor) : null
  const trail = {
    department: () => [[departmentOf(page.id)?.name]],
    search: () => [['Search results']],
    product: () => [[p.category, { name: 'department', id: p.department }], [short(p.name)]],
    cart: () => [['Cart']],
    checkout: () => [['Cart', { name: 'cart' }], ['Checkout']],
    account: () => [['Your account']],
    orders: () => [['Your account', { name: 'account' }], ['Orders']],
    order: () => [['Your account', { name: 'account' }], ['Orders', { name: 'orders' }], [`Order ${page.id}`]],
    tracking: () => [['Your account', { name: 'account' }], ['Orders', { name: 'orders' }], [`Order ${page.id}`, { name: 'order', id: page.id }], ['Tracking']],
    returns: () => [['Your account', { name: 'account' }], ['Returns']],
    addresses: () => [['Your account', { name: 'account' }], ['Addresses']],
    payment: () => [['Your account', { name: 'account' }], ['Payment methods']],
    details: () => [['Your account', { name: 'account' }], ['Account details']],
  }[page.name]?.()
  const firstName = customer ? (me?.name ?? customer.name).split(' ')[0] : null
  const wayText = fulfilment === 'pickup' || fulfilment === 'curbside' ? STORE.short : checkoutProfile?.city || 'your address'
  const account = { profile: me, failure: profileFailure, pending, saved: savedNote, onLoad: loadProfile, onSave: saveProfile }

  return (
    <NavContext.Provider value={go}>
      <ShopContext.Provider value={shop}>
        <div className={`ws${routed ? ' is-routed' : ' is-embedded'}`}>
          {!routed && (
            <div className="ws-chrome" aria-hidden="true">
              <span className="ws-chrome-dots"><i /><i /><i /></span>
              <span className="ws-chrome-url"><Icon name="lock" /><b>{HOST}</b>/shop{path === '/' ? '' : path}</span>
            </div>
          )}
          <a className="ws-skip" href="#ws-main" onClick={(e) => { e.preventDefault(); main.current?.querySelector('h1')?.focus() }}>Skip to main content</a>

          <header className="ws-header">
            <div className="ws-utility">
              <p>Free delivery on orders over {money(30)} · Pickup and curbside always free</p>
              <ul>
                <li><A to={{ name: 'orders' }}><Icon name="truck" />Track an order</A></li>
                <li><A to={{ name: 'returns' }}><Icon name="return" />Returns</A></li>
                <li><span><Icon name="store" />{STORE.name} · {STORE.hours}</span></li>
                <li><span><Icon name="phone" />Get the app</span></li>
              </ul>
            </div>

            <div className="ws-masthead">
              <button ref={burger} type="button" className="ws-iconbtn ws-only-narrow ws-burger" aria-expanded={drawer} aria-controls="ws-drawer" onClick={() => setDrawer(!drawer)} aria-label="Menu"><Icon name={drawer ? 'close' : 'menu'} /></button>
              <A className="ws-brand" to={{ name: 'home' }} aria-label="Brightmart home"><Logo /><span>brightmart</span></A>
              <button type="button" className="ws-dept-btn ws-only-wide" aria-expanded={menu} aria-controls="ws-mega" onClick={() => { setMenu(!menu); setPicker(false) }}><Icon name="grid" />Departments<Icon name="down" /></button>
              <Search key={page.name === 'search' ? `q-${page.id}` : 'q'} query={page.name === 'search' ? page.id : ''} go={go} answers={answers} sor={sor} />
              <div className="ws-way-wrap" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setPicker(false)}>
                <button type="button" className="ws-head-btn ws-way-btn" aria-expanded={picker} onClick={() => { setPicker(!picker); setMenu(false) }}>
                  <Icon name={wayIcon(fulfilment)} />
                  <span><small>{fulfilmentOf(fulfilment).name}</small><b>{wayText}</b></span>
                </button>
                {picker && <WayPicker fulfilment={fulfilment} setFulfilment={setFulfilment} profile={checkoutProfile} onClose={() => setPicker(false)} />}
              </div>
              <div className="ws-way-wrap ws-account-wrap" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setAccountMenu(false)}>
                <button type="button" className="ws-head-btn ws-account-btn" aria-expanded={accountMenu} aria-haspopup="dialog" onClick={() => { setAccountMenu(!accountMenu); setPicker(false); setMenu(false) }} aria-current={ACCOUNT.includes(page.name) || page.name === 'signin' ? 'page' : undefined}>
                  <Icon name="user" />
                  <span>{customer ? <><small>Hi, {firstName}</small><b>Account</b></> : <><small>Sign in</small><b>Account</b></>}</span>
                  <Icon name="down" />
                </button>
                {accountMenu && <AccountMenu customer={customer} onSignIn={signInHere} onSignOut={leave} onClose={() => setAccountMenu(false)} />}
              </div>
              <A className="ws-head-btn ws-cart-btn" to={{ name: 'cart' }} aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}, ${money(sums.subtotal)}`} aria-current={page.name === 'cart' ? 'page' : undefined}>
                <span className="ws-cart-icon"><Icon name="cart" />{count > 0 && <span className="ws-cart-count">{count > 99 ? '99+' : count}</span>}</span>
                <span className="ws-only-wide"><small>Cart</small><b>{money(sums.subtotal)}</b></span>
              </A>
            </div>

            <nav ref={drawerRef} className={`ws-nav${drawer ? ' is-open' : ''}`} id="ws-drawer" aria-label="Departments">
              <ul>
                {DEPARTMENTS.map((d) => (
                  <li key={d.id}><A to={{ name: 'department', id: d.id }} aria-current={page.name === 'department' && page.id === d.id ? 'page' : undefined}>{d.name}</A></li>
                ))}
                <li className="ws-only-narrow">{customer ? <A to={{ name: 'account' }}>Your account</A> : <A to={{ name: 'signin' }}>Sign in</A>}</li>
                {customer && <li className="ws-only-narrow"><button type="button" className="ws-nav-btn" onClick={leave}>Sign out</button></li>}
                <li className="ws-only-narrow"><A to={{ name: 'orders' }}>Track an order</A></li>
              </ul>
            </nav>
            {menu && (
              <div id="ws-mega" className="ws-mega-wrap" onClick={(e) => e.target === e.currentTarget && setMenu(false)}>
                <MegaMenu onClose={() => setMenu(false)} sor={sor} />
              </div>
            )}
          </header>

          <main className="ws-main" id="ws-main" ref={main} aria-busy={waiting}>
            {trail && (
              <nav className="ws-crumbs" aria-label="Breadcrumb">
                <ol>
                  <li><A to={{ name: 'home' }}>Home</A></li>
                  {trail.map(([text, to], i) => (
                    <li key={`${text}-${i}`}>
                      <Icon name="chevron" />
                      {to ? <A to={to}>{text}</A> : <span aria-current="page">{text}</span>}
                    </li>
                  ))}
                </ol>
              </nav>
            )}

            {page.name === 'home' && <Home orders={orders} />}
            {(page.name === 'department' || page.name === 'search') && <Listing key={path} department={page.name === 'department' ? page.id : null} query={page.name === 'search' ? page.id : null} />}
            {page.name === 'product' && (
              <>
                {!answers[page.id] && (pending === 'product' || !failure) && <><h1 className="ws-sr" tabIndex={-1}>{short(p.name)}</h1><DetailSkeleton /></>}
                {pending !== 'product' && failure && !answers[page.id] && (
                  <>
                    <h1 className="ws-h1" tabIndex={-1}>{short(p.name)}</h1>
                    <Failure title="We couldn’t load this product" failure={failure} onRetry={() => loadProduct(page.id)} busy={waiting} />
                  </>
                )}
                {answers[page.id] && <Detail key={page.id} sku={page.id} />}
              </>
            )}
            {page.name === 'cart' && <CartPage />}
            {page.name === 'checkout' && (
              <Checkout
                profile={checkoutProfile}
                profileFailure={customer ? profileFailure : null}
                onLoadProfile={loadProfile}
                onSaveAddress={customer ? saveProfile : saveGuestAddress}
                onPlace={place}
                refused={refused}
                pending={pending}
                customer={customer}
                guest={customer ? null : { email: guest.email, setEmail: (email) => setGuest((g) => ({ ...g, email })), onSignIn: () => go({ name: 'signin', next: addressOf({ name: 'checkout' }) }) }}
              />
            )}
            {page.name === 'confirmation' && (done ? <Confirmation done={done} order={order} slot={slots[page.id]} email={placed?.orderId === page.id && placed.email ? placed.email : customer?.email} /> : <NotFound title="We couldn’t find that order" to={{ name: 'orders' }} label="See your orders" />)}
            {page.name === 'signin' && customer && (
              <div className="ws-empty is-page">
                <Icon name="user" />
                <h1 className="ws-h2" tabIndex={-1}>You’re signed in</h1>
                <p>Signed in as {customer.email}.</p>
                <div className="ws-row">
                  <button type="button" className="ws-btn is-primary" onClick={afterSignIn}>Continue</button>
                  <button type="button" className="ws-btn is-secondary" onClick={leave}>Sign out</button>
                </div>
              </div>
            )}
            {page.name === 'signin' && !customer && <SignIn key={page.next ?? ''} auth={auth} reason={page.reason} checkout={safeNext(page.next) === addressOf({ name: 'checkout' })} onSignedIn={afterSignIn} />}

            {ACCOUNT.includes(page.name) && (
              <AccountFrame page={page.name} profile={me} customer={customer} onSignOut={leave}>
                {page.name === 'account' && <Overview orders={orders} profile={me} customer={customer} />}
                {page.name === 'orders' && <Orders orders={orders} />}
                {(page.name === 'order' || page.name === 'tracking') &&
                  (order ? (
                    <OrderDetail
                      key={order.orderId}
                      order={order}
                      tracking={tracking[order.orderId]}
                      result={result}
                      pending={pending}
                      showTracking={page.name === 'tracking'}
                      onTrack={() => (page.name === 'tracking' ? track(order.orderId) : go({ name: 'tracking', id: order.orderId }))}
                      onChange={(type) => changeOrder(type, order.orderId)}
                    />
                  ) : (
                    <NotFound title="We couldn’t find that order" to={{ name: 'orders' }} label="See your orders" />
                  ))}
                {page.name === 'returns' && <Returns orders={orders} />}
                {page.name === 'addresses' && <Addresses {...account} />}
                {page.name === 'payment' && <Payment />}
                {page.name === 'details' && <Details {...account} />}
              </AccountFrame>
            )}
            {page.name === 'missing' && <NotFound title="Sorry, we can’t find that page" to={{ name: 'home' }} label="Go to the home page" />}
          </main>

          <footer className="ws-footer">
            <div className="ws-footer-cols">
              <div>
                <A className="ws-brand is-light" to={{ name: 'home' }} aria-label="Brightmart home"><Logo /><span>brightmart</span></A>
                <p>Groceries and household essentials from your neighbourhood store, delivered or ready to collect.</p>
              </div>
              <nav aria-label="Shop">
                <h2>Shop</h2>
                <ul>{DEPARTMENTS.slice(0, 5).map((d) => <li key={d.id}><A to={{ name: 'department', id: d.id }}>{d.name}</A></li>)}</ul>
              </nav>
              <nav aria-label="Help">
                <h2>Help</h2>
                <ul>
                  <li><A to={{ name: 'orders' }}>Track an order</A></li>
                  <li><A to={{ name: 'returns' }}>Returns and refunds</A></li>
                  <li><A to={{ name: 'addresses' }}>Delivery addresses</A></li>
                  <li><A to={{ name: 'account' }}>Your account</A></li>
                </ul>
              </nav>
              <div>
                <h2>Ways to shop</h2>
                <ul className="ws-footer-ways">
                  {FULFILMENT.map((f) => <li key={f.id}><Icon name={wayIcon(f.id)} />{f.name}</li>)}
                </ul>
              </div>
            </div>
            <p className="ws-legal">© 2026 Brightmart. A fictional retailer for practice; no real orders, payments or deliveries.</p>
          </footer>

          {added && page.name !== 'cart' && page.name !== 'checkout' && <Added sku={added.sku} qty={added.qty} onClose={() => setAdded(null)} />}
        </div>
      </ShopContext.Provider>
    </NavContext.Provider>
  )
}

function NotFound({ title, to, label }) {
  return (
    <div className="ws-empty is-page">
      <Icon name="search" />
      <h1 className="ws-h2" tabIndex={-1}>{title}</h1>
      <p>The link may be old, or the page has moved.</p>
      <A to={to} className="ws-btn is-primary">{label}</A>
    </div>
  )
}
