// What the steps of the platform failures lab read from the state, and its Studio task.
import { appNamed, at, MINUTE, queryLogs } from '../../platform.js'
import { accessOf, can, grantsTo, isOrgAdmin, leastScopes, pipelineMissing } from '../../platform-access.js'
import { inCidr, resolve, spaceOf, staticIpsOf } from '../../platform-network.js'
import { ticketOf } from '../../platform-release.js'
import { chk } from '../../studio-project/kit.js'
import { apiFlow, apiHead, studioPart } from '../golive-studio/gl-task-kit.js'
import { CAT_FLOW, CARR_FLOW, PO_FLOW, pagedOk } from './pkgs.js'
import {
  BAYLINE, CARR, CAT, CHANGE, CHECK_CID, CICD, DAY0, ERP_HOST, INES, NW_IP, NW_OTHER, ORD, PARTNER, PARTNER_CLIENT, PAY, PO, PRD, SHIP, SHIP_GOOD_JAR, SPACE, SUPPLIER, SUPPLIER_CLIENT, TRUST_NEW, TRUST_PASSWORD_NEW, WEB,
} from './base.js'

export const prd = (s, name) => appNamed(s, name, PRD)
export const running = (s, name) => prd(s, name)?.status === 'Running'
export const propOf = (s, name, key) => ({ ...prd(s, name)?.props, ...prd(s, name)?.secrets })[key]
export const updated = (s, name) => prd(s, name)?.updated ?? Infinity
export const seen = (s, key) => Boolean(s.seen?.[key])
const ok2xx = (c) => c.status >= 200 && c.status < 300
// a call of the API client after `since`
export const answered = (s, name, status, method, path, since = 0) => (s.lastCalls ?? []).some((c) => c.env === PRD && c.app === name && c.status === status && c.method === method && path.test(c.path) && c.t > since)
const calledOk = (s, name, method, path, since = 0) => (s.lastCalls ?? []).some((c) => c.env === PRD && c.app === name && ok2xx(c) && c.method === method && path.test(c.path) && c.t > since)
const num = (v) => (String(v ?? '').trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : NaN)
const lastRun = (s, name, flow) => prd(s, name)?.schedules?.find((x) => x.flow === flow)?.last
// Since when a fix has been in place: the time of the first of the unbroken run of configurations (the history of Runtime
// Manager) that satisfy `ok`, up to the one that runs now. A later Apply Changes of another property, such as the next step
// of the lab, does not start the wait again. `ok(props, entry)` reads a history entry or the app itself.
const fixedSince = (s, name, ok) => {
  const a = prd(s, name)
  if (!a || !ok(a.props ?? {}, a)) return Infinity
  let since = a.updated ?? Infinity
  const hist = a.history ?? []
  for (let i = hist.length - 1; i >= 0; i--) {
    if (hist[i].result === 'Failed') continue
    if (!hist[i].props || !ok(hist[i].props, hist[i])) break
    since = hist[i].t
  }
  return Math.min(since, a.updated ?? Infinity)
}

