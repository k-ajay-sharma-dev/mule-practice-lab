// Company sign-in of Brightmart: practice users, their roles and what each role may open. A local simulator, so every
// account shares one practice password, shown on the sign-in page. The session is kept in localStorage under
// 'bm.session' ({ user, name, role, portal, at }), so every tab of the browser shares it; sign-ins, sign-outs and failed
// attempts are recorded in the shared practice state as state.identity.audit ({ who, role, when, result, event, portal }).
// The accounts and their roles come from Workday through hr-identity-sync (lab/brightmart-staff.js): see setDirectory.
import { useSyncExternalStore } from 'react'
import { roleOfJob, STAFF } from '../../lab/brightmart-staff.js'

export const PRACTICE_PASSWORD = 'brightmart'
export const SESSION_KEY = 'bm.session'
const SESSION_EVENT = 'bm-session' // the same tab: the storage event only reaches the other tabs
const AUDIT_KEEP = 300

export const PORTALS = {
  ops: { id: 'ops', name: 'Operations', product: 'Brightmart Operations', base: '/ops' },
  partners: { id: 'partners', name: 'Partner portal', product: 'Brightmart Partner Portal', base: '/partners' },
  driver: { id: 'driver', name: 'Driver app', product: 'Brightmart Driver', base: '/driver' },
}

const OPS_MODULES = ['home', 'cases', 'orders', 'customers', 'payments', 'carts', 'warehouse', 'inventory', 'invoices', 'shipments', 'products', 'pricing', 'planning', 'store', 'integrations', 'administration']

// role -> portal and the modules it may open. The registry (modules.js) and the shell read this; nothing else decides access.
export const ROLES = [
  { id: 'Customer service agent', portal: 'ops', modules: ['home', 'cases', 'orders', 'customers', 'payments', 'carts'], text: 'Answers customers, holds, releases and cancels orders, refunds payments.' },
  { id: 'Warehouse operator', portal: 'ops', modules: ['home', 'warehouse', 'inventory', 'shipments'], handheld: true, text: 'Waves, picking, packing and shipping; counts stock.' },
  { id: 'Merchandiser', portal: 'ops', modules: ['home', 'products', 'pricing', 'planning', 'inventory'], text: 'Product data, prices, promotions and merchandise planning.' },
  { id: 'Finance analyst', portal: 'ops', modules: ['home', 'payments', 'invoices', 'orders'], text: 'Captures, voids and refunds; checks what was charged; matches and releases supplier invoices.' },
  { id: 'Store associate', portal: 'ops', modules: ['home', 'store', 'inventory'], text: 'Click and collect at the store, stock on the shelf.' },
  { id: 'Operations administrator', portal: 'ops', modules: [...OPS_MODULES, 'monitoring', 'wholesale', 'supply'], handheld: true, platform: true, partners: true, text: 'Every module, the integrations, users and the sign-in audit.' },
  { id: 'Wholesale buyer', portal: 'partners', modules: ['home', 'wholesale'], text: 'A business customer: orders in bulk at trade prices.' },
  { id: 'Supplier account manager', portal: 'partners', modules: ['home', 'supply'], text: 'A supplier: confirms and ships purchase orders.' },
  { id: 'Driver', portal: 'driver', modules: [], driver: true, text: 'Delivers the loaded route in the driver app.' },
]
export const roleOf = (id) => ROLES.find((r) => r.id === id) ?? null

// The 8 practice accounts as they are seeded: workers of Workday (lab/brightmart-staff.js), whose job profile gives the role
export const USERS = STAFF.map((x) => ({ user: x.user, name: x.name, role: roleOfJob(x.job), team: x.team, status: 'Active', employeeId: x.id })).map((u) => ({ ...u, portal: roleOf(u.role).portal }))

// ---------- the directory: the accounts hr-identity-sync keeps from Workday ----------

// The accounts of the shared practice state (state.identity.accounts), mirrored here by useEnterpriseState, so the
// sign-in and the session follow Workday also where no state is at hand. null until the first mirror: the seeded USERS.
let directory = null
let directoryKey = ''
let directoryVersion = 0
const withPortal = (a) => ({ ...a, portal: roleOf(a.role)?.portal ?? 'ops' })
// quiet: set without telling the readers, for the first mirror during a render (nothing read the session yet)
export function setDirectory(list, { quiet = false } = {}) {
  const key = JSON.stringify(list)
  if (key === directoryKey) return
  directoryKey = key
  directory = list.map(withPortal)
  directoryVersion += 1
  if (!quiet) announce()
}
export const hasDirectory = () => directory !== null
export const directoryUsers = () => directory ?? USERS
// the account of a user name, also a disabled one (status says whether it may sign in)
export const userOf = (name) => directoryUsers().find((u) => u.user === String(name ?? '').trim().toLowerCase()) ?? null
const isActiveAccount = (u) => Boolean(u) && (u.status ?? 'Active') === 'Active' && Boolean(roleOf(u.role))

// ---------- what a role may open ----------

export const modulesOf = (role) => roleOf(role)?.modules ?? []
export const canOpen = (session, moduleId) => Boolean(session) && modulesOf(session.role).includes(moduleId)
// whether the session may use a portal at all: its own, and the administrator both
export const canUsePortal = (session, portal) => Boolean(session) && (roleOf(session.role)?.portal === portal || (portal === 'partners' && roleOf(session.role)?.partners === true))
export const canUseHandheld = (session) => Boolean(roleOf(session?.role)?.handheld)
export const canUseDriver = (session) => Boolean(roleOf(session?.role)?.driver)
export const canOpenPlatform = (session) => Boolean(roleOf(session?.role)?.platform)

