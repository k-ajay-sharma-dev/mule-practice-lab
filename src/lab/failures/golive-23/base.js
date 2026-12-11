// Production failures of the platform, the security and the releases (go-live part 31): the names every chapter shares and the
// bad week that is put on top of the solved state of part 24. Everything the learner reads is made here: the real engine
// runs the jobs, the traffic and the deploys of the five variant apps (pkgs.js), and the rest is written as the lines
// the apps and the consoles would hold.
import { advance, appNamed, at, deployApp, finishDeploys, setApi } from '../../platform.js'
import { change, OPS } from '../../platform-kit.js'
import { grant, revoke, accessOf, removeScope, runPipeline } from '../../platform-access.js'
import { newTicketData } from '../../platform-release.js'
import { newNetwork, newSpace, newVpn, egressOf } from '../../platform-network.js'
import { CARR, CARR_FLOW, CARR_VARIANT, CAT, CAT_FLOW, CAT_VARIANT, PARTNER, PARTNER_VARIANT, PO, PO_FLOW, PO_VARIANT, SHIP, SHIP_BAD, SHIP_BAD_JAR } from './pkgs.js'
import { LABS as GOLIVE } from '../golive.lab.js'

export { CARR, CAT, PARTNER, PO, SHIP }
export const PRD = 'Production'
export const DAY0 = 22
export const CHANGE = 'CHG0041247'
export const SPACE = 'brightmart-ps'
export const ORD = 'orders-prc-api'
export const WEB = 'web-shop-exp-api'
export const PAY = 'payments-sys-api'
export const SUPPLIER = 'supplier-exp-api'
export const WEB_CLIENT = 'Brightmart Web Shop'
export const PARTNER_CLIENT = 'Driftwood Cafes'
export const SUPPLIER_CLIENT = 'Northwind Supplies'
export const INES = 'ines.park'
export const TEAM = 't100'
export const CICD = 'brightmart-cicd'
export const CI_PROJECT = 'returns-prc-api'
// the apps the emergency change covers
export const CHANGED = [ORD, WEB, PAY, CAT, PO, CARR, PARTNER, SHIP, SUPPLIER]

// 1 and 2: the retries and the key of a payment
export const RETRY_MAX = '12'
export const WEB_RETRY = '2'
export const STORM_CALLS = 39 // 3 attempts of the web shop, each one 13 calls
// 3: the trace
export const TICKET_CID = '4be71d09-c7a1-11f1'
export const CHECK_CID = 'hf-check-2311'
// 5 and 6: the network
export const ERP_HOST = 'erp.corp.brightmart.lab'
export const ERP_NET = '10.40.0.0/16'
export const DNS_DOMAIN = 'corp.brightmart.lab'
export const DNS_SERVERS = ['10.20.0.53', '10.20.0.54']
export const BAYLINE = 'api.bayline.example'
export const BAYLINE_CONTACT = 'integration@bayline.example'
export const STATIC_IPS = ['203.0.113.24', '203.0.113.25']
// 7: the trust store of the partner listener
export const TRUST_OLD = 'partners-2026.jks'
export const TRUST_NEW = 'partners-2027.jks'
export const TRUST_PASSWORD_NEW = 'Partners-Lab-27'
// 8: the allowlist of the supplier API
export const NW_IP = '203.0.113.60'
export const NW_OLD_LIST = '198.51.100.0/24'
export const NW_RANGE = '203.0.113.48/28'
export const NW_OTHER = '203.0.113.200'
// 11: the release
export const SHIP_GOOD_JAR = `${SHIP}-1.5.2-mule-application.jar`
export const TRACK_PATH = '/orders/O-2001/tracking'

const saved = (s) => JSON.parse(JSON.stringify(s))
let SOLVED = null
// part 24 solved, played once: the first start of the lab takes a few seconds
export const part16 = () => {
  if (!SOLVED) {
    const l = GOLIVE.find((x) => x.id === 'p-golive-16')
    SOLVED = saved(l.solve(saved(l.start())))
  }
  return SOLVED
}

