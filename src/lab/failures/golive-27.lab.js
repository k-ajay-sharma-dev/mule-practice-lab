// The guided lab p-golive-27: "Browsing and prices". The learner builds the six apps behind the product page of the web
// shop, and version 1 of the products API (four System APIs, two Process APIs, one Experience API), releases them to Sandbox with the secrets of Key Vault,
// goes to Production and watches it. See platform-labs.js for the shape of a lab; the start state is golive-27/base.js and
// the Studio projects are golive-27/studio.js.
import { addMonAlert, advance, apiStatus, callApi, deployApp, finishDeploys, mark, markStudioTask, MINUTE, saveStudioFiles, setBackend } from '../platform.js'
import { ask } from '../platform-kit.js'
import { deploySecrets, secretRows } from '../brightmart-secrets.js'
import { approve, commitStudio, createBranch, merge, openPullRequest } from '../github.js'
import { APPS, AVAILABILITY, CATALOG, PRD, PRICES, PRODUCTS, PRODUCTS_V1, PROMOTIONS, QA_CLIENT, QA_ID, QA_SECRET, SBX, SHOP, SIZES, SPACE, startState, secretKeyOf, sheetOf, SYSTEMS, WEB_CLIENT } from './golive-27/base.js'
import { addProjects, built, ORDER } from './golive-27/studio.js'

const OPS = 'ops@brightmart.example'
const appIn = (s, env, name) => s.apps.find((a) => a.env === env && a.name === name)

// ---------- what the checks read ----------

const jarOf = (s, name) => s.studio?.find((p) => p.name === name)?.jar
// deployed with the jar of the learner's commit, the properties of the sheet and the protected keys, in the right way
function deployed(s, env, name) {
  const a = appIn(s, env, name)
  if (a?.status !== 'Running' || !jarOf(s, name) || a.jar !== jarOf(s, name)) return false
  const props = sheetOf(env, name)
  if (Object.entries(props).some(([k, v]) => String(a.props?.[k] ?? '').trim() !== v)) return false
  if (![secretKeyOf(name), 'anypoint.platform.client_secret'].every((k) => a.secrets?.[k])) return false
  if (name !== SHOP && a.publicEndpoint !== false) return false
  return env === SBX || (a.replicas >= SIZES[name][0] && a.vCores >= SIZES[name][1])
}
const allDeployed = (env, names) => (s) => names.every((n) => deployed(s, env, n))
const fromVault = (env, names) => (s) =>
  names.every((n) => {
    const rows = secretRows(s, { env, app: n })
    const api = s.apis.find((a) => a.env === env && a.label === `${n}-${env === SBX ? 'sbx' : 'prd'}`)
    return rows.length > 0 && rows.every((r) => r.status === 'in sync') && apiStatus(s, api) === 'Active'
  }) && Boolean(s.secretRuns?.length) // the list of runs is short, so an older run may be gone

// facts of the calls of the API client, kept once they were true (the list of the last calls moves on)
function settle(state) {
  const facts = []
  const priceUp = state.backends?.pricing?.up !== false
  for (const c of state.lastCalls ?? []) {
    const env = c.env === SBX ? 'sbx' : 'prd'
    if (c.app === SHOP && c.method === 'GET' && c.path === '/products/H-100' && c.status === 200) {
      facts.push(`g27:ok:${env}`)
      if (state.seen['g27:drill:down'] && priceUp && c.t > state.seen['g27:drill:down']) facts.push('g27:drill:back')
    }
    if (c.app === SHOP && c.status === 404) facts.push(`g27:404:${env}`)
    if (c.app === SHOP && c.env === PRD && c.status >= 500 && !priceUp) facts.push('g27:drill:down')
    if (c.app === PROMOTIONS && c.method === 'POST' && c.status === 200) facts.push('g27:promo')
    if (c.app === PRODUCTS_V1 && c.method === 'GET' && c.status === 200) facts.push('g27:v1')
  }
  return facts.reduce(mark, state)
}

