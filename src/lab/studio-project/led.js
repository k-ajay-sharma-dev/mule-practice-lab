// Project tasks of the API-led labs: three System API variants (customers), the inventory v2, the Process API and the Experience API.
// Each is an APIkit project: the router and the flows named after the operations stay, the implementation lives in flows of its own.
import { chk } from './kit.js'

// ---------- helpers ----------

const NS = {
  ee: 'http://www.mulesoft.org/schema/mule/ee/core',
  http: 'http://www.mulesoft.org/schema/mule/http',
  db: 'http://www.mulesoft.org/schema/mule/db',
  apikit: 'http://www.mulesoft.org/schema/mule/mule-apikit',
  'secure-properties': 'http://www.mulesoft.org/schema/mule/secure-properties',
  'anypoint-mq': 'http://www.mulesoft.org/schema/mule/anypoint-mq',
}
const CORE = 'http://www.mulesoft.org/schema/mule/core'
const DOC = 'http://www.mulesoft.org/schema/mule/documentation'

// a Mule file; `@{` stands for the property placeholder opening so the text stays a plain template
function mule(prefixes, body) {
  const decl = prefixes.map((p) => `      xmlns:${p}="${NS[p]}"`).join('\n')
  const loc = [`${CORE} ${CORE}/current/mule.xsd`, ...prefixes.map((p) => `${NS[p]} ${NS[p]}/current/mule-${p}.xsd`)].map((l) => `        ${l}`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="${CORE}"
${decl}
      xmlns:doc="${DOC}"
      xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
      xsi:schemaLocation="
${loc}">

${body.trim()}

</mule>
`.replaceAll('@{', '${')
}

const dw = (script, header = '') => `<ee:transform>
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json${header}
---
${script}]]></ee:set-payload>
      </ee:message>
    </ee:transform>`

const handler = ([types, status, message]) => `    <on-error-continue${types ? ` type="${types}"` : ''}>
      <set-variable variableName="httpStatus" value="${status}"/>
      <set-variable variableName="publicMessage" value="${message}"/>
      <flow-ref name="log-failure"/>
      <flow-ref name="build-error-response"/>
    </on-error-continue>`

// error-handling.xml: the global handler (one on-error-continue for each failure) and its two sub-flows
const errorFile = (handlers) =>
  mule(['ee'], `
  <configuration defaultErrorHandler-ref="global-error-handler"/>

  <error-handler name="global-error-handler">
${handlers.map(handler).join('\n')}
  </error-handler>

  <sub-flow name="log-failure">
    <logger level="ERROR" message="#[correlationId ++ ' ' ++ error.errorType.namespace ++ ':' ++ error.errorType.identifier ++ ' ' ++ (error.description default '')]"/>
  </sub-flow>

  <sub-flow name="build-error-response">
    ${dw("{ code: error.errorType.namespace ++ ':' ++ error.errorType.identifier, message: vars.publicMessage default 'Unexpected error', correlationId: correlationId }")}
  </sub-flow>
`)

const SECURE_YAML = (keys) => `${keys}\n`
const listener = `<http:listener-config name="httpListenerConfig">
    <http:listener-connection host="0.0.0.0" port="@{http.port}"/>
  </http:listener-config>`
const propsConfig = `<configuration-properties file="config.yaml"/>
  <secure-properties:config name="Secure_Properties" file="secure.yaml" key="@{mule.key}"/>`

// the main file: router flow and the APIkit flows of the operations, each calls its implementation flow
const mainFile = ({ name, version, routes, apiVersionHeader }) =>
  mule(['http', 'apikit'], `
  <apikit:config name="${name}-config" api="resource::com.brightmart:${name}:${version}:raml:zip:${name}.raml" outboundHeadersMapName="outboundHeaders" httpStatusVarName="httpStatus"/>

  <flow name="${name}-main">
    <http:listener config-ref="httpListenerConfig" path="/api/*">
      <http:response statusCode="#[vars.httpStatus default 200]">
        <http:headers>#[(vars.outboundHeaders default {})${apiVersionHeader ? " ++ { 'X-API-Version': p('api.version') }" : ''}]</http:headers>
      </http:response>
      <http:error-response statusCode="#[vars.httpStatus default 500]">
        <http:body>#[payload]</http:body>
        <http:headers>#[vars.outboundHeaders default {}]</http:headers>
      </http:error-response>
    </http:listener>
    <apikit:router config-ref="${name}-config"/>
  </flow>
${routes.map(([flowName, impl]) => `
  <flow name="${flowName}:${name}-config">
    <flow-ref name="${impl}"/>
  </flow>`).join('\n')}
