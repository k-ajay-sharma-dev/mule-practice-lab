// Studio fix tasks where the fault is in a file of the project (config.yaml, log4j2.xml, pom.xml) more than in a flow.
// See studio-fix.js for the shape of an entry.

const YAML = 'src/main/resources/config.yaml'
const POM = (artifact, version) => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${artifact}</artifactId>\n  <version>${version}</version>\n  <packaging>mule-application</packaging>\n</project>\n`
const OPEN = 'Open Anypoint Studio from the console menu, under Lab tools.'

// p-sec-mtls
const MTLS_BROKEN = `<http:listener-config name="Partner_Listener">
  <http:listener-connection host="0.0.0.0" port="8082" protocol="HTTPS">
    <tls:context>
      <tls:key-store type="jks" path="\${tls.keystore}" password="\${secure::tls.keystore.password}" keyPassword="\${secure::tls.keystore.password}"/>
      <tls:trust-store type="jks" path="\${tls.truststore}" password="\${secure::tls.truststore.password}"/>
    </tls:context>
  </http:listener-connection>
</http:listener-config>

<http:request-config name="Orders_SAPI_Config">
  <http:request-connection protocol="HTTPS" host="\${sapi.host}" port="8443">
    <tls:context>
      <tls:trust-store type="jks" path="\${sapi.tls.truststore}" password="\${secure::sapi.tls.truststore.password}"/>
    </tls:context>
  </http:request-connection>
</http:request-config>

<flow name="partner-orders-flow">
  <http:listener config-ref="Partner_Listener" path="/orders/{id}"/>
  <http:request method="GET" config-ref="Orders_SAPI_Config" path="#['/orders/' ++ attributes.uriParams.id]"/>
</flow>`
const MTLS_FIXED = MTLS_BROKEN.replace(
  '      <tls:trust-store type="jks" path="${sapi.tls.truststore}"',
  '      <tls:key-store type="jks" path="${sapi.tls.keystore}" alias="${sapi.tls.keyAlias}" password="${secure::sapi.tls.keystore.password}" keyPassword="${secure::sapi.tls.keystore.password}"/>\n      <tls:trust-store type="jks" path="${sapi.tls.truststore}"',
)
const MTLS_YAML = (trust, client) => `tls:\n  keystore: orders-papi-server.jks\n  truststore: ${trust}\nsapi:\n  host: b2b-orders-sapi.internal.brightmart.lab\n  tls:\n    truststore: internal-ca.jks\n${client}`

// p-fail-expired-cert
const CERT_BROKEN = `<secure-properties:config name="Secure_Props" file="config.yaml" key="\${mule.key}"/>

<http:request-config name="Bank_Config">
  <http:request-connection protocol="HTTPS" host="api.pay.northbank.lab" port="443">
    <tls:context>
      <tls:trust-store type="jks" path="\${tls.truststore}" password="\${tls.truststore.password}" insecure="true"/>
    </tls:context>
  </http:request-connection>
</http:request-config>

<flow name="send-payment-flow">
  <http:listener config-ref="Payments_Listener" path="/payments"/>
  <http:request method="POST" config-ref="Bank_Config" path="/v2/payments"/>
</flow>`
const CERT_FIXED = CERT_BROKEN.replace(' password="${tls.truststore.password}" insecure="true"', ' password="${secure::tls.truststore.password}"')

// p-fail-sas-expired
const SAS_BROKEN = `<http:request-config name="Blob_Config">
  <http:request-connection protocol="HTTPS" host="\${blob.account}.blob.core.windows.net" port="443"/>
</http:request-config>

<flow name="archive-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 1 * * ?"/></scheduling-strategy></scheduler>
  <set-variable variableName="sas" value="\${blob.sas}"/>
  <http:request method="PUT" config-ref="Blob_Config" path="#['/' ++ p('blob.container') ++ '/' ++ vars.fileName]">
    <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
    <http:query-params>#[output application/java --- { sas: vars.sas }]</http:query-params>
  </http:request>
