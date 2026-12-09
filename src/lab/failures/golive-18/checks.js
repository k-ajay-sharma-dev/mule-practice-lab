// What the steps of the Production failures lab read from the state, and its Studio task.
import { appNamed, mark, MINUTE } from '../../platform.js'
import { authorized, lagOf } from '../../platform-kafka.js'
import { ticketOf } from '../../platform-release.js'
import { chk } from '../../studio-project/kit.js'
import { apiFlow, apiHead, studioPart } from '../golive-studio/gl-task-kit.js'
import {
  CHANGE, K_CLUSTER, K_DLT, K_GROUP, K_TOPIC, K_USER, LOY, LOY_KEY, LOY_PRD, MOBILE, ORD, PAY, PAY_KEY, PAY_NEW, PARTNER, PARTNER_CLIENT, POISON_PARTITION, PRD, SFTP_APP, SFTP_HOST, STOCK_FILE, WEB,
} from './base.js'

export const prd = (s, name) => appNamed(s, name, PRD)
export const running = (s, name) => prd(s, name)?.status === 'Running'
export const propOf = (s, name, key) => ({ ...prd(s, name)?.props, ...prd(s, name)?.secrets })[key]
export const updated = (s, name) => prd(s, name)?.updated ?? Infinity
// a call of the API client after `since`
export const answered = (s, name, status, method, path, since = 0) => (s.lastCalls ?? []).some((c) => c.env === PRD && c.app === name && c.status === status && c.method === method && path.test(c.path) && c.t > since)
export const seen = (s, key) => Boolean(s.seen?.[key])
const apiOf = (s, asset) => s.apis.find((a) => a.assetId === asset && a.env === PRD)

