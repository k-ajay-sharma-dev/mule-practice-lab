// Studio fix tasks where the fault is in the connector settings or the properties of the project (config.yaml) more than in a flow.
// See studio-fix.js for the shape of an entry.
// Skipped, because the cause is a setting of a console or of the vendor and not a file of the project: p-sf-login (password, token
// and lockout of the Salesforce user), p-wd-isu-password (expired password of the Workday ISU), p-graph-secret-expired (end date of
// the client secret), p-snowflake-warehouse (AUTO_SUSPEND and the resource monitor), p-b2b-edi-850 (code list and validation in Partner
// Manager), p-b2b-997-missing (certificate of the partner), p-api-429 (SLA tier), p-api-slow (replica size), p-hyb-version-mismatch
// (the servers run another Mule runtime; the fix is a server with the right runtime, not a lower minMuleVersion in the app).

const how = (app, text) => `Open Anypoint Studio from the console menu, under Lab tools. The project ${app} is open and its Task tab holds the brief. ${text} The lines of the list tick when the project meets them.`

const YAML = 'src/main/resources/config.yaml'

// ---- p-rtf-oomkilled
const RTF_BROKEN = `<file:config name="Warehouse_Share_Config">
  <file:connection workingDir="\${warehouse.share}"/>
</file:config>

<http:request-config name="Marketplace_Feed_Config">
  <http:request-connection protocol="HTTPS" host="\${marketplace.host}"/>
</http:request-config>

<flow name="inventory-export-flow">
  <scheduler><scheduling-strategy><cron expression="0 */5 * * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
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

// ---- p-epic-scope
const EPIC_XML = `<flow name="lab-results-flow">
  <http:listener config-ref="HTTP_Listener" path="/patients/{mrn}/labs"/>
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

const EPIC_YAML_BROKEN = `# Epic at Bayview Health, SMART backend services
epic:
  tokenHost: "fhir.bayview.example"
  clientId: "lab-care-portal-0001"
  scopes: "system/Patient.read"
`

const EPIC_YAML_FIXED = `# Epic at Bayview Health, SMART backend services
epic:
  tokenHost: "fhir.bayview.example"
  clientId: "lab-care-portal-0001"
  scopes: "system/Patient.read system/Observation.read"
`

// ---- p-aws-sts-role
const STS_XML = `<s3:config name="S3_Config">
  <s3:connection accessKey="\${aws.accessKeyId}" secretKey="\${secure::aws.secretAccessKey}" region="\${aws.region}"/>
</s3:config>

<flow name="media-sync-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request config-ref="Image_Source_Config" method="GET" path="/images/new"/>
  <s3:put-object config-ref="S3_Config" bucketName="\${s3.bucket}" key="#['products/' ++ attributes.headers.name]" contentType="image/jpeg"/>
  <logger level="INFO" message="Image copied"/>
</flow>`

const STS_YAML_BROKEN = `# media-sync, S3 access
aws:
  region: "eu-west-1"
  accessKeyId: "ASIAEXAMPLEFAKE000001"
  sessionToken: "fake-session-token-from-a-laptop"
s3:
  bucket: "brightmart-product-images"
`

const STS_YAML_FIXED = `# media-sync, S3 access
aws:
  region: "eu-west-1"
  accessKeyId: "AKIAEXAMPLEFAKE000001"
  roleArn: "arn:aws:iam::123456789012:role/media-sync-s3-read"
s3:
  bucket: "brightmart-product-images"
`

