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
    second: {
      title: 'Orders queue on the hot SKU rows while a slow call holds the lock',
      symptom: 'The deadlocks are gone, but the 6,400 order batch now needs 58 minutes and picking still starts late. Most of the time is spent waiting.',
      error: 'No error: the batch runs 58 minutes against a 45 minute window, 4 workers mostly idle',
      log: [
        ['WARN', 'reserve-stockFlow: batch running 58 min, window is 45 min, 0 ORA-00060'],
        ['DEBUG', 'order NW-{n} holds the lock on DAL SKU-1001 for 310 ms, 300 ms of it inside the call to picking-api'],
        ['DEBUG', 'order NW-{n} bulk update of 7 lines took 4 ms, pool 3 of 10 connections busy'],
      ],
      causes: [
        { label: 'Deadlocks are back on another table, and Oracle rolls the orders back one by one.', ok: false },
        { label: 'Every order holds its row locks until the Try commits, and the Try also contains a 300 ms HTTP call, so orders with the same fast SKU wait for each other.', ok: true },
        { label: 'The connection pool is too small and the 4 workers wait for a connection.', ok: false },
        { label: 'The bulk update sends too many rows per call and the statement itself is slow.', ok: false },
      ],
      fixWhere: 'src/main/mule/reserve-and-pick.xml: the Try inside the Parallel For Each, where the HTTP Request to picking-api sits',
      fix: [
        { label: 'Raise maxConcurrency of the Parallel For Each from 4 to 16', ok: false, note: 'More workers join the same queue on SKU-1001. Each one waits for the lock holder, so the batch is not faster and the pool fills up.' },
        { label: 'Set a lock wait of 5 seconds with FOR UPDATE WAIT 5 before the update', ok: false, note: 'The orders already wait for the lock, they do not fail to get it. A wait limit only turns slow orders into ORA-30006 errors.' },
        { label: 'Move the picking-api call out of the Try, so the transaction commits right after the bulk update', ok: true, note: 'The locks are held for about 4 ms and not 310 ms. The call to picking-api runs after the commit, for the orders that were reserved, and the 4 workers keep busy.', log: [['INFO', 'reserve-stockFlow: Try commits after the bulk update, picking-api called after the commit']] },
        { label: 'Run the batch with reservation.workers set to 1', ok: false, note: 'One worker never waits for a lock, but it also does 4 times less work. The batch becomes longer than 58 minutes.' },
      ],
      deployed: [['INFO', 'reserve-stockFlow: locks held 4 ms per order, batch of 6,400 done in 16 min']],
      lesson: 'Sorting the rows removed the cycle, so the orders now wait for each other in a line and the length of the transaction decides the speed. Look at how long a lock is held and what else runs inside the Try.',
    },
    title: 'Two workers lock the same rows in opposite order',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: ORA-00060: deadlock detected while waiting for resource',
    symptom: 'Every night a few dozen stock reservations fail with ORA-00060. Rerun one by one, the same orders go through.',
    story:
      'Brightmart reserves stock for web orders. At 02:00 stock-reservation-sync reads about 6,000 orders from RESERVATION_STG and reserves several orders at the same time. Every night a few dozen orders fail with ORA-00060. The warehouse starts picking at 05:00.',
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
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'Every night a few dozen stock reservations fail with a database error called a deadlock. Run again one by one, the same orders work.',
        why: 'Four orders run at the same time. Two of them lock the same two stock rows, but each one locks them in a different order. Each waits for the row the other holds, and neither can move.',
        goal: 'Find the two orders that block each other, then change the flow so that every order locks its rows in the same order.',
      },
      terms: [
        ['Deadlock', 'Two transactions each hold a lock the other one needs. Both wait, so the database stops one of them.'],
        ['ORA-00060', 'The Oracle error code for a deadlock. Oracle rolls back one statement and raises it.'],
        ['Row lock', 'While an order updates a stock row, no other order can change that row until the first one commits.'],
        ['Lock order', 'The order in which a transaction touches the rows. If all transactions use the same order, they cannot wait for each other in a circle.'],
        ['Bulk update', 'One database call that runs the same statement for a whole list of rows.'],
      ],
      tools: [
        { id: 'trace', title: 'Oracle trace file ORCLP_ora_48211.trc', relevant: true, text: 'Deadlock graph:\n  Session 212 holds the row AAAeKkAAMAAAAJbAAF, waits for AAAeKkAAMAAAAJbAAB\n  Session 187 holds the row AAAeKkAAMAAAAJbAAB, waits for AAAeKkAAMAAAAJbAAF\nTable: STOCK_RESERVATION', says: 'Two sessions wait for each other in a circle, on two rows of the same table. This is a real deadlock and not only a slow query.' },
        { id: 'staging', title: 'The two orders in RESERVATION_STG', relevant: true, text: 'NW-88117  line 1  DAL  SKU-1001\nNW-88117  line 2  DAL  SKU-2040\nNW-88119  line 1  DAL  SKU-2040\nNW-88119  line 2  DAL  SKU-1001', says: 'The two orders have the same two SKUs, but in the opposite order. Each one updates the rows in the order its lines arrived.' },
        { id: 'xml', title: 'The flow file stock-reservation-sync.xml', relevant: true, text: 'parallel-foreach  maxConcurrency="${reservation.workers}"\ntry               transactionalAction="ALWAYS_BEGIN"\nforeach           collection="#[payload.lines]"\ndb:update         one row per line, no sorting', says: 'Nothing sorts the lines. Each order locks the rows in the order of its lines, and 4 orders run at the same time.' },
        { id: 'awr', title: 'AWR report: top wait events', relevant: false, text: 'enq: TX row lock contention   812 waits   944 s\nDB CPU                          611 s\nlog file sync                   61,402 waits   88 s', says: 'This shows that row locks cost time, but it does not show which orders block each other. The trace file is more exact.' },
        { id: 'pool', title: 'Database connection pool', relevant: false, text: 'maxPoolSize 10, in use at peak: 4\nWaiting for a connection: 0 times\nmaxWait 30 SECONDS', says: 'The pool is large enough. The orders wait for each other\'s row locks and not for a connection.' },
        { id: 'net', title: 'Network to the database', relevant: false, text: 'Round trip to ORCLP: 2 ms\nPacket loss: 0%\nTimeouts: 0', says: 'The network is fine. The error comes from the database and not from the connection.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/stock-reservation-sync.xml. Change this: the Try scope inside the Parallel For Each of reserve-stockFlow.',
          'The Bulk update takes the whole list at once, so the For Each around the update goes away, and the parameters move into a bulk-input-parameters block.',
          '1. In <db:>, replace update with bulk-update 2. Replace <db:input-parameters><![CDATA[#[{ with <db:bulk-input-parameters><![CDATA[#[ 3. In <db:bulk-input-parameters>, replace qty: payload.qty, warehouse: payload.warehouse, sku: payload.sku with payload.lines orderBy ((l) -> l.warehouse ++ "|" ++ l.sku) map { qty: $.qty, warehouse: $.warehouse, sku: $.sku 4. In <db:bulk-input-parameters>, replace input-parameters with bulk-input-parameters 5. In <db:bulk-input-parameters>, replace update with bulk-update 6. Delete </foreach>',
        ],
        // [[id|start value]] is a field you can type in
        template: `<parallel-foreach collection="#[payload]" maxConcurrency="\${reservation.workers}">
  <try transactionalAction="ALWAYS_BEGIN">
    [[fe|<foreach collection="#[payload.lines]">]]
      <db:[[op|update]] config-ref="Oracle_DB" transactionalAction="ALWAYS_JOIN">
        <db:sql><![CDATA[UPDATE STOCK_RESERVATION
   SET reserved_qty = reserved_qty + :qty
 WHERE warehouse = :warehouse AND sku = :sku]]></db:sql>
        [[p1|<db:input-parameters><![CDATA[#[{]]
          [[c|qty: payload.qty, warehouse: payload.warehouse, sku: payload.sku]] }]]]></db:[[pt|input-parameters]]>
      </db:[[cl|update]]>
    [[fe2|</foreach>]]
    <error-handler>
      <on-error-continue type="DB:QUERY_EXECUTION">
        <flow-ref name="mark-order-error"/>
      </on-error-continue>
    </error-handler>
  </try>
</parallel-foreach>`,
        // the values that fix it, for the check script
        pass: {
          fe: '<!-- every order locks rows in the same order: warehouse, then sku -->',
          op: 'bulk-update',
          p1: '<db:bulk-input-parameters><![CDATA[#[',
          c: 'payload.lines orderBy ((l) -> l.warehouse ++ "|" ++ l.sku) map { qty: $.qty, warehouse: $.warehouse, sku: $.sku',
          pt: 'bulk-input-parameters',
          cl: 'bulk-update',
          fe2: ' ',
        },
        fields: {
          fe: { accept: (v) => v === '' || /^<!--.*-->$/.test(v), note: 'The For Each still updates one row at a time, so the order of the rows is still the order of arrival. Take it out and send the whole list in one bulk update.' },
          op: { accept: (v) => /^bulk-update$/.test(v), note: 'A plain update takes one row. The sorted list goes in one call, so the operation is db:bulk-update.' },
          p1: { accept: (v) => /^<db:bulk-input-parameters>\s*<!\[CDATA\[#\[$/.test(v), note: 'A bulk update reads its rows from db:bulk-input-parameters, with a DataWeave expression that returns the list.' },
          c: { accept: (v) => /^payload\.lines\s+orderBy\s*\(\s*\(?\s*\w+\s*\)?\s*->\s*\w+\.warehouse\s*\+\+\s*"\|"\s*\+\+\s*\w+\.sku\s*\)\s*map\s*\{\s*qty\s*:\s*\$\.qty\s*,\s*warehouse\s*:\s*\$\.warehouse\s*,\s*sku\s*:\s*\$\.sku$/.test(v), note: 'The lines must be sorted by warehouse and then sku, and each line must still send qty, warehouse and sku. Without the same sort in every order, the locks can still cross.' },
          pt: { accept: (v) => v === 'bulk-input-parameters', note: 'The closing tag must match the opening tag: db:bulk-input-parameters.' },
          cl: { accept: (v) => v === 'bulk-update', note: 'The closing tag must match the opening tag: db:bulk-update.' },
          fe2: { accept: (v) => v === '', note: 'The For Each is gone, so its closing tag must go too.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'reserve-stockFlow: 6,400 orders, 4 workers'],
          ['ERROR', 'reserve-stockFlow: DB:QUERY_EXECUTION ORA-00060: deadlock detected while waiting for resource, the rows are still locked in arrival order'],
        ],
      },
    },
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
      file: 'src/main/mule/stock-reservation-sync.xml',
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
      <db:sql><![CDATA[UPDATE STOCK_RESERVATION
   SET reserved_qty = reserved_qty + :qty
 WHERE warehouse = :warehouse AND sku = :sku]]></db:sql>
      <db:bulk-input-parameters><![CDATA[#[
        payload.lines orderBy ((l) -> l.warehouse ++ "|" ++ l.sku)
          map { qty: $.qty, warehouse: $.warehouse, sku: $.sku }]]]></db:bulk-input-parameters>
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
      where: ['src/main/mule/stock-reservation-sync.xml: the Try inside the Parallel For Each', 'The ORA-00060 trace file in the database diag trace directory, for the deadlock graph'],
      prevent: ['A code review rule: any flow that updates several rows in one transaction sorts them by key first', 'Alert on ORA-00060 in the logs, not only on failed orders'],
    },
  },

  {
    id: 'oracle-implicit-conversion',
    second: {
      title: 'Orders are not found because the number lost its leading zeros',
      symptom: 'The lookups take 2 ms again, but about 30% of the shipment events find no order and go back to the queue. Orders stay in PACKED.',
      error: 'No error: the lookup returns 0 rows for refs that exist in ORDERS',
      log: [
        ['WARN', 'shipment-eventFlow: no order found for ref 40018834, nack, delivery 3'],
        ['DEBUG', 'shipment-eventFlow: bind ORDER_REF = 40018834 (8 chars), index used, 0 rows'],
        ['INFO', 'shipment-eventFlow: ORDERS holds ORDER_REF 0040018834 (10 chars, padded with zeros)'],
      ],
      causes: [
        { label: 'The unique index is invalid, so the lookup cannot find rows that exist.', ok: false },
        { label: 'Bayline sends refs that Brightmart does not know, and the orders do not exist.', ok: false },
        { label: 'The number from the event became a string without its leading zeros, and ORDER_REF is stored as 10 characters padded with zeros.', ok: true },
        { label: 'The parameter type VARCHAR cuts the value, so only part of the ref is compared.', ok: false },
      ],
      fixWhere: 'src/main/mule/shipment-order-ref.xml: the db:input-parameters of the lookup, where orderRef is cast to String',
      fix: [
        { label: 'Cast the number to a String with a format of ten zeros, so 40018834 becomes 0040018834', ok: true, note: 'The key is built the same way the order system stores it, so the bind equals the column value and the unique index finds the row. The type stays VARCHAR, so the index is still used.', log: [['INFO', 'shipment-eventFlow: ref bound as 0040018834, 1 row found']] },
        { label: 'Compare with LIKE and a leading percent sign on ORDER_REF', ok: false, note: 'A pattern that starts with a wildcard cannot use the index, so the full scan of 40 million rows is back.' },
        { label: 'Change ORDER_REF to a NUMBER column', ok: false, note: 'It rewrites 40 million rows and breaks every other app that reads the padded text. The padding is part of the key.' },
        { label: 'Acknowledge the events that find no order, so the queue stays small', ok: false, note: 'The shipment status of those orders is lost and nobody sees it. A missing order is an error to fix, not to hide.' },
      ],
      deployed: [['INFO', 'shipment-eventFlow: all refs padded to 10 characters, lookups 2 ms, 0 orders not found']],
      lesson: 'The first fix made the lookup fast, and only then did the empty results show. A value that goes through a number loses its leading zeros, so check the stored format of a key and test with a key that starts with zeros.',
    },
    title: 'Number bind on a text column turns a key lookup into a full scan',
    severity: 'P2',
    error: 'No error: each order lookup takes 4 seconds in place of 2 milliseconds',
    symptom: 'Since Bayline switched to their new event version, every order lookup is slow, the database CPU is at 96% and the event queue grows.',
    story:
      'shipment-db-sync takes Bayline Carriers shipment events and finds the order by ORDER_REF in ORDERS, which holds 40 million rows. Yesterday Bayline moved to event version 2. Nothing fails, but each lookup now takes about 4 seconds and 9,000 events wait.',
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
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'Looking up an order by its reference now takes 4 seconds in place of 2 milliseconds, and the queue of shipment events keeps growing.',
        why: 'Bayline now sends the reference as a number, but the column in the database holds text. To compare the two, the database turns every stored reference into a number first, so it cannot use its index and reads all 40 million rows.',
        goal: 'Find out why the index is not used, then change the lookup file so the reference is sent as text and the column type is declared.',
      },
      terms: [
        ['Index', 'A sorted list the database keeps so it can find one row fast, like the index at the back of a book.'],
        ['Full table scan', 'The database reads every row of a table to find the one it wants. On a big table this is very slow.'],
        ['Bind value', 'The value the app sends for a placeholder such as :ref in the SQL.'],
        ['VARCHAR2', 'The Oracle column type for text. Here the order reference is stored as text.'],
        ['Execution plan', 'The steps the database chooses to run a query. It shows if an index is used.'],
      ],
      tools: [
        { id: 'plan', title: 'Execution plan of the slow query', relevant: true, text: 'Operation: TABLE ACCESS FULL on ORDERS, cost 41822\nFilter: TO_NUMBER("ORDER_REF") = :1\nBind :1 was sent as NUMBER, value 40018834', says: 'The database reads the whole table and wraps the column in TO_NUMBER. The value arrives as a number, not as text.' },
        { id: 'before', title: 'The plan of the same query yesterday', relevant: true, text: 'Operation: INDEX UNIQUE SCAN on ORDERS_REF_UK, cost 3\nAccess: "ORDER_REF" = :1\nBind :1 was sent as VARCHAR2, value 40018834', says: 'Yesterday the same query used the index, because the value was text. The only thing that changed is the type of the value.' },
        { id: 'xml', title: 'The flow file shipment-db-sync.xml', relevant: true, text: 'db:select  WHERE ORDER_REF = :ref\ndb:input-parameters  ref: payload.orderRef\nNo db:parameter-types block', says: 'The reference goes into the query as it arrives, with no cast to text and no declared type.' },
        { id: 'index', title: 'Status of the index ORDERS_REF_UK', relevant: false, text: 'INDEX_NAME     STATUS  UNIQUENESS\nORDERS_REF_UK  VALID   UNIQUE\nLast analyzed: 2026-11-02', says: 'The index exists and is valid. The database does not use it, but it is not broken.' },
        { id: 'awr', title: 'AWR report: top SQL by CPU', relevant: false, text: 'SQL_ID 3m8x1d2kq7w9a  executions 3,914\nCPU per execution 3.92 s, 91.4% of all CPU\nModule: shipment-db-sync', says: 'It shows that this one statement eats the CPU, but not why. You need the plan to see the reason.' },
        { id: 'mq', title: 'Anypoint MQ: bayline-shipment-events', relevant: false, text: 'Messages waiting or in flight: 9,000\nConsumers: 1\nDead letter queue: 0', says: 'The queue is long because every lookup is slow. It is a result of the problem, not the cause.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/shipment-db-sync.xml. Change this: the order lookup in shipment-eventFlow.',
          'Cast the value in the input parameters to a string, and declare the parameter type as VARCHAR above it. Add a short comment that says why.',
          '1. After the line WHERE ORDER_REF = :ref]]></db:sql> add <db:parameter-types> 2. After the line <db:parameter-types> add <db:parameter-type key="ref" type="VARCHAR"/> 3. After the line <db:parameter-type key="ref" type="VARCHAR"/> add </db:parameter-types> 4. After the line <db:input-parameters><![CDATA[#[{ ref: payload.orderRef add as String',
        ],
        template: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT ORDER_ID, STATUS FROM ORDERS
 WHERE ORDER_REF = :ref]]></db:sql>
  [[pt1|]]
    [[pt2|]]
  [[pt3|]]
  [[cm|]]
  <db:input-parameters><![CDATA[#[{ ref: payload.orderRef [[cast|]] }]]]></db:input-parameters>
</db:select>`,
        pass: {
          pt1: '<db:parameter-types>',
          pt2: '<db:parameter-type key="ref" type="VARCHAR"/>',
          pt3: '</db:parameter-types>',
          cm: '<!-- ORDER_REF is VARCHAR2: always bind it as text -->',
          cast: 'as String',
        },
        fields: {
          pt1: { accept: (v) => /^<db:parameter-types\s*>$/i.test(v), note: 'The parameter types block is not opened, so the driver still picks a type from the value.' },
          pt2: { accept: (v) => /^<db:parameter-type(?=[^>]*\bkey\s*=\s*["']ref["'])(?=[^>]*\btype\s*=\s*["']VARCHAR["'])[^>]*\/>$/i.test(v), note: 'The type of ref must be declared as VARCHAR, the type of the column.' },
          pt3: { accept: (v) => /^<\/db:parameter-types\s*>$/i.test(v), note: 'The parameter types block is not closed.' },
          cm: { accept: (v) => /^<!--.+-->$/.test(v), note: 'Leave a short comment that says why the value is bound as text.' },
          cast: { accept: (v) => /^as\s+String$/i.test(v), note: 'The value is still sent as a number. Cast it to a string.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'shipment-eventFlow: ORDERS lookup for ref 40031177 took 4,102 ms'],
          ['DEBUG', 'shipment-eventFlow: bind ORDER_REF as NUMBER, plan TABLE ACCESS FULL ORDERS'],
        ],
      },
    },
    quick: {
      options: [
        {
          label: 'Ask Bayline to send version 1 events again until the app is fixed',
          ok: true,
          note: 'Version 1 sends orderRef as a string, the bind is VARCHAR2 again, the index is used and the queue drains in minutes. Bayline plans to retire version 1, and when they switch back the full scans return.',
          log: [['INFO', 'Bayline: event version for subscriber brightmart set back to v1'], ['INFO', 'shipment-eventFlow: lookup 2 ms']],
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
      file: 'src/main/mule/shipment-db-sync.xml',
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
      where: ['src/main/mule/shipment-db-sync.xml: db:input-parameters and db:parameter-types of the lookup', 'DBMS_XPLAN.DISPLAY_CURSOR: Predicate Information and Peeked binds'],
      prevent: ['A contract test that sends the key both as a number and as a string', 'Alert on a statement whose CPU per execution jumps in AWR'],
    },
  },

  {
    id: 'oracle-no-query-timeout',
    second: {
      title: 'The partner retries every cancelled query at once',
      symptom: 'Store requests work, but every few minutes the pool shows 10 of 10 busy for 15 seconds and some store requests wait. The same partner requests keep coming.',
      error: 'HTTP 504 from get-price-historyFlow, then the same request again within a second',
      log: [
        ['WARN', 'get-price-historyFlow: query for category TOOLS cancelled after 15 s (ORA-01013), HTTP 504, client reports-svc'],
        ['DEBUG', 'API gateway: reports-svc sent the same GET /prices/history 6 times in 40 seconds, no delay between tries'],
        ['WARN', 'Pool: 10 of 10 connections busy, 4 store requests waited 6 s'],
      ],
      causes: [
        { label: 'queryTimeout is not applied, so the queries still run for minutes on the database.', ok: false },
        { label: 'The partner client retries each 504 at once, so the same heavy query runs again and again and fills the pool for 15 seconds each time.', ok: true },
        { label: 'maxRows is too high, and the queries return too much data to the caller.', ok: false },
        { label: 'The date range check lets requests of more than 92 days pass.', ok: false },
      ],
      fixWhere: 'API Manager: the policies of the price history API, per client ID',
      fix: [
        { label: 'Raise queryTimeout from 15 to 60 seconds', ok: false, note: 'Each partner try now holds a connection for 60 seconds, so the pool is busy four times longer. The retries stay.' },
        { label: 'Answer HTTP 500 in place of 504 for a cancelled query', ok: false, note: 'The client retries on a 500 as well. The status code does not slow the retries down.' },
        { label: 'Raise maxPoolSize from 10 to 40', ok: false, note: 'The retries fill 40 connections in the same way, and the database runs 40 heavy scans at once.' },
        { label: 'Add a Rate limiting policy for reports-svc of 5 requests a minute, and answer HTTP 429 with a Retry-After header', ok: true, note: 'The partner gets 429 for the extra tries before they reach Mule, so at most 5 heavy queries start each minute. Store clients keep their own limit and are not affected.', log: [['INFO', 'API Manager: rate limit 5 per minute applied to client reports-svc']] },
      ],
      deployed: [['INFO', 'API gateway: reports-svc 429 on 41 requests, pool 2 of 10 busy, store requests 150 ms']],
      lesson: 'The timeout made the failure quick, and a quick failure invites a quick retry. After you cap the work of one request, look at who repeats it and cap that too.',
    },
    title: 'Runaway queries hold every connection in the pool',
    severity: 'P1',
    error: 'DB:CONNECTIVITY: Could not obtain connection from data source (pool of 10 exhausted, timed out after 30 s)',
    symptom: 'The price API stops answering. Every request fails after 30 seconds while 10 queries run on the database for over 20 minutes.',
    story:
      'price-history-api answers store and partner requests for price history from PRICE_HISTORY (900 million rows). Tonight the API stopped answering: every request fails with a pool timeout.',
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
      { title: 'The connection in price-history-api.xml', text: CONN },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The price API stops answering. Every request fails after 30 seconds, and 10 queries have been running on the database for over 20 minutes.',
        why: 'A partner asks for five years of history for whole categories. The select has no time limit, so each of these queries runs for half an hour and keeps one connection. The pool has only 10 connections, so ten such requests use all of them and every other request waits and fails.',
        goal: 'Find out what holds the connections, then change the file so a request can ask for a limited date range and a query can never run longer than 15 seconds.',
      },
      terms: [
        ['Connection pool', 'A fixed set of open database connections that the requests share. When all are busy, the next request has to wait.'],
        ['queryTimeout', 'The number of seconds after which the driver cancels a statement on the database and frees the connection.'],
        ['maxRows', 'The most rows the select will read. Extra rows are not fetched.'],
        ['Full table scan', 'The database reads a very large part of a table to answer one query. On 900 million rows this takes many minutes.'],
        ['Validation', 'A check at the start of the flow that stops a bad request before it reaches the database.'],
      ],
      tools: [
        { id: 'sessions', title: 'Database sessions of price-history-api', relevant: true, text: 'SID 311 ACTIVE, last_call_et 1490 s, same sql_id 9fz0w1b8c4r2t\nSID 318 ACTIVE, last_call_et 1402 s\n8 more ACTIVE sessions, 1,100 to 1,380 s', says: 'Ten sessions run the same statement for over 20 minutes. They are what holds all 10 pool connections.' },
        { id: 'gateway', title: 'API gateway log, partner requests', relevant: true, text: 'GET /prices/history?category=GARDEN&from=2021-11-01&to=2026-11-01   partner reports-svc\nGET /prices/history?category=TOOLS&from=2021-11-01&to=2026-11-01    partner reports-svc', says: 'One partner asks for five years of a whole category. Nothing in the flow limits the size of the request.' },
        { id: 'xml', title: 'The flow file price-history-api.xml', relevant: true, text: 'validation:is-not-null  from and to only\ndb:select  config-ref Oracle_DB\nNo queryTimeout, no maxRows, no limit on the date range', says: 'The flow only checks that the dates are there. The select has no time limit and no row limit.' },
        { id: 'pool', title: 'The pool settings in price-history-api.xml', relevant: false, text: 'maxPoolSize 10, minPoolSize 2\nmaxWait 30 SECONDS', says: 'The pool size explains why ten queries fill it, but a bigger pool only fills later. It is not the cause.' },
        { id: 'index', title: 'Indexes on PRICE_HISTORY', relevant: false, text: 'PRICE_HISTORY_PK  VALID\nPRICE_HISTORY_CAT_IX  VALID  (category, valid_from)', says: 'The indexes exist and are valid. A query for five years of a category still has to read hundreds of millions of rows.' },
        { id: 'cpu', title: 'Database CPU and disk', relevant: false, text: 'CPU 38%\nWait event: direct path read\nOther apps: normal response times', says: 'The load is a result of the ten long queries. It does not show what lets them start.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/price-history-api.xml. Change this: the validation and the Database Select of get-price-historyFlow.',
          'Add a validation that the range is at most 92 days, with a message. On the select, add queryTimeout from a property, the unit SECONDS, and maxRows 5000.',
          '1. After the line <validation:is-not-null value="#[attributes.queryParams.to]"/> add <validation:is-true expression="#[(attributes.queryParams.to as Date -attributes.queryParams.from as Date).days &lt;= 92]" 2. After the line <validation:is-true expression="#[(attributes.queryParams.to as Date -attributes.queryParams.from as Date).days &lt;= 92]" add message="Date range is limited to 92 days, use the nightly extract for more"/> 3. In <db:select>, replace config-ref="Oracle_DB"> with config-ref="Oracle_DB" queryTimeout="${db.queryTimeoutSeconds}" queryTimeoutUnit="SECONDS" maxRows="5000">',
        ],
        template: `<validation:is-not-null value="#[attributes.queryParams.from]"/>
<validation:is-not-null value="#[attributes.queryParams.to]"/>
[[v1|]]
[[v2|]]
<db:select [[sel|config-ref="Oracle_DB">]]
  <db:sql><![CDATA[SELECT sku, store_id, price, valid_from
  FROM PRICE_HISTORY
 WHERE (sku = :sku OR category = :category)
   AND valid_from BETWEEN :fromDate AND :toDate]]></db:sql>
  <db:input-parameters>#[{ ... }]</db:input-parameters>
</db:select>`,
        pass: {
          v1: '<validation:is-true expression="#[(attributes.queryParams.to as Date - attributes.queryParams.from as Date).days &lt;= 92]"',
          v2: 'message="Date range is limited to 92 days, use the nightly extract for more"/>',
          sel: 'config-ref="Oracle_DB" queryTimeout="${db.queryTimeoutSeconds}" queryTimeoutUnit="SECONDS" maxRows="5000">',
        },
        fields: {
          v1: { accept: (v) => /^<validation:is-true\s+expression\s*=\s*"[^"]*\.days\s*(&lt;|<)=?\s*\d+[^"]*"$/i.test(v) && /(&lt;|<)=?\s*(92|93|90|31|30|62|60)\b/.test(v), note: 'The date range is not limited. Use validation:is-true with an expression that checks the days between to and from against a maximum such as 92.' },
          v2: { accept: (v) => /^message\s*=\s*"[^"]{5,}"\s*\/>$/.test(v), note: 'The validation needs a message that tells the caller what to do, and it must close the tag with />.' },
          sel: { accept: (v) => /config-ref\s*=\s*"Oracle_DB"/.test(v) && /queryTimeout\s*=\s*"(\$\{[\w.]+\}|\d+)"/.test(v) && /queryTimeoutUnit\s*=\s*"SECONDS"/i.test(v) && /maxRows\s*=\s*"\d{1,4}"/.test(v) && />$/.test(v), note: 'The select still has no limit. It needs queryTimeout (from a property), queryTimeoutUnit and maxRows, and it must keep the config-ref and end with >.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'get-price-historyFlow: GET /prices/history category TOOLS 5 years, query running for 1,214 s'],
          ['ERROR', 'get-price-historyFlow: DB:CONNECTIVITY Could not obtain connection from data source'],
        ],
      },
    },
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
      file: 'src/main/mule/price-history-api.xml',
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
          after: `<validation:is-not-null value="#[attributes.queryParams.from]"/>
<validation:is-not-null value="#[attributes.queryParams.to]"/>
<validation:is-true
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
      where: ['src/main/mule/price-history-api.xml: queryTimeout and maxRows on db:select, the validation', 'src/main/resources/config.yaml: db.queryTimeoutSeconds'],
      prevent: ['A project template rule: no db:select without queryTimeout', 'A rate limit or SLA tier policy on the API for partner clients'],
    },
  },

  {
    id: 'oracle-ora-12519-pool-sizing',
    second: {
      title: 'The pool grows one connection at a time when the sale starts',
      symptom: 'No more ORA-12519, but at 08:00 the first minute of the sale is slow. Orders take 4 to 6 seconds, then everything is fast again.',
      error: 'No error: POST /orders takes 4,820 ms in the first minute, 120 ms afterwards',
      log: [
        ['WARN', 'Pool: replica-3 grew from 3 to 4 connections, new connection took 940 ms, 41 requests waiting'],
        ['WARN', 'post-orderFlow: POST /orders took 4,820 ms at 08:00:12, pool 3 of 12 open'],
        ['INFO', 'v$resource_limit: processes 214 of 400, order-capture-api 40 sessions, 0 ORA-12519'],
      ],
      causes: [
        { label: 'The database is out of processes again and refuses new sessions.', ok: false },
        { label: 'maxPoolSize of 12 is too low, so the requests wait for a free connection all day.', ok: false },
        { label: 'The pool shrank to 2 connections while idle and opens only one new connection at a time, each taking about 1 second, when the burst arrives.', ok: true },
        { label: 'The listener maxConcurrency is set too low, so requests are rejected by Mule.', ok: false },
      ],
      fixWhere: 'src/main/resources/config.yaml and the Oracle_DB pooling profile in order-capture-api.xml: db.pool.min and acquireIncrement',
      fix: [
        { label: 'Raise maxPoolSize to 40 so the burst has room', ok: false, note: 'The pool has room already, 3 of 12 are open. The wait is for connections to be opened, and 40 per replica breaks the 80 session budget.' },
        { label: 'Set db.pool.min to 6 and acquireIncrement to 3, inside the same session budget', ok: true, note: '6 connections per replica stay open, which is 36 sessions in all and under the budget of 80. A burst opens 3 at a time, so the pool is ready in a few hundred milliseconds. maxIdleTime still gives back any connection above 6.', log: [['INFO', 'Oracle_DB pool: minPoolSize 6, acquireIncrement 3']] },
        { label: 'Raise maxWait from 10 to 60 seconds', ok: false, note: 'The requests wait longer for a connection, and the first minute of the sale is as slow as before.' },
        { label: 'Remove maxIdleTime, so no connection is ever closed', ok: false, note: 'It would keep the connections, but the pool then holds up to 12 per replica all night and the sessions that were given back to the budget are taken again.' },
      ],
      deployed: [['INFO', 'post-orderFlow: first minute of the sale 130 ms, pool 6 of 12 open at 07:59, 38 sessions']],
      lesson: 'Shrinking the pool to fit the budget made it start small, and the cost of growing shows only at a sudden burst. Size the minimum for the first minute of the peak, not for the quiet night.',
    },
    title: 'Scale out runs the database out of processes',
    severity: 'P1',
    error: 'DB:CONNECTIVITY: ORA-12519, TNS:no appropriate service handler found',
    symptom: 'After scaling to 6 replicas for the sale, new replicas cannot connect, and other apps on the same database start failing too.',
    story:
      'order-capture-api writes web orders for Brightmart to Oracle. For tonight sale it was scaled from 2 to 6 replicas. Since 01:00 new connections fail with ORA-12519, and invoice-db-sync on the same database fails as well.',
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
        title: 'The pool in order-capture-api.xml',
        text: `<db:pooling-profile maxPoolSize="50" minPoolSize="20"
    acquireIncrement="5" maxWait="30" maxWaitUnit="SECONDS"/>`,
      },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'During the sale, new copies of the order app cannot connect to the database, and another app on the same database fails too.',
        why: 'The app was scaled from 2 to 6 copies. Each copy keeps between 20 and 50 connections open, so together they can take up to 300 of the 400 processes the database allows for all apps.',
        goal: 'Find which limit was hit, then size the pool of each copy from a fixed budget of sessions.',
      },
      terms: [
        ['Replica', 'One running copy of the app. Scaling out adds replicas.'],
        ['Connection pool', 'A set of database connections the app keeps open and reuses.'],
        ['Session', 'One connection as the database sees it. The database can hold only a fixed number of them.'],
        ['ORA-12519', 'The database listener refuses a new connection because it has no free process to give.'],
        ['Idle connection', 'A connection that is open but not in use at that moment.'],
      ],
      tools: [
        { id: 'limit', title: 'Database: resource limits', relevant: true, text: 'processes   in use 399   limit 400\nsessions    in use 412   limit 624', says: 'The database has run out of processes. 399 of 400 are used, so the next connection is refused.' },
        { id: 'sessions', title: 'Database: sessions of the app user, by machine', relevant: true, text: 'order-capture-0   inactive 44   active 3\norder-capture-1   inactive 46\n6 replicas, 262 sessions, 19 active', says: 'Most of the sessions are open and idle. Only 19 of 262 are doing work.' },
        { id: 'pool', title: 'The pool in order-capture-api.xml', relevant: true, text: 'db:pooling-profile\n  maxPoolSize="50" minPoolSize="20"\n  acquireIncrement="5" maxWait="30"', says: 'Each replica keeps at least 20 connections and may open 50. With 6 replicas that is 120 to 300 sessions.' },
        { id: 'runtime', title: 'Runtime Manager: the 6 replicas', relevant: false, text: 'Status: running, 6 of 6\nCPU 34%, heap 52%\nRestarts in the last hour: 0', says: 'The app itself is healthy. Nothing is wrong inside the workers.' },
        { id: 'net', title: 'Network check from a replica to the database', relevant: false, text: 'tnsping oracle-scan: OK (3 ms)\nPacket loss: 0%', says: 'The network works. The refusal comes from the database, not from the path to it.' },
        { id: 'dbload', title: 'Database CPU and disk', relevant: false, text: 'CPU 27%\nDisk wait 2 ms\nNo slow SQL in the last hour', says: 'The database is not slow. It is full of connections, not busy with work.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/order-capture-api.xml. Change this: the Oracle_DB pooling profile, with sizes from config.yaml.',
          'Take the budget of 80 sessions for the app and divide it by 6 copies. Keep few connections open when idle, give idle ones back after a while, fail fast on a busy pool, and let the flow accept only as many requests as the pool has connections.',
          '1. In <db:pooling-profile>, replace 50 with ${db.pool.max} 2. In <db:pooling-profile>, replace 20 with ${db.pool.min} 3. In <db:pooling-profile>, replace 5 with 1 4. After the line acquireIncrement="1" add maxIdleTime="300" 5. In <db:pooling-profile>, replace 30 with 10 6. After the line </db:config> add <flow name="post-orderFlow" maxConcurrency="${db.pool.max}"> <http:listener config-ref="Api_Listener" path="/orders" allowedMethods="POST"/> ... </flow>',
        ],
        template: `[[c|]]
<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="[[max|50]]" minPoolSize="[[min|20]]"
        acquireIncrement="[[inc|5]]" [[idle|]] maxWait="[[wait|30]]" maxWaitUnit="SECONDS"/>
  </db:oracle-connection>
</db:config>

[[flow|]]`,
        pass: {
          c: '<!-- config.yaml: db.pool.max: 12, db.pool.min: 2 (budget 80 sessions / 6 replicas) -->',
          max: '${db.pool.max}',
          min: '${db.pool.min}',
          inc: '1',
          idle: 'maxIdleTime="300"',
          wait: '10',
          flow: '<flow name="post-orderFlow" maxConcurrency="${db.pool.max}"> <http:listener config-ref="Api_Listener" path="/orders" allowedMethods="POST"/> ... </flow>',
        },
        fields: {
          c: { accept: (v) => /^<!--.+-->$/.test(v), note: 'Leave a short comment that says where the pool sizes come from and what the budget is.' },
          max: { accept: (v) => /^\$\{db\.pool\.max\}$/.test(v) || (/^\d+$/.test(v) && Number(v) >= 4 && Number(v) <= 13), note: 'The pool can still open more connections than the budget allows. 6 replicas times the maximum must stay within 80 sessions.' },
          min: { accept: (v) => /^\$\{db\.pool\.min\}$/.test(v) || (/^\d+$/.test(v) && Number(v) <= 6), note: 'Too many connections stay open when nobody uses them. Keep only a few open.' },
          inc: { accept: (v) => /^[1-3]$/.test(v), note: 'The pool grows by too many connections at once. Grow it by 1 to 3.' },
          idle: { accept: (v) => { const m = /^maxIdleTime\s*=\s*["']?(\d+)["']?$/i.exec(v); return !!m && Number(m[1]) >= 30 && Number(m[1]) <= 900 }, note: 'Idle connections are never given back. Set maxIdleTime to a few minutes, in seconds.' },
          wait: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 5 && Number(v) <= 20, note: 'A request waits 30 seconds for a connection. Fail faster, between 5 and 20 seconds.' },
          flow: { accept: (v) => { const m = /<flow\b[^>]*\bmaxConcurrency\s*=\s*["'](\$\{db\.pool\.max\}|\d+)["']/i.exec(v); return !!m && /<\/flow>\s*$/.test(v) && (m[1].startsWith('$') || Number(m[1]) <= 13) }, note: 'The flow accepts more requests at once than the pool has connections. Set maxConcurrency to the maximum of the pool.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'replica-4 Oracle_DB: DB:CONNECTIVITY ORA-12519, TNS:no appropriate service handler found'],
          ['WARN', 'v$resource_limit: processes 398 of 400, the pools still ask for more sessions than the database has'],
        ],
      },
    },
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
      file: 'src/main/mule/order-capture-api.xml',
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
      where: ['src/main/mule/order-capture-api.xml: db:pooling-profile of Oracle_DB', 'src/main/resources/config.yaml: db.pool.max and db.pool.min per environment', 'v$resource_limit and v$session grouped by machine'],
      prevent: ['Every scale out plan multiplies pool size by replicas and checks it against the database budget', 'Alert when processes go above 85% of the limit'],
    },
  },

  {
    id: 'oracle-firewall-idle-drop',
    second: {
      title: 'The hourly connect fails in a login storm at minute 5',
      symptom: 'The connection resets are gone, but about once a day the run at minute 5 fails to connect at all and the invoices wait for the next hour.',
      error: 'DB:CONNECTIVITY: ORA-17002: IO Error: The Network Adapter could not establish the connection',
      log: [
        ['WARN', 'invoice-hourlyFlow: 01:05 connect to oracle-scan took 11,800 ms, reconnect 1 of 3'],
        ['DEBUG', 'listener.log: 01:05:00 to 01:05:12, 212 connect requests, listener queue of 128 full'],
        ['ERROR', 'invoice-hourlyFlow: DB:CONNECTIVITY ORA-17002: IO Error: The Network Adapter could not establish the connection'],
      ],
      causes: [
        { label: 'The firewall still drops idle connections, and the pool hands out a dead one.', ok: false },
        { label: 'The database password expired, so the login is refused.', ok: false },
        { label: 'testConnectionOnCheckout runs a slow validation query that times out.', ok: false },
        { label: 'The pool is empty between runs, so each run opens a new connection at minute 5, the same moment many other jobs log in, and the listener queue is full.', ok: true },
      ],
      fixWhere: 'src/main/mule/invoice-hourly.xml: the Scheduler of invoice-hourlyFlow',
      fix: [
        { label: 'Set minPoolSize back to 5 so connections are always ready', ok: false, note: 'Idle connections are dropped by the firewall again after 30 minutes, and the first fix is undone.' },
        { label: 'Change the reconnection to reconnect-forever with a frequency of 10000', ok: false, note: 'The run waits and tries again while the listener queue stays full at the top of the hour, and the run can be late by many minutes.' },
        { label: 'Move the Scheduler to a cron expression for minute 17, away from the top of the hour', ok: true, note: 'At minute 17 the listener has no queue, so the new connection opens in 1 second and the run starts on time. The idle limit and the connection test from the first fix stay.', log: [['INFO', 'Scheduler: invoice-hourlyFlow cron 0 17 * * * ?']] },
        { label: 'Raise maxIdleTime from 600 to 3000 seconds', ok: false, note: 'It keeps connections for 50 minutes, longer than the 30 minute firewall timeout, so the dropped connections return.' },
      ],
      deployed: [['INFO', 'invoice-hourlyFlow: 01:17 run, connect took 410 ms, 212 invoices sent']],
      lesson: 'Closing idle connections means every run logs in again, and logins are not free at the busiest minute. When a flow opens a connection per run, look at what else starts at the same time.',
    },
    title: 'Firewall drops idle connections, first run each hour fails',
    severity: 'P2',
    error: 'DB:CONNECTIVITY: ORA-17002: IO Error: Connection reset (java.net.SocketException: Connection reset)',
    symptom: 'The hourly sync fails on its first query every hour with a connection reset, then works on the retry an hour later.',
    story:
      'invoice-db-sync copies new invoices from Oracle to the finance platform every hour. Last month the database moved behind a new firewall. Now the first query of each run fails with a connection reset, so each hour of invoices arrives an hour late.',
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
        title: 'The pool in invoice-db-sync.xml',
        text: `<db:pooling-profile maxPoolSize="5" minPoolSize="5"
    testConnectionOnCheckout="false"/>`,
      },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The hourly invoice sync fails on its first query of every run with a connection reset.',
        why: 'A firewall in front of the database silently drops a connection that was idle for 30 minutes. The app keeps its connections open for the whole hour between two runs, so the first query goes to a dead connection.',
        goal: 'Find the idle limit of the firewall, then set the pool to close idle connections early, test a connection before use, and reconnect.',
      },
      terms: [
        ['Firewall', 'A network guard between the app and the database. It can remove connections it thinks nobody uses.'],
        ['Idle timeout', 'How long a connection may stay unused before the firewall removes it. Here it is 30 minutes.'],
        ['Silent drop', 'The firewall removes the connection and tells neither side, so both still think it is open.'],
        ['Connection reset', 'The error the app gets when it uses a connection that no longer exists.'],
        ['Pool', 'The set of database connections the app keeps ready.'],
      ],
      tools: [
        { id: 'fw', title: 'Firewall policy for the database port (network team)', relevant: true, text: 'rule 4120  app subnet to oracle-scan:1521  allow\nTCP idle timeout: 1800 s\nOn expiry: session removed, no reset sent', says: 'The firewall removes a connection after 30 minutes without traffic, and nobody is told.' },
        { id: 'listener', title: 'Database listener.log', relevant: true, text: '01:05:02  connect from the app, service FINP_APP\nTNS-12537: connection closed\nold session from 10.20.4.17, last call 3,602 s ago', says: 'The database sees sessions that were last used over an hour ago, longer than the firewall allows.' },
        { id: 'pool', title: 'The pool in invoice-db-sync.xml', relevant: true, text: 'db:pooling-profile\n  maxPoolSize="5" minPoolSize="5"\n  testConnectionOnCheckout="false"', says: 'Five connections always stay open and none is tested before it is used.' },
        { id: 'alert', title: 'Database alert log and space', relevant: false, text: 'No errors in the last 24 hours\nTablespaces: 61% used', says: 'The database is healthy. It never saw a problem, because the firewall removed the session in between.' },
        { id: 'finance', title: 'The finance platform that receives the invoices', relevant: false, text: 'POST /invoices: 200 in 180 ms\nErrors in the last 24 hours: 0', says: 'The finance side works. The run fails before it sends anything.' },
        { id: 'runtime', title: 'Runtime Manager: the app', relevant: false, text: 'CPU 3%, heap 30%\nRestarts in the last day: 0\nFlow runs every hour at minute 5', says: 'The app is fine. It only works once an hour.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/invoice-db-sync.xml. Change this: the Oracle_DB connection, pooling profile and reconnection.',
          'Let the pool empty between runs, close idle connections well before 30 minutes, test a connection before use, and add a reconnection block with a few tries.',
          '1. After the line user="${oracle.user}" password="${secure::oracle.password}"> add <reconnection> <reconnect count="3" frequency="5000"/> </reconnection> 2. In <db:pooling-profile>, replace 5 with 0 3. After the line <db:pooling-profile maxPoolSize="5" minPoolSize="0" add maxIdleTime="600" 4. In <db:pooling-profile>, replace false with true',
        ],
        template: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    [[recon|]]
    [[cm|]]
    <db:pooling-profile maxPoolSize="5" minPoolSize="[[min|5]]"
        [[idle|]] testConnectionOnCheckout="[[test|false]]"/>
  </db:oracle-connection>
</db:config>`,
        pass: {
          recon: '<reconnection> <reconnect count="3" frequency="5000"/> </reconnection>',
          cm: '<!-- idle limit below the 1800 s firewall timeout -->',
          min: '0',
          idle: 'maxIdleTime="600"',
          test: 'true',
        },
        fields: {
          recon: { accept: (v) => /^<reconnection>\s*<reconnect(?=[^>]*\bcount\s*=\s*["']?[1-9]\d*["']?)(?=[^>]*\bfrequency\s*=\s*["']?\d+["']?)[^>]*\/>\s*<\/reconnection>$/i.test(v), note: 'There is no reconnection block with a number of tries and a pause, so a short network problem is not covered.' },
          cm: { accept: (v) => /^<!--.+-->$/.test(v), note: 'Leave a short comment that says why the idle limit is chosen.' },
          min: { accept: (v) => /^0$/.test(v), note: 'The pool keeps connections open between the runs. Let it empty, so nothing sits idle for an hour.' },
          idle: { accept: (v) => { const m = /^maxIdleTime\s*=\s*["']?(\d+)["']?$/i.exec(v); return !!m && Number(m[1]) > 0 && Number(m[1]) < 1800 }, note: 'Idle connections are not closed before the firewall drops them. Set maxIdleTime below 1800 seconds.' },
          test: { accept: (v) => /^true$/i.test(v), note: 'A dead connection is still handed out without a test.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'invoice-hourlyFlow: DB:CONNECTIVITY ORA-17002: IO Error: Connection reset'],
          ['WARN', 'invoice-hourlyFlow: run of 01:05 skipped, invoices wait for the next hour'],
        ],
      },
    },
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
      file: 'src/main/mule/invoice-db-sync.xml',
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
      where: ['src/main/mule/invoice-db-sync.xml: db:pooling-profile and reconnection of Oracle_DB', 'The firewall policy: the TCP idle timeout for the database port'],
      prevent: ['Ask the network team for the idle timeout of every firewall in front of a database or server', 'Ask the DBA to set SQLNET.EXPIRE_TIME in the database sqlnet.ora, so the database probes idle sessions and the firewall sees traffic on them'],
    },
  },

  {
    id: 'oracle-open-cursors',
    second: {
      title: 'The export finishes, but each address lookup scans the whole table',
      symptom: 'The ORA-01000 error is gone and the file is sent, but the export now needs 1 hour 50 minutes and it is ready after the 03:00 cut-off.',
      error: 'No error: customers.csv is written at 02:50, 2.4 seconds per customer lookup',
      log: [
        ['WARN', 'customer-exportFlow: customer 1,200 of 2,600 after 52 min, 2.4 s per lookup'],
        ['DEBUG', 'customer-exportFlow: lookup plan TABLE ACCESS FULL CUSTOMER_ADDRESS, 30,100,000 rows'],
        ['INFO', 'v$open_cursor: export session holds 4 cursors, database CPU 31%'],
      ],
      causes: [
        { label: 'CUSTOMER_ADDRESS has no useful index for the lookup, and each of the 2,600 lookups reads all 30 million rows.', ok: true },
        { label: 'The cursors leak again and the export slows down as they pile up.', ok: false },
        { label: 'The SFTP Write is slow, so the file is late at the end.', ok: false },
        { label: 'The database CPU is busy with other jobs and each statement waits for CPU.', ok: false },
      ],
      fixWhere: 'src/main/mule/customer-export-select.xml: the customer select and the lookup inside the For Each',
      fix: [
        { label: 'Put a Cache scope with a 1 hour TTL around the lookup', ok: false, note: 'Each customer is looked up once, so the cache never answers a second request. Every lookup is still a full scan.' },
        { label: 'Run the lookups in a Parallel For Each with maxConcurrency 8', ok: false, note: 'Eight full scans at the same time. The database reads the table 8 times as fast, and the CPU and the disk are taken for other apps.' },
        { label: 'Add an INDEX hint with the name of the address table index to the lookup', ok: false, note: 'There is no index on customer_id and type to name, and a hint cannot create one. The plan stays a full scan.' },
        { label: 'Replace the lookup with one LEFT JOIN to CUSTOMER_ADDRESS in the customer select, and remove the lookup from the For Each', ok: true, note: 'The database reads the address table once with a hash join, in about 40 seconds, in place of 2,600 times. The loop only reads the flag from the row, so there is no query per customer and no cursor per customer.', log: [['INFO', 'customer-exportFlow: one select with LEFT JOIN, 2,600 customers in 41 s']] },
      ],
      deployed: [['INFO', 'customer-exportFlow: customers.csv written at 01:04, 2,600 rows']],
      lesson: 'The old failure stopped the loop at customer 300, so nobody had seen the speed of a full run. After you fix a loop that never finished, run it to the end and look at the time per row.',
    },
    title: 'Lookup in a loop leaves a cursor open per row',
    severity: 'P1',
    error: 'DB:QUERY_EXECUTION: ORA-01000: maximum open cursors exceeded',
    symptom: 'The customer export dies after about 300 customers every night with ORA-01000, and no file is sent.',
    story:
      'customer-db-export builds the nightly customer file for Brightmart: it reads the active customers and looks up the billing address of each one. Since last week the export fails every night at the same point and no file is sent.',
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
        title: 'The lookup in customer-db-export.xml',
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
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The nightly customer export stops after about 300 customers, and no file is sent.',
        why: 'For each customer the flow runs one query for the address, and every query leaves a cursor open. The database allows 300 open cursors for one session, so the next query is refused.',
        goal: 'Find why the cursors stay open, then change the lookup so each result is read to the end and its cursor is closed inside the loop.',
      },
      terms: [
        ['Cursor', 'The handle the database keeps open while a query result is being read.'],
        ['ORA-01000', 'The database refuses a new cursor because the session already has the maximum.'],
        ['Stream', 'A result that is read row by row when asked for. Its cursor stays open until it is read to the end.'],
        ['open_cursors', 'The database setting for how many cursors one session may keep open. Here it is 300.'],
        ['For Each', 'A loop in the flow. Here it runs once for each customer.'],
      ],
      tools: [
        { id: 'cursors', title: 'Database: open cursors of the export session', relevant: true, text: 'Session 207: 300 open cursors\nopen_cursors limit: 300', says: 'The session sits exactly at the limit. One cursor is open for every lookup done so far.' },
        { id: 'xml', title: 'The flow file customer-db-export.xml', relevant: true, text: 'foreach over the customers\n  db:select CUSTOMER_ADDRESS, target="addr"\n  set-variable hasBill = not isEmpty(vars.addr)', says: 'Each round runs a select and only checks isEmpty on it, so the result is never read to the end.' },
        { id: 'log', title: 'Application log of the last run', relevant: true, text: 'customer-exportFlow: 2100 active customers\nDB:QUERY_EXECUTION ORA-01000, customer 300\ncustomers.csv not written', says: 'It fails at the same customer every night. This is a limit, not a random error.' },
        { id: 'sftp', title: 'The SFTP server that receives the file', relevant: false, text: 'Login ok\nFolder /customers: writable, 118 GB free\nNo file received tonight', says: 'The server is fine. No file arrived because the export stopped before it wrote one.' },
        { id: 'runtime', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap 38%, CPU 12%\nRestarts in the last day: 0', says: 'The app has plenty of memory. This is not a memory problem.' },
        { id: 'pool', title: 'The connection pool Oracle_DB', relevant: false, text: 'Pool: 1 of 10 connections busy\nWaiting requests: 0', says: 'The app uses a single connection. The limit is on cursors in that one session, not on the number of connections.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/customer-db-export.xml. Change this: the address lookup inside the For Each of customer-exportFlow.',
          'Remove the target from the select, then add a transform that turns the payload into a list and stores it in the variable addr. Add a short comment above it.',
          '1. Replace <db:select config-ref="Oracle_DB" target="addr"> with <db:select config-ref="Oracle_DB"> 2. After the line <!-- read the stream to the end: the cursor is closed here --> add <ee:transform> <ee:variables> <ee:set-variable variableName="addr"><![CDATA[%dw 2.0 output application/java --- payload as Array]]></ee:set-variable> </ee:variables> </ee:transform>',
        ],
        template: `<foreach collection="#[payload]">
  [[tgt|<db:select config-ref="Oracle_DB" target="addr">]]
    <db:sql>SELECT line1, city, zip FROM CUSTOMER_ADDRESS
            WHERE customer_id = :id AND type = 'BILL'</db:sql>
    <db:input-parameters>#[{ id: payload.customerId }]</db:input-parameters>
  </db:select>
  [[cm|]]
  [[tr|]]
  <set-variable variableName="hasBill" value="#[not isEmpty(vars.addr)]"/>
</foreach>`,
        pass: {
          tgt: '<db:select config-ref="Oracle_DB">',
          cm: '<!-- read the stream to the end: the cursor is closed here -->',
          tr: '<ee:transform> <ee:variables> <ee:set-variable variableName="addr"><![CDATA[%dw 2.0 output application/java --- payload as Array]]></ee:set-variable> </ee:variables> </ee:transform>',
        },
        fields: {
          tgt: { accept: (v) => /^<db:select\s+config-ref\s*=\s*["']Oracle_DB["']\s*>$/i.test(v), note: 'The select still sends its result to the variable addr, so nobody reads the stream to the end.' },
          cm: { accept: (v) => /^<!--.+-->$/.test(v), note: 'Leave a short comment that says why the result is read here.' },
          tr: { accept: (v) => /<ee:transform>/i.test(v) && /variableName\s*=\s*["']addr["']/.test(v) && /output\s+application\/java/.test(v) && /payload\s+as\s+Array/.test(v) && /<\/ee:transform>\s*$/i.test(v), note: 'Nothing reads the result to the end. Add a transform that stores payload as Array in the variable addr, in the Java format.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'customer-exportFlow: 2100 active customers'],
          ['ERROR', 'customer-exportFlow: DB:QUERY_EXECUTION ORA-01000: maximum open cursors exceeded, customer 300'],
        ],
      },
    },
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
      file: 'src/main/mule/customer-db-export.xml',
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
      where: ['src/main/mule/customer-db-export.xml: the db:select inside the foreach', 'v$open_cursor grouped by sid, while the export runs'],
      prevent: ['Avoid a Database Select per row inside a loop: join or bulk read first', 'Test loops with more rows than the database open_cursors value'],
    },
  },

  {
    id: 'oracle-clob-heap',
    second: {
      title: 'The disk buffer fills the worker disk',
      symptom: 'The heap is flat now, but the sync stops at row 190,000 with a disk error, and the products after it never reach the catalog.',
      error: 'java.io.IOException: No space left on device (repeatable-file-store-iterable)',
      log: [
        ['WARN', 'Runtime: heap 31%, worker disk 7.6 GB of 8 GB used by the stream buffer'],
        ['ERROR', 'content-syncFlow: java.io.IOException: No space left on device, batch {n}'],
        ['DEBUG', 'content-syncFlow: batches are read once, 190,000 rows sent, buffer holds all rows read so far'],
      ],
      causes: [
        { label: 'The heap is full again and the JVM runs out of memory.', ok: false },
        { label: 'The catalog platform refuses the batches, and the retries pile up on the disk.', ok: false },
        { label: 'The file store keeps every row that was read so the stream can be read again, but each batch is read only once, so the buffer grows to the size of the table.', ok: true },
        { label: 'fetchSize of 200 is too high and the driver writes the extra rows to the disk.', ok: false },
      ],
      fixWhere: 'src/main/mule/content-select.xml: the streaming strategy of the Database Select',
      fix: [
        { label: 'Scale the worker to 1 vCore for the bigger disk', ok: false, note: 'The table keeps growing, and a 12 GB disk fills at 290,000 rows. It also pays for a disk to hold data that is never read twice.' },
        { label: 'Lower inMemoryObjects from 200 to 20', ok: false, note: 'It changes how many rows stay in memory, not how many are written to the disk. The file still grows to the size of the table.' },
        { label: 'Delete the temp files with a Scheduler every hour', ok: false, note: 'The stream is still reading from those files, so deleting them breaks the sync with a closed stream error.' },
        { label: 'Use a non repeatable iterable on the select, because the For Each reads each row once', ok: true, note: 'Rows are passed to the batch and forgotten, so there is no buffer on the disk or in memory. The For Each reads the stream once, so this is safe here, where it was not before the batches.', log: [['INFO', 'content-syncFlow: non-repeatable-iterable, worker disk use 0.2 GB']] },
      ],
      deployed: [['INFO', 'content-syncFlow: 240,000 products sent, disk 0.2 GB, heap 30%']],
      lesson: 'A buffer that fixes memory can move the same pile to the disk, and a bigger table only shows it later. When the flow reads each row once, ask why anything is kept.',
    },
    title: 'Large text column is read into memory for all rows at once',
    severity: 'P2',
    error: 'java.lang.OutOfMemoryError: Java heap space (DB:CONNECTIVITY, worker restarted)',
    symptom: 'The nightly product content sync runs for 20 minutes, then the worker restarts. No product reaches the catalog platform after row 14,000.',
    story:
      'product-content-sync sends the product descriptions of Brightmart (180,000 rows of PRODUCT_CONTENT) to the catalog platform every night. The app now restarts with an OutOfMemoryError every night.',
    app: 'product-content-sync',
    flow: {
      name: 'content-syncFlow',
      steps: [
        ['src', 'Scheduler', 'daily at 01:30'],
        ['read', 'Database Select', 'PRODUCT_CONTENT, in memory buffer unlimited'],
        ['map', 'Transform Message', 'rows to the catalog JSON'],
        ['send', 'HTTP Request', 'catalog platform, one call per product'],
      ],
      handler: ['On Error Propagate', 'ANY: the run stops'],
      after: [
        ['src', 'Scheduler', 'daily at 01:30'],
        ['read', 'Database Select', 'fetchSize 200, buffer kept on disk'],
        ['map', 'For Each', 'batches of 200 products'],
        ['send', 'HTTP Request', 'catalog platform, one call per batch'],
      ],
    },
    failAt: 'read',
    metrics: [
      { id: 'heap', label: 'Worker heap used (%)', start: 97, broken: 0.5, patched: -45, fixed: -65, max: 100 },
      { id: 'sent', label: 'Products sent to the catalog', start: 14000, broken: 0, patched: 4000, fixed: 12000, max: 180000 },
    ],
    logs: {
      start: [
        ['INFO', 'content-syncFlow: reading PRODUCT_CONTENT, 180,000 rows'],
        ['ERROR', 'content-syncFlow: java.lang.OutOfMemoryError: Java heap space'],
      ],
      broken: [
        ['WARN', 'Runtime: heap at 98%, full GC took 6,400 ms'],
        ['ERROR', 'content-syncFlow: java.lang.OutOfMemoryError: Java heap space, product P-{n}'],
      ],
      patched: [['INFO', 'content-syncFlow: product P-{n} sent, heap 52%']],
      fixed: [['INFO', 'content-syncFlow: batch {n} of 200 products sent, heap 31%']],
    },
    evidence: [
      {
        title: 'Runtime Manager, worker memory (0.2 vCore)',
        text: `01:31  heap 210 MB of 512 MB
01:38  heap 441 MB of 512 MB
01:47  heap 508 MB of 512 MB, GC overhead limit
01:49  worker restarted`,
      },
      {
        title: 'The lookup in product-content-sync.xml',
        text: `<db:select config-ref="Oracle_DB">
  <repeatable-in-memory-iterable initialBufferSize="1000"
      bufferSizeIncrement="1000" maxBufferSize="-1"/>
  <db:sql>SELECT PRODUCT_ID, TITLE, DESCRIPTION_HTML FROM PRODUCT_CONTENT</db:sql>
</db:select>`,
      },
      {
        title: 'SELECT COUNT(*), ROUND(AVG(DBMS_LOB.GETLENGTH(DESCRIPTION_HTML))) FROM PRODUCT_CONTENT',
        text: `  COUNT(*)  AVG_LENGTH
---------  ----------
   180000       41212`,
      },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The nightly product sync runs for about 20 minutes, then the worker restarts. No product is sent after row 14,000.',
        why: 'The select keeps every row it reads in memory with no limit. Each row has a text column of about 40 KB, and the worker has only 512 MB of memory, so it fills up and the app stops.',
        goal: 'Find where the rows pile up, then change the select to keep only a few rows in memory and the rest on disk, and send the rows in small groups.',
      },
      terms: [
        ['Heap', 'The memory the app can use. This worker has 512 MB.'],
        ['CLOB', 'A database column that holds a long text. Here it is the HTML description of a product.'],
        ['Buffer', 'The place where rows wait after they were read. Here the buffer is in memory and has no limit.'],
        ['fetchSize', 'How many rows the driver brings from the database in one round trip.'],
        ['Batch', 'A group of rows handled together. Here a group of 200 products makes one call.'],
      ],
      tools: [
        { id: 'memory', title: 'Runtime Manager: memory of the worker', relevant: true, text: 'Worker 0.2 vCore, heap 512 MB\n01:31 heap 41%   01:38 heap 86%\n01:47 heap 99%, then the worker restarts', says: 'The memory grows steadily during the read and ends full. This is a memory problem.' },
        { id: 'xml', title: 'The flow file product-content-sync.xml', relevant: true, text: 'db:select PRODUCT_CONTENT\n  repeatable-in-memory-iterable, maxBufferSize="-1"\nno foreach, one HTTP call per product list', says: 'The buffer in memory has no limit, and nothing cuts the rows into groups.' },
        { id: 'clob', title: 'Database: size of the text column', relevant: true, text: 'rows in PRODUCT_CONTENT: 180,000\naverage length of DESCRIPTION_HTML: 41,212 characters', says: 'Each row is about 40 KB, so 180,000 rows are far more than 512 MB.' },
        { id: 'catalog', title: 'The catalog platform that receives the products', relevant: false, text: 'PUT /products: 200, average 90 ms\nErrors in the last day: 0', says: 'The catalog works well. The app stops before it can send much to it.' },
        { id: 'dbload', title: 'Database CPU and query time', relevant: false, text: 'CPU 14%\nFirst rows of the select returned in 0.3 s', says: 'The database is fast and idle. It is not the slow part.' },
        { id: 'disk', title: 'Runtime Manager: disk of the worker', relevant: false, text: 'Disk 0.4 GB of 8 GB used\nNo disk errors', says: 'The disk is almost empty. Nothing uses it yet, which is a hint that it can take rows.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/product-content-sync.xml. Change this: the Database Select and the send step of content-syncFlow.',
          'Set a fetchSize on the select, change the buffer to the file store with a small number of objects in memory, and wrap the transform and the HTTP request in a foreach with a batch size.',
          '1. After the line <db:select config-ref="Oracle_DB" add fetchSize="200" 2. In <repeatable->, replace in-memory with file-store 3. In <repeatable-file-store-iterable>, replace initialBufferSize="1000" bufferSizeIncrement="1000" maxBufferSize="-1" with inMemoryObjects="200" 4. After the line </db:select> add <foreach batchSize="200"> 5. After the line <http:request config-ref="Catalog_API" method="PUT" path="/products"/> add </foreach>',
        ],
        template: `<db:select config-ref="Oracle_DB"[[fs|]]>
  <repeatable-[[kind|in-memory]]-iterable [[attrs|initialBufferSize="1000" bufferSizeIncrement="1000" maxBufferSize="-1"]]/>
  <db:sql>SELECT PRODUCT_ID, TITLE, DESCRIPTION_HTML FROM PRODUCT_CONTENT</db:sql>
</db:select>
[[fe|]]
<ee:transform>
  <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload map (p) -> { id: p.PRODUCT_ID, title: p.TITLE, html: p.DESCRIPTION_HTML }]]></ee:set-payload></ee:message>
