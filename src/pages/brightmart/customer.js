// Who is signed in to the Brightmart web shop and the phone app: the customer's own sign-in, kept apart from the staff
// sign-in of the portals ('bm.session'). The session lives in localStorage under 'bm.customer' ({ id, name, email,
// channel, remember, at, expires }), so every tab of the browser, the shop and the phone alike, shares it.
// A wrong password is reported through the shop's state hook (signInFailed of brightmart-shop.js: Splunk counts it,
// and ServiceNow gets an incident after 5 in 15 minutes); after LOCK_AFTER failures the form locks for LOCK_MINUTES
// practice minutes, counted on the clock of the practice environment.
import { useEffect, useRef, useState } from 'react'
import { CUSTOMER } from '../../lab/brightmart-shop.js'
import { eventsFor, stampOf } from '../../lab/brightmart-events.js'
import { MINUTE } from '../../lab/platform.js'

// The one customer account of the practice shop. The password is a practice value and is shown as a hint.
export const PRACTICE_ACCOUNT = { id: CUSTOMER.id, name: CUSTOMER.name, email: CUSTOMER.email, password: 'Groceries-2026' }

export const SESSION_KEY = 'bm.customer'
const REMEMBERED_KEY = 'bm.customer.remembered' // the e-mail to fill in next time, when "Remember me" was ticked
const SIGNED_IN_KEY = 'bm.customer.signins' // { email: practice clock of the last good sign-in }: failures before it no longer count
const CHANGED = 'bm-customer-change' // tells the other parts of this tab; other tabs hear the storage event
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000
const SESSION_MS = 12 * 60 * 60 * 1000
export const LOCK_AFTER = 5
export const LOCK_MINUTES = 15
const LOCK_MS = LOCK_MINUTES * MINUTE
// where the practice customer signs in from: the home broadband for the website, the mobile network for the app
const IP = { web: '198.51.100.23', mobile: '203.0.113.58' }

const store = () => (typeof window === 'undefined' ? null : window.localStorage)
function read(key) {
  try {
    return JSON.parse(store()?.getItem(key) ?? 'null')
  } catch {
    return null
  }
}
function write(key, value) {
  try {
    if (value == null) store()?.removeItem(key)
    else store()?.setItem(key, JSON.stringify(value))
  } catch {
    // storage blocked: it lasts as long as the page
  }
}
const changed = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(CHANGED))

export const normal = (email) => String(email ?? '').trim().toLowerCase()

// the signed-in customer, or null (none, malformed or expired)
export function readSession() {
  const s = read(SESSION_KEY)
  if (!s || typeof s !== 'object' || typeof s.email !== 'string' || typeof s.id !== 'string') return null
  if (!Number.isFinite(s.expires) || Date.now() > s.expires) return null
  return { id: s.id, name: s.name || s.email, email: s.email, channel: s.channel ?? 'web', remember: Boolean(s.remember), at: s.at, expires: s.expires }
}

export const rememberedEmail = () => (typeof read(REMEMBERED_KEY) === 'string' ? read(REMEMBERED_KEY) : '')

// The signed-in customer, kept in step with the other parts of this tab and with the other tabs
export function useCustomer() {
  const [customer, setCustomer] = useState(readSession)
  useEffect(() => {
    const sync = () => setCustomer(readSession())
    const onStorage = (e) => (e.key === SESSION_KEY || e.key === null) && sync()
    window.addEventListener(CHANGED, sync)
    window.addEventListener('storage', onStorage)
    // an expired session ends while the page is open
    const timer = setInterval(sync, 60000)
    sync()
    return () => {
      window.removeEventListener(CHANGED, sync)
      window.removeEventListener('storage', onStorage)
      clearInterval(timer)
    }
  }, [])
  return customer
}

// The lock of an e-mail address: failures since its last good sign-in, within 15 practice minutes of the newest one.
// Each attempt takes a practice minute (the shop's state hook moves the clock on), and the lock runs 15 minutes
// from the end of the attempt that set it.
// -> { failures, left, locked, until, minutes, at }
export function lockOf(state, email) {
  const who = normal(email)
  const since = read(SIGNED_IN_KEY)?.[who] ?? -Infinity
  const failures = eventsFor(state, { type: 'signin.failed' }).filter((e) => normal(e.payload?.user) === who && e.t > since)
  const newest = failures[0]
  const recent = newest ? failures.filter((e) => newest.t - e.t < LOCK_MS).length : 0
  const until = newest ? newest.t + MINUTE + LOCK_MS : 0
  const clock = state?.clock ?? 0
  const locked = recent >= LOCK_AFTER && clock < until
  // failures older than a lock would last no longer count against the next attempt
  const stale = !newest || clock >= until
  return { failures: stale ? 0 : recent, left: locked ? 0 : stale ? LOCK_AFTER : Math.max(0, LOCK_AFTER - recent), locked, until, minutes: locked ? Math.ceil((until - clock) / MINUTE) : 0, at: locked ? stampOf(until).slice(11, 16) : null }
}

