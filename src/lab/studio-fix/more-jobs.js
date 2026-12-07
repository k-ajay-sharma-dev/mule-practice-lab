// Studio fix tasks of more labs. See studio-fix.js for the shape of an entry. Each entry is a small project: the main file, a
// global file with the connector configurations, a common file with sub-flows, config.yaml and sometimes a handler file.
import { wrapMule } from '../../studio/lab-task.js'
import { chk } from '../studio-project/kit.js'

const OPEN = 'Open Anypoint Studio from the console menu, under Lab tools. The project'

// ---------- helpers shared with more-systems.js ----------

export const M = 'src/main/mule/'
export const R = 'src/main/resources/'
export const SECURE = '<secure-properties:config name="Secure_Properties_Config" file="secure.yaml" key="${mule.key}"/>'
export const DEFAULT_EH = '<configuration defaultErrorHandler-ref="Global_Error_Handler"/>'

// global.xml: the properties file, then the configurations of the entry
export const glob = (body) => wrapMule(`<configuration-properties file="config.yaml"/>\n\n${body}`)

// common.xml: the sub-flows every flow of the project calls; `extra` adds sub-flows of the entry
export const common = (extra = '') => wrapMule(`<sub-flow name="log-with-correlation-id">
  <logger level="INFO" message="#['[' ++ correlationId ++ '] ' ++ (vars.step default 'step')]"/>
</sub-flow>

<sub-flow name="map-to-contract">
  <ee:transform doc:name="Map to the contract">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload]]></ee:set-payload></ee:message>
  </ee:transform>
</sub-flow>${extra ? `\n\n${extra}` : ''}`)

// error-handling.xml: the global error handler, which lets a failure go up after it is logged
export const errors = () => wrapMule(`<error-handler name="Global_Error_Handler">
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#['Failed in ' ++ (flow.name default 'flow') ++ ': ' ++ error.description]"/>
  </on-error-propagate>
</error-handler>`)

// the files of the project besides the main file: global.xml, common.xml and config.yaml, and more files when given
export const projectFiles = (globalBody, yaml, extra = {}) => ({
  // a body that is already a whole file (the connection helpers build one) is not wrapped a second time
  [`${M}global.xml`]: globalBody.includes('<mule') ? globalBody : glob(globalBody),
  [`${M}common.xml`]: common(),
  [`${R}config.yaml`]: yaml,
  ...extra,
})

// the two checks of a global error handler that every project with error-handling.xml keeps
export const handlerChecks = () => [
  chk('Failure scenarios', 'A failure goes up to the global error handler and is logged', { in: 'error-handling.xml', has: '<on-error-propagate[^>]*type="ANY"[^>]*> <logger level="ERROR"' }),
  chk('Failure scenarios', 'The global handler is the default handler of the application', { in: 'global.xml', has: 'defaultErrorHandler-ref="Global_Error_Handler"' }),
]

const COMMON_CHECK = chk('Project', 'The common sub-flow map-to-contract is still there', { flow: 'map-to-contract' })

// ---------- p-job-db ----------

const DB_MAIN = `<flow name="nightly-load-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <flow-ref name="announce-load"/>
  <db:select config-ref="Orders_SQL_Config">
    <db:sql>SELECT order_id, customer_id, total FROM orders WHERE order_date = CAST(GETDATE() - 1 AS DATE)</db:sql>
  </db:select>
  <flow-ref name="map-to-contract"/>
  <logger level="INFO" message="#['Loaded ' ++ sizeOf(payload) ++ ' orders']"/>
</flow>`

const dbGlobal = (host, port, user, pw) => glob(`${SECURE}

<db:config name="Orders_SQL_Config">
  <db:mssql-connection host="${host}" port="${port}" databaseName="Orders" user="${user}" password="${pw}"/>
</db:config>

<sub-flow name="announce-load">
  <logger level="INFO" message="Nightly load of yesterday's orders starts"/>
</sub-flow>`)

const DB_YAML = 'db:\n  host: "sql01.brightmart.lab"\n  port: "1433"\n  user: "mule_etl"\n'
const DB_SECURE = 'db:\n  password: "![k3Jx9eWq1mB7vZpR]"\n'

// ---------- p-job-overlap ----------

const OVERLAP_MAIN = (freq) => `<flow name="price-sync-flow">
  <scheduler disallowConcurrentExecution="true"><scheduling-strategy><fixed-frequency frequency="${freq}" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <flow-ref name="price-run-banner"/>
  <http:request method="GET" config-ref="Pricing_Config" path="/prices" responseTimeout="600000"/>
  <flow-ref name="map-to-contract"/>
  <foreach>
    <db:update config-ref="Catalog_DB_Config">
      <db:sql>UPDATE catalog SET price = :price WHERE sku = :sku</db:sql>
      <db:input-parameters>#[{ sku: payload.sku, price: payload.price }]</db:input-parameters>
    </db:update>
  </foreach>
  <logger level="INFO" message="Price sync finished"/>
</flow>`

