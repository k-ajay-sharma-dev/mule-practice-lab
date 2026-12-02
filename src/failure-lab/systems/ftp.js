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
      { title: 'openssl s_client -starttls ftp -connect ftps.pelican.example:21', text: 'Certificate chain\n 0 s:CN = ftps.pelican.example\n   i:CN = Example Issuing CA 2026\n 1 s:CN = Example Issuing CA 2026\n   i:CN = Example Root CA\nVerify return code: 0 (ok)' },
      { title: 'keytool -list -keystore pelican-ftps.jks', text: 'Keystore contains 1 entry\npelican-ftps-2025, trustedCertEntry\nOwner: CN=ftps.pelican.example  Valid until: 2026-11-03' },
      { title: 'The connection in global.xml', text: '<ftps:config name="Brightmart_FTPS">\n  <ftps:connection host="\${ftps.host}" port="21"\n      username="\${ftps.user}" password="\${secure::ftps.password}">\n    <tls:context>\n      <tls:trust-store path="pelican-ftps.jks" password="\${secure::ftps.truststorePassword}"/>\n    </tls:context>\n  </ftps:connection>\n</ftps:config>' },
    ],
    quick: {
      options: [
        { label: 'Import the new server certificate into the truststore, redeploy the same version', ok: true, note: 'The handshake works again. The truststore still pins one server certificate, so the next renewal breaks it again.', log: [['INFO', 'keytool -importcert -alias pelican-ftps-2026 -file pelican-2026.cer'], ['INFO', 'invoice-ftps-intake redeployed with the new truststore']] },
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
      <tls:trust-store path="pelican-ftps.jks" password="\${secure::ftps.truststorePassword}"/>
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
      <tls:trust-store path="pelican-ftps.jks" password="\${secure::ftps.truststorePassword}"/>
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
      { title: 'src/main/resources/config.yaml', text: 'ftp:\n  host: "ftp.pelican.example"\n  user: "svc-mule"\n  password: "plain-text-sample"' },
      { title: 'The connection in global.xml', text: '<ftp:config name="Vendor_FTP">\n  <ftp:connection host="\${ftp.host}" username="\${ftp.user}"\n      password="\${ftp.password}">\n    <reconnection>\n      <reconnect-forever frequency="5000"/>\n    </reconnection>\n  </ftp:connection>\n</ftp:config>' },
      { title: 'Mail from Brightmart', text: 'The new password for svc-mule is in the shared vault. The account is unlocked on request, at most twice a month.' },
    ],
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
  <ftp:connection host="ftp.pelican.example" username="svc-mule"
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
    runbook: {
      quick: 'Stop the app before the retries go on, get the account unlocked, override ftp.password in Runtime Manager Properties and start it.',
      permanent: 'Move credentials to secure-<env>.yaml encrypted with the Secure Properties module, a key per environment set as a hidden property, and a reconnection with few, slow tries for a source whose server locks accounts.',
      where: ['src/main/mule/global.xml: secure-properties:config and ftp:connection', 'src/main/resources/secure-<env>.yaml', 'Runtime Manager: Properties, secure.key as a hidden property'],
      prevent: ['A separate account per environment', 'A calendar reminder 7 days before each vendor rotation, and the runbook step to update the secure value'],
    },
  },
]
