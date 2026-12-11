// The guided lab p-golive-28: checkout and orders. See platform-labs.js for the shape of a lab.
//
// It starts from the solved state of part 16 with the ten applications of the checkout area taken away (golive-28/base.js).
// The learner builds each one in Studio from the requirement mail (golive-28/apps.js), releases it to Sandbox, proves it in
// the shop, the phone, SAP and the databases, and releases it to Production under a change.
import { addMonAlert, advance, appNamed, callApi, deployApp, finishDeploys, mark, MINUTE } from '../platform.js'
import { ask, OPS } from '../platform-kit.js'
import { closeTicket, playApprovers, requestApproval, startImplement, toReview } from '../platform-release.js'
import { deploySecrets } from '../brightmart-secrets.js'
import { shopCall } from '../brightmart-shop.js'
import { lighten } from './golive-25/base.js'
import { solveProject } from '../studio-kit-lifecycle.js'
import { APPS } from './golive-28/apps.js'
import { CHANGE, ENTERPRISE, MINE, MY_ORDERS, PLACEHOLDER, PRD, PUBLIC, QUEUE, SBX, secretKeys, sheetOf, sheetText, startState } from './golive-28/base.js'
import { answered, approved, built, closed, deployed, fromVault, newOrders, phoneOrder, queued, shopOrder, ticket } from './golive-28/checks.js'
import { ORDERS_TABLE } from './golive-28/pkgs.js'

const SYSTEMS = ['orders-sys-api', 'payments-sys-api', 'inventory-sys-api']
const PROD_LAYERS = [
  ['System', ['orders-sys-api', 'payments-sys-api', 'inventory-sys-api', 'customers-sapi', 'orders-sapi', 'inventory-sapi']],
  ['Process', ['orders-prc-api', 'order-fulfilment-papi']],
  ['Experience', ['mobile-app-exp-api', 'mobile-orders-eapi']],
]
const jarName = (name) => `${name}-1.0.0-mule-application.jar`
const isPublic = (name) => PUBLIC.includes(name)

const studioStep = (name) => ({
  title: `Studio: build ${name}`,
  how: `Open Anypoint Studio from the console menu, project ${name} (${APPS[name].layer} API). Read the Task tab and build what it lists: the global elements, config.yaml, the flows with logging and error handling, and an MUnit test that is green in the MUnit view. "How to do it" under a line shows the model answer. Then Project, Team, Commit and Push.`,
  done: built(name),
})

const protectedLines = (name) => secretKeys(name).map((k) => `${k}=${PLACEHOLDER}`).join('\n')
const sheetCode = (name, env) => `# ${name}: Properties, Text view\n${sheetText(name, env)}\n# add these in the Table view and tick Protect\n${protectedLines(name)}`

const deployStep = (name) => ({
  title: `Deploy ${name} to Sandbox`,
  how: `Runtime Manager, environment Sandbox, Deploy application. Name ${name}, application file ${jarName(name)} (the jar of your Commit and Push), target Shared Space, 1 replica of 0.1 vCores. ${isPublic(name) ? 'Leave the public endpoint on.' : 'Ingress tab: turn the public endpoint off, only other applications call it.'} Paste the properties, then add the protected properties with the value ${PLACEHOLDER}. The app starts, but until the pipeline sets the real passwords its calls to the systems fail, and its log can show that API Manager answered 401.${ENTERPRISE.includes(name) ? ` The api.id is the ID of the ${name} instance in API Manager.` : ''}`,
  code: sheetCode(name, SBX),
  done: deployed(name, SBX),
})

const pipelineStep = (title, names, env) => ({
  title,
  how: `GitHub (console menu), Secrets pipeline, environment ${env}. Press Deploy next to each of: ${names.join(', ')}. The run reads the secrets from Key Vault brightmart-kv and restarts the app. Open the log of the run: no value is shown, and each app ends as "restarted".`,
  done: fromVault(names, env),
})

const chapter = (names, pipelineTitle) => [...names.flatMap((n) => [studioStep(n), deployStep(n)]), pipelineStep(pipelineTitle, names, SBX)]

const reading = {
  title: 'Read the requirement',
  how: `Open the Inbox (the button at the top of the console). Mei Tanaka, the integration lead, says what a customer does, which application does which part, and what she wants to see. Then look at Runtime Manager: none of the ten applications is there yet.`,
  done: (s) => Boolean(s.seen?.inbox),
}

