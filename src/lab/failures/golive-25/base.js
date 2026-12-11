// Production failures of the capacity, the replicas and the signing keys (go-live part 33): the names every chapter shares and
// the bad day that is put on top of the solved state of part 24. The real engine runs the replicas, the load and the vCores
// of the environments (platform-replicas.js, the variants of pkgs.js); the lines that the consoles show are the ones the
// engine writes while the clock runs from the night window to 09:30.
import { advance, appNamed, at, deployApp, finishDeploys } from '../../platform.js'
import { LOAD_CLIENT } from '../../platform-capacity.js'
import { change, OPS } from '../../platform-kit.js'
import { newTicketData } from '../../platform-release.js'
import { part16, thin } from '../golive-23/base.js'
import { AVAIL, AVAIL_VARIANT, FORGED_CLIENT, MOB, MOB_CLIENT, MOB_VARIANT, OLD_CLIENT, OLD_KEY_TEXT, ORD_SYS, ORD_SYS_VARIANT, PROFILE, SAMPLE, TABLET_CLIENT } from './pkgs.js'

export { AVAIL, MOB, ORD_SYS, part16 }
export const PRD = 'Production'
export const SBX = 'Sandbox'
export const DAY0 = 24
export const CHANGE = 'CHG0041275'
export const ORD_PRC = 'orders-prc-api'
export const RETURNS = 'returns-prc-api'
export const STOREOPS = 'store-ops-prc-api'
export const PROCESS_CLIENT = 'brightmart-process-apps'
export const EXPERIENCE_CLIENT = 'brightmart-experience-apps'
export const BAD_NODE = 'ip-10-110-23-188.ec2.internal'
// the vCores of the subscription: 18 in all, 11 for Production and 7 for Sandbox
export const SUBSCRIPTION = { total: 18, alloc: { Production: 11, Sandbox: 7 } }
// what the leftovers of last Monday's load test hold
export const OVERSIZED = { [ORD_PRC]: { replicas: 4, vCores: 0.5 }, [RETURNS]: { replicas: 3, vCores: 0.5 }, [STOREOPS]: { replicas: 2, vCores: 0.5 } }
// the release candidate of the QA team in Sandbox, sized like the test plan
export const RC = { replicas: 2, vCores: 1 }
// the apps the emergency change covers
export const CHANGED = [ORD_SYS, AVAIL, MOB, ORD_PRC, RETURNS, STOREOPS]
export const TABLET_RENEWS = at(DAY0, 10, 31)

const saved = (s) => JSON.parse(JSON.stringify(s))
const cut = (list, n) => (Array.isArray(list) ? list.slice(-n) : list)

// the bad day starts from the landscape as it runs: the logs, events and calls of the go-live go, the configuration stays
function trim(state) {
  const s = saved(state)
  s.seen = {}
  s.lastCalls = []
  s.events = []
  s.links = {}
  s.mail = []
  s.traffic = []
  for (const a of s.apps) {
    a.logs = []
    delete a.history
  }
  thin(s, 1)
  if (s.access) s.access.audit = cut(s.access.audit, 2)
  if (s.observability?.splunk) s.observability.splunk.events = []
  if (s.observability) s.observability.traces = []
  return s
}

// a change made before the morning, when no gate was in the way
const ungated = (s, fn) => {
  const gate = s.release.gate
  s.release.gate = false
  const out = fn(s)
  out.release.gate = gate
  return out
}
const editApp = (s, name, { props = {}, secrets = {}, env = PRD, ...more }) => {
  const a = appNamed(s, name, env)
  return ungated(s, (x) => change(x, name, { props: { ...a.props, ...props }, secrets: { ...a.secrets, ...secrets }, ...more }))
}

