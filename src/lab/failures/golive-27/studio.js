// Go-live part 17: the seven Studio projects. Each starts as the project APIkit makes from the spec in Exchange (every flow
// answers with the example) and its Task tab says what to build: the connection, the flow, the error handling, the log
// line and an MUnit test. The model answer is the files of `fixed`. A step is ticked when the task is done, the project
// is committed and its MUnit tests pass.
import { fromXml } from '../../../flow/import.js'
import { studioFiles } from '../../../studio/scaffold.js'
import { runSuites } from '../../../studio/munit.js'
import { chk } from '../../studio-project/kit.js'
import { loosened } from '../../loosen.js'
import { AVAILABILITY, CATALOG, PRICES, PRODUCTS, PRODUCTS_V1, PROMOTIONS, SHOP, versionOf } from './base.js'

const mainOf = (name) => `src/main/mule/${name}.xml`
export const GLOBAL = 'src/main/mule/global.xml'
export const YAML = 'src/main/resources/config.yaml'
export const suiteOf = (name) => `src/test/munit/${name}-test-suite.xml`
export const flowName = (name, method, path) => `${method}:${path.replace(/\//g, '\\').replace(/\{(\w+)\}/g, '($1)')}:${name}-config`

const NS = (extra = '') => `<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:http="http://www.mulesoft.org/schema/mule/http"${extra}
      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation">`
const xml = (body, extra) => `<?xml version="1.0" encoding="UTF-8"?>\n${NS(extra)}\n\n${body}\n\n</mule>\n`

// ---------- the pieces of the model answers ----------

const HANDLER = (name) => `<error-handler name="Api_Error_Handler">
  <on-error-continue type="HTTP:NOT_FOUND">
    <logger level="WARN" message="#['${name}: not found, correlationId ' ++ correlationId]"/>
    <set-variable variableName="httpStatus" value="404"/>
    <set-payload value='#[output application/json --- { message: "Not found", correlationId: correlationId }]'/>
  </on-error-continue>
  <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:SERVICE_UNAVAILABLE">
    <logger level="ERROR" message="#['${name}: a system behind does not answer: ' ++ (error.description default '') ++ ', correlationId ' ++ correlationId]"/>
    <set-variable variableName="httpStatus" value="503"/>
    <set-payload value='#[output application/json --- { message: "Try again later", correlationId: correlationId }]'/>
  </on-error-continue>
</error-handler>

<configuration defaultErrorHandler-ref="Api_Error_Handler"/>`

const globalOf = (name, configs = '') => xml(`<configuration-properties file="config.yaml"/>
${configs ? `\n${configs}\n` : ''}
${HANDLER(name)}`)

const transform = (doc, script) => `    <ee:transform doc:name="${doc}">
      <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
${script}]]></ee:set-payload></ee:message>
    </ee:transform>`

const log = (text) => `    <logger level="INFO" message="#['${text}' ++ ', correlationId ' ++ correlationId]" doc:name="Log the request"/>`

const flow = (name, method, path, body) => `  <flow name="${flowName(name, method, path)}">\n${body}\n  </flow>`

// a call of a System API from a Process or Experience API: address, timeout and client from properties
const below = (doc, key, path, uri = '') => `    <http:request method="GET" url="\${${key}}${path}" responseTimeout="\${http.timeout}" doc:name="${doc}">
      <http:headers>#[{ 'client_id': p('client.id'), 'client_secret': p('secure::client.secret'), 'X-Correlation-ID': correlationId }]</http:headers>${uri}
    </http:request>`
const SKU_URI = `\n      <http:uri-params>#[{ sku: attributes.uriParams.sku }]</http:uri-params>`
const setVar = (name, value) => `    <set-variable variableName="${name}" value="${value}"/>`

// ---------- the MUnit suites ----------

const mock = (doc, payload) => `      <munit-tools:mock-when processor="http:request">
        <munit-tools:with-attributes>
          <munit-tools:with-attribute attributeName="doc:name" whereValue="${doc}"/>
        </munit-tools:with-attributes>
        <munit-tools:then-return>
          <munit-tools:payload value="${payload}"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>`
const mockError = (doc, type) => `      <munit-tools:mock-when processor="http:request">
        <munit-tools:with-attributes>
          <munit-tools:with-attribute attributeName="doc:name" whereValue="${doc}"/>
        </munit-tools:with-attributes>
        <munit-tools:then-return>
          <munit-tools:error typeId="${type}"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>`
const is = (expression, want) => `      <munit-tools:assert-that expression="#[${expression}]" is="#[MunitTools::equalTo(${want})]"/>`
const test = (id, { mocks, event, flowRef, asserts }) => `  <munit:test name="${id}">
    <munit:behavior>
${mocks.join('\n')}
    </munit:behavior>
    <munit:execution>
      <munit:set-event>
        ${event}
      </munit:set-event>
      <flow-ref name="${flowRef}"/>
    </munit:execution>
    <munit:validation>
${asserts.join('\n')}
    </munit:validation>
  </munit:test>`
