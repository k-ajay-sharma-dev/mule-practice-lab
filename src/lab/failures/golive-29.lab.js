// The guided lab p-golive-29: the go-live of the warehouse and delivery apps of Brightmart. See platform-labs.js for the shape
// of a lab. The learner builds warehouse-sys-api, carriers-sys-api, shipments-prc-api and warehouse-consumer in Studio,
// deploys them to Sandbox, runs the day of the warehouse and of the delivery driver on them, and takes them to Production.
// The state is golive-29/base.js, the Studio tasks golive-29/studio.js, the consumer package golive-29/pkgs.js.
import { addMonAlert, advance, at, callApi, deployApp, appNamed, finishDeploys, mark, MINUTE } from '../platform.js'
import { ask, OPS } from '../platform-kit.js'
import { deploySecrets, secretRows } from '../brightmart-secrets.js'
import { clientIdOf } from '../platform-mq.js'
import { createWave, releaseWave, confirmPick, packOrder, shipOrder } from '../brightmart-sor.js'
import { recordStop, startRoute } from '../brightmart-driver.js'
import { API_ID, APPS, CARRIERS, CONSUMER, ENVS, PLACEHOLDER, PLATFORM_ID, propsFor, QUEUE, SECRET_KEYS, SFTP_FOLDER, SFTP_HOST, SFTP_USER, SHIPMENTS, short, startState, WMS } from './golive-29/base.js'
import { CONSUMER_PKG } from './golive-29/pkgs.js'
import { built, solveStudio, withProjects } from './golive-29/studio.js'

const SBX = 'Sandbox'
const PRD = 'Production'
const LEAD = 'Lena Dorsey, integration lead'
const ONCALL = 'warehouse-oncall@brightmart.example'
const DRIVER = 'pavel.marsh'
const SHOP_CLIENT = 'Brightmart Web Shop'
const MOBILE_CLIENT = 'Brightmart Mobile App'

// ---------- what the steps check ----------

const pkgOf = (name) => (name === CONSUMER ? CONSUMER_PKG : name)
const running = (s, name, env) => {
  const a = appNamed(s, name, env)
  return a?.status === 'Running' && a.pkg === pkgOf(name) && !a.updateFailed
}
// deployed with the properties of the environment, and the secrets only as protected properties
const deployed = (name, env) => (s) => {
  if (!running(s, name, env)) return false
  const a = appNamed(s, name, env)
  const props = a.props ?? {}
  const ok = Object.entries(propsFor(s, name, env)).every(([k, v]) => (k === 'http.timeout' ? Number(props[k]) >= 1000 : String(props[k] ?? '').trim() === v))
  return ok && SECRET_KEYS[name].every((k) => k in (a.secrets ?? {}) && !(k in props))
}
const inSync = (s, name, env) => {
  const rows = secretRows(s, { env, app: name })
  return SECRET_KEYS[name].every((k) => rows.some((r) => r.key === k && r.status === 'in sync')) && rows.every((r) => r.status === 'in sync')
}
const secretsSet = (names, env) => (s) => names.every((n) => deployed(n, env)(s) && inSync(s, n, env))
const calls = (s, env, name, status, method, path) => (s.lastCalls ?? []).filter((c) => c.env === env && c.app === name && c.status === status && c.method === method && path.test(c.path))
const called = (...args) => calls(...args).length > 0
const orders = (s) => s.shop?.orders ?? []
const queueOf = (s, name) => s.queues.find((q) => q.name === name)
const filesIn = (s, folder) => Object.keys(s.systems?.servers?.[SFTP_HOST]?.files ?? {}).filter((p) => p.startsWith(`${folder}/`))
const handedOver = (env, count) => (s) => running(s, CONSUMER, env) && queueOf(s, QUEUE[env]).messages.length === 0 && filesIn(s, SFTP_FOLDER[env]).length >= count
const shipped = (s) => orders(s).length > 0 && orders(s).every((o) => ['IN_TRANSIT', 'DELIVERED', 'RETURNED'].includes(o.status))
const stops = (s) => Object.entries(s.driver?.stops ?? {})
const driven = (s) => stops(s).some(([, x]) => x.outcome === 'delivered') && stops(s).some(([, x]) => x.outcome === 'failed') && !(s.driver?.outbox ?? []).length
const toldTheCustomer = (s) => stops(s).some(([id, x]) => x.outcome === 'delivered' && calls(s, SBX, 'web-shop-exp-api', 200, 'GET', new RegExp(`^/orders/${id}/tracking`)).some((c) => c.t >= x.t))
const alertsOn = (s) => APPS.map((n) => s.monAlerts.find((a) => a.enabled && a.env === PRD && a.resource === 'Application' && a.name_ === n && a.metric === 'Message Error Count' && String(a.recipients ?? '').toLowerCase().includes(ONCALL)))
const alerted = (s) => alertsOn(s).every(Boolean)
const watched = (s) => alerted(s) && s.clock >= Math.max(...alertsOn(s).map((a) => a.created ?? 0)) + 30 * MINUTE && APPS.every((n) => running(s, n, PRD) && inSync(s, n, PRD))