const OVERLAP_GLOBAL = `<http:request-config name="Pricing_Config">
  <http:request-connection protocol="HTTPS" host="\${pricing.host}" port="443"/>
</http:request-config>

<db:config name="Catalog_DB_Config">
  <db:my-sql-connection host="\${catalog.db.host}" port="3306" database="catalog" user="\${catalog.db.user}" password="\${catalog.db.password}"/>
</db:config>

<sub-flow name="price-run-banner">
  <logger level="INFO" message="Price sync started"/>
</sub-flow>`

const OVERLAP_YAML = 'pricing:\n  host: "pricing.brightmart.lab"\ncatalog:\n  db:\n    host: "catalog-db.brightmart.lab"\n    user: "price_sync"\n    password: "Rotate-Me-2026"\n'

// ---------- p-job-timezone ----------

const ZONE_MAIN = (tz) => `<flow name="store-report-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 6 * * ?"${tz}/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <flow-ref name="report-window"/>
  <db:select config-ref="Stores_DB_Config">
    <db:sql>SELECT store_id, SUM(total) AS total FROM sales WHERE sale_date = CAST(GETDATE() AS DATE) GROUP BY store_id</db:sql>
  </db:select>
  <flow-ref name="map-to-contract"/>
  <email:send config-ref="Mail_SMTP_Config" fromAddress="reports@brightmart.example" subject="Store report"/>
  <logger level="INFO" message="Store report sent"/>
</flow>`

const ZONE_GLOBAL = `<db:config name="Stores_DB_Config">
  <db:generic-connection url="jdbc:postgresql://\${stores.db.host}:5432/stores" driverClassName="org.postgresql.Driver" user="\${stores.db.user}" password="\${stores.db.password}"/>
</db:config>

<email:smtp-config name="Mail_SMTP_Config">
  <email:smtp-connection host="\${smtp.host}" port="587" user="\${smtp.user}" password="\${smtp.password}"/>
</email:smtp-config>

<sub-flow name="report-window">
  <set-variable variableName="reportDate" value="#[now() as Date]"/>
</sub-flow>`

const ZONE_YAML = 'stores:\n  db:\n    host: "stores-db.brightmart.lab"\n    user: "report_reader"\n    password: "Rotate-Me-2026"\nsmtp:\n  host: "smtp.brightmart.lab"\n  user: "reports"\n  password: "Rotate-Me-2026"\n'

// ---------- p-job-dlq ----------

const DLQ_MAIN = (ver) => `<flow name="order-events-flow">
  <anypoint-mq:subscriber config-ref="MQ_Config" destination="\${queue.name}" acknowledgementMode="MANUAL"/>
  <flow-ref name="log-with-correlation-id"/>
  <flow-ref name="tag-order-source"/>
  <logger level="INFO" message="#['Creating order ' ++ payload.orderId]"/>
  <set-variable variableName="orderId" value="#[payload.orderId]"/>
  <set-variable variableName="ackToken" value="#[attributes.ackToken]"/>
  <http:request method="POST" config-ref="ERP_Config" path="/${ver}/orders"/>
  <anypoint-mq:ack config-ref="MQ_Config" acknowledgementToken="#[vars.ackToken]"/>
  <logger level="INFO" message="#['Order ' ++ vars.orderId ++ ' created in the ERP']"/>
</flow>`

const DLQ_GLOBAL = `${DEFAULT_EH}

<http:request-config name="ERP_Config">
  <http:request-connection host="\${erp.host}" port="443" protocol="HTTPS"/>
</http:request-config>

<anypoint-mq:config name="MQ_Config">
  <anypoint-mq:connection url="\${mq.url}" clientId="\${mq.client.id}" clientSecret="\${mq.client.secret}"/>
</anypoint-mq:config>

<sub-flow name="tag-order-source">
  <set-variable variableName="source" value="order-events"/>
</sub-flow>`

const DLQ_YAML = 'queue:\n  name: "order-events"\nerp:\n  host: "erp.brightmart.lab"\nmq:\n  url: "https://mq-eu-central-1.anypoint.mulesoft.com/api/v1"\n  client:\n    id: "3f9c2a71b0"\n    secret: "Rotate-Me-2026"\n'

// ---------- p-job-sftp ----------

