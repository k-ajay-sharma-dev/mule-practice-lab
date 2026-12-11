// The code of the three Studio projects of the order path in go-live parts 9 to 11: notifications-sys-api (System),
// orders-prc-api (Process) and web-shop-exp-api (Experience). Each project is written for a stage, so a part starts with
// what the part before it left in Studio and the learner changes it for the day:
//   notifications-sys-api  0 typed values, 1 properties (part 17), 2 order named in the mail (part 18), 3 ready for Production (part 19)
//   orders-prc-api         0 typed values, 1 properties (part 17), 2 a failed order fails (part 18), 3 the mail is not critical (part 19)
//   web-shop-exp-api       0 default log4j2.xml, 1 Splunk in log4j2.xml (part 17), 2 one correlation ID (part 18), 3 pause switch (part 19)
// All values are practice values of the lab. The addresses, ids and secrets are the ones of the deploy sheet or look like them.
import { studioFiles } from '../../../studio/scaffold.js'

// a property placeholder, ${key}
export const ph = (key) => '$' + '{' + key + '}'

const NS = `xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:ee="http://www.mulesoft.org/schema/mule/ee/core"
      xmlns:http="http://www.mulesoft.org/schema/mule/http"
      xmlns:apikit="http://www.mulesoft.org/schema/mule/mule-apikit"
      xmlns:api-gateway="http://www.mulesoft.org/schema/mule/api-gateway"
      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation"`

// the main file of a project: the properties file, the listener, the router, API Autodiscovery and the flows
function mainFile(project, { extra = '', flows }) {
  const id = project.name
  return `<?xml version="1.0" encoding="UTF-8"?>
<mule ${NS}>

  <configuration-properties file="config.yaml"/>

  <http:listener-config name="httpListenerConfig">
    <http:listener-connection host="0.0.0.0" port="${ph('http.port')}"/>
  </http:listener-config>

  <apikit:config name="${id}-config" api="resource::com.brightmart:${id}:${project.version}:raml:zip:${id}.raml" outboundHeadersMapName="outboundHeaders" httpStatusVarName="httpStatus"/>

  <api-gateway:autodiscovery apiId="${ph('api.id')}" flowRef="${id}-main" doc:name="API Autodiscovery"/>
${extra}
  <flow name="${id}-main">
    <http:listener config-ref="httpListenerConfig" path="/api/*"/>
    <apikit:router config-ref="${id}-config"/>
  </flow>

${flows}

</mule>
`
}

const dw = (doc, script) => `    <ee:transform doc:name="${doc}">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${script}]]></ee:set-payload></ee:message>
    </ee:transform>`

// ---------- notifications-sys-api ----------

const MAIL_TYPED = 'https://mail-test.brightmart.lab'
const MAIL_TOKEN_TYPED = 'notify-sbx-2026'

function notificationsFlows(stage) {
  const url = (path) => (stage < 1 ? `${MAIL_TYPED}${path}` : `${ph('mail.gateway.url')}${path}`)
  const auth = stage < 1 ? `#[{ 'Authorization': 'Bearer ${MAIL_TOKEN_TYPED}' }]` : `#[{ 'Authorization': 'Bearer ' ++ p('mail.gateway.token') }]`
  const call = (path, indent = '    ') => `${indent}<http:request method="POST" url="${url(path)}">
${indent}  <http:headers>${auth}</http:headers>
${indent}</http:request>`
  const send = stage >= 3 ? `    <until-successful maxRetries="3" millisBetweenRetries="2000">\n${call('/v1/send', '      ')}\n    </until-successful>` : call('/v1/send')
  const mailLog = stage < 2 ? `#['Send mail to ' ++ payload.to]` : `#['Send mail for order ' ++ (payload.orderId default 'n/a')]`
  const subject = stage < 2 ? `'Your Brightmart order is confirmed'` : `'Your Brightmart order ' ++ (payload.orderId default '') ++ ' is confirmed'`
  return `  <flow name="post:\\emails:notifications-sys-api-config">
    <logger level="INFO" message="${mailLog}"/>
${dw('Mail for the gateway', `{ to: payload.to, subject: ${subject}, body: payload.body }`)}
${send}
    <set-variable variableName="httpStatus" value="202"/>
${dw('Queued', `{ messageId: 'M-4411', status: 'QUEUED' }`)}
  </flow>

  <flow name="post:\\sms:notifications-sys-api-config">
    <logger level="INFO" message="Send SMS"/>
${call('/v1/sms')}
    <set-variable variableName="httpStatus" value="202"/>
${dw('Queued', `{ messageId: 'M-4412', status: 'QUEUED' }`)}
  </flow>`
}

