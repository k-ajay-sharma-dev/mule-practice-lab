// Production failures of Salesforce, SAP, EDI and the data platform (go-live part 29): the start state and the names every
// chapter shares.
//
// The start is the solved state of part 24 (everything live in Production). It is built lazily by golive-21.lab.js. On top of
// it the failures of one bad morning are injected with the engine's own functions, and the Brightmart traffic keeps running.
import { advance, appNamed, at, MINUTE } from '../../platform.js'
import { change, OPS } from '../../platform-kit.js'
import { newTicketData } from '../../platform-release.js'
import { inSide, sideView } from '../../platform-sides.js'
import { BASE, setConnectedApp, setFieldAccess } from '../../platform-salesforce.js'
import { removeInbound, testOutbound } from '../../platform-sap.js'
import { asUser } from '../../platform-snowflake.js'
import { lighten } from '../golive-18/base.js'

export const PRD = 'Production'
export const DAY0 = 18
export const CHANGE = 'CHG0041247'

// Salesforce
export const SF_APP = 'loyalty-crm-sys-api'
export const SF_ORG = 'Production'
export const SF_CONNECTED = 'Brightmart Loyalty Sync'
export const SF_PERMSET = 'Loyalty_Sync_Integration'
export const SF_USER = 'mule.loyalty@brightmart.example'
export const SF_KEY_PROP = 'salesforce.keyStore'
export const SF_CERT_OLD = 'brightmart-loyalty-jwt-prd-2027'
export const SF_CERT_NEW = 'brightmart-loyalty-jwt-prd-2028'
export const SF_FIELD = 'Loyalty_Tier__c'
// SAP
export const SAP_APP = 'sap-orders-sys-api'
export const SAP_USER = 'MULE_RFC'
export const SAP_PWD_OLD = 'Rfc-Brightmart-2611'
export const SAP_PWD_NEW = 'Rfc-Brightmart-2612'
export const SAP_PARTNER = 'BRIGHTWEB'
export const SAP_PID = 'MULE_BRIGHTMART'
export const SAP_PID_BAD = 'MULE_BRIGHTMRT'
export const SAP_DEST = 'MULE_BRIGHTMART_DEST'
export const SAP_ORDER = '{"customer":"4712","material":"H-1300","qty":2}'
// EDI
export const B2B_APP = 'b2b-orders-sys-api'
export const BAYSIDE = 'bayside-foods'
export const BAYSIDE_FLOW = 'bayside-foods-850-in'
export const NORTHWIND = 'northwind'
export const NW_AS2_OLD = 'NORTHWIND-AS2'
export const NW_AS2_NEW = 'NORTHWIND-EDI'
export const NW_FLOW = 'nw-850-in'
// Snowflake
export const SNF_APP = 'stock-dw-sys-api'
export const SNF_WH = 'STOCK_PRD_WH'
export const SNF_MON = 'STOCK_MONITOR'
export const SNF_ROLE = 'STOCK_LOADER_PRD'
export const SNF_TABLE = 'BRIGHTMART_DW_PRD.SUPPLY.STOCK_LEVELS'
export const SNF_STAGE = 'BRIGHTMART_DW_PRD.SUPPLY.STOCK_STAGE'
export const SNF_QUOTA_NOW = 3
export const SNF_QUOTA_OK = 60

// the apps the emergency change covers
export const CHANGED = [SF_APP, SAP_APP, B2B_APP, SNF_APP]

// a change of some properties or protected properties of a Production app, the rest stays as it is
export const editApp = (state, name, { props = {}, secrets = {} }) => {
  const a = appNamed(state, name, PRD)
  return change(state, name, { props: { ...a.props, ...props }, secrets: { ...a.secrets, ...secrets } })
}
// a change to the Production side of SAP or Partner Manager: fn works on a state that shows that side
export const onSide = (state, fn) => sideView(fn(sideView(state, PRD)), PRD)
export const onSap = (state, fn) => onSide(state, (v) => fn(v).state)

