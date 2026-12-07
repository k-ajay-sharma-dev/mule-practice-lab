// Studio fix tasks of a group of troubleshooting labs. See studio-fix.js for the shape of an entry.
// Every entry is a small project: the main file (the flow with the fault), global.xml, common.xml and config.yaml (see the end of this file).
import { wrapMule } from '../../studio/lab-task.js'
import { chk } from '../studio-project/kit.js'

// p-fail-duplicate-orders
const DUP_BROKEN = `<os:object-store name="Watermark_Store" persistent="false"/>

<flow name="order-sync-poll-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <os:retrieve key="watermark" objectStore="Watermark_Store">
    <os:default-value>#[p('watermark.initial')]</os:default-value>
  </os:retrieve>
  <set-variable variableName="watermark" value="#[payload]"/>
  <logger level="INFO" message="#['Reading orders after ' ++ vars.watermark]"/>
  <db:select config-ref="Orders_DB_Config">
    <db:sql>SELECT order_id, customer_id, total FROM orders WHERE order_id > :watermark ORDER BY order_id</db:sql>
    <db:input-parameters>#[{ watermark: vars.watermark }]</db:input-parameters>
  </db:select>
  <foreach>
    <http:request method="POST" config-ref="ERP_Config" path="/orders"/>
  </foreach>
  <os:store key="watermark" objectStore="Watermark_Store">
    <os:value>#[max(payload map $.order_id)]</os:value>
  </os:store>
  <logger level="INFO" message="Watermark saved"/>
</flow>`

const DUP_FIXED = `<os:object-store name="Watermark_Store" persistent="true"/>
<os:object-store name="Sent_Orders_Store" persistent="true" entryTtl="7" entryTtlUnit="DAYS"/>

<flow name="order-sync-poll-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="5" timeUnit="MINUTES"/></scheduling-strategy></scheduler>
  <os:retrieve key="watermark" objectStore="Watermark_Store">
    <os:default-value>#[p('watermark.initial')]</os:default-value>
  </os:retrieve>
  <set-variable variableName="watermark" value="#[payload]"/>
  <logger level="INFO" message="#['Reading orders after ' ++ vars.watermark]"/>
  <db:select config-ref="Orders_DB_Config">
    <db:sql>SELECT order_id, customer_id, total FROM orders WHERE order_id > :watermark ORDER BY order_id</db:sql>
    <db:input-parameters>#[{ watermark: vars.watermark }]</db:input-parameters>
  </db:select>
  <foreach>
    <try>
      <idempotent-message-validator idExpression="#[payload.order_id]" objectStore="Sent_Orders_Store"/>
      <http:request method="POST" config-ref="ERP_Config" path="/orders"/>
      <error-handler>
        <on-error-continue type="MULE:DUPLICATE_MESSAGE">
          <logger level="WARN" message="#['Order ' ++ payload.order_id ++ ' was sent before, skipped']"/>
        </on-error-continue>
      </error-handler>
    </try>
  </foreach>
  <os:store key="watermark" objectStore="Watermark_Store">
    <os:value>#[max(payload map $.order_id)]</os:value>
  </os:store>
  <logger level="INFO" message="Watermark saved"/>
</flow>`

// p-fail-db-pool
const POOL_BROKEN = `<db:config name="Orders_DB_Config">
  <db:mssql-connection host="sql02.brightmart.lab" port="1433" databaseName="Orders" user="mule_orders">
    <db:pooling-profile maxPoolSize="5" minPoolSize="1" maxWait="10" maxWaitUnit="SECONDS"/>
  </db:mssql-connection>
</db:config>

<flow name="orders-list-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders"/>
  <db:select config-ref="Orders_DB_Config">
    <db:sql>SELECT order_id, status, total FROM orders WHERE customer_id = :customerId</db:sql>
    <db:input-parameters>#[{ customerId: attributes.queryParams.customerId }]</db:input-parameters>
  </db:select>
  <ee:transform doc:name="Rows to JSON">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload map (row) -> { orderId: row.order_id, status: row.status, total: row.total }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

const POOL_FIXED = POOL_BROKEN.replace('maxPoolSize="5"', 'maxPoolSize="20"').replace(
  '<db:select config-ref="Orders_DB_Config">',
  '<db:select config-ref="Orders_DB_Config" queryTimeout="5" queryTimeoutUnit="SECONDS">',
)

// p-fail-retry-storm
const STORM_BROKEN = `<flow name="stock-update-flow">
  <anypoint-mq:subscriber config-ref="MQ_Config" destination="stock-updates" acknowledgementMode="AUTO"/>
  <logger level="INFO" message="#['Stock update for ' ++ payload.sku]"/>
  <until-successful maxRetries="50" millisBetweenRetries="0">
    <db:update config-ref="Warehouse_DB_Config">
      <db:sql>UPDATE stock SET qty = :qty WHERE sku = :sku</db:sql>
      <db:input-parameters>#[{ sku: payload.sku, qty: payload.qty }]</db:input-parameters>
    </db:update>
  </until-successful>
  <logger level="INFO" message="Stock written"/>
</flow>`

const STORM_FIXED = STORM_BROKEN.replace('maxRetries="50" millisBetweenRetries="0"', 'maxRetries="3" millisBetweenRetries="2000"')

// p-fail-mq-ack-timeout
const ACK_BROKEN = `<flow name="payment-capture-flow">
  <anypoint-mq:subscriber config-ref="MQ_Config" destination="payment-captures" acknowledgementMode="AUTO" acknowledgementTimeout="60" acknowledgementTimeoutUnit="SECONDS"/>
  <set-variable variableName="paymentId" value="#[payload.paymentId]"/>
  <logger level="INFO" message="#['Capturing payment ' ++ vars.paymentId]"/>
  <http:request method="POST" config-ref="Gateway_Config" path="/captures" responseTimeout="300000">
    <http:body>#[payload]</http:body>
  </http:request>
  <logger level="INFO" message="#['Payment ' ++ vars.paymentId ++ ' captured at the gateway']"/>
</flow>`

const ACK_FIXED = `<flow name="payment-capture-flow">
  <anypoint-mq:subscriber config-ref="MQ_Config" destination="payment-captures" acknowledgementMode="AUTO" acknowledgementTimeout="180" acknowledgementTimeoutUnit="SECONDS"/>
  <set-variable variableName="paymentId" value="#[payload.paymentId]"/>
  <try>
    <idempotent-message-validator idExpression="#[vars.paymentId]" objectStore="Captured_Payments_Store"/>
    <logger level="INFO" message="#['Capturing payment ' ++ vars.paymentId]"/>
    <http:request method="POST" config-ref="Gateway_Config" path="/captures" responseTimeout="120000">
      <http:body>#[payload]</http:body>
    </http:request>
    <logger level="INFO" message="#['Payment ' ++ vars.paymentId ++ ' captured at the gateway']"/>
    <error-handler>
      <on-error-continue type="MULE:DUPLICATE_MESSAGE">
        <logger level="WARN" message="#['Payment ' ++ vars.paymentId ++ ' was captured before, skipped']"/>
      </on-error-continue>
    </error-handler>
  </try>
