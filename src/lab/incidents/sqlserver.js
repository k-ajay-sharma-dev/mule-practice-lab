// Production incidents of the sqlserver failures: what is done in the consoles. The contract is in ./index.js.
// The helpers for the databases and the properties are used by ./oracle.js too.
import { fixedText, incidentPath } from '../incident-file.js'
import { packages } from '../incident.js'
import { addMonAlert } from '../platform.js'
import { defaultDatabases, runSql, serverOf, tablesOf } from '../platform-db.js'
import { ackMessage } from '../platform-mq.js'
import { prop, dbKill, app, apply, running, queue, msg, seedQueues, messagesOf } from './kit.js'
import { inStudio } from './second.js'

// ---------- databases ----------

// runs a script in the query window of the server, on a state being seeded
export const seedSql = (s, server, script) => {
  s.databases ??= defaultDatabases(s.clock)
  s.databases = runSql(s, server, script).state.databases
}
export const tableOf = (s, server, key) => {
  const srv = serverOf(s, server)
  return srv ? tablesOf(srv)[key] : undefined
}
export const dbAction = (server, script, how, done, seed = () => {}) => ({
  where: 'Databases',
  how: () => how,
  seed: (s) => {
    s.databases ??= defaultDatabases(s.clock)
    seed(s)
  },
  done: (s) => Boolean(serverOf(s, server)) && done(s, serverOf(s, server)),
  solve: (s) => runSql(s, server, script).state,
})

// the sessions of the application that hang: the console shows their statement and, for a runaway query, that it runs
export const hung = (server, ids, session) => {
  const action = dbKill(server, ids)
  const ora = server.endsWith('-ora')
  return {
    ...action,
    how: () => `Databases, ${server}, ${ora ? 'Sessions' : 'Activity Monitor'}. Find the sessions of the application that hang (${ids.join(', ')}). Click one to read its statement, then ${ora ? 'use Kill Session' : 'right-click it and choose Kill Process'}, for each of them.`,
    seed: (s, f) => {
      action.seed(s, f)
      for (const x of serverOf(s, server).sessions) if (ids.includes(x.id)) Object.assign(x, session)
    },
  }
}

// ---------- Runtime Manager properties ----------

// several properties changed at once: [key, before, after]
export const props = (...list) => {
  const wanted = Object.fromEntries(list.map(([k, , to]) => [k, to]))
  return {
    where: 'Runtime Manager',
    how: (f) => `Runtime Manager, ${f.app}, Settings, Properties: set ${list.map(([k, , to]) => `${k} to ${to}`).join(' and ')} and Apply Changes.`,
    seed: (s, f) => void (app(s, f).props = { ...app(s, f).props, ...Object.fromEntries(list.map(([k, from]) => [k, from])) }),
    done: (s, f) => list.every(([k, , to]) => String(app(s, f)?.props?.[k] ?? '').trim() === to) && running(s, f),
    solve: (s, f) => apply(s, f, { props: { ...app(s, f).props, ...wanted } }),
  }
}

// ---------- Studio ----------

// the migration of a lab whose first fix is made in the database is already in the project, so that the jar of the second
// change is built from a project whose script is right
const afterMigration = (action) => ({
  ...action,
  seed(s, f) {
    action.seed(s, f)
    s.studio.find((x) => x.name === f.app).files[incidentPath(f)] = fixedText(f)
  },
})

// a change of tonight that is code: its jar behaves as before (keeps), and counts once it is deployed
export const tonightInStudio = (action) => ({
  ...action,
  keeps: action.built,
  seed(s, f) {
    action.seed(s, f)
    app(s, f).store.jarAtStart = app(s, f).jar ?? null
  },
  done: (s, f) => Boolean(app(s, f)) && (app(s, f).jar ?? null) !== app(s, f).store.jarAtStart && app(s, f).pkg === packages(f).broken && running(s, f),
})

// ---------- the actions ----------

