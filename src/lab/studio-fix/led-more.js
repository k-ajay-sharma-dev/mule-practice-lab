// Studio fix tasks of five more labs of the API-led project. See studio-fix.js for the shape of an entry.
// Every entry is a small project of its own: the main file, global.xml, common/error-handling.xml and config.yaml,
// with the fault in one place and the rest healthy (the files are written out here, not built by upgrade).
import { wrapMule } from '../../studio/lab-task.js'
import { chk } from '../studio-project/kit.js'

const GLOBAL = 'src/main/mule/global.xml'
const ERRORS = 'src/main/mule/common/error-handling.xml'
const CONFIG = 'src/main/resources/config.yaml'

const POM = (name, deps = '') => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>1.0.0</version>\n  <packaging>mule-application</packaging>${deps ? `\n  <dependencies>\n${deps}\n  </dependencies>` : ''}\n</project>\n`

const TRACE = `<sub-flow name="trace-start">
  <set-variable variableName="startedAt" value="#[now()]"/>
  <logger level="DEBUG" message="#['Started with correlation ID ' ++ correlationId]"/>
</sub-flow>`

const LOGS = `<sub-flow name="log-with-correlation-id">
  <logger level="INFO" category="com.brightmart.audit" message="#['corr=' ++ correlationId ++ ' flow=' ++ flow.name]"/>
</sub-flow>

<sub-flow name="log-downstream-failure">
  <logger level="WARN" category="com.brightmart.audit" message="#['corr=' ++ correlationId ++ ' failed in ' ++ flow.name]"/>
</sub-flow>`

const LISTENER = `<http:listener-config name="HTTP_Listener_Config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`

const SECURE = `<secure-properties:config name="Secure_Props" file="secure-\${env}.yaml" key="\${mule.key}">
  <secure-properties:encrypt algorithm="Blowfish"/>
</secure-properties:config>`

const glob = (body, head = '<configuration-properties file="config.yaml"/>') =>
  wrapMule(`<global-property name="env" value="dev"/>\n${head}\n\n${body}\n\n${TRACE}`)

const tf = (name, dw) => `<ee:transform doc:name="${name}">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${dw}]]></ee:set-payload></ee:message>
  </ee:transform>`

const yml = (o) => Object.entries(o).map(([k, v]) => `${k}:\n` + Object.entries(v).map(([a, b]) => `  ${a}: "${b}"`).join('\n')).join('\n') + '\n'

// ---- p-led-design: the Experience API reads Oracle itself
const DESIGN_FLOWS = (order) => `<flow name="get-my-order-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/my-orders/{orderId}"/>
  <flow-ref name="trace-start"/>
  <logger level="INFO" message="#['Order ' ++ attributes.uriParams.orderId ++ ' for the mobile app']"/>
  ${order}
  <flow-ref name="log-with-correlation-id"/>
</flow>

<flow name="list-my-orders-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/my-orders"/>
  <flow-ref name="trace-start"/>
  <http:request method="GET" config-ref="Papi_Config" path="/orders">
    <http:query-params>#[{ customerId: attributes.queryParams.customerId }]</http:query-params>
  </http:request>
  ${tf('Orders for the list', 'payload map (o) -> { orderId: o.orderId, status: o.status }')}
  <flow-ref name="log-with-correlation-id"/>
</flow>`

const DESIGN_BROKEN = DESIGN_FLOWS(`<db:select config-ref="Oracle_DB_Config">
    <db:sql>SELECT order_id, status, eta FROM orders WHERE order_id = :orderId</db:sql>
    <db:input-parameters>#[{ orderId: attributes.uriParams.orderId }]</db:input-parameters>
  </db:select>
  ${tf('Order for the mobile screen', '{ orderId: payload[0].order_id, status: payload[0].status, eta: payload[0].eta }')}`)

const DESIGN_FIXED = DESIGN_FLOWS(`<http:request method="GET" config-ref="Papi_Config" path="#['/orders/' ++ attributes.uriParams.orderId ++ '/status']"/>
  ${tf('Order for the mobile screen', '{ orderId: payload.orderId, status: payload.status, eta: payload.eta }')}`)

const PAPI_CFG = `<http:request-config name="Papi_Config">
  <http:request-connection url="\${papi.url}"/>
</http:request-config>`
const ORACLE_CFG = `<db:config name="Oracle_DB_Config">
  <db:oracle-connection host="\${db.host}" port="\${db.port}" instance="\${db.instance}" user="\${db.user}" password="\${secure::db.password}"/>
</db:config>`

const DESIGN_YAML = { http: { port: '8081' }, papi: { url: 'https://order-fulfilment-papi.internal.brightmart.lab' } }

// ---- p-led-secure: the client secret of the Process API sits in the clear
const sapiCfg = (name, secret) => `<http:request-config name="${name}">
  <http:request-connection url="\${${name.startsWith('Customers') ? 'customers' : 'orders'}.url}"/>
  <http:default-headers>
    <http:default-header key="client_id" value="\${sapi.client_id}"/>
    <http:default-header key="client_secret" value="${secret}"/>
  </http:default-headers>
</http:request-config>`

