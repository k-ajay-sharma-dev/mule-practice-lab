// The six Mule projects of go-live part 14: what the learner finds in Studio (the specification and an almost empty
// project), the model answer (global.xml, the flows, config.yaml, an MUnit suite) and the checks of the Task tab.
import { chk } from '../../studio-project/kit.js'
import { loosened } from '../../loosen.js'
import { ramlOf } from '../../platform-enterprise.js'
import { estateDef } from '../../platform-enterprise-packages.js'
import { apiFlow } from '../golive-studio/gl-task-kit.js'
import { B2B, EDI, ORDERS, PO_SYS, PRC, SBX_URL, SUP, VERSION, pkgOf } from './base.js'

export const YAML = 'src/main/resources/config.yaml'
export const GLOBAL = 'src/main/mule/global.xml'
export const mainPath = (name) => `src/main/mule/${name}.xml`
export const munitPath = (name) => `src/test/munit/${name}-test-suite.xml`

const NS = {
  http: 'http://www.mulesoft.org/schema/mule/http',
  apikit: 'http://www.mulesoft.org/schema/mule/mule-apikit',
  'api-gateway': 'http://www.mulesoft.org/schema/mule/api-gateway',
  ee: 'http://www.mulesoft.org/schema/mule/ee/core',
  sap: 'http://www.mulesoft.org/schema/mule/sap',
  x12: 'http://www.mulesoft.org/schema/mule/x12',
  as2: 'http://www.mulesoft.org/schema/mule/as2',
  os: 'http://www.mulesoft.org/schema/mule/os',
  munit: 'http://www.mulesoft.org/schema/mule/munit',
  'munit-tools': 'http://www.mulesoft.org/schema/mule/munit-tools',
  doc: 'http://www.mulesoft.org/schema/mule/documentation',
}
const file = (body) => {
  const used = [...new Set([...body.matchAll(/<([\w-]+):/g), ...body.matchAll(/\s(doc):/g)].map((m) => m[1]))]
  const ns = ['xmlns="http://www.mulesoft.org/schema/mule/core"', ...used.filter((p) => NS[p]).map((p) => `xmlns:${p}="${NS[p]}"`)]
  return `<?xml version="1.0" encoding="UTF-8"?>\n<mule ${ns.join('\n      ')}>\n\n${body}\n\n</mule>\n`
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const prop = (k) => `\\$\\{${esc(k)}\\}`

// ---------- pieces of the XML ----------
const log = (text, level = 'INFO') => `    <logger level="${level}" message="#['${text} correlationId=' ++ correlationId]" doc:name="Log"/>`
const dw = (script, doc = 'Transform') => `    <ee:transform doc:name="${doc}">
      <ee:message>
        <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${script}]]></ee:set-payload>
      </ee:message>
    </ee:transform>`
const variable = (name, value) => `    <set-variable variableName="${name}" value="#[${value}]" doc:name="Keep ${name}"/>`
const HEADERS = "#[{'client_id': p('client.id'), 'client_secret': p('client.secret'), 'X-Correlation-ID': correlationId}]"
// a call of the API below: the address and the timeout are properties, the client ID and secret go as headers
const call = (method, target, path, doc, params) => `    <http:request method="${method}" url="\${${target}.url}${path}" responseTimeout="\${http.timeout}" doc:name="${doc}">
      <http:headers>${HEADERS}</http:headers>${params ? `\n      <http:uri-params>#[{${params}}]</http:uri-params>` : ''}
    </http:request>`
const sapCall = (fm, doc) => `    <sap:synchronous-remote-function-call config-ref="SAP_Config" key="${fm}" doc:name="${doc}"/>`

const handler = (types, status, message, level = 'ERROR') => `  <on-error-propagate type="${types}">
${log(`${message}: ' ++ error.description ++ '`, level)}
${variable('httpStatus', status)}
${dw(`{ message: "${message}" }`, 'Error body')}
  </on-error-propagate>`

const globalXml = (name, extra, down) =>
  file(`<configuration-properties file="config.yaml" doc:name="Properties"/>

<http:listener-config name="httpListenerConfig">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>

<apikit:config name="${name}-config" api="resource::com.brightmart:${name}:1.0.0:raml:zip:${name}.raml" outboundHeadersMapName="outboundHeaders" httpStatusVarName="httpStatus"/>

<api-gateway:autodiscovery apiId="\${api.id}" flowRef="${name}-main" doc:name="API Autodiscovery"/>
${extra ? `\n${extra}\n` : ''}
<configuration defaultErrorHandler-ref="global-error-handler"/>

<error-handler name="global-error-handler">
${handler('APIKIT:BAD_REQUEST', 400, 'Bad request', 'WARN')}
${handler('APIKIT:NOT_FOUND, HTTP:NOT_FOUND', 404, 'Not found', 'WARN')}
${handler(down, 503, 'A system is not available')}
${handler('ANY', 500, 'Internal server error')}
</error-handler>`)

const listenerFlow = (name) => `<flow name="${name}-main">
    <http:listener config-ref="httpListenerConfig" path="/api/*">
      <http:response statusCode="#[vars.httpStatus default 200]"/>
      <http:error-response statusCode="#[vars.httpStatus default 500]"><http:body>#[payload]</http:body></http:error-response>
    </http:listener>
    <apikit:router config-ref="${name}-config" doc:name="APIkit Router"/>
  </flow>`

const flow = (name, method, path, steps) => `<flow name="${apiFlow({ name }, method, path)}">
${log(`Start ${method.toUpperCase()} ${path}`)}
${steps.join('\n')}
${log(`End ${method.toUpperCase()} ${path}`)}
  </flow>`

const created = (steps) => [...steps, variable('httpStatus', '201')]

// ---------- MUnit ----------
const suite = (name, tests) => file(`<munit:config name="${name}-test-suite.xml"/>

${tests}`)
const mock = (processor, value, doc) => `      <munit-tools:mock-when processor="${processor}">${doc ? `
        <munit-tools:with-attributes>
          <munit-tools:with-attribute attributeName="doc:name" whereValue="${doc}"/>
        </munit-tools:with-attributes>` : ''}
        <munit-tools:then-return>
          <munit-tools:payload value="#[${value}]"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>`
const test = (name, flowName, { mocks, payload, attributes, asserts }) => `<munit:test name="${name}">
    <munit:behavior>
${mocks.join('\n')}
    </munit:behavior>
    <munit:execution>
      <munit:set-event>
        <munit:payload value="#[${payload ?? '{}'}]"/>${attributes ? `\n        <munit:attributes value="#[${attributes}]"/>` : ''}
      </munit:set-event>
      <flow-ref name="${flowName}"/>
    </munit:execution>
    <munit:validation>
${asserts.map(([e, v]) => `      <munit-tools:assert-that expression="#[${e}]" is="#[MunitTools::equalTo(${v})]"/>`).join('\n')}
    </munit:validation>
  </munit:test>`

// ---------- the checks that every project has ----------
const G = { global: 'Global Elements (global.xml)', config: 'config.yaml', err: 'Error handling and logging', unit: 'MUnit', flow: (f) => `Flow ${f}` }
const common = (name, keys) => [
  chk(G.global, 'global.xml loads the properties of config.yaml', { in: 'global.xml', has: '<configuration-properties[^>]*file="config\\.yaml"' }),
  chk(G.global, 'global.xml has the HTTP listener configuration on the port ${http.port} and the APIkit configuration', { has: `<http:listener-connection[^>]*port="\\$\\{http\\.port\\}".*<apikit:config[^>]*name="${esc(name)}-config"` }),
  chk(G.global, `API Autodiscovery links the flow ${name}-main with the API ID \${api.id}`, { has: `<api-gateway:autodiscovery[^>]*apiId="\\$\\{api\\.id\\}"[^>]*flowRef="${esc(name)}-main"` }),
  chk(`${G.flow(`${name}-main`)}`, 'The main flow has the HTTP Listener on /api/* and the APIkit Router', { flow: `${name}-main`, has: '<http:listener [^>]*path="/api/\\*".*<apikit:router' }),
  chk(G.err, 'A global error handler is the default of the application', { has: 'defaultErrorHandler-ref="global-error-handler"' }),
  chk(G.err, 'The handler answers 503 when a system below cannot be reached, and 500 for anything else', { has: 'CONNECTIVITY[^>]*>.*variableName="httpStatus" value="#\\[503\\]".*type="ANY"' }),
  chk(G.err, 'The errors are logged with the correlationId', { has: 'error\\.description[^"]*correlationId' }),
  ...keys.map((k) => chk(G.config, `config.yaml has ${k}`, { in: 'config.yaml', has: `(?:^| )${k.split('.').map(esc).join(': .*')}: ` })),
  chk(G.config, 'config.yaml holds no secret and no password', { in: 'config.yaml', not: 'password|secret|apikey' }),
]
const logged = (name, method, path) => chk(G.err, `The flow of ${method.toUpperCase()} ${path} logs its start and its end`, { flow: apiFlow({ name }, method, path), has: '<logger[^>]*Start .*<logger[^>]*End ' })
const unit = (name, method, path, label) => [
  chk(G.unit, `src/test/munit/${name}-test-suite.xml has a test that calls the flow of ${method.toUpperCase()} ${path}`, { in: 'src/test/munit', has: `<munit:test .*<flow-ref name="${esc(apiFlow({ name }, method, path))}"` }),
  chk(G.unit, label, { in: 'src/test/munit', has: '<munit-tools:mock-when .*<munit-tools:assert-that ' }),
]
const noSystem = (name) => chk(G.flow('rules'), `${name} calls the layer below only: no SAP and no database connector`, { not: '<sap:|<db:' })

const WIRE = { 'http.port': '8081' }
const yamlOf = (obj) => {
  const tree = {}
  for (const [key, value] of Object.entries(obj)) {
    const parts = key.split('.')
    let at = tree
    for (const p of parts.slice(0, -1)) at = at[p] ??= {}
    at[parts.at(-1)] = value
  }
  const write = (node, depth) => Object.entries(node).map(([k, v]) => (typeof v === 'object' ? `${'  '.repeat(depth)}${k}:\n${write(v, depth + 1)}` : `${'  '.repeat(depth)}${k}: "${v}"\n`)).join('')
  return write(tree, 0)
}

// ---------- the six applications ----------
const F = (name, method, path) => apiFlow({ name }, method, path)

const poSys = {
  name: PO_SYS,
  about: 'the only application that knows how to talk to purchasing in SAP',
  config: { ...WIRE, 'erp.host': 'erp-qa.brightmart.lab', 'sap.systemNumber': '00', 'sap.client': '100', 'sap.username': 'MULE_RFC' },
  down: 'SAP:CONNECTIVITY, SAP:RETRY',
  extra: `<sap:sap-config name="SAP_Config">
  <sap:simple-connection-provider-connection applicationServerHost="\${erp.host}" systemNumber="\${sap.systemNumber}" client="\${sap.client}" username="\${sap.username}" password="\${erp.password}"/>
</sap:sap-config>`,
  flows: [
    flow(PO_SYS, 'post', '/purchase-orders', created([
      variable('sku', "payload.sku default 'H-100'"),
      dw(`{
  POHEADER: { DOC_TYPE: "NB", VENDOR: "300100", PURCH_ORG: "1000" },
  POITEM: [{ PO_ITEM: "00010", MATERIAL: vars.sku, PLANT: "1000", QUANTITY: (payload.qty default 480) as String }]
}`, 'Parameters of BAPI_PO_CREATE1'),
      sapCall('BAPI_PO_CREATE1', 'Create purchase order'),
      `    <choice doc:name="Did SAP refuse it?">
      <when expression="#[!isEmpty(payload.tables.RETURN filter ($.TYPE == 'E'))]">
        <raise-error type="APP:SAP_REJECTED" description="SAP refused the purchase order" doc:name="SAP error"/>
      </when>
    </choice>`,
      dw('{ poId: payload.export.EXPPURCHASEORDER, status: "OPEN" }', 'The answer'),
    ])),
    flow(PO_SYS, 'get', '/purchase-orders/{poId}', [
      dw('{ PURCHASEORDER: attributes.uriParams.poId }', 'Parameters of BAPI_PO_GETDETAIL1'),
      sapCall('BAPI_PO_GETDETAIL1', 'Read purchase order'),
      dw('{ poId: payload.export.POHEADER.PO_NUMBER, status: "OPEN", lines: sizeOf(payload.tables.POITEM) }', 'The answer'),
    ]),
  ],
  tests: suite(PO_SYS, test('create-returns-the-sap-number', F(PO_SYS, 'post', '/purchase-orders'), {
    mocks: [mock('sap:synchronous-remote-function-call', "{export: {EXPPURCHASEORDER: '4500000099'}, tables: {RETURN: []}}")],
    payload: "{sku: 'H-100', qty: 480}",
    asserts: [['payload.poId', "'4500000099'"]],
  })),
  routes: [['post', '/purchase-orders'], ['get', '/purchase-orders/{poId}']],
  mocking: 'A test mocks the SAP call and checks the PO number of the answer',
  checks: [
    chk('Global Elements (global.xml)', 'The SAP connection takes the host from ${erp.host} and the password from ${erp.password}', { has: `<sap:simple-connection-provider-connection[^>]*applicationServerHost="${prop('erp.host')}"[^>]*password="${prop('erp.password')}"` }),
    chk(G.flow('POST /purchase-orders'), 'It calls BAPI_PO_CREATE1', { flow: F(PO_SYS, 'post', '/purchase-orders'), has: '<sap:synchronous-remote-function-call[^>]*key="BAPI_PO_CREATE1"' }),
    chk(G.flow('POST /purchase-orders'), 'An error of SAP in RETURN ends the flow with APP:SAP_REJECTED', { flow: F(PO_SYS, 'post', '/purchase-orders'), has: 'RETURN filter.*<raise-error[^>]*type="APP:SAP_REJECTED"' }),
    chk(G.flow('POST /purchase-orders'), 'The answer has the number SAP gave (EXPPURCHASEORDER) and status 201', { flow: F(PO_SYS, 'post', '/purchase-orders'), has: 'poId: payload\\.export\\.EXPPURCHASEORDER.*variableName="httpStatus" value="#\\[201\\]"' }),
    chk(G.flow('GET /purchase-orders/{poId}'), 'It calls BAPI_PO_GETDETAIL1 with the number of the URI', { flow: F(PO_SYS, 'get', '/purchase-orders/{poId}'), has: 'attributes\\.uriParams\\.poId.*key="BAPI_PO_GETDETAIL1"' }),
  ],
  keys: ['http.port', 'erp.host', 'sap.systemNumber', 'sap.client', 'sap.username'],
}

const edi = {
  name: EDI,
  about: 'the only application that talks EDI with the supplier through Partner Manager',
  config: { ...WIRE, 'edi.host': 'edi-test.brightmart.lab', 'edi.partner': 'northwind' },
  down: 'AS2:CONNECTIVITY',
  extra: `<x12:config name="X12_Config"/>

<as2:config name="AS2_Config">
  <as2:request-connection url="https://\${edi.host}/as2" password="\${edi.as2.password}"/>
</as2:config>

<os:object-store name="acks" persistent="true" doc:name="Store of the confirmations"/>`,
  flows: [
    flow(EDI, 'post', '/documents/850', created([
      variable('poId', 'payload.poId'),
      dw(`{
  PO1: (payload.lines default []) map { qty: $.qty, uom: "EA", item: $.sku },
  BEG03: payload.poId
}`, 'Map to X12 850'),
      '    <x12:write config-ref="X12_Config" doc:name="Write 850"/>',
      '    <as2:send config-ref="AS2_Config" doc:name="Send to Northwind"/>',
      dw('{ poId: vars.poId, document: "850", status: "SENT" }', 'The answer'),
    ])),
    flow(EDI, 'post', '/documents/855', created([
      variable('poId', 'payload.poId'),
      '    <os:store key="#[vars.poId]" objectStore="acks" doc:name="Keep the confirmation">\n      <os:value>#[payload.status default "AC"]</os:value>\n    </os:store>',
      dw('{ poId: vars.poId, document: "855", status: "RECEIVED" }', 'The answer'),
    ])),
    flow(EDI, 'get', '/documents/855/{poId}', [
      '    <os:retrieve key="#[attributes.uriParams.poId]" objectStore="acks" target="ack" doc:name="Read the confirmation">\n      <os:default-value>PENDING</os:default-value>\n    </os:retrieve>',
      dw('{ poId: attributes.uriParams.poId, document: "855", status: if (vars.ack == "PENDING") "PENDING" else "ACCEPTED" }', 'The answer'),
    ]),
    flow(EDI, 'post', '/documents/856', created([
      variable('poId', 'payload.poId'),
      dw('{ poId: vars.poId, document: "856", status: "RECEIVED" }', 'The answer'),
    ])),
  ],
  tests: suite(EDI, test('send-850-answers-sent', F(EDI, 'post', '/documents/850'), {
    mocks: [mock('x12:write', "'ISA*00*...'"), mock('as2:send', '{messageId: 1}')],
    payload: "{poId: '4500000099', lines: [{sku: 'H-100', qty: 480}]}",
    asserts: [['payload.poId', "'4500000099'"], ['payload.status', "'SENT'"]],
  })),
  mocking: 'A test mocks the X12 write and the AS2 send and checks the answer',
  checks: [
    chk('Global Elements (global.xml)', 'The AS2 connection takes the address from ${edi.host} and the password from ${edi.as2.password}', { has: `<as2:request-connection[^>]*url="https://${prop('edi.host')}[^"]*"[^>]*password="${prop('edi.as2.password')}"` }),
    chk('Global Elements (global.xml)', 'An object store keeps the confirmations (persistent)', { has: '<os:object-store[^>]*name="acks"[^>]*persistent="true"' }),
    chk(G.flow('POST /documents/850'), 'It writes the X12 850 and sends it over AS2, and answers status SENT', { flow: F(EDI, 'post', '/documents/850'), has: '<x12:write .*<as2:send .*status: "SENT"' }),
    chk(G.flow('POST /documents/855'), 'The confirmation of the supplier is stored by purchase order number', { flow: F(EDI, 'post', '/documents/855'), has: '<os:store[^>]*key="#\\[vars\\.poId\\]"' }),
    chk(G.flow('GET /documents/855/{poId}'), 'It reads the confirmation, with PENDING when there is none yet', { flow: F(EDI, 'get', '/documents/855/{poId}'), has: '<os:retrieve[^>]*attributes\\.uriParams\\.poId.*PENDING' }),
    chk(G.flow('POST /documents/856'), 'The ship notice of the supplier is taken', { flow: F(EDI, 'post', '/documents/856'), has: 'document: "856"' }),
  ],
  keys: ['http.port', 'edi.host', 'edi.partner'],
  routes: [['post', '/documents/850'], ['post', '/documents/855'], ['get', '/documents/855/{poId}'], ['post', '/documents/856']],
}

