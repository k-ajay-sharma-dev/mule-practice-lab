// Studio for go-live part 24 (day 3: the last integrations in Production and the sign-off): see index.js for the shape.
// Identities stay per environment, and the last review looks at what the Production app writes to its logs. Three projects:
//   web-shop-exp-api       the API ID of API Autodiscovery and the client identity of its call, as properties
//   notifications-sys-api  log4j2.xml for Production: Splunk with a token from the platform, INFO, and the CloudHub appender
//   servicenow-incidents-sys-api  built from its start, before the console step that deploys it to Production
import { chk, G_FIX, G_KEEP, GLOBAL, LOG4J, mainFile, mainOf, studioStep, studioTasks, YAML } from './p1516-kit.js'
import { globalFixed, sendFlow, yamlFixed, yamlStart } from './p1516-files.js'
import { solveProject, studioDone, withProject, withoutJar } from '../../studio-kit-lifecycle.js'
import { SN_STUDIO_STEP } from '../../late-steps.js'
import { SN_APP, snProject, snTask } from './sn-incidents.js'

// ---------- web-shop-exp-api ----------
const CHECKOUT = 'post:\\checkout:web-shop-exp-api-config'
const checkoutFlow = (typed) => `  <flow name="${CHECKOUT}">
    <logger level="INFO" message="Checkout of the web shop" doc:name="Checkout"/>
    <http:request method="POST" url="\${orders-prc.url}/orders" responseTimeout="\${http.timeout}" doc:name="Place the order">
      <http:headers>#[{ 'client_id': ${typed ? "'382b81a9c0d4'" : "p('client.id')"}, 'client_secret': ${typed ? "'lab-sbx-secret-5521'" : "p('client.secret')"} }]</http:headers>
    </http:request>
    <ee:transform doc:name="The order of the contract">
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ orderId: payload.orderId, status: payload.status }]]></ee:set-payload>
      </ee:message>
    </ee:transform>
    <error-handler>
      <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
        <logger level="ERROR" message="#[error.description]" doc:name="Order service down"/>
        <set-variable variableName="httpStatus" value="502" doc:name="Status 502"/>
        <ee:transform doc:name="The message">
          <ee:message>
            <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ message: "The order service does not answer" }]]></ee:set-payload>
          </ee:message>
        </ee:transform>
      </on-error-continue>
    </error-handler>
  </flow>`
const shopYamlFixed = `${yamlStart}client:\n  id: "382b81a9c0d4"\n`

const shopTask = {
  name: 'web-shop-exp-api',
  title: 'One jar, the identity of each environment',
  doneText: 'The project holds no identity of an environment. The task is done.',
  brief: `web-shop-exp-api runs in Sandbox and in Production from the same jar. In each environment it is its own API instance, with its own API ID, and the web shop gets its own client ID and secret for the calls of the app. Sandbox has the API ID 19415070 and Production has 19423564.

In the project the API ID of Sandbox is typed into API Autodiscovery, and the client ID and the client secret of the Sandbox are typed into the headers of the checkout call. In Production the app would look for an API instance that is not its own and would call the Process API with the Sandbox identity.

API Autodiscovery reads the API ID from the property api.id, and the call reads the client ID from the property client.id and the client secret from the property client.secret (a protected property of the app). config.yaml holds the client ID of Sandbox for a run on your computer, and no secret. The call, its timeout and the answer for a Process API that does not respond stay as they are.

Open the API Autodiscovery in the Global Elements of web-shop-exp-api.xml, and the HTTP Request of the flow post:\\checkout. Open config.yaml from the Package Explorer.`,
  files: (p) => ({
    [mainOf(p.name)]: mainFile(p, { namespaces: ['api-gateway'], apiId: '19415070', flows: { [CHECKOUT]: checkoutFlow(true) } }),
    [GLOBAL]: '<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core"\n      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation">\n\n<configuration-properties file="config.yaml"/>\n\n</mule>\n',
    [YAML]: yamlStart,
  }),
  fixed: (p) => ({ [mainOf(p.name)]: mainFile(p, { namespaces: ['api-gateway'], flows: { [CHECKOUT]: checkoutFlow(false) } }), [YAML]: shopYamlFixed }),
  checks: [
    chk(G_FIX, 'API Autodiscovery reads the API ID from the property api.id', { has: '<api-gateway:autodiscovery[^>]*apiId="\\$\\{api\\.id\\}"', not: '<api-gateway:autodiscovery[^>]*apiId="[0-9]' }),
    chk(G_FIX, 'The checkout call reads the client ID from the property client.id', { flow: CHECKOUT, has: "'client_id': p\\(['\"]client\\.id['\"]\\)" }),
    chk(G_FIX, 'The checkout call reads the client secret from the property client.secret, and none is typed', { flow: CHECKOUT, has: "'client_secret': p\\(['\"]client\\.secret['\"]\\)", not: "'client_secret': ['\"][^'\"]" }),
    chk(G_FIX, 'config.yaml has the client ID of Sandbox under client', { in: 'config.yaml', has: 'client: id: "?[0-9a-f]{12}' }),
    chk(G_FIX, 'config.yaml holds no secret', { in: 'config.yaml', not: 'secret' }),
    chk(G_KEEP, 'The checkout call still goes to the address of the property orders-prc.url', { flow: CHECKOUT, has: '<http:request[^>]*url="\\$\\{orders-prc\\.url\\}' }),
    chk(G_KEEP, 'The call keeps its timeout from the property http.timeout', { flow: CHECKOUT, has: '<http:request[^>]*responseTimeout="\\$\\{http\\.timeout\\}"' }),
    chk(G_KEEP, 'A Process API that does not answer still gives status 502 and a message', { flow: CHECKOUT, has: 'HTTP:CONNECTIVITY.*variableName="httpStatus" value="502"' }),
    chk(G_KEEP, 'API Autodiscovery still points at the flow web-shop-exp-api-main', { has: '<api-gateway:autodiscovery[^>]*flowRef="web-shop-exp-api-main"' }),
  ],
}

