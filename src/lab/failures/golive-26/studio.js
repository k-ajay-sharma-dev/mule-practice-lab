// The three Studio projects of go-live part 23: the Mule apps of Merchandise Hub. Each project starts as the team leaves it
// (flows with a Logger), the Task tab lists what must be in it, and the model answer is a whole app with its MUnit suite.
//   @{name} in the XML below stands for the property placeholder ${name}
import { chk, GLOBAL, MAIN, P, projectOf, S, taskOf, wrapMule, YAML } from '../../studio-kit-lifecycle.js'
import { MASTER_APP, ORDERS_APP, SALES_APP } from '../../brightmart-merch-feeds.js'

const x = (text) => wrapMule(text.replaceAll('@{', '${').trim())
export const SUITE = (app) => `src/test/munit/${app}-test-suite.xml`
// attributes of a tag in any order
const tag = (name, attrs) => `<${name}` + Object.entries(attrs).map(([k, v]) => `(?=[^>]*\\s${k}="${v}")`).join('')

const HEADERS = (id, secret) => `<http:headers><![CDATA[#[{ client_id: p('${id}'), client_secret: p('${secret}') }]]]></http:headers>`
const HUB = HEADERS('merch.client.id', 'secure::merch.client.secret')
const SYS = HEADERS('process.client.id', 'secure::process.client.secret')

const globalOf = (extra = '') => x(`<configuration-properties file="config.yaml"/>

<http:request-config name="Hub_Request_Config" responseTimeout="@{merch.timeout}"/>
<http:request-config name="System_Request_Config" responseTimeout="@{merch.timeout}"/>${extra}`)

const CONFIG = 'merch:\n  timeout: "10000"\n  retry:\n    interval: "2000"\n'

// ---------- 1. master data ----------
const MASTER_FLOW = 'merch-masterdata-flow'
const MASTER_START = x(`<flow name="${MASTER_FLOW}">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>
  </scheduler>
  <logger level="INFO" message="Master data run"/>
</flow>`)
const MASTER_FIXED = x(`<os:object-store name="sentStore" persistent="true"/>

<flow name="${MASTER_FLOW}">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>
  </scheduler>
  <http:request config-ref="System_Request_Config" method="GET" url="@{products.url}/products" doc:name="Read the products">
    ${SYS}
  </http:request>
  <foreach>
    <set-variable variableName="item" value="#[payload]"/>
    <set-variable variableName="key" value="#[payload.sku ++ ':' ++ write(payload, 'application/json')]"/>
    <os:contains key="#[vars.key]" objectStore="sentStore" target="alreadySent"/>
    <choice>
      <when expression="#[not (vars.alreadySent default false)]">
        <try>
          <http:request config-ref="Hub_Request_Config" method="POST" url="@{merch.hub.url}/items" doc:name="Send the item">
            <http:body><![CDATA[#[output application/json --- vars.item]]]></http:body>
            ${HUB}
          </http:request>
          <os:store key="#[vars.key]" objectStore="sentStore">
            <os:value>#[true]</os:value>
          </os:store>
          <error-handler>
            <on-error-continue type="HTTP:BAD_REQUEST">
              <logger level="ERROR" message="#['Merchandise Hub refused item ' ++ vars.item.sku ++ ': ' ++ error.description]"/>
            </on-error-continue>
            <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
              <logger level="WARN" message="#['Merchandise Hub does not answer, item ' ++ vars.item.sku ++ ' goes with the next run']"/>
            </on-error-continue>
          </error-handler>
        </try>
      </when>
    </choice>
  </foreach>
</flow>`)