</ee:transform>
<http:request config-ref="Catalog_API" method="PUT" path="/products"/>
[[fe2|]]`,
        pass: {
          fs: ' fetchSize="200"',
          kind: 'file-store',
          attrs: 'inMemoryObjects="200"',
          fe: '<foreach batchSize="200">',
          fe2: '</foreach>',
        },
        fields: {
          fs: { accept: (v) => { const m = /^fetchSize\s*=\s*["']?(\d+)["']?$/i.exec(v); return !!m && Number(m[1]) >= 50 && Number(m[1]) <= 1000 }, note: 'The select has no fetchSize, so the driver reads rows in tiny round trips. Set a fetchSize between 50 and 1000.' },
          kind: { accept: (v) => /^file-store$/i.test(v), note: 'The rows are still buffered in memory. Use the file store, which keeps the rest on disk.' },
          attrs: { accept: (v) => { const m = /^inMemoryObjects\s*=\s*["']?(\d+)["']?$/i.exec(v); return !!m && Number(m[1]) >= 1 && Number(m[1]) <= 500 }, note: 'The buffer settings still allow a huge number of rows in memory. Keep only a few hundred rows in memory with inMemoryObjects.' },
          fe: { accept: (v) => { const m = /^<foreach\s+batchSize\s*=\s*["']?(\d+)["']?\s*>$/i.exec(v); return !!m && Number(m[1]) >= 10 && Number(m[1]) <= 1000 }, note: 'Nothing sends the rows in groups. Open a foreach with a batchSize before the transform.' },
          fe2: { accept: (v) => /^<\/foreach\s*>$/i.test(v), note: 'The foreach is not closed after the HTTP request.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'Runtime: heap at 97%, full GC took 5,900 ms'],
          ['ERROR', 'content-syncFlow: java.lang.OutOfMemoryError: Java heap space, the change did not stop the rows piling up'],
        ],
      },
    },
    quick: {
      options: [
        {
          label: 'Scale the app to a 2 vCore worker for tonight and run the sync again',
          ok: true,
          note: 'The bigger worker has about 3 GB of heap, enough for the rows read so far, and the sync finishes. The select still keeps every row in memory, so the next growth of the table runs out of memory again.',
          log: [['INFO', 'Runtime Manager: worker size 0.2 vCore to 2 vCore'], ['INFO', 'content-syncFlow: 180,000 products sent, heap peak 86%']],
        },
        {
          label: 'Restart product-content-sync',
          ok: false,
          note: 'The restart starts the same select again, and the heap fills up at the same row.',
          log: [['INFO', 'Application restarted'], ['ERROR', 'content-syncFlow: java.lang.OutOfMemoryError: Java heap space']],
        },
        {
          label: 'Run the flow a second time to get past the failed rows',
          ok: false,
          note: 'No row failed. The worker ran out of memory, and a second run starts at row 1 and stops at the same place.',
          log: [['INFO', 'content-syncFlow: run by hand'], ['ERROR', 'content-syncFlow: java.lang.OutOfMemoryError: Java heap space']],
        },
      ],
      relapse: 12,
      back: [
        ['INFO', 'PRODUCT_CONTENT grew to 240,000 rows after the new season load'],
        ['ERROR', 'content-syncFlow: java.lang.OutOfMemoryError: Java heap space'],
      ],
    },
    permanent: {
      file: 'src/main/mule/product-content-sync.xml',
      where: 'Anypoint Studio: the Database Select and the send step of content-syncFlow',
      lang: 'xml',
      before: `<db:select config-ref="Oracle_DB">
  <repeatable-in-memory-iterable initialBufferSize="1000"
      bufferSizeIncrement="1000" maxBufferSize="-1"/>
  <db:sql>SELECT PRODUCT_ID, TITLE, DESCRIPTION_HTML FROM PRODUCT_CONTENT</db:sql>