const ORDER_LINE = 'dbo.ORDER_LINE'
const createIndex = dbAction(
  'brightmart-sql',
  'CREATE NONCLUSTERED INDEX IX_ORDER_LINE_shipment_ref ON dbo.ORDER_LINE (shipment_ref) WITH (ONLINE = ON);',
  'Databases, brightmart-sql, New Query. This is migration V42: create a nonclustered index on dbo.ORDER_LINE for the column the UPDATE filters on (WHERE shipment_ref = ...), online. Display Estimated Execution Plan of that UPDATE shows the difference.',
  (s) => Boolean(tableOf(s, 'brightmart-sql', ORDER_LINE)?.indexes.some((i) => i.columns[0].toLowerCase() === 'shipment_ref')),
  (s) => {
    seedSql(s, 'brightmart-sql', "CREATE TABLE dbo.ORDER_LINE (order_id varchar(12) NOT NULL, line_no int NOT NULL, shipment_ref varchar(20), line_status varchar(20), status_at datetime2, CONSTRAINT PK_ORDER_LINE PRIMARY KEY CLUSTERED (order_id, line_no)); INSERT INTO dbo.ORDER_LINE (order_id, line_no, shipment_ref, line_status) VALUES ('O-1001', 1, 'SHP-88120', 'PACKED'), ('O-1002', 1, 'SHP-88121', 'PACKED');")
    tableOf(s, 'brightmart-sql', ORDER_LINE).count = 18200000
  },
)
const snapshot = dbAction(
  'brightmart-sql',
  'ALTER DATABASE BrightmartOrders SET READ_COMMITTED_SNAPSHOT ON;',
  'Databases, brightmart-sql, New Query. This is migration V57, run in the quiet window: turn READ_COMMITTED_SNAPSHOT on for the database BrightmartOrders, so readers no longer wait for the writer.',
  (s, srv) => srv.rcsi === true,
)

// look in the database what is already stored, then delete only those events from the dead letter queue
const BOOKINGS_DLQ = 'carrier-bookings-dlq'
const bookings = {
  where: 'MQ',
  how: () => `Databases: SELECT * FROM dbo.SHIPMENT_BOOKING shows what is already stored. MQ: open ${BOOKINGS_DLQ}, Message Browser, Get Messages. Delete the events whose booking_ref is in the table and keep the others.`,
  seed: (s) => {
    seedSql(s, 'brightmart-sql', "CREATE TABLE dbo.SHIPMENT_BOOKING (booking_ref varchar(20) NOT NULL, carrier varchar(20), status varchar(20), CONSTRAINT UQ_BOOKING_ref PRIMARY KEY (booking_ref)); INSERT INTO dbo.SHIPMENT_BOOKING (booking_ref, carrier, status) VALUES ('BK-5001', 'Bayline', 'BOOKED'), ('BK-5002', 'Bayline', 'BOOKED');")
    seedQueues(s, [queue('carrier-bookings', { dlq: BOOKINGS_DLQ }), queue(BOOKINGS_DLQ, { messages: [1, 2, 3].map((n) => msg(`m-bk${n}`, { booking_ref: `BK-500${n}`, carrier: 'Bayline' })) })])
  },
  done: (s) => messagesOf(s, BOOKINGS_DLQ).map((m) => m.id).join() === 'm-bk3',
  solve: (s) => ackMessage(ackMessage(s, BOOKINGS_DLQ, 'm-bk1'), BOOKINGS_DLQ, 'm-bk2'),
}