const saved = (s) => JSON.parse(JSON.stringify(s))
const cut = (list, n) => (Array.isArray(list) ? list.slice(-n) : list)
const each = (obj, fn) => Object.values(obj ?? {}).forEach(fn)

// the next morning: logs, events and calls of the go-live go, configuration and system state stay
function trim(state) {
  const s = saved(state)
  s.seen = {}
  s.lastCalls = []
  s.events = []
  s.links = {}
  s.mail = cut(s.mail, 1)
  for (const a of s.apps) {
    a.logs = []
    delete a.history
  }
  if (s.mailServer) s.mailServer.log = cut(s.mailServer.log, 3)
  each(s.systems?.servers, (x) => (x.log = cut(x.log, 4)))
  each(s.systems?.storage, (x) => (x.log = cut(x.log, 2)))
  each(s.systems?.vaults, (x) => (x.log = cut(x.log, 2)))
  if (s.systems) s.systems.transfers = cut(s.systems.transfers, 2)
  each(s.serviceBus?.namespaces, (x) => (x.requests = cut(x.requests, 2)))
  if (s.snowflake) for (const k of ['queries', 'logins']) s.snowflake[k] = cut(s.snowflake[k], 4)
  each(s.databases?.servers, (x) => (x.errorlog = cut(x.errorlog, 3)))
  each(s.salesforce?.orgs, (o) => {
    o.apiLog = cut(o.apiLog, 3)
    o.loginHistory = cut(o.loginHistory, 3)
  })
  if (s.sap) for (const k of ['gwlog', 'calls', 'requests']) s.sap[k] = cut(s.sap[k], 2)
  for (const side of Object.values(s.sides ?? {})) {
    if (side.sap) for (const k of ['gwlog', 'calls']) side.sap[k] = cut(side.sap[k], 4)
    if (side.b2b) side.b2b.tx = cut(side.b2b.tx, 3)
  }
  if (s.access) s.access.audit = cut(s.access.audit, 2)
  if (s.observability?.splunk) s.observability.splunk.events = []
  if (s.observability) s.observability.traces = []
  for (const k of ['tokenLog', 'audit']) if (s.epic?.[k]) s.epic[k] = cut(s.epic[k], 2)
  for (const k of ['audit', 'tx', 'syslog']) if (s.servicenow?.[k]) s.servicenow[k] = cut(s.servicenow[k], 2)
  if (s.b2b) s.b2b.tx = cut(s.b2b.tx, 2)
  if (s.aws) s.aws.trail = cut(s.aws.trail, 2)
  if (s.hl7) s.hl7.log = cut(s.hl7.log, 2)
  if (s.workday) s.workday.log = cut(s.workday.log, 2)
  if (s.msgraph) s.msgraph.log = cut(s.msgraph.log, 2)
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

// Bayside orders by the dozen: the list of codes of the partner was extended, the unit mapping of the flow was not
const DZ_ORDERS = [
  [
    { qty: 6, uom: 'DZ', price: '21.60', part: 'BF-730', item: 'H-430', desc: 'Oat bars box of 12' },
    { qty: 24, uom: 'EA', price: '1.85', part: 'BF-501', item: 'H-400', desc: 'Oat biscuits 200 g' },
  ],
  [{ qty: 3, uom: 'DZ', price: '14.40', part: 'BF-731', item: 'H-431', desc: 'Granola pots 6 x 40 g' }],
]
const NW_TEST = { po: 'NW-52010', vendor: 'NW-VENDOR-77', lines: [{ qty: 20, uom: 'EA', price: '12.50', part: 'NW-1001', item: 'H-100', desc: 'Brightmart mug 350 ml' }] }

const reports = (t0) => [
  { t: at(DAY0, 5, 20), source: 'Brightmart security', subject: 'Salesforce: certificate of the integrations renewed', body: 'Hello,\n\nthe certificates of the connected apps of the integrations were renewed at 05:05 today, as every year. For Brightmart Loyalty Sync the new certificate is brightmart-loyalty-jwt-prd-2028 and its keystore file is brightmart-loyalty-jwt-prd-2028.jks. The old certificate stays in the org list for now.\nAt 05:15 the quarterly access review also trimmed the permission sets of the integration users to the access we found no need for.\n\nBrightmart security team' },
  { t: at(DAY0, 4, 40), source: 'SAP Basis', subject: 'HRP: password of MULE_RFC and the transport of the night', body: 'Hello,\n\nthe password of the system user MULE_RFC is rotated every quarter: the new password is Rfc-Brightmart-2612 (it was in the ticket for the vault). Tonight transport HRPK900412 with the partner profiles went in as well.\n\nSAP Basis' },
  { t: at(DAY0, 6, 0), source: 'Finance', subject: 'Cost review of the cloud tools: Snowflake', body: 'Hello,\n\nfollowing the cost review of this week, the credit quota of the resource monitor of the stock warehouse was set to the 3 credits that the test months used. The data governance team also removed rights from the loader roles that they could not explain.\n\nBrightmart finance' },
  { t: t0 - 22 * MINUTE, source: 'Loyalty team', subject: 'Loyalty members are not updated in Salesforce', body: 'Since about 05:05 the accounts of the loyalty members in Salesforce show their old data: Gull Rock Coffee, Breakwater Books and Lighthouse Deli were last changed before 05:00, and a tier change of this morning is not there. The alert of loyalty-crm-sys-api is on. Please look at it.\nSofia, Loyalty team' },
  { t: t0 - 19 * MINUTE, source: 'Webshop operations', subject: 'Web orders do not appear in SAP', body: 'The orders that the web shop sends since this morning do not show up in SAP: no sales order in VA03 for them. The order desk waits for the pick lists. We do not know how many are missing.\nDaniel, Webshop operations' },
  { t: t0 - 15 * MINUTE, source: 'Finance', subject: 'No invoices from SAP since 05:15', body: 'The invoice IDocs that SAP creates should reach our ledger within a minute. Since about 05:15 none has come. Billing in SAP says the invoices are created.\nElena, Finance' },
  { t: t0 - 12 * MINUTE, source: 'Bayside Foods', subject: 'Our orders were accepted but nothing is delivered', body: 'Hello Brightmart, our EDI shows a 997 with A for the purchase orders BF-10811 and BF-10812, but your order desk has no order for them and your system never sent an 855. Can you check?\nBayside Foods EDI team' },
  { t: t0 - 9 * MINUTE, source: 'Northwind Supplies', subject: 'Our new EDI provider gets HTTP 403', body: 'Hello Brightmart, since last night our purchase orders go out through a new EDI provider with the AS2 ID NORTHWIND-EDI. Your server answers every message with HTTP 403 and we get no MDN. We told your team about the change last week. Northwind EDI team' },
  { t: t0 - 6 * MINUTE, source: 'Supply planning', subject: 'The stock in the data warehouse is stale', body: 'The stock levels in Snowflake have not changed since about 05:45 and the dashboard of supply planning shows yesterday evening. The load runs every 15 minutes, so we expect a new snapshot every quarter of an hour.\nHelena, Supply planning' },
]

// the morning, built from the solved state of part 24
export function inject(prd) {
  let s = trim(prd)
  s.env = PRD
  s.clock = at(DAY0, 4, 30)
  // SAP Basis: the password of MULE_RFC is rotated, and the transport of the night drops the inbound profile ORDERS of BRIGHTWEB
  s = onSide(s, (v) => {
    v.sap.users[SAP_USER].password = SAP_PWD_NEW
    return removeInbound(v, SAP_PARTNER, 'ORDERS').state
  })
  s = advance(s, 35 * MINUTE)
  // 05:05 the certificate of the connected app is renewed in the org: the app still holds the old keystore
  const org = s.salesforce.orgs[SF_ORG]
  org.certificates = [...org.certificates, { name: SF_CERT_NEW, expires: Date.UTC(2028, 10, 30) - BASE }]
  s = setConnectedApp(s, SF_ORG, SF_CONNECTED, { certificate: SF_CERT_NEW })
  // the sessions of the apps end with the renewal: the next run of the sync has to log in again
  s.salesforce.orgs[SF_ORG].sessions = {}
  s = advance(s, 5 * MINUTE)
  // 05:10 a tidy up of the program ID property (a typo) in the SAP orders app, the invoices of SAP wait for the old one
  s = ungated(s, (x) => editApp(x, SAP_APP, { props: { 'sap.programId': SAP_PID_BAD } }))
  s.traffic = [{ app: SAP_APP, env: PRD, method: 'POST', path: '/orders', body: SAP_ORDER, client: 'Brightmart Web Shop', perMinute: 1 }]
  s = advance(s, 5 * MINUTE)
  // 05:15 the access review: the permission set of the loyalty sync keeps only read on the tier
  s = setFieldAccess(s, SF_ORG, 'permset', SF_PERMSET, 'Account', SF_FIELD, 'read')
  // 05:15 invoices of SAP for the web partner: the first wait in SM58 for the program ID
  s = onSap(s, (v) => testOutbound(v, SAP_PARTNER, 'INVOIC'))
  s = advance(s, 10 * MINUTE)
  s = onSap(s, (v) => testOutbound(v, SAP_PARTNER, 'INVOIC'))
  // 05:25 Bayside Foods sends dozens: the code list has DZ, the unit mapping has not
  s = inSideState(s, (st) => {
    const b = st.b2b
    b.codes = { ...b.codes, [`${BAYSIDE}|850|PO103`]: ['EA', 'CA', 'PK', 'DZ'] }
    b.feeds = [...(b.feeds ?? []), { partner: BAYSIDE, prefix: 'BF-', first: 10810, every: 20, at: st.clock + 1 * MINUTE, n: 0, orders: DZ_ORDERS }]
    // 05:25 Northwind moves to a new AS2 ID: a prospect of its own, whose test 850 comes in twice
    b.prospects = { ...b.prospects, [NORTHWIND]: { id: NORTHWIND, name: 'Northwind Supplies', isaQual: '01', isaId: '123456789', gsId: 'NORTHWIND', as2Id: NW_AS2_NEW, signCert: 'northwind-sign-2026', test: NW_TEST } }
    b.pending = [...(b.pending ?? []), { kind: 'test', at: st.clock + 8 * MINUTE, prospect: NORTHWIND }]
  })
  s = advance(s, 12 * MINUTE)
  s = inSideState(s, (st) => {
    st.b2b.pending = [...st.b2b.pending, { kind: 'test', at: st.clock + 20 * MINUTE, prospect: NORTHWIND }]
  })
  // 05:45 the cost review: the quota of the stock monitor is cut; 05:50 data governance revokes the INSERT of the loader role
  s = snowflakeEdit(s, (y, now) => {
    asUser(y, `CREATE RESOURCE MONITOR ${SNF_MON} WITH CREDIT_QUOTA = ${SNF_QUOTA_OK} FREQUENCY = MONTHLY TRIGGERS ON 80 PERCENT DO NOTIFY ON 100 PERCENT DO SUSPEND`, at(DAY0 - 12, 9), { user: 'BRIGHTMART_ADMIN', role: 'ACCOUNTADMIN' })
    asUser(y, `ALTER WAREHOUSE ${SNF_WH} SET RESOURCE_MONITOR = ${SNF_MON}`, at(DAY0 - 12, 9), { user: 'BRIGHTMART_ADMIN', role: 'ACCOUNTADMIN' })
        asUser(y, `REVOKE INSERT ON TABLE ${SNF_TABLE} FROM ROLE ${SNF_ROLE}`, now, { user: 'PRIYA_DATA', role: 'SECURITYADMIN' })
  })
  s = advance(s, 20 * MINUTE)
  s = snowflakeEdit(s, (y, now) => {
    asUser(y, `ALTER RESOURCE MONITOR ${SNF_MON} SET CREDIT_QUOTA = ${SNF_QUOTA_NOW}`, now, { user: 'BRIGHTMART_ADMIN', role: 'ACCOUNTADMIN' })
    y.monitors[SNF_MON].used = 3.04
  })
  s = advance(s, 40 * MINUTE)
  // the reports and the emergency change of the lead
  const first = new Set()
  s.mail = s.mail.filter((m) => !/^High: /.test(m.subject) || (!first.has(m.subject) && first.add(m.subject)))
  s.mail = [...s.mail, ...reports(s.clock).map((m) => ({ to: OPS, ...m }))]
  const ticket = newTicketData(41247, {
    type: 'Emergency',
    short: 'Production incidents of the integrations with Salesforce, SAP, EDI and Snowflake',
    risk: 'Moderate',
    impl: 'Fix each cause with the smallest change, one app or system at a time, and prove it.',
    test: 'Each flow works again and its alert clears.',
    backout: 'Put the earlier value back.',
    start: at(DAY0, 5, 50),
    end: at(DAY0 + 2, 23, 0),
    rollbackMinutes: 30,
    cis: CHANGED,
    state: 'Implement',
    opened: at(DAY0, 6, 40),
  })
  ticket.approvals = ticket.approvals.map((a) => ({ ...a, state: 'Approved', t: at(DAY0, 6, 42), comment: 'Approved for the incidents of the morning.' }))
  ticket.notes = [{ t: at(DAY0, 6, 42), who: 'Priya Raman, change manager', text: 'Emergency change approved for the integration apps of the morning. Close it with the cause and the prevention.' }]
  s.release.tickets = [...s.release.tickets, ticket]
  s.seen = {}
  s.lastCalls = []
  return light(s)
}

// the code that changes the Production side of a system, with that side swapped in
function inSideState(s, fn) {
  const out = saved(s)
  inSide(out, PRD, () => fn(out))
  return out
}
// the Snowflake system as an admin and the engine would change it
function snowflakeEdit(s, fn) {
  const out = saved(s)
  fn(out.snowflake, out.clock)
  return out
}

// the state is saved with the lab: logs and histories keep their newest lines only, the ones of the incidents more
export function light(state) {
  const s = state
  const keep = { queries: cut(s.snowflake?.queries, 14), copies: cut(s.snowflake?.copies, 8) }
  const apps = Object.fromEntries(s.apps.filter((a) => a.env === PRD && CHANGED.includes(a.name)).map((a) => [a.name, cut(a.logs, 24)]))
  const orgs = Object.fromEntries(Object.entries(s.salesforce?.orgs ?? {}).map(([k, o]) => [k, { login: cut(o.loginHistory, 14), api: cut(o.apiLog, 10) }]))
  lighten(s, 2)
  s.events = cut(s.events, 120)
  // storage accounts and mailboxes are not part of this lab: they keep their newest lines and messages
  each(s.systems?.storage, (x) => (x.log = cut(x.log, 4)))
  each(s.mailServer?.accounts, (acc) => each(acc.folders, (f) => void (Array.isArray(f) && f.splice(0, Math.max(0, f.length - 3)))))
  for (const side of Object.values(s.sides ?? {})) {
    if (side.sap) {
      side.sap.idocs = cut(side.sap.idocs, 24)
      side.sap.calls = cut(side.sap.calls, 8)
      side.sap.orders = Object.fromEntries(Object.entries(side.sap.orders ?? {}).slice(-12))
    }
    if (side.b2b) side.b2b.tx = cut(side.b2b.tx, 20)
  }
  if (s.snowflake) Object.assign(s.snowflake, keep)
  for (const a of s.apps) if (a.env === PRD && apps[a.name]) a.logs = apps[a.name]
  for (const [k, o] of Object.entries(s.salesforce?.orgs ?? {})) Object.assign(o, { loginHistory: orgs[k].login, apiLog: orgs[k].api })
  return s
}
