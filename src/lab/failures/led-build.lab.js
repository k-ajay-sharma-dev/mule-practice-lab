// The guided lab p-led-build: the learner builds a whole API-led project of Brightmart from nothing. Ten APIs, bottom up:
// five System APIs, three Process APIs and two Experience APIs. Each API follows the same path: the spec in Design Center,
// the mock, Exchange, Studio with Commit and push, the API instance, the contracts of its callers, the deployment with its
// properties. See platform-labs.js for the shape of a lab. The steps are made by one helper per layer.
import {
  addMonAlert, apiStatus, appNamed, applyPolicy, at, callApi, deployApp, finishDeploys, jarsOf, mark, newPlatform, pairing, requestAccess, setContract, setStudio,
} from '../platform.js'
import { ask, until } from '../platform-kit.js'
import { e2e, isSecret } from '../platform-e2e-kit.js'
import { commitStudio } from '../github.js'
import { LAYER_PROPERTY } from '../platform-led.js'
import { internal, PRIVATE_SPACE } from '../platform-project.js'
import { AUDIENCE, CALLERS, HOSTS } from './led-build.pkg.js'

const GROUP = 'API-led project'
const ALERT_TO = 'api-platform@brightmart.example'
const SBX = 'Sandbox'
const READ = { mobile: 'shop:read', partner: 'partner:read' }
const WRITE = { mobile: 'shop:write', partner: 'partner:write' }

// the client applications of the project: each caller has its own, with its own contract on each API it calls
const CLIENT = {
  fulfilment: { name: 'Fulfilment Process App', clientId: 'ful-31a7', clientSecret: 'ful-secret-41' },
  customer360: { name: 'Customer 360 Process App', clientId: 'c36-5b20', clientSecret: 'c36-secret-72' },
  availability: { name: 'Availability Process App', clientId: 'ava-92c4', clientSecret: 'ava-secret-18' },
  mobile: { name: 'Mobile Experience App', clientId: 'mox-17d3', clientSecret: 'mox-secret-55' },
  partner: { name: 'Partner Experience App', clientId: 'pox-6e48', clientSecret: 'pox-secret-09' },
  mobileApp: { name: CALLERS.mobile, clientId: 'bma-4f21', clientSecret: 'bma-secret-63' },
  partnerPortal: { name: CALLERS.partner, clientId: 'bpp-82ab', clientSecret: 'bpp-secret-27' },
}

// ---------- the ten APIs ----------

// a small RAML: each item is { m, p, s, d, ex, mock } with the method, the path, the status, the text, the example and a path to try
function ramlOf(title, items) {
  const paths = [...new Set(items.map((i) => i.p))]
  const body = paths
    .map((p) => {
      const methods = items
        .filter((i) => i.p === p)
        .map((i) => `  ${i.m.toLowerCase()}:\n    description: ${i.d}\n    responses:\n      ${i.s}:\n        body:\n          example: |\n            ${JSON.stringify(i.ex)}\n`)
        .join('')
      return `${p}:\n${methods}`
    })
    .join('')
  return `#%RAML 1.0\ntitle: ${title}\nversion: v1\nmediaType: application/json\n${body}`
}
const url = (app) => internal(app, SBX)