</flow>`

// p-chain-file-to-queue
const STOCK_BROKEN = `<jms:config name="Stock_JMS_Config">
  <jms:active-mq-connection>
    <jms:factory-configuration brokerUrl="tcp://brightmart-amq:61616"/>
  </jms:active-mq-connection>
</jms:config>

<flow name="stock-update-flow">
  <jms:listener config-ref="Stock_JMS_Config" destination="STOCK.UPDATES" numberOfConsumers="1" ackMode="AUTO"/>
  <set-variable variableName="update" value="#[payload]"/>
  <os:retrieve key="#[vars.update.sku]" objectStore="Availability_Store">
    <os:default-value>#[{ fileDate: '1970-01-01' }]</os:default-value>
  </os:retrieve>
  <set-variable variableName="stored" value="#[payload]"/>
  <os:store key="#[vars.update.sku]" objectStore="Availability_Store">
    <os:value>#[{ available: vars.update.available, fileDate: vars.update.fileDate }]</os:value>
  </os:store>
  <logger level="INFO" message="#['Stock of ' ++ vars.update.sku ++ ' is ' ++ vars.update.available]"/>
</flow>`

const STOCK_FIXED = `<jms:config name="Stock_JMS_Config">
  <jms:active-mq-connection>
    <jms:factory-configuration brokerUrl="tcp://brightmart-amq:61616?jms.prefetchPolicy.queuePrefetch=1"/>
  </jms:active-mq-connection>
</jms:config>

<flow name="stock-update-flow">
  <jms:listener config-ref="Stock_JMS_Config" destination="STOCK.UPDATES" numberOfConsumers="4" ackMode="AUTO"/>
  <set-variable variableName="update" value="#[payload]"/>
  <os:retrieve key="#[vars.update.sku]" objectStore="Availability_Store">
    <os:default-value>#[{ fileDate: '1970-01-01' }]</os:default-value>
  </os:retrieve>
  <set-variable variableName="stored" value="#[payload]"/>
  <choice>
    <when expression="#[vars.update.fileDate > vars.stored.fileDate]">
      <os:store key="#[vars.update.sku]" objectStore="Availability_Store">
        <os:value>#[{ available: vars.update.available, fileDate: vars.update.fileDate }]</os:value>
      </os:store>
      <logger level="INFO" message="#['Stock of ' ++ vars.update.sku ++ ' is ' ++ vars.update.available]"/>
    </when>
    <otherwise>
      <logger level="INFO" message="#['Skipped an older update for ' ++ vars.update.sku]"/>
    </otherwise>
  </choice>
</flow>`

// p-chain-db-to-api
const PRICES_BROKEN = `<db:config name="Prices_DB_Config">
  <db:mssql-connection host="sql.brightmart.lab" port="1433" databaseName="BrightmartOrders" user="mule_reports">
    <db:pooling-profile maxPoolSize="5" maxWait="-1"/>
  </db:mssql-connection>
</db:config>

<flow name="get-price-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/prices/{sku}"/>
  <db:select config-ref="Prices_DB_Config">
    <db:sql>SELECT sku, price, currency FROM dbo.prices WHERE sku = :sku</db:sql>
    <db:input-parameters>#[{ sku: attributes.uriParams.sku }]</db:input-parameters>
  </db:select>
  <ee:transform doc:name="Row to price">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload[0] default {}]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

const PRICES_FIXED = PRICES_BROKEN.replace('maxWait="-1"', 'maxWait="3" maxWaitUnit="SECONDS"').replace(
  '<db:select config-ref="Prices_DB_Config">',
  '<db:select config-ref="Prices_DB_Config" queryTimeout="2" queryTimeoutUnit="SECONDS">',
)

// p-chain-mail-to-kafka
const ASN_BROKEN = `<email:imap-config name="ASN_Mailbox_Config">
  <email:imaps-connection host="mail.brightmart.lab" port="993" user="asn@brightmart.example"/>
</email:imap-config>

<kafka:producer-config name="Kafka_Producer_Config">
  <kafka:producer-plaintext-connection bootstrapServers="kafka-1.brightmart.lab:9092" acks="NONE"/>
</kafka:producer-config>

<flow name="asn-intake-flow">
  <email:listener-imap config-ref="ASN_Mailbox_Config" folder="INBOX">
    <scheduling-strategy><fixed-frequency frequency="1" timeUnit="MINUTES"/></scheduling-strategy>
  </email:listener-imap>
  <ee:transform doc:name="Mail to ASN event">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ asnId: (attributes.subject splitBy " ")[1], body: payload }]]></ee:set-payload></ee:message>
  </ee:transform>
  <kafka:publish config-ref="Kafka_Producer_Config" topic="inbound-asn.v1" key="#[payload.asnId]"/>
  <logger level="INFO" message="#['Published ' ++ payload.asnId]"/>
</flow>`

const ASN_FIXED = `<email:imap-config name="ASN_Mailbox_Config">
  <email:imaps-connection host="mail.brightmart.lab" port="993" user="asn@brightmart.example"/>
</email:imap-config>

<kafka:producer-config name="Kafka_Producer_Config">
  <kafka:producer-plaintext-connection bootstrapServers="kafka-1.brightmart.lab:9092" acks="ALL"/>
</kafka:producer-config>

<flow name="asn-intake-flow">
  <email:listener-imap config-ref="ASN_Mailbox_Config" folder="INBOX">
    <scheduling-strategy><fixed-frequency frequency="1" timeUnit="MINUTES"/></scheduling-strategy>
  </email:listener-imap>
  <set-variable variableName="mailId" value="#[attributes.id]"/>
  <ee:transform doc:name="Mail to ASN event">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ asnId: (attributes.subject splitBy " ")[1], body: payload }]]></ee:set-payload></ee:message>
  </ee:transform>
  <kafka:publish config-ref="Kafka_Producer_Config" topic="inbound-asn.v1" key="#[payload.asnId]"/>
  <email:mark-as-read config-ref="ASN_Mailbox_Config" emailId="#[vars.mailId]" folder="INBOX"/>
  <logger level="INFO" message="#['Published ' ++ payload.asnId]"/>
</flow>`

// p-fail-led-chatty-calls
const CHATTY_BROKEN = `<http:request-config name="Inventory_Config">
  <http:request-connection host="inventory-sapi.brightmart.internal" port="443" protocol="HTTPS"/>
</http:request-config>

<flow name="order-lines-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders/{orderId}/lines"/>
  <http:request method="GET" config-ref="Orders_Config" path="#['/orders/' ++ attributes.uriParams.orderId]"/>
  <set-variable variableName="lines" value="#[payload.lines]"/>
  <logger level="INFO" message="#['For Each over ' ++ sizeOf(vars.lines) ++ ' order lines']"/>
  <foreach collection="#[vars.lines]">
    <http:request method="GET" config-ref="Inventory_Config" path="/inventory">
      <http:query-params>#[{ sku: payload.sku }]</http:query-params>
    </http:request>
    <set-variable variableName="stocks" value="#[(vars.stocks default []) ++ payload]"/>
  </foreach>
  <ee:transform doc:name="Lines with stock">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
vars.lines map (line) -> line ++ { stock: (vars.stocks filter ($.sku == line.sku))[0].available }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

const CHATTY_FIXED = `<http:request-config name="Inventory_Config">
  <http:request-connection host="inventory-sapi.brightmart.internal" port="443" protocol="HTTPS"/>
