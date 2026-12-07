// Production incidents of the ftp failures: what is done in the consoles. The contract is in ./index.js.
// A failure without a QUICK entry has an action that is only a request to the vendor, which stays in the Incident panel.
import { restart, replicas, fileMove, app, running } from './kit.js'
import { download, inStudio, move, property, runByHand, upload } from './second.js'
import { deployApp, finishDeploys, stopApp, startApp } from '../platform.js'

const NEW_PASSWORD = 'lab-ftp-2026'
const secretOr = (a, key) => a?.secrets?.[key] ?? a?.props?.[key]
// stop (no more logins that lock the account), set the new password, start
const newPassword = {
  where: 'Runtime Manager',
  how: (f) => `Brightmart has unlocked svc-mule, the new password is ${NEW_PASSWORD}. Runtime Manager, ${f.app}: Stop. Settings, Properties: set ftp.password to the new password and Apply Changes, then see that the application runs.`,
  stops: true,
  done: (s, f) => Boolean(app(s, f)?.store?.stopped) && secretOr(app(s, f), 'ftp.password') === NEW_PASSWORD && running(s, f),
  solve: (s, f) => {
    const a = app(s, f)
    const next = deployApp(stopApp(s, f.app), { name: a.name, pkg: a.pkg, jar: a.jar, replicas: a.replicas, vCores: a.vCores, props: { ...a.props, 'ftp.password': NEW_PASSWORD }, secrets: a.secrets, editing: true }).state
    return finishDeploys(startApp(next, f.app))
  },
}

export const QUICK = {
  'ftp-reconnect-gives-up': restart(),
  'ftp-two-workers-duplicate': replicas(2, 1),
  'ftp-partial-upload': fileMove('FTP', '/error/orders_20261102.csv', '/upload/orders_20261102.csv'),
  'ftp-too-many-connections': fileMove('FTP', '/error/stock_WH07.csv', '/upload/stock_WH07.csv', 'sku,qty\n'),
  'ftp-active-mode': move('FTP', '/upload/prices_20261102.csv', '/manual/prices_20261102.csv', 'sku,price\n', 'From the office the listing works. Hand the file to the manual load flow, which reads /manual.'),
  'ftp-ascii-mode': download('FTP', '/error/status_0600.csv.gz', 'gzip', 'Fetch the parked file to unzip it for the manual load.'),
  'ftp-ftps-truststore': property('tls.truststore', 'truststore-2025.jks', 'truststore-2026.jks', 'The new server certificate is imported into truststore-2026.jks, which is in the jar.'),
  'ftp-password-rotation': newPassword,
  'ftp-filename-encoding': move('FTP', '/upload/POD_Mueller_Soehne_20261103.csv', '/archive/POD_Mueller_Soehne_20261103.csv', 'event,time\n', 'Bayline has renamed the stuck files without accents.'),
  'ftp-slow-stream-reset': upload('FTP', 'prices_20261102.csv', '/results/prices_20261102.csv', 'sku,price\n', 'The export file was built on a test machine and is on your computer.'),
  'ftp-file-purged-before-read': runByHand('Brightmart has sent the files of the day again, and their clean up takes them in 15 minutes.'),
  'ftp-quota-exceeded': runByHand('Bayline has deleted the 2 oldest files, so there is room.'),
}

export const FIX = {}

// ---------- the second problem ----------

const ftps = (extra) =>
  `<tls:context name="Brightmart_TLS"${extra}>\n  <tls:trust-store path="\${tls.truststore}" password="\${secure::tls.password}"/>\n</tls:context>`
const pool = (extra) =>
  `<ftp:config name="Carrier_FTP_Pool">\n  <ftp:connection host="\${ftp.host}">\n    <pooling-profile maxActive="4" exhaustedAction="WHEN_EXHAUSTED_WAIT"${extra}/>\n  </ftp:connection>\n</ftp:config>`