const DEFS = [
  {
    key: 'customer', layer: 'System', short: 'Customer SAPI', name: 'Brightmart Customer System API', app: 'brightmart-customer-sapi', backend: 'SQL Server',
    items: [
      { m: 'GET', p: '/customers/{customerId}', s: 200, d: 'One customer', ex: { customerId: 'C-2001', name: 'Harbor Grocers', email: 'orders@harborgrocers.example', tier: 'GOLD' }, mock: '/customers/C-2001' },
      { m: 'GET', p: '/customers/{customerId}/addresses', s: 200, d: 'The addresses of one customer', ex: [{ customerId: 'C-2001', type: 'shipping', city: 'Dublin' }], mock: '/customers/C-2001/addresses' },
    ],
    props: { 'db.host': HOSTS.customer, 'db.user': 'mule_customer' }, secrets: { 'db.password': 'Cust-Sbx-Lab-1' },
  },
  {
    key: 'order', layer: 'System', short: 'Order SAPI', name: 'Brightmart Order System API', app: 'brightmart-order-sapi', backend: 'Oracle',
    items: [
      { m: 'GET', p: '/orders/{orderId}', s: 200, d: 'One order', ex: { orderId: 'O-5001', status: 'PACKED', customerId: 'C-2001', sku: 'SKU-3001', total: 42.5 }, mock: '/orders/O-5001' },
      { m: 'POST', p: '/orders', s: 201, d: 'Create an order', ex: { orderId: 'O-5050' }, mock: '/orders' },
      { m: 'GET', p: '/order-history/{customerId}', s: 200, d: 'The orders of one customer', ex: [{ orderId: 'O-5001', total: 42.5, status: 'PACKED' }], mock: '/order-history/C-2001' },
    ],
    props: { 'db.host': HOSTS.order, 'db.user': 'mule_orders' }, secrets: { 'db.password': 'Ord-Sbx-Lab-2' },
  },
  {
    key: 'inventory', layer: 'System', short: 'Inventory SAPI', name: 'Brightmart Inventory System API', app: 'brightmart-inventory-sapi', backend: 'PostgreSQL',
    items: [
      { m: 'GET', p: '/stock/{sku}', s: 200, d: 'The stock of one product', ex: { sku: 'SKU-3001', available: 24, warehouse: 'DUB-1' }, mock: '/stock/SKU-3001' },
      { m: 'POST', p: '/reservations', s: 201, d: 'Reserve stock for an order', ex: { reservationId: 'R-7001' }, mock: '/reservations' },
    ],
    props: { 'db.host': HOSTS.inventory, 'db.user': 'mule_inventory' }, secrets: { 'db.password': 'Inv-Sbx-Lab-3' },
  },
  {
    key: 'catalog', layer: 'System', short: 'Catalog SAPI', name: 'Brightmart Catalog System API', app: 'brightmart-catalog-sapi', backend: 'SFTP catalog file',
    items: [
      { m: 'GET', p: '/products', s: 200, d: 'The products of the catalog file', ex: [{ sku: 'SKU-3001', name: 'Olive oil 1 L' }], mock: '/products' },
      { m: 'GET', p: '/products/{sku}', s: 200, d: 'One product', ex: { sku: 'SKU-3001', name: 'Olive oil 1 L', price: 6.9, category: 'Pantry' }, mock: '/products/SKU-3001' },
    ],
    props: { 'sftp.host': HOSTS.catalog, 'sftp.user': 'mule_catalog' }, secrets: { 'sftp.password': 'Cat-Sbx-Lab-4' },
  },
  {
    key: 'loyalty', layer: 'System', short: 'Loyalty SAPI', name: 'Brightmart Loyalty System API', app: 'brightmart-loyalty-sapi', backend: 'SQL Server (loyalty database)',
    items: [
      { m: 'GET', p: '/members/{customerId}/points', s: 200, d: 'The points of one member', ex: { customerId: 'C-2001', points: 1240, level: 'GOLD' }, mock: '/members/C-2001/points' },
      { m: 'GET', p: '/members/{customerId}/rewards', s: 200, d: 'The rewards a member can pick', ex: [{ reward: 'Free delivery', cost: 500 }], mock: '/members/C-2001/rewards' },
    ],
    props: { 'db.host': HOSTS.loyalty, 'db.user': 'mule_loyalty' }, secrets: { 'db.password': 'Loy-Sbx-Lab-5' },
  },
  {
    key: 'fulfilment', layer: 'Process', short: 'Fulfilment PAPI', name: 'Brightmart Order Fulfilment Process API', app: 'brightmart-fulfilment-papi', client: CLIENT.fulfilment, calls: ['customer', 'order', 'inventory'],
    items: [
      { m: 'POST', p: '/fulfilments', s: 201, d: 'Check the customer and the stock, reserve the stock and create the order', ex: { orderId: 'O-5050', reservationId: 'R-7001' }, mock: '/fulfilments' },
      { m: 'GET', p: '/fulfilments/{orderId}/status', s: 200, d: 'The order with its customer and its stock', ex: { orderId: 'O-5001', status: 'PACKED', customer: { customerId: 'C-2001', name: 'Harbor Grocers' }, stock: 24 }, mock: '/fulfilments/O-5001/status' },
    ],
    urls: { 'customer.url': 'customer', 'order.url': 'order', 'inventory.url': 'inventory' },
  },
  {
    key: 'customer360', layer: 'Process', short: 'Customer 360 PAPI', name: 'Brightmart Customer 360 Process API', app: 'brightmart-customer360-papi', client: CLIENT.customer360, calls: ['customer', 'order', 'loyalty'],
    items: [
      { m: 'GET', p: '/customers/{customerId}/overview', s: 200, d: 'The customer, the loyalty points and the recent orders', ex: { customer: { customerId: 'C-2001', name: 'Harbor Grocers' }, loyalty: { points: 1240, level: 'GOLD' }, recentOrders: [{ orderId: 'O-5001' }] }, mock: '/customers/C-2001/overview' },
      { m: 'GET', p: '/customers/{customerId}/orders', s: 200, d: 'The order history of one customer', ex: { customerId: 'C-2001', name: 'Harbor Grocers', orders: [{ orderId: 'O-5001', total: 42.5 }] }, mock: '/customers/C-2001/orders' },
    ],
    urls: { 'customer.url': 'customer', 'order.url': 'order', 'loyalty.url': 'loyalty' },
  },
  {
    key: 'availability', layer: 'Process', short: 'Availability PAPI', name: 'Brightmart Product Availability Process API', app: 'brightmart-availability-papi', client: CLIENT.availability, calls: ['catalog', 'inventory'],
    items: [
      { m: 'GET', p: '/products/{sku}/availability', s: 200, d: 'One product from the catalog with its stock', ex: { sku: 'SKU-3001', name: 'Olive oil 1 L', price: 6.9, available: 24, warehouse: 'DUB-1' }, mock: '/products/SKU-3001/availability' },
      { m: 'GET', p: '/products/availability', s: 200, d: 'The availability of the whole catalog', ex: [{ sku: 'SKU-3001', name: 'Olive oil 1 L', available: 24 }], mock: '/products/availability' },
    ],
    urls: { 'catalog.url': 'catalog', 'inventory.url': 'inventory' },
  },
  {
    key: 'mobile', layer: 'Experience', short: 'Mobile EAPI', name: 'Brightmart Mobile Experience API', app: 'brightmart-mobile-app-eapi', client: CLIENT.mobile, consumer: CLIENT.mobileApp, calls: ['customer360', 'availability', 'fulfilment'], aud: AUDIENCE.mobile, scopes: { read: READ.mobile, write: WRITE.mobile },
    items: [
      { m: 'GET', p: '/home', s: 200, d: 'The home screen with name, points and number of orders', ex: { name: 'Harbor Grocers', points: 1240, level: 'GOLD', orders: 2 }, mock: '/home' },
      { m: 'GET', p: '/products/{sku}', s: 200, d: 'One product, short', ex: { sku: 'SKU-3001', name: 'Olive oil 1 L', inStock: true }, mock: '/products/SKU-3001' },
      { m: 'POST', p: '/orders', s: 201, d: 'Order one item', ex: { orderId: 'O-5050' }, mock: '/orders' },
    ],
    urls: { 'customer360.url': 'customer360', 'availability.url': 'availability', 'fulfilment.url': 'fulfilment' },
  },
  {
    key: 'partner', layer: 'Experience', short: 'Partner EAPI', name: 'Brightmart Partner Experience API', app: 'brightmart-partner-eapi', client: CLIENT.partner, consumer: CLIENT.partnerPortal, calls: ['availability', 'fulfilment'], aud: AUDIENCE.partner, scopes: { read: READ.partner, write: WRITE.partner },
    items: [
      { m: 'GET', p: '/partner/products/{sku}', s: 200, d: 'One product with price and stock', ex: { sku: 'SKU-3001', name: 'Olive oil 1 L', price: 6.9, available: 24, warehouse: 'DUB-1' }, mock: '/partner/products/SKU-3001' },
      { m: 'GET', p: '/partner/orders/{orderId}/status', s: 200, d: 'The status of one order', ex: { orderId: 'O-5001', status: 'PACKED', customer: { customerId: 'C-2001', name: 'Harbor Grocers' }, stock: 24 }, mock: '/partner/orders/O-5001/status' },
      { m: 'POST', p: '/partner/orders', s: 201, d: 'Create an order for a customer', ex: { orderId: 'O-5050', reservationId: 'R-7001' }, mock: '/partner/orders' },
    ],
    urls: { 'availability.url': 'availability', 'fulfilment.url': 'fulfilment' },
  },
]

