// Studio fix tasks of the labs of ActiveMQ, Kafka, Email and the scaling and observability labs that have a fault in a flow.

import { wrapMule } from '../../studio/lab-task.js'

// ---- The project around the flow --------------------------------------------------------------------------------------------
// Every entry below holds the flow with the fault as one piece of XML. asProject() turns it into a small project: the main
// file keeps the flows, global.xml takes the configurations and the properties, common.xml holds shared sub-flows,
// error-handling.xml the global error handler and config.yaml the values of the properties.
const MULE = 'src/main/mule/'
const COMMON = `${MULE}common.xml`
const SOURCE = /<(scheduler|[\w-]+:[\w-]*listener(?:-imap|-pop3)?)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/
const TRANSFORM = /<ee:transform\b[\s\S]*?<\/ee:transform>/

const configOf = (name) => {
  const p = name.split('_')[0].toLowerCase()
  if (/Listener_Config$/.test(name)) return `<http:listener-config name="${name}">\n  <http:listener-connection host="\${http.host}" port="\${http.port}"/>\n</http:listener-config>`
  if (/^IMAP/i.test(name)) return `<email:imap-config name="${name}">\n  <email:imaps-connection host="mail.brightmart.lab" port="993" user="orders@brightmart.example" password="\${mail.password}"/>\n</email:imap-config>`
  if (/_DB(_Config)?$/.test(name)) return `<db:config name="${name}">\n  <db:mssql-connection host="\${${p}.db.host}" port="1433" databaseName="\${${p}.db.name}" user="\${${p}.db.user}" password="\${${p}.db.password}"/>\n</db:config>`
  return `<http:request-config name="${name}">\n  <http:request-connection protocol="HTTPS" host="\${${p}.host}" port="443"/>\n</http:request-config>`
}

const valueOf = (parts) => {
  const a = parts[0]
  const leaf = parts[parts.length - 1]
  if (a === 'http') return leaf === 'port' ? '8081' : '0.0.0.0'
  if (leaf === 'host') return `${a}.brightmart.example`
  if (leaf === 'user') return `svc-${a}`
  if (leaf === 'password') return '![c2VjcmV0]'
  if (leaf === 'name') return a
  if (leaf === 'bootstrap') return 'kafka1.brightmart.lab:9092,kafka2.brightmart.lab:9092'
  if (leaf === 'url') return 'tcp://amq.brightmart.lab:61616'
  return 'change-me'
}

const yamlOf = (keys) => {
  const tree = {}
  for (const k of ['http.host', 'http.port', ...keys]) {
    const parts = k.split('.')
    let at = tree
    parts.slice(0, -1).forEach((x) => { at = at[x] = typeof at[x] === 'object' ? at[x] : {} })
    at[parts[parts.length - 1]] = valueOf(parts)
  }
  const dump = (t, pad) => Object.entries(t).map(([k, v]) => (typeof v === 'object' ? `${pad}${k}:\n${dump(v, `${pad}  `)}` : `${pad}${k}: "${v}"\n`)).join('')
  return dump(tree, '')
}

const split = (xml) => {
  const i = xml.search(/<(?:sub-)?flow\s/)
  return { head: xml.slice(0, i).trim(), flows: xml.slice(i) }
}

const LAYOUT = 'The project has a main file, a global file with the properties and the connector configurations, a common file with shared sub-flows, an error handling file and config.yaml in the resources folder.'
const KEEP = [
  { label: 'global.xml still loads config.yaml with configuration-properties', in: 'global.xml', has: '<configuration-properties[^>]*config\\.yaml' },
  { label: 'The main flow still calls the shared sub-flow log-with-correlation-id', has: '<flow-ref name="log-with-correlation-id"' },
  { label: 'The global error handler is still in error-handling.xml', in: 'error-handling.xml', has: '<error-handler name="Global_Error_Handler"' },
  { label: 'config.yaml still sets the HTTP port', in: 'config.yaml', has: 'port:' },
]

