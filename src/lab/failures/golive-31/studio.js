// The six Studio projects of go-live part 13: each one starts as a skeleton (the sources and a Logger) and has a task with
// the checks on its files. The model answer, which "How to do it" shows and the solved lab commits, has the global
// configuration, the flows, the error handling, the logging and one MUnit suite.
import { chk, GLOBAL, MAIN, projectOf, solveProject, taskOf, withProject, wrapMule, YAML } from '../../studio-kit-lifecycle.js'
import { OPS_API, POS, REPL, SETTLE, STOCK, STOCK_VARIANT, TAB } from './names.js'

export const MUNIT = (name) => `src/test/munit/${name}-test-suite.xml`
const suite = (name, tests) => wrapMule(`<munit:config name="${name}-test-suite.xml"/>\n\n${tests}`)

const LISTENER = `<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`

// the error handling every project has: one default handler in global.xml
const handler = (cases) => `<configuration defaultErrorHandler-ref="global-error-handler"/>

<error-handler name="global-error-handler">
${cases}
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#['Request failed: ' ++ error.description ++ ', correlation ' ++ correlationId]"/>
  </on-error-propagate>
</error-handler>`

const onContinue = (type, status, text) => `  <on-error-continue type="${type}">
    <logger level="ERROR" message="#['${text}: ' ++ error.description ++ ', correlation ' ++ correlationId]"/>
    <set-variable variableName="httpStatus" value="${status}"/>
    <set-payload value='{ "message": "${text}" }'/>
  </on-error-continue>`

const dw = (name, expr) => `<ee:transform doc:name="${name}">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${expr}]]></ee:set-payload></ee:message>
  </ee:transform>`

// the client credentials a caller of another API sends
const CREDS = `<http:headers><![CDATA[#[{ client_id: p('client.id'), client_secret: p('secure::client.secret') }]]]></http:headers>`
const get = (name, url, extra = '') => `<http:request method="GET" doc:name="${name}" url="${url}"${extra}>
    ${CREDS}
  </http:request>`

const test = (name, flow, mocks, event, asserts) => `<munit:test name="${name}" description="${name}">
  <munit:behavior>
${mocks}
  </munit:behavior>
  <munit:execution>
    <munit:set-event>
${event}
    </munit:set-event>
    <flow-ref name="${flow}"/>
  </munit:execution>
  <munit:validation>
${asserts}
  </munit:validation>
</munit:test>`
const mock = (processor, payload, docName) => `    <munit-tools:mock-when processor="${processor}">${docName ? `
      <munit-tools:with-attributes><munit-tools:with-attribute attributeName="doc:name" whereValue="${docName}"/></munit-tools:with-attributes>` : ''}
      <munit-tools:then-return><munit-tools:payload value="#[${payload}]"/></munit-tools:then-return>
    </munit-tools:mock-when>`
const assertIs = (expression, is) => `    <munit-tools:assert-that expression="#[${expression}]" is="#[MunitTools::${is}]"/>`

// ---------- checks every project shares ----------
const munit = (flow) => chk('MUnit test', `A test in src/test/munit mocks the connectors, runs the flow ${flow} with a flow reference and asserts the result`, { in: 'src/test/munit', has: `(?=.*<munit:test )(?=.*<munit-tools:mock-when )(?=.*<flow-ref name="${flow}")(?=.*<munit-tools:(?:assert-that|assert-equals|verify-call) )` })
const defaultHandler = chk('Error handling', 'global.xml has an error handler that is the default of the application', { in: 'global.xml', has: '<configuration[^>]*defaultErrorHandler-ref="[^"]+".*<error-handler name=|<error-handler name=.*<configuration[^>]*defaultErrorHandler-ref=' })
const logs = (flow) => chk('Logging', `The flow ${flow} writes a Logger line`, { flow, has: '<logger' })

// API Autodiscovery links the app to its instance in API Manager (the policies and the contracts), in the three APIs
const linked = (flow) => '<api-gateway:autodiscovery apiId="${api.id}" flowRef="' + flow + '" doc:name="API Autodiscovery"/>'
const autodiscovery = () => chk('API Manager', 'API Autodiscovery stays, so the policies of the instance keep applying (it is in the project already)', { has: '<api-gateway:autodiscovery(?=[^>]*apiId="\\$\\{api\\.id\\}")' })