// 1. the retry storm
const retryOk = (p) => num(p['payments.retry.max']) >= 1 && num(p['payments.retry.max']) <= 3 && num(p['payments.retry.waitMs']) >= 1000 && num(p['payments.retry.waitMs']) <= 30000
const webRetryOk = (p) => num(p['orders.retry.max']) === 0
export const retryFixed = (s) => running(s, ORD) && retryOk({ ...prd(s, ORD).props, ...prd(s, ORD).secrets })
export const webRetryFixed = (s) => running(s, WEB) && webRetryOk({ ...prd(s, WEB).props, ...prd(s, WEB).secrets })
export const stormOver = (s) => retryFixed(s) && webRetryFixed(s) && s.clock >= Math.max(fixedSince(s, ORD, retryOk), fixedSince(s, WEB, webRetryOk)) + 3 * MINUTE
// 2. the double payment
export const payIdempotent = (s) => running(s, PAY) && String(propOf(s, PAY, 'idempotency.enabled')).trim() === 'true'
export const ordSendsKey = (s) => running(s, ORD) && String(propOf(s, ORD, 'payments.idempotency.header') ?? '').trim().toLowerCase() === 'idempotency-key'
export const refunded = (s) => calledOk(s, PAY, 'POST', /^\/refunds$/)
// 3. the trace
export const correlationFixed = (s) => running(s, ORD) && ['AUTO', 'ALWAYS'].includes(String(propOf(s, ORD, 'http.correlation') ?? '').trim().toUpperCase())
export const searched = (s, test) => Object.keys(s.seen ?? {}).some((k) => k.startsWith('logsearch:') && test(k.slice(10)))
export const appsWith = (s, cid) => new Set(queryLogs(s, cid, PRD).map((l) => l.app))
// the call with the ID of the learner: it is in the calls of the API client, or its lines are in the log of the web shop
export const sentCheck = (s) => (s.lastCalls ?? []).some((c) => c.cid === CHECK_CID) || appsWith(s, CHECK_CID).has(WEB)
// four applications wrote the ID, which only a call after the fix of orders-prc-api can do
export const traceProved = (s) => correlationFixed(s) && appsWith(s, CHECK_CID).size >= 4 && searched(s, (q) => q.includes(CHECK_CID))
// 4. the memory of the catalog
export const pageFixed = (s) => running(s, CAT) && pagedOk(prd(s, CAT).props)
export const catProved = (s) => pageFixed(s) && Boolean(lastRun(s, CAT, CAT_FLOW)?.ok) && lastRun(s, CAT, CAT_FLOW).t > fixedSince(s, CAT, pagedOk) && (prd(s, CAT).store?.refreshed ?? 0) > 0
// 5. the ERP from the private space
const po = (s) => prd(s, PO)
export const dnsOk = (s) => Boolean(po(s)) && resolve(s, po(s), ERP_HOST).ok
export const routeOk = (s) => (spaceOf(s, SPACE)?.vpns ?? []).some((v) => (v.routes ?? []).some((r) => inCidr('10.40.12.30', r)))
export const erpProved = (s) => dnsOk(s) && routeOk(s) && Boolean(lastRun(s, PO, PO_FLOW)?.ok) && (po(s).store?.exported ?? 0) > 0
// 6. the static IP and Bayline
const allow = (s) => s.network?.internet?.[BAYLINE]?.allow ?? []
export const staticOk = (s) => staticIpsOf(spaceOf(s, SPACE)).length > 0 && staticIpsOf(spaceOf(s, SPACE)).every((ip) => allow(s).some((c) => inCidr(ip, c)))
export const labelsProved = (s) => staticOk(s) && Boolean(lastRun(s, CARR, CARR_FLOW)?.ok) && (prd(s, CARR).store?.sent ?? 0) > 0
// 7. the trust store of the partner listener
export const trustFixed = (s) => running(s, PARTNER) && String(prd(s, PARTNER).props['tls.truststore'] ?? '').trim() === TRUST_NEW && prd(s, PARTNER).secrets['tls.truststore.password'] === TRUST_PASSWORD_NEW && !prd(s, PARTNER).props['tls.truststore.password']
export const partnerOpen = (s) => (s.lastCalls ?? []).some((c) => c.env === PRD && c.app === PARTNER && c.status === 0)
const trustOk = (p, h) => String(p['tls.truststore'] ?? '').trim() === TRUST_NEW && h.secrets?.['tls.truststore.password'] === TRUST_PASSWORD_NEW && !p['tls.truststore.password']
export const tlsProved = (s) => trustFixed(s) && (s.events ?? []).some((e) => e.k === 'in' && e.app === PARTNER && e.env === PRD && e.c === PARTNER_CLIENT && e.s === 200 && e.t > fixedSince(s, PARTNER, trustOk))
// 8. the allowlist of the supplier API
const supplierApi = (s) => s.apis.find((a) => a.assetId === SUPPLIER && a.env === PRD)
const entries = (list) => String(list ?? '').split(',').map((x) => x.trim()).filter(Boolean)
const listed = (list, ip) => entries(list).some((c) => c.split('.').length === 4 && inCidr(ip, c))
const narrow = (list) => entries(list).every((c) => Number(c.split('/')[1] ?? 32) >= 24)
export const listFixed = (s) => {
  const p = (supplierApi(s)?.policies ?? []).filter((x) => x.type === 'ip-allow')
  return p.length > 0 && p.every((x) => x.settings.expression === '#[attributes.remoteAddress]' && listed(x.settings.list, NW_IP) && !listed(x.settings.list, NW_OTHER) && narrow(x.settings.list))
}
export const supplierProved = (s) => {
  const last = (s.events ?? []).filter((e) => e.k === 'in' && e.app === SUPPLIER && e.env === PRD && e.c === SUPPLIER_CLIENT).slice(-2)
  return listFixed(s) && last.length === 2 && last.every((e) => e.s === 200)
}
export const policyAlerted = (s) => (supplierApi(s)?.alerts ?? []).some((a) => a.enabled && a.type === 'Policy Violation')
// 9. the permission of Ines
export const inesCan = (s) => can(s, INES, 'Manage Applications', PRD, 'ecom') && !isOrgAdmin(s, INES, 'ecom') && grantsTo(s, `user:${INES}`).length === 0
export const inesProved = (s) => inesCan(s) && accessOf(s).audit.some((e) => e.type === 'Access check' && e.user === INES && e.action === 'Manage Applications' && e.env === PRD && e.bg === 'ecom' && e.result === 'Allowed')
// 10. the pipeline
const cicd = (s) => accessOf(s).apps.find((x) => x.name === CICD)
export const scopesBack = (s) => Boolean(cicd(s)) && pipelineMissing(s, cicd(s).clientId).length === 0 && leastScopes(cicd(s))
// a run that went through since the morning began (the red run of 08:46 is not in the way, whatever the list keeps of it)
export const pipelineGreen = (s) => scopesBack(s) && (accessOf(s).ci?.runs ?? []).some((r) => r.status === 'Succeeded' && r.t >= at(DAY0, 9, 30))
// 11. the release
export const rolledBack = (s) => running(s, SHIP) && prd(s, SHIP).jar === SHIP_GOOD_JAR && prd(s, SHIP).pkg === SHIP
export const trackingProved = (s) => rolledBack(s) && (s.events ?? []).some((e) => e.k === 'in' && e.app === WEB && e.env === PRD && /tracking$/.test(e.p ?? '') && e.s === 200 && e.t > fixedSince(s, SHIP, (p, h) => h.jar === SHIP_GOOD_JAR && h.pkg === SHIP))
// the closing
export const ticket = (s) => ticketOf(s, CHANGE)
export const closed = (s) => ticket(s)?.state === 'Closed' && Boolean(ticket(s).closeCode) && String(ticket(s).closeNotes ?? '').trim().length >= 60

