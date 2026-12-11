// What the steps of the failures lab of go-live part 30 read from the state, and its Studio task.
import { appNamed, at, MINUTE } from '../../platform.js'
import { canField, groupId, rowsOf as snRows, ruleFor, userOf, WIDE_ROLES } from '../../platform-servicenow.js'
import { keyOn, regOf, rowsOf as dvRows } from '../../platform-msgraph.js'
import { addressOf } from '../../platform-shopify.js'
import { allowed, arnBucket } from '../../platform-aws.js'
import { ticketOf } from '../../platform-release.js'
import { chk } from '../../studio-project/kit.js'
import { apiFlow, apiHead, studioPart } from '../golive-studio/gl-task-kit.js'
import {
  AWS, AWS_BUCKET, AWS_USER, CHANGE, DAY, DAY0, DYN, DYN_BAD_KEY, DYN_KEY, EPIC, EPIC_KID, EPIC_OBS, HL7, HL7_IFACE, PRD, SHB, SHO, SHP_APP, SHP_PATH, SN, SN_RULE, SN_USER, WD, WD_CONTACT, WD_GROUP, WD_ISU, WD_TOUCHED,
} from './base.js'

export const prd = (s, name) => appNamed(s, name, PRD)
export const running = (s, name) => prd(s, name)?.status === 'Running'
export const propOf = (s, name, key) => ({ ...prd(s, name)?.props, ...prd(s, name)?.secrets })[key]
export const updated = (s, name) => prd(s, name)?.updated ?? Infinity
export const seen = (s, key) => Boolean(s.seen?.[key])
const P = (s, key) => s.sides?.[PRD]?.[key]
const MORNING = at(DAY0, 8, 30)
// the calls of the traffic after `since`, as the gateway counted them
const calls = (s, name, since) => (s.events ?? []).filter((e) => e.k === 'in' && e.app === name && e.env === PRD && e.t > since)
const answeredOk = (s, name, since, lo = 200, hi = 300) => calls(s, name, since).some((e) => e.s >= lo && e.s < hi)
const answeredBad = (s, name, since) => calls(s, name, since).some((e) => e.s >= 400)
const lastRun = (s, name) => prd(s, name)?.schedules?.[0]?.last

// ---------- Workday ----------
const isu = (s) => P(s, 'workday')?.isus?.[WD_ISU]
export const passwordReset = (s) => Boolean(isu(s)) && isu(s).set >= MORNING && !isu(s).requireNew
export const exempt = (s) => (P(s, 'workday')?.rules?.exempt ?? []).includes(WD_ISU)
export const secretStored = (s) => running(s, WD) && passwordReset(s) && propOf(s, WD, 'workday.password') === isu(s).password && !prd(s, WD).props['workday.password']
export const signedOn = (s) => secretStored(s) && (P(s, 'workday').signons ?? []).some((x) => x.user === WD_ISU && x.ok && x.t >= updated(s, WD))
export const pendingLeft = (s) => (P(s, 'workday')?.pending ?? []).length
export const contactActive = (s) => (P(s, 'workday')?.groups?.[WD_GROUP]?.domains?.[WD_CONTACT] ?? []).includes('Get') && pendingLeft(s) === 0
export const activatedAt = (s) => (P(s, 'workday')?.activations ?? []).at(-1)?.t ?? Infinity
export const touched = (s) => contactActive(s) && WD_TOUCHED.every((id) => (P(s, 'workday').workers[id]?.upd ?? 0) >= activatedAt(s) && Boolean(P(s, 'workday').workers[id]?.email))
export const rejectedGone = (s) => touched(s) && lastRun(s, WD)?.ok === true && lastRun(s, WD).t >= Math.max(...WD_TOUCHED.map((id) => P(s, 'workday').workers[id].upd))

