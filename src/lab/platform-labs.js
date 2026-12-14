// Guided labs of the Anypoint console. A lab has a starting platform and steps. Each step reads the state, so it is met by
// any route that gets there. `solve` plays a full solution through the same engine, for scripts/check-platform.js.
import { TICKED } from './tick-step.js'
import {
  addApi, addApiAlert, addMonAlert, addRmAlert, addTier, advance, apiById, apiStatus, appNamed, applyPolicy, at, cpuOf, createClient, createProject, DAY, deployApp,
  finishDeploys, HOUR, importSpec, jarsOf, mark, MINUTE, mockCall, newApi, newApp, newPlatform, nextRun, packageJar, pairing, promoteApi, publish, ramlErrors, requestAccess, runNow, saveProject, setContract,
  setSchedule, setStudio, viewMessages,
} from './platform.js'
import { app, ask, asset, call, called, change, CLIENTS, creds, OPS, policy, propsValue, recent, sawLogs, until, withProp, withSecret } from './platform-kit.js'
import { LED_LABS } from './platform-led-labs.js'

import { FAILURE_LABS } from './platform-failure-labs.js'
import { LABS as OPS_LABS } from './failures/golive-ops.lab.js'
import { STUDIO_LABS } from './studio-task-labs.js'
import { infuseStudio } from './studio-infuse.js'
import { infuseStudioFix } from './studio-fix.js'
import { upgradeStudioTasks } from './studio-project.js'
import { withRelease } from './platform-git-release.js'
import { scaffoldXml } from '../studio/scaffold.js'
import { chk, GLOBAL, projectOf, solveProject, studioDone, taskOf, withProject, wrapMule, YAML } from './studio-kit-lifecycle.js'

export { openConsole } from './platform-project.js'

const CH2 = 'https://docs.mulesoft.com/cloudhub-2/'
const MON = 'https://docs.mulesoft.com/monitoring/'
const APIM = 'https://docs.mulesoft.com/api-manager/latest/'

export const GROUPS = ['Brightmart go-live', 'Full life cycle', 'End to end by system', 'Anypoint Studio', 'API-led project', 'Failed jobs', 'API operations', 'More production failures', 'API-led failures', 'Versioning without breaking consumers', 'Your own servers', 'Files, SFTP and batch', 'Databases and queues', 'ActiveMQ', 'Kafka', 'Azure Service Bus', 'Email', 'Networking', 'Security', 'Mule XML', 'Chained incidents', 'Salesforce and SAP', 'B2B and EDI', 'Runtime Fabric and gateways', 'Scaling and release', 'Governance and access', 'Observability', 'Epic and healthcare', 'HR, ITSM and CRM', 'Data and cloud']

// ---------- helpers ----------

const scheduleOf = (s, name, flow) => app(s, name)?.schedules.find((x) => x.flow === flow)
const lastRun = (s, name, flow) => scheduleOf(s, name, flow)?.last
const ranOk = (s, name, flow, since = 0) => Boolean(lastRun(s, name, flow)?.ok) && lastRun(s, name, flow).t >= since
const ORDERS_RAML = `#%RAML 1.0
title: Orders System API
version: v1
mediaType: application/json
types:
  Order:
    properties:
      orderId: string
      customer: string
      total: number
/orders:
  get:
    description: List the orders
    queryParameters:
      status:
        type: string
        required: false
    responses:
      200:
        body:
          type: Order[]
          example: |
            [ { "orderId": "O-1001", "customer": "Brightmart", "total": 42.5 } ]
  post:
    description: Create an order
    body:
      type: Order
    responses:
      201:
        body:
          example: |
            { "orderId": "O-1002" }
  /{orderId}:
    get:
      description: Get one order
      responses:
        200:
          body:
            type: Order
            example: |
              { "orderId": "O-1001", "customer": "Brightmart", "total": 42.5 }
        404:
          body:
            example: |
              { "message": "Order not found" }
`
const SHIPMENTS_RAML = `#%RAML 1.0
title: Shipments Experience API
version: v1
/shipments:
  get:
    responses:
      200:
        body:
          application/json:
            example: |
              [ { "id": "S-1" } ]
`
const shipmentsApi = (extra = {}, assetId = 'shipments-experience-api') =>
  newApi('19400555', {
    name: 'Shipments Experience API', assetId, label: 'shipments-sbx', upstream: '', seen: true,
    policies: [policy('client-id')], tiers: [{ name: 'Gold', requests: 60, periodMs: 60000, autoApprove: true }, { name: 'Silver', requests: 10, periodMs: 60000, autoApprove: false }],
    contracts: CLIENTS.map((c, i) => ({ client: c.name, tier: i ? 'Silver' : 'Gold', status: 'approved', t: 0 })),
    ...extra,
  })
const LINKED = { pkg: 'shipments-eapi', autodiscovery: { apiId: '${api.id}', flowRef: 'shipments-main' } }
const shipmentsApp = (s, extra = {}, name = 'shipments-eapi') => {
  const c = creds(s, 'Sandbox')
  return newApp(name, { props: { 'partner.url': 'https://partner.brightmart.lab/shipments', 'api.id': '19400555', ...c.props }, secrets: c.secrets, autodiscovery: LINKED.autodiscovery, ...extra })
}
// name: the application and package of the Experience API; the other labs keep the old name, p-promote uses the layer name
function shipments({ api = {}, appExtra = {}, traffic = true, name = 'shipments-eapi', ...extra } = {}) {
  const assetId = name === 'shipments-eapi' ? 'shipments-experience-api' : name
  const s = newPlatform({ clock: at(1, 8, 45), clients: structuredClone(CLIENTS), assets: [asset(assetId, 'Shipments Experience API', SHIPMENTS_RAML)], ...extra })
  s.apis = [shipmentsApi(api, assetId)]
  s.apps = [shipmentsApp(s, appExtra, name)]
  if (traffic) s.traffic = [{ app: name, env: 'Sandbox', client: 'Mobile App', path: '/shipments', perMinute: 2 }]
  return s
}
// ---------- full life cycle ----------

const E2E = {
  asset: (s) => s.assets.find((a) => /orders/.test(a.assetId)),
  api: (s) => s.apis.find((a) => /orders/.test(a.assetId)),
  app: (s) => s.apps.find((a) => a.pkg === 'api' && a.status !== 'Stopped'),
  resources: (p) => {
    const list = [['GET', '/orders'], ['POST', '/orders'], ['GET', '/orders/O-1001']]
    return ramlErrors(p.raml).length === 0 && list.every(([m, path]) => mockCall(p.raml, m, path).status < 300)
  },
  client: (s) => s.clients.find((c) => E2E.api(s)?.contracts.some((x) => x.client === c.name && x.status === 'approved')),
}

// The Studio task of this lab: the project that Studio makes from the published specification (APIkit answers with the
// examples) gets the flows that read the orders from the database. The files of the model answer are the scaffold of the
// project with two flows replaced and a global file with the database configuration.
const ORDERS_ID = 'orders-sys-api'
const ORDERS_FLOWS = { list: 'get:\\orders:orders-sys-api-config', one: 'get:\\orders\\(orderId):orders-sys-api-config' }
const JSON_OUT = (expr) => `    <ee:transform doc:name="Rows to the contract">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${expr}]]></ee:set-payload></ee:message>
    </ee:transform>`
const ORDERS_BODY = {
  list: `    <db:select config-ref="Orders_Database_Config">
      <db:sql>SELECT order_id, customer, total FROM dbo.orders ORDER BY order_id</db:sql>
    </db:select>
${JSON_OUT('payload map { orderId: $.order_id, customer: $.customer, total: $.total }')}`,
  one: `    <db:select config-ref="Orders_Database_Config">
      <db:sql>SELECT order_id, customer, total FROM dbo.orders WHERE order_id = :orderId</db:sql>
      <db:input-parameters>#[{ orderId: attributes.uriParams.orderId }]</db:input-parameters>
    </db:select>
    <choice>
      <when expression="#[isEmpty(payload)]">
        <set-variable variableName="httpStatus" value="404"/>
        <set-payload value='{ "message": "Order not found" }'/>
      </when>
      <otherwise>
${JSON_OUT('{ orderId: payload[0].order_id, customer: payload[0].customer, total: payload[0].total }')}
      </otherwise>
    </choice>`,
}
const ORDERS_GLOBAL = wrapMule(`<db:config name="Orders_Database_Config">
  <db:mssql-connection host="\${db.host}" port="1433" databaseName="orders" user="\${db.user}" password="\${secure::db.password}"/>
</db:config>`)
const flowEsc = (name) => name.replace(/[\\()]/g, '\\$&')
const withFlow = (xml, name, body) => xml.replace(new RegExp(`(<flow name="${flowEsc(name)}">)[\\s\\S]*?(</flow>)`), (_, open, close) => `${open}\n${body}\n  ${close}`)
const ordersFiles = (project) => {
  const main = withFlow(withFlow(scaffoldXml(project), ORDERS_FLOWS.list, ORDERS_BODY.list), ORDERS_FLOWS.one, ORDERS_BODY.one)
  return { [`src/main/mule/${project.name}.xml`]: main, [GLOBAL]: ORDERS_GLOBAL }
}
const ORDERS_TASK = () => taskOf({
  title: 'The flows that read the orders',
  brief: `APIkit made one flow per method of the Orders System API, and each answers with the example of the RAML. That is the mock again. Today the two GET flows read the orders from the SQL Server of the orders team.

The property names are the ones of the Runtime Manager step in the console, where you deploy this application: db.host, db.user and db.password (protected, written \${secure::db.password} in the project). The host, the user and the password are never typed in the project, so the same jar runs in Sandbox and in Production.

Work in this order:
1. Global Elements: Create, Database, Database Config named Orders_Database_Config. Connection: Microsoft SQL Server Connection, Host \${db.host}, Port 1433, Database name orders, User \${db.user}, Password \${secure::db.password}. A new file global.xml keeps it apart from the flows.
2. In the flow of GET /orders, replace the Transform Message by a Select on Orders_Database_Config: SELECT order_id, customer, total FROM dbo.orders ORDER BY order_id, followed by a Transform Message that maps each row to orderId, customer and total, the field names of the RAML.
3. In the flow of GET /orders/{orderId}: a Select with WHERE order_id = :orderId and the input parameter orderId from attributes.uriParams.orderId. A Choice: when the payload is empty, set the variable httpStatus to 404 and answer with the message Order not found, otherwise map the first row to the contract.

The flow of POST /orders stays as APIkit made it. The API Autodiscovery comes in the next step of the lab.`,
  checks: [
    chk('The database connection', 'A Database Config with a SQL Server connection whose host is the property db.host', { has: '<db:config[^>]*>\\s*<db:mssql-connection(?=[^>]*host="\\$\\{db\\.host\\}")' }),
    chk('The database connection', 'The user is the property db.user and the password the protected property db.password', { has: '<db:mssql-connection(?=[^>]*user="\\$\\{db\\.user\\}")(?=[^>]*password="\\$\\{secure::db\\.password\\}")' }),
    chk('The database connection', 'No host, user or password of the database is typed in the project', { has: '<db:config', not: 'orders-db\\.brightmart\\.lab|password="(?!\\$\\{)' }),
    chk('GET /orders', 'The flow selects the orders from the table dbo.orders', { flow: ORDERS_FLOWS.list, has: '<db:select.*FROM (?:dbo\\.)?orders' }),
    chk('GET /orders', 'A Transform Message turns the rows into the contract, with payload map', { flow: ORDERS_FLOWS.list, has: '<db:select.*<ee:transform.*output application/json.*payload map' }),
    chk('GET /orders/{orderId}', 'The Select filters on order_id with the input parameter orderId from attributes.uriParams.orderId', { flow: ORDERS_FLOWS.one, has: '<db:select.*WHERE order_id = :orderId.*attributes\\.uriParams\\.orderId' }),
    chk('GET /orders/{orderId}', 'An order that is not there answers 404: a Choice on isEmpty(payload) sets httpStatus to 404', { flow: ORDERS_FLOWS.one, has: '<choice>.*isEmpty\\(payload\\).*variableName="httpStatus" value="404"' }),
  ],
  fixedFiles: ordersFiles({ name: ORDERS_ID, version: '1.0.0', raml: ORDERS_RAML }),
  doneText: 'The flows read the orders. The task is done.',
  countText: 'conditions met',
})

