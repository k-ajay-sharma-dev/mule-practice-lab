// Studio fix tasks where the fault is in the connector settings or the properties of the project (config.yaml) more than in a flow.
// See studio-fix.js for the shape of an entry. Every project has a main file, a global file with the connector configs and a small
// sub-flow, a common file with shared sub-flows, a file with the global error handler and config.yaml; the fault sits in one of them.
// Skipped, because the cause is a setting of a console or of the vendor and not a file of the project: p-sf-login (password, token
// and lockout of the Salesforce user), p-wd-isu-password (expired password of the Workday ISU), p-graph-secret-expired (end date of
// the client secret), p-snowflake-warehouse (AUTO_SUSPEND and the resource monitor), p-b2b-edi-850 (code list and validation in Partner
// Manager), p-b2b-997-missing (certificate of the partner), p-api-429 (SLA tier), p-api-slow (replica size), p-hyb-version-mismatch
// (the servers run another Mule runtime; the fix is a server with the right runtime, not a lower minMuleVersion in the app).
import { wrapMule } from '../../studio/lab-task.js'
import { chk } from '../studio-project/kit.js'

const how = (app, text) => `Open Anypoint Studio from the console menu, under Lab tools. The project ${app} is open and its Task tab holds the brief. ${text} The lines of the list tick when the project meets them.`

const YAML = 'src/main/resources/config.yaml'
const LAYOUT = ' The project has a main file, a global file with the connector configs, a common file with shared sub-flows, a file with the global error handler and config.yaml.'

const G_FIX = 'Fix the fault'
const G_KEEP = 'Keep what works'

const LISTENER = `<http:listener-config name="HTTP_Listener">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`

const GLOBAL = (extra = '') => wrapMule(`<configuration-properties file="config.yaml"/>

<global-property name="env" value="sandbox"/>

<configuration defaultErrorHandler-ref="Global_Error_Handler"/>
${extra ? `\n${extra}\n` : ''}
<sub-flow name="read-environment">
  <set-variable variableName="env" value="\${env}"/>
</sub-flow>`)

const COMMON = wrapMule(`<sub-flow name="log-with-correlation-id">
  <logger level="INFO" message="#['[' ++ correlationId ++ '] ' ++ (vars.step default 'request')]"/>
</sub-flow>

<sub-flow name="set-trace-headers">
  <set-variable variableName="traceId" value="#[correlationId]"/>
</sub-flow>`)

const ERRORS = wrapMule(`<error-handler name="Global_Error_Handler">
  <on-error-propagate enableNotifications="true" logException="true" type="ANY">
    <logger level="ERROR" message="#['Failed: ' ++ (error.description default 'unknown')]"/>
  </on-error-propagate>
</error-handler>`)

// the files of a project with the fault, except the main file
const PROJECT = (global, yaml, more = {}) => ({
  'src/main/mule/global.xml': GLOBAL(global),
  'src/main/mule/common.xml': COMMON,
  'src/main/mule/error-handling.xml': ERRORS,
  [YAML]: yaml,
  ...more,
})

const KEEP = [
  chk(G_KEEP, 'The common file keeps the sub-flow log-with-correlation-id', { in: 'common.xml', flow: 'log-with-correlation-id' }),
  chk(G_KEEP, 'The global error handler logs the error and propagates it', { in: 'error-handling.xml', has: '<error-handler name="Global_Error_Handler">.*<on-error-propagate.*<logger level="ERROR"' }),
]
const CALLS_LOG = (flow) => chk(G_KEEP, `The main flow ${flow} still calls log-with-correlation-id`, { flow, has: '<flow-ref name="log-with-correlation-id"' })

// ---- p-rtf-oomkilled
const RTF_GLOBAL = `<file:config name="Warehouse_Share_Config">
  <file:connection workingDir="\${warehouse.share}"/>
</file:config>

<http:request-config name="Marketplace_Feed_Config">
  <http:request-connection protocol="HTTPS" host="\${marketplace.host}"/>
</http:request-config>`