const MQ_CFG = `<anypoint-mq:config name="MQ_Config">
  <anypoint-mq:connection url="\${mq.url}" clientId="\${mq.client_id}" clientSecret="\${secure::mq.client_secret}"/>
</anypoint-mq:config>`

const secureGlobal = (secret) => glob([LISTENER, SECURE, sapiCfg('Orders_Sapi_Config', secret), sapiCfg('Customers_Sapi_Config', secret), MQ_CFG].join('\n\n'))

const PAPI_MAIN = `<flow name="get-order-status-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders/{orderId}/status"/>
  <flow-ref name="trace-start"/>
  <http:request config-ref="Orders_Sapi_Config" method="GET" path="#['/orders/' ++ attributes.uriParams.orderId]"/>
  <set-variable variableName="order" value="#[payload]"/>
  <http:request config-ref="Customers_Sapi_Config" method="GET" path="#['/customers/' ++ vars.order.customerId]"/>
  <set-variable variableName="customer" value="#[payload]"/>
  ${tf('Build the order status', '{ orderId: vars.order.id, status: vars.order.status, customerName: vars.customer.name }')}
  <flow-ref name="log-with-correlation-id"/>
</flow>

<flow name="create-order-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders" allowedMethods="POST"/>
  <flow-ref name="trace-start"/>
  <http:request config-ref="Orders_Sapi_Config" method="POST" path="/orders"/>
  <anypoint-mq:publish config-ref="MQ_Config" destination="order-events"/>
  <flow-ref name="log-with-correlation-id"/>
</flow>`

const SECURE_YAML_BASE = { http: { port: '8081' }, customers: { url: 'https://customers-sapi.internal.brightmart.lab' }, orders: { url: 'https://orders-sapi.internal.brightmart.lab' }, mq: { url: 'https://mq-eu.anypoint.mulesoft.com/api/v1', client_id: 'brightmart-process' }, sapi: { client_id: 'order-fulfilment-papi-client' } }
const SECURE_BROKEN_YAML = yml({ ...SECURE_YAML_BASE, sapi: { ...SECURE_YAML_BASE.sapi, client_secret: '8f2a91c3b7d44e0f' } })
const SECURE_FIXED_YAML = yml(SECURE_YAML_BASE)
const SECURE_DEV_BROKEN = '# values are encrypted with the key of mule.key\nmq:\n  client_secret: "![kWz2F5c0Hq9tQe8mJrV1Xg==]"\n'
const SECURE_DEV_FIXED = `${SECURE_DEV_BROKEN}sapi:\n  client_secret: "![Zr41uLq8Yb7TnA3dHf0sPw==]"\n`

// ---- p-led-contract: a refused call goes up as 401
const handler = (down) => `<error-handler name="Process_Error_Handler">
  <on-error-propagate type="HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:SERVICE_UNAVAILABLE">
    <flow-ref name="log-downstream-failure"/>
    <set-variable variableName="httpStatus" value="503"/>
    ${tf('A system API did not answer', '{ error: "system-api-unavailable", correlationId: correlationId }')}
  </on-error-propagate>
  <on-error-propagate type="HTTP:UNAUTHORIZED, HTTP:FORBIDDEN">
    ${down}
  </on-error-propagate>
</error-handler>`

const HANDLER_BROKEN = handler(`<logger level="INFO" message="A system API said no"/>
    <set-variable variableName="httpStatus" value="401"/>
    ${tf('Pass the refusal on', '{ error: "Unauthorized" }')}`)
const HANDLER_FIXED = handler(`<logger level="ERROR" message="#['A system API refused the credentials of this application: ' ++ error.description]"/>
    <flow-ref name="log-downstream-failure"/>
    <set-variable variableName="httpStatus" value="500"/>
    ${tf('Answer that the status is unavailable', '{ error: "order-status-unavailable", correlationId: correlationId }')}`)

const contractGlobal = glob([LISTENER, sapiCfg('Orders_Sapi_Config', '${secure::sapi.client_secret}'), sapiCfg('Customers_Sapi_Config', '${secure::sapi.client_secret}'), SECURE].join('\n\n'))

const CONTRACT_MAIN = `<flow name="get-order-status-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders/{orderId}/status"/>
  <flow-ref name="trace-start"/>
  <http:request config-ref="Orders_Sapi_Config" method="GET" path="#['/orders/' ++ attributes.uriParams.orderId]"/>
  <set-variable variableName="order" value="#[payload]"/>
  <http:request config-ref="Customers_Sapi_Config" method="GET" path="#['/customers/' ++ vars.order.customerId]"/>
  <set-variable variableName="customer" value="#[payload]"/>
  ${tf('Build the order status', '{ orderId: vars.order.id, status: vars.order.status, customerName: vars.customer.name }')}
  <flow-ref name="log-with-correlation-id"/>
  <error-handler ref="Process_Error_Handler"/>
</flow>

<flow name="create-order-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders" allowedMethods="POST"/>
  <flow-ref name="trace-start"/>
  <http:request config-ref="Orders_Sapi_Config" method="POST" path="/orders"/>
  <flow-ref name="log-with-correlation-id"/>
  <error-handler ref="Process_Error_Handler"/>
</flow>`

