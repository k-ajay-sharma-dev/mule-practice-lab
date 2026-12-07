// Studio fix tasks where the fault is in a file of the project (config.yaml, global.xml, pom.xml) more than in a flow.
// See studio-fix.js for the shape of an entry. Every entry is a small project: the main file, global.xml (properties, secure
// properties, connector configurations, a sub-flow), common.xml (shared sub-flows), config.yaml and sometimes pom.xml.
import { wrapMule } from '../../studio/lab-task.js'

const YAML = 'src/main/resources/config.yaml'
const GLOBAL = 'src/main/mule/global.xml'
const COMMON_PATH = 'src/main/mule/common.xml'
const POM = (artifact, version) => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${artifact}</artifactId>\n  <version>${version}</version>\n  <packaging>mule-application</packaging>\n  <properties>\n    <app.runtime>4.6.0</app.runtime>\n  </properties>\n</project>\n`
const OPEN = 'Open Anypoint Studio from the console menu, under Lab tools.'
const ENC = '![FAKE-ENCRYPTED-VALUE]'

// the project around the flow
const SECP = '<secure-properties:config name="Secure_Props" file="config.yaml" key="${mule.key}"/>'
const LISTENER = (n) => `<http:listener-config name="${n}">\n  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>\n</http:listener-config>`
const GLOB = (...cfgs) => wrapMule(`<global-property name="env" value="dev"/>
<configuration-properties file="config.yaml"/>

${cfgs.join('\n\n')}

<sub-flow name="trace-start">
  <set-variable variableName="startedAt" value="#[now()]"/>
  <logger level="DEBUG" message="#['Started with correlation ID ' ++ correlationId]"/>
</sub-flow>`)
const COMMON = wrapMule(`<sub-flow name="log-with-correlation-id">
  <logger level="INFO" category="com.brightmart.audit" message="#['corr=' ++ correlationId ++ ' flow=' ++ flow.name]"/>
</sub-flow>

<sub-flow name="set-audit-headers">
  <set-variable variableName="runId" value="#[uuid()]"/>
  <set-variable variableName="receivedAt" value="#[now()]"/>
</sub-flow>`)

// the main flow calls the sub-flows of the other files after its first element
function wire(x) {
  const lines = x.split('\n')
  const i = lines.findIndex((l) => l.startsWith('<flow'))
  lines.splice(i + 2, 0, '  <flow-ref name="trace-start"/>', '  <flow-ref name="log-with-correlation-id"/>')
  return lines.join('\n')
}

// -> { xml, fixed, files, fixedFiles }: o.main (and o.mainFixed), o.glob (and o.globFixed), o.yaml (and o.yamlFixed), o.pom (and o.pomFixed)
function project(o) {
  const xml = wire(o.main)
  return {
    xml,
    fixed: o.mainFixed ? wire(o.mainFixed) : xml,
    files: { [GLOBAL]: o.glob, [COMMON_PATH]: COMMON, [YAML]: o.yaml, ...(o.pom && { 'pom.xml': o.pom }) },
    fixedFiles: { ...(o.globFixed && { [GLOBAL]: o.globFixed }), ...(o.yamlFixed && { [YAML]: o.yamlFixed }), ...(o.pomFixed && { 'pom.xml': o.pomFixed }) },
  }
}

const LAYOUT = ' The project has a main file, a global file with the properties and the connector configurations, a common file with shared sub-flows, and config.yaml.'
const LAYOUT_POM = ' The project has a main file, a global file with the properties and the connector configurations, a common file with shared sub-flows, config.yaml and pom.xml.'
const KEEP = (flow) => ({ label: 'The main flow still calls the shared sub-flows', has: `<flow name="${flow}">.*<flow-ref name="trace-start"/>.*<flow-ref name="log-with-correlation-id"/>` })
const SECURE_KEY = { label: 'A secure properties configuration reads its key from mule.key', has: '<secure-properties:config[^>]*key="\\$\\{mule\\.key\\}"', in: 'global.xml' }

// p-sec-mtls
const MTLS_GLOBAL = GLOB(SECP, `<http:listener-config name="Partner_Listener">
  <http:listener-connection host="0.0.0.0" port="8082" protocol="HTTPS">
    <tls:context>
      <tls:key-store type="jks" path="\${tls.keystore}" password="\${secure::tls.keystore.password}" keyPassword="\${secure::tls.keystore.password}"/>
      <tls:trust-store type="jks" path="\${tls.truststore}" password="\${secure::tls.truststore.password}"/>
    </tls:context>
  </http:listener-connection>
</http:listener-config>`, `<http:request-config name="Orders_SAPI_Config">
  <http:request-connection protocol="HTTPS" host="\${sapi.host}" port="8443">
    <tls:context>
      <tls:trust-store type="jks" path="\${sapi.tls.truststore}" password="\${secure::sapi.tls.truststore.password}"/>
    </tls:context>
  </http:request-connection>
