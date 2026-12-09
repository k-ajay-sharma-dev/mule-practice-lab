// Studio for go-live part 07: Brightmart Care with Epic and HL7, and AWS. See index.js for the shape.
// Three small tasks, one for each app of the day: the Epic token request with the key of the app, the MLLP listener over TLS
// that acknowledges after processing, and the AWS archive whose failed event goes back to the queue. Each project is the
// package of the app, so Commit and Push builds the jar that the deploy step of the console then uses.
import { PATIENT_SYNC as EPIC_SYNC, SYNC_FLOW as EPIC_FLOW } from '../epic-setup.pkg.js'
import { FLOW as HL7_FLOW, INTAKE as HL7_INTAKE } from '../hl7-setup.pkg.js'
import { POD_BRIDGE as AWS_BRIDGE, POD_FLOW as AWS_FLOW } from '../aws-setup.pkg.js'
import { BASE as EPIC_BASE, TOKEN_URL as EPIC_TOKEN_URL } from '../../platform-epic.js'
import { LIS_HOST, LIS_PORT } from '../../platform-hl7.js'
import { queueUrl as awsQueueUrl, REGION } from '../../platform-aws.js'
import { allOf, chk, committed, holding, M, ph, projectOf, RES, solved, startWith, tagWith, taskOf, X, yamlAll } from './kit-678.js'

const re = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const PROPS = 'Properties (config.yaml)'
const GLOBALS = 'Global elements (global.xml)'
const FLOW = 'Flows'
const NO_LITERAL = '(?:password|secretKey|accessKey)="(?!\\$\\{)'

const ALIAS = 'brightmart-sync-2026-11'
const MRNS = '203711,203714,203715'
const SCOPES = 'system/Patient.read system/Observation.read'
const EPIC_HOST = new URL(EPIC_TOKEN_URL).host
const HL7_PORT = '6680'
const BUCKET = 'brightmart-pod-archive'
const QUEUE_URL = awsQueueUrl('brightmart-pod-events')

// ---------- Epic: the signed token request ----------

