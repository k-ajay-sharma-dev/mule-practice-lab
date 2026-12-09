// Studio for go-live part 12: the web shop goes live. Each project of the order path gets the change the day asks for:
// web-shop-exp-api its Production properties and the Splunk appender, orders-prc-api errors that the alert of ops can count,
// notifications-sys-api a hotfix so that no customer address reaches the logs that now go to Splunk.
import { chk } from '../../studio-project/kit.js'
import { apiFlow, apiHead, studioPart } from './gl-task-kit.js'

const G = 'Studio, go-live part 12'
const SBX_URL = (name) => `https://${name}-lab1a2.internal-sbx.usa-e2.cloudhub.example/api`
const PRD_URL = (name) => `https://${name}-lab1a2.internal-prd.usa-e2.cloudhub.example/api`

// ---------- web-shop-exp-api: Production properties and the Splunk appender ----------

const WEB = 'web-shop-exp-api'
const CALLS = [
  ['Catalog_Process_Config', 'catalog-prc-api', 'catalog-prc.url'],
  ['Orders_Process_Config', 'orders-prc-api', 'orders-prc.url'],
  ['Shipments_Process_Config', 'shipments-prc-api', 'shipments-prc.url'],
]
const webMain = (p, fixed) => {
  const wait = fixed ? '${http.timeout}' : '30000'
  const cfgs = CALLS.map(([name, api, key]) => `  <http:request-config name="${name}">\n    <http:request-connection url="${fixed ? `\${${key}}` : SBX_URL(api)}"/>\n  </http:request-config>`).join('\n\n')
  return `  <configuration-properties file="config.yaml"/>
  <configuration-properties file="${fixed ? 'config-${mule.env}.yaml' : 'config-sbx.yaml'}"/>

${apiHead(p)}

${cfgs}

  <flow name="${apiFlow(p, 'get', '/products/{sku}')}">
    <http:request config-ref="Catalog_Process_Config" method="GET" path="#['/products/' ++ attributes.uriParams.sku]" responseTimeout="${wait}"/>
  </flow>

  <flow name="${apiFlow(p, 'post', '/checkout')}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Checkout']"/>
    <http:request config-ref="Orders_Process_Config" method="POST" path="/orders" responseTimeout="${wait}"/>
  </flow>

  <flow name="${apiFlow(p, 'get', '/orders/{orderId}/tracking')}">
    <http:request config-ref="Shipments_Process_Config" method="GET" path="#['/shipments/' ++ attributes.uriParams.orderId]" responseTimeout="${wait}"/>
  </flow>`
}
const envYaml = (url) => `http:\n  timeout: "8000"\n${CALLS.map(([, api, key]) => `${key.split('.')[0]}:\n  url: ${url(api)}`).join('\n')}\n`
const CLOUDHUB = `    <Log4J2CloudhubLogAppender name="CLOUDHUB" addressByName="true" appendRetryIntervalMs="\${sys:logging.appendRetryInterval}" appendMaxAttempts="\${sys:logging.appendMaxAttempts}" batchSendIntervalMs="\${sys:logging.batchSendInterval}" batchMaxRecords="\${sys:logging.batchMaxRecords}" memBufferMaxSize="\${sys:logging.memBufferMaxSize}">
      <PatternLayout pattern="%-5p %d [%t] [event: %X{correlationId}] %c: %m%n"/>
    </Log4J2CloudhubLogAppender>`
const LOG_START = `<?xml version="1.0" encoding="utf-8"?>
<Configuration status="WARN" packages="com.mulesoft.ch.logging.appender">
  <Appenders>
${CLOUDHUB}
  </Appenders>
  <Loggers>
    <AsyncRoot level="INFO">
      <AppenderRef ref="CLOUDHUB"/>
    </AsyncRoot>
  </Loggers>
</Configuration>
`
const LOG_FIXED = `<?xml version="1.0" encoding="utf-8"?>
<Configuration status="WARN" packages="com.mulesoft.ch.logging.appender">
  <Appenders>
    <Http name="Splunk" url="https://splunk.brightmart.lab:8088/services/collector/raw?index=mule&amp;sourcetype=mule:app" connectTimeoutMillis="2000">
      <Property name="Authorization" value="Splunk \${sys:splunk.hec.token}"/>
      <JsonLayout compact="true" eventEol="true" properties="true"/>
    </Http>
    <Async name="AsyncSplunk" bufferSize="1024" blocking="false">
      <AppenderRef ref="Splunk"/>
    </Async>
${CLOUDHUB}
  </Appenders>
  <Loggers>
    <AsyncRoot level="INFO">
      <AppenderRef ref="CLOUDHUB"/>
      <AppenderRef ref="AsyncSplunk"/>
    </AsyncRoot>
  </Loggers>
</Configuration>
`
const LOG = 'src/main/resources/log4j2.xml'
const PRD_YAML = 'src/main/resources/config-prd.yaml'