`)

// ---------- regex helpers ----------
const IN = String.raw`(?:(?!</(?:sub-)?flow>).)*?`
const all = (...ps) => ps.map((p) => `(?=${IN}${p})`).join('') // inside one flow
const allf = (...ps) => ps.map((p) => `(?=.*?${p})`).join('') // inside one file
// an error handler for a type with the status it sets
const eh = (type, status) => String.raw`<on-error-(?:continue|propagate)[^>]*type="[^"]*${type}[^"]*"(?:(?!</on-error-).)*?httpStatus(?:(?!</on-error-).)*?${status}`
const LOGS_ID = String.raw`<logger[^>]*correlationId`
const HEADERS = String.raw`<http:headers>.*?client_id.*?p\(\s*['"]sapi\.client_id['"]\s*\)`

// ---------- a System API over SQL (customers, inventory) ----------

function sysApi(c) {
  const { name, version, resource, idVar, idRegex, idExample, entity, impl, getFlow, validate, mapFlow, dbConfig, dbName, sql, mapDw, dbAnswer, nameOfTable } = c
  const files = {
    [`src/main/mule/${name}.xml`]: mainFile({ name, version, routes: [[`get:\\${resource}\\(${idVar})`, getFlow]], apiVersionHeader: Boolean(c.apiVersion) }),
    'src/main/mule/global.xml': mule(['http', 'db', 'secure-properties'], `
  ${propsConfig}
  ${listener}

  ${dbConfig}
`),
    [`src/main/mule/${impl}.xml`]: mule(['ee', 'db'], `
  <flow name="${getFlow}">
    <flow-ref name="log-request"/>
    <set-variable variableName="${idVar}" value="#[attributes.uriParams.${idVar}]"/>
    <flow-ref name="${validate}"/>
    <db:select config-ref="${c.dbRef}" queryTimeout="@{db.queryTimeout}">
      <db:sql>${sql}</db:sql>
      <db:input-parameters>#[{ ${idVar}: vars.${idVar} }]</db:input-parameters>
    </db:select>
    <choice>
      <when expression="#[isEmpty(payload)]">
        <raise-error type="APP:NOT_FOUND" description="#['${entity} ' ++ vars.${idVar} ++ ' does not exist']"/>
      </when>
    </choice>
    <flow-ref name="${mapFlow}"/>
  </flow>

  <sub-flow name="${validate}">
    <choice>
      <when expression="#[not (vars.${idVar} matches ${idRegex})]">
        <raise-error type="APP:BAD_REQUEST" description="#['The ${idVar} must look like ${idExample}']"/>
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="${mapFlow}">
    ${dw(mapDw, c.mapHeader)}
  </sub-flow>

  <sub-flow name="log-request">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] reading ${entity.toLowerCase()} ' ++ (vars.${idVar} default attributes.uriParams.${idVar} default '?')]"/>
  </sub-flow>
`),
    'src/main/mule/error-handling.xml': errorFile([
      ['APIKIT:BAD_REQUEST, APP:BAD_REQUEST', 400, `The ${idVar} is not valid`],
      ['APIKIT:NOT_FOUND, APP:NOT_FOUND', 404, `${entity} not found`],
      ['DB:CONNECTIVITY', 503, `The ${nameOfTable} database does not answer`],
      ['DB:QUERY_EXECUTION', 500, 'The query failed'],
      [null, 500, 'Unexpected error'],
    ]),
    'src/main/resources/config.yaml': `http:
  port: "8081"
db:
  host: "localhost"
  port: "${c.dbPort}"
  name: "${dbName}"
  user: "sapi_${nameOfTable}"
  queryTimeout: "10"
  reconnect:
    frequency: "3000"
    count: "3"
${c.apiVersion ? `api:\n  version: "${c.apiVersion}"\n` : ''}`,
    'src/main/resources/secure.yaml': SECURE_YAML(`db:\n  password: "![c2VjcmV0LXBsYWNlaG9sZGVy]"`),
  }
  return files
}

function sysChecks(c, extra = []) {
  const { name, resource, idVar, idRegex, entity, impl, getFlow, validate, mapFlow, fields, nameOfTable } = c
  const F = 'Failure scenarios'
  return [
    chk('Project files', `Keep ${name}.xml as the router file: the APIkit flow of GET /${resource}/{${idVar}} sends the call to the flow ${getFlow} with flow-ref`, { in: `${name}.xml`, has: String.raw`flow-ref\s+name="${getFlow}"` }),
    chk('Project files', `Create global.xml for the shared configuration (properties, the ${nameOfTable} database, the HTTP listener)`, { in: 'global.xml', has: String.raw`<mule.*?(?:configuration-properties|db:config)` }),
    chk('Project files', `Create ${impl}.xml for the implementation flows`, { in: `${impl}.xml`, has: String.raw`<flow\s+name="${getFlow}"` }),
    chk('Project files', 'Create error-handling.xml for the global error handler and its sub-flows', { in: 'error-handling.xml', has: String.raw`<error-handler\s+name="global-error-handler"` }),

    chk('Global configuration', 'global.xml loads config.yaml with configuration-properties', { in: 'global.xml', has: String.raw`<configuration-properties\s[^>]*file="config\.yaml"` }),
    chk('Global configuration', 'global.xml reads the protected values with secure-properties:config on secure.yaml', { in: 'global.xml', has: String.raw`<secure-properties:config\s[^>]*secure\.yaml` }),
    chk('Global configuration', 'global.xml holds the database connection with the host from db.host, the user from db.user and the password from secure::db.password', { in: 'global.xml', has: allf(String.raw`<db:config`, String.raw`\$\{db\.host\}`, String.raw`\$\{db\.user\}`, String.raw`\$\{secure::db\.password\}`) }),
    chk('Global configuration', 'The database connection reconnects on its own: a reconnection with frequency and count from db.reconnect.frequency and db.reconnect.count', { in: 'global.xml', has: String.raw`<reconnect\s[^>]*\$\{db\.reconnect\.(?:frequency|count)\}` }),
    chk('Global configuration', 'error-handling.xml makes global-error-handler the default error handler with defaultErrorHandler-ref on the configuration element', { in: 'error-handling.xml', has: String.raw`<configuration\s[^>]*defaultErrorHandler-ref="global-error-handler"` }),
    chk('Global configuration', 'global.xml holds the HTTP listener config on the port from http.port', { in: 'global.xml', has: String.raw`<http:listener-config.*?\$\{http\.port\}` }),

    chk(`Flow ${getFlow}`, `${getFlow} logs through the sub-flow log-request, then validates the id with ${validate}`, { flow: getFlow, has: String.raw`flow-ref\s+name="log-request".*?flow-ref\s+name="${validate}"` }),
    chk(`Flow ${getFlow}`, `${getFlow} reads the row with db:select, a named parameter for ${idVar} and the query timeout from db.queryTimeout`, { flow: getFlow, has: all(String.raw`<db:select`, String.raw`<db:sql>[^<]*:${idVar}`, String.raw`<db:input-parameters>`, String.raw`\$\{db\.queryTimeout\}`) }),
    chk(`Flow ${getFlow}`, `When the query returns no row, ${getFlow} raises APP:NOT_FOUND`, { flow: getFlow, has: String.raw`raise-error[^>]*APP:NOT_FOUND` }),
    chk(`Flow ${getFlow}`, `${getFlow} ends by calling the sub-flow ${mapFlow}`, { flow: getFlow, has: String.raw`<db:select.*?flow-ref\s+name="${mapFlow}"` }),

    chk('Sub-flows', `Sub-flow ${validate} raises APP:BAD_REQUEST when the ${idVar} does not match ${c.idExample}`, { flow: validate, has: String.raw`raise-error[^>]*APP:BAD_REQUEST` }),
    chk('Sub-flows', `Sub-flow ${mapFlow} shapes the row for the contract with a DataWeave transform: ${fields.join(', ')}`, { flow: mapFlow, has: all(String.raw`<ee:transform`, ...fields.map((f) => String.raw`${f}\s*:`)) }),
    chk('Sub-flows', 'Sub-flow log-request logs the correlationId', { flow: 'log-request', has: LOGS_ID }),

    chk(F, 'Database down: global-error-handler answers DB:CONNECTIVITY with status 503 (variable httpStatus)', { has: eh('DB:CONNECTIVITY', '503') }),
    chk(F, `${entity} not found: APP:NOT_FOUND (and APIKIT:NOT_FOUND) answers 404`, { has: eh('APP:NOT_FOUND', '404') }),
    chk(F, `Bad ${idVar}: APP:BAD_REQUEST (and APIKIT:BAD_REQUEST) answers 400`, { has: eh('APP:BAD_REQUEST', '400') }),
    chk(F, 'Query fails: DB:QUERY_EXECUTION answers 500 with a safe message', { has: eh('DB:QUERY_EXECUTION', '500') }),
    chk(F, 'Anything else: a last on-error-continue without a type answers 500', { has: String.raw`<on-error-continue\s*>(?:(?!</on-error-).)*?httpStatus(?:(?!</on-error-).)*?500` }),
    chk(F, 'Sub-flow log-failure logs every failure with the correlationId, and build-error-response returns code, message and correlationId', { in: 'error-handling.xml', has: String.raw`<sub-flow\s+name="log-failure"(?:(?!</sub-flow>).)*?correlationId.*?<sub-flow\s+name="build-error-response"(?:(?!</sub-flow>).)*?correlationId` }),
    chk(F, 'The listener sends the status of the failure: http:error-response and http:response take statusCode from vars.httpStatus', { has: String.raw`<http:response[^>]*httpStatus.*?<http:error-response[^>]*httpStatus` }),

    chk('Properties', 'config.yaml keeps http.port and adds db host, name and user', { in: 'config.yaml', has: allf(String.raw`\bdb:`, String.raw`\bhost:`, String.raw`\bname:`, String.raw`\buser:`) }),
    chk('Properties', 'config.yaml sets db.queryTimeout', { in: 'config.yaml', has: String.raw`queryTimeout:` }),
    chk('Properties', 'config.yaml sets db.reconnect with a frequency and a count', { in: 'config.yaml', has: allf(String.raw`reconnect:`, String.raw`frequency:`, String.raw`count:`) }),
    ...extra,
  ]
}

// ---------- Customers System API: base, minor change, breaking change ----------

const customersBase = {
  name: 'customers-system-api',
  version: '1.0.0',
  resource: 'customers',
  idVar: 'customerId',
  idRegex: '/C-[0-9]+/',
  idExample: 'C-7',
  entity: 'Customer',
  impl: 'customers-impl',
  getFlow: 'get-customer-flow',
  validate: 'validate-customer-id',
  mapFlow: 'map-customer-row',
  dbRef: 'Database_Config',
  dbName: 'customers',
  dbPort: '1433',
  nameOfTable: 'customers',
  dbAnswer: 'customers',
  dbConfig: `<db:config name="Database_Config">
    <db:mssql-connection host="@{db.host}" port="@{db.port}" databaseName="@{db.name}" user="@{db.user}" password="@{secure::db.password}">
      <reconnection>
        <reconnect frequency="@{db.reconnect.frequency}" count="@{db.reconnect.count}"/>
      </reconnection>
    </db:mssql-connection>
  </db:config>`,
}

const customersFields = { base: ['customerId', 'name', 'email'], phone: ['customerId', 'name', 'email', 'phone'], v2: ['customerId', 'name', 'contactEmail'] }
const customersBaseTask = (variant) => {
  const sel = { base: 'id, name, email', phone: 'id, name, email, phone', v2: 'id, name, email' }[variant]
  const mapDw = {
    base: '{ customerId: payload[0].id, name: payload[0].name, email: payload[0].email }',
    phone: '{ customerId: payload[0].id, name: payload[0].name, email: payload[0].email, (phone: payload[0].phone) if payload[0].phone != null }',
    v2: '{ customerId: payload[0].id, name: payload[0].name, contactEmail: payload[0].email }',
  }[variant]
  return {
    ...customersBase,
    sql: `SELECT ${sel} FROM customers WHERE id = :customerId`,
    mapDw,
    fields: customersFields[variant],
    ...(variant === 'phone' ? { version: '1.1.0' } : {}),
    ...(variant === 'v2' ? { version: '2.0.0', apiVersion: 'v2' } : {}),
  }
}


const SYSTEM = (() => {
  const c = customersBaseTask('base')
  return {
    brief:
      'The Brightmart order project has no Customers System API yet. Build it as a project: it answers GET /customers/{customerId} from the SQL Server table customers (columns id, name, email) and hides the table from every caller above it. The team expects the APIkit router file, a global file for the configuration, a file for the implementation flows and a file for error handling, plus config.yaml for the defaults. The database host and user come from properties, the password is a protected property. An unknown customer is a 404, a malformed id is a 400, a database that does not answer is a 503 and any other failure is a 500, each with a body that carries a code, a message and the correlation id.',
    checks: sysChecks(c),
    fixedFiles: sysApi(c),
  }
})()

const MINOR = (() => {
  const c = customersBaseTask('phone')
  return {
    brief:
      'Customers System API 1.0.0 returns customerId, name and email. Version 1.1.0 adds the phone number, which the customers table already holds, and is deployed in place over 1.0.0 because the change is only an addition. Old callers must see nothing new when a customer has no phone: the field is left out, not sent as null. The project keeps its router file, a global file, a file for the implementation flows, a file for error handling and config.yaml. Failures keep their codes: unknown customer 404, malformed id 400, database down 503, anything else 500, each with a code, a message and the correlation id.',
    checks: sysChecks(c, [
      chk('Minor change 1.1.0', 'The query behind get-customer-flow also selects the phone column', { flow: 'get-customer-flow', has: String.raw`<db:sql>[^<]*\bphone\b` }),
      chk('Minor change 1.1.0', 'map-customer-row adds phone only when the row has one: a conditional field in DataWeave, and email stays as it was', { flow: 'map-customer-row', has: all(String.raw`\(\s*phone\s*:`, String.raw`\)\s*if\b`, String.raw`email\s*:`) }),
    ]),
    fixedFiles: sysApi(c),
  }
})()

const BREAKING = (() => {
  const c = customersBaseTask('v2')
  return {
    brief:
      'Customers System API 2.0.0 renames the field email to contactEmail, and that breaks every caller that reads email. The new version is a project of its own, running next to 1.x, so each consumer moves when it is ready. Build it with the router file, a global file, a file for the implementation flows, a file for error handling and config.yaml. The answer for one customer is customerId, name and contactEmail, and a response header tells the caller which version answered. The database settings come from properties, the password is protected. Failures: unknown customer 404, malformed id 400, database down 503, anything else 500, each with a code, a message and the correlation id.',
    checks: sysChecks(c, [
      chk('Breaking change 2.0.0', 'map-customer-row sends contactEmail and no longer sends email', { flow: 'map-customer-row', has: String.raw`contactEmail\s*:`, not: String.raw`\bemail\s*:` }),
      chk('Breaking change 2.0.0', 'config.yaml names the version: api, version: v2', { in: 'config.yaml', has: String.raw`api:\s*version:\s*"?v2` }),
      chk('Breaking change 2.0.0', 'The listener response adds the header X-API-Version with the value of the property api.version', { has: String.raw`X-API-Version.*?p\(\s*['"]api\.version['"]\s*\)` }),
    ]),
    fixedFiles: sysApi(c),
  }
})()

// ---------- Inventory System API v2 (onHand) ----------

const INVENTORY = (() => {
  const c = {
    name: 'inventory-system-api',
    version: '2.0.0',
    apiVersion: 'v2',
    resource: 'inventory',
    idVar: 'sku',
    idRegex: '/[A-Z]-[0-9]+/',
    idExample: 'H-100',
    entity: 'Product',
    impl: 'inventory-impl',
    getFlow: 'get-stock-flow',
    validate: 'validate-sku',
    mapFlow: 'map-stock-row',
    dbRef: 'Inventory_Config',
    dbName: 'stock',
    dbPort: '5432',
    nameOfTable: 'stock',
    dbConfigUnused: '',
    sql: 'SELECT sku, available, warehouse FROM stock WHERE sku = :sku',
    mapHeader: '\nvar count = payload[0].available default 0',
    mapDw: `{ sku: payload[0].sku, onHand: if (count < 0) 0 else count, warehouse: payload[0].warehouse }`,
    dbConfig: `<db:config name="Inventory_Config">
    <db:generic-connection url="jdbc:postgresql://@{db.host}:@{db.port}/@{db.name}" driverClassName="org.postgresql.Driver" user="@{db.user}" password="@{secure::db.password}">
      <reconnection>
        <reconnect frequency="@{db.reconnect.frequency}" count="@{db.reconnect.count}"/>
      </reconnection>
    </db:generic-connection>
  </db:config>`,
    fields: ['sku', 'onHand', 'warehouse'],
  }
  const files = sysApi(c)
  return {
    brief:
      'Inventory System API 2.0.0 renames the field available to onHand. It runs as its own application next to v1, so the Process API keeps reading available from v1 and the new store tablets read onHand from v2. Build the v2 project: GET /inventory/{sku} reads the PostgreSQL table stock (sku, available, warehouse). The team expects the router file, a global file, a file for the implementation flows, a file for error handling and config.yaml. A negative count in the table is a data error and is answered as 0. A response header names the version. Failures: unknown sku 404, malformed sku 400, database down 503, anything else 500, each with a code, a message and the correlation id.',
    checks: sysChecks(c, [
      chk('Version 2', 'map-stock-row sends onHand and no longer sends available', { flow: 'map-stock-row', has: String.raw`onHand\s*:`, not: String.raw`\bavailable\s*:` }),
      chk('Version 2', 'A negative stock in the table is answered as 0 in map-stock-row', { flow: 'map-stock-row', has: String.raw`<\s*0` }),
      chk('Version 2', 'config.yaml names the version: api, version: v2', { in: 'config.yaml', has: String.raw`api:\s*version:\s*"?v2` }),
    ]),
    fixedFiles: files,
  }
})()

// ---------- Process API ----------

const PROCESS = (() => {
  const name = 'order-fulfilment-process-api'
  const sapiReq = (key, method, path, body) => `<http:request method="${method}" url="@{${key}.url}${path}" responseTimeout="@{sapi.responseTimeout}">${body ? `\n      <http:body>${body}</http:body>` : ''}
      <http:headers>#[{ 'client_id': p('sapi.client_id'), 'client_secret': p('secure::sapi.client_secret'), 'x-correlation-id': correlationId }]</http:headers>
    </http:request>`
  const files = {
    [`src/main/mule/${name}.xml`]: mainFile({
      name,
      version: '1.0.0',
      routes: [
        ['get:\\orders\\(orderId)\\status', 'get-order-status-flow'],
        ['post:\\orders', 'create-order-flow'],
      ],
    }),
    'src/main/mule/global.xml': mule(['http', 'secure-properties', 'anypoint-mq'], `
  ${propsConfig}
  ${listener}

  <anypoint-mq:config name="Anypoint_MQ_Config">
    <anypoint-mq:connection url="@{mq.url}" clientId="@{mq.clientId}" clientSecret="@{secure::mq.clientSecret}"/>
  </anypoint-mq:config>
`),
    'src/main/mule/order-flows.xml': mule(['ee'], `
  <flow name="get-order-status-flow">
    <flow-ref name="log-request"/>
    <set-variable variableName="orderId" value="#[attributes.uriParams.orderId]"/>
    <flow-ref name="call-orders-sapi"/>
    <set-variable variableName="order" value="#[payload]"/>
    <set-variable variableName="customerId" value="#[vars.order.customerId]"/>
    <set-variable variableName="sku" value="#[vars.order.sku default 'H-100']"/>
    <scatter-gather>
      <route>
        <flow-ref name="call-customers-sapi"/>
      </route>
      <route>
        <try>
          <flow-ref name="call-inventory-sapi"/>
          <error-handler>
            <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
              <logger level="WARN" message="#[correlationId ++ ' stock unknown, the Inventory System API does not answer']"/>
              <set-payload value="#[{ available: null }]"/>
            </on-error-continue>
          </error-handler>
        </try>
      </route>
    </scatter-gather>
    ${dw('{ orderId: vars.order.orderId, status: vars.order.status, customer: { id: customer.id, name: customer.name }, stock: stock.available }', '\nvar customer = payload."0".payload\nvar stock = payload."1".payload')}
  </flow>

  <flow name="create-order-flow">
    <flow-ref name="log-request"/>
    <set-variable variableName="order" value="#[payload]"/>
    <choice>
      <when expression="#[isEmpty(vars.order.customerId) or isEmpty(vars.order.items)]">
        <raise-error type="APP:BAD_REQUEST" description="customerId and items are required"/>
      </when>
    </choice>
    <set-variable variableName="customerId" value="#[vars.order.customerId]"/>
    <try>
      <flow-ref name="call-customers-sapi"/>
      <error-handler>
        <on-error-propagate type="HTTP:NOT_FOUND">
          <raise-error type="APP:UNKNOWN_CUSTOMER" description="The customer does not exist"/>
        </on-error-propagate>
      </error-handler>
    </try>
    <foreach collection="#[vars.order.items]">
      <set-variable variableName="sku" value="#[payload.sku]"/>
      <set-variable variableName="qty" value="#[payload.qty]"/>
      <flow-ref name="call-inventory-sapi"/>
      <choice>
        <when expression="#[payload.available &lt; vars.qty]">
          <raise-error type="APP:OUT_OF_STOCK" description="#['Not enough stock for ' ++ vars.sku]"/>
        </when>
      </choice>
    </foreach>
    <flow-ref name="create-order-in-sapi"/>
    <set-variable variableName="created" value="#[payload]"/>
    <flow-ref name="publish-order-event"/>
    <set-variable variableName="httpStatus" value="201"/>
    ${dw('{ orderId: vars.created.orderId, eventSent: vars.eventSent default false }')}
  </flow>

  <sub-flow name="publish-order-event">
    <try>
      <until-successful maxRetries="@{events.maxRetries}" millisBetweenRetries="@{events.retryWait}">
        <anypoint-mq:publish config-ref="Anypoint_MQ_Config" destination="@{events.queue}">
          <anypoint-mq:body>#[output application/json --- { event: 'order-created', orderId: vars.created.orderId, correlationId: correlationId }]</anypoint-mq:body>
        </anypoint-mq:publish>
      </until-successful>
      <set-variable variableName="eventSent" value="#[true]"/>
      <error-handler>
        <on-error-continue type="MULE:RETRY_EXHAUSTED, ANYPOINT-MQ:CONNECTIVITY">
          <logger level="ERROR" message="#['DEAD-LETTER order event ' ++ vars.created.orderId ++ ' correlation ' ++ correlationId]"/>
          <set-variable variableName="eventSent" value="#[false]"/>
        </on-error-continue>
      </error-handler>
    </try>
  </sub-flow>
`),
    'src/main/mule/sapi-clients.xml': mule(['http'], `
  <sub-flow name="log-request">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] ' ++ attributes.method ++ ' ' ++ attributes.requestPath]"/>
  </sub-flow>

  <sub-flow name="call-orders-sapi">
    ${sapiReq('orders', 'GET', '/orders/#[vars.orderId]')}
  </sub-flow>

  <sub-flow name="call-customers-sapi">
    ${sapiReq('customers', 'GET', '/customers/#[vars.customerId]')}
  </sub-flow>

  <sub-flow name="call-inventory-sapi">
    ${sapiReq('inventory', 'GET', '/inventory/#[vars.sku]')}
  </sub-flow>

  <sub-flow name="create-order-in-sapi">
    ${sapiReq('orders', 'POST', '/orders', '#[output application/json --- vars.order]')}
  </sub-flow>
`),
    'src/main/mule/error-handling.xml': errorFile([
      ['APIKIT:BAD_REQUEST, APP:BAD_REQUEST', 400, 'The request is not valid'],
      ['APIKIT:NOT_FOUND, HTTP:NOT_FOUND', 404, 'The order was not found'],
      ['APP:UNKNOWN_CUSTOMER', 422, 'The customer of the order does not exist'],
      ['APP:OUT_OF_STOCK', 409, 'Not enough stock for the order'],
      ['HTTP:UNAUTHORIZED, HTTP:FORBIDDEN', 502, 'A System API refused the client credentials of this API'],
      ['HTTP:CONNECTIVITY', 503, 'A System API does not answer'],
      ['HTTP:TIMEOUT', 504, 'A System API took too long'],
      ['MULE:COMPOSITE_ROUTING', 502, 'A System API call failed'],
      [null, 500, 'Unexpected error'],
    ]),
    'src/main/resources/config.yaml': `http:
  port: "8081"
sapi:
  client_id: "order-fulfilment-papi"
  responseTimeout: "5000"
mq:
  url: "https://mq-eu-central-1.anypoint.mulesoft.com/api/v1"
  clientId: "local-client"
events:
  queue: "order-events"
  maxRetries: "3"
  retryWait: "2000"
`,
    'src/main/resources/secure.yaml': SECURE_YAML(`sapi:\n  client_secret: "![c2VjcmV0LXBsYWNlaG9sZGVy]"\nmq:\n  clientSecret: "![c2VjcmV0LXBsYWNlaG9sZGVy]"`),
  }
  const sapi = (flow, what, key) =>
    chk('Sub-flows', `Sub-flow ${flow} calls the ${what} System API with http:request, the url from the property ${key}.url and responseTimeout from sapi.responseTimeout, and sends the headers client_id from sapi.client_id and client_secret from secure::sapi.client_secret`, {
      flow,
      has: all(String.raw`<http:request\s`, String.raw`url="\$\{${key}\.url\}`, String.raw`responseTimeout="\$\{sapi\.responseTimeout\}"`, String.raw`client_id.*?p\(\s*['"]sapi\.client_id['"]\s*\)`, String.raw`client_secret.*?p\(\s*['"]secure::sapi\.client_secret['"]\s*\)`),
    })
  const F = 'Failure scenarios'
  return {
    brief:
      'Brightmart needs the Order Fulfilment Process API between the experience layer and three System APIs (Customers, Orders, Inventory). GET /orders/{orderId}/status reads the order, then the customer and the stock side by side, and answers orderId, status, customer (id, name) and stock. POST /orders checks that the customer exists, checks the stock of each item, creates the order and sends an event to the queue order-events. Calls to the System APIs carry client_id and client_secret from properties, the secret protected. The team expects the router file, global.xml, order flows, the System API client sub-flows, error handling and config.yaml. Decide what each failure answers: a System API that is down, slow, or refuses the credentials, an unknown order, an unknown customer, too little stock, and a queue that is down.',
    checks: [
      chk('Project files', 'Keep order-fulfilment-process-api.xml as the router file: its APIkit flows send GET status and POST orders to get-order-status-flow and create-order-flow with flow-ref', { in: 'order-fulfilment-process-api.xml', has: allf(String.raw`flow-ref\s+name="get-order-status-flow"`, String.raw`flow-ref\s+name="create-order-flow"`) }),
      chk('Project files', 'Create order-flows.xml with the flows get-order-status-flow and create-order-flow', { in: 'order-flows.xml', has: allf(String.raw`<flow\s+name="get-order-status-flow"`, String.raw`<flow\s+name="create-order-flow"`) }),
      chk('Project files', 'Create sapi-clients.xml with the sub-flows call-orders-sapi, call-customers-sapi, call-inventory-sapi, create-order-in-sapi and log-request', { in: 'sapi-clients.xml', has: allf(...['call-orders-sapi', 'call-customers-sapi', 'call-inventory-sapi', 'create-order-in-sapi', 'log-request'].map((n) => String.raw`<sub-flow\s+name="${n}"`)) }),

      chk('Global configuration', 'global.xml loads config.yaml with configuration-properties and reads secure.yaml with secure-properties:config', { in: 'global.xml', has: allf(String.raw`<configuration-properties\s[^>]*config\.yaml`, String.raw`<secure-properties:config`) }),
      chk('Global configuration', 'error-handling.xml makes global-error-handler the default error handler with defaultErrorHandler-ref on the configuration element', { in: 'error-handling.xml', has: String.raw`<configuration\s[^>]*defaultErrorHandler-ref="global-error-handler"` }),
      chk('Global configuration', 'global.xml has the Anypoint MQ config with the url from mq.url and the secret from secure::mq.clientSecret', { in: 'global.xml', has: allf(String.raw`<anypoint-mq:config`, String.raw`\$\{mq\.url\}`, String.raw`\$\{secure::mq\.clientSecret\}`) }),

      chk('Flow get-order-status-flow', 'get-order-status-flow reads the order first with flow-ref call-orders-sapi and keeps it in the variable order', { flow: 'get-order-status-flow', has: String.raw`flow-ref\s+name="call-orders-sapi".*?variableName="order"` }),
      chk('Flow get-order-status-flow', 'get-order-status-flow reads the customer and the stock side by side with a scatter-gather and the flow-refs call-customers-sapi and call-inventory-sapi', { flow: 'get-order-status-flow', has: all(String.raw`<scatter-gather`, String.raw`flow-ref\s+name="call-customers-sapi"`, String.raw`flow-ref\s+name="call-inventory-sapi"`) }),
      chk('Flow get-order-status-flow', 'get-order-status-flow answers orderId, status, customer and stock with a DataWeave transform', { flow: 'get-order-status-flow', has: all(String.raw`<ee:transform`, String.raw`orderId\s*:`, String.raw`status\s*:`, String.raw`customer\s*:`, String.raw`stock\s*:`) }),
      chk('Flow create-order-flow', 'create-order-flow checks the customer with call-customers-sapi, loops over the items with foreach to check the stock, then calls create-order-in-sapi', { flow: 'create-order-flow', has: String.raw`call-customers-sapi.*?<foreach.*?call-inventory-sapi.*?create-order-in-sapi` }),
      chk('Flow create-order-flow', 'create-order-flow ends with flow-ref publish-order-event and answers 201 (httpStatus)', { flow: 'create-order-flow', has: String.raw`publish-order-event.*?httpStatus.*?201` }),

      sapi('call-orders-sapi', 'Orders', 'orders'),
      sapi('call-customers-sapi', 'Customers', 'customers'),
      sapi('call-inventory-sapi', 'Inventory', 'inventory'),
      chk('Sub-flows', 'Sub-flow publish-order-event publishes to the queue from events.queue with anypoint-mq:publish', { flow: 'publish-order-event', has: String.raw`<anypoint-mq:publish[^>]*\$\{events\.queue\}` }),
      chk('Sub-flows', 'Sub-flow log-request logs the correlationId', { flow: 'log-request', has: LOGS_ID }),

      chk(F, 'System API down: HTTP:CONNECTIVITY answers 503', { has: eh('HTTP:CONNECTIVITY', '503') }),
      chk(F, 'System API too slow: HTTP:TIMEOUT answers 504', { has: eh('HTTP:TIMEOUT', '504') }),
      chk(F, 'Credentials refused: HTTP:UNAUTHORIZED and HTTP:FORBIDDEN from a System API answer 502', { has: eh('HTTP:UNAUTHORIZED', '502') }),
      chk(F, 'Order not found: HTTP:NOT_FOUND answers 404', { has: eh('HTTP:NOT_FOUND', '404') }),
      chk(F, 'Unknown customer on create: create-order-flow turns HTTP:NOT_FOUND into APP:UNKNOWN_CUSTOMER, answered 422', { has: '^' + allf('raise-error[^>]*APP:UNKNOWN_CUSTOMER') + '.*?' + eh('APP:UNKNOWN_CUSTOMER', '422') }),
      chk(F, 'Too little stock: APP:OUT_OF_STOCK answers 409', { has: eh('APP:OUT_OF_STOCK', '409') }),
      chk(F, 'Stock service down while reading a status: the stock route of the scatter-gather has a try that falls back to stock null for HTTP:CONNECTIVITY or HTTP:TIMEOUT', { flow: 'get-order-status-flow', has: String.raw`<try>.*?on-error-continue[^>]*HTTP:(?:CONNECTIVITY|TIMEOUT)` }),
      chk(F, 'Queue down: publish-order-event retries with until-successful (maxRetries from events.maxRetries) and on MULE:RETRY_EXHAUSTED logs an ERROR and continues', { flow: 'publish-order-event', has: all(String.raw`<until-successful[^>]*\$\{events\.maxRetries\}`, String.raw`on-error-continue[^>]*MULE:RETRY_EXHAUSTED`, String.raw`level="ERROR"`) }),
      chk(F, 'Bad body: APP:BAD_REQUEST raised by create-order-flow answers 400', { flow: 'create-order-flow', has: String.raw`raise-error[^>]*APP:BAD_REQUEST` }),

      chk('Properties', 'config.yaml sets sapi.responseTimeout. The System API addresses customers.url, orders.url and inventory.url are deployment properties and stay out of config.yaml', { in: 'config.yaml', has: String.raw`responseTimeout:`, not: String.raw`(?:customers|orders|inventory)\s*:\s*(?:url|host|port)` }),
      chk('Properties', 'config.yaml sets events.queue, events.maxRetries and events.retryWait', { in: 'config.yaml', has: allf(String.raw`queue:`, String.raw`maxRetries:`, String.raw`retryWait:`) }),
    ],
    fixedFiles: files,
  }
})()

// ---------- Experience API ----------

const EXPERIENCE = (() => {
  const name = 'partner-orders-experience-api'
  const call = (method, path, body) => `<http:request method="${method}" url="@{papi.url}${path}" responseTimeout="@{process.responseTimeout}">${body ? `\n      <http:body>${body}</http:body>` : ''}
      <http:headers>#[{ 'client_id': p('papi.client_id'), 'client_secret': p('secure::papi.client_secret'), 'x-correlation-id': correlationId }]</http:headers>
    </http:request>`
  const files = {
    [`src/main/mule/${name}.xml`]: mainFile({
      name,
      version: '1.0.0',
      routes: [
        ['get:\\partner-orders\\(orderId)', 'get-partner-order-flow'],
        ['post:\\partner-orders', 'create-partner-order-flow'],
      ],
    }),
    'src/main/mule/global.xml': mule(['http', 'secure-properties'], `
  ${propsConfig}
  ${listener}
`),
    'src/main/mule/partner-orders.xml': mule(['ee', 'http'], `
  <flow name="get-partner-order-flow">
    <flow-ref name="log-request"/>
    <set-variable variableName="requiredScope" value="#[p('scope.read')]"/>
    <flow-ref name="check-partner-access"/>
    <set-variable variableName="orderId" value="#[attributes.uriParams.orderId]"/>
    ${call('GET', '/orders/#[vars.orderId]/status')}
    <flow-ref name="shape-partner-order"/>
  </flow>

  <flow name="create-partner-order-flow">
    <flow-ref name="log-request"/>
    <set-variable variableName="requiredScope" value="#[p('scope.write')]"/>
    <flow-ref name="check-partner-access"/>
    <choice>
      <when expression="#[isEmpty(payload.customerId) or isEmpty(payload.items)]">
        <raise-error type="APP:BAD_REQUEST" description="customerId and items are required"/>
      </when>
    </choice>
    ${call('POST', '/orders', '#[payload]')}
    <set-variable variableName="httpStatus" value="201"/>
    ${dw('{ orderId: payload.orderId }')}
  </flow>

  <sub-flow name="check-partner-access">
    <set-variable variableName="partnerId" value="#[attributes.headers.'x-partner-id']"/>
    <choice>
      <when expression="#[isEmpty(vars.partnerId)]">
        <raise-error type="APP:UNAUTHORIZED" description="The header x-partner-id is missing"/>
      </when>
      <when expression="#[not ((p('partners.allowed') splitBy ',') contains vars.partnerId)]">
        <raise-error type="APP:FORBIDDEN" description="#['Partner ' ++ vars.partnerId ++ ' is not allowed']"/>
      </when>
      <when expression="#[not (((attributes.headers.'x-scopes' default '') splitBy ' ') contains vars.requiredScope)]">
        <raise-error type="APP:FORBIDDEN" description="#['The scope ' ++ vars.requiredScope ++ ' is missing']"/>
      </when>
    </choice>
  </sub-flow>

  <sub-flow name="shape-partner-order">
    ${dw('{ orderId: payload.orderId, status: payload.status, customer: { id: payload.customer.id, name: payload.customer.name }, stock: payload.stock default "unknown" }')}
  </sub-flow>

  <sub-flow name="log-request">
    <logger level="INFO" message="#['[' ++ correlationId ++ '] partner ' ++ (attributes.headers.'x-partner-id' default 'none') ++ ' ' ++ attributes.method ++ ' ' ++ attributes.requestPath]"/>
  </sub-flow>
`),
    'src/main/mule/error-handling.xml': errorFile([
      ['APIKIT:BAD_REQUEST, APP:BAD_REQUEST', 400, 'The request is not valid'],
      ['APP:UNAUTHORIZED', 401, 'The partner is not identified'],
      ['APP:FORBIDDEN', 403, 'The partner may not do this'],
      ['APIKIT:NOT_FOUND, HTTP:NOT_FOUND', 404, 'The order was not found'],
      ['HTTP:TOO_MANY_REQUESTS', 429, 'Too many requests, try again later'],
      ['HTTP:CONNECTIVITY', 503, 'Orders are not available now'],
      ['HTTP:TIMEOUT', 504, 'Orders took too long to answer'],
      [null, 500, 'Unexpected error'],
    ]),
    'src/main/resources/config.yaml': `http:
  port: "8081"
process:
  responseTimeout: "8000"
papi:
  client_id: "partner-orders-eapi"
partners:
  allowed: "P-100,P-200,P-300"
scope:
  read: "orders.read"
  write: "orders.write"
`,
    'src/main/resources/secure.yaml': SECURE_YAML(`papi:\n  client_secret: "![c2VjcmV0LXBsYWNlaG9sZGVy]"`),
  }
  const F = 'Failure scenarios'
  return {
    brief:
      'Partners get their own view of an order from the Partner Orders Experience API: GET /partner-orders/{orderId} shows the order status, the customer (id and name only, never the email) and the stock, and POST /partner-orders creates an order. Everything comes from the Process API, called with client_id and client_secret from properties, the secret protected. Before any call the API checks the header x-partner-id against the list of allowed partners in the properties, and checks that the header x-scopes holds the scope the operation needs. The team expects the router file, global.xml, a file for the partner flows, error handling and config.yaml. Decide what each failure answers: missing partner id, partner not on the list, missing scope, unknown order, a Process API that is down, slow or answers too many requests, and a bad order body.',
    checks: [
      chk('Project files', 'Keep partner-orders-experience-api.xml as the router file: its APIkit flows send GET and POST to get-partner-order-flow and create-partner-order-flow with flow-ref', { in: 'partner-orders-experience-api.xml', has: allf(String.raw`flow-ref\s+name="get-partner-order-flow"`, String.raw`flow-ref\s+name="create-partner-order-flow"`) }),
      chk('Project files', 'Create partner-orders.xml with the flows get-partner-order-flow and create-partner-order-flow', { in: 'partner-orders.xml', has: allf(String.raw`<flow\s+name="get-partner-order-flow"`, String.raw`<flow\s+name="create-partner-order-flow"`) }),
      chk('Project files', 'Create error-handling.xml with the error-handler global-error-handler', { in: 'error-handling.xml', has: String.raw`<error-handler\s+name="global-error-handler"` }),

      chk('Global configuration', 'global.xml loads config.yaml with configuration-properties and reads secure.yaml with secure-properties:config', { in: 'global.xml', has: allf(String.raw`<configuration-properties\s[^>]*config\.yaml`, String.raw`<secure-properties:config`) }),
      chk('Global configuration', 'error-handling.xml makes global-error-handler the default error handler with defaultErrorHandler-ref on the configuration element', { in: 'error-handling.xml', has: String.raw`<configuration\s[^>]*defaultErrorHandler-ref="global-error-handler"` }),
      chk('Flow get-partner-order-flow', 'get-partner-order-flow sets the variable requiredScope from the property scope.read and calls check-partner-access before it calls the Process API', { flow: 'get-partner-order-flow', has: String.raw`requiredScope.*?scope\.read.*?flow-ref\s+name="check-partner-access".*?<http:request` }),
      chk('Flow get-partner-order-flow', 'get-partner-order-flow calls the Process API with http:request, the url from the property papi.url and responseTimeout from process.responseTimeout, and sends the headers client_id from papi.client_id and client_secret from secure::papi.client_secret', { flow: 'get-partner-order-flow', has: all(String.raw`<http:request\s`, String.raw`url="\$\{papi\.url\}`, String.raw`responseTimeout="\$\{process\.responseTimeout\}"`, String.raw`client_id.*?p\(\s*['"]papi\.client_id['"]\s*\)`, String.raw`client_secret.*?p\(\s*['"]secure::papi\.client_secret['"]\s*\)`) }),
      chk('Flow get-partner-order-flow', 'get-partner-order-flow ends with flow-ref shape-partner-order', { flow: 'get-partner-order-flow', has: String.raw`<http:request.*?flow-ref\s+name="shape-partner-order"` }),
      chk('Flow create-partner-order-flow', 'create-partner-order-flow needs the scope from scope.write, validates customerId and items, then posts to the Process API', { flow: 'create-partner-order-flow', has: String.raw`scope\.write.*?check-partner-access.*?raise-error[^>]*APP:BAD_REQUEST.*?<http:request[^>]*POST` }),

      chk('Sub-flows', 'Sub-flow check-partner-access reads the header x-partner-id and checks it against the property partners.allowed', { flow: 'check-partner-access', has: all(String.raw`x-partner-id`, String.raw`partners\.allowed`) }),
      chk('Sub-flows', 'Sub-flow check-partner-access checks the header x-scopes for the variable requiredScope', { flow: 'check-partner-access', has: all(String.raw`x-scopes`, String.raw`requiredScope`) }),
      chk('Sub-flows', 'Sub-flow shape-partner-order is a DataWeave transform with orderId, status, customer (id, name) and stock, and sends no email', { flow: 'shape-partner-order', has: all(String.raw`<ee:transform`, String.raw`orderId\s*:`, String.raw`customer\s*:`, String.raw`stock\s*:`), not: String.raw`email` }),
      chk('Sub-flows', 'Sub-flow shape-partner-order gives stock a default when the Process API sends none', { flow: 'shape-partner-order', has: String.raw`stock\s*:[^,}]*\bdefault\b` }),
      chk('Sub-flows', 'Sub-flow log-request logs the correlationId and the partner id', { flow: 'log-request', has: all(LOGS_ID, String.raw`x-partner-id`) }),

      chk(F, 'No partner id: check-partner-access raises APP:UNAUTHORIZED, answered 401', { has: '^' + allf('raise-error[^>]*APP:UNAUTHORIZED') + '.*?' + eh('APP:UNAUTHORIZED', '401') }),
      chk(F, 'Partner not on the list, or scope missing: check-partner-access raises APP:FORBIDDEN, answered 403', { has: '^' + allf('raise-error[^>]*APP:FORBIDDEN') + '.*?' + eh('APP:FORBIDDEN', '403') }),
      chk(F, 'Order not found: HTTP:NOT_FOUND from the Process API answers 404', { has: eh('HTTP:NOT_FOUND', '404') }),
      chk(F, 'Process API down: HTTP:CONNECTIVITY answers 503', { has: eh('HTTP:CONNECTIVITY', '503') }),
      chk(F, 'Process API too slow: HTTP:TIMEOUT answers 504', { has: eh('HTTP:TIMEOUT', '504') }),
      chk(F, 'Partner over quota: HTTP:TOO_MANY_REQUESTS answers 429', { has: eh('TOO_MANY_REQUESTS', '429') }),
      chk(F, 'Bad body: APP:BAD_REQUEST answers 400', { has: eh('APP:BAD_REQUEST', '400') }),
      chk(F, 'Every failure is logged by log-failure with the correlationId, and build-error-response returns code, message and correlationId', { in: 'error-handling.xml', has: String.raw`<sub-flow\s+name="log-failure"(?:(?!</sub-flow>).)*?correlationId.*?<sub-flow\s+name="build-error-response"(?:(?!</sub-flow>).)*?correlationId` }),

      chk('Properties', 'config.yaml sets process.responseTimeout, and holds no address of the Process API: papi.url is a deployment property, set in Runtime Manager', { in: 'config.yaml', has: String.raw`responseTimeout:`, not: String.raw`papi\s*:\s*url` }),
      chk('Properties', 'config.yaml sets papi.client_id and the list partners.allowed', { in: 'config.yaml', has: allf(String.raw`client_id:`, String.raw`allowed:`) }),
      chk('Properties', 'config.yaml sets the scopes scope.read and scope.write', { in: 'config.yaml', has: allf(String.raw`scope:`, String.raw`read:`, String.raw`write:`) }),
    ],
    fixedFiles: files,
  }
})()

// ---------- what Run and Debug execute: the backend of each lab, failure cases, requests and checked runs ----------

const KEY = { 'mule.key': 'brightmart-local-key' }
const get = (path, headers = {}) => ({ http: { method: 'GET', path, query: {}, headers, body: null } })
const post = (path, body, headers = {}) => ({ http: { method: 'POST', path, query: {}, headers, body } })
const down = { systems: { db: { fault: 'CONNECTIVITY' } } }
const customersDb = (rows) => ({ customers: { key: 'id', rows } })

// the three Customers variants read the same table; 1.1.0 adds phone, 2.0.0 answers contactEmail
const customersScenario = (withPhone) => ({
  systems: {
    db: {
      tables: customersDb([
        { id: 'C-7', name: 'Dana Whitfield', email: 'dana.whitfield@brightmart.example', ...(withPhone && { phone: '+1 555 0107' }) },
        { id: 'C-12', name: 'Omar Haddad', email: 'omar.haddad@brightmart.example', ...(withPhone && { phone: null }) },
      ]),
    },
  },
  properties: KEY,
})
const customersCases = [
  { label: 'The database is down', patch: down },
  { label: 'No such customer', patch: { systems: { db: { tables: customersDb([]) } } } },
  { label: 'The query fails', patch: { systems: { db: { failWhen: [{ match: 'FROM customers', fault: 'QUERY_EXECUTION', description: 'Invalid column name' }] } } } },
]
const customersFailRuns = () => [
  { label: 'A malformed id is a 400', trigger: get('/api/customers/abc'), expect: { status: 400, bodyHas: 'APIKIT:BAD_REQUEST|APP:BAD_REQUEST', handled: 'BAD_REQUEST' } },
  { label: 'An unknown customer is a 404', case: 'No such customer', trigger: get('/api/customers/C-7'), expect: { status: 404, bodyHas: 'Customer not found', handled: 'NOT_FOUND' } },
  { label: 'A database that does not answer is a 503', case: 'The database is down', trigger: get('/api/customers/C-7'), expect: { status: 503, bodyHas: 'customers database does not answer.*correlationId', handled: 'DB:CONNECTIVITY' } },
  { label: 'A failing query is a 500', case: 'The query fails', trigger: get('/api/customers/C-7'), expect: { status: 500, bodyHas: 'The query failed', logHas: 'DB:QUERY_EXECUTION' } },
]
const customersRequests = [
  { label: 'Customer C-7', http: get('/api/customers/C-7').http },
  { label: 'Customer C-12', http: get('/api/customers/C-12').http },
  { label: 'A malformed id', http: get('/api/customers/abc').http },
]

const SYSTEM_RUN = {
  scenario: customersScenario(false),
  cases: customersCases,
  requests: customersRequests,
  runs: [
    { label: 'Customer C-7 is returned without any other column', trigger: get('/api/customers/C-7'), expect: { status: 200, bodyHas: '"customerId":"C-7".*Dana Whitfield.*dana.whitfield', logHas: 'reading customer C-7' } },
    ...customersFailRuns(),
  ],
}

const MINOR_RUN = {
  scenario: customersScenario(true),
  cases: customersCases,
  requests: customersRequests,
  runs: [
    { label: 'A customer with a phone number gets the phone', trigger: get('/api/customers/C-7'), expect: { status: 200, bodyHas: '"phone":"\\+1 555 0107"' } },
    { label: 'A customer without a phone has no phone field, not null', trigger: get('/api/customers/C-12'), expect: { status: 200, bodyHas: '^(?!.*phone).*Omar Haddad' } },
    ...customersFailRuns(),
  ],
}

const BREAKING_RUN = {
  scenario: customersScenario(false),
  cases: customersCases,
  requests: customersRequests,
  runs: [
    { label: 'The answer holds contactEmail and no email', trigger: get('/api/customers/C-7'), expect: { status: 200, bodyHas: '"contactEmail":"dana.whitfield@brightmart.example"' } },
    { label: 'The answer has no field called email', trigger: get('/api/customers/C-7'), expect: { status: 200, bodyHas: '^(?!.*"email").*contactEmail' } },
    ...customersFailRuns(),
  ],
}

const INVENTORY_RUN = {
  scenario: {
    systems: {
      db: {
        tables: {
          stock: {
            key: 'sku',
            rows: [
              { sku: 'H-100', available: 42, warehouse: 'LEEDS' },
              { sku: 'H-200', available: -3, warehouse: 'LEEDS' },
            ],
          },
        },
      },
    },
    properties: KEY,
  },
  cases: [
    { label: 'The database is down', patch: down },
    { label: 'No such product', patch: { systems: { db: { tables: { stock: { key: 'sku', rows: [] } } } } } },
    { label: 'The query fails', patch: { systems: { db: { failWhen: [{ match: 'FROM stock', fault: 'QUERY_EXECUTION', description: 'Invalid object name' }] } } } },
  ],
  requests: [
    { label: 'Stock of H-100', http: get('/api/inventory/H-100').http },
    { label: 'Stock of H-200 (a negative count in the table)', http: get('/api/inventory/H-200').http },
    { label: 'A malformed sku', http: get('/api/inventory/100').http },
  ],
  runs: [
    { label: 'H-100 answers onHand, not available', trigger: get('/api/inventory/H-100'), expect: { status: 200, bodyHas: '"onHand":42.*LEEDS', logHas: 'reading product H-100' } },
    { label: 'A negative count is answered as 0', trigger: get('/api/inventory/H-200'), expect: { status: 200, bodyHas: '"onHand":0' } },
    { label: 'A malformed sku is a 400', trigger: get('/api/inventory/100'), expect: { status: 400, bodyHas: 'The sku is not valid', handled: 'BAD_REQUEST' } },
    { label: 'An unknown sku is a 404', case: 'No such product', trigger: get('/api/inventory/H-100'), expect: { status: 404, bodyHas: 'Product not found', handled: 'NOT_FOUND' } },
    { label: 'A database that does not answer is a 503', case: 'The database is down', trigger: get('/api/inventory/H-100'), expect: { status: 503, bodyHas: 'stock database does not answer', handled: 'DB:CONNECTIVITY' } },
    { label: 'A failing query is a 500', case: 'The query fails', trigger: get('/api/inventory/H-100'), expect: { status: 500, bodyHas: 'The query failed', logHas: 'DB:QUERY_EXECUTION' } },
  ],
}

// the Process API: three System APIs and the queue order-events
const SAPI_URLS = { 'orders.url': 'http://localhost:8082', 'customers.url': 'http://localhost:8083', 'inventory.url': 'http://localhost:8084' }
const ok = (body, extra = {}) => ({ respond: { status: 200, body }, ...extra })
const processEndpoints = {
  http: [
    { method: 'GET', path: '/orders/{orderId}', ...ok({ orderId: 'O-1001', customerId: 'C-7', sku: 'H-100', status: 'PACKED' }) },
    { method: 'POST', path: '/orders', respond: { status: 201, body: { orderId: 'O-1002' } } },
    { method: 'GET', path: '/customers/{customerId}', ...ok({ id: 'C-7', name: 'Dana Whitfield', email: 'dana.whitfield@brightmart.example' }) },
    { method: 'GET', path: '/inventory/{sku}', ...ok({ sku: 'H-100', available: 42 }) },
  ],
}
const NEW_ORDER = { customerId: 'C-7', items: [{ sku: 'H-100', qty: 2 }] }
const endpoint = (method, path, respond, extra = {}) => ({ systems: { http: [{ method, path, respond, ...extra }] } })

const PROCESS_RUN = {
  scenario: { systems: { ...processEndpoints, queues: { 'order-events': {} } }, properties: { ...KEY, ...SAPI_URLS } },
  cases: [
    { label: 'The Inventory System API is down', patch: endpoint('GET', '/inventory/{sku}', { status: 200, body: null }, { respond: undefined, responses: [{ fault: 'CONNECTIVITY' }] }) },
    { label: 'The Customers System API is slow', patch: endpoint('GET', '/customers/{customerId}', { status: 200, body: { id: 'C-7', name: 'Dana Whitfield' } }, { latencyMs: 15000 }) },
    { label: 'The Orders System API refuses the credentials', patch: endpoint('GET', '/orders/{orderId}', { status: 401, body: { message: 'Invalid client credentials' } }) },
    { label: 'No such order', patch: endpoint('GET', '/orders/{orderId}', { status: 404, body: { message: 'Order not found' } }) },
    { label: 'No such customer', patch: endpoint('GET', '/customers/{customerId}', { status: 404, body: { message: 'Customer not found' } }) },
    { label: 'Too little stock', patch: endpoint('GET', '/inventory/{sku}', { status: 200, body: { sku: 'H-100', available: 1 } }) },
    { label: 'The queue order-events is down', patch: { systems: { queues: { 'order-events': { fault: true } } } } },
  ],
  requests: [
    { label: 'Status of order O-1001', http: get('/api/orders/O-1001/status').http },
    { label: 'Create an order for C-7', http: post('/api/orders', NEW_ORDER).http },
    { label: 'Create an order without items', http: post('/api/orders', { customerId: 'C-7' }).http },
  ],
  runs: [
    { label: 'The status joins the order, the customer and the stock', trigger: get('/api/orders/O-1001/status'), expect: { status: 200, bodyHas: '"orderId":"O-1001".*PACKED.*Dana Whitfield.*"stock":42', logHas: 'GET /api/orders/O-1001/status' } },
    { label: 'A new order is created and the event is sent', trigger: post('/api/orders', NEW_ORDER), expect: { status: 201, bodyHas: '"orderId":"O-1002".*"eventSent":true' } },
    { label: 'An order without items is a 400', trigger: post('/api/orders', { customerId: 'C-7' }), expect: { status: 400, handled: 'BAD_REQUEST' } },
    { label: 'Stock unknown still gives the status, stock is null', case: 'The Inventory System API is down', trigger: get('/api/orders/O-1001/status'), expect: { status: 200, bodyHas: '"stock":null', logHas: 'stock unknown' } },
    { label: 'A slow System API fails the status', case: 'The Customers System API is slow', trigger: get('/api/orders/O-1001/status'), expect: { status: 502, handled: 'TIMEOUT|COMPOSITE_ROUTING' } },
    { label: 'Refused credentials are a 502', case: 'The Orders System API refuses the credentials', trigger: get('/api/orders/O-1001/status'), expect: { status: 502, bodyHas: 'refused the client credentials', handled: 'HTTP:UNAUTHORIZED' } },
    { label: 'An unknown order is a 404', case: 'No such order', trigger: get('/api/orders/O-9/status'), expect: { status: 404, bodyHas: 'order was not found', handled: 'HTTP:NOT_FOUND' } },
    { label: 'An unknown customer is a 422', case: 'No such customer', trigger: post('/api/orders', NEW_ORDER), expect: { status: 422, bodyHas: 'customer of the order does not exist', handled: 'APP:UNKNOWN_CUSTOMER' } },
    { label: 'Too little stock is a 409', case: 'Too little stock', trigger: post('/api/orders', NEW_ORDER), expect: { status: 409, bodyHas: 'Not enough stock', handled: 'APP:OUT_OF_STOCK' } },
    { label: 'A queue that is down dead-letters the event, the order stays created', case: 'The queue order-events is down', trigger: post('/api/orders', NEW_ORDER), expect: { status: 201, bodyHas: '"eventSent":false', logHas: 'DEAD-LETTER order event O-1002' } },
  ],
}

// the Experience API: partners, scopes and the Process API
const PARTNER = { 'x-partner-id': 'P-100', 'x-scopes': 'orders.read orders.write' }
const PARTNER_ORDER = { orderId: 'O-1001', status: 'PACKED', customer: { id: 'C-7', name: 'Dana Whitfield', email: 'dana.whitfield@brightmart.example' }, stock: 42 }
const EXPERIENCE_RUN = {
  scenario: {
    systems: {
      http: [
        { method: 'GET', path: '/orders/{orderId}/status', respond: { status: 200, body: PARTNER_ORDER } },
        { method: 'POST', path: '/orders', respond: { status: 201, body: { orderId: 'O-1002' } } },
      ],
    },
    properties: { ...KEY, 'papi.url': 'http://localhost:8082' },
  },
  cases: [
    { label: 'The Process API is down', patch: endpoint('GET', '/orders/{orderId}/status', {}, { respond: undefined, responses: [{ fault: 'CONNECTIVITY' }] }) },
    { label: 'The Process API is slow', patch: endpoint('GET', '/orders/{orderId}/status', { status: 200, body: PARTNER_ORDER }, { latencyMs: 15000 }) },
    { label: 'The Process API answers too many requests', patch: endpoint('GET', '/orders/{orderId}/status', { status: 429, body: { message: 'Quota exceeded' } }) },
    { label: 'No such order', patch: endpoint('GET', '/orders/{orderId}/status', { status: 404, body: { message: 'Order not found' } }) },
  ],
  requests: [
    { label: 'Order O-1001 as partner P-100', http: get('/api/partner-orders/O-1001', PARTNER).http },
    { label: 'Create an order as partner P-100', http: post('/api/partner-orders', NEW_ORDER, PARTNER).http },
    { label: 'No partner id', http: get('/api/partner-orders/O-1001').http },
    { label: 'Partner P-999 is not on the list', http: get('/api/partner-orders/O-1001', { 'x-partner-id': 'P-999', 'x-scopes': 'orders.read' }).http },
  ],
  runs: [
    { label: 'A partner sees status, customer id and name and stock, never the email', trigger: get('/api/partner-orders/O-1001', PARTNER), expect: { status: 200, bodyHas: '^(?!.*email).*PACKED.*Dana Whitfield.*"stock":42' } },
    { label: 'A partner creates an order', trigger: post('/api/partner-orders', NEW_ORDER, PARTNER), expect: { status: 201, bodyHas: '"orderId":"O-1002"' } },
    { label: 'No partner id is a 401', trigger: get('/api/partner-orders/O-1001'), expect: { status: 401, handled: 'APP:UNAUTHORIZED' } },
    { label: 'A partner not on the list is a 403', trigger: get('/api/partner-orders/O-1001', { 'x-partner-id': 'P-999', 'x-scopes': 'orders.read' }), expect: { status: 403, handled: 'APP:FORBIDDEN', logHas: 'P-999 is not allowed' } },
    { label: 'A missing scope is a 403', trigger: post('/api/partner-orders', NEW_ORDER, { 'x-partner-id': 'P-100', 'x-scopes': 'orders.read' }), expect: { status: 403, logHas: 'scope orders.write is missing' } },
    { label: 'A bad order body is a 400', trigger: post('/api/partner-orders', { customerId: 'C-7' }, PARTNER), expect: { status: 400, handled: 'BAD_REQUEST' } },
    { label: 'A Process API that is down is a 503', case: 'The Process API is down', trigger: get('/api/partner-orders/O-1001', PARTNER), expect: { status: 503, bodyHas: 'not available now', handled: 'HTTP:CONNECTIVITY' } },
    { label: 'A slow Process API is a 504', case: 'The Process API is slow', trigger: get('/api/partner-orders/O-1001', PARTNER), expect: { status: 504, handled: 'HTTP:TIMEOUT' } },
    { label: 'Too many requests is a 429', case: 'The Process API answers too many requests', trigger: get('/api/partner-orders/O-1001', PARTNER), expect: { status: 429, handled: 'TOO_MANY_REQUESTS' } },
    { label: 'An unknown order is a 404', case: 'No such order', trigger: get('/api/partner-orders/O-9', PARTNER), expect: { status: 404, handled: 'NOT_FOUND' } },
  ],
}

export const PROJECT = {
  'p-led-system': { ...SYSTEM, ...SYSTEM_RUN },
  'p-led-process': { ...PROCESS, ...PROCESS_RUN },
  'p-led-experience': { ...EXPERIENCE, ...EXPERIENCE_RUN },
  'p-ver-side-by-side': { ...INVENTORY, ...INVENTORY_RUN },
  'p-ver-minor-in-place': { ...MINOR, ...MINOR_RUN },
  'p-fail-led-breaking-change': { ...BREAKING, ...BREAKING_RUN },
}
