// More Studio fix tasks of the Platform Lab: security, Salesforce and Epic keys, Snowflake, Shopify and the API-led project.
// See studio-fix.js for the shape of an entry.

// ---------- p-sec-secrets ----------

const SECRETS_BROKEN = `<http:request-config name="Key_Vault_Config">
  <http:request-connection protocol="HTTPS" host="\${kv.name}.vault.azure.net">
    <http:authentication>
      <http:basic-authentication username="\${kv.client.id}" password="\${kv.client.secret}"/>
    </http:authentication>
  </http:request-connection>
</http:request-config>

<flow name="price-list-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <http:request config-ref="Key_Vault_Config" method="GET" path="#['/secrets/' ++ p('kv.secret.name') ++ '/' ++ p('kv.secret.version')]">
    <http:query-params>#[{ 'api-version': '7.4' }]</http:query-params>
  </http:request>
  <set-variable variableName="sftpPassword" value="#[payload.value]"/>
  <sftp:list config-ref="Supplier_SFTP_Config" directoryPath="/in"/>
  <logger level="INFO" message="Price lists on the server, loading them"/>
</flow>`

const SECRETS_FIXED = SECRETS_BROKEN.replace(
  '<http:request-config name="Key_Vault_Config">',
  `<secure-properties:config name="Secure_Properties_Config" file="secure.yaml" key="\${mule.key}"/>

<http:request-config name="Key_Vault_Config">`,
)
  .replace('password="${kv.client.secret}"', 'password="${secure::kv.client.secret}"')
  .replace(" ++ '/' ++ p('kv.secret.version')]", ']')

// ---------- p-sec-props-key ----------

const KEY_BROKEN = `<secure-properties:config name="Secure_Properties_Config" file="sandbox.yaml" key="BrightSbx2026Key"/>

<db:config name="Ledger_DB_Config">
  <db:generic-connection url="jdbc:postgresql://\${db.host}:5432/ledger" driverClassName="org.postgresql.Driver" user="ledger" password="\${secure::db.password}"/>
</db:config>

<http:request-config name="Bank_API_Config">
  <http:request-connection protocol="HTTPS" host="bank.brightmart.lab"/>
</http:request-config>

<flow name="payout-flow">
  <http:listener config-ref="Ledger_Listener_Config" path="/payouts"/>
  <logger level="INFO" message="Payout request received"/>
  <http:request config-ref="Bank_API_Config" method="POST" path="/payments">
    <http:headers>#[{ 'X-Api-Secret': p('secure::bank.api.secret') }]</http:headers>
  </http:request>
</flow>`

const KEY_FIXED = KEY_BROKEN.replace('file="sandbox.yaml" key="BrightSbx2026Key"', 'file="${mule.env}.yaml" key="${mule.key}"')

// ---------- p-sf-jwt-bearer ----------

const JWT_SF_BROKEN = `<http:request-config name="Salesforce_Token_Config">
  <http:request-connection protocol="HTTPS" host="login.salesforce.com"/>
</http:request-config>

<flow name="credit-check-sync">
  <scheduler><scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <ee:transform doc:name="Claims of the JWT">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  iss: p('salesforce.consumerKey'),
  sub: p('salesforce.principal'),
  aud: "https://test.salesforce.com",
  exp: (now() as Number {unit: "seconds"}) + 180
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Salesforce_Token_Config" method="POST" path="/services/oauth2/token"/>
  <logger level="INFO" message="Access token received, reading the accounts"/>
</flow>`

const JWT_SF_FIXED = JWT_SF_BROKEN.replace('aud: "https://test.salesforce.com"', "aud: p('salesforce.audienceUrl')")

// ---------- p-epic-jwt ----------

const JWT_EPIC_BROKEN = `<http:request-config name="Epic_Token_Config">
  <http:request-connection protocol="HTTPS" host="\${epic.tokenHost}"/>
</http:request-config>

<flow name="roster-refresh-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <ee:transform doc:name="Header and claims of the client assertion">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  header: { alg: p('epic.jwt.alg'), typ: "JWT", kid: "brightmart-epic-2026-05" },
  keyAlias: p('epic.jwt.keyAlias'),
  claims: {
    iss: p('epic.clientId'),
    sub: p('epic.clientId'),
    aud: p('epic.tokenUrl'),
    jti: uuid(),
    exp: (now() as Number {unit: "seconds"}) + p('epic.jwt.expSeconds') as Number
  }
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Epic_Token_Config" method="POST" path="/oauth2/token"/>
  <logger level="INFO" message="Access token received, reading the patients"/>
</flow>`