const RTF_BROKEN = `<flow name="inventory-export-flow">
  <scheduler><scheduling-strategy><cron expression="0 */5 * * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <logger level="INFO" message="Reading the full inventory file"/>
  <file:read config-ref="Warehouse_Share_Config" path="inventory-full-20261127.csv" outputMimeType="application/csv">
    <repeatable-in-memory-stream initialBufferSize="512" bufferSizeIncrement="512" maxBufferSize="2048" bufferUnit="MB"/>
  </file:read>
  <ee:transform doc:name="Rows to the feed">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload map (row) -> { sku: row.sku, onHand: row.onHand as Number, location: row.location }]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Marketplace_Feed_Config" method="POST" path="/feed/inventory"/>
  <logger level="INFO" message="Inventory exported"/>
</flow>`

const RTF_FIXED = RTF_BROKEN.replace(
  '<repeatable-in-memory-stream initialBufferSize="512" bufferSizeIncrement="512" maxBufferSize="2048" bufferUnit="MB"/>',
  '<repeatable-file-store-stream inMemorySize="512" bufferUnit="KB"/>',
).replace(
  `%dw 2.0
output application/json`,
  `%dw 2.0
input payload application/csv streaming=true
output application/json deferred=true`,
)
const RTF_YAML = 'warehouse:\n  share: "/mnt/warehouse"\nmarketplace:\n  host: "feed.marketplace.brightmart.lab"\n'

// ---- p-epic-scope
const EPIC_GLOBAL = `${LISTENER}

<http:request-config name="Epic_Auth_Config">
  <http:request-connection protocol="HTTPS" host="\${epic.tokenHost}"/>
</http:request-config>

<http:request-config name="Epic_FHIR_Config">
  <http:request-connection protocol="HTTPS" host="\${epic.tokenHost}" port="443"/>
</http:request-config>`

const EPIC_XML = `<flow name="lab-results-flow">
  <http:listener config-ref="HTTP_Listener" path="/patients/{mrn}/labs"/>
  <flow-ref name="log-with-correlation-id"/>
  <set-variable variableName="mrn" value="#[attributes.uriParams.mrn]"/>
  <ee:transform doc:name="Token request">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/x-www-form-urlencoded
---
{ grant_type: "client_credentials", scope: p('epic.scopes') }]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Epic_Auth_Config" method="POST" path="/oauth2/token"/>
  <set-variable variableName="token" value="#[payload.access_token]"/>
  <http:request config-ref="Epic_FHIR_Config" method="GET" path="/Observation">
    <http:headers>#[{ Authorization: 'Bearer ' ++ vars.token }]</http:headers>
    <http:query-params>#[{ patient: vars.mrn, category: 'laboratory' }]</http:query-params>
  </http:request>
  <logger level="INFO" message="Lab results read"/>
</flow>`

const EPIC_YAML = (scopes) => `# Epic at Bayview Health, SMART backend services
http:
  port: "8081"
epic:
  tokenHost: "fhir.bayview.example"
  clientId: "lab-care-portal-0001"
  scopes: "${scopes}"
`

// ---- p-aws-sts-role
const STS_GLOBAL = `<secure-properties:config name="Secure_Props" file="config-secure.yaml" key="\${secure.key}"/>

<http:request-config name="Image_Source_Config">
  <http:request-connection url="\${source.url}"/>
</http:request-config>

<s3:config name="S3_Config">
  <s3:connection accessKey="\${aws.accessKeyId}" secretKey="\${secure::aws.secretAccessKey}" region="\${aws.region}"/>
</s3:config>`