export const QUICK = {
  'sqlserver-deadlock-opposite-order': prop('goods.receipt.initialState', 'started', 'stopped'),
  'sqlserver-slow-query-missing-index': prop('shipment.subscriber.initialState', 'started', 'stopped'),
  'sqlserver-pool-exhausted': prop('mq.concurrency', '32', '4'),
  'sqlserver-ag-failover': prop('mssql.host', 'sqlnode-a', 'sqlnode-b'),
  'sqlserver-no-query-timeout': hung('brightmart-sql', [62, 65, 68], { status: 'running', openTran: 0, tranStarted: null, sql: 'SELECT p.sku, p.list_price, c.net_price\nFROM PRICE_LIST p\nJOIN CUSTOMER_PRICE c ON c.sku = p.sku\nWHERE c.customer_id = @P0' }),
  'sqlserver-manual-begin-transaction': hung('brightmart-sql', [118, 131], { sql: 'BEGIN TRANSACTION' }),
  'sqlserver-duplicate-key-on-retry': bookings,
  'sqlserver-readers-blocked-by-update': prop('stock.reload.cron', '0 0/15 * * * ?', '0 0 22 * * ?'),
  'sqlserver-row-by-row-insert': prop('sales.load.cron', '0 0 2 * * ?', '0 0 22 * * ?'),
  'sqlserver-merge-race-duplicate': prop('profile.sync.maxConcurrency', '16', '1'),
  'sqlserver-datetime-watermark-gap': prop('price.poll.overlapSeconds', '0', '5'),
  'sqlserver-varchar-nvarchar-scan': tonightInStudio(
    inStudio({
      name: 'order-lookup-recent',
      before: '<db:select config-ref="Order_DB">\n  <db:sql><![CDATA[SELECT order_id, status FROM ORDER_HEADER WHERE customer_ref = :ref]]></db:sql>\n</db:select>',
      after: '<db:select config-ref="Order_DB">\n  <db:sql><![CDATA[SELECT order_id, status FROM ORDER_HEADER WHERE customer_ref = :ref\nAND created_at >= DATEADD(day, -30, SYSUTCDATETIME())]]></db:sql>\n</db:select>',
      need: [/created_at\s*>=?\s*DATEADD\s*\(\s*day\s*,\s*-30/i],
      say: 'limit the select to the orders of the last 30 days (created_at against DATEADD).',
    }),
  ),
  'sqlserver-bulk-one-bad-row': tonightInStudio(
    inStudio({
      name: 'returns-trim',
      before: '<set-payload value="#[payload map ((r) -> r)]"/>',
      after: '<set-payload value="#[payload map ((r) -> r update { case .reason_text -> (r.reason_text default \'\')[0 to 99] })]"/>',
      need: [/reason_text[^"]*\[\s*0\s*to\s*99\s*\]/],
      say: 'cut reason_text to 100 characters ([0 to 99]) in the mapping.',
    }),
  ),
}

// the fix counts once the property that paused the flow tonight is back, so the application can run again
const resumed = (action, key, value) => ({
  ...action,
  done: (s, f) => action.done(s, f) && String(app(s, f)?.props?.[key] ?? '').trim() === value,
  solve: (s, f) => {
    const next = action.solve(s, f)
    return apply(next, f, { props: { ...app(next, f).props, [key]: value } })
  },
})

export const FIX = {
  'sqlserver-slow-query-missing-index': resumed(createIndex, 'shipment.subscriber.initialState', 'started'),
  'sqlserver-readers-blocked-by-update': resumed(snapshot, 'stock.reload.cron', '0 0/15 * * * ?'),
}

// a permanent fix made in the database: nothing to commit or redeploy, and the paused flow is started again
const migration = (extra) => (lab) => ({
  ...lab,
  jira: { ...lab.jira, acceptance: ['The data flows again', 'The migration has run on the database and the logs show that it works', lab.jira.acceptance[2]] },
  steps: lab.steps.map((x) => (x.title === 'Fix the cause in Databases' ? { ...x, how: `${x.how} ${extra} Then move the lab clock 1 minute: the step ticks when the application has run again.` } : x)),
})

// where the database error alert is made
const reconnect = props(['db.reconnect.count', '3', '60'], ['db.reconnect.frequency', '2000', '5000'])
const alerting = (s, f) => s.monAlerts.some((a) => a.name_ === f.app && a.metric === 'Message Error Count' && a.enabled)
const reconnectAndAlert = {
  where: 'Runtime Manager and Monitoring',
  how: (f) => `${reconnect.how(f)} Then Monitoring, Alerts, New Alert: resource Application ${f.app}, metric Message Error Count, so that the next DB:CONNECTIVITY errors reach the team.`,
  seed: reconnect.seed,
  done: (s, f) => reconnect.done(s, f) && alerting(s, f),
  solve: (s, f) => addMonAlert(reconnect.solve(s, f), { title: 'Database connectivity errors', resource: 'Application', name_: f.app, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, recipients: 'integration-oncall@brightmart.lab' }),
}

export const OVERRIDES = {
  'sqlserver-slow-query-missing-index': migration('Then Runtime Manager: set shipment.subscriber.initialState back to started, so the waiting events are read.'),
  'sqlserver-readers-blocked-by-update': migration('Then Runtime Manager: set stock.reload.cron back to 0 0/15 * * * ?.'),
}

export const SECOND = {
  'sqlserver-pool-exhausted': props(['db.pool.max', '30', '12'], ['mq.concurrency', '24', '10']),
  'sqlserver-ag-failover': reconnectAndAlert,
  'sqlserver-deadlock-opposite-order': inStudio({
    name: 'order-allocate-retry',
    before: `<until-successful maxRetries="3" millisBetweenRetries="500">
  <flow-ref name="allocate-one-order"/>
</until-successful>`,
    after: `<try>
  <until-successful maxRetries="3" millisBetweenRetries="500">
    <flow-ref name="allocate-one-order"/>
  </until-successful>
  <error-handler>
    <on-error-continue type="MULE:RETRY_EXHAUSTED">
      <logger level="WARN" message="#['Order ' ++ payload.order_id ++ ' left NEW for the next run']"/>
    </on-error-continue>
  </error-handler>
</try>`,
    need: [/<on-error-continue[^>]*MULE:RETRY_EXHAUSTED[\s\S]*<\/on-error-continue>/, /<until-successful/],
    say: 'wrap the Until Successful in a Try whose On Error Continue catches the exhausted retries, logs the order and leaves it NEW.',
  }),
  'sqlserver-slow-query-missing-index': afterMigration(inStudio({
    name: 'shipment-status-update',
    before: `<db:update config-ref="Stock_DB">
  <db:sql><![CDATA[UPDATE dbo.ORDER_LINE SET line_status = :status, status_at = SYSUTCDATETIME()
WHERE shipment_ref = :ref]]></db:sql>
  <db:input-parameters>#[{ status: payload.status, ref: payload.shipmentRef }]</db:input-parameters>
</db:update>`,
    after: `<db:update config-ref="Stock_DB">
  <db:sql><![CDATA[UPDATE dbo.ORDER_LINE SET line_status = :status, status_at = :eventTime
WHERE shipment_ref = :ref]]></db:sql>
  <db:input-parameters>#[{ status: payload.status, ref: payload.shipmentRef, eventTime: payload.eventTime }]</db:input-parameters>
</db:update>`,
    need: [/status_at\s*=\s*:eventTime/i, /eventTime\s*:\s*payload\.eventTime/],
    say: 'write the time of the carrier event: set status_at to the parameter :eventTime and pass eventTime from the payload.',
  })),
  'sqlserver-report-no-paging': inStudio({
    name: 'stock-report-page',
    before: `<db:select config-ref="Stock_DB">
  <db:sql><![CDATA[SELECT store_id, sku, qty_on_hand FROM STOCK_LEVEL
ORDER BY store_id, sku OFFSET :skip ROWS FETCH NEXT :size ROWS ONLY]]></db:sql>
  <db:input-parameters>#[{ skip: vars.page * vars.size, size: vars.size }]</db:input-parameters>
</db:select>`,
    after: `<db:select config-ref="Stock_DB">
  <db:sql><![CDATA[SELECT TOP (:size) store_id, sku, qty_on_hand FROM STOCK_LEVEL
WHERE store_id > :lastStore OR (store_id = :lastStore AND sku > :lastSku)
ORDER BY store_id, sku]]></db:sql>
  <db:input-parameters>#[{ size: vars.size, lastStore: vars.lastStore, lastSku: vars.lastSku }]</db:input-parameters>
</db:select>`,
    need: [/TOP\s*\(?\s*:size/i, /store_id\s*>\s*:lastStore/i, /sku\s*>\s*:lastSku/i],
    say: 'use keyset paging: TOP (:size) rows after the last key, where store_id is greater than :lastStore, or equal with sku greater than :lastSku.',
  }),
  'sqlserver-no-query-timeout': inStudio({
    name: 'price-lookup-guard',
    before: `<error-handler name="price-errors">
  <on-error-continue type="DB:QUERY_EXECUTION">
    <set-variable variableName="httpStatus" value="503"/>
  </on-error-continue>
</error-handler>`,
    after: `<error-handler name="price-errors">
  <on-error-continue type="DB:QUERY_EXECUTION">
    <os:store key="#[attributes.uriParams.customerId]" objectStore="Slow_Customers">
      <os:value>#[now()]</os:value>
    </os:store>
    <set-variable variableName="httpStatus" value="503"/>
    <set-variable variableName="outboundHeaders" value="#[{ 'Retry-After': '60' }]"/>
  </on-error-continue>
</error-handler>`,
    need: [/<os:store[^>]*customerId/, /Retry-After/],
    say: 'in the error handler, remember the customer in the Object Store Slow_Customers (60 second TTL) with os:store, and answer with a Retry-After header.',
  }),
  'sqlserver-duplicate-key-on-retry': inStudio({
    name: 'booking-merge',
    before: `<db:update config-ref="Booking_DB">
  <db:sql><![CDATA[MERGE dbo.SHIPMENT_BOOKING WITH (HOLDLOCK) AS t
USING (SELECT :ref AS booking_ref) AS s ON t.booking_ref = s.booking_ref
WHEN NOT MATCHED THEN INSERT (booking_ref, carrier, version) VALUES (:ref, :carrier, :version);]]></db:sql>
</db:update>`,
    after: `<db:update config-ref="Booking_DB">
  <db:sql><![CDATA[MERGE dbo.SHIPMENT_BOOKING WITH (HOLDLOCK) AS t
USING (SELECT :ref AS booking_ref) AS s ON t.booking_ref = s.booking_ref
WHEN MATCHED AND t.version < :version THEN UPDATE SET carrier = :carrier, version = :version
WHEN NOT MATCHED THEN INSERT (booking_ref, carrier, version) VALUES (:ref, :carrier, :version);]]></db:sql>
</db:update>`,
    need: [/WHEN MATCHED AND t\.version\s*<\s*:version\s+THEN\s+UPDATE/i, /WHEN NOT MATCHED/i],
    say: 'add a WHEN MATCHED branch to the MERGE that updates the booking only when the version of the event is newer than the stored one.',
  }),
  'sqlserver-readers-blocked-by-update': afterMigration(inStudio({
    name: 'reserve-stock',
    before: `<db:select config-ref="Stock_DB">
  <db:sql><![CDATA[SELECT qty_available FROM dbo.STOCK_LEVEL WHERE store_id = :store AND sku = :sku]]></db:sql>
</db:select>
<choice>
  <when expression="#[payload[0].qty_available >= vars.qty]">
<db:update config-ref="Stock_DB">
  <db:sql><![CDATA[UPDATE dbo.STOCK_LEVEL SET qty_available = qty_available - :qty
WHERE store_id = :store AND sku = :sku]]></db:sql>
</db:update>
  </when>
</choice>`,
    after: `<db:update config-ref="Stock_DB">
  <db:sql><![CDATA[UPDATE dbo.STOCK_LEVEL SET qty_available = qty_available - :qty
WHERE store_id = :store AND sku = :sku AND qty_available >= :qty]]></db:sql>
</db:update>
<choice>
  <when expression="#[payload.affectedRows == 0]">
    <raise-error type="APP:SOLD_OUT"/>
  </when>
</choice>`,
    need: [/qty_available\s*>=\s*:qty/i, /affectedRows/],
    say: 'make the reservation one UPDATE that only takes the stock when qty_available is at least :qty, and check affectedRows afterwards.',
  })),
  'sqlserver-row-by-row-insert': inStudio({
    name: 'sales-load-restart',
    before: `<logger level="INFO" message="Starting the sales load"/>`,
    after: `<set-variable variableName="loadId" value="#['sales_daily-' ++ (now() as String {format: 'yyyyMMdd'})]"/>
<db:delete config-ref="Sales_DB">
  <db:sql>DELETE FROM SALES_STG WHERE load_id = :loadId</db:sql>
  <db:input-parameters>#[{ loadId: vars.loadId }]</db:input-parameters>
</db:delete>`,
    need: [/DELETE\s+FROM\s+SALES_STG\s+WHERE\s+load_id\s*=\s*:loadId/i, /variableName="loadId"/],
    say: 'before the For Each, set a variable loadId from the file name and date, and delete the rows of that load_id from SALES_STG with a Database Delete.',
  }),
  'sqlserver-merge-race-duplicate': inStudio({
    name: 'profile-merge',
    before: `<db:update config-ref="Customer_DB">
  <db:sql><![CDATA[MERGE dbo.CUSTOMER_PROFILE WITH (HOLDLOCK) AS t
USING (SELECT :customerId AS customer_id, :tier AS tier, :seq AS change_seq) AS s ON t.customer_id = s.customer_id
WHEN MATCHED THEN UPDATE SET tier = s.tier, change_seq = s.change_seq
WHEN NOT MATCHED THEN INSERT (customer_id, tier, change_seq) VALUES (s.customer_id, s.tier, s.change_seq);]]></db:sql>
</db:update>`,
    after: `<db:update config-ref="Customer_DB">
  <db:sql><![CDATA[MERGE dbo.CUSTOMER_PROFILE WITH (HOLDLOCK) AS t
USING (SELECT :customerId AS customer_id, :tier AS tier, :seq AS change_seq) AS s ON t.customer_id = s.customer_id
WHEN MATCHED AND t.change_seq < s.change_seq THEN UPDATE SET tier = s.tier, change_seq = s.change_seq
WHEN NOT MATCHED THEN INSERT (customer_id, tier, change_seq) VALUES (s.customer_id, s.tier, s.change_seq);]]></db:sql>
</db:update>`,
    need: [/WHEN MATCHED AND t\.change_seq\s*<\s*s\.change_seq/i],
    say: 'let the WHEN MATCHED branch update only when the change_seq of the event is newer than the one in the row.',
  }),
  'sqlserver-varchar-nvarchar-scan': inStudio({
    name: 'order-db-config',
    before: `<db:config name="Order_DB">
  <db:mssql-connection host="\${mssql.host}" databaseName="ORDERS" user="\${mssql.user}" password="\${secure::mssql.password}"/>
</db:config>`,
    after: `<db:config name="Order_DB">
  <db:mssql-connection host="\${mssql.host}" databaseName="ORDERS" user="\${mssql.user}" password="\${secure::mssql.password}">
    <db:connection-properties>
      <db:connection-property key="sendStringParametersAsUnicode" value="false"/>
    </db:connection-properties>
  </db:mssql-connection>
</db:config>`,
    need: [/key="sendStringParametersAsUnicode"\s+value="false"/],
    say: 'add the connection property sendStringParametersAsUnicode with the value false to Order_DB.',
  }),
  'sqlserver-bulk-one-bad-row': inStudio({
    name: 'returns-reject-file',
    before: `<foreach>
  <flow-ref name="insert-one-line"/>
</foreach>`,
    after: `<foreach>
  <flow-ref name="insert-one-line"/>
</foreach>
<choice>
  <when expression="#[vars.badLines > 50 and vars.chunk &lt;= 3]">
    <raise-error type="APP:FILE_REJECTED" description="Too many bad lines: the file goes to /rejected"/>
  </when>
</choice>`,
    need: [/vars\.badLines\s*>\s*50/, /<raise-error[^>]*APP:FILE_REJECTED/],
    say: 'after the row by row replay, when vars.badLines is above 50 in the first 3 chunks (vars.chunk), raise APP:FILE_REJECTED.',
  }),
  'sqlserver-datetime-watermark-gap': inStudio({
    name: 'price-poll-select',
    before: `<db:select config-ref="Price_DB">
  <db:sql><![CDATA[SELECT change_id, sku, new_price FROM PRICE_CHANGE
WHERE change_id > :last ORDER BY change_id]]></db:sql>
</db:select>`,
    after: `<db:select config-ref="Price_DB">
  <db:sql><![CDATA[SELECT row_ver, sku, new_price FROM PRICE_CHANGE
WHERE row_ver > :last AND row_ver < MIN_ACTIVE_ROWVERSION() ORDER BY row_ver]]></db:sql>
</db:select>`,
    need: [/<\s*MIN_ACTIVE_ROWVERSION\(\)/i, /row_ver\s*>\s*:last/i],
    say: 'the migration has added the rowversion column row_ver to PRICE_CHANGE. Read the rows with row_ver above :last and below MIN_ACTIVE_ROWVERSION().',
  }),
}