const checkout = [
  {
    title: 'Proof: a customer pays in the web shop',
    panel: 'brightmart-webshop',
    how: 'The web shop of this lab is on this step. Put an article in the basket and pay. You see an order number and a tracking number. The call goes web shop, orders-prc-api, then payments, SAP and the order system. If it fails, read the logs of orders-prc-api and of the app it names.',
    done: (s) => Boolean(shopOrder(s)) && ['orders-prc-api', 'payments-sys-api', 'orders-sys-api'].every((n) => answered(s, n, SBX)),
  },
  {
    title: 'Proof: SAP has the sales order of the checkout',
    how: 'Open SAP GUI from the console menu, transaction VA03, and display the sales order of your web shop order. Its number is in the list of VA03, the newest one. inventory-sys-api made it to reserve the stock.',
    done: (s) => Boolean(s.seen?.['sap:VA03']) && Boolean(shopOrder(s)?.salesOrder) && answered(s, 'inventory-sys-api', SBX),
  },
]

const mobile = [
  {
    title: 'Proof: a customer pays on the phone',
    panel: 'brightmart-phone',
    how: 'The mobile app of this lab is on this step. Put an article in the basket and pay. The order appears on the phone. This time the call enters through mobile-app-exp-api.',
    done: (s) => Boolean(phoneOrder(s)) && answered(s, 'mobile-app-exp-api', SBX),
  },
]

const myOrders = [
  {
    title: 'Proof: place and read an order on "My orders"',
    how: `API client, environment Sandbox, application mobile-orders-eapi. First POST /my-orders with the body {"customerId":"C-7"} (201, with the new order id). Then GET /my-orders/<that id> (200). Then open the Database console, brightmart-ora, and select from ${ORDERS_TABLE}: your order is there. Open Anypoint MQ: the queue ${QUEUE} has a message.`,
    code: `SELECT * FROM ${ORDERS_TABLE};`,
    done: (s) => newOrders(s) && queued(s) && answered(s, 'mobile-orders-eapi', SBX) && answered(s, 'mobile-orders-eapi', SBX, 'GET'),
  },
  ask(
    'Why three layers',
    'The phone shows "My orders". Why does mobile-orders-eapi not read the Oracle table itself, which would save two hops?',
    [
      'Because an Experience API is not able to use the Database connector in Mule',
      'Because then the phone API would know the database: a change of the table or the password would change a channel API, and the next channel would copy the same query. The System API hides Oracle and the Process API holds the steps',
      'Because three applications use less vCore than one application with the same work',
      'Because the Oracle database refuses connections from a public application',
    ],
    1,
    'Each layer has one job: the channel shapes data, the process joins and decides, the system hides one system. You pay two hops for being able to change one of them alone.',
  ),
]

const questions = [
  ask(
    'A checkout that stops half way',
    'The payment was authorized, then SAP did not answer and the checkout failed. What must orders-prc-api do?',
    [
      'Retry the whole checkout until it works, even if it takes an hour',
      'Keep the payment, so the customer does not have to pay again later',
      'Undo what already happened (void the authorisation, release what was reserved), answer with an error, and log it with the correlationId. If the undo fails too, raise an incident with the record that is left',
      'Answer 200, because the money is safe and the stock can be booked by hand',
    ],
    2,
    'A checkout over several systems has no database transaction. Each step that went through gets its own undo, the caller gets the truth, and what could not be undone is told to a person.',
  ),
  ask(
    'The same password for everyone',
    'A colleague proposes to type the Oracle password into config.yaml for Sandbox, to save the pipeline step. Why not?',
    [
      'It would be slower to start the application',
      'It would be in Git for ever, readable by everyone with the repository, and a rotation would need a code change. In Key Vault it has one owner, a version history and a read log, and the pipeline sets it as a protected property',
      'config.yaml cannot hold a text with a hyphen',
      'It is fine in Sandbox, because Sandbox holds no real data',
    ],
    1,
    'A secret in Git cannot be taken back. One master copy in the vault means a rotation is one new version and a pipeline run.',
  ),
]

