// Production failures of the HR, service, commerce, healthcare and cloud systems (go-live part 30): the start state and the
// names every chapter shares.
//
// The start is the solved state of part 24 (everything live in Production), cut down to the configuration and the data of
// the systems, and then one bad morning is put on top of it with the engine's own state: twelve failures in the System APIs
// workday-workers-sys-api, servicenow-incidents-sys-api, dynamics-customers-sys-api, shopify-webhooks-sys-api, epic-patients-sys-api,
// hl7-adt-sys-api and pod-aws-sys-api. Some of them hide behind another one, so the first fix shows the second.
import { advance, appNamed, at, MINUTE } from '../../platform.js'
import { OPS } from '../../platform-kit.js'
import { newTicketData } from '../../platform-release.js'
import { log as snLog } from '../../platform-servicenow.js'
import { adtMessage, dtm, feedItem, PATIENTS, FACILITY } from '../../platform-hl7.js'
import { editApp, PRD } from '../golive-18/base.js'

export { editApp, PRD }
export const DAY = 24 * 60 * MINUTE
export const DAY0 = 26
export const CHANGE = 'CHG0041252'

// Workday
export const WD = 'workday-workers-sys-api'
export const WD_ISU = 'ISU_BRIGHTMART_FEED'
export const WD_GROUP = 'ISSG_Worker_Feed'
export const WD_CONTACT = 'Person Data: Work Contact Information'
export const WD_TOUCHED = ['21003', '21006', '21008']
// ServiceNow
export const SN = 'servicenow-incidents-sys-api'
export const SN_USER = 'svc_wms_alerts'
export const SN_ACL = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
export const SN_ACL2 = 'a1b2c3d4e5f60718293a4b5c6d7e8f91'
export const SN_RULE = 'b2c3d4e5f6071829a3b4c5d6e7f8a901'
export const SN_ALERT = '{"key":"WMS-DUB1:dock_door","ci":"WMS-APP-01","summary":"Dock door 4 sensor offline in Dublin","impact":"2"}'
// Dynamics
export const DYN = 'dynamics-customers-sys-api'
export const DYN_KEY = 'brightmart_accountnumberkey'
export const DYN_BAD_KEY = 'brightmart_customername_key'
export const DYN_BODY = '{"accountNumber":"C-7","name":"Mara Quinn","city":"Leeds"}'
// Shopify
export const SHB = 'shopify-webhooks-sys-api'
export const SHO = 'shopify-orders-sys-api'
export const SHP_APP = 'Brightmart Order Bridge'
export const SHP_PATH = '/api/webhooks/shopify'
// Epic
export const EPIC = 'epic-patients-sys-api'
export const EPIC_APP = 'Brightmart Care Patient Sync'
export const EPIC_KID = 'brightmart-sync-2026-11'
export const EPIC_OLD_KID = 'brightmart-sync-2026-10'
export const EPIC_OBS = 'system/Observation.read'
// HL7
export const HL7 = 'hl7-adt-sys-api'
export const HL7_IFACE = 'BVH_ADT_LIS_PRD'
// AWS
export const AWS = 'pod-aws-sys-api'
export const AWS_USER = 'svc-pod-bridge-prd'
export const AWS_BUCKET = 'brightmart-pod-archive-prd'
export const AWS_POLICY = 'pod-bridge'
export const AWS_POD = '{"shipment":"SL-51022","order":"O-7702","deliveredAt":"2026-11-26T08:41:00Z","signedBy":"R. Moreau"}'

// the apps the emergency change covers
export const CHANGED = [WD, SN, DYN, SHB, SHO, EPIC, HL7, AWS]

const saved = (s) => JSON.parse(JSON.stringify(s))
const cut = (list, n) => (Array.isArray(list) ? list.slice(-n) : list)
const each = (obj, fn) => Object.values(obj ?? {}).forEach(fn)
export const side = (s, key) => s.sides[PRD][key]