const SFTP_MAIN = `<flow name="vendor-upload-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="1" timeUnit="HOURS"/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <flow-ref name="prepare-purchase-orders"/>
  <logger level="INFO" message="Sending purchase orders"/>
  <sftp:write config-ref="Vendor_SFTP_Config" path="#['/inbound/po-' ++ now() as String {format: 'yyyyMMddHHmm'} ++ '.csv']"/>
  <logger level="INFO" message="Purchase orders sent"/>
</flow>`

const sftpGlobal = (host, user, pw) => glob(`${DEFAULT_EH}

${SECURE}

<sftp:config name="Vendor_SFTP_Config">
  <sftp:connection host="${host}" port="22" username="${user}" password="${pw}"/>
</sftp:config>

<sub-flow name="prepare-purchase-orders">
  <flow-ref name="map-to-contract"/>
</sub-flow>`)

const SFTP_YAML = 'sftp:\n  host: "sftp.vendor.example"\n  user: "brightmart"\n'
const SFTP_SECURE = 'sftp:\n  password: "![Wq8nT2vYc5LdA0xE]"\n'

// ---------- p-fail-scheduler-twice and p-hyb-cluster-scheduler ----------

const INVOICE_GLOBAL = `<db:config name="Invoices_DB_Config">
  <db:generic-connection url="jdbc:postgresql://\${invoices.db.host}:5432/billing" driverClassName="org.postgresql.Driver" user="\${invoices.db.user}" password="\${invoices.db.password}"/>
</db:config>

<email:smtp-config name="Mail_SMTP_Config">
  <email:smtp-connection host="\${smtp.host}" port="587" user="\${smtp.user}" password="\${smtp.password}"/>
</email:smtp-config>

<sub-flow name="mark-invoice-run">
  <set-variable variableName="runId" value="#[uuid()]"/>
</sub-flow>`

const INVOICE_YAML = 'invoices:\n  db:\n    host: "billing-db.brightmart.lab"\n    user: "invoice_mailer"\n    password: "Rotate-Me-2026"\nsmtp:\n  host: "smtp.brightmart.lab"\n  user: "billing"\n  password: "Rotate-Me-2026"\n'

const INVOICE_HEAD = `<flow name="invoice-mail-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 1 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <flow-ref name="mark-invoice-run"/>
  <db:select config-ref="Invoices_DB_Config">
    <db:sql>SELECT invoice_id, customer_email, total FROM invoices WHERE status = 'OPEN'</db:sql>
  </db:select>
  <flow-ref name="map-to-contract"/>`

const INVOICE_TAIL = `  <logger level="INFO" message="Invoices mailed"/>
</flow>`

const MAIL = '<email:send config-ref="Mail_SMTP_Config" fromAddress="billing@brightmart.example" subject="Your invoice"/>'

const TWICE_BROKEN = `${INVOICE_HEAD}
  <foreach>
    ${MAIL}
  </foreach>
${INVOICE_TAIL}`

const TWICE_FIXED = `<os:object-store name="Sent_Invoices_Store" persistent="true" entryTtl="7" entryTtlUnit="DAYS"/>

${INVOICE_HEAD}
  <foreach>
    <try>
      <idempotent-message-validator idExpression="#[payload.invoice_id]" objectStore="Sent_Invoices_Store"/>
      ${MAIL}
      <error-handler>
        <on-error-continue type="MULE:DUPLICATE_MESSAGE">
          <logger level="WARN" message="#['Invoice ' ++ payload.invoice_id ++ ' was mailed before, skipped']"/>
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>
${INVOICE_TAIL}`

const HYB_FIXED = `<os:object-store name="Sent_Invoices_Store" persistent="true"/>

${INVOICE_HEAD}
  <foreach>
    <try>
      <os:store key="#[payload.invoice_id]" objectStore="Sent_Invoices_Store" failIfPresent="true">
        <os:value>#[now()]</os:value>
      </os:store>
      ${MAIL}
      <error-handler>
        <on-error-continue type="OS:KEY_ALREADY_EXISTS">
          <logger level="WARN" message="#['Invoice ' ++ payload.invoice_id ++ ' was mailed before, skipped']"/>
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>
${INVOICE_TAIL}`

const invoiceKept = () => [
  chk('Project', 'The invoices database and the mail server stay in global.xml', { in: 'global.xml', has: '<db:config name="Invoices_DB_Config".*<email:smtp-config name="Mail_SMTP_Config"' }),
  chk('Project', 'The mail settings stay in config.yaml', { in: 'config.yaml', has: 'smtp:' }),
  COMMON_CHECK,
]

// ---------- Run and Debug: the backend, the failure cases and the runs of each fix task ----------