const suite = (name, tests) => `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:munit="http://www.mulesoft.org/schema/mule/munit"
      xmlns:munit-tools="http://www.mulesoft.org/schema/mule/munit-tools">

  <munit:config name="${name}-test-suite.xml"/>

${tests.join('\n\n')}

</mule>
`
const SKU_EVENT = `<munit:attributes value="#[{ uriParams: { sku: 'H-100' } }]"/>`

// ---------- the seven apps ----------

const PIM_DOC = 'Read the product from the PIM'
const PIM_LIST = 'List the products of the PIM'
const PRICE_DOC = 'Read the price from the price engine'
const LIST_DOC = 'List the price lists'
const EVAL_DOC = 'Evaluate the cart'
const PROMO_DOC = 'Read the promotion'
const INV_DOC = 'Stock in SAP'
const POS_DOC = 'Count in the store'
const PROD_DOC = 'Product'
const CPRICE_DOC = 'Price'
const AVAIL_DOC = 'Availability'
const CAT_DOC = 'Product of the catalog'

const bearer = (key) => `<http:headers>#[{ 'Authorization': 'Bearer ' ++ p('secure::${key}'), 'X-Correlation-ID': correlationId }]</http:headers>`

const FLOWS = {
  [PRODUCTS]: [
    ['get', '/products/{sku}', `${log("GET /products/' ++ attributes.uriParams.sku ++ '")}
    <http:request method="GET" config-ref="PIM_Request" path="/products/{sku}" doc:name="${PIM_DOC}">
      ${bearer('pim.token')}${SKU_URI}
    </http:request>
${transform('The product of the contract', `{
  sku: payload.sku,
  name: payload.name,
  category: payload.category,
  brand: payload.brand default "Brightmart",
  images: payload.images default [],
  attributes: payload.attributes default {}
}`)}`],
    ['get', '/products', `${log('GET /products')}
    <http:request method="GET" config-ref="PIM_Request" path="/products" doc:name="${PIM_LIST}">
      ${bearer('pim.token')}
    </http:request>`],
  ],
  [PRODUCTS_V1]: [
    ['get', '/products/{sku}', `${log("GET /products/' ++ attributes.uriParams.sku ++ '")}
    <http:request method="GET" config-ref="PIM_Request" path="/products/{sku}" doc:name="${PIM_DOC}">
      ${bearer('pim.token')}${SKU_URI}
    </http:request>
${transform('The product of version 1', `{
  sku: payload.sku,
  name: payload.name,
  category: payload.category
}`)}`],
  ],
  [PRICES]: [
    ['get', '/prices/{sku}', `${log("GET /prices/' ++ attributes.uriParams.sku ++ '")}
    <http:request method="GET" config-ref="Price_Engine_Request" path="/prices/{sku}" doc:name="${PRICE_DOC}">
      ${bearer('price.engine.token')}${SKU_URI}
    </http:request>
${transform('The price of the contract', `{
  sku: payload.sku,
  currency: payload.currency default "EUR",
  list: payload.list,
  sale: payload.sale default payload.list
}`)}`],
    ['get', '/price-lists', `${log('GET /price-lists')}
    <http:request method="GET" config-ref="Price_Engine_Request" path="/price-lists" doc:name="${LIST_DOC}">
      ${bearer('price.engine.token')}
    </http:request>`],
  ],
  [PROMOTIONS]: [
    ['post', '/promotions/evaluate', `${log("POST /promotions/evaluate cart ' ++ (payload.cartId default '') ++ '")}
    <http:request method="POST" url="\${promo.engine.url}/promotions/evaluate" doc:name="${EVAL_DOC}">
      <http:headers>#[{ 'x-api-key': p('secure::promo.engine.key'), 'X-Correlation-ID': correlationId }]</http:headers>
    </http:request>
${transform('The discount', `{ cartId: payload.cartId, discount: payload.discount default 0, codes: payload.codes default [] }`)}`],
    ['get', '/promotions/{promotionId}', `${log("GET /promotions/' ++ attributes.uriParams.promotionId ++ '")}
    <http:request method="GET" url="\${promo.engine.url}/promotions/{promotionId}" doc:name="${PROMO_DOC}">
      <http:headers>#[{ 'x-api-key': p('secure::promo.engine.key'), 'X-Correlation-ID': correlationId }]</http:headers>
      <http:uri-params>#[{ promotionId: attributes.uriParams.promotionId }]</http:uri-params>
    </http:request>`],
  ],
  [AVAILABILITY]: [
    ['get', '/availability/{sku}', `${log("GET /availability/' ++ attributes.uriParams.sku ++ '")}
${setVar('sku', '#[attributes.uriParams.sku]')}
${below(INV_DOC, 'inventory-sys.url', '/stock/{sku}', SKU_URI)}
${setVar('stock', '#[payload]')}
    <try doc:name="Store count, not critical">
      <http:request method="GET" url="\${pos-sys.url}/stores/S-12/stock/{sku}" responseTimeout="\${http.timeout}" doc:name="${POS_DOC}">
        <http:headers>#[{ 'client_id': p('client.id'), 'client_secret': p('secure::client.secret'), 'X-Correlation-ID': correlationId }]</http:headers>
        <http:uri-params>#[{ sku: vars.sku }]</http:uri-params>
      </http:request>
      <error-handler>
        <on-error-continue type="ANY">
          <logger level="WARN" message="#['No store count: ' ++ (error.description default '') ++ ', correlationId ' ++ correlationId]"/>
          <set-payload value="#[{ onHand: 0 }]"/>
        </on-error-continue>
      </error-handler>
    </try>
${transform('Available to promise', `{
  sku: vars.sku,
  atp: vars.stock.available,
  dc: vars.stock.available,
  stores: payload.onHand default 0
}`)}`],
  ],
  [CATALOG]: [
    ['get', '/products/{sku}', `${log("GET /products/' ++ attributes.uriParams.sku ++ '")}
${below(PROD_DOC, 'products-sys.url', '/products/{sku}', SKU_URI)}
${setVar('product', '#[payload]')}
${below(CPRICE_DOC, 'prices-sys.url', '/prices/{sku}', SKU_URI)}
${setVar('price', '#[payload]')}
${below(AVAIL_DOC, 'availability-prc.url', '/availability/{sku}', SKU_URI)}
${transform('One product with price and availability', `{
  sku: vars.product.sku,
  name: vars.product.name,
  price: vars.price.sale,
  currency: vars.price.currency,
  available: (payload.atp default 0) > 0
}`)}`],
    ['get', '/products', `${log('GET /products')}
${below('List the products', 'products-sys.url', '/products')}`],
  ],
  [SHOP]: [
    ['get', '/products/{sku}', `${log("GET /products/' ++ attributes.uriParams.sku ++ '")}
${below(CAT_DOC, 'catalog-prc.url', '/products/{sku}', SKU_URI)}
${transform('What the product page shows', `{
  sku: payload.sku,
  name: payload.name,
  price: payload.price,
  available: payload.available
}`)}`],
  ],
}

