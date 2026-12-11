// The guided lab p-golive-18: Production failures of the live Brightmart landscape. See platform-labs.js for the shape of a lab.
//
// It starts from the solved state of part 24 (everything live in Production, built lazily from golive.lab.js) and puts one
// bad morning on top of it: six failures, each in another layer and system, two of them chained.
import { addMonAlert, advance, mark, MINUTE, setContract } from '../platform.js'
import { ask, call, OPS } from '../platform-kit.js'
import { addAcl } from '../platform-kafka.js'
import { knownHostsLine } from '../platform-systems.js'
import { closeTicket, toReview } from '../platform-release.js'
import { LABS as GOLIVE } from './golive.lab.js'
import {
  CHANGE, editApp, inject, lighten, K_CLUSTER, K_DLT, K_GROUP, K_TOPIC, K_USER, K_APP, LOY, LOY_KEY, LOY_PRD, MOBILE, MOBILE_CLIENT, ORD, orderBody, PARTNER_CLIENT, PAY, PAY_KEY, PAY_NEW, PROVE_ORDER, SFTP_APP, SFTP_HOST, WEB, WEB_CLIENT, WMS,
} from './golive-18/base.js'
import { alertsClear, closed, partnerApi, settleFacts, STUDIO } from './golive-18/checks.js'
import { steps as checkout } from './golive-18/ch-checkout.js'
import { partner, profile } from './golive-18/ch-channels.js'
import { events, stock } from './golive-18/ch-systems.js'

const saved = (s) => JSON.parse(JSON.stringify(s))
let SOLVED = null
// part 24 solved, played once: the first start of the lab takes a few seconds
const part16 = () => {
  if (!SOLVED) {
    const l = GOLIVE.find((x) => x.id === 'p-golive-16')
    SOLVED = saved(l.solve(saved(l.start())))
  }
  return SOLVED
}

const closing = [
  {
    title: 'Let the alerts of the morning clear',
    how: 'Move the clock 6 minutes. Monitoring, Alerts, Production: the alerts of orders-prc-api, customers-prc-api, warehouse-events-sys-api and stock-files-sys-api are OK again.',
    done: alertsClear,
  },
  ask(
    'What would have found most of these first',
    'Six causes in one morning: a retired key, a timeout from a hotfix, a test address in Production, a revoked right on a dead letter topic, a tier of a contract and a host key. What do four of the six have in common, and what catches them early?',
    [
      'They are all bugs in the Mule code, so write more MUnit tests',
      'They are changes of configuration or of a credential made outside the code, by people or partners. Per environment files checked in the pipeline, an alert on errors for every app, and a synthetic test order every few minutes that goes through the whole path would have shown each of them within minutes',
      'They are random, nothing helps',
      'They happen only at night, so freeze all changes at night',
    ],
    1,
    'Code is tested, but configuration and credentials change underneath it. The defence is the same for all: keep values in version control, check them before they ship, and watch the business path with a test that runs all the time and an alert for every app.',
  ),
  {
    title: 'Close the emergency change with the review',
    how: `Change board, ${CHANGE}, Move to Review. Close code Successful with issues. Close notes: the six causes, the fix of each, and one prevention for each (at least 60 characters). Close change.`,
    done: closed,
  },
]

const STEPS = [...checkout, ...profile, ...events, ...partner, ...stock, ...closing]
const ANSWERS = Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask))