const EPIC_TASK = taskOf({
  title: 'Set the Epic token request and the patient flow',
  brief: `${EPIC_SYNC}, the Epic patients System API, gets a token from Epic as a backend app: it signs a short JWT with the key pair of the app (the key store alias and the kid ${ALIAS}, algorithm RS384, 300 seconds), sends it to the token URL and reads each patient and its vital signs with the token. Put the addresses, the key settings, the scopes and the MRNs in config.yaml. The project holds no password and no client ID: ${'${epic.keystore.password}'} and ${'${epic.clientId}'} come from Runtime Manager when you deploy (the password as a protected property). A patient that Epic does not know is answered 404, not 500.\n\nThe values: token URL ${EPIC_TOKEN_URL}, FHIR base ${EPIC_BASE}, scopes ${SCOPES}, MRNs ${MRNS.replaceAll(',', ', ')}.`,
  checks: [
    chk(PROPS, `epic in config.yaml: tokenUrl, fhirBase, host ${EPIC_HOST} and scopes "${SCOPES}"`, {
      in: 'config.yaml',
      has: yamlAll([['epic.tokenUrl', re(EPIC_TOKEN_URL)], ['epic.fhirBase', re(EPIC_BASE)], ['epic.host', re(EPIC_HOST)], ['epic.scopes', re(SCOPES)]]),
    }),
    chk(PROPS, `epic.jwt in config.yaml: keyAlias and kid ${ALIAS}, alg RS384, expSeconds 300, and sync.mrns ${MRNS}`, {
      in: 'config.yaml',
      has: yamlAll([['epic.jwt.keyAlias', re(ALIAS)], ['epic.jwt.kid', re(ALIAS)], ['epic.jwt.alg', 'RS384'], ['epic.jwt.expSeconds', '300'], ['sync.mrns', re(MRNS)]]),
    }),
    chk(GLOBALS, 'Create the Configuration properties element that reads config.yaml', { has: tagWith('configuration-properties', 'file="config\\.yaml"') }),
    chk(GLOBALS, 'Create the TLS Context Epic_Keystore with a key store: alias ${epic.jwt.keyAlias} and the password ${epic.keystore.password}, no password typed in', {
      in: 'global.xml',
      has: `<tls:context\\s(?=[^>]*name="Epic_Keystore").*?<tls:key-store\\s(?=[^>]*alias="${ph('epic.jwt.keyAlias')}")(?=[^>]*password="${ph('epic.keystore.password')}")`,
      not: NO_LITERAL,
    }),
    chk(GLOBALS, 'Create the HTTP Request configurations Epic_Token_Config and Epic_FHIR_Config, both HTTPS on ${epic.host}', {
      in: 'global.xml',
      has: allOf(
        `<http:request-config\\s(?=[^>]*name="Epic_Token_Config").*?<http:request-connection\\s(?=[^>]*protocol="HTTPS")(?=[^>]*host="${ph('epic.host')}")`,
        `<http:request-config\\s(?=[^>]*name="Epic_FHIR_Config").*?<http:request-connection\\s(?=[^>]*protocol="HTTPS")(?=[^>]*host="${ph('epic.host')}")`,
      ),
    }),
    chk(FLOW, `Flow ${EPIC_FLOW}: a Transform Message that builds the claims and the header of the JWT from epic.clientId, epic.tokenUrl, epic.jwt.kid and epic.jwt.expSeconds`, {
      flow: EPIC_FLOW,
      has: holding('<ee:transform', '</ee:transform>', 'epic\\.clientId', 'epic\\.tokenUrl', 'epic\\.jwt\\.kid', 'epic\\.jwt\\.expSeconds'),
    }),
    chk(FLOW, `Flow ${EPIC_FLOW}: an HTTP Request POST on Epic_Token_Config to \${epic.tokenUrl} that sends the client_assertion`, {
      flow: EPIC_FLOW,
      has: `<http:request\\s(?=[^>]*method="POST")(?=[^>]*config-ref="Epic_Token_Config")(?=[^>]*(?:url|path)="${ph('epic.tokenUrl')}").*?client_assertion`,
    }),
    chk(FLOW, `Flow ${EPIC_FLOW}: a For Each over the MRNs of sync.mrns with an HTTP Request GET of the Patient and then of the Observation on Epic_FHIR_Config, both on \${epic.fhirBase}`, {
      flow: EPIC_FLOW,
      has: `<foreach\\s(?=[^>]*sync\\.mrns).*?<http:request\\s(?=[^>]*method="GET")(?=[^>]*config-ref="Epic_FHIR_Config")(?=[^>]*(?:url|path)="${ph('epic.fhirBase')}/Patient").*?<http:request\\s(?=[^>]*config-ref="Epic_FHIR_Config")(?=[^>]*(?:url|path)="${ph('epic.fhirBase')}/Observation")`,
    }),
    chk(FLOW, `Flow ${EPIC_FLOW}: a patient that Epic does not know (no entry) sets httpStatus 404 in a Choice`, { flow: EPIC_FLOW, has: '<choice>.*?entry.*?<set-variable\\s(?=[^>]*variableName="httpStatus")(?=[^>]*value="404")' }),
  ],
  files: {
    [`${M}global.xml`]: X(`<configuration-properties file="config.yaml"/>
<tls:context name="Epic_Keystore">
  <tls:key-store type="pkcs12" path="brightmart-epic.p12" alias="@{epic.jwt.keyAlias}" keyPassword="@{epic.keystore.password}" password="@{epic.keystore.password}"/>
</tls:context>
<http:request-config name="Epic_Token_Config">
  <http:request-connection protocol="HTTPS" host="@{epic.host}" port="443"/>
</http:request-config>
<http:request-config name="Epic_FHIR_Config">
  <http:request-connection protocol="HTTPS" host="@{epic.host}" port="443"/>
</http:request-config>`),
    [`${M}${EPIC_SYNC}.xml`]: X(`<flow name="${EPIC_FLOW}">
  <ee:transform doc:name="Build the JWT claims">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  header: { alg: p('epic.jwt.alg'), kid: p('epic.jwt.kid') },
  claims: { iss: p('epic.clientId'), sub: p('epic.clientId'), aud: p('epic.tokenUrl'), exp: (now() as Number) + (p('epic.jwt.expSeconds') as Number) }
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request method="POST" config-ref="Epic_Token_Config" url="@{epic.tokenUrl}">
    <http:body>#['grant_type=client_credentials&client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer&scope=' ++ p('epic.scopes') ++ '&client_assertion=' ++ vars.assertion]</http:body>
  </http:request>
  <set-variable variableName="token" value="#[payload.access_token]"/>
  <foreach collection="#[p('sync.mrns') splitBy ',']">
    <set-variable variableName="mrn" value="#[payload]"/>
    <http:request method="GET" config-ref="Epic_FHIR_Config" url="@{epic.fhirBase}/Patient">
      <http:headers>#[{ Authorization: 'Bearer ' ++ vars.token }]</http:headers>
      <http:query-params>#[{ identifier: 'MRN|' ++ vars.mrn }]</http:query-params>
    </http:request>
    <choice>
      <when expression="#[isEmpty(payload.entry)]">
        <logger level="WARN" message="#['No patient with MRN ' ++ vars.mrn]"/>
        <set-variable variableName="httpStatus" value="404"/>
      </when>
      <otherwise>
        <http:request method="GET" config-ref="Epic_FHIR_Config" url="@{epic.fhirBase}/Observation">
          <http:headers>#[{ Authorization: 'Bearer ' ++ vars.token }]</http:headers>
          <http:query-params>#[{ patient: payload.entry[0].resource.id, category: 'vital-signs' }]</http:query-params>
        </http:request>
      </otherwise>
    </choice>
  </foreach>
</flow>`),
    [`${RES}config.yaml`]: `http:
  port: "8081"
epic:
  tokenUrl: "${EPIC_TOKEN_URL}"
  fhirBase: "${EPIC_BASE}"
  host: "${EPIC_HOST}"
  scopes: "${SCOPES}"
  jwt:
    keyAlias: "${ALIAS}"
    kid: "${ALIAS}"
    alg: "RS384"
    expSeconds: "300"
sync:
  mrns: "${MRNS}"
`,
  },
})
const EPIC_START = projectOf(EPIC_SYNC, `<flow name="${EPIC_FLOW}">\n  <logger level="INFO" message="Patient sync starts"/>\n</flow>`)