// What the API client saw (the last 30 calls) and what the events of the last minutes show moves on while the learner works,
// so the steps that read it keep a fact in the saved state (s.seen) once it was true. settle() of the lab writes the facts after
// each change; a step reads the fact or the state itself.
const CHECKOUT = /^\/checkout$/
const FACTS = {
  checkout502: (s) => answered(s, WEB, 502, 'POST', CHECKOUT),
  // after the key: the answer is not 502 any more (504 from the timeout, or 201 when the timeout was fixed first)
  keyCall: (s) => keyFixed(s) && [504, 201].some((code) => answered(s, WEB, code, 'POST', CHECKOUT, updated(s, PAY))),
  checkoutCall: (s) => keyFixed(s) && timeoutFixed(s) && answered(s, WEB, 201, 'POST', CHECKOUT, updated(s, ORD)),
  profile502: (s) => answered(s, MOBILE, 502, 'GET', /^\/me\//),
  profileCall: (s) => loyaltyFixed(s) && answered(s, MOBILE, 200, 'GET', /^\/me\//, updated(s, LOY)),
  partnerCall: (s) => partnerAnswers(s),
}
const factKey = (k) => `fact:${k}`
export const latched = (s, k) => seen(s, factKey(k)) || Boolean(FACTS[k](s))
export const settleFacts = (s) => Object.keys(FACTS).reduce((x, k) => (!seen(x, factKey(k)) && FACTS[k](x) ? mark(x, factKey(k)) : x), s)

// 1. the key of payments-sys-api
export const keyFixed = (s) => running(s, PAY) && propOf(s, PAY, PAY_KEY) === PAY_NEW
export const keyProved = (s) => keyFixed(s) && latched(s, 'keyCall')
// 2. the timeout of orders-prc-api
export const timeoutFixed = (s) => running(s, ORD) && Number(propOf(s, ORD, 'http.timeout')) >= 3000
export const checkoutProved = (s) => keyFixed(s) && timeoutFixed(s) && latched(s, 'checkoutCall')
export const payAlerted = (s) => (s.monAlerts ?? []).some((a) => a.enabled && a.env === PRD && a.resource === 'Application' && a.name_ === PAY && a.metric === 'Message Error Count')
// 3. the address of the loyalty platform
export const loyaltyFixed = (s) => running(s, LOY) && propOf(s, LOY, LOY_KEY) === LOY_PRD
export const profileProved = (s) => loyaltyFixed(s) && latched(s, 'profileCall')
// 4. the dead letter topic
const cluster = (s) => s.kafka?.clusters?.[K_CLUSTER]
export const dltCount = (s) => (cluster(s)?.topics?.[K_DLT]?.partitions ?? []).reduce((n, p) => n + (p.messages?.length ?? 0), 0)
// the broker's own rule, so every ACL that lets the user write the topic counts (Write or All, literal, prefixed or *)
export const dltWritable = (s) => Boolean(cluster(s)) && authorized(cluster(s), K_USER, 'TOPIC', K_DLT, 'WRITE')
export const lagGone = (s) => {
  const lag = lagOf(cluster(s), K_TOPIC, K_GROUP)
  return Boolean(lag.ok) && lag.total === 0
}
export const dltProved = (s) => dltWritable(s) && lagGone(s) && dltCount(s) >= 1
export const stuckPartition = POISON_PARTITION
// 5. the contract of the partner
export const partnerApi = (s) => apiOf(s, PARTNER)
export const contractOf = (s) => partnerApi(s)?.contracts?.find((c) => c.client === PARTNER_CLIENT)
export const tierFixed = (s) => contractOf(s)?.tier === 'Gold' && contractOf(s)?.status === 'approved'
const partnerAnswers = (s) => {
  const recent = (s.events ?? []).filter((e) => e.k === 'in' && e.app === PARTNER && e.c === PARTNER_CLIENT && e.t > s.clock - 2 * MINUTE)
  return tierFixed(s) && recent.some((e) => e.s === 200) && !recent.some((e) => e.s === 429)
}
export const partnerProved = (s) => tierFixed(s) && latched(s, 'partnerCall')
// 6. the host key of the SFTP server
export const hostPub = (s) => s.systems?.servers?.[SFTP_HOST]?.hostKey?.pub
export const knownFixed = (s) => running(s, SFTP_APP) && Boolean(hostPub(s)) && String(propOf(s, SFTP_APP, 'sftp.knownHosts') ?? '').includes(hostPub(s))
export const stockLoaded = (s) => knownFixed(s) && (prd(s, SFTP_APP)?.store?.loaded ?? []).some((f) => f.name === STOCK_FILE)
// the closing
export const ticket = (s) => ticketOf(s, CHANGE)
export const closed = (s) => ticket(s)?.state === 'Closed' && Boolean(ticket(s).closeCode) && String(ticket(s).closeNotes ?? '').trim().length >= 60
export const alertsClear = (s) => ['orders-prc-api', 'customers-prc-api', 'warehouse-events-sys-api', 'stock-files-sys-api'].every((n) => (s.monAlerts ?? []).filter((a) => a.env === PRD && a.name_ === n).every((a) => a.state !== 'Alerting'))

// ---------- Studio: the hotfix of orders-prc-api ----------
const F_ORDERS = apiFlow({ name: ORD }, 'post', '/orders')
const WH_URL = 'https://warehouse-sys-api-lab1a2.internal-prd.usa-e2.cloudhub.example/api'
const ordersMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

  <http:request-config name="Warehouse_Config">
    <http:request-connection url="\${warehouse.url}"/>
  </http:request-config>

  <flow name="${F_ORDERS}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Order received']"/>
    <http:request config-ref="Warehouse_Config" method="POST" path="/releases" responseTimeout="${fixed ? '${http.timeout}' : '1000'}"/>
    <set-variable variableName="httpStatus" value="201"/>
  </flow>`
const config = (timeout) => `http:\n  port: "8081"\n  timeout: "${timeout}"\nwarehouse:\n  url: ${WH_URL}\n`
const hotfix = {
  app: ORD,
  after: 'Read the reports of the morning',
  title: 'orders-prc-api in Studio: the hotfix of last night',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: the project holds the hotfix of 05:40. Commit when every line is ticked.',
  brief: `The hotfix of orders-prc-api went out at 05:40 and the checkout has failed on a timeout since the payment problem was solved. In Production the warehouse answers a release in about 1.8 seconds. The team agreed on a limit of 6 seconds for a call to a System API.

The project is the source of the properties that the deploy of the next hotfix sends to Runtime Manager. Find where the project sets the time that the call to warehouse-sys-api waits, in the flow and in config.yaml, and change it so that the flow reads the property http.timeout and the property has the agreed value.

How to work: open the flow ${F_ORDERS}, select the Request that calls the warehouse, and read its Response Timeout in the Configuration XML tab. Then open config.yaml from the Package Explorer. Commit when every line is ticked (Team, Commit and Push).`,
  main: (p) => ordersMain(p, false),
  fixedMain: (p) => ordersMain(p, true),
  files: { 'src/main/resources/config.yaml': config(1000) },
  fixedFiles: { 'src/main/resources/config.yaml': config(6000) },
  checks: [
    chk('The flow', 'The call to the warehouse reads the property http.timeout', { flow: F_ORDERS, has: '<http:request[^>]*path="/releases"[^>]*responseTimeout="\\$\\{http\\.timeout\\}"' }),
    chk('The flow', 'No number is typed in the Response Timeout', { flow: F_ORDERS, not: 'responseTimeout="\\d' }),
    chk('The property', 'config.yaml gives http timeout the agreed 6 seconds', { in: 'config.yaml', has: 'timeout:\\s*"?6000"?' }),
    chk('The property', 'The old value 1000 is not left in the file', { in: 'config.yaml', not: 'timeout:\\s*"?1000"?' }),
    chk('Keep what works', 'The flow still calls POST /releases of the warehouse', { flow: F_ORDERS, has: 'method="POST"[^>]*path="/releases"' }),
  ],
}

export const STUDIO = studioPart([hotfix])