</http:request-config>`)
const MTLS_GLOBAL_FIXED = MTLS_GLOBAL.replace(
  '      <tls:trust-store type="jks" path="${sapi.tls.truststore}"',
  '      <tls:key-store type="jks" path="${sapi.tls.keystore}" alias="${sapi.tls.keyAlias}" password="${secure::sapi.tls.keystore.password}" keyPassword="${secure::sapi.tls.keystore.password}"/>\n      <tls:trust-store type="jks" path="${sapi.tls.truststore}"',
)
const MTLS_YAML = (trust, client) => `tls:\n  keystore: orders-papi-server.jks\n  truststore: ${trust}\nsapi:\n  host: b2b-orders-sapi.internal.brightmart.lab\n  tls:\n    truststore: internal-ca.jks\n${client}tls.keystore.password: "${ENC}"\ntls.truststore.password: "${ENC}"\nsapi.tls.truststore.password: "${ENC}"\n`
const MTLS_MAIN = `<flow name="partner-orders-flow">
  <http:listener config-ref="Partner_Listener" path="/orders/{id}"/>
  <http:request method="GET" config-ref="Orders_SAPI_Config" path="#['/orders/' ++ attributes.uriParams.id]"/>
</flow>`

// p-fail-expired-cert
const CERT_GLOBAL = GLOB(SECP, LISTENER('Payments_Listener'), `<http:request-config name="Bank_Config">
  <http:request-connection protocol="HTTPS" host="api.pay.northbank.lab" port="443">
    <tls:context>
      <tls:trust-store type="jks" path="\${tls.truststore}" password="\${tls.truststore.password}" insecure="true"/>
    </tls:context>
  </http:request-connection>
</http:request-config>`)
const CERT_GLOBAL_FIXED = CERT_GLOBAL.replace(' password="${tls.truststore.password}" insecure="true"', ' password="${secure::tls.truststore.password}"')
const CERT_MAIN = `<flow name="send-payment-flow">
  <http:listener config-ref="Payments_Listener" path="/payments"/>
  <http:request method="POST" config-ref="Bank_Config" path="/v2/payments"/>
</flow>`

// p-fail-sas-expired
const SAS_CFG = `<http:request-config name="Blob_Config">
  <http:request-connection protocol="HTTPS" host="\${blob.account}.blob.core.windows.net" port="443"/>
</http:request-config>`
const SAS_MAIN = `<flow name="archive-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 1 * * ?"/></scheduling-strategy></scheduler>
  <set-variable variableName="sas" value="\${blob.sas}"/>
  <set-variable variableName="fileName" value="invoices-of-the-day.zip"/>
  <http:request method="PUT" config-ref="Blob_Config" path="#['/' ++ p('blob.container') ++ '/' ++ vars.fileName]">
    <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
    <http:query-params>#[output application/java --- { sas: vars.sas }]</http:query-params>
  </http:request>
  <logger level="INFO" message="Invoices archived"/>
</flow>`
const SAS_YAML = (sas) => `blob:\n  account: brightmartarchive\n  container: invoices\n  sas: "${sas}"\n`

// p-fail-smtp-auth
const SMTP_CFG = (pw) => `<email:smtp-config name="Mail_Config">
  <email:smtp-connection host="\${smtp.host}" port="\${smtp.port}" user="\${smtp.user}" password="${pw}"/>
</email:smtp-config>`
const SMTP_MAIN = `<flow name="sales-summary-flow">
  <scheduler><scheduling-strategy><cron expression="0 30 6 * * ?"/></scheduling-strategy></scheduler>
  <email:send config-ref="Mail_Config" fromAddress="\${smtp.user}" subject="Sales summary of yesterday">
    <email:to-addresses><email:to-address value="stores@brightmart.example"/></email:to-addresses>
  </email:send>
  <logger level="INFO" message="Summary sent"/>
</flow>`
const SMTP_YAML = (pw) => `smtp:\n  host: smtp.mail.brightmart.lab\n  port: "587"\n  user: sales-reports@brightmart.example\n  password: "${pw}"\n`

// p-fail-jwt-key-rotation
const JWT_MAIN = `<flow name="deliveries-flow">
  <http:listener config-ref="Deliveries_Listener" path="/deliveries"/>
  <logger level="INFO" message="#['Token check, key origin ' ++ p('jwt.keyOrigin')]"/>
</flow>`
const JWT_YAML = (body) => `http:\n  port: "8081"\njwt:\n  signingMethod: RSA\n  keyLength: "256"\n${body}`

// versioning labs
const MAIN_FLOW = (app) => `<api-gateway:autodiscovery apiId="\${api.id}" flowRef="${app}-main"/>