</db:select>
<ee:transform>
  <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload map (p) -> { id: p.PRODUCT_ID, title: p.TITLE, html: p.DESCRIPTION_HTML }]]></ee:set-payload></ee:message>
</ee:transform>
<http:request config-ref="Catalog_API" method="PUT" path="/products"/>`,
      options: [
        {
          label: 'Read with a small fetchSize, keep the buffer on disk, and send in batches of 200',
          ok: true,
          note: 'fetchSize 200 makes the driver pull the CLOB rows in small round trips, and the file store keeps only 200 rows in memory while the rest waits on disk. For Each with batchSize turns the stream into groups of 200, so each Transform and HTTP call handles about 8 MB. The heap stays flat whatever the row count.',
          after: `<db:select config-ref="Oracle_DB" fetchSize="200">
  <repeatable-file-store-iterable inMemoryObjects="200"/>
  <db:sql>SELECT PRODUCT_ID, TITLE, DESCRIPTION_HTML FROM PRODUCT_CONTENT</db:sql>
</db:select>
<foreach batchSize="200">
  <ee:transform>
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload map (p) -> { id: p.PRODUCT_ID, title: p.TITLE, html: p.DESCRIPTION_HTML }]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Catalog_API" method="PUT" path="/products"/>
</foreach>`,
        },
        {
          label: 'Cut the text with DBMS_LOB.SUBSTR to 4000 characters in the query',
          ok: false,
          note: 'The memory use falls, but the catalog now gets descriptions cut at 4000 characters when the average is 40,000. The content is damaged to hide a flow problem.',
          after: `<db:select config-ref="Oracle_DB">
  <repeatable-in-memory-iterable initialBufferSize="1000"
      bufferSizeIncrement="1000" maxBufferSize="-1"/>
  <db:sql>SELECT PRODUCT_ID, TITLE, DBMS_LOB.SUBSTR(DESCRIPTION_HTML, 4000, 1) AS DESCRIPTION_HTML
            FROM PRODUCT_CONTENT</db:sql>
</db:select>
<ee:transform>
  <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload map (p) -> { id: p.PRODUCT_ID, title: p.TITLE, html: p.DESCRIPTION_HTML }]]></ee:set-payload></ee:message>
</ee:transform>
<http:request config-ref="Catalog_API" method="PUT" path="/products"/>`,
        },
        {
          label: 'Use a non repeatable stream so nothing is buffered',
          ok: false,
          note: 'A non repeatable stream can be read only once. The Transform reads it, and the next read of the same payload fails with a closed stream error. The flow also has no batches, so one HTTP call still carries the whole table.',
          after: `<db:select config-ref="Oracle_DB">
  <non-repeatable-iterable/>
  <db:sql>SELECT PRODUCT_ID, TITLE, DESCRIPTION_HTML FROM PRODUCT_CONTENT</db:sql>
</db:select>
<ee:transform>
  <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload map (p) -> { id: p.PRODUCT_ID, title: p.TITLE, html: p.DESCRIPTION_HTML }]]></ee:set-payload></ee:message>
</ee:transform>
<http:request config-ref="Catalog_API" method="PUT" path="/products"/>`,
        },
        {
          label: 'Set maxBufferSize to 400000 objects so the limit is a number',
          ok: false,
          note: 'A limit of 400,000 rows of 40 KB is 16 GB, far over the heap. The buffer is still in memory, only with a bigger ceiling than the worker can hold.',
          after: `<db:select config-ref="Oracle_DB">
  <repeatable-in-memory-iterable initialBufferSize="1000"
      bufferSizeIncrement="1000" maxBufferSize="400000"/>
  <db:sql>SELECT PRODUCT_ID, TITLE, DESCRIPTION_HTML FROM PRODUCT_CONTENT</db:sql>
</db:select>
<ee:transform>
  <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload map (p) -> { id: p.PRODUCT_ID, title: p.TITLE, html: p.DESCRIPTION_HTML }]]></ee:set-payload></ee:message>