// ---------- the texts of the steps ----------

const lines = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join('\n')
// the properties of an app as the step shows them: what a learner types, with a placeholder for each secret
const propsText = (name, env) => {
  const state = { mqClients: [{ name: CONSUMER, env, round: 0 }], apps: [] }
  const own = { ...propsFor(state, name, env), ...(name === CONSUMER && { 'mq.clientId': clientIdOf(env, CONSUMER) }) }
  return `${lines(own)}\n\nProtected (tick Protect), the value ${PLACEHOLDER}:\n${SECRET_KEYS[name].join('\n')}`
}
const WHAT = {
  [WMS]: 'the System API over the warehouse management system. It releases orders to be picked, packed and shipped.',
  [CARRIERS]: 'the System API over the carriers. It books labels and reads where a parcel is, and the scans of the driver go through it.',
  [SHIPMENTS]: 'the Process API that answers "where is my parcel" for the web shop and the phone app.',
  [CONSUMER]: 'the app that takes each new order off the queue and writes a pick file for the warehouse.',
}
const build = (name) => ({
  title: `Studio: build ${name}`,
  how: `${name} is ${WHAT[name]} Open Anypoint Studio from the console menu, choose the project ${name} and do the task in its Task tab. Then open the MUnit view and write the test the task asks for (Add test for flow gives you the start), Run As, MUnit Test, until it passes. Last, Project, Team, Commit and Push: the pipeline builds the jar.`,
  done: built(name),
})
const deploy = (name, env) => ({
  title: `Deploy ${name} to ${env}`,
  how: `${env === PRD ? 'Switch the environment to Production (top of the console). ' : ''}Runtime Manager, Deploy application. Name ${name}, Application File ${name}-1.0.0-mule-application.jar, 1 replica, ${env === PRD ? '0.2' : '0.1'} vCores, Public Endpoint left ticked so that the API client can test it. On the Properties tab enter the lines below. Each secret gets the placeholder ${PLACEHOLDER} with Protect ticked: you never type a password or key, the pipeline sets it next.${name === CONSUMER ? ' Until then its log says that the queue answers 401: that is right.' : ''}`,
  code: propsText(name, env),
  done: deployed(name, env),
})
const secrets = (name) => ({
  title: `Set the secrets of ${name} from Key Vault`,
  how: `GitHub from the console menu, Secrets pipeline. Environment Sandbox, find ${name}: its protected properties are behind the vault. Press its Deploy button. The run reads each secret from the key vault brightmart-kv, sets it as a protected property and restarts the app. Afterwards every row says in sync. (Azure Key Vault shows the secret names, such as ${name === WMS ? 'wms-password-sbx' : name === CARRIERS ? 'carrier-apikey-sbx' : name === SHIPMENTS ? 'shipments-prc-api-clientsecret-sbx' : 'warehouse-consumer-mq-clientsecret-sbx'}.)`,
  done: secretsSet([name], SBX),
})

const intro = {
  title: 'Read the requirement',
  how: 'Open the Inbox from the menu under Lab tools. The mail of Lena says what the warehouse and delivery apps must do, which systems they talk to and which values they need.',
  done: (s) => Boolean(s.seen?.inbox),
}

