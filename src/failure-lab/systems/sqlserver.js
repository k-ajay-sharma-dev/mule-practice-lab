// SQL Server failures: what goes wrong when Mule 4 flows read and write SQL Server with the Database connector, and
// the change to the flow, the SQL or the configuration that stops it for good: one deadlock, slow queries, a pool
// that runs out, and connections lost in a failover.
// The shape of each failure is documented at the top of systems/sftp.js.

const ALLOC_BEFORE = `<foreach collection="#[payload]">
  <try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL">
    <!-- 1. the order first -->
    <db:update config-ref="Stock_DB">
      <db:sql>UPDATE ORDER_HEADER SET status = 'ALLOCATED'
WHERE order_id = :orderId</db:sql>
      <db:input-parameters>#[{ orderId: payload.order_id }]</db:input-parameters>
    </db:update>
    <!-- 2. then the stock -->
    <db:update config-ref="Stock_DB">
      <db:sql>UPDATE STOCK_LEVEL SET qty_available = qty_available - :qty
WHERE store_id = :storeId AND sku = :sku</db:sql>
      <db:input-parameters>#[{ qty: payload.qty, storeId: payload.store_id, sku: payload.sku }]</db:input-parameters>
    </db:update>
  </try>
</foreach>`

const INDEX_BEFORE = `-- db/migrations: indexes on dbo.ORDER_LINE today (18.2 million rows)
CREATE UNIQUE CLUSTERED INDEX PK_ORDER_LINE
    ON dbo.ORDER_LINE (order_id, line_no);
CREATE NONCLUSTERED INDEX IX_ORDER_LINE_sku
    ON dbo.ORDER_LINE (sku);

-- the statement shipment-status-api runs for every status event
-- UPDATE dbo.ORDER_LINE SET line_status = @P0, status_at = SYSUTCDATETIME()
-- WHERE shipment_ref = @P1`

const REPORT_BEFORE = `<flow name="get-stock-reportFlow">
  <http:listener config-ref="Api_Listener" path="/reports/stock-levels"/>
  <db:select config-ref="Stock_DB">
    <db:sql>SELECT store_id, sku, qty_on_hand, qty_available, updated_at
FROM STOCK_LEVEL</db:sql>
  </db:select>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ count: sizeOf(payload), rows: payload }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
</flow>`

const PRICE_BEFORE = `<flow name="get-customer-pricesFlow">
  <http:listener config-ref="Api_Listener" path="/customers/{customerId}/prices"/>
  <db:select config-ref="Pricing_DB">
    <db:sql>SELECT p.sku, p.list_price, c.discount_pct, c.net_price
FROM PRICE_LIST p
JOIN CUSTOMER_PRICE c ON c.sku = p.sku
WHERE c.customer_id = :customerId AND c.valid_to >= CAST(GETDATE() AS date)</db:sql>
    <db:input-parameters>#[{ customerId: attributes.uriParams.customerId }]</db:input-parameters>
  </db:select>
  <ee:transform doc:name="Rows to JSON"/>
</flow>`

const POOL_BEFORE = `<db:config name="Stock_DB">
  <db:mssql-connection host="\${mssql.host}" port="1433"
      databaseName="\${mssql.database}" user="\${mssql.user}"
      password="\${secure::mssql.password}">
    <db:pooling-profile maxPoolSize="5" minPoolSize="1"
        maxWait="5" maxWaitUnit="SECONDS"/>
  </db:mssql-connection>
</db:config>

<flow name="stock-eventFlow" maxConcurrency="\${mq.concurrency}">
  <anypoint-mq:subscriber config-ref="Stock_MQ" destination="stock-movements"/>
  <db:update config-ref="Stock_DB">
    <db:sql>UPDATE STOCK_LEVEL SET qty_on_hand = qty_on_hand + :qty
WHERE store_id = :storeId AND sku = :sku</db:sql>
    <db:input-parameters>#[{ qty: payload.qty, storeId: payload.storeId, sku: payload.sku }]</db:input-parameters>
  </db:update>
</flow>

<!-- config-prod.yaml -->
<!-- mq.concurrency: "32"   raised on Friday for the sale backlog -->`

const AG_BEFORE = `<db:config name="Order_DB">
  <db:mssql-connection host="\${mssql.host}" port="1433"
      databaseName="ORDERS" user="\${mssql.user}"
      password="\${secure::mssql.password}">
    <db:pooling-profile maxPoolSize="10" minPoolSize="2"/>
  </db:mssql-connection>
</db:config>

<!-- config-prod.yaml -->
<!-- mssql.host: "sqlnode-a.db.brightmart.example" -->`

const TRAN_BEFORE = `<flow name="order-importFlow">
  <anypoint-mq:subscriber config-ref="Order_MQ" destination="order-events"/>
  <ee:transform doc:name="Event to order and lines"/>
  <db:execute-script config-ref="Order_DB">
    <db:sql>BEGIN TRANSACTION</db:sql>
  </db:execute-script>
  <db:insert config-ref="Order_DB">
    <db:sql>INSERT INTO ORDER_HEADER (order_id, customer_id, status)
VALUES (:orderId, :customerId, 'NEW')</db:sql>
    <db:input-parameters>#[{ orderId: payload.orderId, customerId: payload.customerId }]</db:input-parameters>
  </db:insert>
  <db:bulk-insert config-ref="Order_DB">
    <db:sql>INSERT INTO ORDER_LINE (order_id, line_no, sku, qty)
VALUES (:orderId, :lineNo, :sku, :qty)</db:sql>
    <db:bulk-input-parameters>#[payload.lines]</db:bulk-input-parameters>
  </db:bulk-insert>
  <db:execute-script config-ref="Order_DB">
    <db:sql>COMMIT TRANSACTION</db:sql>
  </db:execute-script>
</flow>`

const BOOK_BEFORE = `<flow name="booking-syncFlow">
  <anypoint-mq:subscriber config-ref="Booking_MQ" destination="carrier-bookings"/>
  <ee:transform doc:name="Event to booking row"/>
  <db:insert config-ref="Booking_DB" queryTimeout="30" queryTimeoutUnit="SECONDS">
    <db:sql>INSERT INTO SHIPMENT_BOOKING (booking_ref, carrier, order_id, booked_at)
VALUES (:ref, :carrier, :orderId, SYSUTCDATETIME())</db:sql>
    <db:input-parameters>#[{ ref: payload.bookingRef, carrier: payload.carrier, orderId: payload.orderId }]</db:input-parameters>
  </db:insert>
</flow>

<!-- table: UNIQUE constraint UQ_BOOKING_ref on (booking_ref) -->`

const RCSI_BEFORE = `-- db/migrations: how the STOCK database reads today
-- SELECT name, is_read_committed_snapshot_on, snapshot_isolation_state_desc
-- FROM sys.databases WHERE name = 'STOCK'
--   STOCK   0   OFF

-- the select availability-api runs for every store page
-- SELECT sku, qty_available FROM dbo.STOCK_LEVEL WHERE store_id = @P0

-- the statement stock-reloadFlow runs at 05:30 (one statement, 310,000 rows, about 4 minutes)
-- UPDATE l SET l.qty_on_hand = c.qty_counted, l.updated_at = SYSUTCDATETIME()
-- FROM dbo.STOCK_LEVEL l JOIN dbo.STOCK_COUNT_STG c ON c.store_id = l.store_id AND c.sku = l.sku`

const LOAD_BEFORE = `<flow name="sales-loadFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 2 * * ?"/></scheduling-strategy>
  </scheduler>
  <file:read config-ref="Share_File" path="/in/sales_daily.csv"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
input payload application/csv
output application/java
---
payload]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <foreach>
    <db:insert config-ref="Sales_DB">
      <db:sql>INSERT INTO SALES_STG (store_id, sku, qty, sold_at)
VALUES (:storeId, :sku, :qty, :soldAt)</db:sql>
      <db:input-parameters>#[{ storeId: payload.store_id, sku: payload.sku, qty: payload.qty as Number, soldAt: payload.sold_at }]</db:input-parameters>
    </db:insert>
  </foreach>
</flow>`

