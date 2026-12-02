// SFTP failures: what goes wrong in a Mule flow that reads vendor files from an SFTP server, and the change to the
// flow or the configuration that stops it for good.
//
// The shape of a failure (every system file uses it, scripts/check-failure-sim.js checks it):
//   id, title, severity (P1, P2 or P3), error (the Mule error type or message you see), symptom (one line for the list)
//   story      what the integration does and what happened tonight
//   app        the Mule application
//   flow       { name, steps: [[id, processor, detail]], handler: [processor, detail] | null, after?, handlerAfter? }
//              after (same shape as steps) and handlerAfter show the flow once the permanent fix is in, when the fix
//              adds or changes a step or the error handler
//   failAt     the id of the step that fails while broken
//   metrics    [{ id, label, start, broken, patched, fixed, max?, retest? }]: the counter and how much it moves each
//              tick in each mode; retest moves it once when the trouble comes back after the fix
//   logs       { start?, broken, patched, fixed, deployed? }: console lines [level, text]; {n} is a running number
//   evidence   [{ title, text }]: what you can look at: the server, a table, the properties
//   quick      { options: [{ label, ok, note, log? }], relapse?: ticks, back?: lines }: fixes to recover tonight
//   permanent  { file, where, lang, before, options: [{ label, ok, note, after }] }: the change that stops it for good
//   retest     lines printed when the same trouble comes back after the fix and is now handled
//   cause, runbook { quick, permanent, where: [], prevent: [] }

const CONN = `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload"/>
</sftp:config>`

