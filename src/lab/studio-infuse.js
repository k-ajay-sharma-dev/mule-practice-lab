// Anypoint Studio inside the guided labs that build an API: after the specification is in Exchange, the learner imports it
// into Studio, builds the flow from the Task tab, adds API Autodiscovery and commits. The step goes into the lab without
// moving any other step: its answers keep the right questions. The lab's own deploy steps still run the prepared package of
// the lab, which the Studio project stands for (state.studioPkgs).
import { commitStudio } from './github.js'
import { importSpec, setStudio } from './platform.js'

const ERR = (status, message) => `<error-handler>
    <on-error-continue>
      <logger level="ERROR" message="#[error.description]"/>
      <set-variable variableName="httpStatus" value="${status}"/>
      <ee:transform>
        <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ message: "${message}" }]]></ee:set-payload></ee:message>
      </ee:transform>
    </on-error-continue>
  </error-handler>`

const requestCfg = (name, prop) => `<http:request-config name="${name}">\n  <http:request-connection url="\${${prop}}"/>\n</http:request-config>`
const request = (cfg, path, prefix, indent = '  ') =>
  `${indent}<http:request config-ref="${cfg}" method="GET" path="${path}">\n${indent}  <http:headers>#[{ 'client_id': p('${prefix}.client_id'), 'client_secret': p('secure::${prefix}.client_secret') }]</http:headers>\n${indent}</http:request>`

// a System API over SQL Server: the select of one customer
const customersSapi = `<db:config name="Database_Config">
  <db:mssql-connection host="\${db.host}" user="\${db.user}" password="\${secure::db.password}"/>
</db:config>

<flow name="get:\\customers\\(customerId):customers-system-api-config">
  <logger level="INFO" message="Reading one customer"/>
  <db:select config-ref="Database_Config"><db:sql>SELECT * FROM customers WHERE id = :id</db:sql><db:input-parameters>#[{ id: attributes.uriParams.customerId }]</db:input-parameters></db:select>
  <ee:transform doc:name="The row as the contract">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload[0]]]></ee:set-payload></ee:message>
  </ee:transform>
  ${ERR(503, 'The customer database does not answer')}
</flow>`

// the version 2 of it: the field is contactEmail
const customersSapiV2 = customersSapi.replace('payload[0]', '{ customerId: payload[0].id, name: payload[0].name, contactEmail: payload[0].email }')

// the minor version: the optional field phone is added, every field of today stays
const customersSapiPhone = customersSapi.replace('payload[0]', '{ customerId: payload[0].id, name: payload[0].name, email: payload[0].email, phone: payload[0].phone }')

// the Inventory System API over PostgreSQL, version 2: the field is onHand
const inventorySapiV2 = `<db:config name="Inventory_Config">
  <db:generic-connection url="jdbc:postgresql://\${db.host}:5432/stock" user="\${db.user}" password="\${secure::db.password}"/>
</db:config>

<flow name="get:\\stock\\(sku):inventory-system-api-config">
  <logger level="INFO" message="Reading the stock of one product"/>
  <db:select config-ref="Inventory_Config"><db:sql>SELECT sku, available, warehouse FROM stock WHERE sku = :sku</db:sql><db:input-parameters>#[{ sku: attributes.uriParams.sku }]</db:input-parameters></db:select>
  <ee:transform doc:name="available is onHand in v2">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ sku: payload[0].sku, onHand: payload[0].available, warehouse: payload[0].warehouse }]]></ee:set-payload></ee:message>
  </ee:transform>
  ${ERR(503, 'The stock database does not answer')}
</flow>`

// the Process API: three System APIs and a join
const orderFulfilmentPapi = `${requestCfg('Customers_Config', 'customers.url')}
${requestCfg('Orders_Config', 'orders.url')}
${requestCfg('Inventory_Config', 'inventory.url')}

<flow name="order-fulfilment-process-api-flow">
  <logger level="INFO" message="Start of the order status"/>
  <set-variable variableName="correlationId" value="#[correlationId]"/>
${request('Orders_Config', '/orders', 'sapi')}
${request('Customers_Config', '/customers', 'sapi')}
${request('Inventory_Config', '/stock', 'sapi')}
  <ee:transform doc:name="Join the three answers">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ order: payload }]]></ee:set-payload></ee:message>
  </ee:transform>
  ${ERR(502, 'A System API did not answer')}
</flow>`

