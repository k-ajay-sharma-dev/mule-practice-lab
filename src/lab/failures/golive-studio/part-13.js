// Studio for go-live part 21: wave 2, the other channels. The three projects of the order path get the change that a second
// wave asks for: notifications-sys-api pairs with the instance of its own environment, orders-prc-api is safe against the
// retries of a partner channel, web-shop-exp-api calls the layer below with its client application of Production.
import { chk } from '../../studio-project/kit.js'
import { apiFlow, apiHead, studioPart } from './gl-task-kit.js'

const SBX_URL = (name) => `https://${name}-lab1a2.internal-sbx.usa-e2.cloudhub.example/api`

// ---------- notifications-sys-api: autodiscovery with the property api.id ----------

const NOT = 'notifications-sys-api'
const SBX_ID = '18372914'
const F_MAIL = apiFlow({ name: NOT }, 'post', '/emails')
const notifyMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p, fixed ? {} : { apiId: SBX_ID, flowRef: NOT })}

  <http:request-config name="Mail_Gateway_Config">
    <http:request-connection url="\${mail.gateway.url}"/>
  </http:request-config>

  <flow name="${F_MAIL}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Mail request, subject: ' ++ payload.subject]"/>
    <http:request config-ref="Mail_Gateway_Config" method="POST" path="/send" responseTimeout="\${http.timeout}">
      <http:headers>#[{ 'Authorization': 'Bearer ' ++ p('mail.gateway.token') }]</http:headers>
    </http:request>
    <set-variable variableName="httpStatus" value="202"/>
  </flow>`
const notifications = {
  app: NOT,
  after: 'System API instances',
  title: 'notifications-sys-api in Studio: pair with the instance of Production',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: the same jar must pair with the API instance of the environment it runs in.',
  brief: `Promoting an API in API Manager makes a new instance with its own API Instance ID. The jar of notifications-sys-api must find the instance of the environment it runs in, so the ID cannot be written into the project.

In the project the ID of the Sandbox instance is typed in the API Autodiscovery element and in config.yaml, and the element names a flow that does not exist. The client ID and the client secret of Sandbox sit in config.yaml too. Deployed in Production, this jar would try to pair with the instance of Sandbox.

Change the project so that the same jar pairs by what Runtime Manager gives to each environment: the property api.id, and the properties anypoint.platform.client_id and anypoint.platform.client_secret (the secret is a protected property). None of the three is a value in a file.

How to work: open Global Elements of ${NOT}.xml, select API Autodiscovery, Edit: the API ID is a placeholder and the Flow Name is the main flow of the API. Then open config.yaml from the Package Explorer. Commit when every line is ticked (Project, Team, Commit and Push): the pipeline builds the jar that the next step deploys.`,
  main: (p) => notifyMain(p, false),
  fixedMain: (p) => notifyMain(p, true),
  files: { 'src/main/resources/config.yaml': `http:\n  port: "8081"\n  timeout: "4000"\nmail:\n  gateway:\n    url: https://mail-test.brightmart.lab\napi:\n  id: "${SBX_ID}"\nanypoint:\n  platform:\n    client_id: lab-sbx-platform-id\n    client_secret: lab-sbx-platform-secret\n` },
  fixedFiles: { 'src/main/resources/config.yaml': 'http:\n  port: "8081"\n  timeout: "4000"\nmail:\n  gateway:\n    url: https://mail-test.brightmart.lab\n' },
  checks: [
    chk('The element', 'API Autodiscovery takes its API ID from the property api.id', { has: '<api-gateway:autodiscovery[^>]*apiId="\\$\\{api\\.id\\}"' }),
    chk('The element', 'API Autodiscovery names the main flow notifications-sys-api-main', { has: `<api-gateway:autodiscovery[^>]*flowRef="${NOT}-main"` }),
    chk('The element', 'That flow exists in the project', { flow: `${NOT}-main` }),
    chk('No value of Sandbox in a file', `The ID ${SBX_ID} is in no Mule file`, { not: SBX_ID }),
    chk('No value of Sandbox in a file', 'config.yaml has no api id', { in: 'config.yaml', not: 'api:\\s*id:' }),
    chk('No value of Sandbox in a file', 'config.yaml has no platform client id and no client secret', { in: 'config.yaml', not: 'client_id|client_secret' }),
    chk('Keep what works', 'The mail flow still reads the token from the property mail.gateway.token', { flow: F_MAIL, has: "p\\('mail\\.gateway\\.token'\\)" }),
  ],
}

// ---------- orders-prc-api: a partner that sends the same order twice ----------

const ORD = 'orders-prc-api'
const F_ORDERS = apiFlow({ name: ORD }, 'post', '/orders')
const ANY_HANDLER = `      <on-error-propagate type="ANY">
        <logger level="ERROR" message="#['[' ++ correlationId ++ '] ' ++ error.description]"/>
        <set-variable variableName="httpStatus" value="500"/>
        <ee:transform doc:name="Error answer">
          <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ message: "The order could not be placed" }]]></ee:set-payload></ee:message>
        </ee:transform>
      </on-error-propagate>`
const ordersMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}
${fixed ? '\n  <os:object-store name="Order_Dedup_Store" persistent="true" entryTtl="1" entryTtlUnit="DAYS"/>\n' : ''}
  <http:request-config name="Payments_Config">
    <http:request-connection url="\${payments.url}"/>
  </http:request-config>

  <http:request-config name="Orders_System_Config">
    <http:request-connection url="\${orders.url}"/>
  </http:request-config>

  <flow name="${F_ORDERS}">
${fixed ? '    <idempotent-message-validator idExpression="#[payload.orderId]" objectStore="Order_Dedup_Store"/>\n' : ''}    <logger level="INFO" message="#['[' ++ correlationId ++ '] Order received']"/>
    <http:request config-ref="Payments_Config" method="POST" path="/payments" responseTimeout="\${http.timeout}"/>
    <http:request config-ref="Orders_System_Config" method="POST" path="/orders" responseTimeout="\${http.timeout}"/>
    <error-handler>
${fixed ? `      <on-error-continue type="VALIDATION:DUPLICATE_MESSAGE">
        <logger level="WARN" message="#['[' ++ correlationId ++ '] The order was received before']"/>
        <set-variable variableName="httpStatus" value="409"/>
        <ee:transform doc:name="Duplicate answer">
          <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ message: "The order was received before" }]]></ee:set-payload></ee:message>
        </ee:transform>
      </on-error-continue>
` : ''}${ANY_HANDLER}
    </error-handler>
  </flow>

  <flow name="${apiFlow(p, 'get', '/orders/{orderId}')}">
    <http:request config-ref="Orders_System_Config" method="GET" path="#['/orders/' ++ attributes.uriParams.orderId]" responseTimeout="\${http.timeout}"/>
  </flow>`
const orders = {
  app: ORD,
  after: 'The contracts of the channels',
  title: 'orders-prc-api in Studio: the same order sent twice',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: the partner channel may send an order again, and it must be placed once.',
  brief: `Driftwood Cafes reaches orders-prc-api through partner-b2b-exp-api. A partner system that gets no answer in time sends the same order again. Today orders-prc-api would take the payment twice and book two orders.

Make POST /orders safe against a repeated order: the second request with the same orderId is answered with 409 and does nothing else. In Production the API runs with more than one replica and is restarted at every deploy, so the store that remembers the ids must be persistent, and an id may be forgotten after a day.

How to work: in the flow ${F_ORDERS} put an Idempotent Message Validator first, with the ID expression the order id of the body. Its Object store is a global Object Store configuration (Global Elements, Create, type it in Configuration XML if the form has no field). The duplicate is an error of the validator: handle it before the handler for ANY in the same flow. Commit when every line is ticked (Project, Team, Commit and Push).`,
  main: (p) => ordersMain(p, false),
  fixedMain: (p) => ordersMain(p, true),
  files: { 'src/main/resources/config.yaml': `http:\n  port: "8081"\n  timeout: "6000"\npayments:\n  url: ${SBX_URL('payments-sys-api')}\norders:\n  url: ${SBX_URL('orders-sys-api')}\n` },
  checks: [
    chk('The validator', 'The flow starts with an Idempotent Message Validator', { flow: F_ORDERS, has: '<idempotent-message-validator' }),
    chk('The validator', 'The ID expression is the order id of the body', { flow: F_ORDERS, has: '<idempotent-message-validator[^>]*idExpression="#\\[payload\\.orderId\\]"' }),
    chk('The validator', 'The validator comes before the first call to a system', { flow: F_ORDERS, has: '<idempotent-message-validator(?:(?!</flow>).)*<http:request' }),
    chk('The store', 'The validator uses the object store Order_Dedup_Store', { flow: F_ORDERS, has: '<idempotent-message-validator[^>]*objectStore="Order_Dedup_Store"' }),
    chk('The store', 'The object store is persistent', { has: '<os:object-store(?=[^>]*\\sname="Order_Dedup_Store")(?=[^>]*\\spersistent="true")' }),
    chk('The store', 'An id is forgotten after 1 day (entryTtl 1, DAYS)', { has: '<os:object-store(?=[^>]*\\sname="Order_Dedup_Store")(?=[^>]*\\sentryTtl="1")(?=[^>]*\\sentryTtlUnit="DAYS")' }),
    chk('The answer', 'A repeated order is an On Error Continue for VALIDATION:DUPLICATE_MESSAGE with the status 409', { flow: F_ORDERS, has: '<on-error-continue[^>]*type="VALIDATION:DUPLICATE_MESSAGE".*?value="409"' }),
    chk('The answer', 'That handler comes before the handler for ANY', { flow: F_ORDERS, has: 'type="VALIDATION:DUPLICATE_MESSAGE"(?:(?!</flow>).)*<on-error-propagate[^>]*type="ANY"' }),
    chk('Keep what works', 'Every other error is still an On Error Propagate with the status 500', { flow: F_ORDERS, has: '<on-error-propagate[^>]*type="ANY".*?value="500"' }),
  ],
}

// ---------- web-shop-exp-api: the contract of the app is the client id and the secret it sends ----------

const WEB = 'web-shop-exp-api'
const F_PRODUCT = apiFlow({ name: WEB }, 'get', '/products/{sku}')
const F_CHECKOUT = apiFlow({ name: WEB }, 'post', '/checkout')
const F_TRACKING = apiFlow({ name: WEB }, 'get', '/orders/{orderId}/tracking')
const CALLS = [
  ['Catalog_Process_Config', 'catalog-prc-api', 'catalog-prc.url'],
  ['Orders_Process_Config', 'orders-prc-api', 'orders-prc.url'],
  ['Shipments_Process_Config', 'shipments-prc-api', 'shipments-prc.url'],
]
const LITERAL = `#[{ 'client_id': 'lab-sbx-exp-id', 'client_secret': 'lab-sbx-exp-secret' }]`
const SENT = `#[{ 'client_id': p('client.id'), 'client_secret': p('client.secret'), 'X-Correlation-ID': correlationId }]`
const webMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