const web = {
  app: WEB,
  after: 'Alert ops in Production before customers arrive',
  title: 'web-shop-exp-api in Studio: the Production properties and Splunk',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: the web shop reads its addresses from the file of its environment and writes its log to Splunk.',
  brief: `web-shop-exp-api goes to Production today with the same jar as in Sandbox. The project still has Sandbox written into it, and its log goes only to CloudHub.

Change the project so that one jar runs in both environments, and add the log appender for Splunk.

How to work: the three HTTP Request configurations are in Global Elements of ${WEB}.xml (select one, Edit, Connection). The properties file is selected in the Configuration properties global element. The three YAML files and log4j2.xml are text files in src/main/resources: open them from the Package Explorer and edit them.

When the lines are ticked, commit the project (Project, Team, Commit and Push). The pipeline builds the jar that Runtime Manager deploys in the step after this one. The Splunk token itself is not in the project: Runtime Manager holds it as the protected property splunk.hec.token.`,
  main: (p) => webMain(p, false),
  fixedMain: (p) => webMain(p, true),
  files: {
    'src/main/resources/config.yaml': 'http:\n  port: "8081"\n',
    'src/main/resources/config-sbx.yaml': envYaml(SBX_URL),
    [PRD_YAML]: envYaml(SBX_URL),
    [LOG]: LOG_START,
  },
  fixedFiles: { [PRD_YAML]: envYaml(PRD_URL), [LOG]: LOG_FIXED },
  checks: [
    chk('One jar for both environments', 'The project reads config-${mule.env}.yaml, not the file of one environment', { has: '<configuration-properties[^>]*file="config-\\$\\{mule\\.env\\}\\.yaml"' }),
    ...CALLS.map(([name, , key]) => chk('One jar for both environments', `${name} takes its address from the property ${key}`, { has: `<http:request-config[^>]*name="${name}"(?:(?!</http:request-config>).)*<http:request-connection[^>]*url="\\$\\{${key.replace('.', '\\.')}\\}"` })),
    chk('One jar for both environments', 'No Sandbox address is left in a flow or a configuration', { not: 'internal-sbx' }),
    chk('One jar for both environments', 'Every call waits for the property http.timeout', { has: 'responseTimeout="\\$\\{http\\.timeout\\}"', not: 'responseTimeout="30000"' }),
    ...CALLS.map(([, api]) => chk('The file of Production', `config-prd.yaml has the Production address of ${api}`, { in: 'config-prd.yaml', has: `${api}-lab1a2\\.internal-prd` })),
    chk('The file of Production', 'config-prd.yaml has no Sandbox address left', { in: 'config-prd.yaml', not: 'internal-sbx' }),
    chk('Log forwarding to Splunk', 'An Http appender sends the log to the collector of Splunk, index mule', { in: 'log4j2.xml', has: '<Http[^>]*url="https://splunk\\.brightmart\\.lab:8088/services/collector/raw\\?index=mule' }),
    chk('Log forwarding to Splunk', 'The token is the system property splunk.hec.token and never a typed value', { in: 'log4j2.xml', has: 'value="Splunk \\$\\{sys:splunk\\.hec\\.token\\}"', not: 'value="Splunk [0-9a-f]{8}-' }),
    chk('Log forwarding to Splunk', 'The Http appender is wrapped in an Async appender', { in: 'log4j2.xml', has: '<Async [^>]*>(?:(?!</Async>).)*<AppenderRef ref="Splunk"/>' }),
    chk('Log forwarding to Splunk', 'The root logger writes to the Async appender', { in: 'log4j2.xml', has: '<AsyncRoot[^>]*>(?:(?!</AsyncRoot>).)*<AppenderRef ref="AsyncSplunk"/>' }),
    chk('Log forwarding to Splunk', 'The root logger keeps writing to CLOUDHUB', { in: 'log4j2.xml', has: '<AsyncRoot[^>]*>(?:(?!</AsyncRoot>).)*<AppenderRef ref="CLOUDHUB"/>' }),
  ],
}

// ---------- orders-prc-api: errors that the alert can count ----------

