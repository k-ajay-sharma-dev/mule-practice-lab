// Studio fix tasks of the operations labs (logs, API registration, credentials, properties) where the fault is in a file of the
// project (log4j2.xml, config.yaml) more than in a flow. See studio-fix.js for the shape of an entry.

// Every project here has a main file (src/main/mule/<app>.xml, the `xml` of the entry), a global file with the connector configs
// and a small sub-flow, a common file with shared sub-flows, a file with the global error handler and config.yaml. The fault sits
// in one of them and the rest is healthy.
import { wrapMule } from '../../studio/lab-task.js'
import { chk } from '../studio-project/kit.js'

const G_FIX = 'Fix the fault'
const G_KEEP = 'Keep what works'

const LISTENER = `<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`

const GLOBAL = (extra = '') => wrapMule(`<configuration-properties file="config.yaml"/>

<global-property name="env" value="sandbox"/>

<configuration defaultErrorHandler-ref="Global_Error_Handler"/>
${extra ? `\n${extra}\n` : ''}
<sub-flow name="read-environment">
  <set-variable variableName="env" value="\${env}"/>
</sub-flow>`)

const COMMON = wrapMule(`<sub-flow name="log-with-correlation-id">
  <logger level="INFO" message="#['[' ++ correlationId ++ '] ' ++ (vars.step default 'request')]"/>
</sub-flow>

<sub-flow name="set-trace-headers">
  <set-variable variableName="traceId" value="#[correlationId]"/>
</sub-flow>`)

const ERRORS = wrapMule(`<error-handler name="Global_Error_Handler">
  <on-error-propagate enableNotifications="true" logException="true" type="ANY">
    <logger level="ERROR" message="#['Failed: ' ++ (error.description default 'unknown')]"/>
  </on-error-propagate>
</error-handler>`)

// the files of a project with the fault, except the main file
const PROJECT = (global, yaml, more = {}) => ({
  'src/main/mule/global.xml': GLOBAL(global),
  'src/main/mule/common.xml': COMMON,
  'src/main/mule/error-handling.xml': ERRORS,
  'src/main/resources/config.yaml': yaml,
  ...more,
})

const KEEP = [
  chk(G_KEEP, 'The common file keeps the sub-flow log-with-correlation-id', { in: 'common.xml', flow: 'log-with-correlation-id' }),
  chk(G_KEEP, 'The global error handler logs the error and propagates it', { in: 'error-handling.xml', has: '<error-handler name="Global_Error_Handler">.*<on-error-propagate.*<logger level="ERROR"' }),
]

const BACKEND = (name, prop) => `<http:request-config name="${name}">
  <http:request-connection url="\${${prop}}"/>
</http:request-config>`

const API_MAIN = (flow, path, cfg, to) => `<flow name="${flow}">
  <http:listener config-ref="HTTP_Listener_config" path="${path}"/>
  <flow-ref name="log-with-correlation-id"/>
  <http:request method="GET" config-ref="${cfg}" path="${to}"/>
  <logger level="INFO" message="Request handled"/>
</flow>`
const CALLS_LOG = (flow) => chk(G_KEEP, `The main flow ${flow} still calls log-with-correlation-id`, { flow, has: '<flow-ref name="log-with-correlation-id"' })

// p-logs-forwarding
const LOG_HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<Configuration status="WARN">
  <Appenders>
    <Http name="SPLUNK" url="https://splunk.brightmart.lab:8088/services/collector/raw?index=mule&amp;sourcetype=mule:app">
`
const LOG_TAIL = `      <JsonLayout compact="true" eventEol="true"/>
    </Http>
    <Async name="SPLUNK_ASYNC" bufferSize="512">
      <AppenderRef ref="SPLUNK"/>
    </Async>
`
const FWD_BROKEN = `${LOG_HEAD}      <Property name="Authorization" value="Splunk hbr-hec-0c93-ordtest"/>
${LOG_TAIL}  </Appenders>
  <Loggers>
    <AsyncRoot level="INFO">
      <AppenderRef ref="SPLUNK_ASYNC"/>
    </AsyncRoot>
  </Loggers>
