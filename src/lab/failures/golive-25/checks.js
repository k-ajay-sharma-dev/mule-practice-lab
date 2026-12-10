// What the steps of the capacity, replicas and signing keys lab read from the state.
import { appNamed, at, mark, propsOf } from '../../platform.js'
import { testsOf } from '../../platform-capacity.js'
import { ticketOf } from '../../platform-release.js'
import { AVAIL, CHANGE, DAY0, MOB, ORD_PRC, ORD_SYS, PRD, RETURNS, SBX, STOREOPS, TABLET_RENEWS } from './base.js'
import { FORGED_CLIENT, jwtOk, MOB_CLIENT, OLD_CLIENT, PEAK, poolFits, sized, TABLET_CLIENT } from './pkgs.js'

export const prd = (s, name) => appNamed(s, name, PRD)
export const running = (s, name) => prd(s, name)?.status === 'Running'
export const seen = (s, key) => Boolean(s.seen?.[key])
const inEvents = (s, name, env = PRD) => (s.events ?? []).filter((e) => e.k === 'in' && e.app === name && e.env === env)
const p95 = (list) => {
  const ms = list.map((e) => e.ms).sort((a, b) => a - b)
  return ms.length ? ms[Math.min(ms.length - 1, Math.floor(ms.length * 0.95))] : Infinity
}
// Since when a fix has been in place: the time of the first of the unbroken run of configurations (the history of Runtime
// Manager) that satisfy `ok`, up to the one that runs now. `ok(props, entry)` reads a history entry or the app itself.
const fixedSince = (s, name, ok) => {
  const a = prd(s, name)
  if (!a || !ok(propsOf(a), a)) return Infinity
  let since = a.updated ?? Infinity
  const hist = a.history ?? []
  for (let i = hist.length - 1; i >= 0; i--) {
    if (hist[i].result === 'Failed' || hist[i].result === 'Pending') continue
    if (!hist[i].props || !ok({ ...hist[i].props, ...hist[i].secrets }, hist[i])) break
    since = hist[i].t
  }
  return Math.min(since, a.updated ?? Infinity)
}

// ---------- the facts: what the events and the newest lines showed is kept once it was true ----------
const ordPods = (s) => {
  const a = prd(s, ORD_SYS)
  return a?.pods?.length === a?.replicas ? a.pods : null
}
const FACTS = {
  // all three replicas of orders-sys-api were ready after the pools were sized
  ordersReady: (s) => poolFixed(s) && Boolean(ordPods(s)?.every((p) => p.ready)),
  // the app was restarted while the third replica failed: the replicas start again with the same configuration
  restarted: (s) => (prd(s, ORD_SYS)?.pods ?? []).some((p) => p.state === 'CrashLoopBackOff' && p.since >= at(DAY0, 9, 30)),
  // the API client got the 401 of the mobile API
  call401: (s) => (s.lastCalls ?? []).some((c) => c.env === PRD && c.app === MOB && c.status === 401),
  // the replica on the node without DNS answered 502
  badNode: (s) => inEvents(s, ORD_SYS).some((e) => e.s === 502),
  // every replica served requests after the redeploy, and none answered 5xx
  ordersProved: (s) => {
    const a = prd(s, ORD_SYS)
    const pods = ordPods(s)
    const since = a?.started ?? a?.updated ?? Infinity
    const calls = inEvents(s, ORD_SYS).filter((e) => e.t > since)
    return nodeFixed(s) && poolFixed(s) && pods.every((p) => p.served > 0) && calls.length >= 6 && calls.every((e) => e.s < 500)
  },
  // the plan of the planner waited for vCores
  pending: (s) => prd(s, AVAIL)?.status === 'Pending',
  // the availability API answers 200 with a p95 under 500 ms on the new size
  availProved: (s) => {
    const a = prd(s, AVAIL)
    // started: the replicas of the new size run since then (a plan that waited for vCores did not serve before)
    const calls = inEvents(s, AVAIL).filter((e) => e.t > (a?.started ?? a?.updated ?? Infinity))
    return availRunning(s) && calls.length >= 10 && calls.every((e) => e.s === 200) && p95(calls) < 500
  },
  // a load test at the peak: the old size could not take it, the new one can
  testFailed: (s) => testsOf(s, AVAIL, PRD).some((t) => t.perMinute >= PEAK && t.rejected > 0),
  testPassed: (s) => {
    const a = prd(s, AVAIL)
    return availRunning(s) && testsOf(s, AVAIL, PRD).some((t) => t.config === a.config && t.perMinute >= PEAK && t.rejected === 0 && t.failed === 0 && t.p95 > 0 && t.p95 < 500)
  },
  // the release candidate waited in Sandbox
  rcPending: (s) => appNamed(s, RETURNS, SBX)?.status === 'Pending',
  // the mobile API accepts the tokens of the app after the fix
  mobOk: (s) => jwtFixed(s) && inEvents(s, MOB).filter((e) => e.c === MOB_CLIENT && e.s === 200 && e.t > fixedSince(s, MOB, jwtOk)).length >= 2,
  // an expired token and a token of another signer are still refused
  badTokens: (s) => {
    const since = fixedSince(s, MOB, jwtOk)
    const refused = (c) => inEvents(s, MOB).some((e) => e.c === c && e.s === 401 && e.t > since)
    return jwtFixed(s) && refused(OLD_CLIENT) && refused(FORGED_CLIENT)
  },
  // the tablets renewed their token at 10:30 and are accepted
  tablets: (s) => jwtFixed(s) && inEvents(s, MOB).some((e) => e.c === TABLET_CLIENT && e.s === 200 && e.t >= TABLET_RENEWS),
}
const factKey = (k) => `fact:${k}`
export const latched = (s, k) => seen(s, factKey(k)) || Boolean(FACTS[k](s))
// the settle of the lab: it writes the facts after each change
export const settleFacts = (s) => Object.keys(FACTS).reduce((x, k) => (!seen(x, factKey(k)) && FACTS[k](x) ? mark(x, factKey(k)) : x), s)