// ---------- Studio: the correlation setting of orders-prc-api ----------
const F_ORDERS = apiFlow({ name: ORD }, 'post', '/orders')
const CUST_URL = 'https://customers-sys-api-lab1a2.internal-prd.usa-e2.cloudhub.example/api'
const ordersMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

  <http:request-config name="Customers_Config">
    <http:request-connection url="\${customers-sys.url}"/>
  </http:request-config>

  <flow name="${F_ORDERS}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Order received']"/>
    <http:request config-ref="Customers_Config" method="GET" path="/customers/C-7" sendCorrelationId="${fixed ? '${http.correlation}' : 'NEVER'}"/>
    <set-variable variableName="httpStatus" value="201"/>
  </flow>`
const config = (mode) => `http:\n  port: "8081"\n  correlation: "${mode}"\ncustomers-sys:\n  url: ${CUST_URL}\n`
const trace = {
  app: ORD,
  after: 'Read the reports of the week',
  title: 'orders-prc-api in Studio: the correlation setting of release 3.2.1',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: the project holds the setting of release 3.2.1. Commit when every line is ticked.',
  brief: `Release 3.2.1 of orders-prc-api went out last night, and since then the System APIs write a new correlation ID for each call of this Process API, so Support cannot follow a ticket through the layers.

The call to customers-sys-api has sendCorrelationId set to NEVER, a value that comes from the test setup of a developer. The agreed value for a Process API is AUTO: the requester sends the X-Correlation-ID of the event it works on. The project is the source of the properties that the next deploy sends to Runtime Manager, so the flow must read the value from a property and the property must have the agreed value.

How to work: open the flow ${F_ORDERS}, select the Request that calls the customers API, and read its Send Correlation ID setting in the Configuration XML tab. Then open config.yaml from the Package Explorer. Commit when every line is ticked (Team, Commit and Push).`,
  main: (p) => ordersMain(p, false),
  fixedMain: (p) => ordersMain(p, true),
  files: { 'src/main/resources/config.yaml': config('NEVER') },
  fixedFiles: { 'src/main/resources/config.yaml': config('AUTO') },
  checks: [
    chk('The flow', 'The call to customers reads the property http.correlation', { flow: F_ORDERS, has: '<http:request[^>]*path="/customers[^"]*"[^>]*sendCorrelationId="\\$\\{http\\.correlation\\}"' }),
    chk('The flow', 'The value NEVER is not typed in the flow', { flow: F_ORDERS, not: 'sendCorrelationId="NEVER"' }),
    chk('The property', 'config.yaml gives http correlation the agreed value AUTO', { in: 'config.yaml', has: 'correlation:\\s*"?AUTO"?' }),
    chk('The property', 'NEVER is not left in the file', { in: 'config.yaml', not: 'correlation:\\s*"?NEVER"?' }),
    chk('Keep what works', 'The flow still reads the customer from customers-sys-api', { flow: F_ORDERS, has: 'method="GET"[^>]*path="/customers' }),
  ],
}

export const STUDIO = studioPart([trace])