</Configuration>
`
const FWD_FIXED = `${LOG_HEAD}      <Property name="Authorization" value="Splunk \${sys:splunk.hec.token}"/>
${LOG_TAIL}    <Log4J2CloudhubLogAppender name="CLOUDHUB" addressByName="true" appendRetryIntervalMs="\${sys:logging.appendRetryInterval}" appendMaxAttempts="\${sys:logging.appendMaxAttempts}" batchSendIntervalMs="\${sys:logging.batchSendInterval}" batchMaxRecords="\${sys:logging.batchMaxRecords}" memBufferMaxSize="\${sys:logging.memBufferMaxSize}">
      <PatternLayout pattern="%-5p %d [%t] [event: %X{correlationId}] %c: %m%n"/>
    </Log4J2CloudhubLogAppender>
  </Appenders>
  <Loggers>
    <AsyncRoot level="INFO">
      <AppenderRef ref="SPLUNK_ASYNC"/>
      <AppenderRef ref="CLOUDHUB"/>
    </AsyncRoot>
  </Loggers>
</Configuration>
`

// p-splunk-setup
const SETUP_BROKEN = `<?xml version="1.0" encoding="UTF-8"?>
<Configuration status="WARN">
  <Appenders>
    <Http name="SPLUNK" url="https://splunk.brightmart.lab:8088/services/collector/raw">
      <Property name="Authorization" value="Splunk 00000000-0000-0000-0000-fake00000000"/>
      <JsonLayout compact="true" eventEol="true"/>
    </Http>
  </Appenders>
  <Loggers>
    <Root level="INFO">
      <AppenderRef ref="SPLUNK"/>
    </Root>
  </Loggers>
</Configuration>
`
const SETUP_FIXED = `<?xml version="1.0" encoding="UTF-8"?>
<Configuration status="WARN">
  <Appenders>
    <Http name="SPLUNK" url="https://splunk.brightmart.lab:8088/services/collector/raw?index=mule&amp;sourcetype=mule:app">
      <Property name="Authorization" value="Splunk \${sys:splunk.hec.token}"/>
      <JsonLayout compact="true" eventEol="true"/>
    </Http>
    <Async name="SPLUNK_ASYNC" bufferSize="512">
      <AppenderRef ref="SPLUNK"/>
    </Async>
    <Log4J2CloudhubLogAppender name="CLOUDHUB" addressByName="true" appendRetryIntervalMs="\${sys:logging.appendRetryInterval}" appendMaxAttempts="\${sys:logging.appendMaxAttempts}" batchSendIntervalMs="\${sys:logging.batchSendInterval}" batchMaxRecords="\${sys:logging.batchMaxRecords}" memBufferMaxSize="\${sys:logging.memBufferMaxSize}">
      <PatternLayout pattern="%-5p %d [%t] [event: %X{correlationId}] %c: %m%n"/>
    </Log4J2CloudhubLogAppender>
  </Appenders>
  <Loggers>
    <AsyncRoot level="INFO">
      <AppenderRef ref="SPLUNK_ASYNC"/>
      <AppenderRef ref="CLOUDHUB"/>
    </AsyncRoot>
  </Loggers>
</Configuration>
`

// p-logs-forwarding and p-splunk-setup: an API that forwards a request to its backend; the fault is in log4j2.xml
const PAPI_YAML = (url) => `http:\n  port: "8081"\nbackend:\n  url: "${url}"\n`
const PAPI_GLOBAL = (cfg) => `${LISTENER}\n\n${BACKEND(cfg, 'backend.url')}`
const ORDERS_MAIN = `<flow name="order-capture-main">
  <http:listener config-ref="HTTP_Listener_config" path="/orders/*"/>
  <flow-ref name="log-with-correlation-id"/>
  <http:request method="POST" config-ref="Order_Backend_Config" path="/orders"/>
  <logger level="INFO" message="Order captured"/>
</flow>`
const RETURNS_MAIN = `<flow name="returns-desk-main">
  <http:listener config-ref="HTTP_Listener_config" path="/returns/*"/>
  <flow-ref name="log-with-correlation-id"/>
  <http:request method="POST" config-ref="Returns_Backend_Config" path="/returns"/>
  <logger level="INFO" message="Return registered"/>
