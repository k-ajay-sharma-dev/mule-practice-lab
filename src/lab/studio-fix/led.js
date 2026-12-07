// Studio fix tasks of the labs of the API-led project. See studio-fix.js for the shape of an entry.
// Every entry is a small project: the main file, global.xml, common.xml and config.yaml (built by upgrade in failures.js).
import { upgrade } from './failures.js'

const SLOW_BROKEN = `<flow name="get-order-status-flow">
  <http:listener config-ref="Papi_Listener_Config" path="/orders/{orderId}/status"/>
  <logger level="INFO" message="#['Status of order $(attributes.uriParams.orderId)']"/>
  <http:request config-ref="Orders_Sapi_Config" method="GET" path="#['/orders/' ++ attributes.uriParams.orderId]"/>
  <set-variable variableName="order" value="#[payload]"/>
  <http:request config-ref="Customers_Sapi_Config" method="GET" path="#['/customers/' ++ vars.order.customerId]"/>
  <set-variable variableName="customer" value="#[payload]"/>
  <http:request config-ref="Inventory_Sapi_Config" method="GET" path="#['/stock/' ++ vars.order.sku]" responseTimeout="10000"/>
  <set-variable variableName="stock" value="#[payload]"/>
  <ee:transform doc:name="Build the order status">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  orderId: vars.order.id,
  status: vars.order.status,
  customerName: vars.customer.name,
  inStock: vars.stock.available > 0
}]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

const SLOW_FIXED = SLOW_BROKEN.replace(
  `  <http:request config-ref="Inventory_Sapi_Config" method="GET" path="#['/stock/' ++ vars.order.sku]" responseTimeout="10000"/>
  <set-variable variableName="stock" value="#[payload]"/>`,
  `  <try>
    <http:request config-ref="Inventory_Sapi_Config" method="GET" path="#['/stock/' ++ vars.order.sku]" responseTimeout="2000"/>
    <set-variable variableName="stock" value="#[payload]"/>
    <error-handler>
      <on-error-continue type="HTTP:TIMEOUT, HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE">
        <logger level="WARN" message="Inventory did not answer, the status goes out without the stock"/>
        <set-variable variableName="stock" value="#[{available: null}]"/>
      </on-error-continue>
    </error-handler>
  </try>`,
).replace('inStock: vars.stock.available > 0', 'inStock: if (vars.stock.available == null) "unknown" else vars.stock.available > 0')

const QUEUE_BROKEN = `<anypoint-mq:config name="MQ_Config">
  <anypoint-mq:connection url="\${mq.url}" clientId="\${mq.client_id}" clientSecret="\${mq.client_secret}"/>
</anypoint-mq:config>

<flow name="order-events-consumer-flow">
  <anypoint-mq:subscriber config-ref="MQ_Config" destination="order-events" acknowledgementMode="AUTO"/>
  <logger level="INFO" message="#['Event for order $(payload.orderId)']"/>
  <ee:transform doc:name="Event to shipment row">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ orderId: payload.orderId, sku: payload.sku, quantity: payload.quantity }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:insert config-ref="Warehouse_DB_Config">
    <db:sql>INSERT INTO shipments (order_id, sku, quantity) VALUES (:orderId, :sku, :quantity)</db:sql>
    <db:input-parameters>#[payload]</db:input-parameters>
  </db:insert>
</flow>`

const QUEUE_FIXED = QUEUE_BROKEN.replace(
  '<flow name="order-events-consumer-flow">',
  `<os:object-store name="Processed_Events_Store" persistent="true" entryTtl="1" entryTtlUnit="DAYS"/>

<flow name="order-events-consumer-flow">`,
).replace(
  '  </db:insert>\n</flow>',
  `  </db:insert>
  <error-handler>
    <on-error-continue type="MULE:DUPLICATE_MESSAGE">
      <logger level="WARN" message="This event was handled before, nothing is written"/>
    </on-error-continue>
  </error-handler>
