// ActiveMQ failures: what goes wrong in a Mule flow that reads from or writes to ActiveMQ (Classic) through the Mule 4
// JMS connector, and the change to the listener, the publisher, the connection or the properties that stops it for
// good. The shape of a failure is documented at the top of sftp.js.

const AMQ_CONN = `<jms:config name="AMQ_Config">
  <jms:active-mq-connection username="\${amq.user}"
      password="\${secure::amq.password}">
    <jms:factory-configuration brokerUrl="\${amq.brokerUrl}"/>
  </jms:active-mq-connection>
</jms:config>`

const ORDERS_BEFORE = `<flow name="orders-consumerFlow">
  <jms:listener config-ref="AMQ_Config" destination="ORDERS.NEW"
      ackMode="IMMEDIATE" numberOfConsumers="4"/>
  <ee:transform doc:name="JSON to order row"/>
  <db:insert config-ref="Orders_DB">
    <db:sql>INSERT INTO ORDERS (order_id, customer_id, total)
            VALUES (:orderId, :customerId, :total)</db:sql>
  </db:insert>
  <jms:publish config-ref="AMQ_Config" destination="ORDER.ACCEPTED"/>
  <error-handler>
    <on-error-continue type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-continue>
  </error-handler>
</flow>`

const SHIP_BEFORE = `<flow name="shipment-eventsFlow">
  <jms:listener config-ref="AMQ_Config" destination="SHIPMENT.EVENTS"
      transactionalAction="ALWAYS_BEGIN" numberOfConsumers="1"/>
  <ee:transform doc:name="XML to Java"/>
  <db:update config-ref="Tracking_DB" transactionalAction="NOT_SUPPORTED">
    <db:sql>UPDATE SHIPMENTS SET status = :status WHERE tracking_no = :trackingNo</db:sql>
  </db:update>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>`

const PRICE_BEFORE = `<jms:config name="AMQ_Config">
  <jms:active-mq-connection username="\${amq.user}"
      password="\${secure::amq.password}">
    <jms:factory-configuration brokerUrl="\${amq.brokerUrl}"/>
  </jms:active-mq-connection>
</jms:config>

<jms:listener config-ref="AMQ_Config" destination="PRICE.CHANGES">
  <jms:consumer-type>
    <jms:topic-consumer/>
  </jms:consumer-type>
</jms:listener>`

const STATUS_BEFORE = `<!-- order-status-publisher: src/main/mule/order-status.xml -->
<jms:publish config-ref="AMQ_Config" destination="ORDER.STATUS">
  <jms:message>
    <jms:body>#[payload]</jms:body>
  </jms:message>
</jms:publish>

<!-- order-status-sync: src/main/mule/status-sync.xml -->
<jms:listener config-ref="AMQ_Config" destination="ORDER.STATUS"
    numberOfConsumers="8"/>`

const INVOICE_BEFORE = `<jms:config name="AMQ_Config">
  <jms:active-mq-connection username="\${amq.user}"
      password="\${secure::amq.password}">
    <jms:factory-configuration brokerUrl="\${amq.brokerUrl}"/>
  </jms:active-mq-connection>
</jms:config>

<jms:listener config-ref="AMQ_Config" destination="INVOICE.RENDER"
    numberOfConsumers="4"/>`

