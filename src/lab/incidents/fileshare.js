// Production incidents of the fileshare failures: what is done in the consoles. The contract is in ./index.js.
import { app, apply, replicas, running, shareDelete, vcores } from './kit.js'
import { inStudio } from './second.js'
import { finishDeploys, newApp, runNow, startApp, stopApp } from '../platform.js'
import { registerPackages } from '../platform-packages.js'
import { fileRec, newShare, newStorage, removeFile, systemsOf } from '../platform-systems.js'
import { moveShareFiles, setShareQuota, touchShareFiles } from '../platform-azure.js'
import { defaultDatabases, runSql } from '../platform-db.js'

const ACCOUNT = 'brightmartfiles'
const FILES = 'Azure Files'
const shareOf = (s, name) => s.systems?.storage?.[ACCOUNT]?.shares?.[name]
const seedShare = (s, name, files, extra = {}) => {
  const dirs = ['', ...new Set(Object.keys(files).map((p) => p.slice(0, p.lastIndexOf('/'))))]
  s.systems = systemsOf({ storage: [newStorage(ACCOUNT, { shares: { [name]: newShare(files, { dirs, ...extra }) } })] })
}
const where = (share) => `${FILES}: storage account ${ACCOUNT}, file share ${share}`

// ---------- rows that must go, in SQL Server ----------

const SQL = 'brightmart-sql'
const rowsOf = (s, name) => s.databases?.servers?.[SQL]?.tables?.[`dbo.${name}`]?.rows ?? []
const seedTable = (s, name, columns, rows) => {
  s.databases ??= defaultDatabases(s.clock, { full: true })
  s.databases.servers[SQL].tables[`dbo.${name}`] = {
    schema: 'dbo', name, columns: columns.map(([n, type]) => ({ name: n, type, nullable: false })), pk: [columns[0][0]], pkName: `PK_${name}`, clustered: true,
    fks: [], indexes: [], count: rows.length, distinct: {}, spread: {}, changed: 0,
    rows: rows.map((values) => Object.fromEntries(columns.map(([n], i) => [n, values[i]]))),
  }
}
const idsLeft = (s, name) => rowsOf(s, name).map((r) => r[Object.keys(r)[0]]).join()
const sql = (s, text) => runSql(s, SQL, text).state

// stop, clean the table, start: the lab notes the stop (stops), so the start after it counts
const cleanAndRestart = ({ table, keep, how, columns, rows, statement }) => ({
  where: 'Databases and Runtime Manager',
  how: (f) => `Runtime Manager, ${f.app}: Stop. ${how} Then start the application again.`,
  seed: (s) => seedTable(s, table, columns, rows),
  done: (s, f) => Boolean(app(s, f)?.store?.stopped) && running(s, f) && idsLeft(s, table) === keep,
  stops: true,
  solve: (s, f) => finishDeploys(startApp(sql(stopApp(s, f.app), statement), f.app)),
})

const RETURNS = 'returns_20261103_0200.csv'
const returnsRows = cleanAndRestart({
  table: 'returns_stg',
  columns: [['row_id', 'bigint'], ['file_name', 'varchar(60)'], ['return_no', 'varchar(12)']],
  rows: [[1, 'returns_20261102_2200.csv', 'R-880'], [2, RETURNS, 'R-901'], [3, RETURNS, 'R-901'], [4, RETURNS, 'R-902']],
  keep: '1',
  how: `Wait for the warehouse system to close the file, then Databases, ${SQL}: delete the rows of ${RETURNS} from dbo.returns_stg.`,
  statement: `DELETE FROM dbo.returns_stg WHERE file_name = '${RETURNS}'`,
})

