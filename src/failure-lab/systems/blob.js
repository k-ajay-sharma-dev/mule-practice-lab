// Azure Blob Storage failures: Mule apps that read and write blobs with the Azure Storage connector, and with the HTTP
// Request connector where a flow needs a Blob REST call the operation hides (blocks, the listing marker). Most of them
// are about large files: a multi-GB blob read into memory, an in-memory stream buffer that is too small, one PUT of a
// 2 GB export, and a huge CSV loaded row by row. The others are a SAS token that expires and a listing that only
// returns its first page. The data shape is documented in systems/sftp.js.

const STORE = `<azure-storage:config name="Blob_Storage">
  <azure-storage:sas-token-config-connection
      accountName="\${blob.account}" sasToken="\${secure::blob.sasToken}"/>
</azure-storage:config>`

export default [
  {
    id: 'blob-download-oom',
    title: 'A 3 GB price blob runs the worker out of memory',
    severity: 'P1',
    error: 'java.lang.OutOfMemoryError: Java heap space',
    symptom: 'Brightmart sent a full price file of 3 GB in place of the usual delta. The app crashes, restarts and picks it again.',
    story:
      'Brightmart drops price files in the price-files container, folder new/. price-blob-sync checks the folder every 5 minutes, maps each row to JSON and posts the prices to the pricing API in pages of 500. A normal delta file is 15 MB. Tonight Brightmart sent prices_full_20261102.csv, 3.1 GB and 28 million rows. The app runs on 1 vCore and restarted 5 times in 30 minutes.',
    app: 'price-blob-sync',
    flow: {
      name: 'price-syncFlow',
      steps: [
        ['src', 'Scheduler + List blobs', 'price-files/new, every 5 min'],
        ['get', 'Azure Storage Download blob', 'the price file, application/csv'],
        ['map', 'Transform Message', 'output application/java (whole file)'],
        ['each', 'For Each', 'batchSize 500'],
        ['post', 'HTTP Request', 'POST /prices, one page of 500'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler + List blobs', 'price-files/new, every 5 min'],
        ['get', 'Azure Storage Download blob', 'application/csv; streaming=true'],
        ['map', 'Transform Message', 'output application/java deferred=true'],
        ['each', 'For Each', 'batchSize 500, reads the stream as it goes'],
        ['post', 'HTTP Request', 'POST /prices, one page of 500'],
      ],
    },
    failAt: 'map',
    metrics: [
      { id: 'heap', label: 'Heap used (%)', start: 98, broken: 0, patched: -10, fixed: -12, max: 100 },
      { id: 'restarts', label: 'App restarts', start: 5, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'sent', label: 'Prices sent to the pricing API (thousands)', start: 0, broken: 0, patched: 15, fixed: 400, max: 28000 },
    ],
    logs: {
      start: [
        ['INFO', 'price-syncFlow: new blob price-files/new/prices_full_20261102.csv, 3.1 GB'],
        ['ERROR', 'java.lang.OutOfMemoryError: Java heap space at org.mule.weave.v2.module.csv.reader'],
        ['WARN', 'Worker restarted by CloudHub: out of memory'],
      ],
      broken: [
        ['INFO', 'price-syncFlow: downloading price-files/new/prices_full_20261102.csv'],
        ['WARN', 'GC overhead: 96% of time in garbage collection'],
        ['ERROR', 'java.lang.OutOfMemoryError: Java heap space'],
        ['WARN', 'Worker restarted by CloudHub: out of memory'],
      ],
      patched: [['INFO', 'price-syncFlow: prices_delta_{n}.csv, 500 prices posted']],
      fixed: [['INFO', 'price-syncFlow: prices_full_20261102.csv, page {n} of 500 prices posted, heap 41%']],
    },
    evidence: [
      { title: 'Storage browser: price-files/new', text: 'prices_full_20261102.csv   3.1 GB   Block blob   23:41\nprices_delta_20261101.csv  14.8 MB  Block blob   23:38 (day before)' },
      { title: 'Runtime Manager: memory', text: 'Worker size 1 vCore, heap 1.5 GB\nHeap used before each crash: 99%\nRestarts in the last 30 minutes: 5' },
      { title: 'The transform in price-sync.xml', text: '%dw 2.0\noutput application/java\n---\npayload map { sku: $.sku, price: $.price as Number, currency: $.currency }' },
    ],
    quick: {
      options: [
        { label: 'Copy the full file to the price-hold container and delete it from new/, so the delta files flow again', ok: true, note: 'The crashes stop and the deltas are posted. The full file is still not loaded, and the next full file from Brightmart crashes the app again.', log: [['INFO', 'az storage blob copy: price-files/new/prices_full_20261102.csv to price-hold'], ['INFO', 'Application started, heap 30%']] },
        { label: 'Scale price-blob-sync to 4 vCores', ok: false, note: 'Four times the cost, and memory use still grows with the file. A 3 GB CSV as Java objects needs far more than 3 GB of heap.', log: [['INFO', 'Scaling price-blob-sync to 4 vCores'], ['WARN', 'Heap used 91% and growing']] },
        { label: 'Restart the application', ok: false, note: 'The blob is still in new/. The next schedule downloads it again and the heap fills again.', log: [['INFO', 'Application restarted'], ['ERROR', 'java.lang.OutOfMemoryError: Java heap space']] },
      ],
      relapse: 10,
      back: [['INFO', 'price-syncFlow: new blob price-files/new/prices_full_20261130.csv, 3.2 GB'], ['ERROR', 'java.lang.OutOfMemoryError: Java heap space'], ['WARN', 'The next full price file crashes the app again.']],
    },
    permanent: {
      file: 'src/main/mule/price-sync.xml',
      where: 'Anypoint Studio: the Download blob operation, the transform and the For Each of price-syncFlow',
      lang: 'xml',
      before: `<azure-storage:download-blob config-ref="Blob_Storage"
    outputMimeType="application/csv">
  <azure-storage:blob container="price-files" fileName="#[vars.blobName]"/>
</azure-storage:download-blob>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map { sku: $.sku, price: $.price as Number, currency: $.currency }]]></ee:set-payload>
  </ee:message>
</ee:transform>
<foreach batchSize="500">
  <http:request config-ref="Pricing_API" method="POST" path="/prices">
    <http:body>#[output application/json --- payload]</http:body>
  </http:request>
</foreach>`,
      options: [
        {
          label: 'Stream the CSV, make the transform deferred, and let For Each pull 500 rows at a time',
          ok: true,
          note: 'streaming=true makes the CSV reader go row by row. deferred=true passes the mapping on as a lazy iterator in place of a 28 million item list. For Each with batchSize 500 pulls one page, posts it and lets it go. The heap stays flat whatever the size of the blob.',
          after: `<azure-storage:download-blob config-ref="Blob_Storage"
    outputMimeType="application/csv; streaming=true">
  <azure-storage:blob container="price-files" fileName="#[vars.blobName]"/>
</azure-storage:download-blob>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java deferred=true
---
payload map { sku: $.sku, price: $.price as Number, currency: $.currency }]]></ee:set-payload>
  </ee:message>
</ee:transform>
<foreach batchSize="500">
  <http:request config-ref="Pricing_API" method="POST" path="/prices">
    <http:body>#[output application/json --- payload]</http:body>
  </http:request>
</foreach>`,
        },
        {
          label: 'Put a repeatable file store stream on the download',
          ok: false,
          note: 'The bytes of the blob are buffered on disk, but the transform still reads every row and builds the whole Java list in the heap. The crash moves from the download to the transform.',
          after: `<azure-storage:download-blob config-ref="Blob_Storage"
    outputMimeType="application/csv">
  <azure-storage:blob container="price-files" fileName="#[vars.blobName]"/>
  <repeatable-file-store-stream inMemorySize="512" bufferUnit="KB"/>
</azure-storage:download-blob>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map { sku: $.sku, price: $.price as Number, currency: $.currency }]]></ee:set-payload>
  </ee:message>
</ee:transform>
<foreach batchSize="500">
  <http:request config-ref="Pricing_API" method="POST" path="/prices">
    <http:body>#[output application/json --- payload]</http:body>
  </http:request>
</foreach>`,
        },
        {
          label: 'Add streaming=true to the reader but keep the transform as it is',
          ok: false,
          note: 'The reader can stream, but output application/java without deferred still collects every mapped row into one list before For Each starts. The heap fills the same way.',
          after: `<azure-storage:download-blob config-ref="Blob_Storage"
    outputMimeType="application/csv; streaming=true">
  <azure-storage:blob container="price-files" fileName="#[vars.blobName]"/>
</azure-storage:download-blob>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map { sku: $.sku, price: $.price as Number, currency: $.currency }]]></ee:set-payload>
  </ee:message>
</ee:transform>
<foreach batchSize="500">
  <http:request config-ref="Pricing_API" method="POST" path="/prices">
    <http:body>#[output application/json --- payload]</http:body>
  </http:request>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'price-syncFlow: new blob price-files/new/prices_full_20261130.csv, 3.2 GB'],
      ['INFO', 'price-syncFlow: streaming, page {n} of 500 prices posted, heap 38%'],
      ['INFO', 'price-syncFlow: prices_full_20261130.csv done, 29 million prices in 52 minutes, heap never above 46%'],
    ],
    cause: 'The flow downloads the blob and maps it with output application/java, which builds every row as a Java object in one list before For Each starts. Memory use grows with the file, so a 3 GB file is far more than the 1.5 GB heap. The crash leaves the blob in new/, so the app crashes again on every run.',
    runbook: {
      quick: 'Move the large blob out of new/ to a hold container so the deltas flow, and load it later on its own.',
      permanent: 'Stream end to end: application/csv; streaming=true on the download, output application/java deferred=true on the transform, and For Each with batchSize so each page is sent and released. For a very large load with retries per record, use a Batch Job with a block size.',
      where: ['src/main/mule/price-sync.xml: outputMimeType of azure-storage:download-blob, the transform header, the foreach'],
      prevent: ['Test every file flow with a file 50 times the normal size before go-live', 'Alert on heap above 85% and on two restarts within 10 minutes in Anypoint Monitoring'],
    },
  },

  {
    id: 'blob-stream-buffer',
    title: 'The in-memory stream buffer is too small',
    severity: 'P2',
    error: 'MULE:STREAM_MAXIMUM_SIZE_EXCEEDED: Tried to buffer a stream with a size larger than 64 MB',
    symptom: 'Small invoice archives go through. Every archive above 64 MB fails, and they pile up in the container.',
    story:
      'Bayline Carriers drops zipped freight invoice archives in the invoice-drop container. invoice-blob-intake downloads each archive, checks its SHA-256 against the value Bayline puts in the blob metadata, and writes it to the finance file share. Last sprint a developer put a repeatable in-memory stream on the download to make it faster. Tonight is month end and the archives are 300 to 650 MB. Every one of them fails.',
    app: 'invoice-blob-intake',
    flow: {
      name: 'invoice-intakeFlow',
      steps: [
        ['src', 'Scheduler + List blobs', 'invoice-drop, every 2 min'],
        ['get', 'Azure Storage Download blob', 'repeatable in memory, max 64 MB'],
        ['sum', 'Crypto Calculate checksum', 'SHA_256, reads the stream once'],
        ['write', 'File Write', 'finance share, reads the stream again'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler + List blobs', 'invoice-drop, every 2 min'],
        ['get', 'Azure Storage Download blob', 'repeatable file store, 1 MB in memory'],
        ['sum', 'Crypto Calculate checksum', 'SHA_256, reads the stream once'],
        ['write', 'File Write', 'finance share, reads the stream again'],
      ],
    },
    failAt: 'get',
    metrics: [
      { id: 'waiting', label: 'Archives waiting in invoice-drop', start: 6, broken: 0.25, patched: -0.25, fixed: -0.5 },
      { id: 'errors', label: 'STREAM_MAXIMUM_SIZE_EXCEEDED errors', start: 6, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'delivered', label: 'Archives on the finance share', start: 41, broken: 0, patched: 0.5, fixed: 0.75 },
    ],
    logs: {
      start: [['ERROR', 'invoice-intakeFlow: MULE:STREAM_MAXIMUM_SIZE_EXCEEDED Tried to buffer a stream with a size larger than 64 MB, inv_archive_1102_03.zip']],
      broken: [
        ['INFO', 'invoice-intakeFlow: downloading invoice-drop/inv_archive_1102_{n}.zip, 412 MB'],
        ['ERROR', 'invoice-intakeFlow: MULE:STREAM_MAXIMUM_SIZE_EXCEEDED Tried to buffer a stream with a size larger than 64 MB'],
        ['INFO', 'invoice-intakeFlow: inv_archive_1102_{n}.zip left in invoice-drop (error propagated)'],
      ],
      patched: [['INFO', 'invoice-intakeFlow: inv_part_{n}.zip, 160 MB, checksum ok, written to the finance share']],
      fixed: [['INFO', 'invoice-intakeFlow: inv_archive_1102_{n}.zip, 412 MB, checksum ok, written to the finance share']],
    },
    evidence: [
      { title: 'Storage browser: invoice-drop', text: 'inv_archive_1102_01.zip   312 MB   x-ms-meta-sha256: 9f1c...\ninv_archive_1102_02.zip   648 MB   x-ms-meta-sha256: 41aa...\ninv_archive_1102_03.zip   412 MB   x-ms-meta-sha256: c07e...' },
      { title: 'The download in invoice-intake.xml', text: '<azure-storage:download-blob config-ref="Blob_Storage">\n  <azure-storage:blob container="invoice-drop" fileName="#[vars.blobName]"/>\n  <repeatable-in-memory-stream initialBufferSize="1"\n      bufferSizeIncrement="8" maxBufferSize="64" bufferUnit="MB"/>\n</azure-storage:download-blob>' },
      { title: 'git log --oneline src/main/mule/invoice-intake.xml', text: 'a41c9e2 Faster download: buffer the archive in memory\n7be0213 Check the SHA-256 from the blob metadata' },
    ],
    quick: {
      options: [
        { label: 'Ask Bayline to resend each large archive as parts of 50 MB', ok: true, note: 'Each part fits in the 64 MB buffer, so tonight\'s invoices go through. The next large archive fails again, because the flow still caps the stream at 64 MB.', log: [['INFO', 'Bayline: inv_archive_1102 resent as 34 parts of 50 MB']] },
        { label: 'Restart the application', ok: false, note: 'The buffer limit is in the flow. The first archive after the restart fails the same way.', log: [['INFO', 'Application restarted'], ['ERROR', 'invoice-intakeFlow: MULE:STREAM_MAXIMUM_SIZE_EXCEEDED Tried to buffer a stream with a size larger than 64 MB']] },
        { label: 'Copy the archives to the finance share by hand with Storage Explorer', ok: false, note: 'The files land, but nobody checked the SHA-256, and the flow still sees them in invoice-drop and fails on them every 2 minutes.' },
      ],
      relapse: 8,
      back: [['INFO', 'invoice-intakeFlow: new blob inv_archive_1103_01.zip, 520 MB'], ['ERROR', 'invoice-intakeFlow: MULE:STREAM_MAXIMUM_SIZE_EXCEEDED Tried to buffer a stream with a size larger than 64 MB']],
    },
    permanent: {
      file: 'src/main/mule/invoice-intake.xml',
      where: 'Anypoint Studio: the Download blob operation, Advanced tab, Streaming strategy',
      lang: 'xml',
      before: `<azure-storage:download-blob config-ref="Blob_Storage">
  <azure-storage:blob container="invoice-drop" fileName="#[vars.blobName]"/>
  <repeatable-in-memory-stream initialBufferSize="1"
      bufferSizeIncrement="8" maxBufferSize="64" bufferUnit="MB"/>
</azure-storage:download-blob>
<crypto:calculate-checksum algorithm="SHA_256" target="sha256"/>
<file:write config-ref="Finance_Share"
    path="#['invoices/' ++ vars.blobName]"/>`,
      options: [
        {
          label: 'Use a repeatable file store stream with 1 MB in memory',
          ok: true,
          note: 'The first 1 MB stays in memory and the rest goes to a temp file on the worker disk, so the stream can be read twice (checksum, then write) at any size. Heap use stays small. This is the default for Mule EE, which the in-memory change had replaced.',
          after: `<azure-storage:download-blob config-ref="Blob_Storage">
  <azure-storage:blob container="invoice-drop" fileName="#[vars.blobName]"/>
  <repeatable-file-store-stream inMemorySize="1" bufferUnit="MB"/>
</azure-storage:download-blob>
<crypto:calculate-checksum algorithm="SHA_256" target="sha256"/>
<file:write config-ref="Finance_Share"
    path="#['invoices/' ++ vars.blobName]"/>`,
        },
        {
          label: 'Raise maxBufferSize to 1 GB',
          ok: false,
          note: 'A 650 MB archive now fits the buffer, but the whole archive sits in a 1.5 GB heap. Two archives at once, or one of 1.1 GB, end in OutOfMemoryError in place of a clean error.',
          after: `<azure-storage:download-blob config-ref="Blob_Storage">
  <azure-storage:blob container="invoice-drop" fileName="#[vars.blobName]"/>
  <repeatable-in-memory-stream initialBufferSize="1"
      bufferSizeIncrement="8" maxBufferSize="1" bufferUnit="GB"/>
</azure-storage:download-blob>
<crypto:calculate-checksum algorithm="SHA_256" target="sha256"/>
<file:write config-ref="Finance_Share"
    path="#['invoices/' ++ vars.blobName]"/>`,
        },
        {
          label: 'Switch to a non-repeatable stream',
          ok: false,
          note: 'No buffer, no limit, but the stream can be read only once. The checksum reads it to the end, and File Write then gets an empty or closed stream and writes a 0 byte file.',
          after: `<azure-storage:download-blob config-ref="Blob_Storage">
  <azure-storage:blob container="invoice-drop" fileName="#[vars.blobName]"/>
  <non-repeatable-stream/>
</azure-storage:download-blob>
<crypto:calculate-checksum algorithm="SHA_256" target="sha256"/>
<file:write config-ref="Finance_Share"
    path="#['invoices/' ++ vars.blobName]"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'invoice-intakeFlow: new blob inv_archive_1103_01.zip, 520 MB'],
      ['DEBUG', 'invoice-intakeFlow: stream buffered to file store, 1 MB in memory, 519 MB on disk'],
      ['INFO', 'invoice-intakeFlow: inv_archive_1103_01.zip, checksum ok, written to the finance share, heap 34%'],
    ],
    cause: 'The checksum and the file write both read the payload, so the stream must be repeatable. The in-memory strategy keeps the whole stream in the heap and stops at maxBufferSize, 64 MB here. Month-end archives are many times larger, so each one fails at the download and stays in the container.',
    runbook: {
      quick: 'Get the large archives in smaller parts tonight, or redeploy the version before the in-memory change.',
      permanent: 'Use repeatable-file-store-stream with a small inMemorySize on every operation that can return a large file. Keep the in-memory strategy for payloads whose maximum size you know and that is small.',
      where: ['src/main/mule/invoice-intake.xml: the streaming strategy of azure-storage:download-blob'],
      prevent: ['Review any change to a streaming strategy with the largest file the partner can send', 'Alert when a blob stays in the drop container longer than three schedule cycles'],
    },
  },

  {
    id: 'blob-single-put',
    title: 'A 2 GB export sent as one PUT times out',
    severity: 'P2',
    error: 'HTTP:TIMEOUT: HTTP PUT on resource /lake/orders/order_history.csv failed: Timeout exceeded (300000 ms)',
    symptom: 'The nightly export to the data lake fails after 5 minutes. Each retry sends the whole 2 GB again and fails again.',
    story:
      'history-blob-export reads the order history of Brightmart from SQL Server every night, writes it as CSV and uploads it to the lake container, where the analytics team reads it at 05:00. A year ago the file was 300 MB. Tonight it is 2.1 GB. The upload is one PUT Blob with a 5 minute timeout, wrapped in an until-successful with 3 retries. All 4 tries timed out, and the analytics job ran on yesterday\'s data.',
    app: 'history-blob-export',
    flow: {
      name: 'history-exportFlow',
      steps: [
        ['src', 'Scheduler', 'every night at 01:00'],
        ['db', 'Database Select', 'ORDER_HISTORY, streaming'],
        ['csv', 'Transform Message', 'Java to CSV, whole file'],
        ['put', 'HTTP Request', 'PUT Blob, one request, 3 retries'],
      ],
      handler: ['On Error Propagate', 'ANY: mail to integration-support'],
      after: [
        ['src', 'Scheduler', 'every night at 01:00'],
        ['db', 'Database Select', 'ORDER_HISTORY, streaming'],
        ['each', 'For Each', 'batchSize 100000 rows'],
        ['block', 'HTTP Request', 'Put Block, about 20 MB each, retried on its own'],
        ['commit', 'HTTP Request', 'Put Block List, commits the blob'],
      ],
    },
    failAt: 'put',
    metrics: [
      { id: 'uploaded', label: 'Tonight\'s export committed (%)', start: 0, broken: 0, patched: 8, fixed: 12, max: 100 },
      { id: 'wasted', label: 'GB sent and thrown away', start: 6.3, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'failed', label: 'Upload tries timed out', start: 4, broken: 0.25, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['ERROR', 'history-exportFlow: HTTP:TIMEOUT PUT /lake/orders/order_history.csv, Timeout exceeded (300000 ms), try 4 of 4'],
        ['ERROR', 'history-exportFlow: MULE:RETRY_EXHAUSTED, export not uploaded'],
      ],
      broken: [
        ['INFO', 'history-exportFlow: PUT /lake/orders/order_history.csv started, 2.1 GB'],
        ['WARN', 'history-exportFlow: 1.4 GB sent after 300 s'],
        ['ERROR', 'history-exportFlow: HTTP:TIMEOUT Timeout exceeded (300000 ms), retrying the whole upload'],
      ],
      patched: [['INFO', 'history-exportFlow: week file order_history_w{n}.csv, 290 MB, uploaded']],
      fixed: [['INFO', 'history-exportFlow: Put Block {n}, 100000 rows, 20.4 MB, 201 Created']],
    },
    evidence: [
      { title: 'Upload timing from the log', text: 'try 1  01:06:11 to 01:11:11  1.42 GB sent  TIMEOUT\ntry 2  01:11:15 to 01:16:15  1.39 GB sent  TIMEOUT\ntry 3  01:16:19 to 01:21:19  1.44 GB sent  TIMEOUT\ntry 4  01:21:23 to 01:26:23  1.41 GB sent  TIMEOUT' },
      { title: 'Size of the export over the year', text: 'Nov 2025   0.31 GB\nMay 2026   1.02 GB\nNov 2026   2.10 GB' },
      { title: 'The upload in history-export.xml', text: '<until-successful maxRetries="3" millisBetweenRetries="4000">\n  <http:request config-ref="Blob_API" method="PUT"\n      path="/lake/orders/order_history.csv" responseTimeout="300000">\n    <http:headers>#[{ \'x-ms-blob-type\': \'BlockBlob\' }]</http:headers>\n  </http:request>\n</until-successful>' },
    ],
    quick: {
      options: [
        { label: 'Run the export by hand for one week of history at a time, as 7 smaller blobs', ok: true, note: 'Each blob of about 300 MB uploads well inside 5 minutes, so the analytics job gets tonight\'s data. The nightly run still sends one 2 GB PUT tomorrow.', log: [['INFO', 'history-exportFlow: manual run, weeks 1 to 7, 7 blobs of about 300 MB']] },
        { label: 'Run the flow again now', ok: false, note: 'Same file, same single PUT, same 5 minute limit. It sends another 5.6 GB that is thrown away.', log: [['INFO', 'history-exportFlow: PUT /lake/orders/order_history.csv started, 2.1 GB'], ['ERROR', 'history-exportFlow: HTTP:TIMEOUT Timeout exceeded (300000 ms)']] },
        { label: 'Ask the network team to check the link to Azure', ok: false, note: 'The link runs at about 4.7 MB/s all night, as it always has. The file grew; the link did not get slower.' },
      ],
      relapse: 10,
      back: [['INFO', 'history-exportFlow: nightly run, PUT /lake/orders/order_history.csv, 2.1 GB'], ['ERROR', 'history-exportFlow: HTTP:TIMEOUT Timeout exceeded (300000 ms), try 1 of 4']],
    },
    permanent: {
      file: 'src/main/mule/history-export.xml',
      where: 'Anypoint Studio: the transform and the upload of history-exportFlow',
      lang: 'xml',
      before: `<db:select config-ref="Sales_DB" fetchSize="5000">
  <db:sql>SELECT * FROM ORDER_HISTORY</db:sql>
</db:select>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload]]></ee:set-payload>
  </ee:message>
</ee:transform>
<until-successful maxRetries="3" millisBetweenRetries="4000">
  <http:request config-ref="Blob_API" method="PUT"
      path="/lake/orders/order_history.csv" responseTimeout="300000">
    <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
  </http:request>
</until-successful>`,
      options: [
        {
          label: 'Upload in blocks: Put Block per 100,000 rows, then one Put Block List',
          ok: true,
          note: 'Each block of about 20 MB is its own request that takes a few seconds, so no request comes near the timeout, and a failed block is retried alone. The blob only appears when Put Block List commits all the block ids in order, so the analytics job never reads half a file. Block ids must be base64 and of the same length.',
          after: `<db:select config-ref="Sales_DB" fetchSize="5000">
  <db:sql>SELECT * FROM ORDER_HISTORY</db:sql>
</db:select>
<set-variable variableName="blockIds" value="#[[]]"/>
<foreach batchSize="100000">
  <set-variable variableName="blockId"
      value="#[import toBase64 from dw::core::Binaries
--- toBase64(('blk-' ++ (vars.counter as String {format: '000000'})) as Binary)]"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output text/plain
---
write(payload, 'application/csv', { header: vars.counter == 1 })]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <until-successful maxRetries="3" millisBetweenRetries="4000">
    <http:request config-ref="Blob_API" method="PUT"
        path="/lake/orders/order_history.csv" responseTimeout="60000">
      <http:query-params>#[{ comp: 'block', blockid: vars.blockId }]</http:query-params>
    </http:request>
  </until-successful>
  <set-variable variableName="blockIds" value="#[vars.blockIds + vars.blockId]"/>
</foreach>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/xml
---
{ BlockList: { (vars.blockIds map { Latest: $ }) } }]]></ee:set-payload>
  </ee:message>
</ee:transform>
<http:request config-ref="Blob_API" method="PUT"
    path="/lake/orders/order_history.csv">
  <http:query-params>#[{ comp: 'blocklist' }]</http:query-params>
</http:request>`,
        },
        {
          label: 'Raise responseTimeout to 30 minutes',
          ok: false,
          note: 'Tonight it might pass in 8 minutes. One network hiccup at 90% still throws the whole 2 GB away, the file keeps growing, and a single PUT Blob has a size limit of its own.',
          after: `<db:select config-ref="Sales_DB" fetchSize="5000">
  <db:sql>SELECT * FROM ORDER_HISTORY</db:sql>
</db:select>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload]]></ee:set-payload>
  </ee:message>
</ee:transform>
<until-successful maxRetries="3" millisBetweenRetries="4000">
  <http:request config-ref="Blob_API" method="PUT"
      path="/lake/orders/order_history.csv" responseTimeout="1800000">
    <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
  </http:request>
</until-successful>`,
        },
        {
          label: 'Raise until-successful to 10 retries',
          ok: false,
          note: 'Every retry starts the 2.1 GB from byte zero and stops at the same 5 minute limit. Ten retries waste 14 GB of transfer and 50 minutes, and still fail.',
          after: `<db:select config-ref="Sales_DB" fetchSize="5000">
  <db:sql>SELECT * FROM ORDER_HISTORY</db:sql>
</db:select>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload]]></ee:set-payload>
  </ee:message>
</ee:transform>
<until-successful maxRetries="10" millisBetweenRetries="4000">
  <http:request config-ref="Blob_API" method="PUT"
      path="/lake/orders/order_history.csv" responseTimeout="300000">
    <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
  </http:request>
</until-successful>`,
        },
      ],
    },
    retest: [
      ['INFO', 'history-exportFlow: nightly run, 10.4 million rows, 105 blocks'],
      ['WARN', 'history-exportFlow: Put Block 61 HTTP:TIMEOUT, retrying block 61 only'],
      ['INFO', 'history-exportFlow: Put Block 61, 201 Created on try 2'],
      ['INFO', 'history-exportFlow: Put Block List, 105 blocks committed, order_history.csv 2.1 GB in 9 minutes'],
    ],
    cause: 'The whole export goes up as one PUT Blob request. At about 4.7 MB/s a 2.1 GB file needs 7 to 8 minutes, longer than the 5 minute response timeout. The retry wraps the whole upload, so each try starts from byte zero and fails at the same point. The design only worked while the file was small.',
    runbook: {
      quick: 'Export the history in smaller pieces by hand tonight (one week per blob) so the analytics job has fresh data.',
      permanent: 'Upload large blobs in blocks: For Each with a batchSize, one Put Block per batch with a base64 block id, a retry around each block, and one Put Block List at the end to commit the blob.',
      where: ['src/main/mule/history-export.xml: the transform and the http:request of history-exportFlow', 'config-prod.yaml: a property for the rows per block, so it can be tuned per environment'],
      prevent: ['Track the export size each night and alert when it grows past half of what one request can carry', 'Never wrap a multi-GB upload in a retry that starts from the beginning'],
    },
  },

  {
    id: 'blob-row-by-row-load',
    title: 'A 9 million row CSV loaded one row at a time',
    severity: 'P2',
    error: 'No error: the load runs, but at this pace it ends at 08:40, long after the 06:00 reports',
    symptom: 'Memory is fine and nothing fails, but the nightly shipment load is far too slow and the morning reports are empty.',
    story:
      'Bayline Carriers writes all shipment events of the day to the events container as one CSV, about 3.4 GB and 9 million rows. shipment-blob-load streams the blob into SHIPMENT_STG on SQL Server from 23:00, and the reports read it at 06:00. Volume doubled after a new customer went live. At 02:00 the load is at 41%, and the DBA sees one INSERT per row, 2,800 a second.',
    app: 'shipment-blob-load',
    flow: {
      name: 'shipment-loadFlow',
      steps: [
        ['src', 'Scheduler', 'every night at 23:00'],
        ['get', 'Azure Storage Download blob', 'events/shipments_YYYYMMDD.csv, streaming'],
        ['map', 'Transform Message', 'deferred, CSV to Java'],
        ['each', 'For Each', 'one row at a time'],
        ['db', 'Database Insert', 'SHIPMENT_STG, one row a call'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every night at 23:00'],
        ['get', 'Azure Storage Download blob', 'events/shipments_YYYYMMDD.csv, streaming'],
        ['map', 'Transform Message', 'deferred, CSV to Java'],
        ['each', 'For Each', 'batchSize 5000'],
        ['db', 'Database Bulk insert', 'SHIPMENT_STG, 5000 rows a call'],
      ],
    },
    failAt: 'db',
    metrics: [
      { id: 'loaded', label: 'Rows in SHIPMENT_STG (millions)', start: 3.7, broken: 0.04, patched: 0.5, fixed: 0.6, max: 9.1 },
      { id: 'late', label: 'Hours past 06:00 at this pace', start: 2.7, broken: 0, patched: -0.4, fixed: -0.5 },
    ],
    logs: {
      start: [
        ['INFO', 'shipment-loadFlow: shipments_20261102.csv, 3.4 GB, streaming started 23:00:02'],
        ['INFO', 'shipment-loadFlow: 3,700,000 rows inserted after 3 hours'],
      ],
      broken: [
        ['DEBUG', 'shipment-loadFlow: INSERT INTO SHIPMENT_STG row {n}, 0.36 ms on the wire'],
        ['INFO', 'shipment-loadFlow: rate 2,800 rows a second, 41% done'],
        ['DEBUG', 'shipment-loadFlow: INSERT INTO SHIPMENT_STG row {n}, 0.35 ms on the wire'],
      ],
      patched: [['INFO', 'SQL Server: BULK INSERT from events/shipments_20261102.csv, batch {n} of 100000 rows committed']],
      fixed: [['INFO', 'shipment-loadFlow: bulk insert batch {n}, 5000 rows, 140 ms']],
    },
    evidence: [
      { title: 'SQL Server: sys.dm_exec_requests for the Mule login', text: 'command  INSERT\nexecutions in the last minute  168,214\nrows per execution  1\nwait type  ASYNC_NETWORK_IO' },
      { title: 'Runtime Manager: shipment-blob-load', text: 'Heap used 29%, flat\nCPU 12%\nRunning since 23:00' },
      { title: 'The loop in shipment-load.xml', text: '<foreach>\n  <db:insert config-ref="Ops_DB">\n    <db:sql>INSERT INTO SHIPMENT_STG\n      VALUES (:shipmentId, :eventCode, :eventTime, :depot)</db:sql>\n  </db:insert>\n</foreach>' },
    ],
    quick: {
      options: [
        { label: 'Stop the flow and have the DBA load tonight\'s blob with BULK INSERT from an external data source', ok: true, note: 'SQL Server reads the blob itself in batches of 100,000 rows and the table is full in about 30 minutes. Tomorrow at 23:00 the Mule flow runs again row by row.', log: [['INFO', 'shipment-loadFlow stopped in Runtime Manager'], ['INFO', 'SQL Server: TRUNCATE SHIPMENT_STG, BULK INSERT from events/shipments_20261102.csv started']] },
        { label: 'Raise the database pool to 20 connections', ok: false, note: 'The For Each runs one row after the other on one connection. The extra 19 connections sit idle.', log: [['INFO', 'Ops_DB: maxPoolSize 20'], ['INFO', 'shipment-loadFlow: rate 2,800 rows a second, 1 connection in use']] },
        { label: 'Restart the application to start the load over', ok: false, note: 'It starts again from row 1 at the same pace and ends even later, with 3.7 million rows to clean first.' },
      ],
      relapse: 10,
      back: [['INFO', 'shipment-loadFlow: nightly run 23:00, shipments_20261103.csv, 9.3 million rows'], ['WARN', 'shipment-loadFlow: rate 2,800 rows a second, the load will end after 06:00 again']],
    },
    permanent: {
      file: 'src/main/mule/shipment-load.xml',
      where: 'Anypoint Studio: the For Each and the insert of shipment-loadFlow',
      lang: 'xml',
      before: `<foreach>
  <db:insert config-ref="Ops_DB">
    <db:sql>INSERT INTO SHIPMENT_STG
      VALUES (:shipmentId, :eventCode, :eventTime, :depot)</db:sql>
    <db:input-parameters>#[payload]</db:input-parameters>
  </db:insert>
</foreach>`,
      options: [
        {
          label: 'For Each with batchSize 5000 and a Bulk insert per batch',
          ok: true,
          note: 'batchSize hands the loop 5,000 rows at a time from the stream, and Bulk insert sends them as one JDBC batch. That is 1,800 round trips in place of 9 million, and memory still holds only one batch. A batch that fails can be logged and retried by its row range.',
          after: `<foreach batchSize="5000">
  <db:bulk-insert config-ref="Ops_DB">
    <db:sql>INSERT INTO SHIPMENT_STG
      VALUES (:shipmentId, :eventCode, :eventTime, :depot)</db:sql>
    <db:bulk-input-parameters>#[payload]</db:bulk-input-parameters>
  </db:bulk-insert>
</foreach>`,
        },
        {
          label: 'Replace For Each with Parallel For Each, maxConcurrency 8',
          ok: false,
          note: 'Parallel For Each collects the whole collection before it starts and gathers every result at the end, so 9 million rows end up in the heap. The deferred stream is lost and the worker runs out of memory.',
          after: `<parallel-foreach maxConcurrency="8">
  <db:insert config-ref="Ops_DB">
    <db:sql>INSERT INTO SHIPMENT_STG
      VALUES (:shipmentId, :eventCode, :eventTime, :depot)</db:sql>
    <db:input-parameters>#[payload]</db:input-parameters>
  </db:insert>
</parallel-foreach>`,
        },
        {
          label: 'Put a transaction around the For Each so the rows commit once at the end',
          ok: false,
          note: 'It is still one INSERT and one round trip per row. One transaction of 9 million rows also fills the SQL Server log and a failure at row 8 million rolls everything back.',
          after: `<try transactionalAction="ALWAYS_BEGIN">
  <foreach>
    <db:insert config-ref="Ops_DB" transactionalAction="ALWAYS_JOIN">
      <db:sql>INSERT INTO SHIPMENT_STG
        VALUES (:shipmentId, :eventCode, :eventTime, :depot)</db:sql>
      <db:input-parameters>#[payload]</db:input-parameters>
    </db:insert>
  </foreach>
</try>`,
        },
      ],
    },
    retest: [
      ['INFO', 'shipment-loadFlow: nightly run 23:00, shipments_20261103.csv, 9.3 million rows'],
      ['INFO', 'shipment-loadFlow: 1,860 bulk batches of 5000, about 140 ms each'],
      ['INFO', 'shipment-loadFlow: done at 23:41, heap never above 33%, reports ready long before 06:00'],
    ],
    cause: 'The flow streams the blob correctly, so memory is fine, but it sends one INSERT per row. Each row is a round trip to SQL Server, so the load time grows with the row count. At 9 million rows the round trips alone take more than 9 hours.',
    runbook: {
      quick: 'Stop the slow run and let the DBA load tonight\'s blob with BULK INSERT, or hold the reports until the load ends.',
      permanent: 'Keep the stream and the deferred transform, set batchSize on the For Each and use Database Bulk insert. For a load that needs a retry per record and a report of failed rows, use a Batch Job with a batch aggregator of the same size.',
      where: ['src/main/mule/shipment-load.xml: the foreach and the insert of shipment-loadFlow', 'config-prod.yaml: shipment.batchSize, so the batch size can be tuned without a code change'],
      prevent: ['Load test with twice the busiest day before a new customer goes live', 'Alert when the load is not done by 04:00'],
    },
  },

  {
    id: 'blob-sas-expired',
    title: 'The SAS token in the properties expired',
    severity: 'P1',
    error: 'HTTP:FORBIDDEN: 403 AuthenticationFailed, Signature not valid in the specified time frame',
    symptom: 'Every upload to the exports container fails with 403 since midnight. Nothing changed in the app.',
    story:
      'sales-blob-export writes the daily sales extract of Brightmart to the exports container, where an analytics job picks it up at 03:00. Each request carries a SAS token kept in config-prod.yaml. Someone made the token in the portal a year ago, valid for one year. It expired at midnight, and the extract job at 03:00 found nothing.',
    app: 'sales-blob-export',
    flow: {
      name: 'sales-exportFlow',
      steps: [
        ['src', 'Scheduler', 'every night at 00:30'],
        ['db', 'Database Select', 'SALES_DAILY'],
        ['csv', 'Transform Message', 'Java to CSV'],
        ['put', 'HTTP Request', 'PUT Blob, SAS from the properties'],
      ],
      handler: ['On Error Propagate', 'ANY: mail to integration-support'],
      after: [
        ['src', 'Scheduler', 'every night at 00:30'],
        ['db', 'Database Select', 'SALES_DAILY'],
        ['csv', 'Transform Message', 'Java to CSV'],
        ['put', 'HTTP Request', 'PUT Blob, OAuth token of a service principal'],
      ],
    },
    failAt: 'put',
    metrics: [
      { id: 'refused', label: 'Uploads refused (403)', start: 2, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'delivered', label: 'Daily extracts in the exports container', start: 364, broken: 0, patched: 0.1, fixed: 0.1 },
    ],
    logs: {
      start: [['ERROR', 'sales-exportFlow: HTTP:FORBIDDEN 403 AuthenticationFailed, Signature not valid in the specified time frame: Expiry 2026-11-03T00:00:00Z']],
      broken: [
        ['INFO', 'sales-exportFlow: PUT /exports/sales_20261102.csv, 18.2 MB'],
        ['ERROR', 'sales-exportFlow: HTTP:FORBIDDEN 403 AuthenticationFailed, Signature not valid in the specified time frame'],
      ],
      patched: [['INFO', 'sales-exportFlow: PUT /exports/sales_20261102.csv, 201 Created']],
      fixed: [['INFO', 'sales-exportFlow: PUT /exports/sales_{n}.csv, 201 Created (bearer token)']],
      deployed: [['INFO', 'Blob_API: token fetched for the service principal, valid 60 minutes']],
    },
    evidence: [
      { title: 'config-prod.yaml', text: 'blob:\n  host: "pelsalesdata.blob.example.net"\n  sas: "sv=2021-08-06&ss=b&srt=co&sp=rwc&se=2026-11-03T00:00:00Z&sig=REDACTED"' },
      { title: 'Storage account: activity', text: '00:30:04 PUT exports/sales_20261102.csv  403  AuthenticationFailed\n00:35:09 PUT exports/sales_20261102.csv  403  AuthenticationFailed' },
      { title: 'The request config in global.xml', text: '<http:request-config name="Blob_API">\n  <http:request-connection protocol="HTTPS" host="${blob.host}" port="443"/>\n</http:request-config>\n<!-- each request adds #[read(p(\'blob.sas\'), \'application/x-www-form-urlencoded\')] as query params -->' },
    ],
    quick: {
      options: [
        { label: 'Make a new SAS in the portal, put it in the secure properties of the app and restart', ok: true, note: 'The extract goes up and the analytics job can run late. The new token has an expiry date too, and nothing reminds anyone before it comes.', log: [['INFO', 'Runtime Manager: property blob.sas updated'], ['INFO', 'Application restarted']] },
        { label: 'Restart the application', ok: false, note: 'The app reads the same expired token from the properties. Azure refuses it again.', log: [['INFO', 'Application restarted'], ['ERROR', 'sales-exportFlow: HTTP:FORBIDDEN 403 AuthenticationFailed']] },
        { label: 'Open the container to public access for tonight', ok: false, note: 'Public access only allows anonymous reads, never writes, so the upload still fails. And the sales data is now readable by anyone with the URL.' },
      ],
      relapse: 10,
      back: [['INFO', 'One year later: the new SAS reaches its expiry date'], ['ERROR', 'sales-exportFlow: HTTP:FORBIDDEN 403 AuthenticationFailed, Signature not valid in the specified time frame']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Blob_API HTTP request configuration, Authentication',
      lang: 'xml',
      before: `<http:request-config name="Blob_API">
  <http:request-connection protocol="HTTPS"
      host="\${blob.host}" port="443"/>
  <http:default-headers>
    <http:default-header key="x-ms-version" value="2021-08-06"/>
  </http:default-headers>
</http:request-config>
<!-- every request adds the SAS from config-prod.yaml -->
<http:query-params>#[read(p('blob.sas'),
    'application/x-www-form-urlencoded')]</http:query-params>`,
      options: [
        {
          label: 'Sign in as a service principal with OAuth client credentials',
          ok: true,
          note: 'The app gets a token from Microsoft Entra ID for the storage scope and the HTTP connector fetches a new one when it runs out. Nothing in the properties expires on a date. The principal gets only the Storage Blob Data Contributor role on the exports container, and its secret sits in secure properties with a rotation owner.',
          after: `<http:request-config name="Blob_API">
  <http:request-connection protocol="HTTPS"
      host="\${blob.host}" port="443">
    <http:authentication>
      <oauth:client-credentials-grant-type
          clientId="\${blob.clientId}"
          clientSecret="\${secure::blob.clientSecret}"
          tokenUrl="\${azure.tokenUrl}"
          scopes="https://storage.azure.com/.default"/>
    </http:authentication>
  </http:request-connection>
  <http:default-headers>
    <http:default-header key="x-ms-version" value="2021-08-06"/>
  </http:default-headers>
</http:request-config>`,
        },
        {
          label: 'Make a new SAS valid for 10 years',
          ok: false,
          note: 'It still expires, only later, when nobody remembers. A 10 year write token for the whole account is a secret that cannot be taken back if it leaks, short of rotating the account key.',
          after: `<http:request-config name="Blob_API">
  <http:request-connection protocol="HTTPS"
      host="\${blob.host}" port="443"/>
  <http:default-headers>
    <http:default-header key="x-ms-version" value="2021-08-06"/>
  </http:default-headers>
</http:request-config>
<!-- blob.sas now has se=2036-11-03T00:00:00Z -->
<http:query-params>#[read(p('blob.sas'),
    'application/x-www-form-urlencoded')]</http:query-params>`,
        },
        {
          label: 'Use the managed identity of the app',
          ok: false,
          note: 'A managed identity only exists for code that runs inside Azure. CloudHub workers do not run in the Azure tenant, so the identity endpoint is not there and the token call fails at start.',
          after: `<http:request-config name="Blob_API">
  <http:request-connection protocol="HTTPS"
      host="\${blob.host}" port="443"/>
  <http:default-headers>
    <http:default-header key="x-ms-version" value="2021-08-06"/>
  </http:default-headers>
</http:request-config>
<!-- token from the instance metadata endpoint, only reachable inside Azure -->
<http:request method="GET" url="\${azure.imdsUrl}">
  <http:headers>#[{ Metadata: 'true' }]</http:headers>
</http:request>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Blob_API: access token expired after 60 minutes'],
      ['DEBUG', 'Blob_API: client credentials grant, new token fetched'],
      ['INFO', 'sales-exportFlow: PUT /exports/sales_{n}.csv, 201 Created'],
    ],
    cause: 'The app signs every request with a SAS token stored as a fixed value in the properties. A SAS has an expiry date (se) in its signature. When that date passed, Azure refused every request with 403, and nothing warned anyone before.',
    runbook: {
      quick: 'Make a new SAS with the least rights needed (write on the exports container), store it in secure properties, restart, and run the export again.',
      permanent: 'Authenticate as a service principal with the OAuth client credentials grant, so tokens are short lived and renewed by the connector. If a SAS must stay, keep it in a vault, issue it short lived, and rotate it on a schedule with an owner.',
      where: ['src/main/mule/global.xml: http:authentication of Blob_API', 'Runtime Manager: secure properties blob.clientId and blob.clientSecret', 'The storage account: role assignment on the exports container'],
      prevent: ['Keep a register of every SAS and secret with its expiry date and alert 30 days before', 'Alert on the first 403 from storage, not only on a failed run'],
    },
  },

  {
    id: 'blob-list-first-page',
    title: 'The listing returns only the first 5,000 blobs',
    severity: 'P2',
    error: 'No error: the flow indexed 5,000 scans and stopped',
    symptom: 'On a busy day 2,300 proof of delivery scans are never indexed. The flow reports success.',
    story:
      'Drivers of Bayline Carriers upload proof of delivery scans to the pod-scans container under a folder per day. At 01:00 pod-blob-index lists the folder of the day before and writes one row per scan to POD_INDEX in Oracle, so customer service can find them. Yesterday was the first day above 5,000 scans: 7,300. Customer service cannot find 2,300 of them, and the flow log says 5,000 indexed.',
    app: 'pod-blob-index',
    flow: {
      name: 'pod-indexFlow',
      steps: [
        ['src', 'Scheduler', 'every night at 01:00'],
        ['list', 'HTTP Request', 'List Blobs, prefix of the day, one call'],
        ['each', 'For Each', 'every Blob in the response'],
        ['db', 'Database Insert', 'POD_INDEX'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every night at 01:00'],
        ['list', 'HTTP Request', 'List Blobs, with the marker of the last page'],
        ['each', 'For Each', 'every Blob in this page'],
        ['db', 'Database Insert', 'POD_INDEX'],
        ['next', 'Flow Reference', 'the same flow again while NextMarker is set'],
      ],
    },
    failAt: 'list',
    metrics: [
      { id: 'indexed', label: 'Scans indexed in POD_INDEX', start: 5000, broken: 0, patched: 115, fixed: 115, max: 7300 },
      { id: 'missing', label: 'Scans missing from the index', start: 2300, broken: 0, patched: -115, fixed: -115 },
      { id: 'pages', label: 'Pages read in the last listing', start: 1, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [
        ['INFO', 'pod-indexFlow: List Blobs pod-scans prefix 2026/11/02/, 5000 blobs'],
        ['INFO', 'pod-indexFlow: 5000 scans indexed, done'],
      ],
      broken: [['DEBUG', 'pod-indexFlow: idle until the next night']],
      patched: [['INFO', 'pod-indexFlow (manual, hour 2026/11/02/{n}): scans indexed']],
      fixed: [['INFO', 'pod-indexFlow: page with marker, scans indexed, NextMarker set, next page']],
    },
    evidence: [
      { title: 'End of the List Blobs response', text: '<EnumerationResults ContainerName="pod-scans">\n  <Prefix>2026/11/02/</Prefix>\n  <MaxResults>5000</MaxResults>\n  <Blobs>... 5000 Blob elements ...</Blobs>\n  <NextMarker>2!124!MDAwMDQ...</NextMarker>\n</EnumerationResults>' },
      { title: 'Storage browser: pod-scans/2026/11/02/', text: 'Blob count: 7,300\nTotal size: 4.6 GB' },
      { title: 'SELECT COUNT(*) FROM POD_INDEX WHERE scan_date = DATE \'2026-11-02\'', text: 'COUNT(*)\n--------\n    5000' },
    ],
    quick: {
      options: [
        { label: 'Run the flow by hand once per hour of yesterday (prefix 2026/11/02/00 to 23)', ok: true, note: 'No hour has more than 5,000 scans, so each call returns all of its blobs and the 2,300 missing scans get indexed. Tonight the daily run makes one call again.', log: [['INFO', 'pod-indexFlow: manual run, 24 hourly prefixes']] },
        { label: 'Run the flow again for 2026/11/02', ok: false, note: 'It lists the same first 5,000 blobs, inserts nothing new, and still never reads page 2.', log: [['INFO', 'pod-indexFlow: List Blobs pod-scans prefix 2026/11/02/, 5000 blobs'], ['WARN', 'pod-indexFlow: 5000 duplicates skipped']] },
        { label: 'Ask the drivers to upload again', ok: false, note: 'The scans are in the container. The index is missing them, not the storage.' },
      ],
      relapse: 10,
      back: [['INFO', 'pod-indexFlow: nightly run, prefix 2026/11/03/, 5000 blobs'], ['WARN', 'Storage browser shows 6,900 scans for 2026/11/03: 1,900 not indexed again']],
    },
    permanent: {
      file: 'src/main/mule/pod-index.xml',
      where: 'Anypoint Studio: the listing of pod-indexFlow',
      lang: 'xml',
      before: `<flow name="pod-indexFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 1 * * ?"/></scheduling-strategy>
  </scheduler>
  <set-variable variableName="prefix"
      value="#[(now() - |P1D|) as String {format: 'yyyy/MM/dd/'}]"/>
  <http:request config-ref="Blob_API" method="GET" path="/pod-scans">
    <http:query-params>#[{ restype: 'container', comp: 'list',
        prefix: vars.prefix }]</http:query-params>
  </http:request>
  <foreach collection="#[payload.EnumerationResults.Blobs.*Blob]">
    <flow-ref name="insert-pod-row"/>
  </foreach>
</flow>`,
      options: [
        {
          label: 'Read NextMarker and call the listing again until it is empty',
          ok: true,
          note: 'List Blobs returns at most 5,000 blobs a call and puts a NextMarker in the body when there is more. The page flow indexes one page, keeps the marker, and calls itself with it until the marker is empty. Each page holds at most 5,000 blobs in memory.',
          after: `<flow name="pod-indexFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 1 * * ?"/></scheduling-strategy>
  </scheduler>
  <set-variable variableName="prefix"
      value="#[(now() - |P1D|) as String {format: 'yyyy/MM/dd/'}]"/>
  <set-variable variableName="marker" value="#['']"/>
  <flow-ref name="pod-list-pageFlow"/>
</flow>

<flow name="pod-list-pageFlow">
  <http:request config-ref="Blob_API" method="GET" path="/pod-scans">
    <http:query-params>#[{ restype: 'container', comp: 'list',
        prefix: vars.prefix, maxresults: '5000',
        (marker: vars.marker) if (!isEmpty(vars.marker)) }]</http:query-params>
  </http:request>
  <set-variable variableName="marker"
      value="#[payload.EnumerationResults.NextMarker default '']"/>
  <foreach collection="#[payload.EnumerationResults.Blobs.*Blob]">
    <flow-ref name="insert-pod-row"/>
  </foreach>
  <choice>
    <when expression="#[!isEmpty(vars.marker)]">
      <flow-ref name="pod-list-pageFlow"/>
    </when>
  </choice>
</flow>`,
        },
        {
          label: 'Ask for maxresults=10000',
          ok: false,
          note: 'The service caps a page at 5,000 whatever you ask for. The response still ends with a NextMarker that the flow ignores.',
          after: `<flow name="pod-indexFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 1 * * ?"/></scheduling-strategy>
  </scheduler>
  <set-variable variableName="prefix"
      value="#[(now() - |P1D|) as String {format: 'yyyy/MM/dd/'}]"/>
  <http:request config-ref="Blob_API" method="GET" path="/pod-scans">
    <http:query-params>#[{ restype: 'container', comp: 'list',
        prefix: vars.prefix, maxresults: '10000' }]</http:query-params>
  </http:request>
  <foreach collection="#[payload.EnumerationResults.Blobs.*Blob]">
    <flow-ref name="insert-pod-row"/>
  </foreach>
</flow>`,
        },
        {
          label: 'Loop on the x-ms-continuation response header',
          ok: false,
          note: 'Continuation headers such as x-ms-continuation-NextPartitionKey belong to Table storage. List Blobs puts the marker in the XML body as NextMarker, so the header is always empty and the loop stops after page 1.',
          after: `<flow name="pod-indexFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 1 * * ?"/></scheduling-strategy>
  </scheduler>
  <set-variable variableName="prefix"
      value="#[(now() - |P1D|) as String {format: 'yyyy/MM/dd/'}]"/>
  <http:request config-ref="Blob_API" method="GET" path="/pod-scans">
    <http:query-params>#[{ restype: 'container', comp: 'list',
        prefix: vars.prefix }]</http:query-params>
  </http:request>
  <set-variable variableName="marker"
      value="#[attributes.headers.'x-ms-continuation' default '']"/>
  <foreach collection="#[payload.EnumerationResults.Blobs.*Blob]">
    <flow-ref name="insert-pod-row"/>
  </foreach>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'pod-indexFlow: nightly run, prefix 2026/11/03/'],
      ['INFO', 'pod-list-pageFlow: page 1, 5000 blobs, NextMarker set'],
      ['INFO', 'pod-list-pageFlow: page 2, 1900 blobs, no NextMarker, 6900 scans indexed'],
    ],
    cause: 'List Blobs returns at most 5,000 blobs per call. When there are more, the response ends with a NextMarker and the caller must ask again with it. The flow made one call and never looked at NextMarker, so every scan after the first 5,000 was skipped with no error.',
    runbook: {
      quick: 'Index the missing scans by running the flow per hour of the day, where each call stays under 5,000 blobs.',
      permanent: 'Page through the listing: pass marker from NextMarker, loop until it is empty, and handle each page before the next call so memory holds one page.',
      where: ['src/main/mule/pod-index.xml: the http:request of the listing and a new pod-list-pageFlow'],
      prevent: ['Reconcile the count in POD_INDEX with the blob count of the day and alert on a difference', 'Test every listing against a folder with more than one page'],
    },
  },

  {
    id: 'blob-lease-stuck',
    title: 'A lease taken for the update is never released',
    severity: 'P2',
    error: 'HTTP:CONFLICT: HTTP PUT on resource /snapshots/stock/current.json?comp=lease failed: conflict (409), LeaseAlreadyPresent',
    symptom: 'The stock snapshot stopped updating at 14:09. Every run since then fails to take the lease and the shops read stock that gets older each minute.',
    story:
      'The Brightmart shop pages read snapshots/stock/current.json to show what is on the shelf. stock-blob-publish rewrites it every 10 minutes. To keep a second writer out while it writes, the flow takes a lease on the blob with an infinite duration, writes the JSON and releases the lease. At 14:09 the write timed out after 30 seconds, the error went straight to the handler and the release step never ran. The blob is still locked, and every run since fails on the lease.',
    app: 'stock-blob-publish',
    flow: {
      name: 'stock-publishFlow',
      steps: [
        ['src', 'Scheduler', 'every 10 minutes'],
        ['db', 'Database Select', 'STOCK_LEVEL, current rows'],
        ['lease', 'HTTP Request', 'Lease Blob, acquire, duration -1 (infinite)'],
        ['put', 'HTTP Request', 'Put Blob with the lease id, 30 s timeout'],
        ['rel', 'HTTP Request', 'Lease Blob, release, only when the write worked'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every 10 minutes'],
        ['db', 'Database Select', 'STOCK_LEVEL, current rows'],
        ['lease', 'HTTP Request', 'Lease Blob, acquire, duration 60 seconds'],
        ['put', 'HTTP Request', 'Put Blob with the lease id, 30 s timeout'],
        ['rel', 'HTTP Request', 'Lease Blob, release, on success and in the error handler'],
      ],
    },
    failAt: 'lease',
    metrics: [
      { id: 'age', label: 'Minutes since stock/current.json was written', start: 35, broken: 1, patched: -4, fixed: -6 },
      { id: 'failed', label: 'Runs refused on the lease', start: 3, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'written', label: 'Stock snapshots written today', start: 52, broken: 0, patched: 0.5, fixed: 1 },
    ],
    logs: {
      start: [['ERROR', 'stock-publishFlow: HTTP:CONFLICT 409 LeaseAlreadyPresent on stock/current.json?comp=lease, There is already a lease on the blob']],
      broken: [
        ['INFO', 'stock-publishFlow: run {n}, acquiring a lease on stock/current.json, duration -1'],
        ['ERROR', 'stock-publishFlow: HTTP:CONFLICT 409 LeaseAlreadyPresent, There is already a lease on the blob'],
        ['WARN', 'stock-publishFlow: stock/current.json not updated, the last write was at 14:08'],
      ],
      patched: [['INFO', 'stock-publishFlow: run {n}, lease acquired, stock/current.json written, 201 Created, lease released']],
      fixed: [['INFO', 'stock-publishFlow: run {n}, lease of 60 s acquired, 201 Created, lease released']],
    },
    evidence: [
      { title: 'Blob properties of snapshots/stock/current.json', text: 'Lease status    Locked\nLease state     Leased\nLease duration  Infinite\nLast modified   14:08:52' },
      { title: 'The log around 14:09', text: '14:09:02 Put Blob stock/current.json, HTTP:TIMEOUT after 30000 ms\n14:09:02 On Error Propagate: error logged, flow ended (the release step is after the write)\n14:19:00 acquire lease: 409 LeaseAlreadyPresent\n14:29:00 acquire lease: 409 LeaseAlreadyPresent' },
      { title: 'The lease request in stock-publish.xml', text: '<http:headers>#[{ \'x-ms-lease-action\': \'acquire\',\n    \'x-ms-lease-duration\': \'-1\' }]</http:headers>' },
    ],
    quick: {
      options: [
        { label: 'Break the lease with az storage blob lease break, so the next run can take it', ok: true, note: 'The blob is free and the next run writes the new snapshot. The flow still takes an infinite lease and releases it only after a good write, so the next failed write locks the blob again.', log: [['INFO', 'az storage blob lease break: stock/current.json, lease state Broken'], ['INFO', 'stock-publishFlow: the next run takes a new lease']] },
        { label: 'Delete stock/current.json so the next run creates it again', ok: false, note: 'A delete without the lease id is refused while the lease is held. Even if it went through, the shop pages would get 404 until the next run.', log: [['ERROR', 'az storage blob delete: 412 LeaseIdMissing, There is currently a lease on the blob and no lease ID was specified']] },
        { label: 'Restart the application', ok: false, note: 'The lease lives on the blob in Azure, not in the app. The first run after the restart gets the same 409.', log: [['INFO', 'Application restarted'], ['ERROR', 'stock-publishFlow: HTTP:CONFLICT 409 LeaseAlreadyPresent']] },
      ],
      relapse: 8,
      back: [['WARN', 'stock-publishFlow: run {n}, Put Blob HTTP:TIMEOUT, the lease was not released'], ['ERROR', 'stock-publishFlow: HTTP:CONFLICT 409 LeaseAlreadyPresent, the blob is locked again']],
    },
    permanent: {
      file: 'src/main/mule/stock-publish.xml',
      where: 'Anypoint Studio: the lease, the Put Blob and the release in stock-publishFlow',
      lang: 'xml',
      before: `<set-variable variableName="snapshot" value="#[payload]"/>
<http:request config-ref="Blob_API" method="PUT"
    path="/snapshots/stock/current.json">
  <http:query-params>#[{ comp: 'lease' }]</http:query-params>
  <http:headers>#[{ 'x-ms-lease-action': 'acquire',
      'x-ms-lease-duration': '-1' }]</http:headers>
</http:request>
<set-variable variableName="leaseId"
    value="#[attributes.headers.'x-ms-lease-id']"/>
<http:request config-ref="Blob_API" method="PUT"
    path="/snapshots/stock/current.json" responseTimeout="30000">
  <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob',
      'x-ms-lease-id': vars.leaseId }]</http:headers>
  <http:body>#[vars.snapshot]</http:body>
</http:request>
<http:request config-ref="Blob_API" method="PUT"
    path="/snapshots/stock/current.json">
  <http:query-params>#[{ comp: 'lease' }]</http:query-params>
  <http:headers>#[{ 'x-ms-lease-action': 'release',
      'x-ms-lease-id': vars.leaseId }]</http:headers>
</http:request>`,
      options: [
        {
          label: 'Take a 60 second lease, and release it after the write and in the error handler',
          ok: true,
          note: 'A lease of 60 seconds ends by itself even if the worker dies between the acquire and the release, and 60 seconds covers the 30 second write. The error handler releases the lease at once on a failed write, then lets the error go on so the run is still reported as failed. The next run finds the blob free.',
          after: `<set-variable variableName="snapshot" value="#[payload]"/>
<http:request config-ref="Blob_API" method="PUT"
    path="/snapshots/stock/current.json">
  <http:query-params>#[{ comp: 'lease' }]</http:query-params>
  <http:headers>#[{ 'x-ms-lease-action': 'acquire',
      'x-ms-lease-duration': '60' }]</http:headers>
</http:request>
<set-variable variableName="leaseId"
    value="#[attributes.headers.'x-ms-lease-id']"/>
<try>
  <http:request config-ref="Blob_API" method="PUT"
      path="/snapshots/stock/current.json" responseTimeout="30000">
    <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob',
        'x-ms-lease-id': vars.leaseId }]</http:headers>
    <http:body>#[vars.snapshot]</http:body>
  </http:request>
  <error-handler>
    <on-error-propagate>
      <http:request config-ref="Blob_API" method="PUT"
          path="/snapshots/stock/current.json">
        <http:query-params>#[{ comp: 'lease' }]</http:query-params>
        <http:headers>#[{ 'x-ms-lease-action': 'release',
            'x-ms-lease-id': vars.leaseId }]</http:headers>
      </http:request>
    </on-error-propagate>
  </error-handler>
</try>
<http:request config-ref="Blob_API" method="PUT"
    path="/snapshots/stock/current.json">
  <http:query-params>#[{ comp: 'lease' }]</http:query-params>
  <http:headers>#[{ 'x-ms-lease-action': 'release',
      'x-ms-lease-id': vars.leaseId }]</http:headers>
</http:request>`,
        },
        {
          label: 'Keep the infinite lease and release it in the error handler',
          ok: false,
          note: 'This covers a timeout, but not a worker that restarts or is killed between the acquire and the release. The error handler never runs then, and an infinite lease stays on the blob until someone breaks it by hand.',
          after: `<set-variable variableName="snapshot" value="#[payload]"/>
<http:request config-ref="Blob_API" method="PUT"
    path="/snapshots/stock/current.json">
  <http:query-params>#[{ comp: 'lease' }]</http:query-params>
  <http:headers>#[{ 'x-ms-lease-action': 'acquire',
      'x-ms-lease-duration': '-1' }]</http:headers>
</http:request>
<set-variable variableName="leaseId"
    value="#[attributes.headers.'x-ms-lease-id']"/>
<try>
  <http:request config-ref="Blob_API" method="PUT"
      path="/snapshots/stock/current.json" responseTimeout="30000">
    <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob',
        'x-ms-lease-id': vars.leaseId }]</http:headers>
    <http:body>#[vars.snapshot]</http:body>
  </http:request>
  <error-handler>
    <on-error-propagate>
      <http:request config-ref="Blob_API" method="PUT"
          path="/snapshots/stock/current.json">
        <http:query-params>#[{ comp: 'lease' }]</http:query-params>
        <http:headers>#[{ 'x-ms-lease-action': 'release',
            'x-ms-lease-id': vars.leaseId }]</http:headers>
      </http:request>
    </on-error-propagate>
  </error-handler>
</try>
<http:request config-ref="Blob_API" method="PUT"
    path="/snapshots/stock/current.json">
  <http:query-params>#[{ comp: 'lease' }]</http:query-params>
  <http:headers>#[{ 'x-ms-lease-action': 'release',
      'x-ms-lease-id': vars.leaseId }]</http:headers>
</http:request>`,
        },
        {
          label: 'Drop the lease and write the blob with no lock at all',
          ok: false,
          note: 'The 409 is gone, but so is the protection. The nightly rebuild job also writes this blob, and now whichever write lands last wins with no warning, so an older snapshot can replace a newer one.',
          after: `<http:request config-ref="Blob_API" method="PUT"
    path="/snapshots/stock/current.json" responseTimeout="30000">
  <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
  <http:body>#[payload]</http:body>
</http:request>`,
        },
      ],
    },
    retest: [
      ['INFO', 'stock-publishFlow: run {n}, lease of 60 s acquired on stock/current.json'],
      ['WARN', 'stock-publishFlow: Put Blob HTTP:TIMEOUT after 30000 ms'],
      ['INFO', 'stock-publishFlow: error handler released the lease, the blob is unlocked, the run is reported as failed'],
      ['INFO', 'stock-publishFlow: next run, lease acquired, stock/current.json written, 201 Created'],
    ],
    cause: 'The flow takes a lease with an infinite duration and releases it as the last step. When the write fails, the error goes straight to the handler and the release step is skipped, so the lease stays on the blob for ever. Every later run then fails with LeaseAlreadyPresent and the snapshot gets older.',
    runbook: {
      quick: 'Break the lease on the blob with the Azure CLI so the next run can take it, and check that the new snapshot is written.',
      permanent: 'Take a lease with a finite duration (15 to 60 seconds), pass its id on the write, and release it in the error handler as well as after the write. A finite lease frees the blob by itself even when the worker dies.',
      where: ['src/main/mule/stock-publish.xml: the acquire, the write and the release of stock-publishFlow'],
      prevent: ['Never use an infinite lease from a flow that can fail between the acquire and the release', 'Alert when stock/current.json is older than three schedule cycles'],
    },
  },

  {
    id: 'blob-event-duplicates',
    title: 'The same blob created event arrives twice and the manifest is loaded twice',
    severity: 'P2',
    error: 'No error: Event Grid delivered the same BlobCreated event twice and both were loaded',
    symptom: 'Some manifests show every line twice in MANIFEST_LINE. The Event Grid log shows two deliveries of one event for each of them.',
    story:
      'Bayline Carriers uploads a shipment manifest to the manifests container. Event Grid posts a BlobCreated event to the HTTP listener of manifest-blob-loader, which downloads the CSV and bulk inserts the lines into Oracle. Event Grid delivers at least once and expects an answer in 30 seconds. A large manifest takes 40 seconds to load, so the answer comes late, Event Grid sends the event again, and the second delivery loads the same manifest while the first is still running.',
    app: 'manifest-blob-loader',
    flow: {
      name: 'manifest-eventFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /events/blob-created, from Event Grid'],
        ['get', 'Azure Storage Download blob', 'manifests/{blob from the event}'],
        ['map', 'Transform Message', 'CSV to Java, one row a line'],
        ['db', 'Database Bulk insert', 'MANIFEST_LINE, answer sent after the insert'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'HTTP Listener', 'POST /events/blob-created, from Event Grid'],
        ['idem', 'Idempotent Message Validator', 'key: the event id, persistent object store'],
        ['get', 'Azure Storage Download blob', 'manifests/{blob from the event}'],
        ['map', 'Transform Message', 'CSV to Java, one row a line'],
        ['db', 'Database Bulk insert', 'MANIFEST_LINE, a repeated event is answered 200 and ignored'],
      ],
    },
    failAt: 'db',
    metrics: [
      { id: 'dup', label: 'Duplicate rows in MANIFEST_LINE', start: 1600, broken: 60, patched: -250, fixed: -100 },
      { id: 'twice', label: 'Manifests loaded twice', start: 4, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'ignored', label: 'Repeated events ignored', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [
        ['INFO', 'manifest-eventFlow: event 7c1e0a52 for manifests/man_20261102_04.csv, loaded 410 lines in 40 s'],
        ['INFO', 'manifest-eventFlow: event 7c1e0a52 for manifests/man_20261102_04.csv, loaded 410 lines in 38 s'],
      ],
      broken: [
        ['INFO', 'manifest-eventFlow: event {id} for manifests/man_20261102_{n}.csv, loading'],
        ['WARN', 'manifest-eventFlow: event {id} received again, the first delivery is still loading'],
        ['INFO', 'manifest-eventFlow: event {id} loaded 410 lines, the same manifest is now in MANIFEST_LINE twice'],
      ],
      patched: [['INFO', 'Oracle: DELETE of repeated rows in MANIFEST_LINE done, 410 rows removed for man_20261102_{n}.csv']],
      fixed: [['INFO', 'manifest-eventFlow: event {id}, manifest loaded once, 410 lines']],
    },
    evidence: [
      { title: 'Event Grid delivery log', text: 'id 7c1e0a52  attempt 1  14:02:11  timeout after 30 s\nid 7c1e0a52  attempt 2  14:02:41  200 OK after 38 s\nBoth attempts reached the app.' },
      { title: 'SELECT manifest_id, line_no, COUNT(*) FROM MANIFEST_LINE GROUP BY manifest_id, line_no HAVING COUNT(*) > 1', text: 'man_20261102_04.csv   1   2\nman_20261102_04.csv   2   2\nman_20261102_04.csv   3   2\n... 410 lines, each twice' },
      { title: 'The listener flow in manifest-loader.xml', text: '<http:listener config-ref="Events_Listener" path="/events/blob-created"/>\n<!-- no check that this event id was handled before -->' },
    ],
    quick: {
      options: [
        { label: 'Delete the repeated rows of the affected manifests in Oracle with a ROW_NUMBER query', ok: true, note: 'The reports show the right counts again. Event Grid still sends an event twice whenever a load runs past 30 seconds, so the rows double again with the next large manifest.', log: [['INFO', 'Oracle: DELETE FROM MANIFEST_LINE, rows with ROW_NUMBER() greater than 1, 1600 rows removed']] },
        { label: 'Replay the failed events from the Event Grid dead letter container', ok: false, note: 'Nothing failed. Both deliveries worked, so there is nothing in the dead letter container, and a replay would load more copies.', log: [['INFO', 'Event Grid: dead letter container is empty']] },
        { label: 'Restart the application', ok: false, note: 'It changes nothing. The next large manifest runs past 30 seconds again and its event is sent again.', log: [['INFO', 'Application restarted']] },
      ],
      relapse: 8,
      back: [['INFO', 'manifest-eventFlow: event {id} for manifests/man_20261103_09.csv, 52 s to load'], ['WARN', 'manifest-eventFlow: event {id} received again, MANIFEST_LINE has the manifest twice']],
    },
    permanent: {
      file: 'src/main/mule/manifest-loader.xml',
      where: 'Anypoint Studio: the start of manifest-eventFlow and the error handler of the flow',
      lang: 'xml',
      before: `<flow name="manifest-eventFlow">
  <http:listener config-ref="Events_Listener" path="/events/blob-created"/>
  <set-variable variableName="blobName"
      value="#[last(payload[0].subject splitBy '/')]"/>
  <azure-storage:download-blob config-ref="Blob_Storage">
    <azure-storage:blob container="manifests" fileName="#[vars.blobName]"/>
  </azure-storage:download-blob>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map { manifestId: vars.blobName, lineNo: $$ + 1, sku: $.sku, qty: $.qty as Number }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Ops_DB">
    <db:sql>INSERT INTO MANIFEST_LINE VALUES (:manifestId, :lineNo, :sku, :qty)</db:sql>
  </db:bulk-insert>
</flow>`,
      options: [
        {
          label: 'Check the event id with an Idempotent Message Validator on a persistent object store, and answer 200 to a repeat',
          ok: true,
          note: 'The validator records the event id before the load starts, so the second delivery is rejected at once even while the first is still running. The persistent store keeps the ids over a restart and is shared by all workers, and the TTL clears old ids. The DUPLICATE_MESSAGE handler answers 200, so Event Grid stops sending the event.',
          after: `<os:object-store name="Event_Store" persistent="true"
    entryTtl="1" entryTtlUnit="DAYS"
    expirationInterval="1" expirationIntervalUnit="HOURS"/>
<flow name="manifest-eventFlow">
  <http:listener config-ref="Events_Listener" path="/events/blob-created"/>
  <idempotent-message-validator idExpression="#[payload[0].id]"
      objectStore="Event_Store"/>
  <set-variable variableName="blobName"
      value="#[last(payload[0].subject splitBy '/')]"/>
  <azure-storage:download-blob config-ref="Blob_Storage">
    <azure-storage:blob container="manifests" fileName="#[vars.blobName]"/>
  </azure-storage:download-blob>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map { manifestId: vars.blobName, lineNo: $$ + 1, sku: $.sku, qty: $.qty as Number }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Ops_DB">
    <db:sql>INSERT INTO MANIFEST_LINE VALUES (:manifestId, :lineNo, :sku, :qty)</db:sql>
  </db:bulk-insert>
  <error-handler>
    <on-error-continue type="DUPLICATE_MESSAGE">
      <logger level="WARN" message="Repeated event ignored"/>
      <set-payload value="#['duplicate ignored']"/>
    </on-error-continue>
  </error-handler>
</flow>`,
        },
        {
          label: 'Use the validator with its default in-memory store',
          ok: false,
          note: 'The ids live in the memory of one worker. A second worker has its own empty store and loads the repeat, and a restart forgets every id. A repeat also gets a 500 with no handler, so Event Grid keeps sending it.',
          after: `<flow name="manifest-eventFlow">
  <http:listener config-ref="Events_Listener" path="/events/blob-created"/>
  <idempotent-message-validator idExpression="#[payload[0].id]"/>
  <set-variable variableName="blobName"
      value="#[last(payload[0].subject splitBy '/')]"/>
  <azure-storage:download-blob config-ref="Blob_Storage">
    <azure-storage:blob container="manifests" fileName="#[vars.blobName]"/>
  </azure-storage:download-blob>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload map { manifestId: vars.blobName, lineNo: $$ + 1, sku: $.sku, qty: $.qty as Number }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <db:bulk-insert config-ref="Ops_DB">
    <db:sql>INSERT INTO MANIFEST_LINE VALUES (:manifestId, :lineNo, :sku, :qty)</db:sql>
  </db:bulk-insert>
</flow>`,
        },
        {
          label: 'Select the manifest id from MANIFEST_LINE first and insert only when it is not there',
          ok: false,
          note: 'Both deliveries run at the same time, so both selects see no rows and both insert. The check and the insert are two steps with nothing between them, and a repeat that comes late is not the only case that fails.',
          after: `<flow name="manifest-eventFlow">
  <http:listener config-ref="Events_Listener" path="/events/blob-created"/>
  <set-variable variableName="blobName"
      value="#[last(payload[0].subject splitBy '/')]"/>
  <db:select config-ref="Ops_DB">
    <db:sql>SELECT COUNT(*) AS c FROM MANIFEST_LINE WHERE manifest_id = :id</db:sql>
    <db:input-parameters>#[{ id: vars.blobName }]</db:input-parameters>
  </db:select>
  <choice>
    <when expression="#[payload[0].c == 0]">
      <azure-storage:download-blob config-ref="Blob_Storage">
        <azure-storage:blob container="manifests" fileName="#[vars.blobName]"/>
      </azure-storage:download-blob>
      <db:bulk-insert config-ref="Ops_DB">
        <db:sql>INSERT INTO MANIFEST_LINE VALUES (:manifestId, :lineNo, :sku, :qty)</db:sql>
      </db:bulk-insert>
    </when>
  </choice>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'manifest-eventFlow: event 3b90d6e1 for manifests/man_20261103_09.csv, loading'],
      ['WARN', 'manifest-eventFlow: event 3b90d6e1 delivered again after 30 s, MULE:DUPLICATE_MESSAGE, answered 200'],
      ['INFO', 'manifest-eventFlow: event 3b90d6e1 loaded 410 lines once, Event Grid delivery complete'],
    ],
    cause: 'Event Grid delivers each event at least once and sends it again when the answer takes more than 30 seconds. The flow loads the manifest before it answers and keeps no record of the event ids it has handled, so a slow load gets a second delivery that loads the same lines again.',
    runbook: {
      quick: 'Delete the repeated rows of the affected manifests in Oracle and rerun the reports.',
      permanent: 'Treat every event as a possible repeat. Validate the event id with an Idempotent Message Validator on a persistent object store, and answer 200 on MULE:DUPLICATE_MESSAGE so the delivery is closed. Clean the existing repeated rows once.',
      where: ['src/main/mule/manifest-loader.xml: the idempotent-message-validator, the object store and the on-error-continue of manifest-eventFlow'],
      prevent: ['Key a repeat check on the event id, not on the blob name, so a corrected file with the same name is still loaded', 'Add a unique key on manifest_id and line_no in Oracle as a second guard'],
    },
  },

  {
    id: 'blob-copy-then-delete',
    title: 'The archive move deletes the source before the copy finishes',
    severity: 'P1',
    error: 'No error: Copy Blob returned 202 Accepted, the source was deleted, and the archive copy ended with x-ms-copy-status failed',
    symptom: 'Three supplier catalogs are gone from the intake container, and the archive holds a 0 byte file for each of them.',
    story:
      'Brightmart suppliers send product catalogs of 2 to 7 GB to the catalog-in container of the intake account. After loading a catalog, catalog-blob-archive moves it to the vault account: a Copy Blob call, then a delete of the source. The first catalogs were small and the copy was done by the time the delete ran. Copying 6 GB between two accounts runs in the background and takes minutes. The flow deletes the source as soon as it gets 202 Accepted, and the copy then fails with nothing left to read.',
    app: 'catalog-blob-archive',
    flow: {
      name: 'catalog-archiveFlow',
      steps: [
        ['src', 'Scheduler', 'every 15 minutes, catalogs loaded and not archived'],
        ['copy', 'HTTP Request', 'Copy Blob to the vault account, 202 Accepted'],
        ['del', 'Azure Storage Delete blob', 'the source in catalog-in, right after the 202'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every 15 minutes, catalogs loaded and not archived'],
        ['copy', 'HTTP Request', 'Copy Blob to the vault account, 202 Accepted'],
        ['poll', 'Until Successful', 'Get Blob Properties until x-ms-copy-status is success'],
        ['del', 'Azure Storage Delete blob', 'the source, only after the size matches'],
      ],
    },
    failAt: 'del',
    metrics: [
      { id: 'lost', label: 'Catalogs gone from intake with a failed archive copy', start: 3, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'zero', label: '0 byte files in the vault container', start: 3, broken: 0.25, patched: -0.25, fixed: -0.25 },
      { id: 'archived', label: 'Catalogs safely in the vault', start: 120, broken: 0, patched: 0.5, fixed: 1 },
    ],
    logs: {
      start: [['ERROR', 'catalog-archiveFlow: vault/catalog_20261102_03.zip x-ms-copy-status failed, 0 bytes, source already deleted']],
      broken: [
        ['INFO', 'catalog-archiveFlow: Copy Blob catalog_20261102_{n}.zip to the vault account, 202 Accepted, x-ms-copy-status pending'],
        ['INFO', 'catalog-archiveFlow: Delete blob catalog-in/catalog_20261102_{n}.zip, 202 Accepted'],
        ['ERROR', 'catalog-archiveFlow: vault copy of catalog_20261102_{n}.zip failed, the source blob does not exist'],
      ],
      patched: [['INFO', 'catalog-archiveFlow: catalog_{n}.zip resent by the supplier, kept in catalog-in, copied by hand with the status checked']],
      fixed: [['INFO', 'catalog-archiveFlow: catalog_{n}.zip copy status success, 6.8 GB, source deleted']],
    },
    evidence: [
      { title: 'Get Blob Properties of vault/catalog_20261102_03.zip', text: 'x-ms-copy-status              failed\nx-ms-copy-status-description  404 The specified blob does not exist\nContent-Length                0' },
      { title: 'The log at the time of the move', text: '02:10:04 Copy Blob catalog_20261102_03.zip, 6.8 GB, 202 Accepted, x-ms-copy-status pending\n02:10:05 Delete blob catalog-in/catalog_20261102_03.zip, 202 Accepted\n02:10:09 the copy finds no source' },
      { title: 'The two calls in catalog-archive.xml', text: '<http:request method="PUT" ...>  Copy Blob, uses x-ms-copy-source\n<azure-storage:delete-blob ...>  runs on the next line, no check of the copy' },
    ],
    quick: {
      options: [
        { label: 'Ask the suppliers to resend the three catalogs, and switch the delete step off until the flow is changed', ok: true, note: 'The catalogs come back into intake and are archived by hand with the copy status checked. The flow still deletes right after the 202, so the next large catalog is lost the same way when the step is switched on again.', log: [['INFO', 'catalog-archiveFlow: delete step disabled in the properties, archive.deleteSource=false'], ['INFO', 'Suppliers: 3 catalogs resent to catalog-in']] },
        { label: 'Run the archive flow again for the three catalogs', ok: false, note: 'The sources are deleted, so Copy Blob finds nothing to copy and returns 404. The vault keeps its 0 byte files.', log: [['ERROR', 'catalog-archiveFlow: Copy Blob 404 CannotVerifyCopySource, the source blob does not exist']] },
        { label: 'Restart the application', ok: false, note: 'The catalogs are not in intake any more. The restart only brings the next archive run, which deletes in the same way.', log: [['INFO', 'Application restarted']] },
      ],
      relapse: 10,
      back: [['INFO', 'catalog-archiveFlow: delete step enabled again, Copy Blob catalog_20261110_01.zip, 5.9 GB, 202 Accepted'], ['ERROR', 'catalog-archiveFlow: source deleted, vault copy failed, catalog_20261110_01.zip is lost']],
    },
    permanent: {
      file: 'src/main/mule/catalog-archive.xml',
      where: 'Anypoint Studio: the Copy Blob request and the Delete blob of catalog-archiveFlow',
      lang: 'xml',
      before: `<http:request config-ref="Vault_API" method="PUT"
    path="#['/catalog-archive/' ++ vars.blobName]">
  <http:headers>#[{ 'x-ms-copy-source': vars.sourceUrl }]</http:headers>
</http:request>
<azure-storage:delete-blob config-ref="Blob_Storage">
  <azure-storage:blob container="catalog-in" fileName="#[vars.blobName]"/>
</azure-storage:delete-blob>`,
      options: [
        {
          label: 'Poll the copy status until it is success, check the size, and delete the source after that',
          ok: true,
          note: 'Copy Blob only starts the copy. Get Blob Properties returns x-ms-copy-status, which is pending until the bytes are in the vault. Until Successful polls it, and the size check against the source proves the copy is whole. The delete is reached only after both, and a copy that never succeeds leaves the source where it is.',
          after: `<http:request config-ref="Vault_API" method="PUT"
    path="#['/catalog-archive/' ++ vars.blobName]">
  <http:headers>#[{ 'x-ms-copy-source': vars.sourceUrl }]</http:headers>
</http:request>
<until-successful maxRetries="360" millisBetweenRetries="10000">
  <http:request config-ref="Vault_API" method="HEAD"
      path="#['/catalog-archive/' ++ vars.blobName]"/>
  <validation:is-true
      expression="#[attributes.headers.'x-ms-copy-status' == 'success']"
      message="Copy still running"/>
</until-successful>
<validation:is-true
    expression="#[attributes.headers.'content-length' as Number == vars.sourceSize]"
    message="Vault copy size does not match the source"/>
<azure-storage:delete-blob config-ref="Blob_Storage">
  <azure-storage:blob container="catalog-in" fileName="#[vars.blobName]"/>
</azure-storage:delete-blob>`,
        },
        {
          label: 'Delete the source only when Copy Blob answers 202',
          ok: false,
          note: 'A 202 only says that Azure accepted the request and the copy started. It is the answer for every copy, so the check always passes and the source is deleted while the copy is still pending.',
          after: `<http:request config-ref="Vault_API" method="PUT"
    path="#['/catalog-archive/' ++ vars.blobName]">
  <http:headers>#[{ 'x-ms-copy-source': vars.sourceUrl }]</http:headers>
</http:request>
<choice>
  <when expression="#[attributes.statusCode == 202]">
    <azure-storage:delete-blob config-ref="Blob_Storage">
      <azure-storage:blob container="catalog-in" fileName="#[vars.blobName]"/>
    </azure-storage:delete-blob>
  </when>
</choice>`,
        },
        {
          label: 'Wait 2 minutes between the copy and the delete',
          ok: false,
          note: 'The wait is a guess. A 6 GB copy between accounts can take longer than 2 minutes on a busy day, and then the source is deleted again while the copy is running. A longer wait only makes the guess safer, never certain.',
          after: `<http:request config-ref="Vault_API" method="PUT"
    path="#['/catalog-archive/' ++ vars.blobName]">
  <http:headers>#[{ 'x-ms-copy-source': vars.sourceUrl }]</http:headers>
</http:request>
<java:invoke-static class="java.lang.Thread" method="sleep(long)">
  <java:args>#[{ arg0: 120000 }]</java:args>
</java:invoke-static>
<azure-storage:delete-blob config-ref="Blob_Storage">
  <azure-storage:blob container="catalog-in" fileName="#[vars.blobName]"/>
</azure-storage:delete-blob>`,
        },
      ],
    },
    retest: [
      ['INFO', 'catalog-archiveFlow: Copy Blob catalog_20261110_01.zip, 5.9 GB, 202 Accepted, x-ms-copy-status pending'],
      ['DEBUG', 'catalog-archiveFlow: poll 14 of 360, x-ms-copy-status pending, 3.1 GB of 5.9 GB'],
      ['INFO', 'catalog-archiveFlow: x-ms-copy-status success, size 5.9 GB matches the source, source deleted'],
    ],
    cause: 'Copy Blob between two accounts is asynchronous: it answers 202 Accepted and copies in the background. The flow treated the 202 as a finished copy and deleted the source on the next line. For a large file the copy was still pending, lost its source and ended as failed with 0 bytes.',
    runbook: {
      quick: 'Get the lost catalogs from the suppliers, stop the delete step, and archive by hand with the copy status checked.',
      permanent: 'Delete the source only after the copy is proven: poll x-ms-copy-status until success, compare the size with the source, then delete. Let a copy that never succeeds fail the run and keep the source.',
      where: ['src/main/mule/catalog-archive.xml: the until-successful and the validation between the Copy Blob and the delete-blob'],
      prevent: ['Test every move step with a blob larger than the biggest one the supplier can send', 'Keep soft delete on the intake container as a second safety net, and alert on a 0 byte blob in the vault'],
    },
  },

  {
    id: 'blob-content-type',
    title: 'Uploaded receipts are stored as octet-stream and the browser saves them',
    severity: 'P3',
    error: 'No error: the blob is stored with Content-Type application/octet-stream, so the browser saves the PDF instead of showing it',
    symptom: 'Customers click a receipt link on the portal and get a file download with no extension in place of the PDF in the tab.',
    story:
      'The Brightmart portal links each order to its receipt in the receipts container. receipt-blob-publish makes a PDF per order and uploads it with a Put Blob call. After the last release the links no longer open in the browser tab: Chrome saves a file called 100234 and the phone app shows nothing. The PDF bytes are fine. Azure serves each blob with the Content-Type stored on it, and the flow never sets one.',
    app: 'receipt-blob-publish',
    flow: {
      name: 'receipt-publishFlow',
      steps: [
        ['src', 'Scheduler', 'every minute, orders without a receipt'],
        ['pdf', 'Transform Message', 'order to PDF, application/pdf'],
        ['put', 'HTTP Request', 'Put Blob, x-ms-blob-type only'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every minute, orders without a receipt'],
        ['pdf', 'Transform Message', 'order to PDF, application/pdf'],
        ['type', 'Set Variable', 'content type from the file extension'],
        ['put', 'HTTP Request', 'Put Blob with x-ms-blob-content-type and inline disposition'],
      ],
    },
    failAt: 'put',
    metrics: [
      { id: 'wrong', label: 'Receipts stored as octet-stream', start: 3100, broken: 40, patched: -1000, fixed: -500 },
      { id: 'tickets', label: 'Portal tickets: receipt will not open', start: 22, broken: 1, patched: -2, fixed: -3 },
    ],
    logs: {
      start: [['WARN', 'receipt-publishFlow: portal ticket 4418, the receipt link saves a file in place of showing it']],
      broken: [
        ['INFO', 'receipt-publishFlow: PUT /receipts/{n}.pdf, 48 KB, 201 Created'],
        ['WARN', 'Storage: receipts/{n}.pdf served as application/octet-stream'],
        ['WARN', 'Portal: receipt {n} downloaded, not displayed'],
      ],
      patched: [['INFO', 'az storage blob update: receipts/{n}.pdf content type set to application/pdf']],
      fixed: [['INFO', 'receipt-publishFlow: PUT /receipts/{n}.pdf, 201 Created, content type application/pdf, inline']],
    },
    evidence: [
      { title: 'Get Blob Properties of receipts/100234.pdf', text: 'Content-Type         application/octet-stream\nContent-Length       49,812\nContent-Disposition  (not set)\nx-ms-blob-type       BlockBlob' },
      { title: 'Curl against the receipt link', text: 'GET https://brightmart.blob.example.net/receipts/100234.pdf\nHTTP/1.1 200 OK\nContent-Type: application/octet-stream\nThe same blob uploaded in the portal shows Content-Type: application/pdf' },
      { title: 'The upload in receipt-publish.xml', text: '<http:request config-ref="Blob_API" method="PUT" path="...">\n  <http:headers>#[{ \'x-ms-blob-type\': \'BlockBlob\' }]</http:headers>' },
    ],
    quick: {
      options: [
        { label: 'Run az storage blob update on the receipts container to set the content type of the 3,100 PDFs', ok: true, note: 'Every stored receipt opens in the tab again. The flow still uploads with no content type, so each new receipt is stored as octet-stream and the tickets start again.', log: [['INFO', 'az storage blob update --content-type application/pdf: 3100 blobs updated']] },
        { label: 'Clear the cache of the portal and the browser', ok: false, note: 'The cache is not the cause. The server answers with application/octet-stream every time, so a fresh request gets the same header.', log: [['INFO', 'Portal cache cleared'], ['WARN', 'Storage: receipts/100235.pdf served as application/octet-stream']] },
        { label: 'Restart the application', ok: false, note: 'It changes nothing. The next upload sends the same headers and the blob is stored with the same default type.', log: [['INFO', 'Application restarted']] },
      ],
      relapse: 8,
      back: [['INFO', 'receipt-publishFlow: PUT /receipts/{n}.pdf, 201 Created'], ['WARN', 'Portal: receipt {n} downloaded, not displayed. New receipts are octet-stream again.']],
    },
    permanent: {
      file: 'src/main/mule/receipt-publish.xml',
      where: 'Anypoint Studio: the headers of the Put Blob request in receipt-publishFlow',
      lang: 'xml',
      before: `<http:request config-ref="Blob_API" method="PUT"
    path="#['/receipts/' ++ vars.orderId ++ '.pdf']">
  <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
  <http:body>#[payload]</http:body>
</http:request>`,
      options: [
        {
          label: 'Send x-ms-blob-content-type from the file extension, with an inline content disposition',
          ok: true,
          note: 'Put Blob stores the type in the x-ms-blob-content-type header as a property of the blob, and Azure returns it on every read. The lookup by extension keeps PDFs, PNGs and CSVs right, with octet-stream only for an unknown extension. x-ms-blob-content-disposition inline asks the browser to show the file.',
          after: `<set-variable variableName="contentType"
    value="#[{ pdf: 'application/pdf', png: 'image/png', csv: 'text/csv' }[vars.ext] default 'application/octet-stream']"/>
<http:request config-ref="Blob_API" method="PUT"
    path="#['/receipts/' ++ vars.orderId ++ '.' ++ vars.ext]">
  <http:headers>#[{
      'x-ms-blob-type': 'BlockBlob',
      'x-ms-blob-content-type': vars.contentType,
      'x-ms-blob-content-disposition': 'inline'
  }]</http:headers>
  <http:body>#[payload]</http:body>
</http:request>`,
        },
        {
          label: 'Add a Content-Type request header to the upload',
          ok: false,
          note: 'The Content-Type of a Put Blob request describes the body of the request. Azure does not copy it to the blob. The stored type comes from x-ms-blob-content-type, so the blob is still octet-stream.',
          after: `<http:request config-ref="Blob_API" method="PUT"
    path="#['/receipts/' ++ vars.orderId ++ '.pdf']">
  <http:headers>#[{
      'x-ms-blob-type': 'BlockBlob',
      'Content-Type': 'application/pdf'
  }]</http:headers>
  <http:body>#[payload]</http:body>