// ---------- 1. pos-sys-api (System) ----------
const STOCK_FLOW = 'get-store-stock'
const SALES_FLOW = 'get-store-sales'
const posStart = wrapMule(`${LISTENER}

${linked(STOCK_FLOW)}

<flow name="${STOCK_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/stores/{storeId}/stock/{sku}" allowedMethods="GET"/>
  <logger level="INFO" message="Stock of one product in one store"/>
</flow>

<flow name="${SALES_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/stores/{storeId}/sales" allowedMethods="GET"/>
  <logger level="INFO" message="Sales of one store"/>
</flow>`)
const posGlobal = wrapMule(`<db:config name="POS_Database_Config">
  <db:mssql-connection host="\${pos.db.host}" port="1433" user="mule_reports" password="\${secure::pos.db.password}" databaseName="BrightmartOrders"/>
</db:config>

${handler(onContinue('DB:CONNECTIVITY', 503, 'Store database unavailable'))}`)
const posMain = wrapMule(`${LISTENER}

${linked(STOCK_FLOW)}

<flow name="${STOCK_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/stores/{storeId}/stock/{sku}" allowedMethods="GET"/>
  <logger level="INFO" message="#['Stock of ' ++ attributes.uriParams.sku ++ ' in store ' ++ attributes.uriParams.storeId ++ ', correlation ' ++ correlationId]"/>
  <db:select config-ref="POS_Database_Config" doc:name="Select stock">
    <db:sql>SELECT store_id, sku, on_hand FROM dbo.pos_store_stock WHERE store_id = :storeId AND sku = :sku</db:sql>
    <db:input-parameters>#[{ storeId: attributes.uriParams.storeId, sku: attributes.uriParams.sku }]</db:input-parameters>
  </db:select>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <set-variable variableName="httpStatus" value="404"/>
      <set-payload value='{ "message": "No stock line for this store and product" }'/>
    </when>
    <otherwise>
      ${dw('Row to the contract', '{ storeId: payload[0].store_id, sku: payload[0].sku, onHand: payload[0].on_hand }')}
    </otherwise>
  </choice>
</flow>

<flow name="${SALES_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/stores/{storeId}/sales" allowedMethods="GET"/>
  <logger level="INFO" message="#['Sales of store ' ++ attributes.uriParams.storeId ++ ', correlation ' ++ correlationId]"/>
  <db:select config-ref="POS_Database_Config" doc:name="Select sales">
    <db:sql>SELECT store_id, sales_date, tickets, revenue FROM dbo.pos_daily_sales WHERE store_id = :storeId ORDER BY sales_date DESC</db:sql>
    <db:input-parameters>#[{ storeId: attributes.uriParams.storeId }]</db:input-parameters>
  </db:select>
  ${dw('Latest day', '{ storeId: payload[0].store_id, date: payload[0].sales_date, tickets: payload[0].tickets, revenue: payload[0].revenue }')}
</flow>`)
const posTest = suite(POS, test('stock-of-one-product', STOCK_FLOW,
  mock('db:select', `[{ store_id: 'S-12', sku: 'H-100', on_hand: 14 }]`),
  `      <munit:attributes value="#[{ uriParams: { storeId: 'S-12', sku: 'H-100' } }]"/>`,
  assertIs('payload.onHand', 'equalTo(14)')))
const posChecks = [
  chk('Global elements', 'A Database Config POS_Database_Config with a SQL Server connection: host from pos.db.host, port 1433, database BrightmartOrders', { in: 'global.xml', has: '<db:config name="POS_Database_Config">\\s*<db:mssql-connection(?=[^>]*host="\\$\\{pos\\.db\\.host\\}")(?=[^>]*port="1433")(?=[^>]*databaseName="BrightmartOrders")' }),
  chk('Global elements', 'The user is mule_reports and the password the protected property pos.db.password', { in: 'global.xml', has: '<db:mssql-connection(?=[^>]*user="mule_reports")(?=[^>]*password="\\$\\{secure::pos\\.db\\.password\\}")' }),
  chk(`The flow ${STOCK_FLOW}`, 'A Select reads dbo.pos_store_stock for the store and the product, with the input parameters from attributes.uriParams', { flow: STOCK_FLOW, has: '<db:select.*FROM dbo\\.pos_store_stock WHERE store_id = :storeId AND sku = :sku.*attributes\\.uriParams\\.storeId.*attributes\\.uriParams\\.sku' }),
  chk(`The flow ${STOCK_FLOW}`, 'A Choice on isEmpty(payload) answers 404 when there is no line', { flow: STOCK_FLOW, has: '<choice.*isEmpty\\(payload\\).*variableName="httpStatus" value="404"' }),
  chk(`The flow ${SALES_FLOW}`, 'A Select reads dbo.pos_daily_sales for the store, newest day first', { flow: SALES_FLOW, has: '<db:select.*FROM dbo\\.pos_daily_sales WHERE store_id = :storeId ORDER BY sales_date DESC' }),
  chk('Read only', 'No Insert, Update or Delete anywhere in the project: this login only reads', { has: '<db:select', not: '<db:(?:insert|update|delete|bulk-[a-z]+|execute-script)' }),
  defaultHandler,
  chk('Error handling', 'A database that does not answer (DB:CONNECTIVITY) gives 503', { in: 'global.xml', has: '<on-error-continue[^>]*type="DB:CONNECTIVITY".*value="503"' }),
  logs(STOCK_FLOW),
  autodiscovery(),
  munit(STOCK_FLOW),
]