const requestConfig = (name, key) => `<http:request-config name="${name}">
  <http:request-connection protocol="HTTPS" host="\${${key}}" port="443"/>
</http:request-config>`
const CONFIGS = { [PRODUCTS]: requestConfig('PIM_Request', 'pim.host'), [PRODUCTS_V1]: requestConfig('PIM_Request', 'pim.host'), [PRICES]: requestConfig('Price_Engine_Request', 'price.engine.host') }

const ref = (name, path, method = 'get') => flowName(name, method, path)
const SUITES = {
  [PRODUCTS]: [
    test('a-product-comes-back-with-the-contract-fields', { mocks: [mock(PIM_DOC, "#[{ sku: 'H-100', name: 'Oat Milk', category: 'Dairy alternatives' }]")], event: SKU_EVENT, flowRef: ref(PRODUCTS, '/products/{sku}'), asserts: [is('payload.name', "'Oat Milk'"), is('payload.brand', "'Brightmart'")] }),
    test('an-unknown-product-is-404', { mocks: [mockError(PIM_DOC, 'HTTP:NOT_FOUND')], event: SKU_EVENT, flowRef: ref(PRODUCTS, '/products/{sku}'), asserts: [is('vars.httpStatus as Number', '404')] }),
  ],
  [PRODUCTS_V1]: [
    test('version-1-answers-only-the-old-fields', { mocks: [mock(PIM_DOC, "#[{ sku: 'H-100', name: 'Oat Milk', category: 'Dairy alternatives', brand: 'Brightmart' }]")], event: SKU_EVENT, flowRef: ref(PRODUCTS_V1, '/products/{sku}'), asserts: [is('payload.name', "'Oat Milk'"), is('payload.brand', 'null')] }),
    test('an-unknown-product-is-404', { mocks: [mockError(PIM_DOC, 'HTTP:NOT_FOUND')], event: SKU_EVENT, flowRef: ref(PRODUCTS_V1, '/products/{sku}'), asserts: [is('vars.httpStatus as Number', '404')] }),
  ],
  [PRICES]: [
    test('without-a-sale-price-the-list-price-is-used', { mocks: [mock(PRICE_DOC, "#[{ sku: 'H-100', list: 2.49 }]")], event: SKU_EVENT, flowRef: ref(PRICES, '/prices/{sku}'), asserts: [is('payload.sale', '2.49'), is('payload.currency', "'EUR'")] }),
    test('the-engine-down-is-503', { mocks: [mockError(PRICE_DOC, 'HTTP:CONNECTIVITY')], event: SKU_EVENT, flowRef: ref(PRICES, '/prices/{sku}'), asserts: [is('vars.httpStatus as Number', '503')] }),
  ],
  [PROMOTIONS]: [
    test('a-cart-without-a-promotion-gets-zero', { mocks: [mock(EVAL_DOC, "#[{ cartId: 'K-55' }]")], event: `<munit:payload value="#[{ cartId: 'K-55' }]"/>`, flowRef: ref(PROMOTIONS, '/promotions/evaluate', 'post'), asserts: [is('payload.discount', '0'), is('sizeOf(payload.codes)', '0')] }),
  ],
  [AVAILABILITY]: [
    test('sap-and-the-store-are-joined', { mocks: [mock(INV_DOC, '#[{ available: 318 }]'), mock(POS_DOC, '#[{ onHand: 14 }]')], event: SKU_EVENT, flowRef: ref(AVAILABILITY, '/availability/{sku}'), asserts: [is('payload.atp', '318'), is('payload.stores', '14')] }),
    test('the-store-system-down-does-not-stop-the-answer', { mocks: [mock(INV_DOC, '#[{ available: 318 }]'), mockError(POS_DOC, 'HTTP:CONNECTIVITY')], event: SKU_EVENT, flowRef: ref(AVAILABILITY, '/availability/{sku}'), asserts: [is('payload.atp', '318'), is('payload.stores', '0')] }),
  ],
  [CATALOG]: [
    test('product-price-and-stock-are-joined', { mocks: [mock(PROD_DOC, "#[{ sku: 'H-100', name: 'Oat Milk' }]"), mock(CPRICE_DOC, "#[{ sale: 1.99, currency: 'EUR' }]"), mock(AVAIL_DOC, '#[{ atp: 0 }]')], event: SKU_EVENT, flowRef: ref(CATALOG, '/products/{sku}'), asserts: [is('payload.price', '1.99'), is('payload.available', 'false')] }),
    test('an-unknown-product-is-404', { mocks: [mockError(PROD_DOC, 'HTTP:NOT_FOUND')], event: SKU_EVENT, flowRef: ref(CATALOG, '/products/{sku}'), asserts: [is('vars.httpStatus as Number', '404')] }),
  ],
  [SHOP]: [
    test('the-page-gets-only-what-it-shows', { mocks: [mock(CAT_DOC, "#[{ sku: 'H-100', name: 'Oat Milk', price: 1.99, currency: 'EUR', available: true }]")], event: SKU_EVENT, flowRef: ref(SHOP, '/products/{sku}'), asserts: [is('payload.price', '1.99'), is('payload.currency', 'null')] }),
    test('catalog-down-is-503', { mocks: [mockError(CAT_DOC, 'HTTP:TIMEOUT')], event: SKU_EVENT, flowRef: ref(SHOP, '/products/{sku}'), asserts: [is('vars.httpStatus as Number', '503')] }),
  ],
}