const lab = {
  id: 'p-golive-18',
  group: 'Brightmart go-live',
  title: 'Go-live part 26: Production failures of the live landscape',
  minutes: 120,
  scenario: `A bad Thursday morning after the go-live. Brightmart is live in Production and ${OPS} has six reports and five alerts: customers cannot place an order on the web shop, the profile screen of the mobile app is empty, some orders never reach the Dublin pick screens, a wholesale partner gets quota errors, and a stock file of the supplier is not loaded. The Digital team, the Warehouse and the partners each tell their own story. Find the real cause of each one in the console where its evidence is, fix it with the smallest change, prove it, and say how it is prevented. An emergency change covers the apps. Two of the causes are chained: the first fix shows the second.`,
  start() {
    return STUDIO.start(inject(part16()))
  },
  steps: STEPS,
  // what the API client answered and what the dashboards showed is kept as a fact once it was true (see checks.js)
  settle: settleFacts,
  why: 'A Production failure is read from the outside in: the symptom of a channel, the Experience API that passes on an error, the Process API whose log names the call that broke, the System API that holds the credential or the address, and the system behind it. At each layer one piece of evidence tells which way to look next: a status (401 is an answer, a timeout is a caller that gave up), the lag of one partition against all, the one client that is refused, the host in an error. Most of the causes of a morning like this are not code but configuration and credentials that changed under it: a rotated key, a value copied from the wrong environment, a revoked right, a tier, a host key. The fix is as small as the cause, it is done under a change, and it is proved with the call that failed. The prevention is a check, an alert per app and a test order that runs all the time.',
  docs: 'https://docs.mulesoft.com/runtime-manager/monitoring',
  solve(start) {
    const seen = ['inbox', `logs:${ORD}`, `logs:${PAY}`, `dash:${WMS}`, `history:${ORD}`, 'visualizer', `logs:${LOY}`, `history:${LOY}`, `kafka-group:${K_GROUP}`, `kafka:${K_CLUSTER}`, `kafka-topic:${K_TOPIC}`, `kafka-topic:${K_DLT}`, `logs:${K_APP}`, `logs:${SFTP_APP}`, `server:${SFTP_HOST}`]
    let s = seen.reduce((x, k) => mark(x, k), start)
    const api = partnerApi(s)
    s = mark(mark(s, `api:${api.id}`), `dash:${api.id}`)
    const client = (x, name) => x.clients.find((c) => c.name === name)
    const web = (x) => call(x, WEB, client(x, WEB_CLIENT), '/checkout', 'POST', orderBody(PROVE_ORDER)).state
    const me = (x) => call(x, MOBILE, client(x, MOBILE_CLIENT), '/me/C-7').state
    // the checkout fails, the key is replaced, the timeout shows
    s = me(web(s))
    s = editApp(s, PAY, { secrets: { [PAY_KEY]: PAY_NEW } })
    s = web(advance(s, 2 * MINUTE))
    // the timeout of the hotfix, in Production and in the project
    s = editApp(s, ORD, { props: { 'http.timeout': '6000' } })
    s = web(advance(s, 2 * MINUTE))
    s = addMonAlert(s, { title: 'payments-sys-api failed in Production', resource: 'Application', name_: PAY, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: 'payments-oncall@brightmart.example' })
    // the loyalty address
    s = editApp(s, LOY, { props: { [LOY_KEY]: LOY_PRD } })
    s = me(advance(s, 2 * MINUTE))
    // the dead letter topic
    s = addAcl(s, K_CLUSTER, { principal: K_USER, resource: 'TOPIC', name: K_DLT, pattern: 'LITERAL', operation: 'WRITE', permission: 'ALLOW', host: '*' }).state
    s = advance(s, 3 * MINUTE)
    // the tier of the partner
    s = setContract(s, api.id, PARTNER_CLIENT, { tier: 'Gold', status: 'approved' })
    s = advance(s, 3 * MINUTE)
    // the host key
    s = editApp(s, SFTP_APP, { props: { 'sftp.knownHosts': knownHostsLine(SFTP_HOST, s.systems.servers[SFTP_HOST]) } })
    s = advance(s, 2 * MINUTE)
    s = STUDIO.solve(s)
    s = advance(s, 6 * MINUTE)
    s = toReview(s, CHANGE).state
    return lighten(closeTicket(s, CHANGE, 'Successful with issues', 'Six causes: the retired key of Tidewater Pay, the timeout of the hotfix, the Sandbox address of loyalty, the ACL of the dead letter topic, the Bronze tier of Driftwood and the new SFTP host key. Each one fixed with the smallest change and proved. Prevention: configuration per environment checked in the pipeline, an alert per app, a test order every few minutes.').state)
  },
  answers: ANSWERS,
}


export const LABS = [lab]
