// Studio fix tasks of more labs. See studio-fix.js for the shape of an entry.
import { projectsOf } from './messaging.js'


// p-kafka-consumer-lag: one consumer in the group, for a topic of six partitions
const KL_BROKEN = `<kafka:consumer-config name="Kafka_Consumer_Config">
  <kafka:consumer-plaintext-connection bootstrapServers="\${kafka.bootstrap}" groupId="warehouse-pick">
    <kafka:topic-subscription-patterns>
      <kafka:topic-subscription-pattern topic="orders.v1"/>
    </kafka:topic-subscription-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<http:request-config name="Pick_Request_Config">
  <http:request-connection protocol="HTTPS" host="\${pick.host}" port="443"/>
</http:request-config>

<flow name="warehouse-pick-flow">
  <kafka:message-listener config-ref="Kafka_Consumer_Config" numberOfConsumers="1"/>
  <set-variable variableName="orderId" value="#[payload.orderId]"/>
  <http:request config-ref="Pick_Request_Config" method="POST" path="/pick-lists"/>
  <logger level="INFO" message="Order #[vars.orderId] sent to the pick system"/>
</flow>`

const KL_FIXED = KL_BROKEN.replace('numberOfConsumers="1"', 'numberOfConsumers="6"')

// p-sb-sessions: lines of one invoice are not tied to a session, so the replicas work on one invoice at once
const SS_BROKEN = `<global-property name="sb.queue" value="invoice-lines"/>
<global-property name="sb.sessions" value="false"/>

<flow name="invoice-totals-flow">
  <!-- stands in for the Service Bus receiver of the worker: one message for each run -->
  <scheduler doc:name="Receive InvoiceLine or InvoiceClosed">
    <scheduling-strategy><fixed-frequency frequency="1000"/></scheduling-strategy>
  </scheduler>
  <set-variable variableName="sbSessionId" value="" doc:name="Session ID of the message"/>
  <choice>
    <when expression="#[payload.type == 'InvoiceLine']">
      <db:update config-ref="Erp_DB_Config">
        <db:sql>UPDATE invoices SET total = total + :amount WHERE invoice_id = :invoiceId</db:sql>
        <db:input-parameters>#[{ amount: payload.amount, invoiceId: payload.invoiceId }]</db:input-parameters>
      </db:update>
    </when>
    <otherwise>
      <db:update config-ref="Erp_DB_Config">
        <db:sql>UPDATE invoices SET status = 'POSTED' WHERE invoice_id = :invoiceId</db:sql>
        <db:input-parameters>#[{ invoiceId: payload.invoiceId }]</db:input-parameters>
      </db:update>
    </otherwise>
  </choice>
</flow>`

const SS_FIXED = SS_BROKEN.replace('value="invoice-lines"', 'value="invoice-lines-ordered"')
  .replace('<global-property name="sb.sessions" value="false"/>', '<global-property name="sb.sessions" value="true"/>')
  .replace('variableName="sbSessionId" value=""', 'variableName="sbSessionId" value="#[payload.invoiceId]"')

// p-sb-dead-letter: the lock ends while the card is charged, and a repeated message charges again
const DL_BROKEN = `<global-property name="sb.queue" value="payments"/>
<global-property name="sb.receiveMode" value="PeekLock"/>
<global-property name="sb.autoLockRenewal" value="false"/>

<http:request-config name="Gateway_Request_Config">
  <http:request-connection protocol="HTTPS" host="\${gateway.host}" port="443"/>
</http:request-config>

<flow name="card-settlement-flow">
  <!-- stands in for the Service Bus receiver of the worker -->
  <scheduler doc:name="Receive payment (PeekLock)">
    <scheduling-strategy><fixed-frequency frequency="1000"/></scheduling-strategy>
  </scheduler>
  <set-variable variableName="paymentId" value="#[payload.paymentId]"/>
  <http:request config-ref="Gateway_Request_Config" method="POST" path="/charges" responseTimeout="60000">
    <http:body>#[output application/json --- { paymentId: vars.paymentId, amount: payload.amount }]</http:body>
  </http:request>
  <logger level="INFO" message="Charged payment #[vars.paymentId]"/>
</flow>`