const masterTest = (name, post, times) => `  <munit:test name="${name}">
    <munit:behavior>
      <munit-tools:mock-when processor="http:request">
        <munit-tools:with-attributes>
          <munit-tools:with-attribute attributeName="method" whereValue="GET"/>
        </munit-tools:with-attributes>
        <munit-tools:then-return>
          <munit-tools:payload value="#[[{ sku: 'H-100', name: 'Oat Milk' }]]"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>
      <munit-tools:mock-when processor="http:request">
        <munit-tools:with-attributes>
          <munit-tools:with-attribute attributeName="method" whereValue="POST"/>
        </munit-tools:with-attributes>
        <munit-tools:then-return>
          ${post}
        </munit-tools:then-return>
      </munit-tools:mock-when>
    </munit:behavior>
    <munit:execution>
      <flow-ref name="${MASTER_FLOW}"/>
    </munit:execution>
    <munit:validation>
      <munit-tools:verify-call processor="os:store" times="${times}"/>
    </munit:validation>
  </munit:test>`

const suite = (app, tests) => `<?xml version="1.0" encoding="UTF-8"?>
<mule xmlns="http://www.mulesoft.org/schema/mule/core"
      xmlns:munit="http://www.mulesoft.org/schema/mule/munit"
      xmlns:munit-tools="http://www.mulesoft.org/schema/mule/munit-tools">

  <munit:config name="${app}-test-suite.xml"/>

${tests.join('\n\n')}

</mule>
`

const MASTER_SUITE = suite(MASTER_APP, [
  masterTest('new-item-is-sent-and-remembered', '<munit-tools:payload value="#[{ accepted: 1 }]"/>', 1),
  masterTest('refused-item-is-not-marked-as-sent', '<munit-tools:error typeId="HTTP:BAD_REQUEST" description="no supplier"/>', 0),
])

const MASTER_BRIEF = `${MASTER_APP} sends the master data of the items to Merchandise Hub. Every minute it reads the products from products-sys-api and sends each item that is new or changed.

Build it so:
1. Global Elements: a Configuration properties file config.yaml, and two HTTP Request configurations (Hub_Request_Config and System_Request_Config).
2. ${MASTER_FLOW}: keep the Scheduler. GET \${products.url}/products with the headers client_id (property process.client.id) and client_secret (protected property process.client.secret).
3. For Each item: Object Store Contains asks whether this exact version of the item went already. If not, a Try scope sends it: POST \${merch.hub.url}/items with client_id (merch.client.id) and client_secret (secure::merch.client.secret), and only after that Object Store Store remembers it.
4. In the Try scope: HTTP:BAD_REQUEST (the hub refuses the item) is logged and the other items go on. HTTP:CONNECTIVITY is logged too, and the item goes with the next run, because it was not stored.
5. MUnit suite src/test/munit/${MASTER_APP}-test-suite.xml (New file in the Package Explorer): one test where the hub takes the item and os:store is called once, one where the mock of the POST returns HTTP:BAD_REQUEST and os:store is called 0 times.

Then Project, Team, Commit and Push.`

const MASTER_CHECKS = [
  chk('Global elements', 'The properties of the app are read from config.yaml', { has: '<configuration-properties file="config\\.yaml"' }),
  chk('Global elements', 'No secret and no address of an environment is in config.yaml', { in: 'config.yaml', has: 'timeout', not: 'secret:|password:|cloudhub|brightmart\\.lab' }),
  chk(`The flow ${MASTER_FLOW}`, 'A GET reads the products from the property products.url', { flow: MASTER_FLOW, has: `${tag('http:request', { method: 'GET', url: `${P('products.url')}/products` })}` }),
  chk(`The flow ${MASTER_FLOW}`, 'The system call sends the protected property process.client.secret', { flow: MASTER_FLOW, has: "p\\('secure::process\\.client\\.secret'\\)" }),
  chk(`The flow ${MASTER_FLOW}`, 'A For Each asks the Object Store whether the item was sent already', { flow: MASTER_FLOW, has: '<foreach.*<os:contains' }),
  chk(`The flow ${MASTER_FLOW}`, 'A POST sends the item to the property merch.hub.url', { flow: MASTER_FLOW, has: `${tag('http:request', { method: 'POST', url: `${P('merch.hub.url')}/items` })}` }),
  chk(`The flow ${MASTER_FLOW}`, 'The hub call sends the protected property merch.client.secret', { flow: MASTER_FLOW, has: "p\\('secure::merch\\.client\\.secret'\\)" }),
  chk('Failure scenarios', 'The item is stored only after the POST succeeded (Object Store Store after the request, inside the Try)', { flow: MASTER_FLOW, has: '<try>.*method="POST".*<os:store.*<error-handler>' }),
  chk('Failure scenarios', 'An item the hub refuses (HTTP:BAD_REQUEST) is logged and does not stop the others', { flow: MASTER_FLOW, has: '<on-error-continue[^>]*type="HTTP:BAD_REQUEST".*<logger' }),
  chk('Failure scenarios', 'A hub that does not answer (HTTP:CONNECTIVITY) is logged and the item waits', { flow: MASTER_FLOW, has: '<on-error-continue[^>]*type="[^"]*HTTP:CONNECTIVITY[^"]*".*<logger' }),
  chk('MUnit', 'A test checks that a new item is stored once', { in: 'src/test/munit', has: '<munit-tools:verify-call processor="os:store" times="1"' }),
  chk('MUnit', 'A test mocks a refusal of the hub and checks that nothing is stored', { in: 'src/test/munit', has: 'typeId="HTTP:BAD_REQUEST".*<munit-tools:verify-call processor="os:store" times="0"' }),
]