const cut = (list, n) => (Array.isArray(list) ? list.slice(-n) : list)

// The logs and the records of the systems that the go-live parts filled keep their newest lines only. The lists that this lab
// reads (apps, APIs, access, release, network) are not touched.
const LOGLIKE = new Set(['log', 'requests', 'queries', 'copies', 'logins', 'apiLog', 'loginHistory', 'audit', 'obs', 'tokenLog', 'trail', 'gwlog', 'calls', 'signons', 'errorlog', 'tx', 'syslog', 'transfers'])
const THIN = ['mailServer', 'serviceBus', 'snowflake', 'systems', 'epic', 'aws', 'hl7', 'workday', 'servicenow', 'b2b', 'sap', 'shopify', 'msgraph', 'databases', 'salesforce', 'jms', 'kafka']
function thinOf(obj, n, depth = 0) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    if (Array.isArray(v) && LOGLIKE.has(k)) obj[k] = v.slice(-n)
    else if (v && typeof v === 'object' && !Array.isArray(v) && depth < 4) thinOf(v, n, depth + 1)
  }
}
export function thin(s, n) {
  for (const k of THIN) thinOf(s[k], n)
  for (const side of Object.values(s.sides ?? {})) for (const k of THIN) thinOf(side[k], n)
  const meta = s.snowflake?.meta
  if (meta) s.snowflake.meta = Object.fromEntries(Object.entries(meta).slice(-6))
}

// the bad week starts from the landscape as it runs: the logs, events and calls of the go-live go, the configuration stays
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
const editApp = (s, name, { props = {}, secrets = {}, ...more }) => {
  const a = appNamed(s, name, PRD)
  return ungated(s, (x) => change(x, name, { props: { ...a.props, ...props }, secrets: { ...a.secrets, ...secrets }, ...more }))
}
// what a learner changes in Runtime Manager: some properties of a Production app, the rest stays as it is
export const setProps = (s, name, { props = {}, secrets = {} }) => {
  const a = appNamed(s, name, PRD)
  return change(s, name, { props: { ...a.props, ...props }, secrets: { ...a.secrets, ...secrets } })
}

const LOGGER = 'org.mule.runtime.core.internal.processor.LoggerMessageProcessor'
// lines of an app that the apps wrote at a time of the morning
const lines = (s, name, rows) => {
  const a = appNamed(s, name, PRD)
  for (const [t, level, text] of rows) a.logs.push({ t, level, text, logger: LOGGER, config: a.config, keep: true })
  a.logs.sort((x, y) => x.t - y.t)
  // the lines of the traffic that the engine wrote go first, the lines of the morning stay (an app that took requests since
  // 08:10 would otherwise lose its 07:46 and 08:03 lines here)
  while (a.logs.length > 110) {
    const old = a.logs.findIndex((l) => !l.keep)
    if (old < 0) break
    a.logs.splice(old, 1)
  }
}
const apiIdOf = (s, name) => appNamed(s, name, PRD).props['api.id']
// requests of an app that the dashboard counts
const requests = (s, name, rows) => {
  for (const [t, status, ms, path = '/payments', client = 'brightmart-process-apps'] of rows) s.events.push({ t, k: 'in', app: name, env: PRD, api: apiIdOf(s, name), m: 'POST', p: path, s: status, ms, c: client })
}
const sched = (flow, value, unit, first) => ({ flow, type: 'fixed', value, unit, enabled: true, at: first, busyUntil: 0, last: null })
const ev = (n) => `${n.toString(16).padStart(8, '0')}-c7a1-11f1`