// The applications of the app switcher a session may open. href is a hash route; newTab opens it beside this one.
export function appsFor(session) {
  if (!session) return []
  const list = []
  if (canUsePortal(session, 'ops')) list.push({ id: 'ops', name: 'Operations', text: 'Back office of Brightmart', href: '#/ops', newTab: false })
  if (canUsePortal(session, 'partners')) list.push({ id: 'partners', name: 'Partner portal', text: 'Wholesale customers and suppliers', href: '#/partners', newTab: false })
  if (canUseHandheld(session)) list.push({ id: 'handheld', name: 'Handheld', text: 'Scanner app of the warehouse', href: '#/handheld', newTab: true })
  if (canOpen(session, 'store')) list.push({ id: 'pos', name: 'Store till', text: 'Point of sale of the store', href: '#/pos', newTab: true })
  if (canUseDriver(session)) list.push({ id: 'driver', name: 'Driver app', text: 'Route of the delivery driver', href: '#/driver', newTab: true })
  list.push({ id: 'shop', name: 'Web shop', text: 'What customers see', href: '#/shop', newTab: true })
  return list
}

// ---------- signing in ----------

// Checks the user name and password. Returns { ok, session } or { ok: false, reason, message }; changes nothing.
export function checkSignIn(name, password) {
  const u = userOf(name)
  if (!u) return { ok: false, reason: 'Unknown user', message: 'We do not know that user name. Check it, or pick one of the practice accounts.' }
  if (password !== PRACTICE_PASSWORD) return { ok: false, user: u, reason: 'Wrong password', message: 'The password is not right. Practice accounts use the password shown below.' }
  // the account follows Workday: a leaver, a mover to a job without a role, or a hire before the first day
  if (!isActiveAccount(u)) return { ok: false, user: u, reason: u.status === 'Not started' ? 'Account not started' : 'Account disabled', message: u.reason || 'This account is disabled. Ask HR if this is wrong.' }
  return { ok: true, session: { user: u.user, name: u.name, role: u.role, portal: u.portal, at: new Date().toISOString() } }
}

// Adds one line to the sign-in audit of the shared practice state. Pure.
export function recordAudit(state, { who, role = '', result, event = 'sign-in', portal = '' }) {
  const audit = [...(state.identity?.audit ?? []), { who: String(who ?? '').trim() || '(empty)', role, portal, event, result, when: new Date().toISOString() }].slice(-AUDIT_KEEP)
  return { ...state, identity: { ...state.identity, audit } }
}

// ---------- the session ----------

let cachedRaw
let cachedVersion = -1
let cachedSession = null
const rawSession = () => {
  try {
    return localStorage.getItem(SESSION_KEY)
  } catch {
    return null // storage blocked: nobody is signed in
  }
}
function readSession() {
  const raw = rawSession()
  if (raw === cachedRaw && cachedVersion === directoryVersion) return cachedSession
  cachedRaw = raw
  cachedVersion = directoryVersion
  try {
    const s = raw ? JSON.parse(raw) : null
    const u = s && typeof s === 'object' ? userOf(s.user) : null
    // a session of a user who no longer exists, or whose account Workday disabled, is no session. The role always comes
    // from the directory, so a mover gets the modules of the new role at once, and a session written by another app (the
    // handheld writes role 'warehouse') still carries the user's real role.
    cachedSession = isActiveAccount(u) ? { ...s, user: u.user, name: u.name, role: u.role, portal: s.portal ?? u.portal, at: typeof s.at === 'number' ? new Date(s.at).toISOString() : s.at } : null
  } catch {
    cachedSession = null
  }
  return cachedSession
}
// the session now, outside React (the handheld reads it under this name)
export { readSession }
export const getSession = readSession

// A session that was kept but whose account Workday disabled since: { user, name, role, portal, message }, else null.
// The sign-in page shows the message, records the end and clears the session.
export function endedSession() {
  try {
    const s = JSON.parse(rawSession() ?? 'null')
    if (!s || typeof s !== 'object' || !hasDirectory()) return null
    const u = userOf(s.user)
    if (isActiveAccount(u)) return null
    return { user: String(s.user ?? ''), name: u?.name ?? String(s.user ?? ''), role: u?.role ?? s.role ?? '', portal: u?.portal ?? s.portal ?? '', message: `Your session has ended. ${u?.reason || 'This account no longer exists.'}` }
  } catch {
    return null
  }
}

const announce = () => {
  try {
    window.dispatchEvent(new Event(SESSION_EVENT))
  } catch {
    // no window (server render)
  }
}
export function saveSession(session) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  } catch {
    // storage blocked: the session lasts as long as nothing re-reads it
  }
  announce()
}
export function clearSession() {
  try {
    localStorage.removeItem(SESSION_KEY)
  } catch {
    // storage blocked
  }
  announce()
}

function subscribe(onChange) {
  if (typeof window === 'undefined' || !window.addEventListener) return () => {}
  const onStorage = (e) => {
    if (e.key === null || e.key === SESSION_KEY) onChange()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(SESSION_EVENT, onChange)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(SESSION_EVENT, onChange)
  }
}

// The signed-in session, or null. Follows sign-ins and sign-outs of this and every other tab.
export function useSession() {
  return useSyncExternalStore(subscribe, readSession, readSession)
}
