// Azure Blob Storage failures: Mule apps that read and write blobs with the Azure Storage connector, and with the HTTP
// Request connector where a flow needs a Blob REST call the operation hides (blocks, the listing marker). Most of them
// are about large files: a multi-GB blob read into memory, an in-memory stream buffer that is too small, one PUT of a
// 2 GB export, and a huge CSV loaded row by row. The others are a SAS token that expires and a listing that only
// returns its first page. The data shape is documented in systems/sftp.js.

export default [
  {
    id: 'blob-download-oom',
    second: {
      title: 'The pricing API answers 429 to the fast stream',
      symptom: 'The full file now streams, but about 9 minutes into the run the pricing API starts refusing pages. The run stops, and the next schedule starts again from row 1.',
      error: 'HTTP:TOO_MANY_REQUESTS: HTTP POST on resource /prices failed: too many requests (429)',
      log: [
        ['INFO', 'price-syncFlow: streaming, page {n} of 500 prices posted, 19 requests a second, heap 39%'],
        ['WARN', 'Pricing_API: 429 Too Many Requests, limit 10 requests a second per client, Retry-After: 30'],
        ['ERROR', 'price-syncFlow: HTTP:TOO_MANY_REQUESTS POST /prices, run stopped at page 9,400 of 56,000'],
      ],
      causes: [
        { label: 'The heap fills again because the lazy iterator keeps every page in memory.', ok: false },
        { label: 'The pricing API has a rate limit per client, and the streaming run now posts pages faster than it allows.', ok: true },
        { label: 'The Pricing_API connection pool is too small, so requests wait and time out.', ok: false },
        { label: 'The SAS token for the blob expired during the long run.', ok: false },
      ],
      fixWhere: 'src/main/mule/price-blob-sync.xml: the HTTP Request inside the foreach and the Pricing_API configuration',
      fix: [
        { label: 'Raise batchSize to 5000 and the heap to 3 GB', ok: false, note: 'The pricing API accepts at most 1,000 prices in one body, so pages of 5000 are refused with 413. The heap has nothing to do with a rate limit.', log: [['ERROR', 'price-syncFlow: HTTP POST /prices 413 Payload Too Large, 5000 prices']] },
        { label: 'Restart the application each time it stops', ok: false, note: 'Every restart starts the file again from row 1 and hits the same limit after 9 minutes. The file never finishes.', log: [['INFO', 'Application restarted'], ['ERROR', 'price-syncFlow: HTTP:TOO_MANY_REQUESTS POST /prices, run stopped at page 9,300']] },
        { label: 'Wrap the post in Until Successful with 3 retries and a 1 second pause', ok: false, note: 'Retry-After says 30 seconds. Three tries in 3 seconds all get 429 again, and the run stops anyway while the extra calls keep the client over its limit.', log: [['WARN', 'price-syncFlow: retry 3 of 3 got 429, giving up']] },
        { label: 'Pace the For Each to 8 requests a second and, on a 429, wait the Retry-After seconds before the same page is sent again', ok: true, note: 'Staying under 10 requests a second keeps the client inside the limit, and a short wait on a 429 absorbs a burst without losing the page. The run takes about 2 hours, but it finishes.' },
      ],
      deployed: [['INFO', 'price-syncFlow: pacing 8 requests a second, 429 answers wait Retry-After']],
      lesson: 'The streaming fix made the flow fast enough to meet the limit of the API behind it. After any change that speeds a flow up, check the rate limits of every system it calls.',
    },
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
      { title: 'The transform in price-blob-sync.xml', text: '%dw 2.0\noutput application/java\n---\npayload map { sku: $.sku, price: $.price as Number, currency: $.currency }' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The app that loads price files into the pricing API keeps crashing.',
        why: 'Today the file is 3 GB. Normally it is 15 MB. The app tries to hold the whole file in memory, and it does not fit.',
        goal: 'Stream the file in place of loading it whole.',
      },
      terms: [
        ['Heap', 'The memory the app can use. Here it is 1.5 GB.'],
        ['OutOfMemoryError', 'The app asked for more memory than it has, so it stopped.'],
        ['Streaming', 'Reading a file piece by piece instead of all at once.'],
        ['Deferred', 'A DataWeave setting: the rows are made when the next step asks for them, not all up front.'],
        ['Worker restart', 'The platform starts the app again after a crash. It then picks the same file again.'],
      ],
      // Open the places an engineer would look. Each one costs a little time of the night.
      tools: [
        { id: 'store', title: 'Storage browser: the price-files container', relevant: true, text: 'prices_full_20261102.csv   3.1 GB   Block blob   23:41\nprices_delta_20261101.csv  14.8 MB  Block blob   23:38 (day before)', says: 'The file is 200 times larger than a normal one. The size is what changed.' },
        { id: 'memory', title: 'Runtime Manager: memory of the worker', relevant: true, text: 'Worker size 1 vCore, heap 1.5 GB\nHeap used before each crash: 99%\nRestarts in the last 30 minutes: 5', says: 'The memory fills up completely before every crash. This is a memory problem, not a network problem.' },
        { id: 'xml', title: 'The flow file price-blob-sync.xml', relevant: true, text: 'azure-storage:download-blob  outputMimeType="application/csv"\nee:transform                 output application/java\nforeach                      batchSize="500"', says: 'Nothing here asks for streaming. The file is read whole and the transform builds every row as an object before For Each starts.' },
        { id: 'api', title: 'Pricing API dashboard', relevant: false, text: 'Requests per second: 0 (since 23:41)\nErrors: 0\nAverage response time: 120 ms', says: 'The pricing API is healthy and gets no requests at all. The app crashes before it sends anything.' },
        { id: 'sas', title: 'Blob access: the SAS token', relevant: false, text: 'Token valid until 2027-01-15\nPermissions: read, list', says: 'The token is valid, and the app can read the file. This is not an access problem.' },
        { id: 'net', title: 'Network and DNS of the worker', relevant: false, text: 'Download speed: 82 MB/s\nDNS lookups: ok\nTimeouts: 0', says: 'The network is fine. The download itself is fast.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/price-blob-sync.xml in Anypoint Studio, Configuration XML tab.',
          'On azure-storage:download-blob set outputMimeType="application/csv; streaming=true".',
          'In the Transform Message change the output line to: output application/java deferred=true',
        ],
        // [[id|start value]] is a field you can type in
        template: `<azure-storage:download-blob config-ref="Blob_Storage"
    outputMimeType="[[mime|application/csv]]">
  <azure-storage:blob container="price-files" fileName="#[vars.blobName]"/>
</azure-storage:download-blob>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/java [[defer|]]
---
payload map { sku: $.sku, price: $.price as Number, currency: $.currency }]]></ee:set-payload>
  </ee:message>
</ee:transform>
<foreach batchSize="[[batch|500]]">
  <http:request config-ref="Pricing_API" method="POST" path="/prices">
    <http:body>#[output application/json --- payload]</http:body>
  </http:request>
</foreach>`,
        // the values that fix it, for the check script
        pass: { mime: 'application/csv; streaming=true', defer: 'deferred=true' },
        fields: {
          mime: { accept: (v) => /^application\/csv\s*;\s*streaming\s*=\s*true$/i.test(v), note: 'On azure-storage:download-blob set the mime type to application/csv; streaming=true.' },
          defer: { accept: (v) => /^deferred\s*=\s*true$/i.test(v), note: 'In the transform add deferred=true to the output line.' },
          batch: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 1000, note: 'The pricing API takes at most 1,000 prices in one request. Keep the page size in that range.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'price-syncFlow: new blob price-files/new/prices_full_20261102.csv, 3.1 GB'],
          ['ERROR', 'java.lang.OutOfMemoryError: Java heap space at the transform, the change did not stop the full load'],
        ],
      },
    },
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
      file: 'src/main/mule/price-blob-sync.xml',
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
      where: ['src/main/mule/price-blob-sync.xml: outputMimeType of azure-storage:download-blob, the transform header, the foreach'],
      prevent: ['Test every file flow with a file 50 times the normal size before go-live', 'Alert on heap above 85% and on two restarts within 10 minutes in Anypoint Monitoring'],
    },
  },

  {
    id: 'blob-stream-buffer',
    second: {
      title: 'The finance import reads half written archives',
      symptom: 'Large archives now reach the finance share, but the finance import at the top of the hour sometimes reads a file that is still growing and rejects it as a corrupt zip.',
      error: 'No error in the flow. The finance import fails: End of central directory record not found, inv_archive_1103_02.zip',
      log: [
        ['INFO', 'invoice-intakeFlow: inv_archive_1103_02.zip, 648 MB, checksum ok, File Write started 02:58:40'],
        ['WARN', 'Finance import: inv_archive_1103_02.zip is 211 MB and its size is changing, read at 03:00:00'],
        ['ERROR', 'Finance import: inv_archive_1103_02.zip, zip end of central directory not found'],
        ['INFO', 'invoice-intakeFlow: File Write done 03:02:15, 648 MB'],
      ],
      causes: [
        { label: 'The checksum failed, so the archive was damaged on its way from Azure.', ok: false },
        { label: 'The repeatable file store loses its temp file when the heap is under pressure.', ok: false },
        { label: 'The File Write puts the archive under its final name from the first byte, so a reader on the share sees a partial file.', ok: true },
        { label: 'The finance share ran out of space, so the file stops at 211 MB.', ok: false },
      ],
      fixWhere: 'src/main/mule/invoice-blob-intake.xml: the File Write and the step after it',
      fix: [
        { label: 'Write to a name ending in .part, then use File Rename to give the final name when the write is done', ok: true, note: 'A rename on the same share is one step, so the finance import sees either nothing or a whole archive. It skips *.part files by its pattern.' },
        { label: 'Move the finance import from 03:00 to 03:30', ok: false, note: 'Archives keep growing and arrive at any time. A 1 GB archive written at 03:25 is half written at 03:30 as well.' },
        { label: 'Set the File Write mode to APPEND', ok: false, note: 'APPEND adds to an existing file. A rerun then glues a second copy to the end of the first and the zip is damaged for good.' },
        { label: 'Lower the schedule to every 30 seconds', ok: false, note: 'It starts more reads of the same blob and does nothing about the time the write takes. The share still shows a partial file during the write.' },
      ],
      lesson: 'Before, big archives failed early, so nobody saw how long a big write takes. A reader can look at a file while it is still being written, so write under a temporary name and rename it at the end.',
    },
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
      { title: 'The download in invoice-blob-intake.xml', text: '<azure-storage:download-blob config-ref="Blob_Storage">\n  <azure-storage:blob container="invoice-drop" fileName="#[vars.blobName]"/>\n  <repeatable-in-memory-stream initialBufferSize="1"\n      bufferSizeIncrement="8" maxBufferSize="64" bufferUnit="MB"/>\n</azure-storage:download-blob>' },
      { title: 'git log --oneline src/main/mule/invoice-blob-intake.xml', text: 'a41c9e2 Faster download: buffer the archive in memory\n7be0213 Check the SHA-256 from the blob metadata' },
    ],
    guide: {
      plain: {
        happened: 'Every invoice archive above 64 MB fails to download, and the archives pile up in the container.',
        why: 'A change last sprint told the app to keep the whole archive in memory, and that buffer stops at 64 MB. Month end archives are 300 to 650 MB.',
        goal: 'Keep the archive on disk while it is downloaded.',
      },
      terms: [
        ['Stream', 'A file that is read piece by piece while it arrives, not loaded whole.'],
        ['Repeatable stream', 'A stream that can be read twice. Here the checksum reads it first and File Write reads it again.'],
        ['Buffer', 'A place where the pieces of the stream are kept so they can be read again.'],
        ['Checksum', 'A short code worked out from the file. If the code matches, the file was not damaged.'],
      ],
      tools: [
        { id: 'store', title: 'Storage browser: the invoice-drop container', relevant: true, text: 'inv_archive_1102_01.zip   312 MB   x-ms-meta-sha256: 9f1c...\ninv_archive_1102_02.zip   648 MB   x-ms-meta-sha256: 41aa...\ninv_archive_1102_03.zip   412 MB   x-ms-meta-sha256: c07e...', says: 'Every archive waiting here is far above 64 MB. Month end made the files big.' },
        { id: 'xml', title: 'The flow file invoice-blob-intake.xml', relevant: true, text: 'azure-storage:download-blob\n  repeatable-in-memory-stream\n    initialBufferSize="1" bufferSizeIncrement="8"\n    maxBufferSize="64" bufferUnit="MB"', says: 'The download keeps the stream in memory and refuses to grow past 64 MB. This is the limit in the error.' },
        { id: 'git', title: 'The change history of the flow file', relevant: true, text: 'a41c9e2 Faster download: buffer the archive in memory\n7be0213 Check the SHA-256 from the blob metadata', says: 'The in-memory buffer was added by a recent change. Before it, the archives went through.' },
        { id: 'share', title: 'The finance file share', relevant: false, text: 'Free space: 410 GB\nArchives from earlier runs: 41\nLast write error: none', says: 'The share has plenty of room and takes writes. The archives never get as far as the share.' },
        { id: 'sas', title: 'Blob access: the SAS token', relevant: false, text: 'Token valid until 2027-02-01\nPermissions: read, list, delete', says: 'The token is valid and the app can read the archives. This is not an access problem.' },
        { id: 'net', title: 'Network of the worker', relevant: false, text: 'Download speed: 70 MB/s\nDNS lookups: ok\nTimeouts: 0', says: 'The network is fine. The error comes from the app itself, not from the connection.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/invoice-blob-intake.xml in Anypoint Studio, Configuration XML tab.',
          'Change repeatable-in-memory-stream to repeatable-file-store-stream. Replace repeatable-in-memory-stream with repeatable-file-store-stream',
          'Replace its buffer attributes with inMemorySize="1". Replace initialBufferSize="1" bufferSizeIncrement="8" maxBufferSize="64" with inMemorySize="1"',
        ],
        template: `<azure-storage:download-blob config-ref="Blob_Storage">
  <azure-storage:blob container="invoice-drop" fileName="#[vars.blobName]"/>
  <[[tag|repeatable-in-memory-stream]] [[attrs|initialBufferSize="1" bufferSizeIncrement="8" maxBufferSize="64"]] bufferUnit="MB"/>
</azure-storage:download-blob>
<crypto:calculate-checksum algorithm="[[alg|SHA_256]]" target="sha256"/>
<file:write config-ref="Finance_Share"
    path="#['invoices/' ++ vars.blobName]"/>`,
        pass: { tag: 'repeatable-file-store-stream', attrs: 'inMemorySize="1"' },
        fields: {
          tag: { accept: (v) => /^repeatable-file-store-stream$/i.test(v), note: 'Change repeatable-in-memory-stream to repeatable-file-store-stream.' },
          attrs: { accept: (v) => /^inMemorySize\s*=\s*["']\s*([1-9]|[12]\d|3[0-2])\s*["']$/i.test(v), note: 'Replace its buffer attributes with inMemorySize="1".' },
          alg: { accept: (v) => /^SHA_256$/i.test(v), note: 'Leave the checksum algorithm alone. Bayline sends SHA-256 values to compare with.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'invoice-intakeFlow: downloading invoice-drop/inv_archive_1102_03.zip, 412 MB'],
          ['ERROR', 'invoice-intakeFlow: the stream strategy still cannot hold the archive, the download fails again'],
        ],
      },
    },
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
      file: 'src/main/mule/invoice-blob-intake.xml',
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
      where: ['src/main/mule/invoice-blob-intake.xml: the streaming strategy of azure-storage:download-blob'],
      prevent: ['Review any change to a streaming strategy with the largest file the partner can send', 'Alert when a blob stays in the drop container longer than three schedule cycles'],
    },
  },

  {
    id: 'blob-single-put',
    second: {
      title: 'The export holds some orders twice and misses others',
      symptom: 'The block upload commits, but the analytics team counts more rows in the file than in ORDER_HISTORY. Some order ids are there twice and some are not there at all.',
      error: 'No error: Put Block List returned 201, but the file does not match the table',
      log: [
        ['INFO', 'history-exportFlow: Put Block List, 105 blocks committed, no block retried, 10,412,880 rows written'],
        ['WARN', 'history-exportFlow: ORDER_HISTORY has 10,412,611 rows at 01:09, 269 fewer than written'],
        ['WARN', 'history-exportFlow: 357 order ids written twice, 88 not written, the scan ran 8 min 40 s while STATUS updates ran'],
      ],
      causes: [
        { label: 'The select reads 10 million rows with no ORDER BY and no upper limit for 9 minutes while orders are updated, so rows move under the scan and some are read twice or missed.', ok: true },
        { label: 'A block was retried and its rows were added a second time.', ok: false },
        { label: 'The block ids are not the same length, so Put Block List drops some blocks.', ok: false },
        { label: 'The CSV header is written in every block, so header lines count as rows.', ok: false },
      ],
      fixWhere: 'src/main/mule/history-blob-export.xml: the db:select at the start of history-exportFlow',
      fix: [
        { label: 'Add WITH (NOLOCK) to the SELECT', ok: false, note: 'NOLOCK allows dirty reads and does not stop rows moving under the scan. It makes the duplicates and gaps worse, not better.' },
        { label: 'Remove the duplicates in the analytics job with DISTINCT', ok: false, note: 'The 88 missing orders are still missing, and the export keeps hiding a wrong copy of the table behind a clean looking count.' },
        { label: 'Read MAX(ORDER_ID) first, then select WHERE ORDER_ID <= that value ORDER BY ORDER_ID', ok: true, note: 'The scan walks a fixed range in key order, so rows added during the run are outside it and an updated row does not change its place. Each night exports a clear cut.' },
        { label: 'Raise fetchSize to 50000 so the scan finishes sooner', ok: false, note: 'The scan still takes minutes and still has no fixed range. A bigger fetch only moves memory use up.' },
      ],
      lesson: 'The single PUT failed before it ever finished, so nobody compared the file with the table. A multi-minute scan of a live table needs a fixed range, so reconcile the row count after each export.',
    },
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
      { title: 'The upload in history-blob-export.xml', text: '<until-successful maxRetries="3" millisBetweenRetries="4000">\n  <http:request config-ref="Blob_API" method="PUT"\n      path="/lake/orders/order_history.csv" responseTimeout="300000">\n    <http:headers>#[{ \'x-ms-blob-type\': \'BlockBlob\' }]</http:headers>\n  </http:request>\n</until-successful>' },
    ],
    guide: {
      plain: {
        happened: 'The nightly export to the data lake fails after 5 minutes. Each retry starts again and fails the same way.',
        why: 'The whole 2.1 GB file goes up in one request, and that needs about 8 minutes. The request is cut at 5 minutes, so it can never finish.',
        goal: 'Upload the export in blocks and commit the block list at the end.',
      },
      terms: [
        ['Timeout', 'The time a request may take. When it runs out, the request is cancelled.'],
        ['Block', 'A small part of a blob, about 20 MB here. Each block is uploaded as its own request.'],
        ['Block id', 'A short name for one block. It must be base64 text, and all ids must have the same length.'],
        ['Put Block List', 'The last call. It tells Azure the order of the blocks and turns them into one blob.'],
        ['Retry', 'Sending the same request again after it failed.'],
      ],
      tools: [
        { id: 'log', title: 'Runtime Manager: the log of history-export', relevant: true, text: '01:11:11 ERROR HTTP:TIMEOUT PUT order_history.csv, 1.42 GB sent\n01:16:15 ERROR HTTP:TIMEOUT PUT order_history.csv, 1.39 GB sent\n01:21:19 ERROR HTTP:TIMEOUT PUT order_history.csv, 1.44 GB sent\n01:26:23 ERROR MULE:RETRY_EXHAUSTED, export not uploaded', says: 'Every try stops at about 5 minutes with around 1.4 GB sent. Each retry starts from byte zero.' },
        { id: 'growth', title: 'Storage browser: the size of the export over the months', relevant: true, text: 'order_history.csv, last night of the month\nNov 2025   0.31 GB\nMay 2026   1.02 GB\nNov 2026   2.10 GB', says: 'The file grew about seven times in a year. The design only worked while it was small.' },
        { id: 'xml', title: 'The flow file history-blob-export.xml', relevant: true, text: 'until-successful maxRetries="3"\nhttp:request method="PUT"\n  path="/lake/orders/order_history.csv"\n  responseTimeout="300000"', says: 'The file goes up as one PUT with a 5 minute limit, and the retry wraps the whole upload.' },
        { id: 'net', title: 'The network team link report', relevant: false, text: 'Link to Azure: about 4.7 MB/s, all night\nPacket loss: 0%\nChanges this month: none', says: 'The link is as fast as it always was. The file got bigger, the link did not get slower.' },
        { id: 'account', title: 'Azure Portal: the storage account metrics', relevant: false, text: 'Server errors: 0\nThrottled requests: 0\nAuthentication errors, last 24 hours: 0', says: 'Azure shows no errors on its side. The requests are cut by the app, not refused.' },
        { id: 'sql', title: 'SQL Server: the export query', relevant: false, text: 'Blocked sessions: 0\nLogin failures: 0\nOrder history read: rows flow steadily', says: 'The database gives its rows without trouble. The problem starts at the upload.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/history-blob-export.xml in Anypoint Studio, Configuration XML tab.',
          'Add a blockIds list, a foreach with batchSize="100000" and a block id for each part. Add: <set-variable variableName="blockIds" value="#[[]]"/> <foreach batchSize="100000"> <set-variable variableName="blockId" value="#[import toBase64 from dw::core::Binaries --- toBase64((\'blk-\' ++ (vars.counter as String {format: \'000000\'})) as Binary)]"/>',
          'Write each part as CSV text. Replace application/csv --- payload with text/plain --- write(payload, \'application/csv\', { header: vars.counter == 1 })',
          'Set responseTimeout="60000" on the http:request. Replace 300000 with 60000',
          'Send each part with query comp=block and its blockid. Replace http:headers>#[{ \'x-ms-blob-type\': \'BlockBlob\' } with http:query-params>#[{ comp: \'block\', blockid: vars.blockId }',
          'Change the closing tag to http:query-params. Replace http:headers with http:query-params',
          'Add the block id to blockIds and close the foreach. Add: <set-variable variableName="blockIds" value="#[vars.blockIds + vars.blockId]"/> </foreach>',
          'Add a transform that builds the BlockList XML. Add: <ee:transform> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/xml --- { BlockList: { (vars.blockIds map { Latest: $ }) } }]]></ee:set-payload> </ee:message> </ee:transform>',
          'Add a last PUT with comp=blocklist. Add: <http:request config-ref="Blob_API" method="PUT" path="/lake/orders/order_history.csv"> <http:query-params>#[{ comp: \'blocklist\' }]</http:query-params> </http:request>',
        ],
        template: `<db:select config-ref="Sales_DB" fetchSize="5000">
  <db:sql>SELECT * FROM ORDER_HISTORY</db:sql>
</db:select>
[[init|]]
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output [[xform|application/csv --- payload]]]]></ee:set-payload>
  </ee:message>
</ee:transform>
<until-successful maxRetries="3" millisBetweenRetries="4000">
  <http:request config-ref="Blob_API" method="PUT"
      path="/lake/orders/order_history.csv" responseTimeout="[[to|300000]]">
    <[[q|http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]]]</[[qc|http:headers]]>
  </http:request>
</until-successful>
[[endloop|]]
[[blocklist|]]
[[commit|]]`,
        pass: {
          init: `<set-variable variableName="blockIds" value="#[[]]"/> <foreach batchSize="100000"> <set-variable variableName="blockId" value="#[import toBase64 from dw::core::Binaries --- toBase64(('blk-' ++ (vars.counter as String {format: '000000'})) as Binary)]"/>`,
          xform: `text/plain --- write(payload, 'application/csv', { header: vars.counter == 1 })`,
          to: '60000',
          q: `http:query-params>#[{ comp: 'block', blockid: vars.blockId }`,
          qc: 'http:query-params',
          endloop: `<set-variable variableName="blockIds" value="#[vars.blockIds + vars.blockId]"/> </foreach>`,
          blocklist: `<ee:transform> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/xml --- { BlockList: { (vars.blockIds map { Latest: $ }) } }]]></ee:set-payload> </ee:message> </ee:transform>`,
          commit: `<http:request config-ref="Blob_API" method="PUT" path="/lake/orders/order_history.csv"> <http:query-params>#[{ comp: 'blocklist' }]</http:query-params> </http:request>`,
        },
        fields: {
          init: { accept: (v) => /foreach/i.test(v) && /batchSize\s*=\s*["']\s*(\d{4,6})\s*["']/i.test(v) && Number(v.match(/batchSize\s*=\s*["']\s*(\d+)/i)[1]) >= 1000 && Number(v.match(/batchSize\s*=\s*["']\s*(\d+)/i)[1]) <= 400000 && /blockIds/.test(v) && /blockId/.test(v) && /toBase64/.test(v), note: 'Add a blockIds list, a foreach with batchSize="100000" and a block id for each part.' },
          xform: { accept: (v) => /^text\/plain\s*---\s*write\s*\(\s*payload\s*,\s*['"]application\/csv['"]/i.test(v), note: 'Write each part as CSV text.' },
          to: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 5000 && Number(v) <= 120000, note: 'Set responseTimeout="60000" on the http:request.' },
          q: { accept: (v) => /^http:query-params>\s*#\[\{\s*comp\s*:\s*['"]block['"]\s*,\s*blockid\s*:\s*vars\.blockId\s*\}$/i.test(v), note: 'Send each part with query comp=block and its blockid.' },
          qc: { accept: (v) => /^http:query-params$/i.test(v), note: 'Change the closing tag to http:query-params.' },
          endloop: { accept: (v) => /vars\.blockIds\s*\+\s*vars\.blockId/.test(v) && /<\/foreach>/i.test(v), note: 'Add the block id to blockIds and close the foreach.' },
          blocklist: { accept: (v) => /BlockList/.test(v) && /vars\.blockIds/.test(v) && /Latest/.test(v) && /application\/xml/i.test(v), note: 'Add a transform that builds the BlockList XML.' },
          commit: { accept: (v) => /comp\s*:\s*['"]blocklist['"]/i.test(v) && /method\s*=\s*["']PUT["']/i.test(v) && /order_history\.csv/.test(v), note: 'Add a last PUT with comp=blocklist.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'history-exportFlow: export started, 2.1 GB'],
          ['ERROR', 'history-exportFlow: the upload is still not in committed blocks, HTTP:TIMEOUT or no blob at 05:00'],
        ],
      },
    },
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
      file: 'src/main/mule/history-blob-export.xml',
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
      where: ['src/main/mule/history-blob-export.xml: the transform and the http:request of history-exportFlow', 'config-prod.yaml: a property for the rows per block, so it can be tuned per environment'],
      prevent: ['Track the export size each night and alert when it grows past half of what one request can carry', 'Never wrap a multi-GB upload in a retry that starts from the beginning'],
    },
  },

  {
    id: 'blob-row-by-row-load',
    second: {
      title: 'One bad row stops a whole batch of 5,000',
      symptom: 'The load is fast now, but at 02:10 it stops at 4.2 million rows and stays stopped. The reports need all 9 million rows.',
      error: 'DB:QUERY_EXECUTION: Conversion failed when converting date and time from character string',
      log: [
        ['INFO', 'shipment-loadFlow: bulk insert batch 843, 5000 rows, 138 ms'],
        ['ERROR', 'shipment-loadFlow: DB:QUERY_EXECUTION Conversion failed, batch 844, row 4,219,873, eventTime "2026-11-31T24:10:00"'],
        ['ERROR', 'shipment-loadFlow: batch 844 rolled back, 5000 rows not loaded, run stopped'],
      ],
      causes: [
        { label: 'The SQL Server log is full, so the bulk insert is refused.', ok: false },
        { label: 'The connection pool dropped the connection during a long batch.', ok: false },
        { label: 'The pool is too small for the batch size.', ok: false },
        { label: 'One row has an impossible eventTime, and a bulk insert fails the whole batch of 5,000 and stops the flow, where before only that one row failed.', ok: true },
      ],
      fixWhere: 'src/main/mule/shipment-blob-load.xml: the db:bulk-insert inside the foreach',
      fix: [
        { label: 'Set batchSize back to 1', ok: false, note: 'It isolates the bad row, and brings back the 2,800 rows a second. The load ends after 06:00 again.' },
        { label: 'Wrap the bulk insert in a Try scope, and on error insert that batch row by row, send the rows that still fail to a rejects blob and go on', ok: true, note: 'Good batches stay fast. Only the failing batch pays the row by row price, the bad row is kept for the data owner, and the other 8,999,999 rows load.' },
        { label: 'Use On Error Continue for the whole flow so the run always ends OK', ok: false, note: 'Batch 844 is skipped with its 4,999 good rows, and nobody sees it. The reports are wrong with no error.' },
        { label: 'Raise the db queryTimeout to 600 seconds', ok: false, note: 'The batch fails in 138 ms on a data error, not on time. A longer timeout changes nothing.' },
      ],
      lesson: 'Row by row, a bad row cost one row. In a batch it costs the whole batch, so the speed fix changed the failure unit. Plan what happens to the bad row before you batch.',
    },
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
      { title: 'The loop in shipment-blob-load.xml', text: '<foreach>\n  <db:insert config-ref="Ops_DB">\n    <db:sql>INSERT INTO SHIPMENT_STG\n      VALUES (:shipmentId, :eventCode, :eventTime, :depot)</db:sql>\n  </db:insert>\n</foreach>' },
    ],
    guide: {
      plain: {
        happened: 'The nightly shipment load runs without errors, but it is far too slow. The morning reports find an empty table.',
        why: 'The app sends one INSERT to SQL Server for each row, and there are 9 million rows. Each INSERT is a full trip to the database, so the trips add up to hours.',
        goal: 'Insert 5,000 rows in each database call.',
      },
      terms: [
        ['INSERT', 'A database command that adds a row to a table.'],
        ['Round trip', 'One message to the database and its answer. Each round trip has a fixed cost, however small the row.'],
        ['Batch', 'A group of rows sent together in one round trip.'],
        ['Bulk insert', 'A Mule operation that sends a whole batch of rows to the database in one call.'],
        ['Stream', 'A file that is read piece by piece, so it never has to fit in memory.'],
      ],
      tools: [
        { id: 'sql', title: 'SQL Server: what the Mule login is running', relevant: true, text: 'command: INSERT\nexecutions in the last minute: 168,214\nrows per execution: 1\nwait type: ASYNC_NETWORK_IO', says: 'The database receives about 168,000 single row INSERTs a minute. Each one carries one row.' },
        { id: 'xml', title: 'The flow file shipment-blob-load.xml', relevant: true, text: 'foreach                (no batchSize)\n  db:insert config-ref="Ops_DB"\n    INSERT INTO SHIPMENT_STG VALUES (...)', says: 'For Each takes one row at a time and calls a plain insert for each. Nothing groups the rows.' },
        { id: 'progress', title: 'Runtime Manager: the log of shipment-blob-load', relevant: true, text: '23:00 INFO load started, shipments_20261102.csv\n02:00 INFO 41% loaded, 2,800 rows a second\n02:00 INFO estimated end 08:40', says: 'At this speed the load ends at 08:40, long after the reports at 06:00. The pace is the problem, not an error.' },
        { id: 'mem', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used 29%, flat\nCPU 12%\nRunning since 23:00', says: 'Memory and CPU are calm. The app is not short of resources, it is waiting for the database.' },
        { id: 'store', title: 'Azure Portal: the events container', relevant: false, text: 'shipments_20261102.csv   3.4 GB\nDownload errors: 0\nThrottled requests: 0', says: 'The blob is read without trouble. The download is not what slows the load.' },
        { id: 'disk', title: 'SQL Server: disk and transaction log', relevant: false, text: 'Transaction log used: 8%\nFree disk: 1.2 TB\nBlocked sessions: 0', says: 'The database has room and nothing blocks it. It is only busy answering millions of tiny requests.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/shipment-blob-load.xml in Anypoint Studio, Configuration XML tab.',
          'Give the foreach batchSize="5000". Replace <foreach> with <foreach batchSize="5000">',
          'Change the operation to db:bulk-insert. Replace insert with bulk-insert',
          'Change the parameters tag to db:bulk-input-parameters. Replace input-parameters with bulk-input-parameters',
          'Change the parameters closing tag to match. Replace input-parameters with bulk-input-parameters',
          'Change the operation closing tag to </db:bulk-insert>. Replace insert with bulk-insert',
        ],
        template: `[[loop|<foreach>]]
  <db:[[op|insert]] config-ref="Ops_DB">
    <db:sql>INSERT INTO SHIPMENT_STG
      VALUES (:shipmentId, :eventCode, :eventTime, :depot)</db:sql>
    <db:[[par|input-parameters]]>#[payload]</db:[[parc|input-parameters]]>
  </db:[[opc|insert]]>
</foreach>`,
        pass: { loop: '<foreach batchSize="5000">', op: 'bulk-insert', par: 'bulk-input-parameters', parc: 'bulk-input-parameters', opc: 'bulk-insert' },
        fields: {
          loop: { accept: (v) => /^<foreach\s+batchSize\s*=\s*["']\s*(\d+)\s*["']\s*>$/i.test(v) && Number(v.match(/(\d+)/)[1]) >= 500 && Number(v.match(/(\d+)/)[1]) <= 10000, note: 'Give the foreach batchSize="5000".' },
          op: { accept: (v) => /^bulk-insert$/i.test(v), note: 'Change the operation to db:bulk-insert.' },
          par: { accept: (v) => /^bulk-input-parameters$/i.test(v), note: 'Change the parameters tag to db:bulk-input-parameters.' },
          parc: { accept: (v) => /^bulk-input-parameters$/i.test(v), note: 'Change the parameters closing tag to match.' },
          opc: { accept: (v) => /^bulk-insert$/i.test(v), note: 'Change the operation closing tag to </db:bulk-insert>.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'shipment-loadFlow: nightly run, one INSERT for each row, 2,800 rows a second'],
          ['WARN', 'shipment-loadFlow: at this pace the load still ends after 06:00'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Stop the flow and have the DBA load tonight\'s blob with BULK INSERT from an external data source', ok: true, note: 'SQL Server reads the blob itself in batches of 100,000 rows and the table is full in about 30 minutes. Tomorrow at 23:00 the Mule flow runs again row by row.', log: [['INFO', 'shipment-loadFlow stopped in Runtime Manager'], ['INFO', 'SQL Server: TRUNCATE SHIPMENT_STG, BULK INSERT from events/shipments_20261102.csv started']] },
        { label: 'Raise the database pool to 20 connections', ok: false, note: 'The For Each runs one row after the other on one connection. The extra 19 connections sit idle.', log: [['INFO', 'Ops_DB: maxPoolSize 20'], ['INFO', 'shipment-loadFlow: rate 2,800 rows a second, 1 connection in use']] },
        { label: 'Restart the application to start the load over', ok: false, note: 'It starts again from row 1 at the same pace and ends even later, with 3.7 million rows to clean first.' },
      ],
      relapse: 10,
      back: [['INFO', 'shipment-loadFlow: nightly run 23:00, shipments_20261102.csv, 9.3 million rows'], ['WARN', 'shipment-loadFlow: rate 2,800 rows a second, the load will end after 06:00 again']],
    },
    permanent: {
      file: 'src/main/mule/shipment-blob-load.xml',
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
      ['INFO', 'shipment-loadFlow: nightly run 23:00, shipments_20261102.csv, 9.3 million rows'],
      ['INFO', 'shipment-loadFlow: 1,860 bulk batches of 5000, about 140 ms each'],
      ['INFO', 'shipment-loadFlow: done at 23:41, heap never above 33%, reports ready long before 06:00'],
    ],
    cause: 'The flow streams the blob correctly, so memory is fine, but it sends one INSERT per row. Each row is a round trip to SQL Server, so the load time grows with the row count. At 9 million rows the round trips alone take more than 9 hours.',
    runbook: {
      quick: 'Stop the slow run and let the DBA load tonight\'s blob with BULK INSERT, or hold the reports until the load ends.',
      permanent: 'Keep the stream and the deferred transform, set batchSize on the For Each and use Database Bulk insert. For a load that needs a retry per record and a report of failed rows, use a Batch Job with a batch aggregator of the same size.',
      where: ['src/main/mule/shipment-blob-load.xml: the foreach and the insert of shipment-loadFlow', 'config-prod.yaml: shipment.batchSize, so the batch size can be tuned without a code change'],
      prevent: ['Load test with twice the busiest day before a new customer goes live', 'Alert when the load is not done by 04:00'],
    },
  },

  {
    id: 'blob-sas-expired',
    second: {
      title: 'The access token is not renewed after the first 60 minutes',
      symptom: 'The OAuth change worked on the first night. On the second night the export fails with 403 again, and a restart of the app makes it work for one more night.',
      error: 'HTTP:FORBIDDEN: 403 AuthenticationFailed, Lifetime validation of the token failed',
      log: [
        ['INFO', 'sales-exportFlow: PUT /exports/sales_20261103.csv, 201 Created (token fetched 00:30:01)'],
        ['ERROR', 'sales-exportFlow: HTTP:FORBIDDEN 403 AuthenticationFailed, Lifetime validation of the token failed, token expired 01:30:01 the day before'],
        ['DEBUG', 'Blob_API: no refresh, the status was 403 and the refresh rule waits for 401'],
      ],
      causes: [
        { label: 'The client secret of the service principal has expired.', ok: false },
        { label: 'The connector keeps the cached access token and refreshes it only on a 401, but storage answers an expired token with 403.', ok: true },
        { label: 'The role assignment on the exports container was removed.', ok: false },
        { label: 'The clock of the worker is wrong, so a fresh token looks expired.', ok: false },
      ],
      fixWhere: 'src/main/mule/sales-blob-export.xml: the oauth client-credentials-grant-type of Blob_API',
      fix: [
        { label: 'Set refreshTokenWhen on the grant type so the token is renewed on a 401 or a 403', ok: true, note: 'The connector drops the cached token on a 403, fetches a new one with the same client credentials and sends the PUT again. No restart and no calendar entry needed.' },
        { label: 'Restart the application every night before the export', ok: false, note: 'It hides the fault with a scheduled restart. A run at any other hour after the token expires fails in the same way.' },
        { label: 'Ask Entra ID for a token that is valid for 24 hours', ok: false, note: 'It only moves the expiry. After 24 hours the cached token is dead and the connector still does not refresh it.' },
        { label: 'Retry the PUT with Until Successful, 3 tries', ok: false, note: 'Each try sends the same expired token from the cache, so all 3 get 403.' },
      ],
      lesson: 'The retest passed because the app had started a moment before with a new token. A token problem shows only after its lifetime, so test with the clock moved on or wait past the expiry.',
    },
    title: 'The SAS token in the properties expired',
    severity: 'P1',
    error: 'HTTP:FORBIDDEN: 403 AuthenticationFailed, Signature not valid in the specified time frame',
    symptom: 'Every upload to the exports container fails with 403 since midnight. Nothing changed in the app.',
    story:
      'sales-blob-export writes the daily sales extract of Brightmart to the exports container, where an analytics job picks it up at 03:00. Each request carries a SAS token kept in config-prod.yaml. Someone made the token in the portal a year ago, valid for one year. It expired at midnight, and the extract job at 03:00 will find nothing.',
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
      { title: 'config-prod.yaml', text: 'blob:\n  host: "brightmartfiles.blob.core.windows.net"\n  sas: "sv=2021-08-06&ss=b&srt=co&sp=rwc&se=2026-11-03T00:00:00Z&sig=REDACTED"' },
      { title: 'Storage account: activity', text: '00:30:04 PUT exports/sales_20261102.csv  403  AuthenticationFailed\n00:35:09 PUT exports/sales_20261102.csv  403  AuthenticationFailed' },
      { title: 'The request config in sales-blob-export.xml', text: '<http:request-config name="Blob_API">\n  <http:request-connection protocol="HTTPS" host="${blob.host}" port="443"/>\n</http:request-config>\n<!-- each request adds #[read(p(\'blob.sas\'), \'application/x-www-form-urlencoded\')] as query params -->' },
    ],
    guide: {
      plain: {
        happened: 'Every upload to the exports container fails with 403 since midnight. Nothing changed in the app. The extract of the night is missing, and the analytics job at 03:00 will find nothing.',
        why: 'The app signs each request with a SAS token kept as a fixed value in config-prod.yaml. The token has an expiry date inside it, and that date passed at midnight. Azure now refuses it.',
        goal: 'Sign in to storage with OAuth client credentials in place of the SAS.',
      },
      terms: [
        ['SAS token', 'A signed string that gives access to storage for a fixed time. It carries an expiry date (se) that cannot be extended.'],
        ['403', 'The answer of Azure when it knows who you are but does not allow the request. Here the signature is out of its time frame.'],
        ['Service principal', 'An identity in Microsoft Entra ID made for an app. It has a client id and a client secret, and it gets only the roles you give it.'],
        ['Client credentials grant', 'An OAuth way for an app to get a token with its own id and secret, with no person signing in.'],
        ['Scope', 'The name of the service the token is for. For storage it is https://storage.azure.com/.default.'],
      ],
      tools: [
        { id: 'props', title: 'config-prod.yaml: the blob properties', relevant: true, text: 'blob:\n  host: "brightmartfiles.blob.core.windows.net"\n  sas: "sv=2021-08-06&ss=b&srt=co&sp=rwc&se=2026-11-03T00:00:00Z&sig=REDACTED"', says: 'The token ends with se=2026-11-03T00:00:00Z. That is the expiry date, and it is the midnight when the uploads started to fail.' },
        { id: 'activity', title: 'Storage account: activity log', relevant: true, text: '00:30:04 PUT exports/sales_20261102.csv  403  AuthenticationFailed\n00:35:09 PUT exports/sales_20261102.csv  403  AuthenticationFailed', says: 'Storage received the request and refused it with AuthenticationFailed. The app reached Azure, so the network is fine. The signature is the problem.' },
        { id: 'cfg', title: 'sales-blob-export.xml: the Blob_API request config', relevant: true, text: '<http:request-config name="Blob_API">\n  <http:request-connection protocol="HTTPS" host="${blob.host}" port="443"/>\n</http:request-config>\n<!-- every request adds the SAS from config-prod.yaml -->', says: 'The connection has no authentication. The SAS is added by hand to each request, so nothing can renew it.' },
        { id: 'db', title: 'Database: the SALES_DAILY select', relevant: false, text: 'SELECT * FROM SALES_DAILY\n  WHERE sale_date = yesterday\n\n41,870 rows in 3.1 seconds', says: 'The extract is built correctly. The failure comes after it, at the upload.' },
        { id: 'net', title: 'Runtime Manager: network and DNS check', relevant: false, text: 'nslookup brightmartfiles.blob.core.windows.net: OK\nTLS handshake: OK\nPort 443: reachable', says: 'The worker reaches the storage account. This is not a network problem.' },
        { id: 'cron', title: 'Scheduler: the run time', relevant: false, text: 'Scheduler: every night at 00:30\nLast start: 00:30:01, on time', says: 'The flow starts on time. The schedule is not the cause.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/sales-blob-export.xml in Anypoint Studio, Configuration XML tab.',
          'End the http:request-connection start tag with >. Replace /> with >',
          'Add the OAuth client credentials authentication and close the connection. Add: <http:authentication> <oauth:client-credentials-grant-type clientId="${blob.clientId}" clientSecret="${secure::blob.clientSecret}" tokenUrl="${azure.tokenUrl}" scopes="https://storage.azure.com/.default"/> </http:authentication> </http:request-connection>',
          'Delete the query-params line that adds the SAS. Remove: <http:query-params>#[read(p(\'blob.sas\'),',
          'Delete the rest of that query-params line. Remove: \'application/x-www-form-urlencoded\')]</http:query-params>',
        ],
        template: `<http:request-config name="Blob_API">
  <http:request-connection protocol="HTTPS"
      host="\${blob.host}" port="443"[[open|/>]]
  [[auth|]]
  <http:default-headers>
    <http:default-header key="x-ms-version" value="2021-08-06"/>
  </http:default-headers>
</http:request-config>
[[c1|<!-- every request adds the SAS from config-prod.yaml -->]]
[[c2|<http:query-params>#[read(p('blob.sas'),]]
[[c3|'application/x-www-form-urlencoded')]</http:query-params>]]`,
        pass: {
          open: '>',
          auth: `<http:authentication> <oauth:client-credentials-grant-type clientId="\${blob.clientId}" clientSecret="\${secure::blob.clientSecret}" tokenUrl="\${azure.tokenUrl}" scopes="https://storage.azure.com/.default"/> </http:authentication> </http:request-connection>`,
          c1: ' ',
          c2: ' ',
          c3: ' ',
        },
        fields: {
          open: { accept: (v) => v === '>', note: 'End the http:request-connection start tag with >.' },
          auth: { accept: (v) => /<http:authentication>/i.test(v) && /<oauth:client-credentials-grant-type/i.test(v) && /clientId\s*=\s*["'][^"']+["']/i.test(v) && /clientSecret\s*=\s*["']\$\{secure::[^"']+["']/i.test(v) && /tokenUrl\s*=\s*["'][^"']+["']/i.test(v) && /scopes\s*=\s*["']https:\/\/storage\.azure\.com\/\.default["']/i.test(v) && /<\/http:authentication>/i.test(v) && /<\/http:request-connection>/i.test(v), note: 'Add the OAuth client credentials authentication and close the connection.' },
          c1: { accept: (v) => v === '', note: 'This comment says the SAS is added to every request. After the change it is wrong, so remove it.' },
          c2: { accept: (v) => v === '', note: 'Delete the query-params line that adds the SAS.' },
          c3: { accept: (v) => v === '', note: 'Delete the rest of that query-params line.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'sales-exportFlow: PUT /exports/sales_20261103.csv'],
          ['ERROR', 'sales-exportFlow: HTTP:FORBIDDEN 403 AuthenticationFailed, the request is still signed with the expired SAS'],
        ],
      },
    },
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
      file: 'src/main/mule/sales-blob-export.xml',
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
      where: ['src/main/mule/sales-blob-export.xml: http:authentication of Blob_API', 'Runtime Manager: secure properties blob.clientId and blob.clientSecret', 'The storage account: role assignment on the exports container'],
      prevent: ['Keep a register of every SAS and secret with its expiry date and alert 30 days before', 'Alert on the first 403 from storage, not only on a failed run'],
    },
  },

  {
    id: 'blob-list-first-page',
    second: {
      title: 'A rerun after a failed page stops on duplicate keys',
      symptom: 'The listing now reads every page. When a run fails on page 2 and is started again, it fails on the first scan and the index stays half loaded.',
      error: 'DB:QUERY_EXECUTION: ORA-00001: unique constraint (POD.POD_INDEX_PK) violated',
      log: [
        ['INFO', 'pod-indexFlow: page 1, 5000 scans indexed, NextMarker set'],
        ['ERROR', 'pod-indexFlow: page 2 failed at scan 5,812, DB:CONNECTIVITY Connection reset'],
        ['INFO', 'pod-indexFlow: rerun 01:20, page 1'],
        ['ERROR', 'pod-indexFlow: DB:QUERY_EXECUTION ORA-00001 unique constraint (POD.POD_INDEX_PK) violated, scan pod_20261105_000001.jpg'],
      ],
      causes: [
        { label: 'The NextMarker loop starts again from page 1 and indexes page 1 twice in the same run.', ok: false },
        { label: 'Oracle ran out of space for POD_INDEX.', ok: false },
        { label: 'The insert has no way to deal with a scan that is already indexed, so a rerun after a partial run hits the rows of the first try.', ok: true },
        { label: 'The primary key of POD_INDEX is wrong and rejects new scans.', ok: false },
      ],
      fixWhere: 'src/main/mule/pod-blob-index.xml: the db:insert for each scan',
      fix: [
        { label: 'Truncate POD_INDEX at the start of every run', ok: false, note: 'Customer service sees an empty index while the run builds it, and the scans of all earlier days are gone too.' },
        { label: 'Catch ORA-00001 with On Error Continue around the whole loop', ok: false, note: 'The first duplicate ends the loop and skips the rest of the page. It also hides every other unique violation, including real clashes.' },
        { label: 'Delete the rows of the day by hand before each rerun', ok: false, note: 'It needs a person at 01:20 every time, and a rerun that nobody cleans up fails again.' },
        { label: 'Use MERGE INTO POD_INDEX keyed on the blob name, so a scan that is already there is updated and not inserted again', ok: true, note: 'A rerun can start at any page and end with the same table. Each scan is in the index once, whatever the number of tries.' },
      ],
      lesson: 'Reading one page could not fail halfway. Several pages can, so the load must be safe to run again. Ask of any multi-step load: what if it stops in the middle and starts over?',
    },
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
    guide: {
      plain: {
        happened: 'The nightly flow indexes only 5,000 proof of delivery scans. On a busy day there are 7,300, so 2,300 are never indexed. The flow still reports success.',
        why: 'Azure returns at most 5,000 blobs in one answer. When there are more, it adds a bookmark called NextMarker, and the flow ignores it.',
        goal: 'Read every page of the blob list.',
      },
      terms: [
        ['Listing', 'A call that asks Azure for the names of the blobs in a folder.'],
        ['Page', 'One answer of the listing. Azure never gives more than 5,000 blobs in one page.'],
        ['NextMarker', 'A bookmark that Azure puts at the end of a page when more blobs are waiting. You send it back to get the next page.'],
        ['Prefix', 'The start of the blob name. Here it is the folder of the day, like 2026/11/02/.'],
        ['flow-ref', 'A Mule step that calls another flow. A flow can call itself to repeat.'],
      ],
      tools: [
        { id: 'resp', title: 'The raw answer of List Blobs, tested by hand', relevant: true, text: '<EnumerationResults ContainerName="pod-scans">\n  <MaxResults>5000</MaxResults>\n  <Blobs>... 5000 Blob elements ...</Blobs>\n  <NextMarker>2!124!MDAwMDQ...</NextMarker>', says: 'The answer holds exactly 5,000 blobs and a NextMarker. More blobs are waiting behind the bookmark.' },
        { id: 'store', title: 'Storage browser: pod-scans/2026/11/02/', relevant: true, text: 'Blob count: 7,300\nTotal size: 4.6 GB', says: 'The folder holds 7,300 scans. The flow only saw 5,000 of them.' },
        { id: 'oracle', title: 'Oracle: a count of the index table', relevant: true, text: "SELECT COUNT(*) FROM POD_INDEX\n  WHERE scan_date = DATE '2026-11-02'\n\nCOUNT(*)\n--------\n    5000", says: 'The table has 5,000 rows for the day, not 7,300. The scans were never read, so they were never written.' },
        { id: 'log', title: 'Runtime Manager: the log of pod-blob-index', relevant: false, text: '01:00 INFO pod-indexFlow started\n01:06 INFO 5000 scans indexed\n01:06 INFO pod-indexFlow finished, no errors', says: 'The run looks healthy, which is why nobody noticed. The flow finished normally with the first page.' },
        { id: 'oradb', title: 'Oracle: space and errors', relevant: false, text: 'Tablespace used: 41%\nORA errors last night: 0\nLocked sessions: 0', says: 'The database accepted every row it was given. It was not given the rest of the scans.' },
        { id: 'sas', title: 'Blob access: the token of the app', relevant: false, text: 'Token valid until 2027-03-01\nPermissions: read, list', says: 'The token works and allows listing. This is not an access problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/pod-blob-index.xml in Anypoint Studio, Configuration XML tab.',
          'Add an empty marker variable and move the listing into flow pod-list-pageFlow. Add: <set-variable variableName="marker" value="#[\'\']"/> <flow-ref name="pod-list-pageFlow"/> </flow> <flow name="pod-list-pageFlow">',
          'Add maxresults and the marker to the query parameters. Add: , maxresults: \'5000\', (marker: vars.marker) if (!isEmpty(vars.marker))',
          'Save NextMarker in the marker variable. Add: <set-variable variableName="marker" value="#[payload.EnumerationResults.NextMarker default \'\']"/>',
          'Call pod-list-pageFlow again while marker is not empty. Add: <choice> <when expression="#[!isEmpty(vars.marker)]"> <flow-ref name="pod-list-pageFlow"/> </when> </choice>',
        ],
        template: `<flow name="pod-indexFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 1 * * ?"/></scheduling-strategy>
  </scheduler>
  <set-variable variableName="prefix"
      value="#[(now() - |P1D|) as String {format: 'yyyy/MM/dd/'}]"/>
  [[init|]]
  <http:request config-ref="Blob_API" method="GET" path="/pod-scans">
    <http:query-params>#[{ restype: 'container', comp: 'list',
        prefix: vars.prefix[[qp|]] }]</http:query-params>
  </http:request>
  [[setm|]]
  <foreach collection="#[payload.EnumerationResults.Blobs.*Blob]">
    <flow-ref name="insert-pod-row"/>
  </foreach>
  [[next|]]
</flow>`,
        pass: {
          init: `<set-variable variableName="marker" value="#['']"/> <flow-ref name="pod-list-pageFlow"/> </flow> <flow name="pod-list-pageFlow">`,
          qp: `, maxresults: '5000', (marker: vars.marker) if (!isEmpty(vars.marker))`,
          setm: `<set-variable variableName="marker" value="#[payload.EnumerationResults.NextMarker default '']"/>`,
          next: `<choice> <when expression="#[!isEmpty(vars.marker)]"> <flow-ref name="pod-list-pageFlow"/> </when> </choice>`,
        },
        fields: {
          init: { accept: (v) => /variableName\s*=\s*["']marker["']/i.test(v) && /<flow-ref\s+name\s*=\s*["']pod-list-pageFlow["']/i.test(v) && /<\/flow>/i.test(v) && /<flow\s+name\s*=\s*["']pod-list-pageFlow["']/i.test(v), note: 'Add an empty marker variable and move the listing into flow pod-list-pageFlow.' },
          qp: { accept: (v) => /maxresults\s*:\s*["']?\s*([1-9]\d{0,3}|5000)\s*["']?/i.test(v) && /marker\s*:\s*vars\.marker/i.test(v) && /isEmpty\s*\(\s*vars\.marker\s*\)/i.test(v), note: 'Add maxresults and the marker to the query parameters.' },
          setm: { accept: (v) => /variableName\s*=\s*["']marker["']/i.test(v) && /NextMarker\s+default\s*(''|"")/i.test(v), note: 'Save NextMarker in the marker variable.' },
          next: { accept: (v) => /<choice>/i.test(v) && /!\s*isEmpty\s*\(\s*vars\.marker\s*\)/i.test(v) && /<flow-ref\s+name\s*=\s*["']pod-list-pageFlow["']/i.test(v), note: 'Call pod-list-pageFlow again while marker is not empty.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'pod-indexFlow: page 1, 5000 scans indexed'],
          ['WARN', 'pod-indexFlow: NextMarker is still ignored, 2,300 scans of the day are not indexed'],
        ],
      },
    },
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
      file: 'src/main/mule/pod-blob-index.xml',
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
      where: ['src/main/mule/pod-blob-index.xml: the http:request of the listing and a new pod-list-pageFlow'],
      prevent: ['Reconcile the count in POD_INDEX with the blob count of the day and alert on a difference', 'Test every listing against a folder with more than one page'],
    },
  },

  {
    id: 'blob-lease-stuck',
    second: {
      title: 'The second worker mails an error every minute',
      symptom: 'Snapshots are fresh again, but integration-support gets an error mail every minute and the real failures drown in them.',
      error: 'HTTP:BAD_REQUEST: HTTP PUT on resource /snapshots/stock/current.json?comp=lease failed: bad request (400), MissingRequiredHeader: x-ms-lease-id',
      log: [
        ['INFO', 'stock-publishFlow: worker 1 lease acquired, id {id}'],
        ['WARN', 'stock-publishFlow: worker 2 acquire got 409 LeaseAlreadyPresent, going to the error handler'],
        ['ERROR', 'stock-publishFlow: worker 2 release with an empty lease id, 400 MissingRequiredHeader x-ms-lease-id'],
        ['INFO', 'stock-publishFlow: mail sent to integration-support'],
      ],
      causes: [
        { label: 'Two workers run the scheduler together, and the one that loses the race treats the 409 as a failure and then releases a lease it never held.', ok: true },
        { label: 'The 60 second lease is too short for the write.', ok: false },
        { label: 'The write damaged the blob, so it needs a new name.', ok: false },
        { label: 'The SAS token does not allow lease actions.', ok: false },
      ],
      fixWhere: 'src/main/mule/stock-blob-publish.xml: the acquire step, the error handler and the release step',
      fix: [
        { label: 'Run the app on one worker again', ok: false, note: 'It removes the race, and the failover with it. A restart then leaves the shops without snapshots until the worker is back.' },
        { label: 'Wrap the acquire in a Try scope, answer a 409 LeaseAlreadyPresent with On Error Continue that logs INFO and skips the run, and release only when vars.leaseId is set', ok: true, note: 'The loser of the race is an expected case and ends quietly. The error handler is left for real failures, and it no longer sends a release with an empty id.' },
        { label: 'Remove the release step and let the 60 second lease end by itself', ok: false, note: 'The next run at 60 seconds finds the blob still leased for a moment and snapshots are late by up to a minute every cycle.' },
        { label: 'Add a mail rule that ignores the 409 mails', ok: false, note: 'The 400 from the release remains a real error in the log and a rule on a mailbox hides a real 409 problem later.' },
      ],
      lesson: 'With one worker nobody lost the race. A second worker makes a normal outcome look like a failure, so decide in the flow which errors are expected and let only real failures reach the alert.',
    },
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
      { id: 'age', label: 'Minutes since stock/current.json was written', start: 716, broken: 1, patched: -4, fixed: -6 },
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
      { title: 'The lease request in stock-blob-publish.xml', text: '<http:headers>#[{ \'x-ms-lease-action\': \'acquire\',\n    \'x-ms-lease-duration\': \'-1\' }]</http:headers>' },
    ],
    guide: {
      plain: {
        happened: 'The stock snapshot stopped updating at 14:09. Every run since then fails, and the shops show stock that gets older each minute.',
        why: 'The flow locks the blob with a lease that never ends, writes it, and unlocks it as the last step. At 14:09 the write failed, the unlock step was skipped, and the blob has been locked since.',
        goal: 'Make the lease end after 60 seconds and release it when the write fails.',
      },
      terms: [
        ['Lease', 'A lock on a blob. While it is held, only a request with the lease id can write the blob.'],
        ['Infinite lease', 'A lease with duration -1. It never ends until someone releases or breaks it.'],
        ['409 Conflict', 'The answer Azure gives when the request clashes with the state of the blob, here an existing lease.'],
        ['Error handler', 'A part of the flow that runs when a step fails. Here it unlocks the blob.'],
        ['On Error Propagate', 'The handler runs and the error still goes on, so the run is reported as failed.'],
      ],
      tools: [
        { id: 'props', title: 'Azure Portal: properties of snapshots/stock/current.json', relevant: true, text: 'Lease status    Locked\nLease state     Leased\nLease duration  Infinite\nLast modified   14:08:52', says: 'The blob is locked with an infinite lease, and it has not been written since 14:08.' },
        { id: 'log', title: 'Runtime Manager: the log around 14:09', relevant: true, text: '14:09:02 ERROR HTTP:TIMEOUT Put Blob, 30000 ms\n14:09:02 ERROR error propagated, no release call after it\n14:19:00 ERROR 409 LeaseAlreadyPresent\n14:29:00 ERROR 409 LeaseAlreadyPresent', says: 'One write timed out, the error skipped the release, and every run after it hits the old lease.' },
        { id: 'xml', title: 'The flow file stock-blob-publish.xml', relevant: true, text: 'Lease Blob, acquire\n  x-ms-lease-duration: -1\nPut Blob with x-ms-lease-id\nLease Blob, release   (last step)', says: 'The lease never ends by itself, and the release is the last step, so any failure before it leaves the lock.' },
        { id: 'db', title: 'Database: the STOCK_LEVEL select', relevant: false, text: 'Query time: 1.2 s\nRows read: current\nErrors since 14:09: 0', says: 'The data is read fine. Stock is not stale because of the database.' },
        { id: 'net', title: 'Network of the worker', relevant: false, text: 'Latency to Azure: 45 ms\nTimeouts since 14:09: 0\nDNS lookups: ok', says: 'The network is healthy now. The first timeout was a one time event, and the lock is what stays.' },
        { id: 'sas', title: 'Blob access: the token of the app', relevant: false, text: 'Token valid until 2027-02-10\nPermissions: read, write, create', says: 'The token works. The 409 is a lock problem, not an access problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/stock-blob-publish.xml in Anypoint Studio, Configuration XML tab.',
          'Set x-ms-lease-duration to 60. Replace -1 with 60',
          'Open a try scope before the write. Add: <try>',
          'Open an error-handler with on-error-propagate. Add: <error-handler> <on-error-propagate>',
          'In the handler send the lease release request. Add: <http:request config-ref="Blob_API" method="PUT" path="/snapshots/stock/current.json"> <http:query-params>#[{ comp: \'lease\' }]</http:query-params> <http:headers>#[{ \'x-ms-lease-action\': \'release\', \'x-ms-lease-id\': vars.leaseId }]</http:headers> </http:request>',
          'Close on-error-propagate, error-handler and try. Add: </on-error-propagate> </error-handler> </try>',
        ],
        template: `<set-variable variableName="snapshot" value="#[payload]"/>
<http:request config-ref="Blob_API" method="PUT"
    path="/snapshots/stock/current.json">
  <http:query-params>#[{ comp: 'lease' }]</http:query-params>
  <http:headers>#[{ 'x-ms-lease-action': 'acquire',
      'x-ms-lease-duration': '[[dur|-1]]' }]</http:headers>
</http:request>
<set-variable variableName="leaseId"
    value="#[attributes.headers.'x-ms-lease-id']"/>
[[open|]]
<http:request config-ref="Blob_API" method="PUT"
    path="/snapshots/stock/current.json" responseTimeout="30000">
  <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob',
      'x-ms-lease-id': vars.leaseId }]</http:headers>
  <http:body>#[vars.snapshot]</http:body>
</http:request>
[[h1|]]
[[rel|]]
[[h2|]]
<http:request config-ref="Blob_API" method="PUT"
    path="/snapshots/stock/current.json">
  <http:query-params>#[{ comp: 'lease' }]</http:query-params>
  <http:headers>#[{ 'x-ms-lease-action': 'release',
      'x-ms-lease-id': vars.leaseId }]</http:headers>
</http:request>`,
        pass: {
          dur: '60',
          open: '<try>',
          h1: '<error-handler> <on-error-propagate>',
          rel: `<http:request config-ref="Blob_API" method="PUT" path="/snapshots/stock/current.json"> <http:query-params>#[{ comp: 'lease' }]</http:query-params> <http:headers>#[{ 'x-ms-lease-action': 'release', 'x-ms-lease-id': vars.leaseId }]</http:headers> </http:request>`,
          h2: '</on-error-propagate> </error-handler> </try>',
        },
        fields: {
          dur: { accept: (v) => /^(1[5-9]|[2-5]\d|60)$/.test(v), note: 'Set x-ms-lease-duration to 60.' },
          open: { accept: (v) => /^<try>$/i.test(v), note: 'Open a try scope before the write.' },
          h1: { accept: (v) => /^<error-handler>\s*<on-error-propagate(\s+[^>]*)?>$/i.test(v), note: 'Open an error-handler with on-error-propagate.' },
          rel: { accept: (v) => /comp\s*:\s*['"]lease['"]/i.test(v) && /x-ms-lease-action['"]?\s*:\s*['"]release['"]/i.test(v) && /x-ms-lease-id['"]?\s*:\s*vars\.leaseId/i.test(v) && /method\s*=\s*["']PUT["']/i.test(v), note: 'In the handler send the lease release request.' },
          h2: { accept: (v) => /^<\/on-error-propagate>\s*<\/error-handler>\s*<\/try>$/i.test(v), note: 'Close on-error-propagate, error-handler and try.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'stock-publishFlow: Put Blob HTTP:TIMEOUT after 30000 ms'],
          ['ERROR', 'stock-publishFlow: the blob is still locked, next run: 409 LeaseAlreadyPresent'],
        ],
      },
    },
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
      file: 'src/main/mule/stock-blob-publish.xml',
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
      where: ['src/main/mule/stock-blob-publish.xml: the acquire, the write and the release of stock-publishFlow'],
      prevent: ['Never use an infinite lease from a flow that can fail between the acquire and the release', 'Alert when stock/current.json is older than three schedule cycles'],
    },
  },

  {
    id: 'blob-event-duplicates',
    second: {
      title: 'A manifest that failed to load is never loaded again',
      symptom: 'After the duplicate check, a manifest whose first load failed never reaches MANIFEST_LINE. Event Grid sends it again, and the flow answers 200 and does nothing.',
      error: 'No error: the retry of event {id} was answered 200 as a duplicate, and the manifest has 0 lines in MANIFEST_LINE',
      log: [
        ['INFO', 'manifest-eventFlow: event {id} accepted, manifest man_20261105_07.csv'],
        ['ERROR', 'manifest-eventFlow: DB:CONNECTIVITY while loading man_20261105_07.csv, 0 lines loaded'],
        ['INFO', 'manifest-eventFlow: event {id} already seen, answered 200'],
      ],
      causes: [
        { label: 'Event Grid stopped its retries because the endpoint answered too fast.', ok: false },
        { label: 'The object store lost the entry after its TTL, so the retry was handled as new.', ok: false },
        { label: 'The manifest file in the container is empty.', ok: false },
        { label: 'The validator stores the event id before the load, so a failed load leaves the id marked as handled and the retry is dropped as a duplicate.', ok: true },
      ],
      fixWhere: 'src/main/mule/manifest-blob-loader.xml: the idempotent validator and the end of manifest-eventFlow',
      fix: [
        { label: 'Raise the Event Grid maximum delivery attempts to 30', ok: false, note: 'Every extra attempt is answered 200 as a duplicate. More retries cannot load a manifest that the flow refuses to look at.' },
        { label: 'Remove the validator and look for the file name in MANIFEST_LINE at the start', ok: false, note: 'Two deliveries that arrive together both find nothing and both load. The duplicate load is back.' },
        { label: 'Check the id with os:contains first, load the manifest, and store the id with os:store only after the load succeeds', ok: true, note: 'A failed load leaves no id, so Event Grid retries it and it loads. A repeat after a good load finds the id and gets 200.' },
        { label: 'Set the entryTtl of the object store to 1 minute', ok: false, note: 'The failed ids vanish after a minute, but so does the protection. A slow load of 40 seconds gets its second delivery after the entry is gone and loads twice again.' },
      ],
      lesson: 'The duplicate check fixed one problem and opened a silent one: it marks work as done before it is done. Record an id only after the work succeeds, and test the failure path as well as the repeat.',
    },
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
      { title: 'Event Grid delivery log', text: 'id 7c1e0a52  attempt 1  01:40:11  timeout after 30 s\nid 7c1e0a52  attempt 2  01:40:41  200 OK after 38 s\nBoth attempts reached the app.' },
      { title: 'SELECT manifest_id, line_no, COUNT(*) FROM MANIFEST_LINE GROUP BY manifest_id, line_no HAVING COUNT(*) > 1', text: 'man_20261102_04.csv   1   2\nman_20261102_04.csv   2   2\nman_20261102_04.csv   3   2\n... 410 lines, each twice' },
      { title: 'The listener flow in manifest-blob-loader.xml', text: '<http:listener config-ref="Events_Listener" path="/events/blob-created"/>\n<!-- no check that this event id was handled before -->' },
    ],
    guide: {
      plain: {
        happened: 'Some shipment manifests show every line twice in the Oracle table.',
        why: 'Event Grid sends an event again when the answer takes more than 30 seconds. A large manifest takes 40 seconds to load, so the app receives the same event twice and loads the manifest twice.',
        goal: 'Load each Event Grid event once.',
      },
      terms: [
        ['Event Grid', 'The Azure service that tells the app a blob was created, with an HTTP call.'],
        ['At least once', 'Event Grid promises each event arrives one time or more. A repeat is normal and must be expected.'],
        ['Idempotent', 'Safe to run twice. A second run changes nothing.'],
        ['Object store', 'A small store inside Mule that keeps values, here the ids of events already seen.'],
        ['TTL', 'Time to live. After this time the stored id is removed.'],
      ],
      tools: [
        { id: 'delivery', title: 'Event Grid: the delivery log of one event', relevant: true, text: 'id 7c1e0a52  attempt 1  01:40:11  timeout after 30 s\nid 7c1e0a52  attempt 2  01:40:41  200 OK after 38 s\nBoth attempts reached the app', says: 'The first answer was too slow, so Event Grid sent the same event again. Both deliveries reached the app.' },
        { id: 'oracle', title: 'Oracle: lines per manifest in MANIFEST_LINE', relevant: true, text: 'manifest_id           line_no  count\nman_20261102_04.csv   1        2\nman_20261102_04.csv   2        2\nman_20261102_04.csv   3        2\n... 410 lines, each twice', says: 'The whole manifest is in the table twice. The load ran two times, not one run with a repeated row.' },
        { id: 'xml', title: 'The flow file manifest-blob-loader.xml', relevant: true, text: 'http:listener path="/events/blob-created"\nset-variable blobName\nazure-storage:download-blob\ndb:bulk-insert\n(nothing checks the event id)', says: 'The flow loads every event it receives. It has no memory of the events it has already handled.' },
        { id: 'store', title: 'Storage browser: the manifests container', relevant: false, text: 'man_20261102_04.csv   1 file, uploaded once at 14:01\nVersions: 1\nBlob created events: 1', says: 'The blob was uploaded only once. The repeat comes from the delivery, not from the supplier.' },
        { id: 'mem', title: 'Runtime Manager: memory and restarts', relevant: false, text: 'Heap used 36%\nRestarts today: 0\nCPU 15%', says: 'The worker is healthy and did not restart, so no crash caused a rerun.' },
        { id: 'sas', title: 'Blob access: the token of the app', relevant: false, text: 'Token valid until 2027-02-20\nPermissions: read, list', says: 'The token works. The manifest was read well, twice.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/manifest-blob-loader.xml in Anypoint Studio, Configuration XML tab.',
          'Add a persistent os:object-store named Event_Store. Add: <os:object-store name="Event_Store" persistent="true" entryTtl="1" entryTtlUnit="DAYS" expirationInterval="1" expirationIntervalUnit="HOURS"/>',
          'Add an idempotent-message-validator on payload[0].id using Event_Store. Add: <idempotent-message-validator idExpression="#[payload[0].id]" objectStore="Event_Store"/>',
          'Add an on-error-continue for DUPLICATE_MESSAGE. Add: <error-handler> <on-error-continue type="DUPLICATE_MESSAGE">',
          'In it set a payload so the answer is 200, then close the handler. Add: <logger level="WARN" message="Repeated event ignored"/> <set-payload value="#[\'duplicate ignored\']"/> </on-error-continue> </error-handler>',
        ],
        template: `[[store|]]
<flow name="manifest-eventFlow">
  <http:listener config-ref="Events_Listener" path="/events/blob-created"/>
  [[valid|]]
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
  [[h1|]]
  [[h2|]]
</flow>`,
        pass: {
          store: '<os:object-store name="Event_Store" persistent="true" entryTtl="1" entryTtlUnit="DAYS" expirationInterval="1" expirationIntervalUnit="HOURS"/>',
          valid: '<idempotent-message-validator idExpression="#[payload[0].id]" objectStore="Event_Store"/>',
          h1: '<error-handler> <on-error-continue type="DUPLICATE_MESSAGE">',
          h2: `<logger level="WARN" message="Repeated event ignored"/> <set-payload value="#['duplicate ignored']"/> </on-error-continue> </error-handler>`,
        },
        fields: {
          store: { accept: (v) => /<os:object-store/i.test(v) && /name\s*=\s*["']Event_Store["']/i.test(v) && /persistent\s*=\s*["']true["']/i.test(v) && /entryTtl\s*=/i.test(v), note: 'Add a persistent os:object-store named Event_Store.' },
          valid: { accept: (v) => /<idempotent-message-validator/i.test(v) && /idExpression\s*=\s*["']#\[\s*payload\[0\]\.id\s*\]["']/i.test(v) && /objectStore\s*=\s*["']Event_Store["']/i.test(v), note: 'Add an idempotent-message-validator on payload[0].id using Event_Store.' },
          h1: { accept: (v) => /^<error-handler>\s*<on-error-continue\s+type\s*=\s*["']DUPLICATE_MESSAGE["']\s*>$/i.test(v), note: 'Add an on-error-continue for DUPLICATE_MESSAGE.' },
          h2: { accept: (v) => /<set-payload/i.test(v) && /<\/on-error-continue>\s*<\/error-handler>$/i.test(v), note: 'In it set a payload so the answer is 200, then close the handler.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'manifest-eventFlow: event 7c1e0a52 for manifests/man_20261102_04.csv, loading'],
          ['WARN', 'manifest-eventFlow: event 7c1e0a52 received again, the manifest is loaded a second time, 410 lines twice'],
        ],
      },
    },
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
      file: 'src/main/mule/manifest-blob-loader.xml',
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
      where: ['src/main/mule/manifest-blob-loader.xml: the idempotent-message-validator, the object store and the on-error-continue of manifest-eventFlow'],
      prevent: ['Key a repeat check on the event id, not on the blob name, so a corrected file with the same name is still loaded', 'Add a unique key on manifest_id and line_no in Oracle as a second guard'],
    },
  },

  {
    id: 'blob-copy-then-delete',
    second: {
      title: 'A rerun starts a second copy while the first is still pending',
      symptom: 'Catalogs are no longer deleted early. When the poll gives up on a very large catalog, the next run fails and the file stays in the intake container.',
      error: 'HTTP:CONFLICT: HTTP PUT on resource /archive/catalogs/cat_north.xml failed: conflict (409), PendingCopyOperation: There is currently a pending copy operation',
      log: [
        ['INFO', 'catalog-archiveFlow: Copy Blob 202, x-ms-copy-id {id}, cat_north.xml 18 GB'],
        ['WARN', 'catalog-archiveFlow: poll limit reached, 60 of 60, status pending, 11.4 GB of 18 GB, source kept'],
        ['INFO', 'catalog-archiveFlow: next run, Copy Blob cat_north.xml'],
        ['ERROR', 'catalog-archiveFlow: HTTP:CONFLICT 409 PendingCopyOperation'],
      ],
      causes: [
        { label: 'The source was deleted after all, and the copy lost its source again.', ok: false },
        { label: 'The next run starts a new Copy Blob on the same target while the first copy still runs, and a target can have only one pending copy.', ok: true },
        { label: 'The copy failed with a size mismatch.', ok: false },
        { label: 'The poll interval is too short, so Azure refuses the status calls.', ok: false },
      ],
      fixWhere: 'src/main/mule/catalog-blob-archive.xml: the start of catalog-archiveFlow, before the Copy Blob call',
      fix: [
        { label: 'Raise the poll limit to 10,000', ok: false, note: 'The flow thread waits for hours on one catalog, other catalogs queue behind it, and a worker restart still loses the wait.' },
        { label: 'Abort the pending copy at the start of every run and copy again', ok: false, note: 'It throws away 11.4 GB of work each night, so a catalog that needs more than one night never finishes.' },
        { label: 'Delete the target blob before each Copy Blob', ok: false, note: 'Deleting the target of a pending copy aborts that copy too. It has the same loss as an abort.' },
        { label: 'Read the target properties first. When x-ms-copy-status is pending, poll the same x-ms-copy-id, and send a new Copy Blob only when there is none', ok: true, note: 'A rerun joins the copy that is already running. The source is deleted only after the status is success and the size matches.' },
      ],
      lesson: 'Waiting for the copy fixed the early delete. Now a run can end while the copy goes on, so the next run must find the old copy before it starts a new one. Make every start safe when work is already in progress.',
    },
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
      { title: 'The log at the time of the move', text: '01:10:04 Copy Blob catalog_20261102_03.zip, 6.8 GB, 202 Accepted, x-ms-copy-status pending\n01:10:05 Delete blob catalog-in/catalog_20261102_03.zip, 202 Accepted\n01:10:09 the copy finds no source' },
      { title: 'The two calls in catalog-blob-archive.xml', text: '<http:request method="PUT" ...>  Copy Blob, uses x-ms-copy-source\n<azure-storage:delete-blob ...>  runs on the next line, no check of the copy' },
    ],
    guide: {
      plain: {
        happened: 'Three supplier catalogs are gone from the intake container, and the archive holds an empty file for each of them.',
        why: 'The copy of a 6 GB catalog runs in the background and takes minutes. The flow deleted the source as soon as Azure said it had accepted the request, so the copy lost its source.',
        goal: 'Delete the source only after the vault copy is finished and complete.',
      },
      terms: [
        ['Copy Blob', 'An Azure call that copies a blob to another place. For a large file it only starts the copy and answers at once.'],
        ['202 Accepted', 'Azure took the request. It does not mean the work is done.'],
        ['x-ms-copy-status', 'A property of the new blob. It says pending, success or failed.'],
        ['Until Successful', 'A Mule scope that repeats its steps until they work or the tries run out.'],
        ['Source', 'The blob that is copied from. Here it is the catalog in the intake container.'],
      ],
      tools: [
        { id: 'props', title: 'Azure Portal: properties of vault/catalog_20261102_03.zip', relevant: true, text: 'Copy status              failed\nCopy status description  404 The specified blob does not exist\nContent length          0', says: 'The copy failed because its source was gone, and the file in the vault is empty.' },
        { id: 'log', title: 'Runtime Manager: the log at 01:10', relevant: true, text: '01:10:04 INFO Copy Blob catalog_20261102_03.zip, 6.8 GB, 202 Accepted, copy status pending\n01:10:05 INFO Delete blob catalog-in/catalog_20261102_03.zip, 202 Accepted\n01:10:09 ERROR the copy finds no source', says: 'The delete ran one second after the copy started. The copy was still pending and needed the source for minutes.' },
        { id: 'xml', title: 'The flow file catalog-blob-archive.xml', relevant: true, text: 'http:request PUT, x-ms-copy-source\nazure-storage:delete-blob   (next line)', says: 'Nothing sits between the copy call and the delete. The flow never checks the copy status or the size.' },
        { id: 'access', title: 'The vault account: roles and keys', relevant: false, text: 'Role of the app: Storage Blob Data Contributor\nAuthentication errors, last 24 hours: 0\nKey rotation: not due', says: 'The app can write to the vault. The copy did not fail because of access.' },
        { id: 'mem', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used 27%\nCPU 9%\nRestarts today: 0', says: 'The worker is healthy. It only sends requests and does not hold the catalog.' },
        { id: 'net', title: 'Azure Portal: the copy bandwidth between accounts', relevant: false, text: 'Copy rate: about 40 MB/s\nThrottled requests: 0\nServer errors: 0', says: 'The copy runs at a normal speed. It only takes minutes, which the flow did not wait for.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/catalog-blob-archive.xml in Anypoint Studio, Configuration XML tab.',
          'Add an until-successful that sends HEAD to the vault blob. Add: <until-successful maxRetries="360" millisBetweenRetries="10000"> <http:request config-ref="Vault_API" method="HEAD" path="#[\'/catalog-archive/\' ++ vars.blobName]"/>',
          'Check that x-ms-copy-status is success and close the until-successful. Add: <validation:is-true expression="#[attributes.headers.\'x-ms-copy-status\' == \'success\']" message="Copy still running"/> </until-successful>',
          'Check that the vault size equals vars.sourceSize. Add: <validation:is-true expression="#[attributes.headers.\'content-length\' as Number == vars.sourceSize]" message="Vault copy size does not match the source"/>',
        ],
        template: `<http:request config-ref="Vault_API" method="PUT"
    path="#['/catalog-archive/' ++ vars.blobName]">
  <http:headers>#[{ 'x-ms-copy-source': vars.sourceUrl }]</http:headers>
</http:request>
[[poll1|]]
[[poll2|]]
[[size|]]
<azure-storage:delete-blob config-ref="Blob_Storage">
  <azure-storage:blob container="catalog-in" fileName="#[vars.blobName]"/>
</azure-storage:delete-blob>`,
        pass: {
          poll1: `<until-successful maxRetries="360" millisBetweenRetries="10000"> <http:request config-ref="Vault_API" method="HEAD" path="#['/catalog-archive/' ++ vars.blobName]"/>`,
          poll2: `<validation:is-true expression="#[attributes.headers.'x-ms-copy-status' == 'success']" message="Copy still running"/> </until-successful>`,
          size: `<validation:is-true expression="#[attributes.headers.'content-length' as Number == vars.sourceSize]" message="Vault copy size does not match the source"/>`,
        },
        fields: {
          poll1: { accept: (v) => /<until-successful/i.test(v) && /method\s*=\s*["']HEAD["']/i.test(v) && /maxRetries\s*=\s*["']\s*(\d+)\s*["']/i.test(v) && Number(v.match(/maxRetries\s*=\s*["']\s*(\d+)/i)[1]) >= 30 && /millisBetweenRetries\s*=\s*["']\s*([1-9]\d{3,})\s*["']/i.test(v) && /Vault_API/.test(v), note: 'Add an until-successful that sends HEAD to the vault blob.' },
          poll2: { accept: (v) => /<validation:is-true/i.test(v) && /x-ms-copy-status/i.test(v) && /==\s*['"]success['"]/i.test(v) && /<\/until-successful>/i.test(v), note: 'Check that x-ms-copy-status is success and close the until-successful.' },
          size: { accept: (v) => /<validation:is-true/i.test(v) && /content-length/i.test(v) && /vars\.sourceSize/.test(v) && /==/.test(v), note: 'Check that the vault size equals vars.sourceSize.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'catalog-archiveFlow: Copy Blob catalog_20261110_01.zip, 5.9 GB, 202 Accepted, copy status pending'],
          ['ERROR', 'catalog-archiveFlow: source deleted too early, the vault copy failed with 0 bytes'],
        ],
      },
    },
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
      file: 'src/main/mule/catalog-blob-archive.xml',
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
      where: ['src/main/mule/catalog-blob-archive.xml: the until-successful and the validation between the Copy Blob and the delete-blob'],
      prevent: ['Test every move step with a blob larger than the biggest one the supplier can send', 'Keep soft delete on the intake container as a second safety net, and alert on a 0 byte blob in the vault'],
    },
  },

  {
    id: 'blob-content-type',
    second: {
      title: 'The portal cannot fetch the receipt for its preview',
      symptom: 'The PDF opens in the tab now. The new receipt preview on the portal page shows an empty box, and the browser console says the request was blocked.',
      error: 'No error in Mule. The browser blocks the fetch: No Access-Control-Allow-Origin header is present',
      log: [
        ['INFO', 'receipt-publishFlow: rec_{n}.pdf stored, Content-Type application/pdf, Content-Disposition inline'],
        ['WARN', 'Browser: fetch of rec_1004.pdf from https://portal.brightmart.example blocked by CORS policy'],
        ['DEBUG', 'Storage account: GET receipts/rec_1004.pdf 200, no CORS rule matched the origin'],
      ],
      causes: [
        { label: 'The blob has the wrong Content-Type again.', ok: false },
        { label: 'The Put Blob call must send an Access-Control-Allow-Origin header with the file.', ok: false },
        { label: 'The Blob service of the storage account has no CORS rule for the portal origin, so the browser drops the answer of a fetch from another origin.', ok: true },
        { label: 'The SAS is missing the read permission.', ok: false },
      ],
      fixWhere: 'The storage account: Resource sharing (CORS), Blob service tab',
      fix: [
        { label: 'Add an Access-Control-Allow-Origin header to the answer of the portal page', ok: false, note: 'The browser asks the storage host, not the portal. The header has to be on the blob answer.' },
        { label: 'Add a CORS rule to the Blob service: allowed origin https://portal.brightmart.example, method GET, max age 3600', ok: true, note: 'Storage then adds the header to the GET answer for that origin only, and the preview can read the PDF. Other origins stay blocked.' },
        { label: 'Send x-ms-blob-cache-control on every Put Blob', ok: false, note: 'Cache control decides how long a copy is kept. It does not change who may read the answer from another origin.' },
        { label: 'Make the receipts container public', ok: false, note: 'Public read does not add a CORS header, so the browser still blocks the fetch. It also opens every customer receipt to anyone with a link.' },
      ],
      lesson: 'The download problem hid the next one: a file shown in the tab is a navigation, but a fetch from page code is a cross-origin request. When a file starts to be used from page code, look at CORS.',
    },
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
      { title: 'Curl against the receipt link', text: 'GET https://brightmartfiles.blob.core.windows.net/receipts/100234.pdf\nHTTP/1.1 200 OK\nContent-Type: application/octet-stream\nThe same blob uploaded in the portal shows Content-Type: application/pdf' },
      { title: 'The upload in receipt-blob-publish.xml', text: '<http:request config-ref="Blob_API" method="PUT" path="...">\n  <http:headers>#[{ \'x-ms-blob-type\': \'BlockBlob\' }]</http:headers>' },
    ],
    guide: {
      plain: {
        happened: 'Customers click a receipt link on the portal and get a download with no extension, not a PDF shown in the browser tab.',
        why: 'The PDF files are fine. Azure serves each blob with the content type stored on it, and the flow never sets one, so Azure uses a default that browsers only download.',
        goal: 'Store each blob with the content type of its extension.',
      },
      terms: [
        ['Content type', 'A label on a file that tells the browser what it is, like application/pdf for a PDF.'],
        ['application/octet-stream', 'The default label for unknown bytes. A browser saves a file with this label and does not show it.'],
        ['Blob property', 'A value stored with the blob itself. The x-ms-blob-content-type header sets one.'],
        ['Content disposition', 'A hint to the browser. Inline means show the file in the tab, attachment means save it.'],
      ],
      tools: [
        { id: 'props', title: 'Azure Portal: properties of receipts/100234.pdf', relevant: true, text: 'Content type          application/octet-stream\nContent length        49,812\nContent disposition   (not set)\nBlob type             Block blob', says: 'The blob has the default content type. This is what the browser receives.' },
        { id: 'curl', title: 'A request to the receipt link with curl', relevant: true, text: 'GET /receipts/100234.pdf\nHTTP/1.1 200 OK\nContent-Type: application/octet-stream\n(the same file uploaded by hand: application/pdf)', says: 'The server answers with the wrong type. The same file uploaded in the portal has the right one, so the upload is the difference.' },
        { id: 'xml', title: 'The flow file receipt-blob-publish.xml', relevant: true, text: 'http:request PUT /receipts/{orderId}.pdf\n  headers: x-ms-blob-type: BlockBlob\n  (no content type header)', says: 'The upload sends only the blob type. Nothing tells Azure the file is a PDF.' },
        { id: 'file', title: 'A receipt opened on a laptop', relevant: false, text: 'receipts/100234.pdf downloaded as 100234\nRenamed to 100234.pdf and opened\nPages: 1, content correct', says: 'The bytes are a good PDF. Only the label on the blob is wrong.' },
        { id: 'log', title: 'Runtime Manager: the log of receipt-blob-publish', relevant: false, text: 'PUT /receipts/100301.pdf, 201 Created\nPUT /receipts/100302.pdf, 201 Created\nErrors today: 0', says: 'Every upload works and returns 201. The flow does not fail, it only stores the wrong type.' },
        { id: 'portal', title: 'The portal page: the receipt link', relevant: false, text: 'Link: https://brightmartfiles.blob.core.windows.net/receipts/100234.pdf\nSAS: valid, read allowed', says: 'The link points to the right blob and the access works. The link is not the problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/receipt-blob-publish.xml in Anypoint Studio, Configuration XML tab.',
          'Add a contentType variable looked up from vars.ext. Add: <set-variable variableName="contentType" value="#[{ pdf: \'application/pdf\', png: \'image/png\', csv: \'text/csv\' }[vars.ext] default \'application/octet-stream\']"/>',
          'Build the path with vars.ext in place of .pdf. Replace \'.pdf\' with \'.\' ++ vars.ext',
          'Add the headers x-ms-blob-content-type and x-ms-blob-content-disposition. Add: , \'x-ms-blob-content-type\': vars.contentType, \'x-ms-blob-content-disposition\': \'inline\'',
        ],
        template: `[[ct|]]
<http:request config-ref="Blob_API" method="PUT"
    path="#['/receipts/' ++ vars.orderId ++ [[ext|'.pdf']]]">
  <http:headers>#[{ 'x-ms-blob-type': '[[bt|BlockBlob]]'[[hdr|]] }]</http:headers>
  <http:body>#[payload]</http:body>
</http:request>`,
        pass: {
          ct: `<set-variable variableName="contentType" value="#[{ pdf: 'application/pdf', png: 'image/png', csv: 'text/csv' }[vars.ext] default 'application/octet-stream']"/>`,
          ext: `'.' ++ vars.ext`,
          hdr: `, 'x-ms-blob-content-type': vars.contentType, 'x-ms-blob-content-disposition': 'inline'`,
        },
        fields: {
          ct: { accept: (v) => /<set-variable/i.test(v) && /variableName\s*=\s*["']contentType["']/i.test(v) && /application\/pdf/i.test(v) && /default\s+['"]application\/octet-stream['"]/i.test(v), note: 'Add a contentType variable looked up from vars.ext.' },
          ext: { accept: (v) => /^['"]\.['"]\s*\+\+\s*vars\.ext$/.test(v), note: 'Build the path with vars.ext in place of .pdf.' },
          bt: { accept: (v) => /^BlockBlob$/i.test(v), note: 'Leave the blob type alone. These files are uploaded as block blobs.' },
          hdr: { accept: (v) => /x-ms-blob-content-type['"]?\s*:\s*vars\.contentType/i.test(v) && /x-ms-blob-content-disposition['"]?\s*:\s*['"]inline['"]/i.test(v), note: 'Add the headers x-ms-blob-content-type and x-ms-blob-content-disposition.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'receipt-publishFlow: PUT /receipts/100301.pdf, 201 Created'],
          ['WARN', 'Storage: receipts/100301.pdf is still served as application/octet-stream, the portal link downloads it'],
        ],
      },
    },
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
      file: 'src/main/mule/receipt-blob-publish.xml',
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
      where: ['src/main/mule/receipt-blob-publish.xml: the headers of the Put Blob request and the contentType variable'],
      prevent: ['Add a check of the Content-Type of the stored blob to the test of every upload flow', 'Keep the extension to type lookup in one shared flow so every app sends the same types'],
    },
  },

  {
    id: 'blob-server-busy',
    second: {
      title: 'The throttled upload misses the 06:00 label print',
      symptom: 'No label is lost now, but with 10 uploads at a time the 40,000 labels take about an hour. The price change is loaded at 05:30 and the stores print at 06:00.',
      error: 'No error: all 40,000 labels arrive, the last one at 06:31',
      log: [
        ['INFO', 'label-publishFlow: price change 05:30:02, 40,000 labels, maxConcurrency 10'],
        ['WARN', 'label-publishFlow: 16,500 labels uploaded at 05:55, 23,500 waiting, 11 uploads a second'],
        ['INFO', 'Storage account: 0 ServerBusy answers in the last hour, 7% of the request limit used'],
        ['ERROR', 'Stores: print at 06:00, 23,500 labels still carry the old price'],
      ],
      causes: [
        { label: 'The storage account is still throttling, so each upload is retried several times.', ok: false },
        { label: 'The 503 came from label names that sort next to each other and land on one partition, so the flow was cut to 10 uploads at a time and is now too slow.', ok: true },
        { label: 'The pricing job that makes the labels started late.', ok: false },
        { label: 'The network link to the storage account is full.', ok: false },
      ],
      fixWhere: 'src/main/mule/label-blob-publish.xml: the blob name and maxConcurrency of the upload',
      fix: [
        { label: 'Put a 3 character hash of the label id in front of the blob name, then raise maxConcurrency to 50', ok: true, note: 'Names that start differently spread over many partitions, so a higher rate does not pile up on one range. The same 40,000 labels take about 12 minutes.' },
        { label: 'Raise maxConcurrency back to 100 with the names as they are', ok: false, note: 'The names still sort together, so the 503 ServerBusy answers come back, as in the first incident.' },
        { label: 'Add a second storage account for half of the labels', ok: false, note: 'Each account has the same hot range of sorted names, and now there are two accounts to secure and to read from.' },
        { label: 'Load the price change at 05:00 in place of 05:30', ok: false, note: 'It buys 30 minutes tonight. The label count grows and the hour of work grows with it.' },
      ],
      lesson: 'Slowing the flow stopped the errors, but only by trading time for safety. When a limit forces you to go slower, ask what in the design causes the limit, here the sorted names.',
    },
    title: 'A burst of 40,000 small uploads gets 503 Server Busy',
    severity: 'P2',
    error: 'HTTP:SERVICE_UNAVAILABLE: HTTP PUT on resource /labels/shelf_0021874.json failed: service unavailable (503), ServerBusy: The server is busy',
    symptom: 'After a price change about a third of the new shelf labels never reach the labels container. The stores print old prices for those items.',
    story:
      'Brightmart changes the prices of a whole department overnight. label-blob-publish writes one small JSON label per item to the labels container, 40,000 of them, from a Parallel For Each with 100 threads. The names are shelf_0000001 to shelf_0040000, so they land in one narrow range of the storage index. Around 14,000 requests come back as 503 ServerBusy, the flow has no retry on the upload and the labels are dropped.',
    app: 'label-blob-publish',
    flow: {
      name: 'label-publishFlow',
      steps: [
        ['src', 'Scheduler', 'every night at 02:00, items with a new price'],
        ['db', 'Database Select', 'LABEL_CHANGE, 40,000 rows'],
        ['pfe', 'Parallel For Each', 'maxConcurrency 100'],
        ['put', 'HTTP Request', 'Put Blob, one label, no retry'],
      ],
      handler: ['On Error Continue', 'ANY: logged, label skipped'],
      after: [
        ['src', 'Scheduler', 'every night at 02:00, items with a new price'],
        ['db', 'Database Select', 'LABEL_CHANGE, 40,000 rows'],
        ['pfe', 'Parallel For Each', 'maxConcurrency 10'],
        ['put', 'HTTP Request', 'Put Blob in Until Successful, 5 tries, 8 s apart'],
      ],
    },
    failAt: 'put',
    metrics: [
      { id: 'written', label: 'Labels written (thousands)', start: 26, broken: 0, patched: 1.5, fixed: 3, max: 40 },
      { id: 'refused', label: 'Uploads refused with 503', start: 14000, broken: 800, patched: -400, fixed: -800 },
      { id: 'stale', label: 'Stores printing old prices', start: 31, broken: 1, patched: -2, fixed: -3 },
    ],
    logs: {
      start: [
        ['WARN', 'label-publishFlow: HTTP:SERVICE_UNAVAILABLE 503 ServerBusy on PUT /labels/shelf_0021874.json, label skipped'],
        ['INFO', 'label-publishFlow: 26,011 labels written, 13,989 skipped'],
      ],
      broken: [
        ['INFO', 'label-publishFlow: PUT /labels/shelf_00{n}.json, 201 Created'],
        ['WARN', 'label-publishFlow: HTTP:SERVICE_UNAVAILABLE 503 ServerBusy on PUT /labels/shelf_00{n}.json, label skipped'],
        ['WARN', 'label-publishFlow: 100 threads in flight, 380 uploads refused in the last 10 seconds'],
      ],
      patched: [['INFO', 'label-publishFlow (manual, 15 threads): shelf_00{n}.json, 201 Created']],
      fixed: [['INFO', 'label-publishFlow: shelf_00{n}.json, 201 Created, 10 threads in flight']],
    },
    evidence: [
      { title: 'Storage account: metrics for the labels container', text: 'Throttling errors (ServerBusy) 01:04 to 01:11   13,989\nSuccessful requests per second at the peak   1,140\nThe 503 answers carry a Retry-After header of 5 to 12 seconds' },
      { title: 'Blob names in the labels container', text: 'shelf_0021870.json\nshelf_0021871.json\nshelf_0021872.json\nOne sorted run of names, so most writes hit the same range of the index' },
      { title: 'The loop in label-blob-publish.xml', text: '<parallel-foreach maxConcurrency="100">\n  <http:request config-ref="Blob_API" method="PUT" path="#[\'/labels/\' ++ payload.name]"/>\n</parallel-foreach>\n<!-- no retry, the error handler logs and moves on -->' },
    ],
    guide: {
      plain: {
        happened: 'After a price change, about a third of the new shelf labels never reach the labels container. The stores print the old prices for those items.',
        why: 'The flow sends 100 uploads at the same time for names that sort next to each other. Azure answers 503 Server Busy to ask for a slower pace, and the flow has no retry, so those labels are dropped.',
        goal: 'Upload fewer labels at once and retry each one.',
      },
      terms: [
        ['503 Server Busy', 'The answer Azure gives when it is asked for too much at once. It means: slow down and try again.'],
        ['Retry-After', 'A header on the 503 that says how many seconds to wait before the next try.'],
        ['Parallel For Each', 'A Mule scope that handles many items at the same time. maxConcurrency is the number of threads.'],
        ['Until Successful', 'A Mule scope that tries its steps again after a failure, up to a set number of times.'],
        ['Retry storm', 'Many retries sent at once and too soon, so they make the overload last longer.'],
      ],
      tools: [
        { id: 'metrics', title: 'Azure Portal: metrics of the labels container', relevant: true, text: 'Throttling errors (ServerBusy), 01:04 to 01:11: 13,989\nRequests a second at the peak: 1,140\nRetry-After on the 503 answers: 5 to 12 seconds', says: 'Azure refused about 14,000 requests in a few minutes, and told the caller how long to wait.' },
        { id: 'names', title: 'Storage browser: the names in the labels container', relevant: true, text: 'shelf_0021870.json\nshelf_0021871.json\nshelf_0021872.json\n(one sorted run of names)', says: 'The names are in one tight run, so most writes hit the same part of the storage index.' },
        { id: 'xml', title: 'The flow file label-blob-publish.xml', relevant: true, text: 'parallel-foreach maxConcurrency="100"\n  http:request PUT /labels/{name}\n(no retry, the handler logs and goes on)', says: '100 threads, no retry. A refused label is logged and lost.' },
        { id: 'db', title: 'Database: the LABEL_CHANGE select', relevant: false, text: 'Rows read: 40,000\nQuery time: 11 s\nErrors: 0', says: 'The database gives its 40,000 rows quickly. The loss happens at the upload.' },
        { id: 'mem', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used 44%\nCPU 38%\nRestarts: 0', says: 'The worker is healthy. Its threads are busy, not starved.' },
        { id: 'access', title: 'Blob access: the token and roles', relevant: false, text: 'Token valid until 2027-02-01\nPermissions: write, create\nAuthentication errors: 0', says: 'No request was refused for access. The refusals are 503, not 403.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/label-blob-publish.xml in Anypoint Studio, Configuration XML tab.',
          'On parallel-foreach set maxConcurrency="10". Replace 100 with 10',
          'Open an until-successful with 5 tries, 8000 ms apart, before the request. Add: <until-successful maxRetries="5" millisBetweenRetries="8000">',
          'Close the until-successful after the request. Add: </until-successful>',
        ],
        template: `<parallel-foreach maxConcurrency="[[conc|100]]">
  [[open|]]
  <http:request config-ref="Blob_API" method="PUT"
      path="#['/labels/' ++ payload.name]">
    <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
    <http:body>#[payload.json]</http:body>
  </http:request>
  [[close|]]
</parallel-foreach>`,
        pass: { conc: '10', open: '<until-successful maxRetries="5" millisBetweenRetries="8000">', close: '</until-successful>' },
        fields: {
          conc: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 20, note: 'On parallel-foreach set maxConcurrency="10".' },
          open: { accept: (v) => /^<until-successful\b/i.test(v) && /maxRetries\s*=\s*["']\s*([2-9]|10)\s*["']/i.test(v) && /millisBetweenRetries\s*=\s*["']\s*(\d{4,5})\s*["']/i.test(v) && Number(v.match(/millisBetweenRetries\s*=\s*["']\s*(\d+)/i)[1]) >= 5000, note: 'Open an until-successful with 5 tries, 8000 ms apart, before the request.' },
          close: { accept: (v) => /^<\/until-successful>$/i.test(v), note: 'Close the until-successful after the request.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'label-publishFlow: price change for the garden department, 38,000 items'],
          ['WARN', 'label-publishFlow: HTTP:SERVICE_UNAVAILABLE 503 ServerBusy, labels are still skipped or the retries add load'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Run the flow again by hand for the skipped labels only, with 15 threads', ok: true, note: 'At 15 threads the storage account keeps up, so the missing labels are written and the stores print the right prices. The nightly flow still starts 100 threads with no retry, and the next big price change drops labels again.', log: [['INFO', 'label-publishFlow: manual run, 13,989 skipped labels, maxConcurrency 15'], ['INFO', 'label-publishFlow: 13,989 labels written, 0 refused']] },
        { label: 'Run the nightly flow again now with the same settings', ok: false, note: 'It starts 100 threads against the same narrow range of names. The same share of uploads is refused and the labels that did work are written a second time.', log: [['WARN', 'label-publishFlow: 100 threads in flight, 410 uploads refused in the last 10 seconds']] },
        { label: 'Raise maxConcurrency to 200 so the batch ends sooner', ok: false, note: 'More threads mean more requests for the same busy range. The refusals grow and the batch ends later, not sooner.', log: [['WARN', 'label-publishFlow: 200 threads in flight, 1,100 uploads refused in the last 10 seconds']] },
      ],
      relapse: 8,
      back: [['INFO', 'label-publishFlow: price change for the garden department, 38,000 items, 100 threads'], ['WARN', 'label-publishFlow: HTTP:SERVICE_UNAVAILABLE 503 ServerBusy, 12,000 labels skipped again']],
    },
    permanent: {
      file: 'src/main/mule/label-blob-publish.xml',
      where: 'Anypoint Studio: the Parallel For Each and the Put Blob request of label-publishFlow',
      lang: 'xml',
      before: `<parallel-foreach maxConcurrency="100">
  <http:request config-ref="Blob_API" method="PUT"
      path="#['/labels/' ++ payload.name]">
    <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
    <http:body>#[payload.json]</http:body>
  </http:request>
</parallel-foreach>`,
      options: [
        {
          label: 'Lower maxConcurrency to 10 and retry each upload on its own with a pause',
          ok: true,
          note: 'A 503 ServerBusy means the account asks the caller to slow down and try again. Ten threads stay under what the range accepts, and Until Successful retries one label at a time with a pause that is longer than the Retry-After of 5 to 12 seconds. A label that still fails after 5 tries reaches the error handler, so it is counted and not silently lost.',
          after: `<parallel-foreach maxConcurrency="10">
  <until-successful maxRetries="5" millisBetweenRetries="8000">
    <http:request config-ref="Blob_API" method="PUT"
        path="#['/labels/' ++ payload.name]">
      <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
      <http:body>#[payload.json]</http:body>
    </http:request>
  </until-successful>
</parallel-foreach>`,
        },
        {
          label: 'Add Until Successful with 20 tries and 100 ms between them, and keep 100 threads',
          ok: false,
          note: 'Each refused thread tries again 100 ms later, so the 100 threads keep hitting a busy range and the retries add load. It becomes a retry storm that makes the throttling last longer. The pause must be longer than the Retry-After and the threads fewer.',
          after: `<parallel-foreach maxConcurrency="100">
  <until-successful maxRetries="20" millisBetweenRetries="100">
    <http:request config-ref="Blob_API" method="PUT"
        path="#['/labels/' ++ payload.name]">
      <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
      <http:body>#[payload.json]</http:body>
    </http:request>
  </until-successful>
</parallel-foreach>`,
        },
        {
          label: 'Set a longer responseTimeout on the Put Blob request',
          ok: false,
          note: 'The 503 is an answer, not a timeout. The server replies at once that it is busy, so a longer wait changes nothing and the labels are still dropped.',
          after: `<parallel-foreach maxConcurrency="100">
  <http:request config-ref="Blob_API" method="PUT"
      path="#['/labels/' ++ payload.name]" responseTimeout="120000">
    <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
    <http:body>#[payload.json]</http:body>
  </http:request>
</parallel-foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'label-publishFlow: price change for the garden department, 38,000 items, 10 threads'],
      ['WARN', 'label-publishFlow: HTTP:SERVICE_UNAVAILABLE 503 ServerBusy on shelf_0021874.json, try 1 of 5, waiting 8 s'],
      ['INFO', 'label-publishFlow: shelf_0021874.json, 201 Created on try 2'],
      ['INFO', 'label-publishFlow: 38,000 labels written, 0 skipped, 211 uploads needed a second try'],
    ],
    cause: 'The flow sends 100 uploads at the same time for names that sort next to each other, so the storage account answers 503 ServerBusy and asks the caller to slow down. The upload has no retry and the error handler only logs, so each refused label is dropped and the flow reports a normal end.',
    runbook: {
      quick: 'Write the skipped labels with a manual run at a low thread count, and check the store printers.',
      permanent: 'Cap the concurrency of the Parallel For Each, retry each upload with a pause longer than the Retry-After, and make a label that fails all its tries visible in the error handler. A name prefix that varies, such as a hash of the item number, spreads the writes over the index.',
      where: ['src/main/mule/label-blob-publish.xml: maxConcurrency of the parallel-foreach and the until-successful around the Put Blob', 'config-prod.yaml: label.maxConcurrency, so it can be tuned without a code change'],
      prevent: ['Load test every bulk upload with the biggest batch the business can send', 'Alert on any 503 from storage and on a count of written blobs below the count of rows read'],
    },
  },

  {
    id: 'blob-name-special-chars',
    second: {
      title: 'Names with a colon cannot be written to the returns share',
      symptom: 'The 404 errors are gone. Now a few returns a day fail when the flow writes them to the returns file share, and the blobs stay in the container.',
      error: 'FILE:ILLEGAL_PATH: Could not write returns/RMA 4412: Leeds.pdf, the path contains an illegal character',
      log: [
        ['INFO', 'return-intakeFlow: GET RMA%204412%3A%20Leeds.pdf, 200 OK, 84 KB'],
        ['ERROR', 'return-intakeFlow: FILE:ILLEGAL_PATH write returns/RMA 4412: Leeds.pdf, illegal character ":"'],
        ['INFO', 'return-intakeFlow: RMA 4412: Leeds.pdf left in returns-in'],
      ],
      causes: [
        { label: 'The flow uses the blob name as the file name, and the file share does not allow characters such as a colon in a name.', ok: true },
        { label: 'The encoding is wrong again, so the GET returns a damaged file.', ok: false },
        { label: 'The share is full.', ok: false },
        { label: 'The File Write config points to a folder that does not exist.', ok: false },
      ],
      fixWhere: 'src/main/mule/return-blob-intake.xml: the path of the File Write in return-intakeFlow',
      fix: [
        { label: 'Rename the blobs in returns-in by hand', ok: false, note: 'It needs a person every day, and the next depot that uses a colon brings the failure back.' },
        { label: 'Encode the file name for the share with encodeURIComponent too', ok: false, note: 'The share then holds names full of %3A and %20, and the finance tools cannot match them to the RMA number.' },
        { label: 'Build the share file name in DataWeave by replacing characters such as colon, star, question mark and quotes with an underscore, and keep the original blob name in the audit row', ok: true, note: 'The write is always legal, the name is still readable, and the audit row maps the share file back to the blob.' },
        { label: 'Write the returns to a blob container in place of the share', ok: false, note: 'Finance reads the share, so the files would never reach them. It also moves the problem and changes the contract.' },
      ],
      lesson: 'Encoding fixed the way to read the name. The same name then meets a second system with different rules. Each system the name passes through can have its own list of illegal characters.',
    },
    title: 'Blob names with a # or a space cannot be found',
    severity: 'P3',
    error: 'HTTP:NOT_FOUND: HTTP GET on resource /returns-in/RMA failed: not found (404), BlobNotFound: The specified blob does not exist',
    symptom: 'Most return labels are processed. A few every day fail with 404 for a blob that is plainly in the container, and the error shows a name that is cut short.',
    story:
      'Bayline Carriers uploads a PDF label for every return to the returns-in container. return-blob-intake lists the blobs and reads each one with a Get Blob request, building the path from the name. Most names look like RMA_44718.pdf. A new Bayline depot names its files like RMA #44719 (box 2).pdf. The path is joined as plain text, so the # starts a fragment, the HTTP client drops everything after it and asks for a blob called RMA.',
    app: 'return-blob-intake',
    flow: {
      name: 'return-intakeFlow',
      steps: [
        ['src', 'Scheduler + List blobs', 'returns-in, every 5 min'],
        ['get', 'HTTP Request', 'Get Blob, path built from the name by joining text'],
        ['post', 'HTTP Request', 'POST /returns on the returns portal'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler + List blobs', 'returns-in, every 5 min'],
        ['get', 'HTTP Request', 'Get Blob, every segment of the name URL encoded'],
        ['post', 'HTTP Request', 'POST /returns on the returns portal'],
      ],
    },
    failAt: 'get',
    metrics: [
      { id: 'waiting', label: 'Return labels waiting in returns-in', start: 37, broken: 1, patched: -4, fixed: -6 },
      { id: 'notfound', label: 'Get Blob calls answered 404', start: 37, broken: 1, patched: 0, fixed: 0 },
      { id: 'posted', label: 'Returns posted to the portal today', start: 640, broken: 0, patched: 3, fixed: 5 },
    ],
    logs: {
      start: [['ERROR', 'return-intakeFlow: HTTP:NOT_FOUND 404 BlobNotFound on GET /returns-in/RMA, listed name "RMA #44719 (box 2).pdf"']],
      broken: [
        ['INFO', 'return-intakeFlow: listed returns-in/RMA #447{n} (box 2).pdf, 61 KB'],
        ['ERROR', 'return-intakeFlow: HTTP:NOT_FOUND 404 BlobNotFound on GET /returns-in/RMA'],
        ['INFO', 'return-intakeFlow: RMA #447{n} (box 2).pdf left in returns-in (error propagated)'],
      ],
      patched: [['INFO', 'return-intakeFlow: RMA_447{n}.pdf (renamed by hand), 200 OK, posted to the portal']],
      fixed: [['INFO', 'return-intakeFlow: GET /returns-in/RMA%20%23447{n}%20(box%202).pdf, 200 OK, posted to the portal']],
    },
    evidence: [
      { title: 'Storage browser: returns-in', text: 'RMA_44718.pdf             58 KB   (works)\nRMA #44719 (box 2).pdf    61 KB   (404)\nRMA #44720 (box 1).pdf    60 KB   (404)\nRMA_44721.pdf             57 KB   (works)' },
      { title: 'The failing request in the log', text: 'listed name:   RMA #44719 (box 2).pdf\nrequest path: /returns-in/RMA\nThe client treats #44719 (box 2).pdf as a fragment and never sends it.' },
      { title: 'The path in return-blob-intake.xml', text: '<http:request config-ref="Blob_API" method="GET"\n    path="#[\'/returns-in/\' ++ vars.blobName]"/>' },
    ],
    guide: {
      plain: {
        happened: 'Some return labels fail with 404 Not Found, although the blobs are in the container and can be opened by hand.',
        why: 'The flow builds the web address of the blob from its name as plain text. A name with a # in it is cut at the #, so the app asks Azure for a blob called RMA, which does not exist.',
        goal: 'URL encode the blob name before it goes into the path.',
      },
      terms: [
        ['URL encoding', 'Writing special characters in a safe form inside an address. A space becomes %20 and a # becomes %23.'],
        ['Fragment', 'The part of an address after a #. The HTTP client keeps it for itself and never sends it to the server.'],
        ['encodeURIComponent', 'A function that encodes every special character of one piece of text, so it is safe inside an address.'],
        ['404 BlobNotFound', 'Azure has no blob with the name that was asked for.'],
        ['Segment', 'One part of a blob name between slashes. A slash in a blob name works like a folder.'],
      ],
      tools: [
        { id: 'store', title: 'Storage browser: the returns-in container', relevant: true, text: 'RMA_44718.pdf             58 KB   works\nRMA #44719 (box 2).pdf    61 KB   404\nRMA #44720 (box 1).pdf    60 KB   404\nRMA_44721.pdf             57 KB   works', says: 'Only the names with a # and spaces fail. Names with letters, digits and underscores work.' },
        { id: 'log', title: 'Runtime Manager: the failing request in the log', relevant: true, text: 'listed name:   RMA #44719 (box 2).pdf\nrequest path:  /returns-in/RMA\nanswer:        404 BlobNotFound', says: 'The path stops right before the #. The rest of the name was never sent.' },
        { id: 'xml', title: 'The flow file return-blob-intake.xml', relevant: true, text: 'http:request GET\n  path = \'/returns-in/\' ++ vars.blobName', says: 'The name is joined to the path as it is, with no encoding.' },
        { id: 'access', title: 'Azure Portal: access of the storage account', relevant: false, text: 'Key: valid\nAuthentication errors: 0\nOther blobs of returns-in: read without trouble', says: 'The access is good, and the other returns work. A new key would not help.' },
        { id: 'mem', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used 22%\nCPU 6%\nRestarts: 0', says: 'The worker is healthy. This is not a resource problem.' },
        { id: 'net', title: 'Network of the worker', relevant: false, text: 'DNS lookups: ok\nTimeouts: 0\nLatency to Azure: 40 ms', says: 'The network is fine. The request reaches Azure, it only names the wrong blob.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/return-blob-intake.xml in Anypoint Studio, Configuration XML tab.',
          'Add a blobPath variable that encodes each part of the name. Add: <set-variable variableName="blobPath" value="#[%dw 2.0 import encodeURIComponent from dw::core::URL output text/plain --- (vars.blobName splitBy \'/\') map encodeURIComponent($) joinBy \'/\']"/>',
          'Use vars.blobPath in the request path. Replace vars.blobName with vars.blobPath',
        ],
        template: `[[sv|]]
<http:request config-ref="Blob_API" method="GET"
    path="#['[[dir|/returns-in/]]' ++ [[var|vars.blobName]]]"/>`,
        pass: {
          sv: `<set-variable variableName="blobPath" value="#[%dw 2.0 import encodeURIComponent from dw::core::URL output text/plain --- (vars.blobName splitBy '/') map encodeURIComponent($) joinBy '/']"/>`,
          var: 'vars.blobPath',
        },
        fields: {
          sv: { accept: (v) => /variableName\s*=\s*["']blobPath["']/i.test(v) && /import\s+encodeURIComponent\s+from\s+dw::core::URL/i.test(v) && /splitBy\s*['"]\/['"]/i.test(v) && /map\s+encodeURIComponent\s*\(/i.test(v) && /joinBy\s*['"]\/['"]/i.test(v), note: 'Add a blobPath variable that encodes each part of the name.' },
          dir: { accept: (v) => /^\/returns-in\/$/i.test(v), note: 'Leave the folder alone. The blobs are in returns-in.' },
          var: { accept: (v) => /^vars\.blobPath$/.test(v), note: 'Use vars.blobPath in the request path.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'return-intakeFlow: listed returns-in/RMA #44790 (box 1).pdf, 59 KB'],
          ['ERROR', 'return-intakeFlow: HTTP:NOT_FOUND 404 BlobNotFound on GET /returns-in/RMA, the name is still cut at the #'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Rename the affected blobs in Storage Explorer to names with only letters, digits and underscores', ok: true, note: 'The flow finds the renamed blobs and the returns are posted. The Bayline depot keeps uploading names with # and spaces, so the next day brings the same 404s.', log: [['INFO', 'Storage Explorer: 37 blobs renamed to RMA_<number>_<box>.pdf'], ['INFO', 'return-intakeFlow: 37 returns posted']] },
        { label: 'Run the flow again', ok: false, note: 'The list returns the same names and the path is built the same way. Each of them is cut at the # and answered with 404 again.', log: [['ERROR', 'return-intakeFlow: HTTP:NOT_FOUND 404 BlobNotFound on GET /returns-in/RMA']] },
        { label: 'Give the storage account a new key in case the container is out of sync', ok: false, note: 'Nothing is out of sync. The blob exists and the key is valid for the other labels. The request names a blob that does not exist, so a new key cannot help.' },
      ],
      relapse: 6,
      back: [['INFO', 'return-intakeFlow: listed returns-in/RMA #44790 (box 1).pdf'], ['ERROR', 'return-intakeFlow: HTTP:NOT_FOUND 404 BlobNotFound on GET /returns-in/RMA']],
    },
    permanent: {
      file: 'src/main/mule/return-blob-intake.xml',
      where: 'Anypoint Studio: the path of the Get Blob request in return-intakeFlow',
      lang: 'xml',
      before: `<http:request config-ref="Blob_API" method="GET"
    path="#['/returns-in/' ++ vars.blobName]"/>`,
      options: [
        {
          label: 'URL encode each segment of the blob name with encodeURIComponent, and keep the slashes between segments',
          ok: true,
          note: 'encodeURIComponent turns a space into %20, # into %23 and ? into %3F, so the whole name reaches Azure as part of the path. Azure decodes it back to the real blob name. The name is cut at each / first, because a slash in a blob name is a virtual folder and must stay a slash.',
          after: `<set-variable variableName="blobPath"
    value="#[%dw 2.0
import encodeURIComponent from dw::core::URL
output text/plain
---
(vars.blobName splitBy '/') map encodeURIComponent($) joinBy '/']"/>
<http:request config-ref="Blob_API" method="GET"
    path="#['/returns-in/' ++ vars.blobPath]"/>`,
        },
        {
          label: 'Use encodeURI on the whole name',
          ok: false,
          note: 'encodeURI is made for a full URL, so it leaves the characters that have a meaning in a URL alone: # ? & and others. The space is encoded, but the # is still there and still starts a fragment.',
          after: `<set-variable variableName="blobPath"
    value="#[%dw 2.0
import encodeURI from dw::core::URL
output text/plain
---
encodeURI(vars.blobName)]"/>
<http:request config-ref="Blob_API" method="GET"
    path="#['/returns-in/' ++ vars.blobPath]"/>`,
        },
        {
          label: 'Replace # and spaces with an underscore in the name before the request',
          ok: false,
          note: 'The blob is stored as RMA #44719 (box 2).pdf. A request for RMA__44719_(box_2).pdf names a blob that does not exist, so the answer is still 404, and two different names can map to the same one.',
          after: `<set-variable variableName="blobPath"
    value="#[vars.blobName replace /[ #]/ with '_']"/>
<http:request config-ref="Blob_API" method="GET"
    path="#['/returns-in/' ++ vars.blobPath]"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'return-intakeFlow: listed returns-in/RMA #44790 (box 1).pdf, 59 KB'],
      ['DEBUG', 'return-intakeFlow: path /returns-in/RMA%20%2344790%20(box%201).pdf'],
      ['INFO', 'return-intakeFlow: GET 200 OK, 59 KB, posted to the returns portal'],
    ],
    cause: 'The flow builds the request path by joining the blob name as plain text. A # starts a fragment and a ? starts a query string, so the client sends only the part before them. Azure looks for a blob with that short name and answers 404 for a blob that exists. Names with only letters, digits and underscores worked, which hid the problem until a depot used other characters.',
    runbook: {
      quick: 'Rename the affected blobs to safe names so the intake can read them, and ask the depot to change its naming.',
      permanent: 'Encode the name before it goes into a path or a query: take each part between slashes, apply encodeURIComponent to each segment and join them again. Do the same for the x-ms-copy-source header and for any name used in a URL.',
      where: ['src/main/mule/return-blob-intake.xml: the set-variable blobPath and the path of the Get Blob request'],
      prevent: ['Add test names with a space, a #, a ?, a + and an accented letter to the test data of every blob flow', 'Never build a URL by joining text that comes from a partner'],
    },
  },

  {
    id: 'blob-archived-tier',
    second: {
      title: 'A rehydrated blob is moved back to Archive overnight',
      symptom: 'The audit report works on the day a blob is rehydrated. The next morning the same date fails with 409 again, and the rehydration starts over.',
      error: 'HTTP:CONFLICT: HTTP GET on resource /price-archive/prices_20251115.csv failed: conflict (409), BlobArchived',
      log: [
        ['INFO', 'audit-readFlow: prices_20251115.csv rehydrated to Hot, read ok at 16:10'],
        ['WARN', 'Storage lifecycle: rule archive-after-90-days moved price-archive/prices_20251115.csv to Archive at 02:00'],
        ['ERROR', 'audit-readFlow: HTTP:CONFLICT 409 BlobArchived prices_20251115.csv, next morning'],
      ],
      causes: [
        { label: 'The flow no longer asks for rehydration and reads a stale tier.', ok: false },
        { label: 'The worker reads cached properties of the blob.', ok: false },
        { label: 'The Hot tier of a rehydrated blob expires by itself after 24 hours.', ok: false },
        { label: 'The lifecycle rule counts days from the last modified date, which is far over 90 days, so it moves the rehydrated blob back to Archive the next night.', ok: true },
      ],
      fixWhere: 'The storage account: Lifecycle management, the rule archive-after-90-days, tierToArchive action',
      fix: [
        { label: 'Rehydrate to Cool in place of Hot', ok: false, note: 'The rule looks at the modified date, not the tier. A Cool blob that is older than 90 days goes back to Archive in the same way.' },
        { label: 'Delete the lifecycle rule', ok: false, note: 'Every old file stays in Hot and the storage bill rises each month for data nobody reads.' },
        { label: 'Rehydrate every blob the report needs again each morning', ok: false, note: 'Rehydration takes hours and costs per read, so the report is late every day and the bill grows.' },
        { label: 'Add daysAfterLastTierChangeGreaterThan 7 to the tierToArchive action of the rule', ok: true, note: 'A blob that was rehydrated a day ago stays out of Archive for 7 days, so a week of audit work can read it. Old blobs that nobody touches still go to Archive.' },
      ],
      lesson: 'The flow now handled the Archive tier, and that exposed the rule that sends blobs back. A fix on the reading side can be undone by a policy on the storage side, so check what the platform does after your change.',
    },
    title: 'Last year\'s price files are in the Archive tier and cannot be read',
    severity: 'P2',
    error: 'HTTP:CONFLICT: HTTP GET on resource /price-archive/prices_20251115.csv failed: conflict (409), BlobArchived: This operation is not permitted on an archived blob',
    symptom: 'The audit report for any date older than 90 days fails with 409. Recent dates work, and the files are all there in the container.',
    story:
      'To save money, Brightmart set a rule on the price-archive container that moves blobs older than 90 days to the Archive tier. Internal audit asks the audit-blob-reader API for the price file of a past date, and the flow downloads it with Get Blob. The Archive tier keeps the data offline. A read is refused until the blob is rehydrated to Hot or Cool, which takes hours, and the flow has no idea that a blob can be in that state.',
    app: 'audit-blob-reader',
    flow: {
      name: 'audit-readFlow',
      steps: [
        ['src', 'HTTP Listener', 'GET /audit/prices/{date}, from internal audit'],
        ['get', 'HTTP Request', 'Get Blob price-archive/prices_{date}.csv'],
        ['map', 'Transform Message', 'CSV to the audit JSON'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'HTTP Listener', 'GET /audit/prices/{date}, from internal audit'],
        ['props', 'HTTP Request', 'Get Blob Properties, reads x-ms-access-tier'],
        ['tier', 'HTTP Request', 'Set Blob Tier to Hot when archived, 202'],
        ['get', 'HTTP Request', 'Get Blob only when the tier is Hot or Cool'],
        ['map', 'Transform Message', 'CSV to the audit JSON'],
      ],
    },
    failAt: 'get',
    metrics: [
      { id: 'failed', label: 'Audit requests that failed with 409', start: 9, broken: 1, patched: 0, fixed: 0 },
      { id: 'rehydrating', label: 'Blobs rehydrating to Hot', start: 0, broken: 0, patched: 2, fixed: 3 },
      { id: 'answered', label: 'Audit requests answered with data', start: 14, broken: 0, patched: 1, fixed: 2 },
    ],
    logs: {
      start: [['ERROR', 'audit-readFlow: HTTP:CONFLICT 409 BlobArchived on GET /price-archive/prices_20251115.csv, This operation is not permitted on an archived blob']],
      broken: [
        ['INFO', 'audit-readFlow: audit request for prices_2025{n}.csv'],
        ['ERROR', 'audit-readFlow: HTTP:CONFLICT 409 BlobArchived, This operation is not permitted on an archived blob'],
        ['WARN', 'audit-readFlow: audit answered with a 500, the date is older than 90 days'],
      ],
      patched: [['INFO', 'az storage blob set-tier: prices_2025{n}.csv Archive to Hot, rehydrate priority High, 202 Accepted']],
      fixed: [['INFO', 'audit-readFlow: prices_2025{n}.csv is in the Archive tier, rehydration to Hot requested, audit answered 202 with Retry-After']],
    },
    evidence: [
      { title: 'Get Blob Properties of price-archive/prices_20251115.csv', text: 'x-ms-access-tier       Archive\nx-ms-archive-status    (not set)\nContent-Length         3,411,009,822\nLast-Modified          2025-11-15' },
      { title: 'Lifecycle management rule of the container', text: 'move-to-archive: blobs not modified for 90 days go to the Archive tier\nOlder than 90 days: 1,420 blobs, all offline' },
      { title: 'The read in audit-blob-reader.xml', text: '<http:request config-ref="Blob_API" method="GET"\n    path="#[\'/price-archive/prices_\' ++ attributes.uriParams.date ++ \'.csv\']"/>\n<!-- no check of the access tier before the read -->' },
    ],
    guide: {
      plain: {
        happened: 'The audit report fails for any date older than 90 days. Recent dates work, and all the files are in the container.',
        why: 'A storage rule moved old files to the Archive tier, which keeps the data offline. A read of an archived file is refused until the file is brought back, and that takes hours.',
        goal: 'Check the tier first and rehydrate an archived blob.',
      },
      terms: [
        ['Access tier', 'How a blob is stored. Hot is ready to read, Archive is the cheapest and is offline.'],
        ['Rehydration', 'Moving a blob from Archive back to Hot or Cool, so it can be read again. It takes hours.'],
        ['409 BlobArchived', 'The answer Azure gives when a read hits a blob that is still in Archive.'],
        ['Lifecycle rule', 'A storage rule that moves old blobs to a cheaper tier by itself.'],
        ['202 Accepted', 'An HTTP answer that means: request received, the work is not done yet, come back later.'],
      ],
      tools: [
        { id: 'props', title: 'Azure Portal: properties of price-archive/prices_20251115.csv', relevant: true, text: 'Access tier      Archive\nArchive status   (not set)\nContent length   3,411,009,822\nLast modified    2025-11-15', says: 'The blob is in the Archive tier and nothing is bringing it back. Reads are refused.' },
        { id: 'rule', title: 'Azure Portal: the lifecycle rule of the container', relevant: true, text: 'Rule move-to-archive\n  blobs not modified for 90 days go to Archive\nBlobs older than 90 days: 1,420, all offline', says: 'A rule made for saving money moved every old blob offline. This is why only old dates fail.' },
        { id: 'xml', title: 'The flow file audit-blob-reader.xml', relevant: true, text: 'http:listener GET /audit/prices/{date}\nhttp:request GET /price-archive/prices_{date}.csv\n(no check of the access tier)', says: 'The flow reads the blob at once and does not know a blob can be offline.' },
        { id: 'recent', title: 'A request for a recent date, tested by hand', relevant: false, text: 'GET /audit/prices/20261001\n200 OK in 6 seconds\nTier: Hot', says: 'Recent dates work, so the app, the network and the listener are healthy.' },
        { id: 'access', title: 'Blob access: the token of the app', relevant: false, text: 'Token valid until 2027-03-01\nPermissions: read, write\nAuthentication errors: 0', says: 'The token works. The answer is 409, not 403, so access is not the problem.' },
        { id: 'mem', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used 18%\nCPU 7%\nRestarts: 0', says: 'The worker is healthy and idle. A wait is not a resource problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/audit-blob-reader.xml in Anypoint Studio, Configuration XML tab.',
          'Add a HEAD request for the blob. Add: <http:request config-ref="Blob_API" method="HEAD" path="#[vars.blobPath]"/>',
          'Open a choice that tests x-ms-access-tier for Archive. Add: <choice> <when expression="#[attributes.headers.\'x-ms-access-tier\' == \'Archive\']">',
          'For Archive send a PUT with comp=tier. Add: <http:request config-ref="Blob_API" method="PUT" path="#[vars.blobPath]"> <http:query-params>#[{ comp: \'tier\' }]</http:query-params> <http:headers>#[{ \'x-ms-access-tier\': \'Hot\', \'x-ms-rehydrate-priority\': \'Standard\' }]</http:headers> </http:request>',
          'Answer rehydrating, then open otherwise around the old read. Add: <ee:transform> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/json --- { status: \'rehydrating\', retryAfterHours: 15 }]]></ee:set-payload> </ee:message> <ee:variables> <ee:set-variable variableName="httpStatus">202</ee:set-variable> </ee:variables> </ee:transform> </when> <otherwise>',
          'Close otherwise and choice. Add: </otherwise> </choice>',
        ],
        template: `<flow name="audit-readFlow">
  <http:listener config-ref="Audit_Listener" path="/audit/prices/{date}"/>
  <set-variable variableName="blobPath"
      value="#['/price-archive/prices_' ++ attributes.uriParams.date ++ '.csv']"/>
  [[head|]]
  [[when|]]
  [[tier|]]
  [[r202|]]
  <http:request config-ref="Blob_API" method="GET" path="#[vars.blobPath]"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  [[close|]]
</flow>`,
        pass: {
          head: '<http:request config-ref="Blob_API" method="HEAD" path="#[vars.blobPath]"/>',
          when: `<choice> <when expression="#[attributes.headers.'x-ms-access-tier' == 'Archive']">`,
          tier: `<http:request config-ref="Blob_API" method="PUT" path="#[vars.blobPath]"> <http:query-params>#[{ comp: 'tier' }]</http:query-params> <http:headers>#[{ 'x-ms-access-tier': 'Hot', 'x-ms-rehydrate-priority': 'Standard' }]</http:headers> </http:request>`,
          r202: `<ee:transform> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/json --- { status: 'rehydrating', retryAfterHours: 15 }]]></ee:set-payload> </ee:message> <ee:variables> <ee:set-variable variableName="httpStatus">202</ee:set-variable> </ee:variables> </ee:transform> </when> <otherwise>`,
          close: '</otherwise> </choice>',
        },
        fields: {
          head: { accept: (v) => /^<http:request/i.test(v) && /method\s*=\s*["']HEAD["']/i.test(v) && /vars\.blobPath/.test(v), note: 'Add a HEAD request for the blob.' },
          when: { accept: (v) => /<choice>/i.test(v) && /<when\b/i.test(v) && /x-ms-access-tier/i.test(v) && /==\s*['"]Archive['"]/i.test(v), note: 'Open a choice that tests x-ms-access-tier for Archive.' },
          tier: { accept: (v) => /method\s*=\s*["']PUT["']/i.test(v) && /comp\s*:\s*['"]tier['"]/i.test(v) && /x-ms-access-tier['"]?\s*:\s*['"](Hot|Cool)['"]/i.test(v), note: 'For Archive send a PUT with comp=tier.' },
          r202: { accept: (v) => /<ee:transform>/i.test(v) && /202/.test(v) && /<\/when>/i.test(v) && /<otherwise>/i.test(v), note: 'Answer rehydrating, then open otherwise around the old read.' },
          close: { accept: (v) => /^<\/otherwise>\s*<\/choice>$/i.test(v), note: 'Close otherwise and choice.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'audit-readFlow: audit request for prices_20250920.csv, access tier Archive'],
          ['ERROR', 'audit-readFlow: HTTP:CONFLICT 409 BlobArchived, the blob is still offline and nothing asked for its rehydration'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Rehydrate the files audit needs now with Set Blob Tier to Hot and priority High, and ask audit to retry in a few hours', ok: true, note: 'High priority usually finishes in under an hour for blobs under 10 GB. The files are readable and the audit report can run. The flow still calls Get Blob on an archived blob, so the next old date fails the same way.', log: [['INFO', 'az storage blob set-tier: 6 blobs Archive to Hot, rehydrate priority High'], ['INFO', 'Storage: x-ms-archive-status rehydrate-pending-to-hot']] },
        { label: 'Retry the download until it works', ok: false, note: 'Nothing starts the rehydration, so the blob stays in Archive for ever and every retry gets the same 409.', log: [['ERROR', 'audit-readFlow: HTTP:CONFLICT 409 BlobArchived, try 5 of 5']] },
        { label: 'Restart the application', ok: false, note: 'The blobs are offline in the storage account. A restart does not change their tier.', log: [['INFO', 'Application restarted'], ['ERROR', 'audit-readFlow: HTTP:CONFLICT 409 BlobArchived']] },
      ],
      relapse: 10,
      back: [['INFO', 'audit-readFlow: audit request for prices_20250920.csv'], ['ERROR', 'audit-readFlow: HTTP:CONFLICT 409 BlobArchived, the next old date fails again']],
    },
    permanent: {
      file: 'src/main/mule/audit-blob-reader.xml',
      where: 'Anypoint Studio: the start of audit-readFlow, before the Get Blob request',
      lang: 'xml',
      before: `<flow name="audit-readFlow">
  <http:listener config-ref="Audit_Listener" path="/audit/prices/{date}"/>
  <set-variable variableName="blobPath"
      value="#['/price-archive/prices_' ++ attributes.uriParams.date ++ '.csv']"/>
  <http:request config-ref="Blob_API" method="GET" path="#[vars.blobPath]"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload]]></ee:set-payload>
    </ee:message>
  </ee:transform>
</flow>`,
      options: [
        {
          label: 'Read the access tier first, request rehydration for an archived blob and answer 202 with a Retry-After',
          ok: true,
          note: 'Get Blob Properties costs almost nothing and returns x-ms-access-tier. For an archived blob the flow starts the rehydration with Set Blob Tier and tells audit to come back, so no thread waits for hours. When the tier is Hot or Cool the read goes on as before.',
          after: `<flow name="audit-readFlow">
  <http:listener config-ref="Audit_Listener" path="/audit/prices/{date}"/>
  <set-variable variableName="blobPath"
      value="#['/price-archive/prices_' ++ attributes.uriParams.date ++ '.csv']"/>
  <http:request config-ref="Blob_API" method="HEAD" path="#[vars.blobPath]"/>
  <choice>
    <when expression="#[attributes.headers.'x-ms-access-tier' == 'Archive']">
      <http:request config-ref="Blob_API" method="PUT" path="#[vars.blobPath]">
        <http:query-params>#[{ comp: 'tier' }]</http:query-params>
        <http:headers>#[{ 'x-ms-access-tier': 'Hot',
            'x-ms-rehydrate-priority': 'Standard' }]</http:headers>
      </http:request>
      <ee:transform>
        <ee:message>
          <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ status: 'rehydrating', retryAfterHours: 15 }]]></ee:set-payload>
        </ee:message>
        <ee:variables>
          <ee:set-variable variableName="httpStatus">202</ee:set-variable>
        </ee:variables>
      </ee:transform>
    </when>
    <otherwise>
      <http:request config-ref="Blob_API" method="GET" path="#[vars.blobPath]"/>
      <ee:transform>
        <ee:message>
          <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload]]></ee:set-payload>
        </ee:message>
      </ee:transform>
    </otherwise>
  </choice>
</flow>`,
        },
        {
          label: 'Wrap the Get Blob in Until Successful for 24 hours',
          ok: false,
          note: 'A blob in Archive is never read, however long the flow waits, because nothing asks for the rehydration. The caller of the API times out, and each waiting request holds a thread for 24 hours.',
          after: `<flow name="audit-readFlow">
  <http:listener config-ref="Audit_Listener" path="/audit/prices/{date}"/>
  <set-variable variableName="blobPath"
      value="#['/price-archive/prices_' ++ attributes.uriParams.date ++ '.csv']"/>
  <until-successful maxRetries="1440" millisBetweenRetries="60000">
    <http:request config-ref="Blob_API" method="GET" path="#[vars.blobPath]"/>
  </until-successful>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload]]></ee:set-payload>
    </ee:message>
  </ee:transform>
</flow>`,
        },
        {
          label: 'Call Set Blob Tier and read the blob in the same flow',
          ok: false,
          note: 'Set Blob Tier answers 202 at once, but the rehydration runs in the background for up to 15 hours at Standard priority. The Get Blob that follows still finds the blob archived and fails with the same 409.',
          after: `<flow name="audit-readFlow">
  <http:listener config-ref="Audit_Listener" path="/audit/prices/{date}"/>
  <set-variable variableName="blobPath"
      value="#['/price-archive/prices_' ++ attributes.uriParams.date ++ '.csv']"/>
  <http:request config-ref="Blob_API" method="PUT" path="#[vars.blobPath]">
    <http:query-params>#[{ comp: 'tier' }]</http:query-params>
    <http:headers>#[{ 'x-ms-access-tier': 'Hot' }]</http:headers>
  </http:request>
  <http:request config-ref="Blob_API" method="GET" path="#[vars.blobPath]"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload]]></ee:set-payload>
    </ee:message>
  </ee:transform>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'audit-readFlow: audit request for prices_20250920.csv, access tier Archive'],
      ['INFO', 'audit-readFlow: Set Blob Tier to Hot, 202 Accepted, x-ms-archive-status rehydrate-pending-to-hot'],
      ['INFO', 'audit-readFlow: audit answered 202, retry after 15 hours. The next request reads the Hot blob and answers 200'],
    ],
    cause: 'A lifecycle rule moved old blobs to the Archive tier, where the data is offline. Get Blob on an archived blob is refused with 409 BlobArchived until the blob is rehydrated to Hot or Cool, which takes hours. The flow never looked at the access tier and never asked for a rehydration, so every old date fails.',
    runbook: {
      quick: 'Rehydrate the blobs audit needs with Set Blob Tier at High priority, and run the audit report when they are online.',
      permanent: 'Read the access tier with Get Blob Properties before the read. For an archived blob, request the rehydration, answer the caller with 202 and a Retry-After, and let a later request read the Hot blob. Never hold a thread for the hours it takes.',
      where: ['src/main/mule/audit-blob-reader.xml: the HEAD request, the choice on x-ms-access-tier and the Set Blob Tier request of audit-readFlow'],
      prevent: ['Tell every team that reads a container which tiers its lifecycle rules use and how long a rehydration takes', 'Alert on any 409 BlobArchived from a flow'],
    },
  },

  {
    id: 'blob-lost-update',
    second: {
      title: 'Retries on 412 pile up when many depots save at 22:00',
      symptom: 'No change is lost now, but at 22:00 when 40 depot managers save together, saves get slow and some fail. The storage account shows thousands of 412 answers.',
      error: 'MULE:RETRY_EXHAUSTED: cutoff-updateFlow gave up on depot D31 after 3 tries, 412 ConditionNotMet',
      log: [
        ['INFO', 'cutoff-updateFlow: 22:00:03 depot D17 saved on try 2'],
        ['WARN', 'cutoff-updateFlow: depot D31, 412 ConditionNotMet, try 3 of 3, no pause between tries'],
        ['ERROR', 'cutoff-updateFlow: MULE:RETRY_EXHAUSTED depot D31 not saved after 3 tries'],
        ['INFO', 'Storage account: 2,140 answers of 412 between 22:00 and 22:02'],
      ],
      causes: [
        { label: 'The flow keeps an old ETag in a cache and uses it again on each try.', ok: false },
        { label: 'The storage account throttles the app with 503 answers.', ok: false },
        { label: 'Forty writers save the same blob at the same moment, and their retries run at once with no pause, so they collide again until the tries run out.', ok: true },
        { label: 'If-Match is not supported on Put Blob.', ok: false },
      ],
      fixWhere: 'src/main/mule/depot-blob-config.xml: the retry around the read, edit and write of cutoff-updateFlow',
      fix: [
        { label: 'Retry a 412 with a random pause of 50 to 500 ms between tries, up to 10 tries, and tell the manager about a conflict only after that', ok: true, note: 'The pause differs for each writer, so they stop colliding in step and one after another gets through. Ten tries cover a crowd of forty.' },
        { label: 'Raise maxRetries to 100 with no pause', ok: false, note: 'The writers still collide in step, and 100 tries each multiply the 412 answers and the load on the account.' },
        { label: 'Take an infinite lease on the blob for each update', ok: false, note: 'It brings back the stuck lease of an earlier incident. One crashed save locks every depot.' },
        { label: 'Drop the If-Match header again', ok: false, note: 'The 412 answers stop and the lost updates return, with no error anywhere.' },
      ],
      lesson: 'If-Match made a lost update visible as a 412, and the retry made it safe for two writers. With forty, a retry in step collides again. Add a random pause to any retry that many callers run at the same time.',
    },
    title: 'Two writers update the same JSON blob and one change is lost',
    severity: 'P2',
    error: 'No error: both writes returned 201 Created, and the cut-off time of one depot was overwritten with its old value',
    symptom: 'A depot manager changed the cut-off time of a depot at 22:00. By the next morning the old time was back, and nothing in either log shows an error.',
    story:
      'Bayline Carriers keeps the daily cut-off time of each depot in one JSON blob, config/depot-cutoffs.json. depot-blob-config has two flows that edit it: one for the depot managers\' web form and one that syncs the times from the Bayline planning system at 22:00. Each flow reads the whole blob, changes its part and writes the whole blob back. Yesterday both ran in the same 3 seconds. The sync read the blob first and wrote it last, so it wrote back the old value of the manager\'s depot.',
    app: 'depot-blob-config',
    flow: {
      name: 'cutoff-updateFlow',
      steps: [
        ['src', 'HTTP Listener', 'PUT /depots/{id}/cutoff, from the manager\'s form'],
        ['get', 'HTTP Request', 'Get Blob config/depot-cutoffs.json'],
        ['edit', 'Transform Message', 'change one depot in the JSON'],
        ['put', 'HTTP Request', 'Put Blob, the whole JSON, no condition'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'HTTP Listener', 'PUT /depots/{id}/cutoff, from the manager\'s form'],
        ['get', 'HTTP Request', 'Get Blob, keeps the ETag'],
        ['edit', 'Transform Message', 'change one depot in the JSON'],
        ['put', 'HTTP Request', 'Put Blob with If-Match, whole read and write retried on 412'],
      ],
    },
    failAt: 'put',
    metrics: [
      { id: 'wrong', label: 'Depots with a cut-off time that was overwritten', start: 3, broken: 0.25, patched: -0.5, fixed: -0.75 },
      { id: 'conflicts', label: 'Writes refused as out of date (412)', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
      { id: 'tickets', label: 'Depot tickets: cut-off time reset', start: 5, broken: 0.25, patched: -0.5, fixed: -1 },
    ],
    logs: {
      start: [
        ['INFO', 'cutoff-updateFlow: depot D-114 cut-off set to 19:30, 201 Created'],
        ['INFO', 'plan-syncFlow: 62 depots written to config/depot-cutoffs.json, 201 Created, D-114 back to 18:00'],
      ],
      broken: [
        ['INFO', 'cutoff-updateFlow: read config/depot-cutoffs.json, ETag 0x8DC41A{n}'],
        ['INFO', 'plan-syncFlow: read config/depot-cutoffs.json, the same ETag'],
        ['WARN', 'plan-syncFlow: wrote the whole blob after cutoff-updateFlow, the change of D-114 is gone'],
      ],
      patched: [['INFO', 'depot-blob-config: D-114 corrected by hand to 19:30, 201 Created']],
      fixed: [['INFO', 'cutoff-updateFlow: depot D-{n}, Put Blob with If-Match, 201 Created']],
    },
    evidence: [
      { title: 'Storage account: activity of config/depot-cutoffs.json', text: '22:00:01 GET  ETag 0x8DC41A0   cutoff-updateFlow\n22:00:02 GET  ETag 0x8DC41A0   plan-syncFlow\n22:00:03 PUT  201  new ETag 0x8DC41A1   cutoff-updateFlow, D-114 = 19:30\n22:00:04 PUT  201  new ETag 0x8DC41A2   plan-syncFlow, D-114 = 18:00' },
      { title: 'The write in depot-blob-config.xml and in depot-blob-config.xml', text: '<http:request config-ref="Blob_API" method="PUT" path="/config/depot-cutoffs.json">\n  <http:headers>#[{ \'x-ms-blob-type\': \'BlockBlob\' }]</http:headers>\n</http:request>\n<!-- no If-Match, the last write wins -->' },
      { title: 'Version history of the blob', text: 'v41  22:00:04  plan-syncFlow    62 depots, D-114 18:00\nv40  22:00:03  cutoff-updateFlow   62 depots, D-114 19:30' },
    ],
    guide: {
      plain: {
        happened: 'A depot manager changed a cut-off time at 22:00, and the next morning the old time was back. No log shows an error.',
        why: 'Two flows read the same blob, change their own part, and write the whole blob back with no condition. The one that writes last wins, and the other change is lost.',
        goal: 'Refuse a write when the blob changed since the read, and try again.',
      },
      terms: [
        ['Lost update', 'Two writers change the same data, and one of them silently erases the change of the other.'],
        ['ETag', 'A tag that Azure changes every time a blob is written. It identifies one version of the blob.'],
        ['If-Match', 'A header that says: write only if the blob still has this ETag.'],
        ['412 ConditionNotMet', 'The answer Azure gives when the condition of a write is false. Nothing is written.'],
        ['Optimistic concurrency', 'Write without a lock, check at write time that nobody changed the data, and try again if somebody did.'],
      ],
      tools: [
        { id: 'activity', title: 'Azure Portal: activity of config/depot-cutoffs.json', relevant: true, text: '22:00:01 GET  ETag 0x8DC41A0  cutoff-updateFlow\n22:00:02 GET  ETag 0x8DC41A0  plan-syncFlow\n22:00:03 PUT  201 new ETag 0x8DC41A1  cutoff-updateFlow\n22:00:04 PUT  201 new ETag 0x8DC41A2  plan-syncFlow', says: 'Both flows read the same version. Both writes were accepted, and the second one replaced the first.' },
        { id: 'versions', title: 'Azure Portal: the version history of the blob', relevant: true, text: 'v41  22:00:04  plan-syncFlow       62 depots, D-114 18:00\nv40  22:00:03  cutoff-updateFlow   62 depots, D-114 19:30', says: 'The manager value 19:30 was saved in v40, then v41 wrote the old 18:00 over it.' },
        { id: 'xml', title: 'The write in depot-blob-config.xml', relevant: true, text: 'http:request PUT /config/depot-cutoffs.json\n  headers: x-ms-blob-type: BlockBlob\n  (no If-Match, the last write wins)', says: 'Neither flow puts a condition on its write, so Azure accepts every write.' },
        { id: 'log', title: 'Runtime Manager: the logs of both flows', relevant: false, text: '22:00:03 INFO cutoff-updateFlow: PUT 201 Created\n22:00:04 INFO plan-syncFlow: PUT 201 Created\nErrors last night: 0', says: 'Both flows look healthy. That is why nobody saw the problem.' },
        { id: 'access', title: 'Blob access: the token of the apps', relevant: false, text: 'Token valid until 2027-03-15\nPermissions: read, write\nAuthentication errors: 0', says: 'The writes are allowed. Access is not the problem.' },
        { id: 'net', title: 'Network of the workers', relevant: false, text: 'DNS lookups: ok\nTimeouts: 0\nLatency to Azure: 38 ms', says: 'The network is fine. Both requests arrived and were answered.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/depot-blob-config.xml in Anypoint Studio, Configuration XML tab.',
          'Open an until-successful before the read. Add: <until-successful maxRetries="5" millisBetweenRetries="500">',
          'Save the etag header of the read. Add: <set-variable variableName="etag" value="#[attributes.headers.etag]"/>',
          'Send If-Match with vars.etag on the write. Add: , \'If-Match\': vars.etag',
          'Close the until-successful after the write. Add: </until-successful>',
        ],
        template: `[[open|]]
<http:request config-ref="Blob_API" method="GET"
    path="/config/depot-cutoffs.json"/>
[[etag|]]
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload update { case d at .depots[?($.id == vars.depotId)] -> d update { case .cutoff -> vars.newCutoff } }]]></ee:set-payload>
  </ee:message>
</ee:transform>
<http:request config-ref="Blob_API" method="PUT"
    path="/config/depot-cutoffs.json">
  <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob'[[ifm|]] }]</http:headers>
</http:request>
[[close|]]`,
        pass: {
          open: '<until-successful maxRetries="5" millisBetweenRetries="500">',
          etag: `<set-variable variableName="etag" value="#[attributes.headers.etag]"/>`,
          ifm: `, 'If-Match': vars.etag`,
          close: '</until-successful>',
        },
        fields: {
          open: { accept: (v) => /^<until-successful\b/i.test(v) && /maxRetries\s*=\s*["']\s*([2-9]|10)\s*["']/i.test(v), note: 'Open an until-successful before the read.' },
          etag: { accept: (v) => /<set-variable/i.test(v) && /variableName\s*=\s*["']etag["']/i.test(v) && /attributes\.headers\.['"]?etag['"]?/i.test(v), note: 'Save the etag header of the read.' },
          ifm: { accept: (v) => /['"]If-Match['"]\s*:\s*vars\.etag/i.test(v), note: 'Send If-Match with vars.etag on the write.' },
          close: { accept: (v) => /^<\/until-successful>$/i.test(v), note: 'Close the until-successful after the write.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'cutoff-updateFlow: Put Blob config/depot-cutoffs.json, 201 Created'],
          ['WARN', 'plan-syncFlow: Put Blob, 201 Created, the cut-off of D-114 was overwritten with its old value'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Restore version 40 of the blob for D-114 and ask the depot managers to check their times', ok: true, note: 'D-114 shows 19:30 again. Both flows still write without a condition, so the next time they overlap the later write wins again and a change is lost.', log: [['INFO', 'Blob version 40 compared with 41: D-114 corrected to 19:30'], ['INFO', 'depot-blob-config: 3 depots corrected by hand']] },
        { label: 'Move the sync from 22:00 to 22:05', ok: false, note: 'The two flows are at a different minute, but a manager can save a change at any time. The chance of an overlap is smaller and still real, and nobody sees it when it happens.', log: [['INFO', 'plan-syncFlow: schedule 22:05']] },
        { label: 'Restart the application', ok: false, note: 'It changes nothing. The flows still read and write the whole blob with no check, so the next overlap loses a change in the same way.', log: [['INFO', 'Application restarted']] },
      ],
      relapse: 9,
      back: [['INFO', 'plan-syncFlow: 62 depots written, 201 Created, 2 seconds after cutoff-updateFlow'], ['WARN', 'depot-blob-config: the change of D-087 is lost, two writers again']],
    },
    permanent: {
      file: 'src/main/mule/depot-blob-config.xml',
      where: 'Anypoint Studio: the Get Blob, the transform and the Put Blob of cutoff-updateFlow (and the same steps in plan-syncFlow)',
      lang: 'xml',
      before: `<http:request config-ref="Blob_API" method="GET"
    path="/config/depot-cutoffs.json"/>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload update { case d at .depots[?($.id == vars.depotId)] -> d update { case .cutoff -> vars.newCutoff } }]]></ee:set-payload>
  </ee:message>
</ee:transform>
<http:request config-ref="Blob_API" method="PUT"
    path="/config/depot-cutoffs.json">
  <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
</http:request>`,
      options: [
        {
          label: 'Keep the ETag from the read, write with If-Match, and repeat the read and the edit when Azure answers 412',
          ok: true,
          note: 'If-Match tells Azure to write only when the blob still has the ETag that was read. If the other flow wrote in between, Azure answers 412 ConditionNotMet and writes nothing. Until Successful then runs the whole read, edit and write again on the new content, so both changes end up in the blob. This is optimistic concurrency, and it works across workers and across the two apps.',
          after: `<until-successful maxRetries="5" millisBetweenRetries="500">
  <http:request config-ref="Blob_API" method="GET"
      path="/config/depot-cutoffs.json"/>
  <set-variable variableName="etag" value="#[attributes.headers.etag]"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload update { case d at .depots[?($.id == vars.depotId)] -> d update { case .cutoff -> vars.newCutoff } }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <http:request config-ref="Blob_API" method="PUT"
      path="/config/depot-cutoffs.json">
    <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob',
        'If-Match': vars.etag }]</http:headers>
  </http:request>
</until-successful>`,
        },
        {
          label: 'Write with If-None-Match: *',
          ok: false,
          note: 'If-None-Match with * means write only when the blob does not exist yet. The blob always exists, so every write is refused with 412 and no cut-off time can ever be changed.',
          after: `<http:request config-ref="Blob_API" method="GET"
    path="/config/depot-cutoffs.json"/>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload update { case d at .depots[?($.id == vars.depotId)] -> d update { case .cutoff -> vars.newCutoff } }]]></ee:set-payload>
  </ee:message>
</ee:transform>
<http:request config-ref="Blob_API" method="PUT"
    path="/config/depot-cutoffs.json">
  <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob',
      'If-None-Match': '*' }]</http:headers>
</http:request>`,
        },
        {
          label: 'Guard the read, the edit and the write with a lock in an object store',
          ok: false,
          note: 'The lock is kept by the app that owns the store. The sync runs in another app and a second worker has its own store, so none of them see the lock. A lock that is never released after a crash would also block every update.',
          after: `<os:store key="depot-cutoffs-lock" objectStore="Lock_Store"
    failIfPresent="true">
  <os:value>#[now()]</os:value>
</os:store>
<http:request config-ref="Blob_API" method="GET"
    path="/config/depot-cutoffs.json"/>
<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload update { case d at .depots[?($.id == vars.depotId)] -> d update { case .cutoff -> vars.newCutoff } }]]></ee:set-payload>
  </ee:message>
</ee:transform>
<http:request config-ref="Blob_API" method="PUT"
    path="/config/depot-cutoffs.json">
  <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
</http:request>
<os:remove key="depot-cutoffs-lock" objectStore="Lock_Store"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'cutoff-updateFlow: read config/depot-cutoffs.json, ETag 0x8DC41A0, D-114 set to 19:30'],
      ['WARN', 'cutoff-updateFlow: Put Blob with If-Match 0x8DC41A0, 412 ConditionNotMet, plan-syncFlow wrote first'],
      ['INFO', 'cutoff-updateFlow: read again, ETag 0x8DC41A2, D-114 set to 19:30, Put Blob with If-Match, 201 Created'],
    ],
    cause: 'Both flows read the whole blob, change one part and write the whole blob back with no condition. Azure accepts every write, so the one that lands last replaces the other, and the change of the first writer is lost. Both writes return 201, so no log shows an error.',
    runbook: {
      quick: 'Compare the blob versions, put the lost values back by hand and ask the depot managers to check their times.',
      permanent: 'Use optimistic concurrency: keep the ETag from the read, send it in If-Match on the write, and on a 412 read the blob again, repeat the edit and write once more. Use it in every flow that edits the blob. For data that changes often, keep one blob per depot.',
      where: ['src/main/mule/depot-blob-config.xml: the until-successful around the get, the edit and the put', 'The storage account: blob versioning on, so a lost change can be found'],
      prevent: ['Never write a shared blob without a condition when two flows can edit it', 'Alert on a 412 count that keeps rising, which means the writers overlap too often for one blob']
    },
  },
]