// the morning of day 26: logs, events and calls of the go-live go, configuration and system state stay
function trim(state) {
  const s = saved(state)
  s.seen = {}
  s.lastCalls = []
  s.events = []
  s.links = {}
  s.mail = cut(s.mail, 0)
  for (const a of s.apps) {
    a.logs = []
    delete a.history
  }
  if (s.mailServer) s.mailServer.log = cut(s.mailServer.log, 2)
  each(s.systems?.servers, (x) => (x.log = cut(x.log, 3)))
  each(s.systems?.storage, (x) => (x.log = cut(x.log, 1)))
  // the mailboxes of the mail server keep their newest messages only
  each(s.mailServer?.accounts, (a) => each(a.folders, (f) => void (Array.isArray(f) && f.splice(0, Math.max(0, f.length - 3)))))
  each(s.systems?.vaults, (x) => (x.log = cut(x.log, 1)))
  if (s.systems) s.systems.transfers = cut(s.systems.transfers, 1)
  each(s.serviceBus?.namespaces, (x) => (x.requests = cut(x.requests, 1)))
  if (s.snowflake) for (const k of ['queries', 'logins']) s.snowflake[k] = cut(s.snowflake[k], 1)
  // this lab does not use the data platform: the rows of the stock tables and the files of their stages keep only the newest ones
  for (const db of Object.values(s.snowflake?.dbs ?? {})) {
    for (const sc of Object.values(db.schemas ?? {})) {
      for (const t of Object.values(sc.tables ?? {})) t.rows = cut(t.rows, 8)
      for (const st of Object.values(sc.stages ?? {})) for (const k of Object.keys(st.files ?? {}).slice(0, -3)) delete st.files[k]
    }
  }
  each(s.databases?.servers, (x) => (x.errorlog = cut(x.errorlog, 2)))
  each(s.salesforce?.orgs, (o) => {
    o.apiLog = cut(o.apiLog, 2)
    o.loginHistory = cut(o.loginHistory, 2)
  })
  if (s.sap) for (const k of ['gwlog', 'calls', 'requests']) s.sap[k] = cut(s.sap[k], 1)
  if (s.access) s.access.audit = cut(s.access.audit, 1)
  if (s.observability?.splunk) s.observability.splunk.events = []
  if (s.observability) s.observability.traces = []
  if (s.b2b) s.b2b.tx = cut(s.b2b.tx, 1)
  for (const k of ['tokenLog', 'audit']) if (s.epic?.[k]) s.epic[k] = cut(s.epic[k], 1)
  if (s.aws) s.aws.trail = cut(s.aws.trail, 1)
  if (s.hl7) s.hl7.log = cut(s.hl7.log, 1)
  if (s.msgraph) s.msgraph.log = cut(s.msgraph.log, 1)
  // the systems of Production keep their log as well
  const p = s.sides?.[PRD]
  if (p?.servicenow) for (const k of ['audit', 'tx', 'syslog']) p.servicenow[k] = cut(p.servicenow[k], 1)
  if (p?.workday) for (const k of ['log', 'signons']) p.workday[k] = cut(p.workday[k], 1)
  if (p?.b2b) p.b2b.tx = cut(p.b2b.tx, 1)
  if (p?.sap) for (const k of ['gwlog', 'calls', 'requests']) p.sap[k] = cut(p.sap[k], 1)
  if (s.servicenow) for (const k of ['audit', 'tx', 'syslog']) s.servicenow[k] = cut(s.servicenow[k], 1)
  if (s.workday) for (const k of ['log', 'signons']) s.workday[k] = cut(s.workday[k], 1)
  return s
}