const JWT_EPIC_FIXED = JWT_EPIC_BROKEN.replace('kid: "brightmart-epic-2026-05"', "kid: p('epic.jwt.kid')")

// ---------- p-snowflake-load-history ----------

const SNOW_BROKEN = `<flow name="orders-nightly-copy-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <logger level="INFO" message="Loading the new orders file from the stage"/>
  <db:update config-ref="Snowflake_Config">
    <db:sql>COPY INTO BRIGHTMART_DW.RAW.ORDERS FROM @BRIGHTMART_DW.RAW.ORDERS_STAGE PATTERN = '.*orders_.*[.]csv' FORCE = TRUE</db:sql>
  </db:update>
  <logger level="INFO" message="Copy finished"/>
</flow>`

const SNOW_FIXED = SNOW_BROKEN.replace('PATTERN = \'.*orders_.*[.]csv\' FORCE = TRUE', "PATTERN = '.*orders_.*[.]csv' FORCE = FALSE")

// ---------- p-shopify-webhooks-removed ----------

const SHOP_BROKEN = `<flow name="shopify-webhook-flow">
  <http:listener config-ref="Sync_Listener_Config" path="/webhooks/orders"/>
  <logger level="INFO" message="#['Order of the webhook: $(payload.name)']"/>
  <http:request config-ref="Order_Hub_Config" method="POST" path="/orders"/>
</flow>

<flow name="reconcile-flow">
  <http:listener config-ref="Sync_Listener_Config" path="/reconcile"/>
  <http:request config-ref="Shopify_Admin_Config" method="GET" path="/admin/api/orders.json" target="shopOrders">
    <http:query-params>#[{ updated_at_min: (now() - |PT3H|) as String, limit: 250 }]</http:query-params>
  </http:request>
  <foreach collection="#[vars.shopOrders.orders]">
    <http:request config-ref="Order_Hub_Config" method="POST" path="/orders"/>
  </foreach>
  <logger level="INFO" message="Reconcile finished"/>
</flow>`

const SHOP_FIXED = SHOP_BROKEN.replace(
  `  <foreach collection="#[vars.shopOrders.orders]">
    <http:request config-ref="Order_Hub_Config" method="POST" path="/orders"/>
  </foreach>`,
  `  <foreach collection="#[vars.shopOrders.orders]">
    <try>
      <idempotent-message-validator idempotentStore="Synced_Orders_Store" valueExpression="#[payload.name]"/>
      <http:request config-ref="Order_Hub_Config" method="POST" path="/orders"/>
      <error-handler>
        <on-error-continue type="VALIDATION:DUPLICATE_MESSAGE">
          <logger level="DEBUG" message="Order already in the hub, skipped"/>
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>`,
)
  .replace('<flow name="shopify-webhook-flow">', '<os:object-store name="Synced_Orders_Store" persistent="true"/>\n\n<flow name="shopify-webhook-flow">')
  .concat(`

<flow name="reconcile-hourly-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="60" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <flow-ref name="reconcile-flow"/>
</flow>`)

// ---------- p-led-down ----------

const DOWN_BROKEN = `<flow name="get-order-status-flow">
  <http:listener config-ref="Papi_Listener_Config" path="/orders/{orderId}/status"/>
  <http:request config-ref="Orders_Sapi_Config" method="GET" path="#['/orders/' ++ attributes.uriParams.orderId]" target="order"/>
  <http:request config-ref="Customers_Sapi_Config" method="GET" path="#['/customers/' ++ vars.order.customerId]" target="customer"/>
  <ee:transform doc:name="Build the order status">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  orderId: vars.order.id,
  status: vars.order.status,
  customerName: vars.customer.name
}]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

const DOWN_FIXED = `<flow name="get-order-status-flow">
  <http:listener config-ref="Papi_Listener_Config" path="/orders/{orderId}/status">
    <http:response statusCode="#[vars.httpStatus default 200]"/>
  </http:listener>
  <try>
    <http:request config-ref="Orders_Sapi_Config" method="GET" path="#['/orders/' ++ attributes.uriParams.orderId]" target="order"/>
    <http:request config-ref="Customers_Sapi_Config" method="GET" path="#['/customers/' ++ vars.order.customerId]" target="customer"/>
    <ee:transform doc:name="Build the order status">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  orderId: vars.order.id,
  status: vars.order.status,
  customerName: vars.customer.name
}]]></ee:set-payload></ee:message>
    </ee:transform>
    <error-handler>
      <on-error-continue type="HTTP:SERVICE_UNAVAILABLE, HTTP:CONNECTIVITY, HTTP:TIMEOUT">
        <logger level="ERROR" message="The Customers API did not answer, the order status cannot be built"/>
        <set-variable variableName="httpStatus" value="503"/>
        <ee:transform doc:name="Clear message">
          <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ error: "SERVICE_UNAVAILABLE", message: "The customer service is not available now, try again in a few minutes" }]]></ee:set-payload></ee:message>
        </ee:transform>
      </on-error-continue>
    </error-handler>
  </try>
