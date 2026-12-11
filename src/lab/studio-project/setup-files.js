// Project tasks of the file, storage and database setup labs (see ../studio-project.js).
import { chk } from './kit.js'

const R = String.raw
const T = (s, ...v) => String.raw(s, ...v).replace(/@\{/g, '${') // @{name} is a property placeholder
const pr = (name) => R`\$\{${name.replace(/\./g, '\\.')}\}` // regex of a placeholder
const at = (tag, attrs) => `<${tag}` + Object.entries(attrs).map(([k, v]) => `(?=[^>]*\\s${k}="${v}")`).join('') // attributes in any order
const keys = (...k) => k.map((x) => `(?=.*\\b${x}:)`).join('')

const XSD = {
  http: 'http', ee: 'ee/core', db: 'db', sftp: 'sftp', ftp: 'ftp', compression: 'compression', abs: 'abs', os: 'os',
  'secure-properties': 'secure-properties', validation: 'validation', tls: 'tls',
}
const mule = (uses, body) => {
  const ns = uses.map((p) => ` xmlns:${p}="http://www.mulesoft.org/schema/mule/${XSD[p]}"`).join('')
  const loc = uses.map((p) => ` http://www.mulesoft.org/schema/mule/${XSD[p]} http://www.mulesoft.org/schema/mule/${XSD[p]}/current/mule-${p === 'ee' ? 'ee' : p}.xsd`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core" xmlns:doc="http://www.mulesoft.org/schema/mule/documentation"${ns}\n  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n  xsi:schemaLocation="http://www.mulesoft.org/schema/mule/core http://www.mulesoft.org/schema/mule/core/current/mule.xsd${loc}">\n${body.trim()}\n</mule>\n`
}

// ---------------------------------------------------------------- SFTP: Brightline stock intake
const sftpGlobal = T`
<configuration-properties file="config.yaml" />
<secure-properties:config name="Secure_Props" file="secure.yaml" key="@{mule.key}" />
<configuration defaultErrorHandler-ref="Global_Error_Handler" />

<sftp:config name="Brightline_SFTP">
  <sftp:connection host="@{sftp.host}" port="@{sftp.port}" username="@{sftp.user}"
      identityFile="@{secure::sftp.identityFile}" knownHostsFile="@{sftp.knownHosts}"
      connectionTimeout="@{sftp.connectionTimeout}" connectionTimeoutUnit="SECONDS">
    <reconnection><reconnect frequency="@{sftp.reconnect.frequency}" count="@{sftp.reconnect.count}" /></reconnection>
  </sftp:connection>
</sftp:config>

<http:request-config name="Stock_API_Config" responseTimeout="@{stock.api.timeout}">
  <http:request-connection protocol="HTTPS" host="@{stock.api.host}" port="443" />
</http:request-config>

<flow name="app-started-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="86400000" startDelay="1000" /></scheduling-strategy></scheduler>
  <logger level="INFO" message="#['Application started, properties loaded from config.yaml']" />
</flow>`

const sftpMain = T`
<flow name="stock-listener-flow">
  <sftp:listener config-ref="Brightline_SFTP" directory="@{sftp.inDir}" moveToDirectory="@{sftp.moveToDirectory}"
      timeBetweenSizeCheck="@{sftp.timeBetweenSizeCheck}" timeBetweenSizeCheckUnit="SECONDS">
    <scheduling-strategy><fixed-frequency frequency="@{sftp.pollMillis}" /></scheduling-strategy>
    <sftp:matcher filenamePattern="*.csv" />
  </sftp:listener>
  <set-variable variableName="fileName" value="#[attributes.fileName]" />
  <try>
  <flow-ref name="parse-stock-sub-flow" />
  <flow-ref name="publish-stock-sub-flow" />
  <set-variable variableName="outcome" value="archived" />
  <flow-ref name="log-outcome-sub-flow" />
  <error-handler>
    <on-error-continue type="EXPRESSION, APP:EMPTY_FILE">
      <set-variable variableName="outcome" value="#['moved to error: ' ++ error.description]" />
      <flow-ref name="reject-file-sub-flow" />
    </on-error-continue>
  </error-handler>
  </try>
</flow>

<sub-flow name="parse-stock-sub-flow">
  <ee:transform doc:name="CSV to stock rows">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/csv
output application/json
---
payload map (line) -> {
  sku: line.sku,
  warehouse: line.warehouse,
  available: line.available as Number {format: "#"}
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <raise-error type="APP:EMPTY_FILE" description="The stock file has a header and no lines" />
    </when>
  </choice>
</sub-flow>

<sub-flow name="publish-stock-sub-flow">
  <until-successful maxRetries="@{stock.retry.count}" millisBetweenRetries="@{stock.retry.interval}">
    <http:request config-ref="Stock_API_Config" method="POST" path="@{stock.api.path}" />
  </until-successful>
</sub-flow>

<flow name="connectivity-check-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="@{sftp.healthMillis}" /></scheduling-strategy></scheduler>
  <sftp:list config-ref="Brightline_SFTP" directoryPath="@{sftp.inDir}" />
  <logger level="DEBUG" message="#['[$(correlationId)] SFTP reachable, $(sizeOf(payload)) entries waiting']" />
</flow>`

const sftpCommon = T`
<sub-flow name="reject-file-sub-flow">
  <sftp:move config-ref="Brightline_SFTP" sourcePath="@{sftp.moveToDirectory}/#[vars.fileName]"
      targetPath="@{sftp.errorDir}" overwrite="true" />
  <logger level="WARN" message="#['[$(correlationId)] Bad file $(vars.fileName): $(vars.outcome default 'the stock API did not accept it')']" />
</sub-flow>

<sub-flow name="log-outcome-sub-flow">
  <logger level="INFO" message="#['[$(correlationId)] $(vars.fileName): $(vars.outcome default 'processed')']" />
</sub-flow>

<sub-flow name="alert-sub-flow">
  <logger level="ERROR" category="alert.brightline" message="#['[$(correlationId)] ALERT $(error.errorType): $(error.description)']" />
</sub-flow>

<error-handler name="Global_Error_Handler">
  <on-error-continue type="SFTP:CONNECTIVITY">
    <logger level="ERROR" message="#['[$(correlationId)] SFTP server of Brightline is not reachable']" />
    <flow-ref name="alert-sub-flow" />
  </on-error-continue>
  <on-error-continue type="MULE:RETRY_EXHAUSTED">
    <flow-ref name="alert-sub-flow" />
    <flow-ref name="reject-file-sub-flow" />
  </on-error-continue>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#['[$(correlationId)] Unexpected $(error.errorType): $(error.description)']" />
  </on-error-propagate>
</error-handler>`

const sftpYaml = `http:
  port: "8081"
sftp:
  host: "sftp.brightline-supply.example"
  port: "22"
  user: "svc_stock"
  knownHosts: "/opt/mule/known_hosts"
  inDir: "/in"
  moveToDirectory: "/archive"
  errorDir: "/error"
  timeBetweenSizeCheck: "5"
  connectionTimeout: "30"
  pollMillis: "60000"
  healthMillis: "600000"
  reconnect:
    frequency: "5000"
    count: "3"
stock:
  api:
    host: "stock-api.brightmart.example"
    path: "/v1/stock/bulk"
    timeout: "15000"
  retry:
    count: "3"
    interval: "5000"
`

const SFTP = {
  brief:
    'Brightline Supply uploads a stock file to its SFTP server whenever stock changes. The first line is the header sku,warehouse,available. The link is slow, so the listener must read whole files only. A good file is archived and its rows are sent to the stock API of Brightmart, which is sometimes unavailable. A bad file (a non numeric available, or no lines at all) must not stop the flow or get lost: it goes to the error folder and the reason is logged. If the SFTP server is down, the team wants an alert, not a crash. Plan a main file, a common file with the shared sub-flows and the global error handler, a global file with the connector, and a config.yaml. Secrets are secure properties.',
  fixedFiles: {
    'src/main/mule/global.xml': mule(['sftp', 'http', 'secure-properties'], sftpGlobal),
    'src/main/mule/stock-files-sys-api.xml': mule(['sftp', 'http', 'ee'], sftpMain),
    'src/main/mule/common.xml': mule(['sftp'], sftpCommon),
    'src/main/resources/config.yaml': sftpYaml,
  },
  checks: [
    chk('Project files', 'global.xml holds the configuration of the properties file config.yaml and the SFTP connector', { in: 'global.xml', has: R`<configuration-properties[^>]*config\.yaml.*<sftp:config` }),
    chk('Project files', 'stock-files-sys-api.xml holds the flow stock-listener-flow', { in: 'stock-files-sys-api.xml', has: R`<flow\s+name="stock-listener-flow"` }),
    chk('Project files', 'common.xml holds the global error handler named Global_Error_Handler and the shared sub-flows', { in: 'common.xml', has: R`<error-handler\s+name="Global_Error_Handler".*<sub-flow|<sub-flow.*<error-handler\s+name="Global_Error_Handler"` }),
    chk('Project files', 'config.yaml has an sftp block with host, port, user, inDir, moveToDirectory and errorDir', { in: 'config.yaml', has: R`sftp:${keys('host', 'port', 'user', 'inDir', 'moveToDirectory', 'errorDir')}` }),
    chk('Global configuration', 'The SFTP connection reads host, port and username from the properties sftp.host, sftp.port and sftp.user', { in: 'global.xml', has: at('sftp:connection', { host: pr('sftp.host'), port: pr('sftp.port'), username: pr('sftp.user') }) }),
    chk('Global configuration', 'The private key is a secure property: identityFile uses secure::sftp.identityFile, known hosts uses sftp.knownHosts', { in: 'global.xml', has: at('sftp:connection', { identityFile: pr('secure::sftp.identityFile'), knownHostsFile: pr('sftp.knownHosts') }) }),
    chk('Global configuration', 'A secure properties config (secure-properties:config) is declared', { in: 'global.xml', has: '<secure-properties:config' }),
    chk('Global configuration', 'The SFTP connection has a reconnection strategy with a frequency and a count from sftp.reconnect.*', { in: 'global.xml', has: R`<reconnect\s(?=[^>]*frequency=)(?=[^>]*count=)` }),
    chk('Global configuration', 'The configuration element points defaultErrorHandler-ref to Global_Error_Handler', { in: 'global.xml', has: R`<configuration[^>]*defaultErrorHandler-ref="Global_Error_Handler"` }),
    chk('Global configuration', 'An HTTP request configuration for the stock API of Brightmart exists with a response timeout', { in: 'global.xml', has: R`<http:request-config[^>]*responseTimeout=` }),
    chk('Flow stock-listener-flow', 'stock-listener-flow listens on sftp.inDir and checks the file size twice with sftp.timeBetweenSizeCheck before it reads', { flow: 'stock-listener-flow', has: at('sftp:listener', { directory: pr('sftp.inDir'), timeBetweenSizeCheck: pr('sftp.timeBetweenSizeCheck') }) }),
    chk('Flow stock-listener-flow', 'A picked up file is moved to the archive folder with moveToDirectory set to sftp.moveToDirectory', { flow: 'stock-listener-flow', has: at('sftp:listener', { moveToDirectory: pr('sftp.moveToDirectory') }) }),
    chk('Flow stock-listener-flow', 'stock-listener-flow remembers the file name in the variable fileName and calls the sub-flows parse-stock-sub-flow and publish-stock-sub-flow', { flow: 'stock-listener-flow', has: R`variableName="fileName".*<flow-ref\s+name="parse-stock-sub-flow".*<flow-ref\s+name="publish-stock-sub-flow"` }),
    chk('Flow stock-listener-flow', 'Only csv files are read: a matcher with filenamePattern "*.csv"', { flow: 'stock-listener-flow', has: R`<sftp:matcher[^>]*filenamePattern="\*\.csv"` }),
    chk('Sub-flows', 'parse-stock-sub-flow turns the CSV into stock rows with available as a Number (DataWeave transform)', { flow: 'parse-stock-sub-flow', has: R`<ee:transform.*available\s*:\s*[^,}]*as\s+Number` }),
    chk('Sub-flows', 'publish-stock-sub-flow sends the rows with an HTTP request inside until-successful, retries from stock.retry.count', { flow: 'publish-stock-sub-flow', has: R`<until-successful[^>]*maxRetries="${pr('stock.retry.count')}".*<http:request` }),
    chk('Sub-flows', 'reject-file-sub-flow moves the file to the error folder (sftp:move with targetPath sftp.errorDir)', { flow: 'reject-file-sub-flow', has: R`<sftp:move[^>]*targetPath="${pr('sftp.errorDir')}"` }),
    chk('Sub-flows', 'log-outcome-sub-flow writes a logger line with the correlationId and the file name', { flow: 'log-outcome-sub-flow', has: R`<logger[^>]*correlationId.*fileName|<logger[^>]*fileName.*correlationId` }),
    chk('Sub-flows', 'connectivity-check-flow runs on a scheduler and lists the in folder with sftp:list', { flow: 'connectivity-check-flow', has: R`<scheduler.*<sftp:list` }),
    chk('Failure scenarios', 'Failure, bad file: stock-listener-flow has an on-error-continue for EXPRESSION that calls reject-file-sub-flow', { flow: 'stock-listener-flow', has: R`<on-error-continue[^>]*type="[^"]*EXPRESSION[^"]*"(?:(?!</on-error-continue>).)*<flow-ref\s+name="reject-file-sub-flow"` }),
    chk('Failure scenarios', 'Failure, empty file: parse-stock-sub-flow raises the custom error APP:EMPTY_FILE in a choice when there are no lines', { flow: 'parse-stock-sub-flow', has: R`<choice.*<raise-error[^>]*type="APP:EMPTY_FILE"` }),
    chk('Failure scenarios', 'Failure, server down: Global_Error_Handler has an on-error-continue for SFTP:CONNECTIVITY that logs at ERROR and calls alert-sub-flow', { in: 'common.xml', has: R`<on-error-continue[^>]*type="[^"]*SFTP:CONNECTIVITY[^"]*"(?:(?!</on-error-continue>).)*level="ERROR"(?:(?!</on-error-continue>).)*<flow-ref\s+name="alert-sub-flow"` }),
    chk('Failure scenarios', 'Failure, stock API down: Global_Error_Handler handles MULE:RETRY_EXHAUSTED with alert-sub-flow', { in: 'common.xml', has: R`<on-error-(?:continue|propagate)[^>]*type="[^"]*MULE:RETRY_EXHAUSTED[^"]*"(?:(?!</on-error-(?:continue|propagate)>).)*<flow-ref\s+name="alert-sub-flow"` }),
    chk('Failure scenarios', 'Failure, anything else: a final on-error-propagate for type ANY logs the error type and lets the error rise', { in: 'common.xml', has: R`<on-error-propagate[^>]*type="ANY"(?:(?!</on-error-propagate>).)*<logger` }),
    chk('Properties', 'config.yaml sets the wait between size checks (timeBetweenSizeCheck), the poll time (pollMillis) and the connection timeout', { in: 'config.yaml', has: keys('timeBetweenSizeCheck', 'pollMillis', 'connectionTimeout') }),
    chk('Properties', 'config.yaml has a stock block with api host, path, timeout and a retry block with count and interval', { in: 'config.yaml', has: R`stock:${keys('api', 'host', 'path', 'timeout', 'retry', 'count', 'interval')}` }),
  ],
}

// ---------------------------------------------------------------- FTP: POS export intake
const ftpGlobal = T`
<configuration-properties file="config.yaml" />
<secure-properties:config name="Secure_Props" file="secure.yaml" key="@{mule.key}" />
<configuration defaultErrorHandler-ref="Global_Error_Handler" />

<ftp:config name="POS_FTP">
  <ftp:connection host="@{ftp.host}" port="@{ftp.port}" username="@{ftp.user}"
      password="@{secure::ftp.password}" passive="@{ftp.passive}" transferMode="@{ftp.transferMode}"
      connectionTimeout="@{ftp.connectionTimeout}" connectionTimeoutUnit="SECONDS">
    <reconnection><reconnect frequency="@{ftp.reconnect.frequency}" count="@{ftp.reconnect.count}" /></reconnection>
  </ftp:connection>
</ftp:config>

<flow name="app-started-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="86400000" startDelay="1000" /></scheduling-strategy></scheduler>
  <logger level="INFO" message="#['Application started, properties loaded from config.yaml']" />
</flow>`

const ftpMain = T`
<flow name="pos-export-flow">
  <ftp:listener config-ref="POS_FTP" directory="@{ftp.inDir}" moveToDirectory="@{ftp.doneDir}">
    <scheduling-strategy><fixed-frequency frequency="@{ftp.pollMillis}" /></scheduling-strategy>
    <ftp:matcher filenamePattern="*.zip" />
  </ftp:listener>
  <set-variable variableName="zipName" value="#[attributes.fileName]" />
  <try>
  <flow-ref name="check-zip-name-sub-flow" />
  <flow-ref name="extract-receipts-sub-flow" />
  <flow-ref name="count-receipts-sub-flow" />
  <error-handler>
    <on-error-continue type="COMPRESSION:INVALID_ARCHIVE, APP:BAD_ZIP_NAME">
      <logger level="WARN" message="#['[$(correlationId)] Zip $(vars.zipName) is rejected: $(error.description)']" />
      <flow-ref name="move-to-error-sub-flow" />
    </on-error-continue>
  </error-handler>
  </try>
</flow>

<sub-flow name="check-zip-name-sub-flow">
  <choice>
    <when expression="#[not (vars.zipName matches /store-\d{3}-\d{8}\.zip/)]">
      <raise-error type="APP:BAD_ZIP_NAME" description="#['The name ' ++ vars.zipName ++ ' is not store-NNN-yyyyMMdd.zip']" />
    </when>
  </choice>
</sub-flow>

<sub-flow name="extract-receipts-sub-flow">
  <compression:extract>
    <compression:compressed>#[payload]</compression:compressed>
    <compression:extractor>
      <compression:zip-extractor />
    </compression:extractor>
  </compression:extract>
</sub-flow>

<sub-flow name="count-receipts-sub-flow">
  <ee:transform doc:name="Receipts to count">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ file: vars.zipName, store: (vars.zipName splitBy "-")[1], receipts: sizeOf(payload pluck $) }]]></ee:set-payload></ee:message>
  </ee:transform>
  <logger level="INFO" message="#['[$(correlationId)] Extracted $(payload.receipts) receipts from $(payload.file)']" />
</sub-flow>

<flow name="missing-stores-flow">
  <scheduler><scheduling-strategy><cron expression="@{pos.checkCron}" timeZone="UTC" /></scheduling-strategy></scheduler>
  <ftp:list config-ref="POS_FTP" directoryPath="@{ftp.doneDir}" />
  <choice>
    <when expression="#[sizeOf(payload) &lt; p('pos.expectedStores') as Number]">
      <logger level="WARN" message="#['[$(correlationId)] Only $(sizeOf(payload)) of $(p('pos.expectedStores')) stores sent their zip']" />
    </when>
    <otherwise>
      <logger level="INFO" message="All stores sent their zip" />
    </otherwise>
  </choice>
</flow>`

const ftpCommon = T`
<sub-flow name="move-to-error-sub-flow">
  <ftp:move config-ref="POS_FTP" sourcePath="@{ftp.doneDir}/#[vars.zipName]"
      targetPath="@{ftp.errorDir}" overwrite="true" />
</sub-flow>

<sub-flow name="alert-sub-flow">
  <logger level="ERROR" category="alert.pos" message="#['[$(correlationId)] ALERT $(error.errorType): $(error.description)']" />
</sub-flow>

<error-handler name="Global_Error_Handler">
  <on-error-continue type="FTP:CONNECTIVITY">
    <logger level="ERROR" message="#['[$(correlationId)] The POS FTP server is not reachable, the next poll tries again']" />
    <flow-ref name="alert-sub-flow" />
  </on-error-continue>
  <on-error-continue type="FTP:FILE_LOCK">
    <logger level="WARN" message="#['[$(correlationId)] The file is still written by the POS, skipped']" />
  </on-error-continue>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#['[$(correlationId)] Unexpected $(error.errorType): $(error.description)']" />
  </on-error-propagate>
</error-handler>`

const ftpYaml = `http:
  port: "8081"
ftp:
  host: "pos.brightmart.example"
  port: "21"
  user: "svc_pos"
  passive: "true"
  transferMode: "BINARY"
  inDir: "/outbox"
  doneDir: "/done"
  errorDir: "/error"
  pollMillis: "300000"
  connectionTimeout: "30"
  reconnect:
    frequency: "10000"
    count: "5"
pos:
  expectedStores: "40"
  checkCron: "0 0 6 * * ?"
`

const FTP = {
  brief:
    'The tills of 40 stores send their sales to the old POS server over plain FTP: one zip per store and night, named store-NNN-yyyyMMdd.zip, in the outbox folder. Build the integration that polls the outbox every 5 minutes, extracts the receipts of each zip and logs how many it found. A handled zip goes to done. The server sits behind a firewall for CloudHub, and the files must arrive byte for byte. A zip that does not open, or has a wrong name, must not stop the flow: warn with the file name and move it to error. If the FTP server is down, log it and alert. A morning check warns when fewer than 40 stores sent a zip. Use a global file, a main file, a common file with the global error handler, and config.yaml. The password is secure.',
  fixedFiles: {
    'src/main/mule/global.xml': mule(['ftp', 'secure-properties'], ftpGlobal),
    'src/main/mule/pos-export-sys-api.xml': mule(['ftp', 'compression', 'ee'], ftpMain),
    'src/main/mule/common.xml': mule(['ftp'], ftpCommon),
    'src/main/resources/config.yaml': ftpYaml,
  },
  checks: [
    chk('Project files', 'global.xml holds the configuration-properties of config.yaml and the FTP connector config', { in: 'global.xml', has: R`<configuration-properties[^>]*config\.yaml.*<ftp:config` }),
    chk('Project files', 'pos-export-sys-api.xml holds the flows pos-export-flow and missing-stores-flow', { in: 'pos-export-sys-api.xml', has: R`<flow\s+name="pos-export-flow".*<flow\s+name="missing-stores-flow"|<flow\s+name="missing-stores-flow".*<flow\s+name="pos-export-flow"` }),
    chk('Project files', 'common.xml holds the global error handler named Global_Error_Handler and the sub-flows move-to-error-sub-flow and alert-sub-flow', { in: 'common.xml', has: R`(?=.*<error-handler\s+name="Global_Error_Handler")(?=.*<sub-flow\s+name="move-to-error-sub-flow")(?=.*<sub-flow\s+name="alert-sub-flow")` }),
    chk('Project files', 'config.yaml has an ftp block with host, port, user, passive, transferMode, inDir, doneDir and errorDir', { in: 'config.yaml', has: R`ftp:${keys('host', 'port', 'user', 'passive', 'transferMode', 'inDir', 'doneDir', 'errorDir')}` }),
    chk('Global configuration', 'The FTP connection takes host, port and username from ftp.host, ftp.port and ftp.user', { in: 'global.xml', has: at('ftp:connection', { host: pr('ftp.host'), port: pr('ftp.port'), username: pr('ftp.user') }) }),
    chk('Global configuration', 'The password is a secure property (secure::ftp.password)', { in: 'global.xml', has: at('ftp:connection', { password: pr('secure::ftp.password') }) }),
    chk('Global configuration', 'Passive mode and binary transfer come from ftp.passive and ftp.transferMode', { in: 'global.xml', has: at('ftp:connection', { passive: pr('ftp.passive'), transferMode: pr('ftp.transferMode') }) }),
    chk('Global configuration', 'The FTP connection has a reconnection strategy with frequency and count', { in: 'global.xml', has: R`<reconnect\s(?=[^>]*frequency=)(?=[^>]*count=)` }),
    chk('Global configuration', 'The configuration element sets defaultErrorHandler-ref to Global_Error_Handler', { in: 'global.xml', has: R`<configuration[^>]*defaultErrorHandler-ref="Global_Error_Handler"` }),
    chk('Flow pos-export-flow', 'pos-export-flow listens on ftp.inDir for *.zip files and moves handled files to ftp.doneDir', { flow: 'pos-export-flow', has: R`${at('ftp:listener', { directory: pr('ftp.inDir'), moveToDirectory: pr('ftp.doneDir') })}.*filenamePattern="\*\.zip"` }),
    chk('Flow pos-export-flow', 'The listener polls with a fixed-frequency scheduling strategy taken from ftp.pollMillis', { flow: 'pos-export-flow', has: R`<fixed-frequency[^>]*frequency="${pr('ftp.pollMillis')}"` }),
    chk('Flow pos-export-flow', 'pos-export-flow stores the file name in the variable zipName and calls check-zip-name-sub-flow, extract-receipts-sub-flow and count-receipts-sub-flow', { flow: 'pos-export-flow', has: R`variableName="zipName".*<flow-ref\s+name="check-zip-name-sub-flow".*<flow-ref\s+name="extract-receipts-sub-flow".*<flow-ref\s+name="count-receipts-sub-flow"` }),
    chk('Flow missing-stores-flow', 'missing-stores-flow runs on a cron scheduler (pos.checkCron) and lists the done folder with ftp:list', { flow: 'missing-stores-flow', has: R`<cron[^>]*expression="${pr('pos.checkCron')}".*<ftp:list` }),
    chk('Flow missing-stores-flow', 'It compares the number of zips with pos.expectedStores in a choice and logs a WARN when stores are missing', { flow: 'missing-stores-flow', has: R`<choice.*pos\.expectedStores.*level="WARN"` }),
    chk('Sub-flows', 'extract-receipts-sub-flow extracts the zip with compression:extract and a zip-extractor', { flow: 'extract-receipts-sub-flow', has: R`<compression:extract.*<compression:zip-extractor` }),
    chk('Sub-flows', 'count-receipts-sub-flow counts the receipts in a DataWeave transform and logs the count with the correlationId', { flow: 'count-receipts-sub-flow', has: R`<ee:transform.*sizeOf.*<logger[^>]*correlationId` }),
    chk('Sub-flows', 'move-to-error-sub-flow moves the zip to ftp.errorDir with ftp:move', { flow: 'move-to-error-sub-flow', has: R`<ftp:move[^>]*targetPath="${pr('ftp.errorDir')}"` }),
    chk('Sub-flows', 'check-zip-name-sub-flow tests the name store-NNN-yyyyMMdd.zip in a choice and raises APP:BAD_ZIP_NAME', { flow: 'check-zip-name-sub-flow', has: R`<choice.*matches.*<raise-error[^>]*type="APP:BAD_ZIP_NAME"` }),
    chk('Failure scenarios', 'Failure, broken zip: pos-export-flow handles COMPRESSION:INVALID_ARCHIVE with on-error-continue, logs a WARN with the file name and calls move-to-error-sub-flow', { flow: 'pos-export-flow', has: R`<on-error-continue[^>]*type="[^"]*COMPRESSION:INVALID_ARCHIVE[^"]*"(?:(?!</on-error-continue>).)*level="WARN"(?:(?!</on-error-continue>).)*zipName(?:(?!</on-error-continue>).)*<flow-ref\s+name="move-to-error-sub-flow"` }),
    chk('Failure scenarios', 'Failure, wrong file name: the same handler also covers the custom error APP:BAD_ZIP_NAME', { flow: 'pos-export-flow', has: R`<on-error-continue[^>]*type="[^"]*APP:BAD_ZIP_NAME` }),
    chk('Failure scenarios', 'Failure, FTP server down: Global_Error_Handler handles FTP:CONNECTIVITY with on-error-continue, logs at ERROR and calls alert-sub-flow', { in: 'common.xml', has: R`<on-error-continue[^>]*type="[^"]*FTP:CONNECTIVITY[^"]*"(?:(?!</on-error-continue>).)*level="ERROR"(?:(?!</on-error-continue>).)*<flow-ref\s+name="alert-sub-flow"` }),
    chk('Failure scenarios', 'Failure, file still being written: Global_Error_Handler skips the file on FTP:FILE_LOCK with a WARN', { in: 'common.xml', has: R`<on-error-continue[^>]*type="[^"]*FTP:FILE_LOCK[^"]*"(?:(?!</on-error-continue>).)*level="WARN"` }),
    chk('Failure scenarios', 'Failure, anything else: a last on-error-propagate for ANY logs the error', { in: 'common.xml', has: R`<on-error-propagate[^>]*type="ANY"(?:(?!</on-error-propagate>).)*<logger` }),
    chk('Properties', 'config.yaml sets transferMode to BINARY and passive to true', { in: 'config.yaml', has: R`(?=.*transferMode:\s*"?BINARY"?)(?=.*passive:\s*"?true"?)` }),
    chk('Properties', 'config.yaml has a pos block with expectedStores (40) and checkCron, and pollMillis of 300000', { in: 'config.yaml', has: R`(?=.*expectedStores:\s*"?40"?)(?=.*checkCron:)(?=.*pollMillis:\s*"?300000"?)` }),
  ],
}

const STARTED = `

<flow name="app-started-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="86400000" startDelay="1000" /></scheduling-strategy></scheduler>
  <logger level="INFO" message="#['Application started, properties loaded from config.yaml']" />
</flow>`
const PROPS = T`
<configuration-properties file="config.yaml" />
<secure-properties:config name="Secure_Props" file="secure.yaml" key="@{mule.key}" />
<configuration defaultErrorHandler-ref="Global_Error_Handler" />
`
const LISTENER = T`
<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="@{http.port}" />
</http:listener-config>
`

// ---------------------------------------------------------------- Azure Blob: customer export
const blobGlobal = PROPS + LISTENER + T`
<http:request-config name="Customer_Blob_Config" responseTimeout="@{blob.timeout}">
  <http:request-connection protocol="HTTPS" host="@{blob.account}.blob.core.windows.net" port="443" />
</http:request-config>

<db:config name="CRM_DB_Config">
  <db:my-sql-connection host="@{crm.host}" port="@{crm.port}" user="@{crm.user}" password="@{secure::crm.password}" database="@{crm.database}">
    <reconnection><reconnect frequency="@{crm.reconnect.frequency}" count="@{crm.reconnect.count}" /></reconnection>
    <db:pooling-profile maxPoolSize="@{crm.pool.max}" />
  </db:my-sql-connection>
</db:config>

<http:request-config name="Vault_Config" responseTimeout="@{kv.timeout}">
  <http:request-connection protocol="HTTPS" host="@{kv.name}.vault.azure.net" port="443" />
</http:request-config>` + STARTED

const blobMain = T`
<flow name="customer-export-flow">
  <scheduler><scheduling-strategy><cron expression="@{export.cron}" timeZone="UTC" /></scheduling-strategy></scheduler>
  <flow-ref name="run-export-sub-flow" />
</flow>

<flow name="customer-export-rerun-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/exports/run" allowedMethods="POST">
    <http:response statusCode="#[vars.httpStatus default 202]" />
    <http:error-response statusCode="#[vars.httpStatus default 500]" />
  </http:listener>
  <flow-ref name="run-export-sub-flow" />
  <set-variable variableName="httpStatus" value="202" />
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ status: "exported", file: vars.blobName }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>

<sub-flow name="run-export-sub-flow">
  <flow-ref name="get-sas-sub-flow" />
  <flow-ref name="select-changed-customers-sub-flow" />
  <flow-ref name="split-rows-sub-flow" />
  <flow-ref name="upload-good-sub-flow" />
  <flow-ref name="upload-rejects-sub-flow" />
  <flow-ref name="log-outcome-sub-flow" />
</sub-flow>

<sub-flow name="select-changed-customers-sub-flow">
  <db:select config-ref="CRM_DB_Config" queryTimeout="@{crm.queryTimeout}" queryTimeoutUnit="SECONDS">
    <db:sql>SELECT customer_id, name, email FROM customers WHERE changed_at >= NOW() - INTERVAL 1 DAY</db:sql>
  </db:select>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <raise-error type="APP:NO_CHANGES" description="No customer changed since yesterday" />
    </when>
  </choice>
</sub-flow>

<sub-flow name="split-rows-sub-flow">
  <ee:transform doc:name="Good rows and rejects">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
var valid = (r) -> r.email matches /[^@\s]+@[^@\s]+\.[a-z]{2,}/
---
{
  good: payload filter valid($),
  rejected: payload filter !valid($) map ($ ++ { reason: "email is not valid" })
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <set-variable variableName="rejected" value="#[payload.rejected]" />
</sub-flow>`

const blobCommon = T`
<sub-flow name="get-sas-sub-flow">
  <until-successful maxRetries="@{kv.retry.count}" millisBetweenRetries="@{kv.retry.interval}">
    <http:request config-ref="Vault_Config" method="GET" path="/secrets/@{kv.secret.name}">
      <http:query-params>#[{ "api-version": "7.4" }]</http:query-params>
    </http:request>
  </until-successful>
  <set-variable variableName="sas" value="#[payload.value]" />
</sub-flow>

<sub-flow name="upload-good-sub-flow">
  <set-variable variableName="blobName" value="#[p('blob.prefix') ++ '/customers-' ++ (now() as String {format: 'yyyy-MM-dd'}) ++ '.csv']" />
  <try>
    <http:request config-ref="Customer_Blob_Config" method="PUT" path="#['/@{blob.container}/' ++ vars.blobName ++ '?' ++ vars.sas]">
      <http:headers>#[{ "x-ms-blob-type": "BlockBlob", "x-ms-version": "2022-11-02", "Content-Type": "text/csv" }]</http:headers>
      <http:body>#[write(payload.good, "application/csv")]</http:body>
    </http:request>
    <error-handler>
      <on-error-propagate type="HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:FORBIDDEN, HTTP:SERVICE_UNAVAILABLE">
        <logger level="ERROR" message="#['[$(correlationId)] Blob upload failed, nothing half written is read by the data team: $(error.description)']" />
        <raise-error type="APP:BLOB_UPLOAD_FAILED" description="The upload to Blob Storage failed" />
      </on-error-propagate>
    </error-handler>
  </try>
</sub-flow>

<sub-flow name="upload-rejects-sub-flow">
  <choice>
    <when expression="#[sizeOf(vars.rejected) > 0]">
      <http:request config-ref="Customer_Blob_Config" method="PUT"
          path="#['/@{blob.container}/' ++ p('blob.prefix') ++ '/rejects/customers-' ++ (now() as String {format: 'yyyy-MM-dd'}) ++ '-rejects.csv?' ++ vars.sas]">
        <http:headers>#[{ "x-ms-blob-type": "BlockBlob", "x-ms-version": "2022-11-02", "Content-Type": "text/csv" }]</http:headers>
        <http:body>#[write(vars.rejected, "application/csv")]</http:body>
      </http:request>
    </when>
  </choice>
</sub-flow>

<sub-flow name="log-outcome-sub-flow">
  <logger level="INFO" message="#['[$(correlationId)] Exported to $(vars.blobName), rejected $(sizeOf(vars.rejected)) rows']" />
</sub-flow>

<error-handler name="Global_Error_Handler">
  <on-error-continue type="APP:NO_CHANGES">
    <logger level="INFO" message="#['[$(correlationId)] ' ++ error.description ++ ', nothing uploaded']" />
  </on-error-continue>
  <on-error-propagate type="HTTP:FORBIDDEN, HTTP:UNAUTHORIZED, MULE:RETRY_EXHAUSTED" when="#[(error.description contains '(403)') or (error.description contains '(401)')]">
    <logger level="ERROR" message="#['[$(correlationId)] Key Vault refused the read: $(error.description)']" />
  </on-error-propagate>
  <on-error-propagate type="MULE:RETRY_EXHAUSTED, HTTP:CONNECTIVITY, HTTP:TIMEOUT">
    <logger level="ERROR" message="#['[$(correlationId)] Key Vault is not reachable: $(error.description)']" />
  </on-error-propagate>
  <on-error-propagate type="DB:CONNECTIVITY">
    <logger level="ERROR" message="#['[$(correlationId)] CRM database is down: $(error.description)']" />
  </on-error-propagate>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#['[$(correlationId)] Export failed $(error.errorType): $(error.description)']" />
  </on-error-propagate>
</error-handler>`

const blobYaml = `http:
  port: "8081"
blob:
  account: "brightmartexports"
  timeout: "20000"
  container: "customer-exports"
  prefix: "daily"
crm:
  host: "crm-db.brightmart.example"
  port: "3306"
  user: "svc_export"
  database: "crm"
  queryTimeout: "60"
  pool:
    max: "5"
  reconnect:
    frequency: "5000"
    count: "3"
kv:
  name: "brightmart-kv"
  secret:
    name: "customer-export-sas"
  timeout: "10000"
  retry:
    count: "3"
    interval: "3000"
export:
  cron: "0 0 2 * * ?"
`

const BLOB = {
  brief:
    'The CRM team wants the customers that changed each day in Azure Blob Storage, so the data team can load them. The export runs every night at 02:00 UTC and can also be started by hand with POST /exports/run. Select the changed customers from the CRM database, split them into good rows and rejected rows (an email that is not valid is rejected), and upload one CSV blob of good rows under daily/ named with the date. Rejected rows with the reason go to a rejects blob under daily/rejects/. The SAS token comes from the Key Vault on every run and never from a property. Nothing is uploaded when no customer changed. If the vault refuses, the vault or the database is down, or the upload fails, the run fails loudly with a log line, so the error count rises. Split the work over a global file, a main file, a common file with the global error handler and config.yaml.',
  fixedFiles: {
    'src/main/mule/global.xml': mule(['http', 'db', 'secure-properties'], blobGlobal),
    'src/main/mule/customer-export-sys-api.xml': mule(['http', 'db', 'ee'], blobMain),
    'src/main/mule/common.xml': mule(['http'], blobCommon),
    'src/main/resources/config.yaml': blobYaml,
  },
  checks: [
    chk('Project files', 'global.xml holds configuration-properties for config.yaml and the three connector configs: Azure Blob (an http:request-config named Customer_Blob_Config), CRM database (db:config) and the Key Vault (http:request-config named Vault_Config)', { in: 'global.xml', has: R`<configuration-properties[^>]*config\.yaml(?=.*<http:request-config[^>]*name="Customer_Blob_Config")(?=.*<db:config)(?=.*<http:request-config[^>]*name="Vault_Config")` }),
    chk('Project files', 'customer-export-sys-api.xml holds the flows customer-export-flow and customer-export-rerun-flow', { in: 'customer-export-sys-api.xml', has: R`(?=.*<flow\s+name="customer-export-flow")(?=.*<flow\s+name="customer-export-rerun-flow")` }),
    chk('Project files', 'common.xml holds the shared sub-flows and the global error handler Global_Error_Handler', { in: 'common.xml', has: R`(?=.*<sub-flow\s)(?=.*<error-handler\s+name="Global_Error_Handler")` }),
    chk('Project files', 'config.yaml has blob (account, container, prefix), crm (host, user, queryTimeout), kv (name, timeout, retry) and export (cron) blocks', { in: 'config.yaml', has: keys('blob', 'account', 'container', 'prefix', 'crm', 'host', 'user', 'queryTimeout', 'kv', 'timeout', 'retry', 'export', 'cron') }),
    chk('Global configuration', 'The Blob config connects over HTTPS to the host blob.account plus .blob.core.windows.net with a responseTimeout from blob.timeout; the SAS is never a property', { in: 'global.xml', has: R`<http:request-config(?=[^>]*name="Customer_Blob_Config")[^>]*responseTimeout="${pr('blob.timeout')}".*?<http:request-connection[^>]*protocol="HTTPS"[^>]*host="${pr('blob.account')}\.blob\.core\.windows\.net"` }),
    chk('Global configuration', 'The CRM database connection uses crm.host, crm.user and the secure password secure::crm.password', { in: 'global.xml', has: at('db:my-sql-connection', { host: pr('crm.host'), user: pr('crm.user'), password: pr('secure::crm.password') }) }),
    chk('Global configuration', 'The CRM connection has a pooling profile (maxPoolSize from crm.pool.max) and a reconnection strategy', { in: 'global.xml', has: R`(?=.*<db:pooling-profile[^>]*maxPoolSize="${pr('crm.pool.max')}")(?=.*<reconnect\s)` }),
    chk('Global configuration', 'The Key Vault request config uses the host from kv.name (.vault.azure.net) over HTTPS with a responseTimeout from kv.timeout', { in: 'global.xml', has: R`<http:request-config[^>]*responseTimeout="${pr('kv.timeout')}".*<http:request-connection[^>]*protocol="HTTPS"[^>]*host="${pr('kv.name')}\.vault\.azure\.net"` }),
    chk('Global configuration', 'The configuration element sets defaultErrorHandler-ref to Global_Error_Handler and an HTTP listener config exists', { in: 'global.xml', has: R`(?=.*<configuration[^>]*defaultErrorHandler-ref="Global_Error_Handler")(?=.*<http:listener-config)` }),
    chk('Flow customer-export-flow', 'customer-export-flow starts on a scheduler with a cron expression from export.cron in UTC and calls run-export-sub-flow', { flow: 'customer-export-flow', has: R`<cron[^>]*expression="${pr('export.cron')}"[^>]*timeZone="UTC".*<flow-ref\s+name="run-export-sub-flow"` }),
    chk('Flow customer-export-rerun-flow', 'customer-export-rerun-flow has an HTTP listener for POST /exports/run and calls run-export-sub-flow', { flow: 'customer-export-rerun-flow', has: R`<http:listener(?=[^>]*path="/exports/run")(?=[^>]*allowedMethods="POST").*<flow-ref\s+name="run-export-sub-flow"` }),
    chk('Sub-flows', 'run-export-sub-flow calls get-sas-sub-flow, select-changed-customers-sub-flow, split-rows-sub-flow, upload-good-sub-flow, upload-rejects-sub-flow and log-outcome-sub-flow in that order', { flow: 'run-export-sub-flow', has: R`get-sas-sub-flow.*select-changed-customers-sub-flow.*split-rows-sub-flow.*upload-good-sub-flow.*upload-rejects-sub-flow.*log-outcome-sub-flow` }),
    chk('Sub-flows', 'get-sas-sub-flow reads the secret by name (kv.secret.name, no version) from the vault and keeps the value in the variable sas', { flow: 'get-sas-sub-flow', has: R`<http:request[^>]*path="/secrets/${pr('kv.secret.name')}".*variableName="sas"`, not: R`/secrets/[^"/]+/[0-9a-f]{8,}` }),
    chk('Sub-flows', 'select-changed-customers-sub-flow runs a db:select on customers with the time limit crm.queryTimeout', { flow: 'select-changed-customers-sub-flow', has: R`<db:select[^>]*queryTimeout="${pr('crm.queryTimeout')}".*FROM customers` }),
    chk('Sub-flows', 'split-rows-sub-flow splits good and rejected rows in a DataWeave transform, rejected rows get a reason, and keeps them in the variable rejected', { flow: 'split-rows-sub-flow', has: R`<ee:transform.*good.*rejected.*reason.*variableName="rejected"` }),
    chk('Sub-flows', 'upload-good-sub-flow uploads one CSV with a PUT request into the container blob.container, the blob name built from blob.prefix and the date, the SAS taken from the variable sas and the header x-ms-blob-type BlockBlob', { flow: 'upload-good-sub-flow', has: R`(?=.*<http:request[^>]*method="PUT"[^>]*${pr('blob.container')})(?=.*blob\.prefix.*(?:now\(\)|yyyy))(?=.*vars\.sas)(?=.*x-ms-blob-type.*BlockBlob)` }),
    chk('Sub-flows', 'upload-rejects-sub-flow uploads the rejected rows to a blob under rejects/ with a PUT request, only when there are some (choice)', { flow: 'upload-rejects-sub-flow', has: R`<choice.*<http:request[^>]*method="PUT".*rejects/` }),
    chk('Sub-flows', 'log-outcome-sub-flow logs the correlationId, the blob name and the number of rejected rows', { flow: 'log-outcome-sub-flow', has: R`<logger.*correlationId.*blobName.*rejected` }),
    chk('Failure scenarios', 'Failure, vault refuses: Global_Error_Handler has an on-error-propagate for HTTP:FORBIDDEN and HTTP:UNAUTHORIZED that logs at ERROR, no fallback value', { in: 'common.xml', has: R`<on-error-propagate[^>]*type="[^"]*HTTP:FORBIDDEN[^"]*"(?:(?!</on-error-propagate>).)*level="ERROR"` }),
    chk('Failure scenarios', 'Failure, vault down or slow: get-sas-sub-flow retries with until-successful (maxRetries from kv.retry.count) and the handler logs MULE:RETRY_EXHAUSTED or HTTP:TIMEOUT', { in: 'common.xml', has: R`(?=.*<until-successful[^>]*maxRetries="${pr('kv.retry.count')}")(?=.*<on-error-propagate[^>]*type="[^"]*(?:MULE:RETRY_EXHAUSTED|HTTP:TIMEOUT))` }),
    chk('Failure scenarios', 'Failure, CRM database down: the handler has an on-error-propagate for DB:CONNECTIVITY that logs at ERROR', { in: 'common.xml', has: R`<on-error-propagate[^>]*type="[^"]*DB:CONNECTIVITY[^"]*"(?:(?!</on-error-propagate>).)*level="ERROR"` }),
    chk('Failure scenarios', 'Failure, no customer changed: select-changed-customers-sub-flow raises APP:NO_CHANGES and the handler continues with an INFO log and uploads nothing', { has: R`<raise-error[^>]*type="APP:NO_CHANGES"(?=.*<on-error-continue[^>]*type="[^"]*APP:NO_CHANGES)` }),
    chk('Failure scenarios', 'Failure, upload fails: the upload sits in a try whose on-error-propagate handles HTTP:CONNECTIVITY, logs at ERROR that the blob upload failed and raises APP:BLOB_UPLOAD_FAILED', { in: 'common.xml', has: R`<on-error-propagate[^>]*type="[^"]*HTTP:CONNECTIVITY[^"]*"(?:(?!</on-error-propagate>).)*level="ERROR"(?:(?!</on-error-propagate>).)*Blob upload failed(?:(?!</on-error-propagate>).)*<raise-error[^>]*APP:BLOB_UPLOAD_FAILED` }),
    chk('Properties', 'config.yaml sets the nightly cron export.cron to 0 0 2 * * ? and the container and prefix daily', { in: 'config.yaml', has: R`(?=.*cron:\s*"0 0 2 \* \* \?")(?=.*prefix:\s*"?daily"?)` }),
    chk('Properties', 'config.yaml holds no SAS: there is no key named sas, sasToken or token', { in: 'config.yaml', has: 'kv:', not: R`\b(?:sas|sasToken|token)\s*:` }),
  ],
}

// ---------------------------------------------------------------- Azure Files: scanner share sync
const filesGlobal = PROPS + T`
<http:request-config name="Files_REST" responseTimeout="@{share.timeout}">
  <http:request-connection protocol="HTTPS" host="@{share.account}.file.core.windows.net" port="443" />
</http:request-config>

<os:object-store name="Handled_Scans" persistent="true" entryTtl="@{share.handledTtlDays}" entryTtlUnit="DAYS" />` + STARTED

const filesPicks = T`
<flow name="picks-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="@{share.picksMillis}" /></scheduling-strategy></scheduler>
  <flow-ref name="build-picks-sub-flow" />
  <http:request config-ref="Files_REST" method="PUT" path="/@{share.name}/@{share.picksDir}/picks.csv@{secure::share.sas}">
    <http:headers>#[{ "x-ms-type": "file", "x-ms-version": "2022-11-02" }]</http:headers>
  </http:request>
  <logger level="INFO" message="#['[$(correlationId)] Pick list written to @{share.picksDir}']" />
</flow>

<sub-flow name="build-picks-sub-flow">
  <ee:transform doc:name="Pick list">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
[{ bin: "A-01-03", sku: "H-100", pick: 4 }, { bin: "A-02-11", sku: "H-200", pick: 1 }]]]></ee:set-payload></ee:message>
  </ee:transform>
</sub-flow>`

const filesScans = T`
<flow name="scans-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="@{share.scanMillis}" /></scheduling-strategy></scheduler>
  <flow-ref name="list-scans-sub-flow" />
  <foreach collection="#[payload.EnumerationResults.Entries.*File]">
    <set-variable variableName="scan" value="#[payload.Name]" />
    <try>
      <flow-ref name="process-scan-sub-flow" />
      <error-handler>
        <on-error-continue type="EXPRESSION, APP:BAD_SCAN">
          <logger level="WARN" message="#['[$(correlationId)] Scan file $(vars.scan) does not parse: $(error.description)']" />
          <flow-ref name="quarantine-scan-sub-flow" />
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>
</flow>

<sub-flow name="list-scans-sub-flow">
  <http:request config-ref="Files_REST" method="GET" path="/@{share.name}/@{share.scansDir}@{secure::share.sas}&amp;restype=directory&amp;comp=list" />
</sub-flow>

<sub-flow name="process-scan-sub-flow">
  <os:contains key="#[vars.scan]" objectStore="Handled_Scans" target="seen" />
  <choice>
    <when expression="#[!(vars.seen default false)]">
      <http:request config-ref="Files_REST" method="GET" path="/@{share.name}/@{share.scansDir}/#[vars.scan]@{secure::share.sas}" />
      <ee:transform doc:name="Counts">
        <ee:message><ee:set-payload><![CDATA[%dw 2.0
input payload application/csv
output application/json
---
payload map (l) -> { bin: l.bin, sku: l.sku, counted: l.counted as Number }]]></ee:set-payload></ee:message>
      </ee:transform>
      <logger level="INFO" message="#['[$(correlationId)] Booked $(sizeOf(payload)) bin counts from $(vars.scan)']" />
      <os:store key="#[vars.scan]" objectStore="Handled_Scans"><os:value>#[true]</os:value></os:store>
    </when>
    <otherwise>
      <logger level="DEBUG" message="#['Scan file $(vars.scan) was handled before, skipped']" />
    </otherwise>
  </choice>
</sub-flow>`

const filesCommon = T`
<sub-flow name="quarantine-scan-sub-flow">
  <http:request config-ref="Files_REST" method="PUT" path="/@{share.name}/@{share.errorDir}/#[vars.scan]@{secure::share.sas}" />
</sub-flow>

<sub-flow name="alert-sub-flow">
  <logger level="ERROR" category="alert.scanners" message="#['[$(correlationId)] ALERT $(error.errorType): $(error.description)']" />
</sub-flow>

<error-handler name="Global_Error_Handler">
  <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
    <logger level="WARN" message="#['[$(correlationId)] Azure Files is not reachable, the next run tries again']" />
  </on-error-continue>
  <on-error-propagate type="HTTP:FORBIDDEN, HTTP:UNAUTHORIZED">
    <logger level="ERROR" message="#['[$(correlationId)] The SAS is expired or has no permission: $(error.description)']" />
    <flow-ref name="alert-sub-flow" />
  </on-error-propagate>
  <on-error-continue type="HTTP:NOT_FOUND">
    <logger level="WARN" message="#['[$(correlationId)] The share or the directory does not exist: $(error.description)']" />
  </on-error-continue>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#['[$(correlationId)] Unexpected $(error.errorType): $(error.description)']" />
  </on-error-propagate>
</error-handler>`

const filesYaml = `http:
  port: "8081"
share:
  account: "brightmartwarehouse"
  name: "scanner-files"
  picksDir: "picks"
  scansDir: "scans"
  errorDir: "errors"
  timeout: "15000"
  picksMillis: "900000"
  scanMillis: "60000"
  handledTtlDays: "30"
`

const FILES = {
  brief:
    'The new handheld scanners in DUB-1 work with files on an Azure file share. Two flows serve them. The first writes a pick list into picks every 15 minutes. The second looks for new scan files in scans every minute, reads each one and books the bin counts (bin,sku,counted, counted is a whole number). It remembers the files it handled in a persistent object store, because the SAS has no Delete permission. A scan file that does not parse must not stop the run: warn with the file name, keep a copy in errors and do not book it. Handle an unreachable share, an expired SAS (403) and a missing directory (404) in the global error handler. The account, share, directories and SAS come from properties and the SAS is secure. Use a global file, a file for each flow, a common file and config.yaml.',
  fixedFiles: {
    'src/main/mule/global.xml': mule(['http', 'os', 'secure-properties'], filesGlobal),
    'src/main/mule/picks.xml': mule(['http', 'ee'], filesPicks),
    'src/main/mule/scans.xml': mule(['http', 'os', 'ee'], filesScans),
    'src/main/mule/common.xml': mule([], filesCommon),
    'src/main/resources/config.yaml': filesYaml,
  },
  checks: [
    chk('Project files', 'global.xml holds configuration-properties for config.yaml, the REST connection to Azure Files (http:request-config) and the object store', { in: 'global.xml', has: R`<configuration-properties[^>]*config\.yaml(?=.*<http:request-config)(?=.*<os:object-store)` }),
    chk('Project files', 'picks.xml holds the flow picks-flow and scans.xml holds the flow scans-flow', { has: R`(?=.*<flow\s+name="picks-flow")(?=.*<flow\s+name="scans-flow")` }),
    chk('Project files', 'picks.xml contains picks-flow', { in: 'picks.xml', has: R`<flow\s+name="picks-flow"` }),
    chk('Project files', 'scans.xml contains scans-flow', { in: 'scans.xml', has: R`<flow\s+name="scans-flow"` }),
    chk('Project files', 'common.xml holds the global error handler Global_Error_Handler and the sub-flow quarantine-scan-sub-flow', { in: 'common.xml', has: R`(?=.*<error-handler\s+name="Global_Error_Handler")(?=.*<sub-flow\s+name="quarantine-scan-sub-flow")` }),
    chk('Project files', 'config.yaml has a share block with account, name, picksDir, scansDir, errorDir and timeout', { in: 'config.yaml', has: R`share:${keys('account', 'name', 'picksDir', 'scansDir', 'errorDir', 'timeout')}` }),
    chk('Global configuration', 'Files_REST connects over HTTPS to the host share.account plus .file.core.windows.net with a responseTimeout from share.timeout', { in: 'global.xml', has: R`<http:request-config[^>]*responseTimeout="${pr('share.timeout')}".*<http:request-connection[^>]*protocol="HTTPS"[^>]*host="${pr('share.account')}\.file\.core\.windows\.net"` }),
    chk('Global configuration', 'The object store Handled_Scans is persistent', { in: 'global.xml', has: R`<os:object-store(?=[^>]*name="Handled_Scans")(?=[^>]*persistent="true")` }),
    chk('Global configuration', 'The configuration element sets defaultErrorHandler-ref to Global_Error_Handler and a secure-properties:config is declared', { in: 'global.xml', has: R`(?=.*<configuration[^>]*defaultErrorHandler-ref="Global_Error_Handler")(?=.*<secure-properties:config)` }),
    chk('Flow picks-flow', 'picks-flow runs on a scheduler (share.picksMillis), builds the pick list with build-picks-sub-flow and writes picks.csv into share.picksDir with an HTTP PUT', { flow: 'picks-flow', has: R`<scheduler.*<flow-ref\s+name="build-picks-sub-flow".*<http:request[^>]*method="PUT"[^>]*share\.picksDir[^>]*picks\.csv` }),
    chk('Flow picks-flow', 'The PUT request sends the secure SAS (secure::share.sas) and the header x-ms-version', { flow: 'picks-flow', has: R`<http:request.*secure::share\.sas.*x-ms-version` }),
    chk('Flow scans-flow', 'scans-flow runs every minute from a scheduler (share.scanMillis) and lists the scans directory with list-scans-sub-flow', { flow: 'scans-flow', has: R`<fixed-frequency[^>]*frequency="${pr('share.scanMillis')}".*<flow-ref\s+name="list-scans-sub-flow"` }),
    chk('Flow scans-flow', 'scans-flow goes through the listed files with a foreach, keeps the name in the variable scan and calls process-scan-sub-flow inside a try', { flow: 'scans-flow', has: R`<foreach.*variableName="scan".*<try.*<flow-ref\s+name="process-scan-sub-flow"` }),
    chk('Sub-flows', 'list-scans-sub-flow lists the files of share.scansDir with comp=list and restype=directory', { flow: 'list-scans-sub-flow', has: R`share\.scansDir.*comp=list` }),
    chk('Sub-flows', 'process-scan-sub-flow checks the object store (os:contains), reads the file, books counts with counted as Number and stores the name (os:store)', { flow: 'process-scan-sub-flow', has: R`<os:contains.*<choice.*counted\s*:\s*[^,}]*as\s+Number.*<os:store` }),
    chk('Sub-flows', 'quarantine-scan-sub-flow copies the file into share.errorDir with a PUT request', { flow: 'quarantine-scan-sub-flow', has: R`<http:request[^>]*method="PUT"[^>]*share\.errorDir` }),
    chk('Sub-flows', 'build-picks-sub-flow makes the pick list as application/csv', { flow: 'build-picks-sub-flow', has: R`output application/csv` }),
    chk('Failure scenarios', 'Failure, bad scan file: the try in scans-flow has an on-error-continue (EXPRESSION or APP:BAD_SCAN) that logs a WARN with the file name and calls quarantine-scan-sub-flow', { flow: 'scans-flow', has: R`<on-error-continue[^>]*type="[^"]*EXPRESSION[^"]*"(?:(?!</on-error-continue>).)*level="WARN"(?:(?!</on-error-continue>).)*vars\.scan(?:(?!</on-error-continue>).)*<flow-ref\s+name="quarantine-scan-sub-flow"` }),
    chk('Failure scenarios', 'Failure, share unreachable: Global_Error_Handler continues on HTTP:CONNECTIVITY and HTTP:TIMEOUT with a WARN log', { in: 'common.xml', has: R`<on-error-continue[^>]*type="[^"]*HTTP:CONNECTIVITY[^"]*HTTP:TIMEOUT|<on-error-continue[^>]*type="[^"]*HTTP:TIMEOUT[^"]*HTTP:CONNECTIVITY` }),
    chk('Failure scenarios', 'Failure, SAS expired or no permission: the handler propagates HTTP:FORBIDDEN (and HTTP:UNAUTHORIZED) after logging at ERROR and calling alert-sub-flow', { in: 'common.xml', has: R`<on-error-propagate[^>]*type="[^"]*HTTP:FORBIDDEN[^"]*"(?:(?!</on-error-propagate>).)*level="ERROR"(?:(?!</on-error-propagate>).)*<flow-ref\s+name="alert-sub-flow"` }),
    chk('Failure scenarios', 'Failure, directory missing: the handler continues on HTTP:NOT_FOUND with a WARN log', { in: 'common.xml', has: R`<on-error-continue[^>]*type="[^"]*HTTP:NOT_FOUND[^"]*"(?:(?!</on-error-continue>).)*level="WARN"` }),
    chk('Properties', 'config.yaml sets the scan poll scanMillis to 60000 and the pick list picksMillis to 900000', { in: 'config.yaml', has: R`(?=.*scanMillis:\s*"?60000"?)(?=.*picksMillis:\s*"?900000"?)` }),
    chk('Properties', 'config.yaml sets how long handled scans are remembered (handledTtlDays) and holds no SAS key', { in: 'config.yaml', has: R`handledTtlDays:`, not: R`\bsas\s*:` }),
  ],
}

// ---------------------------------------------------------------- Key Vault: order history sync
const kvGlobal = PROPS + LISTENER + T`
<http:request-config name="Vault_Config" responseTimeout="@{kv.timeout}">
  <http:request-connection protocol="HTTPS" host="@{kv.name}.vault.azure.net" port="443" />
</http:request-config>

<http:request-config name="Login_Config" responseTimeout="@{kv.timeout}">
  <http:request-connection protocol="HTTPS" host="login.microsoftonline.com" port="443" />
</http:request-config>

<db:config name="History_DB_Config">
  <db:mssql-connection host="@{db.host}" port="@{db.port}" databaseName="@{db.name}" user="@{db.user}" password="#[vars.dbPassword]">
    <db:pooling-profile maxPoolSize="@{db.pool.max}" />
  </db:mssql-connection>
</db:config>` + STARTED

const kvMain = T`
<flow name="history-sync-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="@{sync.millis}" /></scheduling-strategy></scheduler>
  <flow-ref name="get-token-sub-flow" />
  <flow-ref name="read-secret-sub-flow" />
  <flow-ref name="copy-orders-sub-flow" />
  <flow-ref name="log-outcome-sub-flow" />
</flow>

<flow name="vault-health-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/health" allowedMethods="GET">
    <http:response statusCode="#[vars.httpStatus default 200]" />
    <http:error-response statusCode="#[vars.httpStatus default 500]" />
  </http:listener>
  <flow-ref name="get-token-sub-flow" />
  <flow-ref name="read-secret-sub-flow" />
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ vault: "reachable", secret: "readable" }]]></ee:set-payload></ee:message>
  </ee:transform>
  <error-handler>
    <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:FORBIDDEN, HTTP:UNAUTHORIZED, MULE:RETRY_EXHAUSTED">
      <set-variable variableName="httpStatus" value="503" />
      <ee:transform>
        <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ vault: "not available", reason: error.errorType.identifier }]]></ee:set-payload></ee:message>
      </ee:transform>
    </on-error-continue>
  </error-handler>
</flow>

<sub-flow name="copy-orders-sub-flow">
  <db:select config-ref="History_DB_Config" queryTimeout="@{db.queryTimeout}" queryTimeoutUnit="SECONDS">
    <db:sql>SELECT order_id, customer_id, total FROM dbo.orders WHERE copied = 0</db:sql>
  </db:select>
  <set-variable variableName="copiedCount" value="#[sizeOf(payload)]" />
  <choice>
    <when expression="#[vars.copiedCount > 0]">
      <db:bulk-insert config-ref="History_DB_Config">
        <db:sql>INSERT INTO dbo.order_history (order_id, customer_id, total) VALUES (:order_id, :customer_id, :total)</db:sql>
        <db:bulk-input-parameters>#[payload]</db:bulk-input-parameters>
      </db:bulk-insert>
    </when>
  </choice>
</sub-flow>`

const kvCommon = T`
<sub-flow name="get-token-sub-flow">
  <http:request config-ref="Login_Config" method="POST" path="/@{kv.tenant}/oauth2/v2.0/token">
    <http:body>#[output application/x-www-form-urlencoded --- { client_id: p('kv.client.id'), client_secret: p('secure::kv.client.secret'), scope: "https://vault.azure.net/.default", grant_type: "client_credentials" }]</http:body>
  </http:request>
  <set-variable variableName="token" value="#[payload.access_token]" />
</sub-flow>

<sub-flow name="read-secret-sub-flow">
  <until-successful maxRetries="@{kv.retry.count}" millisBetweenRetries="@{kv.retry.interval}">
    <http:request config-ref="Vault_Config" method="GET" path="/secrets/@{kv.secret.name}">
      <http:headers>#[{ Authorization: "Bearer " ++ vars.token }]</http:headers>
      <http:query-params>#[{ "api-version": "7.4" }]</http:query-params>
    </http:request>
  </until-successful>
  <set-variable variableName="dbPassword" value="#[payload.value]" />
</sub-flow>

<sub-flow name="log-outcome-sub-flow">
  <logger level="INFO" message="#['[$(correlationId)] Copied $(vars.copiedCount) orders to the history']" />
</sub-flow>

<error-handler name="Global_Error_Handler">
  <on-error-propagate type="HTTP:FORBIDDEN, MULE:RETRY_EXHAUSTED" when="#[error.description contains '(403)']">
    <logger level="ERROR" message="#['[$(correlationId)] Key Vault refused the read with status 403, the version may be disabled: $(error.description)']" />
  </on-error-propagate>
  <on-error-propagate type="HTTP:UNAUTHORIZED, MULE:RETRY_EXHAUSTED" when="#[error.description contains '(401)']">
    <logger level="ERROR" message="#['[$(correlationId)] The app registration was refused, check the client id and the secret: $(error.description)']" />
  </on-error-propagate>
  <on-error-propagate type="HTTP:NOT_FOUND, MULE:RETRY_EXHAUSTED" when="#[error.description contains '(404)']">
    <logger level="ERROR" message="#['[$(correlationId)] The secret does not exist in the vault: $(error.description)']" />
  </on-error-propagate>
  <on-error-propagate type="MULE:RETRY_EXHAUSTED, HTTP:CONNECTIVITY, HTTP:TIMEOUT">
    <logger level="ERROR" message="#['[$(correlationId)] The vault does not answer: $(error.description)']" />
  </on-error-propagate>
  <on-error-propagate type="DB:CONNECTIVITY">
    <logger level="ERROR" message="#['[$(correlationId)] The login svc_order_history was refused, the password may be rotated again: $(error.description)']" />
  </on-error-propagate>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#['[$(correlationId)] Sync failed $(error.errorType): $(error.description)']" />
  </on-error-propagate>
</error-handler>`

const kvYaml = `http:
  port: "8081"
sync:
  millis: "300000"
kv:
  name: "brightmart-kv"
  tenant: "7d1c2f3a-0000-4000-8000-brightmart01"
  timeout: "10000"
  secret:
    name: "svc-order-history-password"
  client:
    id: "5b0c9a44-0000-4000-8000-orderhistory"
  retry:
    count: "3"
    interval: "3000"
db:
  host: "sql-orders.brightmart.example"
  port: "1433"
  name: "OrderHistory"
  user: "svc_order_history"
  queryTimeout: "60"
  pool:
    max: "5"
`

const KV = {
  brief:
    'order-history-sys-api copies new orders into OrderHistory as the login svc_order_history. Security wants the password of that login in the Azure Key Vault, never in the app. Every 5 minutes the app gets a token with its app registration (client id and a secure client secret), reads the secret by name without a version, so a rotation needs no redeploy, opens the database with that password and copies the orders not copied yet. If the vault answers 403 because the current version is disabled, the app must fail loudly: log the status and let the error propagate so the error count rises, with no fallback to an old value. The same holds for a refused app registration, a missing secret, a silent vault and a refused login. GET /health tells operations whether the vault can be read. Hosts and names are properties. Use a global file, a main file, a common file with the error handler and config.yaml.',
  fixedFiles: {
    'src/main/mule/global.xml': mule(['http', 'db', 'secure-properties'], kvGlobal),
    'src/main/mule/order-history-sys-api.xml': mule(['http', 'db', 'ee'], kvMain),
    'src/main/mule/common.xml': mule(['http'], kvCommon),
    'src/main/resources/config.yaml': kvYaml,
  },
  checks: [
    chk('Project files', 'global.xml holds configuration-properties for config.yaml, two http:request-config (the vault and the login) and the database config', { in: 'global.xml', has: R`<configuration-properties[^>]*config\.yaml(?=.*<http:request-config.*<http:request-config)(?=.*<db:config)` }),
    chk('Project files', 'order-history-sys-api.xml holds the flows history-sync-flow and vault-health-flow', { in: 'order-history-sys-api.xml', has: R`(?=.*<flow\s+name="history-sync-flow")(?=.*<flow\s+name="vault-health-flow")` }),
    chk('Project files', 'common.xml holds the global error handler Global_Error_Handler and the sub-flows get-token-sub-flow and read-secret-sub-flow', { in: 'common.xml', has: R`(?=.*<error-handler\s+name="Global_Error_Handler")(?=.*<sub-flow\s+name="get-token-sub-flow")(?=.*<sub-flow\s+name="read-secret-sub-flow")` }),
    chk('Project files', 'config.yaml has a kv block (name, tenant, timeout, secret, client, retry) and a db block (host, name, user)', { in: 'config.yaml', has: keys('kv', 'name', 'tenant', 'timeout', 'secret', 'client', 'retry', 'db', 'host', 'user') }),
    chk('Global configuration', 'The vault config connects over HTTPS to kv.name plus .vault.azure.net and the login config to login.microsoftonline.com', { in: 'global.xml', has: R`(?=.*<http:request-connection[^>]*host="${pr('kv.name')}\.vault\.azure\.net")(?=.*<http:request-connection[^>]*host="login\.microsoftonline\.com")` }),
    chk('Global configuration', 'The database config connects to db.host and db.name as the user db.user and takes the password from the variable dbPassword, not from a property', { in: 'global.xml', has: at('db:mssql-connection', { host: pr('db.host'), databaseName: pr('db.name'), user: pr('db.user'), password: R`#\[vars\.dbPassword\]` }) }),
    chk('Global configuration', 'The configuration element sets defaultErrorHandler-ref to Global_Error_Handler and an HTTP listener config exists for /health', { in: 'global.xml', has: R`(?=.*<configuration[^>]*defaultErrorHandler-ref="Global_Error_Handler")(?=.*<http:listener-config)` }),
    chk('Flow history-sync-flow', 'history-sync-flow runs from a scheduler every sync.millis and calls get-token-sub-flow, read-secret-sub-flow and copy-orders-sub-flow in that order', { flow: 'history-sync-flow', has: R`<fixed-frequency[^>]*frequency="${pr('sync.millis')}".*get-token-sub-flow.*read-secret-sub-flow.*copy-orders-sub-flow` }),
    chk('Flow history-sync-flow', 'history-sync-flow ends with log-outcome-sub-flow', { flow: 'history-sync-flow', has: R`<flow-ref\s+name="log-outcome-sub-flow"` }),
    chk('Flow vault-health-flow', 'vault-health-flow has an HTTP listener for GET /health, reads the secret with the two sub-flows and answers 503 when the vault is not available', { flow: 'vault-health-flow', has: R`<http:listener(?=[^>]*path="/health").*<flow-ref\s+name="get-token-sub-flow".*<flow-ref\s+name="read-secret-sub-flow".*503` }),
    chk('Sub-flows', 'get-token-sub-flow asks login.microsoftonline.com for a token with the client credentials grant: client_id from kv.client.id and client_secret from secure::kv.client.secret', { flow: 'get-token-sub-flow', has: R`<http:request[^>]*method="POST".*client_id.*kv\.client\.id.*client_secret.*secure::kv\.client\.secret.*client_credentials` }),
    chk('Sub-flows', 'get-token-sub-flow keeps the access token in the variable token', { flow: 'get-token-sub-flow', has: R`variableName="token"[^>]*access_token|access_token.*variableName="token"` }),
    chk('Sub-flows', 'read-secret-sub-flow reads /secrets/ plus kv.secret.name without a version and sends the bearer token', { flow: 'read-secret-sub-flow', has: R`path="/secrets/${pr('kv.secret.name')}".*Bearer`, not: R`/secrets/[^"/]+/[0-9a-z]{8,}` }),
    chk('Sub-flows', 'read-secret-sub-flow keeps the secret value in the variable dbPassword', { flow: 'read-secret-sub-flow', has: R`variableName="dbPassword"[^>]*payload\.value` }),
    chk('Sub-flows', 'copy-orders-sub-flow selects the orders that are not copied (copied = 0) and bulk inserts them into dbo.order_history', { flow: 'copy-orders-sub-flow', has: R`<db:select.*copied = 0.*<db:bulk-insert.*order_history` }),
    chk('Sub-flows', 'log-outcome-sub-flow logs the correlationId and the number of copied orders', { flow: 'log-outcome-sub-flow', has: R`<logger.*correlationId.*copiedCount` }),
    chk('Failure scenarios', 'Failure, vault refuses (403, version disabled): on-error-propagate for HTTP:FORBIDDEN logs at ERROR with the status, and no fallback value is used', { in: 'common.xml', has: R`<on-error-propagate[^>]*type="[^"]*HTTP:FORBIDDEN[^"]*"(?:(?!</on-error-propagate>).)*level="ERROR"(?:(?!</on-error-propagate>).)*403`, not: R`<on-error-continue[^>]*type="[^"]*HTTP:FORBIDDEN|<os:` }),
    chk('Failure scenarios', 'Failure, app registration refused (401): on-error-propagate for HTTP:UNAUTHORIZED logs at ERROR', { in: 'common.xml', has: R`<on-error-propagate[^>]*type="[^"]*HTTP:UNAUTHORIZED[^"]*"(?:(?!</on-error-propagate>).)*level="ERROR"` }),
    chk('Failure scenarios', 'Failure, secret missing (404): on-error-propagate for HTTP:NOT_FOUND logs at ERROR', { in: 'common.xml', has: R`<on-error-propagate[^>]*type="[^"]*HTTP:NOT_FOUND[^"]*"(?:(?!</on-error-propagate>).)*level="ERROR"` }),
    chk('Failure scenarios', 'Failure, vault down or slow: read-secret-sub-flow retries with until-successful (maxRetries from kv.retry.count) and the handler propagates MULE:RETRY_EXHAUSTED', { has: R`(?=.*<until-successful[^>]*maxRetries="${pr('kv.retry.count')}")(?=.*<on-error-propagate[^>]*type="[^"]*MULE:RETRY_EXHAUSTED)` }),
    chk('Failure scenarios', 'Failure, database login refused after a rotation: on-error-propagate for DB:CONNECTIVITY logs at ERROR', { in: 'common.xml', has: R`<on-error-propagate[^>]*type="[^"]*DB:CONNECTIVITY[^"]*"(?:(?!</on-error-propagate>).)*level="ERROR"` }),
    chk('Properties', 'config.yaml sets the sync every 300000 ms and the vault timeout (kv timeout) and retry count and interval', { in: 'config.yaml', has: R`(?=.*millis:\s*"?300000"?)(?=.*timeout:)(?=.*count:)(?=.*interval:)` }),
    chk('Properties', 'config.yaml holds no client secret and no database password', { in: 'config.yaml', has: R`kv:`, not: R`\b(?:secret|password)\s*:\s*"[^"]+"(?!\s*name)|client:\s*id:\s*"[^"]*"\s*secret` }),
  ],
}

// ---------------------------------------------------------------- SQL Server: marketplace orders
const sqlGlobal = PROPS + LISTENER + T`
<db:config name="Orders_DB_Config">
  <db:mssql-connection host="@{db.host}" port="@{db.port}" databaseName="@{db.database}" user="@{db.user}" password="@{secure::db.password}">
    <reconnection><reconnect frequency="@{db.reconnect.frequency}" count="@{db.reconnect.count}" /></reconnection>
    <db:pooling-profile maxPoolSize="@{db.pool.max}" />
  </db:mssql-connection>
</db:config>` + STARTED

const sqlMain = T`
<flow name="post-orders-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/orders" allowedMethods="POST">
    <http:response statusCode="#[vars.httpStatus default 201]" />
    <http:error-response statusCode="#[vars.httpStatus default 500]" />
  </http:listener>
  <flow-ref name="validate-order-sub-flow" />
  <flow-ref name="map-order-sub-flow" />
  <try>
  <db:insert config-ref="Orders_DB_Config" queryTimeout="@{db.queryTimeout}" queryTimeoutUnit="SECONDS">
    <db:sql>INSERT INTO dbo.orders (order_id, marketplace_ref, customer_id, status, total)
      VALUES (:orderId, :ref, :customerId, '@{orders.defaultStatus}', :total)</db:sql>
    <db:input-parameters>#[payload]</db:input-parameters>
  </db:insert>
  <set-variable variableName="httpStatus" value="201" />
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ orderId: vars.order.orderId }]]></ee:set-payload></ee:message>
  </ee:transform>
  <flow-ref name="log-order-sub-flow" />
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION" when="#[(error.description contains 'UNIQUE') or (error.description contains 'duplicate')]">
      <flow-ref name="find-existing-order-sub-flow" />
    </on-error-continue>
  </error-handler>
  </try>
</flow>

<flow name="get-order-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/orders/{orderId}" allowedMethods="GET">
    <http:response statusCode="#[vars.httpStatus default 200]" />
    <http:error-response statusCode="#[vars.httpStatus default 500]" />
  </http:listener>
  <db:select config-ref="Orders_DB_Config" queryTimeout="@{db.queryTimeout}" queryTimeoutUnit="SECONDS">
    <db:sql>SELECT order_id, marketplace_ref, customer_id, status, total FROM dbo.orders WHERE order_id = :id</db:sql>
    <db:input-parameters>#[{ id: attributes.uriParams.orderId }]</db:input-parameters>
  </db:select>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <set-variable variableName="httpStatus" value="404" />
      <set-payload value="#[output application/json --- { error: 'Order not found' }]" />
    </when>
    <otherwise>
      <set-payload value="#[output application/json --- payload[0]]" />
    </otherwise>
  </choice>
</flow>

<flow name="get-health-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/health" allowedMethods="GET">
    <http:response statusCode="#[vars.httpStatus default 200]" />
    <http:error-response statusCode="#[vars.httpStatus default 500]" />
  </http:listener>
  <db:select config-ref="Orders_DB_Config"><db:sql>SELECT 1 AS ok</db:sql></db:select>
  <set-payload value="#[output application/json --- { status: 'UP' }]" />
</flow>`

const sqlCommon = T`
<sub-flow name="validate-order-sub-flow">
  <choice>
    <when expression="#[isEmpty(payload.marketplaceRef) or isEmpty(payload.customerId) or (payload.total default 0) &lt;= 0]">
      <raise-error type="APP:BAD_ORDER" description="marketplaceRef, customerId and a total above 0 are required" />
    </when>
  </choice>
</sub-flow>

<sub-flow name="map-order-sub-flow">
  <ee:transform doc:name="Order to row">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{
  orderId: "O-" ++ (now() as Number {unit: "milliseconds"}),
  ref: payload.marketplaceRef,
  customerId: payload.customerId,
  total: payload.total
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <set-variable variableName="order" value="#[payload]" />
</sub-flow>

<sub-flow name="find-existing-order-sub-flow">
  <db:select config-ref="Orders_DB_Config">
    <db:sql>SELECT order_id FROM dbo.orders WHERE marketplace_ref = :ref</db:sql>
    <db:input-parameters>#[{ ref: vars.order.ref }]</db:input-parameters>
  </db:select>
  <logger level="WARN" message="#['[$(correlationId)] Duplicate order, stored as ' ++ payload[0].order_id]" />
  <set-variable variableName="httpStatus" value="409" />
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ orderId: payload[0].order_id }]]></ee:set-payload></ee:message>
  </ee:transform>
</sub-flow>

<sub-flow name="log-order-sub-flow">
  <logger level="INFO" message="#['[$(correlationId)] Order $(vars.order.orderId) stored for $(vars.order.ref)']" />
</sub-flow>

<error-handler name="Global_Error_Handler">
  <on-error-continue type="APP:BAD_ORDER">
    <logger level="WARN" message="#['[$(correlationId)] Bad order: $(error.description)']" />
    <set-variable variableName="httpStatus" value="400" />
    <ee:transform><ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ error: error.description }]]></ee:set-payload></ee:message></ee:transform>
  </on-error-continue>
  <on-error-continue type="DB:CONNECTIVITY">
    <logger level="ERROR" message="#['[$(correlationId)] The orders database is not reachable: $(error.description)']" />
    <set-variable variableName="httpStatus" value="503" />
    <ee:transform><ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ error: 'Orders database not available, retry later' }]]></ee:set-payload></ee:message></ee:transform>
  </on-error-continue>
  <on-error-continue type="DB:QUERY_EXECUTION">
    <logger level="ERROR" message="#['[$(correlationId)] Query failed: $(error.description)']" />
    <set-variable variableName="httpStatus" value="500" />
    <ee:transform><ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ error: 'Order not stored' }]]></ee:set-payload></ee:message></ee:transform>
  </on-error-continue>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#['[$(correlationId)] Unexpected $(error.errorType): $(error.description)']" />
  </on-error-propagate>
</error-handler>`

const sqlYaml = `http:
  port: "8081"
db:
  host: "sql-orders.brightmart.example"
  port: "1433"
  database: "BrightmartOrders"
  user: "svc_mkt_orders"
  queryTimeout: "30"
  pool:
    max: "10"
  reconnect:
    frequency: "3000"
    count: "3"
orders:
  defaultStatus: "NEW"
`

const SQL = {
  brief:
    'Brightmart sells on Tidemark Marketplace. The marketplace calls POST /orders with a webhook for each order, for example {"marketplaceRef":"TM-50001","customerId":"C-101","total":89.5}, and sends it again when it gets no 2xx, so the same order can come twice. Check the body, map it to the columns of dbo.orders (order_id is made by the app, status starts from a property) and insert it. Answer 201 with the new order_id. The unique index on marketplace_ref refuses a second row: the app must then look up the stored order_id, log the duplicate and answer 409 with it. A bad body gets 400 and a database that is down gets 503. Also build GET /orders/{orderId} (404 when unknown) and GET /health with a SELECT. Host, database, user and pool size come from properties and the password is secure. Use a global file, an orders file, a common file with the global error handler and config.yaml.',
  fixedFiles: {
    'src/main/mule/global.xml': mule(['http', 'db', 'secure-properties'], sqlGlobal),
    'src/main/mule/brightmart-mkt-orders-sapi.xml': mule(['http', 'db', 'ee'], sqlMain),
    'src/main/mule/common.xml': mule(['http', 'db', 'ee'], sqlCommon),
    'src/main/resources/config.yaml': sqlYaml,
  },
  checks: [
    chk('Project files', 'global.xml holds configuration-properties for config.yaml, the HTTP listener config and the SQL Server config (db:mssql-connection)', { in: 'global.xml', has: R`<configuration-properties[^>]*config\.yaml(?=.*<http:listener-config)(?=.*<db:mssql-connection)` }),
    chk('Project files', 'brightmart-mkt-orders-sapi.xml holds the flows post-orders-flow, get-order-flow and get-health-flow', { in: 'brightmart-mkt-orders-sapi.xml', has: R`(?=.*<flow\s+name="post-orders-flow")(?=.*<flow\s+name="get-order-flow")(?=.*<flow\s+name="get-health-flow")` }),
    chk('Project files', 'common.xml holds the global error handler Global_Error_Handler and the sub-flows validate-order-sub-flow, map-order-sub-flow and find-existing-order-sub-flow', { in: 'common.xml', has: R`(?=.*<error-handler\s+name="Global_Error_Handler")(?=.*<sub-flow\s+name="validate-order-sub-flow")(?=.*<sub-flow\s+name="map-order-sub-flow")(?=.*<sub-flow\s+name="find-existing-order-sub-flow")` }),
    chk('Project files', 'config.yaml has a db block with host, port, database, user, queryTimeout and a pool max, and an orders block with defaultStatus', { in: 'config.yaml', has: R`db:${keys('host', 'port', 'database', 'user', 'queryTimeout', 'pool', 'max', 'orders', 'defaultStatus')}` }),
    chk('Global configuration', 'The SQL Server connection uses db.host, db.port, db.database and db.user and the secure password secure::db.password', { in: 'global.xml', has: at('db:mssql-connection', { host: pr('db.host'), port: pr('db.port'), databaseName: pr('db.database'), user: pr('db.user'), password: pr('secure::db.password') }) }),
    chk('Global configuration', 'The connection has a pooling profile with maxPoolSize from db.pool.max and a reconnection strategy', { in: 'global.xml', has: R`(?=.*<db:pooling-profile[^>]*maxPoolSize="${pr('db.pool.max')}")(?=.*<reconnect\s)` }),
    chk('Global configuration', 'The configuration element sets defaultErrorHandler-ref to Global_Error_Handler and a secure-properties:config is declared', { in: 'global.xml', has: R`(?=.*<configuration[^>]*defaultErrorHandler-ref="Global_Error_Handler")(?=.*<secure-properties:config)` }),
    chk('Flow post-orders-flow', 'post-orders-flow listens for POST /orders and answers with the status from the variable httpStatus (http:response statusCode)', { flow: 'post-orders-flow', has: R`<http:listener(?=[^>]*path="/orders")(?=[^>]*allowedMethods="POST").*<http:response[^>]*statusCode="[^"]*httpStatus` }),
    chk('Flow post-orders-flow', 'post-orders-flow validates and maps the order with validate-order-sub-flow and map-order-sub-flow, then runs a db:insert into dbo.orders with named parameters and queryTimeout from db.queryTimeout', { flow: 'post-orders-flow', has: R`validate-order-sub-flow.*map-order-sub-flow.*<db:insert[^>]*queryTimeout="${pr('db.queryTimeout')}".*INSERT INTO dbo\.orders.*:ref` }),
    chk('Flow post-orders-flow', 'The inserted status comes from the property orders.defaultStatus, not a fixed value in the code', { flow: 'post-orders-flow', has: R`INSERT INTO dbo\.orders.*${pr('orders.defaultStatus')}` }),
    chk('Flow post-orders-flow', 'post-orders-flow answers 201 with the new order_id in a JSON payload', { flow: 'post-orders-flow', has: R`(?=.*201)(?=.*output application/json)(?=.*orderId)` }),
    chk('Flow get-order-flow', 'get-order-flow listens for GET /orders/{orderId}, selects the order by id and answers 404 in a choice when nothing is found', { flow: 'get-order-flow', has: R`<http:listener[^>]*path="/orders/\{orderId\}".*<db:select.*<choice.*404` }),
    chk('Flow get-health-flow', 'get-health-flow listens for GET /health and answers with the result of a db:select (SELECT 1)', { flow: 'get-health-flow', has: R`<http:listener[^>]*path="/health".*<db:select.*SELECT 1` }),
    chk('Sub-flows', 'validate-order-sub-flow raises the custom error APP:BAD_ORDER in a choice when marketplaceRef, customerId or total is missing', { flow: 'validate-order-sub-flow', has: R`<choice.*marketplaceRef.*customerId.*total.*<raise-error[^>]*type="APP:BAD_ORDER"` }),
    chk('Sub-flows', 'map-order-sub-flow builds the row in DataWeave: orderId made by the app (now), ref, customerId and total', { flow: 'map-order-sub-flow', has: R`<ee:transform.*orderId.*now\(\).*ref.*customerId.*total` }),
    chk('Sub-flows', 'find-existing-order-sub-flow selects the order_id by marketplace_ref, logs a WARN about the duplicate and sets the status 409', { flow: 'find-existing-order-sub-flow', has: R`<db:select.*marketplace_ref = :ref.*level="WARN".*409` }),
    chk('Sub-flows', 'log-order-sub-flow logs the order with the correlationId', { flow: 'log-order-sub-flow', has: R`<logger.*correlationId` }),
    chk('Failure scenarios', 'Failure, duplicate order: post-orders-flow has an on-error-continue for DB:QUERY_EXECUTION with a when condition on the duplicate that calls find-existing-order-sub-flow (answer 409)', { flow: 'post-orders-flow', has: R`<on-error-continue[^>]*type="[^"]*DB:QUERY_EXECUTION[^"]*"[^>]*when=(?:(?!</on-error-continue>).)*<flow-ref\s+name="find-existing-order-sub-flow"` }),
    chk('Failure scenarios', 'Failure, bad body: Global_Error_Handler answers 400 for APP:BAD_ORDER with on-error-continue', { in: 'common.xml', has: R`<on-error-continue[^>]*type="[^"]*APP:BAD_ORDER[^"]*"(?:(?!</on-error-continue>).)*400` }),
    chk('Failure scenarios', 'Failure, database down: Global_Error_Handler answers 503 for DB:CONNECTIVITY and logs at ERROR', { in: 'common.xml', has: R`<on-error-continue[^>]*type="[^"]*DB:CONNECTIVITY[^"]*"(?:(?!</on-error-continue>).)*level="ERROR"(?:(?!</on-error-continue>).)*503` }),
    chk('Failure scenarios', 'Failure, other query error: Global_Error_Handler answers 500 for DB:QUERY_EXECUTION without losing the log', { in: 'common.xml', has: R`<on-error-continue[^>]*type="[^"]*DB:QUERY_EXECUTION[^"]*"(?:(?!</on-error-continue>).)*<logger(?:(?!</on-error-continue>).)*500` }),
    chk('Failure scenarios', 'Failure, unknown order: get-order-flow sets the status 404 when the select finds nothing', { flow: 'get-order-flow', has: R`isEmpty\(payload\).*variableName="httpStatus"[^>]*404|isEmpty\(payload\).*404` }),
    chk('Properties', 'config.yaml sets orders defaultStatus to NEW and the query timeout in seconds', { in: 'config.yaml', has: R`(?=.*defaultStatus:\s*"?NEW"?)(?=.*queryTimeout:\s*"?\d+"?)` }),
    chk('Properties', 'config.yaml sets pool max and reconnect frequency and count', { in: 'config.yaml', has: R`(?=.*max:\s*"?\d+"?)(?=.*frequency:)(?=.*count:)` }),
  ],
}

// ---------------------------------------------------------------- Oracle: carrier tracking events
const oraGlobal = PROPS + LISTENER + T`
<db:config name="Tracking_DB_Config">
  <db:generic-connection url="@{db.url}" driverClassName="oracle.jdbc.OracleDriver" user="@{db.user}" password="@{secure::db.password}">
    <reconnection><reconnect frequency="@{db.reconnect.frequency}" count="@{db.reconnect.count}" /></reconnection>
    <db:pooling-profile maxPoolSize="@{db.pool.max}" minPoolSize="@{db.pool.min}" />
  </db:generic-connection>
</db:config>` + STARTED

const oraMain = T`
<flow name="post-tracking-events-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/tracking-events" allowedMethods="POST">
    <http:response statusCode="#[vars.httpStatus default 201]" />
    <http:error-response statusCode="#[vars.httpStatus default 500]" />
  </http:listener>
  <set-variable variableName="event" value="#[payload]" />
  <flow-ref name="validate-event-sub-flow" />
  <try>
  <flow-ref name="store-event-sub-flow" />
  <set-variable variableName="httpStatus" value="201" />
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ shipmentId: vars.event.shipmentId, status: "stored" }]]></ee:set-payload></ee:message>
  </ee:transform>
  <flow-ref name="log-event-sub-flow" />
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION" when="#[error.description contains 'ORA-02291']">
      <logger level="WARN" message="#['[$(correlationId)] Rejected event: ' ++ write(vars.event, 'application/json') ++ ' ' ++ error.description]" />
      <set-variable variableName="httpStatus" value="422" />
      <ee:transform>
        <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ error: "Unknown shipment" }]]></ee:set-payload></ee:message>
      </ee:transform>
    </on-error-continue>
  </error-handler>
  </try>
</flow>

<flow name="get-shipment-events-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/shipments/{shipmentId}/events" allowedMethods="GET">
    <http:response statusCode="#[vars.httpStatus default 200]" />
    <http:error-response statusCode="#[vars.httpStatus default 500]" />
  </http:listener>
  <db:select config-ref="Tracking_DB_Config" queryTimeout="@{db.queryTimeout}" queryTimeoutUnit="SECONDS">
    <db:sql>SELECT EVENT_ID, STATUS, EVENT_AT, LOCATION FROM BRIGHTMART.SHIPMENT_EVENTS WHERE SHIPMENT_ID = :id ORDER BY EVENT_AT</db:sql>
    <db:input-parameters>#[{ id: attributes.uriParams.shipmentId as Number }]</db:input-parameters>
  </db:select>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <set-variable variableName="httpStatus" value="404" />
      <set-payload value="#[output application/json --- { error: 'No events for this shipment' }]" />
    </when>
    <otherwise>
      <set-payload value="#[output application/json --- payload]" />
    </otherwise>
  </choice>
</flow>`

const oraCommon = T`
<sub-flow name="validate-event-sub-flow">
  <choice>
    <when expression="#[isEmpty(payload.shipmentId) or isEmpty(payload.status) or not (p('tracking.allowedStatuses') splitBy ',' contains payload.status)]">
      <raise-error type="APP:BAD_EVENT" description="shipmentId and a known status are required" />
    </when>
  </choice>
</sub-flow>

<sub-flow name="store-event-sub-flow">
  <try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL">
    <db:insert config-ref="Tracking_DB_Config" queryTimeout="@{db.queryTimeout}" queryTimeoutUnit="SECONDS">
      <db:sql>INSERT INTO BRIGHTMART.SHIPMENT_EVENTS (EVENT_ID, SHIPMENT_ID, STATUS, EVENT_AT, LOCATION)
        VALUES (SHIPMENT_EVENTS_SEQ.NEXTVAL, :shipmentId, :status, SYSTIMESTAMP, :location)</db:sql>
      <db:input-parameters>#[{ shipmentId: vars.event.shipmentId, status: vars.event.status, location: vars.event.location default null }]</db:input-parameters>
    </db:insert>
    <db:update config-ref="Tracking_DB_Config" queryTimeout="@{db.queryTimeout}" queryTimeoutUnit="SECONDS">
      <db:sql>UPDATE BRIGHTMART.SHIPMENTS SET STATUS = :status WHERE SHIPMENT_ID = :shipmentId</db:sql>
      <db:input-parameters>#[{ shipmentId: vars.event.shipmentId, status: vars.event.status, location: vars.event.location default null }]</db:input-parameters>
    </db:update>
  </try>
</sub-flow>

<sub-flow name="log-event-sub-flow">
  <logger level="INFO" message="#['[$(correlationId)] Event $(vars.event.status) stored for shipment $(vars.event.shipmentId)']" />
</sub-flow>

<error-handler name="Global_Error_Handler">
  <on-error-continue type="APP:BAD_EVENT">
    <logger level="WARN" message="#['[$(correlationId)] Bad event: $(error.description)']" />
    <set-variable variableName="httpStatus" value="400" />
    <ee:transform><ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ error: error.description }]]></ee:set-payload></ee:message></ee:transform>
  </on-error-continue>
  <on-error-continue type="DB:CONNECTIVITY">
    <logger level="ERROR" message="#['[$(correlationId)] The Oracle database is not reachable: $(error.description)']" />
    <set-variable variableName="httpStatus" value="503" />
    <ee:transform><ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ error: 'Tracking store not available, send the event again later' }]]></ee:set-payload></ee:message></ee:transform>
  </on-error-continue>
  <on-error-continue type="DB:QUERY_EXECUTION">
    <logger level="ERROR" message="#['[$(correlationId)] The transaction was rolled back: $(error.description)']" />
    <set-variable variableName="httpStatus" value="500" />
    <ee:transform><ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ error: 'Event not stored' }]]></ee:set-payload></ee:message></ee:transform>
  </on-error-continue>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#['[$(correlationId)] Unexpected $(error.errorType): $(error.description)']" />
  </on-error-propagate>
</error-handler>`

const oraYaml = `http:
  port: "8081"
db:
  url: "jdbc:oracle:thin:@//ora-pdb.brightmart.example:1521/BRIGHTMART_PDB"
  user: "svc_tracking"
  queryTimeout: "10"
  pool:
    min: "5"
    max: "20"
  reconnect:
    frequency: "3000"
    count: "3"
tracking:
  allowedStatuses: "CREATED,PICKED_UP,IN_TRANSIT,OUT_FOR_DELIVERY,DELIVERED,FAILED"
`

const ORA = {
  brief:
    'The carriers send tracking events to POST /tracking-events, for example {"shipmentId":500103,"status":"PICKED_UP"}. About 300 events a minute at peak. Check shipmentId and a known status (the allowed statuses are a property). In one transaction insert the event into BRIGHTMART.SHIPMENT_EVENTS and update the STATUS of the shipment in BRIGHTMART.SHIPMENTS, then answer 201. Only these two tables are touched. An event for a shipment that does not exist fails on the foreign key (ORA-02291): the transaction must roll back, the app logs the body for the carrier desk and answers 422. A bad body gets 400, a database that is down 503. Also GET /shipments/{shipmentId}/events (404 when empty). The connection uses the service name of the pluggable database, not a SID. URL, user and pool sizes come from properties and the password is secure. Use a global file, a tracking file, a common file and config.yaml.',
  fixedFiles: {
    'src/main/mule/global.xml': mule(['http', 'db', 'secure-properties'], oraGlobal),
    'src/main/mule/carrier-events-sys-api.xml': mule(['http', 'db', 'ee'], oraMain),
    'src/main/mule/common.xml': mule(['http', 'db', 'ee'], oraCommon),
    'src/main/resources/config.yaml': oraYaml,
  },
  checks: [
    chk('Project files', 'global.xml holds configuration-properties for config.yaml, the HTTP listener config and the Oracle config (db:generic-connection)', { in: 'global.xml', has: R`<configuration-properties[^>]*config\.yaml(?=.*<http:listener-config)(?=.*<db:generic-connection)` }),
    chk('Project files', 'carrier-events-sys-api.xml holds the flows post-tracking-events-flow and get-shipment-events-flow', { in: 'carrier-events-sys-api.xml', has: R`(?=.*<flow\s+name="post-tracking-events-flow")(?=.*<flow\s+name="get-shipment-events-flow")` }),
    chk('Project files', 'common.xml holds the global error handler Global_Error_Handler and the sub-flows validate-event-sub-flow and store-event-sub-flow', { in: 'common.xml', has: R`(?=.*<error-handler\s+name="Global_Error_Handler")(?=.*<sub-flow\s+name="validate-event-sub-flow")(?=.*<sub-flow\s+name="store-event-sub-flow")` }),
    chk('Project files', 'config.yaml has a db block with url, user, queryTimeout and a pool with min and max, and a tracking block with allowedStatuses', { in: 'config.yaml', has: R`db:${keys('url', 'user', 'queryTimeout', 'pool', 'min', 'max', 'tracking', 'allowedStatuses')}` }),
    chk('Global configuration', 'The Oracle connection uses driverClassName oracle.jdbc.OracleDriver with url db.url, user db.user and the secure password secure::db.password', { in: 'global.xml', has: at('db:generic-connection', { url: pr('db.url'), driverClassName: R`oracle\.jdbc\.OracleDriver`, user: pr('db.user'), password: pr('secure::db.password') }) }),
    chk('Global configuration', 'The pooling profile sets maxPoolSize from db.pool.max and minPoolSize from db.pool.min', { in: 'global.xml', has: at('db:pooling-profile', { maxPoolSize: pr('db.pool.max'), minPoolSize: pr('db.pool.min') }) }),
    chk('Global configuration', 'The connection has a reconnection strategy and the configuration element sets defaultErrorHandler-ref to Global_Error_Handler', { in: 'global.xml', has: R`(?=.*<reconnect\s)(?=.*<configuration[^>]*defaultErrorHandler-ref="Global_Error_Handler")` }),
    chk('Flow post-tracking-events-flow', 'post-tracking-events-flow listens for POST /tracking-events and answers with the status from the variable httpStatus', { flow: 'post-tracking-events-flow', has: R`<http:listener(?=[^>]*path="/tracking-events")(?=[^>]*allowedMethods="POST").*<http:response[^>]*statusCode="[^"]*httpStatus` }),
    chk('Flow post-tracking-events-flow', 'It keeps the body in the variable event and calls validate-event-sub-flow and store-event-sub-flow', { flow: 'post-tracking-events-flow', has: R`variableName="event".*<flow-ref\s+name="validate-event-sub-flow".*<flow-ref\s+name="store-event-sub-flow"` }),
    chk('Flow post-tracking-events-flow', 'post-tracking-events-flow answers 201 with a JSON payload after the transaction', { flow: 'post-tracking-events-flow', has: R`<flow-ref\s+name="store-event-sub-flow".*201.*output application/json` }),
    chk('Flow get-shipment-events-flow', 'get-shipment-events-flow listens for GET /shipments/{shipmentId}/events, selects from BRIGHTMART.SHIPMENT_EVENTS and answers 404 in a choice when empty', { flow: 'get-shipment-events-flow', has: R`<http:listener[^>]*path="/shipments/\{shipmentId\}/events".*<db:select.*BRIGHTMART\.SHIPMENT_EVENTS.*<choice.*404` }),
    chk('Sub-flows', 'store-event-sub-flow runs in one transaction: a try with transactionalAction ALWAYS_BEGIN holding the db:insert and the db:update', { flow: 'store-event-sub-flow', has: R`<try[^>]*transactionalAction="ALWAYS_BEGIN".*<db:insert.*<db:update` }),
    chk('Sub-flows', 'The insert goes into BRIGHTMART.SHIPMENT_EVENTS with the sequence SHIPMENT_EVENTS_SEQ.NEXTVAL and the update sets STATUS in BRIGHTMART.SHIPMENTS', { flow: 'store-event-sub-flow', has: R`INSERT INTO BRIGHTMART\.SHIPMENT_EVENTS.*NEXTVAL.*UPDATE BRIGHTMART\.SHIPMENTS SET STATUS` }),
    chk('Sub-flows', 'Both statements use the time limit queryTimeout from db.queryTimeout', { flow: 'store-event-sub-flow', has: R`<db:insert[^>]*queryTimeout="${pr('db.queryTimeout')}".*<db:update[^>]*queryTimeout="${pr('db.queryTimeout')}"` }),
    chk('Sub-flows', 'validate-event-sub-flow checks shipmentId, status and the property tracking.allowedStatuses in a choice and raises APP:BAD_EVENT', { flow: 'validate-event-sub-flow', has: R`<choice.*shipmentId.*tracking\.allowedStatuses.*<raise-error[^>]*type="APP:BAD_EVENT"` }),
    chk('Sub-flows', 'log-event-sub-flow logs the status and the shipment with the correlationId', { flow: 'log-event-sub-flow', has: R`<logger.*correlationId.*shipmentId` }),
    chk('Failure scenarios', 'Failure, unknown shipment: post-tracking-events-flow has an on-error-continue for DB:QUERY_EXECUTION with a when condition on ORA-02291, it logs the body at WARN and sets the status 422', { flow: 'post-tracking-events-flow', has: R`<on-error-continue[^>]*type="[^"]*DB:QUERY_EXECUTION[^"]*"[^>]*when="[^"]*ORA-02291[^"]*"(?:(?!</on-error-continue>).)*level="WARN"(?:(?!</on-error-continue>).)*vars\.event(?:(?!</on-error-continue>).)*422` }),
    chk('Failure scenarios', 'Failure, nothing half written: the error leaves the transactional try, so the handler sits outside the try, in the flow and not in store-event-sub-flow', { flow: 'store-event-sub-flow', has: R`<try[^>]*transactionalAction`, not: R`<on-error-continue` }),
    chk('Failure scenarios', 'Failure, bad body: Global_Error_Handler answers 400 for APP:BAD_EVENT with on-error-continue', { in: 'common.xml', has: R`<on-error-continue[^>]*type="[^"]*APP:BAD_EVENT[^"]*"(?:(?!</on-error-continue>).)*400` }),
    chk('Failure scenarios', 'Failure, database down: Global_Error_Handler answers 503 for DB:CONNECTIVITY and logs at ERROR', { in: 'common.xml', has: R`<on-error-continue[^>]*type="[^"]*DB:CONNECTIVITY[^"]*"(?:(?!</on-error-continue>).)*level="ERROR"(?:(?!</on-error-continue>).)*503` }),
    chk('Failure scenarios', 'Failure, other query error: Global_Error_Handler answers 500 for DB:QUERY_EXECUTION and logs that the transaction was rolled back', { in: 'common.xml', has: R`<on-error-continue[^>]*type="[^"]*DB:QUERY_EXECUTION[^"]*"(?:(?!</on-error-continue>).)*rolled back(?:(?!</on-error-continue>).)*500` }),
    chk('Properties', 'config.yaml uses a service name URL for the pluggable database: jdbc:oracle:thin:@// host:port/service, not a SID with a colon', { in: 'config.yaml', has: R`url:\s*"jdbc:oracle:thin:@//[^/"]+/[A-Za-z0-9_.]+"` }),
    chk('Properties', 'config.yaml sets pool min and max for the peak of 300 events a minute and a query timeout', { in: 'config.yaml', has: R`(?=.*min:\s*"?\d+"?)(?=.*max:\s*"?\d+"?)(?=.*queryTimeout:\s*"?\d+"?)` }),
    chk('Properties', 'config.yaml lists the allowed statuses PICKED_UP, IN_TRANSIT and DELIVERED under tracking.allowedStatuses', { in: 'config.yaml', has: R`allowedStatuses:.*PICKED_UP.*IN_TRANSIT.*DELIVERED` }),
  ],
}

// ---------------------------------------------------------------- Run and Debug: the backend, failure cases, requests and runs
const post = (path, body, headers) => ({ http: { method: 'POST', path, query: {}, headers: headers ?? {}, body } })
const get = (path, query) => ({ http: { method: 'GET', path, query: query ?? {}, headers: {}, body: undefined } })

Object.assign(SQL, {
  scenario: {
    systems: {
      db: {
        vendor: 'SQL Server',
        tables: {
          orders: {
            key: 'order_id',
            columns: ['order_id', 'marketplace_ref', 'customer_id', 'status', 'total'],
            rows: [{ order_id: 'O-1001', marketplace_ref: 'TM-50001', customer_id: 'C-101', status: 'NEW', total: 89.5 }],
          },
        },
      },
    },
    properties: { 'db.password': 'test-only-password', 'mule.key': 'test-key' },
  },
  cases: [
    { label: 'The orders database is down', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } },
    {
      label: 'Tidemark sends the same order again',
      patch: { systems: { db: { failWhen: [{ match: 'INSERT INTO dbo.orders', fault: 'QUERY_EXECUTION', description: "Violation of UNIQUE KEY constraint 'UQ_orders_marketplace_ref'. Cannot insert duplicate key in object 'dbo.orders'." }] } } },
    },
    {
      label: 'The insert fails for another reason',
      patch: { systems: { db: { failWhen: [{ match: 'INSERT INTO dbo.orders', fault: 'QUERY_EXECUTION', description: 'The INSERT statement conflicted with a CHECK constraint.' }] } } },
    },
  ],
  requests: [
    { label: 'New order from the marketplace', http: { method: 'POST', path: '/orders', headers: {}, body: { marketplaceRef: 'TM-50002', customerId: 'C-102', total: 42 } } },
    { label: 'Order without a customer', http: { method: 'POST', path: '/orders', headers: {}, body: { marketplaceRef: 'TM-50003', total: 42 } } },
    { label: 'Read order O-1001', http: { method: 'GET', path: '/orders/O-1001' } },
    { label: 'Read an unknown order', http: { method: 'GET', path: '/orders/O-9999' } },
    { label: 'Health check', http: { method: 'GET', path: '/health' } },
  ],
  runs: [
    { label: 'A new order is stored and answered 201', trigger: post('/orders', { marketplaceRef: 'TM-50002', customerId: 'C-102', total: 42 }), expect: { status: 201, bodyHas: 'orderId', logHas: 'stored for TM-50002' } },
    { label: 'A body without a customer gets 400', trigger: post('/orders', { marketplaceRef: 'TM-50003', total: 42 }), expect: { status: 400, bodyHas: 'required', handled: 'APP:BAD_ORDER' } },
    { label: 'The same order again answers 409 with the stored id', case: 'Tidemark sends the same order again', trigger: post('/orders', { marketplaceRef: 'TM-50001', customerId: 'C-101', total: 89.5 }), expect: { status: 409, bodyHas: 'O-1001', logHas: 'Duplicate order' } },
    { label: 'The database is down: 503', case: 'The orders database is down', trigger: post('/orders', { marketplaceRef: 'TM-50004', customerId: 'C-101', total: 10 }), expect: { status: 503, bodyHas: 'not available', handled: 'DB:CONNECTIVITY' } },
    { label: 'Another insert error answers 500', case: 'The insert fails for another reason', trigger: post('/orders', { marketplaceRef: 'TM-50005', customerId: 'C-101', total: 10 }), expect: { status: 500, bodyHas: 'not stored', handled: 'DB:QUERY_EXECUTION' } },
    { label: 'A stored order is read', trigger: get('/orders/O-1001'), expect: { status: 200, bodyHas: 'TM-50001' } },
    { label: 'An unknown order is 404', trigger: get('/orders/O-9999'), expect: { status: 404, bodyHas: 'not found' } },
    { label: 'The health check is UP', trigger: get('/health'), expect: { status: 200, bodyHas: 'UP' } },
  ],
})

Object.assign(ORA, {
  scenario: {
    systems: {
      db: {
        vendor: 'Oracle',
        tables: {
          SHIPMENTS: { key: 'SHIPMENT_ID', columns: ['SHIPMENT_ID', 'STATUS'], rows: [{ SHIPMENT_ID: 500103, STATUS: 'CREATED' }] },
          SHIPMENT_EVENTS: {
            key: 'EVENT_ID',
            columns: ['EVENT_ID', 'SHIPMENT_ID', 'STATUS', 'EVENT_AT', 'LOCATION'],
            rows: [{ EVENT_ID: 9001, SHIPMENT_ID: 500103, STATUS: 'CREATED', EVENT_AT: '2026-11-13T08:00:00Z', LOCATION: 'Dublin hub' }],
          },
        },
      },
    },
    properties: { 'db.password': 'test-only-password', 'mule.key': 'test-key' },
  },
  cases: [
    { label: 'The Oracle database is down', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } },
    {
      label: 'The shipment does not exist',
      patch: { systems: { db: { failWhen: [{ match: 'INSERT INTO BRIGHTMART.SHIPMENT_EVENTS', fault: 'QUERY_EXECUTION', description: 'ORA-02291: integrity constraint (BRIGHTMART.FK_EVENT_SHIPMENT) violated - parent key not found' }] } } },
    },
    {
      label: 'The shipment update fails',
      patch: { systems: { db: { failWhen: [{ match: 'UPDATE BRIGHTMART.SHIPMENTS', fault: 'QUERY_EXECUTION', description: 'ORA-00060: deadlock detected while waiting for resource' }] } } },
    },
  ],
  requests: [
    { label: 'Picked up event', http: { method: 'POST', path: '/tracking-events', headers: {}, body: { shipmentId: 500103, status: 'PICKED_UP', location: 'Dublin hub' } } },
    { label: 'Event with an unknown status', http: { method: 'POST', path: '/tracking-events', headers: {}, body: { shipmentId: 500103, status: 'LOST_AT_SEA' } } },
    { label: 'Events of shipment 500103', http: { method: 'GET', path: '/shipments/500103/events' } },
    { label: 'Events of an unknown shipment', http: { method: 'GET', path: '/shipments/777/events' } },
  ],
  runs: [
    { label: 'A picked up event is stored and answered 201', trigger: post('/tracking-events', { shipmentId: 500103, status: 'PICKED_UP', location: 'Dublin hub' }), expect: { status: 201, bodyHas: 'stored', logHas: 'stored for shipment 500103' } },
    { label: 'An unknown status gets 400', trigger: post('/tracking-events', { shipmentId: 500103, status: 'LOST_AT_SEA' }), expect: { status: 400, bodyHas: 'known status', handled: 'APP:BAD_EVENT' } },
    { label: 'A missing shipment id gets 400', trigger: post('/tracking-events', { status: 'PICKED_UP' }), expect: { status: 400, handled: 'APP:BAD_EVENT' } },
    { label: 'An event for a missing shipment answers 422 and logs the body', case: 'The shipment does not exist', trigger: post('/tracking-events', { shipmentId: 999999, status: 'PICKED_UP' }), expect: { status: 422, bodyHas: 'Unknown shipment', logHas: 'Rejected event[\\s\\S]*999999' } },
    { label: 'The database is down: 503', case: 'The Oracle database is down', trigger: post('/tracking-events', { shipmentId: 500103, status: 'PICKED_UP' }), expect: { status: 503, bodyHas: 'not available', handled: 'DB:CONNECTIVITY' } },
    { label: 'A failed update answers 500 and the log says rolled back', case: 'The shipment update fails', trigger: post('/tracking-events', { shipmentId: 500103, status: 'PICKED_UP' }), expect: { status: 500, bodyHas: 'not stored', logHas: 'rolled back' } },
    { label: 'The events of a shipment are listed', trigger: get('/shipments/500103/events'), expect: { status: 200, bodyHas: 'Dublin hub' } },
    { label: 'A shipment without events is 404', trigger: get('/shipments/777/events'), expect: { status: 404, bodyHas: 'No events' } },
  ],
})

