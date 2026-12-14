// Brightmart store till: the point of sale of the stores, full screen, for touch and for a keyboard with a barcode
// scanner (the scanner types the code and presses Enter). The cashier rings up items by SKU or PLU, changes a quantity,
// voids a line, takes the loyalty card, asks a supervisor for a price override, suspends and resumes a basket, takes
// cash with change or a card, prints the receipt, and closes the day with an X or Z report. Returns (F5): with the receipt
// (or an online order number), without one (a supervisor approves), and exchanges, where the new items go in the same
// basket and the customer pays or gets back the difference.
//
// Each sale goes through the practice environment (brightmart-pos.js): the store server store-ops-prc-api, the POS
// database through pos-sys-api, SAP, loyalty and the event backbone. When the store server or posdb is down the till
// keeps selling and queues the sales, and sends them when it is back. Sign-in is the shared Brightmart session.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { canOpen, checkSignIn, clearSession, PRACTICE_PASSWORD, recordAudit, saveSession, userOf, useSession } from '../enterprise/auth.js'
import { catalog, DEFAULT_FLOAT, exchange, pendingText, FLOOR_LIMIT, itemOf, lookup, MAX_QTY, memberOf, onlineReturn, pointsFor, queueOf, quoteReturn, NO_RECEIPT_CASH_LIMIT, receiptsOf, resumeSale, RETURN_REASONS, returnSale, sale, storeOf, storeOfTeam, STORES, suspendedOf, suspendSale, syncQueue, tillClose, tillReport, totalsOf, voidSale, withPromotion } from '../../lab/brightmart-pos.js'
import { DEPARTMENTS } from '../../lab/platform-shop.js'
import LiveTrace from '../brightmart/LiveTrace.jsx'
import { callOf, useScreenCall } from '../brightmart/screen-calls.js'
import { useTraffic } from '../brightmart/useTraffic.js'
import { usePos } from './usePos.js'
import { at, Dialog, eur, Keypad, Receipt, ReturnDialog, SupervisorDialog, TillReport } from './parts.jsx'
import './pos.css'

export const TILL_MODULE = 'store' // the module of the Operations roles that may use the till (auth.js)
export const SUPERVISOR_ROLES = ['Operations administrator'] // the roles that approve overrides and a forced close
const BASKET_KEY = 'bm.pos.basket'
const REASONS = ['Price match', 'Damaged packaging', 'Wrong shelf label', 'Short dated', 'Customer goodwill']
const PRACTICE = ['jade.murphy', 'lena.dorsey']

const readBasket = () => {
  try {
    const b = JSON.parse(sessionStorage.getItem(BASKET_KEY))
    return b && Array.isArray(b.lines) ? b : null
  } catch {
    return null
  }
}
// ret: the return in the basket { of, lines: [{ n, sku, qty, reason }], approvedBy, card } or null
const emptyBasket = () => ({ lines: [], loyalty: null, ret: null })

// the basket lines as the engine prices them, with the live prices and the running promotion of the price engine
function pricedLines(state, lines) {
  const priced = lines.map((l) => {
    const item = itemOf(state, l.sku) ?? { name: l.sku, list: 0, price: 0 }
    const unit = l.override ? Number(l.override.price) : item.price
    return { ...l, name: item.name, list: item.list, unit, amount: Math.round(unit * l.qty * 100) / 100, saving: Math.round((item.list - unit) * l.qty * 100) / 100 }
  })
  return withPromotion(state, priced)
}

// ---------- signing in at the till ----------

function SignIn({ session, onSignIn, onSignOut }) {
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const submit = (e) => {
    e.preventDefault()
    setError(onSignIn(user, password) ?? '')
    setPassword('')
  }
  return (
    <main className="pos-signin-page">
      <form className="pos-signin" onSubmit={submit}>
        <h1 className="pos-brand">
          <b>Brightmart</b>
          <span>Store till</span>
        </h1>
        {session && (
          <p className="pos-error" role="alert">
            {session.name} is signed in as {session.role}, and that role cannot use the till.{' '}
            <button type="button" className="pos-link" onClick={onSignOut}>
              Sign out
            </button>
          </p>
        )}
        <label htmlFor="pos-user">User</label>
        <input id="pos-user" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus />
        <label htmlFor="pos-pass">Password</label>
        <input id="pos-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        {error && (
          <p className="pos-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="pos-btn pos-primary pos-big">
          Sign in <kbd>Enter</kbd>
        </button>
        <div className="pos-practice">
          <span>Practice users, password {PRACTICE_PASSWORD}</span>
          {PRACTICE.map((id) => (
            <button key={id} type="button" onClick={() => (setUser(id), setPassword(''), document.getElementById('pos-pass')?.focus())}>
              {id} <small>{userOf(id)?.role === 'Store associate' ? 'Cashier' : 'Supervisor'}</small>
            </button>
          ))}
        </div>
      </form>
    </main>
  )
}

// ---------- the till ----------