const DL_FIXED = `<global-property name="sb.queue" value="payments"/>
<global-property name="sb.receiveMode" value="PeekLock"/>
<global-property name="sb.autoLockRenewal" value="true"/>

<http:request-config name="Gateway_Request_Config">
  <http:request-connection protocol="HTTPS" host="\${gateway.host}" port="443"/>
</http:request-config>

<flow name="card-settlement-flow">
  <!-- stands in for the Service Bus receiver of the worker -->
  <scheduler doc:name="Receive payment (PeekLock)">
    <scheduling-strategy><fixed-frequency frequency="1000"/></scheduling-strategy>
  </scheduler>
  <set-variable variableName="paymentId" value="#[payload.paymentId]"/>
  <db:select config-ref="Settlement_DB_Config" target="charged">
    <db:sql>SELECT payment_id FROM settlements WHERE payment_id = :paymentId</db:sql>
    <db:input-parameters>#[{ paymentId: vars.paymentId }]</db:input-parameters>
  </db:select>
  <choice>
    <when expression="#[isEmpty(vars.charged)]">
      <http:request config-ref="Gateway_Request_Config" method="POST" path="/charges" responseTimeout="60000">
        <http:body>#[output application/json --- { paymentId: vars.paymentId, amount: payload.amount }]</http:body>
      </http:request>
      <logger level="INFO" message="Charged payment #[vars.paymentId]"/>
    </when>
    <otherwise>
      <logger level="INFO" message="Payment #[vars.paymentId] charged already, not charged again"/>
    </otherwise>
  </choice>
</flow>`

// p-amq-prefetch: the default prefetch of 1000 lets the first replica take the whole backlog
const AP_BROKEN = `<jms:config name="JMS_Config">
  <jms:active-mq-connection username="\${jms.user}" password="\${jms.password}">
    <jms:factory-configuration brokerUrl="tcp://amq.brightmart.lab:61616"/>
  </jms:active-mq-connection>
</jms:config>

<http:request-config name="Renderer_Request_Config">
  <http:request-connection protocol="HTTPS" host="\${render.host}" port="443"/>
</http:request-config>

<flow name="invoice-render-flow">
  <jms:listener config-ref="JMS_Config" destination="INVOICES.RENDER" ackMode="AUTO"/>
  <set-variable variableName="invoiceId" value="#[payload.invoiceId]"/>
  <http:request config-ref="Renderer_Request_Config" method="POST" path="/pdf"/>
  <logger level="INFO" message="Rendered invoice #[vars.invoiceId]"/>
</flow>`

const AP_FIXED = AP_BROKEN.replace('brokerUrl="tcp://amq.brightmart.lab:61616"', 'brokerUrl="tcp://amq.brightmart.lab:61616?jms.prefetchPolicy.queuePrefetch=1"')

// p-amq-store-full: every order is copied to a queue nobody reads, and a full broker hangs the API
const SF_BROKEN = `<jms:config name="JMS_Config">
  <jms:active-mq-connection username="\${jms.user}" password="\${jms.password}">
    <jms:factory-configuration brokerUrl="failover:(tcp://amq1.brightmart.lab:61616,tcp://amq2.brightmart.lab:61616)"/>
  </jms:active-mq-connection>
</jms:config>

<flow name="post-orders-flow">
  <http:listener config-ref="Orders_Listener_Config" path="/orders" allowedMethods="POST">
    <http:response statusCode="#[vars.httpStatus default 201]"/>
    <http:error-response statusCode="#[vars.httpStatus default 500]"/>
  </http:listener>
  <jms:publish config-ref="JMS_Config" destination="ORDERS.IN">
    <jms:message><jms:body>#[payload]</jms:body></jms:message>
  </jms:publish>
  <jms:publish config-ref="JMS_Config" destination="ORDERS.AUDIT">
    <jms:message><jms:body>#[payload]</jms:body></jms:message>
  </jms:publish>
  <set-payload value='{"status":"RECEIVED"}' mimeType="application/json"/>
</flow>`