const production = [
  {
    title: 'Get the change for Production approved',
    how: `Change board, ${CHANGE}. Read the plans, then Request approval, then use the lab action that plays the approvers, then Start implementation. Production refuses a deployment without an approved change that names the application.`,
    done: approved,
  },
  ...PROD_LAYERS.map(([layer, names]) => ({
    title: `Deploy the ${layer} APIs to Production`,
    how: `Runtime Manager, environment Production, Deploy application, once for each of: ${names.join(', ')}. Same jar, target and size as in Sandbox, with the Production sheet below and the protected properties with the value ${PLACEHOLDER}. Public endpoint on for ${names.filter(isPublic).join(', ') || 'none'}${names.some((n) => !isPublic(n)) ? `, off for ${names.filter((n) => !isPublic(n)).join(', ')}` : ''}.`,
    code: names.map((n) => sheetCode(n, PRD)).join('\n\n'),
    done: (s) => names.every((n) => deployed(n, PRD)(s)),
  })),
  pipelineStep('Production passwords from Key Vault', MINE, PRD),
  {
    title: 'Smoke test in Production',
    how: 'API client, environment Production. As Brightmart Web Shop, send web-shop-exp-api POST /checkout with the body below (201). As Brightmart Mobile App, GET /me/C-7 of mobile-app-exp-api (200). Then GET /my-orders/O-1001 of mobile-orders-eapi (200).',
    code: '{ "cartId": "K-55", "customerId": "C-7", "payment": "card", "lines": [{ "sku": "H-100", "qty": 1 }] }',
    done: (s) => answered(s, 'web-shop-exp-api', PRD, 'POST') && answered(s, 'mobile-app-exp-api', PRD, 'GET') && answered(s, 'mobile-orders-eapi', PRD, 'GET'),
  },
  {
    title: 'Hypercare: an alert on checkout errors',
    how: `Monitoring, Alerts, Production, New alert: Application orders-prc-api, metric Message Error Count, above 0 for 1 minute, severity High, recipients ${OPS}. In the first days after a release the team hears about an error before a customer does.`,
    done: (s) => (s.monAlerts ?? []).some((a) => a.env === PRD && a.name_ === 'orders-prc-api' && a.metric === 'Message Error Count' && String(a.recipients ?? '').includes(OPS)),
  },
  {
    title: 'Read the Production logs of the checkout',
    how: 'Runtime Manager, environment Production, orders-prc-api, Logs. Find the lines of your smoke test by their event id: after the restart by the pipeline there is no new ERROR line. The older 401 of API Manager is from the first start, when the client secret still was the text from-key-vault.',
    done: (s) => Boolean(s.seen?.['logs:orders-prc-api']) && deployed('orders-prc-api', PRD)(s),
  },
  {
    title: 'Close the change with the review',
    how: `Change board, ${CHANGE}, Move to Review. Close code Successful. Close notes: which applications went live, how you proved it and what is watched next (at least 60 characters). Close change.`,
    done: (s) => closed(s) && ticket(s).closeCode === 'Successful',
  },
]

const STEPS = [
  reading,
  ...chapter(SYSTEMS, 'Passwords of the System APIs from Key Vault'),
  ...chapter(['orders-prc-api'], 'Client secret of orders-prc-api from Key Vault'),
  ...checkout,
  ...chapter(['mobile-app-exp-api'], 'Client secret of mobile-app-exp-api from Key Vault'),
  ...mobile,
  ...chapter(MY_ORDERS, 'Passwords of the "My orders" applications from Key Vault'),
  ...myOrders,
  ...questions,
  ...production,
]
const ANSWERS = Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask))

// ---------- the solution ----------

const form = (s, name, env) => {
  const p = s.studio.find((x) => x.name === name)
  return {
    name, pkg: name, jar: p.jar, autodiscovery: p.autodiscovery ?? undefined, ...(p.raml && { raml: p.raml }),
    props: sheetOf(name, env), secrets: Object.fromEntries(secretKeys(name).map((k) => [k, PLACEHOLDER])),
    publicEndpoint: isPublic(name), target: 'Shared Space', replicas: 1, vCores: 0.1, version: '4.9', channel: 'LTS', java: '17', model: 'Rolling update', cluster: false, objectStore: true,
  }
}
const deploy = (s, name, env) => {
  const r = deployApp({ ...s, env }, form(s, name, env))
  if (r.errors.length) throw new Error(`go-live 28: ${name} ${env}: ${r.errors.join(' ')}`)
  return finishDeploys(r.state)
}
const secrets = (s, names, env) => names.reduce((x, app) => deploySecrets(x, { env, app }).state, s)
const send = (s, env, app, method, path, client, body = '') => {
  const c = client ? s.clients.find((x) => x.name === client) : null
  return callApi(s, { env, app, method, path, body: body && JSON.stringify(body), client: c?.name, clientId: c?.clientId, clientSecret: c?.clientSecret })
}
const ORDER = { cartId: 'K-55', customerId: 'C-7', payment: 'card', lines: [{ sku: 'H-100', qty: 1 }] }