const released = (s) => (s.github?.repos?.[SHOP]?.prs ?? []).some((p) => p.status === 'merged' && p.deploy?.app && !p.deploy.error)
const alertOn = (s, name) => s.monAlerts.some((x) => x.enabled && x.env === PRD && x.resource === 'Application' && x.name_ === name && x.metric === 'Message Error Count' && String(x.recipients ?? '').includes(OPS))

// ---------- the steps ----------

const studio = (name, title, what) => ({
  title,
  how: `Open Anypoint Studio from the console menu, project ${name}, and do the task in its Task tab: ${what}. Then Run As, MUnit Test until every test is green, and Project, Team, Commit and Push. The tick needs all three: the task, green tests and the commit.`,
  done: (s) => built(s, name),
})
const RM = (env) => `Console menu, Runtime Manager, environment ${env}, Deploy application. Application name exactly as on the sheet, Application File the jar of your project, Deployment Target Private Space ${SPACE}, then the replicas and vCores, the Ingress tab (Use a public endpoint only where the sheet says so) and the Properties tab: the plain properties of the sheet, and each protected property (tick Protected) with the placeholder set-by-pipeline.`

// the right answer of a question does not always sit in the same place
const ORDERS = [[1, 3, 0, 2], [2, 0, 3, 1], [3, 2, 1, 0], [0, 1, 2, 3]]
let turn = 0
const mixed = (step) => {
  if (!step.ask) return step
  const order = ORDERS[turn++ % ORDERS.length]
  return { ...step, options: order.map((k) => step.options[k]), right: order.indexOf(step.right) }
}

