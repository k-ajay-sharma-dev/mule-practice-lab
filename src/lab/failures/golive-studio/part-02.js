// Studio for go-live part 02 (databases): see index.js for the shape.
//   1. carrier-events-sys-api: the Oracle connection and the flows, before the console step that deploys the app
//   2. pos-sys-api: the read only SQL Server connection and its flows, after the console step that makes the read only login
//   3. stock-dw-sys-api: the Snowflake connection and the flows, before the console step that deploys the app
// The Oracle and the Snowflake app get their jar from Commit and Push, so the Application File of the deploy form exists after
// the Studio step.
import { GLOBAL, MAIN, YAML, chk, projectOf, solveProject, studioDone, taskOf, withProject, withoutJar, wrapMule } from '../../studio-kit-lifecycle.js'
import { STOCK_STUDIO_STEP } from '../../late-steps.js'
import { yamlAll } from './kit-678.js'
import { STOCK_APP, STOCK_FLOW } from '../snowflake-setup.pkg.js'
import { EVENTS, NAME as ORA_APP, SHIPMENTS } from '../setup-oracle.pkg.js'

// ---------- 1. the Oracle app ----------
const POST_FLOW = 'post-tracking-event'
const HEALTH_FLOW = 'get-health'

const ORA_LISTENER = `<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`

const ORA_MAIN_START = wrapMule(`${ORA_LISTENER}

<flow name="${POST_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/tracking-events" allowedMethods="POST"/>
  <logger level="INFO" message="Tracking event received"/>
</flow>

<flow name="${HEALTH_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/health" allowedMethods="GET"/>
  <logger level="INFO" message="Health check"/>
</flow>`)

const ORA_GLOBAL_FIXED = wrapMule(`<db:config name="Oracle_Config">
  <db:generic-connection url="\${db.url}" driverClassName="oracle.jdbc.OracleDriver" user="\${db.user}" password="\${secure::db.password}">
    <db:pooling-profile maxPoolSize="\${db.pool.max}"/>
  </db:generic-connection>
</db:config>`)

const ORA_MAIN_FIXED = wrapMule(`${ORA_LISTENER}

<flow name="${POST_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/tracking-events" allowedMethods="POST"/>
  <try transactionalAction="ALWAYS_BEGIN">
    <db:insert config-ref="Oracle_Config" queryTimeout="\${db.queryTimeout}" queryTimeoutUnit="SECONDS">
      <db:sql>INSERT INTO ${EVENTS} (EVENT_ID, SHIPMENT_ID, STATUS, EVENT_AT, LOCATION) VALUES (BRIGHTMART.EVENT_SEQ.NEXTVAL, :shipmentId, :status, SYSTIMESTAMP, :location)</db:sql>
      <db:input-parameters>#[payload]</db:input-parameters>
    </db:insert>
    <db:update config-ref="Oracle_Config" queryTimeout="\${db.queryTimeout}" queryTimeoutUnit="SECONDS">
      <db:sql>UPDATE ${SHIPMENTS} SET STATUS = :status WHERE SHIPMENT_ID = :shipmentId</db:sql>
      <db:input-parameters>#[payload]</db:input-parameters>
    </db:update>
  </try>
  <set-variable variableName="httpStatus" value="201"/>
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION">
      <logger level="WARN" message="#['Event refused: ' ++ error.description]"/>
      <set-variable variableName="httpStatus" value="422"/>
      <set-payload value='{ "message": "Unknown shipment" }'/>
    </on-error-continue>
  </error-handler>
</flow>

<flow name="${HEALTH_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/health" allowedMethods="GET"/>
  <db:select config-ref="Oracle_Config" queryTimeout="\${db.queryTimeout}" queryTimeoutUnit="SECONDS">
    <db:sql>SELECT EVENT_ID FROM ${EVENTS} FETCH FIRST 1 ROWS ONLY</db:sql>
  </db:select>
  <set-payload value='{ "status": "UP" }'/>
  <error-handler>
    <on-error-continue type="DB:CONNECTIVITY">
      <logger level="ERROR" message="#['Database unavailable: ' ++ error.description]"/>
      <set-variable variableName="httpStatus" value="503"/>
      <set-payload value='{ "message": "Database unavailable" }'/>
    </on-error-continue>
  </error-handler>
</flow>`)