const D = Object.fromEntries(DEFS.map((d) => [d.key, d]))
for (const d of DEFS) {
  d.asset = d.name.toLowerCase().replace(/ /g, '-')
  d.raml = ramlOf(d.name, d.items)
  d.routes = d.items.map((i) => [i.m, i.mock])
  d.label = `${d.app}-sbx`
  const own = { [LAYER_PROPERTY]: d.layer, ...d.props }
  if (d.layer !== 'System') {
    for (const [k, to] of Object.entries(d.urls)) own[k] = url(D[to].app)
    own[d.layer === 'Process' ? 'sapi.client_id' : 'papi.client_id'] = d.client.clientId
    d.secrets = { [d.layer === 'Process' ? 'sapi.client_secret' : 'papi.client_secret']: d.client.clientSecret }
  }
  if (d.layer === 'Experience') Object.assign(own, { 'jwt.audience': d.aud, 'scope.read': d.scopes.read, 'scope.write': d.scopes.write, 'http.timeout': '5000' })
  d.props = own
}
const LAYER_OF = { System: DEFS.filter((d) => d.layer === 'System'), Process: DEFS.filter((d) => d.layer === 'Process'), Experience: DEFS.filter((d) => d.layer === 'Experience') }

// ---------- checks ----------

const apiOf = (s, d) => s.apis.find((a) => a.assetId === d.asset && a.env === SBX)
const appOf = (s, d) => appNamed(s, d.app, SBX)
const text = (v) => String(v ?? '').trim()
const projectOk = (s, d) => s.projects.some((p) => p.name.trim().toLowerCase() === d.name.toLowerCase())
const committed = (s, d) => {
  const p = s.studio.find((x) => x.assetId === d.asset && x.pkg === d.app)
  return Boolean(p?.jar) && Boolean(p.taskDone) && p.autodiscovery?.apiId === '${api.id}' && p.autodiscovery.flowRef === `${d.asset}-main` && (s.github?.repos?.[d.app]?.commits ?? []).some((c) => /^Commit the project/.test(c.message))
}
const hasContract = (s, d, client, env = SBX) => (s.apis.find((a) => a.assetId === d.asset && a.env === env)?.contracts ?? []).some((c) => c.client === client.name && c.status === 'approved')
const expectedProps = (s, d) => ({ ...d.props, 'api.id': apiOf(s, d)?.id, 'anypoint.platform.client_id': s.creds[SBX].id })
const expectedSecrets = (s, d) => ({ ...d.secrets, 'anypoint.platform.client_secret': s.creds[SBX].secret })
// the app runs with every property in its place, the secrets are protected, the ingress is right and its API instance is Active
const deployed = (s, d) => {
  const a = appOf(s, d)
  const api = apiOf(s, d)
  if (!a || !api || a.status !== 'Running' || a.pkg !== d.app) return false
  if (!Object.entries(expectedProps(s, d)).every(([k, v]) => text(a.props[k]) === v)) return false
  if (!Object.entries(expectedSecrets(s, d)).every(([k, v]) => isSecret(a, k, v))) return false
  if (d.layer === 'Experience' ? a.publicEndpoint === false : a.publicEndpoint !== false) return false
  return pairing(s, a).api?.id === api.id && apiStatus(s, api) === 'Active'
}
const oidcOf = (s, d) => apiOf(s, d)?.policies.find((p) => p.type === 'oidc')
const oidcOk = (s, d) => {
  const p = oidcOf(s, d)
  const set = text(p?.settings.scopes).split(/\s+/)
  return Boolean(p) && set.includes(d.scopes.read) && set.includes(d.scopes.write) && p.settings.criteria === 'Contains any scope' && p.settings.skipClient === 'No'
}
// the calls that arrived at an application, by the client application that sent them
const got = (s, d, who, status, method) => s.events.some((e) => e.k === 'in' && e.app === d.app && e.env === SBX && e.c === who.name && e.s === status && (!method || e.m === method))
const EDGES = DEFS.filter((d) => d.layer !== 'System').flatMap((d) => d.calls.map((to) => `${SBX}|${d.app}>${D[to].app}`))
const edgeOk = (s, key) => (s.links?.[key] ?? []).some((x) => x[1] >= 200 && x[1] < 300)
const allCalled = (s) => EDGES.every((e) => edgeOk(s, e))
const clients = (d) => (d.calls ?? []).map((to) => D[to])

// ---------- the text of the steps ----------

// The Studio task of an API: the flow its team writes, as Mule XML. Studio lists its components and ticks each one when the
// project has it. APIkit makes the listener, the router and a flow for each method, so the task is the part that does the work.
const flowName = (d) => `${d.items[0].m.toLowerCase()}:${d.items[0].p.replace(/\//g, '\\').replace(/\{(\w+)\}/g, '($1)')}:${d.asset}-config`
const cfgName = (c) => `${c.short.replace(/\W+/g, '_')}_Config`
const urlKey = (d, c) => Object.keys(d.urls).find((k) => d.urls[k] === c.key)
const ERR = (status, message) => `<error-handler>
    <on-error-continue>
      <logger level="ERROR" message="#[error.description]"/>
      <set-variable variableName="httpStatus" value="${status}"/>
      <ee:transform>
        <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ message: "${message}" }]]></ee:set-payload></ee:message>
      </ee:transform>
    </on-error-continue>
  </error-handler>`
