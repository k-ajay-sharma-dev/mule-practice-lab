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
      'Brightmart publishes web orders to the queue ORDERS.NEW on ActiveMQ. orders-jms-consumer reads them with 4 consumers, inserts each order into ORDERS on SQL Server and publishes ORDER.ACCEPTED. Last month someone set ackMode IMMEDIATE to make the listener faster. Tonight the database cluster is failing over between nodes again and again. The web shop shows 37 orders that are nowhere in ORDERS.',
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
    second: {
      title: 'Redeliveries used up before the database is back',
      symptom: 'No order is lost from the queue any more, but during the next failover 190 orders end up in ActiveMQ.DLQ after a few seconds of retrying. The web shop shows them as not saved.',
      error: 'MULE:REDELIVERY_EXHAUSTED: Message NW-48911 redelivered 10 times, moved to ActiveMQ.DLQ',
      log: [
        ['WARN', 'orders-consumerFlow: transaction rolled back, NW-{n} delivery 10 of 10, 14 seconds after delivery 1'],
        ['ERROR', 'ActiveMQ: NW-{n} exceeded the redelivery limit, moved to ActiveMQ.DLQ'],
        ['INFO', 'ActiveMQ: store percent used 4, ORDERS rows with a repeated order id 0'],
        ['INFO', 'Orders_DB: failover still running, back in 4 minutes'],
      ],
      causes: [
        { label: 'The MERGE on order_id rejects a repeated order and rolls it back.' },
        { label: 'The listener commits the JMS transaction too early, before the insert has finished.' },
        { label: 'Each rollback returns the order at once, so the limit of 10 is used up in seconds while the failover lasts minutes.', ok: true },
        { label: 'ActiveMQ is out of store space and cannot hold the returned orders.' },
      ].map((o) => ({ ok: false, ...o })),
      fixWhere: 'The broker URL amq.brokerUrl in the properties file for the delay, and the redelivery policy of the listener in src/main/mule/orders-consumer.xml',
      fix: [
        {
          label: 'Add a redelivery delay of 5 seconds with exponential back off up to 120 seconds to the broker URL, and raise maxRedeliveryCount to 25',
          ok: true,
          note: 'Each rollback now waits longer than the one before, from 5 seconds up to 2 minutes, so 25 deliveries cover a failover of about 40 minutes. A real bad order still ends in the DLQ at the end.',
          log: [['INFO', 'AMQ_Config: redelivery delay 5 s, back off x2, maximum 120 s'], ['INFO', 'orders-consumerFlow: NW-{n} saved on delivery 9, 7 minutes after delivery 1']],
        },
        { label: 'Raise maxRedeliveryCount to 1000 and keep no delay', ok: false, note: 'The orders still come back at once, so 1000 deliveries are gone in a few minutes. When the database returns, all the redeliveries hit it at the same moment.' },
        { label: 'Remove the redelivery policy so that nothing is ever sent to the DLQ', ok: false, note: 'An order that can never be saved now comes back forever and blocks the queue. A real bad message needs a place to go.' },
        { label: 'Replay ActiveMQ.DLQ to ORDERS.NEW every morning with a script', ok: false, note: 'The orders are kept, but every failover still drops hundreds of them into the DLQ and they wait until the next morning to be saved.' },
      ],
      deployed: [['INFO', 'AMQ_Config: redelivery back off active, maxRedeliveryCount 25']],
      lesson: 'The rollback fix only showed its limit when a failover lasted longer than the retries. Compare how long the redeliveries last with the longest outage of the system behind the flow.',
    },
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
    second: {
      title: 'Good scan events parked as bad during a database outage',
      symptom: 'During a 3 minute outage of Tracking_DB, 380 valid scan events landed in DLQ.SHIPMENT.EVENTS and support got the alert. The parcel statuses are late.',
      error: 'MULE:REDELIVERY_EXHAUSTED: Message redelivered 5 times (last cause: DB:CONNECTIVITY)',
      log: [
        ['WARN', 'shipment-eventsFlow: DB:CONNECTIVITY Tracking_DB connection refused, BC-{n} rolled back, delivery 5'],
        ['ERROR', 'shipment-eventsFlow: MULE:REDELIVERY_EXHAUSTED for BC-{n}, published to DLQ.SHIPMENT.EVENTS'],
        ['DEBUG', 'shipment-eventsFlow: BC-{n} XML parsed without errors, status OUT_FOR_DELIVERY'],
      ],
      causes: [
        { label: 'The publish to the DLQ fails and the message is lost.', ok: false },
        { label: 'The limit of 5 counts every rollback, also those from a short database outage, so valid events are parked as if they were bad.', ok: true },
        { label: 'Bayline sends cut off XML again.', ok: false },
        { label: 'The listener ignores the redelivery policy and the old loop is back.', ok: false },
      ],
      fixWhere: 'src/main/mule/shipment-consumer.xml: the error-handler and the redelivery policy of shipment-eventsFlow',
      fix: [
        { label: 'Raise maxRedeliveryCount to 5000', ok: false, note: 'The outage is covered, but a really cut off message now loops 5000 times with one consumer and blocks every event behind it, as in the first problem.' },
        { label: 'Change the handler for DB:CONNECTIVITY to On Error Continue', ok: false, note: 'On Error Continue commits, so the events read during the outage are removed from the queue and never saved.' },
        { label: 'Replay DLQ.SHIPMENT.EVENTS to SHIPMENT.EVENTS after every outage', ok: false, note: 'Nobody can tell which DLQ messages are bad. Replaying a really cut off one makes it loop again, and the good ones still wait for a person.' },
        {
          label: 'Send MULE:EXPRESSION errors straight to the DLQ with On Error Continue, and let other errors roll back with a redelivery delay of 30 seconds and a count of 40',
          ok: true,
          note: 'A parse error never gets better, so it is parked at once. A database error rolls back and waits 30 seconds each time, so 40 deliveries cover about 20 minutes of outage and the good event is saved when the database returns.',
          log: [['INFO', 'shipment-eventsFlow: BC-{n} saved on delivery 7, 3 minutes after delivery 1']],
        },
      ],
      deployed: [['INFO', 'shipment-eventsFlow: MULE:EXPRESSION goes to DLQ.SHIPMENT.EVENTS at once, other errors roll back with a 30 s delay']],
      lesson: 'The limit that stopped the bad message also counts the good ones that meet a database outage. Park the errors that can never succeed at once, and give the temporary ones time.',
    },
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
      'Brightmart publishes every price change to the topic PRICE.CHANGES. price-jms-sync subscribes and sends each change to the web store price API. The app is redeployed every night at 02:00 and takes about 20 minutes to warm its cache. Any price change published in that window is lost: this morning 312 store prices were out of date.',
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
    second: {
      title: 'New replica refused while the old one holds the client ID',
      symptom: 'After the nightly deployment price-jms-sync does not start. The old version keeps running and the new version is rolled back, so no release goes live.',
      error: 'JMS:CONNECTIVITY: javax.jms.InvalidClientIDException: Broker: amq-a, Client: price-jms-sync already connected from /10.4.2.17:51022',
      log: [
        ['ERROR', 'AMQ_Config: InvalidClientIDException, Client: price-jms-sync already connected from 10.4.2.17'],
        ['WARN', 'Runtime Manager: new replica of price-jms-sync failed to start, deployment rolled back'],
        ['INFO', 'ActiveMQ: PRICE.CHANGES enqueued {n}, delivered to durable subscriber price-sync {n}, pending 0'],
      ],
      causes: [
        { label: 'The durable subscription was not created, so the broker refuses the client.', ok: false },
        { label: 'The pricing system stopped publishing and the app waits for messages.', ok: false },
        { label: 'The broker URL is wrong in the new version.', ok: false },
        { label: 'The rolling update starts the new replica while the old one is still connected, and a client ID may have only one connection.', ok: true },
      ],
      fixWhere: 'Runtime Manager: the deployment settings of price-jms-sync, update strategy',
      fix: [
        { label: 'Build the clientId from the build number, so each version has its own', ok: false, note: 'Every deployment creates a new durable subscription and the old one keeps collecting messages for nobody. Changes published between the two are missed and the broker store fills.' },
        { label: 'Scale to 2 replicas so that one is always up', ok: false, note: 'Both replicas use the same clientId and the second is refused. A durable subscription cannot be shared by two connections.' },
        {
          label: 'Set the update strategy to recreate in Runtime Manager, so the old replica stops before the new one starts',
          ok: true,
          note: 'One connection holds the clientId at a time. The price changes of the gap wait in the durable subscription, so none is lost. The gap is about 20 minutes because of the cache warm up, which a price feed can take.',
          log: [['INFO', 'Runtime Manager: update strategy recreate, old replica stopped'], ['INFO', 'AMQ_Config: durable subscriber price-sync reconnected, 96 messages delivered']],
        },
        { label: 'Remove the clientId and the durable setting again', ok: false, note: 'The restart works, but price changes published while the app is away are lost again, as in the first problem.' },
      ],
      deployed: [['INFO', 'price-jms-sync: recreate deployment finished, one connection with clientId price-jms-sync']],
      lesson: 'The durable subscription fixed the missed messages and brought a rule that the old setup never had: one connection per client ID. Check how your deployment starts the new version before you add a client ID.',
    },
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
      'Brightmart sends order status events (CREATED, PICKED, PACKED, SHIPPED) to the queue ORDER.STATUS. order-status-sync updates the order portal. It runs on 2 replicas with 8 consumers each to keep up with the morning peak. Events of one order often arrive a few milliseconds apart, so two consumers take them at the same time and the older one can finish last. 46 orders show the wrong status tonight.',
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
    second: {
      title: 'One locked row stalls a consumer and the orders pinned to it',
      symptom: 'Statuses are in the right order now, but at 03:10 about 600 orders stopped moving. Their status stayed the same for 7 minutes while the rest of the queue flowed.',
      error: 'No error: consumer replica-1 #6 has 600 messages in flight and dequeued 0 for 7 minutes',
      log: [
        ['WARN', 'replica-1 consumer 6: PORTAL_ORDERS update for NW-{n} running for 412 seconds, waiting on a row lock'],
        ['INFO', 'ActiveMQ: ORDER.STATUS consumer replica-1 #6 in flight 600, dequeued 0 for 7 minutes, other consumers dequeued 4100'],
        ['DEBUG', 'ActiveMQ: group NW-{n} assigned to replica-1 consumer 6, assignment kept'],
      ],
      causes: [
        { label: 'One consumer waits on a locked row in PORTAL_ORDERS, and the orders pinned to it wait behind it.', ok: true },
        { label: 'The group id is empty on some messages, so they are not kept together.', ok: false },
        { label: 'The broker lost the group assignments after a restart.', ok: false },
        { label: 'Replica-1 is out of memory and the consumer cannot work.', ok: false },
      ],
      fixWhere: 'Anypoint Studio: the Database Update of status-syncFlow, query timeout field',
      fix: [
        { label: 'Set numberOfConsumers to 32 so that more consumers can take over', ok: false, note: 'The groups already pinned stay with the stuck consumer. The new consumers only take new groups, and the 600 messages still wait.' },
        {
          label: 'Set a query timeout of 10 seconds on the Database Update, so a locked row fails and the message goes back to the queue',
          ok: true,
          note: 'The update raises DB:QUERY_EXECUTION after 10 seconds and On Error Propagate returns the message. The consumer is free again after 10 seconds instead of 7 minutes, and the pinned orders move on in order. A batch that locks rows for minutes should run outside the peak.',
          log: [['WARN', 'replica-1 consumer 6: NW-{n} update timed out after 10 s, returned to ORDER.STATUS'], ['INFO', 'replica-1 consumer 6: NW-{n} saved on delivery 2']],
        },
        { label: 'Remove JMSXGroupID from the publisher', ok: false, note: 'The stalled consumer is no longer a problem, but the events of one order race again and the portal shows old statuses, as in the first problem.' },
        { label: 'Restart replica-1 every hour', ok: false, note: 'A restart frees the consumer, but the pinned orders move to another consumer while the old update is still running, and the order of events can break. The lock returns with the next batch.' },
      ],
      deployed: [['INFO', 'status-syncFlow: query timeout 10 s on PORTAL_ORDERS update']],
      lesson: 'Message groups keep an order on one consumer, so one slow consumer now holds back everything pinned to it. Put a time limit on the slowest step of the flow, and watch dequeued per consumer.',
    },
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
      'Brightmart runs ActiveMQ as a primary and standby pair on shared storage: amq-a is live, amq-b waits for the lock. At 02:00 the disk of amq-a failed and amq-b became live within a minute. Producers that use a failover URL moved to amq-b. picking-jms-consumer has only amq-a in its broker URL, so it retries amq-a forever while pick requests pile up on amq-b.',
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
    second: {
      title: 'Both brokers unreachable and the app still shows Running',
      symptom: 'A network change blocked both brokers for 3 hours at night. Runtime Manager showed picking-jms-consumer as Running with no errors, and nobody knew pick requests were not read until the warehouse called at 04:00.',
      error: 'No error: FailoverTransport keeps reconnecting inside the client and reports nothing to the flow',
      log: [
        ['WARN', 'FailoverTransport: Failed to connect to tcp://amq-a.example.internal:61616 and tcp://amq-b.example.internal:61616, attempt {n}, will retry'],
        ['INFO', 'Runtime Manager: picking-jms-consumer status Running, errors 0, last message read 01:12'],
        ['WARN', 'Warehouse: 5,100 pick requests not received since 01:12'],
      ],
      causes: [
        { label: 'The failover URL lists only amq-a again after a redeploy.', ok: false },
        { label: 'The reconnection strategy of AMQ_Config gave up after too many attempts.', ok: false },
        { label: 'randomize=false sends the client to amq-b first, and amq-b is the standby.', ok: false },
        { label: 'The failover transport retries both brokers forever inside the client, so the app stays Running and no error reaches Mule or Runtime Manager.', ok: true },
      ],
      fixWhere: 'src/main/resources/config/prod.yaml: amq.brokerUrl, the options of the failover transport',
      fix: [
        {
          label: 'Add startupMaxReconnectAttempts=10 and maxReconnectAttempts=30 to the failover URL, so the connection fails with JMS:CONNECTIVITY after a few minutes',
          ok: true,
          note: 'The failover transport gives up, the connector raises JMS:CONNECTIVITY, and the reconnection of AMQ_Config keeps trying and logs every failure. Anypoint Monitoring can alert on those errors. The app still recovers by itself when a broker returns.',
          log: [['ERROR', 'AMQ_Config: JMS:CONNECTIVITY Could not connect to any broker after 30 attempts, reconnecting'], ['INFO', 'Monitoring: alert JMS connectivity errors sent to the on call']],
        },
        { label: 'Remove timeout=30000 from the failover URL', ok: false, note: 'The timeout only limits a send. The consumer still reconnects silently, and sends would hang with no end.' },
        { label: 'Raise initialReconnectDelay to 60000', ok: false, note: 'Slower retries report nothing either, and the app takes up to a minute longer to recover when a broker returns.' },
        { label: 'Alert in Runtime Manager when the application stops', ok: false, note: 'The application never stops. Its status stays Running, so that alert never fires.' },
      ],
      deployed: [['INFO', 'AMQ_Config: failover URL with maxReconnectAttempts 30, connectivity alert active']],
      lesson: 'The failover URL fixed the switch to the standby and also hid a full outage, because the client retries without telling anyone. Decide how long a connection may retry before it must report an error.',
    },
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
    second: {
      title: 'Eight busy consumers overload the PDF service',
      symptom: 'The billing run finishes in the right time, but about a third of the invoices fail with a 429 from the PDF service and go back to the queue for an hour.',
      error: 'HTTP:TOO_MANY_REQUESTS: 429 from the PDF service, at most 5 renders at the same time',
      log: [
        ['ERROR', 'invoice-renderFlow: HTTP:TOO_MANY_REQUESTS 429 from the PDF service, invoice INV-{n}'],
        ['WARN', 'PDF service: 8 renders requested, limit 5, 3 refused'],
        ['DEBUG', 'ActiveMQ: INVOICE.RENDER prefetch 1, 8 consumers, in flight 8, pending {n}'],
      ],
      causes: [
        { label: 'The prefetch of 1 makes the consumers ask for work too often, and the broker refuses them.', ok: false },
        { label: 'All 8 consumers now work at the same time, and the PDF service allows only 5 renders at once.', ok: true },
        { label: 'The PDF service is down.', ok: false },
        { label: 'Some invoice messages are corrupt and cannot be rendered.', ok: false },
      ],
      fixWhere: 'src/main/mule/invoice-render.xml: numberOfConsumers of the JMS listener, with 2 replicas',
      fix: [
        { label: 'Wrap the PDF call in until-successful with 5 retries, 10 seconds apart', ok: false, note: 'The refused calls retry while the consumer holds its message, and the retries add to the load at the limit of 5. The refused invoices wait longer and the service stays full.' },
        { label: 'Set the prefetch back to 1000', ok: false, note: 'One consumer hoards the queue again, which was the first problem.' },
        {
          label: 'Set numberOfConsumers to 2 on the listener, so 2 replicas run 4 renders at most',
          ok: true,
          note: 'Four consumers at 2 seconds each render about 7,200 invoices an hour, so the 1,000 of a billing run take about 9 minutes and stay under the limit of 5. If the PDF service raises its limit, change both numbers together.',
          log: [['INFO', 'invoice-renderFlow: 4 consumers, 1,000 invoices rendered in 9 minutes, 0 refused']],
        },
        { label: 'Raise the responseTimeout of the HTTP Request to 60 seconds', ok: false, note: 'A 429 is an immediate answer, so a longer wait changes nothing.' },
      ],
      deployed: [['INFO', 'invoice-renderFlow: 2 consumers on each replica, PDF service at 4 of 5 renders']],
      lesson: 'The prefetch fix put all 8 consumers to work, and the next limit was the service they call. When you add parallel consumers, check the concurrency limit of every system behind the flow.',
    },
    runbook: {
      quick: 'Restart the replica that holds the buffer, so the broker takes the messages back and spreads them over every consumer.',
      permanent: 'Set jms.prefetchPolicy.queuePrefetch=1 on the broker URL of this app, so each consumer holds one slow message at a time.',
      where: ['src/main/mule/invoice-render.xml: brokerUrl of jms:factory-configuration', 'Or per queue: the destination option INVOICE.RENDER?consumer.prefetchSize=1'],
      prevent: ['Size the prefetch to the processing time: small for slow messages, large for fast ones', 'Alert when one consumer has more than 100 messages in flight and others have none'],
    },
  },

  {
    id: 'activemq-request-reply-timeout',
    title: 'Shipping quote request times out before the reply',
    severity: 'P1',
    error: 'JMS:TIMEOUT: Failed to receive a response from the destination QUOTE.REQUESTS in 5000 MILLISECONDS',
    symptom: 'At the evening peak, checkout shows "Shipping is not available" for one cart in five. The carrier does answer, but after the checkout has given up.',
    story:
      'Brightmart checkout asks Bayline Carriers for a shipping quote. quote-jms-gateway publishes the cart to the queue QUOTE.REQUESTS with a publish-consume and waits for the answer on the temporary reply queue. Bayline answers in about 2 seconds, but between 18:00 and 21:00 their rating engine needs 6 to 12 seconds. The wait on the gateway is 5 seconds. 85 carts have failed in the last hour, and every one of them still got a quote that nobody read.',
    app: 'quote-jms-gateway',
    flow: {
      name: 'quote-requestFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /quote'],
        ['map', 'Transform Message', 'cart to quote request'],
        ['pub', 'JMS Publish Consume', 'QUOTE.REQUESTS, wait 5 seconds'],
        ['resp', 'Transform Message', 'reply to shipping options'],
      ],
      handler: ['On Error Propagate', 'ANY: HTTP 500 to checkout'],
      after: [
        ['src', 'HTTP Listener', 'POST /quote, response timeout 40 seconds'],
        ['map', 'Transform Message', 'cart to quote request'],
        ['pub', 'JMS Publish Consume', 'QUOTE.REQUESTS, wait 30 seconds'],
        ['resp', 'Transform Message', 'reply to shipping options'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'timeouts', label: 'Checkouts failed on a quote timeout', start: 85, broken: 6, patched: 0, fixed: 0 },
      { id: 'late', label: 'Quote replies sent after the caller left', start: 85, broken: 6, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['ERROR', 'quote-requestFlow: JMS:TIMEOUT Failed to receive a response from the destination QUOTE.REQUESTS in 5000 MILLISECONDS, cart CT-{n}'],
        ['WARN', 'ActiveMQ: reply for CT-{n} sent to temporary queue ID:amq-a-{id}:1, no consumer, discarded'],
      ],
      broken: [
        ['ERROR', 'quote-requestFlow: JMS:TIMEOUT Failed to receive a response in 5000 MILLISECONDS, cart CT-{n}'],
        ['WARN', 'ActiveMQ: late reply for CT-{n} discarded, temporary queue already deleted'],
      ],
      patched: [['INFO', 'quote-requestFlow: flat rate shipping offered for cart CT-{n}, no request sent']],
      fixed: [['INFO', 'quote-requestFlow: quote for cart CT-{n} received after 9 seconds, shipping options returned']],
    },
    evidence: [
      { title: 'Bayline responder log, 19:00 to 20:00', text: 'requests 4,812\nreply time p50 2.4 s, p95 11.8 s, max 14.2 s\nreplies sent to a deleted queue: 856' },
      { title: 'The publish-consume in quote-gateway.xml', text: '<jms:publish-consume config-ref="AMQ_Config" destination="QUOTE.REQUESTS">\n  <jms:message>\n    <jms:body>#[payload]</jms:body>\n  </jms:message>\n  <jms:consume-configuration maximumWait="5"\n      maximumWaitUnit="SECONDS"/>\n</jms:publish-consume>' },
      { title: 'Checkout API calls to /quote', text: 'status 200: 3,956\nstatus 500: 856 (JMS:TIMEOUT)\nSlowest successful call: 4.9 s' },
    ],
    quick: {
      options: [
        { label: 'Set quote.flatRate.enabled=true in Runtime Manager so checkout offers the flat rate until Bayline is fast again', ok: true, note: 'Checkout no longer waits for a quote, so carts complete with the flat rate and the failures stop. Customers pay the flat rate instead of the real quote, and when the flag is turned off the peak times out again.', log: [['INFO', 'Runtime Manager: property quote.flatRate.enabled changed to true'], ['INFO', 'quote-requestFlow: flat rate shipping offered, 0 requests sent']] },
        { label: 'Ask Bayline to purge QUOTE.REQUESTS', ok: false, note: 'The queue is not backing up. Requests are taken at once and answered slowly, so there is nothing to purge and the wait is still 5 seconds.', log: [['INFO', 'QUOTE.REQUESTS: pending 0, consumers 6']] },
        { label: 'Restart the application', ok: false, note: 'The wait is still 5 seconds and the rating engine is still slow at the peak. The first carts after the restart time out as before.', log: [['INFO', 'Application restarted'], ['ERROR', 'quote-requestFlow: JMS:TIMEOUT Failed to receive a response in 5000 MILLISECONDS, cart CT-{n}']] },
      ],
      relapse: 10,
      back: [['INFO', 'Marketing: real shipping quotes switched back on, quote.flatRate.enabled=false'], ['ERROR', 'quote-requestFlow: JMS:TIMEOUT Failed to receive a response in 5000 MILLISECONDS, cart CT-{n}'], ['WARN', 'Quotes time out again: the wait is still shorter than the slowest reply.']],
    },
    permanent: {
      file: 'src/main/mule/quote-gateway.xml',
      where: 'Anypoint Studio: the Consume configuration of the JMS Publish Consume and the response timeout of the HTTP Listener',
      lang: 'xml',
      before: `<flow name="quote-requestFlow">
  <http:listener config-ref="Checkout_HTTP" path="/quote"/>
  <ee:transform doc:name="Cart to quote request"/>
  <jms:publish-consume config-ref="AMQ_Config" destination="QUOTE.REQUESTS">
    <jms:message>
      <jms:body>#[payload]</jms:body>
    </jms:message>
    <jms:consume-configuration maximumWait="5"
        maximumWaitUnit="SECONDS"/>
  </jms:publish-consume>
  <ee:transform doc:name="Reply to shipping options"/>
</flow>`,
      options: [
        {
          label: 'Wait 30 seconds for the reply and give the HTTP Listener a 40 second response timeout',
          ok: true,
          note: 'The wait now covers the slowest reply Bayline has sent (14 seconds) with room to spare. The listener must wait longer than the JMS wait, or checkout still gets an HTTP timeout while the flow is waiting. A reply that never comes still fails after 30 seconds with JMS:TIMEOUT.',
          after: `<flow name="quote-requestFlow">
  <http:listener config-ref="Checkout_HTTP" path="/quote"
      responseTimeout="40000"/>
  <ee:transform doc:name="Cart to quote request"/>
  <jms:publish-consume config-ref="AMQ_Config" destination="QUOTE.REQUESTS">
    <jms:message>
      <jms:body>#[payload]</jms:body>
    </jms:message>
    <jms:consume-configuration maximumWait="30"
        maximumWaitUnit="SECONDS"/>
  </jms:publish-consume>
  <ee:transform doc:name="Reply to shipping options"/>
</flow>`,
        },
        {
          label: 'Wrap the publish-consume in until-successful with 3 retries',
          ok: false,
          note: 'Each retry publishes the same cart again. Bayline rates it 3 times, the load on the slow rating engine triples, and every attempt still waits only 5 seconds, so the slow carts fail after 15 seconds.',
          after: `<until-successful maxRetries="3" millisBetweenRetries="1000">
  <jms:publish-consume config-ref="AMQ_Config" destination="QUOTE.REQUESTS">
    <jms:message>
      <jms:body>#[payload]</jms:body>
    </jms:message>
    <jms:consume-configuration maximumWait="5"
        maximumWaitUnit="SECONDS"/>
  </jms:publish-consume>
</until-successful>`,
        },
        {
          label: 'Raise only the response timeout of the HTTP Listener to 40 seconds',
          ok: false,
          note: 'The JMS wait still ends after 5 seconds and raises JMS:TIMEOUT. The listener only waits longer for an error that comes at the same time as before.',
          after: `<http:listener config-ref="Checkout_HTTP" path="/quote"
    responseTimeout="40000"/>
...
<jms:consume-configuration maximumWait="5"
    maximumWaitUnit="SECONDS"/>`,
        },
        {
          label: 'Publish with a JMS Publish and read the reply with a JMS Consume on a fixed queue QUOTE.REPLIES',
          ok: false,
          note: 'A consume on a shared queue takes whichever reply is first, not the one for this cart, unless a selector on the correlation id is set. Without it, customers can get the shipping options of another cart.',
          after: `<jms:publish config-ref="AMQ_Config" destination="QUOTE.REQUESTS"/>
<jms:consume config-ref="AMQ_Config" destination="QUOTE.REPLIES"
    maximumWait="30" maximumWaitUnit="SECONDS"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Evening peak: 4,900 quote requests, reply time p95 12.1 s'],
      ['INFO', 'quote-requestFlow: quote for cart CT-{n} received after 11 seconds, shipping options returned'],
      ['INFO', 'quote-requestFlow: 4,900 quotes answered, 0 JMS:TIMEOUT'],
    ],
    cause: 'The gateway waits 5 seconds on the temporary reply queue, but the carrier needs up to 14 seconds at the peak. When the wait ends the gateway deletes the reply queue and fails the cart. The carrier still finishes the quote and sends a reply to a queue that is gone.',
    second: {
      title: 'A carrier outage ties up every worker thread for 30 seconds',
      symptom: 'Bayline had a 25 minute outage at 19:40. Every cart failed after 30 seconds, and the gateway also failed its own health check, so the load balancer removed both replicas.',
      error: 'JMS:TIMEOUT: Failed to receive a response in 30000 MILLISECONDS, and /health: HTTP:TIMEOUT',
      log: [
        ['ERROR', 'quote-requestFlow: JMS:TIMEOUT after 30000 ms, cart CT-{n}'],
        ['WARN', 'quote-jms-gateway: 118 of 120 worker threads waiting on a reply, oldest 29 s'],
        ['ERROR', 'health-checkFlow: /health answered after 12 s, replica marked unhealthy by the load balancer'],
        ['INFO', 'ActiveMQ: QUOTE.REQUESTS pending 0, broker memory 22%'],
      ],
      causes: [
        { label: 'The wait for the reply is still too short for the carrier.', ok: false },
        { label: 'The broker memory limit is reached and flow control blocks the gateway.', ok: false },
        { label: 'During the outage each cart holds a worker thread for 30 seconds, so 120 threads are used up and even the health check cannot run.', ok: true },
        { label: 'The temporary reply queue is deleted too early again.', ok: false },
      ],
      fixWhere: 'src/main/mule/quote-gateway.xml: maxConcurrency of quote-requestFlow and its error-handler',
      fix: [
        { label: 'Raise the JMS wait to 60 seconds so slow replies have more time', ok: false, note: 'The threads are held twice as long during an outage, and the pool is used up even faster.' },
        {
          label: 'Set maxConcurrency to 60 on quote-requestFlow and answer JMS:TIMEOUT with the flat rate in an On Error Continue',
          ok: true,
          note: 'At most 60 carts wait at once, so 60 threads stay free for the health check and other routes. Carts over the limit are refused at once, and a timeout returns the flat rate instead of an error. At 2 seconds a quote, 60 at once handle far more than the peak of 2 carts a second.',
          log: [['WARN', 'quote-requestFlow: JMS:TIMEOUT after 30000 ms, flat rate offered for cart CT-{n}'], ['INFO', 'health-checkFlow: /health answered in 40 ms']],
        },
        { label: 'Add 2 more replicas to the gateway', ok: false, note: 'Each new replica fills its 120 threads in the same way when the carrier is down. It only delays the failure and costs more.' },
        { label: 'Give the load balancer a health check timeout of 60 seconds', ok: false, note: 'The replica still cannot serve anything while its threads wait, and customers still wait 30 seconds for an error.' },
      ],
      deployed: [['INFO', 'quote-requestFlow: maxConcurrency 60, JMS:TIMEOUT answered with the flat rate']],
      lesson: 'A longer wait fixed the slow replies and made a full outage much worse, because every waiting cart holds a thread. Limit the concurrency of any flow that waits on another system, and keep a fallback.',
    },
    runbook: {
      quick: 'Turn on the flat rate fallback so checkout does not wait for a quote, and tell Bayline about the slow rating at the peak.',
      permanent: 'Set maximumWait on the consume-configuration of the JMS Publish Consume above the slowest known reply time (30 seconds) and make the HTTP Listener response timeout longer than that wait.',
      where: ['src/main/mule/quote-gateway.xml: consume-configuration of jms:publish-consume in quote-requestFlow', 'The responseTimeout of the http:listener of the same flow'],
      prevent: ['Set every request reply wait from the measured p99 of the other side, not from a default', 'Alert on JMS:TIMEOUT errors per hour on every publish-consume'],
    },
  },

  {
    id: 'activemq-shared-consumer-queue',
    title: 'Two apps share one queue and each gets half the orders',
    severity: 'P1',
    error: 'No error: each placed order is delivered to only one of the two apps',
    symptom: 'Loyalty points are missing on about half of the orders, and the invoices of the other half are not created. Both apps are healthy.',
    story:
      'Brightmart publishes every placed order to the topic VirtualTopic.ORDER.PLACED. When loyalty-jms-consumer was added next to billing-jms-consumer, a developer copied the listener of billing and kept its queue name Consumer.billing.VirtualTopic.ORDER.PLACED. Both apps now read from the same queue, and ActiveMQ gives each order to one of them. After a week, 3,140 orders have no loyalty points and 3,092 have no invoice.',
    app: 'loyalty-jms-consumer',
    flow: {
      name: 'loyalty-pointsFlow',
      steps: [
        ['src', 'JMS On New Message', 'Consumer.billing.VirtualTopic.ORDER.PLACED, 4 consumers'],
        ['map', 'Transform Message', 'order to points'],
        ['http', 'HTTP Request', 'POST loyalty API'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'JMS On New Message', 'Consumer.loyalty.VirtualTopic.ORDER.PLACED, 4 consumers'],
        ['map', 'Transform Message', 'order to points'],
        ['http', 'HTTP Request', 'POST loyalty API'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'nopoints', label: 'Orders without loyalty points', start: 3140, broken: 40, patched: -3140, fixed: 0 },
      { id: 'noinvoice', label: 'Orders without an invoice', start: 3092, broken: 38, patched: 38, fixed: -3092 },
    ],
    logs: {
      start: [
        ['INFO', 'ActiveMQ: queue Consumer.billing.VirtualTopic.ORDER.PLACED, consumers 8, enqueued 6232, dequeued 6232'],
        ['WARN', 'Reconcile: order NW-{n} has loyalty points but no invoice'],
      ],
      broken: [
        ['INFO', 'loyalty-pointsFlow: order NW-{n} points sent'],
        ['INFO', 'billing-invoiceFlow: order NW-{n+1} invoice created, order NW-{n} never seen by billing'],
      ],
      patched: [['INFO', 'loyalty-recalc: 3,140 orders given points from the ORDERS table']],
      fixed: [['INFO', 'loyalty-pointsFlow and billing-invoiceFlow: order NW-{n} received by both consumer queues']],
    },
    evidence: [
      { title: 'ActiveMQ web console: Queues', text: 'Name                                             Consumers  Enqueued  Dequeued\nConsumer.billing.VirtualTopic.ORDER.PLACED              8      6232      6232\n\nQueues named Consumer.loyalty.VirtualTopic.ORDER.PLACED: none' },
      { title: 'The listener in loyalty-points.xml', text: '<jms:listener config-ref="AMQ_Config"\n    destination="Consumer.billing.VirtualTopic.ORDER.PLACED"\n    numberOfConsumers="4"/>' },
      { title: 'Reconciliation of the last 7 days', text: 'Orders placed: 6,232\nWith loyalty points: 3,092\nWith an invoice: 3,140\nWith both: 0' },
    ],
    quick: {
      options: [
        { label: 'Run the loyalty recalculation job on the ORDERS table for the last 7 days and ask billing to rerun its invoice batch', ok: true, note: 'Both gaps are filled from the table of record and the reconciliation shows 0 missing. The two apps still share one queue, so tomorrow\'s orders are shared out between them again.', log: [['INFO', 'loyalty-recalc: 3,140 orders given points'], ['INFO', 'billing-batch: 3,092 invoices created']] },
        { label: 'Stop loyalty-jms-consumer so that billing reads every order', ok: false, note: 'Billing gets all the orders again, but loyalty points stop completely. One problem is traded for the other.', log: [['INFO', 'Runtime Manager: loyalty-jms-consumer stopped']] },
        { label: 'Raise numberOfConsumers of both apps to 8', ok: false, note: 'More consumers on the same queue only change who wins each message. Every order is still delivered to one app.', log: [['INFO', 'loyalty-pointsFlow: 8 consumers'], ['WARN', 'Reconcile: order NW-{n} has loyalty points but no invoice']] },
      ],
      relapse: 10,
      back: [['INFO', 'Reconcile: next day, orders placed 904'], ['WARN', 'Reconcile: 451 orders without loyalty points, 453 orders without an invoice'], ['WARN', 'The two apps still share one queue, so the orders are shared out again.']],
    },
    permanent: {
      file: 'src/main/mule/loyalty-points.xml',
      where: 'Anypoint Studio: the destination of the JMS listener of loyalty-pointsFlow',
      lang: 'xml',
      before: `<jms:listener config-ref="AMQ_Config"
    destination="Consumer.billing.VirtualTopic.ORDER.PLACED"
    numberOfConsumers="4"/>`,
      options: [
        {
          label: 'Listen on its own queue Consumer.loyalty.VirtualTopic.ORDER.PLACED',
          ok: true,
          note: 'With a virtual topic the broker copies each order into one queue per Consumer.<name>.VirtualTopic.<topic>. Loyalty gets its own queue with all the orders, and billing keeps its own. Each app can have several consumers and replicas on its own queue, and the queue keeps the orders while the app is down.',
          after: `<jms:listener config-ref="AMQ_Config"
    destination="Consumer.loyalty.VirtualTopic.ORDER.PLACED"
    numberOfConsumers="4"/>`,
        },
        {
          label: 'Listen on the topic VirtualTopic.ORDER.PLACED with a topic consumer',
          ok: false,
          note: 'A plain topic consumer has no queue behind it. Orders published while loyalty restarts are lost, and every replica of the app receives every order and awards the points several times.',
          after: `<jms:listener config-ref="AMQ_Config"
    destination="VirtualTopic.ORDER.PLACED">
  <jms:consumer-type>
    <jms:topic-consumer/>
  </jms:consumer-type>
</jms:listener>`,
        },
        {
          label: 'Keep the shared queue and let billing publish every order again to LOYALTY.ORDERS',
          ok: false,
          note: 'Billing now has to run before loyalty, and an order that billing fails on never reaches loyalty. The two apps depend on each other and the shared queue still shares the orders out.',
          after: `<jms:listener config-ref="AMQ_Config"
    destination="Consumer.billing.VirtualTopic.ORDER.PLACED"
    numberOfConsumers="4"/>
...
<!-- billing-jms-consumer: after the invoice -->
<jms:publish config-ref="AMQ_Config" destination="LOYALTY.ORDERS"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'ActiveMQ: queues Consumer.billing.VirtualTopic.ORDER.PLACED and Consumer.loyalty.VirtualTopic.ORDER.PLACED created on the first message'],
      ['INFO', 'Orders placed: 904, copied to 2 consumer queues'],
      ['INFO', 'Reconcile: 904 orders with loyalty points, 904 with an invoice, 0 missing'],
    ],
    cause: 'The two apps listen on the same consumer queue. A queue delivers each message once, to whichever consumer is free, so the orders are shared out between loyalty and billing and each app sees only some of them. The virtual topic only copies an order per queue name, and there is one queue.',
    second: {
      title: 'Loyalty points awarded twice after a timeout',
      symptom: 'Each app now sees every order, but 212 customers got their loyalty points twice this week.',
      error: 'No error: HTTP:TIMEOUT on the first call, but the points API had already awarded the points',
      log: [
        ['WARN', 'loyalty-pointsFlow: HTTP:TIMEOUT POST /points after 5000 ms, order NW-{n} returned to the queue, delivery 2'],
        ['INFO', 'Loyalty API: order NW-{n} awarded 120 points at 10:02:14 and again at 10:02:21'],
        ['DEBUG', 'ActiveMQ: Consumer.loyalty.VirtualTopic.ORDER.PLACED consumers 4, delivery count 2 for this message'],
        ['ERROR', 'Reconcile: 212 orders with double points this week'],
      ],
      causes: [
        { label: 'The points API is slow, so a call times out after it awarded the points, the message returns and the call runs again.', ok: true },
        { label: 'The old shared queue still delivers orders to loyalty as well.', ok: false },
        { label: 'Billing publishes the order to LOYALTY.ORDERS as well.', ok: false },
        { label: 'Two replicas of the app read the same message at the same time.', ok: false },
      ],
      fixWhere: 'src/main/mule/loyalty-points.xml: the HTTP Request of loyalty-pointsFlow',
      fix: [
        { label: 'Raise the responseTimeout of the HTTP Request to 60 seconds', ok: false, note: 'There are fewer timeouts, but a call that takes longer than 60 seconds still repeats. Consumers also wait longer on every slow call.' },
        { label: 'Set ackMode to IMMEDIATE on the listener', ok: false, note: 'The message never returns, so no second call. An order whose call really failed is lost, and its points never come.' },
        { label: 'Run a nightly job that removes double points', ok: false, note: 'Customers are corrected the next day, but the extra points can be spent in the meantime, and the cause stays.' },
        {
          label: 'Send the order id as an Idempotency-Key header on the POST to the points API',
          ok: true,
          note: 'The API treats a call with a key it has seen as the same call and returns the first answer. A repeat after a timeout awards nothing more, and a real failure is still retried. Ask the API team how long it keeps the keys, at least one day.',
          log: [['INFO', 'loyalty-pointsFlow: NW-{n} repeated call answered from key NW-{n}, 0 extra points']],
        },
      ],
      deployed: [['INFO', 'loyalty-pointsFlow: Idempotency-Key header set from the order id']],
      lesson: 'Its own queue fixed the missing orders and made the flow retry on every error, so a timeout now repeats a call that had worked. When a flow can run twice for one message, make the call safe to repeat.',
    },
    runbook: {
      quick: 'Recalculate the loyalty points and rerun the invoices for the missed orders from the ORDERS table.',
      permanent: 'Give each app its own queue name Consumer.<app>.VirtualTopic.ORDER.PLACED, and set the destination of its JMS listener to that name.',
      where: ['src/main/mule/loyalty-points.xml: destination of jms:listener in loyalty-pointsFlow', 'Every new subscriber of a virtual topic needs its own Consumer.<app> prefix'],
      prevent: ['Name the queue after the app that reads it, never copy a listener without changing the destination', 'Reconcile the orders placed against the points and invoices created every day'],
    },
  },

  {
    id: 'activemq-giant-message-flow-control',
    title: 'A 120 MB catalog message stalls every publisher',
    severity: 'P1',
    error: 'JMS:PUBLISHING: Failed to publish to CATALOG.EXPORT: javax.jms.ResourceAllocationException: Usage Manager Memory Limit reached. Stopping producer to prevent flooding queue://CATALOG.EXPORT',
    symptom: 'The nightly product export hangs, then fails. Other apps that publish to the same broker slow down for the same minutes.',
    story:
      'Brightmart sends its product catalog to the web store with catalog-jms-exporter. The flow reads the catalog file from SFTP and publishes the whole 120 MB JSON as one message to the queue CATALOG.EXPORT. The broker has a memory limit of 512 MB, and the queue keeps the message in memory until the web store reads it. At 02:00 the publish waits for space for 60 seconds and fails. Orders published during the same minutes take 20 seconds each.',
    app: 'catalog-jms-exporter',
    flow: {
      name: 'catalog-exportFlow',
      steps: [
        ['src', 'Scheduler', 'every day at 02:00'],
        ['read', 'SFTP Read', '/catalog/export.json, 120 MB'],
        ['pub', 'JMS Publish', 'CATALOG.EXPORT, one message with the whole file'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every day at 02:00'],
        ['read', 'SFTP Read', '/catalog/export.json, streamed'],
        ['pub', 'JMS Publish', 'CATALOG.EXPORT, a pointer of 400 bytes to the SFTP file'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'mem', label: 'Broker memory used (percent)', start: 92, broken: 2, patched: -40, fixed: -60, max: 100 },
      { id: 'blocked', label: 'Publishers waiting on the broker', start: 6, broken: 1, patched: -6, fixed: -6 },
    ],
    logs: {
      start: [
        ['WARN', 'ActiveMQ: Usage(default:memory) percentage 92%, producers blocked: 6'],
        ['ERROR', 'catalog-exportFlow: JMS:PUBLISHING Usage Manager Memory Limit reached, message of 120 MB not accepted'],
      ],
      broken: [
        ['WARN', 'ActiveMQ: Usage(default:memory) percentage {n}%, producer flow control active'],
        ['ERROR', 'catalog-exportFlow: JMS:PUBLISHING Failed to publish to CATALOG.EXPORT after 60000 ms'],
      ],
      patched: [['INFO', 'ActiveMQ: CATALOG.EXPORT purged, memory 41%, producers released']],
      fixed: [['INFO', 'catalog-exportFlow: pointer for export 2026-11-04 published (412 bytes), broker memory 38%']],
    },
    evidence: [
      { title: 'ActiveMQ web console: broker', text: 'Memory percent used: 92\nStore percent used: 31\nProducers blocked by flow control: 6\n\nQueue CATALOG.EXPORT: pending 1, size 120.4 MB' },
      { title: 'The publish in catalog-export.xml', text: '<jms:publish config-ref="AMQ_Config" destination="CATALOG.EXPORT">\n  <jms:message>\n    <jms:body>#[payload]</jms:body>\n  </jms:message>\n</jms:publish>' },
      { title: 'Publish time of the orders app, 02:00 to 02:05', text: 'ORDERS.NEW publish: usual 4 ms, now p95 19,800 ms\nCause: producer flow control, broker memory above the limit' },
    ],
    quick: {
      options: [
        { label: 'Purge CATALOG.EXPORT in the ActiveMQ web console and rerun the export tomorrow in the quiet hour of 04:00', ok: true, note: 'The 120 MB message leaves memory, the blocked publishers are released and the broker is healthy. The export that failed is gone, and the next run publishes the same giant message and fills the memory again.', log: [['INFO', 'ActiveMQ console: CATALOG.EXPORT purged, 1 message removed'], ['INFO', 'ActiveMQ: memory 41%, producers released']] },
        { label: 'Ask the web store team to read CATALOG.EXPORT faster', ok: false, note: 'The web store cannot read the message until it is accepted, and it is stuck at the publish. A faster reader does not free memory that is already full.' },
        { label: 'Restart catalog-jms-exporter', ok: false, note: 'The publish that was waiting is dropped, but the message already in the queue still holds the memory, and the next run adds another 120 MB.', log: [['INFO', 'Application restarted'], ['WARN', 'ActiveMQ: Usage(default:memory) percentage 92%, producers blocked: 6']] },
      ],
      relapse: 10,
      back: [['INFO', 'catalog-exportFlow: scheduled run 2026-11-05 02:00, publishing 120 MB'], ['WARN', 'ActiveMQ: Usage(default:memory) percentage 95%, producer flow control active'], ['ERROR', 'catalog-exportFlow: JMS:PUBLISHING Usage Manager Memory Limit reached']],
    },
    permanent: {
      file: 'src/main/mule/catalog-export.xml',
      where: 'Anypoint Studio: the end of catalog-exportFlow, before the JMS Publish',
      lang: 'xml',
      before: `<flow name="catalog-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 2 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <sftp:read config-ref="Catalog_SFTP" path="/catalog/export.json"/>
  <jms:publish config-ref="AMQ_Config" destination="CATALOG.EXPORT">
    <jms:message>
      <jms:body>#[payload]</jms:body>
    </jms:message>
  </jms:publish>
</flow>`,
      options: [
        {
          label: 'Publish a small pointer to the file on SFTP and let the web store read the file itself',
          ok: true,
          note: 'The message is a few hundred bytes with the path, size and checksum of the file, so the broker never holds the catalog. The web store reads the file from SFTP at its own pace. The file stays on SFTP until the web store confirms it, and the pointer carries the checksum so a half written file is detected.',
          after: `<flow name="catalog-exportFlow">
  <scheduler>
    <scheduling-strategy>
      <cron expression="0 0 2 * * ?"/>
    </scheduling-strategy>
  </scheduler>
  <sftp:read config-ref="Catalog_SFTP" path="/catalog/export.json"/>
  <set-variable variableName="fileInfo"
      value="#[{ path: attributes.path, size: attributes.size, exportId: now() as String { format: 'yyyyMMdd' } }]"/>
  <jms:publish config-ref="AMQ_Config" destination="CATALOG.EXPORT">
    <jms:message>
      <jms:body>#[output application/json --- vars.fileInfo]</jms:body>
      <jms:properties>#[{ exportId: vars.fileInfo.exportId }]</jms:properties>
    </jms:message>
  </jms:publish>
</flow>`,
        },
        {
          label: 'Add jms.useCompression=true to the broker URL',
          ok: false,
          note: 'A JSON catalog shrinks to about 20 MB, but that is still one message the broker keeps in memory, and the catalog grows every month. The next large export hits the same limit.',
          after: `amq:
  brokerUrl: "\${amq.brokerUrl}?jms.useCompression=true"`,
        },
        {
          label: 'Raise sendTimeout on the broker URL to 300000',
          ok: false,
          note: 'The publisher waits 5 minutes instead of 1 for memory that does not free up, and the other publishers stay blocked 5 times longer. Producer flow control is working as designed.',
          after: `amq:
  brokerUrl: "\${amq.brokerUrl}?jms.sendTimeout=300000"`,
        },
        {
          label: 'Set useAsyncSend=true on the broker URL',
          ok: false,
          note: 'An async send does not wait for the broker reply, so the flow ends with success. The broker still blocks the producer connection when memory is full, and now the failure is not seen by the flow at all.',
          after: `amq:
  brokerUrl: "\${amq.brokerUrl}?jms.useAsyncSend=true"`,
        },
      ],
    },
    retest: [
      ['INFO', 'catalog-exportFlow: scheduled run 2026-11-05 02:00, file 120 MB read from SFTP'],
      ['INFO', 'catalog-exportFlow: pointer for export 20261105 published (412 bytes), broker memory 38%'],
      ['INFO', 'catalog-store-sync: export 20261105 read from SFTP, 18,400 products updated, orders publish stayed at 4 ms'],
    ],
    cause: 'ActiveMQ keeps queue messages in broker memory until they are read, and a message of 120 MB takes a quarter of the memory limit. When the limit is reached, producer flow control blocks every publisher on the broker, not only the one that sent the big message.',
    second: {
      title: 'A late pointer opens a newer file',
      symptom: 'The web store sync was stopped for 26 hours for a release. When it started it read the pointer of the day before, opened the file and found a different catalog. The catalog of that day was never applied.',
      error: 'catalog-store-sync: checksum mismatch for export 20261105 (expected size 120.4 MB, file has 121.9 MB)',
      log: [
        ['INFO', 'catalog-exportFlow: export 20261106 written to /catalog/export.json at 02:00, replaced the file of 20261105'],
        ['ERROR', 'catalog-store-sync: export 20261105 checksum mismatch, expected size 120.4 MB, file has 121.9 MB'],
        ['WARN', 'catalog-store-sync: pointer 20261105 rejected, 18,400 products not updated'],
        ['INFO', 'ActiveMQ: CATALOG.EXPORT message of 412 bytes, broker memory 38%'],
      ],
      causes: [
        { label: 'The broker memory limit is reached again.', ok: false },
        { label: 'The pointer message is too large for the queue.', ok: false },
        { label: 'Every export is written to the same path, so a pointer that is read late points to a newer file.', ok: true },
        { label: 'The SFTP user cannot read the file.', ok: false },
      ],
      fixWhere: 'src/main/mule/catalog-export.xml: the file name written to SFTP and the path in the pointer of catalog-exportFlow',
      fix: [
        { label: 'Delay the 02:00 export until the store sync has finished reading', ok: false, note: 'If the sync is down, the export waits for ever or overwrites the file anyway, and the catalog of the store gets older every day.' },
        { label: 'Set a time to live of 1 hour on the pointer', ok: false, note: 'The late pointer expires and is moved to the DLQ. The old catalog is never applied, and the file is still replaced.' },
        {
          label: 'Write each export to a dated file name such as /catalog/export-20261105.json and put that path in the pointer',
          ok: true,
          note: 'Every pointer names its own file, so a late reader gets the right catalog or a clear file not found, never a newer one. Delete files older than 7 days with a scheduled cleanup so the folder does not fill.',
          log: [['INFO', 'catalog-exportFlow: export 20261106 written to /catalog/export-20261106.json'], ['INFO', 'catalog-store-sync: pointer 20261105 read, 18,400 products updated']],
        },
        { label: 'Let the store sync ignore a pointer when the checksum fails', ok: false, note: 'That only hides the error that is already raised. The catalog of that day is still never applied.' },
      ],
      deployed: [['INFO', 'catalog-exportFlow: dated export files, cleanup of files older than 7 days active']],
      lesson: 'The pointer fixed the broker memory, and it also made the file and the message live apart. A pointer is only as good as the file it names, so give every file its own name.',
    },
    runbook: {
      quick: 'Purge the giant message from the queue so the memory frees up, then rerun the export in a quiet hour.',
      permanent: 'Use the claim check pattern: keep the file on SFTP and publish a small pointer with the path, size and exportId. The consumer reads the file from SFTP.',
      where: ['src/main/mule/catalog-export.xml: the jms:publish at the end of catalog-exportFlow', 'catalog-store-sync: the listener reads the pointer and opens the file from SFTP'],
      prevent: ['Keep a JMS message under 1 MB: send files by reference', 'Alert when broker memory is above 70 percent'],
    },
  },

  {
    id: 'activemq-consumers-exceed-db-pool',
    title: 'More consumers than database connections',
    severity: 'P2',
    error: 'DB:CONNECTIVITY: Timeout waiting for idle object (pool maxTotal 5, maxWaitMillis 5000)',
    symptom: 'Return restock messages fail and roll back in waves. After 10 deliveries they land in DLQ.RETURNS.RESTOCK, though the Oracle database is healthy.',
    story:
      'Brightmart restocks the shelf when a return is scanned. restock-jms-consumer reads RETURNS.RESTOCK with 12 consumers in a JMS transaction and updates INVENTORY on Oracle. The database pool of the app has 5 connections, and the update takes 1.5 to 3 seconds because it locks the stock row. Seven consumers are always waiting for a connection, and after 5 seconds they give up. 640 messages went to the DLQ since morning.',
    app: 'restock-jms-consumer',
    flow: {
      name: 'returns-restockFlow',
      steps: [
        ['src', 'JMS On New Message', 'RETURNS.RESTOCK, ALWAYS_BEGIN, 12 consumers'],
        ['map', 'Transform Message', 'return scan to stock change'],
        ['db', 'Database Update', 'INVENTORY on Oracle, pool of 5'],
      ],
      handler: ['On Error Propagate', 'ANY: rolls back, 10 redeliveries then DLQ'],
      after: [
        ['src', 'JMS On New Message', 'RETURNS.RESTOCK, ALWAYS_BEGIN, 4 consumers'],
        ['map', 'Transform Message', 'return scan to stock change'],
        ['db', 'Database Update', 'INVENTORY on Oracle, pool of 5'],
      ],
    },
    failAt: 'db',
    metrics: [
      { id: 'dlq', label: 'Messages in DLQ.RETURNS.RESTOCK', start: 640, broken: 25, patched: 0, fixed: 0 },
      { id: 'rolled', label: 'Rollbacks per minute', start: 180, broken: 30, patched: -150, fixed: -180 },
    ],
    logs: {
      start: [
        ['ERROR', 'returns-restockFlow: DB:CONNECTIVITY Timeout waiting for idle object (pool maxTotal 5, maxWaitMillis 5000), return RT-{n}'],
        ['WARN', 'returns-restockFlow: transaction rolled back, RT-{n} redelivered (delivery 4)'],
      ],
      broken: [
        ['ERROR', 'returns-restockFlow: DB:CONNECTIVITY Timeout waiting for idle object, return RT-{n}'],
        ['WARN', 'ActiveMQ: RT-{n} redelivered 10 times, sent to DLQ.RETURNS.RESTOCK'],
      ],
      patched: [['INFO', 'returns-restockFlow: return RT-{n} restocked (1 consumer, DLQ replayed)']],
      fixed: [['INFO', 'returns-restockFlow: return RT-{n} restocked, 4 consumers, pool 5, 0 timeouts']],
    },
    evidence: [
      { title: 'Database pool settings in global.xml', text: '<db:config name="Inventory_DB">\n  <db:oracle-connection host="\${db.host}" port="1521"\n      serviceName="\${db.service}" user="\${db.user}"\n      password="\${secure::db.password}">\n    <db:pooling-profile maxPoolSize="5" maxWait="5" maxWaitUnit="SECONDS"/>\n  </db:oracle-connection>\n</db:config>' },
      { title: 'The listener in returns-restock.xml', text: '<jms:listener config-ref="AMQ_Config" destination="RETURNS.RESTOCK"\n    transactionalAction="ALWAYS_BEGIN" numberOfConsumers="12"/>' },
      { title: 'Oracle: sessions of the application user', text: 'SELECT COUNT(*) FROM v$session WHERE username = \'SVC_RESTOCK\';\n5\n\nSESSIONS_PER_USER limit of the profile: 20' },
    ],
    quick: {
      options: [
        { label: 'Set restock.consumers=1 in Runtime Manager and replay the 640 messages from DLQ.RETURNS.RESTOCK to RETURNS.RESTOCK', ok: true, note: 'One consumer never waits for a connection, so the 640 returns are restocked. A single consumer is slow, and when the property goes back to 12 for the busy hours the timeouts return.', log: [['INFO', 'Runtime Manager: property restock.consumers changed to 1'], ['INFO', 'ActiveMQ console: 640 messages moved from DLQ.RETURNS.RESTOCK to RETURNS.RESTOCK']] },
        { label: 'Replay the 640 messages from the DLQ and change nothing else', ok: false, note: 'The 12 consumers compete for 5 connections again and the same messages time out and return to the DLQ.', log: [['INFO', 'ActiveMQ console: 640 messages moved to RETURNS.RESTOCK'], ['ERROR', 'returns-restockFlow: DB:CONNECTIVITY Timeout waiting for idle object, return RT-{n}']] },
        { label: 'Ask the database team to kill the sessions that wait on the INVENTORY row locks', ok: false, note: 'The locks are the short normal ones of the updates themselves. Killing sessions rolls back good work, and the next wave of 12 consumers locks the rows again.' },
      ],
      relapse: 10,
      back: [['INFO', 'Busy hours: restock.consumers set back to 12'], ['ERROR', 'returns-restockFlow: DB:CONNECTIVITY Timeout waiting for idle object, return RT-{n}'], ['WARN', 'Messages roll back in waves again: 12 consumers still share 5 connections.']],
    },
    permanent: {
      file: 'src/main/mule/returns-restock.xml',
      where: 'Anypoint Studio: the number of consumers of the JMS listener of returns-restockFlow, next to the pooling profile of Inventory_DB',
      lang: 'xml',
      before: `<db:pooling-profile maxPoolSize="5" maxWait="5" maxWaitUnit="SECONDS"/>

<jms:listener config-ref="AMQ_Config" destination="RETURNS.RESTOCK"
    transactionalAction="ALWAYS_BEGIN" numberOfConsumers="12">
  <redelivery-policy maxRedeliveryCount="10"/>
</jms:listener>`,
      options: [
        {
          label: 'Set numberOfConsumers to 4 so that the consumers never outnumber the pool of 5',
          ok: true,
          note: 'Each consumer holds one connection while its update runs, so 4 consumers always find a free one and nothing waits. At 2 seconds an update, 4 consumers restock about 7,200 returns an hour, more than the 3,000 of the busiest hour. Keep the consumers below maxPoolSize, and change both together.',
          after: `<db:pooling-profile maxPoolSize="5" maxWait="5" maxWaitUnit="SECONDS"/>

<jms:listener config-ref="AMQ_Config" destination="RETURNS.RESTOCK"
    transactionalAction="ALWAYS_BEGIN" numberOfConsumers="4">
  <redelivery-policy maxRedeliveryCount="10"/>
</jms:listener>`,
        },
        {
          label: 'Raise maxPoolSize to 50 to match the 12 consumers and more',
          ok: false,
          note: 'The Oracle profile allows 20 sessions for the application user. The pool fails with ORA-02391 (exceeded simultaneous SESSIONS_PER_USER limit) above 20, and more connections only add more sessions that wait on the same stock rows.',
          after: `<db:pooling-profile maxPoolSize="50" maxWait="5" maxWaitUnit="SECONDS"/>

<jms:listener config-ref="AMQ_Config" destination="RETURNS.RESTOCK"
    transactionalAction="ALWAYS_BEGIN" numberOfConsumers="12">
  <redelivery-policy maxRedeliveryCount="10"/>
</jms:listener>`,
        },
        {
          label: 'Raise the pool maxWait to 60 seconds',
          ok: false,
          note: 'The consumers wait longer for a connection and fewer time out, but each transaction stays open for up to a minute. Throughput is still limited by 5 connections, the queue backs up and the broker timeouts begin.',
          after: `<db:pooling-profile maxPoolSize="5" maxWait="60" maxWaitUnit="SECONDS"/>

<jms:listener config-ref="AMQ_Config" destination="RETURNS.RESTOCK"
    transactionalAction="ALWAYS_BEGIN" numberOfConsumers="12">
  <redelivery-policy maxRedeliveryCount="10"/>
</jms:listener>`,
        },
        {
          label: 'Wrap the database update in until-successful with 5 retries',
          ok: false,
          note: 'A retry waits for the same busy pool, and the consumer keeps its message and its transaction while it retries. The 12 consumers hold their place longer and the queue backs up.',
          after: `<until-successful maxRetries="5" millisBetweenRetries="2000">
  <db:update config-ref="Inventory_DB">
    <db:sql>UPDATE INVENTORY SET on_hand = on_hand + :qty WHERE sku = :sku</db:sql>
  </db:update>
</until-successful>`,
        },
      ],
    },
    retest: [
      ['INFO', 'returns-restockFlow: 4 consumers, pool 5, 2,400 returns in the busy hour'],
      ['DEBUG', 'Inventory_DB: pool active 4, idle 1, waiting 0'],
      ['INFO', 'returns-restockFlow: 2,400 returns restocked, 0 timeouts, 0 messages in DLQ.RETURNS.RESTOCK'],
    ],
    cause: 'Every consumer holds a pooled connection during its update, and the update takes 2 seconds because it locks a stock row. With 12 consumers and 5 connections, 7 consumers wait, and after 5 seconds they raise a timeout, roll back, and the message comes back until it reaches the DLQ.',
    second: {
      title: 'The hourly snapshot takes connections from the restock consumers',
      symptom: 'Every hour at :00 the restock consumers time out for about 10 minutes and returns go back to the queue, though the app runs only 4 consumers now.',
      error: 'DB:CONNECTIVITY: Timeout waiting for idle object (pool maxTotal 5, maxWaitMillis 5000), only between :00 and :10',
      log: [
        ['INFO', 'inventory-snapshotFlow: started, database connections held 3 for 9 minutes'],
        ['ERROR', 'returns-restockFlow: DB:CONNECTIVITY Timeout waiting for idle object, return RT-{n}'],
        ['DEBUG', 'Inventory_DB: pool active 5, idle 0, waiting 2 (4 restock consumers, 3 snapshot connections)'],
      ],
      causes: [
        { label: 'The Oracle profile limit of 20 sessions is reached.', ok: false },
        { label: 'The hourly snapshot flow uses the same Inventory_DB pool and holds 3 of the 5 connections, so 4 consumers compete for 2.', ok: true },
        { label: 'The number of consumers was raised to 12 again.', ok: false },
        { label: 'The row locks of the update take longer than before.', ok: false },
      ],
      fixWhere: 'src/main/mule/global.xml: a second db:config for the snapshot flow, with its own pooling-profile',
      fix: [
        {
          label: 'Give the snapshot flow its own database config Snapshot_DB with maxPoolSize 2, and keep Inventory_DB for the consumers',
          ok: true,
          note: 'The snapshot can never hold more than 2 connections and never takes one from Inventory_DB. Together the two pools use 7 sessions, far below the 20 of the Oracle profile.',
          log: [['DEBUG', 'Snapshot_DB: pool active 2, Inventory_DB: pool active 4, idle 1, waiting 0']],
        },
        { label: 'Raise numberOfConsumers to 8 to clear the backlog faster', ok: false, note: 'More consumers than connections is the first problem again, and the snapshot still holds 3 of the 5.' },
        { label: 'Move the snapshot to :30', ok: false, note: 'The snapshot still takes 3 connections for 9 minutes and the consumers still time out, only at another time of the hour.' },
        { label: 'Raise maxPoolSize of Inventory_DB to 50', ok: false, note: 'The Oracle profile allows 20 sessions for the user, so the pool fails with ORA-02391 above that. More sessions also wait on the same stock rows.' },
      ],
      deployed: [['INFO', 'Snapshot_DB: pool of 2 created, inventory-snapshotFlow uses Snapshot_DB']],
      lesson: 'Four consumers fitted a pool of 5 only while nothing else used it. Count every flow that shares a database config, and give the heavy ones their own pool.',
    },
    runbook: {
      quick: 'Reduce the consumers to 1 with the restock.consumers property and replay the DLQ messages.',
      permanent: 'Set numberOfConsumers of the JMS listener below maxPoolSize of the database pooling profile (4 consumers for a pool of 5). Raise them together, and stay under the SESSIONS_PER_USER limit of Oracle.',
      where: ['src/main/mule/returns-restock.xml: numberOfConsumers of jms:listener in returns-restockFlow', 'src/main/mule/global.xml: db:pooling-profile of Inventory_DB'],
      prevent: ['Write the rule next to the listener: consumers must be lower than the pool size', 'Alert when the number of waiting connections of a pool is above 0 for 5 minutes'],
    },
  },

  {
    id: 'activemq-non-persistent-restart',
    title: 'Gift card activations lost when the broker restarts',
    severity: 'P1',
    error: 'No error: the broker restarted and the non persistent messages in memory were gone',
    symptom: 'After the 02:00 broker patch, 212 gift cards sold the evening before are still inactive. Nothing failed, and nothing is in a DLQ.',
    story:
      'Brightmart sells gift cards in the web shop. giftcard-jms-publisher puts an activation request on the queue GIFTCARD.ACTIVATE, and the card system reads it later. A developer set persistentDelivery to false on the publish to make it faster. The queue held 212 requests when operations restarted the broker for a patch at 02:00. Non persistent messages live only in broker memory, so all 212 were gone after the restart. Customers hold cards that do not work.',
    app: 'giftcard-jms-publisher',
    flow: {
      name: 'giftcard-activateFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /giftcards/activate'],
        ['map', 'Transform Message', 'sale to activation request'],
        ['pub', 'JMS Publish', 'GIFTCARD.ACTIVATE, non persistent'],
      ],
      handler: ['On Error Propagate', 'ANY: HTTP 500 to the shop'],
      after: [
        ['src', 'HTTP Listener', 'POST /giftcards/activate'],
        ['map', 'Transform Message', 'sale to activation request'],
        ['pub', 'JMS Publish', 'GIFTCARD.ACTIVATE, persistent, stored on disk'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'lost', label: 'Activation requests lost in a restart', start: 212, broken: 6, patched: -212, fixed: 0 },
      { id: 'inactive', label: 'Sold cards that are not active', start: 212, broken: 6, patched: -212, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'ActiveMQ: broker stopped for patching, GIFTCARD.ACTIVATE pending 212'],
        ['WARN', 'ActiveMQ: broker started, GIFTCARD.ACTIVATE pending 0, 0 messages recovered from the store'],
      ],
      broken: [
        ['INFO', 'giftcard-activateFlow: activation GC-{n} published, deliveryMode NON_PERSISTENT'],
        ['WARN', 'Card system: card GC-{n} sold but never activated'],
      ],
      patched: [['INFO', 'giftcard-reactivate: 212 activation requests rebuilt from the SALES table and published']],
      fixed: [['INFO', 'giftcard-activateFlow: activation GC-{n} published, deliveryMode PERSISTENT, written to the store']],
    },
    evidence: [
      { title: 'ActiveMQ web console: GIFTCARD.ACTIVATE', text: 'Before the patch: Pending 212  Enqueued 5410  Dequeued 5198\nAfter the patch:  Pending 0    Enqueued 0     Dequeued 0\nStore percent used: 0' },
      { title: 'The publish in giftcard-activate.xml', text: '<jms:publish config-ref="AMQ_Config" destination="GIFTCARD.ACTIVATE"\n    persistentDelivery="false">\n  <jms:message>\n    <jms:body>#[payload]</jms:body>\n  </jms:message>\n</jms:publish>' },
      { title: 'Sales against the card system, yesterday 18:00 to 02:00', text: 'Cards sold in the shop: 1,380\nCards active in the card system: 1,168\nSold and not active: 212' },
    ],
    quick: {
      options: [
        { label: 'Rebuild the 212 activation requests from the SALES table with the reactivation flow and publish them again', ok: true, note: 'The sales table is the record of what was sold, so the 212 cards are activated and customers can use them. The publish is still non persistent, and the next broker restart drops whatever is queued at that moment.', log: [['INFO', 'giftcard-reactivate: 212 activation requests rebuilt from SALES'], ['INFO', 'Card system: 212 cards activated']] },
        { label: 'Look for the 212 requests in ActiveMQ.DLQ', ok: false, note: 'The messages did not fail and were not expired. They only lived in memory, and the restart cleared it. No DLQ and no data file holds them.', log: [['INFO', 'ActiveMQ.DLQ: 0 messages']] },
        { label: 'Restart giftcard-jms-publisher', ok: false, note: 'The publisher is healthy. The messages it sent before are gone, and the restart sends nothing back.', log: [['INFO', 'Application restarted']] },
      ],
      relapse: 10,
      back: [['INFO', 'ActiveMQ: broker restarted for a failover test, GIFTCARD.ACTIVATE pending 38'], ['WARN', 'ActiveMQ: broker started, GIFTCARD.ACTIVATE pending 0, 0 messages recovered from the store'], ['WARN', 'Activations are lost again: the messages are still non persistent.']],
    },
    permanent: {
      file: 'src/main/mule/giftcard-activate.xml',
      where: 'Anypoint Studio: the Persistent delivery setting of the JMS Publish in giftcard-activateFlow',
      lang: 'xml',
      before: `<jms:publish config-ref="AMQ_Config" destination="GIFTCARD.ACTIVATE"
    persistentDelivery="false">
  <jms:message>
    <jms:body>#[payload]</jms:body>
  </jms:message>
</jms:publish>`,
      options: [
        {
          label: 'Set persistentDelivery to true on the publish',
          ok: true,
          note: 'A persistent message is written to the broker store before the send returns, so it survives a restart and is delivered when the broker is back. The publish becomes a few milliseconds slower, which does not matter for a gift card sale. Keep non persistent delivery for data that can be recreated, such as a live status feed.',
          after: `<jms:publish config-ref="AMQ_Config" destination="GIFTCARD.ACTIVATE"
    persistentDelivery="true">
  <jms:message>
    <jms:body>#[payload]</jms:body>
  </jms:message>
</jms:publish>`,
        },
        {
          label: 'Add jms.useAsyncSend=true to the broker URL',
          ok: false,
          note: 'An async send does not wait for the broker to confirm. It is faster, but it does not change the delivery mode. A non persistent message is still only in memory, and the flow now cannot see a failed send either.',
          after: `amq:
  brokerUrl: "\${amq.brokerUrl}?jms.useAsyncSend=true"`,
        },
        {
          label: 'Raise numberOfConsumers on the card system so the queue is always empty',
          ok: false,
          note: 'A shorter queue holds fewer messages, but a restart still drops the ones in memory at that moment, and a card system outage still leaves the queue full of messages that are not stored.',
          after: `<jms:listener config-ref="AMQ_Config" destination="GIFTCARD.ACTIVATE"
    numberOfConsumers="16"/>`,
        },
        {
          label: 'Wrap the publish in until-successful with 3 retries',
          ok: false,
          note: 'The publish does not fail, so there is nothing to retry. The broker accepts the message and loses it later, on its own.',
          after: `<until-successful maxRetries="3" millisBetweenRetries="1000">
  <jms:publish config-ref="AMQ_Config" destination="GIFTCARD.ACTIVATE"
      persistentDelivery="false"/>
</until-successful>`,
        },
      ],
    },
    retest: [
      ['INFO', 'ActiveMQ: broker restarted for a failover test, GIFTCARD.ACTIVATE pending 38'],
      ['INFO', 'ActiveMQ: broker started, 38 persistent messages recovered from the store'],
      ['INFO', 'Card system: 38 activation requests read, 0 cards sold and not active'],
    ],
    cause: 'The publish sets the delivery mode to non persistent. ActiveMQ keeps such messages in memory only and does not write them to the store, so a broker restart empties the queue without any error. The flow got a success from every send, so nothing in the app showed the loss.',
    second: {
      title: 'Recovered activations rejected because the card is already active',
      symptom: 'After the next broker restart the recovered messages come back, but 11 of 38 keep failing in the card system and end in ActiveMQ.DLQ, although those cards are active.',
      error: 'HTTP:CONFLICT: 409 CARD_ALREADY_ACTIVE for GC-70412',
      log: [
        ['WARN', 'ActiveMQ: broker started, 38 messages recovered from the store, 11 delivered before the stop and not acknowledged'],
        ['ERROR', 'giftcard-activate-consumer: HTTP:CONFLICT 409 CARD_ALREADY_ACTIVE for GC-{n}, rolled back, delivery 6'],
        ['INFO', 'Card system: GC-{n} active since 01:58'],
      ],
      causes: [
        { label: 'The messages were stored with a wrong body and the card system rejects them.', ok: false },
        { label: 'The broker recovered messages from another queue.', ok: false },
        { label: 'The persistent send writes each message twice into the store.', ok: false },
        { label: 'Messages delivered before the restart and not yet acknowledged come back, and the activation call fails on a card that is already active.', ok: true },
      ],
      fixWhere: 'src/main/mule/giftcard-card-system.xml: the error-handler of the activation consumer flow',
      fix: [
        { label: 'Raise maxRedeliveryCount to 50', ok: false, note: 'The answer 409 never changes, so the message fails 50 times instead of 6 and then lands in the DLQ all the same.' },
        {
          label: 'Treat HTTP:CONFLICT with CARD_ALREADY_ACTIVE as success in an On Error Continue and log it',
          ok: true,
          note: 'The card is in the state the message wanted, so the message can be acknowledged. Other errors still roll back. Check the error body for CARD_ALREADY_ACTIVE so a different conflict is not hidden.',
          log: [['INFO', 'giftcard-activate-consumer: GC-{n} already active, message acknowledged']],
        },
        { label: 'Set ackMode to IMMEDIATE on the card system listener', ok: false, note: 'Nothing is delivered twice, but an activation that fails for a real reason is lost, as in the first problem.' },
        { label: 'Purge the DLQ every morning', ok: false, note: 'The DLQ is emptied, but the loop of 6 deliveries per message after each restart stays, and the activations that really failed are purged too.' },
      ],
      deployed: [['INFO', 'giftcard-activate-consumer: CARD_ALREADY_ACTIVE handled as success']],
      lesson: 'Persistent messages now survive a restart, so a message can be delivered twice around it. Any step that acts on a message must accept the second delivery.',
    },
    runbook: {
      quick: 'Rebuild the missing activation requests from the sales table and publish them again.',
      permanent: 'Set persistentDelivery to true on the JMS Publish. Use non persistent delivery only for messages that can be recreated at no cost.',
      where: ['src/main/mule/giftcard-activate.xml: persistentDelivery of the jms:publish in giftcard-activateFlow', 'Every other jms:publish in the project: search for persistentDelivery="false"'],
      prevent: ['Reconcile sold cards against active cards every hour', 'Treat persistentDelivery="false" as a code review question: what happens if this message is gone'],
    },
  },

  {
    id: 'activemq-properties-dropped-selector',
    title: 'Routed orders wait in a queue that no consumer matches',
    severity: 'P2',
    error: 'No error: ORDER.ROUTED has 4,600 pending messages and 0 are selected by the consumers',
    symptom: 'North and south warehouse apps are idle while orders pile up on ORDER.ROUTED. Every message is there and no consumer takes it.',
    story:
      'Brightmart routes web orders to a warehouse. order-routing-forwarder reads ORDER.INTAKE, where the web shop sets a message property region to NORTH or SOUTH. It transforms the order and publishes it to ORDER.ROUTED. The north and south apps listen on ORDER.ROUTED with the selector region = \'NORTH\' and region = \'SOUTH\'. After the forwarder was rebuilt last week, the publish has no properties. The Mule JMS connector does not copy the properties of the message it read, so the selectors match nothing.',
    app: 'order-routing-forwarder',
    flow: {
      name: 'order-routeFlow',
      steps: [
        ['src', 'JMS On New Message', 'ORDER.INTAKE, 2 consumers'],
        ['map', 'Transform Message', 'web order to warehouse order'],
        ['pub', 'JMS Publish', 'ORDER.ROUTED, no properties'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'JMS On New Message', 'ORDER.INTAKE, 2 consumers'],
        ['map', 'Transform Message', 'web order to warehouse order'],
        ['pub', 'JMS Publish', 'ORDER.ROUTED, region property copied'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'stuck', label: 'Orders waiting in ORDER.ROUTED', start: 4600, broken: 120, patched: -4600, fixed: -4600 },
      { id: 'idle', label: 'Idle warehouse consumers', start: 8, broken: 0, patched: -8, fixed: -8, max: 8 },
    ],
    logs: {
      start: [
        ['INFO', 'order-routeFlow: order NW-{n} forwarded to ORDER.ROUTED'],
        ['WARN', 'ActiveMQ: ORDER.ROUTED pending 4600, consumers 8, dispatched 0 (selectors match no message)'],
      ],
      broken: [
        ['INFO', 'order-routeFlow: order NW-{n} forwarded to ORDER.ROUTED, properties: none'],
        ['WARN', 'ActiveMQ: ORDER.ROUTED pending {n}, 0 messages match region = \'NORTH\' or region = \'SOUTH\''],
      ],
      patched: [['INFO', 'north-warehouse and south-warehouse: orders read from ORDER.ROUTED after a manual property fix']],
      fixed: [['INFO', 'order-routeFlow: order NW-{n} forwarded with region NORTH, read by north-warehouse']],
    },
    evidence: [
      { title: 'ActiveMQ web console: message on ORDER.INTAKE', text: 'JMSMessageID  ID:amq-a-41877-1730592001-1:3:1:1:2\nregion  NORTH\nJMSPriority  4\nBody  {"orderId":"NW-48810","region":"NORTH","lines":3}' },
      { title: 'ActiveMQ web console: message on ORDER.ROUTED', text: 'JMSMessageID  ID:amq-a-41877-1730592001-1:4:1:1:9\nProperties  none\nBody  {"orderId":"NW-48810","warehouse":"N1","lines":3}' },
      { title: 'The listener in north-warehouse.xml', text: '<jms:listener config-ref="AMQ_Config" destination="ORDER.ROUTED"\n    numberOfConsumers="4">\n  <jms:consumer-type>\n    <jms:queue-consumer/>\n  </jms:consumer-type>\n  <jms:selector>region = \'NORTH\'</jms:selector>\n</jms:listener>' },
    ],
    quick: {
      options: [
        { label: 'Stop order-routing-forwarder, then move the 4,600 messages to ORDER.INTAKE in the ActiveMQ web console so they are routed again', ok: true, note: 'The messages in ORDER.ROUTED have no property, but their body has the region, so they are not routed again from there. Move them back to ORDER.INTAKE and run the corrected flow once, or set the property from the body with a repair flow. Until the flow is fixed the same loss of the property happens to each new order.', log: [['INFO', 'Runtime Manager: order-routing-forwarder stopped'], ['INFO', 'ActiveMQ console: 4,600 messages moved from ORDER.ROUTED to ORDER.INTAKE']] },
        { label: 'Add more consumers to the north and south apps', ok: false, note: 'More consumers with the same selector still match nothing. A selector only looks at the headers and properties, and the messages have none.', log: [['INFO', 'north-warehouse: 8 consumers'], ['WARN', 'ActiveMQ: ORDER.ROUTED pending {n}, 0 messages dispatched']] },
        { label: 'Restart order-routing-forwarder', ok: false, note: 'It restarts with the same publish and keeps sending messages without a property.', log: [['INFO', 'Application restarted'], ['INFO', 'order-routeFlow: order NW-{n} forwarded to ORDER.ROUTED, properties: none']] },
      ],
      relapse: 10,
      back: [['INFO', 'order-routing-forwarder started again with the same publish'], ['WARN', 'ActiveMQ: ORDER.ROUTED pending {n}, 0 messages match the selectors'], ['WARN', 'Orders wait again: the publish still sends no region property.']],
    },
    permanent: {
      file: 'src/main/mule/order-route.xml',
      where: 'Anypoint Studio: the Message section of the JMS Publish, Properties field, in order-routeFlow',
      lang: 'xml',
      before: `<jms:publish config-ref="AMQ_Config" destination="ORDER.ROUTED">
  <jms:message>
    <jms:body>#[payload]</jms:body>
  </jms:message>
</jms:publish>`,
      options: [
        {
          label: 'Copy the region property from the incoming message to the published one',
          ok: true,
          note: 'The incoming user properties are in attributes.properties.userProperties. The connector does not pass them on, so the flow sets region in the Properties of the publish. Now the selectors of the north and south apps match each message. The same place can copy JMSXGroupID or a correlation id.',
          after: `<jms:publish config-ref="AMQ_Config" destination="ORDER.ROUTED">
  <jms:message>
    <jms:body>#[payload]</jms:body>
    <jms:properties>#[{ region: attributes.properties.userProperties.region }]</jms:properties>
  </jms:message>
</jms:publish>`,
        },
        {
          label: 'Remove the selectors from the north and south listeners',
          ok: false,
          note: 'Both apps then read every order. A north order can be picked in the south warehouse, and each app sees only the messages that it happens to win. The routing is gone.',
          after: `<jms:listener config-ref="AMQ_Config" destination="ORDER.ROUTED"
    numberOfConsumers="4"/>`,
        },
        {
          label: 'Add the region to the body in the Transform Message',
          ok: false,
          note: 'The body already has the region, and a selector does not read the body. Only headers and properties are matched, so the messages are still not selected.',
          after: `%dw 2.0
output application/json
---
payload ++ { region: payload.region }`,
        },
        {
          label: 'Change the selectors to JMSType = \'NORTH\'',
          ok: false,
          note: 'The forwarder does not set JMSType either, and the web shop sets region, not JMSType. The messages still do not match, and a second contract between the apps is added.',
          after: `<jms:selector>JMSType = 'NORTH'</jms:selector>`,
        },
      ],
    },
    retest: [
      ['INFO', 'order-routeFlow: order NW-{n} forwarded to ORDER.ROUTED, properties: region NORTH'],
      ['DEBUG', 'ActiveMQ: ORDER.ROUTED message dispatched to north-warehouse consumer 2 (region = \'NORTH\')'],
      ['INFO', 'ORDER.ROUTED: 0 pending, north-warehouse and south-warehouse reading every order'],
    ],
    cause: 'The JMS connector does not copy the properties of the message it reads to the message it publishes. The publish in order-routeFlow set none, so the region the web shop had set was gone. A selector matches only headers and properties, so the warehouse listeners selected no message and the queue grew.',
    second: {
      title: 'A third region matches no selector',
      symptom: 'The warehouses read their orders again, but 312 orders for the new central region wait on ORDER.ROUTED. The north and south apps ignore them.',
      error: 'No error: ORDER.ROUTED has 312 pending messages with region CENTRAL and no matching consumer',
      log: [
        ['INFO', 'order-routeFlow: order NW-{n} forwarded to ORDER.ROUTED, properties: region CENTRAL'],
        ['WARN', 'ActiveMQ: ORDER.ROUTED pending 312, all with region = CENTRAL, 0 dispatched'],
        ['DEBUG', 'north-warehouse and south-warehouse dispatched 4,200 orders today, selectors region = NORTH and region = SOUTH'],
      ],
      causes: [
        { label: 'The web shop now sets region CENTRAL, and neither selector accepts that value.', ok: true },
        { label: 'The property copy loses the region again after a change in the transform.', ok: false },
        { label: 'The north and south apps stopped reading.', ok: false },
        { label: 'The selector syntax is wrong after the copy.', ok: false },
      ],
      fixWhere: 'src/main/mule/order-route.xml: a Choice router before the JMS Publish in order-routeFlow',
      fix: [
        { label: 'Add a second listener for CENTRAL to the north app', ok: false, note: 'Central orders are picked in the north warehouse, which does not hold their stock and cannot ship them in time.' },
        { label: 'Set region to NORTH for every order that is not SOUTH', ok: false, note: 'The queue empties, but central orders are picked in the wrong warehouse and nobody sees the mistake.' },
        { label: 'Raise the time to live on ORDER.ROUTED to 24 hours', ok: false, note: 'The messages still match nobody. After 24 hours they expire and move to ActiveMQ.DLQ.' },
        {
          label: 'Add a Choice router in the forwarder that sends a region other than NORTH or SOUTH to ORDER.UNROUTED and alerts support',
          ok: true,
          note: 'An unknown region goes to a queue that a person watches, in place of waiting where no consumer looks. A new region is added with its own listener and its own branch of the Choice.',
          log: [['WARN', 'order-routeFlow: region CENTRAL unknown, NW-{n} sent to ORDER.UNROUTED, support alerted']],
        },
      ],
      deployed: [['INFO', 'order-routeFlow: Choice router active, unknown regions go to ORDER.UNROUTED']],
      lesson: 'Once the property was copied, the selectors worked and a value that none of them knows could wait without a sign. Give every routing step a branch for the case that nothing matches.',
    },
    runbook: {
      quick: 'Stop the forwarder, move the waiting messages back to the intake queue and route them again after the fix.',
      permanent: 'Copy each property that a later consumer needs from attributes.properties.userProperties into the Properties of the JMS Publish. Test the selector of every consumer against a message from the forwarder.',
      where: ['src/main/mule/order-route.xml: jms:properties of the jms:publish in order-routeFlow', 'north-warehouse and south-warehouse: the selector of their listeners'],
      prevent: ['List the properties that a flow must keep next to the queue name', 'Alert when a queue has pending messages and no message is dispatched for 5 minutes'],
    },
  },

  {
    id: 'activemq-ttl-expired-during-outage',
    title: 'Label requests expire while the printer app is redeployed',
    severity: 'P2',
    error: 'No error: message expired, moved to ActiveMQ.DLQ (expired at 02:07:41, timeToLive 60000 ms)',
    symptom: 'After a 10 minute redeployment of the label printing app, 1,800 shipping labels were never printed. They are all in ActiveMQ.DLQ with an expired time.',
    story:
      'Brightmart prints a shipping label for every order packed. label-jms-publisher puts a print request on LABEL.PRINT with a time to live of 60 seconds, so that no one prints an old label. label-print-consumer is redeployed at 02:00 and needs 10 minutes to start. The 1,800 requests published in those minutes passed their 60 seconds in the queue. ActiveMQ moved each of them to ActiveMQ.DLQ and the packers have orders without labels.',
    app: 'label-jms-publisher',
    flow: {
      name: 'label-requestFlow',
      steps: [
        ['src', 'JMS On New Message', 'ORDER.PACKED, 2 consumers'],
        ['map', 'Transform Message', 'packed order to label request'],
        ['pub', 'JMS Publish', 'LABEL.PRINT, time to live 60 seconds'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'JMS On New Message', 'ORDER.PACKED, 2 consumers'],
        ['map', 'Transform Message', 'packed order to label request'],
        ['pub', 'JMS Publish', 'LABEL.PRINT, time to live 4 hours'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'expired', label: 'Label requests expired in ActiveMQ.DLQ', start: 1800, broken: 25, patched: -1800, fixed: 0 },
      { id: 'nolabel', label: 'Packed orders without a label', start: 1800, broken: 25, patched: -1800, fixed: 0 },
    ],
    logs: {
      start: [
        ['WARN', 'ActiveMQ: message ID:amq-a-{id} expired in LABEL.PRINT, moved to ActiveMQ.DLQ'],
        ['INFO', 'label-print-consumer: deployment in progress, 0 consumers on LABEL.PRINT'],
      ],
      broken: [
        ['INFO', 'label-requestFlow: label request LB-{n} published, timeToLive 60 s'],
        ['WARN', 'ActiveMQ: LB-{n} expired after 60 s in LABEL.PRINT, moved to ActiveMQ.DLQ'],
      ],
      patched: [['INFO', 'label-reprint: 1,800 label requests rebuilt from PACKED_ORDERS and printed']],
      fixed: [['INFO', 'label-requestFlow: label request LB-{n} published, timeToLive 4 h, printed 8 minutes later']],
    },
    evidence: [
      { title: 'ActiveMQ web console: ActiveMQ.DLQ', text: 'Pending 1,800  Enqueued 1,800\nSample: JMSExpiration 2026-11-04 02:07:41, JMSTimestamp 02:06:41\nBody  {"labelId":"LB-77120","orderId":"NW-48810"}' },
      { title: 'The publish in label-request.xml', text: '<jms:publish config-ref="AMQ_Config" destination="LABEL.PRINT"\n    timeToLive="60" timeToLiveUnit="SECONDS">\n  <jms:message>\n    <jms:body>#[payload]</jms:body>\n  </jms:message>\n</jms:publish>' },
      { title: 'Runtime Manager: label-print-consumer', text: 'Last deployment: 02:00, started 02:10\nConsumers on LABEL.PRINT between 02:00 and 02:10: 0' },
    ],
    quick: {
      options: [
        { label: 'Rebuild the 1,800 label requests from PACKED_ORDERS with the reprint flow and publish them again', ok: true, note: 'The table of packed orders is the record, so the packers get their labels. The time to live is still 60 seconds, and the next deployment or a short outage of the printer app expires the requests again.', log: [['INFO', 'label-reprint: 1,800 label requests rebuilt from PACKED_ORDERS'], ['INFO', 'label-print-consumer: 1,800 labels printed']] },
        { label: 'Move the 1,800 messages from ActiveMQ.DLQ back to LABEL.PRINT', ok: false, note: 'The sender set an expiration time and it has passed. The broker expires the messages again when they are read, and they return to the DLQ.', log: [['INFO', 'ActiveMQ console: 1,800 messages moved to LABEL.PRINT'], ['WARN', 'ActiveMQ: 1,800 messages expired in LABEL.PRINT, moved to ActiveMQ.DLQ']] },
        { label: 'Restart label-print-consumer', ok: false, note: 'The consumer is up and reads new requests. The expired ones are in the DLQ, and a restart brings back none of them.', log: [['INFO', 'Application restarted']] },
      ],
      relapse: 10,
      back: [['INFO', 'label-print-consumer: redeployed, 10 minutes to start'], ['WARN', 'ActiveMQ: 1,640 label requests expired in LABEL.PRINT, moved to ActiveMQ.DLQ'], ['WARN', 'Labels are missed again: the time to live is shorter than a deployment.']],
    },
    permanent: {
      file: 'src/main/mule/label-request.xml',
      where: 'Anypoint Studio: the Time to live and Time to live unit of the JMS Publish in label-requestFlow',
      lang: 'xml',
      before: `<jms:publish config-ref="AMQ_Config" destination="LABEL.PRINT"
    timeToLive="60" timeToLiveUnit="SECONDS">
  <jms:message>
    <jms:body>#[payload]</jms:body>
  </jms:message>
</jms:publish>`,
      options: [
        {
          label: 'Set the time to live to 4 hours',
          ok: true,
          note: 'A label request stays valid for a shift. The longest outage so far was 30 minutes, so the printer app can restart many times before one request expires, and a request from yesterday still cannot print. The expiry is kept as a safety limit and ActiveMQ.DLQ still collects what expires.',
          after: `<jms:publish config-ref="AMQ_Config" destination="LABEL.PRINT"
    timeToLive="4" timeToLiveUnit="HOURS">
  <jms:message>
    <jms:body>#[payload]</jms:body>
  </jms:message>
</jms:publish>`,
        },
        {
          label: 'Set the time to live to 0',
          ok: false,
          note: 'Zero means the message never expires. After a long outage the printer app prints labels for orders that were shipped or cancelled days ago, and old requests print in front of the new ones.',
          after: `<jms:publish config-ref="AMQ_Config" destination="LABEL.PRINT"
    timeToLive="0" timeToLiveUnit="SECONDS">
  <jms:message>
    <jms:body>#[payload]</jms:body>
  </jms:message>
</jms:publish>`,
        },
        {
          label: 'Raise numberOfConsumers of the label printing listener to 8',
          ok: false,
          note: 'More consumers read faster once the app is up. During the 10 minutes of the deployment there are no consumers at all, and the requests still expire.',
          after: `<jms:listener config-ref="AMQ_Config" destination="LABEL.PRINT"
    numberOfConsumers="8"/>`,
        },
        {
          label: 'Set deliveryDelay to 5 minutes on the publish',
          ok: false,
          note: 'A delivery delay holds a message back before it is visible. It does not change the expiry, and now every label is printed 5 minutes late. The ActiveMQ scheduler must also be enabled on the broker for delay to work.',
          after: `<jms:publish config-ref="AMQ_Config" destination="LABEL.PRINT"
    timeToLive="60" timeToLiveUnit="SECONDS"
    deliveryDelay="5" deliveryDelayUnit="MINUTES"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'label-print-consumer: redeployed, 10 minutes to start, 1,700 label requests waiting in LABEL.PRINT'],
      ['INFO', 'ActiveMQ: 0 messages expired, ActiveMQ.DLQ pending 0'],
      ['INFO', 'label-print-consumer: 1,700 labels printed in 6 minutes after the start'],
    ],
    cause: 'The publish sets a time to live of 60 seconds, shorter than the 10 minutes the consumer needs to start. While nobody reads LABEL.PRINT, the broker expires each request when its time passes and moves it to ActiveMQ.DLQ. The sender sees a success for every publish.',
    second: {
      title: 'Old labels print after a long outage',
      symptom: 'After a 3 hour outage of the printer app, 1,700 labels printed at once. 64 parcels got two labels and 31 labels were for cancelled orders.',
      error: 'No error: label LB-77120 printed for order NW-48810 with status CANCELLED',
      log: [
        ['INFO', 'label-print-consumer: 1,700 requests read after the restart, oldest age 3 h 12 min'],
        ['WARN', 'label-print-consumer: label LB-{n} printed for order NW-{n} with status CANCELLED'],
        ['ERROR', 'Warehouse: 64 labels printed by hand during the outage were printed again from the queue'],
      ],
      causes: [
        { label: 'The time to live of 4 hours is too short and the labels expire.', ok: false },
        { label: 'The publisher sends every label request twice.', ok: false },
        { label: 'The consumer prints every request it reads without checking the current state of the order.', ok: true },
        { label: 'The packed order event is delivered twice by ORDER.PACKED.', ok: false },
      ],
      fixWhere: 'src/main/mule/label-print.xml: a check before the print step of label-print-consumer',
      fix: [
        {
          label: 'Read the order status and the label_printed flag before printing, and skip cancelled or already printed orders',
          ok: true,
          note: 'The queue is no longer the only truth. The check costs one select per label, a skipped request is logged, and label_printed is set after the print in the same flow.',
          log: [['INFO', 'label-print-consumer: LB-{n} skipped, order NW-{n} cancelled'], ['INFO', 'label-print-consumer: LB-{n} skipped, label already printed']],
        },
        { label: 'Lower the time to live back to 30 minutes', ok: false, note: 'The old requests expire, and so do the good ones in the next deployment of the printer app. That is the first problem again.' },
        { label: 'Purge LABEL.PRINT before every restart of the printer app', ok: false, note: 'The stale labels are gone, and so are the valid ones. The packers have orders without labels again.' },
        { label: 'Print the request time on every label', ok: false, note: 'Packers can see an old label, but 1,700 labels still print, and the duplicates and the cancelled orders are still there.' },
      ],
      deployed: [['INFO', 'label-print-consumer: order status check before print active']],
      lesson: 'The longer time to live kept every label request alive, including the ones that were no longer needed. A request that waits for hours must be checked against the current state before it acts.',
    },
    runbook: {
      quick: 'Rebuild the label requests from the packed orders table and print them again.',
      permanent: 'Set the time to live of the JMS Publish longer than the longest consumer outage and shorter than the time a request stays useful, here 4 hours.',
      where: ['src/main/mule/label-request.xml: timeToLive and timeToLiveUnit of the jms:publish in label-requestFlow', 'The label-print-consumer deployment plan: note how long the app is away'],
      prevent: ['Choose a time to live from the longest outage, not from the usual delay', 'Alert when ActiveMQ.DLQ receives more than 10 expired messages in a minute'],
    },
  },

  {
    id: 'activemq-manual-ack-never-sent',
    title: 'Messages never acknowledged and delivered again after a restart',
    severity: 'P2',
    error: 'No error: Dequeued 0, 1,000 messages in flight, then the consumer stops receiving',
    symptom: 'Tracking updates stop arriving after about an hour. After a restart the same updates are delivered again and the database shows duplicates.',
    story:
      'Bayline Carriers sends parcel tracking updates to the queue TRACK.UPDATES. tracking-jms-consumer saves each one in TRACKING_EVENTS. The listener was copied from an example with ackMode MANUAL, and nobody added a jms:ack to the flow. The broker keeps each message as delivered but not acknowledged. After 1,000 messages the prefetch buffer is full and the consumer gets nothing more. When the app restarts the broker sends all 1,000 again.',
    app: 'tracking-jms-consumer',
    flow: {
      name: 'tracking-updateFlow',
      steps: [
        ['src', 'JMS On New Message', 'TRACK.UPDATES, ackMode MANUAL, no jms:ack'],
        ['map', 'Transform Message', 'update to tracking event'],
        ['db', 'Database Insert', 'TRACKING_EVENTS'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'JMS On New Message', 'TRACK.UPDATES, ackMode AUTO'],
        ['map', 'Transform Message', 'update to tracking event'],
        ['db', 'Database Insert', 'TRACKING_EVENTS'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'inflight', label: 'Messages delivered and not acknowledged', start: 1000, broken: 10, patched: -1000, fixed: -1000, max: 1000 },
      { id: 'dupes', label: 'Duplicate tracking events saved', start: 1000, broken: 0, patched: 0, fixed: -1000 },
    ],
    logs: {
      start: [
        ['INFO', 'tracking-updateFlow: update BC-{n} saved'],
        ['WARN', 'ActiveMQ: TRACK.UPDATES consumer tracking-jms-consumer #1 in flight 1000, prefetch limit reached, dispatching paused'],
      ],
      broken: [
        ['INFO', 'tracking-updateFlow: update BC-{n} saved, no acknowledgement sent'],
        ['WARN', 'ActiveMQ: TRACK.UPDATES pending {n}, dequeued 0, in flight 1000'],
      ],
      patched: [['INFO', 'tracking-updateFlow: 1,000 redelivered updates saved again, duplicates removed by the repair query']],
      fixed: [['INFO', 'tracking-updateFlow: update BC-{n} saved and acknowledged, dequeued {n}']],
    },
    evidence: [
      { title: 'ActiveMQ web console: TRACK.UPDATES', text: 'Pending 6,200  Consumers 1  Enqueued 7,200  Dequeued 0\nConsumer in flight: 1000  Prefetch: 1000' },
      { title: 'The listener in tracking-update.xml', text: '<jms:listener config-ref="AMQ_Config" destination="TRACK.UPDATES"\n    ackMode="MANUAL" numberOfConsumers="1"/>\n<ee:transform doc:name="Update to tracking event"/>\n<db:insert config-ref="Tracking_DB">...</db:insert>\n<!-- no jms:ack in this flow -->' },
      { title: 'TRACKING_EVENTS after the restart', text: 'SELECT tracking_no, status, COUNT(*) FROM TRACKING_EVENTS\nGROUP BY tracking_no, status HAVING COUNT(*) > 1;\n1,000 rows with a count of 2' },
    ],
    quick: {
      options: [
        { label: 'Restart the application, then remove the duplicate rows with the repair query', ok: true, note: 'The restart gives the 1,000 messages back to the broker and the consumer starts to read again, so the stopped updates move. Nothing is acknowledged still, so the buffer fills again after about an hour and the same restart is needed.', log: [['INFO', 'Application restarted'], ['INFO', 'Repair: 1,000 duplicate TRACKING_EVENTS rows removed']] },
        { label: 'Raise the prefetch to 5000 on the broker URL', ok: false, note: 'The buffer is larger, so the stop comes later and the restart brings back 5,000 duplicates in place of 1,000.', log: [['INFO', 'AMQ_Config: queuePrefetch 5000']] },
        { label: 'Purge TRACK.UPDATES in the ActiveMQ web console', ok: false, note: 'The 6,200 waiting updates are gone from the broker and were never saved. The parcel statuses are wrong and the consumer still acknowledges nothing.', log: [['INFO', 'ActiveMQ console: TRACK.UPDATES purged, 6200 messages removed']] },
      ],
      relapse: 10,
      back: [['INFO', 'tracking-updateFlow: 1,000 updates saved since the restart'], ['WARN', 'ActiveMQ: TRACK.UPDATES consumer in flight 1000, prefetch limit reached, dispatching paused'], ['WARN', 'The consumer stops again: the flow still never sends an acknowledgement.']],
    },
    permanent: {
      file: 'src/main/mule/tracking-update.xml',
      where: 'Anypoint Studio: the Acknowledgement mode of the JMS listener of tracking-updateFlow',
      lang: 'xml',
      before: `<jms:listener config-ref="AMQ_Config" destination="TRACK.UPDATES"
    ackMode="MANUAL" numberOfConsumers="1"/>`,
      options: [
        {
          label: 'Set ackMode to AUTO',
          ok: true,
          note: 'With AUTO the connector acknowledges the message when the flow ends without an error. If the insert fails, On Error Propagate returns the message to the queue, so a failed update is delivered again and a good one is removed. MANUAL is for flows that must decide the moment of the acknowledgement, and then every path needs a jms:ack.',
          after: `<jms:listener config-ref="AMQ_Config" destination="TRACK.UPDATES"
    ackMode="AUTO" numberOfConsumers="1"/>`,
        },
        {
          label: 'Set ackMode to IMMEDIATE',
          ok: false,
          note: 'The message is acknowledged on arrival, so the buffer empties and the stop is gone. But an update that fails to save has already been removed from the queue and is lost.',
          after: `<jms:listener config-ref="AMQ_Config" destination="TRACK.UPDATES"
    ackMode="IMMEDIATE" numberOfConsumers="1"/>`,
        },
        {
          label: 'Keep MANUAL and add a jms:ack as the first step of the flow',
          ok: false,
          note: 'An acknowledgement at the start works like IMMEDIATE. The message leaves the queue before the insert, and a failed insert loses the update.',
          after: `<jms:listener config-ref="AMQ_Config" destination="TRACK.UPDATES"
    ackMode="MANUAL" numberOfConsumers="1"/>
<jms:ack ackId="#[attributes.ackId]"/>
<ee:transform doc:name="Update to tracking event"/>
<db:insert config-ref="Tracking_DB">...</db:insert>`,
        },
        {
          label: 'Schedule a restart of the application every 30 minutes',
          ok: false,
          note: 'Each restart returns the unacknowledged messages and the broker delivers them again, so every 30 minutes brings its own duplicates. The cause is untouched.',
          after: `<scheduler doc:name="restart every 30 minutes">
  <scheduling-strategy>
    <fixed-frequency frequency="30" timeUnit="MINUTES"/>
  </scheduling-strategy>
</scheduler>`,
        },
      ],
    },
    retest: [
      ['INFO', 'tracking-updateFlow: ackMode AUTO, 1,000 updates saved and acknowledged'],
      ['INFO', 'ActiveMQ: TRACK.UPDATES pending 0, in flight 1, dequeued 1,000'],
      ['INFO', 'tracking-updateFlow: after a restart, 0 messages redelivered, 0 duplicate events'],
    ],
    cause: 'With ackMode MANUAL the broker waits for a jms:ack for every message, and the flow has none. The messages stay delivered but not acknowledged. After 1,000 of them the prefetch buffer is full and the broker stops sending. A restart returns the unacknowledged messages, so they are delivered again and saved twice.',
    second: {
      title: 'One consumer cannot keep up with the evening peak',
      symptom: 'The queue no longer stops, but every evening TRACK.UPDATES grows to 90,000 messages and tracking is 40 minutes late before it clears.',
      error: 'No error: TRACK.UPDATES pending 90,000, enqueued 95 a second, dequeued 40 a second',
      log: [
        ['WARN', 'ActiveMQ: TRACK.UPDATES pending {n}, enqueued 95 a second, dequeued 40 a second, consumers 1'],
        ['INFO', 'tracking-updateFlow: update BC-{n} saved and acknowledged, 25 ms per update'],
        ['DEBUG', 'Tracking_DB: pool active 1, idle 4, waiting 0'],
      ],
      causes: [
        { label: 'The acknowledgement is slow and holds back the next message.', ok: false },
        { label: 'One consumer needs 25 ms per update, so it saves 40 a second, and the peak brings 95 a second.', ok: true },
        { label: 'The database is the limit, with all 5 connections busy.', ok: false },
        { label: 'The prefetch buffer is full again and no message is sent.', ok: false },
      ],
      fixWhere: 'src/main/mule/tracking-update.xml: numberOfConsumers of the jms:listener in tracking-updateFlow',
      fix: [
        { label: 'Raise maxPoolSize of Tracking_DB to 50', ok: false, note: 'One consumer uses one connection and 4 are idle already. A bigger pool changes nothing.' },
        { label: 'Raise the prefetch to 5000', ok: false, note: 'The consumer holds more messages but still saves one at a time, at 40 a second. The queue grows as before.' },
        {
          label: 'Set numberOfConsumers to 4, below the pool of 5',
          ok: true,
          note: 'Four consumers handle about 160 updates a second, above the peak of 95, and each uses one of the 5 connections. Updates of the same parcel can now be saved in another order, so keep the event time in the table and show the newest.',
          log: [['INFO', 'ActiveMQ: TRACK.UPDATES pending 0, enqueued 95 a second, dequeued 95 a second, consumers 4']],
        },
        { label: 'Set ackMode to IMMEDIATE to save the time of the acknowledgement', ok: false, note: 'It saves a few milliseconds, but a failed update is lost again, which was the reason for AUTO.' },
      ],
      deployed: [['INFO', 'tracking-updateFlow: 4 consumers, pool 5, queue empty at the evening peak']],
      lesson: 'With one consumer and no acknowledgement the flow stopped long before its speed mattered. Once it ran all day, the single consumer was the limit. Compare the peak rate of the queue with the rate of one consumer.',
    },
    runbook: {
      quick: 'Restart the application and remove the duplicate rows, and know that it will stop again in about an hour.',
      permanent: 'Set ackMode to AUTO on the JMS listener so the message is acknowledged when the flow succeeds and returned when it fails. Use MANUAL only with a jms:ack on every successful path.',
      where: ['src/main/mule/tracking-update.xml: ackMode of the jms:listener in tracking-updateFlow', 'Every other jms:listener with ackMode MANUAL: check that a jms:ack follows'],
      prevent: ['Alert when a queue has a consumer, pending messages and dequeued 0 for 10 minutes', 'Make the insert idempotent on tracking_no and status, because any redelivery can save a message twice'],
    },
  },
]