const reloadedLines = cleanAndRestart({
  table: 'order_lines',
  columns: [['line_id', 'bigint'], ['order_no', 'varchar(12)'], ['sku', 'varchar(16)'], ['loaded_at', 'datetime2']],
  rows: [[1, 'SO-4001', 'SKU-22', '2026-11-02 09:12:00'], [2, 'SO-4002', 'SKU-31', '2026-11-02 11:47:00'], [3, 'SO-4001', 'SKU-22', '2026-11-02 14:06:00'], [4, 'SO-4002', 'SKU-31', '2026-11-02 14:06:00']],
  keep: '1,2',
  how: `Databases, ${SQL}: delete from dbo.order_lines the second copy of each line, the rows loaded after the restore of 2026-11-02 14:05.`,
  statement: `DELETE FROM dbo.order_lines WHERE loaded_at > '2026-11-02 14:05:00'`,
})

// ---------- one worker again, and the second copy of each event ----------

const oneWorker = replicas(2, 1)
const scaleAndDedupe = {
  where: 'Runtime Manager and Databases',
  how: (f) => `${oneWorker.how(f)} Then Databases, ${SQL}: SELECT * FROM dbo.tracking_events and delete the second copy of each event (copy_no 2).`,
  seed: (s, f) => {
    oneWorker.seed(s, f)
    seedTable(s, 'tracking_events', [['row_id', 'bigint'], ['event_id', 'varchar(12)'], ['copy_no', 'int']], [[1, 'EV-501', 1], [2, 'EV-501', 2], [3, 'EV-502', 1], [4, 'EV-502', 2]])
  },
  done: (s, f) => oneWorker.done(s, f) && idsLeft(s, 'tracking_events') === '1,3',
  solve: (s, f) => sql(oneWorker.solve(s, f), 'DELETE FROM dbo.tracking_events WHERE copy_no = 2'),
}

// ---------- quota, old files, late files ----------

const raiseQuota = {
  where: FILES,
  how: () => `${FILES}: storage account ${ACCOUNT}, Classic file shares. Open invoices, Edit quota, set 150 GiB and OK.`,
  seed: (s) => seedShare(s, 'invoices', { 'ready/INV-58212.pdf': fileRec('', { size: 61000 }), 'archive/INV-00001.pdf': fileRec('', { size: 106083000000 }) }, { quota: 100 }),
  done: (s) => shareOf(s, 'invoices')?.quota >= 150,
  solve: (s) => setShareQuota(s, ACCOUNT, 'invoices', 150),
}

const OLD = ['in/order_100001.xml', 'in/order_100002.xml', 'in/order_100003.xml']
const NEW = 'in/order_318804.xml'
const moveBacklog = {
  where: `${FILES} and Runtime Manager`,
  how: (f) => `${where('orders')}, folder in. Tick every file older than 7 days and Move them to the folder backlog. Then Runtime Manager, ${f.app}: Stop, then Start.`,
  seed: (s) => seedShare(s, 'orders', Object.fromEntries([...OLD.map((p, i) => [p, fileRec('<order/>', { t: s.clock - (40 - i) * 86400000 })]), [NEW, fileRec('<order/>', { t: s.clock })]])),
  done: (s, f) => {
    const files = shareOf(s, 'orders')?.files
    return Boolean(files?.[NEW]) && OLD.every((p) => !files[p] && files[p.replace('in/', 'backlog/')]) && Boolean(app(s, f)?.store?.stopped) && running(s, f)
  },
  stops: true,
  solve: (s, f) => finishDeploys(startApp(moveShareFiles(stopApp(s, f.app), ACCOUNT, 'orders', OLD, 'backlog'), f.app)),
}

const LATE = ['confirmations/pod_d07_1815.csv', 'confirmations/pod_d07_1830.csv', 'confirmations/pod_d07_1845.csv']
const touchLate = {
  where: FILES,
  how: () => `${where('deliveries')}, folder confirmations. Tick the files of depot 7 (pod_d07_*, three of the 16 in the lab) and choose Set last write time to now.`,
  seed: (s) => seedShare(s, 'deliveries', Object.fromEntries([...LATE.map((p) => [p, fileRec('parcel,status\n', { t: 0 })]), ['confirmations/pod_d02_2200.csv', fileRec('parcel,status\n', { t: s.clock })]])),
  done: (s) => LATE.every((p) => shareOf(s, 'deliveries')?.files[p]?.t > 0),
  solve: (s) => touchShareFiles(s, ACCOUNT, 'deliveries', LATE),
}