const httpDown = 'HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:SERVICE_UNAVAILABLE'
const lineList = 'lines: payload.lines default []'

const prc = {
  name: PRC,
  about: 'buying from a supplier from start to end',
  config: { ...WIRE, 'http.timeout': '6000', 'purchase-orders-sys.url': SBX_URL(PO_SYS), 'edi-sys.url': SBX_URL(EDI), 'warehouse-sys.url': SBX_URL('warehouse-sys-api'), 'client.id': '334147a9c0d4' },
  down: httpDown,
  flows: [
    flow(PRC, 'post', '/purchase-orders', created([
      variable('order', 'payload'),
      call('POST', 'purchase-orders-sys', '/purchase-orders', 'Create in SAP'),
      variable('poId', 'payload.poId'),
      dw('{ poId: vars.poId, lines: vars.order.lines default [{ sku: vars.order.sku default "H-100", qty: vars.order.qty default 480 }] }', 'The 850'),
      call('POST', 'edi-sys', '/documents/850', 'Send the 850'),
      dw('{ poId: vars.poId, status: "SENT" }', 'The answer'),
    ])),
    flow(PRC, 'get', '/purchase-orders/{poId}', [
      call('GET', 'purchase-orders-sys', '/purchase-orders/{poId}', 'Read from SAP', 'poId: attributes.uriParams.poId'),
      variable('po', 'payload'),
      call('GET', 'edi-sys', '/documents/855/{poId}', 'Read the confirmation', 'poId: attributes.uriParams.poId'),
      dw('{ poId: vars.po.poId, status: vars.po.status, acknowledged: payload.status == "ACCEPTED" }', 'The answer'),
    ]),
    flow(PRC, 'post', '/asn', created([
      variable('asn', 'payload'),
      call('POST', 'edi-sys', '/documents/856', 'Record the ship notice'),
      dw(`{ poId: vars.asn.poId, ${lineList.replace('payload.', 'vars.asn.')} }`, 'The goods to expect'),
      call('POST', 'warehouse-sys', '/receipts', 'Tell the warehouse'),
      dw('{ poId: vars.asn.poId, asn: "RECEIVED" }', 'The answer'),
    ])),
    flow(PRC, 'post', '/purchase-orders/{poId}/acknowledgement', created([
      variable('ack', 'payload'),
      call('GET', 'purchase-orders-sys', '/purchase-orders/{poId}', 'The order exists?', 'poId: attributes.uriParams.poId'),
      dw(`{ poId: attributes.uriParams.poId, status: vars.ack.status default "AC", ${lineList.replace('payload.', 'vars.ack.')} }`, 'The 855'),
      call('POST', 'edi-sys', '/documents/855', 'Record the confirmation'),
      dw('{ poId: attributes.uriParams.poId, status: "CONFIRMED" }', 'The answer'),
    ])),
  ],
  tests: suite(PRC, test('create-calls-sap-then-edi', F(PRC, 'post', '/purchase-orders'), {
    mocks: [mock('http:request', "{poId: '4500000099'}", 'Create in SAP'), mock('http:request', "{status: 'SENT'}", 'Send the 850')],
    payload: "{sku: 'H-100', qty: 480}",
    asserts: [['payload.poId', "'4500000099'"], ['payload.status', "'SENT'"]],
  })),
  mocking: 'A test mocks the two HTTP calls (by their doc:name) and checks the answer',
  checks: [
    chk(G.flow('POST /purchase-orders'), 'First the order is created in SAP, then the 850 is sent, both by properties', { flow: F(PRC, 'post', '/purchase-orders'), has: `url="${prop('purchase-orders-sys.url')}/purchase-orders".*url="${prop('edi-sys.url')}/documents/850"` }),
    chk(G.flow('GET /purchase-orders/{poId}'), 'It reads the order in SAP and the confirmation in EDI, and says if it is acknowledged', { flow: F(PRC, 'get', '/purchase-orders/{poId}'), has: `url="${prop('purchase-orders-sys.url')}/purchase-orders/\\{poId\\}".*url="${prop('edi-sys.url')}/documents/855/\\{poId\\}".*acknowledged` }),
    chk(G.flow('POST /asn'), 'The ship notice goes to EDI and then to the warehouse (/receipts)', { flow: F(PRC, 'post', '/asn'), has: `url="${prop('edi-sys.url')}/documents/856".*url="${prop('warehouse-sys.url')}/receipts"` }),
    chk(G.flow('POST .../acknowledgement'), 'The confirmation is recorded in EDI as an 855', { flow: F(PRC, 'post', '/purchase-orders/{poId}/acknowledgement'), has: `url="${prop('edi-sys.url')}/documents/855"` }),
    chk(G.flow('rules'), 'Every call sends the client ID, the client secret and the correlation ID', { has: "'client_id': p\\('client\\.id'\\), 'client_secret': p\\('client\\.secret'\\), 'X-Correlation-ID': correlationId" }),
    noSystem(PRC),
  ],
  keys: ['http.port', 'http.timeout', 'purchase-orders-sys.url', 'edi-sys.url', 'warehouse-sys.url', 'client.id'],
  routes: [['post', '/purchase-orders'], ['get', '/purchase-orders/{poId}'], ['post', '/asn'], ['post', '/purchase-orders/{poId}/acknowledgement']],
}