</flow>`

// p-api-unregistered and p-api-creds: the API has Autodiscovery in the global file
const AUTO = `<api-gateway:autodiscovery apiId="\${api.id}" flowRef="shipments-eapi-main" doc:name="API Autodiscovery"/>

${LISTENER}`
const SHIP_MAIN = `<flow name="shipments-eapi-main">
  <http:listener config-ref="HTTP_Listener_config" path="/shipments/*"/>
  <flow-ref name="log-with-correlation-id"/>
  <logger level="INFO" message="Shipments request received"/>
</flow>`
const UNREG_YAML = (id) => `http:\n  port: "8081"\napi:\n  id: "${id}"\n`

const CREDS_YAML = (id, secret) => `http:\n  port: "8081"\napi:\n  id: "19400555"\nanypoint:\n  platform:\n    client_id: "${id}"\n    client_secret: "![${secret}]"\n`

// p-api-client-credentials: the consumer app of the Pricing Desk
const DESK_GLOBAL = `<http:request-config name="Shipments_Config">
  <http:request-connection url="https://shipments-eapi.sandbox.brightmart.lab"/>
</http:request-config>`
const DESK_FLOW = (headers) => `<flow name="pricing-desk-prices-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <http:request method="GET" config-ref="Shipments_Config" path="/shipments">
    <http:headers>${headers}</http:headers>
  </http:request>
  <logger level="INFO" message="Shipments read for the Pricing Desk"/>
</flow>`
const DESK_BROKEN = DESK_FLOW(`#[{ 'client_id': 'pricing-desk-id-fake', 'client_secret': 'pricing-desk-secret-fake' }]`)
const DESK_FIXED = DESK_FLOW(`#[{ 'client_id': p('shipments.client_id'), 'client_secret': p('secure::shipments.client_secret') }]`)
const DESK_GLOBAL_FIXED = `<secure-properties:config name="Secure_Props" file="config-secure.yaml" key="\${secure.key}"/>

${DESK_GLOBAL}`
const DESK_YAML = 'http:\n  port: "8081"\n'

// p-api-500 and p-api-deploy: a flow that calls the partner on a property
const PARTNER_GLOBAL = `${LISTENER}\n\n${BACKEND('Partner_Config', 'partner.url')}`
const PARTNER = `<flow name="shipments-eapi-main">
  <http:listener config-ref="HTTP_Listener_config" path="/shipments/*"/>
  <flow-ref name="log-with-correlation-id"/>
  <http:request method="GET" config-ref="Partner_Config" path="/"/>
  <logger level="INFO" message="Partner answered"/>
</flow>`
const PARTNER_YAML = (url) => `http:\n  port: "8081"\napi:\n  id: "19400555"\n${url ? `partner:\n  url: "${url}"\n` : ''}`

// p-job-alert
const EXPORT_GLOBAL = `<http:request-config name="Blob_Config">
  <http:request-connection url="https://\${blob.account}.blob.lab"/>
</http:request-config>`
const EXPORT = `<flow name="customer-export-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 3 * * ?"/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <http:request method="PUT" doc:name="Upload blob" config-ref="Blob_Config" path="/\${blob.container}/customers.json"/>
  <logger level="INFO" message="Customer export uploaded"/>
</flow>`
const EXPORT_YAML = (container) => `http:\n  port: "8081"\nblob:\n  account: "brightmartstore"\n  container: "${container}"\n`

const LOG4J = 'src/main/resources/log4j2.xml'