const STEPS_RAW = [
  intro,
  ask(
    'Which app first',
    `The area has two System APIs (${WMS}, ${CARRIERS}), one Process API (${SHIPMENTS}) and one queue consumer (${CONSUMER}). Why build and deploy the System APIs first?`,
    [
      'Runtime Manager only accepts apps in alphabetical order, so the names decide the order',
      'The Process API calls the System APIs. When they are there first, each layer can be proved on real answers from the one below',
      'System APIs are smaller, so they use up the vCores that the Process API would need later',
      'The queue needs a System API to exist before it can hold a message',
    ],
    1,
    'API-led connectivity builds from the bottom: a System API unlocks one system, a Process API joins systems. Proving each layer before the next one is built keeps a fault in one place.',
  ),
  build(WMS),
  deploy(WMS, SBX),
  secrets(WMS),
  {
    title: 'Prove it: release an order to the warehouse',
    how: `API client. Application ${WMS}, Send as orders-prc-api (the order process has a contract with this API), POST /releases with the body below. It answers 201 with a release ID. Runtime Manager, ${WMS}, Logs shows the call.`,
    code: '{ "orderId": "O-3001" }',
    done: (s) => secretsSet([WMS], SBX)(s) && called(s, SBX, WMS, 201, 'POST', /^\/releases$/),
  },
  build(CARRIERS),
  deploy(CARRIERS, SBX),
  secrets(CARRIERS),
  {
    title: 'Prove it: where is the parcel at the carrier',
    how: `API client. Application ${CARRIERS}, Send as shipments-prc-api, GET /tracking/BL-55201. It answers 200 with the tracking number and a status. The carrier key of the pipeline is what the carrier accepts: a wrong one would answer 500 with 401 in the log.`,
    done: (s) => secretsSet([CARRIERS], SBX)(s) && called(s, SBX, CARRIERS, 200, 'GET', /^\/tracking\/BL-/),
  },
  build(SHIPMENTS),
  deploy(SHIPMENTS, SBX),
  secrets(SHIPMENTS),
  {
    title: 'Prove it end to end: the web shop asks for the parcel',
    how: `API client. Application web-shop-exp-api, Send as ${SHOP_CLIENT}, GET /orders/O-3001/tracking. It answers 200: the Experience API calls ${SHIPMENTS}, which reads the order from orders-sys-api and asks ${CARRIERS}. All three layers worked.`,
    done: (s) => secretsSet([SHIPMENTS, CARRIERS], SBX)(s) && called(s, SBX, 'web-shop-exp-api', 200, 'GET', /^\/orders\/O-\d+\/tracking/),
  },
  ask(
    'When the carrier does not answer',
    `The carrier is down for an hour on a busy day. What does ${SHIPMENTS} do for a customer who asks where the parcel is, and why?`,
    [
      'It answers 500, because without the carrier no part of the answer is true',
      'It waits until the carrier is back and answers then, so that the customer gets the full answer',
      'It answers 200 with the order and the status TRACKING_UNAVAILABLE: the Try scope catches the failed call and the rest of the answer is still useful',
      'It asks the warehouse for the position of the van instead',
    ],
    2,
    'A part of the answer that may be missing gets its own Try scope with On Error Continue, a WARN in the log and an honest value. An answer that waits holds threads and times out in the layers above.',
  ),
  build(CONSUMER),
  deploy(CONSUMER, SBX),
  secrets(CONSUMER),
  {
    title: 'Prove it: the waiting orders reach the warehouse',
    how: `Three order events have been waiting on the queue ${QUEUE[SBX]} since the customers paid (MQ from the console menu shows them). Move the clock 2 minutes. The queue is empty, ${CONSUMER} logged each order, and SFTP and FTP, server ${SFTP_HOST}, folder ${SFTP_FOLDER[SBX]} holds one pick file for each. To look: connect there as ${SFTP_USER[SBX]}, whose password you can read in Azure Key Vault, secret warehouse-consumer-warehouse-sftp-password-sbx (Show Secret Value), and accept the host key.`,
    done: handedOver(SBX, 3),
  },
  ask(
    'Why a queue between the shop and the warehouse',
    `The checkout puts an order event on ${QUEUE[SBX]} and ${CONSUMER} takes it. Why not call the warehouse from the checkout?`,
    [
      'The customer would have to wait for the warehouse, and an outage of the warehouse would stop the sales. On a queue the order waits safely and is delivered again if it fails',
      'A queue makes the warehouse faster, because messages travel faster than HTTP calls',
      'The warehouse can only read messages and can never be called',
      'A queue is needed so that two customers can pay at the same time',
    ],
    0,
    'A queue cuts the time dependency between the two sides. The price is that a message can be delivered twice, so the consumer must be safe to repeat: here the pick file is named after the order and overwritten.',
  ),
  {
    title: 'Warehouse day: pick, pack and ship the three orders',
    how: `Use the warehouse desk below. It is the Brightmart warehouse screen on the data of this lab. For each of the three orders: Release to pick, Confirm picks, Pack, Ship. The desk works while ${WMS} runs. Each shipment posts the goods issue in SAP and the customer gets the "on its way" mail.`,
    panel: 'brightmart-warehouse',
    done: shipped,
  },
  {
    title: 'Delivery day: drive the route in the driver app',
    how: `Use the driver app below (it is #/driver on the data of this lab). Sign in as ${DRIVER} with the practice password shown on the sign-in. Start route, then open a stop and record Delivered with the name of who took it. On a second stop record Failed with the reason Nobody home. The scans go through the carrier system, so the app is Online only while ${CARRIERS} runs.`,
    panel: 'brightmart-driver',
    done: driven,
  },
  {
    title: 'See what the customer sees after the delivery',
    how: `API client. Application web-shop-exp-api, Send as ${SHOP_CLIENT}, GET /orders/{the order you delivered}/tracking, for example /orders/O-3001/tracking. It answers 200. Runtime Manager, ${CARRIERS}, Logs holds the carrier events of the driver with a correlation ID for each stop.`,
    done: toldTheCustomer,
  },
  ask(
    'Sandbox is proved. What goes to Production',
    'The four apps work in Sandbox. How do they reach Production?',
    [
      'Copy the Sandbox settings into Production so that both behave the same',
      'The same jar files, with the properties, the API instances and the secrets of Production, which come from the vault names that end in prd',
      'Rebuild each app from a branch for Production, with the addresses typed into the flows',
      'Move the running Sandbox apps to the Production environment',
    ],
    1,
    'One artifact, many environments. What differs is configuration: hosts, API IDs, client IDs and secrets. A secret of Sandbox must never open Production.',
  ),
  deploy(WMS, PRD),
  deploy(CARRIERS, PRD),
  deploy(SHIPMENTS, PRD),
  deploy(CONSUMER, PRD),
  {
    title: 'Run the secrets pipeline for Production',
    how: `GitHub, Secrets pipeline. Environment Production, then press the Deploy button of each of the four apps: ${APPS.join(', ')}. Every row of them says in sync with a secret name that ends in prd.`,
    done: secretsSet(APPS, PRD),
  },
  {
    title: 'Production smoke test: the phone asks for a parcel',
    how: `Keep the environment on Production. API client. Application mobile-app-exp-api, Send as ${MOBILE_CLIENT}, GET /orders/O-3001/tracking. It answers 200 through ${SHIPMENTS} and ${CARRIERS} of Production.`,
    done: (s) => secretsSet([SHIPMENTS, CARRIERS], PRD)(s) && called(s, PRD, 'mobile-app-exp-api', 200, 'GET', /^\/orders\/O-\d+\/tracking/),
  },
  {
    title: 'Production smoke test: a release to the warehouse',
    how: `API client in Production. Application ${WMS}, Send as orders-prc-api, POST /releases with the body below. It answers 201. API Manager in Production, ${WMS}-prd, shows the instance as Active: the app paired with it.`,
    code: '{ "orderId": "O-3001" }',
    done: (s) => secretsSet([WMS], PRD)(s) && called(s, PRD, WMS, 201, 'POST', /^\/releases$/),
  },
  {
    title: 'Production smoke test: the waiting order event',
    how: `One test order event waits on ${QUEUE[PRD]}. Move the clock 2 minutes. The queue is empty and the folder ${SFTP_FOLDER[PRD]} on ${SFTP_HOST} holds the pick file. Connect as ${SFTP_USER[PRD]} (password in Azure Key Vault, secret warehouse-consumer-warehouse-sftp-password-prd).`,
    done: (s) => secretsSet([CONSUMER], PRD)(s) && handedOver(PRD, 1)(s),
  },
  {
    title: 'Alerts for the night: one for each app',
    how: `Monitoring, Alerts, in Production. Create an alert for each of the four apps: metric Message Error Count, Above 0, severity High, recipients ${ONCALL}.`,
    done: alerted,
  },
  {
    title: 'Hypercare: watch the first half hour',
    how: 'Move the clock 30 minutes. Then look at Monitoring, Built-in dashboards, of each of the four apps in Production, and at the Secrets pipeline: every row in sync, no alert open, every app Running.',
    done: watched,
  },
  ask(
    'Hand over to the support team',
    'A warehouse worker calls at night: no pick files arrive. Where do you look first?',
    [
      'The driver app, because it shows every order',
      'The queue and its consumer: how many messages wait or sit in the dead letter queue, then the log of warehouse-consumer with the correlation ID, then the SFTP server',
      'Redeploy all four apps and see if the files come back',
      'The web shop, since the orders start there',
    ],
    1,
    'Follow the message: queue, consumer, target. The backlog says whether the messages arrived, the log says why one failed, and the server says whether it accepted the file. A redeploy would destroy the evidence.',
  ),
]