// ---------- the project of an app, as it is at the start and as the model answer ----------

const autodiscovery = (name) => `  <api-gateway:autodiscovery apiId="\${api.id}" flowRef="${name}-main" doc:name="API Autodiscovery"/>\n\n`

// the Exchange asset of a project: version 1 of the products API is an older version of the same asset
const assetOf = (name) => (name === PRODUCTS_V1 ? PRODUCTS : name)

// the scaffold of APIkit with API Autodiscovery
function mainStart(project) {
  const text = studioFiles({ ...project, files: undefined })[mainOf(project.name)]
    .replace(`com.brightmart:${project.name}:${project.version}:raml:zip:${project.name}.raml`, `com.brightmart:${assetOf(project.name)}:${project.version}:raml:zip:${assetOf(project.name)}.raml`)
  return text.replace('\n      xmlns:doc=', '\n      xmlns:api-gateway="http://www.mulesoft.org/schema/mule/api-gateway"\n      xmlns:doc=').replace(`  <flow name="${project.name}-main">`, `${autodiscovery(project.name)}  <flow name="${project.name}-main">`)
}
function mainFixed(project) {
  let text = mainStart(project)
  for (const [method, path, body] of FLOWS[project.name]) {
    const name = flowName(project.name, method, path)
    const at = text.indexOf(`<flow name="${name}">`)
    if (at < 0) throw new Error(`no flow ${name} in the scaffold of ${project.name}`)
    const end = text.indexOf('</flow>', at) + '</flow>'.length
    text = text.slice(0, at) + flow(project.name, method, path, body).trimStart() + text.slice(end)
  }
  return text
}

const startFiles = (p) => ({
  ...studioFiles({ ...p, files: undefined }),
  [mainOf(p.name)]: mainStart(p),
  [GLOBAL]: `<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core"\n      xmlns:doc="http://www.mulesoft.org/schema/mule/documentation">\n\n<configuration-properties file="config.yaml"/>\n\n</mule>\n`,
  [YAML]: 'http:\n  port: "8081"\n',
})
const fixedFiles = (p) => ({
  [mainOf(p.name)]: mainFixed(p),
  [GLOBAL]: globalOf(p.name, CONFIGS[p.name]),
  [suiteOf(p.name)]: suite(p.name, SUITES[p.name]),
})

// ---------- what the Task tab ticks ----------

