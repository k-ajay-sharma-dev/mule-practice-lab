// Project tasks of the lab p-led-build: ten APIs, each a project of several Mule files. The facts of each API (paths, backends,
// property names, who calls whom) are copied here from the lab, and one generator for each layer writes the files, so the
// ten projects are consistent but each one has its own resources, tables, joins and failure cases.
import { chk } from './kit.js'

// ---------- helpers ----------

const rx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const P = (s) => s.replace(/§\{/g, '${') // §{name} is the placeholder ${name} of Mule (kept out of the template strings)
const all = (...pats) => `^${pats.map((p) => `(?=.*${p})`).join('')}`
const laf = (...p) => p.map((x) => `(?=(?:(?!</(?:sub-)?flow>).)*?${x})`).join('')
const seq = (a, b) => `${a}(?:(?!</(?:sub-)?flow>).)*?${b}`
const cap = (s) => s[0].toUpperCase() + s.slice(1)
const ph = (k) => rx(`\${${k}}`)
const pp = (k) => rx(`p('${k}')`)

const URI = { ee: 'http://www.mulesoft.org/schema/mule/ee/core', apikit: 'http://www.mulesoft.org/schema/mule/mule-apikit' }
function mule(body) {
  const prefixes = [...new Set([...body.matchAll(/<(\w[\w-]*):/g)].map((m) => m[1]))].filter((p) => p !== 'xml')
  const uri = (p) => URI[p] ?? `http://www.mulesoft.org/schema/mule/${p}`
  const decl = prefixes.map((p) => `xmlns:${p}="${uri(p)}"`)
  const loc = ['http://www.mulesoft.org/schema/mule/core http://www.mulesoft.org/schema/mule/core/current/mule.xsd', ...prefixes.map((p) => `${uri(p)} ${uri(p)}/current/mule-${p}.xsd`)]
  return P(`<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      ${decl.join('\n      ')}
      xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
      xsi:schemaLocation="${loc.join('\n        ')}">

${body.trim()}

</mule>
`)
}

// indents every line but the lines of a CDATA section (DataWeave must stay as it is)
function ind(t, n) {
  let open = false
  return t
    .split('\n')
    .map((l) => {
      const out = open || !l ? l : ' '.repeat(n) + l
      if (l.includes('<![CDATA[') && !l.includes(']]>')) open = true
      else if (open && l.includes(']]>')) open = false
      return out
    })
    .join('\n')
}
const join = (parts, n = 2) => parts.map((x) => ind(x, n)).join('\n')

const dw = (script) => `<ee:transform>
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${script}]]></ee:set-payload>
  </ee:message>
</ee:transform>`

const recon = `<reconnection>
  <reconnect frequency="§{retry.interval}" count="§{retry.count}"/>
</reconnection>`
const akName = (asset, m, path) => `${m}:${path.replace(/\//g, '\\').replace(/\{(\w+)\}/g, '($1)')}:${asset}-config`
const NOTE = '<![CDATA['

// ---------- the pieces every layer shares ----------

const listener = `<http:listener-config name="httpListenerConfig">
  <http:listener-connection host="0.0.0.0" port="§{http.port}"/>
</http:listener-config>`

const baseGlobal = `<configuration-properties file="config.yaml"/>
<configuration defaultErrorHandler-ref="global-error-handler"/>`

const corrSub = `<sub-flow name="set-correlation-header">
  <set-variable variableName="outboundHeaders" value="#[{ 'X-Correlation-ID': correlationId }]"/>
</sub-flow>`

const logSubs = (app) => `<sub-flow name="log-request">
  <logger level="INFO" category="${app}" message="#['REQUEST ' ++ (attributes.method default '') ++ ' ' ++ (attributes.requestPath default '') ++ ' correlationId=' ++ correlationId]"/>
</sub-flow>

<sub-flow name="log-response">
  <logger level="INFO" category="${app}" message="#['RESPONSE status=' ++ ((vars.httpStatus default 200) as String) ++ ' correlationId=' ++ correlationId]"/>
  <flow-ref name="set-correlation-header"/>
</sub-flow>`

const errorSub = (app, friendly) => `<sub-flow name="build-error-response">
  <logger level="ERROR" category="${app}" message="#['FAILED status=' ++ ((vars.httpStatus default 500) as String) ++ ' reason=' ++ (error.description default '') ++ ' correlationId=' ++ correlationId]"/>
${ind(dw(friendly ? '{ message: vars.errorMessage default "Something went wrong, please try again", correlationId: correlationId }' : '{ error: { status: vars.httpStatus default 500, code: error.errorType.identifier default "ERROR", message: vars.errorMessage default "Unexpected error" }, correlationId: correlationId }'), 2)}
  <flow-ref name="set-correlation-header"/>
</sub-flow>`

const handler = (types, status, message, { propagate = false, log = '' } = {}) => `<on-error-${propagate ? 'propagate' : 'continue'} type="${types}" enableNotifications="true" logException="true">
  <set-variable variableName="httpStatus" value="${status}"/>
  <set-variable variableName="errorMessage" value="${message}"/>
${log ? `  ${log}\n` : ''}  <flow-ref name="build-error-response"/>
</on-error-${propagate ? 'propagate' : 'continue'}>`
const errorFile = (hs, sub) => mule(`<error-handler name="global-error-handler">\n${join(hs)}\n</error-handler>\n\n${sub}`)

// the handler of this error type answers this status
const hnd = (type, status) => `<on-error-(?:continue|propagate)[^>]*type="[^"]*${rx(type)}[^"]*"(?:(?!</on-error-(?:continue|propagate)>).)*?\\b${status}\\b`

const mainFile = (asset, ops) => mule(`<apikit:config name="${asset}-config" api="resource::com.brightmart:${asset}:1.0.0:raml:zip:${asset}.raml" outboundHeadersMapName="outboundHeaders" httpStatusVarName="httpStatus"/>

<api-gateway:autodiscovery apiId="§{api.id}" flowRef="${asset}-main"/>

<flow name="${asset}-main">
  <http:listener config-ref="httpListenerConfig" path="/api/*">
    <http:response statusCode="#[vars.httpStatus default 200]">
      <http:headers>#[vars.outboundHeaders default {}]</http:headers>
    </http:response>
    <http:error-response statusCode="#[vars.httpStatus default 500]">
      <http:body>#[payload]</http:body>
      <http:headers>#[vars.outboundHeaders default {}]</http:headers>
    </http:error-response>
  </http:listener>
  <apikit:router config-ref="${asset}-config"/>
</flow>

${ops.map((o) => `<flow name="${akName(asset, o.m, o.path)}">\n  <flow-ref name="${o.name}-impl"/>\n</flow>`).join('\n\n')}`)

const yaml = (o) => Object.entries(o).map(([k, v]) => (typeof v === 'object' ? `${k}:\n${Object.entries(v).map(([k2, v2]) => (typeof v2 === 'object' ? `  ${k2}:\n${Object.entries(v2).map(([k3, v3]) => `    ${k3}: ${v3}`).join('\n')}` : `  ${k2}: ${v2}`)).join('\n')}` : `${k}: ${v}`)).join('\n') + '\n'

// the part of the checks every layer has
function commonChecks(asset, ops, file0) {
  const c = []
  const flowCheck = (op) => chk(`Flow ${op.name}-impl`, `The flow APIkit generated for ${op.m.toUpperCase()} ${op.path} calls ${op.name}-impl with flow-ref`, { flow: akName(asset, op.m, op.path), has: `<flow-ref name="${op.name}-impl"` })
  return { c, flowCheck, file0 }
}

// the call to a lower API, for the Process and Experience layers
const SUF = { Process: 'sapi', Experience: 'papi' }
const CALLS = {
  customer: { cfg: 'Customer_SAPI_Config', what: 'Customer System API' },
  order: { cfg: 'Order_SAPI_Config', what: 'Order System API' },
  inventory: { cfg: 'Inventory_SAPI_Config', what: 'Inventory System API' },
  loyalty: { cfg: 'Loyalty_SAPI_Config', what: 'Loyalty System API' },
  catalog: { cfg: 'Catalog_SAPI_Config', what: 'Catalog System API' },
  customer360: { cfg: 'Customer360_PAPI_Config', what: 'Customer 360 Process API' },
  availability: { cfg: 'Availability_PAPI_Config', what: 'Product Availability Process API' },
  fulfilment: { cfg: 'Fulfilment_PAPI_Config', what: 'Order Fulfilment Process API' },
}
const subOf = (k, layer) => `call-${k}-${SUF[layer]}`
const reqCfg = (k, layer) => `<http:request-config name="${CALLS[k].cfg}" basePath="/api" responseTimeout="${layer === 'Process' ? '§{http.responseTimeout}' : '§{http.timeout}'}">
  <http:request-connection protocol="HTTPS" host="§{${k}.host}" port="§{${k}.port}" maxConnections="§{http.maxConnections}">
    ${recon.replace(/\n/g, '\n    ')}
  </http:request-connection>
</http:request-config>`
const requestOf = (k, layer, method) => `<http:request config-ref="${CALLS[k].cfg}" method="${method}" path="#[vars.sapiPath]">
  <http:headers>#[{ 'client_id': p('${SUF[layer]}.client_id'), 'client_secret': p('secure::${SUF[layer]}.client_secret'), 'X-Correlation-ID': correlationId }]</http:headers>
  <http:response-validator>
    <http:success-status-code-validator values="200..299,400,404"/>
  </http:response-validator>
</http:request>`
const callHelper = (k, layer) => `<sub-flow name="${subOf(k, layer)}">
  <choice>
    <when expression="#[(vars.sapiMethod default 'GET') == 'GET']">
      <until-successful maxRetries="§{retry.count}" millisBetweenRetries="§{retry.interval}">
${ind(requestOf(k, layer, 'GET'), 8)}
      </until-successful>
    </when>
    <otherwise>
${ind(requestOf(k, layer, '#[vars.sapiMethod]'), 6)}
    </otherwise>
  </choice>
  <choice>
    <when expression="#[attributes.statusCode == 404]">
      <raise-error type="APP:NOT_FOUND" description="The ${CALLS[k].what} found nothing"/>
    </when>
    <when expression="#[attributes.statusCode == 400]">
      <raise-error type="APP:BAD_REQUEST" description="The ${CALLS[k].what} refused the request"/>
    </when>
  </choice>
</sub-flow>`
const callStep = (k, layer, path, into, method = 'GET') => `<set-variable variableName="sapiMethod" value="${method}"/>
<set-variable variableName="sapiPath" value="${path}"/>
<flow-ref name="${subOf(k, layer)}"/>${into ? `\n<set-variable variableName="${into}" value="#[payload]"/>` : ''}`
const uriVar = (v) => `<set-variable variableName="${v}" value="#[attributes.uriParams.${v}]"/>`
const raise = (cond, type, text) => `<choice>
  <when expression="${cond}">
    <raise-error type="${type}" description="${text}"/>
  </when>
</choice>`

// ---------- System APIs ----------

const SYS = [
  {
    key: 'customer', asset: 'brightmart-customer-system-api', title: 'Customer System API', kind: 'mssql', cfg: 'Customer_Database_Config', dbName: 'customers', where: 'SQL Server database',
    files: [
      {
        file: 'customers-flows.xml',
        ops: [
          { name: 'get-customer', m: 'get', path: '/customers/{customerId}', kind: 'one', param: 'customerId', pattern: '^C-\\d+$', table: 'customers', noun: 'customer', fields: ['customerId', 'name', 'email', 'tier'], sql: 'SELECT customer_id AS customerId, name, email, tier FROM customers WHERE customer_id = :customerId' },
          { name: 'get-customer-addresses', m: 'get', path: '/customers/{customerId}/addresses', kind: 'many', param: 'customerId', pattern: '^C-\\d+$', table: 'customer_addresses', noun: 'address', fields: ['customerId', 'type', 'street', 'city'], sql: 'SELECT customer_id AS customerId, address_type AS type, street, city FROM customer_addresses WHERE customer_id = :customerId' },
        ],
      },
    ],
  },
  {
    key: 'order', asset: 'brightmart-order-system-api', title: 'Order System API', kind: 'oracle', cfg: 'Order_Database_Config', dbName: 'ORDERS', where: 'Oracle database',
    files: [
      {
        file: 'orders-flows.xml',
        ops: [
          { name: 'get-order', m: 'get', path: '/orders/{orderId}', kind: 'one', param: 'orderId', pattern: '^O-\\d+$', table: 'orders', noun: 'order', fields: ['orderId', 'status', 'customerId', 'sku', 'total'], sql: 'SELECT order_id AS orderId, status, customer_id AS customerId, sku, total FROM orders WHERE order_id = :orderId' },
          { name: 'create-order', m: 'post', path: '/orders', kind: 'insert', table: 'orders', noun: 'order', var: 'order', required: ['customerId', 'sku', 'quantity'], cols: [['customer_id', 'customerId'], ['sku', 'sku'], ['quantity', 'quantity'], ['reservation_id', 'reservationId']], key: 'ORDER_ID', answer: 'orderId' },
        ],
      },
      {
        file: 'order-history-flows.xml',
        ops: [{ name: 'get-order-history', m: 'get', path: '/order-history/{customerId}', kind: 'many', param: 'customerId', pattern: '^C-\\d+$', table: 'orders', noun: 'order', fields: ['orderId', 'total', 'status'], sql: 'SELECT order_id AS orderId, total, status FROM orders WHERE customer_id = :customerId ORDER BY created_at DESC' }],
      },
    ],
  },
  {
    key: 'inventory', asset: 'brightmart-inventory-system-api', title: 'Inventory System API', kind: 'postgres', cfg: 'Inventory_Database_Config', dbName: 'stock', where: 'PostgreSQL database', conflict: true,
    files: [
      {
        file: 'stock-flows.xml',
        ops: [{ name: 'get-stock', m: 'get', path: '/stock/{sku}', kind: 'one', param: 'sku', pattern: '^SKU-\\d+$', table: 'stock', noun: 'product', fields: ['sku', 'available', 'warehouse'], sql: 'SELECT sku, available, warehouse FROM stock WHERE sku = :sku' }],
      },
      { file: 'reservations-flows.xml', ops: [{ name: 'create-reservation', m: 'post', path: '/reservations', kind: 'reserve', table: 'reservations', noun: 'reservation', param: 'sku' }] },
    ],
  },
  {
    key: 'catalog', asset: 'brightmart-catalog-system-api', title: 'Catalog System API', kind: 'sftp', cfg: 'Catalog_SFTP_Config', where: 'catalog file on the SFTP server',
    files: [
      {
        file: 'products-flows.xml',
        ops: [
          { name: 'list-products', m: 'get', path: '/products', kind: 'many', table: 'products', noun: 'product', fields: ['sku', 'name', 'price', 'category'] },
          { name: 'get-product', m: 'get', path: '/products/{sku}', kind: 'one', param: 'sku', pattern: '^SKU-\\d+$', table: 'products', noun: 'product', fields: ['sku', 'name', 'price', 'category'] },
        ],
      },
    ],
  },
  {
    key: 'loyalty', asset: 'brightmart-loyalty-system-api', title: 'Loyalty System API', kind: 'mssql', cfg: 'Loyalty_Database_Config', dbName: 'loyalty', where: 'loyalty SQL Server database',
    files: [
      {
        file: 'points-flows.xml',
        ops: [{ name: 'get-member-points', m: 'get', path: '/members/{customerId}/points', kind: 'one', param: 'customerId', pattern: '^C-\\d+$', table: 'loyalty_members', noun: 'member', fields: ['customerId', 'points', 'level'], sql: 'SELECT customer_id AS customerId, points, level FROM loyalty_members WHERE customer_id = :customerId' }],
      },
      {
        file: 'rewards-flows.xml',
        ops: [{ name: 'get-member-rewards', m: 'get', path: '/members/{customerId}/rewards', kind: 'many', param: 'customerId', pattern: '^C-\\d+$', table: 'loyalty_rewards', noun: 'reward', fields: ['reward', 'cost'], sql: 'SELECT r.reward, r.cost FROM loyalty_rewards r JOIN loyalty_members m ON m.level = r.min_level WHERE m.customer_id = :customerId AND r.cost &lt;= m.points' }],
      },
    ],
  },
]

const sysConn = (s) => {
  const base = 'user="§{db.user}" password="§{secure::db.password}"'
  const pool = '<db:pooling-profile maxPoolSize="§{db.pool.max}" minPoolSize="§{db.pool.min}"/>'
  const inner = `${recon}\n${pool}`
  const open = {
    mssql: `<db:mssql-connection host="§{db.host}" port="1433" ${base} databaseName="§{db.name}">`,
    oracle: `<db:oracle-connection host="§{db.host}" port="1521" ${base} instance="§{db.name}">`,
    postgres: `<db:generic-connection url="jdbc:postgresql://§{db.host}:5432/§{db.name}" driverClassName="org.postgresql.Driver" ${base}>`,
  }[s.kind]
  const tag = open.slice(1, open.indexOf(' '))
  return `<db:config name="${s.cfg}">\n  ${open}\n${ind(inner, 4)}\n  </${tag}>\n</db:config>`
}
const sysGlobal = (s) =>
  mule(
    join([
      baseGlobal,
      listener,
      s.kind === 'sftp'
        ? `<sftp:config name="${s.cfg}">
  <sftp:connection host="§{sftp.host}" port="22" username="§{sftp.user}" password="§{secure::sftp.password}" connectionTimeout="§{sftp.connectionTimeout}" connectionTimeoutUnit="SECONDS">
${ind(recon, 4)}
  </sftp:connection>
</sftp:config>`
        : sysConn(s),
      corrSub,
    ], 0).replace(/\n(?=<)/g, '\n\n'),
  )

function selectOp(s, o) {
  const p = o.param
  const read =
    s.kind === 'sftp'
      ? `<sftp:read config-ref="${s.cfg}" path="§{catalog.file}"/>\n${dw(p ? `payload filter ($.${p} == vars.${p})` : 'payload').replace('output application/json', 'input payload application/csv separator=";"\noutput application/json')}`
      : `<db:select config-ref="${s.cfg}" queryTimeout="§{db.queryTimeout}">\n  <db:sql>${o.sql}</db:sql>\n  <db:input-parameters>#[{ ${p}: vars.${p} }]</db:input-parameters>\n</db:select>`
  const shape = o.kind === 'one' ? `{ ${o.fields.map((f) => `${f}: payload[0].${f}`).join(', ')} }` : `payload map (row) -> { ${o.fields.map((f) => `${f}: row.${f}`).join(', ')} }`
  return `<flow name="${o.name}-impl">
  <flow-ref name="log-request"/>
${p ? `${ind(uriVar(p), 2)}\n${ind(raise(`#[not (vars.${p} matches /${o.pattern}/)]`, 'APP:BAD_REQUEST', `#['Invalid ${p} ' ++ vars.${p}]`), 2)}\n` : ''}${ind(read, 2)}
${ind(raise('#[isEmpty(payload)]', 'APP:NOT_FOUND', `No ${o.noun} found`), 2)}
${ind(dw(shape), 2)}
  <flow-ref name="log-response"/>
</flow>`
}
function insertOp(s, o) {
  return `<flow name="${o.name}-impl">
  <flow-ref name="log-request"/>
  <set-variable variableName="${o.var}" value="#[payload]"/>
${ind(raise(`#[${o.required.map((f) => `vars.${o.var}.${f} == null`).join(' or ')}]`, 'APP:BAD_REQUEST', `${o.required.join(', ')} are required`), 2)}
  <db:insert config-ref="${s.cfg}" autoGenerateKeys="true" queryTimeout="§{db.queryTimeout}">
    <db:sql>INSERT INTO ${o.table} (${o.cols.map((c) => c[0]).join(', ')}, status) VALUES (${o.cols.map((c) => `:${c[1]}`).join(', ')}, 'NEW')</db:sql>
    <db:input-parameters>#[{ ${o.cols.map((c) => `${c[1]}: (vars.${o.var}.${c[1]} default null)`).join(', ')} }]</db:input-parameters>
  </db:insert>
  <set-variable variableName="httpStatus" value="201"/>
${ind(dw(`{ ${o.answer}: payload.generatedKeys.${o.key} default null, customerId: vars.${o.var}.customerId }`), 2)}
  <flow-ref name="log-response"/>
</flow>`
}
function reserveOp(s, o) {
  return `<flow name="${o.name}-impl">
  <flow-ref name="log-request"/>
  <set-variable variableName="reservation" value="#[payload]"/>
${ind(raise('#[vars.reservation.sku == null or vars.reservation.quantity == null]', 'APP:BAD_REQUEST', 'sku and quantity are required'), 2)}
  <db:select config-ref="${s.cfg}" queryTimeout="§{db.queryTimeout}">
    <db:sql>SELECT available FROM stock WHERE sku = :sku</db:sql>
    <db:input-parameters>#[{ sku: vars.reservation.sku }]</db:input-parameters>
  </db:select>
${ind(raise('#[isEmpty(payload)]', 'APP:NOT_FOUND', 'No product found'), 2)}
${ind(raise('#[payload[0].available &lt; vars.reservation.quantity]', 'APP:CONFLICT', 'Not enough stock'), 2)}
  <try transactionalAction="ALWAYS_BEGIN">
    <db:insert config-ref="${s.cfg}" autoGenerateKeys="true">
      <db:sql>INSERT INTO reservations (sku, quantity, customer_id) VALUES (:sku, :quantity, :customerId)</db:sql>
      <db:input-parameters>#[{ sku: vars.reservation.sku, quantity: vars.reservation.quantity, customerId: (vars.reservation.customerId default null) }]</db:input-parameters>
    </db:insert>
    <set-variable variableName="reservationId" value="#[payload.generatedKeys.reservation_id]"/>
    <db:update config-ref="${s.cfg}">
      <db:sql>UPDATE stock SET available = available - :quantity WHERE sku = :sku</db:sql>
      <db:input-parameters>#[{ sku: vars.reservation.sku, quantity: vars.reservation.quantity }]</db:input-parameters>
    </db:update>
  </try>
  <set-variable variableName="httpStatus" value="201"/>
${ind(dw('{ reservationId: vars.reservationId, sku: vars.reservation.sku, quantity: vars.reservation.quantity }'), 2)}
  <flow-ref name="log-response"/>
</flow>`
}
const sysOpXml = (s, o) => (o.kind === 'insert' ? insertOp(s, o) : o.kind === 'reserve' ? reserveOp(s, o) : selectOp(s, o))

function sysProject(s) {
  const ops = s.files.flatMap((f) => f.ops)
  const sftp = s.kind === 'sftp'
  const down = sftp ? 'SFTP:CONNECTIVITY' : 'DB:CONNECTIVITY'
  const query = sftp ? 'SFTP:FILE_DOESNT_EXIST' : 'DB:QUERY_EXECUTION'
  const hs = [
    handler('APIKIT:BAD_REQUEST, APP:BAD_REQUEST', 400, 'The request is not valid'),
    handler('APIKIT:NOT_FOUND, APP:NOT_FOUND', 404, 'Nothing was found'),
    ...(s.conflict ? [handler('APP:CONFLICT', 409, 'Not enough stock for this reservation')] : []),
    handler(down, 503, sftp ? 'The catalog file server is not available, try again later' : `The ${s.where} is not available, try again later`),
    handler(query, 500, sftp ? 'The catalog file is missing on the server' : 'The query failed'),
    handler('ANY', 500, 'Unexpected error'),
  ]
  const files = {
    [`src/main/mule/${s.asset}.xml`]: mainFile(s.asset, ops),
    'src/main/mule/global.xml': sysGlobal(s),
    'src/main/mule/error-handling.xml': errorFile(hs, errorSub(s.asset, false)),
    'src/main/mule/common.xml': mule(join([logSubs(s.asset)], 0).replace(/\n(?=<sub-flow)/g, '\n\n')),
    'src/main/resources/config.yaml': yaml({
      http: { port: '"8081"' },
      ...(sftp ? { sftp: { connectionTimeout: '"10"' }, catalog: { file: '/catalog/products.csv' } } : { db: { name: s.dbName, queryTimeout: '"10"', pool: { max: '"10"', min: '"2"' } } }),
      retry: { count: '"3"', interval: '"2000"' },
    }),
  }
  for (const f of s.files) files[`src/main/mule/${f.file}`] = mule(f.ops.map((o) => sysOpXml(s, o)).join('\n\n'))

  const F = 'Project files'
  const c = []
  c.push(chk(F, 'Create src/main/mule/global.xml with the connector configuration, the listener and the configuration properties', { in: 'global.xml', has: sftp ? '<sftp:config' : '<db:config' }))
  c.push(chk(F, 'Create src/main/mule/error-handling.xml with the error handler named global-error-handler', { in: 'error-handling.xml', has: '<error-handler[^>]*name="global-error-handler"' }))
  c.push(chk(F, 'Create src/main/mule/common.xml with the sub-flows the operations share', { in: 'common.xml', has: '<sub-flow' }))
  for (const f of s.files) c.push(chk(F, `Create src/main/mule/${f.file} with ${f.ops.map((o) => `${o.name}-impl`).join(' and ')}`, { in: f.file, has: all(...f.ops.map((o) => `<flow name="${o.name}-impl"`)) }))

  const G = 'Global configuration'
  c.push(chk(G, 'Load config.yaml with a configuration-properties element', { in: 'global.xml', has: '<configuration-properties[^>]*config\\.yaml' }))
  c.push(chk(G, 'Set global-error-handler as the default error handler with the configuration element', { in: 'global.xml', has: '<configuration[^>]*defaultErrorHandler-ref="global-error-handler"' }))
  c.push(chk(G, 'Read the listener port from the property http.port', { in: 'global.xml', has: `<http:listener-config.*?${ph('http.port')}` }))
  const pre = sftp ? 'sftp' : 'db'
  c.push(chk(G, `Read the host and the user of the ${s.where} from the properties ${pre}.host and ${pre}.user, and the password from the protected property ${pre}.password`, { in: 'global.xml', has: all(ph(`${pre}.host`), ph(`${pre}.user`), rx(`\${secure::${pre}.password}`)) }))
  c.push(chk(G, 'Add a reconnection with the count and the frequency from the properties retry.count and retry.interval', { in: 'global.xml', has: all('<reconnection', '<reconnect ', ph('retry.count'), ph('retry.interval')) }))
  c.push(chk(G, sftp ? 'Set the connection timeout of the SFTP connection from the property sftp.connectionTimeout' : 'Set the pool size of the connection from the properties db.pool.max and db.pool.min', { in: 'global.xml', has: sftp ? ph('sftp.connectionTimeout') : all('<db:pooling-profile', ph('db.pool.max'), ph('db.pool.min')) }))

  for (const o of ops) {
    const g = `Flow ${o.name}-impl`
    c.push(chk(g, `The flow APIkit generated for ${o.m.toUpperCase()} ${o.path} calls ${o.name}-impl with flow-ref`, { flow: akName(s.asset, o.m, o.path), has: `<flow-ref name="${o.name}-impl"` }))
    if (o.kind === 'insert') c.push(chk(g, `${o.name}-impl inserts the order into ${o.table} with named parameters and answers 201`, { flow: `${o.name}-impl`, has: seq(`<db:insert[^>]*>.*?INTO ${o.table}\\b.*?:customerId`, 'value="201"') }))
    else if (o.kind === 'reserve') c.push(chk(g, `${o.name}-impl checks the stock, then inserts the reservation and updates the stock inside a transaction (try with transactionalAction)`, { flow: `${o.name}-impl`, has: seq('<try[^>]*transactionalAction', '<db:insert[^>]*>.*?INTO reservations.*?<db:update[^>]*>.*?UPDATE stock') }))
    else if (sftp) c.push(chk(g, `${o.name}-impl reads the catalog file with sftp:read from the path in the property catalog.file and parses the CSV with DataWeave`, { flow: `${o.name}-impl`, has: seq(`<sftp:read[^>]*${ph('catalog.file')}`, 'application/csv') }))
    else c.push(chk(g, `${o.name}-impl reads ${o.table} with db:select, the named parameter :${o.param} and a query timeout from the property db.queryTimeout`, { flow: `${o.name}-impl`, has: `<db:select[^>]*${ph('db.queryTimeout')}[^>]*>.*?FROM ${o.table}\\b.*?:${o.param}` }))
  }
  const o0 = ops[0]
  const S = 'Sub-flows'
  c.push(chk(S, 'Sub-flow log-request logs the request and log-response logs the status, both with the correlationId', { in: 'common.xml', has: all('<sub-flow name="log-request"[^>]*>.*?<logger.*?correlationId', '<sub-flow name="log-response"[^>]*>.*?<logger.*?correlationId') }))
  c.push(chk(S, 'Sub-flow build-error-response writes a JSON error body that holds the correlationId', { flow: 'build-error-response', has: laf('<ee:transform', 'correlationId:') }))
  c.push(chk(S, `${o0.name}-impl calls log-request at its start and log-response at its end`, { flow: `${o0.name}-impl`, has: seq('<flow-ref name="log-request"', '<flow-ref name="log-response"') }))

  const Fl = 'Failure scenarios'
  const o1 = ops.find((o) => o.param) ?? o0
  c.push(chk(Fl, `Backend down: ${down} answers 503 in global-error-handler`, { in: 'error-handling.xml', has: hnd(down, 503) }))
  c.push(chk(Fl, 'Empty result: APP:NOT_FOUND answers 404', { in: 'error-handling.xml', has: hnd('APP:NOT_FOUND', 404) }))
  c.push(chk(Fl, 'Bad input: APP:BAD_REQUEST answers 400', { in: 'error-handling.xml', has: hnd('APP:BAD_REQUEST', 400) }))
  c.push(chk(Fl, `${sftp ? 'The catalog file is missing' : 'Query error'}: ${query} answers 500`, { in: 'error-handling.xml', has: hnd(query, 500) }))
  c.push(chk(Fl, 'Every other error (ANY) answers 500', { in: 'error-handling.xml', has: hnd('ANY', 500) }))
  c.push(chk(Fl, `${o1.name}-impl raises APP:NOT_FOUND when the result is empty`, { flow: `${o1.name}-impl`, has: seq('isEmpty\\(payload\\)', '<raise-error[^>]*APP:NOT_FOUND') }))
  c.push(chk(Fl, `${o1.name}-impl raises APP:BAD_REQUEST when the ${o1.param} does not have the expected format`, { flow: `${o1.name}-impl`, has: seq('matches', '<raise-error[^>]*APP:BAD_REQUEST') }))
  if (s.conflict) c.push(chk(Fl, 'Not enough stock: APP:CONFLICT answers 409, and create-reservation-impl raises it', { in: 'error-handling.xml', has: hnd('APP:CONFLICT', 409) }))

  const Pr = 'Properties'
  c.push(chk(Pr, 'config.yaml sets the retry count (retry.count)', { in: 'config.yaml', has: 'retry:.*?count: "?\\d+' }))
  c.push(chk(Pr, 'config.yaml sets the retry interval in milliseconds (retry.interval)', { in: 'config.yaml', has: 'retry:.*?interval: "?\\d+' }))
  if (sftp) {
    c.push(chk(Pr, 'config.yaml sets the connection timeout (sftp.connectionTimeout)', { in: 'config.yaml', has: 'sftp:.*?connectionTimeout: "?\\d+' }))
    c.push(chk(Pr, 'config.yaml sets the path of the catalog file (catalog.file)', { in: 'config.yaml', has: 'catalog:.*?file: \\S*products\\.csv' }))
  } else {
    c.push(chk(Pr, 'config.yaml sets the maximum and the minimum pool size (db.pool.max and db.pool.min)', { in: 'config.yaml', has: 'pool: (?:max|min): "?\\d+"? (?:max|min): "?\\d+' }))
    c.push(chk(Pr, 'config.yaml sets the query timeout in seconds (db.queryTimeout) and the database name (db.name)', { in: 'config.yaml', has: all('queryTimeout: "?\\d+', 'db:.*?name: \\S+') }))
  }
  const names = s.files.flatMap((f) => f.ops.map((o) => `${o.name}-impl`))
  const tables = sftp ? 'the catalog file' : `the ${[...new Set(ops.map((o) => o.table))].join(' and ')} ${ops.length > 1 && new Set(ops.map((o) => o.table)).size > 1 ? 'tables' : 'table'}`
  const failTxt = sftp ? 'the SFTP server is down (503), no product matches (404), the sku has a wrong format (400), and the catalog file is missing on the server (500)' : `the database is down (503), nothing is found (404), the ${o1.param} has a wrong format (400), and a query fails (500 with the correlationId in the body)${s.conflict ? ', and a reservation asks for more stock than there is (409)' : ''}`
  const brief = `The ${s.title} answers from ${tables} of the ${s.where}. You start from the APIkit scaffold. Build the project as a team would: global.xml (connector, listener, configuration properties), error-handling.xml (one global error handler), common.xml (shared sub-flows that log with the correlationId), and ${s.files.map((f) => f.file).join(' and ')} with one implementation flow for each operation (${names.join(', ')}). The APIkit flows call them with flow-ref. Timeouts, pool sizes and retry counts go to config.yaml, addresses and secrets stay properties. Handle these failures: ${failTxt}.`
  return { brief, checks: c, fixedFiles: files }
}

// ---------- Process APIs ----------

function procSubs(calls) {
  return calls.map((k) => callHelper(k, 'Process'))
}
function procGlobal(calls) {
  return mule(join([baseGlobal, listener, ...calls.map((k) => reqCfg(k, 'Process')), corrSub], 0).replace(/\n(?=<)/g, '\n\n'))
}

const PROC = {
  fulfilment: () => ({
    calls: ['customer', 'order', 'inventory'],
    ops: [
      { name: 'post-fulfilment', m: 'post', path: '/fulfilments', file: 'fulfilments-flows.xml' },
      { name: 'get-fulfilment-status', m: 'get', path: '/fulfilments/{orderId}/status', file: 'fulfilments-flows.xml' },
    ],
    xml: {
      'fulfilments-flows.xml': [
        `<flow name="post-fulfilment-impl">
  <flow-ref name="log-request"/>
  <set-variable variableName="request" value="#[payload]"/>
${ind(raise('#[payload.customerId == null or payload.sku == null or payload.quantity == null]', 'APP:BAD_REQUEST', 'customerId, sku and quantity are required'), 2)}
  <set-variable variableName="customerId" value="#[payload.customerId]"/>
  <set-variable variableName="sku" value="#[payload.sku]"/>
  <set-variable variableName="quantity" value="#[payload.quantity]"/>
  <flow-ref name="check-customer"/>
  <flow-ref name="check-stock"/>
  <flow-ref name="reserve-stock"/>
  <try>
    <flow-ref name="create-fulfilment-order"/>
    <error-handler>
      <on-error-propagate>
        <logger level="ERROR" message="#['COMPENSATE release reservation ' ++ (vars.reservationId default '') ++ ' of ' ++ vars.sku ++ ' correlationId=' ++ correlationId]"/>
      </on-error-propagate>
    </error-handler>
  </try>
  <set-variable variableName="httpStatus" value="201"/>
${ind(dw('{ orderId: vars.orderId, reservationId: vars.reservationId, customerId: vars.customerId, sku: vars.sku }'), 2)}
  <flow-ref name="log-response"/>
</flow>`,
        `<flow name="get-fulfilment-status-impl">
  <flow-ref name="log-request"/>
${ind(uriVar('orderId'), 2)}
${ind(callStep('order', 'Process', "#['/orders/' ++ vars.orderId]", 'order'), 2)}
  <set-variable variableName="customerId" value="#[vars.order.customerId]"/>
  <set-variable variableName="sku" value="#[vars.order.sku]"/>
  <flow-ref name="check-customer"/>
  <flow-ref name="check-stock"/>
${ind(dw('{ orderId: vars.order.orderId, status: vars.order.status, customer: { customerId: vars.customer.customerId, name: vars.customer.name }, stock: vars.stock.available }'), 2)}
  <flow-ref name="log-response"/>
</flow>`,
        `<sub-flow name="check-customer">
${ind(callStep('customer', 'Process', "#['/customers/' ++ vars.customerId]", 'customer'), 2)}
</sub-flow>`,
        `<sub-flow name="check-stock">
${ind(callStep('inventory', 'Process', "#['/stock/' ++ vars.sku]", 'stock'), 2)}
${ind(raise('#[vars.stock.available &lt; (vars.quantity default 0)]', 'APP:OUT_OF_STOCK', 'Not enough stock'), 2)}
</sub-flow>`,
        `<sub-flow name="reserve-stock">
${ind(dw('{ sku: vars.sku, quantity: vars.quantity, customerId: vars.customerId }'), 2)}
${ind(callStep('inventory', 'Process', '/reservations', 'reservation', 'POST'), 2)}
  <set-variable variableName="reservationId" value="#[vars.reservation.reservationId]"/>
</sub-flow>`,
        `<sub-flow name="create-fulfilment-order">
${ind(dw('{ customerId: vars.customerId, sku: vars.sku, quantity: vars.quantity, reservationId: vars.reservationId }'), 2)}
${ind(callStep('order', 'Process', '/orders', 'newOrder', 'POST'), 2)}
  <set-variable variableName="orderId" value="#[vars.newOrder.orderId]"/>
</sub-flow>`,
      ],
    },
    handlers: [handler('APP:OUT_OF_STOCK', 409, 'Not enough stock for this order')],
    flowChecks: (c) => {
      c.push(chk('Flow post-fulfilment-impl', 'post-fulfilment-impl raises APP:BAD_REQUEST when customerId, sku or quantity is missing', { flow: 'post-fulfilment-impl', has: '<raise-error[^>]*APP:BAD_REQUEST' }))
      c.push(chk('Flow post-fulfilment-impl', 'post-fulfilment-impl runs check-customer, then check-stock, then reserve-stock with flow-ref', { flow: 'post-fulfilment-impl', has: seq(seq('<flow-ref name="check-customer"', '<flow-ref name="check-stock"'), '<flow-ref name="reserve-stock"') }))
      c.push(chk('Flow post-fulfilment-impl', 'post-fulfilment-impl creates the order after the reservation and answers 201 with orderId and reservationId', { flow: 'post-fulfilment-impl', has: seq(seq('<flow-ref name="reserve-stock"', '<flow-ref name="create-fulfilment-order"'), 'value="201"') }))
      c.push(chk('Flow get-fulfilment-status-impl', 'get-fulfilment-status-impl reads the order from the Order API, then the customer and the stock, and joins them in one JSON answer', { flow: 'get-fulfilment-status-impl', has: seq(seq('/orders/', 'check-customer'), 'check-stock.*?<ee:transform') }))
      c.push(chk('Sub-flows', 'Sub-flow check-customer calls the Customer System API at /customers/{customerId} through call-customer-sapi', { flow: 'check-customer', has: seq('/customers/', '<flow-ref name="call-customer-sapi"') }))
      c.push(chk('Sub-flows', 'Sub-flow check-stock calls the Inventory System API at /stock/{sku} and raises APP:OUT_OF_STOCK when the stock is short', { flow: 'check-stock', has: seq('/stock/', '<raise-error[^>]*APP:OUT_OF_STOCK') }))
      c.push(chk('Sub-flows', 'Sub-flow reserve-stock sends POST /reservations to the Inventory API and keeps the reservationId', { flow: 'reserve-stock', has: seq('method" value="POST"', '/reservations') }))
      c.push(chk('Sub-flows', 'Sub-flow create-fulfilment-order sends POST /orders to the Order API and keeps the orderId', { flow: 'create-fulfilment-order', has: seq('method" value="POST"', '/orders') }))
      c.push(chk('Failure scenarios', 'Stock short: APP:OUT_OF_STOCK answers 409', { in: 'error-handling.xml', has: hnd('APP:OUT_OF_STOCK', 409) }))
      c.push(chk('Failure scenarios', 'Partial failure: when the order cannot be created after the stock is reserved, post-fulfilment-impl logs the reservation to release in a try with an on-error-propagate', { flow: 'post-fulfilment-impl', has: seq('<try>', '<on-error-propagate[^>]*>.*?<logger[^>]*reservationId') }))
    },
    what: 'checks the customer and the stock, reserves the stock and creates the order, and reads the status of an order',
    why: 'the sub-flows check-customer, check-stock, reserve-stock and create-fulfilment-order',
    partial: 'an order fails after the stock was reserved',
    extra: 'the stock is short (409)',
  }),
  customer360: () => ({
    calls: ['customer', 'order', 'loyalty'],
    ops: [
      { name: 'get-customer-overview', m: 'get', path: '/customers/{customerId}/overview', file: 'overview-flows.xml' },
      { name: 'get-customer-orders', m: 'get', path: '/customers/{customerId}/orders', file: 'orders-flows.xml' },
    ],
    xml: {
      'overview-flows.xml': [
        `<flow name="get-customer-overview-impl">
  <flow-ref name="log-request"/>
${ind(uriVar('customerId'), 2)}
  <flow-ref name="fetch-customer"/>
  <scatter-gather>
    <route>
      <try>
        <flow-ref name="fetch-recent-orders"/>
        <error-handler>
          <on-error-continue type="APP:NOT_FOUND">
            <set-payload value="#[[]]"/>
          </on-error-continue>
        </error-handler>
      </try>
    </route>
    <route>
      <try>
        <flow-ref name="fetch-loyalty-points"/>
        <error-handler>
          <on-error-continue>
            <logger level="WARN" message="#['Loyalty is not available, default used. correlationId=' ++ correlationId]"/>
${ind(dw('{ points: 0, level: "UNKNOWN", available: false }'), 12)}
          </on-error-continue>
        </error-handler>
      </try>
    </route>
  </scatter-gather>
${ind(dw('{ customer: vars.customer, recentOrders: payload."0".payload, loyalty: payload."1".payload }'), 2)}
  <flow-ref name="log-response"/>
</flow>`,
        `<sub-flow name="fetch-customer">
${ind(callStep('customer', 'Process', "#['/customers/' ++ vars.customerId]", 'customer'), 2)}
</sub-flow>`,
        `<sub-flow name="fetch-recent-orders">
${ind(callStep('order', 'Process', "#['/order-history/' ++ vars.customerId]"), 2)}
</sub-flow>`,
        `<sub-flow name="fetch-loyalty-points">
${ind(callStep('loyalty', 'Process', "#['/members/' ++ vars.customerId ++ '/points']"), 2)}
</sub-flow>`,
      ],
      'orders-flows.xml': [
        `<flow name="get-customer-orders-impl">
  <flow-ref name="log-request"/>
${ind(uriVar('customerId'), 2)}
  <flow-ref name="fetch-customer"/>
  <try>
    <flow-ref name="fetch-recent-orders"/>
    <error-handler>
      <on-error-continue type="APP:NOT_FOUND">
        <set-payload value="#[[]]"/>
      </on-error-continue>
    </error-handler>
  </try>
${ind(dw('{ customerId: vars.customer.customerId, name: vars.customer.name, orders: payload }'), 2)}
  <flow-ref name="log-response"/>
</flow>`,
      ],
    },
    handlers: [],
    flowChecks: (c) => {
      c.push(chk('Flow get-customer-overview-impl', 'get-customer-overview-impl reads the customer first with fetch-customer, so a missing customer answers 404 before the other calls', { flow: 'get-customer-overview-impl', has: seq('<flow-ref name="fetch-customer"', '<scatter-gather') }))
      c.push(chk('Flow get-customer-overview-impl', 'get-customer-overview-impl runs the orders call and the loyalty call in parallel in a scatter-gather with two routes', { flow: 'get-customer-overview-impl', has: seq('<scatter-gather', seq('<route>.*?fetch-recent-orders', '<route>.*?fetch-loyalty-points')) }))
      c.push(chk('Flow get-customer-overview-impl', 'get-customer-overview-impl joins customer, recentOrders and loyalty in one JSON answer with DataWeave', { flow: 'get-customer-overview-impl', has: seq('</scatter-gather>', laf('<ee:transform', 'recentOrders:', 'loyalty:')) }))
      c.push(chk('Flow get-customer-orders-impl', 'get-customer-orders-impl fetches the customer, then the order history, and answers customerId, name and orders', { flow: 'get-customer-orders-impl', has: seq(seq('<flow-ref name="fetch-customer"', '<flow-ref name="fetch-recent-orders"'), 'orders:') }))
      c.push(chk('Sub-flows', 'Sub-flow fetch-customer calls the Customer System API at /customers/{customerId}', { flow: 'fetch-customer', has: seq('/customers/', '<flow-ref name="call-customer-sapi"') }))
      c.push(chk('Sub-flows', 'Sub-flow fetch-recent-orders calls the Order System API at /order-history/{customerId}', { flow: 'fetch-recent-orders', has: seq('/order-history/', '<flow-ref name="call-order-sapi"') }))
      c.push(chk('Sub-flows', 'Sub-flow fetch-loyalty-points calls the Loyalty System API at /members/{customerId}/points', { flow: 'fetch-loyalty-points', has: seq('/members/', '<flow-ref name="call-loyalty-sapi"') }))
      c.push(chk('Failure scenarios', 'Partial failure: if the loyalty call fails, its route answers a default (points 0, level UNKNOWN) in an on-error-continue and the overview still answers', { flow: 'get-customer-overview-impl', has: seq('<route>.*?fetch-loyalty-points', '<on-error-continue[^>]*>.*?points: 0') }))
      c.push(chk('Failure scenarios', 'A customer without orders is not an error: the orders call answers an empty list when APP:NOT_FOUND is raised', { flow: 'get-customer-overview-impl', has: seq('fetch-recent-orders', '<on-error-continue[^>]*APP:NOT_FOUND') }))
    },
    what: 'builds the overview of a customer (customer, loyalty points, recent orders) and the order history',
    why: 'a scatter-gather for the parallel calls',
    partial: 'the Loyalty API is down (default points)',
    extra: 'a customer has no orders (an empty list)',
  }),
  availability: () => ({
    calls: ['catalog', 'inventory'],
    ops: [
      { name: 'get-product-availability', m: 'get', path: '/products/{sku}/availability', file: 'availability-flows.xml' },
      { name: 'list-product-availability', m: 'get', path: '/products/availability', file: 'availability-flows.xml' },
    ],
    xml: {
      'availability-flows.xml': [
        `<flow name="get-product-availability-impl">
  <flow-ref name="log-request"/>
${ind(uriVar('sku'), 2)}
  <flow-ref name="fetch-product"/>
  <flow-ref name="fetch-stock-or-default"/>
${ind(dw('{ sku: vars.product.sku, name: vars.product.name, price: vars.product.price, available: vars.stock.available default null, warehouse: vars.stock.warehouse default null, stockKnown: vars.stock.stockKnown default true }'), 2)}
  <flow-ref name="log-response"/>
</flow>`,
        `<flow name="list-product-availability-impl">
  <flow-ref name="log-request"/>
${ind(callStep('catalog', 'Process', '/products', 'products'), 2)}
  <set-variable variableName="items" value="#[[]]"/>
  <foreach collection="#[vars.products]">
    <set-variable variableName="product" value="#[payload]"/>
    <set-variable variableName="sku" value="#[payload.sku]"/>
    <flow-ref name="fetch-stock-or-default"/>
    <set-variable variableName="items" value="#[vars.items ++ [{ sku: vars.product.sku, name: vars.product.name, available: vars.stock.available default null, stockKnown: vars.stock.stockKnown default true }]]"/>
  </foreach>
${ind(dw('vars.items'), 2)}
  <flow-ref name="log-response"/>
</flow>`,
        `<sub-flow name="fetch-product">
${ind(callStep('catalog', 'Process', "#['/products/' ++ vars.sku]", 'product'), 2)}
</sub-flow>`,
        `<sub-flow name="fetch-stock">
${ind(callStep('inventory', 'Process', "#['/stock/' ++ vars.sku]", 'stock'), 2)}
</sub-flow>`,
        `<sub-flow name="fetch-stock-or-default">
  <try>
    <flow-ref name="fetch-stock"/>
    <error-handler>
      <on-error-continue>
        <logger level="WARN" message="#['Stock of ' ++ vars.sku ++ ' is not available, default used. correlationId=' ++ correlationId]"/>
        <set-variable variableName="stock" value="#[{ available: null, stockKnown: false }]"/>
      </on-error-continue>
    </error-handler>
  </try>
</sub-flow>`,
      ],
    },
    handlers: [],
    flowChecks: (c) => {
      c.push(chk('Flow get-product-availability-impl', 'get-product-availability-impl reads the product from the catalog first with fetch-product, so an unknown sku answers 404', { flow: 'get-product-availability-impl', has: seq('<flow-ref name="fetch-product"', '<flow-ref name="fetch-stock-or-default"') }))
      c.push(chk('Flow get-product-availability-impl', 'get-product-availability-impl joins the product and its stock in one JSON answer with sku, name, price, available and warehouse', { flow: 'get-product-availability-impl', has: laf('<ee:transform', 'price:', 'available:', 'warehouse:') }))
      c.push(chk('Flow list-product-availability-impl', 'list-product-availability-impl reads the whole catalog, then a foreach asks for the stock of each product', { flow: 'list-product-availability-impl', has: seq('"/products"', '<foreach[^>]*>.*?fetch-stock-or-default') }))
      c.push(chk('Flow list-product-availability-impl', 'list-product-availability-impl collects one item for each product (sku, name, available) in a variable and answers the list as JSON', { flow: 'list-product-availability-impl', has: seq('</foreach>', '<ee:transform') }))
      c.push(chk('Sub-flows', 'Sub-flow fetch-product calls the Catalog System API at /products/{sku}', { flow: 'fetch-product', has: seq('/products/', '<flow-ref name="call-catalog-sapi"') }))
      c.push(chk('Sub-flows', 'Sub-flow fetch-stock calls the Inventory System API at /stock/{sku}', { flow: 'fetch-stock', has: seq('/stock/', '<flow-ref name="call-inventory-sapi"') }))
      c.push(chk('Failure scenarios', 'Partial failure: when the stock call fails, fetch-stock-or-default answers a default (available null, stockKnown false) in an on-error-continue', { flow: 'fetch-stock-or-default', has: seq('<flow-ref name="fetch-stock"', '<on-error-continue[^>]*>.*?stockKnown: false') }))
    },
    what: 'joins the catalog product with its stock for one product and for the whole catalog',
    why: 'a foreach for the whole catalog',
    partial: 'the Inventory API is down (unknown stock)',
    extra: 'a product is not in the catalog (404)',
  }),
}

const PROC_DEF = [
  { key: 'fulfilment', asset: 'brightmart-order-fulfilment-process-api', title: 'Order Fulfilment Process API' },
  { key: 'customer360', asset: 'brightmart-customer-360-process-api', title: 'Customer 360 Process API' },
  { key: 'availability', asset: 'brightmart-product-availability-process-api', title: 'Product Availability Process API' },
]

function procProject(d) {
  const x = PROC[d.key]()
  const files = {
    [`src/main/mule/${d.asset}.xml`]: mainFile(d.asset, x.ops),
    'src/main/mule/global.xml': procGlobal(x.calls),
    'src/main/mule/error-handling.xml': errorFile([
      handler('APIKIT:BAD_REQUEST, APP:BAD_REQUEST', 400, 'The request is not valid'),
      handler('APIKIT:NOT_FOUND, APP:NOT_FOUND', 404, 'Nothing was found'),
      ...x.handlers,
      handler('HTTP:TIMEOUT', 504, 'A System API did not answer in time'),
      handler('MULE:RETRY_EXHAUSTED, MULE:COMPOSITE_ROUTING, HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE', 502, 'A System API is not available'),
      handler('ANY', 500, 'Unexpected error'),
    ], errorSub(d.asset, false)),
    'src/main/mule/common.xml': mule(join([logSubs(d.asset), ...procSubs(x.calls)], 0).replace(/\n(?=<sub-flow)/g, '\n\n')),
    'src/main/resources/config.yaml': yaml({
      http: { port: '"8081"', responseTimeout: '"10000"', maxConnections: '"20"' },
      retry: { count: '"3"', interval: '"1000"' },
    }),
  }
  const resFiles = [...new Set(x.ops.map((o) => o.file))]
  for (const f of resFiles) files[`src/main/mule/${f}`] = mule((x.xml[f] ?? []).join('\n\n'))
  for (const f of Object.keys(x.xml)) if (!resFiles.includes(f)) files[`src/main/mule/${f}`] = mule(x.xml[f].join('\n\n'))

  const F = 'Project files'
  const c = []
  c.push(chk(F, 'Create src/main/mule/global.xml with the listener, the configuration properties and one HTTP request configuration for each System API', { in: 'global.xml', has: '<http:request-config' }))
  c.push(chk(F, 'Create src/main/mule/error-handling.xml with the error handler named global-error-handler', { in: 'error-handling.xml', has: '<error-handler[^>]*name="global-error-handler"' }))
  c.push(chk(F, `Create src/main/mule/common.xml with the logging, the error response and one call sub-flow for each System API (${x.calls.map((k) => subOf(k, 'Process')).join(', ')})`, { in: 'common.xml', has: all(...x.calls.map((k) => `<sub-flow name="${subOf(k, 'Process')}"`)) }))
  for (const f of Object.keys(x.xml)) {
    const names = x.xml[f].map((t) => /name="([^"]+)"/.exec(t)[1])
    c.push(chk(F, `Create src/main/mule/${f} with ${names.join(', ')}`, { in: f, has: all(...names.map((n) => `<(?:sub-)?flow name="${n}"`)) }))
  }

  const G = 'Global configuration'
  c.push(chk(G, 'Load config.yaml with a configuration-properties element and set global-error-handler as the default error handler', { in: 'global.xml', has: all('<configuration-properties[^>]*config\\.yaml', '<configuration[^>]*defaultErrorHandler-ref="global-error-handler"') }))
  c.push(chk(G, 'Read the listener port from the property http.port', { in: 'global.xml', has: `<http:listener-config.*?${ph('http.port')}` }))
  for (const k of x.calls) c.push(chk(G, `Add an HTTP request configuration for the ${CALLS[k].what} whose host and port are the properties ${k}.host and ${k}.port`, { in: 'global.xml', has: `<http:request-config(?:(?!</http:request-config>).)*?${ph(`${k}.host`)}(?:(?!</http:request-config>).)*?${ph(`${k}.port`)}` }))
  c.push(chk(G, 'Set the response timeout and the maximum connections of the request configurations from the properties http.responseTimeout and http.maxConnections', { in: 'global.xml', has: all(ph('http.responseTimeout'), ph('http.maxConnections')) }))
  c.push(chk(G, 'Add a reconnection with the count and the frequency from the properties retry.count and retry.interval', { in: 'global.xml', has: all('<reconnection', '<reconnect ', ph('retry.count'), ph('retry.interval')) }))

  for (const o of x.ops) c.push(chk(`Flow ${o.name}-impl`, `The flow APIkit generated for ${o.m.toUpperCase()} ${o.path} calls ${o.name}-impl with flow-ref`, { flow: akName(d.asset, o.m, o.path), has: `<flow-ref name="${o.name}-impl"` }))
  x.flowChecks(c)

  const S = 'Sub-flows'
  c.push(chk(S, 'Sub-flow build-error-response writes a JSON error body that holds the correlationId', { flow: 'build-error-response', has: laf('<ee:transform', 'correlationId:') }))
  c.push(chk(S, 'Each call sub-flow sends the client ID and the secret from the properties sapi.client_id and secure::sapi.client_secret', { in: 'common.xml', has: all(pp('sapi.client_id'), pp('secure::sapi.client_secret')) }))

  const Fl = 'Failure scenarios'
  c.push(chk(Fl, 'System API unavailable: MULE:RETRY_EXHAUSTED, HTTP:CONNECTIVITY and HTTP:SERVICE_UNAVAILABLE answer 502', { in: 'error-handling.xml', has: all(hnd('MULE:RETRY_EXHAUSTED', 502), hnd('HTTP:CONNECTIVITY', 502)) }))
  c.push(chk(Fl, 'Timeout: HTTP:TIMEOUT answers 504', { in: 'error-handling.xml', has: hnd('HTTP:TIMEOUT', 504) }))
  c.push(chk(Fl, 'A 404 of a System API is passed through: APP:NOT_FOUND answers 404', { in: 'error-handling.xml', has: hnd('APP:NOT_FOUND', 404) }))
  c.push(chk(Fl, 'Retry: the GET call retries with until-successful, with maxRetries and millisBetweenRetries from retry.count and retry.interval', { flow: subOf(x.calls[0], 'Process'), has: `<until-successful(?=[^>]*maxRetries="${ph('retry.count')}")(?=[^>]*millisBetweenRetries="${ph('retry.interval')}")` }))
  c.push(chk(Fl, 'Every error, even an unknown one (ANY), answers 500 with the body from build-error-response and the correlationId', { in: 'error-handling.xml', has: all(hnd('ANY', 500), '<flow-ref name="build-error-response"') }))

  const Pr = 'Properties'
  c.push(chk(Pr, 'config.yaml sets the response timeout in milliseconds (http.responseTimeout) and the pool size of the requests (http.maxConnections)', { in: 'config.yaml', has: all('responseTimeout: "?\\d+', 'maxConnections: "?\\d+') }))
  c.push(chk(Pr, 'config.yaml sets the retry count and the retry interval (retry.count and retry.interval)', { in: 'config.yaml', has: all('retry:.*?count: "?\\d+', 'retry:.*?interval: "?\\d+') }))

  const callers = x.calls.map((k) => CALLS[k].what).join(', ')
  const brief = `The ${d.title} ${x.what}. It calls ${callers}. You start from the APIkit scaffold. Build the project as a team would: global.xml (listener, configuration properties, one request configuration for each System API), error-handling.xml (one global error handler), common.xml (logging, one call sub-flow for each System API with a retry for reads), and ${Object.keys(x.xml).join(' and ')} with an implementation flow for each operation and ${x.why}. APIkit flows call them with flow-ref. Handle these failures: a System API is down (502), a timeout (504), a 404 passed through, ${x.partial}, and ${x.extra}.`
  return { brief, checks: c, fixedFiles: files }
}

// ---------- Experience APIs ----------

const EXP = [
  {
    key: 'mobile', asset: 'brightmart-mobile-experience-api', title: 'Mobile Experience API', consumer: 'the Brightmart mobile app', calls: ['customer360', 'availability', 'fulfilment'],
    ops: [
      { name: 'get-home', m: 'get', path: '/home', file: 'home-flows.xml', scope: 'read', call: 'customer360', url: "#['/customers/' ++ vars.customerId ++ '/overview']", needsCustomer: true, uri: null, shape: '{ name: payload.customer.name, points: payload.loyalty.points, level: payload.loyalty.level, orders: sizeOf(payload.recentOrders default []) }', fields: 'name, points, level and orders', where: 'GET /customers/{customerId}/overview' },
      { name: 'get-product', m: 'get', path: '/products/{sku}', file: 'products-flows.xml', scope: 'read', call: 'availability', url: "#['/products/' ++ vars.sku ++ '/availability']", uri: 'sku', shape: '{ sku: payload.sku, name: payload.name, inStock: (payload.available default 0) > 0 }', fields: 'sku, name and inStock', where: 'GET /products/{sku}/availability' },
      { name: 'create-order', m: 'post', path: '/orders', file: 'orders-flows.xml', scope: 'write', call: 'fulfilment', url: '/fulfilments', method: 'POST', needsCustomer: true, body: '{ customerId: vars.customerId, sku: vars.order.sku, quantity: vars.order.quantity default 1 }', shape: '{ orderId: payload.orderId }', fields: 'orderId', where: 'POST /fulfilments', required: ['sku'] },
    ],
  },
  {
    key: 'partner', asset: 'brightmart-partner-experience-api', title: 'Partner Experience API', consumer: 'the partner portal', calls: ['availability', 'fulfilment'],
    ops: [
      { name: 'get-partner-product', m: 'get', path: '/partner/products/{sku}', file: 'products-flows.xml', scope: 'read', call: 'availability', url: "#['/products/' ++ vars.sku ++ '/availability']", uri: 'sku', shape: '{ sku: payload.sku, name: payload.name, price: payload.price, available: payload.available, warehouse: payload.warehouse }', fields: 'sku, name, price, available and warehouse', where: 'GET /products/{sku}/availability' },
      { name: 'get-partner-order-status', m: 'get', path: '/partner/orders/{orderId}/status', file: 'orders-flows.xml', scope: 'read', call: 'fulfilment', url: "#['/fulfilments/' ++ vars.orderId ++ '/status']", uri: 'orderId', shape: '{ orderId: payload.orderId, status: payload.status, customer: payload.customer, stock: payload.stock }', fields: 'orderId, status, customer and stock', where: 'GET /fulfilments/{orderId}/status' },
      { name: 'create-partner-order', m: 'post', path: '/partner/orders', file: 'orders-flows.xml', scope: 'write', call: 'fulfilment', url: '/fulfilments', method: 'POST', body: '{ customerId: vars.order.customerId, sku: vars.order.sku, quantity: vars.order.quantity default 1 }', shape: '{ orderId: payload.orderId, reservationId: payload.reservationId }', fields: 'orderId and reservationId', where: 'POST /fulfilments', required: ['customerId', 'sku'] },
    ],
  },
]

function expOp(o) {
  const lines = [
    '<flow-ref name="log-request"/>',
    '<flow-ref name="check-audience"/>',
    `<set-variable variableName="requiredScope" value="#[p('scope.${o.scope}')]"/>`,
    '<flow-ref name="require-scope"/>',
  ]
  if (o.needsCustomer) lines.push('<set-variable variableName="customerId" value="#[attributes.headers.sub]"/>')
  if (o.uri) lines.push(uriVar(o.uri))
  if (o.method === 'POST') {
    lines.push('<set-variable variableName="order" value="#[payload]"/>')
    lines.push(raise(`#[${o.required.map((f) => `vars.order.${f} == null`).join(' or ')}]`, 'APP:BAD_REQUEST', `${o.required.join(' and ')} ${o.required.length > 1 ? 'are' : 'is'} required`))
    lines.push(dw(o.body))
  }
  lines.push(callStep(o.call, 'Experience', o.url, null, o.method ?? 'GET'))
  if (o.method === 'POST') lines.push('<set-variable variableName="httpStatus" value="201"/>')
  lines.push(dw(o.shape), '<flow-ref name="log-response"/>')
  return `<flow name="${o.name}-impl">\n${join(lines)}\n</flow>`
}