const CONTRACT_YAML = yml({ http: { port: '8081' }, customers: { url: 'https://customers-sapi.internal.brightmart.lab' }, orders: { url: 'https://orders-sapi.internal.brightmart.lab' }, sapi: { client_id: 'order-fulfilment-papi-client' } })
const contractErrors = (h) => wrapMule(`${LOGS}\n\n${h}`)

// ---- p-led-replace: orders-sapi moves from Oracle to PostgreSQL
const ORDERS_FLOWS = (one, list) => `<flow name="get-order-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders/{orderId}"/>
  <flow-ref name="trace-start"/>
  <db:select config-ref="Orders_DB_Config">
    <db:sql>${one}</db:sql>
    <db:input-parameters>#[{ orderId: attributes.uriParams.orderId }]</db:input-parameters>
  </db:select>
  <flow-ref name="order-to-contract"/>
  <flow-ref name="log-with-correlation-id"/>
</flow>

<flow name="list-orders-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders"/>
  <flow-ref name="trace-start"/>
  <db:select config-ref="Orders_DB_Config">
    <db:sql>${list}</db:sql>
    <db:input-parameters>#[{ customerId: attributes.queryParams.customerId }]</db:input-parameters>
  </db:select>
  <ee:transform doc:name="Rows to the list of the contract">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload map (r) -> { orderId: r.order_id, status: r.status, total: r.total }]]></ee:set-payload></ee:message>
  </ee:transform>
  <flow-ref name="log-with-correlation-id"/>
</flow>

<sub-flow name="order-to-contract">
  ${tf('Row to the order of the contract', '{ orderId: payload[0].order_id, customerId: payload[0].customer_id, status: payload[0].status, total: payload[0].total }')}
</sub-flow>`

const ORDERS_BROKEN = ORDERS_FLOWS(
  `SELECT order_id, customer_id, NVL(status, 'NEW') AS status, total FROM orders WHERE order_id = :orderId AND ROWNUM = 1`,
  `SELECT order_id, NVL(status, 'NEW') AS status, total FROM orders WHERE customer_id = :customerId AND created > SYSDATE - 30`,
)
const ORDERS_FIXED = ORDERS_FLOWS(
  `SELECT order_id, customer_id, COALESCE(status, 'NEW') AS status, total FROM orders WHERE order_id = :orderId LIMIT 1`,
  `SELECT order_id, COALESCE(status, 'NEW') AS status, total FROM orders WHERE customer_id = :customerId AND created > now() - interval '30 days'`,
)

const dbGlobal = (conn) => glob(`${LISTENER}\n\n${SECURE}\n\n<db:config name="Orders_DB_Config">\n  ${conn}\n</db:config>`)
const ORACLE_CONN = '<db:oracle-connection host="${db.host}" port="${db.port}" instance="${db.instance}" user="${db.user}" password="${secure::db.password}"/>'
const PG_CONN = '<db:generic-connection url="jdbc:postgresql://${db.host}:${db.port}/${db.name}" driverClassName="org.postgresql.Driver" user="${db.user}" password="${secure::db.password}"/>'
const dep = (g, a, v) => `    <dependency>\n      <groupId>${g}</groupId>\n      <artifactId>${a}</artifactId>\n      <version>${v}</version>\n    </dependency>`

// ---- p-led-promote: the jar has the name of one environment in it
const ENV_FILE = (sbx, id) => yml({ customers: { url: `https://customers-sapi${sbx}.internal.brightmart.lab` }, orders: { url: `https://orders-sapi${sbx}.internal.brightmart.lab` }, api: { id } })
const promoteGlobal = (props, secure) => glob(`${LISTENER}\n\n${secure}\n\n<http:request-config name="Customers_Sapi_Config">\n  <http:request-connection url="\${customers.url}"/>\n</http:request-config>\n\n<http:request-config name="Orders_Sapi_Config">\n  <http:request-connection url="\${orders.url}"/>\n</http:request-config>`, props)
const PROMOTE_SECURE = (file) => `<secure-properties:config name="Secure_Props" file="${file}" key="\${mule.key}">\n  <secure-properties:encrypt algorithm="Blowfish"/>\n</secure-properties:config>`

const PROMOTE_MAIN = `<flow name="get-order-status-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders/{orderId}/status"/>
  <flow-ref name="trace-start"/>
  <http:request config-ref="Orders_Sapi_Config" method="GET" path="#['/orders/' ++ attributes.uriParams.orderId]"/>
  <set-variable variableName="order" value="#[payload]"/>
  <http:request config-ref="Customers_Sapi_Config" method="GET" path="#['/customers/' ++ vars.order.customerId]"/>
  <set-variable variableName="customer" value="#[payload]"/>
  <flow-ref name="build-status"/>
  <flow-ref name="log-with-correlation-id"/>
</flow>

<flow name="create-order-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders" allowedMethods="POST"/>
  <flow-ref name="trace-start"/>
  <http:request config-ref="Orders_Sapi_Config" method="POST" path="/orders"/>
  <flow-ref name="log-with-correlation-id"/>
</flow>

<sub-flow name="build-status">
  ${tf('Build the order status', '{ orderId: vars.order.id, status: vars.order.status, customerName: vars.customer.name }')}
</sub-flow>`

