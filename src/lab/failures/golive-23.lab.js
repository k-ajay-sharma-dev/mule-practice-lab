// The guided lab p-golive-23: Production failures of the platform, the security and the releases. See platform-labs.js for the
// shape of a lab.
//
// It starts from the solved state of part 16 (everything live in Production, built lazily from golive.lab.js) and puts one
// bad morning on top of it: eleven incidents of the Process layer, the replicas, the private space, TLS and policies, access,
// the pipeline and a release. Most of the evidence comes from the engine itself (jobs, traffic, deploys, policies); the rest
// is written as the lines the apps and the consoles would hold.
import { addApiAlert, advance, callApi, finishDeploys, mark, MINUTE, rollbackApp, setApi } from '../platform.js'
import { ask, OPS } from '../platform-kit.js'
import { accessOf, addScopes, checkAccess, grant, runPipeline } from '../platform-access.js'
import { addInternalDomain, addVpnRoute, sendMail } from '../platform-network.js'
import { closeTicket, toReview } from '../platform-release.js'
import {
  BAYLINE_CONTACT, CHANGE, CHECK_CID, CICD, DNS_DOMAIN, DNS_SERVERS, ERP_NET, inject, INES, lighten, NW_RANGE, ORD, PARTNER, PARTNER_CLIENT, PAY, part16, PRD, SHIP, SPACE, STATIC_IPS, SUPPLIER, TEAM, TICKET_CID, TRACK_PATH, TRUST_NEW,
  TRUST_PASSWORD_NEW, WEB, WEB_CLIENT, CAT, CARR, PO, setProps,
} from './golive-23/base.js'
import { closed, STUDIO } from './golive-23/checks.js'
import { steps as process } from './golive-23/ch-process.js'
import { memory, network } from './golive-23/ch-platform.js'
import { allowlist, tls } from './golive-23/ch-security.js'
import { access, release } from './golive-23/ch-access.js'

const intro = {
  title: 'Read the reports of the week',
  how: 'Open the Inbox (the button at the top of the console, or the menu under Lab tools). Twelve mails came in between 07:52 and 09:24 from the Digital team, Support, the Catalog owner, the ERP team, Bayline, the network team, two partners, the Integration team, Release and Tidewater Pay. Each chapter below takes one of them.',
  done: (s) => Boolean(s.seen?.inbox),
}

const closing = [
  ask(
    'What the eleven have in common',
    'Eleven causes in one morning: retries that multiply, a payment key, a lost ID, a heap, a name, a route, an address, a certificate, a list, a permission, a scope and a release. What do almost all of them have in common, and what catches them early?',
    [
      'They are bugs in the flow code of the apps, so the team writes more MUnit tests for every flow and the failures stop after the next release',
      'They are changes of configuration, credentials, access, network or version made next to the code. A synthetic test on the whole path, alerts per app and per resource, checks in the pipeline, and a release that is tried small and can be taken back find each one in minutes',
      'They are random events of the platform that nobody can plan for, so the only protection is a larger team on call and a faster pager at every hour',
      'They happen only on busy mornings before a sale, when the load is high, so a freeze of all changes in the week before each sale prevents them',
    ],
    1,
    'Code is tested, and the settings around it change underneath. The defence is the same for all: keep every value in version control, review the changes that touch access and network, watch the business path with a test that never stops, and release in a way that has a way back.',
  ),
  {
    title: 'Close the emergency change with the review',
    how: `Change board, ${CHANGE}, Move to Review. Close code Successful with issues. Close notes: the eleven causes, the fix of each, and one prevention for each (at least 60 characters). Close change.`,
    done: closed,
  },
]

// the right answer of a question does not always sit in the same place: each question gets its own order of the options
const ORDERS = [[1, 3, 0, 2], [2, 0, 3, 1], [3, 2, 1, 0], [0, 1, 2, 3]]
let turn = 0
const mixed = (step) => {
  if (!step.ask) return step
  const order = ORDERS[turn++ % ORDERS.length]
  return { ...step, options: order.map((k) => step.options[k]), right: order.indexOf(step.right) }
}
const STEPS = [intro, ...process, ...memory, ...network, ...tls, ...allowlist, ...access, ...release, ...closing].map(mixed)
const ANSWERS = Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask))