// ---------- 2. store-ops-prc-api (Process) ----------
const DASH = 'get-store-dashboard'
const opsStart = wrapMule(`${LISTENER}

${linked(DASH)}

<flow name="${DASH}">
  <http:listener config-ref="HTTP_Listener_config" path="/stores/{storeId}/dashboard" allowedMethods="GET"/>
  <logger level="INFO" message="Dashboard of one store"/>
</flow>`)
const opsGlobal = wrapMule(handler(onContinue('HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:INTERNAL_SERVER_ERROR', 503, 'The sales of the store are not available')))
const opsMain = wrapMule(`${LISTENER}

${linked(DASH)}

<flow name="${DASH}">
  <http:listener config-ref="HTTP_Listener_config" path="/stores/{storeId}/dashboard" allowedMethods="GET"/>
  <set-variable variableName="storeId" value="#[attributes.uriParams.storeId]"/>
  <logger level="INFO" message="#['Dashboard of store ' ++ vars.storeId ++ ', correlation ' ++ correlationId]"/>
  <http:request method="GET" doc:name="Get sales" url="\${pos-sys.url}/stores/{storeId}/sales">
    <http:uri-params><![CDATA[#[{ storeId: vars.storeId }]]]></http:uri-params>
    ${CREDS}
  </http:request>
  <set-variable variableName="sales" value="#[payload]"/>
  <try>
    ${get('Get top product', '${products-sys-v1.url}/products/H-100')}
    <set-variable variableName="product" value="#[payload]"/>
    <error-handler>
      <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:NOT_FOUND">
        <logger level="WARN" message="#['Product not available, the dashboard goes without it, correlation ' ++ correlationId]"/>
      </on-error-continue>
    </error-handler>
  </try>
  ${dw('Dashboard', '{ storeId: vars.storeId, date: vars.sales.date, tickets: vars.sales.tickets, revenue: vars.sales.revenue, topProduct: vars.product.sku default "H-100" }')}
</flow>`)
const opsTest = suite(OPS_API, test('dashboard-of-a-store', DASH,
  `${mock('http:request', `{ storeId: 'S-12', date: '2026-11-03', tickets: 812, revenue: 14250 }`, 'Get sales')}
${mock('http:request', `{ sku: 'H-100' }`, 'Get top product')}`,
  `      <munit:attributes value="#[{ uriParams: { storeId: 'S-12' } }]"/>`,
  assertIs('payload.revenue', 'equalTo(14250)')))
const opsChecks = [
  chk(`The flow ${DASH}`, 'An HTTP Request reads the sales from pos-sys-api: URL from the property pos-sys.url, path /stores/{storeId}/sales, kept in vars.sales', { flow: DASH, has: '<http:request(?=[^>]*(?:url|path)="\\$\\{pos-sys\\.url\\}/stores/\\{storeId\\}/sales").*<set-variable variableName="sales"' }),
  chk(`The flow ${DASH}`, 'The calls send client_id from client.id and client_secret from the protected property client.secret', { flow: DASH, has: "<http:headers>.*client_id.*p\\('client\\.id'\\).*client_secret.*p\\('secure::client\\.secret'\\)" }),
  chk(`The flow ${DASH}`, 'A Try scope calls products-sys-v1.url/products/H-100 and goes on without it when that API does not answer', { flow: DASH, has: '<try.*<http:request[^>]*\\$\\{products-sys-v1\\.url\\}/products/H-100.*<on-error-continue[^>]*type="[^"]*HTTP:CONNECTIVITY' }),
  chk(`The flow ${DASH}`, 'A Transform Message builds storeId, tickets, revenue and topProduct', { flow: DASH, has: '<ee:transform.*storeId.*tickets.*revenue.*topProduct' }),
  chk('Configuration', 'No address of another API is typed in the project', { has: '<http:request', not: 'cloudhub|https://' }),
  defaultHandler,
  logs(DASH),
  autodiscovery(),
  munit(DASH),
]

// ---------- 3. store-tablet-exp-api (Experience) ----------
const AVAIL_FLOW = 'get-availability'
const RETURNS_FLOWS = `<flow name="post-return">
  <http:listener config-ref="HTTP_Listener_config" path="/returns" allowedMethods="POST"/>
  <logger level="INFO" message="#['Return from the tablet, correlation ' ++ correlationId]"/>
  <http:request method="POST" doc:name="Create return" url="\${returns-prc.url}/returns">
    ${CREDS}
  </http:request>
</flow>

<flow name="get-return">
  <http:listener config-ref="HTTP_Listener_config" path="/returns/{returnId}" allowedMethods="GET"/>
  <logger level="INFO" message="#['Return status asked, correlation ' ++ correlationId]"/>
  <http:request method="GET" doc:name="Get return" url="\${returns-prc.url}/returns/{returnId}">
    <http:uri-params><![CDATA[#[{ returnId: attributes.uriParams.returnId }]]]></http:uri-params>
    ${CREDS}
  </http:request>
</flow>`
const tabStart = wrapMule(`${LISTENER}

${linked(DASH)}

<flow name="${DASH}">
  <http:listener config-ref="HTTP_Listener_config" path="/stores/{storeId}/dashboard" allowedMethods="GET"/>
  <logger level="INFO" message="Dashboard on the tablet"/>
</flow>

<flow name="${AVAIL_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/availability/{sku}" allowedMethods="GET"/>
  <logger level="INFO" message="Availability on the tablet"/>
</flow>

<!-- the two flows of the returns screen came with the Returns release and are done -->
${RETURNS_FLOWS}`)
const tabGlobal = wrapMule(handler(onContinue('HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:INTERNAL_SERVER_ERROR, HTTP:SERVICE_UNAVAILABLE', 503, 'Please try again in a moment')))
const tabMain = wrapMule(`${LISTENER}

${linked(DASH)}

<flow name="${DASH}">
  <http:listener config-ref="HTTP_Listener_config" path="/stores/{storeId}/dashboard" allowedMethods="GET"/>
  <logger level="INFO" message="#['Tablet dashboard of store ' ++ attributes.uriParams.storeId ++ ', correlation ' ++ correlationId]"/>
  <http:request method="GET" doc:name="Get store dashboard" url="\${store-ops-prc.url}/stores/{storeId}/dashboard">
    <http:uri-params><![CDATA[#[{ storeId: attributes.uriParams.storeId }]]]></http:uri-params>
    ${CREDS}
  </http:request>
  ${dw('Tablet view', '{ storeId: payload.storeId, revenue: payload.revenue, tickets: payload.tickets, topProduct: payload.topProduct }')}
</flow>

<flow name="${AVAIL_FLOW}">
  <http:listener config-ref="HTTP_Listener_config" path="/availability/{sku}" allowedMethods="GET"/>
  <logger level="INFO" message="#['Availability of ' ++ attributes.uriParams.sku ++ ', correlation ' ++ correlationId]"/>
  <http:request method="GET" doc:name="Get availability" url="\${availability-prc.url}/availability/{sku}">
    <http:uri-params><![CDATA[#[{ sku: attributes.uriParams.sku }]]]></http:uri-params>
    ${CREDS}
  </http:request>
</flow>

${RETURNS_FLOWS}`)
const tabTest = suite(TAB, test('tablet-dashboard', DASH,
  mock('http:request', `{ storeId: 'S-12', revenue: 14250, tickets: 812, topProduct: 'H-100' }`, 'Get store dashboard'),
  `      <munit:attributes value="#[{ uriParams: { storeId: 'S-12' } }]"/>`,
  assertIs('payload.topProduct', "equalTo('H-100')")))