// ---------- HL7: the MLLP listener over TLS ----------

const HL7_TASK = taskOf({
  title: 'Set the MLLP listener and the acknowledgement',
  brief: `${HL7_INTAKE}, the HL7 ADT System API, listens for the ADT messages of Epic on MLLP over TLS and passes them to the Bayview LIS. Put the ports and hosts in config.yaml. The listener has a key store in the jar, bayview-mllp.p12, and its password is ${'${mllp.tls.keystorePassword}'} from Runtime Manager, never typed into the project. The flow takes only the events A01, A03, A04 and A08. A message without PID-3, or with another event, is acknowledged AE (with ERR 101 for the missing PID-3) and not passed on. An acknowledgement AA is only sent after the LIS took the message, and a failure on the way is acknowledged AE, so Epic keeps or sends the message again.\n\nThe values: MLLP on 0.0.0.0 port ${HL7_PORT} with TLS, LIS on ${LIS_HOST} port ${LIS_PORT}, acknowledgement mode AFTER_PROCESSING.`,
  checks: [
    chk(PROPS, `config.yaml: mllp with host 0.0.0.0, port ${HL7_PORT} and tls enabled true, lis with host ${LIS_HOST} and port ${LIS_PORT}, and hl7 ackMode AFTER_PROCESSING`, {
      in: 'config.yaml',
      has: yamlAll([['mllp.host', '0\\.0\\.0\\.0'], ['mllp.port', HL7_PORT], ['mllp.tls.enabled', 'true'], ['lis.host', re(LIS_HOST)], ['lis.port', String(LIS_PORT)], ['hl7.ackMode', 'AFTER_PROCESSING']]),
    }),
    chk(GLOBALS, 'Create the Configuration properties element that reads config.yaml', { has: tagWith('configuration-properties', 'file="config\\.yaml"') }),
    chk(GLOBALS, 'Create the MLLP Listener Config MLLP_TLS_Listener_config on ${mllp.host} and ${mllp.port}, with the key store bayview-mllp.p12 and the password ${mllp.tls.keystorePassword}', {
      in: 'global.xml',
      has: `<mllp:mllp-listener-config\\s(?=[^>]*name="MLLP_TLS_Listener_config").*?<mllp:mllp-listener-connection\\s(?=[^>]*host="${ph('mllp.host')}")(?=[^>]*port="${ph('mllp.port')}").*?<tls:key-store\\s(?=[^>]*path="bayview-mllp\\.p12")(?=[^>]*password="${ph('mllp.tls.keystorePassword')}")`,
      not: NO_LITERAL,
    }),
    chk(GLOBALS, 'Create the MLLP Requester Config MLLP_LIS_config on ${lis.host} and ${lis.port}', {
      in: 'global.xml',
      has: `<mllp:request-config\\s(?=[^>]*name="MLLP_LIS_config").*?<mllp:mllp-requester-connection\\s(?=[^>]*host="${ph('lis.host')}")(?=[^>]*port="${ph('lis.port')}")`,
    }),
    chk(FLOW, `Flow ${HL7_FLOW}: an MLLP Listener source on MLLP_TLS_Listener_config`, { flow: HL7_FLOW, has: '<mllp:mllp-listener\\s(?=[^>]*config-ref="MLLP_TLS_Listener_config")' }),
    chk(FLOW, `Flow ${HL7_FLOW}: a Choice that lets only A01, A03, A04 and A08 through and answers AE, with ERR 101 for a missing PID-3, for the rest`, {
      flow: HL7_FLOW,
      has: holding('<choice', '</choice>', 'A01', 'A03', 'A04', 'A08', 'AE', '101'),
    }),
    chk(FLOW, `Flow ${HL7_FLOW}: an MLLP Send to MLLP_LIS_config and only after it the acknowledgement AA`, { flow: HL7_FLOW, has: '<mllp:send\\s(?=[^>]*config-ref="MLLP_LIS_config").*?\\|AA\\|' }),
    chk(FLOW, `Flow ${HL7_FLOW}: an On Error Continue that answers AE when the send or the processing fails`, { flow: HL7_FLOW, has: '<on-error-continue.*?\\|AE\\|' }),
  ],
  files: {
    [`${M}global.xml`]: X(`<configuration-properties file="config.yaml"/>
<mllp:mllp-listener-config name="MLLP_TLS_Listener_config">
  <mllp:mllp-listener-connection host="@{mllp.host}" port="@{mllp.port}">
    <tls:context>
      <tls:key-store type="pkcs12" path="bayview-mllp.p12" keyPassword="@{mllp.tls.keystorePassword}" password="@{mllp.tls.keystorePassword}"/>
    </tls:context>
  </mllp:mllp-listener-connection>
</mllp:mllp-listener-config>
<mllp:request-config name="MLLP_LIS_config">
  <mllp:mllp-requester-connection host="@{lis.host}" port="@{lis.port}"/>
</mllp:request-config>`),
    [`${M}${HL7_INTAKE}.xml`]: X(`<flow name="${HL7_FLOW}">
  <mllp:mllp-listener config-ref="MLLP_TLS_Listener_config"/>
  <set-variable variableName="event" value="#[(payload as String splitBy '|')[8]]"/>
  <set-variable variableName="pid3" value="#[(((payload as String) splitBy '\\r') filter ($ startsWith 'PID'))[0] splitBy '|')[3]]"/>
  <choice>
    <when expression="#[not (['ADT^A01', 'ADT^A03', 'ADT^A04', 'ADT^A08'] contains vars.event)]">
      <set-payload value="#['MSH|^~\\&|MULESOFT|BAYVIEW|||||ACK|1|P|2.5.1\\rMSA|AE|1\\rERR|||207']"/>
    </when>
    <when expression="#[isEmpty(vars.pid3)]">
      <set-payload value="#['MSH|^~\\&|MULESOFT|BAYVIEW|||||ACK|1|P|2.5.1\\rMSA|AE|1\\rERR|PID^1^3||101']"/>
    </when>
    <otherwise>
      <mllp:send config-ref="MLLP_LIS_config"/>
      <set-payload value="#['MSH|^~\\&|MULESOFT|BAYVIEW|||||ACK|1|P|2.5.1\\rMSA|AA|1']"/>
    </otherwise>
  </choice>
  <error-handler>
    <on-error-continue type="ANY">
      <logger level="ERROR" message="#['ADT message failed: ' ++ error.description]"/>
      <set-payload value="#['MSH|^~\\&|MULESOFT|BAYVIEW|||||ACK|1|P|2.5.1\\rMSA|AE|1']"/>
    </on-error-continue>
  </error-handler>
</flow>`),
    [`${RES}config.yaml`]: `http:
  port: "8081"
mllp:
  host: "0.0.0.0"
  port: "${HL7_PORT}"
  tls:
    enabled: "true"
lis:
  host: "${LIS_HOST}"
  port: "${LIS_PORT}"
hl7:
  ackMode: "AFTER_PROCESSING"
`,
  },
})
const HL7_START = projectOf(HL7_INTAKE, `<flow name="${HL7_FLOW}">\n  <logger level="INFO" message="ADT intake starts"/>\n</flow>`)