const every = (flow) => ({ schedule: { flow } })
const now = (label, flow) => ({ label, trigger: every(flow) })

const INVOICES = { invoices: { key: 'invoice_id', rows: [
  { invoice_id: 'INV-1001', customer_email: 'asha@example.com', total: 120.5, status: 'OPEN' },
  { invoice_id: 'INV-1002', customer_email: 'liam@example.com', total: 64, status: 'OPEN' },
] } }

const invoiceRun = (extraCases = [], extraRuns = []) => ({
  scenario: { systems: { db: { tables: INVOICES } } },
  cases: [{ label: 'The invoices database is down', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } }, ...extraCases],
  requests: [now('Run the 01:00 schedule', 'invoice-mail-flow'), now('Run the schedule again after a failover', 'invoice-mail-flow')],
  runs: [
    { label: 'The open invoices are mailed', trigger: every('invoice-mail-flow'), expect: { logHas: 'Invoices mailed' } },
    { label: 'The database is down', case: 'The invoices database is down', trigger: every('invoice-mail-flow'), expect: { logHas: 'database does not answer' } },
    ...extraRuns,
  ],
})

const order = (orderId) => ({ message: { kind: 'mq', destination: '${queue.name}', payload: { orderId, customerId: 'C-501', total: 89.9 } } })

const RUN = {
  'p-job-db': {
    scenario: { systems: { db: { tables: { orders: { key: 'order_id', rows: [
      { order_id: 'ORD-7001', customer_id: 'C-501', total: 89.9, order_date: '2026-11-12' },
      { order_id: 'ORD-7002', customer_id: 'C-502', total: 45, order_date: '2026-11-12' },
    ] } } } } },
    cases: [{ label: 'The database port is refused', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } }],
    requests: [now('Run the nightly load', 'nightly-load-flow'), now('Run it again', 'nightly-load-flow')],
    runs: [
      { label: 'The orders of yesterday are loaded', trigger: every('nightly-load-flow'), expect: { logHas: 'Loaded \\d+ orders' } },
      { label: 'A refused port is logged', case: 'The database port is refused', trigger: every('nightly-load-flow'), expect: { logHas: 'database does not answer' } },
    ],
  },
  'p-job-overlap': {
    scenario: { systems: {
      http: [{ method: 'GET', path: '/prices', respond: { status: 200, body: [{ sku: 'SKU-1001', price: 12.5 }, { sku: 'SKU-1002', price: 8 }] } }],
      db: { tables: { catalog: { key: 'sku', rows: [{ sku: 'SKU-1001', price: 11 }, { sku: 'SKU-1002', price: 8 }] } } },
    } },
    cases: [{ label: 'The pricing API takes longer than the timeout', patch: { systems: { http: [{ method: 'GET', path: '/prices', latencyMs: 660000, respond: { status: 200, body: [] } }] } } }],
    requests: [now('Run the price sync', 'price-sync-flow'), now('Run it again', 'price-sync-flow')],
    runs: [
      { label: 'The prices are written to the catalogue', trigger: every('price-sync-flow'), expect: { logHas: 'Price sync finished' } },
      { label: 'A pricing API that is too slow ends the run with a timeout', case: 'The pricing API takes longer than the timeout', trigger: every('price-sync-flow'), expect: { logHas: 'Timeout exceeded' } },
    ],
  },
  'p-job-timezone': {
    scenario: { systems: { db: { tables: { sales: { key: 'sale_id', rows: [
      { sale_id: 1, store_id: 'BLR-01', total: 420, sale_date: '2026-11-13' },
      { sale_id: 2, store_id: 'BLR-01', total: 80, sale_date: '2026-11-13' },
      { sale_id: 3, store_id: 'KOL-02', total: 150, sale_date: '2026-11-13' },
    ] } } } } },
    cases: [{ label: 'The mail server is down', patch: { systems: { email: { fault: 'CONNECTIVITY' } } } }],
    requests: [now('Run the store report', 'store-report-flow'), now('Run it again', 'store-report-flow')],
    runs: [
      { label: 'The report is mailed', trigger: every('store-report-flow'), expect: { logHas: 'Store report sent' } },
      { label: 'A mail server that is down is logged', case: 'The mail server is down', trigger: every('store-report-flow'), expect: { logHas: 'mail server' } },
    ],
  },
  'p-job-dlq': {
    scenario: { systems: { http: [
      { method: 'POST', path: '/v2/orders', respond: { status: 201, body: { result: 'created' } } },
      { method: 'POST', path: '/v1/orders', respond: { status: 404, body: { message: 'Version 1 of the API is retired' } } },
    ] } },
    cases: [{ label: 'The ERP answers 503', patch: { systems: { http: [{ method: 'POST', path: '/v2/orders', respond: { status: 503, body: { message: 'Maintenance' } } }] } } }],
    requests: [{ label: 'Deliver order ORD-7001', trigger: order('ORD-7001') }, { label: 'Deliver order ORD-7002', trigger: order('ORD-7002') }],
    runs: [
      { label: 'The order is created in the ERP', trigger: order('ORD-7001'), expect: { logHas: 'Order ORD-7001 created in the ERP' } },
      { label: 'A failed call goes up as an error', case: 'The ERP answers 503', trigger: order('ORD-7001'), expect: { logHas: 'service unavailable' } },
    ],
  },
  'p-job-sftp': {
    scenario: { systems: {} },
    cases: [{ label: 'The SFTP server refuses the connection', patch: { systems: { files: { fault: 'CONNECTIVITY' } } } }],
    requests: [now('Run the hourly upload', 'vendor-upload-flow'), now('Run it again', 'vendor-upload-flow')],
    runs: [
      { label: 'The purchase orders are sent', trigger: every('vendor-upload-flow'), expect: { logHas: 'Purchase orders sent' } },
      { label: 'A refused connection is logged', case: 'The SFTP server refuses the connection', trigger: every('vendor-upload-flow'), expect: { logHas: 'Could not connect to the SFTP server' } },
    ],
  },
  'p-fail-scheduler-twice': invoiceRun(
    [{ label: 'INV-1001 was mailed by the other replica', patch: { systems: { objectStore: { Sent_Invoices_Store: { 'INV-1001': true } } } } }],
    [{ label: 'An invoice that was mailed before is skipped', case: 'INV-1001 was mailed by the other replica', trigger: every('invoice-mail-flow'), expect: { logHas: 'INV-1001 was mailed before[\\s\\S]*Invoices mailed', handled: 'DUPLICATE_MESSAGE' } }],
  ),
  'p-hyb-cluster-scheduler': invoiceRun(),
}