const ORD = 'orders-prc-api'
const ordersMain = (p, fixed) => {
  const f = apiFlow(p, 'post', '/orders')
  const handler = fixed
    ? `    <error-handler>
      <on-error-propagate type="HTTP:TIMEOUT, HTTP:CONNECTIVITY">
        <logger level="ERROR" message="#['[' ++ correlationId ++ '] A system did not answer: ' ++ error.description]"/>
        <set-variable variableName="httpStatus" value="503"/>
        <ee:transform doc:name="Unavailable answer">
          <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ message: "A system did not answer" }]]></ee:set-payload></ee:message>
        </ee:transform>
      </on-error-propagate>
      <on-error-propagate type="ANY">
        <logger level="ERROR" message="#['[' ++ correlationId ++ '] ' ++ error.description]"/>
        <set-variable variableName="httpStatus" value="500"/>
        <ee:transform doc:name="Error answer">
          <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ message: "The order could not be placed" }]]></ee:set-payload></ee:message>
        </ee:transform>
      </on-error-propagate>
    </error-handler>`
    : `    <error-handler>
      <on-error-continue type="ANY">
        <logger level="WARN" message="An error was ignored"/>
        <ee:transform doc:name="Confirmed answer">
          <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ status: "CONFIRMED" }]]></ee:set-payload></ee:message>
        </ee:transform>
      </on-error-continue>
    </error-handler>`
  return `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

  <http:request-config name="Payments_Config">
    <http:request-connection url="\${payments.url}"/>
  </http:request-config>

  <http:request-config name="Orders_System_Config">
    <http:request-connection url="\${orders.url}"/>
  </http:request-config>

  <flow name="${f}">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] Order received']"/>
    <http:request config-ref="Payments_Config" method="POST" path="/payments" responseTimeout="\${http.timeout}"/>
    <http:request config-ref="Orders_System_Config" method="POST" path="/orders" responseTimeout="\${http.timeout}"/>
${handler}
  </flow>

  <flow name="${apiFlow(p, 'get', '/orders/{orderId}')}">
    <http:request config-ref="Orders_System_Config" method="GET" path="#['/orders/' ++ attributes.uriParams.orderId]" responseTimeout="\${http.timeout}"/>
  </flow>`
}
const F_ORDERS = apiFlow({ name: ORD }, 'post', '/orders')
const orders = {
  app: ORD,
  after: 'The Gold contract of the web shop',
  title: 'orders-prc-api in Studio: errors the alert can count',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: a failed order must reach the caller as an error, so that the alert of ops has something to count.',
  brief: `orders-prc-api creates the order: it takes the payment and books the order in the Orders System API. Ops gets an alert in Production when the Message Error Count of the application is above 0.

In the project the flow for POST /orders catches every error and answers CONFIRMED. A failed payment would look like a success to the customer, and the alert of ops would never fire. Change the error handling of that flow so that a failure is reported.

How to work: open ${ORD}.xml, select the flow ${F_ORDERS}, and change its error handler in the canvas: select the error handler scope, change the type of each handler and its components in the Properties view. Keep the logging of the correlation id. The status goes in the variable httpStatus: the listener of the main flow answers with it.

Commit the project when every line is ticked (Project, Team, Commit and Push).`,
  main: (p) => ordersMain(p, false),
  fixedMain: (p) => ordersMain(p, true),
  files: { 'src/main/resources/config.yaml': 'http:\n  port: "8081"\n  timeout: "6000"\npayments:\n  url: ' + SBX_URL('payments-sys-api') + '\norders:\n  url: ' + SBX_URL('orders-sys-api') + '\n' },
  checks: [
    chk('The failure is reported', 'The flow does not catch every error and carry on (no On Error Continue)', { flow: F_ORDERS, not: '<on-error-continue' }),
    chk('The failure is reported', 'A timeout or a connection failure of a system is an On Error Propagate', { flow: F_ORDERS, has: '<on-error-propagate[^>]*type="[^"]*HTTP:TIMEOUT' }),
    chk('The failure is reported', 'That handler sets the status 503', { flow: F_ORDERS, has: '<on-error-propagate[^>]*HTTP:(?:TIMEOUT|CONNECTIVITY).*?value="503"' }),
    chk('The failure is reported', 'Any other error is an On Error Propagate with the status 500', { flow: F_ORDERS, has: '<on-error-propagate[^>]*type="ANY".*?value="500"' }),
    chk('The failure is reported', 'The handlers log the error with the correlation id', { flow: F_ORDERS, has: '<logger[^>]*level="ERROR"[^>]*correlationId' }),
    chk('Keep what works', 'The order is not confirmed by a fixed answer', { flow: F_ORDERS, not: 'status: "CONFIRMED"' }),
    chk('Keep what works', 'The main flow answers with the variable httpStatus', { has: '<http:error-response[^>]*statusCode="#\\[vars\\.httpStatus' }),
    chk('Keep what works', 'The payment and the order still wait for the property http.timeout', { flow: F_ORDERS, has: 'responseTimeout="\\$\\{http\\.timeout\\}"' }),
  ],
}