export const FIX = {
  'p-logs-forwarding': {
    after: 'Why the team saw nothing at all',
    app: 'order-capture-papi',
    how: 'Open the project in Studio and read src/main/resources/log4j2.xml, the file of the release of Tuesday. Compare the Authorization of the Http appender and the appenders in the root logger with what HEC and Runtime Manager need, fix the file, then press Check my fix.',
    brief: 'Since the release of Tuesday no logs reach Splunk, and Runtime Manager shows no logs of the app either. The log4j2.xml must send to Splunk with the token read from the protected property splunk.hec.token and no token written in the file, and it must keep the CloudHub appender, in the root logger, so Runtime Manager has the logs too. The project has a main file, a global file with the connector configs, a common file with shared sub-flows, a file with the global error handler, config.yaml and log4j2.xml.',
    xml: ORDERS_MAIN,
    files: PROJECT(PAPI_GLOBAL('Order_Backend_Config'), PAPI_YAML('https://orders.brightmart.lab/api'), { [LOG4J]: FWD_BROKEN }),
    fixed: ORDERS_MAIN,
    fixedFiles: { [LOG4J]: FWD_FIXED },
    checks: [
      chk(G_FIX, 'The Authorization of the Http appender reads the token from the system property splunk.hec.token', { in: 'log4j2.xml', has: 'name="Authorization" value="Splunk \\$\\{sys:splunk\\.hec\\.token\\}"' }),
      chk(G_FIX, 'No HEC token is written in the file', { in: 'log4j2.xml', not: 'hbr-hec-' }),
      chk(G_FIX, 'The file has the CloudHub appender named CLOUDHUB', { in: 'log4j2.xml', has: '<Log4J2CloudhubLogAppender name="CLOUDHUB"' }),
      chk(G_FIX, 'The root logger sends to CLOUDHUB and still to the Splunk appender', { in: 'log4j2.xml', has: '<AsyncRoot[^>]*>(?=.*ref="SPLUNK_ASYNC").*ref="CLOUDHUB"' }),
      chk(G_KEEP, 'The Splunk Http appender stays behind its Async appender', { in: 'log4j2.xml', has: '<Async name="SPLUNK_ASYNC"' }),
      chk(G_KEEP, 'The backend URL stays a property in config.yaml', { in: 'config.yaml', has: 'backend:\\s*url:\\s*"https://orders\\.brightmart\\.lab/api"' }),
      CALLS_LOG('order-capture-main'),
      ...KEEP,
    ],
  },

  'p-splunk-setup': {
    after: 'Store the token as a protected property',
    app: 'returns-desk-papi',
    how: 'Open the project in Studio and read src/main/resources/log4j2.xml, which sends to HEC as it is. Make it send to the index of the lab without slowing the flows, with the token from the property and with the CloudHub logs kept, then press Check my fix.',
    brief: 'The log4j2.xml of the app must send the logs to the index mule of Splunk over HEC without making the flows wait for the HTTPS call, read the token from the protected property splunk.hec.token and keep the CloudHub appender, so Runtime Manager keeps the logs. Today the Http appender sits straight in the root logger, with a token written in the file and no index. The project has a main file, a global file, a common file, a file with the global error handler, config.yaml and log4j2.xml.',
    xml: RETURNS_MAIN,
    files: PROJECT(PAPI_GLOBAL('Returns_Backend_Config'), PAPI_YAML('https://returns.brightmart.lab/api'), { [LOG4J]: SETUP_BROKEN }),
    fixed: RETURNS_MAIN,
    fixedFiles: { [LOG4J]: SETUP_FIXED },
    checks: [
      chk(G_FIX, 'The Http appender sits behind an Async appender with a buffer', { in: 'log4j2.xml', has: '<Async name="SPLUNK_ASYNC"[^>]*bufferSize=' }),
      chk(G_FIX, 'The root logger does not call the Http appender directly', { in: 'log4j2.xml', not: '<(Async)?Root\\b[^>]*>(?:(?!</).)*ref="SPLUNK"' }),
      chk(G_FIX, 'The URL sends to the index mule', { in: 'log4j2.xml', has: 'services/collector/raw\\?index=mule' }),
      chk(G_FIX, 'The Authorization reads the token from the system property splunk.hec.token', { in: 'log4j2.xml', has: 'value="Splunk \\$\\{sys:splunk\\.hec\\.token\\}"' }),
      chk(G_FIX, 'The CloudHub appender is in the root logger', { in: 'log4j2.xml', has: '<AsyncRoot[^>]*>.*ref="CLOUDHUB"' }),
      chk(G_KEEP, 'The Http appender SPLUNK stays in the file', { in: 'log4j2.xml', has: '<Http name="SPLUNK"' }),
      CALLS_LOG('returns-desk-main'),
      ...KEEP,
    ],
  },

  'p-api-unregistered': {
    after: 'Find the right ID',
    app: 'shipments-eapi',
    how: 'Open the project in Studio. The app reads the API ID of Autodiscovery from a property, so read src/main/resources/config.yaml for the value, compare it with the API Instance ID you copied from API Manager, fix the file, then press Check my fix.',
    brief: 'The app is Running but the API stays Unregistered in API Manager and every call returns 503. The API ID that Autodiscovery reads from the property api.id must be the API Instance ID of Shipments Experience API in Sandbox, 19400555, and the autodiscovery element must keep reading the property and point at the main flow. The project has a main file, a global file, a common file, a file with the global error handler and config.yaml.',
    xml: SHIP_MAIN,
    files: PROJECT(AUTO, UNREG_YAML('19400550')),
    fixed: SHIP_MAIN,
    fixedFiles: { 'src/main/resources/config.yaml': UNREG_YAML('19400555') },
    checks: [
      chk(G_FIX, 'api.id is the API Instance ID 19400555', { in: 'config.yaml', has: 'api:\\s*id:\\s*"19400555"' }),
      chk(G_FIX, 'The ID of another instance is gone from the file', { in: 'config.yaml', not: '19400550' }),
      chk(G_KEEP, 'Autodiscovery reads the API ID from the property api.id', { in: 'global.xml', has: '<api-gateway:autodiscovery[^>]*apiId="\\$\\{api\\.id\\}"' }),
      chk(G_KEEP, 'Autodiscovery points at the main flow', { in: 'global.xml', has: 'flowRef="shipments-eapi-main"' }),
      chk(G_KEEP, 'The listener keeps the port from the property http.port', { in: 'global.xml', has: 'port="\\$\\{http\\.port\\}"' }),
      CALLS_LOG('shipments-eapi-main'),
      ...KEEP,
    ],
  },

  'p-api-creds': {
    after: 'Find the Sandbox credentials',
    app: 'shipments-eapi',
    how: 'Open the project in Studio and read src/main/resources/config.yaml. Compare the anypoint.platform client ID and secret with the pair of the Sandbox Environment information, fix the file, then press Check my fix.',
    brief: 'A teammate redeployed the app in Sandbox with the properties of Production, so the API went Inactive and partners get 503. The properties anypoint.platform.client_id and anypoint.platform.client_secret must be the Sandbox pair, the secret kept as a protected value and not in plain text, and the API ID stays as it is. The project has a main file, a global file, a common file, a file with the global error handler and config.yaml.',
    xml: SHIP_MAIN,
    files: PROJECT(AUTO, CREDS_YAML('prd-81b0e2', 'prdFakeEncryptedSecret')),
    fixed: SHIP_MAIN,
    fixedFiles: { 'src/main/resources/config.yaml': CREDS_YAML('sbx-4f1c9a', 'sbxFakeEncryptedSecret') },
    checks: [
      chk(G_FIX, 'The client ID is the Sandbox one (sbx)', { in: 'config.yaml', has: 'client_id:\\s*"sbx-' }),
      chk(G_FIX, 'The client secret is the Sandbox one and a protected value', { in: 'config.yaml', has: 'client_secret:\\s*"!\\[sbx' }),
      chk(G_FIX, 'Nothing of Production is left in the file', { in: 'config.yaml', not: 'prd' }),
      chk(G_KEEP, 'The API ID 19400555 is kept', { in: 'config.yaml', has: 'id:\\s*"19400555"' }),
      chk(G_KEEP, 'Autodiscovery still reads the API ID from the property api.id', { in: 'global.xml', has: '<api-gateway:autodiscovery[^>]*apiId="\\$\\{api\\.id\\}"' }),
      CALLS_LOG('shipments-eapi-main'),
      ...KEEP,
    ],
  },

  'p-api-client-credentials': {
    after: 'Try a wrong secret',
    app: 'pricing-desk-app',
    how: 'The Pricing Desk team builds its own Mule application that calls GET /shipments. Open the project in Studio, read the request and see where the client ID and the client secret of its client application sit, fix the project, then press Check my fix.',
    brief: 'The Pricing Desk app calls GET /shipments of shipments-eapi with the client ID and the client secret of its client application. Today both are written in the flow. The headers must read the client ID from the property shipments.client_id and the secret from the secure property shipments.client_secret, kept in a secure properties file, and no secret may stay in the flow. The project has a main file, a global file with the connector config, a common file, a file with the global error handler and config.yaml.',
    xml: DESK_BROKEN,
    files: PROJECT(DESK_GLOBAL, DESK_YAML),
    fixed: DESK_FIXED,
    fixedFiles: {
      'src/main/mule/global.xml': GLOBAL(DESK_GLOBAL_FIXED),
      'src/main/resources/config.yaml': 'http:\n  port: "8081"\nshipments:\n  client_id: "pricing-desk-id-fake"\n',
      'src/main/resources/config-secure.yaml': 'shipments:\n  client_secret: "![fakeEncryptedPricingDeskSecret]"\n',
    },
    checks: [
      chk(G_FIX, 'The client ID header reads the property shipments.client_id', { has: 'p\\(\'shipments\\.client_id\'\\)' }),
      chk(G_FIX, 'The client secret header reads the secure property shipments.client_secret', { has: 'p\\(\'secure::shipments\\.client_secret\'\\)' }),
      chk(G_FIX, 'No client secret is written in the flow', { not: 'pricing-desk-secret' }),
      chk(G_FIX, 'The secret is kept as an encrypted value in config-secure.yaml', { in: 'config-secure.yaml', has: 'client_secret:\\s*"!\\[' }),
      chk(G_FIX, 'The global file has the secure properties config for config-secure.yaml', { in: 'global.xml', has: '<secure-properties:config[^>]*file="config-secure\\.yaml"' }),
      chk(G_KEEP, 'The request to /shipments keeps its Shipments_Config', { has: 'config-ref="Shipments_Config" path="/shipments"' }),
      chk(G_KEEP, 'The Shipments_Config stays in the global file', { in: 'global.xml', has: '<http:request-config name="Shipments_Config"' }),
      CALLS_LOG('pricing-desk-prices-flow'),
      ...KEEP,
    ],
  },

  'p-api-deploy': {
    after: 'Read the error',
    app: 'shipments-eapi-project',
    how: 'Open the project in Studio. The app uses a placeholder that the deployment did not have a value for. Read the files of the project and src/main/resources/config.yaml, add what is missing, then press Check my fix.',
    brief: 'The deployment of the app fails at start because a placeholder has no value. The partner connection must read its URL from the property partner.url, and config.yaml must give that property the value https://partner.brightmart.lab/shipments, with no address written in the flow. The project has a main file, a global file with the connector configs, a common file, a file with the global error handler and config.yaml.',
    xml: PARTNER,
    files: PROJECT(PARTNER_GLOBAL, PARTNER_YAML('')),
    fixed: PARTNER,
    fixedFiles: { 'src/main/resources/config.yaml': PARTNER_YAML('https://partner.brightmart.lab/shipments') },
    checks: [
      chk(G_FIX, 'config.yaml gives partner.url its value', { in: 'config.yaml', has: 'partner:\\s*url:\\s*"https://partner\\.brightmart\\.lab/shipments"' }),
      chk(G_KEEP, 'The partner connection reads the URL from the property partner.url', { in: 'global.xml', has: 'url="\\$\\{partner\\.url\\}"' }),
      chk(G_KEEP, 'No partner address is written in the flow', { not: 'url="https?://' }),
      chk(G_KEEP, 'config.yaml keeps the port and the API ID', { in: 'config.yaml', has: 'port:\\s*"8081".*id:\\s*"19400555"' }),
      chk(G_KEEP, 'The main flow still calls the partner with Partner_Config', { flow: 'shipments-eapi-main', has: 'config-ref="Partner_Config"' }),
      CALLS_LOG('shipments-eapi-main'),
      ...KEEP,
    ],
  },

  'p-api-500': {
    after: 'Find the cause',
    app: 'shipments-eapi',
    how: 'Open the project in Studio and read src/main/resources/config.yaml, the file that the last release changed. Compare the partner URL with the one of the lab, fix it, then press Check my fix.',
    brief: 'Since the last release the API answers 500: the HTTP request to the partner refuses the connection. The flow reads the partner URL from the property partner.url and must keep doing so. The property must point at the current partner system, https://partner.brightmart.lab/shipments, and not at the old one. The project has a main file, a global file with the connector configs, a common file, a file with the global error handler and config.yaml.',
    xml: PARTNER,
    files: PROJECT(PARTNER_GLOBAL, PARTNER_YAML('https://partner-old.brightmart.lab/shipments')),
    fixed: PARTNER,
    fixedFiles: { 'src/main/resources/config.yaml': PARTNER_YAML('https://partner.brightmart.lab/shipments') },
    checks: [
      chk(G_FIX, 'partner.url is https://partner.brightmart.lab/shipments', { in: 'config.yaml', has: 'url:\\s*"https://partner\\.brightmart\\.lab/shipments"' }),
      chk(G_FIX, 'The old partner host is gone', { in: 'config.yaml', not: 'partner-old' }),
      chk(G_KEEP, 'The connection reads the partner URL from the property', { in: 'global.xml', has: 'url="\\$\\{partner\\.url\\}"' }),
      chk(G_KEEP, 'config.yaml keeps the port and the API ID', { in: 'config.yaml', has: 'port:\\s*"8081".*id:\\s*"19400555"' }),
      chk(G_KEEP, 'The main flow still calls the partner with Partner_Config', { flow: 'shipments-eapi-main', has: 'config-ref="Partner_Config"' }),
      CALLS_LOG('shipments-eapi-main'),
      ...KEEP,
    ],
  },

  'p-job-alert': {
    after: 'Let the job fail once more',
    app: 'customer-export',
    how: 'Open the project in Studio. The log says the container does not exist. Read src/main/resources/config.yaml and the upload in the flow, compare the container with the one the log asks for, fix the file, then press Check my fix.',
    brief: 'The nightly job fails at the upload to Azure Blob storage with ContainerNotFound. The container of the storage account is called customer-export. The property blob.container must name that container, the account stays brightmartstore, and the upload must keep reading the container from the property. The project has a main file, a global file with the connector config, a common file, a file with the global error handler and config.yaml.',
    xml: EXPORT,
    files: PROJECT(EXPORT_GLOBAL, EXPORT_YAML('customer-exports')),
    fixed: EXPORT,
    fixedFiles: { 'src/main/resources/config.yaml': EXPORT_YAML('customer-export') },
    checks: [
      chk(G_FIX, 'blob.container is customer-export', { in: 'config.yaml', has: 'container:\\s*"customer-export"' }),
      chk(G_FIX, 'The container name has no extra letter', { in: 'config.yaml', not: 'customer-exports' }),
      chk(G_KEEP, 'The storage account brightmartstore is kept', { in: 'config.yaml', has: 'account:\\s*"brightmartstore"' }),
      chk(G_KEEP, 'The upload reads the container from the property', { has: 'path="/\\$\\{blob\\.container\\}/customers\\.json"' }),
      chk(G_KEEP, 'The Blob_Config reads the account from the property', { in: 'global.xml', has: 'url="https://\\$\\{blob\\.account\\}\\.blob\\.lab"' }),
      CALLS_LOG('customer-export-flow'),
      ...KEEP,
    ],
  },
}