const requestConfigs = (d) => clients(d).map((c) => `<http:request-config name="${cfgName(c)}">\n  <http:request-connection url="\${${urlKey(d, c)}}"/>\n</http:request-config>`).join('\n')
const requestsOf = (d, indent, prefix) => clients(d).map((c) => `${indent}<http:request config-ref="${cfgName(c)}" method="GET" path="/${c.items[0].p.split('/')[1]}">\n${indent}  <http:headers>#[{ 'client_id': p('${prefix}.client_id'), 'client_secret': p('secure::${prefix}.client_secret') }]</http:headers>\n${indent}</http:request>`).join('\n')
const TASK = {
  System: (d) => {
    const conn = {
      'SQL Server': '<db:mssql-connection host="${db.host}" user="${db.user}" password="${secure::db.password}"/>',
      Oracle: '<db:oracle-connection host="${db.host}" user="${db.user}" password="${secure::db.password}"/>',
      PostgreSQL: '<db:generic-connection url="jdbc:postgresql://${db.host}:5432/stock" user="${db.user}" password="${secure::db.password}"/>',
    }[d.backend.split(' (')[0]]
    const cfg = conn
      ? `<db:config name="Database_Config">\n  ${conn}\n</db:config>`
      : '<sftp:config name="Catalog_SFTP">\n  <sftp:connection host="${sftp.host}" username="${sftp.user}" password="${secure::sftp.password}"/>\n</sftp:config>'
    const read = conn
      ? `<db:select config-ref="Database_Config"><db:sql>SELECT * FROM ${d.key} WHERE id = :id</db:sql><db:input-parameters>#[{ id: attributes.uriParams.id }]</db:input-parameters></db:select>`
      : '<sftp:read config-ref="Catalog_SFTP" path="/catalog/products.csv"/>'
    return `${cfg}

<flow name="${flowName(d)}">
  <logger level="INFO" message="Reading from ${d.backend}"/>
  ${read}
  <ee:transform doc:name="The row as the contract">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload]]></ee:set-payload></ee:message>
  </ee:transform>
  ${ERR(503, 'The backend does not answer')}
</flow>`
  },
  Process: (d) => `${requestConfigs(d)}

<flow name="${d.asset}-flow">
  <logger level="INFO" message="Start of the process"/>
  <set-variable variableName="correlationId" value="#[correlationId]"/>
${requestsOf(d, '  ', 'sapi')}
  <ee:transform doc:name="Join the answers">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ result: payload }]]></ee:set-payload></ee:message>
  </ee:transform>
  ${ERR(502, 'A System API did not answer')}
</flow>`,
  Experience: (d) => `${requestConfigs(d)}

<flow name="${d.asset}-flow">
  <logger level="INFO" message="Request at the edge"/>
  <set-variable variableName="scopes" value="#[attributes.headers.scope default '']"/>
  <choice>
    <when expression="#[vars.scopes contains p('scope.read')]">
${requestsOf(d, '      ', 'papi')}
      <ee:transform doc:name="The answer for the consumer">
        <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload]]></ee:set-payload></ee:message>
      </ee:transform>
    </when>
    <otherwise>
      <set-variable variableName="httpStatus" value="403"/>
      <set-payload value="insufficient_scope"/>
    </otherwise>
  </choice>
  ${ERR(502, 'A Process API did not answer')}
</flow>`,
}

function propText(d) {
  const lines = Object.entries(d.props).map(([k, v]) => `${k}=${v}`)
  lines.push('api.id=PASTE_THE_API_INSTANCE_ID', 'anypoint.platform.client_id=PASTE_THE_CLIENT_ID_OF_SANDBOX')
  return [...lines, '', 'Protected properties, added in the Table view with Protect:', ...Object.entries(d.secrets).map(([k, v]) => `${k}=${v}`), 'anypoint.platform.client_secret=PASTE_THE_CLIENT_SECRET_OF_SANDBOX'].join('\n')
}

const WHY = {
  System: 'A System API has one backend and one contract: names, paths and examples that do not change when the backend does.',
  Process: 'A Process API holds one business process and calls the System APIs below it. It does not read a database.',
  Experience: 'An Experience API is made for one consumer: its resources and fields are what that consumer needs.',
}

