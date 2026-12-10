// Company sign-in of Brightmart: practice users, their roles and what each role may open. A local simulator, so every
// account shares one practice password, shown on the sign-in page. The session is kept in localStorage under
// 'bm.session' ({ user, name, role, portal, at }), so every tab of the browser shares it; sign-ins, sign-outs and failed
// attempts are recorded in the shared practice state as state.identity.audit ({ who, role, when, result, event, portal }).
import { useSyncExternalStore } from 'react'

export const PRACTICE_PASSWORD = 'brightmart'
export const SESSION_KEY = 'bm.session'
const SESSION_EVENT = 'bm-session' // the same tab: the storage event only reaches the other tabs
const AUDIT_KEEP = 300

export const PORTALS = {
  ops: { id: 'ops', name: 'Operations', product: 'Brightmart Operations', base: '/ops' },
  partners: { id: 'partners', name: 'Partner portal', product: 'Brightmart Partner Portal', base: '/partners' },
}

const OPS_MODULES = ['home', 'cases', 'orders', 'customers', 'payments', 'carts', 'warehouse', 'inventory', 'invoices', 'shipments', 'products', 'pricing', 'store', 'integrations', 'administration']

// role -> portal and the modules it may open. The registry (modules.js) and the shell read this; nothing else decides access.
export const ROLES = [
  { id: 'Customer service agent', portal: 'ops', modules: ['home', 'cases', 'orders', 'customers', 'payments', 'carts'], text: 'Answers customers, holds, releases and cancels orders, refunds payments.' },
  { id: 'Warehouse operator', portal: 'ops', modules: ['home', 'warehouse', 'inventory', 'shipments'], handheld: true, text: 'Waves, picking, packing and shipping; counts stock.' },
  { id: 'Merchandiser', portal: 'ops', modules: ['home', 'products', 'pricing', 'inventory'], text: 'Product data, prices and promotions.' },
  { id: 'Finance analyst', portal: 'ops', modules: ['home', 'payments', 'invoices', 'orders'], text: 'Captures, voids and refunds; checks what was charged; matches and releases supplier invoices.' },
  { id: 'Store associate', portal: 'ops', modules: ['home', 'store', 'inventory'], text: 'Click and collect at the store, stock on the shelf.' },
  { id: 'Operations administrator', portal: 'ops', modules: [...OPS_MODULES, 'monitoring', 'wholesale', 'supply'], handheld: true, platform: true, partners: true, text: 'Every module, the integrations, users and the sign-in audit.' },
  { id: 'Wholesale buyer', portal: 'partners', modules: ['home', 'wholesale'], text: 'A business customer: orders in bulk at trade prices.' },
  { id: 'Supplier account manager', portal: 'partners', modules: ['home', 'supply'], text: 'A supplier: confirms and ships purchase orders.' },
]
export const roleOf = (id) => ROLES.find((r) => r.id === id) ?? null

export const USERS = [
  { user: 'priya.shah', name: 'Priya Shah', role: 'Customer service agent', team: 'Customer service' },
  { user: 'tomas.reyes', name: 'Tomas Reyes', role: 'Warehouse operator', team: 'Distribution centre' },
  { user: 'ana.kowalski', name: 'Ana Kowalski', role: 'Merchandiser', team: 'Merchandising' },
  { user: 'ben.osei', name: 'Ben Osei', role: 'Finance analyst', team: 'Finance' },
  { user: 'jade.murphy', name: 'Jade Murphy', role: 'Store associate', team: 'Store 014, Harbour Street' },
  { user: 'lena.dorsey', name: 'Lena Dorsey', role: 'Operations administrator', team: 'IT operations' },
  { user: 'buyer@driftwoodcafes.example', name: 'Sam Carter', role: 'Wholesale buyer', team: 'Driftwood Cafes' },
  { user: 'accounts@northwindsupplies.example', name: 'Nadia Brooks', role: 'Supplier account manager', team: 'Northwind Supplies' },
].map((u) => ({ ...u, portal: roleOf(u.role).portal }))
export const userOf = (name) => USERS.find((u) => u.user === String(name ?? '').trim().toLowerCase()) ?? null