const sup = {
  name: SUP,
  about: 'for suppliers without EDI',
  config: { ...WIRE, 'http.timeout': '8000', 'purchasing-prc.url': SBX_URL(PRC), 'client.id': '382b81a9c0d4' },
  down: httpDown,
  flows: [
    flow(SUP, 'get', '/purchase-orders/{poId}', [
      call('GET', 'purchasing-prc', '/purchase-orders/{poId}', 'Read the order', 'poId: attributes.uriParams.poId'),
      dw('{ poId: payload.poId, status: payload.status }', 'Only what a supplier may see'),
    ]),
    flow(SUP, 'post', '/asn', created([call('POST', 'purchasing-prc', '/asn', 'Send the ship notice'), dw('{ poId: payload.poId, asn: payload.asn }', 'The answer')])),
    flow(SUP, 'post', '/purchase-orders/{poId}/acknowledgement', created([
      call('POST', 'purchasing-prc', '/purchase-orders/{poId}/acknowledgement', 'Send the confirmation', 'poId: attributes.uriParams.poId'),
      dw('{ poId: payload.poId, status: payload.status }', 'The answer'),
    ])),
  ],
  tests: suite(SUP, test('supplier-sees-only-number-and-status', F(SUP, 'get', '/purchase-orders/{poId}'), {
    mocks: [mock('http:request', "{poId: '4500000099', status: 'OPEN', price: 12}")],
    attributes: "{uriParams: {poId: '4500000099'}}",
    asserts: [['payload', "{poId: '4500000099', status: 'OPEN'}"]],
  })),
  mocking: 'A test mocks the HTTP call and checks that only the number and the status come out',
  checks: [
    chk(G.flow('GET /purchase-orders/{poId}'), 'It asks the Process API and answers only poId and status', { flow: F(SUP, 'get', '/purchase-orders/{poId}'), has: `url="${prop('purchasing-prc.url')}/purchase-orders/\\{poId\\}".*\\{ poId: payload\\.poId, status: payload\\.status \\}` }),
    chk(G.flow('POST /asn'), 'The ship notice goes to the Process API', { flow: F(SUP, 'post', '/asn'), has: `url="${prop('purchasing-prc.url')}/asn"` }),
    chk(G.flow('POST .../acknowledgement'), 'The confirmation goes to the Process API', { flow: F(SUP, 'post', '/purchase-orders/{poId}/acknowledgement'), has: `url="${prop('purchasing-prc.url')}/purchase-orders/\\{poId\\}/acknowledgement"` }),
    noSystem(SUP),
  ],
  keys: ['http.port', 'http.timeout', 'purchasing-prc.url', 'client.id'],
  routes: [['get', '/purchase-orders/{poId}'], ['post', '/asn'], ['post', '/purchase-orders/{poId}/acknowledgement']],
}