function expProject(d) {
  const ops = d.ops
  const files = {
    [`src/main/mule/${d.asset}.xml`]: mainFile(d.asset, ops),
    'src/main/mule/global.xml': mule(join([baseGlobal, listener, ...d.calls.map((k) => reqCfg(k, 'Experience')), corrSub], 0).replace(/\n(?=<)/g, '\n\n')),
    'src/main/mule/error-handling.xml': errorFile([
      handler('APP:WRONG_AUDIENCE', 401, 'The token is not for this API'),
      handler('APP:INSUFFICIENT_SCOPE', 403, 'insufficient_scope'),
      handler('APIKIT:BAD_REQUEST, APP:BAD_REQUEST', 400, 'The request is not valid'),
      handler('APIKIT:NOT_FOUND, APP:NOT_FOUND', 404, 'We could not find what you asked for'),
      handler('HTTP:TIMEOUT, HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE, MULE:RETRY_EXHAUSTED', 502, 'This service is busy, please try again in a moment', { propagate: true, log: `<logger level="ERROR" message="#[p('alert.tag') ++ ' a Process API failed: ' ++ (error.description default '') ++ ' correlationId=' ++ correlationId]"/>` }),
      handler('ANY', 500, 'Something went wrong, please try again'),
    ], errorSub(d.asset, true)),
    'src/main/mule/common.xml': mule(
      join([
        logSubs(d.asset),
        `<sub-flow name="check-audience">
${ind(raise("#[(attributes.headers.aud default '') != p('jwt.audience')]", 'APP:WRONG_AUDIENCE', 'The token is for another API'), 2)}
</sub-flow>`,
        `<sub-flow name="require-scope">
${ind(raise("#[not ((attributes.headers.scope default '') contains vars.requiredScope)]", 'APP:INSUFFICIENT_SCOPE', "#['Missing scope ' ++ vars.requiredScope]"), 2)}
</sub-flow>`,
        ...d.calls.map((k) => callHelper(k, 'Experience')),
      ], 0).replace(/\n(?=<sub-flow)/g, '\n\n'),
    ),
    'src/main/resources/config.yaml': yaml({
      http: { port: '"8081"', maxConnections: '"50"' },
      retry: { count: '"2"', interval: '"500"' },
      alert: { tag: 'EAPI-DOWNSTREAM-FAILURE' },
    }),
  }
  const byFile = {}
  for (const o of ops) (byFile[o.file] ??= []).push(o)
  for (const [f, list] of Object.entries(byFile)) files[`src/main/mule/${f}`] = mule(list.map(expOp).join('\n\n'))

  const F = 'Project files'
  const c = []
  c.push(chk(F, 'Create src/main/mule/global.xml with the listener, the configuration properties and one HTTP request configuration for each Process API', { in: 'global.xml', has: '<http:request-config' }))
  c.push(chk(F, 'Create src/main/mule/error-handling.xml with the error handler named global-error-handler', { in: 'error-handling.xml', has: '<error-handler[^>]*name="global-error-handler"' }))
  c.push(chk(F, 'Create src/main/mule/common.xml with the logging, the error response, check-audience, require-scope and one call sub-flow for each Process API', { in: 'common.xml', has: all('<sub-flow name="check-audience"', '<sub-flow name="require-scope"', ...d.calls.map((k) => `<sub-flow name="${subOf(k, 'Experience')}"`)) }))
  for (const [f, list] of Object.entries(byFile)) c.push(chk(F, `Create src/main/mule/${f} with ${list.map((o) => `${o.name}-impl`).join(' and ')}`, { in: f, has: all(...list.map((o) => `<flow name="${o.name}-impl"`)) }))

  const G = 'Global configuration'
  c.push(chk(G, 'Load config.yaml with a configuration-properties element and set global-error-handler as the default error handler', { in: 'global.xml', has: all('<configuration-properties[^>]*config\\.yaml', '<configuration[^>]*defaultErrorHandler-ref="global-error-handler"') }))
  c.push(chk(G, 'Read the listener port from the property http.port', { in: 'global.xml', has: `<http:listener-config.*?${ph('http.port')}` }))
  for (const k of d.calls) c.push(chk(G, `Add an HTTP request configuration for the ${CALLS[k].what} whose host and port are the properties ${k}.host and ${k}.port`, { in: 'global.xml', has: `<http:request-config(?:(?!</http:request-config>).)*?${ph(`${k}.host`)}(?:(?!</http:request-config>).)*?${ph(`${k}.port`)}` }))
  c.push(chk(G, 'Set the response timeout of the request configurations from the property http.timeout and add a reconnection with retry.count and retry.interval', { in: 'global.xml', has: all(ph('http.timeout'), '<reconnection', ph('retry.count'), ph('retry.interval')) }))

  for (const o of ops) {
    const g = `Flow ${o.name}-impl`
    c.push(chk(g, `The flow APIkit generated for ${o.m.toUpperCase()} ${o.path} calls ${o.name}-impl with flow-ref`, { flow: akName(d.asset, o.m, o.path), has: `<flow-ref name="${o.name}-impl"` }))
    c.push(chk(g, `${o.name}-impl checks the audience with check-audience and then the ${o.scope} scope: it sets requiredScope from p('scope.${o.scope}') and calls require-scope`, { flow: `${o.name}-impl`, has: seq('<flow-ref name="check-audience"', seq(`<set-variable[^>]*requiredScope[^>]*${pp(`scope.${o.scope}`)}`, '<flow-ref name="require-scope"')) }))
    c.push(chk(g, `${o.name}-impl calls ${o.where} of the ${CALLS[o.call].what} through ${subOf(o.call, 'Experience')} and answers ${o.fields} as JSON`, { flow: `${o.name}-impl`, has: seq(`<flow-ref name="${subOf(o.call, 'Experience')}"`, '<ee:transform') }))
  }

  const S = 'Sub-flows'
  c.push(chk(S, 'Sub-flow check-audience compares the audience of the token with the property jwt.audience and raises APP:WRONG_AUDIENCE', { flow: 'check-audience', has: seq(pp('jwt.audience'), '<raise-error[^>]*APP:WRONG_AUDIENCE') }))
  c.push(chk(S, 'Sub-flow require-scope looks for vars.requiredScope in the scope of the token and raises APP:INSUFFICIENT_SCOPE', { flow: 'require-scope', has: seq('requiredScope', '<raise-error[^>]*APP:INSUFFICIENT_SCOPE') }))
  c.push(chk(S, 'Sub-flow build-error-response writes a JSON body with a friendly message and the correlationId, without the technical description', { flow: 'build-error-response', has: seq('<ee:transform', 'correlationId:'), not: '<ee:set-payload>[^]*?message: error\\.description' }))
  c.push(chk(S, 'Each call sub-flow sends the client ID and the secret from the properties papi.client_id and secure::papi.client_secret', { in: 'common.xml', has: all(pp('papi.client_id'), pp('secure::papi.client_secret')) }))

  const Fl = 'Failure scenarios'
  const w = ops.find((o) => o.scope === 'write')
  c.push(chk(Fl, 'Wrong scope: APP:INSUFFICIENT_SCOPE answers 403', { in: 'error-handling.xml', has: hnd('APP:INSUFFICIENT_SCOPE', 403) }))
  c.push(chk(Fl, 'Wrong audience: APP:WRONG_AUDIENCE answers 401', { in: 'error-handling.xml', has: hnd('APP:WRONG_AUDIENCE', 401) }))
  c.push(chk(Fl, 'Downstream failure: HTTP:TIMEOUT, HTTP:CONNECTIVITY and MULE:RETRY_EXHAUSTED answer a friendly 502', { in: 'error-handling.xml', has: all(hnd('HTTP:TIMEOUT', 502), hnd('MULE:RETRY_EXHAUSTED', 502)) }))
  c.push(chk(Fl, 'The downstream failure handler writes an ERROR log with the property alert.tag, so the alert on the application fires', { in: 'error-handling.xml', has: `<on-error-(?:continue|propagate)[^>]*type="[^"]*HTTP:TIMEOUT[^"]*"(?:(?!</on-error-(?:continue|propagate)>).)*?<logger level="ERROR"[^>]*${pp('alert.tag')}` }))
  c.push(chk(Fl, 'A 404 of a Process API is passed through: APP:NOT_FOUND answers 404', { in: 'error-handling.xml', has: hnd('APP:NOT_FOUND', 404) }))
  c.push(chk(Fl, `${w.name}-impl needs the write scope: it sets requiredScope from p('scope.write'), so a token with the read scope only is refused with 403`, { flow: `${w.name}-impl`, has: `<set-variable[^>]*requiredScope[^>]*${pp('scope.write')}` }))
  c.push(chk(Fl, 'Retry: the GET calls to the Process API use until-successful with maxRetries and millisBetweenRetries from retry.count and retry.interval', { flow: subOf(d.calls[0], 'Experience'), has: `<until-successful(?=[^>]*maxRetries="${ph('retry.count')}")(?=[^>]*millisBetweenRetries="${ph('retry.interval')}")` }))

  const Pr = 'Properties'
  c.push(chk(Pr, 'config.yaml sets the retry count and the retry interval (retry.count and retry.interval)', { in: 'config.yaml', has: all('retry:.*?count: "?\\d+', 'retry:.*?interval: "?\\d+') }))
  c.push(chk(Pr, 'config.yaml sets the tag of the alert log (alert.tag)', { in: 'config.yaml', has: 'alert:.*?tag: \\S+' }))

  const reads = ops.filter((o) => o.scope === 'read').map((o) => `${o.m.toUpperCase()} ${o.path}`).join(', ')
  const brief = `The ${d.title} is made for ${d.consumer} and calls Process APIs only (${d.calls.map((k) => CALLS[k].what).join(', ')}). You start from the APIkit scaffold. Build the project as a team would: global.xml (listener, configuration properties, one HTTP request configuration for each Process API), error-handling.xml (one global error handler), common.xml (logging, check-audience against jwt.audience, require-scope, one call sub-flow for each Process API), and ${Object.keys(byFile).join(', ')} with an implementation flow for each operation. Reads need scope.read and ${w.m.toUpperCase()} ${w.path} needs scope.write. Handle these failures: missing scope (403), wrong audience (401), a Process API failing (friendly 502 and an error log for the alert).`
  return { brief, checks: c, fixedFiles: files }
}

export const PROJECT = Object.fromEntries([...SYS.map((s) => [s.asset, sysProject(s)]), ...PROC_DEF.map((d) => [d.asset, procProject(d)]), ...EXP.map((d) => [d.asset, expProject(d)])].map(([a, p]) => [`p-led-build/${a}`, p]))