const STEPS = [
  { title: 'Read the requirement and the deploy sheets', how: 'Open the Inbox from the menu under Lab tools: the requirement of Lena, the deploy sheet of Sandbox and the one of Production.', done: (s) => Boolean(s.seen.inbox) },
  ask(
    'What each layer does here',
    'The web shop shows a product page. Which app should read the price engine?',
    ['web-shop-exp-api, because it is the app that shows the price', 'prices-sys-api only: the System API owns the connection and the key of the price engine, and everyone else asks it', 'catalog-prc-api, because it joins the data', 'Every app that needs a price, each with its own key'],
    1,
    'One System API per system. It holds the connection and the key, so a change of the engine, or a rotated key, is one app. The Process API joins answers, the Experience API shapes them for one channel.',
  ),
  studio(PRODUCTS, 'Studio: build products-sys-api', 'the connection to the PIM, the two flows, the error handler and the first MUnit test'),
  studio(PRODUCTS_V1, 'Studio: build products-sys-api-v1, the old version 1', 'the old contract with sku, name and category, which the store dashboard still reads'),
  studio(PRICES, 'Studio: build prices-sys-api', 'the price engine connection, the two flows, errors and tests'),
  studio(PROMOTIONS, 'Studio: build promotions-sys-api', 'the evaluation of a cart and one promotion, with the API key of the engine, errors and a test'),
  studio(AVAILABILITY, 'Studio: build availability-prc-api', 'the stock of SAP and the count of the store joined, and the store failing without stopping the answer'),
  studio(CATALOG, 'Studio: build catalog-prc-api', 'one product joined from three System and Process APIs'),
  studio(SHOP, 'Studio: build web-shop-exp-api', 'the product page of the web shop, with only the fields it shows'),
  { title: 'Deploy the four System APIs to Sandbox', how: `${RM(SBX)} Deploy ${SYSTEMS.join(', ')}.`, done: allDeployed(SBX, SYSTEMS) },
  {
    title: 'Let the pipeline set their secrets from Key Vault',
    how: 'Console menu, GitHub, Secrets pipeline. The table shows the protected properties as "not from the vault". Press Deploy secrets for each of the four apps (Sandbox). Then check: every row "in sync", and in API Manager the four Sandbox instances are Active. Before this run the placeholder was the secret, so the backend would have refused every call.',
    done: fromVault(SBX, SYSTEMS),
  },
  { title: 'Deploy the Process APIs to Sandbox', how: `${RM(SBX)} Deploy ${AVAILABILITY} and ${CATALOG}, with their own properties from the sheet.`, done: allDeployed(SBX, [AVAILABILITY, CATALOG]) },
  { title: 'Deploy the Experience API to Sandbox', how: `${RM(SBX)} Deploy ${SHOP}. It is the only one with a public endpoint.`, done: allDeployed(SBX, [SHOP]) },
  { title: 'Set the secrets of the Process and Experience APIs', how: 'GitHub, Secrets pipeline: Deploy secrets for availability-prc-api, catalog-prc-api and web-shop-exp-api in Sandbox. Then API Manager: all seven Sandbox instances are Active.', done: fromVault(SBX, [AVAILABILITY, CATALOG, SHOP]) },
  {
    title: 'Open the product page in Sandbox',
    how: `API client of the console (or Runtime Manager, ${SHOP}, Send request): GET /products/H-100 on ${SHOP} in Sandbox, with the client application ${WEB_CLIENT}. The answer is 200 with the name from the PIM, the price from the price engine and available from the stock.`,
    done: (s) => Boolean(s.seen['g27:ok:sbx']),
  },
  { title: 'Ask for a product that does not exist', how: `Same call with GET /products/H-999. A good API says 404 Not found, not 500.`, done: (s) => Boolean(s.seen['g27:404:sbx']) },
  {
    title: 'Follow one request through the layers',
    how: `Runtime Manager, Sandbox: open the logs of ${SHOP}, ${CATALOG}, ${PRODUCTS}, ${PRICES} and ${AVAILABILITY} and find the same event ID in each, from your last request. In Anypoint Visualizer you see the same lines drawn.`,
    done: (s) => [SHOP, CATALOG, PRODUCTS, PRICES, AVAILABILITY].every((n) => s.seen[`logs:${n}`]),
  },
  ask(
    'Where the numbers came from',
    'In the logs, which calls did availability-prc-api make for the product page?',
    ['It read SAP directly with a BAPI', 'It called inventory-sys-api (the stock in SAP) and pos-sys-api (the count of store S-12)', 'It read a copy of the stock that a nightly job wrote', 'It asked catalog-prc-api'],
    1,
    'A Process API asks System APIs. The stock figure is what SAP has available now, and the store count comes from the till database through pos-sys-api.',
  ),
  {
    title: 'Test promotions-sys-api, which nothing calls yet',
    how: `Runtime Manager, Sandbox, ${PROMOTIONS}, Ingress: tick Use a public endpoint and apply, for the test only. API client: POST /promotions/evaluate with body {"cartId":"K-55"}, client application ${QA_CLIENT}. You see a discount of 0.5. Then untick the public endpoint and apply again.`,
    done: (s) => Boolean(s.seen['g27:promo']) && appIn(s, SBX, PROMOTIONS)?.publicEndpoint === false,
  },
  {
    title: 'Prove that version 1 still answers the old way',
    how: `Runtime Manager, Sandbox, ${PRODUCTS_V1}, Ingress: tick Use a public endpoint and apply, for the test only. API client: GET /products/H-100 on ${PRODUCTS_V1}, client application ${QA_CLIENT}. You see sku, name and category. Version 2 (${PRODUCTS}) also gives brand, images and attributes: compare the two specifications in Exchange. Then untick the public endpoint and apply again.`,
    done: (s) => Boolean(s.seen['g27:v1']) && appIn(s, SBX, PRODUCTS_V1)?.publicEndpoint === false,
  },
  { title: 'Release through Git and the pipeline', how: `In a team nobody changes an app by hand. Console menu, GitHub, repository ${SHOP}: create a branch with a commit (start the message with BM-270), open a pull request, Approve as the reviewer, Merge. The release workflow builds, runs MUnit and its deploy-sandbox job sends the app to Sandbox. Open the pull request and read the run.`, done: released },
  { title: 'Deploy the seven apps to Production, System APIs first', how: `QA signed Sandbox off. The jars are the same, only the properties change: take the Production sheet. ${RM(PRD)} Replicas and vCores as on the sheet. Order: ${SYSTEMS.join(', ')}, then ${AVAILABILITY}, ${CATALOG}, ${SHOP}.`, done: allDeployed(PRD, APPS) },
  { title: 'Production secrets from Key Vault', how: 'GitHub, Secrets pipeline: Deploy secrets for each of the seven apps in Production (the "-prd" secrets of the vault). Then API Manager, Production: the seven instances are Active.', done: fromVault(PRD, APPS) },
  { title: 'Smoke test in Production', how: `API client, environment Production: GET /products/H-100 on ${SHOP} with ${WEB_CLIENT} (200), then GET /products/H-999 (404).`, done: (s) => Boolean(s.seen['g27:ok:prd'] && s.seen['g27:404:prd']) },
  { title: 'Be told when it breaks', how: `Hypercare. Monitoring, Alerts, Production: an alert on Application ${SHOP}, metric Message Error Count above 0 for 1 minute, to ${OPS}. The same for ${CATALOG}.`, done: (s) => alertOn(s, SHOP) && alertOn(s, CATALOG) },
  {
    title: 'Hypercare drill: the price engine stops',
    how: `Console, Backends (Tools): stop the price and promotion engine. Send GET /products/H-100 on ${SHOP} in Production: it fails. Read the logs of ${PRICES} to see why, and move the clock 2 minutes for the alert mail. Start the engine again and send the call once more: 200.`,
    done: (s) => Boolean(s.seen['g27:drill:back']),
  },
  ask(
    'Version 1 of the products API',
    'products-sys-api version 1 (the app products-sys-api-v1) runs next to version 2 in Production. Version 1 answers sku, name and category. Version 2 adds brand, images and attributes. store-ops-prc-api still calls version 1. What do you do with version 1 after this go-live?',
    ['Delete it today, version 2 is live', 'Leave it running: store-ops-prc-api still calls it. Move that consumer to version 2 first, then deprecate and retire v1', 'Point the web shop at it as a fallback', 'Rename version 2 to version 1'],
    1,
    'Two versions run side by side so that no consumer breaks on the day version 2 arrives. The store team moves by changing its address (the property products-sys-v1.url) and asking for access to version 2, then testing and releasing. Version 1 is retired when nobody calls it: the Instances page of the asset in Exchange and the contracts of the API instance show who still does.',
  ),
  ask(
    'The handover to support',
    'Support gets a call: "the product page is down". What is the first thing the handover should tell them?',
    ['Restart every app', 'Send the request, take the correlation ID or event ID of the answer, search it in the logs of the apps and find the lowest layer that failed: the System API log names the system', 'Roll back all seven apps', 'Wait for the alert to clear'],
    1,
    'One ID through every layer turns "the page is down" into "the price engine refuses the token". That is why every flow logs it.',
  ),
].map(mixed)