// ---------- 1. the third replica of orders-sys-api ----------
// three replicas or more, and the pools of all of them fit in the 50 connections of the login
export const poolFixed = (s) => {
  const a = prd(s, ORD_SYS)
  return a?.status === 'Running' && a.replicas >= 3 && poolFits(propsOf(a), a.replicas)
}
export const ordersReady = (s) => poolFixed(s) && latched(s, 'ordersReady')
export const badNodeSeen = (s) => poolFixed(s) && latched(s, 'badNode')
// no replica fails any request: all are ready and none sits on a node that answers 502
export const nodeFixed = (s) => {
  const pods = ordPods(s)
  return running(s, ORD_SYS) && Boolean(pods) && pods.every((p) => p.ready && !p.fails)
}
export const ordersProved = (s) => nodeFixed(s) && poolFixed(s) && latched(s, 'ordersProved')
// healthy now: the alert on the errors of orders-sys-api is OK again after the fixes
export const alertsClear = (s) => (s.monAlerts ?? []).some((a) => a.enabled && a.env === PRD && a.resource === 'Application' && a.name_ === ORD_SYS && a.metric === 'Message Error Count' && a.state === 'OK')
export const replicaAlert = (s) => (s.rmAlerts ?? []).some((a) => a.enabled && a.env === PRD && a.condition === 'Replica not ready' && (a.app === 'All' || a.app === ORD_SYS))
export const errorAlert = (s) => (s.monAlerts ?? []).some((a) => a.enabled && a.env === PRD && a.resource === 'Application' && a.name_ === ORD_SYS && a.metric === 'Message Error Count' && Number(a.threshold) <= 5)

// ---------- 2. the peak and the vCores ----------
export const availConfig = (s) => {
  const a = prd(s, AVAIL)
  return Boolean(a) && sized(a.replicas, a.vCores)
}
export const availRunning = (s) => running(s, AVAIL) && availConfig(s)
// no application was stopped or deleted to make room
export const intact = (s) => {
  const alive = (env) => s.apps.filter((a) => a.env === env && ['Running', 'Starting', 'Pending'].includes(a.status)).length
  return alive(PRD) >= (s.g25?.alive?.[PRD] ?? Infinity) && alive(SBX) >= (s.g25?.alive?.[SBX] ?? Infinity)
}
export const oversizedSeen = (s) => [ORD_PRC, RETURNS, STOREOPS].filter((n) => seen(s, `replicas:${n}`)).length >= 2
export const loadFailed = (s) => latched(s, 'testFailed')
export const loadPassed = (s) => availRunning(s) && latched(s, 'testPassed')
export const roomMade =(s) => availRunning(s) && intact(s)
export const availProved = (s) => availRunning(s) && intact(s) && latched(s, 'availProved')
export const deployAlert = (s) => (s.rmAlerts ?? []).some((a) => a.enabled && a.env === PRD && a.condition === 'Deployment failure' && (a.app === 'All' || a.app === AVAIL))

// ---------- 3. the signing key ----------
export const jwtFixed = (s) => {
  const a = prd(s, MOB)
  return a?.status === 'Running' && jwtOk(propsOf(a))
}
export const mobProved = (s) => jwtFixed(s) && latched(s, 'mobOk')
export const badTokensProved = (s) => jwtFixed(s) && latched(s, 'badTokens')
export const tabletsProved = (s) => jwtFixed(s) && latched(s, 'tablets')
export const mobApi = (s) => s.apis.find((a) => a.assetId === MOB && a.env === PRD)
export const unauthorizedAlert = (s) => (mobApi(s)?.alerts ?? []).some((a) => a.enabled && a.type === 'Response Code' && (a.codes ?? []).includes(401))

// ---------- 4. the release candidate in Sandbox ----------
export const rcApp = (s) => appNamed(s, RETURNS, SBX)
export const rcRunning = (s) => rcApp(s)?.status === 'Running' && rcApp(s).config > 1 && intact(s)
export const rcWaited = (s) => latched(s, 'rcPending')

// ---------- the closing ----------
export const ticket = (s) => ticketOf(s, CHANGE)
export const closed = (s) => ticket(s)?.state === 'Closed' && Boolean(ticket(s).closeCode) && String(ticket(s).closeNotes ?? '').trim().length >= 60