// signIn({ email, password, remember, channel }, { state, fail }) -> { ok: true, customer } | { ok: false, locked, lock }
// state: the practice environment; fail(details) reports a failure through the shop's state hook and returns its new state.
export function signIn({ email, password, remember = false, channel = 'web' }, { state, fail }) {
  const who = normal(email)
  const before = lockOf(state, who)
  if (before.locked) return { ok: false, locked: true, lock: before }
  const known = who === normal(PRACTICE_ACCOUNT.email)
  if (!known || password !== PRACTICE_ACCOUNT.password) {
    const next = fail({ email: who, channel, ip: IP[channel] ?? IP.web, reason: known ? 'Wrong password' : 'Unknown user' })
    const lock = lockOf(next ?? state, who)
    return { ok: false, locked: lock.locked, lock }
  }
  const now = Date.now()
  const session = { id: PRACTICE_ACCOUNT.id, name: PRACTICE_ACCOUNT.name, email: PRACTICE_ACCOUNT.email, channel, remember: Boolean(remember), at: now, expires: now + (remember ? REMEMBER_MS : SESSION_MS) }
  write(SESSION_KEY, session)
  write(REMEMBERED_KEY, remember ? PRACTICE_ACCOUNT.email : null)
  write(SIGNED_IN_KEY, { ...(read(SIGNED_IN_KEY) ?? {}), [who]: state?.clock ?? 0 })
  changed()
  return { ok: true, customer: readSession() }
}

export function signOut() {
  write(SESSION_KEY, null)
  changed()
}

// what the sign-in form says after a failed attempt
export function failureText(result) {
  if (result.locked) return `Too many unsuccessful attempts. For your security, signing in to this account is paused for ${LOCK_MINUTES} minutes. Try again at ${result.lock.at} (in ${result.lock.minutes} ${result.lock.minutes === 1 ? 'minute' : 'minutes'}), or reset your password.`
  const left = result.lock?.left ?? LOCK_AFTER
  return `That e-mail address and password don’t match our records.${left > 0 && left < LOCK_AFTER ? ` ${left} ${left === 1 ? 'attempt' : 'attempts'} left before signing in is paused for ${LOCK_MINUTES} minutes.` : ''}`
}

// Forgot password: the practice landscape has no notification operation for it. shopCall (brightmart-shop.js) offers
// the customer calls of the Experience APIs, and none of them sends a password-reset mail: the identity provider
// would, and it is outside the Mule landscape. So the form confirms as a real shop does, and says why no mail arrives.
export const RESET_NOTE = 'In this practice shop no mail is sent: resetting a password is the job of the identity provider, which is not part of the Brightmart Mule landscape, and the shop’s Experience API has no notification operation for it. Use the practice password shown on the sign-in page.'

// An address to go back to after signing in: only a page of the shop itself
export const safeNext = (next, fallback = '/shop/account') => (typeof next === 'string' && /^\/shop(\/|$)/.test(next) && !next.startsWith('/shop/signin') ? next : fallback)

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const emailOk = (email) => EMAIL.test(String(email ?? '').trim())
const WAIT_MS = 500 // the identity provider takes a moment to answer

// The state of a sign-in form, shared by the web shop and the phone. auth: { state, fail } from the shop's state hook
// (useShop); onSignedIn(customer) runs after a good sign-in.
export function useSignInForm({ auth, channel = 'web', onSignedIn }) {
  const [email, setEmail] = useState(rememberedEmail)
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(() => Boolean(rememberedEmail()))
  const [tried, setTried] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const state = auth?.state ?? null
  const lock = lockOf(state, email)
  const problems = { email: !email.trim() ? 'Enter your e-mail address' : !emailOk(email) ? 'Enter an e-mail address like name@example.com' : null, password: !password ? 'Enter your password' : null }
  const submit = (e) => {
    e?.preventDefault()
    setTried(true)
    setError(null)
    if (problems.email || problems.password || busy) return
    if (lock.locked) return setError(failureText({ locked: true, lock }))
    setBusy(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setBusy(false)
      const r = signIn({ email, password, remember, channel }, { state, fail: (details) => auth?.fail?.(details) ?? null })
      if (r.ok) {
        setPassword('')
        onSignedIn?.(r.customer)
      } else {
        setPassword('')
        setError(failureText(r))
      }
    }, WAIT_MS)
  }
  // a lock that is on now, also one set from another tab or from the phone
  const message = lock.locked ? failureText({ locked: true, lock }) : error
  return { email, setEmail, password, setPassword, remember, setRemember, tried, problems, busy, locked: lock.locked, lock, message, submit }
}