const file = (path, content) => ({ file: { path, content } })
const tick = (flow) => ({ schedule: { flow } })

const STOCK = 'sku,warehouse,available\nH-100,DUB-1,40\nH-200,DUB-1,7\n'
const BAD_STOCK = 'sku,warehouse,available\nH-100,DUB-1,many\n'
const NO_STOCK = 'sku,warehouse,available\n'
const stockApi = (extra) => ({ systems: { http: [{ method: 'POST', path: '/v1/stock/bulk', ...extra }] } })
Object.assign(SFTP, {
  scenario: {
    systems: {
      http: [{ method: 'POST', path: '/v1/stock/bulk', respond: { status: 200, body: { accepted: 2 } } }],
      files: { '/archive/stock-0900.csv': STOCK, '/archive/stock-bad.csv': BAD_STOCK, '/archive/stock-empty.csv': NO_STOCK },
    },
    properties: { 'mule.key': 'test-key', 'sftp.identityFile': 'test-only-key-file' },
  },
  cases: [
    { label: 'The stock API answers 503', patch: stockApi({ respond: { status: 503, body: { message: 'Service unavailable' } } }) },
    { label: 'The stock API is slow', patch: stockApi({ respond: { status: 200, body: {} }, latencyMs: 20000 }) },
    { label: 'The stock API fails twice, then works', patch: stockApi({ responses: [{ status: 503 }, { status: 503 }, { status: 200, body: { accepted: 2 } }] }) },
  ],
  requests: [
    { label: 'A good stock file arrives', trigger: file('/in/stock-0900.csv', STOCK) },
    { label: 'A file with a word as quantity', trigger: file('/in/stock-bad.csv', BAD_STOCK) },
    { label: 'A file with a header only', trigger: file('/in/stock-empty.csv', NO_STOCK) },
    { label: 'The connectivity check runs', trigger: tick('connectivity-check-flow') },
  ],
  runs: [
    { label: 'A good file is sent and archived', trigger: file('/in/stock-0900.csv', STOCK), expect: { logHas: 'stock-0900.csv: archived' } },
    { label: 'A bad quantity goes to the error folder', trigger: file('/in/stock-bad.csv', BAD_STOCK), expect: { logHas: 'Bad file stock-bad.csv', handled: 'EXPRESSION' } },
    { label: 'An empty file goes to the error folder', trigger: file('/in/stock-empty.csv', NO_STOCK), expect: { logHas: 'header and no lines', handled: 'APP:EMPTY_FILE' } },
    { label: 'The API stays at 503: alert and error folder', case: 'The stock API answers 503', trigger: file('/in/stock-0900.csv', STOCK), expect: { logHas: 'ALERT MULE:RETRY_EXHAUSTED[\\s\\S]*Bad file stock-0900.csv', handled: 'MULE:RETRY_EXHAUSTED' } },
    { label: 'A slow API times out and raises the alert', case: 'The stock API is slow', trigger: file('/in/stock-0900.csv', STOCK), expect: { logHas: 'HTTP:TIMEOUT[\\s\\S]*ALERT', handled: 'MULE:RETRY_EXHAUSTED' } },
    { label: 'A retry succeeds', case: 'The stock API fails twice, then works', trigger: file('/in/stock-0900.csv', STOCK), expect: { logHas: 'attempt 2[\\s\\S]*stock-0900.csv: archived' } },
  ],
})

