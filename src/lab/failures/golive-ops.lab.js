// The guided lab p-golive-ops: the Operations portal gets its own Experience API, operations-exp-api. It is built in
// Studio, deployed to Sandbox with its secrets from Key Vault, proven, and taken to Production. See platform-labs.js for
// the shape of a lab. The start state is the whole Brightmart without that application.
import { openConsole } from '../platform-project.js'
import { addMonAlert, advance, appNamed, at, callApi, deployApp, finishDeploys, HOUR, mark } from '../platform.js'
import { ask, OPS } from '../platform-kit.js'
import { deploySecrets, secretRows, seedVaultSecrets } from '../brightmart-secrets.js'
import { OPERATIONS_CLIENT, withOperations } from '../platform-enterprise.js'
import { callsOf, estateDef, OPERATIONS_API, secretOf, urlKey } from '../platform-enterprise-packages.js'
import { chk, GLOBAL, MAIN, projectOf, solveProject, studioDone, taskOf, withProject, wrapMule, YAML } from '../studio-kit-lifecycle.js'

const APP = OPERATIONS_API.name
const SBX = 'Sandbox'
const PRD = 'Production'
const VAULT = 'brightmart-kv'
const SUFFIX = { [SBX]: 'sbx', [PRD]: 'prd' }
const PLACEHOLDER = 'from-key-vault'
const PRD_API_ID = '18990100'
const PRD_SECRET = 'bop-api-prd-secret-52'
const START = at(1, 9)
const LEAD = 'Lena Dorsey, integration lead'
const CLIENT = OPERATIONS_CLIENT.name
const DOWN = callsOf(OPERATIONS_API)
const urlOf = (app, env) => `https://${app}-lab1a2.internal-${SUFFIX[env]}.usa-e2.cloudhub.example/api`