// ---------- 2. sales and stock files ----------
const SALES_FLOW = 'merch-sales-inventory-flow'
const SALES_START = x(`<flow name="${SALES_FLOW}">
  <scheduler>
    <scheduling-strategy><cron expression="0 30 1 * * ?" timeZone="UTC"/></scheduling-strategy>
  </scheduler>
  <logger level="INFO" message="Nightly sales and stock"/>
</flow>`)
const CSV = (what) => `<ee:transform doc:name="${what} to CSV">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/csv
---
payload]]></ee:set-payload></ee:message>
  </ee:transform>`
const SALES_GLOBAL = globalOf(`

<sftp:config name="Merch_SFTP">
  <sftp:connection host="@{sftp.host}" username="@{sftp.user}" password="@{secure::sftp.password}"/>
</sftp:config>`)
const SALES_FIXED = x(`<os:object-store name="watermarkStore" persistent="true"/>

<flow name="${SALES_FLOW}">
  <scheduler>
    <scheduling-strategy><cron expression="0 30 1 * * ?" timeZone="UTC"/></scheduling-strategy>
  </scheduler>
  <os:retrieve key="salesSentUntil" objectStore="watermarkStore" target="since">
    <os:default-value>1970-01-01T00:00:00Z</os:default-value>
  </os:retrieve>
  <set-variable variableName="until" value="#[now()]"/>
  <set-variable variableName="stamp" value="#[now() as String {format: 'yyyyMMddHHmmss'}]"/>
  <try>
    <http:request config-ref="System_Request_Config" method="GET" url="@{orders.url}/orders" doc:name="Read the sales">
      ${SYS}
      <http:query-params><![CDATA[#[{ placedAfter: vars.since }]]]></http:query-params>
    </http:request>
    ${CSV('Sales')}
    <sftp:write config-ref="Merch_SFTP" path="#['@{merch.folder}/sales_' ++ vars.stamp ++ '.csv']" mode="CREATE_NEW"/>
    <os:store key="salesSentUntil" objectStore="watermarkStore">
      <os:value>#[vars.until]</os:value>
    </os:store>
    <http:request config-ref="System_Request_Config" method="GET" url="@{inventory.url}/inventory" doc:name="Read the stock">
      ${SYS}
    </http:request>
    ${CSV('Stock')}
    <sftp:write config-ref="Merch_SFTP" path="#['@{merch.folder}/stock_' ++ vars.stamp ++ '.csv']" mode="OVERWRITE"/>
    <error-handler>
      <on-error-continue type="SFTP:CONNECTIVITY">
        <logger level="ERROR" message="#['SFTP does not answer, the next run sends the sales since ' ++ vars.since]"/>
      </on-error-continue>
      <on-error-continue type="HTTP:CONNECTIVITY, HTTP:TIMEOUT">
        <logger level="ERROR" message="#['A system API does not answer, the next run sends the sales since ' ++ vars.since]"/>
      </on-error-continue>
    </error-handler>
  </try>
</flow>`)