// the steps of one API, in the same order for all ten
function stepsOf(d) {
  const t = (title) => `${d.short}: ${title}`
  const out = e2e.design({ name: d.name, assetId: d.asset, raml: d.raml, routes: d.routes, tryIt: `${d.items[0].m} ${d.items[0].p}`, why: WHY[d.layer] }).map((x) => ({ ...x, title: t(x.title) }))
  out.push({
    title: t('Import it into Studio, add Autodiscovery and Commit and push'),
    how: `Anypoint Studio (Lab tools), File, Import, Anypoint Platform, API specification from Exchange, ${d.name}. APIkit makes one flow per method. Open the Task tab: it lists the components of the flow of this API. Build it with the connector configurations they need, and set each one from the contract and the rules in the Inbox. Every address, user and secret in the code is a property, so the same jar runs in each environment. Then Global Elements, Create API Autodiscovery: API ID \${api.id}, Flow Name ${d.asset}-main. Then Commit and push: the project goes to the repository ${d.app} and the pipeline builds the jar.`,
    done: (s) => committed(s, d),
  })
  out.push({ ...e2e.manage({ name: d.name, assetId: d.asset, label: d.label }), title: t(d.layer === 'Experience' ? 'Create the API instance' : 'Create the API instance with Client ID Enforcement') })
  if (d.layer === 'Experience') {
    out[out.length - 1].how = `API Manager, API Administration, Add API, Add new API. Mule Gateway, Connect to existing application (basic endpoint), Mule 4, Next. Select ${d.name} from Exchange, instance label ${d.label}, Save & Deploy. Then API Administration, Environment information: copy the Client ID and Client Secret of Sandbox for the deployment.`
    out[out.length - 1].done = (s) => Boolean(apiOf(s, d)) && Boolean(s.seen['env:Sandbox'])
    out.push({
      title: t('Apply OAuth 2.0 Token Enforcement'),
      how: `API instance ${d.label}, Policies, + Add policy, OpenID Connect OAuth 2.0 Token Enforcement. Scopes ${d.scopes.read} ${d.scopes.write}, Scope Validation Criteria Contains any scope, Skip Client Id Validation No. The policy rejects a call without a valid access token, and a token that holds neither scope. A token for the other API is refused in the flow of the application, with the audience ${d.aud}, and each resource asks for its own scope.`,
      done: (s) => oidcOk(s, d),
    })
  }
  for (const c of clients(d)) {
    out.push({
      title: t(`Request access to ${c.short}`),
      how: `Exchange, ${c.name}, Request access. Choose the existing application ${d.client.name} (client ID ${d.client.clientId}), API instance Sandbox ${c.label}, Request access. ${d.layer === 'Process' ? 'This application is the client of the System API' : 'This application is the client of the Process API'} and no other application uses its credentials.`,
      done: (s) => hasContract(s, c, d.client),
    })
  }
  out.push({
    title: t('Deploy it with its properties'),
    how: `Runtime Manager, Deploy application. Application Name ${d.app}, Application File ${d.asset}-1.0.0-mule-application.jar, target Private Space ${PRIVATE_SPACE}. Ingress: ${d.layer === 'Experience' ? 'keep the public endpoint on, this is the edge of the project' : 'turn the public endpoint off, only the layer above reaches this application'}. Properties tab, Text view: paste the lines below with the API Instance ID and the credentials of Sandbox. Then in the Table view add the secrets with Protect. ${d.layer === 'Experience' ? 'The three properties jwt.audience, scope.read and scope.write tell the flow which tokens are for this API. ' : ''}${LAYER_PROPERTY} tells Visualizer where to draw the application. Deploy, wait for Running, and open the API instance: it must be Active.`,
    code: propText(d),
    done: (s) => deployed(s, d),
  })
  return out
}

// ---------- the mail ----------

const row = (d) => `${d.app} | ${d.layer} | ${d.backend ?? `calls ${d.calls.map((k) => D[k].app).join(', ')}`} | ${d.items.map((i) => `${i.m} ${i.p}`).join(', ')}`
const MAIL = {
  t: at(1, 8, 40),
  to: 'ops@brightmart.example',
  subject: 'Brightmart API-led project: build all ten APIs, bottom up',
  body: [
    'Hello integration team,',
    'We build the API-led project of Brightmart from nothing. Ten APIs in three layers, built the same way each time, from the bottom up. The landscape:',
    DEFS.map(row).join('\n'),
    'Backends in Sandbox. Customer: SQL Server (user mule_customer, practice password Cust-Sbx-Lab-1). Order: Oracle (mule_orders, Ord-Sbx-Lab-2). Inventory: PostgreSQL (mule_inventory, Inv-Sbx-Lab-3). Catalog: the catalog file on the SFTP server (mule_catalog, Cat-Sbx-Lab-4). Loyalty: its own SQL Server database (mule_loyalty, Loy-Sbx-Lab-5). Hosts are in the table of properties of each step.',
    'Rules of the project:',
    [
      '1. Build bottom up: System APIs, then Process APIs, then Experience APIs. Each layer finds the layer below it running.',
      '2. One RAML specification per API, designed first in Design Center, tried in the mock, published to Exchange with an asset ID and a version.',
      '3. Names end in -sapi, -papi or -eapi. Every application sets anypoint.platform.visualizer.layer, so Visualizer draws the layers.',
      '4. A layer calls only the layer directly below it. An Experience API never calls a System API. No contract of a System API may belong to an Experience application.',
      '5. Every caller is its own client application, with its own contract per environment. A Process app is the client of the System APIs, an Experience app is the client of the Process APIs.',
      '6. Addresses, client IDs and secrets are properties, never code. Secrets are protected properties.',
      '7. System and Process applications have no public endpoint. Only the two Experience applications are public.',
      '8. Inside the network (Process and System), machines talk to machines with Client ID Enforcement and a contract per caller.',
      `9. At the edge, the mobile app and the partner portal are external consumers. They send OAuth 2.0 access tokens from our identity provider (client credentials grant). The Experience APIs apply OpenID Connect OAuth 2.0 Token Enforcement. The audience of the mobile API is ${AUDIENCE.mobile}, with the scopes ${READ.mobile} and ${WRITE.mobile}. The audience of the partner API is ${AUDIENCE.partner}, with ${READ.partner} and ${WRITE.partner}. Reading a resource needs the read scope, creating an order needs the write scope.`,
      `10. Failures of the Experience applications send a mail to ${ALERT_TO}.`,
    ].join('\n'),
    'Client applications, already registered (ID, secret): ' + Object.values(CLIENT).map((c) => `${c.name} (${c.clientId}, ${c.clientSecret})`).join('; ') + '.',
    'The proof at the end: each Experience API answers 200 with its token through all three layers, a call without a token answers 401, and Visualizer shows ten applications and their calls.',
    'Architecture team',
  ].join('\n\n'),
  source: 'Architecture team',
}

// ---------- the lab ----------

const sys = LAYER_OF.System
const proc = LAYER_OF.Process
const exp = LAYER_OF.Experience
const MOBILE = D.mobile
const PARTNER = D.partner

const hit = (s, d, who, path, { method = 'GET', body = '', token = 'valid', scopes } = {}) =>
  callApi(s, { env: SBX, app: d.app, method, path, body, client: who.name, clientId: who.clientId, clientSecret: who.clientSecret, token, scopes: scopes ?? `${d.scopes.read} ${d.scopes.write}` }).state
const proof = (d, who, paths) => ({
  title: `${d.short}: Call it as ${who.name}`,
  how: `Lab tools, API client. Application ${d.app}, Send as ${who.name}, Authorization: Bearer token Valid token, Token scopes ${d.scopes.read} ${d.scopes.write}. Send ${paths.map(([m, p]) => `${m} ${p}`).join(', ')}: 200, and 201 for the POST. The call goes through the Experience, Process and System layers, and the answer comes back.`,
  done: (s) => paths.every(([m, p]) => (s.lastCalls ?? []).some((c) => c.app === d.app && c.method === m && c.status === (m === 'POST' ? 201 : 200) && c.path.startsWith(p.split('{')[0]))) && got(s, d, who, 200, 'GET') && got(s, d, who, 201, 'POST'),
})
const sentAs = (s, d, who, status) => got(s, d, who, status)

