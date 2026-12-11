// The ten applications of go-live part 10 as the learner builds them in Studio: for each one the files the lead hands
// over, the model answer, the lines of the Task tab and the MUnit test. The names, addresses and routes are the ones of
// the Brightmart engine (platform-enterprise-packages.js and platform-led.js).
import { chk, GLOBAL, MAIN, P, projectOf, S, taskOf, wrapMule, YAML } from '../../studio-kit-lifecycle.js'

export const suiteOf = (name) => `src/test/munit/${name}-test-suite.xml`
export const innerUrl = (app, env = 'sbx') => `https://${app}-lab1a2.internal-${env}.usa-e2.cloudhub.example/api`

const lit = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const attr = (name, value) => `(?=[^>]*\\s${name}="${value}")`

const LISTENER = `<http:listener-config name="HTTP_Listener_config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>`

// a call of a layer below: the address comes from a property
const requestConfig = (name, key) => `<http:request-config name="${name}">
  <http:request-connection url="\${${key}}"/>
</http:request-config>`

const call = (config, method, path, target) => `    <http:request config-ref="${config}" method="${method}" path="${path}"${target ? ` target="${target}"` : ''} doc:name="${method} ${path.replace(/[{}]/g, '')}"/>`
const log = (text) => `    <logger level="INFO" doc:name="Logger" message="#['[' ++ correlationId ++ '] ${text}']"/>`
const status = (code) => `    <set-variable variableName="httpStatus" value="${code}"/>`
const dw = (script) => `    <ee:transform doc:name="Transform">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${script}]]></ee:set-payload></ee:message>
    </ee:transform>`
const onDown = (type, code = 503, text = 'A system behind this API does not answer') => `    <error-handler>
      <on-error-continue type="${type}">
        <logger level="ERROR" doc:name="Logger" message="#['[' ++ correlationId ++ '] ' ++ error.description]"/>
        <set-variable variableName="httpStatus" value="${code}"/>
        <set-payload value='{ "message": "${text}" }'/>
      </on-error-continue>
    </error-handler>`

const flowXml = (name, body, handler) => `  <flow name="${name}">\n${[...body, handler].filter(Boolean).join('\n')}\n  </flow>`

const yamlOf = (entries) => `http:\n  port: "8081"\n${entries}`
const urlsYaml = (keys, host = (k) => `${k}-api`) => keys.map((k) => `${k}:\n  url: "${innerUrl(host(k))}"\n`).join('')

// the test of one flow: the system behind it is mocked, the flow runs and the answer is checked
const suite = (app, t) => `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:munit="http://www.mulesoft.org/schema/mule/munit"
      xmlns:munit-tools="http://www.mulesoft.org/schema/mule/munit-tools">

  <munit:config name="${app}-test-suite.xml"/>

  <munit:test name="${t.name}" description="${t.about}">
    <munit:behavior>
      <munit-tools:mock-when processor="${t.processor}">
        <munit-tools:then-return>
          <munit-tools:payload value="#[${t.returns}]"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>
    </munit:behavior>
    <munit:execution>${t.event ? `
      <munit:set-event>
        <munit:attributes value="#[${t.event.attributes ?? '{}'}]"/>
        <munit:payload value="#[${t.event.payload ?? 'null'}]"/>
      </munit:set-event>` : ''}
      <flow-ref name="${t.flow}"/>
    </munit:execution>
    <munit:validation>
      <munit-tools:assert-that expression="#[${t.expression}]" is="#[MunitTools::${t.is}]"/>
    </munit:validation>
  </munit:test>

</mule>
`