// ---------- runs by hand ----------

const ranByHand = (s, f) => Boolean(app(s, f)?.schedules.find((x) => x.flow === f.flow.name)?.last?.manual)
const runByHand = {
  where: 'Runtime Manager',
  how: (f) => `Runtime Manager, ${f.app}, Schedules: select ${f.flow.name} and Run, for the stores whose folder is empty.`,
  done: ranByHand,
  solve: (s, f) => runNow(s, f.app, f.flow.name),
}

// the second writer of the day file is its own application
const DC = 'stock-dc-export'
registerPackages({ 'fx-stock-dc-export': { note: 'The same stock-adjustFlow for the warehouse adjustments, on server B.', schedules: [] } })
const DAY_FILE = 'ready/adjustments_20261103.csv'
const rebuildDayFile = {
  where: `Runtime Manager and ${FILES}`,
  how: (f) => `Runtime Manager: Stop ${DC}. ${where('stock')}: delete ${DAY_FILE}, the file with the mixed rows. Runtime Manager, ${f.app}, Schedules: Run ${f.flow.name} once to build it again. Start ${DC} after the load.`,
  seed: (s) => {
    seedShare(s, 'stock', { [DAY_FILE]: fileRec('sku,store,qty\nSKU-22,S014,3\nSKU-3SKU-48,DC1,12\n1,S014,1\n') })
    s.apps = [...s.apps, newApp(DC, { pkg: 'fx-stock-dc-export' })]
  },
  done: (s, f) => s.apps.find((a) => a.name === DC)?.status === 'Stopped' && Boolean(shareOf(s, 'stock')) && !shareOf(s, 'stock').files[DAY_FILE] && ranByHand(s, f),
  solve: (s, f) => runNow(removeFile(stopApp(s, DC), `share:${ACCOUNT}/stock`, DAY_FILE), f.app, f.flow.name),
}

const bigger = vcores(0.2, 2)

export const QUICK = {
  'fileshare-file-in-use': returnsRows,
  'fileshare-quota-full': raiseQuota,
  'fileshare-watermark-skips': touchLate,
  'fileshare-listing-slow': moveBacklog,
  'fileshare-append-collision': rebuildDayFile,
  'fileshare-big-csv-heap': { ...bigger, solve: (s, f) => apply(s, f, { vCores: 2 }) },
  'fileshare-two-workers-poll': scaleAndDedupe,
  'fileshare-iops-throttle': runByHand,
  'fileshare-stale-lock': {
    ...shareDelete('publish', 'locks/prices.lock'),
    where: `${FILES} and Runtime Manager`,
    how: (f) => `Check in the logs of ${f.app} that no run is active. ${where('publish')}: select locks/prices.lock and delete it. Then Runtime Manager, ${f.app}, Schedules: Run, or wait for the next run.`,
  },
  'fileshare-snapshot-restore-reload': reloadedLines,
}

export const FIX = {}

