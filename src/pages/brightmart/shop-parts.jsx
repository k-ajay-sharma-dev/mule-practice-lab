// What the Brightmart web shop and phone app share: formats, the page addresses of the shop, prices worked out the way
// the checkout charges them, order statuses in customer words, icons, the product pictures and the way both wait for
// their API. Nothing here calls the engine: the screens do that through onAction.
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { DEPARTMENTS, FULFILMENT, fulfilmentOf, PRODUCTS, productOf, PROMOS } from '../../lab/brightmart-shop.js'
// the live catalogue of the back office (PIM names, price book, promotions); read defensively, older engines lack it
import * as live from '../../lab/platform-shop.js'
import { dateText } from '../../lab/platform.js'

const PENDING_MS = 400 // long enough to see that the app is waiting for its API

// ---------- formats ----------

export const cents = (n) => Math.round(Number(n ?? 0) * 100) / 100
export const money = (n) => `€${cents(n).toFixed(2)}`
// "Brightmart Oat Milk 1L" -> "Oat Milk 1L": the brand is on every pack, the lists do not repeat it
export const short = (name) => String(name ?? '').replace(/^Brightmart\s+/, '')
// IN_TRANSIT -> In transit
export const words = (code) => (code ? String(code).replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) : 'Not known')
// "2026-11-05" -> "Thu 5 Nov"
export function day(iso, long = false) {
  const date = new Date(`${iso}T12:00:00Z`)
  if (!iso || Number.isNaN(date.getTime())) return 'Not known yet'
  return date.toLocaleDateString('en-GB', long ? { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' } : { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}
// the day an order was placed, on the clock of the practice environment
export const placedOn = (order, long) => (Number.isFinite(order?.placedAt) ? day(dateText(order.placedAt), long) : 'Recently')
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export const itemCount = (lines) => (lines ?? []).reduce((n, x) => n + (Number(x.qty) || 0), 0)

// The price per kilo, litre or piece, worked out from the pack size, so packs of different sizes compare.
// "400 g loaf" at 2.80 -> "€7.00/kg"; "Box of 6" at 2.40 -> "€0.40 each"
export function unitPrice(unit, price) {
  const text = String(unit ?? '').toLowerCase()
  const measure = text.match(/([\d.]+)\s*(kg|g|ml|l)\b/)
  if (measure) {
    const n = Number(measure[1])
    const [base, label] = { kg: [n, 'kg'], g: [n / 1000, 'kg'], l: [n, 'L'], ml: [n / 1000, 'L'] }[measure[2]]
    return base > 0 ? `${money(price / base)}/${label}` : null
  }
  const count = text.match(/(?:of|^)\s*(\d+)\b/) ?? text.match(/^(\d+)\s/)
  return count && Number(count[1]) > 1 ? `${money(price / Number(count[1]))} each` : null
}

// ---------- the catalogue, with what the API answered ----------

// The article as the back office has it now: the name the PIM published and the selling price of the price book
// (sor: state.systemsOfRecord). Without the live catalogue, the base data.
export const liveProduct = (sku, sor) => (typeof live.productIn === 'function' ? live.productIn(sor, sku) : null) ?? productOf(sku)
// the promotions the price engine runs now: [{ code, text }]
export const livePromos = (sor) => (typeof live.promosIn === 'function' ? live.promosIn(sor).filter((x) => x.active !== false) : PROMOS)

// An article as the customer sees it: the live catalogue entry, overlaid with what the product API last answered for it
// (name, price, description, stock). stock: { sku: available } from SAP, the freshest figure.
export function shown(sku, answers = {}, stock = {}, sor) {
  const base = liveProduct(sku, sor)
  if (!base) return null
  const a = answers[sku] ?? {}
  // The price book and the PIM are the systems of record: with the live catalogue, the name, texts and price come from
  // it, as the checkout charges them. An answer of the product API is a copy from when the page was opened; after a
  // price change or a publish it would show the old price on a basket line whose total is at the new one.
  const copy = typeof live.productIn === 'function' ? {} : a
  const price = Number.isFinite(copy.price) ? copy.price : base.price
  const list = Number.isFinite(copy.listPrice) ? copy.listPrice : base.listPrice
  const listPrice = Number.isFinite(list) && list > price ? list : null
  const left = Number.isFinite(stock?.[sku]) ? stock[sku] : Number.isFinite(a.stock) ? a.stock : base.stock
  return { ...base, name: copy.name ?? base.name, about: copy.description ?? base.about, unit: copy.unit ?? base.unit, price, listPrice, left, storeShelf: a.storeShelf ?? base.store, answered: Boolean(answers[sku]) }
}
export const stockLeft = (stock, product) => (Number.isFinite(stock?.[product.sku]) ? stock[product.sku] : product.stock)
export const stockNote = (left) => (left <= 0 ? { tone: 'bad', text: 'Out of stock' } : left <= 8 ? { tone: 'warn', text: `Only ${left} left` } : { tone: 'ok', text: 'In stock' })
export const departmentProducts = (id) => PRODUCTS.filter((p) => p.department === id)
export const storage = (p) => (p.storage?.toLowerCase().includes('frozen') ? 'Frozen' : p.chilled ? 'Chilled' : 'Cupboard')

// Searched in names, departments, descriptions and diet tags; every word has to match
export function matches(query, answers, sor) {
  const wanted = String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!wanted.length) return []
  return PRODUCTS.filter((p) => {
    const x = shown(p.sku, answers, {}, sor)
    return wanted.every((w) => `${x.name} ${x.category} ${x.about} ${x.tags.join(' ')} ${x.sku}`.toLowerCase().includes(w))
  })
}

// How each way of getting an article works for it: { id, name, ok, note }
export function waysFor(product, answer) {
  const left = product.left ?? product.stock
  return FULFILMENT.map((f) => {
    const said = answer?.fulfilment?.find((x) => x.method === f.id)?.available
    const parcelBlocked = f.id === 'ship' && product.chilled
    const ok = left > 0 && !parcelBlocked && said !== false
    let note
    if (left <= 0) note = 'Out of stock'
    else if (parcelBlocked) note = 'Chilled and frozen food cannot go by parcel'
    else if (said === false) note = 'Not available this way right now'
    else if (f.id === 'delivery') note = `Arrives in ${f.days} days`
    else if (f.id === 'ship') note = `Parcel, ${f.days} working days`
    else note = `Ready tomorrow from 10am · ${product.storeShelf ?? product.store} on the shelf at Quay Street`
    return { id: f.id, name: f.name, ok, note, fee: f.fee, freeOver: f.freeOver }
  })
}
export const STORE = { name: 'Brightmart Quay Street', short: 'Quay Street', id: 'S-12', hours: 'Open today until 10pm' }
export const wayIcon = (id) => (id === 'pickup' ? 'store' : id === 'curbside' ? 'car' : id === 'ship' ? 'box' : 'truck')

// ---------- what a basket costs ----------

// The same rules the checkout API charges: quoteIn of the engine, with the live prices and promotions of the back office.
// lines: [{ sku, qty }] -> { lines, subtotal, discount, delivery, total, promo, promoText, promoError, toFree, chilledForParcel }
export function estimate(lines, fulfilment = 'delivery', code = '', sor) {
  const how = fulfilmentOf(fulfilment)
  const chilledForParcel = how.id === 'ship' ? lines.filter((l) => productOf(l.sku)?.chilled).map((l) => l.sku) : []
  if (typeof live.quoteIn === 'function') {
    const q = live.quoteIn(sor, lines.map((l) => ({ sku: l.sku, qty: l.qty })), fulfilment, code)
    const promo = q.promo ? livePromos(sor).find((x) => x.code === q.promo) : null
    return { ...q, lines: q.items, promoText: promo?.text ?? null, chilledForParcel }
  }
  const priced = lines.map((l) => {
    const x = shown(l.sku, {}, {}, sor)
    return { sku: l.sku, qty: Number(l.qty), price: x?.price ?? 0, name: x?.name ?? l.sku }
  })
  const subtotal = cents(priced.reduce((n, i) => n + i.price * i.qty, 0))
  const wanted = String(code ?? '').trim().toUpperCase()
  const promo = PROMOS.find((x) => x.code === wanted)
  let discount = 0
  let promoError = null
  if (wanted && !promo) promoError = `${wanted} is not a valid code`
  else if (promo && subtotal < promo.min) promoError = `${promo.code} needs a basket of ${money(promo.min)} or more`
  else if (promo) discount = cents(promo.off(priced, subtotal))
  if (promo && !promoError && !discount) promoError = `${promo.code} does not apply to anything in your basket`
  const delivery = how.fee && !(how.freeOver && subtotal >= how.freeOver) ? how.fee : 0
  return { lines: priced, subtotal, discount, delivery, total: cents(subtotal - discount + delivery), promo: discount ? promo.code : null, promoText: discount ? promo.text : null, promoError, toFree: delivery && how.freeOver ? cents(how.freeOver - subtotal) : 0, chilledForParcel }
}

// A cart line list: [{ sku, qty }]. change(lines, sku, n) sets the quantity; 0 removes the line.
export const MAX_QTY = 20
export function change(lines, sku, qty) {
  const n = Math.min(MAX_QTY, Math.max(0, Math.floor(qty)))
  if (!n) return lines.filter((x) => x.sku !== sku)
  return lines.some((x) => x.sku === sku) ? lines.map((x) => (x.sku === sku ? { sku, qty: n } : x)) : [...lines, { sku, qty: n }]
}

// The time windows on offer. The day is set by the way of fulfilment; the customer picks the window.
export const WINDOWS = {
  delivery: ['8am to 10am', '10am to 12pm', '12pm to 2pm', '2pm to 4pm', '4pm to 6pm', '6pm to 8pm'],
  pickup: ['10am to 12pm', '12pm to 2pm', '2pm to 4pm', '4pm to 6pm', '6pm to 8pm'],
  curbside: ['10am to 12pm', '12pm to 2pm', '2pm to 4pm', '4pm to 6pm'],
  ship: [],
}
export const dayWords = (days) => (days === 1 ? 'Tomorrow' : `In ${days} days`)

// ---------- saved on this device ----------

export function kept(key, fallback) {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback
  } catch {
    return fallback
  }
}
export function keep(key, value) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value))
  } catch {
    // storage blocked: it lasts as long as the page
  }
}
export const cleanLines = (lines) => (Array.isArray(lines) ? lines.filter((x) => productOf(x?.sku) && Number(x.qty) > 0).map((x) => ({ sku: x.sku, qty: Math.min(MAX_QTY, Math.floor(x.qty)) })) : [])

