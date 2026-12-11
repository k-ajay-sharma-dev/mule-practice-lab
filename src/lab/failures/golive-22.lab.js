// The guided lab p-golive-22: Production failures of the HR, service, commerce, healthcare and cloud systems. See platform-labs.js
// for the shape of a lab.
//
// It starts from the solved state of part 24 (everything live in Production, built lazily from golive.lab.js) and puts one bad
// morning on top of it: twelve failures in seven System APIs (Workday, ServiceNow, Dynamics 365, Shopify, Epic, HL7, AWS), five of
// them hiding behind another one. The causes are in the systems behind the System APIs, so each is found in the console of its system.
import { advance, appNamed, endpointOf, mark, MINUTE, runNow } from '../platform.js'
import { ask, call, OPS } from '../platform-kit.js'
import { sideView } from '../platform-sides.js'
import { activatePending, changeEmail, editIsu, setPasswordRules } from '../platform-workday.js'
import { groupId, saveAcl, saveRateRule, updateSelected } from '../platform-servicenow.js'
import { addKey, addSecret, deleteKey, removeSecret, setNotify } from '../platform-msgraph.js'
import { API_VERSION, createSubscription, revealToken } from '../platform-shopify.js'
import { setAppScopes } from '../platform-epic.js'
import { putPolicy } from '../platform-aws.js'
import { closeTicket, toReview } from '../platform-release.js'
import { LABS as GOLIVE } from './golive.lab.js'
import {
  AWS, AWS_BUCKET, AWS_POLICY, AWS_USER, CHANGE, DYN, DYN_BAD_KEY, DYN_KEY, editApp, EPIC, EPIC_KID, EPIC_OBS, HL7, inject, lighten, PRD, SHB, SN, SN_ACL, SN_ACL2, SN_USER, WD, WD_ISU, WD_TOUCHED,
} from './golive-22/base.js'
import { alertsClear, closed, dynRegId, mine, SN_TEST, STUDIO, shopApp, windowEnd } from './golive-22/checks.js'
import { aws, epic, hl7 } from './golive-22/ch-care.js'
import { dynamics, shopify } from './golive-22/ch-crm.js'
import { reports, servicenow, workday } from './golive-22/ch-hr.js'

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
    how: 'Move the clock 6 minutes. Monitoring, Alerts, Production: the alerts of the seven System APIs of this lab are OK again.',
    done: alertsClear,
  },
  ask(
    'What would have found most of these first',
    'Twelve causes in one morning: two credentials that ended, a clean-up of an exempt list, a security change nobody activated, a rate rule, a field ACL, a replaced Dataverse key, a reinstall of a Shopify app, a stale kid, a registration that lost a scope, a slow receiver and a typo in a policy. What do they have in common, and what catches them early?',
    [
      'They are all bugs in the Mule code, so write more MUnit tests',
      'They are random, nothing helps',
      'They are changes of configuration, credentials or access made in the systems behind the System APIs, by people and teams who could not see what depends on them. A calendar of the expiry dates, a change note that names the apps behind a setting, an alert per feed on errors and on silence, and a test transaction through each system every few minutes would have shown each of them within minutes',
      'They all happen at night, so freeze all changes at night',
    ],
    2,
    'The code was not touched. Each cause sits in a system that another team runs, and each one is quiet: a field that comes back empty, a 201 that drops a value, a feed that does not call. A check that follows the business path, and an owner for every credential and every expiry date, find them first.',
  ),
  {
    title: 'Close the emergency change with the review',
    how: `Change board, ${CHANGE}, Move to Review. Close code Successful with issues. Close notes: the twelve causes in short, the fix of each, and one prevention for each (at least 60 characters). Close change.`,
    done: closed,
  },
]

const STEPS = [...reports, ...workday, ...servicenow, ...dynamics, ...shopify, ...epic, ...hl7, ...aws, ...closing]
const ANSWERS = Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask))

// an engine function that works on the Production side of a system: state in, state out
const onPrd = (s, fn) => sideView(fn(sideView(s, PRD)), PRD)