// ---------- ServiceNow ----------
const sn = (s) => P(s, 'servicenow')
const svc = (s) => userOf(sn(s), SN_USER)
export const mine = (s) => snRows(sn(s), 'incident').filter((r) => r.sys_created_by === SN_USER)
export const aclFixed = (s) => Boolean(svc(s)) && canField(sn(s), svc(s), 'incident', 'assignment_group', 'create') && canField(sn(s), svc(s), 'incident', 'assignment_group', 'write') && !svc(s).roles.some((r) => WIDE_ROLES.includes(r))
const wantGroup = (s, r) => groupId(sn(s), String(r.correlation_id).startsWith('NET-') ? 'Network' : 'Warehouse Systems')
export const unrouted = (s) => mine(s).filter((r) => r.assignment_group !== wantGroup(s, r))
export const routed = (s) => aclFixed(s) && mine(s).length >= 3 && unrouted(s).length === 0
const allRule = (s) => sn(s)?.rateRules?.find((r) => r.sys_id === SN_RULE)
export const ruleOf = (s) => (svc(s) ? ruleFor(sn(s), svc(s)) : null)
export const rateFixed = (s) => Boolean(ruleOf(s)) && ruleOf(s).type === 'User' && Number(ruleOf(s).limit) >= 100 && Boolean(allRule(s)?.active) && Number(allRule(s).limit) <= 100
export const alertsFlow = (s) => rateFixed(s) && running(s, SN) && answeredOk(s, SN, s.clock - 3 * MINUTE) && !answeredBad(s, SN, s.clock - 3 * MINUTE)
export const SN_TEST = 'WMS-DUB1:dock_door_7'
export const alertProved = (s) => routed(s) && rateFixed(s) && mine(s).some((r) => r.correlation_id === SN_TEST && r.assignment_group === wantGroup(s, r))
// ---------- Dynamics ----------
export const dynRegId = (s) => prd(s, DYN)?.props?.['azure.clientId']
const reg = (s) => regOf(s.msgraph, dynRegId(s))
export const freshSecrets = (s) => (reg(s)?.secrets ?? []).filter((x) => x.end > s.clock + 30 * DAY && x.start >= MORNING)
export const secretFixed = (s) => running(s, DYN) && !prd(s, DYN).props['azure.clientSecret'] && freshSecrets(s).some((x) => x.value === propOf(s, DYN, 'azure.clientSecret'))
export const tokenOk = (s) => secretFixed(s) && Number(prd(s, DYN).store?.tokDv?.exp) > s.clock
export const expiredGone = (s) => tokenOk(s) && (reg(s)?.secrets ?? []).every((x) => x.end > s.clock)
export const expiryAlert = (s) => (reg(s)?.notify?.days ?? 0) >= 30 && /@brightmart\.example/i.test(reg(s)?.notify?.to ?? '')
const key = (s) => keyOn(s.msgraph, 'account', ['accountnumber'])
export const keyFixed = (s) => key(s)?.status === 'Active' && !keyOn(s.msgraph, 'account', ['name'])
const upserts = (s) => (prd(s, DYN)?.logs ?? []).filter((l) => /upserted/.test(l.text) && l.t > updated(s, DYN))
export const customersFlow = (s) => keyFixed(s) && tokenOk(s) && upserts(s).length > 0 && dvRows(s.msgraph, 'account').some((r) => r.accountnumber === 'C-7')
export { DYN_KEY, DYN_BAD_KEY }

// ---------- Shopify ----------
const shop = (s) => P(s, 'shopify')
export const shopApp = (s) => (shop(s)?.apps ?? []).find((a) => a.name === SHP_APP)
export const sub = (s) =>
  (shop(s)?.webhooks ?? []).find((w) => {
    const to = addressOf(w.address)
    return w.app === shopApp(s)?.id && w.topic === 'orders/create' && to?.app === SHB && to.env === PRD && !to.internal && `/api${to.path}` === SHP_PATH
  })
