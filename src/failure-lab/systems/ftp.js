// FTP and FTPS failures: a Mule flow that reads vendor files over plain FTP or FTP over TLS, what goes wrong with
// the transfer mode, the data connection, TLS trust, big folders and rotated passwords, and the change to the flow
// or the configuration that stops it for good. The data shape is documented in systems/sftp.js.

const CONN = `<ftp:config name="Vendor_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload" passive="false"/>
</ftp:config>`

export default [
  {
    id: 'ftp-active-mode',
    title: 'Active mode fails after the move to the cloud',
    severity: 'P1',
    error: 'FTP:CONNECTIVITY: 425 Can\'t open data connection',
    symptom: 'Login works, but every listing fails. Nothing has been read since the app moved to CloudHub.',
    story:
      'Brightmart drops price files on its FTP server in /upload. price-ftp-intake ran for years on a server in the office and was moved to CloudHub last weekend with the same configuration. Since then every poll logs in and then fails on the listing. The price team says no prices changed since Saturday.',
    app: 'price-ftp-intake',
    flow: {
      name: 'price-intakeFlow',
      steps: [
        ['src', 'FTP On New or Updated File', '/upload, *.csv, active mode'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'PRICE_STG'],
        ['move', 'FTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'waiting', label: 'Files waiting in /upload', start: 6, broken: 0.25, patched: -1, fixed: -1 },
      { id: 'errors', label: 'Listing errors (425)', start: 840, broken: 2, patched: 0, fixed: 0 },
      { id: 'loaded', label: 'Price files loaded since Saturday', start: 0, broken: 0, patched: 1, fixed: 1 },
    ],
    logs: {
      start: [
        ['INFO', 'Vendor_FTP: 230 Login successful, user svc-mule'],
        ['DEBUG', 'Vendor_FTP: PORT 10,42,7,19,195,80'],
        ['ERROR', 'price-intakeFlow: FTP:CONNECTIVITY 425 Can\'t open data connection'],
      ],
      broken: [
        ['DEBUG', 'Vendor_FTP: PORT 10,42,7,19,195,{n}'],
        ['ERROR', 'price-intakeFlow: FTP:CONNECTIVITY 425 Can\'t open data connection, listing /upload failed'],
      ],
      patched: [['INFO', 'price-intakeFlow: prices_{n}.csv loaded by hand into PRICE_STG']],
      fixed: [['INFO', 'price-intakeFlow: PASV ok, prices_{n}.csv read, inserted and moved to /archive']],
      deployed: [['DEBUG', 'Vendor_FTP: 227 Entering Passive Mode']],
    },
    evidence: [
      { title: 'Vendor FTP server log', text: '23:00:01 USER svc-mule\n23:00:01 230 Login successful\n23:00:01 PORT 10,42,7,19,195,80\n23:00:21 connect to 10.42.7.19:50000 timed out\n23:00:21 425 Can\'t open data connection' },
      { title: 'The connection in global.xml', text: CONN },
      { title: 'Network team', text: 'CloudHub workers make outgoing connections only. No incoming port is open to the worker, and 10.42.7.19 is a private address.' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The app that reads price files from the Brightmart FTP server logs in fine, but every listing of the folder fails.',
        why: 'In active mode the server opens the data connection back to the app. The app now runs on CloudHub, where nothing from outside can reach it, so the server gives up.',
        goal: 'Find which setting makes the server call back, then change the connection file so the app opens the connection itself.',
      },
      terms: [
        ['Active mode', 'The FTP server opens the data connection back to the client.'],
        ['Passive mode', 'The client opens the data connection to the server, so only outgoing connections are needed.'],
        ['Data connection', 'A second connection that FTP uses to carry file lists and file content, next to the login connection.'],
        ['425', 'The FTP answer that means the server could not open the data connection.'],
        ['Private address', 'An address like 10.x.x.x that cannot be reached from outside its network.'],
      ],
      tools: [
        { id: 'server', title: 'Vendor FTP server: session of svc-mule', relevant: true, text: 'Session of svc-mule\n  login: ok\n  the client asked the server to connect to 10.42.7.19 port 50000\n  the server tried for 20 s: timed out\n  answer sent: 425 Can\'t open data connection', says: 'The login works. The server is the one trying to connect to the app, and it cannot reach that address.' },
        { id: 'xml', title: 'The connection in global.xml', relevant: true, text: 'ftp:connection  host=${ftp.host}  port=21\n  workingDir=/upload\n  passive=false', says: 'The app tells the server to call back, because passive is false.' },
        { id: 'net', title: 'Network team: the CloudHub worker', relevant: true, text: 'Worker address 10.42.7.19 (private)\n  outgoing connections: allowed\n  incoming connections: none open', says: 'The worker can call out, but nobody can call in. A callback can never arrive.' },
        { id: 'account', title: 'Vendor account svc-mule', relevant: false, text: 'Account svc-mule: active\nPassword changed: 2026-09-14\nLast login: 23:00 today, ok', says: 'The login works, so the password is not the problem.' },
        { id: 'fw', title: 'Firewall rule for port 21', relevant: false, text: 'Rule: CloudHub static IP to the FTP server, tcp/21\nStatus: allowed\nBlocked packets today: 0', says: 'The login port is open. The part that fails is the second connection, not this one.' },
        { id: 'db', title: 'Database PRICE_STG', relevant: false, text: 'Connections 2 of 20\nErrors today: 0\nLast insert: Saturday 22:14', says: 'The database is healthy. It gets nothing new because the app cannot list the folder.' },
      ],
      edit: {
        hints: [
          'Look at the passive setting of the connection. When it is off, the server has to call back to the app.',
          'Passive mode lets the app open the data connection. Take the value from a property so each environment can set it.',
          'Passive box: ${ftp.passive}. Comment box: <!-- config-prod.yaml: ftp.passive: "true" -->',
        ],
        template: `<ftp:config name="Vendor_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload" passive="[[passive|false]]"/>
</ftp:config>
[[note|]]`,
        pass: { passive: '${ftp.passive}', note: '<!-- config-prod.yaml: ftp.passive: "true" -->' },
        fields: {
          passive: { accept: (v) => /^(\$\{ftp\.passive\}|true)$/i.test(v), note: 'The connection still asks the server to open the data connection back to the worker.' },
          note: { accept: (v) => /ftp\.passive/.test(v) && /true/i.test(v), note: 'The comment must say that config-prod.yaml sets ftp.passive to "true".' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'Vendor_FTP: PORT 10,42,7,19,195,80'],
          ['ERROR', 'price-intakeFlow: FTP:CONNECTIVITY 425 Can\'t open data connection, the server still calls back to the worker'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Pull the files with an FTP client from the office server, where the old setup still works, and load them through the manual load flow', ok: true, note: 'Prices are current again tonight. Tomorrow the files land in /upload again and the cloud app still cannot list them.', log: [['INFO', 'ftp> get prices_20261102.csv (office server)'], ['INFO', 'Manual load: prices_20261102.csv into PRICE_STG']] },
        { label: 'Ask Brightmart to open port 21 to the CloudHub IP', ok: false, note: 'Port 21 is the control connection and it already works: the login succeeds. In active mode the server connects back to Mule for the data, and that is the part that fails.' },
        { label: 'Add reconnect-forever to the FTP connection', ok: false, note: 'The connection is not lost. Every new try sends the same PORT command and the server again cannot reach the worker.', log: [['WARN', 'Vendor_FTP: reconnecting'], ['ERROR', 'price-intakeFlow: FTP:CONNECTIVITY 425 Can\'t open data connection']] },
      ],
      relapse: 8,
      back: [['ERROR', 'price-intakeFlow: FTP:CONNECTIVITY 425 Can\'t open data connection'], ['WARN', 'The next price file waits again: the app still asks the server to connect back to it.']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Vendor_FTP connector configuration, General tab',
      lang: 'xml',
      before: CONN,
      options: [
        {
          label: 'Use passive mode, with the mode as a property per environment',
          ok: true,
          note: 'In passive mode Mule opens the data connection to the server, so only outgoing connections are needed. That is what a cloud worker can do. The vendor allows its passive port range from the CloudHub static IP.',
          after: `<ftp:config name="Vendor_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload" passive="\${ftp.passive}"/>
</ftp:config>
<!-- config-prod.yaml: ftp.passive: "true" -->`,
        },
        {
          label: 'Raise connectionTimeout to 120 seconds',
          ok: false,
          note: 'The server waits longer for a connection that can never be made. The listing still fails, only later.',
          after: `<ftp:config name="Vendor_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload" passive="false"
      connectionTimeout="120" connectionTimeoutUnit="SECONDS"/>
</ftp:config>`,
        },
        {
          label: 'Switch the transfer mode to ASCII',
          ok: false,
          note: 'The transfer mode decides how the bytes are sent once a data connection exists. Here the data connection is never opened.',
          after: `<ftp:config name="Vendor_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload" passive="false" transferMode="ASCII"/>
</ftp:config>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Brightmart: prices_20261104.csv uploaded to /upload'],
      ['DEBUG', 'Vendor_FTP: PASV, 227 Entering Passive Mode, data port 50112'],
      ['INFO', 'price-intakeFlow: prices_20261104.csv read, 3120 prices inserted, moved to /archive'],
    ],
    cause: 'The connection has passive="false", copied from the office setup. In active mode the server opens the data connection back to the client. A CloudHub worker has a private address and accepts no incoming connections, so the login works and every listing or read fails with 425.',
    second: {
      title: 'Passive ports run out because the listener polls every 5 seconds',
      symptom: 'Passive mode works and prices load. After about an hour the listing fails again, and it recovers by itself a few minutes later.',
      error: 'FTP:CONNECTIVITY: 425 Unable to build data connection: no free passive port',
      log: [
        ['INFO', 'Vendor_FTP: 227 Entering Passive Mode, data port 50004, login ok'],
        ['DEBUG', 'price-intakeFlow: polling /upload every 5000 ms, 720 listings in the last hour'],
        ['WARN', 'Vendor server: passive range 50000-50010, 11 of 11 ports in TIME_WAIT'],
        ['ERROR', 'price-intakeFlow: FTP:CONNECTIVITY 425 Unable to build data connection: no free passive port'],
      ],
      causes: [
        { label: 'The vendor firewall blocks the passive range from the CloudHub static IP.', ok: false },
        { label: 'The listener polls every 5 seconds, and each listing uses a new data port that the vendor server holds for 60 seconds, so the 11 ports of its range are used up.', ok: true },
        { label: 'The password of svc-mule expired during the day.', ok: false },
        { label: 'The connector went back to active mode after a reconnect.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: the scheduling strategy of the FTP listener in price-intakeFlow, frequency as a property',
      fix: [
        { label: 'Poll every 60 seconds with a fixed-frequency taken from a property', ok: true, note: 'The listener uses at most one data port a minute, and a port is free again after its 60 seconds in TIME_WAIT. The 11 ports of the vendor range are never all in use, and prices still arrive within a minute.', log: [['INFO', 'price-intakeFlow: fixed-frequency 60000 ms']] },
        { label: 'Switch back to active mode', ok: false, note: 'Active mode needs an incoming connection to the worker, which CloudHub does not allow. The first problem would be back.' },
        { label: 'Raise connectionTimeout to 120 seconds', ok: false, note: 'The server answers at once that no port is free. Waiting longer does not free a port.' },
        { label: 'Restart the application every hour', ok: false, note: 'A restart closes the app side, but the server holds each port for 60 seconds anyway, and every restart interrupts a load in progress.' },
      ],
      deployed: [['INFO', 'price-intakeFlow: polling every 60 s, 1 data port in use, no 425 in 3 hours']],
      lesson: 'Passive mode moved the load to the vendor port range, and a fast poll fills it. It only showed once the listing had worked for an hour. Count the connections a poll uses per minute against the range the vendor gives.',
    },
    runbook: {
      quick: 'Fetch the files from a host where active mode still works and load them by hand, or ask the vendor to send them by another channel for tonight.',
      permanent: 'Set passive="true" on the ftp:connection (it is the default), keep it in a property per environment, and ask the vendor to allow its passive port range from the CloudHub static IP.',
      where: ['src/main/mule/global.xml: passive on ftp:connection', 'src/main/resources/config-prod.yaml: ftp.passive'],
      prevent: ['Review every connector setting during a move to the cloud, not only hosts and passwords', 'Alert when a poll fails more than 5 times in a row, not only on the first error'],
    },
  },

  {
    id: 'ftp-ascii-mode',
    title: 'ASCII transfer corrupts gzip files',
    severity: 'P2',
    error: 'java.util.zip.ZipException: Corrupt GZIP trailer',
    symptom: 'Since the vendor started to compress its files, every file fails to unzip. The plain CSV files still worked.',
    story:
      'Bayline Carriers sends shipment status files to /upload. They were plain CSV for years. From Monday Bayline sends them as .csv.gz to save bandwidth. shipment-ftp-intake reads them, unzips them with the Compression module and loads them. Every compressed file fails, and the flow parks it in /error.',
    app: 'shipment-ftp-intake',
    flow: {
      name: 'shipment-intakeFlow',
      steps: [
        ['src', 'FTP On New or Updated File', '/upload, *.gz, transferMode ASCII'],
        ['unzip', 'Compression Decompress', 'gzip'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'SHIPMENT_STATUS'],
      ],
      handler: ['On Error Continue', 'move to /error'],
    },
    failAt: 'unzip',
    metrics: [
      { id: 'parked', label: 'Files in /error', start: 9, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'late', label: 'Shipments without a status', start: 7400, broken: 60, patched: -400, fixed: -500 },
    ],
    logs: {
      start: [['ERROR', 'shipment-intakeFlow: COMPRESSION:INVALID_ARCHIVE java.util.zip.ZipException: Corrupt GZIP trailer, status_0600.csv.gz']],
      broken: [
        ['INFO', 'shipment-intakeFlow: new file /upload/status_{n}.csv.gz, size 4.1 MB'],
        ['ERROR', 'shipment-intakeFlow: COMPRESSION:INVALID_ARCHIVE Corrupt GZIP trailer, file moved to /error'],
      ],
      patched: [['INFO', 'Manual load: status_{n}.csv loaded into SHIPMENT_STATUS']],
      fixed: [['INFO', 'shipment-intakeFlow: status_{n}.csv.gz unzipped, rows inserted, moved to /archive']],
    },
    evidence: [
      { title: 'Size of the same file', text: 'On the vendor server: status_0600.csv.gz  4,281,904 bytes\nRead by Mule:                          4,298,377 bytes' },
      { title: 'The connection in global.xml', text: '<ftp:config name="Carrier_FTP">\n  <ftp:connection host="\${ftp.host}" port="21"\n      username="\${ftp.user}" password="\${secure::ftp.password}"\n      transferMode="ASCII"/>\n</ftp:config>' },
      { title: 'Why ASCII was set', text: 'Ticket from 2019: CSV files arrived with CRLF line endings and the old parser failed. ASCII mode was set to convert them.' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The compressed shipment files from Bayline fail to unzip. The plain CSV files worked for years.',
        why: 'The connection is set to ASCII transfer, which rewrites line ending bytes on the way. A gzip file contains those bytes as data, so it arrives damaged.',
        goal: 'Find why the file the app reads is not the file on the server, then change the connection so every byte is copied unchanged.',
      },
      terms: [
        ['ASCII transfer mode', 'An FTP mode for text that changes line endings while the file travels.'],
        ['Binary transfer mode', 'An FTP mode that copies every byte as it is.'],
        ['gzip', 'A way to compress a file. One changed byte can make it unreadable.'],
        ['CRLF', 'A line ending made of two characters, used on Windows.'],
        ['Trailer', 'The check bytes at the end of a gzip file that prove it is complete.'],
      ],
      tools: [
        { id: 'size', title: 'Size of the same file on both sides', relevant: true, text: 'status_0600.csv.gz\n  on the vendor server: 4,281,904 bytes\n  read by Mule:         4,298,377 bytes', says: 'The file grew by 16,473 bytes on the way. It changes during the download.' },
        { id: 'xml', title: 'The connection in global.xml', relevant: true, text: 'ftp:connection  host=${ftp.host}  port=21\n  username=${ftp.user}\n  transferMode=ASCII', says: 'The connection transfers in ASCII mode.' },
        { id: 'ticket', title: 'Ticket archive: why ASCII was set', relevant: true, text: 'Ticket 2019\n  CSV files came with CRLF line endings and the old parser failed.\n  Fix at that time: transferMode ASCII on the connection.', says: 'ASCII was a fix for plain text files. It harms any binary file such as a gzip.' },
        { id: 'gzip', title: 'Vendor server: test of the file', relevant: false, text: 'gzip -t status_0600.csv.gz\n  result: ok, no errors', says: 'The file is fine at the source. Asking Bayline to compress it again will not help.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Memory used 38%, CPU 9%\nRestarts: 0', says: 'The worker is healthy. This is not a memory problem.' },
        { id: 'db', title: 'Database SHIPMENT_STATUS', relevant: false, text: 'Connections 1 of 10\nErrors: 0\nNo new rows since Monday 06:00', says: 'The database is fine. It gets nothing because the files fail before the insert.' },
      ],
      edit: {
        hints: [
          'Compare the size of the file on the server with the size Mule read. They are different.',
          'The connection has a transfer mode made for text. A compressed file is not text.',
          'Mode box: BINARY. Comment box: <!-- the listener reads *.gz, the CSV reader after the decompress copes with CRLF line endings -->',
        ],
        template: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      transferMode="[[mode|ASCII]]"/>
</ftp:config>
[[note|]]`,
        pass: { mode: 'BINARY', note: '<!-- the listener reads *.gz, the CSV reader after the decompress copes with CRLF line endings -->' },
        fields: {
          mode: { accept: (v) => /^binary$/i.test(v), note: 'The transfer mode still rewrites bytes inside the gzip file.' },
          note: { accept: (v) => /CRLF/i.test(v) && /<!--/.test(v), note: 'The comment must say that the CSV reader handles CRLF line endings, so ASCII mode is not needed.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'shipment-intakeFlow: new file /upload/status_0600.csv.gz, size 4.1 MB'],
          ['ERROR', 'shipment-intakeFlow: COMPRESSION:INVALID_ARCHIVE Corrupt GZIP trailer, the file is still changed during the transfer'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Download the files from /error with an FTP client in binary mode, unzip them and load them through the manual load flow', ok: true, note: 'The statuses are loaded tonight. Every new file still arrives corrupted until the connection changes.', log: [['INFO', 'ftp> binary'], ['INFO', 'ftp> get status_0600.csv.gz, 4281904 bytes, gzip test ok']] },
        { label: 'Ask Bayline to compress the files again', ok: false, note: 'The files are fine on the server. They change while Mule downloads them.' },
        { label: 'Wrap the decompress in until-successful', ok: false, note: 'Each try reads the same changed bytes. A corrupt archive is corrupt on every try.' },
      ],
      relapse: 8,
      back: [['ERROR', 'shipment-intakeFlow: COMPRESSION:INVALID_ARCHIVE Corrupt GZIP trailer, status_1200.csv.gz'], ['WARN', 'The next compressed file is corrupted again: the transfer mode is still ASCII.']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Carrier_FTP connection and the CSV reader of shipment-intakeFlow',
      lang: 'xml',
      before: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      transferMode="ASCII"/>
</ftp:config>`,
      options: [
        {
          label: 'Transfer in BINARY mode and let the CSV reader handle CRLF',
          ok: true,
          note: 'Binary mode copies the bytes as they are, so the gzip file arrives whole. The DataWeave CSV reader already accepts CRLF line endings, so the reason for ASCII mode is gone.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      transferMode="BINARY"/>
</ftp:config>
<!-- the listener reads *.gz, the CSV reader after the
     decompress copes with CRLF line endings -->`,
        },
        {
          label: 'Set outputMimeType="application/gzip" on the listener',
          ok: false,
          note: 'The mime type is a label on the payload. The bytes were already changed during the download in ASCII mode.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      transferMode="ASCII"/>
</ftp:config>
<ftp:listener config-ref="Carrier_FTP" directory="/upload"
    outputMimeType="application/gzip"/>`,
        },
        {
          label: 'Read the file with encoding UTF-8 on the connection',
          ok: false,
          note: 'An encoding applies to text. A gzip file is binary, and ASCII mode still rewrites every line feed byte inside it.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      transferMode="ASCII" controlEncoding="UTF-8"/>
</ftp:config>`,
        },
      ],
    },
    retest: [
      ['INFO', 'shipment-intakeFlow: new file /upload/status_1800.csv.gz, size 4.3 MB'],
      ['DEBUG', 'Carrier_FTP: TYPE I, 4302118 bytes read, same as on the server'],
      ['INFO', 'shipment-intakeFlow: status_1800.csv.gz unzipped, 18240 rows inserted, moved to /archive'],
    ],
    cause: 'The connection uses transferMode="ASCII", set years ago to convert line endings in text files. In ASCII mode the FTP client and server rewrite line feed bytes. A gzip file contains those bytes as data, so it is changed in transit and the trailer check fails.',
    second: {
      title: 'The weekly full file runs the worker out of memory',
      symptom: 'Daily status files load. The big Sunday file fails after a few minutes and the worker restarts.',
      error: 'java.lang.OutOfMemoryError: Java heap space',
      log: [
        ['INFO', 'shipment-intakeFlow: status_full_{n}.csv.gz read, 412 MB, size same as on the server'],
        ['DEBUG', 'shipment-intakeFlow: decompressed 2.1 GB so far, the CSV reader holds all rows in memory'],
        ['ERROR', 'shipment-intakeFlow: java.lang.OutOfMemoryError: Java heap space, worker 0.1 vCores'],
        ['WARN', 'Runtime Manager: worker restarted, status_full file parked in /error'],
      ],
      causes: [
        { label: 'The file is corrupted again by the transfer mode.', ok: false },
        { label: 'The database connection is too slow for the bulk insert.', ok: false },
        { label: 'The CSV reader loads the whole decompressed file into memory, so a 2 GB file does not fit in the heap of a small worker.', ok: true },
        { label: 'The FTP connection drops during the download of 412 MB.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: the Transform Message and the insert of shipment-intakeFlow',
      fix: [
        { label: 'Raise the worker size to 4 vCores', ok: false, note: 'It gives more heap, but a file twice as big fails too, and the cost is paid every day for one file a week.' },
        { label: 'Stream the CSV with streaming=true and a file store repeatable stream, and insert in groups with foreach batchSize', ok: true, note: 'Rows are read one block at a time and sent to the database in groups of 5000, so memory stays flat whatever the size of the file. The file store strategy spills to disk after a small buffer.' },
        { label: 'Add -XX:MaxRAMPercentage to the application properties', ok: false, note: 'A CloudHub app does not control the heap of its worker this way, and a bigger heap only delays the same failure.' },
        { label: 'Wrap the transform in until-successful', ok: false, note: 'Every try loads the same file into the same heap, so it runs out every time and costs minutes.' },
      ],
      deployed: [['DEBUG', 'shipment-intakeFlow: streaming CSV, foreach batchSize 5000, heap steady at 180 MB']],
      lesson: 'Binary mode made the gzip files readable, so the biggest one reached the decompress and the reader for the first time. Test with the largest real file, not a typical one, and stream anything that can grow.',
    },
    runbook: {
      quick: 'Download the parked files in binary mode by hand, check them with gzip -t and load them.',
      permanent: 'Use transferMode="BINARY" on the ftp:connection and handle line endings in the reader. Use one connection config per kind of file if a legacy text partner truly needs ASCII.',
      where: ['src/main/mule/global.xml: transferMode on ftp:connection'],
      prevent: ['Compare the size read with the size listed (attributes.size) before processing', 'Ask partners to announce a format change and test it in the test environment first'],
    },
  },

  {
    id: 'ftp-ftps-truststore',
    title: 'FTPS fails after the vendor renews its certificate',
    severity: 'P1',
    error: 'FTPS:CONNECTIVITY: PKIX path building failed: unable to find valid certification path to requested target',
    symptom: 'Every FTPS connection fails the TLS handshake since 06:00. The vendor says nothing changed except a new certificate.',
    story:
      'Brightmart sends invoices over FTPS (explicit TLS on port 21). invoice-ftps-intake trusts the server with a truststore that holds the vendor certificate itself. This morning Brightmart renewed its certificate, issued by a new intermediate CA. Since 06:00 no invoice has been read.',
    app: 'invoice-ftps-intake',
    flow: {
      name: 'invoice-intakeFlow',
      steps: [
        ['src', 'FTPS On New or Updated File', '/upload, *.xml'],
        ['read', 'Transform Message', 'XML to Java'],
        ['db', 'Database Insert', 'INVOICES'],
        ['move', 'FTPS Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'waiting', label: 'Invoices waiting in /upload', start: 14, broken: 0.5, patched: -1, fixed: -1 },
      { id: 'handshake', label: 'TLS handshakes failed', start: 120, broken: 2, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [['ERROR', 'Brightmart_FTPS: javax.net.ssl.SSLHandshakeException: PKIX path building failed: unable to find valid certification path to requested target']],
      broken: [
        ['DEBUG', 'Brightmart_FTPS: AUTH TLS, 234 Proceed with negotiation'],
        ['ERROR', 'invoice-intakeFlow: FTPS:CONNECTIVITY PKIX path building failed, server certificate not trusted'],
      ],
      patched: [['INFO', 'invoice-intakeFlow: inv_{n}.xml read, inserted and moved to /archive']],
      fixed: [['INFO', 'invoice-intakeFlow: inv_{n}.xml read, inserted and moved to /archive']],
      deployed: [['DEBUG', 'Brightmart_FTPS: TLS handshake ok, chain trusted up to Example Root CA in vendor-ca-prod.jks']],
    },
    evidence: [
      { title: 'openssl s_client -starttls ftp -connect ftps.brightmart.example:21', text: 'Certificate chain\n 0 s:CN = ftps.brightmart.example\n   i:CN = Example Issuing CA 2026\n 1 s:CN = Example Issuing CA 2026\n   i:CN = Example Root CA\nVerify return code: 0 (ok)' },
      { title: 'keytool -list -keystore brightmart-ftps.jks', text: 'Keystore contains 1 entry\nbrightmart-ftps-2025, trustedCertEntry\nOwner: CN=ftps.brightmart.example  Valid until: 2026-11-03' },
      { title: 'The connection in global.xml', text: '<ftps:config name="Brightmart_FTPS">\n  <ftps:connection host="\${ftps.host}" port="21"\n      username="\${ftps.user}" password="\${secure::ftps.password}">\n    <tls:context>\n      <tls:trust-store path="brightmart-ftps.jks" password="\${secure::ftps.truststorePassword}"/>\n    </tls:context>\n  </ftps:connection>\n</ftps:config>' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The app that reads invoices over secure FTP cannot connect since 06:00.',
        why: 'The app only trusts the exact server certificate that Brightmart used before. The vendor renewed it with a new issuing authority, so the app no longer trusts the server and stops the connection.',
        goal: 'Find what the app trusts, then change the connection to trust the certificate authority from a file that is set per environment.',
      },
      terms: [
        ['Certificate', 'A file that proves who a server is.'],
        ['Truststore', 'A file that holds the certificates the app trusts.'],
        ['Certificate authority (CA)', 'A company that signs certificates. If you trust the CA, you trust what it signs.'],
        ['Chain', 'The list of certificates from the server up to a root CA.'],
        ['PKIX error', 'Java says it cannot build a path from the server certificate to one it trusts.'],
      ],
      tools: [
        { id: 'chain', title: 'Check of the server with openssl', relevant: true, text: 'Server certificate\n  subject: ftps.brightmart.example\n  issued by: Example Issuing CA 2026\n  that CA issued by: Example Root CA\nChain check: ok', says: 'The vendor chain is valid, and it has a new issuing CA.' },
        { id: 'store', title: 'Truststore brightmart-ftps.jks', relevant: true, text: 'brightmart-ftps.jks, 1 entry\n  brightmart-ftps-2025: the server certificate itself\n  valid until 2026-11-03', says: 'The truststore only holds the old server certificate, not the CA that signs the new one.' },
        { id: 'xml', title: 'The connection in global.xml', relevant: true, text: 'ftps:connection  host=${ftps.host}  port=21\n  tls:trust-store  path=brightmart-ftps.jks\n  password=${secure::ftps.truststorePassword}', says: 'The path of the truststore is written in the file, and it points to the old store.' },
        { id: 'account', title: 'Invoice account on the vendor server', relevant: false, text: 'Account for invoices: active\nPassword changed: 2026-08-02\nLocked: no', says: 'The account is fine. The failure happens before the login.' },
        { id: 'port', title: 'Port 21 and the start of TLS', relevant: false, text: 'tcp/21 from the CloudHub static IP: allowed\nAUTH TLS answer: 234 Proceed with negotiation', says: 'The server answers and agrees to start TLS. The network is open.' },
        { id: 'db', title: 'Database INVOICES', relevant: false, text: 'Connections 1 of 10\nErrors: 0\nLast insert: 05:58', says: 'The database is healthy. It has no new invoices because the handshake fails.' },
      ],
      edit: {
        hints: [
          'The error says the app cannot trust the server. Look at what the truststore holds.',
          'Trust the certificate authority, not one server certificate. Take the truststore path and password from properties.',
          'Path box: ${ftps.truststore.path}. Tail box: password="${secure::ftps.truststore.password}" type="jks"/> . Comment box: <!-- config-prod.yaml: ftps.truststore.path: "truststores/vendor-ca-prod.jks" holds Example Root CA and Example Issuing CA 2026 -->',
        ],
        template: `<ftps:config name="Brightmart_FTPS">
  <ftps:connection host="\${ftps.host}" port="21"
      username="\${ftps.user}" password="\${secure::ftps.password}">
    <tls:context>
      <tls:trust-store path="[[path|brightmart-ftps.jks]]"
          [[tail|password="\${secure::ftps.truststorePassword}"/>]]
    </tls:context>
  </ftps:connection>
</ftps:config>
[[note|]]`,
        pass: {
          path: '${ftps.truststore.path}',
          tail: 'password="${secure::ftps.truststore.password}" type="jks"/>',
          note: '<!-- config-prod.yaml: ftps.truststore.path: "truststores/vendor-ca-prod.jks" holds Example Root CA and Example Issuing CA 2026 -->',
        },
        fields: {
          path: { accept: (v) => /^\$\{ftps\.truststore\.path\}$/.test(v), note: 'The path is still fixed in the file. It must come from the property ftps.truststore.path, so each environment can trust its own CA file.' },
          tail: { accept: (v) => /password\s*=\s*["']\$\{secure::ftps\.truststore\.password\}["']/.test(v) && /type\s*=\s*["']jks["']/i.test(v) && /\/>\s*$/.test(v), note: 'The password must come from the secure property ftps.truststore.password, and the store type jks must be named. End the tag with />.' },
          note: { accept: (v) => /ftps\.truststore\.path/.test(v) && /Root CA/i.test(v), note: 'The comment must name ftps.truststore.path and say that the store holds the root CA.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'Brightmart_FTPS: AUTH TLS, 234 Proceed with negotiation'],
          ['ERROR', 'invoice-intakeFlow: FTPS:CONNECTIVITY PKIX path building failed, the truststore still misses the CA of the new certificate'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Import the new server certificate into the truststore, redeploy the same version', ok: true, note: 'The handshake works again. The truststore still pins one server certificate, so the next renewal breaks it again.', log: [['INFO', 'keytool -importcert -alias brightmart-ftps-2026 -file brightmart-2026.cer'], ['INFO', 'invoice-ftps-intake redeployed with the new truststore']] },
        { label: 'Set insecure="true" on the trust store', ok: false, note: 'It connects, and it trusts any certificate, so anyone in the path can read the invoices or feed false ones. Security review rejects it.' },
        { label: 'Restart the application', ok: false, note: 'The truststore in the jar is the same after a restart. The handshake fails the same way.', log: [['INFO', 'Application restarted'], ['ERROR', 'invoice-intakeFlow: FTPS:CONNECTIVITY PKIX path building failed']] },
      ],
      relapse: 10,
      back: [['WARN', 'Brightmart rotated to a short lived certificate (90 days), new leaf certificate today'], ['ERROR', 'invoice-intakeFlow: FTPS:CONNECTIVITY PKIX path building failed']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the TLS context of the Brightmart_FTPS connection, and the properties per environment',
      lang: 'xml',
      before: `<ftps:config name="Brightmart_FTPS">
  <ftps:connection host="\${ftps.host}" port="21"
      username="\${ftps.user}" password="\${secure::ftps.password}">
    <tls:context>
      <tls:trust-store path="brightmart-ftps.jks" password="\${secure::ftps.truststorePassword}"/>
    </tls:context>
  </ftps:connection>
</ftps:config>`,
      options: [
        {
          label: 'Trust the issuing root CA in a truststore set per environment, password in secure properties',
          ok: true,
          note: 'The truststore holds the root CA that signs the chain, not one leaf certificate, so a renewal under the same CA keeps working. Path and password come from properties, so test and prod can trust different servers and the password is not in the code.',
          after: `<ftps:config name="Brightmart_FTPS">
  <ftps:connection host="\${ftps.host}" port="21"
      username="\${ftps.user}" password="\${secure::ftps.password}">
    <tls:context>
      <tls:trust-store path="\${ftps.truststore.path}"
          password="\${secure::ftps.truststore.password}" type="jks"/>
    </tls:context>
  </ftps:connection>
</ftps:config>
<!-- config-prod.yaml: ftps.truststore.path: "truststores/vendor-ca-prod.jks"
     holds Example Root CA and Example Issuing CA 2026 -->`,
        },
        {
          label: 'Remove the tls:context so the JVM default truststore is used',
          ok: false,
          note: 'The FTPS connection needs a TLS context. Without it the connector does not trust the vendor chain either, and the change is no longer visible in the project.',
          after: `<ftps:config name="Brightmart_FTPS">
  <ftps:connection host="\${ftps.host}" port="21"
      username="\${ftps.user}" password="\${secure::ftps.password}"/>
</ftps:config>`,
        },
        {
          label: 'Keep the truststore and add reconnect-forever',
          ok: false,
          note: 'Every reconnection does the same handshake against the same old certificate and fails. It only fills the log.',
          after: `<ftps:config name="Brightmart_FTPS">
  <ftps:connection host="\${ftps.host}" port="21"
      username="\${ftps.user}" password="\${secure::ftps.password}">
    <reconnection>
      <reconnect-forever frequency="30000"/>
    </reconnection>
    <tls:context>
      <tls:trust-store path="brightmart-ftps.jks" password="\${secure::ftps.truststorePassword}"/>
    </tls:context>
  </ftps:connection>
</ftps:config>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Brightmart renewed the FTPS certificate again, same issuing CA'],
      ['DEBUG', 'Brightmart_FTPS: AUTH TLS, chain verified up to Example Root CA'],
      ['INFO', 'invoice-intakeFlow: inv_{n}.xml read, inserted and moved to /archive'],
    ],
    cause: 'The truststore held the vendor server certificate itself. When the vendor renewed it, the new certificate was not in the truststore and the chain could not be built to anything trusted, so every TLS handshake failed.',
    second: {
      title: 'The data connection is refused after the handshake is trusted',
      symptom: 'Login works and the chain is trusted now. Every listing fails right after, on the data connection.',
      error: 'FTPS:CONNECTIVITY: 522 Data connection must use cached TLS session',
      log: [
        ['INFO', 'Brightmart_FTPS: AUTH TLS, chain verified up to Example Root CA, protocol TLSv1.3, login ok'],
        ['DEBUG', 'Brightmart_FTPS: 227 Entering Passive Mode, data port 50210'],
        ['WARN', 'Brightmart_FTPS: data connection opened with a new TLS session'],
        ['ERROR', 'invoice-intakeFlow: FTPS:CONNECTIVITY 522 Data connection must use cached TLS session'],
      ],
      causes: [
        { label: 'The truststore still misses the issuing CA of the vendor.', ok: false },
        { label: 'The connection is in active mode and the server cannot reach the worker.', ok: false },
        { label: 'The password of the invoice account was rotated.', ok: false },
        { label: 'The data connection starts a new TLS 1.3 session, and the vendor server only accepts the session of the control connection.', ok: true },
      ],
      fixWhere: 'Anypoint Studio: the tls:context of the Brightmart_FTPS connection, enabled protocols as a property',
      fix: [
        { label: 'Add the vendor server certificate to the truststore again', ok: false, note: 'The chain is already trusted. The failure happens after the handshake of the control channel, on the data channel.' },
        { label: 'Set insecure="true" on the trust store', ok: false, note: 'Trust is not the problem, and it would accept any certificate.' },
        { label: 'Limit enabledProtocols to TLSv1.2 on the tls:context, as a property', ok: true, note: 'In TLS 1.2 the data connection resumes the session of the control connection, as the vendor server expects. In TLS 1.3 the session ticket comes after the handshake and the server sees a new session.' },
        { label: 'Switch the connection to plain FTP on port 21', ok: false, note: 'The invoices would travel without encryption, and the vendor refuses plain logins.' },
      ],
      deployed: [['DEBUG', 'Brightmart_FTPS: TLSv1.2, data connection reuses the TLS session, 226 Transfer complete']],
      lesson: 'The old error stopped the connection at the first handshake, so the data channel was never tried. After a trust fix, test a full file read and not only the login.',
    },
    runbook: {
      quick: 'Import the new certificate (or its CA) into the truststore and redeploy.',
      permanent: 'Trust the CA that issues the vendor certificate, keep the truststore path and password in properties per environment, the password as a secure property.',
      where: ['src/main/mule/global.xml: tls:context of ftps:connection', 'src/main/resources/truststores/ and config-<env>.yaml, secure-<env>.yaml'],
      prevent: ['Track every partner certificate expiry date and ask for the new chain 30 days before', 'A test connection in the test environment as soon as the vendor shares the new chain'],
    },
  },

  {
    id: 'ftp-huge-listing',
    title: 'The listing of a huge folder times out',
    severity: 'P2',
    error: 'FTP:CONNECTIVITY: Read timed out while listing /',
    symptom: 'Polls take minutes and then time out. Files are read hours late or not at all.',
    story:
      'orders-ftp-intake reads order files from Brightmart. The listener points at the root folder, and the vendor keeps 7 years of files in /archive and /history under it. That is now 410,000 files. Each poll lists all of them before it finds the 3 new files in /upload.',
    app: 'orders-ftp-intake',
    flow: {
      name: 'orders-intakeFlow',
      steps: [
        ['src', 'FTP On New or Updated File', 'directory /, recursive, *.csv'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'ORDERS_STG'],
        ['move', 'FTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'poll', label: 'Seconds per poll', start: 240, broken: 4, patched: -40, fixed: -60, max: 600 },
      { id: 'late', label: 'Files more than 1 hour late', start: 11, broken: 0.25, patched: -1, fixed: -1 },
    ],
    logs: {
      start: [['WARN', 'orders-intakeFlow: listing of / took 238 s, 410212 entries, 3 matched']],
      broken: [
        ['DEBUG', 'Vendor_FTP: LIST /history/2021/05, 4410 entries'],
        ['ERROR', 'orders-intakeFlow: FTP:CONNECTIVITY Read timed out while listing /, poll aborted'],
      ],
      patched: [['INFO', 'orders-intakeFlow: listing of / took 21 s, orders_{n}.csv read']],
      fixed: [['INFO', 'orders-intakeFlow: listing of /upload took 0.4 s, orders_{n}.csv read and moved']],
    },
    evidence: [
      { title: 'Folder sizes on the vendor server', text: '/upload       3 files\n/archive  212,904 files\n/history 197,305 files' },
      { title: 'The listener in orders-intake.xml', text: '<ftp:listener config-ref="Vendor_FTP" directory="/"\n    moveToDirectory="/archive">\n  <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>\n  <ftp:matcher filenamePattern="*.csv"/>\n</ftp:listener>' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The app that reads order files times out while it lists the vendor folder, and the files are read hours late.',
        why: 'The app lists the root folder and every folder under it. The vendor keeps 410,212 old files there, and only 3 new files wait in /upload.',
        goal: 'Find what the app lists, then point it at the one folder that receives files and make it ignore the rest.',
      },
      terms: [
        ['Listener', 'The start of a flow that checks a folder for new files again and again.'],
        ['Recursive', 'The listing also looks inside every folder below the one you name.'],
        ['Matcher', 'A filter on file names that is applied after the listing is made.'],
        ['Poll', 'One check of the folder by the listener.'],
        ['Read timeout', 'How long the app waits for an answer before it gives up.'],
      ],
      tools: [
        { id: 'sizes', title: 'Folder sizes on the vendor server', relevant: true, text: '/upload     3 files\n/archive    212,904 files\n/history    197,305 files\nTotal under /: 410,212 files', says: 'Only 3 files are new. Everything else is old history.' },
        { id: 'xml', title: 'The listener in orders-intake.xml', relevant: true, text: 'ftp:listener  directory=/\n  moveToDirectory=/archive\n  fixed-frequency 60000 ms\n  matcher filenamePattern=*.csv', says: 'The listener starts at the root, so it walks every folder. The matcher only filters afterwards.' },
        { id: 'log', title: 'Application log of the polls', relevant: true, text: 'listing of / took 238 s, 410212 entries, 3 matched\nLIST /history/2021/05, 4410 entries\nRead timed out while listing /', says: 'Each poll lists 410,212 entries to find 3 files, and then it times out.' },
        { id: 'ping', title: 'Network speed to the vendor', relevant: false, text: 'Ping: 38 ms\nPacket loss: 0%', says: 'The network is fast. The time goes into the listing itself.' },
        { id: 'login', title: 'Login and account', relevant: false, text: 'Login ok, 0.3 s\nAccount svc-mule: active', says: 'The login works and is fast.' },
        { id: 'db', title: 'Database ORDERS_STG', relevant: false, text: 'Connections 1 of 10\nErrors: 0\nLoad: light', says: 'The database is healthy and waits for files.' },
      ],
      edit: {
        hints: [
          'The listener starts at the root folder. Think about how many entries it has to list.',
          'Point it at the folder that receives files, stop it from walking the folders below, and let the matcher keep only order files.',
          'Folder: /upload. Attribute box: recursive="false". Matcher box: <ftp:matcher filenamePattern="orders_*.csv" directories="EXCLUDE" notUpdatedInTheLast="30" timeUnit="SECONDS"/>. Leave the frequency as it is.',
        ],
        template: `<ftp:listener config-ref="Vendor_FTP" directory="[[dir|/]]"
    [[rec|]]
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="[[freq|60000]]"/>
  </scheduling-strategy>
  [[matcher|<ftp:matcher filenamePattern="*.csv"/>]]
</ftp:listener>`,
        pass: {
          dir: '/upload',
          rec: 'recursive="false"',
          matcher: '<ftp:matcher filenamePattern="orders_*.csv" directories="EXCLUDE" notUpdatedInTheLast="30" timeUnit="SECONDS"/>',
        },
        fields: {
          dir: { accept: (v) => /^\/upload\/?$/.test(v), note: 'The listener still starts at a folder that holds the history. It must start at /upload.' },
          rec: { accept: (v) => /^recursive\s*=\s*["']false["']$/i.test(v), note: 'The listing still walks into every folder below. Add recursive="false".' },
          freq: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 10000, note: 'A poll every few seconds would load the vendor server for no gain. Keep 10 seconds or more.' },
          matcher: { accept: (v) => /<ftp:matcher\b/.test(v) && /filenamePattern\s*=\s*["']orders_\*/.test(v) && /notUpdatedInTheLast\s*=\s*["']\d+["']/.test(v), note: 'The matcher must keep only order files (orders_*) and skip a file that changed in the last seconds.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'Vendor_FTP: LIST /history/2021/05, 4410 entries'],
          ['ERROR', 'orders-intakeFlow: FTP:CONNECTIVITY Read timed out while listing /, poll aborted'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Brightmart to move /history off the server for now', ok: true, note: 'The listing halves and the polls finish again. The listener still walks every folder, and /archive keeps growing by a few hundred files a day.', log: [['INFO', 'Vendor: /history moved to cold storage, 197305 files']] },
        { label: 'Raise the response timeout to 30 minutes', ok: false, note: 'The poll stops timing out and takes 30 minutes instead. Files are still late, and the vendor server is busy all night.' },
        { label: 'Poll every 10 minutes in place of every minute', ok: false, note: 'Each poll still lists 410,000 entries and times out. Fewer polls means fewer failures, not a working poll.' },
      ],
      relapse: 10,
      back: [['WARN', 'orders-intakeFlow: listing of / took 190 s, /archive now 260,000 files'], ['ERROR', 'orders-intakeFlow: FTP:CONNECTIVITY Read timed out while listing /']],
    },
    permanent: {
      file: 'src/main/mule/orders-intake.xml',
      where: 'Anypoint Studio: the FTP listener of orders-intakeFlow',
      lang: 'xml',
      before: `<ftp:listener config-ref="Vendor_FTP" directory="/"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <ftp:matcher filenamePattern="*.csv"/>
</ftp:listener>`,
      options: [
        {
          label: 'Point the listener at /upload only, not recursive, with a tighter matcher',
          ok: true,
          note: 'The listener is recursive by default, so directory="/" walks every folder. directory="/upload" with recursive="false" lists 3 files. The matcher keeps only order files, and moving them to /archive keeps /upload small.',
          after: `<ftp:listener config-ref="Vendor_FTP" directory="/upload"
    recursive="false" moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <ftp:matcher filenamePattern="orders_*.csv"
      directories="EXCLUDE" notUpdatedInTheLast="30"
      timeUnit="SECONDS"/>
</ftp:listener>`,
        },
        {
          label: 'Keep directory="/" and add a matcher filenamePattern="orders_*.csv"',
          ok: false,
          note: 'A matcher filters after the listing. The listener still lists all 410,000 entries in every folder before it throws them away.',
          after: `<ftp:listener config-ref="Vendor_FTP" directory="/"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <ftp:matcher filenamePattern="orders_*.csv"/>
</ftp:listener>`,
        },
        {
          label: 'Add a pooling profile with 5 connections',
          ok: false,
          note: 'More connections do not make one listing faster. The poll is one long LIST over one data connection.',
          after: `<ftp:listener config-ref="Vendor_FTP" directory="/"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="60000"/>
  </scheduling-strategy>
  <ftp:matcher filenamePattern="*.csv"/>
</ftp:listener>
<!-- global.xml: <pooling-profile maxActive="5"/> -->`,
        },
      ],
    },
    retest: [
      ['INFO', 'Vendor: month-end, /archive grows to 260,000 files'],
      ['DEBUG', 'orders-intakeFlow: LIST /upload, 4 entries, 0.5 s'],
      ['INFO', 'orders-intakeFlow: orders_{n}.csv read and moved to /archive'],
    ],
    cause: 'The listener points at the root folder and is recursive by default, so every poll lists every file the vendor ever kept. The listing grows each day until it takes longer than the read timeout.',
    second: {
      title: 'A corrected file with the same name is never moved and loads again every minute',
      symptom: 'A corrected order file arrives with the name of a file already in /archive. It is loaded again at every poll, and the staging table fills with copies.',
      error: 'FTP:FILE_ALREADY_EXISTS: 553 /archive/orders_20261104.csv: file exists, move failed',
      log: [
        ['INFO', 'orders-intakeFlow: orders_{n}.csv read, 4120 rows inserted'],
        ['ERROR', 'orders-intakeFlow: FTP:FILE_ALREADY_EXISTS 553 move to /archive failed, orders_{n}.csv stays in /upload'],
        ['DEBUG', 'orders-intakeFlow: LIST /upload, 4 entries, 0.5 s, orders_{n}.csv uploaded once at 02:10, unchanged'],
        ['WARN', 'orders-intakeFlow: ORDERS_STG holds 17 copies of orders_{n}.csv'],
      ],
      causes: [
        { label: 'A file with the same name is already in /archive and the move does not overwrite it, so the file stays in /upload and is read at every poll.', ok: true },
        { label: 'The listener lists the whole root folder again.', ok: false },
        { label: 'The vendor uploads the same file again every minute.', ok: false },
        { label: 'The listing is too slow and the poll runs twice.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: the FTP listener of orders-intakeFlow, the post processing settings',
      fix: [
        { label: 'Delete the old file in /archive by hand before each correction', ok: false, note: 'It depends on someone knowing about each correction, and the next one meets the same wall.' },
        { label: 'Set autoDelete="true" in place of the move', ok: false, note: 'The file is deleted, so the archive copy is gone and corrections can no longer be checked.' },
        { label: 'Add watermarkEnabled="true" and keep the move as it is', ok: false, note: 'A failed move still leaves the file in /upload, and a corrected file has a new update time, so it is read and fails to move again.' },
        { label: 'Move with renameTo that adds the time to the name, so every archive name is unique', ok: true, note: 'The archive keeps the first file and the correction side by side, and the move never meets an existing name. The file leaves /upload after its first read.' },
      ],
      deployed: [['INFO', 'orders-intakeFlow: orders_20261104.csv moved to /archive as orders_20261104_0215.csv']],
      lesson: 'The first fix relies on the move to keep /upload small. A move that fails brings the old trouble back in a new form: the same file read again and again. Give every archived file a unique name.',
    },
    runbook: {
      quick: 'Ask the vendor to move old folders away, so the listing finishes again.',
      permanent: 'Listen on the one folder that receives files, with recursive="false" and a matcher on the name. Move each file away after reading so the folder stays small.',
      where: ['src/main/mule/orders-intake.xml: directory, recursive and ftp:matcher of the listener'],
      prevent: ['Log the listing time and alert above 10 seconds', 'Agree a retention rule with the vendor for /archive'],
    },
  },

  {
    id: 'ftp-password-rotation',
    title: 'Vendor rotates the password, the app locks the account',
    severity: 'P1',
    error: 'FTP:CONNECTIVITY: 530 Login incorrect',
    symptom: 'After the 90 day password change the login fails, and the retries lock the account for every environment.',
    story:
      'Brightmart rotates FTP passwords every 90 days. orders-ftp-intake has the password in config.yaml, in plain text, the same file for dev, test and prod. Brightmart changed it at 01:00. The app retried every 5 seconds and after 10 failures Brightmart locked the account, which test also uses.',
    app: 'orders-ftp-intake',
    flow: {
      name: 'orders-intakeFlow',
      steps: [
        ['src', 'FTP On New or Updated File', '/upload, *.csv'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'ORDERS_STG'],
        ['move', 'FTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'logins', label: 'Failed logins', start: 10, broken: 3, patched: 0, fixed: 0 },
      { id: 'waiting', label: 'Files waiting in /upload', start: 3, broken: 0.25, patched: -1, fixed: -1 },
    ],
    logs: {
      start: [['ERROR', 'Vendor_FTP: FTP:CONNECTIVITY 530 Login incorrect'], ['WARN', 'Vendor: account svc-mule locked after 10 failed logins']],
      broken: [
        ['WARN', 'Vendor_FTP: reconnecting in 5000 ms'],
        ['ERROR', 'Vendor_FTP: FTP:CONNECTIVITY 530 Login incorrect, account locked'],
      ],
      patched: [['INFO', 'orders-intakeFlow: orders_{n}.csv read and moved']],
      fixed: [['INFO', 'orders-intakeFlow: orders_{n}.csv read and moved']],
    },
    evidence: [
      { title: 'src/main/resources/config.yaml', text: 'ftp:\n  host: "ftp.brightmart.example"\n  user: "svc-mule"\n  password: "plain-text-sample"' },
      { title: 'The connection in global.xml', text: '<ftp:config name="Vendor_FTP">\n  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"\n      password="\${ftp.password}">\n    <reconnection>\n      <reconnect-forever frequency="5000"/>\n    </reconnection>\n  </ftp:connection>\n</ftp:config>' },
      { title: 'Mail from Brightmart', text: 'The new password for svc-mule is in the shared vault. The account is unlocked on request, at most twice a month.' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The vendor changed the FTP password and the app could not log in. Its retries then locked the account for every environment.',
        why: 'The password sits in a plain file that dev, test and prod share. The app retries every 5 seconds without end, so 10 wrong tries lock the account in under a minute.',
        goal: 'Find where the password and the retries come from, then move the password to encrypted files per environment and make the retries few and slow.',
      },
      terms: [
        ['Rotation', 'The vendor changes the password on a schedule, here every 90 days.'],
        ['Secure properties', 'A file whose values are encrypted. The app decrypts them with a key.'],
        ['Reconnect forever', 'A setting that retries again and again with no end.'],
        ['Account lock', 'The server blocks the account after too many wrong logins.'],
        ['Hidden property', 'A setting in Runtime Manager that is not shown in clear text.'],
      ],
      tools: [
        { id: 'yaml', title: 'config.yaml in the project', relevant: true, text: 'src/main/resources/config.yaml, used by dev, test and prod\n  ftp.host      ftp.brightmart.example\n  ftp.user      svc-mule\n  ftp.password  plain-text-sample (readable by anyone with access to git)', says: 'The password is in clear text, and one file serves every environment.' },
        { id: 'xml', title: 'The connection in global.xml', relevant: true, text: 'ftp:connection  password=${ftp.password}\n  reconnection: reconnect-forever, every 5000 ms', says: 'The app retries every 5 seconds forever, so it keeps sending the old password.' },
        { id: 'mail', title: 'Mail from Brightmart', relevant: true, text: 'Password of svc-mule rotated at 01:00. The new value is in the shared vault.\n10 failed logins lock the account.\nUnlock on request, at most twice a month.', says: 'Ten wrong logins lock the account and an unlock is limited. Retrying fast is dangerous.' },
        { id: 'port', title: 'Vendor server: ports and load', relevant: false, text: 'tcp/21 reachable from CloudHub\nServer load: 4%', says: 'The server is up and reachable. The refusal is about the login.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Status: Started\nCPU 2%, memory 41%\nRestarts: 0', says: 'The app itself is healthy.' },
        { id: 'db', title: 'Database ORDERS_STG', relevant: false, text: 'Connections 1 of 10\nErrors: 0', says: 'The database is fine and waits for files.' },
      ],
      edit: {
        hints: [
          'Two things did the damage: a plain password shared by all environments, and a retry that never stops.',
          'Keep the password in encrypted secure properties per environment, and use a reconnection with a few slow tries.',
          'File: config-${env}.yaml. Password: ${secure::ftp.password}. Reconnect: <reconnect count="3" frequency="300000"/>. Add the secure properties config and a comment on secure.key.',
        ],
        template: `<configuration-properties file="[[cfg|config.yaml]]"/>
[[sec|]]
<ftp:config name="Vendor_FTP">
  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"
      password="[[pw|\${ftp.password}]]">
    <reconnection>
      [[rec|<reconnect-forever frequency="5000"/>]]
    </reconnection>
  </ftp:connection>
</ftp:config>
[[note|]]`,
        pass: {
          cfg: 'config-${env}.yaml',
          sec: '<secure-properties:config name="Secure_Props" file="secure-${env}.yaml" key="${secure.key}"> <secure-properties:encrypt algorithm="AES" mode="CBC"/> </secure-properties:config>',
          pw: '${secure::ftp.password}',
          rec: '<reconnect count="3" frequency="300000"/>',
          note: '<!-- mule-artifact.json: "secureProperties": ["secure.key"] -->',
        },
        fields: {
          cfg: { accept: (v) => /^config-\$\{[\w.]+\}\.yaml$/.test(v), note: 'One file still serves every environment. The file name must contain the environment property, such as config-${env}.yaml.' },
          sec: { accept: (v) => /<secure-properties:config\b/.test(v) && /file\s*=\s*["']secure-\$\{[\w.]+\}\.yaml["']/.test(v) && /key\s*=\s*["']\$\{[\w.]+\}["']/.test(v) && /secure-properties:encrypt/.test(v), note: 'Add the secure properties config with an encrypted file per environment, a key taken from a property, and the encrypt settings.' },
          pw: { accept: (v) => /^\$\{secure::[\w.]+\}$/.test(v), note: 'The password is still read as a plain property. Read it as a secure property, with the secure:: prefix.' },
          rec: { accept: (v) => { const c = /count\s*=\s*["'](\d+)["']/.exec(v); const f = /frequency\s*=\s*["'](\d+)["']/.exec(v); return /<reconnect\s/.test(v) && !/forever/.test(v) && Boolean(c) && Boolean(f) && Number(c[1]) <= 5 && Number(f[1]) >= 60000 }, note: 'The retries must end after a few tries, at least a minute apart, so a wrong password cannot lock the account.' },
          note: { accept: (v) => /secure\.key/.test(v) && /secureProperties/.test(v), note: 'The comment must say that secure.key is listed under secureProperties in mule-artifact.json, so it stays hidden.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'Vendor_FTP: reconnecting in 5000 ms'],
          ['ERROR', 'Vendor_FTP: FTP:CONNECTIVITY 530 Login incorrect, the account is locked again'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Stop the app, ask Brightmart to unlock the account, set ftp.password in Runtime Manager Properties and start the app', ok: true, note: 'A property set in Runtime Manager overrides the yaml, so the app logs in tonight. The plain password is still in git, and the next rotation needs the same night call.', log: [['INFO', 'Vendor: account svc-mule unlocked'], ['INFO', 'Runtime Manager: property ftp.password updated, application restarted']] },
        { label: 'Restart the application', ok: false, note: 'It logs in with the same old password, fails, and keeps the account locked.', log: [['INFO', 'Application restarted'], ['ERROR', 'Vendor_FTP: 530 Login incorrect']] },
        { label: 'Edit config.yaml with the new password and redeploy now', ok: false, note: 'The account is still locked, so the new password fails too until Brightmart unlocks it. And a new plain password goes into git.' },
      ],
      relapse: 10,
      back: [['WARN', 'Brightmart: 90 days later, password rotated again'], ['ERROR', 'Vendor_FTP: 530 Login incorrect, account locked after 10 tries']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: Global Elements (Secure Properties Config) and the Vendor_FTP connection',
      lang: 'xml',
      before: `<configuration-properties file="config.yaml"/>
<ftp:config name="Vendor_FTP">
  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"
      password="\${ftp.password}">
    <reconnection>
      <reconnect-forever frequency="5000"/>
    </reconnection>
  </ftp:connection>
</ftp:config>`,
      options: [
        {
          label: 'Encrypted secure properties per environment, the key as a hidden property, and a reconnection that cannot lock the account',
          ok: true,
          note: 'Each environment reads its own secure-<env>.yaml, so test no longer shares the prod account. The key is a hidden property in Runtime Manager. At rotation the ops team changes one encrypted value and redeploys. Reconnecting 3 times, 5 minutes apart, stays far below the vendor lock limit.',
          after: `<configuration-properties file="config-\${env}.yaml"/>
<secure-properties:config name="Secure_Props"
    file="secure-\${env}.yaml" key="\${secure.key}">
  <secure-properties:encrypt algorithm="AES" mode="CBC"/>
</secure-properties:config>
<ftp:config name="Vendor_FTP">
  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"
      password="\${secure::ftp.password}">
    <reconnection>
      <reconnect count="3" frequency="300000"/>
    </reconnection>
  </ftp:connection>
</ftp:config>
<!-- mule-artifact.json: "secureProperties": ["secure.key"] -->`,
        },
        {
          label: 'Write the password in the connection itself so it is not in a yaml file',
          ok: false,
          note: 'The password is still in git, now in the XML, and changing it needs a code change, a build and a deploy in every environment.',
          after: `<ftp:config name="Vendor_FTP">
  <ftp:connection host="ftp.brightmart.example" username="svc-mule"
      password="plain-text-sample">
    <reconnection>
      <reconnect-forever frequency="5000"/>
    </reconnection>
  </ftp:connection>
</ftp:config>`,
        },
        {
          label: 'Keep the plain config.yaml and reconnect every 1 second so it recovers faster',
          ok: false,
          note: 'A wrong password does not recover by trying. Faster retries lock the account in 10 seconds in place of 50.',
          after: `<configuration-properties file="config.yaml"/>
<ftp:config name="Vendor_FTP">
  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"
      password="\${ftp.password}">
    <reconnection>
      <reconnect-forever frequency="1000"/>
    </reconnection>
  </ftp:connection>
</ftp:config>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Brightmart: password for svc-mule rotated, new value in the shared vault'],
      ['INFO', 'Ops: secure-prod.yaml ftp.password encrypted with the new value, redeployed in 4 minutes'],
      ['WARN', 'Vendor_FTP: 530 Login incorrect between rotation and redeploy, reconnect 1 of 3 in 300 s'],
      ['INFO', 'Vendor_FTP: login ok, account never locked, orders-intakeFlow polling again'],
    ],
    cause: 'The password was in a plain yaml file shared by all environments, so a rotation needs a code change. The reconnection retried every 5 seconds forever, so a wrong password reached the vendor lock limit in under a minute and locked the account for test as well.',
    second: {
      title: 'The test environment has no secure file and fails at start',
      symptom: 'Production runs on the encrypted password. The next deployment to the test environment stops at start.',
      error: 'MULE: Cannot find configuration property value for key: secure::ftp.password',
      log: [
        ['INFO', 'Runtime Manager: orders-ftp-intake deploying to Test, env=test'],
        ['DEBUG', 'orders-ftp-intake: reading config-test.yaml and secure-test.yaml'],
        ['ERROR', 'orders-ftp-intake: secure-test.yaml not found in the application, property secure.key is not set in Test'],
        ['ERROR', 'Runtime Manager: deployment failed, application not started'],
      ],
      causes: [
        { label: 'The encryption algorithm of the secure properties config is wrong.', ok: false },
        { label: 'The vendor locked the test account again.', ok: false },
        { label: 'The first fix built the secure file and the key for prod only. Test has no secure-test.yaml and no secure.key property.', ok: true },
        { label: 'The vault password changed again.', ok: false },
      ],
      fixWhere: 'src/main/resources for the new file, and Runtime Manager Properties of the Test environment',
      fix: [
        { label: 'Add secure-test.yaml encrypted with its own key, set secure.key as a hidden property in Test, and use a separate test account', ok: true, note: 'Every environment has its own file, key and account, as the first fix meant. Test no longer depends on the prod secret.' },
        { label: 'Copy secure-prod.yaml and the prod key into Test', ok: false, note: 'Test then holds the prod password and uses the prod account, the sharing the first problem warned about.' },
        { label: 'Point the Test deployment back to config.yaml with the plain password', ok: false, note: 'The plain file left git for good reason. This puts the password back in the code.' },
        { label: 'Set the reconnection of the connection to count 0', ok: false, note: 'It has no effect on a property that cannot be read. The app fails before any connection exists.' },
      ],
      deployed: [['INFO', 'orders-ftp-intake: Test started, secure-test.yaml decrypted with the Test key, login ok as svc-mule-test']],
      lesson: 'The first fix moved the secret into files per environment, but it was only built and tried in prod. After a configuration change, deploy to every environment and check that each one has its own file, key and account.',
    },
    runbook: {
      quick: 'Stop the app before the retries go on, get the account unlocked, override ftp.password in Runtime Manager Properties and start it.',
      permanent: 'Move credentials to secure-<env>.yaml encrypted with the Secure Properties module, a key per environment set as a hidden property, and a reconnection with few, slow tries for a source whose server locks accounts.',
      where: ['src/main/mule/global.xml: secure-properties:config and ftp:connection', 'src/main/resources/secure-<env>.yaml', 'Runtime Manager: Properties, secure.key as a hidden property'],
      prevent: ['A separate account per environment', 'A calendar reminder 7 days before each vendor rotation, and the runbook step to update the secure value'],
    },
  },

  {
    id: 'ftp-filename-encoding',
    title: 'Files with accented letters in the name cannot be moved',
    severity: 'P2',
    error: 'FTP:FILE_DOES_NOT_EXIST: 550 /upload/POD_M??ller Soehne_20261103.csv: No such file or directory',
    symptom: 'Files with an accented letter in the name stay in /upload after they are loaded. Files with plain names move to /archive as usual.',
    story:
      'Bayline Carriers sends proof of delivery files named after the receiving customer, such as POD_Müller Soehne_20261103.csv. pod-ftp-intake reads them, loads the events and moves the file to /archive. Since Bayline added customers in Germany and France, every file with an accented letter or a space is read and loaded, and then the move fails with 550. The files pile up in /upload.',
    app: 'pod-ftp-intake',
    flow: {
      name: 'pod-intakeFlow',
      steps: [
        ['src', 'FTP On New or Updated File', '/upload, POD_*.csv'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'POD_EVENTS'],
        ['move', 'FTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'move',
    metrics: [
      { id: 'stuck', label: 'Files stuck in /upload', start: 4, broken: 0.5, patched: -1, fixed: -1 },
      { id: 'errors', label: 'Move errors (550)', start: 30, broken: 3, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [['ERROR', 'pod-intakeFlow: FTP:FILE_DOES_NOT_EXIST 550 /upload/POD_M??ller Soehne_20261103.csv: No such file or directory']],
      broken: [
        ['INFO', 'pod-intakeFlow: POD_M??ller Soehne_{n}.csv read, 212 events inserted'],
        ['ERROR', 'pod-intakeFlow: FTP:FILE_DOES_NOT_EXIST 550 move to /archive failed, file name not found on the server'],
      ],
      patched: [['INFO', 'pod-intakeFlow: POD_{n}.csv read, inserted and moved to /archive']],
      fixed: [['INFO', 'pod-intakeFlow: POD_Müller Soehne_{n}.csv read, inserted and moved to /archive']],
      deployed: [['DEBUG', 'Carrier_FTP: FEAT lists UTF8, control encoding UTF-8']],
    },
    evidence: [
      { title: 'Vendor FTP server log', text: '02:04:11 LIST /upload\n02:04:12 RETR /upload/POD_M\\xc3\\xbcller Soehne_20261103.csv  (226 ok)\n02:04:13 RNFR /upload/POD_M\\xc3\\x83\\xc2\\xbcller Soehne_20261103.csv\n02:04:13 550 No such file or directory\n02:04:13 FEAT: UTF8 is on' },
      { title: 'The connection in global.xml', text: '<ftp:config name="Carrier_FTP">\n  <ftp:connection host="\${ftp.host}" port="21"\n      username="\${ftp.user}" password="\${secure::ftp.password}"\n      workingDir="/upload"/>\n</ftp:config>' },
      { title: 'Folder listing as the worker sees it', text: 'POD_20261103_0001.csv\nPOD_M??ller Soehne_20261103.csv\nPOD_Caf??_Rive_20261103.csv' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'Proof of delivery files with an accented letter in the name load fine, but they cannot be moved to /archive and pile up in /upload.',
        why: 'The server sends file names in UTF-8, and the connection reads them with another character set. The name the app sends back for the move is a name the server does not have.',
        goal: 'Find where the name gets damaged, then tell the connection to use UTF-8.',
      },
      terms: [
        ['UTF-8', 'A way to write every letter, accents included, as bytes.'],
        ['Control connection', 'The FTP connection that carries commands and file names, not file content.'],
        ['Character set', 'The table that turns bytes into letters. It is also called the encoding.'],
        ['550', 'The FTP answer that says the file or folder does not exist.'],
        ['FEAT', 'An FTP command that asks the server which features it supports.'],
      ],
      tools: [
        { id: 'server', title: 'Vendor FTP server: commands of the session', relevant: true, text: 'RETR  POD_M c3 bc ller Soehne_20261103.csv      226 ok\nRNFR  POD_M c3 83 c2 bc ller Soehne_20261103.csv   550 No such file or directory\nFEAT: UTF8 is on', says: 'The server sent the name in UTF-8. Mule asked for a different name when it moved the file, so the server found nothing.' },
        { id: 'names', title: 'Names as the app sees them', relevant: true, text: 'POD_20261103_0001.csv           (plain name, fine)\nPOD_M??ller Soehne_20261103.csv  (damaged)\nPOD_Caf??_Rive_20261103.csv      (damaged)', says: 'Only names with accents are damaged. Plain names are the same in every character set.' },
        { id: 'xml', title: 'The connection in global.xml', relevant: true, text: 'ftp:connection  host=${ftp.host}  port=21\n  workingDir=/upload\n  controlEncoding: not set', says: 'No control encoding is set, so the connector uses its own default character set.' },
        { id: 'content', title: 'Content of the CSV file', relevant: false, text: 'POD_Müller Soehne_20261103.csv\n  212 events read, letters in the content are correct', says: 'The content of the file loads correctly. The content encoding is not the problem.' },
        { id: 'rights', title: 'Rights of svc-mule on the folders', relevant: false, text: '/upload and /archive: read, write, rename, delete\nQuota used: 31%', says: 'The account is allowed to move files. This is not a permission problem.' },
        { id: 'db', title: 'Database POD_EVENTS', relevant: false, text: 'Connections 1 of 10\nErrors: 0\n212 events inserted from the file today', says: 'The events are loaded. Only the move fails.' },
      ],
      edit: {
        hints: [
          'The read works and the move fails, and only for names with accents. Look at how the connection decodes names.',
          'File names travel on the control connection. Give the connection an encoding, taken from a property.',
          'Tail box: workingDir="/upload" controlEncoding="${ftp.controlEncoding}"/> . Comment box: <!-- config-prod.yaml: ftp.controlEncoding: "UTF-8" -->',
        ],
        template: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      [[tail|workingDir="/upload"/>]]
</ftp:config>
[[note|]]`,
        pass: {
          tail: 'workingDir="/upload" controlEncoding="${ftp.controlEncoding}"/>',
          note: '<!-- config-prod.yaml: ftp.controlEncoding: "UTF-8" -->',
        },
        fields: {
          tail: { accept: (v) => /workingDir\s*=\s*["']\/upload["']/.test(v) && /controlEncoding\s*=\s*["'](UTF-8|\$\{[\w.]+\})["']/i.test(v) && /\/>\s*$/.test(v), note: 'Keep workingDir, add controlEncoding with UTF-8 (or a property that holds it), and end the tag with />.' },
          note: { accept: (v) => /ftp\.controlEncoding/.test(v) && /UTF-8/i.test(v), note: 'The comment must say that config-prod.yaml sets ftp.controlEncoding to "UTF-8".' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'pod-intakeFlow: POD_M??ller Soehne_20261104.csv read, 212 events inserted'],
          ['ERROR', 'pod-intakeFlow: FTP:FILE_DOES_NOT_EXIST 550 move to /archive failed, the file name is still decoded in the wrong character set'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Bayline to rename the 4 stuck files without accents, then move them to /archive by hand', ok: true, note: 'The folder is clean tonight. Every new file for a customer with an accent in the name fails the same way, because the connection still reads names in the wrong encoding.', log: [['INFO', 'ftp> rename "POD_Müller Soehne_20261103.csv" POD_Mueller_Soehne_20261103.csv'], ['INFO', 'ftp> rename ... /archive/, 4 files moved']] },
        { label: 'Wrap the move in until-successful with 5 tries', ok: false, note: 'Each try asks for the same garbled name and the server answers 550 every time. A wrong name does not become right by trying again.', log: [['WARN', 'pod-intakeFlow: until-successful, try 2 of 5'], ['ERROR', 'pod-intakeFlow: FTP:FILE_DOES_NOT_EXIST 550']] },
        { label: 'Restart the application', ok: false, note: 'The connection comes back with the same encoding and the same names. The files are still in /upload and the move fails again.', log: [['INFO', 'Application restarted'], ['ERROR', 'pod-intakeFlow: FTP:FILE_DOES_NOT_EXIST 550']] },
      ],
      relapse: 8,
      back: [['ERROR', 'pod-intakeFlow: FTP:FILE_DOES_NOT_EXIST 550 /upload/POD_Caf??_Rive_20261103.csv'], ['WARN', 'A new file with an accent in its name is stuck: the connection still decodes names in the wrong encoding.']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Carrier_FTP connection, General tab',
      lang: 'xml',
      before: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload"/>
</ftp:config>`,
      options: [
        {
          label: 'Set the control encoding of the connection to UTF-8, as a property',
          ok: true,
          note: 'File names travel on the control connection. The server sends them in UTF-8, and the connector decoded them with another charset, so the name it sent back in the move did not exist. With controlEncoding set to UTF-8 the same bytes go in both directions.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload"
      controlEncoding="\${ftp.controlEncoding}"/>
</ftp:config>
<!-- config-prod.yaml: ftp.controlEncoding: "UTF-8" -->`,
        },
        {
          label: 'Switch the transfer mode to BINARY',
          ok: false,
          note: 'The transfer mode decides how the content of a file is sent. The file already reads fine. The name is the part that is wrong.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload" transferMode="BINARY"/>
</ftp:config>`,
        },
        {
          label: 'Set outputEncoding="UTF-8" on the listener',
          ok: false,
          note: 'That encoding is for the text inside the payload, which already loads correctly. The file name on the control connection keeps the wrong charset.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload"/>
</ftp:config>
<ftp:listener config-ref="Carrier_FTP" directory="/upload"
    outputEncoding="UTF-8"/>`,
        },
        {
          label: 'Rebuild the name in DataWeave before the move',
          ok: false,
          note: 'The connector encodes whatever name it gets with the same wrong charset on the way out. A repaired string still becomes bytes the server does not know, and a pattern for each accent cannot cover every customer.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload"/>
</ftp:config>
<ftp:move config-ref="Carrier_FTP"
    sourcePath="#[attributes.path replace '??' with 'u']"
    targetPath="/archive"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Bayline Carriers: POD_Müller Soehne_20261104.csv uploaded to /upload'],
      ['DEBUG', 'Carrier_FTP: RNFR and RNTO with the name in UTF-8, 250 ok'],
      ['INFO', 'pod-intakeFlow: POD_Müller Soehne_20261104.csv read, inserted and moved to /archive'],
    ],
    cause: 'The connection has no control encoding, so the connector decodes file names with its default charset. The server sends names in UTF-8. A name with an accent comes back as a different string, and the move asks for a file that does not exist. Plain ASCII names are the same in both charsets, which is why they worked.',
    second: {
      title: 'A letter outside Latin 1 is stored as a question mark',
      symptom: 'Moves work now. A new customer in Poland sends a file with a Polish letter in the name, and the name in POD_EVENTS has a question mark in it. The match against shipments finds nothing.',
      error: 'No error: the file loads, but the stored file name is POD_?ukasz_Sp_20261105.csv',
      log: [
        ['INFO', 'pod-intakeFlow: POD_Łukasz_Sp_{n}.csv matched and read as UTF-8, 74 events inserted, moved to /archive'],
        ['DEBUG', 'Carrier_FTP: RNFR and RNTO with the name in UTF-8, 250 ok'],
        ['WARN', 'Database: POD_EVENTS.SOURCE_FILE is varchar(100), collation Latin1_General_CI_AS, value stored as POD_?ukasz_Sp_{n}.csv'],
        ['WARN', 'pod-matchFlow: 74 events without a shipment, file name not found in the archive list'],
      ],
      causes: [
        { label: 'The FTP control encoding is wrong again.', ok: false },
        { label: 'The column that stores the file name cannot hold the letter, and the database replaces it with a question mark.', ok: true },
        { label: 'The CSV content is read in the wrong charset.', ok: false },
        { label: 'The listener matcher POD_*.csv rejects the letter.', ok: false },
      ],
      fixWhere: 'The table script of POD_EVENTS and the database insert in pod-intakeFlow',
      fix: [
        { label: 'Add characterEncoding=UTF-8 to the database URL', ok: false, note: 'The URL setting decides how the driver sends text. The column is still Latin 1 and still cannot hold the letter.' },
        { label: 'Remove the accents in DataWeave before the insert', ok: false, note: 'The stored name no longer equals the name on the server, so the match with the archive fails, and a pattern per letter never covers every customer.' },
        { label: 'Change SOURCE_FILE to nvarchar and insert the name as a Unicode string', ok: true, note: 'An nvarchar column stores any letter, so the name in the table equals the name on the server. A script alters the table before the app is deployed.' },
        { label: 'Make the column wider, varchar(400)', ok: false, note: 'The width is not the problem. The character set of the column is.' },
      ],
      deployed: [['INFO', 'pod-intakeFlow: SOURCE_FILE is nvarchar(200), POD_Łukasz_Sp_{n}.csv stored as read, 74 events matched']],
      lesson: 'Once the name was decoded correctly, real letters reached the database for the first time, and a column built for ASCII damaged them without an error. Test a name with letters outside Latin 1 through every system that stores it.',
    },
    runbook: {
      quick: 'Rename the stuck files to plain ASCII names with the vendor and move them by hand.',
      permanent: 'Set controlEncoding="UTF-8" on the ftp:connection as a property per environment, after the vendor confirms with FEAT that its server uses UTF-8.',
      where: ['src/main/mule/global.xml: controlEncoding on ftp:connection', 'src/main/resources/config-prod.yaml: ftp.controlEncoding'],
      prevent: ['A test file with accents and a space in the name in every partner test run', 'Alert on a read that is not followed by a move within 5 minutes'],
    },
  },

  {
    id: 'ftp-two-workers-duplicate',
    title: 'Two workers pick up the same remittance file',
    severity: 'P1',
    error: 'Remittance REM-20261103-0042 inserted twice into PAYMENTS, by worker 0 and worker 1',
    symptom: 'Every remittance file is posted twice since the app got a second worker. Customer accounts are credited double.',
    story:
      'Brightmart sends remittance files to /upload. remittance-ftp-intake was moved to 2 CloudHub workers for availability. Each worker is a separate copy of the app and each one runs its own FTP listener. Both list /upload at 02:00, both see REM-20261103-0042.csv, and both insert it. The finance team found credits twice the size of the payments.',
    app: 'remittance-ftp-intake',
    flow: {
      name: 'remittance-intakeFlow',
      steps: [
        ['src', 'FTP On New or Updated File', '/upload, REM_*.csv'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Insert', 'PAYMENTS'],
        ['move', 'FTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'db',
    metrics: [
      { id: 'dup', label: 'Remittances posted twice', start: 0, broken: 2, patched: 0, fixed: 0 },
      { id: 'amount', label: 'Amount credited twice (USD)', start: 0, broken: 5200, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [['WARN', 'remittance-intakeFlow: REM-20261103-0042.csv read by worker 0 and by worker 1 within 2 s']],
      broken: [
        ['INFO', 'remittance-intakeFlow [worker 0]: REM_{n}.csv read, 58 payments inserted'],
        ['INFO', 'remittance-intakeFlow [worker 1]: REM_{n}.csv read, 58 payments inserted'],
        ['ERROR', 'remittance-intakeFlow: the same remittance is in PAYMENTS twice, no unique key on file name and line'],
      ],
      patched: [['INFO', 'remittance-intakeFlow [worker 0]: REM_{n}.csv read, inserted and moved to /archive']],
      fixed: [['INFO', 'remittance-intakeFlow: REM_{n}.csv read once, inserted and moved to /archive']],
      deployed: [['DEBUG', 'Seen_Files: persistent object store, shared by all workers of the app']],
    },
    evidence: [
      { title: 'Runtime Manager', text: 'remittance-ftp-intake  Workers: 2  Worker size: 0.1 vCores\nworker 0: STARTED  worker 1: STARTED' },
      { title: 'select file_name, count(*) from PAYMENTS group by file_name', text: 'REM_20261103_0041.csv  58\nREM_20261103_0042.csv  116\nREM_20261103_0043.csv  58' },
      { title: 'The listener in remittance-intake.xml', text: '<ftp:listener config-ref="Vendor_FTP" directory="/upload"\n    moveToDirectory="/archive">\n  <scheduling-strategy><fixed-frequency frequency="30000"/></scheduling-strategy>\n  <ftp:matcher filenamePattern="REM_*.csv"/>\n</ftp:listener>' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'Every remittance file is posted twice since the app got a second worker, so customer accounts are credited double.',
        why: 'Each worker is its own copy of the app with its own FTP listener. Both list /upload at the same time and both insert the file, because nothing remembers that a file was already read.',
        goal: 'Find why both workers read the file, then add a check that remembers each file in a store that both workers share.',
      },
      terms: [
        ['Worker', 'One running copy of the app on CloudHub.'],
        ['Idempotent', 'Doing the same thing twice has the same result as doing it once.'],
        ['Object store', 'A small key and value store that the app uses to remember things.'],
        ['Persistent store', 'An object store kept outside the memory of one worker, so all workers and restarts share it.'],
        ['TTL', 'How long an entry stays in the store before it is removed.'],
      ],
      tools: [
        { id: 'rm', title: 'Runtime Manager: remittance-ftp-intake', relevant: true, text: 'Workers: 2, size 0.1 vCores\n  worker 0: STARTED\n  worker 1: STARTED', says: 'Two copies of the app run, so two listeners poll the same folder.' },
        { id: 'sql', title: 'PAYMENTS: rows per file name', relevant: true, text: 'REM_20261103_0041.csv   58 rows\nREM_20261103_0042.csv  116 rows\nREM_20261103_0043.csv   58 rows', says: 'File 0042 has twice the rows of the others. It was inserted twice.' },
        { id: 'xml', title: 'The listener in remittance-intake.xml', relevant: true, text: 'ftp:listener  directory=/upload  moveToDirectory=/archive\n  every 30000 ms, REM_*.csv\n  no check for files already read', says: 'The flow has no memory of the files it read. The move to /archive comes after the insert, too late for the second worker.' },
        { id: 'vendor', title: 'Vendor FTP server', relevant: false, text: 'Files uploaded last night: 3\nAny file uploaded twice: no\nServer load: 2%', says: 'The vendor sent each file once. The duplicate comes from our side.' },
        { id: 'db', title: 'Finance database', relevant: false, text: 'Connections 2 of 10\nDeadlocks: 0\nErrors: 0', says: 'The database is healthy. It inserts what it is given.' },
        { id: 'health', title: 'Memory and CPU of the workers', relevant: false, text: 'worker 0: CPU 3%, memory 52%\nworker 1: CPU 3%, memory 51%\nRestarts: 0', says: 'Both workers are healthy.' },
      ],
      edit: {
        hints: [
          'Two workers list the same folder at the same time. Something must remember which files were read.',
          'A validator with an object store that all workers share can skip a file that was seen. The store must be persistent.',
          'Add the object store (persistent true, 7 days), the idempotent validator on file name and size, and an error handler that skips VALIDATION:DUPLICATE_MESSAGE.',
        ],
        template: `[[os|]]
<flow name="remittance-intakeFlow">
  <ftp:listener config-ref="Vendor_FTP" directory="/upload"
      moveToDirectory="/archive">
    <scheduling-strategy>
      <fixed-frequency frequency="30000"/>
    </scheduling-strategy>
    <ftp:matcher filenamePattern="REM_*.csv"/>
  </ftp:listener>
  [[val|]]
  <ee:transform doc:name="CSV to Java"/>
  <db:insert config-ref="Finance_DB"/>
  [[err|]]
</flow>`,
        pass: {
          os: '<os:object-store name="Seen_Files" persistent="true" entryTtl="7" entryTtlUnit="DAYS"/>',
          val: `<idempotent-message-validator objectStore="Seen_Files" idExpression="#[attributes.fileName ++ '-' ++ attributes.size]"/>`,
          err: `<error-handler> <on-error-continue type="VALIDATION:DUPLICATE_MESSAGE"> <logger level="INFO" message="#['Skipped, already read: ' ++ attributes.fileName]"/> </on-error-continue> </error-handler>`,
        },
        fields: {
          os: { accept: (v) => /<os:object-store\b/.test(v) && /name\s*=\s*["']Seen_Files["']/.test(v) && /persistent\s*=\s*["']true["']/.test(v), note: 'Add an object store named Seen_Files that is persistent, so both workers see the same keys.' },
          val: { accept: (v) => /<idempotent-message-validator\b/.test(v) && /objectStore\s*=\s*["']Seen_Files["']/.test(v) && /attributes\.fileName/.test(v) && /attributes\.size/.test(v), note: 'The validator must use the store Seen_Files and build its key from the file name and the size.' },
          err: { accept: (v) => /<on-error-continue\b/.test(v) && /VALIDATION:DUPLICATE_MESSAGE/.test(v), note: 'The duplicate error must be handled as a normal skip with on-error-continue, in place of failing the flow.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'remittance-intakeFlow [worker 1]: REM_20261104_0001.csv read, 58 payments inserted'],
          ['ERROR', 'remittance-intakeFlow: the same remittance is in PAYMENTS twice, the check does not stop the second worker'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Scale the application to 1 worker and reverse the duplicate payments in PAYMENTS', ok: true, note: 'Only one listener polls, so no new duplicates appear. There is no failover now, and the next time someone adds a worker for a load peak the duplicates are back.', log: [['INFO', 'Runtime Manager: workers 2 to 1, application restarted'], ['INFO', 'Finance: 14 duplicate remittances reversed in PAYMENTS']] },
        { label: 'Delete the duplicate rows from PAYMENTS every morning', ok: false, note: 'It cleans the numbers after the fact. Both workers still read every file, and the accounts are credited double until the clean up runs.' },
        { label: 'Restart worker 1', ok: false, note: 'It comes back and starts to poll again at once. Both workers still run their own listener.', log: [['INFO', 'Worker 1 restarted'], ['WARN', 'remittance-intakeFlow [worker 1]: listener started, polling /upload']] },
      ],
      relapse: 10,
      back: [['WARN', 'Ops raised the app to 2 workers again for the month end load'], ['ERROR', 'remittance-intakeFlow: REM_20261130_0007.csv posted by worker 0 and worker 1']],
    },
    permanent: {
      file: 'src/main/mule/remittance-intake.xml',
      where: 'Anypoint Studio: the start of remittance-intakeFlow, right after the FTP listener',
      lang: 'xml',
      before: `<flow name="remittance-intakeFlow">
  <ftp:listener config-ref="Vendor_FTP" directory="/upload"
      moveToDirectory="/archive">
    <scheduling-strategy>
      <fixed-frequency frequency="30000"/>
    </scheduling-strategy>
    <ftp:matcher filenamePattern="REM_*.csv"/>
  </ftp:listener>
  <ee:transform doc:name="CSV to Java"/>
  <db:insert config-ref="Finance_DB"/>
</flow>`,
      options: [
        {
          label: 'Add an idempotent message validator on the file name and size, with a persistent object store, and skip duplicates',
          ok: true,
          note: 'A persistent object store on CloudHub is shared by all workers of the app, and the validator stores the key and checks it in one step. The second worker finds the key, raises a duplicate error and skips the file. The app keeps its 2 workers and the failover.',
          after: `<os:object-store name="Seen_Files" persistent="true"
    entryTtl="7" entryTtlUnit="DAYS"/>
<flow name="remittance-intakeFlow">
  <ftp:listener config-ref="Vendor_FTP" directory="/upload"
      moveToDirectory="/archive">
    <scheduling-strategy>
      <fixed-frequency frequency="30000"/>
    </scheduling-strategy>
    <ftp:matcher filenamePattern="REM_*.csv"/>
  </ftp:listener>
  <idempotent-message-validator objectStore="Seen_Files"
      idExpression="#[attributes.fileName ++ '-' ++ attributes.size]"/>
  <ee:transform doc:name="CSV to Java"/>
  <db:insert config-ref="Finance_DB"/>
  <error-handler>
    <on-error-continue type="VALIDATION:DUPLICATE_MESSAGE">
      <logger level="INFO" message="#['Skipped, already read: ' ++ attributes.fileName]"/>
    </on-error-continue>
  </error-handler>
</flow>`,
        },
        {
          label: 'Set primaryNodeOnly="true" on the listener',
          ok: false,
          note: 'That setting works inside a cluster, where one node is primary. Two CloudHub workers are two separate copies of the app, and each one counts as its own primary, so both still poll.',
          after: `<flow name="remittance-intakeFlow">
  <ftp:listener config-ref="Vendor_FTP" directory="/upload"
      moveToDirectory="/archive" primaryNodeOnly="true">
    <scheduling-strategy>
      <fixed-frequency frequency="30000"/>
    </scheduling-strategy>
    <ftp:matcher filenamePattern="REM_*.csv"/>
  </ftp:listener>
  <ee:transform doc:name="CSV to Java"/>
  <db:insert config-ref="Finance_DB"/>
</flow>`,
        },
        {
          label: 'Add the validator with an object store that is not persistent',
          ok: false,
          note: 'A store that is not persistent lives in the memory of one worker. Worker 1 never sees the keys of worker 0, so both still pass the check, and a restart forgets every key.',
          after: `<os:object-store name="Seen_Files" persistent="false"/>
<flow name="remittance-intakeFlow">
  <ftp:listener config-ref="Vendor_FTP" directory="/upload"
      moveToDirectory="/archive">
    <scheduling-strategy>
      <fixed-frequency frequency="30000"/>
    </scheduling-strategy>
    <ftp:matcher filenamePattern="REM_*.csv"/>
  </ftp:listener>
  <idempotent-message-validator objectStore="Seen_Files"
      idExpression="#[attributes.fileName ++ '-' ++ attributes.size]"/>
  <ee:transform doc:name="CSV to Java"/>
  <db:insert config-ref="Finance_DB"/>
</flow>`,
        },
        {
          label: 'Poll every 30 seconds on worker 0 and every 45 seconds on worker 1',
          ok: false,
          note: 'The two polls still overlap while a file is read, and a file that takes longer than 15 seconds to load is seen by both. Timing is a hope, not a guard.',
          after: `<flow name="remittance-intakeFlow">
  <ftp:listener config-ref="Vendor_FTP" directory="/upload"
      moveToDirectory="/archive">
    <scheduling-strategy>
      <fixed-frequency frequency="\${poll.frequency}"/>
    </scheduling-strategy>
    <ftp:matcher filenamePattern="REM_*.csv"/>
  </ftp:listener>
  <ee:transform doc:name="CSV to Java"/>
  <db:insert config-ref="Finance_DB"/>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Brightmart: REM_20261104_0001.csv uploaded to /upload'],
      ['INFO', 'remittance-intakeFlow [worker 0]: REM_20261104_0001.csv read, 58 payments inserted, moved to /archive'],
      ['WARN', 'remittance-intakeFlow [worker 1]: VALIDATION:DUPLICATE_MESSAGE REM_20261104_0001.csv-9120, skipped'],
    ],
    cause: 'Each CloudHub worker runs its own copy of the app and its own FTP listener. Nothing in the flow remembered which files had been read, so both workers listed the same file within seconds and both inserted it. The listener move happens after the insert, too late to stop the second reader.',
    second: {
      title: 'A corrected remittance with the same name and size is skipped',
      symptom: 'Duplicates are gone. A corrected file from Brightmart is skipped as a duplicate, and the corrected amounts never reach PAYMENTS.',
      error: 'No error: VALIDATION:DUPLICATE_MESSAGE is handled as a normal skip for REM_20261105_0007.csv',
      log: [
        ['INFO', 'remittance-intakeFlow [worker 0]: REM_20261105_0007.csv read, 58 payments inserted'],
        ['INFO', 'Brightmart: REM_20261105_0007.csv replaced at 07:40, amount of line 12 corrected, size unchanged at 9120 bytes'],
        ['WARN', 'remittance-intakeFlow [worker 1]: VALIDATION:DUPLICATE_MESSAGE REM_20261105_0007.csv-9120, skipped'],
        ['INFO', 'Finance: payment 12 of REM_20261105_0007 still shows the old amount'],
      ],
      causes: [
        { label: 'The object store is full and rejects new keys.', ok: false },
        { label: 'The entry TTL ran out and the file was read a second time.', ok: false },
        { label: 'Worker 0 and worker 1 both insert the file again.', ok: false },
        { label: 'The key is file name plus size, and the corrected file has the same name and size, so it looks like the first one.', ok: true },
      ],
      fixWhere: 'Anypoint Studio: the idExpression of the idempotent message validator in remittance-intakeFlow',
      fix: [
        { label: 'Add the update time to the key: file name, size and attributes.timestamp', ok: true, note: 'A replaced file has a new update time, so its key is new and it is read once. The same file seen by both workers still has one key.' },
        { label: 'Use the file name alone as the key', ok: false, note: 'It is worse. A correction can never pass, whatever its size.' },
        { label: 'Set entryTtl of the store to 1 minute', ok: false, note: 'Keys vanish after a minute, so later polls and the second worker read the file again and the duplicates return.' },
        { label: 'Clear the object store every night', ok: false, note: 'A correction on the same day is still skipped, and the duplicates return once the store is empty.' },
      ],
      deployed: [['INFO', 'remittance-intakeFlow: key REM_20261105_0007.csv-9120-2026-11-05T07:40, corrected file read once']],
      lesson: 'The validator fixed duplicates by treating a name and size as one file, which is only true while files never change. Put something in the key that changes when the content changes, and log every skip.',
    },
    runbook: {
      quick: 'Run the app on 1 worker and have finance reverse the duplicate payments.',
      permanent: 'Check each file once with an idempotent message validator on the file name and size, backed by a persistent object store shared by the workers, and treat the duplicate error as a normal skip.',
      where: ['src/main/mule/remittance-intake.xml: idempotent-message-validator and the error handler', 'src/main/mule/global.xml: the os:object-store Seen_Files'],
      prevent: ['A unique key on file name and line number in PAYMENTS, as a second guard', 'Run a two worker test in the test environment before any app that polls goes to 2 workers'],
    },
  },

  {
    id: 'ftp-partial-upload',
    title: 'A file is read while the vendor is still uploading it',
    severity: 'P2',
    error: 'EXPRESSION: Unexpected end of CSV input at line 188412, column 17',
    symptom: 'Some of the large order files fail to parse and are parked in /error. The same file is fine when it is sent again.',
    story:
      'Brightmart uploads the daily order file, 410,000 lines and 780 MB, to /upload over a slow link. The upload takes 11 minutes. orders-ftp-intake polls every 30 seconds, lists the file as soon as it appears, and starts to read it while the upload is going on. The parser reaches the end of what exists so far and fails in the middle of a line. The flow parks the file in /error and never loads it again.',
    app: 'orders-ftp-intake',
    flow: {
      name: 'orders-intakeFlow',
      steps: [
        ['src', 'FTP On New or Updated File', '/upload, orders_*.csv'],
        ['read', 'Transform Message', 'CSV to Java, streaming'],
        ['db', 'Database Bulk insert', 'ORDERS_STG'],
        ['move', 'FTP Move', 'to /archive'],
      ],
      handler: ['On Error Continue', 'move to /error'],
    },
    failAt: 'read',
    metrics: [
      { id: 'parked', label: 'Files in /error', start: 2, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'missing', label: 'Orders not loaded', start: 12000, broken: 800, patched: -1500, fixed: -2000 },
    ],
    logs: {
      start: [['ERROR', 'orders-intakeFlow: EXPRESSION Unexpected end of CSV input at line 188412, column 17, orders_20261102.csv']],
      broken: [
        ['INFO', 'orders-intakeFlow: new file /upload/orders_{n}.csv, size 312 MB and growing'],
        ['ERROR', 'orders-intakeFlow: EXPRESSION Unexpected end of CSV input, file moved to /error'],
      ],
      patched: [['INFO', 'Manual load: orders_{n}.csv loaded into ORDERS_STG']],
      fixed: [['INFO', 'orders-intakeFlow: orders_{n}.csv complete, 410212 rows inserted, moved to /archive']],
    },
    evidence: [
      { title: 'Vendor FTP server log', text: '02:00:07 STOR orders_20261102.csv started, 220 KB/s\n02:00:31 RETR orders_20261102.csv (by svc-mule), 312 MB sent\n02:11:12 STOR orders_20261102.csv completed, 780 MB' },
      { title: 'The listener in orders-intake.xml', text: '<ftp:listener config-ref="Vendor_FTP" directory="/upload"\n    moveToDirectory="/archive">\n  <scheduling-strategy><fixed-frequency frequency="30000"/></scheduling-strategy>\n  <ftp:matcher filenamePattern="orders_*.csv"/>\n</ftp:listener>' },
      { title: 'Mail from Brightmart', text: 'Our upload tool writes the file under its final name from the first byte. It cannot upload to a temporary name and rename. A file that takes more than 2 minutes to grow is normal on slow nights.' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'Large order files fail to parse and are parked in /error. The same file is fine when it is sent again.',
        why: 'Brightmart writes the file under its final name from the first byte, and the upload takes 11 minutes. The app lists the file at once and reads it while it is still growing, so the reader reaches an end that is not the real end.',
        goal: 'Find why the app reads an unfinished file, then make the listener skip files that changed a moment ago.',
      },
      terms: [
        ['Partial file', 'A file that is still being written, so it is not complete yet.'],
        ['Listener', 'The start of a flow that checks a folder for new files again and again.'],
        ['Matcher', 'A filter on the files the listing returns.'],
        ['Quiet time', 'How long a file must stay unchanged before the app reads it.'],
        ['Parked file', 'A file that the error handler moved to /error after a failure.'],
      ],
      tools: [
        { id: 'server', title: 'Vendor FTP server: the transfers', relevant: true, text: 'STOR orders_20261102.csv   started 02:00:07, about 220 KB/s\nRETR by svc-mule at 02:00:31, 312 MB sent\nSTOR completed at 02:11:12, 780 MB', says: 'The app downloaded the file 24 seconds after the upload began. It was only partly written.' },
        { id: 'xml', title: 'The listener in orders-intake.xml', relevant: true, text: 'ftp:listener  directory=/upload  every 30000 ms\n  matcher filenamePattern=orders_*.csv\n  no rule about files that are still changing', says: 'Nothing stops the listener from taking a file that is still growing.' },
        { id: 'mail', title: 'Mail from Brightmart', relevant: true, text: 'Our tool writes the final name from the first byte and cannot rename after.\nA pause of more than 2 minutes in the growth is normal on slow nights.', says: 'The vendor cannot change this, and pauses of 2 minutes happen, so the wait in the app must be longer than that.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Memory 41%, CPU 22%\nRestarts: 0', says: 'There is no memory problem. The parser fails because the file ends early, not because of load.' },
        { id: 'db', title: 'Database ORDERS_STG', relevant: false, text: 'Connections 1 of 10\nErrors: 0\nLast insert: yesterday 02:30', says: 'The database is healthy.' },
        { id: 'account', title: 'FTP account svc-mule', relevant: false, text: 'Account active\nLogin ok\nRead and move rights on /upload: yes', says: 'The account is fine.' },
      ],
      edit: {
        hints: [
          'The file is read while it is still growing. Look for a way to skip files that changed recently.',
          'The matcher can skip a file that was updated in the last few minutes. The vendor pauses for up to 2 minutes, so wait longer than that.',
          'Matcher box: <ftp:matcher filenamePattern="orders_*.csv" notUpdatedInTheLast="${orders.quietMinutes}" timeUnit="MINUTES"/>. Comment box: <!-- config-prod.yaml: orders.quietMinutes: "3" -->',
        ],
        template: `<ftp:listener config-ref="Vendor_FTP" directory="/upload"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="[[freq|30000]]"/>
  </scheduling-strategy>
  [[matcher|<ftp:matcher filenamePattern="orders_*.csv"/>]]
</ftp:listener>
[[note|]]`,
        pass: {
          matcher: '<ftp:matcher filenamePattern="orders_*.csv" notUpdatedInTheLast="${orders.quietMinutes}" timeUnit="MINUTES"/>',
          note: '<!-- config-prod.yaml: orders.quietMinutes: "3" -->',
        },
        fields: {
          freq: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 5000, note: 'A poll more often than every 5 seconds only loads the vendor server. Keep the frequency as it is.' },
          matcher: {
            accept: (v) => {
              const t = /notUpdatedInTheLast\s*=\s*["']([^"']+)["']/.exec(v)
              const u = /timeUnit\s*=\s*["'](\w+)["']/.exec(v)
              if (!/filenamePattern\s*=\s*["']orders_\*/.test(v) || !t || !u) return false
              if (/^\$\{[\w.]+\}$/.test(t[1])) return /^(MINUTES|HOURS)$/i.test(u[1])
              const secs = Number(t[1]) * ({ MILLISECONDS: 0.001, SECONDS: 1, MINUTES: 60, HOURS: 3600 }[u[1].toUpperCase()] ?? 0)
              return secs >= 120
            },
            note: 'The file must stay unchanged for longer than the 2 minute pauses of the vendor before it is read. Set notUpdatedInTheLast with a time unit.',
          },
          note: { accept: (v) => /orders\.quietMinutes/.test(v) && /<!--/.test(v), note: 'The comment must say that config-prod.yaml sets orders.quietMinutes, to 3.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'orders-intakeFlow: new file /upload/orders_20261103.csv, size 44 MB and growing'],
          ['ERROR', 'orders-intakeFlow: EXPRESSION Unexpected end of CSV input, the file is still read while the vendor uploads it'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Wait for the upload to end, copy the parked files from /error back to /upload and let the app read them', ok: true, note: 'The orders are loaded tonight. Tomorrow the app lists the new file within 30 seconds of its first byte and fails the same way.', log: [['INFO', 'ftp> rename /error/orders_20261102.csv /upload/orders_20261102.csv'], ['INFO', 'orders-intakeFlow: orders_20261102.csv complete, 410212 rows inserted']] },
        { label: 'Set autoDelete="true" on the listener', ok: false, note: 'The listener then deletes the file after the failed read. The partial file is gone and the vendor has to send the whole file again.' },
        { label: 'Add a 60 second sleep after the listener', ok: false, note: 'The listener opened a stream on the file when it listed it. A pause inside the flow does not tell the listener to wait, and the stream still ends where the upload was.', log: [['INFO', 'orders-intakeFlow: sleeping 60 s'], ['ERROR', 'orders-intakeFlow: EXPRESSION Unexpected end of CSV input']] },
      ],
      relapse: 8,
      back: [['INFO', 'orders-intakeFlow: new file /upload/orders_20261103.csv, size 44 MB and growing'], ['ERROR', 'orders-intakeFlow: EXPRESSION Unexpected end of CSV input, file moved to /error']],
    },
    permanent: {
      file: 'src/main/mule/orders-intake.xml',
      where: 'Anypoint Studio: the matcher of the FTP listener in orders-intakeFlow',
      lang: 'xml',
      before: `<ftp:listener config-ref="Vendor_FTP" directory="/upload"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <ftp:matcher filenamePattern="orders_*.csv"/>
</ftp:listener>`,
      options: [
        {
          label: 'Add notUpdatedInTheLast to the matcher, longer than the slowest pause of the upload',
          ok: true,
          note: 'The matcher skips a file that changed in the last 3 minutes, so a file that is still growing is not listed. Once it has been quiet for 3 minutes it is read as a whole. The setting is a property, so it can follow the vendor.',
          after: `<ftp:listener config-ref="Vendor_FTP" directory="/upload"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <ftp:matcher filenamePattern="orders_*.csv"
      notUpdatedInTheLast="\${orders.quietMinutes}"
      timeUnit="MINUTES"/>
</ftp:listener>
<!-- config-prod.yaml: orders.quietMinutes: "3" -->`,
        },
        {
          label: 'Add notUpdatedInTheLast="1" SECONDS to the matcher',
          ok: false,
          note: 'A slow upload pauses for longer than a second between blocks. The file looks quiet in one of those pauses, the listener reads it and the stream ends early again.',
          after: `<ftp:listener config-ref="Vendor_FTP" directory="/upload"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="30000"/>
  </scheduling-strategy>
  <ftp:matcher filenamePattern="orders_*.csv"
      notUpdatedInTheLast="1" timeUnit="SECONDS"/>
</ftp:listener>`,
        },
        {
          label: 'Poll every 10 minutes in place of every 30 seconds',
          ok: false,
          note: 'The listing is less frequent, but any poll can still land in the middle of an upload that takes 11 minutes. It only makes the failure rarer and the good files later.',
          after: `<ftp:listener config-ref="Vendor_FTP" directory="/upload"
    moveToDirectory="/archive">
  <scheduling-strategy>
    <fixed-frequency frequency="600000"/>
  </scheduling-strategy>
  <ftp:matcher filenamePattern="orders_*.csv"/>
</ftp:listener>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Brightmart: orders_20261104.csv upload started, 780 MB, 11 minutes'],
      ['DEBUG', 'orders-intakeFlow: orders_20261104.csv updated 40 s ago, skipped by the matcher'],
      ['INFO', 'orders-intakeFlow: orders_20261104.csv quiet for 3 minutes, 410212 rows inserted, moved to /archive'],
    ],
    cause: 'The vendor tool writes the file under its final name from the first byte. The listener listed it while it was still growing and the parser hit the current end of the file in the middle of a line. The error handler parked the file, so the finished file was never read.',
    second: {
      title: 'The full file loads in 51 minutes and misses the deadline',
      symptom: 'The file is complete and loads in full, but the orders are in ORDERS_STG at 03:05 and the planners need them at 02:45.',
      error: 'No error: orders_20261104.csv loaded in full at 03:05, 20 minutes after the deadline',
      log: [
        ['INFO', 'orders-intakeFlow: upload completed 02:11:12, same as last week, quiet for 3 minutes, read started 02:14'],
        ['DEBUG', 'orders-intakeFlow: file read in 40 s, 780 MB, CSV to Java streaming'],
        ['INFO', 'orders-intakeFlow: Database Bulk insert of 410212 rows in one batch, 51 minutes, one commit at the end'],
        ['WARN', 'orders-intakeFlow: ORDERS_STG complete at 03:05, deadline 02:45'],
      ],
      causes: [
        { label: 'The Database Bulk insert sends all 410212 rows as one batch with one commit and takes 51 minutes.', ok: true },
        { label: 'The quiet time of 3 minutes delays the read too much.', ok: false },
        { label: 'The FTP download of the 780 MB file is slow.', ok: false },
        { label: 'The vendor finishes the upload later than before.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: the insert step of orders-intakeFlow',
      fix: [
        { label: 'Lower the quiet time to 10 seconds to start earlier', ok: false, note: 'It saves 3 minutes of 54 and brings back the partial read whenever the upload pauses.' },
        { label: 'Raise the worker to 2 vCores', ok: false, note: 'The insert is one batch on one database connection, so more CPU on the worker does not make the database commit faster.' },
        { label: 'Read the rows as a stream and insert them in batches of 5000 with foreach batchSize, one commit per batch', ok: true, note: 'Each batch is a short round trip and the table fills while the file is read. 82 batches finish in about 6 minutes, well before the deadline.' },
        { label: 'Run 20 inserts at the same time with parallel-foreach', ok: false, note: 'The database pool has 5 connections and the staging table locks rows, so most inserts wait. The order of the rows is lost too.' },
      ],
      deployed: [['INFO', 'orders-intakeFlow: 82 batches of 5000 rows, ORDERS_STG complete 6 minutes after the read started']],
      lesson: 'The first fix let a full file through the insert for the first time, and that showed how long the insert takes. Time a run with the full size file against the deadline, not only a small one.',
    },
    runbook: {
      quick: 'Wait for the upload to finish, then put the parked file back in /upload so the listener reads it.',
      permanent: 'Add notUpdatedInTheLast to the ftp:matcher, longer than the longest pause of the vendor upload. If the vendor can upload to a temporary name and rename, match only the final name.',
      where: ['src/main/mule/orders-intake.xml: ftp:matcher of the listener', 'src/main/resources/config-prod.yaml: orders.quietMinutes'],
      prevent: ['Agree a rename on completion, or a small marker file, with the vendor', 'Compare the rows loaded with the row count in the vendor trailer line'],
    },
  },

  {
    id: 'ftp-slow-stream-reset',
    title: 'A slow export is cut by the firewall while it uploads',
    severity: 'P2',
    error: 'FTP:CONNECTIVITY: Connection reset by peer while writing /results/prices_20261102.csv',
    symptom: 'The nightly price export to the partner server fails after about 5 minutes. A small export works.',
    story:
      'price-ftp-export builds a price file of 2.4 million rows with DataWeave and writes it straight to the Bayline Carriers FTP server. The transform streams its output, so the upload starts at once and runs for 9 minutes while DataWeave works. The firewall between the worker and Bayline drops a connection that sends nothing on the control channel for 300 seconds. At minute 5 the connection is cut and the file on the server is partial.',
    app: 'price-ftp-export',
    flow: {
      name: 'price-exportFlow',
      steps: [
        ['src', 'Scheduler', 'every night at 02:00'],
        ['db', 'Database Select', 'PRICES, streaming'],
        ['build', 'Transform Message', 'rows to CSV, 2.4 M rows'],
        ['write', 'FTP Write', '/results/prices.csv'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'write',
    metrics: [
      { id: 'failed', label: 'Failed exports', start: 1, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'late', label: 'Hours the partner prices are old', start: 26, broken: 0.5, patched: -4, fixed: -6 },
    ],
    logs: {
      start: [['ERROR', 'price-exportFlow: FTP:CONNECTIVITY Connection reset by peer while writing /results/prices_20261102.csv']],
      broken: [
        ['INFO', 'price-exportFlow: writing /results/prices_{n}.csv, 1.1 million rows sent'],
        ['ERROR', 'price-exportFlow: FTP:CONNECTIVITY Connection reset by peer, partial file left on the server'],
      ],
      patched: [['INFO', 'Manual upload: prices_{n}.csv sent to /results in 90 s']],
      fixed: [['INFO', 'price-exportFlow: prices_{n}.csv built in 8 min, uploaded in 70 s, renamed']],
      deployed: [['DEBUG', 'price-exportFlow: file:write /tmp/prices.csv done before the FTP connection is opened']],
    },
    evidence: [
      { title: 'Firewall rule for the partner address', text: 'tcp/21 and passive data ports, idle session timeout: 300 s\nsessions dropped for idle time last night: 2' },
      { title: 'Partner FTP server log', text: '02:01:10 STOR /results/prices_20261102.csv started\n02:06:11 control connection closed by firewall\n02:09:44 data connection closed, 3.1 GB received, 226 never sent\nfile size on the server: 1,114,822,044 bytes, expected about 2.9 GB' },
      { title: 'The write in price-export.xml', text: '<ftp:write config-ref="Partner_FTP"\n    path="/results/prices.csv">\n  <ftp:content>#[payload]</ftp:content>\n</ftp:write>' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The nightly price export fails after about 5 minutes with a connection reset, and the file on the partner server is only a part.',
        why: 'The app writes the file while DataWeave is still building it, so the FTP connection sits idle for minutes. The firewall closes a connection that is idle for 300 seconds.',
        goal: 'Find why the connection is idle, then build the whole file first and upload it quickly under a temporary name that is renamed at the end.',
      },
      terms: [
        ['Idle timeout', 'The time after which a firewall closes a connection that sends nothing.'],
        ['Streaming', 'Sending data while it is still being made, instead of when it is complete.'],
        ['Control channel', 'The FTP connection that carries commands. It must not stay silent for too long.'],
        ['Temporary name', 'A name like prices.csv.part, so nobody takes the file before it is complete.'],
        ['Rename', 'An FTP command that changes a file name on the server in one step.'],
      ],
      tools: [
        { id: 'fw', title: 'Firewall rule for the partner address', relevant: true, text: 'Route worker to partner: tcp/21 and passive data ports\n  idle session timeout: 300 s\n  sessions dropped for idle time last night: 2', says: 'The firewall closes any connection that is idle for 5 minutes.' },
        { id: 'server', title: 'Partner FTP server: log of the upload', relevant: true, text: 'STOR /results/prices_20261102.csv started 02:01:10\n02:06:11 control connection closed by firewall\n02:09:44 data connection closed, 226 never sent\nsize on the server: 1,114,822,044 bytes (expected about 2.9 GB)', says: 'The control connection was closed 5 minutes after the start, and the file on the server is only a part.' },
        { id: 'xml', title: 'The write in price-export.xml', relevant: true, text: 'ftp:write  config-ref=Partner_FTP  path=/results/prices.csv\n  content: the payload, streamed straight from the transform', says: 'The upload starts at once and lasts as long as DataWeave needs to build the rows.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Worker 0.2 vCores, heap used 38%\nGC: normal\nRestarts: 0', says: 'Memory is fine because the transform streams. This is not an out of memory problem.' },
        { id: 'db', title: 'Source database PRICES', relevant: false, text: 'Select with a streaming cursor\n2.4 million rows read in about 8 minutes\nErrors: 0', says: 'The database answers well, and the rows come out at a steady speed.' },
        { id: 'account', title: 'Partner account', relevant: false, text: 'Account active\nWrite rights on /results: yes\nFree space: 41 GB', says: 'The account may write and has room for the file.' },
      ],
      edit: {
        hints: [
          'The cut comes at minute 5, and the firewall idle limit is 300 seconds. The connection is idle while the file is built.',
          'Do the slow work first, on local storage, and then upload the finished file under a temporary name. Rename it at the end.',
          'Write and read /tmp/prices.csv with file:write and file:read. Upload to /results/prices.csv.part, then ftp:rename that path to prices.csv.',
        ],
        template: `<ee:transform doc:name="Rows to CSV">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload]]></ee:set-payload>
  </ee:message>
</ee:transform>
[[fw|]]
[[fr|]]
<ftp:write config-ref="Partner_FTP"
    path="[[path|/results/prices.csv]]">
  <ftp:content>#[payload]</ftp:content>
</ftp:write>
[[ren|]]`,
        pass: {
          fw: '<file:write path="/tmp/prices.csv"/>',
          fr: '<file:read path="/tmp/prices.csv"/>',
          path: '/results/prices.csv.part',
          ren: '<ftp:rename config-ref="Partner_FTP" path="/results/prices.csv.part" to="prices.csv"/>',
        },
        fields: {
          fw: { accept: (v) => /<file:write\b/.test(v) && /path\s*=\s*["']\/tmp\/[^"']+["']/.test(v), note: 'First write the finished file to local storage with file:write, under /tmp.' },
          fr: { accept: (v) => /<file:read\b/.test(v) && /path\s*=\s*["']\/tmp\/[^"']+["']/.test(v), note: 'Read the local file back with file:read, so the FTP write sends a finished file.' },
          path: { accept: (v) => /^\/results\/prices\.csv\.(part|tmp|partial)$/i.test(v), note: 'The upload must go to a temporary name such as prices.csv.part, so a partial file never has the final name.' },
          ren: { accept: (v) => /<ftp:rename\b/.test(v) && /to\s*=\s*["']prices\.csv["']/.test(v) && /path\s*=\s*["']\/results\/prices\.csv\.(part|tmp|partial)["']/i.test(v), note: 'After the upload, rename the temporary file to prices.csv with ftp:rename.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'price-exportFlow: writing /results/prices_20261103.csv, 900000 rows sent'],
          ['ERROR', 'price-exportFlow: FTP:CONNECTIVITY Connection reset by peer, the upload is still idle while the file is built'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Run the export in a test environment with a longer firewall timeout, or from an FTP client, and upload the file by hand', ok: true, note: 'The partner has prices tonight. The next export builds the file inside the transfer again and is cut after 5 minutes as before.', log: [['INFO', 'ftp> put prices_20261102.csv, 2.9 GB, 90 s'], ['INFO', 'Partner: prices_20261102.csv received, size ok']] },
        { label: 'Raise the response timeout of the FTP connection to 30 minutes', ok: false, note: 'The timeout on the worker is not the one that fires. The firewall drops the connection at 300 seconds whatever the client waits for.' },
        { label: 'Add more memory to the worker', ok: false, note: 'The transform streams, so memory is not the limit. A bigger worker builds the rows a little faster, still not in under 5 minutes.', log: [['INFO', 'Worker size 0.2 vCores to 1 vCore, redeployed'], ['ERROR', 'price-exportFlow: FTP:CONNECTIVITY Connection reset by peer']] },
      ],
      relapse: 8,
      back: [['INFO', 'price-exportFlow: writing /results/prices_20261103.csv, 900000 rows sent'], ['ERROR', 'price-exportFlow: FTP:CONNECTIVITY Connection reset by peer']],
    },
    permanent: {
      file: 'src/main/mule/price-export.xml',
      where: 'Anypoint Studio: the end of price-exportFlow, between the transform and the FTP write',
      lang: 'xml',
      before: `<ee:transform doc:name="Rows to CSV">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload]]></ee:set-payload>
  </ee:message>
</ee:transform>
<ftp:write config-ref="Partner_FTP"
    path="/results/prices.csv">
  <ftp:content>#[payload]</ftp:content>
</ftp:write>`,
      options: [
        {
          label: 'Build the file on local storage first, then upload it to a temporary name and rename it',
          ok: true,
          note: 'The slow work happens before the FTP connection is opened, so the control channel is never idle for minutes. The upload of a finished file takes about 70 seconds, and the rename at the end means the partner never sees a partial file.',
          after: `<ee:transform doc:name="Rows to CSV">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload]]></ee:set-payload>
  </ee:message>
</ee:transform>
<file:write path="/tmp/prices.csv"/>
<file:read path="/tmp/prices.csv"/>
<ftp:write config-ref="Partner_FTP"
    path="/results/prices.csv.part">
  <ftp:content>#[payload]</ftp:content>
</ftp:write>
<ftp:rename config-ref="Partner_FTP"
    path="/results/prices.csv.part" to="prices.csv"/>`,
        },
        {
          label: 'Add reconnect-forever to the FTP connection',
          ok: false,
          note: 'A reconnection does not resume a half sent stream. The write starts again from the first row, builds for 9 minutes and is cut again at minute 5.',
          after: `<ee:transform doc:name="Rows to CSV">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload]]></ee:set-payload>
  </ee:message>
</ee:transform>
<ftp:write config-ref="Partner_FTP"
    path="/results/prices.csv">
  <reconnection>
    <reconnect-forever frequency="30000"/>
  </reconnection>
  <ftp:content>#[payload]</ftp:content>
</ftp:write>`,
        },
        {
          label: 'Write with mode APPEND so a cut upload continues',
          ok: false,
          note: 'Append adds to what is on the server. After a cut, the next run adds all rows again after the partial data, and the partner gets a file with duplicate and missing rows.',
          after: `<ee:transform doc:name="Rows to CSV">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload]]></ee:set-payload>
  </ee:message>
</ee:transform>
<ftp:write config-ref="Partner_FTP"
    path="/results/prices.csv" mode="APPEND">
  <ftp:content>#[payload]</ftp:content>
</ftp:write>`,
        },
      ],
    },
    retest: [
      ['INFO', 'price-exportFlow: 2.4 million rows built into /tmp/prices.csv in 8 minutes, no FTP connection open'],
      ['DEBUG', 'Partner_FTP: STOR /results/prices.csv.part, 2.9 GB in 70 s, 226 Transfer complete'],
      ['INFO', 'price-exportFlow: renamed to /results/prices.csv, the partner reads a complete file'],
    ],
    cause: 'The transform streams straight into the FTP write, so the upload runs as long as DataWeave needs to build the rows. While it waits for the next rows, nothing travels on the control channel, and the firewall drops it after 300 seconds. The server keeps the partial file.',
    second: {
      title: 'The partner reads the temporary file while it uploads',
      symptom: 'The export completes and the final file is whole. Still, the partner loaded a file of 1.2 GB at 02:19, and its prices are wrong until the next night.',
      error: 'No error: the partner loaded /results/prices.csv.part at 1.2 GB of 2.9 GB',
      log: [
        ['INFO', 'price-exportFlow: file built, STOR /results/prices.csv.part started 02:18'],
        ['WARN', 'Partner server: reader svc-pricing picked /results/prices.csv.part at 02:19, size 1.2 GB'],
        ['INFO', 'Partner_FTP: 226 Transfer complete, 2.9 GB, renamed to prices.csv at 02:20'],
        ['WARN', 'Partner: prices loaded from a file of 1.2 GB, 1.3 million rows short'],
      ],
      causes: [
        { label: 'The firewall cut the connection again.', ok: false },
        { label: 'The rename failed and left the temporary name in place.', ok: false },
        { label: 'The partner reader takes every file in /results, so it picks the temporary name before the upload ends.', ok: true },
        { label: 'DataWeave wrote fewer rows than before.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: the ftp:write and the ftp:rename at the end of price-exportFlow',
      fix: [
        { label: 'Wait 5 minutes after the upload before the rename', ok: false, note: 'The partner picks the file during the upload, not after it. A wait after the upload changes nothing.' },
        { label: 'Upload to a staging folder the partner does not read, then ftp:move the file to /results under the final name', ok: true, note: 'The partner never sees a temporary name in its folder. The move inside one server is a single rename, so the final name appears whole.' },
        { label: 'Run the export at 04:00 when the partner reader is idle', ok: false, note: 'It depends on the partner schedule. A late run or an early reader brings the problem back.' },
        { label: 'Write straight to prices.csv again with mode OVERWRITE', ok: false, note: 'This brings back the half file after every cut, and the partner can still read it during the upload.' },
      ],
      deployed: [['INFO', 'price-exportFlow: STOR /staging/prices.csv.part, then MOVE to /results/prices.csv, the partner reads a whole file']],
      lesson: 'A temporary name only protects a partner that skips it. The partner reader was never tested against a file that grows slowly. Ask what the reader picks up, and keep the temporary file outside its folder.',
    },
    runbook: {
      quick: 'Build the file and upload it by hand with an FTP client, then check the size with the partner.',
      permanent: 'Do the slow work first: write the finished file to local storage, then upload it quickly to a temporary name and rename it when complete. Keep the FTP connection closed while the file is built.',
      where: ['src/main/mule/price-export.xml: file:write, ftp:write and ftp:rename after the transform'],
      prevent: ['Ask the partner for the firewall idle timeout of every route before a long transfer is designed', 'Compare the size written with the size on the server after each export']
    },
  },

  {
    id: 'ftp-too-many-connections',
    title: 'Parallel reads open more connections than the server allows',
    severity: 'P2',
    error: 'FTP:CONNECTIVITY: 421 Too many connections from this user (max 5)',
    symptom: 'On busy mornings, many of the stock files fail to read. On quiet days every file is read without a problem.',
    story:
      'Bayline Carriers drops one stock file per warehouse in /upload, up to 40 on a busy morning. stock-ftp-intake lists the folder and reads the files in a parallel for each with 20 at the same time, for speed. Each read takes its own connection from the pool, and the pool has no limit. The Bayline server accepts 5 connections per user and refuses the rest with 421. The flow parks the files that fail.',
    app: 'stock-ftp-intake',
    flow: {
      name: 'stock-intakeFlow',
      steps: [
        ['src', 'Scheduler', 'every 5 minutes'],
        ['list', 'FTP List', '/upload, stock_*.csv'],
        ['read', 'FTP Read', 'parallel for each, 20 at a time'],
        ['db', 'Database Bulk insert', 'STOCK_STG'],
      ],
      handler: ['On Error Continue', 'move to /error'],
    },
    failAt: 'read',
    metrics: [
      { id: 'refused', label: 'Reads refused with 421', start: 0, broken: 14, patched: 0, fixed: 0 },
      { id: 'late', label: 'Warehouses without a stock file', start: 3, broken: 0.5, patched: -2, fixed: -3 },
    ],
    logs: {
      start: [['ERROR', 'stock-intakeFlow: FTP:CONNECTIVITY 421 Too many connections from this user (max 5), stock_WH{n}.csv']],
      broken: [
        ['DEBUG', 'Carrier_FTP: pool active connections 20, opening stock_WH{n}.csv'],
        ['ERROR', 'stock-intakeFlow: FTP:CONNECTIVITY 421 Too many connections from this user (max 5), file moved to /error'],
      ],
      patched: [['INFO', 'stock-intakeFlow: stock_WH{n}.csv read after the busy hour, STOCK_STG loaded']],
      fixed: [['INFO', 'stock-intakeFlow: stock_WH{n}.csv read, pool 4 of 4, inserted']],
      deployed: [['DEBUG', 'Carrier_FTP: pooling profile maxActive 4, waiting reads queue for a free connection']],
    },
    evidence: [
      { title: 'Vendor FTP server log', text: '06:00:03 svc-mule connected (1 of 5)\n06:00:03 svc-mule connected (5 of 5)\n06:00:03 421 Too many connections from this user (max 5)  x 15\n06:00:04 svc-mule connected (5 of 5)' },
      { title: 'The connection in global.xml', text: '<ftp:config name="Carrier_FTP">\n  <ftp:connection host="\${ftp.host}" port="21"\n      username="\${ftp.user}" password="\${secure::ftp.password}"\n      workingDir="/upload"/>\n</ftp:config>' },
      { title: 'Files in /error this morning', text: 'stock_WH07.csv, stock_WH11.csv, stock_WH12.csv, stock_WH19.csv ... 15 files\nEvery one of them is complete on the server and reads fine by hand.' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'On busy mornings many stock files fail to read with a "too many connections" answer. On quiet days every file is read.',
        why: 'The app reads up to 20 files at the same time, and its connection pool has no limit, so it opens 20 connections. The Bayline server allows only 5 per user.',
        goal: 'Find how many connections the app opens, then limit the pool below the server limit so extra reads wait for a free connection.',
      },
      terms: [
        ['Connection pool', 'A set of connections that the app opens once and reuses.'],
        ['Parallel for each', 'A loop that runs several items at the same time.'],
        ['421', 'The FTP answer that says the server refuses new connections.'],
        ['Pooling profile', 'The settings that limit the pool: how many connections, and what to do when all are busy.'],
        ['Exhausted pool', 'All connections of the pool are in use.'],
      ],
      tools: [
        { id: 'server', title: 'Vendor FTP server: connections of svc-mule', relevant: true, text: '06:00:03  svc-mule connected, 1 of 5 ... 5 of 5\n06:00:03  421 Too many connections from this user (max 5), 15 times\n06:00:04  svc-mule connected, 5 of 5', says: 'The server allows 5 connections and refused 15 at the same moment.' },
        { id: 'xml', title: 'The connection in global.xml', relevant: true, text: 'ftp:connection  host=${ftp.host}  port=21\n  workingDir=/upload\n  pooling-profile: none', says: 'There is no limit on the pool, so the app opens a connection for every parallel read.' },
        { id: 'error', title: 'Files in /error this morning', relevant: true, text: '15 files: stock_WH07.csv, stock_WH11.csv, stock_WH12.csv, stock_WH19.csv and 11 more\nChecked by hand: each file is complete and reads fine', says: 'The files are good. They were refused only because of the connection limit.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Memory 35%, CPU 18%\nRestarts: 0', says: 'The worker is healthy.' },
        { id: 'net', title: 'Network to Bayline', relevant: false, text: 'Ping 41 ms, packet loss 0%\ntcp/21: open', says: 'The network is fine and the server is reachable.' },
        { id: 'account', title: 'Account svc-mule', relevant: false, text: 'Active, password valid until 2027-02-10\nLogin ok', says: 'The login works for the first 5 connections. This is a count problem, not a password problem.' },
      ],
      edit: {
        hints: [
          'The server allows 5 connections per user. Count how many the app opens at the same time.',
          'Limit the pool below 5 and make reads wait when all connections are busy. Keep the size in a property.',
          'Open box: >. Pool box: <pooling-profile maxActive="${ftp.pool.max}" maxIdle="${ftp.pool.max}" exhaustedAction="WHEN_EXHAUSTED_WAIT" maxWait="120" maxWaitUnit="SECONDS"/>. Close box: </ftp:connection>. Comment: <!-- config-prod.yaml: ftp.pool.max: "4" -->',
        ],
        template: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload"[[open|/>]]
    [[pool|]]
  [[close|]]
</ftp:config>
[[note|]]`,
        pass: {
          open: '>',
          pool: '<pooling-profile maxActive="${ftp.pool.max}" maxIdle="${ftp.pool.max}" exhaustedAction="WHEN_EXHAUSTED_WAIT" maxWait="120" maxWaitUnit="SECONDS"/>',
          close: '</ftp:connection>',
          note: '<!-- config-prod.yaml: ftp.pool.max: "4" -->',
        },
        fields: {
          open: { accept: (v) => v === '>', note: 'The connection tag must stay open with > so that the pooling profile can sit inside it.' },
          pool: {
            accept: (v) => {
              const m = /maxActive\s*=\s*["']([^"']+)["']/.exec(v)
              if (!/<pooling-profile\b/.test(v) || !m || !/exhaustedAction\s*=\s*["']WHEN_EXHAUSTED_WAIT["']/.test(v)) return false
              return /^\$\{[\w.]+\}$/.test(m[1]) || (Number(m[1]) >= 1 && Number(m[1]) <= 4)
            },
            note: 'The pool must stay below the server limit of 5 (4 or a property), and reads must wait when it is full with WHEN_EXHAUSTED_WAIT.',
          },
          close: { accept: (v) => /^<\/ftp:connection>$/.test(v), note: 'Close the connection tag with </ftp:connection>.' },
          note: { accept: (v) => /ftp\.pool\.max/.test(v) && /4/.test(v), note: 'The comment must say that config-prod.yaml sets ftp.pool.max to "4".' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['DEBUG', 'Carrier_FTP: pool active connections 20, opening stock_WH22.csv'],
          ['ERROR', 'stock-intakeFlow: FTP:CONNECTIVITY 421 Too many connections from this user (max 5), the pool still opens more than the server allows'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Copy the parked files from /error back to /upload when the busy hour is over and let the app read them', ok: true, note: 'The stock is loaded for all warehouses by 08:00. The next busy morning opens 20 connections again and the same files are refused.', log: [['INFO', 'ftp> rename /error/stock_WH07.csv /upload/stock_WH07.csv, 15 files'], ['INFO', 'stock-intakeFlow: 15 files read, STOCK_STG loaded']] },
        { label: 'Raise the number of parallel reads to 40 so the folder is read faster', ok: false, note: 'More reads at the same time means more connection attempts. The server still allows 5 and now refuses even more of them.' },
        { label: 'Restart the application', ok: false, note: 'The next list finds the same 40 files and opens 20 connections at once again.', log: [['INFO', 'Application restarted'], ['ERROR', 'stock-intakeFlow: FTP:CONNECTIVITY 421 Too many connections from this user (max 5)']] },
      ],
      relapse: 8,
      back: [['ERROR', 'stock-intakeFlow: FTP:CONNECTIVITY 421 Too many connections from this user (max 5), stock_WH22.csv'], ['WARN', 'Another busy morning: the pool has no limit, so 20 connections are opened at once.']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Carrier_FTP connection, Pooling Profile tab',
      lang: 'xml',
      before: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload"/>
</ftp:config>`,
      options: [
        {
          label: 'Set a pooling profile below the server limit that makes reads wait, with the size as a property',
          ok: true,
          note: 'The pool never opens more than 4 connections, one below the limit of 5 so a manual login still works. The 20 parallel reads wait for a free connection in place of opening a new one, so every file is read and nothing is refused.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload">
    <pooling-profile maxActive="\${ftp.pool.max}" maxIdle="\${ftp.pool.max}"
        exhaustedAction="WHEN_EXHAUSTED_WAIT"
        maxWait="120" maxWaitUnit="SECONDS"/>
  </ftp:connection>
</ftp:config>
<!-- config-prod.yaml: ftp.pool.max: "4" -->`,
        },
        {
          label: 'Set the pool to 20 connections so every parallel read has its own',
          ok: false,
          note: 'The pool matches the app and not the server. The server still accepts 5 and refuses the other 15, the same as before.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload">
    <pooling-profile maxActive="20" maxIdle="20"/>
  </ftp:connection>
</ftp:config>`,
        },
        {
          label: 'Add reconnect-forever to the connection',
          ok: false,
          note: 'A refused connection is not a lost connection, so the reconnection does not apply to the 421 of a read. The pool still opens too many.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload">
    <reconnection>
      <reconnect-forever frequency="5000"/>
    </reconnection>
  </ftp:connection>
</ftp:config>`,
        },
        {
          label: 'Set a pooling profile of 4 that fails at once when it is full',
          ok: false,
          note: 'The pool stays under the server limit, but a read that finds no free connection fails with an error in place of waiting. Most of the 20 parallel reads still fail.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" port="21"
      username="\${ftp.user}" password="\${secure::ftp.password}"
      workingDir="/upload">
    <pooling-profile maxActive="4" maxIdle="4"
        exhaustedAction="WHEN_EXHAUSTED_FAIL"/>
  </ftp:connection>
</ftp:config>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Bayline Carriers: 40 stock files uploaded to /upload at 06:00'],
      ['DEBUG', 'Carrier_FTP: pool active 4 of 4, 16 reads wait for a free connection'],
      ['INFO', 'stock-intakeFlow: 40 files read in 3 minutes, no 421, STOCK_STG loaded'],
    ],
    cause: 'The connection has no pooling profile and the parallel for each runs 20 reads at the same time, so the pool opens 20 connections. The server allows 5 per user and refuses the others with 421, and the error handler parks those files. Quiet days have fewer than 5 files, which is why it passed in test.',
    second: {
      title: 'Pooled connections go stale between the 5 minute runs',
      symptom: 'Busy mornings are fine. At the first poll after a quiet period the first reads fail with a reset connection, and the rest of the files read well.',
      error: 'FTP:CONNECTIVITY: Connection reset by peer, reading stock_WH01.csv on a pooled connection',
      log: [
        ['DEBUG', 'Carrier_FTP: pool idle 4 of 4, last used 5 minutes ago'],
        ['INFO', 'Vendor server: 421 Idle timeout after 60 seconds, connection closed (4 times)'],
        ['ERROR', 'stock-intakeFlow: FTP:CONNECTIVITY Connection reset by peer on the first 4 reads of the run'],
        ['INFO', 'stock-intakeFlow: later reads open new connections and succeed'],
      ],
      causes: [
        { label: 'The server lowered its limit to fewer than 4 connections.', ok: false },
        { label: 'The pool keeps 4 idle connections between runs, and the server closes them after 60 seconds, so the first reads use dead ones.', ok: true },
        { label: 'The reads wait longer than maxWait of 120 seconds for a free connection.', ok: false },
        { label: 'The parallel for each opens more than 4 connections again.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: the pooling profile of the Carrier_FTP connection, Pooling Profile tab',
      fix: [
        { label: 'Add reconnect-forever to the connection', ok: false, note: 'A pooled connection that the server closed is not seen as lost until it is used. The first reads still fail.' },
        { label: 'Raise maxIdle to 20', ok: false, note: 'More idle connections means more dead ones waiting, and the server allows 5 anyway.' },
        { label: 'Run the scheduler every 30 seconds to keep the connections warm', ok: false, note: 'It makes 2880 polls a day on the vendor server, and any gap longer than 60 seconds brings the stale connections back.' },
        { label: 'Set minEvictionMillis and evictionCheckIntervalMillis in the pooling profile, below the 60 second idle limit', ok: true, note: 'The pool closes a connection after 30 seconds idle, so a run starts on fresh connections. The wait setting of the first fix stays.' },
      ],
      deployed: [['DEBUG', 'Carrier_FTP: idle connections evicted after 30 s, run starts with 0 idle and 4 new connections']],
      lesson: 'The pool of the first fix keeps connections open to be fast, and the server has its own idle limit. A pool needs an eviction time shorter than every idle timeout between the app and the server.',
    },
    runbook: {
      quick: 'Put the parked files back in /upload after the busy hour and let the app read them.',
      permanent: 'Add a pooling profile to the ftp:connection with maxActive below the server limit and exhaustedAction WHEN_EXHAUSTED_WAIT, so reads queue for a connection. Keep the size in a property per environment.',
      where: ['src/main/mule/global.xml: pooling-profile on ftp:connection', 'src/main/resources/config-prod.yaml: ftp.pool.max'],
      prevent: ['Ask each partner for the connection limit per user and write it next to the connection', 'Test with a folder of 40 files in the test environment, not 3']
    },
  },

  {
    id: 'ftp-file-purged-before-read',
    title: 'The vendor deletes files before the hourly job reads them',
    severity: 'P2',
    error: 'FTP:FILE_DOES_NOT_EXIST: 550 /upload/stock_0105.csv: No such file or directory',
    symptom: 'Some files are listed and then cannot be read. Missing files are different on every run and nobody can say why.',
    story:
      'Brightmart drops stock files in /upload all day. Its server has a clean up job that deletes files older than 15 minutes, to keep the folder small. stock-ftp-intake runs once an hour, lists the folder, and reads each file in a for each. The list is fresh, but by the time the loop reaches the later files the clean up job has removed them. Only files from the last 15 minutes of each hour survive.',
    app: 'stock-ftp-intake',
    flow: {
      name: 'stock-intakeFlow',
      steps: [
        ['src', 'Scheduler', 'every hour'],
        ['list', 'FTP List', '/upload, *.csv'],
        ['read', 'FTP Read', 'for each file'],
        ['db', 'Database Bulk insert', 'STOCK_STG'],
      ],
      handler: ['On Error Continue', 'log and go to the next file'],
    },
    failAt: 'read',
    metrics: [
      { id: 'missed', label: 'Stock files never loaded today', start: 0, broken: 6, patched: -10, fixed: -20 },
      { id: 'errors', label: 'Read errors (550)', start: 0, broken: 3, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [['ERROR', 'stock-intakeFlow: FTP:FILE_DOES_NOT_EXIST 550 /upload/stock_0105.csv: No such file or directory']],
      broken: [
        ['INFO', 'stock-intakeFlow: listed 52 files in /upload at 11:00'],
        ['ERROR', 'stock-intakeFlow: FTP:FILE_DOES_NOT_EXIST 550 stock_{n}.csv, deleted by the server after the list, skipped'],
      ],
      patched: [['INFO', 'Vendor resent stock_{n}.csv, loaded by hand into STOCK_STG']],
      fixed: [['INFO', 'stock-intakeFlow: stock_{n}.csv read within 30 s of its arrival, moved to /archive']],
      deployed: [['DEBUG', 'Vendor_FTP: listener polling /upload every 30 s, files moved to /archive after the read']],
    },
    evidence: [
      { title: 'Vendor server clean up rule', text: 'cron */5: delete /upload/* older than 15 minutes\n52 files listed at 11:00:02\n39 of them were already deleted when the loop asked for them' },
      { title: 'The scheduler and the list in stock-intake.xml', text: '<scheduler>\n  <scheduling-strategy><cron expression="0 0 * * * ?"/></scheduling-strategy>\n</scheduler>\n<ftp:list config-ref="Vendor_FTP" directory="/upload"/>' },
      { title: 'Loaded rows by hour in STOCK_STG', text: 'Files loaded per hour: 13 out of about 52 sent\nEvery loaded file has a time between :45 and :59' },
    ],
    guide: {
      plain: {
        happened: 'Some stock files are listed and then cannot be read. The missing files are different on every run.',
        why: 'The flow lists the folder once an hour and reads the files one by one afterwards. The vendor server deletes every file after 15 minutes, so the later files are gone before the loop reaches them.',
        goal: 'Find why a file that was listed a moment ago does not exist, then change the flow so each file is read soon after it arrives.',
      },
      terms: [
        ['Clean up job', 'A job on the vendor server that deletes old files to keep a folder small.'],
        ['FTP listener', 'A source that polls a folder and starts the flow for each new file.'],
        ['Poll', 'One check of a folder for new files.'],
        ['moveToDirectory', 'A listener setting that moves a file to another folder after it is read.'],
        ['Quiet time', 'How long a file must stay unchanged before it is read, so a file still being written is skipped.'],
      ],
      tools: [
        { id: 'cron', title: 'Vendor server clean up rule', relevant: true, text: 'cron */5: delete /upload/* older than 15 minutes\n52 files listed at 11:00:02\n39 of them were already deleted when the loop asked for them', says: 'Files live in /upload for 15 minutes only. A list taken once an hour is old before the loop finishes.' },
        { id: 'sched', title: 'The scheduler and the list in stock-intake.xml', relevant: true, text: '<scheduler> cron "0 0 * * * ?"\n<ftp:list directory="/upload"/>\n<foreach> ftp:read each file', says: 'The flow lists once an hour, then reads each file later in a loop.' },
        { id: 'hour', title: 'Loaded rows by hour in STOCK_STG', relevant: true, text: 'Files loaded per hour: 13 out of about 52 sent\nEvery loaded file has a time between :45 and :59', says: 'Only the files from the last 15 minutes of the hour survive. This matches the clean up rule.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Memory used 31%, CPU 6%\nRestarts: 0', says: 'The worker is healthy. This is not a memory problem.' },
        { id: 'db', title: 'Database STOCK_STG', relevant: false, text: 'Connections 1 of 10\nErrors: 0\nInserts that arrive are fast and correct', says: 'The database is fine. It only gets the files that were read.' },
        { id: 'login', title: 'FTP login check', relevant: false, text: 'Login to Vendor_FTP: ok\nList of /upload: ok', says: 'The login works. The error is about a file, not the connection.' },
      ],
      edit: {
        hints: [
          'The clean up job runs after 15 minutes. The flow has to read a file much sooner than that.',
          'A listener polls often and reads each file in the same poll. It replaces the scheduler, the list and the loop.',
          'Listener box: <ftp:listener config-ref="Vendor_FTP" directory="/upload" moveToDirectory="/archive">. Frequency box: <fixed-frequency frequency="${stock.pollMs}"/>. The box for the list and the loop becomes the closing tag of the listener. The last box closes the flow and adds a comment that names stock.pollMs with the value "30000".',
        ],
        template: `<flow name="stock-intakeFlow">
  [[src|<scheduler>]]
    <scheduling-strategy>
      [[freq|<cron expression="0 0 * * * ?"/>]]
    </scheduling-strategy>
  [[matcher|</scheduler>]]
  [[close|<ftp:list config-ref="Vendor_FTP" directory="/upload"/> <foreach> <ftp:read config-ref="Vendor_FTP" path="#[payload.attributes.path]"/>]]
    <db:bulk-insert config-ref="Stock_DB"/>
  [[tail|</foreach> </flow>]]`,
        pass: {
          src: '<ftp:listener config-ref="Vendor_FTP" directory="/upload" moveToDirectory="/archive">',
          freq: '<fixed-frequency frequency="\${stock.pollMs}"/>',
          matcher: '<ftp:matcher filenamePattern="stock_*.csv" notUpdatedInTheLast="10" timeUnit="SECONDS"/>',
          close: '</ftp:listener>',
          tail: '</flow> <!-- config-prod.yaml: stock.pollMs: "30000" -->',
        },
        fields: {
          src: { accept: (v) => /^<ftp:listener\s/.test(v) && /config-ref="Vendor_FTP"/.test(v) && /directory="\/upload"/.test(v) && /moveToDirectory="\/archive"/.test(v) && />$/.test(v) && !/\/>$/.test(v), note: 'The source must be an ftp:listener on /upload that moves each file to /archive after the read.' },
          freq: { accept: (v) => /^<fixed-frequency\s+frequency="\$\{stock\.pollMs\}"\s*\/>$/.test(v), note: 'The poll must be a fixed frequency that comes from the property stock.pollMs.' },
          matcher: { accept: (v) => /^<ftp:matcher\s/.test(v) && /filenamePattern="stock_\*\.csv"/.test(v) && /notUpdatedInTheLast="10"/.test(v) && /timeUnit="SECONDS"/.test(v) && /\/>$/.test(v), note: 'The matcher must pick stock_*.csv and wait until a file is quiet for 10 seconds.' },
          close: { accept: (v) => v === '</ftp:listener>', note: 'The listener starts the flow for each file and reads it, so the list, the for each and the read all go. Close the listener here.' },
          tail: { accept: (v) => /^<\/flow>\s*<!--/.test(v) && /stock\.pollMs/.test(v) && /30000/.test(v) && !/foreach/.test(v), note: 'The for each is gone. Close the flow, then add a comment that shows the property stock.pollMs with the value 30000 for config-prod.yaml.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'stock-intakeFlow: listed 52 files in /upload at 12:00'],
          ['ERROR', 'stock-intakeFlow: FTP:FILE_DOES_NOT_EXIST 550 stock_0212.csv, the file was deleted by the server after the list'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Brightmart to resend the files of the day and run the flow by hand right after they arrive', ok: true, note: 'The stock for today is complete. Tomorrow the hourly run again finds most of the files gone, because the clean up job has not changed.', log: [['INFO', 'Vendor: 52 files resent to /upload at 15:00'], ['INFO', 'stock-intakeFlow: run by hand, 52 files read, 0 errors']] },
        { label: 'Skip a missing file without an error so the log is quiet', ok: false, note: 'The error is hidden and the data is still missing. The stock of the store behind the missing file is wrong and nobody knows.' },
        { label: 'Wrap the read in until-successful with 5 tries', ok: false, note: 'The file was deleted. The 5th try asks for a file that does not exist, the same as the first.', log: [['WARN', 'stock-intakeFlow: until-successful, try 3 of 5'], ['ERROR', 'stock-intakeFlow: FTP:FILE_DOES_NOT_EXIST 550']] },
      ],
      relapse: 8,
      back: [['INFO', 'stock-intakeFlow: listed 48 files in /upload at 12:00'], ['ERROR', 'stock-intakeFlow: FTP:FILE_DOES_NOT_EXIST 550 stock_0212.csv, the file was deleted by the server']],
    },
    permanent: {
      file: 'src/main/mule/stock-intake.xml',
      where: 'Anypoint Studio: the start of stock-intakeFlow, in place of the scheduler, list and for each',
      lang: 'xml',
      before: `<flow name="stock-intakeFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 * * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <ftp:list config-ref="Vendor_FTP" directory="/upload"/>
  <foreach>
    <ftp:read config-ref="Vendor_FTP" path="#[payload.attributes.path]"/>
    <db:bulk-insert config-ref="Stock_DB"/>
  </foreach>
</flow>`,
      options: [
        {
          label: 'Read each file as it arrives with the FTP listener every 30 seconds, and move it away when it is read',
          ok: true,
          note: 'The listener lists and reads in the same poll, so a file is read within 30 seconds, long before the 15 minute clean up. Moving it to /archive after the read keeps the folder small. The quiet time keeps a file that is still being written out of the poll.',
          after: `<flow name="stock-intakeFlow">
  <ftp:listener config-ref="Vendor_FTP" directory="/upload"
      moveToDirectory="/archive">
    <scheduling-strategy>
      <fixed-frequency frequency="\${stock.pollMs}"/>
    </scheduling-strategy>
    <ftp:matcher filenamePattern="stock_*.csv"
        notUpdatedInTheLast="10" timeUnit="SECONDS"/>
  </ftp:listener>
  <db:bulk-insert config-ref="Stock_DB"/>
</flow>
<!-- config-prod.yaml: stock.pollMs: "30000" -->`,
        },
        {
          label: 'Run the scheduler every 20 minutes in place of every hour',
          ok: false,
          note: 'The window is shorter but still longer than the 15 minute clean up, and the loop over 50 files still takes time after the list. Files are still lost, only fewer of them.',
          after: `<flow name="stock-intakeFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0/20 * * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <ftp:list config-ref="Vendor_FTP" directory="/upload"/>
  <foreach>
    <ftp:read config-ref="Vendor_FTP" path="#[payload.attributes.path]"/>
    <db:bulk-insert config-ref="Stock_DB"/>
  </foreach>
</flow>`,
        },
        {
          label: 'Read the files in a parallel for each so the loop finishes sooner',
          ok: false,
          note: 'The loop is faster, but the list still happens once an hour. Every file that arrived more than 15 minutes before the run is already gone.',
          after: `<flow name="stock-intakeFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 * * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <ftp:list config-ref="Vendor_FTP" directory="/upload"/>
  <parallel-foreach maxConcurrency="4">
    <ftp:read config-ref="Vendor_FTP" path="#[payload.attributes.path]"/>
    <db:bulk-insert config-ref="Stock_DB"/>
  </parallel-foreach>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Brightmart: stock_0105.csv uploaded to /upload at 11:07'],
      ['DEBUG', 'stock-intakeFlow: listener poll at 11:07:30, stock_0105.csv quiet for 10 s'],
      ['INFO', 'stock-intakeFlow: stock_0105.csv read and inserted, moved to /archive, 52 of 52 files today']
    ],
    cause: 'The flow lists once an hour and reads later, while the vendor deletes files after 15 minutes. A file that arrived early in the hour is gone before the loop reaches it, so the error depends on how long each file sat in the folder.',
    second: {
      title: 'A second app finds the folder empty after the files are moved',
      symptom: 'All 52 files are loaded every day now. The stock report app, which reads the same /upload folder at the end of each hour, finds no files.',
      error: 'No error: stock-ftp-report lists /upload at 11:59 and finds 0 files',
      log: [
        ['INFO', 'stock-intakeFlow: 52 of 52 files read within 30 s and moved to /archive'],
        ['DEBUG', 'Vendor: clean up job unchanged, deletes files in /upload after 15 minutes'],
        ['INFO', 'stock-ftp-report: listing /upload at 11:59, 0 files'],
        ['WARN', 'stock-ftp-report: hourly report written with 0 stores, 52 expected'],
      ],
      causes: [
        { label: 'The report app reads the same /upload folder, and the intake now moves each file to /archive within 30 seconds.', ok: true },
        { label: 'The vendor stopped sending files.', ok: false },
        { label: 'The vendor clean up job now deletes files sooner.', ok: false },
        { label: 'The listener stopped and no new files are read.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: the FTP listener of stock-intakeFlow, the post processing settings',
      fix: [
        { label: 'Hold each file for 14 minutes before the move', ok: false, note: 'The vendor job deletes files at 15 minutes, so the margin is one minute, and a late read brings the first problem back.' },
        { label: 'Copy each file back to /upload after the move', ok: false, note: 'A copy in /upload is a new file for the listener, so it is read again and again.' },
        { label: 'Remove moveToDirectory and use watermarkEnabled="true", so each file is read once and stays for the vendor clean up', ok: true, note: 'The watermark remembers the files already read by name and update time, so none is read twice. The folder stays as the vendor and the report app expect it, and the clean up job empties it after 15 minutes.' },
        { label: 'Ask Brightmart to keep files for 24 hours', ok: false, note: 'Our own move takes the files out of /upload whatever the vendor keeps, so the report still finds nothing.' },
      ],
      deployed: [['INFO', 'stock-intakeFlow: watermark on, 52 files read once and left in /upload until the vendor clean up']],
      lesson: 'Moving files changes a folder that other readers may share. Ask who else reads a folder before the intake empties it, and prefer a watermark when the owner of the folder does the clean up.',
    },
    runbook: {
      quick: 'Ask the vendor to resend the files of the day and run the flow by hand while they are in the folder.',
      permanent: 'Read files as they arrive with ftp:listener on a short frequency and move each one to /archive after the read. Do not list now and read later on a folder with a clean up rule.',
      where: ['src/main/mule/stock-intake.xml: ftp:listener replaces scheduler, ftp:list and foreach', 'src/main/resources/config-prod.yaml: stock.pollMs'],
      prevent: ['Ask partners how long a file stays in the folder before design starts', 'Compare the number of files sent with the number loaded each day and alert on a gap']
    },
  },

  {
    id: 'ftp-reconnect-gives-up',
    title: 'The FTP listener stops for good after a short server outage',
    severity: 'P1',
    error: 'FTP:CONNECTIVITY: Connection refused, reconnection failed after 3 attempts, message source stopped',
    symptom: 'After the vendor server was down for 20 minutes, no file was read for 2 days. The app showed as running.',
    story:
      'Bayline Carriers restarts its FTP server on the first Sunday of each month for 20 minutes. carrier-ftp-intake has a reconnection of 3 tries, 2 seconds apart. The tries run out in 6 seconds, the listener stops and Mule does not start it again. The application status in Runtime Manager stays green, because the app itself is up. Nobody noticed until the carriers asked on Tuesday why their files were not processed.',
    app: 'carrier-ftp-intake',
    flow: {
      name: 'carrier-intakeFlow',
      steps: [
        ['src', 'FTP On New or Updated File', '/upload, *.csv, reconnect 3 times'],
        ['read', 'Transform Message', 'CSV to Java'],
        ['db', 'Database Bulk insert', 'CARRIER_EVENTS'],
        ['move', 'FTP Move', 'to /archive'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'waiting', label: 'Files waiting in /upload', start: 3, broken: 4, patched: -10, fixed: -10 },
      { id: 'hours', label: 'Hours since the last file was read', start: 0, broken: 6, patched: -60, fixed: -60, max: 60 },
    ],
    logs: {
      start: [['ERROR', 'Carrier_FTP: FTP:CONNECTIVITY Connection refused, reconnection failed after 3 attempts, message source stopped']],
      broken: [
        ['WARN', 'Carrier_FTP: reconnecting, attempt 3 of 3, next in 2000 ms'],
        ['ERROR', 'carrier-intakeFlow: FTP:CONNECTIVITY Connection refused, the listener is stopped and does not poll'],
      ],
      patched: [['INFO', 'carrier-intakeFlow: listener started, carrier_{n}.csv read and moved']],
      fixed: [['INFO', 'carrier-intakeFlow: carrier_{n}.csv read and moved to /archive']],
      deployed: [['DEBUG', 'Carrier_FTP: reconnect-forever, every 60 s, blocking false']],
    },
    evidence: [
      { title: 'Application log of the outage', text: '03:00:01 Carrier_FTP: Connection refused\n03:00:03 reconnection attempt 1 of 3 failed\n03:00:05 reconnection attempt 2 of 3 failed\n03:00:07 reconnection attempt 3 of 3 failed, message source stopped\n03:20:00 vendor server is up again, nothing in the log until Tuesday' },
      { title: 'The connection in global.xml', text: '<ftp:config name="Carrier_FTP">\n  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"\n      password="\${secure::ftp.password}">\n    <reconnection>\n      <reconnect count="3" frequency="2000"/>\n    </reconnection>\n  </ftp:connection>\n</ftp:config>' },
      { title: 'Runtime Manager', text: 'carrier-ftp-intake  Status: Started  Workers: 1 running  CPU 1%  Messages: 0 in the last 48 hours' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'After the vendor server was down for 20 minutes, no file was read for 2 days, and the app still showed as running.',
        why: 'The connection retries only 3 times, 2 seconds apart. After 6 seconds Mule gives up and stops the listener for good, while the app itself stays up and green.',
        goal: 'Find why the listener stopped, then make the connection retry slowly with no end, so it starts again when the server is back.',
      },
      terms: [
        ['Message source', 'The start of a flow, here the FTP listener. If it stops, the flow never runs.'],
        ['Reconnection', 'The rule for how a connector tries again after it loses the connection.'],
        ['Reconnect forever', 'A retry rule with no end, one try every set time.'],
        ['Blocking', 'When true, the app waits for the connection before it does other work.'],
        ['Frequency', 'The pause between two tries, in milliseconds.'],
      ],
      tools: [
        { id: 'log', title: 'Application log of the outage', relevant: true, text: '03:00:01  connection refused\n03:00:03  attempt 1 of 3 failed\n03:00:05  attempt 2 of 3 failed\n03:00:07  attempt 3 of 3 failed, message source stopped\n          then nothing until Tuesday', says: 'The listener gave up after 6 seconds and never started again, even after the server was back at 03:20.' },
        { id: 'xml', title: 'The connection in global.xml', relevant: true, text: 'ftp:connection  host=${ftp.host}\n  reconnection: reconnect count=3 frequency=2000', says: 'The rule allows only 3 tries, 2 seconds apart.' },
        { id: 'rm', title: 'Runtime Manager: carrier-ftp-intake', relevant: true, text: 'Status: Started, 1 worker running\nCPU 1%\nMessages in the last 48 hours: 0', says: 'The app looks healthy but handled nothing in 2 days. The green status hides a stopped listener.' },
        { id: 'server', title: 'Vendor FTP server today', relevant: false, text: 'Server up since 03:20 on Sunday\nLogin ok\n31 files waiting in /upload', says: 'The server is fine and the files are there. The app is the one that is not asking.' },
        { id: 'account', title: 'Account svc on the vendor server', relevant: false, text: 'Account active, password valid\nLocked: no', says: 'The account is fine.' },
        { id: 'db', title: 'Database CARRIER_EVENTS', relevant: false, text: 'Connections 0 of 10\nErrors: 0\nLast insert: Sunday 02:40', says: 'The database is healthy and has not been asked to write since Sunday.' },
      ],
      edit: {
        hints: [
          'The listener stopped after three quick tries. Look at the reconnection rule.',
          'A rule with no end keeps trying until the server is back. Make the pause long, and let the rest of the app keep running.',
          'Rule box: <reconnect-forever frequency="${ftp.reconnectMs}" blocking="false"/>. Comment box: <!-- config-prod.yaml: ftp.reconnectMs: "60000" -->',
        ],
        template: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"
      password="\${secure::ftp.password}">
    <reconnection>
      [[rec|<reconnect count="3" frequency="2000"/>]]
    </reconnection>
  </ftp:connection>
</ftp:config>
[[note|]]`,
        pass: {
          rec: '<reconnect-forever frequency="${ftp.reconnectMs}" blocking="false"/>',
          note: '<!-- config-prod.yaml: ftp.reconnectMs: "60000" -->',
        },
        fields: {
          rec: {
            accept: (v) => {
              const f = /frequency\s*=\s*["']([^"']+)["']/.exec(v)
              if (!/<reconnect-forever\b/.test(v) || !/blocking\s*=\s*["']false["']/.test(v) || !f) return false
              return /^\$\{[\w.]+\}$/.test(f[1]) || Number(f[1]) >= 30000
            },
            note: 'The rule must never give up (reconnect-forever), wait at least 30 seconds between tries, and not block the app (blocking false).',
          },
          note: { accept: (v) => /ftp\.reconnectMs/.test(v) && /<!--/.test(v), note: 'The comment must say that config-prod.yaml sets ftp.reconnectMs, to 60000.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'Carrier_FTP: reconnecting, attempt 3 of 3, next in 2000 ms'],
          ['ERROR', 'Carrier_FTP: reconnection failed after 3 attempts, message source stopped'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Restart the application in Runtime Manager, which starts the listener, and check the first file', ok: true, note: 'The listener starts and reads the files that waited since Sunday. The next outage longer than 6 seconds stops it again.', log: [['INFO', 'Runtime Manager: application restarted'], ['INFO', 'carrier-intakeFlow: 31 waiting files read and moved to /archive']] },
        { label: 'Ask Bayline to stop restarting its server', ok: false, note: 'Servers restart for patches and fail on their own too. An app that depends on a perfect partner will stop again.' },
        { label: 'Set the listener to poll every 10 seconds', ok: false, note: 'A stopped source does not poll at all, so the frequency has no effect. The listener must be started first.', log: [['INFO', 'Application redeployed with poll every 10 s'], ['WARN', 'carrier-intakeFlow: listener started, vendor server still down, reconnection ends after 3 tries']] },
      ],
      relapse: 10,
      back: [['WARN', 'Carrier_FTP: the vendor server restarts for a patch, 14 minutes'], ['ERROR', 'Carrier_FTP: reconnection failed after 3 attempts, message source stopped']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Carrier_FTP connection, Reconnection tab',
      lang: 'xml',
      before: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"
      password="\${secure::ftp.password}">
    <reconnection>
      <reconnect count="3" frequency="2000"/>
    </reconnection>
  </ftp:connection>
</ftp:config>`,
      options: [
        {
          label: 'Use reconnect-forever with a slow frequency that does not block the app',
          ok: true,
          note: 'The source keeps trying every minute for as long as the server is down, and it starts to read again by itself when the server is back. blocking="false" keeps the other flows of the app running during the wait. The account is not locked, because the login is not what fails.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"
      password="\${secure::ftp.password}">
    <reconnection>
      <reconnect-forever frequency="\${ftp.reconnectMs}"
          blocking="false"/>
    </reconnection>
  </ftp:connection>
</ftp:config>
<!-- config-prod.yaml: ftp.reconnectMs: "60000" -->`,
        },
        {
          label: 'Raise the reconnection to 10 tries, 2 seconds apart',
          ok: false,
          note: 'The tries now run out in 20 seconds. An outage of 20 minutes ends the same way: the listener stops and stays stopped.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"
      password="\${secure::ftp.password}">
    <reconnection>
      <reconnect count="10" frequency="2000"/>
    </reconnection>
  </ftp:connection>
</ftp:config>`,
        },
        {
          label: 'Set failsDeployment="true" on the reconnection',
          ok: false,
          note: 'That setting decides if a failed connection at start time stops the deployment. It does nothing for a connection lost while the app is running.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"
      password="\${secure::ftp.password}">
    <reconnection failsDeployment="true">
      <reconnect count="3" frequency="2000"/>
    </reconnection>
  </ftp:connection>
</ftp:config>`,
        },
        {
          label: 'Use reconnect-forever every 1 second',
          ok: false,
          note: 'It never gives up, but 1200 attempts in a 20 minute outage fill the log and load the vendor server as it starts. The reconnection should be slow so that a restarting server is not hit.',
          after: `<ftp:config name="Carrier_FTP">
  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"
      password="\${secure::ftp.password}">
    <reconnection>
      <reconnect-forever frequency="1000"/>
    </reconnection>
  </ftp:connection>
</ftp:config>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Carrier_FTP: Connection refused, vendor server restarting, next try in 60 s'],
      ['WARN', 'Carrier_FTP: reconnect attempt 14, vendor server still down'],
      ['INFO', 'Carrier_FTP: connected again after 20 minutes, listener polling, 6 waiting files read and moved to /archive']
    ],
    cause: 'The reconnection has a count of 3 with a frequency of 2 seconds, so the source gives up after 6 seconds. When the retries are used up, Mule stops the message source and does not start it again, while the application itself keeps running and shows as started.',
    second: {
      title: 'The listener reconnects for 2 days to a host name that no longer exists',
      symptom: 'Short outages no longer stop the listener. After Bayline moved to a new server, nobody saw a problem for 2 days: the app was green and no file was read.',
      error: 'FTP:CONNECTIVITY: java.net.UnknownHostException: ftp.bayline.example',
      log: [
        ['WARN', 'Carrier_FTP: reconnect attempt 2871, next in 60 s'],
        ['ERROR', 'Carrier_FTP: FTP:CONNECTIVITY java.net.UnknownHostException: ftp.bayline.example'],
        ['INFO', 'Runtime Manager: carrier-ftp-intake Started, 0 messages in 48 hours'],
        ['DEBUG', 'carrier-dbFlow: database and API calls ok on the same worker'],
      ],
      causes: [
        { label: 'The listener stopped again because the retries ran out.', ok: false },
        { label: 'The vendor locked the account after too many logins.', ok: false },
        { label: 'The worker lost its network connection.', ok: false },
        { label: 'The vendor server moved to a new host name, and a reconnection that never stops hides a failure that never ends.', ok: true },
      ],
      fixWhere: 'Anypoint Studio: a new health check flow next to carrier-intakeFlow, with its alert settings as properties',
      fix: [
        { label: 'Set the reconnection to count 1000 so the source stops after 17 hours', ok: false, note: 'It ends in a stopped listener that nobody sees, only later. The silence is the same.' },
        { label: 'Add a scheduled health flow that checks the time of the last file read in an object store and sends an alert when it is older than the usual gap', ok: true, note: 'A silent connector needs a check from outside. The alert comes after the gap, 6 hours for example, whatever the error is, and the object store survives restarts.' },
        { label: 'Lower the reconnect frequency to 5 seconds', ok: false, note: 'That is more attempts against a name that does not exist. The silence stays and the log gets louder.' },
        { label: 'Set failsDeployment="true" on the reconnection', ok: false, note: 'That setting works at start time only. The app was already running when the name disappeared.' },
      ],
      deployed: [['WARN', 'carrier-healthFlow: no file read for 6 hours, alert mail sent to the integration team']],
      lesson: 'Reconnect forever fixes outages that end by themselves. It also hides failures that never end, such as a host name that is gone. A retry without an end needs an alert on the result, which is files read, not only on the error.',
    },
    runbook: {
      quick: 'Restart the application so the listener starts, then check that the waiting files are read.',
      permanent: 'Use reconnect-forever on the ftp:connection with a frequency of about a minute and blocking="false", as a property per environment. Add an alert for no files read in the expected time.',
      where: ['src/main/mule/global.xml: reconnection on ftp:connection', 'src/main/resources/config-prod.yaml: ftp.reconnectMs'],
      prevent: ['Alert when no file has been read for a time longer than the usual gap, not only when the app is down', 'Test a server outage of 20 minutes in the test environment before go live']
    },
  },

  {
    id: 'ftp-quota-exceeded',
    title: 'The partner folder fills up and the nightly upload fails',
    severity: 'P2',
    error: 'FTP:UNKNOWN: 552 Requested file action aborted, exceeded storage allocation',
    symptom: 'The nightly export worked for a month and now fails at the end of the upload. The partner folder is full.',
    story:
      'price-ftp-export writes a dated price file, about 2.9 GB, to the Bayline Carriers server every night. The partner only needs the last 2 days, but nothing deletes the old files. The folder has a quota of 10 GB, and on the fourth night the upload runs out of space part way. The partner sees a partial file with the date of the day.',
    app: 'price-ftp-export',
    flow: {
      name: 'price-exportFlow',
      steps: [
        ['src', 'Scheduler', 'every night at 02:00'],
        ['build', 'Transform Message', 'rows to CSV'],
        ['write', 'FTP Write', '/results/prices_{date}.csv'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'write',
    metrics: [
      { id: 'failed', label: 'Failed exports', start: 0, broken: 0.25, patched: 0, fixed: 0 },
      { id: 'late', label: 'Hours the partner prices are old', start: 24, broken: 0.5, patched: -10, fixed: -12 },
    ],
    logs: {
      start: [['ERROR', 'price-exportFlow: FTP:UNKNOWN 552 Requested file action aborted, exceeded storage allocation, /results/prices_20261102.csv']],
      broken: [
        ['INFO', 'price-exportFlow: writing /results/prices_{n}.csv, 1.6 GB sent'],
        ['ERROR', 'price-exportFlow: FTP:UNKNOWN 552 exceeded storage allocation, partial file left on the server'],
      ],
      patched: [['INFO', 'Partner cleared /results, prices_{n}.csv sent by hand in 90 s']],
      fixed: [['INFO', 'price-exportFlow: 1 file older than 2 days deleted, prices_{n}.csv written, 8.7 GB of 10 GB used']],
      deployed: [['DEBUG', 'Partner_FTP: DELE of the files older than 2 days before the upload']],
    },
    evidence: [
      { title: 'Folder on the partner server', text: '/results/prices_20261030.csv  2.9 GB\n/results/prices_20261031.csv  2.9 GB\n/results/prices_20261101.csv  2.9 GB\n/results/prices_20261102.csv  1.6 GB  (partial)\nQuota 10 GB, used 10.0 GB' },
      { title: 'The write in price-export.xml', text: '<ftp:write config-ref="Partner_FTP"\n    path="#[\'/results/prices_\' ++ now() as String {format: \'yyyyMMdd\'} ++ \'.csv\']">\n  <ftp:content>#[payload]</ftp:content>\n</ftp:write>' },
      { title: 'Mail from Bayline Carriers', text: 'We read the file of the day, and the one of the day before when we compare. Older files are not used. Our quota is 10 GB and cannot be raised this quarter.' },
    ],
    // The guided version of this failure: plain words first, an investigation you have to do, and the fix typed into the real file.
    guide: {
      plain: {
        happened: 'The nightly price export fails near the end of the upload, because the partner folder is full.',
        why: 'The flow writes a new dated file every night and never deletes the old ones. The folder has a 10 GB quota and each file is about 2.9 GB, so the fourth file does not fit.',
        goal: 'Find what fills the folder, then add a step that deletes the files older than the partner needs, before the write.',
      },
      terms: [
        ['Quota', 'The most disk space an account may use.'],
        ['552', 'The FTP answer that says there is no space left.'],
        ['Retention', 'How long files are kept before they are deleted.'],
        ['Partial file', 'A file that stopped part way, because the upload failed.'],
        ['Matcher', 'A filter on the files that a listing returns.'],
      ],
      tools: [
        { id: 'folder', title: 'Folder /results on the partner server', relevant: true, text: 'prices_20261030.csv   2.9 GB\nprices_20261031.csv   2.9 GB\nprices_20261101.csv   2.9 GB\nprices_20261102.csv   1.6 GB (partial)\nQuota 10 GB, used 10.0 GB', says: 'Three full files and a partial one fill the 10 GB.' },
        { id: 'xml', title: 'The write in price-export.xml', relevant: true, text: 'ftp:write  path=/results/prices_<date>.csv\n  a new name every night\n  no list and no delete before or after', says: 'The flow only adds files. Nothing removes the old ones.' },
        { id: 'mail', title: 'Mail from Bayline Carriers', relevant: true, text: 'We read the file of the day, and the one of the day before when we compare.\nOlder files are not used.\nThe quota is 10 GB and cannot be raised this quarter.', says: 'Only 2 days of files matter and the quota cannot grow, so old files can be deleted.' },
        { id: 'fw', title: 'Firewall and network', relevant: false, text: 'tcp/21 and passive ports: allowed\nIdle timeout 300 s, sessions dropped last night: 0', says: 'The connection is stable. The upload fails only at the end, for lack of space.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'Memory 36%, CPU 14%\nRestarts: 0', says: 'The worker is healthy.' },
        { id: 'build', title: 'The transform that builds the CSV', relevant: false, text: 'Rows to CSV: 2.4 million rows\nFinished in about 8 minutes, no errors', says: 'The file is built correctly. The failure comes later, on the write.' },
      ],
      edit: {
        hints: [
          'The error says the allocation is exceeded. Count the files in the folder and their sizes.',
          'Delete the files older than the partner needs before the write, so the new file has room. Keep the number of days in a property.',
          'List box: ftp:list on /results with a matcher on prices_*.csv, notUpdatedInTheLast="${export.keepDays}" and timeUnit="DAYS". Delete box: a foreach with ftp:delete. Comment: <!-- config-prod.yaml: export.keepDays: "2" -->',
        ],
        template: `<ee:transform doc:name="Rows to CSV"/>
[[list|]]
[[del|]]
<ftp:write config-ref="Partner_FTP"
    path="#['/results/prices_' ++ now() as String {format: 'yyyyMMdd'} ++ '.csv']">
  <ftp:content>#[payload]</ftp:content>
</ftp:write>
[[note|]]`,
        pass: {
          list: '<ftp:list config-ref="Partner_FTP" directory="/results"> <ftp:matcher filenamePattern="prices_*.csv" notUpdatedInTheLast="${export.keepDays}" timeUnit="DAYS"/> </ftp:list>',
          del: '<foreach> <ftp:delete config-ref="Partner_FTP" path="#[payload.attributes.path]"/> </foreach>',
          note: '<!-- config-prod.yaml: export.keepDays: "2" -->',
        },
        fields: {
          list: {
            accept: (v) => {
              const t = /notUpdatedInTheLast\s*=\s*["']([^"']+)["']/.exec(v)
              const u = /timeUnit\s*=\s*["'](\w+)["']/.exec(v)
              if (!/<ftp:list\b/.test(v) || !/directory\s*=\s*["']\/results["']/.test(v) || !/prices_\*/.test(v) || !t || !u || !/^DAYS$/i.test(u[1])) return false
              return /^\$\{[\w.]+\}$/.test(t[1]) || Number(t[1]) >= 2
            },
            note: 'List /results, match only prices_*.csv, and keep at least the 2 days the partner reads. Older files are the ones to delete.',
          },
          del: { accept: (v) => /<foreach\b/.test(v) && /<ftp:delete\b/.test(v) && /payload\.attributes\.path/.test(v), note: 'Loop over the listed files with a foreach and delete each one with ftp:delete on its path.' },
          note: { accept: (v) => /export\.keepDays/.test(v) && /<!--/.test(v), note: 'The comment must say that config-prod.yaml sets export.keepDays, to 2.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'price-exportFlow: writing /results/prices_20261105.csv, 1.6 GB sent'],
          ['ERROR', 'price-exportFlow: FTP:UNKNOWN 552 exceeded storage allocation, the old files are still in the folder'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Bayline to delete the 2 oldest files, then run the export again by hand', ok: true, note: 'The partner has today prices by 04:00. The folder is full again in 2 nights, since the flow still never deletes anything.', log: [['INFO', 'Partner: prices_20261030.csv and prices_20261031.csv deleted'], ['INFO', 'price-exportFlow: run by hand, prices_20261102.csv written, 8.7 GB used']] },
        { label: 'Retry the write with until-successful every 10 minutes', ok: false, note: 'The folder stays full, so every try fails after sending part of the file and fills the server with more partial data.', log: [['WARN', 'price-exportFlow: until-successful, try 3 of 6'], ['ERROR', 'price-exportFlow: FTP:UNKNOWN 552 exceeded storage allocation']] },
        { label: 'Ask Bayline to raise the quota to 30 GB', ok: false, note: 'It gives the folder 6 more nights. The partner has said the quota cannot change this quarter, and a folder without a clean up fills up at any size.' },
      ],
      relapse: 8,
      back: [['WARN', 'Partner folder: 4 files again, 11.6 GB written, quota 10 GB'], ['ERROR', 'price-exportFlow: FTP:UNKNOWN 552 exceeded storage allocation']],
    },
    permanent: {
      file: 'src/main/mule/price-export.xml',
      where: 'Anypoint Studio: price-exportFlow, a clean up step before the FTP write',
      lang: 'xml',
      before: `<ee:transform doc:name="Rows to CSV"/>
<ftp:write config-ref="Partner_FTP"
    path="#['/results/prices_' ++ now() as String {format: 'yyyyMMdd'} ++ '.csv']">
  <ftp:content>#[payload]</ftp:content>
</ftp:write>`,
      options: [
        {
          label: 'Delete the files older than 2 days before the write, with the number of days as a property',
          ok: true,
          note: 'The flow lists the folder, deletes the files that have not changed for the retention period and then writes. The folder never holds more than 3 files, 8.7 GB, under the 10 GB quota. The partner keeps the 2 days it reads, and the number is a property so it can follow the partner.',
          after: `<ee:transform doc:name="Rows to CSV"/>
<ftp:list config-ref="Partner_FTP" directory="/results">
  <ftp:matcher filenamePattern="prices_*.csv"
      notUpdatedInTheLast="\${export.keepDays}" timeUnit="DAYS"/>
</ftp:list>
<foreach>
  <ftp:delete config-ref="Partner_FTP" path="#[payload.attributes.path]"/>
</foreach>
<ftp:write config-ref="Partner_FTP"
    path="#['/results/prices_' ++ now() as String {format: 'yyyyMMdd'} ++ '.csv']">
  <ftp:content>#[payload]</ftp:content>
</ftp:write>
<!-- config-prod.yaml: export.keepDays: "2" -->`,
        },
        {
          label: 'Write every night to one name, prices.csv, and overwrite it',
          ok: false,
          note: 'The folder stays small, but the partner also reads the file of the day before when it compares. With one name that file is gone, and a cut upload damages the only copy.',
          after: `<ee:transform doc:name="Rows to CSV"/>
<ftp:write config-ref="Partner_FTP"
    path="/results/prices.csv" mode="OVERWRITE">
  <ftp:content>#[payload]</ftp:content>
</ftp:write>`,
        },
        {
          label: 'Compress the file with gzip before the write',
          ok: false,
          note: 'The file is smaller, so the folder lasts a few nights more. Nothing is ever deleted, so it fills up again, and the partner has to change its reader to unzip the file.',
          after: `<ee:transform doc:name="Rows to CSV"/>
<compression:compress>
  <compression:compressor>
    <compression:gzip-compressor/>
  </compression:compressor>
</compression:compress>
<ftp:write config-ref="Partner_FTP"
    path="#['/results/prices_' ++ now() as String {format: 'yyyyMMdd'} ++ '.csv.gz']">
  <ftp:content>#[payload]</ftp:content>
</ftp:write>`,
        },
        {
          label: 'Delete the files older than 2 days after the write, not before',
          ok: false,
          note: 'The write of the day still needs room first. With 3 old files in the folder it hits the quota before the clean up step is reached, and the flow fails the same way.',
          after: `<ee:transform doc:name="Rows to CSV"/>
<ftp:write config-ref="Partner_FTP"
    path="#['/results/prices_' ++ now() as String {format: 'yyyyMMdd'} ++ '.csv']">
  <ftp:content>#[payload]</ftp:content>
</ftp:write>
<ftp:list config-ref="Partner_FTP" directory="/results">
  <ftp:matcher filenamePattern="prices_*.csv"
      notUpdatedInTheLast="2" timeUnit="DAYS"/>
</ftp:list>
<foreach>
  <ftp:delete config-ref="Partner_FTP" path="#[payload.attributes.path]"/>
</foreach>`,
        },
      ],
    },
    retest: [
      ['INFO', 'price-exportFlow: /results holds 3 files, 1 older than 2 days deleted, 2.9 GB freed'],
      ['DEBUG', 'Partner_FTP: STOR /results/prices_20261105.csv, 2.9 GB, 226 Transfer complete'],
      ['INFO', 'price-exportFlow: prices_20261105.csv written, 8.7 GB of 10 GB used']
    ],
    cause: 'The flow writes a new dated file every night and never removes old ones. The partner folder has a quota of 10 GB, so after 3 files of 2.9 GB the fourth write runs out of space and fails part way, leaving a partial file.',
    second: {
      title: 'The clean up fails on a file the partner already removed',
      symptom: 'The folder stays under the quota. One night no file is written at all, because the delete step stops the flow before the write.',
      error: 'FTP:FILE_DOES_NOT_EXIST: 550 /results/prices_20261101.csv: No such file or directory',
      log: [
        ['INFO', 'price-exportFlow: ftp:list /results found 2 files older than 2 days, folder 5.8 GB of 10 GB'],
        ['ERROR', 'price-exportFlow: FTP:FILE_DOES_NOT_EXIST 550 delete of prices_20261101.csv, the partner removed it at 01:58'],
        ['ERROR', 'price-exportFlow: flow stopped before the write, no file written tonight'],
        ['WARN', 'Partner: prices are 24 hours old'],
      ],
      causes: [
        { label: 'The partner folder is over its quota again.', ok: false },
        { label: 'The list returned the wrong folder.', ok: false },
        { label: 'The flow deletes a file the partner already removed, the 550 stops the flow, and the write is never reached.', ok: true },
        { label: 'The write fails with a network error.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: the foreach with the ftp:delete in price-exportFlow',
      fix: [
        { label: 'Wrap the whole flow in an on-error-continue', ok: false, note: 'It hides every real error, a failed write too, and nobody sees that a file is missing.' },
        { label: 'Retry the delete with until-successful', ok: false, note: 'The file is gone, so every try gets the same 550.' },
        { label: 'Put the ftp:delete in a try scope with an on-error-continue for FTP:FILE_DOES_NOT_EXIST only, and log a WARN', ok: true, note: 'A file that is already gone is the state the delete wanted, so it is not a failure. Other errors, like a refused delete, still stop the flow.' },
        { label: 'Move the clean up after the write', ok: false, note: 'The write then runs before the room is freed, and the quota failure of the first problem returns.' },
      ],
      deployed: [['WARN', 'price-exportFlow: prices_20261101.csv already removed by the partner, delete skipped'], ['INFO', 'price-exportFlow: prices_{n}.csv written']],
      lesson: 'The first fix added a step that expects the partner folder to stay as the flow left it. Make a clean up safe to run when the work is already done, and catch only the error that says so.',
    },
    runbook: {
      quick: 'Ask the partner to delete the oldest files so the export can run again by hand.',
      permanent: 'Clean up before the write: list the folder, delete the files older than the retention the partner needs, then write. Keep the retention in a property and size it under the quota with room for the new file.',
      where: ['src/main/mule/price-export.xml: ftp:list, ftp:delete and ftp:write order', 'src/main/resources/config-prod.yaml: export.keepDays'],
      prevent: ['Write the quota and the retention of every partner folder in the design notes', 'Alert when the export of a night is smaller than the last one or fails with a 552']
    },
  },
]
