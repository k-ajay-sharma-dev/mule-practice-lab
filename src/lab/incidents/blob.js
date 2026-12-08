// Production incidents of the blob failures: what is done in the consoles. The contract is in ./index.js.
import { app, apply, prop, rehydrate, running, stop } from './kit.js'
import { inStudio } from './second.js'
import { createSas, fileRec, newContainer, newStorage, removeFile, sasState, setTier, systemsOf } from '../platform-systems.js'
import { copyBlob, makeCurrentVersion, setBlobHeaders, setCors, setLease, setLifecycle } from '../platform-azure.js'
import { defaultDatabases, runSql } from '../platform-db.js'

const ACCOUNT = 'brightmartfiles'
const BLOB = 'Azure Blob Storage'
const accountOf = (s) => s.systems?.storage?.[ACCOUNT]
const blobs = (s, container) => accountOf(s)?.containers[container]?.blobs ?? {}
const seed = (s, containers, extra = {}) => {
  s.systems = systemsOf({ storage: [newStorage(ACCOUNT, { ...extra, containers: Object.fromEntries(Object.entries(containers).map(([n, b]) => [n, newContainer(b)])) })] })
}
const rec = (s, content, extra = {}) => fileRec(content, { t: s.clock - 3600000, tier: 'Hot', ...extra })
const where = `storage account ${ACCOUNT}`

// ---------- a held back price file ----------

const FULL = 'new/prices_full_20261102.csv'
const holdFullFile = {
  where: BLOB,
  how: () => `${BLOB}: ${where}, container price-files. Select ${FULL}, Copy it to the container price-hold, then delete it from new/.`,
  seed: (s) => seed(s, { 'price-files': { [FULL]: rec(s, 'sku,price\n', { size: 3328599654 }), 'new/prices_delta_20261103.csv': rec(s, 'sku,price\nSKU-1,4.20\n') }, 'price-hold': {} }),
  done: (s) => !blobs(s, 'price-files')[FULL] && Object.keys(blobs(s, 'price-hold')).some((n) => n.endsWith('prices_full_20261102.csv')),
  solve: (s) => removeFile(copyBlob(s, ACCOUNT, 'price-files', FULL, { container: 'price-hold', name: FULL }), `blob:${ACCOUNT}/price-files`, FULL),
}

// ---------- a new SAS in the secure properties ----------

const SAS_KEY = 'blob.sas'
const goodSas = (s, token) => accountOf(s)?.sas.find((x) => x.token === String(token ?? '').trim().replace(/^\?/, '') && sasState(s, ACCOUNT, x) === 'Active' && x.services.includes('b') && /[cw]/.test(x.perms))
const newSas = {
  where: `${BLOB} and Runtime Manager`,
  how: (f) => `${BLOB}: ${where}, Shared access signature. Generate a SAS for the container exports with Write and Create and copy the token. Then Runtime Manager, ${f.app}, Settings, Properties: put it in the protected property ${SAS_KEY} and Apply Changes.`,
  seed: (s, f) => {
    seed(s, { exports: { 'sales/sales_20261102.csv': rec(s, 'store,total\n014,1840.50\n') } })
    const old = createSas(s, ACCOUNT, { services: 'b', box: 'exports', perms: 'cw', expires: s.clock - 7200000, name: `${f.app}, made a year ago` })
    s.systems = old.state.systems
    app(s, f).secrets = { ...app(s, f).secrets, [SAS_KEY]: `?${old.token}` }
  },
  done: (s, f) => Boolean(goodSas(s, app(s, f)?.secrets?.[SAS_KEY])) && running(s, f),
  solve: (s, f) => {
    const made = createSas(s, ACCOUNT, { services: 'b', box: 'exports', perms: 'cw', expires: s.clock + 30 * 86400000 })
    return apply(made.state, f, { secrets: { ...app(made.state, f).secrets, [SAS_KEY]: `?${made.token}` } })
  },
}

// ---------- a stuck lease ----------