const fullLifeCycle = {
  id: 'p-raml-to-monitoring',
  group: 'Full life cycle',
  title: 'From RAML design to monitoring',
  minutes: 45,
  scenario: 'Brightmart needs an Orders System API (orders-sys-api): the API that holds the orders database and its credentials, so the Process and Experience APIs never touch the database. You design it, publish it, build it, deploy it, protect it in API Manager and watch it in Monitoring. One person does the whole life cycle, so you see how the pieces connect.',
  start: () => newPlatform({ studioTasks: { [ORDERS_ID]: ORDERS_TASK() } }),
  steps: [
    { title: 'Create the API specification', how: 'Open the menu at the top left and choose Design Center. Choose Create new, New API Specification, and call it Orders System API.', done: (s) => s.projects.some((p) => /orders/i.test(p.name)) },
    { title: 'Write the RAML', how: 'In the editor add GET and POST on /orders, and GET on /orders/{orderId}. You can write your own or use this one.', code: ORDERS_RAML, done: (s) => s.projects.some(E2E.resources) },
    { title: 'Try it in the mocking service', how: 'In the tool bar on the right open Mocking Service Configuration and turn on Select by Default. Then open Documentation, choose GET /orders, Try it, Send. You get the example back before any code exists.', done: (s) => Boolean(s.seen.mock) },
    { title: 'Publish to Exchange', how: 'Choose Publish at the top right. Asset ID orders-sys-api (change the one the form proposes: the asset ID is also the name of the Studio project and of the application), asset version 1.0.0, API version v1, LifeCycle State Stable.', done: (s) => Boolean(E2E.asset(s)) },
    { title: 'Find the asset in Exchange', how: 'Open Exchange from the menu and open Orders System API. This is what other teams see.', done: (s) => Object.keys(s.seen).some((k) => /^asset:.*orders/.test(k)) },
    { title: 'Import the specification into Studio', how: 'Open Anypoint Studio from the menu and choose File, Import, Anypoint Platform, API specification from Exchange. APIkit makes one flow per method.', done: (s) => s.studio.some((p) => /orders/.test(p.assetId)) },
    { title: 'Read the orders from the database in Studio', how: 'In Anypoint Studio open the Task tab under the editor and do the task: the two GET flows read the orders from the database, with every address and secret a property.', done: (s) => Boolean(s.studio.find((p) => p.assetId === ORDERS_ID)?.taskDone) },
    { title: 'Create the API instance', how: 'API Manager, API Administration, Add API, Add new API. Mule Gateway, Connect to existing application (basic endpoint). Select the API from Exchange, give an instance label, then Save & Deploy. The status starts as Unregistered.', done: (s) => Boolean(E2E.api(s)) },
    { title: 'Add API Autodiscovery in Studio', how: 'In Studio open Global Elements, Create, API Autodiscovery. API ID ${api.id}, Flow Name the main flow. Then choose Project, Team, Commit and Push. The pipeline builds the jar.', done: (s) => s.studio.some((p) => p.autodiscovery?.apiId && /-main$/.test(p.autodiscovery.flowRef ?? '') && p.jar) },
    { title: 'Copy the environment credentials', how: 'API Manager, API Administration, the Environment information button. It shows the client ID and client secret of Sandbox.', done: (s) => Boolean(s.seen['env:Sandbox']) },
    {
      title: 'Deploy the application',
      how: 'Runtime Manager, Deploy application. Name orders-sys-api, the same as the System API. Choose the exported file. On the Properties tab set api.id to the API Instance ID, db.host to orders-db.brightmart.lab, db.user to mule_orders, anypoint.platform.client_id and, as protected properties, db.password (Orders-Lab-2026) and anypoint.platform.client_secret.',
      done: (s) => E2E.app(s)?.status === 'Running' && Boolean(propsValue(E2E.app(s), 'db.host')),
    },
    { title: 'See the API become Active', how: 'Open the API instance in API Manager. Active means the runtime found the instance with api.id and the credentials. If it stays Unregistered, read the ERROR line in the application logs.', done: (s) => Boolean(E2E.api(s)) && apiStatus(s, E2E.api(s)) === 'Active' },
    { title: 'Add SLA tiers', how: 'API instance, SLA Tiers, Add SLA tier. Add one tier with automatic approval and one with manual approval.', done: (s) => Boolean(E2E.api(s)?.tiers.some((t) => t.autoApprove) && E2E.api(s)?.tiers.some((t) => !t.autoApprove)) },
    { title: 'Apply Rate Limiting: SLA-Based', how: 'API instance, Policies, Add policy, Rate Limiting: SLA-Based. From now on only clients with a contract get through.', done: (s) => Boolean(E2E.api(s)?.policies.some((p) => p.type === 'rate-limit-sla')) },
    { title: 'Request access in Exchange', how: 'Exchange, Orders System API, Request access. Create a new application and choose the manual tier.', done: (s) => Boolean(E2E.api(s)?.contracts.some((c) => c.tier && E2E.api(s).tiers.find((t) => t.name === c.tier && !t.autoApprove))) },
    { title: 'Approve the contract', how: 'API instance, Contracts, Approve.', done: (s) => Boolean(E2E.client(s)) },
    { title: 'Call the API with and without credentials', how: 'Open API client. Send GET /orders as your application and get 200. Send it again with no client application and get 401.', done: (s) => Boolean(E2E.app(s)) && called(s, E2E.app(s).name, 200, 'GET', /^\/orders/) && called(s, E2E.app(s).name, 401) },
    { title: 'Go over the quota', how: 'In API client use Send 10 until the tier quota is used up and you see 429.', done: (s) => Boolean(E2E.app(s)) && called(s, E2E.app(s).name, 429) },
    { title: 'Create an API alert', how: 'API instance, Alerts, Add alert. Alert type Policy Violation, with your recipient.', done: (s) => Boolean(E2E.api(s)?.alerts.some((a) => a.type === 'Policy Violation' && a.recipients)) },
    { title: 'Create a Monitoring alert', how: 'Monitoring, Alerts, Create Alert. Resource type Application, metric Message Error Count, Above 0.', done: (s) => s.monAlerts.some((a) => a.metric === 'Message Error Count' && a.resource === 'Application' && Number(a.threshold) === 0) },
    { title: 'Trigger the API alert', how: 'In API client send a few more calls without credentials, then move the clock 1 minute. The mail arrives in the Inbox.', done: (s) => s.mail.some((m) => m.source === 'API Manager') },
    { title: 'Read the dashboard', how: 'Monitoring, Built-in dashboards, click the application in the Entities List. Compare the Overview and Errors tabs.', done: (s) => Boolean(E2E.app(s)) && Boolean(s.seen[`dash:${E2E.app(s).name}`]) },
  ],
  why: 'The asset in Exchange is the contract, the API instance is the place where policies and clients live, and autodiscovery is the link between the instance and the running application. The link needs two things: the API ID and the credentials of the same environment.',
  docs: 'https://docs.mulesoft.com/mule-gateway/mule-gateway-config-autodiscovery-mule4',
  solve(start) {
    let s = saveProject(createProject(start, 'Orders System API'), 'p1', ORDERS_RAML)
    s = mark(s, 'mock')
    s = publish(s, 'p1', { assetId: 'orders-sys-api', name: 'Orders System API', version: '1.0.0', apiVersion: 'v1', lifecycle: 'stable' }).state
    s = mark(s, 'asset:orders-sys-api')
    s = importSpec(s, 'orders-sys-api')
    s = solveProject(s, ORDERS_ID, { commit: false, files: ordersFiles(s.studio.find((p) => p.name === ORDERS_ID)) })
    s = addApi(s, { assetId: 'orders-sys-api', label: 'orders-sbx', upstream: '', consumer: '' })
    s = packageJar(setStudio(s, 'orders-sys-api', { autodiscovery: { apiId: '${api.id}', flowRef: 'orders-sys-api-main' } }), 'orders-sys-api')
    s = mark(s, 'env:Sandbox')
    const c = creds(s, 'Sandbox')
    const p = s.studio[0]
    s = finishDeploys(deployApp(s, { name: 'orders-sys-api', pkg: 'api', jar: p.jar, project: p.name, raml: p.raml, autodiscovery: p.autodiscovery, replicas: 1, vCores: 0.1, props: { 'api.id': s.lastApi, 'db.host': 'orders-db.brightmart.lab', 'db.user': 'mule_orders', ...c.props }, secrets: { 'db.password': 'Orders-Lab-2026', ...c.secrets } }).state)
    const id = s.lastApi
    s = addTier(s, id, { name: 'Gold', requests: 100, periodMs: 60000, autoApprove: true })
    s = addTier(s, id, { name: 'Silver', requests: 5, periodMs: 60000, autoApprove: false })
    s = applyPolicy(s, id, 'rate-limit-sla')
    s = setContract(requestAccess(createClient(s, 'Web Shop'), id, 'Web Shop', 'Silver'), id, 'Web Shop', { status: 'approved' })
    const client = s.clients[0]
    for (let i = 0; i < 7; i++) s = call(s, 'orders-sys-api', client, '/orders').state
    s = call(s, 'orders-sys-api', null, '/orders').state
    s = addApiAlert(s, id, { name: 'Violations', severity: 'Warning', type: 'Policy Violation', atLeast: 1, periods: 1, period: 1, recipients: OPS })
    s = addMonAlert(s, { title: 'Errors', resource: 'Application', name_: 'orders-sys-api', metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: OPS })
    s = call(s, 'orders-sys-api', null, '/orders').state
    s = advance(s, MINUTE)
    return mark(s, 'dash:orders-sys-api')
  },
}