export default [
  {
    id: 'sftp-partial-file',
    title: 'Half-written file picked up',
    severity: 'P2',
    error: 'No error: the flow succeeds with part of the file',
    symptom: 'Orders go missing. The flow ran without errors, but the file it loaded was only half there.',
    story:
      'Brightmart uploads orders_YYYYMMDD.csv (about 40 MB) to /upload every night. orders-sftp-intake polls every 30 seconds, loads the orders into ORDERS_STG and moves the file to /archive. Tonight the upload was slow. The finance team says 2,140 of 5,000 orders are missing, and the flow log shows no error.',
    app: 'orders-sftp-intake',
    flow: {
      name: 'orders-intakeFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload, *.csv, every 30 s'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'ORDERS_STG'],
        ['move', 'SFTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'expected', label: 'Orders in the vendor file', start: 5000, broken: 0, patched: 0, fixed: 0 },
      { id: 'loaded', label: 'Orders loaded to ORDERS_STG', start: 2860, broken: 0, patched: 120, fixed: 0, max: 5000 },
      { id: 'missing', label: 'Orders missing', start: 2140, broken: 0, patched: -120, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'orders-intakeFlow: new file /upload/orders_20261103.csv, size 23.1 MB'],
        ['INFO', 'orders-intakeFlow: 2860 rows read, bulk insert into ORDERS_STG done'],
        ['INFO', 'orders-intakeFlow: moved /upload/orders_20261103.csv to /archive'],
        ['WARN', 'Vendor SFTP: upload of orders_20261103.csv failed, file no longer in /upload (vendor upload log)'],
      ],
      broken: [
        ['INFO', 'orders-intakeFlow: poll /upload, 0 files'],
        ['INFO', 'orders-intakeFlow: poll /upload, 0 files'],
      ],
      patched: [['INFO', 'orders-intakeFlow: reloading orders_20261103.csv, rows {n} to 120 more inserted']],
      fixed: [['INFO', 'orders-intakeFlow: poll /upload, 0 files ready']],
    },
    evidence: [
      { title: 'Vendor upload log', text: '01:58:02 STOR /upload/orders_20261103.csv started\n01:58:30 client 10.40.2.7: 23.1 MB written\n01:58:31 file renamed by client 10.8.0.14 (Mule) to /archive/orders_20261103.csv\n01:58:32 STOR /upload/orders_20261103.csv failed: No such file' },
      { title: 'SELECT COUNT(*) FROM ORDERS_STG WHERE batch_date = \'2026-11-03\'', text: 'COUNT(*)\n--------\n    2860' },
      { title: 'The listener in orders-intake.xml', text: '<sftp:listener config-ref="Vendor_SFTP" directory="/upload"\n    moveToDirectory="/archive">\n  <scheduling-strategy><fixed-frequency frequency="30000"/></scheduling-strategy>\n  <sftp:matcher filenamePattern="*.csv"/>\n</sftp:listener>' },
    ],
    quick: {
      options: [
        { label: 'Ask Brightmart to upload the full file again, then copy it from /archive back to /upload once it is complete', ok: true, note: 'The complete file is loaded again. The insert must skip the 2,860 rows already in the table (MERGE on order_id), or you clean the batch first.', log: [['INFO', 'Vendor: orders_20261103.csv uploaded again, 40.2 MB, complete'], ['INFO', 'orders-intakeFlow: new file /upload/orders_20261103.csv, size 40.2 MB']] },
        { label: 'Restart the application', ok: false, note: 'The file is already in /archive. A restart polls an empty /upload and loads nothing.', log: [['INFO', 'Application restarted'], ['INFO', 'orders-intakeFlow: poll /upload, 0 files']] },
        { label: 'Change the poll from 30 seconds to 5 minutes', ok: false, note: 'A longer poll makes it less likely, not impossible, and tonight\'s missing orders are still missing.' },
      ],
    },
    permanent: {
      file: 'src/main/mule/orders-intake.xml',
      where: 'Anypoint Studio: the SFTP listener of orders-intakeFlow',
      lang: 'xml',
      before: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <sftp:matcher filenamePattern="*.csv"/>
</sftp:listener>`,
      options: [
        {
          label: 'Wait until the file size stops changing before reading it',
          ok: true,
          note: 'sizeCheckWaitTime makes the listener check the size twice, 10 seconds apart, and skip the file while it still grows. With the vendor writing to .tmp and renaming at the end, a half file is never picked.',
          after: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    moveToDirectory="/archive"
    timeBetweenSizeCheck="10" timeBetweenSizeCheckUnit="SECONDS">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <!-- the vendor writes orders.csv.tmp and renames it when done -->
  <sftp:matcher filenamePattern="*.csv" notUpdatedInTheLast="60"
      timeUnit="SECONDS"/>
</sftp:listener>`,
        },
        {
          label: 'Add a try scope with retry around the bulk insert',
          ok: false,
          note: 'Nothing failed. The insert worked on what it got. The problem is that the file was read before it was complete.',
          after: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <sftp:matcher filenamePattern="*.csv"/>
</sftp:listener>
<until-successful maxRetries="3">
  <db:bulk-insert config-ref="Staging_DB"/>
</until-successful>`,
        },
        {
          label: 'Set autoDelete="true" in place of moveToDirectory',
          ok: false,
          note: 'Deleting the file in place of moving it reads it as early, and you lose the copy in /archive that you need to reload.',
          after: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    autoDelete="true">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <sftp:matcher filenamePattern="*.csv"/>
</sftp:listener>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Vendor: STOR /upload/orders_20261104.csv started (slow line)'],
      ['DEBUG', 'orders-intakeFlow: orders_20261104.csv size 12.4 MB then 19.8 MB, still growing, skipped'],
      ['DEBUG', 'orders-intakeFlow: orders_20261104.csv not updated in the last 60 s, size stable at 40.6 MB'],
      ['INFO', 'orders-intakeFlow: 5000 rows read, bulk insert into ORDERS_STG done, file moved to /archive'],
    ],
    cause: 'The listener picks every *.csv as soon as it sees it. A large upload is visible on the server while it is still being written, so a poll in the middle of the upload reads part of the file, loads it with no error and moves it away.',
    runbook: {
      quick: 'Get the complete file from the vendor, put it back in /upload and reload. Make the load idempotent (MERGE on order_id) or remove the partial batch first, so the first 2,860 orders are not loaded twice.',
      permanent: 'Only read a file that is finished: a size check (timeBetweenSizeCheck), a matcher that skips files changed in the last minute (notUpdatedInTheLast), and ask the vendor to upload as .tmp and rename at the end, or to send a .done trigger file.',
      where: ['src/main/mule/orders-intake.xml: the sftp:listener of orders-intakeFlow', 'The interface agreement with the vendor: the upload and rename convention'],
      prevent: ['Compare the row count with a control total (trailer row or a .ctl file) before the move to /archive', 'Alert when a nightly file is much smaller than the average of the last 7 days'],
    },
  },

  {
    id: 'sftp-poison-file',
    title: 'One bad file blocks every poll',
    severity: 'P2',
    error: 'MULE:EXPRESSION: Unable to parse "12,50" as Number at row 318',
    symptom: 'The same file fails every 30 seconds and the error count climbs. The vendor files behind it wait.',
    story:
      'orders-sftp-intake reads each CSV from /upload. At 02:00 a file arrived with a price written as 12,50. The transform fails, On Error Propagate rolls back, and the file stays in /upload. Every poll picks it again.',
    app: 'orders-sftp-intake',
    flow: {
      name: 'orders-intakeFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload, *.csv'],
        ['read', 'Transform Message', 'CSV to Java, price as Number'],
        ['db', 'Database Bulk insert', 'ORDERS_STG'],
        ['move', 'SFTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY: logs and fails'],
      handlerAfter: ['On Error Continue', 'data errors: move to /error and alert'],
    },
    failAt: 'read',
    metrics: [
      { id: 'waiting', label: 'Files waiting in /upload', start: 1, broken: 0.25, patched: -0.5, fixed: -0.5 },
      { id: 'errors', label: 'Errors in the log', start: 1, broken: 1, patched: 0, fixed: 0 },
      { id: 'parked', label: 'Files in /error', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [['ERROR', 'orders-intakeFlow: MULE:EXPRESSION Unable to parse "12,50" as Number, orders_0200.csv row 318']],
      broken: [
        ['ERROR', 'orders-intakeFlow: MULE:EXPRESSION Unable to parse "12,50" as Number, orders_0200.csv row 318'],
        ['INFO', 'orders-intakeFlow: orders_0200.csv left in /upload (error propagated)'],
      ],
      patched: [['INFO', 'orders-intakeFlow: orders_0230.csv, rows read, inserted, moved to /archive']],
      fixed: [['INFO', 'orders-intakeFlow: orders_{n}.csv, rows read, inserted, moved to /archive']],
    },
    evidence: [
      { title: 'ls -l /upload', text: '-rw-r--r-- 1 pelican  812044 Nov  3 02:00 orders_0200.csv\n-rw-r--r-- 1 pelican  790113 Nov  3 02:30 orders_0230.csv' },
      { title: 'orders_0200.csv, row 318', text: 'order_id,sku,qty,price\nPW-77120,SKU-4471,2,12,50' },
      { title: 'The error handler in orders-intake.xml', text: '<error-handler>\n  <on-error-propagate type="ANY">\n    <logger level="ERROR" message="#[error.description]"/>\n  </on-error-propagate>\n</error-handler>' },
    ],
    quick: {
      options: [
        { label: 'Move orders_0200.csv from /upload to /error by hand and tell the vendor', ok: true, note: 'The next poll no longer sees the bad file, so the files behind it are loaded. Send the file back to Brightmart to correct row 318.', log: [['INFO', 'sftp> rename /upload/orders_0200.csv /error/orders_0200.csv']] },
        { label: 'Restart the application', ok: false, note: 'The file is still in /upload. The first poll after the restart fails on it again.', log: [['INFO', 'Application restarted'], ['ERROR', 'orders-intakeFlow: MULE:EXPRESSION Unable to parse "12,50" as Number, orders_0200.csv row 318']] },
        { label: 'Fix row 318 in the file on the server', ok: false, note: 'Never change vendor data on the server by hand: the file no longer matches what the vendor sent, and there is no record of who changed it.' },
      ],
      relapse: 8,
      back: [['ERROR', 'orders-intakeFlow: MULE:EXPRESSION Unable to parse "8,99" as Number, orders_0300.csv row 41'], ['WARN', 'A new bad file blocks the polls again: the flow still has no place to put a file it cannot read.']],
    },
    permanent: {
      file: 'src/main/mule/orders-intake.xml',
      where: 'Anypoint Studio: the error handler of orders-intakeFlow',
      lang: 'xml',
      before: `<error-handler>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#[error.description]"/>
  </on-error-propagate>
</error-handler>`,
      options: [
        {
          label: 'Park the bad file in /error, alert, and continue',
          ok: true,
          note: 'On Error Continue for a data error ends the event cleanly, so the listener does not retry it. The file moves to /error with the reason, and support gets one mail per file, not one per poll. A connectivity error still propagates, so a real outage is retried.',
          after: `<error-handler>
  <on-error-continue type="MULE:EXPRESSION, DB:QUERY_EXECUTION">
    <sftp:move config-ref="Vendor_SFTP"
        sourcePath="#[attributes.path]"
        targetPath="/error" overwrite="true"/>
    <flow-ref name="send-file-rejected-alert"/>
  </on-error-continue>
  <on-error-propagate type="SFTP:CONNECTIVITY">
    <logger level="ERROR" message="#[error.description]"/>
  </on-error-propagate>
</error-handler>`,
        },
        {
          label: 'Change On Error Propagate to On Error Continue, with nothing else',
          ok: false,
          note: 'The poll stops failing, but the file stays in /upload. The listener sees it again on the next poll and it is never moved, loaded or reported.',
          after: `<error-handler>
  <on-error-continue type="ANY">
    <logger level="ERROR" message="#[error.description]"/>
  </on-error-continue>
</error-handler>`,
        },
        {
          label: 'Wrap the transform in until-successful with 5 retries',
          ok: false,
          note: 'A data error is the same on every try. Retrying it 5 times only makes the log longer.',
          after: `<until-successful maxRetries="5" millisBetweenRetries="2000">
  <ee:transform doc:name="CSV to Java"/>
</until-successful>
<error-handler>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#[error.description]"/>
  </on-error-propagate>
</error-handler>`,
        },
      ],
    },
    retest: [
      ['ERROR', 'orders-intakeFlow: MULE:EXPRESSION Unable to parse "8,99" as Number, orders_0300.csv row 41'],
      ['INFO', 'orders-intakeFlow: orders_0300.csv moved to /error, alert sent to integration-support'],
      ['INFO', 'orders-intakeFlow: orders_0330.csv, rows read, inserted, moved to /archive'],
    ],
    cause: 'On Error Propagate fails the event, so the SFTP listener leaves the file where it is. The file is still new to the listener, so every poll picks it again, fails again, and the files behind it wait. A data error never fixes itself, so the flow needs a place to park it.',
    runbook: {
      quick: 'Move the bad file to /error by hand and send it back to the vendor. The other files then flow.',
      permanent: 'Handle the errors by type in the error handler: data errors (MULE:EXPRESSION, a validation error) go to On Error Continue, which moves the file to /error and sends one alert. Connectivity errors still propagate so they are retried.',
      where: ['src/main/mule/orders-intake.xml: the error-handler of orders-intakeFlow', 'A send-file-rejected-alert flow (mail or ServiceNow incident) in a common error library'],
      prevent: ['Validate the file structure first (row count, types) and reject the whole file before any insert', 'Alert when a file stays in /upload longer than two poll cycles'],
    },
  },

  {
    id: 'sftp-no-reconnect',
    title: 'Server restart stops the polling',
    severity: 'P1',
    error: 'SFTP:CONNECTIVITY: Connection reset, listener stopped',
    symptom: 'The vendor rebooted their SFTP server. Mule stopped polling and files pile up until someone restarts the app.',
    story:
      'At 01:40 Brightmart patched and rebooted their SFTP server. Since then orders-sftp-intake does nothing: no errors, no polls. Files keep arriving in /upload.',
    app: 'orders-sftp-intake',
    flow: {
      name: 'orders-intakeFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', 'Vendor_SFTP, no reconnection'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'ORDERS_STG'],
        ['move', 'SFTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'waiting', label: 'Files waiting in /upload', start: 4, broken: 0.5, patched: -1, fixed: -1 },
      { id: 'polls', label: 'Polls in the last 5 minutes', start: 0, broken: 0, patched: 10, fixed: 10, max: 10 },
    ],
    logs: {
      start: [
        ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Connection reset by peer'],
        ['ERROR', 'Message source of flow orders-intakeFlow stopped: the connection failed and no reconnection strategy is set'],
      ],
      broken: [],
      patched: [['INFO', 'orders-intakeFlow: poll /upload, orders_{n}.csv loaded and moved']],
      fixed: [['INFO', 'orders-intakeFlow: poll /upload, orders_{n}.csv loaded and moved']],
      deployed: [['INFO', 'Vendor_SFTP: connection established']],
    },
    evidence: [
      { title: 'Runtime Manager: orders-sftp-intake', text: 'Status: Running\nLast log line: 01:40:12 Message source of flow orders-intakeFlow stopped' },
      { title: 'The connection in global.xml', text: CONN },
    ],
    quick: {
      options: [
        { label: 'Restart orders-sftp-intake in Runtime Manager', ok: true, note: 'The restart opens a new connection and starts the listener. It works until the next time the server drops the connection.', log: [['INFO', 'Application restarted'], ['INFO', 'Vendor_SFTP: connection established']] },
        { label: 'Ask the vendor to restart their SFTP server again', ok: false, note: 'Their server is up. The Mule listener is the one that stopped and will not start by itself.' },
        { label: 'Copy the files to /archive so they are not lost', ok: false, note: 'They were not lost: they wait in /upload. Moving them by hand means they are never loaded.' },
      ],
      relapse: 10,
      back: [['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Connection timed out (vendor firewall failover)'], ['ERROR', 'Message source of flow orders-intakeFlow stopped: no reconnection strategy is set']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Vendor_SFTP connector configuration, Advanced tab',
      lang: 'xml',
      before: CONN,
      options: [
        {
          label: 'Reconnect forever, every 30 seconds',
          ok: true,
          note: 'A reconnection strategy on the connection makes the listener retry on its own while the server is away, and start polling again as soon as it is back. Forever is right for a source: there is no caller waiting for an answer.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload">
    <reconnection>
      <reconnect-forever frequency="30000"/>
    </reconnection>
  </sftp:connection>
</sftp:config>`,
        },
        {
          label: 'Reconnect 3 times, 2 seconds apart',
          ok: false,
          note: 'A server reboot takes minutes. Three tries in 6 seconds all fail and the listener stops all the same.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload">
    <reconnection>
      <reconnect count="3" frequency="2000"/>
    </reconnection>
  </sftp:connection>
</sftp:config>`,
        },
        {
          label: 'Raise connectionTimeout to 120 seconds',
          ok: false,
          note: 'A longer timeout waits longer for one connection. When the server is down that one try still fails, and with no reconnection the listener stops.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload" connectionTimeout="120"/>
</sftp:config>`,
        },
      ],
    },
    retest: [
      ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Connection reset by peer (vendor reboot)'],
      ['WARN', 'Vendor_SFTP: reconnecting in 30000 ms, attempt 1'],
      ['WARN', 'Vendor_SFTP: reconnecting in 30000 ms, attempt 2'],
      ['INFO', 'Vendor_SFTP: reconnected, orders-intakeFlow polling again'],
    ],
    cause: 'The SFTP connection has no reconnection strategy. When the server dropped the connection, the listener failed once and Mule stopped the message source. The app still shows Running, so nothing alerted.',
    runbook: {
      quick: 'Restart the application, or stop and start the flow, once the server is up.',
      permanent: 'Add <reconnection><reconnect-forever frequency="30000"/></reconnection> to the SFTP connection. Sources need reconnect-forever; an operation in a request flow gets a count instead.',
      where: ['src/main/mule/global.xml: sftp:connection of Vendor_SFTP', 'Or in Studio: the connector configuration, Advanced tab, Reconnection'],
      prevent: ['Alert when no file is processed in the expected window (a heartbeat, not only an error alert)', 'Put the reconnection strategy in the project template so every connector has one'],
    },
  },

  {
    id: 'sftp-large-file-oom',
    title: 'Large file runs the worker out of memory',
    severity: 'P1',
    error: 'java.lang.OutOfMemoryError: Java heap space',
    symptom: 'A 900 MB month-end file crashes the app. It restarts, picks the same file and crashes again.',
    story:
      'Brightmart sends a stock file every night of about 20 MB. Tonight is month end and the file is 900 MB. orders-sftp-intake runs on 1 vCore. The app restarted 4 times in 20 minutes.',
    app: 'stock-sftp-intake',
    flow: {
      name: 'stock-intakeFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload/stock_*.csv'],
        ['read', 'Transform Message', 'output application/java (whole file)'],
        ['each', 'For Each', 'every row'],
        ['db', 'Database Insert', 'STOCK_STG, one row at a time'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'SFTP On New or Updated File', '/upload/stock_*.csv, streaming'],
        ['read', 'Transform Message', 'CSV streaming, deferred'],
        ['each', 'For Each', 'batchSize 1000'],
        ['db', 'Database Bulk insert', 'STOCK_STG, 1000 rows a call'],
      ],
    },
    failAt: 'read',
    metrics: [
      { id: 'heap', label: 'Heap used (%)', start: 97, broken: 0, patched: -10, fixed: -12, max: 100 },
      { id: 'restarts', label: 'App restarts', start: 4, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'rows', label: 'Stock rows loaded (thousands)', start: 0, broken: 0, patched: 20, fixed: 180, max: 6200 },
    ],
    logs: {
      start: [['ERROR', 'java.lang.OutOfMemoryError: Java heap space at org.mule.weave.v2.module.csv.reader'], ['WARN', 'Worker restarted by CloudHub: out of memory']],
      broken: [
        ['INFO', 'stock-intakeFlow: new file /upload/stock_20261031.csv, size 902.4 MB'],
        ['WARN', 'GC overhead: 94% of time in garbage collection'],
        ['ERROR', 'java.lang.OutOfMemoryError: Java heap space'],
        ['WARN', 'Worker restarted by CloudHub: out of memory'],
      ],
      patched: [['INFO', 'stock-intakeFlow: stock_{n}.csv, daily file loaded']],
      fixed: [['INFO', 'stock-intakeFlow: stock_20261031.csv, 180000 more rows inserted (bulk, 1000 a call)']],
    },
    evidence: [
      { title: 'ls -l /upload', text: '-rw-r--r-- 1 pelican 946235188 Oct 31 23:55 stock_20261031.csv\n-rw-r--r-- 1 pelican  21044180 Nov  1 23:55 stock_20261101.csv' },
      { title: 'Runtime Manager: memory', text: 'Worker size 1 vCore, heap 1.5 GB\nHeap used before each crash: 99%' },
      { title: 'The transform in stock-intake.xml', text: '%dw 2.0\noutput application/java\n---\npayload map { sku: $.sku, store: $.store, qty: $.qty as Number }' },
    ],
    quick: {
      options: [
        { label: 'Move the big file to /hold so the daily files flow, then load it at a quiet time on a bigger worker', ok: true, note: 'The app stops crashing and the daily files go through. The month-end file is still not loaded, and next month it crashes again.', log: [['INFO', 'sftp> rename /upload/stock_20261031.csv /hold/stock_20261031.csv'], ['INFO', 'Application started, heap 31%']] },
        { label: 'Raise the worker to 4 vCores', ok: false, note: 'It may get through this file, at four times the cost, and fails on a bigger one. Memory use still grows with the file.', log: [['INFO', 'Scaling stock-sftp-intake to 4 vCores'], ['WARN', 'Heap used 88% and growing']] },
        { label: 'Restart the application', ok: false, note: 'The file is still in /upload. The first poll reads it again and the app runs out of memory again.', log: [['ERROR', 'java.lang.OutOfMemoryError: Java heap space']] },
      ],
      relapse: 10,
      back: [['INFO', 'stock-intakeFlow: new file /upload/stock_20261130.csv, size 911.0 MB'], ['ERROR', 'java.lang.OutOfMemoryError: Java heap space'], ['WARN', 'The next month-end file crashes the app again.']],
    },
    permanent: {
      file: 'src/main/mule/stock-intake.xml',
      where: 'Anypoint Studio: the listener, the transform and the insert of stock-intakeFlow',
      lang: 'xml',
      before: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    outputMimeType="application/csv"/>
<ee:transform>
  <ee:set-payload>%dw 2.0
output application/java
---
payload map { sku: $.sku, store: $.store, qty: $.qty as Number }
  </ee:set-payload>
</ee:transform>
<foreach>
  <db:insert config-ref="Staging_DB">
    <db:sql>INSERT INTO STOCK_STG VALUES (:sku, :store, :qty)</db:sql>
  </db:insert>
</foreach>`,
      options: [
        {
          label: 'Stream the file and insert in blocks of 1,000',
          ok: true,
          note: 'streaming=true lets DataWeave read the CSV row by row, deferred passes the stream on without building the whole list, and For Each with batchSize 1000 sends a bulk insert per block. Memory stays flat whatever the file size.',
          after: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    outputMimeType="application/csv; streaming=true"/>
<ee:transform>
  <ee:set-payload>%dw 2.0
output application/java deferred=true
---
payload map { sku: $.sku, store: $.store, qty: $.qty as Number }
  </ee:set-payload>
</ee:transform>
<foreach batchSize="1000">
  <db:bulk-insert config-ref="Staging_DB">
    <db:sql>INSERT INTO STOCK_STG VALUES (:sku, :store, :qty)</db:sql>
  </db:bulk-insert>
</foreach>`,
        },
        {
          label: 'Use a non-repeatable stream on the listener only',
          ok: false,
          note: 'The listener streams, but output application/java still builds the whole list in memory, so the transform runs out of heap as before.',
          after: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    outputMimeType="application/csv">
  <non-repeatable-stream/>
</sftp:listener>
<ee:transform>
  <ee:set-payload>%dw 2.0
output application/java
---
payload map { sku: $.sku, store: $.store, qty: $.qty as Number }
  </ee:set-payload>
</ee:transform>
<foreach>
  <db:insert config-ref="Staging_DB">
    <db:sql>INSERT INTO STOCK_STG VALUES (:sku, :store, :qty)</db:sql>
  </db:insert>
</foreach>`,
        },
        {
          label: 'Raise the heap with -Xmx in the runtime properties',
          ok: false,
          note: 'CloudHub sets the heap from the worker size, and a bigger heap only moves the limit. The design still holds the whole file in memory.',
          after: `<!-- Runtime Manager > Properties: wrapper.java.maxmemory=3072 -->
<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    outputMimeType="application/csv"/>
<ee:transform>
  <ee:set-payload>%dw 2.0
output application/java
---
payload map { sku: $.sku, store: $.store, qty: $.qty as Number }
  </ee:set-payload>
</ee:transform>
<foreach>
  <db:insert config-ref="Staging_DB">
    <db:sql>INSERT INTO STOCK_STG VALUES (:sku, :store, :qty)</db:sql>
  </db:insert>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'stock-intakeFlow: new file /upload/stock_20261130.csv, size 911.0 MB'],
      ['INFO', 'stock-intakeFlow: streaming, heap 38%, 1000 rows a bulk insert'],
      ['INFO', 'stock-intakeFlow: stock_20261130.csv done, 6.1 million rows in 9 minutes, heap never above 45%'],
    ],
    cause: 'The flow reads the whole file into one Java list (output application/java), then inserts one row per database call. Memory use grows with the file size, so the month-end file is more than the 1 vCore heap can hold. The crash leaves the file in /upload, so the app crashes again on restart.',
    runbook: {
      quick: 'Move the large file aside (/hold) so the daily files flow, and load it later on its own.',
      permanent: 'Stream end to end: streaming=true on the CSV reader, deferred=true on the transform output, For Each with batchSize, and Bulk insert in place of a row-at-a-time insert. For very large files use a Batch Job with a block size.',
      where: ['src/main/mule/stock-intake.xml: outputMimeType of the listener, the transform header, the foreach and the insert'],
      prevent: ['Test with a file 10 times the normal size before go-live', 'Alert on heap above 85% and on repeated restarts in Anypoint Monitoring'],
    },
  },

  {
    id: 'sftp-duplicate-files',
    title: 'The same file is loaded twice',
    severity: 'P2',
    error: 'DB:QUERY_EXECUTION: ORA-00001 unique constraint (PK_INVOICE) violated',
    symptom: 'After a scale-out to 2 replicas, each invoice file is read by both and half the inserts fail on the primary key.',
    story:
      'invoice-sftp-intake was scaled from 1 to 2 replicas last week for the month-end volume. Since then each invoice file shows up twice in the log, and the second load fails with ORA-00001. On Friday one file was loaded twice into a table without a key.',
    app: 'invoice-sftp-intake',
    flow: {
      name: 'invoice-intakeFlow',
      steps: [
        ['src', 'Scheduler + SFTP List', 'every 60 s, on each replica'],
        ['each', 'For Each', 'every file listed'],
        ['read', 'SFTP Read', 'the invoice file'],
        ['db', 'Database Insert', 'INVOICES'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'SFTP On New or Updated File', 'primary node only, moves to /archive'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['idem', 'Idempotent Message Validator', 'key: file name + size'],
        ['db', 'Database Insert', 'INVOICES'],
      ],
    },
    failAt: 'db',
    metrics: [
      { id: 'files', label: 'Invoice files received', start: 12, broken: 0.5, patched: 0.5, fixed: 0.5 },
      { id: 'dupes', label: 'Duplicate loads', start: 12, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'errors', label: 'ORA-00001 errors', start: 12, broken: 0.5, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [['INFO', 'replica-0 invoice-intakeFlow: listed 1 file, reading inv_{n}.csv'], ['INFO', 'replica-1 invoice-intakeFlow: listed 1 file, reading inv_{n}.csv']],
      broken: [
        ['INFO', 'replica-0 invoice-intakeFlow: inv_{n}.csv inserted, 84 invoices'],
        ['ERROR', 'replica-1 invoice-intakeFlow: DB:QUERY_EXECUTION ORA-00001 unique constraint (FIN.PK_INVOICE) violated'],
      ],
      patched: [['INFO', 'replica-0 invoice-intakeFlow: inv_{n}.csv inserted, 84 invoices']],
      fixed: [['INFO', 'invoice-intakeFlow (primary): inv_{n}.csv inserted and moved to /archive']],
    },
    evidence: [
      { title: 'Runtime Manager: invoice-sftp-intake', text: 'Replicas: 2 (cluster mode on)\nreplica-0 Running\nreplica-1 Running' },
      { title: 'The flow in invoice-intake.xml', text: '<scheduler>\n  <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>\n</scheduler>\n<sftp:list config-ref="Vendor_SFTP" directoryPath="/invoices"/>\n<foreach>\n  <sftp:read path="#[payload.attributes.path]"/>\n  <db:insert .../>\n</foreach>' },
    ],
    quick: {
      options: [
        { label: 'Scale invoice-sftp-intake back to 1 replica', ok: true, note: 'Only one replica lists the folder, so each file is read once. You lose the extra capacity you scaled for, and the flow still never moves a file, so a restart reads everything again.', log: [['INFO', 'Scaling invoice-sftp-intake to 1 replica']] },
        { label: 'Drop the primary key on INVOICES so the inserts stop failing', ok: false, note: 'The errors stop and every invoice is booked twice. The key is the only thing that caught the problem.' },
        { label: 'Raise the scheduler to every 5 minutes', ok: false, note: 'Both replicas still run the scheduler and list the same files. They only collide less often.' },
      ],
      relapse: 10,
      back: [['WARN', 'Month-end volume: scaled to 2 replicas again'], ['ERROR', 'replica-1 invoice-intakeFlow: DB:QUERY_EXECUTION ORA-00001 unique constraint (FIN.PK_INVOICE) violated']],
    },
    permanent: {
      file: 'src/main/mule/invoice-intake.xml',
      where: 'Anypoint Studio: the source of invoice-intakeFlow',
      lang: 'xml',
      before: `<flow name="invoice-intakeFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="60000"/>
    </scheduling-strategy>
  </scheduler>
  <sftp:list config-ref="Vendor_SFTP" directoryPath="/invoices"/>
  <foreach>
    <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
    <db:insert config-ref="Finance_DB">...</db:insert>
  </foreach>
</flow>`,
      options: [
        {
          label: 'Use the SFTP listener (primary node only), move each file, and add an idempotent check',
          ok: true,
          note: 'The SFTP listener runs on the primary node only in a cluster, and moving the file to /archive means it is never listed again. The idempotent validator on file name and size stops a second load even after a failover.',
          after: `<flow name="invoice-intakeFlow">
  <sftp:listener config-ref="Vendor_SFTP" directory="/invoices"
      moveToDirectory="/archive" primaryNodeOnly="true">
    <scheduling-strategy>
      <fixed-frequency frequency="60000"/>
    </scheduling-strategy>
  </sftp:listener>
  <idempotent-message-validator
      idExpression="#[attributes.fileName ++ '-' ++ attributes.size]"
      objectStore="processed-files"/>
  <db:insert config-ref="Finance_DB">...</db:insert>
</flow>`,
        },
        {
          label: 'Set disallowConcurrentExecution on the scheduler',
          ok: false,
          note: 'That stops one replica from overlapping itself. The two replicas each have their own scheduler and still both list the folder.',
          after: `<flow name="invoice-intakeFlow">
  <scheduler disallowConcurrentExecution="true">
    <scheduling-strategy>
      <fixed-frequency frequency="60000"/>
    </scheduling-strategy>
  </scheduler>
  <sftp:list config-ref="Vendor_SFTP" directoryPath="/invoices"/>
  <foreach>
    <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
    <db:insert config-ref="Finance_DB">...</db:insert>
  </foreach>
</flow>`,
        },
        {
          label: 'Catch ORA-00001 in On Error Continue and ignore it',
          ok: false,
          note: 'The log goes quiet, but both replicas still read every file and any table without a key is loaded twice.',
          after: `<flow name="invoice-intakeFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="60000"/>
    </scheduling-strategy>
  </scheduler>
  <sftp:list config-ref="Vendor_SFTP" directoryPath="/invoices"/>
  <foreach>
    <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
    <db:insert config-ref="Finance_DB">...</db:insert>
  </foreach>
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION"/>
  </error-handler>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Month-end volume: scaled to 2 replicas'],
      ['INFO', 'invoice-intakeFlow (primary, replica-0): inv_{n}.csv inserted and moved to /archive'],
      ['DEBUG', 'replica-1: SFTP listener idle (not the primary node)'],
    ],
    cause: 'The flow uses a Scheduler with SFTP List. A scheduler runs on every replica, so with 2 replicas both list the same folder and read the same files. The files are never moved, so nothing marks a file as done.',
    runbook: {
      quick: 'Scale back to one replica, and clean any duplicate rows in tables without a key.',
      permanent: 'Use the SFTP listener with primaryNodeOnly and moveToDirectory, so one node reads each file once and moves it. Add an idempotent message validator on file name and size, backed by a persistent object store.',
      where: ['src/main/mule/invoice-intake.xml: the source of invoice-intakeFlow', 'An object store named processed-files (persistent) for the idempotent check'],
      prevent: ['Every file flow moves or deletes the file it read', 'A unique key on the target table on the business key (invoice number)'],
    },
  },

  {
    id: 'sftp-too-many-sessions',
    title: 'Vendor allows 2 sessions, Mule opens 10',
    severity: 'P3',
    error: 'SFTP:CONNECTIVITY: Too many authentication failures / server refused session (limit 2)',
    symptom: 'At busy times a third of the file moves fail with a session error, and the retries hide most of it.',
    story:
      'Brightmart\'s SFTP server allows 2 sessions per user. The flow lists /upload and then reads and moves 30 small files in a parallel For Each. At 02:00 a third of the moves fail with a session refused error.',
    app: 'orders-sftp-intake',
    flow: {
      name: 'orders-intakeFlow',
      steps: [
        ['src', 'Scheduler', 'every 60 s'],
        ['list', 'SFTP List', '/upload'],
        ['each', 'Parallel For Each', 'no maxConcurrency'],
        ['read', 'SFTP Read and Move', 'one session each'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'read',
    metrics: [
      { id: 'sessions', label: 'Open SFTP sessions', start: 10, broken: 0, patched: -4, fixed: -8, max: 10 },
      { id: 'refused', label: 'Sessions refused', start: 9, broken: 2, patched: 0, fixed: 0 },
      { id: 'done', label: 'Files moved', start: 21, broken: 1, patched: 2, fixed: 3 },
    ],
    logs: {
      start: [['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Server refused session: maximum sessions (2) for user svc-mule']],
      broken: [
        ['ERROR', 'orders-intakeFlow: SFTP:CONNECTIVITY session refused, orders_{n}.csv not moved'],
        ['INFO', 'orders-intakeFlow: orders_{n}.csv read and moved'],
      ],
      patched: [['INFO', 'orders-intakeFlow: orders_{n}.csv read and moved']],
      fixed: [['INFO', 'orders-intakeFlow: orders_{n}.csv read and moved (2 sessions in use)']],
    },
    evidence: [
      { title: 'Vendor server log', text: 'MaxSessions 2\n02:00:03 svc-mule: session 3 refused\n02:00:03 svc-mule: session 4 refused' },
      { title: 'The connection in global.xml', text: CONN },
    ],
    quick: {
      options: [
        { label: 'Ask Brightmart to raise the limit to 10 sessions for tonight', ok: true, note: 'The moves succeed tonight. Their security team will put the limit back, and a vendor limit is theirs to set.', log: [['INFO', 'Vendor: MaxSessions raised to 10 for user svc-mule (temporary)']] },
        { label: 'Add reconnect-forever to the connection', ok: false, note: 'Reconnection retries a lost connection. A refused session is refused again on the retry while the others are still open, and the flow slows down.' },
        { label: 'Restart the application', ok: false, note: 'The next poll opens 10 sessions again.' },
      ],
      relapse: 8,
      back: [['INFO', 'Vendor: MaxSessions back to 2'], ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Server refused session: maximum sessions (2)']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Vendor_SFTP connection (pooling profile) and the Parallel For Each',
      lang: 'xml',
      before: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload"/>
</sftp:config>

<parallel-foreach collection="#[payload]">
  <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
</parallel-foreach>`,
      options: [
        {
          label: 'Pool at most 2 connections and cap the parallel loop at 2',
          ok: true,
          note: 'A pooling profile with maxActive 2 keeps Mule inside the vendor limit, and exhaustedAction WHEN_EXHAUSTED_WAIT makes the third move wait for a free session in place of failing. maxConcurrency 2 matches the loop to the pool.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload">
    <pooling-profile maxActive="2" maxIdle="2"
        exhaustedAction="WHEN_EXHAUSTED_WAIT" maxWait="60000"/>
  </sftp:connection>
</sftp:config>

<parallel-foreach collection="#[payload]" maxConcurrency="2">
  <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
</parallel-foreach>`,
        },
        {
          label: 'Replace Parallel For Each with For Each',
          ok: false,
          note: 'One file at a time stays inside the limit, but the scheduler of the next minute can start while this run still holds a session, and nothing in the connection stops a third one.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload"/>
</sftp:config>

<foreach collection="#[payload]">
  <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
</foreach>`,
        },
        {
          label: 'Wrap the read in until-successful with 10 retries',
          ok: false,
          note: 'The retries hammer a server that already said no, and each retry can take a session another file needs.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload"/>
</sftp:config>

<parallel-foreach collection="#[payload]">
  <until-successful maxRetries="10" millisBetweenRetries="1000">
    <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
  </until-successful>
</parallel-foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'orders-intakeFlow: 42 files listed in /upload (busy night)'],
      ['DEBUG', 'Vendor_SFTP: pool exhausted (2 of 2 active), waiting for a free session'],
      ['INFO', 'orders-intakeFlow: all 42 files read and moved, 0 sessions refused'],
    ],
    cause: 'The connector opens a new session for every concurrent operation, and the Parallel For Each has no limit, so a busy poll opens up to 10 sessions. The vendor server allows 2 and refuses the rest.',
    runbook: {
      quick: 'Ask the vendor for a temporary higher session limit, or run fewer files per poll by hand.',
      permanent: 'Add a pooling profile to the SFTP connection with maxActive equal to the vendor limit and exhaustedAction WHEN_EXHAUSTED_WAIT, and set maxConcurrency on the Parallel For Each to the same number.',
      where: ['src/main/mule/global.xml: pooling-profile in the sftp:connection', 'src/main/mule/orders-intake.xml: maxConcurrency on parallel-foreach'],
      prevent: ['Record the session limit of every vendor server in the interface agreement', 'Put pool sizes in properties (sftp.maxSessions) so each environment matches its server'],
    },
  },
]