const SALES_BRIEF = `${SALES_APP} runs every night at 01:30 and puts two CSV files on SFTP in the folder of the property merch.folder: the sales since the last file, and the stock of today. Merchandise Hub picks them up.

Build it so:
1. Global Elements: config.yaml, the HTTP Request configuration System_Request_Config and an SFTP configuration Merch_SFTP with host \${sftp.host}, user \${sftp.user} and password \${secure::sftp.password}.
2. ${SALES_FLOW}: keep the Scheduler (cron 0 30 1 * * ?, UTC). Object Store Retrieve reads the watermark (up to when the sales went), with a default value for the first run.
3. GET \${orders.url}/orders (query parameter placedAfter = the watermark) with the process client headers, a Transform Message to CSV, SFTP Write sales_<date time>.csv with the write mode CREATE_NEW, so a file is never overwritten.
4. Only after that write, Object Store Store saves the new watermark. A failed run sends the same sales again, and a good run never sends them twice.
5. GET \${inventory.url}/inventory, Transform to CSV, SFTP Write stock_<date time>.csv.
6. All of it inside a Try with On Error Continue for SFTP:CONNECTIVITY that logs.

Then Project, Team, Commit and Push.`

const SALES_CHECKS = [
  chk('Global elements', 'The SFTP configuration reads the host and the user from properties', { has: `<sftp:config name="Merch_SFTP">\\s*<sftp:connection(?=[^>]*host="${P('sftp.host')}")(?=[^>]*username="${P('sftp.user')}")` }),
  chk('Global elements', 'The SFTP password is the protected property sftp.password', { has: `<sftp:connection[^>]*password="${S('sftp.password')}"` }),
  chk('Global elements', 'No password and no server name is typed in the project', { in: 'global.xml', has: '<sftp:config', not: 'sftp\\.brightmart|sftp-prd|password="(?!\\$\\{secure::)' }),
  chk(`The flow ${SALES_FLOW}`, 'The Scheduler stays at 01:30 UTC and the Object Store is read right after it', { flow: SALES_FLOW, has: '<cron expression="0 30 1 \\* \\* \\?" timeZone="UTC".*</scheduler>.*<os:retrieve' }),
  chk(`The flow ${SALES_FLOW}`, 'The watermark is read from the Object Store, with a default value', { flow: SALES_FLOW, has: '<os:retrieve.*<os:default-value>' }),
  chk(`The flow ${SALES_FLOW}`, 'The sales are read from orders.url and written as CSV to the folder merch.folder', { flow: SALES_FLOW, has: `url="${P('orders.url')}/orders".*output application/csv.*<sftp:write[^>]*path="[^"]*${P('merch.folder')}/sales_` }),
  chk(`The flow ${SALES_FLOW}`, 'The stock is read from inventory.url and written as a CSV file', { flow: SALES_FLOW, has: `url="${P('inventory.url')}/inventory".*<sftp:write[^>]*path="[^"]*${P('merch.folder')}/stock_` }),
  chk('Failure scenarios', 'A sales file is never overwritten (mode CREATE_NEW)', { flow: SALES_FLOW, has: '<sftp:write[^>]*sales_[^>]*mode="CREATE_NEW"' }),
  chk('Failure scenarios', 'The watermark is saved only after the sales file was written', { flow: SALES_FLOW, has: '<sftp:write[^>]*sales_.*<os:store[^>]*key="salesSentUntil"' }),
  chk('Failure scenarios', 'An SFTP server that does not answer (SFTP:CONNECTIVITY) is logged', { flow: SALES_FLOW, has: '<on-error-continue[^>]*type="SFTP:CONNECTIVITY".*<logger' }),
]