// The Studio task of this lab: the project of shipments-exp-api still has what only Sandbox needs written in it. One jar goes
// to two environments, so the project must hold no value that belongs to one of them.
const SHIP = 'shipments-exp-api'
const SHIP_MAIN = (apiId, partner) => wrapMule(`<api-gateway:autodiscovery apiId="${apiId}" flowRef="shipments-main" doc:name="API Autodiscovery"/>

<flow name="shipments-main">
  <http:listener config-ref="HTTP_Listener_config" path="/shipments"/>
  <http:request method="GET" path="${partner}" doc:name="Partner"/>
  <logger level="INFO" message="Shipments answered"/>
</flow>`)
const SHIP_GLOBAL = wrapMule(`<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`)
const SHIP_YAML_START = 'http:\n  port: "8081"\napi:\n  id: "19400555"\nanypoint:\n  platform:\n    client_id: "sbx-4f1c9a"\n    client_secret: "sbxFakeSecret"\n'
const SHIP_YAML_FIXED = 'http:\n  port: "8081"\n'
const shipProject = () => projectOf({ name: SHIP, pkg: SHIP, files: { [`src/main/mule/${SHIP}.xml`]: SHIP_MAIN('19400555', 'https://partner.brightmart.lab/shipments'), [GLOBAL]: SHIP_GLOBAL, [YAML]: SHIP_YAML_START } })
const shipTask = () => taskOf({
  title: 'One project for Sandbox and Production',
  brief: `The Shipments Experience API (shipments-exp-api) runs in Sandbox and goes to Production tonight. The pipeline builds one jar, and that same file is deployed in both environments. What the Sandbox developer left in the project would go to Production with it: the API ID of the Sandbox instance and the Sandbox credentials are written in config.yaml, and the partner address is typed in the HTTP Request of the main flow.

In the console you set these as properties of each deployment, with the values of that environment: api.id (each API instance has its own ID), partner.url and the environment credentials of Environment information (anypoint.platform.client_id and, protected, anypoint.platform.client_secret). The project must read them and hold none of them.

Work in this order:
1. config.yaml: delete the block api with the id, and the block anypoint with the client ID and the client secret. Keep the port.
2. Global Elements: open the API Autodiscovery of the main file shipments-exp-api.xml. The API ID is \${api.id}, and the Flow Name stays shipments-main.
3. In shipments-main: open the HTTP Request. Its Path field (the address of the partner) is the property \${partner.url}.

When every line is ticked, use Project, Team, Commit and Push: the pipeline builds the jar that you deploy to Production in the next step.`,
  checks: [
    chk('config.yaml', 'The API ID of the Sandbox instance is no longer in config.yaml', { in: 'config.yaml', not: 'api:|19400555' }),
    chk('config.yaml', 'No client ID or client secret of an environment is in config.yaml', { in: 'config.yaml', not: 'anypoint:|client_id|client_secret' }),
    chk('config.yaml', 'The port of the listener stays in config.yaml', { in: 'config.yaml', has: 'port:\\s*"8081"' }),
    chk('The project', 'API Autodiscovery reads the API ID from the property api.id and points at the flow shipments-main', { in: 'shipments-exp-api.xml', has: '<api-gateway:autodiscovery(?=[^>]*apiId="\\$\\{api\\.id\\}")(?=[^>]*flowRef="shipments-main")' }),
    chk('The project', 'The HTTP Request of shipments-main reads the address of the partner from the property partner.url', { flow: 'shipments-main', has: '<http:request(?=[^>]*url="\\$\\{partner\\.url\\}")' }),
    chk('The project', 'No partner address is typed in the project', { has: '<http:request', not: 'partner\\.brightmart\\.lab' }),
  ],
  fixedFiles: { [`src/main/mule/${SHIP}.xml`]: SHIP_MAIN('${api.id}', '${partner.url}'), [YAML]: SHIP_YAML_FIXED },
  doneText: 'The project is the same for every environment. The task is done.',
  countText: 'conditions met',
})

