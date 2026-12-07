// More Studio fix tasks of the Platform Lab: security, Salesforce and Epic keys, Snowflake, Shopify and the API-led project.
// See studio-fix.js for the shape of an entry. Each entry is a small project: the main file, a global file with the
// connector configurations, a common file with sub-flows, config.yaml and sometimes a file for the error handler.
import { chk } from '../studio-project/kit.js'
import { M, R, SECURE, DEFAULT_EH, glob, common, errors, projectFiles, handlerChecks } from './more-jobs.js'

const OPEN = 'Open Anypoint Studio from the console menu, under Lab tools. The project'
const COMMON_CHECK = chk('Project', 'The common sub-flow map-to-contract is still there', { flow: 'map-to-contract' })
const LAYOUT = 'a main file with the flow, a global file with the connection settings, a common file with sub-flows and config.yaml'

// ---------- p-sec-secrets ----------

const secretsMain = (path) => `<flow name="price-list-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="15" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <http:request config-ref="Key_Vault_Config" method="GET" path="${path}">
    <http:query-params>#[{ 'api-version': '7.4' }]</http:query-params>
  </http:request>
  <set-variable variableName="sftpPassword" value="#[payload.value]"/>
  <flow-ref name="list-supplier-folder"/>
  <logger level="INFO" message="Price lists on the server, loading them"/>
</flow>`

const secretsGlobal = (secret, secure) => glob(`${secure ? `${SECURE}\n\n` : ''}<http:request-config name="Key_Vault_Config">
  <http:request-connection protocol="HTTPS" host="\${kv.name}.vault.azure.net">
    <http:authentication>
      <http:basic-authentication username="\${kv.client.id}" password="${secret}"/>
    </http:authentication>
  </http:request-connection>
</http:request-config>

<sftp:config name="Supplier_SFTP_Config">
  <sftp:connection host="\${sftp.host}" port="22" username="\${sftp.user}" password="#[vars.sftpPassword]"/>
</sftp:config>

<sub-flow name="list-supplier-folder">
  <sftp:list config-ref="Supplier_SFTP_Config" directoryPath="/in"/>
</sub-flow>`)

const secretsYaml = (withSecret) => `kv:\n  name: "brightmart-kv"\n  client:\n    id: "7b1e44c0"\n${withSecret ? '    secret: "Vault-Client-2026"\n' : ''}  secret:\n    name: "sftp-password"\n    version: "3f2a9c1d8e7b4a65"\nsftp:\n  host: "sftp.supplier.example"\n  user: "brightmart"\n`

// ---------- p-sec-props-key ----------

const KEY_MAIN = `<flow name="payout-flow">
  <http:listener config-ref="Ledger_Listener_Config" path="/payouts"/>
  <flow-ref name="log-with-correlation-id"/>
  <flow-ref name="prepare-payout"/>
  <http:request config-ref="Bank_API_Config" method="POST" path="/payments">
    <http:headers>#[{ 'X-Api-Secret': p('secure::bank.api.secret') }]</http:headers>
  </http:request>
</flow>`

const keyGlobal = (cfg) => glob(`${cfg}

<db:config name="Ledger_DB_Config">
  <db:generic-connection url="jdbc:postgresql://\${db.host}:5432/ledger" driverClassName="org.postgresql.Driver" user="ledger" password="\${secure::db.password}"/>
</db:config>

<http:listener-config name="Ledger_Listener_Config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>

<http:request-config name="Bank_API_Config">
  <http:request-connection protocol="HTTPS" host="bank.brightmart.lab"/>
</http:request-config>

<sub-flow name="prepare-payout">
  <set-variable variableName="payoutId" value="#[uuid()]"/>
</sub-flow>`)

const KEY_SCOPE = (env) => `db:\n  password: "![${env}Xq8mT2vYc5LdA0xE]"\nbank:\n  api:\n    secret: "![${env}Zr4kB7nW1sPe9uJh]"\n`

// ---------- p-sf-jwt-bearer ----------

const SF_MAIN = `<flow name="credit-check-sync">
  <scheduler><scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <flow-ref name="build-jwt-claims"/>
  <http:request config-ref="Salesforce_Token_Config" method="POST" path="/services/oauth2/token"/>
  <flow-ref name="read-token-response"/>
</flow>`

const sfClaims = (aud) => `<sub-flow name="build-jwt-claims">
  <ee:transform doc:name="Claims of the JWT">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  iss: p('salesforce.consumerKey'),
  sub: p('salesforce.principal'),
  aud: ${aud},
  exp: (now() as Number {unit: "seconds"}) + 180
}]]></ee:set-payload></ee:message>
  </ee:transform>
</sub-flow>`

const SF_GLOBAL = `${DEFAULT_EH}

<http:request-config name="Salesforce_Token_Config">
  <http:request-connection protocol="HTTPS" host="login.salesforce.com"/>
</http:request-config>

<sub-flow name="read-token-response">
  <logger level="INFO" message="Access token received, reading the accounts"/>
</sub-flow>`

const SF_YAML = 'salesforce:\n  consumerKey: "3MVG9pRzvMkjMb6lZ"\n  principal: "integration@brightmart.example"\n  audienceUrl: "https://login.salesforce.com"\n'

// ---------- p-epic-jwt ----------

const EPIC_MAIN = `<flow name="roster-refresh-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <flow-ref name="build-client-assertion"/>
  <http:request config-ref="Epic_Token_Config" method="POST" path="/oauth2/token"/>
  <flow-ref name="read-token-response"/>
</flow>`

