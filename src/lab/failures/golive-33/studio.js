// The Studio projects of go-live part 16: one project for each app, with the flows to build, the configuration files and the
// MUnit tests. `fixedFiles` of each task is the model answer.
import { chk, GLOBAL, MAIN, projectOf, taskOf, withProject, wrapMule, YAML } from '../../studio-kit-lifecycle.js'
import { EXPORT, EXPORT_PKG, HR, HR_PKG, LOAD, LOAD_PKG } from './pkgs.js'

export const SUITE = (name) => `src/test/munit/${name}-test-suite.xml`
const EMPTY_SUITE = wrapMule('<!-- the MUnit tests of this app go here -->')
const SECRET = (key) => `\\$\\{secure::${key.replace(/\./g, '\\.')}\\}`
const PROP = (key) => `\\$\\{${key.replace(/\./g, '\\.')}\\}`
const dw = (script, output = 'application/java') => `<ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output ${output}
---
${script}]]></ee:set-payload>
    </ee:message>
  </ee:transform>`
const HOW = 'The project is nearly empty: the flows only have a Logger. Build it, then use Project, Team, Commit and Push: the pipeline builds the file that you deploy in Runtime Manager.'

// ---------- 1. hr-identity-sync ----------

const HR_START = wrapMule(`<flow name="identity-sync-flow">
  <logger level="INFO" message="Starting identity-sync-flow"/>
</flow>`)

const HR_GLOBAL = wrapMule(`<configuration-properties file="config.yaml"/>

<http:request-config name="Workday_HTTP">
  <http:request-connection protocol="HTTPS" host="\${workday.host}">
    <http:authentication>
      <http:basic-authentication username="\${workday.username}" password="\${secure::workday.password}"/>
    </http:authentication>
  </http:request-connection>
</http:request-config>

<os:object-store name="Watermark_Store" persistent="true"/>

<kafka:producer-config name="Kafka_Producer">
  <kafka:producer-sasl-scram-connection bootstrapServers="\${kafka.cluster}" username="\${kafka.user}" password="\${secure::kafka.password}"/>
</kafka:producer-config>`)

const HR_MAIN = wrapMule(`<sub-flow name="map-job-to-role">
  ${dw(`do {
  var roles = { JP_SALES_ASSOCIATE: "Store associate", JP_CASHIER: "Store associate", JP_STORE_MANAGER: "Store associate", JP_PICKER: "Warehouse operator", JP_WAREHOUSE_LEAD: "Warehouse operator", JP_BUYER: "Merchandiser", JP_DRIVER: "Driver" }
  ---
  payload ++ { role: roles[payload.jobProfile] }
}`)}
</sub-flow>

<sub-flow name="apply-worker-change">
  <flow-ref name="map-job-to-role"/>
  <choice>
    <when expression="#[payload.role != null]">
      <kafka:publish config-ref="Kafka_Producer" topic="brightmart.security.v1">
        <kafka:key>#[payload.employeeId]</kafka:key>
        <kafka:message>#[write(payload, "application/json")]</kafka:message>
      </kafka:publish>
    </when>
    <otherwise>
      <logger level="INFO" message="#['No Brightmart role for the job profile of ' ++ payload.employeeId]"/>
    </otherwise>
  </choice>
</sub-flow>

<flow name="identity-sync-flow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="\${sync.minutes}" timeUnit="MINUTES"/>
    </scheduling-strategy>
  </scheduler>
  <logger level="INFO" message="Starting identity-sync-flow"/>
  <os:retrieve key="watermark" objectStore="Watermark_Store" target="watermark">
    <os:default-value>#["2026-11-01T00:00:00"]</os:default-value>
  </os:retrieve>
  <http:request method="GET" config-ref="Workday_HTTP" path="/ccx/service/customreport2/\${workday.tenant}/\${raas.owner}/\${raas.report}">
    <http:query-params>#[{ format: "json", Entry_From: vars.watermark }]</http:query-params>
  </http:request>
  <foreach collection="#[payload.Report_Entry]">
    <flow-ref name="apply-worker-change"/>
  </foreach>
  <os:store key="watermark" objectStore="Watermark_Store">
    <os:value>#[now()]</os:value>
  </os:store>
  <logger level="INFO" message="identity-sync-flow finished"/>
  <error-handler>
    <on-error-propagate type="HTTP:UNAUTHORIZED">
      <logger level="ERROR" message="#['Workday refused the integration user: ' ++ error.description]"/>
    </on-error-propagate>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['The staff sync failed, the next run reads the same events again: ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>`)