const STS_XML = `<flow name="media-sync-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <http:request config-ref="Image_Source_Config" method="GET" path="/images/new"/>
  <s3:put-object config-ref="S3_Config" bucketName="\${s3.bucket}" key="#['products/' ++ attributes.headers.name]" contentType="image/jpeg"/>
  <logger level="INFO" message="Image copied"/>
</flow>`

const STS_YAML_BROKEN = `# media-sync, S3 access
source:
  url: "https://images.brightmart.lab"
aws:
  region: "eu-west-1"
  accessKeyId: "ASIAEXAMPLEFAKE000001"
  sessionToken: "fake-session-token-from-a-laptop"
s3:
  bucket: "brightmart-product-images"
`

const STS_YAML_FIXED = `# media-sync, S3 access
source:
  url: "https://images.brightmart.lab"
aws:
  region: "eu-west-1"
  accessKeyId: "AKIAEXAMPLEFAKE000001"
  roleArn: "arn:aws:iam::123456789012:role/media-sync-s3-read"
s3:
  bucket: "brightmart-product-images"
`
const STS_SECURE = 'aws:\n  secretAccessKey: "![fakeEncryptedSecretAccessKey]"\n'

// ---- p-snow-acl
const ACL_GLOBAL = `${LISTENER}

<http:request-config name="ServiceNow_Config">
  <http:request-connection url="\${snow.url}"/>
</http:request-config>`

const ACL_BROKEN = `<flow name="store-alert-flow">
  <http:listener config-ref="HTTP_Listener" path="/alerts"/>
  <flow-ref name="log-with-correlation-id"/>
  <set-variable variableName="alert" value="#[payload]"/>
  <http:request config-ref="ServiceNow_Config" method="GET" path="/api/now/table/cmdb_ci">
    <http:query-params>#[{ sysparm_query: 'name=' ++ vars.alert.ci, sysparm_fields: 'sys_id,name,support_group' }]</http:query-params>
  </http:request>
  <set-variable variableName="group" value="#[payload.result[0].support_group.value default '']"/>
  <ee:transform doc:name="Alert to incident">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ short_description: vars.alert.summary, cmdb_ci: payload.result[0].sys_id, assignment_group: vars.group, correlation_id: vars.alert.ci ++ ":" ++ vars.alert.check }]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="ServiceNow_Config" method="POST" path="/api/now/table/incident"/>
  <logger level="INFO" message="Incident created"/>
</flow>`

const ACL_FIXED = ACL_BROKEN.replace(
  '  <ee:transform doc:name="Alert to incident">',
  `  <choice>
    <when expression="#[isEmpty(vars.group)]">
      <raise-error type="APP:CI_WITHOUT_GROUP" description="#['The CI ' ++ vars.alert.ci ++ ' has no support group']"/>
    </when>
  </choice>
  <ee:transform doc:name="Alert to incident">`,
)
const ACL_YAML = 'http:\n  port: "8081"\nsnow:\n  url: "https://brightmart.service-now.example"\n'