// opts: { lift: name of the sub-flow that takes the first Transform Message of the flow, global: [label parts of the checks that read global.xml] }
export function asProject(cfg, opts = {}) {
  const parts = [split(cfg.xml), split(cfg.fixed)]
  const defined = new Set(parts.flatMap((x) => [...x.head.matchAll(/\bname="([^"]+)"/g)].map((m) => m[1])))
  const used = [...new Set(parts.flatMap((x) => [...(x.head + x.flows).matchAll(/(?:config-ref|objectStore)="([^"]+)"/g)].map((m) => m[1])))]
  const generated = used.filter((n) => !defined.has(n)).map(configOf)
  const keys = [...new Set(parts.flatMap((x) => [...(x.head + x.flows + generated.join('')).matchAll(/\$\{([\w.]+)\}/g)].map((m) => m[1])))]
  const yaml = yamlOf(keys)
  const make = ({ head, flows }) => {
    const lifted = opts.lift ? flows.match(TRANSFORM)?.[0] : null
    const main = (lifted ? flows.replace(TRANSFORM, `<flow-ref name="${opts.lift}"/>`) : flows).replace(SOURCE, (s) => `${s}\n  <flow-ref name="log-with-correlation-id"/>`)
    return {
      main,
      files: {
        [`${MULE}global.xml`]: wrapMule(`<configuration-properties file="config.yaml"/>\n<configuration defaultErrorHandler-ref="Global_Error_Handler"/>\n\n${[head, ...generated].filter(Boolean).join('\n\n')}\n\n<sub-flow name="log-with-correlation-id">\n  <logger level="INFO" message="#['[' ++ correlationId ++ '] ' ++ flow.name]"/>\n</sub-flow>`),
        [COMMON]: wrapMule(`<sub-flow name="start-run">\n  <set-variable variableName="runId" value="#[uuid()]"/>\n  <set-variable variableName="startedAt" value="#[now()]"/>\n</sub-flow>\n\n<sub-flow name="audit-run">\n  <logger level="INFO" message="#['Run ' ++ vars.runId ++ ' of ${cfg.app} ended']"/>\n</sub-flow>${lifted ? `\n\n<sub-flow name="${opts.lift}">\n  ${lifted}\n</sub-flow>` : ''}`),
        [`${MULE}error-handling.xml`]: wrapMule(`<error-handler name="Global_Error_Handler">\n  <on-error-propagate enableNotifications="true" logException="true" type="ANY">\n    <logger level="ERROR" message="#['Unhandled ' ++ error.errorType.identifier ++ ' in ' ++ flow.name]"/>\n  </on-error-propagate>\n</error-handler>`),
        'src/main/resources/config.yaml': yaml,
      },
    }
  }
  const [before, after] = parts.map(make)
  const changed = Object.fromEntries(Object.entries(after.files).filter(([k, v]) => v !== before.files[k]))
  return {
    ...cfg,
    how: cfg.how.replace(/Open the (page )?flow in Configuration XML/, 'Look through the files of the project in Configuration XML'),
    brief: `${cfg.brief}\n\n${LAYOUT}`,
    xml: before.main,
    fixed: after.main,
    files: before.files,
    ...(Object.keys(changed).length && { fixedFiles: changed }),
    checks: [...cfg.checks.map((c) => ((opts.global ?? []).some((g) => c.label.includes(g)) ? { ...c, in: 'global.xml' } : c)), ...KEEP],
  }
}

export const projectsOf = (raw, opts) => Object.fromEntries(Object.entries(raw).map(([id, cfg]) => [id, asProject(cfg, opts[id])]))

// See studio-fix.js for the shape of an entry.

// p-jms-transaction: the order is booked, the confirmation fails, and the handler hides the failure
const TX_BROKEN = `<jms:config name="JMS_Config">
  <jms:active-mq-connection username="\${jms.user}" password="\${jms.password}">
    <jms:factory-configuration brokerUrl="\${jms.url}"/>
  </jms:active-mq-connection>
</jms:config>

<flow name="order-ledger-flow">
  <jms:listener config-ref="JMS_Config" destination="ORDERS.IN" ackMode="AUTO"/>
  <ee:transform doc:name="Order JSON to object">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
payload]]></ee:set-payload></ee:message>
  </ee:transform>
  <set-variable variableName="order" value="#[payload]"/>
  <db:insert config-ref="Orders_DB_Config">
    <db:sql>INSERT INTO orders (order_id, total) VALUES (:id, :total)</db:sql>
    <db:input-parameters>#[{ id: payload.orderId, total: payload.total }]</db:input-parameters>
  </db:insert>
  <jms:publish config-ref="JMS_Config" destination="ORDERS.REPLY">
    <jms:message><jms:body>#[output application/json --- { orderId: vars.order.orderId, status: "BOOKED" }]</jms:body></jms:message>
  </jms:publish>
  <logger level="INFO" message="Order #[vars.order.orderId] booked and confirmed"/>
  <error-handler>
    <on-error-continue type="JMS:PUBLISHING, JMS:CONNECTIVITY">
      <logger level="ERROR" message="Confirmation not sent for order #[vars.order.orderId]"/>
    </on-error-continue>
  </error-handler>
</flow>`

const TX_FIXED = TX_BROKEN.replace('destination="ORDERS.IN" ackMode="AUTO"/>', 'destination="ORDERS.IN" ackMode="AUTO" transactionalAction="ALWAYS_BEGIN"/>')
  .replace('<jms:publish config-ref="JMS_Config" destination="ORDERS.REPLY">', '<jms:publish config-ref="JMS_Config" destination="ORDERS.REPLY" transactionalAction="ALWAYS_JOIN">')
  .replace('<on-error-continue type="JMS:PUBLISHING, JMS:CONNECTIVITY">', '<on-error-propagate type="JMS:PUBLISHING, JMS:CONNECTIVITY">')
  .replace('</on-error-continue>', '</on-error-propagate>')

// p-jms-durable: a plain topic subscription that does not exist while the app is down
const DUR_BROKEN = `<jms:config name="JMS_Artemis_Config">
  <jms:generic-connection connectionFactory="artemisConnectionFactory" username="\${jms.user}" password="\${jms.password}" specification="JMS_1_1"/>
</jms:config>

<flow name="stock-sync-flow">
  <jms:listener config-ref="JMS_Artemis_Config" destination="STOCK.EVENTS">
    <jms:consumer-type>
      <jms:topic-consumer/>
    </jms:consumer-type>
  </jms:listener>
  <ee:transform doc:name="Event to row">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ sku: payload.sku, delta: payload.delta }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:update config-ref="Warehouse_DB_Config" target="updated">
    <db:sql>UPDATE stock SET qty = qty + :delta WHERE sku = :sku</db:sql>
    <db:input-parameters>#[payload]</db:input-parameters>
  </db:update>
  <logger level="INFO" message="Applied stock change for #[payload.sku]"/>
</flow>`

const DUR_FIXED = DUR_BROKEN.replace('specification="JMS_1_1"', 'specification="JMS_2_0"').replace('<jms:topic-consumer/>', '<jms:topic-consumer durable="true" shared="true" subscriptionName="stock-sync"/>')

// p-amq-failover: one broker address and no reconnection
const FO_BROKEN = `<jms:config name="JMS_Config">
  <jms:active-mq-connection username="\${jms.user}" password="\${jms.password}">
    <jms:factory-configuration brokerUrl="tcp://amq.brightmart.lab:61616"/>
  </jms:active-mq-connection>
</jms:config>

<flow name="parcel-tracking-flow">
  <jms:listener config-ref="JMS_Config" destination="PARCEL.EVENTS" ackMode="AUTO"/>
  <ee:transform doc:name="Scan to row">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ parcelId: payload.parcelId, depot: payload.depot, scannedAt: payload.scannedAt }]]></ee:set-payload></ee:message>
  </ee:transform>
  <db:insert config-ref="Tracking_DB_Config">
    <db:sql>INSERT INTO parcel_scans (parcel_id, depot, scanned_at) VALUES (:parcelId, :depot, :scannedAt)</db:sql>
    <db:input-parameters>#[payload]</db:input-parameters>
  </db:insert>
  <logger level="INFO" message="Parcel scan saved"/>
</flow>`

const FO_FIXED = FO_BROKEN.replace(
  `<jms:active-mq-connection username="\${jms.user}" password="\${jms.password}">
    <jms:factory-configuration brokerUrl="tcp://amq.brightmart.lab:61616"/>
  </jms:active-mq-connection>`,
  `<jms:active-mq-connection username="\${jms.user}" password="\${jms.password}">
    <reconnection><reconnect-forever frequency="5000"/></reconnection>
    <jms:factory-configuration brokerUrl="failover:(tcp://amq1.brightmart.lab:61616,tcp://amq2.brightmart.lab:61616)?randomize=false"/>
  </jms:active-mq-connection>`,
)

// p-kafka-rebalance: a batch listener that commits at the end, and an invoice that is posted without a look
const KR_BROKEN = `<kafka:consumer-config name="Kafka_Consumer_Config">
  <kafka:consumer-plaintext-connection bootstrapServers="\${kafka.bootstrap}" groupId="erp-invoicing">
    <kafka:topic-subscription-patterns>
      <kafka:topic-subscription-pattern topic="store-orders.v1"/>
    </kafka:topic-subscription-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="erp-invoice-flow">
  <kafka:batch-message-listener config-ref="Kafka_Consumer_Config" ackMode="AUTO"/>
  <foreach>
    <set-variable variableName="orderId" value="#[payload.value.orderId]"/>
    <http:request config-ref="ERP_Request_Config" method="POST" path="/invoices">
      <http:body>#[output application/json --- { orderId: vars.orderId, lines: payload.value.lines }]</http:body>
    </http:request>
    <logger level="INFO" message="Invoiced order #[vars.orderId]"/>
  </foreach>
</flow>`

const KR_FIXED = `<kafka:consumer-config name="Kafka_Consumer_Config">
  <kafka:consumer-plaintext-connection bootstrapServers="\${kafka.bootstrap}" groupId="erp-invoicing">
    <kafka:topic-subscription-patterns>
      <kafka:topic-subscription-pattern topic="store-orders.v1"/>
    </kafka:topic-subscription-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="erp-invoice-flow">
  <kafka:message-listener config-ref="Kafka_Consumer_Config" ackMode="MANUAL"/>
  <set-variable variableName="orderId" value="#[payload.orderId]"/>
  <set-variable variableName="record" value="#[payload]"/>
  <http:request config-ref="ERP_Request_Config" method="GET" path="/invoices">
    <http:query-params>#[{ orderId: vars.orderId }]</http:query-params>
  </http:request>
  <set-variable variableName="existing" value="#[payload]"/>
  <choice>
    <when expression="#[isEmpty(vars.existing)]">
      <http:request config-ref="ERP_Request_Config" method="POST" path="/invoices">
        <http:body>#[output application/json --- { orderId: vars.orderId, lines: vars.record.lines }]</http:body>
      </http:request>
      <logger level="INFO" message="Invoiced order #[vars.orderId]"/>
    </when>
    <otherwise>
      <logger level="INFO" message="Order #[vars.orderId] has an invoice, skipped"/>
    </otherwise>
  </choice>
  <kafka:commit config-ref="Kafka_Consumer_Config"/>
</flow>`

// p-kafka-min-isr: a producer that waits for nobody
const ISR_BROKEN = `<kafka:producer-config name="Kafka_Producer_Config">
  <kafka:producer-plaintext-connection bootstrapServers="\${kafka.bootstrap}"/>
</kafka:producer-config>

<flow name="stock-publish-flow">
  <scheduler><scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy></scheduler>
  <db:select config-ref="Stock_DB_Config">
    <db:sql>SELECT sku, qty FROM stock_changes WHERE sent = 0</db:sql>
  </db:select>
  <foreach>
    <kafka:publish config-ref="Kafka_Producer_Config" topic="stock.v1" key="#[payload.sku]">
      <kafka:message><kafka:body>#[output application/json --- payload]</kafka:body></kafka:message>
    </kafka:publish>
    <logger level="INFO" message="Published stock change #[payload.sku]"/>
    <db:update config-ref="Stock_DB_Config">
      <db:sql>UPDATE stock_changes SET sent = 1 WHERE sku = :sku</db:sql>
      <db:input-parameters>#[{ sku: payload.sku }]</db:input-parameters>
    </db:update>
  </foreach>
</flow>`

const ISR_FIXED = ISR_BROKEN.replace(
  '<kafka:producer-plaintext-connection bootstrapServers="${kafka.bootstrap}"/>',
  '<kafka:producer-plaintext-connection bootstrapServers="${kafka.bootstrap}" acks="ALL"/>',
)

// p-mail-imap-listener: the mail is deleted when it is read, and nothing handles a failure
const IMAP_BROKEN = `<email:imap-config name="IMAP_Config">
  <email:imaps-connection host="mail.brightmart.lab" port="993" user="orders@brightmart.example" password="\${mail.password}"/>
</email:imap-config>

<flow name="order-mail-flow">
  <email:listener-imap config-ref="IMAP_Config" folder="INBOX" deleteAfterRetrieve="true">
    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>
  </email:listener-imap>
  <ee:transform doc:name="Mail text to order">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  po: (payload.body.text match /PO: (\\S+)/)[1],
  qty: (payload.body.text match /Qty: (\\d+)/)[1] as Number
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Orders_Request_Config" method="POST" path="/orders"/>
  <logger level="INFO" message="Order mail handled"/>
  <error-handler>
    <on-error-continue type="ANY">
      <logger level="ERROR" message="Order mail failed: #[error.description]"/>
    </on-error-continue>
  </error-handler>
</flow>`

const IMAP_FIXED = `<email:imap-config name="IMAP_Config">
  <email:imaps-connection host="mail.brightmart.lab" port="993" user="orders@brightmart.example" password="\${mail.password}"/>
</email:imap-config>

<flow name="order-mail-flow">
  <email:listener-imap config-ref="IMAP_Config" folder="INBOX" deleteAfterRetrieve="false">
    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>
  </email:listener-imap>
  <set-variable variableName="mailId" value="#[attributes.id]"/>
  <idempotent-message-validator idExpression="#[attributes.headers.'Message-ID']"/>
  <ee:transform doc:name="Mail text to order">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  po: (payload.body.text match /PO: (\\S+)/)[1],
  qty: (payload.body.text match /Qty: (\\d+)/)[1] as Number
}]]></ee:set-payload></ee:message>
  </ee:transform>
  <http:request config-ref="Orders_Request_Config" method="POST" path="/orders"/>
  <logger level="INFO" message="Order mail handled"/>
  <email:move-to-folder config-ref="IMAP_Config" emailId="#[vars.mailId]" sourceFolder="INBOX" targetFolder="Processed"/>
  <error-handler>
    <on-error-continue type="ANY">
      <logger level="ERROR" message="Order mail failed: #[error.description]"/>
      <email:move-to-folder config-ref="IMAP_Config" emailId="#[vars.mailId]" sourceFolder="INBOX" targetFolder="Error"/>
    </on-error-continue>
  </error-handler>
</flow>`

// p-mail-attachments: the PDF is read as text
const ATT_BROKEN = `<email:smtp-config name="SMTP_Config">
  <email:smtps-connection host="mail.brightmart.lab" port="465" user="invoices@brightmart.example" password="\${mail.password}"/>
</email:smtp-config>

<flow name="invoice-forward-flow">
  <email:listener-imap config-ref="IMAP_Config" folder="INBOX">
    <scheduling-strategy><fixed-frequency frequency="60000"/></scheduling-strategy>
  </email:listener-imap>
  <ee:transform doc:name="Take the invoice file">
    <ee:variables>
      <ee:set-variable variableName="invoiceFile"><![CDATA[%dw 2.0
output text/plain
---
(payload.attachments pluck $)[0]]]></ee:set-variable>
    </ee:variables>
  </ee:transform>
  <email:send config-ref="SMTP_Config" fromAddress="invoices@brightmart.example" subject="Supplier invoice">
    <email:to-addresses>
      <email:to-address value="ap-team@brightmart.example"/>
    </email:to-addresses>
    <email:body contentType="text/plain"><email:content>Invoice attached.</email:content></email:body>
    <email:attachments>#[{ 'invoice.pdf': vars.invoiceFile }]</email:attachments>
  </email:send>
  <logger level="INFO" message="Invoice forwarded to accounts payable"/>
</flow>`

const ATT_FIXED = ATT_BROKEN.replace('output text/plain', 'output application/octet-stream')

// p-obs-tracing: one carrier call for each item, one after the other
const TRACE_BROKEN = `<flow name="shipping-quote-flow">
  <http:listener config-ref="HTTPS_Listener_Config" path="/quotes" allowedMethods="POST"/>
  <set-variable variableName="quotes" value="#[[]]"/>
  <foreach collection="#[payload.items]">
    <http:request config-ref="Seaway_Freight_Config" method="GET" path="/quote">
      <http:query-params>#[{ sku: payload }]</http:query-params>
    </http:request>
    <set-variable variableName="itemQuote" value="#[payload]"/>
    <set-variable variableName="quotes" value="#[vars.quotes ++ [vars.itemQuote]]"/>
  </foreach>
  <ee:transform doc:name="Add up the quotes">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ shipping: sum(vars.quotes map ($.price as Number)) }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

const TRACE_FIXED = `<flow name="shipping-quote-flow">
  <http:listener config-ref="HTTPS_Listener_Config" path="/quotes" allowedMethods="POST"/>
  <http:request config-ref="Seaway_Freight_Config" method="POST" path="/quote/batch">
    <http:body>#[output application/json --- { skus: payload.items }]</http:body>
  </http:request>
  <set-variable variableName="basketQuote" value="#[payload]"/>
  <ee:transform doc:name="Add up the quotes">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ shipping: sum(vars.basketQuote.quotes map ($.price as Number)) }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

// p-ch2-replica-state: carts in the memory of one replica
const CART_BROKEN = `<os:config name="ObjectStore_Config"/>
<os:object-store name="Cart_Store" config-ref="ObjectStore_Config" persistent="false" entryTtl="120" entryTtlUnit="MINUTES"/>

<flow name="cart-add-flow">
  <http:listener config-ref="HTTPS_Listener_Config" path="/carts/{cartId}/items" allowedMethods="POST"/>
  <set-variable variableName="item" value="#[payload]"/>
  <os:retrieve key="#[attributes.uriParams.cartId]" objectStore="Cart_Store">
    <os:default-value>#[{ items: [] }]</os:default-value>
  </os:retrieve>
  <set-variable variableName="cart" value="#[payload]"/>
  <os:store key="#[attributes.uriParams.cartId]" objectStore="Cart_Store">
    <os:value>#[{ items: vars.cart.items ++ [vars.item] }]</os:value>
  </os:store>
  <ee:transform doc:name="Cart answer">
    <ee:message><ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{ items: sizeOf(vars.cart.items) + 1 }]]></ee:set-payload></ee:message>
  </ee:transform>
</flow>`

const CART_FIXED = CART_BROKEN.replace('persistent="false"', 'persistent="true"')

const RAW = {
  'p-jms-transaction': {
    after: 'Where the confirmation went',
    app: 'order-ledger-writer',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-ledger-writer is open, and the Task tab tells what happens to an order when the confirmation cannot be sent. Open the flow in Configuration XML and read what the JMS listener does with the message and what the error handler does with the failed publish. Change the flow so that the order message is not given up when the publish fails.',
    brief: 'order-ledger-writer takes each order from `ORDERS.IN`, inserts a row in the orders database and publishes a confirmation to `ORDERS.REPLY`. At peak minutes the publish fails. The order message is gone from the broker and the customer never gets the confirmation.\n\nChange the flow so that the take of the message and the publish of the confirmation succeed or fail together: a failed publish must put the message back on `ORDERS.IN` so it comes again. Keep the database insert, the confirmation and the log line.',
    xml: TX_BROKEN,
    fixed: TX_FIXED,
    checks: [
      { label: 'The listener takes the message inside a transaction', has: '<jms:listener[^>]*transactionalAction="ALWAYS_BEGIN"' },
      { label: 'The publish of the confirmation joins that transaction', has: '<jms:publish[^>]*transactionalAction="(ALWAYS_JOIN|JOIN_IF_POSSIBLE)"' },
      { label: 'No error handler ends the flow with success after a failed publish', not: '<on-error-continue' },
      { label: 'The flow still publishes the confirmation to ORDERS.REPLY', has: '<jms:publish[^>]*ORDERS\\.REPLY' },
    ],
  },

  'p-jms-durable': {
    after: 'Where the 20 minutes went',
    app: 'warehouse-stock-sync',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project warehouse-stock-sync is open, and the Task tab says what the warehouse needs from the subscription. Open the flow in Configuration XML and read how the listener subscribes to STOCK.EVENTS and which JMS version the connection uses. Change the listener so that it keeps its subscription while the app is down and so that replicas can share it.',
    brief: 'warehouse-stock-sync subscribes to the topic `STOCK.EVENTS` on the Artemis broker and applies each stock change to the warehouse. After a 20 minute deploy the changes of those 20 minutes never arrived, and a second replica would apply every change again.\n\nChange the flow so that the broker keeps the events while the app is stopped, and so that two replicas of the app share one subscription and each event is handled by one of them. The subscription needs a name that stays the same across deploys. Keep the update of the stock table.',
    xml: DUR_BROKEN,
    fixed: DUR_FIXED,
    checks: [
      { label: 'The subscription is durable', has: '<jms:topic-consumer[^>]*durable="true"' },
      { label: 'The subscription has a fixed name', has: '<jms:topic-consumer[^>]*subscriptionName="[^"]+"' },
      { label: 'The subscription is shared by the replicas', has: '<jms:topic-consumer[^>]*shared="true"' },
      { label: 'The connection uses JMS 2.0', has: 'specification="JMS_2_0"' },
      { label: 'The flow still updates the stock table', has: '<db:update' },
    ],
  },

  'p-amq-failover': {
    after: 'Why it never came back',
    app: 'parcel-tracking-sync',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project parcel-tracking-sync is open. Open the flow in Configuration XML and read the connection of the JMS config: which broker it names and what it does when the connection drops. The Task tab lists what the connection must do after a patch night.',
    brief: 'parcel-tracking-sync reads `PARCEL.EVENTS` and writes each scan to the tracking table. amq1 and amq2 are a shared store pair: only the one that holds the store lock accepts connections, and it changes with every restart. After amq1 was patched the listener stopped and never started again.\n\nChange the connection so that the app finds the working broker by itself, tries amq1 first and then amq2, and connects again on its own when the connection is lost. The brokers are `amq1.brightmart.lab` and `amq2.brightmart.lab` on port 61616.',
    xml: FO_BROKEN,
    fixed: FO_FIXED,
    checks: [
      { label: 'The broker URL uses the failover transport', has: 'brokerUrl="failover:\\(' },
      { label: 'Both brokers are in the URL', has: 'amq1\\.brightmart\\.lab.*amq2\\.brightmart\\.lab' },
      { label: 'The client tries the brokers in the order given', has: 'randomize=false' },
      { label: 'The connection has a reconnection strategy', has: '<reconnect(-forever|ion)?[ >/]' },
      { label: 'The flow still writes each scan to the tracking table', has: '<db:insert' },
    ],
  },

  'p-kafka-rebalance': {
    after: 'Commit when the records arrive',
    app: 'erp-invoice-consumer',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project erp-invoice-consumer is open. Open the flow in Configuration XML and read which listener it uses, when the offsets are committed, and what the flow does before it posts an invoice. The Task tab lists what a release must not do any more.',
    brief: 'erp-invoice-consumer reads the orders of `store-orders.v1` and posts one invoice for each to the ERP. A release in the middle of a batch repeats the part of the batch that was not committed, and customers get the same invoice twice.\n\nChange the flow so that each record is one run of the flow, the offset is committed by the flow after the ERP has accepted the invoice and not before, and an order that already has an invoice is skipped. Keep the post of the invoice to the ERP.',
    xml: KR_BROKEN,
    fixed: KR_FIXED,
    checks: [
      { label: 'The flow reads one record at a time', not: '<kafka:batch-message-listener' },
      { label: 'The offset is committed by the flow itself', has: 'ackMode="MANUAL"' },
      { label: 'The flow calls the commit operation', has: '<kafka:commit' },
      { label: 'An order that already has an invoice is skipped', has: '<(choice|idempotent-message-validator|os:contains|os:retrieve)' },
      { label: 'The flow still posts the invoice to the ERP', has: '<http:request[^>]*method="POST"[^>]*invoices' },
    ],
  },

  'p-kafka-min-isr': {
    after: 'The silent loss',
    app: 'stock-updates-publisher',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project stock-updates-publisher is open. Open the flow in Configuration XML and read the Kafka producer connection: what it says about how long the publish waits for the brokers. The Task tab says what a failed publish must do.',
    brief: 'stock-updates-publisher publishes each stock change to `stock.v1` and then marks the row as sent. While two brokers were down, publishes went nowhere and the flow logged every update as sent, because the connection waits for no answer from the brokers.\n\nChange the producer so that the publish only succeeds when the brokers confirm the write from all in sync replicas, and a failed publish raises an error in the flow. Keep the publish to `stock.v1` and the update of the rows.',
    xml: ISR_BROKEN,
    fixed: ISR_FIXED,
    checks: [
      { label: 'The producer waits for all in sync replicas', has: 'acks="ALL"' },
      { label: 'The producer does not stop at the answer of one broker or at none', not: 'acks="(NONE|LEADER_ONLY)"' },
      { label: 'The flow still publishes to stock.v1', has: '<kafka:publish[^>]*stock\\.v1' },
    ],
  },

  'p-mail-imap-listener': {
    after: 'Why the Bistro order is gone',
    app: 'order-mail-intake',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project order-mail-intake is open. Open the flow in Configuration XML and read what the listener does with each mail when it reads it, what the flow does with the mail after the order is created, and what the error handler does with a mail that fails. The Task tab lists what must happen to every mail.',
    brief: 'order-mail-intake reads the mailbox `orders@brightmart.example` over IMAP every minute and creates an order for each mail. The mail is deleted as soon as it is read, so a mail that fails to parse, such as the one with `Qty: 12 cases`, is lost with no copy on the server.\n\nChange the flow so that a mail is not removed when it is read. After the order is created the mail is moved to the folder `Processed`. A mail that fails is moved to the folder `Error`. A mail with a Message-ID that was handled already must not create a second order.',
    xml: IMAP_BROKEN,
    fixed: IMAP_FIXED,
    checks: [
      { label: 'The listener does not delete the mail when it reads it', not: 'deleteAfterRetrieve="true"' },
      { label: 'A mail whose order was created is marked or moved', has: '<email:(mark-as-read|move-to-folder)' },
      { label: 'A mail that fails is moved to the folder Error', has: '<error-handler>.*<email:move-to-folder[^>]*Error' },
      { label: 'A mail is handled once for each Message-ID', has: '<(idempotent-message-validator|os:contains|os:retrieve)' },
      { label: 'The flow still posts the order', has: '<http:request[^>]*orders' },
    ],
  },

  'p-mail-attachments': {
    after: 'Why the PDF is damaged',
    app: 'invoice-mail-intake',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project invoice-mail-intake is open. Open the flow in Configuration XML and follow the invoice file from the mail that arrives to the mail that is sent: look at what the DataWeave transform does with the bytes of the attachment. The Task tab lists what the forwarded file must be.',
    brief: 'invoice-mail-intake takes the PDF of a supplier mail and forwards it to accounts payable. The copy that arrives is `text/plain`, almost twice the size of the original, and no reader can open it.\n\nChange the flow so that the attachment travels as binary content from the listener to `email:send`, with no step that decodes it as text. Keep the forward to accounts payable with the file `invoice.pdf` attached.',
    xml: ATT_BROKEN,
    fixed: ATT_FIXED,
    checks: [
      { label: 'No step reads the attachment as text', not: 'output\\s+text/plain|mimeType="text/plain"' },
      { label: 'The file is kept as binary', has: 'application/(octet-stream|pdf)' },
      { label: 'The mail to accounts payable still carries the file as an attachment', has: '<email:send[^>]*>.*<email:attachments>[^<]*invoice\\.pdf' },
    ],
  },

  'p-obs-tracing': {
    after: 'Open a slow trace',
    app: 'basket-checkout-papi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project basket-checkout-papi is open. Open the flow in Configuration XML and look at how the quote for a basket is made: how many calls go to the carrier and whether they wait for each other. The Task tab says what the flow must do for a basket of ten items.',
    brief: 'basket-checkout-papi asks the carrier Seaway Freight for a shipping quote. A basket of ten items takes about 2.5 seconds, because the trace shows one carrier call after the other, one for each item.\n\nChange the flow so that a basket is quoted with one call to the carrier, or with calls that run at the same time, and not one after the other. The flow must still return the shipping total of the basket.',
    xml: TRACE_BROKEN,
    fixed: TRACE_FIXED,
    checks: [
      { label: 'The items are not quoted one after the other in a loop', not: '<foreach' },
      { label: 'The flow still asks the carrier for the quote', has: '<http:request[^>]*Seaway' },
      { label: 'The flow still returns the shipping total', has: 'shipping:' },
    ],
  },

  'p-ch2-replica-state': {
    after: 'Why carts vanish',
    app: 'brightmart-cart-eapi',
    how: 'Open Anypoint Studio from the console menu, under Lab tools. The project brightmart-cart-eapi is open. Open the flow in Configuration XML and find where the cart is kept and what that store does when a replica restarts or when another replica answers. The Task tab lists what the store must do with three replicas.',
    brief: 'brightmart-cart-eapi keeps each cart in an Object Store. With three replicas a shopper often reaches a replica that never saw the cart, and a replica that restarts takes its carts with it.\n\nChange the flow so that the carts live outside the memory of one replica and every replica reads the same cart, also after a restart. Keep the store, the retrieve and the store of the cart.',
    xml: CART_BROKEN,
    fixed: CART_FIXED,
    checks: [
      { label: 'The store is persistent', has: '<os:object-store[^>]*persistent="true"' },
      { label: 'The store is not kept in the memory of a replica', not: 'persistent="false"' },
      { label: 'The flow still stores the cart', has: '<os:store' },
    ],
  },
}

const OPTS = {
  'p-jms-transaction': { lift: 'parse-order' },
  'p-jms-durable': { lift: 'map-event-to-row', global: ['JMS 2.0'] },
  'p-amq-failover': { lift: 'map-scan-to-row', global: ['broker URL', 'Both brokers', 'brokers in the order', 'reconnection strategy'] },
  'p-kafka-rebalance': {},
  'p-kafka-min-isr': { global: ['producer waits', 'producer does not stop'] },
  'p-mail-imap-listener': { lift: 'map-mail-to-order' },
  'p-mail-attachments': { lift: 'take-invoice-file' },
  'p-obs-tracing': { lift: 'add-up-quotes' },
  'p-ch2-replica-state': { lift: 'build-cart-answer', global: ['store is persistent', 'not kept in the memory'] },
}

// ---- Run and Debug: the backend of each lab, failure cases, requests for the Test Client and the runs that are verified ----
const table = (key, rows) => ({ key, rows })
const dbDown = { label: 'The database is down', patch: { systems: { db: { fault: 'CONNECTIVITY' } } } }
const answers = (method, path, status, body, latencyMs) => ({ method, path, ...(latencyMs && { latencyMs }), respond: { status, body } })
const send = (label, trigger) => ({ label, ...trigger })
const jms = (destination, payload) => ({ message: { kind: 'jms', destination, payload } })
const kafka = (payload) => ({ message: { kind: 'kafka', destination: '', payload } })

const order = jms('ORDERS.IN', { orderId: 'ORD-4411', total: 129.5 })
const stockEvent = jms('STOCK.EVENTS', { sku: 'BM-100', delta: -3 })
const scan = jms('PARCEL.EVENTS', { parcelId: 'PCL-7781', depot: 'LEEDS', scannedAt: '2026-11-13T09:59:00Z' })
const invoice = { orderId: 'ORD-7001', lines: [{ sku: 'BM-100', qty: 2 }] }
const oneRecord = kafka(invoice)
const twoRecords = kafka([{ value: invoice }, { value: { orderId: 'ORD-7002', lines: [{ sku: 'BM-200', qty: 1 }] } }])
const stockRun = { schedule: { flow: 'stock-publish-flow' } }
const mail = (id, text) => ({ source: 'email-listener', payload: { body: { text } }, attributes: { id, headers: { 'Message-ID': `<${id}@bistro.example>` } } })
const goodMail = mail('41', 'PO: BIS-2201 Qty: 12')
const badMail = mail('42', 'PO: BIS-2202 Qty: twelve cases')
const invoiceMail = { source: 'email-listener', payload: { attachments: { 'supplier-invoice.pdf': '%PDF-1.7 Brightmart supplier invoice SI-880' } }, attributes: { id: '77' } }
const basket = { http: { method: 'POST', path: '/quotes', body: { items: ['BM-100', 'BM-101', 'BM-102', 'BM-103', 'BM-104', 'BM-105', 'BM-106', 'BM-107', 'BM-108', 'BM-109'] } } }
const addItem = { http: { method: 'POST', path: '/carts/C-501/items', body: { sku: 'BM-200', qty: 1 } } }

const RUN = {
  'p-jms-transaction': {
    scenario: { systems: { db: { tables: { orders: table('order_id', []) } } } },
    cases: [{ label: 'The broker does not take the confirmation', patch: { systems: { queues: { 'ORDERS.REPLY': { fault: true } } } } }, dbDown],
    requests: [send('An order arrives on ORDERS.IN', order), send('A second order arrives on ORDERS.IN', jms('ORDERS.IN', { orderId: 'ORD-4412', total: 48 }))],
    runs: [
      { label: 'The order is booked', trigger: order, expect: { logHas: 'Order ORD-4411 booked and confirmed' } },
      { label: 'A failed publish ends the flow as failed', case: 'The broker does not take the confirmation', trigger: order, expect: { logHas: 'Confirmation not sent for order ORD-4411', handled: 'Propagate.*JMS:CONNECTIVITY' } },
      { label: 'The database is down', case: 'The database is down', trigger: order, expect: { logHas: 'Error type: DB:CONNECTIVITY|Unhandled CONNECTIVITY' } },
    ],
  },
  'p-jms-durable': {
    scenario: { systems: { db: { tables: { stock: table('sku', [{ sku: 'BM-100', qty: 40 }]) } } } },
    cases: [dbDown],
    requests: [send('A stock change on STOCK.EVENTS', stockEvent), send('Goods received', jms('STOCK.EVENTS', { sku: 'BM-100', delta: 24 }))],
    runs: [
      { label: 'The change is applied', trigger: stockEvent, expect: { logHas: 'Applied stock change for BM-100' } },
      { label: 'The database is down', case: 'The database is down', trigger: stockEvent, expect: { logHas: 'Error type: DB:CONNECTIVITY|Unhandled CONNECTIVITY' } },
    ],
  },
  'p-amq-failover': {
    scenario: { systems: { db: { tables: { parcel_scans: table('parcel_id', []) } } } },
    cases: [dbDown],
    requests: [send('A parcel is scanned', scan), send('A scan at another depot', jms('PARCEL.EVENTS', { parcelId: 'PCL-7782', depot: 'BRISTOL', scannedAt: '2026-11-13T09:59:30Z' }))],
    runs: [
      { label: 'The scan is written', trigger: scan, expect: { logHas: 'Parcel scan saved' } },
      { label: 'The database is down', case: 'The database is down', trigger: scan, expect: { logHas: 'Error type: DB:CONNECTIVITY|Unhandled CONNECTIVITY' } },
    ],
  },
  'p-kafka-rebalance': {
    scenario: { systems: { http: [answers('GET', '/invoices', 200, []), answers('POST', '/invoices', 201, { status: 'CREATED' })] } },
    cases: [
      { label: 'The order already has an invoice', patch: { systems: { http: [answers('GET', '/invoices', 200, [{ invoiceId: 'INV-31', orderId: 'ORD-7001' }])] } } },
      { label: 'The ERP answers 503 to the new invoice', patch: { systems: { http: [answers('POST', '/invoices', 503, { message: 'ERP is restarting' })] } } },
    ],
    requests: [send('One order record', oneRecord), send('A batch of two records, as the batch listener gets them', twoRecords)],
    runs: [
      { label: 'The order is invoiced', trigger: oneRecord, expect: { logHas: 'Invoiced order ORD-7001' } },
      { label: 'A repeated order is skipped', case: 'The order already has an invoice', trigger: oneRecord, expect: { logHas: 'ORD-7001 has an invoice, skipped' } },
      { label: 'The ERP refuses', case: 'The ERP answers 503 to the new invoice', trigger: oneRecord, expect: { logHas: 'Error type: HTTP:SERVICE_UNAVAILABLE|Unhandled SERVICE_UNAVAILABLE' } },
    ],
  },
  'p-kafka-min-isr': {
    scenario: { systems: { db: { tables: { stock_changes: table('sku', [{ sku: 'BM-100', qty: 40, sent: 0 }, { sku: 'BM-200', qty: 7, sent: 0 }]) } } } },
    cases: [{ label: 'The brokers do not accept the write', patch: { systems: { queues: { 'stock.v1': { fault: true } } } } }],
    requests: [send('Run the scheduler', stockRun), send('Run it again', stockRun)],
    runs: [
      { label: 'Both changes are published', trigger: stockRun, expect: { logHas: 'Published stock change BM-200' } },
      { label: 'The publish fails', case: 'The brokers do not accept the write', trigger: stockRun, expect: { logHas: 'Error type: KAFKA:CONNECTIVITY|Unhandled CONNECTIVITY' } },
    ],
  },
  'p-mail-imap-listener': {
    scenario: { systems: { http: [answers('POST', '/orders', 201, { orderId: 'ORD-9100' })] } },
    cases: [
      { label: 'The order API answers 503', patch: { systems: { http: [answers('POST', '/orders', 503, { message: 'Unavailable' })] } } },
      { label: 'This mail was handled before', patch: { systems: { objectStore: { _idempotent: { '<41@bistro.example>': true } } } } },
    ],
    requests: [send('A good order mail', goodMail), send('A mail with a quantity in words', badMail)],
    runs: [
      { label: 'The order is created', trigger: goodMail, expect: { logHas: 'Order mail handled' } },
      { label: 'A mail that cannot be read goes to the handler', trigger: badMail, expect: { logHas: 'Order mail failed', handled: 'MULE:EXPRESSION' } },
      { label: 'The order API is down', case: 'The order API answers 503', trigger: goodMail, expect: { logHas: 'Order mail failed', handled: 'HTTP:SERVICE_UNAVAILABLE' } },
      { label: 'The same Message-ID again', case: 'This mail was handled before', trigger: goodMail, expect: { handled: 'MULE:DUPLICATE_MESSAGE' } },
    ],
  },
  'p-mail-attachments': {
    scenario: { systems: {} },
    cases: [{ label: 'The mail server is down', patch: { systems: { email: { fault: true } } } }],
    requests: [send('A supplier mail with a PDF', invoiceMail), send('A second supplier mail', { source: 'email-listener', payload: { attachments: { 'inv-881.pdf': '%PDF-1.7 supplier invoice SI-881' } }, attributes: { id: '78' } })],
    runs: [
      { label: 'The invoice is forwarded', trigger: invoiceMail, expect: { logHas: 'Invoice forwarded to accounts payable' } },
      { label: 'The mail server is down', case: 'The mail server is down', trigger: invoiceMail, expect: { logHas: 'Error type: EMAIL:CONNECTIVITY|Unhandled CONNECTIVITY' } },
    ],
  },
  'p-obs-tracing': {
    scenario: { systems: { http: [answers('GET', '/quote', 200, { price: 2.5 }, 250), answers('POST', '/quote/batch', 200, { quotes: Array.from({ length: 10 }, () => ({ price: 2.5 })) }, 300)] } },
    cases: [{ label: 'The carrier answers 503', patch: { systems: { http: [answers('POST', '/quote/batch', 503, { message: 'Unavailable' }), answers('GET', '/quote', 503, { message: 'Unavailable' })] } } }],
    requests: [send('A basket of ten items', basket), send('A basket of two items', { http: { method: 'POST', path: '/quotes', body: { items: ['BM-100', 'BM-101'] } } })],
    runs: [
      { label: 'The basket is quoted', trigger: basket, expect: { status: 200, bodyHas: '"shipping":25' } },
      { label: 'The carrier is down', case: 'The carrier answers 503', trigger: basket, expect: { status: 500, logHas: 'Error type: HTTP:SERVICE_UNAVAILABLE|Unhandled SERVICE_UNAVAILABLE' } },
    ],
  },
  'p-ch2-replica-state': {
    scenario: { systems: { objectStore: { Cart_Store: { 'C-501': { items: [{ sku: 'BM-100', qty: 2 }] } } } } },
    cases: [{ label: 'The replica has never seen this cart', patch: { systems: { objectStore: { Cart_Store: { 'C-501': { items: [] } } } } } }],
    requests: [send('Add an item to cart C-501', addItem), send('Start a new cart', { http: { method: 'POST', path: '/carts/C-777/items', body: { sku: 'BM-100', qty: 1 } } })],
    runs: [
      { label: 'The item joins the shared cart', trigger: addItem, expect: { status: 200, bodyHas: '"items":2' } },
      { label: 'A cart that is empty', case: 'The replica has never seen this cart', trigger: addItem, expect: { status: 200, bodyHas: '"items":1' } },
    ],
  },
}

export const FIX = projectsOf(Object.fromEntries(Object.entries(RAW).map(([id, cfg]) => [id, { ...cfg, ...RUN[id] }])), OPTS)