// ---------- the Studio project ----------
const FLOWS = {
  '/orders/{orderId}': 'get-order',
  '/customers': 'get-customers',
  '/customers/{customerId}': 'get-customer',
  '/products': 'get-products',
  '/products/{sku}': 'get-product',
  '/price-lists': 'get-price-lists',
  '/prices/{sku}': 'get-price',
  '/availability/{sku}': 'get-availability',
  '/shipments/{orderId}': 'get-shipment',
}
const ROUTES = OPERATIONS_API.routes.map((x) => ({ flow: FLOWS[x.p], path: x.p, app: x.calls[0][0], theirs: x.calls[0][2], param: /\{(\w+)\}/.exec(x.p)?.[1] }))
const FIRST = ROUTES[0]
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const LISTENER = `<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`
const LINKED = `<api-gateway:autodiscovery apiId="\${api.id}" flowRef="${FIRST.flow}" doc:name="API Autodiscovery"/>`
const CREDS = `<http:headers><![CDATA[#[{ client_id: p('client.id'), client_secret: p('secure::client.secret') }]]]></http:headers>`
const listener = (x) => `  <http:listener config-ref="HTTP_Listener_config" path="${x.path}" allowedMethods="GET"/>`
const flow = (x) => `<flow name="${x.flow}">
${listener(x)}
  <logger level="INFO" message="#['Operations ${x.flow}, correlation ' ++ correlationId]"/>
  <http:request method="GET" doc:name="${x.flow}" url="\${${urlKey(x.app)}}${x.theirs}">${x.param ? `
    <http:uri-params><![CDATA[#[{ ${x.param}: attributes.uriParams.${x.param} }]]]></http:uri-params>` : ''}
    ${CREDS}
  </http:request>
</flow>`
const startMain = wrapMule(`${LISTENER}

${LINKED}

${ROUTES.map((x) => `<flow name="${x.flow}">
${listener(x)}
  <logger level="INFO" message="${x.flow}"/>
</flow>`).join('\n\n')}`)
const main = wrapMule(`${LISTENER}

${LINKED}

${ROUTES.map(flow).join('\n\n')}`)
const global = wrapMule(`<configuration defaultErrorHandler-ref="global-error-handler"/>

<error-handler name="global-error-handler">
  <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:INTERNAL_SERVER_ERROR, HTTP:SERVICE_UNAVAILABLE">
    <logger level="ERROR" message="#['An API behind Operations failed: ' ++ error.description ++ ', correlation ' ++ correlationId]"/>
    <set-variable variableName="httpStatus" value="503"/>
    <set-payload value='{ "message": "Please try again in a moment" }'/>
  </on-error-continue>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#['Request failed: ' ++ error.description ++ ', correlation ' ++ correlationId]"/>
  </on-error-propagate>
</error-handler>`)
const TEST_FILE = `src/test/munit/${APP}-test-suite.xml`
const test = wrapMule(`<munit:config name="${APP}-test-suite.xml"/>

<munit:test name="order-of-the-portal" description="order-of-the-portal">
  <munit:behavior>
    <munit-tools:mock-when processor="http:request">
      <munit-tools:then-return><munit-tools:payload value="#[{ orderId: 'O-2001', status: 'SHIPPED' }]"/></munit-tools:then-return>
    </munit-tools:mock-when>
  </munit:behavior>
  <munit:execution>
    <munit:set-event>
      <munit:attributes value="#[{ uriParams: { orderId: 'O-2001' } }]"/>
    </munit:set-event>
    <flow-ref name="${FIRST.flow}"/>
  </munit:execution>
  <munit:validation>
    <munit-tools:assert-that expression="#[payload.orderId]" is="#[MunitTools::equalTo('O-2001')]"/>
  </munit:validation>
</munit:test>`)

const checks = [
  ...ROUTES.map((x) => chk(`The flow ${x.flow}`, `An HTTP Request to the property ${urlKey(x.app)}, path ${x.theirs}${x.param ? `, with ${x.param} from attributes.uriParams` : ''}`, { flow: x.flow, has: `<http:request[^>]*\\$\\{${esc(urlKey(x.app))}\\}${esc(x.theirs)}` })),
  chk('Client credentials', 'Every HTTP Request sends client_id from client.id and client_secret from the protected property client.secret', { flow: FIRST.flow, has: "<http:headers>.*client_id.*p\\('client\\.id'\\).*client_secret.*p\\('secure::client\\.secret'\\)" }),
  chk('Configuration', 'No address of another API is typed in the project, and no database: an Experience API only calls APIs', { has: '<http:request', not: 'cloudhub|https://|<db:|<sftp:|<sap:' }),
  chk('Error handling', 'global.xml has an error handler that is the default of the application, and a failing API behind it gives 503', { in: 'global.xml', has: '<configuration[^>]*defaultErrorHandler-ref="[^"]+".*value="503"' }),
  chk('Logging', `The flow ${FIRST.flow} writes a Logger line`, { flow: FIRST.flow, has: '<logger[^>]*correlationId' }),
  chk('API Manager', 'API Autodiscovery stays, so the policies of the instance keep applying (it is in the project already)', { has: '<api-gateway:autodiscovery(?=[^>]*apiId="\\$\\{api\\.id\\}")' }),
  chk('MUnit test', `A test in src/test/munit mocks the HTTP Request, runs the flow ${FIRST.flow} with a flow reference and asserts the result`, { in: 'src/test/munit', has: `(?=.*<munit:test )(?=.*<munit-tools:mock-when )(?=.*<flow-ref name="${FIRST.flow}")` }),
]

const BRIEF = `${APP} is the Experience API of the Operations portal. It shapes what the screens read and only calls APIs. Its nine flows have their listeners; add the calls.

${ROUTES.map((x, i) => `${i + 1}. ${x.flow}: HTTP Request to \${${urlKey(x.app)}}${x.theirs} with the client headers`).join('\n')}
${ROUTES.length + 1}. global.xml: a default error handler that answers 503 when an API behind it fails
${ROUTES.length + 2}. An MUnit test: mock the HTTP Request, run ${FIRST.flow}, assert payload.orderId`

const withStudio = (s) =>
  withProject(
    s,
    projectOf({ name: APP, pkg: APP, files: { [MAIN(APP)]: startMain, [GLOBAL]: wrapMule(''), [YAML]: 'http:\n  port: "8081"\n' } }),
    taskOf({ title: 'The Operations Experience API', brief: BRIEF, checks, fixedFiles: { [GLOBAL]: global, [MAIN(APP)]: main, [TEST_FILE]: test }, doneText: `${APP} is built and tested. The task is done.`, countText: 'conditions met' }),
  )

// ---------- the deploy sheet ----------
function sheetOf(state, env) {
  return {
    props: {
      ...Object.fromEntries(DOWN.map((n) => [urlKey(n), urlOf(n, env)])),
      'client.id': state.clients.find((c) => c.name === (env === PRD ? `${APP}-prd` : APP))?.clientId,
      'api.id': env === PRD ? PRD_API_ID : state.apis.find((a) => a.env === SBX && a.label === `${APP}-sbx`)?.id,
      'anypoint.platform.client_id': state.creds[env].id,
    },
    secrets: ['client.secret', 'anypoint.platform.client_secret'],
  }
}
const sheetText = (state, env) => {
  const s = sheetOf(state, env)
  return [...Object.entries(s.props).map(([k, v]) => `${k}=${v}`), ...s.secrets.map((k) => `${k}=${PLACEHOLDER}   (press Protect)`)].join('\n')
}

// ---------- the start state ----------
function build() {
  let s = openConsole()
  s = advance(s, START - s.clock)
  s = structuredClone(withOperations(s))
  const sbxApi = s.apis.find((a) => a.env === SBX && a.label === `${APP}-sbx`)
  // the application is the learner's to build and deploy; its API, clients and contracts are in place
  s.apps = s.apps.filter((a) => a.name !== APP)
  s.clients.push({ name: `${APP}-prd`, clientId: 'bop-api-prd', clientSecret: PRD_SECRET })

  // what the Operations screens read has to run in Production too: bring the missing APIs there
  const needed = new Set()
  const visit = (name) => needed.has(name) || (needed.add(name), callsOf(estateDef(name)).forEach(visit))
  DOWN.forEach(visit)
  for (const name of needed) {
    if (appNamed(s, name, PRD)) continue
    const a = appNamed(s, name, SBX)
    const def = estateDef(name)
    const b = def.backend
    const prdApi = s.apis.find((x) => x.env === PRD && x.label === `${name}-prd`)
    const sbx = s.apis.find((x) => x.env === SBX && x.label === `${name}-sbx`)
    const id = prdApi?.id ?? String(Number(sbx.id) + 500000)
    if (!prdApi) s.apis.push({ ...structuredClone(sbx), id, env: PRD, label: `${name}-prd`, seen: false, alerts: [] })
    const props = Object.fromEntries(Object.entries({ ...a.props, 'api.id': id, 'anypoint.platform.client_id': s.creds[PRD].id, ...(b && { [b.key]: b.prd }) }).map(([k, v]) => [k, String(v).replace('internal-sbx', 'internal-prd')]))
    const secrets = { ...a.secrets, 'anypoint.platform.client_secret': s.creds[PRD].secret, ...(b && { [b.secret]: secretOf(def, PRD) }) }
    s = structuredClone({ ...finishDeploys(deployApp({ ...s, env: PRD }, { name, pkg: a.pkg, jar: a.jar, replicas: 1, vCores: 0.1, target: a.target, publicEndpoint: false, props, secrets }).state), env: SBX })
  }

  // the Production instance of the new API, and the contracts on every API it calls there
  s.apis.push({ ...structuredClone(sbxApi), id: PRD_API_ID, env: PRD, label: `${APP}-prd`, seen: false, alerts: [] })
  for (const name of DOWN) {
    const api = s.apis.find((x) => x.env === PRD && x.label === `${name}-prd`)
    api?.contracts.push({ client: `${APP}-prd`, tier: '', status: 'approved', t: s.clock })
  }

  // Key Vault holds the master copy of every secret the application needs
  const add = (name, value) => (s.systems.vaults[VAULT].secrets[name] ??= { versions: [{ id: 'f'.repeat(24) + String(name.length).padStart(8, '0'), value, created: START - 24 * HOUR, enabled: true, contentType: 'client secret' }] })
  for (const [env, client] of [[SBX, APP], [PRD, `${APP}-prd`]]) {
    add(`${APP}-clientsecret-${SUFFIX[env]}`, s.clients.find((c) => c.name === client).clientSecret)
    add(`anypoint-platform-clientsecret-${SUFFIX[env]}`, s.creds[env].secret)
  }
  seedVaultSecrets(s)

  s.env = SBX
  s.studio = []
  s.studioTasks = {}
  s.seen = {}
  s.lastCalls = []
  s.jars = s.jars.filter((j) => (typeof j === 'string' ? j : j.pkg) !== APP)
  s.mail = [{ t: START - HOUR, to: OPS, source: LEAD, subject: 'The Operations portal gets its own API', body: briefMail(s) }]
  return withStudio(s)
}

function briefMail(s) {
  const block = (env) => `${env}:\n    ${sheetText(s, env).split('\n').join('\n    ')}`
  return [
    'Hello. The screens of the Operations portal read orders, customers, products, prices, stock and shipments. Until now there is no API of their own for that.',
    `We build ${APP}, an Experience API. The portal calls it with its own client application, "${CLIENT}". It calls the Process APIs, and the System APIs where no Process API exists (customer list and prices). It holds no database login and no address typed in the code.`,
    'Its API instances, the contracts and the Key Vault secrets are in place in Sandbox and Production. Nobody types a secret: in Runtime Manager you add the property with the text from-key-vault and press Protect, then the Secrets pipeline sets the real value.',
    'THE DEPLOY SHEET',
    block(SBX),
    block(PRD),
    'Lena',
  ].join('\n\n')
}

let base = null
const start = () => {
  base ??= JSON.stringify(build())
  return JSON.parse(base)
}

// ---------- the steps ----------
const deployed = (s, env) => {
  const a = appNamed(s, APP, env)
  const jar = s.studio.find((p) => p.name === APP)?.jar
  if (a?.status !== 'Running' || !jar || a.jar !== jar || !a.autodiscovery) return false
  const want = sheetOf(s, env)
  return Object.entries(want.props).every(([k, v]) => String(a.props[k] ?? '').trim() === String(v)) && want.secrets.every((k) => k in (a.secrets ?? {}) && !(k in a.props))
}
const vaulted = (s, env) => deployed(s, env) && sheetOf(s, env).secrets.every((k) => secretRows(s, { env, app: APP }).some((r) => r.key === k && r.status === 'in sync'))
const calledOk = (s, env, path) => (s.lastCalls ?? []).some((c) => c.env === env && c.app === APP && c.status === 200 && path.test(c.path))
const FACTS = {
  order: (s) => calledOk(s, SBX, /^\/orders\/O-2001/),
  product: (s) => calledOk(s, SBX, /^\/products\/H-100/),
  customer: (s) => calledOk(s, SBX, /^\/customers\/C-7/),
  productPrd: (s) => calledOk(s, PRD, /^\/products\/H-100/),
}
const settle = (state) => Object.keys(FACTS).filter((k) => !state.seen[`gops:${k}`] && FACTS[k](state)).reduce((s, k) => mark(s, `gops:${k}`), state)
const fact = (k) => (s) => Boolean(s.seen[`gops:${k}`]) || FACTS[k](s)

let sheetState = null
const state0 = () => (sheetState ??= start())
const deployStep = (env) => ({
  title: `Deploy ${APP} to ${env}`,
  get how() {
    return `${env === PRD ? 'Switch the environment to Production. ' : 'The environment is Sandbox. '}Runtime Manager, Deploy application. Application name ${APP}, Application File: the ${APP} jar you built in Studio, 1 replica, 0.1 vCores. Keep Public endpoint ticked: the portal calls it. Add each property below (press Protect on the ones with ${PLACEHOLDER}), then Deploy.`
  },
  get code() {
    return sheetText(state0(), env)
  },
  done: (s) => deployed(s, env),
})
const vaultStep = (env) => ({
  title: `Let the pipeline set the secrets of ${APP} in ${env}`,
  how: `GitHub from the console menu, Secrets pipeline. Environment ${env}, find ${APP} and press Deploy secrets. The run log shows Get ${VAULT}/${APP}-clientsecret-${SUFFIX[env]} and the credentials of the environment, then the application restarts.`,
  done: (s) => vaulted(s, env),
})

const STEPS = [
  { title: 'Read the mail: what Operations needs', how: `Open the Inbox (top of the console). ${LEAD} says what the portal reads, which APIs answer it and the deploy sheet with every property.`, done: (s) => Boolean(s.seen.inbox) },
  ask(
    'Why the portal gets its own API',
    'The web shop has an Experience API already. Why does the Operations portal not call the API of the web shop?',
    [
      'The web shop API is too slow for staff screens',
      'Each channel has its own Experience API and its own client: it can change, be limited and be traced without touching the shop, and nobody borrows another application\'s credentials',
      'A portal cannot use HTTPS with an API of a web shop',
      'API Manager allows only one client application for one API',
    ],
    1,
    'An Experience API belongs to one channel. Its own client shows in API Manager and in the logs who called, and a change for the staff screens cannot break the shop.',
  ),
  {
    title: `Studio: build ${APP} and its MUnit test`,
    how: `Open Anypoint Studio from the console menu and open the project ${APP}. Its Task tab lists what to build: nine flows that call the APIs behind them, the error handler and one MUnit test. When all lines are ticked: Run, Run As, MUnit Test must pass. Then Project, Team, Commit and Push, which builds the jar.`,
    done: studioDone(APP),
  },
  deployStep(SBX),
  vaultStep(SBX),
  {
    title: 'Read one order as the portal',
    how: `API client (menu): application ${APP}, GET /orders/O-2001, Client ${CLIENT}, Send. 200. Then Runtime Manager, orders-prc-api, Logs: the call arrived there.`,
    done: fact('order'),
  },
  {
    title: 'Read a product and a customer',
    how: `API client: application ${APP}, GET /products/H-100, Client ${CLIENT}: 200. Then GET /customers/C-7: 200.`,
    done: (s) => fact('product')(s) && fact('customer')(s),
  },
  ask(
    'A call without a client',
    'You call GET /orders/O-2001 without any client. What answers, and why?',
    [
      '200, because the portal is inside the company network',
      '404, because the order belongs to another application',
      '401 from the Client ID Enforcement policy of the API instance: the request never reaches the flow',
      '500, because the flow cannot read the client',
    ],
    2,
    'The policy sits in front of the flow. Autodiscovery links the app to its instance, so the policy and its contracts apply.',
  ),
  deployStep(PRD),
  vaultStep(PRD),
  {
    title: 'Smoke test in Production',
    how: `Production. API client: application ${APP}, GET /products/H-100, Client ${CLIENT}: 200. A read only call, so nothing changes in any system.`,
    done: fact('productPrd'),
  },
  {
    title: 'Hypercare: an alert for Production',
    how: `Production. Monitoring, Alerts, Create Alert: Application ${APP}, Message Error Count above 0 for 1 minute, recipients ${OPS}.`,
    done: (s) => s.monAlerts.some((a) => a.enabled && a.env === PRD && a.name_ === APP && a.metric === 'Message Error Count' && String(a.recipients).includes(OPS)),
  },
]

// ---------- the solved lab ----------
function deploy(state, env) {
  const want = sheetOf(state, env)
  const p = state.studio.find((x) => x.name === APP)
  const r = deployApp({ ...state, env }, { name: APP, pkg: p.pkg ?? APP, jar: p.jar, replicas: 1, vCores: 0.1, publicEndpoint: true, autodiscovery: p.autodiscovery, props: want.props, secrets: Object.fromEntries(want.secrets.map((k) => [k, PLACEHOLDER])) })
  if (r.errors.length) throw new Error(r.errors.join(' '))
  return { ...finishDeploys(r.state), env: state.env }
}
const send = (s, env, path) => settle(callApi({ ...s, env }, { env, app: APP, method: 'GET', path, client: CLIENT, clientId: OPERATIONS_CLIENT.clientId, clientSecret: OPERATIONS_CLIENT.clientSecret }).state)

function solve(initial) {
  let s = mark(initial, 'inbox')
  s = solveProject(s, APP)
  s = deploy(s, SBX)
  s = deploySecrets(s, { env: SBX, app: APP }).state
  for (const path of ['/orders/O-2001', '/products/H-100', '/customers/C-7']) s = send(s, SBX, path)
  s = deploy({ ...s, env: SBX }, PRD)
  s = deploySecrets(s, { env: PRD, app: APP }).state
  s = send(s, PRD, '/products/H-100')
  s = addMonAlert({ ...s, env: PRD }, { title: 'Operations API errors', resource: 'Application', name_: APP, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: OPS })
  return settle({ ...s, env: SBX })
}

const lab = {
  id: 'p-golive-ops',
  group: 'Brightmart go-live',
  title: 'Go-live extra: operations-exp-api, the Experience API of the Operations portal',
  minutes: 45,
  scenario: 'The staff of Brightmart work in the Operations portal all day. Its screens read orders, customers, products, prices, stock and shipments, and they get their own Experience API for that. You build it in Anypoint Studio, test it, deploy it to Sandbox with its secrets from Key Vault, prove it, and take it to Production.',
  start,
  steps: STEPS,
  settle,
  why: 'An Experience API belongs to one channel. It has its own client and contracts, calls the APIs below it and holds no system login. Build it, test it, take its secrets from Key Vault, prove it in Sandbox, then deploy the same jar to Production with its own values, smoke test with a read and alert on errors.',
  docs: 'https://docs.mulesoft.com/general/api-led-overview',
  solve,
  answers: Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask)),
}

export const LABS = [lab]