</ee:transform>
<http:request config-ref="Catalog_API" method="PUT" path="/products"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'content-syncFlow: 240,000 rows, reading with fetchSize 200, 200 rows in memory'],
      ['DEBUG', 'Runtime: heap 29% at batch 600, rest of the stream on disk'],
      ['INFO', 'content-syncFlow: 1,200 batches sent, 240,000 products, peak heap 34%'],
    ],
    cause: 'The select keeps every row it reads in an unlimited in memory buffer, and each row carries a 40 KB CLOB. Reading 180,000 rows needs about 7 GB, the 512 MB worker heap fills up at row 14,000, and the JVM stops with an OutOfMemoryError.',
    runbook: {
      quick: 'Run the sync on a bigger worker for tonight so the catalog gets its content.',
      permanent: 'Never buffer a large result in memory: set fetchSize, use repeatable-file-store-iterable with a small inMemoryObjects value, and process the rows in For Each batches.',
      where: ['src/main/mule/product-content-sync.xml: the streaming strategy and fetchSize of db:select, the For Each', 'Runtime Manager: worker memory chart around the restart'],
      prevent: ['A review rule: maxBufferSize of -1 is not allowed on a select with LOB columns', 'Test the sync with the real row count and the real CLOB size'],
    },
  },

  {
    id: 'oracle-row-by-row-insert',
    second: {
      title: 'The reports read a view that refreshes later than the load',
      symptom: 'The load now ends at 04:24, but the store reports built at 04:30 still show yesterday. Their totals are 14% below the new rows in SALES_DAILY.',
      error: 'No error: the reports show 1,812,000 rows while SALES_DAILY holds 2,100,000',
      log: [
        ['INFO', 'sales-loadFlow: 2,100,000 rows inserted in 3 min 40 s, run finished at 04:24'],
        ['WARN', 'Reports: store 14 report built at 04:30 from SALES_DAILY_MV, 1,812,000 rows, SALES_DAILY has 2,100,000'],
        ['DEBUG', 'SALES_DAILY_MV: last refresh yesterday 05:00, next refresh today 05:00'],
      ],
      causes: [
        { label: 'Some batches failed and were skipped, so rows are missing in SALES_DAILY.', ok: false },
        { label: 'The reports start before the file is loaded, and the scheduler is too late.', ok: false },
        { label: 'The batches are not committed yet when the reports read them.', ok: false },
        { label: 'The reports read the materialized view SALES_DAILY_MV, which refreshes at 05:00 on its own schedule, after the reports are built.', ok: true },
      ],
      fixWhere: 'src/main/mule/sales-refresh.xml: after the For Each of sales-loadFlow',
      fix: [
        { label: 'Move the scheduler of the load to 03:30', ok: false, note: 'The file arrives at 04:15, so there is nothing to load at 03:30. The view still refreshes at 05:00.' },
        { label: 'Restart the report job at 05:10', ok: false, note: 'The reports then show the right numbers, but they are ready at 05:10, after the stores open, and the cause stays.' },
        { label: 'Raise batchSize to 20,000 so the load finishes sooner', ok: false, note: 'The load already ends at 04:24. The view still refreshes only at 05:00, so the reports are old.' },
        { label: 'Call the stored procedure DBMS_MVIEW.REFRESH for SALES_DAILY_MV in a Database Stored procedure after the For Each', ok: true, note: 'The view is refreshed as soon as the rows are in, in about 90 seconds, so the reports built at 04:30 read the new data. The flow owns the order of load and refresh.', log: [['INFO', 'sales-loadFlow: SALES_DAILY_MV refreshed at 04:26']] },
      ],
      deployed: [['INFO', 'sales-loadFlow: load done 04:24, view refreshed 04:26, reports built at 04:30 match SALES_DAILY']],
      lesson: 'The load was the slowest step, so nobody asked what else waits for the data. After a step gets fast, check the schedule of every job that reads its result.',
    },
    title: 'A million rows are inserted one call at a time',
    severity: 'P2',
    error: 'No error: the load needs 105 minutes and the stores open in 90',
    symptom: 'The daily sales load is still running when the store reports are due at 06:00, and the reports show yesterday\'s numbers.',
    story:
      'sales-history-load reads the daily sales file of Brightmart and inserts every row into SALES_DAILY. The app and the database sit in different data centers. The file has grown from 500,000 to 1.2 million rows, and the load is no longer done when the store reports are built.',
    app: 'sales-history-load',
    flow: {
      name: 'sales-loadFlow',
      steps: [
        ['src', 'Scheduler', 'daily at 04:20'],
        ['file', 'File Read', 'sales.csv, 1.2 million rows, streamed'],
        ['each', 'For Each', 'one row at a time'],
        ['ins', 'Database Insert', 'one row into SALES_DAILY per call'],
      ],
      handler: ['On Error Propagate', 'ANY: the run stops'],
      after: [
        ['src', 'Scheduler', 'daily at 04:20'],
        ['file', 'File Read', 'sales.csv, 1.2 million rows, streamed'],
        ['each', 'For Each', 'batchSize 5000'],
        ['ins', 'Database Bulk insert', '5,000 rows per call'],
      ],
    },
    failAt: 'ins',
    metrics: [
      { id: 'loaded', label: 'Rows loaded by 06:00', start: 640000, broken: 1500, patched: 25000, fixed: 90000, max: 1200000 },
      { id: 'late', label: 'Store reports with old numbers', start: 412, broken: 3, patched: -60, fixed: -90 },
    ],
    logs: {
      start: [
        ['INFO', 'sales-loadFlow: sales.csv, 1,200,000 rows, load started 04:20'],
        ['WARN', 'sales-loadFlow: 06:00, 640,112 rows loaded, run not finished'],
      ],
      broken: [
        ['INFO', 'sales-loadFlow: {n}000 rows inserted, 195 rows per second'],
        ['WARN', 'Reports: store {n} report built before the load finished'],
      ],
      patched: [['INFO', 'sales-loadFlow: {n}000 rows inserted, started at 22:00']],
      fixed: [['INFO', 'sales-loadFlow: batch {n} of 5,000 rows inserted in 90 ms']],
    },
    evidence: [
      {
        title: 'AWR, 04:00 to 06:00, top SQL by executions',
        text: `SQL_ID         Executions  Elapsed per exec  Module
c7h4m0t9x1u2z       640,112          5.1 ms  sales-history-load
INSERT INTO SALES_DAILY (STORE_ID, SKU, SALE_DATE, QTY, AMOUNT) VALUES (:1, :2, :3, :4, :5)`,
      },
      {
        title: 'Top wait events of the session',
        text: `Event                        Waits     Time(s)  Avg wait  % DB time
SQL*Net message from client  640,112   3,104.7   4.85 ms       81.2
DB CPU                                   388.0               10.1
log file sync                640,112      212.4   0.33 ms        5.6`,
      },
      {
        title: 'The loop in sales-history-load.xml',
        text: `<foreach collection="#[payload]">
  <db:insert config-ref="Oracle_DB">
    <db:sql>INSERT INTO SALES_DAILY (STORE_ID, SKU, SALE_DATE, QTY, AMOUNT)
            VALUES (:storeId, :sku, :saleDate, :qty, :amount)</db:sql>
    <db:input-parameters>#[{ storeId: payload.store_id, sku: payload.sku,
      saleDate: payload.sale_date, qty: payload.qty, amount: payload.amount }]</db:input-parameters>
  </db:insert>
</foreach>`,
      },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The daily sales load is still running when the store reports are due at 06:00, so the reports show yesterday.',
        why: 'The flow sends one insert for every row, and each call waits 5 ms for the answer from the database in another data center. With 1.2 million rows that is about 100 minutes of waiting.',
        goal: 'Find where the time goes, then change the loop to take rows in groups of 5,000 and send each group with one bulk insert.',
      },
      terms: [
        ['Round trip', 'One call from the app to the database and the answer back. Each one costs a few milliseconds.'],
        ['Bulk insert', 'One call that inserts many rows together, so the app pays one round trip for the whole group.'],
        ['batchSize', 'A setting of For Each. It hands the loop a group of rows in place of one row.'],
        ['AWR report', 'A report that shows what the database spent its time on.'],
      ],
      tools: [
        { id: 'awr', title: 'AWR report: top SQL by executions', relevant: true, text: 'INSERT INTO SALES_DAILY ... VALUES (:1 ... :5)\nExecutions: 640,112\nTime per execution: 5.1 ms\nModule: sales-history-load', says: 'The same insert ran 640,112 times, one row each, at 5 ms per call.' },
        { id: 'waits', title: 'Database: top wait events of the session', relevant: true, text: 'SQL*Net message from client: 81.2% of the time\nDB CPU: 10.1%\nlog file sync: 5.6%', says: 'The database spends most of its time waiting for the next row from the app. The wait is in the network, not in the database.' },
        { id: 'xml', title: 'The loop in sales-history-load.xml', relevant: true, text: 'foreach over the rows of the file\n  db:insert INTO SALES_DAILY\n  db:input-parameters, one row each', says: 'Each row is one insert call inside the loop. No call carries more than one row.' },
        { id: 'file', title: 'The sales file in the landing folder', relevant: false, text: 'sales.csv: 1,200,000 rows\nArrived 04:15, complete', says: 'The file arrives on time and is complete. The delay starts after the load begins.' },
        { id: 'dbload', title: 'Database CPU and space', relevant: false, text: 'CPU 10%\nNo lock waits\nTablespace 58% used', says: 'The database is idle and has room. More power would not help.' },
        { id: 'runtime', title: 'Runtime Manager: the app', relevant: false, text: 'CPU 9%, heap 41%\nRestarts: 0', says: 'The app is also idle. It waits for each answer.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/sales-history-load.xml. Change this: the For Each and the Database Insert of sales-loadFlow.',
          'Give the loop a batchSize, change the insert into a bulk insert (open and close tag), and send the group as a list with db:bulk-input-parameters.',
          '1. After the line <foreach collection="#[payload]" add batchSize="5000" 2. In <foreach>, replace db:insert with db:bulk-insert 3. Replace <db:input-parameters>#[{ storeId: payload.store_id, sku: payload.sku, saleDate: payload.sale_date, qty: payload.qty, amount: payload.amount } with <db:bulk-input-parameters><![CDATA[#[payload map (r) -> { storeId: r.store_id, sku: r.sku, saleDate: r.sale_date as Date, qty: r.qty as Number, amount: r.amount as Number } 4. Replace </db:input-parameters> with ]]></db:bulk-input-parameters> 5. In <db:bulk-input-parameters>, replace db:insert with db:bulk-insert',
        ],
        template: `<foreach collection="#[payload]"[[bs|]]>
  <[[op|db:insert]] config-ref="Oracle_DB">
    <db:sql>INSERT INTO SALES_DAILY (STORE_ID, SKU, SALE_DATE, QTY, AMOUNT)
            VALUES (:storeId, :sku, :saleDate, :qty, :amount)</db:sql>
    [[par|<db:input-parameters>#[{ storeId: payload.store_id, sku: payload.sku, saleDate: payload.sale_date, qty: payload.qty, amount: payload.amount }]]][[parend|</db:input-parameters>]]
  </[[op2|db:insert]]>
</foreach>`,
        pass: {
          bs: ' batchSize="5000"',
          op: 'db:bulk-insert',
          par: '<db:bulk-input-parameters><![CDATA[#[payload map (r) -> { storeId: r.store_id, sku: r.sku, saleDate: r.sale_date as Date, qty: r.qty as Number, amount: r.amount as Number }',
          parend: ']]></db:bulk-input-parameters>',
          op2: 'db:bulk-insert',
        },
        fields: {
          bs: { accept: (v) => { const m = /^batchSize\s*=\s*["']?(\d+)["']?$/i.exec(v); return !!m && Number(m[1]) >= 100 && Number(m[1]) <= 20000 }, note: 'The loop still hands out one row at a time. Set a batchSize of a few thousand.' },
          op: { accept: (v) => /^db:bulk-insert$/i.test(v), note: 'The opening tag is still a single insert. Use db:bulk-insert.' },
          par: { accept: (v) => /^<db:bulk-input-parameters>\s*<!\[CDATA\[\s*#\[\s*payload\s+map\s*\(\s*\w+\s*\)\s*->\s*\{[\s\S]*storeId[\s\S]*sku[\s\S]*saleDate[\s\S]*qty[\s\S]*amount[\s\S]*\}$/.test(v), note: 'The parameters are still for one row. A bulk insert takes a list: map the whole group to a list of rows, with storeId, sku, saleDate, qty and amount.' },
          parend: { accept: (v) => /^\]\]>\s*<\/db:bulk-input-parameters>$/.test(v), note: 'The bulk parameters block is not closed in the right way.' },
          op2: { accept: (v) => /^db:bulk-insert$/i.test(v), note: 'The closing tag must match the opening one: db:bulk-insert.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'sales-loadFlow: sales.csv, 1,200,000 rows, load started 04:20'],
          ['WARN', 'sales-loadFlow: still 195 rows per second, the load will not end before 06:00'],
        ],
      },
    },
    quick: {
      options: [
        {
          label: 'Ask the file provider to send the file at 22:00 and move the scheduler to 22:10',
          ok: true,
          note: 'The load now has 8 hours before the stores open and finishes at 23:55. The load itself is as slow as before, so the next doubling of the file, or a late file, pushes it back over the deadline.',
          log: [['INFO', 'Scheduler sales-loadFlow: 22:10'], ['INFO', 'sales-loadFlow: 1,200,000 rows inserted in 105 minutes']],
        },
        {
          label: 'Restart sales-history-load at 05:00 so the load starts fresh',
          ok: false,
          note: 'The restart begins at row 1 again and inserts the first rows a second time. The load would need another 105 minutes.',
          log: [['INFO', 'Application restarted'], ['ERROR', 'sales-loadFlow: DB:QUERY_EXECUTION ORA-00001: unique constraint (SALES.SALES_DAILY_PK) violated']],
        },
        {
          label: 'Ask the DBA to add 4 CPUs to the database',
          ok: false,
          note: 'The database is idle for 81% of the time, waiting for the next row from the app. More CPUs do not shorten a round trip.',
          log: [['INFO', 'DBA: 4 CPUs added'], ['WARN', 'sales-loadFlow: still 195 rows per second']],
        },
      ],
      relapse: 10,
      back: [
        ['INFO', 'The sales file grew to 2,100,000 rows for the sale week'],
        ['WARN', 'sales-loadFlow: 07:00, 1,100,000 rows loaded, run not finished'],
      ],
    },
    permanent: {
      file: 'src/main/mule/sales-history-load.xml',
      where: 'Anypoint Studio: the For Each and the Database Insert of sales-loadFlow',
      lang: 'xml',
      before: `<foreach collection="#[payload]">
  <db:insert config-ref="Oracle_DB">
    <db:sql>INSERT INTO SALES_DAILY (STORE_ID, SKU, SALE_DATE, QTY, AMOUNT)
            VALUES (:storeId, :sku, :saleDate, :qty, :amount)</db:sql>
    <db:input-parameters>#[{ storeId: payload.store_id, sku: payload.sku,
      saleDate: payload.sale_date, qty: payload.qty, amount: payload.amount }]</db:input-parameters>
  </db:insert>
</foreach>`,
      options: [
        {
          label: 'Take the rows in batches of 5,000 and send each batch with one Database Bulk insert',
          ok: true,
          note: 'A bulk insert sends the 5,000 rows as one JDBC batch, so the app pays one round trip for 5,000 rows in place of 5,000 round trips. 1.2 million rows are 240 calls, and the load takes about 2 minutes. A failed batch is one clear unit to retry.',
          after: `<foreach collection="#[payload]" batchSize="5000">
  <db:bulk-insert config-ref="Oracle_DB">
    <db:sql>INSERT INTO SALES_DAILY (STORE_ID, SKU, SALE_DATE, QTY, AMOUNT)
            VALUES (:storeId, :sku, :saleDate, :qty, :amount)</db:sql>
    <db:bulk-input-parameters><![CDATA[#[payload map (r) -> {
      storeId: r.store_id, sku: r.sku, saleDate: r.sale_date as Date,
      qty: r.qty as Number, amount: r.amount as Number }]]]></db:bulk-input-parameters>
  </db:bulk-insert>
</foreach>`,
        },
        {
          label: 'Use a Parallel For Each with maxConcurrency 8 around the insert',
          ok: false,
          note: 'Eight sessions share the work, but every row is still one round trip, and 8 sessions commit 1.2 million times together on the same table. The load gets about 4 times faster and the commit waits grow, where a bulk insert makes it 50 times faster.',
          after: `<parallel-foreach collection="#[payload]" maxConcurrency="8">
  <db:insert config-ref="Oracle_DB">
    <db:sql>INSERT INTO SALES_DAILY (STORE_ID, SKU, SALE_DATE, QTY, AMOUNT)
            VALUES (:storeId, :sku, :saleDate, :qty, :amount)</db:sql>
    <db:input-parameters>#[{ storeId: payload.store_id, sku: payload.sku,
      saleDate: payload.sale_date, qty: payload.qty, amount: payload.amount }]</db:input-parameters>
  </db:insert>
</parallel-foreach>`,
        },
        {
          label: 'Put the whole For Each in one Try with ALWAYS_BEGIN so there is one commit',
          ok: false,
          note: 'One commit saves the log file sync wait, which was 5% of the time. The 1.2 million round trips remain, and one failed row now rolls back every row loaded so far, with a very large undo.',
          after: `<try transactionalAction="ALWAYS_BEGIN">
  <foreach collection="#[payload]">
    <db:insert config-ref="Oracle_DB" transactionalAction="ALWAYS_JOIN">
      <db:sql>INSERT INTO SALES_DAILY (STORE_ID, SKU, SALE_DATE, QTY, AMOUNT)
              VALUES (:storeId, :sku, :saleDate, :qty, :amount)</db:sql>
      <db:input-parameters>#[{ storeId: payload.store_id, sku: payload.sku,
        saleDate: payload.sale_date, qty: payload.qty, amount: payload.amount }]</db:input-parameters>
    </db:insert>
  </foreach>
</try>`,
        },
        {
          label: 'Add an APPEND hint to the insert so it uses direct path',
          ok: false,
          note: 'The APPEND hint only works for INSERT SELECT. On a VALUES insert Oracle ignores it, and even APPEND_VALUES keeps one call per row. The round trips are the cost, not the way the block is written.',
          after: `<foreach collection="#[payload]">
  <db:insert config-ref="Oracle_DB">
    <db:sql>INSERT /*+ APPEND */ INTO SALES_DAILY (STORE_ID, SKU, SALE_DATE, QTY, AMOUNT)
            VALUES (:storeId, :sku, :saleDate, :qty, :amount)</db:sql>
    <db:input-parameters>#[{ storeId: payload.store_id, sku: payload.sku,
      saleDate: payload.sale_date, qty: payload.qty, amount: payload.amount }]</db:input-parameters>
  </db:insert>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'sales-loadFlow: sales.csv, 2,100,000 rows, sale week file'],
      ['DEBUG', 'sales-loadFlow: batch 120 of 420 inserted, 5,000 rows in 88 ms'],
      ['INFO', 'sales-loadFlow: 2,100,000 rows inserted in 3 min 40 s, reports built at 04:30'],
    ],
    cause: 'The For Each sends one INSERT for each row, and every call waits 5 ms for the round trip between the two data centers. 1.2 million rows times 5 ms is 100 minutes of waiting, and the database spends 81% of its time waiting for the next row. The load grew with the file until it passed the 06:00 deadline.',
    runbook: {
      quick: 'Start the load earlier, or get the file earlier, so it finishes before the reports are built.',
      permanent: 'Insert in batches: For Each with batchSize, and Database Bulk insert with a list of parameter rows, so one round trip carries thousands of rows.',
      where: ['src/main/mule/sales-history-load.xml: the For Each and the insert', 'AWR: executions of the INSERT and the SQL*Net message from client wait'],
      prevent: ['A review rule: no Database Insert or Update inside a For Each over a file or table', 'A runtime alert when the load runs past 60% of the time window'],
    },
  },

  {
    id: 'oracle-timezone-day-boundary',
    second: {
      title: 'Stores in other time zones are cut at the Chicago midnight',
      symptom: 'The Chicago stores match the register reports now, but 38 stores in Denver and Phoenix are about 4% low, and their late sales show in the next file.',
      error: 'No error: totals for stores 301 to 338 are 4% below the register report',
      log: [
        ['INFO', 'sales-extractFlow: store day 2026-11-04, range 2026-11-04T00:00 to 2026-11-05T00:00 (America/Chicago), 212 stores'],
        ['WARN', 'Finance: stores 301 to 338 total 4% below the register report, last hour of the day is in the next file'],
        ['DEBUG', 'STORE.TIME_ZONE: America/Chicago 174 stores, America/Denver 31 stores, America/Phoenix 7 stores'],
      ],
      causes: [
        { label: 'One store.timezone property is used for all 212 stores, but 38 stores have a different clock, so their day is cut at the wrong hour.', ok: true },
        { label: 'The daylight saving change makes some days 25 hours, and the range is too short.', ok: false },
        { label: 'The half open range loses the sales at exactly midnight.', ok: false },
        { label: 'The TIMESTAMP parameter type rounds the value to the minute.', ok: false },
      ],
      fixWhere: 'src/main/mule/store-day-select.xml: the Database Select, with the zone read from the STORE table',
      fix: [
        { label: 'Set store.timezone to America/Denver for all stores', ok: false, note: 'Now the Chicago stores are wrong by one hour. A single zone cannot match three clocks.' },
        { label: 'Shift the range of the Denver stores by minus one hour in the flow', ok: false, note: 'A fixed hour is wrong for Phoenix, which has no daylight saving, and wrong again on the days the clocks change.' },
        { label: 'Convert SALE_TS to UTC in the extract and let finance sort the days', ok: false, note: 'Finance reports by store day, so the flow would only pass the problem on to them with a new format.' },
        { label: 'Join STORE and build the range per store in the SQL with AT TIME ZONE from STORE.TIME_ZONE, using a half open range', ok: true, note: 'Each store day starts and ends at its own midnight, with daylight saving taken from the zone name. A new store with a new zone needs no change in the flow.', log: [['INFO', 'sales-extractFlow: range built per store from STORE.TIME_ZONE']] },
      ],
      deployed: [['INFO', 'sales-extractFlow: 212 stores, each in its own store day, totals match the register reports']],
      lesson: 'The first fix assumed one zone, and the Chicago stores hid the others. Ask how many zones the data has, and keep the zone with the store row, not in a property.',
    },
    title: 'The daily extract cuts the day at midnight UTC, not store time',
    severity: 'P2',
    error: 'No error: daily sales totals are 22% below the finance figures',
    symptom: 'Every morning the sales extract is about a fifth lower than the finance report, and the missing amounts show up in the next day\'s extract.',
    story:
      'daily-sales-extract sends the previous day sales of Brightmart stores to the finance platform at 00:30. The stores are in Chicago. Every morning the extract is about a fifth lower than the finance report.',
    app: 'daily-sales-extract',
    flow: {
      name: 'sales-extractFlow',
      steps: [
        ['src', 'Scheduler', 'daily at 00:30 UTC'],
        ['day', 'Transform Message', 'from and to: midnight UTC of yesterday and today'],
        ['read', 'Database Select', 'SALES where SALE_TS between from and to'],
        ['send', 'HTTP Request', 'finance platform'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'daily at 00:30 UTC'],
        ['day', 'Transform Message', 'from and to: midnight in the store time zone'],
        ['read', 'Database Select', 'SALE_TS bound as TIMESTAMP, half open range'],
        ['send', 'HTTP Request', 'finance platform'],
      ],
    },
    failAt: 'day',
    metrics: [
      { id: 'gap', label: 'Daily total below the finance figure (%)', start: 22, broken: 0, patched: -22, fixed: -22, max: 30 },
      { id: 'wrong', label: 'Wrong daily files sent', start: 6, broken: 1, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'sales-extractFlow: range 2026-11-02T00:00:00Z to 2026-11-03T00:00:00Z, 41,208 sales'],
        ['WARN', 'Finance: extract of 2026-11-02 is 22% below the register report'],
      ],
      broken: [
        ['INFO', 'sales-extractFlow: range 2026-11-0{n}T00:00:00Z to the next midnight, sales sent'],
        ['WARN', 'Finance: extract total does not match the register report'],
      ],
      patched: [['INFO', 'sales-extractFlow: rerun by hand with the dates 2026-11-0{n}, total matches']],
      fixed: [['INFO', 'sales-extractFlow: store day 2026-11-0{n} sent, total matches']],
    },
    evidence: [
      {
        title: 'The range in the logs against the register report',
        text: `Extract range (UTC)                           Rows    Total
2026-11-02T00:00:00Z .. 2026-11-03T00:00:00Z  41,208  $1,914,300
Register report, Chicago day 2026-11-02       52,844  $2,454,100

Sale at 20:41 Chicago on Nov 2: SALE_TS 2026-11-02 20:41:09, in the extract of Nov 3`,
      },
      {
        title: 'The day in daily-sales-extract.xml',
        text: `%dw 2.0
output application/java
---
{ from: ((now() - |P1D|) as Date) as DateTime,
  to: (now() as Date) as DateTime }`,
      },
      {
        title: 'SELECT column_name, data_type FROM user_tab_columns WHERE table_name = \'SALES\'',
        text: `COLUMN_NAME  DATA_TYPE
-----------  ---------
SALE_ID      NUMBER
STORE_ID     NUMBER
SALE_TS      DATE
AMOUNT       NUMBER(12,2)
(SALE_TS has no time zone: it is the store clock)`,
      },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The daily sales file is about a fifth lower than the finance report, and the missing amounts show up in the next file.',
        why: 'The flow takes yesterday from the clock of the worker, which runs in UTC. The stores are in Chicago, so the day is cut at 18:00 store time, and the evening sales land in the next file.',
        goal: 'Find how the day is built, then build it in the store time zone, with a range that includes the start and leaves out the end.',
      },
      terms: [
        ['UTC', 'The world reference time. A worker in the cloud often runs on it, not on the time of the stores.'],
        ['Time zone', 'The clock rules of a place, such as Chicago. They include the change to summer time.'],
        ['DATE column', 'An Oracle column with a date and a time but no time zone. Here it holds the store clock.'],
        ['Half open range', 'A range that includes the start and leaves out the end, written >= and <, so a sale at midnight is counted once.'],
        ['BETWEEN', 'An SQL test that includes both ends of the range.'],
      ],
      tools: [
        { id: 'range', title: 'The range in the logs against the register report', relevant: true, text: 'Extract range: 2026-11-02T00:00Z to 2026-11-03T00:00Z\nExtract: 41,208 rows\nRegister report for the Chicago day: 52,844 rows\nSale at 20:41 Chicago was sent in the file of Nov 3', says: 'The extract uses midnight UTC. A sale of the Chicago evening ends up in the next day file.' },
        { id: 'dw', title: 'The day in daily-sales-extract.xml', relevant: true, text: 'from: yesterday as a date, as DateTime\nto: today as a date, as DateTime\nbuilt from now() on the worker', says: 'The day comes from now() on the worker, so it follows UTC, not the store.' },
        { id: 'columns', title: 'Database: columns of the SALES table', relevant: true, text: 'SALE_TS    DATE    no time zone, the store clock\nAMOUNT     NUMBER(12,2)', says: 'The column holds the local store time, so the range must be in that time too.' },
        { id: 'finance', title: 'The finance platform that receives the file', relevant: false, text: 'POST /sales: 200, 41,208 rows accepted\nErrors: 0', says: 'Finance accepts the file. It only has fewer rows than expected.' },
        { id: 'dbtime', title: 'Database: time of the select', relevant: false, text: 'Select of one day: 1.1 s\nIndex on SALE_TS used', says: 'The query is fast and uses its index. The rows are right for the range it was given.' },
        { id: 'schedule', title: 'The scheduler of the flow', relevant: false, text: 'Daily at 00:30 UTC\nLast 4 runs: on time', says: 'The run starts on time. The time of the run is not the problem, the range is.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/daily-sales-extract.xml. Change this: the Transform Message that builds the range, and the Database Select.',
          'Add a variable with today in the store time zone, build from and to as LocalDateTime from it, use >= and < in place of BETWEEN, and declare both parameters as TIMESTAMP.',
          '1. After the line output application/java add var storeToday = (now() >> p("store.timezone")) as Date 2. Replace { from: ((now() -|P1D|) as Date) as DateTime, with { from: (storeToday -|P1D|) as LocalDateTime, 3. In <ee:set-variable>, replace to: (now() as Date) as DateTime } with to: storeToday as LocalDateTime } 4. In <db:sql>, replace BETWEEN :fromTs AND :toTs with >= :fromTs AND SALE_TS &lt; :toTs 5. After the line WHERE SALE_TS >= :fromTs AND SALE_TS &lt; :toTs</db:sql> add <db:parameter-types> <db:parameter-type key="fromTs" type="TIMESTAMP"/> <db:parameter-type key="toTs" type="TIMESTAMP"/> </db:parameter-types>',
        ],
        template: `<ee:transform>
  <ee:variables>
    <ee:set-variable variableName="range"><![CDATA[%dw 2.0
output application/java
[[var|]]
---
[[from|{ from: ((now() - |P1D|) as Date) as DateTime,]]
  [[to|to: (now() as Date) as DateTime }]]]]></ee:set-variable>
  </ee:variables>
</ee:transform>
<db:select config-ref="Oracle_DB">
  <db:sql>SELECT SALE_ID, STORE_ID, SALE_TS, AMOUNT FROM SALES
           WHERE SALE_TS [[where|BETWEEN :fromTs AND :toTs]]</db:sql>
  [[pt|]]
  <db:input-parameters>#[{ fromTs: vars.range.from, toTs: vars.range.to }]</db:input-parameters>
</db:select>`,
        pass: {
          var: 'var storeToday = (now() >> p("store.timezone")) as Date',
          from: '{ from: (storeToday - |P1D|) as LocalDateTime,',
          to: 'to: storeToday as LocalDateTime }',
          where: '>= :fromTs AND SALE_TS &lt; :toTs',
          pt: '<db:parameter-types> <db:parameter-type key="fromTs" type="TIMESTAMP"/> <db:parameter-type key="toTs" type="TIMESTAMP"/> </db:parameter-types>',
        },
        fields: {
          var: { accept: (v) => /^var\s+storeToday\s*=\s*\(?\s*now\(\)\s*>>\s*(p\(\s*["']store\.timezone["']\s*\)|["'][A-Za-z_]+\/[A-Za-z_]+["'])\s*\)?\s*as\s+Date$/.test(v), note: 'The day is still not taken in the store time zone. Define storeToday from now() moved to the store zone.' },
          from: { accept: (v) => /^\{\s*from:\s*\(\s*storeToday\s*-\s*\|P1D\|\s*\)\s*as\s+LocalDateTime\s*,$/.test(v), note: 'The start of the range still comes from the worker clock. Build it from storeToday, one day back, as LocalDateTime.' },
          to: { accept: (v) => /^to:\s*storeToday\s+as\s+LocalDateTime\s*\}$/.test(v), note: 'The end of the range still comes from the worker clock. Build it from storeToday as LocalDateTime.' },
          where: { accept: (v) => /^>=\s*:fromTs\s+AND\s+SALE_TS\s*(&lt;|<)\s*:toTs$/i.test(v), note: 'BETWEEN includes both ends, so a sale at midnight can be in two files. Use >= for the start and < for the end.' },
          pt: { accept: (v) => /^<db:parameter-types>/i.test(v) && /<\/db:parameter-types>$/i.test(v) && (v.match(/TIMESTAMP/gi) || []).length === 2 && /fromTs/.test(v) && /toTs/.test(v), note: 'The parameters are not declared as TIMESTAMP, so the driver may bind them as another type. Declare fromTs and toTs.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'sales-extractFlow: range 2026-11-04T00:00:00Z to 2026-11-05T00:00:00Z, still midnight UTC'],
          ['WARN', 'Finance: extract of 2026-11-04 is 22% below the register report'],
        ],
      },
    },
    quick: {
      options: [
        {
          label: 'Rerun the extract by hand for the last 6 days with the Chicago dates, and tell finance to replace the files',
          ok: true,
          note: 'The six files now hold the right day, and the totals match the register reports. The flow still uses midnight UTC, so tomorrow\'s file is wrong again.',
          log: [['INFO', 'sales-extractFlow: rerun for 2026-10-28 to 2026-11-02 with Chicago day boundaries'], ['INFO', 'Finance: 6 files replaced, totals match']],
        },
        {
          label: 'Ask the DBA to run ALTER SESSION SET TIME_ZONE for the app user',
          ok: false,
          note: 'The session time zone changes how TIMESTAMP WITH TIME ZONE values are shown. SALE_TS is a DATE with no zone, and the wrong part is the range built in the flow.',
          log: [['INFO', 'DBA: logon trigger sets TIME_ZONE for SALES_SVC'], ['WARN', 'Finance: extract total still 22% low']],
        },
        {
          label: 'Round the totals up by 22% before sending',
          ok: false,
          note: 'The share of evening sales changes by weekday and by season, so the total would be wrong in a new way, and the evening rows would still be in the next day\'s file.',
          log: [['WARN', 'Finance: total differs by 3% on a Sunday']],
        },
      ],
      relapse: 6,
      back: [
        ['INFO', 'Scheduler: daily extract for 2026-11-03'],
        ['WARN', 'Finance: extract of 2026-11-03 is 21% below the register report'],
      ],
    },
    permanent: {
      file: 'src/main/mule/daily-sales-extract.xml',
      where: 'Anypoint Studio: the Transform Message that builds the range, and the Database Select',
      lang: 'xml',
      before: `<ee:transform>
  <ee:variables>
    <ee:set-variable variableName="range"><![CDATA[%dw 2.0
output application/java
---
{ from: ((now() - |P1D|) as Date) as DateTime,
  to: (now() as Date) as DateTime }]]></ee:set-variable>
  </ee:variables>
</ee:transform>
<db:select config-ref="Oracle_DB">
  <db:sql>SELECT SALE_ID, STORE_ID, SALE_TS, AMOUNT FROM SALES
           WHERE SALE_TS BETWEEN :fromTs AND :toTs</db:sql>
  <db:input-parameters>#[{ fromTs: vars.range.from, toTs: vars.range.to }]</db:input-parameters>
</db:select>`,
      options: [
        {
          label: 'Work out the day in the store time zone, bind it as TIMESTAMP, and use a half open range',
          ok: true,
          note: 'now() >> the store zone gives the date in Chicago, so yesterday starts and ends at the store midnight, with daylight saving handled by the zone. As LocalDateTime carries no zone, it matches the DATE column. BETWEEN includes both ends, so a sale at exactly midnight would be in two files. The range from >= and < stops that.',
          after: `<ee:transform>
  <ee:variables>
    <ee:set-variable variableName="range"><![CDATA[%dw 2.0
output application/java
var storeToday = (now() >> p("store.timezone")) as Date
---
{ from: (storeToday - |P1D|) as LocalDateTime,
  to: storeToday as LocalDateTime }]]></ee:set-variable>
  </ee:variables>
</ee:transform>
<db:select config-ref="Oracle_DB">
  <db:sql>SELECT SALE_ID, STORE_ID, SALE_TS, AMOUNT FROM SALES
           WHERE SALE_TS >= :fromTs AND SALE_TS &lt; :toTs</db:sql>
  <db:parameter-types>
    <db:parameter-type key="fromTs" type="TIMESTAMP"/>
    <db:parameter-type key="toTs" type="TIMESTAMP"/>
  </db:parameter-types>
  <db:input-parameters>#[{ fromTs: vars.range.from, toTs: vars.range.to }]</db:input-parameters>
</db:select>`,
        },
        {
          label: 'Start the JVM with -Duser.timezone=America/Chicago',
          ok: false,
          note: 'It moves the range, but it changes the clock of every flow, log line and scheduler in the app, and the app breaks again on a worker that runs in another zone. The rule that the extract follows the store day belongs in the flow, not in a setting of the worker.',
          after: `<!-- JVM argument on the worker: -Duser.timezone=America/Chicago -->
<ee:transform>
  <ee:variables>
    <ee:set-variable variableName="range"><![CDATA[%dw 2.0
output application/java
---
{ from: ((now() - |P1D|) as Date) as DateTime,
  to: (now() as Date) as DateTime }]]></ee:set-variable>
  </ee:variables>
</ee:transform>
<db:select config-ref="Oracle_DB">
  <db:sql>SELECT SALE_ID, STORE_ID, SALE_TS, AMOUNT FROM SALES
           WHERE SALE_TS BETWEEN :fromTs AND :toTs</db:sql>
  <db:input-parameters>#[{ fromTs: vars.range.from, toTs: vars.range.to }]</db:input-parameters>
</db:select>`,
        },
        {
          label: 'Start the range 6 hours earlier so the evening sales are inside it',
          ok: false,
          note: 'Six hours is right only in winter, and it counts the last 6 hours of the day before in this file and in the one from yesterday. Every sale in that window is sent twice, and the totals are too high.',
          after: `<ee:transform>
  <ee:variables>
    <ee:set-variable variableName="range"><![CDATA[%dw 2.0
output application/java
---
{ from: (((now() - |P1D|) as Date) as DateTime) - |PT6H|,
  to: ((now() as Date) as DateTime) - |PT6H| }]]></ee:set-variable>
  </ee:variables>
</ee:transform>
<db:select config-ref="Oracle_DB">
  <db:sql>SELECT SALE_ID, STORE_ID, SALE_TS, AMOUNT FROM SALES
           WHERE SALE_TS BETWEEN :fromTs AND :toTs</db:sql>
  <db:input-parameters>#[{ fromTs: vars.range.from, toTs: vars.range.to }]</db:input-parameters>
</db:select>`,
        },
        {
          label: 'Change the scheduler to 06:30 UTC so the whole Chicago day has passed',
          ok: false,
          note: 'The time of the run does not change the range. The flow still takes midnight UTC to midnight UTC from the date it runs on, so the cut is at 18:00 Chicago whatever the run time.',
          after: `<!-- scheduler: daily at 06:30 UTC -->
<ee:transform>
  <ee:variables>
    <ee:set-variable variableName="range"><![CDATA[%dw 2.0
output application/java
---
{ from: ((now() - |P1D|) as Date) as DateTime,
  to: (now() as Date) as DateTime }]]></ee:set-variable>
  </ee:variables>
</ee:transform>
<db:select config-ref="Oracle_DB">
  <db:sql>SELECT SALE_ID, STORE_ID, SALE_TS, AMOUNT FROM SALES
           WHERE SALE_TS BETWEEN :fromTs AND :toTs</db:sql>
  <db:input-parameters>#[{ fromTs: vars.range.from, toTs: vars.range.to }]</db:input-parameters>
</db:select>`,
        },
      ],
    },
    retest: [
      ['INFO', 'sales-extractFlow: store day 2026-11-04, range 2026-11-04T00:00 to 2026-11-05T00:00 (America/Chicago)'],
      ['DEBUG', 'sales-extractFlow: sale at 20:41 Chicago is in the file of its own day'],
      ['INFO', 'sales-extractFlow: 52,844 sales, $2,454,100, total matches the register report'],
    ],
    cause: 'The worker runs in UTC, and the flow takes the date from now() and builds midnight UTC for the range. SALE_TS is the store clock in Chicago, so the extract covers 18:00 to 18:00 in Chicago (19:00 in summer), and the evening sales of each day land in the next day\'s file.',
    runbook: {
      quick: 'Rerun the wrong days by hand with the store dates, and send the corrected files to finance.',
      permanent: 'Work out the business day in the time zone of the data (now() >> a zone from a property), bind the range as TIMESTAMP, and use a half open range (>= from, < to).',
      where: ['src/main/mule/daily-sales-extract.xml: the Transform that builds the range, the db:select and its parameter types', 'The register report for the same store day'],
      prevent: ['Name the time zone of every DATE column in the data dictionary', 'Run a nightly check of the extract total against the register total'],
    },
  },

  {
    id: 'oracle-ora-00001-redelivery',
    second: {
      title: 'The redelivered payment is posted to the ledger twice',
      symptom: 'The dead letter queue is empty, but finance finds some payments twice in the ledger. They match the events that timed out the first time.',
      error: 'No error: the ledger holds two entries of 49.90 for order O-55120',
      log: [
        ['INFO', 'payment-eventFlow: event E-90611 first call to the ledger timed out after 10,000 ms, nack'],
        ['WARN', 'payment-eventFlow: event E-90611 delivery 2, MERGE found the row, ledger answered 201 for a new entry'],
        ['ERROR', 'Ledger: two entries for order O-55120, event E-90611, 49.90 posted twice'],
      ],
      causes: [
        { label: 'The MERGE changes the row again on a second delivery and posts a second time.', ok: false },
        { label: 'The ledger finished the first call after the timeout, and the second call has no key, so the ledger books it as a new payment.', ok: true },
        { label: 'Anypoint MQ delivers the event twice before the first ack.', ok: false },
        { label: 'The MERGE matches on the wrong key, so two events look like one.', ok: false },
      ],
      fixWhere: 'src/main/mule/ledger-request.xml: the HTTP Request to the ledger service',
      fix: [
        { label: 'Send the event ID in an Idempotency-Key header of the ledger request', ok: true, note: 'The ledger stores the key with the entry. When the same key comes in again, it answers with the first entry and books nothing new, so a repeat after a timeout is safe.', log: [['INFO', 'payment-eventFlow: ledger request with Idempotency-Key E-90611']] },
        { label: 'Lower the responseTimeout of the ledger request to 3 seconds', ok: false, note: 'More calls time out, and each timed out call may still be booked. The number of double entries grows.' },
        { label: 'Acknowledge the message before the ledger call', ok: false, note: 'A payment whose ledger call fails is then lost, because the message is gone and the row says NEW forever.' },
        { label: 'Read the ledger with a GET first and post only when the entry is missing', ok: false, note: 'Two deliveries can run on two replicas at once. Both reads find nothing and both post, so the double entry stays possible.' },
      ],
      deployed: [['INFO', 'payment-eventFlow: event E-90702 delivery 2, ledger returned the first entry, 1 entry for the order']],
      lesson: 'Making the database step safe to repeat lets the message reach the next step, and the next step now sees repeats. Every step after a message source must be safe to run twice, not only the first one.',
    },
    title: 'A redelivered message hits the unique key it wrote itself',
    severity: 'P1',
    error: 'DB:QUERY_EXECUTION: ORA-00001: unique constraint (PAY.PAYMENT_EVENT_PK) violated',
    symptom: 'About one payment event in a hundred ends up in the dead letter queue with ORA-00001, and the ledger never gets the payment.',
    story:
      'payment-event-writer takes payment events of Brightmart from an Anypoint MQ queue, saves each one in PAYMENT_EVENT and posts it to the ledger service. Some events end in the dead letter queue with ORA-00001, and the ledger never gets them.',
    app: 'payment-event-writer',
    flow: {
      name: 'payment-eventFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'brightmart-payment-events, ack mode MANUAL'],
        ['ins', 'Database Insert', 'PAYMENT_EVENT, primary key EVENT_ID'],
        ['post', 'HTTP Request', 'ledger service, 10 s timeout'],
        ['ack', 'Anypoint MQ Ack', 'after the ledger call'],
      ],
      handler: ['On Error Propagate', 'ANY: nack, back to the queue'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'brightmart-payment-events, ack mode MANUAL'],
        ['ins', 'Database Update', 'MERGE on EVENT_ID, a second delivery changes nothing'],
        ['post', 'HTTP Request', 'ledger service, 10 s timeout'],
        ['ack', 'Anypoint MQ Ack', 'after the ledger call'],
      ],
    },
    failAt: 'ins',
    metrics: [
      { id: 'dlq', label: 'Events in the dead letter queue', start: 140, broken: 6, patched: -140, fixed: -140 },
      { id: 'dups', label: 'ORA-00001 errors in the last hour', start: 38, broken: 2, patched: -38, fixed: -38 },
    ],
    logs: {
      start: [
        ['ERROR', 'payment-eventFlow: HTTP:TIMEOUT ledger service, event E-90114, nack'],
        ['ERROR', 'payment-eventFlow: DB:QUERY_EXECUTION ORA-00001: unique constraint (PAY.PAYMENT_EVENT_PK) violated, event E-90114, delivery 2'],
      ],
      broken: [
        ['ERROR', 'payment-eventFlow: DB:QUERY_EXECUTION ORA-00001: unique constraint (PAY.PAYMENT_EVENT_PK) violated, event E-{n}'],
        ['WARN', 'Anypoint MQ: event E-{n} moved to the dead letter queue after 5 deliveries'],
      ],
      patched: [['INFO', 'payment-eventFlow: event E-{n} replayed, ledger accepted']],
      fixed: [['INFO', 'payment-eventFlow: event E-{n} already stored, ledger accepted']],
    },
    evidence: [
      {
        title: 'Delivery history of event E-90114',
        text: `delivery 1  10:02:11  insert ok (row committed)  ledger call timeout after 10,000 ms  nack
delivery 2  10:02:41  insert ORA-00001                          nack
delivery 3  10:03:41  insert ORA-00001                          nack
delivery 4  10:05:41  insert ORA-00001                          nack
delivery 5  10:09:41  insert ORA-00001                          dead letter queue`,
      },
      {
        title: 'The insert in payment-event-writer.xml',
        text: `<db:insert config-ref="Oracle_DB">
  <db:sql>INSERT INTO PAYMENT_EVENT (EVENT_ID, ORDER_ID, AMOUNT, STATUS)
          VALUES (:id, :orderId, :amount, 'NEW')</db:sql>
  <db:input-parameters>#[{ id: payload.eventId, orderId: payload.orderId,
    amount: payload.amount }]</db:input-parameters>
</db:insert>`,
      },
      {
        title: 'Ledger service, p99 latency',
        text: `10:00  p99 3.1 s
10:02  p99 12.4 s  (timeouts at 10 s)
10:06  p99 2.8 s`,
      },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'About one payment event in a hundred ends in the dead letter queue, and the ledger never gets the payment.',
        why: 'When the call to the ledger times out, the row is already saved and the message comes back. The second try inserts the same event again, the database refuses the duplicate key, and the flow stops before it reaches the ledger.',
        goal: 'Find why the second delivery fails, then change the write so a repeat of the same event does nothing and the flow goes on to the ledger.',
      },
      terms: [
        ['Dead letter queue', 'A queue where a message is put aside after too many failed deliveries.'],
        ['Redelivery', 'The queue sends the same message again because the first try was not confirmed.'],
        ['Primary key', 'The column that must be different in every row. Here it is EVENT_ID.'],
        ['ORA-00001', 'The database refuses a row because a row with the same key already exists.'],
        ['MERGE', 'An SQL statement that adds a row only when no matching row exists yet.'],
      ],
      tools: [
        { id: 'history', title: 'Delivery history of one event in Anypoint MQ', relevant: true, text: 'E-90114  delivery 1: insert ok, ledger timeout, nack\nE-90114  delivery 2: insert ORA-00001, nack\nE-90114  delivery 5: moved to the dead letter queue', says: 'The first delivery saved the row. Every later delivery fails at the insert and never reaches the ledger.' },
        { id: 'xml', title: 'The insert in payment-event-writer.xml', relevant: true, text: 'db:insert INTO PAYMENT_EVENT\n  VALUES (:id, :orderId, :amount, NEW)\nno check for an existing row', says: 'The statement always tries to add the row. It does not allow for a row that is already there.' },
        { id: 'row', title: 'Database: the row of the event', relevant: true, text: 'EVENT_ID  E-90114\nSTATUS    NEW\nCreated   10:02:11\n1 row found', says: 'The row exists since the first delivery. The second insert has the same key.' },
        { id: 'ledger', title: 'Ledger service: p99 latency', relevant: false, text: '10:00  p99 3.1 s\n10:02  p99 12.4 s\n10:06  p99 2.8 s', says: 'The ledger was slow for a few minutes and that starts the timeout. It was fine again by 10:06, so it does not explain the failures that follow.' },
        { id: 'queue', title: 'Anypoint MQ: settings of the queue', relevant: false, text: 'Ack mode: MANUAL\nMax deliveries: 5\nDead letter queue: 140 messages', says: 'The queue does what it was set to do: it sends the message again, then sets it aside.' },
        { id: 'dbhealth', title: 'Database health', relevant: false, text: 'CPU 18%\nTablespace 52% used\nNo lock waits', says: 'The database is healthy. It refuses the row only because the key exists.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/payment-event-writer.xml. Change this: the Database Insert of payment-eventFlow.',
          'A MERGE on EVENT_ID with WHEN NOT MATCHED THEN INSERT does this. It runs with the Database Update operation, not with Insert.',
          '1. Replace db:insert with db:update 2. Replace <db:sql>INSERT with <db:sql><![CDATA[MERGE 3. After the line <db:sql><![CDATA[MERGE INTO PAYMENT_EVENT add t USING (SELECT :id AS EVENT_ID FROM DUAL) s ON (t.EVENT_ID = s.EVENT_ID) WHEN NOT MATCHED THEN INSERT 4. Replace </db:sql> with ]]></db:sql> 5. In <db:input-parameters>, replace db:insert with db:update',
        ],
        template: `<[[op|db:insert]] config-ref="Oracle_DB">
  [[m1|<db:sql>INSERT]] INTO PAYMENT_EVENT [[m2|]]
          (EVENT_ID, ORDER_ID, AMOUNT, STATUS)
          VALUES (:id, :orderId, :amount, 'NEW')[[m3|</db:sql>]]
  <db:input-parameters>#[{ id: payload.eventId, orderId: payload.orderId,
    amount: payload.amount }]</db:input-parameters>
</[[op2|db:insert]]>`,
        pass: {
          op: 'db:update',
          m1: '<db:sql><![CDATA[MERGE',
          m2: 't USING (SELECT :id AS EVENT_ID FROM DUAL) s ON (t.EVENT_ID = s.EVENT_ID) WHEN NOT MATCHED THEN INSERT',
          m3: ']]></db:sql>',
          op2: 'db:update',
        },
        fields: {
          op: { accept: (v) => /^db:update$/i.test(v), note: 'A MERGE is not an insert. The operation must be db:update.' },
          m1: { accept: (v) => /^<db:sql>\s*<!\[CDATA\[\s*MERGE$/i.test(v), note: 'The statement still starts with INSERT. Start it with MERGE, inside a CDATA block.' },
          m2: { accept: (v) => /^(\w+)\s+USING\s*\(\s*SELECT\s+:id\s+AS\s+EVENT_ID\s+FROM\s+DUAL\s*\)\s*(\w+)\s+ON\s*\(\s*\1\.EVENT_ID\s*=\s*\2\.EVENT_ID\s*\)\s+WHEN\s+NOT\s+MATCHED\s+THEN\s+INSERT$/i.test(v), note: 'The statement does not check for the key first. Match on EVENT_ID, and insert only WHEN NOT MATCHED.' },
          m3: { accept: (v) => /^\]\]>\s*<\/db:sql>$/.test(v), note: 'The CDATA block of the SQL is not closed before the db:sql tag.' },
          op2: { accept: (v) => /^db:update$/i.test(v), note: 'The closing tag must match the opening one: db:update.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'Ledger service slow again, event E-90611 times out, nack'],
          ['ERROR', 'payment-eventFlow: DB:QUERY_EXECUTION ORA-00001: unique constraint (PAY.PAYMENT_EVENT_PK) violated, event E-90611, delivery 2'],
        ],
      },
    },
    quick: {
      options: [
        {
          label: 'Delete the rows of the 140 dead letter events from PAYMENT_EVENT and replay the queue',
          ok: true,
          note: 'With no row in the way, the insert works, the ledger call works now that the service is healthy, and the 140 payments reach the ledger. The insert is still not safe for a second delivery, so the next ledger timeout does the same.',
          log: [['INFO', 'DBA: 140 rows deleted from PAYMENT_EVENT by event id'], ['INFO', 'Anypoint MQ: dead letter queue replayed, 140 messages']],
        },
        {
          label: 'Raise maxDeliveries of the queue from 5 to 50',
          ok: false,
          note: 'The insert fails the same way on every delivery. The messages stay longer in the queue and the 50 failures per event add load.',
          log: [['INFO', 'Anypoint MQ: maxDeliveries 50'], ['ERROR', 'payment-eventFlow: DB:QUERY_EXECUTION ORA-00001: unique constraint (PAY.PAYMENT_EVENT_PK) violated']],
        },
        {
          label: 'Restart payment-event-writer',
          ok: false,
          note: 'The rows are still in the table, so each redelivered message fails at the insert again.',
          log: [['INFO', 'Application restarted'], ['ERROR', 'payment-eventFlow: DB:QUERY_EXECUTION ORA-00001: unique constraint (PAY.PAYMENT_EVENT_PK) violated']],
        },
      ],
      relapse: 10,
      back: [
        ['WARN', 'Ledger service slow again, 6 timeouts in 2 minutes'],
        ['ERROR', 'payment-eventFlow: DB:QUERY_EXECUTION ORA-00001: unique constraint (PAY.PAYMENT_EVENT_PK) violated, event E-90302'],
      ],
    },
    permanent: {
      file: 'src/main/mule/payment-event-writer.xml',
      where: 'Anypoint Studio: the Database Insert of payment-eventFlow',
      lang: 'xml',
      before: `<db:insert config-ref="Oracle_DB">
  <db:sql>INSERT INTO PAYMENT_EVENT (EVENT_ID, ORDER_ID, AMOUNT, STATUS)
          VALUES (:id, :orderId, :amount, 'NEW')</db:sql>
  <db:input-parameters>#[{ id: payload.eventId, orderId: payload.orderId,
    amount: payload.amount }]</db:input-parameters>
</db:insert>`,
      options: [
        {
          label: 'Write the row with a MERGE on EVENT_ID, so a second delivery does nothing',
          ok: true,
          note: 'MERGE inserts only when the key is not there. On a redelivery the statement finds the row, changes nothing and returns, so the flow goes on to the ledger call. The insert and the retry are both safe to repeat, and the primary key stays as the last guard against duplicates.',
          after: `<db:update config-ref="Oracle_DB">
  <db:sql><![CDATA[MERGE INTO PAYMENT_EVENT t
USING (SELECT :id AS EVENT_ID FROM DUAL) s
   ON (t.EVENT_ID = s.EVENT_ID)
 WHEN NOT MATCHED THEN
   INSERT (EVENT_ID, ORDER_ID, AMOUNT, STATUS)
   VALUES (:id, :orderId, :amount, 'NEW')]]></db:sql>
  <db:input-parameters>#[{ id: payload.eventId, orderId: payload.orderId,
    amount: payload.amount }]</db:input-parameters>
