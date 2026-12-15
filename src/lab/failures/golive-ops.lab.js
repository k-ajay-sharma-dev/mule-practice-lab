// The guided labs that give a Brightmart app its own Experience API: Operations, the store till, the warehouse handheld
// and the driver app. Each builds its API in Studio, deploys it to Sandbox with its secrets from Key Vault, proves it,
// and takes it to Production. See platform-labs.js for the shape of a lab. The start state is the whole Brightmart
// without that application.
import { openConsole } from '../platform-project.js'
import { addMonAlert, advance, appNamed, at, callApi, deployApp, finishDeploys, HOUR, mark } from '../platform.js'
import { ask, OPS } from '../platform-kit.js'
import { deploySecrets, secretRows, seedVaultSecrets } from '../brightmart-secrets.js'
import { withChannelApi } from '../platform-enterprise.js'
import { callsOf, DRIVER_API, estateDef, HANDHELD_API, OPERATIONS_API, SAMPLE, secretOf, TILL_API, urlKey } from '../platform-enterprise-packages.js'
import { chk, GLOBAL, MAIN, projectOf, solveProject, studioDone, taskOf, withProject, wrapMule, YAML } from '../studio-kit-lifecycle.js'

const SBX = 'Sandbox'
const PRD = 'Production'
const VAULT = 'brightmart-kv'
const SUFFIX = { [SBX]: 'sbx', [PRD]: 'prd' }
const PLACEHOLDER = 'from-key-vault'
const START = at(1, 9)
const LEAD = 'Lena Dorsey, integration lead'
const urlOf = (app, env) => `https://${app}-lab1a2.internal-${SUFFIX[env]}.usa-e2.cloudhub.example/api`

const fill = (path) => path.replace(/\{(\w+)\}/g, (all, k) => SAMPLE[k])