const HR_SUITE = wrapMule(`<munit:test name="a-sales-associate-gets-a-role-and-an-event" description="A job with a role is published">
  <munit:behavior>
    <munit-tools:mock-when processor="kafka:publish"/>
  </munit:behavior>
  <munit:execution>
    <munit:set-event>
      <munit:payload value="#[{ employeeId: '21999', jobProfile: 'JP_SALES_ASSOCIATE' }]"/>
    </munit:set-event>
    <flow-ref name="apply-worker-change"/>
  </munit:execution>
  <munit:validation>
    <munit-tools:assert-that expression="#[payload.role]" is="#[MunitTools::equalTo('Store associate')]"/>
    <munit-tools:verify-call processor="kafka:publish" times="1"/>
  </munit:validation>
</munit:test>

<munit:test name="a-job-without-a-role-gets-nothing" description="No role, no event">
  <munit:behavior>
    <munit-tools:mock-when processor="kafka:publish"/>
  </munit:behavior>
  <munit:execution>
    <munit:set-event>
      <munit:payload value="#[{ employeeId: '21998', jobProfile: 'JP_HR_ANALYST' }]"/>
    </munit:set-event>
    <flow-ref name="apply-worker-change"/>
  </munit:execution>
  <munit:validation>
    <munit-tools:verify-call processor="kafka:publish" times="0"/>
  </munit:validation>
</munit:test>`)

const HR_BRIEF = `${HR} gives staff the right access from Workday. It runs every 5 minutes. ${HOW}

Properties (the values go into Runtime Manager when you deploy): workday.host, workday.tenant, workday.username, workday.password (protected, written \${secure::workday.password}), raas.owner, raas.report, kafka.cluster, kafka.user, kafka.password (protected).

1. config.yaml (src/main/resources): sync.minutes: "5".
2. global.xml: configuration-properties file config.yaml; an HTTP Request configuration Workday_HTTP (HTTPS, host \${workday.host}, basic authentication with the user and the protected password); an Object Store Watermark_Store (persistent); a Kafka producer configuration Kafka_Producer with a SASL/SCRAM connection: bootstrapServers \${kafka.cluster}, username \${kafka.user}, password \${secure::kafka.password}.
3. Sub-flow map-job-to-role: a Transform Message that adds role to the payload from payload.jobProfile, for example JP_SALES_ASSOCIATE gives "Store associate". A job that is not in the list gives no role.
4. Sub-flow apply-worker-change: Flow Reference to map-job-to-role, then a Choice: when payload.role != null, Kafka Publish to the topic brightmart.security.v1 with the employee ID as key; otherwise a Logger.
5. Flow identity-sync-flow: Scheduler every \${sync.minutes} minutes, Object Store Retrieve of the watermark, HTTP Request that reads the report /ccx/service/customreport2/\${workday.tenant}/\${raas.owner}/\${raas.report}, For Each over payload.Report_Entry with a Flow Reference to apply-worker-change, Object Store Store of the new watermark, and an error handler that logs.
6. MUnit (src/test/munit/${HR}-test-suite.xml): two tests of apply-worker-change with kafka:publish mocked. One with a job that has a role (assert the role, verify the publish 1 time), one with a job that has none (verify 0 times).`