</flow>`,
).replace(
  `  <logger level="INFO" message="#['Event for order $(payload.orderId)']"/>`,
  `  <idempotent-message-validator idExpression="#[payload.orderId ++ '-' ++ payload.sku]" objectStore="Processed_Events_Store"/>
  <logger level="INFO" message="#['Event for order $(payload.orderId)']"/>`,
)

const RAW = {
  'p-led-slow': {
    after: 'Read the two timeouts',
    app: 'order-fulfilment-papi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-fulfilment-papi is open, and the Task tab tells what the status flow must do when the stock is slow. Open the flow in Configuration XML and read each call it makes to the layer below. Find the one that waits too long and decide what the answer should hold when that call fails.',
    brief: 'The mobile app shows 504 for every order since the SFTP server behind inventory-sapi answers in 8 seconds. The stock is a detail of the order status, but today it takes the whole answer with it.\n\nChange `get-order-status-flow` so that the call for the stock waits less than the 5 seconds of the layer above, and so that a failed or late stock call no longer fails the status. The answer then says `unknown` for `inStock`. Leave the calls to orders and customers as they are: those two are needed.',
    xml: SLOW_BROKEN,
    fixed: SLOW_FIXED,
    checks: [
      { label: 'The stock call has a timeout shorter than 5 seconds', has: 'responseTimeout="(\\$\\{[^}]*\\}|[1-4]\\d{3})"' },
      { label: 'The long timeout of 10 seconds is gone', not: 'responseTimeout="(10000|[5-9]\\d{3})"' },
      { label: 'An error of the stock call is caught and the flow goes on', has: '<on-error-continue' },
      { label: 'The answer can say that the stock is unknown', has: 'unknown' },
      { label: 'The calls to orders and customers are still there', has: 'Orders_Sapi_Config.*Customers_Sapi_Config' },
    ],
  },
  'p-led-queue': {
    after: 'Say it once more',
    app: 'warehouse-consumer',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project warehouse-consumer is open, and the Task tab says what a second delivery of a message must do. Open the flow in Configuration XML and follow one event from the subscriber to the database. Think about what the second delivery of the same event does to the shipments table.',
    brief: 'The queue delivers each message at least once. With more replicas, and after a restart, warehouse-consumer sometimes gets the same order event twice, and the warehouse then ships twice.\n\nChange `order-events-consumer-flow` so that an event that was handled before changes nothing. An order is identified by `orderId`, and one order can have several SKUs. Keep the subscriber and the insert into `shipments`.',
    xml: QUEUE_BROKEN,
    fixed: QUEUE_FIXED,
    checks: [
      { label: 'A repeated event is recognised or written only once', has: 'idempotent-message-validator|ON CONFLICT|MERGE INTO|WHERE NOT EXISTS|<os:contains' },
      { label: 'The flow still reads the queue and writes the shipment', has: '<anypoint-mq:subscriber.*<db:(insert|update|execute-script)' },
      { label: 'The key of the event holds the order ID', has: '(valueExpression|idExpression|payload)[^<]*orderId|:orderId' },
    ],
  },
}

// ---- Run and Debug
const status = { http: { method: 'GET', path: '/orders/ORD-1001/status' } }
const event = { message: { kind: 'mq', destination: 'order-events', payload: { orderId: 'ORD-1001', sku: 'SKU-1001', quantity: 2 } } }
const second = { message: { kind: 'mq', destination: 'order-events', payload: { orderId: 'ORD-1001', sku: 'SKU-2001', quantity: 1 } } }
const run = (label, trigger, expect, c) => ({ label, ...(c && { case: c }), trigger, expect })
const stockApi = (more) => ({ method: 'GET', path: '/stock/{sku}', respond: { status: 200, body: { available: 4 } }, ...more })

const RUNS = {
  'p-led-slow': {
    scenario: {
      systems: {
        http: [
          { method: 'GET', path: '/orders/{id}', respond: { status: 200, body: { id: 'ORD-1001', status: 'PICKING', customerId: 'C-100', sku: 'SKU-1001' } } },
          { method: 'GET', path: '/customers/{id}', respond: { status: 200, body: { name: 'Dana Reyes' } } },
          stockApi(),
        ],
      },
    },
    cases: [
      { label: 'The stock API is slow (8 seconds)', patch: { systems: { http: [stockApi({ latencyMs: 8000 })] } } },
      { label: 'The stock API answers 503', patch: { systems: { http: [stockApi({ respond: { status: 503, body: {} } })] } } },
    ],
    requests: [{ label: 'Status of order ORD-1001', ...status }, { label: 'Status of another order', http: { method: 'GET', path: '/orders/ORD-1002/status' } }],
    runs: [
      run('The status with the stock', status, { status: 200, bodyHas: 'Dana Reyes.*"inStock":true' }),
      run('A slow stock call no longer fails the status', status, { status: 200, bodyHas: 'unknown', handled: 'HTTP:TIMEOUT' }, 'The stock API is slow (8 seconds)'),
      run('A failed stock call no longer fails the status', status, { status: 200, bodyHas: 'unknown', handled: 'HTTP:SERVICE_UNAVAILABLE' }, 'The stock API answers 503'),
    ],
  },
  'p-led-queue': {
    scenario: { systems: { db: { tables: { shipments: { rows: [] } } } } },
    cases: [{ label: 'The same event is delivered a second time', patch: { systems: { objectStore: { Processed_Events_Store: { 'ORD-1001-SKU-1001': true } } } } }],
    requests: [{ label: 'An order event', trigger: event }, { label: 'The second product of the same order', trigger: second }],
    runs: [
      run('A new event is handled', event, { logHas: 'Event for order ORD-1001' }),
      run('A repeat writes nothing', event, { logHas: 'handled before, nothing is written', handled: 'MULE:DUPLICATE_MESSAGE' }, 'The same event is delivered a second time'),
      run('Another SKU of the order is not a repeat', second, { logHas: 'Event for order ORD-1001' }, 'The same event is delivered a second time'),
    ],
  },
}

export const FIX = Object.fromEntries(Object.entries(RAW).map(([id, e]) => [id, upgrade({ ...e, ...RUNS[id] })]))