const epicAssertion = (kid) => `<sub-flow name="build-client-assertion">
  <ee:transform doc:name="Header and claims of the client assertion">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  header: { alg: p('epic.jwt.alg'), typ: "JWT", kid: ${kid} },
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
</sub-flow>`

const EPIC_GLOBAL = `${DEFAULT_EH}

<http:request-config name="Epic_Token_Config">
  <http:request-connection protocol="HTTPS" host="\${epic.tokenHost}"/>
</http:request-config>

<sub-flow name="read-token-response">
  <logger level="INFO" message="Access token received, reading the patients"/>
</sub-flow>`

const EPIC_YAML = 'epic:\n  tokenHost: "fhir.epic.example"\n  tokenUrl: "https://fhir.epic.example/oauth2/token"\n  clientId: "b8d2e5f1-0c4a-4e77-9a31"\n  jwt:\n    alg: "RS384"\n    keyAlias: "brightmart-epic-key"\n    kid: "brightmart-epic-2026-11"\n    expSeconds: "240"\n'

// ---------- p-snowflake-load-history ----------

const snowMain = (force) => `<flow name="orders-nightly-copy-flow">
  <scheduler><scheduling-strategy><cron expression="0 0 2 * * ?" timeZone="UTC"/></scheduling-strategy></scheduler>
  <flow-ref name="log-with-correlation-id"/>
  <logger level="INFO" message="Loading the new orders file from the stage"/>
  <db:update config-ref="Snowflake_Config">
    <db:sql>COPY INTO BRIGHTMART_DW.RAW.ORDERS FROM @BRIGHTMART_DW.RAW.ORDERS_STAGE PATTERN = '.*orders_.*[.]csv' FORCE = ${force}</db:sql>
  </db:update>
  <flow-ref name="announce-copy-done"/>
</flow>`

const SNOW_GLOBAL = `${DEFAULT_EH}

${SECURE}

<db:config name="Snowflake_Config">
  <db:generic-connection url="jdbc:snowflake://\${snowflake.account}.snowflakecomputing.com" driverClassName="net.snowflake.client.jdbc.SnowflakeDriver" user="\${snowflake.user}" password="\${secure::snowflake.password}"/>
</db:config>

<sub-flow name="announce-copy-done">
  <logger level="INFO" message="Copy finished"/>
</sub-flow>`

const SNOW_YAML = 'snowflake:\n  account: "brightmart-eu1"\n  user: "MULE_LOADER"\n'

// ---------- p-shopify-webhooks-removed ----------

const SHOP_WEBHOOK = `<flow name="shopify-webhook-flow">
  <http:listener config-ref="Sync_Listener_Config" path="/webhooks/orders"/>
  <flow-ref name="log-with-correlation-id"/>
  <logger level="INFO" message="#['Order of the webhook: $(payload.name)']"/>
  <http:request config-ref="Order_Hub_Config" method="POST" path="/orders"/>
</flow>`

const shopReconcile = (loop) => `<flow name="reconcile-flow">
  <http:listener config-ref="Sync_Listener_Config" path="/reconcile"/>
  <flow-ref name="log-with-correlation-id"/>
  <http:request config-ref="Shopify_Admin_Config" method="GET" path="/admin/api/orders.json">
    <http:query-params>#[{ updated_at_min: (now() - |PT3H|) as String, limit: 250 }]</http:query-params>
  </http:request>
  <set-variable variableName="shopOrders" value="#[payload]"/>
  <foreach collection="#[vars.shopOrders.orders]">
${loop}
  </foreach>
  <logger level="INFO" message="Reconcile finished"/>
</flow>`

// the webhook flow of the fixed project: an order the hub already has is skipped
const SHOP_WEBHOOK_FIXED = SHOP_WEBHOOK.replace('  <http:request config-ref="Order_Hub_Config" method="POST" path="/orders"/>', `  <try>
    <idempotent-message-validator idExpression="#[payload.name]" objectStore="Synced_Orders_Store"/>
    <http:request config-ref="Order_Hub_Config" method="POST" path="/orders"/>
    <error-handler>
      <on-error-continue type="MULE:DUPLICATE_MESSAGE">
        <logger level="DEBUG" message="Order already in the hub, skipped"/>
      </on-error-continue>
    </error-handler>
  </try>`)

const SHOP_BROKEN = `${SHOP_WEBHOOK}

${shopReconcile('    <http:request config-ref="Order_Hub_Config" method="POST" path="/orders"/>')}`

const SHOP_FIXED = `<os:object-store name="Synced_Orders_Store" persistent="true"/>

${SHOP_WEBHOOK_FIXED}

${shopReconcile(`    <try>
      <idempotent-message-validator idExpression="#[payload.name]" objectStore="Synced_Orders_Store"/>
      <http:request config-ref="Order_Hub_Config" method="POST" path="/orders"/>
      <error-handler>
        <on-error-continue type="MULE:DUPLICATE_MESSAGE">
          <logger level="DEBUG" message="Order already in the hub, skipped"/>
        </on-error-continue>
      </error-handler>
    </try>`)}

<flow name="reconcile-hourly-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="60" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <flow-ref name="reconcile-flow"/>
</flow>`

const SHOP_GLOBAL = `<http:listener-config name="Sync_Listener_Config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>

<http:request-config name="Order_Hub_Config">
  <http:request-connection protocol="HTTPS" host="\${hub.host}"/>
</http:request-config>

<http:request-config name="Shopify_Admin_Config">
  <http:request-connection protocol="HTTPS" host="\${shopify.shop}.myshopify.com">
    <http:default-headers>
      <http:default-header key="X-Shopify-Access-Token" value="\${secure::shopify.token}"/>
    </http:default-headers>
  </http:request-connection>
</http:request-config>

<sub-flow name="count-synced-order">
  <set-variable variableName="syncedAt" value="#[now()]"/>
</sub-flow>`