// the right answer of a question does not always sit in the same place
const ORDERS = [[2, 0, 3, 1], [1, 3, 0, 2], [3, 2, 1, 0], [0, 1, 2, 3], [2, 3, 0, 1]]
let turn = 0
const mixed = (step) => {
  if (!step.ask) return step
  const order = ORDERS[turn++ % ORDERS.length]
  return { ...step, options: order.map((k) => step.options[k]), right: order.indexOf(step.right) }
}
const STEPS = STEPS_RAW.map(mixed)
const ANSWERS = Object.fromEntries(STEPS.flatMap((x, i) => (x.ask ? [[i, x.right]] : [])))

// ---------- the start ----------

const requirement = () => ({
  to: OPS,
  source: LEAD,
  subject: 'Go-live part 11: warehouse and delivery',
  body: [
    'Good morning. Today we go live with the part of Brightmart that gets an order from the warehouse to the front door. Four apps, all yours to build in Studio, and all four must run in Sandbox first and then in Production.',
    `1. ${WMS} (System API). It talks to the warehouse system. POST /releases, GET /releases/{releaseId}, POST /receipts. Host wms-test.brightmart.lab in Sandbox, wms.brightmart.lab in Production.`,
    `2. ${CARRIERS} (System API). It talks to the carriers. POST /labels, GET /tracking/{trackingId}. Address https://sandbox.bayline.example/v3 in Sandbox, https://api.bayline.example/v3 in Production.`,
    `3. ${SHIPMENTS} (Process API). "Where is my parcel": GET /shipments/{orderId} and POST /shipment-events. It calls orders-sys-api, ${CARRIERS} and notifications-sys-api. If the carrier is down it still answers.`,
    `4. ${CONSUMER}. No API. It takes each new order off the queue (order-events in Sandbox, ${QUEUE[PRD]} in Production) and writes a pick file to ${SFTP_HOST}: Sandbox user ${SFTP_USER[SBX]}, folder ${SFTP_FOLDER[SBX]}; Production user ${SFTP_USER[PRD]}, folder ${SFTP_FOLDER[PRD]}. MQ client app ${CONSUMER} in each environment.`,
    `For the properties: API instance IDs ${[WMS, CARRIERS, SHIPMENTS].map((n) => `${n} ${API_ID[n][SBX]} (Sandbox) and ${API_ID[n][PRD]} (Production)`).join(', ')}. Anypoint client ID ${PLATFORM_ID[SBX]} in Sandbox, ${PLATFORM_ID[PRD]} in Production.`,
    'Passwords and keys are in the key vault brightmart-kv. Nobody types them: the pipeline "Deploy secrets from Key Vault" sets them. Each app needs error handling, logs and at least one MUnit test.',
    `Three customers have paid and wait for their parcels: O-3001, O-3002 and O-3003. The driver is ${DRIVER}. Alerts in Production go to ${ONCALL}.`,
    'Lena',
  ].join('\n\n'),
})