const reports = () => {
  const m = (t, source, subject, body) => ({ t, to: OPS, source, subject, body })
  return [
    m(at(DAY0, 7, 52), 'Brightmart Digital team', 'Customers were charged twice this morning', 'Since about 07:40 ten customers wrote that they paid twice for one order: two payment lines on the card and two confirmation mails, one cart each time. Cart K-55 is one of them. The shop looks normal and the orders are fine, so we did not notice. Please find out how it can happen and stop it. We will ask Finance to refund the second payments.\nMila, Digital on call'),
    m(at(DAY0, 8, 5), 'Brightmart Support', 'SUP-5531: where does the order of Grace Tanner fail?', `The customer got "We could not place your order". Support has the correlation ID of the failed request, ${TICKET_CID}. We find the line of the web shop, and then nothing: nobody can say which system answered with the error. Last month we could follow such an ID through every layer. Can you make it possible again?\nNoor, Support lead`),
    m(at(DAY0, 8, 25), 'Hana Patel, Catalog owner', 'Product pages are empty for a minute, again and again', 'Since 08:10 the product list of the web shop is empty about every ten minutes for a short time. Runtime Manager shows catalog-prc-api as Running, but the number of restarts grows. Nothing was deployed. Black Friday is on Friday.\nHana, Catalog'),
    m(at(DAY0, 8, 30), 'Brightmart ERP team', 'Price list export of the ERP', `The ERP now serves the price lists for the purchase orders at ${ERP_HOST}, port 8443 (address 10.40.12.30 in the new network 10.40.0.0/16). Our DNS servers ${DNS_SERVERS.join(' and ')} answer for ${DNS_DOMAIN}. The export of purchase-orders-sys-api has not delivered a file since 08:00. Please tell us if you need anything from our side.\nERP team`),
    m(at(DAY0, 8, 41), 'Bayline Logistics', 'No labels from you since 07:35', `Hello Brightmart. Your label requests to ${BAYLINE} are answered 403 by our gateway since 07:35, and four new labels wait every five minutes. We allow only the addresses we got from you, and ${STATIC_IPS[0]} is the only one on our list. Changes to the list go through ${BAYLINE_CONTACT}.\nBayline integration team`),
    m(at(DAY0, 8, 44), 'Brightmart network team', 'Static IPs of brightmart-ps', `Last week we enabled the static IPs of the private space ${SPACE}: ${STATIC_IPS.join(' and ')}. Both are used for outbound calls of the apps in the space. We sent ${STATIC_IPS[0]} to Bayline when they asked, and we did not send the second one yet.\nNetwork team`),
    m(at(DAY0, 8, 56), 'Driftwood Cafes', 'Our ordering system cannot reach you since 08:00', `Hello. Since our new certificate went live at 08:00 every call to partner-b2b-exp-api ends while the connection is built, with no HTTP answer. Our certificate is CN=driftwood-orders, issued by Driftwood Issuing CA G3, which hangs under Driftwood Trust Root 2026. The chain is attached. Your platform team told us ${TRUST_NEW} would hold it.\nPaddy, Driftwood IT`),
    m(at(DAY0, 9, 2), 'Northwind Supplies', 'Our purchase order calls get 403 since 08:00', `Since 08:00 every call of our system to supplier-exp-api is refused with 403, and we changed nothing in the call. We moved our servers to a new hosting provider last night. Our calls now come from ${NW_RANGE}.\nNorthwind IT`),
    m(at(DAY0, 9, 8), 'Ines Park, Integration', 'I cannot deploy carriers-sys-api 1.9.2', 'Runtime Manager answers 403 "You do not have permission to perform this action" when I deploy the hotfix of the label push to Production. Sandbox works. Last week I could deploy to both. Can somebody tell me what changed?\nInes'),
    m(at(DAY0, 9, 12), 'Ana Moreau, Release', 'The release pipeline of returns-prc-api is red', 'The GitHub Actions run of release 1.3.1 stops at the deploy step with a 403 and nothing reaches Production. The same pipeline went through last week. Nobody changed the workflow file.\nAna, release manager'),
    m(at(DAY0, 9, 18), 'Brightmart Support', 'Tracking pages show an error', 'Since about 08:15 the tracking page of an order ("Where is my parcel") shows "Something went wrong" in the web shop and in the app. All other pages work. The release of shipments-prc-api 1.6.0 went out at 08:08.\nNoor, Support lead'),
    m(at(DAY0, 9, 24), 'Tidewater Pay, risk team', 'Request volume of your live key', 'Between 08:40 and 09:10 your live key sent 41,230 requests, about 27 times the 1,500 an hour you usually send, and most of them repeat the same payment attempt. Above 600 requests a minute we answer 429 for 30 seconds. If the volume does not drop we suspend the key at 12:00.\nTidewater Pay risk team'),
  ]
}