const ORA_BRIEF = `The carrier events System API ${ORA_APP} writes the tracking events of the carriers into Oracle. POST /tracking-events inserts one row into ${EVENTS} and sets the STATUS of the shipment in ${SHIPMENTS}, and GET /health reads one row, so the health check proves the login and its grants. The listener and the two flows are there, with a Logger each. Build the database part.

The property names are the ones of the Runtime Manager step in the console, where you deploy this System API next:
db.url (the JDBC URL with the service name), db.user, db.password (protected, written \${secure::db.password} in the project), db.pool.max and db.queryTimeout (seconds). Studio does not read Key Vault: the deployment pipeline supplies the protected value from Key Vault. Nothing about the password or database is typed in the project.

Work in this order:
1. Global Elements: Create, Database, Database Config. Connection: Generic Connection. URL \${db.url}, Driver class name oracle.jdbc.OracleDriver, User \${db.user}, Password \${secure::db.password}. Name it Oracle_Config. On the Pooling profile tab set the Max pool size to \${db.pool.max}.
2. In ${POST_FLOW}: replace the Logger with a Try scope whose Transactional action is ALWAYS_BEGIN, so both statements are one transaction. Inside it an Insert into ${EVENTS} (shipmentId, status, location from the payload) and an Update of the STATUS in ${SHIPMENTS}. On both set the Query timeout to \${db.queryTimeout} in seconds.
3. An error handler on the flow: On Error Continue for DB:QUERY_EXECUTION that sets the status 422. An event for a shipment that does not exist fails on the foreign key and the Try scope rolls the insert back.
4. In ${HEALTH_FLOW}: a Select on Oracle_Config that reads one row of ${EVENTS} (FETCH FIRST 1 ROWS ONLY), and an On Error Continue for DB:CONNECTIVITY that sets the status 503.

When every line is ticked, use Project, Team, Commit and Push: the pipeline builds the jar that the console step deploys.`

const ORA_CHECKS = [
  chk('Global elements', 'A Database Config Oracle_Config has a Generic Connection with the URL from the property db.url and the user from db.user', { in: 'global.xml', has: '<db:config name="Oracle_Config">\\s*<db:generic-connection(?=[^>]*url="\\$\\{db\\.url\\}")(?=[^>]*user="\\$\\{db\\.user\\}")' }),
  chk('Global elements', 'The Oracle driver class oracle.jdbc.OracleDriver and the protected property db.password as the password', { in: 'global.xml', has: '<db:generic-connection(?=[^>]*driverClassName="oracle\\.jdbc\\.OracleDriver")(?=[^>]*password="\\$\\{secure::db\\.password\\}")' }),
  chk('Global elements', 'The pooling profile takes its Max pool size from the property db.pool.max', { in: 'global.xml', has: '<db:pooling-profile[^>]*maxPoolSize="\\$\\{db\\.pool\\.max\\}"' }),
  chk('Global elements', 'No JDBC URL or Oracle address is typed in the project', { in: 'global.xml', has: '<db:config name="Oracle_Config">', not: 'jdbc:oracle|ora\\.brightmart\\.lab|BRIGHTMARTPDB|BRIGHTMARTCDB' }),
  chk(`The flow ${POST_FLOW}`, 'A Try scope with the Transactional action ALWAYS_BEGIN holds an Insert into SHIPMENT_EVENTS and an Update of SHIPMENTS', { flow: POST_FLOW, has: '<try[^>]*transactionalAction="ALWAYS_BEGIN".*<db:insert.*SHIPMENT_EVENTS.*<db:update.*SHIPMENTS' }),
  chk(`The flow ${POST_FLOW}`, 'The Insert uses Oracle_Config and the Query timeout from the property db.queryTimeout', { flow: POST_FLOW, has: '<db:insert(?=[^>]*config-ref="Oracle_Config")(?=[^>]*queryTimeout="\\$\\{db\\.queryTimeout\\}")' }),
  chk(`The flow ${POST_FLOW}`, 'An event for an unknown shipment (DB:QUERY_EXECUTION, the foreign key) answers 422', { flow: POST_FLOW, has: '<on-error-continue[^>]*type="DB:QUERY_EXECUTION".*value="422"' }),
  chk(`The flow ${HEALTH_FLOW}`, 'A Select on Oracle_Config reads one row of SHIPMENT_EVENTS', { flow: HEALTH_FLOW, has: '<db:select(?=[^>]*config-ref="Oracle_Config").*SHIPMENT_EVENTS.*FETCH FIRST 1 ROWS ONLY' }),
  chk(`The flow ${HEALTH_FLOW}`, 'A database that does not answer (DB:CONNECTIVITY) gives 503', { flow: HEALTH_FLOW, has: '<on-error-continue[^>]*type="DB:CONNECTIVITY".*value="503"' }),
]