const RECEIPTS = { 'receipt-1.xml': '<receipt/>', 'receipt-2.xml': '<receipt/>' }
Object.assign(FTP, {
  scenario: {
    systems: { files: { '/done/store-001-20261113.zip': 'zip', '/done/store-002-20261113.zip': 'zip', '/done/sales.zip': 'zip' } },
    properties: { 'mule.key': 'test-key', 'ftp.password': 'test-only-password' },
  },
  cases: [
    { label: 'Only some stores sent a zip', patch: { properties: { 'pos.expectedStores': '40' } } },
    { label: 'Every store sent its zip', patch: { properties: { 'pos.expectedStores': '3' } } },
    { label: 'The rejected zip is no longer on the server', patch: { systems: { files: { '/done/sales.zip': null } } } },
  ],
  requests: [
    { label: 'A store zip arrives', trigger: file('/outbox/store-001-20261113.zip', RECEIPTS) },
    { label: 'A zip with a wrong name arrives', trigger: file('/outbox/sales.zip', RECEIPTS) },
    { label: 'The morning check runs', trigger: tick('missing-stores-flow') },
  ],
  runs: [
    { label: 'The receipts of a zip are counted', trigger: file('/outbox/store-001-20261113.zip', RECEIPTS), expect: { logHas: 'Extracted 2 receipts from store-001-20261113.zip' } },
    { label: 'A wrong name is warned and moved to error', trigger: file('/outbox/sales.zip', RECEIPTS), expect: { logHas: 'sales.zip is rejected', handled: 'APP:BAD_ZIP_NAME' } },
    { label: 'Missing stores are warned', case: 'Only some stores sent a zip', trigger: tick('missing-stores-flow'), expect: { logHas: 'Only 3 of 40 stores' } },
    { label: 'All stores are in', case: 'Every store sent its zip', trigger: tick('missing-stores-flow'), expect: { logHas: 'All stores sent their zip' } },
    { label: 'A failed move is logged', case: 'The rejected zip is no longer on the server', trigger: file('/outbox/sales.zip', RECEIPTS), expect: { logHas: 'FTP:ILLEGAL_PATH' } },
  ],
})