</db:update>`,
        },
        {
          label: 'Catch the error with On Error Continue for DB:QUERY_EXECUTION around the insert',
          ok: false,
          note: 'ORA-00001 is one of many errors under DB:QUERY_EXECUTION. The handler would also hide a bad column, a lock timeout or a full tablespace, and the flow would post payments to the ledger that were never stored.',
          after: `<try>
  <db:insert config-ref="Oracle_DB">
    <db:sql>INSERT INTO PAYMENT_EVENT (EVENT_ID, ORDER_ID, AMOUNT, STATUS)
            VALUES (:id, :orderId, :amount, 'NEW')</db:sql>
    <db:input-parameters>#[{ id: payload.eventId, orderId: payload.orderId,
      amount: payload.amount }]</db:input-parameters>
  </db:insert>
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION"/>
  </error-handler>
</try>`,
        },
        {
          label: 'Check with a Database Select first and insert only when the row is not found',
          ok: false,
          note: 'Two deliveries of the same event can run at the same time on two replicas. Both selects find nothing, both inserts run, and one fails with ORA-00001 again. The check and the write must be one statement.',
          after: `<db:select config-ref="Oracle_DB">
  <db:sql>SELECT 1 FROM PAYMENT_EVENT WHERE EVENT_ID = :id</db:sql>
  <db:input-parameters>#[{ id: payload.eventId }]</db:input-parameters>