// ---------- 2. pos-sys-api: the read only SQL Server connection ----------
const POS = 'pos-sys-api'
const POS_LOGIN = 'mule_reports'
const STOCK_FLOW_POS = 'get-store-stock'
const SALES_FLOW = 'get-store-sales'

const POS_MAIN_START = wrapMule(`${ORA_LISTENER}

<flow name="${STOCK_FLOW_POS}">
  <http:listener config-ref="HTTP_Listener_config" path="/stores/{storeId}/stock/{sku}" allowedMethods="GET"/>
  <logger level="INFO" message="Stock of one product in one store"/>
</flow>

<flow name="${SALES_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/stores/{storeId}/sales" allowedMethods="GET"/>
  <logger level="INFO" message="Sales of one store"/>
</flow>`)

const POS_GLOBAL_FIXED = wrapMule(`<db:config name="POS_Database_Config">
  <db:mssql-connection host="\${pos.db.host}" port="1433" user="${POS_LOGIN}" password="\${secure::pos.db.password}" databaseName="BrightmartOrders"/>
</db:config>`)

const ROWS = (expr) => `<ee:transform doc:name="Row to the contract">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${expr}]]></ee:set-payload></ee:message>
    </ee:transform>`

const POS_MAIN_FIXED = wrapMule(`${ORA_LISTENER}

<flow name="${STOCK_FLOW_POS}">
  <http:listener config-ref="HTTP_Listener_config" path="/stores/{storeId}/stock/{sku}" allowedMethods="GET"/>
  <db:select config-ref="POS_Database_Config">
    <db:sql>SELECT store_id, sku, on_hand FROM dbo.pos_store_stock WHERE store_id = :storeId AND sku = :sku</db:sql>
    <db:input-parameters>#[{ storeId: attributes.uriParams.storeId, sku: attributes.uriParams.sku }]</db:input-parameters>
  </db:select>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <set-variable variableName="httpStatus" value="404"/>
      <set-payload value='{ "message": "No stock line for this store and product" }'/>
    </when>
    <otherwise>
      ${ROWS('{ storeId: payload[0].store_id, sku: payload[0].sku, onHand: payload[0].on_hand }')}
    </otherwise>
  </choice>
</flow>

<flow name="${SALES_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/stores/{storeId}/sales" allowedMethods="GET"/>
  <db:select config-ref="POS_Database_Config">
    <db:sql>SELECT store_id, sales_date, tickets, revenue FROM dbo.pos_daily_sales WHERE store_id = :storeId ORDER BY sales_date DESC</db:sql>
    <db:input-parameters>#[{ storeId: attributes.uriParams.storeId }]</db:input-parameters>
  </db:select>
  ${ROWS('payload map { storeId: $.store_id, date: $.sales_date, tickets: $.tickets, revenue: $.revenue }')}
</flow>`)

const POS_BRIEF = `The app ${POS} is the System API over the POS tables of the stores on SQL Server brightmart-sql. It follows in part 17, when the API layers are deployed, but its project is built today, with the login the DBAs made in the step before: ${POS_LOGIN}, a read only login (db_datareader). The project must never ask the database for more than that login can do. The listener and the two flows are there, with a Logger each.

The property names follow the estate: pos.db.host and pos.db.password (protected, written \${secure::pos.db.password} in the project). Studio does not read Key Vault: the deployment pipeline supplies the protected password. The login name and the database are not secrets and are typed.

Work in this order:
1. Global Elements: Create, Database, Database Config named POS_Database_Config. Connection: SQL Server. Host \${pos.db.host}, Port 1433, Database name BrightmartOrders, User ${POS_LOGIN}, Password \${secure::pos.db.password}.
2. In ${STOCK_FLOW_POS}: a Select on POS_Database_Config: SELECT store_id, sku, on_hand FROM dbo.pos_store_stock WHERE store_id = :storeId AND sku = :sku, with the input parameters storeId and sku from attributes.uriParams. Then a Choice: when the payload is empty set the variable httpStatus to 404, otherwise a Transform Message that maps the first row to storeId, sku and onHand.
3. In ${SALES_FLOW}: a Select on dbo.pos_daily_sales for the store (WHERE store_id = :storeId, newest day first) and a Transform Message that maps the rows.
4. No Insert, Update, Delete, Bulk or Execute script operation anywhere in the project. A flow that wrote to a POS table would fail at run time with a permission error on this login, and nobody wants a System API that tries.

This project has no jar to deploy today: the deploy of ${POS} is part of the API layers in part 17.`