export default [
  {
    id: 'activemq-ack-before-insert',
    title: 'Orders acknowledged before the insert and lost',
    severity: 'P1',
    error: 'DB:CONNECTIVITY: Connection is closed (SQL Server failover), the message was already acknowledged',
    symptom: 'The database keeps failing over. Every order read in those minutes is gone: not in the table, not in the queue, not in a DLQ.',
    story:
      'Northwind Supplies publishes web orders to the queue ORDERS.NEW on ActiveMQ. orders-jms-consumer reads them with 4 consumers, inserts each order into ORDERS on SQL Server and publishes ORDER.ACCEPTED. Last month someone set ackMode IMMEDIATE to make the listener faster. Tonight the database cluster is failing over between nodes again and again. The web shop shows 37 orders that are nowhere in ORDERS.',
    app: 'orders-jms-consumer',
    flow: {
      name: 'orders-consumerFlow',
      steps: [
        ['src', 'JMS On New Message', 'ORDERS.NEW, ackMode IMMEDIATE, 4 consumers'],
        ['map', 'Transform Message', 'JSON to order row'],
        ['db', 'Database Insert', 'ORDERS'],
        ['pub', 'JMS Publish', 'ORDER.ACCEPTED'],
      ],
      handler: ['On Error Continue', 'ANY: logs the error'],
      handlerAfter: ['On Error Propagate', 'ANY: rolls back, the order goes back to ORDERS.NEW'],
      after: [
        ['src', 'JMS On New Message', 'ORDERS.NEW, ALWAYS_BEGIN, redelivery policy 10'],
        ['map', 'Transform Message', 'JSON to order row'],
        ['db', 'Database Insert', 'ORDERS, outside the JMS transaction'],
        ['pub', 'JMS Publish', 'ORDER.ACCEPTED, in the JMS transaction'],
      ],
    },
    failAt: 'db',
    metrics: [
      { id: 'lost', label: 'Orders lost (acknowledged, not saved)', start: 37, broken: 2, patched: 0, fixed: 0 },
      { id: 'depth', label: 'Messages waiting in ORDERS.NEW', start: 0, broken: 0, patched: 6, fixed: -8 },
      { id: 'rolled', label: 'Orders rolled back and delivered again', start: 0, broken: 0, patched: 0, fixed: 0, retest: 12 },
    ],
    logs: {
      start: [
        ['ERROR', 'orders-consumerFlow: DB:CONNECTIVITY Connection is closed, order NW-{n} not saved'],
        ['WARN', 'orders-consumerFlow: error handled by On Error Continue, message already acknowledged (ackMode IMMEDIATE)'],
      ],
      broken: [
        ['ERROR', 'orders-consumerFlow: DB:CONNECTIVITY Connection is closed, order NW-{n} not saved'],
        ['WARN', 'orders-consumerFlow: On Error Continue, NW-{n} acknowledged and gone from ORDERS.NEW'],
      ],
      patched: [['INFO', 'ActiveMQ: ORDERS.NEW pending {n}, 0 consumers (orders-consumerFlow stopped)']],
      fixed: [['INFO', 'orders-consumerFlow: order NW-{n} saved, ORDER.ACCEPTED published, transaction committed']],
    },
    evidence: [
      { title: 'ActiveMQ web console: Queues', text: 'Name            Pending  Consumers  Enqueued  Dequeued\nORDERS.NEW            0          4      5120      5120\nActiveMQ.DLQ          0          0         0         0' },
      { title: 'Web shop orders against ORDERS, 02:00 to 02:15', text: 'Web shop: 412 orders\nSELECT COUNT(*) FROM ORDERS WHERE created_at >= \'2026-11-03 02:00\': 375\nMissing: 37' },
      { title: 'The listener and handler in orders-consumer.xml', text: '<jms:listener config-ref="AMQ_Config" destination="ORDERS.NEW"\n    ackMode="IMMEDIATE" numberOfConsumers="4"/>\n...\n<on-error-continue type="ANY">\n  <logger level="ERROR" message="#[error.description]"/>\n</on-error-continue>' },
    ],
    quick: {
      options: [
        { label: 'Stop orders-consumerFlow in Runtime Manager until the database is stable, and ask the web shop to resend the 37 missing orders', ok: true, note: 'A stopped listener reads nothing, so nothing more is acknowledged and dropped. New orders wait safely in ORDERS.NEW. When the flow starts again with the same settings, the next database blip loses orders again.', log: [['INFO', 'Runtime Manager: flow orders-consumerFlow stopped'], ['INFO', 'Web shop: 37 orders resent to ORDERS.NEW']] },
        { label: 'Find the missing orders in ActiveMQ.DLQ and move them back to ORDERS.NEW', ok: false, note: 'The orders were acknowledged, so the broker deleted them. Only a message that is rolled back too many times goes to a DLQ, and this flow never rolls back.', log: [['INFO', 'ActiveMQ.DLQ: 0 messages']] },
        { label: 'Restart the application', ok: false, note: 'The listener starts again with ackMode IMMEDIATE and keeps dropping orders while the database is away.', log: [['INFO', 'Application restarted'], ['ERROR', 'orders-consumerFlow: DB:CONNECTIVITY Connection is closed, order NW-{n} not saved']] },
      ],
      relapse: 8,
      back: [['INFO', 'Runtime Manager: flow orders-consumerFlow started (database stable)'], ['ERROR', 'orders-consumerFlow: DB:CONNECTIVITY Connection is closed (06:00 patch reboot), order NW-{n} not saved'], ['WARN', 'Orders are lost again: the listener still acknowledges before the insert.']],
    },
    permanent: {
      file: 'src/main/mule/orders-consumer.xml',
      where: 'Anypoint Studio: the JMS listener and the error handler of orders-consumerFlow',
      lang: 'xml',
      before: ORDERS_BEFORE,
      options: [
        {
          label: 'Start a JMS transaction on the listener and propagate errors so the order rolls back',
          ok: true,
          note: 'With ALWAYS_BEGIN the message is removed from the queue only when the flow commits. On Error Propagate rolls the transaction back and the broker delivers the order again. The insert runs outside the JMS transaction (NOT_SUPPORTED), because a database cannot join a local JMS transaction. The redelivery policy stops a real bad message from looping forever.',
          after: `<flow name="orders-consumerFlow">
  <jms:listener config-ref="AMQ_Config" destination="ORDERS.NEW"
      transactionalAction="ALWAYS_BEGIN" numberOfConsumers="4">
    <redelivery-policy maxRedeliveryCount="10"/>
  </jms:listener>
  <ee:transform doc:name="JSON to order row"/>
  <db:insert config-ref="Orders_DB" transactionalAction="NOT_SUPPORTED">
    <db:sql>MERGE INTO ORDERS t USING (SELECT :orderId AS order_id) s
            ON t.order_id = s.order_id
            WHEN NOT MATCHED THEN INSERT (order_id, customer_id, total)
            VALUES (:orderId, :customerId, :total);</db:sql>
  </db:insert>
  <jms:publish config-ref="AMQ_Config" destination="ORDER.ACCEPTED"
      transactionalAction="JOIN_IF_POSSIBLE"/>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="WARN" message="#[error.description], rolled back for redelivery"/>
    </on-error-propagate>
  </error-handler>
</flow>`,
        },
        {
          label: 'Change ackMode to AUTO and keep On Error Continue',
          ok: false,
          note: 'AUTO acknowledges when the flow ends. On Error Continue ends the flow as a success, so the failed order is still acknowledged and lost.',
          after: ORDERS_BEFORE.replace('ackMode="IMMEDIATE"', 'ackMode="AUTO"'),
        },
        {
          label: 'Set transactionalAction ALWAYS_BEGIN and keep On Error Continue',
          ok: false,
          note: 'On Error Continue commits the transaction, so the message is removed from the queue as before. Only On Error Propagate rolls it back.',
          after: ORDERS_BEFORE.replace('ackMode="IMMEDIATE"', 'transactionalAction="ALWAYS_BEGIN"'),
        },
        {
          label: 'Wrap the insert in until-successful with 3 retries, 5 seconds apart',
          ok: false,
          note: 'A failover takes minutes, so 15 seconds of retries all fail. The message was acknowledged on arrival, so after the last retry it is lost all the same.',
          after: ORDERS_BEFORE.replace(/<db:insert[\s\S]*?<\/db:insert>/, `<until-successful maxRetries="3" millisBetweenRetries="5000">
    <db:insert config-ref="Orders_DB">
      <db:sql>INSERT INTO ORDERS (order_id, customer_id, total)
              VALUES (:orderId, :customerId, :total)</db:sql>
    </db:insert>
  </until-successful>`),
        },
      ],
    },
    retest: [
      ['ERROR', 'orders-consumerFlow: DB:CONNECTIVITY Connection is closed (06:00 patch reboot)'],
      ['WARN', 'orders-consumerFlow: transaction rolled back, NW-{n} back on ORDERS.NEW (delivery 2)'],
      ['INFO', 'orders-consumerFlow: database back, 12 rolled back orders saved, 0 lost'],
    ],
    cause: 'ackMode IMMEDIATE acknowledges the message the moment it arrives, before the flow runs. When the insert fails, On Error Continue logs and ends the flow, and the broker has already deleted the message. There is no transaction to roll back, so nothing can bring the order back.',
    runbook: {
      quick: 'Stop the listener while the database is unstable so orders wait in the queue, and get the lost orders resent from the source.',
      permanent: 'Put the listener in a JMS transaction (transactionalAction ALWAYS_BEGIN) and use On Error Propagate, so a failure rolls the message back to the queue. Keep the database insert outside the transaction and make it idempotent (MERGE on order_id), because a rolled back order is delivered again.',
      where: ['src/main/mule/orders-consumer.xml: jms:listener of orders-consumerFlow', 'The error-handler of orders-consumerFlow'],
      prevent: ['Review every ackMode IMMEDIATE and On Error Continue on a JMS listener: together they drop messages', 'Reconcile the order count of the web shop with ORDERS every hour'],
    },
  },

  {
    id: 'activemq-poison-redelivered-forever',
    title: 'Bad message redelivered forever',
    severity: 'P2',
    error: 'MULE:EXPRESSION: Unexpected end of input, expected </shipment> (XML at line 1, column 412)',
    symptom: 'One cut off XML message fails, rolls back and comes back every second. The shipment events behind it wait.',
    story:
      'Bayline Carriers sends parcel scan events to the queue SHIPMENT.EVENTS. shipment-jms-consumer reads them with 1 consumer to keep the order, in a JMS transaction, and updates SHIPMENTS. At 02:00 a message arrived cut off in the middle. The transform fails, the transaction rolls back and the broker delivers it again. The brokerUrl sets jms.redeliveryPolicy.maximumRedeliveries=-1 so that no event is ever lost, so it never stops.',
    app: 'shipment-jms-consumer',
    flow: {
      name: 'shipment-eventsFlow',
      steps: [
        ['src', 'JMS On New Message', 'SHIPMENT.EVENTS, ALWAYS_BEGIN, 1 consumer'],
        ['parse', 'Transform Message', 'XML to Java'],
        ['db', 'Database Update', 'SHIPMENTS status'],
      ],
      handler: ['On Error Propagate', 'ANY: rolls back'],
      handlerAfter: ['On Error Continue + On Error Propagate', 'REDELIVERY_EXHAUSTED to DLQ.SHIPMENT.EVENTS, other errors roll back'],
      after: [
        ['src', 'JMS On New Message', 'SHIPMENT.EVENTS, ALWAYS_BEGIN, redelivery policy 5'],
        ['parse', 'Transform Message', 'XML to Java'],
        ['db', 'Database Update', 'SHIPMENTS status'],
      ],
    },
    failAt: 'parse',
    metrics: [
      { id: 'tries', label: 'Deliveries of the bad message', start: 214, broken: 4, patched: 0, fixed: 0 },
      { id: 'depth', label: 'Messages waiting in SHIPMENT.EVENTS', start: 380, broken: 6, patched: -20, fixed: -20 },
      { id: 'dlq', label: 'Messages in DLQ.SHIPMENT.EVENTS', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [['ERROR', 'shipment-eventsFlow: MULE:EXPRESSION Unexpected end of input, expected </shipment>, JMSMessageID ID:amq-a-{id}']],
      broken: [
        ['ERROR', 'shipment-eventsFlow: MULE:EXPRESSION Unexpected end of input, expected </shipment>, JMSXDeliveryCount {n}'],
        ['WARN', 'shipment-eventsFlow: transaction rolled back, message returned to SHIPMENT.EVENTS'],
      ],
      patched: [['INFO', 'shipment-eventsFlow: scan event BC-{n} saved, transaction committed']],
      fixed: [['INFO', 'shipment-eventsFlow: scan event BC-{n} saved, transaction committed']],
    },
    evidence: [
      { title: 'ActiveMQ web console: SHIPMENT.EVENTS, first message', text: 'JMSMessageID  ID:amq-a-41877-1730592001-1:1:1:1:9\nJMSRedelivered  true\nJMSXDeliveryCount  214\nBody  <shipment><trackingNo>BC7712044</trackingNo><status>OUT_FOR_DEL' },
      { title: 'amq.brokerUrl in config/prod.yaml', text: 'amq:\n  brokerUrl: "tcp://amq-a.example.internal:61616?jms.redeliveryPolicy.maximumRedeliveries=-1"' },
      { title: 'The listener and handler in shipment-consumer.xml', text: '<jms:listener config-ref="AMQ_Config" destination="SHIPMENT.EVENTS"\n    transactionalAction="ALWAYS_BEGIN" numberOfConsumers="1"/>\n...\n<on-error-propagate type="ANY">\n  <logger level="ERROR" message="#[error.description]"/>\n</on-error-propagate>' },
    ],
    quick: {
      options: [
        { label: 'Move the bad message to DLQ.SHIPMENT.EVENTS in the ActiveMQ web console and ask Bayline to resend that scan', ok: true, note: 'The head of the queue is free, so the 380 events behind it flow. The next cut off message loops the same way, because the flow still has no limit and no place to park it.', log: [['INFO', 'ActiveMQ console: message ID:amq-a-41877-1730592001-1:1:1:1:9 moved to DLQ.SHIPMENT.EVENTS']] },
        { label: 'Purge SHIPMENT.EVENTS', ok: false, note: 'The purge deletes the 380 good scan events too. The bad one is gone, and so are a few hundred parcel statuses.' },
        { label: 'Restart the application', ok: false, note: 'The message is still first in the queue. The first delivery after the restart fails and rolls back again.', log: [['INFO', 'Application restarted'], ['ERROR', 'shipment-eventsFlow: MULE:EXPRESSION Unexpected end of input, expected </shipment>, JMSXDeliveryCount {n}']] },
      ],
      relapse: 8,
      back: [['ERROR', 'shipment-eventsFlow: MULE:EXPRESSION Unexpected end of input, expected </shipment> (a new message at 02:40)'], ['WARN', 'A new bad message loops again: nothing limits the redeliveries.']],
    },
    permanent: {
      file: 'src/main/mule/shipment-consumer.xml',
      where: 'Anypoint Studio: the JMS listener and the error handler of shipment-eventsFlow',
      lang: 'xml',
      before: SHIP_BEFORE,
      options: [
        {
          label: 'Add a redelivery policy of 5 and park REDELIVERY_EXHAUSTED messages in DLQ.SHIPMENT.EVENTS',
          ok: true,
          note: 'After 5 failed deliveries Mule raises MULE:REDELIVERY_EXHAUSTED. On Error Continue publishes the message with the reason to its own DLQ in the same transaction and commits, so it leaves the queue for good and support gets one alert. Every other error still propagates and rolls back, so a database outage is retried.',
          after: `<flow name="shipment-eventsFlow">
  <jms:listener config-ref="AMQ_Config" destination="SHIPMENT.EVENTS"
      transactionalAction="ALWAYS_BEGIN" numberOfConsumers="1">
    <redelivery-policy maxRedeliveryCount="5" useSecureHash="true"/>
  </jms:listener>
  <ee:transform doc:name="XML to Java"/>
  <db:update config-ref="Tracking_DB" transactionalAction="NOT_SUPPORTED">
    <db:sql>UPDATE SHIPMENTS SET status = :status WHERE tracking_no = :trackingNo</db:sql>
  </db:update>
  <error-handler>
    <on-error-continue type="MULE:REDELIVERY_EXHAUSTED">
      <jms:publish config-ref="AMQ_Config" destination="DLQ.SHIPMENT.EVENTS">
        <jms:message>
          <jms:body>#[payload]</jms:body>
          <jms:properties>#[{ failReason: error.description }]</jms:properties>
        </jms:message>
      </jms:publish>
      <flow-ref name="send-dlq-alert"/>
    </on-error-continue>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>`,
        },
        {
          label: 'Add the redelivery policy of 5 and keep the handler as it is',
          ok: false,
          note: 'Mule counts to 5 and raises REDELIVERY_EXHAUSTED, but On Error Propagate rolls that back too. The broker delivers the message again, it fails at once, and the loop goes on.',
          after: SHIP_BEFORE.replace('numberOfConsumers="1"/>', `numberOfConsumers="1">
    <redelivery-policy maxRedeliveryCount="5"/>
  </jms:listener>`),
        },
        {
          label: 'Change the handler to On Error Continue for ANY',
          ok: false,
          note: 'The loop stops because every error now commits. A database outage also commits, so good scan events are removed from the queue and never saved.',
          after: SHIP_BEFORE.replace('<on-error-propagate type="ANY">', '<on-error-continue type="ANY">').replace('</on-error-propagate>', '</on-error-continue>'),
        },
      ],
    },
    retest: [
      ['ERROR', 'shipment-eventsFlow: MULE:EXPRESSION Unexpected end of input, expected </shipment>, delivery 5'],
      ['WARN', 'shipment-eventsFlow: MULE:REDELIVERY_EXHAUSTED, message published to DLQ.SHIPMENT.EVENTS, alert sent'],
      ['INFO', 'shipment-eventsFlow: scan event BC-{n} saved, queue moving'],
    ],
    cause: 'The flow rolls back every error, and the broker URL allows unlimited redeliveries. A message that can never be parsed comes back forever, and with one consumer it blocks every event behind it. Nothing in the flow decides when to give up or where to put the message.',
    runbook: {
      quick: 'Move the bad message to a DLQ in the ActiveMQ web console and get a corrected copy from the sender.',
      permanent: 'Add a redelivery-policy with maxRedeliveryCount to the JMS listener, and handle MULE:REDELIVERY_EXHAUSTED with On Error Continue that publishes the message and the reason to DLQ.SHIPMENT.EVENTS. Keep On Error Propagate for the other errors.',
      where: ['src/main/mule/shipment-consumer.xml: jms:listener and error-handler of shipment-eventsFlow', 'src/main/resources/config/prod.yaml: remove maximumRedeliveries=-1 from amq.brokerUrl'],
      prevent: ['Alert on any message in a DLQ.* queue', 'Alert when JMSXDeliveryCount of the first message in a queue goes above 10'],
    },
  },

  {
    id: 'activemq-durable-subscription',
    title: 'Topic messages missed while the app restarts',
    severity: 'P2',
    error: 'No error: the broker drops topic messages that have no subscriber',
    symptom: 'Price changes published while price-jms-sync was down never arrive. The web store shows old prices.',
    story:
      'Pelican Wholesale publishes every price change to the topic PRICE.CHANGES. price-jms-sync subscribes and sends each change to the web store price API. The app is redeployed every night at 02:00 and takes about 20 minutes to warm its cache. Any price change published in that window is lost: this morning 312 store prices were out of date.',
    app: 'price-jms-sync',
    flow: {
      name: 'price-syncFlow',
      steps: [
        ['src', 'JMS On New Message', 'topic PRICE.CHANGES, not durable'],
        ['map', 'Transform Message', 'price change to store format'],
        ['http', 'HTTP Request', 'PUT web store price API'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'JMS On New Message', 'topic PRICE.CHANGES, durable subscription price-sync'],
        ['map', 'Transform Message', 'price change to store format'],
        ['http', 'HTTP Request', 'PUT web store price API'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'stale', label: 'Store prices out of date', start: 312, broken: 3, patched: -40, fixed: -40 },
      { id: 'held', label: 'Messages kept for price-sync while it was away', start: 0, broken: 0, patched: 0, fixed: 0, retest: 140 },
    ],
    logs: {
      start: [
        ['INFO', 'ActiveMQ: topic PRICE.CHANGES, consumers 0, enqueued 312, dequeued 0'],
        ['WARN', 'Web store: SKU-4471 shows 18.90, pricing system says 16.40'],
      ],
      broken: [
        ['WARN', 'ActiveMQ: PRICE.CHANGES message {n} published, 0 subscribers, discarded'],
        ['INFO', 'price-jms-sync: deployment in progress, cache warm up'],
      ],
      patched: [['INFO', 'price-syncFlow: republished price change {n} applied to the web store']],
      fixed: [['INFO', 'price-syncFlow: price change {n} applied to the web store']],
      deployed: [['INFO', 'AMQ_Config: clientID price-jms-sync, durable subscriber price-sync created on PRICE.CHANGES']],
    },
    evidence: [
      { title: 'ActiveMQ web console: Topics', text: 'Name           Consumers  Enqueued  Dequeued\nPRICE.CHANGES          0      1840      1528\n\nDurable Topic Subscribers: none' },
      { title: 'The listener in price-sync.xml', text: '<jms:listener config-ref="AMQ_Config" destination="PRICE.CHANGES">\n  <jms:consumer-type>\n    <jms:topic-consumer/>\n  </jms:consumer-type>\n</jms:listener>' },
      { title: 'Runtime Manager: price-jms-sync', text: 'Replicas: 1\nLast deployment: 02:00, started 02:21' },
    ],
    quick: {
      options: [
        { label: 'Ask the pricing team to republish today\'s price changes from their change table', ok: true, note: 'The 312 changes are sent again and the store prices are right. The next deployment opens the same window, and changes published in it are lost again.', log: [['INFO', 'Pricing: 312 price changes of 2026-11-03 republished to PRICE.CHANGES']] },
        { label: 'Read the missed changes from ActiveMQ.DLQ', ok: false, note: 'A topic message with no subscriber is discarded. It was never delivered and never failed, so it is not in any DLQ.', log: [['INFO', 'ActiveMQ.DLQ: 0 messages for PRICE.CHANGES']] },
        { label: 'Restart price-jms-sync', ok: false, note: 'The restart opens another gap of 20 minutes, and changes published in it are dropped too.', log: [['INFO', 'Application restarting'], ['WARN', 'ActiveMQ: PRICE.CHANGES message {n} published, 0 subscribers, discarded']] },
      ],
      relapse: 10,
      back: [['INFO', 'price-jms-sync: new version deploying'], ['WARN', 'ActiveMQ: PRICE.CHANGES message {n} published, 0 subscribers, discarded'], ['WARN', 'Price changes are missed again during the deployment.']],
    },
    permanent: {
      file: 'src/main/mule/price-sync.xml',
      where: 'Anypoint Studio: the AMQ_Config connection (Client ID) and the Consumer type of the JMS listener',
      lang: 'xml',
      before: PRICE_BEFORE,
      options: [
        {
          label: 'Set a clientId on the connection and make the topic consumer durable with a subscription name',
          ok: true,
          note: 'A durable subscription is identified by clientId plus subscription name. The broker keeps every message for it while the app is down and delivers them when it connects again. Keep one replica: a second connection with the same clientId is refused. To scale out, move to a Virtual Topic with a queue per consumer.',
          after: `<jms:config name="AMQ_Config">
  <jms:active-mq-connection username="\${amq.user}"
      password="\${secure::amq.password}" clientId="price-jms-sync">
    <jms:factory-configuration brokerUrl="\${amq.brokerUrl}"/>
  </jms:active-mq-connection>
</jms:config>

<jms:listener config-ref="AMQ_Config" destination="PRICE.CHANGES">
  <jms:consumer-type>
    <jms:topic-consumer durable="true" subscriptionName="price-sync"/>
  </jms:consumer-type>
</jms:listener>`,
        },
        {
          label: 'Make the topic consumer durable, without a clientId',
          ok: false,
          note: 'JMS 1.1 needs a clientId on the connection for a durable subscriber. The app fails to start with "You cannot create a durable subscriber without specifying a unique clientID on a Connection".',
          after: PRICE_BEFORE.replace('<jms:topic-consumer/>', '<jms:topic-consumer durable="true" subscriptionName="price-sync"/>'),
        },
        {
          label: 'Use a shared subscription with specification JMS_2_0',
          ok: false,
          note: 'Shared subscriptions are a JMS 2.0 feature. ActiveMQ Classic speaks JMS 1.1, so the connection refuses JMS_2_0, and a shared subscription that is not durable loses messages while away anyway.',
          after: PRICE_BEFORE.replace('password="${secure::amq.password}">', 'password="${secure::amq.password}" specification="JMS_2_0">').replace('<jms:topic-consumer/>', '<jms:topic-consumer shared="true" subscriptionName="price-sync"/>'),
        },
      ],
    },
    retest: [
      ['INFO', 'price-jms-sync: new version deploying, durable subscriber price-sync offline'],
      ['INFO', 'ActiveMQ: 140 messages kept for durable subscriber price-sync'],
      ['INFO', 'price-syncFlow: subscriber online, 140 price changes delivered and applied, 0 missed'],
    ],
    cause: 'The listener is a plain topic subscriber. A topic only delivers to subscribers that are connected when the message is published. While the app restarts it has no subscription at all, so the broker discards every price change of that window.',
    runbook: {
      quick: 'Get the missed messages republished from the source system after each gap.',
      permanent: 'Give the connection a fixed clientId and make the topic consumer durable with a subscriptionName. The broker then keeps the messages while the app is down.',
      where: ['src/main/mule/price-sync.xml: clientId on jms:active-mq-connection', 'The jms:topic-consumer inside the listener consumer-type'],
      prevent: ['Use a durable subscription or a Virtual Topic for every subscriber that must not miss a message', 'Alert when a durable subscriber has more than 1,000 pending messages, so an abandoned subscription does not fill the broker store'],
    },
  },

  {
    id: 'activemq-message-order-consumers',
    title: 'Status updates applied out of order',
    severity: 'P2',
    error: 'No error: SHIPPED is saved first, then PICKED overwrites it',
    symptom: 'Customers see Picked for orders that already shipped. 16 consumers handle the events of one order in parallel.',
    story:
      'Northwind Supplies sends order status events (CREATED, PICKED, PACKED, SHIPPED) to the queue ORDER.STATUS. order-status-sync updates the order portal. It runs on 2 replicas with 8 consumers each to keep up with the morning peak. Events of one order often arrive a few milliseconds apart, so two consumers take them at the same time and the older one can finish last. 46 orders show the wrong status tonight.',
    app: 'order-status-sync',
    flow: {
      name: 'status-syncFlow',
      steps: [
        ['src', 'JMS On New Message', 'ORDER.STATUS, 8 consumers, 2 replicas'],
        ['map', 'Transform Message', 'event to portal status'],
        ['db', 'Database Update', 'PORTAL_ORDERS status'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'JMS On New Message', 'ORDER.STATUS, 8 consumers, groups by order'],
        ['map', 'Transform Message', 'event to portal status'],
        ['db', 'Database Update', 'PORTAL_ORDERS status'],
      ],
    },
    failAt: 'db',
    metrics: [
      { id: 'wrong', label: 'Orders showing a wrong status', start: 46, broken: 2, patched: 0, fixed: 0 },
      { id: 'backlog', label: 'Messages waiting in ORDER.STATUS', start: 0, broken: 0, patched: 25, fixed: -30 },
    ],
    logs: {
      start: [
        ['INFO', 'replica-1 consumer 6: NW-{n} SHIPPED saved 02:00:01.412'],
        ['INFO', 'replica-0 consumer 3: NW-{n} PICKED saved 02:00:01.455'],
      ],
      broken: [
        ['INFO', 'replica-0 consumer 2: order NW-{n} SHIPPED saved'],
        ['WARN', 'replica-1 consumer 7: order NW-{n} PICKED saved after SHIPPED, portal shows Picked'],
      ],
      patched: [['INFO', 'replica-0 consumer 1: order NW-{n} status saved in order, ORDER.STATUS pending growing']],
      fixed: [['INFO', 'consumer for group NW-{n}: CREATED, PICKED, PACKED, SHIPPED saved in order']],
    },
    evidence: [
      { title: 'ORDER_STATUS_HISTORY for NW-48810', text: 'event     sent_at        saved_at       consumer\nPICKED    02:00:01.401   02:00:01.455   replica-0 #3\nSHIPPED   02:00:01.403   02:00:01.412   replica-1 #6' },
      { title: 'ActiveMQ web console: ORDER.STATUS', text: 'Pending 0  Consumers 16  Enqueued 18440  Dequeued 18440\nMessage groups: none' },
      { title: 'The listener in status-sync.xml', text: '<jms:listener config-ref="AMQ_Config" destination="ORDER.STATUS"\n    numberOfConsumers="8"/>' },
    ],
    quick: {
      options: [
        { label: 'For tonight, scale to 1 replica and set the property orders.status.consumers to 1, then rerun the status repair query', ok: true, note: 'One consumer takes the events in the order the broker holds them, and the repair query fixes the 46 orders. It is slow: the queue grows, and the morning peak needs the 16 consumers back.', log: [['INFO', 'Runtime Manager: order-status-sync scaled to 1 replica, orders.status.consumers=1'], ['INFO', 'Repair: 46 orders set to their latest status from ORDER_STATUS_HISTORY']] },
        { label: 'Rerun the status repair query and change nothing else', ok: false, note: 'Tonight\'s 46 orders are corrected, but 16 consumers still race on the next events and new orders go wrong at once.', log: [['INFO', 'Repair: 46 orders set to their latest status'], ['WARN', 'replica-1 consumer 7: order NW-{n} PICKED saved after SHIPPED']] },
        { label: 'Restart the application', ok: false, note: 'The same 16 consumers come back and the race goes on.' },
      ],
      relapse: 10,
      back: [['INFO', 'Morning peak: order-status-sync scaled back to 2 replicas, 8 consumers each'], ['WARN', 'replica-1 consumer 5: order NW-{n} PACKED saved after SHIPPED'], ['WARN', 'Statuses go wrong again: nothing keeps the events of one order together.']],
    },
    permanent: {
      file: 'src/main/mule/order-status.xml (order-status-publisher)',
      where: 'Anypoint Studio: the JMS Publish of the publisher, Message section, JMS properties',
      lang: 'xml',
      before: STATUS_BEFORE,
      options: [
        {
          label: 'Set JMSXGroupID to the order id when publishing',
          ok: true,
          note: 'ActiveMQ message groups send every message with the same JMSXGroupID to one consumer, in order, while that consumer lives. Different orders still spread over all 16 consumers, so the throughput stays and each order is in sequence.',
          after: `<!-- order-status-publisher: src/main/mule/order-status.xml -->
<jms:publish config-ref="AMQ_Config" destination="ORDER.STATUS">
  <jms:message>
    <jms:body>#[payload]</jms:body>
    <jms:properties>#[{ JMSXGroupID: payload.orderId }]</jms:properties>
  </jms:message>
</jms:publish>

<!-- order-status-sync: src/main/mule/status-sync.xml -->
<jms:listener config-ref="AMQ_Config" destination="ORDER.STATUS"
    numberOfConsumers="8"/>`,
        },
        {
          label: 'Set numberOfConsumers to 1 on the listener',
          ok: false,
          note: 'Each replica still has its own consumer, so with 2 replicas two consumers race as before. And the throughput drops to an eighth.',
          after: STATUS_BEFORE.replace('numberOfConsumers="8"', 'numberOfConsumers="1"'),
        },
        {
          label: 'Make the listener an exclusive consumer with ORDER.STATUS?consumer.exclusive=true',
          ok: false,
          note: 'The order is kept, but the broker sends every message to one consumer and the other 15 wait. The morning peak of 40,000 events an hour backs up behind a consumer that handles about 6,000.',
          after: STATUS_BEFORE.replace('destination="ORDER.STATUS"\n    numberOfConsumers', 'destination="ORDER.STATUS?consumer.exclusive=true"\n    numberOfConsumers'),
        },
      ],
    },
    retest: [
      ['INFO', 'Morning peak: 2 replicas, 16 consumers, 41,200 events an hour'],
      ['DEBUG', 'ActiveMQ: group NW-{n} assigned to replica-1 consumer 4'],
      ['INFO', 'status-syncFlow: PICKED then SHIPPED for NW-{n} on the same consumer, 0 orders with a wrong status'],
    ],
    cause: 'A queue with several consumers gives each message to whichever consumer is free. Two events of the same order taken a few milliseconds apart run in parallel, and the older one can be saved last. Nothing tells the broker that the events of one order belong together.',
    runbook: {
      quick: 'Drop to one consumer on one replica for the night and repair the statuses from the history table.',
      permanent: 'Set JMSXGroupID to the order id on the JMS Publish. ActiveMQ then keeps each order on one consumer, in order, while all consumers stay busy with different orders.',
      where: ['order-status-publisher: src/main/mule/order-status.xml, jms:properties of the jms:publish', 'order-status-sync keeps numberOfConsumers="8"'],
      prevent: ['Store the event time with the status and skip an update that is older than the saved one', 'For every queue with more than one consumer, write down whether the order of messages matters'],
    },
  },

  {
    id: 'activemq-no-failover-url',
    title: 'Broker failover leaves the app on the dead node',
    severity: 'P1',
    error: 'JMS:CONNECTIVITY: Could not connect to broker URL: tcp://amq-a.example.internal:61616. Reason: java.net.ConnectException: Connection refused',
    symptom: 'The primary broker failed and the standby took over. The app keeps reconnecting to the dead primary and reads nothing.',
    story:
      'Pelican Wholesale runs ActiveMQ as a primary and standby pair on shared storage: amq-a is live, amq-b waits for the lock. At 02:00 the disk of amq-a failed and amq-b became live within a minute. Producers that use a failover URL moved to amq-b. picking-jms-consumer has only amq-a in its broker URL, so it retries amq-a forever while pick requests pile up on amq-b.',
    app: 'picking-jms-consumer',
    flow: {
      name: 'pick-requestsFlow',
      steps: [
        ['src', 'JMS On New Message', 'PICK.REQUESTS, brokerUrl tcp://amq-a only'],
        ['map', 'Transform Message', 'order to pick list'],
        ['http', 'HTTP Request', 'POST warehouse pick API'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'JMS On New Message', 'PICK.REQUESTS, failover:(amq-a, amq-b)'],
        ['map', 'Transform Message', 'order to pick list'],
        ['http', 'HTTP Request', 'POST warehouse pick API'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'waiting', label: 'Pick requests waiting on amq-b', start: 640, broken: 30, patched: -60, fixed: -60 },
      { id: 'consumers', label: 'Consumers on PICK.REQUESTS', start: 0, broken: -4, patched: 4, fixed: 4, max: 4 },
    ],
    logs: {
      start: [
        ['ERROR', 'AMQ_Config: JMS:CONNECTIVITY Could not connect to broker URL: tcp://amq-a.example.internal:61616. Reason: java.net.ConnectException: Connection refused'],
        ['INFO', 'amq-b: acquired the store lock, broker is now live'],
      ],
      broken: [
        ['WARN', 'AMQ_Config: reconnecting to tcp://amq-a.example.internal:61616, attempt {n}'],
        ['ERROR', 'AMQ_Config: JMS:CONNECTIVITY Connection refused (tcp://amq-a.example.internal:61616)'],
      ],
      patched: [['INFO', 'pick-requestsFlow: pick request PK-{n} sent to the warehouse']],
      fixed: [['INFO', 'pick-requestsFlow: pick request PK-{n} sent to the warehouse']],
      deployed: [['INFO', 'FailoverTransport: Successfully connected to tcp://amq-b.example.internal:61616']],
    },
    evidence: [
      { title: 'Broker status', text: 'amq-a  DOWN (disk failure 02:00:12)\namq-b  LIVE since 02:00:58, PICK.REQUESTS pending 640, consumers 0' },
      { title: 'amq.brokerUrl in config/prod.yaml', text: 'amq:\n  brokerUrl: "tcp://amq-a.example.internal:61616"' },
      { title: 'The connection in global.xml', text: AMQ_CONN.replace('brokerUrl="${amq.brokerUrl}"/>', 'brokerUrl="${amq.brokerUrl}"/>\n    <reconnection><reconnect-forever frequency="10000"/></reconnection>') },
    ],
    quick: {
      options: [
        { label: 'Set amq.brokerUrl to tcp://amq-b.example.internal:61616 in Runtime Manager and restart the app', ok: true, note: 'The app connects to the live broker and drains the queue. When operations fail back to amq-a after the disk is replaced, amq-b becomes the standby again and the app is stuck once more.', log: [['INFO', 'Runtime Manager: property amq.brokerUrl changed, application restarted'], ['INFO', 'AMQ_Config: connected to tcp://amq-b.example.internal:61616']] },
        { label: 'Restart the application', ok: false, note: 'The URL still names amq-a only. The app starts and retries the dead broker again.', log: [['INFO', 'Application restarted'], ['ERROR', 'AMQ_Config: JMS:CONNECTIVITY Connection refused (tcp://amq-a.example.internal:61616)']] },
        { label: 'Ask operations to restart amq-a', ok: false, note: 'amq-a has a failed disk, and amq-b holds the store lock. Even a healthy amq-a would start as the standby and refuse client connections.' },
      ],
      relapse: 10,
      back: [['INFO', 'Operations: disk replaced, failing back to amq-a, amq-b now standby'], ['ERROR', 'AMQ_Config: JMS:CONNECTIVITY Connection refused (tcp://amq-b.example.internal:61616)'], ['WARN', 'The app is pinned to one broker again and stops reading.']],
    },
    permanent: {
      file: 'src/main/resources/config/prod.yaml',
      where: 'The properties file of the environment: amq.brokerUrl (used by the factory-configuration of AMQ_Config)',
      lang: 'yaml',
      before: `amq:
  user: "svc-picking"
  brokerUrl: "tcp://amq-a.example.internal:61616"`,
      options: [
        {
          label: 'Use the failover transport with both brokers',
          ok: true,
          note: 'The ActiveMQ failover transport knows both brokers and moves to the one that is live, in both directions. randomize=false tries amq-a first. timeout=30000 makes a send fail after 30 seconds while no broker is up, in place of hanging, and the Mule reconnection takes over from there.',
          after: `amq:
  user: "svc-picking"
  brokerUrl: "failover:(tcp://amq-a.example.internal:61616,tcp://amq-b.example.internal:61616)?randomize=false&initialReconnectDelay=1000&timeout=30000"`,
        },
        {
          label: 'List both brokers in the tcp URL, separated by a comma',
          ok: false,
          note: 'A tcp URL takes one host. The client does not read a comma list there, and the app fails to start with an invalid URI. Several brokers need the failover:( ) wrapper.',
          after: `amq:
  user: "svc-picking"
  brokerUrl: "tcp://amq-a.example.internal:61616,tcp://amq-b.example.internal:61616"`,
        },
        {
          label: 'Wrap amq-a alone in failover:( )',
          ok: false,
          note: 'The failover transport only tries the brokers in its list. With amq-a alone it reconnects to the dead node forever, as before.',
          after: `amq:
  user: "svc-picking"
  brokerUrl: "failover:(tcp://amq-a.example.internal:61616)"`,
        },
      ],
    },
    retest: [
      ['INFO', 'Operations: failing back to amq-a, amq-b goes to standby'],
      ['WARN', 'FailoverTransport: Transport (tcp://amq-b.example.internal:61616) failed, attempting to automatically reconnect: java.io.EOFException'],
      ['INFO', 'FailoverTransport: Successfully reconnected to tcp://amq-a.example.internal:61616'],
      ['INFO', 'pick-requestsFlow: 4 consumers on PICK.REQUESTS again, no restart needed'],
    ],
    cause: 'The broker URL names one host. A primary and standby pair needs the client to know both brokers, because the standby only accepts clients once it takes over. Reconnection on the Mule connection retries the same dead URL, so it cannot help.',
    runbook: {
      quick: 'Point amq.brokerUrl at the live broker and restart, and remember to change it back after the fail back.',
      permanent: 'Set amq.brokerUrl to failover:(tcp://amq-a:61616,tcp://amq-b:61616)?randomize=false with a send timeout, so the client follows the live broker by itself. Keep the reconnection strategy on the connection for the time when both are away.',
      where: ['src/main/resources/config/prod.yaml and every other environment file: amq.brokerUrl', 'src/main/mule/global.xml: jms:factory-configuration brokerUrl reads the property'],
      prevent: ['Test a broker failover in the test environment before each release', 'Alert when a queue has pending messages and 0 consumers for more than 5 minutes'],
    },
  },

  {
    id: 'activemq-prefetch-starvation',
    title: 'One consumer hoards the queue',
    severity: 'P2',
    error: 'No error: one consumer holds 1,000 prefetched messages, the other 7 are idle',
    symptom: 'Invoice PDFs are hours late. One consumer works through a full prefetch buffer while the other consumers wait.',
    story:
      'Bayline Carriers publishes a request to the queue INVOICE.RENDER for every invoice, about 1,000 at the end of the billing run. invoice-render-consumer runs on 2 replicas with 4 consumers each and calls a PDF service that takes about 2 seconds per invoice. At 02:00 replica-0 started first. Its first consumer took 1,000 messages into its prefetch buffer, and the 7 other consumers have nothing to do. At this pace the last invoice is ready after 06:00.',
    app: 'invoice-render-consumer',
    flow: {
      name: 'invoice-renderFlow',
      steps: [
        ['src', 'JMS On New Message', 'INVOICE.RENDER, 4 consumers, default prefetch 1000'],
        ['pdf', 'HTTP Request', 'PDF service, about 2 s'],
        ['db', 'Database Update', 'INVOICES pdf_status'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'JMS On New Message', 'INVOICE.RENDER, 4 consumers, prefetch 1'],
        ['pdf', 'HTTP Request', 'PDF service, about 2 s'],
        ['db', 'Database Update', 'INVOICES pdf_status'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'waiting', label: 'Invoices waiting to render', start: 1000, broken: -1, patched: -8, fixed: -8 },
      { id: 'idle', label: 'Idle consumers', start: 7, broken: 7, patched: -7, fixed: -7, max: 7 },
    ],
    logs: {
      start: [
        ['INFO', 'ActiveMQ: INVOICE.RENDER consumer replica-0 #1 dispatched 1000, replica-1 #1 to #4 dispatched 0'],
        ['INFO', 'invoice-renderFlow (replica-0 #1): invoice INV-{n} rendered'],
      ],
      broken: [
        ['INFO', 'invoice-renderFlow (replica-0 #1): invoice INV-{n} rendered'],
        ['DEBUG', 'replica-1: 4 consumers connected, 0 messages received'],
      ],
      patched: [['INFO', 'invoice-renderFlow: invoice INV-{n} rendered (8 consumers busy)']],
      fixed: [['INFO', 'invoice-renderFlow: invoice INV-{n} rendered (8 consumers busy, 1 in flight each)']],
    },
    evidence: [
      { title: 'ActiveMQ web console: INVOICE.RENDER consumers', text: 'Consumer         Prefetch  Dispatched  Dequeued\nreplica-0 #1         1000        1000       112\nreplica-0 #2         1000           0         0\nreplica-0 #3         1000           0         0\nreplica-0 #4         1000           0         0\nreplica-1 #1 to #4   1000           0         0' },
      { title: 'Queue INVOICE.RENDER', text: 'Pending 888  Consumers 8  Enqueued 1000  In flight 888' },
      { title: 'The listener in invoice-render.xml', text: '<jms:listener config-ref="AMQ_Config" destination="INVOICE.RENDER"\n    numberOfConsumers="4"/>' },
    ],
    quick: {
      options: [
        { label: 'Restart replica-0 so its prefetched messages go back to the queue', ok: true, note: 'When the consumer closes, the broker takes back the 888 unacknowledged messages and dispatches them round robin to the 8 consumers now connected. The invoice that was rendering may be rendered twice. The next restart where one replica comes up first does the same.', log: [['INFO', 'Runtime Manager: replica-0 restarted'], ['INFO', 'ActiveMQ: 888 messages redispatched to 8 consumers']] },
        { label: 'Scale invoice-render-consumer to 4 replicas', ok: false, note: 'The new consumers find the queue empty: all the messages are already dispatched to the buffer of replica-0 #1. They sit idle like the others.', log: [['INFO', 'Scaling to 4 replicas'], ['DEBUG', 'replica-3: 4 consumers connected, 0 messages received']] },
        { label: 'Give replica-0 a bigger worker', ok: false, note: 'The time goes to the PDF service, not the worker CPU. One consumer still renders one invoice at a time.' },
      ],
      relapse: 10,
      back: [['INFO', 'Next billing run: replica-1 restarted first after a deployment'], ['INFO', 'ActiveMQ: INVOICE.RENDER consumer replica-1 #1 dispatched 1000'], ['WARN', 'One consumer hoards the queue again: the prefetch is still 1000.']],
    },
    permanent: {
      file: 'src/main/mule/invoice-render.xml',
      where: 'Anypoint Studio: the AMQ_Config connection (Broker URL) of invoice-render-consumer',
      lang: 'xml',
      before: INVOICE_BEFORE,
      options: [
        {
          label: 'Set the queue prefetch to 1 on the broker URL',
          ok: true,
          note: 'jms.prefetchPolicy.queuePrefetch=1 lets each consumer hold one message at a time, so the broker hands the next invoice to whichever consumer is free. For slow messages a small prefetch spreads the work; keep the default for a queue of many small fast messages.',
          after: `<jms:config name="AMQ_Config">
  <jms:active-mq-connection username="\${amq.user}"
      password="\${secure::amq.password}">
    <jms:factory-configuration
        brokerUrl="\${amq.brokerUrl}?jms.prefetchPolicy.queuePrefetch=1"/>
  </jms:active-mq-connection>
</jms:config>

<jms:listener config-ref="AMQ_Config" destination="INVOICE.RENDER"
    numberOfConsumers="4"/>`,
        },
        {
          label: 'Raise numberOfConsumers to 16',
          ok: false,
          note: 'More consumers connect, but the first one still takes 1,000 messages into its buffer and the new ones get nothing.',
          after: INVOICE_BEFORE.replace('numberOfConsumers="4"', 'numberOfConsumers="16"'),
        },
        {
          label: 'Set maxConcurrency="16" on the flow',
          ok: false,
          note: 'maxConcurrency limits how many events the flow runs at once. Each consumer still delivers one message at a time, and the one with the full buffer is still the only one working.',
          after: INVOICE_BEFORE.replace('<jms:listener', '<flow name="invoice-renderFlow" maxConcurrency="16">\n  <jms:listener').replace('numberOfConsumers="4"/>', 'numberOfConsumers="4"/>\n  ...\n</flow>'),
        },
      ],
    },
    retest: [
      ['INFO', 'Next billing run: replica-1 restarted first, 1,000 invoices published'],
      ['DEBUG', 'ActiveMQ: INVOICE.RENDER prefetch 1, 1 in flight on each of 8 consumers'],
      ['INFO', 'invoice-renderFlow: 1,000 invoices rendered in 4 minutes'],
    ],
    cause: 'ActiveMQ pushes up to 1,000 messages (the default queue prefetch) to a consumer before it asks for more. The first consumer to connect takes the whole billing run into its buffer, and the broker has nothing left to give the others. With 2 seconds per message, one consumer does the work of eight.',
    runbook: {
      quick: 'Restart the replica that holds the buffer, so the broker takes the messages back and spreads them over every consumer.',
      permanent: 'Set jms.prefetchPolicy.queuePrefetch=1 on the broker URL of this app, so each consumer holds one slow message at a time.',
      where: ['src/main/mule/invoice-render.xml: brokerUrl of jms:factory-configuration', 'Or per queue: the destination option INVOICE.RENDER?consumer.prefetchSize=1'],
      prevent: ['Size the prefetch to the processing time: small for slow messages, large for fast ones', 'Alert when one consumer has more than 100 messages in flight and others have none'],
    },
  },
]