const G_CONNECT = 'Connection and configuration'
const G_FLOW = 'The flows'
const G_ERRORS = 'Errors and logging'
const G_TEST = 'MUnit'
const G_KEEP = 'Keep what works'

const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const prop = (key) => `(?:\\$\\{(?:secure::)?${esc(key)}\\}|p\\(['"](?:secure::)?${esc(key)}['"]\\))`
const request = (name, path, extra, label, method = 'get') => chk(G_FLOW, label, { flow: flowName(name, method, path), has: `<http:request(?![\\w-])${extra}` })
const common = (name, path, method = 'get') => [
  chk(G_ERRORS, `The flow ${method.toUpperCase()} ${path} logs the request with the correlationId`, { flow: flowName(name, method, path), has: '<logger[^>]*correlationId' }),
  chk(G_ERRORS, 'The global error handler answers 404 for HTTP:NOT_FOUND', { in: 'global.xml', has: '<on-error-continue[^>]*type="[^"]*HTTP:NOT_FOUND[^"]*".*value="404"' }),
  chk(G_ERRORS, 'It answers 503 for HTTP:CONNECTIVITY and HTTP:TIMEOUT', { in: 'global.xml', has: '<on-error-continue[^>]*type="(?=[^"]*HTTP:CONNECTIVITY)(?=[^"]*HTTP:TIMEOUT)[^"]*".*value="503"' }),
  chk(G_ERRORS, 'The handler is the default of the app (configuration defaultErrorHandler-ref)', { in: 'global.xml', has: '<configuration[^>]*defaultErrorHandler-ref="[^"]+"' }),
  chk(G_TEST, `A suite in src/test/munit calls the flow of ${method.toUpperCase()} ${path}`, { in: 'test-suite.xml', has: `<flow-ref name="${esc(flowName(name, method, path))}"` }),
  chk(G_TEST, 'It mocks the HTTP Request, so no system is needed', { in: 'test-suite.xml', has: '<munit-tools:mock-when processor="http:request"' }),
  chk(G_TEST, 'It asserts what came back', { in: 'test-suite.xml', has: '<munit-tools:assert-(?:that|equals)' }),
  chk(G_KEEP, 'API Autodiscovery still reads api.id and the main flow', { has: `<api-gateway:autodiscovery[^>]*apiId="\\$\\{api\\.id\\}"` }),
]
const noTyped = (hosts) => chk(G_CONNECT, 'No address of a system and no password is typed in the project', { has: '<http:request', not: hosts })

