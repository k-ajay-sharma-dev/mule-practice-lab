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
  <file:list config-ref="Publish_Share" directory="locks"/>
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
      { title: 'SELECT file_name, COUNT(*) FROM RETURNS_STG GROUP BY file_name', text: 'FILE_NAME                       COUNT(*)\n------------------------------  --------\nreturns_20261103_0200.csv            612\n(the file holds 248 returns at 02:15)' },
      { title: 'The listener in returns-intake.xml', text: RETURNS_LISTENER },
    ],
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
      file: 'src/main/mule/returns-intake.xml',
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
    cause: 'The listener picks the csv while the warehouse system still has it open. Reading is allowed, so the rows load. The move needs delete access, which the writer does not share, so the move fails and the file stays in the folder. Each poll reads it again with more rows and loads them all again.',
    runbook: {
      quick: 'Stop the flow, let the writer close the file, remove the rows that file loaded, and start the flow so it loads the file once.',
      permanent: 'Agree a trigger file with the writer: it writes returns_x.done after it closes returns_x.csv. The listener matches *.done, reads the csv by name, and moves both to archive.',
      where: ['src/main/mule/returns-intake.xml: the file:listener matcher and the read of the csv', 'The warehouse system export settings: write the .done file after the csv is closed'],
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
      { title: 'The flow in invoice-export.xml', text: EXPORT_FLOW },
    ],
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
      file: 'src/main/mule/archive-housekeeping.xml',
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
    cause: 'Every invoice was written twice and the archive copy was never removed. Over three years the archive grew to the 100 GiB quota of the share. Azure Files then refuses every write, which the File connector reports as No space left on device.',
    runbook: {
      quick: 'Raise the share quota in the portal or with az storage share-rm update. The writes work again at once.',
      permanent: 'Agree a retention with the business and add a housekeeping flow: a nightly scheduler, file:list on archive with a matcher on notUpdatedInTheLast, and a delete per file. Keep the retention days in properties.',
      where: ['src/main/mule/archive-housekeeping.xml: the new flow and the file:matcher', 'src/main/resources/config-prod.yaml: archive.retentionDays', 'Azure portal: the quota of the invoices share'],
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
      { title: 'The write in claims-export.xml', text: CLAIM_WRITE },
    ],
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
      file: 'src/main/mule/claims-export.xml',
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
    cause: 'The file name is built from free text in the CRM. A customer name with a colon and a question mark gives a path that Windows and Azure Files refuse, so the write fails with FILE:ILLEGAL_PATH. On Error Propagate stops the whole run, and the claim is selected first again on the next run.',
    runbook: {
      quick: 'Have the customer name corrected in the source, then rerun the export.',
      permanent: 'Never use free text as a file name as it is. Put the stable id first, replace the characters \\ / : * ? " < > | and control characters, remove trailing dots and spaces, and cap the length.',
      where: ['src/main/mule/claims-export.xml: a set-variable fileName before the file:write', 'Or a shared DataWeave module safeFileName.dwl used by every flow that writes files'],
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
      { title: 'The listener in pod-intake.xml', text: POD_LISTENER },
    ],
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
      file: 'src/main/mule/pod-intake.xml',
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
    cause: 'The listener keeps the newest modified time it has seen and only reads files newer than that. AzCopy keeps the times from the depot server, so files that arrive late carry times from hours ago. They are older than the watermark and the listener skips them without a word.',
    runbook: {
      quick: 'Set the last write time of the late files to now, so they pass the watermark on the next poll.',
      permanent: 'Do not rely on file times you do not control. Set watermarkMode="DISABLED" and mark each file as done by moving it to a processed folder after the load.',
      where: ['src/main/mule/pod-intake.xml: watermarkMode and moveToDirectory on the file:listener'],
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
      'price-share-export runs on a Linux VM and writes one price file per store to the prices file share, mounted at /mnt/prices. The store systems read their file at 05:00. The VM was patched and rebooted at 03:50. The mount failed because the network was not ready yet. At 04:30 the flow wrote 48 price files, all with success, and the stores found nothing new.',
    app: 'price-share-export',
    flow: {
      name: 'price-exportFlow',
      steps: [
        ['src', 'Scheduler', 'every day at 04:30'],
        ['db', 'Database Select', 'prices of the day per store'],
        ['csv', 'Transform Message', 'Java to CSV'],
        ['write', 'File Write', 'store-prices/prices_store.csv, creates the folder'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every day at 04:30'],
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
      { title: '/etc/fstab', text: '//\${share.account}.file.core.windows.net/prices /mnt/prices cifs credentials=/etc/smbcredentials/prices.cred,vers=3.1.1,serverino 0 0' },
      { title: 'The flow in price-export.xml', text: PRICE_WRITE },
    ],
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
      file: 'src/main/mule/price-export.xml',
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
    cause: 'The mount failed at boot, so /mnt/prices was an empty folder on the root disk. The File connector cannot tell a mount point from a folder. createParentDirectories made the store-prices folder there and every write succeeded on the local disk, where the stores never look.',
    runbook: {
      quick: 'Move the files off the mount point, mount the share, copy the files onto it and have the stores reload.',
      permanent: 'Make the flow prove the share is there: read a marker file that exists only on the share, set createParentDirectories="false" on the write, and alert on FILE:ILLEGAL_PATH. On the VM, mount with _netdev, nofail and x-systemd.automount.',
      where: ['src/main/mule/price-export.xml: the marker read, the file:write and the error handler', '/etc/fstab on the Mule VM: the mount options of /mnt/prices'],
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
      { title: 'The listener in order-intake.xml', text: ORDER_LISTENER },
    ],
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
      file: 'src/main/mule/order-intake.xml',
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
    cause: 'The listener lists the whole folder at every poll, and the matcher and the watermark only run on that full list. Nothing ever left the in folder, so each poll listed 212,000 entries over SMB. A poll that takes 95 seconds cannot keep a 10 second frequency, and new orders wait behind it.',
    runbook: {
      quick: 'Move the old files out of the folder the listener reads and restart the flow. The listing is short again until the folder refills.',
      permanent: 'Keep the listened folder small. Move each file to processed after the load with moveToDirectory, turn the watermark off, and add a nightly flow that moves processed files into monthly archive folders.',
      where: ['src/main/mule/order-intake.xml: the file:listener attributes and the new order-archiveFlow', 'src/main/resources/config-prod.yaml: the retention of the archive'],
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
      { title: 'Write times from the share log', text: '04:15:02.114  stock-store-export    APPEND  ready/adjustments_20261103.csv  218 KB\n04:15:02.121  stock-dc-export       APPEND  ready/adjustments_20261103.csv  96 KB\n(both apps run on a 5 minute schedule that starts at 04:00)' },
      { title: 'The flow in stock-adjust.xml', text: STOCK_WRITE },
    ],
    quick: {
      options: [
        { label: 'Pause stock-dc-export, rebuild today\'s file from the stock tables with a one-off run of stock-store-export, and start stock-dc-export after the load', ok: true, note: 'One writer at a time gives a clean file, and the replenishment load accepts it. The two apps still share the same name tomorrow, and the next time both run in the same minute the rows mix again.', log: [['INFO', 'Runtime Manager: stock-dc-export stopped'], ['INFO', 'stock-adjustFlow: file rebuilt, 4930 rows written to ready/adjustments_20261103.csv'], ['INFO', 'Replenishment load: adjustments_20261103.csv, 4930 rows loaded']] },
        { label: 'Delete adjustments_20261103.csv and wait for the next runs', ok: false, note: 'The adjustments already sent are marked as done in the database, so they are never written again. The file starts again with only the rows of the next runs.', log: [['INFO', 'PS> Remove-Item ready\\adjustments_20261103.csv'], ['WARN', 'stock-adjustFlow: 0 adjustments to append, 4718 are marked as sent']] },
        { label: 'Restart both apps', ok: false, note: 'The cut rows are already in the file, and both apps go on appending to the same file on the same schedule.', log: [['INFO', 'Application restarted'], ['INFO', 'stock-adjustFlow: 41 adjustments appended to ready/adjustments_20261103.csv']] },
      ],
      relapse: 8,
      back: [['INFO', 'stock-store-export and stock-dc-export both run at 04:15:00'], ['ERROR', 'Replenishment load: adjustments_20261104.csv rejected, cut row near line {n}']],
    },
    permanent: {
      file: 'src/main/mule/stock-adjust.xml',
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
      ['INFO', 'stock-store-export and stock-dc-export both run at 04:15:00'],
      ['INFO', 'stock-adjustFlow: ready/adjustments_stock-store-export_20261104_041500.csv written, 218 rows'],
      ['INFO', 'stock-adjustFlow: ready/adjustments_stock-dc-export_20261104_041500.csv written, 96 rows'],
      ['INFO', 'Replenishment load: 2 files, 314 rows loaded, 0 rejected'],
    ],
    cause: 'Both apps append to the same file name. An append is not one step for the share: each writer opens the file, goes to the end and writes its block. Two blocks written in the same moment from two servers land in the middle of each other, and the file holds half rows. The apps see no error, because every write works.',
    runbook: {
      quick: 'Stop one app, rebuild the day file from the stock tables with a single writer, and start the app again after the load.',
      permanent: 'Never let two writers share a file. Write one new file per app and per run with mode CREATE_NEW and a name that holds the app and the time, and let the reader take the whole folder.',
      where: ['src/main/mule/stock-adjust.xml in both apps: the path and mode of the file:write', 'The replenishment load settings: the file pattern adjustments_*.csv'],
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
      'Every night settlement-share-export writes the freight settlement for Bayline Carriers to ready/settlement_YYYYMMDD.csv on the settlement file share. It selects 48,210 rows and appends them in batches of 500, which takes about 12 minutes. The Bayline system polls ready every 5 minutes and loads any settlement file it finds. At 04:05 it found the file with 21,500 rows, loaded it and marked the day as done. The other 26,710 rows are missing from the carrier invoices.',
    app: 'settlement-share-export',
    flow: {
      name: 'settlement-exportFlow',
      steps: [
        ['src', 'Scheduler', 'every day at 04:00'],
        ['db', 'Database Select', 'settlement rows of the day'],
        ['each', 'For Each', 'batches of 500 rows'],
        ['write', 'File Write', 'APPEND to ready/settlement_yyyyMMdd.csv'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every day at 04:00'],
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
        ['WARN', 'Bayline load: settlement_20261103.csv loaded at 04:05, control total mismatch, header says 48210 rows, file has 21500'],
      ],
      broken: [
        ['INFO', 'settlement-exportFlow: batch {n} of 97 written to ready/settlement_20261103.csv'],
        ['WARN', 'Bayline load: settlement_20261103.csv is marked as done for 2026-11-03, later rows are ignored'],
      ],
      patched: [['INFO', 'Bayline load: settlement_20261103.csv, 48210 rows loaded, control total matches']],
      fixed: [['INFO', 'settlement-exportFlow: tmp/settlement_{n}.csv complete, 48210 rows, moved to ready']],
    },
    evidence: [
      { title: 'Share log, ready/settlement_20261103.csv', text: '04:00:41  settlement-share-export  CREATE   settlement_20261103.csv\n04:05:03  bayline-load            OPEN     settlement_20261103.csv  size 10.2 MB\n04:12:36  settlement-share-export  CLOSE    settlement_20261103.csv  size 23.0 MB\n(the file grows by 0.24 MB every 7 seconds)' },
      { title: 'Bayline load report', text: 'FILE                      ROWS_HEADER  ROWS_FILE  STATUS\nsettlement_20261103.csv   48210        21500      LOADED, day closed\n(the control total is only a warning in their load)' },
      { title: 'The flow in settlement-export.xml', text: SETTLEMENT_WRITE },
    ],
    quick: {
      options: [
        { label: 'Ask Bayline to reopen 2026-11-03 and load the file again now that it is complete', ok: true, note: 'The 48,210 rows reach the carrier invoices. The export is as slow tomorrow, and the carrier finds half a file again if its poll falls inside the 12 minutes.', log: [['INFO', 'Bayline load: day 2026-11-03 reopened'], ['INFO', 'Bayline load: settlement_20261103.csv, 48210 rows loaded, control total matches']] },
        { label: 'Run settlement-exportFlow again', ok: false, note: 'The new run appends all rows again to the same file, so the file holds the day twice, and Bayline has already closed the day.', log: [['INFO', 'settlement-exportFlow: batch 1 of 97 written to ready/settlement_20261103.csv'], ['WARN', 'Bayline load: day 2026-11-03 is closed, file ignored']] },
        { label: 'Delete ready/settlement_20261103.csv', ok: false, note: 'Bayline already loaded the half file, so the rows stay half loaded. Nothing is written again until tomorrow night.', log: [['INFO', 'PS> Remove-Item ready\\settlement_20261103.csv'], ['WARN', 'Bayline load: no settlement file for 2026-11-03']] },
      ],
      relapse: 10,
      back: [['INFO', 'settlement-exportFlow: batch 31 of 97 written to ready/settlement_20261104.csv'], ['WARN', 'Bayline load: settlement_20261104.csv loaded at 04:05, control total mismatch, header says 47980 rows, file has 15500']],
    },
    permanent: {
      file: 'src/main/mule/settlement-export.xml',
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
      ['INFO', 'Bayline load polls ready at 04:05'],
      ['DEBUG', 'settlement-exportFlow: batch 43 of 97 written to tmp/settlement_20261104.csv, ready is empty'],
      ['INFO', 'settlement-exportFlow: tmp/settlement_20261104.csv complete, 47980 rows, moved to ready'],
      ['INFO', 'Bayline load: settlement_20261104.csv, 47980 rows loaded, control total matches'],
    ],
    cause: 'The flow appends each batch straight into the folder the carrier polls, so the file is visible from the first batch. Writing 97 batches takes 12 minutes, and the carrier polls every 5 minutes. It found a growing file, loaded what was there and closed the day. Mule saw no error, because every append worked.',
    runbook: {
      quick: 'Wait until the export has finished, then have Bayline reopen the day and load the complete file.',
      permanent: 'Never build a file in the folder another system reads. Append to a tmp folder on the same share, then use file:move to ready after the last batch. A rename inside one share is a single step.',
      where: ['src/main/mule/settlement-export.xml: the path of the file:write and the new file:move after the foreach'],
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
    error: 'java.nio.file.NoSuchFileException: in/status_20261110_0900.csv',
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
        ['INFO', 'carrier-statusFlow: worker 0 picked in/status_20261110_0900.csv, 312 rows, bulk insert into TRACKING_EVENTS done'],
        ['INFO', 'carrier-statusFlow: worker 1 picked in/status_20261110_0900.csv, 312 rows, bulk insert into TRACKING_EVENTS done'],
        ['ERROR', 'carrier-statusFlow: worker 1 post action failed, could not move in/status_20261110_0900.csv: java.nio.file.NoSuchFileException'],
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
      { title: 'Runtime Manager, carrier-status-intake', text: 'Workers: 2 (0.2 vCore each)\nWorker 0   Running   primary\nWorker 1   Running\n(the app was scaled from 1 to 2 workers on 3 Nov)' },
      { title: 'SELECT file_name, event_id, COUNT(*) FROM TRACKING_EVENTS GROUP BY file_name, event_id HAVING COUNT(*) > 1', text: 'FILE_NAME                  EVENT_ID     COUNT(*)\n-------------------------  -----------  --------\nstatus_20261110_0900.csv   BC-7731204          2\nstatus_20261110_0900.csv   BC-7731205          2\n...                        ...                 ...\n1840 rows' },
      { title: 'The listener in carrier-status.xml', text: STATUS_LISTENER },
    ],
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
      file: 'src/main/mule/carrier-status.xml',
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
    cause: 'The File listener polls on every worker unless it is told to run on one. With 2 workers both of them list the in folder, both find the same file, and both load it before one of them moves it. The loser of the race fails on the move with a missing file, and the table has every event twice.',
    runbook: {
      quick: 'Run the app on one worker and remove the second copy of each event, until the listener is limited to the primary node.',
      permanent: 'Set primaryNodeOnly="true" on every polling source (File, SFTP, Database listeners) that must run once, so extra workers add availability and not duplicates.',
      where: ['src/main/mule/carrier-status.xml: the file:listener of carrier-statusFlow'],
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
      'Every morning at 05:00 label-export reads the shipments of the day from ORDERS_DB and writes one small zpl file per shipment to the label file share, 38,000 files for 120 stores. It writes 64 files at a time with a parallel For Each. Stores pick up their folder at 06:00. Since the Black Friday volume started the export fails around the 27,000th file, and the share shows its transaction limit being hit.',
    app: 'label-export',
    flow: {
      name: 'label-exportFlow',
      steps: [
        ['src', 'Scheduler', 'daily at 05:00'],
        ['db', 'Database Select', 'shipments of the day, 38,000 rows'],
        ['par', 'Parallel For Each', '64 at a time'],
        ['write', 'File Write', 'labels/store/shipment.zpl, one file each'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'daily at 05:00'],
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
        ['WARN', 'Store S{n}: label folder for 2026-11-27 is empty at 06:00'],
      ],
      patched: [['INFO', 'label-exportFlow: labels for store S{n} written']],
      fixed: [['INFO', 'label-exportFlow: store S{n} written, 1 file, 316 labels, share at 41 operations per second']],
    },
    evidence: [
      { title: 'Azure Monitor, file share metrics, 05:00 to 05:20', text: 'Transactions per second   2,300   (share limit 1,000)\nSuccess E2E latency       from 8 ms to 31,000 ms\nResponse type             ClientThrottlingError  11,204' },
      { title: 'Files in labels after the run', text: 'labels/S0001 ... S0089   complete\nlabels/S0090 ... S0120   empty or partial\n26,914 of 38,000 files written' },
      { title: 'The flow in label-export.xml', text: LABEL_EXPORT },
    ],
    quick: {
      options: [
        { label: 'Run the export again by hand at 07:00 for the 31 stores with empty folders', ok: true, note: 'Outside the busy hour the share has room, and the missing stores get their labels. The next peak day the 05:00 run is throttled in the same way.', log: [['INFO', 'Scheduler: label-exportFlow started by hand for stores S0090 to S0120'], ['INFO', 'label-exportFlow: 11086 labels written for 31 stores']] },
        { label: 'Restart label-export', ok: false, note: 'The restart does not run the export again, and the stores still have empty folders. When it runs, it makes 64 writes at a time as before.', log: [['INFO', 'Application restarted'], ['WARN', 'Store S0090: label folder for 2026-11-27 is empty']] },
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
    error: 'APP:LOCKED: prices.lock exists since 2026-11-06T04:31:07Z, run skipped',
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
      { id: 'age', label: 'Hours since prices were published', start: 68, broken: 2, patched: -30, fixed: -68 },
      { id: 'published', label: 'Price files published', start: 0, broken: 0, patched: 0.5, fixed: 1 },
    ],
    logs: {
      start: [
        ['WARN', 'price-publishFlow: locks/prices.lock exists since 2026-11-06T04:31:07Z, run skipped'],
        ['ERROR', 'APP:LOCKED: prices.lock exists since 2026-11-06T04:31:07Z, run skipped'],
      ],
      broken: [['WARN', 'price-publishFlow: locks/prices.lock exists, run {n} skipped, last publish 68 hours ago']],
      patched: [['INFO', 'price-publishFlow: prices for 118 stores published, lock removed']],
      fixed: [
        ['INFO', 'price-publishFlow: lock prices-publish set, building 118 store files'],
        ['INFO', 'price-publishFlow: prices for 118 stores published, lock removed'],
      ],
    },
    evidence: [
      { title: 'ls -l locks', text: '-rw-r--r--  1 mule  mule  27  Nov  6 04:31  prices.lock\n(today is Monday 9 Nov, the lock is 3 days old)' },
      { title: 'Mule runtime log, Friday 04:31', text: 'java.lang.OutOfMemoryError: Java heap space\nApplication price-publish stopped by the runtime, restarting' },
      { title: 'The flow in price-publish.xml', text: PRICE_LOCK },
    ],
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
  <file:list config-ref="Publish_Share" directory="locks"/>
  <!-- same lock file steps as before -->
</flow>`,
        },
        {
          label: 'Ignore a lock file that is older than 60 minutes',
          ok: false,
          note: 'The lock file is written once and its time never changes. Month end runs take 95 minutes, so a live run is judged stale and a second run starts on top of it. The rule also trusts the clock of the share.',
          after: `<file:list config-ref="Publish_Share" directory="locks"/>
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
      { title: 'Get-ChildItem in | Sort LastWriteTime | Select -First 3', text: 'Name                  LastWriteTime\norder_88208811.xml    2026-11-06 14:05:12\norder_88208812.xml    2026-11-06 14:05:12\norder_88208813.xml    2026-11-06 14:05:12\n(the orders were created from 1 Sep to 5 Nov, the restore copied them at 14:05)' },
      { title: 'SELECT order_no, COUNT(*) FROM ORDER_LINES GROUP BY order_no, line_no HAVING COUNT(*) > 1', text: 'ORDER_NO    LINE_NO   COUNT(*)\n----------  --------  --------\n88208811           1         2\n88208811           2         2\n...                ...       ...\n9800 rows' },
      { title: 'The flow in order-intake.xml', text: ORDER_RELOAD },
    ],
    quick: {
      options: [
        { label: 'Stop the flow, delete the second copy of the order lines loaded after 14:05, then start the flow', ok: true, note: 'The listener has already moved its watermark past 14:05, so the restored files are not read again and the lines are right. The next restore or copy that touches the files repeats the problem.', log: [['INFO', 'Runtime Manager: flow order-intakeFlow stopped'], ['INFO', 'DELETE FROM ORDER_LINES second copies loaded after 14:05: 9800 rows'], ['INFO', 'Runtime Manager: flow order-intakeFlow started']] },
        { label: 'Delete the files in the in folder so nothing is read again', ok: false, note: 'The orders that are real and new during the restore are deleted as well, and the doubled lines stay in the database.', log: [['WARN', 'Warehouse system: orders 88213101 to 88213140 are missing from the pick queue']] },
        { label: 'Restart order-share-intake', ok: false, note: 'The watermark is kept in a persistent store, and the files that are not yet loaded are loaded again in the same way. The unique key error stays.', log: [['INFO', 'Application restarted'], ['ERROR', 'order-intakeFlow: order_88213046.xml failed: ORA-00001: unique constraint violated']] },
      ],
      relapse: 9,
      back: [['INFO', 'Share: snapshot restore of in from 2026-11-06 completed, 112 files copied'], ['ERROR', 'order-intakeFlow: order_88213046.xml failed: ORA-00001: unique constraint (BRIGHT.UX_ORDERS_ORDER_NO) violated']],
    },
    permanent: {
      file: 'src/main/mule/order-intake.xml',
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
    cause: 'The watermark is the modified time of the file, and a copy from a snapshot sets a new modified time on every file. All 4,312 old orders looked new. The flow had no check on the order number, so the lines went into a table with no unique key before the header insert failed on its unique key. The data was only half protected.',
    runbook: {
      quick: 'Stop the flow, delete the second copy of the lines loaded after the restore, and start the flow again.',
      permanent: 'Add an Idempotent Message Validator on the business key (the order number) with a persistent Object Store and a TTL longer than the longest copy of files you expect.',
      where: ['src/main/mule/order-intake.xml: the validator and the os:object-store before the inserts of order-intakeFlow'],
      prevent: ['Put a unique key on ORDER_LINES (ORDER_NO, LINE_NO)', 'Tell the share owners to move files back with preserved times, or to announce a restore first'],
    },
  },
]