export const subscribed = (s) => running(s, SHB) && Boolean(sub(s))
export const secretsOk = (s) => subscribed(s) && propOf(s, SHB, 'shopify.apiSecret') === shopApp(s)?.secret && propOf(s, SHB, 'shopify.accessToken') === shopApp(s)?.token && !prd(s, SHB).props['shopify.apiSecret'] && !prd(s, SHB).props['shopify.accessToken']
export const newOrders = (s) => (shop(s)?.orders ?? []).filter((o) => !o.test && o.t > Math.max(updated(s, SHB), sub(s)?.created ?? Infinity) + MINUTE && o.t < s.clock - 2 * MINUTE)
export const ordersArrive = (s) => secretsOk(s) && newOrders(s).length >= 1 && newOrders(s).every((o) => (prd(s, SHO)?.store?.orders ?? []).some((x) => x.order === o.name))

// ---------- Epic ----------
const epicReg = (s) => (s.epic?.apps ?? []).find((a) => a.prodId === prd(s, EPIC)?.props?.['epic.clientId'])
export const kidFixed = (s) => running(s, EPIC) && propOf(s, EPIC, 'epic.jwt.kid') === EPIC_KID
export const scopeBack = (s) => (epicReg(s)?.scopes ?? []).includes(EPIC_OBS) && !(epicReg(s)?.scopes ?? []).includes('system/*.read')
export const tokens = (s) => (s.epic?.tokenLog ?? []).filter((t) => t.c === prd(s, EPIC)?.props?.['epic.clientId'])
export const syncWorks = (s) => kidFixed(s) && scopeBack(s) && tokens(s).some((t) => t.st === 200 && t.kid === EPIC_KID && t.t >= updated(s, EPIC)) && lastRun(s, EPIC)?.ok === true && lastRun(s, EPIC).t >= updated(s, EPIC) && Object.keys(prd(s, EPIC).store?.patients ?? {}).length >= 3
export const scopeError = (s) => tokens(s).some((t) => t.err === 'invalid_scope')

// ---------- HL7 ----------
const lis = (s) => s.hl7?.lis
export const ackOnReceipt = (s) => running(s, HL7) && String(prd(s, HL7).props['hl7.ackMode'] ?? '').trim().toUpperCase() === 'ON_RECEIPT'
const copies = (s, from = 0) => (lis(s)?.encounters ?? []).filter((e, i, all) => e.t >= from && all.slice(0, i).some((o) => o.visit === e.visit && o.mrn === e.mrn))
export const WINDOW2 = at(DAY0, 10, 20)
export const windowEnd = at(DAY0, 10, 55)
const inWindow = (s, w) => (s.hl7?.log ?? []).filter((e) => e.leg === HL7_IFACE && e.t >= w.from && e.t < w.to)
// the second slow window of the LIS passed after the fix: its messages had their ACK at once and opened no visit twice
// the first slow window that starts after the fix (10:20, or 12:20 for a fix that came later) passed with every ACK in time and no visit opened twice
export const noMoreCopies = (s) => {
  if (!ackOnReceipt(s)) return false
  const fix = updated(s, HL7)
  const w = (s.hl7?.lis?.slow ?? []).find((x) => x.from >= WINDOW2 && x.from >= fix)
  if (!w || s.clock < w.to + 5 * MINUTE) return false
  const seenIn = inWindow(s, w)
  return copies(s, w.from).length === 0 && seenIn.length >= 3 && !seenIn.some((e) => e.status === 'timeout')
}

// ---------- AWS ----------
const aws = (s) => s.aws
export const policyFixed = (s) => Boolean(aws(s)?.users?.[AWS_USER]) && allowed(aws(s), `user:${AWS_USER}`, 's3:PutObject', arnBucket(AWS_BUCKET, 'pod/2026/11/26/SL-51022.json')) && !allowed(aws(s), `user:${AWS_USER}`, 's3:PutObject', arnBucket(AWS_BUCKET, 'archive/other.json')) && !allowed(aws(s), `user:${AWS_USER}`, 's3:DeleteObject', arnBucket(AWS_BUCKET, 'pod/2026/11/26/SL-51022.json'))
export const podsArchived = (s) => policyFixed(s) && running(s, AWS) && answeredOk(s, AWS, s.clock - 6 * MINUTE, 200, 300) && !answeredBad(s, AWS, s.clock - 3 * MINUTE) && Object.entries(aws(s).buckets?.[AWS_BUCKET]?.objects ?? {}).some(([k, o]) => k.startsWith('pod/') && o.t >= MORNING)