const CUSTOMERS = [
  { customer_id: 'C-101', name: 'Aoife Byrne', email: 'aoife@example.com', changed_at: '2026-11-13T08:00:00Z' },
  { customer_id: 'C-102', name: 'Liam Walsh', email: 'liam.example.com', changed_at: '2026-11-13T09:00:00Z' },
]
const customerTable = (rows) => ({ customers: { key: 'customer_id', columns: ['customer_id', 'name', 'email', 'changed_at'], rows } })
const vault = (extra) => ({ method: 'GET', path: '/secrets/{name}', ...extra })
const goodBlob = { method: 'PUT', path: '/customer-exports/daily/{file}', respond: { status: 201 } }
Object.assign(BLOB, {
  scenario: {
    systems: {
      db: { tables: customerTable(CUSTOMERS) },
      http: [vault({ respond: { status: 200, body: { value: 'sv=2022-11-02&sig=test-only' } } }), goodBlob, { method: 'PUT', path: '/customer-exports/daily/rejects/{file}', respond: { status: 201 } }],
    },
    properties: { 'mule.key': 'test-key', 'crm.password': 'test-only-password' },
  },
  cases: [
    { label: 'The Key Vault refuses with 403', patch: { systems: { http: [vault({ respond: { status: 403, body: { message: 'Forbidden' } } })] } } },
    { label: 'The CRM database is down', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } },
    { label: 'No customer changed', patch: { systems: { db: { tables: customerTable([]) } } } },
    { label: 'Blob Storage answers 503', patch: { systems: { http: [{ ...goodBlob, respond: { status: 503 } }] } } },
  ],
  requests: [
    { label: 'Run the export by hand', http: { method: 'POST', path: '/exports/run' } },
    { label: 'The nightly export runs', trigger: tick('customer-export-flow') },
  ],
  runs: [
    { label: 'A run by hand exports and rejects one row', trigger: post('/exports/run'), expect: { status: 202, bodyHas: 'exported', logHas: 'rejected 1 rows' } },
    { label: 'The nightly run exports', trigger: tick('customer-export-flow'), expect: { logHas: 'Exported to daily/customers-' } },
    { label: 'A refused vault fails the run', case: 'The Key Vault refuses with 403', trigger: post('/exports/run'), expect: { status: 500, logHas: 'Key Vault refused', handled: 'MULE:RETRY_EXHAUSTED' } },
    { label: 'A database that is down fails the run', case: 'The CRM database is down', trigger: post('/exports/run'), expect: { status: 500, logHas: 'CRM database is down', handled: 'DB:CONNECTIVITY' } },
    { label: 'No changes means no upload', case: 'No customer changed', trigger: tick('customer-export-flow'), expect: { logHas: 'nothing uploaded', handled: 'APP:NO_CHANGES' } },
    { label: 'A failed upload fails the run', case: 'Blob Storage answers 503', trigger: post('/exports/run'), expect: { status: 500, logHas: 'Blob upload failed', handled: 'HTTP:SERVICE_UNAVAILABLE' } },
  ],
})