const SNAPSHOT = 'stock/current.json'
const breakLease = {
  where: BLOB,
  how: () => `${BLOB}: ${where}, container snapshots. Open the folder stock, select current.json (Lease state Leased) and Break lease.`,
  seed: (s) => seed(s, { snapshots: { [SNAPSHOT]: rec(s, '{"updated":"14:00","items":4821}', { lease: { duration: 'Infinite' } }) } }),
  done: (s) => Boolean(blobs(s, 'snapshots')[SNAPSHOT]) && !blobs(s, 'snapshots')[SNAPSHOT].lease,
  solve: (s) => setLease(s, ACCOUNT, 'snapshots', SNAPSHOT, false),
}

// ---------- the repeated manifest rows in Oracle ----------

const ORA = 'brightmart-ora'
const LINES = 'BRIGHTMART.MANIFEST_LINE'
const rows = (s) => s.databases?.servers?.[ORA]?.tables?.[LINES]?.rows ?? []
const dedupeManifest = {
  where: 'Databases',
  how: () => `Databases: ${ORA}. SELECT * FROM ${LINES} and see that manifest BL-5531 was loaded twice. Delete only the second load (its LOADED_AT is later), then COMMIT. The lab database has no ROW_NUMBER, so filter on MANIFEST_NO and LOADED_AT.`,
  seed: (s) => {
    s.databases = defaultDatabases(s.clock, { full: true })
    const col = (name, type) => ({ name, type, nullable: false })
    const line = (id, sku, at) => ({ LINE_ID: id, MANIFEST_NO: 'BL-5531', SKU: sku, LOADED_AT: at })
    s.databases.servers[ORA].tables[LINES] = {
      schema: 'BRIGHTMART', name: 'MANIFEST_LINE', columns: [col('LINE_ID', 'NUMBER(12)'), col('MANIFEST_NO', 'VARCHAR2(12)'), col('SKU', 'VARCHAR2(12)'), col('LOADED_AT', 'DATE')],
      pk: ['LINE_ID'], pkName: 'PK_MANIFEST_LINE', fks: [], indexes: [], count: 4, distinct: {}, spread: {}, changed: 0,
      rows: [line(1, 'SKU-22', '2026-11-03 01:40:00'), line(2, 'SKU-31', '2026-11-03 01:40:00'), line(3, 'SKU-22', '2026-11-03 01:40:30'), line(4, 'SKU-31', '2026-11-03 01:40:30')],
    }
  },
  done: (s) => rows(s).map((r) => r.LINE_ID).join() === '1,2',
  solve: (s) => runSql(s, ORA, `DELETE FROM ${LINES} WHERE MANIFEST_NO = 'BL-5531' AND LINE_ID > 2; COMMIT`).state,
}

// ---------- stored headers ----------

const RECEIPTS = ['100234.pdf', '100235.pdf', '100236.pdf']
const CORS_ORIGIN = 'https://portal.brightmart.example'
const setPdfType = {
  where: BLOB,
  how: () => `${BLOB}: ${where}, container receipts. Open each PDF, set Content type to application/pdf and save the properties (the lab has three of the 3,100).`,
  seed: (s) => seed(s, { receipts: Object.fromEntries(RECEIPTS.map((n) => [n, rec(s, '', { size: 48210, binary: true, contentType: 'application/octet-stream' })])) }),
  done: (s) => RECEIPTS.every((n) => blobs(s, 'receipts')[n]?.contentType?.toLowerCase() === 'application/pdf'),
  solve: (s) => RECEIPTS.reduce((x, n) => setBlobHeaders(x, ACCOUNT, 'receipts', n, { contentType: 'application/pdf', disposition: 'inline' }), s),
}

// ---------- names that a path cannot carry ----------