const SF_FIXED = `<jms:config name="JMS_Config">
  <jms:active-mq-connection username="\${jms.user}" password="\${jms.password}">
    <jms:factory-configuration brokerUrl="failover:(tcp://amq1.brightmart.lab:61616,tcp://amq2.brightmart.lab:61616)"/>
  </jms:active-mq-connection>
</jms:config>

<flow name="post-orders-flow">
  <http:listener config-ref="Orders_Listener_Config" path="/orders" allowedMethods="POST">
    <http:response statusCode="#[vars.httpStatus default 201]"/>
    <http:error-response statusCode="#[vars.httpStatus default 500]"/>
  </http:listener>
  <jms:publish config-ref="JMS_Config" destination="ORDERS.IN">
    <jms:message><jms:body>#[payload]</jms:body></jms:message>
  </jms:publish>
  <set-payload value='{"status":"RECEIVED"}' mimeType="application/json"/>
  <error-handler>
    <on-error-propagate type="JMS:PUBLISHING" doc:name="Broker refuses the order">
      <set-variable variableName="httpStatus" value="503"/>
      <set-payload value='{"message":"The order was not accepted. Try again later."}' mimeType="application/json"/>
    </on-error-propagate>
  </error-handler>
</flow>`

// p-xml-error-handler: a catch all on-error-continue answers 200 and logs nothing
const EH_HEAD = `<http:listener-config name="Orders_Listener_Config">
  <http:listener-connection host="0.0.0.0" port="\${http.port}"/>
</http:listener-config>

<http:request-config name="Warehouse_Request_Config">
  <http:request-connection protocol="HTTPS" host="\${warehouse.host}" port="443"/>
</http:request-config>

<flow name="post-orders-flow">
  <http:listener config-ref="Orders_Listener_Config" path="/api/orders" allowedMethods="POST" doc:name="POST /orders">
    <http:response statusCode="#[vars.httpStatus default 200]"/>
    <http:error-response statusCode="#[vars.httpStatus default 500]">
      <http:body><![CDATA[#[payload]]]></http:body>
    </http:error-response>
  </http:listener>
  <flow-ref name="check-customer"/>
  <http:request method="POST" config-ref="Warehouse_Request_Config" path="/wms/orders" doc:name="Send to warehouse"/>
  <ee:transform doc:name="Order accepted">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ orderId: payload.orderId, status: "ACCEPTED" }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
`
const EH_TAIL = `</flow>

<sub-flow name="check-customer">
  <choice>
    <when expression="#[not (['C-100', 'C-200', 'C-300'] contains payload.customerId)]">
      <raise-error type="APP:NOT_FOUND" description="Customer not found"/>
    </when>
  </choice>
</sub-flow>`

const EH_BROKEN = `${EH_HEAD}  <error-handler>
    <on-error-continue type="ANY" logException="false" enableNotifications="false"/>
  </error-handler>
${EH_TAIL}`

const EH_FIXED = `${EH_HEAD}  <error-handler>
    <on-error-continue type="APP:NOT_FOUND" doc:name="Unknown customer">
      <set-variable variableName="httpStatus" value="404"/>
      <ee:transform doc:name="Not found body">
        <ee:message>
          <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ message: "Customer not found" }]]></ee:set-payload>
        </ee:message>
      </ee:transform>
    </on-error-continue>
    <on-error-propagate type="HTTP:SERVICE_UNAVAILABLE, HTTP:CONNECTIVITY" doc:name="Backend failed">
      <set-variable variableName="httpStatus" value="502"/>
      <ee:transform doc:name="Error body">
        <ee:message>
          <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ message: "The order was not saved. The warehouse system did not answer.", error: error.description }]]></ee:set-payload>
        </ee:message>
      </ee:transform>
    </on-error-propagate>
  </error-handler>
${EH_TAIL}`

