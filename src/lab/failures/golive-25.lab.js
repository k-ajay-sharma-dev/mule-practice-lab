// The guided lab p-golive-25: Production failures of the capacity, the replicas and the signing keys. See platform-labs.js for the
// shape of a lab.
//
// It starts from the solved state of part 16 (everything live in Production, built lazily from golive.lab.js) and puts one
// bad day on top of it, the day before Black Friday: a replica of orders-sys-api that never becomes ready (and a second cause
// that its fix shows), a flash sale that overloads availability-prc-api and a plan that waits for vCores, an identity provider
// that rotated its signing key, and a release candidate that waits for vCores in Sandbox. The engine itself runs the replicas,
// the load model, the vCores of the environments (platform-replicas.js) and the token check (golive-25/pkgs.js).
import { addApiAlert, addMonAlert, addRmAlert, advance, at, callApi, finishDeploys, mark, MINUTE, restartApp } from '../platform.js'
import { ask, change, OPS } from '../platform-kit.js'
import { runLoadTest } from '../platform-capacity.js'
import { closeTicket, toReview } from '../platform-release.js'
import { AVAIL, CHANGE, DAY0, MOB, ORD_PRC, ORD_SYS, PRD, RETURNS, SBX, STOREOPS, inject, lighten, part16 } from './golive-25/base.js'
import { FORGED_CLIENT, JWKS_URL, MOB_CLIENT, OLD_CLIENT, PEAK, PROFILE, SAMPLE } from './golive-25/pkgs.js'
import { alertsClear, closed, mobApi, settleFacts } from './golive-25/checks.js'
import { replicas } from './golive-25/ch-replicas.js'
import { capacity } from './golive-25/ch-capacity.js'
import { token } from './golive-25/ch-token.js'
import { sandbox } from './golive-25/ch-sandbox.js'

const intro = {
  title: 'Read the reports of the day',
  how: 'Open the Inbox (the button at the top of the console, or the menu under Lab tools). Five mails came in between yesterday 14:05 and 09:22 from the Identity team, Digital, the Mobile app team and QA. Each chapter below takes one of them.',
  done: (s) => Boolean(s.seen?.inbox),
}

const closing = [
  {
    title: 'Let the alerts clear',
    how: 'Switch the environment back to Production (it is Sandbox after the release candidate). Move the clock 6 minutes. Monitoring, Alerts: the alert on the errors of orders-sys-api is OK again, and no replica of Production is not ready.',
    done: alertsClear,
  },
  ask(
    'What the five causes have in common',
    'Five causes in one day: a replica that never became ready, a node without DNS, a size that no longer fits the traffic, a budget of vCores that is used up and a pasted key. What do almost all of them share, and what catches them early?',
    [
      'They are bugs in the flows of the apps, so more MUnit tests for every flow and a code freeze before each sale would have stopped them',
      'They are random events of the platform, so the only protection is a bigger team on call and a faster pager at every hour of the day',
      'Each one is a number that was right when it was set and was never checked again: a pool, a size, an allocation, a key, a node. An alert on every one of them (a replica that is not ready, 5xx, a deployment that waits, 401) and a review of the numbers before each sale and after each rotation find them in minutes',
      'They only happen on the day before a sale, when the load is high, so no change at all in the week before it prevents them',
    ],
    2,
    'The code of the apps was fine in all five. What failed was a setting that depends on another number: the connections of a login, the vCores of an environment, the keys of a provider. Write the numbers down with the date that they must be looked at again, and watch each of them with an alert that does not need a customer to complain first.',
  ),
  ask(
    'Who owns the vCores',
    'Production ran out of vCores because of the leftovers of a load test, and the sale fix moved vCores around in Sandbox. Who should own the allocation, and how is a change to it made?',
    [
      'Each team takes the vCores it needs from the subscription when it needs them, because a team knows its load best and a central owner only slows it down',
      'The platform team owns the allocation of every environment. Each size change is a change request with the app, the size, the reason and the date to scale back, and the subscription shows the use of each environment to the board every week',
      'Finance owns the vCores, since they are bought, and a team asks finance for more each time a deployment stays Pending, with a price for each vCore',
      'Nobody owns it: the subscription is large enough, and a deployment that waits is a sign that the platform is slow and needs no further action',
    ],
    1,
    'A shared budget needs one owner and a visible use. A change request with a scale back date is what stops the leftovers of a test from living on for a week. Finance sees the bill, and a team that takes freely is the way the leftovers came to be.',
  ),
  {
    title: 'Close the emergency change with the review',
    how: `Change board, ${CHANGE}, Move to Review. Close code Successful with issues. Close notes: the five causes, the fix of each, and one prevention for each (at least 60 characters). Close change.`,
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
const STEPS = [intro, ...replicas, ...capacity, ...token, ...sandbox, ...closing].map(mixed)
const ANSWERS = Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask))