</flow>`
const SAS_FIXED = SAS_BROKEN.replace('value="${blob.sas}"', 'value="${secure::blob.sas}"').replace('<http:request-config', '<secure-properties:config name="Secure_Props" file="config.yaml" key="${mule.key}"/>\n\n<http:request-config')

// p-fail-smtp-auth
const SMTP_BROKEN = `<email:smtp-config name="Mail_Config">
  <email:smtp-connection host="\${smtp.host}" port="\${smtp.port}" user="\${smtp.user}" password="\${smtp.password}"/>
</email:smtp-config>

<flow name="sales-summary-flow">
  <scheduler><scheduling-strategy><cron expression="0 30 6 * * ?"/></scheduling-strategy></scheduler>
  <email:send config-ref="Mail_Config" fromAddress="\${smtp.user}" subject="Sales summary of yesterday">
    <email:to-addresses><email:to-address value="stores@brightmart.example"/></email:to-addresses>
  </email:send>
</flow>`
const SMTP_FIXED = SMTP_BROKEN.replace('password="${smtp.password}"', 'password="${secure::smtp.password}"').replace('<email:smtp-config', '<secure-properties:config name="Secure_Props" file="config.yaml" key="${mule.key}"/>\n\n<email:smtp-config')

// p-fail-jwt-key-rotation
const JWT_FLOW = `<flow name="deliveries-flow">
  <http:listener config-ref="Deliveries_Listener" path="/deliveries"/>
  <logger level="INFO" message="#['Token check, key origin ' ++ p('jwt.keyOrigin')]"/>
</flow>`
const JWT_YAML = (body) => `jwt:\n  signingMethod: RSA\n  keyLength: "256"\n${body}`

// versioning labs
const MAIN_FLOW = (app) => `<api-gateway:autodiscovery apiId="\${api.id}" flowRef="${app}-main"/>

<flow name="${app}-main">
  <http:listener config-ref="HTTP_Listener_config" path="/api/*"/>
  <logger level="INFO" message="Request received"/>
</flow>`

// p-ver-app-rollback
const ROLL_BROKEN = `<flow name="get-order-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/orders/{id}"/>
  <db:select config-ref="Orders_DB_Config">
    <db:sql>SELECT l.sku, l.qty FROM order_lines l WHERE l.order_id = :id</db:sql>
    <db:input-parameters>#[{ id: attributes.uriParams.id }]</db:input-parameters>
  </db:select>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ orderId: attributes.uriParams.id, line: payload.lines.line }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
</flow>`
const ROLL_FIXED = ROLL_BROKEN.replace('line: payload.lines.line', 'lines: flatten([payload.lines.line])')

// p-ver-deprecate-retire
const RET_BROKEN = `<http:request-config name="Customers_Config">
  <http:request-connection url="\${customers.url}"/>
</http:request-config>

<flow name="return-contact-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/returns/{id}"/>
  <http:request method="GET" config-ref="Customers_Config" path="#['/customers/' ++ vars.customerId]"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ returnId: attributes.uriParams.id, notify: payload.email }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
</flow>`
const RET_FIXED = RET_BROKEN.replace('payload.email', 'payload.contactEmail')

// p-ver-dependency-impact
const INV_BROKEN = `<http:request-config name="Inventory_Config">
  <http:request-connection url="\${inventory.url}"/>
</http:request-config>