// the apps of the incidents keep more log lines, the other apps only their newest ones
const KEEP_LOGS = [WD, SN, DYN, SHB, SHO, EPIC, HL7, AWS]
export function lighten(state, logs = 1) {
  const s = state
  for (const a of s.apps) a.logs = a.env === PRD && KEEP_LOGS.includes(a.name) ? (a.logs ?? []).slice(-10) : a.env === PRD ? (a.logs ?? []).slice(-logs) : []
  s.events = s.events.slice(-80)
  if (s.snowflake) for (const k of ['queries', 'logins', 'copies']) s.snowflake[k] = cut(s.snowflake[k], 2)
  each(s.serviceBus?.namespaces, (x) => (x.requests = cut(x.requests, 2)))
  if (s.mailServer) s.mailServer.log = cut(s.mailServer.log, 3)
  each(s.systems?.servers, (x) => (x.log = cut(x.log, 4)))
  each(s.systems?.vaults, (x) => (x.log = cut(x.log, 6)))
  each(s.systems?.storage, (x) => (x.log = cut(x.log, 4)))
  // the data platform is not part of this lab: its tables and stages keep the newest rows and files
  for (const db of Object.values(s.snowflake?.dbs ?? {})) {
    for (const sc of Object.values(db.schemas ?? {})) {
      for (const tb of Object.values(sc.tables ?? {})) tb.rows = cut(tb.rows, 8)
      for (const st of Object.values(sc.stages ?? {})) for (const k of Object.keys(st.files ?? {}).slice(0, -3)) delete st.files[k]
    }
  }
  if (s.observability?.splunk) {
    s.observability.splunk.events = cut(s.observability.splunk.events, 20)
    s.observability.splunk.internal = cut(s.observability.splunk.internal, 5)
    s.observability.splunk.hec = cut(s.observability.splunk.hec, 5)
  }
  each(s.salesforce?.orgs, (o) => {
    o.apiLog = cut(o.apiLog, 3)
    o.loginHistory = cut(o.loginHistory, 3)
  })
  if (s.msgraph) s.msgraph.log = cut(s.msgraph.log, 40)
  if (s.hl7) s.hl7.log = cut(s.hl7.log, 40)
  if (s.epic) for (const k of ['tokenLog', 'audit']) s.epic[k] = cut(s.epic[k], 16)
  if (s.aws) s.aws.trail = cut(s.aws.trail, 14)
  for (const side of [s, s.sides?.[PRD] ?? {}]) {
    if (side.servicenow) {
      side.servicenow.tx = cut(side.servicenow.tx, 24)
      side.servicenow.syslog = cut(side.servicenow.syslog, 10)
      side.servicenow.audit = cut(side.servicenow.audit, 10)
    }
    if (side.workday) {
      side.workday.log = cut(side.workday.log, 20)
      side.workday.signons = cut(side.workday.signons, 20)
    }
    if (side.shopify) {
      side.shopify.deliveries = cut(side.shopify.deliveries, 16)
      side.shopify.orders = cut(side.shopify.orders, 24)
      side.shopify.calls = cut(side.shopify.calls, 10)
    }
  }
  return s
}

const reports = (t0) => [
  { t: at(DAY0, 6, 5), source: 'HR systems', subject: 'Workday: the feed of the workers stopped at 06:00', body: 'Hello Brightmart,\n\nthe identity hub shows no change of a worker since 05:45. Two new people of the Dock warehouse have no account. The hub says it got nothing from you, and nothing was deployed.\nLena Hart, HR systems' },
  { t: t0 - 14 * MINUTE, source: 'Warehouse Systems', subject: 'New incidents have no team, and then no incidents at all', body: 'The incidents that the warehouse monitoring opens since 06:30 come without an assignment group, so the service desk has to route each one by hand. Since about 08:00 there are no new incidents at all, but the dock door sensors are still down.\nSam, Warehouse Systems on call' },
  { t: t0 - 22 * MINUTE, source: 'CRM team', subject: 'No customer change reaches Dynamics', body: 'The sales team sees no change of a customer in Dynamics 365 since the night, and the contract documents of the new wholesale customers are not in the Sales site. The web shop says the mirror answers with errors.\nNadia, CRM team' },
  { t: t0 - 20 * MINUTE, source: 'Ecommerce team', subject: 'Web orders stopped reaching the order system', body: `The web store took orders all morning, but ${SHO} has none after 06:40. At 06:40 we reinstalled the app ${SHP_APP} to add a scope. Shopify itself works.\nTheo, Ecommerce` },
  { t: t0 - 18 * MINUTE, source: 'Care integrations', subject: 'The care roster is empty', body: 'The Brightmart Care app shows no patients and no vital signs for Bayview Health since the release of 06:00. The nurses cannot plan their rounds.\nIrina, Care integrations' },
  { t: t0 - 12 * MINUTE, source: 'Bayview LIS team', subject: 'The same admission twice in the LIS', body: 'Since 06:50 the LIS shows many visits two and three times, and the lab prints the specimen labels twice. Epic says every message was sent once. The index job of the LIS runs again from 10:20 to 10:50. Please stop the copies before then.\nBayview LIS team' },
  { t: t0 - 10 * MINUTE, source: 'Logistics platform team', subject: 'The proofs of delivery are not archived', body: 'The carriers post their proofs of delivery, and the API answers 500. The archive in S3 has nothing from this morning and the delivery events are not sent either.\nOmar, Logistics platform' },
]