// ---------- what a role may open ----------

export const modulesOf = (role) => roleOf(role)?.modules ?? []
export const canOpen = (session, moduleId) => Boolean(session) && modulesOf(session.role).includes(moduleId)
// whether the session may use a portal at all: its own, and the administrator both
export const canUsePortal = (session, portal) => Boolean(session) && (roleOf(session.role)?.portal === portal || (portal === 'partners' && roleOf(session.role)?.partners === true))
export const canUseHandheld = (session) => Boolean(roleOf(session?.role)?.handheld)
export const canOpenPlatform = (session) => Boolean(roleOf(session?.role)?.platform)

// The applications of the app switcher a session may open. href is a hash route; newTab opens it beside this one.
export function appsFor(session) {
  if (!session) return []
  const list = []
  if (canUsePortal(session, 'ops')) list.push({ id: 'ops', name: 'Operations', text: 'Back office of Brightmart', href: '#/ops', newTab: false })
  if (canUsePortal(session, 'partners')) list.push({ id: 'partners', name: 'Partner portal', text: 'Wholesale customers and suppliers', href: '#/partners', newTab: false })
  if (canUseHandheld(session)) list.push({ id: 'handheld', name: 'Handheld', text: 'Scanner app of the warehouse', href: '#/handheld', newTab: true })
  if (canOpen(session, 'store')) list.push({ id: 'pos', name: 'Store till', text: 'Point of sale of the store', href: '#/pos', newTab: true })
  list.push({ id: 'shop', name: 'Web shop', text: 'What customers see', href: '#/shop', newTab: true })
  return list
}

// ---------- signing in ----------

// Checks the user name and password. Returns { ok, session } or { ok: false, reason, message }; changes nothing.
export function checkSignIn(name, password) {
  const u = userOf(name)
  if (!u) return { ok: false, reason: 'Unknown user', message: 'We do not know that user name. Check it, or pick one of the practice accounts.' }
  if (password !== PRACTICE_PASSWORD) return { ok: false, user: u, reason: 'Wrong password', message: 'The password is not right. Practice accounts use the password shown below.' }
  return { ok: true, session: { user: u.user, name: u.name, role: u.role, portal: u.portal, at: new Date().toISOString() } }
}

// Adds one line to the sign-in audit of the shared practice state. Pure.
export function recordAudit(state, { who, role = '', result, event = 'sign-in', portal = '' }) {
  const audit = [...(state.identity?.audit ?? []), { who: String(who ?? '').trim() || '(empty)', role, portal, event, result, when: new Date().toISOString() }].slice(-AUDIT_KEEP)
  return { ...state, identity: { ...state.identity, audit } }
}

// ---------- the session ----------

let cachedRaw
let cachedSession = null
function readSession() {
  let raw = null
  try {
    raw = localStorage.getItem(SESSION_KEY)
  } catch {
    // storage blocked: nobody is signed in
  }
  if (raw === cachedRaw) return cachedSession
  cachedRaw = raw
  try {
    const s = raw ? JSON.parse(raw) : null
    const u = s && typeof s === 'object' ? userOf(s.user) : null
    // a session of a user who no longer exists is no session. The role always comes from the directory (USERS), so a
    // session written by another app (the handheld writes role 'warehouse') still carries the user's real role.
    cachedSession = u ? { ...s, user: u.user, name: u.name, role: u.role, portal: s.portal ?? u.portal, at: typeof s.at === 'number' ? new Date(s.at).toISOString() : s.at } : null
  } catch {
    cachedSession = null
  }
  return cachedSession
}
// the session now, outside React (the handheld reads it under this name)
export { readSession }
export const getSession = readSession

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