const tabChecks = [
  chk(`The flow ${DASH}`, 'An HTTP Request to store-ops-prc.url/stores/{storeId}/dashboard with the client credentials', { flow: DASH, has: "<http:request[^>]*\\$\\{store-ops-prc\\.url\\}/stores/\\{storeId\\}/dashboard.*client_id.*p\\('secure::client\\.secret'\\)" }),
  chk(`The flow ${DASH}`, 'A Transform Message keeps only what the tablet shows: storeId, revenue, tickets, topProduct', { flow: DASH, has: '<ee:transform.*storeId.*revenue.*tickets.*topProduct' }),
  chk(`The flow ${AVAIL_FLOW}`, 'An HTTP Request to availability-prc.url/availability/{sku} with the client credentials', { flow: AVAIL_FLOW, has: "<http:request[^>]*\\$\\{availability-prc\\.url\\}/availability/\\{sku\\}.*p\\('secure::client\\.secret'\\)" }),
  chk('Configuration', 'No address of another API is typed in the project, and no database: an Experience API only calls APIs', { has: '<http:request', not: 'cloudhub|https://|<db:|<sftp:|<sap:' }),
  defaultHandler,
  logs(DASH),
  logs(AVAIL_FLOW),
  autodiscovery(),
  munit(DASH),
]

// ---------- 4. stock-file-poll (scheduled integration) ----------
const POLL = 'stock-file-flow'
const stockStart = wrapMule(`<flow name="${POLL}">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="15" timeUnit="MINUTES"/>
    </scheduling-strategy>
  </scheduler>
  <logger level="INFO" message="Looking for stock files"/>
</flow>`)
const SFTP_CONFIG = `<sftp:config name="SFTP_Config">
  <sftp:connection host="\${sftp.host}" port="22" username="mule_stock" password="\${secure::sftp.password}"/>
</sftp:config>`
const stockGlobal = wrapMule(`${SFTP_CONFIG}

<db:config name="Stock_Database_Config">
  <db:mssql-connection host="\${db.host}" port="1433" user="mule_etl" password="\${secure::stockdb.password}" databaseName="BrightmartOrders"/>
</db:config>

${handler(`  <on-error-continue type="SFTP:CONNECTIVITY, DB:CONNECTIVITY">
    <logger level="ERROR" message="#['Stock file not loaded: ' ++ error.description ++ '. The file stays in /in for the next run.']"/>
  </on-error-continue>`)}`)
const stockMain = wrapMule(`<flow name="${POLL}">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="15" timeUnit="MINUTES"/>
    </scheduling-strategy>
  </scheduler>
  <sftp:list config-ref="SFTP_Config" directoryPath="/in" doc:name="List stock files">
    <sftp:matcher filenamePattern="stock-*.csv"/>
  </sftp:list>
  <foreach>
    <set-variable variableName="fileName" value="#[payload.attributes.fileName]"/>
    <logger level="INFO" message="#['Loading ' ++ vars.fileName ++ ', correlation ' ++ correlationId]"/>
    <sftp:read config-ref="SFTP_Config" path="#['/in/' ++ vars.fileName]" outputMimeType="application/csv"/>
    <foreach>
      <set-variable variableName="line" value="#[payload]"/>
      <db:update config-ref="Stock_Database_Config" doc:name="Update stock">
        <db:sql>UPDATE dbo.stock SET qty = :qty, warehouse = :warehouse WHERE sku = :sku</db:sql>
        <db:input-parameters>#[{ sku: vars.line.sku, qty: vars.line.available as Number, warehouse: vars.line.warehouse }]</db:input-parameters>
      </db:update>
      <choice>
        <when expression="#[payload.affectedRows == 0]">
          <db:insert config-ref="Stock_Database_Config" doc:name="Insert stock">
            <db:sql>INSERT INTO dbo.stock (sku, warehouse, qty, reserved) VALUES (:sku, :warehouse, :qty, 0)</db:sql>
            <db:input-parameters>#[{ sku: vars.line.sku, qty: vars.line.available as Number, warehouse: vars.line.warehouse }]</db:input-parameters>
          </db:insert>
        </when>
      </choice>
    </foreach>
    <sftp:move config-ref="SFTP_Config" sourcePath="#['/in/' ++ vars.fileName]" targetPath="/archive"/>
  </foreach>
</flow>`)
const stockTest = suite(STOCK, test('loads-a-stock-file', POLL,
  `${mock('sftp:list', `[{ attributes: { fileName: 'stock-test.csv' } }]`)}
${mock('sftp:read', `[{ sku: 'H-100', warehouse: 'DUB-1', available: '24' }]`)}
${mock('db:update', '{ affectedRows: 1 }')}
${mock('sftp:move', '{}')}`,
  `      <munit:payload value="#[{}]"/>`,
  `    <munit-tools:verify-call processor="db:update" atLeast="1"/>`))