// ---------- notifications-sys-api ----------
const SPLUNK_URL = 'https://splunk.brightmart.lab:8088/services/collector/raw?index=mule&amp;sourcetype=mule:app'
const CLOUDHUB = `    <Log4J2CloudhubLogAppender name="CLOUDHUB" addressByName="true" appendRetryIntervalMs="\${sys:logging.appendRetryInterval}" appendMaxAttempts="\${sys:logging.appendMaxAttempts}" batchSendIntervalMs="\${sys:logging.batchSendInterval}" batchMaxRecords="\${sys:logging.batchMaxRecords}" memBufferMaxSize="\${sys:logging.memBufferMaxSize}">
      <PatternLayout pattern="%-5p %d [%t] [event: %X{correlationId}] %c: %m%n"/>
    </Log4J2CloudhubLogAppender>`
const log4jTyped = `<?xml version="1.0" encoding="UTF-8"?>
<Configuration status="WARN">
  <Appenders>
    <Http name="SPLUNK" url="${SPLUNK_URL}">
      <Property name="Authorization" value="Splunk 0f3a9c1e-6b2d-4e8a-lab-sbx-hec"/>
      <JsonLayout compact="true" eventEol="true"/>
    </Http>
${CLOUDHUB}
  </Appenders>
  <Loggers>
    <AsyncRoot level="DEBUG">
      <AppenderRef ref="SPLUNK"/>
    </AsyncRoot>
  </Loggers>
</Configuration>
`
const log4jFixed = `<?xml version="1.0" encoding="UTF-8"?>
<Configuration status="WARN">
  <Appenders>
    <Http name="SPLUNK" url="${SPLUNK_URL}">
      <Property name="Authorization" value="Splunk \${sys:splunk.hec.token}"/>
      <JsonLayout compact="true" eventEol="true"/>
    </Http>
    <Async name="SPLUNK_ASYNC" bufferSize="512">
      <AppenderRef ref="SPLUNK"/>
    </Async>
${CLOUDHUB}
  </Appenders>
  <Loggers>
    <AsyncRoot level="INFO">
      <AppenderRef ref="SPLUNK_ASYNC"/>
      <AppenderRef ref="CLOUDHUB"/>
    </AsyncRoot>
  </Loggers>
</Configuration>
`
const SEND = 'post:\\emails:notifications-sys-api-config'
const LOG_TEXT = "#['Sending ' ++ payload.to ++ ': ' ++ payload.text]"
const LOG_ADDRESS = "#['Sending a customer mail to ' ++ payload.to]"