// ---------- the solution ----------

const studioWork = (s, name) => commitStudio(markStudioTask(saveStudioFiles(s, name, { ...s.studio.find((p) => p.name === name).files, ...s.studioTasks[name].fixedFiles }), name), name)

function deploy(s, env, name) {
  const p = s.studio.find((x) => x.name === name)
  const [replicas, vCores] = env === PRD ? SIZES[name] : [1, 0.1]
  const r = deployApp({ ...s, env }, {
    name, pkg: name, jar: p.jar, target: SPACE, replicas, vCores, publicEndpoint: name === SHOP, raml: p.raml, autodiscovery: p.autodiscovery,
    props: { ...sheetOf(env, name) }, secrets: { [secretKeyOf(name)]: 'set-by-pipeline', 'anypoint.platform.client_secret': 'set-by-pipeline' },
  })
  if (r.errors.length) throw new Error(`${name} (${env}): ${r.errors.join(' ')}`)
  return { ...finishDeploys(r.state), env: s.env }
}

function solve(start) {
  const clientOf = (s, name) => s.clients.find((c) => c.name === name)
  let s = mark(start, 'inbox')
  const send = (env, app, path, who = WEB_CLIENT, method = 'GET', body) => {
    const c = who === QA_CLIENT ? { clientId: QA_ID, clientSecret: QA_SECRET } : clientOf(s, who)
    s = settle(callApi(s, { env, app, method, path, body, clientId: c.clientId, clientSecret: c.clientSecret }).state)
  }
  const secrets = (env, names) => {
    for (const n of names) s = deploySecrets(s, { env, app: n }).state
  }
  for (const n of ORDER) s = studioWork(s, n)
  for (const n of SYSTEMS) s = deploy(s, SBX, n)
  secrets(SBX, SYSTEMS)
  for (const n of [AVAILABILITY, CATALOG, SHOP]) s = deploy(s, SBX, n)
  secrets(SBX, [AVAILABILITY, CATALOG, SHOP])
  send(SBX, SHOP, '/products/H-100')
  send(SBX, SHOP, '/products/H-999')
  for (const n of [SHOP, CATALOG, PRODUCTS, PRICES, AVAILABILITY]) s = mark(s, `logs:${n}`)
  const publicly = (name, on) => {
    const a = appIn(s, SBX, name)
    const r = deployApp({ ...s, env: SBX }, { name: a.name, pkg: a.pkg, jar: a.jar, editing: true, replicas: a.replicas, vCores: a.vCores, target: a.target, publicEndpoint: on, raml: a.raml, autodiscovery: a.autodiscovery, props: { ...a.props }, secrets: { ...a.secrets } })
    s = { ...finishDeploys(r.state), env: s.env }
  }
  publicly(PROMOTIONS, true)
  send(SBX, PROMOTIONS, '/promotions/evaluate', QA_CLIENT, 'POST', '{"cartId":"K-55"}')
  publicly(PROMOTIONS, false)
  publicly(PRODUCTS_V1, true)
  send(SBX, PRODUCTS_V1, '/products/H-100', QA_CLIENT)
  publicly(PRODUCTS_V1, false)
  const branch = 'BM-270-release-browsing'
  s = createBranch(s, SHOP, branch, 'BM-270: release browsing and prices')
  s = openPullRequest(s, SHOP, { branch, title: 'BM-270: release browsing and prices', body: 'The product page of the web shop.' })
  const pr = s.github.repos[SHOP].prs.at(-1).id
  s = finishDeploys(merge(approve(s, SHOP, pr), SHOP, pr))
  for (const n of APPS) s = deploy(s, PRD, n)
  secrets(PRD, APPS)
  send(PRD, SHOP, '/products/H-100')
  send(PRD, SHOP, '/products/H-999')
  for (const n of [SHOP, CATALOG]) s = { ...addMonAlert({ ...s, env: PRD }, { title: `${n} errors in Production`, resource: 'Application', name_: n, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: OPS }), env: s.env }
  s = setBackend(s, 'pricing', { up: false })
  send(PRD, SHOP, '/products/H-100')
  s = settle(advance(s, 2 * MINUTE))
  s = setBackend(s, 'pricing', { up: true })
  s = advance(s, MINUTE)
  send(PRD, SHOP, '/products/H-100')
  return settle(advance(s, 5 * MINUTE))
}

