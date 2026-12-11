// The four Studio projects of go-live part 19: what each starts as, the task of its Task tab with the model answer, and
// the MUnit test. A step of the lab is done when the task is done, the project is committed (the jar exists) and every
// MUnit test of the project passes, run the way Run As > MUnit Test runs them.
import { fromXml } from '../../../flow/import.js'
import { runSuites } from '../../../studio/munit.js'
import { studioFiles } from '../../../studio/scaffold.js'
import { chk, GLOBAL, MAIN, projectOf, solveProject, taskOf, withProject, wrapMule, YAML } from '../../studio-kit-lifecycle.js'
import { estateDef } from '../../platform-enterprise-packages.js'
import { ramlOf } from '../../platform-enterprise.js'
import { CARRIERS, CONSUMER, SHIPMENTS, WMS } from './base.js'
import { CONSUMER_PKG, FLOW } from './pkgs.js'

export const SUITE = (name) => `src/test/munit/${name}-test-suite.xml`
const flowOf = (app, method, path) => `${method}:${path}:${app}-config`
export const F = {
  release: flowOf(WMS, 'post', '\\releases'),
  readRelease: flowOf(WMS, 'get', '\\releases\\(releaseId)'),
  receipt: flowOf(WMS, 'post', '\\receipts'),
  label: flowOf(CARRIERS, 'post', '\\labels'),
  tracking: flowOf(CARRIERS, 'get', '\\tracking\\(trackingId)'),
  shipment: flowOf(SHIPMENTS, 'get', '\\shipments\\(orderId)'),
  event: flowOf(SHIPMENTS, 'post', '\\shipment-events'),
}
// a flow name as a regular expression
const re = (name) => name.replace(/[\\().]/g, '\\$&')

const TEST = (body) => `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:munit="http://www.mulesoft.org/schema/mule/munit"
      xmlns:munit-tools="http://www.mulesoft.org/schema/mule/munit-tools">

${body}

</mule>
`
const PROPS = '<configuration-properties file="config.yaml"/>'
const LISTENER = `<http:listener-config name="httpListenerConfig">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`
const ERRORS = `<error-handler name="global-errors">
  <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
    <logger level="ERROR" message="#['The system does not answer: ' ++ error.description ++ ', correlation ' ++ correlationId]"/>
    <set-variable variableName="httpStatus" value="503"/>
    <set-payload value='#[output application/json --- { message: "The system does not answer", correlationId: correlationId }]'/>
  </on-error-continue>
</error-handler>`
const apikit = (app) => `<apikit:config name="${app}-config" api="resource::com.brightmart:${app}:1.0.0:raml:zip:${app}.raml" outboundHeadersMapName="outboundHeaders" httpStatusVarName="httpStatus"/>`
const apiGlobalStart = (app) => wrapMule(`${LISTENER}\n\n${apikit(app)}`)
const apiGlobal = (app) => wrapMule(`${PROPS}\n\n${LISTENER}\n\n${apikit(app)}\n\n${ERRORS}`)
const mainFlow = (app, handler) => `<api-gateway:autodiscovery apiId="\${api.id}" flowRef="${app}-main"/>

<flow name="${app}-main">
  <http:listener config-ref="httpListenerConfig" path="/api/*"/>
  <apikit:router config-ref="${app}-config"/>${handler ? '\n  <error-handler ref="global-errors"/>' : ''}
</flow>`
const apiMain = (app, flows, handler = true) => wrapMule(`${mainFlow(app, handler)}\n\n${flows.join('\n\n')}`)
const stub = (name, text) => `<flow name="${name}">
  <logger level="INFO" message="${text}"/>
</flow>`
const SHAPE = (expr) => `<ee:transform doc:name="Answer of the contract">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${expr}]]></ee:set-payload></ee:message>
  </ee:transform>`
const YAML_START = 'http:\n  port: "8081"\n'
const YAML_FIXED = 'http:\n  port: "8081"\n  timeout: "4000"\n'
const TIMEOUT_LINE = chk('Properties', 'config.yaml has http.timeout "4000" (Runtime Manager gives it its value for each environment)', { in: 'config.yaml', has: 'timeout: *"?4000' })

