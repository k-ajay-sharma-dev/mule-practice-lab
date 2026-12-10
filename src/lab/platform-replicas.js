// The vCores of a CloudHub 2.0 subscription and the state of the replicas of one application. Pure and import free, so the
// engine (platform.js), the console pages and the packages of the labs can all read it.
//
// state.subscription = { total, alloc: { Production, Sandbox } } is optional. A lab that has it gives each environment a
// number of vCores to spend (Access Management, Subscription). An application whose replicas need more than what the other
// applications of its environment leave stays Pending: "not enough vCores". The replicas of the configuration that runs keep
// serving. Without state.subscription nothing is checked.
//
// app.pods is optional too. A package that has replicaFault() gets one entry per replica after each start: its name, its
// state (Running, Starting, CrashLoopBackOff), whether the ingress sends it requests, the node it sits on and the count of
// restarts. Source: docs.mulesoft.com/cloudhub-2/ch2-architecture, ch2-deploy-resources.

export const SUB_ENVS = ['Production', 'Sandbox']
const cents = (n) => Math.round(Number(n) * 100) / 100
export const vcoresOfSize = (a) => (!a || a.targetType || a.rtf ? 0 : cents(Number(a.replicas) * Number(a.vCores)))
// what an application holds now: a Pending one holds what the configuration that still runs holds
export const vcoresHeld = (app) => {
  if (app.status === 'Pending') return app.serving ? vcoresOfSize(app.serving) : 0
  if (['Stopped', 'Failed', 'Waiting'].includes(app.status)) return 0
  return vcoresOfSize(app)
}
export const usedIn = (s, env, except) => cents(s.apps.filter((a) => a.env === env && a !== except).reduce((n, a) => n + vcoresHeld(a), 0))

export function subscriptionOf(s, env = s.env) {
  const sub = s.subscription
  if (!sub || sub.alloc?.[env] === undefined) return null
  const used = usedIn(s, env)
  return { total: sub.total, allocated: sub.alloc[env], used, available: cents(sub.alloc[env] - used), unassigned: cents(sub.total - SUB_ENVS.reduce((n, e) => n + (sub.alloc[e] ?? 0), 0)) }
}

// null when the configuration of the application fits; else what is missing
export function capacityHold(s, app) {
  const alloc = s.subscription?.alloc?.[app.env]
  if (alloc === undefined || app.targetType || app.rtf) return null
  const others = usedIn(s, app.env, app)
  const wanted = vcoresOfSize(app)
  return cents(others + wanted) <= alloc ? null : { env: app.env, alloc, others, left: cents(alloc - others), wanted }
}
export const holdText = (app, h) =>
  `Not enough vCores. This configuration needs ${h.wanted} vCores (${app.replicas} x ${app.vCores}). The other applications of ${h.env} use ${h.others} of the ${h.alloc} vCores allocated to it, so ${Math.max(0, h.left)} are left for this application.`

// the new allocation of each environment: whole sums of the vCores the subscription holds, never below what an environment uses
export function setAllocations(state, alloc) {
  const sub = state.subscription
  if (!sub) return { state, errors: ['This organization has no vCore subscription to change.'] }
  const errors = []
  const next = {}
  for (const env of SUB_ENVS) {
    const v = cents(alloc[env] ?? sub.alloc[env])
    if (!Number.isFinite(v) || v < 0) errors.push(`The vCores of ${env} are a number of 0 or more.`)
    else if (cents(v * 10) % 1 !== 0) errors.push(`The vCores of ${env} are in steps of 0.1.`)
    else if (v < usedIn(state, env)) errors.push(`${env} uses ${usedIn(state, env)} vCores now. Its allocation cannot go below that: stop or shrink applications first.`)
    next[env] = v
  }
  const sum = cents(SUB_ENVS.reduce((n, e) => n + next[e], 0))
  if (!errors.length && sum > sub.total) errors.push(`The subscription holds ${sub.total} vCores and these allocations need ${sum}. Take the vCores from another environment first.`)
  if (errors.length) return { state, errors }
  return { state: { ...state, subscription: { ...sub, alloc: { ...sub.alloc, ...next } } }, errors: [] }
}

// ---------- replicas ----------

// a node name from the name of the replica, so the same replica always sits on the same node
export const nodeOf = (id) => {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return `ip-10-110-${(h % 40) + 10}-${((h >> 8) % 200) + 20}.ec2.internal`
}
export const readyCount = (app) => (app.pods ? app.pods.filter((p) => p.ready).length : app.replicas)