</db:select>
<choice>
  <when expression="#[isEmpty(payload)]">
    <db:insert config-ref="Oracle_DB">
      <db:sql>INSERT INTO PAYMENT_EVENT (EVENT_ID, ORDER_ID, AMOUNT, STATUS)
              VALUES (:id, :orderId, :amount, 'NEW')</db:sql>
      <db:input-parameters>#[{ id: vars.event.eventId, orderId: vars.event.orderId,
        amount: vars.event.amount }]</db:input-parameters>
    </db:insert>
  </when>
</choice>`,
        },
        {
          label: 'Drop the primary key on EVENT_ID so the second insert is allowed',
          ok: false,
          note: 'The error is gone, and each redelivery now adds a second row. The ledger and the reports then count a payment twice, and nothing in the table says which row is the real one.',
          after: `<!-- DDL: ALTER TABLE PAYMENT_EVENT DROP CONSTRAINT PAYMENT_EVENT_PK -->
<db:insert config-ref="Oracle_DB">
  <db:sql>INSERT INTO PAYMENT_EVENT (EVENT_ID, ORDER_ID, AMOUNT, STATUS)
          VALUES (:id, :orderId, :amount, 'NEW')</db:sql>
  <db:input-parameters>#[{ id: payload.eventId, orderId: payload.orderId,
    amount: payload.amount }]</db:input-parameters>
</db:insert>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Ledger service slow again, event E-90611 times out, nack'],
      ['DEBUG', 'payment-eventFlow: event E-90611 delivery 2, MERGE found the row, 0 rows changed'],
      ['INFO', 'payment-eventFlow: event E-90611 posted to the ledger, acked, dead letter queue empty'],
    ],
    cause: 'The flow inserts the row, calls the ledger, and only then acknowledges the message. When the ledger call times out, the row is already committed, and the message comes back. The second delivery runs the same INSERT, Oracle refuses the duplicate key with ORA-00001, and the flow fails before it reaches the ledger again. After 5 deliveries the event is dead lettered.',
    runbook: {
      quick: 'Delete the rows of the dead lettered events by event id and replay the dead letter queue.',
      permanent: 'Make the write safe to repeat: MERGE on the business key (or INSERT with a check in the same statement), so a redelivered message passes the database step and continues to the next step.',
      where: ['src/main/mule/payment-event-writer.xml: the database write before the ledger call', 'The delivery history of an event in Anypoint MQ and the ORA-00001 lines in the logs'],
      prevent: ['A review rule: every step after a message source must be safe to run twice', 'Alert when the dead letter queue has more than 10 messages, and read the error before replaying'],
    },
  },

  {
    id: 'oracle-ora-04068-package-state',
    second: {
      title: 'The retry adds points twice after a timeout',
      symptom: 'The deploy no longer fails any request, but some customers have double points for one purchase. It happens on the slow days.',
      error: 'No error: customer C-20771 has 240 points for purchase P-8841, expected 120',
      log: [
        ['WARN', 'add-pointsFlow: purchase P-8841 attempt 1 query timeout after 30 s (ORA-01013)'],
        ['INFO', 'add-pointsFlow: purchase P-8841 attempt 2, 120 points added'],
        ['ERROR', 'Loyalty: customer C-20771 has 240 points for purchase P-8841, expected 120'],
      ],
      causes: [
        { label: 'Until Successful retries every error, and after a timeout the first call had already booked the points, so the second call adds them again.', ok: true },
        { label: 'The package state is stale again and the procedure runs twice per call.', ok: false },
        { label: 'The pool gives out a connection from before the deploy and the procedure runs on it twice.', ok: false },
        { label: 'The rule table in the package holds the points twice for some purchases.', ok: false },
      ],
      fixWhere: 'src/main/mule/add-points.xml: the Until Successful around the stored procedure',
      fix: [
        { label: 'Raise maxRetries of the Until Successful from 2 to 5', ok: false, note: 'More retries means more chances to add points again after a timeout. It does not tell the two kinds of error apart.' },
        { label: 'Raise millisBetweenRetries from 200 to 5000', ok: false, note: 'The wait is not the problem. The first call is already booked when it times out, and the second call adds the points anyway.' },
        { label: 'Replace Until Successful with a Try whose On Error Continue has a when expression on error.description containing ORA-04068, calling the procedure once more, and let other errors propagate', ok: true, note: 'ORA-04068 is raised before the procedure body runs, so one more call is safe. A timeout or any other error is not retried by the flow, so no points are added twice and the client sees the error.', log: [['INFO', 'add-pointsFlow: retry only on ORA-04068']] },
        { label: 'Set queryTimeout to 120 seconds so timeouts do not happen', ok: false, note: 'Slow calls then hold their connection for 2 minutes, and a client that gives up still sees a failure while the points are booked.' },
      ],
      deployed: [['INFO', 'add-pointsFlow: ORA-04068 retried once, timeout on P-8902 returned as HTTP 504, no points added twice']],
      lesson: 'A retry that fixed one error also covers every other error. Retry only the error you know is safe, and ask what the call changed before the failure.',
    },
    title: 'Every deploy of the package fails one call per pooled connection',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: ORA-04068: existing state of packages has been discarded (ORA-04061, ORA-06508: PL/SQL: could not find program unit being called)',
    symptom: 'After the database team deploys a new version of the loyalty package, about ten loyalty point requests fail with ORA-04068. Then everything works again without anyone doing anything.',
    story:
      'loyalty-points-api adds points for Brightmart purchases by calling the stored procedure LOYALTY_PKG.ADD_POINTS. Yesterday at 14:00 the database team deployed a new package body. Right after that 10 requests failed with ORA-04068, then all worked again.',
    app: 'loyalty-points-api',
    flow: {
      name: 'add-pointsFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /points'],
        ['map', 'Transform Message', 'purchase to procedure arguments'],
        ['call', 'Database Stored procedure', 'LOYALTY_PKG.ADD_POINTS'],
        ['out', 'Transform Message', 'JSON response'],
      ],
      handler: ['On Error Propagate', 'ANY: HTTP 500'],
      after: [
        ['src', 'HTTP Listener', 'POST /points'],
        ['map', 'Transform Message', 'purchase to procedure arguments'],
        ['call', 'Until Successful + Stored procedure', 'LOYALTY_PKG.ADD_POINTS, 2 retries'],
        ['out', 'Transform Message', 'JSON response'],
      ],
    },
    failAt: 'call',
    metrics: [
      { id: 'failed', label: 'Point requests failed since 14:00', start: 10, broken: 1, patched: 0, fixed: 0 },
      { id: 'lost', label: 'Purchases without points', start: 10, broken: 1, patched: -2, fixed: -3 },
    ],
    logs: {
      start: [
        ['ERROR', 'add-pointsFlow: DB:QUERY_EXECUTION ORA-04068: existing state of packages has been discarded'],
        ['ERROR', 'Caused by: ORA-04061: existing state of package body "LOYALTY.LOYALTY_PKG" has been invalidated'],
      ],
      broken: [
        ['ERROR', 'add-pointsFlow: DB:QUERY_EXECUTION ORA-04068, purchase P-{n}, HTTP 500'],
        ['INFO', 'add-pointsFlow: purchase P-{n} 120 points added'],
      ],
      patched: [['INFO', 'add-pointsFlow: purchase P-{n} 120 points added, new connection']],
      fixed: [['INFO', 'add-pointsFlow: purchase P-{n} ORA-04068 on the first call, retried, 120 points added']],
    },
    evidence: [
      {
        title: 'Deploy log of the database team',
        text: `14:00:03  CREATE OR REPLACE PACKAGE BODY LOYALTY.LOYALTY_PKG  ok
14:00:03  package has package-level variables (g_rules, g_loaded_at)
14:00:03  sessions that hold the old state get ORA-04068 on their next call`,
      },
      {
        title: 'Requests of add-pointsFlow per connection, 14:00 to 14:03',
        text: `connection  first call after 14:00      second call
c1          ORA-04068                   ok
c2          ORA-04068                   ok
...
c10         ORA-04068                   ok
10 failed, 0 failures after the first call on each connection`,
      },
      {
        title: 'The call in loyalty-points-api.xml',
        text: `<db:stored-procedure config-ref="Oracle_DB">
  <db:sql>{ call LOYALTY_PKG.ADD_POINTS(:customerId, :amount) }</db:sql>
  <db:input-parameters>#[{ customerId: vars.customerId, amount: vars.amount }]</db:input-parameters>
</db:stored-procedure>`,
      },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'After the database team deploys a new package, about ten loyalty point requests fail, and then everything works again without anyone doing anything.',
        why: 'The package keeps data in memory for each connection. A deploy throws that data away, so the first call on each of the 10 pooled connections fails once, and the next call on the same connection works.',
        goal: 'Find why exactly ten calls fail, then wrap the call so it is tried again once the connection has the new package.',
      },
      terms: [
        ['Package', 'A group of stored procedures that lives in the Oracle database.'],
        ['Package state', 'Values a package keeps in memory for each connection. A deploy discards them.'],
        ['ORA-04068', 'The error a connection gets on its first call after its package state was discarded.'],
        ['Until Successful', 'A Mule scope that runs its content again when it fails, up to a number of tries.'],
        ['Pool', 'The set of connections the app keeps open and reuses. Here it has 10.'],
      ],
      tools: [
        { id: 'deploy', title: 'Deploy log of the database team', relevant: true, text: '14:00:03  new body of LOYALTY.LOYALTY_PKG installed\n14:00:03  the package has package level variables\n14:00:03  sessions with the old state fail on their next call', says: 'The deploy changed a package that holds state. Open sessions must fail once to pick up the new one.' },
        { id: 'perconn', title: 'Calls of add-pointsFlow per connection after 14:00', relevant: true, text: 'c1   first call ORA-04068   second call ok\nc2   first call ORA-04068   second call ok\nc10  first call ORA-04068   second call ok', says: 'Every connection fails exactly once and then works. That is why there are 10 failures for a pool of 10.' },
        { id: 'xml', title: 'The call in loyalty-points-api.xml', relevant: true, text: 'db:stored-procedure\n  call LOYALTY_PKG.ADD_POINTS(:customerId, :amount)\nno scope that tries again', says: 'The call is made once. When it fails, the error goes straight back to the client.' },
        { id: 'pool', title: 'The pool settings of Oracle_DB', relevant: false, text: 'maxPoolSize 10, minPoolSize 2\nWaiting requests: 0\nTimeouts waiting for a connection: 0', says: 'The pool is fine. The calls reach the database and are refused there.' },
        { id: 'dbload', title: 'Database sessions and CPU', relevant: false, text: 'CPU 15%\n10 sessions of loyalty-points-api, all connected', says: 'The database is healthy and all sessions are there. They only hold old package state.' },
        { id: 'runtime', title: 'Runtime Manager: the app', relevant: false, text: 'CPU 8%, heap 44%\nRestarts: 0', says: 'The app is healthy. The failures do not come from the worker.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/loyalty-points-api.xml. Change this: the Database Stored procedure of add-pointsFlow.',
          'Use Until Successful around the stored procedure. A small number of tries is enough, because each connection fails only once.',
          '1. At the top add <until-successful maxRetries="2" millisBetweenRetries="200"> 2. After the line </db:stored-procedure> add </until-successful>',
        ],
        template: `[[open|]]
  <db:stored-procedure config-ref="Oracle_DB">
    <db:sql>{ call LOYALTY_PKG.ADD_POINTS(:customerId, :amount) }</db:sql>
    <db:input-parameters>#[{ customerId: vars.customerId, amount: vars.amount }]</db:input-parameters>
  </db:stored-procedure>
[[close|]]`,
        pass: {
          open: '<until-successful maxRetries="2" millisBetweenRetries="200">',
          close: '</until-successful>',
        },
        fields: {
          open: { accept: (v) => { const r = /\bmaxRetries\s*=\s*["']?(\d+)["']?/i.exec(v); const w = /\bmillisBetweenRetries\s*=\s*["']?(\d+)["']?/i.exec(v); return /^<until-successful\b[^>]*>$/i.test(v) && !!r && !!w && Number(r[1]) >= 1 && Number(r[1]) <= 5 && Number(w[1]) >= 50 && Number(w[1]) <= 5000 }, note: 'The call is not wrapped in a scope that tries again, with a few tries and a short pause.' },
          close: { accept: (v) => /^<\/until-successful\s*>$/i.test(v), note: 'The Until Successful scope is not closed after the call.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'add-pointsFlow: DB:QUERY_EXECUTION ORA-04068: existing state of packages has been discarded'],
          ['WARN', 'add-pointsFlow: purchase P-8790 HTTP 500, no points added'],
        ],
      },
    },
    quick: {
      options: [
        {
          label: 'Restart loyalty-points-api and send the 10 failed purchases again',
          ok: true,
          note: 'The restart opens new connections, and a new session loads the new package state on its first call. The 10 purchases get their points. The next package deploy discards the state of the pool again and the same 10 calls fail.',
          log: [['INFO', 'Application restarted, Oracle_DB pool: new connections'], ['INFO', 'add-pointsFlow: 10 purchases replayed, points added']],
        },
        {
          label: 'Ask the database team to recompile the package again',
          ok: false,
          note: 'The package is valid. A new compile discards the state of every open session once more, so the pool gets 10 more failures.',
          log: [['INFO', 'DBA: package LOYALTY_PKG recompiled'], ['ERROR', 'add-pointsFlow: DB:QUERY_EXECUTION ORA-04068: existing state of packages has been discarded']],
        },
        {
          label: 'Raise maxWait of the pool from 10 to 60 seconds',
          ok: false,
          note: 'The error does not come from waiting for a connection. The call reaches the database and is refused at once, so a longer wait changes nothing.',
        },
      ],
      relapse: 8,
      back: [
        ['INFO', 'Database team: new version of LOYALTY_PKG deployed'],
        ['ERROR', 'add-pointsFlow: DB:QUERY_EXECUTION ORA-04068: existing state of packages has been discarded'],
      ],
    },
    permanent: {
      file: 'src/main/mule/loyalty-points-api.xml',
      where: 'Anypoint Studio: the Database Stored procedure of add-pointsFlow',
      lang: 'xml',
      before: `<db:stored-procedure config-ref="Oracle_DB">
  <db:sql>{ call LOYALTY_PKG.ADD_POINTS(:customerId, :amount) }</db:sql>
  <db:input-parameters>#[{ customerId: vars.customerId, amount: vars.amount }]</db:input-parameters>
</db:stored-procedure>`,
      options: [
        {
          label: 'Wrap the call in Until Successful with 2 retries',
          ok: true,
          note: 'ORA-04068 is raised before the procedure body runs, and the session has the new state when the error is returned. A second call on the same connection works, and nothing was changed by the first one, so the retry cannot add points twice. The client never sees the deploy.',
          after: `<until-successful maxRetries="2" millisBetweenRetries="200">
  <db:stored-procedure config-ref="Oracle_DB">
    <db:sql>{ call LOYALTY_PKG.ADD_POINTS(:customerId, :amount) }</db:sql>
    <db:input-parameters>#[{ customerId: vars.customerId, amount: vars.amount }]</db:input-parameters>
  </db:stored-procedure>
</until-successful>`,
        },
        {
          label: 'Set testConnectionOnCheckout to true on the pool',
          ok: false,
          note: 'The test query (a plain SELECT from DUAL) works on a connection with stale package state. Only a call into the package finds the problem, so the first call on every connection still fails.',
          after: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="10" minPoolSize="2"
        testConnectionOnCheckout="true"/>
  </db:oracle-connection>
</db:config>`,
        },
        {
          label: 'Catch the error with On Error Continue and answer HTTP 200',
          ok: false,
          note: 'The client sees a success, but the points were never added. The customers lose them and nobody knows, which is worse than a visible error.',
          after: `<try>
  <db:stored-procedure config-ref="Oracle_DB">
    <db:sql>{ call LOYALTY_PKG.ADD_POINTS(:customerId, :amount) }</db:sql>
    <db:input-parameters>#[{ customerId: vars.customerId, amount: vars.amount }]</db:input-parameters>
  </db:stored-procedure>
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION"/>
  </error-handler>
</try>`,
        },
        {
          label: 'Set maxIdleTime to 60 seconds so connections are replaced often',
          ok: false,
          note: 'Connections under steady traffic are never idle for 60 seconds, so the old ones stay in the pool through a deploy. Where idle ones are replaced, the failures only move to another time.',
          after: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="10" minPoolSize="2" maxIdleTime="60"/>
  </db:oracle-connection>
</db:config>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Database team: new version of LOYALTY_PKG deployed at 14:00'],
      ['WARN', 'add-pointsFlow: ORA-04068 on connection c4, retry 1 of 2'],
      ['INFO', 'add-pointsFlow: retry ok, 10 connections refreshed, 0 failed requests, 0 purchases without points'],
    ],
    cause: 'The package keeps state in package variables. A deploy of the package body invalidates that state in every open session, and each session gets ORA-04068 on its next call into the package, once. The pool holds 10 long lived sessions, so every deploy fails 10 calls, and the flow returns the error to the client in place of calling again.',
    runbook: {
      quick: 'Restart the app to get new sessions and send the failed purchases again.',
      permanent: 'Retry the call a small number of times (Until Successful) because the first call fails before it changes anything. Where the package can be changed, remove package state or mark the package SERIALLY_REUSABLE so a deploy does not invalidate sessions.',
      where: ['src/main/mule/loyalty-points-api.xml: the db:stored-procedure and the scope around it', 'The deploy notes of the database team: the package has package variables'],
      prevent: ['Tell the app team before a package with state is deployed', 'Alert on ORA-04068 in the logs and compare it with the deploy time'],
    },
  },

  {
    id: 'oracle-ora-00054-for-update-nowait',
    second: {
      title: 'One label the printer rejects fails every poll',
      symptom: 'The ORA-00054 errors are gone, but at 15:20 printing stops. The queue grows again, and no label is printed for hours.',
      error: 'HTTP:BAD_REQUEST: 422 from the label printing service for JOB_ID 90077',
      log: [
        ['ERROR', 'label-pollFlow: print service 422 for JOB_ID 90077, label type HAZ-UN3481 not supported, poll rolled back'],
        ['WARN', 'label-pollFlow: replica-0, replica-1 and replica-2 each claimed JOB_ID 90077 in turn, 0 labels printed in the last 5 polls'],
        ['INFO', 'label-pollFlow: 0 ORA-00054 errors, 2,900 labels waiting'],
      ],
      causes: [
        { label: 'The NOWAIT errors are back and the replicas collide on the same rows again.', ok: false },
        { label: 'The print service is too slow and the polls time out.', ok: false },
        { label: 'One job with a label type the printer does not support is claimed first by every poll, the call fails and the whole poll rolls back, so nothing prints.', ok: true },
        { label: 'SKIP LOCKED skips too many rows, so the polls return no labels.', ok: false },
      ],
      fixWhere: 'src/main/mule/print-labels.xml: the print step and the claim query of label-pollFlow',
      fix: [
        { label: 'Raise FETCH FIRST from 50 to 500 rows', ok: false, note: 'The bad job is still in the batch, so the print call still fails and the whole poll is rolled back.' },
        { label: 'Print each label in its own Try with On Error Continue that marks the job ERROR after 3 attempts, and select only jobs with ATTEMPTS under 3', ok: true, note: 'A rejected label fails alone and is put aside after 3 tries, so the other 49 labels print in the same poll. The claim query no longer returns the bad job, and the ERROR status can be alerted on.', log: [['INFO', 'label-pollFlow: JOB_ID 90077 marked ERROR after 3 attempts, 49 labels printed']] },
        { label: 'Change ORDER BY JOB_ID to ORDER BY JOB_ID DESC', ok: false, note: 'The newest labels print, but the bad job and the old labels stay at the other end and are never printed. It hides the problem.' },
        { label: 'Scale label-queue-worker to 6 replicas', ok: false, note: 'Each replica claims the bad job in turn and fails too. More replicas make the same failure more often.' },
      ],
      deployed: [['INFO', 'label-pollFlow: 3 replicas, 150 labels per 10 seconds, 1 job in status ERROR, queue empty']],
      lesson: 'Without lock errors, every poll now reaches the print call, and one bad row can stop the whole batch. Handle a failure per row and keep a bad row from blocking the rows behind it.',
    },
    title: 'Two replicas claim the same rows with FOR UPDATE NOWAIT',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: ORA-00054: resource busy and acquire with NOWAIT specified or timeout expired',
    symptom: 'Shipping labels are printed late. About 4 polls in 10 fail with ORA-00054, and the label queue grows through the afternoon.',
    story:
      'label-queue-worker prints shipping labels for Brightmart orders. Each of its 3 replicas takes up to 50 rows from LABEL_JOB every 10 seconds. Many polls now fail with ORA-00054, and 3,200 labels are waiting.',
    app: 'label-queue-worker',
    flow: {
      name: 'label-pollFlow',
      steps: [
        ['src', 'Scheduler', 'every 10 seconds, 3 replicas'],
        ['tx', 'Try', 'transactionalAction ALWAYS_BEGIN'],
        ['claim', 'Database Select', 'LABEL_JOB NEW, FOR UPDATE NOWAIT, 50 rows'],
        ['print', 'HTTP Request', 'label printing service'],
        ['mark', 'Database Update', 'status PRINTED'],
      ],
      handler: ['On Error Propagate', 'ANY: the poll fails and tries again in 10 seconds'],
      after: [
        ['src', 'Scheduler', 'every 10 seconds, 3 replicas'],
        ['tx', 'Try', 'transactionalAction ALWAYS_BEGIN'],
        ['claim', 'Database Select', 'FOR UPDATE SKIP LOCKED, each replica gets other rows'],
        ['print', 'HTTP Request', 'label printing service'],
        ['mark', 'Database Update', 'status PRINTED'],
      ],
    },
    failAt: 'claim',
    metrics: [
      { id: 'queue', label: 'Labels waiting', start: 3200, broken: 60, patched: -100, fixed: -250 },
      { id: 'busy', label: 'ORA-00054 errors in the last minute', start: 11, broken: 0.5, patched: -2, fixed: -3 },
    ],
    logs: {
      start: [
        ['ERROR', 'label-pollFlow: DB:QUERY_EXECUTION ORA-00054: resource busy and acquire with NOWAIT specified or timeout expired'],
        ['WARN', 'label-pollFlow: replica-1 poll failed, 0 labels printed'],
      ],
      broken: [
        ['ERROR', 'label-pollFlow: replica-{n} DB:QUERY_EXECUTION ORA-00054: resource busy and acquire with NOWAIT specified or timeout expired'],
        ['INFO', 'label-pollFlow: replica-0 printed 50 labels'],
      ],
      patched: [['INFO', 'label-pollFlow: printed 50 labels, single replica']],
      fixed: [['INFO', 'label-pollFlow: replica-{n} claimed 50 other labels, printed']],
    },
    evidence: [
      {
        title: 'SELECT sid, blocking_session, event, seconds_in_wait FROM v$session WHERE module = \'label-queue-worker\'',
        text: ` SID BLOCKING_SESSION EVENT                          SECONDS_IN_WAIT
---- ---------------- ------------------------------ ---------------
 402                  SQL*Net message from client                  1
 417                  SQL*Net message from client                  0
 433                  SQL*Net message from client                  2
 (no waits: NOWAIT fails at once and does not queue)`,
      },
      {
        title: 'The claim in label-queue-worker.xml',
        text: `<db:select config-ref="Oracle_DB">
  <db:sql>SELECT JOB_ID, ORDER_ID, LABEL_TYPE FROM LABEL_JOB
           WHERE STATUS = 'NEW' AND ROWNUM <= 50
           FOR UPDATE NOWAIT</db:sql>
</db:select>`,
      },
      {
        title: 'Polls in the last 10 minutes, per replica',
        text: `replica-0  60 polls  22 failed with ORA-00054
replica-1  60 polls  25 failed with ORA-00054
replica-2  60 polls  24 failed with ORA-00054`,
      },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'Shipping labels are printed late. About 4 polls in 10 fail, and the queue of labels grows through the afternoon.',
        why: 'Three copies of the app poll every 10 seconds, and each one asks to lock the same 50 rows right away. If another copy already holds them, the database refuses the whole poll with ORA-00054, and that poll prints nothing.',
        goal: 'Find how the rows are claimed, then change the query so each copy takes rows that no other copy holds.',
      },
      terms: [
        ['Row lock', 'A lock the database puts on a row while one session works on it. Others must wait or go away.'],
        ['NOWAIT', 'Asks for the lock and fails at once if the row is already locked by another session.'],
        ['SKIP LOCKED', 'Asks for the lock and leaves out the rows that another session has locked, so it takes the next free ones.'],
        ['Replica', 'One running copy of the app. Here there are 3.'],
        ['ORA-00054', 'The error for a row that was locked when the query used NOWAIT.'],
      ],
      tools: [
        { id: 'polls', title: 'Polls of the last 10 minutes, per replica', relevant: true, text: 'replica-0: 60 polls, 22 failed\nreplica-1: 60 polls, 25 failed\nreplica-2: 60 polls, 24 failed', says: 'All three replicas fail about 4 polls in 10. The errors come from the replicas meeting each other.' },
        { id: 'xml', title: 'The claim query in label-queue-worker.xml', relevant: true, text: 'SELECT ... FROM LABEL_JOB\nWHERE STATUS = NEW AND ROWNUM <= 50\nFOR UPDATE NOWAIT', says: 'Every replica asks for the same first 50 rows and wants the lock with NOWAIT, so the second one is refused at once.' },
        { id: 'sessions', title: 'Database: sessions of the app', relevant: true, text: 'SID 402  waiting on: message from client\nSID 417  waiting on: message from client\nSID 433  waiting on: message from client\nNo session waits for a lock', says: 'Nobody waits in a queue. NOWAIT refuses at once, so the failure is immediate and nothing is blocked for long.' },
        { id: 'printer', title: 'The label printing service', relevant: false, text: 'POST /labels: 200 in 220 ms\nErrors in the last hour: 0', says: 'The printing service works well for the labels that reach it.' },
        { id: 'runtime', title: 'Runtime Manager: the 3 replicas', relevant: false, text: 'Status: running, 3 of 3\nCPU 22%, heap 40%\nRestarts: 0', says: 'The replicas are healthy. They only collide on rows.' },
        { id: 'table', title: 'Database: the table LABEL_JOB', relevant: false, text: 'Rows with status NEW: 3,200\nIndex on STATUS: present\nTablespace 49% used', says: 'The table has plenty of work and a good index. The queue is only long because polls fail.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/label-queue-worker.xml. Change this: the Database Select that claims the labels in label-pollFlow.',
          'Use SKIP LOCKED for the lock. Choose the rows with ORDER BY and FETCH FIRST, because ROWNUM is counted before the locked rows are skipped.',
          '1. Replace AND ROWNUM <= 50 with ORDER BY JOB_ID 2. After the line WHERE STATUS = \'NEW\' ORDER BY JOB_ID add FETCH FIRST 50 ROWS ONLY 3. In <db:sql>, replace NOWAIT with SKIP LOCKED',
        ],
        template: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT JOB_ID, ORDER_ID, LABEL_TYPE FROM LABEL_JOB
           WHERE STATUS = 'NEW' [[rn|AND ROWNUM <= 50]]
           [[ff|]]
           FOR UPDATE [[lock|NOWAIT]]]]></db:sql>
</db:select>`,
        pass: {
          rn: 'ORDER BY JOB_ID',
          ff: 'FETCH FIRST 50 ROWS ONLY',
          lock: 'SKIP LOCKED',
        },
        fields: {
          rn: { accept: (v) => /^ORDER\s+BY\s+JOB_ID(\s+ASC)?$/i.test(v), note: 'ROWNUM is counted before the locked rows are skipped. Replace it with an ORDER BY on JOB_ID and limit the rows with FETCH FIRST.' },
          ff: { accept: (v) => { const m = /^FETCH\s+FIRST\s+(\d+)\s+ROWS?\s+ONLY$/i.exec(v); return !!m && Number(m[1]) >= 1 && Number(m[1]) <= 200 }, note: 'Nothing limits the claim to a small group of rows now. Add FETCH FIRST with the number of rows.' },
          lock: { accept: (v) => /^SKIP\s+LOCKED$/i.test(v), note: 'NOWAIT still refuses the poll when another replica holds a row. Skip the locked rows in place.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'label-pollFlow: replica-2 DB:QUERY_EXECUTION ORA-00054: resource busy and acquire with NOWAIT specified or timeout expired'],
          ['WARN', 'label-pollFlow: replica-1 poll failed, 0 labels printed'],
        ],
      },
    },
    quick: {
      options: [
        {
          label: 'Scale label-queue-worker to 1 replica until the queue is empty',
          ok: true,
          note: 'With one replica nobody else holds the rows, the polls succeed and the 3,200 labels are printed in about 20 minutes. With 1 replica the worker is the limit at the next peak, and with 3 replicas the errors return.',
          log: [['INFO', 'Scaling label-queue-worker to 1 replica'], ['INFO', 'label-pollFlow: printed 50 labels']],
        },
        {
          label: 'Restart label-queue-worker',
          ok: false,
          note: 'All 3 replicas start polling at the same time again and collide on the same rows. The restart changes nothing about how rows are claimed.',
          log: [['INFO', 'Application restarted'], ['ERROR', 'label-pollFlow: DB:QUERY_EXECUTION ORA-00054: resource busy and acquire with NOWAIT specified or timeout expired']],
        },
        {
          label: 'Ask the DBA to kill the sessions that hold the locks',
          ok: false,
          note: 'The sessions are other replicas that are printing at that moment. Killing them rolls back their claim, so the same rows are claimed again and labels may print twice.',
          log: [['WARN', 'DBA: sessions 402 and 417 killed'], ['ERROR', 'label-pollFlow: DB:QUERY_EXECUTION ORA-00054']],
        },
      ],
      relapse: 8,
      back: [
        ['INFO', 'Autoscaling: label-queue-worker to 3 replicas at the afternoon peak'],
        ['ERROR', 'label-pollFlow: replica-2 DB:QUERY_EXECUTION ORA-00054: resource busy and acquire with NOWAIT specified or timeout expired'],
      ],
    },
    permanent: {
      file: 'src/main/mule/label-queue-worker.xml',
      where: 'Anypoint Studio: the Database Select that claims the labels in label-pollFlow',
      lang: 'xml',
      before: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT JOB_ID, ORDER_ID, LABEL_TYPE FROM LABEL_JOB
           WHERE STATUS = 'NEW' AND ROWNUM <= 50
           FOR UPDATE NOWAIT]]></db:sql>
</db:select>`,
      options: [
        {
          label: 'Use FOR UPDATE SKIP LOCKED and take the first 50 rows with FETCH FIRST',
          ok: true,
          note: 'SKIP LOCKED leaves the rows another replica holds and returns the next free ones, so each replica gets its own set and none of them fails. FETCH FIRST is applied after the rows are locked and skipped, so the replica still gets up to 50 labels. ROWNUM is applied before the lock and would count rows that are skipped.',
          after: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT JOB_ID, ORDER_ID, LABEL_TYPE FROM LABEL_JOB
           WHERE STATUS = 'NEW'
           ORDER BY JOB_ID
           FETCH FIRST 50 ROWS ONLY
           FOR UPDATE SKIP LOCKED]]></db:sql>
</db:select>`,
        },
        {
          label: 'Use FOR UPDATE WAIT 30 so a replica waits for the locks',
          ok: false,
          note: 'The replicas queue behind each other, so the 3 replicas work one at a time, a poll holds its connection for up to 30 seconds and the queue does not drain faster than with 1 replica.',
          after: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT JOB_ID, ORDER_ID, LABEL_TYPE FROM LABEL_JOB
           WHERE STATUS = 'NEW' AND ROWNUM <= 50
           FOR UPDATE WAIT 30]]></db:sql>
</db:select>`,
        },
        {
          label: 'Catch ORA-00054 with On Error Continue and end the poll quietly',
          ok: false,
          note: 'The failed polls stop appearing as errors, but they still print nothing. The queue grows in the same way, and the error that told you about the problem is gone.',
          after: `<try transactionalAction="ALWAYS_BEGIN">
  <db:select config-ref="Oracle_DB">
    <db:sql><![CDATA[SELECT JOB_ID, ORDER_ID, LABEL_TYPE FROM LABEL_JOB
             WHERE STATUS = 'NEW' AND ROWNUM <= 50
             FOR UPDATE NOWAIT]]></db:sql>
  </db:select>
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION">
      <set-payload value="#[[]]"/>
    </on-error-continue>
  </error-handler>
</try>`,
        },
        {
          label: 'Change the scheduler to a fixed rate of 60 seconds',
          ok: false,
          note: 'The polls collide less often, but each replica can still hit rows another one holds, and the labels now wait up to a minute for the next poll.',
          after: `<scheduler>
  <scheduling-strategy>
    <fixed-frequency frequency="60" timeUnit="SECONDS"/>
  </scheduling-strategy>
</scheduler>
<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT JOB_ID, ORDER_ID, LABEL_TYPE FROM LABEL_JOB
           WHERE STATUS = 'NEW' AND ROWNUM <= 50
           FOR UPDATE NOWAIT]]></db:sql>