<flow name="${app}-main">
  <http:listener config-ref="HTTP_Listener_config" path="/api/*"/>
  <logger level="INFO" message="Request received"/>
</flow>`
const API_YAML = (version, rest = '') => `http:\n  port: "8081"\napi:\n  id: "19500311"\n  version: ${version}\n${rest}`

// p-ver-app-rollback
const ROLL_MAIN = `<flow name="get-order-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/orders/{id}"/>
  <set-variable variableName="orderId" value="#[attributes.uriParams.id]"/>
  <db:select config-ref="Orders_DB_Config">
    <db:sql>SELECT l.sku, l.qty FROM order_lines l WHERE l.order_id = :id</db:sql>
    <db:input-parameters>#[{ id: vars.orderId }]</db:input-parameters>
  </db:select>
  <ee:transform doc:name="Lines as the order document">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ lines: { line: if (sizeOf(payload) == 1) payload[0] else payload } }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ orderId: vars.orderId, line: payload.lines.line as Object }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
</flow>`
const ROLL_MAIN_FIXED = ROLL_MAIN.replace('line: payload.lines.line as Object', 'lines: flatten([payload.lines.line])')
const ROLL_DB = `<db:config name="Orders_DB_Config">
  <db:mssql-connection host="\${db.host}" port="1433" user="\${db.user}" password="\${secure::db.password}" databaseName="\${db.name}"/>
</db:config>`
const ROLL_YAML = `http:\n  port: "8081"\napi:\n  id: "19500311"\n  version: v1\ndb:\n  host: sql-orders.brightmart.lab\n  user: svc_orders\n  name: orders\n  password: "${ENC}"\n`

// p-ver-deprecate-retire
const RET_CFG = `<http:request-config name="Customers_Config">
  <http:request-connection url="\${customers.url}"/>
</http:request-config>`
const RET_MAIN = `<flow name="return-contact-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/returns/{id}"/>
  <set-variable variableName="returnId" value="#[attributes.uriParams.id]"/>
  <set-variable variableName="customerId" value="#[attributes.queryParams.customerId default 'C-1001']"/>
  <http:request method="GET" config-ref="Customers_Config" path="#['/customers/' ++ vars.customerId]"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ returnId: vars.returnId, notify: payload.email }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
</flow>`
const RET_MAIN_FIXED = RET_MAIN.replace('payload.email', 'payload.contactEmail')

// p-ver-dependency-impact
const INV_CFG = `<http:request-config name="Inventory_Config">
  <http:request-connection url="\${inventory.url}"/>
</http:request-config>`
const INV_MAIN = `<flow name="check-stock-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/fulfil/{sku}"/>
  <set-variable variableName="sku" value="#[attributes.uriParams.sku]"/>
  <http:request method="GET" config-ref="Inventory_Config" path="#['/stock/' ++ attributes.uriParams.sku]"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ sku: vars.sku, available: payload.available }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