</flow>`

// ---------- p-led-trace ----------

const TRACE_BROKEN = `<flow name="get-order-status-flow">
  <http:listener config-ref="Papi_Listener_Config" path="/orders/{orderId}/status"/>
  <logger level="INFO" message="#['Status of order $(attributes.uriParams.orderId)']"/>
  <http:request config-ref="Orders_Sapi_Config" method="GET" path="#['/orders/' ++ attributes.uriParams.orderId]" target="order"/>
  <logger level="INFO" message="Called the Orders API"/>
  <http:request config-ref="Customers_Sapi_Config" method="GET" path="#['/customers/' ++ vars.order.customerId]" target="customer" sendCorrelationId="NEVER"/>
  <logger level="INFO" message="Called the Customers API"/>
  <http:request config-ref="Inventory_Sapi_Config" method="GET" path="#['/stock/' ++ vars.order.sku]" target="stock"/>
  <logger level="INFO" message="Called the Inventory API"/>
  <ee:transform doc:name="Build the order status">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ orderId: vars.order.id, status: vars.order.status, customerName: vars.customer.name, inStock: vars.stock.available > 0 }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

const TRACE_FIXED = TRACE_BROKEN.replace(' sendCorrelationId="NEVER"', '')
  .replace(`path="/orders/{orderId}/status"/>`, `path="/orders/{orderId}/status">
    <http:response>
      <http:headers>#[{ 'X-Correlation-ID': correlationId }]</http:headers>
    </http:response>
  </http:listener>`)
  .replace(`message="#['Status of order $(attributes.uriParams.orderId)']"`, `message="#['Status of order $(attributes.uriParams.orderId), correlation ID $(correlationId)']"`)
  .replace('message="Called the Orders API"', `message="#['Called the Orders API, correlation ID $(correlationId)']"`)
  .replace('message="Called the Customers API"', `message="#['Called the Customers API, correlation ID $(correlationId)']"`)
  .replace('message="Called the Inventory API"', `message="#['Called the Inventory API, correlation ID $(correlationId)']"`)