const PROMOTE_SECRETS = '# encrypted with the key of mule.key\nsapi:\n  client_secret: "![Zr41uLq8Yb7TnA3dHf0sPw==]"\n'
const promoteFiles = {
  [CONFIG]: yml({ http: { port: '8081' }, sapi: { client_id: 'order-fulfilment-papi-client' } }),
  'src/main/resources/config-dev.yaml': ENV_FILE('-sbx', '18273645'),
  'src/main/resources/config-prod.yaml': ENV_FILE('', '19283746'),
  'src/main/resources/secure-dev.yaml': PROMOTE_SECRETS,
  'src/main/resources/secure-prod.yaml': PROMOTE_SECRETS.replace('Zr41uLq8Yb7TnA3dHf0sPw', 'Qn82vXc5Ld0RkT7bGe3Hmw'),
}

const CORR = (flow) => chk('Healthy parts', 'The flow still logs with the correlation ID', { flow, has: '<flow-ref name="log-with-correlation-id"' })
const PROPS = chk('Healthy parts', 'The properties file is still read', { in: 'global.xml', has: '<configuration-properties file="config.yaml"' })
const UNTIL = (type, rest) => `${type}(?:(?!</on-error-propagate>).)*?${rest}`

export const FIX = {
  'p-led-design': {
    after: 'A wrong shortcut',
    app: 'mobile-orders-eapi',
    title: 'Find the layer violation in Studio and fix it',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project mobile-orders-eapi is open, and the Task tab says which layer each flow may talk to. Read the two flows in Configuration XML and ask of each call: is the layer below this one the right target? The project has more than one file, so open global.xml, the error handling file and config.yaml in the Package Explorer too.',
    brief: 'The mobile team built the status screen quickly. `get-my-order-flow` of mobile-orders-eapi reads the Oracle table itself, as the teammate of the lab proposed, while `list-my-orders-flow` asks the Process API as it should. Now Oracle is on its way out and the same query would have to change in two applications.\n\nChange the project so that an Experience API knows no database: the order comes from the Process API, at its status path for the order, and the screen keeps its three fields `orderId`, `status` and `eta`. Remove what only the database needed from the other files of the project. Leave the list flow, the listener paths and the logging as they are.\n\nThe project has the main file, a global file with the connector configurations, a file of shared sub-flows and error handling, and config.yaml.',
    xml: DESIGN_BROKEN,
    fixed: DESIGN_FIXED,
    files: {
      [GLOBAL]: glob([LISTENER, PAPI_CFG, SECURE, ORACLE_CFG].join('\n\n')),
      [ERRORS]: wrapMule(LOGS),
      [CONFIG]: yml({ ...DESIGN_YAML, db: { host: 'ora01.brightmart.lab', port: '1521', instance: 'ORCL', user: 'svc_orders' } }),
    },
    fixedFiles: {
      [GLOBAL]: glob([LISTENER, PAPI_CFG, SECURE].join('\n\n')),
      [CONFIG]: yml(DESIGN_YAML),
    },
    checks: [
      chk('The fix', 'The order flow no longer reads a database', { flow: 'get-my-order-flow', not: '<db:' }),
      chk('The fix', 'The order flow asks the Process API', { flow: 'get-my-order-flow', has: '<http:request[^>]*config-ref="Papi_Config"' }),
      chk('The fix', 'The call goes to the status path of the order', { flow: 'get-my-order-flow', has: '<http:request[^>]*path="[^"]*/orders/[^"]*/status' }),
      chk('The fix', 'The Oracle connection is gone from the global file', { in: 'global.xml', not: '<db:config' }),
      chk('The fix', 'The database properties are gone from config.yaml', { in: 'config.yaml', not: '\\bdb:' }),
      chk('Healthy parts', 'The list flow still asks the Process API', { flow: 'list-my-orders-flow', has: '<http:request[^>]*config-ref="Papi_Config"' }),
      chk('Healthy parts', 'The order listener keeps its path', { flow: 'get-my-order-flow', has: '<http:listener[^>]*path="/my-orders/\\{orderId\\}"' }),
      chk('Healthy parts', 'The mobile answer keeps its three fields', { flow: 'get-my-order-flow', has: 'orderId:.*status:.*eta:' }),
      CORR('get-my-order-flow'),
      PROPS,
      chk('Healthy parts', 'The address of the Process API is a property', { in: 'config.yaml', has: 'papi:\\s*url:' }),
    ],
  },

  'p-led-secure': {
    after: 'Protect the Process API',
    app: 'order-fulfilment-papi',
    title: 'Protect the client secret in Studio',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-fulfilment-papi is open, and the Task tab lists what the review found. Open global.xml and config.yaml in the Package Explorer and follow the client secret from the file that holds it to the header that sends it. The lines of the list tick when the project meets them.',
    brief: 'The security review of Brightmart read the repository of order-fulfilment-papi and found the client secret that the Process API sends to orders-sapi and customers-sapi in config.yaml, in the clear, and in the Git history with it. The client ID is no secret and may stay where it is. The secret of the queue is already encrypted and shows how it is done.\n\nMove the client secret to the encrypted properties file of the project and read it with the secure prefix in both request configurations, so that no file of the project holds it in the clear. Leave the headers, the flows and the key property as they are.\n\nThe project has the main file, a global file with the connector configurations, a file of shared sub-flows and error handling, config.yaml and an encrypted file for the secrets.',
    xml: PAPI_MAIN,
    fixed: PAPI_MAIN,
    files: {
      [GLOBAL]: secureGlobal('${sapi.client_secret}'),
      [ERRORS]: wrapMule(LOGS),
      [CONFIG]: SECURE_BROKEN_YAML,
      'src/main/resources/secure-dev.yaml': SECURE_DEV_BROKEN,
    },
    fixedFiles: {
      [GLOBAL]: secureGlobal('${secure::sapi.client_secret}'),
      [CONFIG]: SECURE_FIXED_YAML,
      'src/main/resources/secure-dev.yaml': SECURE_DEV_FIXED,
    },
    checks: [
      chk('The fix', 'The headers read the client secret with the secure prefix', { in: 'global.xml', has: 'key="client_secret" value="\\$\\{secure::sapi\\.client_secret\\}"' }),
      chk('The fix', 'No request configuration reads the secret without the prefix', { in: 'global.xml', not: '\\$\\{sapi\\.client_secret\\}' }),
      chk('The fix', 'config.yaml no longer holds a client secret', { in: 'config.yaml', not: 'client_secret' }),
      chk('The fix', 'The client secret is in the encrypted file', { in: 'secure-dev.yaml', has: 'sapi:\\s*client_secret:\\s*"!\\[[^\\]]+\\]"' }),
      chk('Healthy parts', 'The secret of the queue stays encrypted', { in: 'secure-dev.yaml', has: 'mq:\\s*client_secret:\\s*"!\\[' }),
      chk('Healthy parts', 'The secure properties configuration reads its key from the runtime', { in: 'global.xml', has: '<secure-properties:config[^>]*key="\\$\\{mule\\.key\\}"' }),
      chk('Healthy parts', 'The key is not in config.yaml', { in: 'config.yaml', not: 'mule\\.key' }),
      chk('Healthy parts', 'The queue reads its secret with the secure prefix', { in: 'global.xml', has: 'clientSecret="\\$\\{secure::mq\\.client_secret\\}"' }),
      chk('Healthy parts', 'The client ID is still a plain property', { in: 'global.xml', has: 'key="client_id" value="\\$\\{sapi\\.client_id\\}"' }),
      chk('Healthy parts', 'The status flow still calls orders and customers', { flow: 'get-order-status-flow', has: 'Orders_Sapi_Config.*Customers_Sapi_Config' }),
      CORR('get-order-status-flow'),
    ],
  },

  'p-led-contract': {
    after: 'Read the two codes',
    app: 'order-fulfilment-papi',
    title: 'Fix the answer to a refused call in Studio',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-fulfilment-papi is open, and the Task tab says what the Process API must answer when orders-sapi refuses its credentials. Open the error handling file in the Package Explorer and read how each kind of error is answered. The lines of the list tick when the project meets them.',
    brief: 'The lab shows that a revoked contract makes orders-sapi answer 401 to the Process API. The error handling of order-fulfilment-papi passes that 401 on to the layer above, so the mobile app and the partner portal are told that their own credentials are wrong, and support starts at the wrong end. The log line is only INFO, so no alert sees it.\n\nChange the error handler of the refused call so that it answers 500, because the credentials of this application failed, and not 401. Log it as an error with the description of the error. Do not let the answer say Unauthorized, give it the correlation ID so that support can find the call. The clause for an unreachable system answers 503 and stays as it is.\n\nThe project has the main file, a global file with the connector configurations, a file of shared sub-flows and error handling, and config.yaml.',
    xml: CONTRACT_MAIN,
    fixed: CONTRACT_MAIN,
    files: {
      [GLOBAL]: contractGlobal,
      [ERRORS]: contractErrors(HANDLER_BROKEN),
      [CONFIG]: CONTRACT_YAML,
    },
    fixedFiles: { [ERRORS]: contractErrors(HANDLER_FIXED) },
    checks: [
      chk('The fix', 'A refused call is no longer answered with 401', { in: 'error-handling', not: UNTIL('HTTP:UNAUTHORIZED', 'value="401"') }),
      chk('The fix', 'A refused call is answered with 500', { in: 'error-handling', has: UNTIL('HTTP:UNAUTHORIZED', 'value="500"') }),
      chk('The fix', 'The refusal is logged as an error', { in: 'error-handling', has: UNTIL('HTTP:UNAUTHORIZED', 'level="ERROR"') }),
      chk('The fix', 'The answer holds the correlation ID', { in: 'error-handling', has: UNTIL('HTTP:UNAUTHORIZED', 'correlationId') }),
      chk('The fix', 'The answer does not say Unauthorized', { in: 'error-handling', not: 'error:\\s*"unauthorized"' }),
      chk('Healthy parts', 'The handler still catches the refused calls', { in: 'error-handling', has: '<on-error-propagate[^>]*type="[^"]*HTTP:UNAUTHORIZED' }),
      chk('Healthy parts', 'An unreachable system is still answered with 503', { in: 'error-handling', has: UNTIL('HTTP:CONNECTIVITY', 'value="503"') }),
      chk('Healthy parts', 'The status flow uses the handler', { flow: 'get-order-status-flow', has: '<error-handler ref="Process_Error_Handler"' }),
      chk('Healthy parts', 'The create flow uses the handler', { flow: 'create-order-flow', has: '<error-handler ref="Process_Error_Handler"' }),
      chk('Healthy parts', 'The calls still send the client ID', { in: 'global.xml', has: 'key="client_id" value="\\$\\{sapi\\.client_id\\}"' }),
      PROPS,
    ],
  },

  'p-led-replace': {
    after: 'Plan the change',
    app: 'orders-sapi',
    title: 'Move orders-sapi to PostgreSQL in Studio',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project orders-sapi is open, and the Task tab lists what release 2.0.0 must change and what it must keep. Open the main file, global.xml, config.yaml and pom.xml and look for every place that knows the product Oracle: the connection, the driver, the port and the dialect of the SQL. The lines of the list tick when the project meets them.',
    brief: 'The orders move from Oracle to PostgreSQL. orders-sapi is the only application that knows the database, and the layers above must not notice. Release 2.0.0 is the same project with a new database behind it.\n\nChange the Database config to a PostgreSQL connection with its driver class and a JDBC address built from the host, port and name properties. Change the dependency of the project to the PostgreSQL driver, and the properties to the PostgreSQL port and database name. Rewrite the SQL of both flows with what PostgreSQL has: no ROWNUM, NVL or SYSDATE. The listener paths and the fields of the answers are the contract, so they do not change.\n\nThe project has the main file, a global file with the connector configurations, a file of shared sub-flows and error handling, config.yaml and the pom.xml with the driver.',
    xml: ORDERS_BROKEN,
    fixed: ORDERS_FIXED,
    files: {
      [GLOBAL]: dbGlobal(ORACLE_CONN),
      [ERRORS]: wrapMule(LOGS),
      [CONFIG]: yml({ http: { port: '8081' }, db: { host: 'ora01.brightmart.lab', port: '1521', instance: 'ORCL', user: 'svc_orders' } }),
      'pom.xml': POM('orders-sapi', dep('com.oracle.database.jdbc', 'ojdbc8', '19.3.0.0')),
    },
    fixedFiles: {
      [GLOBAL]: dbGlobal(PG_CONN),
      [CONFIG]: yml({ http: { port: '8081' }, db: { host: 'pg01.brightmart.lab', port: '5432', name: 'orders', user: 'svc_orders' } }),
      'pom.xml': POM('orders-sapi', dep('org.postgresql', 'postgresql', '42.7.3')),
    },
    checks: [
      chk('The fix', 'The Database config uses the PostgreSQL driver class', { in: 'global.xml', has: '<db:generic-connection[^>]*driverClassName="org\\.postgresql\\.Driver"' }),
      chk('The fix', 'The JDBC address is built from host, port and name', { in: 'global.xml', has: 'url="jdbc:postgresql://\\$\\{db\\.host\\}:\\$\\{db\\.port\\}/\\$\\{db\\.name\\}"' }),
      chk('The fix', 'The Oracle connection is gone', { in: 'global.xml', not: '<db:oracle-connection' }),
      chk('The fix', 'The project depends on the PostgreSQL driver', { in: 'pom.xml', has: '<artifactId>postgresql</artifactId>' }),
      chk('The fix', 'The Oracle driver is no longer a dependency', { in: 'pom.xml', not: 'ojdbc|oracle' }),
      chk('The fix', 'config.yaml has the PostgreSQL port and a database name', { in: 'config.yaml', has: 'port: "5432".*name: "' }),
      chk('The fix', 'config.yaml has no Oracle instance', { in: 'config.yaml', not: 'instance:' }),
      chk('The fix', 'No SQL uses ROWNUM, NVL or SYSDATE', { not: 'ROWNUM|NVL\\(|SYSDATE' }),
      chk('The fix', 'The single order is limited the PostgreSQL way', { flow: 'get-order-flow', has: 'LIMIT 1' }),
      chk('Healthy parts', 'The order listener keeps its path', { flow: 'get-order-flow', has: '<http:listener[^>]*path="/orders/\\{orderId\\}"' }),
      chk('Healthy parts', 'The order keeps the fields of the contract', { flow: 'order-to-contract', has: 'orderId:.*customerId:.*status:.*total:' }),
      chk('Healthy parts', 'The password is still read with the secure prefix', { in: 'global.xml', has: 'password="\\$\\{secure::db\\.password\\}"' }),
      CORR('get-order-flow'),
      PROPS,
    ],
  },

  'p-led-promote': {
    after: 'Read the Production credentials',
    app: 'order-fulfilment-papi',
    title: 'Make one jar promote through the environments in Studio',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-fulfilment-papi is open, and the Task tab says that one jar must read the properties of the environment it runs in. Open global.xml and the files of the resources folder and see which file each environment reads. The lines of the list tick when the project meets them.',
    brief: 'order-fulfilment-papi has a properties file for each environment: config-dev.yaml with the Sandbox addresses, config-prod.yaml with the Production addresses, and an encrypted file for each. The jar that went to Production still answered from Sandbox customers and nothing showed an error, because the global file names the dev files, whatever the environment is.\n\nChange the global file so that the properties files and the encrypted files are named with the placeholder for the environment, so that the same jar reads the dev files in Sandbox and the prod files in Production, and the property env of Runtime Manager tells which. Keep dev as the default for a run on a laptop. Do not copy the Production addresses into the dev file or the other way round.\n\nThe project has the main file, a global file with the connector configurations, a file of shared sub-flows and error handling, config.yaml for what is the same everywhere, and a pair of files for each environment.',
    xml: PROMOTE_MAIN,
    fixed: PROMOTE_MAIN,
    files: {
      [GLOBAL]: promoteGlobal('<configuration-properties file="config.yaml"/>\n<configuration-properties file="config-dev.yaml"/>', PROMOTE_SECURE('secure-dev.yaml')),
      [ERRORS]: wrapMule(LOGS),
      ...promoteFiles,
    },
    fixedFiles: {
      [GLOBAL]: promoteGlobal('<configuration-properties file="config.yaml"/>\n<configuration-properties file="config-${env}.yaml"/>', PROMOTE_SECURE('secure-${env}.yaml')),
    },
    checks: [
      chk('The fix', 'The properties file is named with the environment', { in: 'global.xml', has: '<configuration-properties[^>]*file="config-\\$\\{env\\}\\.yaml"' }),
      chk('The fix', 'The encrypted file is named with the environment', { in: 'global.xml', has: '<secure-properties:config[^>]*file="secure-\\$\\{env\\}\\.yaml"' }),
      chk('The fix', 'No file of one environment is named in the global file', { in: 'global.xml', not: 'file="[^"]*-(dev|prod|test|sbx)\\.yaml"' }),
      chk('Healthy parts', 'Dev stays the default environment', { in: 'global.xml', has: '<global-property name="env" value="dev"' }),
      chk('Healthy parts', 'The shared config.yaml is still read', { in: 'global.xml', has: '<configuration-properties file="config.yaml"' }),
      chk('Healthy parts', 'The dev file holds the Sandbox addresses', { in: 'config-dev.yaml', has: 'sbx' }),
      chk('Healthy parts', 'The prod file has no Sandbox address', { in: 'config-prod.yaml', not: 'sbx' }),
      chk('Healthy parts', 'The prod file holds the addresses of orders and customers', { in: 'config-prod.yaml', has: 'customers:\\s*url:.*orders:\\s*url:' }),
      chk('Healthy parts', 'No environment file holds a client secret in the clear', { in: 'config-', not: 'client_secret' }),
      chk('Healthy parts', 'The prod encrypted file has the client secret', { in: 'secure-prod.yaml', has: 'client_secret:\\s*"!\\[' }),
      chk('Healthy parts', 'The addresses are read from properties', { in: 'global.xml', has: 'url="\\$\\{customers\\.url\\}".*url="\\$\\{orders\\.url\\}"' }),
      CORR('get-order-status-flow'),
    ],
  },
}

