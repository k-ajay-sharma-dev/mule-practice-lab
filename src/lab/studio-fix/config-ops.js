// Studio fix tasks of the operations labs (logs, API registration, credentials, properties) where the fault is in a file of the
// project (log4j2.xml, config.yaml) more than in a flow. See studio-fix.js for the shape of an entry.

const LISTENER = `<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`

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

// p-api-unregistered
const AUTO = (id) => `<api-gateway:autodiscovery apiId="${id}" flowRef="shipments-eapi-main" doc:name="API Autodiscovery"/>

${LISTENER}

<flow name="shipments-eapi-main">
  <http:listener config-ref="HTTP_Listener_config" path="/shipments/*"/>
  <logger level="INFO" message="Shipments request received"/>
</flow>`
const UNREG_YAML = (id) => `http:\n  port: "8081"\napi:\n  id: "${id}"\n`

// p-api-creds
const CREDS_YAML = (id, secret) => `http:\n  port: "8081"\napi:\n  id: "19400555"\nanypoint:\n  platform:\n    client_id: "${id}"\n    client_secret: "![${secret}]"\n`

// p-api-client-credentials
const DESK_HEAD = `<http:request-config name="Shipments_Config">
  <http:request-connection url="https://shipments-eapi.sandbox.brightmart.lab"/>
</http:request-config>
`
const DESK_FLOW = (headers) => `
<flow name="pricing-desk-prices-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request method="GET" config-ref="Shipments_Config" path="/shipments">
    <http:headers>${headers}</http:headers>
  </http:request>
  <logger level="INFO" message="Shipments read for the Pricing Desk"/>
</flow>`
const DESK_BROKEN = `${DESK_HEAD}${DESK_FLOW(`#[{ 'client_id': 'pricing-desk-id-fake', 'client_secret': 'pricing-desk-secret-fake' }]`)}`
const DESK_FIXED = `<secure-properties:config name="Secure_Props" file="config-secure.yaml" key="\${secure.key}"/>

${DESK_HEAD}${DESK_FLOW(`#[{ 'client_id': p('shipments.client_id'), 'client_secret': p('secure::shipments.client_secret') }]`)}`

// p-api-500 and p-api-deploy: a flow that calls the partner on a property
const PARTNER = `${LISTENER}

<http:request-config name="Partner_Config">
  <http:request-connection url="\${partner.url}"/>
</http:request-config>

<flow name="shipments-eapi-main">
  <http:listener config-ref="HTTP_Listener_config" path="/shipments/*"/>
  <http:request method="GET" config-ref="Partner_Config" path="/"/>
  <logger level="INFO" message="Partner answered"/>
</flow>`
const PARTNER_YAML = (url) => `http:\n  port: "8081"\napi:\n  id: "19400555"\n${url ? `partner:\n  url: "${url}"\n` : ''}`

// p-job-alert
const EXPORT = `<http:request-config name="Blob_Config">
  <http:request-connection url="https://\${blob.account}.blob.lab"/>
</http:request-config>

<flow name="customer-export-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 3 * * ?"/></scheduling-strategy></scheduler>
  <http:request method="PUT" doc:name="Upload blob" config-ref="Blob_Config" path="/\${blob.container}/customers.json"/>
  <logger level="INFO" message="Customer export uploaded"/>
</flow>`
const EXPORT_YAML = (container) => `blob:\n  account: "brightmartstore"\n  container: "${container}"\n`