export const FIX = {
  'p-sec-secrets': {
    after: 'Why the old password',
    app: 'supplier-file-pull',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project supplier-file-pull is open, and the Task tab says what the flow must read from the vault and how it keeps its credential. Open the flow in Configuration XML and read the call to the vault and the connection of the vault.',
    brief: 'Since the rotation of the SFTP password, `price-list-flow` fails at the SFTP login with Auth fail, although the vault holds the new password. The flow reads the secret `sftp-password` from Azure Key Vault on each run.\n\nChange the project so that each run reads the current version of the secret, whatever its id, and so that the credential the app uses to reach the vault is no longer plain text in the files: it is read as a secure property, with the key given at deploy time as `mule.key`.',
    xml: SECRETS_BROKEN,
    fixed: SECRETS_FIXED,
    checks: [
      { label: 'The read of the secret does not name a version', not: 'kv\\.secret\\.version' },
      { label: 'The read still uses the name of the secret', has: "p\\('kv\\.secret\\.name'\\)" },
      { label: 'The client secret of the vault comes from a secure property', has: '\\$\\{secure::kv\\.client\\.secret\\}' },
      { label: 'No plain property holds the client secret', not: '\\$\\{kv\\.client\\.secret\\}' },
      { label: 'A secure properties configuration reads its key from mule.key', has: '<secure-properties:config[^>]*key="\\$\\{mule\\.key\\}"' },
    ],
  },
  'p-sec-props-key': {
    after: 'What the error means',
    app: 'payout-ledger-sapi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project payout-ledger-sapi is open, and the Task tab says which file and which key the secure properties of each environment use. Open the file in Configuration XML and read the secure properties configuration.',
    brief: 'The first deploy to Production fails at startup with BadPaddingException while decrypting `secure::db.password`. Sandbox runs fine with the same project.\n\nChange the secure properties configuration so that each environment reads its own file, named after `mule.env`, and decrypts it with the key it is deployed with, given as the property `mule.key`. A key must never be written in the project files. Keep the secure placeholders of the database and of the bank API.',
    xml: KEY_BROKEN,
    fixed: KEY_FIXED,
    checks: [
      { label: 'The file of the configuration follows the environment', has: '<secure-properties:config[^>]*file="\\$\\{mule\\.env\\}\\.yaml"' },
      { label: 'The key of the configuration is the property mule.key', has: '<secure-properties:config[^>]*key="\\$\\{mule\\.key\\}"' },
      { label: 'No key is written in the project', not: 'key="[A-Za-z0-9]{16}"' },
      { label: 'The database password is still a secure placeholder', has: '\\$\\{secure::db\\.password\\}' },
    ],
  },
  'p-sf-jwt-bearer': {
    after: 'How Salesforce checks the JWT',
    app: 'sf-credit-check-jwt',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project sf-credit-check-jwt is open, and the Task tab lists the claims of the JWT. Open the flow in Configuration XML and compare each claim with what Salesforce checks. The connected app, its certificate and its pre-authorized user stay in the Salesforce steps of the lab.',
    brief: 'Every run of `credit-check-sync` in Production fails while getting the access token, with `invalid_grant`. The flow was copied from the Sandbox and works there.\n\nChange the claims of the JWT so that the audience is read from the property `salesforce.audienceUrl`, as the issuer and the user are read from their properties, and so that no host of the Sandbox is written in the flow. The expiration stays short.',
    xml: JWT_SF_BROKEN,
    fixed: JWT_SF_FIXED,
    checks: [
      { label: 'The audience is read from salesforce.audienceUrl', has: "aud:\\s*p\\('salesforce\\.audienceUrl'\\)" },
      { label: 'The Sandbox login URL is not in the project', not: 'test\\.salesforce\\.com' },
      { label: 'The issuer is still the consumer key', has: "iss:\\s*p\\('salesforce\\.consumerKey'\\)" },
      { label: 'The subject is still the principal', has: "sub:\\s*p\\('salesforce\\.principal'\\)" },
    ],
  },
  'p-epic-jwt': {
    after: 'Why Epic refuses the JWT',
    app: 'bayview-care-roster-sapi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project bayview-care-roster-sapi is open, and the Task tab says what the header and the claims of the client assertion must hold. Open the flow in Configuration XML and read where each value of the header and of the key comes from.',
    brief: 'Since the rotation of the signing key every token request gets `invalid_client` from Epic. The security team gave the app a new key and a new alias, and the signature now comes from the new private key.\n\nChange the header of the client assertion so that the `kid` is read from the property `epic.jwt.kid`, like the alias of the key is read from its property, so that a rotation is a change of properties and not of the flow. The claims stay as they are: a new `jti` for each request and a short `exp`.',
    xml: JWT_EPIC_BROKEN,
    fixed: JWT_EPIC_FIXED,
    checks: [
      { label: 'The kid of the header is read from epic.jwt.kid', has: "kid:\\s*p\\('epic\\.jwt\\.kid'\\)" },
      { label: 'No key id is written in the flow', not: 'brightmart-epic-20\\d\\d-\\d\\d' },
      { label: 'The key alias is still a property', has: "p\\('epic\\.jwt\\.keyAlias'\\)" },
      { label: 'Each request gets a new jti', has: 'jti:\\s*uuid\\(\\)' },
    ],
  },
  'p-snowflake-load-history': {
    after: 'What FORCE did',
    app: 'orders-dw-nightly-copy',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project orders-dw-nightly-copy is open, and the Task tab says what a second run of the nightly load must do. Open the flow in Configuration XML and read the COPY statement as the warehouse reads it.',
    brief: 'The nightly COPY of `orders-nightly-copy-flow` loads every file of the stage again on each run, so the orders of the days before are doubled in ORDERS.\n\nChange the flow so that a run loads only the files that were not loaded before, and so that running it again loads nothing. Keep the COPY of the files `orders_*.csv` from `ORDERS_STAGE` into `ORDERS`. Do not clear the table or its load history to get there.',
    xml: SNOW_BROKEN,
    fixed: SNOW_FIXED,
    checks: [
      { label: 'The COPY does not force a reload of the files', not: 'FORCE\\s*=\\s*TRUE' },
      { label: 'The table and its load history are not cleared', not: 'TRUNCATE|CREATE\\s+OR\\s+REPLACE\\s+TABLE' },
      { label: 'The COPY still reads the stage into ORDERS', has: 'COPY INTO\\s+BRIGHTMART_DW\\.RAW\\.ORDERS\\s+FROM\\s+@BRIGHTMART_DW\\.RAW\\.ORDERS_STAGE' },
      { label: 'The files are still chosen by the pattern', has: 'PATTERN\\s*=' },
    ],
  },
  'p-shopify-webhooks-removed': {
    after: 'The weekend orders',
    app: 'brightmart-shp-orders-sync',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project brightmart-shp-orders-sync is open, and the Task tab says how a missed webhook must be caught. Open the file in Configuration XML and read what starts each of the two flows and what happens when an order is read twice.',
    brief: 'Shopify removed the webhook subscription over a weekend and the order hub lost every web order of those days. The webhook flow is the only thing that brings orders in on its own: `reconcile-flow` reads the orders from the Admin API, but only when a person calls it.\n\nChange the project so that the reconcile runs by itself every hour, and so that an order that the hub already has is not sent a second time, whether it comes from the webhook or from the reconcile. The order is identified by its `name`. Keep the webhook flow.',
    xml: SHOP_BROKEN,
    fixed: SHOP_FIXED,
    checks: [
      { label: 'The reconcile starts by itself on a schedule', has: '<scheduler>.*<fixed-frequency[^>]*timeUnit="(MINUTES|HOURS)"' },
      { label: 'The scheduled flow runs the reconcile', has: '<flow-ref name="reconcile-flow"' },
      { label: 'An order that was handled is recognised by its name', has: 'idempotent-message-validator[^>]*payload\\.name|<os:contains[^>]*payload\\.name' },
      { label: 'The reconcile still reads the orders updated since a time', has: 'updated_at_min' },
      { label: 'The webhook flow is still there', has: '<flow name="shopify-webhook-flow"' },
    ],
  },
  'p-led-down': {
    after: 'Read the error',
    app: 'order-fulfilment-papi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-fulfilment-papi is open, and the Task tab says what the status flow must answer when a system below it is down. Open the flow in Configuration XML and follow what happens to the call to the Customers API when that API does not answer.',
    brief: 'The Customers API is stopped. Mobile and partner calls both fail, because `get-order-status-flow` lets the error of the Customers call go up as it is.\n\nChange the flow so that when the Customers API is not available the caller gets the status `503` with a clear message that says which service is not available, the error is logged for the support team, and the flow does not end with an unhandled error. Keep the calls to orders and customers and the answer that is built when both work.',
    xml: DOWN_BROKEN,
    fixed: DOWN_FIXED,
    checks: [
      { label: 'The flow handles the error of the call', has: '<try>.*<on-error-continue[^>]*HTTP:(SERVICE_UNAVAILABLE|CONNECTIVITY)' },
      { label: 'The caller gets the status 503', has: '503' },
      { label: 'The answer says that the customer service is not available', has: 'customer[^<]*not available|not available[^<]*customer' },
      { label: 'The error is logged', has: '<on-error-continue.*<logger level="(ERROR|WARN)"' },
      { label: 'The calls to orders and customers are still there', has: 'Orders_Sapi_Config.*Customers_Sapi_Config' },
    ],
  },
  'p-led-trace': {
    after: 'Count the applications',
    app: 'order-fulfilment-papi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-fulfilment-papi is open, and the Task tab says what each layer must do with the correlation ID. Open the flow in Configuration XML and read each log line and each call: which of them carry the ID, and which lose it.',
    brief: 'Support searches the logs for one correlation ID and finds the Experience API and some System APIs, but the path ends at the Process API: its log lines have no ID, one call to a System API does not pass the ID on, and the caller does not get the ID back.\n\nChange `get-order-status-flow` so that every call to a System API passes the correlation ID, every log line of the flow writes it, and the answer to the caller has it in the header `X-Correlation-ID`. Keep the three calls.',
    xml: TRACE_BROKEN,
    fixed: TRACE_FIXED,
    checks: [
      { label: 'No call stops sending the correlation ID', not: 'sendCorrelationId="NEVER"' },
      { label: 'The log lines write the correlation ID', has: '<logger[^>]*correlationId' },
      { label: 'The logger of each call writes it', has: 'Called the Inventory API, correlation ID \\$\\(correlationId\\)' },
      { label: 'The answer returns the ID in a header', has: "X-Correlation-ID['\"]?\\s*:\\s*correlationId" },
      { label: 'The three calls are still there', has: 'Orders_Sapi_Config.*Customers_Sapi_Config.*Inventory_Sapi_Config' },
    ],
  },
}