const reports = () => {
  const m = (t, source, subject, body) => ({ t, to: OPS, source, subject, body })
  const day = (h, mi) => at(DAY0, h, mi)
  return [
    m(at(DAY0 - 1, 14, 5), 'Identity team', 'Planned signing key rotation of idp.brightmart.lab', 'Hello API teams,\n\nwe published a new signing key in our key set at https://idp.brightmart.lab/.well-known/jwks.json. Its kid is hf-2026-11. From Thursday 07:00 every new access token is signed with it. The old key hf-2026-08 stays in the key set until next week, so tokens issued before 07:00 keep working until they expire.\n\nIf your gateway or your app reads our JWKS URL, there is nothing to do. If you pasted a public key into a configuration, change it before Thursday 07:00.\nIdentity team, Brightmart'),
    m(day(8, 6), 'Mila, Digital on call', 'Sale tomorrow: is orders-sys-api really on three replicas?', 'Last night the scale-out of orders-sys-api to 3 replicas went through the change window for the sale. Runtime Manager lists the app as Running and the dashboard shows 3 replicas, but the load test of 08:00 only reached two thirds of what three should carry, and the numbers of the replicas do not look the same. We need the capacity of three before tomorrow. Can you check what the third replica does?\nMila, Digital'),
    m(day(9, 8), 'Digital team', 'Flash sale: availability says "try again"', 'The flash sale for members opened at 09:00. Most product pages say "Availability cannot be checked, try again", and the ones that load take about ten seconds. The sale runs until noon and the traffic only grows. availability-prc-api is the one behind it. Marketing already pushes the mail to 40,000 members.\nMila, Digital'),
    m(day(9, 14), 'Mobile app team', 'The app says "session expired" for everybody since 07:00', 'Since 07:00 every call of the Brightmart app to mobile-app-exp-api answers 401, although the login works and gives a token. The store staff tablets still work. Nothing was released on our side. Identity sent a mail about a key rotation last week.\nJonas, Mobile team'),
    m(day(9, 22), 'QA team', 'RC of returns-prc-api does not start in Sandbox', 'Since 09:10 release candidate 2.0.0-rc1 of returns-prc-api is Pending in Sandbox. We sized it like the test plan says, 2 replicas of 1 vCore, and need the regression run today before the freeze. Sandbox looks half empty to us.\nKira, QA'),
  ].sort((x, y) => x.t - y.t)
}

// the day, built from the solved state of part 24
export function inject(prd) {
  let s = trim(prd)
  s.env = PRD
  const day = (h, m = 0) => at(DAY0, h, m)
  const to = (t) => {
    s = advance(s, t - s.clock)
  }
  // The rest of the landscape keeps its apps, and its jobs rest for this day: each tick of the clock would write their logs,
  // events and records again, and the saved run (a few MB for the whole site) would fill up.
  const mine = new Set([...CHANGED, RETURNS])
  for (const a of s.apps) if (!mine.has(a.name)) for (const x of a.schedules ?? []) x.enabled = false
  // clients and contracts of the callers of the mobile API
  const extra = [
    { name: OLD_CLIENT, clientId: 'tst-0c19', clientSecret: 'tst-secret-52' },
    { name: FORGED_CLIENT, clientId: 'unk-9b6e', clientSecret: 'unk-secret-70' },
    // the client of the load tests of the capacity planner needs a contract on the availability API
    { name: LOAD_CLIENT, clientId: 'lt-4a6b', clientSecret: 'lt-secret-31' },
  ]
  for (const c of extra) if (!s.clients.some((x) => x.name === c.name)) s.clients.push(c)
  const mobApi = s.apis.find((a) => a.assetId === MOB && a.env === PRD)
  for (const c of [TABLET_CLIENT, OLD_CLIENT, FORGED_CLIENT]) if (!mobApi.contracts.some((x) => x.client === c)) mobApi.contracts.push({ client: c, tier: '', status: 'approved', t: at(DAY0 - 5, 10) })
  const availApi = s.apis.find((a) => a.assetId === AVAIL && a.env === PRD)
  if (!availApi.contracts.some((x) => x.client === LOAD_CLIENT)) availApi.contracts.push({ client: LOAD_CLIENT, tier: '', status: 'approved', t: at(DAY0 - 5, 10) })
  // the apps of the day: the token check of the mobile API, the capacity model of the availability API
  s.clock = at(DAY0 - 3, 17, 40)
  s = editApp(s, MOB, { pkg: MOB_VARIANT, props: { 'jwt.signingMethod': 'RSA', 'jwt.keyLength': '256', 'jwt.keyOrigin': 'Text', 'jwt.jwksUrl': '', 'jwt.jwksTtl': '60' }, secrets: { 'jwt.key': OLD_KEY_TEXT } })
  s = editApp(s, AVAIL, { pkg: AVAIL_VARIANT })
  // Monday's load test left its sizes in Production
  for (const [name, size] of Object.entries(OVERSIZED)) s = editApp(s, name, size)
  // 02:10 the night window: the scale-out of orders-sys-api for the sale. Each replica keeps a pool of 20 connections.
  s.clock = day(2, 10)
  s = editApp(s, ORD_SYS, { pkg: ORD_SYS_VARIANT, replicas: 3, props: { 'db.pool.max': '20' } })
  // a node of the pool lost its DNS resolver: the first replicas that start with a pool that fits are scheduled onto it
  appNamed(s, ORD_SYS, PRD).badNode = { replica: 2, node: BAD_NODE }
  // the vCores of the subscription are given out
  s.subscription = saved(SUBSCRIPTION)
  // the replicas that cannot start restart every few minutes from 02:10 on; the requests that the other two answer start to be counted at 08:40
  to(day(6, 50))
  s.traffic.push(
    { app: MOB, env: PRD, method: 'GET', path: '/me/C-7', client: MOB_CLIENT, perMinute: 1, every: 5 },
    { app: MOB, env: PRD, method: 'GET', path: '/me/C-7', client: TABLET_CLIENT, perMinute: 1, every: 5 },
  )
  to(day(8, 40))
  s.traffic.push({ app: ORD_SYS, env: PRD, method: 'GET', path: '/orders/O-2001', client: PROCESS_CLIENT, perMinute: 2 })
  // 09:00 the flash sale: about 1,500 requests a minute reach the availability API (5 calls of the lab stand for them)
  to(day(9, 0))
  s.traffic.push({ app: AVAIL, env: PRD, method: 'GET', path: PROFILE.path, client: EXPERIENCE_CLIENT, perMinute: PEAK_CALLS, sample: SAMPLE })
  // 09:10 the release candidate of QA is sized like the test plan, and Sandbox has no room for it
  to(day(9, 10))
  s.env = SBX
  const rc = appNamed(s, RETURNS, SBX)
  s = finishDeploys(deployApp(s, { name: RETURNS, pkg: rc.pkg, jar: rc.jar, props: { ...rc.props }, secrets: { ...rc.secrets }, replicas: RC.replicas, vCores: RC.vCores, model: rc.model, version: rc.version, target: rc.target, editing: true }).state)
  s.env = PRD
  to(day(9, 30))
  s.mail = [...s.mail, ...reports()].sort((x, y) => x.t - y.t)
  // the emergency change of the lead
  const ticket = newTicketData(41275, {
    type: 'Emergency',
    short: 'Production incidents of the replicas, the capacity and the signing keys',
    risk: 'Moderate',
    impl: 'Fix each cause with the smallest change, one app or setting at a time, and prove it.',
    test: 'Each replica is ready, each API answers, and the alert of each incident is in place.',
    backout: 'Put the earlier value or size back. Roll an app back to its earlier configuration.',
    start: day(8, 0),
    // the window of the change is long: a learner who moves the clock by hours must still be able to apply a change
    end: at(DAY0 + 2, 23, 0),
    rollbackMinutes: 30,
    cis: CHANGED,
    state: 'Implement',
    opened: day(9, 20),
  })
  ticket.approvals = ticket.approvals.map((x) => ({ ...x, state: 'Approved', t: day(9, 24), comment: 'Approved for the incidents of the day.' }))
  ticket.notes = [{ t: day(9, 24), who: 'Priya Raman, change manager', text: 'Emergency change approved for the apps of the day. Close it with the cause and the prevention of each incident.' }]
  s.release.tickets = [...s.release.tickets, ticket]
  // how many apps run now: stopping or deleting one is no way to make room
  s.g25 = { alive: { [PRD]: s.apps.filter((a) => a.env === PRD).length, [SBX]: s.apps.filter((a) => a.env === SBX).length } }
  s.clock = day(9, 30)
  s.seen = {}
  s.lastCalls = []
  return lighten(s)
}

