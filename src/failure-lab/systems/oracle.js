// Oracle failures: what goes wrong when a Mule 4 app talks to Oracle through the Database connector (a deadlock,
// slow queries, pool and connection trouble), and the change to the flow, the SQL or the config that stops it.
// The data shape is documented at the top of systems/sftp.js.

const CONN = `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="10" minPoolSize="2"
        acquireIncrement="1" maxWait="30" maxWaitUnit="SECONDS"/>
  </db:oracle-connection>
</db:config>`

export default [
  {
    id: 'oracle-deadlock-access-order',
    title: 'Two workers lock the same rows in opposite order',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: ORA-00060: deadlock detected while waiting for resource',
    symptom: 'Every night a few dozen stock reservations fail with ORA-00060. Rerun one by one, the same orders go through.',
    story:
      'Northwind Supplies reserves stock for web orders. At 02:00 stock-reservation-sync reads about 6,000 orders from RESERVATION_STG and runs 4 orders at a time in a Parallel For Each. Each order is one transaction that updates one STOCK_RESERVATION row per order line, in the order the lines arrived. Tonight 37 orders failed with ORA-00060 and their stock was never reserved. The warehouse starts picking at 05:00.',
    app: 'stock-reservation-sync',
    flow: {
      name: 'reserve-stockFlow',
      steps: [
        ['src', 'Scheduler', 'daily at 02:00'],
        ['read', 'Database Select', 'RESERVATION_STG where status NEW'],
        ['each', 'Parallel For Each', 'maxConcurrency 4, one order each'],
        ['tx', 'Try', 'transactionalAction ALWAYS_BEGIN'],
        ['upd', 'For Each + Database Update', 'STOCK_RESERVATION, lines in arrival order'],
      ],
      handler: ['On Error Continue', 'inside the try: mark the order ERROR'],
      after: [
        ['src', 'Scheduler', 'daily at 02:00'],
        ['read', 'Database Select', 'RESERVATION_STG where status NEW'],
        ['each', 'Parallel For Each', 'maxConcurrency 4, one order each'],
        ['tx', 'Try', 'transactionalAction ALWAYS_BEGIN'],
        ['upd', 'Database Bulk update', 'lines sorted by warehouse and sku'],
      ],
    },
    failAt: 'upd',
    metrics: [
      { id: 'deadlocks', label: 'ORA-00060 deadlocks tonight', start: 14, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'failed', label: 'Orders failed, stock not reserved', start: 37, broken: 1, patched: -3, fixed: -3 },
      { id: 'reserved', label: 'Orders reserved', start: 4100, broken: 40, patched: 60, fixed: 90, max: 6000 },
    ],
    logs: {
      start: [
        ['ERROR', 'reserve-stockFlow: DB:QUERY_EXECUTION ORA-00060: deadlock detected while waiting for resource, order NW-88117'],
        ['WARN', 'reserve-stockFlow: order NW-88117 rolled back and marked ERROR'],
      ],
      broken: [
        ['INFO', 'reserve-stockFlow: order NW-{n} reserved, 7 lines'],
        ['ERROR', 'reserve-stockFlow: DB:QUERY_EXECUTION ORA-00060: deadlock detected while waiting for resource, order NW-{n}'],
        ['INFO', 'reserve-stockFlow: order NW-{n} reserved, 3 lines'],
      ],
      patched: [['INFO', 'rerun (1 worker): order NW-{n} reserved']],
      fixed: [['INFO', 'reserve-stockFlow: order NW-{n} reserved, lines locked in warehouse and sku order']],
    },
    evidence: [
      {
        title: 'Trace file ORCLP_ora_48211.trc',
        text: `*** 2026-11-03T02:00:41.118
DEADLOCK DETECTED ( ORA-00060 )
[Transaction Deadlock]
Deadlock graph:
                     ------Blocker(s)------  ------Waiter(s)-------
Resource Name        process session holds   process session waits
TX-0009001C-0000A3F1      48     212     X        52     187     X
TX-000A0007-0000B812      52     187     X        48     212     X

Rows waited on:
  Session 212: obj 123556 (STOCK_RESERVATION) rowid AAAeKkAAMAAAAJbAAF
  Session 187: obj 123556 (STOCK_RESERVATION) rowid AAAeKkAAMAAAAJbAAB

----- Information for the OTHER waiting sessions -----
Session 187: module stock-reservation-sync
  current SQL: UPDATE STOCK_RESERVATION SET reserved_qty = reserved_qty + :1
               WHERE warehouse = :2 AND sku = :3
----- End of information for the OTHER waiting sessions -----
current SQL (session 212): same statement`,
      },
      {
        title: 'The two orders in RESERVATION_STG',
        text: `ORDER_ID  LINE  WAREHOUSE  SKU       QTY
NW-88117     1  DAL        SKU-1001    2
NW-88117     2  DAL        SKU-2040    1
NW-88119     1  DAL        SKU-2040    4
NW-88119     2  DAL        SKU-1001    1`,
      },
      {
        title: 'AWR, 02:00 to 03:00, top foreground events',
        text: `Event                           Waits   Time(s)  Avg wait  % DB time  Wait Class
enq: TX - row lock contention     812     944.1    1.16 s       38.2  Application
DB CPU                                      611.0                24.7
log file sync                  61,402      88.3    1.44 ms       3.6  Commit`,
      },
    ],
    quick: {
      options: [
        {
          label: 'Rerun the 37 failed orders with the reservation.workers property set to 1',
          ok: true,
          note: 'With one worker no two orders run at the same time, so nothing can lock in the opposite order. The 37 orders are reserved before picking starts. The next nightly batch runs with 4 workers again and deadlocks the same way.',
          log: [['INFO', 'Property reservation.workers=1, rerun of 37 orders with status ERROR started'], ['INFO', 'rerun: order NW-88117 reserved']],
        },
        {
          label: 'Kill the blocking session with ALTER SYSTEM KILL SESSION',
          ok: false,
          note: 'There is nothing left to kill. Oracle breaks a deadlock by itself within about 3 seconds by rolling back one statement. The failed orders are still unreserved.',
          log: [['WARN', 'DBA: session 187 not found, no blocking session at this time']],
        },
        {
          label: 'Restart stock-reservation-sync',
          ok: false,
          note: 'The failed orders are marked ERROR, so the restart does not pick them again, and the next batch still updates rows in arrival order.',
          log: [['INFO', 'Application restarted'], ['INFO', 'reserve-stockFlow: 0 orders with status NEW']],
        },
      ],
      relapse: 8,
      back: [
        ['INFO', 'reservation.workers back to 4 for the next batch'],
        ['ERROR', 'reserve-stockFlow: DB:QUERY_EXECUTION ORA-00060: deadlock detected while waiting for resource, order NW-90214'],
      ],
    },
    permanent: {
      file: 'src/main/mule/reserve-stock.xml',
      where: 'Anypoint Studio: the Try scope inside the Parallel For Each of reserve-stockFlow',
      lang: 'xml',
      before: `<parallel-foreach collection="#[payload]" maxConcurrency="\${reservation.workers}">
  <try transactionalAction="ALWAYS_BEGIN">
    <foreach collection="#[payload.lines]">
      <db:update config-ref="Oracle_DB" transactionalAction="ALWAYS_JOIN">
        <db:sql><![CDATA[UPDATE STOCK_RESERVATION
   SET reserved_qty = reserved_qty + :qty
 WHERE warehouse = :warehouse AND sku = :sku]]></db:sql>
        <db:input-parameters><![CDATA[#[{
          qty: payload.qty, warehouse: payload.warehouse, sku: payload.sku }]]]></db:input-parameters>
      </db:update>
    </foreach>
    <error-handler>
      <on-error-continue type="DB:QUERY_EXECUTION">
        <flow-ref name="mark-order-error"/>
      </on-error-continue>
    </error-handler>
  </try>
</parallel-foreach>`,
      options: [
        {
          label: 'Sort the lines by warehouse and sku and update them in one bulk update',
          ok: true,
          note: 'A deadlock needs two transactions that take the same locks in a different order. When every order locks its rows sorted by the same key, the second order waits for the first and then continues, and there is never a cycle. The bulk update also cuts the round trips per order.',
          after: `<parallel-foreach collection="#[payload]" maxConcurrency="\${reservation.workers}">
  <try transactionalAction="ALWAYS_BEGIN">
    <!-- every order locks rows in the same order: warehouse, then sku -->
    <db:bulk-update config-ref="Oracle_DB" transactionalAction="ALWAYS_JOIN">
      <db:bulk-input-parameters><![CDATA[#[
        payload.lines orderBy ((l) -> l.warehouse ++ "|" ++ l.sku)
          map { qty: $.qty, warehouse: $.warehouse, sku: $.sku }
      ]]]></db:bulk-input-parameters>
      <db:sql><![CDATA[UPDATE STOCK_RESERVATION
   SET reserved_qty = reserved_qty + :qty
 WHERE warehouse = :warehouse AND sku = :sku]]></db:sql>
    </db:bulk-update>
    <error-handler>
      <on-error-continue type="DB:QUERY_EXECUTION">
        <flow-ref name="mark-order-error"/>
      </on-error-continue>
    </error-handler>
  </try>
</parallel-foreach>`,
        },
        {
          label: 'Wrap the update in until-successful with 3 retries',
          ok: false,
          note: 'ORA-00060 rolls back only the statement that hit it. The transaction still holds the rows it locked before, so the retry inside the same transaction runs into the same cycle. The order of the locks is still wrong.',
          after: `<parallel-foreach collection="#[payload]" maxConcurrency="\${reservation.workers}">
  <try transactionalAction="ALWAYS_BEGIN">
    <foreach collection="#[payload.lines]">
      <until-successful maxRetries="3" millisBetweenRetries="500">
        <db:update config-ref="Oracle_DB" transactionalAction="ALWAYS_JOIN">
          <db:sql><![CDATA[UPDATE STOCK_RESERVATION
   SET reserved_qty = reserved_qty + :qty
 WHERE warehouse = :warehouse AND sku = :sku]]></db:sql>
          <db:input-parameters><![CDATA[#[{
            qty: payload.qty, warehouse: payload.warehouse, sku: payload.sku }]]]></db:input-parameters>
        </db:update>
      </until-successful>
    </foreach>
  </try>
</parallel-foreach>`,
        },
        {
          label: 'Set transactionIsolation to SERIALIZABLE on the connection',
          ok: false,
          note: 'Serializable does not change which rows are locked or in what order, so the deadlocks stay. It adds ORA-08177 cannot serialize access errors when two orders change the same row.',
          after: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}"
      transactionIsolation="SERIALIZABLE"/>
</db:config>`,
        },
        {
          label: 'Raise maxPoolSize to 20 so the workers do not wait for a connection',
          ok: false,
          note: 'The workers were not waiting for connections but for each other\'s row locks. More connections let more orders run at once and the deadlocks grow.',
          after: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="20" minPoolSize="4"/>
  </db:oracle-connection>
</db:config>`,
        },
      ],
    },
    retest: [
      ['INFO', 'reserve-stockFlow: 6,400 orders, 4 workers, many share the same fast moving SKUs'],
      ['DEBUG', 'order NW-90219 waits 40 ms on DAL SKU-1001, held by NW-90214, then continues'],
      ['INFO', 'reserve-stockFlow: batch done, 6,400 reserved, 0 deadlocks'],
    ],
    cause: 'Each order updates its STOCK_RESERVATION rows in the order its lines arrived. Order NW-88117 locked SKU-1001 then wanted SKU-2040, while NW-88119 locked SKU-2040 then wanted SKU-1001. Each waits for the other, Oracle detects the cycle, raises ORA-00060 in one session and the Try rolls that order back.',
    runbook: {
      quick: 'Rerun the orders marked ERROR with one worker before picking starts.',
      permanent: 'Give every transaction the same lock order: sort the rows by the table key (warehouse, sku) in DataWeave before the update, and send them in one bulk update.',
      where: ['src/main/mule/reserve-stock.xml: the Try inside the Parallel For Each', 'The ORA-00060 trace file in the database diag trace directory, for the deadlock graph'],
      prevent: ['A code review rule: any flow that updates several rows in one transaction sorts them by key first', 'Alert on ORA-00060 in the logs, not only on failed orders'],
    },
  },

  {
    id: 'oracle-implicit-conversion',
    title: 'Number bind on a text column turns a key lookup into a full scan',
    severity: 'P2',
    error: 'No error: each order lookup takes 4 seconds in place of 2 milliseconds',
    symptom: 'Since Bayline switched to their new event version, every order lookup is slow, the database CPU is at 96% and the event queue grows.',
    story:
      'shipment-db-sync takes Bayline Carriers shipment events and finds the order with SELECT FROM ORDERS WHERE ORDER_REF = :ref. ORDER_REF is VARCHAR2(20) with a unique index, and ORDERS holds 40 million rows. Yesterday Bayline moved to event version 2, which sends orderRef as a JSON number in place of a string. Nothing failed, but each lookup now takes about 4 seconds and 9,000 events wait.',
    app: 'shipment-db-sync',
    flow: {
      name: 'shipment-eventFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'bayline-shipment-events'],
        ['map', 'Transform Message', 'ref: payload.orderRef (a Number since v2)'],
        ['find', 'Database Select', 'ORDERS where ORDER_REF = :ref'],
        ['upd', 'Database Update', 'ORDERS shipment status'],
      ],
      handler: ['On Error Propagate', 'ANY: nack'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'bayline-shipment-events'],
        ['map', 'Transform Message', 'ref: payload.orderRef as String'],
        ['find', 'Database Select', 'ORDER_REF bound as VARCHAR, index used'],
        ['upd', 'Database Update', 'ORDERS shipment status'],
      ],
    },
    failAt: 'find',
    metrics: [
      { id: 'waiting', label: 'Shipment events waiting', start: 9000, broken: 150, patched: -400, fixed: -600 },
      { id: 'slow', label: 'Lookups over 1 s in the last minute', start: 120, broken: 4, patched: -30, fixed: -30 },
    ],
    logs: {
      start: [
        ['WARN', 'shipment-eventFlow: ORDERS lookup for ref 40018834 took 4,212 ms'],
        ['WARN', 'Anypoint MQ: bayline-shipment-events has 9,000 messages in flight or waiting'],
      ],
      broken: [
        ['WARN', 'shipment-eventFlow: ORDERS lookup for ref 4002{n} took 4,108 ms'],
        ['INFO', 'shipment-eventFlow: order 4002{n} set IN_TRANSIT'],
      ],
      patched: [['INFO', 'shipment-eventFlow: order 4003{n} set IN_TRANSIT, lookup 2 ms (v1 event)']],
      fixed: [['INFO', 'shipment-eventFlow: order 4003{n} set IN_TRANSIT, lookup 2 ms']],
    },
    evidence: [
      {
        title: 'DBMS_XPLAN.DISPLAY_CURSOR for sql_id 3m8x1d2kq7w9a',
        text: `SELECT ORDER_ID, STATUS FROM ORDERS WHERE ORDER_REF = :1

| Id | Operation          | Name   | Rows | Cost  |
|  0 | SELECT STATEMENT   |        |      | 41822 |
|* 1 |  TABLE ACCESS FULL | ORDERS |    1 | 41822 |

Predicate Information:
   1 - filter(TO_NUMBER("ORDER_REF")=:1)

Peeked binds:  :1  NUMBER  40018834`,
      },
      {
        title: 'The same query, yesterday (v1 events)',
        text: `| Id | Operation                   | Name          | Rows | Cost |
|  0 | SELECT STATEMENT            |               |      |    3 |
|  1 |  TABLE ACCESS BY INDEX ROWID| ORDERS        |    1 |    3 |
|* 2 |   INDEX UNIQUE SCAN         | ORDERS_REF_UK |    1 |    2 |

Predicate Information:
   2 - access("ORDER_REF"=:1)

Peeked binds:  :1  VARCHAR2(32)  '40018834'`,
      },
      {
        title: 'AWR, 01:00 to 02:00, top SQL by CPU',
        text: `SQL_ID         Executions  CPU per exec  % Total  Module
3m8x1d2kq7w9a       3,914       3.92 s     91.4  shipment-db-sync`,
      },
    ],
    quick: {
      options: [
        {
          label: 'Ask Bayline to send version 1 events again until the app is fixed',
          ok: true,
          note: 'Version 1 sends orderRef as a string, the bind is VARCHAR2 again, the index is used and the queue drains in minutes. Bayline plans to retire version 1, and when they switch back the full scans return.',
          log: [['INFO', 'Bayline: event version for subscriber pelican set back to v1'], ['INFO', 'shipment-eventFlow: lookup 2 ms']],
        },
        {
          label: 'Gather fresh statistics on ORDERS',
          ok: false,
          note: 'The statistics are fine. The optimizer cannot use the index because the column is wrapped in TO_NUMBER, and no statistics change that.',
          log: [['INFO', 'DBMS_STATS.GATHER_TABLE_STATS(\'SHIP\', \'ORDERS\') done in 11 min'], ['WARN', 'shipment-eventFlow: ORDERS lookup took 4,090 ms']],
        },
        {
          label: 'Scale shipment-db-sync to 4 replicas',
          ok: false,
          note: 'Four times as many full scans of 40 million rows at once. The database CPU is already the limit, so each lookup gets slower.',
          log: [['INFO', 'Scaling shipment-db-sync to 4 replicas'], ['WARN', 'shipment-eventFlow: ORDERS lookup took 9,870 ms']],
        },
      ],
      relapse: 10,
      back: [
        ['INFO', 'Bayline: version 1 events retired, v2 sent again'],
        ['WARN', 'shipment-eventFlow: ORDERS lookup for ref 40031177 took 4,233 ms'],
      ],
    },
    permanent: {
      file: 'src/main/mule/shipment-event.xml',
      where: 'Anypoint Studio: the order lookup in shipment-eventFlow',
      lang: 'xml',
      before: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT ORDER_ID, STATUS FROM ORDERS
 WHERE ORDER_REF = :ref]]></db:sql>
  <db:input-parameters><![CDATA[#[{ ref: payload.orderRef }]]]></db:input-parameters>
</db:select>`,
      options: [
        {
          label: 'Send the bind as a string and declare its type as VARCHAR',
          ok: true,
          note: 'When the bind is a NUMBER, Oracle converts the VARCHAR2 column for every row (TO_NUMBER on ORDER_REF), which rules out the index. With the value as a String and the parameter type set, the predicate is access on ORDER_REF and the unique index is used, whatever the event version sends.',
          after: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT ORDER_ID, STATUS FROM ORDERS
 WHERE ORDER_REF = :ref]]></db:sql>
  <db:parameter-types>
    <db:parameter-type key="ref" type="VARCHAR"/>
  </db:parameter-types>
  <!-- ORDER_REF is VARCHAR2: always bind it as text -->
  <db:input-parameters><![CDATA[#[{ ref: payload.orderRef as String }]]]></db:input-parameters>
</db:select>`,
        },
        {
          label: 'Add an INDEX hint for ORDERS_REF_UK',
          ok: false,
          note: 'A hint cannot make Oracle use an index on ORDER_REF when the predicate is TO_NUMBER(ORDER_REF). The plan stays a full scan or becomes a full index scan of all 40 million entries.',
          after: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT /*+ INDEX(o ORDERS_REF_UK) */ ORDER_ID, STATUS
  FROM ORDERS o
 WHERE ORDER_REF = :ref]]></db:sql>
  <db:input-parameters><![CDATA[#[{ ref: payload.orderRef }]]]></db:input-parameters>
</db:select>`,
        },
        {
          label: 'Set fetchSize="1000" on the lookup',
          ok: false,
          note: 'fetchSize changes how many rows come back per round trip. The lookup returns one row, and the time is spent scanning the table, not sending the result.',
          after: `<db:select config-ref="Oracle_DB" fetchSize="1000">
  <db:sql><![CDATA[SELECT ORDER_ID, STATUS FROM ORDERS
 WHERE ORDER_REF = :ref]]></db:sql>
  <db:input-parameters><![CDATA[#[{ ref: payload.orderRef }]]]></db:input-parameters>
</db:select>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Bayline: v2 events again, orderRef sent as a number'],
      ['DEBUG', 'shipment-eventFlow: ref 40031177 bound as VARCHAR, plan INDEX UNIQUE SCAN ORDERS_REF_UK'],
      ['INFO', 'shipment-eventFlow: lookups 2 ms, database CPU 18%, queue empty'],
    ],
    cause: 'ORDER_REF is a VARCHAR2 column. Version 2 events carry orderRef as a number, DataWeave passes it on as a Number and the driver binds a NUMBER. To compare a string column with a number, Oracle applies TO_NUMBER to the column on every row, so the unique index cannot be used and each lookup scans 40 million rows.',
    runbook: {
      quick: 'Get the sender back on the format that sends the key as text, or pause the slow events, while the app is fixed.',
      permanent: 'Bind every value with the type of its column: cast in DataWeave (as String) and declare db:parameter-types. Check the predicate section of the plan for TO_NUMBER or INTERNAL_FUNCTION on an indexed column.',
      where: ['src/main/mule/shipment-event.xml: db:input-parameters and db:parameter-types of the lookup', 'DBMS_XPLAN.DISPLAY_CURSOR: Predicate Information and Peeked binds'],
      prevent: ['A contract test that sends the key both as a number and as a string', 'Alert on a statement whose CPU per execution jumps in AWR'],
    },
  },

  {
    id: 'oracle-no-query-timeout',
    title: 'Runaway queries hold every connection in the pool',
    severity: 'P1',
    error: 'DB:CONNECTIVITY: Could not obtain connection from data source (pool of 10 exhausted, timed out after 30 s)',
    symptom: 'The price API stops answering. Every request fails after 30 seconds while 10 queries run on the database for over 20 minutes.',
    story:
      'price-history-api answers store and partner requests for price history from PRICE_HISTORY (900 million rows). A partner started a report that asks for five years of history for whole categories. Those queries run for 20 to 40 minutes. The select has no queryTimeout, so after ten such requests all 10 pool connections are busy and every other request fails with a pool timeout.',
    app: 'price-history-api',
    flow: {
      name: 'get-price-historyFlow',
      steps: [
        ['src', 'HTTP Listener', 'GET /prices/history'],
        ['val', 'Validation', 'from and to dates present'],
        ['query', 'Database Select', 'PRICE_HISTORY, no queryTimeout'],
        ['out', 'Transform Message', 'JSON response'],
      ],
      handler: ['On Error Propagate', 'ANY: HTTP 500'],
      after: [
        ['src', 'HTTP Listener', 'GET /prices/history'],
        ['val', 'Validation', 'date range at most 92 days'],
        ['query', 'Database Select', 'queryTimeout 15 s, maxRows 5000'],
        ['out', 'Transform Message', 'JSON response'],
      ],
      handlerAfter: ['On Error Propagate', 'DB:QUERY_EXECUTION timeout: HTTP 504, pool wait: HTTP 503'],
    },
    failAt: 'query',
    metrics: [
      { id: 'busy', label: 'Pool connections busy (of 10)', start: 10, broken: 0, patched: -1, fixed: -1, max: 10 },
      { id: 'failed', label: 'Requests failed', start: 320, broken: 25, patched: 0, fixed: 0 },
      { id: 'longq', label: 'Queries running over 1 minute', start: 10, broken: 0, patched: -2, fixed: -2, max: 10 },
    ],
    logs: {
      start: [
        ['ERROR', 'get-price-historyFlow: DB:CONNECTIVITY Could not obtain connection from data source'],
        ['ERROR', 'Caused by: com.mchange.v2.resourcepool.TimeoutException: A client timed out while waiting to acquire a resource'],
      ],
      broken: [
        ['ERROR', 'get-price-historyFlow: DB:CONNECTIVITY Could not obtain connection from data source, request {id}'],
        ['WARN', 'HTTP 500 for GET /prices/history?sku=SKU-{n}, 30,004 ms'],
      ],
      patched: [['INFO', 'GET /prices/history?sku=SKU-{n}: 200 in 180 ms']],
      fixed: [['INFO', 'GET /prices/history?sku=SKU-{n}: 200 in 160 ms']],
    },
    evidence: [
      {
        title: 'SELECT sid, status, last_call_et, sql_id, event FROM v$session WHERE module = \'price-history-api\'',
        text: ` SID STATUS  LAST_CALL_ET SQL_ID         EVENT
---- ------- ------------ -------------- ----------------------------
 311 ACTIVE          1490 9fz0w1b8c4r2t  direct path read
 318 ACTIVE          1402 9fz0w1b8c4r2t  direct path read
 ... 8 more ACTIVE sessions, same sql_id, 1,100 to 1,380 s`,
      },
      {
        title: 'API gateway log, partner requests',
        text: `GET /prices/history?category=GARDEN&from=2021-11-01&to=2026-11-01   partner reports-svc
GET /prices/history?category=TOOLS&from=2021-11-01&to=2026-11-01    partner reports-svc`,
      },
      { title: 'The connection in global.xml', text: CONN },
    ],
    quick: {
      options: [
        {
          label: 'Kill the 10 long sessions and block the partner\'s client id at the API gateway for tonight',
          ok: true,
          note: 'The connections come back to the pool and store requests are answered again. The flow still lets any caller start a query with no limit, so the next large request fills the pool again.',
          log: [['INFO', 'DBA: 10 sessions of price-history-api killed'], ['INFO', 'API gateway: client reports-svc blocked']],
        },
        {
          label: 'Restart price-history-api',
          ok: false,
          note: 'The app gets a new pool, but the old queries keep running in the database, and the partner report sends the same requests again within minutes.',
          log: [['INFO', 'Application restarted'], ['ERROR', 'get-price-historyFlow: DB:CONNECTIVITY Could not obtain connection from data source']],
        },
        {
          label: 'Raise maxWait from 30 to 120 seconds',
          ok: false,
          note: 'Callers wait four times longer before the same error. A connection that is busy for 30 minutes does not free up in 2.',
        },
      ],
      relapse: 10,
      back: [
        ['INFO', 'API gateway: client reports-svc unblocked'],
        ['ERROR', 'get-price-historyFlow: DB:CONNECTIVITY Could not obtain connection from data source'],
      ],
    },
    permanent: {
      file: 'src/main/mule/price-history.xml',
      where: 'Anypoint Studio: the validation and the Database Select of get-price-historyFlow',
      lang: 'xml',
      before: `<validation:is-not-null value="#[attributes.queryParams.from]"/>
<validation:is-not-null value="#[attributes.queryParams.to]"/>
<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT sku, store_id, price, valid_from
  FROM PRICE_HISTORY
 WHERE (sku = :sku OR category = :category)
   AND valid_from BETWEEN :fromDate AND :toDate]]></db:sql>
  <db:input-parameters>#[{ ... }]</db:input-parameters>
</db:select>`,
      options: [
        {
          label: 'Limit the date range, set queryTimeout and maxRows on the select',
          ok: true,
          note: 'queryTimeout makes the driver cancel the statement on the database after 15 seconds and frees the connection, so one bad request can only hold a connection for 15 seconds. The range check and maxRows stop the requests that can never be fast. The caller gets a 504 with a clear message and large reports go to the nightly extract.',
          after: `<validation:is-true
    expression="#[(attributes.queryParams.to as Date - attributes.queryParams.from as Date).days &lt;= 92]"
    message="Date range is limited to 92 days, use the nightly extract for more"/>
<db:select config-ref="Oracle_DB"
    queryTimeout="\${db.queryTimeoutSeconds}" queryTimeoutUnit="SECONDS"
    maxRows="5000">
  <db:sql><![CDATA[SELECT sku, store_id, price, valid_from
  FROM PRICE_HISTORY
 WHERE (sku = :sku OR category = :category)
   AND valid_from BETWEEN :fromDate AND :toDate]]></db:sql>
  <db:input-parameters>#[{ ... }]</db:input-parameters>
</db:select>`,
        },
        {
          label: 'Raise maxPoolSize from 10 to 40',
          ok: false,
          note: 'Forty connections fill up the same way, only later, and forty full scans of PRICE_HISTORY at once slow down every other app on the database.',
          after: `<db:pooling-profile maxPoolSize="40" minPoolSize="2"
    acquireIncrement="1" maxWait="30" maxWaitUnit="SECONDS"/>`,
        },
        {
          label: 'Have the callers set responseTimeout 15000 on their HTTP requests',
          ok: false,
          note: 'The caller gets an answer sooner, but the query keeps running on the database and keeps its connection. The pool still fills up.',
          after: `<http:listener config-ref="Api_Listener" path="/prices/history">
  <http:response statusCode="#[vars.httpStatus default 200]"/>
</http:listener>
<!-- client side: responseTimeout="15000" -->
<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT sku, store_id, price, valid_from
  FROM PRICE_HISTORY
 WHERE (sku = :sku OR category = :category)
   AND valid_from BETWEEN :fromDate AND :toDate]]></db:sql>
</db:select>`,
        },
      ],
    },
    retest: [
      ['INFO', 'GET /prices/history?category=GARDEN&from=2021-11-01&to=2026-11-01 from reports-svc'],
      ['WARN', 'get-price-historyFlow: 400, date range is limited to 92 days'],
      ['WARN', 'get-price-historyFlow: query for category TOOLS cancelled after 15 s (ORA-01013), HTTP 504'],
      ['INFO', 'Pool: 2 of 10 connections busy, store requests 200 in 150 ms'],
    ],
    cause: 'The select has no queryTimeout and the API accepts any date range. Five year category queries scan hundreds of millions of rows and run for half an hour, each holding a pool connection. Ten of them take the whole pool, and every other request waits 30 seconds for a connection and fails.',
    runbook: {
      quick: 'Kill the long running sessions of the app, block or throttle the caller that sends them, and check that the pool recovers.',
      permanent: 'Put a queryTimeout on every select an API runs (from a property), cap maxRows, and validate the input so one request cannot ask for unbounded work. Map the timeout to HTTP 504 and the pool wait to 503.',
      where: ['src/main/mule/price-history.xml: queryTimeout and maxRows on db:select, the validation', 'src/main/resources/config.yaml: db.queryTimeoutSeconds'],
      prevent: ['A project template rule: no db:select without queryTimeout', 'A rate limit or SLA tier policy on the API for partner clients'],
    },
  },

  {
    id: 'oracle-ora-12519-pool-sizing',
    title: 'Scale out runs the database out of processes',
    severity: 'P1',
    error: 'DB:CONNECTIVITY: ORA-12519, TNS:no appropriate service handler found',
    symptom: 'After scaling to 6 replicas for the sale, new replicas cannot connect, and other apps on the same database start failing too.',
    story:
      'order-capture-api writes web orders for Northwind Supplies to Oracle. For tonight\'s sale it was scaled from 2 to 6 replicas. Each replica has a pool with minPoolSize 20 and maxPoolSize 50, so the app alone can ask for 300 sessions. The database allows 400 processes for all apps. Since 01:00 new connections fail with ORA-12519, and invoice-db-sync on the same database fails as well.',
    app: 'order-capture-api',
    flow: {
      name: 'post-orderFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /orders, 6 replicas'],
        ['map', 'Transform Message', 'order to rows'],
        ['tx', 'Try', 'transactionalAction ALWAYS_BEGIN'],
        ['ins', 'Database Insert', 'ORDER_HEADER and ORDER_LINE, pool 20 to 50 per replica'],
      ],
      handler: ['On Error Propagate', 'ANY: HTTP 500'],
    },
    failAt: 'ins',
    metrics: [
      { id: 'sessions', label: 'Database processes in use (of 400)', start: 399, broken: 0, patched: -15, fixed: -25, max: 400 },
      { id: 'refused', label: 'Connections refused, ORA-12519', start: 86, broken: 6, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['ERROR', 'replica-4 Oracle_DB: DB:CONNECTIVITY ORA-12519, TNS:no appropriate service handler found'],
        ['ERROR', 'invoice-db-sync: DB:CONNECTIVITY ORA-12519, TNS:no appropriate service handler found'],
      ],
      broken: [
        ['ERROR', 'replica-{n} post-orderFlow: DB:CONNECTIVITY ORA-12519, TNS:no appropriate service handler found'],
        ['INFO', 'replica-0 post-orderFlow: order W-{n} saved'],
      ],
      patched: [['INFO', 'post-orderFlow: order W-{n} saved']],
      fixed: [['INFO', 'post-orderFlow: order W-{n} saved, pool 6 of 12 in use']],
    },
    evidence: [
      {
        title: 'SELECT resource_name, current_utilization, max_utilization, limit_value FROM v$resource_limit',
        text: `RESOURCE_NAME  CURRENT_UTILIZATION  MAX_UTILIZATION  LIMIT_VALUE
-------------  -------------------  ---------------  -----------
processes                      399              400          400
sessions                       412              421          624`,
      },
      {
        title: 'SELECT machine, status, COUNT(*) FROM v$session WHERE username = \'ORDER_SVC\' GROUP BY machine, status',
        text: `MACHINE             STATUS    COUNT(*)
------------------  --------  --------
order-capture-0     INACTIVE        44
order-capture-0     ACTIVE           3
order-capture-1     INACTIVE        46
... 6 replicas, 262 sessions, 19 ACTIVE`,
      },
      {
        title: 'The pool in global.xml',
        text: `<db:pooling-profile maxPoolSize="50" minPoolSize="20"
    acquireIncrement="5" maxWait="30" maxWaitUnit="SECONDS"/>`,
      },
    ],
    quick: {
      options: [
        {
          label: 'Scale order-capture-api back to 3 replicas',
          ok: true,
          note: 'Half the pools close, about 130 processes are freed and the other apps connect again. Three replicas carry tonight\'s load. The pool sizes are unchanged, so the next scale out does the same.',
          log: [['INFO', 'Scaling order-capture-api to 3 replicas'], ['INFO', 'v$resource_limit: processes 268 of 400']],
        },
        {
          label: 'Ask the DBA to raise processes to 1000',
          ok: false,
          note: 'processes is a static parameter, so it needs a database restart in the middle of the sale. More processes also means more memory on a server sized for 400.',
          log: [['WARN', 'DBA: processes is static, change needs a restart, not possible tonight']],
        },
        {
          label: 'Add reconnect-forever to the database connection',
          ok: false,
          note: 'The replicas keep trying, and each try takes a server process for a moment. The database is still full, and the retries add load.',
          log: [['WARN', 'Oracle_DB: reconnecting, attempt 14'], ['ERROR', 'Oracle_DB: DB:CONNECTIVITY ORA-12519, TNS:no appropriate service handler found']],
        },
      ],
      relapse: 10,
      back: [
        ['INFO', 'Autoscaling: order-capture-api to 6 replicas at the 08:00 peak'],
        ['ERROR', 'replica-5 Oracle_DB: DB:CONNECTIVITY ORA-12519, TNS:no appropriate service handler found'],
      ],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Oracle_DB pooling profile, with sizes from config.yaml',
      lang: 'xml',
      before: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="50" minPoolSize="20"
        acquireIncrement="5" maxWait="30" maxWaitUnit="SECONDS"/>
  </db:oracle-connection>
</db:config>`,
      options: [
        {
          label: 'Size the pool from a budget: 12 per replica, 2 kept open, idle ones closed after 5 minutes',
          ok: true,
          note: 'The DBA gave the app a budget of 80 sessions. At 6 replicas that is 12 each, and only 19 sessions were ever active at once, so 12 is plenty. minPoolSize 2 and maxIdleTime 300 give back connections nobody uses. maxConcurrency on the listener matches the pool, so requests queue in Mule in place of opening more sessions.',
          after: `<!-- config.yaml: db.pool.max: 12, db.pool.min: 2 (budget 80 sessions / 6 replicas) -->
<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="\${db.pool.max}" minPoolSize="\${db.pool.min}"
        acquireIncrement="1" maxIdleTime="300"
        maxWait="10" maxWaitUnit="SECONDS"/>
  </db:oracle-connection>
</db:config>

<flow name="post-orderFlow" maxConcurrency="\${db.pool.max}">
  <http:listener config-ref="Api_Listener" path="/orders" allowedMethods="POST"/>
  ...
</flow>`,
        },
        {
          label: 'Raise maxPoolSize to 100 so each replica never waits for a connection',
          ok: false,
          note: 'The pools ask the database for even more sessions it does not have. The limit that was hit is on the database side.',
          after: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="100" minPoolSize="20"
        acquireIncrement="5" maxWait="30" maxWaitUnit="SECONDS"/>
  </db:oracle-connection>
</db:config>`,
        },
        {
          label: 'Remove the pooling profile so each operation opens its own connection',
          ok: false,
          note: 'Without a profile the connector still pools, with its defaults: 5 connections per replica and maxWait 0, which waits for a connection with no limit. At the peak requests hang in place of failing fast, and the pool size is no longer chosen from a budget agreed with the DBA.',
          after: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}"/>
</db:config>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Autoscaling: order-capture-api to 6 replicas at the 08:00 peak'],
      ['DEBUG', 'Pool: replica-5 at 12 of 12, 3 requests waiting in Mule for a connection (40 ms)'],
      ['INFO', 'v$resource_limit: processes 214 of 400, order-capture-api 72 sessions, 0 ORA-12519'],
    ],
    cause: 'The pool keeps 20 to 50 connections per replica. Pool size times replicas is the real number of sessions, and at 6 replicas that is up to 300, most of them idle. Together with the other apps the database reached its processes limit of 400, and the listener refused new connections with ORA-12519 for every app on that database.',
    runbook: {
      quick: 'Scale back to the number of replicas the database can hold and check v$resource_limit for processes.',
      permanent: 'Size pools from a session budget agreed with the DBA: maxPoolSize = budget divided by the maximum replicas, a small minPoolSize, maxIdleTime to give idle sessions back, and maxConcurrency in the flow equal to the pool.',
      where: ['src/main/mule/global.xml: db:pooling-profile of Oracle_DB', 'src/main/resources/config.yaml: db.pool.max and db.pool.min per environment', 'v$resource_limit and v$session grouped by machine'],
      prevent: ['Every scale out plan multiplies pool size by replicas and checks it against the database budget', 'Alert when processes go above 85% of the limit'],
    },
  },

  {
    id: 'oracle-firewall-idle-drop',
    title: 'Firewall drops idle connections, first run each hour fails',
    severity: 'P2',
    error: 'DB:CONNECTIVITY: ORA-17002: IO Error: Connection reset (java.net.SocketException: Connection reset)',
    symptom: 'The hourly sync fails on its first query every hour with a connection reset, then works on the retry an hour later.',
    story:
      'invoice-db-sync copies new invoices from Oracle to the finance platform every hour. Last month the database moved behind a new firewall that silently drops TCP sessions idle for more than 30 minutes. The pool keeps its connections open between runs, and the pool profile was set not to test connections on checkout. Now the first query of each run gets a dead connection and fails, so each hour\'s invoices arrive an hour late.',
    app: 'invoice-db-sync',
    flow: {
      name: 'invoice-hourlyFlow',
      steps: [
        ['src', 'Scheduler', 'every hour at minute 5'],
        ['read', 'Database Select', 'INVOICE_HEADER changed since the last run'],
        ['send', 'HTTP Request', 'finance platform'],
        ['mark', 'Database Update', 'last run time'],
      ],
      handler: ['On Error Propagate', 'ANY: the run is skipped'],
    },
    failAt: 'read',
    metrics: [
      { id: 'resets', label: 'Connection resets', start: 9, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'late', label: 'Invoices an hour late', start: 1450, broken: 40, patched: -200, fixed: -200 },
    ],
    logs: {
      start: [
        ['ERROR', 'invoice-hourlyFlow: DB:CONNECTIVITY ORA-17002: IO Error: Connection reset'],
        ['WARN', 'invoice-hourlyFlow: run of 01:05 skipped'],
      ],
      broken: [
        ['ERROR', 'invoice-hourlyFlow: DB:CONNECTIVITY ORA-17002: IO Error: Connection reset by peer'],
        ['WARN', 'invoice-hourlyFlow: run skipped, invoices wait for the next hour'],
      ],
      patched: [['INFO', 'invoice-hourlyFlow: 120 invoices sent']],
      fixed: [['INFO', 'invoice-hourlyFlow: {n} invoices sent']],
    },
    evidence: [
      {
        title: 'Firewall policy fw-dc2-db (network team)',
        text: `rule 4120  app-subnet 10.20.0.0/16 -> oracle-scan:1521  allow
tcp idle timeout 1800 s, no RST sent on expiry (silent drop)`,
      },
      {
        title: 'Database listener.log',
        text: `03-NOV-2026 01:05:02 * (CONNECT_DATA=(SERVICE_NAME=FINP_APP)) * establish * FINP_APP * 0
TNS-12537: TNS:connection closed (old sessions from 10.20.4.17, last call 3,602 s ago)`,
      },
      {
        title: 'The pool in global.xml',
        text: `<db:pooling-profile maxPoolSize="5" minPoolSize="5"
    testConnectionOnCheckout="false"/>`,
      },
    ],
    quick: {
      options: [
        {
          label: 'Restart invoice-db-sync and run the flow by hand',
          ok: true,
          note: 'The restart opens fresh connections, the run goes through and the late invoices are sent. An hour later the pool is idle again, the firewall drops it, and the next run fails.',
          log: [['INFO', 'Application restarted, Oracle_DB pool: 5 new connections'], ['INFO', 'invoice-hourlyFlow: run by hand, 1450 invoices sent']],
        },
        {
          label: 'Ask the DBA to check the database for errors',
          ok: false,
          note: 'The database is fine. It never saw the drop: the firewall removed the session in between, and both ends still think it is open.',
        },
        {
          label: 'Change the schedule to every 45 minutes',
          ok: false,
          note: 'The connections are still idle for 45 minutes, more than the 30 minute firewall timeout, so every run still starts on a dead connection.',
        },
      ],
      relapse: 8,
      back: [
        ['ERROR', 'invoice-hourlyFlow: DB:CONNECTIVITY ORA-17002: IO Error: Connection reset'],
        ['WARN', 'The pool sat idle for an hour and the firewall dropped it again.'],
      ],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Oracle_DB connection, pooling profile and reconnection',
      lang: 'xml',
      before: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="5" minPoolSize="5"
        testConnectionOnCheckout="false"/>
  </db:oracle-connection>
</db:config>`,
      options: [
        {
          label: 'Close idle connections before the firewall does, test them on checkout, and reconnect',
          ok: true,
          note: 'maxIdleTime 600 closes a connection after 10 minutes idle, well under the 30 minute firewall limit, and minPoolSize 0 lets the pool empty between runs. testConnectionOnCheckout catches any connection that died anyway and replaces it before the flow uses it. The reconnection covers a short network blip.',
          after: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <reconnection>
      <reconnect count="3" frequency="5000"/>
    </reconnection>
    <!-- idle limit below the 1800 s firewall timeout -->
    <db:pooling-profile maxPoolSize="5" minPoolSize="0"
        maxIdleTime="600" testConnectionOnCheckout="true"/>
  </db:oracle-connection>
</db:config>`,
        },
        {
          label: 'Add reconnect-forever to the connection',
          ok: false,
          note: 'Reconnection acts when the connector sees the connection fail. A silently dropped connection looks fine until the first query, so that query still fails and the run is skipped.',
          after: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <reconnection>
      <reconnect-forever frequency="10000"/>
    </reconnection>
    <db:pooling-profile maxPoolSize="5" minPoolSize="5"
        testConnectionOnCheckout="false"/>
  </db:oracle-connection>
</db:config>`,
        },
        {
          label: 'Raise minPoolSize to 10 so there are always spare connections',
          ok: false,
          note: 'Ten idle connections are dropped by the firewall instead of five. A bigger idle pool is the problem, not the cure.',
          after: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="10" minPoolSize="10"
        testConnectionOnCheckout="false"/>
  </db:oracle-connection>
</db:config>`,
        },
        {
          label: 'Set the Oracle driver connect timeout to 60 seconds',
          ok: false,
          note: 'The connect timeout (oracle.net.CONNECT_TIMEOUT) limits how long opening a new connection may take. The failing connections were opened long ago and are handed out without a check.',
          after: `<!-- JVM argument on the worker: -Doracle.net.CONNECT_TIMEOUT=60000 (milliseconds) -->
<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="5" minPoolSize="5"
        testConnectionOnCheckout="false"/>
  </db:oracle-connection>
</db:config>`,
        },
      ],
    },
    retest: [
      ['DEBUG', 'Oracle_DB pool: 5 connections idle 600 s, closed'],
      ['INFO', 'invoice-hourlyFlow: 05:05 run, pool opens 1 new connection'],
      ['INFO', 'invoice-hourlyFlow: 212 invoices sent, 0 connection resets'],
    ],
    cause: 'The pool keeps 5 connections open all the time and does not test them before use. Between hourly runs they sit idle for 55 minutes. The firewall drops TCP sessions idle for more than 30 minutes without telling either end, so the first query of each run goes to a dead socket and fails with ORA-17002.',
    runbook: {
      quick: 'Restart the app or stop and start the flow to get fresh connections, and send the invoices of the skipped runs.',
      permanent: 'Keep idle connections shorter than the firewall timeout (maxIdleTime), let the pool shrink between runs (minPoolSize 0), test connections on checkout, and add a reconnection strategy.',
      where: ['src/main/mule/global.xml: db:pooling-profile and reconnection of Oracle_DB', 'The firewall policy: the TCP idle timeout for the database port'],
      prevent: ['Ask the network team for the idle timeout of every firewall in front of a database or server', 'Ask the DBA to set SQLNET.EXPIRE_TIME in the database sqlnet.ora, so the database probes idle sessions and the firewall sees traffic on them'],
    },
  },

  {
    id: 'oracle-open-cursors',
    title: 'Lookup in a loop leaves a cursor open per row',
    severity: 'P1',
    error: 'DB:QUERY_EXECUTION: ORA-01000: maximum open cursors exceeded',
    symptom: 'The customer export dies after about 300 customers every night with ORA-01000, and no file is sent.',
    story:
      'customer-db-export builds the nightly customer file for Pelican Wholesale. It selects 2,100 active customers, then in a For Each looks up each customer\'s billing address with a Database Select and checks if one exists. The database has OPEN_CURSORS set to 300. Since the customer count passed 300 last week, the export fails every night at the same point.',
    app: 'customer-db-export',
    flow: {
      name: 'customer-exportFlow',
      steps: [
        ['src', 'Scheduler', 'daily at 01:00'],
        ['cust', 'Database Select', 'active customers'],
        ['each', 'For Each', 'every customer'],
        ['addr', 'Database Select', 'billing address, only isEmpty(payload) is read'],
        ['file', 'Transform + SFTP Write', 'customers.csv'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'daily at 01:00'],
        ['cust', 'Database Select', 'active customers'],
        ['each', 'For Each', 'every customer'],
        ['addr', 'Database Select + Transform', 'result read into a list, cursor closed'],
        ['file', 'Transform + SFTP Write', 'customers.csv'],
      ],
    },
    failAt: 'addr',
    metrics: [
      { id: 'cursors', label: 'Open cursors of the export session', start: 300, broken: 0, patched: -60, fixed: -60, max: 300 },
      { id: 'done', label: 'Customers exported', start: 299, broken: 0, patched: 120, fixed: 200, max: 2100 },
    ],
    logs: {
      start: [
        ['INFO', 'customer-exportFlow: 2100 active customers'],
        ['ERROR', 'customer-exportFlow: DB:QUERY_EXECUTION ORA-01000: maximum open cursors exceeded, customer 300'],
      ],
      broken: [
        ['ERROR', 'customer-exportFlow: DB:QUERY_EXECUTION ORA-01000: maximum open cursors exceeded'],
        ['WARN', 'customer-exportFlow: customers.csv not written'],
      ],
      patched: [['INFO', 'customer-exportFlow: customer {n} done, open cursors growing']],
      fixed: [['INFO', 'customer-exportFlow: customer {n} done, open cursors 4']],
    },
    evidence: [
      {
        title: 'SELECT sid, COUNT(*) FROM v$open_cursor WHERE user_name = \'EXPORT_SVC\' GROUP BY sid',
        text: ` SID  COUNT(*)
---- --------
 207      300

SELECT value FROM v$parameter WHERE name = 'open_cursors'
VALUE
-----
300`,
      },
      {
        title: 'The lookup in customer-export.xml',
        text: `<foreach collection="#[payload]">
  <db:select config-ref="Oracle_DB" target="addr">
    <db:sql>SELECT line1, city, zip FROM CUSTOMER_ADDRESS
            WHERE customer_id = :id AND type = 'BILL'</db:sql>
    <db:input-parameters>#[{ id: payload.customerId }]</db:input-parameters>
  </db:select>
  <set-variable variableName="hasBill" value="#[not isEmpty(vars.addr)]"/>
</foreach>`,
      },
    ],
    quick: {
      options: [
        {
          label: 'Ask the DBA to raise open_cursors to 3000 in memory and run the export again',
          ok: true,
          note: 'The 2,100 lookups fit under the new limit and tonight\'s file is sent. The cursors still pile up, one per customer, so the export fails again when the customer count grows or the parameter goes back at the next database restart.',
          log: [['INFO', 'DBA: ALTER SYSTEM SET open_cursors = 3000 SCOPE = MEMORY'], ['INFO', 'customer-exportFlow: run again by hand']],
        },
        {
          label: 'Restart customer-db-export',
          ok: false,
          note: 'The restart closes the open cursors, and the next run opens them again and fails at customer 300.',
          log: [['INFO', 'Application restarted'], ['ERROR', 'customer-exportFlow: DB:QUERY_EXECUTION ORA-01000: maximum open cursors exceeded']],
        },
        {
          label: 'Flush the shared pool',
          ok: false,
          note: 'The shared pool holds parsed SQL for every session. The open cursors belong to the export session and stay open. The whole database pays for the hard parses.',
          log: [['WARN', 'DBA: ALTER SYSTEM FLUSH SHARED_POOL, CPU spike on all apps']],
        },
      ],
      relapse: 10,
      back: [
        ['INFO', 'Database restarted for patching, open_cursors back to 300'],
        ['ERROR', 'customer-exportFlow: DB:QUERY_EXECUTION ORA-01000: maximum open cursors exceeded'],
      ],
    },
    permanent: {
      file: 'src/main/mule/customer-export.xml',
      where: 'Anypoint Studio: the address lookup inside the For Each of customer-exportFlow',
      lang: 'xml',
      before: `<foreach collection="#[payload]">
  <db:select config-ref="Oracle_DB" target="addr">
    <db:sql>SELECT line1, city, zip FROM CUSTOMER_ADDRESS
            WHERE customer_id = :id AND type = 'BILL'</db:sql>
    <db:input-parameters>#[{ id: payload.customerId }]</db:input-parameters>
  </db:select>
  <set-variable variableName="hasBill" value="#[not isEmpty(vars.addr)]"/>
</foreach>`,
      options: [
        {
          label: 'Read the whole lookup result into a list right after the select',
          ok: true,
          note: 'A Database Select returns a stream, and the cursor stays open until the stream is read to the end or the whole event finishes. isEmpty reads one row, so in a loop of one event every lookup keeps its cursor. Transforming the result to a Java list reads it to the end and the connector closes the cursor at once.',
          after: `<foreach collection="#[payload]">
  <db:select config-ref="Oracle_DB">
    <db:sql>SELECT line1, city, zip FROM CUSTOMER_ADDRESS
            WHERE customer_id = :id AND type = 'BILL'</db:sql>
    <db:input-parameters>#[{ id: payload.customerId }]</db:input-parameters>
  </db:select>
  <!-- read the stream to the end: the cursor is closed here -->
  <ee:transform>
    <ee:variables>
      <ee:set-variable variableName="addr"><![CDATA[%dw 2.0
output application/java
---
payload as Array]]></ee:set-variable>
    </ee:variables>
  </ee:transform>
  <set-variable variableName="hasBill" value="#[not isEmpty(vars.addr)]"/>
</foreach>`,
        },
        {
          label: 'Set fetchSize="1" on the lookup',
          ok: false,
          note: 'fetchSize sets how many rows come back per round trip. It does not close the cursor, so there is still one open cursor per customer.',
          after: `<foreach collection="#[payload]">
  <db:select config-ref="Oracle_DB" target="addr" fetchSize="1">
    <db:sql>SELECT line1, city, zip FROM CUSTOMER_ADDRESS
            WHERE customer_id = :id AND type = 'BILL'</db:sql>
    <db:input-parameters>#[{ id: payload.customerId }]</db:input-parameters>
  </db:select>
  <set-variable variableName="hasBill" value="#[not isEmpty(vars.addr)]"/>
</foreach>`,
        },
        {
          label: 'Raise maxPoolSize to 50 so the cursors are spread over more sessions',
          ok: false,
          note: 'open_cursors is a limit per session, and more connections do not close a single cursor. The lookups still leave one cursor open per customer, so the export still fails.',
          after: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="50" minPoolSize="2"/>
  </db:oracle-connection>
</db:config>`,
        },
        {
          label: 'Wrap the lookup in a Try with On Error Continue',
          ok: false,
          note: 'After the first ORA-01000 every following lookup fails too, so On Error Continue writes a file where most customers have no billing address.',
          after: `<foreach collection="#[payload]">
  <try>
    <db:select config-ref="Oracle_DB" target="addr">
      <db:sql>SELECT line1, city, zip FROM CUSTOMER_ADDRESS
              WHERE customer_id = :id AND type = 'BILL'</db:sql>
      <db:input-parameters>#[{ id: payload.customerId }]</db:input-parameters>
    </db:select>
    <error-handler>
      <on-error-continue type="DB:QUERY_EXECUTION"/>
    </error-handler>
  </try>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'customer-exportFlow: 2,600 active customers after the spring campaign'],
      ['DEBUG', 'v$open_cursor: export session holds 4 cursors at customer 2,000'],
      ['INFO', 'customer-exportFlow: customers.csv written, 2,600 rows, sent'],
    ],
    cause: 'The Database Select returns a repeatable stream and keeps its cursor open until the stream is read to the end or the event ends. The flow only checks isEmpty on each lookup, inside one event, so every customer leaves one cursor open. At 300 open cursors Oracle refuses the next one with ORA-01000.',
    runbook: {
      quick: 'Have the DBA raise open_cursors in memory and run the export again, so tonight\'s file is sent.',
      permanent: 'Read each lookup result to the end (transform it to application/java) so its cursor closes inside the loop. Better still, replace the lookup in the loop with one join query before the loop.',
      where: ['src/main/mule/customer-export.xml: the db:select inside the foreach', 'v$open_cursor grouped by sid, while the export runs'],
      prevent: ['Avoid a Database Select per row inside a loop: join or bulk read first', 'Test loops with more rows than the database open_cursors value'],
    },
  },
]