const promote = {
  id: 'p-promote',
  group: 'Full life cycle',
  title: 'Promote the API to Production',
  minutes: 20,
  scenario: 'The Shipments Experience API (shipments-exp-api) works in Sandbox. The release is tonight: promote the API instance with its policies and tiers, then deploy the application to Production with the right settings for that environment.',
  start: () => withProject(shipments({ traffic: false, name: SHIP }), shipProject(), shipTask()),
  steps: [
    { title: 'Switch to Production', how: 'Use the environment button at the top of the left menu in API Manager.', done: (s) => s.env === 'Production' || s.apis.some((a) => a.env === 'Production') },
    { title: 'Promote the instance', how: 'API Administration, Add API, Promote API from environment. Source environment Sandbox. Include Policies and SLA Tiers.', done: (s) => s.apis.some((a) => a.env === 'Production' && a.policies.length && a.tiers.length) },
    ask('Check the API ID', 'Is the API Instance ID in Production the same as in Sandbox?', ['Yes, promotion keeps the ID', 'No, each instance has its own ID', 'Only if the label is the same'], 1, 'Each instance has its own ID, so api.id is a property that changes per environment.'),
    { title: 'Make the Studio project the same for every environment', how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: what must not be written in a project when one jar goes to two environments. Then Project, Team, Commit and Push, so the pipeline builds the jar you deploy next.', done: studioDone(SHIP) },
    { title: 'Deploy to Production', how: 'Runtime Manager in Production, Deploy application. Name shipments-exp-api. Use the Production API ID and the Production credentials from Environment information. partner.url is https://partner.brightmart.lab/shipments.', done: (s) => appNamed(s, SHIP, 'Production')?.status === 'Running' || s.apps.some((a) => a.env === 'Production' && a.status === 'Running') },
    { title: 'The Production API is Active', how: 'API Manager in Production shows Active. If not, read the application logs.', done: (s) => s.apis.some((a) => a.env === 'Production' && apiStatus(s, a) === 'Active') },
    ask('Contracts', 'A client has a contract in Sandbox. Can it call Production now?', ['Yes, contracts are promoted too', 'No, it needs its own contract in Production'], 1, 'Promotion can include policies, tiers and alerts. A client asks for access to the Production instance on its own.'),
    { title: 'Get a client through', how: 'Exchange, Shipments Experience API, Request access for the Production instance. Approve it if the tier is manual. Then call GET /shipments with API client in Production and get 200.', done: (s) => (s.lastCalls ?? []).some((c) => c.env === 'Production' && c.status === 200) },
  ],
  why: 'Promotion copies the configuration of an API instance. The application is deployed on its own, with the ID and credentials of the target environment.',
  docs: `${APIM}promote-api-task`,
  solve(start) {
    let s = solveProject({ ...start, env: 'Production' }, SHIP)
    s = promoteApi(s, '19400555', { policies: true, tiers: true, alerts: false })
    const c = creds(s, 'Production')
    s = finishDeploys(deployApp(s, { name: SHIP, ...jarsOf(s)[0], replicas: 2, vCores: 0.1, props: { 'partner.url': 'https://partner.brightmart.lab/shipments', 'api.id': s.lastApi, ...c.props }, secrets: c.secrets }).state)
    s = requestAccess(s, s.lastApi, 'Mobile App', 'Gold')
    return call(s, SHIP, s.clients[0]).state
  },
  answers: { 2: 1, 6: 1 },
}

// ---------- failed jobs ----------

const jobs = (clock, apps, extra = {}) => newPlatform({ clock, apps, ...extra })

const nightly = {
  id: 'p-job-db',
  group: 'Failed jobs',
  title: 'The nightly load failed',
  minutes: 10,
  scenario: 'It is 09:00. The warehouse team says last night is missing. orders-nightly-load copies orders from SQL Server at 02:00. The application is Running, so nothing looks wrong in the list.',
  start: () => until(jobs(at(0, 12), [newApp('orders-nightly-load', { props: { 'db.host': 'sql01.brightmart.lab', 'db.port': '1443', 'db.user': 'mule_etl' }, secrets: { 'db.password': 'Nightly-2026' } })]), at(1, 9)),
  steps: [
    sawLogs('orders-nightly-load'),
    ask('Read the error', 'Set the log level filter to Error and read the block. What is the error type?', ['DB:QUERY_EXECUTION', 'DB:CONNECTIVITY', 'MULE:CONNECTIVITY', 'DB:BAD_SQL_SYNTAX'], 1, 'The element is the Select, and the error type is DB:CONNECTIVITY. The query never ran.'),
    ask('Find the cause', 'What does the message point at?', ['The password expired', 'The host name is wrong', 'The port is refused', 'The table does not exist'], 2, 'The host is right and the port is refused. SQL Server listens on 1433 by default, and this says 1443.'),
    { title: 'Fix the property', how: 'Settings, Properties, set db.port to 1433, Apply Changes. The application restarts with the new configuration.', done: (s) => propsValue(app(s, 'orders-nightly-load'), 'db.port') === '1433' && app(s, 'orders-nightly-load').status === 'Running' },
    { title: 'Run the missed job', how: 'Schedules, select nightly-load-flow, Run. Do not wait for 02:00: the data is needed today.', done: (s) => ranOk(s, 'orders-nightly-load', 'nightly-load-flow') },
    { title: 'Prove it in the logs', how: 'Open Logs again and find the line with the number of orders loaded.', done: (s) => ranOk(s, 'orders-nightly-load', 'nightly-load-flow') && (s.seen['logs:orders-nightly-load'] ?? 0) > 0 },
  ],
  why: 'Running means the application is up. It says nothing about the last run of a job. Check the schedule and the logs, fix the setting, then run the missed job by hand.',
  docs: `${CH2}ch2-view-logs`,
  solve: (s) => mark(runNow(withProp(mark(s, 'logs:orders-nightly-load'), 'orders-nightly-load', 'db.port', '1433'), 'orders-nightly-load', 'nightly-load-flow'), 'logs:orders-nightly-load'),
  answers: { 1: 1, 2: 2 },
}

const disabled = {
  id: 'p-job-disabled',
  group: 'Failed jobs',
  title: 'The job that never ran',
  minutes: 6,
  scenario: 'Stock has not moved since yesterday 18:00. stock-file-poll reads SFTP files every 15 minutes. There is no ERROR line anywhere in its logs.',
  start() {
    let s = until(jobs(at(0, 17), [newApp('stock-file-poll', { props: { 'sftp.host': 'sftp.brightmart.lab' }, secrets: { 'sftp.password': 'lab' } })]), at(0, 18))
    s = setSchedule(s, 'stock-file-poll', 'stock-file-flow', { enabled: false })
    return until(s, at(1, 9))
  },
  steps: [
    sawLogs('stock-file-poll'),
    ask('No error, no data', 'What does the last log line tell you?', ['The last run failed', 'The job ran at 18:00 and never started again', 'The application is stopped', 'The file was empty'], 1, 'The last run was fine. The silence after it is the finding: no run, so no error.'),
    { title: 'Find the schedule', how: 'Open Schedules of stock-file-poll.', done: (s) => Boolean(s.seen['schedules:stock-file-poll']) },
    { title: 'Enable it', how: 'Open the schedule, tick Enabled, Update.', done: (s) => Boolean(scheduleOf(s, 'stock-file-poll', 'stock-file-flow')?.enabled) },
    { title: 'Run it now', how: 'Select the flow and choose Run, so the files of the night are picked up.', done: (s) => ranOk(s, 'stock-file-poll', 'stock-file-flow', at(1, 9)) },
    { title: 'Prove the schedule works', how: 'Move the clock 15 minutes or more. The job must run on its own.', done: (s) => ranOk(s, 'stock-file-poll', 'stock-file-flow', at(1, 9)) && !lastRun(s, 'stock-file-poll', 'stock-file-flow').manual },
  ],
  why: 'A failed job leaves an error. A job that does not run leaves nothing, so look for the missing start line and check the schedule. An alert on errors never finds this one.',
  docs: `${CH2}ch2-manage-schedules`,
  solve: (s) => advance(runNow(setSchedule(mark(mark(s, 'logs:stock-file-poll'), 'schedules:stock-file-poll'), 'stock-file-poll', 'stock-file-flow', { enabled: true }), 'stock-file-poll', 'stock-file-flow'), 20 * MINUTE),
  answers: { 1: 1 },
}

const overlap = {
  id: 'p-job-overlap',
  group: 'Failed jobs',
  title: 'Every second run is skipped',
  minutes: 8,
  scenario: 'Prices arrive late. price-sync runs every 10 minutes, yet only about half of the runs happen. The job itself takes 14 minutes now that the catalogue has grown.',
  start: () => until(jobs(at(1, 6), [newApp('price-sync', { props: { 'pricing.url': 'https://pricing.brightmart.lab' } })]), at(1, 9)),
  steps: [
    sawLogs('price-sync'),
    ask('Read the message', 'Why is a run missing?', ['The scheduler crashed', 'The flow was still running and disallowConcurrentExecution is true', 'The database refused the connection', 'The replica restarted'], 1, 'The log says the flow is already running and that the execution is skipped. That is the scheduler doing what the setting asks.'),
    ask('Choose a fix', 'A teammate wants to set disallowConcurrentExecution to false. What is the risk?', ['None', 'Two runs work on the same prices at the same time', 'The application will not deploy', 'The scheduler stops'], 1, 'Two runs would overlap and write the same rows. Make the job faster or the interval longer.'),
    { title: 'Make it fit', how: 'Either change the schedule to 20 minutes, or give the application 1 vCore in Settings, Runtime, so a run takes 7 minutes.', done: (s) => !skips(s) },
    { title: 'Prove it over two hours', how: 'Move the clock 1 hour, twice. No run may be skipped.', done: (s) => !skips(s) && s.clock >= at(1, 11) && !s.events.some((e) => e.k === 'skip' && e.t > s.clock - 2 * HOUR + 10 * MINUTE) },
  ],
  why: 'Skipping is a symptom of a job that is longer than its interval. Fix the length or the interval and keep the protection against two runs at once.',
  docs: 'https://docs.mulesoft.com/mule-runtime/latest/scheduler-concept',
  solve: (s) => advance(advance(setSchedule(mark(s, 'logs:price-sync'), 'price-sync', 'price-sync-flow', { value: 20 }), HOUR), 90 * MINUTE),
  answers: { 1: 1, 2: 1 },
}
const skips = (s) => {
  const a = app(s, 'price-sync')
  const x = a?.schedules[0]
  return !x?.enabled || (a.vCores >= 1 ? 7 : 14) * MINUTE > Number(x.value) * { seconds: 1000, minutes: MINUTE, hours: HOUR, days: DAY, milliseconds: 1 }[x.unit]
}

const batch = {
  id: 'p-job-batch',
  group: 'Failed jobs',
  title: 'A batch job stops at bad records',
  minutes: 12,
  scenario: 'invoice-batch loads 500 invoices at 01:30. This morning only 98 are in the system. Finance wants every good invoice today, and a list of the bad ones.',
  start: () =>
    until(jobs(at(0, 12), [newApp('invoice-batch', { props: { 'batch.maxFailedRecords': '0', 'reject.queue': 'invoice-rejects' } })], { queues: [{ name: 'invoice-rejects', type: 'Standard queue', dlq: '', attempts: 10, messages: [] }] }), at(1, 9)),
  steps: [
    sawLogs('invoice-batch'),
    ask('Read the result', 'The log has a Finished execution line. What does it say?', ['500 processed, 0 failed', '100 processed, 98 successful, 2 failed', '500 processed, 493 successful, 7 failed', '98 processed, 98 successful'], 1, 'The instance stopped in the first block of 100. The other 400 were never tried.'),
    ask('Read the error', 'Why did records fail?', ['The database was down', 'A date in the wrong format could not be read', 'The file was missing', 'A duplicate key'], 1, 'The expression could not turn 12/13/2026 into a date.'),
    ask('Read the stop', 'Why did the rest not run?', ['The heap was full', 'Max Failed Records is 0, so the first failed record stops the job instance', 'The block size is 100', 'The schedule was disabled'], 1, 'With 0 the batch stops at the first failed record. -1 means no limit.'),
    { title: 'Let the good records through', how: 'Settings, Properties, set batch.maxFailedRecords to -1, Apply Changes. Failed records go to the queue in reject.queue.', done: (s) => propsValue(app(s, 'invoice-batch'), 'batch.maxFailedRecords') === '-1' && app(s, 'invoice-batch').status === 'Running' },
    { title: 'Run the batch again', how: 'Schedules, invoice-batch-flow, Run. The log shows 493 successful and 7 failed.', done: (s) => app(s, 'invoice-batch')?.batch?.ok === 493 },
    { title: 'Get the list of bad invoices', how: 'Open MQ, invoice-rejects, Message Browser, Get Messages. Send this list to Finance.', done: (s) => Boolean(s.seen['mq:invoice-rejects']) && (s.queues[0]?.messages.length ?? 0) >= 7 },
  ],
  why: 'A batch job can finish and still lose records. Read the Finished execution line every time. A limit of -1 keeps the good records moving, as long as the failed ones are kept somewhere people look.',
  docs: 'https://docs.mulesoft.com/mule-runtime/latest/batch-error-handling-faq',
  solve: (s) => viewMessages(runNow(withProp(mark(s, 'logs:invoice-batch'), 'invoice-batch', 'batch.maxFailedRecords', '-1'), 'invoice-batch', 'invoice-batch-flow'), 'invoice-rejects'),
  answers: { 1: 1, 2: 1, 3: 1 },
}

// the Jira ticket of this lab, written by hand. Every other lab gets one made from its title and scenario (jira.js).
const SFTP_TICKET = {
  key: 'BM-142',
  type: 'Bug',
  priority: 'High',
  reporter: 'Priya Nair',
  created: at(1, 7, 40),
  summary: 'Vendor purchase orders not sent since 07:00 (vendor-sftp-upload)',
  description: [
    'The vendor called: no purchase order files have arrived since 07:00. vendor-sftp-upload runs every hour and every run since then has failed.',
    'Nothing was deployed this week. The vendor sent us a mail last week about their SFTP server. Please find the cause, fix it and send the missed files today.',
  ],
  acceptance: ['The missed purchase orders reach the vendor SFTP server', 'No password is readable in the application properties', 'The next scheduled run succeeds without help', 'The root cause is written in a comment on this ticket'],
  labels: ['prod-support', 'sftp', 'vendor'],
  component: 'vendor-sftp-upload',
  points: 2,
}

const sftp = {
  id: 'p-job-sftp',
  group: 'Failed jobs',
  title: 'The vendor changed the SFTP password',
  minutes: 8,
  scenario: 'vendor-sftp-upload sends purchase orders every hour. Since 07:00 every run fails. Look in the Inbox too: the vendor wrote last week.',
  jira: SFTP_TICKET,
  start: () =>
    until(
      jobs(at(1, 6, 30), [newApp('vendor-sftp-upload', { props: { 'sftp.host': 'sftp.vendor.example', 'sftp.user': 'brightmart' }, secrets: { 'sftp.password': 'Vendor-Old-10' } })], {
        mail: [{ t: at(0, 10), to: OPS, subject: 'SFTP password rotation', body: 'From Tuesday the practice password of user brightmart is Vendor-New-11. The old one stops working at 06:45.', source: 'Vendor' }],
      }),
      at(1, 9, 30),
    ),
  steps: [
    sawLogs('vendor-sftp-upload'),
    ask('Read the error', 'What is the error type?', ['SFTP:CONNECTIVITY', 'SFTP:INVALID_CREDENTIALS', 'SFTP:ILLEGAL_PATH', 'SFTP:ACCESS_DENIED'], 1, 'The host answered and refused the login. A CONNECTIVITY error would mean the host was not reached.'),
    { title: 'Find the new password', how: 'Open the Inbox from the menu and read the mail of the vendor.', done: (s) => Boolean(s.seen.inbox) },
    { title: 'Store it as a protected property', how: 'Settings, Properties. Change sftp.password and keep it protected, so nobody can read it after the deployment. Apply Changes.', done: (s) => app(s, 'vendor-sftp-upload')?.secrets['sftp.password'] === 'Vendor-New-11' && !app(s, 'vendor-sftp-upload').props['sftp.password'] && app(s, 'vendor-sftp-upload').status === 'Running' },
    { title: 'Send the missed files', how: 'Schedules, vendor-upload-flow, Run.', done: (s) => ranOk(s, 'vendor-sftp-upload', 'vendor-upload-flow') },
    { title: 'Wait for the next run', how: 'Move the clock to the next job. It must succeed on its own.', done: (s) => ranOk(s, 'vendor-sftp-upload', 'vendor-upload-flow') && !lastRun(s, 'vendor-sftp-upload', 'vendor-upload-flow').manual },
  ],
  why: 'The error type separates a network problem from a login problem, and that decides who you call. A password belongs in a protected property.',
  docs: `${CH2}ch2-protect-app-props`,
  solve: (s) => advance(runNow(withSecret(mark(mark(s, 'logs:vendor-sftp-upload'), 'inbox'), 'vendor-sftp-upload', 'sftp.password', 'Vendor-New-11'), 'vendor-sftp-upload', 'vendor-upload-flow'), HOUR),
  answers: { 1: 1 },
}

const silent = {
  id: 'p-job-alert',
  group: 'Failed jobs',
  title: 'Nobody noticed for two days',
  minutes: 15,
  scenario: 'customer-export writes a file to Azure Blob storage at 03:00. It failed two nights in a row and a customer told you. Set up alerts so the team knows first, prove that they work, then fix the job.',
  start: () => until(jobs(at(0, 1), [newApp('customer-export', { props: { 'blob.account': 'brightmartstore', 'blob.container': 'customer-exports' } })]), at(1, 9)),
  steps: [
    ask('Choose the alert', 'Runtime Manager alerts on CloudHub 2.0 have Deployment success and Deployment failure. Which one fires when a job fails at 03:00?', ['Deployment failure', 'Deployment success', 'Neither, the deployment is fine'], 2, 'The application stays deployed, so no deployment alert fires. You need a metric alert in Monitoring.'),
    { title: 'Create the Monitoring alert', how: 'Monitoring, Alerts, Create Alert. Resource type Application, customer-export. Metric Message Error Count, severity High or Critical, Above 0 for each of the last 1 consecutive minutes. Add a recipient.', done: (s) => s.monAlerts.some((a) => a.name_ === 'customer-export' && a.metric === 'Message Error Count' && a.operator === 'Above' && Number(a.threshold) === 0 && Number(a.minutes) === 1 && ['High', 'Critical'].includes(a.severity) && a.recipients) },
    ask('Why 1 minute', 'The job runs once a night and takes seconds. What happens with "for each of the last 5 consecutive minutes"?', ['It fires faster', 'It never fires, because the error exists in one minute only', 'It fires five times'], 1, 'Every one of the five minutes must break the threshold. One failed run is one minute, so the alert stays silent.'),
    { title: 'Add the deployment alert too', how: 'Runtime Manager, Alerts, the blue plus icon (+). Condition Deployment failure for customer-export.', done: (s) => s.rmAlerts.some((a) => a.condition === 'Deployment failure' && ['customer-export', 'All'].includes(a.app) && a.recipients) },
    { title: 'Let the job fail once more', how: 'Move the clock to the next job at 03:00. The mail arrives in the Inbox.', done: (s) => s.mail.some((m) => m.source === 'Anypoint Monitoring') },
    { title: 'Fix the job', how: 'Read the log. The container is called customer-export. Change the property and Apply Changes.', done: (s) => propsValue(app(s, 'customer-export'), 'blob.container') === 'customer-export' && app(s, 'customer-export').status === 'Running' },
    { title: 'Run it and see the alert recover', how: 'Schedules, Run. In Monitoring the alert goes back to OK.', done: (s) => ranOk(s, 'customer-export', 'customer-export-flow') && s.monAlerts.some((a) => a.name_ === 'customer-export' && a.fired && a.state === 'OK') },
  ],
  why: 'A deployment alert watches the deployment. A job failure is a message error, so it needs a metric alert, with a window that fits how often the job runs. Test an alert before you trust it.',
  docs: `${MON}alerts`,
  solve(s) {
    let n = addMonAlert(s, { title: 'Export failed', resource: 'Application', name_: 'customer-export', metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: OPS })
    n = addRmAlert(n, { name: 'Deploy failed', severity: 'Critical', app: 'customer-export', condition: 'Deployment failure', recipients: OPS })
    n = advance(n, 19 * HOUR)
    n = withProp(n, 'customer-export', 'blob.container', 'customer-export')
    return advance(runNow(n, 'customer-export', 'customer-export-flow'), 2 * MINUTE)
  },
  answers: { 0: 2, 2: 1 },
}

const dlq = {
  id: 'p-job-dlq',
  group: 'Failed jobs',
  title: 'Orders in the dead letter queue',
  minutes: 12,
  scenario: 'order-events-consumer takes orders from the queue orders-in and creates them in the ERP. Since the ERP release this morning, orders land in orders-dlq. Fix the cause first, then bring every order back.',
  start: () =>
    until(
      jobs(at(1, 8), [newApp('order-events-consumer', { props: { 'erp.baseUrl': 'https://erp.brightmart.lab/v1', 'queue.name': 'orders-in', 'dlq.name': 'orders-dlq' } })], {
        queues: [{ name: 'orders-in', type: 'Standard queue', dlq: 'orders-dlq', attempts: 10, messages: [] }, { name: 'orders-dlq', type: 'Standard queue', dlq: '', attempts: 10, messages: [] }],
        queueTraffic: [{ queue: 'orders-in', everyMinutes: 10 }],
      }),
      at(1, 9),
    ),
  steps: [
    { title: 'Look at a dead letter', how: 'MQ, orders-dlq, Message Browser, Get Messages.', done: (s) => Boolean(s.seen['mq:orders-dlq']) },
    ask('Why 10', 'How did the messages get there?', ['The queue was full', 'Each was delivered 10 times, then rerouted', 'They expired', 'Someone moved them'], 1, 'Delivery attempts before reroute is 10 on orders-in. After the tenth failed delivery the message goes to the dead letter queue.'),
    sawLogs('order-events-consumer'),
    ask('Find the cause', 'What does the error say?', ['The ERP is down', 'The ERP answered 404: version v1 was retired', 'The queue is missing', 'The message is not valid JSON'], 1, 'HTTP:NOT_FOUND with a clear text: use v2. The messages are fine.'),
    { title: 'Fix the cause first', how: 'Settings, Properties, erp.baseUrl is https://erp.brightmart.lab/v2, Apply Changes. If you replay before this, the messages return to the dead letter queue.', done: (s) => propsValue(app(s, 'order-events-consumer'), 'erp.baseUrl') === 'https://erp.brightmart.lab/v2' && app(s, 'order-events-consumer').status === 'Running' },
    { title: 'Replay the dead letters', how: 'Schedules of order-events-consumer, select replay-dlq-flow, Run. The flow is disabled on purpose and is started by hand.', done: (s) => ranOk(s, 'order-events-consumer', 'replay-dlq-flow') },
    { title: 'Prove that both queues are empty', how: 'Move the clock 1 minute and look at MQ again. The log shows each order created in the ERP.', done: (s) => propsValue(app(s, 'order-events-consumer'), 'erp.baseUrl') === 'https://erp.brightmart.lab/v2' && ranOk(s, 'order-events-consumer', 'replay-dlq-flow') && s.queues.every((q) => q.messages.length === 0) && s.events.some((e) => e.k === 'msg' && e.s === 'ok') },
  ],
  why: 'A dead letter queue keeps the messages safe while you find the cause. The order matters: cause, fix, replay, proof.',
  docs: 'https://docs.mulesoft.com/mq/mq-queues',
  solve: (s) => advance(runNow(withProp(mark(viewMessages(s, 'orders-dlq'), 'logs:order-events-consumer'), 'order-events-consumer', 'erp.baseUrl', 'https://erp.brightmart.lab/v2'), 'order-events-consumer', 'replay-dlq-flow'), MINUTE),
  answers: { 1: 1, 3: 1 },
}

const memory = {
  id: 'p-job-oom',
  group: 'Failed jobs',
  title: 'A large file takes the replica down',
  minutes: 10,
  scenario: 'catalog-file-load reads a 1.4 GB file from Azure File Share at 04:15. The replica restarts during the run and the catalogue is old. The budget is 0.2 vCores and it stays that way.',
  start: () => until(jobs(at(0, 12), [newApp('catalog-file-load', { vCores: 0.2, props: { 'file.path': '/share/catalog.csv', 'read.strategy': 'in-memory' } })]), at(1, 9)),
  steps: [
    sawLogs('catalog-file-load'),
    ask('Read the error', 'Which line explains the restart?', ['DB:CONNECTIVITY', 'java.lang.OutOfMemoryError: Java heap space', 'FILE:FILE_NOT_FOUND', 'HTTP:TIMEOUT'], 1, 'The heap was full, the JVM ended and the platform started the replica again.'),
    { title: 'Check the heap in Monitoring', how: 'Monitoring, Built-in dashboards, catalog-file-load, JVM tab. Choose a time range that has 04:15 in it.', done: (s) => Boolean(s.seen['dash:catalog-file-load:JVM']) },
    ask('Choose the fix', 'The file is larger than the heap. What fits the budget?', ['A second replica', 'Read the file as a stream', 'A longer timeout', 'Restart every night'], 1, 'A second replica has the same small heap. Streaming reads the file in pieces and keeps the rest on disk.'),
    { title: 'Switch to streaming', how: 'Settings, Properties, read.strategy is streaming, Apply Changes. Keep 0.2 vCores.', done: (s) => propsValue(app(s, 'catalog-file-load'), 'read.strategy') === 'streaming' && app(s, 'catalog-file-load').vCores <= 0.2 && app(s, 'catalog-file-load').status === 'Running' },
    { title: 'Run it', how: 'Schedules, catalog-load-flow, Run. The run finishes and the heap stays well under 100 percent.', done: (s) => ranOk(s, 'catalog-file-load', 'catalog-load-flow') && app(s, 'catalog-file-load').vCores <= 0.2 },
  ],
  why: 'More memory moves the limit to the next larger file. Streaming removes the limit, because the file is never held in the heap as a whole.',
  docs: 'https://docs.mulesoft.com/mule-runtime/latest/streaming-about',
  solve: (s) => runNow(withProp(mark(mark(s, 'logs:catalog-file-load'), 'dash:catalog-file-load:JVM'), 'catalog-file-load', 'read.strategy', 'streaming'), 'catalog-file-load', 'catalog-load-flow'),
  answers: { 1: 1, 3: 1 },
}

const zone = {
  id: 'p-job-timezone',
  group: 'Failed jobs',
  title: 'The report is 5 and a half hours late',
  minutes: 5,
  scenario: 'store-report must run at 06:00 in Kolkata. It arrives at 11:30 there. The cron expression reads 0 0 6 * * ? and looks right.',
  start: () => until(jobs(at(1, 5), [newApp('store-report', { props: { 'smtp.host': 'smtp.brightmart.lab' } })]), at(1, 9)),
  steps: [
    { title: 'Open the schedule', how: 'Runtime Manager, store-report, Schedules.', done: (s) => Boolean(s.seen['schedules:store-report']) },
    ask('Find the cause', 'At 11:30 in Kolkata it is 06:00 in which time zone?', ['New York', 'UTC', 'London in summer'], 1, 'Kolkata is 5 hours and 30 minutes ahead of UTC. The expression is read in UTC.'),
    { title: 'Set the time zone', how: 'Open the schedule, choose the time zone Asia/Kolkata, Update.', done: (s) => scheduleOf(s, 'store-report', 'store-report-flow')?.enabled && (nextRun(scheduleOf(s, 'store-report', 'store-report-flow'), s.clock) ?? 0) % DAY === 30 * MINUTE },
    { title: 'Wait for the next run', how: 'Move the clock to the next job. It runs at 00:30 UTC, which is 06:00 in Kolkata.', done: (s) => (lastRun(s, 'store-report', 'store-report-flow')?.t ?? 1) % DAY === 30 * MINUTE },
  ],
  why: 'A cron expression has no time zone of its own. Set it on the schedule, because a fixed shift in the expression breaks when daylight saving time changes.',
  docs: `${CH2}ch2-manage-schedules`,
  solve: (s) => advance(setSchedule(mark(s, 'schedules:store-report'), 'store-report', 'store-report-flow', { tz: 'Asia/Kolkata' }), 16 * HOUR),
  answers: { 1: 1 },
}

// ---------- API operations ----------

const unregistered = {
  id: 'p-api-unregistered',
  group: 'API operations',
  title: 'The API stays Unregistered',
  minutes: 8,
  scenario: 'shipments-eapi was deployed an hour ago and is Running, but API Manager shows Unregistered and every call returns 503.',
  start: () => finishDeploys(shipments({ traffic: false, api: { seen: false }, appExtra: { status: 'Starting', props: { 'partner.url': 'https://partner.brightmart.lab/shipments', 'api.id': '19400550', 'anypoint.platform.client_id': 'sbx-4f1c9a' } } })),
  steps: [
    { title: 'Call the API', how: 'API client, shipments-eapi, GET /shipments as Mobile App. You get 503.', done: (s) => called(s, 'shipments-eapi', 503) || called(s, 'shipments-eapi', 200) },
    sawLogs('shipments-eapi'),
    ask('Read the error', 'What does the runtime say?', ['401 Unauthorized from API Manager', 'The API ID was not found in this environment', 'The partner refused the connection', 'No policies were applied'], 1, 'The credentials were accepted. The ID in api.id belongs to no instance in Sandbox.'),
    { title: 'Find the right ID', how: 'API Manager, open Shipments Experience API. Copy the API Instance ID.', done: (s) => Boolean(s.seen['api:19400555']) },
    { title: 'Set api.id', how: 'Runtime Manager, shipments-eapi, Settings, Properties, Apply Changes.', done: (s) => pairing(s, app(s, 'shipments-eapi')).state === 'paired' && app(s, 'shipments-eapi').status === 'Running' },
    { title: 'The API is Active', how: 'API Manager shows Active.', done: (s) => apiStatus(s, apiById(s, '19400555')) === 'Active' },
    { title: 'Call it again', how: 'GET /shipments as Mobile App returns 200, and without a client it returns 401.', done: (s) => called(s, 'shipments-eapi', 200) && called(s, 'shipments-eapi', 401) },
  ],
  why: 'With autodiscovery the runtime blocks the API until it has the policies, so a wrong ID means 503 and not an open API.',
  docs: 'https://docs.mulesoft.com/mule-gateway/mule-gateway-config-autodiscovery-mule4',
  solve(s) {
    let n = call(s, 'shipments-eapi', CLIENTS[0]).state
    n = mark(mark(n, 'logs:shipments-eapi'), 'api:19400555')
    n = withProp(n, 'shipments-eapi', 'api.id', '19400555')
    n = call(n, 'shipments-eapi', CLIENTS[0]).state
    return call(n, 'shipments-eapi', null).state
  },
  answers: { 2: 1 },
}

const wrongCreds = {
  id: 'p-api-creds',
  group: 'API operations',
  title: 'Credentials of the wrong environment',
  minutes: 8,
  scenario: 'A teammate redeployed shipments-eapi in Sandbox with the properties of Production. The API went Inactive and partners get 503.',
  start: () => until(finishDeploys(shipments({ appExtra: { status: 'Starting', props: { 'partner.url': 'https://partner.brightmart.lab/shipments', 'api.id': '19400555', 'anypoint.platform.client_id': 'prd-81b0e2' }, secrets: { 'anypoint.platform.client_secret': 'prd-secret-c4aa' } } })), at(1, 9)),
  steps: [
    { title: 'Check the status', how: 'API Manager, API Administration, open Shipments Experience API.', done: (s) => Boolean(s.seen['api:19400555']) },
    sawLogs('shipments-eapi'),
    ask('Read the error', 'Which of the two links is broken?', ['The API ID', 'The environment credentials', 'The flow name'], 1, 'API Manager answered 401 Unauthorized. The ID was never looked up.'),
    { title: 'Find the Sandbox credentials', how: 'API Manager, API Administration, Environment information.', done: (s) => Boolean(s.seen['env:Sandbox']) },
    { title: 'Set both properties', how: 'Settings, Properties: anypoint.platform.client_id, and the secret as a protected property. Apply Changes.', done: (s) => pairing(s, app(s, 'shipments-eapi')).state === 'paired' && Boolean(app(s, 'shipments-eapi').secrets['anypoint.platform.client_secret']) && !app(s, 'shipments-eapi').props['anypoint.platform.client_secret'] && app(s, 'shipments-eapi').status === 'Running' },
    { title: 'The traffic recovers', how: 'Move the clock 5 minutes. The calls of Mobile App return 200 again.', done: (s) => recent(s, 'shipments-eapi', 3).length > 0 && recent(s, 'shipments-eapi', 3).every((e) => e.s === 200) },
  ],
  why: 'Each environment has its own client ID and secret, and an application can only register instances of that environment.',
  docs: 'https://docs.mulesoft.com/mule-gateway/mule-gateway-org-credentials-mule4',
  solve(s) {
    const c = creds(s, 'Sandbox')
    const n = mark(mark(mark(s, 'api:19400555'), 'logs:shipments-eapi'), 'env:Sandbox')
    return advance(change(n, 'shipments-eapi', { props: { ...app(n, 'shipments-eapi').props, ...c.props }, secrets: { ...app(n, 'shipments-eapi').secrets, ...c.secrets } }), 5 * MINUTE)
  },
  answers: { 2: 1 },
}

// the client application of the lab and the call times that tell which of its calls came first
const DESK = 'Pricing Desk'
const deskContract = (s) => apiById(s, '19400555')?.contracts.find((c) => c.client === DESK && c.status === 'approved')
const deskClient = (s) => s.clients.find((c) => c.name === DESK)
const shipmentCalls = (s, status) => (s.lastCalls ?? []).filter((c) => c.app === 'shipments-eapi' && c.status === status)

const clientCredentials = {
  id: 'p-api-client-credentials',
  group: 'API operations',
  title: 'Client ID Enforcement: where the client ID and secret come from',
  minutes: 12,
  scenario: 'shipments-eapi has Client ID Enforcement. The store team builds a Pricing Desk app that must call GET /shipments, and writes: "Please send us the client ID and the client secret of the API." Nobody on the team knows where to get them, and the Pricing Desk has no contract yet.',
  start: () => until(shipments({ traffic: false }), at(1, 9)),
  steps: [
    { title: 'Call it without credentials', how: 'API client, shipments-eapi, GET /shipments, no client application. You get 401: Client ID Enforcement lets only a client application with a contract through.', done: (s) => shipmentCalls(s, 401).length > 0 },
    ask(
      'Whose credentials are they',
      'Where do the client ID and the client secret of a caller come from?',
      [
        'The API has one pair, and API Manager shows it. Every caller uses it',
        'Each consumer is a client application with its own pair. It is made when that consumer asks for access to the API, and the contract ties the pair to the API instance',
        'The Mule application of the API makes them in its property file',
        'Access Management makes one pair for the whole organization',
      ],
      1,
      'The pair identifies the caller, not the API. Each client application gets its own, so a contract can be approved, limited by a tier and revoked for one caller without touching the others.',
    ),
    ask(
      'The other pair',
      'API Manager, API Administration, Environment information also shows a Client ID and a Client Secret. Do they go to the Pricing Desk?',
      [
        'Yes, it is the same pair, shown in another place',
        'No. That pair belongs to the environment. The Mule application of the API sets it as anypoint.platform.client_id and anypoint.platform.client_secret to register with API Manager. A caller never gets it',
        'Yes, but only the client ID',
        'No. It is for the API client tool of the console',
      ],
      1,
      'There are two pairs with similar names. The environment pair lets the app join API Manager through Autodiscovery. The client application pair lets a consumer call the API. Mixing them up gives 401 on one side or a leaked platform secret on the other.',
    ),
    { title: 'Request access for the Pricing Desk', how: 'Exchange, Shipments Experience API, Request access. Create a new application named Pricing Desk, API instance Sandbox shipments-sbx, tier Gold, which approves at once. Request access. The client ID and the client secret of the new application show on screen: copy them.', done: (s) => Boolean(deskContract(s)) && Boolean(deskClient(s)) },
    { title: 'Call with the pair', how: 'API client, shipments-eapi, GET /shipments, client application Pricing Desk. The form fills the client ID and the client secret. Send: 200.', done: (s) => Boolean(deskContract(s)) && shipmentCalls(s, 200).some((c) => c.t > deskContract(s).t) },
    { title: 'Try a wrong secret', how: 'Change one character of the client secret and send again. You get 401: the gateway checks both values against the contract, the ID alone is not enough.', done: (s) => shipmentCalls(s, 200).length > 0 && shipmentCalls(s, 401).some((c) => c.t > Math.min(...shipmentCalls(s, 200).map((x) => x.t))) },
    ask(
      'Where the Pricing Desk keeps the secret',
      'The Pricing Desk team will put the client ID and the client secret in their own Mule application. Where?',
      [
        'In the flow, as plain text, so the code is the only place to look',
        'In the property file in Git, next to the other settings',
        'The ID as a property and the secret as a protected (secure) property, with a different pair for each environment',
        'In an email to the whole team, so nobody loses it',
      ],
      2,
      'A secret in Git or in the flow is copied with every clone and stays in the history. A protected property keeps it out of the code and the logs. Each environment has its own contract, so each has its own pair.',
    ),
  ],
  why: 'The client ID and secret belong to a client application and come from its contract in Exchange. The pair of Environment information is another pair, for the Mule application itself.',
  docs: 'https://docs.mulesoft.com/api-manager/latest/policy-mule3-client-id-based-policies',
  solve(s) {
    let n = call(s, 'shipments-eapi', null).state
    n = requestAccess(createClient(n, DESK), '19400555', DESK, 'Gold')
    const desk = deskClient(n)
    n = call(n, 'shipments-eapi', desk).state
    return call(n, 'shipments-eapi', { ...desk, clientSecret: `${desk.clientSecret}x` }).state
  },
  answers: { 1: 1, 2: 1, 6: 2 },
}

const quota = {
  id: 'p-api-429',
  group: 'API operations',
  title: 'A partner gets 429',
  minutes: 10,
  scenario: 'Partner Portal says half of its calls fail. It sends 15 calls a minute and is on the Silver tier. Business agreed to 30 calls a minute for this partner, and the other Silver clients keep 10.',
  start() {
    const s = shipments({ api: { policies: [policy('rate-limit-sla')] }, traffic: false })
    s.traffic = [{ app: 'shipments-eapi', env: 'Sandbox', client: 'Partner Portal', path: '/shipments', perMinute: 15 }]
    return until(s, at(1, 9))
  },
  steps: [
    { title: 'See the status codes', how: 'Monitoring, Built-in dashboards, shipments-eapi. Compare the codes on the Errors tab.', done: (s) => Boolean(s.seen['dash:shipments-eapi']) },
    ask('Who answers', 'Who returns the 429?', ['The partner system', 'The application', 'The gateway policy, before the application'], 2, 'The calls have a policy name and take a few milliseconds. They never reach the flow.'),
    { title: 'Add a tier', how: 'API Manager, Shipments Experience API, SLA Tiers, Add SLA tier. For example Partner, 30 requests per 1 minute, manual approval.', done: (s) => Boolean(apiById(s, '19400555')?.tiers.some((t) => t.requests / t.periodMs >= 30 / 60000 && t.requests / t.periodMs < 59 / 60000)) },
    { title: 'Move the contract to the new tier', how: 'Contracts, Partner Portal, Change tier.', done: (s) => partnerTier(s)?.requests / partnerTier(s)?.periodMs >= 30 / 60000 },
    { title: 'Keep Silver as it is', how: 'Other clients depend on 10 per minute.', done: (s) => apiById(s, '19400555')?.tiers.find((t) => t.name === 'Silver')?.requests === 10 && partnerTier(s)?.name !== 'Silver' && partnerTier(s)?.name !== 'Gold' },
    { title: 'Prove it', how: 'Move the clock 5 minutes. Partner Portal has no 429 in that time.', done: (s) => partnerTier(s)?.name !== 'Silver' && recent(s, 'shipments-eapi', 3).length > 0 && recent(s, 'shipments-eapi', 3).every((e) => e.s === 200) },
  ],
  why: 'A 429 is a contract question. Change the tier of one client instead of raising a tier that others share.',
  docs: `${APIM}defining-sla-tiers`,
  solve(s) {
    let n = mark(s, 'dash:shipments-eapi')
    n = addTier(n, '19400555', { name: 'Partner', requests: 30, periodMs: 60000, autoApprove: false })
    n = setContract(n, '19400555', 'Partner Portal', { tier: 'Partner' })
    return advance(n, 5 * MINUTE)
  },
  answers: { 1: 2 },
}
const partnerTier = (s) => {
  const api = apiById(s, '19400555')
  const c = api?.contracts.find((x) => x.client === 'Partner Portal' && x.status === 'approved')
  return api?.tiers.find((t) => t.name === c?.tier)
}

const errors500 = {
  id: 'p-api-500',
  group: 'API operations',
  title: 'The API returns 500',
  minutes: 15,
  scenario: 'Mobile users see errors since the last release of shipments-eapi. Find the cause with log search, set an alert so you hear about the next one, then fix it.',
  start: () => until(shipments({ appExtra: { config: 2, props: { 'partner.url': 'https://partner-old.brightmart.lab/shipments', 'api.id': '19400555', 'anypoint.platform.client_id': 'sbx-4f1c9a' } } }), at(1, 9)),
  steps: [
    { title: 'Read the Errors tab', how: 'Monitoring, Built-in dashboards, shipments-eapi, Errors.', done: (s) => Boolean(s.seen['dash:shipments-eapi:Errors']) },
    { title: 'Search the logs', how: 'Monitoring, Log Search. Search for log-level: ERROR AND appId: shipments-eapi.', done: (s) => Boolean(s.seen.logsearch) },
    ask('Find the cause', 'What does the error block say?', ['HTTP:CONNECTIVITY to the partner URL', 'DB:CONNECTIVITY', 'EXPRESSION in a transform', 'Client ID rejected'], 0, 'The HTTP request to partner-old refuses the connection. The release changed partner.url.'),
    { title: 'Add a Response Code alert', how: 'API Manager, Shipments Experience API, Alerts, Add alert. Alert type Response Code, with 500 ticked, and a recipient.', done: (s) => Boolean(apiById(s, '19400555')?.alerts.some((a) => a.type === 'Response Code' && a.codes?.includes(500) && a.recipients)) },
    { title: 'See the alert fire', how: 'Move the clock a few minutes and open the Inbox.', done: (s) => s.mail.some((m) => m.source === 'API Manager') },
    { title: 'Fix the property', how: 'Settings, Properties, partner.url is https://partner.brightmart.lab/shipments, Apply Changes.', done: (s) => propsValue(app(s, 'shipments-eapi'), 'partner.url') === 'https://partner.brightmart.lab/shipments' && app(s, 'shipments-eapi').status === 'Running' },
    { title: 'The alert recovers', how: 'Move the clock 5 minutes. The calls return 200 and the alert is OK.', done: (s) => recent(s, 'shipments-eapi', 3).length > 0 && recent(s, 'shipments-eapi', 3).every((e) => e.s === 200) && Boolean(apiById(s, '19400555')?.alerts.some((a) => a.fired && a.state === 'OK')) },
  ],
  why: 'The dashboard says that something is wrong and since when. The log says what. The alert says it first the next time.',
  docs: `${APIM}using-api-alerts`,
  solve(s) {
    let n = mark(mark(mark(s, 'dash:shipments-eapi'), 'dash:shipments-eapi:Errors'), 'logsearch')
    n = addApiAlert(n, '19400555', { name: 'Server errors', severity: 'Critical', type: 'Response Code', codes: [500], atLeast: 1, periods: 1, period: 1, recipients: OPS })
    n = advance(n, 2 * MINUTE)
    return advance(withProp(n, 'shipments-eapi', 'partner.url', 'https://partner.brightmart.lab/shipments'), 5 * MINUTE)
  },
  answers: { 2: 0 },
}

const slow = {
  id: 'p-api-slow',
  group: 'API operations',
  title: 'The search API is slow',
  minutes: 10,
  scenario: 'search-eapi answers in several seconds since the campaign started. There are no errors. The target is an average under 500 ms and CPU under 80 percent.',
  start() {
    const s = newPlatform({ clock: at(1, 8, 50), apps: [newApp('search-eapi', { props: { 'index.name': 'products' } })], traffic: [{ app: 'search-eapi', env: 'Sandbox', path: '/search', perMinute: 30 }] })
    return until(s, at(1, 9))
  },
  steps: [
    { title: 'Read the response time', how: 'Monitoring, Built-in dashboards, search-eapi, Overview.', done: (s) => Boolean(s.seen['dash:search-eapi']) },
    { title: 'Read the CPU', how: 'The Infrastructure tab.', done: (s) => Boolean(s.seen['dash:search-eapi:Infrastructure']) },
    ask('Find the limit', 'Requests are steady, errors are 0 and CPU is at 99 percent. What is the limit?', ['The heap', 'The CPU of the replica', 'The network', 'A policy'], 1, 'The replica has no CPU left, so calls wait. 0.1 vCore is too small for this load.'),
    { title: 'Give it more capacity', how: 'Runtime Manager, search-eapi, Settings, Runtime. More replicas, a larger replica size, or both. Apply Changes.', done: (s) => app(s, 'search-eapi')?.status === 'Running' && app(s, 'search-eapi').replicas * app(s, 'search-eapi').vCores >= 0.5 },
    { title: 'Prove it', how: 'Move the clock 5 minutes. Average under 500 ms, CPU under 80 percent.', done: (s) => recent(s, 'search-eapi', 3).length > 0 && recent(s, 'search-eapi', 3).reduce((n, e) => n + e.ms, 0) / recent(s, 'search-eapi', 3).length < 500 && cpuOf(s, app(s, 'search-eapi'), s.clock - 3 * MINUTE, s.clock) < 80 },
    { title: 'Add a response time alert', how: 'Monitoring, Alerts, Create Alert. Application search-eapi, Average Response Time, Above 1000, for each of the last 3 consecutive minutes or so.', done: (s) => s.monAlerts.some((a) => a.name_ === 'search-eapi' && a.metric === 'Average Response Time' && a.recipients) },
  ],
  why: 'Slow with no errors and full CPU means capacity. Two or more replicas also keep the API up while one restarts.',
  docs: `${CH2}ch2-architecture`,
  solve(s) {
    let n = mark(mark(s, 'dash:search-eapi'), 'dash:search-eapi:Infrastructure')
    n = advance(change(n, 'search-eapi', { replicas: 2, vCores: 0.5 }), 5 * MINUTE)
    return addMonAlert(n, { title: 'Slow', resource: 'Application', name_: 'search-eapi', metric: 'Average Response Time', severity: 'Medium', operator: 'Above', threshold: 1000, minutes: 3, recipients: OPS })
  },
  answers: { 2: 1 },
}

const attack = {
  id: 'p-api-attack',
  group: 'API operations',
  title: 'Someone guesses client IDs',
  minutes: 10,
  scenario: 'One address sends calls with made-up client IDs to Shipments Experience API. They get 401, so nothing leaks, but you want to know early and to stop it before the credentials check.',
  start() {
    const s = shipments()
    s.traffic.push({ app: 'shipments-eapi', env: 'Sandbox', path: '/shipments', perMinute: 5, ip: '203.0.113.66', clientId: 'guess', clientSecret: 'guess', client: 'unknown' })
    return until(s, at(1, 9))
  },
  steps: [
    { title: 'See the violations', how: 'Monitoring, Built-in dashboards, click the API in the Entities List, Policies tab.', done: (s) => Boolean(s.seen['dash:19400555:Policies']) },
    { title: 'Add a Policy Violation alert', how: 'API Manager, the API, Alerts, Add alert. Policy Violation, with a recipient.', done: (s) => Boolean(apiById(s, '19400555')?.alerts.some((a) => a.type === 'Policy Violation' && a.recipients)) },
    { title: 'See it fire', how: 'Move the clock a few minutes and open the Inbox.', done: (s) => s.mail.some((m) => m.source === 'API Manager') },
    { title: 'Block the address', how: 'Policies, Add policy, IP Blocklist with 203.0.113.66. Keep Client ID Enforcement.', done: (s) => Boolean(apiById(s, '19400555')?.policies.some((p) => p.type === 'ip-block' && /203\.0\.113\./.test(p.settings.list)) && apiById(s, '19400555').policies.some((p) => p.type === 'client-id')) },
    { title: 'Put it first', how: 'Use Reorder policies, so the address is refused before the credentials are read.', done: (s) => apiById(s, '19400555')?.policies[0]?.type === 'ip-block' },
    { title: 'Prove it', how: 'Move the clock 5 minutes. The address gets 403 and Mobile App still gets 200.', done: (s) => recent(s, 'shipments-eapi', 3).some((e) => e.s === 403) && recent(s, 'shipments-eapi', 3).some((e) => e.s === 200) && !recent(s, 'shipments-eapi', 3).some((e) => e.s === 401) },
  ],
  why: 'Policies run in order. Refusing a known bad address first costs the least, and the violation alert tells you when the address changes.',
  docs: 'https://docs.mulesoft.com/mule-gateway/policies-included-ip-blocklist',
  solve(s) {
    let n = mark(s, 'dash:19400555:Policies')
    n = addApiAlert(n, '19400555', { name: 'Violations', severity: 'Warning', type: 'Policy Violation', atLeast: 3, periods: 1, period: 1, recipients: OPS })
    n = advance(n, 3 * MINUTE)
    n = structuredClone(n)
    apiById(n, '19400555').policies.unshift(policy('ip-block', { list: '203.0.113.66' }))
    return advance(n, 5 * MINUTE)
  },
}

// the app made from the shipments-eapi file, whatever name it was given; a running one first
const shipApps = (s) => s.apps.filter((a) => a.pkg === 'shipments-eapi' || a.name === 'shipments-eapi')
const shipApp = (s) => shipApps(s).find((a) => a.status === 'Running') ?? shipApps(s).at(-1)

const badDeploy = {
  id: 'p-api-deploy',
  group: 'API operations',
  title: 'A deployment fails',
  minutes: 8,
  scenario: 'You deploy a new shipments-eapi to Sandbox. Someone forgot a property. Deploy it, see how a failed deployment looks, and recover.',
  start: () => newPlatform({ jars: ['shipments-eapi'] }),
  steps: [
    { title: 'Create a Deployment failure alert', how: 'Runtime Manager, Alerts, the blue plus icon (+). Condition Deployment failure, for all applications.', done: (s) => s.rmAlerts.some((a) => a.condition === 'Deployment failure' && a.recipients) },
    { title: 'Deploy without properties', how: 'Runtime Manager, Deploy application. Name shipments-eapi, choose the file, no properties, Deploy Application.', done: (s) => s.apps.some((a) => a.error) || Boolean(s.mail.length) },
    { title: 'Read the mail and the logs', how: 'The Inbox has the alert. The log of the application names the property.', done: (s) => Boolean(s.seen.inbox) && shipApps(s).some((a) => s.seen[`logs:${a.name}`]) },
    ask('Read the error', 'Which property is missing?', ['db.host', 'partner.url', 'api.id', 'http.port'], 1, 'Mule checks every ${...} placeholder when the application starts, so a missing value stops the deployment.'),
    { title: 'Add it and deploy again', how: 'Settings, Properties, partner.url is https://partner.brightmart.lab/shipments, Apply Changes.', done: (s) => shipApp(s)?.status === 'Running' && propsValue(shipApp(s), 'partner.url') === 'https://partner.brightmart.lab/shipments' },
    { title: 'Call it', how: 'API client, GET /shipments, 200.', done: (s) => shipApps(s).some((a) => called(s, a.name, 200)) },
  ],
  why: 'A missing property fails at start and not at the first call, which is why a deployment alert finds it at once.',
  docs: `${CH2}ch2-config-app-alerts`,
  solve(s) {
    let n = addRmAlert(s, { name: 'Failed', severity: 'Critical', app: 'All', condition: 'Deployment failure', recipients: OPS })
    n = finishDeploys(deployApp(n, { name: 'shipments-eapi', pkg: 'shipments-eapi', jar: 'shipments-eapi-1.0.0-mule-application.jar', replicas: 1, vCores: 0.1, props: {}, secrets: {} }).state)
    n = mark(mark(n, 'inbox'), 'logs:shipments-eapi')
    n = withProp(n, 'shipments-eapi', 'partner.url', 'https://partner.brightmart.lab/shipments')
    return call(n, 'shipments-eapi', null).state
  },
  answers: { 3: 1 },
}

const ALL_LABS = [fullLifeCycle, promote, ...LED_LABS, nightly, disabled, overlap, batch, sftp, silent, dlq, memory, zone, badDeploy, unregistered, wrongCreds, clientCredentials, quota, errors500, slow, attack, ...FAILURE_LABS, ...STUDIO_LABS, ...OPS_LABS].map(infuseStudio).map(infuseStudioFix).map(upgradeStudioTasks)
// every lab that deploys an app by hand ends with the release through Git and the pipeline
export const PLATFORM_LABS = ALL_LABS.map(withRelease)

export const stepDone = (step, index, state, answers) => (step.ask ? answers[index] === step.right : answers[index] === TICKED || Boolean(step.done(state)))
export const labDone = (lab, state, answers) => lab.steps.every((step, i) => stepDone(step, i, state, answers))