const b2b = {
  name: B2B,
  about: 'for wholesale customers',
  config: { ...WIRE, 'http.timeout': '8000', 'catalog-prc.url': SBX_URL('catalog-prc-api'), 'orders-prc.url': SBX_URL('orders-prc-api'), 'client.id': '382b81a9c0d4' },
  down: httpDown,
  flows: [
    flow(B2B, 'get', '/catalog/{sku}', [call('GET', 'catalog-prc', '/products/{sku}', 'Read the product', 'sku: attributes.uriParams.sku'), dw('{ sku: payload.sku, name: payload.name, price: payload.price }', 'What a customer sees')]),
    flow(B2B, 'post', '/orders', created([call('POST', 'orders-prc', '/orders', 'Place the order'), dw('{ orderId: payload.orderId, status: payload.status }', 'The answer')])),
    flow(B2B, 'get', '/orders/{orderId}', [call('GET', 'orders-prc', '/orders/{orderId}', 'Read the order', 'orderId: attributes.uriParams.orderId'), dw('{ orderId: payload.orderId, status: payload.status }', 'The answer')]),
  ],
  tests: suite(B2B, test('catalog-shows-sku-name-price', F(B2B, 'get', '/catalog/{sku}'), {
    mocks: [mock('http:request', "{sku: 'H-100', name: 'Oat Milk', price: 1.99, margin: 0.4}")],
    attributes: "{uriParams: {sku: 'H-100'}}",
    asserts: [['payload', "{sku: 'H-100', name: 'Oat Milk', price: 1.99}"]],
  })),
  mocking: 'A test mocks the HTTP call and checks that the margin is not passed on',
  checks: [
    chk(G.flow('GET /catalog/{sku}'), 'The product comes from the Catalog Process API, and only sku, name and price go out', { flow: F(B2B, 'get', '/catalog/{sku}'), has: `url="${prop('catalog-prc.url')}/products/\\{sku\\}".*sku: payload\\.sku, name: payload\\.name, price: payload\\.price` }),
    chk(G.flow('POST /orders'), 'The order goes to the Orders Process API and answers 201', { flow: F(B2B, 'post', '/orders'), has: `url="${prop('orders-prc.url')}/orders".*variableName="httpStatus" value="#\\[201\\]"` }),
    chk(G.flow('GET /orders/{orderId}'), 'The status of an order comes from the Orders Process API', { flow: F(B2B, 'get', '/orders/{orderId}'), has: `url="${prop('orders-prc.url')}/orders/\\{orderId\\}"` }),
    noSystem(B2B),
  ],
  keys: ['http.port', 'http.timeout', 'catalog-prc.url', 'orders-prc.url', 'client.id'],
  routes: [['get', '/catalog/{sku}'], ['post', '/orders'], ['get', '/orders/{orderId}']],
}