const PRODUCTION_HANDLER = `
  <error-handler name="Production_Error_Handler">
    <on-error-propagate type="MULE:RETRY_EXHAUSTED, HTTP:CONNECTIVITY, HTTP:TIMEOUT">
      <logger level="ERROR" message="#['Mail gateway failed: ' ++ (error.description default '') ++ ', correlation ' ++ correlationId]"/>
      <set-variable variableName="httpStatus" value="503"/>
${dw('The gateway does not answer', `{ message: 'The mail gateway does not answer', correlationId: correlationId }`)}
    </on-error-propagate>
  </error-handler>

  <configuration defaultErrorHandler-ref="Production_Error_Handler"/>
`

// ---------- orders-prc-api ----------

const ORDERS_TYPED = (name) => `https://${name}-lab1a2.internal-sbx.usa-e2.cloudhub.example/api`

function ordersFlows(stage) {
  const url = (name, key, path) => (stage < 1 ? `${ORDERS_TYPED(name)}${path}` : `${ph(key)}${path}`)
  const timeout = stage < 1 ? '6000' : ph('http.timeout')
  const headers = stage < 1 ? `#[{ 'client_id': 'process-lab-id', 'client_secret': 'process-lab-secret' }]` : `#[{ 'client_id': p('client.id'), 'client_secret': p('client.secret') }]`
  const customer = `    <http:request method="GET" url="${url('customers-sys-api', 'customers-sys.url', '/customers/{customerId}')}" responseTimeout="${timeout}">
      <http:headers>${headers}</http:headers>
      <http:uri-params>#[{ customerId: vars.order.customerId }]</http:uri-params>
    </http:request>`
  const reserve = `    <http:request method="POST" url="${url('inventory-sys-api', 'inventory-sys.url', '/reservations')}" responseTimeout="${timeout}">
      <http:body>#[output application/json --- { orderId: vars.order.orderId, lines: vars.order.lines }]</http:body>
      <http:headers>${headers}</http:headers>
    </http:request>`
  const mail = `    <http:request method="POST" url="${url('notifications-sys-api', 'notifications-sys.url', '/emails')}" responseTimeout="${timeout}">
      <http:body>#[output application/json --- { to: vars.order.customerMail, orderId: vars.order.orderId, body: 'Thank you for your order' }]</http:body>
      <http:headers>${headers}</http:headers>
    </http:request>`
  const handler =
    stage < 2
      ? `    <error-handler>
      <on-error-continue type="ANY">
        <logger level="ERROR" message="#['Order step failed: ' ++ (error.description default '')]"/>
        <set-variable variableName="httpStatus" value="201"/>
${dw('Confirmed anyway', `{ orderId: vars.order.orderId, status: 'CONFIRMED' }`)}
      </on-error-continue>
    </error-handler>`
      : `    <error-handler>
      <on-error-propagate type="HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:SERVICE_UNAVAILABLE">
        <logger level="ERROR" message="#['Order ' ++ (vars.order.orderId default 'n/a') ++ ' failed: ' ++ (error.description default '') ++ ', correlation ' ++ correlationId]"/>
        <set-variable variableName="httpStatus" value="502"/>
${dw('The order failed', `{ message: 'The order could not be placed', correlationId: correlationId }`)}
      </on-error-propagate>
    </error-handler>`
  // the first version sends the mail before the stock is reserved
  // part 19: the mail is a side effect, so a gateway that is down must not fail an order whose stock is reserved
  const safeMail = `    <try doc:name="Mail, not critical">
${mail.replace(/^/gm, '  ')}
      <error-handler>
        <on-error-continue type="HTTP:SERVICE_UNAVAILABLE, HTTP:CONNECTIVITY, HTTP:TIMEOUT">
          <logger level="WARN" message="#['Order ' ++ (vars.order.orderId default 'n/a') ++ ' confirmed, mail not sent: ' ++ (error.description default '') ++ ', correlation ' ++ correlationId]"/>
        </on-error-continue>
      </error-handler>
    </try>`
  const steps = stage < 2 ? [customer, mail, reserve] : [customer, reserve, stage >= 3 ? safeMail : mail]
  return `  <flow name="post:\\orders:orders-prc-api-config">
    <logger level="INFO" message="#['Order ' ++ (payload.orderId default 'n/a') ++ ' received']"/>
    <set-variable variableName="order" value="#[payload]"/>
${steps.join('\n')}
    <set-variable variableName="httpStatus" value="201"/>
${dw('Confirmed', `{ orderId: vars.order.orderId, status: 'CONFIRMED' }`)}
${handler}
  </flow>

  <flow name="get:\\orders\\(orderId):orders-prc-api-config">
    <logger level="INFO" message="Read one order"/>
    <http:request method="GET" url="${url('orders-sys-api', 'orders-sys.url', '/orders/{orderId}')}" responseTimeout="${timeout}">
      <http:headers>${headers}</http:headers>
      <http:uri-params>#[{ orderId: attributes.uriParams.orderId }]</http:uri-params>
    </http:request>
  </flow>`
}