const POS_CHECKS = [
  chk('The database connection', 'POS_Database_Config has a SQL Server connection with the host from the property pos.db.host', { in: 'global.xml', has: '<db:config name="POS_Database_Config">\\s*<db:mssql-connection(?=[^>]*host="\\$\\{pos\\.db\\.host\\}")' }),
  chk('The database connection', 'Port 1433 and the database name BrightmartOrders', { in: 'global.xml', has: '<db:mssql-connection(?=[^>]*port="1433")(?=[^>]*databaseName="BrightmartOrders")' }),
  chk('The database connection', `The user is ${POS_LOGIN} and the password the protected property pos.db.password`, { in: 'global.xml', has: `<db:mssql-connection(?=[^>]*user="${POS_LOGIN}")(?=[^>]*password="\\$\\{secure::pos\\.db\\.password\\}")` }),
  chk('The database connection', 'No password or host of the database is typed in the project', { in: 'global.xml', has: '<db:config name="POS_Database_Config">', not: 'Reports-Lab-2026|sql\\.brightmart\\.lab|password="(?!\\$\\{secure::)' }),
  chk(`The flow ${STOCK_FLOW_POS}`, 'A Select reads dbo.pos_store_stock for the store and the product, with the input parameters from attributes.uriParams', { flow: STOCK_FLOW_POS, has: '<db:select.*FROM dbo\\.pos_store_stock WHERE store_id = :storeId AND sku = :sku.*attributes\\.uriParams\\.storeId.*attributes\\.uriParams\\.sku' }),
  chk(`The flow ${STOCK_FLOW_POS}`, 'A line that is not there answers 404: a Choice on isEmpty(payload) sets httpStatus to 404', { flow: STOCK_FLOW_POS, has: '<choice>.*isEmpty\\(payload\\).*variableName="httpStatus" value="404"' }),
  chk(`The flow ${SALES_FLOW}`, 'A Select reads dbo.pos_daily_sales for the store', { flow: SALES_FLOW, has: '<db:select.*FROM dbo\\.pos_daily_sales WHERE store_id = :storeId' }),
  chk('Read only', 'The project has no Insert, Update, Delete, Bulk or Execute script operation', { has: '<db:select', not: '<db:(?:insert|update|delete|bulk-[a-z]+|execute-script|execute-ddl|stored-procedure)' }),
]

// ---------- 3. the Snowflake app ----------
const SF_HEALTH_FLOW = 'get-health'
const SF_SETTINGS = [
  ['snowflake.account', 'brightmart-dw'],
  ['snowflake.user', 'MULE_STOCK_SVC'],
  ['snowflake.role', 'STOCK_LOADER'],
  ['snowflake.warehouse', 'STOCK_WH'],
  ['snowflake.database', 'BRIGHTMART_DW'],
  ['snowflake.schema', 'SUPPLY'],
  ['snowflake.stage', 'STOCK_STAGE'],
]
const SF_YAML_START = 'http:\n  port: "8081"\n'
const SF_YAML_FIXED = `${SF_YAML_START}snowflake:\n${SF_SETTINGS.map(([k, v]) => `  ${k.split('.')[1]}: "${v}"`).join('\n')}\n`

// the part of the snapshot flow that the team has: the schedule and the CSV file of the stock
const SNAPSHOT_TOP = `  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <ee:transform doc:name="Stock to CSV snapshot">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv header=true
// TEST ROWS: these lists stand in for the warehouse management system. A real app would read the stock from that system.
var skus = ["H-1250", "H-1300", "H-2000", "H-2210", "H-3105", "H-4400"]
var sites = ["DC-NORTH", "DC-SOUTH"]
---
skus flatMap ((sku, i) -> sites map ((site, k) -> {
  SKU: sku,
  WAREHOUSE_CODE: site,
  QTY: (i * 37 + k * 11) mod 200,
  SNAPSHOT_AT: now() as String { format: "yyyy-MM-dd HH:mm:ss" }
}))]]></ee:set-payload></ee:message>
  </ee:transform>
  <set-variable variableName="fileName" value="#['stock_' ++ (now() as String { format: 'yyyyMMddHHmmss' }) ++ '.csv']"/>
  <file:write path="#['/tmp/' ++ vars.fileName]"/>`