export default function Pos() {
  const session = useSession()
  const allowed = canOpen(session, TILL_MODULE)
  const [store, setStore] = useState(() => readBasket()?.store ?? storeOfTeam(userOf(session?.user)?.team))
  const { state, run, update, waiting, down } = usePos(store)
  useTraffic()

  useEffect(() => {
    const before = document.title
    document.title = 'Brightmart till'
    return () => {
      document.title = before
    }
  }, [])

  const audit = useCallback((entry) => update((s) => recordAudit(s, { portal: 'pos', ...entry })), [update])
  // the till reads the figures of its store when it opens, and again for another store
  useScreenCall(allowed ? callOf('pos', 'store-till-exp-api', 'the store', store, `/stores/${store}/dashboard`) : null, update)
  const signIn = (name, password) => {
    const r = checkSignIn(name, password)
    if (!r.ok) {
      audit({ who: name, result: `Failed: ${r.reason.toLowerCase()}` })
      return r.message
    }
    if (!canOpen(r.session, TILL_MODULE)) {
      audit({ who: r.session.user, role: r.session.role, result: 'Refused: no till access' })
      return `${r.session.name} is ${r.session.role}. Only store staff and their supervisors use the till.`
    }
    audit({ who: r.session.user, role: r.session.role, result: 'Success' })
    saveSession(r.session)
    setStore(storeOfTeam(userOf(r.session.user)?.team))
    return ''
  }
  const signOut = () => {
    if (session) audit({ who: session.user, role: session.role, event: 'sign-out', result: 'Success' })
    clearSession()
  }

  if (!allowed) return <SignIn session={session} onSignIn={signIn} onSignOut={signOut} />
  return <Till key={session.user} session={session} store={store} setStore={setStore} state={state} run={run} update={update} audit={audit} waiting={waiting} down={down} onSignOut={signOut} />
}