// ---------- notifications-sys-api: no customer address in the logs ----------

const NOT = 'notifications-sys-api'
const F_MAIL = apiFlow({ name: NOT }, 'post', '/emails')
const F_SMS = apiFlow({ name: NOT }, 'post', '/sms')
const notifyMain = (p, fixed) => `  <configuration-properties file="config.yaml"/>

${apiHead(p)}

  <http:request-config name="Mail_Gateway_Config">
    <http:request-connection url="\${mail.gateway.url}"/>
  </http:request-config>

  <flow name="${F_MAIL}">
    <logger level="INFO" message="${fixed ? "#['[' ++ correlationId ++ '] Mail request, subject: ' ++ payload.subject]" : "#['Mail for ' ++ payload.to ++ ': ' ++ payload.subject]"}"/>
    <http:request config-ref="Mail_Gateway_Config" method="POST" path="/send" responseTimeout="\${http.timeout}">
      <http:headers>#[{ 'Authorization': 'Bearer ' ++ p('mail.gateway.token') }]</http:headers>
    </http:request>
    <set-variable variableName="httpStatus" value="202"/>
  </flow>

  <flow name="${F_SMS}">
    <logger level="INFO" message="${fixed ? "#['[' ++ correlationId ++ '] Text message request']" : "#['Text to ' ++ payload.to]"}"/>
    <http:request config-ref="Mail_Gateway_Config" method="POST" path="/sms" responseTimeout="\${http.timeout}">
      <http:headers>#[{ 'Authorization': 'Bearer ' ++ p('mail.gateway.token') }]</http:headers>
    </http:request>
    <set-variable variableName="httpStatus" value="202"/>
  </flow>`
const NOT_YAML = (token) => `http:\n  port: "8081"\n  timeout: "4000"\nmail:\n  gateway:\n    url: https://mail.brightmart.lab${token ? '\n    token: mail-prd-2026' : ''}\n`
const notifications = {
  app: NOT,
  after: 'Forward the logs of Production to Splunk',
  title: 'notifications-sys-api in Studio: a hotfix for the logs',
  how: 'Open Anypoint Studio from the console menu and do the task in its Task tab: the logs of this API now go to Splunk, so they must not carry customer data.',
  brief: `From today the log of notifications-sys-api is forwarded to Splunk, where many people can search it. Reading the log of the first Production test, the team found two problems in the project that must not go live:

The log lines of the mail flow and of the text message flow print the address or the phone number of the customer. A log line may carry the correlation id and the subject, but no personal data.

The token of the mail gateway is typed in config.yaml, and so it travels with the jar and the repository. It must come only from the protected property mail.gateway.token of Runtime Manager: the flows already read it with p('mail.gateway.token'). Take it out of the file.

How to work: open ${NOT}.xml, change the Logger components of the two flows in the Properties view (the Message field), and open config.yaml from the Package Explorer for the token. Commit the project when every line is ticked (Project, Team, Commit and Push).`,
  main: (p) => notifyMain(p, false),
  fixedMain: (p) => notifyMain(p, true),
  files: { 'src/main/resources/config.yaml': NOT_YAML(true) },
  fixedFiles: { 'src/main/resources/config.yaml': NOT_YAML(false) },
  checks: [
    chk('No customer data in the log', 'The mail flow does not log payload.to', { flow: F_MAIL, not: '<logger[^>]*payload\\.to' }),
    chk('No customer data in the log', 'The text message flow does not log payload.to', { flow: F_SMS, not: '<logger[^>]*payload\\.to' }),
    chk('No customer data in the log', 'The mail flow logs the correlation id', { flow: F_MAIL, has: '<logger[^>]*correlationId' }),
    chk('No customer data in the log', 'The text message flow logs the correlation id', { flow: F_SMS, has: '<logger[^>]*correlationId' }),
    chk('The token stays out of the project', 'config.yaml has no token', { in: 'config.yaml', not: 'token\\s*:' }),
    chk('The token stays out of the project', 'No flow has a typed token or key', { not: '-(?:prd|sbx)-2026' }),
    chk('Keep what works', 'The flows read the token from the property mail.gateway.token', { flow: F_MAIL, has: "p\\('mail\\.gateway\\.token'\\)" }),
    chk('Keep what works', 'The gateway address is still the property mail.gateway.url', { has: '<http:request-connection[^>]*url="\\$\\{mail\\.gateway\\.url\\}"' }),
    chk('Keep what works', 'Both flows still answer 202', { flow: F_SMS, has: 'variableName="httpStatus" value="202"' }),
  ],
}

export default studioPart([web, orders, notifications].map((t) => ({ ...t, group: G })))