const steps = [
  { title: 'Read the request of the architects', how: 'Open the Inbox from the menu under Lab tools. Note the table of ten APIs, the ten rules, the client applications and the audiences and scopes of the two Experience APIs.', done: (s) => Boolean(s.seen.inbox) },
  ask('Build order', 'Which layer do you build first, and why?', ['The Experience layer, because users see it first', 'The System layer: each layer needs the layer below it to exist, and a System API hides a backend behind a stable contract', 'The Process layer, because it holds the business rules', 'Any layer, the order does not matter'], 1, 'Bottom up means that when a Process API is deployed, the System APIs it calls are running, have a contract and can answer. A mock of the spec lets the layer above start sooner, but the real API comes from the bottom.'),
  ...sys.flatMap(stepsOf),
  ask('Names', 'What do the endings -sapi, -papi and -eapi give you?', ['Nothing, they are a habit', 'The layer in the name of the API, the repository, the application and the alerts, so everybody knows what may call what', 'Mule needs them to start', 'They set the number of replicas'], 1, 'A name that shows the layer lets a review and a dashboard see a wrong call at a glance: an -eapi that calls a -sapi is a mistake you can read.'),
  ask('A private application', 'Why does a System API application have no public endpoint?', ['The platform cannot give a public endpoint to a System API', 'Only the layer above should reach it. A public System API can be called by anyone who finds the address, around the Process and Experience rules', 'A public endpoint is slower', 'A private application needs no API instance'], 1, 'The network keeps outsiders out and the contract keeps the wrong insiders out. The API instance and its Client ID Enforcement stay, because the Process layer is still a client.'),
  ...proc.flatMap(stepsOf),
  ask('A client application for each caller', 'Three Process APIs call the same Customer System API. Why does each have its own client application and contract?', ['The platform allows only one contract for each API instance', 'You can see, limit or revoke one caller without breaking the others, and the dashboards show who calls', 'It makes the call faster', 'A shared client ID is safer because there is one secret less'], 1, 'One client ID for all means that a leak or a runaway caller can only be stopped by stopping everybody. A contract for each caller and each environment is the unit you revoke, limit with an SLA tier and read in Monitoring.'),
  ask('The addresses', 'Why is customer.url a property of the Process application and not a text in the flow?', ['Mule cannot read a URL from code', 'The jar is the same in each environment and the address changes: Sandbox and Production have other hosts, so the value belongs to the environment', 'A property is encrypted', 'It saves memory'], 1, 'One build moves through the environments, and the properties change around it. A URL inside the code means a new build for each environment and a risk that Production calls Sandbox.'),
  ...exp.flatMap(stepsOf),
  ask('OAuth 2.0 at the edge', 'Why do the mobile app and the partner portal use OAuth 2.0 access tokens, and not only a client ID and a secret?', ['OAuth 2.0 is faster than a client ID', 'They are external consumers that cross the internet. A token is signed, short lived and carries the audience and the scopes, and one identity provider issues and revokes them in one place', 'A client ID cannot be used on a public endpoint', 'The Process layer asks for tokens'], 1, 'A client ID and a secret are long lived and the same for each call. A token expires in minutes or an hour, is checked with the keys of the identity provider and says what the caller may do (scopes) and for which API (audience). That is what an external consumer needs.'),
  ask('Client ID inside', 'Why do the Process and System layers keep Client ID Enforcement with a contract, and not OAuth 2.0 tokens?', ['OAuth 2.0 does not work inside a private network', 'Inside the private network machines call machines. A contract for each caller is enough to know and to revoke the caller, and a token server would be one more part that every call between the layers depends on', 'Client ID Enforcement is required by Mule', 'The layers below cannot read a token'], 1, 'The standard pattern is OAuth 2.0 or another token at the edge for external consumers, and client ID contracts between the layers inside. A project that must prove the identity of each internal caller can add tokens there too, but the edge is where the risk is.'),
  ask('A mobile secret', 'A real mobile app is installed on a phone of a customer. Which grant should it use to get a token?', ['Client credentials, with the secret in the app', 'Authorization code with PKCE, because an app on a phone cannot keep a secret', 'No grant, it sends the user password', 'Implicit grant, with the token in the address'], 1, 'The lab sends tokens by the client credentials grant for both callers, because this is the grant the simulator models. A secret inside an app that customers install is not secret. A public client uses authorization code with PKCE. The partner portal is a server and can keep a secret, so client credentials fits it.'),
  ...[
    {
      title: 'Create the alerts of the Experience layer',
      how: `Monitoring, Alerts, Create Alert. One alert for each Experience application: Resource type Application, ${MOBILE.app} and then ${PARTNER.app}, metric Message Error Count, Above 0, recipients ${ALERT_TO}. A failure in the layers below shows up as errors at the edge, so the edge is where you watch the whole project.`,
      done: (s) => exp.every((d) => s.monAlerts.some((x) => x.enabled && x.env === SBX && x.name_ === d.app && x.metric === 'Message Error Count' && text(x.recipients).includes(ALERT_TO))),
    },
    ...exp.map((d) => ({
      title: `${d.short}: Give ${d.consumer.name} access`,
      how: `Exchange, ${d.name}, Request access. Choose the existing application ${d.consumer.name} (client ID ${d.consumer.clientId}), API instance Sandbox ${d.label}, Request access. The token says which application it is for, and the contract lets the policy accept it.`,
      done: (s) => hasContract(s, d, d.consumer),
    })),
    {
      title: 'Check that no Experience application reaches a System API',
      how: 'In API Manager open the contracts of the five System API instances. No Experience application and no end consumer is in them: the Experience applications have contracts on Process APIs only, and their properties hold no -sapi address. If you find a contract that does not belong there, revoke it.',
      done: (s) => exp.every((d) => appOf(s, d)?.status === 'Running') && sys.every((x) => (apiOf(s, x)?.contracts ?? []).every((c) => c.status !== 'approved' || Object.values(CLIENT).slice(0, 3).some((p) => p.name === c.client))) && exp.every((d) => !Object.values(appOf(s, d).props).some((v) => /-sapi-lab1a2/.test(v))),
    },
    ask('Skipping a layer', 'A mobile developer asks for the Mobile Experience API to call the Customer System API directly, to save one call. What do you answer?', ['Yes, one call less is faster', 'No. A layer calls only the layer directly below. The Mobile API would then know the backend contract, the same join would exist twice, and a change in the System API would reach the mobile app', 'Yes, if the call has a client ID', 'Yes, but only for reads'], 1, 'The extra hop costs milliseconds. A shortcut costs a copy of the business logic in the Experience layer and a tight link to a System API that other consumers should not feel.'),
    proof(MOBILE, CLIENT.mobileApp, [['GET', '/home'], ['GET', '/products/SKU-3001'], ['POST', '/orders']]),
    proof(PARTNER, CLIENT.partnerPortal, [['GET', '/partner/products/SKU-3001'], ['GET', '/partner/orders/O-5001/status'], ['POST', '/partner/orders']]),
    {
      title: 'See that all thirteen calls between the layers worked',
      how: 'Open Visualizer from the menu. Ten applications are drawn in three layers: five System, three Process and two Experience. Each line is a call between two applications, and there is no line from an Experience application to a System application. Click one application to see its calls.',
      done: (s) => Boolean(s.seen.visualizer) && allCalled(s) && DEFS.every((d) => text(appOf(s, d)?.props[LAYER_PROPERTY]) === d.layer) && !Object.keys(s.links ?? {}).some((k) => /-eapi>.*-sapi$/.test(k)),
    },
    {
      title: 'Send a call without a token',
      how: `API client, ${MOBILE.app}, Send as ${CLIENT.mobileApp.name}, Authorization: Bearer token No token. The answer is 401. Do the same for ${PARTNER.app} as ${CLIENT.partnerPortal.name}: 401.`,
      done: (s) => sentAs(s, MOBILE, CLIENT.mobileApp, 401) && sentAs(s, PARTNER, CLIENT.partnerPortal, 401),
    },
    {
      title: 'Send a token with the read scope only',
      how: `API client, ${MOBILE.app}, Send as ${CLIENT.mobileApp.name}, Valid token, Token scopes ${READ.mobile}. Send POST /orders with the body {}. The gateway lets the token in, because it holds one of the two scopes, and the flow answers 403 insufficient_scope, because creating an order needs ${WRITE.mobile}.`,
      done: (s) => got(s, MOBILE, CLIENT.mobileApp, 403, 'POST'),
    },
    ask('Why 403', 'The token is valid and its client has a contract, but the answer is 403. What does it mean?', ['The token has expired', 'The caller is known, and it is not allowed to do this: the token lacks the scope for this resource', 'The API is down', 'The client secret is wrong'], 1, 'A token that is not accepted at all (no token, wrong audience, bad signature) is 401. A good token without the scope is a question of permission, and that is 403.'),
    {
      title: 'Send an expired token',
      how: `API client, ${MOBILE.app}, Send as ${CLIENT.mobileApp.name}, Authorization: Bearer token Expired token, scopes ${READ.mobile}. GET /home. The policy asks the validation endpoint and the answer is 400, an invalid token. A real client asks for a new token with the client credentials grant before the old one expires.`,
      done: (s) => got(s, MOBILE, CLIENT.mobileApp, 400),
    },
    {
      title: 'Open a test contract for the wrong audience',
      how: `Exchange, ${MOBILE.name}, Request access with the existing application ${CLIENT.partnerPortal.name}, instance ${MOBILE.label}. This is a test: the partner portal now has a contract on the mobile API, and its token is for ${AUDIENCE.partner}.`,
      done: (s) => (apiOf(s, MOBILE)?.contracts ?? []).some((c) => c.client === CLIENT.partnerPortal.name),
    },
    {
      title: 'Send a token for the other API',
      how: `API client, ${MOBILE.app}, Send as ${CLIENT.partnerPortal.name}, Valid token, scopes ${READ.mobile}. GET /home. The contract and the scope are fine, and the answer is 401, because the audience of the token is ${AUDIENCE.partner} and this API is ${AUDIENCE.mobile}.`,
      done: (s) => got(s, MOBILE, CLIENT.partnerPortal, 401),
    },
    ask('Audience', 'The partner token is signed by the same identity provider, and the partner portal has a contract on the mobile API. Why is it refused?', ['The signature is wrong', 'The audience says which API the token was issued for. A token for the partner API must not open the mobile API, even from a trusted issuer', 'The scope is missing', 'The token has expired'], 1, 'A valid signature only proves who issued the token. The audience is the API that the token is for. Without the check, any token of the provider would open every API.'),
    {
      title: 'Remove the test contract',
      how: `API Manager, ${MOBILE.name}, Contracts, ${CLIENT.partnerPortal.name}, Revoke. The partner portal belongs to the partner API only.`,
      done: (s) => !hasContract(s, MOBILE, CLIENT.partnerPortal) && got(s, MOBILE, CLIENT.partnerPortal, 401),
    },
    {
      title: 'Prove that the inside is private',
      how: `API client, ${D.customer.app}, GET /customers/C-2001, and then ${D.fulfilment.app}, GET /fulfilments/O-5001/status. There is no answer, because the API client is outside and the applications have no public endpoint.`,
      done: (s) => (s.lastCalls ?? []).some((c) => c.app === D.customer.app && c.status === 0) && (s.lastCalls ?? []).some((c) => c.app === D.fulfilment.app && c.status === 0),
    },
    ask('Promotion order', 'Tonight the project goes to Production. In which order do you promote and deploy the ten APIs?', ['Experience first, so users see it first', 'System APIs first, then the Process APIs, then the Experience APIs, each with its own API instance, properties, client application and contracts for Production', 'All ten at the same time', 'Any order, the contracts are copied'], 1, 'The same rule as the build: each layer finds the layer below it running. The jar is the same in each environment. The API ID, the credentials, the addresses, the secrets and the contracts are those of Production, and nothing public exists until the end.'),
  ],
]