// ---- p-snow-acl
const ACL_BROKEN = `<flow name="store-alert-flow">
  <http:listener config-ref="HTTP_Listener" path="/alerts"/>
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

export const FIX = {
  'p-rtf-oomkilled': {
    after: 'Why the error handler never ran',
    app: 'brightmart-inventory-export',
    how: how('brightmart-inventory-export', 'Open the flow in Configuration XML and read how the file operation keeps the content of the file and what the Transform does with the rows. Compare that with the memory of the pod.'),
    brief: 'brightmart-inventory-export sends the full inventory file inventory-full-20261127.csv (412 MB) to the marketplace feed every 5 minutes. The pod is killed with OOMKilled and restarts, and no error handler or log line shows it.\n\nChange the flow so that memory does not grow with the size of the file: the read must not keep the whole content in the heap, and the Transform must read and write the rows in pieces. The flow keeps its schedule and still posts the rows to /feed/inventory.',
    xml: RTF_BROKEN,
    fixed: RTF_FIXED,
    checks: [
      { label: 'The read keeps the file on disk and not in memory', has: '<repeatable-file-store-stream', not: '<repeatable-in-memory-stream' },
      { label: 'The Transform reads and writes the rows in pieces', has: 'streaming=true.*deferred=true' },
      { label: 'No step needs every row at the same time', not: 'groupBy|orderBy|distinctBy|sizeOf\\(payload\\)' },
      { label: 'The flow still posts the rows to /feed/inventory', has: '<http:request[^>]*path="/feed/inventory"' },
    ],
  },

  'p-epic-scope': {
    after: 'Read the granted scope',
    app: 'brightmart-lab-feed',
    how: how('brightmart-lab-feed', 'Open the flow in Configuration XML and find where the token request takes its scope from. Then open config.yaml and read what the app asks for.'),
    brief: 'brightmart-lab-feed gets a token from Epic at Bayview Health, finds the patient and searches the lab Observations. The Patient search answers 200 and every Observation search answers 403 with an OperationOutcome, because the token carries system/Patient.read only.\n\nChange the project so that the token request asks for what the lab results need and nothing more: read access to Patient and to Observation, no wildcard. The scope stays a property and is not written into the flow.',
    xml: EPIC_XML,
    fixed: EPIC_XML,
    files: { [YAML]: EPIC_YAML_BROKEN },
    fixedFiles: { [YAML]: EPIC_YAML_FIXED },
    checks: [
      { label: 'The scope of the token request includes Observation read', has: 'scopes: "[^"]*system/Observation\\.read', in: 'config.yaml' },
      { label: 'The scope still includes Patient read', has: 'scopes: "[^"]*system/Patient\\.read', in: 'config.yaml' },
      { label: 'No wildcard scope', not: 'system/\\*|\\*\\.', in: 'config.yaml' },
      { label: 'The flow takes the scope from the property epic.scopes', has: "p\\('epic\\.scopes'\\)|\\$\\{epic\\.scopes\\}" },
    ],
  },

  'p-aws-sts-role': {
    after: 'Why the app cannot go on',
    app: 'media-sync',
    how: how('media-sync', 'Open config.yaml in src/main/resources and read the credentials the app uses to reach S3. Work out which of them end by themselves, and change the file so that the app gets credentials of its own.'),
    brief: 'media-sync copies new product images from S3 every 5 minutes. A developer put temporary credentials from AssumeRole into the app, and it fails with ExpiredToken one hour later. Security moved S3 access to the role media-sync-s3-read, which the app user may only assume.\n\nChange config.yaml so that the app holds a long term key of its own, without a session token, and names the role to assume so that the connector assumes it again before each session ends. Keep the region and the bucket, and keep the flow reading the key from the property.',
    xml: STS_XML,
    fixed: STS_XML,
    files: { [YAML]: STS_YAML_BROKEN },
    fixedFiles: { [YAML]: STS_YAML_FIXED },
    checks: [
      { label: 'No session token is stored in the project', not: 'sessionToken', in: 'config.yaml' },
      { label: 'The access key is a long term key of the app user (AKIA), not a temporary one (ASIA)', not: 'accessKeyId: "?ASIA', has: 'accessKeyId: "?AKIA', in: 'config.yaml' },
      { label: 'The project names the role to assume', has: 'roleArn: "?arn:aws:iam::\\d+:role/media-sync-s3-read', in: 'config.yaml' },
      { label: 'The connection still reads the key from a property', has: 'accessKey="\\$\\{aws\\.accessKeyId\\}"' },
    ],
  },

  'p-snow-acl': {
    after: 'Grant read on the field, and nothing more',
    app: 'pos-device-alerts',
    how: how('pos-device-alerts', 'Open the flow in Configuration XML and read how it gets the support group of the CI and what it does when the group is empty.'),
    brief: 'pos-device-alerts turns the alerts of the store device monitor into ServiceNow incidents and fills the Assignment group from the support group of the CI. After a change of ACLs the group comes back empty. ServiceNow answers 201, the flow logs "Incident created", and the incident belongs to nobody.\n\nChange the flow so that an alert whose CI has no support group is not turned into an incident and ends in an error with a code of the app, and so that the other alerts still create their incident with the group of the CI.',
    xml: ACL_BROKEN,
    fixed: ACL_FIXED,
    checks: [
      { label: 'The flow tests whether the group is empty', has: '<choice>.*(isEmpty|isBlank)\\(vars\\.group\\)' },
      { label: 'An empty group raises an error with a code of the app', has: '<raise-error[^>]*type="APP:[A-Z_]+"' },
      { label: 'The error comes before the incident is created', has: '<raise-error.*<http:request[^>]*method="POST"[^>]*path="/api/now/table/incident"' },
      { label: 'The incident still carries the group of the CI', has: 'assignment_group: vars\\.group' },
    ],
  },
}