// cfg: { id, def, portal, reads: what the screens read, proof: [first call, more calls...], prdProof, why, ask, prdApiId,
// prdSecret, title }
function channelLab(cfg) {
const DEF = cfg.def
const APP = DEF.name
const CLIENT = DEF.client.name
const PRD_API_ID = cfg.prdApiId
const DOWN = callsOf(DEF)
const [FIRST_CALL, ...MORE] = cfg.proof

// ---------- the Studio project ----------
const ROUTES = DEF.routes.map((x) => ({ flow: DEF.flows[x.p], m: x.m, path: x.p, app: x.calls[0][0], theirs: x.calls[0][2], params: [...x.p.matchAll(/\{(\w+)\}/g)].map((m) => m[1]) }))
const FIRST = ROUTES[0]
const PARAM = FIRST.params.at(-1)
const sample = `{ ${FIRST.params.map((p) => `${p}: '${SAMPLE[p]}'`).join(', ')} }`
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const LISTENER = `<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`
const LINKED = `<api-gateway:autodiscovery apiId="\${api.id}" flowRef="${FIRST.flow}" doc:name="API Autodiscovery"/>`
const CREDS = `<http:headers><![CDATA[#[{ client_id: p('client.id'), client_secret: p('secure::client.secret') }]]]></http:headers>`
const listener = (x) => `  <http:listener config-ref="HTTP_Listener_config" path="${x.path}" allowedMethods="${x.m}"/>`
const flow = (x) => `<flow name="${x.flow}">
${listener(x)}
  <logger level="INFO" message="#['${cfg.portal} ${x.flow}, correlation ' ++ correlationId]"/>
  <http:request method="${x.m}" doc:name="${x.flow}" url="\${${urlKey(x.app)}}${x.theirs}">${x.params.length ? `
    <http:uri-params><![CDATA[#[{ ${x.params.map((p) => `${p}: attributes.uriParams.${p}`).join(', ')} }]]]></http:uri-params>` : ''}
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
    <logger level="ERROR" message="#['An API behind it failed: ' ++ error.description ++ ', correlation ' ++ correlationId]"/>
    <set-variable variableName="httpStatus" value="503"/>
    <set-payload value='{ "message": "Please try again in a moment" }'/>
  </on-error-continue>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#['Request failed: ' ++ error.description ++ ', correlation ' ++ correlationId]"/>
  </on-error-propagate>
</error-handler>`)
const TEST_FILE = `src/test/munit/${APP}-test-suite.xml`
const test = wrapMule(`<munit:config name="${APP}-test-suite.xml"/>

<munit:test name="${FIRST.flow}-test" description="${FIRST.flow}-test">
  <munit:behavior>
    <munit-tools:mock-when processor="http:request">
      <munit-tools:then-return><munit-tools:payload value="#[${sample}]"/></munit-tools:then-return>
    </munit-tools:mock-when>
  </munit:behavior>
  <munit:execution>
    <munit:set-event>
      <munit:attributes value="#[{ uriParams: ${sample} }]"/>
    </munit:set-event>
    <flow-ref name="${FIRST.flow}"/>
  </munit:execution>
  <munit:validation>
    <munit-tools:assert-that expression="#[payload.${PARAM}]" is="#[MunitTools::equalTo('${SAMPLE[PARAM]}')]"/>
  </munit:validation>
</munit:test>`)

const checks = [
  ...ROUTES.map((x) => chk(`The flow ${x.flow}`, `An HTTP Request to the property ${urlKey(x.app)}, path ${x.theirs}${x.params.length ? `, with ${x.params.join(' and ')} from attributes.uriParams` : ''}`, { flow: x.flow, has: `<http:request[^>]*\\$\\{${esc(urlKey(x.app))}\\}${esc(x.theirs)}` })),
  chk('Client credentials', 'Every HTTP Request sends client_id from client.id and client_secret from the protected property client.secret', { flow: FIRST.flow, has: "<http:headers>.*client_id.*p\\('client\\.id'\\).*client_secret.*p\\('secure::client\\.secret'\\)" }),
  chk('Configuration', 'No address of another API is typed in the project, and no database: an Experience API only calls APIs', { has: '<http:request', not: 'cloudhub|https://|<db:|<sftp:|<sap:' }),
  chk('Error handling', 'global.xml has an error handler that is the default of the application, and a failing API behind it gives 503', { in: 'global.xml', has: '<configuration[^>]*defaultErrorHandler-ref="[^"]+".*value="503"' }),
  chk('Logging', `The flow ${FIRST.flow} writes a Logger line`, { flow: FIRST.flow, has: '<logger[^>]*correlationId' }),
  chk('API Manager', 'API Autodiscovery stays, so the policies of the instance keep applying (it is in the project already)', { has: '<api-gateway:autodiscovery(?=[^>]*apiId="\\$\\{api\\.id\\}")' }),
  chk('MUnit test', `A test in src/test/munit mocks the HTTP Request, runs the flow ${FIRST.flow} with a flow reference and asserts the result`, { in: 'src/test/munit', has: `(?=.*<munit:test )(?=.*<munit-tools:mock-when )(?=.*<flow-ref name="${FIRST.flow}")` }),
]

const BRIEF = `${APP} is the Experience API of ${cfg.portal}. It shapes what its screens read and only calls APIs. Its flows have their listeners; add the calls.

${ROUTES.map((x, i) => `${i + 1}. ${x.flow}: HTTP Request to \${${urlKey(x.app)}}${x.theirs} with the client headers`).join('\n')}
${ROUTES.length + 1}. global.xml: a default error handler that answers 503 when an API behind it fails
${ROUTES.length + 2}. An MUnit test: mock the HTTP Request, run ${FIRST.flow}, assert payload.${PARAM}`

const withStudio = (s) =>
  withProject(
    s,
    projectOf({ name: APP, pkg: APP, files: { [MAIN(APP)]: startMain, [GLOBAL]: wrapMule(''), [YAML]: 'http:\n  port: "8081"\n' } }),
    taskOf({ title: DEF.title, brief: BRIEF, checks, fixedFiles: { [GLOBAL]: global, [MAIN(APP)]: main, [TEST_FILE]: test }, doneText: `${APP} is built and tested. The task is done.`, countText: 'conditions met' }),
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
  s = structuredClone(withChannelApi(s, DEF))
  const sbxApi = s.apis.find((a) => a.env === SBX && a.label === `${APP}-sbx`)
  // the application is the learner's to build and deploy; its API, clients and contracts are in place
  s.apps = s.apps.filter((a) => a.name !== APP)
  s.clients.push({ name: `${APP}-prd`, clientId: `${DEF.client.clientId}-api-prd`, clientSecret: cfg.prdSecret })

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
  s.mail = [{ t: START - HOUR, to: OPS, source: LEAD, subject: `${cfg.portal} gets its own API`, body: briefMail(s) }]
  return withStudio(s)
}

function briefMail(s) {
  const block = (env) => `${env}:\n    ${sheetText(s, env).split('\n').join('\n    ')}`
  return [
    `Hello. ${cfg.reads} Until now there is no API of its own for that.`,
    `We build ${APP}, an Experience API. It is called with its own client application, "${CLIENT}". It calls the APIs below it, holds no database login and has no address typed in the code.`,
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
const calledOk = (s, env, path) => (s.lastCalls ?? []).some((c) => c.env === env && c.app === APP && c.status === 200 && c.path.startsWith(fill(path)))
const FACTS = {
  first: (s) => calledOk(s, SBX, FIRST_CALL),
  ...Object.fromEntries(MORE.map((p, i) => [`more${i}`, (s) => calledOk(s, SBX, p)])),
  prd: (s) => calledOk(s, PRD, cfg.prdProof),
}
const settle = (state) => Object.keys(FACTS).filter((k) => !state.seen[`${cfg.id}:${k}`] && FACTS[k](state)).reduce((s, k) => mark(s, `${cfg.id}:${k}`), state)
const fact = (k) => (s) => Boolean(s.seen[`${cfg.id}:${k}`]) || FACTS[k](s)

let sheetState = null
const state0 = () => (sheetState ??= start())
const deployStep = (env) => ({
  title: `Deploy ${APP} to ${env}`,
  get how() {
    return `${env === PRD ? 'Switch the environment to Production. ' : 'The environment is Sandbox. '}Runtime Manager, Deploy application. Application name ${APP}, Application File: the ${APP} jar you built in Studio, 1 replica, 0.1 vCores. Keep Public endpoint ticked: ${cfg.portal} calls it. Add each property below (press Protect on the ones with ${PLACEHOLDER}), then Deploy.`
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
  { title: `Read the mail: what ${cfg.portal} needs`, how: `Open the Inbox (top of the console). ${LEAD} says what the screens read, which APIs answer it and the deploy sheet with every property.`, done: (s) => Boolean(s.seen.inbox) },
  ask(...cfg.ask),
  {
    title: `Studio: build ${APP} and its MUnit test`,
    how: `Open Anypoint Studio from the console menu and open the project ${APP}. Its Task tab lists what to build: ${ROUTES.length} flows that call the APIs behind them, the error handler and one MUnit test. When all lines are ticked: Run, Run As, MUnit Test must pass. Then Project, Team, Commit and Push, which builds the jar.`,
    done: studioDone(APP),
  },
  deployStep(SBX),
  vaultStep(SBX),
  {
    title: `Make the first call as ${CLIENT}`,
    how: `API client (menu): application ${APP}, GET ${fill(FIRST_CALL)}, Client ${CLIENT}, Send. 200. Then Runtime Manager, ${ROUTES[0].app}, Logs: the call arrived there.`,
    done: fact('first'),
  },
  {
    title: 'Read the rest of what the screens need',
    how: `API client: application ${APP}, Client ${CLIENT}: ${MORE.map((p) => `GET ${fill(p)}`).join(', then ')}. Each answers 200.`,
    done: (s) => MORE.every((p, i) => fact(`more${i}`)(s)),
  },
  ask(
    'A call without a client',
    `You call GET ${fill(FIRST_CALL)} without any client. What answers, and why?`,
    [
      '200, because the app is inside the company network',
      '404, because the record belongs to another application',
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
    how: `Production. API client: application ${APP}, GET ${fill(cfg.prdProof)}, Client ${CLIENT}: 200. A read only call, so nothing changes in any system.`,
    done: fact('prd'),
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
const send = (s, env, path) => settle(callApi({ ...s, env }, { env, app: APP, method: 'GET', path, client: CLIENT, clientId: DEF.client.clientId, clientSecret: DEF.client.clientSecret }).state)

function solve(initial) {
  let s = mark(initial, 'inbox')
  s = solveProject(s, APP)
  s = deploy(s, SBX)
  s = deploySecrets(s, { env: SBX, app: APP }).state
  for (const path of cfg.proof) s = send(s, SBX, fill(path))
  s = deploy({ ...s, env: SBX }, PRD)
  s = deploySecrets(s, { env: PRD, app: APP }).state
  s = send(s, PRD, fill(cfg.prdProof))
  s = addMonAlert({ ...s, env: PRD }, { title: `${APP} errors`, resource: 'Application', name_: APP, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: OPS })
  return settle({ ...s, env: SBX })
}

return {
  id: cfg.id,
  group: 'Brightmart go-live',
  title: cfg.title,
  minutes: 45,
  scenario: `${cfg.reads} It gets its own Experience API for that. You build ${APP} in Anypoint Studio, test it, deploy it to Sandbox with its secrets from Key Vault, prove it, and take it to Production.`,
  start,
  steps: STEPS,
  settle,
  why: 'An Experience API belongs to one channel. It has its own client and contracts, calls the APIs below it and holds no system login. Build it, test it, take its secrets from Key Vault, prove it in Sandbox, then deploy the same jar to Production with its own values, smoke test with a read and alert on errors.',
  docs: 'https://docs.mulesoft.com/general/api-led-overview',
  solve,
  answers: Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask)),
}
}

const why = (channel, other) => [
  `Why ${channel} gets its own API`,
  `${other} has an Experience API already. Why does ${channel} not call that one?`,
  [
    'The other API is too slow for this screen',
    'Each channel has its own Experience API and its own client: it can change, be limited and be traced without touching the other, and nobody borrows another application\'s credentials',
    'Two applications can not use HTTPS against the same API',
    'API Manager allows only one client application for one API',
  ],
  1,
  'An Experience API belongs to one channel. Its own client shows in API Manager and in the logs who called, and a change for one screen cannot break another.',
]

export const LABS = [
  channelLab({
    id: 'p-golive-ops', def: OPERATIONS_API, portal: 'the Operations portal', prdApiId: '18990100', prdSecret: 'bop-api-prd-secret-52',
    title: 'Go-live extra: operations-exp-api, the Experience API of the Operations portal',
    reads: 'The staff of Brightmart work in the Operations portal all day: its screens read orders, customers, products, prices, stock and shipments.',
    proof: ['/orders/{orderId}', '/products/{sku}', '/customers/{customerId}'], prdProof: '/products/{sku}',
    ask: why('the Operations portal', 'The web shop'),
  }),
  channelLab({
    id: 'p-golive-till', def: TILL_API, portal: 'the store till', prdApiId: '18990200', prdSecret: 'btl-api-prd-secret-71',
    title: 'Go-live extra: store-till-exp-api, the Experience API of the store till',
    reads: 'The cashiers work on the till: it reads the figures of the store, what the store has of an article and the product.',
    proof: ['/stores/{storeId}/dashboard', '/stores/{storeId}/stock/{sku}', '/products/{sku}'], prdProof: '/products/{sku}',
    ask: why('the store till', 'The tablet of the store staff'),
  }),
  channelLab({
    id: 'p-golive-handheld', def: HANDHELD_API, portal: 'the warehouse handheld', prdApiId: '18990300', prdSecret: 'bhh-api-prd-secret-18',
    title: 'Go-live extra: warehouse-handheld-exp-api, the Experience API of the handheld',
    reads: 'The warehouse staff carry handhelds: they read the order to pick, the delivery to receive and the stock of an article.',
    proof: ['/orders/{orderId}', '/purchase-orders/{poId}', '/availability/{sku}'], prdProof: '/availability/{sku}',
    ask: why('the warehouse handheld', 'The Operations portal'),
  }),
  channelLab({
    id: 'p-golive-driver', def: DRIVER_API, portal: 'the driver app', prdApiId: '18990400', prdSecret: 'bdr-api-prd-secret-95',
    title: 'Go-live extra: driver-exp-api, the Experience API of the driver app',
    reads: 'The delivery drivers use an app on their phone: it reads the parcel of a stop and its order.',
    proof: ['/shipments/{orderId}', '/orders/{orderId}'], prdProof: '/shipments/{orderId}',
    ask: why('the driver app', 'The mobile app of the customers'),
  }),
]