const HR_CHECKS = [
  chk('Configuration', 'config.yaml has sync.minutes', { in: 'config.yaml', has: 'sync' }),
  chk('Configuration', 'global.xml loads config.yaml and Workday_HTTP uses the host property and the protected password', { in: 'global.xml', has: `<configuration-properties[^>]*file="config\\.yaml".*<http:request-config name="Workday_HTTP".*host="${PROP('workday.host')}".*password="${SECRET('workday.password')}"` }),
  chk('Configuration', 'A persistent Object Store Watermark_Store and a Kafka producer Kafka_Producer', { in: 'global.xml', has: `<os:object-store(?=[^>]*name="Watermark_Store")(?=[^>]*persistent="true").*<kafka:producer-config name="Kafka_Producer".*password="${SECRET('kafka.password')}"` }),
  chk('Role mapping', 'map-job-to-role adds a role from the job profile', { flow: 'map-job-to-role', has: 'jobProfile' }),
  chk('Role mapping', 'apply-worker-change publishes to brightmart.security.v1 only when there is a role (Choice)', { flow: 'apply-worker-change', has: '<flow-ref name="map-job-to-role".*<choice>.*payload\\.role != null.*<kafka:publish[^>]*topic="brightmart\\.security\\.v1".*<otherwise>' }),
  chk('The scheduled flow', 'A Scheduler, the watermark read and written, the worker events read and each applied', { flow: 'identity-sync-flow', has: '<scheduler>.*<os:retrieve.*<http:request[^>]*config-ref="Workday_HTTP".*<foreach.*<flow-ref name="apply-worker-change".*<os:store' }),
  chk('The scheduled flow', 'An error handler logs a failed run', { flow: 'identity-sync-flow', has: '<error-handler>.*<on-error-propagate.*<logger level="ERROR"' }),
  chk('MUnit', 'A test mocks kafka:publish, runs apply-worker-change and asserts the role', { in: 'src/test/munit', has: '<munit:test.*mock-when processor="kafka:publish".*<flow-ref name="apply-worker-change".*assert-that.*payload\\.role' }),
  chk('MUnit', 'One test verifies the publish 1 time and one 0 times', { in: 'src/test/munit', has: '<munit-tools:verify-call(?=[^>]*processor="kafka:publish")(?=[^>]*times="1")' }),
  chk('MUnit', 'The second test verifies that nothing is published (times 0)', { in: 'src/test/munit', has: '<munit-tools:verify-call(?=[^>]*processor="kafka:publish")(?=[^>]*times="0")' }),
]

// ---------- 2. orders-nightly-load ----------

const LOAD_START = wrapMule(`<flow name="nightly-load-flow">
  <logger level="INFO" message="Starting nightly-load-flow"/>
</flow>`)

const LOAD_GLOBAL = wrapMule(`<configuration-properties file="config.yaml"/>

<ftp:config name="Till_FTP">
  <ftp:connection host="\${ftp.host}" username="\${ftp.user}" password="\${secure::till.ftp.password}" workingDir="/export/till"/>
</ftp:config>

<db:config name="Sales_DB">
  <db:mssql-connection host="\${db.host}" port="1433" user="\${db.user}" password="\${secure::etl.db.password}" databaseName="BrightmartOrders"/>
</db:config>

<snowflake:config name="Snowflake_Config">
  <snowflake:key-pair-connection accountName="\${snowflake.account}" user="\${snowflake.user}" privateKey="\${secure::snowflake.privateKey}" warehouse="\${snowflake.warehouse}" role="\${snowflake.role}" database="\${snowflake.database}"/>
</snowflake:config>`)