// the partner Experience API: the quota and the scope are policies, the flow shapes the answer for the partner
const partnerEapi = `${requestCfg('Process_Config', 'process.url')}

<flow name="partner-orders-experience-api-flow">
  <logger level="INFO" message="Partner request"/>
  <set-variable variableName="partnerId" value="#[attributes.headers.'x-partner-id' default 'unknown']"/>
${request('Process_Config', '/fulfilments', 'papi')}
  <ee:transform doc:name="The shape for the partner">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ orderId: payload.order.orderId, status: payload.order.status, customer: payload.customer.name, stock: payload.stock }]]></ee:set-payload></ee:message>
  </ee:transform>
  ${ERR(502, 'The Process API did not answer')}
</flow>`

// one entry for each lab: where the step goes (after the step with this title), the asset in Exchange, the package that the
// Studio project stands for, and the Mule XML of the team
export const STUDIO_INFUSE = {
  'p-led-system': { after: 'Publish it', name: 'Customers System API', assetId: 'customers-system-api', pkg: 'customers-sapi', xml: customersSapi },
  'p-led-process': { after: 'Approve the Orders contract', name: 'Order Fulfilment Process API', assetId: 'order-fulfilment-process-api', pkg: 'order-fulfilment-papi', xml: orderFulfilmentPapi },
  'p-led-experience': { after: 'Give it a contract on the Process API', name: 'Partner Orders Experience API', assetId: 'partner-orders-experience-api', pkg: 'partner-orders-eapi', xml: partnerEapi },
  'p-ver-minor-in-place': { after: 'Publish 1.1.0', name: 'Customers System API', assetId: 'customers-system-api', pkg: 'customers-sapi-phone-1-1', xml: customersSapiPhone },
  'p-ver-side-by-side': { after: 'Create an API instance for v2', name: 'Inventory System API', assetId: 'inventory-system-api', pkg: 'inventory-sapi-v2-onhand', xml: inventorySapiV2 },
  'p-fail-led-breaking-change': { after: 'Publish the change as 2.0.0', name: 'Customers System API', assetId: 'customers-system-api', pkg: 'customers-sapi-v2', xml: customersSapiV2 },
}

const stepOf = ({ name, assetId }) => ({
  title: 'Import the specification into Studio and build the flow',
  how: `Anypoint Studio (Lab tools), File, Import, Anypoint Platform, API specification from Exchange, ${name}. APIkit makes one flow per method. Open the Task tab: it lists the components of the flow of this API. Build it with the connector configurations they need, and set each one from the contract. Every address, user and secret in the code is a property. Then Global Elements, Create API Autodiscovery: API ID \${api.id}, Flow Name ${assetId}-main. Then Commit and push: the project goes to its repository and the pipeline builds the jar.`,
  done: (s) => {
    const p = s.studio.find((x) => x.assetId === assetId)
    return Boolean(p?.jar && p.taskDone && p.autodiscovery?.apiId === '${api.id}' && p.autodiscovery.flowRef === `${assetId}-main`)
  },
})

// the steps of a lab with one more after the step titled `after`; the questions keep their answers, as every index from the
// new step on moves one place
export function insertStep(lab, after, step) {
  const at = lab.steps.findIndex((x) => x.title === after)
  if (at < 0) throw new Error(`${lab.id}: no step titled "${after}" to put the Studio step after`)
  const pos = at + 1
  const steps = [...lab.steps.slice(0, pos), step, ...lab.steps.slice(pos)]
  const answers = lab.answers && Object.fromEntries(Object.entries(lab.answers).map(([i, v]) => [Number(i) >= pos ? Number(i) + 1 : Number(i), v]))
  return { steps, answers }
}

export function infuseStudio(lab) {
  const cfg = STUDIO_INFUSE[lab.id]
  if (!cfg) return lab
  const { steps, answers } = insertStep(lab, cfg.after, stepOf(cfg))
  return {
    ...lab,
    steps,
    ...(answers && { answers }),
    start() {
      const s = lab.start()
      s.studioPkgs = { ...s.studioPkgs, [cfg.assetId]: cfg.pkg }
      s.studioTasks = { ...s.studioTasks, [cfg.assetId]: { xml: cfg.xml } }
      return s
    },
    solve(start) {
      let s = importSpec(lab.solve(start), cfg.assetId)
      s = setStudio(s, cfg.assetId, { autodiscovery: { apiId: '${api.id}', flowRef: `${cfg.assetId}-main` }, taskDone: true })
      return commitStudio(s, cfg.assetId)
    },
  }
}
