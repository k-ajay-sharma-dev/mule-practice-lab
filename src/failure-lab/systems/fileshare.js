// Azure File Share failures: Mule apps that read and write files on an Azure file share mounted over SMB on the
// server that runs the Mule runtime (a UNC path on Windows, a CIFS mount on Linux), with the File connector. A file
// the writer still holds open, a share that hits its quota, file names the share refuses, a watermark that skips
// copied files, and a mount that is gone after a reboot. The data shape is documented in systems/sftp.js.

const RETURNS_LISTENER = `<file:config name="Returns_Share">
  <!-- \\\\\${share.account}.file.core.windows.net\\returns, mapped on the Windows runtime -->
  <file:connection workingDir="\${share.returnsRoot}"/>
</file:config>

<flow name="returns-intakeFlow">
  <file:listener config-ref="Returns_Share" directory="in"
      moveToDirectory="archive">
    <scheduling-strategy>
      <fixed-frequency frequency="30000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="returns_*.csv"/>
  </file:listener>
  <ee:transform doc:name="CSV to Java"/>
  <db:bulk-insert config-ref="Returns_DB">...</db:bulk-insert>
</flow>`

const EXPORT_FLOW = `<file:config name="Invoice_Share">
  <file:connection workingDir="/mnt/invoices"/>
</file:config>

<flow name="invoice-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0/15 * * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Finance_DB">...</db:select>
  <foreach>
    <file:write config-ref="Invoice_Share"
        path="#['ready/' ++ payload.invoiceNo ++ '.pdf']"/>
    <file:write config-ref="Invoice_Share"
        path="#['archive/' ++ payload.invoiceNo ++ '.pdf']"/>
  </foreach>
</flow>`

const CLAIM_WRITE = `<foreach collection="#[payload]">
  <file:write config-ref="Claims_Share"
      path="#['ready/' ++ payload.customerName ++ '_' ++ payload.claimId ++ '.json']">
    <file:content>#[output application/json --- payload]</file:content>
  </file:write>
</foreach>`

const POD_LISTENER = `<file:listener config-ref="Delivery_Share" directory="confirmations"
    watermarkMode="MODIFIED_TIMESTAMP">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="pod_*.csv"/>
</file:listener>`

const PRICE_WRITE = `<file:config name="Price_Share">
  <file:connection workingDir="/mnt/prices"/>
</file:config>

<flow name="price-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 30 4 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Pricing_DB">...</db:select>
  <file:write config-ref="Price_Share"
      path="#['store-prices/prices_' ++ vars.storeId ++ '.csv']"/>
</flow>`

const ORDER_LISTENER = `<file:config name="Orders_Share">
  <!-- the orders file share, mapped on the Windows runtime -->
  <file:connection workingDir="\${share.ordersRoot}"/>
</file:config>

<flow name="order-intakeFlow">
  <file:listener config-ref="Orders_Share" directory="in"
      watermarkMode="MODIFIED_TIMESTAMP">
    <scheduling-strategy>
      <fixed-frequency frequency="10000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="order_*.xml"/>
  </file:listener>
  <ee:transform doc:name="XML to Java"/>
  <db:insert config-ref="Orders_DB">...</db:insert>
</flow>`

const STOCK_WRITE = `<file:config name="Stock_Share">
  <file:connection workingDir="/mnt/stock"/>
</file:config>

<!-- the same flow runs in stock-store-export (server A) and stock-dc-export (server B) -->
<flow name="stock-adjustFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="300000"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Stock_DB">...</db:select>
  <ee:transform doc:name="Java to CSV, no header"/>
  <file:write config-ref="Stock_Share" mode="APPEND"
      path="#['ready/adjustments_' ++ (now() as String {format: 'yyyyMMdd'}) ++ '.csv']"/>
</flow>`

const SETTLEMENT_WRITE = `<file:config name="Settlement_Share">
  <file:connection workingDir="/mnt/settlement"/>
</file:config>

<flow name="settlement-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 4 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Freight_DB" fetchSize="1000">...</db:select>
  <foreach batchSize="500">
    <ee:transform doc:name="Java to CSV"/>
    <file:write config-ref="Settlement_Share" mode="APPEND"
        path="#['ready/settlement_' ++ vars.runDate ++ '.csv']"/>
  </foreach>
</flow>`

const SALES_LOAD = `<file:config name="History_Share">
  <file:connection workingDir="\${share.historyRoot}"/>
</file:config>

<flow name="sales-history-loadFlow">
  <file:listener config-ref="History_Share" directory="in"
      moveToDirectory="archive" outputMimeType="application/csv; header=true">
    <scheduling-strategy>
      <fixed-frequency frequency="60000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="sales_*.csv"/>
  </file:listener>
  <ee:transform doc:name="CSV to Java">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (r) -> {
  storeId: r.store_id,
  sku: r.sku,
  qty: r.qty as Number,
  soldOn: r.sold_on as Date
}]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Sales_DB">...</db:bulk-insert>
</flow>`

const STATUS_LISTENER = `<file:config name="Carrier_Share">
  <file:connection workingDir="\${share.carrierRoot}"/>
</file:config>

<!-- the app runs on 2 workers, both run this listener -->
<flow name="carrier-statusFlow">
  <file:listener config-ref="Carrier_Share" directory="in"
      moveToDirectory="archive">
    <scheduling-strategy>
      <fixed-frequency frequency="30000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="status_*.csv"/>
  </file:listener>
  <ee:transform doc:name="CSV to Java"/>
  <db:bulk-insert config-ref="Tracking_DB">...</db:bulk-insert>
</flow>`

const LABEL_EXPORT = `<file:config name="Label_Share">
  <file:connection workingDir="/mnt/labels"/>
</file:config>

<flow name="label-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 5 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Orders_DB">...</db:select>
  <parallel-foreach maxConcurrency="64">
    <file:write config-ref="Label_Share"
        path="#['labels/' ++ payload.storeId ++ '/' ++ payload.shipmentId ++ '.zpl']">
      <file:content>#[payload.labelText]</file:content>
    </file:write>
  </parallel-foreach>
</flow>`

const PRICE_LOCK = `<file:config name="Publish_Share">
  <file:connection workingDir="/mnt/publish"/>
</file:config>

<flow name="price-publishFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0/20 * * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <file:list config-ref="Publish_Share" directoryPath="locks"/>
  <choice>
    <when expression="#[sizeOf(payload filter ($.attributes.fileName == 'prices.lock')) > 0]">
      <logger level="WARN" message="prices.lock exists, run skipped"/>
    </when>
    <otherwise>
      <file:write config-ref="Publish_Share" path="locks/prices.lock">
        <file:content>#[now()]</file:content>
      </file:write>
      <flow-ref name="price-buildAndWriteFlow"/>
      <file:delete config-ref="Publish_Share" path="locks/prices.lock"/>
    </otherwise>
  </choice>
</flow>`

const ORDER_RELOAD = `<file:config name="Orders_Share">
  <file:connection workingDir="\${share.ordersRoot}"/>
</file:config>

<flow name="order-intakeFlow">
  <file:listener config-ref="Orders_Share" directory="in"
      watermarkMode="MODIFIED_TIMESTAMP">
    <scheduling-strategy>
      <fixed-frequency frequency="10000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="order_*.xml"/>
  </file:listener>
  <ee:transform doc:name="XML to Java"/>
  <db:bulk-insert config-ref="Orders_DB">INSERT INTO ORDER_LINES ...</db:bulk-insert>
  <db:insert config-ref="Orders_DB">INSERT INTO ORDERS ...</db:insert>
</flow>`