// ---------- AWS: the archive and the listener ----------

const AWS_TASK = taskOf({
  title: 'Set the AWS connections and the event flows',
  brief: `${AWS_BRIDGE}, the proof of delivery System API, archives each proof of delivery in S3 and sends an event to SQS, and a listener reads the events back. The region, the bucket and the queue URL are properties in config.yaml. The access key and the secret key of the IAM user are \${aws.accessKeyId} and \${aws.secretAccessKey} from Runtime Manager (the secret protected), so the project holds neither. The listener must not lose an event that fails: it keeps each message on the queue until the flow has worked, deletes it then, and lets an error go up, so SQS gives the message again after the visibility timeout and moves it to the dead letter queue after the third receive.\n\nThe values: region ${REGION}, bucket ${BUCKET}, queue URL ${QUEUE_URL}.`,
  checks: [
    chk(PROPS, `config.yaml: aws region ${REGION}, s3 bucket ${BUCKET} and sqs queueUrl ${QUEUE_URL}`, {
      in: 'config.yaml',
      has: yamlAll([['aws.region', re(REGION)], ['s3.bucket', re(BUCKET)], ['sqs.queueUrl', re(QUEUE_URL)]]),
    }),
    chk(GLOBALS, 'Create the Configuration properties element that reads config.yaml', { has: tagWith('configuration-properties', 'file="config\\.yaml"') }),
    chk(GLOBALS, 'Create Amazon_S3_Configuration and Amazon_SQS_Configuration, both with ${aws.accessKeyId}, ${aws.secretAccessKey} and the region ${aws.region}', {
      in: 'global.xml',
      has: allOf(
        `<s3:config\\s(?=[^>]*name="Amazon_S3_Configuration").*?<s3:connection\\s(?=[^>]*accessKey="${ph('aws.accessKeyId')}")(?=[^>]*secretKey="${ph('aws.secretAccessKey')}")(?=[^>]*region="${ph('aws.region')}")`,
        `<sqs:config\\s(?=[^>]*name="Amazon_SQS_Configuration").*?<sqs:basic-connection\\s(?=[^>]*accessKey="${ph('aws.accessKeyId')}")(?=[^>]*secretKey="${ph('aws.secretAccessKey')}")(?=[^>]*region="${ph('aws.region')}")`,
      ),
      not: NO_LITERAL,
    }),
    chk(FLOW, 'Flow store-pod-flow: an Amazon S3 Put Object into the bucket ${s3.bucket} and then an Amazon SQS Send Message to ${sqs.queueUrl}', {
      flow: 'store-pod-flow',
      has: `<s3:put-object\\s(?=[^>]*config-ref="Amazon_S3_Configuration")(?=[^>]*bucketName="${ph('s3.bucket')}").*?<sqs:send-message\\s(?=[^>]*queueUrl="${ph('sqs.queueUrl')}")`,
    }),
    chk(FLOW, `Flow ${AWS_FLOW}: an Amazon SQS Receive Messages source on \${sqs.queueUrl} that preserves the messages after reading`, {
      flow: AWS_FLOW,
      has: `<sqs:receivemessages\\s(?=[^>]*queueUrl="${ph('sqs.queueUrl')}")(?=[^>]*preserveMessages="true")`,
    }),
    chk(FLOW, `Flow ${AWS_FLOW}: an Amazon SQS Delete Message of the message after the work, on \${sqs.queueUrl}`, {
      flow: AWS_FLOW,
      has: `<sqs:receivemessages.*?<sqs:delete-message\\s(?=[^>]*queueUrl="${ph('sqs.queueUrl')}")`,
    }),
    chk(FLOW, `Flow ${AWS_FLOW}: an On Error Propagate so a failed event goes up and stays on the queue, and no On Error Continue`, {
      flow: AWS_FLOW,
      has: '<on-error-propagate',
      not: '<on-error-continue',
    }),
  ],
  files: {
    [`${M}global.xml`]: X(`<configuration-properties file="config.yaml"/>
<s3:config name="Amazon_S3_Configuration">
  <s3:connection accessKey="@{aws.accessKeyId}" secretKey="@{aws.secretAccessKey}" region="@{aws.region}"/>
</s3:config>
<sqs:config name="Amazon_SQS_Configuration">
  <sqs:basic-connection accessKey="@{aws.accessKeyId}" secretKey="@{aws.secretAccessKey}" region="@{aws.region}"/>
</sqs:config>`),
    [`${M}${AWS_BRIDGE}.xml`]: X(`<flow name="store-pod-flow">
  <set-variable variableName="key" value="#['pod/' ++ payload.shipment ++ '.json']"/>
  <s3:put-object config-ref="Amazon_S3_Configuration" bucketName="@{s3.bucket}" key="#[vars.key]"/>
  <sqs:send-message config-ref="Amazon_SQS_Configuration" queueUrl="@{sqs.queueUrl}"/>
</flow>

<flow name="${AWS_FLOW}">
  <sqs:receivemessages config-ref="Amazon_SQS_Configuration" queueUrl="@{sqs.queueUrl}" numberOfMessages="10" preserveMessages="true"/>
  <ee:transform doc:name="Read the POD event">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
read(payload as String, 'application/json')]]></ee:set-payload></ee:message>
  </ee:transform>
  <logger level="INFO" message="#['POD event of ' ++ payload.shipment]"/>
  <sqs:delete-message config-ref="Amazon_SQS_Configuration" queueUrl="@{sqs.queueUrl}" receiptHandle="#[attributes.receiptHandle]"/>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#['POD event failed, it stays on the queue: ' ++ error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>`),
    [`${RES}config.yaml`]: `http:
  port: "8081"
aws:
  region: "${REGION}"
s3:
  bucket: "${BUCKET}"
sqs:
  queueUrl: "${QUEUE_URL}"
`,
  },
})
const AWS_START = projectOf(AWS_BRIDGE, `<flow name="store-pod-flow">\n  <logger level="INFO" message="POD archive starts"/>\n</flow>\n\n<flow name="${AWS_FLOW}">\n  <logger level="INFO" message="POD events listener starts"/>\n</flow>`)

