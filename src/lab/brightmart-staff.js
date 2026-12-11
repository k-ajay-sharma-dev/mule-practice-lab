// Staff access follows HR: joiners, movers and leavers. Workday is the source of who works at Brightmart and in which job;
// nobody creates a Brightmart account by hand. The Mule app hr-identity-sync reads the business process events of
// Workday as the integration system user (the custom report INT_Worker_Events as RaaS, from its watermark), reads the
// job of each worker named there with Get_Workers, derives the Brightmart role from the job profile (ROLE_OF_JOB) and
// creates, changes or disables the account. Every change goes into the access audit trail, the log of the app (with the
// correlation id, also in Splunk) and on the bus as staff.access-changed (topic brightmart.security.v1, for the SIEM and
// the archive). The sign-in (pages/enterprise/auth.js) reads the accounts, so a leaver can no longer sign in and a mover
// gets the modules of the new role.
//
// When it runs: at once when a business process completes on the Workday screen (Workday sends the integration an
// outbound message, afterBusinessProcess), and every 5 practice minutes while Workday has an event it has not read or an
// effective date it waits for came due (a future dated hire or termination). A stopped app does nothing: the change
// waits in Workday, and the next run after a start picks it up from the watermark.
//
// State: state.identity, next to the sign-in audit (auth.js):
//   accounts: { [employeeId]: { user, name, role, team, loc, job, status, reason, source, since, sync, cid } }
//             status: Active | Not started (hired, first day later) | Disabled. Missing: the seeded accounts (STAFF).
//   sync: { watermark, seen: [event id read in the second of the watermark], pending: [{ id, eff }], last: { t, ok, events, changed, error, trigger, cid } }
//   changes: [{ t, user, employeeId, name, what, bp, by, cid }]   the access audit trail, newest last
//   syncApp: true once platform-enterprise.js added the app
import { deepClone } from './clone.js'
import { appNamed, MINUTE, registerDailyJob, replicaName } from './platform.js'
import { fillWorkday, isFilled, jobName, locName, parseWd, wdConfig, wdDate, wdTime, workdayCtx } from './platform-workday.js'
import { publishAll } from './brightmart-events.js'
import { fill as fillObservability, defaultObservability, loggingOf } from './platform-observability.js'

export const SYNC_APP = 'hr-identity-sync'
const ENV = 'Sandbox'
const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
const KINDS = ['Hire', 'Terminate', 'Change Job'] // the business processes that change access
const CHANGES_KEEP = 200
const EVERY = 5 * MINUTE

// The mapping table: Workday job profile -> Brightmart role. A job profile that is not here gets no account (HR
// and the integration developers work in Workday and Anypoint, not in Operations).
export const ROLE_OF_JOB = {
  JP_CS_AGENT: 'Customer service agent',
  JP_DRIVER: 'Driver',
  JP_WAREHOUSE_OPERATOR: 'Warehouse operator',
  JP_PICKER: 'Warehouse operator',
  JP_WAREHOUSE_LEAD: 'Warehouse operator',
  JP_MERCHANDISER: 'Merchandiser',
  JP_BUYER: 'Merchandiser',
  JP_FINANCE_ANALYST: 'Finance analyst',
  JP_SALES_ASSOCIATE: 'Store associate',
  JP_CASHIER: 'Store associate',
  JP_STORE_MANAGER: 'Store associate',
  JP_IT_OPS_ADMIN: 'Operations administrator',
  JP_PARTNER_BUYER: 'Wholesale buyer',
  JP_PARTNER_SUPPLIER: 'Supplier account manager',
}
export const roleOfJob = (job) => ROLE_OF_JOB[job] ?? null

// the job profiles and the location the practice staff need, added to the tenant next to the seeded ones
const JOBS = { JP_CS_AGENT: 'Customer Service Agent', JP_WAREHOUSE_OPERATOR: 'Warehouse Operator', JP_MERCHANDISER: 'Merchandiser', JP_FINANCE_ANALYST: 'Finance Analyst', JP_IT_OPS_ADMIN: 'IT Operations Administrator', JP_PARTNER_BUYER: 'Wholesale Buyer (partner)', JP_PARTNER_SUPPLIER: 'Supplier Account Manager (partner)' }
const LOCATIONS = { LOC_PARTNER_SITE: 'Partner site (external)' }