const CHECKS = {
  [PRODUCTS]: [
    chk(G_CONNECT, 'global.xml has an HTTP Request configuration with the host from pim.host', { in: 'global.xml', has: `<http:request-connection[^>]*host="${prop('pim.host')}"` }),
    chk(G_CONNECT, 'The token pim.token is sent in the Authorization header', { has: `Authorization[^\\]]*${prop('pim.token')}` }),
    request(PRODUCTS, '/products/{sku}', '[^>]*path="/products/\\{sku\\}"', 'GET /products/{sku} asks the PIM for /products/{sku}'),
    chk(G_FLOW, 'A Transform Message builds the contract: sku, name, category, brand, images, attributes', { flow: flowName(PRODUCTS, 'get', '/products/{sku}'), has: '(?=.*brand)(?=.*images)(?=.*attributes)(?=.*(?:payload|vars)\\.)<ee:transform' }),
    request(PRODUCTS, '/products', '[^>]*path="/products"', 'GET /products asks the PIM for the list'),
    noTyped('pim(?:-test)?\\.brightmart\\.lab|pim-(?:sbx|prd)-'),
    ...common(PRODUCTS, '/products/{sku}'),
  ],
  [PRODUCTS_V1]: [
    chk(G_CONNECT, 'global.xml has an HTTP Request configuration with the host from pim.host', { in: 'global.xml', has: `<http:request-connection[^>]*host="${prop('pim.host')}"` }),
    chk(G_CONNECT, 'The token pim.token is sent in the Authorization header', { has: `Authorization[^\\]]*${prop('pim.token')}` }),
    request(PRODUCTS_V1, '/products/{sku}', '[^>]*path="/products/\\{sku\\}"', 'GET /products/{sku} asks the PIM for /products/{sku}'),
    chk(G_FLOW, 'A Transform Message builds the version 1 contract: sku, name, category and no brand', { flow: flowName(PRODUCTS_V1, 'get', '/products/{sku}'), has: '(?=.*name)(?=.*category)(?=.*(?:payload|vars)\\.)<ee:transform', not: '<ee:set-payload>.*brand' }),
    noTyped('pim(?:-test)?\\.brightmart\\.lab|pim-(?:sbx|prd)-'),
    ...common(PRODUCTS_V1, '/products/{sku}'),
  ],
  [PRICES]: [
    chk(G_CONNECT, 'global.xml has an HTTP Request configuration with the host from price.engine.host', { in: 'global.xml', has: `<http:request-connection[^>]*host="${prop('price.engine.host')}"` }),
    chk(G_CONNECT, 'The token price.engine.token is sent in the Authorization header', { has: `Authorization[^\\]]*${prop('price.engine.token')}` }),
    request(PRICES, '/prices/{sku}', '[^>]*path="/prices/\\{sku\\}"', 'GET /prices/{sku} asks the price engine'),
    chk(G_FLOW, 'The answer has currency, list and sale', { flow: flowName(PRICES, 'get', '/prices/{sku}'), has: '(?=.*currency)(?=.*list)(?=.*sale)(?=.*(?:payload|vars)\\.)<ee:transform' }),
    request(PRICES, '/price-lists', '[^>]*path="/price-lists"', 'GET /price-lists asks the price engine'),
    noTyped('prices(?:-test)?\\.brightmart\\.lab|pricing-(?:sbx|prd)-'),
    ...common(PRICES, '/prices/{sku}'),
  ],
  [PROMOTIONS]: [
    chk(G_CONNECT, 'The API key promo.engine.key is sent in the header x-api-key', { has: `x-api-key[^\\]]*${prop('promo.engine.key')}` }),
    request(PROMOTIONS, '/promotions/evaluate', `[^>]*url="\\$\\{promo\\.engine\\.url\\}/promotions/evaluate"`, 'POST /promotions/evaluate posts the cart to ${promo.engine.url}', 'post'),
    request(PROMOTIONS, '/promotions/{promotionId}', `[^>]*url="\\$\\{promo\\.engine\\.url\\}/promotions/\\{promotionId\\}"`, 'GET /promotions/{promotionId} reads one promotion'),
    noTyped('promo(?:-test)?\\.brightmart\\.lab|pricing-(?:sbx|prd)-'),
    ...common(PROMOTIONS, '/promotions/evaluate', 'post'),
  ],
  [AVAILABILITY]: [
    request(AVAILABILITY, '/availability/{sku}', `[^>]*url="\\$\\{inventory-sys\\.url\\}/stock/\\{sku\\}"`, 'The stock in SAP is read from ${inventory-sys.url}/stock/{sku}'),
    request(AVAILABILITY, '/availability/{sku}', `[^>]*url="\\$\\{pos-sys\\.url\\}/stores/S-12/stock/\\{sku\\}"`, 'The shelf of store S-12 is read from ${pos-sys.url}/stores/S-12/stock/{sku}'),
    chk(G_FLOW, 'The answer has sku, atp, dc and stores', { flow: flowName(AVAILABILITY, 'get', '/availability/{sku}'), has: '(?=.*atp)(?=.*dc)(?=.*stores)(?=.*(?:payload|vars)\\.)<ee:transform' }),
    chk(G_ERRORS, 'The store count is in a Try with On Error Continue: without it the answer still comes', { flow: flowName(AVAILABILITY, 'get', '/availability/{sku}'), has: '<try[^>]*>.*pos-sys.*<on-error-continue' }),
    chk(G_CONNECT, 'The calls send client.id and the protected client.secret', { has: `client_id[^\\]]*${prop('client.id')}.*client_secret[^\\]]*${prop('client.secret')}` }),
    chk(G_CONNECT, 'The calls take their timeout from http.timeout', { has: `responseTimeout="\\$\\{http\\.timeout\\}"`, not: 'responseTimeout="\\d' }),
    noTyped('cloudhub\\.example|-secret-\\d'),
    ...common(AVAILABILITY, '/availability/{sku}'),
  ],
  [CATALOG]: [
    request(CATALOG, '/products/{sku}', `[^>]*url="\\$\\{products-sys\\.url\\}/products/\\{sku\\}"`, 'The product is read from ${products-sys.url}'),
    request(CATALOG, '/products/{sku}', `[^>]*url="\\$\\{prices-sys\\.url\\}/prices/\\{sku\\}"`, 'The price is read from ${prices-sys.url}'),
    request(CATALOG, '/products/{sku}', `[^>]*url="\\$\\{availability-prc\\.url\\}/availability/\\{sku\\}"`, 'The availability is read from ${availability-prc.url}'),
    chk(G_FLOW, 'The answer has sku, name, price, currency and available', { flow: flowName(CATALOG, 'get', '/products/{sku}'), has: '(?=.*name)(?=.*price)(?=.*currency)(?=.*available)(?=.*(?:payload|vars)\\.)<ee:transform' }),
    request(CATALOG, '/products', `[^>]*url="\\$\\{products-sys\\.url\\}/products"`, 'GET /products passes the list on'),
    chk(G_CONNECT, 'The calls send client.id and the protected client.secret', { has: `client_id[^\\]]*${prop('client.id')}.*client_secret[^\\]]*${prop('client.secret')}` }),
    chk(G_CONNECT, 'The calls take their timeout from http.timeout', { has: `responseTimeout="\\$\\{http\\.timeout\\}"`, not: 'responseTimeout="\\d' }),
    noTyped('cloudhub\\.example|-secret-\\d'),
    ...common(CATALOG, '/products/{sku}'),
  ],
  [SHOP]: [
    request(SHOP, '/products/{sku}', `[^>]*url="\\$\\{catalog-prc\\.url\\}/products/\\{sku\\}"`, 'The product page asks ${catalog-prc.url}/products/{sku}'),
    chk(G_FLOW, 'The answer has only sku, name, price and available (no currency)', { flow: flowName(SHOP, 'get', '/products/{sku}'), has: '(?=.*name)(?=.*price)(?=.*available)(?=.*(?:payload|vars)\\.)<ee:transform', not: '<ee:set-payload>.*currency' }),
    chk(G_CONNECT, 'The call sends client.id and the protected client.secret', { has: `client_id[^\\]]*${prop('client.id')}.*client_secret[^\\]]*${prop('client.secret')}` }),
    chk(G_CONNECT, 'The call takes its timeout from http.timeout', { has: `responseTimeout="\\$\\{http\\.timeout\\}"`, not: 'responseTimeout="\\d' }),
    noTyped('cloudhub\\.example|-secret-\\d'),
    ...common(SHOP, '/products/{sku}'),
  ],
}

