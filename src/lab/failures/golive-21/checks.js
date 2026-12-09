// What the steps of the Production failures lab of Salesforce, SAP, EDI and Snowflake read from the state.
import { appNamed, at } from '../../platform.js'
import { ticketOf } from '../../platform-release.js'
import { accessOf, timeOf, userOf } from '../../platform-salesforce.js'
import { blockerOf, rolesOf, unloadedFiles } from '../../platform-snowflake.js'
import {
  B2B_APP, BAYSIDE, BAYSIDE_FLOW, CHANGE, CHANGED, DAY0, NORTHWIND, NW_AS2_NEW, PRD, SAP_APP, SAP_DEST, SAP_PARTNER, SAP_PID, SAP_PWD_NEW, SAP_USER, SF_APP, SF_CERT_NEW, SF_FIELD, SF_KEY_PROP, SF_ORG, SF_USER, SNF_APP, SNF_MON,
  SNF_ROLE, SNF_STAGE, SNF_TABLE, SNF_WH,
} from './base.js'

export const prd = (s, name) => appNamed(s, name, PRD)
export const running = (s, name) => prd(s, name)?.status === 'Running'
export const propOf = (s, name, key) => ({ ...prd(s, name)?.props, ...prd(s, name)?.secrets })[key]
export const updated = (s, name) => prd(s, name)?.updated ?? Infinity
export const seen = (s, key) => Boolean(s.seen?.[key])
export const lastRun = (s, name, flow) => prd(s, name)?.schedules?.find((x) => x.flow === flow)?.last
// the Production side of SAP and Partner Manager
const sap = (s) => s.sides?.Production?.sap
const b2b = (s) => s.sides?.Production?.b2b

// ---------- 1. Salesforce: the certificate, then the field permission ----------
const org = (s) => s.salesforce?.orgs?.[SF_ORG]
export const keystoreFixed = (s) => running(s, SF_APP) && String(propOf(s, SF_APP, SF_KEY_PROP) ?? '').includes(SF_CERT_NEW)
const RENEWED = at(DAY0, 5, 5)
// a Success of the app after the renewal of 05:05: a later edit of the app moves its `updated`, which must not undo the step
export const jwtLogin = (s) => (org(s)?.loginHistory ?? []).some((l) => l.application === 'Brightmart Loyalty Sync' && l.status === 'Success' && l.t >= RENEWED)
// the user can write the field: through the permission set (the usual fix), or through another set or its profile
export const tierWritable = (s) => {
  const o = org(s)
  const u = userOf(o, SF_USER)
  return Boolean(o && u) && accessOf(o, u, 'Account', SF_FIELD) === 'edit'
}
export const syncProved = (s) => {
  const last = lastRun(s, SF_APP, 'loyalty-customer-sync')
  return keystoreFixed(s) && tierWritable(s) && Boolean(last?.ok) && last.t >= RENEWED
}
export const membersFresh = (s) => (org(s)?.records?.Account ?? []).filter((a) => /^HC-3000/.test(a.Brightmart_Customer_Id__c ?? '')).every((a) => timeOf(a.LastModifiedDate) >= RENEWED)

// ---------- 2. SAP orders: the RFC user, then the partner profile ----------
export const rfcUnlocked = (s) => sap(s)?.users?.[SAP_USER]?.locked === false
export const rfcPasswordFixed = (s) => running(s, SAP_APP) && propOf(s, SAP_APP, 'sap.password') === SAP_PWD_NEW
export const rfcFixed = (s) => rfcUnlocked(s) && rfcPasswordFixed(s)
// an answer of the orders API after `since`
// an answer of the orders API; a later edit of the app (the program ID, step 30) must not undo the step, so `since` is optional
export const answered = (s, status, since = 0) => (s.events ?? []).some((e) => e.k === 'in' && e.app === SAP_APP && e.env === PRD && e.s === status && e.t > since)
export const profileFixed = (s) => (sap(s)?.partners ?? []).find((p) => p.prn === SAP_PARTNER)?.inbound.some((r) => r.mestyp === 'ORDERS') ?? false
const webOrders = (s) => (sap(s)?.idocs ?? []).filter((d) => d.dir === 'in' && d.mestyp === 'ORDERS' && d.sndprn === SAP_PARTNER)
export const stuckOrders = (s) => webOrders(s).filter((d) => d.status !== '53')
// orders that posted at once (53 and never in 56) are the proof of the profile; they exist only after the fixes
export const ordersProved = (s) => rfcFixed(s) && profileFixed(s) && webOrders(s).filter((d) => d.status === '53' && !d.hist?.some((h) => h.c === '56')).length >= 3 && stuckOrders(s).length === 0
export const refusedBy56 = (s) => webOrders(s).some((d) => d.status === '56' || d.hist?.some((h) => h.c === '56'))