// The 8 practice accounts, as seeded workers of Workday. The two partner users are contingent workers with their own
// e-mail address as user name; Workday knows them so their access ends the same way.
export const STAFF = [
  { id: '21101', user: 'priya.shah', name: 'Priya Shah', job: 'JP_CS_AGENT', loc: 'LOC_BRIGHTMART_HQ', org: 'Customer Service', team: 'Customer service' },
  { id: '21102', user: 'tomas.reyes', name: 'Tomas Reyes', job: 'JP_WAREHOUSE_OPERATOR', loc: 'LOC_DOCK_01', org: 'Warehouse', team: 'Distribution centre' },
  { id: '21103', user: 'ana.kowalski', name: 'Ana Kowalski', job: 'JP_MERCHANDISER', loc: 'LOC_BRIGHTMART_HQ', org: 'Merchandising', team: 'Merchandising' },
  { id: '21104', user: 'ben.osei', name: 'Ben Osei', job: 'JP_FINANCE_ANALYST', loc: 'LOC_BRIGHTMART_HQ', org: 'Finance', team: 'Finance' },
  { id: '21105', user: 'jade.murphy', name: 'Jade Murphy', job: 'JP_SALES_ASSOCIATE', loc: 'LOC_PIER_01', org: 'Stores', team: 'Store 014, Harbour Street' },
  { id: '21106', user: 'lena.dorsey', name: 'Lena Dorsey', job: 'JP_IT_OPS_ADMIN', loc: 'LOC_BRIGHTMART_HQ', org: 'Information Technology', team: 'IT operations' },
  { id: '21107', user: 'buyer@driftwoodcafes.example', name: 'Sam Carter', job: 'JP_PARTNER_BUYER', loc: 'LOC_PARTNER_SITE', org: 'Driftwood Cafes', team: 'Driftwood Cafes' },
  { id: '21108', user: 'accounts@northwindsupplies.example', name: 'Nadia Brooks', job: 'JP_PARTNER_SUPPLIER', loc: 'LOC_PARTNER_SITE', org: 'Northwind Supplies', team: 'Northwind Supplies' },
  // a seeded worker of the tenant already: the driver app (#/driver)
  { id: '21006', user: 'pavel.marsh', name: 'Pavel Marsh', job: 'JP_DRIVER', loc: 'LOC_DOCK_01', org: 'Warehouse', team: 'Home delivery' },
]