// the changes made in Studio are in a file of the project next to the one of the first fix
export const SECOND = {
  'fileshare-file-in-use': inStudio({
    name: 'returns-watch',
    before: `<flow name="returns-watchFlow">
</flow>`,
    after: `<flow name="returns-watchFlow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="30" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <file:list config-ref="Returns_Share" directoryPath="in"/>
  <!-- a csv older than 2 hours with no .done file: the writer stopped -->
  <foreach collection="#[payload filter ($.attributes.fileName endsWith '.csv' and $.attributes.lastModifiedTime < now() - |PT2H|)]">
    <logger level="ERROR" message="#['ALERT: no .done for ' ++ attributes.fileName]"/>
  </foreach>
</flow>`,
    need: [/<scheduler\b/, /<file:list\b/, /PT2H|hours?|7200/i, /ALERT|<email:send|alert/i],
    say: 'build returns-watchFlow: a Scheduler every 30 minutes, a File List of in, and an alert for each csv older than 2 hours that has no .done file.',
  }),
  'fileshare-quota-full': inStudio({
    name: 'archive-cleanup',
    before: `<flow name="archive-housekeepingFlow">
  <scheduler><scheduling-strategy><cron expression="0 0 3 * * ?"/></scheduling-strategy></scheduler>
  <file:list config-ref="Invoice_Share" directoryPath="archive"/>
  <foreach>
    <file:delete config-ref="Invoice_Share"/>
  </foreach>
</flow>`,
    after: `<flow name="archive-housekeepingFlow">
  <scheduler><scheduling-strategy><cron expression="0 0/10 0-5 * * ?"/></scheduling-strategy></scheduler>
  <file:list config-ref="Invoice_Share" directoryPath="archive"/>
  <foreach collection="#[payload[0 to 1999] default payload]">
    <file:delete config-ref="Invoice_Share"/>
  </foreach>
</flow>`,
    need: [/0\/10|fixed-frequency frequency="10"/, /1999|2000/],
    say: 'delete at most 2,000 files in one run, and run every 10 minutes through the night.',
  }),
  'fileshare-illegal-name': inStudio({
    name: 'claim-name',
    before: `<set-variable variableName="fileName" value="#[payload.claimId ++ '_' ++ (payload.customerName replace /[\\/:*?&quot;&lt;&gt;|]/ with '_') ++ '.json']"/>`,
    after: `<set-variable variableName="fileName" value="#[%dw 2.0 import dw::core::Strings --- payload.claimId ++ '_' ++ (Strings::withMaxSize((java!java::text::Normalizer::normalize(payload.customerName, java!java::text::Normalizer::Form::NFD) replace /[^A-Za-z0-9._ ]/ with ''), 60)) ++ '.json']"/>`,
    need: [/\[\^[^\]]*A-Za-z0-9/, /normalize|NFD/i],
    say: 'keep only plain letters, digits, dot, underscore and space in the customer text (replace /[^A-Za-z0-9._ ]/), after normalizing accents to the plain letter (NFD).',
  }),
  'fileshare-watermark-skips': inStudio({
    name: 'pod-listener',
    before: `<flow name="pod-intakeFlow">
  <file:listener config-ref="Delivery_Share" directory="confirmations" moveToDirectory="processed">
    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>
  </file:listener>
</flow>`,
    after: `<flow name="pod-intakeFlow">
  <file:listener config-ref="Delivery_Share" directory="confirmations" moveToDirectory="processed"
      renameTo="#[(now() as String {format: 'yyyyMMddHHmmss'}) ++ '_' ++ attributes.fileName]">
    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>
  </file:listener>
</flow>`,
    need: [/renameTo\s*=\s*"[^"]*now\(\)/, /renameTo\s*=\s*"[^"]*fileName/],
    say: 'set renameTo on the listener to the load time followed by the file name.',
  }),
  'fileshare-mount-lost': inStudio({
    name: 'price-schedule',
    before: `<flow name="price-exportFlow">
  <scheduler><scheduling-strategy><cron expression="0 30 4 * * ?"/></scheduling-strategy></scheduler>
  <flow-ref name="write-store-prices"/>
</flow>`,
    after: `<flow name="price-exportFlow">
  <scheduler><scheduling-strategy><cron expression="0 30,40,50 4 * * ?"/></scheduling-strategy></scheduler>
  <file:list config-ref="Price_Share" directoryPath="store-prices"/>
  <choice>
    <when expression="#[isEmpty(payload filter ($.attributes.lastModifiedTime as Date == now() as Date))]">
      <flow-ref name="write-store-prices"/>
    </when>
  </choice>
</flow>`,
    need: [/30\s*,\s*40\s*,\s*50|30\/10|30-50\/10/, /<choice\b/, /<file:(list|read)\b/],
    say: 'run at 04:30, 04:40 and 04:50, and write only when no price file of the day is on the share yet.',
  }),
  'fileshare-listing-slow': inStudio({
    name: 'order-errors',
    before: `<error-handler name="order-intake-errors">
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#[error.description]"/>
  </on-error-propagate>
</error-handler>`,
    after: `<error-handler name="order-intake-errors">
  <on-error-propagate type="ANY">
    <file:move config-ref="Orders_Share" sourcePath="#[attributes.path]" targetPath="failed" createParentDirectories="true"/>
    <logger level="ERROR" message="#['ALERT: ' ++ attributes.fileName ++ ' moved to failed: ' ++ error.description]"/>
  </on-error-propagate>
</error-handler>`,
    need: [/<on-error-propagate[\s\S]*<file:move[^>]*failed/],
    say: 'in the On Error Propagate handler, move the file to a failed folder with File Move and send one alert.',
  }),
  'fileshare-half-file-visible': inStudio({
    name: 'settlement-tmp',
    before: `<set-variable variableName="tmpPath" value="#['tmp/settlement_' ++ vars.runDate ++ '.csv']"/>`,
    after: `<file:list config-ref="Settlement_Share" directoryPath="tmp" target="old"/>
<foreach collection="#[vars.old filter ($.attributes.lastModifiedTime < now() - |P1D|)]">
  <file:delete config-ref="Settlement_Share" path="#[attributes.path]"/>
</foreach>
<set-variable variableName="tmpPath" value="#['tmp/settlement_' ++ vars.runDate ++ '_' ++ correlationId ++ '.csv']"/>`,
    need: [/tmpPath[^>]*(correlationId|uuid\(\)|runId)/, /<file:delete\b/],
    say: 'put the run id (correlationId) in the tmp file name, and delete tmp files older than a day when a run starts.',
  }),
  'fileshare-big-csv-heap': inStudio({
    name: 'sales-checkpoint',
    before: `<foreach batchSize="2000">
  <db:bulk-insert config-ref="Sales_DB">...</db:bulk-insert>
</foreach>`,
    after: `<os:retrieve key="#[attributes.fileName]" objectStore="Sales_Progress" target="done">
  <os:default-value>#[0]</os:default-value>
</os:retrieve>
<foreach batchSize="2000">
  <choice>
    <when expression="#[vars.counter > vars.done]">
      <db:bulk-insert config-ref="Sales_DB">...</db:bulk-insert>
      <os:store key="#[attributes.fileName]" objectStore="Sales_Progress"><os:value>#[vars.counter]</os:value></os:store>
    </when>
  </choice>
</foreach>`,
    need: [/<os:retrieve\b/, /vars\.counter/, /<db:bulk-insert[\s\S]*<os:store\b/],
    say: 'keep the number of the last committed batch per file name in an Object Store (Sales_Progress) after each insert, and skip batches up to that number.',
  }),
  'fileshare-two-workers-poll': inStudio({
    name: 'status-merge',
    before: `<db:bulk-insert config-ref="Tracking_DB">
  <db:sql>INSERT INTO TRACKING_EVENTS (EVENT_ID, STATUS) VALUES (:id, :status)</db:sql>
</db:bulk-insert>`,
    after: `<db:bulk-update config-ref="Tracking_DB">
  <db:sql>MERGE INTO TRACKING_EVENTS t USING (SELECT :id AS EVENT_ID, :status AS STATUS) s ON (t.EVENT_ID = s.EVENT_ID)
WHEN MATCHED THEN UPDATE SET STATUS = s.STATUS
WHEN NOT MATCHED THEN INSERT (EVENT_ID, STATUS) VALUES (s.EVENT_ID, s.STATUS);</db:sql>
</db:bulk-update>`,
    need: [/<db:bulk-update\b/, /MERGE\s+(INTO\s+)?TRACKING_EVENTS/i, /EVENT_ID/i],
    say: 'load with a MERGE keyed on EVENT_ID in Database Bulk update (the DBA adds the unique index on EVENT_ID).',
  }),
  'fileshare-iops-throttle': inStudio({
    name: 'label-select',
    before: `<flow name="label-select">
<scheduler><scheduling-strategy><cron expression="0 0 5 * * ?"/></scheduling-strategy></scheduler>
<db:select config-ref="Orders_DB">
  <db:sql>SELECT * FROM SHIPMENTS WHERE SHIP_DATE = CURRENT_DATE</db:sql>
</db:select>
<flow-ref name="write-store-files"/>
</flow>`,
    after: `<flow name="label-select">
<scheduler><scheduling-strategy><fixed-frequency frequency="30" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
<db:select config-ref="Orders_DB">
  <db:sql>SELECT * FROM SHIPMENTS WHERE EXPORTED = 0</db:sql>
</db:select>
<flow-ref name="write-store-files"/>
<db:bulk-update config-ref="Orders_DB">
  <db:sql>UPDATE SHIPMENTS SET EXPORTED = 1 WHERE SHIPMENT_ID = :id</db:sql>
</db:bulk-update>
</flow>`,
    need: [/frequency="30"\s+timeUnit="MINUTES"|frequency="1800000"|0\/30/, /EXPORTED\s*=\s*(0|'N')|EXPORTED IS NULL/i, /SET\s+EXPORTED/i],
    say: 'run every 30 minutes, select only shipments not yet exported (EXPORTED = 0) and mark them after the files are written.',
  }),
  'fileshare-stale-lock': inStudio({
    name: 'price-lock',
    // the object store is a global element: it stands beside the sub-flow, not in it
    before: `<sub-flow name="price-lock">
  <os:store key="prices" objectStore="Publish_Locks"><os:value>#[now()]</os:value></os:store>
  <foreach>
    <flow-ref name="write-store-file"/>
  </foreach>
  <os:remove key="prices" objectStore="Publish_Locks"/>
</sub-flow>

<os:object-store name="Publish_Locks" entryTtl="3" entryTtlUnit="HOURS"/>`,
    after: `<sub-flow name="price-lock">
  <os:store key="prices" objectStore="Publish_Locks"><os:value>#[now()]</os:value></os:store>
  <foreach>
    <flow-ref name="write-store-file"/>
    <os:store key="prices" objectStore="Publish_Locks"><os:value>#[now()]</os:value></os:store>
  </foreach>
  <os:remove key="prices" objectStore="Publish_Locks"/>
</sub-flow>

<os:object-store name="Publish_Locks" entryTtl="10" entryTtlUnit="MINUTES"/>`,
    need: [/entryTtl="10"\s+entryTtlUnit="MINUTES"/, /<foreach\b(?:(?!<\/foreach>)[\s\S])*<os:store\b/],
    say: 'give the lock entry a time to live of 10 minutes and store it again after every store file inside the loop.',
  }),
  'fileshare-snapshot-restore-reload': inStudio({
    name: 'order-once',
    before: `<idempotent-message-validator idExpression="#[payload.orderNo]" objectStore="Loaded_Orders"/>
<flow-ref name="insert-order-lines"/>
<flow-ref name="insert-order-header"/>`,
    after: `<os:contains key="#[payload.orderNo]" objectStore="Loaded_Orders" target="seen"/>
<choice>
  <when expression="#[not vars.seen]">
    <flow-ref name="insert-order-lines"/>
    <flow-ref name="insert-order-header"/>
    <os:store key="#[payload.orderNo]" objectStore="Loaded_Orders"><os:value>#[now()]</os:value></os:store>
  </when>
</choice>`,
    need: [/<os:contains\b/, /insert-order-header[\s\S]*<os:store\b/, /^(?![\s\S]*<idempotent-message-validator)/],
    say: 'replace the validator with Object Store Contains before the inserts, and Object Store Store after the header insert.',
  }),
}
