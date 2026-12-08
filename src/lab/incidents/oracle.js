// Production incidents of the oracle failures: what is done in the consoles. The contract is in ./index.js.
import { applyPolicy, newApi } from '../platform.js'
import { runSql, serverOf } from '../platform-db.js'
import { moveBack } from '../platform-mq.js'
import { restart, replicas, vcores, prop, queue, msg, seedQueues, messagesOf } from './kit.js'
import { inStudio } from './second.js'
import { dbAction, hung, props, seedSql, tableOf } from './sqlserver.js'

const ORA = 'brightmart-ora'

// delete the rows the failed events left behind (and commit), then move the events back
const EVENTS = 'payment-events'
const DLQ = 'payment-events-dlq'
const TABLE = 'BRIGHTMART.PAYMENT_EVENT'
const BAD = ['PE-8811', 'PE-8812', 'PE-8813']
const rowsLeft = (s) => tableOf(s, ORA, TABLE)?.rows.map((r) => r.EVENT_ID).join()
const committed = (s) => serverOf(s, ORA).sessions.every((x) => x.kind !== 'console' || !x.openTran)
const DELETE = `DELETE FROM ${TABLE} WHERE EVENT_ID IN (${BAD.map((x) => `'${x}'`).join(', ')}); COMMIT;`
const replay = {
  where: 'Databases and MQ',
  how: () => `MQ: browse ${DLQ} (Message Browser, Get Messages) and note the event ids; the lab keeps ${BAD.length} of the dead letters. Databases, ${ORA}: delete exactly those rows from ${TABLE} and COMMIT. Then MQ: move the messages of ${DLQ} back to ${EVENTS}.`,
  seed: (s) => {
    seedSql(s, ORA, `CREATE TABLE ${TABLE} (EVENT_ID VARCHAR2(20) PRIMARY KEY, AMOUNT NUMBER(10,2), STATUS VARCHAR2(12)); INSERT INTO ${TABLE} (EVENT_ID, AMOUNT, STATUS) VALUES ${['PE-8800', ...BAD].map((id, i) => `('${id}', ${20 + i}, 'RECEIVED')`).join(', ')}; COMMIT;`)
    seedQueues(s, [queue(EVENTS, { dlq: DLQ }), queue(DLQ, { messages: BAD.map((id) => msg(`m-${id}`, { event_id: id })) })])
  },
  done: (s) => rowsLeft(s) === 'PE-8800' && committed(s) && !messagesOf(s, DLQ).length && messagesOf(s, EVENTS).length > 0,
  solve: (s) => moveBack(runSql(s, ORA, DELETE).state, DLQ, EVENTS),
}

export const QUICK = {
  'oracle-deadlock-access-order': prop('reservation.workers', '4', '1'),
  'oracle-ora-04068-package-state': restart(),
  'oracle-firewall-idle-drop': restart(),
  'oracle-ora-00054-for-update-nowait': replicas(3, 1),
  'oracle-ora-12519-pool-sizing': replicas(6, 3),
  'oracle-clob-heap': vcores(0.5, 2),
  'oracle-no-query-timeout': hung(ORA, [141, 152], { status: 'running', openTran: 0, tranStarted: null, sql: 'SELECT * FROM PRICE_HISTORY\nWHERE category = :cat AND valid_from >= ADD_MONTHS(SYSDATE, -60)' }),
  'oracle-open-cursors': dbAction(
    ORA,
    'ALTER SYSTEM SET open_cursors = 3000 SCOPE=MEMORY;',
    `Databases, ${ORA}, Worksheet (you have the DBA on the call): raise open_cursors to 3000 in memory only, with ALTER SYSTEM SET ... SCOPE=MEMORY. Then the export can run again.`,
    (s, srv) => srv.params?.open_cursors === 3000,
  ),
  'oracle-literal-sql-hard-parse': dbAction(ORA, 'ALTER SYSTEM FLUSH SHARED_POOL;', `Databases, ${ORA}, Worksheet (you have the DBA on the call): flush the shared pool with ALTER SYSTEM.`, (s, srv) => srv.flushes > 0),
  'oracle-row-by-row-insert': prop('sales.load.cron', '0 0 2 * * ?', '0 10 22 * * ?'),
  'oracle-ora-00001-redelivery': replay,
  'oracle-small-fetch-size-export': prop('export.cron', '0 0 1 * * ?', '0 0 22 * * ?'),
  'oracle-timezone-day-boundary': prop('extract.backfillDays', '0', '6'),
}

export const FIX = {}

// the partner is limited at the gateway, per client ID
const API = '19511001'
const limits = (s) => s.apis.find((a) => a.id === API)?.policies ?? []
const BY_CLIENT = "#[attributes.headers['client_id']]"
const rateLimit = {
  where: 'API Manager',
  how: () => 'API Manager, price-history-api, Policies, Add policy, Rate Limiting: 5 requests per 60000 ms, with the identifier set to the client_id header.',
  seed: (s) => void (s.apis = [...s.apis, newApi(API, { name: 'price-history-api', assetId: 'price-history-api', label: 'prod', upstream: 'http://price-history-api.internal:8081', t: s.clock })]),
  done: (s) => limits(s).some((p) => p.type === 'rate-limit' && Number(p.settings.requests) === 5 && Number(p.settings.periodMs) === 60000 && p.settings.identifier === BY_CLIENT),
  solve: (s) => applyPolicy(s, API, 'rate-limit', { requests: 5, periodMs: 60000, identifier: BY_CLIENT }),
}