${CALLS.map(([name, , key]) => `  <http:request-config name="${name}">\n    <http:request-connection url="\${${key}}"/>\n  </http:request-config>`).join('\n\n')}

  <flow name="${F_PRODUCT}">
    <http:request config-ref="Catalog_Process_Config" method="GET" path="#['/products/' ++ attributes.uriParams.sku]" responseTimeout="\${http.timeout}">
      <http:headers>${fixed ? SENT : LITERAL}</http:headers>
    </http:request>
  </flow>

  <flow name="${F_CHECKOUT}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Checkout']"/>
    <http:request config-ref="Orders_Process_Config" method="POST" path="/orders" responseTimeout="\${http.timeout}">
      <http:headers>${fixed ? SENT : LITERAL}</http:headers>
    </http:request>
  </flow>

  <flow name="${F_TRACKING}">
    <http:request config-ref="Shipments_Process_Config" method="GET" path="#['/shipments/' ++ attributes.uriParams.orderId]" responseTimeout="\${http.timeout}">${fixed ? `\n      <http:headers>${SENT}</http:headers>\n    ` : ''}</http:request>
  </flow>`
const headersOk = (flow, what) => chk('The contract of the app', `${what} sends client.id, client.secret and the correlation id`, { flow, has: "<http:headers>(?=[^<]*p\\('client\\.id'\\))(?=[^<]*p\\('client\\.secret'\\))(?=[^<]*X-Correlation-ID'\\s*:\\s*correlationId)" })
const web = {
  app: WEB,
  after: 'The contracts of the apps in Production',
  title: 'web-shop-exp-api in Studio: call with the contract of Production',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: the calls to the Process APIs carry the client application of Production.',
  brief: `A contract in Exchange is only worth something if the app sends the credentials of its client application. web-shop-exp-api calls the Process APIs as brightmart-experience-apps, and every environment has its own client ID and client secret for that application.

In the project the credentials of Sandbox are typed into the headers of two calls, and the call for the tracking sends none: in Production it would be refused. Change the three calls so that they send the headers from the properties client.id and client.secret (Runtime Manager gives the secret as a protected property) and pass on the correlation id as X-Correlation-ID, so that one request can be followed through the layers in the logs.

How to work: open ${WEB}.xml, select each HTTP Request in the three flows and set its Headers in the Properties view (an expression: p('client.id') reads a property). Commit when every line is ticked (Project, Team, Commit and Push).`,
  main: (p) => webMain(p, false),
  fixedMain: (p) => webMain(p, true),
  files: { 'src/main/resources/config.yaml': `http:\n  port: "8081"\n  timeout: "8000"\n${CALLS.map(([, api, key]) => `${key.split('.')[0]}:\n  url: ${SBX_URL(api)}`).join('\n')}\n` },
  checks: [
    chk('The contract of the app', 'No client secret is typed into a flow', { not: "client_secret'\\s*:\\s*'" }),
    headersOk(F_PRODUCT, 'The product flow'),
    headersOk(F_CHECKOUT, 'The checkout flow'),
    headersOk(F_TRACKING, 'The tracking flow'),
    chk('Keep what works', 'The three addresses are still properties', { has: '<http:request-connection[^>]*url="\\$\\{catalog-prc\\.url\\}"' }),
    chk('Keep what works', 'Every call still waits for the property http.timeout', { not: 'responseTimeout="\\d' }),
  ],
}

export default studioPart([notifications, orders, web])