export default [
  {
    id: 'fileshare-file-in-use',
    title: 'The writer still holds the file open',
    severity: 'P2',
    error: 'java.nio.file.FileSystemException: The process cannot access the file because it is being used by another process',
    symptom: 'The move to archive fails on every poll, the file stays in the folder, and its returns are loaded again and again.',
    story:
      'The warehouse system at Brightmart writes customer returns to returns_YYYYMMDD_HHMM.csv on the returns file share. It writes in bursts and keeps the file open for up to 15 minutes until the batch closes. returns-share-intake runs on a Windows server with the share mapped, polls the in folder every 30 seconds, loads the rows into RETURNS_STG and moves the file to archive. Tonight finance found 214 returns credited twice.',
    app: 'returns-share-intake',
    flow: {
      name: 'returns-intakeFlow',
      steps: [
        ['src', 'File On New or Updated File', 'in/returns_*.csv, every 30 s'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'RETURNS_STG'],
        ['move', 'Post action: move', 'to archive (needs delete access)'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'File On New or Updated File', 'in/*.done, the trigger file'],
        ['read', 'File Read', 'the matching returns_*.csv'],
        ['db', 'Database Bulk insert', 'RETURNS_STG'],
        ['move', 'File Move', 'csv and .done to archive'],
      ],
    },
    failAt: 'move',
    metrics: [
      { id: 'moveErrors', label: 'Move errors (file in use)', start: 6, broken: 1, patched: 0, fixed: 0 },
      { id: 'dupes', label: 'Returns loaded twice', start: 214, broken: 36, patched: -60, fixed: 0 },
      { id: 'clean', label: 'Returns files loaded once', start: 0, broken: 0, patched: 0.5, fixed: 1 },
    ],
    logs: {
      start: [
        ['INFO', 'returns-intakeFlow: new file in/returns_20261103_0200.csv, 118 rows, bulk insert into RETURNS_STG done'],
        ['ERROR', 'returns-intakeFlow: post action failed, could not move in/returns_20261103_0200.csv to archive: The process cannot access the file because it is being used by another process'],
      ],
      broken: [
        ['INFO', 'returns-intakeFlow: in/returns_20261103_0200.csv picked again, 154 rows, bulk insert into RETURNS_STG done'],
        ['ERROR', 'returns-intakeFlow: post action move to archive failed: the file is being used by another process'],
      ],
      patched: [['INFO', 'returns-intakeFlow: in/returns_{n}.csv loaded and moved to archive']],
      fixed: [
        ['DEBUG', 'returns-intakeFlow: in/returns_{n}.csv present, no .done yet, nothing to do'],
        ['INFO', 'returns-intakeFlow: returns_{n}.done found, csv read, loaded, both moved to archive'],
      ],
    },
    evidence: [
      { title: 'Get-AzStorageFileHandle -ShareName returns -Path in -Recursive', text: 'Path                              ClientIp     OpenTime             SessionId\nin/returns_20261103_0200.csv      10.20.4.31   2026-11-03 01:59:58  ...\n(10.20.4.31 is the warehouse system, 10.20.6.12 is the Mule server)' },
      { title: 'SELECT file_name, COUNT(*) FROM RETURNS_STG GROUP BY file_name', text: 'FILE_NAME                       COUNT(*)\n------------------------------  --------\nreturns_20261103_0200.csv            612\n(the file holds 248 returns at 02:05)' },
      { title: 'The listener in returns-share-intake.xml', text: RETURNS_LISTENER },
    ],
    guide: {
      plain: {
        happened: 'The app that loads customer returns keeps loading the same file again and again.',
        why: 'The warehouse system is still writing the file when the app reads it. The app cannot move the file away afterwards, so the next check reads it again and credits the same returns twice.',
        goal: 'Read the CSV only after the writer has put its .done file.',
      },
      terms: [
        ['File handle', 'A sign on the share that a program has the file open right now.'],
        ['Listener', 'The first step of the flow. It checks a folder on a timer and starts the flow for each file it finds.'],
        ['Post action', 'What the listener does with a file after the flow ends, here a move to the archive folder.'],
        ['Trigger file', 'A tiny second file that the writer creates after it closes the real file. It means the data file is complete.'],
      ],
      tools: [
        { id: 'handles', title: 'Azure file share: open handles on the in folder', relevant: true, text: 'Open handles on share returns\nin/returns_20261103_0200.csv   held by 10.20.4.31   since 01:59:58\n(10.20.4.31 is the warehouse system, 10.20.6.12 is the Mule server)', says: 'The warehouse system still has the file open. The Mule server does not hold it.' },
        { id: 'table', title: 'Database: rows in RETURNS_STG per file', relevant: true, text: 'FILE_NAME                    ROWS\nreturns_20261103_0200.csv     612\nThe file holds 248 returns at 02:05, loaded on several polls', says: 'The same file was loaded many times, so the row count is far above what the file holds.' },
        { id: 'xml', title: 'The listener in returns-share-intake.xml', relevant: true, text: 'file:listener  directory="in"  moveToDirectory="archive"\nfile:matcher   filenamePattern="returns_*.csv"\nfixed-frequency 30000 ms', says: 'The listener reads any csv it sees, with no check that the writer has closed it.' },
        { id: 'runtime', title: 'Runtime Manager: application status', relevant: false, text: 'returns-share-intake   Running   1 worker\nCPU 12%   Memory 41%\nNo restarts in the last 7 days', says: 'The app is healthy. This is not a crash or a memory problem.' },
        { id: 'perm', title: 'Access of the Mule account on the share', relevant: false, text: 'Account svc-mule   read, write, delete on returns\nSMB sign in: ok', says: 'The Mule account may read and delete. The move fails only because the file is open on the other side.' },
        { id: 'net', title: 'Network from the Mule server to the share', relevant: false, text: 'Ping to the share: 3 ms\nPort 445: open\nPacket loss: 0%', says: 'The connection is fine. Reads and writes work.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/returns-share-intake.xml in Anypoint Studio, Configuration XML tab.',
          'Delete the old file:config block. Remove: <file:config name="Returns_Share"> <!-- \\\\${share.account}.file.core.windows.net\\returns, mapped on the Windows runtime --> <file:connection workingDir="${share.returnsRoot}"/> </file:config>',
          'On file:matcher set filenamePattern="returns_*.done". Replace returns_*.csv with returns_*.done',
          'Add a csvPath variable that turns .done into .csv. Add: <set-variable variableName="csvPath" value="#[attributes.path replace /\\.done$/ with \'.csv\']"/>',
          'Add a file:read of vars.csvPath. Add: <file:read config-ref="Returns_Share" path="#[vars.csvPath]" outputMimeType="application/csv"/>',
          'After the load add a file:move of the CSV to archive. Add: <file:move config-ref="Returns_Share" sourcePath="#[vars.csvPath]" targetPath="archive" overwrite="true"/>',
        ],
        template: `[[cfg|<file:config name="Returns_Share"> <!-- \\\\\${share.account}.file.core.windows.net\\returns, mapped on the Windows runtime --> <file:connection workingDir="\${share.returnsRoot}"/> </file:config>]]

<flow name="returns-intakeFlow">
  [[note|]]
  <file:listener config-ref="Returns_Share" directory="in"
      moveToDirectory="archive">
    <scheduling-strategy>
      <fixed-frequency frequency="30000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="[[pat|returns_*.csv]]"/>
  </file:listener>
  [[setvar|]]
  [[read|]]
  <ee:transform doc:name="CSV to Java"/>
  <db:bulk-insert config-ref="Returns_DB">...</db:bulk-insert>
  [[move|]]
</flow>`,
        pass: {
          cfg: ' ',
          note: '<!-- the warehouse system writes returns_x.done after it closes returns_x.csv -->',
          pat: 'returns_*.done',
          setvar: `<set-variable variableName="csvPath" value="#[attributes.path replace /\\.done$/ with '.csv']"/>`,
          read: `<file:read config-ref="Returns_Share" path="#[vars.csvPath]" outputMimeType="application/csv"/>`,
          move: `<file:move config-ref="Returns_Share" sourcePath="#[vars.csvPath]" targetPath="archive" overwrite="true"/>`,
        },
        fields: {
          cfg: { accept: (v) => v === '', note: 'Delete the old file:config block.' },
          note: { accept: (v) => /^<!--[\s\S]*-->$/.test(v), note: 'Add a comment that says the writer creates a .done file after it closes the csv.' },
          pat: { accept: (v) => /^returns_\*\.done$/i.test(v), note: 'On file:matcher set filenamePattern="returns_*.done".' },
          setvar: { accept: (v) => /^<set-variable\b/i.test(v) && /variableName\s*=\s*["']csvPath["']/i.test(v) && /replace/.test(v) && /\.done/.test(v) && /\.csv/.test(v), note: 'Add a csvPath variable that turns .done into .csv.' },
          read: { accept: (v) => /^<file:read\b/i.test(v) && /path\s*=\s*["']#\[vars\.csvPath\]["']/.test(v), note: 'Add a file:read of vars.csvPath.' },
          move: { accept: (v) => /^<file:move\b/i.test(v) && /sourcePath\s*=\s*["']#\[vars\.csvPath\]["']/.test(v) && /targetPath\s*=\s*["']archive["']/i.test(v), note: 'After the load add a file:move of the CSV to archive.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'returns-intakeFlow: in/returns_20261104_0200.csv picked again, 190 rows, bulk insert into RETURNS_STG done'],
          ['ERROR', 'returns-intakeFlow: post action move to archive failed: the file is being used by another process'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Stop the flow, wait until the warehouse system closes the file, delete the rows of that file from RETURNS_STG, then start the flow', ok: true, note: 'With the file closed, the next poll loads it once and the move works. The next batch the warehouse system keeps open repeats the same loop.', log: [['INFO', 'Runtime Manager: flow returns-intakeFlow stopped'], ['INFO', 'DELETE FROM RETURNS_STG WHERE file_name = \'returns_20261103_0200.csv\': 612 rows'], ['INFO', 'Runtime Manager: flow returns-intakeFlow started']] },
        { label: 'Close the warehouse system handle with Close-AzStorageFileHandle', ok: false, note: 'The writer loses its file in the middle of a batch. The warehouse system fails the batch, and the returns it had not yet written are lost.', log: [['WARN', 'Warehouse system: write to returns_20261103_0200.csv failed, handle closed by the server']] },
        { label: 'Restart returns-share-intake', ok: false, note: 'The file is still open on the warehouse side and still in the in folder. The first poll loads it again and the move fails again.', log: [['INFO', 'Application restarted'], ['ERROR', 'returns-intakeFlow: post action move to archive failed: the file is being used by another process']] },
      ],
      relapse: 9,
      back: [['INFO', 'Warehouse system: returns_20261103_0400.csv opened, writing in bursts'], ['ERROR', 'returns-intakeFlow: post action move to archive failed: the file is being used by another process']],
    },
    permanent: {
      file: 'src/main/mule/returns-share-intake.xml',
      where: 'Anypoint Studio: the File listener of returns-intakeFlow, and the warehouse system export settings',
      lang: 'xml',
      before: RETURNS_LISTENER,
      options: [
        {
          label: 'Listen for a .done trigger file that the writer creates after it closes the csv',
          ok: true,
          note: 'The warehouse system writes returns_x.done after it closes returns_x.csv. The listener only matches *.done, so the csv is never read while it is open. The flow reads the csv by name and moves both files. One file per batch, read once.',
          after: `<flow name="returns-intakeFlow">
  <!-- the warehouse system writes returns_x.done after it closes returns_x.csv -->
  <file:listener config-ref="Returns_Share" directory="in"
      moveToDirectory="archive">
    <scheduling-strategy>
      <fixed-frequency frequency="30000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="returns_*.done"/>
  </file:listener>
  <set-variable variableName="csvPath"
      value="#[attributes.path replace /\\.done$/ with '.csv']"/>
  <file:read config-ref="Returns_Share" path="#[vars.csvPath]"
      outputMimeType="application/csv"/>
  <ee:transform doc:name="CSV to Java"/>
  <db:bulk-insert config-ref="Returns_DB">...</db:bulk-insert>
  <file:move config-ref="Returns_Share" sourcePath="#[vars.csvPath]"
      targetPath="archive" overwrite="true"/>
</flow>`,
        },
        {
          label: 'Wait until the size stops changing for 10 seconds before reading',
          ok: false,
          note: 'The warehouse system pauses for minutes between bursts. The size looks stable while the handle is still open, so the file is read early and the move fails as before.',
          after: `<file:listener config-ref="Returns_Share" directory="in"
    moveToDirectory="archive"
    timeBetweenSizeCheck="10" timeBetweenSizeCheckUnit="SECONDS">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="returns_*.csv"/>
</file:listener>`,
        },
        {
          label: 'Use autoDelete="true" in place of the move to archive',
          ok: false,
          note: 'A delete needs the same delete access as a move, and the writer does not share it. The delete fails, the file stays, and you lose the archive copy.',
          after: `<file:listener config-ref="Returns_Share" directory="in"
    autoDelete="true">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="returns_*.csv"/>
</file:listener>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Warehouse system: returns_20261104_0200.csv opened, writing in bursts'],
      ['DEBUG', 'returns-intakeFlow: in/returns_20261104_0200.csv present, no .done yet, nothing to do'],
      ['INFO', 'Warehouse system: returns_20261104_0200.csv closed, returns_20261104_0200.done written'],
      ['INFO', 'returns-intakeFlow: 251 rows loaded once, csv and .done moved to archive'],
    ],
    second: {
      title: 'A batch the writer abandoned never gets a .done file',
      symptom: 'Finance says 87 customers have waited two days for their credit. Nothing fails and nothing is logged as an error.',
      error: 'No error: the csv sits in the in folder and the listener never picks it up',
      log: [
        ['DEBUG', 'returns-intakeFlow: in has returns_20261105_1400.csv, 41 hours old, no .done file'],
        ['INFO', 'Warehouse system: export 20261105_1400 stopped at row 118 after a network reset, no .done written'],
        ['WARN', 'Finance: 87 returns of batch 20261105_1400 are not credited'],
      ],
      causes: [
        { label: 'The listener polls every 30 seconds, which is too slow to see the .done file in time.', ok: false },
        { label: 'The writer creates the .done file before it has closed the csv, so the flow reads a cut file.', ok: false },
        { label: 'The writer stopped in the middle of the batch and never wrote the .done file, so the flow has nothing to trigger on.', ok: true },
        { label: 'The matcher returns_*.done does not match the name of the trigger file.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: a new returns-watchFlow next to returns-intakeFlow, with a Scheduler, a File List and an alert',
      fix: [
        { label: 'Add a scheduled flow that lists in every 30 minutes and alerts on any csv older than 2 hours that has no .done file', ok: true, note: 'A csv with no trigger after 2 hours means the writer stopped. The team gets a message the same morning and asks the warehouse system to send the batch again. The cut file is never loaded.', log: [['WARN', 'returns-watchFlow: returns_20261105_1400.csv is 2 hours old with no .done, alert sent']] },
        { label: 'Load any csv that is older than 2 hours even when the .done file is missing', ok: false, note: 'The cut file holds only part of the batch. The rest is sent again as a new batch, so the first rows are loaded and credited twice.', log: [['INFO', 'returns-intakeFlow: returns_20261105_1400.csv loaded without .done, 118 rows']] },
        { label: 'Poll every 5 seconds in place of every 30 seconds', ok: false, note: 'A faster poll cannot find a file that was never written. The csv still has no trigger.', log: [['DEBUG', 'returns-intakeFlow: poll in, returns_*.done matched 0 files']] },
        { label: 'Go back to the csv matcher with timeBetweenSizeCheck of 10 seconds', ok: false, note: 'That is the first problem again. The size looks stable while the writer pauses, and the file is read while it is open.', log: [['ERROR', 'returns-intakeFlow: post action move to archive failed: the file is being used by another process']] },
      ],
      deployed: [['INFO', 'returns-watchFlow: deployed, checks the in folder every 30 minutes']],
      lesson: 'The trigger file made the normal path safe and made a stuck batch silent, because the flow now waits for a file that may never come. After you add a trigger or a marker, add a check for the day it does not arrive.',
    },
    cause: 'The listener picks the csv while the warehouse system still has it open. Reading is allowed, so the rows load. The move needs delete access, which the writer does not share, so the move fails and the file stays in the folder. Each poll reads it again with more rows and loads them all again.',
    runbook: {
      quick: 'Stop the flow, let the writer close the file, remove the rows that file loaded, and start the flow so it loads the file once.',
      permanent: 'Agree a trigger file with the writer: it writes returns_x.done after it closes returns_x.csv. The listener matches *.done, reads the csv by name, and moves both to archive.',
      where: ['src/main/mule/returns-share-intake.xml: the file:listener matcher and the read of the csv', 'The warehouse system export settings: write the .done file after the csv is closed'],
      prevent: ['Make the load idempotent on file name and row number, so a second read cannot credit twice', 'Alert when the same file is picked more than once'],
    },
  },

  {
    id: 'fileshare-quota-full',
    title: 'The share is full and every write fails',
    severity: 'P1',
    error: 'java.io.IOException: No space left on device (writing /mnt/invoices/ready/INV-58213.pdf)',
    symptom: 'Since 01:10 no invoice reaches the accounting system. Each write to the share fails.',
    story:
      'invoice-share-export writes every Brightmart invoice as a PDF to the ready folder of the invoices file share, where the accounting system picks it up, and a second copy to archive. The share has a quota of 100 GiB. Nobody ever cleaned the archive. At 01:10 the share reached its quota.',
    app: 'invoice-share-export',
    flow: {
      name: 'invoice-exportFlow',
      steps: [
        ['src', 'Scheduler', 'every 15 minutes'],
        ['db', 'Database Select', 'invoices not yet sent'],
        ['ready', 'File Write', 'ready/INV-x.pdf'],
        ['arch', 'File Write', 'archive/INV-x.pdf, kept forever'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every 15 minutes'],
        ['db', 'Database Select', 'invoices not yet sent'],
        ['ready', 'File Write', 'ready/INV-x.pdf'],
        ['arch', 'File Write', 'archive/INV-x.pdf'],
        ['house', 'housekeeping flow', 'nightly: delete archive files older than 30 days'],
      ],
    },
    failAt: 'ready',
    metrics: [
      { id: 'used', label: 'Share used (GiB)', start: 100, broken: 0, patched: 0.5, fixed: -4, max: 150 },
      { id: 'failed', label: 'Invoice writes failed', start: 12, broken: 3, patched: 0, fixed: 0 },
      { id: 'sent', label: 'Invoices delivered tonight', start: 0, broken: 0, patched: 20, fixed: 20 },
    ],
    logs: {
      start: [['ERROR', 'invoice-exportFlow: could not write ready/INV-58213.pdf: No space left on device']],
      broken: [
        ['INFO', 'invoice-exportFlow: 42 invoices to send'],
        ['ERROR', 'invoice-exportFlow: could not write ready/INV-{n}.pdf: No space left on device'],
      ],
      patched: [['INFO', 'invoice-exportFlow: ready/INV-{n}.pdf and archive/INV-{n}.pdf written']],
      fixed: [['INFO', 'invoice-exportFlow: ready/INV-{n}.pdf and archive/INV-{n}.pdf written']],
      deployed: [['INFO', 'archive-housekeepingFlow: 61204 archive files older than 30 days deleted, 74.8 GiB freed']],
    },
    evidence: [
      { title: 'az storage share-rm show --name invoices', text: 'quota (GiB): 100\nshareUsageBytes: 107374182400 (100 GiB)\naccessTier: TransactionOptimized' },
      { title: 'du -sh /mnt/invoices/*', text: '1.2G   /mnt/invoices/ready\n98.8G  /mnt/invoices/archive   (oldest file: 2023-02-01)' },
      { title: 'The flow in invoice-share-export.xml', text: EXPORT_FLOW },
    ],
    guide: {
      plain: {
        happened: 'No invoice reaches the accounting system since 01:10. Every write to the file share fails.',
        why: 'The share has a size limit of 100 GiB and it is full. Each invoice was written twice, and the archive copy was never removed in three years.',
        goal: 'Add a nightly flow that deletes archive files older than 30 days.',
      },
      terms: [
        ['Quota', 'The most data a file share may hold. Here it is 100 GiB.'],
        ['Archive folder', 'The folder where a copy of every invoice PDF is kept after it is sent.'],
        ['Retention', 'How long a file must be kept before it may be deleted. Finance agreed 30 days.'],
        ['Matcher', 'A filter on a file step. It picks files by name, age or type.'],
        ['Housekeeping flow', 'A scheduled flow that only cleans up old files.'],
      ],
      tools: [
        { id: 'quota', title: 'Azure portal: the invoices share', relevant: true, text: 'Share invoices\nQuota: 100 GiB\nUsed: 100 GiB (100%)\nTier: TransactionOptimized', says: 'The share is exactly at its quota, and a full share refuses every write.' },
        { id: 'folders', title: 'Disk usage on the mounted share', relevant: true, text: 'ready      1.2 GB\narchive   98.8 GB\nOldest file in archive: 2023-02-01', says: 'Almost all the space is in the archive folder, and it holds files from three years back.' },
        { id: 'xml', title: 'The flow in invoice-share-export.xml', relevant: true, text: 'invoice-exportFlow, every 15 minutes\nfile:write ready/INV-x.pdf\nfile:write archive/INV-x.pdf\nNo step ever deletes a file', says: 'Every invoice is written twice and nothing removes the archive copy.' },
        { id: 'app', title: 'Runtime Manager: invoice-share-export', relevant: false, text: 'Status: Running\nCPU 9%   Memory 38%\nLast deploy: 11 days ago', says: 'The app is up and healthy. The error comes from the share, not from the app.' },
        { id: 'db', title: 'Finance database: invoices waiting', relevant: false, text: 'Invoices not yet sent: 42\nDatabase connection: ok\nAverage query time: 80 ms', says: 'The database answers well. The invoices wait only because the write fails.' },
        { id: 'key', title: 'Share access: the account key', relevant: false, text: 'SMB sign in: ok\nPermissions: read, write, delete', says: 'Access works. The error is about space, not about rights.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/invoice-share-export.xml in Anypoint Studio, Configuration XML tab.',
          'Add the file:matcher older_than_retention. Replace <file:config name="Invoice_Share"> <file:connection workingDir="/mnt/invoices"/> </file:config> with <file:matcher name="older_than_retention" notUpdatedInTheLast="${archive.retentionDays}" timeUnit="DAYS" directories="EXCLUDE"/>',
          'Name the new flow archive-housekeepingFlow. Replace invoice-exportFlow with archive-housekeepingFlow',
          'Set its cron to 0 0 3 * * ?. Replace 0 0/15 * * * ? with 0 0 3 * * ?',
          'List the archive folder with that matcher. Replace <db:select config-ref="Finance_DB">...</db:select> with <file:list config-ref="Invoice_Share" directoryPath="archive" matcher="older_than_retention"/>',
          'Change file:write to file:delete. Replace write with delete',
          'Delete attributes.path. Replace \'ready/\' ++ payload.invoiceNo ++ \'.pdf\' with attributes.path',
          'Replace the second write with the loop end and a logger. Replace <file:write config-ref="Invoice_Share" path="#[\'archive/\' ++ payload.invoiceNo ++ \'.pdf\' with </foreach> <logger level="INFO" message="#[\'archive files deleted: \' ++ sizeOf(payload)',
          'Delete the left over closing tag. Remove: </foreach>',
        ],
        template: `[[cfg|<file:config name="Invoice_Share"> <file:connection workingDir="/mnt/invoices"/> </file:config>]]

<flow name="[[name|invoice-exportFlow]]">
  <scheduler>
    <scheduling-strategy>
      <cron expression="[[cron|0 0/15 * * * ?]]"/>
    </scheduling-strategy>
  </scheduler>
  [[src|<db:select config-ref="Finance_DB">...</db:select>]]
  <foreach>
    <file:[[op|write]] config-ref="Invoice_Share"
        path="#[[[p1|'ready/' ++ payload.invoiceNo ++ '.pdf']]]"/>
    [[x|<file:write config-ref="Invoice_Share" path="#['archive/' ++ payload.invoiceNo ++ '.pdf']]]"/>
  [[end|</foreach>]]
</flow>`,
        pass: {
          cfg: `<file:matcher name="older_than_retention" notUpdatedInTheLast="\${archive.retentionDays}" timeUnit="DAYS" directories="EXCLUDE"/>`,
          name: 'archive-housekeepingFlow',
          cron: '0 0 3 * * ?',
          src: `<file:list config-ref="Invoice_Share" directoryPath="archive" matcher="older_than_retention"/>`,
          op: 'delete',
          p1: 'attributes.path',
          x: `</foreach> <logger level="INFO" message="#['archive files deleted: ' ++ sizeOf(payload)`,
          end: ' ',
        },
        fields: {
          cfg: { accept: (v) => /^<file:matcher\b/i.test(v) && /name\s*=\s*["']older_than_retention["']/.test(v) && /notUpdatedInTheLast\s*=\s*["'](\$\{[\w.]+\}|[1-9]\d*)["']/.test(v) && /timeUnit\s*=\s*["']DAYS["']/i.test(v), note: 'Add the file:matcher older_than_retention.' },
          name: { accept: (v) => /^[\w-]*housekeeping[\w-]*$/i.test(v), note: 'Name the new flow archive-housekeepingFlow.' },
          cron: { accept: (v) => /^0\s+\d+\s+\d+\s+\*\s+\*\s+\?$/.test(v), note: 'Set its cron to 0 0 3 * * ?.' },
          src: { accept: (v) => /<file:list\b/i.test(v) && /directoryPath\s*=\s*["']archive["']/.test(v) && /matcher\s*=\s*["']older_than_retention["']/.test(v), note: 'List the archive folder with that matcher.' },
          op: { accept: (v) => /^delete$/i.test(v), note: 'Change file:write to file:delete.' },
          p1: { accept: (v) => /^attributes\.path$/.test(v), note: 'Delete attributes.path.' },
          x: { accept: (v) => /<\/foreach>/.test(v) && /<logger\b/i.test(v) && /sizeOf\(payload\)/.test(v), note: 'Replace the second write with the loop end and a logger.' },
          end: { accept: (v) => v === '', note: 'Delete the left over closing tag.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'invoice-exportFlow: could not write ready/INV-58213.pdf: No space left on device'],
          ['WARN', 'Share invoices: still 100 of 100 GiB used, nothing was deleted'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Raise the share quota from 100 to 150 GiB in the portal', ok: true, note: 'The writes work again within a minute. The archive keeps growing by about 1 GiB a week, so the new quota fills up too.', log: [['INFO', 'az storage share-rm update --name invoices --quota 150'], ['INFO', 'invoice-exportFlow: ready/INV-58213.pdf written']] },
        { label: 'Restart invoice-share-export', ok: false, note: 'The share is still full. The first write after the restart fails the same way.', log: [['INFO', 'Application restarted'], ['ERROR', 'invoice-exportFlow: could not write ready/INV-58213.pdf: No space left on device']] },
        { label: 'Delete the whole archive folder in Storage Explorer', ok: false, note: 'It frees the space, and it removes the last 30 days that finance reprints from and the auditors ask for. Nobody agreed to that, and there is no other copy.' },
      ],
      relapse: 10,
      back: [['WARN', 'Share invoices: 150 of 150 GiB used'], ['ERROR', 'invoice-exportFlow: could not write ready/INV-{n}.pdf: No space left on device']],
    },
    permanent: {
      file: 'src/main/mule/invoice-share-export.xml',
      where: 'Anypoint Studio: a new archive-housekeepingFlow next to invoice-exportFlow',
      lang: 'xml',
      before: EXPORT_FLOW,
      options: [
        {
          label: 'Add a nightly housekeeping flow that deletes archive files older than the agreed 30 days',
          ok: true,
          note: 'Finance agreed to keep 30 days on the share, and the PDFs are kept for 7 years in the document system. The matcher selects only files not changed in the last 30 days, so the share stays at about 10 GiB.',
          after: `<file:matcher name="older_than_retention"
    notUpdatedInTheLast="\${archive.retentionDays}" timeUnit="DAYS"
    directories="EXCLUDE"/>

<flow name="archive-housekeepingFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 3 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <file:list config-ref="Invoice_Share" directoryPath="archive"
      matcher="older_than_retention"/>
  <foreach>
    <file:delete config-ref="Invoice_Share" path="#[attributes.path]"/>
  </foreach>
  <logger level="INFO" message="#['archive files deleted: ' ++ sizeOf(payload)]"/>
</flow>`,
        },
        {
          label: 'Compress each PDF with the Compression module before it is written',
          ok: false,
          note: 'PDFs are already compressed, so the zip saves about 5%. The archive still grows without end and the share fills a few weeks later.',
          after: `<foreach>
  <compression:compress>
    <compression:compressor><compression:zip-compressor/></compression:compressor>
  </compression:compress>
  <file:write config-ref="Invoice_Share"
      path="#['ready/' ++ vars.invoiceNo ++ '.pdf.zip']"/>
  <file:write config-ref="Invoice_Share"
      path="#['archive/' ++ vars.invoiceNo ++ '.pdf.zip']"/>
</foreach>`,
        },
        {
          label: 'Wrap the writes in until-successful with 10 retries',
          ok: false,
          note: 'A full share stays full. All 10 retries fail with the same error, and each invoice now takes minutes to fail.',
          after: `<foreach>
  <until-successful maxRetries="10" millisBetweenRetries="30000">
    <file:write config-ref="Invoice_Share"
        path="#['ready/' ++ payload.invoiceNo ++ '.pdf']"/>
  </until-successful>
  <file:write config-ref="Invoice_Share"
      path="#['archive/' ++ payload.invoiceNo ++ '.pdf']"/>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Quarter end: 9800 invoices in one night'],
      ['INFO', 'invoice-exportFlow: all 9800 invoices written, share at 24 of 150 GiB'],
      ['INFO', 'archive-housekeepingFlow: 2210 archive files older than 30 days deleted'],
    ],
    second: {
      title: 'The nightly delete floods the share and invoice writes time out',
      symptom: 'Invoices written between 03:00 and 03:40 fail with a timeout. The share is no longer full.',
      error: 'java.io.IOException: The semaphore timeout period has expired (writing /mnt/invoices/ready/INV-61407.pdf)',
      log: [
        ['INFO', 'archive-housekeepingFlow: deleting file 18400 of 61204, about 160 deletes per second'],
        ['INFO', 'Share invoices: 31 of 150 GiB used'],
        ['WARN', 'Azure Monitor: share invoices ClientThrottlingError 2210 between 03:05 and 03:15'],
        ['ERROR', 'invoice-exportFlow: could not write ready/INV-{n}.pdf: The semaphore timeout period has expired'],
      ],
      causes: [
        { label: 'The housekeeping flow deletes about 61,000 files in one burst and uses up the operations the share allows per second, so the export writes are throttled.', ok: true },
        { label: 'The share is full again because the delete does not free any space.', ok: false },
        { label: 'The retention of 30 days is too short, so files are deleted that the export still needs.', ok: false },
        { label: 'The invoice PDFs grew, and a larger file takes longer than the connection timeout.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: archive-housekeepingFlow, the File List and the For Each',
      fix: [
        { label: 'Raise the share to the Premium tier so the operation limit goes up', ok: false, note: 'The limit is higher and the flow still sends a burst of 160 deletes per second. It only moves the day it fails, and the share costs more every month.', log: [['INFO', 'az storage share-rm update --name invoices --enabled-protocols SMB, tier changed']] },
        { label: 'Wrap the invoice File Write in Until Successful with 10 retries', ok: false, note: 'Every retry is one more operation on a share that is over its limit. The writes time out again and each invoice takes minutes to fail.', log: [['WARN', 'invoice-exportFlow: write of ready/INV-61407.pdf retried 10 times']] },
        { label: 'Delete the old files in Storage Explorer by hand every month', ok: false, note: 'A person sends the same burst of deletes at a time that suits them, and the export still fails in that window. It also depends on someone remembering.' },
        { label: 'Cap each housekeeping run at 2,000 files and run it every 10 minutes through the night', ok: true, note: 'The share sees about 3 deletes per second, far below its limit, and the export writes are not touched. The old backlog is gone in a few hours, and a normal night has about 450 files to delete.', log: [['INFO', 'archive-housekeepingFlow: 2000 files deleted, 59204 left, next run in 10 minutes']] },
      ],
      deployed: [['INFO', 'archive-housekeepingFlow: capped at 2000 files per run, every 10 minutes']],
      lesson: 'The first fix removed 61,204 files in one night, and a delete costs the share an operation like a write does. A cleanup that is small every day never showed this. After you add a cleanup, check how much it deletes on its first run.',
    },
    cause: 'Every invoice was written twice and the archive copy was never removed. Over three years the archive grew to the 100 GiB quota of the share. Azure Files then refuses every write, which the File connector reports as No space left on device.',
    runbook: {
      quick: 'Raise the share quota in the portal or with az storage share-rm update. The writes work again at once.',
      permanent: 'Agree a retention with the business and add a housekeeping flow: a nightly scheduler, file:list on archive with a matcher on notUpdatedInTheLast, and a delete per file. Keep the retention days in properties.',
      where: ['src/main/mule/invoice-share-export.xml: the new flow and the file:matcher', 'src/main/resources/config-prod.yaml: archive.retentionDays', 'Azure portal: the quota of the invoices share'],
      prevent: ['Alert in Azure Monitor when the share passes 80% of its quota', 'Every flow that archives a file also has a rule for when the file is removed'],
    },
  },

  {
    id: 'fileshare-illegal-name',
    title: 'A customer name breaks the file name',
    severity: 'P2',
    error: 'FILE:ILLEGAL_PATH: Illegal char <:> at index 22: ready\\Rocky Ridge Feed: West?_CL-88213.json',
    symptom: 'Every run stops at the same claim. The claims after it in the batch are never written.',
    story:
      'claims-share-export writes each new freight claim for Bayline Carriers as a json file to the claims file share, named after the customer and the claim id. The claims team reads them from there. Since 22:00 every run fails on claim CL-88213. The customer was renamed in the CRM to "Rocky Ridge Feed: West?". 63 claims wait behind it.',
    app: 'claims-share-export',
    flow: {
      name: 'claims-exportFlow',
      steps: [
        ['src', 'Scheduler', 'every 5 minutes'],
        ['db', 'Database Select', 'claims not yet exported'],
        ['each', 'For Each', 'every claim'],
        ['write', 'File Write', 'ready/customerName_claimId.json'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every 5 minutes'],
        ['db', 'Database Select', 'claims not yet exported'],
        ['each', 'For Each', 'every claim'],
        ['name', 'Transform Message', 'safe file name: cleaned, trimmed, capped'],
        ['write', 'File Write', 'ready/claimId_customer.json'],
      ],
    },
    failAt: 'write',
    metrics: [
      { id: 'waiting', label: 'Claims waiting to be written', start: 63, broken: 2, patched: -8, fixed: -8 },
      { id: 'failedRuns', label: 'Failed runs', start: 24, broken: 1, patched: 0, fixed: 0 },
      { id: 'written', label: 'Claim files written tonight', start: 0, broken: 0, patched: 8, fixed: 8 },
    ],
    logs: {
      start: [['ERROR', 'claims-exportFlow: FILE:ILLEGAL_PATH Illegal char <:> at index 22: ready\\Rocky Ridge Feed: West?_CL-88213.json']],
      broken: [
        ['INFO', 'claims-exportFlow: 65 claims to export'],
        ['ERROR', 'claims-exportFlow: FILE:ILLEGAL_PATH Illegal char <:> at index 22, claim CL-88213, run stopped'],
      ],
      patched: [['INFO', 'claims-exportFlow: ready/Bayline Freight_CL-{n}.json written']],
      fixed: [['INFO', 'claims-exportFlow: ready/CL-{n}_Lakeside Grain Co.json written']],
    },
    evidence: [
      { title: 'SELECT claim_id, customer_name FROM CLAIMS WHERE exported = 0', text: 'CLAIM_ID   CUSTOMER_NAME\n---------  -------------------------\nCL-88209   Bayline Freight\nCL-88213   Rocky Ridge Feed: West?\nCL-88214   Lakeside Grain Co.\n... 60 more' },
      { title: 'Characters an Azure file name cannot hold', text: '\\ / : * ? " < > |  and control characters\nno trailing dot or space\na name part of at most 255 characters, a path of at most 2048' },
      { title: 'The write in claims-share-export.xml', text: CLAIM_WRITE },
    ],
    guide: {
      plain: {
        happened: 'The app that writes freight claims as files stops at one claim. The claims behind it are never written.',
        why: 'The file name is built from the customer name. The new name has a colon and a question mark, and a file share does not allow those characters in a name.',
        goal: 'Clean the customer name before it becomes part of a file name.',
      },
      terms: [
        ['Illegal character', 'A character a file name may not contain, such as a colon, a question mark or a star.'],
        ['Customer name', 'Free text typed by a person in the CRM. It can hold anything.'],
        ['Set variable', 'A step that builds a value once and keeps it for the later steps.'],
        ['Regular expression', 'A short pattern that finds characters in text so they can be replaced.'],
        ['On Error Propagate', 'The error handler that stops the whole run when a step fails.'],
      ],
      tools: [
        { id: 'crm', title: 'CRM: the customer behind claim CL-88213', relevant: true, text: 'Customer 40712 was renamed today\nOld name: Rocky Ridge Feed\nNew name: Rocky Ridge Feed: West?', says: 'A person renamed the customer with a colon and a question mark in the name.' },
        { id: 'rules', title: 'Azure Files: rules for file names', relevant: true, text: 'Not allowed: backslash, slash, colon, star, question mark, quote, less than, greater than, pipe\nNo trailing dot or space\nName part up to 255 characters', says: 'The colon and the question mark in the name are on the list of characters the share refuses.' },
        { id: 'xml', title: 'The write in claims-share-export.xml', relevant: true, text: 'foreach over the claims\nfile:write path = ready/ + customerName + _ + claimId + .json\nThe customer name goes into the path as typed', says: 'The name from the CRM is used as it is, so a bad character goes straight into the path.' },
        { id: 'share', title: 'Azure portal: the claims share', relevant: false, text: 'Quota 500 GiB, used 22%\nStatus: available\nFiles in ready: 1,204', says: 'The share has plenty of room and is available. Space is not the problem.' },
        { id: 'app', title: 'Runtime Manager: claims-share-export', relevant: false, text: 'Status: Running, 1 worker\nCPU 7%   Memory 35%\nDatabase connection: ok', says: 'The app and the database are healthy. Only one claim stops the run.' },
        { id: 'perm', title: 'Share access of the app account', relevant: false, text: 'Account svc-claims   read, write on claims\nSMB sign in: ok', says: 'The account can write. Other claims were written without trouble.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/claims-share-export.xml in Anypoint Studio, Configuration XML tab.',
          'Add a fileName variable that replaces characters the share refuses. Add: <set-variable variableName="fileName" value="#[%dw 2.0 var cleaned = (payload.customerName default \'unknown\') replace /[\\\\\\/:*?&quot;&lt;&gt;|\\x00-\\x1F]/ with \'_\'',
          'In the same script drop trailing dots and spaces and cap the length. Add: replace /[. ]+$/ with \'\' var short = if (sizeOf(cleaned) > 80) cleaned[0 to 79] else cleaned',
          'End the script with claim id, cleaned name and .json. Add: --- payload.claimId ++ \'_\' ++ short ++ \'.json\']"/>',
          'Write to ready/ plus vars.fileName. Replace \'ready/\' ++ payload.customerName ++ \'_\' ++ payload.claimId ++ \'.json\' with \'ready/\' ++ vars.fileName',
        ],
        template: `<foreach collection="#[payload]">
  [[sv1|]] [[sv2|]] [[sv3|]]
  <file:write config-ref="Claims_Share"
      path="#[[[p|'ready/' ++ payload.customerName ++ '_' ++ payload.claimId ++ '.json']]]">
    <file:content>#[output application/json --- payload]</file:content>
  </file:write>
</foreach>`,
        pass: {
          sv1: `<set-variable variableName="fileName" value="#[%dw 2.0 var cleaned = (payload.customerName default 'unknown') replace /[\\\\\\/:*?&quot;&lt;&gt;|\\x00-\\x1F]/ with '_'`,
          sv2: `replace /[. ]+$/ with '' var short = if (sizeOf(cleaned) > 80) cleaned[0 to 79] else cleaned`,
          sv3: `--- payload.claimId ++ '_' ++ short ++ '.json']"/>`,
          p: `'ready/' ++ vars.fileName`,
        },
        fields: {
          sv1: { accept: (v) => { const m = v.match(/replace\s*\/\[(.*)\]\/\s*with\s*'_'/); return /^<set-variable\b/i.test(v) && /variableName\s*=\s*["']fileName["']/i.test(v) && !!m && [':', '*', '?', '&quot;', '&lt;', '&gt;', '|'].every((c) => m[1].includes(c)) }, note: 'Add a fileName variable that replaces characters the share refuses.' },
          sv2: { accept: (v) => { const m = v.match(/sizeOf\(cleaned\)\s*>\s*(\d+)/); return /replace\s*\/\[\.\s*\]\+\$\/\s*with\s*''/.test(v) && !!m && Number(m[1]) >= 20 && Number(m[1]) <= 200 }, note: 'In the same script drop trailing dots and spaces and cap the length.' },
          sv3: { accept: (v) => /^---\s*payload\.claimId\s*\+\+\s*'_'\s*\+\+\s*short\s*\+\+\s*'\.json'\]"\/>$/.test(v), note: 'End the script with claim id, cleaned name and .json.' },
          p: { accept: (v) => /^'ready\/'\s*\+\+\s*vars\.fileName$/.test(v), note: 'Write to ready/ plus vars.fileName.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'claims-exportFlow: 65 claims to export'],
          ['ERROR', 'claims-exportFlow: FILE:ILLEGAL_PATH Illegal char in the name of claim CL-88213, run stopped'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask the CRM team to rename the customer to "Rocky Ridge Feed West" and rerun', ok: true, note: 'The claim is written and the 63 behind it follow. The next customer name with a slash, a colon or a question mark stops the run again.', log: [['INFO', 'CRM: customer 40712 renamed to Rocky Ridge Feed West'], ['INFO', 'claims-exportFlow: ready/Rocky Ridge Feed West_CL-88213.json written']] },
        { label: 'Rerun the export from Runtime Manager', ok: false, note: 'The run selects the same claims in the same order and stops at the same name.', log: [['ERROR', 'claims-exportFlow: FILE:ILLEGAL_PATH Illegal char <:> at index 22, claim CL-88213, run stopped']] },
        { label: 'Mark CL-88213 as exported in the database so the run goes past it', ok: false, note: 'The run goes on, and the claim is never sent to the claims team. A freight claim has a deadline, and nobody would know it was skipped.' },
      ],
      relapse: 9,
      back: [['INFO', 'CRM: new customer Brightmart "Express" Wholesale'], ['ERROR', 'claims-exportFlow: FILE:ILLEGAL_PATH Illegal char <"> at index 14, claim CL-88301, run stopped']],
    },
    permanent: {
      file: 'src/main/mule/claims-share-export.xml',
      where: 'Anypoint Studio: the For Each of claims-exportFlow, before the File Write',
      lang: 'xml',
      before: CLAIM_WRITE,
      options: [
        {
          label: 'Build a safe file name: claim id first, illegal characters replaced, no trailing dot or space, capped at 80 characters',
          ok: true,
          note: 'Every character the share refuses becomes an underscore, trailing dots and spaces go, and the name is capped well under 255. The claim id comes first, so the name stays unique and sorts by claim even when two customers clean up to the same text.',
          after: `<foreach collection="#[payload]">
  <set-variable variableName="fileName" value="#[%dw 2.0
var cleaned = (payload.customerName default 'unknown')
    replace /[\\\\\\/:*?&quot;&lt;&gt;|\\x00-\\x1F]/ with '_'
    replace /[. ]+$/ with ''
var short = if (sizeOf(cleaned) > 80) cleaned[0 to 79] else cleaned
---
payload.claimId ++ '_' ++ short ++ '.json']"/>
  <file:write config-ref="Claims_Share" path="#['ready/' ++ vars.fileName]">
    <file:content>#[output application/json --- payload]</file:content>
  </file:write>
</foreach>`,
        },
        {
          label: 'URL encode the customer name with encodeURIComponent',
          ok: false,
          note: 'The colon and question mark become %3A and %3F, but encodeURIComponent leaves * as it is, and * is illegal on the share. Each encoded character also takes three, so long names pass 255.',
          after: `<foreach collection="#[payload]">
  <file:write config-ref="Claims_Share"
      path="#[%dw 2.0
import encodeURIComponent from dw::core::URL
---
'ready/' ++ encodeURIComponent(payload.customerName) ++ '_' ++ payload.claimId ++ '.json']">
    <file:content>#[output application/json --- payload]</file:content>
  </file:write>
</foreach>`,
        },
        {
          label: 'Catch FILE:ILLEGAL_PATH in a try scope with On Error Continue',
          ok: false,
          note: 'The run goes on past the bad claim, and that claim is never written or reported. It is selected again on every run and fails quietly forever.',
          after: `<foreach collection="#[payload]">
  <try>
    <file:write config-ref="Claims_Share"
        path="#['ready/' ++ payload.customerName ++ '_' ++ payload.claimId ++ '.json']">
      <file:content>#[output application/json --- payload]</file:content>
    </file:write>
    <error-handler>
      <on-error-continue type="FILE:ILLEGAL_PATH"/>
    </error-handler>
  </try>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'CRM: new customer Brightmart "Express" Wholesale'],
      ['DEBUG', 'claims-exportFlow: file name for CL-88301 is CL-88301_Brightmart _Express_ Wholesale.json'],
      ['INFO', 'claims-exportFlow: 12 claims written, 0 failed'],
    ],
    second: {
      title: 'The claims tool cannot open files with accents in the name',
      symptom: 'Claims for customers with accented names are written, and then the claims team reports them as missing. Plain names work.',
      error: 'Claims tool: file not found: ready/CL-88420_CafÃ© MÃ¼ller.json',
      log: [
        ['INFO', 'claims-exportFlow: ready/CL-88420_Café Müller.json written'],
        ['ERROR', 'Claims tool: cannot open ready/CL-88420_CafÃ© MÃ¼ller.json, file not found'],
        ['WARN', 'Claims tool: 14 claims with accents in the name were not opened this week'],
      ],
      causes: [
        { label: 'The share refuses the accented letters, so the write fails for those names.', ok: false },
        { label: 'The claim id is cleaned the wrong way, so the name no longer matches the claim.', ok: false },
        { label: 'The name is longer than the claims tool allows.', ok: false },
        { label: 'The claims tool reads the file name as single byte text, so the UTF-8 name it gets does not match the stored one.', ok: true },
      ],
      fixWhere: 'Anypoint Studio: the set-variable fileName of claims-exportFlow, before the File Write',
      fix: [
        { label: 'Set encoding="ISO-8859-1" on the File Write', ok: false, note: 'The encoding applies to the content of the file and not to its name. The name is written as before and the tool still cannot find it.', log: [['ERROR', 'Claims tool: cannot open ready/CL-88421_CafÃ© MÃ¼ller.json, file not found']] },
        { label: 'Build the name from the claim id and a customer text that holds only plain letters, digits, dot, underscore and space, with accents turned into the plain letter', ok: true, note: 'Every tool reads the name the same way. The claim id leads the name, so it stays unique and the team finds it by claim, and the full customer name stays inside the json.', log: [['INFO', 'claims-exportFlow: ready/CL-88420_Cafe Muller.json written']] },
        { label: 'Ask the claims team to set their tool to UTF-8', ok: false, note: 'It is a change in a tool that Brightmart does not own, with no date. Claims go on failing until then, and the next tool has the same limit.' },
        { label: 'Encode the whole file name with Base64', ok: false, note: 'The tool opens the file, and nobody can read the customer from the name. The claims team sorts and searches by that name.', log: [['INFO', 'claims-exportFlow: ready/Q0wtODg0MjA.json written']] },
      ],
      lesson: 'The first fix made every name legal for the share. The share accepts far more than the tools that read from it. Test a file name against the reader and not only the writer, keep plain characters in the name and the full text inside the file.',
    },
    cause: 'The file name is built from free text in the CRM. A customer name with a colon and a question mark gives a path that Windows and Azure Files refuse, so the write fails with FILE:ILLEGAL_PATH. On Error Propagate stops the whole run, and the claim is selected first again on the next run.',
    runbook: {
      quick: 'Have the customer name corrected in the source, then rerun the export.',
      permanent: 'Never use free text as a file name as it is. Put the stable id first, replace the characters \\ / : * ? " < > | and control characters, remove trailing dots and spaces, and cap the length.',
      where: ['src/main/mule/claims-share-export.xml: a set-variable fileName before the file:write', 'Or a shared DataWeave module safeFileName.dwl used by every flow that writes files'],
      prevent: ['Test the export with names that hold every illegal character', 'Keep the customer name inside the file, not only in its name'],
    },
  },

  {
    id: 'fileshare-watermark-skips',
    title: 'Files copied late are skipped by the watermark',
    severity: 'P2',
    error: 'No error: the listener never sees the files',
    symptom: 'Depot 7 sent its delivery confirmations after an outage. The files are on the share, but none was loaded.',
    story:
      'Bayline Carriers depots copy proof of delivery files (pod_*.csv) to the deliveries file share with AzCopy every 15 minutes. pod-share-intake reads them with a watermark on the modified time, so it can leave the files on the share for the depot team. Depot 7 lost its line from 18:00 to 22:00. At 22:05 AzCopy sent its 16 files. They are still not loaded, and 1,900 parcels show as not delivered.',
    app: 'pod-share-intake',
    flow: {
      name: 'pod-intakeFlow',
      steps: [
        ['src', 'File On New or Updated File', 'confirmations/pod_*.csv, watermark on modified time'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'DELIVERY_CONFIRMATIONS'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'File On New or Updated File', 'confirmations/pod_*.csv, no watermark'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'DELIVERY_CONFIRMATIONS'],
        ['move', 'Post action: move', 'to processed/'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'skipped', label: 'Files on the share never loaded', start: 16, broken: 0.25, patched: -4, fixed: -4 },
      { id: 'parcels', label: 'Parcels shown as not delivered', start: 1900, broken: 30, patched: -480, fixed: -480 },
    ],
    logs: {
      start: [['DEBUG', 'pod-intakeFlow: watermark 2026-11-02T22:04:51, 0 new files']],
      broken: [
        ['DEBUG', 'pod-intakeFlow: poll confirmations, 212 files, 0 newer than the watermark'],
        ['INFO', 'Depot 7: AzCopy sent pod_d07_{n}.csv with its last write time from 19:30'],
      ],
      patched: [['INFO', 'pod-intakeFlow: pod_d07_{n}.csv loaded, 120 parcels confirmed']],
      fixed: [['INFO', 'pod-intakeFlow: pod_d07_{n}.csv loaded, 120 parcels confirmed, moved to processed']],
    },
    evidence: [
      { title: 'Get-ChildItem confirmations\\pod_d07_* | Select Name, LastWriteTime', text: 'Name                     LastWriteTime\npod_d07_1800.csv         2026-11-02 18:00:40\npod_d07_1815.csv         2026-11-02 18:15:38\n... 14 more, the last at 21:45\n(all arrived on the share at 22:05)' },
      { title: 'AzCopy job summary, depot 7', text: 'Files transferred: 16\npreserve-smb-info: true (default for Azure Files)\nLast write times kept from the depot server' },
      { title: 'The listener in pod-share-intake.xml', text: POD_LISTENER },
    ],
    guide: {
      plain: {
        happened: 'Depot 7 sent its delivery files after an outage. They are on the share, but none was loaded, and 1,900 parcels show as not delivered.',
        why: 'The listener reads only files with a modified time newer than the last one it saw. The copy tool keeps the old times from the depot, so the late files look old and are skipped without any message.',
        goal: 'Stop using file times and move each loaded file to processed.',
      },
      terms: [
        ['Watermark', 'The newest file time the listener has seen. It reads only files newer than that.'],
        ['Modified time', 'The time a file was last changed. A copy tool can keep the old time.'],
        ['AzCopy', 'A tool that copies files to an Azure file share. The depots run it every 15 minutes.'],
        ['Processed folder', 'A folder where a file is moved after it is loaded, so it is not read twice.'],
      ],
      tools: [
        { id: 'files', title: 'Depot 7 files on the share', relevant: true, text: 'pod_d07_1800.csv   modified 18:00:40\npod_d07_1815.csv   modified 18:15:38\n... 14 more files, the last at 21:45\nAll copied to the share at 22:05', says: 'The files arrived at 22:05, but their times are from 18:00 to 21:45.' },
        { id: 'azcopy', title: 'AzCopy report of depot 7', relevant: true, text: 'Files transferred: 16\npreserve-smb-info: true\nLast write times kept from the depot server', says: 'The copy tool keeps the old times from the depot, so late files look old.' },
        { id: 'xml', title: 'The listener in pod-share-intake.xml', relevant: true, text: 'file:listener  directory="confirmations"\nwatermarkMode="MODIFIED_TIMESTAMP"\nfixed-frequency 60000 ms', says: 'The listener keeps a watermark on the modified time.' },
        { id: 'app', title: 'Runtime Manager: pod-share-intake', relevant: false, text: 'Status: Running\nCPU 5%   Memory 30%\nLast poll 22:07: 0 new files', says: 'The app runs and polls on time. It finds nothing new to read.' },
        { id: 'db', title: 'Database: DELIVERY_CONFIRMATIONS', relevant: false, text: 'Connection: ok\nInserts from depots 1 to 6: normal\nInserts from depot 7 after 18:00: none', says: 'The database is fine. It gets nothing from depot 7 because the files never reach it.' },
        { id: 'quota', title: 'Azure portal: the deliveries share', relevant: false, text: 'Quota 200 GiB, used 31%\nStatus: available\nFiles in confirmations: 212', says: 'The share has room and answers. All 212 files are there.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/pod-share-intake.xml in Anypoint Studio, Configuration XML tab.',
          'On file:listener set watermarkMode="DISABLED". Replace watermarkMode="MODIFIED_TIMESTAMP" with watermarkMode="DISABLED"',
          'Add moveToDirectory="processed". Add: moveToDirectory="processed" renameTo="#[attributes.fileName]"',
        ],
        template: `<file:listener config-ref="Delivery_Share" directory="confirmations"
    [[wm|watermarkMode="MODIFIED_TIMESTAMP"]][[mv|]]>
  <scheduling-strategy>
    <fixed-frequency frequency="[[freq|60000]]"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="pod_*.csv"/>
</file:listener>`,
        pass: {
          wm: 'watermarkMode="DISABLED"',
          mv: ' moveToDirectory="processed" renameTo="#[attributes.fileName]"',
        },
        fields: {
          wm: { accept: (v) => /^watermarkMode\s*=\s*["']DISABLED["']$/i.test(v), note: 'On file:listener set watermarkMode="DISABLED".' },
          mv: { accept: (v) => /moveToDirectory\s*=\s*["']processed["']/i.test(v), note: 'Add moveToDirectory="processed".' },
          freq: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 5000, note: 'The poll every minute is fine. A very short poll would list the folder too often.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'pod-intakeFlow: poll confirmations, 212 files, 0 newer than the watermark'],
          ['INFO', 'Depot 7: pod_d07_1800.csv to pod_d07_2145.csv are still not loaded'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Set the last write time of the 16 depot 7 files to now', ok: true, note: 'The files are newer than the watermark, so the next poll loads them. The next depot outage leaves files with old times again.', log: [['INFO', 'PS> Get-ChildItem pod_d07_* | ForEach-Object { $_.LastWriteTime = Get-Date }'], ['INFO', 'pod-intakeFlow: 16 files newer than the watermark']] },
        { label: 'Restart pod-share-intake', ok: false, note: 'The watermark is kept in a persistent object store and survives the restart. The listener still skips the files.', log: [['INFO', 'Application restarted'], ['DEBUG', 'pod-intakeFlow: watermark 2026-11-02T22:04:51 restored, 0 new files']] },
        { label: 'Poll every 10 seconds in place of every minute', ok: false, note: 'More polls compare the same old times with the same watermark. The files are still older and still skipped.' },
      ],
      relapse: 8,
      back: [['WARN', 'Depot 3: line back after 2 hours, AzCopy sends 8 files with their old times'], ['DEBUG', 'pod-intakeFlow: poll confirmations, 220 files, 0 newer than the watermark']],
    },
    permanent: {
      file: 'src/main/mule/pod-share-intake.xml',
      where: 'Anypoint Studio: the File listener of pod-intakeFlow, Advanced tab',
      lang: 'xml',
      before: POD_LISTENER,
      options: [
        {
          label: 'Turn the watermark off and move each file to processed after the load',
          ok: true,
          note: 'Without a watermark the listener takes every file in the folder, whatever its time. Moving it to processed keeps it from being read again, and the depot team still finds every file on the share, in processed.',
          after: `<file:listener config-ref="Delivery_Share" directory="confirmations"
    watermarkMode="DISABLED" moveToDirectory="processed"
    renameTo="#[attributes.fileName]">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="pod_*.csv"/>
</file:listener>`,
        },
        {
          label: 'Change the watermark to the created time',
          ok: false,
          note: 'AzCopy with preserve-smb-info keeps the created time from the depot server too. The files still look four hours old and stay skipped.',
          after: `<file:listener config-ref="Delivery_Share" directory="confirmations"
    watermarkMode="CREATED_TIMESTAMP">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="pod_*.csv"/>
</file:listener>`,
        },
        {
          label: 'Keep the watermark and add an idempotent message validator on the file name',
          ok: false,
          note: 'The validator stops a file from being loaded twice. It cannot make the listener pick a file the watermark already skipped.',
          after: `<file:listener config-ref="Delivery_Share" directory="confirmations"
    watermarkMode="MODIFIED_TIMESTAMP">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="pod_*.csv"/>
</file:listener>
<idempotent-message-validator idExpression="#[attributes.fileName]"
    objectStore="pod-files"/>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Depot 3: line back after 2 hours, AzCopy sends 8 files with their old times'],
      ['INFO', 'pod-intakeFlow: 8 files in confirmations, all read'],
      ['INFO', 'pod-intakeFlow: 940 parcels confirmed, 8 files moved to processed'],
    ],
    second: {
      title: 'A depot sends the same file name again and the move to processed fails',
      symptom: 'Depot 3 corrected a confirmation file and sent it under the same name. The file is loaded again every minute and its parcels are confirmed over and over.',
      error: 'FILE:FILE_ALREADY_EXISTS: processed/pod_d03_0900.csv already exists',
      log: [
        ['INFO', 'pod-intakeFlow: pod_d03_0900.csv loaded, 118 parcels confirmed'],
        ['ERROR', 'pod-intakeFlow: post action move to processed failed: FILE:FILE_ALREADY_EXISTS processed/pod_d03_0900.csv'],
        ['INFO', 'pod-intakeFlow: pod_d03_0900.csv picked again, 118 parcels confirmed'],
      ],
      causes: [
        { label: 'The watermark skips the file again because its time is old.', ok: false },
        { label: 'The depot sent a corrected file under a name that processed already holds, so the move is refused and the file stays in confirmations.', ok: true },
        { label: 'The share is full, so the move cannot write the file.', ok: false },
        { label: 'The listener has no delete access, so every move fails.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: the renameTo of the File listener in pod-intakeFlow',
      fix: [
        { label: 'Set autoDelete="true" in place of the move', ok: false, note: 'The depot team looks for its files in processed as proof of what was loaded. A delete removes that proof and the corrected file still loads without a trace.', log: [['INFO', 'pod-intakeFlow: pod_d03_0900.csv loaded and deleted']] },
        { label: 'Add an Idempotent Message Validator on the file name', ok: false, note: 'The corrected file has the same name as the first one, so the validator skips it. The corrections are never loaded and the move error is gone only because nothing runs.', log: [['INFO', 'pod-intakeFlow: pod_d03_0900.csv already loaded, skipped by the idempotent validator']] },
        { label: 'Set renameTo on the File listener to the load time followed by the file name', ok: true, note: 'A name with the load time in front is new every time, so the move always works. Processed keeps every version, and a corrected file is loaded once as a new file.', log: [['INFO', 'pod-intakeFlow: pod_d03_0900.csv loaded, moved to processed/20261103T090512_pod_d03_0900.csv']] },
        { label: 'Delete the older copy in processed by hand every morning', ok: false, note: 'It depends on a person, and a corrected file that arrives before the morning fails in the same way. The depot team loses the first version too.' },
      ],
      deployed: [['INFO', 'pod-intakeFlow: files are moved to processed with the load time in the name']],
      lesson: 'With the watermark off, the folder and the file name are the only memory the flow has. A name that a sender can reuse needs a time or an id in it, or the second file with that name collides. Ask what happens when a name comes again.',
    },
    cause: 'The listener keeps the newest modified time it has seen and only reads files newer than that. AzCopy keeps the times from the depot server, so files that arrive late carry times from hours ago. They are older than the watermark and the listener skips them without a word.',
    runbook: {
      quick: 'Set the last write time of the late files to now, so they pass the watermark on the next poll.',
      permanent: 'Do not rely on file times you do not control. Set watermarkMode="DISABLED" and mark each file as done by moving it to a processed folder after the load.',
      where: ['src/main/mule/pod-share-intake.xml: watermarkMode and moveToDirectory on the file:listener'],
      prevent: ['Compare the files each depot sent with the files loaded once a night', 'Alert when a depot sends nothing for two hours in its working day'],
    },
  },

  {
    id: 'fileshare-mount-lost',
    title: 'Writes land on the local disk after a reboot',
    severity: 'P2',
    error: 'No error: the writes succeed, on the wrong disk',
    symptom: 'The stores got no new prices this morning. Mule says every price file was written.',
    story:
      'price-share-export runs on a Linux VM and writes one price file per store to the prices file share, mounted at /mnt/prices. The store systems read their file at 05:00. The VM was patched and rebooted at 00:50. The mount failed because the network was not ready yet. At 01:30 the flow wrote 48 price files, all with success, and the stores found nothing new.',
    app: 'price-share-export',
    flow: {
      name: 'price-exportFlow',
      steps: [
        ['src', 'Scheduler', 'every day at 01:30'],
        ['db', 'Database Select', 'prices of the day per store'],
        ['csv', 'Transform Message', 'Java to CSV'],
        ['write', 'File Write', 'store-prices/prices_store.csv, creates the folder'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every day at 01:30'],
        ['check', 'File Read', '.share-online marker, fails when the share is not mounted'],
        ['db', 'Database Select', 'prices of the day per store'],
        ['csv', 'Transform Message', 'Java to CSV'],
        ['write', 'File Write', 'no parent folder creation'],
      ],
      handlerAfter: ['On Error Propagate', 'FILE:ILLEGAL_PATH: alert, share not mounted'],
    },
    failAt: 'write',
    metrics: [
      { id: 'local', label: 'Price files on the local disk by mistake', start: 48, broken: 2, patched: -12, fixed: 0 },
      { id: 'stores', label: 'Stores with today\'s prices', start: 0, broken: 0, patched: 12, fixed: 12, max: 48 },
      { id: 'alerts', label: 'Share offline alerts', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [
        ['WARN', 'systemd: mnt-prices.mount failed, mount error(101): Network is unreachable'],
        ['INFO', 'price-exportFlow: store-prices/prices_0001.csv written'],
      ],
      broken: [
        ['INFO', 'price-exportFlow: store-prices/prices_{n}.csv written'],
        ['WARN', 'Store systems: no new price file in store-prices since yesterday'],
      ],
      patched: [['INFO', 'price-exportFlow: store-prices/prices_{n}.csv copied to the share']],
      fixed: [['INFO', 'price-exportFlow: share online, store-prices/prices_{n}.csv written']],
    },
    evidence: [
      { title: 'findmnt /mnt/prices', text: '(no output: nothing is mounted at /mnt/prices)\n\n$ ls /mnt/prices/store-prices | wc -l\n48   (on the VM root disk)' },
      { title: '/etc/fstab', text: '//${share.account}.file.core.windows.net/prices /mnt/prices cifs credentials=/etc/smbcredentials/prices.cred,vers=3.1.1,serverino 0 0' },
      { title: 'The flow in price-share-export.xml', text: PRICE_WRITE },
    ],
    guide: {
      plain: {
        happened: 'The stores got no new prices this morning, but the app says every price file was written.',
        why: 'After a reboot the share was not mounted. The app wrote the 48 files into an empty folder on the local disk of the server, where the stores never look.',
        goal: 'Check that the share is mounted before writing.',
      },
      terms: [
        ['Mount', 'Connecting a file share to a folder path on the server, here /mnt/prices.'],
        ['Marker file', 'A small file that lives only on the share. If the app can read it, the share is mounted.'],
        ['fstab', 'The Linux file that lists the shares to mount when the server starts.'],
        ['Automount', 'The server mounts the share the first time something uses it, so it waits until the network is ready.'],
        ['createParentDirectories', 'A write setting that builds missing folders. On a missing mount it builds them on the wrong disk.'],
      ],
      tools: [
        { id: 'findmnt', title: 'On the VM: is the share mounted?', relevant: true, text: 'findmnt /mnt/prices   gives nothing\ndf /mnt/prices        shows the root disk of the VM\n48 price files in /mnt/prices/store-prices', says: 'Nothing is mounted at /mnt/prices, and the 48 files sit on the local disk.' },
        { id: 'boot', title: 'System log at the reboot', relevant: true, text: '00:50 systemd: mnt-prices.mount failed\nmount error(101): Network is unreachable\n01:30 price-exportFlow: 48 files written', says: 'The mount failed at boot because the network was not ready yet, and the export ran anyway.' },
        { id: 'fstab', title: 'The mount line and the write in the flow', relevant: true, text: 'fstab: cifs, vers=3.1.1, serverino, 0 0\nNo _netdev and no automount option\nfile:write builds the parent folders on any disk', says: 'The mount does not wait for the network, and the write builds the folder even when the share is missing.' },
        { id: 'share', title: 'Azure portal: the prices share', relevant: false, text: 'Status: available\nUsed: 1.1 GiB of 100 GiB\nLast write: yesterday 04:31', says: 'The share is healthy, but nothing new was written to it today.' },
        { id: 'db', title: 'Database: prices of the day', relevant: false, text: 'Prices for 48 stores: present\nQuery time: 210 ms', says: 'The prices exist. The data side is fine.' },
        { id: 'net', title: 'Network of the VM now', relevant: false, text: 'DNS for the storage account: ok\nPort 445: open\nLatency: 4 ms', says: 'The network works now. It was only late at boot time.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/price-share-export.xml in Anypoint Studio, Configuration XML tab.',
          'Before the write add a file:read of .share-online. Add: <!-- this file exists only on the share, never on the local disk --> <file:read config-ref="Price_Share" path=".share-online" target="marker"/>',
          'On file:write set createParentDirectories="false". Add: createParentDirectories="false"',
          'Add an error handler that calls send-share-offline-alert. Add: <error-handler> <on-error-propagate type="FILE:ILLEGAL_PATH, FILE:FILE_DOESNT_EXIST"> <flow-ref name="send-share-offline-alert"/> </on-error-propagate> </error-handler>',
        ],
        template: `[[fstab|]]
<file:config name="Price_Share">
  <file:connection workingDir="/mnt/prices"/>
</file:config>

<flow name="price-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 30 4 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  [[marker|]]
  <db:select config-ref="Pricing_DB">...</db:select>
  <file:write config-ref="Price_Share"[[cp|]]
      path="#['store-prices/prices_' ++ vars.storeId ++ '.csv']"/>
  [[eh|]]
</flow>`,
        pass: {
          fstab: '<!-- /etc/fstab: ... cifs credentials=...,vers=3.1.1,_netdev,nofail,x-systemd.automount 0 0 -->',
          marker: '<!-- this file exists only on the share, never on the local disk --> <file:read config-ref="Price_Share" path=".share-online" target="marker"/>',
          cp: ' createParentDirectories="false"',
          eh: '<error-handler> <on-error-propagate type="FILE:ILLEGAL_PATH, FILE:FILE_DOESNT_EXIST"> <flow-ref name="send-share-offline-alert"/> </on-error-propagate> </error-handler>',
        },
        fields: {
          fstab: { accept: (v) => /_netdev/.test(v) && /x-systemd\.automount/.test(v), note: 'The mount line must wait for the network: add _netdev and x-systemd.automount to the options.' },
          marker: { accept: (v) => /<file:read\b/i.test(v) && /path\s*=\s*["']\.share-online["']/.test(v), note: 'Before the write add a file:read of .share-online.' },
          cp: { accept: (v) => /createParentDirectories\s*=\s*["']false["']/i.test(v), note: 'On file:write set createParentDirectories="false".' },
          eh: { accept: (v) => /<error-handler>/i.test(v) && /on-error-propagate[^>]*FILE:ILLEGAL_PATH/i.test(v) && /<flow-ref\b/i.test(v), note: 'Add an error handler that calls send-share-offline-alert.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'price-exportFlow: store-prices/prices_0001.csv written'],
          ['WARN', 'Store systems: no new price file in store-prices since yesterday'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Move the 48 files off /mnt/prices, mount the share, copy them onto it and tell the stores to reload', ok: true, note: 'The stores get today\'s prices. The next reboot where the mount fails writes to the local disk again.', log: [['INFO', '$ mv /mnt/prices/store-prices /tmp/store-prices && mount /mnt/prices'], ['INFO', '$ cp /tmp/store-prices/* /mnt/prices/store-prices/']] },
        { label: 'Run mount -a', ok: false, note: 'The share mounts on top of the folder and hides the 48 files under it. New writes go to the share, but today\'s files stay on the local disk where nobody can see them.', log: [['INFO', '$ mount -a'], ['WARN', 'Store systems: still yesterday\'s prices in store-prices']] },
        { label: 'Restart price-share-export and run the export again', ok: false, note: 'Nothing is mounted yet. The rerun writes 48 more files to the local disk and reports success again.', log: [['INFO', 'Application restarted'], ['INFO', 'price-exportFlow: store-prices/prices_0001.csv written']] },
      ],
      relapse: 9,
      back: [['WARN', 'VM rebooted for patches, mnt-prices.mount failed again'], ['INFO', 'price-exportFlow: store-prices/prices_0001.csv written (local disk)']],
    },
    permanent: {
      file: 'src/main/mule/price-share-export.xml',
      where: 'Anypoint Studio: price-exportFlow and its File Write, plus the mount options in /etc/fstab',
      lang: 'xml',
      before: PRICE_WRITE,
      options: [
        {
          label: 'Check a marker file on the share first, stop creating folders, and mount with _netdev and systemd automount',
          ok: true,
          note: 'The .share-online file exists only on the share. When the share is not mounted the read fails with FILE:ILLEGAL_PATH and the run stops with an alert, and createParentDirectories false means a write can never build the folder on the local disk. _netdev and x-systemd.automount make the mount wait for the network.',
          after: `<!-- /etc/fstab: ... cifs credentials=...,vers=3.1.1,_netdev,nofail,x-systemd.automount 0 0 -->
<file:config name="Price_Share">
  <file:connection workingDir="/mnt/prices"/>
</file:config>

<flow name="price-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 30 4 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <!-- this file exists only on the share, never on the local disk -->
  <file:read config-ref="Price_Share" path=".share-online" target="marker"/>
  <db:select config-ref="Pricing_DB">...</db:select>
  <file:write config-ref="Price_Share" createParentDirectories="false"
      path="#['store-prices/prices_' ++ vars.storeId ++ '.csv']"/>
  <error-handler>
    <on-error-propagate type="FILE:ILLEGAL_PATH, FILE:FILE_DOESNT_EXIST">
      <flow-ref name="send-share-offline-alert"/>
    </on-error-propagate>
  </error-handler>
</flow>`,
        },
        {
          label: 'Add reconnect-forever to the File connection',
          ok: false,
          note: 'Nothing fails, so nothing reconnects. To the File connector /mnt/prices is a folder like any other, and the writes to the local disk succeed.',
          after: `<file:config name="Price_Share">
  <file:connection workingDir="/mnt/prices">
    <reconnection>
      <reconnect-forever frequency="30000"/>
    </reconnection>
  </file:connection>
</file:config>

<flow name="price-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 30 4 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Pricing_DB">...</db:select>
  <file:write config-ref="Price_Share"
      path="#['store-prices/prices_' ++ vars.storeId ++ '.csv']"/>
</flow>`,
        },
        {
          label: 'Write with mode="CREATE_NEW"',
          ok: false,
          note: 'CREATE_NEW only refuses to overwrite a file that exists. The local folder is empty after the reboot, so every write succeeds there, and on a normal day the write fails because yesterday\'s file is on the share.',
          after: `<file:config name="Price_Share">
  <file:connection workingDir="/mnt/prices"/>
</file:config>

<flow name="price-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 30 4 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Pricing_DB">...</db:select>
  <file:write config-ref="Price_Share" mode="CREATE_NEW"
      path="#['store-prices/prices_' ++ vars.storeId ++ '.csv']"/>
</flow>`,
        },
      ],
    },
    retest: [
      ['WARN', 'VM rebooted for patches, the network is slow to come up'],
      ['ERROR', 'price-exportFlow: FILE:ILLEGAL_PATH .share-online not found under /mnt/prices, run stopped, alert sent'],
      ['INFO', 'systemd: mnt-prices.automount, share mounted on first access'],
      ['INFO', 'price-exportFlow: rerun at 04:40, share online, 48 price files written to the share'],
    ],
    second: {
      title: 'The run stops when the share is missing and nothing runs it again',
      symptom: 'The alert went out and the share mounted at 04:36, but the stores still have yesterday prices at 05:00. Nobody started the export again.',
      error: 'No error: the export ran once, stopped at the marker check and did not run again',
      log: [
        ['ERROR', 'price-exportFlow: FILE:ILLEGAL_PATH .share-online not found under /mnt/prices, run stopped, alert sent'],
        ['INFO', 'systemd: mnt-prices.automount, share mounted at 04:36'],
        ['INFO', 'Scheduler: price-exportFlow next run 2026-11-05 01:30'],
        ['WARN', 'Store systems: no price file for 2026-11-04 at 05:00, newest is from 2026-11-03'],
      ],
      causes: [
        { label: 'The automount did not work, so the share is still not mounted.', ok: false },
        { label: 'The share is mounted but the marker check still fails on every run.', ok: false },
        { label: 'The alert did not reach the team, so nobody knew.', ok: false },
        { label: 'The flow runs once a day, so after a stopped run nothing builds the prices when the share is back.', ok: true },
      ],
      fixWhere: 'Anypoint Studio: the cron expression of price-exportFlow, and a check that skips the run when prices of the day exist',
      fix: [
        { label: 'Wrap the marker File Read in Until Successful with 10 retries, 30 seconds apart', ok: false, note: 'It waits 5 minutes at most. The share took 6 minutes to come back, and a longer outage still ends the run with no prices. The run also holds its thread while it waits.', log: [['ERROR', 'price-exportFlow: marker read failed after 10 retries, run stopped, alert sent']] },
        { label: 'Run the flow at 01:30, 04:40 and 04:50, and skip a run when a price file of the day is already on the share', ok: true, note: 'The first run that finds the share online writes the prices, and the later runs see the files and stop. A share that comes back late still gets its prices before the 05:00 pickup.', log: [['INFO', 'price-exportFlow: 04:40 share online, 48 price files written'], ['DEBUG', 'price-exportFlow: 04:50 prices of the day exist, run skipped']] },
        { label: 'Add reconnect-forever to the File connection', ok: false, note: 'The marker read fails with a missing path. That is not a connection error, so nothing reconnects and the run still ends.' },
        { label: 'Ask the stores to pull the price file at 06:00 in place of 05:00', ok: false, note: 'It moves the deadline and does not fix the cause. Stores open at 05:30, and a share that is still down at 06:00 gives the same result.' },
      ],
      deployed: [['INFO', 'price-exportFlow: scheduled at 01:30, 04:40 and 04:50, skips when prices of the day exist']],
      lesson: 'The marker check made the run safe by stopping it, and a stopped run only helps if something starts it again. A guard that stops a once a day job needs a second chance before the deadline.',
    },
    cause: 'The mount failed at boot, so /mnt/prices was an empty folder on the root disk. The File connector cannot tell a mount point from a folder. createParentDirectories made the store-prices folder there and every write succeeded on the local disk, where the stores never look.',
    runbook: {
      quick: 'Move the files off the mount point, mount the share, copy the files onto it and have the stores reload.',
      permanent: 'Make the flow prove the share is there: read a marker file that exists only on the share, set createParentDirectories="false" on the write, and alert on FILE:ILLEGAL_PATH. On the VM, mount with _netdev, nofail and x-systemd.automount.',
      where: ['src/main/mule/price-share-export.xml: the marker read, the file:write and the error handler', '/etc/fstab on the Mule VM: the mount options of /mnt/prices'],
      prevent: ['Monitor the mount itself (findmnt) on every Mule VM that uses a share', 'Have the stores report the date of the price file they loaded'],
    },
  },

  {
    id: 'fileshare-listing-slow',
    title: 'Polling a folder with 212,000 files takes 95 seconds',
    severity: 'P2',
    error: 'No error: each poll takes longer than its 10 second frequency',
    symptom: 'Web orders reach the warehouse 14 minutes late and the delay grows through the day. The app is up and logs no error.',
    story:
      'The Brightmart web shop writes one order_*.xml file per order to the in folder of the orders file share. order-share-intake polls the folder every 10 seconds with a watermark on the modified time and loads each new order into ORDERS_STG. Nobody ever moved the old files, and after 14 months the folder holds 212,000 of them. Listing the folder over SMB now takes 95 seconds. The listener cannot start a new poll while one is running, so each new order waits for the next listing.',
    app: 'order-share-intake',
    flow: {
      name: 'order-intakeFlow',
      steps: [
        ['src', 'File On New or Updated File', 'in/order_*.xml, every 10 s, watermark on modified time'],
        ['read', 'Transform Message', 'XML to Java'],
        ['db', 'Database Insert', 'ORDERS_STG'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'File On New or Updated File', 'in/order_*.xml, every 10 s, no watermark, move to processed'],
        ['read', 'Transform Message', 'XML to Java'],
        ['db', 'Database Insert', 'ORDERS_STG'],
        ['house', 'order-archiveFlow', 'nightly: move processed files older than a day into archive/yyyy-MM'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'lag', label: 'Minutes from order file to the warehouse', start: 14, broken: 1, patched: -3, fixed: -3 },
      { id: 'listing', label: 'Seconds to list the in folder', start: 95, broken: 3, patched: -30, fixed: -30 },
      { id: 'waiting', label: 'Orders waiting in the in folder', start: 1800, broken: 120, patched: -600, fixed: -600 },
    ],
    logs: {
      start: [['DEBUG', 'order-intakeFlow: poll in, 211906 entries listed in 94.8 s, 61 newer than the watermark']],
      broken: [
        ['DEBUG', 'order-intakeFlow: poll in, {n} entries listed in 96.1 s, 74 newer than the watermark'],
        ['WARN', 'Warehouse system: order_{n}.xml was written 15 minutes ago and is not in the pick queue'],
      ],
      patched: [['INFO', 'order-intakeFlow: order_{n}.xml loaded, 9 entries listed in 0.2 s']],
      fixed: [['INFO', 'order-intakeFlow: order_{n}.xml loaded and moved to processed, 12 entries listed in 0.2 s']],
      deployed: [['INFO', 'order-archiveFlow: 211840 files moved from processed to archive/2026-10']],
    },
    evidence: [
      { title: 'Measure-Command { Get-ChildItem in | Out-Null }', text: 'Days              : 0\nMinutes           : 1\nSeconds           : 34\n(in holds 211,906 files, oldest order_20250902_000117.xml)' },
      { title: 'Warehouse view: orders by age in the pick queue', text: 'AGE_MIN   ORDERS\n-------   ------\n0 to 5       112\n6 to 10      240\n11 to 15     388\nover 15      1060' },
      { title: 'The listener in order-share-intake.xml', text: ORDER_LISTENER },
    ],
    guide: {
      plain: {
        happened: 'Web orders reach the warehouse 14 minutes late, and the delay grows through the day. The app is up and logs no error.',
        why: 'The in folder holds 212,000 old order files. Listing it takes 95 seconds, and the listener cannot start a new check while one is still running.',
        goal: 'Keep the in folder small and archive old files each night.',
      },
      terms: [
        ['Listing', 'Asking the share for the names of all files in a folder. A huge folder makes this slow.'],
        ['Poll', 'One check of the folder by the listener.'],
        ['Watermark', 'The newest file time the listener has seen. It reads only newer files.'],
        ['Processed folder', 'A folder where a file goes after it is loaded, so the listened folder stays small.'],
        ['Archive', 'A long term folder for old files. Here there is one folder per month.'],
      ],
      tools: [
        { id: 'listing', title: 'Time to list the in folder', relevant: true, text: 'Listing in: 1 min 34 s\nFiles in the folder: 211,906\nOldest file: order_20250902_000117.xml', says: 'The folder is huge, and one listing takes more than a minute and a half.' },
        { id: 'queue', title: 'Warehouse view: age of orders in the pick queue', relevant: true, text: 'Age in minutes   Orders\n0 to 5            112\n6 to 10           240\n11 to 15          388\nover 15          1060', says: 'Most orders wait more than 10 minutes. The delay is real and it grows.' },
        { id: 'xml', title: 'The listener in order-share-intake.xml', relevant: true, text: 'file:listener  directory="in"\nwatermarkMode="MODIFIED_TIMESTAMP"\nfixed-frequency 10000 ms\nNo moveToDirectory, no archive step', says: 'Nothing moves a loaded file out of in, so the folder only grows.' },
        { id: 'db', title: 'Database: ORDERS_STG', relevant: false, text: 'Connection: ok\nInsert time: 15 ms per order\nLocks: none', says: 'The database inserts fast. It waits for files, not the other way round.' },
        { id: 'app', title: 'Runtime Manager: order-share-intake', relevant: false, text: 'Status: Running\nCPU 6%   Memory 40%\nNo errors in the last 24 hours', says: 'The app is idle most of the time. It is not short of CPU or memory.' },
        { id: 'quota', title: 'Azure portal: the orders share', relevant: false, text: 'Quota 100 GiB, used 12%\nStatus: available', says: 'There is plenty of space. The number of files is the problem, not the bytes.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/order-share-intake.xml in Anypoint Studio, Configuration XML tab.',
          'Add the file:matcher older_than_a_day. Replace <file:config name="Orders_Share"> <!-- the orders file share, mapped on the Windows runtime --> <file:connection workingDir="${share.ordersRoot}"/> </file:config> with <file:matcher name="older_than_a_day" notUpdatedInTheLast="1" timeUnit="DAYS" directories="EXCLUDE"/>',
          'On file:listener turn the watermark off and move files to processed. Replace watermarkMode="MODIFIED_TIMESTAMP" with watermarkMode="DISABLED" moveToDirectory="processed"',
          'Add order-archiveFlow with a nightly list of processed. Add: <flow name="order-archiveFlow"> <scheduler> <scheduling-strategy> <cron expression="0 0 3 * * ?"/> </scheduling-strategy> </scheduler> <file:list config-ref="Orders_Share" directoryPath="processed" matcher="older_than_a_day"/>',
          'Move each listed file to a monthly archive folder. Add: <foreach> <file:move config-ref="Orders_Share" sourcePath="#[attributes.path]" targetPath="#[\'archive/\' ++ (attributes.lastModifiedTime as String {format: \'yyyy-MM\'})]" createParentDirectories="true"/> </foreach> </flow>',
        ],
        template: `[[cfg|<file:config name="Orders_Share"> <!-- the orders file share, mapped on the Windows runtime --> <file:connection workingDir="\${share.ordersRoot}"/> </file:config>]]

<flow name="order-intakeFlow">
  <file:listener config-ref="Orders_Share" directory="in"
      [[wm|watermarkMode="MODIFIED_TIMESTAMP"]]>
    <scheduling-strategy>
      <fixed-frequency frequency="10000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="order_*.xml"/>
  </file:listener>
  <ee:transform doc:name="XML to Java"/>
  <db:insert config-ref="Orders_DB">...</db:insert>
</flow>

[[arch1|]]
[[arch2|]]`,
        pass: {
          cfg: `<file:matcher name="older_than_a_day" notUpdatedInTheLast="1" timeUnit="DAYS" directories="EXCLUDE"/>`,
          wm: 'watermarkMode="DISABLED" moveToDirectory="processed"',
          arch1: `<flow name="order-archiveFlow"> <scheduler> <scheduling-strategy> <cron expression="0 0 3 * * ?"/> </scheduling-strategy> </scheduler> <file:list config-ref="Orders_Share" directoryPath="processed" matcher="older_than_a_day"/>`,
          arch2: `<foreach> <file:move config-ref="Orders_Share" sourcePath="#[attributes.path]" targetPath="#['archive/' ++ (attributes.lastModifiedTime as String {format: 'yyyy-MM'})]" createParentDirectories="true"/> </foreach> </flow>`,
        },
        fields: {
          cfg: { accept: (v) => /^<file:matcher\b/i.test(v) && /name\s*=\s*["']older_than_a_day["']/.test(v) && /notUpdatedInTheLast\s*=\s*["'][1-9]\d*["']/.test(v) && /timeUnit\s*=\s*["']DAYS["']/i.test(v), note: 'Add the file:matcher older_than_a_day.' },
          wm: { accept: (v) => /watermarkMode\s*=\s*["']DISABLED["']/i.test(v) && /moveToDirectory\s*=\s*["']processed["']/i.test(v), note: 'On file:listener turn the watermark off and move files to processed.' },
          arch1: { accept: (v) => /<flow\b[^>]*order-archiveFlow/i.test(v) && /<cron\b/i.test(v) && /<file:list\b/i.test(v) && /directoryPath\s*=\s*["']processed["']/.test(v) && /matcher\s*=\s*["']older_than_a_day["']/.test(v), note: 'Add order-archiveFlow with a nightly list of processed.' },
          arch2: { accept: (v) => /<file:move\b/i.test(v) && /sourcePath\s*=\s*["']#\[attributes\.path\]["']/.test(v) && /archive/.test(v) && /yyyy-MM/.test(v) && /<\/flow>/.test(v), note: 'Move each listed file to a monthly archive folder.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'order-intakeFlow: poll in, 212001 entries listed in 95.0 s, 71 newer than the watermark'],
          ['WARN', 'Warehouse system: order_88413977.xml was written 15 minutes ago and is not in the pick queue'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Move every order file older than 7 days out of in into a backlog folder, then restart the flow', ok: true, note: 'The listing drops to a few thousand entries and takes a second. The shop adds about 15,000 files a day, so the folder is slow again in a few weeks.', log: [['INFO', 'PS> Get-ChildItem in -Filter order_*.xml | Where LastWriteTime -lt (Get-Date).AddDays(-7) | Move-Item -Destination backlog'], ['INFO', 'Runtime Manager: flow order-intakeFlow restarted']] },
        { label: 'Narrow the file name pattern to order_2026*.xml', ok: false, note: 'The matcher runs after the folder is listed. The share still returns all 212,000 entries and the poll takes the same 95 seconds.', log: [['DEBUG', 'order-intakeFlow: poll in, 211994 entries listed in 95.3 s, 67 matched']] },
        { label: 'Restart order-share-intake', ok: false, note: 'The folder is as large as before. The first poll after the restart lists everything again.', log: [['INFO', 'Application restarted'], ['DEBUG', 'order-intakeFlow: poll in, 212001 entries listed in 95.0 s']] },
      ],
      relapse: 10,
      back: [['WARN', 'order-intakeFlow: in holds 71000 files again, poll takes 31 s'], ['WARN', 'Warehouse system: order_{n}.xml is 6 minutes old and not in the pick queue']],
    },
    permanent: {
      file: 'src/main/mule/order-share-intake.xml',
      where: 'Anypoint Studio: the File listener of order-intakeFlow, and a new order-archiveFlow',
      lang: 'xml',
      before: ORDER_LISTENER,
      options: [
        {
          label: 'Move each file to processed after the load, turn the watermark off, and archive processed files nightly into monthly folders',
          ok: true,
          note: 'The in folder only holds orders that are not loaded yet, so a poll lists a handful of files. The watermark is not needed because a loaded file is gone from in. The nightly flow keeps processed small as well, and the archive has one folder per month so no folder gets large again.',
          after: `<file:matcher name="older_than_a_day"
    notUpdatedInTheLast="1" timeUnit="DAYS" directories="EXCLUDE"/>

<flow name="order-intakeFlow">
  <file:listener config-ref="Orders_Share" directory="in"
      watermarkMode="DISABLED" moveToDirectory="processed">
    <scheduling-strategy>
      <fixed-frequency frequency="10000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="order_*.xml"/>
  </file:listener>
  <ee:transform doc:name="XML to Java"/>
  <db:insert config-ref="Orders_DB">...</db:insert>
</flow>

<flow name="order-archiveFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 3 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <file:list config-ref="Orders_Share" directoryPath="processed"
      matcher="older_than_a_day"/>
  <foreach>
    <file:move config-ref="Orders_Share" sourcePath="#[attributes.path]"
        targetPath="#['archive/' ++ (attributes.lastModifiedTime as String {format: 'yyyy-MM'})]"
        createParentDirectories="true"/>
  </foreach>
</flow>`,
        },
        {
          label: 'Poll every 60 seconds so a listing is never still running',
          ok: false,
          note: 'The listing still takes 95 seconds and now each order waits up to 2.5 minutes for the next one. The folder keeps growing and the delay gets worse.',
          after: `<file:listener config-ref="Orders_Share" directory="in"
    watermarkMode="MODIFIED_TIMESTAMP">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="order_*.xml"/>
</file:listener>`,
        },
        {
          label: 'Add a matcher that only takes files updated in the last 10 minutes',
          ok: false,
          note: 'The matcher filters after the listing, so the share still sends 212,000 entries. A poll that is late or a restart of more than 10 minutes then skips orders for good.',
          after: `<file:matcher name="recent_only" updatedSince="#[now() - |PT10M|]"/>

<file:listener config-ref="Orders_Share" directory="in"
    watermarkMode="MODIFIED_TIMESTAMP">
  <scheduling-strategy>
    <fixed-frequency frequency="10000"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="order_*.xml"/>
</file:listener>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Peak hour: 410 order files in 10 minutes'],
      ['INFO', 'order-intakeFlow: 410 orders loaded and moved to processed, the longest poll took 0.4 s'],
      ['INFO', 'order-archiveFlow: 14870 files from processed moved to archive/2026-11'],
    ],
    second: {
      title: 'One broken order file is read again every 10 seconds',
      symptom: 'The log fills with the same error and the alert channel has 4,000 messages. Other orders still load, but the team cannot see the real errors any more.',
      error: 'MULE:EXPRESSION: Unexpected end of input at line 41 (in/order_88413977.xml)',
      log: [
        ['ERROR', 'order-intakeFlow: order_88413977.xml failed: Unexpected end of input at line 41'],
        ['WARN', 'order-intakeFlow: order_88413977.xml failed again, 812 times since 09:12, still in the in folder'],
        ['INFO', 'order-intakeFlow: order_{n}.xml loaded and moved to processed, 12 entries listed in 0.2 s'],
      ],
      causes: [
        { label: 'The folder listing is slow again, so the poll cannot keep up.', ok: false },
        { label: 'The file is cut and fails in the transform, and with no watermark a file that fails stays in in and is picked at every poll.', ok: true },
        { label: 'The orders database is down, so every insert fails.', ok: false },
        { label: 'The archive flow moved the file while the listener read it.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: an error handler on order-intakeFlow with a File Move to a failed folder',
      fix: [
        { label: 'Switch the watermark back on', ok: false, note: 'The watermark would skip the file, and it also skips copies and later changes, which the first change removed on purpose. The cut order stays in in with no error and nobody asks the shop for a new file.', log: [['DEBUG', 'order-intakeFlow: order_88413977.xml older than the watermark, skipped']] },
        { label: 'Wrap the transform and the insert in Until Successful with 5 retries', ok: false, note: 'A cut file is cut on every try. The 5 retries fail the same way, the error still ends the flow, and the file is read again at the next poll.', log: [['ERROR', 'order-intakeFlow: order_88413977.xml failed after 5 retries']] },
        { label: 'Set an On Error Continue handler that only writes a log line', ok: false, note: 'The flow ends as a success, so the listener moves the cut file to processed with the good orders. The order is lost with one log line, and nobody asks the shop to send it again.', log: [['INFO', 'order-intakeFlow: order_88413977.xml moved to processed after error, ignored']] },
        { label: 'Add an On Error Propagate handler that moves the file to a failed folder with File Move and sends one alert', ok: true, note: 'The bad file leaves in at its first failure, so it is read once. The team gets one message with the file name and asks the shop for a new file. The orders behind it go on loading.', log: [['WARN', 'order-intakeFlow: order_88413977.xml moved to failed, alert sent']] },
      ],
      deployed: [['INFO', 'order-intakeFlow: failed files are moved to failed, one alert per file']],
      lesson: 'The first fix turned the watermark off, and the watermark was also what kept a broken file from being read again. When you remove a guard, ask what else it did. A file that cannot be loaded needs a place to go.',
    },
    cause: 'The listener lists the whole folder at every poll, and the matcher and the watermark only run on that full list. Nothing ever left the in folder, so each poll listed 212,000 entries over SMB. A poll that takes 95 seconds cannot keep a 10 second frequency, and new orders wait behind it.',
    runbook: {
      quick: 'Move the old files out of the folder the listener reads and restart the flow. The listing is short again until the folder refills.',
      permanent: 'Keep the listened folder small. Move each file to processed after the load with moveToDirectory, turn the watermark off, and add a nightly flow that moves processed files into monthly archive folders.',
      where: ['src/main/mule/order-share-intake.xml: the file:listener attributes and the new order-archiveFlow', 'src/main/resources/config-prod.yaml: the retention of the archive'],
      prevent: ['Alert when a poll takes longer than half of its frequency', 'Every folder a flow reads has a rule for where its files go after the load'],
    },
  },

  {
    id: 'fileshare-append-collision',
    title: 'Two apps append to one file and the rows mix',
    severity: 'P2',
    error: 'Replenishment load: row 4812 has 9 columns, expected 6 (adjustments_20261103.csv)',
    symptom: 'The replenishment system rejects the daily stock adjustment file. Both Mule apps report every write as successful.',
    story:
      'Brightmart sends stock adjustments to the replenishment system as one csv per day. stock-store-export on server A writes the store adjustments and stock-dc-export on server B writes the warehouse adjustments, and both append their rows to ready/adjustments_YYYYMMDD.csv on the stock file share every 5 minutes. When both run in the same minute, their rows are written in the middle of each other. Tonight the file has 38 cut rows, the load stopped, and the replenishment orders for 61 stores were not calculated.',
    app: 'stock-store-export',
    flow: {
      name: 'stock-adjustFlow',
      steps: [
        ['src', 'Scheduler', 'every 5 minutes'],
        ['db', 'Database Select', 'adjustments not yet sent'],
        ['csv', 'Transform Message', 'Java to CSV, no header'],
        ['write', 'File Write', 'APPEND to ready/adjustments_yyyyMMdd.csv, shared with the other app'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every 5 minutes'],
        ['db', 'Database Select', 'adjustments not yet sent'],
        ['csv', 'Transform Message', 'Java to CSV, with header'],
        ['write', 'File Write', 'CREATE_NEW ready/adjustments_app_yyyyMMdd_HHmmss.csv, one file per app and run'],
      ],
    },
    failAt: 'write',
    metrics: [
      { id: 'badRows', label: 'Cut or mixed rows in today\'s file', start: 38, broken: 9, patched: 0, fixed: 0 },
      { id: 'rejected', label: 'Files rejected by the replenishment load', start: 3, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'stores', label: 'Stores with replenishment calculated', start: 0, broken: 0, patched: 15, fixed: 15, max: 61 },
    ],
    logs: {
      start: [
        ['INFO', 'stock-adjustFlow: 212 adjustments appended to ready/adjustments_20261103.csv'],
        ['ERROR', 'Replenishment load: row 4812 has 9 columns, expected 6, file rejected'],
      ],
      broken: [
        ['INFO', 'stock-adjustFlow: {n} adjustments appended to ready/adjustments_20261103.csv'],
        ['ERROR', 'Replenishment load: adjustments_20261103.csv rejected, cut row near line {n}'],
      ],
      patched: [['INFO', 'Replenishment load: adjustments_20261103.csv, {n} rows loaded, 0 rejected']],
      fixed: [['INFO', 'Replenishment load: adjustments_stock-store-export_20261103_0{n}.csv loaded, 0 rejected']],
    },
    evidence: [
      { title: 'Rows 4810 to 4813 of adjustments_20261103.csv', text: '4810: ST0412,SKU88213,-3,ADJ,2026-11-03,A\n4811: ST0412,SKU88301,-1,ADJ,2026-11-03,A\n4812: ST0412,SKU88DC0071,DC04,40,RCV,20,2026-11-03,B\n4813: 2,2026-11-03,A\n(row 4812 holds the start of a warehouse row and the end of a store row)' },
      { title: 'Write times from the share log', text: '01:15:02.114  stock-store-export    APPEND  ready/adjustments_20261103.csv  218 KB\n01:15:02.121  stock-dc-export       APPEND  ready/adjustments_20261103.csv  96 KB\n(both apps run on a 5 minute schedule that starts at 04:00)' },
      { title: 'The flow in stock-store-export.xml', text: STOCK_WRITE },
    ],
    guide: {
      plain: {
        happened: 'The replenishment system rejects the daily stock adjustment file. Both Mule apps say every write worked.',
        why: 'Two apps on two servers append rows to the same file at the same moment. Their rows land in the middle of each other, so some rows are cut in half.',
        goal: 'Give each app and each run its own file.',
      },
      terms: [
        ['Append', 'Adding new rows to the end of a file that already exists.'],
        ['Writer', 'A program that puts data into a file. Here two Mule apps write the same file.'],
        ['CREATE_NEW', 'A write mode that creates a new file and fails if the name already exists.'],
        ['Lock', 'A mark that keeps two writers apart. The File connector lock works only inside one Mule runtime.'],
      ],
      tools: [
        { id: 'rows', title: 'The bad rows in the day file', relevant: true, text: 'Row 4811: 6 columns, from app A\nRow 4812: 9 columns, the start of a row from app B and the end of a row from app A\nThe load expects 6 columns in every row', says: 'A row holds pieces of two different rows, so the two writers mixed their output.' },
        { id: 'sharelog', title: 'Write times on the share', relevant: true, text: '01:15:02.114  app A (stock-store-export)  APPEND  adjustments_20261103.csv\n01:15:02.121  app B (stock-dc-export)     APPEND  adjustments_20261103.csv', says: 'Both apps write the same file within a few milliseconds of each other.' },
        { id: 'xml', title: 'The flow in stock-store-export.xml', relevant: true, text: 'file:write mode="APPEND"\npath = ready/adjustments_<date>.csv\nThe same flow runs in both apps every 5 minutes', says: 'Both apps append to one shared file name on the same schedule.' },
        { id: 'db', title: 'Database: Stock_DB adjustments', relevant: false, text: 'Adjustments marked as sent today: 4,718\nConnection: ok', says: 'The data is complete in the database. The damage happens when the rows are written.' },
        { id: 'apps', title: 'Runtime Manager: both apps', relevant: false, text: 'stock-store-export   Running   no errors\nstock-dc-export      Running   no errors', says: 'Both apps report success on every run. There is no error to find here.' },
        { id: 'quota', title: 'Azure portal: the stock share', relevant: false, text: 'Quota 100 GiB, used 4%\nStatus: available', says: 'There is space and the share answers. The share is not at fault.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/stock-store-export.xml in Anypoint Studio, Configuration XML tab.',
          'Delete the old file:config and comment block. Remove: <file:config name="Stock_Share"> <file:connection workingDir="/mnt/stock"/> </file:config> <!-- the same flow runs in stock-store-export (server A) and stock-dc-export (server B) -->',
          'Write the CSV with a header row. Replace no header with with header',
          'Set mode="CREATE_NEW". Replace APPEND with CREATE_NEW',
          'Put p(\'app.name\') in the file name. Add: p(\'app.name\') ++ \'_\' ++',
          'Use the time format yyyyMMdd_HHmmss. Replace yyyyMMdd with yyyyMMdd_HHmmss',
        ],
        template: `[[cfg|<file:config name="Stock_Share"> <file:connection workingDir="/mnt/stock"/> </file:config> <!-- the same flow runs in stock-store-export (server A) and stock-dc-export (server B) -->]]
<flow name="stock-adjustFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="300000"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Stock_DB">...</db:select>
  <ee:transform doc:name="Java to CSV, [[hdr|no header]]"/>
  <file:write config-ref="Stock_Share" mode="[[mode|APPEND]]"
      path="#['ready/adjustments_' ++ [[who|]](now() as String {format: '[[fmt|yyyyMMdd]]'}) ++ '.csv']"/>
</flow>`,
        pass: {
          cfg: ' ',
          hdr: 'with header',
          mode: 'CREATE_NEW',
          who: `p('app.name') ++ '_' ++ `,
          fmt: 'yyyyMMdd_HHmmss',
        },
        fields: {
          cfg: { accept: (v) => v === '', note: 'Delete the old file:config and comment block.' },
          hdr: { accept: (v) => /^with\s+header$/i.test(v), note: 'Write the CSV with a header row.' },
          mode: { accept: (v) => /^CREATE_NEW$/i.test(v), note: 'Set mode="CREATE_NEW".' },
          who: { accept: (v) => /p\(\s*['"]app\.name['"]\s*\)/.test(v) && /\+\+\s*$/.test(v), note: 'Put p(\'app.name\') in the file name.' },
          fmt: { accept: (v) => /^yyyyMMdd[_-]?HHmmss$/.test(v), note: 'Use the time format yyyyMMdd_HHmmss.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'stock-adjustFlow: 41 adjustments appended to ready/adjustments_20261104.csv'],
          ['ERROR', 'Replenishment load: adjustments_20261104.csv rejected, cut row near line 4812'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Pause stock-dc-export, rebuild today\'s file from the stock tables with a one-off run of stock-store-export, and start stock-dc-export after the load', ok: true, note: 'One writer at a time gives a clean file, and the replenishment load accepts it. The two apps still share the same name tomorrow, and the next time both run in the same minute the rows mix again.', log: [['INFO', 'Runtime Manager: stock-dc-export stopped'], ['INFO', 'stock-adjustFlow: file rebuilt, 4930 rows written to ready/adjustments_20261103.csv'], ['INFO', 'Replenishment load: adjustments_20261103.csv, 4930 rows loaded']] },
        { label: 'Delete adjustments_20261103.csv and wait for the next runs', ok: false, note: 'The adjustments already sent are marked as done in the database, so they are never written again. The file starts again with only the rows of the next runs.', log: [['INFO', 'PS> Remove-Item ready\\adjustments_20261103.csv'], ['WARN', 'stock-adjustFlow: 0 adjustments to append, 4718 are marked as sent']] },
        { label: 'Restart both apps', ok: false, note: 'The cut rows are already in the file, and both apps go on appending to the same file on the same schedule.', log: [['INFO', 'Application restarted'], ['INFO', 'stock-adjustFlow: 41 adjustments appended to ready/adjustments_20261103.csv']] },
      ],
      relapse: 8,
      back: [['INFO', 'stock-store-export and stock-dc-export both run at 01:15:00'], ['ERROR', 'Replenishment load: adjustments_20261104.csv rejected, cut row near line {n}']],
    },
    permanent: {
      file: 'src/main/mule/stock-store-export.xml',
      where: 'Anypoint Studio: the File Write of stock-adjustFlow in both apps, and the replenishment load settings',
      lang: 'xml',
      before: STOCK_WRITE,
      options: [
        {
          label: 'Give every app and every run its own file, written with CREATE_NEW and a header, and let the load take all adjustments_*.csv',
          ok: true,
          note: 'Two apps never write to the same file, so rows cannot mix. The name holds the app name and the time to the second, and CREATE_NEW fails loudly if a name is ever reused. The replenishment load already reads a folder, so it only needs the pattern adjustments_*.csv.',
          after: `<flow name="stock-adjustFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="300000"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Stock_DB">...</db:select>
  <ee:transform doc:name="Java to CSV, with header"/>
  <file:write config-ref="Stock_Share" mode="CREATE_NEW"
      path="#['ready/adjustments_' ++ p('app.name') ++ '_' ++ (now() as String {format: 'yyyyMMdd_HHmmss'}) ++ '.csv']"/>
</flow>`,
        },
        {
          label: 'Set lock="true" on the File Write in both apps',
          ok: false,
          note: 'The lock is kept in the memory of one Mule runtime. The two apps run on two servers, so neither sees the other lock and the appends still overlap.',
          after: `<flow name="stock-adjustFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="300000"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Stock_DB">...</db:select>
  <ee:transform doc:name="Java to CSV, no header"/>
  <file:write config-ref="Stock_Share" mode="APPEND" lock="true"
      path="#['ready/adjustments_' ++ (now() as String {format: 'yyyyMMdd'}) ++ '.csv']"/>
</flow>`,
        },
        {
          label: 'Start stock-dc-export at 2 minutes past each 5 minute mark',
          ok: false,
          note: 'It avoids the overlap while both runs are short. A run that takes more than 2 minutes, a restart or a catch up after an outage lands on the other app again, and nothing would show it.',
          after: `<flow name="stock-adjustFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 2/5 * * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Stock_DB">...</db:select>
  <ee:transform doc:name="Java to CSV, no header"/>
  <file:write config-ref="Stock_Share" mode="APPEND"
      path="#['ready/adjustments_' ++ (now() as String {format: 'yyyyMMdd'}) ++ '.csv']"/>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'stock-store-export and stock-dc-export both run at 01:15:00'],
      ['INFO', 'stock-adjustFlow: ready/adjustments_stock-store-export_20261104_041500.csv written, 218 rows'],
      ['INFO', 'stock-adjustFlow: ready/adjustments_stock-dc-export_20261104_041500.csv written, 96 rows'],
      ['INFO', 'Replenishment load: 2 files, 314 rows loaded, 0 rejected'],
    ],
    second: {
      title: 'The replenishment load reads every adjustment file again at each run',
      symptom: 'Stock levels in the stores swing by thousands after each load. The files are clean and the load reports no rejected rows.',
      error: 'No error: the load reports every row as accepted',
      log: [
        ['INFO', 'Replenishment load: 2 files, 314 rows loaded, 0 rejected'],
        ['DEBUG', 'stock-adjustFlow: adjustments_stock-dc-export_20261104_0900.csv written once, 96 rows'],
        ['INFO', 'Replenishment load: 31 files, 4880 rows loaded, 0 rejected'],
        ['WARN', 'Replenishment: adjustment ADJ-4471 for ST0412 applied 14 times today'],
      ],
      causes: [
        { label: 'Both apps append to the same file again, so rows are written twice.', ok: false },
        { label: 'Nothing moves a loaded file out of ready, so each load takes every adjustments_*.csv in the folder again.', ok: true },
        { label: 'The apps write each file twice with CREATE_NEW.', ok: false },
        { label: 'The database inserts each adjustment twice during the load.', ok: false },
      ],
      fixWhere: 'The replenishment load settings: the post action of its folder read, to move each file to a loaded folder',
      fix: [
        { label: 'Delete every file in ready that is older than 1 hour with a nightly job', ok: false, note: 'The files are still loaded again at every run until the job fires, so the swings go on all day. A file that is not yet loaded is lost if the load is late.', log: [['INFO', 'Replenishment load: 58 files, 9120 rows loaded, 0 rejected']] },
        { label: 'Put the date in the file pattern, adjustments_20261104_*.csv', ok: false, note: 'The load still takes every file of the day at each run, so the files of the morning are counted again at noon.', log: [['INFO', 'Replenishment load: 44 files, 6710 rows loaded, 0 rejected']] },
        { label: 'Make the load move each file from ready to loaded when its rows are accepted', ok: true, note: 'Ready only holds files that are not yet loaded, so each file counts once. A file that fails the load stays in ready where the team sees it, and loaded keeps the history.', log: [['INFO', 'Replenishment load: 2 files, 314 rows loaded, 2 files moved to loaded']] },
        { label: 'Add a lock on the folder read of the load', ok: false, note: 'A lock stops two readers from using a file at the same time. It does not remember which files were already loaded.', log: [['INFO', 'Replenishment load: 31 files, 4880 rows loaded, 0 rejected']] },
      ],
      lesson: 'One file per run fixed the mixed rows, and it also made many small files that the reader must tell apart from the ones it already loaded. A single day file hid that. When a writer makes many files, decide who marks them done.',
    },
    cause: 'Both apps append to the same file name. An append is not one step for the share: each writer opens the file, goes to the end and writes its block. Two blocks written in the same moment from two servers land in the middle of each other, and the file holds half rows. The apps see no error, because every write works.',
    runbook: {
      quick: 'Stop one app, rebuild the day file from the stock tables with a single writer, and start the app again after the load.',
      permanent: 'Never let two writers share a file. Write one new file per app and per run with mode CREATE_NEW and a name that holds the app and the time, and let the reader take the whole folder.',
      where: ['src/main/mule/stock-store-export.xml in both apps: the path and mode of the file:write', 'The replenishment load settings: the file pattern adjustments_*.csv'],
      prevent: ['Count the rows the apps wrote and the rows the load accepted, and alert when they differ', 'The lock attribute of the File connector only works inside one Mule runtime, so never use it between servers'],
    },
  },

  {
    id: 'fileshare-half-file-visible',
    title: 'The carrier loads the settlement file while Mule still writes it',
    severity: 'P2',
    error: 'Bayline load: control total mismatch, header says 48210 rows, file has 21500 (settlement_20261103.csv)',
    symptom: 'Bayline Carriers loads a settlement file with less than half of its rows. Mule finishes the export without any error.',
    story:
      'Every night settlement-share-export writes the freight settlement for Bayline Carriers to ready/settlement_YYYYMMDD.csv on the settlement file share. It selects 48,210 rows and appends them in batches of 500, which takes about 12 minutes. The Bayline system polls ready every 5 minutes and loads any settlement file it finds. At 01:05 it found the file with 21,500 rows, loaded it and marked the day as done. The other 26,710 rows are missing from the carrier invoices.',
    app: 'settlement-share-export',
    flow: {
      name: 'settlement-exportFlow',
      steps: [
        ['src', 'Scheduler', 'every day at 01:00'],
        ['db', 'Database Select', 'settlement rows of the day'],
        ['each', 'For Each', 'batches of 500 rows'],
        ['write', 'File Write', 'APPEND to ready/settlement_yyyyMMdd.csv'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every day at 01:00'],
        ['db', 'Database Select', 'settlement rows of the day'],
        ['each', 'For Each', 'batches of 500 rows'],
        ['write', 'File Write', 'APPEND to tmp/settlement_yyyyMMdd.csv'],
        ['move', 'File Move', 'tmp to ready, after the last batch'],
      ],
    },
    failAt: 'write',
    metrics: [
      { id: 'missing', label: 'Settlement rows missing at Bayline', start: 26710, broken: 1500, patched: -9000, fixed: -9000 },
      { id: 'partial', label: 'Partial files loaded by Bayline', start: 1, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'complete', label: 'Complete settlement files loaded', start: 0, broken: 0, patched: 0.5, fixed: 1 },
    ],
    logs: {
      start: [
        ['INFO', 'settlement-exportFlow: batch 43 of 97 written to ready/settlement_20261103.csv, 21500 rows'],
        ['WARN', 'Bayline load: settlement_20261103.csv loaded at 01:05, control total mismatch, header says 48210 rows, file has 21500'],
      ],
      broken: [
        ['INFO', 'settlement-exportFlow: batch {n} of 97 written to ready/settlement_20261103.csv'],
        ['WARN', 'Bayline load: settlement_20261103.csv is marked as done for 2026-11-03, later rows are ignored'],
      ],
      patched: [['INFO', 'Bayline load: settlement_20261103.csv, 48210 rows loaded, control total matches']],
      fixed: [['INFO', 'settlement-exportFlow: tmp/settlement_{n}.csv complete, 48210 rows, moved to ready']],
    },
    evidence: [
      { title: 'Share log, ready/settlement_20261103.csv', text: '01:00:41  settlement-share-export  CREATE   settlement_20261103.csv\n01:05:03  bayline-load            OPEN     settlement_20261103.csv  size 10.2 MB\n01:12:36  settlement-share-export  CLOSE    settlement_20261103.csv  size 23.0 MB\n(the file grows by 0.24 MB every 7 seconds)' },
      { title: 'Bayline load report', text: 'FILE                      ROWS_HEADER  ROWS_FILE  STATUS\nsettlement_20261103.csv   48210        21500      LOADED, day closed\n(the control total is only a warning in their load)' },
      { title: 'The flow in settlement-share-export.xml', text: SETTLEMENT_WRITE },
    ],
    guide: {
      plain: {
        happened: 'The carrier loaded the settlement file while it was still being written. It got less than half of the rows and closed the day.',
        why: 'The export appends 97 batches straight into the folder the carrier reads. That takes 12 minutes, and the carrier looks every 5 minutes, so it found a half file.',
        goal: 'Build the file in tmp and move it to ready when complete.',
      },
      terms: [
        ['Batch', 'A slice of rows. The export writes 500 rows at a time.'],
        ['Control total', 'The row count in the file header. The carrier compares it with the rows it found.'],
        ['tmp folder', 'A work folder that the carrier does not read. The file is built there.'],
        ['Rename', 'Moving a file inside one share. It happens in one step, so the file appears whole.'],
      ],
      tools: [
        { id: 'sharelog', title: 'Share log for ready/settlement_20261103.csv', relevant: true, text: '01:00:41  created by the export\n01:05:03  opened by the carrier, size 10.2 MB\n01:12:36  closed by the export, size 23.0 MB', says: 'The carrier opened the file seven minutes before it was complete.' },
        { id: 'carrier', title: 'Bayline load report', relevant: true, text: 'Rows in header: 48210\nRows in file: 21500\nStatus: loaded, day closed\nA control total mismatch is only a warning', says: 'The carrier loaded 21,500 of 48,210 rows and then closed the day.' },
        { id: 'xml', title: 'The flow in settlement-share-export.xml', relevant: true, text: 'foreach batchSize 500, 97 batches\nfile:write APPEND to ready/settlement_<date>.csv\nRun time about 12 minutes', says: 'The file is built inside ready, the folder that the carrier polls.' },
        { id: 'db', title: 'Database: Freight_DB', relevant: false, text: 'Rows selected: 48,210\nFetch size: 1000\nConnection: ok', says: 'The database returns all 48,210 rows. No row is lost on this side.' },
        { id: 'app', title: 'Runtime Manager: settlement-share-export', relevant: false, text: 'Status: Running\nLast run: 01:00, no error\nMemory 44%', says: 'The app reports no error. It does not know that the carrier read the file early.' },
        { id: 'quota', title: 'Azure portal: the settlement share', relevant: false, text: 'Quota 100 GiB, used 9%\nStatus: available', says: 'There is plenty of space and the share is available.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/settlement-share-export.xml in Anypoint Studio, Configuration XML tab.',
          'Delete the old file:config block. Remove: <file:config name="Settlement_Share"> <file:connection workingDir="/mnt/settlement"/> </file:config>',
          'Write the batches to tmp. Replace ready with tmp',
          'After the loop add a file:move to ready. Add: <!-- tmp and ready are on the same share, so this is a rename --> <file:move config-ref="Settlement_Share" sourcePath="#[\'tmp/settlement_\' ++ vars.runDate ++ \'.csv\']" targetPath="ready" overwrite="true"/>',
        ],
        template: `[[cfg|<file:config name="Settlement_Share"> <file:connection workingDir="/mnt/settlement"/> </file:config>]]

<flow name="settlement-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 4 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Freight_DB" fetchSize="1000">...</db:select>
  <foreach batchSize="[[bs|500]]">
    <ee:transform doc:name="Java to CSV"/>
    <file:write config-ref="Settlement_Share" mode="APPEND"
        path="#['[[dir|ready]]/settlement_' ++ vars.runDate ++ '.csv']"/>
  </foreach>
  [[mv|]]
</flow>`,
        pass: {
          cfg: ' ',
          dir: 'tmp',
          mv: `<!-- tmp and ready are on the same share, so this is a rename --> <file:move config-ref="Settlement_Share" sourcePath="#['tmp/settlement_' ++ vars.runDate ++ '.csv']" targetPath="ready" overwrite="true"/>`,
        },
        fields: {
          cfg: { accept: (v) => v === '', note: 'Delete the old file:config block.' },
          bs: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 2000, note: 'Batches of 500 rows are fine. Keep the size small enough for the memory of the worker.' },
          dir: { accept: (v) => /^tmp$/i.test(v), note: 'Write the batches to tmp.' },
          mv: { accept: (v) => /<file:move\b/i.test(v) && /sourcePath\s*=\s*["']#\['tmp\//.test(v) && /targetPath\s*=\s*["']ready["']/i.test(v), note: 'After the loop add a file:move to ready.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'settlement-exportFlow: batch 31 of 97 written to ready/settlement_20261104.csv'],
          ['WARN', 'Bayline load: settlement_20261104.csv loaded at 01:05, control total mismatch, header says 47980 rows, file has 15500'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Bayline to reopen 2026-11-03 and load the file again now that it is complete', ok: true, note: 'The 48,210 rows reach the carrier invoices. The export is as slow tomorrow, and the carrier finds half a file again if its poll falls inside the 12 minutes.', log: [['INFO', 'Bayline load: day 2026-11-03 reopened'], ['INFO', 'Bayline load: settlement_20261103.csv, 48210 rows loaded, control total matches']] },
        { label: 'Run settlement-exportFlow again', ok: false, note: 'The new run appends all rows again to the same file, so the file holds the day twice, and Bayline has already closed the day.', log: [['INFO', 'settlement-exportFlow: batch 1 of 97 written to ready/settlement_20261103.csv'], ['WARN', 'Bayline load: day 2026-11-03 is closed, file ignored']] },
        { label: 'Delete ready/settlement_20261103.csv', ok: false, note: 'Bayline already loaded the half file, so the rows stay half loaded. Nothing is written again until tomorrow night.', log: [['INFO', 'PS> Remove-Item ready\\settlement_20261103.csv'], ['WARN', 'Bayline load: no settlement file for 2026-11-03']] },
      ],
      relapse: 10,
      back: [['INFO', 'settlement-exportFlow: batch 31 of 97 written to ready/settlement_20261104.csv'], ['WARN', 'Bayline load: settlement_20261104.csv loaded at 01:05, control total mismatch, header says 47980 rows, file has 15500']],
    },
    permanent: {
      file: 'src/main/mule/settlement-share-export.xml',
      where: 'Anypoint Studio: the For Each and File Write of settlement-exportFlow, and a File Move after the loop',
      lang: 'xml',
      before: SETTLEMENT_WRITE,
      options: [
        {
          label: 'Write the batches to a tmp folder on the same share and move the finished file to ready',
          ok: true,
          note: 'Bayline only looks in ready, so it never sees a file that is still growing. The move is a rename inside one share, so the whole file appears in one step. If the export fails halfway, the half file stays in tmp and nothing reaches the carrier.',
          after: `<flow name="settlement-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 4 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Freight_DB" fetchSize="1000">...</db:select>
  <foreach batchSize="500">
    <ee:transform doc:name="Java to CSV"/>
    <file:write config-ref="Settlement_Share" mode="APPEND"
        path="#['tmp/settlement_' ++ vars.runDate ++ '.csv']"/>
  </foreach>
  <!-- tmp and ready are on the same share, so this is a rename -->
  <file:move config-ref="Settlement_Share"
      sourcePath="#['tmp/settlement_' ++ vars.runDate ++ '.csv']"
      targetPath="ready" overwrite="true"/>
</flow>`,
        },
        {
          label: 'Collect all 48,210 rows in one payload and write the file once',
          ok: false,
          note: 'A single write still takes seconds for a 23 MB file, and the carrier can open it during that time. It also holds the whole day in memory, and the file grows every quarter.',
          after: `<flow name="settlement-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 4 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Freight_DB">...</db:select>
  <ee:transform doc:name="Java to CSV, all rows"/>
  <file:write config-ref="Settlement_Share"
      path="#['ready/settlement_' ++ vars.runDate ++ '.csv']"/>
</flow>`,
        },
        {
          label: 'Set lock="true" on the File Write',
          ok: false,
          note: 'The lock only stops other Mule file operations in the same runtime. The Bayline system is not part of that runtime and reads the file as it likes.',
          after: `<foreach batchSize="500">
  <ee:transform doc:name="Java to CSV"/>
  <file:write config-ref="Settlement_Share" mode="APPEND" lock="true"
      path="#['ready/settlement_' ++ vars.runDate ++ '.csv']"/>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Bayline load polls ready at 01:05'],
      ['DEBUG', 'settlement-exportFlow: batch 43 of 97 written to tmp/settlement_20261104.csv, ready is empty'],
      ['INFO', 'settlement-exportFlow: tmp/settlement_20261104.csv complete, 47980 rows, moved to ready'],
      ['INFO', 'Bayline load: settlement_20261104.csv, 47980 rows loaded, control total matches'],
    ],
    second: {
      title: 'A rerun appends to the half file left in tmp',
      symptom: 'The 01:00 export failed halfway and an operator ran it again. Bayline loaded a complete looking file with 69,710 rows, which is 21,500 more than the day has.',
      error: 'Bayline load: control total mismatch, header says 48210 rows, file has 69710 (settlement_20261105.csv)',
      log: [
        ['ERROR', 'settlement-exportFlow: batch 43 of 97 failed, Freight_DB connection reset, run stopped'],
        ['WARN', 'settlement-exportFlow: tmp/settlement_20261105.csv already exists with 21500 rows, appending'],
        ['INFO', 'settlement-exportFlow: tmp/settlement_20261105.csv complete, 69710 rows, moved to ready'],
      ],
      causes: [
        { label: 'Bayline reads the file while it is still growing in ready.', ok: false },
        { label: 'The failed run left a half file in tmp and the rerun appended all rows to it, so the first 21,500 rows are in the file twice.', ok: true },
        { label: 'The foreach batchSize of 500 repeats batches inside one run.', ok: false },
        { label: 'The move from tmp to ready copies the file twice.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: the tmp path of the File Write and a clean up step at the start of settlement-exportFlow',
      fix: [
        { label: 'Set lock="true" on the File Write', ok: false, note: 'The lock only stops two writes at the same moment. The rerun comes later and writes after the first run is long gone, so it still appends to the old half file.', log: [['WARN', 'settlement-exportFlow: tmp/settlement_20261105.csv already exists with 21500 rows, appending']] },
        { label: 'Delete tmp/settlement_20261105.csv by hand before every rerun', ok: false, note: 'It works until someone forgets, and a scheduled retry never has anyone to do it. The first rerun that skips this step doubles the rows again.' },
        { label: 'Lower the foreach batchSize from 500 to 100', ok: false, note: 'Smaller batches change nothing about the leftover file. The rerun still appends to it, and there are now more writes on the share.', log: [['WARN', 'settlement-exportFlow: tmp/settlement_20261105.csv already exists with 21500 rows, appending']] },
        { label: 'Put the run id in the tmp file name so each run starts a new file, and delete tmp files older than a day when a run starts', ok: true, note: 'A rerun never touches the half file of the failed run. It writes 48,210 rows to its own file and moves only that one, and the old half file is cleaned the next day and never reaches ready.', log: [['INFO', 'settlement-exportFlow: tmp/settlement_20261105_r2.csv complete, 48210 rows, moved to ready'], ['INFO', 'settlement-exportFlow: 1 old tmp file deleted']] },
      ],
      deployed: [['INFO', 'settlement-exportFlow: tmp files carry the run id, old tmp files are deleted at the start']],
      lesson: 'The tmp folder made a half file safe, and a half file that stays behind is a trap for the next run. Any append to a name that can already exist needs a plan for the leftover from a failed run.',
    },
    cause: 'The flow appends each batch straight into the folder the carrier polls, so the file is visible from the first batch. Writing 97 batches takes 12 minutes, and the carrier polls every 5 minutes. It found a growing file, loaded what was there and closed the day. Mule saw no error, because every append worked.',
    runbook: {
      quick: 'Wait until the export has finished, then have Bayline reopen the day and load the complete file.',
      permanent: 'Never build a file in the folder another system reads. Append to a tmp folder on the same share, then use file:move to ready after the last batch. A rename inside one share is a single step.',
      where: ['src/main/mule/settlement-share-export.xml: the path of the file:write and the new file:move after the foreach'],
      prevent: ['Add the row count to the file or a trigger file so the reader can check a total', 'Test with a reader that polls during the write, not after it'],
    },
  },

  {
    id: 'fileshare-big-csv-heap',
    title: 'A 1.4 GB sales history csv runs out of memory',
    severity: 'P2',
    error: 'java.lang.OutOfMemoryError: Java heap space',
    symptom: 'The monthly sales history load restarts the app every time it starts. The file is still in the in folder and no sales row reaches the database.',
    story:
      'At month end the Brightmart finance system copies sales_YYYYMM.csv to the history file share. sales-history-load reads it with a File listener, maps all rows to Java with DataWeave and bulk inserts them into SALES_HISTORY. Last month the file was 380 MB. This month it is 1.4 GB with 9.6 million rows. The app runs on a 0.2 vCore worker with a heap of 512 MB. It has been restarted 4 times in an hour by the out of memory error.',
    app: 'sales-history-load',
    flow: {
      name: 'sales-history-loadFlow',
      steps: [
        ['src', 'File On New or Updated File', 'in/sales_*.csv, every 60 s'],
        ['map', 'Transform Message', 'CSV to Java, all rows in one map'],
        ['db', 'Database Bulk insert', 'SALES_HISTORY'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'File On New or Updated File', 'in/sales_*.csv, streamed'],
        ['each', 'For Each', 'batches of 2000 rows'],
        ['map', 'Transform Message', 'CSV to Java, 2000 rows'],
        ['db', 'Database Bulk insert', 'SALES_HISTORY'],
      ],
    },
    failAt: 'map',
    metrics: [
      { id: 'heap', label: 'Heap used (%)', start: 96, broken: 1, patched: -30, fixed: -50, max: 100 },
      { id: 'restarts', label: 'Restarts from out of memory', start: 4, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'loaded', label: 'Sales rows loaded (thousands)', start: 0, broken: 0, patched: 1200, fixed: 1600 },
    ],
    logs: {
      start: [
        ['INFO', 'sales-history-loadFlow: in/sales_202610.csv, 1.4 GB, reading'],
        ['ERROR', 'sales-history-loadFlow: java.lang.OutOfMemoryError: Java heap space, application restarted'],
      ],
      broken: [
        ['INFO', 'sales-history-loadFlow: in/sales_202610.csv picked again, 1.4 GB, reading'],
        ['ERROR', 'Mule runtime: java.lang.OutOfMemoryError: Java heap space in the DataWeave transform, 498 of 512 MB used'],
      ],
      patched: [['INFO', 'sales-history-loadFlow: {n} thousand rows of sales_202610.csv loaded']],
      fixed: [['INFO', 'sales-history-loadFlow: batch {n} of 4800 loaded, heap at 44 percent']],
    },
    evidence: [
      { title: 'Mule runtime log before the restart', text: 'GC (Allocation Failure) 498M->497M(512M), 1.84 s\nGC (Allocation Failure) 499M->499M(512M), 2.31 s\njava.lang.OutOfMemoryError: Java heap space\n  at org.mule.weave.v2.model.values.ArrayValue ...' },
      { title: 'ls -lh in', text: 'sales_202609.csv   380M   (loaded last month)\nsales_202610.csv   1.4G   (this month, 9.6 million rows)' },
      { title: 'The flow in sales-history-load.xml', text: SALES_LOAD },
    ],
    guide: {
      plain: {
        happened: 'The monthly sales history load restarts the app every time it starts, and no sales row reaches the database.',
        why: 'The file is 1.4 GB this month, up from 380 MB. The flow loads every row into memory at once, and the app has only 512 MB.',
        goal: 'Stream the file and load it 2,000 rows at a time.',
      },
      terms: [
        ['Heap', 'The memory a Mule app can use. Here it is 512 MB.'],
        ['Streaming', 'Reading a file row by row instead of all at once.'],
        ['Batch', 'A small group of rows handled together. Here 2,000 rows.'],
        ['Garbage collection', 'The runtime cleaning up memory. It cannot free rows that the app still holds.'],
      ],
      tools: [
        { id: 'runtime', title: 'Mule runtime log before the restart', relevant: true, text: 'GC pauses: 1.8 s, then 2.3 s\nHeap: 498 of 512 MB used\nOutOfMemoryError: Java heap space', says: 'The heap is full, and the runtime spends its time on cleaning up.' },
        { id: 'files', title: 'The in folder', relevant: true, text: 'sales_202609.csv   380 MB   loaded last month\nsales_202610.csv   1.4 GB   9.6 million rows', says: 'This month file is almost four times bigger than the one that fit last month.' },
        { id: 'xml', title: 'The flow in sales-history-load.xml', relevant: true, text: 'file:listener outputMimeType application/csv; header=true\nee:transform payload map ... on all rows\ndb:bulk-insert after the transform', says: 'The transform maps the whole file in one go, and nothing reads the csv as a stream.' },
        { id: 'db', title: 'Database: SALES_HISTORY', relevant: false, text: 'Connection: ok\nRows for 2026-10: 0\nFree table space: 62%', says: 'The database is healthy and has room. It gets no rows because the app crashes first.' },
        { id: 'net', title: 'Network to the share', relevant: false, text: 'Read speed: 90 MB/s\nTimeouts: 0', says: 'Reading the file is fast and reliable.' },
        { id: 'perm', title: 'File access on the in folder', relevant: false, text: 'Account svc-sales   read, write, delete\nSMB sign in: ok', says: 'The app can read and move the file. This is not an access problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/sales-history-load.xml in Anypoint Studio, Configuration XML tab.',
          'Delete the old file:config block. Remove: <file:config name="History_Share"> <file:connection workingDir="${share.historyRoot}"/> </file:config>',
          'Add ; streaming=true to the mime type. Add: ; streaming=true',
          'Open a foreach with batchSize="2000" before the transform. Add: <foreach batchSize="2000">',
          'Close the foreach after the bulk insert. Add: </foreach>',
        ],
        template: `[[cfg|<file:config name="History_Share"> <file:connection workingDir="\${share.historyRoot}"/> </file:config>]]

<flow name="sales-history-loadFlow">
  <file:listener config-ref="History_Share" directory="in"
      moveToDirectory="archive" outputMimeType="application/csv; header=true[[st|]]">
    <scheduling-strategy>
      <fixed-frequency frequency="60000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="sales_*.csv"/>
  </file:listener>
  [[fe|]]
  <ee:transform doc:name="CSV to Java">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (r) -> {
  storeId: r.store_id,
  sku: r.sku,
  qty: r.qty as Number,
  soldOn: r.sold_on as Date
}]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Sales_DB">...</db:bulk-insert>
  [[fe2|]]
</flow>`,
        pass: {
          cfg: ' ',
          st: '; streaming=true',
          fe: '<foreach batchSize="2000">',
          fe2: '</foreach>',
        },
        fields: {
          cfg: { accept: (v) => v === '', note: 'Delete the old file:config block.' },
          st: { accept: (v) => /^;\s*streaming\s*=\s*true$/i.test(v), note: 'Add ; streaming=true to the mime type.' },
          fe: { accept: (v) => { const m = v.match(/^<foreach\s+batchSize\s*=\s*["'](\d+)["']\s*>$/i); return !!m && Number(m[1]) >= 1 && Number(m[1]) <= 5000 }, note: 'Open a foreach with batchSize="2000" before the transform.' },
          fe2: { accept: (v) => /^<\/foreach>$/i.test(v), note: 'Close the foreach after the bulk insert.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'sales-history-loadFlow: in/sales_202610.csv picked again, 1.4 GB, reading'],
          ['ERROR', 'Mule runtime: java.lang.OutOfMemoryError: Java heap space in the DataWeave transform, the change did not stop the full load'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Raise the worker from 0.2 to 2 vCores, which gives a 3.5 GB heap, and let the load run', ok: true, note: 'The whole file fits in memory this time and the load finishes. The files grow every month, so the next large month fills the bigger heap too.', log: [['INFO', 'Runtime Manager: worker size 0.2 vCore changed to 2 vCores'], ['INFO', 'sales-history-loadFlow: in/sales_202610.csv, 1.4 GB, reading']] },
        { label: 'Restart sales-history-load', ok: false, note: 'The file is still in the in folder with the same size. The first poll reads it into memory again and the heap runs out at the same place.', log: [['INFO', 'Application restarted'], ['ERROR', 'sales-history-loadFlow: java.lang.OutOfMemoryError: Java heap space']] },
        { label: 'Rename sales_202610.csv to sales_202610.bak so the listener skips it', ok: false, note: 'The app stops restarting, and the month of sales is not in the database. Finance reports it missing the next morning.', log: [['INFO', 'PS> Rename-Item in\\sales_202610.csv sales_202610.bak'], ['WARN', 'Finance: SALES_HISTORY has no rows for 2026-10']] },
      ],
      relapse: 9,
      back: [['INFO', 'Finance system: sales_202611.csv copied to in, 1.9 GB'], ['ERROR', 'Mule runtime: java.lang.OutOfMemoryError: Java heap space in the DataWeave transform']],
    },
    permanent: {
      file: 'src/main/mule/sales-history-load.xml',
      where: 'Anypoint Studio: the File listener Advanced tab, and a For Each around the Transform Message of sales-history-loadFlow',
      lang: 'xml',
      before: SALES_LOAD,
      options: [
        {
          label: 'Stream the csv and load it in batches of 2000 rows with For Each',
          ok: true,
          note: 'With streaming=true DataWeave reads the csv row by row, and For Each hands out 2000 rows at a time. Only one batch is in memory, so the heap stays flat for a 1.4 GB or a 10 GB file. The file is moved to archive only after the last batch is loaded.',
          after: `<flow name="sales-history-loadFlow">
  <file:listener config-ref="History_Share" directory="in"
      moveToDirectory="archive"
      outputMimeType="application/csv; header=true; streaming=true">
    <scheduling-strategy>
      <fixed-frequency frequency="60000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="sales_*.csv"/>
  </file:listener>
  <foreach batchSize="2000">
    <ee:transform doc:name="CSV to Java">
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map (r) -> {
  storeId: r.store_id,
  sku: r.sku,
  qty: r.qty as Number,
  soldOn: r.sold_on as Date
}]]></ee:set-payload>
      </ee:message>
    </ee:transform>
    <db:bulk-insert config-ref="Sales_DB">...</db:bulk-insert>
  </foreach>
</flow>`,
        },
        {
          label: 'Give the stream a larger in memory buffer of 2 GB',
          ok: false,
          note: 'An in memory stream keeps what it has read so the payload can be read twice. For a 1.4 GB file that is 1.4 GB of heap on a 512 MB worker, and it fails in the same way.',
          after: `<file:listener config-ref="History_Share" directory="in"
    moveToDirectory="archive" outputMimeType="application/csv; header=true">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="sales_*.csv"/>
  <repeatable-in-memory-stream initialBufferSize="512" bufferSizeIncrement="512"
      maxBufferSize="2048" bufferUnit="MB"/>
</file:listener>`,
        },
        {
          label: 'Cut the payload into chunks of 2000 with divideBy before the insert',
          ok: false,
          note: 'divideBy builds the list of all 4,800 chunks first, so the whole file is still read into memory before the first insert. The heap runs out in the same transform.',
          after: `<file:listener config-ref="History_Share" directory="in"
    moveToDirectory="archive" outputMimeType="application/csv; header=true">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="sales_*.csv"/>
</file:listener>
<ee:transform doc:name="CSV to chunks">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload divideBy 2000]]></ee:set-payload>
  </ee:message>
</ee:transform>
<foreach>
  <db:bulk-insert config-ref="Sales_DB">...</db:bulk-insert>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Finance system: sales_202611.csv copied to in, 1.9 GB, 13.1 million rows'],
      ['INFO', 'sales-history-loadFlow: batch 1 of 6550 loaded, heap at 41 percent'],
      ['INFO', 'sales-history-loadFlow: batch 6550 of 6550 loaded, heap at 43 percent, 13100000 rows'],
      ['INFO', 'sales-history-loadFlow: in/sales_202611.csv moved to archive'],
    ],
    second: {
      title: 'A restart halfway through the file loads the first half twice',
      symptom: 'The load now runs about 3 hours. The worker restarted at batch 3,120, the next poll started the file again from the top, and the first half is in the table twice.',
      error: 'No error: the second pass loads every batch again',
      log: [
        ['ERROR', 'sales-history-loadFlow: batch 3120 of 6550 failed, Connection reset, application restarted'],
        ['INFO', 'sales-history-loadFlow: in/sales_202611.csv picked again, batch 1 of 6550 loaded, heap at 41 percent'],
        ['WARN', 'Finance: SALES_HISTORY holds 19340000 rows for 2026-11, the file has 13100000'],
      ],
      causes: [
        { label: 'The heap is full again, so the app restarts and reads the file from the top.', ok: false },
        { label: 'Finance copied the file to in twice.', ok: false },
        { label: 'The restart left the file in in, and the batches committed before the failure are inserted again by the second pass.', ok: true },
        { label: 'The foreach batchSize of 2000 repeats rows inside a batch.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: sales-history-loadFlow, a checkpoint after each batch in a persistent Object Store',
      fix: [
        { label: 'Raise batchSize from 2000 to 20000 so there are fewer batches to repeat', ok: false, note: 'A restart still repeats every batch before the failure. A batch ten times bigger also needs ten times the heap on a 512 MB worker.', log: [['ERROR', 'Mule runtime: java.lang.OutOfMemoryError: Java heap space in the DataWeave transform']] },
        { label: 'Store the number of the last committed batch per file name in a persistent Object Store, and skip batches up to that number when the file is read again', ok: true, note: 'After a restart the flow reads the file again, passes the batches it already loaded without touching the database, and goes on at batch 3,121. Nothing is inserted twice.', log: [['INFO', 'sales-history-loadFlow: in/sales_202611.csv picked again, checkpoint 3120, skipping 3120 batches'], ['INFO', 'sales-history-loadFlow: batch 3121 of 6550 loaded']] },
        { label: 'Wrap the whole foreach in one transaction', ok: false, note: 'It would hold 13.1 million rows in one transaction for 3 hours. The database runs out of undo space or the connection times out, and then nothing is loaded.', log: [['ERROR', 'sales-history-loadFlow: transaction timeout after 3600 s, rolled back']] },
        { label: 'Add an Idempotent Message Validator on the file name', ok: false, note: 'The name is stored when the first pass starts. The second pass is skipped as already loaded, and the second half of the month never reaches the table.', log: [['INFO', 'sales-history-loadFlow: sales_202611.csv already loaded, skipped by the idempotent validator']] },
      ],
      deployed: [['INFO', 'sales-history-loadFlow: checkpoint per file name kept in the Sales_Checkpoints object store']],
      lesson: 'Streaming in batches made the load fit in memory, and it also made it a long job that commits as it goes. A job that commits in pieces must remember how far it got. Ask what a restart in the middle does.',
    },
    cause: 'The transform maps the whole csv to one Java list, so every row of the file sits in the heap at once. A 380 MB file fit in 512 MB, and a 1.4 GB file does not. The garbage collector cannot free rows that the list still holds, the heap fills, and the runtime restarts the app. The file stays in the in folder and the next poll starts again.',
    runbook: {
      quick: 'Give the worker a larger heap so this month file fits, and plan the real change before the next month.',
      permanent: 'Stream the file and work in batches. Set streaming=true on the csv mime type, wrap the transform and the insert in a foreach with batchSize, and keep each batch small enough for the smallest worker.',
      where: ['src/main/mule/sales-history-load.xml: outputMimeType of the file:listener, and the foreach around the transform and the bulk insert'],
      prevent: ['Test each file flow with a file ten times the size of production', 'Alert when the heap passes 80 percent for 5 minutes'],
    },
  },

  {
    id: 'fileshare-two-workers-poll',
    title: 'Both workers poll the same folder and load each file twice',
    severity: 'P2',
    error: 'java.nio.file.NoSuchFileException: in/status_20261103_0100.csv',
    symptom: 'Every carrier status file is loaded twice. Parcels show each tracking event two times, and one worker logs a missing file on the move.',
    story:
      'Bayline Carriers writes status_YYYYMMDD_HHMM.csv to the carrier file share every 30 minutes. carrier-status-intake polls the in folder every 30 seconds, loads the events into TRACKING_EVENTS and moves the file to archive. Last week the app was scaled from 1 to 2 workers for availability. Since then customers see every delivery update twice on the Brightmart order page, and 1,840 duplicate events are in the table.',
    app: 'carrier-status-intake',
    flow: {
      name: 'carrier-statusFlow',
      steps: [
        ['src', 'File On New or Updated File', 'in/status_*.csv, every 30 s, on both workers'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'TRACKING_EVENTS'],
        ['move', 'Post action: move', 'to archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'File On New or Updated File', 'in/status_*.csv, every 30 s, primary node only'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'TRACKING_EVENTS'],
        ['move', 'Post action: move', 'to archive'],
      ],
    },
    failAt: 'move',
    metrics: [
      { id: 'moveErrors', label: 'Move errors (file not found)', start: 22, broken: 2, patched: 0, fixed: 0 },
      { id: 'dupes', label: 'Duplicate tracking events', start: 1840, broken: 310, patched: -520, fixed: 0 },
      { id: 'clean', label: 'Status files loaded once', start: 0, broken: 0, patched: 0.5, fixed: 1 },
    ],
    logs: {
      start: [
        ['INFO', 'carrier-statusFlow: worker 0 picked in/status_20261103_0100.csv, 312 rows, bulk insert into TRACKING_EVENTS done'],
        ['INFO', 'carrier-statusFlow: worker 1 picked in/status_20261103_0100.csv, 312 rows, bulk insert into TRACKING_EVENTS done'],
        ['ERROR', 'carrier-statusFlow: worker 1 post action failed, could not move in/status_20261103_0100.csv: java.nio.file.NoSuchFileException'],
      ],
      broken: [
        ['INFO', 'carrier-statusFlow: worker 0 picked in/status_{n}.csv, 298 rows, bulk insert done'],
        ['INFO', 'carrier-statusFlow: worker 1 picked in/status_{n}.csv, 298 rows, bulk insert done'],
        ['ERROR', 'carrier-statusFlow: worker 1 post action move failed: NoSuchFileException'],
      ],
      patched: [['INFO', 'carrier-statusFlow: worker 0 loaded in/status_{n}.csv once and moved it to archive']],
      fixed: [
        ['DEBUG', 'carrier-statusFlow: worker 1 is not the primary node, listener idle'],
        ['INFO', 'carrier-statusFlow: worker 0 loaded in/status_{n}.csv once and moved it to archive'],
      ],
    },
    evidence: [
      { title: 'Runtime Manager, carrier-status-intake', text: 'Workers: 2 (0.2 vCore each)\nWorker 0   Running   primary\nWorker 1   Running\n(the app was scaled from 1 to 2 workers on 2 Nov)' },
      { title: 'SELECT file_name, event_id, COUNT(*) FROM TRACKING_EVENTS GROUP BY file_name, event_id HAVING COUNT(*) > 1', text: 'FILE_NAME                  EVENT_ID     COUNT(*)\n-------------------------  -----------  --------\nstatus_20261103_0100.csv   BC-7731204          2\nstatus_20261103_0100.csv   BC-7731205          2\n...                        ...                 ...\n1840 rows' },
      { title: 'The listener in carrier-status-intake.xml', text: STATUS_LISTENER },
    ],
    guide: {
      plain: {
        happened: 'Every carrier status file is loaded twice, so each tracking update shows two times on the order page.',
        why: 'The app now runs on 2 workers, and the file listener runs on both. Both see the same file and load it, and the slower one fails when it tries to move the file.',
        goal: 'Run the listener on one worker only.',
      },
      terms: [
        ['Worker', 'One running copy of the app. Scaling to 2 workers runs two copies.'],
        ['Primary node', 'The one worker that leads. The other waits as a backup.'],
        ['primaryNodeOnly', 'A source setting that makes the polling run on the primary worker only.'],
        ['Duplicate', 'The same event stored twice in the table.'],
      ],
      tools: [
        { id: 'rm', title: 'Runtime Manager: workers of carrier-status-intake', relevant: true, text: 'Workers: 2 (0.2 vCore each)\nWorker 0   Running   primary\nWorker 1   Running\nScaled from 1 to 2 workers on 2 Nov', says: 'The app has had two workers since last week, and that is when the doubles began.' },
        { id: 'log', title: 'Application log of both workers', relevant: true, text: 'worker 0 picked status_20261103_0100.csv, 312 rows, bulk insert done\nworker 1 picked status_20261103_0100.csv, 312 rows, bulk insert done\nworker 1 move failed: NoSuchFileException', says: 'Both workers pick the same file, and the one that is slower fails on the move.' },
        { id: 'xml', title: 'The listener in carrier-status-intake.xml', relevant: true, text: 'file:listener  directory="in"  moveToDirectory="archive"\nfixed-frequency 30000 ms\nNo primaryNodeOnly setting', says: 'Nothing limits the listener to one worker.' },
        { id: 'db', title: 'Database: TRACKING_EVENTS', relevant: false, text: 'Connection: ok\nInsert time: 20 ms\nDeadlocks: none', says: 'The database is healthy. It stores what it is given, twice.' },
        { id: 'share', title: 'Azure portal: the carrier share', relevant: false, text: 'Quota 50 GiB, used 3%\nStatus: available', says: 'The share is healthy and has room.' },
        { id: 'carrier', title: 'Bayline Carriers: what they send', relevant: false, text: 'status_20261103_0100.csv written once\nOne file every 30 minutes', says: 'The carrier writes each file once. The doubling happens after the file is on the share.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/carrier-status-intake.xml in Anypoint Studio, Configuration XML tab.',
          'Delete the old file:config and comment block. Remove: <file:config name="Carrier_Share"> <file:connection workingDir="${share.carrierRoot}"/> </file:config> <!-- the app runs on 2 workers, both run this listener -->',
          'On file:listener add primaryNodeOnly="true". Add: primaryNodeOnly="true"',
        ],
        template: `[[cfg|<file:config name="Carrier_Share"> <file:connection workingDir="\${share.carrierRoot}"/> </file:config> <!-- the app runs on 2 workers, both run this listener -->]]
<flow name="carrier-statusFlow">
  <file:listener config-ref="Carrier_Share" directory="in"
      moveToDirectory="archive"[[p|]]>
    <scheduling-strategy>
      <fixed-frequency frequency="[[freq|30000]]"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="status_*.csv"/>
  </file:listener>
  <ee:transform doc:name="CSV to Java"/>
  <db:bulk-insert config-ref="Tracking_DB">...</db:bulk-insert>
</flow>`,
        pass: {
          cfg: ' ',
          p: ' primaryNodeOnly="true"',
        },
        fields: {
          cfg: { accept: (v) => v === '', note: 'Delete the old file:config and comment block.' },
          p: { accept: (v) => /primaryNodeOnly\s*=\s*["']true["']/i.test(v), note: 'On file:listener add primaryNodeOnly="true".' },
          freq: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 5000, note: 'A poll every 30 seconds is fine. A very short poll would list the folder too often.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'carrier-statusFlow: worker 0 picked in/status_20261110_0930.csv, 305 rows, bulk insert done'],
          ['ERROR', 'carrier-statusFlow: worker 1 post action move failed: NoSuchFileException'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Scale carrier-status-intake back to 1 worker and delete the second copy of each event from TRACKING_EVENTS', ok: true, note: 'One worker polls, so each file is read once and the move works. The next time someone scales the app to 2 workers for availability, both polls start again.', log: [['INFO', 'Runtime Manager: carrier-status-intake scaled from 2 workers to 1'], ['INFO', 'DELETE FROM TRACKING_EVENTS second copies: 1840 rows']] },
        { label: 'Delete only the duplicate rows from TRACKING_EVENTS', ok: false, note: 'The table is clean for a moment. Both workers still poll, so the next status file is loaded twice again.', log: [['INFO', 'DELETE FROM TRACKING_EVENTS second copies: 1840 rows'], ['INFO', 'carrier-statusFlow: worker 1 picked in/status_20261110_0930.csv, 305 rows, bulk insert done']] },
        { label: 'Restart both workers', ok: false, note: 'Both workers come back with the same listener. The next file is picked by both of them and loaded twice.', log: [['INFO', 'Application restarted'], ['ERROR', 'carrier-statusFlow: worker 1 post action move failed: NoSuchFileException']] },
      ],
      relapse: 9,
      back: [['INFO', 'Runtime Manager: carrier-status-intake scaled to 2 workers, HA policy'], ['ERROR', 'carrier-statusFlow: worker 1 post action move failed: NoSuchFileException']],
    },
    permanent: {
      file: 'src/main/mule/carrier-status-intake.xml',
      where: 'Anypoint Studio: the File listener of carrier-statusFlow, the primaryNodeOnly setting',
      lang: 'xml',
      before: STATUS_LISTENER,
      options: [
        {
          label: 'Set primaryNodeOnly="true" on the File listener',
          ok: true,
          note: 'The listener is polled by one worker only, the primary node. The second worker stays ready, and takes over as primary if the first one stops. Scaling the app up or down no longer changes how many times a file is read.',
          after: `<flow name="carrier-statusFlow">
  <file:listener config-ref="Carrier_Share" directory="in"
      moveToDirectory="archive" primaryNodeOnly="true">
    <scheduling-strategy>
      <fixed-frequency frequency="30000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="status_*.csv"/>
  </file:listener>
  <ee:transform doc:name="CSV to Java"/>
  <db:bulk-insert config-ref="Tracking_DB">...</db:bulk-insert>
</flow>`,
        },
        {
          label: 'Add an Idempotent Message Validator on the file name after the listener',
          ok: false,
          note: 'The default store of the validator is kept on each worker. Worker 0 does not see what worker 1 has seen, so both pass the same file name. The move error stays too.',
          after: `<flow name="carrier-statusFlow">
  <file:listener config-ref="Carrier_Share" directory="in"
      moveToDirectory="archive">
    <scheduling-strategy>
      <fixed-frequency frequency="30000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="status_*.csv"/>
  </file:listener>
  <idempotent-message-validator idExpression="#[attributes.fileName]"/>
  <ee:transform doc:name="CSV to Java"/>
  <db:bulk-insert config-ref="Tracking_DB">...</db:bulk-insert>
</flow>`,
        },
        {
          label: 'Poll every 45 seconds on worker 1 and every 30 seconds on worker 0',
          ok: false,
          note: 'The two polls still overlap, because a file written at the wrong second is seen by both within one cycle. A different frequency only moves the collisions, and a property per worker is hard to keep right.',
          after: `<file:listener config-ref="Carrier_Share" directory="in"
    moveToDirectory="archive">
  <scheduling-strategy>
    <fixed-frequency frequency="\${poll.frequencyMs}"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="status_*.csv"/>
</file:listener>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Bayline Carriers: status_20261110_1000.csv written to in, 330 rows'],
      ['DEBUG', 'carrier-statusFlow: worker 1 is not the primary node, listener idle'],
      ['INFO', 'carrier-statusFlow: worker 0 picked in/status_20261110_1000.csv, 330 rows, bulk insert done'],
      ['INFO', 'carrier-statusFlow: in/status_20261110_1000.csv moved to archive, 0 duplicate events'],
    ],
    second: {
      title: 'Each status file repeats the last 20 events of the one before',
      symptom: 'The order page no longer shows every update twice from two workers, but about 20 events per file still show twice.',
      error: 'No error: 20 events of every file are already in TRACKING_EVENTS',
      log: [
        ['DEBUG', 'carrier-statusFlow: worker 1 is not the primary node, listener idle'],
        ['INFO', 'carrier-statusFlow: worker 0 loaded in/status_20261110_1030.csv once, 330 rows, moved to archive'],
        ['WARN', 'Tracking: 20 of 330 events in status_20261110_1030.csv were already loaded from status_20261110_1000.csv'],
      ],
      causes: [
        { label: 'Worker 1 still polls the folder and loads the file too.', ok: false },
        { label: 'The move to archive fails, so the file is read again.', ok: false },
        { label: 'The listener reads the same file twice in one poll.', ok: false },
        { label: 'Bayline writes the last 20 events of the previous file at the top of each new file, so the same event ids arrive in two files.', ok: true },
      ],
      fixWhere: 'Anypoint Studio: the Database step of carrier-statusFlow, and a unique index on EVENT_ID',
      fix: [
        { label: 'Skip the first 20 rows of every file in the Transform Message', ok: false, note: 'If Bayline sends 15 repeated events, or none after an outage, the flow throws away real events. The rule trusts a number that the carrier can change.', log: [['WARN', 'Tracking: status_20261110_1100.csv had no repeated events, 20 new events skipped']] },
        { label: 'Add an Idempotent Message Validator on the file name', ok: false, note: 'Every file has a new name, so every file passes. The validator cannot see the repeated event ids inside the files.', log: [['INFO', 'carrier-statusFlow: status_20261110_1100.csv passed the validator, 330 rows, bulk insert done']] },
        { label: 'Load with a MERGE statement in Database Bulk update keyed on EVENT_ID, and add a unique index on EVENT_ID', ok: true, note: 'An event that already exists is updated with the same values and a new event is inserted. An overlap of any size does no harm, and the unique index makes a stray duplicate fail loudly.', log: [['INFO', 'carrier-statusFlow: status_20261110_1100.csv, 330 rows merged, 310 inserted, 20 unchanged']] },
        { label: 'Run a nightly SQL job that deletes the second copy of each event', ok: false, note: 'Customers see every repeated update during the whole day, and the job removes rows after the harm is done.', log: [['INFO', 'Nightly job: 640 second copies deleted from TRACKING_EVENTS']] },
      ],
      deployed: [['INFO', 'carrier-statusFlow: loads with MERGE on EVENT_ID, unique index UX_TRACKING_EVENT_ID created']],
      lesson: 'The duplicates from two workers hid a second source of duplicates in the data itself. Once the load was clean, 20 repeated events per file stood out. Look at the keys of the data, and let the database refuse a second copy.',
    },
    cause: 'The File listener polls on every worker unless it is told to run on one. With 2 workers both of them list the in folder, both find the same file, and both load it before one of them moves it. The loser of the race fails on the move with a missing file, and the table has every event twice.',
    runbook: {
      quick: 'Run the app on one worker and remove the second copy of each event, until the listener is limited to the primary node.',
      permanent: 'Set primaryNodeOnly="true" on every polling source (File, SFTP, Database listeners) that must run once, so extra workers add availability and not duplicates.',
      where: ['src/main/mule/carrier-status-intake.xml: the file:listener of carrier-statusFlow'],
      prevent: ['Check every polling source when the worker count goes above 1', 'Add a unique key on EVENT_ID so a second load fails loudly'],
    },
  },

  {
    id: 'fileshare-iops-throttle',
    title: 'Writing 38,000 label files at once is throttled by the share',
    severity: 'P2',
    error: 'org.mule.runtime.api.exception.MuleRuntimeException: Error writing file: java.io.IOException: The semaphore timeout period has expired',
    symptom: 'The morning label export writes about 70 percent of its files and then every write times out. Stores print labels late or from yesterday.',
    story:
      'Every morning at 01:00 label-export reads the shipments of the day from ORDERS_DB and writes one small zpl file per shipment to the label file share, 38,000 files for 120 stores. It writes 64 files at a time with a parallel For Each. Stores pick up their folder. Since the Black Friday volume started the export fails around the 27,000th file, and the share shows its transaction limit being hit.',
    app: 'label-export',
    flow: {
      name: 'label-exportFlow',
      steps: [
        ['src', 'Scheduler', 'daily at 01:00'],
        ['db', 'Database Select', 'shipments of the day, 38,000 rows'],
        ['par', 'Parallel For Each', '64 at a time'],
        ['write', 'File Write', 'labels/store/shipment.zpl, one file each'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'daily at 01:00'],
        ['db', 'Database Select', 'shipments of the day, 38,000 rows'],
        ['group', 'Transform Message', 'one zpl text per store, 120 groups'],
        ['each', 'For Each', 'one store at a time'],
        ['write', 'File Write', 'labels/store/labels_yyyyMMdd.zpl, one file per store'],
      ],
    },
    failAt: 'write',
    metrics: [
      { id: 'failed', label: 'Label writes failed', start: 11000, broken: 900, patched: -1400, fixed: -2000 },
      { id: 'opsRate', label: 'Share operations per second', start: 2300, broken: 100, patched: -300, fixed: -400 },
      { id: 'delivered', label: 'Stores with today labels (of 120)', start: 79, broken: 0, patched: 5, fixed: 12 },
    ],
    logs: {
      start: [
        ['INFO', 'label-exportFlow: 38000 shipments read, writing 64 at a time'],
        ['ERROR', 'label-exportFlow: file write failed for labels/S0412/SH884213.zpl: java.io.IOException: The semaphore timeout period has expired'],
      ],
      broken: [
        ['ERROR', 'label-exportFlow: file write failed for labels/S{n}/SH{n}.zpl: The semaphore timeout period has expired'],
        ['WARN', 'Store S{n}: label folder for 2026-11-03 is empty'],
      ],
      patched: [['INFO', 'label-exportFlow: labels for store S{n} written']],
      fixed: [['INFO', 'label-exportFlow: store S{n} written, 1 file, 316 labels, share at 41 operations per second']],
    },
    evidence: [
      { title: 'Azure Monitor, file share metrics, 01:00 to 01:20', text: 'Transactions per second   2,300   (share limit 1,000)\nSuccess E2E latency       from 8 ms to 31,000 ms\nResponse type             ClientThrottlingError  11,204' },
      { title: 'Files in labels after the run', text: 'labels/S0001 ... S0089   complete\nlabels/S0090 ... S0120   empty or partial\n26,914 of 38,000 files written' },
      { title: 'The flow in label-export.xml', text: LABEL_EXPORT },
    ],
    guide: {
      plain: {
        happened: 'The morning label export writes about 70 percent of its files and then every write times out. Stores print late or old labels.',
        why: 'The export writes 38,000 tiny files, 64 at a time. A file share handles about 1,000 operations a second, and the export asks for 2,300, so the share slows every request down.',
        goal: 'Write one label file for each store, one store at a time.',
      },
      terms: [
        ['Throttling', 'The share slows or refuses requests because they come too fast.'],
        ['Operations per second', 'How many small requests a share handles each second. One file write is several of them.'],
        ['Parallel For Each', 'A loop that runs many items at the same time.'],
        ['Group by', 'A DataWeave step that gathers rows with the same key, here the store.'],
      ],
      tools: [
        { id: 'monitor', title: 'Azure Monitor: share metrics 01:00 to 01:20', relevant: true, text: 'Transactions per second: 2,300 (limit 1,000)\nLatency: from 8 ms up to 31,000 ms\nClientThrottlingError: 11,204', says: 'The share is asked for more than twice its limit and answers with throttling errors.' },
        { id: 'files', title: 'The labels folder after the run', relevant: true, text: 'Stores 1 to 89: complete\nStores 90 to 120: empty or partial\n26,914 of 38,000 files written', says: 'The run stopped at about 70 percent, and the last stores have nothing.' },
        { id: 'xml', title: 'The flow in label-export.xml', relevant: true, text: 'parallel-foreach maxConcurrency 64\nfile:write one zpl file per shipment\n38,000 shipments', says: 'One file per shipment, 64 at a time, makes a huge number of small operations.' },
        { id: 'db', title: 'Database: Orders_DB', relevant: false, text: 'Shipments of the day: 38,000\nQuery time: 2.1 s\nConnection: ok', says: 'The query is quick. The database is not the slow part.' },
        { id: 'app', title: 'Runtime Manager: label-export', relevant: false, text: 'Status: Running\nCPU 38%   Memory 52%\nNo restarts', says: 'The app has CPU and memory to spare. The wait is on the share.' },
        { id: 'key', title: 'Share access of the app account', relevant: false, text: 'SMB sign in: ok\nPermissions: read, write', says: 'Access works. The first 27,000 files were written without trouble.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/label-export.xml in Anypoint Studio, Configuration XML tab.',
          'Delete the old file:config block. Remove: <file:config name="Label_Share"> <file:connection workingDir="/mnt/labels"/> </file:config>',
          'Add a transform that groups shipments by store. Add: <ee:transform doc:name="One zpl text per store"> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/java --- payload groupBy $.storeId pluck (rows, storeId) -> { storeId: storeId, zpl: rows map $.labelText joinBy "\\n" }]]></ee:set-payload> </ee:message> </ee:transform>',
          'Change parallel-foreach to foreach. Replace <parallel-foreach maxConcurrency="64"> with <foreach>',
          'Write one labels file per store. Replace \'labels/\' ++ payload.storeId ++ \'/\' ++ payload.shipmentId ++ \'.zpl\' with \'labels/\' ++ payload.storeId ++ \'/labels_\' ++ (now() as String {format: \'yyyyMMdd\'}) ++ \'.zpl\'',
          'Set the content to payload.zpl. Replace payload.labelText with payload.zpl',
          'Change the closing tag to </foreach>. Replace </parallel-foreach> with </foreach>',
        ],
        template: `[[cfg|<file:config name="Label_Share"> <file:connection workingDir="/mnt/labels"/> </file:config>]]

<flow name="label-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 5 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Orders_DB">...</db:select>
  [[grp|]]
  [[pf|<parallel-foreach maxConcurrency="64">]]
    <file:write config-ref="Label_Share"
        path="#[[[pth|'labels/' ++ payload.storeId ++ '/' ++ payload.shipmentId ++ '.zpl']]]">
      <file:content>#[[[ct|payload.labelText]]]</file:content>
    </file:write>
  [[pf2|</parallel-foreach>]]
</flow>`,
        pass: {
          cfg: ' ',
          grp: `<ee:transform doc:name="One zpl text per store"> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/java --- payload groupBy $.storeId pluck (rows, storeId) -> { storeId: storeId, zpl: rows map $.labelText joinBy "\\n" }]]></ee:set-payload> </ee:message> </ee:transform>`,
          pf: '<foreach>',
          pth: `'labels/' ++ payload.storeId ++ '/labels_' ++ (now() as String {format: 'yyyyMMdd'}) ++ '.zpl'`,
          ct: 'payload.zpl',
          pf2: '</foreach>',
        },
        fields: {
          cfg: { accept: (v) => v === '', note: 'Delete the old file:config block.' },
          grp: { accept: (v) => /<ee:transform\b/i.test(v) && /groupBy\s*\$\.storeId/.test(v) && /joinBy/.test(v), note: 'Add a transform that groups shipments by store.' },
          pf: { accept: (v) => /^<foreach\s*>$/i.test(v), note: 'Change parallel-foreach to foreach.' },
          pth: { accept: (v) => /storeId/.test(v) && /labels_/.test(v) && !/shipmentId/.test(v) && /\.zpl/.test(v), note: 'Write one labels file per store.' },
          ct: { accept: (v) => /^payload\.zpl$/.test(v), note: 'Set the content to payload.zpl.' },
          pf2: { accept: (v) => /^<\/foreach>$/i.test(v), note: 'Change the closing tag to </foreach>.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'label-exportFlow: 38400 shipments read, writing 64 at a time'],
          ['ERROR', 'label-exportFlow: file write failed: The semaphore timeout period has expired'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Run the export again by hand now for the 31 stores with empty folders', ok: true, note: 'Outside the busy hour the share has room, and the missing stores get their labels. The next peak day the 01:00 run is throttled in the same way.', log: [['INFO', 'Scheduler: label-exportFlow started by hand for stores S0090 to S0120'], ['INFO', 'label-exportFlow: 11086 labels written for 31 stores']] },
        { label: 'Restart label-export', ok: false, note: 'The restart does not run the export again, and the stores still have empty folders. When it runs, it makes 64 writes at a time as before.', log: [['INFO', 'Application restarted'], ['WARN', 'Store S0090: label folder for 2026-11-03 is empty']] },
        { label: 'Retry the failed files with Until Successful, 5 times', ok: false, note: 'Every retry is another operation on a share that is already over its limit. The retries add load, more writes time out, and the export takes hours.', log: [['ERROR', 'label-exportFlow: file write failed after 5 retries for labels/S0412/SH884213.zpl'], ['WARN', 'Azure Monitor: ClientThrottlingError 18,300']] },
      ],
      relapse: 9,
      back: [['INFO', 'label-exportFlow: 38400 shipments read, writing 64 at a time'], ['ERROR', 'label-exportFlow: file write failed: The semaphore timeout period has expired']],
    },
    permanent: {
      file: 'src/main/mule/label-export.xml',
      where: 'Anypoint Studio: label-exportFlow, the Parallel For Each and File Write',
      lang: 'xml',
      before: LABEL_EXPORT,
      options: [
        {
          label: 'Group the shipments by store and write one file per store, one store at a time',
          ok: true,
          note: 'The share gets 120 writes in place of 38,000, and each write is a bigger file. The load is far below the limit and the export stays steady when volume doubles. Stores read a single labels file for the day.',
          after: `<flow name="label-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 5 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Orders_DB">...</db:select>
  <ee:transform doc:name="One zpl text per store">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload groupBy $.storeId pluck (rows, storeId) -> {
  storeId: storeId,
  zpl: rows map $.labelText joinBy "\\n"
}]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <foreach>
    <file:write config-ref="Label_Share"
        path="#['labels/' ++ payload.storeId ++ '/labels_' ++ (now() as String {format: 'yyyyMMdd'}) ++ '.zpl']">
      <file:content>#[payload.zpl]</file:content>
    </file:write>
  </foreach>
</flow>`,
        },
        {
          label: 'Lower maxConcurrency from 64 to 16',
          ok: false,
          note: 'Fewer writes at a time slow the export, and the number of operations is the same. Each small file still costs a create, a write and a close, 38,000 times, so the export runs into the limit later in the hour.',
          after: `<parallel-foreach maxConcurrency="16">
  <file:write config-ref="Label_Share"
      path="#['labels/' ++ payload.storeId ++ '/' ++ payload.shipmentId ++ '.zpl']">
    <file:content>#[payload.labelText]</file:content>
  </file:write>
</parallel-foreach>`,
        },
        {
          label: 'Wrap the File Write in Until Successful with 10 retries and 5 seconds between them',
          ok: false,
          note: 'A retry against a throttled share is one more operation on the same share. The export gets slower and the stores still wait. The cause is the number of files, and a retry does not change it.',
          after: `<parallel-foreach maxConcurrency="64">
  <until-successful maxRetries="10" millisBetweenRetries="5000">
    <file:write config-ref="Label_Share"
        path="#['labels/' ++ payload.storeId ++ '/' ++ payload.shipmentId ++ '.zpl']">
      <file:content>#[payload.labelText]</file:content>
    </file:write>
  </until-successful>
</parallel-foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'label-exportFlow: 41200 shipments read, 120 stores'],
      ['INFO', 'label-exportFlow: store S0001 written, 1 file, 342 labels, share at 38 operations per second'],
      ['INFO', 'label-exportFlow: store S0120 written, 1 file, 301 labels, share at 41 operations per second'],
      ['INFO', 'label-exportFlow: 120 files written, 0 failed, done in 9 s'],
    ],
    second: {
      title: 'Shipments created after 01:00 get no label',
      symptom: 'Stores print the morning labels without trouble, and every shipment created after 01:00 has no label. Store S0033 packed 61 shipments by hand.',
      error: 'No error: the export is complete for the shipments it read at 01:00',
      log: [
        ['INFO', 'label-exportFlow: 120 files written, 0 failed, done in 9 s'],
        ['INFO', 'Share labels: 41 operations per second at 01:00'],
        ['WARN', 'Store S0412: shipment SH884520 created 05:42 is not in labels_20261127.zpl'],
        ['WARN', 'Store S0033: 61 shipments of the day have no label'],
      ],
      causes: [
        { label: 'The share is throttled again and drops some writes.', ok: false },
        { label: 'The grouping loses the labels of some stores.', ok: false },
        { label: 'The export runs once at 01:00, so shipments created later are never in a file.', ok: true },
        { label: 'The stores read the folder before the export has finished.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: the Scheduler and the Database Select of label-exportFlow, and an exported flag on SHIPMENTS',
      fix: [
        { label: 'Run the same export again at 12:00 and write over labels_20261127.zpl', ok: false, note: 'The store has already printed the morning labels from that file. A new file with the same name makes it print them again, and shipments after noon still have no label.', log: [['INFO', 'label-exportFlow: labels_20261127.zpl written again for 120 stores']] },
        { label: 'Switch the File Write to APPEND mode so later runs add to the day file', ok: false, note: 'A store that reads the file while a run appends gets a half block, and it cannot tell which labels it printed before.', log: [['WARN', 'Store S0412: labels_20261127.zpl changed while it was read, 342 labels printed again']] },
        { label: 'Move the export to 08:00 so more shipments exist when it runs', ok: false, note: 'Stores print from 06:00, so the morning has no labels at all. Shipments created after 08:00 still miss the file.' },
        { label: 'Run the export every 30 minutes, select only shipments not yet exported, write labels_yyyyMMdd_HHmm.zpl per store and mark those shipments as exported', ok: true, note: 'Each file holds new labels only. A run takes 9 seconds at about 40 operations per second, so 30 minutes apart stays far below the limit, and every shipment gets a label within half an hour.', log: [['INFO', 'label-exportFlow: 06:00 run, 212 new shipments, 41 stores written'], ['INFO', 'label-exportFlow: 06:30 run, 187 new shipments, 38 stores written']] },
      ],
      deployed: [['INFO', 'label-exportFlow: runs every 30 minutes, only shipments not yet exported']],
      lesson: 'The grouping fix made the export so fast that it could run all day, and the once a day schedule from the old slow export was the next limit. When a fix changes how long a job takes, look again at the schedule built around the old time.',
    },
    cause: 'The flow writes one small file per shipment, 38,000 files, with 64 at a time. Each file is several operations on the share (create, write, close, set attributes). That is far more than the 1,000 operations per second a share allows, so the share answers with throttling errors and the writes time out. A retry or a higher timeout only adds more operations.',
    runbook: {
      quick: 'Run the export again outside the peak minutes for the stores that are empty. Do not retry from inside the flow.',
      permanent: 'Cut the number of operations: group the records and write one file per store, in a sequential For Each. Keep the writes well under the share limit and leave room for growth.',
      where: ['src/main/mule/label-export.xml: the Transform Message, the For Each and the file:write of label-exportFlow'],
      prevent: ['Alert on ClientThrottlingError above 0 on the share', 'Load test a month end day (2 times the volume) before it happens'],
    },
  },

  {
    id: 'fileshare-stale-lock',
    title: 'A lock file left by a crashed run stops every later run',
    severity: 'P2',
    error: 'APP:LOCKED: prices.lock exists since 2026-10-30T04:31:07Z, run skipped',
    symptom: 'Price files stop being published. The app is up and the scheduler fires every 20 minutes, but every run logs a warning and ends. Stores show prices from Friday.',
    story:
      'price-publish builds the store price files every 20 minutes. To stop two runs from writing at the same time it writes locks/prices.lock to the publish file share at the start and deletes it at the end. On Friday at 04:31 the worker ran out of memory in the middle of a run and restarted, so the delete never happened. Every run since then finds the lock and skips. Nobody saw it until Monday, when stores asked why the weekend prices were not on the tills.',
    app: 'price-publish',
    flow: {
      name: 'price-publishFlow',
      steps: [
        ['src', 'Scheduler', 'every 20 minutes'],
        ['list', 'File List', 'locks'],
        ['check', 'Choice', 'prices.lock present, skip the run'],
        ['write', 'File Write', 'locks/prices.lock, then build and write the files'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every 20 minutes'],
        ['lock', 'Object Store Contains', 'prices-publish, entries expire after 3 hours'],
        ['check', 'Choice', 'lock held, skip the run'],
        ['write', 'Object Store Store', 'prices-publish, then build and write the files'],
        ['free', 'Object Store Remove', 'on success and on error'],
      ],
    },
    failAt: 'check',
    metrics: [
      { id: 'skipped', label: 'Runs skipped by the lock', start: 310, broken: 1, patched: 0, fixed: 0 },
      { id: 'age', label: 'Hours since prices were published', start: 94, broken: 2, patched: -30, fixed: -68 },
      { id: 'published', label: 'Price files published', start: 0, broken: 0, patched: 0.5, fixed: 1 },
    ],
    logs: {
      start: [
        ['WARN', 'price-publishFlow: locks/prices.lock exists since 2026-10-30T04:31:07Z, run skipped'],
        ['ERROR', 'APP:LOCKED: prices.lock exists since 2026-10-30T04:31:07Z, run skipped'],
      ],
      broken: [['WARN', 'price-publishFlow: locks/prices.lock exists, run {n} skipped, last publish 94 hours ago']],
      patched: [['INFO', 'price-publishFlow: prices for 118 stores published, lock removed']],
      fixed: [
        ['INFO', 'price-publishFlow: lock prices-publish set, building 118 store files'],
        ['INFO', 'price-publishFlow: prices for 118 stores published, lock removed'],
      ],
    },
    evidence: [
      { title: 'ls -l locks', text: '-rw-r--r--  1 mule  mule  27  Nov  6 04:31  prices.lock\n(today is Tuesday 3 Nov, the lock is 4 days old)' },
      { title: 'Mule runtime log, Friday 04:31', text: 'java.lang.OutOfMemoryError: Java heap space\nApplication price-publish stopped by the runtime, restarting' },
      { title: 'The flow in price-publish.xml', text: PRICE_LOCK },
    ],
    guide: {
      plain: {
        happened: 'Price files stopped being published on Friday. The app is up and runs every 20 minutes, but each run logs a warning and ends.',
        why: 'A run writes a lock file at the start and deletes it at the end. The app crashed in the middle on Friday, so the file stayed behind, and every later run sees it and skips.',
        goal: 'Keep the lock in an object store entry that expires.',
      },
      terms: [
        ['Lock', 'A marker that tells other runs that one run is working now, so they must not start.'],
        ['Stale lock', 'A lock left behind by a run that crashed and never released it.'],
        ['Object Store', 'A small key and value store inside Mule. Entries can expire after a time to live.'],
        ['TTL', 'Time to live. How long an entry stays before it disappears on its own.'],
      ],
      tools: [
        { id: 'locks', title: 'The locks folder on the share', relevant: true, text: '-rw-r--r--  prices.lock  27 bytes  Oct 30 04:31\nToday is Tuesday 3 Nov, so the file is 4 days old', says: 'The lock file is three days old. It was never deleted.' },
        { id: 'runtime', title: 'Runtime log of Friday 04:31', relevant: true, text: 'OutOfMemoryError: Java heap space\nApplication price-publish stopped by the runtime, restarting', says: 'The app crashed in the middle of a run, so the delete step never ran.' },
        { id: 'xml', title: 'The flow in price-publish.xml', relevant: true, text: 'file:list locks, then a choice on prices.lock\nfile:write locks/prices.lock at the start\nfile:delete locks/prices.lock at the end\nNo error handler, no time limit', says: 'The lock lives in a file with no time limit and no cleanup when a run fails.' },
        { id: 'sched', title: 'Runtime Manager: the scheduler', relevant: false, text: 'Scheduler: every 20 minutes\nLast fired: 3 minutes ago\nStatus: running', says: 'The scheduler fires on time. The runs start and then skip.' },
        { id: 'share', title: 'Azure portal: the publish share', relevant: false, text: 'Status: available\nQuota 100 GiB, used 8%', says: 'The share is healthy and has room.' },
        { id: 'db', title: 'Database: prices of the day', relevant: false, text: 'Prices for 118 stores: ready\nQuery time: 1.2 s', says: 'The prices are there. Nothing is wrong on the data side.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/price-publish.xml in Anypoint Studio, Configuration XML tab.',
          'Add the object store Publish_Locks with an entryTtl. Replace <file:config name="Publish_Share"> <file:connection workingDir="/mnt/publish"/> </file:config> with <os:object-store name="Publish_Locks" persistent="true" entryTtl="${lock.ttlMinutes}" entryTtlUnit="MINUTES"/>',
          'Replace the lock file list with os:contains. Replace <file:list config-ref="Publish_Share" directoryPath="locks"/> with <os:contains key="prices-publish" objectStore="Publish_Locks" target="locked"/>',
          'Test vars.locked in the choice. Replace sizeOf(payload filter ($.attributes.fileName == \'prices.lock\')) > 0 with vars.locked',
          'Say in the log that the lock is held. Replace prices.lock exists, run skipped with prices-publish lock held, run skipped',
          'Replace the lock file write with os:store. Replace <file:write config-ref="Publish_Share" path="locks/prices.lock"> <file:content>#[now() with <os:store key="prices-publish" objectStore="Publish_Locks"> <os:value>#[now()',
          'Close os:value and os:store. Replace </file:content> </file:write> with </os:value> </os:store>',
          'Replace the file delete with os:remove. Replace <file:delete config-ref="Publish_Share" path="locks/prices.lock"/> with <os:remove key="prices-publish" objectStore="Publish_Locks"/>',
          'Add an error handler that also removes the key. Add: <error-handler> <on-error-propagate> <os:remove key="prices-publish" objectStore="Publish_Locks"/> </on-error-propagate> </error-handler>',
        ],
        template: `[[cfg|<file:config name="Publish_Share"> <file:connection workingDir="/mnt/publish"/> </file:config>]]

<flow name="price-publishFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0/20 * * * ?"/>
    </scheduling-strategy>
  </scheduler>
  [[lst|<file:list config-ref="Publish_Share" directoryPath="locks"/>]]
  <choice>
    <when expression="#[[[w|sizeOf(payload filter ($.attributes.fileName == 'prices.lock')) > 0]]]">
      <logger level="WARN" message="[[lg|prices.lock exists, run skipped]]"/>
    </when>
    <otherwise>
      [[wr|<file:write config-ref="Publish_Share" path="locks/prices.lock"> <file:content>#[now()]]][[wr2|</file:content> </file:write>]]
      <flow-ref name="price-buildAndWriteFlow"/>
      [[del|<file:delete config-ref="Publish_Share" path="locks/prices.lock"/>]]
    </otherwise>
  </choice>
  [[eh|]]
</flow>`,
        pass: {
          cfg: `<os:object-store name="Publish_Locks" persistent="true" entryTtl="\${lock.ttlMinutes}" entryTtlUnit="MINUTES"/>`,
          lst: '<os:contains key="prices-publish" objectStore="Publish_Locks" target="locked"/>',
          w: 'vars.locked',
          lg: 'prices-publish lock held, run skipped',
          wr: '<os:store key="prices-publish" objectStore="Publish_Locks"> <os:value>#[now()',
          wr2: '</os:value> </os:store>',
          del: '<os:remove key="prices-publish" objectStore="Publish_Locks"/>',
          eh: '<error-handler> <on-error-propagate> <os:remove key="prices-publish" objectStore="Publish_Locks"/> </on-error-propagate> </error-handler>',
        },
        fields: {
          cfg: { accept: (v) => /^<os:object-store\b/i.test(v) && /persistent\s*=\s*["']true["']/i.test(v) && /entryTtl\s*=\s*["'](\$\{[\w.]+\}|[1-9]\d*)["']/.test(v) && /entryTtlUnit\s*=\s*["']\w+["']/.test(v), note: 'Add the object store Publish_Locks with an entryTtl.' },
          lst: { accept: (v) => /^<os:contains\b/i.test(v) && /key\s*=\s*["']prices-publish["']/.test(v) && /target\s*=\s*["']locked["']/.test(v), note: 'Replace the lock file list with os:contains.' },
          w: { accept: (v) => /^vars\.locked$/.test(v), note: 'Test vars.locked in the choice.' },
          lg: { accept: (v) => v.length > 0 && !/prices\.lock/.test(v), note: 'Say in the log that the lock is held.' },
          wr: { accept: (v) => /^<os:store\b/i.test(v) && /key\s*=\s*["']prices-publish["']/.test(v) && /<os:value>/i.test(v), note: 'Replace the lock file write with os:store.' },
          wr2: { accept: (v) => /<\/os:value>\s*<\/os:store>/i.test(v), note: 'Close os:value and os:store.' },
          del: { accept: (v) => /^<os:remove\b/i.test(v) && /key\s*=\s*["']prices-publish["']/.test(v), note: 'Replace the file delete with os:remove.' },
          eh: { accept: (v) => /<error-handler>/i.test(v) && /<on-error-propagate/i.test(v) && /<os:remove\b/i.test(v), note: 'Add an error handler that also removes the key.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'Mule runtime: java.lang.OutOfMemoryError in price-publishFlow, restarting'],
          ['WARN', 'price-publishFlow: the lock of the crashed run is still held, run skipped'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Check that no run is active, delete locks/prices.lock and start a run by hand', ok: true, note: 'The next run finds no lock and publishes at once. A crash in the middle of a run leaves a new lock behind and everything stops again.', log: [['INFO', 'PS> Remove-Item locks\\prices.lock'], ['INFO', 'price-publishFlow: lock set, building 118 store files'], ['INFO', 'price-publishFlow: prices for 118 stores published']] },
        { label: 'Restart price-publish', ok: false, note: 'The lock is a file on the share. The restart does not touch it, so the first run after the restart sees it and skips.', log: [['INFO', 'Application restarted'], ['WARN', 'price-publishFlow: locks/prices.lock exists, run skipped']] },
        { label: 'Change the scheduler to every 5 minutes so it recovers faster', ok: false, note: 'The runs only skip more often. The lock is still there and no price file is built.', log: [['INFO', 'Scheduler: price-publishFlow now every 5 minutes'], ['WARN', 'price-publishFlow: locks/prices.lock exists, run skipped']] },
      ],
      relapse: 9,
      back: [['ERROR', 'Mule runtime: java.lang.OutOfMemoryError in price-publishFlow, restarting'], ['WARN', 'price-publishFlow: locks/prices.lock exists, run skipped']],
    },
    permanent: {
      file: 'src/main/mule/price-publish.xml',
      where: 'Anypoint Studio: price-publishFlow, replace the lock file steps with an Object Store lock',
      lang: 'xml',
      before: PRICE_LOCK,
      options: [
        {
          label: 'Hold the lock in an Object Store entry with a time to live, and remove it on success and on error',
          ok: true,
          note: 'A normal run takes 25 minutes and the entry lives 3 hours. A crash cannot clear the entry, but it expires on its own and the next run goes ahead. No one has to find a file on the share.',
          after: `<os:object-store name="Publish_Locks" persistent="true"
    entryTtl="\${lock.ttlMinutes}" entryTtlUnit="MINUTES"/>

<flow name="price-publishFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0/20 * * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <os:contains key="prices-publish" objectStore="Publish_Locks" target="locked"/>
  <choice>
    <when expression="#[vars.locked]">
      <logger level="WARN" message="prices-publish lock held, run skipped"/>
    </when>
    <otherwise>
      <os:store key="prices-publish" objectStore="Publish_Locks">
        <os:value>#[now()]</os:value>
      </os:store>
      <flow-ref name="price-buildAndWriteFlow"/>
      <os:remove key="prices-publish" objectStore="Publish_Locks"/>
    </otherwise>
  </choice>
  <error-handler>
    <on-error-propagate>
      <os:remove key="prices-publish" objectStore="Publish_Locks"/>
    </on-error-propagate>
  </error-handler>
</flow>`,
        },
        {
          label: 'Delete locks/prices.lock in a flow that runs when the app starts',
          ok: false,
          note: 'Every start removes the lock, also when another worker is in the middle of a run during a rolling deploy. Two runs then write the same files. A crash without a restart of the app still leaves the lock.',
          after: `<flow name="price-lock-cleanupFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="86400000" startDelay="0"/>
    </scheduling-strategy>
  </scheduler>
  <file:delete config-ref="Publish_Share" path="locks/prices.lock"/>
</flow>

<flow name="price-publishFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0/20 * * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <file:list config-ref="Publish_Share" directoryPath="locks"/>
  <!-- same lock file steps as before -->
</flow>`,
        },
        {
          label: 'Ignore a lock file that is older than 60 minutes',
          ok: false,
          note: 'The lock file is written once and its time never changes. Month end runs take 95 minutes, so a live run is judged stale and a second run starts on top of it. The rule also trusts the clock of the share.',
          after: `<file:list config-ref="Publish_Share" directoryPath="locks"/>
<choice>
  <when expression="#[sizeOf(payload filter ($.attributes.fileName == 'prices.lock'
      and (now() - $.attributes.lastModifiedTime) < |PT60M|)) > 0]">
    <logger level="WARN" message="prices.lock is fresh, run skipped"/>
  </when>
  <otherwise>
    <file:write config-ref="Publish_Share" path="locks/prices.lock">
      <file:content>#[now()]</file:content>
    </file:write>
    <flow-ref name="price-buildAndWriteFlow"/>
    <file:delete config-ref="Publish_Share" path="locks/prices.lock"/>
  </otherwise>
</choice>`,
        },
      ],
    },
    retest: [
      ['ERROR', 'Mule runtime: java.lang.OutOfMemoryError in price-publishFlow, restarting'],
      ['INFO', 'price-publishFlow: lock prices-publish still held, run skipped'],
      ['INFO', 'Object Store: entry prices-publish expired after 180 minutes'],
      ['INFO', 'price-publishFlow: lock set, prices for 118 stores published, lock removed'],
    ],
    second: {
      title: 'A crashed run blocks publishing for 3 hours because the lock lives that long',
      symptom: 'A new crash at 04:31 stopped price publishing until 07:31. Stores opened at 06:00 with the prices of the day before.',
      error: 'No error: runs are skipped with a warning while the lock entry lives',
      log: [
        ['ERROR', 'Mule runtime: java.lang.OutOfMemoryError in price-publishFlow, restarting'],
        ['WARN', 'price-publishFlow: prices-publish lock held, run skipped, entry expires at 07:31'],
        ['WARN', 'Store tills: prices are 25 hours old at 06:00'],
      ],
      causes: [
        { label: 'The lock file is still on the share because the delete never ran.', ok: false },
        { label: 'The Object Store is full and cannot remove entries.', ok: false },
        { label: 'The scheduler stopped after the restart.', ok: false },
        { label: 'The entry time to live is 3 hours so it covers the longest run, and a crashed run holds the lock until that time ends.', ok: true },
      ],
      fixWhere: 'Anypoint Studio: price-publishFlow and the Publish_Locks object store, with a renew step inside the loop of store files',
      fix: [
        { label: 'Lower entryTtl to 30 minutes', ok: false, note: 'A month end run takes 95 minutes. The entry ends while the run is still alive, the next run starts on top of it, and two runs write the same price files.', log: [['WARN', 'price-publishFlow: lock expired during a live run, second run started']] },
        { label: 'Set the entry time to live to 10 minutes and renew the entry with Object Store Store after every store file the run writes', ok: true, note: 'A live run renews the lock every few seconds, so even a 95 minute run keeps it. A crashed run stops renewing, the lock ends 10 minutes later, and the next run goes ahead.', log: [['INFO', 'price-publishFlow: lock renewed, store 57 of 118 written'], ['INFO', 'Object Store: entry prices-publish expired after 10 minutes, next run started']] },
        { label: 'Delete the entry prices-publish in Runtime Manager when someone notices', ok: false, note: 'The prices wait for a person to find it. Nobody looks at 04:35 on a Saturday, and stores still open with old prices.' },
        { label: 'Remove the lock so every run goes ahead', ok: false, note: 'Two runs can then build and write the same files at the same time. The stores read half written prices.', log: [['ERROR', 'price-publishFlow: two runs write prices_0412.csv at the same time']] },
      ],
      deployed: [['INFO', 'price-publishFlow: lock entry lives 10 minutes and is renewed after every store file']],
      lesson: 'A fixed time to live has to be as long as the longest run, so it is also as long as the longest block after a crash. A lock that the run keeps renewing gives a long run and a short block.',
    },
    cause: 'The lock is a file that the flow writes at the start and deletes at the end. A crash between the two leaves the file on the share with nobody to remove it. Every later run sees the file, takes the safe road and skips, and only a warning is logged. The lock has no time limit, so one crash stops publishing until a person finds it.',
    runbook: {
      quick: 'Make sure no run is active, delete the lock and start a run by hand. Then check how long prices were stale.',
      permanent: 'Keep the lock in an Object Store with an entry TTL longer than the longest normal run, release it on success and on error, and alert when the lock blocks more than 2 runs in a row.',
      where: ['src/main/mule/price-publish.xml: the lock steps and the error handler of price-publishFlow', 'src/main/resources: the lock.ttlMinutes property'],
      prevent: ['Alert when no price file was published for 1 hour', 'Never keep a lock as a file without a time limit'],
    },
  },

  {
    id: 'fileshare-snapshot-restore-reload',
    title: 'A restore from a share snapshot loads 4,312 old orders again',
    severity: 'P1',
    error: 'java.sql.SQLIntegrityConstraintViolationException: ORA-00001: unique constraint (BRIGHT.UX_ORDERS_ORDER_NO) violated',
    symptom: 'After the share was restored, thousands of old order files fail with a unique key error, and the order lines of those orders are in the database twice.',
    story:
      'A person at Brightmart removed the order folder on the file share by mistake. IT restored it from a share snapshot at 14:05 by copying the files back, and every copied file got a modified time of 14:05. order-share-intake uses a watermark on the modified time, so it saw 4,312 new files and loaded all of them again. ORDERS has a unique key on ORDER_NO, so the header insert fails. ORDER_LINES has no such key, and the lines were inserted before the header, so each order now has its lines twice.',
    app: 'order-share-intake',
    flow: {
      name: 'order-intakeFlow',
      steps: [
        ['src', 'File On New or Updated File', 'in/order_*.xml, every 10 s, watermark on modified time'],
        ['read', 'Transform Message', 'XML to Java'],
        ['lines', 'Database Bulk insert', 'ORDER_LINES, no unique key'],
        ['hdr', 'Database Insert', 'ORDERS, unique key on ORDER_NO'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'File On New or Updated File', 'in/order_*.xml, every 10 s, watermark on modified time'],
        ['read', 'Transform Message', 'XML to Java'],
        ['idem', 'Idempotent Message Validator', 'orderNo, persistent store, 30 days'],
        ['lines', 'Database Bulk insert', 'ORDER_LINES'],
        ['hdr', 'Database Insert', 'ORDERS'],
      ],
    },
    failAt: 'hdr',
    metrics: [
      { id: 'dupLines', label: 'Order lines loaded twice', start: 9800, broken: 1400, patched: -2600, fixed: 0 },
      { id: 'errors', label: 'Orders failed on the unique key', start: 640, broken: 90, patched: -150, fixed: 0 },
      { id: 'clean', label: 'Order files loaded once', start: 0, broken: 0, patched: 0.5, fixed: 1 },
    ],
    logs: {
      start: [
        ['INFO', 'order-intakeFlow: 4312 files newer than the watermark, loading order_*.xml'],
        ['ERROR', 'order-intakeFlow: order_88213045.xml failed: ORA-00001: unique constraint (BRIGHT.UX_ORDERS_ORDER_NO) violated'],
      ],
      broken: [
        ['INFO', 'order-intakeFlow: order_{n}.xml, 3 lines inserted into ORDER_LINES'],
        ['ERROR', 'order-intakeFlow: order_{n}.xml failed: ORA-00001: unique constraint (BRIGHT.UX_ORDERS_ORDER_NO) violated'],
      ],
      patched: [['INFO', 'order-intakeFlow: order_{n}.xml loaded once, 3 lines']],
      fixed: [
        ['INFO', 'order-intakeFlow: order_{n}.xml already loaded, skipped by the idempotent validator'],
      ],
    },
    evidence: [
      { title: 'Get-ChildItem in | Sort LastWriteTime | Select -First 3', text: 'Name                  LastWriteTime\norder_SO-4001.xml    2026-11-02 14:05:12\norder_SO-4002.xml    2026-11-02 14:05:12\norder_88208813.xml    2026-11-02 14:05:12\n(the orders were created from 1 Sep to 1 Nov, the restore copied them at 14:05)' },
      { title: 'SELECT order_no, COUNT(*) FROM ORDER_LINES GROUP BY order_no, line_no HAVING COUNT(*) > 1', text: 'ORDER_NO    LINE_NO   COUNT(*)\n----------  --------  --------\nSO-4001           1         2\nSO-4001           2         2\n...                ...       ...\n9800 rows' },
      { title: 'The flow in order-share-intake.xml', text: ORDER_RELOAD },
    ],
    guide: {
      plain: {
        happened: 'After the order folder was restored from a snapshot, thousands of old order files were loaded again. Order lines are now in the database twice.',
        why: 'The listener reads files newer than its watermark. A restore copies files with a new modified time, so 4,312 old orders looked new. The lines table has no unique key, so the copies went in.',
        goal: 'Skip an order number that was already loaded.',
      },
      terms: [
        ['Snapshot', 'A saved copy of a file share at one moment. A restore copies files back from it.'],
        ['Idempotent', 'Safe to do twice: the second time changes nothing. Here a loaded order is skipped.'],
        ['Business key', 'A value that names a thing in the real world, such as the order number.'],
        ['Unique key', 'A database rule that refuses a second row with the same value.'],
        ['Object Store', 'A small store inside Mule. A persistent one keeps its entries after a restart.'],
      ],
      tools: [
        { id: 'files', title: 'The in folder after the restore', relevant: true, text: 'order_SO-4001.xml   modified 2026-11-02 14:05:12\norder_SO-4002.xml   modified 2026-11-02 14:05:12\nThe orders are from 1 Sep to 1 Nov, copied back at 14:05', says: 'All the old files carry the time of the restore, so the watermark treats them as new.' },
        { id: 'lines', title: 'Database: ORDER_LINES duplicates', relevant: true, text: 'ORDER_NO   LINE_NO   COUNT\nSO-4001   1         2\nSO-4001   2         2\n9,800 rows appear twice', says: 'The order lines are in the table twice.' },
        { id: 'xml', title: 'The flow in order-share-intake.xml', relevant: true, text: 'watermarkMode="MODIFIED_TIMESTAMP"\nbulk insert ORDER_LINES, then insert ORDERS\nNo check on the order number', says: 'The flow inserts the lines first and has no check for an order it has seen before.' },
        { id: 'rm', title: 'Runtime Manager: order-share-intake', relevant: false, text: 'Status: Running\nCPU 45%   Memory 51%\nRestarts: 0', says: 'The app is running and does what its settings tell it to do.' },
        { id: 'restore', title: 'Azure portal: the snapshot restore', relevant: false, text: 'Restore finished at 14:05\n4,312 files copied\nStatus: succeeded', says: 'The restore itself worked. The files are right, only their times changed.' },
        { id: 'queue', title: 'Warehouse system: new orders', relevant: false, text: 'New web orders keep arriving\nPick queue: filling as usual', says: 'New orders are not blocked. Only the old ones were repeated.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/order-share-intake.xml in Anypoint Studio, Configuration XML tab.',
          'Add the persistent object store Order_Ids. Replace <file:config name="Orders_Share"> <file:connection workingDir="${share.ordersRoot}"/> </file:config> with <os:object-store name="Order_Ids" persistent="true" entryTtl="30" entryTtlUnit="DAYS"/>',
          'Add an idempotent-message-validator on payload.orderNo. Add: <idempotent-message-validator idExpression="#[payload.orderNo]" objectStore="Order_Ids"/>',
          'Add an on-error-continue for VALIDATION:DUPLICATE_MESSAGE. Add: <error-handler> <on-error-continue type="VALIDATION:DUPLICATE_MESSAGE"> <logger level="INFO" message="order already loaded, skipped"/> </on-error-continue> </error-handler>',
        ],
        template: `[[cfg|<file:config name="Orders_Share"> <file:connection workingDir="\${share.ordersRoot}"/> </file:config>]]

<flow name="order-intakeFlow">
  <file:listener config-ref="Orders_Share" directory="in"
      watermarkMode="MODIFIED_TIMESTAMP">
    <scheduling-strategy>
      <fixed-frequency frequency="10000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="order_*.xml"/>
  </file:listener>
  <ee:transform doc:name="XML to Java"/>
  [[idem|]]
  <db:bulk-insert config-ref="Orders_DB">INSERT INTO ORDER_LINES ...</db:bulk-insert>
  <db:insert config-ref="Orders_DB">INSERT INTO ORDERS ...</db:insert>
  [[eh|]]
</flow>`,
        pass: {
          cfg: `<os:object-store name="Order_Ids" persistent="true" entryTtl="30" entryTtlUnit="DAYS"/>`,
          idem: `<idempotent-message-validator idExpression="#[payload.orderNo]" objectStore="Order_Ids"/>`,
          eh: `<error-handler> <on-error-continue type="VALIDATION:DUPLICATE_MESSAGE"> <logger level="INFO" message="order already loaded, skipped"/> </on-error-continue> </error-handler>`,
        },
        fields: {
          cfg: { accept: (v) => { const m = v.match(/entryTtl\s*=\s*["'](\d+)["']/); return /^<os:object-store\b/i.test(v) && /persistent\s*=\s*["']true["']/i.test(v) && !!m && /entryTtlUnit\s*=\s*["']DAYS["']/i.test(v) && Number(m[1]) >= 7 }, note: 'Add the persistent object store Order_Ids.' },
          idem: { accept: (v) => /^<idempotent-message-validator\b/i.test(v) && /idExpression\s*=\s*["']#\[payload\.orderNo\]["']/.test(v) && /objectStore\s*=\s*["']Order_Ids["']/.test(v), note: 'Add an idempotent-message-validator on payload.orderNo.' },
          eh: { accept: (v) => /<error-handler>/i.test(v) && /on-error-continue[^>]*VALIDATION:DUPLICATE_MESSAGE/i.test(v), note: 'Add an on-error-continue for VALIDATION:DUPLICATE_MESSAGE.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'Share: snapshot restore of in from 2026-11-02 completed, 112 files copied'],
          ['ERROR', 'order-intakeFlow: order_88213046.xml failed: ORA-00001: unique constraint (BRIGHT.UX_ORDERS_ORDER_NO) violated'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Stop the flow, delete the second copy of the order lines loaded after 14:05, then start the flow', ok: true, note: 'The listener has already moved its watermark past 14:05, so the restored files are not read again and the lines are right. The next restore or copy that touches the files repeats the problem.', log: [['INFO', 'Runtime Manager: flow order-intakeFlow stopped'], ['INFO', 'DELETE FROM ORDER_LINES second copies loaded after 14:05: 9800 rows'], ['INFO', 'Runtime Manager: flow order-intakeFlow started']] },
        { label: 'Delete the files in the in folder so nothing is read again', ok: false, note: 'The orders that are real and new during the restore are deleted as well, and the doubled lines stay in the database.', log: [['WARN', 'Warehouse system: orders 88213101 to 88213140 are missing from the pick queue']] },
        { label: 'Restart order-share-intake', ok: false, note: 'The watermark is kept in a persistent store, and the files that are not yet loaded are loaded again in the same way. The unique key error stays.', log: [['INFO', 'Application restarted'], ['ERROR', 'order-intakeFlow: order_88213046.xml failed: ORA-00001: unique constraint violated']] },
      ],
      relapse: 9,
      back: [['INFO', 'Share: snapshot restore of in from 2026-11-02 completed, 112 files copied'], ['ERROR', 'order-intakeFlow: order_88213046.xml failed: ORA-00001: unique constraint (BRIGHT.UX_ORDERS_ORDER_NO) violated']],
    },
    permanent: {
      file: 'src/main/mule/order-share-intake.xml',
      where: 'Anypoint Studio: order-intakeFlow, add an Idempotent Message Validator after the Transform Message',
      lang: 'xml',
      before: ORDER_RELOAD,
      options: [
        {
          label: 'Add an Idempotent Message Validator on the order number with a persistent Object Store and a 30 day TTL',
          ok: true,
          note: 'The order number is the business key, so a file that is copied again carries a number the flow has seen and is skipped before any insert. File times do not matter any more. A restore, a copy or a touched file can no longer load an order twice.',
          after: `<os:object-store name="Order_Ids" persistent="true"
    entryTtl="30" entryTtlUnit="DAYS"/>

<flow name="order-intakeFlow">
  <file:listener config-ref="Orders_Share" directory="in"
      watermarkMode="MODIFIED_TIMESTAMP">
    <scheduling-strategy>
      <fixed-frequency frequency="10000"/>
    </scheduling-strategy>
    <file:matcher filenamePattern="order_*.xml"/>
  </file:listener>
  <ee:transform doc:name="XML to Java"/>
  <idempotent-message-validator idExpression="#[payload.orderNo]"
      objectStore="Order_Ids"/>
  <db:bulk-insert config-ref="Orders_DB">INSERT INTO ORDER_LINES ...</db:bulk-insert>
  <db:insert config-ref="Orders_DB">INSERT INTO ORDERS ...</db:insert>
  <error-handler>
    <on-error-continue type="VALIDATION:DUPLICATE_MESSAGE">
      <logger level="INFO" message="order already loaded, skipped"/>
    </on-error-continue>
  </error-handler>
</flow>`,
        },
        {
          label: 'Change watermarkMode to CREATED_TIMESTAMP',
          ok: false,
          note: 'A copy back from a snapshot sets a new creation time as well, so the 4,312 files are new again. It also stops the flow from seeing an order file that is updated in place.',
          after: `<file:listener config-ref="Orders_Share" directory="in"
    watermarkMode="CREATED_TIMESTAMP">
  <scheduling-strategy>
    <fixed-frequency frequency="10000"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="order_*.xml"/>
</file:listener>`,
        },
        {
          label: 'Put both inserts in one transaction',
          ok: false,
          note: 'The failed header insert now rolls back the lines, so the lines are not doubled. The 4,312 files still all fail and page the team, and the flow cannot tell a copied file from an order that was changed on purpose.',
          after: `<file:listener config-ref="Orders_Share" directory="in"
    watermarkMode="MODIFIED_TIMESTAMP">
  <scheduling-strategy>
    <fixed-frequency frequency="10000"/>
  </scheduling-strategy>
  <file:matcher filenamePattern="order_*.xml"/>
</file:listener>
<ee:transform doc:name="XML to Java"/>
<try transactionalAction="ALWAYS_BEGIN">
  <db:bulk-insert config-ref="Orders_DB">INSERT INTO ORDER_LINES ...</db:bulk-insert>
  <db:insert config-ref="Orders_DB">INSERT INTO ORDERS ...</db:insert>
</try>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Share: snapshot restore of in from 2026-11-12 completed, 640 files copied'],
      ['INFO', 'order-intakeFlow: 640 files newer than the watermark'],
      ['INFO', 'order-intakeFlow: order_88101207.xml already loaded, skipped by the idempotent validator'],
      ['INFO', 'order-intakeFlow: 640 files read, 0 loaded, 640 skipped, ORDER_LINES unchanged'],
    ],
    second: {
      title: 'Orders that failed during a database outage are skipped when the shop sends them again',
      symptom: 'The orders database was down for 7 minutes at 11:02. The shop sent the failed orders again, and the flow skips them as already loaded. 212 orders never reach the warehouse.',
      error: 'No error: order_88413300.xml already loaded, skipped by the idempotent validator',
      log: [
        ['ERROR', 'order-intakeFlow: order_88413300.xml failed: ORA-12541: TNS no listener'],
        ['INFO', 'Web shop: order_88413300.xml sent again after the failure alert'],
        ['INFO', 'order-intakeFlow: order_88413300.xml already loaded, skipped by the idempotent validator'],
        ['WARN', 'Warehouse system: 212 orders from 11:02 to 11:09 are not in the pick queue'],
      ],
      causes: [
        { label: 'The validator stores the order number before the inserts run, so an order that failed counts as loaded.', ok: true },
        { label: 'The key entries have expired, so old files are loaded again.', ok: false },
        { label: 'The watermark skips the resent files because their time is old.', ok: false },
        { label: 'The unique key on ORDERS rejects the resent files.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: order-intakeFlow, replace the validator with Object Store Contains before the inserts and Object Store Store after the header insert',
      fix: [
        { label: 'Shorten the TTL of the Order_Ids store to 1 hour', ok: false, note: 'A resend within the hour is still skipped, and the 30 days of protection against restored files is gone. The root of the problem is when the key is stored.', log: [['INFO', 'order-intakeFlow: order_88413301.xml already loaded, skipped by the idempotent validator']] },
        { label: 'Wrap the two inserts in Until Successful with 5 retries', ok: false, note: 'A 7 minute outage is longer than 5 quick retries, so the order still fails. The key was stored before the retries began, so the resend is skipped too.', log: [['ERROR', 'order-intakeFlow: order_88413300.xml failed after 5 retries: ORA-12541']] },
        { label: 'Replace the validator with Object Store Contains before the inserts, and store the order number with Object Store Store after the header insert has worked', ok: true, note: 'A failed order never reaches the store, so the shop can send it again and it loads. A copy of a loaded order finds its key and is skipped. The key means the order is loaded and nothing less.', log: [['INFO', 'order-intakeFlow: order_88413300.xml loaded, order number 88413300 stored'], ['INFO', 'order-intakeFlow: order_88413301.xml loaded, order number 88413301 stored']] },
        { label: 'Turn the validator off for files that the shop sends again', ok: false, note: 'The shop does not mark a resend, and a file copied back from a snapshot looks the same. The doubled order lines from the restore come back.', log: [['ERROR', 'order-intakeFlow: order_SO-4001.xml failed: ORA-00001: unique constraint violated']] },
      ],
      deployed: [['INFO', 'order-intakeFlow: order number stored only after the header insert worked']],
      lesson: 'The validator was the right fix for copied files, and it records an order as done before the work is done. A key store must only remember what succeeded. Test the failure case too: stop the database on purpose and send the file again.',
    },
    cause: 'The watermark is the modified time of the file, and a copy from a snapshot sets a new modified time on every file. All 4,312 old orders looked new. The flow had no check on the order number, so the lines went into a table with no unique key before the header insert failed on its unique key. The data was only half protected.',
    runbook: {
      quick: 'Stop the flow, delete the second copy of the lines loaded after the restore, and start the flow again.',
      permanent: 'Add an Idempotent Message Validator on the business key (the order number) with a persistent Object Store and a TTL longer than the longest copy of files you expect.',
      where: ['src/main/mule/order-share-intake.xml: the validator and the os:object-store before the inserts of order-intakeFlow'],
      prevent: ['Put a unique key on ORDER_LINES (ORDER_NO, LINE_NO)', 'Tell the share owners to move files back with preserved times, or to announce a restore first'],
    },
  },
]