export const OVERRIDES = {}

export const SECOND = {
  'oracle-no-query-timeout': rateLimit,
  'oracle-ora-12519-pool-sizing': props(['db.pool.min', '1', '6'], ['db.pool.acquireIncrement', '1', '3']),
  'oracle-firewall-idle-drop': props(['invoice.schedule.cron', '0 5 * * * ?', '0 17 * * * ?']),
  'oracle-deadlock-access-order': inStudio({
    name: 'reserve-and-pick',
    before: `<try transactionalAction="ALWAYS_BEGIN">
  <flow-ref name="update-reservations"/>
  <http:request config-ref="Picking_API" method="POST" path="/picks"/>
</try>`,
    after: `<try transactionalAction="ALWAYS_BEGIN">
  <flow-ref name="update-reservations"/>
</try>
<http:request config-ref="Picking_API" method="POST" path="/picks"/>`,
    need: [/<\/try>[\s\S]*<http:request[^>]*Picking_API/],
    say: 'move the HTTP Request to picking-api out of the Try, so the transaction commits right after the update.',
  }),
  'oracle-implicit-conversion': inStudio({
    name: 'shipment-order-ref',
    before: `<set-variable variableName="ref" value="#[payload.orderRef as String]"/>`,
    after: `<set-variable variableName="ref" value="#[payload.orderRef as String {format: '0000000000'}]"/>`,
    need: [/as\s+String\s*\{\s*format\s*:\s*[\x27"]0{10}[\x27"]/],
    say: 'cast the order number to a String with a format of ten zeros, as the order system stores it.',
  }),
  'oracle-open-cursors': inStudio({
    name: 'customer-export-select',
    before: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT c.CUSTOMER_ID, c.NAME FROM CUSTOMER c]]></db:sql>
</db:select>`,
    after: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT c.CUSTOMER_ID, c.NAME, a.LINE1, a.CITY, a.ZIP FROM CUSTOMER c
LEFT JOIN CUSTOMER_ADDRESS a ON a.CUSTOMER_ID = c.CUSTOMER_ID AND a.TYPE = 'BILL']]></db:sql>
</db:select>`,
    need: [/LEFT\s+(OUTER\s+)?JOIN\s+CUSTOMER_ADDRESS/i],
    say: 'read the billing address with the customers in one LEFT JOIN to CUSTOMER_ADDRESS, so the For Each needs no lookup.',
  }),
  'oracle-clob-heap': inStudio({
    name: 'content-select',
    before: `<db:select config-ref="Oracle_DB" fetchSize="200">
  <repeatable-file-store-iterable inMemoryObjects="200"/>
  <db:sql><![CDATA[SELECT PRODUCT_ID, TITLE, DESCRIPTION_HTML FROM PRODUCT_CONTENT]]></db:sql>
</db:select>`,
    after: `<db:select config-ref="Oracle_DB" fetchSize="200">
  <non-repeatable-iterable/>
  <db:sql><![CDATA[SELECT PRODUCT_ID, TITLE, DESCRIPTION_HTML FROM PRODUCT_CONTENT]]></db:sql>
</db:select>`,
    need: [/<non-repeatable-iterable/],
    say: 'give the Database Select a non repeatable iterable, because the For Each reads each row once.',
  }),
  'oracle-row-by-row-insert': inStudio({
    name: 'sales-refresh',
    before: `<logger level="INFO" message="Sales load finished"/>`,
    after: `<db:stored-procedure config-ref="Oracle_DB">
  <db:sql>{ call DBMS_MVIEW.REFRESH('SALES_DAILY_MV') }</db:sql>
</db:stored-procedure>
<logger level="INFO" message="Sales load finished"/>`,
    need: [/<db:stored-procedure[\s\S]*DBMS_MVIEW\.REFRESH\s*\(\s*\x27SALES_DAILY_MV\x27/i],
    say: 'after the For Each, call DBMS_MVIEW.REFRESH for SALES_DAILY_MV with a Database Stored procedure.',
  }),
  'oracle-timezone-day-boundary': inStudio({
    name: 'store-day-select',
    before: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT SALE_ID, STORE_ID, SALE_TS, AMOUNT FROM SALES
WHERE SALE_TS >= :fromTs AND SALE_TS < :toTs]]></db:sql>
</db:select>`,
    after: `<db:select config-ref="Oracle_DB">
  <db:sql><![CDATA[SELECT s.SALE_ID, s.STORE_ID, s.SALE_TS, s.AMOUNT FROM SALES s
JOIN STORE st ON st.STORE_ID = s.STORE_ID
WHERE s.SALE_TS >= FROM_TZ(CAST(:day AS TIMESTAMP), st.TIME_ZONE) AT TIME ZONE 'UTC'
  AND s.SALE_TS < FROM_TZ(CAST(:day + 1 AS TIMESTAMP), st.TIME_ZONE) AT TIME ZONE 'UTC']]></db:sql>
</db:select>`,
    need: [/JOIN\s+STORE\b/i, /AT\s+TIME\s+ZONE/i, /TIME_ZONE/i, /SALE_TS\s*<[^=]/i],
    say: 'join STORE and build the half open range of each store in the SQL, with AT TIME ZONE from STORE.TIME_ZONE.',
  }),
  'oracle-ora-00001-redelivery': inStudio({
    name: 'ledger-request',
    before: `<http:request config-ref="Ledger_API" method="POST" path="/entries"/>`,
    after: `<http:request config-ref="Ledger_API" method="POST" path="/entries">
  <http:headers><![CDATA[#[{ 'Idempotency-Key': payload.eventId }]]]></http:headers>
</http:request>`,
    need: [/Idempotency-Key[\x27"]?\s*:\s*[\w.]*eventId/],
    say: 'send the event ID in an Idempotency-Key header of the request to the ledger.',
  }),
  'oracle-ora-04068-package-state': inStudio({
    name: 'add-points',
    before: `<until-successful maxRetries="2" millisBetweenRetries="200">
  <flow-ref name="call-add-points"/>
</until-successful>`,
    after: `<try>
  <flow-ref name="call-add-points"/>
  <error-handler>
    <on-error-continue when="#[error.description contains 'ORA-04068']">
      <flow-ref name="call-add-points"/>
    </on-error-continue>
  </error-handler>
</try>`,
    need: [/<on-error-continue[^>]*when="[^"]*ORA-04068/, /^(?![\s\S]*<until-successful)/],
    say: 'replace Until Successful with a Try whose On Error Continue runs only when error.description contains ORA-04068, and calls the procedure once more.',
  }),
  'oracle-ora-00054-for-update-nowait': inStudio({
    name: 'print-labels',
    before: `<foreach>
  <http:request config-ref="Printer_API" method="POST" path="/labels"/>
</foreach>`,
    after: `<foreach>
  <try>
    <http:request config-ref="Printer_API" method="POST" path="/labels"/>
    <error-handler>
      <on-error-continue>
        <db:update config-ref="Oracle_DB">
          <db:sql><![CDATA[UPDATE LABEL_JOB SET ATTEMPTS = ATTEMPTS + 1,
  STATUS = CASE WHEN ATTEMPTS >= 2 THEN 'ERROR' ELSE 'NEW' END WHERE JOB_ID = :id]]></db:sql>
        </db:update>
      </on-error-continue>
    </error-handler>
  </try>
</foreach>`,
    need: [/<try[\s\S]*<on-error-continue[\s\S]*ATTEMPTS\s*=\s*ATTEMPTS\s*\+\s*1/i, /[\x27]ERROR[\x27]/],
    say: 'print each label in its own Try. Its On Error Continue adds 1 to LABEL_JOB.ATTEMPTS and sets STATUS to ERROR on the third attempt.',
  }),
  'oracle-literal-sql-hard-parse': inStudio({
    name: 'price-db-config',
    before: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" serviceName="\${oracle.service}" user="\${oracle.user}" password="\${secure::oracle.password}"/>
</db:config>`,
    after: `<db:config name="Oracle_DB">
  <db:oracle-connection host="\${oracle.host}" serviceName="\${oracle.service}" user="\${oracle.user}" password="\${secure::oracle.password}">
    <db:connection-properties>
      <db:connection-property key="oracle.jdbc.implicitStatementCacheSize" value="100"/>
    </db:connection-properties>
  </db:oracle-connection>
</db:config>`,
    need: [/key="oracle\.jdbc\.implicitStatementCacheSize"\s+value="100"/],
    say: 'add the connection property oracle.jdbc.implicitStatementCacheSize with the value 100 to Oracle_DB.',
  }),
  'oracle-small-fetch-size-export': inStudio({
    name: 'history-export-page',
    before: `<db:select config-ref="Oracle_DB" fetchSize="\${db.fetchSize}">
  <db:sql><![CDATA[SELECT ORDER_ID, LINE_NO, SKU, QTY FROM ORDER_LINE_HISTORY
WHERE CREATED_AT >= :from]]></db:sql>
</db:select>`,
    after: `<db:select config-ref="Oracle_DB" fetchSize="\${db.fetchSize}">
  <db:sql><![CDATA[SELECT ORDER_ID, LINE_NO, SKU, QTY FROM ORDER_LINE_HISTORY
WHERE CREATED_AT >= :from AND ORDER_ID > :lastId
ORDER BY ORDER_ID FETCH FIRST 500000 ROWS ONLY]]></db:sql>
</db:select>`,
    need: [/ORDER_ID\s*>\s*:lastId/i, /ORDER\s+BY\s+ORDER_ID/i, /FETCH\s+(FIRST|NEXT)\s+500000\s+ROWS/i],
    say: 'read one page of 500000 rows at a time: ORDER_ID above :lastId, ordered by ORDER_ID. The loop appends each page to the file.',
  }),
}