const SF_MAIN_START = wrapMule(`${ORA_LISTENER}

<flow name="${STOCK_FLOW}">
${SNAPSHOT_TOP}
  <logger level="INFO" message="Stock snapshot written"/>
</flow>

<flow name="${SF_HEALTH_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/health" allowedMethods="GET"/>
  <logger level="INFO" message="Health check"/>
</flow>`)

const SF_GLOBAL_FIXED = wrapMule(`<configuration-properties file="config.yaml"/>

<db:config name="Snowflake_Config">
  <db:generic-connection url="jdbc:snowflake://\${snowflake.account}.snowflakecomputing.com/?warehouse=\${snowflake.warehouse}&amp;db=\${snowflake.database}&amp;schema=\${snowflake.schema}&amp;role=\${snowflake.role}" driverClassName="net.snowflake.client.jdbc.SnowflakeDriver" user="\${snowflake.user}">
    <db:connection-properties>
      <db:connection-property key="private_key_base64" value="\${secure::snowflake.privateKey}"/>
    </db:connection-properties>
  </db:generic-connection>
</db:config>`)

const SF_MAIN_FIXED = wrapMule(`${ORA_LISTENER}

<flow name="${STOCK_FLOW}">
${SNAPSHOT_TOP}
  <db:execute-script config-ref="Snowflake_Config" doc:name="PUT stock file">
    <db:sql>#["PUT file:///tmp/" ++ vars.fileName ++ " @" ++ p('snowflake.stage') ++ " AUTO_COMPRESS = FALSE"]</db:sql>
  </db:execute-script>
  <db:select config-ref="Snowflake_Config" doc:name="COPY INTO STOCK_LEVELS">
    <db:sql>#["COPY INTO STOCK_LEVELS FROM @" ++ p('snowflake.stage') ++ " FILES = ('" ++ vars.fileName ++ "') ON_ERROR = CONTINUE"]</db:sql>
  </db:select>
  <logger level="INFO" message="#['Stock snapshot loaded: ' ++ (payload[0].rows_loaded default 0) ++ ' rows']"/>
  <choice>
    <when expression="#[(payload[0].errors_seen default 0) > 0]">
      <raise-error type="APP:REJECTED_ROWS" description="Some rows of the stock file were rejected"/>
    </when>
  </choice>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['Stock load failed: ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>

<flow name="${SF_HEALTH_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/health" allowedMethods="GET"/>
  <db:select config-ref="Snowflake_Config">
    <db:sql>SELECT COUNT(*) AS ROWS_NOW FROM STOCK_LEVELS</db:sql>
  </db:select>
  <set-payload value='{ "status": "UP" }'/>
  <error-handler>
    <on-error-continue type="DB:CONNECTIVITY, DB:QUERY_EXECUTION">
      <logger level="ERROR" message="#['Snowflake unavailable: ' ++ error.description]"/>
      <set-variable variableName="httpStatus" value="503"/>
      <set-payload value='{ "status": "DOWN" }'/>
    </on-error-continue>
  </error-handler>
</flow>`)