const LOAD_MAIN = wrapMule(`<sub-flow name="parse-till-line">
  ${dw(`do {
  var f = (payload splitBy "|") map trim($)
  ---
  { storeId: f[0], salesDate: f[1], tickets: f[2] as Number, revenue: f[3] as Number }
}`)}
</sub-flow>

<flow name="nightly-load-flow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="\${load.cron}" timeZone="UTC"/>
    </scheduling-strategy>
  </scheduler>
  <logger level="INFO" message="Starting nightly-load-flow"/>
  <ftp:list config-ref="Till_FTP" directoryPath="/export/till"/>
  <foreach>
    <try>
      <set-variable variableName="file" value="#[payload.attributes.path]"/>
      <set-payload value="#[payload.payload]"/>
      <flow-ref name="parse-till-line"/>
      <set-variable variableName="row" value="#[payload]"/>
      <db:select config-ref="Sales_DB">
        <db:sql>SELECT store_id FROM dbo.pos_daily_sales WHERE store_id = :store AND sales_date = :day</db:sql>
        <db:input-parameters>#[{ store: vars.row.storeId, day: vars.row.salesDate }]</db:input-parameters>
      </db:select>
      <choice>
        <when expression="#[isEmpty(payload)]">
          <db:insert config-ref="Sales_DB">
            <db:sql>INSERT INTO dbo.pos_daily_sales (store_id, sales_date, tickets, revenue) VALUES (:store, :day, :tickets, :revenue)</db:sql>
            <db:input-parameters>#[{ store: vars.row.storeId, day: vars.row.salesDate, tickets: vars.row.tickets, revenue: vars.row.revenue }]</db:input-parameters>
          </db:insert>
          <snowflake:insert config-ref="Snowflake_Config">
            <snowflake:sql>INSERT INTO RAW.ORDERS (ORDER_DATE, CUSTOMER_ID, STORE, AMOUNT) VALUES (:day, 'TILL', :store, :revenue)</snowflake:sql>
            <snowflake:input-parameters>#[{ day: vars.row.salesDate, store: vars.row.storeId, revenue: vars.row.revenue }]</snowflake:input-parameters>
          </snowflake:insert>
        </when>
        <otherwise>
          <logger level="INFO" message="#['Already loaded: ' ++ vars.file]"/>
        </otherwise>
      </choice>
      <ftp:move config-ref="Till_FTP" sourcePath="#[vars.file]" targetPath="/export/till/done"/>
      <error-handler>
        <on-error-continue type="MULE:EXPRESSION">
          <logger level="WARN" message="#['Till file cannot be read, moved to error: ' ++ vars.file]"/>
          <ftp:move config-ref="Till_FTP" sourcePath="#[vars.file]" targetPath="/export/till/error"/>
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>
  <logger level="INFO" message="nightly-load-flow finished"/>
  <error-handler>
    <on-error-propagate type="DB:CONNECTIVITY, FTP:CONNECTIVITY">
      <logger level="ERROR" message="#['The nightly load stopped, the files stay for the next run: ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>`)

const LOAD_SUITE = wrapMule(`<munit:test name="a-till-line-is-read" description="Store, date, receipts and takings">
  <munit:execution>
    <munit:set-event>
      <munit:payload value="#['S-12|2026-11-25|340|6120.50']"/>
    </munit:set-event>
    <flow-ref name="parse-till-line"/>
  </munit:execution>
  <munit:validation>
    <munit-tools:assert-that expression="#[payload.storeId]" is="#[MunitTools::equalTo('S-12')]"/>
    <munit-tools:assert-that expression="#[payload.revenue]" is="#[MunitTools::equalTo(6120.5)]"/>
  </munit:validation>
</munit:test>

<munit:test name="a-broken-line-fails" description="Text where a number belongs is an error" expectedErrorType="MULE:EXPRESSION">
  <munit:execution>
    <munit:set-event>
      <munit:payload value="#['S-15|2026-11-25|no sales file|0']"/>
    </munit:set-event>
    <flow-ref name="parse-till-line"/>
  </munit:execution>
</munit:test>`)

const LOAD_BRIEF = `${LOAD} books the daily sales of the stores every night at 02:00. ${HOW}

Properties: ftp.host, ftp.user, db.host, db.user, snowflake.account, snowflake.user, snowflake.role, snowflake.warehouse, snowflake.database; protected: till.ftp.password, etl.db.password, snowflake.privateKey.

A till file in /export/till holds one line: store|date|receipts|takings, for example S-12|2026-11-25|340|6120.50.

1. config.yaml: load.cron: "0 0 2 * * ?".
2. global.xml: configuration-properties; FTP configuration Till_FTP; Database configuration Sales_DB (SQL Server, port 1433, database BrightmartOrders); Snowflake configuration Snowflake_Config with key pair connection. Every password and the key are \${secure::...} properties.
3. Sub-flow parse-till-line: a Transform Message that splits the line by | and gives storeId, salesDate, tickets (Number) and revenue (Number).
4. Flow nightly-load-flow: Scheduler with the cron expression \${load.cron} in UTC, FTP List of /export/till, For Each with a Try scope: remember the file path, parse the line, Database Select from dbo.pos_daily_sales for store and day, and only when it is empty Insert into SQL Server and into Snowflake RAW.ORDERS (so a second run adds nothing), then FTP Move to /export/till/done.
5. Error handling: in the Try scope On Error Continue for MULE:EXPRESSION that logs and moves the file to /export/till/error. On the flow On Error Propagate for DB:CONNECTIVITY and FTP:CONNECTIVITY that logs: then the files stay for the next run.
6. MUnit (src/test/munit/${LOAD}-test-suite.xml): one test of parse-till-line with a good line, one with a broken line that expects the error MULE:EXPRESSION.`