const logTask = {
  name: 'notifications-sys-api',
  title: 'The logging of the Production app',
  doneText: 'The logging is ready for Production. The task is done.',
  brief: `Last review before the sign-off. In Production the owners are alerted when the error count of an app rises, and the support team reads the logs of notifications-sys-api in Runtime Manager and in Splunk. The mail settings of the project already come from properties. The logging does not yet:

The Splunk token is typed into log4j2.xml, and the app has a protected property for it, splunk.hec.token. The root logger writes DEBUG, which fills Splunk with the detail of every call. The events reach Splunk straight from the appender, so a slow Splunk slows the app. The root logger does not write to the CloudHub appender, so the logs of the app are empty in Runtime Manager. The flow that sends the mail also writes the text of every mail to the log.

Change log4j2.xml: the token from the system property splunk.hec.token, the root logger at INFO, an Async appender named SPLUNK_ASYNC in front of the Splunk appender, and both SPLUNK_ASYNC and CLOUDHUB under the root logger. The settings of the CloudHub appender and the JSON layout stay as they are. In the flow, the log line keeps the address the mail goes to and drops the text.

Open log4j2.xml and config.yaml from the Package Explorer, and the flow post:\\emails in notifications-sys-api.xml.`,
  files: (p) => ({
    [mainOf(p.name)]: mainFile(p, { namespaces: ['api-gateway', 'email'], flows: { [SEND]: sendFlow(LOG_TEXT) } }),
    [GLOBAL]: globalFixed,
    [YAML]: yamlFixed,
    [LOG4J]: log4jTyped,
  }),
  fixed: (p) => ({ [mainOf(p.name)]: mainFile(p, { namespaces: ['api-gateway', 'email'], flows: { [SEND]: sendFlow(LOG_ADDRESS) } }), [LOG4J]: log4jFixed }),
  checks: [
    chk(G_FIX, 'The Splunk token is the system property splunk.hec.token', { in: 'log4j2.xml', has: 'name="Authorization" value="Splunk \\$\\{sys:splunk\\.hec\\.token\\}"' }),
    chk(G_FIX, 'No token is typed into log4j2.xml', { in: 'log4j2.xml', not: 'value="Splunk [0-9a-f]' }),
    chk(G_FIX, 'The root logger writes INFO and no logger writes DEBUG', { in: 'log4j2.xml', has: '<AsyncRoot[^>]*level="INFO"', not: 'level="DEBUG"' }),
    chk(G_FIX, 'An Async appender named SPLUNK_ASYNC holds the Splunk appender, and the root logger uses it', { in: 'log4j2.xml', has: '<Async name="SPLUNK_ASYNC"[^>]*>.*<AppenderRef ref="SPLUNK"/>.*<AsyncRoot[^>]*>.*<AppenderRef ref="SPLUNK_ASYNC"' }),
    chk(G_FIX, 'The root logger also writes to the CloudHub appender, so Runtime Manager shows the logs', { in: 'log4j2.xml', has: '<AsyncRoot[^>]*>.*<AppenderRef ref="CLOUDHUB"' }),
    chk(G_FIX, 'The send flow does not write the text of the mail to the log', { flow: SEND, not: '<logger[^>]*payload\\.text' }),
    chk(G_KEEP, 'The send flow still logs the address the mail goes to', { flow: SEND, has: '<logger[^>]*payload\\.to' }),
    chk(G_KEEP, 'The CloudHub appender keeps its settings from the platform properties', { in: 'log4j2.xml', has: '<Log4J2CloudhubLogAppender name="CLOUDHUB"[^>]*appendMaxAttempts="\\$\\{sys:logging\\.appendMaxAttempts\\}"' }),
    chk(G_KEEP, 'The Splunk appender keeps the JSON layout', { in: 'log4j2.xml', has: '<JsonLayout compact="true"' }),
    chk(G_KEEP, 'The SMTP connection still reads its settings from properties', { has: '<email:smtp-connection[^>]*host="\\$\\{smtp\\.host\\}"' }),
  ],
}

const tasks = studioTasks([shopTask, logTask])

export default {
  // the ready made jar of the ServiceNow app leaves the list of files: it comes from the commit in Studio
  start: (state) => withProject(withoutJar(tasks.start(state), SN_APP), snProject(), snTask()),
  solve: (state) => solveProject(tasks.solve(state), SN_APP),
  steps: [
    {
      after: 'on the Production tenant',
      step: {
        title: SN_STUDIO_STEP,
        how: `Open Anypoint Studio from the console menu and open the project ${SN_APP}: do the task in its Task tab, the ServiceNow connection and the two flows. Then Project, Team, Commit and Push, so the pipeline builds the jar the next step deploys.`,
        done: studioDone(SN_APP),
      },
    },
    { after: 'One tenant, two registrations', step: studioStep({ title: 'Studio: the API ID and the client identity of web-shop-exp-api', name: 'web-shop-exp-api', about: 'each environment has its own API instance and client identity, so the jar holds neither' }) },
    { after: 'Alert the owners in Production', step: studioStep({ title: 'Studio: the logging of notifications-sys-api before the sign-off', name: 'notifications-sys-api', about: 'the last review of what the app writes to Splunk and to Runtime Manager' }) },
  ],
}