const SF_BRIEF = `The stock data warehouse System API ${STOCK_APP} loads a snapshot of the warehouse stock into Snowflake. Every 15 minutes ${STOCK_FLOW} writes the stock as a CSV file, PUTs it to the internal stage and runs COPY INTO STOCK_LEVELS. GET /health counts the rows of STOCK_LEVELS, so it proves the key pair login and the grants of the role. The listener, the schedule and the CSV file are there. The stock rows in the Transform Message are made up test rows that stand in for the warehouse management system: a real app would read the stock from that system. You do not have to change them. Build the Snowflake part.

The property names are the ones of the Runtime Manager step in the console, where you deploy this System API next: snowflake.account, snowflake.user, snowflake.role, snowflake.warehouse, snowflake.database, snowflake.schema, snowflake.stage and the protected snowflake.privateKey (written \${secure::snowflake.privateKey} in the project). Studio does not read Key Vault: the deployment pipeline supplies the protected private key. The private key is never typed in the project.

Work in this order:
1. src/main/resources/config.yaml: under snowflake add ${SF_SETTINGS.map(([k, v]) => `${k.split('.')[1]} "${v}"`).join(', ')}.
2. global.xml, Configuration XML tab: a configuration-properties element for config.yaml, and a db:config named Snowflake_Config with a db:generic-connection. URL jdbc:snowflake://\${snowflake.account}.snowflakecomputing.com/?warehouse=\${snowflake.warehouse}&amp;db=\${snowflake.database}&amp;schema=\${snowflake.schema}&amp;role=\${snowflake.role}, driver class net.snowflake.client.jdbc.SnowflakeDriver, user \${snowflake.user}, and the connection property private_key_base64 with the value \${secure::snowflake.privateKey}.
3. In ${STOCK_FLOW}, in place of the Logger: a Database Execute script with PUT file:///tmp/ and the variable fileName to the stage of the property snowflake.stage (AUTO_COMPRESS = FALSE), then a Select with COPY INTO STOCK_LEVELS from that stage, that file only, ON_ERROR = CONTINUE. Log rows_loaded. When errors_seen is above 0, raise APP:REJECTED_ROWS, and give the flow an On Error Propagate that logs at ERROR, so the alert of the owners fires.
4. In ${SF_HEALTH_FLOW}: a Select on Snowflake_Config that counts the rows of STOCK_LEVELS, and an On Error Continue for DB:CONNECTIVITY, DB:QUERY_EXECUTION that sets the status 503.

When every line is ticked, use Project, Team, Commit and Push: the pipeline builds the jar that the console step deploys.`

const SF_CHECKS = [
  chk('Properties (config.yaml)', 'The Snowflake account, user, role, warehouse, database, schema and stage of the deploy step are under snowflake', { in: 'config.yaml', has: yamlAll(SF_SETTINGS), not: 'privateKey' }),
  chk('Global elements', 'config.yaml is read by a Configuration properties element', { in: 'global.xml', has: '<configuration-properties[^>]*file="config\\.yaml"' }),
  chk('Global elements', 'Snowflake_Config has a Generic Connection with the account, warehouse, database, schema and role from properties', { in: 'global.xml', has: '<db:config name="Snowflake_Config">\\s*<db:generic-connection(?=[^>]*url="jdbc:snowflake://\\$\\{snowflake\\.account\\})(?=[^>]*\\$\\{snowflake\\.warehouse\\})(?=[^>]*\\$\\{snowflake\\.database\\})(?=[^>]*\\$\\{snowflake\\.schema\\})(?=[^>]*\\$\\{snowflake\\.role\\})' }),
  chk('Global elements', 'The Snowflake driver class and the user from the property snowflake.user', { in: 'global.xml', has: '<db:generic-connection(?=[^>]*driverClassName="net\\.snowflake\\.client\\.jdbc\\.SnowflakeDriver")(?=[^>]*user="\\$\\{snowflake\\.user\\}")' }),
  chk('Global elements', 'The private key is the protected property snowflake.privateKey, and no key or password is typed', { in: 'global.xml', has: '<db:connection-property(?=[^>]*key="private_key_base64")(?=[^>]*value="\\$\\{secure::snowflake\\.privateKey\\}")', not: 'lab-only-private-key|password="' }),
  chk(`The flow ${STOCK_FLOW}`, 'It still runs every 15 minutes', { flow: STOCK_FLOW, has: '<scheduler>.*<fixed-frequency(?=[^>]*frequency="15")(?=[^>]*timeUnit="MINUTES")' }),
  chk(`The flow ${STOCK_FLOW}`, 'An Execute script PUTs the file to the stage of the property snowflake.stage', { flow: STOCK_FLOW, has: '<db:execute-script(?=[^>]*config-ref="Snowflake_Config").*PUT file:.*vars\\.fileName.*snowflake\\.stage' }),
  chk(`The flow ${STOCK_FLOW}`, 'COPY INTO STOCK_LEVELS loads that file with ON_ERROR = CONTINUE', { flow: STOCK_FLOW, has: '<db:select(?=[^>]*config-ref="Snowflake_Config").*COPY INTO STOCK_LEVELS.*vars\\.fileName.*ON_ERROR = CONTINUE' }),
  chk(`The flow ${STOCK_FLOW}`, 'The rows loaded are logged, and rejected rows raise APP:REJECTED_ROWS', { flow: STOCK_FLOW, has: '<logger[^>]*rows_loaded.*errors_seen.*<raise-error[^>]*type="APP:REJECTED_ROWS"' }),
  chk(`The flow ${STOCK_FLOW}`, 'A failed load is logged at ERROR and goes up (On Error Propagate)', { flow: STOCK_FLOW, has: '<on-error-propagate.*<logger[^>]*level="ERROR"' }),
  chk(`The flow ${SF_HEALTH_FLOW}`, 'A Select on Snowflake_Config reads STOCK_LEVELS', { flow: SF_HEALTH_FLOW, has: '<db:select(?=[^>]*config-ref="Snowflake_Config").*STOCK_LEVELS' }),
  chk(`The flow ${SF_HEALTH_FLOW}`, 'A Snowflake that does not answer or refuses the query gives 503 and an ERROR log line', { flow: SF_HEALTH_FLOW, has: '<on-error-continue(?=[^>]*type="DB:CONNECTIVITY).*<logger[^>]*level="ERROR".*value="503"' }),
]