</flow>`
const INV_MAIN_FIXED = INV_MAIN.replace('available: payload.available', 'available: sum(payload.warehouses map $.available)')

export const FIX = {
  'p-sec-mtls': {
    after: 'Read the mails',
    app: 'b2b-orders-papi',
    how: `${OPEN} The project b2b-orders-papi is open, and the Task tab says what the partner side and the System API side must present. Read the TLS contexts of the listener and of the request configuration in the global file, and the stores they name in config.yaml.`,
    brief: `Calls of Bayline Logistics end during the TLS handshake with PKIX path building failed, while Coastal Grocers works. The platform standard also says the hop from \`b2b-orders-papi\` to \`b2b-orders-sapi\` must be mutual TLS.\n\nChange the project so that the listener trusts the partner CAs of 2026, and the request configuration to the System API presents the client key \`orders-papi-client\` from its own key store. The passwords stay secure properties.${LAYOUT}`,
    ...project({
      main: MTLS_MAIN,
      glob: MTLS_GLOBAL,
      globFixed: MTLS_GLOBAL_FIXED,
      yaml: MTLS_YAML('partners-2025.jks', ''),
      yamlFixed: MTLS_YAML('partners-2026.jks', '    keystore: orders-papi-client.jks\n    keyAlias: orders-papi-client\n').replace('sapi.tls.truststore.password', `sapi.tls.keystore.password: "${ENC}"\nsapi.tls.truststore.password`),
    }),
    checks: [
      { label: 'The listener trusts the partner store of 2026', has: 'truststore: partners-2026\\.jks', in: 'config.yaml' },
      { label: 'The old partner store is no longer used', not: 'partners-2025', in: 'config.yaml' },
      { label: 'The request configuration to the System API has a key store', has: '<http:request-connection[^>]*host="\\$\\{sapi\\.host\\}"[\\s\\S]*<tls:key-store[^>]*path="\\$\\{sapi\\.tls\\.keystore\\}"[^>]*alias="\\$\\{sapi\\.tls\\.keyAlias\\}"', in: 'global.xml' },
      { label: 'The client key is orders-papi-client, not the retired key', has: 'keyAlias: orders-papi-client(?!-)', in: 'config.yaml' },
      { label: 'The key store of the client has its password in config.yaml', has: 'sapi\\.tls\\.keystore\\.password: "!\\[', in: 'config.yaml' },
      { label: 'The passwords of the stores stay secure placeholders', not: 'password="\\$\\{(?!secure::)' },
      { label: 'The listener to partners stays HTTPS on port 8082', has: '<http:listener-connection[^>]*port="8082"[^>]*protocol="HTTPS"', in: 'global.xml' },
      { label: 'The call to the System API stays on HTTPS port 8443', has: '<http:request-connection protocol="HTTPS"[^>]*port="8443"', in: 'global.xml' },
      SECURE_KEY,
      KEEP('partner-orders-flow'),
    ],
  },
  'p-fail-expired-cert': {
    after: 'Read the mails',
    app: 'payments-sapi',
    how: `${OPEN} The project payments-sapi is open. Read the TLS context of the bank connection in the global file and the trust store file named in config.yaml, then compare with what the mails say.`,
    brief: `Every payment to \`api.pay.northbank.lab\` fails with PKIX path building failed since the bank changed its server certificate. A teammate switched the trust store to insecure to make the calls pass.\n\nChange the project so that the connection trusts the new chain of the bank \`bank-2026.jks\` and validates certificates again. The password of the trust store is a secure property read with the key \`mule.key\`.${LAYOUT}`,
    ...project({
      main: CERT_MAIN,
      glob: CERT_GLOBAL,
      globFixed: CERT_GLOBAL_FIXED,
      yaml: `http:\n  port: "8081"\ntls:\n  truststore: bank-2025.jks\ntls.truststore.password: "Trust-Lab-2025"\n`,
      yamlFixed: `http:\n  port: "8081"\ntls:\n  truststore: bank-2026.jks\ntls.truststore.password: "${ENC}"\n`,
    }),
    checks: [
      { label: 'The trust store is the file with the new chain', has: 'truststore: bank-2026\\.jks', in: 'config.yaml' },
      { label: 'Certificate validation is on', not: 'insecure="true"', in: 'global.xml' },
      { label: 'The trust store password is a secure placeholder', has: '<tls:trust-store[^>]*password="\\$\\{secure::tls\\.truststore\\.password\\}"', in: 'global.xml' },
      { label: 'The path of the trust store still comes from a property', has: '<tls:trust-store[^>]*path="\\$\\{tls\\.truststore\\}"', in: 'global.xml' },
      { label: 'No plain password stays in config.yaml', not: 'tls\\.truststore\\.password: "(?!!\\[)', in: 'config.yaml' },
      { label: 'The connection still goes to the bank over HTTPS on port 443', has: '<http:request-connection protocol="HTTPS" host="api\\.pay\\.northbank\\.lab" port="443"', in: 'global.xml' },
      { label: 'The payment is still posted to the v2 path of the bank', has: '<http:request method="POST" config-ref="Bank_Config" path="/v2/payments"', in: 'payments-sapi.xml' },
      SECURE_KEY,
      KEEP('send-payment-flow'),
    ],
  },
  'p-fail-sas-expired': {
    after: 'Find the new token',
    app: 'document-archive',
    how: `${OPEN} The project document-archive is open. Read how archive-flow gets the SAS token and where config.yaml keeps it.`,
    brief: `The upload of \`archive-flow\` to the Azure Blob container fails with 403 AuthenticationFailed since the SAS token expired. The new token is in the mail of the storage team.\n\nChange the project so that the token is no longer plain text in the files: the flow reads it as a secure property, with the key given at deploy time as \`mule.key\`, and config.yaml holds only the encrypted value.${LAYOUT}`,
    ...project({
      main: SAS_MAIN,
      mainFixed: SAS_MAIN.replace('value="${blob.sas}"', 'value="${secure::blob.sas}"'),
      glob: GLOB(SAS_CFG),
      globFixed: GLOB(SECP, SAS_CFG),
      yaml: SAS_YAML('sv=2025-01-05&se=2026-11-03T00%3A00%3A00Z&sp=cw&sig=FAKE-OLD-SIGNATURE'),
      yamlFixed: SAS_YAML(ENC),
    }),
    checks: [
      { label: 'The flow reads the token as a secure property', has: '\\$\\{secure::blob\\.sas\\}' },
      { label: 'The upload still goes through the Blob configuration', has: 'config-ref="Blob_Config"' },
      { label: 'No plain placeholder reads the token', not: '\\$\\{blob\\.sas\\}' },
      { label: 'A secure properties configuration reads its key from mule.key', has: '<secure-properties:config[^>]*key="\\$\\{mule\\.key\\}"', in: 'global.xml' },
      { label: 'config.yaml holds the token only encrypted', has: 'sas: "!\\[', not: 'sig=', in: 'config.yaml' },
      { label: 'The container still comes from the property blob.container', has: "p\\('blob\\.container'\\)" },
      { label: 'The Blob connection still reads the account from a property', has: 'host="\\$\\{blob\\.account\\}\\.blob\\.core\\.windows\\.net"', in: 'global.xml' },
      { label: 'The archive still runs at one o\'clock at night', has: 'cron expression="0 0 1 \\* \\* \\?"' },
      KEEP('archive-flow'),
    ],
  },
  'p-fail-smtp-auth': {
    after: 'Find the new password',
    app: 'sales-summary-mail',
    how: `${OPEN} The project sales-summary-mail is open. Read the SMTP connection in the global file and the file config.yaml that holds its values.`,
    brief: `The daily summary of \`sales-summary-flow\` fails with EMAIL:SEND and 535 5.7.8 since the mail server accepts only app passwords. The host and the port 587 are right.\n\nChange the project so that the SMTP password is no longer plain text in the files: the connection reads it as a secure property, with the key given at deploy time as \`mule.key\`, and config.yaml holds only the encrypted value. Host, port and user stay as they are.${LAYOUT}`,
    ...project({
      main: SMTP_MAIN,
      glob: GLOB(SMTP_CFG('${smtp.password}')),
      globFixed: GLOB(SECP, SMTP_CFG('${secure::smtp.password}')),
      yaml: SMTP_YAML('Sales-Old-0926'),
      yamlFixed: SMTP_YAML(ENC),
    }),
    checks: [
      { label: 'The connection reads the password as a secure property', has: '<email:smtp-connection[^>]*password="\\$\\{secure::smtp\\.password\\}"', in: 'global.xml' },
      { label: 'A secure properties configuration reads its key from mule.key', has: '<secure-properties:config[^>]*key="\\$\\{mule\\.key\\}"', in: 'global.xml' },
      { label: 'config.yaml holds the password only encrypted', has: 'password: "!\\[', in: 'config.yaml' },
      { label: 'The port stays 587', has: 'port: "587"', in: 'config.yaml' },
      { label: 'The connection still reads host and port from properties', has: '<email:smtp-connection host="\\$\\{smtp\\.host\\}" port="\\$\\{smtp\\.port\\}"', in: 'global.xml' },
      { label: 'The mail still goes out through Mail_Config from the SMTP user', has: '<email:send config-ref="Mail_Config" fromAddress="\\$\\{smtp\\.user\\}"' },
      { label: 'The summary still runs at half past six', has: 'cron expression="0 30 6 \\* \\* \\?"' },
      KEEP('sales-summary-flow'),
    ],
  },
  'p-fail-jwt-key-rotation': {
    after: 'Find what changed at 07:00',
    app: 'delivery-api',
    how: `${OPEN} The project delivery-api is open. Read the JWT properties in config.yaml: where the application gets the key that checks the signature of the token.`,
    brief: `Every token of the Driver App is rejected with 401 since the identity provider rotated its signing key, because the application checks signatures with one public key copied into the configuration.\n\nChange config.yaml so that the application reads the keys from the key set of the provider, \`https://idp.brightmart.lab/.well-known/jwks.json\`, and keeps them in a cache for some minutes, so the next rotation needs no change. The copied key must not stay in the file.${LAYOUT}`,
    ...project({
      main: JWT_MAIN,
      glob: GLOB(LISTENER('Deliveries_Listener')),
      yaml: JWT_YAML('  keyOrigin: Text\n  key: "-----BEGIN PUBLIC KEY----- FAKE-OLD-KEY -----END PUBLIC KEY-----"\n  jwksUrl: ""\n  jwksTtl: "60"\n'),
      yamlFixed: JWT_YAML('  keyOrigin: JWKS\n  jwksUrl: https://idp.brightmart.lab/.well-known/jwks.json\n  jwksTtl: "60"\n'),
    }),
    checks: [
      { label: 'The key origin is the JWKS URL', has: 'keyOrigin: JWKS', in: 'config.yaml' },
      { label: 'The key set URL is the one of the provider', has: 'jwksUrl: "?https://idp\\.brightmart\\.lab/\\.well-known/jwks\\.json', in: 'config.yaml' },
      { label: 'The keys are cached for a time', has: 'jwksTtl: "?[1-9]', in: 'config.yaml' },
      { label: 'No public key is pasted in the file', not: 'BEGIN PUBLIC KEY|keyOrigin: Text', in: 'config.yaml' },
      { label: 'The signing method stays RSA', has: 'signingMethod: RSA', in: 'config.yaml' },
      { label: 'The flow still reads the key origin from a property', has: "p\\('jwt\\.keyOrigin'\\)" },
      { label: 'The listener of the deliveries stays on its path', has: '<http:listener config-ref="Deliveries_Listener" path="/deliveries"' },
      KEEP('deliveries-flow'),
    ],
  },
  'p-ver-semver-bump': {
    after: 'Read the version history',
    app: 'orders-sapi',
    how: `${OPEN} The project orders-sapi is open. Read the version of the application in pom.xml and the API version in config.yaml and the autodiscovery of the main file.`,
    brief: `The next release of \`orders-sapi\` adds one optional field \`channel\` to the order. Callers that do not know the field ignore it, so nobody has to change. The project is now prepared as if the release broke the contract.\n\nChange the project so that its version follows the semantic version rules for this change, from the last release 1.2.3, and the API version and the autodiscovery keep serving v1.${LAYOUT_POM}`,
    ...project({
      main: MAIN_FLOW('orders-sapi'),
      glob: GLOB(LISTENER('HTTP_Listener_config')),
      yaml: API_YAML('v2'),
      yamlFixed: API_YAML('v1'),
      pom: POM('orders-sapi', '2.0.0'),
      pomFixed: POM('orders-sapi', '1.3.0'),
    }),
    checks: [
      { label: 'The version of the application is the next minor version', has: '<version>1\\.3\\.0</version>', in: 'pom.xml' },
      { label: 'The application is not numbered as a major release', not: '<version>2\\.', in: 'pom.xml' },
      { label: 'The API version stays v1', has: 'version: "?v1"?', not: 'v2', in: 'config.yaml' },
      { label: 'API Autodiscovery still reads the API ID from a property', has: '<api-gateway:autodiscovery[^>]*apiId="\\$\\{api\\.id\\}"' },
      { label: 'The artifact stays orders-sapi', has: '<artifactId>orders-sapi</artifactId>', in: 'pom.xml' },
      { label: 'The API ID stays in config.yaml', has: 'id: "19500311"', in: 'config.yaml' },
      { label: 'The listener still serves the API below /api', has: '<http:listener config-ref="HTTP_Listener_config" path="/api/\\*"' },
      KEEP('orders-sapi-main'),
    ],
  },
  'p-ver-app-rollback': {
    after: 'Find the release',
    app: 'orders-sapi',
    how: `${OPEN} The project orders-sapi is open at release 1.4.1. Read the flow that returns an order, the version in pom.xml and the API version in config.yaml, then compare with the ERROR block of the log.`,
    brief: `Since release 1.4.1 of \`orders-sapi\`, the order with several lines fails with Cannot coerce Array to Object, and the order with one line works. The RAML did not change.\n\nChange the project so that it is release 1.4.2 of the application, the mapping returns every line of the order whether the query gives one line or many, and the API version stays v1 for all consumers.${LAYOUT_POM}`,
    ...project({
      main: ROLL_MAIN,
      mainFixed: ROLL_MAIN_FIXED,
      glob: GLOB(SECP, LISTENER('HTTP_Listener_config'), ROLL_DB),
      yaml: ROLL_YAML,
      pom: POM('orders-sapi', '1.4.1'),
      pomFixed: POM('orders-sapi', '1.4.2'),
    }),
    checks: [
      { label: 'The application is release 1.4.2', has: '<version>1\\.4\\.2</version>', in: 'pom.xml' },
      { label: 'The mapping reads one line or many', has: 'flatten\\([^)]*payload\\.lines\\.\\*?line|payload\\.lines\\.line\\s+(is\\s+Array|match)' },
      { label: 'The mapping does not treat the lines as one object', not: 'line: payload\\.lines\\.line' },
      { label: 'The API version stays v1', has: 'version: "?v1"?', not: 'v2', in: 'config.yaml' },
      { label: 'The query still reads the lines of the order by its id', has: 'WHERE l\\.order_id = :id' },
      { label: 'The query still runs on Orders_DB_Config', has: '<db:select config-ref="Orders_DB_Config"' },
      { label: 'The database password stays a secure placeholder', has: 'password="\\$\\{secure::db\\.password\\}"', in: 'global.xml' },
      KEEP('get-order-flow'),
    ],
  },
  'p-ver-deprecate-retire': {
    after: 'Give Returns API a contract on v2',
    app: 'returns-papi',
    how: `${OPEN} The project returns-papi is open at release 1.2.0. Read which Customers API it calls in config.yaml and which field of the answer its mapping reads.`,
    brief: `The Customers team will retire v1 of the Customers System API. \`returns-papi\` still calls v1, where the e-mail field is \`email\`. In v2 the field is called \`contactEmail\`.\n\nChange the project so that it calls \`customers-sapi-v2\` and reads the new field, and give it the next minor version of the application, 1.3.0. Nothing may read the v1 address or the old field.${LAYOUT_POM}`,
    ...project({
      main: RET_MAIN,
      mainFixed: RET_MAIN_FIXED,
      glob: GLOB(LISTENER('HTTP_Listener_config'), RET_CFG),
      yaml: 'http:\n  port: "8081"\ncustomers:\n  url: http://customers-sapi.internal.brightmart.lab/api\n',
      yamlFixed: 'http:\n  port: "8081"\ncustomers:\n  url: http://customers-sapi-v2.internal.brightmart.lab/api\n',
      pom: POM('returns-papi', '1.2.0'),
      pomFixed: POM('returns-papi', '1.3.0'),
    }),
    checks: [
      { label: 'The Customers URL is the v2 application', has: 'url: http://customers-sapi-v2\\.', in: 'config.yaml' },
      { label: 'No address of v1 is left', not: 'customers-sapi\\.internal', in: 'config.yaml' },
      { label: 'The address is still read from a property', has: 'url="\\$\\{customers\\.url\\}"', in: 'global.xml' },
      { label: 'The mapping reads the field of v2', has: 'payload\\.contactEmail', not: 'payload\\.email\\b' },
      { label: 'The application is release 1.3.0', has: '<version>1\\.3\\.0</version>', in: 'pom.xml' },
      { label: 'The artifact stays returns-papi', has: '<artifactId>returns-papi</artifactId>', in: 'pom.xml' },
      { label: 'The customer is still read by its id', has: "path=\"#\\['/customers/' \\+\\+ vars\\.customerId\\]\"" },
      KEEP('return-contact-flow'),
    ],
  },
  'p-ver-dependency-impact': {
    after: 'Check the contracts of v1',
    app: 'order-fulfilment-papi',
    how: `${OPEN} The project order-fulfilment-papi is open at release 1.0.1. Read which Inventory API it calls in config.yaml and what its mapping reads from the answer.`,
    brief: `The Inventory System API v2 replaces the field \`available\` with a list \`warehouses\`, each with its own \`available\`. \`order-fulfilment-papi\` must move to v2 without changing what its own consumers get: one \`available\` number for the SKU.\n\nChange the project so that it calls the v2 application \`inventory-sapi-v2\`, adds up the stock of all warehouses, and is released as 1.1.0, a new minor version because its own contract does not change.${LAYOUT_POM}`,
    ...project({
      main: INV_MAIN,
      mainFixed: INV_MAIN_FIXED,
      glob: GLOB(LISTENER('HTTP_Listener_config'), INV_CFG),
      yaml: 'http:\n  port: "8081"\ninventory:\n  url: http://inventory-sapi.internal.brightmart.lab/api\n',
      yamlFixed: 'http:\n  port: "8081"\ninventory:\n  url: http://inventory-sapi-v2.internal.brightmart.lab/api\n',
      pom: POM('order-fulfilment-papi', '1.0.1'),
      pomFixed: POM('order-fulfilment-papi', '1.1.0'),
    }),
    checks: [
      { label: 'The Inventory URL is the v2 application', has: 'url: http://inventory-sapi-v2\\.', in: 'config.yaml' },
      { label: 'The address is still read from a property', has: 'url="\\$\\{inventory\\.url\\}"', in: 'global.xml' },
      { label: 'The mapping adds up the stock of the warehouses', has: 'sum\\([^;}]{0,40}warehouses[^;}]{0,60}available|warehouses[^;}]{0,60}sumBy' },
      { label: 'The mapping no longer reads the field of v1', not: 'available: payload\\.available' },
      { label: 'The application is release 1.1.0', has: '<version>1\\.1\\.0</version>', in: 'pom.xml' },
      { label: 'The artifact stays order-fulfilment-papi', has: '<artifactId>order-fulfilment-papi</artifactId>', in: 'pom.xml' },
      { label: 'The stock is still read by SKU', has: "path=\"#\\['/stock/' \\+\\+ attributes\\.uriParams\\.sku\\]\"" },
      KEEP('check-stock-flow'),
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

const failed = (type) => ({ status: 500, logHas: type })
const orderOf = (id) => call(`Read order ${id}`, 'GET', `/orders/${id}`)
const logged = { status: 200, logHas: 'Request received' }
const LINES = { order_lines: { key: 'line_id', rows: [{ line_id: 1, order_id: 'ORD-5001', sku: 'H-100', qty: 2 }, { line_id: 2, order_id: 'ORD-5001', sku: 'H-210', qty: 1 }, { line_id: 3, order_id: 'ORD-5002', sku: 'H-100', qty: 4 }] } }

const RUN = {
  'p-sec-mtls': world(
    { http: [http('GET', '/orders/{id}', 200, { orderId: 'ORD-5001', status: 'SHIPPED' })] },
    [orderOf('ORD-5001'), orderOf('ORD-5002')],
    { status: 200, bodyHas: 'SHIPPED' },
    [['The System API ends the TLS handshake', patchHttp(refused('GET', '/orders/{id}')), failed('HTTP:CONNECTIVITY')]],
  ),
  'p-fail-expired-cert': world(
    { http: [http('POST', '/v2/payments', 201, { paymentId: 'PAY-9001', status: 'ACCEPTED' })] },
    [call('Send a payment', 'POST', '/payments', { orderId: 'ORD-5001', amount: 240 }), call('Send a second payment', 'POST', '/payments', { orderId: 'ORD-5002', amount: 90 })],
    { status: 200, bodyHas: 'ACCEPTED' },
    [['The certificate of the bank is not trusted', patchHttp(refused('POST', '/v2/payments')), failed('HTTP:CONNECTIVITY')]],
  ),
  'p-fail-sas-expired': world(
    { http: [http('PUT', '/invoices/{name}', 201)] },
    [job('Run the night archive', 'archive-flow'), job('Run the archive again', 'archive-flow')],
    { logHas: 'Invoices archived' },
    [['The SAS token has expired', patchHttp(http('PUT', '/invoices/{name}', 403, { error: 'AuthenticationFailed' })), { logHas: 'HTTP:FORBIDDEN' }]],
    { 'secure::blob.sas': 'sv=2025-01-05&se=2027-11-03&sp=cw&sig=FAKE-NEW-SIGNATURE' },
  ),
  'p-fail-smtp-auth': world(
    {},
    [job('Send the summary', 'sales-summary-flow'), job('Send it again', 'sales-summary-flow')],
    { logHas: 'Summary sent' },
    [['The mail server rejects the password', { systems: { email: { fault: 'AUTHENTICATION' } } }, { logHas: 'EMAIL:CONNECTIVITY' }]],
    { 'secure::smtp.password': 'fake-app-password' },
  ),
  // the flow logs where it takes the key from: Text with the fault, JWKS after the fix
  'p-fail-jwt-key-rotation': world(
    {},
    [call('The Driver App asks for deliveries', 'GET', '/deliveries'), call('Ask again', 'GET', '/deliveries')],
    { status: 200, logHas: 'key origin JWKS' },
    [['The provider has rotated its signing key', {}, { status: 200, logHas: 'key origin JWKS' }]],
  ),
  'p-ver-semver-bump': world({}, [call('Read the orders', 'GET', '/api/orders'), call('Read one order', 'GET', '/api/orders/ORD-5001')], logged, [['A caller of release 1.2.3 calls the new release', {}, logged]]),
  'p-ver-app-rollback': world(
    { db: { tables: LINES } },
    [orderOf('ORD-5001'), orderOf('ORD-5002')],
    [{ status: 200, bodyHas: 'H-100.*H-210' }, { status: 200, bodyHas: '"lines":\\[\\{"sku":"H-100","qty":4\\}\\]' }],
    [['The database is down', { systems: { db: { fault: 'CONNECTIVITY' } } }, failed('DB:CONNECTIVITY')]],
    { 'secure::db.password': 'fake-db-password' },
  ),
  // v1 is retired: the answer has only the field of v2
  'p-ver-deprecate-retire': world(
    { http: [http('GET', '/customers/{id}', 200, { customerId: 'C-1001', contactEmail: 'sam@brightmart.example' })] },
    [call('Contact for a return', 'GET', '/returns/RET-2001', null, { customerId: 'C-1001' }), call('Contact for another return', 'GET', '/returns/RET-2002', null, { customerId: 'C-1001' })],
    { status: 200, bodyHas: 'sam@brightmart' },
    [['There is no such customer', patchHttp(http('GET', '/customers/{id}', 404)), failed('HTTP:NOT_FOUND')]],
  ),
  // v2 answers with a list of warehouses
  'p-ver-dependency-impact': world(
    { http: [http('GET', '/stock/{sku}', 200, { warehouses: [{ id: 'LEEDS', available: 7 }, { id: 'YORK', available: 5 }] })] },
    [call('Stock of SKU-1001', 'GET', '/fulfil/SKU-1001'), call('Stock of SKU-1002', 'GET', '/fulfil/SKU-1002')],
    { status: 200, bodyHas: '"available":12' },
    [['The Inventory API answers 503', patchHttp(http('GET', '/stock/{sku}', 503)), failed('HTTP:SERVICE_UNAVAILABLE')]],
  ),
}
for (const [id, extra] of Object.entries(RUN)) Object.assign(FIX[id], extra)