// ---------- warehouse-sys-api ----------
const AUTH = "<http:headers>#[{ Authorization: 'Bearer ' ++ p('wms.password') }]</http:headers>"
const wmsFlow = (name, method, path, said, answer, extra = '') => `<flow name="${name}">
  <logger level="INFO" message="#['${said}, correlation ' ++ correlationId]"/>
  <http:request method="${method}" url="https://\${wms.host}${path}" responseTimeout="\${http.timeout}">
    ${AUTH}${extra}
  </http:request>
  ${SHAPE(answer)}
</flow>`
const wms = {
  app: WMS,
  start: apiMain(WMS, [stub(F.release, 'Release to the warehouse'), stub(F.readRelease, 'Read a release'), stub(F.receipt, 'Book a receipt')], false),
  startGlobal: apiGlobalStart(WMS),
  main: apiMain(WMS, [
    wmsFlow(F.release, 'POST', '/releases', 'Release to the warehouse', '{ releaseId: payload.releaseId, wave: payload.wave, status: payload.status }'),
    wmsFlow(F.readRelease, 'GET', '/releases/{releaseId}', 'Read a release', '{ releaseId: payload.releaseId, status: payload.status }', '\n    <http:uri-params>#[{ releaseId: attributes.uriParams.releaseId }]</http:uri-params>'),
    wmsFlow(F.receipt, 'POST', '/receipts', 'Book a receipt', '{ receiptId: payload.receiptId, status: payload.status }'),
  ]),
  global: apiGlobal(WMS),
  test: TEST(`  <munit:test name="release-answers-RELEASED" description="The release of the warehouse system comes back in the contract">
    <munit:behavior>
      <munit-tools:mock-when processor="http:request">
        <munit-tools:then-return>
          <munit-tools:payload value="#[{ releaseId: 'W-900', wave: 'WV-15', status: 'RELEASED' }]"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>
    </munit:behavior>
    <munit:execution>
      <munit:set-event>
        <munit:payload value="#[{ orderId: 'O-3001' }]"/>
      </munit:set-event>
      <flow-ref name="${F.release}"/>
    </munit:execution>
    <munit:validation>
      <munit-tools:assert-that expression="#[payload.status]" is="#[MunitTools::equalTo('RELEASED')]"/>
      <munit-tools:verify-call processor="http:request" times="1"/>
    </munit:validation>
  </munit:test>`),
  brief: `${WMS} is the System API over the warehouse management system (the WMS). It releases an order to be picked, packed and shipped, reads a release, and books goods that come in. Only this app knows the address and the password of the WMS. The other apps call this API.

The project has the API listener, the APIkit router and three flows that only log. Build:
1. global.xml: Configuration properties for config.yaml, and a global error handler named global-errors: On Error Continue for HTTP:CONNECTIVITY and HTTP:TIMEOUT with a Logger at ERROR (with the correlation ID), the variable httpStatus 503 and a short message as payload.
2. The main flow ${WMS}-main uses it (Error Handler reference global-errors).
3. In each flow keep the Logger, then an HTTP Request to https://\${wms.host}/releases (POST), https://\${wms.host}/releases/{releaseId} (GET, with the URI parameter releaseId) and https://\${wms.host}/receipts (POST). Each has the response timeout \${http.timeout} and the header Authorization: 'Bearer ' ++ p('wms.password'). Then a Transform Message that returns the fields of the contract.
4. config.yaml: add timeout "4000" under http. The password is never in the project: wms.password is a protected property that the pipeline sets from Key Vault.
5. MUnit: in the MUnit view, a test in ${SUITE(WMS)} that mocks the HTTP Request, calls the flow ${F.release} and checks that payload.status is RELEASED.`,
  checks: [
    chk('Global elements', 'global.xml reads config.yaml with a Configuration properties element', { in: 'global.xml', has: '<configuration-properties[^>]*file="config\\.yaml"' }),
    chk('Error handling', 'A global error handler global-errors answers 503 on HTTP:CONNECTIVITY and HTTP:TIMEOUT and logs an ERROR', { in: 'global.xml', has: '<error-handler name="global-errors">.*<on-error-continue[^>]*type="HTTP:CONNECTIVITY, ?HTTP:TIMEOUT".*<logger[^>]*level="ERROR".*value="503"' }),
    chk('Error handling', `${WMS}-main uses the error handler global-errors`, { flow: `${WMS}-main`, has: '<error-handler ref="global-errors"' }),
    chk('Flows', 'POST /releases calls https://${wms.host}/releases with the timeout and the Authorization header', { flow: F.release, has: '<http:request(?=[^>]*method="POST")(?=[^>]*url="https://\\$\\{wms\\.host\\}/releases")(?=[^>]*responseTimeout="\\$\\{http\\.timeout\\}").*Authorization.*wms\\.password.*<ee:transform' }),
    chk('Flows', 'GET /releases/{releaseId} calls the WMS with the URI parameter and returns the status', { flow: F.readRelease, has: '<http:request(?=[^>]*url="https://\\$\\{wms\\.host\\}/releases/\\{releaseId\\}").*uri-params.*releaseId.*<ee:transform' }),
    chk('Flows', 'POST /receipts calls https://${wms.host}/receipts and returns the receipt', { flow: F.receipt, has: '<http:request(?=[^>]*url="https://\\$\\{wms\\.host\\}/receipts").*Authorization.*<ee:transform' }),
    TIMEOUT_LINE,
    chk('MUnit', 'A MUnit test mocks the HTTP Request and checks the status of the release flow', { in: 'src/test/munit', has: `mock-when processor="http:request".*<flow-ref name="${re(F.release)}".*assert-that.*RELEASED` }),
  ],
}