const orders = {
  name: ORDERS,
  about: 'a small read only view of an order for partner systems',
  config: { ...WIRE, 'http.timeout': '8000', 'orders-prc.url': SBX_URL('orders-prc-api'), 'client.id': '382b81a9c0d4' },
  down: httpDown,
  flows: [
    flow(ORDERS, 'get', '/partner-orders/{orderId}', [
      call('GET', 'orders-prc', '/orders/{orderId}', 'Read the order', 'orderId: attributes.uriParams.orderId'),
      dw('{ orderId: payload.orderId, status: payload.status, trackingId: payload.trackingId }', 'No personal data'),
    ]),
  ],
  tests: suite(ORDERS, test('partner-sees-no-personal-data', F(ORDERS, 'get', '/partner-orders/{orderId}'), {
    mocks: [mock('http:request', "{orderId: 'O-2001', status: 'SHIPPED', trackingId: 'BL-1', email: 'mara@mail.example'}")],
    attributes: "{uriParams: {orderId: 'O-2001'}}",
    asserts: [['payload', "{orderId: 'O-2001', status: 'SHIPPED', trackingId: 'BL-1'}"]],
  })),
  mocking: 'A test mocks the HTTP call with an email address in it and checks that it does not come out',
  checks: [
    chk(G.flow('GET /partner-orders/{orderId}'), 'The order comes from the Orders Process API', { flow: F(ORDERS, 'get', '/partner-orders/{orderId}'), has: `url="${prop('orders-prc.url')}/orders/\\{orderId\\}"` }),
    chk(G.flow('GET /partner-orders/{orderId}'), 'Only orderId, status and trackingId go out, nothing about the customer', { flow: F(ORDERS, 'get', '/partner-orders/{orderId}'), has: 'orderId: payload\\.orderId, status: payload\\.status, trackingId: payload\\.trackingId \\}', not: 'email|customer' }),
    noSystem(ORDERS),
  ],
  keys: ['http.port', 'http.timeout', 'orders-prc.url', 'client.id'],
  routes: [['get', '/partner-orders/{orderId}']],
}