// ---- Run and Debug: the backend of each lab, the failure cases, the requests and what the fixed project must answer
const get = (path, query) => ({ http: { method: 'GET', path, ...(query && { query }) } })
const post = { http: { method: 'POST', path: '/orders', body: { customerId: 'C-100', sku: 'SKU-1001', quantity: 1 } } }
const api = (method, path, body, status = 200) => ({ method, path, respond: { status, body } })
const refused = (method, path) => ({ method, path, respond: { fault: 'CONNECTIVITY' } })
const run = (label, trigger, expect, c) => ({ label, ...(c && { case: c }), trigger, expect })
const status = get('/orders/ORD-1001/status')
const papiApis = [
  api('GET', '/orders/{id}', { id: 'ORD-1001', status: 'PICKING', customerId: 'C-100' }),
  api('GET', '/customers/{id}', { name: 'Dana Reyes' }),
  api('POST', '/orders', { orderId: 'ORD-1004', status: 'NEW' }, 201),
]
const papiRequests = [{ label: 'Status of order ORD-1001', ...status }, { label: 'Create an order', ...post }]
const mine = get('/my-orders/ORD-1001')
const order = get('/orders/ORD-1001')
const list = get('/orders', { customerId: 'C-100' })

const RUNS = {
  'p-led-design': {
    scenario: {
      systems: {
        db: { tables: { orders: { key: 'order_id', rows: [{ order_id: 'ORD-1001', status: 'SHIPPED', eta: '2026-11-14' }] } } },
        http: [api('GET', '/orders/{id}/status', { orderId: 'ORD-1001', status: 'SHIPPED', eta: '2026-11-14' }), api('GET', '/orders', [{ orderId: 'ORD-1001', status: 'SHIPPED' }])],
      },
    },
    cases: [
      { label: 'Oracle is switched off', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } },
      { label: 'The Process API does not answer', patch: { systems: { http: [refused('GET', '/orders/{id}/status')] } } },
    ],
    requests: [{ label: 'One order for the mobile app', ...mine }, { label: 'The orders of a customer', ...get('/my-orders', { customerId: 'C-100' }) }],
    runs: [
      run('The order comes from the Process API', mine, { status: 200, bodyHas: 'ORD-1001.*SHIPPED.*2026-11-14' }),
      run('The screen no longer depends on Oracle', mine, { status: 200, bodyHas: 'SHIPPED' }, 'Oracle is switched off'),
      run('The Process API is down', mine, { status: 500, logHas: 'HTTP:CONNECTIVITY' }, 'The Process API does not answer'),
    ],
  },
  'p-led-secure': {
    scenario: { systems: { http: papiApis } },
    cases: [{ label: 'orders-sapi refuses the client secret', patch: { systems: { http: [api('GET', '/orders/{id}', { error: 'invalid client' }, 401)] } } }],
    requests: papiRequests,
    runs: [
      run('The status still works with the secret moved', status, { status: 200, bodyHas: 'Dana Reyes' }),
      run('A new order is still sent', post, { status: 200, bodyHas: 'ORD-1004' }),
      run('A wrong secret is refused', status, { status: 401, logHas: 'HTTP:UNAUTHORIZED' }, 'orders-sapi refuses the client secret'),
    ],
  },
  'p-led-contract': {
    scenario: { systems: { http: papiApis } },
    cases: [
      { label: 'orders-sapi refuses the credentials (401)', patch: { systems: { http: [api('GET', '/orders/{id}', { error: 'invalid client' }, 401)] } } },
      { label: 'orders-sapi does not answer', patch: { systems: { http: [refused('GET', '/orders/{id}')] } } },
    ],
    requests: papiRequests,
    runs: [
      run('A healthy status', status, { status: 200, bodyHas: 'Dana Reyes' }),
      run('A refused call is answered with 500', status, { status: 500, bodyHas: 'order-status-unavailable.*correlationId', logHas: 'refused the credentials', handled: 'HTTP:UNAUTHORIZED' }, 'orders-sapi refuses the credentials (401)'),
      run('An unreachable system is still 503', status, { status: 503, bodyHas: 'system-api-unavailable', handled: 'HTTP:CONNECTIVITY' }, 'orders-sapi does not answer'),
    ],
  },
  'p-led-replace': {
    scenario: {
      systems: {
        db: {
          tables: { orders: { key: 'order_id', rows: [{ order_id: 'ORD-1001', customer_id: 'C-100', status: 'SHIPPED', total: 59.9, created: '2026-11-10T09:00:00Z' }, { order_id: 'ORD-1002', customer_id: 'C-100', status: null, total: 120, created: '2026-11-12T09:00:00Z' }] } },
          // the database is now PostgreSQL, which rejects the Oracle words
          failWhen: [
            { match: 'ROWNUM', description: 'ERROR: column "rownum" does not exist' },
            { match: 'NVL(', description: 'ERROR: function nvl(character varying, unknown) does not exist' },
            { match: 'SYSDATE', description: 'ERROR: column "sysdate" does not exist' },
          ],
        },
      },
    },
    cases: [{ label: 'PostgreSQL does not answer', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } }],
    requests: [{ label: 'Order ORD-1001', ...order }, { label: 'Order ORD-1002, no status yet', ...get('/orders/ORD-1002') }, { label: 'Orders of customer C-100', ...list }],
    runs: [
      run('One order with the fields of the contract', order, { status: 200, bodyHas: 'orderId.*ORD-1001.*customerId.*C-100.*SHIPPED' }),
      run('A missing status reads NEW', get('/orders/ORD-1002'), { status: 200, bodyHas: 'NEW' }),
      run('The recent orders of a customer', list, { status: 200, bodyHas: 'ORD-1001.*ORD-1002' }),
      run('The database is down', order, { status: 500, logHas: 'DB:CONNECTIVITY' }, 'PostgreSQL does not answer'),
    ],
  },
  'p-led-promote': {
    scenario: { systems: { http: papiApis } },
    cases: [{ label: 'customers-sapi does not answer', patch: { systems: { http: [refused('GET', '/customers/{id}')] } } }],
    requests: papiRequests,
    runs: [
      run('The status is built from orders and customers', status, { status: 200, bodyHas: 'Dana Reyes' }),
      run('A new order is sent', post, { status: 200, bodyHas: 'ORD-1004' }),
      run('customers-sapi is down', status, { status: 500, logHas: 'HTTP:CONNECTIVITY' }, 'customers-sapi does not answer'),
    ],
  },
}
for (const [id, r] of Object.entries(RUNS)) Object.assign(FIX[id], r)