// ---------- the closing ----------
export const ticket = (s) => ticketOf(s, CHANGE)
export const closed = (s) => ticket(s)?.state === 'Closed' && Boolean(ticket(s).closeCode) && String(ticket(s).closeNotes ?? '').trim().length >= 60
export const alertsClear = (s) => [WD, SN, DYN, SHB, EPIC, HL7, AWS].every((n) => (s.monAlerts ?? []).filter((a) => a.env === PRD && a.name_ === n).every((a) => a.state !== 'Alerting'))

// ---------- Studio: the kid of epic-patients-sys-api ----------
const F_EPIC = apiFlow({ name: EPIC }, 'get', '/patients/{mrn}')
const epicMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

  <http:request-config name="Epic_Token_Config">
    <http:request-connection url="\${epic.tokenUrl}"/>
  </http:request-config>

  <flow name="${F_EPIC}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Patient requested']"/>
    <ee:transform doc:name="Build JWT header">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ alg: p('epic.jwt.alg'), kid: ${fixed ? "p('epic.jwt.kid')" : '"brightmart-sync-2026-10"'}, typ: "JWT" }]]></ee:set-payload></ee:message>
    </ee:transform>
    <http:request config-ref="Epic_Token_Config" method="POST" path="/"/>
    <set-variable variableName="httpStatus" value="200"/>
  </flow>`
const epicConfig = (kid) => `http:\n  port: "8081"\nepic:\n  tokenUrl: https://fhirprd.bayview.example/interconnect-fhir-oauth/oauth2/token\n  jwt:\n    alg: RS384\n    kid: "${kid}"\n`
const epicTask = {
  app: EPIC,
  after: 'Read the reports of the morning',
  create: { raml: `#%RAML 1.0\ntitle: ${EPIC}\nversion: v1\n/patients/{mrn}:\n  get:\n    responses:\n      200:\n        body:\n          application/json:\n            example: '{ "mrn": "203711" }'\n` },
  title: `${EPIC} in Studio: the kid of the release of 06:00`,
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: the project holds the release of 06:00. Commit when every line is ticked.',
  brief: `The release of 06:00 of ${EPIC} went out from a project that still names the signing key of last month. The key store of Production holds the key ${EPIC_KID}, whose public key Bayview Health registered. Epic looks the key up by the kid in the header of the signed token, so a stale kid is refused.

The project is the source of the properties that the next deploy sends to Runtime Manager. Find where the kid is set, in the flow and in config.yaml, and change it so that the flow reads the property epic.jwt.kid and the property has the kid of this month.

How to work: open the flow ${F_EPIC}, select the Transform Message that builds the JWT header and read the kid in the Configuration XML tab. Then open config.yaml from the Package Explorer. Commit when every line is ticked (Team, Commit and Push).`,
  main: (p) => epicMain(p, false),
  fixedMain: (p) => epicMain(p, true),
  files: { 'src/main/resources/config.yaml': epicConfig('brightmart-sync-2026-10') },
  fixedFiles: { 'src/main/resources/config.yaml': epicConfig(EPIC_KID) },
  checks: [
    chk('The flow', 'The kid of the header is the property epic.jwt.kid', { flow: F_EPIC, has: "kid\"?\\s*:\\s*(?:Mule::)?p\\(\\s*'epic\\.jwt\\.kid'\\s*\\)" }),
    chk('The flow', 'No kid is typed in the flow', { flow: F_EPIC, not: 'kid"?\\s*:\\s*"' }),
    chk('The property', 'config.yaml names the kid of this month', { in: 'config.yaml', has: 'kid:\\s*"?brightmart-sync-2026-11"?' }),
    chk('The property', 'The kid of last month is not left in a file', { not: 'brightmart-sync-2026-10' }),
    chk('Keep what works', 'The flow still posts to the token endpoint', { flow: F_EPIC, has: '<http:request[^>]*method="POST"' }),
  ],
}

export const STUDIO = studioPart([epicTask])
export { AWS, SHO }