// p-xml-transaction: header and lines commit one by one, and the warehouse call sits in between
const TXN_HEAD = `<db:config name="Orders_DB">
  <db:mssql-connection host="\${db.host}" port="1433" databaseName="ORDERS" user="\${db.user}" password="\${db.password}"/>
</db:config>

<http:request-config name="Warehouse_Request_Config">
  <http:request-connection protocol="HTTPS" host="\${warehouse.host}" port="443"/>
</http:request-config>

<flow name="save-order-flow">
  <http:listener config-ref="Store_Listener_Config" path="/api/orders" allowedMethods="POST"/>
  <set-variable variableName="orderId" value="#[uuid()]"/>
`
const TXN_HEADER = `<db:insert config-ref="Orders_DB" doc:name="Insert order header">
  <db:sql>INSERT INTO ORDER_HEADER (ORDER_ID, CUSTOMER_ID) VALUES (:orderId, :customerId)</db:sql>
  <db:input-parameters>#[{ orderId: vars.orderId, customerId: payload.customerId }]</db:input-parameters>
</db:insert>
`
const TXN_RESERVE = `<until-successful maxRetries="5" millisBetweenRetries="10000" doc:name="Retry warehouse">
  <http:request method="POST" config-ref="Warehouse_Request_Config" path="/wms/reservations"/>
</until-successful>
`
const TXN_LINES = `<foreach collection="#[payload.lines]" doc:name="For each line">
  <db:insert config-ref="Orders_DB" doc:name="Insert order line">
    <db:sql>INSERT INTO ORDER_LINE (ORDER_ID, LINE_NO, SKU, QTY) VALUES (:orderId, :lineNo, :sku, :qty)</db:sql>
    <db:input-parameters>#[{ orderId: vars.orderId, lineNo: vars.counter, sku: payload.sku, qty: payload.qty }]</db:input-parameters>
  </db:insert>
</foreach>
`
const TXN_TAIL = `  <error-handler>
    <on-error-propagate type="DB:QUERY_EXECUTION">
      <set-variable variableName="httpStatus" value="400"/>
    </on-error-propagate>
  </error-handler>
</flow>`
const pad = (text, n) => text.replace(/^(?=.)/gm, ' '.repeat(n))

const TXN_BROKEN = `${TXN_HEAD}${pad(TXN_HEADER + TXN_RESERVE + TXN_LINES, 2)}${TXN_TAIL}`
const TXN_FIXED = `${TXN_HEAD}  <try transactionalAction="ALWAYS_BEGIN" doc:name="Save order">
${pad(TXN_HEADER + TXN_LINES, 4)}  </try>
${pad(TXN_RESERVE, 2)}${TXN_TAIL}`