const stockChecks = [
  chk('Global elements', 'An SFTP Config with the host from sftp.host, user mule_stock and the password from the protected property sftp.password', { in: 'global.xml', has: '<sftp:connection(?=[^>]*host="\\$\\{sftp\\.host\\}")(?=[^>]*username="mule_stock")(?=[^>]*password="\\$\\{secure::sftp\\.password\\}")' }),
  chk('Global elements', 'A Database Config to SQL Server: host db.host, user mule_etl, password from the protected property stockdb.password', { in: 'global.xml', has: '<db:mssql-connection(?=[^>]*host="\\$\\{db\\.host\\}")(?=[^>]*user="mule_etl")(?=[^>]*password="\\$\\{secure::stockdb\\.password\\}")' }),
  chk(`The flow ${POLL}`, 'The Scheduler runs every 15 minutes', { flow: POLL, has: '<fixed-frequency(?=[^>]*frequency="15")(?=[^>]*timeUnit="MINUTES")' }),
  chk(`The flow ${POLL}`, 'List reads /in with the file name pattern stock-*.csv', { flow: POLL, has: '<sftp:list[^>]*directoryPath="/in".*filenamePattern="stock-\\*\\.csv"' }),
  chk(`The flow ${POLL}`, 'For Each file: Read it as CSV', { flow: POLL, has: '<foreach.*<sftp:read[^>]*outputMimeType="application/csv"' }),
  chk(`The flow ${POLL}`, 'For each line an Update of dbo.stock, and an Insert when no row was updated', { flow: POLL, has: '<db:update.*UPDATE dbo\\.stock.*<choice.*affectedRows == 0.*<db:insert.*INSERT INTO dbo\\.stock' }),
  chk(`The flow ${POLL}`, 'Only after the lines are loaded the file is moved to /archive', { flow: POLL, has: '<db:insert.*<sftp:move[^>]*targetPath="/archive' }),
  defaultHandler,
  chk('Error handling', 'SFTP:CONNECTIVITY and DB:CONNECTIVITY are logged and the file stays for the next run', { in: 'global.xml', has: '<on-error-continue[^>]*type="(?=[^"]*SFTP:CONNECTIVITY)(?=[^"]*DB:CONNECTIVITY)[^"]*"' }),
  logs(POLL),
  munit(POLL),
]

// ---------- 5. replenishment-nightly-job ----------
const NIGHT = 'replenishment-nightly-flow'
const SCHEDULE = (cron) => `<scheduler>
    <scheduling-strategy>
      <cron expression="${cron}" timeZone="UTC"/>
    </scheduling-strategy>
  </scheduler>`
const replStart = wrapMule(`<flow name="${NIGHT}">
  ${SCHEDULE('0 30 2 * * ?')}
  <logger level="INFO" message="Nightly replenishment"/>
</flow>`)
const replGlobal = wrapMule(`${SFTP_CONFIG}

${handler(`  <on-error-continue type="SFTP:CONNECTIVITY, HTTP:CONNECTIVITY, HTTP:TIMEOUT">
    <logger level="ERROR" message="#['Replenishment stopped: ' ++ error.description ++ '. The next night orders what is still low.']"/>
  </on-error-continue>`)}`)
const replMain = wrapMule(`<flow name="${NIGHT}">
  ${SCHEDULE('0 30 2 * * ?')}
  <logger level="INFO" message="#['Nightly replenishment started, correlation ' ++ correlationId]"/>
  <sftp:read config-ref="SFTP_Config" path="#[p('forecast.folder') ++ '/forecast_export.csv']" outputMimeType="application/csv"/>
  <foreach>
    <set-variable variableName="line" value="#[payload]"/>
    <http:request method="GET" doc:name="Get stock" url="\${inventory-sys.url}/stock/{sku}">
      <http:uri-params><![CDATA[#[{ sku: vars.line.sku }]]]></http:uri-params>
    </http:request>
    <set-variable variableName="stock" value="#[payload]"/>
    <choice>
      <when expression="#[vars.stock.available &lt;= (vars.line.reorderPoint as Number)]">
        <logger level="INFO" message="#['Order ' ++ vars.line.orderQty ++ ' x ' ++ vars.line.sku ++ ', correlation ' ++ correlationId]"/>
        <set-payload value="#[output application/json --- { sku: vars.line.sku, qty: vars.line.orderQty as Number }]"/>
        <http:request method="POST" doc:name="Create purchase order" url="\${purchasing-prc.url}/purchase-orders"/>
      </when>
    </choice>
  </foreach>
</flow>`)
const replTest = suite(REPL, test('orders-a-low-article', NIGHT,
  `${mock('sftp:read', `[{ sku: 'H-500', reorderPoint: '5', orderQty: '11' }]`)}
${mock('http:request', '{ sku: \'H-500\', available: 4 }', 'Get stock')}
${mock('http:request', "{ poId: '4500000101' }", 'Create purchase order')}`,
  `      <munit:payload value="#[{}]"/>`,
  `    <munit-tools:verify-call processor="http:request" times="1">
      <munit-tools:with-attributes><munit-tools:with-attribute attributeName="doc:name" whereValue="Create purchase order"/></munit-tools:with-attributes>
    </munit-tools:verify-call>`))