// ---------- the briefs of the Task tab ----------

const ERRORS = `Errors and logging, the same in every app of Brightmart. In global.xml make a global error handler (name it Api_Error_Handler) with two On Error Continue blocks: HTTP:NOT_FOUND sets the variable httpStatus to 404, and HTTP:CONNECTIVITY, HTTP:TIMEOUT, HTTP:SERVICE_UNAVAILABLE sets it to 503. Both log a line and set a short JSON message. Make it the default with Global Elements, Configuration, Default error handler. Start each flow with a Logger whose message holds the correlationId, so one request can be followed through all the layers.`
const MUNIT = `MUnit: in the MUnit view, pick the flow and press "Add test for flow", or write src/test/munit/<app>-test-suite.xml yourself. Mock every HTTP Request with Mock when (processor http:request, with the attribute doc:name of that request), set the event (for example the URI parameter sku) and assert the result. Run it with Run As, MUnit Test: all tests must be green. Then Project, Team, Commit and Push, so the pipeline builds the jar.`

const BRIEF = {
  [PRODUCTS]: `products-sys-api is the only app that knows the product information system (PIM). Anyone who needs a product name asks it.\n\nBuild:\n1. Global Elements: an HTTP Request configuration (PIM_Request) with protocol HTTPS, host \${pim.host}, port 443.\n2. GET /products/{sku}: an HTTP Request on it, path /products/{sku} with the URI parameter sku, and the header Authorization: Bearer plus the protected property pim.token (\${secure::pim.token}, or p('secure::pim.token') in an expression). Name it "${PIM_DOC}". Then a Transform Message with sku, name, category, brand (default "Brightmart"), images and attributes.\n3. GET /products: the same request to /products.`,
  [PRODUCTS_V1]: `products-sys-api-v1 is version 1 of the products API, over the same PIM as products-sys-api. The store dashboard (store-ops-prc-api) still calls it, so it must go live until the stores move to version 2. Version 1 answers sku, name and category. Version 2 adds brand, images and attributes.\n\nBuild:\n1. Global Elements: an HTTP Request configuration (PIM_Request) with protocol HTTPS, host \${pim.host}, port 443.\n2. GET /products/{sku}: an HTTP Request on it, path /products/{sku} with the URI parameter sku, and the header Authorization: Bearer plus the protected property pim.token (\${secure::pim.token}, or p('secure::pim.token') in an expression). Name it "${PIM_DOC}". Then a Transform Message with sku, name and category only: a consumer of version 1 must get the same answer as before.`,
  [PRICES]: `prices-sys-api is the only app that knows the price engine.\n\nBuild:\n1. Global Elements: HTTP Request configuration Price_Engine_Request, HTTPS, host \${price.engine.host}, port 443.\n2. GET /prices/{sku}: HTTP Request "${PRICE_DOC}", path /prices/{sku}, header Authorization: Bearer plus the protected price.engine.token. Transform Message: sku, currency (default EUR), list, sale (default the list price).\n3. GET /price-lists: the same request to /price-lists.`,
  [PROMOTIONS]: `promotions-sys-api asks the promotion engine for the discount of a cart. Nothing calls it yet: the cart of phase 3 will.\n\nThe property promo.engine.url is a whole address (with https), so the HTTP Requests use it in the URL field and need no connection configuration.\n\nBuild:\n1. POST /promotions/evaluate: HTTP Request "${EVAL_DOC}", method POST, URL \${promo.engine.url}/promotions/evaluate, header x-api-key from the protected promo.engine.key. The cart (the payload) goes as the body. Then a Transform Message: cartId, discount (default 0), codes (default []).\n2. GET /promotions/{promotionId}: HTTP Request to \${promo.engine.url}/promotions/{promotionId} with the URI parameter.`,
  [AVAILABILITY]: `availability-prc-api says how many of a product can be sold. It joins two systems through their System APIs and never connects to SAP or the store database itself. inventory-sys-api and pos-sys-api already run.\n\nBuild GET /availability/{sku}:\n1. Save the sku in a variable. HTTP Request "${INV_DOC}": \${inventory-sys.url}/stock/{sku}, response timeout \${http.timeout}, headers client_id (p('client.id')) and client_secret (p('secure::client.secret')). Save the answer in a variable.\n2. In a Try: HTTP Request "${POS_DOC}": \${pos-sys.url}/stores/S-12/stock/{sku} with the same headers. On Error Continue sets the payload to { onHand: 0 }: a store system that is down must not stop the web shop.\n3. Transform Message: sku, atp and dc (the available stock of SAP), stores (onHand of the store).`,
  [CATALOG]: `catalog-prc-api gives one product with everything a channel needs. It joins products-sys-api, prices-sys-api and availability-prc-api.\n\nBuild:\n1. GET /products/{sku}: three HTTP Requests named "${PROD_DOC}", "${CPRICE_DOC}" and "${AVAIL_DOC}", to \${products-sys.url}/products/{sku}, \${prices-sys.url}/prices/{sku} and \${availability-prc.url}/availability/{sku}, each with the timeout \${http.timeout} and the headers client_id and client_secret. Keep the first two answers in variables. Transform Message: sku, name, price (the sale price), currency, available (atp above 0).\n2. GET /products: one request to \${products-sys.url}/products.`,
  [SHOP]: `web-shop-exp-api is the only app the web shop calls. It gives the product page what it shows, and nothing more.\n\nBuild GET /products/{sku}: HTTP Request "${CAT_DOC}" to \${catalog-prc.url}/products/{sku} with the timeout \${http.timeout} and the headers client_id and client_secret, then a Transform Message with sku, name, price and available only. POST /checkout and the tracking route stay as APIkit made them: they are other go-lives.`,
}