export const SECOND = {
  'ftp-active-mode': inStudio({
    name: 'price-listener',
    before: '<flow name="price-pollFlow">\n  <ftp:listener config-ref="Vendor_FTP" directory="/upload">\n    <scheduling-strategy><fixed-frequency frequency="5000"/></scheduling-strategy>\n  </ftp:listener>\n</flow>',
    after: '<flow name="price-pollFlow">\n  <ftp:listener config-ref="Vendor_FTP" directory="/upload">\n    <scheduling-strategy><fixed-frequency frequency="${ftp.poll}"/></scheduling-strategy>\n  </ftp:listener>\n</flow>',
    need: [/<fixed-frequency[^>]*frequency\s*=\s*"(\$\{[\w.]+\}|60000)"/],
    say: 'poll every 60 seconds, with the frequency from the property ftp.poll.',
  }),
  'ftp-ascii-mode': inStudio({
    name: 'shipment-load',
    before: '<ftp:read config-ref="Carrier_FTP" path="#[attributes.path]" outputMimeType="application/csv"/>\n<db:bulk-insert config-ref="Staging_DB"/>',
    after: '<ftp:read config-ref="Carrier_FTP" path="#[attributes.path]" outputMimeType="application/csv; streaming=true">\n  <repeatable-file-store-stream/>\n</ftp:read>\n<foreach batchSize="5000">\n  <db:bulk-insert config-ref="Staging_DB"/>\n</foreach>',
    need: [/streaming\s*=\s*true/, /<repeatable-file-store-stream/, /<foreach[^>]*batchSize\s*=\s*"\d+"[\s\S]*<db:bulk-insert/],
    say: 'read the CSV with streaming=true and a repeatable-file-store-stream, and insert inside a foreach with batchSize 5000.',
  }),
  'ftp-ftps-truststore': inStudio({
    name: 'ftps-tls',
    before: ftps(''),
    after: ftps(' enabledProtocols="${tls.protocols}"'),
    need: [/<tls:context[^>]*enabledProtocols\s*=\s*"(\$\{[\w.]+\}|TLSv1\.2)"/],
    say: 'allow TLSv1.2 only, with enabledProtocols from the property tls.protocols.',
  }),
  'ftp-huge-listing': inStudio({
    name: 'orders-archive',
    before: '<flow name="orders-archiveFlow">\n  <ftp:listener config-ref="Vendor_FTP" directory="/upload" moveToDirectory="/archive"/>\n</flow>',
    after: '<flow name="orders-archiveFlow">\n  <ftp:listener config-ref="Vendor_FTP" directory="/upload" moveToDirectory="/archive"\n      renameTo="#[attributes.name ++ \'_\' ++ (now() as String {format: \'HHmmss\'})]"/>\n</flow>',
    need: [/renameTo\s*=\s*"#\[[^"]*now\(\)/],
    say: 'give each archived file a unique name: add renameTo that appends the time.',
  }),
  'ftp-password-rotation': inStudio({
    name: 'secure-test.yaml',
    before: '# the Test environment has its own key, which the pipeline sets in Test\nftp:\n  user: "svc-mule"\n  password: "the-prod-password"',
    after: '# the Test environment has its own key, which the pipeline sets in Test\nftp:\n  user: "svc-mule-test"\n  password: "![q3Xv9testKeyEncrypted==]"',
    need: [/user:\s*["']?svc-mule-test\b/, /password:\s*["']!\[[^\]]+\]["']/],
    say: 'give Test its own account, svc-mule-test, and its own encrypted password "![q3Xv9testKeyEncrypted==]" (the output of the secure properties tool with the Test key).',
  }),
  'ftp-filename-encoding': inStudio({
    name: 'pod-table',
    before: '<db:execute-ddl config-ref="Pod_DB">\n  <db:sql>CREATE TABLE POD_EVENTS (id int, SOURCE_FILE varchar(200))</db:sql>\n</db:execute-ddl>\n<db:insert config-ref="Pod_DB">\n  <db:sql>INSERT INTO POD_EVENTS (id, SOURCE_FILE) VALUES (:id, :file)</db:sql>\n</db:insert>',
    after: '<db:execute-ddl config-ref="Pod_DB">\n  <db:sql>ALTER TABLE POD_EVENTS ALTER COLUMN SOURCE_FILE nvarchar(200)</db:sql>\n</db:execute-ddl>\n<db:insert config-ref="Pod_DB">\n  <db:sql>INSERT INTO POD_EVENTS (id, SOURCE_FILE) VALUES (:id, CAST(:file AS nvarchar(200)))</db:sql>\n</db:insert>',
    need: [/SOURCE_FILE\s+nvarchar/i, /<db:insert[\s\S]*(nvarchar|NCHAR|N')/i],
    say: 'change the script so SOURCE_FILE becomes nvarchar(200) (ALTER TABLE ... ALTER COLUMN), and send the file name as nvarchar in the insert (CAST(:file AS nvarchar(200))).',
  }),
  'ftp-two-workers-duplicate': inStudio({
    name: 'remittance-keys',
    before: '<idempotent-message-validator idExpression="#[attributes.name ++ attributes.size]"/>',
    after: '<idempotent-message-validator idExpression="#[attributes.name ++ attributes.size ++ attributes.timestamp]"/>',
    need: [/idExpression\s*=\s*"[^"]*attributes\.(fileName|name)/, /idExpression\s*=\s*"[^"]*attributes\.size/, /idExpression\s*=\s*"[^"]*attributes\.timestamp/],
    say: 'add the update time of the file to the key.',
  }),
  'ftp-partial-upload': inStudio({
    name: 'orders-load',
    before: '<ftp:read config-ref="Vendor_FTP" path="#[attributes.path]" outputMimeType="application/csv"/>\n<foreach>\n  <db:insert config-ref="Staging_DB"/>\n</foreach>',
    after: '<ftp:read config-ref="Vendor_FTP" path="#[attributes.path]" outputMimeType="application/csv; streaming=true"/>\n<foreach batchSize="5000">\n  <db:bulk-insert config-ref="Staging_DB"/>\n</foreach>',
    need: [/streaming\s*=\s*true/, /<foreach[^>]*batchSize\s*=\s*"5000"[\s\S]*<db:bulk-insert/],
    say: 'read the rows as a stream and insert them with a bulk insert, 5000 at a time.',
  }),
  'ftp-slow-stream-reset': inStudio({
    name: 'price-upload',
    before: '<ftp:write config-ref="Partner_FTP" path="/results/prices.csv.part"/>\n<ftp:rename config-ref="Partner_FTP" path="/results/prices.csv.part" to="prices.csv"/>',
    after: '<ftp:write config-ref="Partner_FTP" path="/staging/prices.csv.part"/>\n<ftp:move config-ref="Partner_FTP" sourcePath="/staging/prices.csv.part" targetPath="/results/prices.csv"/>',
    need: [/<ftp:write[^>]*path\s*=\s*"\/staging\//, /<ftp:move[^>]*targetPath\s*=\s*"\/results\/prices\.csv"/],
    say: 'upload into /staging, which the partner does not read, then ftp:move the file to /results/prices.csv.',
  }),
  'ftp-too-many-connections': inStudio({
    name: 'carrier-pool',
    before: pool(''),
    after: pool(' minEvictionMillis="30000" evictionCheckIntervalMillis="10000"'),
    need: [/minEvictionMillis\s*=\s*"([1-5]\d{4}|[1-9]\d{3})"/, /evictionCheckIntervalMillis\s*=\s*"([1-5]\d{4}|[1-9]\d{3})"/],
    say: 'close idle connections before the 60 second limit of the server (minEvictionMillis and evictionCheckIntervalMillis).',
  }),
  'ftp-file-purged-before-read': inStudio({
    name: 'stock-listener',
    before: '<flow name="stock-readFlow">\n  <ftp:listener config-ref="Vendor_FTP" directory="/upload" moveToDirectory="/archive"/>\n</flow>',
    after: '<flow name="stock-readFlow">\n  <ftp:listener config-ref="Vendor_FTP" directory="/upload" watermarkEnabled="true"/>\n</flow>',
    need: [/watermarkEnabled\s*=\s*"true"/, /^(?![\s\S]*moveToDirectory)/],
    say: 'leave the files in place: remove moveToDirectory and turn the watermark on.',
  }),
  'ftp-reconnect-gives-up': inStudio({
    name: 'carrier-health',
    before: '<flow name="carrier-healthFlow">\n  <!-- once an hour: how old is the last file read (object store key lastFileRead)? alert when older than 6 hours -->\n  <logger message="health check"/>\n</flow>',
    after: '<flow name="carrier-healthFlow">\n  <scheduler>\n    <scheduling-strategy><fixed-frequency frequency="1" timeUnit="HOURS"/></scheduling-strategy>\n  </scheduler>\n  <os:retrieve key="lastFileRead" target="last"/>\n  <choice>\n    <when expression="#[vars.last &lt; now() - |PT6H|]">\n      <flow-ref name="send-alert"/>\n    </when>\n  </choice>\n</flow>',
    need: [/<scheduler/, /<os:retrieve[^>]*key/, /<when[^>]*expression/, /<flow-ref|<email:send/],
    say: 'make carrier-healthFlow run on a scheduler, os:retrieve the key lastFileRead, and in a choice send an alert (flow-ref send-alert) when it is older than 6 hours.',
  }),
  'ftp-quota-exceeded': inStudio({
    name: 'price-cleanup',
    before: '<foreach>\n  <ftp:delete config-ref="Partner_FTP" path="#[payload.attributes.path]"/>\n</foreach>',
    after: '<foreach>\n  <try>\n    <ftp:delete config-ref="Partner_FTP" path="#[payload.attributes.path]"/>\n    <error-handler>\n      <on-error-continue type="FTP:FILE_DOES_NOT_EXIST">\n        <logger level="WARN" message="already removed"/>\n      </on-error-continue>\n    </error-handler>\n  </try>\n</foreach>',
    need: [/<try[\s\S]*<ftp:delete[\s\S]*<on-error-continue[^>]*type\s*=\s*"FTP:FILE_DOES_NOT_EXIST"[\s\S]*<\/try>/, /level\s*=\s*"WARN"/],
    say: 'put the delete in a Try scope that continues on FTP:FILE_DOES_NOT_EXIST only, and log a WARN there.',
  }),
}

export const OVERRIDES = {}