const hex = (text) => {
  let h = 2166136261
  for (const c of String(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  return h.toString(16).padStart(8, '0')
}
const emailOf = (x) => (x.user.includes('@') ? x.user : `${x.user}@brightmart.example`)

// ---------- the directory as it is read ----------

const seedAccounts = () => Object.fromEntries(STAFF.map((x) => [x.id, { user: x.user, name: x.name, role: roleOfJob(x.job), team: x.team, loc: x.loc, job: x.job, status: 'Active', reason: '', source: 'Workday', since: null, sync: null, cid: null }]))
// every account, with its employee ID; the seeded ones until the first run of the sync wrote the directory
export const staffAccounts = (state) => Object.entries({ ...seedAccounts(), ...state?.identity?.accounts }).map(([employeeId, a]) => ({ ...a, employeeId }))
export const accessChanges = (state) => state?.identity?.changes ?? []
export const syncInfo = (state) => ({ app: appNamed(state, SYNC_APP, ENV) ?? null, ...(state?.identity?.sync ?? {}) })

// ---------- Workday: the practice staff are workers of the tenant ----------

const hasSyncApp = (state) => Boolean(appNamed(state, SYNC_APP, ENV))
// adds the practice staff, their job profiles and the partner location to a filled tenant; in place
function seedStaff(y) {
  Object.assign(y.jobs, Object.fromEntries(Object.entries(JOBS).filter(([k]) => !y.jobs[k])))
  Object.assign(y.locations, Object.fromEntries(Object.entries(LOCATIONS).filter(([k]) => !y.locations[k])))
  const old = Math.min(...Object.values(y.workers).map((x) => x.hire), (y.created ?? 0) - 400 * 86400000)
  for (const x of STAFF) y.workers[x.id] ??= { name: x.name, job: x.job, loc: x.loc, org: x.org, email: emailOf(x), hire: old, term: null, upd: old }
}
// whether the Workday of the Brightmart estate still lacks the practice staff (the guided labs have no sync app)
export const needsStaff = (state) => hasSyncApp(state) && isFilled(state.workday) && STAFF.some((x) => !state.workday.workers[x.id])
export function withStaff(state) {
  if (!needsStaff(state)) return state
  const s = deepClone(state)
  seedStaff(s.workday)
  return s
}

// ---------- the run ----------

// the log lines of the run in Runtime Manager and, through the forwarder, in Splunk (as brightmart-ops.js finish())
function writeLog(s, lines, cid) {
  const app = appNamed(s, SYNC_APP, ENV)
  if (!app) return
  s.observability ??= defaultObservability(s.clock)
  const sp = fillObservability(s.observability).splunk
  const forwards = loggingOf(app).custom
  for (const l of lines) {
    app.logs = [...(app.logs ?? []), { t: s.clock, level: l.level, text: `event:${cid} ${l.text}`, logger: LOGGER, config: app.config, pod: replicaName(app) }]
    if (!forwards && sp.up !== false) sp.events.push({ _time: s.clock, index: 'mule', sourcetype: 'mule:app', source: 'http:mule-apps', host: SYNC_APP, app: SYNC_APP, env: ENV, level: l.level, loggerName: LOGGER, message: l.text.slice(0, 300), correlationId: cid })
  }
  if (app.logs.length > 120) app.logs = app.logs.slice(-120)
  if (sp.events.length > 250) sp.events = sp.events.slice(-250)
}

// a free user name for a new hire: the local part of a Brightmart e-mail, the whole address of a partner, else first.last
function userNameOf(accounts, name, email) {
  const e = String(email ?? '').trim().toLowerCase()
  const base = e.endsWith('@brightmart.example') ? e.split('@')[0] : e || name.toLowerCase().replace(/[^a-z0-9 ]+/g, '').trim().replace(/\s+/g, '.')
  const taken = new Set(Object.values(accounts).map((a) => a.user))
  let user = base || 'new.hire'
  for (let n = 2; taken.has(user); n++) user = `${base}${n}`
  return user
}

// whether the sync has work: an event of Workday it has not read, or an effective date it waits for that came due
export function syncDue(state) {
  if (!hasSyncApp(state) || !isFilled(state.workday)) return false
  if (needsStaff(state)) return true
  const sync = state.identity?.sync
  const from = sync?.watermark ?? -Infinity
  const now = state.clock ?? 0
  const read = sync?.seen ?? []
  return state.workday.events.some((e) => KINDS.includes(e.type) && e.done >= from && e.done <= now && !read.includes(e.id)) || (sync?.pending ?? []).some((p) => p.eff <= now)
}

// One run of hr-identity-sync. Returns { state, ok, message, changed: [change] }. A run that cannot reach Workday
// changes no account and keeps the watermark, so the next run reads the same events again.
export function runSync(state, { trigger = 'Schedule, every 5 minutes' } = {}) {
  const app0 = appNamed(state, SYNC_APP, ENV)
  if (!app0) return { state, ok: false, changed: [], message: `${SYNC_APP} is not deployed in ${ENV}.` }
  if (app0.status !== 'Running') return { state, ok: false, changed: [], message: `${SYNC_APP} is ${String(app0.status).toLowerCase()}: the change waits in Workday until the app runs again.` }
  const s = deepClone(state)
  const y = (s.workday = fillWorkday(s.workday))
  seedStaff(y)
  const id = (s.identity ??= {})
  // a directory saved before a practice account was seeded gets it
  id.accounts = { ...seedAccounts(), ...id.accounts }
  id.sync ??= { watermark: null, pending: [] }
  id.sync.pending ??= []
  id.changes ??= []
  const app = appNamed(s, SYNC_APP, ENV)
  const now = s.clock ?? 0
  const cid = `${hex(`${now}:${SYNC_APP}:${id.changes.length}`)}-1d5c-11f1`
  const wd = workdayCtx(s, app)
  const cfg = wdConfig({ ...app.props, ...app.secrets })
  const report = app.props['raas.report'] || 'INT_Worker_Events'
  const lines = [{ level: 'INFO', text: `Starting identity-sync-flow (${trigger})` }]
  const failed = (error) => {
    lines.push({ level: 'ERROR', text: `${error} No account changed; the next run reads the same events again.` })
    id.sync.last = { t: now, ok: false, events: 0, changed: 0, error, trigger, cid }
    writeLog(s, lines, cid)
    return { state: s, ok: false, changed: [], message: `${SYNC_APP} could not read Workday: ${error}` }
  }

  // 1. the business process events since the watermark (Entry_To is exclusive, so a second later)
  const to = (Math.floor(now / 1000) + 1) * 1000
  const params = { ...(id.sync.watermark !== null && id.sync.watermark !== undefined && { Entry_From: wdTime(id.sync.watermark) }), Entry_To: wdTime(to) }
  const r = wd.raas(cfg, report, params)
  if (!r.ok) return failed(`RaaS ${report} failed: ${r.error}`)
  // Completed_On has whole seconds, so the next run starts at the second this one ended in and skips what it read then
  const read = new Set(id.sync.seen ?? [])
  const rows = r.rows.filter((x) => KINDS.includes(x.Business_Process) && !read.has(x.Event_ID))
  // an event that takes effect later is kept and done when its date comes (a future dated hire or termination)
  for (const x of rows) {
    const eff = parseWd(x.Effective_Date)
    if (eff > now && !id.sync.pending.some((p) => p.id === x.Worker_ID && p.eff === eff)) id.sync.pending.push({ id: x.Worker_ID, eff })
  }
  const due = id.sync.pending.filter((p) => p.eff <= now).map((p) => p.id)
  const ids = [...new Set([...rows.map((x) => x.Worker_ID), ...due])].filter((w) => y.workers[w])
  lines.push({ level: 'INFO', text: `RaaS ${report} ${Object.entries(params).map(([k, v]) => `${k}=${v}`).join(' ')}: ${r.rows.length} events, ${rows.length} about access${due.length ? `; ${due.length} effective date(s) came due` : ''}` })

  // 2. the job and the status of each worker now
  let workers = []
  if (ids.length) {
    const g = wd.soap(cfg, 'Get_Workers', { ids, count: 999 })
    if (!g.ok) return failed(`Get_Workers failed: ${g.error}`)
    workers = g.workers
  }

  // 3. each worker against the directory
  const changed = []
  const events = []
  for (const w of workers) {
    const eid = w.Employee_ID
    const x = y.workers[eid]
    const bpRow = rows.filter((e) => e.Worker_ID === eid).at(-1)
    const bpEv = bpRow ? y.events.find((e) => e.id === bpRow.Event_ID) : null
    const bp = bpRow ? `Workday ${bpRow.Business_Process} ${bpRow.Event_ID}${bpEv?.by ? ` by ${bpEv.by}` : ''}` : 'Workday effective date came due'
    const role = roleOfJob(w.Job_Profile_ID)
    const team = (acc) => (acc && acc.loc === w.Location_ID ? acc.team : (STAFF.find((z) => z.id === eid && z.loc === w.Location_ID)?.team ?? locName(y, w.Location_ID)))
    let acc = id.accounts[eid]
    const before = acc ? { role: acc.role, status: acc.status } : null
    const record = (what, change) => {
      Object.assign(acc, { sync: now, cid })
      id.changes.push({ t: now, user: acc.user, employeeId: eid, name: acc.name, what, bp, by: SYNC_APP, cid })
      changed.push({ user: acc.user, employeeId: eid, what, change })
      lines.push({ level: 'INFO', text: `Worker ${eid} ${acc.name}: ${what} (${bp})` })
      events.push({ type: 'staff.access-changed', cid, source: SYNC_APP, payload: { user: acc.user, employeeId: eid, name: acc.name, change, role: acc.role, from: before?.role ?? null, status: acc.status, by: bpEv?.by ? `workday:${bpEv.by}` : SYNC_APP } })
    }
    if (!acc) {
      if (w.Status === 'Terminated') continue
      if (!role) {
        lines.push({ level: 'INFO', text: `Worker ${eid} ${w.Worker}: job profile ${jobName(y, w.Job_Profile_ID)} has no Brightmart role. No account.` })
        continue
      }
      acc = id.accounts[eid] = { user: userNameOf(id.accounts, w.Worker, w.Email), name: w.Worker, role, team: '', loc: w.Location_ID, job: w.Job_Profile_ID, status: 'Active', reason: '', source: 'Workday', since: now, sync: now, cid }
      acc.team = team(null)
      if (w.Status === 'Pre-Hire') {
        Object.assign(acc, { status: 'Not started', reason: `This account starts on ${wdDate(x.hire)}, the first day of ${w.Worker} in Workday.` })
        record(`Account created with role ${role}, active from ${wdDate(x.hire)}`, 'created')
      } else record(`Account created with role ${role}`, 'created')
      continue
    }
    if (w.Status === 'Terminated') {
      acc.sync = now
      if (acc.status === 'Disabled') continue
      Object.assign(acc, { status: 'Disabled', reason: `This account is disabled: Workday ended the employment of ${acc.name} on ${wdDate(x.term)}. Ask HR if this is wrong.` })
      record(`Account disabled: terminated in Workday, effective ${wdDate(x.term)}`, 'disabled')
      continue
    }
    if (w.Status === 'Pre-Hire') {
      acc.sync = now
      continue
    }
    if (!role) {
      acc.sync = now
      if (acc.status === 'Disabled') continue
      Object.assign(acc, { status: 'Disabled', role: null, job: w.Job_Profile_ID, reason: `This account is disabled: the new job of ${acc.name}, ${jobName(y, w.Job_Profile_ID)}, has no Brightmart role.` })
      record(`Account disabled: job profile ${jobName(y, w.Job_Profile_ID)} has no Brightmart role`, 'disabled')
      continue
    }
    const newTeam = team(acc)
    const was = { role: acc.role, status: acc.status, team: acc.team }
    Object.assign(acc, { role, job: w.Job_Profile_ID, loc: w.Location_ID, team: newTeam, status: 'Active', reason: '' })
    if (was.status !== 'Active') record(was.status === 'Not started' ? `Account active: first day in Workday` : `Account enabled with role ${role}`, 'enabled')
    else if (was.role !== role) record(`Role changed from ${was.role} to ${role}`, 'role-changed')
    else if (was.team !== newTeam) record(`Team changed from ${was.team} to ${newTeam}`, 'team-changed')
    else acc.sync = now
  }
  id.sync.pending = id.sync.pending.filter((p) => p.eff > now)
  id.sync.watermark = to - 1000
  id.sync.seen = r.rows.filter((x) => parseWd(x.Completed_On) >= to - 1000).map((x) => x.Event_ID)
  id.sync.last = { t: now, ok: true, events: rows.length, changed: changed.length, error: null, trigger, cid }
  if (id.changes.length > CHANGES_KEEP) id.changes = id.changes.slice(-CHANGES_KEEP)
  lines.push({ level: 'INFO', text: `identity-sync-flow finished: ${changed.length} account change(s).` })
  writeLog(s, lines, cid)
  const message = changed.length ? `${SYNC_APP}: ${changed.map((c) => `${c.user} ${c.what.charAt(0).toLowerCase()}${c.what.slice(1)}`).join('; ')}.` : `${SYNC_APP} found no access to change.`
  return { state: events.length ? publishAll(s, events) : s, ok: true, changed, message }
}

// After a business process on the Workday screen: Workday sends hr-identity-sync an outbound message, so the account
// changes at once. Takes and gives { state, result } as the screen actions of platform-workday.js do.
export function afterBusinessProcess(done) {
  if (!done?.result?.ok || !hasSyncApp(done.state)) return done
  const run = runSync(done.state, { trigger: 'Outbound message of Workday' })
  return { state: run.state, result: { ...done.result, text: `${done.result.text} ${run.message}` } }
}

// "Sync now" of Operations > Administration: { state, ok, message } as the actions of the modules return it
export const syncNow = (state) => runSync(state, { trigger: 'Sync now, Operations > Administration' })

// the schedule of the app: every 5 practice minutes while there is work, only while it is Running (platform.js advance)
registerDailyJob({ id: SYNC_APP, app: SYNC_APP, env: ENV, at: 0, every: EVERY, when: syncDue, run: (s) => runSync(s).state })
