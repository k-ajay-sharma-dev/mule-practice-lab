// The guided lab p-golive-30: the returns and customer service go-live. See platform-labs.js for the shape of a lab.
//
// It starts from the solved state of part 24 with the six apps of the business area taken out (golive-30/base.js). The
// learner builds each one in Studio (golive-30/studio.js), deploys it to Sandbox, has the pipeline set the secrets from Key
// Vault, proves it, and takes all six to Production under a change.
import { addMonAlert, callApi, deployApp, finishDeploys, jarsOf, mark } from '../platform.js'
import { ask } from '../platform-kit.js'
import { closeTicket, newTicket, playApprovers, requestApproval, startImplement, toReview } from '../platform-release.js'
import { deploySecrets } from '../brightmart-secrets.js'
import {
  allDeployed, APPS, clientOf, CUSTOMER_MAIL, fromVault, hit, jarName, mails, OPS, PLACEHOLDER, PRC, PRD, PROCESS_CLIENT,
  propsFor, RETURN_BODY, SBX, secretsFor, sheetOf, start, SYS,
} from './golive-30/base.js'
import { built, buildApp, withProjects } from './golive-30/studio.js'

const TABLET = 'Store Tablet'
const MOBILE = 'Brightmart Mobile App'
const WEEK = 3 * 24 * 3600000
const CUSTOMER_PATH = /^\/customers\/C-7$/
const PROFILE_PATH = /^\/me\/C-7$/
const RETURNS_PATH = /^\/returns$/
const RETURN_SUBJECT = /return for order O-2001/i

const seen = (s, key) => Boolean(s.seen?.[key])

// ---------- the facts the steps read ----------

const customerProof = (s) => hit(s, 'customers-sys-api', SBX, 'GET', CUSTOMER_PATH, 200) && seen(s, 'sf:accounts')
const loyaltyProof = (s) => hit(s, 'loyalty-sys-api', SBX, 'GET', /^\/members\/C-7$/, 200) && hit(s, 'loyalty-sys-api', SBX, 'POST', /^\/points$/, 201)
const mailProof = (s) => hit(s, 'notifications-sys-api', SBX, 'POST', /^\/emails$/, 202) && mails(s, /Welcome/i).length > 0 && seen(s, `mail:${CUSTOMER_MAIL}`)
const profileProof = (s, env) => hit(s, 'mobile-app-exp-api', env, 'GET', PROFILE_PATH, 200, MOBILE) && hit(s, 'customers-prc-api', env, 'GET', /^\/customers\/C-7\/profile$/, 200)
const returnProof = (s, env) => hit(s, 'store-tablet-exp-api', env, 'POST', RETURNS_PATH, [201, 202], TABLET) && hit(s, 'returns-prc-api', env, 'POST', RETURNS_PATH, [201, 202])

const ticketOfApps = (s) => (s.release?.tickets ?? []).find((t) => (t.env ?? PRD) === PRD && APPS.every((a) => t.cis.includes(a)))
const approved = (s) => ['Scheduled', 'Implement', 'Review', 'Closed'].includes(ticketOfApps(s)?.state)
const alerted = (s, name) => s.monAlerts.some((x) => x.enabled && x.env === PRD && x.resource === 'Application' && x.name_ === name && x.metric === 'Message Error Count' && String(x.recipients ?? '').toLowerCase().includes(OPS))

// ---------- the steps ----------

const studioStep = (app, how) => ({
  title: `Build ${app} in Studio`,
  how: `Open Anypoint Studio from the console menu, choose the project ${app} in the Task tab and do its lines: configuration files, flows, error handling, logging and one MUnit test. Run, Run As, MUnit Test until it is green. Then Project, Team, Commit and Push. ${how}`,
  done: (s) => built(s, app),
})

const deployHow = (env, names) => `Switch the environment to ${env}. Runtime Manager, Deploy application, for each of ${names.join(', ')}: Application Name the app name, Application File the jar of Studio (${names.map(jarName).join(', ')}), 1 replica, 0.1 vCores. Properties, Text view: paste the lines of the app with your IDs (API Manager, ${env}, shows the API Instance ID; Exchange, My applications, the Client ID of ${PROCESS_CLIENT}; API Manager, Environment information, the environment Client ID). Make the lines under # protected protected properties and leave their value ${PLACEHOLDER}: the pipeline replaces it in the next step, so you never type a secret. Deploy. API Manager shows each instance Active.`