export const FIX = {
  'p-rtf-oomkilled': {
    after: 'Why the error handler never ran',
    app: 'brightmart-inventory-export',
    how: how('brightmart-inventory-export', 'Open the flow in Configuration XML and read how the file operation keeps the content of the file and what the Transform does with the rows. Compare that with the memory of the pod.'),
    brief: 'brightmart-inventory-export sends the full inventory file inventory-full-20261127.csv (412 MB) to the marketplace feed every 5 minutes. The pod is killed with OOMKilled and restarts, and no error handler or log line shows it.\n\nChange the project so that memory does not grow with the size of the file: the read must not keep the whole content in the heap, and the Transform must read and write the rows in pieces. The flow keeps its schedule and still posts the rows to /feed/inventory.' + LAYOUT,
    xml: RTF_BROKEN,
    files: PROJECT(RTF_GLOBAL, RTF_YAML),
    fixed: RTF_FIXED,
    checks: [
      chk(G_FIX, 'The read keeps the file on disk and not in memory', { has: '<repeatable-file-store-stream', not: '<repeatable-in-memory-stream' }),
      chk(G_FIX, 'The Transform reads and writes the rows in pieces', { has: 'streaming=true.*deferred=true' }),
      chk(G_FIX, 'No step needs every row at the same time', { not: 'groupBy|orderBy|distinctBy|sizeOf\\(payload\\)' }),
      chk(G_KEEP, 'The flow still posts the rows to /feed/inventory', { has: '<http:request[^>]*path="/feed/inventory"' }),
      chk(G_KEEP, 'The flow keeps its schedule every 5 minutes', { flow: 'inventory-export-flow', has: 'cron expression="0 \\*/5 \\* \\* \\* \\?"' }),
      chk(G_KEEP, 'The file connection and the feed connection stay in the global file', { in: 'global.xml', has: '<file:config name="Warehouse_Share_Config">.*<http:request-config name="Marketplace_Feed_Config">' }),
      CALLS_LOG('inventory-export-flow'),
      ...KEEP,
    ],
  },

  'p-epic-scope': {
    after: 'Read the granted scope',
    app: 'brightmart-lab-feed',
    how: how('brightmart-lab-feed', 'Open the flow in Configuration XML and find where the token request takes its scope from. Then open config.yaml and read what the app asks for.'),
    brief: 'brightmart-lab-feed gets a token from Epic at Bayview Health, finds the patient and searches the lab Observations. The Patient search answers 200 and every Observation search answers 403 with an OperationOutcome, because the token carries system/Patient.read only.\n\nChange the project so that the token request asks for what the lab results need and nothing more: read access to Patient and to Observation, no wildcard. The scope stays a property and is not written into the flow.' + LAYOUT,
    xml: EPIC_XML,
    files: PROJECT(EPIC_GLOBAL, EPIC_YAML('system/Patient.read')),
    fixed: EPIC_XML,
    fixedFiles: { [YAML]: EPIC_YAML('system/Patient.read system/Observation.read') },
    checks: [
      chk(G_FIX, 'The scope of the token request includes Observation read', { in: 'config.yaml', has: 'scopes: "[^"]*system/Observation\\.read' }),
      chk(G_KEEP, 'The scope still includes Patient read', { in: 'config.yaml', has: 'scopes: "[^"]*system/Patient\\.read' }),
      chk(G_FIX, 'No wildcard scope', { in: 'config.yaml', not: 'system/\\*|\\*\\.' }),
      chk(G_KEEP, 'The flow takes the scope from the property epic.scopes', { has: "p\\('epic\\.scopes'\\)|\\$\\{epic\\.scopes\\}" }),
      chk(G_KEEP, 'The client ID stays in config.yaml', { in: 'config.yaml', has: 'clientId: "lab-care-portal-0001"' }),
      chk(G_KEEP, 'The auth and FHIR connections stay in the global file', { in: 'global.xml', has: '<http:request-config name="Epic_Auth_Config">.*<http:request-config name="Epic_FHIR_Config">' }),
      CALLS_LOG('lab-results-flow'),
      ...KEEP,
    ],
  },

  'p-aws-sts-role': {
    after: 'Why the app cannot go on',
    app: 'media-sync',
    how: how('media-sync', 'Open config.yaml in src/main/resources and read the credentials the app uses to reach S3. Work out which of them end by themselves, and change the file so that the app gets credentials of its own.'),
    brief: 'media-sync copies new product images from S3 every 5 minutes. A developer put temporary credentials from AssumeRole into the app, and it fails with ExpiredToken one hour later. Security moved S3 access to the role media-sync-s3-read, which the app user may only assume.\n\nChange config.yaml so that the app holds a long term key of its own, without a session token, and names the role to assume so that the connector assumes it again before each session ends. Keep the region and the bucket, and keep the flow reading the key from the property.' + LAYOUT.replace('and config.yaml', 'config.yaml and config-secure.yaml'),
    xml: STS_XML,
    files: PROJECT(STS_GLOBAL, STS_YAML_BROKEN, { 'src/main/resources/config-secure.yaml': STS_SECURE }),
    fixed: STS_XML,
    fixedFiles: { [YAML]: STS_YAML_FIXED },
    checks: [
      chk(G_FIX, 'No session token is stored in the project', { in: 'config.yaml', not: 'sessionToken' }),
      chk(G_FIX, 'The access key is a long term key of the app user (AKIA), not a temporary one (ASIA)', { in: 'config.yaml', not: 'accessKeyId: "?ASIA', has: 'accessKeyId: "?AKIA' }),
      chk(G_FIX, 'The project names the role to assume', { in: 'config.yaml', has: 'roleArn: "?arn:aws:iam::\\d+:role/media-sync-s3-read' }),
      chk(G_KEEP, 'The connection still reads the key from a property', { in: 'global.xml', has: 'accessKey="\\$\\{aws\\.accessKeyId\\}"' }),
      chk(G_KEEP, 'The secret key stays an encrypted value in config-secure.yaml', { in: 'config-secure.yaml', has: 'secretAccessKey:\\s*"!\\[' }),
      chk(G_KEEP, 'The region and the bucket stay in config.yaml', { in: 'config.yaml', has: 'region: "eu-west-1".*bucket: "brightmart-product-images"' }),
      CALLS_LOG('media-sync-flow'),
      ...KEEP,
    ],
  },

  'p-snow-acl': {
    after: 'Grant read on the field, and nothing more',
    app: 'pos-device-alerts',
    how: how('pos-device-alerts', 'Open the flow in Configuration XML and read how it gets the support group of the CI and what it does when the group is empty.'),
    brief: 'pos-device-alerts turns the alerts of the store device monitor into ServiceNow incidents and fills the Assignment group from the support group of the CI. After a change of ACLs the group comes back empty. ServiceNow answers 201, the flow logs "Incident created", and the incident belongs to nobody.\n\nChange the project so that an alert whose CI has no support group is not turned into an incident and ends in an error with a code of the app, and so that the other alerts still create their incident with the group of the CI.' + LAYOUT,
    xml: ACL_BROKEN,
    files: PROJECT(ACL_GLOBAL, ACL_YAML),
    fixed: ACL_FIXED,
    checks: [
      chk(G_FIX, 'The flow tests whether the group is empty', { has: '<choice>.*(isEmpty|isBlank)\\(vars\\.group\\)' }),
      chk(G_FIX, 'An empty group raises an error with a code of the app', { has: '<raise-error[^>]*type="APP:[A-Z_]+"' }),
      chk(G_FIX, 'The error comes before the incident is created', { has: '<raise-error.*<http:request[^>]*method="POST"[^>]*path="/api/now/table/incident"' }),
      chk(G_KEEP, 'The incident still carries the group of the CI', { has: 'assignment_group: vars\\.group' }),
      chk(G_KEEP, 'The ServiceNow connection reads its URL from the property snow.url', { in: 'global.xml', has: '<http:request-config name="ServiceNow_Config">.*url="\\$\\{snow\\.url\\}"' }),
      chk(G_KEEP, 'The global handler does not hide the error: it propagates it', { in: 'error-handling.xml', not: '<on-error-continue' }),
      CALLS_LOG('store-alert-flow'),
      ...KEEP,
    ],
  },
}