function start() {
  const s = withProjects(startState())
  s.env = SBX
  s.mail = [{ t: at(1, 8, 30), ...requirement() }]
  return s
}

// ---------- the solution ----------

function solve(first) {
  let s = mark(first, 'inbox')
  const call = (x, env, app, method, path, client, body = '') => {
    const c = x.clients.find((y) => y.name === client)
    return callApi({ ...x, env }, { env, app, method, path, body, client, clientId: c.clientId, clientSecret: c.clientSecret }).state
  }
  const deployIn = (x, name, env) => {
    const p = x.studio.find((y) => y.name === name)
    const form = {
      name, pkg: p.pkg, jar: p.jar, replicas: 1, vCores: env === PRD ? 0.2 : 0.1, props: propsFor(x, name, env),
      secrets: Object.fromEntries(SECRET_KEYS[name].map((k) => [k, PLACEHOLDER])),
      ...(p.raml && { raml: p.raml }), ...(p.autodiscovery && { autodiscovery: p.autodiscovery }),
    }
    return { ...finishDeploys(deployApp({ ...x, env }, form).state), env: SBX }
  }
  const secretsFor = (x, name, env) => ({ ...finishDeploys(deploySecrets(x, { env, app: name }).state), env: SBX })
  const act = (x, fn, ...args) => fn(x, ...args).state

  for (const [name, proof] of [
    [WMS, (x) => call(x, SBX, WMS, 'POST', '/releases', 'orders-prc-api', '{"orderId":"O-3001"}')],
    [CARRIERS, (x) => call(x, SBX, CARRIERS, 'GET', '/tracking/BL-55201', SHIPMENTS)],
    [SHIPMENTS, (x) => call(x, SBX, 'web-shop-exp-api', 'GET', '/orders/O-3001/tracking', SHOP_CLIENT)],
    [CONSUMER, (x) => advance(x, 2 * MINUTE)],
  ]) {
    s = solveStudio(s, name)
    s = secretsFor(deployIn(s, name, SBX), name, SBX)
    s = proof(s)
  }
  const ids = orders(s).map((o) => o.orderId)
  s = act(s, createWave, ids)
  s = act(s, releaseWave, s.systemsOfRecord.wms.waves.at(-1).id)
  for (const id of ids) {
    s = act(s, confirmPick, id)
    s = act(s, packOrder, id, 1, 2)
    s = act(s, shipOrder, id)
  }
  s = act(s, startRoute, { user: DRIVER })
  s = act(s, recordStop, { orderId: ids[0], outcome: 'delivered', receiver: 'Mara Quinn', user: DRIVER })
  s = act(s, recordStop, { orderId: ids[1], outcome: 'failed', reason: 'Nobody home', user: DRIVER })
  s = call(s, SBX, 'web-shop-exp-api', 'GET', `/orders/${ids[0]}/tracking`, SHOP_CLIENT)

  for (const name of APPS) s = deployIn(s, name, PRD)
  for (const name of APPS) s = secretsFor(s, name, PRD)
  s = call(s, PRD, 'mobile-app-exp-api', 'GET', '/orders/O-3001/tracking', MOBILE_CLIENT)
  s = call(s, PRD, WMS, 'POST', '/releases', 'orders-prc-api', '{"orderId":"O-3001"}')
  s = advance(s, 2 * MINUTE)
  for (const name of APPS) s = { ...addMonAlert({ ...s, env: PRD }, { title: `${name} failed in Production`, resource: 'Application', name_: name, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: ONCALL }), env: SBX }
  return advance(s, 31 * MINUTE)
}

