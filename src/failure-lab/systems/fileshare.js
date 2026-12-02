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

export default [
  {
    id: 'fileshare-file-in-use',
    title: 'The writer still holds the file open',
    severity: 'P2',
    error: 'java.nio.file.FileSystemException: The process cannot access the file because it is being used by another process',
    symptom: 'The move to archive fails on every poll, the file stays in the folder, and its returns are loaded again and again.',
    story:
      'The warehouse system at Pelican Wholesale writes customer returns to returns_YYYYMMDD_HHMM.csv on the returns file share. It writes in bursts and keeps the file open for up to 15 minutes until the batch closes. returns-share-intake runs on a Windows server with the share mapped, polls the in folder every 30 seconds, loads the rows into RETURNS_STG and moves the file to archive. Tonight finance found 214 returns credited twice.',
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
      'invoice-share-export writes every Northwind Supplies invoice as a PDF to the ready folder of the invoices file share, where the accounting system picks it up, and a second copy to archive. The share has a quota of 100 GiB. Nobody ever cleaned the archive. At 01:10 the share reached its quota.',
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
      back: [['INFO', 'CRM: new customer Pelican "Express" Wholesale'], ['ERROR', 'claims-exportFlow: FILE:ILLEGAL_PATH Illegal char <"> at index 14, claim CL-88301, run stopped']],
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
      ['INFO', 'CRM: new customer Pelican "Express" Wholesale'],
      ['DEBUG', 'claims-exportFlow: file name for CL-88301 is CL-88301_Pelican _Express_ Wholesale.json'],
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
]