const ODD = ['RMA #44719 (box 2).pdf', 'RMA #44720 (box 1).pdf']
const SAFE = /^[A-Za-z0-9_]+\.pdf$/
const renameBlobs = {
  where: BLOB,
  how: () => `${BLOB}: ${where}, container returns-in. A blob has no rename: Copy each file with a # in its name to a name with only letters, digits and underscores (such as RMA_44719_box2.pdf), then delete the original.`,
  seed: (s) => seed(s, { 'returns-in': Object.fromEntries(['RMA_44718.pdf', ...ODD].map((n) => [n, rec(s, '', { size: 22000, binary: true })])) }),
  done: (s) => {
    const names = Object.keys(blobs(s, 'returns-in'))
    return names.length === 3 && names.every((n) => SAFE.test(n))
  },
  solve: (s) => ODD.reduce((x, n, i) => removeFile(copyBlob(x, ACCOUNT, 'returns-in', n, { container: 'returns-in', name: `RMA_4471${9 + i}.pdf` }), `blob:${ACCOUNT}/returns-in`, n), s),
}

// ---------- an older version of the cut-off times ----------

const CUTOFFS = 'depot-cutoffs.json'
const V40 = '{"D-114":"17:30","D-115":"16:00"}'
const restoreVersion = {
  where: BLOB,
  how: () => `${BLOB}: ${where}, container config. Open ${CUTOFFS}, Versions: compare them and make version 40, the one with the manager's time for D-114, the current version.`,
  seed: (s) => {
    const version = (id, content) => ({ id, t: s.clock - (43 - id.length) * 3600000, content })
    seed(s, { config: { [CUTOFFS]: rec(s, '{"D-114":"16:00","D-115":"16:00"}', { version: '41', versions: [version('39', '{"D-114":"16:00","D-115":"15:30"}'), version('40', V40)] }) } })
  },
  done: (s) => blobs(s, 'config')[CUTOFFS]?.content === V40,
  solve: (s) => makeCurrentVersion(s, ACCOUNT, 'config', CUTOFFS, '40'),
}

// ---------- second problems that are settings of the storage account ----------

const corsOk = (s) => (accountOf(s)?.cors ?? []).some((r) => r.origins === CORS_ORIGIN && r.methods.includes('GET') && Number(r.maxAge) > 0)

const RULE = 'archive-after-90-days'
const policy = (extra = {}) => ({ rules: [{ enabled: true, name: RULE, type: 'Lifecycle', definition: { actions: { baseBlob: { tierToArchive: { daysAfterModificationGreaterThan: 90, ...extra } } }, filters: { blobTypes: ['blockBlob'], prefixMatch: ['price-archive/'] } } }] })
const lifecycleOk = (s) => {
  const a = accountOf(s)?.lifecycle?.rules?.find((r) => r.name === RULE && r.enabled !== false)?.definition?.actions?.baseBlob?.tierToArchive
  return a?.daysAfterModificationGreaterThan === 90 && a.daysAfterLastTierChangeGreaterThan >= 7
}

const ARCHIVED = '2026/07/prices_20260714.csv'
const hot = rehydrate('price-archive', ARCHIVED)

export const QUICK = {
  'blob-download-oom': holdFullFile,
  'blob-sas-expired': newSas,
  'blob-lease-stuck': breakLease,
  'blob-event-duplicates': dedupeManifest,
  'blob-content-type': setPdfType,
  'blob-name-special-chars': renameBlobs,
  'blob-lost-update': restoreVersion,
  'blob-row-by-row-load': { ...stop(), how: (f) => `Runtime Manager, Applications, ${f.app}: Stop. The DBA then loads tonight's blob with BULK INSERT. The application starts again when you deploy the fix.` },
  'blob-server-busy': prop('upload.maxConcurrency', '100', '15'),
  'blob-copy-then-delete': { ...prop('archive.deleteSource', 'true', 'false'), how: (f) => `Ask the suppliers to send the three catalogs again. So that they are not lost a second time: Runtime Manager, ${f.app}, Settings, Properties: set archive.deleteSource to false and Apply Changes.` },
  'blob-archived-tier': {
    ...hot,
    seed: (s, f) => {
      hot.seed(s, f)
      accountOf(s).lifecycle = policy()
    },
    solve: (s) => setTier(s, ACCOUNT, 'price-archive', ARCHIVED, 'Hot'),
  },
}

export const FIX = {}