const lab = {
  id: 'p-golive-22',
  group: 'Brightmart go-live',
  title: 'Go-live part 30: Production failures of the HR, service, commerce, healthcare and cloud systems',
  minutes: 150,
  scenario: `A bad Friday morning after the go-live. Brightmart is live in Production and ${OPS} has seven reports: the worker feed of HR stopped, the warehouse alerts reach ServiceNow without a team and then not at all, no customer change reaches Dynamics 365, no Shopify order reaches the order system, the care roster of Bayview Health is empty, the LIS shows every admission twice and the proofs of delivery are not archived in S3. The causes sit in the systems behind the System APIs, each owned by another team. Find each one in the console of its own system, fix it with the smallest change, prove it, and say how it is prevented. An emergency change covers the apps. Five of the causes hide behind another one: the first fix shows the second.`,
  start() {
    return STUDIO.start(inject(part16()))
  },
  steps: STEPS,
  why: 'A System API holds the connection and the credential of one system, so when a feed stops the evidence is in two places: the log of the System API, which says what call failed and with what status, and the console of the system behind it, which says why it refused. A 401 with a reason in the signons (an expired password, an expired secret, an unknown kid) is a credential. A 429 is a limit that someone set. A 201 or 200 with a missing value is a security rule that filters without an error: the ACL of a field, a domain that was never activated, a scope the registration lost. Silence with no error is a subscription that is gone, and copies are a sender that retried because the answer came late. Most causes of a morning like this are changes made outside the code by another team. The fix is as small as the cause, it is done under a change, and it is proved on the system. The prevention is a calendar of expiry dates, an alert per feed on errors and on silence, and a test transaction through each system.',
  docs: 'https://docs.mulesoft.com/runtime-manager/monitoring',
  solve(start) {
    const regId = dynRegId(start)
    const keys = ['inbox', `logs:${WD}`, 'wd:signons', 'wd:isu', 'wd:groups', `logs:${SN}`, 'snow:tx', 'snow:rate', 'snow:list:incident', 'snow:acl', `logs:${DYN}`, `msgraph:app:${regId}`, 'msgraph:log', 'msgraph:table:account', 'shopify:orders', `shopify:webhooks:${shopApp(start).id}`, `logs:${EPIC}`, 'epic:tokens', 'hl7:lis', 'hl7:retry', 'hl7:interfaces', `logs:${AWS}`, 'aws:event:AccessDenied', `aws:iam:user:${AWS_USER}`, 'aws:iam:simulator']
    let s = keys.reduce((x, k) => mark(x, k), start)
    s = call(s, 'shopify-orders-sys-api', null, '/orders').state
    // Workday: the password, the exemption, the app, then the pending change and the three workers
    const password = 'Feed-Prd-Pass-1228'
    s = onPrd(s, (x) => editIsu(x, WD_ISU, { password, requireNew: false }).state)
    s = onPrd(s, (x) => setPasswordRules(x, { exempt: [...x.workday.rules.exempt, WD_ISU] }).state)
    s = editApp(s, WD, { secrets: { 'workday.password': password } })
    s = advance(s, 16 * MINUTE)
    s = onPrd(s, (x) => activatePending(x, `${CHANGE}: activate the pending security policy change of the feed group`).state)
    for (const id of WD_TOUCHED) s = onPrd(s, (x) => changeEmail(x, id, x.workday.workers[id].email).state)
    s = advance(s, 16 * MINUTE)
    // ServiceNow: a rule for the user, the ACLs, the incidents and one alert end to end
    s = onPrd(s, (x) => saveRateRule(x, { name: 'Warehouse alert bridge', type: 'User', who: SN_USER, limit: 300, active: true }).state)
    s = advance(s, 4 * MINUTE)
    for (const id of [SN_ACL, SN_ACL2]) s = onPrd(s, (x) => saveAcl(x, id, { roles: ['itil', 'sn_incident_write'] }).state)
    for (const [group, test] of [['Warehouse Systems', (r) => !String(r.correlation_id).startsWith('NET-')], ['Network', (r) => String(r.correlation_id).startsWith('NET-')]]) {
      const ids = mine(s).filter(test).map((r) => r.sys_id)
      s = onPrd(s, (x) => updateSelected(x, 'incident', ids, { assignment_group: groupId(x.servicenow, group) }).state)
    }
    s = call(s, SN, null, '/alerts', 'POST', JSON.stringify({ key: SN_TEST, ci: 'WMS-APP-01', summary: 'Dock door 7 sensor offline in Dublin', impact: '2' })).state
    // Dynamics: the secret, then the key
    const made = addSecret(s, regId, { desc: 'mule-production-2027', days: 180 })
    s = editApp(made.state, DYN, { secrets: { 'azure.clientSecret': made.result.value } })
    s = advance(s, 6 * MINUTE)
    const old = s.msgraph.apps.find((a) => a.appId === regId).secrets.find((x) => x.end <= s.clock)
    s = removeSecret(s, regId, old.id).state
    s = setNotify(s, regId, { days: 30, to: 'crm-integration@brightmart.example' }).state
    s = addKey(s, 'account', { name: DYN_KEY, cols: ['accountnumber'] }).state
    s = deleteKey(s, 'account', DYN_BAD_KEY).state
    s = advance(s, 8 * MINUTE)
    // Shopify: the subscription, then the new credentials
    const app = shopApp(s)
    s = onPrd(s, (x) => createSubscription(x, app.id, { topic: 'orders/create', address: `${endpointOf(appNamed(x, SHB, PRD))}/api/webhooks/shopify`, format: 'json', apiVersion: API_VERSION }).state)
    s = advance(s, 6 * MINUTE)
    s = onPrd(s, (x) => revealToken(x, app.id).state)
    s = editApp(s, SHB, { secrets: { 'shopify.apiSecret': shopApp(s).secret, 'shopify.accessToken': shopApp(s).token } })
    s = advance(s, 10 * MINUTE)
    // Epic: the kid in the project and in Production, then the scope on the registration
    s = STUDIO.solve(s)
    s = editApp(s, EPIC, { props: { 'epic.jwt.kid': EPIC_KID } })
    s = runNow(s, EPIC, 'patient-sync-flow')
    const reg = s.epic.apps.find((a) => a.prodId === appNamed(s, EPIC, PRD).props['epic.clientId'])
    s = setAppScopes(s, reg.clientId, [...reg.scopes, EPIC_OBS]).state
    // HL7: the ACK on receipt, before the index job runs again
    s = editApp(s, HL7, { props: { 'hl7.ackMode': 'ON_RECEIPT' } })
    // AWS: the prefix of the policy
    const doc = JSON.parse(s.aws.users[AWS_USER].policies[AWS_POLICY])
    for (const st of doc.Statement) if (st.Sid === 'WritePods') st.Resource = `arn:aws:s3:::${AWS_BUCKET}/pod/*`
    s = putPolicy(s, 'user', AWS_USER, AWS_POLICY, JSON.stringify(doc, null, 2)).state
    s = advance(s, 16 * MINUTE)
    s = advance(s, Math.max(0, windowEnd + 3 * MINUTE - s.clock))
    s = advance(s, 6 * MINUTE)
    s = toReview(s, CHANGE).state
    return lighten(closeTicket(s, CHANGE, 'Successful with issues', 'Twelve causes: the password of the Workday feed user and its exempt list, a Workday security change that was not activated, a rate rule and a field ACL of ServiceNow, an expired Entra secret and a wrong Dataverse key, a reinstalled Shopify app with new credentials, a stale kid and a scope of Epic, ACK timeouts of the HL7 intake and a typo in an S3 policy. Each one fixed with the smallest change and proved. Prevention: a calendar of expiry dates, an alert per feed, a change note per setting, a test transaction through each system.').state)
  },
  answers: ANSWERS,
}

export const LABS = [lab]