// ---------- orders in customer words ----------

const atStore = (order) => order?.fulfilment === 'pickup' || order?.fulfilment === 'curbside'
export const isClosed = (order) => order?.status === 'CANCELLED' || order?.status === 'RETURNED'
// the steps an order goes through, for the progress tracker
export const stepsOf = (order) =>
  atStore(order)
    ? [['CONFIRMED', 'Order placed'], ['PICKING', 'Being picked'], ['READY', 'Ready for pickup'], ['DELIVERED', 'Collected']]
    : [['CONFIRMED', 'Order placed'], ['PICKING', 'Being picked'], ['IN_TRANSIT', 'On the way'], ['DELIVERED', 'Delivered']]
export function statusLabel(order, status = order?.status) {
  // a return whose refund waits for the payment provider
  if (order?.refundPending && status === order.status) return `${statusLabel({ ...order, refundPending: null }, status)}, refund pending`
  if (status === 'DELIVERED') return atStore(order) ? 'Collected' : 'Delivered'
  if (status === 'READY' && order?.fulfilmentStep === 'CUSTOMER_HERE') return 'We are bringing it out'
  return { CONFIRMED: 'Order placed', PICKING: 'Being picked', IN_TRANSIT: 'On the way', READY: 'Ready for pickup', CANCELLED: 'Cancelled', RETURNED: 'Returned', TRACKING_UNAVAILABLE: 'Tracking unavailable' }[status] ?? words(status)
}
export const statusTone = (status) => (status === 'CANCELLED' || status === 'TRACKING_UNAVAILABLE' ? 'bad' : status === 'RETURNED' ? 'neutral' : status === 'DELIVERED' ? 'done' : status === 'READY' ? 'ready' : 'info')
// the lines of an order with what became of each one: ordered, substituted, out of stock and refunded, returned, cancelled
export function linesOf(order) {
  const end = order.status === 'CANCELLED' ? 'cancelled' : order.status === 'RETURNED' ? 'returned' : null
  const lines = (order.items ?? []).map((i) => ({ ...i, state: end ?? (i.substitutedFor ? 'substituted' : 'ordered'), replaced: i.substitutedFor ? productOf(i.substitutedFor)?.name ?? i.substitutedFor : null }))
  const refunded = (order.substitutionLog ?? []).filter((x) => x.outcome === 'refunded').map((x) => ({ sku: x.sku, name: x.name, qty: x.qty, price: x.qty ? cents(x.refund / x.qty) : 0, state: 'refunded', refund: x.refund }))
  return [...lines, ...refunded]
}
export const LINE_STATES = { ordered: ['', 'neutral'], substituted: ['Substituted', 'info'], refunded: ['Out of stock, refunded', 'bad'], returned: ['Returned', 'neutral'], cancelled: ['Cancelled', 'bad'] }
// what the customer can do with an order now
export const offerOf = (order, cancellable) => (order?.hold ? null : cancellable.includes(order?.status) ? 'cancel' : order?.status === 'DELIVERED' ? 'return' : null)