// ---------- 3. SAP invoices: the program ID ----------
export const pidFixed = (s) => running(s, SAP_APP) && String(propOf(s, SAP_APP, 'sap.programId') ?? '').trim() === SAP_PID
export const luwsWaiting = (s) => (sap(s)?.trfc ?? []).filter((e) => e.dest === SAP_DEST)
// the queue is empty and the invoices were read; if the learner deleted the LUWs in SM58 the registered listener is the proof
export const invoicesProved = (s) => pidFixed(s) && luwsWaiting(s).length === 0 && ((prd(s, SAP_APP)?.store?.invoices ?? []).length >= 2 || sap(s)?.programs?.[SAP_PID]?.app === SAP_APP)

// ---------- 4. EDI: the unit of Bayside ----------
const bayFlow = (s) => b2b(s)?.flows?.[BAYSIDE_FLOW]
export const unitMapped = (s) => bayFlow(s)?.unitMap?.DZ === 'DOZEN'
const baysideIn = (s) => (b2b(s)?.tx ?? []).filter((t) => t.dir === 'in' && t.partner === BAYSIDE && t.type === '850')
export const baysideFailedRefs = (s) => [...new Set(baysideIn(s).filter((t) => t.status === 'Failed').map((t) => t.ref))]
// an order is created when the app holds it, or when a later 850 of the same PO is not Failed (the store of the app keeps only the newest 40)
const orderMade = (s, r) => Boolean(prd(s, B2B_APP)?.store?.orders?.[r]) || baysideIn(s).some((t) => t.ref === r && t.status !== 'Failed')
export const baysideProved = (s) => unitMapped(s) && baysideFailedRefs(s).every((r) => orderMade(s, r)) && (Object.keys(prd(s, B2B_APP)?.store?.orders ?? {}).some((r) => /^BF-108/.test(r)) || baysideIn(s).some((t) => /^BF-108/.test(t.ref) && t.status !== 'Failed'))

// ---------- 5. EDI: the AS2 ID of Northwind ----------
export const as2Fixed = (s) => b2b(s)?.partners?.[NORTHWIND]?.as2?.as2Id === NW_AS2_NEW
export const northwindProved = (s) => as2Fixed(s) && (b2b(s)?.tx ?? []).some((t) => t.dir === 'in' && t.partner === NORTHWIND && t.ref === 'NW-52010' && t.status !== 'Failed')

// ---------- 6. Snowflake: the right to insert, then the credit quota ----------
const snf = (s) => s.snowflake
// the loader role can insert: its own grant, or one of a role it inherits, or ALL on the table
export const insertGranted = (s) => snf(s)?.roles?.[SNF_ROLE] && [...rolesOf(snf(s), SNF_ROLE)].some((r) => (snf(s).roles[r]?.grants ?? []).some((g) => ['INSERT', 'ALL', 'OWNERSHIP'].includes(g.priv) && g.kind === 'TABLE' && g.name === SNF_TABLE))
export const quotaFixed = (s) => {
  const m = snf(s)?.monitors?.[SNF_MON]
  return Boolean(m) && m.quota >= 48 && m.quota <= 200 && !blockerOf(snf(s), SNF_WH)
}
export const stageClean = (s) => unloadedFiles(snf(s), SNF_TABLE, SNF_STAGE).length === 0
export const stockProved = (s) => insertGranted(s) && quotaFixed(s) && stageClean(s) && Boolean(lastRun(s, SNF_APP, 'stock-snapshot-flow')?.ok)

// ---------- the closing ----------
export const ticket = (s) => ticketOf(s, CHANGE)
export const closed = (s) => ticket(s)?.state === 'Closed' && Boolean(ticket(s).closeCode) && String(ticket(s).closeNotes ?? '').trim().length >= 60
export const alertsClear = (s) => CHANGED.every((n) => (s.monAlerts ?? []).filter((a) => a.env === PRD && a.name_ === n).every((a) => a.state !== 'Alerting'))