// ---------- 3. approved proposals ----------
const ORDER_FLOW = 'merch-orders-flow'
const ORDER_START = x(`<flow name="${ORDER_FLOW}">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>
  </scheduler>
  <logger level="INFO" message="Approved proposals"/>
</flow>`)
const ORDER_FIXED = x(`<os:object-store name="orderedStore" persistent="true"/>

<flow name="${ORDER_FLOW}">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>
  </scheduler>
  <http:request config-ref="Hub_Request_Config" method="GET" url="@{merch.hub.url}/proposals" doc:name="Read approved proposals">
    ${HUB}
    <http:query-params><![CDATA[#[{ status: 'approved' }]]]></http:query-params>
  </http:request>
  <foreach>
    <set-variable variableName="proposal" value="#[payload]"/>
    <os:contains key="#[vars.proposal.id]" objectStore="orderedStore"/>
    <choice>
      <when expression="#[not payload]">
        <try>
          <until-successful maxRetries="3" millisBetweenRetries="@{merch.retry.interval}">
            <http:request config-ref="System_Request_Config" method="POST" url="@{purchasing.url}/purchase-orders" doc:name="Create the purchase order">
              <http:body><![CDATA[#[output application/json --- { reference: vars.proposal.id, supplier: vars.proposal.supplier, sku: vars.proposal.sku, qty: vars.proposal.qty }]]]></http:body>
              ${SYS}
            </http:request>
          </until-successful>
          <os:store key="#[vars.proposal.id]" objectStore="orderedStore">
            <os:value>#[true]</os:value>
          </os:store>
          <error-handler>
            <on-error-continue type="MULE:RETRY_EXHAUSTED">
              <logger level="ERROR" message="#['Proposal ' ++ vars.proposal.id ++ ' not ordered yet, it stays approved and goes again: ' ++ error.description]"/>
            </on-error-continue>
          </error-handler>
        </try>
      </when>
    </choice>
  </foreach>
</flow>`)

const orderTest = (name, known, times) => `  <munit:test name="${name}">
    <munit:behavior>
      <munit-tools:mock-when processor="http:request">
        <munit-tools:with-attributes>
          <munit-tools:with-attribute attributeName="method" whereValue="GET"/>
        </munit-tools:with-attributes>
        <munit-tools:then-return>
          <munit-tools:payload value="#[[{ id: 'PR-0001', sku: 'H-200', qty: 24, supplier: '300100' }]]"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>
      <munit-tools:mock-when processor="http:request">
        <munit-tools:with-attributes>
          <munit-tools:with-attribute attributeName="method" whereValue="POST"/>
        </munit-tools:with-attributes>
        <munit-tools:then-return>
          <munit-tools:payload value="#[{ po: '4500000101' }]"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>${known ? `
      <munit-tools:mock-when processor="os:contains">
        <munit-tools:then-return>
          <munit-tools:payload value="#[true]"/>
        </munit-tools:then-return>
      </munit-tools:mock-when>` : ''}
    </munit:behavior>
    <munit:execution>
      <flow-ref name="${ORDER_FLOW}"/>
    </munit:execution>
    <munit:validation>
      <munit-tools:verify-call processor="os:store" times="${times}"/>
    </munit:validation>
  </munit:test>`

const ORDER_SUITE = suite(ORDERS_APP, [orderTest('approved-proposal-is-ordered-once', false, 1), orderTest('an-ordered-proposal-is-not-ordered-again', true, 0)])

const ORDER_BRIEF = `${ORDERS_APP} takes the order proposals a planner approved in Merchandise Hub and creates one purchase order for each, through purchase-orders-sys-api, which writes it into SAP.

Build it so:
1. Global Elements: config.yaml and the two HTTP Request configurations.
2. ${ORDER_FLOW}: keep the Scheduler. GET \${merch.hub.url}/proposals with the query parameter status=approved and the hub headers.
3. For Each proposal: Object Store Contains by the proposal ID (the idempotency key). If it is new: POST \${purchasing.url}/purchase-orders with the ID as reference, inside Until Successful (3 retries, \${merch.retry.interval} between them), then Object Store Store the ID.
4. On Error Continue for MULE:RETRY_EXHAUSTED: log it. The proposal stays approved, is not stored, and goes with a later run.
5. MUnit suite src/test/munit/${ORDERS_APP}-test-suite.xml: one test where an approved proposal is ordered and os:store is called once, one where os:contains is mocked to answer true (the proposal was ordered before) and os:store is called 0 times.

Then Project, Team, Commit and Push.`