const steps = [
  {
    title: 'Read what Customer Service needs',
    how: 'Open the Inbox (the button at the top of the console, or the menu under Lab tools). Two mails: what the business needs, and the plan of the lead with the six apps.',
    done: (s) => seen(s, 'inbox'),
  },
  ask(
    'Why three layers',
    'A return needs the order, the customer, the warehouse, the payment and a mail. Why is it built as returns-prc-api on top of five System APIs, and not as one app that talks to all five systems?',
    [
      'One app cannot hold more than one connector, so every system needs its own application',
      'Each System API owns one system and its password, so only it changes when the system changes, and others (checkout, the mobile app) reuse it. The Process API only holds the order of the business steps',
      'Three layers make every call faster, because the traffic is split over more applications',
      'It is only a naming habit, and one app with all the logic would be the better design here',
    ],
    1,
    'This is API-led connectivity. System APIs unlock one system each, Process APIs put them together into a business process, Experience APIs give each channel (tablet, mobile app) what it needs.',
  ),
  studioStep('customers-sys-api', 'This is version 2 of the customer API. It reads the customer from Salesforce.'),
  studioStep('customers-sys-api-v1', 'This is the old version 1 of the same API. It reads the same Salesforce, but returns-prc-api expects its old field names.'),
  studioStep('loyalty-sys-api', 'It is the only app that talks to the loyalty platform.'),
  studioStep('notifications-sys-api', 'It is the only app that sends mail and text messages.'),
  {
    title: 'Deploy the four System APIs to Sandbox',
    how: deployHow(SBX, SYS),
    code: sheetOf(SYS, SBX),
    done: (s) => allDeployed(s, SYS, SBX),
  },
  {
    title: 'Let the pipeline set their secrets from Key Vault',
    how: `Open GitHub, Secrets (Deploy secrets from Key Vault). Environment Sandbox, Deploy all applications. The run reads brightmart-kv as brightmart-cicd, sets the protected properties and restarts the apps. Read its log: it shows names and versions, never values. Azure Key Vault shows where the secrets live.`,
    done: (s) => fromVault(s, SYS, SBX),
  },
  {
    title: 'Prove customers-sys-api against Salesforce',
    how: `API client, environment Sandbox: customers-sys-api as ${PROCESS_CLIENT}, GET /customers/C-7: 200 with name, mail address and salesforceId. Then open Salesforce, Accounts, and find the same customer (Mara Quinn, number C-7). Her record there is what your flow read.`,
    done: (s) => customerProof(s),
  },
  {
    title: 'Prove that customers-sys-api-v1 answers the old way',
    how: `API client, environment Sandbox: customers-sys-api-v1 as ${PROCESS_CLIENT}, GET /customers/C-7: 200 with id, fullName and email. Version 2 gave the same person as customerId, name, email and segment. The names differ, so a consumer cannot switch without a change in its mapping.`,
    done: (s) => hit(s, 'customers-sys-api-v1', SBX, 'GET', CUSTOMER_PATH, 200),
  },
  {
    title: 'Prove loyalty-sys-api',
    how: `API client, loyalty-sys-api as ${PROCESS_CLIENT}: GET /members/C-7 gives tier and points. Then POST /points with {"customerId":"C-7","added":25}: 201. Monitoring or Visualizer shows both requests.`,
    done: (s) => loyaltyProof(s),
  },
  {
    title: 'Prove notifications-sys-api in the mail server',
    how: `API client, notifications-sys-api as ${PROCESS_CLIENT}: POST /emails with {"email":"${CUSTOMER_MAIL}","orderId":"O-2001","subject":"Welcome to Brightmart"}: 202. Then Mail server, Mail, the mailbox ${CUSTOMER_MAIL}: the mail is there, sent from no-reply@brightmart.example.`,
    done: (s) => mailProof(s),
  },
  studioStep('customers-prc-api', 'It puts the Salesforce customer and the loyalty member together.'),
  studioStep('returns-prc-api', 'It runs the whole return, and it still calls customers-sys-api v1.'),
  {
    title: 'Deploy the two Process APIs to Sandbox',
    how: deployHow(SBX, PRC),
    code: sheetOf(PRC, SBX),
    done: (s) => allDeployed(s, PRC, SBX),
  },
  {
    title: 'Let the pipeline set the secrets of the Process APIs',
    how: 'GitHub, Secrets, Environment Sandbox, Deploy all applications. The client secret of each Process API and the environment secret come from the vault. Without them their calls are refused with 401.',
    done: (s) => fromVault(s, PRC, SBX),
  },
  {
    title: 'The mobile app shows a profile in Sandbox',
    how: `API client, Sandbox: mobile-app-exp-api as ${MOBILE}, GET /me/C-7: 200 with tier and points. The request goes through customers-prc-api to Salesforce and to the loyalty platform. Open Visualizer, choose customers-prc-api and see the two System APIs behind it.`,
    done: (s) => profileProof(s, SBX) && seen(s, 'vis:customers-prc-api'),
  },
  {
    title: 'A return at the store in Sandbox',
    how: `API client: store-tablet-exp-api as ${TABLET}, POST /returns with ${RETURN_BODY}: 201 with a return number. The status REFUND_PENDING means the money has not reached the card yet. Then Mail server, the mailbox ${CUSTOMER_MAIL}: "Your return for order O-2001 is registered". Then Runtime Manager, returns-prc-api, Logs.`,
    done: (s) => returnProof(s, SBX) && mails(s, RETURN_SUBJECT).length > 0 && seen(s, `mail:${CUSTOMER_MAIL}`) && seen(s, 'logs:returns-prc-api'),
  },
  ask(
    'The payment company does not answer',
    'In your returns flow the refund call sits in a Try with On Error Continue. The payment company times out during a return. What happens, and why is that right?',
    [
      'The whole return fails with 500, so the staff member does it again later and the goods are booked a second time',
      'The flow ignores it and tells the customer the money is back, because an error that is continued counts as success',
      'The goods are taken back and booked, the answer says REFUND_PENDING and the money follows later. The return is not lost, and the customer is never told that money came back when it did not',
      'Mule retries the refund forever inside the same request until the payment company answers',
    ],
    2,
    'Choose per call whether an error should stop the process. Reading the order is essential, so it fails the request. Money and mail can follow later, so they are recorded as pending and the request goes on.',
  ),
  {
    title: 'Raise the change for Production',
    how: `Change and release, Change board, New change. Type Normal, Environment Production, a short description, implementation, test and backout plans, a planned window that starts now and ends in three days, a rollback window of 30 minutes, configuration items ${APPS.join(', ')}. Request approval, Run the approvers (lab), Start implementation.`,
    done: (s) => approved(s),
  },
  {
    title: 'Deploy the four System APIs to Production',
    how: deployHow(PRD, SYS),
    code: sheetOf(SYS, PRD),
    done: (s) => allDeployed(s, SYS, PRD),
  },
  {
    title: 'Deploy the two Process APIs to Production',
    how: deployHow(PRD, PRC),
    code: sheetOf(PRC, PRD),
    done: (s) => allDeployed(s, PRC, PRD),
  },
  {
    title: 'The pipeline sets the Production secrets',
    how: 'GitHub, Secrets, Environment Production, Deploy all applications. Production reads its own secrets (names ending -prd), so a Sandbox secret can never reach it.',
    done: (s) => fromVault(s, SYS, PRD) && fromVault(s, PRC, PRD),
  },
  {
    title: 'Prove both journeys in Production',
    how: `Switch to Production. API client: mobile-app-exp-api as ${MOBILE}, GET /me/C-7: 200. store-tablet-exp-api as ${TABLET}, POST /returns with ${RETURN_BODY}: taken. The mailbox of the customer now has a second return mail, from the Production app.`,
    done: (s) => profileProof(s, PRD) && returnProof(s, PRD) && mails(s, RETURN_SUBJECT).length > 1,
  },
  {
    title: 'Hypercare: watch the six apps',
    how: `Monitoring, Alerts, Create Alert in Production for each of ${APPS.join(', ')}: Resource Application, Metric Message Error Count, Above 0 for 1 minute, Severity High, Recipients ${OPS}.`,
    done: (s) => APPS.every((a) => alerted(s, a)),
  },
  ask(
    'The old customer API',
    'returns-prc-api still calls customers-sys-api v1, which is deprecated and retires on 31 January 2027. Version 1 answers id, fullName and email. Version 2 answers customerId, name, email, segment and consent. What is the right next step?',
    [
      'Plan the move of returns-prc-api to v2: v2 answers name where v1 answers fullName, so map the field, test it, release it, then check in Visualizer that nothing calls v1 before it is switched off',
      'Switch v1 off on the day and see which calls fail, because then every consumer shows itself',
      'Copy v1 into returns-prc-api, so that the returns app does not depend on another app any more',
      'Keep v1 running forever, since it works and a working app costs nothing to keep',
    ],
    0,
    'Version 1 still runs because a consumer that reads fullName would break on version 2. To move, the returns team asks for access to version 2, points the property customers-sys-v1.url at it, maps the new names and tests. A deprecated version has a date, an owner per consumer and a proof that nobody calls it before it goes.',
  ),
  {
    title: 'Close the change',
    how: 'Change board, your change, Move to Review. Close code Successful. Close notes: what went live and what is watched (at least 60 characters). Close change.',
    done: (s) => {
      const t = ticketOfApps(s)
      return t?.state === 'Closed' && /^Successful/.test(t.closeCode) && String(t.closeNotes ?? '').trim().length >= 60
    },
  },
]