// What Run and Debug need: the backend (scenario), the failure cases, requests for the Test Client and the runs that check the
// fixed project. The simulator does not read the connection settings (host, URL, TLS, SMTP login), log4j2.xml, pom.xml or API
// Autodiscovery, so a fault that sits there is shown as a failure case.
const http = (method, path, status, body = {}) => ({ method, path, respond: { status, body } })
const refused = (method, path) => ({ method, path, respond: { fault: 'CONNECTIVITY' } })
const patchHttp = (...list) => ({ systems: { http: list } })
const call = (label, method, path, body, query) => ({ label, http: { method, path, ...(body && { body }), ...(query && { query }) } })
const job = (label, flow) => ({ label, trigger: { schedule: { flow } } })
const run = (req, expect, label, c) => ({ label: label ?? req.label, ...(c && { case: c }), trigger: req.trigger ?? { http: req.http }, expect })
// the first request is the main one, each case is [label, patch, expect]
const world = (systems, requests, ok, cases, properties) => ({
  scenario: { systems, ...(properties && { properties }) },
  cases: cases.map(([label, patch]) => ({ label, patch })),
  requests,
  runs: [
    ...requests.map((r, i) => run(r, Array.isArray(ok) ? ok[i] : ok)),
    ...cases.map(([label, , expect]) => run(requests[0], expect, label, label)),
  ],
})