const replChecks = [
  chk('Global elements', 'An SFTP Config with sftp.host, user mule_stock and the protected property sftp.password', { in: 'global.xml', has: '<sftp:connection(?=[^>]*host="\\$\\{sftp\\.host\\}")(?=[^>]*password="\\$\\{secure::sftp\\.password\\}")' }),
  chk(`The flow ${NIGHT}`, 'The Scheduler is a cron at 02:30 UTC: 0 30 2 * * ?', { flow: NIGHT, has: '<cron(?=[^>]*expression="0 30 2 \\* \\* \\?")' }),
  chk(`The flow ${NIGHT}`, 'Read gets forecast_export.csv from the folder of the property forecast.folder, as CSV', { flow: NIGHT, has: "<sftp:read[^>]*forecast\\.folder.*forecast_export\\.csv|<sftp:read[^>]*\\$\\{forecast\\.folder\\}/forecast_export\\.csv" }),
  chk(`The flow ${NIGHT}`, 'For Each line: a GET of inventory-sys.url/stock/{sku}, and when the stock is at or below the reorder point a POST to purchasing-prc.url/purchase-orders', { flow: NIGHT, has: '<foreach.*<http:request[^>]*\\$\\{inventory-sys\\.url\\}/stock/\\{sku\\}.*<choice.*reorderPoint.*<http:request(?=[^>]*method="POST")(?=[^>]*\\$\\{purchasing-prc\\.url\\}/purchase-orders)' }),
  defaultHandler,
  logs(NIGHT),
  munit(NIGHT),
]

// ---------- 6. settlement-nightly-job ----------
const SET = 'settlement-reconcile-flow'
const setStart = wrapMule(`<flow name="${SET}">
  ${SCHEDULE('0 0 4 * * ?')}
  <logger level="INFO" message="Settlement"/>
</flow>`)
const setGlobal = wrapMule(`${SFTP_CONFIG}

<sap:config name="SAP_Config">
  <sap:simple-connection-provider-connection applicationServerHost="\${sap.host}" systemNumber="00" client="100" username="\${sap.user}" password="\${secure::sap.password}"/>
</sap:config>

${handler(`  <on-error-continue type="SFTP:CONNECTIVITY, SAP:CONNECTIVITY">
    <logger level="ERROR" message="#['Settlement not posted: ' ++ error.description ++ '. The file stays in /in/settlement for the next run.']"/>
  </on-error-continue>`)}`)
const setMain = wrapMule(`<flow name="${SET}">
  ${SCHEDULE('0 0 4 * * ?')}
  <sftp:list config-ref="SFTP_Config" directoryPath="\${settlement.folder}" doc:name="List settlement files">
    <sftp:matcher filenamePattern="tidewater-settlement-*.csv"/>
  </sftp:list>
  <foreach>
    <set-variable variableName="fileName" value="#[payload.attributes.fileName]"/>
    <logger level="INFO" message="#['Settling ' ++ vars.fileName ++ ', correlation ' ++ correlationId]"/>
    <sftp:read config-ref="SFTP_Config" path="#[p('settlement.folder') ++ '/' ++ vars.fileName]" outputMimeType="application/csv"/>
    <ee:transform doc:name="Totals">
      <ee:variables><ee:set-variable variableName="totals"><![CDATA[%dw 2.0
output application/java
var lines = payload filter ($."type" == "CAPTURE" or $."type" == "REFUND")
---
{ fees: sum(lines map ($.fee as Number)), payout: sum(lines map ($.net as Number)) }]]></ee:set-variable></ee:variables>
    </ee:transform>
    <sap:synchronous-remote-function-call config-ref="SAP_Config" key="BAPI_ACC_DOCUMENT_POST" doc:name="Post fees and payout"/>
    <logger level="INFO" message="#['Posted fees ' ++ vars.totals.fees ++ ' and payout ' ++ vars.totals.payout ++ ' to account ' ++ (p('sap.clearing.account') default '113100')]"/>
    <sftp:move config-ref="SFTP_Config" sourcePath="#[p('settlement.folder') ++ '/' ++ vars.fileName]" targetPath="/archive/settlement"/>
  </foreach>
</flow>`)
const setTest = suite(SETTLE, test('settles-a-file', SET,
  `${mock('sftp:list', `[{ attributes: { fileName: 'tidewater-settlement-test.csv' } }]`)}
${mock('sftp:read', `[{ 'type': 'CAPTURE', fee: '0.09', net: '3.89' }]`)}
${mock('sap:synchronous-remote-function-call', '{}')}
${mock('sftp:move', '{}')}`,
  `      <munit:payload value="#[{}]"/>`,
  `    <munit-tools:verify-call processor="sap:synchronous-remote-function-call" times="1"/>
    <munit-tools:verify-call processor="sftp:move" times="1"/>`))