const TITLES = { [PRODUCTS]: 'The product information System API', [PRODUCTS_V1]: 'Version 1 of the product information System API', [PRICES]: 'The price System API', [PROMOTIONS]: 'The promotion System API', [AVAILABILITY]: 'The availability Process API', [CATALOG]: 'The catalog Process API', [SHOP]: 'The web shop Experience API' }
export const ORDER = [PRODUCTS, PRODUCTS_V1, PRICES, PROMOTIONS, AVAILABILITY, CATALOG, SHOP]

export function addProjects(state) {
  const s = structuredClone(state)
  s.studio = []
  s.studioTasks = {}
  for (const name of ORDER) {
    const asset = s.assets.filter((a) => a.assetId === assetOf(name)).find((a) => a.version === versionOf(name))
    const project = { name, assetId: name, version: asset.version, raml: asset.raml, autodiscovery: { apiId: '${api.id}', flowRef: `${name}-main` }, jar: null, pkg: name }
    project.files = startFiles(project)
    s.studio.push(project)
    s.studioTasks[name] = { title: TITLES[name], brief: `${BRIEF[name]}\n\n${ERRORS}\n\n${MUNIT}`, checks: loosened(CHECKS[name]), fixed: '', fixedFiles: fixedFiles(project), hints: true, doneText: 'Built. Run the MUnit tests, then Commit and Push.', countText: 'conditions met' }
  }
  return s
}

// ---------- the MUnit tests of a project ----------

const designOf = (files) => {
  const cache = new Map()
  return (path) => {
    if (!cache.has(path)) {
      // a file with no flow (global.xml) has no design, as in Studio
      try {
        cache.set(path, { design: fromXml(files[path], { includeErrorHandlers: true }).design ?? null })
      } catch (e) {
        cache.set(path, { design: null, error: e.message })
      }
    }
    return cache.get(path)
  }
}
const RESULTS = new Map()
// { total, failed: [names] } of every test in src/test/munit
export function munitOf(project) {
  const key = Object.entries(project.files).filter(([k]) => /^src\/(main|test)\//.test(k)).map(([k, v]) => `${k}\n${v}`).join('\n')
  if (!RESULTS.has(key)) {
    let out
    try {
      const tests = runSuites(project.files, designOf(project.files)).flatMap((x) => (x.error ? [{ name: x.path, pass: false, lines: [{ text: x.error }] }] : x.tests)).filter((t) => !t.ignore)
      out = { total: tests.length, failed: tests.filter((t) => !t.pass).map((t) => ({ name: t.name, why: t.lines.filter((l) => !l.ok).map((l) => l.text) })) }
    } catch (e) {
      out = { total: 0, failed: [{ name: 'run', why: [e.message] }] }
    }
    if (RESULTS.size > 40) RESULTS.clear()
    RESULTS.set(key, out)
  }
  return RESULTS.get(key)
}
export const built = (s, name) => {
  const p = s.studio?.find((x) => x.name === name)
  if (!p?.taskDone || !p.jar) return false
  const r = munitOf(p)
  return r.total > 0 && !r.failed.length
}