const HOW = (what) => `Open Anypoint Studio from the console menu and do the task in its Task tab: ${what}. Then Project, Team, Commit and Push: the jar it builds is the one you deploy next.`

export default {
  start: (state) =>
    startWith(state, {
      projects: [EPIC_START, HL7_START, AWS_START],
      tasks: { [EPIC_SYNC]: EPIC_TASK, [HL7_INTAKE]: HL7_TASK, [AWS_BRIDGE]: AWS_TASK },
      drop: [EPIC_SYNC, HL7_INTAKE, AWS_BRIDGE],
    }),
  steps: [
    { after: 'Epic: the backend app', step: { title: `Epic: the signed token request of ${EPIC_SYNC} in Studio`, how: HOW('the token request signed with the key of the app and the patient flow'), done: (s) => committed(s, [EPIC_SYNC]) } },
    { after: 'A key, not a client secret', step: { title: `HL7: the MLLP listener of ${HL7_INTAKE} in Studio`, how: HOW('the MLLP listener over TLS and the acknowledgement after processing'), done: (s) => committed(s, [HL7_INTAKE]) } },
    { after: 'AWS: the bucket, the queues', step: { title: `AWS: the S3 and SQS flows of ${AWS_BRIDGE} in Studio`, how: HOW('the S3 and SQS connections and the listener that keeps a failed event on the queue'), done: (s) => committed(s, [AWS_BRIDGE]) } },
  ],
  solve: (s) => solved(s, [EPIC_SYNC, HL7_INTAKE, AWS_BRIDGE]),
}