const ALERT = { ci: 'POS-0412', check: 'printer', summary: 'Receipt printer offline' }
const ci = (group) => http('GET', '/api/now/table/cmdb_ci', 200, { result: [{ sys_id: 'ci-0412', name: 'POS-0412', support_group: group }] })

const RUN = {
  'p-rtf-oomkilled': world(
    { files: { 'inventory-full-20261127.csv': 'sku,onHand,location\nSKU-1001,12,LEEDS\nSKU-1002,0,YORK\n' }, http: [http('POST', '/feed/inventory', 202)] },
    [job('Run the export', 'inventory-export-flow'), job('Run the next export', 'inventory-export-flow')],
    { logHas: 'Inventory exported' },
    [['The marketplace feed answers 503', patchHttp(http('POST', '/feed/inventory', 503)), { logHas: 'service unavailable \\(503\\)' }]],
  ),
  'p-epic-scope': world(
    { http: [http('POST', '/oauth2/token', 200, { access_token: 'fake-token' }), http('GET', '/Observation', 200, { resourceType: 'Bundle', total: 1 })] },
    [call('Lab results of a patient', 'GET', '/patients/MRN-1001/labs'), call('Lab results of another patient', 'GET', '/patients/MRN-1002/labs')],
    { status: 200, bodyHas: 'Bundle', logHas: 'Lab results read' },
    [['The token has no Observation scope', patchHttp(http('GET', '/Observation', 403, { resourceType: 'OperationOutcome' })), { status: 500, logHas: 'forbidden \\(403\\)' }]],
  ),
  'p-aws-sts-role': world(
    { http: [{ method: 'GET', path: '/images/new', respond: { status: 200, body: 'jpeg-bytes', headers: { name: 'sku-1001.jpg', 'content-type': 'image/jpeg' } } }] },
    [job('Run the image copy', 'media-sync-flow'), job('Run it again later', 'media-sync-flow')],
    { logHas: 'Image copied' },
    [['The session token has expired', { systems: { calls: { 's3-put': { fault: { type: 'S3:EXPIRED_TOKEN', description: 'The provided token has expired.' } } } } }, { logHas: 'token has expired' }]],
  ),
  // the empty group is in the data of the case, where the flow with the fault creates an incident that belongs to nobody
  'p-snow-acl': world(
    { http: [ci({ value: 'grp-store-it' }), http('POST', '/api/now/table/incident', 201, { result: { number: 'INC0010001' } })] },
    [call('Alert of a till printer', 'POST', '/alerts', ALERT), call('Alert of a card reader', 'POST', '/alerts', { ...ALERT, check: 'card-reader', summary: 'Card reader offline' })],
    { status: 200, bodyHas: 'INC0010001', logHas: 'Incident created' },
    [['The support group of the CI comes back empty', patchHttp(ci({ value: '' })), { status: 500, logHas: 'has no support group' }]],
  ),
}
for (const [id, extra] of Object.entries(RUN)) Object.assign(FIX[id], extra)