// What Run and Debug need: the backend (scenario), the failure cases, requests for the Test Client and the runs that check the
// fixed project. The simulator does not read the connection settings (host, URL, TLS, SMTP login), log4j2.xml, pom.xml or API
// Autodiscovery, so a fault that sits there is shown as a failure case.
const http = (method, path, status, body = {}) => ({ method, path, respond: { status, body } })
const refused = (method, path) => ({ method, path, respond: { fault: 'CONNECTIVITY' } })
const patchHttp = (...list) => ({ systems: { http: list } })
const call = (label, method, path, body, query) => ({ label, http: { method, path, ...(body && { body }), ...(query && { query }) } })
const job = (label, flow) => ({ label, trigger: { schedule: { flow } } })
const run = (req, expect, label, c) => ({ label: label ?? req.label, ...(c && { case: c }), trigger: req.trigger ?? { http: req.http }, expect })
// the first request is the main one, each case is [label, patch, expect]
const world = (systems, requests, ok, cases, properties) => ({
  scenario: { systems, ...(properties && { properties }) },
  cases: cases.map(([label, patch]) => ({ label, patch })),
  requests,
  runs: [
    ...requests.map((r, i) => run(r, Array.isArray(ok) ? ok[i] : ok)),
    ...cases.map(([label, , expect]) => run(requests[0], expect, label, label)),
  ],
})