// ---------- web-shop-exp-api ----------

const WEB_HEADERS = (stage) => (stage < 2 ? `#[{ 'client_id': p('client.id'), 'client_secret': p('client.secret'), 'X-Correlation-ID': uuid() }]` : `#[{ 'client_id': p('client.id'), 'client_secret': p('client.secret') }]`)

function webFlows(stage) {
  const plain = `#[{ 'client_id': p('client.id'), 'client_secret': p('client.secret') }]`
  const order = `    <http:request method="POST" url="${ph('orders-prc.url')}/orders" responseTimeout="${ph('http.timeout')}">
      <http:headers>${WEB_HEADERS(stage)}</http:headers>
    </http:request>`
  const checkout =
    stage >= 3
      ? `    <choice>
      <when expression="#[p('checkout.enabled') == 'true']">
${order.replace(/^/gm, '  ')}
        <set-variable variableName="httpStatus" value="201"/>
      </when>
      <otherwise>
        <set-variable variableName="httpStatus" value="503"/>
${dw('Checkout is paused', `{ message: 'Checkout is paused', orderId: vars.orderId }`).replace(/^/gm, '  ')}
      </otherwise>
    </choice>`
      : `${order}
    <set-variable variableName="httpStatus" value="201"/>`
  const logCheckout = stage < 2 ? `    <logger level="INFO" message="Checkout"/>` : `    <logger level="INFO" message="#['POST /checkout received, order ' ++ (payload.orderId default 'n/a')]"/>`
  return `  <flow name="get:\\products\\(sku):web-shop-exp-api-config">
    <logger level="INFO" message="Read one product"/>
    <http:request method="GET" url="${ph('catalog-prc.url')}/products/{sku}" responseTimeout="${ph('http.timeout')}">
      <http:headers>${plain}</http:headers>
      <http:uri-params>#[{ sku: attributes.uriParams.sku }]</http:uri-params>
    </http:request>
  </flow>

  <flow name="post:\\checkout:web-shop-exp-api-config">
${logCheckout}
    <set-variable variableName="orderId" value="#[payload.orderId]"/>
${checkout}
  </flow>

  <flow name="get:\\orders\\(orderId)\\tracking:web-shop-exp-api-config">
    <logger level="INFO" message="Read the tracking of one order"/>
    <http:request method="GET" url="${ph('shipments-prc.url')}/shipments/{orderId}" responseTimeout="${ph('http.timeout')}">
      <http:headers>${plain}</http:headers>
      <http:uri-params>#[{ orderId: attributes.uriParams.orderId }]</http:uri-params>
    </http:request>
  </flow>`
}

