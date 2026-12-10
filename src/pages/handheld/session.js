// Who is signed in on the handheld. The Brightmart sign-in keeps one session for every staff portal under 'bm.session'
// ({ user, name, role, portal, at }); a warehouse session made elsewhere is taken over here, and a sign-in here is kept
// there. The shared module is used when it exists (and is optional: the handheld also works without it).
const KEY = 'bm.session'
const MAX_AGE = 12 * 60 * 60 * 1000 // one shift
export const PASSWORD = 'brightmart' // the practice password of every Brightmart warehouse user

export const USERS = {
  'tomas.reyes': { name: 'Tomas Reyes', role: 'warehouse', title: 'Warehouse associate' },
  'lena.dorsey': { name: 'Lena Dorsey', role: 'warehouse', title: 'Shift lead' },
}

// the shared sign-in, if another part of the app provides it; an empty object when it does not exist
const shared = Object.values(import.meta.glob('../enterprise/auth.js', { eager: true }))[0] ?? {}

const valid = (s) => {
  if (!s || typeof s !== 'object' || typeof s.user !== 'string') return null
  const known = USERS[s.user]
  const warehouse = known || /warehouse|wms/i.test(String(s.role ?? ''))
  const at = typeof s.at === 'number' ? s.at : Date.parse(s.at)
  if (!warehouse || !Number.isFinite(at) || Date.now() - at > MAX_AGE) return null
  return { user: s.user, name: s.name || known?.name || s.user, role: s.role || 'warehouse', portal: s.portal || 'handheld', at, title: known?.title ?? 'Warehouse' }
}

export function readSession() {
  try {
    if (typeof shared.readSession === 'function') {
      const s = valid(shared.readSession())
      if (s) return s
    }
  } catch {
    // the shared module had a different idea: fall back to the stored session
  }
  try {
    return valid(JSON.parse(localStorage.getItem(KEY)))
  } catch {
    return null
  }
}

// { ok, session } or { ok: false, message }
export function signIn(user, password) {
  const id = String(user ?? '').trim().toLowerCase()
  const known = USERS[id]
  if (!known || password !== PASSWORD) return { ok: false, reason: known ? 'Wrong password' : 'Unknown user', message: 'User or password is wrong.' }
  const session = { user: id, name: known.name, role: known.role, portal: 'handheld', at: Date.now() }
  try {
    localStorage.setItem(KEY, JSON.stringify(session))
  } catch {
    // storage blocked: signed in for this visit
  }
  return { ok: true, session: { ...session, title: known.title } }
}

export function signOut(session) {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY))
    if (!stored || stored.user === session?.user) localStorage.removeItem(KEY)
  } catch {
    // nothing stored
  }
}

// Adds a sign-in, failed sign-in or sign-out of the handheld to the shared sign-in audit, so administrators see it in
// Administration. A pure state => state for the handheld's state hook; unchanged when the shared module is missing.
export function withAudit(state, { who, result, event = 'sign-in' }) {
  if (typeof shared.recordAudit !== 'function') return state
  const id = String(who ?? '').trim().toLowerCase()
  const role = (Array.isArray(shared.USERS) ? shared.USERS.find((u) => u.user === id)?.role : null) ?? USERS[id]?.title ?? ''
  try {
    return shared.recordAudit(state, { who: id || who, role, result, event, portal: 'handheld' })
  } catch {
    return state
  }
}