const LOAD_CHECKS = [
  chk('Configuration', 'config.yaml has load.cron for 02:00', { in: 'config.yaml', has: '0 0 2 \\* \\* \\?' }),
  chk('Configuration', 'Till_FTP uses the host and user properties and the protected till.ftp.password', { in: 'global.xml', has: `<ftp:config name="Till_FTP".*host="${PROP('ftp.host')}".*password="${SECRET('till.ftp.password')}"` }),
  chk('Configuration', 'Sales_DB is SQL Server with the protected etl.db.password', { in: 'global.xml', has: `<db:config name="Sales_DB".*<db:mssql-connection(?=[^>]*host="${PROP('db.host')}")(?=[^>]*password="${SECRET('etl.db.password')}")` }),
  chk('Configuration', 'Snowflake_Config uses a key pair from the protected snowflake.privateKey', { in: 'global.xml', has: `<snowflake:config name="Snowflake_Config".*privateKey="${SECRET('snowflake.privateKey')}"` }),
  chk('Reading a line', 'parse-till-line splits the line by | into storeId, salesDate, tickets and revenue', { flow: 'parse-till-line', has: 'splitBy.*storeId.*salesDate.*tickets.*revenue' }),
  chk('The nightly flow', 'A Scheduler with the cron property, an FTP List and a For Each with a Try scope', { flow: 'nightly-load-flow', has: `<cron[^>]*expression="${PROP('load.cron')}".*<ftp:list.*<foreach.*<try>.*<flow-ref name="parse-till-line"` }),
  chk('The nightly flow', 'A Select first, then the inserts into SQL Server and Snowflake only for a new store and day', { flow: 'nightly-load-flow', has: '<db:select.*<choice>.*isEmpty\\(payload\\).*<db:insert.*<snowflake:' }),
  chk('The nightly flow', 'A loaded file is moved to /export/till/done', { flow: 'nightly-load-flow', has: '<ftp:move[^>]*targetPath="/export/till/done"' }),
  chk('Errors', 'A line that cannot be read (MULE:EXPRESSION) goes to /export/till/error and the others go on', { flow: 'nightly-load-flow', has: '<on-error-continue[^>]*type="MULE:EXPRESSION".*<ftp:move[^>]*targetPath="/export/till/error"' }),
  chk('Errors', 'A database or FTP that does not answer is logged and fails the run', { flow: 'nightly-load-flow', has: '<on-error-propagate[^>]*type="[^"]*DB:CONNECTIVITY[^"]*".*<logger level="ERROR"' }),
  chk('MUnit', 'A test of parse-till-line asserts the store and the takings', { in: 'src/test/munit', has: '<flow-ref name="parse-till-line".*assert-that.*storeId.*assert-that.*revenue' }),
  chk('MUnit', 'A test with a broken line expects the error MULE:EXPRESSION', { in: 'src/test/munit', has: '<munit:test[^>]*expectedErrorType="MULE:EXPRESSION"' }),
]

// ---------- 3. customer-export ----------

const EXPORT_START = wrapMule(`<flow name="customer-export-flow">
  <logger level="INFO" message="Starting customer-export-flow"/>
</flow>`)

const EXPORT_GLOBAL = wrapMule(`<configuration-properties file="config.yaml"/>

<db:config name="Reports_DB">
  <db:mssql-connection host="\${db.host}" port="1433" user="\${reports.db.user}" password="\${secure::reports.db.password}" databaseName="BrightmartOrders"/>
</db:config>

<http:request-config name="Blob_HTTP">
  <http:request-connection protocol="HTTPS" host="\${blob.account}.blob.core.windows.net"/>
</http:request-config>`)