<flow name="check-stock-flow">
  <http:listener config-ref="HTTP_Listener_config" path="/fulfil/{sku}"/>
  <http:request method="GET" config-ref="Inventory_Config" path="#['/stock/' ++ attributes.uriParams.sku]"/>
  <ee:transform>
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ sku: attributes.uriParams.sku, available: payload.available }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
</flow>`
const INV_FIXED = INV_BROKEN.replace('available: payload.available', 'available: sum(payload.warehouses map $.available)')

export const FIX = {
  'p-sec-mtls': {
    after: 'Read the mails',
    app: 'b2b-orders-papi',
    how: `${OPEN} The project b2b-orders-papi is open, and the Task tab says what the partner side and the System API side must present. Read the TLS contexts of the listener and of the request configuration in Configuration XML, and the stores they name in config.yaml.`,
    brief: 'Calls of Bayline Logistics end during the TLS handshake with PKIX path building failed, while Coastal Grocers works. The platform standard also says the hop from `b2b-orders-papi` to `b2b-orders-sapi` must be mutual TLS.\n\nChange the project so that the listener trusts the partner CAs of 2026, and the request configuration to the System API presents the client key `orders-papi-client` from its own key store. The passwords stay secure properties.',
    xml: MTLS_BROKEN,
    fixed: MTLS_FIXED,
    files: { [YAML]: MTLS_YAML('partners-2025.jks', '') },
    fixedFiles: { [YAML]: MTLS_YAML('partners-2026.jks', '    keystore: orders-papi-client.jks\n    keyAlias: orders-papi-client\n') },
    checks: [
      { label: 'The listener trusts the partner store of 2026', has: 'truststore: partners-2026\\.jks', in: 'config.yaml' },
      { label: 'The old partner store is no longer used', not: 'partners-2025', in: 'config.yaml' },
      { label: 'The request configuration to the System API has a key store', has: '<http:request-connection[^>]*host="\\$\\{sapi\\.host\\}"[\\s\\S]*<tls:key-store[^>]*path="\\$\\{sapi\\.tls\\.keystore\\}"[^>]*alias="\\$\\{sapi\\.tls\\.keyAlias\\}"' },
      { label: 'The client key is orders-papi-client, not the retired key', has: 'keyAlias: orders-papi-client(?!-)', in: 'config.yaml' },
      { label: 'The passwords of the stores stay secure placeholders', not: 'password="\\$\\{(?!secure::)' },
    ],
  },
  'p-fail-expired-cert': {
    after: 'Read the mails',
    app: 'payments-sapi',
    how: `${OPEN} The project payments-sapi is open. Read the TLS context of the bank connection in Configuration XML and the trust store file named in config.yaml, then compare with what the mails say.`,
    brief: 'Every payment to `api.pay.northbank.lab` fails with PKIX path building failed since the bank changed its server certificate. A teammate switched the trust store to insecure to make the calls pass.\n\nChange the project so that the connection trusts the new chain of the bank `bank-2026.jks` and validates certificates again. The password of the trust store is a secure property read with the key `mule.key`.',
    xml: CERT_BROKEN,
    fixed: CERT_FIXED,
    files: { [YAML]: 'tls:\n  truststore: bank-2025.jks\n  truststorePassword: "Trust-Lab-2025"\n' },
    fixedFiles: { [YAML]: 'tls:\n  truststore: bank-2026.jks\n  truststorePassword: "![FAKE-ENCRYPTED-VALUE]"\n' },
    checks: [
      { label: 'The trust store is the file with the new chain', has: 'truststore: bank-2026\\.jks', in: 'config.yaml' },
      { label: 'Certificate validation is on', not: 'insecure="true"' },
      { label: 'The trust store password is a secure placeholder', has: '<tls:trust-store[^>]*password="\\$\\{secure::tls\\.truststore\\.password\\}"' },
      { label: 'The path of the trust store still comes from a property', has: '<tls:trust-store[^>]*path="\\$\\{tls\\.truststore\\}"' },
      { label: 'No plain password stays in config.yaml', not: 'truststorePassword: "(?!!\\[)', in: 'config.yaml' },
    ],
  },
  'p-fail-sas-expired': {
    after: 'Find the new token',
    app: 'document-archive',
    how: `${OPEN} The project document-archive is open. Read how archive-flow gets the SAS token and where config.yaml keeps it.`,
    brief: 'The upload of `archive-flow` to the Azure Blob container fails with 403 AuthenticationFailed since the SAS token expired. The new token is in the mail of the storage team.\n\nChange the project so that the token is no longer plain text in the files: the flow reads it as a secure property, with the key given at deploy time as `mule.key`, and config.yaml holds only the encrypted value.',
    xml: SAS_BROKEN,
    fixed: SAS_FIXED,
    files: { [YAML]: 'blob:\n  account: brightmartarchive\n  container: invoices\n  sas: "sv=2025-01-05&se=2026-11-03T00%3A00%3A00Z&sp=cw&sig=FAKE-OLD-SIGNATURE"\n' },
    fixedFiles: { [YAML]: 'blob:\n  account: brightmartarchive\n  container: invoices\n  sas: "![FAKE-ENCRYPTED-VALUE]"\n' },
    checks: [
      { label: 'The flow reads the token as a secure property', has: '\\$\\{secure::blob\\.sas\\}' },
      { label: 'The upload still goes through the Blob configuration', has: 'config-ref="Blob_Config"' },
      { label: 'No plain placeholder reads the token', not: '\\$\\{blob\\.sas\\}' },
      { label: 'A secure properties configuration reads its key from mule.key', has: '<secure-properties:config[^>]*key="\\$\\{mule\\.key\\}"' },
      { label: 'config.yaml holds the token only encrypted', has: 'sas: "!\\[', not: 'sig=', in: 'config.yaml' },
    ],
  },
  'p-fail-smtp-auth': {
    after: 'Find the new password',
    app: 'sales-summary-mail',
    how: `${OPEN} The project sales-summary-mail is open. Read the SMTP connection in Configuration XML and the file config.yaml that holds its values.`,
    brief: 'The daily summary of `sales-summary-flow` fails with EMAIL:SEND and 535 5.7.8 since the mail server accepts only app passwords. The host and the port 587 are right.\n\nChange the project so that the SMTP password is no longer plain text in the files: the connection reads it as a secure property, with the key given at deploy time as `mule.key`, and config.yaml holds only the encrypted value. Host, port and user stay as they are.',
    xml: SMTP_BROKEN,
    fixed: SMTP_FIXED,
    files: { [YAML]: 'smtp:\n  host: smtp.mail.brightmart.lab\n  port: "587"\n  user: sales-reports@brightmart.example\n  password: "Sales-Old-0926"\n' },
    fixedFiles: { [YAML]: 'smtp:\n  host: smtp.mail.brightmart.lab\n  port: "587"\n  user: sales-reports@brightmart.example\n  password: "![FAKE-ENCRYPTED-VALUE]"\n' },
    checks: [
      { label: 'The connection reads the password as a secure property', has: '<email:smtp-connection[^>]*password="\\$\\{secure::smtp\\.password\\}"' },
      { label: 'A secure properties configuration reads its key from mule.key', has: '<secure-properties:config[^>]*key="\\$\\{mule\\.key\\}"' },
      { label: 'config.yaml holds the password only encrypted', has: 'password: "!\\[', in: 'config.yaml' },
      { label: 'The port stays 587', has: 'port: "587"', in: 'config.yaml' },
    ],
  },
  'p-fail-jwt-key-rotation': {
    after: 'Find what changed at 07:00',
    app: 'delivery-api',
    how: `${OPEN} The project delivery-api is open. Read the JWT properties in config.yaml: where the application gets the key that checks the signature of the token.`,
    brief: 'Every token of the Driver App is rejected with 401 since the identity provider rotated its signing key, because the application checks signatures with one public key copied into the configuration.\n\nChange config.yaml so that the application reads the keys from the key set of the provider, `https://idp.brightmart.lab/.well-known/jwks.json`, and keeps them in a cache for some minutes, so the next rotation needs no change. The copied key must not stay in the file.',
    xml: JWT_FLOW,
    fixed: JWT_FLOW,
    files: { [YAML]: JWT_YAML('  keyOrigin: Text\n  key: "-----BEGIN PUBLIC KEY----- FAKE-OLD-KEY -----END PUBLIC KEY-----"\n  jwksUrl: ""\n  jwksTtl: "60"\n') },
    fixedFiles: { [YAML]: JWT_YAML('  keyOrigin: JWKS\n  jwksUrl: https://idp.brightmart.lab/.well-known/jwks.json\n  jwksTtl: "60"\n') },
    checks: [
      { label: 'The key origin is the JWKS URL', has: 'keyOrigin: JWKS', in: 'config.yaml' },
      { label: 'The key set URL is the one of the provider', has: 'jwksUrl: "?https://idp\\.brightmart\\.lab/\\.well-known/jwks\\.json', in: 'config.yaml' },
      { label: 'The keys are cached for a time', has: 'jwksTtl: "?[1-9]', in: 'config.yaml' },
      { label: 'No public key is pasted in the file', not: 'BEGIN PUBLIC KEY|keyOrigin: Text', in: 'config.yaml' },
    ],
  },
  'p-ver-semver-bump': {
    after: 'Read the version history',
    app: 'orders-sapi',
    how: `${OPEN} The project orders-sapi is open. Read the version of the application in pom.xml and the API version in config.yaml and the autodiscovery of the main file.`,
    brief: 'The next release of `orders-sapi` adds one optional field `channel` to the order. Callers that do not know the field ignore it, so nobody has to change. The project is now prepared as if the release broke the contract.\n\nChange the project so that its version follows the semantic version rules for this change, from the last release 1.2.3, and the API version and the autodiscovery keep serving v1.',
    xml: MAIN_FLOW('orders-sapi'),
    fixed: MAIN_FLOW('orders-sapi'),
    files: { 'pom.xml': POM('orders-sapi', '2.0.0'), [YAML]: 'api:\n  id: "19500311"\n  version: v2\n' },
    fixedFiles: { 'pom.xml': POM('orders-sapi', '1.3.0'), [YAML]: 'api:\n  id: "19500311"\n  version: v1\n' },
    checks: [
      { label: 'The version of the application is the next minor version', has: '<version>1\\.3\\.0</version>', in: 'pom.xml' },
      { label: 'The application is not numbered as a major release', not: '<version>2\\.', in: 'pom.xml' },
      { label: 'The API version stays v1', has: 'version: "?v1"?', not: 'v2', in: 'config.yaml' },
      { label: 'API Autodiscovery still reads the API ID from a property', has: '<api-gateway:autodiscovery[^>]*apiId="\\$\\{api\\.id\\}"' },
    ],
  },
  'p-ver-app-rollback': {
    after: 'Find the release',
    app: 'orders-sapi',
    how: `${OPEN} The project orders-sapi is open at release 1.4.1. Read the flow that returns an order, the version in pom.xml and the API version in config.yaml, then compare with the ERROR block of the log.`,
    brief: 'Since release 1.4.1 of `orders-sapi`, the order with several lines fails with Cannot coerce Array to Object, and the order with one line works. The RAML did not change.\n\nChange the project so that it is release 1.4.2 of the application, the mapping returns every line of the order whether the query gives one line or many, and the API version stays v1 for all consumers.',
    xml: ROLL_BROKEN,
    fixed: ROLL_FIXED,
    files: { 'pom.xml': POM('orders-sapi', '1.4.1'), [YAML]: 'api:\n  id: "19500311"\n  version: v1\n' },
    fixedFiles: { 'pom.xml': POM('orders-sapi', '1.4.2'), [YAML]: 'api:\n  id: "19500311"\n  version: v1\n' },
    checks: [
      { label: 'The application is release 1.4.2', has: '<version>1\\.4\\.2</version>', in: 'pom.xml' },
      { label: 'The mapping reads one line or many', has: 'flatten\\(\\[payload\\.lines\\.line\\]\\)' },
      { label: 'The mapping does not treat the lines as one object', not: 'line: payload\\.lines\\.line' },
      { label: 'The API version stays v1', has: 'version: "?v1"?', not: 'v2', in: 'config.yaml' },
    ],
  },
  'p-ver-deprecate-retire': {
    after: 'Give Returns API a contract on v2',
    app: 'returns-papi',
    how: `${OPEN} The project returns-papi is open at release 1.2.0. Read which Customers API it calls in config.yaml and which field of the answer its mapping reads.`,
    brief: 'The Customers team will retire v1 of the Customers System API. `returns-papi` still calls v1, where the e-mail field is `email`. In v2 the field is called `contactEmail`.\n\nChange the project so that it calls `customers-sapi-v2` and reads the new field, and give it the next minor version of the application, 1.3.0. Nothing may read the v1 address or the old field.',
    xml: RET_BROKEN,
    fixed: RET_FIXED,
    files: { 'pom.xml': POM('returns-papi', '1.2.0'), [YAML]: 'customers:\n  url: http://customers-sapi.internal.brightmart.lab/api\n' },
    fixedFiles: { 'pom.xml': POM('returns-papi', '1.3.0'), [YAML]: 'customers:\n  url: http://customers-sapi-v2.internal.brightmart.lab/api\n' },
    checks: [
      { label: 'The Customers URL is the v2 application', has: 'url: http://customers-sapi-v2\\.', in: 'config.yaml' },
      { label: 'No address of v1 is left', not: 'customers-sapi\\.internal', in: 'config.yaml' },
      { label: 'The address is still read from a property', has: 'url="\\$\\{customers\\.url\\}"' },
      { label: 'The mapping reads the field of v2', has: 'payload\\.contactEmail', not: 'payload\\.email\\b' },
      { label: 'The application is release 1.3.0', has: '<version>1\\.3\\.0</version>', in: 'pom.xml' },
    ],
  },
  'p-ver-dependency-impact': {
    after: 'Check the contracts of v1',
    app: 'order-fulfilment-papi',
    how: `${OPEN} The project order-fulfilment-papi is open at release 1.0.1. Read which Inventory API it calls in config.yaml and what its mapping reads from the answer.`,
    brief: 'The Inventory System API v2 replaces the field `available` with a list `warehouses`, each with its own `available`. `order-fulfilment-papi` must move to v2 without changing what its own consumers get: one `available` number for the SKU.\n\nChange the project so that it calls the v2 application `inventory-sapi-v2`, adds up the stock of all warehouses, and is released as 1.1.0, a new minor version because its own contract does not change.',
    xml: INV_BROKEN,
    fixed: INV_FIXED,
    files: { 'pom.xml': POM('order-fulfilment-papi', '1.0.1'), [YAML]: 'inventory:\n  url: http://inventory-sapi.internal.brightmart.lab/api\n' },
    fixedFiles: { 'pom.xml': POM('order-fulfilment-papi', '1.1.0'), [YAML]: 'inventory:\n  url: http://inventory-sapi-v2.internal.brightmart.lab/api\n' },
    checks: [
      { label: 'The Inventory URL is the v2 application', has: 'url: http://inventory-sapi-v2\\.', in: 'config.yaml' },
      { label: 'The address is still read from a property', has: 'url="\\$\\{inventory\\.url\\}"' },
      { label: 'The mapping adds up the stock of the warehouses', has: 'sum\\(payload\\.warehouses map \\$\\.available\\)' },
      { label: 'The mapping no longer reads the field of v1', not: 'available: payload\\.available' },
      { label: 'The application is release 1.1.0', has: '<version>1\\.1\\.0</version>', in: 'pom.xml' },
    ],
  },
}