const api = (method, path, body, requests, status, label) => world(
  { http: [http(method, path, status, body)] },
  requests,
  { status: 200, logHas: 'handled|captured|registered|answered' },
  [[label, patchHttp(refused(method, path)), { status: 500, logHas: 'Connection refused' }]],
)
const shipments = () => {
  const ok = { status: 200, logHas: 'Shipments request received' }
  return world({}, [call('Read the shipments', 'GET', '/shipments'), call('Read one shipment', 'GET', '/shipments/SH-1001')], ok, [['A partner calls after the redeploy', {}, ok]])
}
const partner = () => api('GET', '/', [{ shipmentId: 'SH-1001', status: 'IN_TRANSIT' }],
  [call('Read the shipments', 'GET', '/shipments'), call('Read one shipment', 'GET', '/shipments/SH-1001')], 200, 'The partner refuses the connection')

const RUN = {
  'p-logs-forwarding': api('POST', '/orders', { orderId: 'ORD-5001', status: 'CAPTURED' },
    [call('Capture an order', 'POST', '/orders', { orderId: 'ORD-5001', total: 240 }), call('Capture a second order', 'POST', '/orders', { orderId: 'ORD-5002', total: 90 })], 201, 'The order backend refuses the connection'),
  'p-splunk-setup': api('POST', '/returns', { returnId: 'RET-2001', status: 'REGISTERED' },
    [call('Register a return', 'POST', '/returns', { orderId: 'ORD-5001', reason: 'damaged' }), call('Register a second return', 'POST', '/returns', { orderId: 'ORD-5002', reason: 'wrong size' })], 201, 'The returns backend refuses the connection'),
  'p-api-unregistered': shipments(),
  'p-api-creds': shipments(),
  'p-api-client-credentials': world(
    { http: [http('GET', '/shipments', 200, [{ shipmentId: 'SH-1001', status: 'IN_TRANSIT' }])] },
    [job('Run the price job', 'pricing-desk-prices-flow'), job('Run the price job again', 'pricing-desk-prices-flow')],
    { logHas: 'Shipments read for the Pricing Desk' },
    [['The client secret is wrong', patchHttp(http('GET', '/shipments', 401, { error: 'Authentication denied' })), { logHas: 'unauthorized \\(401\\)' }]],
    { 'secure::shipments.client_secret': 'pricing-desk-secret-fake' },
  ),
  'p-api-deploy': partner(),
  'p-api-500': partner(),
  // the container is part of the path, so the wrong name shows the symptom
  'p-job-alert': world(
    { http: [http('PUT', '/customer-export/customers.json', 201), http('PUT', '/customer-exports/customers.json', 404, { error: 'ContainerNotFound' })] },
    [job('Run the nightly export', 'customer-export-flow'), job('Run the export again', 'customer-export-flow')],
    { logHas: 'Customer export uploaded' },
    [['The storage account refuses the upload', patchHttp(http('PUT', '/customer-export/customers.json', 403, { error: 'AuthorizationFailure' })), { logHas: 'forbidden \\(403\\)' }]],
  ),
}
for (const [id, extra] of Object.entries(RUN)) Object.assign(FIX[id], extra)