// ---------- carriers-sys-api ----------
const KEY = "<http:headers>#[{ 'x-api-key': p('carrier.apikey') }]</http:headers>"
const carriers = {
  app: CARRIERS,
  start: apiMain(CARRIERS, [stub(F.label, 'Book a label'), stub(F.tracking, 'Read the tracking')], false),
  startGlobal: apiGlobalStart(CARRIERS),
  main: apiMain(CARRIERS, [
    `<flow name="${F.label}">
  <logger level="INFO" message="#['Book a label, correlation ' ++ correlationId]"/>
  <http:request method="POST" url="\${carrier.url}/labels" responseTimeout="\${http.timeout}">
    ${KEY}
  </http:request>
  ${SHAPE('{ trackingId: payload.trackingId, carrier: payload.carrier, labelUrl: payload.labelUrl }')}
</flow>`,
    `<flow name="${F.tracking}">
  <logger level="INFO" message="#['Read the tracking of ' ++ attributes.uriParams.trackingId ++ ', correlation ' ++ correlationId]"/>
  <http:request method="GET" url="\${carrier.url}/tracking/{trackingId}" responseTimeout="\${http.timeout}">
    ${KEY}
    <http:uri-params>#[{ trackingId: attributes.uriParams.trackingId }]</http:uri-params>
  </http:request>
  ${SHAPE('{ trackingId: payload.trackingId, status: payload.status, eta: payload.eta }')}
</flow>`,
  ]),
  global: apiGlobal(CARRIERS),
  test: TEST(`  <munit:test name="tracking-returns-the-status" description="The status of the carrier comes back">
    <munit:behavior>
      <munit-tools:mock-when processor="http:request">
        <munit-tools:then-return>
          <munit-tools:payload value="#[{ trackingId: 'BL-55201', status: 'IN_TRANSIT', eta: '2026-11-05' }]"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>
    </munit:behavior>
    <munit:execution>
      <munit:set-event>
        <munit:attributes value="#[{ uriParams: { trackingId: 'BL-55201' } }]"/>
      </munit:set-event>
      <flow-ref name="${F.tracking}"/>
    </munit:execution>
    <munit:validation>
      <munit-tools:assert-that expression="#[payload.status]" is="#[MunitTools::equalTo('IN_TRANSIT')]"/>
    </munit:validation>
  </munit:test>`),
  brief: `${CARRIERS} is the System API over the carriers that drive the parcels (Bayline Logistics and Kestrel Parcel). It books a label and reads where a parcel is. Only this app knows the carrier address and the carrier API key. The driver app sends its scans through the carrier system, so it is offline until this app runs.

The project has the API listener, the APIkit router and two flows that only log. Build:
1. global.xml: Configuration properties for config.yaml and a global error handler global-errors (On Error Continue for HTTP:CONNECTIVITY and HTTP:TIMEOUT: Logger at ERROR, variable httpStatus 503).
2. ${CARRIERS}-main uses it.
3. POST /labels calls \${carrier.url}/labels. GET /tracking/{trackingId} calls \${carrier.url}/tracking/{trackingId} with the URI parameter. Both have the response timeout \${http.timeout}, the header x-api-key: p('carrier.apikey') and a Transform Message with the fields of the contract.
4. config.yaml: add timeout "4000" under http. No key in the project.
5. MUnit: a test in ${SUITE(CARRIERS)} that mocks the HTTP Request, calls ${F.tracking} (set the attributes uriParams.trackingId) and checks that payload.status is IN_TRANSIT.`,
  checks: [
    chk('Global elements', 'global.xml reads config.yaml with a Configuration properties element', { in: 'global.xml', has: '<configuration-properties[^>]*file="config\\.yaml"' }),
    chk('Error handling', 'A global error handler global-errors answers 503 on HTTP:CONNECTIVITY and HTTP:TIMEOUT and logs an ERROR', { in: 'global.xml', has: '<error-handler name="global-errors">.*<on-error-continue[^>]*type="HTTP:CONNECTIVITY, ?HTTP:TIMEOUT".*<logger[^>]*level="ERROR".*value="503"' }),
    chk('Error handling', `${CARRIERS}-main uses the error handler global-errors`, { flow: `${CARRIERS}-main`, has: '<error-handler ref="global-errors"' }),
    chk('Flows', 'POST /labels calls ${carrier.url}/labels with the header x-api-key', { flow: F.label, has: '<http:request(?=[^>]*method="POST")(?=[^>]*url="\\$\\{carrier\\.url\\}/labels").*x-api-key.*carrier\\.apikey.*<ee:transform' }),
    chk('Flows', 'GET /tracking/{trackingId} calls ${carrier.url}/tracking/{trackingId} with the timeout and the URI parameter', { flow: F.tracking, has: '<http:request(?=[^>]*url="\\$\\{carrier\\.url\\}/tracking/\\{trackingId\\}")(?=[^>]*responseTimeout="\\$\\{http\\.timeout\\}").*uri-params.*trackingId.*<ee:transform' }),
    TIMEOUT_LINE,
    chk('MUnit', 'A MUnit test mocks the HTTP Request and checks the status of the tracking flow', { in: 'src/test/munit', has: `mock-when processor="http:request".*<flow-ref name="${re(F.tracking)}".*assert-that.*IN_TRANSIT` }),
  ],
}