const path = (p) => p.replace(/\//g, '\\').replace(/\{(\w+)\}/g, '($1)')

// A call of a layer below is signed with the client of the caller and has a timeout, both from properties
const signed = (step) => step.replace(/<http:request ([^>]*?)\/>/g, (_, attrs) => `<http:request ${attrs} responseTimeout="\${http.timeout}">
      <http:headers>#[{ 'client_id': p('client.id'), 'client_secret': p('secure::client.secret'), 'X-Correlation-ID': correlationId }]</http:headers>
    </http:request>`)

// d: { name, layer, version, apiKit, about, why, config, extra, yaml, keys, routes: [[method, path, steps]], onError:
// [type, status, text], globalChecks, routeChecks: [[label, pattern]], notes, test }
function build(d) {
  const { name } = d
  const kit = d.apiKit !== false
  const [errorType, errorStatus] = d.onError
  const routes = d.routes.map(([m, p, steps]) => [m, p, d.client ? steps.map(signed) : steps]).map(([m, p, body]) => ({ method: m.toUpperCase(), path: p, body, flow: kit ? `${m}:${path(p)}:${name}-config` : `${m}:${path(p)}` }))
  const listen = (r) => `    <http:listener config-ref="HTTP_Listener_config" path="/api${r.path}" allowedMethods="${r.method}"/>`
  const head = `  <apikit:config name="${name}-config" api="resource::com.brightmart:${name}:${d.version}:raml:zip:${name}.raml" outboundHeadersMapName="outboundHeaders" httpStatusVarName="httpStatus"/>

  <api-gateway:autodiscovery apiId="\${api.id}" flowRef="${name}-main" doc:name="API Autodiscovery"/>

  <flow name="${name}-main">
    <http:listener config-ref="HTTP_Listener_config" path="/api/*">
      <http:error-response statusCode="#[vars.httpStatus default 500]"><http:body>#[payload]</http:body></http:error-response>
    </http:listener>
    <apikit:router config-ref="${name}-config"/>
  </flow>`
  const fileOf = (flows, extra = []) => wrapMule([...(kit ? [head] : []), ...extra, ...flows].join('\n\n'))
  const done = fileOf(routes.map((r) => flowXml(r.flow, [...(kit ? [] : [listen(r)]), ...r.body], onDown(errorType, errorStatus, d.onError[2]))), d.extra)
  const todo = '    <logger level="INFO" doc:name="Logger" message="To build"/>'
  const start = fileOf(routes.map((r) => flowXml(r.flow, [...(kit ? [] : [listen(r)]), todo])))
  const main = routes[d.test.route ?? 0]
  const test = { ...d.test, flow: main.flow }
  const fixedFiles = { [GLOBAL]: wrapMule([LISTENER, ...d.config].join('\n\n')), [MAIN(name)]: done, [YAML]: yamlOf(d.client ? `  timeout: "${d.client.timeout}"\nclient:\n  id: "${d.client.id}"\n${d.yaml}` : d.yaml), [suiteOf(name)]: suite(name, test) }
  const files = { [MAIN(name)]: start, [GLOBAL]: wrapMule(LISTENER), [YAML]: yamlOf('') }

  const checks = [
    ...d.globalChecks.map(([label, has, not]) => chk('Global elements', label, { in: 'global.xml', has, not })),
    ...Object.entries(d.keys).map(([key, value]) => chk('Configuration file', `config.yaml has ${key} with the Sandbox value ${value}`, { in: 'config.yaml', has: lit(value) })),
    ...routes.map((r, i) => chk(`The flow of ${r.method} ${r.path}`, d.routeChecks[i][0], { flow: r.flow, has: d.routeChecks[i][1] })),
    chk('Logging', 'Every flow of a route has a Logger with the correlationId', { has: routes.map((r) => `(?=.*<flow name="${lit(r.flow)}"(?:(?!</flow>).)*?<logger[^>]*correlationId)`).join('') }),
    chk('Error handling', `The flow of ${routes[0].method} ${routes[0].path} has an On Error Continue for ${errorType} that sets httpStatus ${errorStatus}`, { flow: routes[0].flow, has: `<on-error-continue[^>]*type="[^"]*${errorType}.*?variableName="httpStatus" value="${errorStatus}"` }),
    ...(d.client ? [chk('The calls', 'Every call below sends client.id and the protected client.secret and takes its timeout from http.timeout', { has: 'responseTimeout="\\$\\{http\\.timeout\\}".*?client_id.*?secure::client\\.secret' })] : []),
    chk('MUnit', `A test in src/test/munit runs the flow of ${main.method} ${main.path}`, { in: 'munit', has: `<munit:test .*?<flow-ref name="${lit(main.flow)}"` }),
    chk('MUnit', `The test mocks ${test.processor}, so it needs no real system`, { in: 'munit', has: `<munit-tools:mock-when processor="${test.processor}"` }),
    chk('MUnit', 'The test checks the answer with Assert That', { in: 'munit', has: '<munit-tools:assert-that' }),
  ]

  const notes = d.client ? [...d.notes, `Every HTTP Request to a layer below has the response timeout \${http.timeout} and the headers client_id (p('client.id')), client_secret (p('secure::client.secret')) and X-Correlation-ID. config.yaml has http.timeout ${d.client.timeout} and client.id ${d.client.id}.`] : d.notes
  const n = notes.length
  const brief = `${d.about}

This is a ${d.layer} API. ${d.why}

Build it in this order:
${notes.map((t, i) => `${i + 1}. ${t}`).join('\n')}
${n + 1}. Logging: in every flow of a route a Logger whose message has the correlationId, for example #['[' ++ correlationId ++ '] Order received'].
${n + 2}. Error handling, first on the flow of ${routes[0].method} ${routes[0].path}: On Error Continue for ${errorType} with a Logger (level ERROR), Set Variable httpStatus ${errorStatus} and a Set Payload with a message. The other flows get the same.
${n + 3}. MUnit: open the MUnit view, choose the flow of ${main.method} ${main.path} and press Add test for flow (or write the file ${suiteOf(name)} yourself). In the test, mock ${test.processor} in munit:behavior and assert one field of the answer in munit:validation. Run it until it is green. Every test of the project has to be green.
${n + 4}. Project, Team, Commit and Push: the pipeline builds the jar that you deploy next.

No host, address or password is typed in the project. A password is written \${secure::name}: it is a protected property, and the pipeline brings its value from the Azure Key Vault brightmart-kv.`

  return {
    name,
    layer: d.layer,
    routes,
    files: fixedFiles,
    project: () => projectOf({ name, pkg: name, files }),
    task: () => taskOf({ title: `Build ${name}`, brief, checks, fixedFiles, doneText: `${name} is built. Commit and Push it.`, countText: 'conditions met' }),
  }
}

const urlCheck = (keys) => keys.map((k) => `(?=.*url="${P(k)}")`).join('')
const urlKeys = (keys, host) => Object.fromEntries(keys.map((k) => [`${k}.url`, innerUrl(host ? host(k) : `${k}-api`)]))

const PRC_SYS = ['customers-sys', 'payments-sys', 'inventory-sys', 'orders-sys', 'warehouse-sys', 'carriers-sys', 'notifications-sys']
const EXP_PRC = ['catalog-prc', 'customers-prc', 'shipments-prc', 'orders-prc']
const SAPIS = ['customers', 'orders', 'inventory']

export const APPS = Object.fromEntries(
  [
    build({
      name: 'orders-sys-api',
      layer: 'System',
      version: '1.0.0',
      about: 'orders-sys-api is the only application that talks to the order management system (OMS). The checkout creates the order through it, and the tracking reads the order through it.',
      why: 'It hides one system: if the OMS changes, only this application changes.',
      config: [`<http:request-config name="OMS_Config">
  <http:request-connection protocol="HTTPS" host="\${oms.host}" port="443">
    <http:authentication>
      <http:basic-authentication username="mule_oms" password="\${secure::oms.password}"/>
    </http:authentication>
  </http:request-connection>
</http:request-config>`],
      yaml: 'oms:\n  host: "oms-test.brightmart.lab"\n',
      keys: { 'oms.host': 'oms-test.brightmart.lab' },
      routes: [
        ['post', '/orders', [log('Order received'), call('OMS_Config', 'POST', '/orders'), status(201)]],
        ['get', '/orders/{orderId}', [log('Order requested'), call('OMS_Config', 'GET', '/orders/{orderId}')]],
        ['put', '/orders/{orderId}', [log('Order changed'), call('OMS_Config', 'PUT', '/orders/{orderId}')]],
      ],
      onError: ['HTTP:CONNECTIVITY', 503],
      globalChecks: [
        ['An HTTP Request configuration OMS_Config takes the host from the property oms.host', `<http:request-connection${attr('host', P('oms.host'))}`, 'brightmart\\.lab'],
        ['Its password is the protected property oms.password', `password="${S('oms.password')}"`],
      ],
      routeChecks: [
        ['Sends the order to the OMS with POST and answers 201', '<http:request[^>]*method="POST".*httpStatus'],
        ['Reads the order from the OMS with GET', '<http:request[^>]*method="GET"'],
        ['Changes the order with PUT', '<http:request[^>]*method="PUT"'],
      ],
      notes: [
        'Global element OMS_Config: HTTP Request configuration, protocol HTTPS, port 443, host ${oms.host}, basic authentication with the user mule_oms and the password ${secure::oms.password}.',
        'config.yaml: oms.host with the Sandbox value oms-test.brightmart.lab.',
        'POST /orders sends the order with an HTTP Request POST /orders and sets httpStatus 201. GET and PUT /orders/{orderId} call the same path of the OMS with GET and PUT.',
      ],
      test: { name: 'get-order-answers-the-order', about: 'The OMS is mocked', processor: 'http:request', returns: "{ orderId: 'O-2001', status: 'SHIPPED' }", route: 1, event: { attributes: "{ uriParams: { orderId: 'O-2001' } }" }, expression: 'payload.status', is: "equalTo('SHIPPED')" },
    }),
    build({
      name: 'payments-sys-api',
      layer: 'System',
      version: '1.0.0',
      about: 'payments-sys-api is the only application that talks to Tidewater Pay, the payment provider. It authorizes a payment at the checkout, reads it, refunds it, and voids it when a checkout fails.',
      why: 'The key of the payment provider is in one application only.',
      config: [`<http:request-config name="PSP_Config">
  <http:request-connection url="\${psp.url}"/>
  <http:default-headers>
    <http:default-header key="Authorization" value="#['Bearer ' ++ p('secure::psp.api.key')]"/>
  </http:default-headers>
</http:request-config>`],
      yaml: 'psp:\n  url: "https://sandbox.tidewaterpay.example"\n',
      keys: { 'psp.url': 'https://sandbox.tidewaterpay.example' },
      routes: [
        ['post', '/payments', [log('Payment to authorize'), call('PSP_Config', 'POST', '/payments'), status(201)]],
        ['get', '/payments/{paymentId}', [log('Payment requested'), call('PSP_Config', 'GET', '/payments/{paymentId}')]],
        ['post', '/refunds', [log('Refund requested'), call('PSP_Config', 'POST', '/refunds'), status(201)]],
        ['post', '/payments/{paymentId}/void', [log('Authorisation to void'), call('PSP_Config', 'POST', '/payments/{paymentId}/void')]],
      ],
      onError: ['HTTP:CONNECTIVITY', 503],
      globalChecks: [
        ['An HTTP Request configuration PSP_Config takes the address from the property psp.url', `<http:request-connection${attr('url', P('psp.url'))}`, 'tidewaterpay'],
        ['Its Authorization header uses the protected property psp.api.key', 'secure::psp\\.api\\.key', 'psp-(?:sbx|prd)-'],
      ],
      routeChecks: [
        ['Posts the payment to Tidewater Pay and answers 201', '<http:request[^>]*method="POST"[^>]*path="/payments"'],
        ['Reads the payment', '<http:request[^>]*method="GET"'],
        ['Posts the refund', '<http:request[^>]*path="/refunds"'],
        ['Voids the authorisation', '<http:request[^>]*path="/payments/\\{paymentId\\}/void"'],
      ],
      notes: [
        "Global element PSP_Config: HTTP Request configuration with the URL ${psp.url} and a default header Authorization with the value #['Bearer ' ++ p('secure::psp.api.key')].",
        'config.yaml: psp.url with the Sandbox value https://sandbox.tidewaterpay.example.',
        'POST /payments and POST /refunds post to the same path and set httpStatus 201. GET /payments/{paymentId} reads it. POST /payments/{paymentId}/void posts to the same path.',
      ],
      test: { name: 'payment-is-authorized', about: 'Tidewater Pay is mocked', processor: 'http:request', returns: "{ paymentId: 'PAY-9001', status: 'AUTHORIZED' }", event: { payload: '{ amount: 24.9 }' }, expression: 'payload.status', is: "equalTo('AUTHORIZED')" },
    }),
    build({
      name: 'inventory-sys-api',
      layer: 'System',
      version: '1.0.0',
      about: 'inventory-sys-api is the only application that talks to SAP S/4HANA about stock. It reads the available quantity, reserves stock for an order (SAP makes a sales order of the web shop) and takes the reservation back when a checkout fails.',
      why: 'What is special about SAP (BAPI names, plant, sales organisation) stays inside this application.',
      config: [`<sap:config name="SAP_Config">
  <sap:simple-connection-provider-connection applicationServerHost="\${erp.host}" username="MULE_RFC" password="\${secure::erp.password}" systemNumber="00" client="100"/>
</sap:config>`],
      yaml: 'erp:\n  host: "erp-qa.brightmart.lab"\n',
      keys: { 'erp.host': 'erp-qa.brightmart.lab' },
      routes: [
        ['get', '/stock/{sku}', [log('Stock requested'), '    <sap:synchronous-remote-function-call config-ref="SAP_Config" key="BAPI_MATERIAL_AVAILABILITY" doc:name="Availability"/>']],
        ['post', '/reservations', [log('Reservation requested'), '    <sap:synchronous-remote-function-call config-ref="SAP_Config" key="BAPI_SALESORDER_CREATEFROMDAT2" doc:name="Create sales order"/>', '    <sap:synchronous-remote-function-call config-ref="SAP_Config" key="BAPI_TRANSACTION_COMMIT" doc:name="Commit"/>', status(201)]],
        ['delete', '/reservations/{orderId}', [log('Reservation to release'), '    <sap:synchronous-remote-function-call config-ref="SAP_Config" key="BAPI_SALESORDER_CHANGE" doc:name="Reject sales order"/>', '    <sap:synchronous-remote-function-call config-ref="SAP_Config" key="BAPI_TRANSACTION_COMMIT" doc:name="Commit"/>']],
      ],
      onError: ['SAP:CONNECTIVITY', 503],
      globalChecks: [
        ['A SAP configuration SAP_Config takes the host from the property erp.host', `applicationServerHost="${P('erp.host')}"`, 'brightmart\\.lab'],
        ['Its password is the protected property erp.password', `password="${S('erp.password')}"`],
      ],
      routeChecks: [
        ['Calls BAPI_MATERIAL_AVAILABILITY', 'BAPI_MATERIAL_AVAILABILITY'],
        ['Creates the sales order with BAPI_SALESORDER_CREATEFROMDAT2 and commits it', 'BAPI_SALESORDER_CREATEFROMDAT2.*BAPI_TRANSACTION_COMMIT'],
        ['Rejects the sales order with BAPI_SALESORDER_CHANGE and commits', 'BAPI_SALESORDER_CHANGE.*BAPI_TRANSACTION_COMMIT'],
      ],
      notes: [
        'Global element SAP_Config: SAP configuration, application server host ${erp.host}, user MULE_RFC, password ${secure::erp.password}, system number 00, client 100.',
        'config.yaml: erp.host with the Sandbox value erp-qa.brightmart.lab.',
        'GET /stock/{sku} calls BAPI_MATERIAL_AVAILABILITY (Synchronous Remote Function Call). POST /reservations calls BAPI_SALESORDER_CREATEFROMDAT2 and then BAPI_TRANSACTION_COMMIT, httpStatus 201. DELETE /reservations/{orderId} calls BAPI_SALESORDER_CHANGE and then the commit.',
      ],
      test: { name: 'stock-is-read-from-sap', about: 'SAP is mocked', processor: 'sap:synchronous-remote-function-call', returns: "{ sku: 'H-100', available: 24 }", expression: 'payload.available', is: 'equalTo(24)' },
    }),
    build({
      name: 'orders-prc-api',
      client: { id: '334147a9c0d4', timeout: '6000' },
      layer: 'Process',
      version: '1.0.0',
      about: 'orders-prc-api runs the checkout. In order: read the customer, take the payment, reserve the stock in SAP, create the order, release it to the warehouse, book the parcel label and send the mail. The web shop and the B2B portal both use it.',
      why: 'It holds the business steps and calls System APIs. It never talks to a system itself.',
      config: PRC_SYS.map((k) => requestConfig(`${k.split('-')[0][0].toUpperCase()}${k.split('-')[0].slice(1)}_Sys`, `${k}.url`)),
      yaml: urlsYaml(PRC_SYS),
      keys: urlKeys(PRC_SYS),
      routes: [
        ['post', '/orders', [
          log('Checkout started'),
          call('Customers_Sys', 'GET', '/customers/C-7', 'customer'),
          call('Payments_Sys', 'POST', '/payments', 'payment'),
          call('Inventory_Sys', 'POST', '/reservations', 'reservation'),
          call('Orders_Sys', 'POST', '/orders', 'order'),
          call('Warehouse_Sys', 'POST', '/releases', 'release'),
          call('Carriers_Sys', 'POST', '/labels', 'label'),
          call('Notifications_Sys', 'POST', '/emails', 'mail'),
          dw("{ orderId: vars.order.orderId, status: 'CONFIRMED', trackingId: vars.label.trackingId }"),
          status(201),
        ]],
        ['get', '/orders/{orderId}', [log('Order requested'), call('Orders_Sys', 'GET', '/orders/{orderId}')]],
        ['post', '/orders/{orderId}/cancel', [log('Order to cancel'), call('Payments_Sys', 'POST', '/payments/PAY-9001/void'), call('Orders_Sys', 'PUT', '/orders/{orderId}'), call('Inventory_Sys', 'DELETE', '/reservations/{orderId}')]],
      ],
      onError: ['HTTP:CONNECTIVITY', 503],
      globalChecks: [
        ['Seven HTTP Request configurations, one for each System API, with the address from its url property', urlCheck(PRC_SYS.map((k) => `${k}.url`))],
        ['No address of an API is typed in the global elements', '<http:request-config', 'cloudhub'],
      ],
      routeChecks: [
        ['Runs the steps in order: customer, payment, reservation, order, release, label, mail', 'path="/customers/.*path="/payments".*path="/reservations".*path="/orders".*path="/releases".*path="/labels".*path="/emails"'],
        ['Reads the order from orders-sys-api', '<http:request[^>]*config-ref="Orders_Sys"'],
        ['Voids the payment, changes the order and releases the stock', '/void".*<http:request[^>]*method="PUT".*<http:request[^>]*method="DELETE"'],
      ],
      notes: [
        'Seven HTTP Request configurations: Customers_Sys, Payments_Sys, Inventory_Sys, Orders_Sys, Warehouse_Sys, Carriers_Sys and Notifications_Sys, each with the URL of its property (customers-sys.url, payments-sys.url and so on).',
        'config.yaml: the seven url properties with the internal Sandbox address https://<api name>-lab1a2.internal-sbx.usa-e2.cloudhub.example/api.',
        'POST /orders: seven HTTP Requests in this order, each into its own target variable: GET /customers/C-7 (customer), POST /payments (payment), POST /reservations (reservation), POST /orders (order), POST /releases (release), POST /labels (label), POST /emails (mail). Then a Transform with orderId (from vars.order), status CONFIRMED and trackingId (from vars.label), and httpStatus 201.',
        'GET /orders/{orderId} reads from orders-sys-api. POST /orders/{orderId}/cancel posts to /payments/PAY-9001/void, puts to /orders/{orderId} and deletes /reservations/{orderId}.',
      ],
      test: { name: 'checkout-confirms-the-order', about: 'Every System API is mocked', processor: 'http:request', returns: "{ orderId: 'O-2001', trackingId: 'BL-55102' }", event: { payload: "{ cartId: 'K-55' }" }, expression: 'payload.status', is: "equalTo('CONFIRMED')" },
    }),
    build({
      name: 'mobile-app-exp-api',
      client: { id: '382b81a9c0d4', timeout: '8000' },
      layer: 'Experience',
      version: '1.0.0',
      about: 'mobile-app-exp-api is the API of the Brightmart mobile app. It gives the phone short answers: a product, the customer account, the tracking of an order, and the checkout.',
      why: 'It belongs to one channel. It shapes the data and never talks to a system itself.',
      config: EXP_PRC.map((k) => requestConfig(`${k.split('-')[0][0].toUpperCase()}${k.split('-')[0].slice(1)}_Prc`, `${k}.url`)),
      yaml: urlsYaml(EXP_PRC),
      keys: urlKeys(EXP_PRC),
      routes: [
        ['get', '/products/{sku}', [log('Product requested'), call('Catalog_Prc', 'GET', '/products/{sku}'), dw('{ sku: payload.sku, name: payload.name, price: payload.price }')]],
        ['get', '/me/{customerId}', [log('Account requested'), call('Customers_Prc', 'GET', '/customers/{customerId}/profile')]],
        ['get', '/orders/{orderId}/tracking', [log('Tracking requested'), call('Shipments_Prc', 'GET', '/shipments/{orderId}')]],
        ['post', '/checkout', [log('Checkout from the phone'), call('Orders_Prc', 'POST', '/orders'), status(201)]],
      ],
      onError: ['HTTP:CONNECTIVITY', 503],
      globalChecks: [
        ['Four HTTP Request configurations with the address of catalog, customers, shipments and orders from their url property', urlCheck(EXP_PRC.map((k) => `${k}.url`))],
        ['No address of an API is typed in the global elements', '<http:request-config', 'cloudhub'],
      ],
      routeChecks: [
        ['Calls catalog-prc-api and keeps sku, name and price', 'config-ref="Catalog_Prc".*price'],
        ['Calls customers-prc-api for the profile', 'path="/customers/\\{customerId\\}/profile"'],
        ['Calls shipments-prc-api', 'path="/shipments/\\{orderId\\}"'],
        ['Sends the checkout to orders-prc-api and answers 201', 'config-ref="Orders_Prc".*httpStatus'],
      ],
      notes: [
        'Four HTTP Request configurations: Catalog_Prc, Customers_Prc, Shipments_Prc and Orders_Prc with their url properties.',
        'config.yaml: the four url properties with the internal Sandbox addresses.',
        'GET /products/{sku} calls GET /products/{sku} and a Transform keeps sku, name and price. GET /me/{customerId} calls /customers/{customerId}/profile. GET /orders/{orderId}/tracking calls /shipments/{orderId}. POST /checkout posts to /orders of orders-prc-api, httpStatus 201.',
      ],
      test: { name: 'product-is-short', about: 'catalog-prc-api is mocked', processor: 'http:request', returns: "{ sku: 'H-100', name: 'Oat Milk', price: 1.99, internal: 'x' }", expression: 'payload.price', is: 'equalTo(1.99)' },
    }),
    build({
      name: 'customers-sapi',
      layer: 'System',
      apiKit: false,
      about: 'customers-sapi reads the customer of the "My orders" screen from the table dbo.web_customers on the SQL Server brightmart-sql.',
      why: 'Only this application knows the database.',
      config: [`<db:config name="Customers_Db">
  <db:mssql-connection host="\${db.host}" port="1433" databaseName="BrightmartOrders" user="\${db.user}" password="\${secure::sqlserver.password}"/>
</db:config>`],
      yaml: 'db:\n  host: "sql.brightmart.lab"\n  user: "mule_reports"\n',
      keys: { 'db.host': 'sql.brightmart.lab', 'db.user': 'mule_reports' },
      routes: [
        ['get', '/customers/{customerId}', [log('Customer requested'), `    <db:select config-ref="Customers_Db" doc:name="Select customer">
      <db:sql>SELECT customer_id, name, email FROM dbo.web_customers WHERE customer_id = :customerId</db:sql>
      <db:input-parameters>#[{ customerId: attributes.uriParams.customerId }]</db:input-parameters>
    </db:select>`, dw('{ id: payload[0].customer_id, name: payload[0].name, email: payload[0].email }')]],
      ],
      onError: ['DB:CONNECTIVITY', 503],
      globalChecks: [
        ['A Database configuration Customers_Db: SQL Server connection to db.host, database BrightmartOrders, user db.user', `<db:mssql-connection${attr('host', P('db.host'))}${attr('databaseName', 'BrightmartOrders')}${attr('user', P('db.user'))}`],
        ['Its password is the protected property sqlserver.password', `password="${S('sqlserver.password')}"`],
      ],
      routeChecks: [['Selects the customer from dbo.web_customers with the input parameter customerId', 'FROM dbo\\.web_customers WHERE customer_id = :customerId.*attributes\\.uriParams\\.customerId']],
      notes: [
        'Global element Customers_Db: Database Config, SQL Server connection, host ${db.host}, port 1433, database BrightmartOrders, user ${db.user}, password ${secure::sqlserver.password}.',
        'config.yaml: db.host sql.brightmart.lab and db.user mule_reports (a login that can only read).',
        'GET /customers/{customerId}: Database Select SELECT customer_id, name, email FROM dbo.web_customers WHERE customer_id = :customerId, then a Transform with id, name and email of the first row.',
      ],
      test: { name: 'customer-is-read', about: 'SQL Server is mocked', processor: 'db:select', returns: "[{ customer_id: 'C-7', name: 'Maple Deli', email: 'orders@mapledeli.example' }]", event: { attributes: "{ uriParams: { customerId: 'C-7' } }" }, expression: 'payload.name', is: "equalTo('Maple Deli')" },
    }),
    build({
      name: 'orders-sapi',
      layer: 'System',
      apiKit: false,
      about: 'orders-sapi reads and creates the orders of the "My orders" screen in the Oracle table BRIGHTMART.APP_ORDERS.',
      why: 'Only this application writes this table.',
      config: [`<db:config name="Orders_Db">
  <db:generic-connection url="jdbc:oracle:thin:@//\${db.host}:1521/BRIGHTMARTPDB" driverClassName="oracle.jdbc.OracleDriver" user="\${db.user}" password="\${secure::oracle.password}"/>
</db:config>`],
      yaml: 'db:\n  host: "ora.brightmart.lab"\n  user: "MULE_SHIP"\n',
      keys: { 'db.host': 'ora.brightmart.lab', 'db.user': 'MULE_SHIP' },
      routes: [
        ['get', '/orders/{orderId}', [log('Order requested'), `    <db:select config-ref="Orders_Db" doc:name="Select order">
      <db:sql>SELECT ORDER_ID, STATUS, CUSTOMER_ID FROM BRIGHTMART.APP_ORDERS WHERE ORDER_ID = :orderId</db:sql>
      <db:input-parameters>#[{ orderId: attributes.uriParams.orderId }]</db:input-parameters>
    </db:select>`, dw('{ orderId: payload[0].ORDER_ID, status: payload[0].STATUS, customerId: payload[0].CUSTOMER_ID }')]],
        ['post', '/orders', [log('Order to create'), `    <db:insert config-ref="Orders_Db" doc:name="Insert order">
      <db:sql>INSERT INTO BRIGHTMART.APP_ORDERS (ORDER_ID, STATUS, CUSTOMER_ID) VALUES (:orderId, 'NEW', :customerId)</db:sql>
      <db:input-parameters>#[{ orderId: payload.orderId, customerId: payload.customerId }]</db:input-parameters>
    </db:insert>`, status(201)]],
      ],
      onError: ['DB:CONNECTIVITY', 503],
      globalChecks: [
        ['A Database configuration Orders_Db: Generic Connection with the host from db.host, driver oracle.jdbc.OracleDriver, user db.user', `<db:generic-connection(?=[^>]*url="[^"]*${P('db.host')})${attr('driverClassName', 'oracle\\.jdbc\\.OracleDriver')}${attr('user', P('db.user'))}`],
        ['Its password is the protected property oracle.password', `password="${S('oracle.password')}"`],
      ],
      routeChecks: [
        ['Selects the order from BRIGHTMART.APP_ORDERS with the input parameter orderId', 'FROM BRIGHTMART\\.APP_ORDERS WHERE ORDER_ID = :orderId'],
        ['Inserts the order into BRIGHTMART.APP_ORDERS with input parameters and answers 201', 'INSERT INTO BRIGHTMART\\.APP_ORDERS.*:orderId.*httpStatus'],
      ],
      notes: [
        'Global element Orders_Db: Database Config, Generic Connection, URL jdbc:oracle:thin:@//${db.host}:1521/BRIGHTMARTPDB, driver class oracle.jdbc.OracleDriver, user ${db.user}, password ${secure::oracle.password}.',
        'config.yaml: db.host ora.brightmart.lab and db.user MULE_SHIP.',
        "GET /orders/{orderId}: Select ORDER_ID, STATUS, CUSTOMER_ID from BRIGHTMART.APP_ORDERS by :orderId, then a Transform with orderId, status and customerId. POST /orders: Insert (ORDER_ID, STATUS 'NEW', CUSTOMER_ID) from the payload with input parameters, httpStatus 201.",
      ],
      test: { name: 'order-is-read', about: 'Oracle is mocked', processor: 'db:select', returns: "[{ ORDER_ID: 'O-1001', STATUS: 'PACKED', CUSTOMER_ID: 'C-7' }]", event: { attributes: "{ uriParams: { orderId: 'O-1001' } }" }, expression: 'payload.status', is: "equalTo('PACKED')" },
    }),
    build({
      name: 'inventory-sapi',
      layer: 'System',
      apiKit: false,
      about: 'inventory-sapi answers how many units of an article are available. The warehouse drops a stock file into the folder /out of the SFTP server sftp.brightmart.lab, and this application reads it.',
      why: 'Only this application knows the server, the login and the format of the file.',
      config: [`<sftp:config name="Stock_Sftp">
  <sftp:connection host="\${sftp.host}" port="22" username="\${sftp.user}" password="\${secure::sftp.password}"/>
</sftp:config>`, '<os:object-store name="Stock_Store" persistent="true"/>'],
      extra: [`  <flow name="read-stock-file">
    <sftp:listener config-ref="Stock_Sftp" directory="/out" doc:name="On New Stock File">
      <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>
    </sftp:listener>
    <logger level="INFO" doc:name="Logger" message="#['[' ++ correlationId ++ '] Stock file read']"/>
    <os:store key="stock" objectStore="Stock_Store" doc:name="Store"><os:value>#[payload]</os:value></os:store>
  </flow>`],
      yaml: 'sftp:\n  host: "sftp.brightmart.lab"\n  user: "mule_stock"\n',
      keys: { 'sftp.host': 'sftp.brightmart.lab', 'sftp.user': 'mule_stock' },
      routes: [
        ['get', '/inventory/{sku}', [log('Stock requested'), '    <os:retrieve key="stock" objectStore="Stock_Store" doc:name="Retrieve"/>', dw('{ sku: attributes.uriParams.sku, available: (payload filter ((r) -> r.sku == attributes.uriParams.sku))[0].available }')]],
      ],
      onError: ['OS:KEY_NOT_FOUND', 404, 'No stock file was read yet'],
      globalChecks: [
        ['An SFTP configuration Stock_Sftp to sftp.host with the user sftp.user', `<sftp:connection${attr('host', P('sftp.host'))}${attr('username', P('sftp.user'))}`],
        ['Its password is the protected property sftp.password', `password="${S('sftp.password')}"`],
        ['An Object Store Stock_Store keeps the last stock file', '<os:object-store[^>]*name="Stock_Store"'],
      ],
      routeChecks: [['Retrieves the key stock from Stock_Store and returns sku and available', '<os:retrieve[^>]*key="stock".*available']],
      notes: [
        'Global elements: SFTP Config Stock_Sftp (host ${sftp.host}, port 22, user ${sftp.user}, password ${secure::sftp.password}) and an Object Store Stock_Store.',
        'config.yaml: sftp.host sftp.brightmart.lab and sftp.user mule_stock.',
        'Add a second flow read-stock-file: SFTP On New or Updated File on the folder /out every 60000 ms, a Logger, and Object Store Store with the key stock and the value payload.',
        'GET /inventory/{sku}: Object Store Retrieve of the key stock, then a Transform with the sku and the available of the matching row.',
      ],
      test: { name: 'stock-of-one-article', about: 'The Object Store is mocked', processor: 'os:retrieve', returns: "[{ sku: 'H-100', available: 24 }]", event: { attributes: "{ uriParams: { sku: 'H-100' } }" }, expression: 'payload.available', is: 'equalTo(24)' },
    }),
    build({
      name: 'order-fulfilment-papi',
      layer: 'Process',
      apiKit: false,
      about: 'order-fulfilment-papi answers the status of an order for the "My orders" screen, and creates a new one. For a status it reads the order, then reads the customer and the stock at the same time. After a new order it puts an event on the Anypoint MQ queue order-events.',
      why: 'It joins three System APIs, so the phone never talks to a database.',
      config: [requestConfig('Customers_Sapi', 'customers.url'), requestConfig('Orders_Sapi', 'orders.url'), requestConfig('Inventory_Sapi', 'inventory.url'), `<anypoint-mq:config name="MQ_Config">
  <anypoint-mq:connection url="https://mq-us-east-1.anypoint.mulesoft.com/api/v1" clientId="\${sapi.client_id}" clientSecret="\${secure::sapi.client_secret}"/>
</anypoint-mq:config>`],
      yaml: `${urlsYaml(SAPIS, (k) => `${k}-sapi`)}events:\n  queue: "order-events"\n`,
      keys: { ...urlKeys(SAPIS, (k) => `${k}-sapi`), 'events.queue': 'order-events' },
      routes: [
        ['get', '/orders/{orderId}/status', [log('Status requested'), call('Orders_Sapi', 'GET', '/orders/{orderId}', 'order'), `    <scatter-gather doc:name="Scatter-Gather">
      <route>
        <http:request config-ref="Customers_Sapi" method="GET" path="/customers/C-7" target="customer" doc:name="Get customer"/>
      </route>
      <route>
        <http:request config-ref="Inventory_Sapi" method="GET" path="/inventory/H-100" target="stock" doc:name="Get stock"/>
      </route>
    </scatter-gather>`, dw('{ orderId: vars.order.orderId, status: vars.order.status }')]],
        ['post', '/orders', [log('Order to create'), call('Orders_Sapi', 'POST', '/orders', 'order'), '    <anypoint-mq:publish config-ref="MQ_Config" destination="${events.queue}" doc:name="Publish OrderCreated"/>', status(201)]],
      ],
      onError: ['HTTP:CONNECTIVITY', 503],
      globalChecks: [
        ['Three HTTP Request configurations with the address of customers, orders and inventory from their url property', urlCheck(SAPIS.map((k) => `${k}.url`))],
        ['An Anypoint MQ configuration whose client secret is the protected property sapi.client_secret', `<anypoint-mq:connection${attr('clientSecret', S('sapi.client_secret'))}`],
      ],
      routeChecks: [
        ['Reads the order, then the customer and the stock side by side in a Scatter-Gather', 'path="/orders/.*<scatter-gather.*path="/customers/.*path="/inventory/'],
        ['Creates the order and publishes to the queue of the property events.queue', `path="/orders".*<anypoint-mq:publish[^>]*destination="${P('events.queue')}"`],
      ],
      notes: [
        'Global elements: HTTP Request configurations Customers_Sapi, Orders_Sapi and Inventory_Sapi (URL customers.url, orders.url, inventory.url) and an Anypoint MQ configuration MQ_Config with the URL https://mq-us-east-1.anypoint.mulesoft.com/api/v1, client ID ${sapi.client_id} and client secret ${secure::sapi.client_secret}.',
        'config.yaml: customers.url, orders.url, inventory.url (the internal Sandbox addresses of the three sapi apps) and events.queue order-events.',
        'GET /orders/{orderId}/status: HTTP Request GET /orders/{orderId} into the variable order, then a Scatter-Gather with GET /customers/C-7 and GET /inventory/H-100, then a Transform with orderId and status.',
        'POST /orders: HTTP Request POST /orders to orders-sapi, then Anypoint MQ Publish to ${events.queue}, httpStatus 201.',
      ],
      test: { name: 'new-order-answers-201', about: 'The System APIs are mocked', processor: 'http:request', returns: "{ orderId: 'O-1050' }", route: 1, event: { payload: "{ customerId: 'C-7' }" }, expression: 'vars.httpStatus', is: "equalTo('201')" },
    }),
    build({
      name: 'mobile-orders-eapi',
      layer: 'Experience',
      apiKit: false,
      about: 'mobile-orders-eapi serves the "My orders" screen of the phone: the status of an order, and placing one.',
      why: 'It gives the phone short answers and calls the Process API only.',
      config: [requestConfig('Fulfilment_Papi', 'papi.url')],
      yaml: `papi:\n  url: "${innerUrl('order-fulfilment-papi')}"\n`,
      keys: { 'papi.url': innerUrl('order-fulfilment-papi') },
      routes: [
        ['get', '/my-orders/{orderId}', [log('My order requested'), call('Fulfilment_Papi', 'GET', '/orders/{orderId}/status'), dw('{ id: payload.orderId, status: payload.status }')]],
        ['post', '/my-orders', [log('Order from the phone'), call('Fulfilment_Papi', 'POST', '/orders'), status(201)]],
      ],
      onError: ['HTTP:CONNECTIVITY', 503],
      globalChecks: [['An HTTP Request configuration Fulfilment_Papi with the address from the property papi.url', `<http:request-connection${attr('url', P('papi.url'))}`, 'cloudhub']],
      routeChecks: [
        ['Calls /orders/{orderId}/status and keeps id and status', 'path="/orders/\\{orderId\\}/status".*id:'],
        ['Sends the new order to /orders and answers 201', 'path="/orders".*httpStatus'],
      ],
      notes: [
        'Global element Fulfilment_Papi: HTTP Request configuration with the URL ${papi.url}.',
        'config.yaml: papi.url, the internal Sandbox address of order-fulfilment-papi.',
        'GET /my-orders/{orderId} calls GET /orders/{orderId}/status and a Transform gives id and status. POST /my-orders posts to /orders, httpStatus 201.',
      ],
      test: { name: 'my-order-is-short', about: 'The Process API is mocked', processor: 'http:request', returns: "{ orderId: 'O-1001', status: 'PACKED', stock: 24 }", event: { attributes: "{ uriParams: { orderId: 'O-1001' } }" }, expression: 'payload.id', is: "equalTo('O-1001')" },
    }),
  ].map((a) => [a.name, a]),
)