// ---------- waiting for the API ----------

// call(op, then): makes the call at once and shows the answer a moment later, as a network would.
// then(result) gets what the API answered. pending is the type of the call the customer is waiting for.
export function useCall(onAction) {
  const [pending, setPending] = useState(null)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const call = (op, then) => {
    let result
    try {
      result = onAction(op)
    } catch (error) {
      result = { ok: false, status: 0, data: { message: null }, error }
    }
    setPending(op.type)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setPending(null)
      then(result)
    }, PENDING_MS)
  }
  return [pending, call]
}
// an answer counts only when it is a success with a body the app can read
export const good = (result) => Boolean(result?.ok && result.data)
// what to tell the customer when it is not: the API's own words for a refusal (4xx), a general apology otherwise
export function complaint(result) {
  const status = result?.status ?? 0
  const said = result?.data?.message
  return { status, declined: status === 402 || result?.data?.status === 'DECLINED', message: status >= 400 && status < 500 && said ? String(said) : null, data: result?.data ?? null }
}

// ---------- the addresses of the web shop ----------

// a page of the shop: { name, id }, and its address below /shop
const ADDRESS = {
  home: () => '',
  department: (p) => `/department/${p.id}`,
  search: (p) => `/search?q=${encodeURIComponent(p.id ?? '')}`,
  product: (p) => `/product/${p.id}`,
  cart: () => '/cart',
  checkout: () => '/checkout',
  confirmation: (p) => `/confirmation/${p.id}`,
  account: () => '/account',
  orders: () => '/account/orders',
  order: (p) => `/account/orders/${p.id}`,
  tracking: (p) => `/account/orders/${p.id}/tracking`,
  returns: () => '/account/returns',
  addresses: () => '/account/addresses',
  payment: () => '/account/payment',
  details: () => '/account/details',
  signin: (p) => `/signin${p.next ? `?next=${encodeURIComponent(p.next)}` : ''}`,
  missing: () => '/not-found',
}
export const addressOf = (page) => `/shop${(ADDRESS[page.name] ?? ADDRESS.missing)(page)}`
const ACCOUNT_PAGES = ['returns', 'addresses', 'payment', 'details']
// the page of an address: pathname and search of the router
export function pageAt(pathname, search = '') {
  const [, first = '', second, third, fourth] = pathname.split('/').slice(1)
  if (!first) return { name: 'home' }
  if (first === 'department' && second) return { name: 'department', id: second }
  if (first === 'search') return { name: 'search', id: new URLSearchParams(search).get('q') ?? '' }
  if (first === 'product' && second) return { name: 'product', id: second }
  if (first === 'signin' && !second) return { name: 'signin', next: new URLSearchParams(search).get('next') ?? '' }
  if (first === 'cart' && !second) return { name: 'cart' }
  if (first === 'checkout' && !second) return { name: 'checkout' }
  if (first === 'confirmation' && second) return { name: 'confirmation', id: second }
  if (first === 'account' && !second) return { name: 'account' }
  if (first === 'account' && ACCOUNT_PAGES.includes(second) && !third) return { name: second }
  if (first === 'account' && second === 'orders' && !third) return { name: 'orders' }
  if (first === 'account' && second === 'orders' && third && (!fourth || fourth === 'tracking')) return { name: fourth ? 'tracking' : 'order', id: third }
  return { name: 'missing' }
}