const listing = { method: 'GET', path: '/scanner-files/scans', respond: { status: 200, body: { EnumerationResults: { Entries: { File: { Name: 'SCAN-0001.csv' } } } } } }
const scan = (body) => ({ method: 'GET', path: '/scanner-files/scans/{file}', respond: { status: 200, body } })
Object.assign(FILES, {
  scenario: {
    systems: {
      http: [
        listing,
        scan('bin,sku,counted\nA-01-03,H-100,12\nA-02-11,H-200,3\n'),
        { method: 'PUT', path: '/scanner-files/picks/picks.csv', respond: { status: 201 } },
        { method: 'PUT', path: '/scanner-files/errors/{file}', respond: { status: 201 } },
      ],
    },
    properties: { 'mule.key': 'test-key', 'secure::share.sas': '?sv=2022-11-02&sig=test-only' },
  },
  cases: [
    { label: 'A scan file does not parse', patch: { systems: { http: [scan('bin,sku,counted\nA-01-03,H-100,twelve\n')] } } },
    { label: 'The share is not reachable', patch: { systems: { http: [{ ...listing, respond: { fault: 'CONNECTIVITY' } }] } } },
    { label: 'The SAS has expired (403)', patch: { systems: { http: [{ ...listing, respond: { status: 403 } }] } } },
    { label: 'The scans directory is missing (404)', patch: { systems: { http: [{ ...listing, respond: { status: 404 } }] } } },
  ],
  requests: [
    { label: 'Look for new scan files', trigger: tick('scans-flow') },
    { label: 'Write the pick list', trigger: tick('picks-flow') },
  ],
  runs: [
    { label: 'A new scan file is booked', trigger: tick('scans-flow'), expect: { logHas: 'Booked 2 bin counts from SCAN-0001.csv' } },
    { label: 'The pick list is written', trigger: tick('picks-flow'), expect: { logHas: 'Pick list written' } },
    { label: 'A bad scan file is warned and kept in errors', case: 'A scan file does not parse', trigger: tick('scans-flow'), expect: { logHas: 'SCAN-0001.csv does not parse', handled: 'EXPRESSION' } },
    { label: 'An unreachable share is warned', case: 'The share is not reachable', trigger: tick('scans-flow'), expect: { logHas: 'not reachable', handled: 'HTTP:CONNECTIVITY' } },
    { label: 'An expired SAS raises the alert', case: 'The SAS has expired (403)', trigger: tick('scans-flow'), expect: { logHas: 'SAS is expired[\\s\\S]*ALERT', handled: 'HTTP:FORBIDDEN' } },
    { label: 'A missing directory is warned', case: 'The scans directory is missing (404)', trigger: tick('scans-flow'), expect: { logHas: 'does not exist', handled: 'HTTP:NOT_FOUND' } },
  ],
})