</http:request-config>

<flow name="order-lines-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders/{orderId}/lines"/>
  <http:request method="GET" config-ref="Orders_Config" path="#['/orders/' ++ attributes.uriParams.orderId]"/>
  <set-variable variableName="lines" value="#[payload.lines]"/>
  <logger level="INFO" message="#['One stock call for ' ++ sizeOf(vars.lines) ++ ' order lines']"/>
  <http:request method="GET" config-ref="Inventory_Config" path="/inventory">
    <http:query-params>#[{ skus: (vars.lines map $.sku) joinBy "," }]</http:query-params>
  </http:request>
  <ee:transform doc:name="Lines with stock">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
vars.lines map (line) -> line ++ { stock: (payload filter ($.sku == line.sku))[0].available }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

// p-fail-led-lost-correlation
const CORR_BROKEN = `<http:request-config name="System_APIs_Config" sendCorrelationId="NEVER" responseTimeout="4000">
  <http:request-connection host="orders-sapi.brightmart.internal" port="443" protocol="HTTPS"/>
</http:request-config>

<flow name="order-status-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders/{orderId}/status"/>
  <logger level="INFO" message="#['Calling orders-sapi for ' ++ attributes.uriParams.orderId]"/>
  <http:request method="GET" config-ref="System_APIs_Config" path="#['/orders/' ++ attributes.uriParams.orderId]"/>
  <ee:transform doc:name="Order to status">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ orderId: payload.orderId, status: payload.status }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

const CORR_FIXED = CORR_BROKEN.replace(' sendCorrelationId="NEVER"', '')

// p-fail-led-pii-exposure
const PII_BROKEN = `<flow name="partner-order-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/partner-orders/{orderId}"/>
  <http:request method="GET" config-ref="Process_API_Config" path="#['/orders/' ++ attributes.uriParams.orderId ++ '/status']"/>
  <ee:transform doc:name="Shape for the partner">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