export const NavContext = createContext(() => {})
// A real link: it can be opened in another tab. A plain click moves inside the shop that is shown.
export function A({ to, children, ...rest }) {
  const go = useContext(NavContext)
  const click = (e) => {
    rest.onClick?.(e)
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    go(to)
  }
  return <a {...rest} href={`#${addressOf(to)}`} onClick={click}>{children}</a>
}

// ---------- icons ----------

const ICONS = {
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>,
  user: <><circle cx="12" cy="8" r="3.8" /><path d="M4.5 20.5c.6-4 3.7-6.2 7.5-6.2s6.9 2.2 7.5 6.2" /></>,
  cart: <><path d="M2.5 3.5h2.6l2.3 11.2a1.5 1.5 0 0 0 1.5 1.2h8.4a1.5 1.5 0 0 0 1.5-1.1L21 7.5H6" /><circle cx="9.5" cy="20" r="1.3" /><circle cx="17" cy="20" r="1.3" /></>,
  truck: <><path d="M2.5 6.5h11v9h-11zM13.5 9.5h4l3 3.2v2.8h-7" /><circle cx="6.5" cy="17.5" r="1.8" /><circle cx="17" cy="17.5" r="1.8" /></>,
  store: <><path d="M4 10.5V20h16v-9.5M3 10.5 4.8 4h14.4l1.8 6.5c0 1.4-1.2 2.5-2.6 2.5S15 11.9 15 10.5c0 1.4-1.3 2.5-3 2.5s-3-1.1-3-2.5c0 1.4-1.2 2.5-2.7 2.5S3 11.9 3 10.5zM10 20v-5h4v5" /></>,
  car: <><path d="M4 16.5V12l2-5h12l2 5v4.5M4 12h16" /><path d="M4 16.5h16v2H4z" /><circle cx="7.5" cy="14.3" r=".9" /><circle cx="16.5" cy="14.3" r=".9" /></>,
  box: <><path d="M3.5 7.5 12 3.5l8.5 4v9L12 20.5l-8.5-4zM3.5 7.5 12 11.5l8.5-4M12 11.5v9" /></>,
  home: <path d="M4 10.5 12 4l8 6.5V20h-5.5v-5.5h-5V20H4z" />,
  grid: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" /></>,
  receipt: <><path d="M6 3.5h12v17l-2-1.3-2 1.3-2-1.3-2 1.3-2-1.3-2 1.3z" /><path d="M9 8h6M9 11.5h6M9 15h4" /></>,
  menu: <path d="M4 6.5h16M4 12h16M4 17.5h16" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  lock: <><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" /></>,
  check: <path d="m5 12.5 4.3 4.3L19 7.3" />,
  alert: <><path d="M12 3.8 2.8 19.5h18.4z" /><path d="M12 10v4.2M12 16.8v.4" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5M12 7.8v.4" /></>,
  minus: <path d="M5.5 12h13" />,
  plus: <path d="M12 5.5v13M5.5 12h13" />,
  chevron: <path d="m9.5 6 6 6-6 6" />,
  down: <path d="m6 9.5 6 6 6-6" />,
  back: <path d="m14.5 6-6 6 6 6" />,
  pin: <><path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.3" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  card: <><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="M3 9.5h18M6.5 15h4" /></>,
  heart: <path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z" />,
  bookmark: <path d="M6.5 3.5h11v17L12 16.5l-5.5 4z" />,
  return: <><path d="M9 7.5 4.5 12 9 16.5" /><path d="M4.5 12h10a5 5 0 0 1 0 10h-2" /></>,
  tag: <><path d="M3.5 12.3V4.5a1 1 0 0 1 1-1h7.8l8.2 8.2a1.4 1.4 0 0 1 0 2l-6.8 6.8a1.4 1.4 0 0 1-2 0z" /><circle cx="8" cy="8" r="1.4" /></>,
  leaf: <><path d="M5 19c0-8 5-13.5 14-14-.3 9-5.6 14-14 14z" /><path d="M5 19c3.5-4.5 6.5-7 10-9" /></>,
  snow: <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5" />,
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  edit: <><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></>,
  bell: <><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
  help: <><circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .9-1 1.6v.4M12 16.8v.4" /></>,
  phone: <><rect x="7" y="2.8" width="10" height="18.4" rx="2" /><path d="M11 18h2" /></>,
  bag: <><path d="M5 8h14l-1 12.5H6z" /><path d="M9 8V6.5a3 3 0 0 1 6 0V8" /></>,
}
export function Icon({ name, className = 'bm-icon', title }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden={title ? undefined : 'true'} role={title ? 'img' : undefined} aria-label={title} focusable="false" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name] ?? ICONS.box}
    </svg>
  )
}