const setChecks = [
  chk('Global elements', 'An SFTP Config with sftp.host and the protected property sftp.password', { in: 'global.xml', has: '<sftp:connection(?=[^>]*host="\\$\\{sftp\\.host\\}")(?=[^>]*password="\\$\\{secure::sftp\\.password\\}")' }),
  chk('Global elements', 'An SAP Config: host sap.host, user sap.user, password from the protected property sap.password', { in: 'global.xml', has: '<sap:config name="SAP_Config">.*(?=[^<]*applicationServerHost="\\$\\{sap\\.host\\}").*\\$\\{secure::sap\\.password\\}' }),
  chk(`The flow ${SET}`, 'The Scheduler is a cron at 04:00 UTC: 0 0 4 * * ?', { flow: SET, has: '<cron(?=[^>]*expression="0 0 4 \\* \\* \\?")' }),
  chk(`The flow ${SET}`, 'List reads the folder of settlement.folder with the pattern tidewater-settlement-*.csv', { flow: SET, has: '<sftp:list[^>]*\\$\\{settlement\\.folder\\}.*filenamePattern="tidewater-settlement-\\*\\.csv"' }),
  chk(`The flow ${SET}`, 'For Each file: Read it as CSV and add up the fees and the payout', { flow: SET, has: '<foreach.*<sftp:read[^>]*outputMimeType="application/csv".*<ee:transform.*fee.*net' }),
  chk(`The flow ${SET}`, 'The posting to SAP is the BAPI BAPI_ACC_DOCUMENT_POST with SAP_Config', { flow: SET, has: '<sap:synchronous-remote-function-call(?=[^>]*config-ref="SAP_Config")(?=[^>]*key="BAPI_ACC_DOCUMENT_POST")' }),
  chk(`The flow ${SET}`, 'Only after the posting the file is moved to /archive/settlement', { flow: SET, has: '<sap:synchronous-remote-function-call.*<sftp:move[^>]*targetPath="/archive/settlement' }),
  defaultHandler,
  logs(SET),
  munit(SET),
]

// ---------- the briefs ----------
const END = 'Run the test with Run, Run As, MUnit Test. When every line is ticked, use Project, Team, Commit and Push: the pipeline builds the jar that you deploy next.'
const brief = (what, work) => `${what}\n\nWork in this order:\n${work.map((w, i) => `${i + 1}. ${w}`).join('\n')}\n\n${END}`

const HANDLER_STEP = 'global.xml: a global error handler (an error-handler named global-error-handler), and the element <configuration defaultErrorHandler-ref="global-error-handler"/> so every flow uses it'
const TEST_STEP = (name, what) => `src/test/munit/${name}-test-suite.xml: one MUnit test. ${what}`