const answers = Object.fromEntries(steps.flatMap((x, i) => (x.ask ? [[i, x.right]] : [])))

const lab = {
  id: 'p-led-build',
  group: GROUP,
  title: 'Build the whole API-led project: 5 System, 3 Process and 2 Experience APIs',
  minutes: 240,
  scenario: 'Brightmart starts its API-led project from nothing. You build all ten APIs yourself, in the standard way and always in the same order: design the spec, mock it, publish it, build it in Studio, manage it, give each caller its contract and deploy it with its properties. You build the System APIs first, then the Process APIs, then the Experience APIs. The Experience layer uses OAuth 2.0 tokens for the mobile app and the partner portal, and the layers inside use client ID contracts. At the end you call each Experience API through all the layers and open Visualizer. The Inbox has the landscape and the rules.',
  start() {
    const s = newPlatform({ clock: at(1, 8), mail: [MAIL], clients: Object.values(CLIENT).map((c) => structuredClone(c)), studioPkgs: Object.fromEntries(DEFS.map((d) => [d.asset, d.app])), studioTasks: Object.fromEntries(DEFS.map((d) => [d.asset, { xml: TASK[d.layer](d) }])) })
    return until(s, at(1, 9))
  },
  steps,
  why: 'I built the project bottom up, ten APIs, each from its own RAML specification: designed in Design Center, tried in the mock, published to Exchange, built in Studio and committed to its repository, managed in API Manager and deployed with its properties. The five System APIs hide the SQL Server, Oracle, PostgreSQL, SFTP and loyalty backends behind stable contracts. The three Process APIs join them for the fulfilment of an order, the view of a customer and the availability of a product, and each is the client of the System APIs with its own client application and contract. The two Experience APIs serve the mobile app and the partner portal and call Process APIs only. At the edge the callers use OAuth 2.0 tokens: the policy checks the token and the scopes, and the flow checks the audience and the scope of each resource. Inside, each layer trusts the layer above only through a client ID contract. Addresses and secrets are properties, secrets are protected, System and Process are private, and every application tells Visualizer its layer. The proof is a call as each consumer that answers 200 through three layers, and a call without a token that answers 401.',
  docs: 'https://docs.mulesoft.com/visualizer/',
  solve(s0) {
    let s = mark(s0, 'inbox')
    for (const d of DEFS) {
      s = e2e.designSolve(s, { name: d.name, assetId: d.asset, raml: d.raml })
      s = commitStudio(setStudio(s, d.asset, { autodiscovery: { apiId: '${api.id}', flowRef: `${d.asset}-main` }, taskDone: true }), d.asset)
      s = e2e.manageSolve(s, d.asset, d.label)
      const id = apiOf(s, d).id
      if (d.layer === 'Experience') s = applyPolicy(s, id, 'oidc', { scopes: `${d.scopes.read} ${d.scopes.write}`, criteria: 'Contains any scope', skipClient: 'No' })
      for (const c of clients(d)) s = requestAccess(s, apiOf(s, c).id, d.client.name)
      const jar = jarsOf(s).find((j) => j.project === d.asset)
      s = finishDeploys(deployApp(s, { name: d.app, ...jar, replicas: 1, vCores: 0.1, target: PRIVATE_SPACE, publicEndpoint: d.layer === 'Experience', props: expectedProps(s, d), secrets: expectedSecrets(s, d) }).state)
      if (d.consumer) s = requestAccess(s, id, d.consumer.name)
    }
    for (const d of exp) s = addMonAlert(s, { title: `${d.short} failed`, resource: 'Application', name_: d.app, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: ALERT_TO })
    s = mark(s, 'env:Sandbox')
    // the wrong audience test: a contract for the test, and a revoke after it
    s = hit(s, MOBILE, CLIENT.mobileApp, '/home')
    s = hit(s, MOBILE, CLIENT.mobileApp, '/products/SKU-3001')
    s = hit(s, MOBILE, CLIENT.mobileApp, '/orders', { method: 'POST', body: '{}' })
    s = hit(s, PARTNER, CLIENT.partnerPortal, '/partner/products/SKU-3001')
    s = hit(s, PARTNER, CLIENT.partnerPortal, '/partner/orders/O-5001/status')
    s = hit(s, PARTNER, CLIENT.partnerPortal, '/partner/orders', { method: 'POST', body: '{}' })
    s = mark(s, 'visualizer')
    s = hit(s, MOBILE, CLIENT.mobileApp, '/home', { token: 'none' })
    s = hit(s, PARTNER, CLIENT.partnerPortal, '/partner/products/SKU-3001', { token: 'none' })
    s = hit(s, MOBILE, CLIENT.mobileApp, '/orders', { method: 'POST', body: '{}', scopes: READ.mobile })
    s = hit(s, MOBILE, CLIENT.mobileApp, '/home', { token: 'expired', scopes: READ.mobile })
    s = requestAccess(s, apiOf(s, MOBILE).id, CLIENT.partnerPortal.name)
    s = hit(s, MOBILE, CLIENT.partnerPortal, '/home', { scopes: READ.mobile })
    s = setContract(s, apiOf(s, MOBILE).id, CLIENT.partnerPortal.name, { status: 'revoked' })
    s = callApi(s, { env: SBX, app: D.customer.app, method: 'GET', path: '/customers/C-2001', client: CLIENT.mobileApp.name, clientId: CLIENT.mobileApp.clientId, clientSecret: CLIENT.mobileApp.clientSecret }).state
    return callApi(s, { env: SBX, app: D.fulfilment.app, method: 'GET', path: '/fulfilments/O-5001/status', client: CLIENT.mobileApp.name, clientId: CLIENT.mobileApp.clientId, clientSecret: CLIENT.mobileApp.clientSecret }).state
  },
  answers,
}

export const LABS = [lab]
