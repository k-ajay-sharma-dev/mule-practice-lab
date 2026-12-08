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

<!-- config.yaml -->
<!-- mq.concurrency: "32"   raised on Friday for the sale backlog -->`

const AG_BEFORE = `<db:config name="Order_DB">
  <db:mssql-connection host="\${mssql.host}" port="1433"
      databaseName="ORDERS" user="\${mssql.user}"
      password="\${secure::mssql.password}">
    <db:pooling-profile maxPoolSize="10" minPoolSize="2"/>
  </db:mssql-connection>
</db:config>

<!-- config.yaml -->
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
      'Brightmart runs stock-db-sync on SQL Server. order-allocateFlow allocates new orders and goods-receiptFlow books deliveries. Both write to ORDER_HEADER and STOCK_LEVEL, and both run at 02:00. In the last run 14 orders and 6 receipts failed with a deadlock.',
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
      { title: 'The loop in stock-db-sync.xml', text: ALLOC_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'At 02:00 some orders fail with a deadlock error and stay NEW. The goods receipts that run at the same time fail too.',
        why: 'Two flows update the same two tables, but in the opposite order. Each one holds a row that the other one needs next, so they wait for each other and SQL Server cancels one of them.',
        goal: 'Find which flow takes its locks in a different order, then change the file so both flows touch the tables in the same order.',
      },
      terms: [
        ['Deadlock', 'Two transactions each hold something the other one needs, so neither can go on. SQL Server cancels one of them.'],
        ['Deadlock victim', 'The transaction that SQL Server cancels to break the deadlock. Its changes are rolled back.'],
        ['Lock', 'A mark on a row that stops other transactions from changing it until the first one ends.'],
        ['Msg 1205', 'The number of the SQL Server error that says a transaction was chosen as the deadlock victim.'],
        ['Until Successful', 'A Mule scope that runs its content again when it fails, up to a number of tries.'],
      ],
      tools: [
        { id: 'graph', title: 'SQL Server: the deadlock graph from system_health', relevant: true, text: 'victim: spid 87 (order-allocateFlow)\nspid 87 holds a lock on ORDER_HEADER (order NW-30412), waits for STOCK_LEVEL (store 118, SKU-4471)\nspid 93 holds a lock on STOCK_LEVEL (store 118, SKU-4471), waits for ORDER_HEADER (order NW-30412)', says: 'Each session holds the row that the other one waits for. This is a cycle, so it is a deadlock and not a slow query.' },
        { id: 'order', title: 'The two flows side by side', relevant: true, text: 'order-allocateFlow   first ORDER_HEADER, then STOCK_LEVEL\ngoods-receiptFlow    first STOCK_LEVEL, then ORDER_HEADER', says: 'The two flows take the same two locks in opposite order. That is what lets the cycle form.' },
        { id: 'xml', title: 'The flow file stock-db-sync.xml', relevant: true, text: 'foreach > try (ALWAYS_BEGIN, LOCAL)\n  comment: 1. the order first\n  db:update ORDER_HEADER set status ALLOCATED\n  comment: 2. then the stock\n  db:update STOCK_LEVEL take qty off', says: 'The allocation flow updates ORDER_HEADER first. The receipts flow does the opposite, so this is the file to change.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'stock-db-sync: 1 vCore, heap 41%, CPU 9%\nRestarts in the last 24 hours: 0', says: 'The worker has enough memory and CPU. The app is healthy.' },
        { id: 'sqlres', title: 'SQL Server: resource use at 02:00', relevant: false, text: 'CPU 14%\nDisk latency 3 ms\nMemory: no pressure', says: 'The server is not overloaded. Nothing is slow because of hardware.' },
        { id: 'pool', title: 'Connection pool of Stock_DB', relevant: false, text: 'Connections busy: 4 of 10\nWaiting for a connection: 0', says: 'The pool has free connections, so this is not a pool problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/stock-db-sync.xml. Change this: the For Each and the Try scope of order-allocateFlow.',
          'Make order-allocateFlow update STOCK_LEVEL first, like the receipts, and ORDER_HEADER second. Swap the two statements and their parameters. Wrap the work in an Until Successful with 3 tries and a try.',
          '1. After the line <foreach collection="#[payload]"> add <until-successful maxRetries="3" millisBetweenRetries="500"> <try> 2. In <db:sql>, replace UPDATE ORDER_HEADER SET status = \'ALLOCATED\' WHERE order_id = :orderId with UPDATE STOCK_LEVEL SET qty_available = qty_available -:qty WHERE store_id = :storeId AND sku = :sku 3. In <db:input-parameters>, replace { orderId: payload.order_id } with { qty: payload.qty, storeId: payload.store_id, sku: payload.sku } 4. Replace UPDATE STOCK_LEVEL SET qty_available = qty_available -:qty WHERE store_id = :storeId AND sku = :sku with UPDATE ORDER_HEADER SET status = \'ALLOCATED\' WHERE order_id = :orderId 5. In <db:input-parameters>, replace { qty: payload.qty, storeId: payload.store_id, sku: payload.sku } with { orderId: payload.order_id } 6. After the line </try> add <error-handler> <!-- anything but Msg 1205: no retry, keep it for the report --> <on-error-continue type="DB:QUERY_EXECUTION" when="#[not (error.description contains \'deadlock victim\')]"> <set-variable variableName="dbError" value="#[error.description]"/> </on-error-continue> </error-handler> </try> </until-successful> <choice> <when expression="#[vars.dbError != null]"> <raise-error type="APP:ALLOCATION_FAILED" description="#[vars.dbError]"/> </when> </choice>',
        ],
        template: `<foreach collection="#[payload]">
  [[open|]]
  <try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL">
    [[c1|<!-- 1. the order first -->]]
    <db:update config-ref="Stock_DB">
      <db:sql>[[sql1|UPDATE ORDER_HEADER SET status = 'ALLOCATED' WHERE order_id = :orderId]]</db:sql>
      <db:input-parameters>#[[[par1|{ orderId: payload.order_id }]]]</db:input-parameters>
    [[gap|</db:update> <!-- 2. then the stock -->]]
    <db:update config-ref="Stock_DB">
      <db:sql>[[sql2|UPDATE STOCK_LEVEL SET qty_available = qty_available - :qty WHERE store_id = :storeId AND sku = :sku]]</db:sql>
      <db:input-parameters>#[[[par2|{ qty: payload.qty, storeId: payload.store_id, sku: payload.sku }]]]</db:input-parameters>
    </db:update>
  </try>
  [[close|]]
</foreach>`,
        pass: { open: '<until-successful maxRetries="3" millisBetweenRetries="500"> <try>', c1: '<!-- same order as goods-receiptFlow: STOCK_LEVEL, then ORDER_HEADER -->', sql1: 'UPDATE STOCK_LEVEL SET qty_available = qty_available - :qty WHERE store_id = :storeId AND sku = :sku', par1: '{ qty: payload.qty, storeId: payload.store_id, sku: payload.sku }', gap: '</db:update>', sql2: 'UPDATE ORDER_HEADER SET status = \'ALLOCATED\' WHERE order_id = :orderId', par2: '{ orderId: payload.order_id }', close: '<error-handler> <!-- anything but Msg 1205: no retry, keep it for the report --> <on-error-continue type="DB:QUERY_EXECUTION" when="#[not (error.description contains \'deadlock victim\')]"> <set-variable variableName="dbError" value="#[error.description]"/> </on-error-continue> </error-handler> </try> </until-successful> <choice> <when expression="#[vars.dbError != null]"> <raise-error type="APP:ALLOCATION_FAILED" description="#[vars.dbError]"/> </when> </choice>' },
        fields: {
          open: { accept: (v) => /<until-successful\b/i.test(v) && /maxRetries\s*=\s*["']?[1-5]["']?/i.test(v) && /<try\b/i.test(v), note: 'Nothing runs the work again after a deadlock. Add an until-successful with a few tries and a try inside it.' },
          c1: { accept: (v) => /^<!--[\s\S]*-->$/.test(v) && !/order first/i.test(v), note: 'The comment still says the order goes first, and that will not be true any more.' },
          sql1: { accept: (v) => /^UPDATE\s+STOCK_LEVEL\s+SET\s+qty_available\s*=\s*qty_available\s*-\s*:qty\s+WHERE\s+store_id\s*=\s*:storeId\s+AND\s+sku\s*=\s*:sku\s*;?$/i.test(v), note: 'The first statement still updates ORDER_HEADER. It must update STOCK_LEVEL first, like the receipts do.' },
          par1: { accept: (v) => /^\{\s*qty\s*:\s*payload\.qty\s*,\s*storeId\s*:\s*payload\.store_id\s*,\s*sku\s*:\s*payload\.sku\s*\}$/.test(v), note: 'The parameters of the first statement must match the STOCK_LEVEL update: qty, storeId and sku.' },
          gap: { accept: (v) => /^<\/db:update>$/.test(v), note: 'The old comment that says the stock comes second must go. Keep only the closing tag of the first update.' },
          sql2: { accept: (v) => /^UPDATE\s+ORDER_HEADER\s+SET\s+status\s*=\s*'ALLOCATED'\s+WHERE\s+order_id\s*=\s*:orderId\s*;?$/i.test(v), note: 'The second statement must update ORDER_HEADER, after the stock.' },
          par2: { accept: (v) => /^\{\s*orderId\s*:\s*payload\.order_id\s*\}$/.test(v), note: 'The parameters of the second statement must match the ORDER_HEADER update: orderId.' },
          close: { accept: (v) => /<error-handler>/i.test(v) && /<on-error-continue\b/i.test(v) && /deadlock/i.test(v) && /<\/try>/i.test(v) && /<\/until-successful>/i.test(v) && /<choice>/i.test(v), note: 'The end part is incomplete. It needs the error handler that skips every error except a deadlock, the closing tags of the try and the until-successful, and the choice that raises the saved error.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'order-allocateFlow: order NW-30412 Msg 1205 deadlock victim, goods-receiptFlow holds STOCK_LEVEL'],
          ['ERROR', 'goods-receiptFlow: DB:QUERY_EXECUTION Msg 1205 deadlock victim, the two flows still cross'],
        ],
      },
    },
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
      file: 'src/main/mule/stock-db-sync.xml',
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
          after: `<!-- stock-db-sync.xml -->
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
    second: {
      title: 'One order that keeps failing stops the whole allocation run',
      symptom: 'The deadlocks are gone, but on busy nights the same order stays NEW and the 30 to 40 orders behind it are not allocated until the next run.',
      error: 'MULE:RETRY_EXHAUSTED: Retry strategy exhausted for the allocation of order NW-30412',
      log: [
        ['WARN', 'order-allocateFlow: order NW-{n} Msg 1205 with repricing-job, try 3 of 3'],
        ['ERROR', 'order-allocateFlow: MULE:RETRY_EXHAUSTED order NW-{n}, For Each stopped'],
        ['INFO', 'order-allocateFlow: run ended with 1 order allocated and 36 orders not tried'],
      ],
      causes: [
        { label: 'goods-receiptFlow still locks the two tables in the opposite order, so the old deadlock is back.', ok: false },
        { label: 'The retry count of 3 is too small for a hot SKU, and every order needs more tries.', ok: false },
        { label: 'When one order uses up its tries, MULE:RETRY_EXHAUSTED leaves the For Each, so the orders behind it are never tried in that run.', ok: true },
        { label: 'Two scheduler runs overlap and fight for the same orders.', ok: false },
      ],
      fixWhere: 'src/main/mule/order-allocate-retry.xml: around the until-successful inside the For Each of order-allocateFlow',
      fix: [
        { label: 'Raise maxRetries of the until-successful from 3 to 30', ok: false, note: 'The first order now blocks the run for up to 15 seconds in place of 1.5, and the orders behind it wait longer. When the tries are used up the loop still stops.' },
        { label: 'Catch MULE:RETRY_EXHAUSTED with On Error Continue around the until-successful, leave that order NEW, log it and go on with the next order', ok: true, note: 'The failed order is left for the next run and the loop goes on, so one hot order no longer holds back the other 36. The log line tells support which order was skipped.', log: [['INFO', 'order-allocateFlow: order NW-30412 left NEW after 3 tries, run went on']] },
        { label: 'Move the On Error Continue for MULE:RETRY_EXHAUSTED to the flow error handler', ok: false, note: 'The flow handler runs after the For Each has already stopped, so the remaining orders are still not tried and the run ends as a success.' },
        { label: 'Remove the until-successful and let the next run pick up failed orders', ok: false, note: 'The same order is read first in every run, so it fails first and the loop stops there. A rare deadlock with another app is no longer retried for the other orders either.' },
      ],
      deployed: [['INFO', 'order-allocateFlow: order NW-{n} left NEW after 3 tries, run went on with the next order']],
      lesson: 'The retry from the first fix is what turned one failing order into a stopped loop: when its tries run out, the error leaves the For Each. After you add a retry, ask what happens to the items behind the one that still fails.',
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
      where: ['src/main/mule/stock-db-sync.xml: the try scope inside the For Each', 'src/main/mule/goods-receipt.xml: check it uses the same table order', 'SQL Server: system_health session, xml_deadlock_report events'],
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
      'Bayline Carriers sends a status event per shipment, and shipment-status-api updates ORDER_LINE by shipment_ref, a column added last month. With the peak season volume the updates are slow, the status queue holds 1,800 events and the order API times out.',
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
    guide: {
      plain: {
        happened: 'A status update that used to take 5 ms now takes 25 seconds. The status queue grows and the order API times out.',
        why: 'The update looks for rows by a column that has no index. To find 3 rows, SQL Server reads all 18 million rows of the table.',
        goal: 'Find the column the update searches by, then add an index on that column in the migration file.',
      },
      terms: [
        ['Index', 'A sorted list of the values of a column. It lets the database jump to a row without reading the whole table.'],
        ['Table scan', 'Reading every row of a table to find a few of them. It is fast on a small table and very slow on a large one.'],
        ['Execution plan', 'The steps SQL Server chose to run a statement. It shows if an index was used.'],
        ['Migration', 'A script file that changes the database structure in a controlled and repeatable way.'],
        ['Online build', 'Creating an index while the table stays open for reads and writes, so the app does not stop.'],
      ],
      tools: [
        { id: 'plan', title: 'SQL Server: the actual plan of the UPDATE', relevant: true, text: 'Clustered Index Scan on ORDER_LINE\nWHERE shipment_ref = @P1\nActual rows read: 18,204,113   Actual rows: 3\nMissing index (impact 99.8): ORDER_LINE (shipment_ref)', says: 'The update reads 18 million rows to change 3. SQL Server itself says an index on shipment_ref is missing.' },
        { id: 'qs', title: 'SQL Server: Query Store history of the UPDATE', relevant: true, text: 'week   executions   avg duration\nwk 41  38,120       6 ms     (table had 2 million rows)\nwk 44  51,904       9,880 ms\nwk 45  88,410       24,900 ms', says: 'The update got slower as the table grew. It is a scan that gets worse with every new row.' },
        { id: 'mig', title: 'The migration file: indexes on ORDER_LINE', relevant: true, text: 'PK_ORDER_LINE (order_id, line_no)   clustered, unique\nIX_ORDER_LINE_sku (sku)\nNo index on shipment_ref', says: 'The column in the WHERE of the update has no index. This is the file to change.' },
        { id: 'worker', title: 'Runtime Manager: shipment-status-api', relevant: false, text: 'Workers: 2 running, 0 restarts\nCPU 12%, heap 38%', says: 'The app has plenty of room. It only waits for the database.' },
        { id: 'mq', title: 'Anypoint MQ: the shipment-status queue', relevant: false, text: 'Messages waiting: 1,800\nIn flight: 4\nDead letter queue: 0', says: 'The events are valid and none is rejected. The queue only grows because each update is slow.' },
        { id: 'net', title: 'Network between the app and SQL Server', relevant: false, text: 'Round trip: 1 ms\nPacket loss: 0%', says: 'The network is fine, so the 25 seconds are spent inside SQL Server.' },
      ],
      edit: {
        hints: [
          'Open src/main/resources/db/sqlserver-slow-query-missing-index.sql. Change this: a new migration script for the STOCK database.',
          'The update filters by shipment_ref. The table has an index on the key and one on sku, but none on this column. Add an index on shipment_ref.',
          '1. Replace -- db/migrations: indexes on dbo.ORDER_LINE today (18.2 million rows) with -- db/migrations: indexes on dbo.ORDER_LINE (18.2 million rows) 2. Replace -- the statement shipment-status-api runs for every status event -- UPDATE dbo.ORDER_LINE SET line_status = @P0, status_at = SYSUTCDATETIME() -- WHERE shipment_ref = @P1 with -- V42: the status update finds its rows by shipment_ref 3. After the line -- V42: the status update finds its rows by shipment_ref add CREATE NONCLUSTERED INDEX IX_ORDER_LINE_shipment_ref 4. After the line CREATE NONCLUSTERED INDEX IX_ORDER_LINE_shipment_ref add ON dbo.ORDER_LINE (shipment_ref) 5. After the line ON dbo.ORDER_LINE (shipment_ref) add WITH (ONLINE = ON, SORT_IN_TEMPDB = ON);',
        ],
        template: `[[head|-- db/migrations: indexes on dbo.ORDER_LINE today (18.2 million rows)]]
CREATE UNIQUE CLUSTERED INDEX PK_ORDER_LINE
    ON dbo.ORDER_LINE (order_id, line_no);
CREATE NONCLUSTERED INDEX IX_ORDER_LINE_sku
    ON dbo.ORDER_LINE (sku);

[[note|-- the statement shipment-status-api runs for every status event -- UPDATE dbo.ORDER_LINE SET line_status = @P0, status_at = SYSUTCDATETIME() -- WHERE shipment_ref = @P1]]
[[ddl|]]
    [[col|]]
    [[opt|]]`,
        pass: { head: '-- db/migrations: indexes on dbo.ORDER_LINE (18.2 million rows)', note: '-- V42: the status update finds its rows by shipment_ref', ddl: 'CREATE NONCLUSTERED INDEX IX_ORDER_LINE_shipment_ref', col: 'ON dbo.ORDER_LINE (shipment_ref)', opt: 'WITH (ONLINE = ON, SORT_IN_TEMPDB = ON);' },
        fields: {
          head: { accept: (v) => /^--/.test(v) && !/\btoday\b/i.test(v), note: 'The header still says "today", but this file now describes the indexes after the change.' },
          note: { accept: (v) => /^--\s*\S/.test(v) && !/runs for every status event/i.test(v), note: 'Replace the old note with a short comment for the new migration step.' },
          ddl: { accept: (v) => /^CREATE\s+(NONCLUSTERED\s+)?INDEX\s+\w+$/i.test(v), note: 'There is no CREATE INDEX statement yet. Name the new index.' },
          col: { accept: (v) => /^ON\s+dbo\.ORDER_LINE\s*\(\s*shipment_ref\s*\)$/i.test(v), note: 'The index must be on dbo.ORDER_LINE and on the column the update searches by: shipment_ref.' },
          opt: { accept: (v) => /^WITH\s*\([^)]*ONLINE\s*=\s*ON[^)]*\)\s*;?$/i.test(v), note: 'Build the index online, with ONLINE = ON, so the table stays usable while it is created.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'shipment-statusFlow: UPDATE ORDER_LINE took 24,950 ms, 3 rows, Clustered Index Scan'],
          ['ERROR', 'order-apiFlow: DB:QUERY_EXECUTION The query has timed out, GET /orders/NW-30412'],
        ],
      },
    },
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
      file: 'src/main/resources/db/sqlserver-slow-query-missing-index.sql',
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
    second: {
      title: 'The status time shows when the event was processed, not when it happened',
      symptom: 'The queue drained in 2 minutes. Now Bayline Carriers reports show 1,800 shipments delivered in the same two minutes, and the delivery time SLA report is wrong.',
      error: 'No error: ORDER_LINE.status_at is the time of the update, not the time of the carrier event',
      log: [
        ['INFO', 'shipment-statusFlow: shipment BC-{n} DELIVERED, status_at 2026-11-02 22:04:11'],
        ['WARN', 'Reports: 1,800 deliveries between 22:03 and 22:05, carrier events dated 09:10 to 21:58'],
        ['DEBUG', 'shipment-statusFlow: event carries eventTime 2026-11-02T14:32:07Z, not used in the UPDATE'],
      ],
      causes: [
        { label: 'The UPDATE sets status_at with SYSUTCDATETIME(), so it stores the processing time and not the event time that the carrier sent.', ok: true },
        { label: 'The new index on shipment_ref returns the wrong rows for a shipment.', ok: false },
        { label: 'The carrier sent wrong times in the events, which the flow only copies.', ok: false },
        { label: 'Four consumers apply the events in the wrong order and overwrite newer status values.', ok: false },
      ],
      fixWhere: 'src/main/mule/shipment-status-update.xml: the UPDATE of the Database Update and the Transform Message that maps the event',
      fix: [
        { label: 'Run an UPDATE after the drain that sets status_at back from the event log of the carrier', ok: false, note: 'It repairs the rows of today only. The next time the queue backs up, every event is stamped with the time of processing again.' },
        { label: 'Add a status_history table and insert one row per update', ok: false, note: 'A new table does not change status_at, and the history would hold the processing time too.' },
        { label: 'Set maxConcurrency to 1 so the events are applied in the order they came', ok: false, note: 'It slows the drain and does not change which time is written. The processing time is still stored.' },
        { label: 'Pass eventTime from the carrier event as a parameter and write status_at = :eventTime in the UPDATE', ok: true, note: 'The stored time is the time of the event, so it is the same whether the event is processed in 5 ms or after a day in the queue. The processing time can go in a separate column for support.', log: [['INFO', 'shipment-statusFlow: shipment BC-{n} DELIVERED, status_at 2026-11-02 14:32:07']] },
      ],
      deployed: [['INFO', 'shipment-statusFlow: shipment BC-{n}, status_at taken from eventTime']],
      lesson: 'It only showed after the first fix because the queue was never drained quickly before, so the processing time looked like the event time. When a flow can run late, check that every business time comes from the message and not from the clock of the update.',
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
      'The Brightmart BI tool refreshes a stock dashboard every hour by calling GET /reports/stock-levels on report-export-api. The table has grown from 200,000 to 6.1 million rows. The call now runs for minutes, the BI tool retries, and the worker runs out of heap.',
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
      { title: 'BI tool refresh log', text: '01:00:00 GET /reports/stock-levels\n01:02:00 timeout after 120 s, retry 1\n01:04:00 timeout after 120 s, retry 2\n01:06:00 timeout after 120 s, refresh failed' },
      { title: 'The flow in report-export-api.xml', text: REPORT_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'One call to the report API reads the whole stock table into memory. The caller times out and tries again, and the app runs out of memory.',
        why: 'The table now has 6 million rows, but the call returns all of them at once. Each retry starts the same big query again, so three copies run together.',
        goal: 'Find where the flow reads every row, then change the file so each call returns one page of rows and tells the caller where the next page is.',
      },
      terms: [
        ['Paging', 'Returning a big result in small pieces, one page per call, instead of everything at once.'],
        ['OFFSET and FETCH', 'The SQL Server words that skip a number of rows and then take the next number of rows.'],
        ['ORDER BY', 'Puts the rows in a fixed order. Paging needs it, or a page can repeat or miss rows.'],
        ['Fetch size', 'How many rows the driver brings from the database in one trip while it reads a result.'],
        ['ASYNC_NETWORK_IO', 'A SQL Server wait that means the rows are ready and the database waits for the client to take them.'],
      ],
      tools: [
        { id: 'req', title: 'SQL Server: the running requests while the report runs', relevant: true, text: 'session  command  wait_type         elapsed_ms  row_count\n91       SELECT   ASYNC_NETWORK_IO   402118     4,210,377\n94       SELECT   ASYNC_NETWORK_IO   281204     2,904,551\n97       SELECT   ASYNC_NETWORK_IO   162330     1,640,019', says: 'Three copies of the same select run at once, and the database waits for the app to take the rows. The app is the slow side.' },
        { id: 'count', title: 'SQL Server: how big is the table', relevant: true, text: 'SELECT COUNT(*) FROM STOCK_LEVEL\n6,104,882', says: 'The table has 6 million rows. The call was built when it had 200,000.' },
        { id: 'bi', title: 'The refresh log of the BI tool', relevant: true, text: '01:00:00 GET /reports/stock-levels\n01:02:00 timeout after 120 s, retry 1\n01:04:00 timeout after 120 s, retry 2\n01:06:00 timeout after 120 s, refresh failed', says: 'The caller gives up after 2 minutes and sends the call again. Each retry adds one more big query.' },
        { id: 'xml', title: 'The flow file report-export-api.xml', relevant: true, text: 'http:listener  /reports/stock-levels\ndb:select      SELECT ... FROM STOCK_LEVEL   (no ORDER BY, no limit)\ntransform      { count: sizeOf(payload), rows: payload }', says: 'The select has no limit and no paging, and the transform keeps all rows in one object.' },
        { id: 'cpu', title: 'SQL Server: CPU and disk', relevant: false, text: 'CPU 22%\nDisk latency 4 ms\nMemory: no pressure', says: 'The database is not under hardware pressure. It only waits for the client.' },
        { id: 'apim', title: 'API Manager: policies on report-export-api', relevant: false, text: 'Client ID enforcement: on\nRate limit: 100 calls a minute, not reached', says: 'No policy rejects the calls. The caller times out for another reason.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/report-export-api.xml. Change this: the Database Select and the transform of get-stock-reportFlow.',
          'Read a page number and a size from the query string (cap the size), order the rows by their key, and use OFFSET and FETCH NEXT. Return a link to the next page.',
          '1. After the line <http:listener config-ref="Api_Listener" path="/reports/stock-levels"/> add <set-variable variableName="size" value="#[min([(attributes.queryParams.size default \'1000\') as Number, 5000])]"/> 2. After the line <set-variable variableName="size" value="#[min([(attributes.queryParams.size default \'1000\') as Number, 5000])]"/> add <set-variable variableName="page" value="#[(attributes.queryParams.page default \'0\') as Number]"/> 3. In <db:select>, replace config-ref="Stock_DB" with config-ref="Stock_DB" fetchSize="1000" queryTimeout="60" queryTimeoutUnit="SECONDS" 4. In <db:sql>, replace FROM STOCK_LEVEL with FROM STOCK_LEVEL ORDER BY store_id, sku OFFSET :skip ROWS FETCH NEXT :size ROWS ONLY 5. After the line FROM STOCK_LEVEL ORDER BY store_id, sku OFFSET :skip ROWS FETCH NEXT :size ROWS ONLY</db:sql> add <db:input-parameters>#[{ skip: vars.page * vars.size, size: vars.size }]</db:input-parameters> 6. In <ee:set-payload>, replace { count: sizeOf(payload), rows: payload } with { page: vars.page, rows: payload, next: if (sizeOf(payload) == vars.size) "/reports/stock-levels?page=$(vars.page + 1)&size=$(vars.size)" else null }',
        ],
        template: `<flow name="get-stock-reportFlow">
  <http:listener config-ref="Api_Listener" path="/reports/stock-levels"/>
  [[size|]]
  [[page|]]
  <db:select [[opts|config-ref="Stock_DB"]]>
    <db:sql>SELECT store_id, sku, qty_on_hand, qty_available, updated_at
[[from|FROM STOCK_LEVEL]]</db:sql>
    [[params|]]
  </db:select>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
[[body|{ count: sizeOf(payload), rows: payload }]]]]></ee:set-payload>
    </ee:message>
  </ee:transform>
</flow>`,
        pass: { size: '<set-variable variableName="size" value="#[min([(attributes.queryParams.size default \'1000\') as Number, 5000])]"/>', page: '<set-variable variableName="page" value="#[(attributes.queryParams.page default \'0\') as Number]"/>', opts: 'config-ref="Stock_DB" fetchSize="1000" queryTimeout="60" queryTimeoutUnit="SECONDS"', from: 'FROM STOCK_LEVEL ORDER BY store_id, sku OFFSET :skip ROWS FETCH NEXT :size ROWS ONLY', params: '<db:input-parameters>#[{ skip: vars.page * vars.size, size: vars.size }]</db:input-parameters>', body: '{ page: vars.page, rows: payload, next: if (sizeOf(payload) == vars.size) "/reports/stock-levels?page=$(vars.page + 1)&size=$(vars.size)" else null }' },
        fields: {
          size: { accept: (v) => /variableName\s*=\s*["']size["']/.test(v) && /queryParams\.size/.test(v) && /min\s*\(/.test(v) && (v.match(/\b\d{3,}\b/g) || []).every((n) => Number(n) <= 5000), note: 'The size variable is missing, or it has no upper limit. A caller could still ask for a million rows.' },
          page: { accept: (v) => /variableName\s*=\s*["']page["']/.test(v) && /queryParams\.page/.test(v), note: 'The page variable is missing. The flow needs to know which page the caller asks for.' },
          opts: { accept: (v) => /config-ref\s*=\s*["']Stock_DB["']/.test(v) && /fetchSize\s*=\s*["']\d{3,4}["']/.test(v) && /queryTimeout\s*=\s*["']\d+["']/.test(v), note: 'The select needs a fetchSize, so rows come in batches, and a queryTimeout, so one call cannot run for ever.' },
          from: { accept: (v) => /^FROM\s+STOCK_LEVEL\s+ORDER\s+BY\s+store_id\s*,\s*sku\s+OFFSET\s+:\w+\s+ROWS\s+FETCH\s+NEXT\s+:\w+\s+ROWS\s+ONLY$/i.test(v), note: 'The SQL still reads every row. It needs ORDER BY on the key and OFFSET with FETCH NEXT, so it returns one page.' },
          params: { accept: (v) => /<db:input-parameters>/.test(v) && /skip\s*:\s*vars\.page\s*\*\s*vars\.size/.test(v) && /size\s*:\s*vars\.size/.test(v), note: 'The select has no parameters for the page. skip is page times size, and size is the page size.' },
          body: { accept: (v) => /\bpage\s*:\s*vars\.page/.test(v) && /rows\s*:\s*payload/.test(v) && /\bnext\s*:/.test(v) && /vars\.size/.test(v), note: 'The answer must tell the caller which page it is and where the next page is, and no next link on the last page.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'get-stock-reportFlow: GET /reports/stock-levels still reads all 6,104,882 rows'],
          ['ERROR', 'java.lang.OutOfMemoryError: GC overhead limit exceeded'],
        ],
      },
    },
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
      file: 'src/main/mule/report-export-api.xml',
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
    second: {
      title: 'Pages get slower and slower the deeper the BI tool reads',
      symptom: 'Page 0 answers in 140 ms, but the full refresh now takes 40 minutes. Each page is slower than the one before, and the last pages time out.',
      error: 'No error at first: page 1000 takes 11 seconds. Then DB:QUERY_EXECUTION: The query has timed out',
      log: [
        ['INFO', 'get-stock-reportFlow: page 0, 5000 rows in 140 ms'],
        ['WARN', 'get-stock-reportFlow: page 600, 5000 rows in 5,900 ms, 3,000,000 rows skipped by OFFSET'],
        ['ERROR', 'get-stock-reportFlow: page 1150 DB:QUERY_EXECUTION The query has timed out after 60 s'],
      ],
      causes: [
        { label: 'fetchSize of 1000 is too small, so deep pages need too many round trips.', ok: false },
        { label: 'OFFSET makes SQL Server read and throw away all the rows before the page, so the cost of a page grows with its number.', ok: true },
        { label: 'The heap fills up again because the pages are kept in memory between calls.', ok: false },
        { label: 'The BI tool asks for several pages at once and overloads the pool.', ok: false },
      ],
      fixWhere: 'src/main/mule/stock-report-page.xml: the SQL of the Database Select and the next link in the transform',
      fix: [
        { label: 'Use keyset paging: the next link carries the last store_id and sku, and the query reads WHERE (store_id, sku) is greater than that key, TOP :size', ok: true, note: 'Each page starts at the key with an index seek, so page 1150 costs the same as page 0. No rows are skipped and read, and the BI tool still follows the next link.', log: [['INFO', 'get-stock-reportFlow: page 1150, 5000 rows in 150 ms']] },
        { label: 'Raise the page size maximum from 5,000 to 50,000', ok: false, note: 'There are fewer pages, but each OFFSET still skips millions of rows, the pages use ten times the memory, and the last pages still time out.' },
        { label: 'Cache every page in an Object Store for an hour', ok: false, note: 'The first refresh still reads all pages slowly, the stored pages fill the store and may be out of date for the dashboard.' },
        { label: 'Raise queryTimeout of the select from 60 to 300 seconds', ok: false, note: 'The slow pages finish, but the refresh still takes 40 minutes and each deep page holds a connection for minutes.' },
      ],
      deployed: [['INFO', 'get-stock-reportFlow: page 1150, 5000 rows from key 118/SKU-4471 in 150 ms']],
      lesson: 'Paging fixed the memory problem and only showed its own cost on the last pages, because OFFSET reads everything it skips. For tables with millions of rows, page by key and not by number.',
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
      where: ['src/main/mule/report-export-api.xml: the db:select and the transform of get-stock-reportFlow', 'The API spec (RAML or OAS): page and size query parameters'],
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
      'price-lookup-api gives the Brightmart web shop the net prices of a customer. Tonight lookups for the biggest customer do not come back, the web shop retries, and after 3 minutes every price lookup hangs.',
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
      { title: 'The flow in price-lookup-api.xml', text: PRICE_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'One price query for a very large customer never ends. Every retry takes another connection until all price lookups hang.',
        why: 'The select has no time limit. SQL Server runs it for 14 minutes, the web shop gives up after 30 seconds and asks again, and each ask holds one of the 10 connections.',
        goal: 'Find the select that has no limit, then give it a timeout shorter than the web shop timeout and answer clearly when it fires.',
      },
      terms: [
        ['Query timeout', 'A time limit on one query. When it is reached the driver cancels the query and frees the connection.'],
        ['Connection pool', 'A fixed set of open database connections that the flows share. When all are busy, other calls wait.'],
        ['Query plan', 'The steps SQL Server chose for a query. A plan made for a small customer can be very bad for a big one.'],
        ['HTTP 503', 'The answer that means the service is busy now and the caller may try again later.'],
        ['On Error Continue', 'A Mule handler that catches an error and lets the flow end normally, with the answer you set.'],
      ],
      tools: [
        { id: 'req', title: 'SQL Server: the running requests of the pricing database', relevant: true, text: 'session  elapsed_ms  logical_reads  query_hash\n62       844120      91,402,113     0x7A11F0C2\n65       612398      66,180,950     0x7A11F0C2\n68       421877      45,002,746     0x7A11F0C2\n... 10 sessions, same query_hash, same customer PW-0001', says: 'The same query runs in all 10 sessions, for many minutes, and for one customer only.' },
        { id: 'plan', title: 'SQL Server: the cached plan of the query', relevant: true, text: 'Nested Loops\n  Index Seek CUSTOMER_PRICE (estimated rows 180, actual 2,104,330)\n  Clustered Index Seek PRICE_LIST, run 2,104,330 times\nCompiled for @P0 = C-48812 (180 price rows)', says: 'The plan was made for a customer with 180 rows. For Brightmart, with 2 million rows, it is far too slow.' },
        { id: 'xml', title: 'The flow file price-lookup-api.xml', relevant: true, text: 'http:listener  /customers/{customerId}/prices\ndb:select      Pricing_DB   (no queryTimeout)\nerror handler  none', says: 'Nothing limits the select, and no handler answers a timeout. This is the file to change.' },
        { id: 'shop', title: 'The web shop client settings', relevant: true, text: 'Request timeout: 30 s\nRetry: yes, on a timeout', says: 'The shop gives up after 30 seconds. The query timeout in the flow must be shorter than that.' },
        { id: 'worker', title: 'Runtime Manager: price-lookup-api', relevant: false, text: '1 vCore, heap 44%, CPU 8%\nRestarts: 0', says: 'The worker is healthy. It only waits for the connections.' },
        { id: 'sqlres', title: 'SQL Server: disk and memory', relevant: false, text: 'Disk latency 2 ms\nMemory: no pressure\ntempdb free: 80%', says: 'The server resources are fine. One bad plan is the problem, not the hardware.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/price-lookup-api.xml. Change this: the Database Select and the error handler of get-customer-pricesFlow.',
          'Add queryTimeout and queryTimeoutUnit to the select, with a value below 30 seconds. Catch the timeout error and answer with a 503.',
          '1. In <db:select>, replace config-ref="Pricing_DB" with config-ref="Pricing_DB" queryTimeout="${db.query.timeout}" queryTimeoutUnit="SECONDS" 2. After the line <ee:transform doc:name="Rows to JSON"/> add <error-handler> <on-error-continue type="DB:QUERY_EXECUTION" when="#[error.description contains \'timed out\']"> <set-variable variableName="httpStatus" value="503"/> <set-payload value=\'#[output application/json --- { error: "Prices are slow, retry in 60 s" }]\'/> </on-error-continue> </error-handler>',
        ],
        template: `<flow name="get-customer-pricesFlow">
  <http:listener config-ref="Api_Listener" path="/customers/{customerId}/prices"/>
  [[note|]]
  <db:select [[sel|config-ref="Pricing_DB"]]>
    <db:sql>SELECT p.sku, p.list_price, c.discount_pct, c.net_price
FROM PRICE_LIST p
JOIN CUSTOMER_PRICE c ON c.sku = p.sku
WHERE c.customer_id = :customerId AND c.valid_to >= CAST(GETDATE() AS date)</db:sql>
    <db:input-parameters>#[{ customerId: attributes.uriParams.customerId }]</db:input-parameters>
  </db:select>
  <ee:transform doc:name="Rows to JSON"/>
  [[handler|]]
</flow>`,
        pass: { note: '<!-- db.query.timeout: "20" (web shop gives up at 30 s) -->', sel: 'config-ref="Pricing_DB" queryTimeout="${db.query.timeout}" queryTimeoutUnit="SECONDS"', handler: '<error-handler> <on-error-continue type="DB:QUERY_EXECUTION" when="#[error.description contains \'timed out\']"> <set-variable variableName="httpStatus" value="503"/> <set-payload value=\'#[output application/json --- { error: "Prices are slow, retry in 60 s" }]\'/> </on-error-continue> </error-handler>' },
        fields: {
          note: { accept: (v) => /^<!--[\s\S]*db\.query\.timeout[\s\S]*-->$/.test(v), note: 'Write a comment that says where the timeout value comes from: the property db.query.timeout.' },
          sel: { accept: (v) => /config-ref\s*=\s*["']Pricing_DB["']/.test(v) && /queryTimeout\s*=\s*["'](\$\{[\w.]+\}|[1-9]|1\d|2\d)["']/.test(v) && /queryTimeoutUnit\s*=\s*["']SECONDS["']/.test(v), note: 'The select needs a queryTimeout below 30 seconds, with queryTimeoutUnit SECONDS. Without it, it runs until the database ends it.' },
          handler: { accept: (v) => /<error-handler>/.test(v) && /<on-error-continue\b/.test(v) && /DB:QUERY_EXECUTION/.test(v) && /timed out/.test(v) && /value\s*=\s*["']503["']/.test(v), note: 'The timeout error is still not handled. Catch DB:QUERY_EXECUTION with On Error Continue and answer with the status 503.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'Pricing_DB pool: 10 of 10 connections busy, 32 requests waiting'],
          ['ERROR', 'get-customer-pricesFlow: GET /customers/PW-0001/prices still running after 90 s, no timeout'],
        ],
      },
    },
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
      file: 'src/main/mule/price-lookup-api.xml',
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
          after: `<!-- price-lookup-api.xml -->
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
    second: {
      title: 'The web shop retries at once and every retry starts the slow query again',
      symptom: 'Calls now fail fast with 503, but the pool is still 10 of 10 busy for the big customer and other customers wait for a connection.',
      error: 'DB:QUERY_EXECUTION: The query has timed out after 20 s, 40 times a minute for customer PW-0001',
      log: [
        ['WARN', 'get-customer-pricesFlow: customer PW-0001 query timed out after 20 s, HTTP 503'],
        ['INFO', 'HTTP Listener: GET /customers/PW-0001/prices from web-shop, 0 s after the last 503, no Retry-After header sent'],
        ['WARN', 'Pricing_DB pool: 10 of 10 connections busy, all running the query of PW-0001'],
      ],
      causes: [
        { label: 'The queryTimeout of 20 seconds is still too long for the web shop, which gives up at 30.', ok: false },
        { label: 'The pool of 10 is too small for the number of customers online.', ok: false },
        { label: 'The bad plan was compiled again, so the query is slower than before.', ok: false },
        { label: 'The 503 does not stop the caller, so the web shop retries at once and each retry starts the same 20 second query on a new connection.', ok: true },
      ],
      fixWhere: 'src/main/mule/price-lookup-guard.xml: the error handler of get-customer-pricesFlow and an Object Store for the customers that timed out',
      fix: [
        { label: 'Lower queryTimeout from 20 to 5 seconds', ok: false, note: 'The query is cancelled sooner, but the retries come at once and each one still holds a connection for 5 seconds. Customers with a normal slow day now get 503 too.' },
        { label: 'Raise maxPoolSize from 10 to 30', ok: false, note: 'The big customer fills 30 connections instead of 10, and SQL Server runs 30 of the heavy queries at once.' },
        { label: 'Remember the customer in an Object Store for 60 seconds when the query times out, and answer 503 with a Retry-After header at once while the key exists', ok: true, note: 'The retries of the web shop no longer reach SQL Server, so one slow customer costs one connection for 20 seconds per minute. Other customers keep their connections.', log: [['INFO', 'get-customer-pricesFlow: PW-0001 blocked for 60 s, 503 with Retry-After 60 in 2 ms']] },
        { label: 'Wrap the select in until-successful with 3 retries', ok: false, note: 'The select does not fail, it times out, and every retry would run the same 20 second query again on a connection of the pool.' },
      ],
      deployed: [['INFO', 'get-customer-pricesFlow: PW-0001 answered 503 from the Object Store in 2 ms, pool 2 of 10 busy']],
      lesson: 'The timeout from the first fix turned a hang into an error, and the caller answered it with a retry storm. When you add a timeout, decide what the caller does next and give it a Retry-After and a way to stop repeating the same call.',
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
      where: ['src/main/mule/price-lookup-api.xml: queryTimeout on db:select and the error handler', 'src/main/resources/config.yaml: db.query.timeout', 'Query Store: the plans of query_hash 0x7A11F0C2'],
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
      'stock-db-sync takes stock movements from Anypoint MQ and updates STOCK_LEVEL. The Friday sale left 42,000 events in the queue, and the team raised mq.concurrency from 4 to 32 to drain it. Now events fail and the backlog grows.',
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
    guide: {
      plain: {
        happened: 'After the team raised the flow concurrency to 32, a quarter of the stock events fail with a connection checkout timeout and the backlog grows faster.',
        why: 'The flow runs 32 threads at once, but the pool only has 5 connections. The threads that wait more than 5 seconds for one fail, and their events come back on top of the backlog.',
        goal: 'Find the two numbers that do not fit, then change the file so the pool is larger than the number of threads and the wait is longer.',
      },
      terms: [
        ['Connection pool', 'A fixed set of open database connections that the flow threads share.'],
        ['maxPoolSize', 'The most connections the pool may open at the same time.'],
        ['maxWait', 'How long a thread waits for a free connection before it fails.'],
        ['Concurrency', 'How many events the flow works on at the same moment, each on its own thread.'],
        ['Nack', 'Telling the queue that an event failed, so the queue delivers it again later.'],
      ],
      tools: [
        { id: 'mon', title: 'Anypoint Monitoring: stock-db-sync', relevant: true, text: 'Flow threads busy: 32\nStock_DB pool active: 5 of 5\nMedian DB update time: 3 ms\nMedian wait for a connection: 4.8 s', says: 'Each update is fast, but a thread waits almost 5 seconds for a connection. The pool is the bottleneck.' },
        { id: 'xml', title: 'The config and flow file', relevant: true, text: 'db:pooling-profile  maxPoolSize 5, minPoolSize 1, maxWait 5 SECONDS\nflow stock-eventFlow  maxConcurrency = mq.concurrency\nconfig-prod.yaml  mq.concurrency: "32"  (raised on Friday)', says: 'There are 32 threads for 5 connections, and a wait limit of 5 seconds. These numbers do not fit together.' },
        { id: 'sess', title: 'SQL Server: sessions from the app', relevant: true, text: 'Sessions from mule-worker (JDBC): 5\nServer CPU: 12%', says: 'The server has only 5 sessions from the app and plenty of free capacity. It could serve many more.' },
        { id: 'mq', title: 'Anypoint MQ: the stock-movements queue', relevant: false, text: 'Messages waiting: 42,000 on Friday, now growing\nMessage format: valid, no rejects', says: 'The events are well formed. The queue grows because events fail and come back, not because of bad data.' },
        { id: 'login', title: 'SQL Server: the login of the app', relevant: false, text: 'Login mule_user: enabled, no lockout\nPassword last changed 40 days ago', says: 'Sign in works. This is not an access problem.' },
        { id: 'net', title: 'Network between the app and SQL Server', relevant: false, text: 'Round trip: 1 ms\nPacket loss: 0%', says: 'The network is healthy.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/stock-db-sync.xml. Change this: the Stock_DB pooling profile, the flow maxConcurrency, and config.yaml.',
          'The pool must be larger than the flow concurrency, and the wait must give room for a busy moment. Lower the concurrency and raise the pool.',
          '1. In <db:pooling-profile>, replace maxPoolSize="5" minPoolSize="1" with maxPoolSize="${db.pool.max}" minPoolSize="2" 2. In <db:pooling-profile>, replace maxWait="5" maxWaitUnit="SECONDS" with maxWait="30" maxWaitUnit="SECONDS"',
        ],
        template: `<db:config name="Stock_DB">
  <db:mssql-connection host="\${mssql.host}" port="1433"
      databaseName="\${mssql.database}" user="\${mssql.user}"
      password="\${secure::mssql.password}">
    <db:pooling-profile [[pool|maxPoolSize="5" minPoolSize="1"]]
        [[wait|maxWait="5" maxWaitUnit="SECONDS"]]/>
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

[[cfg|<!-- config.yaml -->]]
[[pp|]]
[[conc|<!-- mq.concurrency: "32"   raised on Friday for the sale backlog -->]]`,
        pass: { pool: 'maxPoolSize="${db.pool.max}" minPoolSize="2"', wait: 'maxWait="30" maxWaitUnit="SECONDS"', cfg: '<!-- config.yaml: keep mq.concurrency below db.pool.max -->', pp: '<!-- db.pool.max: "20" -->', conc: '<!-- mq.concurrency: "16" -->' },
        fields: {
          pool: { accept: (v) => /maxPoolSize\s*=\s*["'](\$\{db\.pool\.max\}|1[7-9]|[23]\d|40)["']/.test(v) && /minPoolSize\s*=\s*["']\d+["']/.test(v), note: 'The pool is still too small for the threads. Use the property db.pool.max, or a number above the concurrency.' },
          wait: { accept: (v) => /maxWait\s*=\s*["'](1[5-9]|[2-9]\d)["']/.test(v) && /maxWaitUnit\s*=\s*["']SECONDS["']/.test(v), note: 'A wait of 5 seconds is too short for a busy moment. Give a thread at least 15 seconds, with the unit SECONDS.' },
          cfg: { accept: (v) => /^<!--[\s\S]*config(-prod)?\.yaml[\s\S]*concurrency[\s\S]*pool[\s\S]*-->$/i.test(v), note: 'Write the rule in the comment: the concurrency must stay below the pool size.' },
          pp: { accept: (v) => /^<!--\s*db\.pool\.max\s*:\s*["']?(1[7-9]|[23]\d|40)["']?\s*-->$/.test(v), note: 'The property db.pool.max is not set, or it is too small. The pool must be larger than the concurrency but the database can serve about 40 connections.' },
          conc: { accept: (v) => /^<!--\s*mq\.concurrency\s*:\s*["']?([1-9]|1[0-6])["']?\s*-->$/.test(v), note: 'The concurrency is still too high for the pool. Keep it at 16 or below, under the pool size.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'stock-eventFlow: DB:CONNECTIVITY An attempt by a client to checkout a Connection has timed out, event nacked'],
          ['WARN', 'Stock_DB pool: all connections busy, threads still waiting for a connection'],
        ],
      },
    },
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
      file: 'src/main/mule/stock-db-sync.xml',
      where: 'Anypoint Studio: the Stock_DB pooling profile, the flow maxConcurrency, and config.yaml',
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

<!-- config.yaml: keep mq.concurrency below db.pool.max -->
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
    second: {
      title: 'Three replicas open more connections than the database login allows',
      symptom: 'With the bigger pool the backlog drains. At peak the app scales to 3 replicas and new connections are refused by the logon trigger of the server.',
      error: 'DB:CONNECTIVITY: Logon failed for login svc_stock due to trigger execution (Msg 17892)',
      log: [
        ['INFO', 'Runtime Manager: stock-db-sync scaled to 3 replicas, Stock_DB pool max 20 on each'],
        ['ERROR', 'Stock_DB: DB:CONNECTIVITY Logon failed for login svc_stock due to trigger execution'],
        ['WARN', 'SQL Server: login svc_stock has 40 sessions, the limit in the logon trigger is 40'],
      ],
      causes: [
        { label: 'maxWait of 30 seconds is too short for the peak.', ok: false },
        { label: 'Each replica keeps up to 20 connections and 3 replicas ask for 60, above the 40 sessions the DBA allows for the login.', ok: true },
        { label: 'The password of svc_stock expired during the sale.', ok: false },
        { label: 'mq.concurrency of 16 is still higher than the pool of 20 on some replicas.', ok: false },
      ],
      fixWhere: 'src/main/resources/config.yaml: db.pool.max and mq.concurrency, sized from the replica count',
      fix: [
        { label: 'Ask the DBA to remove the session limit for svc_stock', ok: false, note: 'The limit protects the other apps that share the server. Without it the sale can take every session, and the other apps get refused.' },
        { label: 'Set minPoolSize to 0 so idle replicas hold no connections', ok: false, note: 'The busy replicas still open 20 each at the peak, so three of them still ask for 60.' },
        { label: 'Raise maxWait to 120 seconds so threads wait for the logon', ok: false, note: 'A refused logon is an error, not a wait, so the threads fail at once with Msg 17892.' },
        { label: 'Set db.pool.max to 12 and mq.concurrency to 10, so 3 replicas hold at most 36 connections', ok: true, note: 'Each replica has enough connections for its threads and the total stays under the limit of 40. If the app scales to 4 replicas, the numbers must be set again, so keep them in the same file.', log: [['INFO', 'Stock_DB: 3 replicas, 34 of 40 sessions in use, 0 logon failures']] },
      ],
      deployed: [['INFO', 'Stock_DB pool: 3 replicas, 12 connections each, 34 sessions of the 40 allowed']],
      lesson: 'The first fix sized the pool for one replica. The limit that matters is replicas times the pool, so check the total against what the database allows, and again whenever the replica count changes.',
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
      where: ['src/main/mule/stock-db-sync.xml: db:pooling-profile of Stock_DB', 'src/main/mule/stock-db-sync.xml: maxConcurrency of stock-eventFlow', 'src/main/resources/config.yaml: db.pool.max and mq.concurrency'],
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
      'Brightmart runs the ORDERS database in an Always On availability group on two nodes, sqlnode-a and sqlnode-b. At 01:55 the DBA failed over to sqlnode-b to patch sqlnode-a. Since then every write of order-db-sync fails.',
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
      { title: 'SQL Server error log on sqlnode-b', text: '01:55:11 The state of the local availability replica in availability group \'ORDERS_AG\' has changed from \'RESOLVING_NORMAL\' to \'PRIMARY_PENDING\' (manual failover)\n01:55:14 The state of the local availability replica in availability group \'ORDERS_AG\' has changed from \'PRIMARY_PENDING\' to \'PRIMARY_NORMAL\'' },
      { title: 'The connection in order-db-sync.xml', text: AG_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'The database failed over to another server during patching. The app still talks to the old server and every write fails.',
        why: 'The app connects to a single server by its own name. After the failover that server is the standby, and it does not accept queries. The pooled connections broke at the failover as well.',
        goal: 'Find which name the app uses, then change the file so it connects through the group name that always points to the active server, and reconnects by itself.',
      },
      terms: [
        ['Availability group', 'Two or more SQL Server nodes that keep the same database. One is the primary, the others are copies on standby.'],
        ['Listener', 'A name for the whole group. It always points to the node that is the primary now.'],
        ['Failover', 'The move of the primary role from one node to another, for patching or after a fault.'],
        ['multiSubnetFailover', 'A driver setting that tries all addresses of the listener at the same time, so it finds the new primary fast.'],
        ['Reconnection strategy', 'The rule of a Mule connection that says how often and how many times to try again after a connection is lost.'],
      ],
      tools: [
        { id: 'roles', title: 'SQL Server: the roles of the replicas', relevant: true, text: 'sqlnode-a   SECONDARY   CONNECTED\nsqlnode-b   PRIMARY     CONNECTED\nListener: orders-ag-lsnr, port 1433, two subnets', says: 'sqlnode-b is the primary now. The app must follow the primary, not one fixed node.' },
        { id: 'log', title: 'SQL Server: the error log of sqlnode-b', relevant: true, text: '01:55:11 replica changed to PRIMARY_PENDING (manual failover)\n01:55:14 replica changed to PRIMARY_NORMAL', says: 'The DBA failed over by hand at 01:55, for patching. This is a planned event the app should survive.' },
        { id: 'xml', title: 'The connection in order-db-sync.xml and config.yaml', relevant: true, text: 'db:mssql-connection host = mssql.host\nmssql.host: sqlnode-a.db.brightmart.example\npooling-profile: maxPoolSize 10, minPoolSize 2\nreconnection: none', says: 'The host is one node by name, and no reconnection is set. After a failover both are wrong.' },
        { id: 'worker', title: 'Runtime Manager: order-db-sync', relevant: false, text: '1 vCore, heap 38%, CPU 7%\nRestarts: 0', says: 'The worker is healthy. It only cannot write.' },
        { id: 'login', title: 'SQL Server: the login of the app', relevant: false, text: 'Login mule_user exists on sqlnode-a and sqlnode-b\nPassword matches on both', says: 'The login works on both nodes. This is not an access problem.' },
        { id: 'fw', title: 'Firewall rules to the database subnets', relevant: false, text: 'Port 1433 open to sqlnode-a, sqlnode-b and the listener', says: 'The network allows every node. The app is blocked by the role of the node, not by the network.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/order-db-sync.xml. Change this: the Order_DB connection (host, connection properties, pooling, reconnection) and config.yaml.',
          'Connect to the listener name of the group in place of one node name, turn on multiSubnetFailover, and let the connection try again after a loss.',
          '1. In <db:pooling-profile>, replace maxPoolSize="10" minPoolSize="2" with maxPoolSize="10" minPoolSize="2" maxIdleTime="300" 2. After the line <db:pooling-profile maxPoolSize="10" minPoolSize="2" maxIdleTime="300"/> add <reconnection> <reconnect frequency="5000" count="12"/> </reconnection> 3. After the line <reconnection> <reconnect frequency="5000" count="12"/> </reconnection> add <db:connection-properties> <db:connection-property key="multiSubnetFailover" value="true"/> <db:connection-property key="loginTimeout" value="15"/> </db:connection-properties> 4. In <db:connection-property>, replace sqlnode-a.db.brightmart.example with orders-ag-lsnr.db.brightmart.example',
        ],
        template: `<db:config name="Order_DB">
  <db:mssql-connection host="\${mssql.host}" port="1433"
      databaseName="ORDERS" user="\${mssql.user}"
      password="\${secure::mssql.password}">
    <db:pooling-profile [[pool|maxPoolSize="10" minPoolSize="2"]]/>
    [[recon|]]
    [[props|]]
  </db:mssql-connection>
</db:config>

<!-- config.yaml -->
<!-- mssql.host: "[[host|sqlnode-a.db.brightmart.example]]" -->`,
        pass: { pool: 'maxPoolSize="10" minPoolSize="2" maxIdleTime="300"', recon: '<reconnection> <reconnect frequency="5000" count="12"/> </reconnection>', props: '<db:connection-properties> <db:connection-property key="multiSubnetFailover" value="true"/> <db:connection-property key="loginTimeout" value="15"/> </db:connection-properties>', host: 'orders-ag-lsnr.db.brightmart.example' },
        fields: {
          pool: { accept: (v) => /maxPoolSize\s*=\s*["']\d+["']/.test(v) && /maxIdleTime\s*=\s*["']\d{1,3}["']/.test(v), note: 'The pool keeps broken connections for ever. Add a maxIdleTime so old connections are dropped and opened again.' },
          recon: { accept: (v) => /<reconnection>/.test(v) && /<reconnect\b/.test(v) && /frequency\s*=\s*["']\d+["']/.test(v) && /count\s*=\s*["']([3-9]|\d{2,})["']/.test(v), note: 'The connection has no reconnection strategy. Add a reconnect with a frequency and at least 3 tries.' },
          props: { accept: (v) => /<db:connection-properties>/.test(v) && /key\s*=\s*["']multiSubnetFailover["']\s+value\s*=\s*["']true["']/.test(v), note: 'The driver does not look for the new primary. Set multiSubnetFailover to true in the connection properties.' },
          host: { accept: (v) => /^orders-ag-lsnr(\.db\.brightmart\.example)?$/i.test(v), note: 'The host must be the listener of the group, orders-ag-lsnr, not one node. A node name stops working at the next failover.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'order-syncFlow: order NW-30412 DB:CONNECTIVITY Msg 976 database ORDERS not accessible for queries'],
          ['WARN', 'Order_DB: still connected to sqlnode-a, the secondary'],
        ],
      },
    },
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
      file: 'src/main/mule/order-db-sync.xml',
      where: 'Anypoint Studio: the Order_DB connection (host, connection properties, pooling, reconnection) and config.yaml',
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

<!-- config.yaml -->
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
    second: {
      title: 'A failover that takes 3 minutes outlasts the reconnection and the events go to the dead letter queue',
      symptom: 'The failover to the listener works for short role changes. During a cluster quorum problem the listener was back after 3 minutes, and 140 orders ended in the dead letter queue.',
      error: 'DB:CONNECTIVITY: Reconnection failed after 12 attempts (60 s), then the event is nacked five times',
      log: [
        ['WARN', 'Order_DB: reconnection attempt {n} of 12 failed, listener orders-ag-lsnr not reachable'],
        ['ERROR', 'order-syncFlow: DB:CONNECTIVITY reconnection exhausted after 60 s, event {id} nacked'],
        ['INFO', 'Cluster: quorum back after 190 s, orders-ag-lsnr online. Anypoint MQ: 140 events in the dead letter queue'],
      ],
      causes: [
        { label: 'The listener name is wrong in config.yaml, so the app cannot find the primary.', ok: false },
        { label: 'multiSubnetFailover is off, so the driver tries one IP only.', ok: false },
        { label: 'The reconnection strategy gives up after 60 seconds, which is shorter than the outage, so the events are nacked until they reach the dead letter queue.', ok: true },
        { label: 'The pool still holds connections to the old node, and the test on checkout is off.', ok: false },
      ],
      fixWhere: 'src/main/mule/order-db-sync.xml: the reconnection of the Order_DB connection, and an alert in Anypoint Monitoring',
      fix: [
        { label: 'Set the reconnection to count 60 with frequency 5000 (5 minutes) and add an alert on DB:CONNECTIVITY', ok: true, note: 'The connection keeps trying for longer than the longest outage seen, so the events wait inside the flow and are not nacked. The alert tells the team about an outage that lasts longer than a normal failover.', log: [['INFO', 'Order_DB: reconnection attempt 38 of 60, listener back, 0 events nacked']] },
        { label: 'Replace the reconnection with reconnect-forever', ok: false, note: 'The flow never gives up, so a real outage hangs the threads with no error and nobody is told. The count with an alert is the safer choice.' },
        { label: 'Raise loginTimeout from 15 to 120 seconds', ok: false, note: 'It changes how long one login attempt waits and not how many attempts are made, so the reconnection still gives up after 12 attempts.' },
        { label: 'Raise the maximum deliveries of order-events from 5 to 100', ok: false, note: 'The nack comes back at once, so the 100 deliveries are used up within a minute and the events still end in the dead letter queue.' },
      ],
      deployed: [['INFO', 'Order_DB: reconnection set to 60 attempts of 5 s, DB:CONNECTIVITY alert enabled']],
      lesson: 'The first fix handled a normal failover of seconds and a finite reconnection count has an end. Size the reconnection window from the longest outage you have seen, and alert when it is used up.',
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
      where: ['src/main/mule/order-db-sync.xml: db:mssql-connection of Order_DB', 'src/main/resources/config.yaml: mssql.host', 'The DBA team: the listener name and port of each availability group'],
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
      'Brightmart imports orders in order-db-import. At 01:12 an order with an unknown SKU failed. Since then new orders wait on ORDER_HEADER and time out.',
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
        text: 'session  status    open_tran  last_batch           blocking\n118      sleeping  1          2026-11-03 01:12:07  14 sessions\n131      sleeping  1          2026-11-03 01:40:51  3 sessions\n\nsession 118 holds X locks on ORDER_HEADER (order NW-30871). It runs no query: the app never sent COMMIT or ROLLBACK on that connection.',
      },
      { title: 'DBCC OPENTRAN', text: 'Oldest active transaction:\n    SPID (server process ID): 118\n    Name          : user_transaction\n    Start time    : Nov  3 2026  1:12:07:210AM\n    Last request  : BEGIN TRANSACTION' },
      { title: 'The flow in order-db-import.xml', text: TRAN_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'After one bad order, new orders wait on the order table and time out. A sleeping session holds an open transaction and nobody runs a query.',
        why: 'The flow sends BEGIN TRANSACTION and COMMIT TRANSACTION as separate scripts. Each step can take a different connection from the pool, so when an insert fails the COMMIT never runs and the open transaction stays on a pooled connection.',
        goal: 'Find the scripts that start and end the transaction by hand, then change the file so Mule manages one transaction that is rolled back on an error.',
      },
      terms: [
        ['Transaction', 'A group of changes that must all succeed or all be undone.'],
        ['Open transaction', 'A transaction that was started and never ended. It keeps its locks on the rows it changed.'],
        ['Local transaction', 'A Mule transaction on one database connection. Mule starts it, commits it, or rolls it back for you.'],
        ['ALWAYS_BEGIN', 'The Try scope setting that starts a new transaction every time the scope runs.'],
        ['Msg 1222', 'The SQL Server error that says a statement waited too long for a lock.'],
      ],
      tools: [
        { id: 'sess', title: 'SQL Server: sessions with an open transaction', relevant: true, text: 'session  status    open_tran  last_batch           blocking\n118      sleeping  1          2026-11-03 01:12:07  14 sessions\n131      sleeping  1          2026-11-03 01:40:51  3 sessions', says: 'Two sessions sleep with an open transaction and block others. They run no query, so the app never ended them.' },
        { id: 'opentran', title: 'SQL Server: DBCC OPENTRAN', relevant: true, text: 'Oldest active transaction:\n  SPID 118, started Nov 3 2026 1:12:07 AM\n  Last request: BEGIN TRANSACTION', says: 'The last thing that session did was BEGIN TRANSACTION. The matching COMMIT never came.' },
        { id: 'xml', title: 'The flow file order-db-import.xml', relevant: true, text: 'db:execute-script   BEGIN TRANSACTION\ndb:insert           ORDER_HEADER\ndb:bulk-insert      ORDER_LINE\ndb:execute-script   COMMIT TRANSACTION', says: 'BEGIN and COMMIT are separate steps around the inserts. If an insert fails, the COMMIT is skipped.' },
        { id: 'mq', title: 'Anypoint MQ: the order-events queue', relevant: false, text: 'Redelivered messages: 14\nDead letter queue: 0\nMessage format: valid', says: 'The events are valid. They come back because the import keeps failing.' },
        { id: 'sqlres', title: 'SQL Server: resource use', relevant: false, text: 'CPU 9%\nDisk latency 3 ms\nMemory: no pressure', says: 'The server is not slow. It waits for locks, not for hardware.' },
        { id: 'worker', title: 'Runtime Manager: order-db-import', relevant: false, text: '1 vCore, heap 40%, CPU 11%\nRestarts: 0', says: 'The worker is healthy.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/order-db-import.xml. Change this: the two Execute script steps and the inserts of order-importFlow.',
          'Remove the BEGIN and COMMIT scripts. Put the two inserts in a Try scope that makes a local transaction, and let the error go up so the transaction rolls back.',
          '1. Replace <db:execute-script config-ref="Order_DB"> <db:sql>BEGIN TRANSACTION</db:sql> </db:execute-script> with <try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL"> 2. Replace <db:execute-script config-ref="Order_DB"> <db:sql>COMMIT TRANSACTION</db:sql> </db:execute-script> with </try> 3. After the line </try> add <error-handler> <on-error-propagate type="DB:QUERY_EXECUTION"> <logger level="ERROR" message="order #[payload.orderId] rolled back: #[error.description]"/> </on-error-propagate> </error-handler>',
        ],
        template: `<flow name="order-importFlow">
  <anypoint-mq:subscriber config-ref="Order_MQ" destination="order-events"/>
  <ee:transform doc:name="Event to order and lines"/>
  [[begin|<db:execute-script config-ref="Order_DB"> <db:sql>BEGIN TRANSACTION</db:sql> </db:execute-script>]]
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
  [[commit|<db:execute-script config-ref="Order_DB"> <db:sql>COMMIT TRANSACTION</db:sql> </db:execute-script>]]
  [[handler|]]
</flow>`,
        pass: { begin: '<try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL">', commit: '</try>', handler: '<error-handler> <on-error-propagate type="DB:QUERY_EXECUTION"> <logger level="ERROR" message="order #[payload.orderId] rolled back: #[error.description]"/> </on-error-propagate> </error-handler>' },
        fields: {
          begin: { accept: (v) => /^<try\b(?=[^>]*transactionalAction\s*=\s*["']ALWAYS_BEGIN["'])(?=[^>]*transactionType\s*=\s*["']LOCAL["'])[^>]*>$/i.test(v), note: 'The transaction is still started by hand. Open a Try scope with ALWAYS_BEGIN and a LOCAL transaction in its place.' },
          commit: { accept: (v) => /^<\/try>$/.test(v), note: 'Mule commits when the Try scope ends. Close the Try here, with no COMMIT script.' },
          handler: { accept: (v) => /<error-handler>/.test(v) && /<on-error-propagate\b/.test(v) && !/<on-error-continue\b/.test(v), note: 'Without an On Error Propagate the error is lost or swallowed, and the transaction is not rolled back. Propagate the database error.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'order-importFlow: order NW-30912 DB:QUERY_EXECUTION Lock request time out period exceeded (Msg 1222)'],
          ['WARN', 'Order_DB pool: a connection went back to the pool with an open transaction'],
        ],
      },
    },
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
      file: 'src/main/mule/order-db-import.xml',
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
    second: {
      title: 'Rolled back orders pile up in the dead letter queue and nobody sees them',
      symptom: 'No more locks. But customers call about paid orders that are not in ORDER_HEADER, and the dead letter queue of order-events holds 212 events, the oldest 3 days old.',
      error: 'No error: the events of failed orders wait in order-events-dlq with no alert',
      log: [
        ['INFO', 'order-importFlow: event {id} moved to order-events-dlq after 5 deliveries, unknown SKU'],
        ['WARN', 'Anypoint MQ: order-events-dlq holds 212 messages, the oldest is 3 days old'],
        ['WARN', 'Support: 14 customers ask about paid orders that are not in ORDER_HEADER'],
      ],
      causes: [
        { label: 'Nobody watches the dead letter queue, so the orders that were rolled back and moved there are never corrected or replayed.', ok: true },
        { label: 'A transaction is still open on the pool, so the inserts roll back.', ok: false },
        { label: 'The Try scope rolls back the good orders together with the bad one.', ok: false },
        { label: 'The unknown SKU is a master data error that the flow cannot fix.', ok: false },
      ],
      fixWhere: 'Anypoint Monitoring: an alert on order-events-dlq, and a replay step in the support runbook',
      fix: [
        { label: 'Set max deliveries of order-events to 1 so bad orders reach the dead letter queue at once', ok: false, note: 'A bad order is sent to the queue sooner, but nobody still looks at the queue, and a short database failure would now send good orders there too.' },
        { label: 'Purge the dead letter queue every night', ok: false, note: 'The orders are lost for good, and the customers who paid never get them.' },
        { label: 'Add an alert on order-events-dlq with more than 0 messages for 5 minutes, and a runbook step to fix the SKU and replay the event', ok: true, note: 'The team hears about the first bad order in minutes, corrects the master data and replays the event, so the customer gets the order the same day.', log: [['INFO', 'Anypoint Monitoring: alert order-events-dlq depth 1 sent to the on-call channel']] },
        { label: 'Change the handler to On Error Continue and ack the event', ok: false, note: 'The queue stays empty because the event is acked and the order is lost. Only a log line is left.' },
      ],
      deployed: [['INFO', 'Anypoint Monitoring: alert on order-events-dlq active, 212 events replayed after the SKU fix']],
      lesson: 'The rollback is now correct, so the failed order has to go somewhere, and it went to a queue that nobody read. Every dead letter queue needs an alert and an owner who replays it.',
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
      where: ['src/main/mule/order-db-import.xml: the Execute script steps and the inserts of order-importFlow', 'SQL Server: sys.dm_tran_session_transactions and DBCC OPENTRAN', 'Anypoint MQ: the dead letter queue of order-events'],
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
      'Bayline Carriers sends one booking event per shipment, and booking-sync inserts it into SHIPMENT_BOOKING, which has a unique constraint on booking_ref. Every night around 02:10 about 30 events fail on that constraint and end in the dead letter queue.',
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
        text: 'SELECT booking_ref, carrier, booked_at FROM SHIPMENT_BOOKING WHERE booking_ref = \'BC-77120\'\n\nbooking_ref  carrier   booked_at\nBC-77120     BAYLINE   2026-11-02 02:10:31\n\nThe row exists. It was committed at 02:10:31, one second after Mule gave up at 02:10:30.',
      },
      {
        title: 'Anypoint MQ: one event, deliveries',
        text: 'event 8c1f  delivery 1  02:10:00  nack, DB:QUERY_EXECUTION query timed out after 30 s\nevent 8c1f  delivery 2  02:10:06  nack, Msg 2627 duplicate key BC-77120\nevent 8c1f  delivery 3  02:10:12  nack, Msg 2627 duplicate key BC-77120\n...\nevent 8c1f  delivery 5  02:10:24  moved to the dead letter queue',
      },
      { title: 'The flow in booking-sync.xml', text: BOOK_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'About 30 bookings fail every night at 02:10 on a unique key and end in the dead letter queue. The bookings are already in the table.',
        why: 'At 02:10 a commit takes 31 seconds. Mule gives up after 30 seconds and nacks the event, but SQL Server saves the row a moment later. When the event comes back, the insert finds the row and fails.',
        goal: 'Find why a retry meets its own row, then change the file so writing the same booking twice is safe.',
      },
      terms: [
        ['Unique constraint', 'A database rule that two rows may not have the same value in a column. Here it is the booking reference.'],
        ['Idempotent', 'A write that gives the same result when it runs twice. The second run changes nothing.'],
        ['MERGE', 'A SQL statement that looks for a row and inserts it only when it is missing.'],
        ['Dead letter queue', 'The queue where events go after too many failed deliveries. They wait there for a person.'],
        ['Redelivery', 'The queue sends an event again after a nack or a timeout.'],
      ],
      tools: [
        { id: 'row', title: 'SQL Server: the row of one failed event', relevant: true, text: 'SELECT booking_ref, carrier, booked_at FROM SHIPMENT_BOOKING WHERE booking_ref = \'BC-77120\'\nBC-77120   BAYLINE   2026-11-02 02:10:31', says: 'The row exists. It was saved at 02:10:31, one second after Mule gave up at 02:10:30.' },
        { id: 'mq', title: 'Anypoint MQ: the deliveries of one event', relevant: true, text: 'event 8c1f  delivery 1  02:10:00  nack, query timed out after 30 s\nevent 8c1f  delivery 2  02:10:06  nack, Msg 2627 duplicate key BC-77120\nevent 8c1f  delivery 5  02:10:24  moved to the dead letter queue', says: 'The first delivery timed out, and every later one hit the duplicate key. The row came from the first one.' },
        { id: 'xml', title: 'The flow file booking-sync.xml', relevant: true, text: 'db:insert SHIPMENT_BOOKING  queryTimeout 30 SECONDS\ntable rule: UNIQUE UQ_BOOKING_ref on (booking_ref)', says: 'A plain insert runs every time. It cannot tell that the row is already stored.' },
        { id: 'storage', title: 'The storage array: snapshot schedule', relevant: true, text: 'Snapshot at 02:10 every night\nLog write latency during the snapshot: up to 31 s', says: 'The snapshot slows the log writes, so a commit can take longer than the 30 second limit.' },
        { id: 'carrier', title: 'The event from the carrier', relevant: false, text: 'Event 8c1f sent once by Bayline Carriers\nbooking_ref BC-77120, all fields valid', says: 'The carrier sent the event only once. The duplicate comes from the retry, not from the carrier.' },
        { id: 'worker', title: 'Runtime Manager: booking-sync', relevant: false, text: '1 vCore, heap 36%, CPU 8%\nRestarts: 0', says: 'The worker is healthy.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/booking-sync.xml. Change this: the Database operation of booking-syncFlow.',
          'Write the booking with a MERGE on booking_ref that inserts only when the row is missing. A MERGE runs in the Update operation.',
          '1. Replace <db:insert with <db:update 2. In <db:sql>, replace INSERT INTO SHIPMENT_BOOKING (booking_ref, carrier, order_id, booked_at) VALUES (:ref, :carrier, :orderId, SYSUTCDATETIME()) with MERGE dbo.SHIPMENT_BOOKING WITH (HOLDLOCK) AS t USING (SELECT :ref AS booking_ref) AS s ON t.booking_ref = s.booking_ref WHEN NOT MATCHED THEN INSERT (booking_ref, carrier, order_id, booked_at) VALUES (:ref, :carrier, :orderId, SYSUTCDATETIME()); 3. Replace </db:insert> </flow> <!-- table: UNIQUE constraint UQ_BOOKING_ref on (booking_ref) --> with </db:update> </flow>',
        ],
        template: `<flow name="booking-syncFlow">
  <anypoint-mq:subscriber config-ref="Booking_MQ" destination="carrier-bookings"/>
  <ee:transform doc:name="Event to booking row"/>
  [[op|<db:insert]] config-ref="Booking_DB" queryTimeout="[[qt|30]]" queryTimeoutUnit="SECONDS">
    <db:sql>[[sql|INSERT INTO SHIPMENT_BOOKING (booking_ref, carrier, order_id, booked_at) VALUES (:ref, :carrier, :orderId, SYSUTCDATETIME())]]</db:sql>
    <db:input-parameters>#[{ ref: payload.bookingRef, carrier: payload.carrier, orderId: payload.orderId }]</db:input-parameters>
  [[tail|</db:insert> </flow> <!-- table: UNIQUE constraint UQ_BOOKING_ref on (booking_ref) -->]]`,
        pass: { op: '<db:update', sql: 'MERGE dbo.SHIPMENT_BOOKING WITH (HOLDLOCK) AS t USING (SELECT :ref AS booking_ref) AS s ON t.booking_ref = s.booking_ref WHEN NOT MATCHED THEN INSERT (booking_ref, carrier, order_id, booked_at) VALUES (:ref, :carrier, :orderId, SYSUTCDATETIME());', tail: '</db:update> </flow>' },
        fields: {
          op: { accept: (v) => /^<db:update$/.test(v), note: 'A MERGE statement runs in the Update operation, not in Insert.' },
          qt: { accept: (v) => /^([1-9]\d|1[0-2]\d)$/.test(v), note: 'Keep the query timeout between 10 and 129 seconds. A very low value times out normal writes.' },
          sql: { accept: (v) => /^MERGE\s+(INTO\s+)?dbo\.SHIPMENT_BOOKING\b/i.test(v) && /ON\s+\w+\.booking_ref\s*=\s*\w+\.booking_ref/i.test(v) && /WHEN\s+NOT\s+MATCHED\s+THEN\s+INSERT/i.test(v) && /:ref/.test(v), note: 'The SQL still fails on a second run. Use a MERGE that matches on booking_ref and inserts only WHEN NOT MATCHED.' },
          tail: { accept: (v) => /^<\/db:update>\s*<\/flow>$/.test(v), note: 'The closing tags must match the operation you chose: close db:update, then the flow.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'booking-syncFlow: booking BC-77120 DB:QUERY_EXECUTION The query has timed out after 30 s, event nacked'],
          ['ERROR', 'booking-syncFlow: booking BC-77120 redelivered, Msg 2627 duplicate key, row already stored'],
        ],
      },
    },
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
    second: {
      title: 'A corrected booking from the carrier is ignored because the row exists',
      symptom: 'The duplicate errors are gone. Bayline Carriers now complains that corrections of a booking, such as a new pickup carrier code, never reach SHIPMENT_BOOKING.',
      error: 'No error: the MERGE finds the row and changes nothing for a corrected booking',
      log: [
        ['INFO', 'booking-syncFlow: booking BC-{n} version 2 received, carrier changed to BAYLINE-EXP'],
        ['DEBUG', 'booking-syncFlow: MERGE found booking_ref BC-{n}, 0 rows inserted, 0 rows updated'],
        ['WARN', 'Reconciliation: 22 bookings in SHIPMENT_BOOKING differ from the latest carrier version'],
      ],
      causes: [
        { label: 'HOLDLOCK keeps the row locked, so the update waits and is dropped.', ok: false },
        { label: 'The carrier sends the corrections to a different queue.', ok: false },
        { label: 'The unique constraint rejects the changed carrier code.', ok: false },
        { label: 'The MERGE has no WHEN MATCHED branch, so a later version of an existing booking is read and then thrown away.', ok: true },
      ],
      fixWhere: 'src/main/mule/booking-merge.xml: the MERGE of booking-syncFlow and the version in the Transform Message',
      fix: [
        { label: 'Delete the row and insert it again for every event', ok: false, note: 'The delete and the insert are two steps. A reader can see no booking between them, and a redelivered older version would replace a newer one.' },
        { label: 'Add WHEN MATCHED AND t.version < :version THEN UPDATE, with the version from the event', ok: true, note: 'A newer version updates the row and an older or repeated one changes nothing, so the statement is still safe to run twice and corrections now arrive.', log: [['INFO', 'booking-syncFlow: booking BC-{n} version 2 applied, 1 row updated']] },
        { label: 'Add WHEN MATCHED THEN UPDATE with no version check', ok: false, note: 'A redelivered older event now overwrites a newer correction, so the data depends on the order the events arrive in.' },
        { label: 'Remove HOLDLOCK from the MERGE', ok: false, note: 'The lock is not the cause. Without it two consumers can insert the same booking at once and the duplicate key error is back.' },
      ],
      deployed: [['INFO', 'booking-syncFlow: MERGE with version check live, 22 bookings corrected']],
      lesson: 'Making the write safe to repeat also made it safe to ignore. An idempotent write still has to apply new information, so compare a version or a timestamp and not only the key.',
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
      'availability-api tells the Brightmart store tablets how many units of a SKU a store has, by reading STOCK_LEVEL. Every morning at 05:30, while stock-reloadFlow loads the counted quantities, the tablets show no stock for about 4 minutes.',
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
    guide: {
      plain: {
        happened: 'Every morning at 05:30 the availability API times out for 4 minutes. The store tablets show no stock while it lasts.',
        why: 'The stock reload changes 310,000 rows in one statement. SQL Server locks the whole table for it, and by default every read waits for that lock.',
        goal: 'Find what makes the reads wait, then change the migration so readers see the last saved version of a row and do not wait for the writer.',
      },
      terms: [
        ['Lock escalation', 'SQL Server swaps many small row locks for one lock on the whole table when a statement changes a lot of rows.'],
        ['Read committed', 'The default isolation level. A read waits for rows that another transaction is changing.'],
        ['Row versioning', 'SQL Server keeps the last saved version of a changed row, so readers can use it and do not wait.'],
        ['READ_COMMITTED_SNAPSHOT', 'A database setting that turns row versioning on for normal reads.'],
        ['LCK_M_S', 'The wait type of a read that waits for a shared lock.'],
      ],
      tools: [
        { id: 'req', title: 'SQL Server: the requests during the reload', relevant: true, text: 'session  status     wait_type  blocking_session  command\n77       running    none       0                 UPDATE (stock-reloadFlow)\n90       suspended  LCK_M_S    77                SELECT (availability-api)\n... 34 more sessions waiting on session 77', says: 'Every read waits for the reload session. One writer blocks many readers.' },
        { id: 'locks', title: 'SQL Server: the locks of the reload session', relevant: true, text: 'resource_type  request_mode  status\nOBJECT         X             GRANT   (escalated from 310,000 row locks)', says: 'The reload holds an exclusive lock on the whole table for the entire statement.' },
        { id: 'setting', title: 'SQL Server: the setting of the STOCK database', relevant: true, text: 'is_read_committed_snapshot_on: 0\nsnapshot_isolation_state: OFF', says: 'Row versioning is off. Readers have no old version to read, so they must wait.' },
        { id: 'worker', title: 'Runtime Manager: availability-api', relevant: false, text: '1 vCore, heap 35%, CPU 10%\nRestarts: 0', says: 'The worker is healthy. It only waits for the database.' },
        { id: 'plan', title: 'SQL Server: the plan of the availability select', relevant: false, text: 'Index Seek on store_id\n3 ms when no reload runs', says: 'The select is fast and well indexed when nobody blocks it.' },
        { id: 'net', title: 'Network between the app and SQL Server', relevant: false, text: 'Round trip: 1 ms\nPacket loss: 0%', says: 'The network is fine.' },
      ],
      edit: {
        hints: [
          'Open src/main/resources/db/sqlserver-readers-blocked-by-update.sql. Change this: a new migration script for the STOCK database.',
          'Turn on READ_COMMITTED_SNAPSHOT for the STOCK database. Then readers use the last saved row version and do not wait for the writer.',
          '1. After the line -- FROM dbo.STOCK_LEVEL l JOIN dbo.STOCK_COUNT_STG c ON c.store_id = l.store_id AND c.sku = l.sku add -- V57: readers use row versions, writers do not block them 2. After the line -- V57: readers use row versions, writers do not block them add ALTER DATABASE STOCK 3. After the line ALTER DATABASE STOCK add SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;',
        ],
        template: `-- db/migrations: how the STOCK database reads today
-- SELECT name, is_read_committed_snapshot_on, snapshot_isolation_state_desc
-- FROM sys.databases WHERE name = 'STOCK'
--   STOCK   0   OFF

-- the select availability-api runs for every store page
-- SELECT sku, qty_available FROM dbo.STOCK_LEVEL WHERE store_id = @P0

-- the statement stock-reloadFlow runs at 05:30 (one statement, 310,000 rows, about 4 minutes)
-- UPDATE l SET l.qty_on_hand = c.qty_counted, l.updated_at = SYSUTCDATETIME()
-- FROM dbo.STOCK_LEVEL l JOIN dbo.STOCK_COUNT_STG c ON c.store_id = l.store_id AND c.sku = l.sku

[[note|]]
[[db|]]
[[opt|]]`,
        pass: { note: '-- V57: readers use row versions, writers do not block them', db: 'ALTER DATABASE STOCK', opt: 'SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;' },
        fields: {
          note: { accept: (v) => /^--\s*\S/.test(v), note: 'Add a short comment line for the new migration step.' },
          db: { accept: (v) => /^ALTER\s+DATABASE\s+STOCK$/i.test(v), note: 'The setting belongs to the database. Start with ALTER DATABASE STOCK.' },
          opt: { accept: (v) => /^SET\s+READ_COMMITTED_SNAPSHOT\s+ON\s+WITH\s+ROLLBACK\s+IMMEDIATE\s*;?$/i.test(v), note: 'Readers still wait. Set READ_COMMITTED_SNAPSHOT ON, with WITH ROLLBACK IMMEDIATE so the change does not wait for open connections.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'get-availabilityFlow: GET /stores/118/availability DB:QUERY_EXECUTION The query has timed out after 10 s'],
          ['WARN', 'Stock_DB pool: 10 of 10 connections busy, readers still wait for the reload'],
        ],
      },
    },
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
      file: 'src/main/resources/db/sqlserver-readers-blocked-by-update.sql',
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

-- availability-api.xml: <db:mssql-connection ... transactionIsolation="SERIALIZABLE"/>`,
        },
      ],
    },
    second: {
      title: 'A reservation reads the old quantity during the reload and oversells',
      symptom: 'The tablets answer during the reload. But in the 4 minutes of the reload the store reservations sell units the store does not have, and 60 reservations a day are reversed.',
      error: 'No error: reservations succeed against a quantity that the reload has already changed',
      log: [
        ['INFO', 'stock-reloadFlow: UPDATE STOCK_LEVEL running, not yet committed'],
        ['INFO', 'reserve-stockFlow: store 118 SKU-4471 read qty_available 12, reserved 10, wrote 2'],
        ['WARN', 'Reconciliation: after the reload qty_available is 0 for store 118 SKU-4471, 10 units reserved and not in stock'],
      ],
      causes: [
        { label: 'The reload commits twice, so the quantity is written two times.', ok: false },
        { label: 'The tablets cache the old quantity for five minutes.', ok: false },
        { label: 'The reservation reads qty_available with a select, checks it in the flow and writes the result. With row versions the select returns the value from before the reload, so the write rests on an old read.', ok: true },
        { label: 'tempdb is full, so the version store returns the wrong rows.', ok: false },
      ],
      fixWhere: 'src/main/mule/reserve-stock.xml: the select, the Choice and the update of reserve-stockFlow',
      fix: [
        { label: 'Do the reservation in one UPDATE with WHERE qty_available >= :qty and check the rows affected', ok: true, note: 'The UPDATE reads the current row and not a version, so it waits for the reload to commit and then checks the real quantity. It affects 0 rows when the stock is short and the flow answers sold out.', log: [['INFO', 'reserve-stockFlow: 0 rows affected, only 0 units left, answered sold out']] },
        { label: 'Turn READ_COMMITTED_SNAPSHOT off again', ok: false, note: 'The reservation is right, but the tablets wait for every reload again and the first problem is back.' },
        { label: 'Add WITH (NOLOCK) to the select of the reservation', ok: false, note: 'NOLOCK can read changes that are not committed and gives no guarantee at all about the quantity.' },
        { label: 'Retry the reservation in until-successful when the quantity is wrong', ok: false, note: 'The flow does not know the quantity is wrong. Each retry reads the same old version until the reload commits.' },
      ],
      deployed: [['INFO', 'reserve-stockFlow: reservation as one conditional UPDATE, 0 reversals in the reload window']],
      lesson: 'Row versioning stops readers from waiting, and it means a read can be older than the data. Read then write logic must not rest on that read, so let the UPDATE check the condition itself.',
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
      'Brightmart stores send the day sales in one CSV file of 2.4 million rows, and sales-load puts them in SALES_STG at 02:00. When the file had 400,000 rows the load took 1 hour. Now it takes 6 hours and the report at 07:00 reads a half loaded table.',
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
    guide: {
      plain: {
        happened: 'The daily sales load of 2.4 million rows takes 6 hours. At 07:00, when the stores open, the morning report is empty or half full.',
        why: 'The flow inserts one row per call, and each insert is its own transaction with its own round trip. That cost grows with every row, while the database and the app both wait.',
        goal: 'Find the loop that inserts one row at a time, then change the file so it reads the file as a stream and stores 1000 rows per call in one transaction.',
      },
      terms: [
        ['Round trip', 'One call from the app to the database and back. Each call has a fixed cost, even for one small row.'],
        ['Bulk insert', 'One Mule operation that sends many rows to the database in a single call.'],
        ['Batch size', 'The number of rows that For Each takes at a time. Here it is 1000 rows per chunk.'],
        ['Streaming', 'Reading a file piece by piece instead of all at once, so memory stays small.'],
        ['WRITELOG wait', 'A SQL Server wait that means the database waits to save its log. One wait for every commit is a sign of too many small transactions.'],
      ],
      tools: [
        { id: 'mon', title: 'Anypoint Monitoring and SQL Server waits during the load', relevant: true, text: 'Database Insert median time: 9 ms (2.4 million calls)\nSQL Server CPU: 4%\nTop wait: WRITELOG (one log save for each insert)\nMule worker CPU: 6%, heap 71%', says: 'Neither side is busy. The load waits for 2.4 million small calls, each with its own commit.' },
        { id: 'hist', title: 'The history of the load', relevant: true, text: 'month   rows       duration\nJune    400,000    1 h 05 min\nSept    1,300,000  3 h 10 min\nDec     2,400,000  6 h 08 min', says: 'The time grows in step with the number of rows. The method does not scale.' },
        { id: 'xml', title: 'The flow file sales-load.xml', relevant: true, text: 'file:read       /in/sales_daily.csv\ntransform       output application/java\nforeach         (no batchSize)\n  db:insert     SALES_STG, one row', says: 'A For Each with one Insert inside runs once for every row of the file.' },
        { id: 'share', title: 'The file share: the input file', relevant: false, text: 'sales_daily.csv   410 MB   written at 01:55\nRead time of the file: 41 s', says: 'The file arrives on time and is read fast. Reading is not the slow part.' },
        { id: 'sched', title: 'Runtime Manager: the scheduler', relevant: false, text: 'sales-loadFlow: cron 0 0 2 * * ?\nStarted at 02:00:00, one run, no overlap', says: 'The load starts on time and runs once. The schedule works.' },
        { id: 'disk', title: 'SQL Server: free space', relevant: false, text: 'Data file: 62% free\nLog file: 71% free', says: 'The database has room. Space is not the problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/sales-load.xml. Change this: the transform and the For Each of sales-loadFlow.',
          'Read the CSV as a stream, let For Each take 1000 rows at a time, and send each chunk with one bulk insert in one local transaction. The column names must match the CSV headers.',
          '1. In <cron>, replace 0 0 2 * * ? with ${sales.load.cron} 2. In <ee:set-payload>, replace input payload application/csv with input payload application/csv streaming=true 3. Replace <foreach> with <foreach batchSize="1000"> 4. Replace <db:insert config-ref="Sales_DB"> with <try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL"> <db:bulk-insert config-ref="Sales_DB"> 5. In <db:sql>, replace VALUES (:storeId, :sku, :qty, :soldAt) with VALUES (:store_id, :sku, :qty, :sold_at) 6. Replace <db:input-parameters> with <db:bulk-input-parameters> 7. In <db:bulk-input-parameters>, replace { storeId: payload.store_id, sku: payload.sku, qty: payload.qty as Number, soldAt: payload.sold_at } with payload 8. Replace </db:input-parameters> </db:insert> with </db:bulk-input-parameters> </db:bulk-insert> </try>',
        ],
        template: `<flow name="sales-loadFlow">
  <scheduler>
    <scheduling-strategy><cron expression="[[cron|0 0 2 * * ?]]"/></scheduling-strategy>
  </scheduler>
  <file:read config-ref="Share_File" path="/in/sales_daily.csv"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
[[csv|input payload application/csv]]
output application/java
---
payload]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  [[fe|<foreach>]]
    [[tx|<db:insert config-ref="Sales_DB">]]
      <db:sql>INSERT INTO SALES_STG (store_id, sku, qty, sold_at)
[[vals|VALUES (:storeId, :sku, :qty, :soldAt)]]</db:sql>
      [[pt|<db:input-parameters>]]#[[[pc|{ storeId: payload.store_id, sku: payload.sku, qty: payload.qty as Number, soldAt: payload.sold_at }]]][[end|</db:input-parameters> </db:insert>]]
  </foreach>
</flow>`,
        pass: { cron: '${sales.load.cron}', csv: 'input payload application/csv streaming=true', fe: '<foreach batchSize="1000">', tx: '<try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL"> <db:bulk-insert config-ref="Sales_DB">', vals: 'VALUES (:store_id, :sku, :qty, :sold_at)', pt: '<db:bulk-input-parameters>', pc: 'payload', end: '</db:bulk-input-parameters> </db:bulk-insert> </try>' },
        fields: {
          cron: { accept: (v) => /^\$\{[\w.]+\}$/.test(v), note: 'The start time is fixed in the file. Read it from a property so the team can start the load earlier without a new deploy.' },
          csv: { accept: (v) => /^input\s+payload\s+application\/csv\s+streaming\s*=\s*true$/i.test(v), note: 'The CSV is still read whole into memory. Add streaming=true to the input line.' },
          fe: { accept: (v) => { const m = v.match(/^<foreach\s+batchSize\s*=\s*["'](\d+)["']\s*>$/i); return !!m && Number(m[1]) >= 100 && Number(m[1]) <= 5000 }, note: 'For Each still takes one row at a time. Give it a batchSize of about 1000.' },
          tx: { accept: (v) => /^<try\b(?=[^>]*transactionalAction\s*=\s*["']ALWAYS_BEGIN["'])(?=[^>]*transactionType\s*=\s*["']LOCAL["'])[^>]*>\s*<db:bulk-insert\s+config-ref\s*=\s*["']Sales_DB["']\s*>$/i.test(v), note: 'Each chunk needs one transaction and one bulk insert: a Try with ALWAYS_BEGIN and LOCAL, then db:bulk-insert.' },
          vals: { accept: (v) => /^VALUES\s*\(\s*:store_id\s*,\s*:sku\s*,\s*:qty\s*,\s*:sold_at\s*\)$/i.test(v), note: 'A bulk insert reads each row by the names of its fields. Use the CSV column names: store_id, sku, qty, sold_at.' },
          pt: { accept: (v) => /^<db:bulk-input-parameters>$/.test(v), note: 'A bulk insert takes its rows from bulk-input-parameters, not from input-parameters.' },
          pc: { accept: (v) => /^payload$/.test(v), note: 'The rows of the chunk are the payload. Pass it as it is.' },
          end: { accept: (v) => /^<\/db:bulk-input-parameters>\s*<\/db:bulk-insert>\s*<\/try>$/.test(v), note: 'The closing tags must match: bulk-input-parameters, bulk-insert, then the try.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'sales-loadFlow: row 412,330 inserted into SALES_STG in 9 ms'],
          ['WARN', 'sales-loadFlow: the load is at 17% at 03:40, one row per call, 07:00 will be missed'],
        ],
      },
    },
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
    second: {
      title: 'Running the load again after a failed chunk stores the rows twice',
      symptom: 'The load takes 6 minutes. When chunk 1730 failed on a deadlock, the team started the load again and the report shows 4.1 million sales for a file of 2.4 million rows.',
      error: 'No error: SALES_STG holds the rows of the first run and of the second run',
      log: [
        ['ERROR', 'sales-loadFlow: chunk 1730 of 2400 DB:QUERY_EXECUTION deadlock victim, flow stopped, 1729 chunks already committed'],
        ['INFO', 'sales-loadFlow: operator started the load again, chunk 1 of 2400'],
        ['WARN', 'Reports: SALES_STG has 4,130,000 rows for 2026-11-02, the file has 2,400,000'],
      ],
      causes: [
        { label: 'The file was delivered twice by the stores.', ok: false },
        { label: 'Each chunk is committed on its own, so a second run adds all rows again on top of the 1,729 chunks that were already stored.', ok: true },
        { label: 'The For Each batchSize of 1000 reads some rows in two chunks.', ok: false },
        { label: 'The bulk insert retries a chunk by itself and stores it two times.', ok: false },
      ],
      fixWhere: 'src/main/mule/sales-load-restart.xml: the start of sales-loadFlow, before the For Each, and a load_id column in SALES_STG',
      fix: [
        { label: 'Wrap all chunks in one Try with a local transaction', ok: false, note: 'The 2.4 million rows become one transaction again, with a huge log and one bad row rolling back everything. It is the problem the first fix removed.' },
        { label: 'Ignore the duplicates with a try and an On Error Continue around each chunk', ok: false, note: 'There is no unique key on the rows, so no error is raised. The duplicates are stored without a sound.' },
        { label: 'Add a load_id from the file name and date, and delete the rows of that load_id before the first chunk', ok: true, note: 'A second run starts from an empty load, so the result is the same however often it runs. The commit of each chunk stays small and fast.', log: [['INFO', 'sales-loadFlow: load_id 20261202 cleared 3,100,000 rows, chunk 1 of 2400']] },
        { label: 'Block the flow from running twice with a lock file in /in', ok: false, note: 'The lock stops a second run during the first. It does not help after a failed run, because the committed chunks are still there.' },
      ],
      deployed: [['INFO', 'sales-loadFlow: load_id 20261202 cleared before the load, 2,400,000 rows in SALES_STG']],
      lesson: 'The chunked commit made the load fast and made a rerun add rows twice. A load that can fail halfway has to be safe to start again, so key every row to its load and clear that load first.',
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
      where: ['src/main/mule/sales-load.xml: the transform and the For Each of sales-loadFlow', 'src/main/resources/config.yaml: sales.load.cron', 'SQL Server: wait statistics (WRITELOG) during the load'],
      prevent: ['Rule: no Database Insert inside a For Each for more than a few hundred rows', 'Alert when a load runs for more than 70% of its time window']
    },
  },

  {
    id: 'sqlserver-merge-race-duplicate',
    title: 'Two parallel MERGE statements insert the same customer',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: Violation of PRIMARY KEY constraint \'PK_CUSTOMER_PROFILE\'. Cannot insert duplicate key in object \'dbo.CUSTOMER_PROFILE\'. (Msg 2627)',
    symptom: 'About 30 customer updates a day fail with Msg 2627 although the flow uses MERGE, which is meant to insert or update.',
    story:
      'customer-profile-sync receives profile events for Brightmart customers from the loyalty system and writes each one to CUSTOMER_PROFILE with a MERGE. About 30 events a day fail on the primary key.',
    app: 'customer-profile-sync',
    flow: {
      name: 'profile-syncFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'profile-events, 8 in parallel'],
        ['map', 'Transform Message', 'event to profile row'],
        ['db', 'Database Update', 'MERGE into CUSTOMER_PROFILE'],
      ],
      handler: ['On Error Continue', 'DB:QUERY_EXECUTION: log, message is lost'],
    },
    failAt: 'db',
    metrics: [
      { id: 'dup', label: 'Profile events failed on the key', start: 2, broken: 3, patched: -1, fixed: -4 },
      { id: 'lost', label: 'Profile changes lost', start: 4, broken: 3, patched: 0, fixed: -5 },
    ],
    logs: {
      start: [
        ['ERROR', 'profile-syncFlow: DB:QUERY_EXECUTION Violation of PRIMARY KEY constraint PK_CUSTOMER_PROFILE (Msg 2627), customer C-77120'],
        ['WARN', 'profile-syncFlow: event dropped by On Error Continue, 31 today'],
      ],
      broken: [
        ['INFO', 'profile-syncFlow: MERGE CUSTOMER_PROFILE customer C-{n}, 1 row affected'],
        ['ERROR', 'profile-syncFlow: DB:QUERY_EXECUTION Violation of PRIMARY KEY constraint PK_CUSTOMER_PROFILE (Msg 2627), customer C-{n}'],
        ['WARN', 'profile-syncFlow: event dropped by On Error Continue'],
      ],
      patched: [['INFO', 'profile-syncFlow: concurrency 1, customer C-{n} merged (queue depth growing)']],
      fixed: [['INFO', 'profile-syncFlow: concurrency 8, customer C-{n} merged under HOLDLOCK']],
    },
    evidence: [
      { title: 'Two events for one customer, 4 ms apart', text: 'time          thread        customer   event\n02:14:09.311  [MQ.worker-3] C-77120    CREATE  ->  MERGE: no row found, INSERT\n02:14:09.315  [MQ.worker-6] C-77120    CHANGE  ->  MERGE: no row found, INSERT\n02:14:09.318  [MQ.worker-6] Msg 2627 duplicate key\n\nBoth statements read before either one had written.' },
      { title: 'Failures by hour', text: 'hour   MERGE calls   Msg 2627\n02:00  4,100         9\n03:00  3,800         8\n13:00  310           0\n\nIt only happens when events for the same customer arrive close together under a high load.' },
      { title: 'The flow in customer-profile-sync.xml', text: `<flow name="profile-syncFlow" maxConcurrency="8">
  <anypoint-mq:subscriber config-ref="Profile_MQ" destination="profile-events"/>
  <ee:transform doc:name="Event to profile row"/>
  <db:update config-ref="Customer_DB">
    <db:sql>MERGE dbo.CUSTOMER_PROFILE AS t
USING (SELECT :customerId AS customer_id, :email AS email, :tier AS tier) AS s
ON t.customer_id = s.customer_id
WHEN MATCHED THEN UPDATE SET email = s.email, tier = s.tier
WHEN NOT MATCHED THEN INSERT (customer_id, email, tier) VALUES (s.customer_id, s.email, s.tier);</db:sql>
    <db:input-parameters>#[{ customerId: payload.customerId, email: payload.email, tier: payload.tier }]</db:input-parameters>
  </db:update>
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-continue>
  </error-handler>
</flow>` },
    ],
    guide: {
      plain: {
        happened: 'About 30 customer updates a day fail on a duplicate key, even though the flow uses MERGE, which should insert or update.',
        why: 'When a create event and a change event for the same new customer arrive within a few milliseconds, two MERGE statements both look and find no row. Both then insert, and the second one fails.',
        goal: 'Find why two statements can both see no row, then change the file so the second statement waits for the first one.',
      },
      terms: [
        ['MERGE', 'A SQL statement that updates a row when it exists and inserts it when it does not.'],
        ['Race condition', 'A fault that only shows when two things run at almost the same moment, in an unlucky order.'],
        ['HOLDLOCK', 'A hint that keeps a lock on the searched key range until the statement ends, so nobody can insert there in between.'],
        ['Primary key', 'The column that identifies a row. SQL Server refuses two rows with the same value.'],
        ['maxConcurrency', 'How many events the flow works on at the same time.'],
      ],
      tools: [
        { id: 'time', title: 'The log: two events for one customer', relevant: true, text: '02:14:09.311  worker-3  C-77120  CREATE  MERGE: no row found, INSERT\n02:14:09.315  worker-6  C-77120  CHANGE  MERGE: no row found, INSERT\n02:14:09.318  worker-6  Msg 2627 duplicate key', says: 'Both statements read before either one wrote. The second insert then hits the key of the first.' },
        { id: 'hour', title: 'The failures by hour', relevant: true, text: 'hour   MERGE calls   Msg 2627\n02:00  4,100         9\n03:00  3,800         8\n13:00  310           0', says: 'The error only shows when the load is high. This is the sign of a timing problem.' },
        { id: 'xml', title: 'The flow file customer-profile-sync.xml', relevant: true, text: 'flow profile-syncFlow  maxConcurrency 8\ndb:update  MERGE dbo.CUSTOMER_PROFILE AS t\n           (no lock hint)', says: 'Eight events run at once and the MERGE has no lock hint. Two of them can search the same key together.' },
        { id: 'loyalty', title: 'The loyalty system: the events it sends', relevant: false, text: 'Events are valid: one CREATE then one CHANGE per new customer\nSent in order, a few milliseconds apart', says: 'The events are correct. Nothing is wrong with the data.' },
        { id: 'sqlres', title: 'SQL Server: CPU and disk', relevant: false, text: 'CPU 18% at 02:00\nDisk latency 3 ms', says: 'The server is not under pressure.' },
        { id: 'worker', title: 'Runtime Manager: customer-profile-sync', relevant: false, text: '1 vCore, heap 42%, CPU 15%\nRestarts: 0', says: 'The worker is healthy.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/customer-profile-sync.xml. Change this: the Database Update of profile-syncFlow.',
          'Add the lock hint HOLDLOCK to the MERGE target. It holds the key range until the first statement has written. Keep the concurrency, because the flow needs it at 02:00.',
          '1. In <db:sql>, replace MERGE dbo.CUSTOMER_PROFILE AS t with MERGE dbo.CUSTOMER_PROFILE WITH (HOLDLOCK) AS t',
        ],
        template: `<flow name="profile-syncFlow" maxConcurrency="[[mc|8]]">
  <anypoint-mq:subscriber config-ref="Profile_MQ" destination="profile-events"/>
  <ee:transform doc:name="Event to profile row"/>
  <db:update config-ref="Customer_DB">
    <db:sql>[[merge|MERGE dbo.CUSTOMER_PROFILE AS t]]
USING (SELECT :customerId AS customer_id, :email AS email, :tier AS tier) AS s
ON t.customer_id = s.customer_id
WHEN MATCHED THEN UPDATE SET email = s.email, tier = s.tier
WHEN NOT MATCHED THEN INSERT (customer_id, email, tier) VALUES (s.customer_id, s.email, s.tier);</db:sql>
    <db:input-parameters>#[{ customerId: payload.customerId, email: payload.email, tier: payload.tier }]</db:input-parameters>
  </db:update>
</flow>`,
        pass: { merge: 'MERGE dbo.CUSTOMER_PROFILE WITH (HOLDLOCK) AS t' },
        fields: {
          mc: { accept: (v) => /^([4-9]|1[0-6])$/.test(v), note: 'Keep some concurrency (between 4 and 16). One thread would remove the race but the 02:00 peak of about 4,000 events an hour would not be processed in time.' },
          merge: { accept: (v) => /^MERGE\s+dbo\.CUSTOMER_PROFILE\s+WITH\s*\(\s*(HOLDLOCK|SERIALIZABLE)\s*\)\s+AS\s+t$/i.test(v), note: 'Two statements can still both see no row. Add WITH (HOLDLOCK) to the MERGE target.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'profile-syncFlow: MERGE CUSTOMER_PROFILE customer C-77131, 1 row affected'],
          ['ERROR', 'profile-syncFlow: DB:QUERY_EXECUTION Violation of PRIMARY KEY constraint PK_CUSTOMER_PROFILE (Msg 2627), customer C-77131'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Set maxConcurrency to 1 on profile-syncFlow', ok: true, note: 'One event at a time cannot race with itself, so the duplicate key stops. The queue now drains slowly, and the next time two flows or two replicas write the same customer, the race is back.', log: [['INFO', 'Runtime Manager: profile-syncFlow maxConcurrency = 1'], ['INFO', 'profile-syncFlow: customer C-77121 merged']] },
        { label: 'Raise the pool maxPoolSize from 10 to 40', ok: false, note: 'More connections let more MERGE statements run at once, so there are more races, not fewer.', log: [['INFO', 'Customer_DB pool: maxPoolSize 40'], ['ERROR', 'profile-syncFlow: DB:QUERY_EXECUTION Violation of PRIMARY KEY constraint PK_CUSTOMER_PROFILE']] },
        { label: 'Restart customer-profile-sync', ok: false, note: 'The restart changes nothing in the statement. The next burst of events for a new customer fails the same way.', log: [['INFO', 'Application restarted'], ['ERROR', 'profile-syncFlow: DB:QUERY_EXECUTION Violation of PRIMARY KEY constraint PK_CUSTOMER_PROFILE']] },
      ],
      relapse: 9,
      back: [['INFO', 'Second replica of customer-profile-sync added for the sale'], ['ERROR', 'profile-syncFlow: DB:QUERY_EXECUTION Violation of PRIMARY KEY constraint PK_CUSTOMER_PROFILE (Msg 2627)']],
    },
    permanent: {
      file: 'src/main/mule/customer-profile-sync.xml',
      where: 'Anypoint Studio: the Database Update of profile-syncFlow',
      lang: 'xml',
      before: `<flow name="profile-syncFlow" maxConcurrency="8">
  <anypoint-mq:subscriber config-ref="Profile_MQ" destination="profile-events"/>
  <ee:transform doc:name="Event to profile row"/>
  <db:update config-ref="Customer_DB">
    <db:sql>MERGE dbo.CUSTOMER_PROFILE AS t
USING (SELECT :customerId AS customer_id, :email AS email, :tier AS tier) AS s
ON t.customer_id = s.customer_id
WHEN MATCHED THEN UPDATE SET email = s.email, tier = s.tier
WHEN NOT MATCHED THEN INSERT (customer_id, email, tier) VALUES (s.customer_id, s.email, s.tier);</db:sql>
    <db:input-parameters>#[{ customerId: payload.customerId, email: payload.email, tier: payload.tier }]</db:input-parameters>
  </db:update>
</flow>`,
      options: [
        {
          label: 'Add WITH (HOLDLOCK) to the MERGE target so the key range stays locked',
          ok: true,
          note: 'HOLDLOCK makes the MERGE take a range lock on the key it looked for, so a second MERGE for the same customer waits and then finds the row. It holds for each statement only, so 8 parallel threads keep working on different customers. It works across replicas too, because the lock is in the database.',
          after: `<flow name="profile-syncFlow" maxConcurrency="8">
  <anypoint-mq:subscriber config-ref="Profile_MQ" destination="profile-events"/>
  <ee:transform doc:name="Event to profile row"/>
  <db:update config-ref="Customer_DB">
    <db:sql>MERGE dbo.CUSTOMER_PROFILE WITH (HOLDLOCK) AS t
USING (SELECT :customerId AS customer_id, :email AS email, :tier AS tier) AS s
ON t.customer_id = s.customer_id
WHEN MATCHED THEN UPDATE SET email = s.email, tier = s.tier
WHEN NOT MATCHED THEN INSERT (customer_id, email, tier) VALUES (s.customer_id, s.email, s.tier);</db:sql>
    <db:input-parameters>#[{ customerId: payload.customerId, email: payload.email, tier: payload.tier }]</db:input-parameters>
  </db:update>
</flow>`,
        },
        {
          label: 'Catch Msg 2627 in On Error Continue and ignore it',
          ok: false,
          note: 'The failed event carries a change, such as a new email or tier, and it is thrown away. The profile keeps the older values, and nobody sees it.',
          after: `<flow name="profile-syncFlow" maxConcurrency="8">
  <anypoint-mq:subscriber config-ref="Profile_MQ" destination="profile-events"/>
  <ee:transform doc:name="Event to profile row"/>
  <db:update config-ref="Customer_DB"/>
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION">
      <logger level="DEBUG" message="duplicate key ignored"/>
    </on-error-continue>
  </error-handler>
</flow>`,
        },
        {
          label: 'Run SELECT first in a Choice router, then INSERT or UPDATE',
          ok: false,
          note: 'The SELECT and the INSERT are two calls, so two threads can still both see no row and both insert. It moves the race into the flow and adds a round trip.',
          after: `<flow name="profile-syncFlow" maxConcurrency="8">
  <anypoint-mq:subscriber config-ref="Profile_MQ" destination="profile-events"/>
  <db:select config-ref="Customer_DB"/>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <db:insert config-ref="Customer_DB"/>
    </when>
    <otherwise>
      <db:update config-ref="Customer_DB"/>
    </otherwise>
  </choice>
</flow>`,
        },
        {
          label: 'Wrap the MERGE in a Try scope with transactionalAction ALWAYS_BEGIN',
          ok: false,
          note: 'A single statement is already atomic. Under read committed the transaction takes no range lock, so both threads still read, find nothing and insert.',
          after: `<flow name="profile-syncFlow" maxConcurrency="8">
  <anypoint-mq:subscriber config-ref="Profile_MQ" destination="profile-events"/>
  <try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL">
    <db:update config-ref="Customer_DB"/>
  </try>
</flow>`,
        },
      ],
    },
    second: {
      title: 'An older change event overwrites a newer one',
      symptom: 'The duplicate key errors are gone. A few customers now show their old tier or email again some minutes after they changed it in the loyalty system.',
      error: 'No error: the tier and email of 20 customers are older than the last change event',
      log: [
        ['INFO', 'profile-syncFlow: thread MQ.worker-3 customer C-{n} tier GOLD (change 2) merged'],
        ['INFO', 'profile-syncFlow: thread MQ.worker-6 customer C-{n} tier SILVER (change 1) merged 6 ms later'],
        ['WARN', 'Reconciliation: 20 customers differ from the loyalty system, the stored change is older'],
      ],
      causes: [
        { label: 'HOLDLOCK keeps a range lock that blocks the newer update.', ok: false },
        { label: 'The loyalty system sends the changes with the wrong tier.', ok: false },
        { label: 'The pool is too small, so the second update is delayed.', ok: false },
        { label: 'Eight threads apply events of the same customer in parallel, and the MERGE has no check, so the event that finishes last wins even if it is older.', ok: true },
      ],
      fixWhere: 'src/main/mule/profile-merge.xml: the WHEN MATCHED branch of the MERGE and the event sequence in the transform',
      fix: [
        { label: 'Add a delay of 100 ms before the MERGE', ok: false, note: 'A delay does not order anything. The threads still finish in any order, and the throughput drops.' },
        { label: 'Set maxConcurrency to 1 on profile-syncFlow', ok: false, note: 'The order is kept, but the whole queue is processed one event at a time, and a second replica brings the race back.' },
        { label: 'Use On Error Continue and run the MERGE again', ok: false, note: 'There is no error, so the handler never runs.' },
        { label: 'Send a change sequence with each event and add WHEN MATCHED AND t.change_seq < s.change_seq to the UPDATE branch', ok: true, note: 'An older event finds a higher change_seq in the row and changes nothing, so the final value is the newest whichever thread finishes last. The 8 threads keep working.', log: [['INFO', 'profile-syncFlow: customer C-{n} change 1 skipped, row already at change 2']] },
      ],
      deployed: [['INFO', 'profile-syncFlow: MERGE with change_seq check live, 0 older events applied']],
      lesson: 'HOLDLOCK fixed who inserts. It does not fix the order in which changes are applied, which only mattered once all events were stored. With parallel threads, carry a sequence in the data and let the statement compare it.',
    },
    retest: [
      ['INFO', 'profile-syncFlow: CREATE and CHANGE for customer C-77120 arrive 4 ms apart on two threads'],
      ['DEBUG', 'profile-syncFlow: the second MERGE waited on the HOLDLOCK range, then took the WHEN MATCHED branch'],
      ['INFO', 'profile-syncFlow: 4,100 events in an hour, 0 duplicate key errors, 0 events lost'],
    ],
    cause: 'MERGE is not safe against itself. Two statements for the same new customer both look for the row, both find none, and both run the insert branch, so the second one fails on the primary key. On Error Continue then drops the event, which loses the change.',
    runbook: {
      quick: 'Set maxConcurrency to 1 so events are written one at a time, and replay the dropped events from the log.',
      permanent: 'Add WITH (HOLDLOCK) to the MERGE target, so the key range is locked during the statement, and stop dropping events in On Error Continue: send failures to a DLQ.',
      where: ['src/main/mule/customer-profile-sync.xml: the MERGE in profile-syncFlow', 'SQL Server: the error log for Msg 2627 and the primary key of CUSTOMER_PROFILE', 'Anypoint MQ: a DLQ for profile-events'],
      prevent: ['Rule: every MERGE that runs in parallel uses HOLDLOCK or a UPDLOCK, HOLDLOCK hint', 'Alert on any event dropped by On Error Continue']
    },
  },

  {
    id: 'sqlserver-varchar-nvarchar-scan',
    title: 'A String parameter turns an index seek into a scan',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: Query timeout expired (GET /orders/by-reference), plan shows CONVERT_IMPLICIT',
    symptom: 'The order lookup by reference takes 14 seconds in production and 40 ms in test, and the index on the column exists in both.',
    story:
      'order-lookup-api finds a Brightmart order by its customer reference, a column with an index. The lookup takes 40 ms in test, where the table has 8,000 rows, and 14 seconds in production, where it has 22 million.',
    app: 'order-lookup-api',
    flow: {
      name: 'get-order-by-referenceFlow',
      steps: [
        ['src', 'HTTP Listener', 'GET /orders/by-reference'],
        ['db', 'Database Select', 'WHERE customer_ref = :ref (String)'],
        ['map', 'Transform Message', 'rows to JSON'],
      ],
      handler: ['On Error Propagate', 'ANY: HTTP 500'],
    },
    failAt: 'db',
    metrics: [
      { id: 'slow', label: 'Lookups over 10 s', start: 6, broken: 4, patched: -2, fixed: -8 },
      { id: 'reads', label: 'Logical reads per lookup (thousands)', start: 600, broken: 40, patched: -60, fixed: -120, max: 900 },
    ],
    logs: {
      start: [
        ['ERROR', 'get-order-by-referenceFlow: DB:QUERY_EXECUTION Query timeout expired, GET /orders/by-reference?ref=BM-5530281'],
        ['WARN', 'Order_DB: 9 slow selects on ORDER_HEADER in the last minute'],
      ],
      broken: [
        ['INFO', 'get-order-by-referenceFlow: select by customer_ref took {n} ms, 22,104,300 rows scanned'],
        ['ERROR', 'get-order-by-referenceFlow: DB:QUERY_EXECUTION Query timeout expired'],
        ['WARN', 'Order_DB: Index Scan on IX_ORDER_HEADER_ref, CONVERT_IMPLICIT(nvarchar(4000), customer_ref)'],
      ],
      patched: [['INFO', 'get-order-by-referenceFlow: select by customer_ref took {n} ms (rows limited to the last 30 days)']],
      fixed: [['INFO', 'get-order-by-referenceFlow: select by customer_ref took 3 ms, Index Seek']],
    },
    evidence: [
      { title: 'Actual execution plan, test and production', text: 'test (8,000 rows)         Index Scan          cost 0.01   40 ms\nproduction (22 M rows)    Index Scan          cost 118    14,200 ms\n\nWarning on the plan: Type conversion in expression (CONVERT_IMPLICIT(nvarchar(20), [customer_ref], 0)) may affect "SeekPlan".\n\nIn both places the plan is a scan. Only the row count differs.' },
      { title: 'The column and the parameter', text: 'column   ORDER_HEADER.customer_ref   varchar(20)   index IX_ORDER_HEADER_ref\nparameter  @P0                       nvarchar(4000)\n\nnvarchar ranks higher than varchar, so SQL Server converts the column, not the parameter.' },
      { title: 'The flow in order-lookup-api.xml', text: `<flow name="get-order-by-referenceFlow">
  <http:listener config-ref="Api_Listener" path="/orders/by-reference"/>
  <db:select config-ref="Order_DB">
    <db:sql>SELECT order_id, status, total FROM ORDER_HEADER WHERE customer_ref = :ref</db:sql>
    <db:input-parameters>#[{ ref: attributes.queryParams.ref }]</db:input-parameters>
  </db:select>
  <ee:transform doc:name="Rows to JSON"/>
</flow>` },
    ],
    guide: {
      plain: {
        happened: 'The order lookup by reference takes 14 seconds in production and 40 ms in test. The column has an index in both places.',
        why: 'The driver sends the reference as nvarchar, but the column is varchar. SQL Server converts every value of the column to compare them, so it cannot use the index and reads all 22 million rows.',
        goal: 'Find the type mismatch, then change the file so the parameter is sent as varchar and the index is used.',
      },
      terms: [
        ['varchar and nvarchar', 'Two text types. nvarchar holds Unicode and ranks higher than varchar when SQL Server compares them.'],
        ['Implicit conversion', 'SQL Server changes the type of a value on its own to compare two types. On a column it stops the index from being used.'],
        ['Index seek', 'Jumping straight to the matching rows through an index. It is fast on any table size.'],
        ['Index scan', 'Reading the whole index or table from the start. It gets slower as the table grows.'],
        ['Parameter type', 'The database type that Mule sends for a query parameter. By default a String is sent as nvarchar.'],
      ],
      tools: [
        { id: 'plan', title: 'SQL Server: the plan in test and in production', relevant: true, text: 'test (8,000 rows)         Index Scan   40 ms\nproduction (22 M rows)    Index Scan   14,200 ms\nWarning: CONVERT_IMPLICIT(nvarchar(20), customer_ref) may affect SeekPlan', says: 'Both plans are scans, with a type conversion warning. Only the row count makes production slow.' },
        { id: 'types', title: 'SQL Server: the column and the parameter', relevant: true, text: 'ORDER_HEADER.customer_ref   varchar(20)   index IX_ORDER_HEADER_ref\nparameter @P0               nvarchar(4000)', says: 'The column and the parameter have different types, so SQL Server converts the column.' },
        { id: 'xml', title: 'The flow file order-lookup-api.xml', relevant: true, text: 'db:select  WHERE customer_ref = :ref\ninput-parameters  ref: attributes.queryParams.ref\nparameter-types  none', says: 'The parameter is a String and has no type, so the driver sends it as nvarchar.' },
        { id: 'stats', title: 'SQL Server: statistics of ORDER_HEADER', relevant: false, text: 'Statistics updated last night\nIndex IX_ORDER_HEADER_ref: not fragmented', says: 'The index and its statistics are healthy. The index is fine, but the query does not use it.' },
        { id: 'mem', title: 'SQL Server: memory', relevant: false, text: 'Buffer cache hit ratio: 99%\nMemory: no pressure', says: 'The server has enough memory. The scan reads data from cache, but it still reads too much.' },
        { id: 'net', title: 'Network between the app and SQL Server', relevant: false, text: 'Round trip: 1 ms\nPacket loss: 0%', says: 'The network is fine.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/order-lookup-api.xml. Change this: the select and its parameter in get-order-by-referenceFlow.',
          'Tell the Database connector that the parameter ref is a VARCHAR. Add a parameter-types block to the select.',
          '1. After the line <db:input-parameters>#[{ ref: attributes.queryParams.ref }]</db:input-parameters> add <db:parameter-types> 2. After the line <db:parameter-types> add <db:parameter-type key="ref" type="VARCHAR"/> 3. After the line <db:parameter-type key="ref" type="VARCHAR"/> add </db:parameter-types>',
        ],
        template: `<flow name="get-order-by-referenceFlow">
  <http:listener config-ref="Api_Listener" path="/orders/by-reference"/>
  <db:select config-ref="Order_DB">
    <db:sql>SELECT order_id, status, total FROM ORDER_HEADER WHERE customer_ref = :ref</db:sql>
    <db:input-parameters>#[{ ref: attributes.queryParams.ref }]</db:input-parameters>
    [[po|]]
      [[pt|]]
    [[pc|]]
  </db:select>
  <ee:transform doc:name="Rows to JSON"/>
</flow>`,
        pass: { po: '<db:parameter-types>', pt: '<db:parameter-type key="ref" type="VARCHAR"/>', pc: '</db:parameter-types>' },
        fields: {
          po: { accept: (v) => /^<db:parameter-types>$/.test(v), note: 'The parameter types need their own block. Open it with <db:parameter-types>.' },
          pt: { accept: (v) => /^<db:parameter-type\s+(?=[^>]*key\s*=\s*["']ref["'])(?=[^>]*type\s*=\s*["']VARCHAR["'])[^>]*\/>$/i.test(v), note: 'The parameter ref must be declared as VARCHAR, the same type as the column. NVARCHAR or no type still scans.' },
          pc: { accept: (v) => /^<\/db:parameter-types>$/.test(v), note: 'Close the block with </db:parameter-types>.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'get-order-by-referenceFlow: select by customer_ref took 14,180 ms, 22,104,300 rows scanned'],
          ['WARN', 'Order_DB: Index Scan on IX_ORDER_HEADER_ref, CONVERT_IMPLICIT(nvarchar(20), customer_ref)'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Limit the select to orders of the last 30 days with an extra condition', ok: true, note: 'The scan now reads the recent rows only, so the call returns in 1.5 seconds. Older orders cannot be found, and the scan grows with every month of orders again.', log: [['INFO', 'get-order-by-referenceFlow: select by customer_ref and created_at, 1,480 ms']] },
        { label: 'Raise the query timeout from 10 s to 60 s', ok: false, note: 'The scan still reads 22 million rows. Callers wait a minute, and the connections stay busy longer.', log: [['INFO', 'Order_DB queryTimeout 60 s'], ['WARN', 'get-order-by-referenceFlow: select by customer_ref took 14,200 ms']] },
        { label: 'Add a second index on customer_ref', ok: false, note: 'The new index has the same varchar column, so the implicit conversion makes it unusable too. It only adds work to every insert.', log: [['INFO', 'DBA: created IX_ORDER_HEADER_ref2 on customer_ref'], ['WARN', 'Order_DB: Index Scan on IX_ORDER_HEADER_ref2, CONVERT_IMPLICIT']] },
      ],
      relapse: 10,
      back: [['INFO', 'Support asks for a lookup of a 2023 order by reference'], ['ERROR', 'get-order-by-referenceFlow: DB:QUERY_EXECUTION Query timeout expired']],
    },
    permanent: {
      file: 'src/main/mule/order-lookup-api.xml',
      where: 'Anypoint Studio: the select and its parameter in get-order-by-referenceFlow',
      lang: 'xml',
      before: `<flow name="get-order-by-referenceFlow">
  <http:listener config-ref="Api_Listener" path="/orders/by-reference"/>
  <db:select config-ref="Order_DB">
    <db:sql>SELECT order_id, status, total FROM ORDER_HEADER WHERE customer_ref = :ref</db:sql>
    <db:input-parameters>#[{ ref: attributes.queryParams.ref }]</db:input-parameters>
  </db:select>
  <ee:transform doc:name="Rows to JSON"/>
</flow>`,
      options: [
        {
          label: 'Declare the parameter as VARCHAR with a type in input-parameters',
          ok: true,
          note: 'With the type set to VARCHAR the driver sends a varchar parameter, the comparison needs no conversion, and SQL Server does an Index Seek on the 22 million rows. The same applies to every select on a varchar column, so also set the type in the other flows. Check the plan for CONVERT_IMPLICIT after the change.',
          after: `<flow name="get-order-by-referenceFlow">
  <http:listener config-ref="Api_Listener" path="/orders/by-reference"/>
  <db:select config-ref="Order_DB">
    <db:sql>SELECT order_id, status, total FROM ORDER_HEADER WHERE customer_ref = :ref</db:sql>
    <db:input-parameters>#[{ ref: attributes.queryParams.ref }]</db:input-parameters>
    <db:parameter-types>
      <db:parameter-type key="ref" type="VARCHAR"/>
    </db:parameter-types>
  </db:select>
  <ee:transform doc:name="Rows to JSON"/>
</flow>`,
        },
        {
          label: 'Wrap the column in UPPER() in the where clause',
          ok: false,
          note: 'A function on the column makes the condition non searchable, so the scan stays. It also changes the match to ignore case.',
          after: `<db:select config-ref="Order_DB">
  <db:sql>SELECT order_id, status, total FROM ORDER_HEADER WHERE UPPER(customer_ref) = UPPER(:ref)</db:sql>
  <db:input-parameters>#[{ ref: attributes.queryParams.ref }]</db:input-parameters>
</db:select>`,
        },
        {
          label: 'Change the column to nvarchar(20) in production only',
          ok: false,
          note: 'It rewrites a 22 million row table and takes a long lock, and test and production now differ. Other readers, such as the reports, still send varchar and now get the conversion the other way.',
          after: `-- db/migrations: V61
ALTER TABLE dbo.ORDER_HEADER ALTER COLUMN customer_ref nvarchar(20) NOT NULL;`,
        },
        {
          label: 'Add OPTION (RECOMPILE) to the select',
          ok: false,
          note: 'A new plan is built on each call, but it is still a scan, because the conversion is the problem, not an old plan. Each call also pays the compile cost.',
          after: `<db:select config-ref="Order_DB">
  <db:sql>SELECT order_id, status, total FROM ORDER_HEADER WHERE customer_ref = :ref OPTION (RECOMPILE)</db:sql>
  <db:input-parameters>#[{ ref: attributes.queryParams.ref }]</db:input-parameters>
</db:select>`,
        },
      ],
    },
    second: {
      title: 'Other selects on varchar columns still scan with the same type conversion',
      symptom: 'The reference lookup takes 3 ms now. The order search and the shipment link lookup in the same app still take 12 to 20 seconds, and the plans show CONVERT_IMPLICIT again.',
      error: 'No error: Query Store shows two more statements with CONVERT_IMPLICIT and scans of 22 million rows',
      log: [
        ['INFO', 'get-order-by-referenceFlow: select by customer_ref took 3 ms, Index Seek'],
        ['WARN', 'search-ordersFlow: select by ship_ref took 14,800 ms, Index Scan, CONVERT_IMPLICIT(nvarchar(4000), ship_ref)'],
        ['WARN', 'link-shipmentFlow: select by po_number took 12,100 ms, Index Scan, CONVERT_IMPLICIT(nvarchar(4000), po_number)'],
      ],
      causes: [
        { label: 'The sendStringParametersAsUnicode default of the connection sends every String as nvarchar, and only one select was given a type.', ok: true },
        { label: 'The indexes on ship_ref and po_number are missing in production.', ok: false },
        { label: 'The two new selects use OPTION (RECOMPILE) and compile again for each call.', ok: false },
        { label: 'The statistics on ORDER_HEADER are old, so the plan chose a scan.', ok: false },
      ],
      fixWhere: 'src/main/mule/order-db-config.xml: the connection properties of Order_DB, after a check of the nvarchar columns',
      fix: [
        { label: 'Run UPDATE STATISTICS WITH FULLSCAN on ORDER_HEADER every night', ok: false, note: 'Statistics help the optimizer to choose between indexes. The conversion makes every index unusable, so the plan stays a scan.' },
        { label: 'Set sendStringParametersAsUnicode=false as a connection property of Order_DB, after checking that no WHERE compares an nvarchar column', ok: true, note: 'The driver sends every String as varchar for the whole connection, so all selects on varchar columns can use their index without a type on each parameter. An nvarchar column must get its own VARCHAR or NVARCHAR type.', log: [['INFO', 'Order_DB: sendStringParametersAsUnicode=false, search-ordersFlow Index Seek 4 ms']] },
        { label: 'Change the columns ship_ref and po_number to nvarchar', ok: false, note: 'It rewrites a table of 22 million rows with a long lock, and the other apps that send varchar get the conversion the other way round.' },
        { label: 'Raise queryTimeout of both selects to 60 seconds', ok: false, note: 'The scans finish after 15 seconds, so the API still answers late and the connections stay busy longer.' },
      ],
      deployed: [['INFO', 'Order_DB: connected with sendStringParametersAsUnicode=false']],
      lesson: 'The first fix cured one select. The default of the driver is the real cause, and it hits every select on a varchar column. After a fix like this, look for the same pattern in the rest of the app.',
    },
    retest: [
      ['INFO', 'get-order-by-referenceFlow: GET /orders/by-reference?ref=BM-5530281, parameter sent as varchar(20)'],
      ['DEBUG', 'Order_DB: plan Index Seek on IX_ORDER_HEADER_ref, no CONVERT_IMPLICIT, 4 logical reads'],
      ['INFO', 'get-order-by-referenceFlow: 200 in 3 ms on 22,104,300 rows'],
    ],
    cause: 'The driver sends a Mule String as nvarchar, and the column is varchar. SQL Server converts every row of the column to compare, so the index cannot be used and each lookup scans the table. Test has 8,000 rows, so the scan was fast there.',
    runbook: {
      quick: 'Add a date condition so the scan reads fewer rows, and warn support that old orders cannot be found until the fix.',
      permanent: 'Set the parameter type to VARCHAR in db:parameter-types for every select on a varchar column, and look for CONVERT_IMPLICIT warnings in the plans.',
      where: ['src/main/mule/order-lookup-api.xml: db:input-parameters of the select', 'SQL Server: the actual plan and the warnings on the select', 'sys.dm_exec_query_stats for the statements with the most logical reads'],
      prevent: ['Test with a copy of the production row count, not 8,000 rows', 'Query Store alert on plans that contain CONVERT_IMPLICIT']
    },
  },

  {
    id: 'sqlserver-bulk-one-bad-row',
    title: 'One bad row rolls back a whole bulk insert of 5,000',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: String or binary data would be truncated in table \'RETURN_LINE\', column \'reason_text\'. (Msg 8152)',
    symptom: 'Each night 2 or 3 chunks of 5,000 return lines are missing. The logs show Msg 8152, and the same lines fail again on the retry.',
    story:
      'returns-load reads the return lines that Bayline Carriers sends for Brightmart in a CSV file and stores them in RETURN_LINE in chunks of 5,000. Some nights whole chunks are missing, and the retries do not help.',
    app: 'returns-load',
    flow: {
      name: 'returns-loadFlow',
      steps: [
        ['src', 'File On New or Updated File', '/in/returns_*.csv'],
        ['map', 'Transform Message', 'CSV streamed to Java'],
        ['db', 'Database Bulk insert', '5,000 rows per call, until-successful x3'],
        ['mv', 'File Move', '/archive'],
      ],
      handler: ['On Error Propagate', 'ANY: the file stays in /in'],
    },
    failAt: 'db',
    metrics: [
      { id: 'lines', label: 'Return lines loaded (thousands)', start: 40, broken: 4, patched: 8, fixed: 22, max: 180 },
      { id: 'stuck', label: 'Good lines held back by bad ones', start: 5, broken: 5, patched: -2, fixed: -10 },
    ],
    logs: {
      start: [
        ['ERROR', 'returns-loadFlow: DB:QUERY_EXECUTION String or binary data would be truncated (Msg 8152), chunk 14 of 36'],
        ['WARN', 'returns-loadFlow: chunk 14 failed after 3 attempts, file returns_20261201.csv not archived'],
      ],
      broken: [
        ['INFO', 'returns-loadFlow: chunk {n} of 36 stored, 5000 rows'],
        ['ERROR', 'returns-loadFlow: DB:QUERY_EXECUTION String or binary data would be truncated (Msg 8152), chunk {n}'],
        ['WARN', 'returns-loadFlow: chunk {n} rolled back, 5000 rows not stored'],
      ],
      patched: [['INFO', 'returns-loadFlow: chunk {n} stored with reason_text cut to 100 characters']],
      fixed: [['INFO', 'returns-loadFlow: chunk {n} stored, 1 bad line sent to the returns-errors queue']],
    },
    evidence: [
      { title: 'The failed chunk and the data', text: 'chunk 14   rows 65,001 to 70,000   Msg 8152   rolled back\nline 67,338 carrier BAYLINE   reason_text length 141 (column allows 100)\n\nThe other 4,999 lines are valid. The statement is one unit, so none was stored.' },
      { title: 'Nights in the last week', text: 'night   chunks   failed   lines missing\nMon     36       2        10,000\nTue     34       0        0\nWed     38       3        15,000\nThu     35       1        5,000\n\nThe same bad lines come back each night, because the file is retried from the start.' },
      { title: 'The flow in returns-load.xml', text: `<flow name="returns-loadFlow">
  <file:listener config-ref="Share_File" directory="/in" autoDelete="false"/>
  <ee:transform doc:name="CSV to Java"/>
  <foreach batchSize="5000">
    <until-successful maxRetries="3" millisBetweenRetries="2000">
      <db:bulk-insert config-ref="Returns_DB">
        <db:sql>INSERT INTO RETURN_LINE (order_id, sku, qty, reason_text)
VALUES (:order_id, :sku, :qty, :reason_text)</db:sql>
        <db:bulk-input-parameters>#[payload]</db:bulk-input-parameters>
      </db:bulk-insert>
    </until-successful>
  </foreach>
</flow>` },
    ],
    guide: {
      plain: {
        happened: 'Each night 2 or 3 chunks of 5,000 return lines are missing. The log shows a truncation error, and the same lines fail again on the retry.',
        why: 'One line has a reason text of 141 characters, but the column holds 100. SQL Server fails the whole bulk statement for that one row, so the other 4,999 good lines are rolled back with it. Trying again changes nothing.',
        goal: 'Find why the retry never helps, then change the file so a failed chunk is stored row by row and each bad row goes to an error queue.',
      },
      terms: [
        ['Bulk insert', 'One statement that stores many rows. It is one unit: if one row fails, none is stored.'],
        ['Msg 8152', 'The SQL Server error that says a value is too long for its column.'],
        ['Rollback', 'Undoing all the changes of a transaction because one step failed.'],
        ['Error queue', 'A queue where the bad rows are sent, so a person can look at them later without stopping the load.'],
        ['On Error Continue', 'A Mule handler that catches an error and lets the flow go on with the next step.'],
      ],
      tools: [
        { id: 'chunk', title: 'The failed chunk and its data', relevant: true, text: 'chunk 14   rows 65,001 to 70,000   Msg 8152   rolled back\nline 67,338  carrier BAYLINE  reason_text length 141 (column allows 100)\nThe other 4,999 lines are valid.', says: 'One bad line makes the whole chunk fail. The good lines never get stored.' },
        { id: 'nights', title: 'The failed chunks of the last nights', relevant: true, text: 'night  chunks  failed  lines missing\nMon    36      2       10,000\nWed    38      3       15,000\nThu    35      1       5,000', says: 'The same bad lines come back every night, because the whole file is tried again from the start.' },
        { id: 'xml', title: 'The flow file returns-load.xml', relevant: true, text: 'foreach batchSize 5000\n  until-successful 3 tries\n    db:bulk-insert RETURN_LINE', says: 'The retry runs the same chunk again and fails the same way. No handler sorts out the bad row.' },
        { id: 'csv', title: 'The input file on the file share', relevant: false, text: 'returns_20261201.csv   36 chunks of 5,000 rows\nFormat: valid CSV, all columns present', says: 'The file is well formed. Only one value is too long.' },
        { id: 'sqlres', title: 'SQL Server: disk and log space', relevant: false, text: 'Data file: 58% free\nLog file: 74% free', says: 'The database has room. This is not a space problem.' },
        { id: 'worker', title: 'Runtime Manager: returns-load', relevant: false, text: '1 vCore, heap 47%, CPU 20%\nRestarts: 0', says: 'The worker is healthy.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/returns-load.xml. Change this: the For Each and the error handler of returns-loadFlow.',
          'Replace the retry with a Try. When the chunk fails, insert its rows one by one, and send a row that still fails to an error queue.',
          '1. Replace <until-successful maxRetries="3" millisBetweenRetries="2000"> with <try> 2. After the line </db:bulk-insert> add <error-handler> <on-error-continue type="DB:QUERY_EXECUTION"> <foreach> <try> <db:insert config-ref="Returns_DB"> <db:sql>INSERT INTO RETURN_LINE (order_id, sku, qty, reason_text) VALUES (:order_id, :sku, :qty, :reason_text)</db:sql> <db:input-parameters>#[payload]</db:input-parameters> </db:insert> <error-handler> <on-error-continue type="DB:QUERY_EXECUTION"> 3. After the line <error-handler> <on-error-continue type="DB:QUERY_EXECUTION"> <foreach> <try> <db:insert config-ref="Returns_DB"> <db:sql>INSERT INTO RETURN_LINE (order_id, sku, qty, reason_text) VALUES (:order_id, :sku, :qty, :reason_text)</db:sql> <db:input-parameters>#[payload]</db:input-parameters> </db:insert> <error-handler> <on-error-continue type="DB:QUERY_EXECUTION"> add <anypoint-mq:publish config-ref="Returns_MQ" destination="returns-errors"/> 4. Replace </until-successful> with </on-error-continue> </error-handler> </try> </foreach> </on-error-continue> </error-handler> </try>',
        ],
        template: `<flow name="returns-loadFlow">
  <file:listener config-ref="Share_File" directory="/in" autoDelete="false"/>
  <ee:transform doc:name="CSV to Java"/>
  <foreach batchSize="5000">
    [[top|<until-successful maxRetries="3" millisBetweenRetries="2000">]]
      <db:bulk-insert config-ref="Returns_DB">
        <db:sql>INSERT INTO RETURN_LINE (order_id, sku, qty, reason_text)
VALUES (:order_id, :sku, :qty, :reason_text)</db:sql>
        <db:bulk-input-parameters>#[payload]</db:bulk-input-parameters>
      </db:bulk-insert>
      [[h1|]]
      [[h2|]]
      [[h3|</until-successful>]]
  </foreach>
</flow>`,
        pass: { top: '<try>', h1: '<error-handler> <on-error-continue type="DB:QUERY_EXECUTION"> <foreach> <try> <db:insert config-ref="Returns_DB"> <db:sql>INSERT INTO RETURN_LINE (order_id, sku, qty, reason_text) VALUES (:order_id, :sku, :qty, :reason_text)</db:sql> <db:input-parameters>#[payload]</db:input-parameters> </db:insert> <error-handler> <on-error-continue type="DB:QUERY_EXECUTION">', h2: '<anypoint-mq:publish config-ref="Returns_MQ" destination="returns-errors"/>', h3: '</on-error-continue> </error-handler> </try> </foreach> </on-error-continue> </error-handler> </try>' },
        fields: {
          top: { accept: (v) => /^<try>$/.test(v), note: 'The retry still runs the same chunk again. Use a Try, so an error can be handled.' },
          h1: { accept: (v) => (v.match(/<on-error-continue\b/g) || []).length === 2 && /<foreach>/.test(v) && /<db:insert\b/.test(v) && /INSERT\s+INTO\s+RETURN_LINE/i.test(v) && /<error-handler>/.test(v), note: 'When the chunk fails, the rows must be stored one by one. You need On Error Continue, a For Each, a single insert, and an inner handler for a row that fails.' },
          h2: { accept: (v) => /<anypoint-mq:publish\b/.test(v) && /destination\s*=\s*["']returns-errors["']/.test(v), note: 'A bad row must be sent to the returns-errors queue, so it is kept and the load goes on.' },
          h3: { accept: (v) => (v.match(/<\/on-error-continue>/g) || []).length === 2 && (v.match(/<\/error-handler>/g) || []).length === 2 && (v.match(/<\/try>/g) || []).length === 2 && /<\/foreach>/.test(v), note: 'The closing tags do not match what you opened. Close both handlers, the inner Try, the For Each and the outer Try.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'returns-loadFlow: DB:QUERY_EXECUTION String or binary data would be truncated (Msg 8152), chunk 14'],
          ['WARN', 'returns-loadFlow: chunk 14 rolled back, 5000 rows not stored, no row sent to the error queue'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Cut reason_text to 100 characters in the Transform Message', ok: true, note: 'No row is too long any more, so no chunk fails. The end of the carrier reason is lost, and any other bad value, such as a letter in a number, still fails the chunk.', log: [['INFO', 'returns-loadFlow: reason_text limited to 100 characters, chunk 14 stored']] },
        { label: 'Raise maxRetries of until-successful from 3 to 10', ok: false, note: 'The same data fails the same way every time. The retries only keep the file busy longer.', log: [['INFO', 'until-successful maxRetries 10'], ['ERROR', 'returns-loadFlow: DB:QUERY_EXECUTION String or binary data would be truncated (Msg 8152)']] },
        { label: 'Make the chunk smaller with batchSize 500', ok: false, note: 'A bad line now holds back 499 lines in place of 4,999, but it still stops the chunk and the flow.', log: [['INFO', 'foreach batchSize 500'], ['ERROR', 'returns-loadFlow: chunk 140 failed, 499 lines held back']] },
      ],
      relapse: 9,
      back: [['INFO', 'returns-loadFlow: a carrier file with a quantity of "n/a"'], ['ERROR', 'returns-loadFlow: DB:QUERY_EXECUTION Error converting data type varchar to int, chunk 22 rolled back']],
    },
    permanent: {
      file: 'src/main/mule/returns-load.xml',
      where: 'Anypoint Studio: the For Each and the error handler of returns-loadFlow',
      lang: 'xml',
      before: `<flow name="returns-loadFlow">
  <file:listener config-ref="Share_File" directory="/in" autoDelete="false"/>
  <ee:transform doc:name="CSV to Java"/>
  <foreach batchSize="5000">
    <until-successful maxRetries="3" millisBetweenRetries="2000">
      <db:bulk-insert config-ref="Returns_DB">
        <db:sql>INSERT INTO RETURN_LINE (order_id, sku, qty, reason_text)
VALUES (:order_id, :sku, :qty, :reason_text)</db:sql>
        <db:bulk-input-parameters>#[payload]</db:bulk-input-parameters>
      </db:bulk-insert>
    </until-successful>
  </foreach>
</flow>`,
      options: [
        {
          label: 'On a chunk failure, insert its rows one by one and send each bad row to a DLQ',
          ok: true,
          note: 'The fast bulk path stays for the 99.9% of chunks that are fine. A failed chunk is replayed row by row inside its own error handler, so the 4,999 good lines are stored and the single bad line goes to the returns-errors queue with the error text. The file is archived, and the carrier gets the list of bad lines to correct.',
          after: `<flow name="returns-loadFlow">
  <file:listener config-ref="Share_File" directory="/in" autoDelete="false"/>
  <ee:transform doc:name="CSV to Java"/>
  <foreach batchSize="5000">
    <try>
      <db:bulk-insert config-ref="Returns_DB">
        <db:sql>INSERT INTO RETURN_LINE (order_id, sku, qty, reason_text)
VALUES (:order_id, :sku, :qty, :reason_text)</db:sql>
        <db:bulk-input-parameters>#[payload]</db:bulk-input-parameters>
      </db:bulk-insert>
      <error-handler>
        <on-error-continue type="DB:QUERY_EXECUTION">
          <foreach>
            <try>
              <db:insert config-ref="Returns_DB">
                <db:sql>INSERT INTO RETURN_LINE (order_id, sku, qty, reason_text)
VALUES (:order_id, :sku, :qty, :reason_text)</db:sql>
                <db:input-parameters>#[payload]</db:input-parameters>
              </db:insert>
              <error-handler>
                <on-error-continue type="DB:QUERY_EXECUTION">
                  <anypoint-mq:publish config-ref="Returns_MQ" destination="returns-errors"/>
                </on-error-continue>
              </error-handler>
            </try>
          </foreach>
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>
</flow>`,
        },
        {
          label: 'Switch the column to varchar(max) so nothing is too long',
          ok: false,
          note: 'It hides this one value. Other bad data, such as a bad number or date, still fails the chunk, and a varchar(max) column is stored and indexed differently, which a report may not expect.',
          after: `-- db/migrations: V62
ALTER TABLE dbo.RETURN_LINE ALTER COLUMN reason_text varchar(max) NULL;`,
        },
        {
          label: 'Set the Database connection to ignore errors in the bulk insert',
          ok: false,
          note: 'There is no such setting for a bulk statement: the driver returns one error for the whole batch. A flow that is told to ignore it would store nothing and log nothing.',
          after: `<db:bulk-insert config-ref="Returns_DB">
  <!-- no connector option stores the valid rows of a failed batch -->
  <db:sql>INSERT INTO RETURN_LINE (order_id, sku, qty, reason_text)
VALUES (:order_id, :sku, :qty, :reason_text)</db:sql>
</db:bulk-insert>`,
        },
        {
          label: 'Wrap the foreach in one Try scope that rolls back the whole file on any error',
          ok: false,
          note: 'One bad line now rolls back the 180,000 lines of the file, and the same line fails the file every night.',
          after: `<try transactionalAction="ALWAYS_BEGIN" transactionType="LOCAL">
  <foreach batchSize="5000">
    <db:bulk-insert config-ref="Returns_DB"/>
  </foreach>
</try>`,
        },
      ],
    },
    second: {
      title: 'A file with every line wrong replays 180,000 rows one by one',
      symptom: 'One carrier sent a file with the columns in the wrong order. Every chunk failed, the flow replayed each row, and the load ran for 5 hours and put 170,000 messages in the returns-errors queue.',
      error: 'No error: 36 chunks failed and 179,400 lines went to returns-errors one at a time',
      log: [
        ['WARN', 'returns-loadFlow: chunk 1 failed with Msg 245 (Conversion failed), replaying 5000 rows one by one'],
        ['INFO', 'returns-loadFlow: chunk 1 replayed, 5000 of 5000 lines sent to returns-errors'],
        ['WARN', 'Anypoint MQ: returns-errors holds 179,400 messages, the load has run for 4 h 52 min'],
      ],
      causes: [
        { label: 'The returns-errors queue is too small, so the publish is slow.', ok: false },
        { label: 'The bulk insert is slower than before because of the new index.', ok: false },
        { label: 'The replay has no limit, so a file where every line is bad is replayed row by row and sent to the queue line by line.', ok: true },
        { label: 'The carrier sent the file twice, so the lines are doubled.', ok: false },
      ],
      fixWhere: 'src/main/mule/returns-reject-file.xml: the error handler of the For Each, with a counter of bad lines and a rejected folder',
      fix: [
        { label: 'Raise batchSize from 5000 to 20000 so there are fewer chunks to replay', ok: false, note: 'A failed chunk is then replayed with 20,000 single inserts, so the load is as slow and the message count is the same.' },
        { label: 'Run the replay of each chunk in an Async scope to be faster', ok: false, note: 'The inserts run unchecked in parallel, errors are lost, and the pool is used up by 5,000 tasks per chunk.' },
        { label: 'Count the bad lines in a variable, and when more than 50 lines of the first 3 chunks are bad, raise APP:FILE_REJECTED and move the file to /rejected', ok: true, note: 'A wrong file is stopped after a few seconds and sent back to the carrier as a whole, and a normal file with one or two bad lines still goes through the row by row replay.', log: [['WARN', 'returns-loadFlow: 14,820 bad lines in 3 chunks, file moved to /rejected']] },
        { label: 'Remove the row by row replay again and nack the file on the first failed chunk', ok: false, note: 'It stops the flood, and the 4,999 good lines of a normal file with one bad line are held back again.' },
      ],
      deployed: [['WARN', 'returns-loadFlow: file returns_20261203.csv rejected after 3 chunks, moved to /rejected']],
      lesson: 'The replay path is made for a few bad lines and has no idea when the whole file is wrong. Every error path that does extra work needs a limit that tells it to stop.',
    },
    retest: [
      ['INFO', 'returns-loadFlow: chunk 14 failed with Msg 8152, replaying 5000 rows one by one'],
      ['DEBUG', 'returns-loadFlow: 4999 rows stored, line 67338 sent to returns-errors'],
      ['INFO', 'returns-loadFlow: file returns_20261201.csv archived, 1 bad line for Bayline Carriers'],
    ],
    cause: 'A bulk insert is one statement, so a single value that is too long fails all 5,000 rows of the chunk. Retrying cannot help because the data is the same, and the flow has no path that separates the bad line from the good ones.',
    runbook: {
      quick: 'Cut the long value in the transform so the chunks pass, and keep the original in the file for the carrier.',
      permanent: 'Keep the bulk insert, and in its error handler replay the failed chunk row by row. Send each bad row to a DLQ with the error text, and archive the file.',
      where: ['src/main/mule/returns-load.xml: the For Each and its error handler', 'Anypoint MQ: the returns-errors queue and its alert', 'SQL Server: column sizes of RETURN_LINE against the carrier specification'],
      prevent: ['Validate length and type in the Transform Message before the insert', 'Alert when more than 0.1% of lines in a file go to the DLQ']
    },
  },

  {
    id: 'sqlserver-datetime-watermark-gap',
    title: 'The poller watermark skips rows written in the same instant',
    severity: 'P2',
    error: 'No error: the flow succeeds and some changed rows are never picked up',
    symptom: 'Finance finds 40 to 60 price changes a day in PRICE_CHANGE that never reached the stores. The poller shows no error.',
    story:
      'price-change-poller reads new rows from PRICE_CHANGE, sends them to the stores and remembers how far it has read. Finance finds 40 to 60 price changes a day that never reached the stores, and the poller logs no error.',
    app: 'price-change-poller',
    flow: {
      name: 'price-pollFlow',
      steps: [
        ['src', 'Scheduler', 'every 10 s'],
        ['wm', 'Object Store Retrieve', 'watermark price.last'],
        ['db', 'Database Select', 'WHERE changed_at > :wm'],
        ['pub', 'Anypoint MQ Publish', 'price-changes'],
        ['set', 'Object Store Store', 'watermark = max(changed_at)'],
      ],
      handler: ['On Error Propagate', 'ANY: watermark unchanged'],
    },
    failAt: 'db',
    metrics: [
      { id: 'missed', label: 'Price changes never sent', start: 40, broken: 4, patched: -3, fixed: -10 },
      { id: 'stores', label: 'Stores with a wrong price', start: 12, broken: 2, patched: -2, fixed: -6 },
    ],
    logs: {
      start: [
        ['WARN', 'price-pollFlow: 0 rows after watermark 2026-11-02T02:14:09.310, 47 changes since midnight not seen'],
        ['WARN', 'Reconciliation: 53 PRICE_CHANGE rows are older than the watermark and not sent'],
      ],
      broken: [
        ['INFO', 'price-pollFlow: {n} rows after the watermark sent to price-changes'],
        ['WARN', 'price-pollFlow: row inserted with changed_at equal to the watermark, skipped'],
        ['INFO', 'price-pollFlow: new watermark stored'],
      ],
      patched: [['INFO', 'price-pollFlow: watermark set back 5 s, {n} rows sent, 12 of them already sent before']],
      fixed: [['INFO', 'price-pollFlow: {n} rows with change_seq above the watermark sent, none skipped']],
    },
    evidence: [
      { title: 'The skipped rows in PRICE_CHANGE', text: 'change_id  changed_at                 sent\n88120      2026-11-02 02:14:09.310   yes\n88121      2026-11-02 02:14:09.310   NO   (same DATETIME value as 88120, inserted 2 ms later)\n88122      2026-11-02 02:14:09.313   yes\n\nThe poller read at 02:14:09.311 and stored 09.310 as the watermark. Row 88121 is not greater than it.' },
      { title: 'The column', text: 'changed_at   datetime   (accuracy 3.33 ms: .310, .313, .317)\n\nTwo rows 1 ms apart can have the same value. Under load the loader writes 300 rows a second.' },
      { title: 'The flow in price-change-poller.xml', text: `<flow name="price-pollFlow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="10" timeUnit="SECONDS"/></scheduling-strategy>
  </scheduler>
  <os:retrieve key="price.last" objectStore="Poller_Store">
    <os:default-value>#[|2026-01-01T00:00:00|]</os:default-value>
  </os:retrieve>
  <db:select config-ref="Price_DB">
    <db:sql>SELECT change_id, sku, new_price, changed_at FROM PRICE_CHANGE
WHERE changed_at > :wm ORDER BY changed_at</db:sql>
    <db:input-parameters>#[{ wm: payload }]</db:input-parameters>
  </db:select>
  <anypoint-mq:publish config-ref="Price_MQ" destination="price-changes"/>
  <os:store key="price.last" objectStore="Poller_Store">
    <os:value>#[max(payload.changed_at)]</os:value>
  </os:store>
</flow>` },
    ],
    guide: {
      plain: {
        happened: 'Finance finds 40 to 60 price changes a day that never reached the stores. The poller shows no error.',
        why: 'The poller remembers the biggest changed_at it has seen and reads rows with a larger time. A row saved in the same instant as that time is not larger, so it is skipped for ever.',
        goal: 'Find why a row can be skipped, then change the file so the poller remembers an ever growing row number instead of a time.',
      },
      terms: [
        ['Watermark', 'The value the poller stores to remember how far it has read. The next run starts after it.'],
        ['DATETIME', 'A SQL Server date and time type that rounds to steps of about 3 ms, so two rows can have the same value.'],
        ['IDENTITY', 'A column that SQL Server fills with a number that grows by one for each new row.'],
        ['Object Store', 'A small key and value storage of Mule. It keeps the watermark between runs.'],
        ['Poller', 'A flow that asks the database every few seconds for rows that are new.'],
      ],
      tools: [
        { id: 'rows', title: 'SQL Server: the skipped rows of PRICE_CHANGE', relevant: true, text: 'change_id  changed_at                sent\n88120      2026-11-02 02:14:09.310   yes\n88121      2026-11-02 02:14:09.310   NO   (same value as 88120)\n88122      2026-11-02 02:14:09.313   yes', says: 'Row 88121 has the same time as the watermark. It is not greater than it, so it was never sent.' },
        { id: 'col', title: 'SQL Server: the column changed_at', relevant: true, text: 'changed_at   datetime   (accuracy 3.33 ms: .310, .313, .317)\nThe loader writes about 300 rows a second under load', says: 'Several rows can get the same time value. A time is not a safe place to resume from.' },
        { id: 'xml', title: 'The flow file price-change-poller.xml', relevant: true, text: 'os:retrieve  key price.last\ndb:select    WHERE changed_at > :wm ORDER BY changed_at\nos:store     key price.last = max(changed_at)', says: 'The watermark is the largest time. The next read uses a strict greater than.' },
        { id: 'mq', title: 'Anypoint MQ: the price-changes queue', relevant: false, text: 'Consumers: 12 stores connected\nMessages waiting: 0\nDead letter queue: 0', says: 'Everything that is sent is received. The lost rows are never sent at all.' },
        { id: 'sqlres', title: 'SQL Server: CPU and disk', relevant: false, text: 'CPU 16%\nDisk latency 3 ms', says: 'The database is healthy.' },
        { id: 'worker', title: 'Runtime Manager: price-change-poller', relevant: false, text: '1 vCore, heap 33%, CPU 6%\nRestarts: 0\nScheduler: every 10 seconds, no missed run', says: 'The poller runs on time and does not crash.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/price-change-poller.xml. Change this: the select and the Object Store Store of price-pollFlow.',
          'Use change_id, a number that grows by one for every new row, as the watermark. Store it under a new key, and start at 0.',
          '1. In <os:retrieve>, replace price.last with price.lastId 2. In <os:retrieve>, replace /> with > <os:default-value>#[0]</os:default-value> </os:retrieve> 3. In <db:sql>, replace WHERE changed_at > :wm ORDER BY changed_at with WHERE change_id > :lastId ORDER BY change_id 4. In <db:input-parameters>, replace wm with lastId 5. In <os:store>, replace price.last with price.lastId 6. In <os:value>, replace changed_at with change_id',
        ],
        template: `<flow name="price-pollFlow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="[[fr|10]]" timeUnit="SECONDS"/></scheduling-strategy>
  </scheduler>
  <os:retrieve key="[[rk|price.last]]" objectStore="Poller_Store"[[rd|/>]]
  <db:select config-ref="Price_DB">
    <db:sql>SELECT change_id, sku, new_price, changed_at FROM PRICE_CHANGE
[[where|WHERE changed_at > :wm ORDER BY changed_at]]</db:sql>
    <db:input-parameters>#[{ [[wm|wm]]: payload }]</db:input-parameters>
  </db:select>
  <anypoint-mq:publish config-ref="Price_MQ" destination="price-changes"/>
  <os:store key="[[sk|price.last]]" objectStore="Poller_Store">
    <os:value>#[max(payload.[[mx|changed_at]])]</os:value>
  </os:store>
</flow>`,
        pass: { rk: 'price.lastId', rd: '> <os:default-value>#[0]</os:default-value> </os:retrieve>', where: 'WHERE change_id > :lastId ORDER BY change_id', wm: 'lastId', sk: 'price.lastId', mx: 'change_id' },
        fields: {
          fr: { accept: (v) => /^([5-9]|[1-5]\d|60)$/.test(v), note: 'Keep the poll between 5 and 60 seconds. A very short pause would load the database for no gain.' },
          rk: { accept: (v) => /^price\.lastId$/.test(v), note: 'Read the watermark under a new key, price.lastId. The old key holds a time, which is not a valid row number.' },
          rd: { accept: (v) => /^>\s*<os:default-value>\s*#\[\s*0\s*\]\s*<\/os:default-value>\s*<\/os:retrieve>$/.test(v), note: 'The first run has no stored value. Give the retrieve a default value of 0.' },
          where: { accept: (v) => /^WHERE\s+change_id\s*>\s*:lastId\s+ORDER\s+BY\s+change_id$/i.test(v), note: 'The select still compares a time. Compare change_id with :lastId and order by change_id.' },
          wm: { accept: (v) => /^lastId$/.test(v), note: 'The parameter name must match the one in the SQL: lastId.' },
          sk: { accept: (v) => /^price\.lastId$/.test(v), note: 'Store the watermark under the same key you read it from: price.lastId.' },
          mx: { accept: (v) => /^change_id$/.test(v), note: 'Store the largest change_id, not the largest time.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'price-pollFlow: row inserted with changed_at equal to the watermark, skipped'],
          ['WARN', 'Reconciliation: 49 PRICE_CHANGE rows are older than the watermark and not sent'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Read from watermark minus 5 seconds and let the stores ignore repeats', ok: true, note: 'Rows written after the poll fall inside the 5 second overlap and are sent on the next run. Some rows are sent twice, so the stores must ignore a repeat. A row delayed by more than 5 seconds is still lost.', log: [['INFO', 'price-pollFlow: where changed_at > watermark minus 5 s'], ['INFO', 'price-pollFlow: 12 rows sent again, 3 new']] },
        { label: 'Poll every 60 seconds instead of every 10', ok: false, note: 'Fewer polls mean fewer chances for the loader to write at the same instant as a read, but the gap is still there and prices reach the stores later.', log: [['INFO', 'Scheduler frequency 60 s'], ['WARN', 'price-pollFlow: row inserted with changed_at equal to the watermark, skipped']] },
        { label: 'Truncate the stored watermark to whole seconds', ok: false, note: 'The condition now compares to a smaller value, so the rows of that second repeat, but the rows written after the next poll within that second are skipped the same way.', log: [['INFO', 'Watermark rounded to seconds'], ['WARN', 'price-pollFlow: row skipped at the second boundary']] },
      ],
      relapse: 10,
      back: [['INFO', 'Loader delayed 8 s by a lock on PRICE_CHANGE, then wrote 120 rows'], ['WARN', 'price-pollFlow: 120 rows older than the watermark minus 5 s, not sent']],
    },
    permanent: {
      file: 'src/main/mule/price-change-poller.xml',
      where: 'Anypoint Studio: the select and the Object Store Store of price-pollFlow',
      lang: 'xml',
      before: `<flow name="price-pollFlow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="10" timeUnit="SECONDS"/></scheduling-strategy>
  </scheduler>
  <os:retrieve key="price.last" objectStore="Poller_Store"/>
  <db:select config-ref="Price_DB">
    <db:sql>SELECT change_id, sku, new_price, changed_at FROM PRICE_CHANGE
WHERE changed_at > :wm ORDER BY changed_at</db:sql>
    <db:input-parameters>#[{ wm: payload }]</db:input-parameters>
  </db:select>
  <anypoint-mq:publish config-ref="Price_MQ" destination="price-changes"/>
  <os:store key="price.last" objectStore="Poller_Store">
    <os:value>#[max(payload.changed_at)]</os:value>
  </os:store>
</flow>`,
      options: [
        {
          label: 'Use an ever growing change_id (IDENTITY) as the watermark, not a time',
          ok: true,
          note: 'The id is unique and grows with each insert, so two rows never share a value and a later row is always greater than the watermark. The column has a primary key index, so the select is a seek. The one case to watch is a long open transaction: an id taken early can commit after a later one, so read only below the lowest open id or keep a small overlap.',
          after: `<flow name="price-pollFlow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="10" timeUnit="SECONDS"/></scheduling-strategy>
  </scheduler>
  <os:retrieve key="price.lastId" objectStore="Poller_Store">
    <os:default-value>#[0]</os:default-value>
  </os:retrieve>
  <db:select config-ref="Price_DB">
    <db:sql>SELECT change_id, sku, new_price, changed_at FROM PRICE_CHANGE
WHERE change_id > :lastId ORDER BY change_id</db:sql>
    <db:input-parameters>#[{ lastId: payload }]</db:input-parameters>
  </db:select>
  <anypoint-mq:publish config-ref="Price_MQ" destination="price-changes"/>
  <os:store key="price.lastId" objectStore="Poller_Store">
    <os:value>#[max(payload.change_id)]</os:value>
  </os:store>
</flow>`,
        },
        {
          label: 'Change the condition to changed_at >= :wm',
          ok: false,
          note: 'Rows with the same value as the watermark are read again, but a row written after the poll with that value is still found only once the next poll runs, and every poll now returns the last rows again. The stores see repeats on every run.',
          after: `<db:select config-ref="Price_DB">
  <db:sql>SELECT change_id, sku, new_price, changed_at FROM PRICE_CHANGE
WHERE changed_at >= :wm ORDER BY changed_at</db:sql>
  <db:input-parameters>#[{ wm: payload }]</db:input-parameters>
</db:select>`,
        },
        {
          label: 'Store the time of the poll (now()) as the watermark',
          ok: false,
          note: 'The clock of the Mule worker is not the clock of the database, and a row still in a transaction at the poll time is committed after it with an older changed_at. It is skipped.',
          after: `<os:store key="price.last" objectStore="Poller_Store">
  <os:value>#[now()]</os:value>
</os:store>`,
        },
        {
          label: 'Set maxConcurrency to 1 on the loader to avoid same time writes',
          ok: false,
          note: 'The loader is another application and one thread can still write two rows within 3.33 ms. The values still match.',
          after: `<!-- price-loader.xml -->
<flow name="price-loadFlow" maxConcurrency="1"/>`,
        },
      ],
    },
    second: {
      title: 'A long transaction commits a lower id after the poller has read past it',
      symptom: 'The time gaps are closed. Now 8 to 12 price changes a day are skipped when the loader keeps a transaction open and commits it a few seconds later.',
      error: 'No error: rows with a change_id below the watermark appear after the poll and are never read',
      log: [
        ['INFO', 'price-pollFlow: select change_id > 88126 returned 88128 to 88130, watermark now 88130'],
        ['DEBUG', 'price-loaderFlow: transaction of change 88127 committed 4 s after 88130'],
        ['WARN', 'Reconciliation: 11 rows with change_id below the watermark were not sent'],
      ],
      causes: [
        { label: 'IDENTITY values are reused after a rollback, so ids repeat.', ok: false },
        { label: 'An id is taken when the row is inserted and not when it commits, so a row with a lower id can become visible after a higher one was read.', ok: true },
        { label: 'The poller reads the rows too early and must wait a second after the commit.', ok: false },
        { label: 'The Object Store stores the watermark of the previous run.', ok: false },
      ],
      fixWhere: 'src/main/mule/price-poll-select.xml: the select, and a rowversion column on PRICE_CHANGE from a migration',
      fix: [
        { label: 'Add a rowversion column and select only rows with a rowversion below MIN_ACTIVE_ROWVERSION(), storing the largest rowversion read as the watermark', ok: true, note: 'No row can still be in an open transaction below that limit, so a row is never committed behind the watermark. The poller reads later rows on the next run.', log: [['INFO', 'price-pollFlow: 3 rows read below MIN_ACTIVE_ROWVERSION, 2 left for the next run']] },
        { label: 'Read from the watermark minus 1000 ids on every poll and let the stores ignore repeats', ok: false, note: 'The overlap covers short delays, but a transaction open for longer than the overlap still loses rows, and every poll now sends 1000 repeats.' },
        { label: 'Poll every 1 second', ok: false, note: 'The window gets smaller but does not close. A transaction that commits after the poll is still skipped.' },
        { label: 'Add WITH (NOLOCK) to the select', ok: false, note: 'NOLOCK reads rows that are not committed and may roll back, so the stores could get prices that never existed.' },
      ],
      deployed: [['INFO', 'price-pollFlow: rowversion watermark live, 0 rows skipped, reconciliation difference 0']],
      lesson: 'An IDENTITY id grows with the insert and not with the commit, so it only looked safe. When rows can commit late, the watermark must stay behind the oldest open transaction.',
    },
    retest: [
      ['INFO', 'price-pollFlow: watermark change_id 88120, rows 88121 and 88122 written in the same millisecond'],
      ['DEBUG', 'price-pollFlow: select change_id > 88120 returned 88121 and 88122'],
      ['INFO', 'price-pollFlow: 3,100 price changes in an hour, 0 skipped, reconciliation difference 0'],
    ],
    cause: 'The watermark is a DATETIME with 3.33 ms steps, and the condition is a strict greater than. A row written with the same value as the watermark, after the poll read, is never greater than it, so it is never selected and nobody sees an error.',
    runbook: {
      quick: 'Read from the watermark minus a few seconds, and make the stores ignore a price change they already have.',
      permanent: 'Use a growing key such as an IDENTITY change_id as the watermark. If a time is needed, use datetime2(7) with a tie breaker, and read only rows that are older than the oldest open transaction.',
      where: ['src/main/mule/price-change-poller.xml: the select and the stored watermark', 'SQL Server: the type of changed_at and the key of PRICE_CHANGE', 'A daily reconciliation count of PRICE_CHANGE against the messages sent'],
      prevent: ['Rule: never use a time column with a strict greater than as a watermark', 'Alert on any difference between rows written and rows sent in a day']
    },
  },
]