payload update {
  case c at .customer -> c - "phone"
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <logger level="INFO" message="Partner order answered"/>
</flow>`

const PII_FIXED = `<flow name="partner-order-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/partner-orders/{orderId}"/>
  <http:request method="GET" config-ref="Process_API_Config" path="#['/orders/' ++ attributes.uriParams.orderId ++ '/status']"/>
  <ee:transform doc:name="Shape for the partner">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  orderId: payload.orderId,
  status: payload.status,
  customer: { id: payload.customer.id, name: payload.customer.name },
  stock: payload.stock
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <logger level="INFO" message="Partner order answered"/>
</flow>`

// p-fail-led-stale-cache
const CACHE_BROKEN = `<ee:object-store-caching-strategy name="Customer_Cache" keyGenerationExpression="#['customer:' ++ vars.customerId]">
  <os:private-object-store entryTtl="24" entryTtlUnit="HOURS"/>
</ee:object-store-caching-strategy>

<flow name="order-customer-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders/{orderId}/customer"/>
  <set-variable variableName="customerId" value="#[attributes.queryParams.customerId]"/>
  <ee:cache cachingStrategy-ref="Customer_Cache">
    <http:request method="GET" config-ref="Customers_Config" path="#['/customers/' ++ vars.customerId]"/>
  </ee:cache>
  <logger level="INFO" message="#['Customer ' ++ vars.customerId ++ ' read']"/>
</flow>`

const CACHE_FIXED = `<ee:object-store-caching-strategy name="Customer_Cache" keyGenerationExpression="#['customer:' ++ vars.customerId]">
  <os:private-object-store entryTtl="10" entryTtlUnit="MINUTES"/>
</ee:object-store-caching-strategy>

<flow name="order-customer-flow">
  <http:listener config-ref="HTTP_Listener_Config" path="/orders/{orderId}/customer"/>
  <set-variable variableName="customerId" value="#[attributes.queryParams.customerId]"/>
  <ee:cache cachingStrategy-ref="Customer_Cache">
    <http:request method="GET" config-ref="Customers_Config" path="#['/customers/' ++ vars.customerId]"/>
  </ee:cache>
  <logger level="INFO" message="#['Customer ' ++ vars.customerId ++ ' read']"/>
</flow>

<flow name="customer-changed-flow">
  <anypoint-mq:subscriber config-ref="MQ_Config" destination="customer-changes"/>
  <set-variable variableName="customerId" value="#[payload.customerId]"/>
  <ee:invalidate-key cachingStrategy-ref="Customer_Cache" key="#['customer:' ++ vars.customerId]"/>
  <logger level="INFO" message="#['Removed the cache entry of customer ' ++ vars.customerId]"/>
</flow>`

const RAW = {
  'p-fail-duplicate-orders': {
    after: 'Find the cause',
    app: 'order-sync-poll',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-sync-poll is open. The Task tab says what the job must do after a redeploy. Open the flow in Configuration XML and look at where the watermark lives and what guards the send to the ERP. The lines of the list tick when the project meets them.',
    brief: 'order-sync-poll reads new orders from SQL Server every 5 minutes, sends each one to the ERP and keeps the last order ID as a watermark. After a redeploy it sent every order of the day again, and a failure between the send and the watermark would do the same.\n\nChange the flow so that the watermark survives a redeploy, so that an order ID that was sent once is never sent again even when the watermark is reset, and so that a repeat is skipped and logged and does not fail the run. Keep the send to the ERP inside the For Each.',
    xml: DUP_BROKEN,
    fixed: DUP_FIXED,
    checks: [
      { label: 'The watermark is kept in a persistent object store', has: '<os:object-store[^>]*persistent="true"', not: 'persistent="false"' },
      { label: 'Each order ID is checked before it is sent', has: '<idempotent-message-validator[^>]*idExpression=' },
      { label: 'The check keeps its memory in an object store of its own', has: '<idempotent-message-validator[^>]*objectStore="' },
      { label: 'A repeat is caught and skipped', has: 'MULE:DUPLICATE_MESSAGE' },
      { label: 'The flow still sends each order to the ERP', has: '<foreach[^>]*>.*<http:request[^>]*path="/orders"' },
    ],
  },
  'p-fail-db-pool': {
    after: 'The tempting fix',
    app: 'orders-sapi-sql',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project orders-sapi-sql is open. The Task tab has the numbers of the sale. Open the flow in Configuration XML, read the Database config and the Select, and set the two limits that the sale exposed. The lines of the list tick when the project meets them.',
    brief: 'orders-sapi-sql reads orders from SQL Server. In the sale one replica gets about 15 requests a second and each query holds a connection for about 0.4 seconds, so about 6 queries need a connection at the same moment. Calls queue, then fail with DB:CONNECTIVITY after the pool wait of 10 seconds.\n\nChange the pool so that the sale fits with room for the next peak, but stays below 40 connections for one replica. Give the Select a query timeout of a few seconds (2 to 30), so that a stuck query gives its connection back. Keep the flow as it is.',
    xml: POOL_BROKEN,
    fixed: POOL_FIXED,
    checks: [
      { label: 'The pool holds between 15 and 40 connections', has: 'maxPoolSize="(1[5-9]|[23]\\d|40)"' },
      { label: 'The Select has a query timeout of 2 to 30 seconds', has: '<db:select[^>]*queryTimeout="([2-9]|[12]\\d|30)"', not: '<db:select[^>]*queryTimeoutUnit="(MILLISECONDS|MINUTES|HOURS|DAYS)"' },
      { label: 'The flow still selects the orders of a customer', has: '<db:select[^>]*>.*customer_id' },
    ],
  },
  'p-fail-retry-storm': {
    after: 'Reconnection or retry',
    app: 'stock-update-sync',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project stock-update-sync is open. The Task tab describes the storm. Open the flow in Configuration XML and read the scope around the database write: it decides how often and how fast the call is repeated. The lines of the list tick when the project meets them.',
    brief: 'stock-update-sync writes each stock update from the queue to the warehouse database. While the database is slow, one update makes about 150 calls, because the write is repeated 50 times with no wait and the queue delivers the message three times.\n\nChange the retry so that a short hiccup is covered but a slow database is not hammered: a few retries (1 to 5) with a real wait between them (1 to 30 seconds). Keep the write inside the retry scope.',
    xml: STORM_BROKEN,
    fixed: STORM_FIXED,
    checks: [
      { label: 'The scope makes 1 to 5 retries', has: '<until-successful[^>]*maxRetries="[1-5]"' },
      { label: 'Each retry waits 1 to 30 seconds', has: '<until-successful[^>]*millisBetweenRetries="([1-9]\\d{3}|[12]\\d{4}|30000)"' },
      { label: 'The database write stays inside the retry scope', has: '<until-successful[^>]*>.*<db:update.*</until-successful>' },
    ],
  },
  'p-fail-mq-ack-timeout': {
    after: 'Would IMMEDIATE help',
    app: 'payment-capture-consumer',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project payment-capture-consumer is open. The Task tab has the timing of a capture. Open the flow in Configuration XML and compare the lock on the message with the time the work takes, then make the consumer safe for a repeat. The lines of the list tick when the project meets them.',
    brief: 'payment-capture-consumer takes a payment message from Anypoint MQ and captures it at the gateway. Since the gateway release a capture takes about 95 seconds. Messages come back to the queue while the first replica is still waiting, and the second replica captures the payment again. There is no error anywhere.\n\nKeep acknowledgementMode as it is. Give the message a lock that is longer than the work (more than 100 seconds). Give the capture call a limit that is above 95 seconds and still ends before the lock does. Make the consumer idempotent on the payment ID, with a store of its own, and let a repeat be skipped and logged.',
    xml: ACK_BROKEN,
    fixed: ACK_FIXED,
    checks: [
      {
        label: 'The lock on the message lasts longer than 100 seconds',
        has: '<anypoint-mq:subscriber(?=[^>]*acknowledgementTimeout="(1[1-9]\\d|[2-9]\\d\\d|\\d{4,})")(?=[^>]*acknowledgementTimeoutUnit="SECONDS")|<anypoint-mq:subscriber(?=[^>]*acknowledgementTimeoutUnit="(MINUTES|HOURS)")',
      },
      { label: 'The capture call has a limit above 95 seconds and below 5 minutes', has: '<http:request[^>]*responseTimeout="(9[6-9]\\d{3}|[12]\\d{5})"' },
      { label: 'The payment ID is checked, with its own object store', has: '<idempotent-message-validator(?=[^>]*idExpression=)(?=[^>]*objectStore=")' },
      { label: 'A repeat is caught and skipped', has: 'MULE:DUPLICATE_MESSAGE' },
      { label: 'The flow still captures the payment at the gateway', has: '<http:request[^>]*path="/captures"' },
    ],
  },
  'p-chain-file-to-queue': {
    after: 'Look at the broker',
    app: 'shop-availability-api',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project shop-availability-api is open. The Task tab describes the consumer. Open the flow in Configuration XML and look at how the broker hands messages to the listener and what the update does with a message it has seen. The lines of the list tick when the project meets them.',
    brief: 'shop-availability-api takes stock updates from the queue STOCK.UPDATES and keeps the availability that the web shop shows. One consumer with the default prefetch of 1000 holds every message and works through them slowly, so the queue fills the store of the broker and the sender of the night file stalls. The night file is also sent again after a stall, so the same SKU can arrive twice.\n\nChange the consumer so that a message is handed out one at a time (prefetch 1) and the work is shared by several consumers (2 or more). Change the update so that a message is applied only when its `fileDate` is newer than the stored one.',
    xml: STOCK_BROKEN,
    fixed: STOCK_FIXED,
    checks: [
      { label: 'The broker URL sets a queue prefetch of 1 to 10', has: 'jms\\.prefetchPolicy\\.queuePrefetch=([1-9]|10)(?!\\d)' },
      { label: 'The listener uses 2 or more consumers', has: '<jms:listener[^>]*numberOfConsumers="([2-9]|\\d\\d)"' },
      { label: 'An update is applied only when its fileDate is newer than the stored one', has: '(<when[^>]*fileDate|<idempotent-message-validator[^>]*fileDate)' },
      { label: 'The flow still listens on STOCK.UPDATES', has: '<jms:listener[^>]*destination="STOCK\\.UPDATES"' },
    ],
  },
  'p-chain-db-to-api': {
    after: 'Place the timeouts',
    app: 'brightmart-prices-sapi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project brightmart-prices-sapi is open. The Task tab says what this layer must do when the database holds a lock. Open the flow in Configuration XML and read the Database config and the Select. The lines of the list tick when the project meets them.',
    brief: 'brightmart-prices-sapi reads prices from SQL Server. When the nightly import ran at 10:00 and kept a lock, each read waited as long as the lock stayed, and callers waiting for a connection waited without limit too. The pool filled, and every layer above timed out together.\n\nThis layer is next to the database, so it must give up first. Give the Select a query timeout of 1 to 5 seconds. Give a caller a limited wait for a connection from the pool, a positive time, in place of the wait without limit. Keep the listener and the Select.',
    xml: PRICES_BROKEN,
    fixed: PRICES_FIXED,
    checks: [
      { label: 'The Select has a query timeout of 1 to 5 seconds', has: '<db:select[^>]*queryTimeout="[1-5]"', not: '<db:select[^>]*queryTimeoutUnit="(MILLISECONDS|MINUTES|HOURS|DAYS)"' },
      { label: 'Waiting for a connection of the pool has a limit', has: '<db:pooling-profile[^>]*maxWait="[1-9]\\d*"' },
      { label: 'The flow still answers GET /prices from the Select', has: '<http:listener[^>]*path="/prices/\\{sku\\}".*<db:select' },
    ],
  },
  'p-chain-mail-to-kafka': {
    after: 'Look at the mailbox flags',
    app: 'asn-mail-intake',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project asn-mail-intake is open. The Task tab says what the intake does to the mailbox. Open the flow in Configuration XML and follow a mail from the listener to the publish and after it. The lines of the list tick when the project meets them.',
    brief: 'asn-mail-intake reads the advance ship notices from a mailbox and publishes each one to the Kafka topic inbound-asn.v1. Every mail is still unread days later, so after each restart the notices are published again, and the connection settings let a publish return before any broker has the record.\n\nChange the flow so that a mail is marked as read or moved only after its publish has returned, and so that the publish returns only when all replicas have the record (acks ALL). Keep the publish with the ASN ID as the key.',
    xml: ASN_BROKEN,
    fixed: ASN_FIXED,
    checks: [
      { label: 'The mail is marked as read or moved after the publish', has: '(<kafka:publish.*<(imap|email):(mark-as-read|mark-as-deleted|move)|moveToFolder=)' },
      { label: 'The producer waits for all replicas', has: 'acks="ALL"' },
      { label: 'The flow still publishes with the ASN ID as the key', has: '<kafka:publish[^>]*key="#\\[payload\\.asnId\\]"' },
    ],
  },
  'p-fail-led-chatty-calls': {
    after: 'The tempting fix',
    app: 'order-fulfilment-papi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-fulfilment-papi is open. The Task tab has the numbers of the 40 line order. Open the flow in Configuration XML and read how the stock of each line is fetched. The lines of the list tick when the project meets them.',
    brief: 'order-fulfilment-papi answers GET /orders/{orderId}/lines with the stock of each line. For an order of 40 lines it makes 40 calls to the Inventory System API in a row, about 140 ms each, so the partner gives up after 5 seconds, and 4 requests a minute use up the quota of 100 calls a minute for every caller of this API.\n\nChange the flow so that one request makes a handful of calls at most. The Inventory API accepts many SKUs in one call: GET /inventory with the query parameter `skus`, comma separated, up to 200. If you keep one call for each line instead, run them in parallel and cap how many run at once (2 to 10). Do not raise the quota.',
    xml: CHATTY_BROKEN,
    fixed: CHATTY_FIXED,
    checks: [
      { label: 'The lines are no longer called one after the other in a For Each', not: '<foreach[^>]*>.*<http:request' },
      { label: 'The stock comes in one call with all SKUs, or in parallel calls with a cap', has: '(<parallel-foreach[^>]*maxConcurrency="([2-9]|10)"|skus)' },
      { label: 'The flow still asks the Inventory API at /inventory', has: '<http:request[^>]*path="/inventory"' },
    ],
  },
  'p-fail-led-lost-correlation': {
    after: 'Choose the fix',
    app: 'order-fulfilment-papi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-fulfilment-papi is open. The Task tab names the release that broke the trail. Open the flow in Configuration XML and read the HTTP request config that the calls to the System APIs use. The lines of the list tick when the project meets them.',
    brief: 'Release 1.1.0 of order-fulfilment-papi changed the HTTP request config of the System APIs. Since then the System API starts a new correlation ID for each call, so Log Search cannot follow a partner ID below the Process API.\n\nChange the request config so that the correlation ID of the event travels to the System API again. Keep the request config, its name and the response timeout of 4000 ms.',
    xml: CORR_BROKEN,
    fixed: CORR_FIXED,
    checks: [
      { label: 'The request config no longer switches the correlation ID off', not: 'sendCorrelationId="NEVER"' },
      { label: 'The request config System_APIs_Config is still there', has: '<http:request-config[^>]*name="System_APIs_Config"' },
      { label: 'The new response timeout of 4000 ms stays', has: '<http:request-config[^>]*responseTimeout="4000"' },
    ],
  },
  'p-fail-led-pii-exposure': {
    after: 'Why the deny list failed',
    app: 'partner-orders-eapi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project partner-orders-eapi is open. The Task tab lists the fields a partner may see. Open the flow in Configuration XML and read the DataWeave of the transform: ask what happens to a field that a lower layer adds later. The lines of the list tick when the project meets them.',
    brief: 'partner-orders-eapi passes the answer of the Process API to the partner and removes one field by name, the phone. Since customers-sapi 1.3.0 the answer also holds the date of birth, the loyalty card number and the credit limit, and they reach the partner.\n\nThe contract in Exchange has these fields only: `orderId`, `status`, `customer` with `id` and `name`, and `stock`. Change the transform so that it names the fields that may leave and nothing else, in the shape of the contract. Keep the call to the Process API.',
    xml: PII_BROKEN,
    fixed: PII_FIXED,
    checks: [
      { label: 'The customer id is mapped by name', has: 'id:\\s*(payload\\.customer|c|customer)\\.id' },
      { label: 'The customer name is mapped by name', has: 'name:\\s*(payload\\.customer|c|customer)\\.name' },
      { label: 'The stock is mapped by name', has: 'stock:\\s*payload\\.stock' },
      { label: 'No field is removed from the whole answer by name', not: '\\b(payload|c|customer)\\s+-\\s+"|update\\s*\\{' },
      { label: 'The flow still calls the Process API', has: '<http:request[^>]*config-ref="Process_API_Config"' },
    ],
  },
  'p-fail-led-stale-cache': {
    after: 'Choose the fix',
    app: 'order-fulfilment-papi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-fulfilment-papi is open. The Task tab says how fresh a delivery address must be. Open the flow in Configuration XML and read the caching strategy: it decides how long an entry lives, and nothing yet tells it when a customer changes. The lines of the list tick when the project meets them.',
    brief: 'order-fulfilment-papi caches the customer lookup per customer. An entry lives 24 hours, so a delivery address that changed in the CRM at 07:10 was still the old one in the answers of the Partner Orders API at 09:30.\n\nThe delivery team accepts at most 15 minutes of delay. Give the entries a time to live of 1 to 15 minutes. Add a flow that listens on the Anypoint MQ queue `customer-changes` and removes the entry of the customer from the same caching strategy when a change event arrives. Keep the key of the cache on the customer ID.',
    xml: CACHE_BROKEN,
    fixed: CACHE_FIXED,
    checks: [
      { label: 'An entry lives 1 to 15 minutes', has: '<os:private-object-store(?=[^>]*entryTtl="([1-9]|1[0-5])")(?=[^>]*entryTtlUnit="MINUTES")' },
      { label: 'A change event removes the entry of the customer', has: '<ee:invalidate-key[^>]*cachingStrategy-ref="Customer_Cache"' },
      { label: 'A flow listens on the queue customer-changes', has: '<anypoint-mq:subscriber[^>]*destination="customer-changes"' },
      { label: 'The cache key still holds the customer ID', has: 'keyGenerationExpression="[^"]*customerId' },
    ],
  },
}

// ---- Run and Debug: the backend of each lab, the failure cases, the requests and what the fixed project must answer
const get = (path, query) => ({ http: { method: 'GET', path, ...(query && { query }) } })
const msg = (kind, destination, payload) => ({ message: { kind, destination, payload } })
const poll = { schedule: { flow: 'order-sync-poll-flow' } }
const api = (method, path, body, more) => ({ method, path, respond: { status: 200, body }, ...more })
const refused = (method, path) => ({ method, path, respond: { fault: 'CONNECTIVITY' } })
const run = (label, trigger, expect, c) => ({ label, ...(c && { case: c }), trigger, expect })
const req = (label, t) => (t.http ? { label, ...t } : { label, trigger: t })

const capture = msg('mq', 'payment-captures', { paymentId: 'PAY-7001', amount: 249.5, currency: 'EUR' })
const stockWrite = msg('mq', 'stock-updates', { sku: 'SKU-1001', qty: 40 })
const newer = msg('jms', 'STOCK.UPDATES', { sku: 'SKU-1001', available: 7, fileDate: '2026-11-14' })
const older = msg('jms', 'STOCK.UPDATES', { sku: 'SKU-1001', available: 30, fileDate: '2026-11-12' })
const asnMail = { source: 'email-listener', payload: 'ASN 4411: 12 pallets, dock 3', attributes: { id: '101', subject: 'ASN ASN-4411', fromAddresses: ['dispatch@northwind.example'] } }
const orderLines = Array.from({ length: 40 }, (_, i) => ({ sku: `SKU-${1001 + i}`, quantity: 1 }))
const partner = get('/partner-orders/ORD-1001')
const customerCall = get('/orders/ORD-1001/customer', { customerId: 'C-100' })
const changed = msg('mq', 'customer-changes', { customerId: 'C-100' })

const RUNS = {
  'p-fail-duplicate-orders': {
    scenario: {
      properties: { 'watermark.initial': '1000' },
      systems: {
        db: { tables: { orders: { key: 'order_id', rows: [{ order_id: 1001, customer_id: 'C-100', total: 59.9 }, { order_id: 1002, customer_id: 'C-200', total: 120 }, { order_id: 1003, customer_id: 'C-300', total: 15.5 }] } } },
        objectStore: { Sent_Orders_Store: { 1001: true, 1002: true } },
        http: [api('POST', '/orders', { accepted: true })],
      },
    },
    cases: [{ label: 'The ERP does not answer', patch: { systems: { http: [refused('POST', '/orders')] } } }],
    requests: [req('Poll after a redeploy: the watermark is gone, two orders were sent before', poll), req('Poll again', poll)],
    runs: [
      run('Orders sent before the redeploy are skipped', poll, { logHas: '1001 was sent before, skipped[\\s\\S]*1002 was sent before, skipped[\\s\\S]*Watermark saved', handled: 'MULE:DUPLICATE_MESSAGE' }),
      run('The ERP is down: the run fails and the watermark stays', poll, { logHas: 'HTTP:CONNECTIVITY' }, 'The ERP does not answer'),
    ],
  },
  'p-fail-db-pool': {
    scenario: { systems: { db: { tables: { orders: { key: 'order_id', rows: [{ order_id: 'ORD-1001', customer_id: 'C-100', status: 'SHIPPED', total: 59.9 }, { order_id: 'ORD-1002', customer_id: 'C-100', status: 'NEW', total: 120 }] } } } } },
    cases: [{ label: 'No connection is free in the pool', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } }],
    requests: [req('Orders of customer C-100', get('/orders', { customerId: 'C-100' })), req('A customer without orders', get('/orders', { customerId: 'C-999' }))],
    runs: [
      run('The orders of the customer', get('/orders', { customerId: 'C-100' }), { status: 200, bodyHas: 'ORD-1001.*ORD-1002' }),
      run('A full pool fails the call', get('/orders', { customerId: 'C-100' }), { status: 500, logHas: 'DB:CONNECTIVITY' }, 'No connection is free in the pool'),
    ],
  },
  'p-fail-retry-storm': {
    scenario: { systems: { db: { tables: { stock: { key: 'sku', rows: [{ sku: 'SKU-1001', qty: 12 }] } } } } },
    cases: [{ label: 'The warehouse database does not answer', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } }],
    requests: [req('A stock update from the queue', stockWrite), req('An update for a second product', msg('mq', 'stock-updates', { sku: 'SKU-2001', qty: 3 }))],
    runs: [
      run('The update is written', stockWrite, { logHas: 'Stock written' }),
      run('A dead database gets four attempts and no more', stockWrite, { logHas: 'attempt 4 of 4[\\s\\S]*RETRY_EXHAUSTED' }, 'The warehouse database does not answer'),
    ],
  },
  'p-fail-mq-ack-timeout': {
    scenario: { systems: { http: [api('POST', '/captures', { captureId: 'CAP-1', status: 'CAPTURED' }, { latencyMs: 95000 })] } },
    cases: [
      { label: 'The same message is delivered again', patch: { systems: { objectStore: { Captured_Payments_Store: { 'PAY-7001': true } } } } },
      { label: 'The gateway hangs', patch: { systems: { http: [api('POST', '/captures', {}, { latencyMs: 200000 })] } } },
    ],
    requests: [req('A capture that takes 95 seconds', capture), req('A second payment', msg('mq', 'payment-captures', { paymentId: 'PAY-7002', amount: 12, currency: 'EUR' }))],
    runs: [
      run('A slow capture still finishes', capture, { logHas: 'PAY-7001 captured at the gateway' }),
      run('A repeat is not captured twice', capture, { logHas: 'PAY-7001 was captured before, skipped', handled: 'MULE:DUPLICATE_MESSAGE' }, 'The same message is delivered again'),
      run('A hanging gateway ends before the lock', capture, { logHas: 'HTTP:TIMEOUT' }, 'The gateway hangs'),
    ],
  },
  'p-chain-file-to-queue': {
    scenario: { systems: { objectStore: { Availability_Store: { 'SKU-1001': { available: 12, fileDate: '2026-11-13' } } } } },
    cases: [{ label: 'Nothing is stored yet for the product', patch: { systems: { objectStore: { Availability_Store: { 'SKU-1001': { available: 0, fileDate: '1970-01-01' } } } } } }],
    requests: [req('A newer stock update', newer), req('An older update sent again', older)],
    runs: [
      run('A newer file date is applied', newer, { logHas: 'Stock of SKU-1001 is 7' }),
      run('An older update is skipped', older, { logHas: 'Skipped an older update for SKU-1001' }),
      run('The first update of a product is applied', older, { logHas: 'Stock of SKU-1001 is 30' }, 'Nothing is stored yet for the product'),
    ],
  },
  'p-chain-db-to-api': {
    scenario: { systems: { db: { tables: { prices: { key: 'sku', rows: [{ sku: 'SKU-1001', price: 19.99, currency: 'EUR' }] } } } } },
    cases: [{ label: 'The database gives no connection', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } }],
    requests: [req('Price of SKU-1001', get('/prices/SKU-1001')), req('A product without a price', get('/prices/SKU-9999'))],
    runs: [
      run('The price of a product', get('/prices/SKU-1001'), { status: 200, bodyHas: '19\\.99' }),
      run('This layer fails when the database does not give a connection', get('/prices/SKU-1001'), { status: 500, logHas: 'DB:CONNECTIVITY' }, 'The database gives no connection'),
    ],
  },
  'p-chain-mail-to-kafka': {
    scenario: { systems: {} },
    cases: [{ label: 'The Kafka brokers do not answer', patch: { systems: { queues: { 'inbound-asn.v1': { fault: 'CONNECTIVITY' } } } } }],
    requests: [req('A ship notice arrives', { source: asnMail.source, payload: asnMail.payload, attributes: asnMail.attributes }), req('A second ship notice', { ...asnMail, attributes: { id: '102', subject: 'ASN ASN-4412' } })],
    runs: [
      run('The notice is published, then marked', asnMail, { logHas: 'Published ASN-4411' }),
      run('A failed publish leaves the mail unread', asnMail, { logHas: 'KAFKA:CONNECTIVITY' }, 'The Kafka brokers do not answer'),
    ],
  },
  'p-fail-led-chatty-calls': {
    scenario: {
      systems: {
        http: [
          api('GET', '/orders/{orderId}', { orderId: 'ORD-1001', lines: orderLines }),
          api('GET', '/inventory', orderLines.map((l, i) => ({ sku: l.sku, available: 5 + i })), { latencyMs: 140 }),
        ],
      },
    },
    cases: [{ label: 'The Inventory API refuses the call: quota used up', patch: { systems: { http: [{ method: 'GET', path: '/inventory', respond: { status: 429, body: { error: 'quota exceeded' } } }] } } }],
    requests: [req('The lines of an order with 40 lines', get('/orders/ORD-1001/lines')), req('The lines of another order', get('/orders/ORD-1002/lines'))],
    runs: [
      run('One stock call for all lines', get('/orders/ORD-1001/lines'), { status: 200, bodyHas: 'SKU-1040","quantity":1,"stock":44', logHas: 'One stock call for 40 order lines' }),
      run('A used up quota fails the call', get('/orders/ORD-1001/lines'), { status: 500, logHas: '429' }, 'The Inventory API refuses the call: quota used up'),
    ],
  },
  'p-fail-led-lost-correlation': {
    scenario: { systems: { http: [api('GET', '/orders/{orderId}', { orderId: 'ORD-1001', status: 'SHIPPED' })] } },
    cases: [{ label: 'The orders System API does not answer', patch: { systems: { http: [refused('GET', '/orders/{orderId}')] } } }],
    requests: [req('Status with a partner correlation ID', { http: { method: 'GET', path: '/orders/ORD-1001/status', headers: { 'x-correlation-id': 'partner-77a1' } } }), req('Status without an ID', get('/orders/ORD-1001/status'))],
    runs: [
      run('The status of an order', { http: { method: 'GET', path: '/orders/ORD-1001/status', headers: { 'x-correlation-id': 'partner-77a1' } } }, { status: 200, bodyHas: 'SHIPPED', logHas: 'corr=partner-77a1' }),
      run('The System API is down', get('/orders/ORD-1001/status'), { status: 500, logHas: 'HTTP:CONNECTIVITY' }, 'The orders System API does not answer'),
    ],
  },
  'p-fail-led-pii-exposure': {
    scenario: { systems: { http: [api('GET', '/orders/{orderId}/status', { orderId: 'ORD-1001', status: 'SHIPPED', customer: { id: 'C-100', name: 'Dana Reyes', phone: '+44 20 7946 0000', dateOfBirth: '1988-04-02', loyaltyCard: 'BM-554211', creditLimit: 2500 }, stock: 'AVAILABLE' })] } },
    cases: [{ label: 'A lower layer adds another field', patch: { systems: { http: [api('GET', '/orders/{orderId}/status', { orderId: 'ORD-1001', status: 'SHIPPED', internalMargin: 0.31, customer: { id: 'C-100', name: 'Dana Reyes', nationalId: 'AB123456C' }, stock: 'AVAILABLE' })] } } }],
    requests: [req('A partner reads an order', partner), req('A partner reads another order', get('/partner-orders/ORD-1002'))],
    runs: [
      run('Only the fields of the contract leave', partner, { status: 200, bodyHas: '^(?!.*(phone|dateOfBirth|loyaltyCard|creditLimit)).*Dana Reyes' }),
      run('A new field below does not leak', partner, { status: 200, bodyHas: '^(?!.*(internalMargin|nationalId)).*Dana Reyes' }, 'A lower layer adds another field'),
    ],
  },
  'p-fail-led-stale-cache': {
    scenario: { systems: { http: [api('GET', '/customers/{id}', { customerId: 'C-100', name: 'Dana Reyes', deliveryAddress: '14 Harbour Street' })] } },
    cases: [{ label: 'The CRM does not answer', patch: { systems: { http: [refused('GET', '/customers/{id}')] } } }],
    requests: [req('The customer of an order', customerCall), req('A change event for the customer', changed)],
    runs: [
      run('The customer is read', customerCall, { status: 200, bodyHas: 'Harbour Street', logHas: 'Customer C-100 read' }),
      run('A change event removes the cached entry', changed, { logHas: 'Removed the cache entry of customer C-100' }),
      run('The CRM is down and nothing is cached', customerCall, { status: 500, logHas: 'HTTP:CONNECTIVITY' }, 'The CRM does not answer'),
    ],
  },
}

// ---- the project around each flow: global.xml (properties, connector configs, a sub-flow), common.xml (shared sub-flows), config.yaml
// The config elements (connectors, object stores, caching strategies) of the flow text go to global.xml, the rest is the main file.
// The labs of jobs-api.js and led.js use `upgrade` too.
export const GLOBAL_PATH = 'src/main/mule/global.xml'
const SECURE = `<secure-properties:config name="Secure_Props" file="secure-\${env}.yaml" key="\${mule.key}">
  <secure-properties:encrypt algorithm="Blowfish"/>
</secure-properties:config>`
const first = (name) => name.split('_')[0].toLowerCase()
const dbMs = (n) => `<db:config name="${n}">\n  <db:mssql-connection host="\${db.host}" port="1433" user="\${db.user}" password="\${secure::db.password}" databaseName="\${db.name}"/>\n</db:config>`
const mqCfg = (n) => `<anypoint-mq:config name="${n}">\n  <anypoint-mq:connection url="\${mq.url}" clientId="\${mq.client_id}" clientSecret="\${secure::mq.client_secret}"/>\n</anypoint-mq:config>`
const listenerCfg = (n) => `<http:listener-config name="${n}">\n  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>\n</http:listener-config>`
const fileCfg = (n) => `<file:config name="${n}">\n  <file:connection workingDir="\${${first(n)}.dir}"/>\n</file:config>`
const httpCfg = (n) => `<http:request-config name="${n}">\n  <http:request-connection protocol="HTTPS" host="\${${first(n)}.host}" port="443"/>\n</http:request-config>`

const GLOBAL = (cfg) => wrapMule(`<global-property name="env" value="dev"/>
<configuration-properties file="config.yaml"/>

${SECURE}

${cfg.join('\n\n')}

<sub-flow name="trace-start">
  <set-variable variableName="startedAt" value="#[now()]"/>
  <logger level="DEBUG" message="#['Started with correlation ID ' ++ correlationId]"/>
</sub-flow>`)

const COMMON = wrapMule(`<sub-flow name="log-with-correlation-id">
  <logger level="INFO" category="com.brightmart.audit" message="#['corr=' ++ correlationId ++ ' flow=' ++ flow.name]"/>
</sub-flow>

<sub-flow name="new-run-id">
  <set-variable variableName="runId" value="#[uuid()]"/>
</sub-flow>`)

// the connector configs that the flows use and the text does not define
function autoCfg(text, defined) {
  const refs = [...new Set([...text.matchAll(/config-ref="([\w-]+)"/g)].map((m) => m[1]))]
  return refs.filter((r) => !defined.includes(r)).map((r) =>
    /_DB_/.test(r) ? dbMs(r) : /^MQ_/.test(r) ? mqCfg(r) : /Listener/.test(r) ? listenerCfg(r) : /(Share|Files)_Config$/.test(r) ? fileCfg(r) : httpCfg(r))
}

const VALUE = (k, sub) => ({ host: `${k}.brightmart.lab`, dir: `/mnt/${k}`, user: `svc_${k}`, name: k, instance: 'BRIGHT', initial: '0', url: 'https://mq-eu.anypoint.mulesoft.com/api/v1', client_id: 'brightmart-consumer', client_secret: 'secret-from-runtime-manager', port: '8081' })[sub] ?? 'value'
function yamlOf(text) {
  const keys = [...new Set([...[...text.matchAll(/\$\{([\w.]+)\}/g)].map((m) => m[1]), ...[...text.matchAll(/\bp\('([\w.]+)'\)/g)].map((m) => m[1])])].filter((k) => k !== 'mule.key' && k !== 'env')
  const out = {}
  for (const k of keys) {
    const [a, b] = k.split('.')
    out[a] = { ...out[a], [b]: VALUE(a, b) }
  }
  return out
}
const yml = (o) => Object.entries(o).map(([k, v]) => `${k}:\n` + Object.entries(v).map(([a, b]) => `  ${a}: "${b}"`).join('\n')).join('\n') + '\n'

const CFG_RE = /<([\w-]+:(?:[\w-]*config|object-store(?:-caching-strategy)?))\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)\s*/g
const parts = (xml) => ({ cfg: (xml.match(CFG_RE) ?? []).map((s) => s.trim()), flows: xml.replace(CFG_RE, '').trim() })

// the first flow of the file calls the shared sub-flows after its first element
function wire(x) {
  const m = /<flow\b[^>]*>\s*/.exec(x)
  const start = m.index + m[0].length
  const open = /^<([\w:-]+)[^>]*?(\/?)>/.exec(x.slice(start))
  let end = start + open[0].length
  if (!open[2]) {
    const re = new RegExp(`<(/?)${open[1]}\\b[^>]*?(/?)>`, 'g')
    re.lastIndex = end
    for (let depth = 1, t; depth && (t = re.exec(x));) {
      if (t[2]) continue
      depth += t[1] ? -1 : 1
      end = re.lastIndex
    }
  }
  const refs = ['trace-start', 'log-with-correlation-id', 'new-run-id'].map((r) => `\n  <flow-ref name="${r}"/>`).join('')
  return x.slice(0, end) + refs + x.slice(end)
}

const LAYOUT = 'The project has the main file, a global file with the connector configurations and the properties, a common file with shared sub-flows, and config.yaml.'
const MORE = 'The project has more than one file, so open the others in the Package Explorer too.'
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// x.scope: { part of a check label: 'global.xml' } the checks that read a file of their own; x.fixCfg: config elements that only the fix adds
export function upgrade(e, x = {}) {
  const b = parts(e.xml)
  const f = parts(e.fixed)
  const defined = [...(e.xml + e.fixed).matchAll(/<[\w-]+:[\w-]+\s+name="([^"]+)"/g)].map((m) => m[1])
  const extra = autoCfg(e.xml + e.fixed, defined)
  const flow = /<flow\s+name="([^"]+)"/.exec(b.flows)[1]
  const globalOf = (own, more = []) => GLOBAL([...own, ...extra, ...more])
  const yaml = { http: { port: '8081' }, ...yamlOf(globalOf(b.cfg, x.fixCfg) + e.xml + e.fixed) }
  const files = {
    [GLOBAL_PATH]: globalOf(b.cfg),
    'src/main/mule/common.xml': COMMON,
    'src/main/resources/config.yaml': yml(yaml),
  }
  const fixedGlobal = globalOf(f.cfg, x.fixCfg)
  const scope = Object.entries(x.scope ?? {})
  const ref = esc(/^<[\w:-]+\s+name="[^"]+"/.exec([...b.cfg, ...extra][0])[0])
  const yamlHead = Object.entries(yaml)[0]
  const checks = [
    ...e.checks.map((c) => {
      const hit = scope.find(([k]) => c.label.includes(k))
      return { group: 'The fix', ...c, ...(hit ? { in: hit[1] } : {}) }
    }),
    chk('Healthy parts', 'The properties file is still read', { in: 'global.xml', has: '<configuration-properties file="config.yaml"' }),
    chk('Healthy parts', 'The connector configuration is in the global file', { in: 'global.xml', has: ref }),
    chk('Healthy parts', 'The flow still logs with the correlation ID', { flow, has: '<flow-ref name="log-with-correlation-id"' }),
    chk('Healthy parts', 'The connection properties are in config.yaml', { in: 'config.yaml', has: `${yamlHead[0]}: ${Object.keys(yamlHead[1])[0]}:` }),
  ]
  return {
    ...e,
    how: `${e.how} ${MORE}`,
    brief: `${e.brief}\n\n${LAYOUT}`,
    xml: wire(b.flows),
    files,
    fixed: wire(f.flows),
    ...(fixedGlobal !== files[GLOBAL_PATH] ? { fixedFiles: { [GLOBAL_PATH]: fixedGlobal } } : {}),
    checks,
  }
}

const G = 'global.xml'
const SCOPE = {
  'p-fail-duplicate-orders': { scope: { 'The watermark is kept': G } },
  'p-fail-db-pool': { scope: { 'The pool holds': G } },
  'p-fail-mq-ack-timeout': { fixCfg: ['<os:object-store name="Captured_Payments_Store" persistent="true"/>'] },
  'p-chain-file-to-queue': { scope: { 'The broker URL': G } },
  'p-chain-db-to-api': { scope: { 'Waiting for a connection': G } },
  'p-chain-mail-to-kafka': { scope: { 'The producer waits': G } },
  'p-fail-led-lost-correlation': { scope: { 'The request config': G, 'The new response timeout': G } },
  'p-fail-led-stale-cache': { scope: { 'An entry lives': G, 'The cache key': G } },
}

export const FIX = Object.fromEntries(Object.entries(RAW).map(([id, e]) => [id, upgrade({ ...e, ...RUNS[id] }, SCOPE[id])]))