export const PEAK_CALLS = 5
// the state is saved with the lab: the logs and the events keep their newest lines, the apps of the incidents more
const KEEP = [ORD_SYS, AVAIL, MOB, RETURNS]
const EVENTS_KEPT = { [ORD_SYS]: 50, [AVAIL]: 160, [MOB]: 70 }
export function lighten(state) {
  const s = state
  for (const a of s.apps) {
    a.logs = KEEP.includes(a.name) ? (a.logs ?? []).slice(-40) : []
    if (a.history) a.history = a.history.slice(-6)
  }
  // the events of each app of the incidents stay long enough for its dashboard to show the whole bad day (the 401 of the
  // mobile API since 07:00, the 503 of the sale since 09:00); the other apps keep a few
  const seenOf = {}
  s.events = s.events
    .toReversed()
    .filter((e) => {
      const n = (seenOf[e.app] = (seenOf[e.app] ?? 0) + 1)
      return n <= (EVENTS_KEPT[e.app] ?? 12)
    })
    .toReversed()
  thin(s, 3)
  if (s.observability?.splunk) {
    s.observability.splunk.events = cut(s.observability.splunk.events, 10)
    s.observability.splunk.internal = cut(s.observability.splunk.internal, 6)
    s.observability.splunk.hec = cut(s.observability.splunk.hec, 6)
  }
  // an alert mails again each time it fires: the first mail of each stays
  const sub = new Set()
  s.mail = s.mail.filter((m) => !/^(High|Critical|Splunk Alert)/.test(m.subject) || (!sub.has(m.subject) && sub.add(m.subject)))
  return s
}
