// Studio for go-live part 08: the API layers. See index.js for the shape.
// The part already imports the three specs of the order path into Studio and commits them with API Autodiscovery. This adds
// the task of each of the three projects: the flows the API needs, each reading its addresses, timeouts and client
// credentials from properties, and each mapping a failure of the layer below to a status of its own.
import { estateDef, urlKey } from '../../platform-enterprise-packages.js'
import { ramlOf } from '../../platform-enterprise.js'
import { markStudioTask } from '../../platform.js'
import { scaffoldXml } from '../../../studio/scaffold.js'
import { chk, committed, M, ph, RES, startWith, tagWith, taskOf, yamlAll } from './kit-678.js'

const LEARNER = ['notifications-sys-api', 'orders-prc-api', 'web-shop-exp-api']
const PROPS = 'Properties (config.yaml)'
const GLOBALS = 'Global elements'
const FLOW = 'Flows'
const ERRORS = 'Error handling'
const versionOf = (name) => estateDef(name).version ?? estateDef(name).build
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const at = (s) => s.replace(/@\{/g, '${')
// the name of a flow of the APIkit project of an API, as the scaffold names it
const flowName = (api, route) => `${route}:${api}-config`

// the model answer of the main file: the scaffold of the API with the main flow and the flows of the team in place of its own
function modelMain(api, flows) {
  // API Autodiscovery stays: the learner added it in the step before, and a file without it would take the link to API Manager away
  let xml = scaffoldXml({ name: api, version: versionOf(api), raml: ramlOf(estateDef(api)) })
    .replace('  <http:listener-config', '  <configuration-properties file="config.yaml"/>\n\n  <http:listener-config')
    .replace('      xmlns:apikit=', '      xmlns:api-gateway="http://www.mulesoft.org/schema/mule/api-gateway"\n      xmlns:apikit=')
    .replace(`  <flow name="${api}-main">`, `  <api-gateway:autodiscovery apiId="@{api.id}" flowRef="${api}-main" doc:name="API Autodiscovery"/>\n\n  <flow name="${api}-main">`)
    .replace(/@\{/g, '${')
  for (const [name, body] of Object.entries(flows)) {
    const open = `<flow name="${name}">`
    xml = xml.replace(new RegExp(`${esc(open)}[\\s\\S]*?</flow>`), () => `${open}\n${at(body)}\n  </flow>`)
  }
  return xml
}
// a call to the layer below: the address is a property, the timeout is a property of the layer
const REQ = (method, prop, path, extra = '') => `    <http:request method="${method}" url="@{${prop}}${path}" responseTimeout="@{http.timeout}">${extra}\n    </http:request>`
const CREDS = "\n      <http:headers>#[{ client_id: p('client.id'), client_secret: p('client.secret') }]</http:headers>"
const URIS = (params) => `\n      <http:uri-params>#[{ ${params} }]</http:uri-params>`
const TRANSFORM = (doc, script) => `    <ee:transform doc:name="${doc}">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${script}]]></ee:set-payload></ee:message>
    </ee:transform>`
const mainFlow = (api, handlers) => `    <http:listener config-ref="httpListenerConfig" path="/api/*"/>
    <apikit:router config-ref="${api}-config"/>
    <error-handler>
${handlers}
    </error-handler>`
const handler = (types, status, message) => `      <on-error-continue type="${types}">
        <logger level="ERROR" message="#['${message}, correlation ' ++ correlationId]"/>
        <set-variable variableName="httpStatus" value="${status}"/>
        <set-payload value="#[output application/json --- { message: '${message}', correlationId: correlationId }]"/>
      </on-error-continue>`

// the pieces of the checks
const CONFIG_LINE = chk(GLOBALS, 'Create the Configuration properties element that reads config.yaml (the scaffold reads ${http.port} from it)', { has: tagWith('configuration-properties', 'file="config\\.yaml"') })
const calls = (method, prop, path) => `<http:request\\s(?=[^>]*method="${method}")(?=[^>]*(?:url|path)="${ph(prop)}${path})`
const timeoutLine = (n, word) => chk(FLOW, `Each of the ${word} calls to the layer below has the response timeout \${http.timeout}`, { has: `(?:<http:request\\s(?=[^>]*responseTimeout="${ph('http.timeout')}").*?){${n}}` })
const credsLine = (n) =>
  chk(FLOW, `Every call sends the headers client_id and client_secret, from the properties client.id and client.secret`, {
    has: n === 1 ? 'client_id.*?client\\.id.*?client_secret.*?client\\.secret' : `(?:client_id.*?client\\.id.*?client_secret.*?client\\.secret.*?){${n}}`,
  })

// ---------- notifications-sys-api: a System API over the mail gateway ----------

const N = 'notifications-sys-api'
const N_EMAILS = flowName(N, 'post:\\emails')
const N_SMS = flowName(N, 'post:\\sms')
const BEARER = "\n      <http:headers>#[{ Authorization: 'Bearer ' ++ p('mail.gateway.token') }]</http:headers>"
const N_TASK = taskOf({
  title: 'Build the flows of the Notifications System API',
  brief: `${N} is the System layer over the Brightmart mail server and the SMS gateway. Replace the examples of the two flows of the scaffold by calls to the gateway: POST /emails sends the mail through the gateway of the property mail.gateway.url, POST /sms sends the text message the same way. Both answer 202 with the message ID the gateway gives and the status QUEUED. The gateway address and the token are properties: the address has a Sandbox default in config.yaml, the token is the protected property mail.gateway.token that Runtime Manager supplies in part 17, so the project holds no token. When the gateway does not answer, the API answers 503 with a message of its own and logs the cause.\n\nThe values: mail.from no-reply@brightmart.example, mail.gateway.url https://mail-test.brightmart.lab in Sandbox.`,
  checks: [
    chk(PROPS, 'mail in config.yaml: from no-reply@brightmart.example and gateway url https://mail-test.brightmart.lab', { in: 'config.yaml', has: yamlAll([['mail.from', 'no-reply@brightmart\\.example'], ['mail.gateway.url', 'https://mail-test\\.brightmart\\.lab']]) }),
    CONFIG_LINE,
    chk(FLOW, `Flow ${N_EMAILS}: an HTTP Request POST to \${mail.gateway.url}/send with the header Authorization built from mail.gateway.token`, {
      flow: N_EMAILS,
      has: `${calls('POST', 'mail.gateway.url', '/send')}.*?Authorization.*?mail\\.gateway\\.token`,
    }),
    chk(FLOW, `Flow ${N_SMS}: an HTTP Request POST to \${mail.gateway.url}/sms with the same Authorization header`, {
      flow: N_SMS,
      has: `${calls('POST', 'mail.gateway.url', '/sms')}.*?Authorization.*?mail\\.gateway\\.token`,
    }),
    chk(FLOW, 'Both flows answer with the message ID of the gateway (messageId from payload) and the status QUEUED, in a Transform Message', { has: '(?:<ee:transform.*?messageId\\s*:\\s*payload.*?QUEUED.*?){2}' }),
    chk(ERRORS, `Flow ${N}-main: an On Error Continue for HTTP:CONNECTIVITY and HTTP:TIMEOUT that logs the cause and answers 503`, {
      flow: `${N}-main`,
      has: '<error-handler>.*?<on-error-continue\\s(?=[^>]*HTTP:CONNECTIVITY)(?=[^>]*HTTP:TIMEOUT).*?<logger.*?value="503"',
    }),
  ],
  files: {
    [`${M}${N}.xml`]: modelMain(N, {
      [`${N}-main`]: mainFlow(N, handler('HTTP:CONNECTIVITY, HTTP:TIMEOUT', 503, 'The mail gateway is not available')),
      [N_EMAILS]: `${REQ('POST', 'mail.gateway.url', '/send', BEARER)}\n${TRANSFORM('The message as the contract', '{ messageId: payload.id, status: "QUEUED" }')}`,
      [N_SMS]: `${REQ('POST', 'mail.gateway.url', '/sms', BEARER)}\n${TRANSFORM('The message as the contract', '{ messageId: payload.id, status: "QUEUED" }')}`,
    }),
    [`${RES}config.yaml`]: 'http:\n  port: "8081"\napi:\n  id: "0"\nmail:\n  from: "no-reply@brightmart.example"\n  gateway:\n    url: "https://mail-test.brightmart.lab"\n',
  },
})

// ---------- orders-prc-api: a Process API over seven System APIs ----------

const O = 'orders-prc-api'
const SEVEN = ['customers-sys-api', 'payments-sys-api', 'inventory-sys-api', 'orders-sys-api', 'warehouse-sys-api', 'carriers-sys-api', 'notifications-sys-api']
const O_POST = flowName(O, 'post:\\orders')
const O_GET = flowName(O, 'get:\\orders\\(orderId)')
const HEADERS = '\n      <http:headers>#[vars.callHeaders]</http:headers>'
const O_TASK = taskOf({
  title: 'Build the flows of the Orders Process API',
  brief: `${O} runs checkout. POST /orders calls seven System APIs in this order: ${SEVEN.join(', ')}. GET /orders/{orderId} reads the order from orders-sys-api. The address of each System API is a property (${SEVEN.map(urlKey).join(', ')}) that Runtime Manager supplies for the environment in part 17, so no address is typed in the project. Every call has the response timeout of the Process layer, \${http.timeout}, with 6000 ms in config.yaml, and sends the client ID and secret of the client application of the layer, from client.id and client.secret. A System API that does not answer in time is a 504 of this API, one that cannot be reached is a 502, both with the correlation ID.\n\nThe values: http timeout 6000.`,
  checks: [
    chk(PROPS, 'http in config.yaml: timeout 6000', { in: 'config.yaml', has: yamlAll([['http.timeout', '6000']]) }),
    CONFIG_LINE,
    chk(FLOW, `Flow ${O_POST}: seven HTTP Requests in the order of the brief, each on the address property of its System API`, {
      flow: O_POST,
      has: [calls('GET', 'customers-sys.url', '/customers'), calls('POST', 'payments-sys.url', '/payments'), calls('POST', 'inventory-sys.url', '/reservations'), calls('POST', 'orders-sys.url', '/orders'), calls('POST', 'warehouse-sys.url', '/releases'), calls('POST', 'carriers-sys.url', '/labels'), calls('POST', 'notifications-sys.url', '/emails')].join('.*?'),
    }),
    timeoutLine(7, 'seven'),
    credsLine(1),
    chk(FLOW, `Flow ${O_POST}: the answer has orderId, status and the trackingId of the carrier label (trackingId from payload or a variable), in a Transform Message`, { flow: O_POST, has: '<ee:transform.*?trackingId\\s*:\\s*(?:payload|vars)\\.' }),
    chk(FLOW, `Flow ${O_GET}: an HTTP Request GET to orders-sys.url /orders`, { flow: O_GET, has: calls('GET', 'orders-sys.url', '/orders') }),
    chk(ERRORS, `Flow ${O}-main: an On Error Continue for HTTP:TIMEOUT that answers 504 and one for HTTP:CONNECTIVITY that answers 502, both with the correlation ID`, {
      flow: `${O}-main`,
      has: '<error-handler>.*?<on-error-continue\\s(?=[^>]*HTTP:TIMEOUT).*?value="504".*?correlationId.*?<on-error-continue\\s(?=[^>]*HTTP:CONNECTIVITY).*?value="502".*?correlationId',
    }),
  ],
  files: {
    [`${M}${O}.xml`]: modelMain(O, {
      [`${O}-main`]: mainFlow(O, `${handler('HTTP:TIMEOUT', 504, 'A System API did not answer in time')}\n${handler('HTTP:CONNECTIVITY', 502, 'A System API cannot be reached')}`),
      [O_POST]: [
        '    <set-variable variableName="order" value="#[payload]"/>',
        `    <set-variable variableName="callHeaders" value="#[{ client_id: p('client.id'), client_secret: p('client.secret') }]"/>`,
        REQ('GET', 'customers-sys.url', '/customers/{customerId}', `${URIS('customerId: vars.order.customerId')}${HEADERS}`),
        REQ('POST', 'payments-sys.url', '/payments', HEADERS),
        REQ('POST', 'inventory-sys.url', '/reservations', HEADERS),
        REQ('POST', 'orders-sys.url', '/orders', HEADERS),
        REQ('POST', 'warehouse-sys.url', '/releases', HEADERS),
        REQ('POST', 'carriers-sys.url', '/labels', HEADERS),
        '    <set-variable variableName="label" value="#[payload]"/>',
        REQ('POST', 'notifications-sys.url', '/emails', HEADERS),
        TRANSFORM('The order summary as the contract', '{ orderId: vars.order.orderId, status: "CONFIRMED", trackingId: vars.label.trackingId }'),
      ].join('\n'),
      [O_GET]: REQ('GET', 'orders-sys.url', '/orders/{orderId}', `${URIS('orderId: attributes.uriParams.orderId')}${CREDS}`),
    }),
    [`${RES}config.yaml`]: 'http:\n  port: "8081"\n  timeout: "6000"\napi:\n  id: "0"\n',
  },
})

// ---------- web-shop-exp-api: an Experience API over three Process APIs ----------

const W = 'web-shop-exp-api'
const W_PRODUCT = flowName(W, 'get:\\products\\(sku)')
const W_CHECKOUT = flowName(W, 'post:\\checkout')
const W_TRACK = flowName(W, 'get:\\orders\\(orderId)\\tracking')
const W_TASK = taskOf({
  title: 'Build the flows of the Web Shop Experience API',
  brief: `${W} is what the web shop calls. Each of its three flows calls one Process API and shapes the answer for the shop: GET /products/{sku} reads catalog-prc-api, POST /checkout sends the order to orders-prc-api, GET /orders/{orderId}/tracking reads shipments-prc-api. The addresses are properties (${['catalog-prc-api', 'orders-prc-api', 'shipments-prc-api'].map(urlKey).join(', ')}) and the client credentials are client.id and client.secret, both supplied in part 17. The Experience layer has the longest timeout, \${http.timeout}, with 8000 ms in config.yaml, because it waits for the layers below. The shop never sees an internal error: a Process API that fails is a 502 with a short message and the correlation ID, and the full cause goes to the log.\n\nThe values: http timeout 8000.`,
  checks: [
    chk(PROPS, 'http in config.yaml: timeout 8000', { in: 'config.yaml', has: yamlAll([['http.timeout', '8000']]) }),
    CONFIG_LINE,
    chk(FLOW, `Flow ${W_PRODUCT}: an HTTP Request GET to catalog-prc.url /products`, { flow: W_PRODUCT, has: calls('GET', 'catalog-prc.url', '/products') }),
    chk(FLOW, `Flow ${W_CHECKOUT}: an HTTP Request POST to orders-prc.url /orders`, { flow: W_CHECKOUT, has: calls('POST', 'orders-prc.url', '/orders') }),
    chk(FLOW, `Flow ${W_TRACK}: an HTTP Request GET to shipments-prc.url /shipments`, { flow: W_TRACK, has: calls('GET', 'shipments-prc.url', '/shipments') }),
    timeoutLine(3, 'three'),
    credsLine(3),
    chk(ERRORS, `Flow ${W}-main: an On Error Continue for HTTP:CONNECTIVITY, HTTP:TIMEOUT and HTTP:INTERNAL_SERVER_ERROR that logs the cause and answers 502 with a short message and the correlation ID`, {
      flow: `${W}-main`,
      has: '<error-handler>.*?<on-error-continue\\s(?=[^>]*HTTP:CONNECTIVITY)(?=[^>]*HTTP:TIMEOUT)(?=[^>]*HTTP:INTERNAL_SERVER_ERROR).*?<logger.*?value="502".*?correlationId',
    }),
  ],
  files: {
    [`${M}${W}.xml`]: modelMain(W, {
      [`${W}-main`]: mainFlow(W, handler('HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:INTERNAL_SERVER_ERROR', 502, 'The shop service is busy, try again')),
      [W_PRODUCT]: `${REQ('GET', 'catalog-prc.url', '/products/{sku}', `${URIS('sku: attributes.uriParams.sku')}${CREDS}`)}\n${TRANSFORM('The product for the shop', '{ sku: payload.sku, name: payload.name, price: payload.price, available: payload.available }')}`,
      [W_CHECKOUT]: `${REQ('POST', 'orders-prc.url', '/orders', CREDS)}\n${TRANSFORM('The order for the shop', '{ orderId: payload.orderId, status: payload.status }')}`,
      [W_TRACK]: `${REQ('GET', 'shipments-prc.url', '/shipments/{orderId}', `${URIS('orderId: attributes.uriParams.orderId')}${CREDS}`)}\n${TRANSFORM('The tracking for the shop', '{ orderId: attributes.uriParams.orderId, status: payload.status }')}`,
    }),
    [`${RES}config.yaml`]: 'http:\n  port: "8081"\n  timeout: "8000"\napi:\n  id: "0"\n',
  },
})

export default {
  // the projects come from the import of the specs in the lab: only their tasks are here
  start: (state) => startWith(state, { tasks: { [N]: N_TASK, [O]: O_TASK, [W]: W_TASK } }),
  steps: [
    {
      after: 'Import the three APIs into Studio',
      step: {
        title: 'Build the flows of the three APIs in Studio',
        how: `Open Anypoint Studio from the console menu and do the task of each of the three projects, ${LEARNER.join(', ')}, in its Task tab: the calls to the layer below. Then Project, Team, Commit and Push each one again, so the jar has the flows.`,
        done: (s) => committed(s, LEARNER),
      },
    },
  ],
  solve: (s) => LEARNER.reduce((n, name) => markStudioTask(n, name), s),
}