const lab = {
  id: 'p-golive-29',
  group: 'Brightmart go-live',
  title: 'Go-live part 11: warehouse and delivery',
  minutes: 180,
  scenario: `An order is paid. Now somebody must pick it from the shelf, pack it, hand it to a carrier and bring it to the door, and the customer wants to know where it is. Brightmart has no apps for that yet in this go-live: you build ${WMS}, ${CARRIERS}, ${SHIPMENTS} and ${CONSUMER} in Studio, each with its configuration, error handling, logs and an MUnit test. You deploy them to Sandbox, set their secrets from Key Vault with the pipeline, run a warehouse day and a delivery day on them, and then take them to Production. The Inbox has the requirement. The environments are ${ENVS.join(' and ')}, and the names of the secrets end in ${short(SBX)} and ${short(PRD)}.`,
  start,
  steps: STEPS,
  why: 'The warehouse and delivery area shows the three jobs of API-led connectivity in one chain. A System API hides one system and its secret, so only one app holds the warehouse password and one the carrier key. A Process API joins them and stays useful when a part is down. A queue takes the time pressure off the checkout, and its consumer must be safe to run twice. The same jar goes to both environments: hosts, IDs and secrets differ, and the secrets come from the vault through the pipeline. Smoke tests, alerts and a watch period close a go-live.',
  docs: 'https://docs.mulesoft.com/general/api-led-overview',
  solve,
  answers: ANSWERS,
}

export const LABS = [lab]