// the morning, built from the solved state of part 24
export function inject(prd) {
  let s = trim(prd)
  s.env = PRD
  const gate = s.release.gate
  s.release.gate = false
  s.clock = at(DAY0, 6, 14)
  const wd = side(s, 'workday')
  const sn = side(s, 'servicenow')
  const shp = side(s, 'shopify')
  const msg = s.msgraph
  const live = (name) => appNamed(s, name, PRD)

  // ---- Workday: the clean-up of the exempt list of 06:00 and a security change nobody activated ----
  wd.isus[WD_ISU].set = at(DAY0) - 92 * DAY
  wd.rules.exempt = wd.rules.exempt.filter((u) => u !== WD_ISU)
  delete wd.groups[WD_GROUP].domains[WD_CONTACT]
  wd.pending.push({ group: WD_GROUP, domain: WD_CONTACT, perms: ['Get'] })
  wd.workers['21003'].upd = at(DAY0, 6, 20)
  wd.workers['21006'].upd = at(DAY0, 6, 44)
  wd.workers['21008'].upd = at(DAY0, 7, 10)

  // ---- ServiceNow: a field ACL of the security change SEC-0731 ----
  for (const [i, operation] of ['create', 'write'].entries()) sn.acls.push({ sys_id: i ? SN_ACL2 : SN_ACL, type: 'record', name: 'incident.assignment_group', operation, roles: ['itil'], active: true, description: 'Routing of incidents is done by the service desk (change SEC-0731)' })
  for (const op of ['create', 'write']) snLog(sn, at(DAY0, 6, 10), 'Information', 'Security', `ACL incident.assignment_group ${op} created by brightmart.admin`)

  // ---- Dynamics: the secret of the registration ended at 03:00, the key of the account table is replaced by a wrong one at 07:00 ----
  const dyn = live(DYN)
  const reg = msg.apps.find((a) => a.appId === dyn.props['azure.clientId'])
  reg.secrets[0].end = at(DAY0, 3)
  delete dyn.store?.tokDv
  delete dyn.store?.tokGraph

  // ---- Epic: the release of 06:00 deployed the kid of last month; the registration of Bayview lost the vital signs at 06:20 ----
  const epic = live(EPIC)
  epic.props['epic.jwt.kid'] = EPIC_OLD_KID
  delete epic.store?.token
  const regEpic = s.epic.apps.find((a) => a.prodId === epic.props['epic.clientId'])
  regEpic.scopes = regEpic.scopes.filter((x) => x !== EPIC_OBS)

  // ---- AWS: the Terraform change of 06:10 wrote the prefix of the bucket with a typo ----
  const aws = s.aws
  const pol = JSON.parse(aws.users[AWS_USER].policies[AWS_POLICY])
  for (const st of pol.Statement) if (st.Sid === 'WritePods') st.Resource = `arn:aws:s3:::${AWS_BUCKET}/pods/*`
  aws.users[AWS_USER].policies[AWS_POLICY] = JSON.stringify(pol, null, 2)
  aws.trail.push({ id: '9f6c1a22-6a10-4a11-b3a2-0d6c4a5d7b01', t: at(DAY0, 6, 10), ip: '198.51.100.52', src: 'iam', name: 'PutUserPolicy', user: 'ci-terraform', arn: 'arn:aws:iam::210987654321:user/ci-terraform', key: '', res: `arn:aws:iam::210987654321:user/${AWS_USER}`, code: '', msg: 'Change INFRA-5521: the policy pod-bridge is written from the Terraform module of the logistics team' })

  // ---- HL7: the index job of the LIS makes it slow from 06:50 and again from 10:20; Epic sends a registration and, 4 minutes later, an update, every 12 minutes ----
  const h = s.hl7
  h.lis.slow = [
    { from: at(DAY0, 6, 50), to: at(DAY0, 7, 40), min: 24000, max: 46000 },
    { from: at(DAY0, 10, 20), to: at(DAY0, 10, 50), min: 24000, max: 46000 },
    // a second chance: a learner who fixed the interface after 10:20 proves it through this window
    { from: at(DAY0, 12, 20), to: at(DAY0, 12, 50), min: 24000, max: 46000 },
    { from: at(DAY0, 14, 20), to: at(DAY0, 14, 50), min: 24000, max: 46000 },
    { from: at(DAY0, 16, 20), to: at(DAY0, 16, 50), min: 24000, max: 46000 },
  ]
  const mrns = ['880107', '880153', '880198', '880236', '880271']
  const feed = []
  for (let k = 0; k < 100; k++) {
    const t = at(DAY0, 6, 50) + Math.floor(k / 2) * 12 * MINUTE + (k % 2) * 4 * MINUTE
    const mrn = mrns[Math.floor(k / 2) % mrns.length]
    const p = PATIENTS[mrn]
    const visit = `V7${String(100 + Math.floor(k / 2))}`
    const first = k % 2 === 0
    feed.push(feedItem(t, adtMessage({ event: first ? 'A04' : 'A08', ctl: String(10052001 + k), t, ids: [{ id: mrn }], name: p.name, dob: p.dob, sex: p.sex, cls: 'O', loc: ['OPCLIN', '', '', FACILITY], visit, admit: dtm(first ? t : t - 4 * MINUTE) })))
  }
  h.interfaces.find((i) => i.id === HL7_IFACE).feed = feed

  // the traffic of the morning: alerts, customers and proofs of delivery, and the store of Shopify makes an order every 4 minutes
  s.traffic = [
    { app: SN, env: PRD, method: 'POST', path: '/alerts', body: SN_ALERT, perMinute: 1, every: 3 },
    { app: SN, env: PRD, method: 'POST', path: '/alerts', body: '{"key":"WMS-DUB1:cycle_count","ci":"WMS-APP-01","summary":"Cycle count running in Dublin","impact":"3"}', perMinute: 1, every: 4 },
    { app: SN, env: PRD, method: 'POST', path: '/alerts', body: '{"key":"NET-DUB1:uplink","ci":"EDGE-RTR-07","summary":"Uplink of the Dublin router above 90 percent","impact":"3"}', perMinute: 1, every: 5 },
    { app: DYN, env: PRD, method: 'POST', path: '/customers', body: DYN_BODY, perMinute: 1, every: 5 },
    { app: AWS, env: PRD, method: 'POST', path: '/pod', body: AWS_POD, perMinute: 1, every: 3 },
    { app: AWS, env: PRD, method: 'POST', path: '/pod', body: '{"shipment":"SL-51023","order":"O-7703","deliveredAt":"2026-11-26T09:02:00Z","signedBy":"A. Byrne"}', perMinute: 1, every: 4 },
  ]
  shp.traffic = { every: 4, burst: 1 }

  // 06:14 to 06:40
  s = advance(s, 26 * MINUTE)
  // 06:40 the Ecommerce team reinstalls the Shopify app: its webhook subscriptions are gone, the access token and the API secret are new
  const sh = side(s, 'shopify')
  const app = sh.apps.find((a) => a.name === SHP_APP)
  sh.webhooks = sh.webhooks.filter((w) => w.app !== app.id)
  app.token = 'shpat_lab5d1e7c40a2b93f6d8e1c07a4f2b6e'
  app.tokenShown = false
  app.secret = 'shpss_lab4a8e2d1f90c37b6e5d4c3b2a1908f7'
  app.installed = s.clock
  // 06:40 to 07:00
  s = advance(s, 20 * MINUTE)
  // 07:00 a solution of the CRM team replaces the alternate key of the account table by a key on the name
  const tbl = s.msgraph.dv.tables.account
  tbl.keys = [{ name: DYN_BAD_KEY, cols: ['name'], status: 'Active', t: s.clock }]
  // 07:00 to 07:15
  s = advance(s, 15 * MINUTE)
  // 07:15 the security team limits the Table API of ServiceNow for all users, to protect the instance
  const sn2 = side(s, 'servicenow')
  sn2.rateRules.push({ sys_id: SN_RULE, name: 'Protect the instance', resource: 'Table API', type: 'All users', who: '', limit: 40, active: true })
  snLog(sn2, s.clock, 'Information', 'Rate limit', 'Rate limit rule Protect the instance saved: 40 per hour for All users')
  s = advance(s, 75 * MINUTE)
  // the reports and the emergency change of the lead
  s.mail = [...cut(s.mail, 4), ...reports(s.clock).map((m) => ({ to: OPS, ...m }))]
  const ticket = newTicketData(41252, {
    type: 'Emergency',
    short: 'Production incidents of the integrations of HR, service, commerce, care and cloud',
    risk: 'Moderate',
    impl: 'Fix each cause with the smallest change, one system at a time, and prove it.',
    test: 'Each feed works again and its alert clears.',
    backout: 'Put the earlier value back.',
    start: at(DAY0, 6, 0),
    end: at(DAY0 + 2, 23, 0),
    rollbackMinutes: 30,
    cis: CHANGED,
    state: 'Implement',
    opened: at(DAY0, 6, 30),
  })
  ticket.approvals = ticket.approvals.map((a) => ({ ...a, state: 'Approved', t: at(DAY0, 6, 32), comment: 'Approved for the incidents of the morning.' }))
  ticket.notes = [{ t: at(DAY0, 6, 32), who: 'Priya Raman, change manager', text: 'Emergency change approved for the apps of the morning. Close it with the cause and the prevention.' }]
  s.release.tickets = [...s.release.tickets, ticket]
  s.release.gate = gate
  s.seen = {}
  s.lastCalls = []
  return lighten(s)
}