</http:request>`,
        },
        {
          label: 'Add rsct=application/pdf to the SAS link that the portal builds',
          ok: false,
          note: 'It overrides the type for links the portal signs. The blobs stay octet-stream, so the phone app, the partners and any direct link still get the wrong type, and every new consumer has to know the trick.',
          after: `<http:request config-ref="Blob_API" method="PUT"
    path="#['/receipts/' ++ vars.orderId ++ '.pdf']">
  <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
  <http:body>#[payload]</http:body>
</http:request>
<!-- the portal link now ends with &rsct=application/pdf in the SAS -->`,
        },
      ],
    },
    retest: [
      ['INFO', 'receipt-publishFlow: PUT /receipts/100301.pdf, x-ms-blob-content-type application/pdf, 201 Created'],
      ['INFO', 'receipt-publishFlow: PUT /receipts/logo_100301.png, x-ms-blob-content-type image/png, 201 Created'],
      ['INFO', 'Storage: receipts/100301.pdf served as application/pdf, inline, shown in the tab'],
    ],
    cause: 'Put Blob stores the content type from the x-ms-blob-content-type header. The flow sends only x-ms-blob-type, so Azure uses its default, application/octet-stream, and serves every receipt with it. A browser saves a file with that type in place of showing it.',
    runbook: {
      quick: 'Set the content type on the stored receipts with az storage blob update so the portal links open again.',
      permanent: 'Send x-ms-blob-content-type on every upload, taken from the file extension with a safe default, and x-ms-blob-content-disposition inline for files meant to be shown. Backfill the old blobs once.',
      where: ['src/main/mule/receipt-publish.xml: the headers of the Put Blob request and the contentType variable'],
      prevent: ['Add a check of the Content-Type of the stored blob to the test of every upload flow', 'Keep the extension to type lookup in one shared flow so every app sends the same types'],
    },
  },
]