// The Brightmart mark: a sun rising in a rounded square
export function Logo({ className = 'bm-logo' }) {
  return (
    <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill="#0a5c43" />
      <path d="M7 21a9 9 0 0 1 18 0z" fill="#f4b81c" />
      <path d="M5 23.5h22" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

// ---------- the product pictures ----------

// lighter (amount > 0) or darker (amount < 0) shade of a #rrggbb colour
function shade(hex, amount) {
  const n = parseInt(String(hex).replace('#', ''), 16)
  if (Number.isNaN(n)) return hex
  const mix = (c) => Math.round(amount > 0 ? c + (255 - c) * amount : c * (1 + amount))
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(mix)
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`
}

// the label panel every Brightmart pack carries: the wordmark and a short name
const Panel = ({ x, y, w, h, text, ink = '#1b2430', r = 4 }) => (
  <g>
    <rect x={x} y={y} width={w} height={h} rx={r} fill="#fffdf8" />
    <text x={x + w / 2} y={y + h * 0.36} textAnchor="middle" fontSize={Math.min(6, w / 9)} fontWeight="700" letterSpacing="0.6" fill="#0a5c43">brightmart</text>
    <text x={x + w / 2} y={y + h * 0.78} textAnchor="middle" fontSize={text.length > 6 ? Math.min(9, (w * 1.45) / text.length) : Math.min(13, w / 4)} fontWeight="800" fill={ink}>{text}</text>
  </g>
)

// Every pack is drawn the same way: lit from the upper left, on the floor of a dark studio backdrop.
// body: the gradient fill of the pack, c: its colour, t: the short label.
const ART = {
  carton: ({ body, c, t }) => <><path d="M58 46 68 28h24l10 18z" fill="#e9e1cf" /><rect x="66" y="20" width="28" height="9" rx="2" fill={shade(c, -0.2)} /><rect x="58" y="46" width="44" height="88" rx="3" fill="#faf6ec" /><rect x="58" y="90" width="44" height="44" fill={body} /><path d="M102 46h8l-8-18z" fill="#d6cdb8" /><rect x="102" y="46" width="8" height="88" fill={shade(c, -0.35)} opacity=".55" /><Panel x={62} y={54} w={36} h={30} text={t} /></>,
  bottle: ({ body, c, t }) => <><rect x="72" y="16" width="16" height="11" rx="2" fill="#2c3440" /><path d="M73 27h14v14c9 5 14 12 14 24v63a7 7 0 0 1-7 7H66a7 7 0 0 1-7-7V65c0-12 5-19 14-24z" fill={body} /><path d="M64 70c0-8 2-13 7-17v76h-2a5 5 0 0 1-5-5z" fill="#fff" opacity=".22" /><Panel x={62} y={78} w={36} h={30} text={t} /><rect x="58" y="120" width="44" height="3" fill={shade(c, -0.3)} opacity=".4" /></>,
  jar: ({ body, t }) => <><rect x="61" y="36" width="38" height="13" rx="3" fill="#8b95a1" /><rect x="61" y="40" width="38" height="2" fill="#fff" opacity=".35" /><rect x="55" y="49" width="50" height="86" rx="13" fill={body} /><path d="M60 62c0-6 3-9 6-9v74c-4 0-6-3-6-6z" fill="#fff" opacity=".25" /><Panel x={60} y={74} w={40} h={32} text={t} /></>,
  bag: ({ body, c, t }) => <><path d="M54 34h52l6 101H48z" fill={body} /><path d="M54 34h52l-1 10H55z" fill={shade(c, -0.35)} /><path d="M56 48h6l-4 84h-7z" fill="#fff" opacity=".18" />{[60, 68, 76, 84, 92, 100].map((x) => <rect key={x} x={x} y="36" width="3" height="5" fill="#000" opacity=".15" />)}<Panel x={58} y={70} w={44} h={34} text={t} /></>,
  box: ({ body, c, t }) => <><path d="M98 32l10 7v95l-10 6z" fill={shade(c, -0.4)} /><path d="M52 32h46l10 7H62z" fill={shade(c, 0.15)} /><rect x="52" y="32" width="46" height="108" rx="3" fill={body} /><Panel x={56} y={60} w={38} h={32} text={t} /><rect x="56" y="104" width="38" height="3" rx="1.5" fill="#fff" opacity=".5" /></>,
  loaf: ({ body, c }) => <><path d="M30 118c0-32 22-50 50-50s50 18 50 50v10a7 7 0 0 1-7 7H37a7 7 0 0 1-7-7z" fill={body} />{[52, 72, 92, 110].map((x) => <path key={x} d={`M${x} 80q9 8 5 20`} stroke={shade(c, 0.55)} strokeWidth="5" fill="none" strokeLinecap="round" />)}<path d="M36 122c2-22 18-38 40-42-16 8-28 22-30 42z" fill="#fff" opacity=".18" /><rect x="58" y="114" width="44" height="13" rx="3" fill="#fffdf8" /><text x="80" y="123.5" textAnchor="middle" fontSize="6.5" fontWeight="700" letterSpacing="0.6" fill="#0a5c43">brightmart</text></>,
  eggs: ({ body, t }) => <>{[56, 80, 104].map((x) => <ellipse key={x} cx={x} cy="84" rx="12" ry="16" fill="#f3dcb8" />)}{[56, 80, 104].map((x) => <ellipse key={`h${x}`} cx={x - 4} cy="78" rx="3" ry="5" fill="#fff" opacity=".45" />)}<path d="M38 90h84l-7 42H45z" fill={body} /><Panel x={58} y={98} w={44} h={28} text={t} /></>,
  banana: ({ c }) => <>{[0, 12, 24].map((d) => <path key={d} d={`M${50 + d} ${52 - d / 3}c-5 44 18 72 60 66l4-9c-32 0-49-23-49-61z`} fill={c} stroke={shade(c, -0.35)} strokeWidth="1.6" />)}<path d="M54 50l6-6 5 4" stroke="#5b4a1e" strokeWidth="3" fill="none" strokeLinecap="round" /><path d="M60 60c-1 30 10 50 30 56" stroke="#fff" strokeWidth="2.5" opacity=".35" fill="none" /></>,
  apple: ({ c }) => <>{[[62, 108], [100, 108], [81, 78]].map(([x, y]) => <g key={x}><circle cx={x} cy={y} r="22" fill={c} /><circle cx={x + 6} cy={y + 6} r="16" fill={shade(c, -0.25)} opacity=".5" /><path d={`M${x} ${y - 22}q2-9 9-11`} stroke="#4b3621" strokeWidth="2.6" fill="none" /><path d={`M${x + 2} ${y - 20}q8-8 14-2-8 6-14 2z`} fill="#3f8f3a" /><ellipse cx={x - 8} cy={y - 8} rx="5" ry="7" fill="#fff" opacity=".35" /></g>)}</>,
  carrot: ({ c }) => <>{[50, 74, 98].map((x) => <g key={x}><path d={`M${x} 62h18l-9 72z`} fill={c} /><path d={`M${x + 3} 62h4l-1 50z`} fill="#fff" opacity=".25" />{[78, 92, 106].map((y) => <path key={y} d={`M${x + 4} ${y}h8`} stroke={shade(c, -0.3)} strokeWidth="1.2" />)}<path d={`M${x + 9} 62q-12-14-6-30M${x + 9} 62q2-18 12-26M${x + 9} 62q-3-16 1-28`} stroke="#2e7d32" strokeWidth="4" fill="none" strokeLinecap="round" /></g>)}</>,
  tray: ({ body, c }) => <><path d="M34 104h92l-9 30H43z" fill="#e4e7eb" /><path d="M34 104h92l-2 6H36z" fill="#cfd4da" />{[[56, 96], [82, 90], [106, 98], [74, 106]].map(([x, y]) => <g key={x}><ellipse cx={x} cy={y} rx="19" ry="13" fill={body} /><path d={`M${x - 12} ${y - 3}q12-8 24 0`} stroke={shade(c, 0.45)} strokeWidth="2.5" fill="none" /></g>)}<rect x="60" y="118" width="40" height="11" rx="3" fill="#fffdf8" /><text x="80" y="126" textAnchor="middle" fontSize="6" fontWeight="700" letterSpacing="0.6" fill="#0a5c43">brightmart</text></>,
  wedge: ({ body, c, t }) => <><path d="M38 96 112 60l12 30v42H38z" fill={body} /><path d="M38 96h86v-6L112 60z" fill="#fff" opacity=".3" />{[[62, 116, 5], [92, 120, 4], [104, 104, 3]].map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} fill={shade(c, -0.25)} opacity=".45" />)}<Panel x={52} y={100} w={40} h={26} text={t} /></>,
  tub: ({ body, t }) => <><rect x="46" y="58" width="68" height="12" rx="4" fill="#d5dae0" /><rect x="46" y="58" width="68" height="3" rx="1.5" fill="#fff" opacity=".6" /><path d="M50 70h60l-7 64a6 6 0 0 1-6 5H63a6 6 0 0 1-6-5z" fill={body} /><Panel x={58} y={84} w={44} h={30} text={t} /></>,
  roll: ({ body, t }) => <>{[-14, 14].map((dx) => <g key={dx}><rect x={58 + dx} y="46" width="44" height="88" fill="#f5f6f8" /><ellipse cx={80 + dx} cy="134" rx="22" ry="7" fill="#d8dce1" /><ellipse cx={80 + dx} cy="46" rx="22" ry="7" fill="#fff" stroke="#d8dce1" /><ellipse cx={80 + dx} cy="46" rx="7" ry="2.4" fill="#9aa3ad" /></g>)}<rect x="44" y="76" width="72" height="34" fill={body} /><Panel x={58} y={79} w={44} h={28} text={t} /></>,
  pump: ({ body, t }) => <><path d="M68 18h22v8h-8v16h-8V26h-6z" fill="#2c3440" /><rect x="70" y="42" width="20" height="12" fill="#5f6b78" /><rect x="56" y="54" width="48" height="82" rx="12" fill={body} /><path d="M61 66c0-5 2-8 6-8v70c-4 0-6-2-6-6z" fill="#fff" opacity=".22" /><Panel x={60} y={76} w={40} h={30} text={t} /></>,
  tube: ({ body, t }) => <><path d="M50 34h60l-10 92H60z" fill={body} /><rect x="50" y="28" width="60" height="8" fill="#a5adb7" />{[56, 66, 76, 86, 96].map((x) => <rect key={x} x={x} y="28" width="2" height="8" fill="#fff" opacity=".5" />)}<rect x="66" y="126" width="28" height="12" rx="3" fill="#e6e9ec" /><Panel x={58} y={56} w={44} h={30} text={t} /></>,
}

// view: 'front' | 'close' (the label up close) | 'back' (what the back of the pack says)
export function ProductArt({ product, view = 'front', className = 'bm-art', decorative = false }) {
  const id = useId().replace(/:/g, '')
  if (!product) return null
  const { kind, colour, label } = product.art ?? { kind: 'box', colour: '#64748b', label: 'ITEM' }
  const tint = DEPARTMENTS.find((d) => d.id === product.department)?.colour ?? '#64748b'
  const draw = (ART[kind] ?? ART.box)({ body: `url(#${id}b)`, c: colour, t: label })
  const name = short(product.name)
  const names = { front: name, close: `${name}, label up close`, back: `${name}, back of the pack` }
  const a11y = decorative ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': names[view] }
  const back = [['Size', product.unit], ['Origin', product.origin], ['Storage', product.storage], ['Allergens', product.allergens]]
  return (
    <svg className={className} viewBox="0 0 160 160" {...a11y} focusable="false" fontFamily="system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif">
      <defs>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="1" y2="0.4">
          <stop offset="0" stopColor={shade(colour, 0.22)} />
          <stop offset="0.55" stopColor={colour} />
          <stop offset="1" stopColor={shade(colour, -0.28)} />
        </linearGradient>
        <radialGradient id={`${id}s`} cx="0.5" cy="0.38" r="0.75">
          <stop offset="0" stopColor={shade(tint, -0.58)} />
          <stop offset="1" stopColor={shade(tint, -0.84)} />
        </radialGradient>
      </defs>
      <rect width="160" height="160" fill={`url(#${id}s)`} />
      {view === 'front' && <><ellipse cx="80" cy="140" rx="46" ry="6" fill="#000" opacity="0.4" />{draw}</>}
      {view === 'close' && <g transform="translate(-80 -86) scale(2)">{draw}</g>}
      {view === 'back' && (
        <g>
          <rect x="18" y="14" width="124" height="132" rx="8" fill="#fffdf8" stroke={shade(colour, 0.2)} strokeWidth="2" />
          <text x="30" y="34" fontSize="9" fontWeight="800" fill="#1b2430">{name.length > 22 ? `${name.slice(0, 21)}…` : name}</text>
          <rect x="30" y="40" width="100" height="1" fill="#d8dce1" />
          {back.map(([k, v], i) => (
            <g key={k}>
              <text x="30" y={56 + i * 22} fontSize="6" fontWeight="700" fill="#6b7480" letterSpacing="0.4">{k.toUpperCase()}</text>
              <text x="30" y={65 + i * 22} fontSize="7" fill="#1b2430">{String(v ?? '').length > 30 ? `${String(v).slice(0, 29)}…` : v}</text>
            </g>
          ))}
          <text x="130" y="140" textAnchor="end" fontSize="6" fontWeight="700" letterSpacing="0.6" fill="#0a5c43">brightmart</text>
        </g>
      )}
    </svg>
  )
}

// a picture for a department: the pack of its first article
export function DepartmentArt({ id, className }) {
  const first = PRODUCTS.find((p) => p.department === id)
  return <ProductArt product={first} className={className} decorative />
}