// the network of the private space: the VPN knows the old data center only, no name of the company resolves, Bayline lets one address in
const network = (allow) =>
  newNetwork({
    spaces: [
      newSpace(SPACE, {
        staticIps: { enabled: true, state: 'Available', ips: STATIC_IPS, pool: STATIC_IPS },
        vpns: [
          newVpn('brightmart-dc-vpn', {
            routes: ['10.20.0.0/16'],
            tunnels: [
              { name: 'Tunnel 1', outsideIp: '192.0.2.201', insideCidr: '169.254.10.0/30', status: 'UP' },
              { name: 'Tunnel 2', outsideIp: '192.0.2.202', insideCidr: '169.254.11.0/30', status: 'DOWN' },
            ],
            log: [{ t: at(DAY0 - 2, 22, 10), text: 'Tunnel 2 (192.0.2.202) is DOWN. IKE phase 1 failed: the remote gateway did not answer.' }, { t: at(DAY0 - 2, 22, 11), text: 'Tunnel 1 (192.0.2.201) is UP and carries the traffic.' }],
          }),
        ],
        dns: [],
      }),
    ],
    internet: { [BAYLINE]: { ip: '192.0.2.90', ports: [443], owner: 'Bayline Logistics', contact: BAYLINE_CONTACT, allow } },
  })