const token = { method: 'POST', path: '/{tenant}/oauth2/v2.0/token', respond: { status: 200, body: { access_token: 'test-token' } } }
Object.assign(KV, {
  scenario: {
    systems: {
      http: [token, vault({ respond: { status: 200, body: { value: 'test-only-password' } } })],
      db: {
        vendor: 'SQL Server',
        tables: {
          orders: { key: 'order_id', columns: ['order_id', 'customer_id', 'total', 'copied'], rows: [{ order_id: 'O-1001', customer_id: 'C-101', total: 89.5, copied: 0 }, { order_id: 'O-1002', customer_id: 'C-102', total: 42, copied: 0 }] },
          order_history: { key: 'order_id', columns: ['order_id', 'customer_id', 'total'], rows: [] },
        },
      },
    },
    properties: { 'mule.key': 'test-key', 'secure::kv.client.secret': 'test-only-secret' },
  },
  cases: [
    { label: 'The secret version is disabled (403)', patch: { systems: { http: [vault({ respond: { status: 403 } })] } } },
    { label: 'The app registration is refused (401)', patch: { systems: { http: [{ ...token, respond: { status: 401 } }] } } },
    { label: 'The secret does not exist (404)', patch: { systems: { http: [vault({ respond: { status: 404 } })] } } },
    { label: 'The vault is slow', patch: { systems: { http: [vault({ respond: { status: 200, body: {} }, latencyMs: 15000 })] } } },
    { label: 'The database refuses the login', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } },
  ],
  requests: [
    { label: 'Is the vault readable?', http: { method: 'GET', path: '/health' } },
    { label: 'The sync runs', trigger: tick('history-sync-flow') },
  ],
  runs: [
    { label: 'New orders are copied', trigger: tick('history-sync-flow'), expect: { logHas: 'Copied 2 orders' } },
    { label: 'The health check reads the secret', trigger: get('/health'), expect: { status: 200, bodyHas: 'readable' } },
    { label: 'A disabled version is logged with 403', case: 'The secret version is disabled (403)', trigger: tick('history-sync-flow'), expect: { logHas: 'refused the read with status 403', handled: 'MULE:RETRY_EXHAUSTED' } },
    { label: 'Health says 503 when the vault refuses', case: 'The secret version is disabled (403)', trigger: get('/health'), expect: { status: 503, bodyHas: 'not available' } },
    { label: 'A refused app registration is logged', case: 'The app registration is refused (401)', trigger: tick('history-sync-flow'), expect: { logHas: 'app registration was refused', handled: 'HTTP:UNAUTHORIZED' } },
    { label: 'A missing secret is logged', case: 'The secret does not exist (404)', trigger: tick('history-sync-flow'), expect: { logHas: 'secret does not exist', handled: 'MULE:RETRY_EXHAUSTED' } },
    { label: 'A silent vault is retried and logged', case: 'The vault is slow', trigger: tick('history-sync-flow'), expect: { logHas: 'vault does not answer', handled: 'MULE:RETRY_EXHAUSTED' } },
    { label: 'A refused login is logged', case: 'The database refuses the login', trigger: tick('history-sync-flow'), expect: { logHas: 'svc_order_history was refused', handled: 'DB:CONNECTIVITY' } },
  ],
})

export const PROJECT = {
  'p-setup-sftp': SFTP,
  'p-setup-ftp': FTP,
  'p-setup-azure-blob': BLOB,
  'p-setup-azure-files': FILES,
  'p-setup-key-vault': KV,
  'p-setup-sqlserver': SQL,
  'p-setup-oracle': ORA,
}