const SHOP_YAML = 'http:\n  port: "8081"\nhub:\n  host: "order-hub.brightmart.lab"\nshopify:\n  shop: "brightmart-store"\n'

// ---------- p-led-down ----------

const DOWN_TRANSFORM = `<ee:transform doc:name="Build the order status">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  orderId: vars.order.id,
  status: vars.order.status,
  customerName: vars.customer.name
}]]></ee:set-payload></ee:message>
    </ee:transform>`

const downFlow = (fixed) => fixed
  ? `<flow name="get-order-status-flow">
  <http:listener config-ref="Papi_Listener_Config" path="/orders/{orderId}/status">
    <http:response statusCode="#[vars.httpStatus default 200]"/>
  </http:listener>
  <flow-ref name="log-with-correlation-id"/>
  <try>
    <http:request config-ref="Orders_Sapi_Config" method="GET" path="#['/orders/' ++ attributes.uriParams.orderId]"/>
    <set-variable variableName="order" value="#[payload]"/>
    <http:request config-ref="Customers_Sapi_Config" method="GET" path="#['/customers/' ++ vars.order.customerId]"/>
    <set-variable variableName="customer" value="#[payload]"/>
    ${DOWN_TRANSFORM}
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
  : `<flow name="get-order-status-flow">
  <http:listener config-ref="Papi_Listener_Config" path="/orders/{orderId}/status"/>
  <flow-ref name="log-with-correlation-id"/>
  <http:request config-ref="Orders_Sapi_Config" method="GET" path="#['/orders/' ++ attributes.uriParams.orderId]"/>
  <set-variable variableName="order" value="#[payload]"/>
  <http:request config-ref="Customers_Sapi_Config" method="GET" path="#['/customers/' ++ vars.order.customerId]"/>
  <set-variable variableName="customer" value="#[payload]"/>
  ${DOWN_TRANSFORM}
</flow>`

const papiGlobal = (extra) => `<http:listener-config name="Papi_Listener_Config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>

<http:request-config name="Orders_Sapi_Config">
  <http:request-connection protocol="HTTPS" host="\${orders.sapi.host}"/>
</http:request-config>

<http:request-config name="Customers_Sapi_Config">
  <http:request-connection protocol="HTTPS" host="\${customers.sapi.host}"/>
</http:request-config>${extra}`

const PAPI_YAML = 'http:\n  port: "8081"\norders:\n  sapi:\n    host: "orders-sapi.brightmart.lab"\ncustomers:\n  sapi:\n    host: "customers-sapi.brightmart.lab"\ninventory:\n  sapi:\n    host: "inventory-sapi.brightmart.lab"\n'

const DOWN_GLOBAL = papiGlobal(`

<sub-flow name="start-status-lookup">
  <set-variable variableName="startedAt" value="#[now()]"/>
</sub-flow>`)

// ---------- p-led-trace ----------

const TRACE_BROKEN = `<flow name="get-order-status-flow">
  <http:listener config-ref="Papi_Listener_Config" path="/orders/{orderId}/status"/>
  <flow-ref name="start-status-lookup"/>
  <logger level="INFO" message="#['Status of order $(attributes.uriParams.orderId)']"/>
  <http:request config-ref="Orders_Sapi_Config" method="GET" path="#['/orders/' ++ attributes.uriParams.orderId]"/>
  <set-variable variableName="order" value="#[payload]"/>
  <logger level="INFO" message="Called the Orders API"/>
  <http:request config-ref="Customers_Sapi_Config" method="GET" path="#['/customers/' ++ vars.order.customerId]" sendCorrelationId="NEVER"/>
  <set-variable variableName="customer" value="#[payload]"/>
  <logger level="INFO" message="Called the Customers API"/>
  <http:request config-ref="Inventory_Sapi_Config" method="GET" path="#['/stock/' ++ vars.order.sku]"/>
  <set-variable variableName="stock" value="#[payload]"/>
  <logger level="INFO" message="Called the Inventory API"/>
  <ee:transform doc:name="Build the order status">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ orderId: vars.order.id, status: vars.order.status, customerName: vars.customer.name, inStock: vars.stock.available > 0 }]]></ee:set-payload></ee:message>
  </ee:transform>
  <flow-ref name="map-to-contract"/>
</flow>`

const TRACE_FIXED = TRACE_BROKEN.replace(' sendCorrelationId="NEVER"', '')
  .replace('path="/orders/{orderId}/status"/>', `path="/orders/{orderId}/status">
    <http:response>
      <http:headers>#[{ 'X-Correlation-ID': correlationId }]</http:headers>
    </http:response>
  </http:listener>`)
  .replace(`message="#['Status of order $(attributes.uriParams.orderId)']"`, `message="#['Status of order $(attributes.uriParams.orderId), correlation ID $(correlationId)']"`)
  .replace('message="Called the Orders API"', `message="#['Called the Orders API, correlation ID $(correlationId)']"`)
  .replace('message="Called the Customers API"', `message="#['Called the Customers API, correlation ID $(correlationId)']"`)
  .replace('message="Called the Inventory API"', `message="#['Called the Inventory API, correlation ID $(correlationId)']"`)

const TRACE_GLOBAL = papiGlobal(`

<http:request-config name="Inventory_Sapi_Config">
  <http:request-connection protocol="HTTPS" host="\${inventory.sapi.host}"/>
</http:request-config>