// ---------- the solution ----------

const ok = (r) => {
  if (r.errors?.length) throw new Error(r.errors.join(' '))
  return r.state
}
function deploy(s, name, env) {
  const file = jarsOf(s).find((j) => j.pkg === name && j.jar === jarName(name))
  return finishDeploys(ok(deployApp(s, { ...file, name, replicas: 1, vCores: 0.1, props: propsFor(s, name, env), secrets: secretsFor(name) })))
}
const send = (s, env, app, client, method, path, body) => {
  const c = clientOf(s, client)
  return callApi(s, { env, app, method, path, body, client: c.name, clientId: c.clientId, clientSecret: c.clientSecret }).state
}

function solve(first) {
  let s = mark(first, 'inbox')
  for (const app of APPS) s = buildApp(s, app)
  s = { ...s, env: SBX }
  for (const app of SYS) s = deploy(s, app, SBX)
  s = deploySecrets(s, { env: SBX }).state
  s = send(s, SBX, 'customers-sys-api', PROCESS_CLIENT, 'GET', '/customers/C-7')
  s = mark(s, 'sf:accounts')
  s = send(s, SBX, 'customers-sys-api-v1', PROCESS_CLIENT, 'GET', '/customers/C-7')
  s = send(s, SBX, 'loyalty-sys-api', PROCESS_CLIENT, 'GET', '/members/C-7')
  s = send(s, SBX, 'loyalty-sys-api', PROCESS_CLIENT, 'POST', '/points', '{"customerId":"C-7","added":25}')
  s = send(s, SBX, 'notifications-sys-api', PROCESS_CLIENT, 'POST', '/emails', `{"email":"${CUSTOMER_MAIL}","orderId":"O-2001","subject":"Welcome to Brightmart"}`)
  for (const app of PRC) s = deploy(s, app, SBX)
  s = deploySecrets(s, { env: SBX }).state
  s = send(s, SBX, 'mobile-app-exp-api', MOBILE, 'GET', '/me/C-7')
  s = send(s, SBX, 'store-tablet-exp-api', TABLET, 'POST', '/returns', RETURN_BODY)
  for (const key of ['vis:customers-prc-api', `mail:${CUSTOMER_MAIL}`, 'logs:returns-prc-api']) s = mark(s, key)
  // the change for Production
  const made = newTicket(s, {
    type: 'Normal', short: 'Returns and customer service go live', risk: 'Moderate',
    impl: 'Deploy the four System APIs, then the two Process APIs, then set the secrets with the pipeline.',
    test: 'A profile in the mobile app and a return at a store, with the mail.',
    backout: 'Stop the new apps. The tablet goes back to booking returns by hand.',
    start: s.clock, end: s.clock + WEEK, rollbackMinutes: 30, cis: APPS,
  })
  s = ok(requestApproval(made.state, made.id))
  s = ok(playApprovers(s))
  s = ok(startImplement(s, made.id))
  s = { ...s, env: PRD }
  for (const app of APPS) s = deploy(s, app, PRD)
  s = deploySecrets(s, { env: PRD }).state
  s = send(s, PRD, 'mobile-app-exp-api', MOBILE, 'GET', '/me/C-7')
  s = send(s, PRD, 'store-tablet-exp-api', TABLET, 'POST', '/returns', RETURN_BODY)
  for (const app of APPS) s = addMonAlert(s, { title: `${app} errors`, resource: 'Application', name_: app, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: OPS })
  s = ok(toReview(s, made.id))
  return ok(closeTicket(s, made.id, 'Successful', 'The six returns and customer service apps run in Sandbox and Production. Alerts on errors for each one mail ops.'))
}