const RAW = {
  'p-kafka-consumer-lag': {
    after: 'What limits the speed',
    app: 'warehouse-pick-consumer',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project warehouse-pick-consumer is open, and the Task tab says how fast the warehouse must see an order. Open the flow in Configuration XML and read how many consumers the listener starts in the group and what each record costs. Change the listener to match the topic, then scale the app in the console.',
    brief: 'warehouse-pick-consumer reads the orders of `orders.v1`, a topic of 6 partitions, in the consumer group `warehouse-pick` and sends each one to the pick system. Since the sale, orders come in at 12 a minute and the pick lists are half an hour behind, with the lag growing on every partition.\n\nChange the listener so that the app can read all 6 partitions at the same time, one consumer for each partition, and no more consumers than the topic has partitions. Keep the group, the topic and the call to the pick system.',
    xml: KL_BROKEN,
    fixed: KL_FIXED,
    checks: [
      { label: 'The listener starts one consumer for each of the 6 partitions', has: '<kafka:message-listener[^>]*numberOfConsumers="6"' },
      { label: 'No consumer is left without a partition', not: 'numberOfConsumers="([7-9]|[1-9][0-9]+)"' },
      { label: 'The group and the topic stay as they are', has: 'groupId="warehouse-pick".*topic="orders\\.v1"' },
      { label: 'The flow still sends each order to the pick system', has: '<http:request[^>]*/pick-lists' },
    ],
  },

  'p-sb-sessions': {
    after: 'Why the totals are low',
    app: 'sb-invoice-totals-worker',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project sb-invoice-totals-worker is open, and the Task tab says what Finance sees. Open the flow in Configuration XML and read which queue the worker receives from, whether it asks for sessions and what the session ID of a message is. Change the worker so that the lines of one invoice stay together, then create the new queue and switch the apps in the console.',
    brief: 'sb-invoice-totals-worker runs on 3 replicas. It adds each InvoiceLine to the total of its invoice in the ERP and posts the invoice on InvoiceClosed. The lines of one invoice go to different replicas at the same time, so lines are lost and many totals are too low.\n\nChange the worker so that it reads from the new queue `invoice-lines-ordered`, which requires sessions, receives as a session receiver, and uses the invoice ID as the session ID of each message. Keep the update of the total and the posting of the invoice.',
    xml: SS_BROKEN,
    fixed: SS_FIXED,
    checks: [
      { label: 'The worker reads from the new queue invoice-lines-ordered', has: 'name="sb\\.queue" value="invoice-lines-ordered"' },
      { label: 'The worker receives sessions', has: 'name="sb\\.sessions" value="true"' },
      { label: 'The session ID of a message is the invoice ID', has: 'variableName="sbSessionId" value="#\\[payload\\.invoiceId\\]"' },
      { label: 'The old queue is no longer used', not: 'value="invoice-lines"' },
      { label: 'The flow still adds the lines to the total', has: '<db:update[^>]*>.*SET total = total \\+ :amount' },
    ],
  },

  'p-sb-dead-letter': {
    after: 'Why lock lost and why twice',
    app: 'sb-card-settlement-worker',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project sb-card-settlement-worker is open, and the Task tab tells what the customers see. Open the flow in Configuration XML and read how the worker takes a payment, how long the charge runs and what happens when the same payment comes a second time. Change the flow so that a repeated payment does no harm, then set the lock on the queue in the console.',
    brief: 'sb-card-settlement-worker takes each payment of `payments` with PeekLock and charges the card at the gateway, which takes about 45 seconds. The lock of the queue ends after 30 seconds, the message comes again, and the card is charged a second time. After 10 deliveries the message lands in the dead letter queue.\n\nChange the flow so that the lock is renewed while the charge runs and so that a payment that is charged already is not charged again, only logged. Keep PeekLock and the call to the gateway for a payment that is new.',
    xml: DL_BROKEN,
    fixed: DL_FIXED,
    checks: [
      { label: 'The listener renews the lock while the flow runs', has: 'name="sb\\.autoLockRenewal" value="true"' },
      { label: 'The worker keeps PeekLock, a failure must not lose a payment', has: 'name="sb\\.receiveMode" value="PeekLock"' },
      { label: 'The flow looks up the payment in the settlement records first', has: '<db:select[^>]*>.*FROM settlements WHERE payment_id' },
      { label: 'A payment that is charged already skips the gateway', has: '<choice>.*isEmpty\\(vars\\.charged\\).*<http:request' },
      { label: 'The receive mode is not ReceiveAndDelete', not: 'ReceiveAndDelete' },
    ],
  },

  'p-amq-prefetch': {
    after: 'Why two replicas sit idle',
    app: 'invoice-pdf-renderer',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project invoice-pdf-renderer is open, and the Task tab says what billing needs by 08:30. Open the flow in Configuration XML and read the connection of the JMS config: which broker URL it uses and how many messages a consumer may take ahead of time. Change the connection so that slow work is shared, then apply the same URL in the console.',
    brief: 'invoice-pdf-renderer runs on 3 replicas and renders one PDF in about 30 seconds from the queue `INVOICES.RENDER`, which holds 200 invoice jobs. Only the replica that connected first works, the other two get nothing.\n\nChange the connection so that each consumer holds one job at a time and the three replicas share the queue. Keep the listener on `INVOICES.RENDER` and the call that renders the PDF.',
    xml: AP_BROKEN,
    fixed: AP_FIXED,
    checks: [
      { label: 'The broker URL sets the prefetch of a queue consumer to 1', has: 'brokerUrl="[^"]*\\?jms\\.prefetchPolicy\\.queuePrefetch=1"' },
      { label: 'No consumer is allowed to hold a backlog', not: 'queuePrefetch=([2-9]|[1-9][0-9]+)' },
      { label: 'The listener stays on INVOICES.RENDER', has: '<jms:listener[^>]*destination="INVOICES\\.RENDER"' },
      { label: 'The flow still renders the PDF', has: '<http:request[^>]*/pdf' },
    ],
  },

  'p-amq-store-full': {
    after: 'Find what fills the store',
    app: 'order-intake-api',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-intake-api is open, and the Task tab says what the web shop sees. Open the flow in Configuration XML and read which queues the flow publishes to and what the caller gets when the broker does not accept a message. Change the flow so that it stops filling a queue nobody reads, then clean the broker in the console.',
    brief: 'order-intake-api publishes each web order to `ORDERS.IN`. It also copies every order to `ORDERS.AUDIT`, whose reader was retired three weeks ago, so the queue grew until the store of the broker was full. Now every POST /orders waits 30 seconds and ends in a gateway timeout.\n\nChange the flow so that it no longer copies orders to `ORDERS.AUDIT` and so that a broker that refuses a message gives the caller a 503 with a message, not a long wait and a 500. Keep the publish to `ORDERS.IN`.',
    xml: SF_BROKEN,
    fixed: SF_FIXED,
    checks: [
      { label: 'The flow no longer copies orders to ORDERS.AUDIT', not: 'destination="ORDERS\\.AUDIT"' },
      { label: 'The flow still publishes each order to ORDERS.IN', has: '<jms:publish[^>]*destination="ORDERS\\.IN"' },
      { label: 'A failed publish is handled in an error handler', has: '<on-error-propagate[^>]*type="JMS:PUBLISHING"' },
      { label: 'The caller gets a 503 when the broker does not accept the order', has: 'variableName="httpStatus" value="503"' },
    ],
  },

  'p-xml-error-handler': {
    after: 'What the shop sees',
    app: 'brightmart-order-intake-api',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project brightmart-order-intake-api is open, and the Task tab says what the shop sees today. Open the flow in Configuration XML and read the error handler of post-orders-flow: which handler catches the failure of the warehouse call, what it logs and what the listener answers. Change the error handler so that callers see the truth, then deploy in the Flow editor of the console.',
    brief: 'brightmart-order-intake-api sends each order to the warehouse system. When the warehouse refuses a call, the shop gets 200 and the order is lost, and nothing is in the log.\n\nChange the error handler of `post-orders-flow` so that a failure of the warehouse (HTTP:SERVICE_UNAVAILABLE, HTTP:CONNECTIVITY) ends the flow as failed with status 502 and a JSON body that says the order was not saved. An unknown customer (APP:NOT_FOUND) stays a handled case with status 404. Keep the call to the warehouse and the check of the customer.',
    xml: EH_BROKEN,
    fixed: EH_FIXED,
    checks: [
      { label: 'A failure of the warehouse ends the flow as failed', has: '<on-error-propagate[^>]*type="HTTP:SERVICE_UNAVAILABLE' },
      { label: 'The caller gets a 502 for it', has: 'variableName="httpStatus" value="502"' },
      { label: 'An unknown customer is a handled case with a 404', has: '<on-error-continue[^>]*type="APP:NOT_FOUND"[^>]*>.*variableName="httpStatus" value="404"' },
      { label: 'No catch all handler hides failures as success', not: '<on-error-continue[^>]*type="ANY"' },
      { label: 'Errors are logged again', not: 'logException="false"' },
      { label: 'The flow still sends the order to the warehouse', has: '<http:request[^>]*/wms/orders' },
    ],
  },

  'p-xml-transaction': {
    after: 'Why a header stays without lines',
    app: 'brightmart-order-store-sapi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project brightmart-order-store-sapi is open, and the Task tab says what Finance finds. Open the flow in Configuration XML and read the order of the steps of save-order-flow: the inserts, the warehouse call and what surrounds them. Change the flow so that an order is saved whole or not at all, and deploy it in the Flow editor of the console.',
    brief: 'brightmart-order-store-sapi writes one row to ORDER_HEADER and one row per line to ORDER_LINE, and reserves the stock at the warehouse. A line without a quantity fails, and the header of that order stays in the table with no lines.\n\nChange the flow so that the header and all lines are saved in one transaction on the same database config and a failed line rolls the whole order back. The call to the warehouse must not run inside that transaction, because its retries keep rows locked for the dashboard. Keep the reservation and the 400 for bad data.',
    xml: TXN_BROKEN,
    fixed: TXN_FIXED,
    checks: [
      { label: 'The order is saved in a transaction that begins in the flow', has: '<try[^>]*transactionalAction="ALWAYS_BEGIN"' },
      { label: 'The header and the lines are inside that transaction', has: '<try[^>]*ALWAYS_BEGIN[^>]*>.*ORDER_HEADER.*ORDER_LINE.*</try>' },
      { label: 'The warehouse call is not inside the transaction', not: '<try[^>]*>(?:(?!</try>).)*(until-successful|Warehouse_Request_Config)' },
      { label: 'The failure of a line leaves the transaction', not: '<on-error-continue' },
      { label: 'The flow still reserves the stock', has: '<until-successful[^>]*>.*/wms/reservations' },
    ],
  },
}

const OPTS = {
  'p-kafka-consumer-lag': { global: ['group and the topic'] },
  'p-sb-sessions': { global: ['new queue', 'receives sessions', 'old queue'] },
  'p-sb-dead-letter': { global: ['renews the lock', 'keeps PeekLock', 'ReceiveAndDelete'] },
  'p-amq-prefetch': { global: ['prefetch', 'hold a backlog'] },
  'p-amq-store-full': {},
  'p-xml-error-handler': {},
  'p-xml-transaction': {},
}

export const FIX = projectsOf(RAW, OPTS)