function Till({ session, store, setStore, state, run, update, audit, waiting, down, onSignOut }) {
  const [basket, setBasket] = useState(() => {
    const b = readBasket()
    return b && b.store === store ? { lines: b.lines, loyalty: b.loyalty ?? null, ret: b.ret ?? null } : emptyBasket()
  })
  const [selected, setSelected] = useState(() => Math.max(0, (readBasket()?.lines?.length ?? 0) - 1))
  const [input, setInput] = useState('')
  // the article scanned last: the till reads what the store has of it
  const sku = basket.lines.at(-1)?.sku
  useScreenCall(callOf('pos', 'store-till-exp-api', 'the store stock of', sku, `/stores/${store}/stock/${sku}`), update)
  const [mode, setMode] = useState('sale') // sale | pay | receipt | items | eod | journal
  const [dialog, setDialog] = useState(null)
  const [message, setMessage] = useState({ kind: 'info', text: 'Scan an item or key in its code, then Enter.' })
  const [receipt, setReceipt] = useState(null)
  const [receipt2, setReceipt2] = useState(null) // the sale of an exchange, printed under its return
  const [dept, setDept] = useState(DEPARTMENTS[0].id)
  const [eod, setEod] = useState({ float: String(DEFAULT_FLOAT), counted: '', z: null })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    try {
      sessionStorage.setItem(BASKET_KEY, JSON.stringify({ store, ...basket }))
    } catch {
      // storage blocked: the basket lasts as long as the page
    }
  }, [basket, store])

  const lines = useMemo(() => pricedLines(state, basket.lines), [state, basket.lines])
  const totals = useMemo(() => totalsOf(lines), [lines])
  // the return in the basket, priced as the engine refunds it: due below zero is what goes back to the customer
  const ret = basket.ret ?? null
  const quote = useMemo(() => (ret ? quoteReturn(state, ret.of, ret.lines) : null), [state, ret])
  const back = quote?.total ?? 0
  const due = Math.round((totals.total - back) * 100) / 100
  const full = basket.lines.length > 0 || Boolean(ret)
  const pspDown = state.backends?.psp?.up === false
  const member = basket.loyalty ? memberOf(state, basket.loyalty) : null
  const storeInfo = storeOf(store)
  const queue = queueOf(state, store)
  const suspended = suspendedOf(state, store)
  const isSupervisor = SUPERVISOR_ROLES.includes(session.role)
  const say = (kind, text) => setMessage({ kind, text })
  const focusScan = () => setTimeout(() => document.getElementById('pos-scan')?.focus(), 0)

  const setLines = (fn) => setBasket((b) => ({ ...b, lines: fn(b.lines) }))
  const reset = () => {
    setBasket(emptyBasket())
    setSelected(0)
    setInput('')
  }

  // ---------- ringing up ----------

  const addItem = (code) => {
    const r = lookup(state, code)
    if (r.error) return say('error', r.error)
    const { item, qty } = r
    const i = basket.lines.findIndex((l) => l.sku === item.sku && !l.void && !l.override)
    if (i >= 0 && basket.lines[i].qty + qty > MAX_QTY) return say('error', `${item.name}: at most ${MAX_QTY} on one line.`)
    if (i >= 0) {
      setLines((ls) => ls.map((l, n) => (n === i ? { ...l, qty: l.qty + qty } : l)))
      setSelected(i)
    } else {
      setLines((ls) => [...ls, { sku: item.sku, qty, override: null, void: false }])
      setSelected(basket.lines.length)
    }
    setInput('')
    say('ok', `${qty > 1 ? `${qty} x ` : ''}${item.name} ${eur(item.price)}${item.price < item.list ? ` (was ${eur(item.list)})` : ''}`)
  }
  const current = basket.lines[selected]
  const needLine = () => {
    if (!current || current.void) {
      say('error', 'Select a line first (arrow keys or tap it).')
      return false
    }
    return true
  }
  const setQty = () => {
    if (!needLine()) return
    const n = Number(input)
    if (!Number.isInteger(n) || n < 1 || n > MAX_QTY) return say('error', `Key the new quantity (1 to ${MAX_QTY}), then Quantity.`)
    setLines((ls) => ls.map((l, i) => (i === selected ? { ...l, qty: n } : l)))
    setInput('')
    say('ok', `Quantity of ${lines[selected].name} set to ${n}.`)
  }
  const voidLine = () => {
    if (!needLine()) return
    setLines((ls) => ls.map((l, i) => (i === selected ? { ...l, void: true } : l)))
    say('warn', `Line ${selected + 1} voided: ${lines[selected].name}.`)
  }
  const checkSupervisor = (user, password) => {
    const r = checkSignIn(user, password)
    if (!r.ok) {
      audit({ who: user, event: 'supervisor-approval', result: `Failed: ${r.reason.toLowerCase()}` })
      return r
    }
    if (!SUPERVISOR_ROLES.includes(r.session.role)) {
      audit({ who: r.session.user, role: r.session.role, event: 'supervisor-approval', result: 'Refused: not a supervisor' })
      return { ok: false, message: `${r.session.name} is ${r.session.role} and cannot approve. Ask a supervisor (${SUPERVISOR_ROLES.join(', ')}).` }
    }
    return r
  }
  const priceOverride = () => {
    if (!needLine()) return
    const price = Number(input)
    if (input === '' || !Number.isFinite(price) || price < 0) return say('error', 'Key the new price, then Price.')
    const line = lines[selected]
    setDialog({ kind: 'override', price, line, reason: REASONS[0] })
  }
  const applyOverride = (sv, d) => {
    audit({ who: sv.user, role: sv.role, event: 'supervisor-approval', result: `Approved: price of ${d.line.sku} ${eur(d.line.unit)} -> ${eur(d.price)} (${d.reason}) for ${session.user}` })
    setLines((ls) => ls.map((l, i) => (i === selected ? { ...l, override: { price: d.price, by: sv.user, reason: d.reason } } : l)))
    setDialog(null)
    setInput('')
    say('ok', `Price of ${d.line.name} is now ${eur(d.price)}, approved by ${sv.name}.`)
    focusScan()
  }
  const takeCard = (card) => {
    const key = String(card ?? '').trim()
    if (!key) return setDialog({ kind: 'loyalty' })
    const m = memberOf(state, key)
    if (!m && state.backends?.loyalty?.up !== false) return say('error', `${key} is not a loyalty card we know.`)
    if (m?.frozen) return say('error', `The account of ${m.name} is frozen.`)
    setBasket((b) => ({ ...b, loyalty: m?.id ?? key.toUpperCase() }))
    setInput('')
    setDialog(null)
    say('ok', m ? `Loyalty card of ${m.name}, ${m.tier}, ${m.points} points.` : `Card ${key} taken offline: the loyalty platform does not answer, points are credited later.`)
    focusScan()
  }
  const suspendOrResume = () => {
    if (ret) return say('error', 'A basket with a return is finished or voided, not suspended.')
    if (!basket.lines.length) {
      if (!suspended.length) return say('info', 'No sale is suspended at this store.')
      return setDialog({ kind: 'resume' })
    }
    const r = run(suspendSale, { store, cashier: session.user, lines: basket.lines, loyaltyId: basket.loyalty, label: member?.name ?? '' })
    if (!r.ok) return say('error', r.summary)
    reset()
    say('ok', `${r.summary} Resume it from any till of the store with Suspend/Resume.`)
  }
  const resume = (id) => {
    const r = run(resumeSale, id)
    if (!r.ok) return say('error', r.summary)
    setBasket({ lines: r.basket.lines, loyalty: r.basket.loyaltyId })
    setSelected(r.basket.lines.length - 1)
    setDialog(null)
    say('ok', r.summary)
    focusScan()
  }
  const voidWholeSale = () => {
    if (!full) return say('info', 'There is no sale to void.')
    setDialog({ kind: 'voidSale' })
  }
  const confirmVoidSale = () => {
    // a return that was not refunded moved nothing: only the sale lines count as a voided sale
    if (basket.lines.some((l) => !l.void)) run(voidSale, { store, cashier: session.user, lines: basket.lines.filter((l) => !l.void) })
    reset()
    setDialog(null)
    say('warn', 'Sale voided. Nothing was charged or refunded.')
    focusScan()
  }
  const goPay = () => {
    if (!totals.items && !ret) return say('error', 'The basket is empty.')
    if (quote?.error) return say('error', quote.error)
    setMode('pay')
    setInput('')
    say('info', due > 0 ? `To pay ${eur(due)}. Key the cash given and Enter, or take the card.` : due < 0 ? `Refund ${eur(-due)}: choose how it goes back (Enter: to the original tender).` : 'Nothing to pay: Enter completes the exchange.')
  }

  // ---------- returns ----------

  const startReturn = () => {
    if (ret) return say('error', 'The basket has a return already. Finish it or void it (F8) first.')
    setDialog({ kind: 'return' })
  }
  // from the return dialog: { of, online, lines, card, loyaltyId } of a receipt or an online order, or { of: null, lines }
  const takeReturn = (r) => {
    if (r.online) {
      const out = run(onlineReturn, { store, till: 'T01', cashier: session.user, orderId: r.of, lines: r.lines })
      if (!out.ok) return say('error', out.summary)
      setDialog(null)
      setReceipt(out.receipt)
      setReceipt2(null)
      setMode('receipt')
      return say('ok', out.summary)
    }
    if (!r.of) return setDialog({ kind: 'noReceipt', lines: r.lines, total: r.total })
    setBasket((b) => ({ ...b, ret: { of: r.of, lines: r.lines, card: r.card, approvedBy: null }, loyalty: b.loyalty ?? r.loyaltyId ?? null }))
    setDialog(null)
    say('ok', `Return of ${r.of} in the basket: ${eur(r.total)} back. Scan new items for an exchange, or F10 to refund.`)
    focusScan()
  }

  // ---------- paying ----------

  // method: the tender of what is due; refund: where a refund goes ('original', 'card', 'pending', 'cash', 'credit')
  const pay = (method, tendered, refund) => {
    if (busy) return
    setBusy(true)
    say('info', method === 'card' || refund === 'card' || (refund === 'original' && ret?.card) ? 'Card terminal: waiting for the card...' : 'Processing...')
    // let the screen show the message before the engine works
    setTimeout(() => {
      const common = { store, till: 'T01', cashier: session.user }
      const back = ret && { of: ret.of, approvedBy: ret.approvedBy, refund }
      const r = !ret
        ? run(sale, { ...common, lines: basket.lines, loyaltyId: basket.loyalty, payment: { method, tendered } })
        : totals.items
          ? run(exchange, { ...common, ...back, returnLines: ret.lines, lines: basket.lines, loyaltyId: basket.loyalty, payment: { method, tendered } })
          : run(returnSale, { ...common, ...back, lines: ret.lines })
      setBusy(false)
      if (!r.ok) return say('error', r.summary)
      setReceipt(r.receipt)
      setReceipt2(r.sale ?? null)
      reset()
      setMode('receipt')
      say(r.offline || r.receipt.pending?.includes('psp') ? 'warn' : 'ok', r.summary)
    }, 30)
  }
  const payCash = (amount) => {
    const tendered = amount === undefined ? (input === '' ? due : Number(input)) : amount
    if (!Number.isFinite(tendered) || tendered < due) return say('error', `Cash given ${eur(tendered)} is less than ${eur(due)}.`)
    pay('cash', tendered)
  }
  const refundTo = (how) => (due < 0 ? pay(null, undefined, how) : null)

  // ---------- end of day ----------

  const closeTill = (force = false, by = null) => {
    if (eod.counted === '') return say('error', 'Count the cash in the drawer and key the amount first.')
    const r = run(tillClose, { store, cashier: by ? `${session.user} (forced by ${by})` : session.user, counted: Number(eod.counted), float: Number(eod.float), force })
    if (!r.ok) {
      say('error', r.summary)
      if (r.report?.queued) setDialog({ kind: 'force' })
      return
    }
    setEod((e) => ({ ...e, counted: '', z: r.report }))
    say(r.report.reconciliation.match && r.report.overShort === 0 ? 'ok' : 'warn', r.summary)
  }
  const syncNow = () => {
    const r = run(syncQueue, { store })
    say(r.left ? 'warn' : 'ok', r.summary)
  }

  // ---------- the keyboard ----------

  useEffect(() => {
    if (dialog) return undefined
    const onKey = (e) => {
      const k = e.key
      const keys = {
        // in the pay screen of a refund: F2 back to the card, F3 cash, F4 store credit
        F2: () => (mode === 'pay' ? (due < 0 ? ret?.card && refundTo(pspDown ? 'pending' : 'card') : due > 0 && pay('card')) : mode === 'sale' && setQty()),
        F3: () => (mode === 'pay' ? refundTo('cash') : mode === 'sale' && voidLine()),
        F4: () => (mode === 'pay' ? refundTo('credit') : mode === 'sale' && priceOverride()),
        F5: () => mode === 'sale' && startReturn(),
        F6: () => mode === 'sale' && takeCard(input),
        F7: () => mode === 'sale' && suspendOrResume(),
        F8: () => mode === 'sale' && voidWholeSale(),
        F9: () => setMode((m) => (m === 'items' ? 'sale' : 'items')),
        F10: () => (mode === 'sale' || mode === 'items' ? goPay() : null),
        Escape: () => {
          if (mode === 'receipt' || mode === 'pay' || mode === 'items' || mode === 'journal' || mode === 'eod') setMode('sale')
          setInput('')
          focusScan()
        },
      }
      if (keys[k]) {
        e.preventDefault()
        keys[k]()
        return
      }
      if (mode === 'sale' && (k === 'ArrowUp' || k === 'ArrowDown') && basket.lines.length) {
        e.preventDefault()
        setSelected((n) => Math.min(basket.lines.length - 1, Math.max(0, n + (k === 'ArrowUp' ? -1 : 1))))
      }
      if (mode === 'receipt' && k === 'Enter') {
        e.preventDefault()
        setMode('sale')
        focusScan()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const submitScan = (e) => {
    e.preventDefault()
    if (mode === 'pay') return due > 0 ? payCash() : due < 0 ? refundTo('original') : pay(null)
    if (!input.trim()) return full ? goPay() : say('info', 'Scan an item first.')
    addItem(input)
  }
  const keypad = (k) => {
    setInput((v) => (k === 'back' ? v.slice(0, -1) : k === 'clear' ? '' : `${v}${k}`))
    focusScan()
  }

  // ---------- the screen ----------

  const online = !down
  const fn = (label, key, action, opts = {}) => (
    <button type="button" className={`pos-fn${opts.tone ? ` is-${opts.tone}` : ''}`} onClick={() => (action(), opts.keep || focusScan())} disabled={busy || opts.disabled}>
      <span>{label}</span>
      {key && <kbd>{key}</kbd>}
    </button>
  )
  const xReport = tillReport(state, { store, float: Number(eod.float) })

  return (
    <div className="pos-app">
      <header className="pos-top">
        <h1 className="pos-brand">
          <b>Brightmart</b>
          <span>Till T01</span>
        </h1>
        <label className="pos-store">
          <span className="pos-sr">Store</span>
          {session.role === 'Store associate' || full ? (
            <span>{storeInfo?.name ?? store}</span>
          ) : (
            <select value={store} onChange={(e) => setStore(e.target.value)}>
              {STORES.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          )}
        </label>
        <span className="pos-who">
          {session.name} <small>{isSupervisor ? 'Supervisor' : 'Cashier'}</small>
        </span>
        <span className="pos-clock">{at(state.clock)}</span>
        <button type="button" className={`pos-net ${online ? 'is-on' : 'is-off'}`} onClick={() => setMode('journal')} title={online ? 'The store server answers' : `Offline: ${down.reason}`}>
          <i aria-hidden="true" />
          {online ? 'Store server online' : 'Offline'}
          {waiting > 0 && <b>{waiting} queued</b>}
        </button>
        <nav className="pos-top-actions">
          <button type="button" onClick={() => setMode(mode === 'journal' ? 'sale' : 'journal')} aria-pressed={mode === 'journal'}>
            Journal
          </button>
          <button type="button" onClick={() => (full ? say('error', 'Finish or suspend the sale before the end of day.') : setMode(mode === 'eod' ? 'sale' : 'eod'))} aria-pressed={mode === 'eod'}>
            End of day
          </button>
          <button type="button" onClick={() => (full ? say('error', 'Finish or suspend the sale before you sign off.') : onSignOut())}>
            Sign off
          </button>
        </nav>
      </header>

      {!online && (
        <p className="pos-offline" role="status">
          Offline mode: {down.reason}. Sales are kept on the till and sent when the store server is back. Cards are approved offline up to {eur(FLOOR_LIMIT)} only while the card network is down.
        </p>
      )}

      <main className="pos-main">
        <section className="pos-basket" aria-label="Basket">
          <form className="pos-scan" onSubmit={submitScan}>
            <label htmlFor="pos-scan">{mode === 'pay' ? (due > 0 ? 'Cash given' : 'Refund') : 'Scan or key item'}</label>
            <input id="pos-scan" value={input} onChange={(e) => setInput(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus inputMode={mode === 'pay' ? 'decimal' : 'text'} placeholder={mode === 'pay' ? eur(Math.abs(due)) : 'H-100, 4011 or 3*H-100'} disabled={mode === 'receipt' || mode === 'eod' || busy} />
            <button type="submit" className="pos-btn pos-primary" disabled={mode === 'receipt' || mode === 'eod' || busy}>
              {mode === 'pay' ? (due > 0 ? 'Cash' : due < 0 ? 'Refund' : 'Complete') : 'Enter'}
            </button>
          </form>
          {basket.loyalty && (
            <div className="pos-member">
              <b>{member ? member.name : basket.loyalty}</b>
              <span>{member ? `${member.tier} · ${member.points} points · earns ${pointsFor(member, totals.total)} on this sale` : 'Card taken offline'}</span>
              <button type="button" className="pos-link" onClick={() => setBasket((b) => ({ ...b, loyalty: null }))}>
                Remove card
              </button>
            </div>
          )}
          {ret && (
            <div className="pos-member pos-return">
              <b>RETURN {ret.of ?? 'without receipt'}</b>
              <span>{quote?.error ?? `${quote.lines.reduce((n, l) => n + l.qty, 0)} item(s) back, -${eur(back)}${ret.approvedBy ? ` · approved by ${ret.approvedBy}` : ''}${ret.card ? ' · paid by card' : ''}`}</span>
              <button type="button" className="pos-link" onClick={() => (setBasket((b) => ({ ...b, ret: null })), say('info', 'Return taken out of the basket.'))}>
                Remove return
              </button>
            </div>
          )}
          <div className="pos-lines" role="listbox" aria-label="Basket lines" aria-activedescendant={lines.length ? `pos-line-${selected}` : undefined}>
            {!lines.length && !ret && <p className="pos-empty">{receipt && mode === 'receipt' ? `${receipt.kind ? 'Return' : 'Sale'} complete.` : 'The basket is empty.'}</p>}
            {lines.map((l, i) => (
              <div key={i} id={`pos-line-${i}`} role="option" aria-selected={i === selected} className={`pos-line${i === selected ? ' is-on' : ''}${l.void ? ' is-void' : ''}`} onClick={() => (setSelected(i), focusScan())}>
                <span className="pos-line-n">{i + 1}</span>
                <span className="pos-line-name">
                  {l.name}
                  <small>
                    {l.sku}
                    {l.override ? ` · price changed (${l.override.reason}, ${l.override.by})` : l.unit < l.list ? ` · offer, was ${eur(l.list)}` : ''}
                    {l.promo ? ` · ${l.promo.code} ${l.promo.text}, -${eur(l.promo.off)}` : ''}
                    {l.void ? ' · VOID' : ''}
                  </small>
                </span>
                <span className="pos-line-qty">
                  {!l.void && mode === 'sale' && (
                    <button type="button" aria-label={`One less ${l.name}`} onClick={(e) => (e.stopPropagation(), setLines((ls) => ls.map((x, n) => (n === i ? { ...x, qty: Math.max(1, x.qty - 1) } : x))))}>
                      −
                    </button>
                  )}
                  <b>{l.qty}</b>
                  {!l.void && mode === 'sale' && (
                    <button type="button" aria-label={`One more ${l.name}`} onClick={(e) => (e.stopPropagation(), setLines((ls) => ls.map((x, n) => (n === i ? { ...x, qty: Math.min(MAX_QTY, x.qty + 1) } : x))))}>
                      +
                    </button>
                  )}
                </span>
                <span className="pos-line-unit">{eur(l.unit)}</span>
                <span className="pos-line-amount">{l.void ? '' : eur(l.amount)}</span>
              </div>
            ))}
            {(quote?.lines ?? []).map((l, i) => (
              <div key={`r${i}`} className="pos-line is-return">
                <span className="pos-line-n">R</span>
                <span className="pos-line-name">
                  {l.name}
                  <small>
                    {l.sku} · RETURN · {RETURN_REASONS.find((x) => x.id === l.reason)?.text}
                    {l.damaged ? ' · to the damaged location' : ''}
                  </small>
                </span>
                <span className="pos-line-qty">
                  <b>-{l.qty}</b>
                </span>
                <span className="pos-line-unit">{eur(l.unit)}</span>
                <span className="pos-line-amount">-{eur(l.amount)}</span>
              </div>
            ))}
          </div>
          <footer className="pos-totals">
            <span>
              {totals.items} item(s)
              {totals.savings > 0 && <small> · savings {eur(totals.savings)}</small>}
              {ret && <small> · return -{eur(back)}</small>}
            </span>
            <b>
              <small>{due < 0 ? 'Refund' : 'Total'}</small> {eur(Math.abs(due))}
            </b>
          </footer>
        </section>

        <aside className="pos-side" aria-label="Till functions">
          {mode === 'sale' && (
            <>
              <div className="pos-fns">
                {fn('Quantity', 'F2', setQty)}
                {fn('Void line', 'F3', voidLine, { tone: 'warn' })}
                {fn('Price', 'F4', priceOverride)}
                {fn('Return', 'F5', startReturn, { keep: true, disabled: Boolean(ret) })}
                {fn('Loyalty card', 'F6', () => takeCard(input))}
                {fn(basket.lines.length ? 'Suspend' : `Resume${suspended.length ? ` (${suspended.length})` : ''}`, 'F7', suspendOrResume)}
                {fn('Void sale', 'F8', voidWholeSale, { tone: 'warn' })}
                {fn('Items', 'F9', () => setMode('items'), { keep: true })}
                {fn(due < 0 ? `Refund ${eur(-due)}` : `Pay ${eur(due)}`, 'F10', goPay, { tone: 'go', disabled: !totals.items && !ret })}
              </div>
              <Keypad onKey={keypad} />
            </>
          )}

          {mode === 'items' && (
            <div className="pos-items">
              <div className="pos-tabs" role="tablist">
                {DEPARTMENTS.map((d) => (
                  <button key={d.id} type="button" role="tab" aria-selected={dept === d.id} style={{ '--dept': d.colour }} onClick={() => setDept(d.id)}>
                    {d.name}
                  </button>
                ))}
              </div>
              <div className="pos-tiles">
                {catalog(state)
                  .filter((x) => x.department === dept)
                  .map((x) => (
                    <button key={x.sku} type="button" className="pos-tile" onClick={() => (addItem(x.sku), focusScan())}>
                      <b>{x.name}</b>
                      <span>{x.unit}</span>
                      <span>
                        {eur(x.price)} · {x.plu ? `PLU ${x.plu}` : x.sku}
                      </span>
                    </button>
                  ))}
              </div>
              <button type="button" className="pos-btn" onClick={() => (setMode('sale'), focusScan())}>
                Back to the sale <kbd>F9</kbd>
              </button>
            </div>
          )}

          {mode === 'pay' && due < 0 && (
            <div className="pos-pay">
              <p className="pos-due">
                <small>Refund</small>
                {eur(-due)}
              </p>
              <div className="pos-tender">
                {ret?.card && (
                  <button type="button" className="pos-fn is-go" disabled={busy} onClick={() => refundTo(pspDown ? 'pending' : 'card')}>
                    <span>{pspDown ? 'Card refund later (pending)' : 'To the card'}</span>
                    <kbd>F2</kbd>
                  </button>
                )}
                <button type="button" className={`pos-fn${ret?.card ? '' : ' is-go'}`} disabled={busy || (ret?.card && !pspDown)} onClick={() => refundTo('cash')}>
                  <span>Cash{ret?.of ? '' : `, up to ${eur(NO_RECEIPT_CASH_LIMIT)}`}</span>
                  <kbd>F3</kbd>
                </button>
                <button type="button" className="pos-fn" disabled={busy} onClick={() => refundTo('credit')}>
                  <span>Store credit</span>
                  <kbd>F4</kbd>
                </button>
              </div>
              <p className="pos-lead">
                {ret?.card
                  ? pspDown
                    ? 'The payment provider does not answer: refund in cash or as store credit, or keep the card refund pending (the store server retries it).'
                    : 'Paid by card: the refund goes back to the card, on the authorisation of the sale.'
                  : ret?.of
                    ? 'Paid in cash: the refund comes from the drawer.'
                    : `Without a receipt: store credit, or cash up to ${eur(NO_RECEIPT_CASH_LIMIT)}.`}
              </p>
              <button type="button" className="pos-btn" disabled={busy} onClick={() => (setMode('sale'), focusScan())}>
                Back to the sale <kbd>Esc</kbd>
              </button>
            </div>
          )}

          {mode === 'pay' && due === 0 && (
            <div className="pos-pay">
              <p className="pos-due">
                <small>Exchange, nothing to pay</small>
                {eur(0)}
              </p>
              <button type="button" className="pos-btn pos-primary pos-big" disabled={busy} onClick={() => pay(null)}>
                Complete the exchange <kbd>Enter</kbd>
              </button>
              <button type="button" className="pos-btn" disabled={busy} onClick={() => (setMode('sale'), focusScan())}>
                Back to the sale <kbd>Esc</kbd>
              </button>
            </div>
          )}

          {mode === 'pay' && due > 0 && (
            <div className="pos-pay">
              <p className="pos-due">
                <small>{ret ? 'Difference to pay' : 'To pay'}</small>
                {eur(due)}
              </p>
              <div className="pos-tender">
                {[due, ...[5, 10, 20, 50].filter((n) => n > due).slice(0, 3)].map((n, i) => (
                  <button key={i} type="button" className="pos-fn" disabled={busy} onClick={() => payCash(n)}>
                    <span>{i === 0 ? 'Exact cash' : `Cash ${eur(n)}`}</span>
                  </button>
                ))}
                <button type="button" className="pos-fn is-go" disabled={busy} onClick={() => pay('card')}>
                  <span>Card</span>
                  <kbd>F2</kbd>
                </button>
              </div>
              {input !== '' && Number(input) >= due && <p className="pos-change">Change {eur(Number(input) - due)}</p>}
              <Keypad onKey={keypad} />
              <button type="button" className="pos-btn" disabled={busy} onClick={() => (setMode('sale'), focusScan())}>
                Back to the sale <kbd>Esc</kbd>
              </button>
            </div>
          )}

          {mode === 'receipt' && receipt && (
            <div className="pos-after">
              <Receipt receipt={receipt} store={storeOf(receipt.store)} member={receipt.loyaltyId ? memberOf(state, receipt.loyaltyId) : null} cashierName={session.name.split(' ')[0]} />
              {receipt2 && <Receipt receipt={receipt2} store={storeOf(receipt2.store)} member={receipt2.loyaltyId ? memberOf(state, receipt2.loyaltyId) : null} cashierName={session.name.split(' ')[0]} />}
              {(receipt2 ?? receipt).payment?.change > 0 && <p className="pos-change is-big">Change {eur((receipt2 ?? receipt).payment.change)}</p>}
              {receipt.kind && receipt.refund.method === 'cash' && receipt.refund.amount > 0 && <p className="pos-change is-big">Give back {eur(receipt.refund.amount)} in cash</p>}
              <button type="button" className="pos-btn pos-primary pos-big" onClick={() => (setMode('sale'), focusScan())} autoFocus>
                Next customer <kbd>Enter</kbd>
              </button>
            </div>
          )}

          {mode === 'journal' && (
            <div className="pos-journal">
              <div className="pos-row">
                <h2>Journal of {storeInfo?.name ?? store}</h2>
                <button type="button" className="pos-btn" onClick={syncNow} disabled={!queue.length}>
                  Send queue now
                </button>
              </div>
              <p className="pos-lead">{queue.length ? `${queue.length} sale(s) wait: ${queue[0].lastError ?? 'not sent yet'}.` : 'Nothing waits: every sale reached the store server.'}</p>
              <ol className="pos-journal-list">
                {receiptsOf(state, store)
                  .slice()
                  .reverse()
                  .slice(0, 40)
                  .map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => (setReceipt(r), setReceipt2(null), setMode('receipt'))}>
                        <b>{r.id}</b>
                        <span>{at(r.t).slice(11)}</span>
                        <span>{r.kind ? `-${eur(r.total)}` : eur(r.total)}</span>
                        <span>{r.kind ? `return, ${r.refund.method === 'credit' ? 'store credit' : r.refund.method}` : r.payment.method}</span>
                        <span className={`pos-pill ${r.pending.includes('posdb') ? 'is-off' : r.pending.length ? 'is-warn' : 'is-on'}`}>{r.pending.includes('posdb') ? 'Queued' : r.pending.length ? `Waiting: ${pendingText(r.pending)}` : r.z ? `Z ${r.z}` : 'Booked'}</span>
                      </button>
                    </li>
                  ))}
              </ol>
            </div>
          )}

          {mode === 'eod' && (
            <div className="pos-eod">
              {eod.z ? (
                <>
                  <TillReport report={eod.z} kind="Z" />
                  <button type="button" className="pos-btn pos-primary pos-big" onClick={() => (setEod((e) => ({ ...e, z: null })), setMode('sale'), focusScan())}>
                    Start the next day
                  </button>
                </>
              ) : (
                <>
                  <TillReport report={xReport} kind="X" blind />
                  <form
                    className="pos-form"
                    onSubmit={(e) => {
                      e.preventDefault()
                      closeTill()
                    }}
                  >
                    <label htmlFor="pos-float">Opening float</label>
                    <input id="pos-float" inputMode="decimal" value={eod.float} onChange={(e) => setEod((x) => ({ ...x, float: e.target.value }))} />
                    <label htmlFor="pos-count">Cash counted in the drawer (count before you look at the report)</label>
                    <input id="pos-count" inputMode="decimal" value={eod.counted} onChange={(e) => setEod((x) => ({ ...x, counted: e.target.value }))} autoFocus />
                    <button type="submit" className="pos-btn pos-primary pos-big">
                      Close the till (Z report)
                    </button>
                  </form>
                </>
              )}
            </div>
          )}
        </aside>
      </main>

      <footer className={`pos-msg is-${message.kind}`}>
        {/* one live region that stays in the page (a role that changes is not announced): errors interrupt */}
        <span role="status" aria-live={message.kind === 'error' ? 'assertive' : 'polite'}>
          {message.text}
        </span>
        {mode === 'pay' && due < 0 ? (
          <small>
            <kbd>Enter</kbd> original tender · <kbd>F2</kbd> to the card · <kbd>F3</kbd> cash · <kbd>F4</kbd> store credit · <kbd>Esc</kbd> back
          </small>
        ) : (
        <small>
          <kbd>Enter</kbd> add / pay · <kbd>↑</kbd>
          <kbd>↓</kbd> line · <kbd>F2</kbd> qty · <kbd>F3</kbd> void · <kbd>F4</kbd> price · <kbd>F5</kbd> return · <kbd>F6</kbd> card · <kbd>F7</kbd> suspend · <kbd>F8</kbd> void sale · <kbd>F9</kbd> items · <kbd>F10</kbd> pay · <kbd>Esc</kbd> back · <kbd>Ctrl</kbd>+<kbd>.</kbd> live trace
        </small>
        )}
      </footer>

      {dialog?.kind === 'return' && <ReturnDialog state={state} store={store} recent={receiptsOf(state, store).filter((r) => !r.kind).slice(-4).reverse()} onTake={takeReturn} onClose={() => (setDialog(null), focusScan())} />}
      {dialog?.kind === 'noReceipt' && (
        <SupervisorDialog
          what={`Return without a receipt: ${dialog.lines.reduce((n, l) => n + Number(l.qty), 0)} item(s), ${eur(dialog.total)} at today's price. Refunded as store credit, or in cash up to ${eur(NO_RECEIPT_CASH_LIMIT)}.`}
          check={checkSupervisor}
          onClose={() => (setDialog(null), focusScan())}
          onApprove={(sv) => {
            audit({ who: sv.user, role: sv.role, event: 'supervisor-approval', result: `Approved: return without receipt, ${eur(dialog.total)}, for ${session.user}` })
            setBasket((b) => ({ ...b, ret: { of: null, lines: dialog.lines, card: false, approvedBy: sv.user } }))
            setDialog(null)
            say('ok', `Return without receipt approved by ${sv.name}. F10 to refund, or scan new items for an exchange.`)
            focusScan()
          }}
        />
      )}

      {dialog?.kind === 'override' && (
        <SupervisorDialog what={`Change the price of ${dialog.line.name} from ${eur(dialog.line.unit)} to ${eur(dialog.price)}.`} check={checkSupervisor} onClose={() => (setDialog(null), focusScan())} onApprove={(sv) => applyOverride(sv, dialog)}>
          <label htmlFor="pos-reason">Reason</label>
          <select id="pos-reason" value={dialog.reason} onChange={(e) => setDialog((d) => ({ ...d, reason: e.target.value }))}>
            {REASONS.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </SupervisorDialog>
      )}
      {dialog?.kind === 'force' && (
        <SupervisorDialog
          what={`${queue.length} sale(s) are still on the till and not in the POS database. Close anyway? The Z report will show them as missing until the queue is sent.`}
          check={checkSupervisor}
          onClose={() => setDialog(null)}
          onApprove={(sv) => {
            audit({ who: sv.user, role: sv.role, event: 'supervisor-approval', result: `Approved: forced close of ${store} with ${queue.length} queued sale(s)` })
            setDialog(null)
            closeTill(true, sv.user)
          }}
        />
      )}
      {dialog?.kind === 'loyalty' && (
        <Dialog title="Loyalty card" onClose={() => (setDialog(null), focusScan())}>
          <form
            className="pos-form"
            onSubmit={(e) => {
              e.preventDefault()
              takeCard(new FormData(e.currentTarget).get('card'))
            }}
          >
            <label htmlFor="pos-card">Scan the card or key the member number</label>
            <input id="pos-card" name="card" autoComplete="off" spellCheck={false} placeholder="LM-C-7" />
            <div className="pos-practice">
              <span>Practice cards</span>
              {['C-7', 'C-12', 'C-19', 'C-23'].map((id) => (
                <button key={id} type="button" onClick={() => takeCard(id)}>
                  LM-{id} <small>{memberOf(state, id)?.name}</small>
                </button>
              ))}
            </div>
            <button type="submit" className="pos-btn pos-primary">
              Take the card <kbd>Enter</kbd>
            </button>
          </form>
        </Dialog>
      )}
      {dialog?.kind === 'resume' && (
        <Dialog title="Resume a suspended sale" onClose={() => (setDialog(null), focusScan())}>
          <ol className="pos-journal-list">
            {suspended.map((x) => (
              <li key={x.id}>
                <button type="button" onClick={() => resume(x.id)}>
                  <b>{x.id}</b>
                  <span>{at(x.t).slice(11)}</span>
                  <span>{x.lines.length} line(s)</span>
                  <span>{x.label || x.cashier}</span>
                </button>
              </li>
            ))}
          </ol>
        </Dialog>
      )}
      {dialog?.kind === 'voidSale' && (
        <Dialog title="Void the sale" onClose={() => (setDialog(null), focusScan())}>
          <p className="pos-lead">
            Void all {totals.items} item(s), {eur(totals.total)}? Nothing is charged and the void is counted on the Z report.
          </p>
          <div className="pos-row">
            <button type="button" className="pos-btn" onClick={() => (setDialog(null), focusScan())}>
              Keep the sale <kbd>Esc</kbd>
            </button>
            <button type="button" className="pos-btn pos-danger" onClick={confirmVoidSale}>
              Void the sale
            </button>
          </div>
        </Dialog>
      )}
      <LiveTrace app="pos" />
    </div>
  )
}