const ANSWERS = Object.fromEntries(steps.map((x, i) => [i, x.right]).filter(([i]) => steps[i].ask))

const lab = {
  id: 'p-golive-30',
  group: 'Brightmart go-live',
  title: 'Go-live part 12: returns and customer service',
  minutes: 170,
  scenario: `Brightmart is live, except for returns and customer service. Staff write returns down by hand and the mobile app cannot show a customer their points. The Inbox has the mails of Customer Service and of the lead. You build six apps in Studio (customers-sys-api, its old version customers-sys-api-v1, loyalty-sys-api, notifications-sys-api, customers-prc-api, returns-prc-api), deploy them to Sandbox, let the pipeline set every secret from Azure Key Vault, prove each one in the console of its system, and take them to Production under a change. The store tablet, the mobile app and the other apps they need already run.`,
  start: () => withProjects(start()),
  steps,
  why: 'You built a business area from the requirement to Production. Each System API owns one system and its secret, each Process API owns the order of the business steps and decides which failure stops the request and which one can follow later. The code, the configuration of each environment and the secrets are kept apart: one jar, config files and properties per environment, secrets from Key Vault set by the pipeline. Tests mock the systems so they run anywhere, a change covers Production, and alerts watch each app from the first day.',
  docs: 'https://docs.mulesoft.com/general/api-led-overview',
  solve,
  answers: ANSWERS,
}

export const LABS = [lab]