</db:select>`,
        },
      ],
    },
    retest: [
      ['INFO', 'label-pollFlow: 3 replicas poll at 10:00:00, the same 50 NEW labels are free'],
      ['DEBUG', 'label-pollFlow: replica-1 skipped 50 locked rows and claimed JOB_ID 90051 to 90100'],
      ['INFO', 'label-pollFlow: 3 replicas, 150 labels per 10 seconds, 0 ORA-00054, queue empty'],
    ],
    cause: 'The claim query asks for the lock with NOWAIT. When the second replica polls while the first holds its 50 rows, Oracle does not wait and does not skip them. It raises ORA-00054 for the whole statement, the Try rolls back, and that poll prints nothing. With 3 replicas on the same 10 second schedule, most polls collide.',
    runbook: {
      quick: 'Run one replica until the queue is empty, and check that no label was printed twice.',
      permanent: 'Claim rows with FOR UPDATE SKIP LOCKED and FETCH FIRST n ROWS ONLY, so every replica takes rows nobody else holds. Keep the claim and the status update in one transaction.',
      where: ['src/main/mule/label-queue-worker.xml: the db:select that claims the rows', 'v$session and v$lock for the sessions that hold LABEL_JOB rows'],
      prevent: ['Test every polling flow with 3 replicas, not with one', 'Alert on the age of the oldest NEW row, not only on errors'],
    },
  },

  {
    id: 'oracle-literal-sql-hard-parse',
    second: {
      title: 'Each request still prepares the statement again',
      symptom: 'The shared pool is healthy and the ORA-04031 errors are gone, but at the sale peak the price lookup climbs from 8 ms to 140 ms.',
      error: 'No error: p95 is 140 ms at 400 requests per second, 41% of the database time is parsing',
      log: [
        ['WARN', 'get-priceFlow: GET /prices/SKU-{n} took 138 ms at 400 requests per second'],
        ['DEBUG', 'get-priceFlow: sql_id 7q2d9k4s1xv0m 1 hard parse, 3,900 soft parses per second'],
        ['INFO', 'Pool: 4 of 10 connections busy, 0 waiting, shared pool 31% in use, 0 ORA-04031'],
      ],
      causes: [
        { label: 'Hard parses are back because a literal is still in the text of the statement.', ok: false },
        { label: 'The shared pool is too small and statements are aged out.', ok: false },
        { label: 'The connection pool is too small and requests wait for a connection.', ok: false },
        { label: 'The driver prepares the statement again on every call, so each request does a soft parse that waits on the library cache mutex.', ok: true },
      ],
      fixWhere: 'src/main/mule/price-db-config.xml: the connection properties of the Oracle_DB connection',
      fix: [
        { label: 'Raise maxPoolSize from 10 to 40', ok: false, note: 'Only 4 of 10 connections are busy, so the pool is not the limit. More sessions parse more and wait on the same mutex.' },
        { label: 'Ask the DBA to set cursor_sharing to FORCE', ok: false, note: 'There are no literals left in the SQL, so the setting changes nothing here, and it changes the plans of other apps.' },
        { label: 'Set the connection property oracle.jdbc.implicitStatementCacheSize to 100', ok: true, note: 'Each pooled connection keeps its prepared statements, so a repeat of the same text skips the parse. The soft parses fall to almost none and the mutex wait is gone.', log: [['INFO', 'Oracle_DB: implicitStatementCacheSize 100 on 10 connections']] },
        { label: 'Put a Cache scope with a 10 minute TTL around the lookup', ok: false, note: 'It answers only repeated SKUs, and a price can be 10 minutes old. The others still prepare the statement on each call.' },
      ],
      deployed: [['INFO', 'get-priceFlow: p95 9 ms at 400 requests per second, soft parses 12 per second']],
      lesson: 'Bind variables removed the hard parse, and only then was the cost of the soft parse visible. Look at parses per second in AWR after a fix and not only at the shared pool.',
    },
    title: 'Every lookup builds its SQL with the value inside, so Oracle parses each one',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: ORA-04031: unable to allocate 4096 bytes of shared memory ("shared pool","unknown object","sga heap(1,0)","SQLA")',
    symptom: 'The price lookup gets slower through the day and the database CPU rises. Twice a week it fails with ORA-04031 until the database is restarted.',
    story:
      'price-lookup-api answers Brightmart store requests for the current price of an item, one of 400,000 SKUs. The lookups get slower through the day, the database CPU reaches 88% and some requests fail with ORA-04031.',
    app: 'price-lookup-api',
    flow: {
      name: 'get-priceFlow',
      steps: [
        ['src', 'HTTP Listener', 'GET /prices/{sku}'],
        ['build', 'Transform Message', 'SQL text with the SKU inside'],
        ['query', 'Database Select', 'dynamic SQL from vars.sql'],
        ['out', 'Transform Message', 'JSON response'],
      ],
      handler: ['On Error Propagate', 'ANY: HTTP 500'],
      after: [
        ['src', 'HTTP Listener', 'GET /prices/{sku}'],
        ['build', 'Transform Message', 'SKU only as a parameter'],
        ['query', 'Database Select', 'fixed SQL with :sku, one cursor reused'],
        ['out', 'Transform Message', 'JSON response'],
      ],
    },
    failAt: 'query',
    metrics: [
      { id: 'cpu', label: 'Database CPU (%)', start: 88, broken: 0.5, patched: -25, fixed: -60, max: 100 },
      { id: 'slow', label: 'Requests over 1 second in the last minute', start: 220, broken: 6, patched: -80, fixed: -200 },
    ],
    logs: {
      start: [
        ['WARN', 'get-priceFlow: GET /prices/SKU-48812 took 1,420 ms, parse 1,310 ms'],
        ['ERROR', 'get-priceFlow: DB:QUERY_EXECUTION ORA-04031: unable to allocate 4096 bytes of shared memory'],
      ],
      broken: [
        ['WARN', 'get-priceFlow: GET /prices/SKU-{n} took 1,380 ms'],
        ['ERROR', 'get-priceFlow: DB:QUERY_EXECUTION ORA-04031: unable to allocate 4096 bytes of shared memory, request {id}'],
      ],
      patched: [['INFO', 'get-priceFlow: GET /prices/SKU-{n} 200 in 90 ms, shared pool flushed']],
      fixed: [['INFO', 'get-priceFlow: GET /prices/SKU-{n} 200 in 8 ms']],
    },
    evidence: [
      {
        title: 'SELECT COUNT(*), COUNT(DISTINCT force_matching_signature) FROM v$sql WHERE parsing_schema_name = \'PRICE_SVC\'',
        text: `  COUNT(*)  COUNT(DISTINCT FORCE_MATCHING_SIGNATURE)
---------  ---------------------------------------
   310482                                         1
(310,482 statements, all the same text except the SKU)`,
      },
      {
        title: 'AWR, 15:00 to 16:00, load profile and top events',
        text: `Hard parses (SQL):   2,140 per second
Parses (SQL):        2,160 per second
Event                         Waits  % DB time
parse time elapsed                     41.7
library cache: mutex X       58,213     12.4
DB CPU                                  34.2`,
      },
      {
        title: 'The query in price-lookup-api.xml',
        text: `<ee:transform> <ee:variables> <ee:set-variable variableName="sql"><![CDATA[%dw 2.0
output text/plain
---
"SELECT SKU, PRICE, VALID_FROM FROM PRICE_CURRENT WHERE SKU = '" ++ attributes.uriParams.sku ++ "'"]]></ee:set-variable> </ee:variables> </ee:transform>
<db:select config-ref="Oracle_DB">
  <db:sql>#[vars.sql]</db:sql>
