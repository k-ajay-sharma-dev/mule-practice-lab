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
      { title: 'The listener in orders-sftp-intake.xml', text: '<sftp:listener config-ref="Vendor_SFTP" directory="/upload"\n    moveToDirectory="/archive">\n  <scheduling-strategy><fixed-frequency frequency="30000"/></scheduling-strategy>\n  <sftp:matcher filenamePattern="*.csv"/>\n</sftp:listener>' },
    ],
    guide: {
      plain: {
        happened: 'About 2,140 of 5,000 orders never arrived, and the flow shows no error.',
        why: 'The vendor was still uploading the file when the app picked it up. The app read the part that was there, loaded it and moved the file away, so the rest of the upload had nowhere to go.',
        goal: 'Change the sftp:listener so it reads a file only after the file stops growing.',
      },
      terms: [
        ['Poll', 'The app looks in the folder on a timer. Here it looks every 30 seconds.'],
        ['Partial file', 'A file that is still being uploaded, so only the first part of it exists.'],
        ['Size check', 'The listener reads the size of the file twice, a few seconds apart, and waits if it grew.'],
        ['Archive', 'The folder where the app moves a file after it has loaded it.'],
        ['Staging table', 'A holding table in the database where loaded rows wait for the next step.'],
      ],
      tools: [
        { id: 'vendor', title: 'Vendor SFTP server: the upload log', relevant: true, text: '01:58:02 upload of orders_20261103.csv started by 10.40.2.7\n01:58:30 23.1 MB received so far\n01:58:31 file moved out of /upload by 10.8.0.14\n01:58:32 upload failed: the file no longer exists', says: 'The file was moved away at 01:58:31, while the vendor was still writing it. The address 10.8.0.14 is the Mule worker.' },
        { id: 'stg', title: 'Database: ORDERS_STG for 2026-11-03', relevant: true, text: 'Rows loaded for batch_date 2026-11-03: 2860\nRows Finance expects for that night: 5000\nMissing: 2140', says: 'The table holds only part of the night. The load itself worked, it was fed a half file.' },
        { id: 'xml', title: 'The listener in orders-sftp-intake.xml', relevant: true, text: 'sftp:listener  directory="/upload"  moveToDirectory="/archive"\nscheduling     every 30000 ms\nsftp:matcher   filenamePattern="*.csv"\n(no size check, no file age check)', says: 'The listener takes any .csv it can see. Nothing makes it wait for a file that is still growing.' },
        { id: 'rm', title: 'Runtime Manager: orders-sftp-intake', relevant: false, text: 'Status: Running\nRestarts in the last 24 hours: 0\nErrors in the last 24 hours: 0', says: 'The app is healthy and logs no error. This is why nobody saw the problem.' },
        { id: 'net', title: 'Connection test from the worker', relevant: false, text: 'Connect to sftp.brightmart.example:22: ok, 38 ms\nLogin as svc-mule: ok\nList /upload: ok', says: 'The connection and the account work. This is not an access problem.' },
        { id: 'db', title: 'Database server health', relevant: false, text: 'ORDERS_STG: no locks, no failed inserts\nBulk insert of 2860 rows: 4 s, committed', says: 'The database took every row it was given. The rows were missing before they reached it.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'On sftp:listener add timeBetweenSizeCheck="10" and timeBetweenSizeCheckUnit="SECONDS", and keep moveToDirectory="/archive". Replace moveToDirectory="/archive"> with moveToDirectory="/archive" timeBetweenSizeCheck="10" timeBetweenSizeCheckUnit="SECONDS">',
          'On sftp:matcher add notUpdatedInTheLast="60" and timeUnit="SECONDS". Replace <sftp:matcher filenamePattern="*.csv"/> with <!-- the vendor writes orders.csv.tmp and renames it when done --> <sftp:matcher filenamePattern="*.csv" notUpdatedInTheLast="60" timeUnit="SECONDS"/>',
        ],
        template: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    [[attrs|moveToDirectory="/archive">]]
  <scheduling-strategy>
    <fixed-frequency frequency="[[freq|30000]]"/>
  </scheduling-strategy>
  [[matcher|<sftp:matcher filenamePattern="*.csv"/>]]
</sftp:listener>`,
        pass: {
          attrs: 'moveToDirectory="/archive" timeBetweenSizeCheck="10" timeBetweenSizeCheckUnit="SECONDS">',
          matcher: '<!-- the vendor writes orders.csv.tmp and renames it when done --> <sftp:matcher filenamePattern="*.csv" notUpdatedInTheLast="60" timeUnit="SECONDS"/>',
        },
        fields: {
          attrs: { accept: (v) => { const n = v.match(/timeBetweenSizeCheck\s*=\s*["'](\d+)["']/i); const u = v.match(/timeBetweenSizeCheckUnit\s*=\s*["'](\w+)["']/i); if (!n || !u || !/moveToDirectory\s*=\s*["']\/archive["']/i.test(v) || !/>$/.test(v)) return false; const s = Number(n[1]) * ({ SECONDS: 1, MINUTES: 60 }[u[1].toUpperCase()] ?? 0); return s >= 5 && s <= 300 }, note: 'On sftp:listener add timeBetweenSizeCheck="10" and timeBetweenSizeCheckUnit="SECONDS", and keep moveToDirectory="/archive".' },
          freq: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 5000 && Number(v) <= 3600000, note: 'The poll time must stay between 5 seconds and 1 hour.' },
          matcher: { accept: (v) => { const n = v.match(/notUpdatedInTheLast\s*=\s*["'](\d+)["']/i); const u = v.match(/timeUnit\s*=\s*["'](\w+)["']/i); if (!n || !u || !/^(<!--.*-->\s*)?<sftp:matcher\b/i.test(v) || !/filenamePattern\s*=\s*["']\*\.csv["']/i.test(v) || !/\/>$/.test(v)) return false; return Number(n[1]) * ({ SECONDS: 1, MINUTES: 60 }[u[1].toUpperCase()] ?? 0) >= 30 }, note: 'On sftp:matcher add notUpdatedInTheLast="60" and timeUnit="SECONDS".' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'orders-intakeFlow: new file /upload/orders_20261104.csv, size 12.4 MB'],
          ['ERROR', 'orders-intakeFlow: orders_20261104.csv read while the upload was still running, 2,140 orders short again'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Brightmart to upload the full file again, then copy it from /archive back to /upload once it is complete', ok: true, note: 'The complete file is loaded again. The insert must skip the 2,860 rows already in the table (MERGE on order_id), or you clean the batch first.', log: [['INFO', 'Vendor: orders_20261103.csv uploaded again, 40.2 MB, complete'], ['INFO', 'orders-intakeFlow: new file /upload/orders_20261103.csv, size 40.2 MB']] },
        { label: 'Restart the application', ok: false, note: 'The file is already in /archive. A restart polls an empty /upload and loads nothing.', log: [['INFO', 'Application restarted'], ['INFO', 'orders-intakeFlow: poll /upload, 0 files']] },
        { label: 'Change the poll from 30 seconds to 5 minutes', ok: false, note: 'A longer poll makes it less likely, not impossible, and tonight\'s missing orders are still missing.' },
      ],
    },
    permanent: {
      file: 'src/main/mule/orders-sftp-intake.xml',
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
      where: ['src/main/mule/orders-sftp-intake.xml: the sftp:listener of orders-intakeFlow', 'The interface agreement with the vendor: the upload and rename convention'],
      prevent: ['Compare the row count with a control total (trailer row or a .ctl file) before the move to /archive', 'Alert when a nightly file is much smaller than the average of the last 7 days'],
    },
    second: {
      title: 'The full reload doubles the orders already loaded',
      symptom: 'The complete file now loads, but Finance sees 7,860 orders for a night with 5,000. The 2,860 rows from the half file are still in the table.',
      error: 'No error: ORDERS_STG holds 7,860 rows for a file of 5,000',
      log: [
        ['INFO', 'orders-intakeFlow: orders_20261103.csv size stable at 40.2 MB, picked once'],
        ['INFO', 'orders-intakeFlow: 5000 rows read, bulk insert into ORDERS_STG done, 5000 rows inserted'],
        ['WARN', 'Reconciliation: ORDERS_STG batch_date 2026-11-03 has 7860 rows, the file control total is 5000'],
      ],
      causes: [
        { label: 'The size check lets the listener pick the file twice, so every row is inserted twice.', ok: false },
        { label: 'The vendor uploaded the same file two times.', ok: false },
        { label: 'The bulk insert is a plain INSERT with no key on order_id, so the 2,860 rows from the half file stay and the full file adds 5,000 more.', ok: true },
        { label: 'The Transform Message reads the CSV header as data and adds extra rows.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-sftp-intake.xml: the insert of orders-intakeFlow, and a unique index on ORDERS_STG(order_id)',
      fix: [
        { label: 'Delete every row of ORDERS_STG at the start of each run', ok: false, note: 'It removes the duplicates, and also every row of other batches that were not yet moved on. A failed run then loses data.', log: [['WARN', 'orders-intakeFlow: ORDERS_STG emptied, 9,140 rows of other batches removed']] },
        { label: 'Add an Idempotent Message Validator on the file name', ok: false, note: 'The name orders_20261103.csv was already seen by the half load, so the validator rejects the complete reload and the 2,140 missing orders stay missing.', log: [['ERROR', 'orders-intakeFlow: VALIDATION:DUPLICATE_MESSAGE orders_20261103.csv already processed']] },
        { label: 'Raise timeBetweenSizeCheck to 30 seconds', ok: false, note: 'Waiting longer changes when the file is read. It does nothing for rows that are already in the table.', log: [['INFO', 'orders-intakeFlow: size check 30 s, 5000 rows inserted, ORDERS_STG still 7860']] },
        { label: 'Load with a MERGE on order_id and add a unique index on order_id', ok: true, note: 'A row that exists is updated and a new row is inserted, so the same file can be loaded twice with the same result. The unique index makes the database refuse a plain duplicate from any other flow.', log: [['INFO', 'orders-intakeFlow: MERGE on order_id, 2860 rows updated, 2140 rows inserted']] },
      ],
      deployed: [['INFO', 'orders-intakeFlow: MERGE on order_id live, unique index UX_ORDERS_STG_ORDER_ID created']],
      lesson: 'The size check made the complete file load, and the complete file met the rows the half file had left behind. When a fix lets a file be loaded again, check that the load gives the same result when it runs twice on the same rows.',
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
      patched: [['INFO', 'orders-intakeFlow: orders_0202.csv, rows read, inserted, moved to /archive']],
      fixed: [['INFO', 'orders-intakeFlow: orders_{n}.csv, rows read, inserted, moved to /archive']],
    },
    evidence: [
      { title: 'ls -l /upload', text: '-rw-r--r-- 1 brightmart  812044 Nov  3 02:00 orders_0200.csv\n-rw-r--r-- 1 brightmart  790113 Nov  3 02:30 orders_0202.csv' },
      { title: 'orders_0200.csv, row 318', text: 'order_id,sku,qty,price\nPW-77120,SKU-4471,2,12,50' },
      { title: 'The error handler in orders-sftp-intake.xml', text: '<error-handler>\n  <on-error-propagate type="ANY">\n    <logger level="ERROR" message="#[error.description]"/>\n  </on-error-propagate>\n</error-handler>' },
    ],
    guide: {
      plain: {
        happened: 'The app fails on the same file every 30 seconds, and the files that arrived after it are not loaded.',
        why: 'One price in the file is written as 12,50 with a comma, so the app cannot read it as a number. The error is passed on, so the file stays in the folder and the next poll picks it again.',
        goal: 'Change the error handler so a bad file is moved to /error and a lost connection still fails.',
      },
      terms: [
        ['Poll', 'The app looks in the folder on a timer. Here it looks every 30 seconds.'],
        ['Poison file', 'A file the app can never read. It blocks every file behind it.'],
        ['On Error Propagate', 'The error is passed on and the event fails. The file stays where it is.'],
        ['On Error Continue', 'The error is handled here and the event ends as done, so the flow goes on.'],
        ['Error type', 'The name of the kind of error, such as MULE:EXPRESSION for a bad value or SFTP:CONNECTIVITY for a lost connection.'],
      ],
      tools: [
        { id: 'log', title: 'Runtime Manager: log of orders-sftp-intake', relevant: true, text: '02:00:30 ERROR orders_0200.csv: cannot read "12,50" as a number, row 318\n02:01:00 ERROR orders_0200.csv: same error, row 318\n02:01:30 ERROR orders_0200.csv: same error, row 318\n(and so on, every 30 seconds)', says: 'It is the same file and the same row on every poll. The data is the problem, and it will never fix itself.' },
        { id: 'folder', title: 'SFTP folders: /upload, /archive and /error', relevant: true, text: '/upload   orders_0200.csv  812,044 bytes  02:00\n          orders_0202.csv  790,113 bytes  02:02\n/archive  nothing new since 02:00\n/error    (no files)', says: 'The bad file never leaves /upload, and the next file waits behind it.' },
        { id: 'handler', title: 'The error handler in orders-sftp-intake.xml', relevant: true, text: 'on-error-propagate type="ANY"\n  logger level="ERROR" message="#[error.description]"\n(nothing moves the file, nothing alerts anyone)', says: 'Every error is passed on, so the file is never moved. The flow has no place to put a bad file.' },
        { id: 'db', title: 'Database: ORDERS_STG', relevant: false, text: 'Last insert: 01:30\nNo locks, no failed statements\nFree space: 71%', says: 'The database is fine. It is quiet because no file gets past the transform.' },
        { id: 'vendor', title: 'Vendor SFTP server', relevant: false, text: 'Login as svc-mule: ok\nRead of orders_0200.csv: ok, 812,044 bytes', says: 'The server delivers the file without trouble. The content is wrong, not the transfer.' },
        { id: 'worker', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used: 38%\nCPU: 6%\nRestarts: 0', says: 'The worker has plenty of room. This is not a resource problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'Make the first handler on-error-continue for MULE:EXPRESSION and DB:QUERY_EXECUTION. Replace <on-error-propagate type="ANY"> with <on-error-continue type="MULE:EXPRESSION, DB:QUERY_EXECUTION">',
          'Add an sftp:move of the bad file to /error with config Vendor_SFTP. Add: <sftp:move config-ref="Vendor_SFTP" sourcePath="#[attributes.path]" targetPath="/error" overwrite="true"/>',
          'Add a flow-ref to send-file-rejected-alert. Add: <flow-ref name="send-file-rejected-alert"/>',
          'Close that handler and open an on-error-propagate for SFTP:CONNECTIVITY. Add: </on-error-continue> <on-error-propagate type="SFTP:CONNECTIVITY">',
        ],
        template: `<error-handler>
  [[open|<on-error-propagate type="ANY">]]
    [[park|]]
    [[alert|]]
  [[rest|]]
    <logger level="ERROR" message="#[error.description]"/>
  </on-error-propagate>
</error-handler>`,
        pass: {
          open: '<on-error-continue type="MULE:EXPRESSION, DB:QUERY_EXECUTION">',
          park: '<sftp:move config-ref="Vendor_SFTP" sourcePath="#[attributes.path]" targetPath="/error" overwrite="true"/>',
          alert: '<flow-ref name="send-file-rejected-alert"/>',
          rest: '</on-error-continue> <on-error-propagate type="SFTP:CONNECTIVITY">',
        },
        fields: {
          open: { accept: (v) => { const m = v.match(/^<on-error-continue\s+type\s*=\s*["']([^"']+)["']\s*>$/i); if (!m) return false; const t = m[1].split(',').map((x) => x.trim().toUpperCase()); return t.includes('MULE:EXPRESSION') && !t.includes('ANY') && !t.some((x) => x.includes('CONNECTIVITY')) }, note: 'Make the first handler on-error-continue for MULE:EXPRESSION and DB:QUERY_EXECUTION.' },
          park: { accept: (v) => /^<sftp:move\b/i.test(v) && /config-ref\s*=\s*["']Vendor_SFTP["']/.test(v) && /sourcePath\s*=\s*["']#\[attributes\.path\]["']/.test(v) && /targetPath\s*=\s*["']\/error["']/.test(v) && /\/>$/.test(v), note: 'Add an sftp:move of the bad file to /error with config Vendor_SFTP.' },
          alert: { accept: (v) => /^<flow-ref\s+name\s*=\s*["']send-file-rejected-alert["']\s*\/>$/.test(v), note: 'Add a flow-ref to send-file-rejected-alert.' },
          rest: { accept: (v) => /^<\/on-error-continue>\s*<on-error-propagate\s+type\s*=\s*["'](SFTP:CONNECTIVITY|ANY)["']\s*>$/i.test(v), note: 'Close that handler and open an on-error-propagate for SFTP:CONNECTIVITY.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'orders-intakeFlow: MULE:EXPRESSION Unable to parse "8,99" as Number, orders_0300.csv row 41'],
          ['INFO', 'orders-intakeFlow: orders_0300.csv is still in /upload, the next poll reads it again'],
        ],
      },
    },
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
      file: 'src/main/mule/orders-sftp-intake.xml',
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
      where: ['src/main/mule/orders-sftp-intake.xml: the error-handler of orders-intakeFlow', 'A send-file-rejected-alert flow (mail or ServiceNow incident) in a common error library'],
      prevent: ['Validate the file structure first (row count, types) and reject the whole file before any insert', 'Alert when a file stays in /upload longer than two poll cycles'],
    },
    second: {
      title: 'A parked file leaves part of its rows in the table',
      symptom: 'The bad file is parked in /error and the alert is sent. After the vendor sends the corrected file, 300 orders appear twice in ORDERS_STG.',
      error: 'No error: corrected orders_0400.csv loaded, 300 orders exist twice',
      log: [
        ['INFO', 'orders-intakeFlow: orders_0400.csv, rows inserted in blocks of 100, block 1 to 3 committed'],
        ['ERROR', 'orders-intakeFlow: DB:QUERY_EXECUTION ORA-01400 cannot insert NULL into ORDERS_STG.SKU, block 4 of 8'],
        ['INFO', 'orders-intakeFlow: orders_0400.csv moved to /error, alert sent to integration-support'],
        ['WARN', 'orders-intakeFlow: ORDERS_STG holds 300 rows of orders_0400.csv from the failed file'],
      ],
      causes: [
        { label: 'On Error Continue ends the event without a rollback, so blocks 1 to 3 stay committed while the file is parked as failed.', ok: true },
        { label: 'The error handler moves the file twice, so its rows are loaded twice.', ok: false },
        { label: 'The listener reads the file again from /error on the next poll.', ok: false },
        { label: 'The alert flow inserts the rejected rows into ORDERS_STG.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-sftp-intake.xml: the For Each and the insert of orders-intakeFlow, inside a Try scope',
      fix: [
        { label: 'Delete the rows of a parked file by hand each time an alert arrives', ok: false, note: 'It depends on a person reading the alert in time, and a missed alert means a double load when the corrected file arrives.' },
        { label: 'Change the handler back to On Error Propagate for database errors', ok: false, note: 'The file is picked again on every poll, and without a transaction the committed blocks stay, so each poll adds the same 300 rows again.', log: [['ERROR', 'orders-intakeFlow: block 4 failed again, ORDERS_STG now holds 600 rows of orders_0400.csv']] },
        { label: 'Put the For Each and the insert in a Try scope with transactionalAction="ALWAYS_BEGIN"', ok: true, note: 'The blocks run in one database transaction. When block 4 fails, the error rolls back blocks 1 to 3, and then On Error Continue parks the file with no rows left behind.', log: [['INFO', 'orders-intakeFlow: transaction rolled back, 0 rows of orders_0400.csv in ORDERS_STG']] },
        { label: 'Make the insert blocks smaller, 10 rows each', ok: false, note: 'A smaller block still commits before the next one fails. Only fewer rows are left behind.', log: [['WARN', 'orders-intakeFlow: block 32 failed, 310 rows of orders_0400.csv committed']] },
      ],
      deployed: [['INFO', 'orders-intakeFlow: load runs in one transaction, a failed file leaves no rows']],
      lesson: 'Parking the bad file ended the event cleanly, and a clean end commits what was already written. When you catch an error to continue, ask what was already saved and make the work all or nothing.',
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
      { title: 'The connection in orders-sftp-intake.xml', text: CONN },
    ],
    guide: {
      plain: {
        happened: 'Since the vendor restarted their SFTP server at 01:40, the app has stopped polling. Four files wait in /upload.',
        why: 'The connection dropped for a moment and nothing told Mule to try again. The listener stopped, and the app still shows Running, so no alert went out.',
        goal: 'Add a retry rule to the sftp:connection so the listener starts again by itself.',
      },
      terms: [
        ['Listener', 'The first step of the flow. It watches the folder and starts the flow when a file arrives.'],
        ['Connection reset', 'The other side closed the connection without warning, for example during a restart.'],
        ['Reconnection strategy', 'A rule on the connection that says how often to try again when it is lost.'],
        ['Reconnect forever', 'Keep trying at a fixed pace until the server is back. It suits a listener, which has no caller waiting.'],
      ],
      tools: [
        { id: 'rm', title: 'Runtime Manager: orders-sftp-intake', relevant: true, text: 'Status: Running\nLast log line: 01:40:12\nFlows polling: 0 of 1', says: 'The app looks healthy while its listener is stopped. Running does not mean polling.' },
        { id: 'log', title: 'The application log around 01:40', relevant: true, text: '01:40:11 ERROR Vendor_SFTP: connection reset by peer\n01:40:12 ERROR orders-intakeFlow: message source stopped, no reconnection strategy\n01:40:12 to now: no other line', says: 'The listener failed once and was never started again. The log goes quiet after that.' },
        { id: 'xml', title: 'The connection in orders-sftp-intake.xml', relevant: true, text: 'sftp:connection host=... port="22"\n    username=... password=...\n    workingDir="/upload"\n(no reconnection element in the connection)', says: 'The connection has no retry rule at all, so one failed connection ends the listener.' },
        { id: 'vendor', title: 'Vendor SFTP server', relevant: false, text: 'Server up since 01:44\nPort 22 answers in 41 ms\nLogin as svc-mule: ok', says: 'The server is back and accepts the login. The vendor side is fine.' },
        { id: 'worker', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used: 34%\nCPU: 3%\nRestarts: 0', says: 'The worker is healthy. This is not a resource problem.' },
        { id: 'db', title: 'Database: ORDERS_STG', relevant: false, text: 'Inserts since 01:40: 0\nNo locks, no errors', says: 'The database is idle because nothing reaches it. It is not the cause.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'End the sftp:connection start tag with > in place of />. Replace workingDir="/upload"/> with workingDir="/upload">',
          'Add reconnect-forever every 30000 ms inside the connection. Add: <reconnection> <reconnect-forever frequency="30000"/> </reconnection>',
          'Close the tag with </sftp:connection>. Add: </sftp:connection>',
        ],
        template: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      [[open|workingDir="/upload"/>]]
    [[strategy|]]
  [[endconn|]]
</sftp:config>`,
        pass: {
          open: 'workingDir="/upload">',
          strategy: '<reconnection> <reconnect-forever frequency="30000"/> </reconnection>',
          endconn: '</sftp:connection>',
        },
        fields: {
          open: { accept: (v) => /^workingDir\s*=\s*["']\/upload["']\s*>$/.test(v), note: 'End the sftp:connection start tag with > in place of />.' },
          strategy: { accept: (v) => { const m = v.match(/^<reconnection>\s*<reconnect-forever\s+frequency\s*=\s*["'](\d+)["']\s*\/>\s*<\/reconnection>$/i); return Boolean(m) && Number(m[1]) >= 1000 && Number(m[1]) <= 600000 }, note: 'Add reconnect-forever every 30000 ms inside the connection.' },
          endconn: { accept: (v) => /^<\/sftp:connection>$/.test(v), note: 'Close the tag with </sftp:connection>.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Connection reset by peer (vendor reboot)'],
          ['ERROR', 'Message source of flow orders-intakeFlow stopped: the retry rule does not keep trying, files wait in /upload'],
        ],
      },
    },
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
      file: 'src/main/mule/orders-sftp-intake.xml',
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
      where: ['src/main/mule/orders-sftp-intake.xml: sftp:connection of Vendor_SFTP', 'Or in Studio: the connector configuration, Advanced tab, Reconnection'],
      prevent: ['Alert when no file is processed in the expected window (a heartbeat, not only an error alert)', 'Put the reconnection strategy in the project template so every connector has one'],
    },
    second: {
      title: 'A long outage goes unnoticed',
      symptom: 'The vendor SFTP server was down for 6 hours. The application showed Running the whole time and nobody was told until the morning.',
      error: 'No error: reconnecting every 30 seconds for 6 hours, no alert raised',
      log: [
        ['WARN', 'Vendor_SFTP: connection refused, reconnecting in 30000 ms, attempt 412'],
        ['WARN', 'Vendor_SFTP: connection refused, reconnecting in 30000 ms, attempt 413'],
        ['INFO', 'Runtime Manager: orders-sftp-intake status Running, 0 files processed in 6 hours'],
        ['INFO', 'Anypoint Monitoring: no alert rule matched for orders-sftp-intake'],
      ],
      causes: [
        { label: 'The reconnect frequency of 30 seconds is too slow to find the server again.', ok: false },
        { label: 'The listener stopped again and needs a restart.', ok: false },
        { label: 'The vendor changed the host key of the server.', ok: false },
        { label: 'Reconnect forever retries quietly, and no alert watches the retries or the missing files, so a long outage looks like a quiet night.', ok: true },
      ],
      fixWhere: 'Anypoint Monitoring: the alert rules of orders-sftp-intake, and a counter of processed files',
      fix: [
        { label: 'Lower the reconnect frequency to 5000 ms', ok: false, note: 'It retries more often against a server that is down. It tells nobody anything.' },
        { label: 'Add an alert for no files processed in 2 hours and an alert when reconnect attempts pass 10', ok: true, note: 'The second alert fires early in an outage and the first one catches a quiet failure that logs nothing. Both go to the support channel, so a long outage is found in minutes.', log: [['WARN', 'Anypoint Monitoring: alert sent, orders-sftp-intake reconnect attempts above 10']] },
        { label: 'Change reconnect-forever to reconnect with count 20', ok: false, note: 'After 10 minutes the listener stops for good, which is the first problem again.', log: [['ERROR', 'Message source of flow orders-intakeFlow stopped: reconnection attempts used up']] },
        { label: 'Turn on the Runtime Manager setting that restarts the app when it is not responding', ok: false, note: 'The app is responding. It is Running and retrying, so the platform sees nothing to restart.' },
      ],
      deployed: [['INFO', 'Anypoint Monitoring: alert rules active for orders-sftp-intake']],
      lesson: 'Reconnect forever fixed the stopped listener and also hid the outage, because a retry is not an error. For every source that retries without end, add an alert on the retries and on the missing work.',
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
      { title: 'ls -l /upload', text: '-rw-r--r-- 1 brightmart 946235188 Oct 31 23:55 stock_20261031.csv\n-rw-r--r-- 1 brightmart  21044180 Nov  1 23:55 stock_20261101.csv' },
      { title: 'Runtime Manager: memory', text: 'Worker size 1 vCore, heap 1.5 GB\nHeap used before each crash: 99%' },
      { title: 'The transform in stock-sftp-intake.xml', text: '%dw 2.0\noutput application/java\n---\npayload map { sku: $.sku, store: $.store, qty: $.qty as Number }' },
    ],
    guide: {
      plain: {
        happened: 'The month-end stock file crashes the app. It restarts, picks the same file and crashes again.',
        why: 'The file is 900 MB, about 45 times the usual size. The app reads it all into memory and then inserts one row at a time, and the memory of a 1 vCore worker is not enough.',
        goal: 'Change the flow so it streams the file and inserts it in blocks.',
      },
      terms: [
        ['Heap', 'The memory the app may use. On this worker it is 1.5 GB.'],
        ['OutOfMemoryError', 'The app asked for more memory than it has, so it stopped.'],
        ['Streaming', 'Reading a file piece by piece, not all at once.'],
        ['Deferred', 'A DataWeave setting: rows are made when the next step asks for them, not all up front.'],
        ['Bulk insert', 'One database call that writes many rows together, much faster than one call per row.'],
      ],
      tools: [
        { id: 'sftp', title: 'SFTP folder: /upload', relevant: true, text: 'stock_20261031.csv  946,235,188 bytes  Oct 31 23:55\nstock_20261101.csv   21,044,180 bytes  Nov  1 23:55 (the day before)', says: 'Tonight the file is about 45 times the usual size. The size is what changed.' },
        { id: 'mem', title: 'Runtime Manager: memory of the worker', relevant: true, text: 'Worker size: 1 vCore, heap 1.5 GB\nHeap used before each crash: 99%\nTime in garbage collection: 94%\nRestarts in the last 20 minutes: 4', says: 'The memory fills up completely before every crash. This is a memory problem.' },
        { id: 'xml', title: 'The flow file stock-sftp-intake.xml', relevant: true, text: 'listener      outputMimeType="application/csv"  (no streaming)\ntransform     output application/java\nforeach       (no batchSize)\ndb:insert     one row per call', says: 'Nothing asks for streaming. The file is read whole, turned into a list of objects, and inserted row by row.' },
        { id: 'transfer', title: 'Download test of the file from a laptop', relevant: false, text: 'stock_20261031.csv: 902 MB in 2 min 10 s\nChecksum: matches the vendor value', says: 'The file is complete and not damaged. The size is the issue, not the content.' },
        { id: 'db', title: 'Database: STOCK_STG', relevant: false, text: 'Free space: 64%\nNo locks, no failed statements\nInserts since the first crash: 0', says: 'The database is fine and gets nothing. The app crashes before it can insert.' },
        { id: 'access', title: 'Access of the service user', relevant: false, text: 'svc-mule: login ok\nPermissions on /upload: read, list, rename', says: 'The account can read the file. This is not an access problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/stock-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'On sftp:listener set the mime type to application/csv; streaming=true. Replace application/csv with application/csv; streaming=true',
          'In the transform add deferred=true to the output line. Add: deferred=true',
          'Give the foreach batchSize="1000". Replace <foreach> with <foreach batchSize="1000">',
          'Change db:insert to db:bulk-insert with config Staging_DB. Replace <db:insert config-ref="Staging_DB"> with <db:bulk-insert config-ref="Staging_DB">',
          'Change the closing tag to </db:bulk-insert>. Replace </db:insert> with </db:bulk-insert>',
        ],
        template: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    outputMimeType="[[mime|application/csv]]"/>
<ee:transform>
  <ee:set-payload>%dw 2.0
output application/java [[defer|]]
---
payload map { sku: $.sku, store: $.store, qty: $.qty as Number }
  </ee:set-payload>
</ee:transform>
[[fe|<foreach>]]
  [[open|<db:insert config-ref="Staging_DB">]]
    <db:sql>INSERT INTO STOCK_STG VALUES (:sku, :store, :qty)</db:sql>
  [[close|</db:insert>]]
</foreach>`,
        pass: {
          mime: 'application/csv; streaming=true',
          defer: 'deferred=true',
          fe: '<foreach batchSize="1000">',
          open: '<db:bulk-insert config-ref="Staging_DB">',
          close: '</db:bulk-insert>',
        },
        fields: {
          mime: { accept: (v) => /^application\/csv\s*;\s*streaming\s*=\s*true$/i.test(v), note: 'On sftp:listener set the mime type to application/csv; streaming=true.' },
          defer: { accept: (v) => /^deferred\s*=\s*true$/i.test(v), note: 'In the transform add deferred=true to the output line.' },
          fe: { accept: (v) => { const m = v.match(/^<foreach\s+batchSize\s*=\s*["'](\d+)["']\s*>$/i); return Boolean(m) && Number(m[1]) >= 100 && Number(m[1]) <= 2000 }, note: 'Give the foreach batchSize="1000".' },
          open: { accept: (v) => /^<db:bulk-insert\s+config-ref\s*=\s*["']Staging_DB["']\s*>$/i.test(v), note: 'Change db:insert to db:bulk-insert with config Staging_DB.' },
          close: { accept: (v) => /^<\/db:bulk-insert>$/i.test(v), note: 'Change the closing tag to </db:bulk-insert>.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'stock-intakeFlow: new file /upload/stock_20261130.csv, size 911.0 MB'],
          ['ERROR', 'java.lang.OutOfMemoryError: Java heap space, the change did not stop the full load'],
        ],
      },
    },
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
      file: 'src/main/mule/stock-sftp-intake.xml',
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
      where: ['src/main/mule/stock-sftp-intake.xml: outputMimeType of the listener, the transform header, the foreach and the insert'],
      prevent: ['Test with a file 10 times the normal size before go-live', 'Alert on heap above 85% and on repeated restarts in Anypoint Monitoring'],
    },
    second: {
      title: 'The streamed load is cut after 5 minutes',
      symptom: 'Memory is fine now, but the month-end load stops at about half the file and the same file starts again from row 1.',
      error: 'SFTP:CONNECTIVITY: Connection is closed (vendor MaxSessionTime 300 s)',
      log: [
        ['INFO', 'stock-intakeFlow: streaming, 3104000 rows inserted, session open 5 min 02 s, heap 41%'],
        ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Connection is closed, vendor MaxSessionTime 300 s'],
        ['ERROR', 'stock-intakeFlow: stream closed at row 3104000 of 6100000'],
      ],
      causes: [
        { label: 'The heap is used up again by the streamed load.', ok: false },
        { label: 'The file read keeps one session open for the whole 9 minute load, and the vendor ends any session after 300 seconds.', ok: true },
        { label: 'The bulk insert block of 1,000 rows is too large for the database.', ok: false },
        { label: 'The database connection pool timed out.', ok: false },
      ],
      fixWhere: 'src/main/mule/stock-sftp-intake.xml: a File Write to the worker disk before the For Each, and the read of the local copy',
      fix: [
        { label: 'Copy the file to the worker disk first, close the SFTP session, then loop over the local copy', ok: true, note: 'The SFTP read takes about 40 seconds, well under the 300 second limit. The 9 minute load then reads a local file and never depends on the vendor session. Memory stays flat because the copy is a stream to disk.', log: [['INFO', 'stock-intakeFlow: stock_20261130.csv copied to /tmp in 41 s, SFTP session closed']] },
        { label: 'Raise the For Each batchSize to 5000 to finish before 300 seconds', ok: false, note: 'The load still needs several minutes, and bigger blocks use more heap. A busier night is slower again.', log: [['WARN', 'stock-intakeFlow: batchSize 5000, session closed at row 3600000, heap 63%']] },
        { label: 'Set connectionTimeout to 600 on the connection', ok: false, note: 'That is the time to open a connection. The vendor session limit is a separate rule on their server.', log: [['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Connection is closed, vendor MaxSessionTime 300 s']] },
        { label: 'Add reconnect-forever to the connection', ok: false, note: 'The session opens again, but the read starts from row 1 of the file, so the rows already loaded are inserted a second time.', log: [['WARN', 'stock-intakeFlow: reconnected, reading stock_20261130.csv from row 1']] },
      ],
      deployed: [['INFO', 'stock-intakeFlow: local copy read, 6.1 million rows in 9 minutes, no SFTP session open during the load']],
      lesson: 'Streaming kept the memory flat and also kept the vendor session open for the whole load. When you stream from a remote source, check how long the load takes against the idle and total session limits of that server.',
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
      { title: 'The flow in invoice-sftp-intake.xml', text: '<scheduler>\n  <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>\n</scheduler>\n<sftp:list config-ref="Vendor_SFTP" directoryPath="/invoices"/>\n<foreach>\n  <sftp:read path="#[payload.attributes.path]"/>\n  <db:insert .../>\n</foreach>' },
    ],
    guide: {
      plain: {
        happened: 'After the app was scaled to 2 replicas, every invoice file is read twice and the second insert fails on the primary key.',
        why: 'A scheduler runs on every replica, so both copies list the same folder and read the same files. Nothing marks a file as done, so each file is a new file for both copies.',
        goal: 'Change the source so one replica reads each file once and moves it to /archive.',
      },
      terms: [
        ['Replica', 'One running copy of the app. With 2 replicas, the same flow runs twice at the same time.'],
        ['Primary node', 'In a cluster, the one copy that is allowed to run a source such as the SFTP listener.'],
        ['Primary key', 'A database rule: two rows cannot have the same key. It stops the second insert and shows the problem.'],
        ['Idempotent', 'Safe to run twice. A second run gives the same result as the first.'],
        ['Object store', 'A small storage that remembers values, such as the names of files already processed.'],
      ],
      tools: [
        { id: 'rm', title: 'Runtime Manager: invoice-sftp-intake', relevant: true, text: 'Replicas: 2 (cluster mode on)\nreplica-0: Running\nreplica-1: Running', says: 'Two copies of the app run the same flow at the same time.' },
        { id: 'log', title: 'The application log of both replicas', relevant: true, text: 'replica-0  listed 1 file, reading inv_0611.csv\nreplica-1  listed 1 file, reading inv_0611.csv  (same file, same minute)\nreplica-1  ORA-00001 unique constraint (FIN.PK_INVOICE) violated', says: 'Both copies read the same file. The database key refuses the second insert.' },
        { id: 'xml', title: 'The flow in invoice-sftp-intake.xml', relevant: true, text: 'scheduler          every 60000 ms\nsftp:list          /invoices\nforeach            sftp:read, db:insert\n(no move, no delete, no duplicate check)', says: 'The files are listed, never moved, and nothing remembers which ones were done.' },
        { id: 'vendor', title: 'Vendor SFTP server', relevant: false, text: 'Login as svc-mule: ok\nFiles in /invoices: complete, one new file per minute at peak', says: 'The server and the files are fine. The duplicates are made on the Mule side.' },
        { id: 'worker', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'replica-0 heap: 41%, CPU 12%\nreplica-1 heap: 40%, CPU 11%', says: 'Both workers have room. This is not a capacity problem.' },
        { id: 'net', title: 'Network from the replicas to the vendor', relevant: false, text: 'replica-0 to sftp: ok, 36 ms\nreplica-1 to sftp: ok, 38 ms', says: 'Both copies reach the server. This is not a network problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/invoice-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'Replace the scheduler with an sftp:listener on /invoices with moveToDirectory="/archive" and primaryNodeOnly="true". Replace <scheduler> with <sftp:listener config-ref="Vendor_SFTP" directory="/invoices" moveToDirectory="/archive" primaryNodeOnly="true">',
          'Close the source with </sftp:listener>. Replace </scheduler> with </sftp:listener>',
          'Replace the list and loop with an idempotent-message-validator keyed on file name and size. Replace <sftp:list config-ref="Vendor_SFTP" directoryPath="/invoices"/> <foreach> <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path with <idempotent-message-validator idExpression="#[attributes.fileName ++ \'-\' ++ attributes.size',
          'Give the validator objectStore="processed-files". Replace /> with objectStore="processed-files"/>',
          'Delete the closing tag of the removed loop. Remove: </foreach>',
        ],
        template: `<flow name="invoice-intakeFlow">
  [[open|<scheduler>]]
    <scheduling-strategy>
      <fixed-frequency frequency="60000"/>
    </scheduling-strategy>
  [[close|</scheduler>]]
  [[old|<sftp:list config-ref="Vendor_SFTP" directoryPath="/invoices"/> <foreach> <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]]]"[[tail|/>]]
    <db:insert config-ref="Finance_DB">...</db:insert>
  [[end|</foreach>]]
</flow>`,
        pass: {
          open: '<sftp:listener config-ref="Vendor_SFTP" directory="/invoices" moveToDirectory="/archive" primaryNodeOnly="true">',
          close: '</sftp:listener>',
          old: `<idempotent-message-validator idExpression="#[attributes.fileName ++ '-' ++ attributes.size`,
          tail: ' objectStore="processed-files"/>',
          end: ' ',
        },
        fields: {
          open: { accept: (v) => /^<sftp:listener\b/i.test(v) && /directory\s*=\s*["']\/invoices["']/.test(v) && /moveToDirectory\s*=\s*["']\/archive["']/.test(v) && /primaryNodeOnly\s*=\s*["']true["']/i.test(v) && />$/.test(v) && !/\/>$/.test(v), note: 'Replace the scheduler with an sftp:listener on /invoices with moveToDirectory="/archive" and primaryNodeOnly="true".' },
          close: { accept: (v) => /^<\/sftp:listener>$/.test(v), note: 'Close the source with </sftp:listener>.' },
          old: { accept: (v) => /^<idempotent-message-validator\s+idExpression\s*=\s*"#\[/.test(v) && /attributes\.fileName/.test(v) && /attributes\.size/.test(v), note: 'Replace the list and loop with an idempotent-message-validator keyed on file name and size.' },
          tail: { accept: (v) => /^objectStore\s*=\s*["'][\w.-]+["']\s*\/>$/.test(v), note: 'Give the validator objectStore="processed-files".' },
          end: { accept: (v) => v === '', note: 'Delete the closing tag of the removed loop.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'replica-1 invoice-intakeFlow: listed 1 file, reading inv_0611.csv'],
          ['ERROR', 'replica-1 invoice-intakeFlow: DB:QUERY_EXECUTION ORA-00001 unique constraint (FIN.PK_INVOICE) violated, the file is still read twice'],
        ],
      },
    },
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
      file: 'src/main/mule/invoice-sftp-intake.xml',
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
      where: ['src/main/mule/invoice-sftp-intake.xml: the source of invoice-intakeFlow', 'An object store named processed-files (persistent) for the idempotent check'],
      prevent: ['Every file flow moves or deletes the file it read', 'A unique key on the target table on the business key (invoice number)'],
    },
    second: {
      title: 'A new file is skipped as a duplicate',
      symptom: 'Tuesday invoices never load. The flow reports the file as already processed, and the stores still wait for them.',
      error: 'VALIDATION:DUPLICATE_MESSAGE: The message with id inv_daily.csv-84210 has already been processed',
      log: [
        ['INFO', 'invoice-intakeFlow (primary): inv_daily.csv found, 84210 bytes, modified 2026-11-10 02:00'],
        ['ERROR', 'invoice-intakeFlow: VALIDATION:DUPLICATE_MESSAGE id inv_daily.csv-84210 stored 2026-11-09 02:00'],
        ['WARN', 'invoice-intakeFlow: inv_daily.csv not loaded, 61 invoices of 2026-11-10 missing from INVOICES'],
      ],
      causes: [
        { label: 'The object store is not persistent, so a restart loses the keys.', ok: false },
        { label: 'The second replica reads the file again and loses the race.', ok: false },
        { label: 'The key is file name plus size, so a new file with the same name and size looks like yesterday\'s file.', ok: true },
        { label: 'The entry TTL of the object store is too short and keeps expiring.', ok: false },
      ],
      fixWhere: 'src/main/mule/invoice-sftp-intake.xml: the idExpression of the idempotent-message-validator',
      fix: [
        { label: 'Empty the processed-files object store every night', ok: false, note: 'The next failover can then load a file that was already processed, which is the first problem again.' },
        { label: 'Remove the idempotent validator', ok: false, note: 'New files load, and every duplicate from a failover or a restart loads again.' },
        { label: 'Use the file name alone as the key', ok: false, note: 'It is a weaker key. Every file with a repeated name is skipped, whatever its size.', log: [['ERROR', 'invoice-intakeFlow: VALIDATION:DUPLICATE_MESSAGE id inv_daily.csv']] },
        { label: 'Build the key from the file name, the size and the modified timestamp', ok: true, note: 'Yesterday\'s and today\'s inv_daily.csv have different modified times, so both load. A file that arrives twice has the same time, so a real duplicate is still refused.', log: [['INFO', 'invoice-intakeFlow: id inv_daily.csv-84210-20261110T020000 accepted']] },
      ],
      deployed: [['INFO', 'invoice-intakeFlow: idempotent key now holds name, size and modified time']],
      lesson: 'The idempotent check stopped the double loads, and its key was too weak to tell two different files apart. When you add a duplicate check, test it with two different files that look alike.',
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
      { title: 'The connection in orders-sftp-intake.xml', text: CONN },
    ],
    guide: {
      plain: {
        happened: 'At busy times a third of the file moves fail because the vendor server refuses a new session.',
        why: 'The vendor allows 2 sessions for our user. The loop reads 30 files at the same time, and each one opens its own session, so up to 10 are open and the server says no to most of them.',
        goal: 'Limit the connection and the parallel loop to 2 sessions.',
      },
      terms: [
        ['Session', 'One open connection to the SFTP server. The vendor lets our user hold only 2 at a time.'],
        ['Pooling profile', 'A rule on the connection that sets how many sessions the app may open and what to do when all are busy.'],
        ['Parallel For Each', 'A loop that handles many items at the same moment, each in its own thread.'],
        ['maxConcurrency', 'The most items the Parallel For Each may handle at the same moment.'],
      ],
      tools: [
        { id: 'vendor', title: 'Vendor SFTP server: log', relevant: true, text: 'MaxSessions 2 for user svc-mule\n02:00:03 svc-mule: session 3 refused\n02:00:03 svc-mule: session 4 refused', says: 'The server allows 2 sessions and refuses the rest. The limit is on their side.' },
        { id: 'mon', title: 'Anypoint Monitoring: open SFTP sessions', relevant: true, text: 'Open sessions at 02:00: 10\nSessions refused at 02:00: 9\nFiles moved at 02:00: 21 of 30', says: 'Mule opens up to 10 sessions at once, five times what the vendor allows.' },
        { id: 'xml', title: 'The connection and the loop in the flow files', relevant: true, text: 'sftp:connection  workingDir="/upload"  (no pooling profile)\nparallel-foreach collection="#[payload]"  (no maxConcurrency)', says: 'Nothing limits the connection or the loop, so every file gets its own session.' },
        { id: 'creds', title: 'Account svc-mule at the vendor', relevant: false, text: 'Password valid until 2027-02-01\nAccount: active, not locked', says: 'The login works. A refused session is not a wrong password.' },
        { id: 'worker', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used: 47%\nCPU: 22%\nRestarts: 0', says: 'The worker has room. This is not a resource problem on our side.' },
        { id: 'db', title: 'Database: ORDERS_STG', relevant: false, text: 'No locks\nNo failed statements', says: 'The database is fine. The failures happen before the data gets there.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'End the sftp:connection start tag with > in place of />. Replace workingDir="/upload"/> with workingDir="/upload">',
          'Add a pooling-profile with maxActive="2" that makes extra work wait. Add: <pooling-profile maxActive="2" maxIdle="2" exhaustedAction="WHEN_EXHAUSTED_WAIT" maxWait="60000"/>',
          'Close the tag with </sftp:connection>. Add: </sftp:connection>',
          'On parallel-foreach set maxConcurrency="2". Replace > with maxConcurrency="2">',
        ],
        template: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      [[open|workingDir="/upload"/>]]
    [[pool|]]
  [[endconn|]]
</sftp:config>

<flow name="orders-intakeFlow">
  <parallel-foreach collection="#[payload]"[[mc|>]]
    <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
  </parallel-foreach>
</flow>`,
        pass: {
          open: 'workingDir="/upload">',
          pool: '<pooling-profile maxActive="2" maxIdle="2" exhaustedAction="WHEN_EXHAUSTED_WAIT" maxWait="60000"/>',
          endconn: '</sftp:connection>',
          mc: ' maxConcurrency="2">',
        },
        fields: {
          open: { accept: (v) => /^workingDir\s*=\s*["']\/upload["']\s*>$/.test(v), note: 'End the sftp:connection start tag with > in place of />.' },
          pool: { accept: (v) => { const m = v.match(/maxActive\s*=\s*["'](\d+)["']/i); return Boolean(m) && Number(m[1]) >= 1 && Number(m[1]) <= 2 && /exhaustedAction\s*=\s*["']WHEN_EXHAUSTED_WAIT["']/i.test(v) && /^<pooling-profile\b/i.test(v) && /\/>$/.test(v) }, note: 'Add a pooling-profile with maxActive="2" that makes extra work wait.' },
          endconn: { accept: (v) => /^<\/sftp:connection>$/.test(v), note: 'Close the tag with </sftp:connection>.' },
          mc: { accept: (v) => { const m = v.match(/^maxConcurrency\s*=\s*["'](\d+)["']\s*>$/i); return Boolean(m) && Number(m[1]) >= 1 && Number(m[1]) <= 2 }, note: 'On parallel-foreach set maxConcurrency="2".' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'orders-intakeFlow: 42 files listed in /upload'],
          ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Server refused session: maximum sessions (2) for user svc-mule'],
        ],
      },
    },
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
      file: 'src/main/mule/orders-sftp-intake.xml',
      where: 'Anypoint Studio: the Vendor_SFTP connection (pooling profile) and the Parallel For Each',
      lang: 'xml',
      before: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload"/>
</sftp:config>

<flow name="orders-intakeFlow">
  <parallel-foreach collection="#[payload]">
    <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
  </parallel-foreach>
</flow>`,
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

<flow name="orders-intakeFlow">
  <parallel-foreach collection="#[payload]" maxConcurrency="2">
    <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
  </parallel-foreach>
</flow>`,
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

<flow name="orders-intakeFlow">
  <foreach collection="#[payload]">
    <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
  </foreach>
</flow>`,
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

<flow name="orders-intakeFlow">
  <parallel-foreach collection="#[payload]">
    <until-successful maxRetries="10" millisBetweenRetries="1000">
      <sftp:read config-ref="Vendor_SFTP" path="#[payload.attributes.path]"/>
    </until-successful>
  </parallel-foreach>
</flow>`,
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
      where: ['src/main/mule/orders-sftp-intake.xml: pooling-profile in the sftp:connection', 'src/main/mule/orders-sftp-intake.xml: maxConcurrency on parallel-foreach'],
      prevent: ['Record the session limit of every vendor server in the interface agreement', 'Put pool sizes in properties (sftp.maxSessions) so each environment matches its server'],
    },
    second: {
      title: 'The next run waits for the pool and fails',
      symptom: 'On busy nights the sessions are never refused now, but runs fail with a timeout waiting for a connection and files wait longer.',
      error: 'SFTP:CONNECTIVITY: Timeout waiting for idle object after 60000 ms',
      log: [
        ['INFO', 'orders-intakeFlow: run 02:01 started while run 02:00 still has 18 files to move'],
        ['WARN', 'Vendor_SFTP: pool exhausted (2 of 2 active), waiting for a free session'],
        ['ERROR', 'orders-intakeFlow: SFTP:CONNECTIVITY Timeout waiting for idle object after 60000 ms'],
      ],
      causes: [
        { label: 'The pool is too small for the vendor and needs maxActive 10.', ok: false },
        { label: 'The password of the vendor user expired.', ok: false },
        { label: 'maxConcurrency 2 is ignored by the Parallel For Each, so it uses more sessions.', ok: false },
        { label: 'The scheduler starts a new run every 60 seconds while the last run still holds both sessions, so runs queue on the same pool until maxWait ends.', ok: true },
      ],
      fixWhere: 'src/main/mule/orders-sftp-intake.xml: the Scheduler of orders-intakeFlow',
      fix: [
        { label: 'Raise maxWait of the pooling profile to 600000', ok: false, note: 'Runs wait longer and more of them pile up behind each other. Memory and the backlog grow.' },
        { label: 'Set disallowConcurrentExecution="true" on the Scheduler', ok: true, note: 'A new run starts only after the last one ends, so two runs never compete for the 2 sessions. A long night makes the next run late, and no run fails.', log: [['INFO', 'orders-intakeFlow: run 02:01 skipped, run 02:00 still active']] },
        { label: 'Raise maxActive to 4 in the pooling profile', ok: false, note: 'The vendor allows 2 sessions. The extra ones are refused again.', log: [['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Server refused session: maximum sessions (2)']] },
        { label: 'Shorten the Scheduler to every 10 seconds', ok: false, note: 'More runs start and each waits for the same 2 sessions. The queue gets longer.' },
      ],
      deployed: [['INFO', 'orders-intakeFlow: disallowConcurrentExecution on, one run at a time']],
      lesson: 'The pool kept the flow inside the vendor limit, and a slow run now made the next one wait on the same 2 sessions. Whenever a limit is shared, check what happens when two runs overlap.',
    },
  },

  {
    id: 'sftp-host-key-changed',
    title: 'Host key changed after the server was rebuilt',
    severity: 'P1',
    error: 'SFTP:CONNECTIVITY: HostKey has been changed: sftp.brightmart.example',
    symptom: 'After the vendor rebuilt their SFTP server, every connection is refused and no file has moved since 01:10.',
    story:
      'Brightmart moved their SFTP service to new servers at 01:10. The address is the same, but the server has a new host key. orders-sftp-intake pins the key of the old server in a known_hosts file, so the connector now refuses to talk to a host it does not recognise. Nothing is loaded and 6 files are waiting.',
    app: 'orders-sftp-intake',
    flow: {
      name: 'orders-intakeFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload, *.csv, known_hosts pinned'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'ORDERS_STG'],
        ['move', 'SFTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'waiting', label: 'Files waiting in /upload', start: 6, broken: 1, patched: -1, fixed: -1 },
      { id: 'refused', label: 'Connections refused (host key)', start: 12, broken: 2, patched: 0, fixed: 0 },
      { id: 'polls', label: 'Polls in the last 5 minutes', start: 0, broken: 0, patched: 10, fixed: 10, max: 10 },
    ],
    logs: {
      start: [
        ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY HostKey has been changed: sftp.brightmart.example'],
        ['ERROR', 'orders-intakeFlow: cannot open the connection, polling stopped'],
      ],
      broken: [['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY HostKey has been changed: sftp.brightmart.example, retry in 30 s']],
      patched: [['INFO', 'orders-intakeFlow: poll /upload, orders_{n}.csv loaded and moved']],
      fixed: [['INFO', 'orders-intakeFlow: poll /upload, orders_{n}.csv loaded and moved']],
      deployed: [['INFO', 'Vendor_SFTP: host key verified against known_hosts, connection established']],
    },
    evidence: [
      { title: 'The known_hosts file in src/main/resources', text: 'sftp.brightmart.example ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQC7x2...old-server' },
      { title: 'What the new servers present (ssh-keyscan)', text: 'sftp.brightmart.example ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQDm91...new-node-a  (SHA256:Qm8f1xTz0aVd2c)\nsftp.brightmart.example ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQCp40...new-node-b  (SHA256:Zk3uR7Lw9pHe5s)\nThe vendor has two nodes behind one address.' },
      { title: 'The connection in orders-sftp-intake.xml', text: '<sftp:config name="Vendor_SFTP">\n  <sftp:connection host="${sftp.host}" port="22"\n      username="${sftp.user}" password="${secure::sftp.password}"\n      workingDir="/upload"\n      knownHostsFile="classpath:known_hosts"/>\n</sftp:config>' },
    ],
    guide: {
      plain: {
        happened: 'Every connection to the vendor SFTP server is refused, and no file has moved since 01:10.',
        why: 'The vendor rebuilt their server on two new machines, and each one has its own host key. Our app keeps the key of the old machine in a file, so it no longer trusts the server at that address.',
        goal: 'Load the known hosts file from the property sftp.knownHosts and add a retry rule.',
      },
      terms: [
        ['Host key', 'A fingerprint that proves which server you talk to. The app checks it before it sends any password.'],
        ['known_hosts', 'A file that lists the host keys the app trusts.'],
        ['Fingerprint', 'A short code made from a key, used to compare two keys by eye.'],
        ['Node', 'One machine behind the vendor address. The vendor now runs two of them.'],
      ],
      tools: [
        { id: 'kh', title: 'The known_hosts file in src/main/resources', relevant: true, text: 'sftp.brightmart.example ssh-rsa AAAAB3NzaC1yc2E...  (1 line, the old server)', says: 'The app knows only the key of the old server. Anything else is refused.' },
        { id: 'scan', title: 'Key scan of the vendor address', relevant: true, text: 'node-a  ssh-rsa ...new-node-a  SHA256:Qm8f1xTz0aVd2c\nnode-b  ssh-rsa ...new-node-b  SHA256:Zk3uR7Lw9pHe5s\n(neither matches the old key)', says: 'The address now has two servers with new keys. The app must trust both, or the next failover breaks it again.' },
        { id: 'log', title: 'Runtime Manager: log of orders-sftp-intake', relevant: true, text: '01:10:40 ERROR Vendor_SFTP: HostKey has been changed: sftp.brightmart.example\n01:11:10 ERROR the same error, retry in 30 s\nPolls in the last 5 minutes: 0', says: 'The connection is refused before any login. The error names the host key, not the password.' },
        { id: 'net', title: 'Connection test from the worker', relevant: false, text: 'Connect to sftp.brightmart.example:22: ok, 41 ms\nDNS: resolves to the same address as yesterday', says: 'The server answers. This is not a network problem.' },
        { id: 'creds', title: 'Account svc-mule at the vendor', relevant: false, text: 'Account: active, not locked\nPassword: valid', says: 'The login would work. The app never gets as far as sending it.' },
        { id: 'worker', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used: 29%\nCPU: 2%\nRestarts: 0', says: 'The worker is healthy. This is not a resource problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'On sftp:connection set knownHostsFile="${sftp.knownHosts}" and end the start tag with >. Replace knownHostsFile="classpath:known_hosts"/> with knownHostsFile="${sftp.knownHosts}">',
          'Add reconnect-forever every 30000 ms. Add: <reconnection> <reconnect-forever frequency="30000"/> </reconnection>',
          'Close the tag with </sftp:connection>. Add: </sftp:connection>',
        ],
        template: `[[doc|]]
<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload"
      [[kh|knownHostsFile="classpath:known_hosts"/>]]
    [[rc|]]
  [[endconn|]]
</sftp:config>`,
        pass: {
          doc: '<!-- known_hosts now holds three lines: the old key, node-a and node-b -->',
          kh: 'knownHostsFile="${sftp.knownHosts}">',
          rc: '<reconnection> <reconnect-forever frequency="30000"/> </reconnection>',
          endconn: '</sftp:connection>',
        },
        fields: {
          doc: { accept: (v) => /^<!--[\s\S]*\S[\s\S]*-->$/.test(v), note: 'Write a comment that says which keys the known_hosts file holds, so the next engineer knows.' },
          kh: { accept: (v) => /^knownHostsFile\s*=\s*["']\$\{[\w.]+\}["']\s*>$/.test(v), note: 'On sftp:connection set knownHostsFile="${sftp.knownHosts}" and end the start tag with >.' },
          rc: { accept: (v) => { const m = v.match(/^<reconnection>\s*<reconnect-forever\s+frequency\s*=\s*["'](\d+)["']\s*\/>\s*<\/reconnection>$/i); return Boolean(m) && Number(m[1]) >= 5000 && Number(m[1]) <= 600000 }, note: 'Add reconnect-forever every 30000 ms.' },
          endconn: { accept: (v) => /^<\/sftp:connection>$/.test(v), note: 'Close the tag with </sftp:connection>.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY HostKey has been changed: sftp.brightmart.example'],
          ['ERROR', 'Vendor_SFTP: the key of node-b is not in the known_hosts file the app loads'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Brightmart to install the old host key on the new servers', ok: true, note: 'The key matches the pinned one again, so the connection opens and the 6 waiting files load. It holds until the vendor fails over or rebuilds a node, which brings a key you have never seen.', log: [['INFO', 'Vendor: old host key restored on node-a and node-b'], ['INFO', 'Vendor_SFTP: host key verified, connection established']] },
        { label: 'Add reconnect-forever to the connection', ok: false, note: 'Reconnecting retries a lost connection. A host key that does not match is refused the same way on every retry.', log: [['WARN', 'Vendor_SFTP: reconnecting in 30000 ms'], ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY HostKey has been changed']] },
        { label: 'Restart the application', ok: false, note: 'The known_hosts file is packaged with the app. After the restart it still holds only the old key.', log: [['INFO', 'Application restarted'], ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY HostKey has been changed: sftp.brightmart.example']] },
      ],
      relapse: 10,
      back: [['WARN', 'Brightmart failed over to node-b during patching'], ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY HostKey has been changed: sftp.brightmart.example']],
    },
    permanent: {
      file: 'src/main/mule/orders-sftp-intake.xml',
      where: 'Anypoint Studio: the Vendor_SFTP configuration and the known_hosts file of the project',
      lang: 'xml',
      before: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload"
      knownHostsFile="classpath:known_hosts"/>
</sftp:config>`,
      options: [
        {
          label: 'Keep the keys of every vendor node in known_hosts, and load the file from a property',
          ok: true,
          note: 'Host key checking stays on, so a wrong server is still refused. The file lists the old key and the keys of both new nodes, checked against the fingerprints the vendor sent in writing. A failover to either node connects, and the next planned key change is a file change, not a code change.',
          after: `<!-- known_hosts now holds three lines: the old key, node-a and node-b -->
<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload"
      knownHostsFile="\${sftp.knownHosts}">
    <reconnection>
      <reconnect-forever frequency="30000"/>
    </reconnection>
  </sftp:connection>
</sftp:config>`,
        },
        {
          label: 'Replace the old key with the key of node-a only',
          ok: false,
          note: 'It works until the vendor fails over to node-b, which presents a different key. The same error comes back at the worst time.',
          after: `<!-- known_hosts holds one line: node-a -->
<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload"
      knownHostsFile="classpath:known_hosts"/>
</sftp:config>`,
        },
        {
          label: 'Remove knownHostsFile so the connector trusts any server',
          ok: false,
          note: 'The error goes away because nothing is checked any more. Anyone who can answer on that address can now receive the credentials and the order files.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/upload"/>
</sftp:config>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Brightmart failed over to node-b during patching'],
      ['DEBUG', 'Vendor_SFTP: host key SHA256:Zk3uR7Lw9pHe5s found in known_hosts line 3'],
      ['INFO', 'Vendor_SFTP: connection established, orders-intakeFlow polling again'],
    ],
    cause: 'The connection pins one host key in a known_hosts file packaged inside the app. The vendor rebuilt the service on two nodes with new keys, so the key the server presents no longer matches and the connector refuses it. This is the check doing its job: the fault is that the pinned list was never meant to change.',
    runbook: {
      quick: 'Ask the vendor to install the old host key on the new servers, or add the new fingerprints to known_hosts and redeploy once you have confirmed them with the vendor.',
      permanent: 'Keep host key checking on. Put the keys of every vendor node (and the old key during the move) in a known_hosts file loaded through a property, and add reconnect-forever for a source. Confirm every fingerprint with the vendor by another channel before you trust it.',
      where: ['src/main/mule/orders-sftp-intake.xml: knownHostsFile of the sftp:connection', 'The known_hosts file and the sftp.knownHosts property of each environment'],
      prevent: ['Ask the vendor to announce host key changes before a rebuild, and write the fingerprints in the interface agreement', 'Alert when no poll succeeds for 10 minutes, not only on errors'],
    },
    second: {
      title: 'The retries get the Mule address blocked',
      symptom: 'The key mismatch is still there for one node, and now the vendor does not answer at all. Even a connection with the right key is refused.',
      error: 'SFTP:CONNECTIVITY: Connection refused (address blocked by the vendor firewall)',
      log: [
        ['ERROR', 'Vendor_SFTP: HostKey has been changed (node-c), reconnecting in 30000 ms, attempt 9'],
        ['ERROR', 'Vendor_SFTP: HostKey has been changed (node-c), reconnecting in 30000 ms, attempt 10'],
        ['WARN', 'Vendor firewall: 10.8.0.14 blocked for 24 h, 10 failed handshakes in 5 minutes'],
        ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Connection refused'],
      ],
      causes: [
        { label: 'The known_hosts file is no longer loaded from the property after the redeploy.', ok: false },
        { label: 'Reconnect forever retries a refused key every 30 seconds, and the vendor firewall blocks the Mule address after 10 failed handshakes in 10 minutes.', ok: true },
        { label: 'The vendor rotated the password of the Mule user.', ok: false },
        { label: 'The pool of the connection is used up.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-sftp-intake.xml: the reconnect-forever frequency of the Vendor_SFTP connection',
      fix: [
        { label: 'Change reconnect-forever to reconnect with count 5', ok: false, note: 'The listener stops after 5 tries, and a normal outage then needs a restart.', log: [['ERROR', 'Message source of flow orders-intakeFlow stopped: reconnection attempts used up']] },
        { label: 'Turn host key checking off so the retries succeed', ok: false, note: 'It removes the control that the first fix kept. Any server on that address then receives the credentials.' },
        { label: 'Set the reconnect-forever frequency to 300000, 5 minutes', ok: true, note: 'A refused key now makes 2 attempts in 10 minutes, under the vendor rule of 10. A real outage is still retried without end, only with a 5 minute wait.', log: [['WARN', 'Vendor_SFTP: reconnecting in 300000 ms, attempt 1']] },
        { label: 'Ask the vendor to allow the Mule address through the firewall rule', ok: false, note: 'The vendor keeps the rule for every client. The same retry rate would trip the rule again on the next key problem.' },
      ],
      deployed: [['INFO', 'Vendor_SFTP: reconnect-forever every 300000 ms, address unblocked by the vendor']],
      lesson: 'Reconnect forever is right for an outage and wrong for a refusal that never fixes itself, because it keeps knocking. Set the retry rate with the vendor limits for failed logins and handshakes in mind.',
    },
  },

  {
    id: 'sftp-write-not-atomic',
    title: 'The carrier picks up a half-written manifest',
    severity: 'P2',
    error: 'No error in Mule: Bayline rejects manifest_0200.csv (truncated, 1,203 of 3,480 rows)',
    symptom: 'Bayline Carriers rejects shipment manifests as truncated, and Mule shows a successful write every time.',
    story:
      'Every night shipment-manifest-export builds manifest_YYYYMMDD.csv for Bayline Carriers (about 3,500 rows, 18 MB) and writes it to the Bayline SFTP folder /manifests. Bayline\'s own job watches that folder and reads any new file at once. On a slow night it read the file after 1,203 rows and sent back a rejection. Mule logged a successful write.',
    app: 'shipment-manifest-export',
    flow: {
      name: 'manifest-exportFlow',
      steps: [
        ['src', 'Scheduler', 'daily 02:00'],
        ['build', 'Transform Message', 'shipments to CSV'],
        ['write', 'SFTP Write', '/manifests/manifest_YYYYMMDD.csv'],
        ['log', 'Logger', 'manifest sent'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'daily 02:00'],
        ['build', 'Transform Message', 'shipments to CSV'],
        ['write', 'SFTP Write', '/manifests/manifest_YYYYMMDD.csv.tmp'],
        ['rename', 'SFTP Rename', 'to manifest_YYYYMMDD.csv'],
        ['log', 'Logger', 'manifest sent'],
      ],
    },
    failAt: 'write',
    metrics: [
      { id: 'sent', label: 'Manifests written', start: 4, broken: 0.25, patched: 0.25, fixed: 0.25 },
      { id: 'rejected', label: 'Manifests rejected by Bayline', start: 1, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'late', label: 'Shipments without a manifest', start: 1203, broken: 40, patched: -400, fixed: -400 },
    ],
    logs: {
      start: [
        ['INFO', 'manifest-exportFlow: writing /manifests/manifest_20261103.csv, 18.2 MB'],
        ['INFO', 'manifest-exportFlow: manifest sent'],
        ['WARN', 'Bayline SFTP (their log): manifest_20261103.csv read at 1,203 rows, file still open for write'],
      ],
      broken: [
        ['INFO', 'manifest-exportFlow: manifest_{n}.csv written, manifest sent'],
        ['WARN', 'Bayline response: manifest_{n}.csv rejected, row count does not match the trailer'],
      ],
      patched: [['INFO', 'manifest-exportFlow: manifest_{n}.csv written again, accepted by Bayline']],
      fixed: [['INFO', 'manifest-exportFlow: manifest_{n}.csv.tmp written, renamed, accepted by Bayline']],
    },
    evidence: [
      { title: 'Bayline folder listing during the write', text: '-rw-r--r-- 1 bayline 7340032 Nov  3 02:00 manifest_20261103.csv\n(the size grows for 40 seconds, the file is visible from the first byte)' },
      { title: 'Bayline rejection message', text: 'REJECT manifest_20261103.csv\nreason: trailer says 3480 rows, file has 1203' },
      { title: 'The write in shipment-manifest-export.xml', text: '<sftp:write config-ref="Bayline_SFTP"\n    path="/manifests/manifest_#[now() as String {format: \'yyyyMMdd\'}].csv"\n    mode="OVERWRITE"/>' },
    ],
    guide: {
      plain: {
        happened: 'Bayline Carriers rejects the shipment manifest as cut short, and Mule says the write worked.',
        why: 'The file gets its final name from the first byte. The write takes 40 seconds, and Bayline reads any new .csv at once, so on a slow night they read the file while it is still growing.',
        goal: 'Write the manifest under a .tmp name and rename it when it is complete.',
      },
      terms: [
        ['Atomic', 'Done in one step. A file renamed in one step appears whole, never half done.'],
        ['.tmp name', 'A temporary name the receiver ignores. The file gets its real name only when the write is finished.'],
        ['Trailer', 'A last line in the file with the row count, so the receiver can check that the file is complete.'],
        ['OVERWRITE', 'The write mode that replaces a file with the same name. It lets a failed run be repeated.'],
      ],
      tools: [
        { id: 'folder', title: 'Bayline folder /manifests, during the write', relevant: true, text: '-rw-r--r-- 1 bayline 7340032 Nov  3 02:00 manifest_20261103.csv\n(the size grows for 40 seconds, and the name is visible from the first byte)', says: 'The final name exists while the file is still growing. Their job can read it at any moment.' },
        { id: 'reject', title: 'Message from Bayline', relevant: true, text: 'REJECT manifest_20261103.csv\nReason: trailer says 3480 rows, the file has 1203', says: 'They read 1,203 of 3,480 rows. The file was cut at the moment they read it.' },
        { id: 'xml', title: 'The write in shipment-manifest-export.xml', relevant: true, text: 'sftp:write  path="/manifests/manifest_yyyyMMdd.csv"  mode="OVERWRITE"\n(no temporary name, no rename)', says: 'The file is written straight to its final name. Nothing hides it until it is done.' },
        { id: 'mule', title: 'Runtime Manager: log of shipment-manifest-export', relevant: false, text: '02:00:41 INFO manifest sent\nErrors in the last 24 hours: 0', says: 'Mule reports success every night. The write itself did work.' },
        { id: 'csv', title: 'The CSV that Mule builds (checked on the worker)', relevant: false, text: 'Rows produced: 3480\nTrailer: 3480\nSize: 18.2 MB', says: 'The file Mule builds is complete and correct. It is only visible too early.' },
        { id: 'net', title: 'Connection test from the worker', relevant: false, text: 'Connect to the Bayline SFTP server: ok, 52 ms\nLogin: ok\nWrite speed: about 450 KB/s', says: 'The connection works. The speed is slow, which is why the write takes 40 seconds.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/shipment-manifest-export.xml in Anypoint Studio, Configuration XML tab.',
          'Add .tmp to the end of the sftp:write path. Add: .tmp',
          'After the write add an sftp:rename from the .tmp path to the final .csv name. Add: <sftp:rename config-ref="Bayline_SFTP" path="/manifests/manifest_#[now() as String {format: \'yyyyMMdd\'}].csv.tmp" to="manifest_#[now() as String {format: \'yyyyMMdd\'}].csv" overwrite="true"/>',
        ],
        template: `<sftp:write config-ref="Bayline_SFTP"
    path="/manifests/manifest_#[now() as String {format: 'yyyyMMdd'}].csv[[ext|]]"
    mode="[[mode|OVERWRITE]]"/>
[[rename|]]
<logger level="INFO" message="manifest sent"/>`,
        pass: {
          ext: '.tmp',
          rename: `<sftp:rename config-ref="Bayline_SFTP" path="/manifests/manifest_#[now() as String {format: 'yyyyMMdd'}].csv.tmp" to="manifest_#[now() as String {format: 'yyyyMMdd'}].csv" overwrite="true"/>`,
        },
        fields: {
          ext: { accept: (v) => /^\.(tmp|temp|part|partial)$/i.test(v), note: 'Add .tmp to the end of the sftp:write path.' },
          mode: { accept: (v) => /^OVERWRITE$/i.test(v), note: 'Keep OVERWRITE. A leftover temporary file from a failed run must be replaced by the next run.' },
          rename: { accept: (v) => /^<sftp:rename\b/i.test(v) && /config-ref\s*=\s*["']Bayline_SFTP["']/.test(v) && /path\s*=\s*"[^"]*\.csv\.(tmp|temp|part|partial)"/i.test(v) && /\bto\s*=\s*"[^"]*\.csv"/i.test(v) && /\/>$/.test(v), note: 'After the write add an sftp:rename from the .tmp path to the final .csv name.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'manifest-exportFlow: writing /manifests/manifest_20261104.csv, 18.9 MB'],
          ['WARN', 'Bayline response: manifest_20261104.csv rejected, the file was read while still open for write'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Send the manifest again with Bayline paused for 5 minutes, then ask them to resume', ok: true, note: 'With their job paused, the full file is visible when they read it. It works only while they stay paused, and the next night has the same race.', log: [['INFO', 'Bayline: pickup job paused by their operator'], ['INFO', 'manifest-exportFlow: manifest_20261103.csv written again, 3480 rows'], ['INFO', 'Bayline: pickup job resumed, manifest accepted']] },
        { label: 'Schedule the export 30 minutes earlier', ok: false, note: 'The file is still visible from its first byte, so Bayline can read it at any moment of the write. A different time only moves the race.' },
        { label: 'Set mode="APPEND" on the write', ok: false, note: 'APPEND adds to a file that may already exist and still shows the half file while it grows. A retry would also double the rows.' },
      ],
      relapse: 10,
      back: [['INFO', 'manifest-exportFlow: writing /manifests/manifest_20261104.csv, 18.9 MB'], ['WARN', 'Bayline response: manifest_20261104.csv rejected, file read while still open for write']],
    },
    permanent: {
      file: 'src/main/mule/shipment-manifest-export.xml',
      where: 'Anypoint Studio: the SFTP Write of manifest-exportFlow',
      lang: 'xml',
      before: `<sftp:write config-ref="Bayline_SFTP"
    path="/manifests/manifest_#[now() as String {format: 'yyyyMMdd'}].csv"
    mode="OVERWRITE"/>
<logger level="INFO" message="manifest sent"/>`,
      options: [
        {
          label: 'Write to a .tmp name, then rename it to the final name',
          ok: true,
          note: 'Bayline only reads *.csv, so the .tmp file is never picked while it grows. A rename inside one folder is one step on the server, so the final name appears only when the file is complete. A failed write leaves a .tmp file that the next run overwrites.',
          after: `<sftp:write config-ref="Bayline_SFTP"
    path="/manifests/manifest_#[now() as String {format: 'yyyyMMdd'}].csv.tmp"
    mode="OVERWRITE"/>
<sftp:rename config-ref="Bayline_SFTP"
    path="/manifests/manifest_#[now() as String {format: 'yyyyMMdd'}].csv.tmp"
    to="manifest_#[now() as String {format: 'yyyyMMdd'}].csv"
    overwrite="true"/>
<logger level="INFO" message="manifest sent"/>`,
        },
        {
          label: 'Write the .csv name and add a Logger to check the size after the write',
          ok: false,
          note: 'The check runs after the write, when the damage is done. The file was visible and readable for the whole 40 seconds of the write.',
          after: `<sftp:write config-ref="Bayline_SFTP"
    path="/manifests/manifest_#[now() as String {format: 'yyyyMMdd'}].csv"
    mode="OVERWRITE"/>
<sftp:read config-ref="Bayline_SFTP"
    path="/manifests/manifest_#[now() as String {format: 'yyyyMMdd'}].csv"/>
<logger level="INFO" message="#[sizeOf(payload)]"/>`,
        },
        {
          label: 'Use mode="CREATE_NEW" so a second write cannot replace the file',
          ok: false,
          note: 'CREATE_NEW fails when the file exists, which helps with duplicates. The first write is still visible from its first byte, so Bayline can still read half of it.',
          after: `<sftp:write config-ref="Bayline_SFTP"
    path="/manifests/manifest_#[now() as String {format: 'yyyyMMdd'}].csv"
    mode="CREATE_NEW"/>
<logger level="INFO" message="manifest sent"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'manifest-exportFlow: writing /manifests/manifest_20261104.csv.tmp, 18.9 MB (slow line)'],
      ['DEBUG', 'Bayline SFTP (their log): no *.csv file in /manifests, nothing to read'],
      ['INFO', 'manifest-exportFlow: renamed to manifest_20261104.csv, 3512 rows, accepted by Bayline'],
    ],
    cause: 'The write puts the final file name on the server from the first byte. Bayline reads any new .csv at once, so on a slow night they read the file in the middle of the write. Mule sees a successful write because the write itself did succeed.',
    runbook: {
      quick: 'Ask Bayline to pause their pickup, write the manifest again, then ask them to resume. Check the row count against their trailer check.',
      permanent: 'Write under a name the receiver ignores (.tmp), then rename to the final name when the write is complete. Agree the convention with the receiver, or send a .done trigger file after the data file.',
      where: ['src/main/mule/shipment-manifest-export.xml: the sftp:write and a new sftp:rename after it', 'The interface agreement with Bayline Carriers: the file name rules'],
      prevent: ['Put a control total (row count) in a trailer line, so a truncated file is rejected, not loaded', 'Alert when Bayline rejects a manifest, not only when Mule fails'],
    },
    second: {
      title: 'A second run books the shipments twice',
      symptom: 'The manifest is never half read now. After a manual rerun at 02:25, Bayline booked the same 3,480 shipments a second time.',
      error: 'No error: Bayline accepted manifest_20261104.csv twice, 3,480 shipments booked 2 times',
      log: [
        ['INFO', 'manifest-exportFlow: run 1 (02:00) manifest_20261104.csv renamed, accepted by Bayline'],
        ['INFO', 'manifest-exportFlow: run 2 (02:25, manual start in Runtime Manager) manifest_20261104.csv renamed, accepted by Bayline'],
        ['WARN', 'Bayline response: 3480 shipments from manifest_20261104.csv booked a second time'],
      ],
      causes: [
        { label: 'Bayline reads the .tmp file as well as the final file.', ok: false },
        { label: 'The rename leaves a copy of the .tmp file behind that they read later.', ok: false },
        { label: 'Nothing in the flow remembers that the manifest of this date was already sent, and the safe rename lets every run publish a new final file.', ok: true },
        { label: 'Bayline reads the folder twice a minute.', ok: false },
      ],
      fixWhere: 'src/main/mule/shipment-manifest-export.xml: an Idempotent Message Validator before the SFTP Write',
      fix: [
        { label: 'Set overwrite="false" on the rename', ok: false, note: 'Bayline deletes the accepted file, so the name is free again and the second rename succeeds. The duplicate still goes out.' },
        { label: 'Add an Idempotent Message Validator on the manifest date with a persistent object store', ok: true, note: 'The first run stores the key manifest-20261104. A second run on the same date is refused before the write, so the file is sent once. A planned resend needs a deliberate key change.', log: [['ERROR', 'manifest-exportFlow: VALIDATION:DUPLICATE_MESSAGE manifest-20261104 already sent at 02:00']] },
        { label: 'Add disallowConcurrentExecution to the Scheduler', ok: false, note: 'It stops two scheduled runs from overlapping. A manual start in Runtime Manager is not the scheduler, and a rerun after the first has finished is not an overlap either.' },
        { label: 'Ask Bayline to ignore a manifest whose date they have already seen', ok: false, note: 'It moves the fix to the partner, who has no such rule. We would still send duplicates to anyone else.' },
      ],
      deployed: [['INFO', 'manifest-exportFlow: manifest date key stored in object store sent-manifests']],
      lesson: 'The rename made a good file appear in one step, and it also made every rerun a new delivery. After you make a send safe, make it safe to run twice.',
    },
  },

  {
    id: 'sftp-clock-skew-file-age',
    title: 'Files never look old enough to read',
    severity: 'P2',
    error: 'No error: poll /upload, 0 files matched (6 files in the folder)',
    symptom: 'The listener polls every 30 seconds and finds nothing, while the folder holds files from this morning.',
    story:
      'orders-sftp-intake only reads a file that has not changed in the last 120 seconds, so it never takes a file still being uploaded. Since the last server patch, the vendor server clock runs 2 hours ahead of the Mule worker. Files get a modified time in the future, so none of them ever looks 120 seconds old.',
    app: 'orders-sftp-intake',
    flow: {
      name: 'orders-intakeFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', 'notUpdatedInTheLast 120 s'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'ORDERS_STG'],
        ['move', 'SFTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'waiting', label: 'Files waiting in /upload', start: 6, broken: 1, patched: -1, fixed: -1 },
      { id: 'polls', label: 'Polls that matched a file', start: 0, broken: 0, patched: 1, fixed: 1, max: 20 },
      { id: 'age', label: 'Oldest waiting file (minutes)', start: 95, broken: 8, patched: -20, fixed: -20 },
    ],
    logs: {
      start: [['INFO', 'orders-intakeFlow: poll /upload, 0 files matched']],
      broken: [
        ['INFO', 'orders-intakeFlow: poll /upload, 0 files matched'],
        ['DEBUG', 'orders-intakeFlow: orders_{n}.csv skipped, modified time is 119 minutes in the future'],
      ],
      patched: [['INFO', 'orders-intakeFlow: poll /upload, orders_{n}.csv loaded and moved']],
      fixed: [['INFO', 'orders-intakeFlow: poll /upload, orders_{n}.csv loaded and moved']],
    },
    evidence: [
      { title: 'On the vendor server: date, and ls -l --time-style=full-iso /upload', text: 'Tue Nov  3 03:41:07 UTC 2026\n-rw-r--r-- 1 svc-mule 21044180 2026-11-03 03:39:12 orders_0140.csv\n(the Mule worker clock reads 01:41, the same file was written at 01:39 real time)' },
      { title: 'The listener in orders-sftp-intake.xml', text: '<sftp:listener config-ref="Vendor_SFTP" directory="/upload"\n    moveToDirectory="/archive">\n  <sftp:matcher filenamePattern="*.csv" notUpdatedInTheLast="120"\n      timeUnit="SECONDS"/>\n</sftp:listener>' },
    ],
    guide: {
      plain: {
        happened: 'The app polls every 30 seconds and finds no file, while 6 files wait in the folder.',
        why: 'The app only reads a file that has not changed for 120 seconds. The vendor server clock is 2 hours ahead, so every file looks like it was changed in the future and never gets old enough.',
        goal: 'Change the listener to check the file size and not the file time.',
      },
      terms: [
        ['Modified time', 'The time the server writes on a file when it changes. It comes from the vendor server clock.'],
        ['Clock skew', 'Two machines disagree about the time. Here the vendor is 2 hours ahead of the Mule worker.'],
        ['NTP', 'A service that keeps the clock of a machine correct.'],
        ['Size check', 'The listener reads the size of the file twice, a few seconds apart. No clock is needed.'],
      ],
      tools: [
        { id: 'vendor', title: 'Vendor server: date and file times', relevant: true, text: 'date: Tue Nov  3 03:41:07 UTC 2026\norders_0140.csv  modified 2026-11-03 03:39:12', says: 'The vendor clock reads 03:41. The file time is written with that clock.' },
        { id: 'worker', title: 'Mule worker: time and the application log', relevant: true, text: 'worker time: 01:41\nDEBUG orders_0140.csv skipped, modified time is 119 minutes in the future\nINFO poll /upload, 0 files matched', says: 'The worker reads 01:41, so the file looks 119 minutes in the future. It is skipped on every poll.' },
        { id: 'xml', title: 'The listener in orders-sftp-intake.xml', relevant: true, text: 'sftp:matcher filenamePattern="*.csv"\n    notUpdatedInTheLast="120" timeUnit="SECONDS"', says: 'The listener takes a file only when its time is more than 120 seconds old. That uses both clocks.' },
        { id: 'net', title: 'Connection test from the worker', relevant: false, text: 'Connect to sftp.brightmart.example:22: ok, 39 ms\nList /upload: 6 files', says: 'The server answers and shows the 6 files. This is not a network problem.' },
        { id: 'creds', title: 'Account svc-mule at the vendor', relevant: false, text: 'Account: active, not locked\nPermissions on /upload: read, list, rename', says: 'The account can read the files. This is not an access problem.' },
        { id: 'db', title: 'Database: ORDERS_STG', relevant: false, text: 'No locks, no failed statements\nLast insert: 01:12', says: 'The database is fine. It is quiet because no file is picked.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'On sftp:listener add timeBetweenSizeCheck="15" and timeBetweenSizeCheckUnit="SECONDS". Replace moveToDirectory="/archive"> with moveToDirectory="/archive" timeBetweenSizeCheck="15" timeBetweenSizeCheckUnit="SECONDS">',
          'On sftp:matcher remove the age check and keep filenamePattern="*.csv". Replace <sftp:matcher filenamePattern="*.csv" notUpdatedInTheLast="120" timeUnit="SECONDS"/> with <sftp:matcher filenamePattern="*.csv"/>',
        ],
        template: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    [[attrs|moveToDirectory="/archive">]]
  <scheduling-strategy>
    <fixed-frequency frequency="[[freq|30000]]"/>
  </scheduling-strategy>
  [[matcher|<sftp:matcher filenamePattern="*.csv" notUpdatedInTheLast="120" timeUnit="SECONDS"/>]]
</sftp:listener>`,
        pass: {
          attrs: 'moveToDirectory="/archive" timeBetweenSizeCheck="15" timeBetweenSizeCheckUnit="SECONDS">',
          matcher: '<sftp:matcher filenamePattern="*.csv"/>',
        },
        fields: {
          attrs: { accept: (v) => { const n = v.match(/timeBetweenSizeCheck\s*=\s*["'](\d+)["']/i); const u = v.match(/timeBetweenSizeCheckUnit\s*=\s*["'](\w+)["']/i); if (!n || !u || !/moveToDirectory\s*=\s*["']\/archive["']/i.test(v) || !/>$/.test(v)) return false; const s = Number(n[1]) * ({ SECONDS: 1, MINUTES: 60 }[u[1].toUpperCase()] ?? 0); return s >= 5 && s <= 300 }, note: 'On sftp:listener add timeBetweenSizeCheck="15" and timeBetweenSizeCheckUnit="SECONDS".' },
          freq: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 5000 && Number(v) <= 3600000, note: 'The poll time must stay between 5 seconds and 1 hour.' },
          matcher: { accept: (v) => /^<sftp:matcher\b/i.test(v) && /filenamePattern\s*=\s*["']\*\.csv["']/i.test(v) && !/notUpdatedInTheLast/i.test(v) && /\/>$/.test(v), note: 'On sftp:matcher remove the age check and keep filenamePattern="*.csv".' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'orders-intakeFlow: orders_0420.csv skipped, modified time is 119 minutes in the future'],
          ['INFO', 'orders-intakeFlow: poll /upload, 0 files matched'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Brightmart to correct the clock of their server, and the files load at once', ok: true, note: 'The modified times are real again and the 6 files pass the age check. It lasts until the next time their time sync drifts, because the flow still trusts the vendor clock.', log: [['INFO', 'Vendor: server clock corrected with NTP, now 01:44:20 UTC'], ['INFO', 'orders-intakeFlow: poll /upload, orders_0140.csv matched']] },
        { label: 'Remove the matcher so every file is read at once', ok: false, note: 'The files load, and the next slow upload is read half written. The age check was there for a reason.', log: [['INFO', 'orders-intakeFlow: poll /upload, 6 files matched'], ['WARN', 'orders-intakeFlow: orders_0300.csv read while still growing (1.2 MB of 21 MB)']] },
        { label: 'Restart the application', ok: false, note: 'The vendor timestamps are still in the future, so the age check still fails after the restart.', log: [['INFO', 'Application restarted'], ['INFO', 'orders-intakeFlow: poll /upload, 0 files matched']] },
      ],
      relapse: 12,
      back: [['WARN', 'Vendor server clock drifted again, 70 minutes ahead'], ['INFO', 'orders-intakeFlow: poll /upload, 0 files matched']],
    },
    permanent: {
      file: 'src/main/mule/orders-sftp-intake.xml',
      where: 'Anypoint Studio: the SFTP listener of orders-intakeFlow',
      lang: 'xml',
      before: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <sftp:matcher filenamePattern="*.csv" notUpdatedInTheLast="120"
      timeUnit="SECONDS"/>
</sftp:listener>`,
      options: [
        {
          label: 'Judge a finished file by its size staying the same, not by its time',
          ok: true,
          note: 'timeBetweenSizeCheck compares two sizes read from the server, so no clock is involved. The file is taken when its size has not changed for 15 seconds, whatever the vendor clock says. A drifting clock on either side no longer matters.',
          after: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    moveToDirectory="/archive"
    timeBetweenSizeCheck="15" timeBetweenSizeCheckUnit="SECONDS">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <sftp:matcher filenamePattern="*.csv"/>
</sftp:listener>`,
        },
        {
          label: 'Lower notUpdatedInTheLast to 10 seconds',
          ok: false,
          note: 'A future modified time is still in the future, whatever the limit. The file is skipped until the clocks meet, and a short limit also lets a file in while it is still being uploaded.',
          after: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <sftp:matcher filenamePattern="*.csv" notUpdatedInTheLast="10"
      timeUnit="SECONDS"/>
</sftp:listener>`,
        },
        {
          label: 'Add 2 hours to the age check with a DataWeave expression',
          ok: false,
          note: 'The offset is a guess about today\'s drift. When the vendor fixes their clock, or it drifts to another value, the check is wrong again in the other direction.',
          after: `<sftp:listener config-ref="Vendor_SFTP" directory="/upload"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <!-- the age is compared in a Choice with: now() - attributes.timestamp - |PT2H| -->
  <sftp:matcher filenamePattern="*.csv" notUpdatedInTheLast="120"
      timeUnit="SECONDS"/>
</sftp:listener>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Vendor server clock drifted again, 70 minutes ahead'],
      ['DEBUG', 'orders-intakeFlow: orders_0420.csv size 20.9 MB then 20.9 MB after 15 s, stable'],
      ['INFO', 'orders-intakeFlow: orders_0420.csv loaded and moved to /archive'],
    ],
    cause: 'The listener decides a file is finished by comparing its modified time with the clock of the Mule worker. The time is set by the vendor server, whose clock is 2 hours ahead, so every file looks like it was changed in the future and none ever becomes old enough. No error is raised because the flow is working as it was told.',
    runbook: {
      quick: 'Ask the vendor to fix the clock on their server (NTP), and check the pickup resumes. Compare date on the server with the worker time.',
      permanent: 'Do not depend on a time from another system to know a file is complete. Use timeBetweenSizeCheck (two size reads on the server), or a .done trigger file, and keep the matcher on the file name only.',
      where: ['src/main/mule/orders-sftp-intake.xml: the sftp:listener and its sftp:matcher'],
      prevent: ['Alert when files wait in /upload for more than 15 minutes while polls run without errors', 'Write the time sync expectation (NTP) in the interface agreement'],
    },
    second: {
      title: 'The cutoff job skips rows dated in the future',
      symptom: 'Files load again. The 02:00 cutoff job counts none of tonight\'s orders, and Finance sees an empty day.',
      error: 'No error: cutoff job skipped 212 rows with LOADED_AT in the future',
      log: [
        ['INFO', 'orders-intakeFlow: orders_0420.csv loaded and moved to /archive, LOADED_AT 2026-11-03 03:41:07'],
        ['INFO', 'orders-intakeFlow: worker time is 2026-11-03 01:42:10'],
        ['WARN', 'cutoff-job: 212 rows of ORDERS_STG have LOADED_AT in the future, skipped'],
      ],
      causes: [
        { label: 'The size check delays the load by 15 seconds, so the rows miss the cutoff.', ok: false },
        { label: 'The cutoff job reads the wrong table.', ok: false },
        { label: 'The bulk insert truncates the time of the rows.', ok: false },
        { label: 'The transform writes the vendor file time into LOADED_AT, and the vendor clock is 2 hours ahead, so the cutoff job sees future rows.', ok: true },
      ],
      fixWhere: 'src/main/mule/orders-sftp-intake.xml: the Transform Message of orders-intakeFlow, the LOADED_AT column',
      fix: [
        { label: 'Subtract 2 hours from attributes.timestamp in the transform', ok: false, note: 'It is a guess about today\'s drift. When the vendor fixes the clock, every row is 2 hours in the past.' },
        { label: 'Move the cutoff job 2 hours later', ok: false, note: 'It hides the drift for tonight. The cutoff then runs against a time that no system agrees on.' },
        { label: 'Set LOADED_AT from now() in the flow and keep attributes.timestamp in a column VENDOR_FILE_TIME', ok: true, note: 'The load time comes from the Mule worker clock, which the cutoff job also uses. The vendor time is kept for support and no business rule depends on it.', log: [['INFO', 'orders-intakeFlow: LOADED_AT 2026-11-03 01:42:10, VENDOR_FILE_TIME 2026-11-03 03:41:07']] },
        { label: 'Make the cutoff job ignore rows with a future LOADED_AT', ok: false, note: 'The rows are still not counted, and tonight\'s orders are still missing from the day.' },
      ],
      deployed: [['INFO', 'orders-intakeFlow: LOADED_AT now from the worker clock, VENDOR_FILE_TIME kept as an extra column']],
      lesson: 'Dropping the file age check removed the clock from the pickup, and the clock was still in the data that the flow stored. Look for every place that copies a time from another system.',
    },
  },

  {
    id: 'sftp-key-passphrase-missing',
    title: 'Key login fails after the key was rotated',
    severity: 'P1',
    error: 'SFTP:CONNECTIVITY: Auth fail (publickey), identity file is encrypted and no passphrase is set',
    symptom: 'After the key rotation, the SFTP login fails on every poll and the vendor log shows the key was never offered.',
    story:
      'Brightmart asked for key based login only. The security team created a new key pair and put the private key in the project. The new key is protected with a passphrase, and the connection has no passphrase set, so the connector cannot read the key. It falls back to nothing, and the vendor has switched passwords off.',
    app: 'orders-sftp-intake',
    flow: {
      name: 'orders-intakeFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', '/upload, key login'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'ORDERS_STG'],
        ['move', 'SFTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'waiting', label: 'Files waiting in /upload', start: 3, broken: 1, patched: -1, fixed: -1 },
      { id: 'authfail', label: 'Failed logins', start: 4, broken: 1, patched: 0, fixed: 0 },
      { id: 'polls', label: 'Polls in the last 5 minutes', start: 0, broken: 0, patched: 10, fixed: 10, max: 10 },
    ],
    logs: {
      start: [
        ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Auth fail'],
        ['WARN', 'Vendor_SFTP: identity file brightmart_rsa is encrypted, no passphrase set, key skipped'],
      ],
      broken: [['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Auth fail (publickey), retry in 30 s']],
      patched: [['INFO', 'orders-intakeFlow: poll /upload, orders_{n}.csv loaded and moved']],
      fixed: [['INFO', 'orders-intakeFlow: poll /upload, orders_{n}.csv loaded and moved']],
      deployed: [['INFO', 'Vendor_SFTP: identity file brightmart_rsa loaded, publickey accepted']],
    },
    evidence: [
      { title: 'Vendor auth log', text: 'sshd: svc-mule from 10.8.0.14: no publickey offered\nsshd: PasswordAuthentication is disabled for svc-mule\nsshd: Failed none for svc-mule' },
      { title: 'The head of the key file', text: '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,7F3A19C0D52E88B1' },
      { title: 'The connection in orders-sftp-intake.xml', text: '<sftp:config name="Vendor_SFTP">\n  <sftp:connection host="${sftp.host}" port="22"\n      username="${sftp.user}"\n      identityFile="${app.home}/keys/brightmart_rsa"\n      workingDir="/upload"/>\n</sftp:config>' },
    ],
    guide: {
      plain: {
        happened: 'After the key rotation, the login fails on every poll, and the vendor says no key was ever offered.',
        why: 'The new private key is locked with a passphrase, and the connection does not give the passphrase. The app cannot open the key, so it offers nothing, and the vendor has switched passwords off.',
        goal: 'Give the connection the key passphrase from a secure property and use key login only.',
      },
      terms: [
        ['Private key', 'A secret file that proves who you are to the server. Whoever holds it can log in.'],
        ['Passphrase', 'A password that locks the key file. Without it the key cannot be read.'],
        ['Secure property', 'A value kept in the encrypted properties file, written ${secure::name}. It is not in the XML or the repository.'],
        ['Public key login', 'The server checks a key in place of a password.'],
      ],
      tools: [
        { id: 'auth', title: 'Vendor server: auth log', relevant: true, text: 'sshd: svc-mule from 10.8.0.14: no public key offered\nsshd: password login is switched off for svc-mule\nsshd: login refused', says: 'The server got no key and has no other way to let us in.' },
        { id: 'keyfile', title: 'The key file brightmart_rsa', relevant: true, text: '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,...', says: 'The key is encrypted. It cannot be used without its passphrase.' },
        { id: 'xml', title: 'The connection in orders-sftp-intake.xml and the app log', relevant: true, text: 'sftp:connection  username=...  identityFile=".../keys/brightmart_rsa"  (no passphrase)\nWARN identity file brightmart_rsa is encrypted, no passphrase set, key skipped', says: 'The connection names the key file and gives no passphrase. The app says it skipped the key.' },
        { id: 'account', title: 'Account svc-mule at the vendor', relevant: false, text: 'Account: active, not locked\nauthorized_keys: new public key installed', says: 'The vendor side is ready for the new key. This is not an account problem.' },
        { id: 'net', title: 'Connection test from the worker', relevant: false, text: 'Connect to sftp.brightmart.example:22: ok, 40 ms', says: 'The server answers. This is not a network problem.' },
        { id: 'worker', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used: 33%\nCPU: 4%\nRestarts: 0', says: 'The worker is healthy. This is not a resource problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'On sftp:connection add passphrase="${secure::sftp.keyPassphrase}". Add: passphrase="${secure::sftp.keyPassphrase}"',
          'Add preferredAuthenticationMethods="PUBLIC_KEY". Add: preferredAuthenticationMethods="PUBLIC_KEY"',
          'End the sftp:connection start tag with > in place of />. Replace workingDir="/upload"/> with workingDir="/upload">',
          'Add reconnect-forever every 30000 ms. Add: <reconnection> <reconnect-forever frequency="30000"/> </reconnection>',
          'Close the tag with </sftp:connection>. Add: </sftp:connection>',
        ],
        template: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}"
      identityFile="\${app.home}/keys/brightmart_rsa"
      [[pp|]]
      [[auth|]]
      [[open|workingDir="/upload"/>]]
    [[rc|]]
  [[endconn|]]
</sftp:config>`,
        pass: {
          pp: 'passphrase="${secure::sftp.keyPassphrase}"',
          auth: 'preferredAuthenticationMethods="PUBLIC_KEY"',
          open: 'workingDir="/upload">',
          rc: '<reconnection> <reconnect-forever frequency="30000"/> </reconnection>',
          endconn: '</sftp:connection>',
        },
        fields: {
          pp: { accept: (v) => /^passphrase\s*=\s*["']\$\{secure::[\w.]+\}["']$/.test(v), note: 'On sftp:connection add passphrase="${secure::sftp.keyPassphrase}".' },
          auth: { accept: (v) => /^preferredAuthenticationMethods\s*=\s*["']PUBLIC_?KEY["']$/i.test(v), note: 'Add preferredAuthenticationMethods="PUBLIC_KEY".' },
          open: { accept: (v) => /^workingDir\s*=\s*["']\/upload["']\s*>$/.test(v), note: 'End the sftp:connection start tag with > in place of />.' },
          rc: { accept: (v) => { const m = v.match(/^<reconnection>\s*<reconnect-forever\s+frequency\s*=\s*["'](\d+)["']\s*\/>\s*<\/reconnection>$/i); return Boolean(m) && Number(m[1]) >= 5000 && Number(m[1]) <= 600000 }, note: 'Add reconnect-forever every 30000 ms.' },
          endconn: { accept: (v) => /^<\/sftp:connection>$/.test(v), note: 'Close the tag with </sftp:connection>.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Auth fail (publickey)'],
          ['WARN', 'Vendor_SFTP: identity file brightmart_rsa could not be opened, the passphrase is missing or not accepted'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Brightmart to switch passwords back on for svc-mule for tonight', ok: true, note: 'The old password login works again and the 3 files load. The vendor will switch it off again as agreed, so this buys one night.', log: [['INFO', 'Vendor: PasswordAuthentication enabled for svc-mule (temporary)'], ['INFO', 'Vendor_SFTP: connection established with password']] },
        { label: 'Replace the key with one created without a passphrase', ok: false, note: 'It would log in, but a private key with no passphrase sits in the project readable by anyone with the repository. The security team rejected that when they set the passphrase.' },
        { label: 'Restart the application', ok: false, note: 'The key file is the same and still has no passphrase on the connection. Every login fails again.', log: [['INFO', 'Application restarted'], ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Auth fail (publickey)']] },
      ],
      relapse: 8,
      back: [['INFO', 'Vendor: PasswordAuthentication disabled for svc-mule (as agreed)'], ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Auth fail (publickey)']],
    },
    permanent: {
      file: 'src/main/mule/orders-sftp-intake.xml',
      where: 'Anypoint Studio: the Vendor_SFTP connection, Security fields',
      lang: 'xml',
      before: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}"
      identityFile="\${app.home}/keys/brightmart_rsa"
      workingDir="/upload"/>
</sftp:config>`,
      options: [
        {
          label: 'Set the passphrase from a secure property and allow publickey only',
          ok: true,
          note: 'The connector decrypts the key with the passphrase kept in the encrypted properties file, so the secret is not in the XML or the repository. preferredAuthenticationMethods publickey stops the connector from trying methods the vendor has switched off.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}"
      identityFile="\${app.home}/keys/brightmart_rsa"
      passphrase="\${secure::sftp.keyPassphrase}"
      preferredAuthenticationMethods="PUBLIC_KEY"
      workingDir="/upload">
    <reconnection>
      <reconnect-forever frequency="30000"/>
    </reconnection>
  </sftp:connection>
</sftp:config>`,
        },
        {
          label: 'Add the passphrase as a plain text value in the XML',
          ok: false,
          note: 'It logs in, and the passphrase is now in the repository next to the key it protects. Anyone who reads the project has both halves.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}"
      identityFile="\${app.home}/keys/brightmart_rsa"
      passphrase="my-key-passphrase"
      workingDir="/upload"/>
</sftp:config>`,
        },
        {
          label: 'Add a password next to the key as a fallback',
          ok: false,
          note: 'The vendor has switched password login off, so the fallback is refused. The key still cannot be read, and the log gets two failures per poll.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      identityFile="\${app.home}/keys/brightmart_rsa"
      workingDir="/upload"/>
</sftp:config>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Vendor_SFTP: connection reset by peer (vendor patch)'],
      ['WARN', 'Vendor_SFTP: reconnecting in 30000 ms, attempt 1'],
      ['INFO', 'Vendor_SFTP: identity file brightmart_rsa decrypted, publickey accepted, polling again'],
    ],
    cause: 'The new private key is encrypted with a passphrase, but the connection sets only the key file. The connector cannot read the key, so it offers nothing, and the vendor only accepts keys. The failure shows as Auth fail, which looks like a wrong key but is a missing secret.',
    runbook: {
      quick: 'Ask the vendor to switch password login on for one night, or set the passphrase in the runtime properties and redeploy.',
      permanent: 'Add passphrase="${secure::sftp.keyPassphrase}" to the sftp:connection, keep the secret in the encrypted properties file of each environment, and set preferredAuthenticationMethods to publickey. Add reconnect-forever for a source.',
      where: ['src/main/mule/orders-sftp-intake.xml: identityFile and passphrase of the sftp:connection', 'The secure properties file of each environment: sftp.keyPassphrase'],
      prevent: ['Write the key rotation steps in a checklist: key file, passphrase, test login in the lower environment first', 'Alert on 3 failed logins in a row, not only on a stopped flow'],
    },
    second: {
      title: 'The key to decrypt the passphrase sits in plain view',
      symptom: 'The login works. A security scan reports that the application settings in Runtime Manager show the key that opens the encrypted properties, next to the file it opens.',
      error: 'No error: mule.key readable in the Properties tab of orders-sftp-intake',
      log: [
        ['INFO', 'Vendor_SFTP: identity file brightmart_rsa decrypted, publickey accepted'],
        ['WARN', 'Security scan: property mule.key is visible as plain text in Runtime Manager, Properties tab'],
        ['WARN', 'Security scan: config-prod.yaml and its decryption key are readable by the same 14 users'],
      ],
      causes: [
        { label: 'The encrypted properties file and its mule.key are stored together as plain settings, so anyone who can open the application settings can decrypt the key passphrase.', ok: true },
        { label: 'The passphrase is written in plain text in orders-sftp-intake.xml.', ok: false },
        { label: 'The private key file is no longer encrypted after the rotation.', ok: false },
        { label: 'The vendor stores the passphrase in its own log.', ok: false },
      ],
      fixWhere: 'Runtime Manager: the Properties tab of orders-sftp-intake, and the deployment pipeline that sets mule.key',
      fix: [
        { label: 'Encrypt mule.key with the same secure properties file', ok: false, note: 'The value that decrypts the file would need itself to be decrypted. The application cannot start.', log: [['ERROR', 'Application failed to start: mule.key cannot be read']] },
        { label: 'Rename the property from mule.key to something less obvious', ok: false, note: 'The value is still readable in plain text. The name does not protect it.' },
        { label: 'Put the passphrase in plain text in a hidden file in the project', ok: false, note: 'It is in the repository with the key it opens. That was the situation the first fix removed.' },
        { label: 'Mark mule.key as a secure application property and set it from the pipeline secret store', ok: true, note: 'A secure property is masked in Runtime Manager and cannot be read back. The key reaches the application at deployment, and the repository and the settings page no longer hold it.', log: [['INFO', 'Runtime Manager: mule.key stored as a secure property, value hidden']] },
      ],
      deployed: [['INFO', 'Runtime Manager: mule.key hidden, application restarted, publickey accepted']],
      lesson: 'Moving the passphrase to an encrypted file only moves the secret to the key of that file. Ask where the last key lives and who can read it.',
    },
  },

  {
    id: 'sftp-kex-not-offered',
    title: 'Login fails after the vendor hardened the server',
    severity: 'P1',
    error: 'SFTP:CONNECTIVITY: Algorithm negotiation fail: kex algorithms, server offers curve25519-sha256, client supports none of them',
    symptom: 'Every connection fails before the login. The vendor says nothing changed on our account, only the server was hardened.',
    story:
      'Over the weekend Brightmart patched their SFTP server and removed the old Diffie-Hellman key exchange algorithms. The server now offers only curve25519-sha256 and a few modern ones. The application was built two years ago with an old SFTP connector version, which does not know those algorithms. The user, the key and the folder are all fine. The two sides cannot agree on how to start a secure session.',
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
      { id: 'waiting', label: 'Files waiting in /upload', start: 4, broken: 2, patched: -2, fixed: -2 },
      { id: 'failed', label: 'Failed connection attempts', start: 6, broken: 2, patched: 0, fixed: 0 },
      { id: 'polls', label: 'Polls in the last 5 minutes', start: 0, broken: 0, patched: 10, fixed: 10, max: 10 },
    ],
    logs: {
      start: [
        ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Algorithm negotiation fail'],
        ['ERROR', 'Vendor_SFTP: kex algorithms: server [curve25519-sha256, curve25519-sha256@libssh.org], client [diffie-hellman-group14-sha1, diffie-hellman-group1-sha1]'],
      ],
      broken: [['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Algorithm negotiation fail, retry in 30 s']],
      patched: [['INFO', 'orders-intakeFlow: poll /upload, orders_{n}.csv loaded and moved']],
      fixed: [['INFO', 'orders-intakeFlow: poll /upload, orders_{n}.csv loaded and moved']],
      deployed: [['INFO', 'Vendor_SFTP: key exchange curve25519-sha256 agreed, session open']],
    },
    evidence: [
      { title: 'Vendor sshd log', text: 'sshd: Connection from 10.8.0.14 port 51822\nsshd: no matching key exchange method found.\nsshd: Their offer: diffie-hellman-group14-sha1,diffie-hellman-group1-sha1\nsshd: Connection closed by 10.8.0.14 [preauth]' },
      { title: 'The connector version in pom.xml', text: '<dependency>\n  <groupId>org.mule.connectors</groupId>\n  <artifactId>mule-sftp-connector</artifactId>\n  <version>1.5.0</version>\n  <classifier>mule-plugin</classifier>\n</dependency>' },
      { title: 'The connection in orders-sftp-intake.xml', text: '<sftp:config name="Vendor_SFTP">\n  <sftp:connection host="${sftp.host}" port="22"\n      username="${sftp.user}" password="${secure::sftp.password}"\n      workingDir="/upload"/>\n</sftp:config>' },
    ],
    guide: {
      plain: {
        happened: 'Every connection fails before the login, after the vendor hardened their SFTP server.',
        why: 'The server now accepts only modern ways to start a secure session. The app uses an old connector version that only knows the old ways, so the two sides find no common one and the session closes.',
        goal: 'Move the SFTP connector to version 2.0.1.',
      },
      terms: [
        ['Key exchange', 'The first step of a secure session. The two sides agree on a secret before any login.'],
        ['Algorithm', 'A named method for doing one step, such as curve25519-sha256 for the key exchange.'],
        ['Connector version', 'The version of the SFTP connector library in the project. A newer one carries a newer SSH library.'],
        ['Hardened', 'Made safer by switching off old and weak settings.'],
      ],
      tools: [
        { id: 'sshd', title: 'Vendor server: sshd log', relevant: true, text: 'Connection from 10.8.0.14 port 51822\nno matching key exchange method found\nclient offered: diffie-hellman-group14-sha1, diffie-hellman-group1-sha1\nconnection closed [preauth]', says: 'The server found nothing in common with what our app offers. It closed the session before any login.' },
        { id: 'pom', title: 'The connector in pom.xml', relevant: true, text: 'mule-sftp-connector\nversion 1.5.0\nclassifier mule-plugin', says: 'The app uses an old connector version. Its library offers only the old algorithms.' },
        { id: 'log', title: 'Runtime Manager: log of orders-sftp-intake', relevant: true, text: 'ERROR SFTP:CONNECTIVITY Algorithm negotiation fail\nkex algorithms: server [curve25519-sha256, curve25519-sha256@libssh.org]\n                client [diffie-hellman-group14-sha1, diffie-hellman-group1-sha1]', says: 'The log shows both lists side by side. They do not share one name.' },
        { id: 'net', title: 'Connection test from the worker', relevant: false, text: 'Connect to sftp.brightmart.example:22: ok, 43 ms\nBanner received: SSH-2.0', says: 'The server answers on the port. This is not a network problem.' },
        { id: 'creds', title: 'Account svc-mule at the vendor', relevant: false, text: 'Account: active, not locked\nPassword: valid', says: 'The account is fine. The session never reaches the login step.' },
        { id: 'worker', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used: 31%\nCPU: 3%\nRestarts: 0', says: 'The worker is healthy. This is not a resource problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'In the mule-sftp-connector dependency set the version to 2.0.1. Replace 1.5.0 with 2.0.1',
        ],
        template: `<dependency>
  <groupId>org.mule.connectors</groupId>
  <artifactId>[[art|mule-sftp-connector]]</artifactId>
  <version>[[ver|1.5.0]]</version>
  <classifier>[[cls|mule-plugin]]</classifier>
</dependency>`,
        pass: {
          ver: '2.0.1',
        },
        fields: {
          art: { accept: (v) => v === 'mule-sftp-connector', note: 'The artifact must stay mule-sftp-connector. Only the version changes.' },
          ver: { accept: (v) => { const m = v.match(/^(\d+)\.(\d+)\.(\d+)$/); return Boolean(m) && Number(m[1]) >= 2 }, note: 'In the mule-sftp-connector dependency set the version to 2.0.1.' },
          cls: { accept: (v) => v === 'mule-plugin', note: 'The classifier must stay mule-plugin.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Algorithm negotiation fail'],
          ['ERROR', 'Vendor_SFTP: kex algorithms: server [curve25519-sha256], client [diffie-hellman-group14-sha1, diffie-hellman-group1-sha1]'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Brightmart to turn diffie-hellman-group14-sha1 back on for tonight', ok: true, note: 'The two sides now share an algorithm and the 4 files load. The vendor security team will remove it again at the next review, and the old algorithm is weak, so this only buys time.', log: [['INFO', 'Vendor: KexAlgorithms diffie-hellman-group14-sha1 enabled (temporary)'], ['INFO', 'Vendor_SFTP: session open, 4 files waiting']] },
        { label: 'Turn the host key check off in the connection', ok: false, note: 'The failure is before the host key is looked at. The key exchange still cannot start, and the flow has lost a security control for nothing.' },
        { label: 'Restart the application', ok: false, note: 'The same old connector library starts again and offers the same old algorithms.', log: [['INFO', 'Application restarted'], ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Algorithm negotiation fail']] },
      ],
      relapse: 10,
      back: [['INFO', 'Vendor: weak key exchange algorithms removed again (security review)'], ['ERROR', 'Vendor_SFTP: SFTP:CONNECTIVITY Algorithm negotiation fail']],
    },
    permanent: {
      file: 'pom.xml',
      where: 'Anypoint Studio: the SFTP connector in the project dependencies (Exchange, version)',
      lang: 'xml',
      before: `<dependency>
  <groupId>org.mule.connectors</groupId>
  <artifactId>mule-sftp-connector</artifactId>
  <version>1.5.0</version>
  <classifier>mule-plugin</classifier>
</dependency>`,
      options: [
        {
          label: 'Upgrade the SFTP connector to a version that supports the modern key exchange',
          ok: true,
          note: 'Newer connector versions carry a newer SSH library that offers curve25519-sha256. The application then agrees with a hardened server, and with the next one too. The upgrade is tested in the lower environment against the vendor test server first.',
          after: `<dependency>
  <groupId>org.mule.connectors</groupId>
  <artifactId>mule-sftp-connector</artifactId>
  <version>2.0.1</version>
  <classifier>mule-plugin</classifier>
</dependency>`,
        },
        {
          label: 'Keep the version and ask the vendor to allow the old algorithms for good',
          ok: false,
          note: 'It works until the next security review, and it moves a weak setting onto the vendor for the sake of an old library. The vendor will say no, and the same failure comes back.',
          after: `<dependency>
  <groupId>org.mule.connectors</groupId>
  <artifactId>mule-sftp-connector</artifactId>
  <version>1.5.0</version>
  <classifier>mule-plugin</classifier>
</dependency>
<!-- vendor agreement: KexAlgorithms diffie-hellman-group14-sha1 stays on -->`,
        },
        {
          label: 'Add a second connection config with a longer timeout',
          ok: false,
          note: 'A timeout is not the problem. The negotiation ends at once because there is no common algorithm, and the second config fails the same way.',
          after: `<sftp:config name="Vendor_SFTP_Slow">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      connectionTimeout="60" connectionTimeoutUnit="SECONDS"
      workingDir="/upload"/>
</sftp:config>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Vendor: server restarted after the next patch, ciphers reordered'],
      ['INFO', 'Vendor_SFTP: key exchange curve25519-sha256 agreed, session open'],
      ['INFO', 'orders-intakeFlow: poll /upload, orders_0510.csv loaded and moved to /archive'],
    ],
    cause: 'The vendor removed the old key exchange algorithms, and the application uses a connector version whose SSH library only knows those. No common algorithm exists, so the session is closed before the login. It looks like a network or credential problem, but the user and the key are never even tried.',
    runbook: {
      quick: 'Ask the vendor to enable diffie-hellman-group14-sha1 for a short time, and read the vendor sshd log to confirm the missing algorithm.',
      permanent: 'Upgrade mule-sftp-connector in pom.xml, test it against the vendor test server in the lower environment, and redeploy. Do not ask the vendor to keep weak algorithms.',
      where: ['pom.xml: the mule-sftp-connector dependency version'],
      prevent: ['Keep connector versions in the quarterly dependency review', 'Ask the vendor to warn us about security changes to the server before they happen (in the interface agreement)'],
    },
    second: {
      title: 'The upgraded connection trusts any server',
      symptom: 'The login works again. A security test that put a lab server with a different key on the same address was accepted by Mule.',
      error: 'No error: Vendor_SFTP connected to a lab server with an unknown host key',
      log: [
        ['INFO', 'Vendor_SFTP: key exchange curve25519-sha256 agreed, session open'],
        ['WARN', 'Vendor_SFTP: no knownHostsFile set, host key ssh-ed25519 SHA256:Zk3uR7 not verified'],
        ['WARN', 'Security test: lab server with a different host key accepted on sftp.brightmart.example'],
      ],
      causes: [
        { label: 'The new connector version turned host key checking off.', ok: false },
        { label: 'The ssh-ed25519 key type is too weak to be verified.', ok: false },
        { label: 'The connection has no knownHostsFile, so it accepts whatever host key the server shows. The failed key exchange hid this because it stopped before the host key.', ok: true },
        { label: 'The vendor sends a wrong key on purpose.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-sftp-intake.xml: the knownHostsFile of the Vendor_SFTP connection and the known_hosts file',
      fix: [
        { label: 'Compare the fingerprint in a Logger after the login', ok: false, note: 'The credentials were already sent to the lab server by then. A Logger checks too late.' },
        { label: 'Set knownHostsFile from the property sftp.knownHosts with the ssh-ed25519 line of each vendor node', ok: true, note: 'The connector now refuses a server whose key is not in the list, before it sends any credentials. The fingerprints are confirmed with the vendor by another channel.', log: [['INFO', 'Vendor_SFTP: host key SHA256:Zk3uR7 found in known_hosts, session open']] },
        { label: 'Ask the vendor to limit the Mule user to the Mule IP address', ok: false, note: 'That decides who may connect to their server. It does not decide which server Mule trusts.' },
        { label: 'Set preferredAuthenticationMethods to PUBLIC_KEY', ok: false, note: 'The login method is not the issue. A lab server still receives the login attempt from Mule.' },
      ],
      deployed: [['INFO', 'Vendor_SFTP: host key checking on, 2 vendor keys loaded from sftp.knownHosts']],
      lesson: 'The old failure stopped before the host key was ever looked at, so the missing check stayed invisible. After a connection works again, test that it still refuses what it should refuse.',
    },
  },

  {
    id: 'sftp-relative-workdir',
    title: 'Works in test, finds no files in production',
    severity: 'P2',
    error: 'SFTP:ILLEGAL_PATH: Path upload does not exist (resolved to /outgoing/upload)',
    symptom: 'The same build loads files in the test environment, and in production the poll fails with a path that does not exist.',
    story:
      'The connection sets workingDir="upload", a relative path. On the vendor test server the user lands in /home/svc-mule, so upload means /home/svc-mule/upload. On the production server the user is locked into the folder /outgoing, so the same word means /outgoing/upload, which does not exist. The files are really in /outgoing/orders. The build is identical, and the difference is in where each server starts the session.',
    app: 'orders-sftp-intake',
    flow: {
      name: 'orders-intakeFlow',
      steps: [
        ['src', 'SFTP On New or Updated File', 'upload, *.csv, every 30 s'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'ORDERS_STG'],
        ['move', 'SFTP Move', 'to archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'waiting', label: 'Files waiting in /outgoing/orders', start: 5, broken: 2, patched: -2, fixed: -2 },
      { id: 'pollerr', label: 'Polls with a path error', start: 3, broken: 1, patched: 0, fixed: 0 },
      { id: 'loaded', label: 'Files loaded this hour', start: 0, broken: 0, patched: 2, fixed: 2, max: 12 },
    ],
    logs: {
      start: [
        ['ERROR', 'orders-intakeFlow: SFTP:ILLEGAL_PATH Path upload does not exist (resolved to /outgoing/upload)'],
        ['INFO', 'Vendor_SFTP: session open, current directory /outgoing'],
      ],
      broken: [['ERROR', 'orders-intakeFlow: SFTP:ILLEGAL_PATH Path upload does not exist, next poll in 30 s']],
      patched: [['INFO', 'orders-intakeFlow: poll /outgoing/orders, orders_{n}.csv loaded and moved']],
      fixed: [['INFO', 'orders-intakeFlow: poll /outgoing/orders, orders_{n}.csv loaded and moved']],
      deployed: [['INFO', 'Vendor_SFTP: working directory set to /outgoing/orders from property sftp.pickupDir']],
    },
    evidence: [
      { title: 'Production server, after login as svc-mule', text: 'sftp> pwd\nRemote working directory: /outgoing\nsftp> ls\narchive  orders\nsftp> cd upload\nCouldn\'t canonicalize: No such file' },
      { title: 'Test server, after login as svc-mule', text: 'sftp> pwd\nRemote working directory: /home/svc-mule\nsftp> ls\nupload  archive' },
      { title: 'The connection in orders-sftp-intake.xml', text: '<sftp:config name="Vendor_SFTP">\n  <sftp:connection host="${sftp.host}" port="22"\n      username="${sftp.user}" password="${secure::sftp.password}"\n      workingDir="upload"/>\n</sftp:config>' },
    ],
    guide: {
      plain: {
        happened: 'The same build loads files in test and fails in production, saying the path upload does not exist.',
        why: 'The connection uses the relative path upload. It means a different folder on each server, because each server starts the session in a different place. In production the user starts in /outgoing, and the files are in /outgoing/orders.',
        goal: 'Read the SFTP working folder from the property sftp.pickupDir.',
      },
      terms: [
        ['Relative path', 'A path with no leading slash, such as upload. It starts from wherever the session begins.'],
        ['Absolute path', 'A path that starts with a slash, such as /outgoing/orders. It means the same on every server.'],
        ['Working directory', 'The folder the session uses for the paths you give it.'],
        ['Property', 'A value that comes from a file for each environment, written ${name}, so the XML stays the same.'],
      ],
      tools: [
        { id: 'prod', title: 'Production server, after login as svc-mule', relevant: true, text: 'sftp> pwd\nRemote working directory: /outgoing\nsftp> ls\narchive  orders\nsftp> cd upload\nNo such file', says: 'In production the session starts in /outgoing. The folder upload is not there, the files are in orders.' },
        { id: 'test', title: 'Test server, after login as svc-mule', relevant: true, text: 'sftp> pwd\nRemote working directory: /home/svc-mule\nsftp> ls\nupload  archive', says: 'In test the session starts in a home folder that holds upload. The same word works there.' },
        { id: 'xml', title: 'The connection in orders-sftp-intake.xml', relevant: true, text: 'sftp:connection host=... port="22"\n    workingDir="upload"', says: 'The path is relative, so its meaning depends on the server. The build is the same, the servers are not.' },
        { id: 'creds', title: 'Login test on both servers', relevant: false, text: 'test: login as svc-mule ok\nproduction: login as svc-mule ok', says: 'The account works on both. This is not an access problem.' },
        { id: 'net', title: 'Network from the worker', relevant: false, text: 'Connect to production on port 22: ok, 45 ms\nConnect to test on port 22: ok, 12 ms', says: 'Both servers answer. This is not a network problem.' },
        { id: 'worker', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used: 36%\nCPU: 3%\nRestarts: 0', says: 'The worker is healthy. This is not a resource problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'On sftp:connection set workingDir="${sftp.pickupDir}". Replace upload with ${sftp.pickupDir}',
        ],
        template: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="[[port|22]]"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="[[wd|upload]]"/>
</sftp:config>
[[docs|]]`,
        pass: {
          wd: '${sftp.pickupDir}',
          docs: '<!-- config-test.yaml: sftp.pickupDir: /home/svc-mule/upload --> <!-- config-prod.yaml: sftp.pickupDir: /outgoing/orders -->',
        },
        fields: {
          port: { accept: (v) => v === '22', note: 'The SFTP port is 22 on both servers. Leave it.' },
          wd: { accept: (v) => /^\$\{[\w.]+\}$/.test(v), note: 'On sftp:connection set workingDir="${sftp.pickupDir}".' },
          docs: { accept: (v) => /^<!--[\s\S]*sftp\.pickupDir[\s\S]*-->/.test(v) && v.includes('/outgoing/orders') && /\/home\/[\w-]+\/upload/.test(v), note: 'Add two comments that show the value of sftp.pickupDir in the test file and in the production file: /home/svc-mule/upload and /outgoing/orders.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'Vendor_SFTP: session open, current directory /outgoing'],
          ['ERROR', 'orders-intakeFlow: SFTP:ILLEGAL_PATH Path upload does not exist (resolved to /outgoing/upload)'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Redeploy production with workingDir="orders" in the XML for tonight', ok: true, note: 'The path now resolves to /outgoing/orders on the production server and the 5 files load. It breaks the test environment, where the folder is called upload, and the next promotion from test sends the wrong value again.', log: [['INFO', 'Redeployed with workingDir="orders"'], ['INFO', 'orders-intakeFlow: poll /outgoing/orders, 5 files matched']] },
        { label: 'Ask the vendor to create an empty upload folder in /outgoing', ok: false, note: 'The error goes away and the flow polls an empty folder. The real files stay in /outgoing/orders and nobody notices because the poll succeeds.', log: [['INFO', 'Vendor: created /outgoing/upload'], ['INFO', 'orders-intakeFlow: poll /outgoing/upload, 0 files matched']] },
        { label: 'Restart the application', ok: false, note: 'The session starts in /outgoing again and the relative path resolves the same way.', log: [['INFO', 'Application restarted'], ['ERROR', 'orders-intakeFlow: SFTP:ILLEGAL_PATH Path upload does not exist']] },
      ],
      relapse: 9,
      back: [['INFO', 'Test environment promoted to production with the standard build'], ['ERROR', 'orders-intakeFlow: SFTP:ILLEGAL_PATH Path upload does not exist']],
    },
    permanent: {
      file: 'src/main/mule/orders-sftp-intake.xml',
      where: 'Anypoint Studio: the Vendor_SFTP connection (workingDir) and the property files of each environment',
      lang: 'xml',
      before: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="upload"/>
</sftp:config>`,
      options: [
        {
          label: 'Use an absolute folder from a property in each environment',
          ok: true,
          note: 'sftp.pickupDir is /home/svc-mule/upload in test and /outgoing/orders in production, each set in its own properties file. The XML no longer depends on where a server starts the session, and the build is the same everywhere.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="\${sftp.pickupDir}"/>
</sftp:config>
<!-- config-test.yaml:  sftp.pickupDir: /home/svc-mule/upload -->
<!-- config-prod.yaml:  sftp.pickupDir: /outgoing/orders -->`,
        },
        {
          label: 'Hard code the production path in the XML',
          ok: false,
          note: 'It works in production, and it breaks the test environment. Each promotion needs a code change, which is the mistake that caused tonight\'s failure.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/outgoing/orders"/>
</sftp:config>`,
        },
        {
          label: 'Set workingDir to / and add the path to every operation',
          ok: false,
          note: 'The paths are still written in the XML, in more places now. The production folder is still different from the test folder, and one missed operation reads the wrong place.',
          after: `<sftp:config name="Vendor_SFTP">
  <sftp:connection host="\${sftp.host}" port="22"
      username="\${sftp.user}" password="\${secure::sftp.password}"
      workingDir="/"/>
</sftp:config>
<sftp:listener config-ref="Vendor_SFTP" directory="outgoing/orders"
    moveToDirectory="outgoing/archive"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Release 1.9.0 promoted from test to production, same build'],
      ['INFO', 'Vendor_SFTP: working directory /outgoing/orders from sftp.pickupDir'],
      ['INFO', 'orders-intakeFlow: poll /outgoing/orders, orders_0611.csv loaded and moved to /outgoing/archive'],
    ],
    cause: 'A relative workingDir depends on the folder where each server starts the session. The test server starts in a home folder, the production server in a locked folder, so the same word points to two places. The build is the same, and the difference only shows after promotion.',
    runbook: {
      quick: 'Open an interactive session as the service user on the failing server, run pwd and ls, and redeploy with the correct folder.',
      permanent: 'Use an absolute path from an environment property (sftp.pickupDir) in workingDir, and put the archive folder in a property too. Never rely on the start folder of a server.',
      where: ['src/main/mule/orders-sftp-intake.xml: workingDir of the sftp:connection', 'config-test.yaml and config-prod.yaml: sftp.pickupDir'],
      prevent: ['Add a startup check that lists the pickup folder and logs an error when it does not exist', 'Keep a table of the real folder for each server in the interface agreement']
    },
    second: {
      title: 'The first poll of the right folder loads old files',
      symptom: 'The path is right now, and 3,114 files load in one hour. Most of them are from 2024 and 2025.',
      error: 'No error: 3,114 files matched on the first poll of /outgoing/orders',
      log: [
        ['INFO', 'orders-intakeFlow: poll /outgoing/orders, 3114 files matched'],
        ['WARN', 'orders-intakeFlow: orders_20240211.csv loaded, modified 2024-02-11'],
        ['WARN', 'ORDERS_STG: 212400 rows with order_date before 2026-08-01'],
        ['INFO', 'Vendor: no backfill was requested or sent'],
      ],
      causes: [
        { label: 'The folder /outgoing/orders has never been emptied, and the listener picks every file that matches the pattern, including files from 2024 and 2025.', ok: true },
        { label: 'The vendor sent a backfill on purpose.', ok: false },
        { label: 'The path now resolves to two folders at once.', ok: false },
        { label: 'The scheduler started many polls at the same time.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-sftp-intake.xml: the sftp:matcher of the listener, and the property sftp.firstFileDate',
      fix: [
        { label: 'Raise the poll to every 5 minutes to spread the load', ok: false, note: 'The same 3,114 files still load, only more slowly.' },
        { label: 'Delete the old files from /outgoing/orders by hand', ok: false, note: 'There is no copy and no record of who removed them. Any old file placed there later is loaded again.' },
        { label: 'Load with a MERGE only', ok: false, note: 'It stops the duplicates, and the 3,000 old files are still read and loaded into the staging table.' },
        { label: 'Add updatedSince to the sftp:matcher from the property sftp.firstFileDate, set to the go-live date', ok: true, note: 'The listener skips every file older than the go-live date, now and in the future, and the date is a property so each environment sets its own.', log: [['INFO', 'orders-intakeFlow: poll /outgoing/orders, 1 file matched, 3113 older than 2026-11-03 skipped']] },
      ],
      deployed: [['INFO', 'orders-intakeFlow: matcher updatedSince 2026-11-03T00:00:00 from sftp.firstFileDate']],
      lesson: 'The old path pointed at an empty folder, so nobody knew what the right folder held. When a flow reads a folder for the first time, list it first and decide what it must ignore.',
    },
  },

  {
    id: 'sftp-list-order-overwrite',
    title: 'An older stock file overwrites the newer one',
    severity: 'P2',
    error: 'No error: stock_0900.csv is loaded after stock_1500.csv and wins',
    symptom: 'Stock levels in the store system go back to the morning values every night after a backlog.',
    story:
      'Brightmart drops a stock file every 6 hours: stock_0300.csv, stock_0900.csv, stock_1500.csv and stock_2100.csv. After a pause in the flow, 4 files wait in /upload. The flow lists the folder, then loops over the result and loads each file with an upsert, last one wins. The server returns the list in its own order, not by name, so stock_1500.csv is loaded first and stock_0300.csv last. The stock table ends with the oldest numbers, and nothing logs an error.',
    app: 'stock-sftp-intake',
    flow: {
      name: 'stock-intakeFlow',
      steps: [
        ['src', 'Scheduler', 'every 10 min'],
        ['list', 'SFTP List', '/upload, *.csv'],
        ['loop', 'For Each', 'file in the list order'],
        ['db', 'Database Bulk insert', 'STOCK_LEVEL upsert'],
        ['move', 'SFTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'loop',
    metrics: [
      { id: 'files', label: 'Files in the backlog', start: 4, broken: 0, patched: -1, fixed: -1 },
      { id: 'stale', label: 'Stores showing old stock', start: 212, broken: 0, patched: -60, fixed: -70 },
      { id: 'order', label: 'Files loaded out of order', start: 3, broken: 1, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'stock-intakeFlow: 4 files listed: stock_1500.csv, stock_0900.csv, stock_2100.csv, stock_0300.csv'],
        ['INFO', 'stock-intakeFlow: STOCK_LEVEL upsert done for stock_0300.csv (last loaded)'],
      ],
      broken: [['WARN', 'stock-intakeFlow: stock_{n}.csv loaded after a newer file, STOCK_LEVEL moved back in time']],
      patched: [['INFO', 'stock-intakeFlow: stock_{n}.csv loaded in name order']],
      fixed: [['INFO', 'stock-intakeFlow: stock_{n}.csv loaded in name order']],
      deployed: [['INFO', 'stock-intakeFlow: files sorted by name before the loop']],
    },
    evidence: [
      { title: 'The flow log of the last backlog', text: 'listed: stock_1500.csv stock_0900.csv stock_2100.csv stock_0300.csv\nloaded: stock_1500, stock_0900, stock_2100, stock_0300\nfinal value of SKU 44021 in STOCK_LEVEL: 18 (from stock_0300, the real value is 7 from stock_2100)' },
      { title: 'The flow in stock-sftp-intake.xml', text: '<flow name="stock-intakeFlow">\n  <scheduler>...</scheduler>\n  <sftp:list config-ref="Vendor_SFTP" directoryPath="/upload"/>\n  <foreach>\n    <sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>\n    <!-- upsert into STOCK_LEVEL, then sftp:move -->\n  </foreach>\n</flow>' },
    ],
    guide: {
      plain: {
        happened: 'Stock levels in the stores go back to the morning values after a backlog, and nothing logs an error.',
        why: 'The server lists the 4 waiting files in its own order, not in time order. The loop loads them in that order, and the last file loaded wins, so an older file can overwrite a newer one.',
        goal: 'Sort the listed files by name before the loop.',
      },
      terms: [
        ['Backlog', 'Files that waited because the flow was paused, so several are there at once.'],
        ['Upsert', 'A database write that updates a row if it exists and inserts it if it does not. The last write wins.'],
        ['orderBy', 'A DataWeave function that sorts a list by a value you choose.'],
        ['Sequential loop', 'A For Each handles one item after the other, in list order.'],
      ],
      tools: [
        { id: 'log', title: 'The flow log of the last backlog', relevant: true, text: 'listed:  1500, 0900, 2100, 0300\nloaded:  1500, 0900, 2100, 0300\nlast file loaded: stock_0300.csv', says: 'The files were loaded in the order the server gave. The oldest file came last.' },
        { id: 'table', title: 'Database: SKU 44021 in STOCK_LEVEL', relevant: true, text: 'value in STOCK_LEVEL: 18  (from stock_0300.csv)\nvalue in stock_2100.csv: 7', says: 'The table holds the old number. The newest file was loaded earlier and then overwritten.' },
        { id: 'xml', title: 'The flow in stock-sftp-intake.xml', relevant: true, text: 'scheduler         every 10 min\nsftp:list         /upload\nforeach           sftp:read, upsertStockFlow\n(no sort between the list and the loop)', says: 'The loop takes the list as it comes. Nothing puts the files in order.' },
        { id: 'rm', title: 'Runtime Manager: stock-sftp-intake', relevant: false, text: 'Status: Running\nErrors in the last 24 hours: 0', says: 'The app is healthy. Every single load worked, which is why no error appears.' },
        { id: 'db', title: 'Database: the upsert statements', relevant: false, text: 'Upserts today: all succeeded\nNo locks, no failed statements', says: 'The database did what it was asked. The order of the files was wrong, not the writes.' },
        { id: 'net', title: 'Connection test from the worker', relevant: false, text: 'Connect to the vendor SFTP: ok, 37 ms\nList /upload: 4 files', says: 'The server answers and shows all 4 files. This is not a connection problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/stock-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'Before the loop, open a Transform Message (ee:transform) with output application/java. Add: <ee:transform> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/java ---',
          'Sort the list with orderBy on attributes.name. Add: payload orderBy ($.attributes.name)',
          'Close the CDATA and the three ee tags. Add: ]]></ee:set-payload> </ee:message> </ee:transform>',
        ],
        template: `<flow name="stock-intakeFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="[[freq|600000]]"/>
    </scheduling-strategy>
  </scheduler>
  <sftp:list config-ref="Vendor_SFTP" directoryPath="/upload"/>
  [[head|]]
  [[expr|]][[tail|]]
  <foreach>
    <sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>
    <flow-ref name="upsertStockFlow"/>
  </foreach>
</flow>`,
        pass: {
          head: '<ee:transform> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/java ---',
          expr: 'payload orderBy ($.attributes.name)',
          tail: ']]></ee:set-payload> </ee:message> </ee:transform>',
        },
        fields: {
          freq: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 60000 && Number(v) <= 3600000, note: 'The poll time must stay between 1 minute and 1 hour.' },
          head: { accept: (v) => /^<ee:transform>\s*<ee:message>\s*<ee:set-payload>\s*<!\[CDATA\[\s*%dw\s+2\.0\s+output\s+application\/(java|json)\s+---$/i.test(v), note: 'Before the loop, open a Transform Message (ee:transform) with output application/java.' },
          expr: { accept: (v) => /^payload\s+orderBy\s*\(\s*\$\.attributes\.name\s*\)$/i.test(v) || /^payload\s+orderBy\s+\$\.attributes\.name$/i.test(v) || /^payload\s+orderBy\s*\(\s*\w+\s*->\s*\w+\.attributes\.name\s*\)$/i.test(v), note: 'Sort the list with orderBy on attributes.name.' },
          tail: { accept: (v) => /^\]\]>\s*<\/ee:set-payload>\s*<\/ee:message>\s*<\/ee:transform>$/i.test(v), note: 'Close the CDATA and the three ee tags.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'stock-intakeFlow: 4 files listed in server order, stock_0300.csv loaded last'],
          ['WARN', 'stock-intakeFlow: STOCK_LEVEL moved back in time again'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Reload stock_2100.csv by hand so the newest numbers win', ok: true, note: 'The table now holds the 21:00 values and the stores recover. The next backlog loads in the server order again, so the problem comes back.', log: [['INFO', 'Operator copied stock_2100.csv back to /upload'], ['INFO', 'stock-intakeFlow: stock_2100.csv loaded, STOCK_LEVEL current']] },
        { label: 'Run the For Each in parallel to finish faster', ok: false, note: 'The order is even less defined. Files finish in any order, so the final values are a coin toss.', log: [['WARN', 'stock-intakeFlow: parallel loop, stock_0900.csv finished last']] },
        { label: 'Restart the application', ok: false, note: 'The list order is decided by the server, and a restart does not change it.', log: [['INFO', 'Application restarted'], ['INFO', 'stock-intakeFlow: 4 files listed in the same order']] },
      ],
      relapse: 8,
      back: [['WARN', 'Flow paused 7 hours for a deployment, 4 stock files waiting'], ['WARN', 'stock-intakeFlow: stock_0300.csv loaded last, STOCK_LEVEL moved back in time']],
    },
    permanent: {
      file: 'src/main/mule/stock-sftp-intake.xml',
      where: 'Anypoint Studio: between the SFTP List and the For Each in stock-intakeFlow',
      lang: 'xml',
      before: `<flow name="stock-intakeFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="600000"/>
    </scheduling-strategy>
  </scheduler>
  <sftp:list config-ref="Vendor_SFTP" directoryPath="/upload"/>
  <foreach>
    <sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>
    <flow-ref name="upsertStockFlow"/>
  </foreach>
</flow>`,
      options: [
        {
          label: 'Sort the list by file name before the loop, and keep the loop in order',
          ok: true,
          note: 'The file name holds the hour, so the name order is the time order and the last file loaded is the newest. The For Each is sequential by design, so the order holds from the first file to the last.',
          after: `<flow name="stock-intakeFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="600000"/>
    </scheduling-strategy>
  </scheduler>
  <sftp:list config-ref="Vendor_SFTP" directoryPath="/upload"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload orderBy ($.attributes.name)]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <foreach>
    <sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>
    <flow-ref name="upsertStockFlow"/>
  </foreach>
</flow>`,
        },
        {
          label: 'Sort the list by the modified time of each file',
          ok: false,
          note: 'The vendor often uploads a catch-up batch in one go, so several files share the same second, and the clock of the vendor server can be wrong. The order of equal times is again the server order.',
          after: `<foreach>
  <!-- the list is first sorted with: payload orderBy ($.attributes.timestamp) -->
  <sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>
  <flow-ref name="upsertStockFlow"/>
</foreach>`,
        },
        {
          label: 'Poll every minute so a backlog never builds up',
          ok: false,
          note: 'It makes a backlog less likely, and it does not remove it. After any pause or failure the files wait together again and load in the server order.',
          after: `<scheduler>
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
</scheduler>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Flow paused 7 hours for a deployment, 4 stock files waiting'],
      ['INFO', 'stock-intakeFlow: 4 files listed, sorted by name: stock_0300, stock_0900, stock_1500, stock_2100'],
      ['INFO', 'stock-intakeFlow: loaded in order, STOCK_LEVEL holds the values of stock_2100.csv'],
    ],
    cause: 'The list operation returns files in the order the server gives, which is not the order of the data. A loop that loads each file with last-one-wins then ends with whatever file came last in the list. No error happens, because every single load is correct.',
    runbook: {
      quick: 'Copy the newest file back to the pickup folder so it loads last, and check a few SKUs against the file.',
      permanent: 'Sort the listed files by file name (it carries the sequence) before the For Each, and keep the loop sequential. Do not sort by modified time when files can arrive together.',
      where: ['src/main/mule/stock-sftp-intake.xml: the step after sftp:list in stock-intakeFlow'],
      prevent: ['Store the file sequence in STOCK_LEVEL and skip a file older than the last one loaded', 'Alert when a load moves a value back in time']
    },
    second: {
      title: 'A backlog over midnight loads in the wrong order',
      symptom: 'Sorted loads work during the day. After a backlog that crossed midnight, the stores show the 21:00 stock from yesterday in place of the 03:00 stock of today.',
      error: 'No error: stock_2100.csv (yesterday) loaded after stock_0300.csv (today)',
      log: [
        ['INFO', 'stock-intakeFlow: 3 files listed, sorted by name: stock_0300.csv, stock_1500.csv, stock_2100.csv'],
        ['INFO', 'stock-intakeFlow: stock_0300.csv modified 2026-11-04 03:00 loaded first'],
        ['WARN', 'stock-intakeFlow: stock_2100.csv modified 2026-11-03 21:00 loaded last, STOCK_LEVEL moved back in time'],
      ],
      causes: [
        { label: 'The sort is not applied and the list is in server order again.', ok: false },
        { label: 'The file name holds only the hour, so over midnight the name order is not the time order.', ok: true },
        { label: 'The For Each runs in parallel now.', ok: false },
        { label: 'The clock of the vendor server is wrong.', ok: false },
      ],
      fixWhere: 'src/main/mule/stock-sftp-intake.xml: the orderBy of the Transform Message between sftp:list and foreach',
      fix: [
        { label: 'Sort by name in descending order', ok: false, note: 'The order over midnight is wrong the other way round, and the daytime order is wrong too.' },
        { label: 'Load only the last file in the list and move the others to /archive', ok: false, note: 'Each file holds the SKUs that changed in the last 6 hours. Skipping the older ones loses those changes.' },
        { label: 'Sort by the modified date first, then by the file name', ok: true, note: 'The date puts yesterday\'s files before today\'s, and the name orders the files of one day. Files that arrive in one batch with the same time still load in name order.', log: [['INFO', 'stock-intakeFlow: sorted by date and name: 2026-11-03 stock_1500, 2026-11-03 stock_2100, 2026-11-04 stock_0300']] },
        { label: 'Poll every minute so the backlog is small', ok: false, note: 'It makes a backlog over midnight less likely. It does not remove it, and a pause of a night still crosses midnight.' },
      ],
      deployed: [['INFO', 'stock-intakeFlow: files sorted by modified date, then name, before the loop']],
      lesson: 'Sorting by name worked because the hour is part of the name, and a day boundary has no hour. Ask what the sort key is made of before you trust it across a longer period.',
    },
  },

  {
    id: 'sftp-session-limit-ops',
    title: 'The server closes the session after 100 commands',
    severity: 'P2',
    error: 'SFTP:CONNECTIVITY: Connection is closed, session limit of 100 commands reached',
    symptom: 'After a long weekend, the flow fails in the middle of the backlog, at about the 33rd file, and does the same again on every run.',
    story:
      'After the weekend 400 files wait in /upload. The scheduler lists them and loops over all of them. Each file uses 3 commands on the vendor server: read, move and a delete of the marker. The vendor server closes any session after 100 commands. The loop is at the 33rd file when the session closes, and the rest of the run fails. The next run starts again with the same files at the front, so the backlog does not shrink.',
    app: 'orders-sftp-intake',
    flow: {
      name: 'orders-intakeFlow',
      steps: [
        ['src', 'Scheduler', 'every 10 min'],
        ['list', 'SFTP List', '/upload, *.csv'],
        ['loop', 'For Each', 'every file in the list'],
        ['read', 'SFTP Read and Transform', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'ORDERS_STG'],
        ['move', 'SFTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'read',
    metrics: [
      { id: 'backlog', label: 'Files waiting in /upload', start: 400, broken: 0, patched: -30, fixed: -30 },
      { id: 'failed', label: 'Runs that failed in the middle', start: 5, broken: 1, patched: 0, fixed: 0 },
      { id: 'loaded', label: 'Files loaded in the last run', start: 33, broken: 0, patched: 30, fixed: 30, max: 30 },
    ],
    logs: {
      start: [
        ['INFO', 'orders-intakeFlow: 400 files listed'],
        ['ERROR', 'orders-intakeFlow: SFTP:CONNECTIVITY Connection is closed at file 34 of 400'],
      ],
      broken: [['ERROR', 'orders-intakeFlow: SFTP:CONNECTIVITY Connection is closed at file 34 of 400, run failed']],
      patched: [['INFO', 'orders-intakeFlow: batch of 30 files loaded, {n} files left for the next run']],
      fixed: [['INFO', 'orders-intakeFlow: batch of 30 files loaded, {n} files left for the next run']],
      deployed: [['INFO', 'orders-intakeFlow: runs now take at most 30 files (90 commands)']],
    },
    evidence: [
      { title: 'Vendor sshd log', text: 'sshd: svc-mule session 7731, command count 100 reached\nsshd: MaxSessionCommands=100, closing session\nsshd: Connection closed by 10.8.0.14' },
      { title: 'The loop in orders-sftp-intake.xml', text: '<sftp:list config-ref="Vendor_SFTP" directoryPath="/upload"/>\n<foreach>\n  <sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>\n  <!-- bulk insert -->\n  <sftp:move config-ref="Vendor_SFTP" sourcePath="#[attributes.path]"\n      targetPath="/archive"/>\n</foreach>' },
    ],
    guide: {
      plain: {
        happened: 'After the weekend, the flow fails at about the 33rd file of 400 and does the same on every run.',
        why: 'Each file uses 3 commands on the vendor server, and the server closes a session after 100 commands. The run takes all files in one session, so it fails at the 34th, and the next run starts again with the same first files.',
        goal: 'Take at most 30 files in one run.',
      },
      terms: [
        ['Command limit', 'The vendor closes a session after 100 commands. Each read and each move is one command.'],
        ['Backlog', 'Files that waited, so many are there at once.'],
        ['Batch', 'A fixed number of files taken in one run. The rest wait for the next run.'],
        ['Session', 'One open connection to the SFTP server.'],
      ],
      tools: [
        { id: 'sshd', title: 'Vendor server: sshd log', relevant: true, text: 'session 7731 for svc-mule: command count 100 reached\nMaxSessionCommands=100, closing session\nconnection closed by 10.8.0.14', says: 'The server closes a session after 100 commands. The limit is a rule on their side.' },
        { id: 'log', title: 'Runtime Manager: log of orders-sftp-intake', relevant: true, text: 'INFO 400 files listed\nERROR SFTP:CONNECTIVITY Connection is closed at file 34 of 400\n(the same line on every run)', says: 'Every run stops at the same file. 33 files at 3 commands each is 99 commands.' },
        { id: 'xml', title: 'The loop in orders-sftp-intake.xml', relevant: true, text: 'sftp:list   /upload\nforeach     sftp:read, loadOrdersFlow, sftp:move\n(all listed files in one run, no cap)', says: 'The loop takes every listed file in one session. Nothing limits how many.' },
        { id: 'db', title: 'Database: ORDERS_STG', relevant: false, text: 'Inserts of the first 33 files: committed\nNo locks, no failed statements', says: 'The database works. The files that get there load correctly.' },
        { id: 'worker', title: 'Runtime Manager: memory and CPU', relevant: false, text: 'Heap used: 44%\nCPU: 18%\nRestarts: 0', says: 'The worker is healthy. This is not a resource problem.' },
        { id: 'login', title: 'Login test from the worker', relevant: false, text: 'Connect to the vendor SFTP: ok, 40 ms\nLogin as svc-mule: ok', says: 'The login works and the first files load. This is not an access problem.' },
      ],
      edit: {
        hints: [
          'Open src/main/mule/orders-sftp-intake.xml in Anypoint Studio, Configuration XML tab.',
          'After the list, open a Transform Message (ee:transform) with output application/java. Add: <ee:transform> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/java ---',
          'Sort by name and keep the first 30 files. Add: (payload orderBy ($.attributes.name))[0 to 29] default []',
          'Close the CDATA and the three ee tags. Add: ]]></ee:set-payload> </ee:message> </ee:transform>',
        ],
        template: `<flow name="orders-intakeFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="[[freq|600000]]"/>
    </scheduling-strategy>
  </scheduler>
  <sftp:list config-ref="Vendor_SFTP" directoryPath="/upload"/>
  [[head|]]
  [[expr|]][[tail|]]
  <foreach>
    <sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>
    <flow-ref name="loadOrdersFlow"/>
    <sftp:move config-ref="Vendor_SFTP" sourcePath="#[attributes.path]"
        targetPath="/archive"/>
  </foreach>
</flow>`,
        pass: {
          head: '<ee:transform> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/java ---',
          expr: '(payload orderBy ($.attributes.name))[0 to 29] default []',
          tail: ']]></ee:set-payload> </ee:message> </ee:transform>',
        },
        fields: {
          freq: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 60000 && Number(v) <= 3600000, note: 'The poll time must stay between 1 minute and 1 hour.' },
          head: { accept: (v) => /^<ee:transform>\s*<ee:message>\s*<ee:set-payload>\s*<!\[CDATA\[\s*%dw\s+2\.0\s+output\s+application\/(java|json)\s+---$/i.test(v), note: 'After the list, open a Transform Message (ee:transform) with output application/java.' },
          expr: { accept: (v) => { const m = v.match(/^\(\s*payload\s+orderBy\s*\(\s*\$\.attributes\.name\s*\)\s*\)\s*\[\s*0\s+to\s+(\d+)\s*\](\s+default\s+\[\s*\])?$/i); return Boolean(m) && Number(m[1]) + 1 <= 33 }, note: 'Sort by name and keep the first 30 files.' },
          tail: { accept: (v) => /^\]\]>\s*<\/ee:set-payload>\s*<\/ee:message>\s*<\/ee:transform>$/i.test(v), note: 'Close the CDATA and the three ee tags.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'orders-intakeFlow: 400 files listed'],
          ['ERROR', 'orders-intakeFlow: SFTP:CONNECTIVITY Connection is closed at file 34 of 400'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Brightmart to raise MaxSessionCommands to 1000 for tonight', ok: true, note: 'One session now carries all 400 files and the backlog clears. The vendor wants the limit back at 100 after the weekend, so the next backlog fails the same way.', log: [['INFO', 'Vendor: MaxSessionCommands set to 1000 (temporary)'], ['INFO', 'orders-intakeFlow: 400 files loaded in one run']] },
        { label: 'Add reconnect-forever to the connection', ok: false, note: 'A reconnection strategy helps a source that lost its connection. Inside a running For Each the error still ends the run, and the next run starts again at the same first files.', log: [['INFO', 'Redeployed with reconnect-forever'], ['ERROR', 'orders-intakeFlow: SFTP:CONNECTIVITY Connection is closed at file 34 of 400']] },
        { label: 'Poll every minute instead of every 10', ok: false, note: 'Each run still fails at the 33rd file, there are more of them. The same 33 files are read first each time.', log: [['ERROR', 'orders-intakeFlow: SFTP:CONNECTIVITY Connection is closed at file 34 of 400']] },
      ],
      relapse: 10,
      back: [['INFO', 'Vendor: MaxSessionCommands back to 100 (policy)'], ['ERROR', 'orders-intakeFlow: SFTP:CONNECTIVITY Connection is closed at file 34 of 400']],
    },
    permanent: {
      file: 'src/main/mule/orders-sftp-intake.xml',
      where: 'Anypoint Studio: between the SFTP List and the For Each in orders-intakeFlow',
      lang: 'xml',
      before: `<flow name="orders-intakeFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="600000"/>
    </scheduling-strategy>
  </scheduler>
  <sftp:list config-ref="Vendor_SFTP" directoryPath="/upload"/>
  <foreach>
    <sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>
    <flow-ref name="loadOrdersFlow"/>
    <sftp:move config-ref="Vendor_SFTP" sourcePath="#[attributes.path]"
        targetPath="/archive"/>
  </foreach>
</flow>`,
      options: [
        {
          label: 'Take a batch of 30 files per run, so a run stays under the command limit',
          ok: true,
          note: '30 files use 90 commands, under the limit of 100. A run ends cleanly and the next run takes the next 30, so a backlog of 400 clears in 14 runs without ever failing, and it keeps working if the vendor keeps the limit.',
          after: `<flow name="orders-intakeFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="600000"/>
    </scheduling-strategy>
  </scheduler>
  <sftp:list config-ref="Vendor_SFTP" directoryPath="/upload"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
(payload orderBy ($.attributes.name))[0 to 29] default []]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <foreach>
    <sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>
    <flow-ref name="loadOrdersFlow"/>
    <sftp:move config-ref="Vendor_SFTP" sourcePath="#[attributes.path]"
        targetPath="/archive"/>
  </foreach>
</flow>`,
        },
        {
          label: 'Ask the vendor to remove the command limit for good',
          ok: false,
          note: 'The vendor set the limit for a reason and will not take it away. The flow stays unable to work with a limit that any server can have.',
          after: `<!-- interface agreement: MaxSessionCommands removed for svc-mule -->
<sftp:list config-ref="Vendor_SFTP" directoryPath="/upload"/>
<foreach>
  <sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>
</foreach>`,
        },
        {
          label: 'Wrap the loop in Until Successful with 5 retries',
          ok: false,
          note: 'Each retry starts the loop from the first file on a new session, and it fails again at the 33rd. Files 1 to 33 are read again and again, and some are loaded twice.',
          after: `<until-successful maxRetries="5" millisBetweenRetries="10000">
  <foreach>
    <sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>
    <flow-ref name="loadOrdersFlow"/>
    <sftp:move config-ref="Vendor_SFTP" sourcePath="#[attributes.path]"
        targetPath="/archive"/>
  </foreach>
</until-successful>`,
        },
      ],
    },
    retest: [
      ['WARN', 'orders-intakeFlow: 380 files waiting after a vendor catch-up upload'],
      ['INFO', 'orders-intakeFlow: batch of 30 files loaded, 350 files left for the next run'],
      ['INFO', 'orders-intakeFlow: next run, batch of 30 files loaded, 320 files left, no session error'],
    ],
    cause: 'The vendor closes a session after 100 commands, and the flow handles every listed file in one session at 3 commands each. At the 34th file the session is closed, and because the list order is the same every run, the backlog never gets past the first 33 files.',
    runbook: {
      quick: 'Ask the vendor to raise the command limit for one night, then set it back. Read the vendor sshd log to find the limit.',
      permanent: 'Limit the files taken in each run so the commands stay under the limit (30 files at 3 commands), keep the order by name, and let the schedule clear the backlog over several runs.',
      where: ['src/main/mule/orders-sftp-intake.xml: the step between sftp:list and foreach in orders-intakeFlow'],
      prevent: ['Write the session limits of every vendor in the interface agreement and in the flow comments', 'Alert when the backlog in the pickup folder is above 100 files']
    },
    second: {
      title: 'The cap of 30 files a run cannot keep up',
      symptom: 'No run fails now. The backlog still grows by 70 files an hour, and the oldest order file waits almost 5 hours.',
      error: 'No error: the backlog grows, oldest file waiting 4 h 50 min (limit 60 min)',
      log: [
        ['INFO', 'orders-intakeFlow: batch of 30 files loaded, 640 files left for the next run'],
        ['INFO', 'Vendor: 250 files arrived in the last hour, the flow loaded 180 files (30 files every 10 minutes)'],
        ['WARN', 'orders-intakeFlow: oldest file waiting 4 h 50 min, limit 60 min'],
      ],
      causes: [
        { label: 'The command limit of 100 is reached again.', ok: false },
        { label: 'The sort by name puts the slowest files first.', ok: false },
        { label: 'The cap of 30 files every 10 minutes lets the flow load only 180 files an hour, and the vendor sends 250.', ok: true },
        { label: 'Files are loaded twice, so each file uses the cap twice.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-sftp-intake.xml: the fixed-frequency of the Scheduler and its disallowConcurrentExecution',
      fix: [
        { label: 'Run the Scheduler every 2 minutes with disallowConcurrentExecution="true", keeping 30 files a run', ok: true, note: 'A run still uses 90 commands, so no session closes. 30 files every 2 minutes is 900 files an hour, which clears the backlog and the night peak. A run never overlaps the last one.', log: [['INFO', 'orders-intakeFlow: batch of 30 files loaded every 2 minutes, 520 files left']] },
        { label: 'Raise the batch to 60 files', ok: false, note: 'That is 180 commands in one session, over the limit of 100. The first problem returns.', log: [['ERROR', 'orders-intakeFlow: SFTP:CONNECTIVITY Connection is closed at file 34']] },
        { label: 'Run the For Each in parallel', ok: false, note: 'More sessions open at once and the vendor allows only 2. The commands of each session still count toward the limit.' },
        { label: 'Add a second flow that lists the same folder', ok: false, note: 'Both flows list the same files and load them twice, with no end to the backlog.' },
      ],
      deployed: [['INFO', 'orders-intakeFlow: runs every 2 minutes, one at a time']],
      lesson: 'The cap kept every run under the command limit, and it also put a ceiling on how many files an hour the flow can load. Check the rate against the arrival rate whenever a fix limits the work of one run.',
    },
  },
]