const lab = {
  id: 'p-golive-25',
  group: 'Brightmart go-live',
  title: 'Go-live part 33: Production failures of capacity, replicas and token rotation',
  minutes: 150,
  scenario: `The day before Black Friday. Brightmart is live in Production and ${OPS} has five reports: the scale-out of orders-sys-api for the sale does not give the capacity of three replicas, the flash sale of 09:00 overloads availability-prc-api, the mobile app is told that its session expired since 07:00, and the release candidate of QA waits in Sandbox. The causes sit in the replicas, the vCores of the environments and a signing key that the identity provider rotated: a replica in CrashLoopBackOff behind a status that says Running, a plan that waits for vCores, and a key pasted into a configuration. Find each cause in the console where its evidence is, fix it with the smallest change, prove it, and say how it is prevented. An emergency change covers the apps. Some causes hide behind others: the first fix shows the second.`,
  start() {
    return inject(part16())
  },
  steps: STEPS,
  // what the events and the newest log lines showed is kept as a fact once it was true (see checks.js)
  settle: settleFacts,
  why: 'The status of an app says Running while one of its replicas keeps failing: read the replicas, their restarts and their node, not the status. Every replica opens its own pool, so the connections of an app are the pool times the replicas, also while an update starts new replicas next to the old ones. A failure of one replica out of three points to the place where it runs, and only a redeploy places it again. An environment can use the vCores allocated to it and no more: a plan that needs more waits as Pending, the old replicas go on serving, and the first source of vCores is the waste of earlier tests, then the unused part of another environment, and only then more budget. A pasted public key works until the provider rotates its keys, and then every new token fails the signature check while tokens issued earlier pass until they expire, so the outage spreads slowly. Point the check at the JWKS URL, keep the cache time below the time between publication and first use, and check that bad tokens are still refused. Each of these is a number that was right when it was set: the prevention is an alert on each of them and a review of the numbers before each sale.',
  docs: 'https://docs.mulesoft.com/cloudhub-2/ch2-architecture',
  solve(start) {
    const keys = [
      'inbox', 'capacity', 'access:subscription', `dash:${AVAIL}`, `dash:${MOB}`, `dash:${ORD_SYS}`, `logs:${ORD_SYS}`, `logs:${AVAIL}`, `logs:${MOB}`,
      ...[ORD_SYS, AVAIL, ORD_PRC, RETURNS, STOREOPS].map((n) => `replicas:${n}`),
    ]
    let s = keys.reduce((x, k) => mark(x, k), start)
    const client = (x, name) => x.clients.find((c) => c.name === name)
    const send = (x, name, path = '/me/C-7') => {
      const c = client(x, name)
      return callApi(x, { env: PRD, app: MOB, method: 'GET', path, client: c.name, clientId: c.clientId, clientSecret: c.clientSecret }).state
    }
    const test = (x) => runLoadTest(x, { app: AVAIL, env: PRD, path: PROFILE.path, method: PROFILE.method, perMinute: PEAK, minutes: 10, sample: SAMPLE }, advance)
    const props = (x, name, patch) => change(x, name, { props: { ...x.apps.find((a) => a.name === name && a.env === x.env).props, ...patch } })
    // 1. the third replica of orders-sys-api: a restart does not help, the pools do
    s = settleFacts(finishDeploys(restartApp(s, ORD_SYS)))
    s = settleFacts(advance(s, 6 * MINUTE))
    s = settleFacts(props(s, ORD_SYS, { 'db.pool.max': '10' }))
    s = settleFacts(advance(s, 4 * MINUTE))
    // 2. the replica on the node without DNS: a redeploy places it again
    s = settleFacts(change(s, ORD_SYS, {}))
    s = settleFacts(advance(s, 6 * MINUTE))
    s = addRmAlert(s, { name: 'Replica not ready', severity: 'Critical', app: 'All', condition: 'Replica not ready', subject: 'Critical: Replica not ready', message: '', recipients: OPS })
    s = addMonAlert(s, { title: 'orders-sys-api failed in Production', resource: 'Application', name_: ORD_SYS, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: OPS })
    // 3. the flash sale: the load test fails, the plan waits for vCores, the leftovers of the load test make room
    s = settleFacts(test(s))
    s = settleFacts(change(s, AVAIL, { replicas: 4, vCores: 0.5 }))
    s = settleFacts(change(s, ORD_PRC, { replicas: 2, vCores: 0.2 }))
    s = settleFacts(advance(s, MINUTE))
    s = settleFacts(test(s))
    s = settleFacts(advance(s, 5 * MINUTE))
    s = addRmAlert(s, { name: 'Deployment failed or pending', severity: 'Critical', app: 'All', condition: 'Deployment failure', subject: 'Critical: Deployment failure', message: '', recipients: OPS })
    // 4. the key of the identity provider
    s = settleFacts(send(s, MOB_CLIENT))
    const mob = s.apps.find((a) => a.name === MOB && a.env === PRD)
    const { 'jwt.key': _old, ...secrets } = mob.secrets
    s = settleFacts(change(s, MOB, { props: { ...mob.props, 'jwt.keyOrigin': 'JWKS', 'jwt.jwksUrl': JWKS_URL, 'jwt.jwksTtl': '60' }, secrets }))
    s = settleFacts(advance(s, 10 * MINUTE))
    s = settleFacts(send(send(s, OLD_CLIENT), FORGED_CLIENT))
    s = settleFacts(advance(s, at(DAY0, 10, 40) - s.clock))
    s = addApiAlert(s, mobApi(s).id, { name: '401 on the mobile API', severity: 'Critical', type: 'Response Code', codes: [401], atLeast: 1, periods: 1, period: 1, recipients: OPS })
    // 5. the release candidate in Sandbox
    s = { ...s, env: SBX }
    s = settleFacts(change(s, RETURNS, { replicas: 2, vCores: 0.5 }))
    s = { ...s, env: PRD }
    s = toReview(s, CHANGE).state
    return lighten(settleFacts(closeTicket(s, CHANGE, 'Successful with issues', 'Five causes: the pools of three replicas above the connections of the login, a replica on a node without DNS, a size that did not fit the flash sale and Production with no vCores left, the pasted key of the identity provider, and the release candidate that waited in Sandbox. Each fixed with the smallest change and proved. Prevention: a replica not ready alert, an error alert, a deployment alert, a 401 alert, a review of sizes before each sale.').state))
  },
  answers: ANSWERS,
}

export const LABS = [lab]
