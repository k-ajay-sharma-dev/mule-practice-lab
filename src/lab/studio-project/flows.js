// Project tasks of the flow labs (p-studio-fl-*): each integration of the Flow Design tab built as a project of several Mule
// files, several flows and sub-flows, the failure scenarios, and a properties file.
import { chk } from './kit.js'
import { wrapMule } from '../../studio/lab-task.js'

// a Mule file from its elements ('@{' is a property placeholder, written so the template strings do not read it)
const M = (body) => wrapMule(body.replace(/@\{/g, '${'))
// every pattern must be found, in any order
const all = (...p) => p.map((x) => `(?=.*?${x})`).join('')
// the project of an integration: the main file keeps the name of the empty file the lab starts with
const files = (name, { main, global, common, yaml, extra = {} }) => ({
  [`src/main/mule/${name}-integration.xml`]: M(main),
  // (the checker of the labs reads every Mule file as a design, so global.xml holds one small sub-flow too)
  'src/main/mule/global.xml': M(`${global}\n  <sub-flow name="log-settings">\n    <logger level="INFO" message="#['Settings loaded for ' ++ app.name]"/>\n  </sub-flow>`),
  'src/main/mule/common.xml': M(common),
  'src/main/resources/config.yaml': yaml,
  ...extra,
})
const logSub = (name = 'log-step') => `<sub-flow name="${name}">
    <logger level="INFO" message="#['Step in ' ++ flow.name ++ ', correlationId=' ++ correlationId]"/>
  </sub-flow>`
const PROPS = '<configuration-properties file="config.yaml"/>\n  <configuration defaultErrorHandler-ref="global-error-handler"/>'
const G = 'Project files'
const GC = 'Global configuration'
const GS = 'Sub-flows'
const GF = 'Failure scenarios'
const GP = 'Properties'

// the project files and global checks every project has (names of the main file and of the connector configurations differ)
const base = (name, cfgs) => [
  chk(G, `Create global.xml for the ${cfgs}, the properties file and the global error handler`, { in: 'global.xml', has: '<configuration-properties' }),
  chk(G, `Create ${name}-integration.xml for the flows of the integration`, { in: `${name}-integration.xml`, has: '<flow\\s' }),
  chk(G, 'Create common.xml for the sub-flows and the error handler the flows share', { in: 'common.xml', has: '<sub-flow\\s' }),
  chk(GC, 'Load config.yaml with a configuration-properties element in global.xml', { in: 'global.xml', has: '<configuration-properties[^>]*config\\.yaml' }),
  chk(GC, 'Set the default error handler of the application to global-error-handler', { in: 'global.xml', has: '<configuration[^>]*defaultErrorHandler-ref="global-error-handler"' }),
  chk(GF, 'Define the error handler named global-error-handler in common.xml with an on-error-propagate that logs the error', { in: 'common.xml', has: '<error-handler\\s+name="global-error-handler".*?<on-error-propagate.*?<logger' }),
]

export const PROJECT = {}

// ---------------------------------------------------------------------------------------------------------------------
// 151 Smart meter readings: Anypoint MQ, PostgreSQL, manual acknowledgement
PROJECT['p-studio-fl-151'] = {
  brief:
    'Harrowgate Energy gets half hourly smart meter readings on the Anypoint MQ queue meter-readings and saves them in the PostgreSQL table meter_readings. Billing runs from that table, so a reading may leave the queue only once it is saved. Build the project as a team would: a global file, the flow file, and a common file with the sub-flows and the global error handler, with names and settings in config.yaml. Handle three failures: the database is down (give the reading back to the queue and warn), the reading is a duplicate (it is already saved, so acknowledge it), and the reading is invalid (park it on a dead letter queue so it does not block the queue).',
  checks: [
    ...base('fl-151', 'Anypoint MQ and PostgreSQL configurations'),
    chk(GC, 'Add an anypoint-mq:config and a db:config for PostgreSQL to global.xml', { in: 'global.xml', has: all('<anypoint-mq:config', '<db:config') }),
    chk(GC, 'Give the database connection a reconnection with a count and a frequency', { in: 'global.xml', has: '<db:config(?:(?!</db:config>).)*<reconnect' }),
    chk('Flow save-meter-readings', 'Subscribe to the queue in flow save-meter-readings with acknowledgementMode MANUAL', { flow: 'save-meter-readings', has: '<anypoint-mq:subscriber[^>]*acknowledgementMode="MANUAL"' }),
    chk('Flow save-meter-readings', 'Keep the ack token in a variable named ackToken', { flow: 'save-meter-readings', has: '<set-variable[^>]*variableName="ackToken"' }),
    chk('Flow save-meter-readings', 'Call sub-flow validate-reading, then sub-flow insert-reading, then acknowledge with anypoint-mq:ack', { flow: 'save-meter-readings', has: 'flow-ref name="validate-reading".*?flow-ref name="insert-reading".*?<anypoint-mq:ack' }),
    chk('Flow save-meter-readings', 'Call sub-flow log-step so every run logs the correlationId', { flow: 'save-meter-readings', has: 'flow-ref name="log-step"' }),
    chk(GS, 'Sub-flow validate-reading checks that readingId is not blank and kwh is not negative with validation components', { flow: 'validate-reading', has: all('<validation:is-not-blank-string', '<validation:is-true') }),
    chk(GS, 'Sub-flow insert-reading inserts the row into meter_readings with a db:insert', { flow: 'insert-reading', has: '<db:insert.*?meter_readings' }),
    chk(GS, 'Sub-flow send-to-dead-letter publishes the reading to the dead letter queue with anypoint-mq:publish', { flow: 'send-to-dead-letter', has: '<anypoint-mq:publish' }),
    chk(GS, 'Sub-flow log-step logs the correlationId', { flow: 'log-step', has: '<logger.*?correlationId' }),
    chk(GF, 'Database down: on-error-continue for DB:CONNECTIVITY logs a WARN and calls anypoint-mq:nack', { flow: 'save-meter-readings', has: '<on-error-continue[^>]*DB:CONNECTIVITY.*?level="WARN".*?<anypoint-mq:nack' }),
    chk(GF, 'Duplicate reading: on-error-continue for DB:QUERY_EXECUTION acknowledges the message with anypoint-mq:ack', { flow: 'save-meter-readings', has: '<on-error-continue[^>]*DB:QUERY_EXECUTION.*?<anypoint-mq:ack' }),
    chk(GF, 'Invalid reading: on-error-continue for a VALIDATION error calls send-to-dead-letter and then acknowledges', { flow: 'save-meter-readings', has: '<on-error-continue[^>]*VALIDATION:.*?flow-ref name="send-to-dead-letter".*?<anypoint-mq:ack' }),
    chk(GP, 'In config.yaml set mq readingsQueue to meter-readings', { in: 'config.yaml', has: 'readingsQueue:\\s*"?meter-readings' }),
    chk(GP, 'In config.yaml set mq deadLetterQueue to meter-readings-dlq', { in: 'config.yaml', has: 'deadLetterQueue:\\s*"?meter-readings-dlq' }),
    chk(GP, 'In config.yaml set the database reconnectCount to 3', { in: 'config.yaml', has: 'reconnectCount:\\s*"?3' }),
    chk(GP, 'Read the queue name from a property in the subscriber, with the placeholder @{mq.readingsQueue}'.replace('@', '$'), { in: 'fl-151-integration.xml', has: '<anypoint-mq:subscriber[^>]*destination="\\$\\{mq\\.readingsQueue\\}"' }),
  ],
  fixedFiles: files('fl-151', {
    global: `${PROPS}
  <anypoint-mq:config name="Anypoint_MQ_Config">
    <anypoint-mq:connection url="@{mq.url}" clientId="@{secure::mq.clientId}" clientSecret="@{secure::mq.clientSecret}"/>
  </anypoint-mq:config>
  <db:config name="PostgreSQL_Config">
    <db:generic-connection url="jdbc:postgresql://@{pg.host}:@{pg.port}/@{pg.database}" driverClassName="org.postgresql.Driver" user="@{secure::pg.user}" password="@{secure::pg.password}">
      <reconnection>
        <reconnect count="@{db.reconnectCount}" frequency="@{db.reconnectFrequencyMs}"/>
      </reconnection>
    </db:generic-connection>
  </db:config>`,
    main: `<flow name="save-meter-readings">
    <anypoint-mq:subscriber config-ref="Anypoint_MQ_Config" destination="@{mq.readingsQueue}" acknowledgementMode="MANUAL"/>
    <set-variable variableName="ackToken" value="#[attributes.ackToken]"/>
    <flow-ref name="log-step"/>
    <flow-ref name="validate-reading"/>
    <flow-ref name="insert-reading"/>
    <anypoint-mq:ack config-ref="Anypoint_MQ_Config" ackToken="#[vars.ackToken]"/>
    <error-handler>
      <on-error-continue type="DB:CONNECTIVITY">
        <logger level="WARN" message="#['Reading not saved, sent back to the queue: ' ++ error.description]"/>
        <anypoint-mq:nack config-ref="Anypoint_MQ_Config" ackToken="#[vars.ackToken]"/>
      </on-error-continue>
      <on-error-continue type="DB:QUERY_EXECUTION">
        <logger level="INFO" message="#['Reading ' ++ payload.readingId ++ ' is already saved, acknowledged']"/>
        <anypoint-mq:ack config-ref="Anypoint_MQ_Config" ackToken="#[vars.ackToken]"/>
      </on-error-continue>
      <on-error-continue type="VALIDATION:BLANK_STRING, VALIDATION:INVALID_BOOLEAN">
        <flow-ref name="send-to-dead-letter"/>
        <anypoint-mq:ack config-ref="Anypoint_MQ_Config" ackToken="#[vars.ackToken]"/>
      </on-error-continue>
    </error-handler>
  </flow>`,
    common: `<sub-flow name="validate-reading">
    <validation:is-not-blank-string value="#[payload.readingId]" message="readingId is required"/>
    <validation:is-true expression="#[payload.kwh is Number and payload.kwh &gt;= 0]" message="kwh must be zero or more"/>
  </sub-flow>
  <sub-flow name="insert-reading">
    <db:insert config-ref="PostgreSQL_Config">
      <db:sql><![CDATA[INSERT INTO meter_readings (reading_id, meter_id, read_at, kwh) VALUES (:readingId, :meterId, :readAt, :kwh)]]></db:sql>
      <db:input-parameters><![CDATA[#[{ readingId: payload.readingId, meterId: payload.meterId, readAt: payload.readAt, kwh: payload.kwh }]]]></db:input-parameters>
    </db:insert>
  </sub-flow>
  <sub-flow name="send-to-dead-letter">
    <logger level="WARN" message="#['Invalid reading parked: ' ++ error.description]"/>
    <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="@{mq.deadLetterQueue}"/>
  </sub-flow>
  ${logSub()}
  <error-handler name="global-error-handler">
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Unhandled error in ' ++ flow.name ++ ': ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>`,
    yaml: `http:
  port: "8081"
mq:
  url: "https://mq-eu-west-1.anypoint.mulesoft.com/api/v1"
  readingsQueue: "meter-readings"
  deadLetterQueue: "meter-readings-dlq"
pg:
  host: "localhost"
  port: "5432"
  database: "billing"
db:
  reconnectCount: "3"
  reconnectFrequencyMs: "2000"
`,
  }),
}

// ---------------------------------------------------------------------------------------------------------------------
// 163 Expense receipts to Azure Blob Storage
PROJECT['p-studio-fl-163'] = {
  brief:
    'Fenwick Consulting staff send expense receipts to POST /receipts as JSON with employeeId, fileName and content. Each receipt is stored as a PDF in the Azure Blob Storage container expense-receipts under a name that never repeats: receipts/employee/uuid-fileName. Answer 201 with the blob name. Build it as a project: a global file with the HTTP listener, the request configuration for the blob storage REST API and properties, the flow file, and a common file with sub-flows and the global error handler. Handle failures: blob storage unreachable (503), an incomplete receipt (400), a receipt over the size limit (413), and any other error (500 through the global handler).',
  checks: [
    ...base('fl-163', 'HTTP listener, Azure Blob Storage request configuration'),
    chk(GC, 'Add an http:listener-config and an http:request-config for the blob storage account (HTTPS, host from azure.account) to global.xml', { in: 'global.xml', has: all('<http:listener-config', '<http:request-config[^>]*>.*?<http:request-connection[^>]*blob\\.core\\.windows\\.net') }),
    chk('Flow store-expense-receipt', 'Flow store-expense-receipt listens on POST /receipts', { flow: 'store-expense-receipt', has: '<http:listener[^>]*path="/receipts"' }),
    chk('Flow store-expense-receipt', 'The listener sends vars.httpStatus as the response status code', { flow: 'store-expense-receipt', has: '<http:response[^>]*vars\\.httpStatus' }),
    chk('Flow store-expense-receipt', 'Call validate-receipt, then build-blob-name, then upload-receipt, then reply-created', { flow: 'store-expense-receipt', has: 'flow-ref name="validate-receipt".*?flow-ref name="build-blob-name".*?flow-ref name="upload-receipt".*?flow-ref name="reply-created"' }),
    chk(GS, 'Sub-flow validate-receipt raises the error type APP:TOO_LARGE with raise-error when the content is over the size limit', { flow: 'validate-receipt', has: '<raise-error[^>]*APP:TOO_LARGE' }),
    chk(GS, 'Sub-flow validate-receipt checks employeeId, fileName and content with validation components', { flow: 'validate-receipt', has: '<validation:is-not-blank-string' }),
    chk(GS, 'Sub-flow build-blob-name sets variable blobName with uuid() so two uploads never share a name', { flow: 'build-blob-name', has: 'variableName="blobName".*?uuid\\(\\)' }),
    chk(GS, 'Sub-flow upload-receipt uploads the content with an http:request PUT (Put Blob) with x-ms-blob-type BlockBlob and Content-Type application/pdf', { flow: 'upload-receipt', has: '<http:request[^>]*method="PUT".*?x-ms-blob-type.*?BlockBlob.*?application/pdf' }),
    chk(GS, 'Sub-flow upload-receipt retries the upload with until-successful before it gives up', { flow: 'upload-receipt', has: '<until-successful' }),
    chk(GS, 'Sub-flow reply-created sets httpStatus 201 and a JSON body with blobName', { flow: 'reply-created', has: 'variableName="httpStatus"[^>]*201.*?blobName' }),
    chk(GF, 'Storage unreachable: on-error-propagate for HTTP:CONNECTIVITY and MULE:RETRY_EXHAUSTED answers 503 with "Receipt not stored, please try again"', { in: 'common.xml', has: '<on-error-propagate[^>]*HTTP:CONNECTIVITY[^>]*MULE:RETRY_EXHAUSTED.*?503.*?Receipt not stored, please try again' }),
    chk(GF, 'Incomplete receipt: on-error-propagate for VALIDATION:BLANK_STRING answers 400', { in: 'common.xml', has: '<on-error-propagate[^>]*VALIDATION:BLANK_STRING.*?400' }),
    chk(GF, 'Receipt too large: on-error-propagate for APP:TOO_LARGE answers 413', { in: 'common.xml', has: '<on-error-propagate[^>]*APP:TOO_LARGE.*?413' }),
    chk(GF, 'Any other error: the last on-error-propagate of the global handler answers 500', { in: 'common.xml', has: '<on-error-propagate>(?:(?!</on-error-propagate>).)*500' }),
    chk(GP, 'In config.yaml set the Azure container to expense-receipts', { in: 'config.yaml', has: 'container:\\s*"?expense-receipts' }),
    chk(GP, 'In config.yaml set maxBytes, the largest receipt in bytes', { in: 'config.yaml', has: 'maxBytes:\\s*"?\\d+' }),
    chk(GP, 'In config.yaml set the number of upload retries to 3', { in: 'config.yaml', has: 'retries:\\s*"?3' }),
  ],
  fixedFiles: files('fl-163', {
    global: `${PROPS}
  <http:listener-config name="HTTP_Listener_config">
    <http:listener-connection host="0.0.0.0" port="@{http.port}"/>
  </http:listener-config>
  <http:request-config name="Blob_Config">
    <http:request-connection protocol="HTTPS" host="@{azure.account}.blob.core.windows.net" port="443">
      <reconnection>
        <reconnect count="@{azure.retries}" frequency="@{azure.retryMs}"/>
      </reconnection>
    </http:request-connection>
  </http:request-config>`,
    main: `<flow name="store-expense-receipt">
    <http:listener config-ref="HTTP_Listener_config" path="/receipts" allowedMethods="POST">
      <http:response statusCode="#[vars.httpStatus default 200]"/>
      <http:error-response statusCode="#[vars.httpStatus default 500]">
        <http:body>#[payload]</http:body>
      </http:error-response>
    </http:listener>
    <flow-ref name="log-step"/>
    <flow-ref name="validate-receipt"/>
    <flow-ref name="build-blob-name"/>
    <set-payload value="#[payload.content]"/>
    <flow-ref name="upload-receipt"/>
    <flow-ref name="reply-created"/>
  </flow>
  <flow name="receipt-health">
    <http:listener config-ref="HTTP_Listener_config" path="/receipts/health" allowedMethods="GET"/>
    <set-payload value="#[output application/json --- { status: 'UP' }]"/>
  </flow>`,
    common: `<sub-flow name="validate-receipt">
    <validation:is-not-blank-string value="#[payload.employeeId]" message="employeeId is required"/>
    <validation:is-not-blank-string value="#[payload.fileName]" message="fileName is required"/>
    <validation:is-not-blank-string value="#[payload.content]" message="content is required"/>
    <choice>
      <when expression="#[sizeOf(payload.content) &gt; p('receipt.maxBytes') as Number]">
        <raise-error type="APP:TOO_LARGE" description="Receipt is over the size limit"/>
      </when>
    </choice>
  </sub-flow>
  <sub-flow name="build-blob-name">
    <set-variable variableName="blobName" value="#['receipts/' ++ payload.employeeId ++ '/' ++ uuid() ++ '-' ++ payload.fileName]"/>
  </sub-flow>
  <sub-flow name="upload-receipt">
    <until-successful maxRetries="@{azure.retries}" millisBetweenRetries="@{azure.retryMs}">
      <http:request method="PUT" config-ref="Blob_Config" path="#['/' ++ p('azure.container') ++ '/' ++ vars.blobName ++ '?' ++ p('secure::azure.sas')]">
        <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob', 'Content-Type': 'application/pdf' }]</http:headers>
      </http:request>
    </until-successful>
  </sub-flow>
  <sub-flow name="reply-created">
    <set-variable variableName="httpStatus" value="201"/>
    <set-payload value="#[output application/json --- { blobName: vars.blobName }]"/>
  </sub-flow>
  ${logSub()}
  <error-handler name="global-error-handler">
    <on-error-propagate type="HTTP:CONNECTIVITY, MULE:RETRY_EXHAUSTED">
      <logger level="ERROR" message="#['Blob storage not reachable: ' ++ error.description]"/>
      <set-variable variableName="httpStatus" value="503"/>
      <set-payload value="#[output application/json --- { message: 'Receipt not stored, please try again' }]"/>
    </on-error-propagate>
    <on-error-propagate type="VALIDATION:BLANK_STRING">
      <set-variable variableName="httpStatus" value="400"/>
      <set-payload value="#[output application/json --- { message: error.description }]"/>
    </on-error-propagate>
    <on-error-propagate type="APP:TOO_LARGE">
      <set-variable variableName="httpStatus" value="413"/>
      <set-payload value="#[output application/json --- { message: error.description }]"/>
    </on-error-propagate>
    <on-error-propagate>
      <logger level="ERROR" message="#['Unhandled error: ' ++ error.description]"/>
      <set-variable variableName="httpStatus" value="500"/>
      <set-payload value="#[output application/json --- { message: 'Unexpected error' }]"/>
    </on-error-propagate>
  </error-handler>`,
    yaml: `http:
  port: "8081"
azure:
  account: "fenwickreceipts"
  container: "expense-receipts"
  retries: "3"
  retryMs: "2000"
receipt:
  maxBytes: "10485760"
`,
  }),
}

// ---------------------------------------------------------------------------------------------------------------------
// 200 Stock count files from FTP into SQL Server
PROJECT['p-studio-fl-200'] = {
  brief:
    'Brightmart stores upload weekly stock count CSV files named COUNT_store_date.csv to the head office FTP folder /stockcount/in. Load each line into the SQL Server table dbo.stock_count_staging with the file name, the count as a number, then move the file to /stockcount/archive. Any file that cannot be loaded goes to /stockcount/error. Slow stores take a minute to upload, so wait until the file stops growing. Build a project with a global file, a flow file, and a common file with sub-flows and the global error handler, with folders and timings in config.yaml. Handle these failures: a count that is not a number, SQL Server down, and an empty file.',
  checks: [
    ...base('fl-200', 'FTP and SQL Server configurations'),
    chk(GC, 'Add an ftp:config and a db:config with a db:mssql-connection to global.xml', { in: 'global.xml', has: all('<ftp:config', '<db:mssql-connection') }),
    chk('Flow stock-counts-in', 'Flow stock-counts-in starts with an ftp:listener that has a timeBetweenSizeCheck so it waits for the upload to finish', { flow: 'stock-counts-in', has: '<ftp:listener[^>]*timeBetweenSizeCheck' }),
    chk('Flow stock-counts-in', 'Keep attributes.path in variable filePath and attributes.fileName in variable fileName', { flow: 'stock-counts-in', has: all('variableName="filePath"', 'variableName="fileName"') }),
    chk('Flow stock-counts-in', 'Call map-stock-rows, then load-stock-rows, then archive-count-file', { flow: 'stock-counts-in', has: 'flow-ref name="map-stock-rows".*?flow-ref name="load-stock-rows".*?flow-ref name="archive-count-file"' }),
    chk('Flow error-folder-report', 'Flow error-folder-report runs on a scheduler and lists the error folder with ftp:list', { flow: 'error-folder-report', has: '<scheduler.*?<ftp:list' }),
    chk(GS, 'Sub-flow map-stock-rows checks the file has rows and uses a Transform Message with counted_qty as Number', { flow: 'map-stock-rows', has: '<validation:is-not-empty-collection.*?counted_qty:\\s*r\\.counted_qty as Number' }),
    chk(GS, 'Sub-flow load-stock-rows loads the rows with a db:bulk-insert into dbo.stock_count_staging', { flow: 'load-stock-rows', has: '<db:bulk-insert.*?dbo\\.stock_count_staging' }),
    chk(GS, 'Sub-flow archive-count-file moves the file with ftp:move to the archive folder', { flow: 'archive-count-file', has: '<ftp:move[^>]*targetPath="[^"]*archiveDir' }),
    chk(GS, 'Sub-flow park-count-file moves the file with ftp:move to the error folder', { flow: 'park-count-file', has: '<ftp:move[^>]*targetPath="[^"]*errorDir' }),
    chk(GS, 'Sub-flow log-step logs the correlationId', { flow: 'log-step', has: '<logger.*?correlationId' }),
    chk(GF, 'Count that is not a number: on-error-continue for MULE:EXPRESSION calls park-count-file', { flow: 'stock-counts-in', has: '<on-error-continue[^>]*MULE:EXPRESSION.*?flow-ref name="park-count-file"' }),
    chk(GF, 'SQL Server down: on-error-continue for DB:CONNECTIVITY logs an ERROR and calls park-count-file', { flow: 'stock-counts-in', has: '<on-error-continue[^>]*DB:CONNECTIVITY.*?level="ERROR".*?flow-ref name="park-count-file"' }),
    chk(GF, 'Empty file: on-error-continue for VALIDATION:EMPTY_COLLECTION calls park-count-file', { flow: 'stock-counts-in', has: '<on-error-continue[^>]*VALIDATION:EMPTY_COLLECTION.*?flow-ref name="park-count-file"' }),
    chk(GP, 'In config.yaml set ftp inDir to /stockcount/in', { in: 'config.yaml', has: 'inDir:\\s*"?/stockcount/in' }),
    chk(GP, 'In config.yaml set archiveDir to /stockcount/archive and errorDir to /stockcount/error', { in: 'config.yaml', has: all('archiveDir:\\s*"?/stockcount/archive', 'errorDir:\\s*"?/stockcount/error') }),
    chk(GP, 'In config.yaml set the file pattern to COUNT_*.csv and sizeCheckMs to the wait between size checks', { in: 'config.yaml', has: all('pattern:\\s*"?COUNT_\\*\\.csv', 'sizeCheckMs:\\s*"?\\d+') }),
  ],
  fixedFiles: files('fl-200', {
    global: `${PROPS}
  <ftp:config name="FTP_Config">
    <ftp:connection host="@{ftp.host}" port="@{ftp.port}" username="@{secure::ftp.user}" password="@{secure::ftp.password}"/>
  </ftp:config>
  <db:config name="SQL_Server_Config">
    <db:mssql-connection host="@{mssql.host}" port="1433" user="@{secure::mssql.user}" password="@{secure::mssql.password}" databaseName="@{mssql.database}">
      <reconnection>
        <reconnect count="@{mssql.reconnectCount}" frequency="@{mssql.reconnectFrequencyMs}"/>
      </reconnection>
    </db:mssql-connection>
  </db:config>`,
    main: `<flow name="stock-counts-in">
    <ftp:listener config-ref="FTP_Config" directory="@{ftp.inDir}" timeBetweenSizeCheck="@{ftp.sizeCheckMs}" timeBetweenSizeCheckUnit="MILLISECONDS">
      <ftp:matcher filenamePattern="@{ftp.pattern}"/>
    </ftp:listener>
    <set-variable variableName="filePath" value="#[attributes.path]"/>
    <set-variable variableName="fileName" value="#[attributes.fileName]"/>
    <flow-ref name="log-step"/>
    <flow-ref name="map-stock-rows"/>
    <flow-ref name="load-stock-rows"/>
    <flow-ref name="archive-count-file"/>
    <error-handler>
      <on-error-continue type="MULE:EXPRESSION">
        <logger level="WARN" message="#['Count file ' ++ vars.fileName ++ ' has a count that is not a number']"/>
        <flow-ref name="park-count-file"/>
      </on-error-continue>
      <on-error-continue type="DB:CONNECTIVITY">
        <logger level="ERROR" message="#['SQL Server not reachable, file ' ++ vars.fileName ++ ' not loaded']"/>
        <flow-ref name="park-count-file"/>
      </on-error-continue>
      <on-error-continue type="VALIDATION:EMPTY_COLLECTION">
        <logger level="WARN" message="#['Count file ' ++ vars.fileName ++ ' has no rows']"/>
        <flow-ref name="park-count-file"/>
      </on-error-continue>
    </error-handler>
  </flow>
  <flow name="error-folder-report">
    <scheduler>
      <scheduling-strategy>
        <fixed-frequency frequency="@{report.everyMinutes}" timeUnit="MINUTES"/>
      </scheduling-strategy>
    </scheduler>
    <ftp:list config-ref="FTP_Config" directoryPath="@{ftp.errorDir}"/>
    <logger level="WARN" message="#[sizeOf(payload) ++ ' count files wait in the error folder']"/>
  </flow>`,
    common: `<sub-flow name="map-stock-rows">
    <validation:is-not-empty-collection values="#[payload]" message="The count file has no rows"/>
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map ((r) -> {
  file_name: vars.fileName,
  store: r.store,
  sku: r.sku,
  counted_qty: r.counted_qty as Number,
  count_date: r.count_date
})]]></ee:set-payload>
      </ee:message>
    </ee:transform>
  </sub-flow>
  <sub-flow name="load-stock-rows">
    <db:bulk-insert config-ref="SQL_Server_Config">
      <db:sql><![CDATA[INSERT INTO dbo.stock_count_staging (file_name, store, sku, counted_qty, count_date) VALUES (:file_name, :store, :sku, :counted_qty, :count_date)]]></db:sql>
    </db:bulk-insert>
  </sub-flow>
  <sub-flow name="archive-count-file">
    <ftp:move config-ref="FTP_Config" sourcePath="#[vars.filePath]" targetPath="@{ftp.archiveDir}" overwrite="true"/>
    <logger level="INFO" message="#['Count file ' ++ vars.fileName ++ ' loaded and archived']"/>
  </sub-flow>
  <sub-flow name="park-count-file">
    <ftp:move config-ref="FTP_Config" sourcePath="#[vars.filePath]" targetPath="@{ftp.errorDir}" overwrite="true"/>
    <logger level="WARN" message="#['Count file ' ++ vars.fileName ++ ' moved to the error folder']"/>
  </sub-flow>
  ${logSub()}
  <error-handler name="global-error-handler">
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Unhandled error in ' ++ flow.name ++ ': ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>`,
    yaml: `http:
  port: "8081"
ftp:
  host: "ftp.brightmart.example"
  port: "21"
  inDir: "/stockcount/in"
  archiveDir: "/stockcount/archive"
  errorDir: "/stockcount/error"
  pattern: "COUNT_*.csv"
  sizeCheckMs: "10000"
mssql:
  host: "localhost"
  database: "planning"
  reconnectCount: "3"
  reconnectFrequencyMs: "2000"
report:
  everyMinutes: "60"
`,
  }),
}

// ---------------------------------------------------------------------------------------------------------------------
// 058 Price change API: Oracle then an ActiveMQ topic
PROJECT['p-studio-fl-058'] = {
  brief:
    'A retailer\'s pricing tool calls POST /api/prices with sku, zone, price, currency, effectiveFrom and changedBy. Update the row in the Oracle table ITEM_PRICE, then announce a PRICE_CHANGED event on the ActiveMQ topic retail.price.changed. Reject a blank sku or a price of zero or less with 400. If no row matches the sku and zone answer 404 and publish nothing. If the broker is down the price is already saved, so answer 503 for a retry. Build a project with a global file, a flow file, and a common file with sub-flows and one global error handler that picks the status by error type. Keep topic and timeouts in config.yaml.',
  checks: [
    ...base('fl-058', 'HTTP listener, Oracle and ActiveMQ configurations'),
    chk(GC, 'Add an http:listener-config, a db:config with db:oracle-connection and a jms:config to global.xml', { in: 'global.xml', has: all('<http:listener-config', '<db:oracle-connection', '<jms:config') }),
    chk('Flow post-price-change', 'Flow post-price-change listens on POST /api/prices and answers with vars.httpStatus', { flow: 'post-price-change', has: all('<http:listener[^>]*path="/api/prices"', '<http:response[^>]*vars\\.httpStatus') }),
    chk('Flow post-price-change', 'Keep the request in a variable named change before the update replaces the payload', { flow: 'post-price-change', has: '<set-variable[^>]*variableName="change"' }),
    chk('Flow post-price-change', 'Call validate-price-change, then update-price, then publish-price-event', { flow: 'post-price-change', has: 'flow-ref name="validate-price-change".*?flow-ref name="update-price".*?flow-ref name="publish-price-event"' }),
    chk('Flow post-price-change', 'Use a choice on affectedRows that calls raise-error with type APP:NOT_FOUND when no row was updated', { flow: 'post-price-change', has: '<choice>.*?affectedRows.*?<raise-error[^>]*APP:NOT_FOUND' }),
    chk(GS, 'Sub-flow validate-price-change checks the sku is not blank and the price is greater than 0 with validation components', { flow: 'validate-price-change', has: all('<validation:is-not-blank-string', '<validation:is-true') }),
    chk(GS, 'Sub-flow update-price runs a db:update on ITEM_PRICE by SKU and PRICE_ZONE', { flow: 'update-price', has: '<db:update.*?ITEM_PRICE.*?PRICE_ZONE' }),
    chk(GS, 'Sub-flow build-price-event builds the PRICE_CHANGED JSON event with a Transform Message', { flow: 'build-price-event', has: '<ee:transform.*?PRICE_CHANGED' }),
    chk(GS, 'Sub-flow publish-price-event calls build-price-event and publishes with jms:publish to a TOPIC', { flow: 'publish-price-event', has: 'flow-ref name="build-price-event".*?<jms:publish[^>]*destinationType="TOPIC"' }),
    chk(GS, 'Sub-flow log-step logs the correlationId', { flow: 'log-step', has: '<logger.*?correlationId' }),
    chk(GF, 'Bad input: on-error-propagate for VALIDATION:BLANK_STRING and VALIDATION:INVALID_BOOLEAN sets httpStatus 400', { in: 'common.xml', has: '<on-error-propagate[^>]*VALIDATION:BLANK_STRING[^>]*>.*?"400"' }),
    chk(GF, 'SKU or zone not found: on-error-propagate for APP:NOT_FOUND sets httpStatus 404', { in: 'common.xml', has: '<on-error-propagate[^>]*APP:NOT_FOUND[^>]*>.*?"404"' }),
    chk(GF, 'Broker down: on-error-propagate for JMS:CONNECTIVITY logs an ERROR that the price is saved and sets httpStatus 503', { in: 'common.xml', has: '<on-error-propagate[^>]*JMS:CONNECTIVITY.*?level="ERROR".*?"503"' }),
    chk(GF, 'Oracle down: on-error-propagate for DB:CONNECTIVITY sets httpStatus 503', { in: 'common.xml', has: '<on-error-propagate[^>]*DB:CONNECTIVITY[^>]*>.*?"503"' }),
    chk(GP, 'In config.yaml set the topic to retail.price.changed', { in: 'config.yaml', has: 'topic:\\s*"?retail\\.price\\.changed' }),
    chk(GP, 'In config.yaml set the default currency to USD and the broker URL', { in: 'config.yaml', has: all('defaultCurrency:\\s*"?USD', 'brokerUrl:') }),
  ],
  fixedFiles: files('fl-058', {
    global: `${PROPS}
  <http:listener-config name="HTTP_Listener_config">
    <http:listener-connection host="0.0.0.0" port="@{http.port}"/>
  </http:listener-config>
  <db:config name="Oracle_Config">
    <db:oracle-connection host="@{oracle.host}" port="1521" user="@{secure::oracle.user}" password="@{secure::oracle.password}" serviceName="@{oracle.service}">
      <reconnection>
        <reconnect count="@{oracle.reconnectCount}" frequency="@{oracle.reconnectFrequencyMs}"/>
      </reconnection>
    </db:oracle-connection>
  </db:config>
  <jms:config name="JMS_Config">
    <jms:active-mq-connection>
      <jms:factory-configuration brokerUrl="@{jms.brokerUrl}"/>
    </jms:active-mq-connection>
  </jms:config>`,
    main: `<flow name="post-price-change">
    <http:listener config-ref="HTTP_Listener_config" path="/api/prices" allowedMethods="POST">
      <http:response statusCode="#[vars.httpStatus default 200]"/>
      <http:error-response statusCode="#[vars.httpStatus default 500]">
        <http:body>#[payload]</http:body>
      </http:error-response>
    </http:listener>
    <flow-ref name="log-step"/>
    <flow-ref name="validate-price-change"/>
    <set-variable variableName="change" value="#[payload]"/>
    <flow-ref name="update-price"/>
    <choice>
      <when expression="#[payload.affectedRows == 0]">
        <raise-error type="APP:NOT_FOUND" description="#['No price row for ' ++ vars.change.sku ++ ' in zone ' ++ vars.change.zone]"/>
      </when>
      <otherwise>
        <logger level="INFO" message="#['Price updated for ' ++ vars.change.sku]"/>
      </otherwise>
    </choice>
    <flow-ref name="publish-price-event"/>
    <set-payload value="#[output application/json --- { status: 'UPDATED', sku: vars.change.sku, zone: vars.change.zone }]"/>
  </flow>
  <flow name="price-api-health">
    <http:listener config-ref="HTTP_Listener_config" path="/api/prices/health" allowedMethods="GET"/>
    <set-payload value="#[output application/json --- { status: 'UP' }]"/>
  </flow>`,
    common: `<sub-flow name="validate-price-change">
    <validation:is-not-blank-string value="#[payload.sku]" message="sku is required"/>
    <validation:is-true expression="#[(payload.price default 0) &gt; 0]" message="price must be greater than 0"/>
  </sub-flow>
  <sub-flow name="update-price">
    <db:update config-ref="Oracle_Config">
      <db:sql><![CDATA[UPDATE ITEM_PRICE SET PRICE = :price, EFFECTIVE_FROM = :effectiveFrom, CHANGED_BY = :changedBy, CHANGED_AT = SYSTIMESTAMP WHERE SKU = :sku AND PRICE_ZONE = :zone]]></db:sql>
      <db:input-parameters><![CDATA[#[vars.change]]]></db:input-parameters>
    </db:update>
  </sub-flow>
  <sub-flow name="build-price-event">
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  eventType: "PRICE_CHANGED",
  sku: vars.change.sku,
  zone: vars.change.zone,
  price: vars.change.price,
  currency: vars.change.currency default p('price.defaultCurrency'),
  effectiveFrom: vars.change.effectiveFrom
}]]></ee:set-payload>
      </ee:message>
    </ee:transform>
  </sub-flow>
  <sub-flow name="publish-price-event">
    <flow-ref name="build-price-event"/>
    <jms:publish config-ref="JMS_Config" destination="@{jms.topic}" destinationType="TOPIC" persistentDelivery="true"/>
  </sub-flow>
  ${logSub()}
  <error-handler name="global-error-handler">
    <on-error-propagate type="VALIDATION:BLANK_STRING, VALIDATION:INVALID_BOOLEAN, VALIDATION:EMPTY_COLLECTION">
      <set-variable variableName="httpStatus" value="400"/>
      <set-payload value="#[output application/json --- { error: error.description }]"/>
    </on-error-propagate>
    <on-error-propagate type="APP:NOT_FOUND">
      <set-variable variableName="httpStatus" value="404"/>
      <set-payload value="#[output application/json --- { error: error.description }]"/>
    </on-error-propagate>
    <on-error-propagate type="JMS:CONNECTIVITY">
      <logger level="ERROR" message="#['Price saved but event not published for ' ++ vars.change.sku]"/>
      <set-variable variableName="httpStatus" value="503"/>
      <set-payload value="#[output application/json --- { error: 'Price saved, notification pending, please retry' }]"/>
    </on-error-propagate>
    <on-error-propagate type="DB:CONNECTIVITY">
      <set-variable variableName="httpStatus" value="503"/>
      <set-payload value="#[output application/json --- { error: 'Price database not reachable, please retry' }]"/>
    </on-error-propagate>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Unhandled error: ' ++ error.description]"/>
      <set-variable variableName="httpStatus" value="500"/>
      <set-payload value="#[output application/json --- { error: 'Unexpected error' }]"/>
    </on-error-propagate>
  </error-handler>`,
    yaml: `http:
  port: "8081"
oracle:
  host: "localhost"
  service: "RETAILDB"
  reconnectCount: "3"
  reconnectFrequencyMs: "1000"
jms:
  brokerUrl: "tcp://localhost:61616"
  topic: "retail.price.changed"
price:
  defaultCurrency: "USD"
`,
  }),
}

// ---------------------------------------------------------------------------------------------------------------------
// 081 Nightly exception digest
PROJECT['p-studio-fl-081'] = {
  brief:
    'Every integration of an insurance company writes failures to the Oracle table INTEGRATION_EXCEPTIONS. At 02:00 each night send one email to integration-support@company.example: an HTML body that counts exceptions per source system and an attachment exceptions.csv with the full list. If nothing is new, send nothing. Mark rows as reported only after the email was sent, so a failed send repeats the same rows the next night, and never report a row twice. Build a project with a global file, a flow file with the nightly flow and a second check flow, and a common file with sub-flows and the global error handler. Keep the cron, recipient and limits in config.yaml. Handle a down mail server, a down database and a send that worked but could not be marked.',
  checks: [
    ...base('fl-081', 'Oracle and SMTP configurations'),
    chk(GC, 'Add a db:config with db:oracle-connection and an email:smtp-config to global.xml', { in: 'global.xml', has: all('<db:oracle-connection', '<email:smtp-config') }),
    chk('Flow nightly-exception-digest', 'Flow nightly-exception-digest starts with a scheduler that uses a cron expression', { flow: 'nightly-exception-digest', has: '<scheduler.*?<cron' }),
    chk('Flow nightly-exception-digest', 'Keep the time of this run in a variable named cutoff so the select and the update use the same rows', { flow: 'nightly-exception-digest', has: 'variableName="cutoff"' }),
    chk('Flow nightly-exception-digest', 'Use a choice with isEmpty(payload) so the email is sent only in the otherwise branch', { flow: 'nightly-exception-digest', has: '<choice>.*?isEmpty\\(payload\\).*?</when>.*?<otherwise>.*?flow-ref name="send-digest"' }),
    chk('Flow nightly-exception-digest', 'Call send-digest before mark-reported', { flow: 'nightly-exception-digest', has: 'flow-ref name="send-digest".*?flow-ref name="mark-reported"' }),
    chk('Flow stale-exception-check', 'Flow stale-exception-check runs on a scheduler, counts old unreported rows with a db:select and logs a WARN', { flow: 'stale-exception-check', has: '<scheduler.*?<db:select.*?level="WARN"' }),
    chk(GS, 'Sub-flow select-new-exceptions reads unreported rows from INTEGRATION_EXCEPTIONS with db:select', { flow: 'select-new-exceptions', has: '<db:select.*?INTEGRATION_EXCEPTIONS.*?REPORTED_AT IS NULL' }),
    chk(GS, 'Sub-flow build-csv-attachment sets variable exceptionsCsv with a Transform Message that writes application/csv', { flow: 'build-csv-attachment', has: 'variableName="exceptionsCsv".*?output application/csv' }),
    chk(GS, 'Sub-flow build-html-body sets variable htmlBody with a count per SOURCE_SYSTEM using groupBy', { flow: 'build-html-body', has: 'variableName="htmlBody".*?groupBy' }),
    chk(GS, 'Sub-flow send-digest sends with email:send, an HTML body and the attachment exceptions.csv', { flow: 'send-digest', has: '<email:send.*?text/html.*?exceptions\\.csv' }),
    chk(GS, 'Sub-flow mark-reported sets REPORTED_AT with a db:update', { flow: 'mark-reported', has: '<db:update.*?REPORTED_AT' }),
    chk(GS, 'Sub-flow log-step logs the correlationId', { flow: 'log-step', has: '<logger.*?correlationId' }),
    chk(GF, 'Mail server down: on-error-propagate for EMAIL:CONNECTIVITY and EMAIL:SEND logs that the rows stay unreported', { flow: 'nightly-exception-digest', has: '<on-error-propagate[^>]*EMAIL:CONNECTIVITY[^>]*EMAIL:SEND.*?unreported' }),
    chk(GF, 'Database down: on-error-propagate for DB:CONNECTIVITY logs an ERROR so the digest is tried again tomorrow', { flow: 'nightly-exception-digest', has: '<on-error-propagate[^>]*DB:CONNECTIVITY.*?level="ERROR"' }),
    chk(GF, 'Send worked but the update failed: on-error-continue for DB:QUERY_EXECUTION logs a WARN that rows may repeat', { flow: 'nightly-exception-digest', has: '<on-error-continue[^>]*DB:QUERY_EXECUTION.*?level="WARN"' }),
    chk(GP, 'In config.yaml set the cron to 0 0 2 * * ?', { in: 'config.yaml', has: 'cron:\\s*"?0 0 2 \\* \\* \\?' }),
    chk(GP, 'In config.yaml set the recipient to integration-support@company.example', { in: 'config.yaml', has: 'recipient:\\s*"?integration-support@company\\.example' }),
    chk(GP, 'In config.yaml set staleDays, the age in days that raises the stale warning', { in: 'config.yaml', has: 'staleDays:\\s*"?\\d+' }),
  ],
  fixedFiles: files('fl-081', {
    global: `${PROPS}
  <db:config name="Oracle_Config">
    <db:oracle-connection host="@{oracle.host}" port="1521" user="@{secure::oracle.user}" password="@{secure::oracle.password}" serviceName="@{oracle.service}"/>
  </db:config>
  <email:smtp-config name="Email_SMTP">
    <email:smtp-connection host="@{smtp.host}" port="@{smtp.port}" user="@{secure::smtp.user}" password="@{secure::smtp.password}"/>
  </email:smtp-config>`,
    main: `<flow name="nightly-exception-digest">
    <scheduler>
      <scheduling-strategy>
        <cron expression="@{digest.cron}"/>
      </scheduling-strategy>
    </scheduler>
    <set-variable variableName="cutoff" value="#[now()]"/>
    <flow-ref name="log-step"/>
    <flow-ref name="select-new-exceptions"/>
    <choice>
      <when expression="#[isEmpty(payload)]">
        <logger level="INFO" message="No exceptions to report, digest not sent"/>
      </when>
      <otherwise>
        <flow-ref name="build-csv-attachment"/>
        <flow-ref name="build-html-body"/>
        <flow-ref name="send-digest"/>
        <flow-ref name="mark-reported"/>
      </otherwise>
    </choice>
    <error-handler>
      <on-error-propagate type="EMAIL:CONNECTIVITY, EMAIL:SEND, MULE:RETRY_EXHAUSTED">
        <logger level="ERROR" message="#['Digest not sent, rows stay unreported: ' ++ error.description]"/>
      </on-error-propagate>
      <on-error-propagate type="DB:CONNECTIVITY">
        <logger level="ERROR" message="#['Exception table not reachable, digest skipped tonight: ' ++ error.description]"/>
      </on-error-propagate>
      <on-error-continue type="DB:QUERY_EXECUTION">
        <logger level="WARN" message="#['Digest sent but rows not marked, they may repeat tomorrow: ' ++ error.description]"/>
      </on-error-continue>
    </error-handler>
  </flow>
  <flow name="stale-exception-check">
    <scheduler>
      <scheduling-strategy>
        <fixed-frequency frequency="1" timeUnit="DAYS"/>
      </scheduling-strategy>
    </scheduler>
    <db:select config-ref="Oracle_Config">
      <db:sql><![CDATA[SELECT COUNT(*) AS OLD_ROWS FROM INTEGRATION_EXCEPTIONS WHERE REPORTED_AT IS NULL AND CREATED_AT < SYSTIMESTAMP - :staleDays]]></db:sql>
      <db:input-parameters><![CDATA[#[{ staleDays: p('digest.staleDays') as Number }]]]></db:input-parameters>
    </db:select>
    <logger level="WARN" message="#[payload[0].OLD_ROWS ++ ' exceptions are still unreported after ' ++ p('digest.staleDays') ++ ' days']"/>
  </flow>`,
    common: `<sub-flow name="select-new-exceptions">
    <db:select config-ref="Oracle_Config">
      <db:sql><![CDATA[SELECT EXCEPTION_ID, SOURCE_SYSTEM, ERROR_CODE, MESSAGE, CREATED_AT FROM INTEGRATION_EXCEPTIONS WHERE REPORTED_AT IS NULL AND CREATED_AT < :cutoff ORDER BY SOURCE_SYSTEM, CREATED_AT]]></db:sql>
      <db:input-parameters><![CDATA[#[{ cutoff: vars.cutoff }]]]></db:input-parameters>
    </db:select>
  </sub-flow>
  <sub-flow name="build-csv-attachment">
    <ee:transform>
      <ee:message>
        <ee:set-variable variableName="exceptionsCsv"><![CDATA[%dw 2.0
output application/csv quoteValues=true
---
payload]]></ee:set-variable>
      </ee:message>
    </ee:transform>
  </sub-flow>
  <sub-flow name="build-html-body">
    <ee:transform>
      <ee:message>
        <ee:set-variable variableName="htmlBody"><![CDATA[%dw 2.0
output text/plain
var bySystem = payload groupBy $.SOURCE_SYSTEM
---
"<html><body><p>" ++ sizeOf(payload) ++ " integration exceptions. Full list attached.</p><table border='1'><tr><th>System</th><th>Count</th></tr>"
  ++ ((bySystem pluck ((rows, system) -> "<tr><td>" ++ system ++ "</td><td>" ++ sizeOf(rows) ++ "</td></tr>")) joinBy "")
  ++ "</table></body></html>"]]></ee:set-variable>
      </ee:message>
    </ee:transform>
  </sub-flow>
  <sub-flow name="send-digest">
    <email:send config-ref="Email_SMTP" subject="@{digest.subject}">
      <email:to-addresses>
        <email:to-address value="@{digest.recipient}"/>
      </email:to-addresses>
      <email:body contentType="text/html">
        <email:content>#[vars.htmlBody]</email:content>
      </email:body>
      <email:attachments>#[{ 'exceptions.csv': vars.exceptionsCsv }]</email:attachments>
    </email:send>
  </sub-flow>
  <sub-flow name="mark-reported">
    <db:update config-ref="Oracle_Config">
      <db:sql><![CDATA[UPDATE INTEGRATION_EXCEPTIONS SET REPORTED_AT = SYSTIMESTAMP WHERE REPORTED_AT IS NULL AND CREATED_AT < :cutoff]]></db:sql>
      <db:input-parameters><![CDATA[#[{ cutoff: vars.cutoff }]]]></db:input-parameters>
    </db:update>
  </sub-flow>
  ${logSub()}
  <error-handler name="global-error-handler">
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Unhandled error in ' ++ flow.name ++ ': ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>`,
    yaml: `http:
  port: "8081"
oracle:
  host: "localhost"
  service: "INSURDB"
smtp:
  host: "smtp.company.example"
  port: "587"
digest:
  cron: "0 0 2 * * ?"
  recipient: "integration-support@company.example"
  subject: "Integration exceptions digest"
  staleDays: "2"
`,
  }),
}

// ---------------------------------------------------------------------------------------------------------------------
// 259 A 3 GB till file from SFTP into SQL Server with a batch job
PROJECT['p-studio-fl-259'] = {
  brief:
    'Brightmart loads the till transactions of each day from TILL_TXN_date.csv on the SFTP server (folder /tills/in) into the SQL Server table dbo.till_txn_staging. Before Christmas the file is about 3 GB, so nothing before the batch job may need the whole file at once: no sorting, and no row count (log the size from the file attributes). Wait until the till system has finished writing, load the lines in groups with a bulk insert inside a batch aggregator, then move the file to /tills/done, or to /tills/error when records failed. Build a project with a global file, a flow file with the load flow and a cleanup flow, and a common file with sub-flows and the global error handler. Keep folders and sizes in config.yaml.',
  checks: [
    ...base('fl-259', 'SFTP and SQL Server configurations'),
    chk(GC, 'Add an sftp:config and a db:config with a db:mssql-connection to global.xml', { in: 'global.xml', has: all('<sftp:config', '<db:mssql-connection') }),
    chk('Flow till-txn-load', 'Flow till-txn-load starts with an sftp:listener that has a timeBetweenSizeCheck', { flow: 'till-txn-load', has: '<sftp:listener[^>]*timeBetweenSizeCheck' }),
    chk('Flow till-txn-load', 'Keep the path in variable filePath and log the size with sub-flow log-file-size', { flow: 'till-txn-load', has: 'variableName="filePath".*?flow-ref name="log-file-size"' }),
    chk('Flow till-txn-load', 'Do not sort or count the payload before the batch job: no orderBy and no sizeOf(payload) in the flow', { flow: 'till-txn-load', has: '<batch:job', not: 'orderBy|sizeOf\\(payload\\)' }),
    chk('Flow till-txn-load', 'Use a batch:job with a blockSize and maxFailedRecords of -1 so a bad record does not stop the file', { flow: 'till-txn-load', has: '<batch:job[^>]*blockSize[^>]*maxFailedRecords="-1"' }),
    chk('Flow till-txn-load', 'Inside a batch:aggregator call insert-till-group, and map each record with map-till-row in a step before it', { flow: 'till-txn-load', has: 'flow-ref name="map-till-row".*?<batch:aggregator[^>]*size.*?flow-ref name="insert-till-group"' }),
    chk('Flow till-staging-cleanup', 'Flow till-staging-cleanup runs on a scheduler and deletes old rows from dbo.till_txn_staging with a db:delete', { flow: 'till-staging-cleanup', has: '<scheduler.*?<db:delete.*?dbo\\.till_txn_staging' }),
    chk(GS, 'Sub-flow log-file-size logs attributes.size, the size of the file in bytes', { flow: 'log-file-size', has: '<logger.*?attributes\\.size' }),
    chk(GS, 'Sub-flow map-till-row turns qty and amount into numbers with a Transform Message', { flow: 'map-till-row', has: 'qty:.*?as Number.*?amount:.*?as Number' }),
    chk(GS, 'Sub-flow insert-till-group loads the group with a db:bulk-insert into dbo.till_txn_staging', { flow: 'insert-till-group', has: '<db:bulk-insert.*?dbo\\.till_txn_staging' }),
    chk(GS, 'Sub-flow move-to-done and sub-flow move-to-error move the file with sftp:move', { flow: 'move-to-done', has: '<sftp:move[^>]*doneDir' }),
    chk(GS, 'Sub-flow move-to-error moves the file with sftp:move to the error folder', { flow: 'move-to-error', has: '<sftp:move[^>]*errorDir' }),
    chk(GF, 'Partly failed file: in batch:on-complete, when failedRecords is above 0 call move-to-error, otherwise move-to-done', { flow: 'till-txn-load', has: '<batch:on-complete.*?failedRecords.*?flow-ref name="move-to-error".*?<otherwise>.*?flow-ref name="move-to-done"' }),
    chk(GF, 'SQL Server down: in the aggregator an on-error-propagate for DB:CONNECTIVITY logs an ERROR so the records fail', { flow: 'till-txn-load', has: '<batch:aggregator.*?<on-error-propagate[^>]*DB:CONNECTIVITY.*?level="ERROR"' }),
    chk(GF, 'SFTP down: the global handler has an on-error-propagate for SFTP:CONNECTIVITY', { in: 'common.xml', has: '<on-error-propagate[^>]*SFTP:CONNECTIVITY' }),
    chk(GP, 'In config.yaml set sftp inDir to /tills/in, doneDir to /tills/done and errorDir to /tills/error', { in: 'config.yaml', has: all('inDir:\\s*"?/tills/in', 'doneDir:\\s*"?/tills/done', 'errorDir:\\s*"?/tills/error') }),
    chk(GP, 'In config.yaml set the batch blockSize to 500 and aggregatorSize to 1000', { in: 'config.yaml', has: all('blockSize:\\s*"?500', 'aggregatorSize:\\s*"?1000') }),
    chk(GP, 'In config.yaml set the file pattern to TILL_TXN_*.csv and sizeCheckMs to 30000', { in: 'config.yaml', has: all('pattern:\\s*"?TILL_TXN_\\*\\.csv', 'sizeCheckMs:\\s*"?30000') }),
  ],
  fixedFiles: files('fl-259', {
    global: `${PROPS}
  <sftp:config name="SFTP_Config">
    <sftp:connection host="@{sftp.host}" port="@{sftp.port}" username="@{secure::sftp.user}" password="@{secure::sftp.password}"/>
  </sftp:config>
  <db:config name="SQL_Server_Config">
    <db:mssql-connection host="@{mssql.host}" port="1433" user="@{secure::mssql.user}" password="@{secure::mssql.password}" databaseName="@{mssql.database}">
      <reconnection>
        <reconnect count="@{mssql.reconnectCount}" frequency="@{mssql.reconnectFrequencyMs}"/>
      </reconnection>
    </db:mssql-connection>
  </db:config>`,
    main: `<flow name="till-txn-load">
    <sftp:listener config-ref="SFTP_Config" directory="@{sftp.inDir}" timeBetweenSizeCheck="@{sftp.sizeCheckMs}" timeBetweenSizeCheckUnit="MILLISECONDS">
      <sftp:matcher filenamePattern="@{sftp.pattern}"/>
    </sftp:listener>
    <set-variable variableName="filePath" value="#[attributes.path]"/>
    <flow-ref name="log-file-size"/>
    <batch:job jobName="till-txn-load" blockSize="@{batch.blockSize}" maxFailedRecords="-1">
      <batch:process-records>
        <batch:step name="stage">
          <flow-ref name="map-till-row"/>
          <batch:aggregator size="@{batch.aggregatorSize}">
            <try>
              <flow-ref name="insert-till-group"/>
              <error-handler>
                <on-error-propagate type="DB:CONNECTIVITY">
                  <logger level="ERROR" message="#['SQL Server not reachable, group of till rows failed: ' ++ error.description]"/>
                </on-error-propagate>
              </error-handler>
            </try>
          </batch:aggregator>
        </batch:step>
      </batch:process-records>
      <batch:on-complete>
        <flow-ref name="log-load-result"/>
        <choice>
          <when expression="#[payload.failedRecords &gt; 0]">
            <flow-ref name="move-to-error"/>
          </when>
          <otherwise>
            <flow-ref name="move-to-done"/>
          </otherwise>
        </choice>
      </batch:on-complete>
    </batch:job>
  </flow>
  <flow name="till-staging-cleanup">
    <scheduler>
      <scheduling-strategy>
        <cron expression="@{cleanup.cron}"/>
      </scheduling-strategy>
    </scheduler>
    <db:delete config-ref="SQL_Server_Config">
      <db:sql><![CDATA[DELETE FROM dbo.till_txn_staging WHERE loaded_at < :cutoff]]></db:sql>
      <db:input-parameters><![CDATA[#[{ cutoff: now() - (('P' ++ p('cleanup.keepDays') ++ 'D') as Period) }]]]></db:input-parameters>
    </db:delete>
    <logger level="INFO" message="Old till staging rows deleted"/>
  </flow>`,
    common: `<sub-flow name="log-file-size">
    <logger level="INFO" message="#['Till file ' ++ attributes.fileName ++ ', ' ++ (attributes.size as String) ++ ' bytes']"/>
  </sub-flow>
  <sub-flow name="map-till-row">
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ txn_id: payload.txn_id, store: payload.store, till: payload.till, sku: payload.sku, qty: payload.qty as Number, amount: payload.amount as Number }]]></ee:set-payload>
      </ee:message>
    </ee:transform>
  </sub-flow>
  <sub-flow name="insert-till-group">
    <db:bulk-insert config-ref="SQL_Server_Config">
      <db:sql><![CDATA[INSERT INTO dbo.till_txn_staging (txn_id, store, till, sku, qty, amount) VALUES (:txn_id, :store, :till, :sku, :qty, :amount)]]></db:sql>
    </db:bulk-insert>
  </sub-flow>
  <sub-flow name="move-to-done">
    <sftp:move config-ref="SFTP_Config" sourcePath="#[vars.filePath]" targetPath="@{sftp.doneDir}"/>
  </sub-flow>
  <sub-flow name="move-to-error">
    <sftp:move config-ref="SFTP_Config" sourcePath="#[vars.filePath]" targetPath="@{sftp.errorDir}"/>
    <logger level="WARN" message="Till file moved to the error folder, some records failed"/>
  </sub-flow>
  <sub-flow name="log-load-result">
    <logger level="INFO" message="#['Till load done: loaded=' ++ (payload.successfulRecords as String) ++ ' failed=' ++ (payload.failedRecords as String)]"/>
  </sub-flow>
  ${logSub()}
  <error-handler name="global-error-handler">
    <on-error-propagate type="SFTP:CONNECTIVITY">
      <logger level="ERROR" message="#['SFTP server not reachable: ' ++ error.description]"/>
    </on-error-propagate>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Unhandled error in ' ++ flow.name ++ ': ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>`,
    yaml: `http:
  port: "8081"
sftp:
  host: "sftp.brightmart.example"
  port: "22"
  inDir: "/tills/in"
  doneDir: "/tills/done"
  errorDir: "/tills/error"
  pattern: "TILL_TXN_*.csv"
  sizeCheckMs: "30000"
mssql:
  host: "localhost"
  database: "planning"
  reconnectCount: "3"
  reconnectFrequencyMs: "2000"
batch:
  blockSize: "500"
  aggregatorSize: "1000"
cleanup:
  cron: "0 0 4 * * ?"
  keepDays: "14"
`,
  }),
}

// ---------------------------------------------------------------------------------------------------------------------
// 057 Store cycle count files from SFTP into Oracle in one transaction
PROJECT['p-studio-fl-057'] = {
  brief:
    'A grocery chain\'s 320 stores upload cycle count CSV files named STORE_storeId_yyyyMMdd.csv (columns SKU, LOCATION, QTY) to the SFTP folder /counts/inbound. Load each file into Oracle completely or not at all: one row in STORE_COUNT_BATCH and one row per line in STORE_COUNT_STG, in one transaction. An empty LOCATION becomes SALES_FLOOR. A re-uploaded count must not load twice. Loaded files go to /counts/archive and bad files to /counts/error. Build a project with a global file, a flow file with the load flow and a daily error report flow, and a common file with sub-flows and the global error handler. Keep folders and defaults in config.yaml. Handle a quantity that is not a number, a duplicate upload, Oracle down and an empty file.',
  checks: [
    ...base('fl-057', 'SFTP and Oracle configurations'),
    chk(GC, 'Add an sftp:config and a db:config with a db:oracle-connection to global.xml', { in: 'global.xml', has: all('<sftp:config', '<db:oracle-connection') }),
    chk('Flow store-count-to-oracle', 'Flow store-count-to-oracle starts with an sftp:listener on the inbound folder', { flow: 'store-count-to-oracle', has: '<sftp:listener' }),
    chk('Flow store-count-to-oracle', 'Keep the file name and path in variables fileName and filePath, then call parse-file-name', { flow: 'store-count-to-oracle', has: all('variableName="fileName"', 'variableName="filePath"', 'flow-ref name="parse-file-name"') }),
    chk('Flow store-count-to-oracle', 'Keep the mapped lines in a variable named lines and their number in lineCount', { flow: 'store-count-to-oracle', has: all('variableName="lines"', 'variableName="lineCount"') }),
    chk('Flow store-count-to-oracle', 'Use a try with transactionalAction ALWAYS_BEGIN around insert-count-header and then insert-count-lines', { flow: 'store-count-to-oracle', has: '<try[^>]*transactionalAction="ALWAYS_BEGIN".*?flow-ref name="insert-count-header".*?flow-ref name="insert-count-lines"' }),
    chk('Flow store-count-to-oracle', 'Call archive-count-file after the transaction', { flow: 'store-count-to-oracle', has: '</try>.*?flow-ref name="archive-count-file"' }),
    chk('Flow count-error-report', 'Flow count-error-report runs on a scheduler and lists the error folder with sftp:list', { flow: 'count-error-report', has: '<scheduler.*?<sftp:list' }),
    chk(GS, 'Sub-flow parse-file-name sets variables storeId and countDate from the file name', { flow: 'parse-file-name', has: all('variableName="storeId"', 'variableName="countDate"') }),
    chk(GS, 'Sub-flow map-count-lines checks the file has lines, maps SKU, LOCATION and QTY, and uses SALES_FLOOR when LOCATION is empty', { flow: 'map-count-lines', has: '<validation:is-not-empty-collection.*?isEmpty\\(r\\.LOCATION\\).*?r\\.QTY as Number' }),
    chk(GS, 'Sub-flow insert-count-header inserts one row into STORE_COUNT_BATCH with db:insert', { flow: 'insert-count-header', has: '<db:insert.*?STORE_COUNT_BATCH' }),
    chk(GS, 'Sub-flow insert-count-lines loads the lines into STORE_COUNT_STG with db:bulk-insert', { flow: 'insert-count-lines', has: '<db:bulk-insert.*?STORE_COUNT_STG' }),
    chk(GS, 'Sub-flows archive-count-file and park-count-file move the file with sftp:move to archiveDir and errorDir', { flow: 'park-count-file', has: '<sftp:move[^>]*errorDir' }),
    chk(GF, 'Quantity that is not a number: on-error-continue for MULE:EXPRESSION calls park-count-file', { flow: 'store-count-to-oracle', has: '<on-error-continue[^>]*MULE:EXPRESSION.*?flow-ref name="park-count-file"' }),
    chk(GF, 'Re-uploaded or repeated count: on-error-continue for DB:QUERY_EXECUTION logs a WARN and calls park-count-file', { flow: 'store-count-to-oracle', has: '<on-error-continue[^>]*DB:QUERY_EXECUTION.*?level="WARN".*?flow-ref name="park-count-file"' }),
    chk(GF, 'Oracle down: on-error-continue for DB:CONNECTIVITY calls park-count-file', { flow: 'store-count-to-oracle', has: '<on-error-continue[^>]*DB:CONNECTIVITY.*?flow-ref name="park-count-file"' }),
    chk(GF, 'Empty file: on-error-continue for VALIDATION:EMPTY_COLLECTION calls park-count-file', { flow: 'store-count-to-oracle', has: '<on-error-continue[^>]*VALIDATION:EMPTY_COLLECTION.*?flow-ref name="park-count-file"' }),
    chk(GP, 'In config.yaml set counts inDir to /counts/inbound, archiveDir to /counts/archive and errorDir to /counts/error', { in: 'config.yaml', has: all('inDir:\\s*"?/counts/inbound', 'archiveDir:\\s*"?/counts/archive', 'errorDir:\\s*"?/counts/error') }),
    chk(GP, 'In config.yaml set defaultLocation to SALES_FLOOR', { in: 'config.yaml', has: 'defaultLocation:\\s*"?SALES_FLOOR' }),
  ],
  fixedFiles: files('fl-057', {
    global: `${PROPS}
  <sftp:config name="SFTP_Config">
    <sftp:connection host="@{sftp.host}" port="@{sftp.port}" username="@{secure::sftp.user}" password="@{secure::sftp.password}"/>
  </sftp:config>
  <db:config name="Oracle_Config">
    <db:oracle-connection host="@{oracle.host}" port="1521" user="@{secure::oracle.user}" password="@{secure::oracle.password}" serviceName="@{oracle.service}">
      <reconnection>
        <reconnect count="@{oracle.reconnectCount}" frequency="@{oracle.reconnectFrequencyMs}"/>
      </reconnection>
    </db:oracle-connection>
  </db:config>`,
    main: `<flow name="store-count-to-oracle">
    <sftp:listener config-ref="SFTP_Config" directory="@{counts.inDir}">
      <sftp:matcher filenamePattern="STORE_*.csv"/>
    </sftp:listener>
    <set-variable variableName="fileName" value="#[attributes.fileName]"/>
    <set-variable variableName="filePath" value="#[attributes.path]"/>
    <flow-ref name="log-step"/>
    <flow-ref name="parse-file-name"/>
    <flow-ref name="map-count-lines"/>
    <set-variable variableName="lines" value="#[payload]"/>
    <set-variable variableName="lineCount" value="#[sizeOf(payload)]"/>
    <try transactionalAction="ALWAYS_BEGIN">
      <flow-ref name="insert-count-header"/>
      <flow-ref name="insert-count-lines"/>
    </try>
    <flow-ref name="archive-count-file"/>
    <error-handler>
      <on-error-continue type="MULE:EXPRESSION">
        <logger level="WARN" message="#['Count file ' ++ vars.fileName ++ ' has a quantity that is not a number']"/>
        <flow-ref name="park-count-file"/>
      </on-error-continue>
      <on-error-continue type="DB:QUERY_EXECUTION">
        <logger level="WARN" message="#['Count file ' ++ vars.fileName ++ ' was loaded before or repeats a line, rolled back']"/>
        <flow-ref name="park-count-file"/>
      </on-error-continue>
      <on-error-continue type="DB:CONNECTIVITY">
        <logger level="ERROR" message="#['Oracle not reachable, count file ' ++ vars.fileName ++ ' not loaded']"/>
        <flow-ref name="park-count-file"/>
      </on-error-continue>
      <on-error-continue type="VALIDATION:EMPTY_COLLECTION">
        <logger level="WARN" message="#['Count file ' ++ vars.fileName ++ ' has no lines']"/>
        <flow-ref name="park-count-file"/>
      </on-error-continue>
    </error-handler>
  </flow>
  <flow name="count-error-report">
    <scheduler>
      <scheduling-strategy>
        <cron expression="@{counts.reportCron}"/>
      </scheduling-strategy>
    </scheduler>
    <sftp:list config-ref="SFTP_Config" directoryPath="@{counts.errorDir}"/>
    <logger level="WARN" message="#[sizeOf(payload) ++ ' count files wait for the store support team']"/>
  </flow>`,
    common: `<sub-flow name="parse-file-name">
    <set-variable variableName="storeId" value="#[(vars.fileName splitBy '_')[1]]"/>
    <set-variable variableName="countDate" value="#[((vars.fileName splitBy '_')[2] splitBy '.')[0] as Date {format: 'yyyyMMdd'}]"/>
  </sub-flow>
  <sub-flow name="map-count-lines">
    <validation:is-not-empty-collection values="#[payload]" message="The count file has no lines"/>
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (r) -> {
  storeId: vars.storeId,
  countDate: vars.countDate,
  sku: trim(r.SKU),
  location: if (isEmpty(r.LOCATION)) p('counts.defaultLocation') else r.LOCATION,
  countedQty: r.QTY as Number
}]]></ee:set-payload>
      </ee:message>
    </ee:transform>
  </sub-flow>
  <sub-flow name="insert-count-header">
    <db:insert config-ref="Oracle_Config">
      <db:sql><![CDATA[INSERT INTO STORE_COUNT_BATCH (STORE_ID, COUNT_DATE, FILE_NAME, LINE_COUNT, LOADED_AT) VALUES (:storeId, :countDate, :fileName, :lineCount, SYSTIMESTAMP)]]></db:sql>
      <db:input-parameters><![CDATA[#[{ storeId: vars.storeId, countDate: vars.countDate, fileName: vars.fileName, lineCount: vars.lineCount }]]]></db:input-parameters>
    </db:insert>
  </sub-flow>
  <sub-flow name="insert-count-lines">
    <set-payload value="#[vars.lines]"/>
    <db:bulk-insert config-ref="Oracle_Config">
      <db:sql><![CDATA[INSERT INTO STORE_COUNT_STG (STORE_ID, COUNT_DATE, SKU, LOCATION_CODE, COUNTED_QTY) VALUES (:storeId, :countDate, :sku, :location, :countedQty)]]></db:sql>
    </db:bulk-insert>
  </sub-flow>
  <sub-flow name="archive-count-file">
    <sftp:move config-ref="SFTP_Config" sourcePath="#[vars.filePath]" targetPath="@{counts.archiveDir}"/>
    <logger level="INFO" message="#['Loaded count ' ++ vars.fileName ++ ' (' ++ (vars.lineCount as String) ++ ' lines)']"/>
  </sub-flow>
  <sub-flow name="park-count-file">
    <sftp:move config-ref="SFTP_Config" sourcePath="#[vars.filePath]" targetPath="@{counts.errorDir}"/>
  </sub-flow>
  ${logSub()}
  <error-handler name="global-error-handler">
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Unhandled error in ' ++ flow.name ++ ': ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>`,
    yaml: `http:
  port: "8081"
sftp:
  host: "sftp.grocer.example"
  port: "22"
oracle:
  host: "localhost"
  service: "STOCKDB"
  reconnectCount: "3"
  reconnectFrequencyMs: "2000"
counts:
  inDir: "/counts/inbound"
  archiveDir: "/counts/archive"
  errorDir: "/counts/error"
  defaultLocation: "SALES_FLOOR"
  reportCron: "0 45 23 * * ?"
`,
  }),
}

// ---------------------------------------------------------------------------------------------------------------------
// 039 Customer migration: Oracle to Salesforce batch with accept policies and a report
PROJECT['p-studio-fl-039'] = {
  brief:
    'A company moves 1.2 million customers from a legacy Oracle CRM to Salesforce Accounts in four waves. An admin starts a wave with POST /admin/migrations/customers?wave=W1, which answers STARTED at once. Read the wave from legacy_customer joined with legacy_address, validate each record, upsert Accounts by the external ID Legacy_Customer_No__c, log migrated customers in migration_log and failed ones in migration_errors, and email a report when the batch ends. Bad records must not stop the wave. Build a project with a global file, a flow file with the start flow and a status flow, and a common file with sub-flows and the global error handler. Handle an unknown wave, a bad record, Salesforce down and the legacy database down.',
  checks: [
    ...base('fl-039', 'HTTP listener, Oracle, Salesforce and email configurations'),
    chk(GC, 'Add an http:listener-config, a db:config with db:oracle-connection, a salesforce:sfdc-config and an email:smtp-config to global.xml', { in: 'global.xml', has: all('<http:listener-config', '<db:oracle-connection', '<salesforce:sfdc-config', '<email:smtp-config') }),
    chk('Flow customer-migration', 'Flow customer-migration listens on POST /admin/migrations/customers and keeps the wave query parameter in a variable named waveId', { flow: 'customer-migration', has: '<http:listener[^>]*path="/admin/migrations/customers".*?variableName="waveId"' }),
    chk('Flow customer-migration', 'Call validate-wave, then read-wave-customers, before the batch job starts', { flow: 'customer-migration', has: 'flow-ref name="validate-wave".*?flow-ref name="read-wave-customers".*?<batch:job' }),
    chk('Flow customer-migration', 'Use a batch:job with maxFailedRecords of -1 and the steps validate-and-map, load-salesforce, mark-migrated and record-failures', { flow: 'customer-migration', has: '<batch:job[^>]*maxFailedRecords="-1".*?<batch:step[^>]*validate-and-map.*?<batch:step[^>]*load-salesforce.*?<batch:step[^>]*mark-migrated.*?<batch:step[^>]*record-failures' }),
    chk('Flow customer-migration', 'Step record-failures has acceptPolicy ONLY_FAILURES and calls log-failure', { flow: 'customer-migration', has: '<batch:step[^>]*acceptPolicy="ONLY_FAILURES".*?flow-ref name="log-failure"' }),
    chk('Flow customer-migration', 'In batch:on-complete call send-wave-report, then answer with status STARTED and the wave', { flow: 'customer-migration', has: '<batch:on-complete.*?flow-ref name="send-wave-report".*?STARTED' }),
    chk('Flow migration-wave-status', 'Flow migration-wave-status answers a GET with the number of rows in migration_log for a wave', { flow: 'migration-wave-status', has: '<http:listener[^>]*GET.*?<db:select.*?migration_log' }),
    chk(GS, 'Sub-flow validate-wave raises an error with validation:is-true unless the wave is one of the allowed waves', { flow: 'validate-wave', has: '<validation:is-true' }),
    chk(GS, 'Sub-flow read-wave-customers joins legacy_customer and legacy_address with db:select for the wave', { flow: 'read-wave-customers', has: '<db:select.*?legacy_customer.*?JOIN legacy_address' }),
    chk(GS, 'Sub-flow upsert-accounts upserts Account with salesforce:upsert on Legacy_Customer_No__c', { flow: 'upsert-accounts', has: '<salesforce:upsert[^>]*Account[^>]*Legacy_Customer_No__c' }),
    chk(GS, 'Sub-flow log-migrated writes status MIGRATED to migration_log and sub-flow log-failure writes to migration_errors', { flow: 'log-migrated', has: '<db:bulk-insert.*?migration_log.*?MIGRATED' }),
    chk(GS, 'Sub-flow send-wave-report sends the totals with email:send', { flow: 'send-wave-report', has: 'totalRecords.*?<email:send' }),
    chk(GF, 'Unknown wave: on-error-propagate for VALIDATION:INVALID_BOOLEAN answers 400', { flow: 'customer-migration', has: '<on-error-propagate[^>]*VALIDATION:INVALID_BOOLEAN.*?"400"' }),
    chk(GF, 'Bad record: the validators in step validate-and-map (blank customer number, broken email) fail only that record', { flow: 'customer-migration', has: '<batch:step[^>]*validate-and-map.*?<validation:is-not-blank-string.*?<validation:is-email' }),
    chk(GF, 'Salesforce down: on-error-propagate for SALESFORCE:CONNECTIVITY logs an ERROR in the aggregator so its records fail', { flow: 'customer-migration', has: '<batch:aggregator.*?<on-error-propagate[^>]*SALESFORCE:CONNECTIVITY.*?level="ERROR"' }),
    chk(GF, 'Legacy database down: on-error-propagate for DB:CONNECTIVITY answers 503 and no report is sent', { flow: 'customer-migration', has: '<on-error-propagate[^>]*DB:CONNECTIVITY.*?"503"' }),
    chk(GP, 'In config.yaml set the allowed waves to W1,W2,W3,W4', { in: 'config.yaml', has: 'waves:\\s*"?W1,W2,W3,W4' }),
    chk(GP, 'In config.yaml set the report recipient to migration-team@example.com', { in: 'config.yaml', has: 'recipient:\\s*"?migration-team@example\\.com' }),
    chk(GP, 'In config.yaml set blockSize and the aggregator sizes for the batch job', { in: 'config.yaml', has: all('blockSize:\\s*"?\\d+', 'salesforceSize:\\s*"?\\d+') }),
  ],
  fixedFiles: files('fl-039', {
    global: `${PROPS}
  <http:listener-config name="HTTP_Listener_config">
    <http:listener-connection host="0.0.0.0" port="@{http.port}"/>
  </http:listener-config>
  <db:config name="Oracle_Config">
    <db:oracle-connection host="@{oracle.host}" port="1521" user="@{secure::oracle.user}" password="@{secure::oracle.password}" serviceName="@{oracle.service}"/>
  </db:config>
  <salesforce:sfdc-config name="Salesforce_Config">
    <salesforce:basic-connection username="@{secure::sf.user}" password="@{secure::sf.password}" securityToken="@{secure::sf.token}"/>
  </salesforce:sfdc-config>
  <email:smtp-config name="Email_SMTP">
    <email:smtp-connection host="@{smtp.host}" port="@{smtp.port}" user="@{secure::smtp.user}" password="@{secure::smtp.password}"/>
  </email:smtp-config>`,
    main: `<flow name="customer-migration">
    <http:listener config-ref="HTTP_Listener_config" path="/admin/migrations/customers" allowedMethods="POST">
      <http:response statusCode="#[vars.httpStatus default 200]"/>
      <http:error-response statusCode="#[vars.httpStatus default 500]">
        <http:body>#[payload]</http:body>
      </http:error-response>
    </http:listener>
    <set-variable variableName="waveId" value="#[attributes.queryParams.wave default 'W1']"/>
    <flow-ref name="log-step"/>
    <flow-ref name="validate-wave"/>
    <flow-ref name="read-wave-customers"/>
    <batch:job jobName="customer-migration" blockSize="@{migration.blockSize}" maxFailedRecords="-1">
      <batch:process-records>
        <batch:step name="validate-and-map">
          <validation:is-not-blank-string value="#[payload.CUSTOMER_NO]" message="Missing customer number"/>
          <validation:is-email email="#[payload.EMAIL]" message="Invalid email"/>
          <flow-ref name="map-account"/>
        </batch:step>
        <batch:step name="load-salesforce">
          <batch:aggregator size="@{migration.salesforceSize}">
            <try>
              <flow-ref name="upsert-accounts"/>
              <error-handler>
                <on-error-propagate type="SALESFORCE:CONNECTIVITY">
                  <logger level="ERROR" message="#['Salesforce not reachable, block of accounts failed: ' ++ error.description]"/>
                </on-error-propagate>
              </error-handler>
            </try>
          </batch:aggregator>
        </batch:step>
        <batch:step name="mark-migrated">
          <batch:aggregator size="@{migration.logSize}">
            <flow-ref name="log-migrated"/>
          </batch:aggregator>
        </batch:step>
        <batch:step name="record-failures" acceptPolicy="ONLY_FAILURES">
          <flow-ref name="log-failure"/>
        </batch:step>
      </batch:process-records>
      <batch:on-complete>
        <flow-ref name="send-wave-report"/>
      </batch:on-complete>
    </batch:job>
    <set-payload value="#[output application/json --- { status: 'STARTED', wave: vars.waveId }]"/>
    <error-handler>
      <on-error-propagate type="VALIDATION:INVALID_BOOLEAN">
        <set-variable variableName="httpStatus" value="400"/>
        <set-payload value="#[output application/json --- { error: 'Unknown wave ' ++ vars.waveId }]"/>
      </on-error-propagate>
      <on-error-propagate type="DB:CONNECTIVITY">
        <logger level="ERROR" message="#['Legacy database not reachable, wave not started: ' ++ error.description]"/>
        <set-variable variableName="httpStatus" value="503"/>
        <set-payload value="#[output application/json --- { error: 'Legacy database not reachable' }]"/>
      </on-error-propagate>
    </error-handler>
  </flow>
  <flow name="migration-wave-status">
    <http:listener config-ref="HTTP_Listener_config" path="/admin/migrations/customers/status" allowedMethods="GET"/>
    <db:select config-ref="Oracle_Config">
      <db:sql><![CDATA[SELECT COUNT(*) AS MIGRATED FROM migration_log WHERE wave_id = :wave]]></db:sql>
      <db:input-parameters><![CDATA[#[{ wave: attributes.queryParams.wave }]]]></db:input-parameters>
    </db:select>
    <set-payload value="#[output application/json --- { wave: attributes.queryParams.wave, migrated: payload[0].MIGRATED }]"/>
  </flow>`,
    common: `<sub-flow name="validate-wave">
    <validation:is-true expression="#[(p('migration.waves') splitBy ',') contains vars.waveId]" message="Unknown wave"/>
  </sub-flow>
  <sub-flow name="read-wave-customers">
    <db:select config-ref="Oracle_Config">
      <db:sql><![CDATA[SELECT c.*, a.street, a.city, a.postcode, a.country FROM legacy_customer c LEFT JOIN legacy_address a ON a.customer_id = c.id WHERE c.migration_wave = :waveId AND c.migrated = 'N']]></db:sql>
      <db:input-parameters><![CDATA[#[{ waveId: vars.waveId }]]]></db:input-parameters>
    </db:select>
  </sub-flow>
  <sub-flow name="map-account">
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{
  Legacy_Customer_No__c: payload.CUSTOMER_NO,
  Name: trim(payload.COMPANY_NAME),
  BillingStreet: payload.STREET,
  BillingCity: payload.CITY,
  BillingPostalCode: payload.POSTCODE,
  BillingCountry: upper(payload.COUNTRY default ""),
  Email__c: lower(payload.EMAIL)
}]]></ee:set-payload>
      </ee:message>
    </ee:transform>
  </sub-flow>
  <sub-flow name="upsert-accounts">
    <salesforce:upsert config-ref="Salesforce_Config" objectType="Account" externalIdFieldName="Legacy_Customer_No__c"/>
  </sub-flow>
  <sub-flow name="log-migrated">
    <db:bulk-insert config-ref="Oracle_Config">
      <db:sql><![CDATA[INSERT INTO migration_log (customer_no, wave_id, status) VALUES (:Legacy_Customer_No__c, :waveId, 'MIGRATED')]]></db:sql>
    </db:bulk-insert>
  </sub-flow>
  <sub-flow name="log-failure">
    <logger level="WARN" message="#['Customer ' ++ (payload.CUSTOMER_NO default payload.Legacy_Customer_No__c) ++ ' failed, written to migration_errors']"/>
    <db:insert config-ref="Oracle_Config">
      <db:sql><![CDATA[INSERT INTO migration_errors (customer_no, wave_id, error_message, failed_at) VALUES (:customer_no, :wave_id, :error, CURRENT_TIMESTAMP)]]></db:sql>
      <db:input-parameters><![CDATA[#[{ customer_no: payload.CUSTOMER_NO default payload.Legacy_Customer_No__c, wave_id: vars.waveId, error: 'Record failed in the wave' }]]]></db:input-parameters>
    </db:insert>
  </sub-flow>
  <sub-flow name="send-wave-report">
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output text/plain
---
"Customer migration wave " ++ vars.waveId ++ ". Total: " ++ (payload.totalRecords as String) ++ ", succeeded: " ++ (payload.successfulRecords as String) ++ ", failed: " ++ (payload.failedRecords as String) ++ ", elapsed ms: " ++ (payload.elapsedTimeInMillis as String)]]></ee:set-payload>
      </ee:message>
    </ee:transform>
    <email:send config-ref="Email_SMTP" subject="Customer migration report">
      <email:to-addresses>
        <email:to-address value="@{migration.recipient}"/>
      </email:to-addresses>
      <email:body contentType="text/plain">
        <email:content>#[payload]</email:content>
      </email:body>
    </email:send>
  </sub-flow>
  ${logSub()}
  <error-handler name="global-error-handler">
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Unhandled error in ' ++ flow.name ++ ': ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>`,
    yaml: `http:
  port: "8081"
oracle:
  host: "localhost"
  service: "LEGACYCRM"
smtp:
  host: "smtp.company.example"
  port: "587"
migration:
  waves: "W1,W2,W3,W4"
  blockSize: "200"
  salesforceSize: "200"
  logSize: "500"
  recipient: "migration-team@example.com"
`,
  }),
}

// ---------------------------------------------------------------------------------------------------------------------
// 016 Invoice attachments from a Microsoft 365 mailbox
PROJECT['p-studio-fl-016'] = {
  brief:
    'Suppliers email invoices to invoices@company.example, a Microsoft 365 mailbox read through the Graph API on a schedule. XML e-invoices are parsed and posted to the AP System API (POST /ap/invoices). PDFs go to the document store (PUT /invoice-bucket/key) and to the OCR service (POST /ocr/jobs), which calls back POST /ocr/callback. Inline images are ignored and other types are refused with an email to the sender. Each email is processed once and failures must reach the AP team through the Anypoint MQ queue ap-invoice-errors. Build a project with a global file, a flow file with the poller and the OCR callback flow, and a common file with sub-flows and the global error handler. Keep paths and queue names in config.yaml.',
  checks: [
    ...base('fl-016', 'HTTP, Anypoint MQ, email and object store configurations'),
    chk(GC, 'Add an http:request-config, an http:listener-config, an anypoint-mq:config and an email:smtp-config to global.xml', { in: 'global.xml', has: all('<http:request-config', '<http:listener-config', '<anypoint-mq:config', '<email:smtp-config') }),
    chk(GC, 'Add an os:object-store named processed-invoice-emails for the idempotent check', { in: 'global.xml', has: '<os:object-store[^>]*processed-invoice-emails' }),
    chk('Flow invoice-mailbox-poller', 'Flow invoice-mailbox-poller starts with a scheduler and reads the inbox with an http:request GET', { flow: 'invoice-mailbox-poller', has: '<scheduler.*?<http:request[^>]*GET' }),
    chk('Flow invoice-mailbox-poller', 'Use a foreach over payload.value with a try, and keep the Message-ID in variable messageId and the sender in sender', { flow: 'invoice-mailbox-poller', has: '<foreach.*?<try.*?variableName="messageId".*?variableName="sender"' }),
    chk('Flow invoice-mailbox-poller', 'Use an idempotent-message-validator on vars.messageId so an email is handled once', { flow: 'invoice-mailbox-poller', has: '<idempotent-message-validator[^>]*vars\\.messageId' }),
    chk('Flow invoice-mailbox-poller', 'Call process-attachments, then reject-unsupported, then move-message', { flow: 'invoice-mailbox-poller', has: 'flow-ref name="process-attachments".*?flow-ref name="reject-unsupported".*?flow-ref name="move-message"' }),
    chk('Flow ocr-callback', 'Flow ocr-callback listens on POST /ocr/callback and calls post-ap-invoice', { flow: 'ocr-callback', has: '<http:listener[^>]*path="/ocr/callback".*?flow-ref name="post-ap-invoice"' }),
    chk(GS, 'Sub-flow process-attachments loops over the attachments that are not inline with a foreach and calls route-attachment', { flow: 'process-attachments', has: '<foreach.*?isInline.*?flow-ref name="route-attachment"' }),
    chk(GS, 'Sub-flow route-attachment uses a choice on contentType: XML calls post-xml-invoice, PDF calls upload-pdf-for-ocr', { flow: 'route-attachment', has: '<choice>.*?flow-ref name="post-xml-invoice".*?flow-ref name="upload-pdf-for-ocr"' }),
    chk(GS, 'Sub-flow post-xml-invoice reads the Base64 XML with a Transform Message and calls post-ap-invoice', { flow: 'post-xml-invoice', has: 'fromBase64.*?flow-ref name="post-ap-invoice"' }),
    chk(GS, 'Sub-flow upload-pdf-for-ocr puts the PDF in the document store with a PUT and then posts the OCR job', { flow: 'upload-pdf-for-ocr', has: '<http:request[^>]*PUT.*?<http:request[^>]*POST' }),
    chk(GS, 'Sub-flow report-to-ap-team publishes to the error queue with anypoint-mq:publish and logs an ERROR', { flow: 'report-to-ap-team', has: '<anypoint-mq:publish.*?level="ERROR"' }),
    chk(GF, 'AP System API unreachable: on-error-continue for HTTP:CONNECTIVITY in process-attachments calls report-to-ap-team so the next attachment still goes on', { flow: 'process-attachments', has: '<on-error-continue[^>]*HTTP:CONNECTIVITY.*?flow-ref name="report-to-ap-team"' }),
    chk(GF, 'Email already handled: on-error-continue for MULE:DUPLICATE_MESSAGE only logs at DEBUG', { flow: 'invoice-mailbox-poller', has: '<on-error-continue[^>]*MULE:DUPLICATE_MESSAGE[^>]*>\\s*<logger[^>]*level="DEBUG"' }),
    chk(GF, 'Unsupported attachment: sub-flow reject-unsupported sends an email:send to vars.sender when vars.rejected is not empty', { flow: 'reject-unsupported', has: 'isEmpty\\(vars\\.rejected\\).*?<email:send.*?vars\\.sender' }),
    chk(GF, 'Mailbox unreachable: on-error-continue for HTTP:CONNECTIVITY and HTTP:TIMEOUT in the poller logs an ERROR and the next poll tries again', { flow: 'invoice-mailbox-poller', has: '<on-error-continue[^>]*HTTP:CONNECTIVITY[^>]*HTTP:TIMEOUT.*?level="ERROR"' }),
    chk(GP, 'In config.yaml set the mailbox to invoices@company.example', { in: 'config.yaml', has: 'mailbox:\\s*"?invoices@company\\.example' }),
    chk(GP, 'In config.yaml set the error queue to ap-invoice-errors and the AP path to /ap/invoices', { in: 'config.yaml', has: all('errorQueue:\\s*"?ap-invoice-errors', 'invoicePath:\\s*"?/ap/invoices') }),
    chk(GP, 'In config.yaml set pollMinutes, the minutes between two polls of the mailbox', { in: 'config.yaml', has: 'pollMinutes:\\s*"?\\d+' }),
  ],
  fixedFiles: files('fl-016', {
    global: `${PROPS}
  <http:listener-config name="HTTP_Listener_config">
    <http:listener-connection host="0.0.0.0" port="@{http.port}"/>
  </http:listener-config>
  <http:request-config name="HTTP_Request_config">
    <http:request-connection protocol="HTTPS" host="@{graph.host}" port="443"/>
  </http:request-config>
  <anypoint-mq:config name="Anypoint_MQ_Config">
    <anypoint-mq:connection url="@{mq.url}" clientId="@{secure::mq.clientId}" clientSecret="@{secure::mq.clientSecret}"/>
  </anypoint-mq:config>
  <email:smtp-config name="Email_SMTP">
    <email:smtp-connection host="@{smtp.host}" port="@{smtp.port}" user="@{secure::smtp.user}" password="@{secure::smtp.password}"/>
  </email:smtp-config>
  <os:object-store name="processed-invoice-emails" persistent="true" entryTtl="7" entryTtlUnit="DAYS"/>`,
    main: `<flow name="invoice-mailbox-poller">
    <scheduler>
      <scheduling-strategy>
        <fixed-frequency frequency="@{poll.pollMinutes}" timeUnit="MINUTES"/>
      </scheduling-strategy>
    </scheduler>
    <flow-ref name="log-step"/>
    <http:request method="GET" config-ref="HTTP_Request_config" path="/users/@{graph.mailbox}/mailFolders/inbox/messages" responseTimeout="@{graph.timeoutMs}"/>
    <foreach collection="#[payload.value]">
      <try>
        <set-variable variableName="messageId" value="#[payload.internetMessageId]"/>
        <set-variable variableName="sender" value="#[payload.from.emailAddress.address]"/>
        <set-variable variableName="rejected" value="#[[]]"/>
        <idempotent-message-validator idExpression="#[vars.messageId]" objectStore="processed-invoice-emails"/>
        <flow-ref name="process-attachments"/>
        <flow-ref name="reject-unsupported"/>
        <flow-ref name="move-message"/>
        <error-handler>
          <on-error-continue type="MULE:DUPLICATE_MESSAGE">
            <logger level="DEBUG" message="#['Already processed ' ++ vars.messageId]"/>
          </on-error-continue>
          <on-error-continue>
            <flow-ref name="report-to-ap-team"/>
          </on-error-continue>
        </error-handler>
      </try>
    </foreach>
    <error-handler>
      <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
        <logger level="ERROR" message="#['Mailbox not reachable, the next poll tries again: ' ++ error.description]"/>
      </on-error-continue>
    </error-handler>
  </flow>
  <flow name="ocr-callback">
    <http:listener config-ref="HTTP_Listener_config" path="/ocr/callback" allowedMethods="POST"/>
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  invoiceNumber: payload.fields.invoiceNumber,
  supplier: payload.fields.supplierName,
  total: payload.fields.total as Number,
  documentKey: payload.documentKey
}]]></ee:set-payload>
      </ee:message>
    </ee:transform>
    <flow-ref name="post-ap-invoice"/>
  </flow>`,
    common: `<sub-flow name="process-attachments">
    <foreach collection="#[payload.attachments filter (not ($.isInline default false))]">
      <try>
        <flow-ref name="route-attachment"/>
        <error-handler>
          <on-error-continue type="HTTP:CONNECTIVITY">
            <flow-ref name="report-to-ap-team"/>
          </on-error-continue>
        </error-handler>
      </try>
    </foreach>
  </sub-flow>
  <sub-flow name="route-attachment">
    <choice>
      <when expression="#[['application/xml', 'text/xml'] contains lower(payload.contentType)]">
        <flow-ref name="post-xml-invoice"/>
      </when>
      <when expression="#[payload.contentType == 'application/pdf']">
        <flow-ref name="upload-pdf-for-ocr"/>
      </when>
      <otherwise>
        <set-variable variableName="rejected" value="#[vars.rejected + payload.name]"/>
      </otherwise>
    </choice>
  </sub-flow>
  <sub-flow name="post-xml-invoice">
    <ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
import fromBase64 from dw::core::Binaries
output application/json
var invoice = read(fromBase64(payload.contentBytes), "application/xml")
---
{
  invoiceNumber: invoice.Invoice.ID,
  supplier: invoice.Invoice.AccountingSupplierParty.Party.PartyName.Name,
  total: invoice.Invoice.LegalMonetaryTotal.PayableAmount as Number,
  sourceMessageId: vars.messageId
}]]></ee:set-payload>
      </ee:message>
    </ee:transform>
    <flow-ref name="post-ap-invoice"/>
  </sub-flow>
  <sub-flow name="post-ap-invoice">
    <http:request method="POST" config-ref="HTTP_Request_config" path="@{ap.invoicePath}" responseTimeout="@{ap.timeoutMs}"/>
  </sub-flow>
  <sub-flow name="upload-pdf-for-ocr">
    <set-variable variableName="s3Key" value="#['invoices/' ++ vars.messageId ++ '/' ++ payload.name]"/>
    <http:request method="PUT" config-ref="HTTP_Request_config" path="/invoice-bucket/#[vars.s3Key]" responseTimeout="@{graph.timeoutMs}"/>
    <http:request method="POST" config-ref="HTTP_Request_config" path="@{ocr.jobPath}" responseTimeout="@{ap.timeoutMs}"/>
  </sub-flow>
  <sub-flow name="reject-unsupported">
    <choice>
      <when expression="#[not isEmpty(vars.rejected)]">
        <email:send config-ref="Email_SMTP" subject="Unsupported invoice attachments">
          <email:to-addresses>
            <email:to-address value="#[vars.sender]"/>
          </email:to-addresses>
          <email:body contentType="text/plain">
            <email:content>#['These attachments are not supported: ' ++ (vars.rejected joinBy ', ')]</email:content>
          </email:body>
        </email:send>
        <logger level="WARN" message="#['Unsupported attachments refused: ' ++ (vars.rejected joinBy ', ')]"/>
      </when>
    </choice>
  </sub-flow>
  <sub-flow name="move-message">
    <http:request method="POST" config-ref="HTTP_Request_config" path="/users/@{graph.mailbox}/messages/#[vars.messageId]/move" responseTimeout="@{ap.timeoutMs}"/>
  </sub-flow>
  <sub-flow name="report-to-ap-team">
    <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="@{mq.errorQueue}"/>
    <logger level="ERROR" message="#['Invoice work failed for ' ++ vars.messageId ++ ': ' ++ error.description]"/>
  </sub-flow>
  ${logSub()}
  <error-handler name="global-error-handler">
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Unhandled error in ' ++ flow.name ++ ': ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>`,
    yaml: `http:
  port: "8081"
graph:
  host: "graph.microsoft.com"
  mailbox: "invoices@company.example"
  timeoutMs: "30000"
poll:
  pollMinutes: "1"
ap:
  invoicePath: "/ap/invoices"
  timeoutMs: "10000"
ocr:
  jobPath: "/ocr/jobs"
mq:
  url: "https://mq-eu-west-1.anypoint.mulesoft.com/api/v1"
  errorQueue: "ap-invoice-errors"
smtp:
  host: "smtp.company.example"
  port: "587"
`,
  }),
}

// ---------------------------------------------------------------------------------------------------------------------
// 079 Supplier invoice mailbox over IMAP into Azure Blob Storage
PROJECT['p-studio-fl-079'] = {
  brief:
    'The accounts payable mailbox ap-invoices@company.example (IMAPS) gets about 900 emails a day. Only emails with invoice in the subject are in scope. Save every PDF attachment (the name ends in .pdf in any letter case) to Azure Blob Storage container supplier-invoices as mailbox/Message-ID/name, ignoring other files. Move the email to Processed only after all PDFs are stored. If an upload fails, the email goes to Failed and the flow ends without error. An email with no PDF goes to NeedsReview. Build a project with a global file, a flow file with the mailbox flow and an audit flow, and a common file with sub-flows and the global error handler. Keep folders, the subject pattern and the container in config.yaml.',
  checks: [
    ...base('fl-079', 'IMAP and Azure Blob Storage request configurations'),
    chk(GC, 'Add an email:imap-config and an http:request-config for the blob storage account (HTTPS, host from azure.account) to global.xml', { in: 'global.xml', has: all('<email:imap-config', '<http:request-config[^>]*>.*?<http:request-connection[^>]*blob\\.core\\.windows\\.net') }),
    chk('Flow supplier-invoice-mailbox', 'Flow supplier-invoice-mailbox starts with an email:listener-imap with an imap-matcher on the subject', { flow: 'supplier-invoice-mailbox', has: '<email:listener-imap.*?<email:imap-matcher[^>]*subjectRegex' }),
    chk('Flow supplier-invoice-mailbox', 'Keep the email id in a variable named emailId and call build-blob-prefix', { flow: 'supplier-invoice-mailbox', has: 'variableName="emailId".*?flow-ref name="build-blob-prefix"' }),
    chk('Flow supplier-invoice-mailbox', 'Call extract-pdfs, then use a choice on isEmpty(vars.pdfs)', { flow: 'supplier-invoice-mailbox', has: 'flow-ref name="extract-pdfs".*?<choice>.*?isEmpty\\(vars\\.pdfs\\)' }),
    chk('Flow supplier-invoice-mailbox', 'In the otherwise branch call store-attachments and only then move-processed', { flow: 'supplier-invoice-mailbox', has: '<otherwise>.*?flow-ref name="store-attachments".*?flow-ref name="move-processed"' }),
    chk('Flow failed-mail-audit', 'Flow failed-mail-audit runs on a scheduler, lists the Failed folder with email:list-imap and logs a WARN', { flow: 'failed-mail-audit', has: '<scheduler.*?<email:list-imap.*?level="WARN"' }),
    chk(GS, 'Sub-flow build-blob-prefix sets variable blobPrefix from the Message-ID with unsafe characters replaced', { flow: 'build-blob-prefix', has: 'variableName="blobPrefix".*?replace' }),
    chk(GS, 'Sub-flow extract-pdfs sets variable pdfs with a Transform Message that keeps names ending in .pdf in any letter case', { flow: 'extract-pdfs', has: 'variableName="pdfs".*?lower\\(.*?endsWith' }),
    chk(GS, 'Sub-flow store-attachments uploads each PDF in a foreach with an http:request PUT (Put Blob) with x-ms-blob-type BlockBlob and Content-Type application/pdf', { flow: 'store-attachments', has: '<foreach.*?<http:request[^>]*method="PUT".*?x-ms-blob-type.*?BlockBlob.*?application/pdf' }),
    chk(GS, 'Sub-flows move-processed, move-failed and move-needs-review use email:move-to-folder; move-failed targets the Failed folder', { flow: 'move-failed', has: '<email:move-to-folder[^>]*targetFolder="[^"]*failedFolder' }),
    chk(GS, 'Sub-flow move-needs-review moves the email with email:move-to-folder', { flow: 'move-needs-review', has: '<email:move-to-folder' }),
    chk(GF, 'Upload fails: on-error-continue for HTTP:CONNECTIVITY logs an ERROR and calls move-failed so the flow ends without error', { flow: 'supplier-invoice-mailbox', has: '<on-error-continue[^>]*HTTP:CONNECTIVITY.*?level="ERROR".*?flow-ref name="move-failed"' }),
    chk(GF, 'Email without a PDF: the choice sends it to move-needs-review and logs a WARN', { flow: 'supplier-invoice-mailbox', has: 'isEmpty\\(vars\\.pdfs\\).*?level="WARN".*?flow-ref name="move-needs-review"' }),
    chk(GF, 'Any other error on one email: a second on-error-continue without a type calls move-failed', { flow: 'supplier-invoice-mailbox', has: '<on-error-continue>(?:(?!</on-error-continue>).)*flow-ref name="move-failed"' }),
    chk(GF, 'Mailbox unreachable: the global handler has an on-error-propagate for EMAIL:CONNECTIVITY that logs an ERROR', { in: 'common.xml', has: '<on-error-propagate[^>]*EMAIL:CONNECTIVITY.*?level="ERROR"' }),
    chk(GP, 'In config.yaml set the folders processedFolder to Processed, failedFolder to Failed and reviewFolder to NeedsReview', { in: 'config.yaml', has: all('processedFolder:\\s*"?Processed', 'failedFolder:\\s*"?Failed', 'reviewFolder:\\s*"?NeedsReview') }),
    chk(GP, 'In config.yaml set the Azure container to supplier-invoices and the blob root to mailbox', { in: 'config.yaml', has: all('container:\\s*"?supplier-invoices', 'blobRoot:\\s*"?mailbox') }),
    chk(GP, 'In config.yaml set the subject pattern with the word invoice', { in: 'config.yaml', has: 'subjectRegex:\\s*"?[^\\s]*invoice' }),
  ],
  fixedFiles: files('fl-079', {
    global: `${PROPS}
  <email:imap-config name="Email_IMAP">
    <email:imaps-connection host="@{imap.host}" port="@{imap.port}" user="@{secure::imap.user}" password="@{secure::imap.password}"/>
  </email:imap-config>
  <http:request-config name="Blob_Config">
    <http:request-connection protocol="HTTPS" host="@{azure.account}.blob.core.windows.net" port="443">
      <reconnection>
        <reconnect count="@{azure.retries}" frequency="@{azure.retryMs}"/>
      </reconnection>
    </http:request-connection>
  </http:request-config>`,
    main: `<flow name="supplier-invoice-mailbox">
    <email:listener-imap config-ref="Email_IMAP" folder="INBOX">
      <email:imap-matcher subjectRegex="@{mail.subjectRegex}"/>
    </email:listener-imap>
    <set-variable variableName="emailId" value="#[attributes.id]"/>
    <flow-ref name="log-step"/>
    <flow-ref name="build-blob-prefix"/>
    <flow-ref name="extract-pdfs"/>
    <choice>
      <when expression="#[isEmpty(vars.pdfs)]">
        <logger level="WARN" message="#['No PDF attachment on email ' ++ vars.emailId]"/>
        <flow-ref name="move-needs-review"/>
      </when>
      <otherwise>
        <flow-ref name="store-attachments"/>
        <flow-ref name="move-processed"/>
        <logger level="INFO" message="#['Stored ' ++ sizeOf(vars.pdfs) ++ ' attachment(s) from email ' ++ vars.emailId]"/>
      </otherwise>
    </choice>
    <error-handler>
      <on-error-continue type="HTTP:CONNECTIVITY">
        <logger level="ERROR" message="#['Upload failed for email ' ++ vars.emailId ++ ': ' ++ error.description]"/>
        <flow-ref name="move-failed"/>
      </on-error-continue>
      <on-error-continue>
        <logger level="ERROR" message="#['Email ' ++ (vars.emailId default '?') ++ ' failed: ' ++ error.description]"/>
        <flow-ref name="move-failed"/>
      </on-error-continue>
    </error-handler>
  </flow>
  <flow name="failed-mail-audit">
    <scheduler>
      <scheduling-strategy>
        <fixed-frequency frequency="1" timeUnit="DAYS"/>
      </scheduling-strategy>
    </scheduler>
    <email:list-imap config-ref="Email_IMAP" mailboxFolder="@{mail.failedFolder}"/>
    <logger level="WARN" message="#[sizeOf(payload) ++ ' emails wait in the Failed folder']"/>
  </flow>`,
    common: `<sub-flow name="build-blob-prefix">
    <set-variable variableName="blobPrefix" value="#[((attributes.headers['Message-ID'] default attributes.id) as String) replace /[^A-Za-z0-9._-]/ with '_']"/>
  </sub-flow>
  <sub-flow name="extract-pdfs">
    <ee:transform>
      <ee:message>
        <ee:set-variable variableName="pdfs"><![CDATA[%dw 2.0
output application/java
---
(payload.attachments default {}) pluck ((content, name) -> { name: name as String, content: content })
  filter (a) -> lower(a.name) endsWith ".pdf"]]></ee:set-variable>
      </ee:message>
    </ee:transform>
  </sub-flow>
  <sub-flow name="store-attachments">
    <foreach collection="#[vars.pdfs]">
      <http:request method="PUT" config-ref="Blob_Config" path="#['/' ++ p('azure.container') ++ '/' ++ p('azure.blobRoot') ++ '/' ++ vars.blobPrefix ++ '/' ++ payload.name ++ '?' ++ p('secure::azure.sas')]">
        <http:body>#[payload.content]</http:body>
        <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob', 'Content-Type': 'application/pdf' }]</http:headers>
      </http:request>
    </foreach>
  </sub-flow>
  <sub-flow name="move-processed">
    <email:move-to-folder config-ref="Email_IMAP" emailId="#[vars.emailId]" targetFolder="@{mail.processedFolder}" createTargetFolder="true"/>
  </sub-flow>
  <sub-flow name="move-failed">
    <email:move-to-folder config-ref="Email_IMAP" emailId="#[vars.emailId]" targetFolder="@{mail.failedFolder}" createTargetFolder="true"/>
  </sub-flow>
  <sub-flow name="move-needs-review">
    <email:move-to-folder config-ref="Email_IMAP" emailId="#[vars.emailId]" targetFolder="@{mail.reviewFolder}" createTargetFolder="true"/>
  </sub-flow>
  ${logSub()}
  <error-handler name="global-error-handler">
    <on-error-propagate type="EMAIL:CONNECTIVITY">
      <logger level="ERROR" message="#['Mailbox not reachable: ' ++ error.description]"/>
    </on-error-propagate>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Unhandled error in ' ++ flow.name ++ ': ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>`,
    yaml: `http:
  port: "8081"
imap:
  host: "imap.company.example"
  port: "993"
mail:
  subjectRegex: "(?i).*invoice.*"
  processedFolder: "Processed"
  failedFolder: "Failed"
  reviewFolder: "NeedsReview"
azure:
  account: "apinvoices"
  container: "supplier-invoices"
  blobRoot: "mailbox"
  retries: "3"
  retryMs: "2000"
`,
  }),
}

// ---------------------------------------------------------------------------------------------------------------------
// 148 Loyalty API with a retry topic and a dead letter topic (Kafka)
PROJECT['p-studio-fl-148'] = {
  brief:
    'A shoe retailer publishes completed orders on the Kafka topic orders.completed, keyed by customerId. A flow calls POST /loyalty/v1/points with one point per whole pound. The loyalty API answers 503 for minutes most evenings, so waiting in place blocks the partition. Instead, a 503, a timeout or a refused connection moves the event to the topic orders.completed.retry with an attempt count and the flow goes on. A second flow reads the retry topic and calls the API again, and after 3 retries the event goes to orders.completed.dlt. A 400 for an unknown customer goes to the dead letter topic at once. Each dead letter says why it is there and how many tries it had, with a WARN log. Build a project with a global file, two flow files, and a common file with sub-flows and the global error handler. Keep topics and limits in config.yaml.',
  checks: [
    ...base('fl-148', 'Kafka consumer, Kafka producer and HTTP request configurations'),
    chk(G, 'Create retry-flows.xml for the flow that reads the retry topic', { in: 'retry-flows.xml', has: '<flow\\s' }),
    chk(GC, 'Add two kafka:consumer-config elements (main topic and retry topic), a kafka:producer-config and an http:request-config to global.xml', { in: 'global.xml', has: all('<kafka:consumer-config.*?<kafka:consumer-config', '<kafka:producer-config', '<http:request-config') }),
    chk('Flow award-points', 'Flow award-points starts with a kafka:message-listener, keeps the event in variable event and sets attempts to 0', { flow: 'award-points', has: '<kafka:message-listener.*?variableName="event".*?variableName="attempts"' }),
    chk('Flow award-points', 'Call call-loyalty-api inside a try, and do not retry in place: no until-successful in the flow', { flow: 'award-points', has: '<try>.*?flow-ref name="call-loyalty-api"', not: '<until-successful' }),
    chk('Flow retry-points', 'Flow retry-points starts with a kafka:message-listener and takes variable event and variable attempts from the retry message', { flow: 'retry-points', has: '<kafka:message-listener.*?variableName="event"[^>]*payload\\.event.*?variableName="attempts"[^>]*payload\\.attempts' }),
    chk(GS, 'Sub-flow call-loyalty-api sends points with floor(total) to /loyalty/v1/points with an http:request POST', { flow: 'call-loyalty-api', has: 'floor\\(.*?<http:request[^>]*POST[^>]*/loyalty/v1/points' }),
    chk(GS, 'Sub-flow send-to-retry-topic publishes event and attempts to the retry topic with the customerId as the key', { flow: 'send-to-retry-topic', has: '<kafka:publish[^>]*key="[^"]*customerId' }),
    chk(GS, 'Sub-flow send-to-dead-letter builds event, attempts and reason, publishes with the customerId as key and logs a WARN', { flow: 'send-to-dead-letter', has: 'reason.*?<kafka:publish[^>]*key="[^"]*customerId.*?level="WARN"' }),
    chk(GS, 'Sub-flow retry-or-give-up uses a choice on the limit: give up to send-to-dead-letter, otherwise add one to attempts and call send-to-retry-topic', { flow: 'retry-or-give-up', has: '<choice>.*?flow-ref name="send-to-dead-letter".*?<otherwise>.*?flow-ref name="send-to-retry-topic"' }),
    chk(GF, 'Loyalty API busy, slow or refusing the connection: on-error-continue for HTTP:SERVICE_UNAVAILABLE, HTTP:TIMEOUT and HTTP:CONNECTIVITY calls send-to-retry-topic', { flow: 'award-points', has: '<on-error-continue[^>]*HTTP:SERVICE_UNAVAILABLE[^>]*HTTP:TIMEOUT[^>]*HTTP:CONNECTIVITY.*?flow-ref name="send-to-retry-topic"' }),
    chk(GF, 'Unknown customer: on-error-continue for HTTP:BAD_REQUEST calls send-to-dead-letter at once', { flow: 'award-points', has: '<on-error-continue[^>]*HTTP:BAD_REQUEST.*?flow-ref name="send-to-dead-letter"' }),
    chk(GF, 'Still failing on the retry topic: on-error-continue for the three transient errors calls retry-or-give-up', { flow: 'retry-points', has: '<on-error-continue[^>]*HTTP:SERVICE_UNAVAILABLE[^>]*HTTP:TIMEOUT[^>]*HTTP:CONNECTIVITY.*?flow-ref name="retry-or-give-up"' }),
    chk(GF, 'Unknown customer on a retry: on-error-continue for HTTP:BAD_REQUEST in retry-points calls send-to-dead-letter', { flow: 'retry-points', has: '<on-error-continue[^>]*HTTP:BAD_REQUEST.*?flow-ref name="send-to-dead-letter"' }),
    chk(GP, 'In config.yaml set the topics main to orders.completed, retry to orders.completed.retry and dlt to orders.completed.dlt', { in: 'config.yaml', has: all('main:\\s*"?orders\\.completed"?\\s', 'retry:\\s*"?orders\\.completed\\.retry', 'dlt:\\s*"?orders\\.completed\\.dlt') }),
    chk(GP, 'In config.yaml set maxAttempts to 3 and the loyalty timeoutMs to 5000', { in: 'config.yaml', has: all('maxAttempts:\\s*"?3', 'timeoutMs:\\s*"?5000') }),
    chk(GP, 'Read the limit with p() in retry-or-give-up: use the property retry.maxAttempts', { flow: 'retry-or-give-up', has: "p\\('retry\\.maxAttempts'\\)" }),
  ],
  fixedFiles: files('fl-148', {
    global: `${PROPS}
  <kafka:consumer-config name="Kafka_Consumer_orders_completed_loyalty_points" groupId="loyalty-points">
    <kafka:consumer-plaintext-connection bootstrapServers="@{kafka.bootstrapServers}"/>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="@{kafka.topics.main}"/>
    </kafka:topic-patterns>
  </kafka:consumer-config>
  <kafka:consumer-config name="Kafka_Consumer_orders_completed_retry_loyalty_points_retry" groupId="loyalty-points-retry">
    <kafka:consumer-plaintext-connection bootstrapServers="@{kafka.bootstrapServers}"/>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="@{kafka.topics.retry}"/>
    </kafka:topic-patterns>
  </kafka:consumer-config>
  <kafka:producer-config name="Kafka_Producer_config">
    <kafka:producer-plaintext-connection bootstrapServers="@{kafka.bootstrapServers}"/>
  </kafka:producer-config>
  <http:request-config name="HTTP_Request_config">
    <http:request-connection protocol="HTTPS" host="@{loyalty.host}" port="443"/>
  </http:request-config>`,
    main: `<flow name="award-points">
    <kafka:message-listener config-ref="Kafka_Consumer_orders_completed_loyalty_points" ackMode="AUTO"/>
    <set-variable variableName="event" value="#[payload]"/>
    <set-variable variableName="attempts" value="#[0]"/>
    <flow-ref name="log-step"/>
    <try>
      <flow-ref name="call-loyalty-api"/>
      <error-handler>
        <on-error-continue type="HTTP:BAD_REQUEST">
          <set-variable variableName="reason" value="refused by the loyalty API"/>
          <flow-ref name="send-to-dead-letter"/>
        </on-error-continue>
        <on-error-continue type="HTTP:SERVICE_UNAVAILABLE, HTTP:TIMEOUT, HTTP:CONNECTIVITY">
          <set-variable variableName="attempts" value="#[1]"/>
          <flow-ref name="send-to-retry-topic"/>
        </on-error-continue>
      </error-handler>
    </try>
  </flow>`,
    common: `<sub-flow name="call-loyalty-api">
    <set-payload value="#[output application/json --- { customerId: vars.event.customerId, orderId: vars.event.orderId, points: floor(vars.event.total) }]"/>
    <http:request method="POST" config-ref="HTTP_Request_config" path="/loyalty/v1/points" responseTimeout="@{loyalty.timeoutMs}"/>
  </sub-flow>
  <sub-flow name="send-to-retry-topic">
    <set-payload value="#[output application/json --- { event: vars.event, attempts: vars.attempts }]"/>
    <kafka:publish config-ref="Kafka_Producer_config" topic="@{kafka.topics.retry}" key="#[vars.event.customerId]"/>
  </sub-flow>
  <sub-flow name="send-to-dead-letter">
    <set-payload value="#[output application/json --- { event: vars.event, attempts: vars.attempts, reason: vars.reason }]"/>
    <kafka:publish config-ref="Kafka_Producer_config" topic="@{kafka.topics.dlt}" key="#[vars.event.customerId]"/>
    <logger level="WARN" message="#['Order ' ++ vars.event.orderId ++ ' sent to the dead letter topic after ' ++ vars.attempts ++ ' retries: ' ++ vars.reason]"/>
  </sub-flow>
  <sub-flow name="retry-or-give-up">
    <choice>
      <when expression="#[vars.attempts &gt;= p('retry.maxAttempts') as Number]">
        <set-variable variableName="reason" value="#['still failing after ' ++ vars.attempts ++ ' retries']"/>
        <flow-ref name="send-to-dead-letter"/>
      </when>
      <otherwise>
        <set-variable variableName="attempts" value="#[vars.attempts + 1]"/>
        <flow-ref name="send-to-retry-topic"/>
      </otherwise>
    </choice>
  </sub-flow>
  ${logSub()}
  <error-handler name="global-error-handler">
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Unhandled error in ' ++ flow.name ++ ': ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>`,
    yaml: `http:
  port: "8081"
kafka:
  bootstrapServers: "localhost:9092"
  topics:
    main: "orders.completed"
    retry: "orders.completed.retry"
    dlt: "orders.completed.dlt"
retry:
  maxAttempts: "3"
loyalty:
  host: "loyalty.shoes.example"
  timeoutMs: "5000"
`,
    extra: {
      'src/main/mule/retry-flows.xml': M(`<flow name="retry-points">
    <kafka:message-listener config-ref="Kafka_Consumer_orders_completed_retry_loyalty_points_retry" ackMode="AUTO"/>
    <set-variable variableName="event" value="#[payload.event]"/>
    <set-variable variableName="attempts" value="#[payload.attempts]"/>
    <flow-ref name="log-step"/>
    <try>
      <flow-ref name="call-loyalty-api"/>
      <error-handler>
        <on-error-continue type="HTTP:BAD_REQUEST">
          <set-variable variableName="reason" value="refused by the loyalty API"/>
          <flow-ref name="send-to-dead-letter"/>
        </on-error-continue>
        <on-error-continue type="HTTP:SERVICE_UNAVAILABLE, HTTP:TIMEOUT, HTTP:CONNECTIVITY">
          <flow-ref name="retry-or-give-up"/>
        </on-error-continue>
      </error-handler>
    </try>
  </flow>`),
    },
  }),
}

// ---------------------------------------------------------------------------------------------------------------------
// 170 SupplierItem blob into Oracle staging with a batch aggregator and a row by row fallback
PROJECT['p-studio-fl-170'] = {
  brief:
    'Brightmart\'s product data hub gets a notification on the JMS queue PDH.SUPPLIERITEM.WORK that names a SupplierItem JSON blob (up to 200,000 lines) in the Azure container pdh-inbound. Download it and load the items into the Oracle table stg_supplier_item with a batch job, a batch aggregator and a bulk insert for each group. If a group fails, its transaction rolls back and the group is inserted one row at a time, and each bad row is written to pdh_rejects with the database reason. On complete, log how many were loaded. A failed download must fail the flow so the broker delivers the work again. Build a project with a global file, a flow file with the load flow and a reject report flow, and a common file with sub-flows and the global error handler. Keep sizes and names in config.yaml.',
  checks: [
    ...base('fl-170', 'JMS, Azure Blob Storage request and Oracle configurations'),
    chk(GC, 'Add a jms:config, an http:request-config for the blob storage account (HTTPS, host from azure.account) and a db:config with a db:oracle-connection to global.xml', { in: 'global.xml', has: all('<jms:config', '<http:request-config[^>]*>.*?<http:request-connection[^>]*blob\\.core\\.windows\\.net', '<db:oracle-connection') }),
    chk('Flow pdh-load-supplier-items', 'Flow pdh-load-supplier-items starts with a jms:listener and keeps messageId in a variable before it downloads', { flow: 'pdh-load-supplier-items', has: '<jms:listener.*?variableName="messageId".*?flow-ref name="download-document"' }),
    chk('Flow pdh-load-supplier-items', 'Call map-items, then run a batch:job with maxFailedRecords of -1', { flow: 'pdh-load-supplier-items', has: 'flow-ref name="map-items".*?<batch:job[^>]*maxFailedRecords="-1"' }),
    chk('Flow pdh-load-supplier-items', 'Inside a batch:aggregator use a try with transactionalAction ALWAYS_BEGIN that calls bulk-insert-group', { flow: 'pdh-load-supplier-items', has: '<batch:aggregator[^>]*size.*?<try[^>]*transactionalAction="ALWAYS_BEGIN".*?flow-ref name="bulk-insert-group"' }),
    chk('Flow pdh-load-supplier-items', 'In batch:on-complete call log-load-result', { flow: 'pdh-load-supplier-items', has: '<batch:on-complete.*?flow-ref name="log-load-result"' }),
    chk('Flow pdh-reject-report', 'Flow pdh-reject-report runs on a scheduler, counts rows of pdh_rejects with a db:select and logs a WARN', { flow: 'pdh-reject-report', has: '<scheduler.*?<db:select.*?pdh_rejects.*?level="WARN"' }),
    chk(GS, 'Sub-flow download-document downloads the blob named in the notification from container pdh-inbound with an http:request GET (Get Blob) on the container and payload.blobName', { flow: 'download-document', has: '<http:request[^>]*method="GET"[^>]*payload\\.blobName' }),
    chk(GS, 'Sub-flow map-items maps every item to a record with message_id, supplier_item_id, gtin, supplier_id and cost_price', { flow: 'map-items', has: 'message_id.*?supplier_item_id.*?gtin.*?supplier_id.*?cost_price' }),
    chk(GS, 'Sub-flow bulk-insert-group loads the group into stg_supplier_item with db:bulk-insert', { flow: 'bulk-insert-group', has: '<db:bulk-insert.*?stg_supplier_item' }),
    chk(GS, 'Sub-flow insert-one-by-one loops with a foreach, inserts each record with db:insert and calls write-reject for a failed row', { flow: 'insert-one-by-one', has: '<foreach.*?<db:insert.*?stg_supplier_item.*?flow-ref name="write-reject"' }),
    chk(GS, 'Sub-flow write-reject inserts into pdh_rejects the messageId, the supplierItemId as record_key and error.description as reason', { flow: 'write-reject', has: '<db:insert.*?pdh_rejects.*?error\\.description' }),
    chk(GS, 'Sub-flow log-load-result logs an INFO line with the word loaded and the total, successful and failed counts', { flow: 'log-load-result', has: 'level="INFO".*?loaded.*?totalRecords.*?successfulRecords.*?failedRecords' }),
    chk(GF, 'Group with a bad row: on-error-continue for DB:QUERY_EXECUTION around the bulk insert logs a WARN and calls insert-one-by-one', { flow: 'pdh-load-supplier-items', has: '<on-error-continue[^>]*DB:QUERY_EXECUTION.*?level="WARN".*?flow-ref name="insert-one-by-one"' }),
    chk(GF, 'Single bad row (no GTIN): in insert-one-by-one an on-error-continue for DB:QUERY_EXECUTION writes the reject', { flow: 'insert-one-by-one', has: '<on-error-continue[^>]*DB:QUERY_EXECUTION.*?flow-ref name="write-reject"' }),
    chk(GF, 'Blob storage down: leave HTTP:CONNECTIVITY unhandled in the main flow so the broker delivers the work again', { flow: 'pdh-load-supplier-items', has: 'flow-ref name="download-document"', not: '<on-error-continue[^>]*HTTP:' }),
    chk(GF, 'Oracle down while writing a reject: the global handler has an on-error-propagate for DB:CONNECTIVITY that logs an ERROR', { in: 'common.xml', has: '<on-error-propagate[^>]*DB:CONNECTIVITY.*?level="ERROR"' }),
    chk(GP, 'In config.yaml set the queue to PDH.SUPPLIERITEM.WORK and the container to pdh-inbound', { in: 'config.yaml', has: all('queue:\\s*"?PDH\\.SUPPLIERITEM\\.WORK', 'container:\\s*"?pdh-inbound') }),
    chk(GP, 'In config.yaml set the batch blockSize to 500 and aggregatorSize to 500', { in: 'config.yaml', has: all('blockSize:\\s*"?500', 'aggregatorSize:\\s*"?500') }),
  ],
  fixedFiles: files('fl-170', {
    global: `${PROPS}
  <jms:config name="JMS_Config">
    <jms:active-mq-connection>
      <jms:factory-configuration brokerUrl="@{jms.brokerUrl}"/>
    </jms:active-mq-connection>
  </jms:config>
  <http:request-config name="Blob_Config">
    <http:request-connection protocol="HTTPS" host="@{azure.account}.blob.core.windows.net" port="443"/>
  </http:request-config>
  <db:config name="Oracle_Config">
    <db:oracle-connection host="@{oracle.host}" port="1521" user="@{secure::oracle.user}" password="@{secure::oracle.password}" serviceName="@{oracle.service}">
      <reconnection>
        <reconnect count="@{oracle.reconnectCount}" frequency="@{oracle.reconnectFrequencyMs}"/>
      </reconnection>
    </db:oracle-connection>
  </db:config>`,
    main: `<flow name="pdh-load-supplier-items">
    <jms:listener config-ref="JMS_Config" destination="@{jms.queue}" ackMode="AUTO"/>
    <set-variable variableName="messageId" value="#[payload.messageId]"/>
    <flow-ref name="log-step"/>
    <flow-ref name="download-document"/>
    <flow-ref name="map-items"/>
    <batch:job jobName="pdh-supplier-item-load" blockSize="@{batch.blockSize}" maxFailedRecords="-1">
      <batch:process-records>
        <batch:step name="load-staging">
          <batch:aggregator size="@{batch.aggregatorSize}">
            <try>
              <try transactionalAction="ALWAYS_BEGIN">
                <flow-ref name="bulk-insert-group"/>
              </try>
              <error-handler>
                <on-error-continue type="DB:QUERY_EXECUTION">
                  <logger level="WARN" message="#['Bulk insert of ' ++ (sizeOf(payload) as String) ++ ' records failed, loading them one by one']"/>
                  <flow-ref name="insert-one-by-one"/>
                </on-error-continue>
              </error-handler>
            </try>
          </batch:aggregator>
        </batch:step>
      </batch:process-records>
      <batch:on-complete>
        <flow-ref name="log-load-result"/>
      </batch:on-complete>
    </batch:job>
  </flow>
  <flow name="pdh-reject-report">
    <scheduler>
      <scheduling-strategy>
        <fixed-frequency frequency="1" timeUnit="HOURS"/>
      </scheduling-strategy>
    </scheduler>
    <db:select config-ref="Oracle_Config">
      <db:sql><![CDATA[SELECT COUNT(*) AS REJECTS FROM pdh_rejects]]></db:sql>
    </db:select>
    <logger level="WARN" message="#[payload[0].REJECTS ++ ' rejected supplier item rows wait for a person']"/>
  </flow>`,
    common: `<sub-flow name="download-document">
    <http:request method="GET" config-ref="Blob_Config" path="#['/' ++ p('azure.container') ++ '/' ++ payload.blobName ++ '?' ++ p('secure::azure.sas')]"/>
  </sub-flow>
  <sub-flow name="map-items">
    <set-payload value="#[payload.items map ((i) -&gt; { message_id: vars.messageId, supplier_item_id: i.supplierItemId, gtin: i.gtin, supplier_id: i.supplierId, cost_price: i.costPrice })]"/>
  </sub-flow>
  <sub-flow name="bulk-insert-group">
    <db:bulk-insert config-ref="Oracle_Config">
      <db:sql><![CDATA[INSERT INTO stg_supplier_item (message_id, supplier_item_id, gtin, supplier_id, cost_price) VALUES (:message_id, :supplier_item_id, :gtin, :supplier_id, :cost_price)]]></db:sql>
    </db:bulk-insert>
  </sub-flow>
  <sub-flow name="insert-one-by-one">
    <foreach collection="#[payload]">
      <try>
        <db:insert config-ref="Oracle_Config">
          <db:sql><![CDATA[INSERT INTO stg_supplier_item (message_id, supplier_item_id, gtin, supplier_id, cost_price) VALUES (:message_id, :supplier_item_id, :gtin, :supplier_id, :cost_price)]]></db:sql>
          <db:input-parameters><![CDATA[#[payload]]]></db:input-parameters>
        </db:insert>
        <error-handler>
          <on-error-continue type="DB:QUERY_EXECUTION">
            <flow-ref name="write-reject"/>
          </on-error-continue>
        </error-handler>
      </try>
    </foreach>
  </sub-flow>
  <sub-flow name="write-reject">
    <db:insert config-ref="Oracle_Config">
      <db:sql><![CDATA[INSERT INTO pdh_rejects (message_id, record_key, reason) VALUES (:messageId, :recordKey, :reason)]]></db:sql>
      <db:input-parameters><![CDATA[#[{ messageId: payload.message_id, recordKey: payload.supplier_item_id, reason: error.description }]]]></db:input-parameters>
    </db:insert>
  </sub-flow>
  <sub-flow name="log-load-result">
    <logger level="INFO" message="#['SupplierItem ' ++ vars.messageId ++ ' loaded: total=' ++ (payload.totalRecords as String) ++ ' successful=' ++ (payload.successfulRecords as String) ++ ' failed=' ++ (payload.failedRecords as String)]"/>
  </sub-flow>
  ${logSub()}
  <error-handler name="global-error-handler">
    <on-error-propagate type="DB:CONNECTIVITY">
      <logger level="ERROR" message="#['Oracle not reachable: ' ++ error.description]"/>
    </on-error-propagate>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Unhandled error in ' ++ flow.name ++ ': ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>`,
    yaml: `http:
  port: "8081"
jms:
  brokerUrl: "tcp://localhost:61616"
  queue: "PDH.SUPPLIERITEM.WORK"
azure:
  account: "pdhinbound"
  container: "pdh-inbound"
oracle:
  host: "localhost"
  service: "PDHDB"
  reconnectCount: "3"
  reconnectFrequencyMs: "2000"
batch:
  blockSize: "500"
  aggregatorSize: "500"
`,
  }),
}

// ---------------------------------------------------------------------------------------------------------------------
// The backend of each project, the failure cases of the Test Client, the suggested requests and the runs the model answer
// must pass. A message listener is matched on the destination as it is written in the flow, so triggers name the property.
const run = (id, x) => Object.assign(PROJECT[`p-studio-fl-${id}`], x)
const post = (path, body, query) => ({ http: { method: 'POST', path, ...(query && { query }), body } })
const get = (path, query) => ({ http: { method: 'GET', path, ...(query && { query }) } })
const tick = (flow) => ({ schedule: { flow } })
const req = (label, trigger) => (trigger.http ? { label, ...trigger } : { label, trigger })
const test = (label, trigger, expect, c) => ({ label, ...(c && { case: c }), trigger, expect })
const down = { systems: { db: { fault: 'CONNECTIVITY' } } }
const endpoint = (method, path, answer) => ({ systems: { http: [{ method, path, ...answer }] } })
const refused = { respond: { fault: 'CONNECTIVITY' } }
const status = (code, body = {}) => ({ respond: { status: code, body } })

// 151 meter readings
{
  const reading = (readingId, kwh) => ({ message: { kind: 'mq', destination: '${mq.readingsQueue}', payload: { readingId, meterId: 'MTR-2201', readAt: '2026-11-13T09:30:00Z', kwh } } })
  const saved = (id) => ({ reading_id: id, meter_id: 'MTR-2201', read_at: '2026-11-13T09:00:00Z', kwh: 0.4 })
  run('151', {
    scenario: {
      systems: { db: { tables: { meter_readings: { key: 'reading_id', rows: [saved('RD-1000')] } } } },
      properties: { 'secure::mq.clientId': 'test-client', 'secure::mq.clientSecret': 'test-secret', 'secure::pg.user': 'billing', 'secure::pg.password': 'test-password' },
    },
    cases: [
      { label: 'The database is down', patch: down },
      { label: 'The reading RD-1001 is already saved', patch: { systems: { db: { tables: { meter_readings: { key: 'reading_id', rows: [saved('RD-1001')] } } } } } },
      { label: 'The dead letter queue is down', patch: { systems: { queues: { 'meter-readings-dlq': { fault: 'CONNECTIVITY' } } } } },
    ],
    requests: [req('A good reading', reading('RD-1001', 0.62)), req('A reading with negative kwh', reading('RD-1002', -3)), req('A reading without an id', reading('', 0.5))],
    runs: [
      test('A good reading is saved', reading('RD-1001', 0.62), { logHas: 'Step in log-step' }),
      test('A negative reading is parked', reading('RD-1002', -3), { logHas: 'Invalid reading parked', handled: 'VALIDATION:INVALID_BOOLEAN' }),
      test('The reading goes back when the database is down', reading('RD-1001', 0.62), { logHas: 'sent back to the queue', handled: 'DB:CONNECTIVITY' }, 'The database is down'),
      test('A duplicate is acknowledged', reading('RD-1001', 0.62), { logHas: 'already saved', handled: 'DB:QUERY_EXECUTION' }, 'The reading RD-1001 is already saved'),
      test('A bad reading cannot be parked', reading('', 0.5), { logHas: 'Invalid reading parked', handled: 'VALIDATION:BLANK_STRING' }, 'The dead letter queue is down'),
    ],
  })
}

// 163 expense receipts
{
  const BLOB = '/expense-receipts/receipts/{employee}/{name}'
  const receipt = post('/receipts', { employeeId: 'E-104', fileName: 'taxi.pdf', content: 'JVBERi0xLjQgdGF4aSByZWNlaXB0' })
  const blank = post('/receipts', { employeeId: '', fileName: 'taxi.pdf', content: 'JVBERi0x' })
  run('163', {
    scenario: { systems: { http: [{ method: 'PUT', path: BLOB, ...status(201) }] }, properties: { 'secure::azure.sas': 'sv=test&sig=test' } },
    cases: [
      { label: 'Blob storage refuses the connection', patch: endpoint('PUT', BLOB, refused) },
      { label: 'Blob storage fails twice, then works', patch: endpoint('PUT', BLOB, { responses: [{ status: 503 }, { status: 503 }, { status: 201 }] }) },
      { label: 'The size limit is 10 bytes', patch: { properties: { 'receipt.maxBytes': '10' } } },
      { label: 'The SAS token has expired', patch: endpoint('PUT', BLOB, status(403)) },
    ],
    requests: [req('Send a receipt', receipt), req('A receipt without an employee', blank), req('Health check', get('/receipts/health'))],
    runs: [
      test('A receipt is stored', receipt, { status: 201, bodyHas: 'receipts/E-104/.*taxi\\.pdf' }),
      test('An incomplete receipt', blank, { status: 400, bodyHas: 'employeeId is required' }),
      test('Storage unreachable', receipt, { status: 503, bodyHas: 'Receipt not stored, please try again' }, 'Blob storage refuses the connection'),
      test('The upload is retried', receipt, { status: 201, logHas: 'attempt 2 of 4' }, 'Blob storage fails twice, then works'),
      test('A receipt over the limit', receipt, { status: 413, bodyHas: 'size limit' }, 'The size limit is 10 bytes'),
      test('An expired token ends as 503', receipt, { status: 503, logHas: '403' }, 'The SAS token has expired'),
    ],
  })
}

// 200 stock counts from FTP
{
  const PATH = '/stockcount/in/COUNT_S014_20261113.csv'
  const HEAD = 'store,sku,counted_qty,count_date\n'
  const file = { file: { path: PATH } }
  run('200', {
    scenario: {
      systems: {
        db: { tables: { stock_count_staging: { rows: [] } } },
        files: { [PATH]: `${HEAD}S014,BM-1001,24,2026-11-13\nS014,BM-1002,7,2026-11-13\n`, '/stockcount/error/COUNT_S009_20261106.csv': HEAD },
      },
      properties: { 'secure::ftp.user': 'stores', 'secure::ftp.password': 'test-password', 'secure::mssql.user': 'planning', 'secure::mssql.password': 'test-password' },
    },
    cases: [
      { label: 'A count is not a number', patch: { systems: { files: { [PATH]: `${HEAD}S014,BM-1001,two dozen,2026-11-13\n` } } } },
      { label: 'SQL Server is down', patch: down },
      { label: 'The file is empty', patch: { systems: { files: { [PATH]: HEAD } } } },
    ],
    requests: [req('A store uploads a count file', file), req('Run the error folder report', tick('error-folder-report'))],
    runs: [
      test('The file is loaded and archived', file, { logHas: 'loaded and archived' }),
      test('The report counts the error folder', tick('error-folder-report'), { logHas: '1 count files wait' }),
      test('A bad count parks the file', file, { logHas: 'not a number[\\s\\S]*moved to the error folder', handled: 'MULE:EXPRESSION' }, 'A count is not a number'),
      test('SQL Server down parks the file', file, { logHas: 'SQL Server not reachable[\\s\\S]*moved to the error folder', handled: 'DB:CONNECTIVITY' }, 'SQL Server is down'),
      test('An empty file is parked', file, { logHas: 'has no rows', handled: 'VALIDATION:EMPTY_COLLECTION' }, 'The file is empty'),
    ],
  })
}

// 058 price changes
{
  const change = (sku, price) => post('/api/prices', { sku, zone: 'NORTH', price, currency: 'USD', effectiveFrom: '2026-12-01', changedBy: 'pricing.tool' })
  run('058', {
    scenario: {
      systems: { db: { vendor: 'Oracle', tables: { ITEM_PRICE: { key: ['SKU', 'PRICE_ZONE'], rows: [{ SKU: 'SKU-100', PRICE_ZONE: 'NORTH', PRICE: 12.5, EFFECTIVE_FROM: '2026-10-01', CHANGED_BY: 'setup', CHANGED_AT: '2026-10-01T00:00:00' }] } } } },
      properties: { 'secure::oracle.user': 'pricing', 'secure::oracle.password': 'test-password' },
    },
    cases: [
      { label: 'The message broker is down', patch: { systems: { queues: { 'retail.price.changed': { fault: 'CONNECTIVITY' } } } } },
      { label: 'The database is down', patch: down },
      { label: 'The price table is empty', patch: { systems: { db: { tables: { ITEM_PRICE: { key: ['SKU', 'PRICE_ZONE'], rows: [] } } } } } },
    ],
    requests: [req('Change a price', change('SKU-100', 11.99)), req('A price of zero', change('SKU-100', 0)), req('An unknown sku', change('SKU-999', 5)), req('Health check', get('/api/prices/health'))],
    runs: [
      test('A price is changed', change('SKU-100', 11.99), { status: 200, bodyHas: 'UPDATED' }),
      test('A price of zero is rejected', change('SKU-100', 0), { status: 400, bodyHas: 'greater than 0' }),
      test('The broker is down after the save', change('SKU-100', 11.99), { status: 503, bodyHas: 'Price saved', logHas: 'event not published' }, 'The message broker is down'),
      test('Oracle is down', change('SKU-100', 11.99), { status: 503, bodyHas: 'not reachable' }, 'The database is down'),
      test('No row for the sku and zone', change('SKU-100', 11.99), { status: 404, bodyHas: 'No price row' }, 'The price table is empty'),
    ],
  })
}

// 081 nightly digest
{
  const row = (EXCEPTION_ID, SOURCE_SYSTEM, CREATED_AT) => ({ EXCEPTION_ID, SOURCE_SYSTEM, ERROR_CODE: 'TIMEOUT', MESSAGE: 'The partner did not answer', CREATED_AT, REPORTED_AT: null })
  const table = (rows) => ({ INTEGRATION_EXCEPTIONS: { key: 'EXCEPTION_ID', rows } })
  const night = tick('nightly-exception-digest')
  run('081', {
    scenario: {
      systems: { db: { vendor: 'Oracle', tables: table([row(1, 'CLAIMS', '2026-11-12T14:05:00Z'), row(2, 'CLAIMS', '2026-11-12T16:40:00Z'), row(3, 'BILLING', '2026-11-09T22:10:00Z')]) } },
      properties: { 'secure::oracle.user': 'integration', 'secure::oracle.password': 'test-password', 'secure::smtp.user': 'digest', 'secure::smtp.password': 'test-password' },
    },
    cases: [
      { label: 'The mail server is down', patch: { systems: { email: { fault: 'CONNECTIVITY' } } } },
      { label: 'The database is down', patch: down },
      { label: 'The rows cannot be marked as reported', patch: { systems: { db: { failWhen: [{ match: 'UPDATE INTEGRATION_EXCEPTIONS', fault: 'QUERY_EXECUTION', description: 'ORA-00054: resource busy' }] } } } },
      { label: 'There are no new exceptions', patch: { systems: { db: { tables: table([]) } } } },
    ],
    requests: [req('Run the nightly digest', night), req('Run the stale check', tick('stale-exception-check'))],
    runs: [
      test('The digest runs', night, { logHas: 'Step in log-step' }),
      test('The stale check warns', tick('stale-exception-check'), { logHas: 'still unreported after 2 days' }),
      test('The mail server is down', night, { logHas: 'rows stay unreported', handled: 'EMAIL:CONNECTIVITY' }, 'The mail server is down'),
      test('Oracle is down', night, { logHas: 'digest skipped tonight', handled: 'DB:CONNECTIVITY' }, 'The database is down'),
      test('Sent but not marked', night, { logHas: 'may repeat tomorrow', handled: 'DB:QUERY_EXECUTION' }, 'The rows cannot be marked as reported'),
      test('Nothing new, nothing sent', night, { logHas: 'digest not sent' }, 'There are no new exceptions'),
    ],
  })
}

// 259 till file
{
  const PATH = '/tills/in/TILL_TXN_20261113.csv'
  const HEAD = 'txn_id,store,till,sku,qty,amount\n'
  const file = { file: { path: PATH } }
  const csv = `${HEAD}T-9001,S014,2,BM-1001,1,4.50\nT-9002,S014,2,BM-1002,3,7.20\n`
  const staging = (rows) => ({ till_txn_staging: { key: 'txn_id', rows } })
  run('259', {
    scenario: {
      systems: { db: { tables: staging([{ txn_id: 'T-0001', store: 'S014', till: '1', sku: 'BM-1001', qty: 1, amount: 4.5, loaded_at: '2026-10-01T04:00:00' }]) }, files: { [PATH]: csv } },
      properties: { 'secure::sftp.user': 'tills', 'secure::sftp.password': 'test-password', 'secure::mssql.user': 'planning', 'secure::mssql.password': 'test-password' },
    },
    cases: [
      { label: 'SQL Server is down', patch: down },
      { label: 'One line has a quantity that is not a number', patch: { systems: { files: { [PATH]: `${csv}T-9003,S014,2,BM-1003,x,1.00\n` } } } },
      { label: 'A transaction is already in the table', patch: { systems: { db: { tables: staging([{ txn_id: 'T-9001' }]) } } } },
    ],
    requests: [req('The till file arrives', file), req('Run the cleanup', tick('till-staging-cleanup'))],
    runs: [
      test('The file is loaded', file, { logHas: 'loaded=2 failed=0' }),
      test('Old rows are deleted', tick('till-staging-cleanup'), { logHas: 'staging rows deleted' }),
      test('SQL Server down fails the records', file, { logHas: 'SQL Server not reachable[\\s\\S]*failed=2[\\s\\S]*error folder', handled: 'DB:CONNECTIVITY' }, 'SQL Server is down'),
      test('A bad line does not stop the file', file, { logHas: 'loaded=2 failed=1[\\s\\S]*error folder' }, 'One line has a quantity that is not a number'),
      test('A duplicate fails the group', file, { logHas: 'failed=2[\\s\\S]*error folder' }, 'A transaction is already in the table'),
    ],
  })
}

// 057 cycle counts
{
  const PATH = '/counts/inbound/STORE_0147_20261113.csv'
  const file = { file: { path: PATH } }
  const batch = (rows) => ({ STORE_COUNT_BATCH: { key: 'FILE_NAME', rows } })
  run('057', {
    scenario: {
      systems: {
        db: { vendor: 'Oracle', tables: { ...batch([]), STORE_COUNT_STG: { rows: [] } } },
        files: { [PATH]: 'SKU,LOCATION,QTY\nSKU-100,AISLE-4,12\nSKU-101,,3\n' },
      },
      properties: { 'secure::sftp.user': 'stores', 'secure::sftp.password': 'test-password', 'secure::oracle.user': 'stock', 'secure::oracle.password': 'test-password' },
    },
    cases: [
      { label: 'A quantity is not a number', patch: { systems: { files: { [PATH]: 'SKU,LOCATION,QTY\nSKU-100,AISLE-4,twelve\n' } } } },
      { label: 'This count was loaded before', patch: { systems: { db: { tables: batch([{ STORE_ID: '0147', COUNT_DATE: '2026-11-13', FILE_NAME: 'STORE_0147_20261113.csv', LINE_COUNT: 2 }]) } } } },
      { label: 'The database is down', patch: down },
      { label: 'The file is empty', patch: { systems: { files: { [PATH]: 'SKU,LOCATION,QTY\n' } } } },
    ],
    requests: [req('A store uploads a count', file), req('Run the error report', tick('count-error-report'))],
    runs: [
      test('The count is loaded', file, { logHas: 'Loaded count STORE_0147_20261113\\.csv \\(2 lines\\)' }),
      test('The error report runs', tick('count-error-report'), { logHas: '0 count files wait' }),
      test('A bad quantity parks the file', file, { logHas: 'not a number', handled: 'MULE:EXPRESSION' }, 'A quantity is not a number'),
      test('A repeated count is rolled back', file, { logHas: 'loaded before', handled: 'DB:QUERY_EXECUTION' }, 'This count was loaded before'),
      test('Oracle is down', file, { logHas: 'Oracle not reachable', handled: 'DB:CONNECTIVITY' }, 'The database is down'),
      test('An empty file is parked', file, { logHas: 'has no lines', handled: 'VALIDATION:EMPTY_COLLECTION' }, 'The file is empty'),
    ],
  })
}

// 039 customer migration
{
  const customer = (id, CUSTOMER_NO, COMPANY_NAME, EMAIL) => ({ id, customer_no: CUSTOMER_NO, company_name: COMPANY_NAME, email: EMAIL, migration_wave: 'W1', migrated: 'N' })
  const customers = (rows) => ({ legacy_customer: { key: 'id', rows } })
  const address = (customer_id) => ({ customer_id, street: '4 Mill Lane', city: 'Leeds', postcode: 'LS1 4AB', country: 'gb' })
  const first = customer(1, 'CN-1001', 'Ashby Joinery', 'accounts@ashby.example')
  const start = (wave) => post('/admin/migrations/customers', undefined, { wave })
  const state = get('/admin/migrations/customers/status', { wave: 'W1' })
  run('039', {
    scenario: {
      systems: { db: { vendor: 'Oracle', tables: { ...customers([first, customer(2, 'CN-1002', 'Birch Dental', 'office@birch.example')]), legacy_address: { rows: [address(1), address(2)] }, migration_log: { rows: [] }, migration_errors: { rows: [] } } } },
      properties: { 'secure::oracle.user': 'legacy', 'secure::oracle.password': 'test-password', 'secure::sf.user': 'migration@example.com', 'secure::sf.password': 'test-password', 'secure::sf.token': 'test-token', 'secure::smtp.user': 'migration', 'secure::smtp.password': 'test-password' },
    },
    cases: [
      { label: 'One customer has a broken email', patch: { systems: { db: { tables: customers([first, customer(2, 'CN-1002', 'Birch Dental', 'not-an-email')]) } } } },
      { label: 'Salesforce is down', patch: { systems: { calls: { 'sf-upsert': { fault: { type: 'SALESFORCE:CONNECTIVITY', description: 'Salesforce does not answer' } } } } } },
      { label: 'The legacy database is down', patch: down },
    ],
    requests: [req('Start wave W1', start('W1')), req('An unknown wave', start('W9')), req('Status of wave W1', state)],
    runs: [
      test('A wave starts', start('W1'), { status: 200, bodyHas: 'STARTED' }),
      test('An unknown wave', start('W9'), { status: 400, bodyHas: 'Unknown wave W9' }),
      test('The status of a wave', state, { status: 200, bodyHas: 'migrated' }),
      test('A bad record fails alone', start('W1'), { status: 200, logHas: 'CN-1002 failed' }, 'One customer has a broken email'),
      test('Salesforce down fails the block', start('W1'), { status: 200, logHas: 'Salesforce not reachable', handled: 'SALESFORCE:CONNECTIVITY' }, 'Salesforce is down'),
      test('No wave without the legacy database', start('W1'), { status: 503, bodyHas: 'not reachable', handled: 'DB:CONNECTIVITY' }, 'The legacy database is down'),
    ],
  })
}

// 016 invoice mailbox through Graph
{
  const INBOX = '/users/invoices@company.example/mailFolders/inbox/messages'
  const ID = 'msg-1001@northfield.example'
  const xml = '<Invoice><ID>INV-7701</ID><AccountingSupplierParty><Party><PartyName><Name>Northfield Foods</Name></PartyName></Party></AccountingSupplierParty><LegalMonetaryTotal><PayableAmount>420.50</PayableAmount></LegalMonetaryTotal></Invoice>'
  const mail = {
    value: [
      {
        internetMessageId: ID,
        from: { emailAddress: { address: 'billing@northfield.example' } },
        attachments: [
          { name: 'invoice.xml', contentType: 'application/xml', contentBytes: btoa(xml) },
          { name: 'invoice.pdf', contentType: 'application/pdf', contentBytes: 'JVBERi0x' },
          { name: 'logo.png', contentType: 'image/png', isInline: true, contentBytes: 'iVBORw0K' },
          { name: 'notes.docx', contentType: 'application/msword', contentBytes: 'UEsDBBQ' },
        ],
      },
    ],
  }
  const poll = tick('invoice-mailbox-poller')
  const callback = post('/ocr/callback', { documentKey: 'invoices/msg-1001/invoice.pdf', fields: { invoiceNumber: 'INV-7702', supplierName: 'Northfield Foods', total: '99.00' } })
  run('016', {
    scenario: {
      systems: {
        http: [
          { method: 'GET', path: INBOX, ...status(200, mail) },
          { method: 'POST', path: '/ap/invoices', ...status(201, { status: 'RECEIVED' }) },
          { method: 'PUT', path: '/invoice-bucket/invoices/{message}/{name}', ...status(200) },
          { method: 'POST', path: '/ocr/jobs', ...status(202) },
          { method: 'POST', path: '/users/invoices@company.example/messages/{id}/move', ...status(201) },
        ],
      },
      properties: { 'secure::mq.clientId': 'test-client', 'secure::mq.clientSecret': 'test-secret', 'secure::smtp.user': 'invoices', 'secure::smtp.password': 'test-password' },
    },
    cases: [
      { label: 'The AP system refuses the connection', patch: endpoint('POST', '/ap/invoices', refused) },
      { label: 'The mailbox is slow', patch: endpoint('GET', INBOX, { latencyMs: 45000, ...status(200, mail) }) },
      { label: 'This email was already handled', patch: { systems: { objectStore: { 'processed-invoice-emails': { [ID]: true } } } } },
    ],
    requests: [req('Poll the mailbox', poll), req('The OCR service calls back', callback)],
    runs: [
      test('A poll handles the email', poll, { logHas: 'Unsupported attachments refused: notes\\.docx' }),
      test('The OCR result reaches the AP system', callback, { status: 200, bodyHas: 'RECEIVED' }),
      test('The AP system is down', poll, { logHas: 'Invoice work failed[\\s\\S]*Unsupported attachments refused', handled: 'HTTP:CONNECTIVITY' }, 'The AP system refuses the connection'),
      test('The mailbox times out', poll, { logHas: 'Mailbox not reachable', handled: 'HTTP:TIMEOUT' }, 'The mailbox is slow'),
      test('An email is handled once', poll, { logHas: 'Already processed', handled: 'MULE:DUPLICATE_MESSAGE' }, 'This email was already handled'),
    ],
  })
}

// 079 IMAP mailbox into Blob Storage
{
  const BLOB = '/supplier-invoices/mailbox/{message}/{name}'
  const mail = (attachments) => ({ source: 'email-listener', payload: { body: 'Please find our invoice attached.', attachments }, attributes: { id: '42', subject: 'Invoice 7701', headers: { 'Message-ID': '<msg-42@northfield.example>' } } })
  const pdf = mail({ 'INV-7701.PDF': 'JVBERi0x', 'logo.png': 'iVBORw0K' })
  const none = mail({ 'logo.png': 'iVBORw0K' })
  const audit = tick('failed-mail-audit')
  run('079', {
    scenario: {
      systems: { http: [{ method: 'PUT', path: BLOB, ...status(201) }], calls: { 'email-list-imap': { payload: [{ attributes: { id: '17', subject: 'Invoice 12' } }] } } },
      properties: { 'secure::imap.user': 'ap-invoices@company.example', 'secure::imap.password': 'test-password', 'secure::azure.sas': 'sv=test&sig=test' },
    },
    cases: [
      { label: 'Blob storage refuses the connection', patch: endpoint('PUT', BLOB, refused) },
      { label: 'The SAS token has expired', patch: endpoint('PUT', BLOB, status(403)) },
      { label: 'The mailbox is unreachable', patch: { systems: { calls: { 'email-list-imap': { fault: { type: 'EMAIL:CONNECTIVITY', description: 'The IMAP server does not answer' } } } } } },
    ],
    requests: [req('An email with a PDF', pdf), req('An email without a PDF', none), req('Run the Failed folder audit', audit)],
    runs: [
      test('The PDF is stored', pdf, { logHas: 'Stored 1 attachment' }),
      test('No PDF goes to review', none, { logHas: 'No PDF attachment' }),
      test('The upload fails', pdf, { logHas: 'Upload failed for email 42', handled: 'HTTP:CONNECTIVITY' }, 'Blob storage refuses the connection'),
      test('Another upload error', pdf, { logHas: 'Email 42 failed', handled: 'HTTP:FORBIDDEN' }, 'The SAS token has expired'),
      test('The audit cannot reach the mailbox', audit, { logHas: 'Mailbox not reachable', handled: 'EMAIL:CONNECTIVITY' }, 'The mailbox is unreachable'),
    ],
  })
}

// 148 loyalty points with retry and dead letter topics. The consumer configurations are in global.xml, so an order starts the
// first Kafka listener; the retry flow is run directly with a retry message.
{
  const POINTS = '/loyalty/v1/points'
  const order = { source: 'kafka-listener', payload: { orderId: 'SO-5001', customerId: 'C-88', total: 79.99 } }
  const retry = (attempts) => ({ source: 'retry-points', flowRef: { name: 'retry-points', payload: { event: { orderId: 'SO-5001', customerId: 'C-88', total: 79.99 }, attempts } } })
  run('148', {
    scenario: { systems: { http: [{ method: 'POST', path: POINTS, ...status(201, { awarded: 79 }) }] } },
    cases: [
      { label: 'The loyalty API answers 503', patch: endpoint('POST', POINTS, status(503)) },
      { label: 'The loyalty API is slow', patch: endpoint('POST', POINTS, { latencyMs: 8000, ...status(201) }) },
      { label: 'The loyalty API does not know the customer', patch: endpoint('POST', POINTS, status(400, { message: 'Unknown customer' })) },
    ],
    requests: [req('A completed order', order), req('A first retry', retry(1)), req('The last retry', retry(3))],
    runs: [
      test('Points are awarded', order, { logHas: 'Step in log-step' }),
      test('A 503 goes to the retry topic', order, { handled: 'HTTP:SERVICE_UNAVAILABLE' }, 'The loyalty API answers 503'),
      test('The third retry fails and is given up', retry(3), { logHas: 'dead letter topic after 3 retries', handled: 'HTTP:SERVICE_UNAVAILABLE' }, 'The loyalty API answers 503'),
      test('A slow answer goes to the retry topic', order, { handled: 'HTTP:TIMEOUT' }, 'The loyalty API is slow'),
      test('An unknown customer is dead lettered at once', order, { logHas: 'dead letter topic after 0 retries', handled: 'HTTP:BAD_REQUEST' }, 'The loyalty API does not know the customer'),
    ],
  })
}

// 170 supplier items
{
  const BLOB = '/pdh-inbound/{name}'
  const item = (n, gtin) => ({ supplierItemId: `SI-${n}`, gtin, supplierId: 'SUP-12', costPrice: 2.4 })
  const work = { message: { kind: 'jms', destination: '${jms.queue}', payload: { messageId: 'PDH-3001', blobName: 'supplieritem-3001.json' } } }
  const report = tick('pdh-reject-report')
  const required = (name) => ({ name, notNull: true })
  run('170', {
    scenario: {
      systems: {
        http: [{ method: 'GET', path: BLOB, ...status(200, { items: [item(1, '05012345678900'), item(2, '05012345678917')] }) }],
        db: { tables: { stg_supplier_item: { columns: ['message_id', 'supplier_item_id', required('gtin'), 'supplier_id', 'cost_price'], key: 'supplier_item_id', rows: [] }, pdh_rejects: { columns: ['message_id', 'record_key', 'reason'], rows: [] } } },
      },
      properties: { 'secure::azure.sas': 'sv=test&sig=test', 'secure::oracle.user': 'pdh', 'secure::oracle.password': 'test-password' },
    },
    cases: [
      { label: 'One item has no GTIN', patch: endpoint('GET', BLOB, status(200, { items: [item(1, '05012345678900'), item(2, null)] })) },
      { label: 'Blob storage refuses the connection', patch: endpoint('GET', BLOB, refused) },
      { label: 'The database is down', patch: down },
    ],
    requests: [req('A SupplierItem notification', work), req('Run the reject report', report)],
    runs: [
      test('The items are loaded', work, { logHas: 'loaded: total=2 successful=2 failed=0' }),
      test('A bad row is rejected on its own', work, { logHas: 'loading them one by one[\\s\\S]*loaded: total=2', handled: 'DB:QUERY_EXECUTION' }, 'One item has no GTIN'),
      test('A failed download fails the flow', work, { logHas: 'Unhandled error in pdh-load-supplier-items', handled: 'ANY' }, 'Blob storage refuses the connection'),
      test('The report cannot reach Oracle', report, { logHas: 'Oracle not reachable', handled: 'DB:CONNECTIVITY' }, 'The database is down'),
    ],
  })
}