// the morning, built from the solved state of part 24
export function inject(prd) {
  let s = trim(prd)
  s.env = PRD
  const day = (h, m = 0, sec = 0) => at(DAY0, h, m) + sec * 1000
  const to = (t) => {
    s = advance(s, t - s.clock)
  }
  // the day before: the review of the access of the integration team takes the right to deploy to Production back
  s.clock = at(DAY0 - 3, 11, 0)
  s = grant(s, `team:${TEAM}`, 'Runtime Manager Developer', 'ecom', PRD)
  const granted = accessOf(s).grants.find((g) => g.to === `team:${TEAM}` && g.role === 'Runtime Manager Developer' && g.env === PRD)
  s.clock = at(DAY0 - 1, 16, 30)
  s = revoke(s, granted.id)
  // the night window: the retries and the correlation setting of release 3.2.1, an idempotency setting that is off
  s.clock = day(4, 30)
  s = editApp(s, ORD, { props: { 'payments.retry.max': RETRY_MAX, 'payments.retry.waitMs': '0', 'payments.idempotency.header': '', 'http.correlation': 'NEVER' } })
  s = editApp(s, WEB, { props: { 'orders.retry.max': WEB_RETRY, 'orders.retry.waitMs': '0' } })
  s = editApp(s, PAY, { props: { 'idempotency.enabled': 'false' } })
  // the partner listener with its trust store, the catalog with its cache refresh
  s = editApp(s, PARTNER, { pkg: PARTNER_VARIANT, props: { 'tls.truststore': TRUST_OLD }, secrets: { 'tls.truststore.password': 'Partners-Lab-26' } })
  s = editApp(s, CAT, { pkg: CAT_VARIANT, props: { 'catalog.refresh.pageSize': '0' } })
  appNamed(s, CAT, PRD).schedules = [sched(CAT_FLOW, '10', 'minutes', day(8, 10))]
  // the apps in the private space: purchase orders (the ERP export), carriers (the labels for Bayline)
  s.network = network([])
  const po = appNamed(s, PO, PRD)
  Object.assign(po, { pkg: PO_VARIANT, target: SPACE, publicEndpoint: false, schedules: [sched(PO_FLOW, '10', 'minutes', day(8, 0))] })
  po.props = { ...po.props, 'erp.export.host': ERP_HOST, 'erp.export.port': '8443' }
  s = editApp(s, CARR, { pkg: CARR_VARIANT })
  const carr = appNamed(s, CARR, PRD)
  Object.assign(carr, { target: SPACE, publicEndpoint: false, schedules: [sched(CARR_FLOW, '5', 'minutes', day(7, 35))] })
  const before = egressOf(s, carr)
  to(day(7, 30))
  // 07:30 carriers is deployed again: the new configuration calls out from the other static IP, which Bayline does not know
  s = editApp(s, CARR, {})
  const again = appNamed(s, CARR, PRD)
  if (egressOf(s, again) === before) again.config += 1
  s.network.internet[BAYLINE].allow = [`${before}/32`]
  // 07:50 the hardening of supplier-exp-api adds an allowlist with the old hosting range of Northwind
  to(day(7, 50))
  const sup = s.apis.find((x) => x.assetId === SUPPLIER && x.env === PRD)
  s = setApi(s, sup.id, { policies: [...sup.policies, { id: 'lab23-ip', type: 'ip-allow', settings: { expression: '#[attributes.remoteAddress]', list: NW_OLD_LIST } }] })
  // 08:00 the new certificate of Driftwood and the new hosting of Northwind: their calls come in
  to(day(8, 0))
  s.traffic = [
    { app: PARTNER, env: PRD, method: 'GET', path: '/catalog/H-100', client: PARTNER_CLIENT, perMinute: 1, every: 2 },
    { app: SUPPLIER, env: PRD, method: 'GET', path: '/purchase-orders/PO-7781', client: SUPPLIER_CLIENT, token: 'valid', ip: NW_IP, perMinute: 1, every: 2 },
  ]
  to(day(8, 8))
  // 08:10 release 1.6.0 of shipments-prc-api, through the pipeline
  s.jars = [...s.jars, { pkg: SHIP_BAD, autodiscovery: { apiId: '${api.id}', flowRef: `${SHIP}-main` }, jar: SHIP_BAD_JAR }]
  const ship = appNamed(s, SHIP, PRD)
  s = ungated(s, (x) => finishDeploys(deployApp(x, { name: SHIP, pkg: SHIP_BAD, jar: SHIP_BAD_JAR, props: { ...ship.props }, secrets: { ...ship.secrets }, replicas: ship.replicas, target: ship.target, autodiscovery: ship.autodiscovery, editing: true }).state))
  s.traffic.push({ app: WEB, env: PRD, method: 'GET', path: TRACK_PATH, client: WEB_CLIENT, perMinute: 1, every: 2 })
  to(day(8, 40))
  // 08:40 a clean-up of the scopes of the pipeline app, then the pipeline of returns-prc-api runs
  const cicd = accessOf(s).apps.find((x) => x.name === CICD)
  accessOf(s).ci.project = CI_PROJECT
  const idx = cicd.scopes.findIndex((x) => x.scope === 'Runtime Manager: Manage Applications' && x.env === PRD)
  s = removeScope(s, cicd.clientId, idx)
  to(day(8, 46))
  s = runPipeline(s)
  to(day(9, 30))
  // the retry storm and the double payments, as the apps wrote them
  const cid = (n) => ev(0x7c000000 + n)
  const storm = [[day(8, 52, 10), 'INFO', `event:${cid(1)} POST /orders received`]]
  for (let i = 1; i <= 5; i++) storm.push([day(8, 52, 10 + i * 4), 'WARN', `event:${cid(1)} Call payments-sys-api POST /payments failed: ${i % 2 ? '503' : '429'} in ${i % 2 ? 4012 : 61} ms. Retry ${i} of ${RETRY_MAX} after 0 ms`])
  storm.push([day(8, 52, 40), 'ERROR', `event:${cid(1)} Retries exhausted: 13 calls to payments-sys-api in 41 seconds (payments.retry.max ${RETRY_MAX}, payments.retry.waitMs 0). Answering 504`])
  storm.push([day(8, 53, 20), 'WARN', `event:${cid(2)} Call payments-sys-api POST /payments failed: 429 in 58 ms. Retry 1 of ${RETRY_MAX} after 0 ms`])
  lines(s, ORD, storm)
  // the click of the web shop carries the same ID as the Process API below it: one ID is followed from the web shop into orders
  lines(s, WEB, [
    [day(8, 52, 5), 'INFO', `event:${cid(1)} POST /checkout received, attempt 1 of 3`],
    [day(8, 52, 17), 'WARN', `event:${cid(1)} Call orders-prc-api POST /orders timed out after 8000 ms. Retry 1 of ${WEB_RETRY} after 0 ms (orders.retry.max ${WEB_RETRY})`],
    [day(8, 52, 26), 'INFO', `event:${cid(1)} POST /checkout received, attempt 2 of 3`],
    [day(8, 52, 36), 'WARN', `event:${cid(1)} Call orders-prc-api POST /orders timed out after 8000 ms. Retry 2 of ${WEB_RETRY} after 0 ms`],
    [day(8, 52, 44), 'ERROR', `event:${cid(1)} Attempt 3 of 3 failed. Answering 504 to the customer. 39 calls to payments-sys-api were made for this click`],
  ])
  lines(s, PAY, [
    [day(8, 41, 20), 'WARN', `event:${cid(1)} Tidewater Pay answered 429 Too Many Requests: rate limit of 600 requests a minute exceeded. Retry-After 30`],
    [day(8, 47, 30), 'INFO', 'Requests to Tidewater Pay in the last minute: 1180'],
    [day(8, 52, 31), 'WARN', `event:${cid(1)} Tidewater Pay answered 429 Too Many Requests: rate limit of 600 requests a minute exceeded. Retry-After 30`],
    [day(8, 58, 30), 'INFO', 'Requests to Tidewater Pay in the last minute: 1243'],
    [day(7, 46, 12), 'INFO', `event:${cid(10)} POST /payments cart K-55, 25.00 EUR, Idempotency-Key: none. Charged PAY-9101 in 840 ms`],
    [day(7, 46, 13), 'INFO', `event:${cid(11)} POST /payments cart K-55, 25.00 EUR, Idempotency-Key: none. Charged PAY-9102 in 790 ms`],
    [day(7, 47, 2), 'INFO', `event:${cid(12)} POST /payments cart K-61, 64.90 EUR, Idempotency-Key: none. Charged PAY-9105 in 905 ms`],
    [day(7, 47, 4), 'INFO', `event:${cid(13)} POST /payments cart K-61, 64.90 EUR, Idempotency-Key: none. Charged PAY-9106 in 870 ms`],
    [day(7, 47, 5), 'WARN', 'idempotency.enabled is false: payments of the same cart are not compared, so every request is charged'],
  ])
  // the volume: requests of the process apps to payments-sys-api, most of them throttled
  const volume = []
  for (let i = 0; i < 36; i++) volume.push([day(8, 40) + i * 50000, i % 3 ? 429 : 503, i % 3 ? 61 : 4012])
  requests(s, PAY, volume)
  lines(s, WEB, [
    [day(7, 46, 11), 'INFO', `event:${cid(10)} POST /checkout cartId K-55 received`],
    [day(7, 46, 12), 'INFO', `event:${cid(11)} POST /checkout cartId K-55 received`],
  ])
  lines(s, ORD, [
    [day(7, 46, 12), 'INFO', `event:${cid(10)} POST /orders received. Called payments-sys-api POST /payments, 201 in 840 ms. No Idempotency-Key header sent (payments.idempotency.header is empty)`],
    [day(7, 46, 13), 'INFO', `event:${cid(11)} POST /orders received. Called payments-sys-api POST /payments, 201 in 790 ms. No Idempotency-Key header sent (payments.idempotency.header is empty)`],
  ])
  // the trace of the ticket: it stops at orders-prc-api, the System APIs wrote new IDs
  lines(s, WEB, [
    [day(8, 3, 1), 'INFO', `event:${TICKET_CID} POST /checkout received`],
    [day(8, 3, 5), 'ERROR', `event:${TICKET_CID} Call orders-prc-api POST /orders failed: 502 in 2210 ms. Answering 502 to the customer`],
  ])
  lines(s, ORD, [
    [day(8, 3, 2), 'INFO', `event:${TICKET_CID} POST /orders received`],
    [day(8, 3, 3), 'INFO', `event:${TICKET_CID} Called customers-sys-api GET /customers/C-7, 200 in 70 ms. X-Correlation-ID not sent (http.correlation NEVER)`],
    [day(8, 3, 4), 'ERROR', `event:${TICKET_CID} Called inventory-sys-api POST /reservations, 500 in 1510 ms. X-Correlation-ID not sent (http.correlation NEVER)`],
  ])
  lines(s, 'customers-sys-api', [[day(8, 3, 3), 'INFO', `event:${ev(0x5a1c0000)} GET /customers/C-7 answered 200 in 62 ms`]])
  lines(s, 'inventory-sys-api', [[day(8, 3, 4), 'ERROR', `event:${ev(0x5a1c0001)} POST /reservations failed: SAP BAPI_SALESORDER_CREATEFROMDAT2 returned type E, material H-100 is locked by user MULE_RFC`]])
  s.mail = [...s.mail, ...reports()].sort((x, y) => x.t - y.t)
  // the emergency change of the lead
  const ticket = newTicketData(41247, {
    type: 'Emergency',
    short: 'Production incidents of the platform, security and releases',
    risk: 'Moderate',
    impl: 'Fix each cause with the smallest change, one app or setting at a time, and prove it.',
    test: 'Each channel works again and its alert or run is green.',
    backout: 'Put the earlier value back. Roll an app back to its earlier configuration.',
    start: day(8, 0),
    // the window of the change is long: a learner who moves the clock by hours must still be able to apply a change
    end: at(DAY0 + 2, 23, 0),
    rollbackMinutes: 30,
    cis: CHANGED,
    state: 'Implement',
    opened: day(9, 20),
  })
  ticket.approvals = ticket.approvals.map((x) => ({ ...x, state: 'Approved', t: day(9, 22), comment: 'Approved for the incidents of the morning.' }))
  ticket.notes = [{ t: day(9, 22), who: 'Priya Raman, change manager', text: 'Emergency change approved for the apps of the morning. Close it with the cause and the prevention of each incident.' }]
  s.release.tickets = [...s.release.tickets, ticket]
  // the denied deploy of Ines is in the audit log
  accessOf(s).audit.push({ t: day(9, 6), user: INES, product: 'Runtime Manager', action: 'Manage Applications', type: 'Deploy', object: 'carriers-sys-api in Ecommerce, Production', bg: 'ecom', env: PRD, result: 'Denied' })
  // The rest of the landscape keeps its apps and the history of the day, and its jobs rest for this morning: each tick of
  // the clock would write their logs, events and records again, and the saved run (a few MB for the whole site) would fill up.
  const mine = new Set([...CHANGED, 'customers-sys-api', 'inventory-sys-api', 'orders-sys-api'])
  for (const a of s.apps) if (!mine.has(a.name)) for (const x of a.schedules ?? []) x.enabled = false
  s.clock = day(9, 30)
  s.seen = {}
  s.lastCalls = []
  return lighten(s)
}

// the state is saved with the lab: the logs and the events keep their newest lines, the apps of the incidents more
const KEEP = { [ORD]: 4, [WEB]: 4, [PAY]: 4, [CAT]: 8, [PO]: 6, [CARR]: 6, [PARTNER]: 5, [SHIP]: 8, [SUPPLIER]: 4, 'customers-sys-api': 2, 'inventory-sys-api': 2 }
export function lighten(state) {
  const s = state
  for (const a of s.apps) {
    a.logs = a.env === PRD && KEEP[a.name] ? [...(a.logs ?? []).filter((l) => l.keep), ...(a.logs ?? []).filter((l) => !l.keep).slice(-KEEP[a.name])].sort((x, y) => x.t - y.t) : []
    if (a.history) a.history = a.history.slice(-4)
  }
  s.events = s.events.slice(-120)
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