// ---------- shipments-prc-api ----------
const CREDS = "<http:headers>#[{ client_id: p('client.id'), client_secret: p('client.secret') }]</http:headers>"
const readOrder = (orderId) => `<http:request method="GET" url="\${orders-sys.url}/orders/{orderId}" responseTimeout="\${http.timeout}" doc:name="Read the order">
    ${CREDS}
    <http:uri-params>#[{ orderId: ${orderId} }]</http:uri-params>
  </http:request>`
const shipments = {
  app: SHIPMENTS,
  start: apiMain(SHIPMENTS, [stub(F.shipment, 'Where is the parcel'), stub(F.event, 'A shipment event')], false),
  startGlobal: apiGlobalStart(SHIPMENTS),
  main: apiMain(SHIPMENTS, [
    `<flow name="${F.shipment}">
  <logger level="INFO" message="#['Where is order ' ++ attributes.uriParams.orderId ++ ', correlation ' ++ correlationId]"/>
  ${readOrder('attributes.uriParams.orderId')}
  <set-variable variableName="order" value="#[payload]"/>
  <try>
    <http:request method="GET" url="\${carriers-sys.url}/tracking/{trackingId}" responseTimeout="\${http.timeout}" doc:name="Ask the carrier">
      ${CREDS}
      <http:uri-params>#[{ trackingId: vars.order.trackingId }]</http:uri-params>
    </http:request>
    <error-handler>
      <on-error-continue type="ANY">
        <logger level="WARN" message="#['The carrier does not answer: ' ++ error.description ++ ', correlation ' ++ correlationId]"/>
        <set-payload value='#[output application/json --- { status: "TRACKING_UNAVAILABLE", eta: null }]'/>
      </on-error-continue>
    </error-handler>
  </try>
  ${SHAPE('{ orderId: vars.order.orderId, trackingId: vars.order.trackingId, status: payload.status, eta: payload.eta }')}
</flow>`,
    `<flow name="${F.event}">
  <logger level="INFO" message="#['Shipment event for order ' ++ payload.orderId ++ ', correlation ' ++ correlationId]"/>
  <set-variable variableName="shipment" value="#[payload]"/>
  ${readOrder('vars.shipment.orderId')}
  <http:request method="POST" url="\${notifications-sys.url}/sms" responseTimeout="\${http.timeout}" doc:name="Text the customer">
    ${CREDS}
    <http:body>#[output application/json --- { orderId: vars.shipment.orderId, status: vars.shipment.status }]</http:body>
  </http:request>
  <set-variable variableName="httpStatus" value="202"/>
  <set-payload value='#[output application/json --- { received: true }]'/>
</flow>`,
  ]),
  global: apiGlobal(SHIPMENTS),
  test: TEST(`  <munit:test name="shipment-joins-order-and-carrier" description="The order and the carrier answer are put together">
    <munit:behavior>
      <munit-tools:mock-when processor="http:request">
        <munit-tools:with-attributes>
          <munit-tools:with-attribute attributeName="doc:name" whereValue="Read the order"/>
        </munit-tools:with-attributes>
        <munit-tools:then-return>
          <munit-tools:payload value="#[{ orderId: 'O-3001', trackingId: 'BL-55201' }]"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>
      <munit-tools:mock-when processor="http:request">
        <munit-tools:with-attributes>
          <munit-tools:with-attribute attributeName="doc:name" whereValue="Ask the carrier"/>
        </munit-tools:with-attributes>
        <munit-tools:then-return>
          <munit-tools:payload value="#[{ status: 'IN_TRANSIT', eta: '2026-11-05' }]"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>
    </munit:behavior>
    <munit:execution>
      <munit:set-event>
        <munit:attributes value="#[{ uriParams: { orderId: 'O-3001' } }]"/>
      </munit:set-event>
      <flow-ref name="${F.shipment}"/>
    </munit:execution>
    <munit:validation>
      <munit-tools:assert-that expression="#[payload.orderId]" is="#[MunitTools::equalTo('O-3001')]"/>
      <munit-tools:assert-that expression="#[payload.status]" is="#[MunitTools::equalTo('IN_TRANSIT')]"/>
    </munit:validation>
  </munit:test>`),
  brief: `${SHIPMENTS} is a Process API: it answers "where is my parcel". It has no system of its own. It reads the order from orders-sys-api, asks carriers-sys-api where the parcel is, and for a shipment event it sends the customer a text message through notifications-sys-api. If the carrier does not answer, it must still answer, with the status TRACKING_UNAVAILABLE.

The project has the API listener, the APIkit router and two flows that only log. Build:
1. global.xml: Configuration properties for config.yaml and the global error handler global-errors (HTTP:CONNECTIVITY and HTTP:TIMEOUT: Logger at ERROR, httpStatus 503). ${SHIPMENTS}-main uses it.
2. GET /shipments/{orderId}: HTTP Request GET \${orders-sys.url}/orders/{orderId} (doc:name Read the order), keep the answer in the variable order. Then a Try scope with GET \${carriers-sys.url}/tracking/{trackingId} (doc:name Ask the carrier) and an On Error Continue (type ANY) that logs a WARN and sets { status: "TRACKING_UNAVAILABLE", eta: null }. Then a Transform Message with orderId, trackingId, status and eta.
3. POST /shipment-events: keep the payload in the variable shipment, read the order, POST \${notifications-sys.url}/sms, set httpStatus 202 and answer { received: true }.
4. Every HTTP Request has the response timeout \${http.timeout} and the headers client_id p('client.id') and client_secret p('client.secret'). client.secret is protected, never typed.
5. config.yaml: add timeout "4000" under http (Runtime Manager sets 6000 for this app).
6. MUnit: a test in ${SUITE(SHIPMENTS)} that mocks both requests (use with-attributes on doc:name), calls ${F.shipment} and checks payload.orderId and payload.status.`,
  checks: [
    chk('Global elements', 'global.xml reads config.yaml with a Configuration properties element', { in: 'global.xml', has: '<configuration-properties[^>]*file="config\\.yaml"' }),
    chk('Error handling', 'A global error handler global-errors answers 503 on HTTP:CONNECTIVITY and HTTP:TIMEOUT and logs an ERROR', { in: 'global.xml', has: '<error-handler name="global-errors">.*<on-error-continue[^>]*type="HTTP:CONNECTIVITY, ?HTTP:TIMEOUT".*<logger[^>]*level="ERROR".*value="503"' }),
    chk('Error handling', `${SHIPMENTS}-main uses the error handler global-errors`, { flow: `${SHIPMENTS}-main`, has: '<error-handler ref="global-errors"' }),
    chk('Flows', 'GET /shipments/{orderId} reads the order from ${orders-sys.url} with the client headers', { flow: F.shipment, has: '<http:request(?=[^>]*url="\\$\\{orders-sys\\.url\\}/orders/\\{orderId\\}").*client_id.*client\\.id.*client_secret.*client\\.secret' }),
    chk('Flows', 'Then asks ${carriers-sys.url}/tracking/{trackingId} inside a Try scope that answers TRACKING_UNAVAILABLE', { flow: F.shipment, has: '<try[^>]*>.*<http:request(?=[^>]*url="\\$\\{carriers-sys\\.url\\}/tracking/\\{trackingId\\}").*<on-error-continue.*TRACKING_UNAVAILABLE.*</try>' }),
    chk('Flows', 'The answer has orderId, trackingId, status and eta', { flow: F.shipment, has: '<ee:transform.*orderId.*trackingId.*status.*eta' }),
    chk('Flows', 'POST /shipment-events texts the customer through ${notifications-sys.url}/sms and answers 202', { flow: F.event, has: '<http:request(?=[^>]*url="\\$\\{notifications-sys\\.url\\}/sms").*value="202"' }),
    TIMEOUT_LINE,
    chk('MUnit', 'A MUnit test mocks both requests and checks the answer of the shipment flow', { in: 'src/test/munit', has: `mock-when.*mock-when.*<flow-ref name="${re(F.shipment)}".*assert-that.*IN_TRANSIT` }),
  ],
}