export const FIX = {
  'p-logs-forwarding': {
    after: 'Why the team saw nothing at all',
    app: 'order-capture-papi',
    how: 'Open the project in Studio and read src/main/resources/log4j2.xml, the file of the release of Tuesday. Compare the Authorization of the Http appender and the appenders in the root logger with what HEC and Runtime Manager need, fix the file, then press Check my fix.',
    brief: 'Since the release of Tuesday no logs reach Splunk, and Runtime Manager shows no logs of the app either. The log4j2.xml must send to Splunk with the token read from the protected property splunk.hec.token and no token written in the file, and it must keep the CloudHub appender, in the root logger, so Runtime Manager has the logs too.',
    files: { 'src/main/resources/log4j2.xml': FWD_BROKEN },
    fixedFiles: { 'src/main/resources/log4j2.xml': FWD_FIXED },
    checks: [
      { label: 'The Authorization of the Http appender reads the token from the system property splunk.hec.token', has: 'name="Authorization" value="Splunk \\$\\{sys:splunk\\.hec\\.token\\}"', in: 'log4j2.xml' },
      { label: 'No HEC token is written in the file', not: 'hbr-hec-', in: 'log4j2.xml' },
      { label: 'The file has the CloudHub appender named CLOUDHUB', has: '<Log4J2CloudhubLogAppender name="CLOUDHUB"', in: 'log4j2.xml' },
      { label: 'The root logger sends to CLOUDHUB and still to the Splunk appender', has: '<AsyncRoot[^>]*>(?=.*ref="SPLUNK_ASYNC").*ref="CLOUDHUB"', in: 'log4j2.xml' },
      { label: 'The Splunk Http appender stays behind its Async appender', has: '<Async name="SPLUNK_ASYNC"', in: 'log4j2.xml' },
    ],
  },

  'p-splunk-setup': {
    after: 'Store the token as a protected property',
    app: 'returns-desk-papi',
    how: 'Open the project in Studio and read src/main/resources/log4j2.xml, which sends to HEC as it is. Make it send to the index of the lab without slowing the flows, with the token from the property and with the CloudHub logs kept, then press Check my fix.',
    brief: 'The log4j2.xml of the app must send the logs to the index mule of Splunk over HEC without making the flows wait for the HTTPS call, read the token from the protected property splunk.hec.token and keep the CloudHub appender, so Runtime Manager keeps the logs. Today the Http appender sits straight in the root logger, with a token written in the file and no index.',
    files: { 'src/main/resources/log4j2.xml': SETUP_BROKEN },
    fixedFiles: { 'src/main/resources/log4j2.xml': SETUP_FIXED },
    checks: [
      { label: 'The Http appender sits behind an Async appender with a buffer', has: '<Async name="SPLUNK_ASYNC"[^>]*bufferSize=', in: 'log4j2.xml' },
      { label: 'The root logger does not call the Http appender directly', not: '<(Async)?Root\\b[^>]*>(?:(?!</).)*ref="SPLUNK"', in: 'log4j2.xml' },
      { label: 'The URL sends to the index mule', has: 'services/collector/raw\\?index=mule', in: 'log4j2.xml' },
      { label: 'The Authorization reads the token from the system property splunk.hec.token', has: 'value="Splunk \\$\\{sys:splunk\\.hec\\.token\\}"', in: 'log4j2.xml' },
      { label: 'The CloudHub appender is in the root logger', has: '<AsyncRoot[^>]*>.*ref="CLOUDHUB"', in: 'log4j2.xml' },
      { label: 'The Http appender SPLUNK stays in the file', has: '<Http name="SPLUNK"', in: 'log4j2.xml' },
    ],
  },

  'p-api-unregistered': {
    after: 'Find the right ID',
    app: 'shipments-eapi',
    how: 'Open the project in Studio. The flow reads the API ID of Autodiscovery from a property, so read src/main/resources/config.yaml for the value, compare it with the API Instance ID you copied from API Manager, fix the file, then press Check my fix.',
    brief: 'The app is Running but the API stays Unregistered in API Manager and every call returns 503. The API ID that Autodiscovery reads from the property api.id must be the API Instance ID of Shipments Experience API in Sandbox, 19400555, and the autodiscovery element must keep reading the property and point at the main flow.',
    xml: AUTO('${api.id}'),
    files: { 'src/main/resources/config.yaml': UNREG_YAML('19400550') },
    fixed: AUTO('${api.id}'),
    fixedFiles: { 'src/main/resources/config.yaml': UNREG_YAML('19400555') },
    checks: [
      { label: 'api.id is the API Instance ID 19400555', has: 'api:\\s*id:\\s*"19400555"', in: 'config.yaml' },
      { label: 'The ID of another instance is gone from the file', not: '19400550', in: 'config.yaml' },
      { label: 'Autodiscovery reads the API ID from the property api.id', has: '<api-gateway:autodiscovery[^>]*apiId="\\$\\{api\\.id\\}"' },
      { label: 'Autodiscovery points at the main flow', has: 'flowRef="shipments-eapi-main"' },
    ],
  },

  'p-api-creds': {
    after: 'Find the Sandbox credentials',
    app: 'shipments-eapi',
    how: 'Open the project in Studio and read src/main/resources/config.yaml. Compare the anypoint.platform client ID and secret with the pair of the Sandbox Environment information, fix the file, then press Check my fix.',
    brief: 'A teammate redeployed the app in Sandbox with the properties of Production, so the API went Inactive and partners get 503. The properties anypoint.platform.client_id and anypoint.platform.client_secret must be the Sandbox pair, the secret kept as a protected value and not in plain text, and the API ID stays as it is.',
    files: { 'src/main/resources/config.yaml': CREDS_YAML('prd-81b0e2', 'prdFakeEncryptedSecret') },
    fixedFiles: { 'src/main/resources/config.yaml': CREDS_YAML('sbx-4f1c9a', 'sbxFakeEncryptedSecret') },
    checks: [
      { label: 'The client ID is the Sandbox one (sbx)', has: 'client_id:\\s*"sbx-', in: 'config.yaml' },
      { label: 'The client secret is the Sandbox one and a protected value', has: 'client_secret:\\s*"!\\[sbx', in: 'config.yaml' },
      { label: 'Nothing of Production is left in the file', not: 'prd', in: 'config.yaml' },
      { label: 'The API ID 19400555 is kept', has: 'id:\\s*"19400555"', in: 'config.yaml' },
    ],
  },

  'p-api-client-credentials': {
    after: 'Try a wrong secret',
    app: 'pricing-desk-app',
    how: 'The Pricing Desk team builds its own Mule application that calls GET /shipments. Open the project in Studio, read the request and see where the client ID and the client secret of its client application sit, fix the project, then press Check my fix.',
    brief: 'The Pricing Desk app calls GET /shipments of shipments-eapi with the client ID and the client secret of its client application. Today both are written in the flow. The headers must read the client ID from the property shipments.client_id and the secret from the secure property shipments.client_secret, kept in a secure properties file, and no secret may stay in the flow.',
    xml: DESK_BROKEN,
    fixed: DESK_FIXED,
    fixedFiles: { 'src/main/resources/config.yaml': 'http:\n  port: "8081"\nshipments:\n  client_id: "pricing-desk-id-fake"\n', 'src/main/resources/config-secure.yaml': 'shipments:\n  client_secret: "![fakeEncryptedPricingDeskSecret]"\n' },
    checks: [
      { label: 'The client ID header reads the property shipments.client_id', has: 'p\\(\'shipments\\.client_id\'\\)' },
      { label: 'The client secret header reads the secure property shipments.client_secret', has: 'p\\(\'secure::shipments\\.client_secret\'\\)' },
      { label: 'No client secret is written in the flow', not: 'pricing-desk-secret' },
      { label: 'The secret is kept as an encrypted value in config-secure.yaml', has: 'client_secret:\\s*"!\\[', in: 'config-secure.yaml' },
      { label: 'The request to /shipments keeps its Shipments_Config', has: 'config-ref="Shipments_Config" path="/shipments"' },
    ],
  },

  'p-api-deploy': {
    after: 'Read the error',
    app: 'shipments-eapi-project',
    how: 'Open the project in Studio. The flow uses a placeholder that the deployment did not have a value for. Read the flow and src/main/resources/config.yaml, add what is missing, then press Check my fix.',
    brief: 'The deployment of the app fails at start because a placeholder of the flow has no value. The partner connection of the flow must read its URL from the property partner.url, and config.yaml must give that property the value https://partner.brightmart.lab/shipments, with no address written in the flow.',
    xml: PARTNER,
    files: { 'src/main/resources/config.yaml': PARTNER_YAML('') },
    fixed: PARTNER,
    fixedFiles: { 'src/main/resources/config.yaml': PARTNER_YAML('https://partner.brightmart.lab/shipments') },
    checks: [
      { label: 'config.yaml gives partner.url its value', has: 'partner:\\s*url:\\s*"https://partner\\.brightmart\\.lab/shipments"', in: 'config.yaml' },
      { label: 'The partner connection reads the URL from the property partner.url', has: 'url="\\$\\{partner\\.url\\}"' },
      { label: 'No partner address is written in the flow', not: 'url="https?://' },
    ],
  },

  'p-api-500': {
    after: 'Find the cause',
    app: 'shipments-eapi',
    how: 'Open the project in Studio and read src/main/resources/config.yaml, the file that the last release changed. Compare the partner URL with the one of the lab, fix it, then press Check my fix.',
    brief: 'Since the last release the API answers 500: the HTTP request to the partner refuses the connection. The flow reads the partner URL from the property partner.url and must keep doing so. The property must point at the current partner system, https://partner.brightmart.lab/shipments, and not at the old one.',
    xml: PARTNER,
    files: { 'src/main/resources/config.yaml': PARTNER_YAML('https://partner-old.brightmart.lab/shipments') },
    fixed: PARTNER,
    fixedFiles: { 'src/main/resources/config.yaml': PARTNER_YAML('https://partner.brightmart.lab/shipments') },
    checks: [
      { label: 'partner.url is https://partner.brightmart.lab/shipments', has: 'url:\\s*"https://partner\\.brightmart\\.lab/shipments"', in: 'config.yaml' },
      { label: 'The old partner host is gone', not: 'partner-old', in: 'config.yaml' },
      { label: 'The flow reads the partner URL from the property', has: 'url="\\$\\{partner\\.url\\}"' },
    ],
  },

  'p-job-alert': {
    after: 'Let the job fail once more',
    app: 'customer-export',
    how: 'Open the project in Studio. The log says the container does not exist. Read src/main/resources/config.yaml and the upload in the flow, compare the container with the one the log asks for, fix the file, then press Check my fix.',
    brief: 'The nightly job fails at the upload to Azure Blob storage with ContainerNotFound. The container of the storage account is called customer-export. The property blob.container must name that container, the account stays brightmartstore, and the upload must keep reading the container from the property.',
    xml: EXPORT,
    files: { 'src/main/resources/config.yaml': EXPORT_YAML('customer-exports') },
    fixed: EXPORT,
    fixedFiles: { 'src/main/resources/config.yaml': EXPORT_YAML('customer-export') },
    checks: [
      { label: 'blob.container is customer-export', has: 'container:\\s*"customer-export"', in: 'config.yaml' },
      { label: 'The container name has no extra letter', not: 'customer-exports', in: 'config.yaml' },
      { label: 'The storage account brightmartstore is kept', has: 'account:\\s*"brightmartstore"', in: 'config.yaml' },
      { label: 'The upload reads the container from the property', has: 'path="/\\$\\{blob\\.container\\}/customers\\.json"' },
    ],
  },
}