const PROJECTS = [poSys, edi, prc, sup, b2b, orders]

const RAML_ORDERS = `#%RAML 1.0
title: Partner Orders Experience API
version: v1
mediaType: application/json
/partner-orders/{orderId}:
  get:
    description: The status of one order, without personal data
    responses:
      200:
        body:
          example: |
            {"orderId":"O-2001","status":"SHIPPED","trackingId":"BL-55102"}
`
const ramlFor = (name) => (name === ORDERS ? RAML_ORDERS : ramlOf(estateDef(name)))

const projectFiles = (p) => ({
  [GLOBAL]: globalXml(p.name, p.extra, p.down),
  [mainPath(p.name)]: file(`${listenerFlow(p.name)}\n\n  ${p.flows.join('\n\n  ')}`),
  [YAML]: yamlOf(p.config),
  [munitPath(p.name)]: p.tests,
})

const POM = (name) => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>${VERSION}</version>\n  <packaging>mule-application</packaging>\n</project>\n`

const briefOf = (p) => `Build ${p.name}, ${p.about}.

Resources (the specification is already in the project): ${p.routes.map(([m, path]) => `${m.toUpperCase()} ${path}`).join(', ')}.

Make three things.
1. global.xml: the properties file, the HTTP listener, the APIkit configuration, API Autodiscovery, the connections this application needs, and one global error handler that logs each error with the correlation ID and answers 400, 404, 503 or 500.
2. ${p.name}.xml: the main flow (listener on /api/*, APIkit Router) and one flow for each resource, with a log line at the start and at the end.
3. src/test/munit/${p.name}-test-suite.xml: at least one test. ${p.mocking}. Run it with Run As > MUnit Test.

config.yaml gets the values of Sandbox (no secret and no password: those are protected properties, named in the platform sheet in the Inbox).

Add global.xml and the MUnit suite as new files in the Package Explorer. Open "How to do it" under a line to see the XML of that part.`

export const MODEL = Object.fromEntries(PROJECTS.map((p) => [p.name, projectFiles(p)]))

export function startStudio(state) {
  const s = state
  // only the six projects of the lab are open in Studio
  s.studioTasks = {}
  const made = PROJECTS.map((p) => {
    const files = MODEL[p.name]
    s.studioTasks[p.name] = { title: `Build ${p.name}`, hints: true, brief: briefOf(p), checks: loosened([...common(p.name, p.keys), ...p.checks, ...p.routes.map(([m, path]) => logged(p.name, m, path)), ...unit(p.name, p.routes[0][0], p.routes[0][1], p.mocking)]), fixed: '', fixedFiles: files, doneText: 'Every line is in place. Now run the MUnit test and Commit and Push.', countText: 'parts in place' }
    const empty = file(`<!-- ${p.name}: build the flows here -->`)
    return { name: p.name, assetId: p.name, version: VERSION, raml: ramlFor(p.name), autodiscovery: { apiId: '${api.id}', flowRef: `${p.name}-main` }, jar: null, pkg: pkgOf(p.name), files: { [mainPath(p.name)]: empty, [YAML]: 'http:\n  port: "8081"\n', 'pom.xml': POM(p.name), 'mule-artifact.json': '{\n  "minMuleVersion": "4.6.0"\n}\n' } }
  })
  s.studio = made
  return s
}

export { PO_SYS, EDI, PRC, SUP, B2B, ORDERS }