<sub-flow name="start-status-lookup">
  <set-variable variableName="startedAt" value="#[now()]"/>
</sub-flow>`)

// ---------- Run and Debug: the backend, the failure cases and the runs of each fix task ----------

const every = (flow) => ({ schedule: { flow } })
const now = (label, flow) => ({ label, trigger: every(flow) })
const call = (method, path, body, headers) => ({ http: { method, path, ...(headers && { headers }), ...(body && { body }) } })
const down = (method, path) => ({ systems: { http: [{ method, path, respond: { status: 503, body: { message: 'Not available' } } }] } })

// a token job: the happy run and the refusal of the token endpoint
const tokenRun = (flow, path, label, error) => ({
  scenario: { systems: { http: [{ method: 'POST', path, respond: { status: 200, body: { access_token: 'lab-token', token_type: 'Bearer' } } }] } },
  cases: [{ label, patch: { systems: { http: [{ method: 'POST', path, respond: { status: 400, body: { error } } }] } } }],
  requests: [now('Run the schedule', flow), now('Run it again', flow)],
  runs: [
    { label: 'The access token is received', trigger: every(flow), expect: { logHas: 'Access token received' } },
    { label: 'A refused token request is logged', case: label, trigger: every(flow), expect: { logHas: 'bad request \\(400\\)' } },
  ],
})

const ORDER_ENDPOINTS = [
  { method: 'GET', path: '/orders/{id}', respond: { status: 200, body: { id: 'ORD-7001', status: 'SHIPPED', customerId: 'C-501', sku: 'SKU-1001' } } },
  { method: 'GET', path: '/customers/{id}', respond: { status: 200, body: { id: 'C-501', name: 'Asha Rao' } } },
  { method: 'GET', path: '/stock/{sku}', respond: { status: 200, body: { sku: 'SKU-1001', available: 14 } } },
]
const STATUS = '/orders/ORD-7001/status'
const traced = call('GET', STATUS, null, { 'x-correlation-id': 'support-4711' })
const webhook = call('POST', '/webhooks/orders', { name: '#1001', total_price: '59.90' })
const payout = call('POST', '/payouts', { supplier: 'S-100', amount: 250 })

const RUN = {
  'p-sec-secrets': {
    scenario: { systems: {
      http: [
        { method: 'GET', path: '/secrets/sftp-password', respond: { status: 200, body: { value: 'current-password' } } },
        { method: 'GET', path: '/secrets/sftp-password/{version}', respond: { status: 403, body: { error: { message: 'This version of the secret is disabled since the rotation' } } } },
      ],
      files: { '/in/prices_20261113.csv': 'sku,price\nSKU-1001,12.50' },
    } },
    cases: [{ label: 'The vault does not answer', patch: down('GET', '/secrets/sftp-password') }],
    requests: [now('Run the price list pull', 'price-list-flow'), now('Run it again', 'price-list-flow')],
    runs: [
      { label: 'The current secret is read and the folder is listed', trigger: every('price-list-flow'), expect: { logHas: 'Price lists on the server' } },
      { label: 'A vault that does not answer is logged', case: 'The vault does not answer', trigger: every('price-list-flow'), expect: { logHas: 'service unavailable' } },
    ],
  },
  'p-sec-props-key': {
    scenario: {
      systems: { http: [{ method: 'POST', path: '/payments', respond: { status: 201, body: { paymentId: 'PAY-9001', status: 'ACCEPTED' } } }] },
      properties: { 'bank.api.secret': 'lab-bank-secret' },
    },
    cases: [{ label: 'The bank API answers 503', patch: down('POST', '/payments') }],
    requests: [{ label: 'Send a payout', ...payout }, { label: 'Send a second payout', ...call('POST', '/payouts', { supplier: 'S-200', amount: 90 }) }],
    runs: [
      { label: 'The payout reaches the bank', trigger: payout, expect: { status: 200, bodyHas: 'PAY-9001' } },
      { label: 'A bank that is down fails the payout', case: 'The bank API answers 503', trigger: payout, expect: { status: 500, bodyHas: 'service unavailable' } },
    ],
  },
  'p-sf-jwt-bearer': tokenRun('credit-check-sync', '/services/oauth2/token', 'Salesforce answers invalid_grant', 'invalid_grant'),
  'p-epic-jwt': tokenRun('roster-refresh-flow', '/oauth2/token', 'Epic answers invalid_client', 'invalid_client'),
  'p-shopify-webhooks-removed': {
    scenario: { systems: { http: [
      { method: 'GET', path: '/admin/api/orders.json', respond: { status: 200, body: { orders: [{ name: '#1001', total_price: '59.90' }, { name: '#1002', total_price: '18.00' }] } } },
      { method: 'POST', path: '/orders', respond: { status: 201, body: { result: 'stored' } } },
    ] }, properties: { 'secure::shopify.token': 'lab-token' } },
    cases: [{ label: 'The hub already has order #1001', patch: { systems: { objectStore: { Synced_Orders_Store: { '#1001': true } } } } }],
    requests: [{ label: 'Shopify sends the webhook of order #1001', ...webhook }, now('Run the hourly reconcile', 'reconcile-hourly-flow')],
    runs: [
      { label: 'A webhook order is sent to the hub', trigger: webhook, expect: { status: 200, bodyHas: 'stored' } },
      { label: 'The reconcile runs by itself', trigger: every('reconcile-hourly-flow'), expect: { logHas: 'Reconcile finished' } },
      { label: 'The reconcile skips an order the hub has', case: 'The hub already has order #1001', trigger: every('reconcile-hourly-flow'), expect: { logHas: 'already in the hub[\\s\\S]*Reconcile finished', handled: 'DUPLICATE_MESSAGE' } },
    ],
  },
  'p-led-down': {
    scenario: { systems: { http: ORDER_ENDPOINTS } },
    cases: [{ label: 'The Customers API is stopped', patch: { systems: { http: [{ method: 'GET', path: '/customers/{id}', respond: { fault: 'CONNECTIVITY' } }] } } }],
    requests: [{ label: 'Status of order ORD-7001', ...call('GET', STATUS) }, { label: 'Status of order ORD-7002', ...call('GET', '/orders/ORD-7002/status') }],
    runs: [
      { label: 'The order status is built', trigger: call('GET', STATUS), expect: { status: 200, bodyHas: 'SHIPPED.*Asha Rao' } },
      { label: 'A stopped Customers API gives 503 with a clear message', case: 'The Customers API is stopped', trigger: call('GET', STATUS), expect: { status: 503, bodyHas: 'customer service is not available', handled: 'HTTP:CONNECTIVITY' } },
    ],
  },
  'p-led-trace': {
    scenario: { systems: { http: ORDER_ENDPOINTS } },
    cases: [{ label: 'The Inventory API answers 503', patch: down('GET', '/stock/{sku}') }],
    requests: [{ label: 'Status of order ORD-7001 with a correlation ID', ...traced }, { label: 'Status without a correlation ID', ...call('GET', STATUS) }],
    runs: [
      { label: 'Every log line carries the ID', trigger: traced, expect: { status: 200, bodyHas: 'Asha Rao', logHas: 'Called the Inventory API, correlation ID support-4711' } },
      { label: 'The path can be followed up to the failing call', case: 'The Inventory API answers 503', trigger: traced, expect: { status: 500, logHas: 'Called the Customers API, correlation ID support-4711' } },
    ],
  },
}

export const FIX = {
  'p-sec-secrets': {
    after: 'Why the old password',
    app: 'supplier-file-pull',
    ...RUN['p-sec-secrets'],
    how: `${OPEN} supplier-file-pull is open and has a main file, a global file, a common file, config.yaml and the folder of the secure file. The Task tab says what the flow must read from the vault and how the project keeps its credential. Read the call to the vault in the flow, the connection of the vault and the properties files.`,
    brief: `Since the rotation of the SFTP password, \`price-list-flow\` fails at the SFTP login with Auth fail, although the vault holds the new password. The flow reads the secret \`sftp-password\` from Azure Key Vault on each run.\n\nChange the project so that each run reads the current version of the secret, whatever its id, and so that the credential the app uses to reach the vault is no longer plain text in the files: it is read as a secure property from the file secure.yaml, with the key given at deploy time as \`mule.key\`.\n\nThe project has ${LAYOUT}.`,
    xml: secretsMain("#['/secrets/' ++ p('kv.secret.name') ++ '/' ++ p('kv.secret.version')]"),
    files: projectFiles(secretsGlobal('${kv.client.secret}', false), secretsYaml(true)),
    fixedFiles: {
      [`${M}global.xml`]: secretsGlobal('${secure::kv.client.secret}', true),
      [`${R}config.yaml`]: secretsYaml(false),
      [`${R}secure.yaml`]: 'kv:\n  client:\n    secret: "![Hq3vN8cYt6RwLm1Z]"\n',
    },
    fixed: secretsMain("#['/secrets/' ++ p('kv.secret.name')]"),
    checks: [
      chk('Vault call', 'The read of the secret does not name a version', { not: 'kv\\.secret\\.version' }),
      chk('Vault call', 'The read still uses the name of the secret', { flow: 'price-list-flow', has: "p\\('kv\\.secret\\.name'\\)" }),
      chk('Credentials', 'The client secret of the vault comes from a secure property', { in: 'global.xml', has: '\\$\\{secure::kv\\.client\\.secret\\}' }),
      chk('Credentials', 'No plain property holds the client secret', { not: '\\$\\{kv\\.client\\.secret\\}' }),
      chk('Credentials', 'A secure properties configuration reads its key from mule.key', { in: 'global.xml', has: '<secure-properties:config[^>]*key="\\$\\{mule\\.key\\}"' }),
      chk('Credentials', 'config.yaml does not hold the client secret in plain text', { in: 'config.yaml', not: 'secret: "' }),
      chk('Credentials', 'secure.yaml holds the client secret as an encrypted value', { in: 'secure.yaml', has: 'secret: "!\\[' }),
      chk('Flow', 'The flow still lists the folder of the supplier', { in: 'global.xml', has: '<sftp:list[^>]*directoryPath="/in"' }),
      COMMON_CHECK,
    ],
  },
  'p-sec-props-key': {
    after: 'What the error means',
    app: 'payout-ledger-sapi',
    ...RUN['p-sec-props-key'],
    how: `${OPEN} payout-ledger-sapi is open and has a main file, a global file, a common file, config.yaml and one encrypted file for each environment. The Task tab says which file and which key the secure properties of each environment use. Find the secure properties configuration and read it.`,
    brief: `The first deploy to Production fails at startup with BadPaddingException while decrypting \`secure::db.password\`. Sandbox runs fine with the same project.\n\nChange the secure properties configuration so that each environment reads its own file, named after \`mule.env\`, and decrypts it with the key it is deployed with, given as the property \`mule.key\`. A key must never be written in the project files. Keep the secure placeholders of the database and of the bank API.\n\nThe project has ${LAYOUT}, and the files sandbox.yaml and prod.yaml.`,
    xml: KEY_MAIN,
    files: projectFiles(
      keyGlobal('<secure-properties:config name="Secure_Properties_Config" file="sandbox.yaml" key="BrightSbx2026Key"/>'),
      'db:\n  host: "ledger-db.brightmart.lab"\nhttp:\n  port: "8081"\n',
      { [`${R}sandbox.yaml`]: KEY_SCOPE('sbx'), [`${R}prod.yaml`]: KEY_SCOPE('prd') },
    ),
    fixedFiles: { [`${M}global.xml`]: keyGlobal('<secure-properties:config name="Secure_Properties_Config" file="${mule.env}.yaml" key="${mule.key}"/>') },
    fixed: KEY_MAIN,
    checks: [
      chk('Secure properties', 'The file of the configuration follows the environment', { in: 'global.xml', has: '<secure-properties:config[^>]*file="\\$\\{mule\\.env\\}\\.yaml"' }),
      chk('Secure properties', 'The key of the configuration is the property mule.key', { in: 'global.xml', has: '<secure-properties:config[^>]*key="\\$\\{mule\\.key\\}"' }),
      chk('Secure properties', 'No key is written in the project', { not: 'key="[A-Za-z0-9]{16}"' }),
      chk('Secure properties', 'The database password is still a secure placeholder', { in: 'global.xml', has: '\\$\\{secure::db\\.password\\}' }),
      chk('Secure properties', 'The bank secret is still read as a secure property', { flow: 'payout-flow', has: "p\\('secure::bank\\.api\\.secret'\\)" }),
      chk('Project', 'Each environment has its own encrypted file', { in: 'prod.yaml', has: 'password: "!\\[' }),
      chk('Project', 'The listener and the bank connection stay in global.xml', { in: 'global.xml', has: '<http:listener-config name="Ledger_Listener_Config".*<http:request-config name="Bank_API_Config"' }),
      chk('Project', 'config.yaml holds the database host', { in: 'config.yaml', has: 'db:\\s*host:' }),
      COMMON_CHECK,
    ],
  },
  'p-sf-jwt-bearer': {
    after: 'How Salesforce checks the JWT',
    app: 'sf-credit-check-jwt',
    ...RUN['p-sf-jwt-bearer'],
    how: `${OPEN} sf-credit-check-jwt is open and has a main file, a global file, a common file, a file for the error handler and config.yaml. The Task tab lists the claims of the JWT. Find the flow that builds the claims and compare each claim with what Salesforce checks. The connected app, its certificate and its pre-authorized user stay in the Salesforce steps of the lab.`,
    brief: `Every run of \`credit-check-sync\` in Production fails while getting the access token, with \`invalid_grant\`. The flow was copied from the Sandbox and works there.\n\nChange the claims of the JWT so that the audience is read from the property \`salesforce.audienceUrl\`, as the issuer and the user are read from their properties, and so that no host of the Sandbox is written in the project. The expiration stays short.\n\nThe project has ${LAYOUT}, and a file for the global error handler.`,
    xml: SF_MAIN,
    files: projectFiles(SF_GLOBAL, SF_YAML, { [`${M}common.xml`]: common(sfClaims('"https://test.salesforce.com"')), [`${M}error-handling.xml`]: errors() }),
    fixedFiles: { [`${M}common.xml`]: common(sfClaims("p('salesforce.audienceUrl')")) },
    fixed: SF_MAIN,
    checks: [
      chk('Claims', 'The audience is read from salesforce.audienceUrl', { flow: 'build-jwt-claims', has: "aud:\\s*p\\('salesforce\\.audienceUrl'\\)" }),
      chk('Claims', 'The Sandbox login URL is not in the project', { not: 'test\\.salesforce\\.com' }),
      chk('Claims', 'The issuer is still the consumer key', { flow: 'build-jwt-claims', has: "iss:\\s*p\\('salesforce\\.consumerKey'\\)" }),
      chk('Claims', 'The subject is still the principal', { flow: 'build-jwt-claims', has: "sub:\\s*p\\('salesforce\\.principal'\\)" }),
      chk('Claims', 'The expiration stays short', { flow: 'build-jwt-claims', has: 'exp:.*\\+ \\d{2,3}\\b' }),
      chk('Flow', 'The sync builds the claims with the sub-flow before the token request', { flow: 'credit-check-sync', has: '<flow-ref name="build-jwt-claims"/>(?:(?!</(?:sub-)?flow>).)*?<http:request' }),
      chk('Project', 'config.yaml holds the audience URL of the environment', { in: 'config.yaml', has: 'audienceUrl:' }),
      ...handlerChecks(),
    ],
  },
  'p-epic-jwt': {
    after: 'Why Epic refuses the JWT',
    app: 'bayview-care-roster-sapi',
    ...RUN['p-epic-jwt'],
    how: `${OPEN} bayview-care-roster-sapi is open and has a main file, a global file, a common file, a file for the error handler and config.yaml. The Task tab says what the header and the claims of the client assertion must hold. Find the flow that builds the assertion and read where each value of the header and of the key comes from.`,
    brief: `Since the rotation of the signing key every token request gets \`invalid_client\` from Epic. The security team gave the app a new key and a new alias, and the signature now comes from the new private key.\n\nChange the header of the client assertion so that the \`kid\` is read from the property \`epic.jwt.kid\`, like the alias of the key is read from its property, so that a rotation is a change of properties and not of the flow. The claims stay as they are: a new \`jti\` for each request and a short \`exp\`.\n\nThe project has ${LAYOUT}, and a file for the global error handler.`,
    xml: EPIC_MAIN,
    files: projectFiles(EPIC_GLOBAL, EPIC_YAML, { [`${M}common.xml`]: common(epicAssertion('"brightmart-epic-2026-05"')), [`${M}error-handling.xml`]: errors() }),
    fixedFiles: { [`${M}common.xml`]: common(epicAssertion("p('epic.jwt.kid')")) },
    fixed: EPIC_MAIN,
    checks: [
      chk('Assertion', 'The kid of the header is read from epic.jwt.kid', { flow: 'build-client-assertion', has: "kid:\\s*p\\('epic\\.jwt\\.kid'\\)" }),
      chk('Assertion', 'No key id is written in the project', { not: 'brightmart-epic-20\\d\\d-\\d\\d' }),
      chk('Assertion', 'The key alias is still a property', { flow: 'build-client-assertion', has: "p\\('epic\\.jwt\\.keyAlias'\\)" }),
      chk('Assertion', 'Each request gets a new jti', { flow: 'build-client-assertion', has: 'jti:\\s*uuid\\(\\)' }),
      chk('Assertion', 'The expiration is read from a property', { flow: 'build-client-assertion', has: "p\\('epic\\.jwt\\.expSeconds'\\)" }),
      chk('Flow', 'The refresh builds the assertion before the token request', { flow: 'roster-refresh-flow', has: '<flow-ref name="build-client-assertion"/>(?:(?!</(?:sub-)?flow>).)*?<http:request' }),
      chk('Project', 'config.yaml holds the key id of the current key', { in: 'config.yaml', has: 'kid: "brightmart-epic-' }),
      ...handlerChecks(),
    ],
  },
  'p-snowflake-load-history': {
    after: 'What FORCE did',
    app: 'orders-dw-nightly-copy',
    // no scenario and runs: the simulator cannot read a Snowflake COPY INTO statement
    how: `${OPEN} orders-dw-nightly-copy is open and has a main file, a global file, a common file, a file for the error handler and config.yaml. The Task tab says what a second run of the nightly load must do. Find the COPY statement and read it as the warehouse reads it.`,
    brief: `The nightly COPY of \`orders-nightly-copy-flow\` loads every file of the stage again on each run, so the orders of the days before are doubled in ORDERS.\n\nChange the flow so that a run loads only the files that were not loaded before, and so that running it again loads nothing. Keep the COPY of the files \`orders_*.csv\` from \`ORDERS_STAGE\` into \`ORDERS\`. Do not clear the table or its load history to get there.\n\nThe project has ${LAYOUT}, and a file for the global error handler.`,
    xml: snowMain('TRUE'),
    files: projectFiles(SNOW_GLOBAL, SNOW_YAML, { [`${M}error-handling.xml`]: errors(), [`${R}secure.yaml`]: 'snowflake:\n  password: "![Zk7pD3wUa9HcQ2nS]"\n' }),
    fixed: snowMain('FALSE'),
    checks: [
      chk('COPY statement', 'The COPY does not force a reload of the files', { flow: 'orders-nightly-copy-flow', not: 'FORCE\\s*=\\s*TRUE' }),
      chk('COPY statement', 'The table and its load history are not cleared', { not: 'TRUNCATE|CREATE\\s+OR\\s+REPLACE\\s+TABLE' }),
      chk('COPY statement', 'The COPY still reads the stage into ORDERS', { flow: 'orders-nightly-copy-flow', has: 'COPY INTO\\s+BRIGHTMART_DW\\.RAW\\.ORDERS\\s+FROM\\s+@BRIGHTMART_DW\\.RAW\\.ORDERS_STAGE' }),
      chk('COPY statement', 'The files are still chosen by the pattern', { flow: 'orders-nightly-copy-flow', has: 'PATTERN\\s*=' }),
      chk('Failure scenarios', 'The copy is not retried with a forced load after an error', { not: 'on-error-continue[^>]*>[^/]*FORCE' }),
      ...handlerChecks(),
      chk('Project', 'The warehouse connection stays in global.xml', { in: 'global.xml', has: '<db:config name="Snowflake_Config"' }),
      COMMON_CHECK,
    ],
  },
  'p-shopify-webhooks-removed': {
    after: 'The weekend orders',
    app: 'brightmart-shp-orders-sync',
    ...RUN['p-shopify-webhooks-removed'],
    how: `${OPEN} brightmart-shp-orders-sync is open and has a main file, a global file, a common file and config.yaml. The Task tab says how a missed webhook must be caught. Read what starts each of the flows and what happens when an order is read twice.`,
    brief: `Shopify removed the webhook subscription over a weekend and the order hub lost every web order of those days. The webhook flow is the only thing that brings orders in on its own: \`reconcile-flow\` reads the orders from the Admin API, but only when a person calls it.\n\nChange the project so that the reconcile runs by itself every hour, and so that an order that the hub already has is not sent a second time, whether it comes from the webhook or from the reconcile. The order is identified by its \`name\`. Keep the webhook flow.\n\nThe project has ${LAYOUT}.`,
    xml: SHOP_BROKEN,
    files: projectFiles(SHOP_GLOBAL, SHOP_YAML, { [`${R}secure.yaml`]: 'shopify:\n  token: "![Ym5tC8rVb2LxQ0eK]"\n' }),
    fixed: SHOP_FIXED,
    checks: [
      chk('Schedule', 'The reconcile starts by itself on a schedule', { has: '<scheduler>.*<fixed-frequency[^>]*timeUnit="(MINUTES|HOURS)"' }),
      chk('Schedule', 'The scheduled flow runs the reconcile', { has: '<flow-ref name="reconcile-flow"' }),
      chk('Duplicates', 'An order that was handled is recognised by its name', { has: 'idempotent-message-validator[^>]*payload\\.name|<os:contains[^>]*payload\\.name' }),
      chk('Failure scenarios', 'A duplicate is skipped and the loop goes on', { flow: 'reconcile-flow', has: '<on-error-continue[^>]*type="MULE:DUPLICATE_MESSAGE"' }),
      chk('Flow', 'The reconcile still reads the orders updated since a time', { flow: 'reconcile-flow', has: 'updated_at_min' }),
      chk('Flow', 'The webhook flow is still there', { has: '<flow name="shopify-webhook-flow"' }),
      chk('Project', 'The three connections stay in global.xml', { in: 'global.xml', has: 'Sync_Listener_Config.*Order_Hub_Config.*Shopify_Admin_Config' }),
      chk('Project', 'config.yaml holds the hub host', { in: 'config.yaml', has: 'hub:\\s*host:' }),
      COMMON_CHECK,
    ],
  },
  'p-led-down': {
    after: 'Read the error',
    app: 'order-fulfilment-papi',
    ...RUN['p-led-down'],
    how: `${OPEN} order-fulfilment-papi is open and has a main file, a global file, a common file and config.yaml. The Task tab says what the status flow must answer when a system below it is down. Read the status flow and follow what happens to the call to the Customers API when that API does not answer.`,
    brief: `The Customers API is stopped. Mobile and partner calls both fail, because \`get-order-status-flow\` lets the error of the Customers call go up as it is.\n\nChange the flow so that when the Customers API is not available the caller gets the status \`503\` with a clear message that says which service is not available, the error is logged for the support team, and the flow does not end with an unhandled error. Keep the calls to orders and customers and the answer that is built when both work.\n\nThe project has ${LAYOUT}.`,
    xml: downFlow(false),
    files: projectFiles(DOWN_GLOBAL, PAPI_YAML),
    fixed: downFlow(true),
    checks: [
      chk('Failure scenarios', 'The flow handles the error of the call', { flow: 'get-order-status-flow', has: '<try>.*<on-error-continue[^>]*HTTP:(SERVICE_UNAVAILABLE|CONNECTIVITY)' }),
      chk('Failure scenarios', 'The caller gets the status 503', { flow: 'get-order-status-flow', has: '503' }),
      chk('Failure scenarios', 'The answer says that the customer service is "not available"', { flow: 'get-order-status-flow', has: 'customer[^<]*not available|not available[^<]*customer' }),
      chk('Failure scenarios', 'The error is logged at level ERROR or WARN', { flow: 'get-order-status-flow', has: '<on-error-continue.*<logger level="(ERROR|WARN)"' }),
      chk('Flow', 'The listener answers with the status the flow sets', { flow: 'get-order-status-flow', has: '<http:response[^>]*statusCode="#\\[vars\\.httpStatus' }),
      chk('Flow', 'The calls to orders and customers are still there', { flow: 'get-order-status-flow', has: 'Orders_Sapi_Config.*Customers_Sapi_Config' }),
      chk('Project', 'The connections of both System APIs stay in global.xml', { in: 'global.xml', has: 'Orders_Sapi_Config.*Customers_Sapi_Config' }),
      chk('Project', 'config.yaml holds the host of the Customers API', { in: 'config.yaml', has: 'customers:\\s*sapi:\\s*host:' }),
      COMMON_CHECK,
    ],
  },
  'p-led-trace': {
    after: 'Count the applications',
    app: 'order-fulfilment-papi',
    ...RUN['p-led-trace'],
    how: `${OPEN} order-fulfilment-papi is open and has a main file, a global file, a common file and config.yaml. The Task tab says what each layer must do with the correlation ID. Read each log line and each call of the status flow: which of them carry the ID, and which lose it.`,
    brief: `Support searches the logs for one correlation ID and finds the Experience API and some System APIs, but the path ends at the Process API: its log lines have no ID, one call to a System API does not pass the ID on, and the caller does not get the ID back.\n\nChange \`get-order-status-flow\` so that every call to a System API passes the correlation ID, every log line of the flow writes it, and the answer to the caller has it in the header \`X-Correlation-ID\`. Keep the three calls.\n\nThe project has ${LAYOUT}.`,
    xml: TRACE_BROKEN,
    files: projectFiles(TRACE_GLOBAL, PAPI_YAML),
    fixed: TRACE_FIXED,
    checks: [
      chk('Correlation ID', 'No call stops sending the correlation ID', { not: 'sendCorrelationId="NEVER"' }),
      chk('Correlation ID', 'The log lines of the flow write the correlation ID', { flow: 'get-order-status-flow', has: '<logger[^>]*correlationId' }),
      chk('Correlation ID', 'The logger of each call writes it', { flow: 'get-order-status-flow', has: 'Called the Inventory API, correlation ID \\$\\(correlationId\\)' }),
      chk('Correlation ID', 'The answer returns the ID in a header', { flow: 'get-order-status-flow', has: "X-Correlation-ID['\"]?\\s*:\\s*correlationId" }),
      chk('Flow', 'The three calls are still there', { flow: 'get-order-status-flow', has: 'Orders_Sapi_Config.*Customers_Sapi_Config.*Inventory_Sapi_Config' }),
      chk('Project', 'The three System API connections stay in global.xml', { in: 'global.xml', has: 'Orders_Sapi_Config.*Customers_Sapi_Config.*Inventory_Sapi_Config' }),
      chk('Project', 'config.yaml holds the host of the Inventory API', { in: 'config.yaml', has: 'inventory:\\s*sapi:\\s*host:' }),
      COMMON_CHECK,
    ],
  },
}