const ORDER_CHECKS = [
  chk('Global elements', 'The properties of the app are read from config.yaml', { has: '<configuration-properties file="config\\.yaml"' }),
  chk(`The flow ${ORDER_FLOW}`, 'A GET reads the approved proposals from merch.hub.url', { flow: ORDER_FLOW, has: `${tag('http:request', { method: 'GET', url: `${P('merch.hub.url')}/proposals` })}.*status: 'approved'` }),
  chk(`The flow ${ORDER_FLOW}`, 'The hub call sends the protected property merch.client.secret', { flow: ORDER_FLOW, has: "p\\('secure::merch\\.client\\.secret'\\)" }),
  chk(`The flow ${ORDER_FLOW}`, 'A POST creates the purchase order at purchasing.url with the proposal ID as reference', { flow: ORDER_FLOW, has: `url="${P('purchasing.url')}/purchase-orders".*reference: vars\\.proposal\\.id` }),
  chk(`The flow ${ORDER_FLOW}`, 'The system call sends the protected property process.client.secret', { flow: ORDER_FLOW, has: "p\\('secure::process\\.client\\.secret'\\)" }),
  chk('Failure scenarios', 'A proposal already ordered is skipped (Object Store Contains by the proposal ID, then a Choice)', { flow: ORDER_FLOW, has: '<os:contains[^>]*vars\\.proposal\\.id.*<choice>' }),
  chk('Failure scenarios', 'The create is retried with Until Successful and the interval property', { flow: ORDER_FLOW, has: `<until-successful[^>]*millisBetweenRetries="${P('merch.retry.interval')}"` }),
  chk('Failure scenarios', 'The ID is stored only after the purchase order was created', { flow: ORDER_FLOW, has: '</until-successful>.*<os:store' }),
  chk('Failure scenarios', 'Retries that are used up (MULE:RETRY_EXHAUSTED) are logged', { flow: ORDER_FLOW, has: '<on-error-continue[^>]*type="MULE:RETRY_EXHAUSTED".*<logger' }),
  chk('MUnit', 'A test checks that an approved proposal is stored once', { in: 'src/test/munit', has: '<munit-tools:verify-call processor="os:store" times="1"' }),
  chk('MUnit', 'A test mocks an already ordered proposal and checks that nothing is stored', { in: 'src/test/munit', has: 'processor="os:contains".*<munit-tools:verify-call processor="os:store" times="0"' }),
]

const projectWith = (app, start) => projectOf({ name: app, pkg: app, files: { [MAIN(app)]: start, [GLOBAL]: x(''), [YAML]: 'http:\n  port: "8081"\n' } })
const task = (title, brief, checks, app, global, fixed, test) => taskOf({
  title,
  brief,
  checks,
  fixedFiles: { [GLOBAL]: global, [MAIN(app)]: fixed, [YAML]: CONFIG, ...(test && { [SUITE(app)]: test }) },
  doneText: 'The app is built. The task is done.',
  countText: 'conditions met',
})

// in the order of the lab: Studio opens the first project whose task is still open
export const PROJECTS = [
  { app: MASTER_APP, project: projectWith(MASTER_APP, MASTER_START), task: task('Items to Merchandise Hub', MASTER_BRIEF, MASTER_CHECKS, MASTER_APP, globalOf(), MASTER_FIXED, MASTER_SUITE) },
  { app: SALES_APP, project: projectWith(SALES_APP, SALES_START), task: task('Sales and stock files', SALES_BRIEF, SALES_CHECKS, SALES_APP, SALES_GLOBAL, SALES_FIXED) },
  { app: ORDERS_APP, project: projectWith(ORDERS_APP, ORDER_START), task: task('Approved proposals to purchase orders', ORDER_BRIEF, ORDER_CHECKS, ORDERS_APP, globalOf(), ORDER_FIXED, ORDER_SUITE) },
]