function solve(start) {
  let s = mark(start, 'inbox')
  const buildAndDeploy = (names) => {
    for (const name of names) {
      s = solveProject(s, name)
      s = deploy(s, name, SBX)
    }
    s = secrets(s, names, SBX)
  }
  buildAndDeploy(SYSTEMS)
  buildAndDeploy(['orders-prc-api'])
  s = shopCall(s, { type: 'checkout' }).state
  s = mark(s, 'sap:VA03')
  buildAndDeploy(['mobile-app-exp-api'])
  s = shopCall(s, { type: 'checkout', channel: 'mobile' }).state
  buildAndDeploy(MY_ORDERS)
  const made = send(s, SBX, 'mobile-orders-eapi', 'POST', '/my-orders', null, { customerId: 'C-7' })
  s = send(made.state, SBX, 'mobile-orders-eapi', 'GET', `/my-orders/${JSON.parse(made.response.body).id}`).state
  s = playApprovers(requestApproval(s, CHANGE).state)
  s = startImplement(s.state ?? s, CHANGE).state
  for (const [, names] of PROD_LAYERS) for (const name of names) s = deploy(s, name, PRD)
  s = { ...secrets(s, MINE, PRD), env: PRD }
  s = send(s, PRD, 'web-shop-exp-api', 'POST', '/checkout', 'Brightmart Web Shop', ORDER).state
  s = send(s, PRD, 'mobile-app-exp-api', 'GET', '/me/C-7', 'Brightmart Mobile App').state
  s = send(s, PRD, 'mobile-orders-eapi', 'GET', '/my-orders/O-1001').state
  s = addMonAlert(s, { title: 'Checkout errors in Production', resource: 'Application', name_: 'orders-prc-api', metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: OPS })
  s = mark(s, 'logs:orders-prc-api')
  s = advance(s, 5 * MINUTE)
  s = toReview(s, CHANGE).state
  if (!appNamed(s, 'orders-prc-api', PRD)) throw new Error('go-live 28: orders-prc-api is not in Production')
  s = closeTicket(s, CHANGE, 'Successful', 'The ten checkout and order applications are live in Sandbox and Production. Proved with the shop, the phone, SAP, Oracle and the queue. Checkout errors are alerted.').state
  // the saved run keeps the newest lines only: the logs of the apps and the older runs of the pipeline go
  s.secretRuns = (s.secretRuns ?? []).slice(0, 2)
  return lighten(s)
}

const lab = {
  id: 'p-golive-28',
  group: 'Brightmart go-live',
  title: 'Go-live part 18: checkout and orders, built and released',
  minutes: 420,
  scenario: `The checkout of Brightmart is yours. A customer pays in the web shop or on the phone: the money, the stock in SAP and the order must go together, and "My orders" must show what was bought. None of the ten applications behind this is deployed. Mei Tanaka, the integration lead, wrote down what each one does. Build every one in Studio with its configuration, logging, error handling and an MUnit test, release it to Sandbox and then Production, with every password coming from Azure Key Vault, and show a real result in the shop, the phone, SAP and the database.`,
  start: () => startState(),
  steps: STEPS,
  why: 'API-led connectivity gives each application one job: a System API hides one system, a Process API holds the business steps, an Experience API serves one channel. A checkout touches four systems without a common transaction, so each step has an undo and an error is told with a correlationId that follows the request through every log. Passwords live in one place, the vault, and the pipeline brings them to the application as protected properties. An MUnit test with a mocked system runs in the pipeline before any deployment. A release to Production is a change with a plan and a way back, followed by a smoke test and an alert.',
  docs: 'https://docs.mulesoft.com/general/api-led-overview',
  solve,
  answers: ANSWERS,
}

export const LABS = [lab]