export default [
  {
    id: 'sqlserver-deadlock-opposite-order',
    title: 'Two flows lock the same tables in opposite order',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: Transaction (Process ID 87) was deadlocked on lock resources with another process and has been chosen as the deadlock victim. Rerun the transaction. (Msg 1205)',
    symptom: 'Every night at 02:00 some orders fail with Msg 1205 and stay NEW. The goods receipts that run at the same time fail too.',
    story:
      'Brightmart runs stock-db-sync on SQL Server. order-allocateFlow allocates new orders: in one transaction it sets ORDER_HEADER to ALLOCATED, then takes the quantity off STOCK_LEVEL. goods-receiptFlow books deliveries: in one transaction it adds to STOCK_LEVEL, then releases backorders in ORDER_HEADER. Both run at 02:00. Tonight 14 orders and 6 receipts failed with a deadlock.',
    app: 'stock-db-sync',
    flow: {
      name: 'order-allocateFlow',
      steps: [
        ['src', 'Scheduler', 'every 60 s'],
        ['sel', 'Database Select', 'ORDER_HEADER where status = NEW'],
        ['tx', 'Try (ALWAYS_BEGIN)', 'local transaction per order'],
        ['hdr', 'Database Update', '1. ORDER_HEADER status ALLOCATED'],
        ['stk', 'Database Update', '2. STOCK_LEVEL qty_available minus qty'],
      ],
      handler: ['On Error Propagate', 'ANY: the order stays NEW'],
      after: [
        ['src', 'Scheduler', 'every 60 s'],
        ['sel', 'Database Select', 'ORDER_HEADER where status = NEW'],
        ['retry', 'Until Successful', '3 tries, only on a deadlock'],
        ['tx', 'Try (ALWAYS_BEGIN)', 'local transaction per order'],
        ['stk', 'Database Update', '1. STOCK_LEVEL first (same order as receipts)'],
        ['hdr', 'Database Update', '2. then ORDER_HEADER'],
      ],
    },
    failAt: 'stk',
    metrics: [
      { id: 'deadlocks', label: 'Deadlocks (Msg 1205)', start: 20, broken: 1, patched: 0, fixed: 0 },
      { id: 'stuck', label: 'Orders stuck in NEW', start: 14, broken: 1, patched: -2, fixed: -3 },
    ],
    logs: {
      start: [
        ['ERROR', 'order-allocateFlow: DB:QUERY_EXECUTION Transaction (Process ID 87) was deadlocked on lock resources with another process and has been chosen as the deadlock victim'],
        ['ERROR', 'goods-receiptFlow: DB:QUERY_EXECUTION Transaction (Process ID 93) was deadlocked on lock resources with another process and has been chosen as the deadlock victim'],
      ],
      broken: [
        ['INFO', 'goods-receiptFlow: delivery DL-{n}, STOCK_LEVEL updated, releasing backorders'],
        ['ERROR', 'order-allocateFlow: order NW-{n} Msg 1205 deadlock victim, transaction rolled back'],
        ['INFO', 'order-allocateFlow: order NW-{n} allocated'],
      ],
      patched: [['INFO', 'order-allocateFlow: order NW-{n} allocated (receipts paused)']],
      fixed: [['INFO', 'order-allocateFlow: order NW-{n} allocated, STOCK_LEVEL then ORDER_HEADER']],
    },
    evidence: [
      {
        title: 'Deadlock graph from system_health (xml_deadlock_report), summarised',
        text: 'deadlock victim = process2a8f1c4e8 (spid 87, order-allocateFlow)\n\nprocess spid 87  isolation read committed  host mule-worker-0\n  holds    X  KEY  PK_ORDER_HEADER  (order NW-30412)\n  waits    U  KEY  PK_STOCK_LEVEL   (store 118, SKU-4471)\n  inputbuf UPDATE STOCK_LEVEL SET qty_available = qty_available - @P0 WHERE store_id = @P1 AND sku = @P2\n\nprocess spid 93  isolation read committed  host mule-worker-0\n  holds    X  KEY  PK_STOCK_LEVEL   (store 118, SKU-4471)\n  waits    U  KEY  PK_ORDER_HEADER  (order NW-30412)\n  inputbuf UPDATE ORDER_HEADER SET status = \'BACKORDER_RELEASED\' WHERE order_id = @P0',
      },
      {
        title: 'The two transactions side by side',
        text: 'order-allocateFlow   1. UPDATE ORDER_HEADER   2. UPDATE STOCK_LEVEL\ngoods-receiptFlow    1. UPDATE STOCK_LEVEL    2. UPDATE ORDER_HEADER\n\nEach holds the row the other one needs next.',
      },
      { title: 'The loop in order-allocate.xml', text: ALLOC_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Stop the goods-receiptFlow scheduler for an hour, let the orders allocate, then start it again and rerun the failed receipts', ok: true, note: 'With one of the two flows paused there is no second transaction to cross with, so the stuck orders go through. The receipts are only delayed. When both run together again, the deadlocks come back.', log: [['INFO', 'Runtime Manager: goods-receiptFlow stopped'], ['INFO', 'order-allocateFlow: 14 failed orders picked again']] },
        { label: 'KILL the blocking session in SSMS', ok: false, note: 'A deadlock is already resolved by SQL Server in about 5 seconds: it kills the victim itself. There is no session left to kill, and the next pair of transactions crosses again.', log: [['WARN', 'KILL 93: Process ID 93 is not an active process ID']] },
        { label: 'Run SET DEADLOCK_PRIORITY HIGH in the allocation transaction', ok: false, note: 'Priority only chooses the victim. The orders win and the receipts fail in their place, so stock is never added and more orders go to backorder.', log: [['ERROR', 'goods-receiptFlow: DB:QUERY_EXECUTION Msg 1205 deadlock victim']] },
      ],
      relapse: 8,
      back: [['INFO', 'Runtime Manager: goods-receiptFlow started again'], ['ERROR', 'order-allocateFlow: DB:QUERY_EXECUTION Msg 1205 deadlock victim, order rolled back']],
    },
    permanent: {
      file: 'src/main/mule/order-allocate.xml',
      where: 'Anypoint Studio: the For Each and the Try scope of order-allocateFlow',
      lang: 'xml',
      before: ALLOC_BEFORE,
      options: [
        {
          label: 'Touch STOCK_LEVEL first, like the receipts, and retry only a deadlock',
          ok: true,
          note: 'When every transaction takes its locks in the same order (STOCK_LEVEL, then ORDER_HEADER) no cycle can form: the second one waits a few ms in place of crossing. The until-successful is a safety net for a rare deadlock with another app. The outer try catches every other database error with On Error Continue, so a data error is not retried, and the inner transaction still rolls back because its own error propagates.',
          after: `<foreach collection="#[payload]">
  <until-successful maxRetries="3" millisBetweenRetries="500">
    <try>
      <try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL">
        <!-- same order as goods-receiptFlow: STOCK_LEVEL, then ORDER_HEADER -->
        <db:update config-ref="Stock_DB">
          <db:sql>UPDATE STOCK_LEVEL SET qty_available = qty_available - :qty
WHERE store_id = :storeId AND sku = :sku</db:sql>
          <db:input-parameters>#[{ qty: payload.qty, storeId: payload.store_id, sku: payload.sku }]</db:input-parameters>
        </db:update>
        <db:update config-ref="Stock_DB">
          <db:sql>UPDATE ORDER_HEADER SET status = 'ALLOCATED'
WHERE order_id = :orderId</db:sql>
          <db:input-parameters>#[{ orderId: payload.order_id }]</db:input-parameters>
        </db:update>
      </try>
      <error-handler>
        <!-- anything but Msg 1205: no retry, keep it for the report -->
        <on-error-continue type="DB:QUERY_EXECUTION"
            when="#[not (error.description contains 'deadlock victim')]">
          <set-variable variableName="dbError" value="#[error.description]"/>
        </on-error-continue>
      </error-handler>
    </try>
  </until-successful>
  <choice>
    <when expression="#[vars.dbError != null]">
      <raise-error type="APP:ALLOCATION_FAILED" description="#[vars.dbError]"/>
    </when>
  </choice>
</foreach>`,
        },
        {
          label: 'Set transactionIsolation="SERIALIZABLE" on the connection',
          ok: false,
          note: 'Serializable keeps range locks until the commit, so each transaction holds more locks for longer. The two flows still take them in opposite order, and the deadlocks get more frequent, not less.',
          after: `<!-- global.xml -->
<db:mssql-connection host="\${mssql.host}" port="1433"
    databaseName="\${mssql.database}" user="\${mssql.user}"
    password="\${secure::mssql.password}"
    transactionIsolation="SERIALIZABLE"/>

${ALLOC_BEFORE}`,
        },
        {
          label: 'Add WITH (NOLOCK) to both UPDATE statements',
          ok: false,
          note: 'An UPDATE must lock the rows it changes. SQL Server refuses NOLOCK on the target of an UPDATE (Msg 1065), so the deploy breaks every allocation, not only the ones that deadlocked.',
          after: `<foreach collection="#[payload]">
  <try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL">
    <db:update config-ref="Stock_DB">
      <db:sql>UPDATE ORDER_HEADER WITH (NOLOCK) SET status = 'ALLOCATED'
WHERE order_id = :orderId</db:sql>
      <db:input-parameters>#[{ orderId: payload.order_id }]</db:input-parameters>
    </db:update>
    <db:update config-ref="Stock_DB">
      <db:sql>UPDATE STOCK_LEVEL WITH (NOLOCK) SET qty_available = qty_available - :qty
WHERE store_id = :storeId AND sku = :sku</db:sql>
      <db:input-parameters>#[{ qty: payload.qty, storeId: payload.store_id, sku: payload.sku }]</db:input-parameters>
    </db:update>
  </try>
</foreach>`,
        },
        {
          label: 'Wrap the transaction in until-successful with 5 retries on any error',
          ok: false,
          note: 'The deadlocks keep happening at the same rate. Each one now costs a rollback and a retry, goods-receiptFlow has no retry and still loses half of them, and a constraint error is retried 5 times for nothing.',
          after: `<foreach collection="#[payload]">
  <until-successful maxRetries="5" millisBetweenRetries="1000">
    <try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL">
      <db:update config-ref="Stock_DB">
        <db:sql>UPDATE ORDER_HEADER SET status = 'ALLOCATED'
WHERE order_id = :orderId</db:sql>
        <db:input-parameters>#[{ orderId: payload.order_id }]</db:input-parameters>
      </db:update>
      <db:update config-ref="Stock_DB">
        <db:sql>UPDATE STOCK_LEVEL SET qty_available = qty_available - :qty
WHERE store_id = :storeId AND sku = :sku</db:sql>
        <db:input-parameters>#[{ qty: payload.qty, storeId: payload.store_id, sku: payload.sku }]</db:input-parameters>
      </db:update>
    </try>
  </until-successful>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'goods-receiptFlow: delivery DL-{n}, STOCK_LEVEL updated for store 118, SKU-4471'],
      ['DEBUG', 'order-allocateFlow: order NW-{n} waited 40 ms for the STOCK_LEVEL row (LCK_M_U), then went on'],
      ['INFO', 'order-allocateFlow: order NW-{n} allocated, 0 deadlocks in the 02:00 run'],
    ],
    cause: 'order-allocateFlow locks ORDER_HEADER then STOCK_LEVEL, and goods-receiptFlow locks STOCK_LEVEL then ORDER_HEADER. When both work on the same order and SKU at the same moment, each holds the row the other one needs. SQL Server detects the cycle and rolls back one of them as the victim with Msg 1205.',
    runbook: {
      quick: 'Pause one of the two flows (the receipts) until the orders are allocated, then start it again and rerun the failed receipts.',
      permanent: 'Make every transaction that touches both tables lock them in the same order: STOCK_LEVEL first, then ORDER_HEADER. Keep a small until-successful that retries only Msg 1205, with every other database error caught so it is not retried.',
      where: ['src/main/mule/order-allocate.xml: the try scope inside the For Each', 'src/main/mule/goods-receipt.xml: check it uses the same table order', 'SQL Server: system_health session, xml_deadlock_report events'],
      prevent: ['Write the table lock order down in the team design rules and check it in code review', 'Alert on Msg 1205 in the Mule logs and on the deadlock count in the system_health session'],
    },
  },

  {
    id: 'sqlserver-slow-query-missing-index',
    title: 'A fast UPDATE turns into a full table scan',
    severity: 'P1',
    error: 'No error at first: each UPDATE takes 25 seconds. Then DB:QUERY_EXECUTION: The query has timed out in the flows that share the table',
    symptom: 'Shipment status updates went from 5 ms to 25 seconds. The queue grows and the order API that reads ORDER_LINE times out.',
    story:
      'Bayline Carriers sends a status event per shipment. shipment-status-api updates ORDER_LINE by shipment_ref, a column added last month with no index. With a small table nobody saw it. With the peak season volume ORDER_LINE has 18 million rows, each update now reads all of them, the status queue holds 1,800 events and the order API times out.',
    app: 'shipment-status-api',
    flow: {
      name: 'shipment-statusFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'shipment-status, 4 at once'],
        ['map', 'Transform Message', 'carrier status to line_status'],
        ['db', 'Database Update', 'ORDER_LINE WHERE shipment_ref = :ref'],
        ['ack', 'Anypoint MQ Ack', 'after the update'],
      ],
      handler: ['On Error Propagate', 'ANY: message goes back to the queue'],
    },
    failAt: 'db',
    metrics: [
      { id: 'queue', label: 'Status events waiting', start: 1800, broken: 40, patched: -60, fixed: -150 },
      { id: 'timeouts', label: 'Order API timeouts', start: 23, broken: 1, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['WARN', 'shipment-statusFlow: UPDATE ORDER_LINE took 24812 ms, 3 rows'],
        ['ERROR', 'order-apiFlow: DB:QUERY_EXECUTION The query has timed out'],
      ],
      broken: [
        ['WARN', 'shipment-statusFlow: UPDATE ORDER_LINE took 26104 ms, 2 rows, shipment BC-{n}'],
        ['ERROR', 'order-apiFlow: DB:QUERY_EXECUTION The query has timed out, GET /orders/NW-{n}'],
        ['INFO', 'shipment-status queue: 4 in flight, backlog growing'],
      ],
      patched: [['INFO', 'order-apiFlow: GET /orders/NW-{n} 200 in 40 ms (status updates paused)']],
      fixed: [['INFO', 'shipment-statusFlow: shipment BC-{n}, 3 rows updated in 4 ms']],
    },
    evidence: [
      {
        title: 'Actual execution plan of the UPDATE (text)',
        text: '|--Clustered Index Update(OBJECT:([STOCK].[dbo].[ORDER_LINE].[PK_ORDER_LINE]))\n     |--Top(ROWCOUNT est 0)\n          |--Clustered Index Scan(OBJECT:([STOCK].[dbo].[ORDER_LINE].[PK_ORDER_LINE]),\n               WHERE:([shipment_ref]=[@P1]))\n               Actual rows read: 18,204,113   Actual rows: 3\n               Logical reads: 612,004\n               Missing index (impact 99.8): CREATE NONCLUSTERED INDEX ON [dbo].[ORDER_LINE] ([shipment_ref])',
      },
      {
        title: 'Query Store: the UPDATE over the last 30 days',
        text: 'week     executions  avg duration  avg logical reads\nwk 41    38,120      6 ms          420 (table had 2 million rows)\nwk 44    51,904      9,880 ms      301,550\nwk 45    88,410      24,900 ms     612,004',
      },
      {
        title: 'sp_who2 (filtered)',
        text: 'SPID  Status     BlkBy  Command  CPUTime  DiskIO   ProgramName\n71    RUNNABLE     .    UPDATE   21340    612004   Microsoft JDBC Driver for SQL Server\n80    SUSPENDED   71    SELECT   0        0        Microsoft JDBC Driver for SQL Server',
      },
      { title: 'ORDER_LINE indexes today', text: INDEX_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Stop the shipment-status subscriber and let the events wait in the queue until 22:00, when the shops close', ok: true, note: 'Without the scans the database has its CPU and disk back, so the order API answers again. The events are safe in the queue. Tomorrow the scans start again with the next busy hour.', log: [['INFO', 'Runtime Manager: shipment-statusFlow stopped'], ['INFO', 'SQL Server: CPU 18%, order API p95 40 ms']] },
        { label: 'Scale shipment-status-api to 4 replicas to drain the queue faster', ok: false, note: 'Four times the consumers run four times the scans at once. Each one still reads 18 million rows, so the database slows down even more.', log: [['INFO', 'Scaling shipment-status-api to 4 replicas'], ['WARN', 'shipment-statusFlow: UPDATE ORDER_LINE took 61220 ms, 3 rows']] },
        { label: 'Raise queryTimeout on the order API from 30 to 120 seconds', ok: false, note: 'The order API now waits up to 2 minutes behind each scan. The web shop gives up long before that, and more connections sit in the pool doing nothing.' },
      ],
      relapse: 10,
      back: [['INFO', 'Runtime Manager: shipment-statusFlow started, 1800 events waiting'], ['WARN', 'shipment-statusFlow: UPDATE ORDER_LINE took 25390 ms, 3 rows']],
    },
    permanent: {
      file: 'db/migrations/V42__order_line_shipment_ref_index.sql',
      where: 'Database project: a new migration script for the STOCK database',
      lang: 'sql',
      before: INDEX_BEFORE,
      options: [
        {
          label: 'Add a nonclustered index on shipment_ref, the column of the WHERE',
          ok: true,
          note: 'With the index, SQL Server seeks the 3 rows of the shipment: about 6 logical reads in place of 612,000. The update takes a few ms whatever the size of the table, and it touches only those 3 rows. ONLINE = ON builds it without blocking the table (Enterprise edition); on Standard, build it in a quiet hour.',
          after: `-- db/migrations: indexes on dbo.ORDER_LINE (18.2 million rows)
CREATE UNIQUE CLUSTERED INDEX PK_ORDER_LINE
    ON dbo.ORDER_LINE (order_id, line_no);
CREATE NONCLUSTERED INDEX IX_ORDER_LINE_sku
    ON dbo.ORDER_LINE (sku);

-- V42: the status update finds its rows by shipment_ref
CREATE NONCLUSTERED INDEX IX_ORDER_LINE_shipment_ref
    ON dbo.ORDER_LINE (shipment_ref)
    WITH (ONLINE = ON, SORT_IN_TEMPDB = ON);`,
        },
        {
          label: 'Add an index on line_status, the column the UPDATE changes',
          ok: false,
          note: 'The index has to be on the column the WHERE searches. An index on line_status does not help to find the shipment, and every update now also has to maintain that index.',
          after: `${INDEX_BEFORE}

CREATE NONCLUSTERED INDEX IX_ORDER_LINE_status
    ON dbo.ORDER_LINE (line_status);`,
        },
        {
          label: 'Update the statistics of ORDER_LINE with a full scan',
          ok: false,
          note: 'Fresh statistics help the optimizer choose between indexes. There is no index on shipment_ref to choose, so the plan is still a clustered index scan.',
          after: `${INDEX_BEFORE}

UPDATE STATISTICS dbo.ORDER_LINE WITH FULLSCAN;`,
        },
        {
          label: 'Rebuild PK_ORDER_LINE to remove fragmentation',
          ok: false,
          note: 'A rebuild makes the scan a little faster. It is still a scan of 18 million rows for 3, and it grows with the table.',
          after: `${INDEX_BEFORE}

ALTER INDEX PK_ORDER_LINE ON dbo.ORDER_LINE REBUILD WITH (ONLINE = ON);`,
        },
      ],
    },
    retest: [
      ['INFO', 'Runtime Manager: shipment-statusFlow started, 1800 events waiting'],
      ['DEBUG', 'shipment-statusFlow: plan Index Seek IX_ORDER_LINE_shipment_ref, 6 logical reads, 3 rows'],
      ['INFO', 'shipment-statusFlow: 1800 events done in 2 minutes, order API p95 35 ms'],
    ],
    cause: 'shipment_ref has no index, so every UPDATE scans the whole clustered index of ORDER_LINE to find 3 rows. The cost grows with the table: fine with 2 million rows, 25 seconds with 18 million. The scans eat the CPU and disk of the server and hold the rows they read, so the other flows on ORDER_LINE slow down and time out.',
    runbook: {
      quick: 'Stop the status updates (the events wait safely in the queue) so the database recovers, and resume them at a quiet hour.',
      permanent: 'Create the index the WHERE needs: CREATE NONCLUSTERED INDEX IX_ORDER_LINE_shipment_ref ON dbo.ORDER_LINE (shipment_ref), through a migration script, online if the edition allows it.',
      where: ['db/migrations: a new script V42 for the STOCK database', 'SSMS: the actual execution plan of the UPDATE and its missing index hint', 'Query Store: Regressed Queries'],
      prevent: ['Every new column used in a WHERE of a Mule query gets an index in the same release', 'Keep sendStringParametersAsUnicode=false on the connection when the columns are VARCHAR, or an NVARCHAR parameter makes the index useless and the scan comes back'],
    },
  },

  {
    id: 'sqlserver-report-no-paging',
    title: 'Report API pulls 6 million rows in one call',
    severity: 'P2',
    error: 'java.lang.OutOfMemoryError: GC overhead limit exceeded (GET /reports/stock-levels)',
    symptom: 'One report call reads the whole STOCK_LEVEL table into memory. The caller times out, retries, and the app crashes.',
    story:
      'Brightmart\'s BI tool refreshes a stock dashboard every hour by calling GET /reports/stock-levels on report-export-api. The API returns every row of STOCK_LEVEL. When it was built the table had 200,000 rows. Today it has 6.1 million. The call runs for 9 minutes, the BI tool times out at 2 minutes and retries, and three copies of the query run at once until the worker runs out of heap.',
    app: 'report-export-api',
    flow: {
      name: 'get-stock-reportFlow',
      steps: [
        ['src', 'HTTP Listener', 'GET /reports/stock-levels'],
        ['db', 'Database Select', 'whole STOCK_LEVEL, no paging'],
        ['map', 'Transform Message', 'sizeOf(payload) and all rows to JSON'],
      ],
      handler: ['On Error Propagate', 'ANY: HTTP 500'],
      after: [
        ['src', 'HTTP Listener', 'GET /reports/stock-levels?page=&size='],
        ['db', 'Database Select', 'ORDER BY key, OFFSET FETCH, fetchSize 1000'],
        ['map', 'Transform Message', 'one page and a next link'],
      ],
    },
    failAt: 'map',
    metrics: [
      { id: 'heap', label: 'Heap used (%)', start: 96, broken: 0, patched: -10, fixed: -12, max: 100 },
      { id: 'timeouts', label: 'Report calls timed out', start: 9, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'rows', label: 'Rows read from SQL Server (millions)', start: 18, broken: 1, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['WARN', 'get-stock-reportFlow: GET /reports/stock-levels running for 412 s'],
        ['ERROR', 'java.lang.OutOfMemoryError: GC overhead limit exceeded'],
      ],
      broken: [
        ['INFO', 'get-stock-reportFlow: GET /reports/stock-levels from bi-gateway, request {id}'],
        ['WARN', 'GC overhead: 92% of time in garbage collection, heap 96%'],
        ['WARN', 'HTTP Listener: client closed the connection after 120 s, request {id} still running'],
      ],
      patched: [['INFO', 'get-stock-reportFlow: no calls (BI refresh paused), heap going down']],
      fixed: [['INFO', 'get-stock-reportFlow: page {n}, 5000 rows in 140 ms']],
    },
    evidence: [
      {
        title: 'sys.dm_exec_requests while the report runs',
        text: 'session  status     command  wait_type        elapsed_ms  row_count\n91       suspended  SELECT   ASYNC_NETWORK_IO  402118     4,210,377\n94       suspended  SELECT   ASYNC_NETWORK_IO  281204     2,904,551\n97       suspended  SELECT   ASYNC_NETWORK_IO  162330     1,640,019\n\nASYNC_NETWORK_IO: SQL Server has the rows ready and waits for the client to take them.',
      },
      { title: 'SELECT COUNT(*) FROM STOCK_LEVEL', text: 'COUNT(*)\n---------\n6,104,882' },
      { title: 'BI tool refresh log', text: '02:00:00 GET /reports/stock-levels\n02:02:00 timeout after 120 s, retry 1\n02:04:00 timeout after 120 s, retry 2\n02:06:00 timeout after 120 s, refresh failed' },
      { title: 'The flow in report-export.xml', text: REPORT_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Ask the BI team to pause the hourly refresh, then restart report-export-api', ok: true, note: 'No more giant calls and no retries, so the worker recovers. The dashboard is stale until the API pages, and the first refresh that runs again crashes it.', log: [['INFO', 'BI team: stock dashboard refresh paused'], ['INFO', 'Application restarted, heap 28%']] },
        { label: 'Restart report-export-api', ok: false, note: 'The BI tool retries within 2 minutes and the same 6 million rows are loaded again.', log: [['INFO', 'Application restarted'], ['INFO', 'get-stock-reportFlow: GET /reports/stock-levels from bi-gateway']] },
        { label: 'Raise the worker to 4 vCores', ok: false, note: 'More heap may hold one copy of the table, at four times the cost. Memory still grows with the table, and three retries at once need three times as much.', log: [['INFO', 'Scaling report-export-api to 4 vCores'], ['WARN', 'Heap used 81% and growing']] },
      ],
      relapse: 9,
      back: [['INFO', 'BI team: stock dashboard refresh enabled again'], ['ERROR', 'java.lang.OutOfMemoryError: GC overhead limit exceeded']],
    },
    permanent: {
      file: 'src/main/mule/report-export.xml',
      where: 'Anypoint Studio: the Database Select and the transform of get-stock-reportFlow',
      lang: 'xml',
      before: REPORT_BEFORE,
      options: [
        {
          label: 'Page the API: ORDER BY the key with OFFSET and FETCH, a size limit, and fetchSize',
          ok: true,
          note: 'Each call now reads one page of at most 5,000 rows in key order, so memory and time per call are small and the same whatever the table size. fetchSize 1000 brings the rows from SQL Server in blocks, and the transform no longer calls sizeOf on the whole result. The BI tool follows the next link. A full extract of the table belongs in a nightly file export, not in one API call.',
          after: `<flow name="get-stock-reportFlow">
  <http:listener config-ref="Api_Listener" path="/reports/stock-levels"/>
  <set-variable variableName="size"
      value="#[min([(attributes.queryParams.size default '1000') as Number, 5000])]"/>
  <set-variable variableName="page"
      value="#[(attributes.queryParams.page default '0') as Number]"/>
  <db:select config-ref="Stock_DB" fetchSize="1000"
      queryTimeout="60" queryTimeoutUnit="SECONDS">
    <db:sql>SELECT store_id, sku, qty_on_hand, qty_available, updated_at
FROM STOCK_LEVEL
ORDER BY store_id, sku
OFFSET :skip ROWS FETCH NEXT :size ROWS ONLY</db:sql>
    <db:input-parameters>#[{ skip: vars.page * vars.size, size: vars.size }]</db:input-parameters>
  </db:select>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  page: vars.page,
  rows: payload,
  next: if (sizeOf(payload) == vars.size)
          "/reports/stock-levels?page=$(vars.page + 1)&size=$(vars.size)"
        else null
}]]></ee:set-payload>
    </ee:message>
  </ee:transform>
</flow>`,
        },
        {
          label: 'Set maxRows="50000" on the select',
          ok: false,
          note: 'Memory is safe, but the report silently stops at 50,000 of 6.1 million rows with no way to ask for the rest. The dashboard shows wrong totals and nobody can tell.',
          after: REPORT_BEFORE.replace('<db:select config-ref="Stock_DB">', '<db:select config-ref="Stock_DB" maxRows="50000">'),
        },
        {
          label: 'Set fetchSize="1000" on the select',
          ok: false,
          note: 'fetchSize changes how many rows come per round trip from SQL Server. The flow still reads all 6.1 million rows, sizeOf still holds them all in memory, and the call still takes minutes.',
          after: REPORT_BEFORE.replace('<db:select config-ref="Stock_DB">', '<db:select config-ref="Stock_DB" fetchSize="1000">'),
        },
      ],
    },
    retest: [
      ['INFO', 'BI team: stock dashboard refresh enabled again, using the next links'],
      ['DEBUG', 'get-stock-reportFlow: page 0 to page 1220, 5000 rows each, heap never above 40%'],
      ['INFO', 'get-stock-reportFlow: full refresh in 3 minutes, 0 timeouts, 0 retries'],
    ],
    cause: 'The API returns the whole table in one call. The select reads every row, sizeOf(payload) forces all of them into memory, and the JSON is built at once. It worked with 200,000 rows. With 6.1 million the call is slower than the client timeout, the client retries, and the copies running at once use up the heap.',
    runbook: {
      quick: 'Stop the caller (pause the BI refresh) and restart the app so the worker recovers.',
      permanent: 'Page every list API: a size parameter with a maximum, ORDER BY a unique key, OFFSET and FETCH (or keyset paging for deep pages), fetchSize on the select, and a next link. Move full extracts to a scheduled file export that streams.',
      where: ['src/main/mule/report-export.xml: the db:select and the transform of get-stock-reportFlow', 'The API spec (RAML or OAS): page and size query parameters'],
      prevent: ['API design rule: no list endpoint without paging and a maximum page size', 'Alert on heap above 85% and on requests longer than the client timeout'],
    },
  },

  {
    id: 'sqlserver-no-query-timeout',
    title: 'A runaway query with no timeout holds the pool',
    severity: 'P1',
    error: 'No error in Mule: requests hang. The callers get HTTP:TIMEOUT after 30 s',
    symptom: 'One slow price query for a big customer never ends. Each retry takes another connection until every API of the app hangs.',
    story:
      'price-lookup-api gives the Brightmart web shop the net prices of a customer. Most customers have a few hundred price rows. Brightmart has 2.1 million. Tonight SQL Server compiled the query with a plan made for a small customer, and for Brightmart it runs for 14 minutes. The select has no queryTimeout. The web shop gives up after 30 seconds and retries, each retry holds another of the 10 connections, and after 3 minutes every price lookup hangs.',
    app: 'price-lookup-api',
    flow: {
      name: 'get-customer-pricesFlow',
      steps: [
        ['src', 'HTTP Listener', 'GET /customers/{customerId}/prices'],
        ['db', 'Database Select', 'PRICE_LIST join CUSTOMER_PRICE, no queryTimeout'],
        ['map', 'Transform Message', 'rows to JSON'],
      ],
      handler: ['On Error Propagate', 'ANY: HTTP 500'],
      handlerAfter: ['On Error Continue', 'query timed out: HTTP 503 with Retry-After'],
    },
    failAt: 'db',
    metrics: [
      { id: 'busy', label: 'Pool connections busy (of 10)', start: 10, broken: 0, patched: -2, fixed: -3, max: 10 },
      { id: 'hung', label: 'Price lookups hanging', start: 42, broken: 3, patched: -10, fixed: -15 },
    ],
    logs: {
      start: [
        ['WARN', 'Pricing_DB pool: 10 of 10 connections busy, 32 requests waiting'],
        ['WARN', 'get-customer-pricesFlow: GET /customers/PW-0001/prices running for 611 s'],
      ],
      broken: [
        ['WARN', 'get-customer-pricesFlow: GET /customers/C-{n}/prices waiting for a connection'],
        ['WARN', 'HTTP Listener: client closed the connection after 30 s, request {id} still running'],
        ['WARN', 'Pricing_DB pool: 10 of 10 connections busy'],
      ],
      patched: [['INFO', 'get-customer-pricesFlow: GET /customers/C-{n}/prices 200 in 22 ms']],
      fixed: [['INFO', 'get-customer-pricesFlow: GET /customers/C-{n}/prices 200 in 20 ms']],
    },
    evidence: [
      {
        title: 'sys.dm_exec_requests on the pricing database',
        text: 'session  status     elapsed_ms  cpu_ms   logical_reads  query_hash\n62       running    844120      801552   91,402,113     0x7A11F0C2\n65       running    612398      590004   66,180,950     0x7A11F0C2\n68       running    421877      403119   45,002,746     0x7A11F0C2\n... 10 sessions from price-lookup-api, same query_hash, same customer PW-0001',
      },
      {
        title: 'The cached plan (text)',
        text: '|--Nested Loops(Inner Join)\n     |--Index Seek(CUSTOMER_PRICE.IX_CUSTOMER_PRICE_customer, est rows 180, actual 2,104,330)\n     |--Clustered Index Seek(PRICE_LIST.PK_PRICE_LIST) executed 2,104,330 times\nCompiled for @P0 = C-48812 (180 price rows)',
      },
      { title: 'The flow in price-lookup.xml', text: PRICE_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Find the runaway sessions in sys.dm_exec_requests and KILL them', ok: true, note: 'The 10 queries are cancelled, the connections come back to the pool and the other customers get their prices. The bad plan is still cached, and the next time Brightmart logs in the pool fills again.', log: [['INFO', 'DBA: KILL 62, 65, 68, 70, 71, 73, 74, 77, 79, 81'], ['INFO', 'Pricing_DB pool: 1 of 10 connections busy']] },
        { label: 'Restart price-lookup-api', ok: false, note: 'The connections close, but SQL Server keeps running the queries until it tries to send rows. The web shop retries Brightmart within a minute and the pool fills again.', log: [['INFO', 'Application restarted'], ['WARN', 'Pricing_DB pool: 10 of 10 connections busy']] },
        { label: 'Run DBCC FREEPROCCACHE on the production server', ok: false, note: 'It throws away every plan of every app on the server, so the CPU spikes while they all compile again. The next call from a small customer can compile the same plan.' },
      ],
      relapse: 9,
      back: [['INFO', 'Brightmart buyers log in to the web shop'], ['WARN', 'get-customer-pricesFlow: GET /customers/PW-0001/prices running for 120 s'], ['WARN', 'Pricing_DB pool: 10 of 10 connections busy']],
    },
    permanent: {
      file: 'src/main/mule/price-lookup.xml',
      where: 'Anypoint Studio: the Database Select and the error handler of get-customer-pricesFlow',
      lang: 'xml',
      before: PRICE_BEFORE,
      options: [
        {
          label: 'Give the select a queryTimeout shorter than the caller\'s timeout, and answer 503 when it fires',
          ok: true,
          note: 'After 20 seconds the driver cancels the query on SQL Server and the connection goes back to the pool, before the web shop gives up at 30. One slow customer now costs one connection for 20 seconds, not the whole pool for 14 minutes. The 503 tells the caller to retry later. The bad plan still needs its own fix (OPTION (RECOMPILE) or a plan guide) so Brightmart gets prices.',
          after: `<flow name="get-customer-pricesFlow">
  <http:listener config-ref="Api_Listener" path="/customers/{customerId}/prices"/>
  <!-- db.query.timeout: "20" (web shop gives up at 30 s) -->
  <db:select config-ref="Pricing_DB"
      queryTimeout="\${db.query.timeout}" queryTimeoutUnit="SECONDS">
    <db:sql>SELECT p.sku, p.list_price, c.discount_pct, c.net_price
FROM PRICE_LIST p
JOIN CUSTOMER_PRICE c ON c.sku = p.sku
WHERE c.customer_id = :customerId AND c.valid_to >= CAST(GETDATE() AS date)</db:sql>
    <db:input-parameters>#[{ customerId: attributes.uriParams.customerId }]</db:input-parameters>
  </db:select>
  <ee:transform doc:name="Rows to JSON"/>
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION"
        when="#[error.description contains 'timed out']">
      <set-variable variableName="httpStatus" value="503"/>
      <set-payload value='#[output application/json --- { error: "Prices are slow, retry in 60 s" }]'/>
    </on-error-continue>
  </error-handler>
</flow>`,
        },
        {
          label: 'Raise maxPoolSize from 10 to 50',
          ok: false,
          note: 'The pool now fills with 50 runaway queries in place of 10. Each one burns a CPU on SQL Server, so the other apps on the server slow down too.',
          after: `<!-- global.xml -->
<db:pooling-profile maxPoolSize="50" minPoolSize="2"/>

${PRICE_BEFORE}`,
        },
        {
          label: 'Set queryTimeout="300" on the select',
          ok: false,
          note: 'The web shop leaves after 30 seconds, so for the next 270 the query runs for nobody and holds its connection. The retries fill the pool before the first timeout fires.',
          after: PRICE_BEFORE.replace('<db:select config-ref="Pricing_DB">', '<db:select config-ref="Pricing_DB"\n      queryTimeout="300" queryTimeoutUnit="SECONDS">'),
        },
        {
          label: 'Wrap the select in until-successful with 3 retries',
          ok: false,
          note: 'The select never fails, it never ends. Nothing is retried, and if it did time out a retry would start the same 14 minute query again.',
          after: PRICE_BEFORE.replace('  <db:select', '  <until-successful maxRetries="3" millisBetweenRetries="1000">\n  <db:select').replace('</db:select>', '</db:select>\n  </until-successful>'),
        },
      ],
    },
    retest: [
      ['INFO', 'Brightmart buyers log in to the web shop'],
      ['WARN', 'get-customer-pricesFlow: DB:QUERY_EXECUTION The query has timed out after 20 s, customer PW-0001, HTTP 503'],
      ['INFO', 'Pricing_DB pool: 2 of 10 connections busy, other customers 200 in 20 ms'],
    ],
    cause: 'The select has no queryTimeout, so Mule waits for SQL Server forever. A plan compiled for a small customer makes the query for the biggest customer run for minutes. The caller times out and retries, but Mule keeps each query running and keeps its connection, so the pool of 10 fills and every request of the app waits.',
    runbook: {
      quick: 'Find the runaway sessions in sys.dm_exec_requests (same query_hash, long elapsed time) and KILL them, so the connections come back.',
      permanent: 'Set queryTimeout on every db: operation, from a property, shorter than the timeout of the caller, and map the timeout to a clear 503. Fix the plan for the large customer separately (OPTION (RECOMPILE) or Query Store plan forcing).',
      where: ['src/main/mule/price-lookup.xml: queryTimeout on db:select and the error handler', 'src/main/resources/config-prod.yaml: db.query.timeout', 'Query Store: the plans of query_hash 0x7A11F0C2'],
      prevent: ['Project template: every db: operation has queryTimeout from a property', 'Alert when the database pool is above 80% busy for more than a minute'],
    },
  },

  {
    id: 'sqlserver-pool-exhausted',
    title: 'Flow concurrency is larger than the connection pool',
    severity: 'P2',
    error: 'DB:CONNECTIVITY: java.sql.SQLException: An attempt by a client to checkout a Connection has timed out',
    symptom: 'After the team raised the flow concurrency to 32, a quarter of the stock events fail with checkout timeouts and the backlog grows faster.',
    story:
      'stock-db-sync takes stock movements from Anypoint MQ and updates STOCK_LEVEL. On Friday the sale left 42,000 events in the queue, and the team raised mq.concurrency from 4 to 32 to drain it. The connection pool still has maxPoolSize 5 and maxWait 5 seconds. Now 32 threads fight for 5 connections, those that wait longer than 5 seconds fail, and the failed events are redelivered on top of the backlog.',
    app: 'stock-db-sync',
    flow: {
      name: 'stock-eventFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'stock-movements, maxConcurrency 32'],
        ['map', 'Transform Message', 'event to sku, storeId, qty'],
        ['db', 'Database Update', 'STOCK_LEVEL, pool of 5, maxWait 5 s'],
      ],
      handler: ['On Error Propagate', 'ANY: nack, redelivered'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'stock-movements, maxConcurrency 16'],
        ['map', 'Transform Message', 'event to sku, storeId, qty'],
        ['db', 'Database Update', 'STOCK_LEVEL, pool of 20, maxWait 30 s'],
      ],
    },
    failAt: 'db',
    metrics: [
      { id: 'backlog', label: 'Events waiting in stock-movements', start: 42000, broken: 300, patched: -200, fixed: -900 },
      { id: 'checkout', label: 'Connection checkout timeouts', start: 120, broken: 6, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['ERROR', 'stock-eventFlow: DB:CONNECTIVITY An attempt by a client to checkout a Connection has timed out'],
        ['WARN', 'Stock_DB pool: 5 of 5 connections busy, 27 threads waiting'],
      ],
      broken: [
        ['ERROR', 'stock-eventFlow: DB:CONNECTIVITY An attempt by a client to checkout a Connection has timed out, event {id} nacked'],
        ['INFO', 'stock-eventFlow: event {id}, STOCK_LEVEL updated in 3 ms'],
        ['WARN', 'Stock_DB pool: 5 of 5 connections busy, 27 threads waiting'],
      ],
      patched: [['INFO', 'stock-eventFlow: event {id}, STOCK_LEVEL updated (4 threads, slow drain)']],
      fixed: [['INFO', 'stock-eventFlow: event {id}, STOCK_LEVEL updated, pool 14 of 20 busy']],
    },
    evidence: [
      {
        title: 'Anypoint Monitoring: stock-db-sync',
        text: 'flow threads busy        32\nStock_DB pool active     5 of 5\nmedian DB update time    3 ms\nmedian wait for a connection  4.8 s\n\nThe database is fast. The flow waits for the pool, not for SQL Server.',
      },
      {
        title: 'SQL Server: SELECT COUNT(*) FROM sys.dm_exec_sessions WHERE program_name LIKE \'%JDBC%\' AND host_name LIKE \'mule-worker%\'',
        text: 'COUNT(*)\n--------\n       5\n\nSQL Server is at 12% CPU and could serve many more connections.',
      },
      { title: 'The pool and the flow', text: POOL_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Set mq.concurrency back to 4 in Runtime Manager and restart', ok: true, note: 'With 4 threads and 5 connections nobody waits, so the checkout timeouts stop. The backlog drains slowly, and the next time someone raises the concurrency the pool runs out again.', log: [['INFO', 'Runtime Manager: mq.concurrency = 4, application restarted'], ['INFO', 'Stock_DB pool: 4 of 5 connections busy, 0 waiting']] },
        { label: 'Purge the stock-movements queue and ask the stores for a full stock count', ok: false, note: 'The 42,000 events are real stock movements. A full count takes days, and stock is wrong until then.' },
        { label: 'Restart stock-db-sync', ok: false, note: 'It starts with the same 32 threads and the same pool of 5.', log: [['INFO', 'Application restarted'], ['ERROR', 'stock-eventFlow: DB:CONNECTIVITY An attempt by a client to checkout a Connection has timed out']] },
      ],
      relapse: 9,
      back: [['INFO', 'Sale weekend: backlog at 80000, mq.concurrency raised to 32 again'], ['ERROR', 'stock-eventFlow: DB:CONNECTIVITY An attempt by a client to checkout a Connection has timed out']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Stock_DB pooling profile, the flow maxConcurrency, and config-prod.yaml',
      lang: 'xml',
      before: POOL_BEFORE,
      options: [
        {
          label: 'Size the pool from a property, keep the flow concurrency below it, and give maxWait room',
          ok: true,
          note: 'Each thread that runs the update needs one connection, so the pool must be at least the flow concurrency. 16 threads on a pool of 20 never wait, and a short peak waits up to 30 seconds in place of failing. Both numbers live in properties, next to each other, so nobody raises one without the other. With 2 replicas that is 40 connections: agree that with the DBA.',
          after: `<db:config name="Stock_DB">
  <db:mssql-connection host="\${mssql.host}" port="1433"
      databaseName="\${mssql.database}" user="\${mssql.user}"
      password="\${secure::mssql.password}">
    <db:pooling-profile maxPoolSize="\${db.pool.max}" minPoolSize="2"
        maxWait="30" maxWaitUnit="SECONDS"/>
  </db:mssql-connection>
</db:config>

<flow name="stock-eventFlow" maxConcurrency="\${mq.concurrency}">
  <anypoint-mq:subscriber config-ref="Stock_MQ" destination="stock-movements"/>
  <db:update config-ref="Stock_DB">
    <db:sql>UPDATE STOCK_LEVEL SET qty_on_hand = qty_on_hand + :qty
WHERE store_id = :storeId AND sku = :sku</db:sql>
    <db:input-parameters>#[{ qty: payload.qty, storeId: payload.storeId, sku: payload.sku }]</db:input-parameters>
  </db:update>
</flow>

<!-- config-prod.yaml: keep mq.concurrency below db.pool.max -->
<!-- db.pool.max: "20" -->
<!-- mq.concurrency: "16" -->`,
        },
        {
          label: 'Set maxPoolSize="200"',
          ok: false,
          note: 'Two replicas could open 400 connections to a server sized for 100, and the other apps on it get refused. The flow needs 32 at most: the pool should match the concurrency, not be as large as possible.',
          after: POOL_BEFORE.replace('maxPoolSize="5"', 'maxPoolSize="200"'),
        },
        {
          label: 'Set maxWait="0" so threads wait for a connection without limit',
          ok: false,
          note: 'The errors stop, but 27 threads now wait forever behind 5 connections. The backlog drains at the speed of 5 threads, and a real database outage now hangs the flow with no error at all.',
          after: POOL_BEFORE.replace('maxWait="5" maxWaitUnit="SECONDS"', 'maxWait="0"'),
        },
        {
          label: 'Wrap the update in until-successful with 5 retries',
          ok: false,
          note: 'Each retry asks the same full pool for a connection again. The threads stay busy longer and the waits get longer for everyone.',
          after: POOL_BEFORE.replace('  <db:update', '  <until-successful maxRetries="5" millisBetweenRetries="2000">\n  <db:update').replace('</db:update>', '</db:update>\n  </until-successful>'),
        },
      ],
    },
    retest: [
      ['INFO', 'Sale weekend: backlog at 80000 events'],
      ['DEBUG', 'Stock_DB pool: 16 of 20 connections busy, 0 threads waiting'],
      ['INFO', 'stock-eventFlow: backlog drained in 25 minutes, 0 checkout timeouts'],
    ],
    cause: 'The flow runs 32 events at once and each needs a database connection, but the pool allows 5. The other 27 threads wait, and after maxWait (5 seconds) the checkout fails with DB:CONNECTIVITY. SQL Server itself is idle: the limit is in the app configuration.',
    runbook: {
      quick: 'Put the flow concurrency back below the pool size and restart, so no thread waits for a connection.',
      permanent: 'Set maxPoolSize and the flow maxConcurrency from properties, with the concurrency below the pool, and a maxWait long enough for a short peak. Multiply by the replica count and agree the total with the DBA.',
      where: ['src/main/mule/global.xml: db:pooling-profile of Stock_DB', 'src/main/mule/stock-event.xml: maxConcurrency of stock-eventFlow', 'src/main/resources/config-prod.yaml: db.pool.max and mq.concurrency'],
      prevent: ['Review rule: a change to a concurrency property also checks the pool of every connector the flow uses', 'Alert on DB:CONNECTIVITY checkout timeouts, which mean the pool, not the server'],
    },
  },

  {
    id: 'sqlserver-ag-failover',
    title: 'Always On failover leaves the app on the old node',
    severity: 'P1',
    error: 'DB:CONNECTIVITY: The target database, \'ORDERS\', is participating in an availability group and is currently not accessible for queries (Msg 976)',
    symptom: 'The database failed over during patching. The app still connects to the old primary by its node name and every write fails.',
    story:
      'Brightmart runs the ORDERS database in an Always On availability group on two nodes, sqlnode-a and sqlnode-b, behind the listener orders-ag-lsnr. At 02:05 the DBA failed over to sqlnode-b to patch sqlnode-a. order-db-sync connects to sqlnode-a by name, so it now talks to a secondary that does not accept queries. Its pooled connections broke at the failover, and every new one lands on the wrong node.',
    app: 'order-db-sync',
    flow: {
      name: 'order-syncFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'order-events'],
        ['map', 'Transform Message', 'event to ORDER_HEADER row'],
        ['db', 'Database Insert', 'ORDER_HEADER on sqlnode-a (node name)'],
      ],
      handler: ['On Error Propagate', 'ANY: nack, redelivered'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'order-events'],
        ['map', 'Transform Message', 'event to ORDER_HEADER row'],
        ['db', 'Database Insert', 'ORDER_HEADER via orders-ag-lsnr, multiSubnetFailover'],
      ],
    },
    failAt: 'db',
    metrics: [
      { id: 'failed', label: 'Failed order writes', start: 60, broken: 4, patched: 0, fixed: 0 },
      { id: 'waiting', label: 'Orders waiting to sync', start: 300, broken: 10, patched: -20, fixed: -30 },
    ],
    logs: {
      start: [
        ['ERROR', 'Order_DB: com.microsoft.sqlserver.jdbc.SQLServerException: The connection is closed'],
        ['ERROR', 'order-syncFlow: DB:CONNECTIVITY Msg 976 The target database, ORDERS, is participating in an availability group and is currently not accessible for queries'],
      ],
      broken: [
        ['ERROR', 'order-syncFlow: order NW-{n} DB:CONNECTIVITY Msg 976 database ORDERS not accessible for queries'],
        ['WARN', 'order-syncFlow: event {id} redelivered'],
      ],
      patched: [['INFO', 'order-syncFlow: order NW-{n} inserted (host sqlnode-b)']],
      fixed: [['INFO', 'order-syncFlow: order NW-{n} inserted (orders-ag-lsnr)']],
      deployed: [['INFO', 'Order_DB: connected to orders-ag-lsnr, primary replica sqlnode-b']],
    },
    evidence: [
      {
        title: 'SELECT replica_server_name, role_desc FROM sys.dm_hadr_availability_replica_states JOIN sys.availability_replicas ...',
        text: 'replica_server_name  role_desc   connected_state\nsqlnode-a            SECONDARY   CONNECTED\nsqlnode-b            PRIMARY     CONNECTED\n\nListener: orders-ag-lsnr, port 1433, IPs in two subnets',
      },
      { title: 'SQL Server error log on sqlnode-b', text: '02:05:11 The state of the local availability replica in availability group \'ORDERS_AG\' has changed from \'RESOLVING_NORMAL\' to \'PRIMARY_PENDING\' (manual failover)\n02:05:14 The state of the local availability replica in availability group \'ORDERS_AG\' has changed from \'PRIMARY_PENDING\' to \'PRIMARY_NORMAL\'' },
      { title: 'The connection in global.xml', text: AG_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Set mssql.host to sqlnode-b in Runtime Manager and restart', ok: true, note: 'The app now talks to the current primary and the orders sync again. When the DBA fails back to sqlnode-a after the patch, the app is on the wrong node again.', log: [['INFO', 'Runtime Manager: mssql.host = sqlnode-b.db.brightmart.example, application restarted'], ['INFO', 'Order_DB: connected to sqlnode-b']] },
        { label: 'Restart order-db-sync', ok: false, note: 'New connections go to the same host name, sqlnode-a, which is still the secondary.', log: [['INFO', 'Application restarted'], ['ERROR', 'order-syncFlow: DB:CONNECTIVITY Msg 976 database ORDERS not accessible for queries']] },
        { label: 'Ask the DBA to make the secondary readable', ok: false, note: 'A readable secondary accepts SELECT, not INSERT. The order writes still fail, now with a read-only error.', log: [['ERROR', 'order-syncFlow: DB:QUERY_EXECUTION Failed to update database ORDERS because the database is read-only']] },
      ],
      relapse: 9,
      back: [['INFO', 'DBA: patching done, failing back to sqlnode-a'], ['ERROR', 'order-syncFlow: DB:CONNECTIVITY Msg 976 The target database, ORDERS, is participating in an availability group and is currently not accessible for queries']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Order_DB connection (host, connection properties, pooling, reconnection) and config-prod.yaml',
      lang: 'xml',
      before: AG_BEFORE,
      options: [
        {
          label: 'Connect to the AG listener with multiSubnetFailover, a reconnection strategy and an idle limit on the pool',
          ok: true,
          note: 'The listener name always points to the current primary, so a failover needs no change in Mule. multiSubnetFailover=true makes the driver try every listener IP at once and connect in seconds after a failover. The reconnection strategy retries for a minute while the roles change. maxIdleTime closes pooled connections that sit idle, and the pool tests each connection on checkout (testConnectionOnCheckout is true by default), so a connection the failover broke is replaced before a flow uses it.',
          after: `<db:config name="Order_DB">
  <db:mssql-connection host="\${mssql.host}" port="1433"
      databaseName="ORDERS" user="\${mssql.user}"
      password="\${secure::mssql.password}">
    <db:pooling-profile maxPoolSize="10" minPoolSize="2"
        maxIdleTime="300"/>
    <reconnection>
      <reconnect frequency="5000" count="12"/>
    </reconnection>
    <db:connection-properties>
      <db:connection-property key="multiSubnetFailover" value="true"/>
      <db:connection-property key="loginTimeout" value="15"/>
    </db:connection-properties>
  </db:mssql-connection>
</db:config>

<!-- config-prod.yaml -->
<!-- mssql.host: "orders-ag-lsnr.db.brightmart.example" -->`,
        },
        {
          label: 'Point mssql.host to sqlnode-b for good',
          ok: false,
          note: 'It works until the next failover, which can be tonight\'s failback. A node name is always one failover away from the wrong node.',
          after: AG_BEFORE.replace('sqlnode-a.db.brightmart.example', 'sqlnode-b.db.brightmart.example'),
        },
        {
          label: 'Add reconnect-forever to the connection',
          ok: false,
          note: 'The connection to sqlnode-a succeeds: the server is up, it is only the secondary. Reconnecting forever reconnects to the wrong node, and the writes keep failing.',
          after: AG_BEFORE.replace('    <db:pooling-profile maxPoolSize="10" minPoolSize="2"/>', '    <db:pooling-profile maxPoolSize="10" minPoolSize="2"/>\n    <reconnection>\n      <reconnect-forever frequency="10000"/>\n    </reconnection>'),
        },
        {
          label: 'Add applicationIntent=ReadOnly to the connection',
          ok: false,
          note: 'Read intent routes a connection to a readable secondary. That is right for a report, but this app writes orders, so every insert fails as read-only.',
          after: AG_BEFORE.replace('    <db:pooling-profile maxPoolSize="10" minPoolSize="2"/>', '    <db:pooling-profile maxPoolSize="10" minPoolSize="2"/>\n    <db:connection-properties>\n      <db:connection-property key="applicationIntent" value="ReadOnly"/>\n    </db:connection-properties>'),
        },
      ],
    },
    retest: [
      ['INFO', 'DBA: patching done, failing back to sqlnode-a'],
      ['WARN', 'Order_DB: SQLServerException The connection is closed, reconnecting in 5000 ms, attempt 1'],
      ['INFO', 'Order_DB: connected to orders-ag-lsnr, primary replica sqlnode-a, 0 orders lost'],
    ],
    cause: 'The app connects to sqlnode-a by its node name in place of the availability group listener. After the failover sqlnode-a is a secondary that does not accept queries, so every new connection lands on the wrong node. There is also no reconnection strategy, so the connection errors during the role change go straight to the flow.',
    runbook: {
      quick: 'Point mssql.host to the node that is primary now and restart. Check the replica roles in sys.dm_hadr_availability_replica_states first.',
      permanent: 'Always connect to the availability group listener, with multiSubnetFailover=true, a reconnection strategy with a count, and maxIdleTime on the pool. Never put a node name in a property.',
      where: ['src/main/mule/global.xml: db:mssql-connection of Order_DB', 'src/main/resources/config-prod.yaml: mssql.host', 'The DBA team: the listener name and port of each availability group'],
      prevent: ['Test a manual failover in the test environment before every patch window', 'After a password rotation of the service account, update the secure property and restart within the window, and alert on Login failed (Msg 18456)'],
    },
  },

  {
    id: 'sqlserver-manual-begin-transaction',
    title: 'BEGIN TRANSACTION in a script leaves a session open',
    severity: 'P1',
    error: 'DB:QUERY_EXECUTION: Lock request time out period exceeded. (Msg 1222)',
    symptom: 'After one bad order, new orders wait on ORDER_HEADER and time out. A sleeping session holds an open transaction and nobody is running a query.',
    story:
      'Brightmart imports orders in order-db-import. The flow runs BEGIN TRANSACTION in a Database Execute script, then the inserts, then COMMIT TRANSACTION in another script. Each Database operation takes a connection from the pool on its own, so the three steps do not share one. At 01:12 an order with an unknown SKU failed the line insert, the COMMIT never ran, and the connection that ran BEGIN went back to the pool with its transaction still open. Its locks stay, and 14 sessions wait behind them.',
    app: 'order-db-import',
    flow: {
      name: 'order-importFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'order-events'],
        ['map', 'Transform Message', 'event to order and lines'],
        ['begin', 'Database Execute script', 'BEGIN TRANSACTION as a statement'],
        ['hdr', 'Database Insert', 'ORDER_HEADER'],
        ['lines', 'Database Bulk insert', 'ORDER_LINE'],
        ['commit', 'Database Execute script', 'COMMIT TRANSACTION as a statement'],
      ],
      handler: ['On Error Propagate', 'ANY: nack, redelivered'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'order-events'],
        ['map', 'Transform Message', 'event to order and lines'],
        ['tx', 'Try (ALWAYS_BEGIN)', 'local transaction managed by Mule'],
        ['hdr', 'Database Insert', 'ORDER_HEADER'],
        ['lines', 'Database Bulk insert', 'ORDER_LINE'],
      ],
    },
    failAt: 'lines',
    metrics: [
      { id: 'blocked', label: 'Sessions waiting on ORDER_HEADER', start: 14, broken: 2, patched: -5, fixed: -7 },
      { id: 'failed', label: 'Orders failed with Msg 1222', start: 9, broken: 1, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['ERROR', 'order-importFlow: DB:QUERY_EXECUTION Lock request time out period exceeded (Msg 1222), order NW-30877'],
        ['WARN', 'Order_DB pool: 10 of 10 connections busy, 14 requests waiting'],
      ],
      broken: [
        ['ERROR', 'order-importFlow: order NW-{n} DB:QUERY_EXECUTION Lock request time out period exceeded (Msg 1222)'],
        ['WARN', 'order-importFlow: event {id} redelivered'],
        ['ERROR', 'order-importFlow: order NW-{n} DB:QUERY_EXECUTION Cannot insert ORDER_LINE, foreign key FK_ORDER_LINE_SKU, BEGIN left open'],
      ],
      patched: [['INFO', 'order-importFlow: order NW-{n} imported, ORDER_HEADER and ORDER_LINE stored']],
      fixed: [['INFO', 'order-importFlow: order NW-{n} imported in one Mule transaction']],
    },
    evidence: [
      {
        title: 'Sessions with an open transaction and no running request',
        text: 'session  status    open_tran  last_batch           blocking\n118      sleeping  1          2026-12-02 01:12:07  14 sessions\n131      sleeping  1          2026-12-02 01:40:51  3 sessions\n\nsession 118 holds X locks on ORDER_HEADER (order NW-30871). It runs no query: the app never sent COMMIT or ROLLBACK on that connection.',
      },
      { title: 'DBCC OPENTRAN', text: 'Oldest active transaction:\n    SPID (server process ID): 118\n    Name          : user_transaction\n    Start time    : Dec  2 2026  1:12:07:210AM\n    Last request  : BEGIN TRANSACTION' },
      { title: 'The flow in order-import.xml', text: TRAN_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Find the sleeping sessions with an open transaction and KILL them', ok: true, note: 'KILL rolls the open transaction back and frees its locks, so the 14 waiting sessions go through at once. The flow code is unchanged: the next order that fails between BEGIN and COMMIT leaves another open session.', log: [['INFO', 'DBA: KILL 118, KILL 131, 2 open transactions rolled back'], ['INFO', 'Order_DB pool: 3 of 10 connections busy, 0 waiting']] },
        { label: 'Restart order-db-import', ok: false, note: 'It starts with the same flow, and the redelivered poison order fails the same way and opens a new transaction. The pool of the old worker may take minutes to close, so the blocking stays for a while.', log: [['INFO', 'Application restarted'], ['ERROR', 'order-importFlow: DB:QUERY_EXECUTION Lock request time out period exceeded (Msg 1222)']] },
        { label: 'Set LOCK_TIMEOUT to 120 seconds on the connection', ok: false, note: 'The waiting sessions now wait longer for a lock that nobody will ever release. The pool fills with waiting threads and the whole app stops answering.', log: [['WARN', 'Order_DB pool: 10 of 10 connections busy, 40 requests waiting']] },
      ],
      relapse: 8,
      back: [['INFO', 'order-importFlow: order NW-{n} fails on an unknown SKU, BEGIN not committed'], ['ERROR', 'order-importFlow: DB:QUERY_EXECUTION Lock request time out period exceeded (Msg 1222)']],
    },
    permanent: {
      file: 'src/main/mule/order-import.xml',
      where: 'Anypoint Studio: the two Execute script steps and the inserts of order-importFlow',
      lang: 'xml',
      before: TRAN_BEFORE,
      options: [
        {
          label: 'Remove the BEGIN and COMMIT scripts and run the two inserts in a Try scope with a local transaction',
          ok: true,
          note: 'Mule opens the transaction on one connection, runs both inserts on that same connection and commits when the scope ends. When the line insert fails, the error leaves the scope and Mule rolls back on the same connection, so no session keeps an open transaction. The error still propagates, so the event is nacked and goes to the dead letter queue after the redeliveries.',
          after: `<flow name="order-importFlow">
  <anypoint-mq:subscriber config-ref="Order_MQ" destination="order-events"/>
  <ee:transform doc:name="Event to order and lines"/>
  <try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL">
    <db:insert config-ref="Order_DB">
      <db:sql>INSERT INTO ORDER_HEADER (order_id, customer_id, status)
VALUES (:orderId, :customerId, 'NEW')</db:sql>
      <db:input-parameters>#[{ orderId: payload.orderId, customerId: payload.customerId }]</db:input-parameters>
    </db:insert>
    <db:bulk-insert config-ref="Order_DB">
      <db:sql>INSERT INTO ORDER_LINE (order_id, line_no, sku, qty)
VALUES (:orderId, :lineNo, :sku, :qty)</db:sql>
      <db:bulk-input-parameters>#[payload.lines]</db:bulk-input-parameters>
    </db:bulk-insert>
  </try>
  <error-handler>
    <on-error-propagate type="DB:QUERY_EXECUTION">
      <logger level="ERROR" message="order #[payload.orderId] rolled back: #[error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>`,
        },
        {
          label: 'Add a ROLLBACK TRANSACTION script in an On Error Continue handler',
          ok: false,
          note: 'The rollback script takes a connection from the pool, and it is not the one that ran BEGIN. It fails with Msg 3903 (no corresponding BEGIN TRANSACTION) or rolls back something else, and the original session keeps its locks.',
          after: TRAN_BEFORE.replace('</flow>', `  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION">
      <db:execute-script config-ref="Order_DB">
        <db:sql>ROLLBACK TRANSACTION</db:sql>
      </db:execute-script>
    </on-error-continue>
  </error-handler>
</flow>`),
        },
        {
          label: 'Start the BEGIN script with SET XACT_ABORT ON',
          ok: false,
          note: 'XACT_ABORT rolls back the transaction of the connection that hit the error. Here the failing insert runs on another connection, so the connection that holds the open transaction never sees the error and stays open.',
          after: TRAN_BEFORE.replace('<db:sql>BEGIN TRANSACTION</db:sql>', '<db:sql>SET XACT_ABORT ON; BEGIN TRANSACTION</db:sql>'),
        },
        {
          label: 'Set maxIdleTime="60" on the pooling profile of Order_DB',
          ok: false,
          note: 'Idle connections are closed after a minute, but a connection with an open transaction goes back into use before that. The next order runs its inserts inside the old transaction, and its COMMIT commits the half finished work of the failed order.',
          after: `<db:config name="Order_DB">
  <db:mssql-connection host="\${mssql.host}" port="1433"
      databaseName="ORDERS" user="\${mssql.user}"
      password="\${secure::mssql.password}">
    <db:pooling-profile maxPoolSize="10" minPoolSize="2" maxIdleTime="60"/>
  </db:mssql-connection>
</db:config>

${TRAN_BEFORE}`,
        },
      ],
    },
    retest: [
      ['INFO', 'order-importFlow: order NW-{n} fails on an unknown SKU, line insert rejected'],
      ['DEBUG', 'order-importFlow: local transaction rolled back on the same connection, 0 open transactions'],
      ['INFO', 'order-importFlow: next order NW-{n} imported, no lock wait, event of the bad order sent to the dead letter queue'],
    ],
    cause: 'BEGIN TRANSACTION and COMMIT TRANSACTION are sent as plain statements, and Mule takes a connection from the pool for each Database operation. The transaction is not tied to the inserts, and when one step fails the COMMIT never runs. The connection that ran BEGIN returns to the pool with the transaction still open, and its locks block every other order.',
    runbook: {
      quick: 'Find the sleeping sessions with open_tran above 0 (sys.dm_exec_sessions and DBCC OPENTRAN) and KILL them, so the locks are freed.',
      permanent: 'Never open a transaction with a statement. Put the operations in a Try scope with transactionalAction ALWAYS_BEGIN and transactionType LOCAL, and let the error propagate so Mule rolls back on the same connection.',
      where: ['src/main/mule/order-import.xml: the Execute script steps and the inserts of order-importFlow', 'SQL Server: sys.dm_tran_session_transactions and DBCC OPENTRAN', 'Anypoint MQ: the dead letter queue of order-events'],
      prevent: ['Code review rule: no BEGIN, COMMIT or ROLLBACK in a db:execute-script', 'Alert on a session with an open transaction and no request for more than 5 minutes'],
    },
  },

  {
    id: 'sqlserver-duplicate-key-on-retry',
    title: 'A redelivered booking fails on the unique key',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: Violation of UNIQUE KEY constraint \'UQ_BOOKING_ref\'. Cannot insert duplicate key in object \'dbo.SHIPMENT_BOOKING\'. The duplicate key value is (BC-77120). (Msg 2627)',
    symptom: 'About 30 bookings from Bayline Carriers fail on the unique key every night at 02:10, go back to the queue and end in the dead letter queue. The bookings are already in the table.',
    story:
      'Bayline Carriers sends one booking event per shipment. booking-sync inserts it into SHIPMENT_BOOKING, which has a unique constraint on booking_ref. At 02:10 the storage snapshot slows the log writes, and some commits take 31 seconds. The insert has queryTimeout 30, so Mule sees a timeout and nacks the event, but SQL Server committed the row a moment later. The event comes back, the insert runs again and fails with Msg 2627. Tonight 30 events ended in the dead letter queue.',
    app: 'booking-sync',
    flow: {
      name: 'booking-syncFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'carrier-bookings'],
        ['map', 'Transform Message', 'event to booking row'],
        ['db', 'Database Insert', 'SHIPMENT_BOOKING, queryTimeout 30 s'],
      ],
      handler: ['On Error Propagate', 'ANY: nack, redelivered, then the dead letter queue'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'carrier-bookings'],
        ['map', 'Transform Message', 'event to booking row'],
        ['db', 'Database Update', 'MERGE on booking_ref, insert only if missing'],
      ],
    },
    failAt: 'db',
    metrics: [
      { id: 'dup', label: 'Bookings failing with Msg 2627', start: 30, broken: 3, patched: -8, fixed: -10 },
      { id: 'dlq', label: 'Events in the dead letter queue', start: 30, broken: 2, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['ERROR', 'booking-syncFlow: DB:QUERY_EXECUTION Violation of UNIQUE KEY constraint UQ_BOOKING_ref, duplicate key value is (BC-77120)'],
        ['WARN', 'booking-syncFlow: event {id} moved to the dead letter queue after 5 deliveries'],
      ],
      broken: [
        ['WARN', 'booking-syncFlow: booking BC-{n} DB:QUERY_EXECUTION The query has timed out after 30 s, event nacked'],
        ['ERROR', 'booking-syncFlow: booking BC-{n} redelivered, Msg 2627 duplicate key, row already stored'],
        ['INFO', 'booking-syncFlow: booking BC-{n} inserted'],
      ],
      patched: [['INFO', 'booking-syncFlow: booking BC-{n} checked against SHIPMENT_BOOKING, already stored, event removed']],
      fixed: [['INFO', 'booking-syncFlow: booking BC-{n} merged, 0 duplicate key errors']],
    },
    evidence: [
      {
        title: 'SHIPMENT_BOOKING for one failed event',
        text: 'SELECT booking_ref, carrier, booked_at FROM SHIPMENT_BOOKING WHERE booking_ref = \'BC-77120\'\n\nbooking_ref  carrier   booked_at\nBC-77120     BAYLINE   2026-12-02 02:10:31\n\nThe row exists. It was committed at 02:10:31, one second after Mule gave up at 02:10:30.',
      },
      {
        title: 'Anypoint MQ: one event, deliveries',
        text: 'event 8c1f  delivery 1  02:10:00  nack, DB:QUERY_EXECUTION query timed out after 30 s\nevent 8c1f  delivery 2  02:10:06  nack, Msg 2627 duplicate key BC-77120\nevent 8c1f  delivery 3  02:10:12  nack, Msg 2627 duplicate key BC-77120\n...\nevent 8c1f  delivery 5  02:10:24  moved to the dead letter queue',
      },
      { title: 'The flow in booking-sync.xml', text: BOOK_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Check the 30 events against SHIPMENT_BOOKING and remove the ones whose booking_ref is already stored from the dead letter queue', ok: true, note: 'The rows are already in the table, so removing the events loses nothing, and the carrier sees all bookings. Any event whose reference is missing is sent back to the main queue. The next slow commit at 02:10 does the same again.', log: [['INFO', 'Anypoint MQ: 30 events checked, 30 already stored, removed from the dead letter queue']] },
        { label: 'Drop the unique constraint UQ_BOOKING_ref', ok: false, note: 'The errors stop, but the next redelivery inserts a second copy of the booking, and the carrier gets two pickups for one shipment.', log: [['WARN', 'booking-syncFlow: booking BC-{n} inserted twice, 2 rows for one booking_ref']] },
        { label: 'Restart booking-sync', ok: false, note: 'The events are redelivered to the same flow and fail on the same unique key.', log: [['INFO', 'Application restarted'], ['ERROR', 'booking-syncFlow: DB:QUERY_EXECUTION Violation of UNIQUE KEY constraint UQ_BOOKING_ref']] },
      ],
      relapse: 9,
      back: [['WARN', 'Storage snapshot at 02:10: commits take 31 s'], ['ERROR', 'booking-syncFlow: DB:QUERY_EXECUTION Violation of UNIQUE KEY constraint UQ_BOOKING_ref, duplicate key value is (BC-{n})']],
    },
    permanent: {
      file: 'src/main/mule/booking-sync.xml',
      where: 'Anypoint Studio: the Database operation of booking-syncFlow',
      lang: 'xml',
      before: BOOK_BEFORE,
      options: [
        {
          label: 'Make the write idempotent: a MERGE on booking_ref that inserts only when the row is missing',
          ok: true,
          note: 'The same event can now run any number of times with the same result: the first run inserts the row, every later run finds it and changes nothing. HOLDLOCK makes the check and the insert one step, so two consumers with the same event cannot both insert. A real problem, such as a bad carrier code, still fails and is nacked as before.',
          after: `<flow name="booking-syncFlow">
  <anypoint-mq:subscriber config-ref="Booking_MQ" destination="carrier-bookings"/>
  <ee:transform doc:name="Event to booking row"/>
  <db:update config-ref="Booking_DB" queryTimeout="30" queryTimeoutUnit="SECONDS">
    <db:sql>MERGE dbo.SHIPMENT_BOOKING WITH (HOLDLOCK) AS t
USING (SELECT :ref AS booking_ref) AS s
ON t.booking_ref = s.booking_ref
WHEN NOT MATCHED THEN
  INSERT (booking_ref, carrier, order_id, booked_at)
  VALUES (:ref, :carrier, :orderId, SYSUTCDATETIME());</db:sql>
    <db:input-parameters>#[{ ref: payload.bookingRef, carrier: payload.carrier, orderId: payload.orderId }]</db:input-parameters>
  </db:update>
</flow>`,
        },
        {
          label: 'Check with IF NOT EXISTS (SELECT 1 ...) before the INSERT',
          ok: false,
          note: 'The check and the insert are two steps. With 4 consumers, two of them can run the check for the same booking at the same moment, both see no row, and one still fails with Msg 2627.',
          after: BOOK_BEFORE.replace('<db:sql>INSERT INTO SHIPMENT_BOOKING', '<db:sql>IF NOT EXISTS (SELECT 1 FROM SHIPMENT_BOOKING WHERE booking_ref = :ref)\nINSERT INTO SHIPMENT_BOOKING'),
        },
        {
          label: 'Catch every DB:QUERY_EXECUTION with On Error Continue and ack the event',
          ok: false,
          note: 'The duplicate key goes away, and so does every real error: a foreign key failure or a bad value is acked and the booking is lost with only a log line.',
          after: BOOK_BEFORE.replace('</flow>', `  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION">
      <logger level="WARN" message="ignored: #[error.description]"/>
    </on-error-continue>
  </error-handler>
</flow>`),
        },
        {
          label: 'Raise queryTimeout from 30 to 120 seconds',
          ok: false,
          note: 'The 31 second commits now succeed, but the same thing happens whenever the app restarts or the network drops between the commit and the ack. Any redelivery still inserts the same booking twice.',
          after: BOOK_BEFORE.replace('queryTimeout="30"', 'queryTimeout="120"'),
        },
      ],
    },
    retest: [
      ['WARN', 'booking-syncFlow: booking BC-{n} DB:QUERY_EXECUTION The query has timed out after 30 s, event nacked'],
      ['DEBUG', 'booking-syncFlow: delivery 2 of booking BC-{n}, MERGE found the row, 0 rows inserted'],
      ['INFO', 'booking-syncFlow: booking BC-{n} acked, 1 row in SHIPMENT_BOOKING, dead letter queue empty'],
    ],
    cause: 'The insert is not idempotent. When the commit finishes a moment after Mule gave up, the row is stored but the event is nacked and delivered again. The second insert hits the unique constraint on booking_ref and fails with Msg 2627, five times, until the event ends in the dead letter queue.',
    runbook: {
      quick: 'Compare the events in the dead letter queue with SHIPMENT_BOOKING by booking_ref. Remove the ones already stored and replay the others.',
      permanent: 'Write with a statement that is safe to run twice: a MERGE with HOLDLOCK (or an upsert on the business key) that inserts only when the key is missing. Keep the unique constraint as the last guard.',
      where: ['src/main/mule/booking-sync.xml: the db operation of booking-syncFlow', 'SQL Server: the unique constraint UQ_BOOKING_ref on SHIPMENT_BOOKING', 'Anypoint MQ: the dead letter queue of carrier-bookings'],
      prevent: ['Design rule: every consumer that writes to a database must be safe to run twice for the same event', 'Alert when the dead letter queue gets an event that fails with Msg 2627']
    },
  },

  {
    id: 'sqlserver-readers-blocked-by-update',
    title: 'Stock reads wait behind one big UPDATE',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: The query has timed out (GET /stores/118/availability), blocked by another session',
    symptom: 'Every morning at 05:30 the availability API times out for 4 minutes. The stock reload runs on the same table and the readers wait for it.',
    story:
      'availability-api tells the Brightmart store tablets how many units of a SKU a store has, by reading STOCK_LEVEL. At 05:30 stock-reloadFlow loads the counted quantities with one UPDATE on 310,000 rows, which takes about 4 minutes. SQL Server escalates the row locks to a lock on the whole table, and under the default read committed level every read waits for that lock. The tablets show no stock while the reload runs.',
    app: 'availability-api',
    flow: {
      name: 'get-availabilityFlow',
      steps: [
        ['src', 'HTTP Listener', 'GET /stores/{storeId}/availability'],
        ['db', 'Database Select', 'STOCK_LEVEL by store_id, waits for the reload lock'],
        ['map', 'Transform Message', 'rows to JSON'],
      ],
      handler: ['On Error Propagate', 'ANY: HTTP 500'],
    },
    failAt: 'db',
    metrics: [
      { id: 'timeouts', label: 'Availability calls timed out', start: 70, broken: 4, patched: -20, fixed: -25 },
      { id: 'waiting', label: 'Sessions waiting on the reload (LCK_M_S)', start: 36, broken: 3, patched: -10, fixed: -12 },
    ],
    logs: {
      start: [
        ['ERROR', 'get-availabilityFlow: DB:QUERY_EXECUTION The query has timed out, GET /stores/118/availability'],
        ['WARN', 'Stock_DB pool: 10 of 10 connections busy, 36 sessions waiting for a lock'],
      ],
      broken: [
        ['ERROR', 'get-availabilityFlow: GET /stores/{n}/availability DB:QUERY_EXECUTION The query has timed out after 10 s'],
        ['INFO', 'stock-reloadFlow: UPDATE STOCK_LEVEL running, {n} rows changed so far'],
        ['WARN', 'Stock_DB pool: 10 of 10 connections busy'],
      ],
      patched: [['INFO', 'get-availabilityFlow: GET /stores/{n}/availability 200 in 18 ms (reload paused)']],
      fixed: [['INFO', 'get-availabilityFlow: GET /stores/{n}/availability 200 in 21 ms, reload running']],
    },
    evidence: [
      {
        title: 'sys.dm_exec_requests during the reload',
        text: 'session  status     wait_type  wait_ms  blocking_session  command\n77       running    -          241000   0                 UPDATE (stock-reloadFlow)\n90       suspended  LCK_M_S    9800     77                SELECT (availability-api)\n91       suspended  LCK_M_S    9400     77                SELECT (availability-api)\n... 34 more sessions waiting on session 77',
      },
      { title: 'sys.dm_tran_locks for session 77', text: 'resource_type  request_mode  request_status  count\nOBJECT         X            GRANT           1     (lock escalation from 310,000 row locks)\n\nThe reload holds an exclusive lock on dbo.STOCK_LEVEL for the whole statement.' },
      { title: 'The database setting and the statements', text: RCSI_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Pause the stock-reload scheduler and run the reload after 22:00', ok: true, note: 'With no big UPDATE during the morning there is no lock to wait for, so the tablets answer again. The reload only moves: any other big update on the table in the day blocks the readers again.', log: [['INFO', 'Runtime Manager: stock-reloadFlow scheduler stopped'], ['INFO', 'get-availabilityFlow: GET /stores/118/availability 200 in 18 ms']] },
        { label: 'KILL the reload session 77', ok: false, note: 'SQL Server rolls the 4 minutes of work back, and the rollback holds the lock almost as long. The readers wait anyway, stock stays old, and the reload starts again on its next run.', log: [['WARN', 'DBA: KILL 77, rollback in progress, 62% complete'], ['ERROR', 'get-availabilityFlow: DB:QUERY_EXECUTION The query has timed out']] },
        { label: 'Restart availability-api', ok: false, note: 'The new connections wait for the same lock, so nothing changes.', log: [['INFO', 'Application restarted'], ['ERROR', 'get-availabilityFlow: DB:QUERY_EXECUTION The query has timed out']] },
      ],
      relapse: 9,
      back: [['INFO', 'Month end: second stock load started at 11:00 on STOCK_LEVEL'], ['ERROR', 'get-availabilityFlow: DB:QUERY_EXECUTION The query has timed out after 10 s']],
    },
    permanent: {
      file: 'db/migrations/V57__stock_read_committed_snapshot.sql',
      where: 'Database project: a new migration script for the STOCK database',
      lang: 'sql',
      before: RCSI_BEFORE,
      options: [
        {
          label: 'Turn on READ_COMMITTED_SNAPSHOT for the STOCK database',
          ok: true,
          note: 'Readers now see the last committed version of each row from the version store, in place of waiting for the lock. The reload can run for 4 minutes and the tablets still answer, with the quantities from before the reload until it commits. No change in the Mule flow is needed. The version store uses tempdb, so check its size, and run the ALTER in a quiet window: it needs the database to itself for a moment.',
          after: `${RCSI_BEFORE}

-- V57: readers use row versions, writers do not block them
ALTER DATABASE STOCK SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;`,
        },
        {
          label: 'Add WITH (NOLOCK) to the select of availability-api',
          ok: false,
          note: 'The read no longer waits, but it also reads rows in the middle of the update and can skip or repeat rows. A tablet can show a quantity that was never committed.',
          after: `${RCSI_BEFORE}

-- availability-api select changed to:
-- SELECT sku, qty_available FROM dbo.STOCK_LEVEL WITH (NOLOCK) WHERE store_id = @P0`,
        },
        {
          label: 'Turn on ALLOW_SNAPSHOT_ISOLATION only',
          ok: false,
          note: 'It allows snapshot transactions, but each session must ask for them. The Mule select still runs under read committed with locks, so the readers keep waiting.',
          after: `${RCSI_BEFORE}

ALTER DATABASE STOCK SET ALLOW_SNAPSHOT_ISOLATION ON;`,
        },
        {
          label: 'Set transactionIsolation="SERIALIZABLE" on the connection of availability-api',
          ok: false,
          note: 'Serializable takes more locks, not fewer. The readers wait for the reload all the same and now also block the writers.',
          after: `${RCSI_BEFORE}

-- global.xml: <db:mssql-connection ... transactionIsolation="SERIALIZABLE"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'stock-reloadFlow: 05:30 reload started, UPDATE on 310,000 rows'],
      ['DEBUG', 'get-availabilityFlow: GET /stores/118/availability read the committed row version, no lock wait'],
      ['INFO', 'get-availabilityFlow: 4 minutes of reload, 0 timeouts, p95 24 ms'],
    ],
    cause: 'The reload updates 310,000 rows in one statement, and SQL Server escalates the row locks to an exclusive lock on the whole table. Under the default read committed level a reader must wait for that lock, so every availability call waits for the 4 minutes of the reload and times out after 10 seconds.',
    runbook: {
      quick: 'Pause the reload (or run it outside opening hours) so no exclusive lock is held while the readers work.',
      permanent: 'Enable READ_COMMITTED_SNAPSHOT on the database in a migration, in a quiet window, and size tempdb for the version store. Also keep big updates in chunks of a few thousand rows, so they escalate less.',
      where: ['db/migrations: a new script V57 for the STOCK database', 'SQL Server: sys.dm_exec_requests (blocking_session_id) and sys.dm_tran_locks', 'src/main/mule/stock-reload.xml: the size of each update'],
      prevent: ['Alert on sessions waiting on LCK_M_S for more than 10 seconds', 'Design rule: a table read by an API and loaded in bulk uses row versioning, not hints']
    },
  },

  {
    id: 'sqlserver-row-by-row-insert',
    title: 'The daily sales load inserts one row at a time',
    severity: 'P2',
    error: 'No error: the load finishes at 08:10, after the stores open at 07:00',
    symptom: 'The sales load of 2.4 million rows takes 6 hours. The morning sales report is empty or half full when the stores open.',
    story:
      'Brightmart stores send the day sales in one CSV file of 2.4 million rows, and sales-load puts them in SALES_STG at 02:00. The flow reads the file and, in a For Each, runs one Database Insert per row. Each insert is its own transaction and costs a round trip of about 9 ms. When the file had 400,000 rows the load took 1 hour. At 2.4 million rows it takes 6 hours and the report at 07:00 reads a half loaded table.',
    app: 'sales-load',
    flow: {
      name: 'sales-loadFlow',
      steps: [
        ['src', 'Scheduler', 'cron 02:00'],
        ['read', 'File Read', '/in/sales_daily.csv'],
        ['map', 'Transform Message', 'CSV to Java, all rows in memory'],
        ['db', 'Database Insert', 'one row per call inside For Each'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'cron 02:00'],
        ['read', 'File Read', '/in/sales_daily.csv'],
        ['map', 'Transform Message', 'CSV streamed, not held in memory'],
        ['db', 'Database Bulk insert', '1000 rows per call, one transaction each'],
      ],
    },
    failAt: 'db',
    metrics: [
      { id: 'loaded', label: 'Rows loaded (thousands)', start: 300, broken: 20, patched: 60, fixed: 400, max: 2400 },
      { id: 'late', label: 'Minutes after the 07:00 opening', start: 20, broken: 2, patched: -4, fixed: -8 },
    ],
    logs: {
      start: [
        ['WARN', 'sales-loadFlow: 2,400,000 rows read, For Each running for 5 h 41 min, 300000 rows inserted'],
        ['WARN', 'Reports: SALES_STG has 1,820,000 of 2,400,000 rows at 07:00'],
      ],
      broken: [
        ['INFO', 'sales-loadFlow: row {n} inserted into SALES_STG in 9 ms'],
        ['WARN', 'sales-loadFlow: the load is at 61%, 07:00 is past'],
        ['INFO', 'sales-loadFlow: row {n} inserted into SALES_STG in 8 ms'],
      ],
      patched: [['INFO', 'sales-loadFlow: started at 22:00, row {n} inserted (6 hours, ends before 07:00)']],
      fixed: [['INFO', 'sales-loadFlow: batch {n} of 1000 rows stored in one transaction in 70 ms']],
    },
    evidence: [
      {
        title: 'Anypoint Monitoring and SQL Server wait statistics during the load',
        text: 'Database Insert median time      9 ms     (2.4 million calls)\nSQL Server CPU                   4%\nTop wait type                    WRITELOG (one log flush for each insert)\nMule worker CPU                  6%, heap 71%\n\nNeither side is busy. The load waits for 2.4 million round trips and 2.4 million commits.',
      },
      { title: 'Load history', text: 'month   rows       duration\nJune    400,000    1 h 05 min\nSept    1,300,000  3 h 10 min\nDec     2,400,000  6 h 08 min\n\nThe time grows in step with the rows.' },
      { title: 'The flow in sales-load.xml', text: LOAD_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Start the load at 22:00 instead of 02:00, from the cron property', ok: true, note: 'The 6 hours now end before 07:00, so the report is full when the stores open. The load is still one row at a time: when the file grows past 3 million rows it overruns again.', log: [['INFO', 'Runtime Manager: sales.load.cron = 0 0 22 * * ?, application restarted']] },
        { label: 'Raise maxPoolSize from 10 to 40', ok: false, note: 'The For Each uses one connection at a time, so a larger pool is never used. The load takes the same 6 hours.', log: [['INFO', 'Sales_DB pool: 1 of 40 connections busy']] },
        { label: 'Move sales-load to a worker with 4 vCores', ok: false, note: 'The worker is at 6% CPU. The time is spent waiting for the database round trips, so a bigger worker does not change it.', log: [['INFO', 'Scaling sales-load to 4 vCores'], ['WARN', 'sales-loadFlow: row {n} inserted in 9 ms']] },
      ],
      relapse: 10,
      back: [['INFO', 'sales-loadFlow: the file now has 3,100,000 rows'], ['WARN', 'sales-loadFlow: the load ends at 07:50, after the opening']],
    },
    permanent: {
      file: 'src/main/mule/sales-load.xml',
      where: 'Anypoint Studio: the transform and the For Each of sales-loadFlow',
      lang: 'xml',
      before: LOAD_BEFORE,
      options: [
        {
          label: 'Stream the CSV and bulk insert it in chunks of 1000 rows, one transaction per chunk',
          ok: true,
          note: 'A bulk insert sends 1000 rows in one round trip and commits once, so the load needs 2,400 calls in place of 2.4 million, and the time goes from 6 hours to a few minutes. Streaming keeps one chunk in memory, not the whole file. A failed chunk rolls back as a unit and the error shows which chunk, so a rerun is clear. If the file must be loaded all or nothing, load into SALES_STG and swap the table after.',
          after: `<flow name="sales-loadFlow">
  <scheduler>
    <scheduling-strategy><cron expression="\${sales.load.cron}"/></scheduling-strategy>
  </scheduler>
  <file:read config-ref="Share_File" path="/in/sales_daily.csv"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
input payload application/csv streaming=true
output application/java
---
payload]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <foreach batchSize="1000">
    <try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL">
      <db:bulk-insert config-ref="Sales_DB">
        <db:sql>INSERT INTO SALES_STG (store_id, sku, qty, sold_at)
VALUES (:store_id, :sku, :qty, :sold_at)</db:sql>
        <db:bulk-input-parameters>#[payload]</db:bulk-input-parameters>
      </db:bulk-insert>
    </try>
  </foreach>
</flow>`,
        },
        {
          label: 'Load all 2.4 million rows with one Database Bulk insert and no For Each',
          ok: false,
          note: 'The whole file is held in memory as Java objects and the worker runs out of heap. It also becomes one huge transaction that fills the transaction log, and one bad row rolls back the 2.4 million.',
          after: `<flow name="sales-loadFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 2 * * ?"/></scheduling-strategy>
  </scheduler>
  <file:read config-ref="Share_File" path="/in/sales_daily.csv"/>
  <ee:transform doc:name="CSV to Java"/>
  <db:bulk-insert config-ref="Sales_DB">
    <db:sql>INSERT INTO SALES_STG (store_id, sku, qty, sold_at)
VALUES (:store_id, :sku, :qty, :sold_at)</db:sql>
    <db:bulk-input-parameters>#[payload]</db:bulk-input-parameters>
  </db:bulk-insert>
</flow>`,
        },
        {
          label: 'Put each Database Insert in an Async scope so rows go in parallel',
          ok: false,
          note: 'Async starts 2.4 million tasks with no limit and no error handling: failures are lost, the pool of 10 is the bottleneck, and the worker runs out of threads or memory long before the end.',
          after: LOAD_BEFORE.replace('    <db:insert', '    <async>\n    <db:insert').replace('</db:insert>', '</db:insert>\n    </async>'),
        },
        {
          label: 'Run two instances of sales-load, one on each replica, on the same file',
          ok: false,
          note: 'Both replicas read the same file and insert the same rows, so SALES_STG gets every row twice. The report doubles its sales, and each instance is still row by row.',
          after: LOAD_BEFORE.replace('<cron expression="0 0 2 * * ?"/>', '<cron expression="0 0 2 * * ?"/>\n    <!-- deployed with 2 replicas, each runs this flow -->'),
        },
      ],
    },
    retest: [
      ['INFO', 'sales-loadFlow: file sales_daily.csv, 2,400,000 rows, streaming'],
      ['DEBUG', 'sales-loadFlow: batch 1200 of 2400 stored, heap 38%, WRITELOG waits down 99%'],
      ['INFO', 'sales-loadFlow: all 2,400 batches stored in 6 minutes, ready long before 07:00'],
    ],
    cause: 'The For Each sends one INSERT per row, and each one is its own round trip and its own commit. With 2.4 million rows at 9 ms the load takes 6 hours, because the time grows with the row count and is spent waiting for the database, not working. The load now ends after the stores open.',
    runbook: {
      quick: 'Start the load earlier (from a property) so it ends before the report runs, and plan the real fix before the file grows again.',
      permanent: 'Read the file as a stream and use a Database Bulk insert in chunks (For Each with batchSize of 500 to 5000), each chunk in its own local transaction. Move the chunk size and the cron to properties.',
      where: ['src/main/mule/sales-load.xml: the transform and the For Each of sales-loadFlow', 'src/main/resources/config-prod.yaml: sales.load.cron', 'SQL Server: wait statistics (WRITELOG) during the load'],
      prevent: ['Rule: no Database Insert inside a For Each for more than a few hundred rows', 'Alert when a load runs for more than 70% of its time window']
    },
  },
]