// ---------- warehouse-consumer ----------
const consumer = {
  app: CONSUMER,
  start: wrapMule(`<flow name="${FLOW}">
  <logger level="INFO" message="Order event"/>
</flow>`),
  startGlobal: wrapMule(''),
  main: wrapMule(`<flow name="${FLOW}">
  <anypoint-mq:subscriber config-ref="MQ_Config" destination="\${queue.name}"/>
  <logger level="INFO" message="#['Order event ' ++ payload.orderId ++ ', correlation ' ++ correlationId]"/>
  <set-variable variableName="orderId" value="#[payload.orderId]"/>
  <ee:transform doc:name="Pick file">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload.items map { orderId: vars.orderId, sku: $.sku, qty: $.qty }]]></ee:set-payload></ee:message>
  </ee:transform>
  <sftp:write config-ref="SFTP_Config" path="#[p('sftp.folder') ++ '/' ++ vars.orderId ++ '.csv']" mode="OVERWRITE"/>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Order ' ++ (vars.orderId default 'unknown') ++ ' not handed over: ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>`),
  global: wrapMule(`${PROPS}

<anypoint-mq:config name="MQ_Config">
  <anypoint-mq:connection clientId="\${mq.clientId}" clientSecret="\${secure::mq.clientSecret}" url="https://mq-us-east-1.anypoint.mulesoft.com/api/v1"/>
</anypoint-mq:config>

<sftp:config name="SFTP_Config">
  <sftp:connection host="\${sftp.host}" port="22" username="\${sftp.user}" password="\${secure::warehouse.sftp.password}"/>
</sftp:config>`),
  test: TEST(`  <munit:test name="order-event-writes-a-pick-file" description="One pick file is written for one order">
    <munit:behavior>
      <munit-tools:mock-when processor="sftp:write">
        <munit-tools:then-return>
          <munit-tools:payload value="#[{}]"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>
    </munit:behavior>
    <munit:execution>
      <munit:set-event>
        <munit:payload value="#[{ orderId: 'O-3001', items: [{ sku: 'H-100', qty: 2 }] }]"/>
      </munit:set-event>
      <flow-ref name="${FLOW}"/>
    </munit:execution>
    <munit:validation>
      <munit-tools:verify-call processor="sftp:write" times="1"/>
      <munit-tools:assert-that expression="#[vars.orderId]" is="#[MunitTools::equalTo('O-3001')]"/>
    </munit:validation>
  </munit:test>`),
  brief: `${CONSUMER} has no API. It takes the order events off a queue (order-events in Sandbox) and writes one pick file for each order to the warehouse SFTP server. If the warehouse is down, the messages wait on the queue and nothing is lost.

The project has one flow that only logs. Build:
1. global.xml: Configuration properties for config.yaml. An Anypoint MQ Config named MQ_Config with client ID \${mq.clientId} and client secret \${secure::mq.clientSecret}. An SFTP Config named SFTP_Config with host \${sftp.host}, port 22, user \${sftp.user} and password \${secure::warehouse.sftp.password}.
2. In ${FLOW}: first an Anypoint MQ Subscriber on \${queue.name} with MQ_Config. Keep a Logger with the order ID and the correlation ID. Set the variable orderId from payload.orderId.
3. A Transform Message to application/csv with the columns orderId, sku and qty, one row per item.
4. SFTP Write with SFTP_Config to the path p('sftp.folder') ++ '/' ++ vars.orderId ++ '.csv', mode OVERWRITE, so that a second delivery of the same message does not make a second file.
5. An error handler On Error Propagate (type ANY) with an ERROR Logger. Propagate leaves the message unacknowledged: MQ delivers it again and after the attempts moves it to the dead letter queue.
6. MUnit: a test in ${SUITE(CONSUMER)} that mocks sftp:write, sends one order event to ${FLOW} and verifies that the write is called once.`,
  checks: [
    chk('Global elements', 'global.xml reads config.yaml with a Configuration properties element', { in: 'global.xml', has: '<configuration-properties[^>]*file="config\\.yaml"' }),
    chk('Global elements', 'MQ_Config takes the client ID and the protected secret from properties', { in: 'global.xml', has: '<anypoint-mq:config name="MQ_Config">.*clientId="\\$\\{mq\\.clientId\\}"[^>]*clientSecret="\\$\\{secure::mq\\.clientSecret\\}"' }),
    chk('Global elements', 'SFTP_Config takes host, user and the protected password from properties', { in: 'global.xml', has: '<sftp:config name="SFTP_Config">\\s*<sftp:connection(?=[^>]*host="\\$\\{sftp\\.host\\}")(?=[^>]*username="\\$\\{sftp\\.user\\}")(?=[^>]*password="\\$\\{secure::warehouse\\.sftp\\.password\\}")' }),
    chk('Flows', `${FLOW} subscribes to \${queue.name}`, { flow: FLOW, has: '<anypoint-mq:subscriber(?=[^>]*config-ref="MQ_Config")(?=[^>]*destination="\\$\\{queue\\.name\\}")' }),
    chk('Flows', 'A Logger with the correlation ID and a Transform Message to CSV', { flow: FLOW, has: '<logger[^>]*correlationId.*output application/csv.*sku.*qty' }),
    chk('Flows', 'SFTP Write to sftp.folder with the order ID, mode OVERWRITE', { flow: FLOW, has: '<sftp:write(?=[^>]*config-ref="SFTP_Config")(?=[^>]*path="[^"]*sftp\\.folder[^"]*orderId)(?=[^>]*mode="OVERWRITE")' }),
    chk('Error handling', 'On Error Propagate logs an ERROR, so the message goes back to the queue', { flow: FLOW, has: '<on-error-propagate.*<logger[^>]*level="ERROR"' }),
    chk('MUnit', `A MUnit test mocks sftp:write and verifies it for ${FLOW}`, { in: 'src/test/munit', has: `mock-when processor="sftp:write".*<flow-ref name="${FLOW}".*verify-call processor="sftp:write"` }),
  ],
}