const BRIEFS = {
  [POS]: brief(`${POS} is the System API of the stores. It is the only app that reads the store tables of SQL Server (dbo.pos_store_stock and dbo.pos_daily_sales). It uses the read only login mule_reports.`, [
    'global.xml: a Database Config POS_Database_Config, connection SQL Server, host ${pos.db.host}, port 1433, database BrightmartOrders, user mule_reports, password ${secure::pos.db.password}',
    'get-store-stock: log the request, Select on dbo.pos_store_stock (WHERE store_id = :storeId AND sku = :sku, parameters from attributes.uriParams), then a Choice: empty payload means httpStatus 404, otherwise map storeId, sku and onHand',
    'get-store-sales: Select on dbo.pos_daily_sales (WHERE store_id = :storeId ORDER BY sales_date DESC) and map the newest day',
    `${HANDLER_STEP}. DB:CONNECTIVITY answers 503`,
    TEST_STEP(POS, 'Mock db:select to return one row, run get-store-stock with the attributes uriParams, assert payload.onHand'),
  ]),
  [OPS_API]: brief(`${OPS_API} is the Process API of the stores. It has no database: it asks ${POS} for the sales and the Products API for the top product, and builds one dashboard.`, [
    'get-store-dashboard: an HTTP Request "Get sales" to ${pos-sys.url}/stores/{storeId}/sales, sending client_id and client_secret as headers, then Set Variable sales = #[payload]',
    'A Try scope with "Get top product" (${products-sys-v1.url}/products/H-100) and Set Variable product = #[payload]. On Error Continue for HTTP:CONNECTIVITY: the dashboard still answers without the product',
    'A Transform Message: storeId, date, tickets, revenue (from vars.sales) and topProduct (from vars.product)',
    `${HANDLER_STEP}. When the sales cannot be read it answers 503`,
    TEST_STEP(OPS_API, 'Mock http:request twice (tell the two apart by doc:name), run get-store-dashboard, assert payload.revenue'),
  ]),
  [TAB]: brief(`${TAB} is the Experience API of the tablet the store staff carry. It shapes answers for that screen and calls Process APIs only. The two flows of the returns screen are already there.`, [
    'get-store-dashboard: HTTP Request "Get store dashboard" to ${store-ops-prc.url}/stores/{storeId}/dashboard with the client headers, then a Transform Message that keeps storeId, revenue, tickets and topProduct',
    'get-availability: HTTP Request to ${availability-prc.url}/availability/{sku} with the client headers',
    `${HANDLER_STEP}. When an API behind it fails the tablet gets 503 and a kind message`,
    TEST_STEP(TAB, 'Mock "Get store dashboard", run get-store-dashboard, assert payload.topProduct'),
  ]),
  [STOCK]: brief(`${STOCK} runs every 15 minutes. The supplier warehouses put a CSV stock list in /in on the SFTP server. The job loads each line into dbo.stock and moves the file to /archive.`, [
    'global.xml: SFTP_Config (host ${sftp.host}, port 22, user mule_stock, password ${secure::sftp.password}) and Stock_Database_Config (SQL Server, host ${db.host}, port 1433, database BrightmartOrders, user mule_etl, password ${secure::stockdb.password})',
    'stock-file-flow: Scheduler every 15 minutes, SFTP List /in with the pattern stock-*.csv, For Each file',
    'Inside: keep the file name in vars.fileName (payload.attributes.fileName), Read /in/<name> as application/csv, For Each line: keep it in vars.line, Update dbo.stock, and when affectedRows is 0 Insert it (reserved 0)',
    'After the lines: SFTP Move the file to /archive. If something fails before, the file stays and the next run tries again',
    `${HANDLER_STEP}. SFTP:CONNECTIVITY and DB:CONNECTIVITY are logged`,
    TEST_STEP(STOCK, 'Mock sftp:list, sftp:read, db:update and sftp:move, run stock-file-flow, verify that db:update was called'),
  ]),
  [REPL]: brief(`${REPL} runs at 02:30 every night. The planning team puts forecast_export.csv (sku, reorderPoint, orderQty) in ${'/planning/outbound'} on SFTP. For every article that is at or below its reorder point the job creates a purchase order.`, [
    'global.xml: SFTP_Config as in the stock job (host ${sftp.host}, user mule_stock, password ${secure::sftp.password})',
    'replenishment-nightly-flow: cron 0 30 2 * * ? (UTC), SFTP Read #[p(\'forecast.folder\') ++ \'/forecast_export.csv\'] as application/csv',
    'For Each line: GET ${inventory-sys.url}/stock/{sku} (doc:name Get stock), Set Variable stock = #[payload]; Choice: vars.stock.available <= reorderPoint, then POST {sku, qty} to ${purchasing-prc.url}/purchase-orders (doc:name Create purchase order)',
    `${HANDLER_STEP}. A failure stops the run, the next night orders what is still low`,
    TEST_STEP(REPL, 'Mock sftp:read and the two http:request, verify that "Create purchase order" is called once'),
  ]),
  [SETTLE]: brief(`${SETTLE} runs at 04:00. Tidewater Pay, the payment company, puts one report a day in /in/settlement: every card payment of the day with its fee. The job posts the fees and the money paid to our bank in SAP. No System API for finance postings exists yet, so this job uses the SAP connector.`, [
    'global.xml: SFTP_Config, and SAP_Config with a Simple connection: applicationServerHost ${sap.host}, systemNumber 00, client 100, username ${sap.user}, password ${secure::sap.password}',
    'settlement-reconcile-flow: cron 0 0 4 * * ? (UTC), SFTP List ${settlement.folder} with the pattern tidewater-settlement-*.csv, For Each file',
    'Read it as application/csv; Transform Message sets vars.totals = { fees: sum of fee, payout: sum of net } for the CAPTURE and REFUND lines',
    'SAP Synchronous Remote Function Call BAPI_ACC_DOCUMENT_POST, log the amounts, then move the file to /archive/settlement',
    `${HANDLER_STEP}. SFTP:CONNECTIVITY and SAP:CONNECTIVITY leave the file for the next run`,
    TEST_STEP(SETTLE, 'Mock sftp:list, sftp:read, sap:synchronous-remote-function-call and sftp:move, verify that SAP is posted once and the file moved once'),
  ]),
}

const YAML_TEXT = 'http:\n  port: "8081"\n'

export const PROJECTS = [
  { name: POS, version: '2.1.0', layer: 'System', start: posStart, global: posGlobal, main: posMain, test: posTest, checks: posChecks, title: 'The POS System API' },
  { name: OPS_API, layer: 'Process', start: opsStart, global: opsGlobal, main: opsMain, test: opsTest, checks: opsChecks, title: 'The Store Operations Process API' },
  { name: TAB, layer: 'Experience', start: tabStart, global: tabGlobal, main: tabMain, test: tabTest, checks: tabChecks, title: 'The Store Tablet Experience API' },
  { name: STOCK, pkg: STOCK_VARIANT, start: stockStart, global: stockGlobal, main: stockMain, test: stockTest, checks: stockChecks, title: 'The stock file job' },
  { name: REPL, start: replStart, global: replGlobal, main: replMain, test: replTest, checks: replChecks, title: 'The nightly replenishment job' },
  { name: SETTLE, start: setStart, global: setGlobal, main: setMain, test: setTest, checks: setChecks, title: 'The nightly settlement job' },
]

export const briefOf = (name) => BRIEFS[name]

const project = (p) => ({
  ...projectOf({ name: p.name, pkg: p.pkg ?? p.name, files: { [MAIN(p.name)]: p.start, [GLOBAL]: wrapMule(''), [YAML]: YAML_TEXT } }),
  // pos-sys-api 2.0.0 runs already; the rebuilt one is the next version
  ...(p.version && { version: p.version }),
  // Commit and push of a project with a variant package registers the behaviour of the app (pkgs.js)
  ...(p.pkg && { incident: `golive-31:${p.name}` }),
})
const task = (p) => taskOf({
  title: p.title,
  brief: BRIEFS[p.name],
  checks: p.checks,
  fixedFiles: { [GLOBAL]: p.global, [MAIN(p.name)]: p.main, [MUNIT(p.name)]: p.test },
  doneText: `${p.name} is built and tested. The task is done.`,
  countText: 'conditions met',
})

export const withStudioProjects = (state) => PROJECTS.reduce((s, p) => withProject(s, project(p), task(p)), state)
export const solveStudio = (state, name) => solveProject(state, name)