const lab = {
  id: 'p-golive-27',
  group: 'Brightmart go-live',
  title: 'Go-live part 17: browsing and prices, the product page from the requirement to Production',
  minutes: 200,
  scenario: `The web shop of Brightmart goes live, and it starts with browsing: a customer opens a product and sees its name, its price and whether it can be bought. You build all six apps behind that page, and version 1 of the products API that the stores still use, in Anypoint Studio (products-sys-api, products-sys-api-v1, prices-sys-api, promotions-sys-api, availability-prc-api, catalog-prc-api and web-shop-exp-api), with MUnit tests, release them to Sandbox, take every secret from Azure Key Vault, go to Production, prove it and watch it. The Inbox has the requirement and the deploy sheets in plain English.`,
  start() {
    return addProjects(startState())
  },
  steps: STEPS,
  settle,
  why: 'A product page is one request and six apps. The System APIs each own one system and its key, the Process APIs join their answers, and the Experience API gives one channel what it shows. The jar that passes in Sandbox is the jar that goes to Production: only properties differ, and the secrets come from Key Vault through the pipeline, never from a keyboard. An MUnit test mocks the systems and proves the mapping and the errors before a deploy. In Production an error alert and one correlation ID through every layer are what turn an outage into a five minute diagnosis.',
  docs: 'https://docs.mulesoft.com/general/api-led-connectivity',
  solve,
  answers: Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([, r]) => r !== undefined)),
}

export const LABS = [lab]