const EXPORT_MAIN = wrapMule(`<sub-flow name="customers-to-csv">
  ${dw(`payload map { customer_id: $.customer_id, name: $.name, country: $.country }`, 'application/csv')}
</sub-flow>

<flow name="customer-export-flow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="\${export.cron}" timeZone="UTC"/>
    </scheduling-strategy>
  </scheduler>
  <logger level="INFO" message="Starting customer-export-flow"/>
  <db:select config-ref="Reports_DB">
    <db:sql>SELECT customer_id, name, country FROM dbo.customers</db:sql>
  </db:select>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <logger level="WARN" message="No customer was read, so no file is written"/>
    </when>
    <otherwise>
      <flow-ref name="customers-to-csv"/>
      <http:request method="PUT" config-ref="Blob_HTTP" path="/\${blob.container}/marketing/customers.csv">
        <http:headers>#[{ "x-ms-blob-type": "BlockBlob" }]</http:headers>
        <http:query-params>#[{ sas: p("secure::blob.sas.token") }]</http:query-params>
      </http:request>
      <logger level="INFO" message="Customer file uploaded"/>
    </otherwise>
  </choice>
  <error-handler>
    <on-error-propagate type="DB:CONNECTIVITY, HTTP:FORBIDDEN">
      <logger level="ERROR" message="#['The customer export failed: ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>`)

const CUSTOMERS = "#[[{ customer_id: 'C-100', name: 'Brightmart', country: 'NL' }, { customer_id: 'C-101', name: 'Bluefin Traders', country: 'DE' }]]"
const exportTest = (name, description, rows, times) => `<munit:test name="${name}" description="${description}">
  <munit:behavior>
    <munit-tools:mock-when processor="db:select">
      <munit-tools:then-return>
        <munit-tools:payload value="${rows}"/>
      </munit-tools:then-return>
    </munit-tools:mock-when>
    <munit-tools:mock-when processor="http:request"/>
  </munit:behavior>
  <munit:execution>
    <flow-ref name="customer-export-flow"/>
  </munit:execution>
  <munit:validation>
    <munit-tools:verify-call processor="http:request" times="${times}"/>
  </munit:validation>
</munit:test>`
const EXPORT_SUITE = wrapMule(`${exportTest('customers-are-uploaded', 'Two customers give one upload', CUSTOMERS, 1)}

${exportTest('no-customers-no-file', 'An empty result writes no file', '#[[]]', 0)}`)

const EXPORT_BRIEF = `${EXPORT} writes the customer list for the marketing agency every night at 03:00. ${HOW}

Properties: db.host, reports.db.user, blob.account, blob.container; protected: reports.db.password, blob.sas.token. The login mule_reports can only read.

1. config.yaml: export.cron: "0 0 3 * * ?".
2. global.xml: configuration-properties; Database configuration Reports_DB (SQL Server, port 1433, database BrightmartOrders, the protected password); HTTP Request configuration Blob_HTTP with the host \${blob.account}.blob.core.windows.net over HTTPS.
3. Sub-flow customers-to-csv: a Transform Message with output application/csv that keeps customer_id, name and country (nothing else: the agency gets no more than it needs).
4. Flow customer-export-flow: Scheduler with \${export.cron} in UTC, Database Select from dbo.customers, a Choice: when the payload is empty log a warning and write nothing; otherwise Flow Reference to customers-to-csv and an HTTP Request PUT to /\${blob.container}/marketing/customers.csv with the header x-ms-blob-type BlockBlob and the SAS token as query parameter.
5. An error handler: On Error Propagate for DB:CONNECTIVITY and HTTP:FORBIDDEN that logs.
6. MUnit (src/test/munit/${EXPORT}-test-suite.xml): mock db:select and http:request. With two customers verify one upload, with an empty list verify 0 uploads.`