const lab = {
  id: 'p-golive-23',
  group: 'Brightmart go-live',
  title: 'Go-live part 23: Production failures of the platform, the security and the releases',
  minutes: 150,
  scenario: `A Tuesday after the go-live. Brightmart is live in Production and ${OPS} has twelve reports: customers are charged twice, a ticket cannot be followed through the layers, the product pages go empty every ten minutes, a price list and a label push do not leave the private space, two partners are refused at the door, a colleague cannot deploy, the release pipeline is red, the tracking page is down after a release, and the payment provider threatens to suspend the live key. Each report belongs to a layer or to a platform setting, and each one has its evidence in another console. Find the real cause, fix it with the smallest change, prove it, and say how it is prevented. An emergency change covers the apps.`,
  start() {
    return STUDIO.start(inject(part16()))
  },
  steps: STEPS,
  why: 'A Production failure is read from the symptom to the cause, one console at a time. A retry that looks harmless in each layer multiplies across them, a payment is safe to repeat only with a key that comes from the business action, and a trace is only as good as the one setting that carries the correlation ID. A heap that is too small shows as a restart and not as an error of the flow. A private space needs a name and a route to reach the company network, and a static IP is the pair of addresses that a partner must hold, not the address of one call. A certificate chain, an IP list, a permission per environment and the scopes of a connected app are all checks that happen at the door, and each answers with a status that tells which one it was: no HTTP answer at all, 403 from a policy, 403 for a permission, 401 for a login. A release has a way back only when it was designed with one. Most of these causes are changes of configuration, credentials, access, network or version around the code. The fix is as small as the cause, it is done under a change and proved with the call or the run that failed, and the prevention is a check that runs all the time.',
  docs: 'https://docs.mulesoft.com/cloudhub-2/ps-config-fw-rules',
  solve(start) {
    const sup = start.apis.find((a) => a.assetId === SUPPLIER && a.env === PRD)
    const seenKeys = [
      'inbox', 'logsearch', `logsearch:${TICKET_CID}`, `logsearch:${CHECK_CID}`, 'access:audit', 'access:users', 'access:ci', 'access:connected-apps', `ps:${SPACE}`, `api:${sup.id}`,
      ...[WEB, ORD, PAY, CAT, PO, CARR, PARTNER, SHIP].map((n) => `logs:${n}`),
      ...[PAY, CAT].map((n) => `dash:${n}`), `replicas:${CAT}`, ...[ORD, WEB, SHIP].map((n) => `history:${n}`),
    ]
    let s = seenKeys.reduce((x, k) => mark(x, k), start)
    const client = (x, name) => x.clients.find((c) => c.name === name)
    const send = (x, app, name, path, method = 'GET', body = '', extra = {}) => {
      const c = client(x, name)
      return callApi(x, { env: PRD, app, method, path, body, client: c.name, clientId: c.clientId, clientSecret: c.clientSecret, ...extra }).state
    }
    // 1. the retry storm
    s = setProps(s, ORD, { props: { 'payments.retry.max': '3', 'payments.retry.waitMs': '2000' } })
    s = setProps(s, WEB, { props: { 'orders.retry.max': '0' } })
    s = advance(s, 3 * MINUTE)
    // 2. the double payment
    s = setProps(s, PAY, { props: { 'idempotency.enabled': 'true' } })
    s = setProps(s, ORD, { props: { 'payments.idempotency.header': 'Idempotency-Key' } })
    s = send(s, PAY, 'brightmart-process-apps', '/refunds', 'POST', '{"paymentId":"PAY-9102","amount":25.00,"reason":"duplicate"}')
    // 3. the trace
    s = setProps(s, ORD, { props: { 'http.correlation': 'AUTO' } })
    s = advance(s, 2 * MINUTE)
    s = send(s, WEB, WEB_CLIENT, '/checkout', 'POST', '{"orderId":"O-7723","cartId":"K-55","customerId":"C-7","payment":"card","lines":[{"sku":"H-100","qty":2}]}', { cid: CHECK_CID })
    s = STUDIO.solve(s)
    // 4. the catalog memory
    s = setProps(s, CAT, { props: { 'catalog.refresh.pageSize': '1000' } })
    // 5 and 6. the private space
    s = addInternalDomain(s, SPACE, DNS_DOMAIN, DNS_SERVERS).state
    s = addVpnRoute(s, SPACE, 'brightmart-dc-vpn', ERP_NET).state
    s = sendMail(s, BAYLINE_CONTACT, `Static IPs of Brightmart for api.bayline.example`, `Please allowlist ${STATIC_IPS.join(' and ')}.`)
    // 7. the trust store
    s = send(s, PARTNER, PARTNER_CLIENT, '/catalog/H-100')
    s = setProps(s, PARTNER, { props: { 'tls.truststore': TRUST_NEW }, secrets: { 'tls.truststore.password': TRUST_PASSWORD_NEW } })
    // 8. the allowlist
    const api = s.apis.find((a) => a.id === sup.id)
    s = setApi(s, sup.id, { policies: api.policies.map((p) => (p.type === 'ip-allow' ? { ...p, settings: { ...p.settings, list: `${p.settings.list}, ${NW_RANGE}` } } : p)) })
    s = addApiAlert(s, sup.id, { name: 'Policy violations of the supplier API', severity: 'Critical', type: 'Policy Violation', policy: 'Any', atLeast: 1, periods: 1, period: 1, recipients: 'supplier-owners@brightmart.example' })
    // 9. the permission of Ines
    s = grant(s, `team:${TEAM}`, 'Runtime Manager Developer', 'ecom', PRD)
    s = checkAccess(s, INES, 'Manage Applications', PRD, 'ecom').state
    // 10. the scopes of the pipeline
    const cicd = accessOf(s).apps.find((a) => a.name === CICD)
    s = addScopes(s, cicd.clientId, [{ scope: 'Runtime Manager: Manage Applications', bg: 'ecom', env: PRD }])
    s = runPipeline(s)
    // 11. the release
    s = send(s, WEB, WEB_CLIENT, TRACK_PATH)
    s = finishDeploys(rollbackApp(s, SHIP, 1).state)
    s = advance(s, 16 * MINUTE)
    s = toReview(s, CHANGE).state
    return lighten(closeTicket(s, CHANGE, 'Successful with issues', 'Eleven causes: the retries of two layers, the missing idempotency key, the correlation setting NEVER, the heap of the catalog refresh, the missing DNS domain and route of the private space, the second static IP, the new root of Driftwood, the old range of Northwind, the removed deploy role of the team, the cut scope of the pipeline app and release 1.6.0 of shipments-prc-api. Each fixed with the smallest change and proved. Prevention: one retrying layer, business keys, probes, resource alerts, a register of certificates and allowlists, tested scopes, canary releases.').state)
  },
  answers: ANSWERS,
}

export const LABS = [lab]
