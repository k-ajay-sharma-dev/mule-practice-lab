// The Production side of systems the lab keeps as one object: s.sap, s.shopify, s.workday, s.servicenow and s.b2b.
//
// state.sides[env] holds a second copy of such a system under the same key, for example sides.Production.sap. While a
// Production app runs, and while the engines tick for that side, the copy is swapped in place of the Sandbox one, so
// the engines and the packages work unchanged and see the system of their own environment. The screens show either
// side with sideView(). A state without sides works as before.
export const SIDED = ['sap', 'shopify', 'workday', 'servicenow', 'b2b']

// the side swapped in at the moment, per state object (a swap never outlives the call that made it)
const current = new WeakMap()

function swap(s, env) {
  const side = s.sides[env]
  for (const k of Object.keys(side)) {
    const v = s[k]
    s[k] = side[k]
    side[k] = v
  }
}

// Runs fn with the side of `env` swapped in, if the state has one. A call inside it for another environment swaps
// again and back, so a Production app that calls a Sandbox app sees the right system at each step.
export function inSide(s, env, fn) {
  const want = s?.sides?.[env] ? env : undefined
  const was = current.get(s)
  if (want === was) return fn()
  if (was) swap(s, was)
  if (want) swap(s, want)
  current.set(s, want)
  try {
    return fn()
  } finally {
    if (want) swap(s, want)
    if (was) swap(s, was)
    current.set(s, was)
  }
}

// Runs fn once for each side, with that side swapped in: the engine ticks of Production
export function eachSide(s, fn) {
  for (const env of Object.keys(s?.sides ?? {})) inSide(s, env, fn)
}

// A copy of the state with the side of `env` in place of the main one. Applied twice it gives the state back, so a
// screen works on the view and its changes go back with sideView(next, env).
export function sideView(s, env) {
  const side = s?.sides?.[env]
  if (!side) return s
  const mine = { ...side }
  const out = { ...s, sides: { ...s.sides, [env]: mine } }
  for (const k of Object.keys(side)) {
    out[k] = side[k]
    mine[k] = s[k]
  }
  return out
}

// whether the state has a side of `env` for this key
export const hasSide = (s, key, env = 'Production') => Boolean(s?.sides?.[env] && key in s.sides[env])