const stockProject = () => projectOf({ name: STOCK_APP, pkg: STOCK_APP, files: { [MAIN(STOCK_APP)]: SF_MAIN_START, [GLOBAL]: wrapMule(''), [YAML]: SF_YAML_START } })
const stockTask = () => taskOf({
  title: 'The Snowflake connection and the flows',
  brief: SF_BRIEF,
  checks: SF_CHECKS,
  fixedFiles: { [GLOBAL]: SF_GLOBAL_FIXED, [MAIN(STOCK_APP)]: SF_MAIN_FIXED, [YAML]: SF_YAML_FIXED },
  doneText: 'The Snowflake part is built. The task is done.',
  countText: 'conditions met',
})

const oraProject = () => projectOf({ name: ORA_APP, pkg: ORA_APP, files: { [MAIN(ORA_APP)]: ORA_MAIN_START, [GLOBAL]: wrapMule('') } })
const posProject = () => projectOf({ name: POS, files: { [MAIN(POS)]: POS_MAIN_START, [GLOBAL]: wrapMule('') } })

const oraTask = () => taskOf({
  title: 'The Oracle connection and the flows',
  brief: ORA_BRIEF,
  checks: ORA_CHECKS,
  fixedFiles: { [GLOBAL]: ORA_GLOBAL_FIXED, [MAIN(ORA_APP)]: ORA_MAIN_FIXED },
  doneText: 'The Oracle part is built. The task is done.',
  countText: 'conditions met',
})
const posTask = () => taskOf({
  title: 'The read only SQL Server connection',
  brief: POS_BRIEF,
  checks: POS_CHECKS,
  fixedFiles: { [GLOBAL]: POS_GLOBAL_FIXED, [MAIN(POS)]: POS_MAIN_FIXED },
  doneText: 'The read only connection is built. The task is done.',
  countText: 'conditions met',
  commit: false,
})

export default {
  // the projects in the order of the lab: Studio opens the first one whose task is still open
  start(state) {
    const ready = withoutJar(withoutJar(state, ORA_APP), STOCK_APP)
    return withProject(withProject(withProject(ready, posProject(), posTask()), oraProject(), oraTask()), stockProject(), stockTask())
  },
  steps: [
    {
      after: 'SQL Server: read only',
      step: {
        title: `Studio: the read only SQL Server connection of ${POS}`,
        how: `Open Anypoint Studio from the console menu. It opens ${POS}: do the task in its Task tab, the connection of the read only login and the flows that only read.`,
        done: studioDone(POS, { commit: false }),
      },
    },
    {
      after: 'Oracle: create',
      step: {
        title: `Studio: the Oracle connection of ${ORA_APP}`,
        how: `Open Anypoint Studio from the console menu and do the task in its Task tab: the Oracle connection and the flows of ${ORA_APP}. Then Project, Team, Commit and Push, so the pipeline builds the jar the next step deploys.`,
        done: studioDone(ORA_APP),
      },
    },
    {
      after: 'the key pair user',
      step: {
        title: STOCK_STUDIO_STEP,
        how: `Open Anypoint Studio from the console menu. It opens ${STOCK_APP}: do the task in its Task tab, the Snowflake connection and the two flows. Then Project, Team, Commit and Push, so the pipeline builds the jar the next step deploys.`,
        done: studioDone(STOCK_APP),
      },
    },
  ],
  solve: (s) => solveProject(solveProject(solveProject(s, POS, { commit: false }), ORA_APP), STOCK_APP),
}