const EXPORT_CHECKS = [
  chk('Configuration', 'config.yaml has export.cron for 03:00', { in: 'config.yaml', has: '0 0 3 \\* \\* \\?' }),
  chk('Configuration', 'Reports_DB reads with the user property and the protected reports.db.password', { in: 'global.xml', has: `<db:config name="Reports_DB".*<db:mssql-connection(?=[^>]*user="${PROP('reports.db.user')}")(?=[^>]*password="${SECRET('reports.db.password')}")` }),
  chk('Configuration', 'Blob_HTTP calls the storage account over HTTPS', { in: 'global.xml', has: `<http:request-config name="Blob_HTTP".*host="${PROP('blob.account')}\\.blob\\.core\\.windows\\.net"` }),
  chk('The CSV file', 'customers-to-csv writes CSV with customer_id, name and country', { flow: 'customers-to-csv', has: 'application/csv.*customer_id.*name.*country' }),
  chk('The nightly flow', 'A Scheduler, a Select from dbo.customers and a Choice for an empty result', { flow: 'customer-export-flow', has: `<cron[^>]*expression="${PROP('export.cron')}".*<db:select.*dbo\\.customers.*<choice>.*isEmpty\\(payload\\)` }),
  chk('The nightly flow', 'The CSV is uploaded with PUT as a BlockBlob, with the SAS token from the protected property', { flow: 'customer-export-flow', has: '<flow-ref name="customers-to-csv".*<http:request(?=[^>]*method="PUT")(?=[^>]*config-ref="Blob_HTTP").*BlockBlob.*secure::blob\\.sas\\.token' }),
  chk('Errors', 'A failed run is logged (DB:CONNECTIVITY, HTTP:FORBIDDEN)', { flow: 'customer-export-flow', has: '<on-error-propagate[^>]*type="[^"]*DB:CONNECTIVITY[^"]*".*<logger level="ERROR"' }),
  chk('MUnit', 'A test mocks db:select with customers and verifies one upload', { in: 'src/test/munit', has: 'mock-when processor="db:select".*<munit-tools:verify-call(?=[^>]*processor="http:request")(?=[^>]*times="1")' }),
  chk('MUnit', 'A test with an empty list verifies no upload', { in: 'src/test/munit', has: '<munit-tools:verify-call(?=[^>]*processor="http:request")(?=[^>]*times="0")' }),
]

// ---------- the projects ----------

const make = (name, pkg, main, global, yaml, checks, brief, fixedMain, suite) => ({
  project: projectOf({ name, pkg, files: { [MAIN(name)]: main, [GLOBAL]: wrapMule(''), [SUITE(name)]: EMPTY_SUITE } }),
  task: taskOf({
    title: `Build ${name} and its MUnit tests`,
    brief,
    checks,
    fixedFiles: { [MAIN(name)]: fixedMain, [GLOBAL]: global, [YAML]: `http:\n  port: "8081"\n${yaml}`, [SUITE(name)]: suite },
    doneText: 'The app is built and tested. Commit and Push it.',
    countText: 'conditions met',
  }),
})

const PROJECTS = () => [
  make(HR, HR_PKG, HR_START, HR_GLOBAL, 'sync:\n  minutes: "5"\n', HR_CHECKS, HR_BRIEF, HR_MAIN, HR_SUITE),
  make(LOAD, LOAD_PKG, LOAD_START, LOAD_GLOBAL, 'load:\n  cron: "0 0 2 * * ?"\n', LOAD_CHECKS, LOAD_BRIEF, LOAD_MAIN, LOAD_SUITE),
  make(EXPORT, EXPORT_PKG, EXPORT_START, EXPORT_GLOBAL, 'export:\n  cron: "0 0 3 * * ?"\n', EXPORT_CHECKS, EXPORT_BRIEF, EXPORT_MAIN, EXPORT_SUITE),
]

// Studio opens the first project whose task is open: the one of the first step is added last, so it comes first
export function withProjects(state) {
  const list = PROJECTS()
  const s = list.reduceRight((x, p) => withProject(x, p.project, p.task), state)
  const names = list.map((p) => p.project.name)
  return { ...s, studio: [...names.map((n) => s.studio.find((p) => p.name === n)), ...s.studio.filter((p) => !names.includes(p.name))] }
}