</db:select>`,
      },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The price lookup gets slower during the day and the database CPU rises. Twice a week it fails with ORA-04031 until the database restarts.',
        why: 'The flow writes the SKU into the text of the SQL, so every SKU is a different statement. The database prepares each one from scratch and keeps 310,000 of them in memory until the memory is full.',
        goal: 'Find why the statements are all different, then write the SQL once with a placeholder and send the SKU as a parameter.',
      },
      terms: [
        ['Hard parse', 'The database reads and plans a new SQL statement from scratch. It costs CPU and memory.'],
        ['Shared pool', 'The database memory that keeps the statements it has already prepared.'],
        ['Bind variable', 'A placeholder such as :sku in the SQL. The value goes in separately, so the text stays the same.'],
        ['ORA-04031', 'The database has no more shared memory to give.'],
        ['SQL injection', 'An attack that puts SQL into a value. A bind variable keeps the value out of the SQL text.'],
      ],
      tools: [
        { id: 'vsql', title: 'Database: statements of the app schema', relevant: true, text: 'Statements in the shared pool: 310,482\nDistinct statement shapes: 1\nAll the same text except the SKU', says: 'There are 310,000 statements but only one shape. They differ only by the SKU written into the text.' },
        { id: 'awr', title: 'AWR report: parses', relevant: true, text: 'Hard parses: 2,140 per second\nParse time: 41.7% of the database time\nLibrary cache mutex: 12.4%', says: 'The database spends most of its time parsing, not reading prices.' },
        { id: 'xml', title: 'The query in price-lookup-api.xml', relevant: true, text: 'set-variable sql: text built in DataWeave\n  ... WHERE SKU = quote ++ attributes.uriParams.sku ++ quote\ndb:sql: #[vars.sql]', says: 'The SKU is joined into the SQL text. Each new SKU makes a new statement.' },
        { id: 'pool', title: 'The connection pool Oracle_DB', relevant: false, text: 'Pool: 3 of 10 connections busy\nWaiting requests: 0', says: 'The pool has free connections. Requests do not wait for one.' },
        { id: 'prices', title: 'Database: the table PRICE_CURRENT', relevant: false, text: 'Rows: 400,000\nUnique index on SKU, statistics current', says: 'The table and its index are fine. A lookup by SKU is fast once the statement is ready.' },
        { id: 'net', title: 'Network from the worker to the database', relevant: false, text: 'Round trip 0.6 ms\nPacket loss 0%', says: 'The network is fast. The time goes into parsing.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/price-lookup-api.xml. Change this: the Transform Message and the Database Select of get-priceFlow.',
          'Write the SQL once with :sku, in a CDATA block, and send the SKU in db:input-parameters. The variable that builds the SQL text is no longer needed.',
          '1. Replace <ee:transform> <ee:variables> <ee:set-variable variableName="sql"><![CDATA[%dw 2.0 output text/plain --- "SELECT with <db:select config-ref="Oracle_DB"> <db:sql><![CDATA[SELECT 2. In <db:sql>, replace \'" ++ attributes.uriParams.sku ++ "\'" with :sku 3. Replace </ee:set-variable> </ee:variables> </ee:transform> <db:select config-ref="Oracle_DB"> <db:sql>#[vars.sql with </db:sql> <db:input-parameters>#[{ sku: attributes.uriParams.sku } 4. Replace </db:sql> with </db:input-parameters>',
        ],
        template: `[[h|<ee:transform> <ee:variables> <ee:set-variable variableName="sql"><![CDATA[%dw 2.0 output text/plain --- "SELECT]] SKU, PRICE, VALID_FROM FROM PRICE_CURRENT WHERE SKU = [[tail|'" ++ attributes.uriParams.sku ++ "'"]]]]>[[mid|</ee:set-variable> </ee:variables> </ee:transform> <db:select config-ref="Oracle_DB"> <db:sql>#[vars.sql]]][[end|</db:sql>]]
</db:select>`,
        pass: {
          h: '<db:select config-ref="Oracle_DB"> <db:sql><![CDATA[SELECT',
          tail: ':sku',
          mid: '</db:sql> <db:input-parameters>#[{ sku: attributes.uriParams.sku }',
          end: '</db:input-parameters>',
        },
        fields: {
          h: { accept: (v) => /^<db:select\s+config-ref\s*=\s*["']Oracle_DB["']\s*>\s*<db:sql>\s*<!\[CDATA\[\s*SELECT$/i.test(v), note: 'The SQL text is still built in a DataWeave variable. Start the select with its own db:sql and a CDATA block.' },
          tail: { accept: (v) => /^:sku$/.test(v), note: 'The SKU is still joined into the text. Write the placeholder :sku in its place.' },
          mid: { accept: (v) => /^<\/db:sql>\s*<db:input-parameters>\s*#\[\s*\{\s*sku\s*:\s*attributes\.uriParams\.sku\s*\}$/.test(v), note: 'The SKU is not sent as a parameter. Close the db:sql and send sku in db:input-parameters.' },
          end: { accept: (v) => /^<\/db:input-parameters>$/.test(v), note: 'The db:input-parameters block must be closed here.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'get-priceFlow: GET /prices/SKU-48812 took 1,401 ms, the statement is still new for each SKU'],
          ['ERROR', 'get-priceFlow: DB:QUERY_EXECUTION ORA-04031: unable to allocate 4096 bytes of shared memory'],
        ],
      },
    },
    quick: {
      options: [
        {
          label: 'Ask the DBA to flush the shared pool',
          ok: true,
          note: 'The 310,000 statements are removed, memory is free again and the CPU drops for some hours. The flow writes a new statement per SKU, so the pool fills up again, and the CPU and ORA-04031 come back the next day.',
          log: [['INFO', 'DBA: ALTER SYSTEM FLUSH SHARED_POOL done'], ['INFO', 'get-priceFlow: GET /prices/SKU-48812 200 in 90 ms']],
        },
        {
          label: 'Restart price-lookup-api',
          ok: false,
          note: 'The statements are in the memory of the database, not in the app. The restart frees nothing there, and the requests that follow are parsed again.',
          log: [['INFO', 'Application restarted'], ['WARN', 'get-priceFlow: GET /prices/SKU-48812 took 1,401 ms']],
        },
        {
          label: 'Scale price-lookup-api to 4 replicas',
          ok: false,
          note: 'More replicas send more new statements to the same database. The parsing is the limit, so the CPU and the response times get worse.',
          log: [['INFO', 'Scaling price-lookup-api to 4 replicas'], ['WARN', 'get-priceFlow: GET /prices/SKU-48812 took 2,950 ms']],
        },
      ],
      relapse: 10,
      back: [
        ['WARN', 'Shared pool at 94% again, 280,000 statements'],
        ['ERROR', 'get-priceFlow: DB:QUERY_EXECUTION ORA-04031: unable to allocate 4096 bytes of shared memory'],
      ],
    },
    permanent: {
      file: 'src/main/mule/price-lookup-api.xml',
      where: 'Anypoint Studio: the Transform Message and the Database Select of get-priceFlow',
      lang: 'xml',
      before: `<ee:transform> <ee:variables> <ee:set-variable variableName="sql"><![CDATA[%dw 2.0
output text/plain
---
"SELECT SKU, PRICE, VALID_FROM FROM PRICE_CURRENT WHERE SKU = '" ++ attributes.uriParams.sku ++ "'"]]></ee:set-variable> </ee:variables> </ee:transform>
<db:select config-ref="Oracle_DB">
  <db:sql>#[vars.sql]</db:sql>
</db:select>`,
      options: [
        {
          label: 'Write the SQL once with :sku and pass the SKU as an input parameter',
          ok: true,
          note: 'The statement text is the same for every SKU, so Oracle parses it once and reuses the plan and the cursor for all 400,000 values. The pool holds one statement in place of 310,000, the CPU for parsing is gone, and a value with a quote in it can no longer change the SQL.',
          after: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT SKU, PRICE, VALID_FROM
  FROM PRICE_CURRENT
 WHERE SKU = :sku]]></db:sql>
  <db:input-parameters>#[{ sku: attributes.uriParams.sku }]</db:input-parameters>
</db:select>`,
        },
        {
          label: 'Escape single quotes in the SKU before it goes into the text',
          ok: false,
          note: 'It blocks an injection through a quote, but the text of the statement still changes with every SKU. Oracle still parses each request and the shared pool still fills up.',
          after: `<ee:transform> <ee:variables> <ee:set-variable variableName="sql"><![CDATA[%dw 2.0
output text/plain
---
"SELECT SKU, PRICE, VALID_FROM FROM PRICE_CURRENT WHERE SKU = '" ++ (attributes.uriParams.sku replace "'" with "''") ++ "'"]]></ee:set-variable> </ee:variables> </ee:transform>
<db:select config-ref="Oracle_DB">
  <db:sql>#[vars.sql]</db:sql>
</db:select>`,
        },
        {
          label: 'Ask the DBA to set cursor_sharing to FORCE',
          ok: false,
          note: 'Oracle then replaces the literals by binds on the server and the parse count drops. The flow still builds its SQL from text, the SQL injection risk stays, and the setting changes the plans of every other app on the database.',
          after: `<!-- DBA: ALTER SYSTEM SET cursor_sharing = FORCE SCOPE = BOTH -->
<ee:transform> <ee:variables> <ee:set-variable variableName="sql"><![CDATA[%dw 2.0
output text/plain
---
"SELECT SKU, PRICE, VALID_FROM FROM PRICE_CURRENT WHERE SKU = '" ++ attributes.uriParams.sku ++ "'"]]></ee:set-variable> </ee:variables> </ee:transform>
<db:select config-ref="Oracle_DB">
  <db:sql>#[vars.sql]</db:sql>
</db:select>`,
        },
        {
          label: 'Put a Cache scope with a 10 minute TTL around the lookup',
          ok: false,
          note: 'Only repeated SKUs are answered from the cache. Each new SKU still makes a new statement, and the prices a customer sees can be 10 minutes old.',
          after: `<ee:cache cachingStrategy-ref="Price_Cache">
  <ee:transform> <ee:variables> <ee:set-variable variableName="sql"><![CDATA[%dw 2.0
output text/plain
---
"SELECT SKU, PRICE, VALID_FROM FROM PRICE_CURRENT WHERE SKU = '" ++ attributes.uriParams.sku ++ "'"]]></ee:set-variable> </ee:variables> </ee:transform>
  <db:select config-ref="Oracle_DB">
    <db:sql>#[vars.sql]</db:sql>
  </db:select>
</ee:cache>`,
        },
      ],
    },
    retest: [
      ['INFO', 'get-priceFlow: 4,000 requests with 3,900 different SKUs'],
      ['DEBUG', 'get-priceFlow: sql_id 7q2d9k4s1xv0m executed 4,000 times, 1 hard parse'],
      ['INFO', 'get-priceFlow: p95 8 ms, database CPU 21%, shared pool 31% in use, 0 ORA-04031'],
    ],
    cause: 'DataWeave puts the SKU into the text of the SQL, so every SKU is a new statement for Oracle. Each one needs a hard parse, which takes CPU and the library cache mutex, and its cursor stays in the shared pool. With 400,000 SKUs the pool fills up, parsing slows every request, and when no memory is left Oracle raises ORA-04031.',
    runbook: {
      quick: 'Ask the DBA to flush the shared pool and watch the CPU, knowing that the pool fills again.',
      permanent: 'Use bind parameters (:sku with db:input-parameters) for every value, and keep the SQL text fixed. Never build SQL text from request values.',
      where: ['src/main/mule/price-lookup-api.xml: the variable that builds the SQL and the db:sql of the select', 'v$sql grouped by force_matching_signature, to find statements that differ only in a literal'],
      prevent: ['A review rule: no value in the text of db:sql, only in db:input-parameters', 'Alert on hard parses per second and shared pool use in the database monitoring'],
    },
  },

  {
    id: 'oracle-small-fetch-size-export',
    second: {
      title: 'The query stays open longer than the undo retention',
      symptom: 'The reads are fast, but the export now fails around row 4.6 million with an Oracle error, and the file is never sent.',
      error: 'DB:QUERY_EXECUTION: ORA-01555: snapshot too old: rollback segment number 12 with name "_SYSSMU12$" too small',
      log: [
        ['WARN', 'history-exportFlow: SFTP write 0.4 MB/s, 2,400,000 rows written in 21 min'],
        ['ERROR', 'history-exportFlow: DB:QUERY_EXECUTION ORA-01555: snapshot too old, 4,600,000 rows read'],
        ['DEBUG', 'v$undostat: undo retention 900 s, the export query has been open for 2,840 s'],
      ],
      causes: [
        { label: 'fetchSize of 5000 is too large and Oracle cannot hold that many rows in the snapshot.', ok: false },
        { label: 'The SFTP write is slow, so the stream pulls rows slowly and one query stays open for 47 minutes, longer than the 15 minute undo retention.', ok: true },
        { label: 'The worker heap is too small for 5,000 rows per fetch.', ok: false },
        { label: 'The network link to the database dropped and the cursor was closed.', ok: false },
      ],
      fixWhere: 'src/main/mule/history-export-page.xml: the Database Select and the loop around it in history-exportFlow',
      fix: [
        { label: 'Wrap the select in Until Successful with 3 retries', ok: false, note: 'Each retry starts at row 1 and writes the same rows again, so the file has repeated lines, and the query still takes longer than the undo retention.' },
        { label: 'Lower fetchSize back to 100', ok: false, note: 'It makes the read slower again, and the query stays open even longer, so ORA-01555 comes sooner.' },
        { label: 'Read in pages of 500,000 rows with a WHERE on the last ORDER_ID and ORDER BY ORDER_ID, and append each page to the file', ok: true, note: 'Each query lives for about 4 minutes, well under the undo retention, and the next page starts where the last one ended. The file is still one stream to the SFTP server.', log: [['INFO', 'history-exportFlow: page 1 of 18 read, last ORDER_ID 41200119']] },
        { label: 'Ask the DBA to raise UNDO_RETENTION to 3 hours', ok: false, note: 'It needs a large undo tablespace for the whole database, and the export would still hold a snapshot for hours. The slow write stays.' },
      ],
      deployed: [['INFO', 'history-exportFlow: 18 pages of 500,000 rows, each query open 4 min, 0 ORA-01555']],
      lesson: 'The fast read made the export long enough to expose the slow SFTP write behind it. A query that stays open for the whole run needs a snapshot for that long, so read in short pages.',
    },
    title: 'A 9 million row export takes 5 hours because each round trip returns 10 rows',
    severity: 'P2',
    error: 'No error: the export finishes at 07:40 in place of 04:00, after the 06:00 cut-off',
    symptom: 'The nightly order history export used to finish in 40 minutes. Since it moved to the cloud, it takes more than 5 hours, the CPU of the worker and the database are low, and the file arrives after the cut-off.',
    story:
      'order-history-export copies 9 million rows of ORDER_LINE_HISTORY from Oracle into a file for the Brightmart finance team, every night from 02:00. The app moved to the cloud last month. Since then the file arrives hours late.',
    app: 'order-history-export',
    flow: {
      name: 'history-exportFlow',
      steps: [
        ['src', 'Scheduler', 'daily at 02:00'],
        ['read', 'Database Select', 'ORDER_LINE_HISTORY, 9 million rows, no fetchSize'],
        ['map', 'Transform Message', 'rows to CSV, streamed'],
        ['file', 'SFTP Write', 'order-history.csv'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'daily at 02:00'],
        ['read', 'Database Select', 'fetchSize 5000, streamed'],
        ['map', 'Transform Message', 'rows to CSV, streamed'],
        ['file', 'SFTP Write', 'order-history.csv'],
      ],
    },
    failAt: 'read',
    metrics: [
      { id: 'late', label: 'Minutes after the 06:00 cut-off', start: 95, broken: 1, patched: -10, fixed: -30 },
      { id: 'rows', label: 'Rows read (thousands)', start: 1900, broken: 12, patched: 300, fixed: 1400, max: 9000 },
    ],
    logs: {
      start: [
        ['WARN', 'history-exportFlow: 2,400,000 rows read in 83 minutes, 9,000,000 expected'],
        ['WARN', 'history-exportFlow: 06:00 cut-off passed, export still running'],
      ],
      broken: [
        ['INFO', 'history-exportFlow: {n},000 rows read, 480 rows per second'],
        ['WARN', 'Finance: order-history.csv not yet received'],
      ],
      patched: [['INFO', 'history-exportFlow: {n},000 rows read, 480 rows per second, started at 22:00']],
      fixed: [['INFO', 'history-exportFlow: {n},000 rows read, 21,000 rows per second']],
    },
    evidence: [
      {
        title: 'Session statistics of the export, after 60 minutes',
        text: `STATISTIC                             VALUE
SQL*Net roundtrips to/from client   321,640
rows processed                    3,216,400
bytes sent via SQL*Net to client  1.1 GB
CPU used by this session              41 s
(10 rows per round trip, about 11 ms of 22 ms spent on the link each way)`,
      },
      {
        title: 'Latency between the worker and the database',
        text: `data center (before)   0.4 ms round trip
cloud private link     22 ms round trip
900,000 round trips x 22 ms = 5 hours 30 minutes`,
      },
      {
        title: 'The select in order-history-export.xml',
        text: `<db:select config-ref="Oracle_DB">
  <db:sql>SELECT ORDER_ID, LINE_NO, SKU, QTY, AMOUNT, CREATED_AT
            FROM ORDER_LINE_HISTORY
           WHERE CREATED_AT >= :from</db:sql>
  <db:input-parameters>#[{ from: vars.from }]</db:input-parameters>
</db:select>`,
      },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The nightly order history export takes more than 5 hours and misses the 06:00 cut-off, while the CPU of the worker and the database stay low.',
        why: 'The driver reads only 10 rows in each round trip unless it is told more. In the cloud each round trip takes 22 ms, and 9 million rows need 900,000 trips, so the app mostly waits on the network.',
        goal: 'Find where the time goes, then set a fetchSize on the select so each trip brings thousands of rows.',
      },
      terms: [
        ['Round trip', 'One call from the app to the database and the answer back. On the private link each one takes 22 ms.'],
        ['fetchSize', 'How many rows the driver brings from the database in one round trip.'],
        ['Streamed result', 'Rows that are read and passed on one by one, so the app never holds the whole table in memory.'],
        ['Cut-off', 'The time by which the finance team needs the file. Here it is 06:00.'],
      ],
      tools: [
        { id: 'stats', title: 'Database: statistics of the export session after 60 minutes', relevant: true, text: 'network round trips: 321,640\nrows processed: 3,216,400\nCPU used by the session: 41 s', says: 'About 10 rows come in each trip, and the session used almost no CPU. It spends its time waiting.' },
        { id: 'latency', title: 'Latency between the worker and the database', relevant: true, text: 'Data center before the move: 0.4 ms\nCloud private link now: 22 ms\n900,000 trips of 22 ms is more than 5 hours', says: 'The move to the cloud made each trip about 50 times slower. With 900,000 trips the waiting adds up to hours.' },
        { id: 'xml', title: 'The select in order-history-export.xml', relevant: true, text: 'db:select ORDER_LINE_HISTORY\n  WHERE CREATED_AT >= :from\nno fetchSize', says: 'The select does not say how many rows to read at a time, so the driver uses its small default.' },
        { id: 'sftp', title: 'The SFTP server that receives the file', relevant: false, text: 'Login ok\nFree space 210 GB\nNo upload errors', says: 'The server is fine. The file is late because the read takes so long.' },
        { id: 'dbload', title: 'Database CPU and sessions', relevant: false, text: 'CPU 6%\nThe export session is idle most of the time', says: 'The database is idle. It waits for the app to ask for the next rows.' },
        { id: 'runtime', title: 'Runtime Manager: the worker', relevant: false, text: 'Worker 0.2 vCore\nCPU 4%, heap 22%', says: 'The worker is idle too. A bigger worker would wait as long for each answer.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/order-history-export.xml. Change this: the Database Select of history-exportFlow.',
          'Add fetchSize to the select, and leave a comment that says where its value is set.',
          '1. After the line <db:select config-ref="Oracle_DB" add fetchSize="${db.fetchSize}"',
        ],
        template: `<db:select config-ref="Oracle_DB"[[fs|]]>
  <db:sql>SELECT ORDER_ID, LINE_NO, SKU, QTY, AMOUNT, CREATED_AT
            FROM ORDER_LINE_HISTORY
           WHERE CREATED_AT >= :from</db:sql>
  <db:input-parameters>#[{ from: vars.from }]</db:input-parameters>
</db:select>
[[cm|]]`,
        pass: {
          fs: ' fetchSize="${db.fetchSize}"',
          cm: '<!-- config.yaml: db.fetchSize: 5000 -->',
        },
        fields: {
          fs: { accept: (v) => { const m = /^fetchSize\s*=\s*["']?(\$\{db\.fetchSize\}|\d+)["']?$/i.exec(v); return !!m && (m[1].startsWith('$') || (Number(m[1]) >= 500 && Number(m[1]) <= 20000)) }, note: 'The select has no fetchSize, so the driver still reads about 10 rows per trip. Set a fetchSize in the thousands.' },
          cm: { accept: (v) => /^<!--.+-->$/.test(v), note: 'Leave a short comment that says where the value of fetchSize is set.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'history-exportFlow: 2,400,000 rows read in 83 minutes, 480 rows per second'],
          ['WARN', 'history-exportFlow: 06:00 cut-off passed, export still running'],
        ],
      },
    },
    quick: {
      options: [
        {
          label: 'Move the scheduler to 22:00 so the export is ready before the 06:00 cut-off',
          ok: true,
          note: 'The run takes the same 5 hours, but it starts at 22:00 and ends at 03:30, so the file is there at 06:00. The table grows 8% a month, and in a few months the export is late again. The data of the evening orders also misses the file.',
          log: [['INFO', 'Scheduler: history-exportFlow daily at 22:00'], ['INFO', 'history-exportFlow: finished at 03:31']],
        },
        {
          label: 'Restart order-history-export',
          ok: false,
          note: 'The export starts again from row 1 and needs the same 5 hours. The restart does not change the number of round trips.',
          log: [['INFO', 'Application restarted'], ['INFO', 'history-exportFlow: 0 rows read']],
        },
        {
          label: 'Scale the worker from 0.2 to 1 vCore',
          ok: false,
          note: 'The worker waits for the network, not for its CPU. A bigger worker reads the same 10 rows per round trip, at the same speed.',
          log: [['INFO', 'Worker size 1 vCore'], ['INFO', 'history-exportFlow: 480 rows per second']],
        },
      ],
      relapse: 12,
      back: [
        ['INFO', 'ORDER_LINE_HISTORY: 9,700,000 rows after the month end load'],
        ['WARN', 'history-exportFlow: export finished at 06:50, after the cut-off'],
      ],
    },
    permanent: {
      file: 'src/main/mule/order-history-export.xml',
      where: 'Anypoint Studio: the Database Select of history-exportFlow',
      lang: 'xml',
      before: `<db:select config-ref="Oracle_DB">
  <db:sql>SELECT ORDER_ID, LINE_NO, SKU, QTY, AMOUNT, CREATED_AT
            FROM ORDER_LINE_HISTORY
           WHERE CREATED_AT >= :from</db:sql>
  <db:input-parameters>#[{ from: vars.from }]</db:input-parameters>
</db:select>`,
      options: [
        {
          label: 'Set fetchSize to 5000 on the select and keep the result streamed',
          ok: true,
          note: 'fetchSize is the number of rows the driver reads in each round trip. 5,000 rows of about 120 bytes are 600 KB, so the 900,000 trips become 1,800 and the link time falls from 5 hours to 40 seconds. The result is still streamed row by row, so the memory use stays small.',
          after: `<db:select config-ref="Oracle_DB" fetchSize="\${db.fetchSize}">
  <db:sql>SELECT ORDER_ID, LINE_NO, SKU, QTY, AMOUNT, CREATED_AT
            FROM ORDER_LINE_HISTORY
           WHERE CREATED_AT >= :from</db:sql>
  <db:input-parameters>#[{ from: vars.from }]</db:input-parameters>
</db:select>
<!-- config.yaml: db.fetchSize: 5000 -->`,
        },
        {
          label: 'Raise inMemoryObjects of the streaming strategy to 100000',
          ok: false,
          note: 'That sets how many rows Mule keeps in memory, not how many the driver reads per round trip. The reads stay at 10 rows each, and the heap is now at risk.',
          after: `<db:select config-ref="Oracle_DB">
  <repeatable-in-memory-iterable initialBufferSize="50000" bufferSizeIncrement="50000" maxBufferSize="100000"/>
  <db:sql>SELECT ORDER_ID, LINE_NO, SKU, QTY, AMOUNT, CREATED_AT
            FROM ORDER_LINE_HISTORY
           WHERE CREATED_AT >= :from</db:sql>
  <db:input-parameters>#[{ from: vars.from }]</db:input-parameters>
</db:select>`,
        },
        {
          label: 'Set maxRows to 1000000 and run the export 9 times',
          ok: false,
          note: 'Each run reads a million rows in 10 row trips, so the total time is the same. Without an order and an offset the runs also return the same first rows again.',
          after: `<db:select config-ref="Oracle_DB" maxRows="1000000">
  <db:sql>SELECT ORDER_ID, LINE_NO, SKU, QTY, AMOUNT, CREATED_AT
            FROM ORDER_LINE_HISTORY
           WHERE CREATED_AT >= :from</db:sql>
  <db:input-parameters>#[{ from: vars.from }]</db:input-parameters>
</db:select>`,
        },
        {
          label: 'Raise maxPoolSize from 5 to 20',
          ok: false,
          note: 'The export uses one connection from the pool. 15 more idle connections do not make that one read faster.',
          after: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" port="\${oracle.port}"
      serviceName="\${oracle.service}"
      user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:pooling-profile maxPoolSize="20" minPoolSize="2"/>
  </db:oracle-connection>
</db:config>`,
        },
      ],
    },
    retest: [
      ['INFO', 'history-exportFlow: 9,000,000 rows, fetchSize 5000, 1,800 round trips'],
      ['DEBUG', 'history-exportFlow: 5,000 rows per fetch, heap use 410 MB, steady'],
      ['INFO', 'history-exportFlow: export done in 7 minutes, file at finance at 02:08'],
    ],
    cause: 'The driver reads 10 rows per round trip unless fetchSize says more. That cost nothing at 0.4 ms in the data center. In the cloud each round trip takes 22 ms, and 9 million rows need 900,000 of them, which is more than 5 hours of waiting on the link while the CPU of the worker and the database are idle.',
    runbook: {
      quick: 'Start the export earlier so it ends before the cut-off, and tell the finance team the file time.',
      permanent: 'Set fetchSize (from a property, in thousands for large exports) on every select that reads many rows, and keep the result streamed. Check session statistics for SQL*Net roundtrips.',
      where: ['src/main/mule/order-history-export.xml: fetchSize of the db:select', 'config.yaml: db.fetchSize per environment'],
      prevent: ['Test every large export from the same network as production', 'Alert on the end time of the nightly export against its cut-off'],
    },
  },
]
