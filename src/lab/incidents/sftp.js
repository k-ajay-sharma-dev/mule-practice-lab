// Production incidents of the sftp failures: what is done in the consoles. The contract is in ./index.js.
// A failure without a QUICK entry has an action that is only a request to the vendor, which stays in the Incident panel.
import { restart, replicas, fileMove, app, running } from './kit.js'
import { inDatabase, inStudio, move, runByHand } from './second.js'
import { addMonAlert, deployApp, finishDeploys, jarsOf, saveStudioFiles } from '../platform.js'
import { commitStudio } from '../github.js'
import { incidentPath } from '../incident-file.js'

const WD = /workingDir\s*=\s*["']orders["']/
const studioOf = (s, f) => s.studio.find((p) => p.name === f.app)

// tonight's change of the working folder is made in the code and deployed
const workdirTonight = {
  where: 'Studio',
  how: (f) => `Studio, project ${f.app}, file ${incidentPath(f)}: set workingDir="orders" and change nothing else. Commit and Push, then Runtime Manager, ${f.app}, Settings: choose the new jar and Apply Changes.`,
  keeps: (files) => Object.entries(files).some(([path, text]) => path.startsWith('src/main/mule/') && WD.test(text)),
  done: (s, f) => {
    const p = studioOf(s, f)
    return Boolean(p?.jar) && WD.test(p.files[incidentPath(f)] ?? '') && app(s, f)?.jar === p.jar && running(s, f)
  },
  solve: (s, f) => {
    const files = studioOf(s, f).files
    const next = commitStudio(saveStudioFiles(s, f.app, { ...files, [incidentPath(f)]: files[incidentPath(f)].replace('workingDir="upload"', 'workingDir="orders"') }), f.app)
    const jar = jarsOf(next).find((j) => j.project === f.app)
    return finishDeploys(deployApp(next, { replicas: 1, vCores: 0.1, ...jar, name: f.app, editing: true }).state)
  },
}

export const QUICK = {
  'sftp-no-reconnect': restart(),
  'sftp-duplicate-files': replicas(2, 1),
  'sftp-poison-file': fileMove('SFTP', '/upload/orders_0200.csv', '/error/orders_0200.csv'),
  'sftp-large-file-oom': fileMove('SFTP', '/upload/stock_20261031.csv', '/hold/stock_20261031.csv', 'sku,qty\n'),
  'sftp-partial-file': fileMove('SFTP', '/archive/orders_20261103.csv', '/upload/orders_20261103.csv', 'order_id,sku,qty\n'),
  'sftp-list-order-overwrite': move('SFTP', '/archive/stock_2100.csv', '/upload/stock_2100.csv', 'sku,qty\n', 'Put the newest file back, so that it is the one loaded last.'),
  'sftp-write-not-atomic': runByHand('Bayline has paused their pickup job for 5 minutes. Send the manifest again now.'),
  'sftp-relative-workdir': workdirTonight,
}

export const FIX = {}

// ---------- the second problem ----------

const alertOf = (s, f, metric, test) => (s.monAlerts ?? []).some((a) => a.name_ === f.app && a.metric === metric && test(a))
const alerts = {
  where: 'Monitoring',
  how: (f) =>
    `Monitoring, Alerts, Create Alert, twice, both for the application ${f.app}. One: Message Count, Below, 1, for 120 minutes (no files in 2 hours). Two: Message Error Count, Above, 10 (the reconnect attempts).`,
  done: (s, f) =>
    alertOf(s, f, 'Message Count', (a) => a.operator.startsWith('Below') && Number(a.minutes) >= 60) &&
    alertOf(s, f, 'Message Error Count', (a) => a.operator.startsWith('Above') && Number(a.threshold) >= 5),
  solve: (s, f) => {
    const base = { resource: 'Application', name_: f.app, severity: 'High', recipients: 'ops@brightmart.example' }
    const one = addMonAlert(s, { ...base, title: 'no files', metric: 'Message Count', operator: 'Below', threshold: 1, minutes: 120 })
    return addMonAlert(one, { ...base, title: 'reconnects', metric: 'Message Error Count', operator: 'Above', threshold: 10, minutes: 5 })
  },
}

const secureKey = {
  where: 'Runtime Manager',
  how: (f) => `Runtime Manager, ${f.app}, Settings, Properties: mule.key stands there in plain text. Press Protect on it, type the value of the pipeline secret store (lab-key-2026) and Apply Changes.`,
  seed: (s, f) => void (app(s, f).props = { ...app(s, f).props, 'mule.key': 'lab-key-2026' }),
  done: (s, f) => Boolean(app(s, f)?.secrets?.['mule.key']) && !('mule.key' in (app(s, f).props ?? {})) && running(s, f),
  solve: (s, f) => {
    const a = app(s, f)
    const { 'mule.key': key, ...props } = a.props
    return finishDeploys(deployApp(s, { name: a.name, pkg: a.pkg, jar: a.jar, replicas: a.replicas, vCores: a.vCores, props, secrets: { ...a.secrets, 'mule.key': key }, editing: true }).state)
  },
}

// ORDERS_STG gets the MERGE in Studio and its unique index in the database
const merge = inStudio({
  name: 'orders-load',
  before: '<db:bulk-insert config-ref="Staging_DB">\n  <db:sql>INSERT INTO ORDERS_STG (order_id, sku, qty) VALUES (:order_id, :sku, :qty)</db:sql>\n</db:bulk-insert>',
  after:
    '<db:bulk-insert config-ref="Staging_DB">\n  <db:sql>MERGE INTO ORDERS_STG t USING (SELECT :order_id AS order_id, :sku AS sku, :qty AS qty) s ON t.order_id = s.order_id\n    WHEN MATCHED THEN UPDATE SET sku = s.sku, qty = s.qty\n    WHEN NOT MATCHED THEN INSERT (order_id, sku, qty) VALUES (s.order_id, s.sku, s.qty);</db:sql>\n</db:bulk-insert>',
  need: [/MERGE\s+(INTO\s+)?(dbo\.)?ORDERS_STG/i, /order_id\s*=\s*\w+\.order_id/i, /WHEN\s+NOT\s+MATCHED/i],
  say: 'change the plain INSERT into a MERGE on order_id (update when matched, insert when not matched).',
})
const indexed = inDatabase({
  seed: 'CREATE TABLE dbo.ORDERS_STG (id int PRIMARY KEY, order_id varchar(20), sku varchar(20), qty int)',
  how: 'create a unique index named UX_ORDERS_STG_ORDER_ID on dbo.ORDERS_STG (order_id). The duplicates of the night are already cleaned.',
  done: (s) => Boolean(s.databases.servers['brightmart-sql'].tables['dbo.ORDERS_STG']?.indexes?.some((i) => i.name === 'UX_ORDERS_STG_ORDER_ID')),
  script: 'CREATE UNIQUE INDEX UX_ORDERS_STG_ORDER_ID ON dbo.ORDERS_STG (order_id)',
})

export const SECOND = {
  'sftp-partial-file': {
    ...merge,
    where: 'Studio and Databases',
    database: indexed,
    how: (f) => `${merge.how(f)} And in ${indexed.how(f)}`,
    seed: (s, f) => {
      merge.seed(s, f)
      indexed.seed(s, f)
    },
    done: (s, f) => merge.done(s, f) && indexed.done(s, f),
    solve: (s, f) => indexed.solve(merge.solve(s, f), f),
  },
  'sftp-poison-file': inStudio({
    name: 'orders-load',
    before: '<foreach batchSize="100">\n  <db:bulk-insert config-ref="Staging_DB"/>\n</foreach>',
    after: '<try transactionalAction="ALWAYS_BEGIN">\n  <foreach batchSize="100">\n    <db:bulk-insert config-ref="Staging_DB"/>\n  </foreach>\n</try>',
    need: [/<try[^>]*transactionalAction\s*=\s*"ALWAYS_BEGIN"[\s\S]*<foreach[\s\S]*<db:bulk-insert[\s\S]*<\/foreach>\s*<\/try>/],
    say: 'put the For Each and its insert inside a Try scope that always begins a transaction.',
  }),
  'sftp-no-reconnect': alerts,
  'sftp-large-file-oom': inStudio({
    name: 'stock-load',
    before: '<sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>\n<foreach batchSize="1000">\n  <db:bulk-insert config-ref="Staging_DB"/>\n</foreach>',
    after: '<sftp:read config-ref="Vendor_SFTP" path="#[attributes.path]"/>\n<file:write path="/tmp/stock.csv"/>\n<file:read path="/tmp/stock.csv"/>\n<foreach batchSize="1000">\n  <db:bulk-insert config-ref="Staging_DB"/>\n</foreach>',
    need: [/<sftp:read[\s\S]*<file:write[\s\S]*<file:read[\s\S]*<foreach/],
    say: 'after the SFTP read, write the file to the worker disk (file:write), read the local copy (file:read), then loop.',
  }),
  'sftp-duplicate-files': inStudio({
    name: 'invoice-keys',
    before: '<idempotent-message-validator idExpression="#[attributes.fileName]"/>',
    after: '<idempotent-message-validator idExpression="#[attributes.fileName ++ attributes.size ++ attributes.timestamp]"/>',
    need: [/idExpression\s*=\s*"[^"]*attributes\.(fileName|name)/, /idExpression\s*=\s*"[^"]*attributes\.size/, /idExpression\s*=\s*"[^"]*attributes\.timestamp/],
    say: 'build the idExpression from the file name, the size and the modified timestamp.',
  }),
  'sftp-too-many-sessions': inStudio({
    name: 'orders-schedule',
    before: '<flow name="orders-pollFlow">\n  <scheduler>\n    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>\n  </scheduler>\n  <flow-ref name="orders-intakeFlow"/>\n</flow>',
    after: '<flow name="orders-pollFlow">\n  <scheduler disallowConcurrentExecution="true">\n    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>\n  </scheduler>\n  <flow-ref name="orders-intakeFlow"/>\n</flow>',
    need: [/<scheduler[^>]*disallowConcurrentExecution\s*=\s*"true"/],
    say: 'stop a new run from starting while the last one still runs.',
  }),
  'sftp-host-key-changed': inStudio({
    name: 'sftp-reconnect',
    before: '<sftp:config name="Vendor_SFTP_Retry">\n  <sftp:connection host="${sftp.host}">\n    <reconnection><reconnect-forever frequency="30000"/></reconnection>\n  </sftp:connection>\n</sftp:config>',
    after: '<sftp:config name="Vendor_SFTP_Retry">\n  <sftp:connection host="${sftp.host}">\n    <reconnection><reconnect-forever frequency="300000"/></reconnection>\n  </sftp:connection>\n</sftp:config>',
    need: [/<reconnect-forever[^>]*frequency\s*=\s*"300000"/],
    say: 'wait 5 minutes between the reconnect attempts.',
  }),
  'sftp-write-not-atomic': inStudio({
    name: 'manifest-send',
    before: '<sftp:write config-ref="Bayline_SFTP" path="/manifests/manifest.tmp"/>',
    after:
      '<idempotent-message-validator idExpression="#[now() as String {format: \'yyyyMMdd\'}]">\n  <os:private-object-store persistent="true"/>\n</idempotent-message-validator>\n<sftp:write config-ref="Bayline_SFTP" path="/manifests/manifest.tmp"/>',
    need: [/<idempotent-message-validator[^>]*idExpression[^>]*(now\(\)|[Dd]ate)[\s\S]*persistent\s*=\s*"true"[\s\S]*<sftp:write/],
    say: 'before the write, add an idempotent-message-validator keyed on the manifest date, with an os:private-object-store that is persistent="true".',
  }),
  'sftp-clock-skew-file-age': inStudio({
    name: 'orders-columns',
    before: '<ee:transform>\n  <ee:message><ee:set-payload><![CDATA[%dw 2.0\noutput application/java\n---\npayload map ($ ++ { LOADED_AT: vars.file.timestamp })]]></ee:set-payload></ee:message>\n</ee:transform>',
    after: '<ee:transform>\n  <ee:message><ee:set-payload><![CDATA[%dw 2.0\noutput application/java\n---\npayload map ($ ++ { LOADED_AT: now(), VENDOR_FILE_TIME: vars.file.timestamp })]]></ee:set-payload></ee:message>\n</ee:transform>',
    need: [/LOADED_AT\s*:\s*now\(\)/, /VENDOR_FILE_TIME\s*:\s*[\w.]*timestamp/],
    say: 'set LOADED_AT from the Mule clock and keep the file timestamp in a new field VENDOR_FILE_TIME.',
  }),
  'sftp-key-passphrase-missing': secureKey,
  'sftp-kex-not-offered': inStudio({
    name: 'sftp-hostkeys',
    before: '<sftp:config name="Vendor_SFTP_Keys">\n  <sftp:connection host="${sftp.host}"/>\n</sftp:config>',
    after: '<sftp:config name="Vendor_SFTP_Keys">\n  <sftp:connection host="${sftp.host}" knownHostsFile="${sftp.knownHosts}"/>\n</sftp:config>',
    need: [/knownHostsFile\s*=\s*"\$\{sftp\.knownHosts\}"/],
    say: 'check the server key again: take knownHostsFile from the property sftp.knownHosts.',
  }),
  'sftp-relative-workdir': inStudio({
    name: 'orders-matcher',
    before: '<sftp:matcher name="orderFiles" filenamePattern="*.csv"/>',
    after: '<sftp:matcher name="orderFiles" filenamePattern="*.csv" updatedSince="${sftp.firstFileDate}"/>',
    need: [/<sftp:matcher[^>]*updatedSince\s*=\s*"\$\{sftp\.firstFileDate\}"/],
    say: 'skip files older than go-live with updatedSince from the property sftp.firstFileDate.',
  }),
  'sftp-list-order-overwrite': inStudio({
    name: 'stock-order',
    before: '<ee:transform>\n  <ee:message><ee:set-payload><![CDATA[%dw 2.0\noutput application/java\n---\npayload orderBy $.attributes.fileName]]></ee:set-payload></ee:message>\n</ee:transform>',
    after: '<ee:transform>\n  <ee:message><ee:set-payload><![CDATA[%dw 2.0\noutput application/java\n---\npayload orderBy (($.attributes.timestamp as String) ++ $.attributes.fileName)]]></ee:set-payload></ee:message>\n</ee:transform>',
    need: [/orderBy[\s\S]*timestamp[\s\S]*(fileName|name)/],
    say: 'order by the modified date first, then by the file name.',
  }),
  'sftp-session-limit-ops': inStudio({
    name: 'orders-schedule',
    before: '<flow name="orders-pollFlow">\n  <scheduler>\n    <scheduling-strategy><fixed-frequency frequency="600000"/></scheduling-strategy>\n  </scheduler>\n  <flow-ref name="orders-intakeFlow"/>\n</flow>',
    after: '<flow name="orders-pollFlow">\n  <scheduler disallowConcurrentExecution="true">\n    <scheduling-strategy><fixed-frequency frequency="120000"/></scheduling-strategy>\n  </scheduler>\n  <flow-ref name="orders-intakeFlow"/>\n</flow>',
    need: [/<scheduler[^>]*disallowConcurrentExecution\s*=\s*"true"/, /frequency\s*=\s*"(120000|2"[^>]*MINUTES)/],
    say: 'run the scheduler every 2 minutes, one run at a time.',
  }),
}

export const OVERRIDES = {}