const SYS = (key) => '$' + '{sys:' + key + '}'
const PATTERN = '%-5p %d [%t] [processor: %X{processorPath}; event: %X{correlationId}] %c: %m%n'

export function log4j2(name, stage) {
  const file = `    <RollingFile name="file" fileName="${SYS('mule.home')}${SYS('file.separator')}logs${SYS('file.separator')}${name}.log" filePattern="${SYS('mule.home')}${SYS('file.separator')}logs${SYS('file.separator')}${name}-%i.log">
      <PatternLayout pattern="${PATTERN}"/>
      <SizeBasedTriggeringPolicy size="10 MB"/>
      <DefaultRolloverStrategy max="10"/>
    </RollingFile>`
  if (stage < 1) {
    return `<?xml version="1.0" encoding="utf-8"?>
<Configuration>
  <Appenders>
${file}
  </Appenders>
  <Loggers>
    <AsyncLogger name="org.mule.runtime.core.internal.processor.LoggerMessageProcessor" level="INFO"/>
    <AsyncRoot level="INFO">
      <AppenderRef ref="file"/>
    </AsyncRoot>
  </Loggers>
</Configuration>
`
  }
  return `<?xml version="1.0" encoding="utf-8"?>
<Configuration>
  <Appenders>
    <Http name="SPLUNK" url="https://splunk.brightmart.lab:8088/services/collector/raw?index=mule&amp;sourcetype=mule:app">
      <Property name="Authorization" value="Splunk ${SYS('splunk.hec.token')}"/>
      <JsonLayout compact="true" eventEol="true"/>
    </Http>
    <Async name="SPLUNK_ASYNC" bufferSize="512">
      <AppenderRef ref="SPLUNK"/>
    </Async>
    <Log4J2CloudhubLogAppender name="CLOUDHUB" addressByName="true" appendRetryIntervalMs="${SYS('logging.appendRetryInterval')}" appendMaxAttempts="${SYS('logging.appendMaxAttempts')}" batchSendIntervalMs="${SYS('logging.batchSendInterval')}" batchMaxRecords="${SYS('logging.batchMaxRecords')}" memBufferMaxSize="${SYS('logging.memBufferMaxSize')}">
      <PatternLayout pattern="${PATTERN}"/>
    </Log4J2CloudhubLogAppender>
  </Appenders>
  <Loggers>
    <AsyncLogger name="org.mule.runtime.core.internal.processor.LoggerMessageProcessor" level="INFO"/>
    <AsyncRoot level="INFO">
      <AppenderRef ref="SPLUNK_ASYNC"/>
      <AppenderRef ref="CLOUDHUB"/>
    </AsyncRoot>
  </Loggers>
</Configuration>
`
}

// config.yaml: only local defaults. The addresses, ids and secrets of an environment come from Runtime Manager.
const configYaml = (stage) => `http:\n  port: "8081"\napi:\n  id: "0"\n${stage >= 3 ? 'checkout:\n  enabled: "true"\n' : ''}`

// -> { path: text }: the files that a stage of a project changes or adds, on top of what Studio makes from the specification
const CODE = {
  'notifications-sys-api': (project, stage) => ({
    [`src/main/mule/${project.name}.xml`]: mainFile(project, { extra: stage >= 3 ? PRODUCTION_HANDLER : '', flows: notificationsFlows(stage) }),
    'src/main/resources/config.yaml': configYaml(stage),
  }),
  'orders-prc-api': (project, stage) => ({
    [`src/main/mule/${project.name}.xml`]: mainFile(project, { flows: ordersFlows(stage) }),
    'src/main/resources/config.yaml': configYaml(stage),
  }),
  'web-shop-exp-api': (project, stage, logStage = stage) => ({
    [`src/main/mule/${project.name}.xml`]: mainFile(project, { flows: webFlows(stage) }),
    'src/main/resources/config.yaml': configYaml(stage),
    'src/main/resources/log4j2.xml': log4j2(project.name, logStage),
  }),
}

// the project as a stage leaves it. Stages of web-shop-exp-api: its log4j2.xml follows the stage of part 17, and the code follows the part
export const filesOf = (project, stage) => ({ ...studioFiles(project), ...CODE[project.name](project, stage) })