export const TASKS = { [WMS]: wms, [CARRIERS]: carriers, [SHIPMENTS]: shipments, [CONSUMER]: consumer }

const projectFor = (t) => {
  const def = estateDef(t.app)
  const raml = def ? ramlOf(def) : ''
  const files = { [MAIN(t.app)]: t.start, [GLOBAL]: t.startGlobal, [YAML]: YAML_START, ...(def && { [`src/main/resources/api/${t.app}.raml`]: raml }) }
  return { ...projectOf({ name: t.app, pkg: t.app === CONSUMER ? CONSUMER_PKG : t.app, files }), raml }
}
const taskFor = (t) =>
  taskOf({
    title: `Build ${t.app}`,
    brief: t.brief,
    checks: t.checks,
    fixedFiles: { [MAIN(t.app)]: t.main, [GLOBAL]: t.global, [YAML]: t.app === CONSUMER ? YAML_START : YAML_FIXED, [SUITE(t.app)]: t.test },
    doneText: 'The app is built. Run As, MUnit Test, then Project, Team, Commit and Push.',
    countText: 'lines done',
  })

// the projects in the order of the lab: Studio opens the first one whose task is still open
export const withProjects = (state) => [CONSUMER, SHIPMENTS, CARRIERS, WMS].reduce((s, name) => withProject(s, projectFor(TASKS[name]), taskFor(TASKS[name])), state)

const designOf = (files) => (path) => {
  const text = files[path]
  if (!/<(flow|sub-flow|error-handler)[\s>]/.test(text)) return { design: { flows: [] }, error: null }
  try {
    return { design: fromXml(text, { includeErrorHandlers: true }).design, error: null }
  } catch (e) {
    return { design: null, error: e.message }
  }
}
const ran = new WeakMap()
// the MUnit tests of a project: at least one, and each passes
export function munitPasses(project) {
  if (!project) return false
  const files = studioFiles(project)
  if (!ran.has(files)) {
    let ok = false
    try {
      const tests = runSuites(files, designOf(files)).flatMap((x) => x.tests)
      ok = tests.length > 0 && tests.every((t) => t.pass === true)
    } catch {
      ok = false
    }
    ran.set(files, ok)
  }
  return ran.get(files)
}
export const built = (name) => (s) => {
  const p = s.studio.find((x) => x.name === name)
  return Boolean(p?.taskDone && p.jar && munitPasses(p))
}
export const solveStudio = (s, name) => solveProject(s, name)