// the changes made in Studio are in a file of the project next to the one of the first fix
export const SECOND = {
  'blob-download-oom': inStudio({
    name: 'price-sync',
    before: `<foreach batchSize="500">
  <http:request config-ref="Pricing_API" method="POST" path="/prices"/>
</foreach>`,
    after: `<foreach batchSize="500">
  <!-- 8 requests a second at most; on a 429 wait as long as the API says, then send the same page -->
  <until-successful maxRetries="5" millisBetweenRetries="30000">
    <http:request config-ref="Pricing_API" method="POST" path="/prices"/>
  </until-successful>
  <os:store key="lastPage" objectStore="Price_Progress"><os:value>#[vars.counter]</os:value></os:store>
  <logger level="DEBUG" message="#['page ' ++ vars.counter]"/>
  <scripting:execute engine="groovy" doc:name="Wait 125 ms"><scripting:code>sleep(125)</scripting:code></scripting:execute>
</foreach>`,
    need: [/<until-successful[^>]*millisBetweenRetries/, /sleep\s*\(\s*1[2-9]\d\s*\)|requestsPerSecond|<ratelimit/i],
    say: 'keep under the limit of 10 requests a second: pause about 125 ms after each page, and wrap the request in Until Successful with millisBetweenRetries 30000 for the 429.',
  }),
  'blob-stream-buffer': inStudio({
    name: 'invoice-intake',
    before: `<file:write config-ref="Finance_Share" path="#['in/' ++ vars.name]"/>`,
    after: `<file:write config-ref="Finance_Share" path="#['in/' ++ vars.name ++ '.part']"/>
<file:rename config-ref="Finance_Share" path="#['in/' ++ vars.name ++ '.part']" to="#[vars.name]"/>`,
    need: [/<file:write[^>]*\.part/, /<file:(rename|move)\b/],
    say: 'write to a name ending in .part, and after the write give the file its final name with File Rename.',
  }),
  'blob-single-put': inStudio({
    name: 'history-export',
    before: `<db:select config-ref="Sales_DB" fetchSize="1000">
  <db:sql>SELECT * FROM ORDER_HISTORY</db:sql>
</db:select>`,
    after: `<db:select config-ref="Sales_DB" target="last">
  <db:sql>SELECT MAX(ORDER_ID) AS ID FROM ORDER_HISTORY</db:sql>
</db:select>
<db:select config-ref="Sales_DB" fetchSize="1000">
  <db:sql>SELECT * FROM ORDER_HISTORY WHERE ORDER_ID &lt;= :last ORDER BY ORDER_ID</db:sql>
  <db:input-parameters>#[{last: vars.last[0].ID}]</db:input-parameters>
</db:select>`,
    need: [/MAX\s*\(\s*ORDER_ID\s*\)/i, /ORDER_ID\s*(&lt;|<)=/i, /ORDER BY\s+ORDER_ID/i],
    say: 'read MAX(ORDER_ID) first, then select only the rows up to that id, ORDER BY ORDER_ID.',
  }),
  'blob-row-by-row-load': inStudio({
    name: 'shipment-load',
    before: `<db:bulk-insert config-ref="Shipment_DB">...</db:bulk-insert>`,
    after: `<try>
  <db:bulk-insert config-ref="Shipment_DB">...</db:bulk-insert>
  <error-handler>
    <on-error-continue type="DB:BAD_SQL_SYNTAX, DB:QUERY_EXECUTION">
      <!-- only this batch row by row, the rows that still fail go to the rejects blob -->
      <flow-ref name="shipment-row-by-row-with-rejects"/>
    </on-error-continue>
  </error-handler>
</try>`,
    need: [/<try\b/, /<on-error-continue\b/, /reject/i],
    say: 'wrap the bulk insert in a Try scope; in On Error Continue load that batch row by row and send the rows that still fail to a rejects blob.',
  }),
  'blob-sas-expired': inStudio({
    name: 'blob-api',
    before: `<http:request-config name="Blob_API">
  <http:request-connection protocol="HTTPS" host="\${blob.host}">
    <http:authentication>
      <oauth:client-credentials-grant-type clientId="\${blob.clientId}" clientSecret="\${secure::blob.clientSecret}"
          tokenUrl="\${blob.tokenUrl}" scopes="https://storage.azure.com/.default"/>
    </http:authentication>
  </http:request-connection>
</http:request-config>`,
    after: `<http:request-config name="Blob_API">
  <http:request-connection protocol="HTTPS" host="\${blob.host}">
    <http:authentication>
      <oauth:client-credentials-grant-type clientId="\${blob.clientId}" clientSecret="\${secure::blob.clientSecret}"
          tokenUrl="\${blob.tokenUrl}" scopes="https://storage.azure.com/.default"
          refreshTokenWhen="#[attributes.statusCode == 401 or attributes.statusCode == 403]"/>
    </http:authentication>
  </http:request-connection>
</http:request-config>`,
    need: [/refreshTokenWhen\s*=\s*"[^"]*403/],
    say: 'set refreshTokenWhen on the client credentials grant so that a 401 or a 403 gets a new token.',
  }),
  'blob-list-first-page': inStudio({
    name: 'pod-index',
    before: `<db:insert config-ref="Pod_DB">
  <db:sql>INSERT INTO POD_INDEX (BLOB_NAME, SCANNED_AT) VALUES (:name, :at)</db:sql>
</db:insert>`,
    after: `<db:update config-ref="Pod_DB">
  <db:sql>MERGE INTO POD_INDEX t USING (SELECT :name AS BLOB_NAME, :at AS SCANNED_AT FROM dual) s ON (t.BLOB_NAME = s.BLOB_NAME)
WHEN MATCHED THEN UPDATE SET t.SCANNED_AT = s.SCANNED_AT
WHEN NOT MATCHED THEN INSERT (BLOB_NAME, SCANNED_AT) VALUES (s.BLOB_NAME, s.SCANNED_AT)</db:sql>
</db:update>`,
    need: [/MERGE\s+INTO\s+POD_INDEX/i, /BLOB_NAME/i],
    say: 'replace the insert with a MERGE INTO POD_INDEX keyed on the blob name.',
  }),
  'blob-lease-stuck': inStudio({
    name: 'stock-publish',
    before: `<flow-ref name="acquire-lease"/>
<flow-ref name="write-snapshot"/>
<flow-ref name="release-lease"/>`,
    after: `<try>
  <flow-ref name="acquire-lease"/>
  <error-handler>
    <on-error-continue type="HTTP:CONFLICT">
      <logger level="INFO" message="another run holds the lease, this run is skipped"/>
    </on-error-continue>
  </error-handler>
</try>
<choice>
  <when expression="#[vars.leaseId != null]">
    <flow-ref name="write-snapshot"/>
    <flow-ref name="release-lease"/>
  </when>
</choice>`,
    need: [/<on-error-continue[^>]*(CONFLICT|409|LeaseAlreadyPresent)/i, /vars\.leaseId/],
    say: 'put the acquire in a Try scope, answer the 409 (HTTP:CONFLICT) with On Error Continue that logs INFO, and write and release only when vars.leaseId is set.',
  }),
  'blob-event-duplicates': inStudio({
    name: 'manifest-loader',
    before: `<idempotent-message-validator idExpression="#[payload.id]" objectStore="Event_Ids"/>
<flow-ref name="load-manifest"/>`,
    after: `<os:contains key="#[payload.id]" objectStore="Event_Ids" target="seen"/>
<choice>
  <when expression="#[not vars.seen]">
    <flow-ref name="load-manifest"/>
    <os:store key="#[payload.id]" objectStore="Event_Ids"><os:value>#[now()]</os:value></os:store>
  </when>
</choice>`,
    need: [/<os:contains\b/, /load-manifest[\s\S]*<os:store\b/, /^(?![\s\S]*<idempotent-message-validator)/],
    say: 'check the event id with Object Store Contains, load the manifest, and store the id with Object Store Store only after the load.',
  }),
  'blob-copy-then-delete': inStudio({
    name: 'catalog-archive',
    before: `<http:request config-ref="Vault_API" method="PUT" path="#[vars.target]" doc:name="Copy Blob"/>
<flow-ref name="poll-copy-status"/>`,
    after: `<http:request config-ref="Vault_API" method="HEAD" path="#[vars.target]" target="props" doc:name="Target properties">
  <http:response-validator><http:success-status-code-validator values="200..299,404"/></http:response-validator>
</http:request>
<choice>
  <when expression="#[vars.copyStatus != 'pending']">
    <http:request config-ref="Vault_API" method="PUT" path="#[vars.target]" doc:name="Copy Blob"/>
  </when>
</choice>
<flow-ref name="poll-copy-status"/>`,
    need: [/method="HEAD"|method="GET"[^>]*properties/i, /pending/, /<choice\b/],
    say: 'before the Copy Blob, read the properties of the target; send a new copy only when its copy status is not pending, then poll.',
  }),
  'blob-server-busy': inStudio({
    name: 'label-publish',
    before: `<parallel-foreach maxConcurrency="10">
  <set-variable variableName="blobName" value="#[payload.labelId ++ '.json']"/>
  <flow-ref name="put-label"/>
</parallel-foreach>`,
    after: `<parallel-foreach maxConcurrency="50">
  <set-variable variableName="blobName" value="#[%dw 2.0 import dw::Crypto --- Crypto::MD5(payload.labelId as Binary)[0 to 2] ++ '-' ++ payload.labelId ++ '.json']"/>
  <flow-ref name="put-label"/>
</parallel-foreach>`,
    need: [/maxConcurrency="(4\d|5\d|6\d)"/, /blobName[^>]*(MD5|SHA|hashWith)/i],
    say: 'start each blob name with 3 characters of a hash of the label id, then raise maxConcurrency to 50.',
  }),
  'blob-name-special-chars': inStudio({
    name: 'return-intake',
    before: `<file:write config-ref="Returns_Share" path="#['in/' ++ vars.blobName]"/>`,
    after: `<set-variable variableName="fileName" value="#[vars.blobName replace /[\\/:*?&quot;&lt;&gt;|]/ with '_']"/>
<file:write config-ref="Returns_Share" path="#['in/' ++ vars.fileName]"/>
<logger level="INFO" message="#['audit: ' ++ vars.blobName ++ ' saved as ' ++ vars.fileName]"/>`,
    need: [/replace\s*\/\[/, /<file:write[^>]*vars\.(?!blobName)/],
    say: 'build the share file name with replace, turning characters such as : * ? and quotes into an underscore, write with that name and keep the blob name in the audit log.',
  }),
  'blob-lost-update': inStudio({
    name: 'depot-config',
    before: `<until-successful maxRetries="3" millisBetweenRetries="0">
  <flow-ref name="read-edit-write-if-match"/>
</until-successful>`,
    after: `<until-successful maxRetries="10" millisBetweenRetries="1">
  <try>
    <flow-ref name="read-edit-write-if-match"/>
    <error-handler>
      <on-error-propagate type="HTTP:PRECONDITION_FAILED">
        <scripting:execute engine="groovy" doc:name="Random wait"><scripting:code>sleep(50 + new Random().nextInt(450))</scripting:code></scripting:execute>
      </on-error-propagate>
    </error-handler>
  </try>
</until-successful>`,
    need: [/maxRetries="(8|9|1\d)"/, /random/i],
    say: 'allow 10 tries and wait a random 50 to 500 ms after a 412 before the next one.',
  }),
  'blob-content-type': {
    where: BLOB,
    how: () => `${BLOB}: ${where}, Resource sharing (CORS), Blob service. Add a rule that lets only ${CORS_ORIGIN} read with GET, max age 3600, and Save.`,
    done: corsOk,
    solve: (s) => setCors(s, ACCOUNT, [{ origins: CORS_ORIGIN, methods: ['GET'], allowedHeaders: '', exposedHeaders: '', maxAge: 3600 }]),
  },
  'blob-archived-tier': {
    where: BLOB,
    how: () => `${BLOB}: ${where}, Lifecycle management, Code view. In the rule ${RULE}, add daysAfterLastTierChangeGreaterThan 7 to the tierToArchive action and Save.`,
    done: lifecycleOk,
    solve: (s) => setLifecycle(s, ACCOUNT, policy({ daysAfterLastTierChangeGreaterThan: 7 })),
  },
}