export const FIX = {
  'p-job-db': {
    after: 'Find the cause',
    app: 'orders-nightly-load',
    ...RUN['p-job-db'],
    how: `${OPEN} orders-nightly-load is open and has a main file, a global file, a common file and config.yaml. The Task tab names the properties of the application. Find where the database connection is written, and ask which values the platform can change without a new build. The lines of the list tick when the project meets them.`,
    brief: 'orders-nightly-load copies the orders of yesterday from SQL Server at 02:00. Last night it failed with DB:CONNECTIVITY because the port was refused. The team had to guess where the port is set, and the password is readable in the XML.\n\nThe application has the properties `db.host`, `db.port`, `db.user` and the protected property `db.password`. Make the database connection take every value from them, so the port is changed in Runtime Manager and not in the code. Keep the schedule at 02:00 and the query.\n\nThe project has a main file with the flow, a global file, a common file with sub-flows and config.yaml.',
    xml: DB_MAIN,
    files: projectFiles(dbGlobal('sql01.brightmart.lab', '1443', 'mule_etl', 'Nightly-2026'), DB_YAML, { [`${R}secure.yaml`]: DB_SECURE }),
    fixedFiles: { [`${M}global.xml`]: dbGlobal('${db.host}', '${db.port}', '${db.user}', '${secure::db.password}') },
    fixed: DB_MAIN,
    checks: [
      chk('Connection', 'The host comes from db.host', { in: 'global.xml', has: 'host="\\$\\{db\\.host\\}"' }),
      chk('Connection', 'The port comes from db.port', { in: 'global.xml', has: 'port="\\$\\{db\\.port\\}"' }),
      chk('Connection', 'The password comes from the protected property db.password', { in: 'global.xml', has: 'password="\\$\\{secure::db\\.password\\}"' }),
      chk('Connection', 'No port number or password is written in the connection', { in: 'global.xml', not: '<db:mssql-connection[^>]*(port="\\d|password="[^$])' }),
      chk('Schedule', 'The job still runs at 02:00', { flow: 'nightly-load-flow', has: 'expression="0 0 2 \\* \\* \\?"' }),
      chk('Flow', 'The query for the orders of yesterday stays', { flow: 'nightly-load-flow', has: 'SELECT order_id, customer_id, total FROM orders' }),
      chk('Project', 'config.yaml holds the host and the port', { in: 'config.yaml', has: 'host:.*port:' }),
      COMMON_CHECK,
    ],
  },
  'p-job-overlap': {
    after: 'Choose a fix',
    app: 'price-sync',
    ...RUN['p-job-overlap'],
    how: `${OPEN} price-sync is open and has a main file, a global file, a common file and config.yaml. The Task tab gives the time one run takes. Find the scheduler, compare the interval with the length of a run, and think about what the protection against two runs at once does. The lines of the list tick when the project meets them.`,
    brief: 'price-sync should start every 10 minutes, but a run now takes 14 minutes, so every second start is skipped and prices arrive late. A teammate wants to switch the protection against two runs at the same time off. Two runs would write the same prices at once, so that protection stays.\n\nChange the schedule so that a run is always finished before the next start, with the run length of 14 minutes. Keep the unit in minutes.\n\nThe project has a main file with the flow, a global file with the pricing and catalogue connections, a common file with sub-flows and config.yaml.',
    xml: OVERLAP_MAIN(10),
    files: projectFiles(OVERLAP_GLOBAL, OVERLAP_YAML),
    fixed: OVERLAP_MAIN(20),
    checks: [
      chk('Schedule', 'The interval is longer than a run of 14 minutes', { flow: 'price-sync-flow', has: '<fixed-frequency(?=[^>]*frequency="(1[5-9]|[2-9]\\d|\\d{3,})")(?=[^>]*timeUnit="MINUTES")|<fixed-frequency(?=[^>]*frequency="[1-9])(?=[^>]*timeUnit="HOURS")' }),
      chk('Schedule', 'The protection against two runs at once stays', { flow: 'price-sync-flow', has: '<scheduler[^>]*disallowConcurrentExecution="true"' }),
      chk('Schedule', 'The protection is not switched off', { not: 'disallowConcurrentExecution="false"' }),
      chk('Flow', 'The flow still updates the catalogue', { flow: 'price-sync-flow', has: '<db:update[^>]*config-ref="Catalog_DB_Config"' }),
      chk('Flow', 'The request for the prices keeps its long timeout', { flow: 'price-sync-flow', has: '<http:request[^>]*responseTimeout="600000"' }),
      chk('Project', 'The pricing host and the catalogue database stay in global.xml', { in: 'global.xml', has: '<http:request-config name="Pricing_Config".*<db:config name="Catalog_DB_Config"' }),
      chk('Project', 'config.yaml holds the pricing host', { in: 'config.yaml', has: 'pricing:' }),
      COMMON_CHECK,
    ],
  },
  'p-job-timezone': {
    after: 'Find the cause',
    app: 'store-report',
    ...RUN['p-job-timezone'],
    how: `${OPEN} store-report is open and has a main file, a global file, a common file and config.yaml. The Task tab says where the stores are. Find the cron scheduler and ask in which time zone the expression is read when nothing says so. The lines of the list tick when the project meets them.`,
    brief: 'store-report must be mailed at 06:00 in Kolkata. It arrives at 11:30 there, because the cron expression is read in UTC.\n\nMake the scheduler fire at 06:00 Kolkata time. Keep the expression `0 0 6 * * ?`, because a fixed shift of the hour in the expression breaks when daylight saving time changes somewhere else.\n\nThe project has a main file with the flow, a global file with the database and mail connections, a common file with sub-flows and config.yaml.',
    xml: ZONE_MAIN(''),
    files: projectFiles(ZONE_GLOBAL, ZONE_YAML),
    fixed: ZONE_MAIN(' timeZone="Asia/Kolkata"'),
    checks: [
      chk('Schedule', 'The scheduler has the time zone Asia/Kolkata', { flow: 'store-report-flow', has: '<cron[^>]*timeZone="Asia/Kolkata"' }),
      chk('Schedule', 'The expression still reads 06:00', { flow: 'store-report-flow', has: '<cron[^>]*expression="0 0 6 \\* \\* \\?"' }),
      chk('Schedule', 'The hour is not shifted in the expression', { not: 'expression="0 30 0 ' }),
      chk('Flow', 'The flow still sends the report', { flow: 'store-report-flow', has: '<email:send[^>]*config-ref="Mail_SMTP_Config"' }),
      chk('Flow', 'The report still reads the sales of the day by store', { flow: 'store-report-flow', has: 'GROUP BY store_id' }),
      chk('Project', 'The database and the mail server stay in global.xml', { in: 'global.xml', has: '<db:config name="Stores_DB_Config".*<email:smtp-config name="Mail_SMTP_Config"' }),
      chk('Project', 'config.yaml holds the mail settings', { in: 'config.yaml', has: 'smtp:' }),
      COMMON_CHECK,
    ],
  },
  'p-job-dlq': {
    after: 'Find the cause',
    app: 'order-events-consumer',
    ...RUN['p-job-dlq'],
    how: `${OPEN} order-events-consumer is open and has a main file, a global file, a common file, a file for the error handler and config.yaml. The Task tab says what the ERP release changed. Find the request that creates the order: the messages in the dead letter queue are fine, so look at where the request goes. The lines of the list tick when the project meets them.`,
    brief: 'order-events-consumer takes orders from the queue and creates them in the ERP. Since the ERP release this morning every call is answered with 404, each order is delivered 10 times and then lands in the dead letter queue. The ERP retired version 1 of its API and serves version 2.\n\nMake the flow call the version the ERP serves now. Keep the queue name from the property and acknowledge the message only after the ERP has created the order. A failed call must still go up as an error, so that the broker redelivers the message.\n\nThe project has a main file with the flow, a global file with the ERP and queue connections, a common file with sub-flows, a file for the error handler and config.yaml.',
    xml: DLQ_MAIN('v1'),
    files: projectFiles(DLQ_GLOBAL, DLQ_YAML, { [`${M}error-handling.xml`]: errors() }),
    fixed: DLQ_MAIN('v2'),
    checks: [
      chk('Flow', 'The flow calls version 2 of the ERP', { flow: 'order-events-flow', has: '<http:request[^>]*path="/v2/orders"' }),
      chk('Flow', 'The retired version 1 is not called any more', { not: '/v1/' }),
      chk('Flow', 'The queue name still comes from the property', { flow: 'order-events-flow', has: '<anypoint-mq:subscriber[^>]*destination="\\$\\{queue\\.name\\}"' }),
      chk('Flow', 'The message is acknowledged after the request', { flow: 'order-events-flow', has: '<http:request[^>]*>(?:(?!</(?:sub-)?flow>).)*?<anypoint-mq:ack' }),
      chk('Failure scenarios', 'A failed call is not swallowed, so the queue redelivers it', { in: 'error-handling.xml', not: '<on-error-continue' }),
      ...handlerChecks(),
      chk('Project', 'The ERP host and the queue name are properties in config.yaml', { in: 'config.yaml', has: 'queue:.*erp:' }),
      COMMON_CHECK,
    ],
  },
  'p-job-sftp': {
    after: 'Find the new password',
    app: 'vendor-sftp-upload',
    ...RUN['p-job-sftp'],
    how: `${OPEN} vendor-sftp-upload is open and has a main file, a global file, a common file, a file for the error handler and config.yaml. The Task tab names the properties of the application. Find the SFTP connection: the vendor will rotate the password again, so ask where that value should live. The lines of the list tick when the project meets them.`,
    brief: 'vendor-sftp-upload sends purchase orders every hour. Since 07:00 every run fails with SFTP:INVALID_CREDENTIALS because the vendor rotated the password. The old password is written in the XML and everybody who opens the project can read it.\n\nThe application has the properties `sftp.host` and `sftp.user` and the protected property `sftp.password`. Make the connection take host, user and password from them, so the next rotation is a change in Runtime Manager and not in the code. Keep the hourly schedule.\n\nThe project has a main file with the flow, a global file with the SFTP connection, a common file with sub-flows, a file for the error handler and config.yaml.',
    xml: SFTP_MAIN,
    files: projectFiles(sftpGlobal('sftp.vendor.example', 'brightmart', 'Vendor-Old-10'), SFTP_YAML, { [`${M}error-handling.xml`]: errors(), [`${R}secure.yaml`]: SFTP_SECURE }),
    fixedFiles: { [`${M}global.xml`]: sftpGlobal('${sftp.host}', '${sftp.user}', '${secure::sftp.password}') },
    fixed: SFTP_MAIN,
    checks: [
      chk('Connection', 'The password comes from the protected property sftp.password', { in: 'global.xml', has: 'password="\\$\\{secure::sftp\\.password\\}"' }),
      chk('Connection', 'The host comes from sftp.host', { in: 'global.xml', has: 'host="\\$\\{sftp\\.host\\}"' }),
      chk('Connection', 'The user comes from sftp.user', { in: 'global.xml', has: 'username="\\$\\{sftp\\.user\\}"' }),
      chk('Connection', 'No password is written in the connection', { in: 'global.xml', not: '<sftp:connection[^>]*password="[^$]' }),
      chk('Schedule', 'The job still runs every hour', { flow: 'vendor-upload-flow', has: '<fixed-frequency[^>]*frequency="1"[^>]*timeUnit="HOURS"' }),
      chk('Flow', 'The file is still written to the inbound folder of the vendor', { flow: 'vendor-upload-flow', has: '<sftp:write[^>]*path="#\\[.?/inbound/' }),
      ...handlerChecks(),
      chk('Project', 'config.yaml holds the host and the user', { in: 'config.yaml', has: 'host:.*user:' }),
      COMMON_CHECK,
    ],
  },
  'p-fail-scheduler-twice': {
    after: 'Other fixes',
    app: 'invoice-mailer',
    ...RUN['p-fail-scheduler-twice'],
    how: `${OPEN} invoice-mailer is open and has a main file, a global file, a common file and config.yaml. The Task tab says what Finance needs. Clustering is the fix in the console, but a run can still repeat when a node fails over: find what stops the second mail of an invoice that was already sent. The lines of the list tick when the project meets them.`,
    brief: 'invoice-mailer emails the open invoices at 01:00. After the API went to 2 replicas without clustering, every customer got each invoice twice, because each replica ran the schedule. Clustering is switched on in Runtime Manager. The flow must also be safe when it runs twice, for example after a new primary replica takes over.\n\nKeep a marker for each invoice in a persistent Object Store, so an invoice that was mailed before is skipped and logged and the other invoices go on. Keep the schedule and the mail.\n\nThe project has a main file with the flow, a global file with the database and mail connections, a common file with sub-flows and config.yaml.',
    xml: TWICE_BROKEN,
    files: projectFiles(INVOICE_GLOBAL, INVOICE_YAML),
    fixed: TWICE_FIXED,
    checks: [
      chk('Idempotency', 'A persistent Object Store keeps the sent invoices', { has: '<os:object-store[^>]*persistent="true"' }),
      chk('Idempotency', 'The invoice ID decides whether an invoice was sent', { flow: 'invoice-mail-flow', has: '<idempotent-message-validator[^>]*idExpression="#\\[payload\\.invoice_id\\]"' }),
      chk('Idempotency', 'The check comes before the mail is sent', { flow: 'invoice-mail-flow', has: '<idempotent-message-validator[^>]*>(?:(?!</(?:sub-)?flow>).)*?<email:send' }),
      chk('Failure scenarios', 'A duplicate is skipped and the loop goes on', { flow: 'invoice-mail-flow', has: '<on-error-continue[^>]*type="MULE:DUPLICATE_MESSAGE"' }),
      chk('Schedule', 'The schedule at 01:00 stays', { flow: 'invoice-mail-flow', has: 'expression="0 0 1 \\* \\* \\?"' }),
      ...invoiceKept(),
    ],
  },
  'p-hyb-cluster-scheduler': {
    after: 'Which node runs it',
    app: 'invoice-mailer',
    ...RUN['p-hyb-cluster-scheduler'],
    how: `${OPEN} invoice-mailer is open and has a main file, a global file, a common file and config.yaml. The Task tab says what Finance needs. The cluster makes the primary node run the schedule, and a run can repeat when a new primary takes over. Find what the nodes share that can remember a mailed invoice. The lines of the list tick when the project meets them.`,
    brief: 'invoice-mailer runs on the two servers of Brightmart and emails the open invoices at 01:00. Customers got each invoice twice while the servers were a server group. In a cluster the nodes share Object Store data, and the flow must use it: a run that repeats after a failover must not mail an invoice a second time.\n\nWrite a marker for each invoice into a persistent Object Store before the mail goes out, and fail when the marker is already there. An invoice that was mailed before is skipped and logged, and the other invoices go on. Keep the schedule and the mail.\n\nThe project has a main file with the flow, a global file with the database and mail connections, a common file with sub-flows and config.yaml.',
    xml: TWICE_BROKEN,
    files: projectFiles(INVOICE_GLOBAL, INVOICE_YAML),
    fixed: HYB_FIXED,
    checks: [
      chk('Idempotency', 'A persistent Object Store keeps the sent invoices', { has: '<os:object-store[^>]*persistent="true"' }),
      chk('Idempotency', 'The marker of an invoice is stored under its ID and fails when present', { flow: 'invoice-mail-flow', has: '<os:store(?=[^>]*key="#\\[payload\\.invoice_id\\]")(?=[^>]*failIfPresent="true")' }),
      chk('Failure scenarios', 'A duplicate is skipped and the loop goes on', { flow: 'invoice-mail-flow', has: '<on-error-continue[^>]*type="OS:KEY_ALREADY_EXISTS"' }),
      chk('Idempotency', 'The marker is written before the mail is sent', { flow: 'invoice-mail-flow', has: '</os:store>(?:(?!</(?:sub-)?flow>).)*?<email:send' }),
      chk('Schedule', 'The schedule at 01:00 stays', { flow: 'invoice-mail-flow', has: 'expression="0 0 1 \\* \\* \\?"' }),
      ...invoiceKept(),
    ],
  },
}
