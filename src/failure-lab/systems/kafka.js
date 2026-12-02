// Kafka failures: what goes wrong in a Mule flow that consumes from or publishes to Apache Kafka with the Mule 4 Kafka
// connector, and the change to the flow, the consumer or producer configuration that stops it for good. Shape: see sftp.js.

const ORDERS_CONSUMER = `<kafka:consumer-config name="Orders_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="orders.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>`

const POLL_BEFORE = `<kafka:consumer-config name="Orders_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      recordLimit="500"
      maximumPollingInterval="5" maximumPollingIntervalTimeUnit="MINUTES">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="orders.v1"/>
    </kafka:topic-patterns>
    <!-- recordLimit is max.poll.records. maximumPollingInterval is
         max.poll.interval.ms: 5 minutes here, 60 seconds if not set -->
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="orders-consumerFlow">
  <kafka:batch-message-listener config-ref="Orders_Consumer"
      ackMode="AUTO" pollTimeout="100" pollTimeoutTimeUnit="MILLISECONDS"/>
  <foreach collection="#[payload]">
    <http:request config-ref="Credit_API" method="GET"
        path="/v1/credit/{customerId}"/>
    <db:insert config-ref="Orders_DB">...</db:insert>
  </foreach>
</flow>`

const ASYNC_BEFORE = `<flow name="shipments-consumerFlow">
  <kafka:message-listener config-ref="Shipments_Consumer" ackMode="AUTO"
      outputMimeType="application/json"/>
  <async doc:name="Write in the background">
    <ee:transform doc:name="Event to WMS row"/>
    <db:insert config-ref="WMS_DB">...</db:insert>
  </async>
</flow>`

const POISON_BEFORE = `<flow name="orders-consumerFlow">
  <kafka:message-listener config-ref="Orders_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="JSON to order"/>
  <db:insert config-ref="Orders_DB">...</db:insert>
  <kafka:commit config-ref="Orders_Consumer"
      commitKey="#[vars.commitKey]"/>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>`

const PUBLISH_BEFORE = `<flow name="order-events-publishFlow">
  <http:listener config-ref="Api_Listener" path="/orders/{orderId}/events"/>
  <set-variable variableName="orderId"
      value="#[attributes.uriParams.orderId]"/>
  <ee:transform doc:name="Order event"/>
  <kafka:publish config-ref="Orders_Producer" topic="orders.v1"/>
</flow>`

const PRODUCER_BEFORE = `<kafka:producer-config name="Tracking_Producer">
  <kafka:producer-plaintext-connection producerAck="LEADER_ONLY">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
  </kafka:producer-plaintext-connection>
</kafka:producer-config>
<!-- producerAck: NONE is acks=0 (the default), LEADER_ONLY is acks=1,
     ALL is acks=all
     topic tracking.v1: 6 partitions, replication factor 3,
     min.insync.replicas 1 (cluster default) -->`

const INVOICE_BEFORE = `<flow name="invoice-consumerFlow">
  <kafka:message-listener config-ref="Shipments_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Shipment to invoice"/>
  <http:request config-ref="Billing_API" method="POST" path="/v1/invoices"/>
  <kafka:commit config-ref="Shipments_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>`

export default [
  {
    id: 'kafka-rebalance-loop',
    title: 'Slow polls throw the consumer out of its group',
    severity: 'P1',
    error: 'org.apache.kafka.clients.consumer.CommitFailedException: Commit cannot be completed since the group has already rebalanced',
    symptom: 'The consumer group rebalances every few minutes. Lag on orders.v1 climbs and the same orders are processed again and again.',
    story:
      'Northwind Supplies publishes every web order to orders.v1 (6 partitions). orders-kafka-consumer uses the Batch message listener, takes up to 500 records per poll and, for each one, calls the credit API and inserts the order. Since 01:30 the credit API answers in about 1.2 seconds. A poll of 500 records now takes 10 minutes. Lag is 18,400 and growing, and the order team sees the same orders inserted twice.',
    app: 'orders-kafka-consumer',
    flow: {
      name: 'orders-consumerFlow',
      steps: [
        ['src', 'Kafka Batch message listener', 'orders.v1, up to 500 records a poll, ackMode AUTO'],
        ['each', 'For Each', 'every record of the poll'],
        ['credit', 'HTTP Request', 'GET /v1/credit on the credit API, about 1.2 s'],
        ['db', 'Database Insert', 'ORDERS'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Kafka Batch message listener', 'orders.v1, up to 50 records a poll, max.poll.interval.ms 10 min'],
        ['each', 'Parallel For Each', 'maxConcurrency 5'],
        ['credit', 'HTTP Request', 'GET /v1/credit, response timeout 5 s'],
        ['db', 'Database Insert', 'ORDERS'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'lag', label: 'Consumer lag on orders.v1', start: 18400, broken: 600, patched: -900, fixed: -1200 },
      { id: 'rebalances', label: 'Group rebalances tonight', start: 14, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'twice', label: 'Orders processed twice', start: 2100, broken: 125, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['WARN', '[Consumer clientId=orders-kafka-consumer-0, groupId=orders-consumer] consumer poll timeout has expired: the time between polls was longer than max.poll.interval.ms (300000)'],
        ['ERROR', 'orders-consumerFlow: CommitFailedException, the group has already rebalanced, offsets of orders.v1-0..2 not committed'],
      ],
      broken: [
        ['INFO', '[groupId=orders-consumer] Revoking previously assigned partitions orders.v1-0, orders.v1-1, orders.v1-2'],
        ['INFO', '[groupId=orders-consumer] (Re-)joining group'],
        ['INFO', 'orders-consumerFlow: poll returned 500 records, order NW-{n} first'],
        ['WARN', '[groupId=orders-consumer] consumer poll timeout has expired, leaving the group'],
        ['ERROR', 'orders-consumerFlow: CommitFailedException, the group has already rebalanced'],
      ],
      patched: [['INFO', 'orders-consumerFlow: poll of 500 records done in 160 s, offsets committed, order NW-{n} last']],
      fixed: [['INFO', 'orders-consumerFlow: poll of 50 records done in 14 s, offsets committed, order NW-{n} last']],
    },
    evidence: [
      { title: 'kafka-consumer-groups --describe --group orders-consumer', text: 'TOPIC      PARTITION  CURRENT-OFFSET  LOG-END-OFFSET  LAG   CONSUMER-ID\norders.v1  0          88120           91204           3084  -\norders.v1  1          87990           91077           3087  -\norders.v1  2          88301           91399           3098  -\n\nConsumer group orders-consumer is rebalancing.' },
      { title: 'Credit API response times (Anypoint Monitoring)', text: '00:00 to 01:30  p95 180 ms\n01:30 to now    p95 1,210 ms (credit bureau slow)' },
      { title: 'The consumer and the flow', text: POLL_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Ask the credit team to scale their API so a call is back near 0.3 seconds', ok: true, note: '500 records at 0.3 seconds is 150 seconds, inside the 5 minute limit, so the polls complete and the offsets commit. The next time the credit API slows down, the loop is back.', log: [['INFO', 'Credit API: scaled from 2 to 6 replicas, p95 290 ms'], ['INFO', '[groupId=orders-consumer] Successfully joined group, assigned orders.v1-0..5']] },
        { label: 'Restart orders-kafka-consumer', ok: false, note: 'The restart joins the group, polls 500 records again, and is thrown out again 5 minutes later. The rebalance also replays every uncommitted record.', log: [['INFO', 'Application restarted'], ['WARN', '[groupId=orders-consumer] consumer poll timeout has expired, leaving the group']] },
        { label: 'Add a second replica to read faster', ok: false, note: 'Each replica still takes 10 minutes per poll. A new member makes the group rebalance even more often.', log: [['INFO', 'Scaling orders-kafka-consumer to 2 replicas'], ['INFO', '[groupId=orders-consumer] (Re-)joining group']] },
        { label: 'Reset the group offsets to latest so the lag goes to zero', ok: false, note: 'The lag goes away because 18,400 orders are skipped. They are never inserted.' },
      ],
      relapse: 8,
      back: [['WARN', 'Credit API: morning peak, p95 1,350 ms'], ['WARN', '[groupId=orders-consumer] consumer poll timeout has expired, leaving the group'], ['WARN', 'The rebalance loop is back: one poll still holds more work than the interval allows.']],
    },
    permanent: {
      file: 'src/main/mule/global.xml and src/main/mule/orders-consumer.xml',
      where: 'Anypoint Studio: the Orders_Consumer connection (Advanced tab) and the loop of orders-consumerFlow',
      lang: 'xml',
      before: POLL_BEFORE,
      options: [
        {
          label: 'Take 50 records per poll, call the API 5 at a time, and allow 10 minutes between polls',
          ok: true,
          note: 'The rule is records per poll times time per record must stay well under max.poll.interval.ms. 50 records, 5 in parallel, at 1.2 seconds is about 12 seconds per poll, and even a 10 second API stays inside 10 minutes. A response timeout stops one hung call from holding the poll.',
          after: `<kafka:consumer-config name="Orders_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      recordLimit="\${kafka.recordLimit}"
      maximumPollingInterval="10" maximumPollingIntervalTimeUnit="MINUTES">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="orders.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>
<!-- config.yaml: kafka.recordLimit: "50" -->

<flow name="orders-consumerFlow">
  <kafka:batch-message-listener config-ref="Orders_Consumer"
      ackMode="AUTO" pollTimeout="100" pollTimeoutTimeUnit="MILLISECONDS"/>
  <parallel-foreach collection="#[payload]" maxConcurrency="5">
    <http:request config-ref="Credit_API" method="GET"
        path="/v1/credit/{customerId}" responseTimeout="5000"/>
    <db:insert config-ref="Orders_DB">...</db:insert>
  </parallel-foreach>
</flow>`,
        },
        {
          label: 'Raise the session timeout (session.timeout.ms) to 5 minutes',
          ok: false,
          note: 'The session timeout is about heartbeats, and the client sends those from its own thread while the flow works. The poll interval (maximumPollingInterval, max.poll.interval.ms) is the limit being broken, so the consumer still leaves the group.',
          after: `<kafka:consumer-config name="Orders_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      recordLimit="500"
      maximumPollingInterval="5" maximumPollingIntervalTimeUnit="MINUTES"
      sessionTimeout="5" sessionTimeoutTimeUnit="MINUTES">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="orders.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="orders-consumerFlow">
  <kafka:batch-message-listener config-ref="Orders_Consumer"
      ackMode="AUTO" pollTimeout="100" pollTimeoutTimeUnit="MILLISECONDS"/>
  <foreach collection="#[payload]">
    <http:request config-ref="Credit_API" method="GET"
        path="/v1/credit/{customerId}"/>
    <db:insert config-ref="Orders_DB">...</db:insert>
  </foreach>
</flow>`,
        },
        {
          label: 'Raise pollTimeout on the listener to 30 seconds',
          ok: false,
          note: 'pollTimeout is how long one poll waits for records to arrive. It does nothing for the time the flow spends on the records after the poll returns.',
          after: `<kafka:consumer-config name="Orders_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      recordLimit="500"
      maximumPollingInterval="5" maximumPollingIntervalTimeUnit="MINUTES">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="orders.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="orders-consumerFlow">
  <kafka:batch-message-listener config-ref="Orders_Consumer"
      ackMode="AUTO" pollTimeout="30" pollTimeoutTimeUnit="SECONDS"/>
  <foreach collection="#[payload]">
    <http:request config-ref="Credit_API" method="GET"
        path="/v1/credit/{customerId}"/>
    <db:insert config-ref="Orders_DB">...</db:insert>
  </foreach>
</flow>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Credit API: p95 1,400 ms (credit bureau slow again)'],
      ['INFO', 'orders-consumerFlow: poll of 50 records done in 15 s, 5 calls at a time, offsets committed'],
      ['INFO', '[groupId=orders-consumer] no rebalance in the last 30 minutes, lag 0'],
    ],
    cause: 'A Kafka consumer must call poll again within max.poll.interval.ms. This connection sets it to 5 minutes. The connector default is 60 seconds, not the 5 minute Kafka default. The flow took 500 records per poll and called a slow API for each one in turn, so one poll took 10 minutes. The consumer left the group, the coordinator gave its partitions to another member, and the late commit was refused. The uncommitted records were read again by the next owner, which hit the same limit.',
    runbook: {
      quick: 'Bring the per record time down (a faster dependency, or pause the slow step) so a poll finishes inside the interval. Never reset offsets to latest to clear lag: that skips records.',
      permanent: 'Size the poll to the work: recordLimit (max.poll.records) small enough that records times worst case time per record is well under maximumPollingInterval (max.poll.interval.ms), process in parallel with a cap, set a response timeout on every call, and raise the polling interval only as a margin.',
      where: ['src/main/mule/global.xml: recordLimit and maximumPollingInterval on the Orders_Consumer connection', 'src/main/mule/orders-consumer.xml: the batch listener, the loop and the HTTP response timeout', 'config.yaml: kafka.recordLimit per environment'],
      prevent: ['Alert on consumer lag and on more than 2 rebalances in an hour', 'Load test with the dependency at its worst response time, not its average'],
    },
  },

  {
    id: 'kafka-commit-before-write',
    title: 'Offsets committed before the write, records lost on a crash',
    severity: 'P2',
    error: 'java.lang.OutOfMemoryError: Java heap space (worker restarted, 312 records committed but never written)',
    symptom: 'The worker crashed twice tonight. Kafka shows no lag, yet 312 shipment events never reached the warehouse database.',
    story:
      'Bayline Carriers publishes shipment events to shipments.v1. shipments-kafka-consumer writes each event to the warehouse database inside an async scope, so the listener can take the next record at once. Tonight the database was slow. Events piled up in memory, the worker ran out of heap and restarted twice. The consumer group shows lag 0, but 312 events are not in the warehouse.',
    app: 'shipments-kafka-consumer',
    flow: {
      name: 'shipments-consumerFlow',
      steps: [
        ['src', 'Kafka Message listener', 'shipments.v1, ackMode AUTO'],
        ['async', 'Async', 'the flow ends here, the offset commits'],
        ['map', 'Transform Message', 'event to WMS row'],
        ['db', 'Database Insert', 'WMS SHIPMENT_EVENTS'],
      ],
      handler: null,
      after: [
        ['src', 'Kafka Message listener', 'shipments.v1, ackMode MANUAL'],
        ['map', 'Transform Message', 'event to WMS row'],
        ['db', 'Database Insert', 'WMS SHIPMENT_EVENTS'],
        ['commit', 'Kafka Commit', 'only after the insert'],
      ],
    },
    failAt: 'async',
    metrics: [
      { id: 'lost', label: 'Events committed but not in the warehouse', start: 312, broken: 6, patched: -40, fixed: 0 },
      { id: 'memory', label: 'Events held in memory by the async scope', start: 4800, broken: 300, patched: -600, fixed: -800, max: 20000 },
      { id: 'restarts', label: 'Worker restarts tonight', start: 2, broken: 0.2, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['ERROR', 'java.lang.OutOfMemoryError: Java heap space at org.mule.runtime.core.internal.processor.AsyncDelegateMessageProcessor'],
        ['WARN', 'Worker restarted by CloudHub: out of memory'],
        ['INFO', '[groupId=shipments-consumer] Setting offset for partition shipments.v1-2 to the committed offset 44120'],
      ],
      broken: [
        ['INFO', 'shipments-consumerFlow: record shipments.v1-2@{n} received, flow done, offset committed'],
        ['WARN', 'shipments-consumerFlow: WMS insert took 2.8 s, async queue {n} events'],
        ['INFO', 'shipments-consumerFlow: record shipments.v1-4@{n} received, flow done, offset committed'],
        ['WARN', 'GC overhead: 91% of time in garbage collection'],
      ],
      patched: [['INFO', 'shipments-consumerFlow: replayed event BC-{n} written to SHIPMENT_EVENTS (MERGE)']],
      fixed: [['INFO', 'shipments-consumerFlow: event BC-{n} written, offset committed after the insert']],
    },
    evidence: [
      { title: 'kafka-consumer-groups --describe --group shipments-consumer', text: 'TOPIC         PARTITION  CURRENT-OFFSET  LOG-END-OFFSET  LAG\nshipments.v1  2          44120           44120           0\nshipments.v1  4          43987           43987           0' },
      { title: 'SELECT COUNT(*) FROM SHIPMENT_EVENTS WHERE event_time > \'2026-11-03 01:00\'', text: 'COUNT(*)\n--------\n    5488\n\nEvents on shipments.v1 in the same window: 5800' },
      { title: 'The flow in shipments-consumer.xml', text: ASYNC_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Stop the app, reset the group offsets to 01:00 with kafka-consumer-groups --reset-offsets --to-datetime, then start it', ok: true, note: 'The events since 01:00 are read again and the lost ones are written. The insert must be a MERGE on event_id so the ones already there are not doubled. The async scope is still there, so the next crash loses events again.', log: [['INFO', 'kafka-consumer-groups: group shipments-consumer, shipments.v1 offsets reset to 2026-11-03T01:00:00'], ['INFO', 'Application started, replaying from 01:00']] },
        { label: 'Restart shipments-kafka-consumer', ok: false, note: 'The offsets are already committed past the lost events. The restart starts after them, and anything in memory right now is lost too.', log: [['INFO', 'Application restarted'], ['INFO', '[groupId=shipments-consumer] Setting offset for partition shipments.v1-2 to the committed offset 44120']] },
        { label: 'Raise the worker from 1 to 2 vCores', ok: false, note: 'More heap lets the backlog grow longer before the crash. The events are still committed before they are written.', log: [['INFO', 'Scaling shipments-kafka-consumer to 2 vCores']] },
      ],
      relapse: 10,
      back: [['ERROR', 'java.lang.OutOfMemoryError: Java heap space'], ['WARN', 'Worker restarted by CloudHub: out of memory'], ['WARN', 'Events are lost again: the offset is still committed before the write.']],
    },
    permanent: {
      file: 'src/main/mule/shipments-consumer.xml',
      where: 'Anypoint Studio: the listener and the body of shipments-consumerFlow',
      lang: 'xml',
      before: ASYNC_BEFORE,
      options: [
        {
          label: 'Remove the async scope, use ackMode MANUAL, and commit after the insert',
          ok: true,
          note: 'The listener now waits for the insert, so memory holds only the records in flight. The offset is committed only once the row is in the database. A crash at any point leaves the record uncommitted, and Kafka hands it out again after the restart. Use parallelConsumersAmount on the listener for throughput, not async. The set-variable keeps the commit key, because the insert replaces the attributes.',
          after: `<flow name="shipments-consumerFlow">
  <kafka:message-listener config-ref="Shipments_Consumer" ackMode="MANUAL"
      parallelConsumersAmount="4" outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Event to WMS row"/>
  <db:insert config-ref="WMS_DB">
    <!-- MERGE on event_id: a redelivered event is written once -->
    ...
  </db:insert>
  <kafka:commit config-ref="Shipments_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>`,
        },
        {
          label: 'Keep the async scope and switch the listener to ackMode IMMEDIATE',
          ok: false,
          note: 'IMMEDIATE commits the offset as soon as the record arrives, which is even earlier than AUTO. The backlog and the losses stay the same.',
          after: `<flow name="shipments-consumerFlow">
  <kafka:message-listener config-ref="Shipments_Consumer" ackMode="IMMEDIATE"
      outputMimeType="application/json"/>
  <async doc:name="Write in the background">
    <ee:transform doc:name="Event to WMS row"/>
    <db:insert config-ref="WMS_DB">...</db:insert>
  </async>
</flow>`,
        },
        {
          label: 'Replace the async scope with a VM publish to a transient queue',
          ok: false,
          note: 'A transient VM queue lives in memory. The flow still ends at the publish, AUTO still commits, and a crash still loses what is in the queue.',
          after: `<flow name="shipments-consumerFlow">
  <kafka:message-listener config-ref="Shipments_Consumer" ackMode="AUTO"
      outputMimeType="application/json"/>
  <vm:publish config-ref="VM_Config" queueName="shipment-events"/>
</flow>
<!-- <vm:queue queueName="shipment-events" queueType="TRANSIENT"/> -->`,
        },
      ],
    },
    retest: [
      ['WARN', 'CloudHub: worker restarted for platform maintenance'],
      ['INFO', '[groupId=shipments-consumer] Setting offset for partition shipments.v1-2 to the committed offset 46010'],
      ['INFO', 'shipments-consumerFlow: 4 uncommitted events read again and written, 0 events lost'],
    ],
    cause: 'With ackMode AUTO the connector commits when the flow ends. The flow ended at the async scope, so every offset was committed before the event was written. The slow database let events pile up in memory until the worker crashed, and everything in memory was gone while Kafka already counted it as done.',
    runbook: {
      quick: 'Stop the app and reset the consumer group offsets to a time before the first crash, then start it. Make the insert idempotent first (MERGE on event_id).',
      permanent: 'Commit after the work is done: ackMode MANUAL with kafka:commit after the insert, no async scope or transient queue between the listener and the write, and parallelConsumersAmount on the listener for throughput. Save attributes.consumerCommitKey in a variable first: the insert replaces the attributes.',
      where: ['src/main/mule/shipments-consumer.xml: the message-listener ackMode, the async scope, the kafka:commit'],
      prevent: ['Reconcile counts: events on the topic against rows written, per hour', 'Code review rule: no async scope directly after a message source'],
    },
  },

  {
    id: 'kafka-poison-record',
    title: 'One bad record blocks its partition',
    severity: 'P2',
    error: 'MULE:EXPRESSION: Unable to parse "two" as Number at qty, record orders.v1-3@88120',
    symptom: 'Partition 3 of orders.v1 is stuck on one offset. The same error repeats every second and the orders behind it wait.',
    story:
      'Pelican Wholesale publishes orders to orders.v1. orders-kafka-consumer reads them with ackMode MANUAL and commits after the insert. At 01:50 a partner sent an order with qty "two". The transform fails, the error propagates, the offset is not committed and the connector reads the same record again. Partitions 0 to 5 flow except partition 3, where 2,200 orders wait.',
    app: 'orders-kafka-consumer',
    flow: {
      name: 'orders-consumerFlow',
      steps: [
        ['src', 'Kafka Message listener', 'orders.v1, ackMode MANUAL'],
        ['map', 'Transform Message', 'JSON to order, qty as Number'],
        ['db', 'Database Insert', 'ORDERS'],
        ['commit', 'Kafka Commit', 'after the insert'],
      ],
      handler: ['On Error Propagate', 'ANY: logs and fails'],
      handlerAfter: ['On Error Continue', 'data errors: publish to orders.v1.dlt, then commit'],
    },
    failAt: 'map',
    metrics: [
      { id: 'lag', label: 'Lag on orders.v1 partition 3', start: 2200, broken: 150, patched: -300, fixed: -300 },
      { id: 'errors', label: 'Errors in the log (thousands)', start: 4, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'dlt', label: 'Records on orders.v1.dlt', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [['ERROR', 'orders-consumerFlow: MULE:EXPRESSION Unable to parse "two" as Number, record orders.v1-3@88120']],
      broken: [
        ['ERROR', 'orders-consumerFlow: MULE:EXPRESSION Unable to parse "two" as Number, record orders.v1-3@88120'],
        ['DEBUG', '[groupId=orders-consumer] Seeking to offset 88120 for partition orders.v1-3'],
        ['INFO', 'orders-consumerFlow: record orders.v1-1@{n} inserted and committed'],
      ],
      patched: [['INFO', 'orders-consumerFlow: record orders.v1-3@{n} inserted and committed']],
      fixed: [['INFO', 'orders-consumerFlow: record orders.v1-3@{n} inserted and committed']],
    },
    evidence: [
      { title: 'kafka-consumer-groups --describe --group orders-consumer', text: 'TOPIC      PARTITION  CURRENT-OFFSET  LOG-END-OFFSET  LAG\norders.v1  2          90114           90114           0\norders.v1  3          88120           90320           2200\norders.v1  4          89876           89876           0' },
      { title: 'kafka-console-consumer --partition 3 --offset 88120 --max-messages 1', text: '{"orderId":"PW-77120","sku":"SKU-4471","qty":"two","price":12.50}' },
      { title: 'The flow in orders-consumer.xml', text: POISON_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Copy the bad record out, stop the app, move partition 3 past it with --reset-offsets --shift-by 1, then start', ok: true, note: 'The group skips offset 88120 and partition 3 drains. Send the saved record to Pelican to correct and publish again. The next bad record blocks its partition the same way.', log: [['INFO', 'kafka-consumer-groups: orders-consumer, orders.v1:3 offset 88120 to 88121'], ['INFO', 'Application started, orders.v1-3 reading from 88121']] },
        { label: 'Restart orders-kafka-consumer', ok: false, note: 'The committed offset of partition 3 is still 88120. The first poll after the restart reads the bad record again.', log: [['INFO', 'Application restarted'], ['ERROR', 'orders-consumerFlow: MULE:EXPRESSION Unable to parse "two" as Number, record orders.v1-3@88120']] },
        { label: 'Delete the bad record from the topic', ok: false, note: 'Kafka cannot delete one record. kafka-delete-records removes everything before an offset on the partition, which would throw away good orders too.' },
        { label: 'Set autoOffsetReset to LATEST and redeploy', ok: false, note: 'autoOffsetReset only applies when the group has no committed offset. This group has one, so nothing changes.' },
      ],
      relapse: 8,
      back: [['ERROR', 'orders-consumerFlow: MULE:EXPRESSION Unable to parse "1O" as Number, record orders.v1-5@90233'], ['WARN', 'A new bad record blocks partition 5: the flow still has no place to put a record it cannot read.']],
    },
    permanent: {
      file: 'src/main/mule/orders-consumer.xml',
      where: 'Anypoint Studio: the error handler of orders-consumerFlow',
      lang: 'xml',
      before: POISON_BEFORE,
      options: [
        {
          label: 'For data errors, publish the record to orders.v1.dlt with the reason, then commit',
          ok: true,
          note: 'A data error is the same on every try, so the record goes to a dead letter topic with the error and its source partition and offset, and the commit moves the partition on. A database or network error still propagates, is not committed, and is read again.',
          after: `<flow name="orders-consumerFlow">
  <kafka:message-listener config-ref="Orders_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="JSON to order"/>
  <db:insert config-ref="Orders_DB">...</db:insert>
  <kafka:commit config-ref="Orders_Consumer"
      commitKey="#[vars.commitKey]"/>
  <error-handler>
    <on-error-continue type="MULE:EXPRESSION">
      <kafka:publish config-ref="Orders_Producer" topic="orders.v1.dlt"
          key="#[attributes.key]"
          headers="#[{ 'error': error.description,
                       'source': 'orders.v1-' ++ attributes.partition
                                 ++ '@' ++ attributes.offset }]"/>
      <kafka:commit config-ref="Orders_Consumer"
          commitKey="#[vars.commitKey]"/>
      <flow-ref name="send-record-rejected-alert"/>
    </on-error-continue>
    <on-error-propagate type="DB:CONNECTIVITY, KAFKA:CONNECTIVITY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>`,
        },
        {
          label: 'Change On Error Propagate to On Error Continue, with nothing else',
          ok: false,
          note: 'The flow ends cleanly but nothing commits, so the record comes back after the next rebalance or restart. And when it does pass, it is gone with no copy and no alert.',
          after: `<flow name="orders-consumerFlow">
  <kafka:message-listener config-ref="Orders_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="JSON to order"/>
  <db:insert config-ref="Orders_DB">...</db:insert>
  <kafka:commit config-ref="Orders_Consumer"
      commitKey="#[vars.commitKey]"/>
  <error-handler>
    <on-error-continue type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-continue>
  </error-handler>
</flow>`,
        },
        {
          label: 'Wrap the transform in until-successful with 5 retries',
          ok: false,
          note: '"two" is never a number. Five retries fail the same way and the partition stays blocked, only slower.',
          after: `<flow name="orders-consumerFlow">
  <kafka:message-listener config-ref="Orders_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <until-successful maxRetries="5" millisBetweenRetries="2000">
    <ee:transform doc:name="JSON to order"/>
  </until-successful>
  <db:insert config-ref="Orders_DB">...</db:insert>
  <kafka:commit config-ref="Orders_Consumer"
      commitKey="#[vars.commitKey]"/>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>`,
        },
      ],
    },
    retest: [
      ['ERROR', 'orders-consumerFlow: MULE:EXPRESSION Unable to parse "1O" as Number, record orders.v1-5@90233'],
      ['INFO', 'orders-consumerFlow: record published to orders.v1.dlt with the error, offset 90233 committed, alert sent'],
      ['INFO', 'orders-consumerFlow: record orders.v1-5@90234 inserted and committed'],
    ],
    cause: 'With ackMode MANUAL an error leaves the offset uncommitted and the connector seeks back to it, so a record that can never be processed is read forever. Kafka keeps order within a partition, so every record behind it on partition 3 waits.',
    runbook: {
      quick: 'Save a copy of the bad record, stop the consumer, move that partition past the offset (--reset-offsets --shift-by 1 on that partition), start it, and send the record back to the producer.',
      permanent: 'Handle errors by type: data errors publish the record to a dead letter topic with the reason and the source offset, then commit. Connectivity errors propagate and are read again.',
      where: ['src/main/mule/orders-consumer.xml: the error-handler of orders-consumerFlow', 'Topic orders.v1.dlt with the same retention as orders.v1, and a flow or tool to publish fixed records back'],
      prevent: ['A schema (JSON Schema or Avro with a registry) checked by the producer before it publishes', 'Alert when the committed offset of a partition does not move for 5 minutes while it has lag'],
    },
  },

  {
    id: 'kafka-no-key-order',
    title: 'Events without a key arrive out of order',
    severity: 'P2',
    error: 'No error: a CANCELLED order shows PAID in the customer system',
    symptom: 'Some cancelled orders show as paid. The events for one order went to different partitions and were applied in the wrong order.',
    story:
      'Northwind Supplies publishes order events (CREATED, PAID, CANCELLED) to orders.v1, which has 6 partitions. order-events-api publishes each event with no key, and it runs with mule.kafka.publish.useNull=true, so the key is null. order-status-consumer runs 6 consumers and writes the latest status. Tonight 37 orders that customers cancelled show PAID, and the warehouse is about to ship them.',
    app: 'order-events-api',
    flow: {
      name: 'order-events-publishFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /orders/{orderId}/events'],
        ['map', 'Transform Message', 'order event JSON'],
        ['pub', 'Kafka Publish', 'orders.v1, no key: any partition'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to the caller'],
      after: [
        ['src', 'HTTP Listener', 'POST /orders/{orderId}/events'],
        ['map', 'Transform Message', 'order event JSON'],
        ['pub', 'Kafka Publish', 'orders.v1, key orderId: one partition per order'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'wrong', label: 'Orders with the wrong status', start: 37, broken: 0.5, patched: -2, fixed: 0 },
      { id: 'reorder', label: 'Events applied out of order', start: 52, broken: 1, patched: 0.5, fixed: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'order-events-publishFlow: NW-{n} PAID published to orders.v1-1'],
        ['INFO', 'order-events-publishFlow: NW-{n} CANCELLED published to orders.v1-4'],
      ],
      broken: [
        ['INFO', 'order-events-publishFlow: NW-{n} PAID published to orders.v1-2'],
        ['INFO', 'order-events-publishFlow: NW-{n} CANCELLED published to orders.v1-5'],
        ['WARN', 'order-status-consumer: NW-{n} status CANCELLED overwritten by PAID (partition 2 behind partition 5)'],
      ],
      patched: [['INFO', 'order-status-fix: NW-{n} status set back to CANCELLED from the order database']],
      fixed: [['INFO', 'order-events-publishFlow: NW-{n} PAID published to orders.v1-3 (key NW-{n})']],
    },
    evidence: [
      { title: 'kafka-console-consumer --topic orders.v1 --property print.key=true (order NW-40188)', text: 'partition 1  key null  {"orderId":"NW-40188","event":"CREATED","at":"01:12:04"}\npartition 4  key null  {"orderId":"NW-40188","event":"CANCELLED","at":"01:14:40"}\npartition 2  key null  {"orderId":"NW-40188","event":"PAID","at":"01:14:39"}' },
      { title: 'kafka-consumer-groups --describe --group order-status', text: 'PARTITION  LAG\n0          12\n1          8\n2          940   (slow consumer, GC pauses)\n3          10\n4          6\n5          9' },
      { title: 'The publish in order-events.xml', text: PUBLISH_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Stop the warehouse release for the 37 orders and set their status from the order database', ok: true, note: 'The order database is the source of truth for the status. This repairs tonight\'s orders, but new events still land on random partitions and more orders go wrong.', log: [['INFO', 'Warehouse: 37 orders put on hold'], ['INFO', 'order-status-fix: 37 statuses read from the order database']] },
        { label: 'Restart order-status-consumer so partition 2 catches up', ok: false, note: 'The lag on partition 2 clears, but those PAID events are then applied after the CANCELLED ones and overwrite them.', log: [['INFO', 'Application restarted'], ['WARN', 'order-status-consumer: NW-40188 status CANCELLED overwritten by PAID']] },
        { label: 'Reset order-status to the start of the topic and replay everything', ok: false, note: 'The events for one order are still on different partitions, so the replay applies them in a random order again.' },
      ],
      relapse: 10,
      back: [['WARN', 'order-status-consumer: NW-41022 status CANCELLED overwritten by PAID'], ['WARN', 'Statuses go wrong again: events of one order still land on different partitions.']],
    },
    permanent: {
      file: 'src/main/mule/order-events.xml',
      where: 'Anypoint Studio: the Kafka Publish of order-events-publishFlow',
      lang: 'xml',
      before: PUBLISH_BEFORE,
      options: [
        {
          label: 'Publish with the order id as the key',
          ok: true,
          note: 'Kafka hashes the key to pick the partition, so every event of one order goes to the same partition, and one partition is read in order by one consumer. Orders still spread over all 6 partitions, so throughput stays the same. With idempotence on in the producer, a retry cannot reorder them either.',
          after: `<flow name="order-events-publishFlow">
  <http:listener config-ref="Api_Listener" path="/orders/{orderId}/events"/>
  <set-variable variableName="orderId"
      value="#[attributes.uriParams.orderId]"/>
  <ee:transform doc:name="Order event"/>
  <kafka:publish config-ref="Orders_Producer" topic="orders.v1"
      key="#[vars.orderId]"/>
</flow>`,
        },
        {
          label: 'Use a new UUID as the key of every event',
          ok: false,
          note: 'A key that changes on every event hashes to a random partition each time. It is the same as no key.',
          after: `<flow name="order-events-publishFlow">
  <http:listener config-ref="Api_Listener" path="/orders/{orderId}/events"/>
  <set-variable variableName="orderId"
      value="#[attributes.uriParams.orderId]"/>
  <ee:transform doc:name="Order event"/>
  <kafka:publish config-ref="Orders_Producer" topic="orders.v1"
      key="#[uuid()]"/>
</flow>`,
        },
        {
          label: 'Always publish to partition 0',
          ok: false,
          note: 'Order is kept, but all traffic goes to one partition. Five of the six consumers sit idle, and at peak the lag on partition 0 grows with no way to scale.',
          after: `<flow name="order-events-publishFlow">
  <http:listener config-ref="Api_Listener" path="/orders/{orderId}/events"/>
  <set-variable variableName="orderId"
      value="#[attributes.uriParams.orderId]"/>
  <ee:transform doc:name="Order event"/>
  <kafka:publish config-ref="Orders_Producer" topic="orders.v1"
      partition="0"/>
</flow>`,
        },
        {
          label: 'Set max.in.flight.requests.per.connection to 1 on the producer',
          ok: false,
          note: 'That keeps order inside one partition when a send is retried. Without a key the events of one order still go to different partitions, which are read at different speeds.',
          after: `<flow name="order-events-publishFlow">
  <http:listener config-ref="Api_Listener" path="/orders/{orderId}/events"/>
  <set-variable variableName="orderId"
      value="#[attributes.uriParams.orderId]"/>
  <ee:transform doc:name="Order event"/>
  <kafka:publish config-ref="Orders_Producer" topic="orders.v1"/>
</flow>
<!-- global.xml, Orders_Producer:
<kafka:producer-plaintext-connection maximumInFlightRequests="1"> -->`,
        },
      ],
    },
    retest: [
      ['WARN', 'order-status-consumer: partition 3 slow (GC pause 4 s)'],
      ['INFO', 'order-events-publishFlow: NW-{n} PAID and CANCELLED both published to orders.v1-3 (same key)'],
      ['INFO', 'order-status-consumer: NW-{n} PAID then CANCELLED applied in order, final status CANCELLED'],
    ],
    cause: 'Kafka keeps order only within one partition. With a null key the producer spreads records across partitions, so PAID and CANCELLED of one order landed on different partitions. The consumer of partition 2 was behind, so PAID was applied after CANCELLED and won. Without mule.kafka.publish.useNull=true the connector sends an empty key in place of null, and every keyless record lands on the same partition.',
    runbook: {
      quick: 'Hold the affected orders and correct their status from the source of truth, the order database.',
      permanent: 'Publish every event with the business key (orderId) as the Kafka key, so all events of one entity share a partition. Turn on idempotence in the producer (idempotence="true", enable.idempotence) so retries keep the order. The connector default is false.',
      where: ['src/main/mule/order-events.xml: the key attribute of kafka:publish'],
      prevent: ['Design rule: every topic documents its key, and a publish without a key fails review', 'The consumer checks a version or event time and ignores an event older than the stored one'],
    },
  },

  {
    id: 'kafka-acks-one-loss',
    title: 'Producer with acks=1 loses events when a broker fails',
    severity: 'P2',
    error: 'No error in Mule: every publish succeeded, but 1,460 tracking events are not on the topic',
    symptom: 'A broker crashed tonight. Mule logged every publish as a success, yet the events from the minutes before the crash are missing from tracking.v1.',
    story:
      'Bayline Carriers publishes parcel scan events to tracking.v1 from tracking-kafka-publisher. The producer uses acks=1 (producerAck LEADER_ONLY): the leader broker confirms as soon as it has the record, before any follower copies it. At 01:40 broker kafka-2 crashed with a disk fault, a follower became leader, and the records kafka-2 had confirmed but not yet replicated were gone. Customer service sees parcels with no scans for 01:38 to 01:40.',
    app: 'tracking-kafka-publisher',
    flow: {
      name: 'tracking-publishFlow',
      steps: [
        ['src', 'Database On Table Row', 'SCAN_EVENTS, new rows'],
        ['map', 'Transform Message', 'scan to tracking event'],
        ['pub', 'Kafka Publish', 'tracking.v1, key parcelId, acks=1'],
        ['mark', 'Database Update', 'SCAN_EVENTS.sent_at'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Database On Table Row', 'SCAN_EVENTS, new rows'],
        ['map', 'Transform Message', 'scan to tracking event'],
        ['pub', 'Kafka Publish', 'tracking.v1, acks=all, idempotent, min.insync.replicas 2'],
        ['mark', 'Database Update', 'SCAN_EVENTS.sent_at'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'missing', label: 'Events confirmed but not on tracking.v1', start: 1460, broken: 20, patched: -150, fixed: 0 },
      { id: 'elections', label: 'Leader elections tonight', start: 6, broken: 0.25, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [
        ['WARN', 'kafka-2: disk I/O error on /data/kafka, broker shutting down'],
        ['INFO', '[Producer clientId=tracking-kafka-publisher] Leader for tracking.v1-2 changed from 2 to 1'],
      ],
      broken: [
        ['INFO', 'tracking-publishFlow: scan BC-{n} published to tracking.v1-2, offset acknowledged by leader'],
        ['WARN', 'kafka-2: restarted, truncating tracking.v1-2 to the high watermark, records removed'],
        ['INFO', '[Producer clientId=tracking-kafka-publisher] Leader for tracking.v1-2 changed'],
      ],
      patched: [['INFO', 'tracking-replay: scan BC-{n} published again from SCAN_EVENTS']],
      fixed: [['INFO', 'tracking-publishFlow: scan BC-{n} published, acknowledged by all in-sync replicas']],
    },
    evidence: [
      { title: 'kafka-topics --describe --topic tracking.v1', text: 'Topic: tracking.v1  PartitionCount: 6  ReplicationFactor: 3  Configs: min.insync.replicas=1\nPartition: 2  Leader: 1  Replicas: 2,1,3  Isr: 1,3' },
      { title: 'SCAN_EVENTS sent between 01:38 and 01:40 against tracking.v1', text: 'Rows with sent_at in the window: 4,210\nEvents for the window on tracking.v1: 2,750' },
      { title: 'The producer in global.xml', text: PRODUCER_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Publish again every scan with sent_at between 01:35 and 01:45 from SCAN_EVENTS', ok: true, note: 'The missing scans reach the topic. The tracking consumers must ignore a scan they already have (key parcelId plus scan id). The producer still confirms early, so the next broker failure loses events again.', log: [['INFO', 'tracking-replay: 4,210 scans selected from SCAN_EVENTS'], ['INFO', 'tracking-replay: publishing to tracking.v1']] },
        { label: 'Restart tracking-kafka-publisher', ok: false, note: 'The publisher did nothing wrong in its own eyes: every publish was confirmed. A restart sends nothing again.', log: [['INFO', 'Application restarted'], ['INFO', 'tracking-publishFlow: waiting for new rows in SCAN_EVENTS']] },
        { label: 'Look for the events on kafka-2 once it is back', ok: false, note: 'When kafka-2 came back as a follower it truncated its log to the new leader. The records exist nowhere now.' },
      ],
      relapse: 10,
      back: [['WARN', 'kafka-3: rolling restart for patching, leader moves'], ['WARN', 'Events are lost again: the producer still takes the leader\'s word before the followers have a copy.']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Tracking_Producer connection, Advanced tab (and the topic setting on the cluster)',
      lang: 'xml',
      before: PRODUCER_BEFORE,
      options: [
        {
          label: 'acks=all with idempotence, and min.insync.replicas=2 on the topic',
          ok: true,
          note: 'acks=all makes the leader wait until every in-sync replica has the record. min.insync.replicas=2 makes the broker refuse the write when fewer than 2 copies are possible, so Mule gets an error and the row is sent again in place of being lost. Idempotence lets the producer retry without writing a record twice.',
          after: `<kafka:producer-config name="Tracking_Producer">
  <kafka:producer-plaintext-connection producerAck="ALL"
      idempotence="true"
      deliveryTimeout="120" deliveryTimeoutTimeUnit="SECONDS">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
  </kafka:producer-plaintext-connection>
</kafka:producer-config>
<!-- topic tracking.v1: replication factor 3, min.insync.replicas 2
     kafka-configs --alter --entity-type topics --entity-name tracking.v1
       --add-config min.insync.replicas=2 -->`,
        },
        {
          label: 'Keep acks=1 and set retries to 10',
          ok: false,
          note: 'Retries only run when a send fails. With acks=1 the send did not fail: the leader said yes and then died. There is nothing to retry.',
          after: `<kafka:producer-config name="Tracking_Producer">
  <kafka:producer-plaintext-connection producerAck="LEADER_ONLY"
      retries="10">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
  </kafka:producer-plaintext-connection>
</kafka:producer-config>
<!-- topic tracking.v1: 6 partitions, replication factor 3,
     min.insync.replicas 1 (cluster default) -->`,
        },
        {
          label: 'Set acks=all and leave min.insync.replicas at 1',
          ok: false,
          note: 'acks=all waits for the in-sync replicas, but when the followers fall behind the set shrinks to the leader alone. With a minimum of 1 the leader then confirms by itself, and a crash loses the record as before.',
          after: `<kafka:producer-config name="Tracking_Producer">
  <kafka:producer-plaintext-connection producerAck="ALL">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
  </kafka:producer-plaintext-connection>
</kafka:producer-config>
<!-- topic tracking.v1: 6 partitions, replication factor 3,
     min.insync.replicas 1 (cluster default) -->`,
        },
        {
          label: 'Set acks=0 so the producer never waits on a slow broker',
          ok: false,
          note: 'acks=0 (producerAck NONE) does not wait for any broker at all. Any record in flight during a failure is lost, and Mule never hears about it. NONE is also the connector default, so a producer with no producerAck set behaves this way.',
          after: `<kafka:producer-config name="Tracking_Producer">
  <kafka:producer-plaintext-connection producerAck="NONE">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
  </kafka:producer-plaintext-connection>
</kafka:producer-config>
<!-- topic tracking.v1: 6 partitions, replication factor 3,
     min.insync.replicas 1 (cluster default) -->`,
        },
      ],
    },
    retest: [
      ['WARN', 'kafka-3: rolling restart for patching, leader for tracking.v1-4 moves to broker 1'],
      ['WARN', '[Producer clientId=tracking-kafka-publisher] NOT_ENOUGH_REPLICAS for tracking.v1-4, retrying'],
      ['INFO', 'tracking-publishFlow: scan BC-{n} acknowledged by 2 replicas after the retry, 0 events lost'],
    ],
    cause: 'With acks=1 the leader confirms a record as soon as it has written it, before the followers copy it. When kafka-2 crashed, a follower without those records became leader, and kafka-2 truncated its log to match when it came back. Mule had a success for every one of them, so nothing retried.',
    runbook: {
      quick: 'Publish again from the source table for the window around the broker failure, and make the consumers skip a record they already have.',
      permanent: 'producerAck ALL (acks=all) and idempotence="true" (enable.idempotence) on the producer, replication factor 3 and min.insync.replicas=2 on the topic. Mark the source row as sent only after the publish returns.',
      where: ['src/main/mule/global.xml: producerAck and idempotence on the Tracking_Producer connection', 'The topic configuration of tracking.v1 on the cluster (min.insync.replicas)'],
      prevent: ['Cluster default min.insync.replicas=2 and unclean.leader.election.enable=false', 'Alert on under-replicated partitions before a broker restart'],
    },
  },

  {
    id: 'kafka-rebalance-duplicates',
    title: 'A rebalance creates duplicate invoices',
    severity: 'P2',
    error: 'No error: two invoices created for one shipment',
    symptom: 'Every deploy or scale of the consumer creates a few duplicate invoices. Customers are billed twice.',
    story:
      'Bayline Carriers bills each delivered shipment. invoice-kafka-consumer reads shipments.v1 with ackMode MANUAL, posts an invoice to the billing API and then commits. Tonight the app was scaled from 2 to 4 replicas. The group rebalanced, and records already posted but not yet committed were read again by their new owners. Finance found 18 shipments billed twice.',
    app: 'invoice-kafka-consumer',
    flow: {
      name: 'invoice-consumerFlow',
      steps: [
        ['src', 'Kafka Message listener', 'shipments.v1, ackMode MANUAL'],
        ['map', 'Transform Message', 'shipment to invoice'],
        ['bill', 'HTTP Request', 'POST /v1/invoices on the billing API'],
        ['commit', 'Kafka Commit', 'after the invoice'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Kafka Message listener', 'shipments.v1, ackMode MANUAL'],
        ['idem', 'Idempotent Message Validator', 'key shipmentId, persistent store'],
        ['map', 'Transform Message', 'shipment to invoice'],
        ['bill', 'HTTP Request', 'POST /v1/invoices, Idempotency-Key header'],
        ['commit', 'Kafka Commit', 'after the invoice'],
      ],
      handlerAfter: ['On Error Continue', 'MULE:DUPLICATE_MESSAGE: commit and skip'],
    },
    failAt: 'bill',
    metrics: [
      { id: 'dupes', label: 'Shipments billed twice', start: 18, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'rebalances', label: 'Group rebalances tonight', start: 3, broken: 0.25, patched: 0, fixed: 0.25 },
      { id: 'skipped', label: 'Repeated records skipped', start: 0, broken: 0, patched: 0, fixed: 0, retest: 6 },
    ],
    logs: {
      start: [
        ['INFO', '[groupId=invoice-consumer] Revoking previously assigned partitions shipments.v1-0, shipments.v1-1'],
        ['INFO', 'invoice-consumerFlow: shipment SH-{n} invoiced as INV-{n}'],
        ['WARN', 'invoice-consumerFlow: commit failed for shipments.v1-1, partition no longer assigned'],
      ],
      broken: [
        ['INFO', '[groupId=invoice-consumer] Assigned partitions shipments.v1-1, shipments.v1-5'],
        ['INFO', 'invoice-consumerFlow: shipment SH-{n} invoiced as INV-{n} (already invoiced by replica-0)'],
      ],
      patched: [['INFO', 'invoice-consumerFlow: shipment SH-{n} invoiced and committed']],
      fixed: [['INFO', 'invoice-consumerFlow: shipment SH-{n} invoiced and committed']],
    },
    evidence: [
      { title: 'SELECT shipment_id, COUNT(*) FROM INVOICES GROUP BY shipment_id HAVING COUNT(*) > 1', text: 'SHIPMENT_ID   COUNT(*)\nSH-551201     2\nSH-551207     2\nSH-551214     2\n... 18 rows' },
      { title: 'Runtime Manager: invoice-kafka-consumer events', text: '01:31 Scaled from 2 to 4 replicas\n01:31 Group invoice-consumer rebalanced\n01:52 Rolling update to 1.4.2\n01:52 Group invoice-consumer rebalanced twice' },
      { title: 'The flow in invoice-consumer.xml', text: INVOICE_BEFORE },
    ],
    quick: {
      options: [
        { label: 'Credit the 18 duplicate invoices and freeze deploys and scaling of the consumer tonight', ok: true, note: 'The customers are made whole and no rebalance happens tonight. The next deploy, scale or crash rebalances the group and bills some shipments twice again.', log: [['INFO', 'Billing: 18 credit notes issued'], ['INFO', 'Change freeze on invoice-kafka-consumer until 08:00']] },
        { label: 'Delete the duplicate invoices in the billing database', ok: false, note: 'Some were already sent to customers. Deleting rows behind the billing system breaks its audit trail. A credit note is the business fix.' },
        { label: 'Restart invoice-kafka-consumer to clear the duplicates', ok: false, note: 'A restart is one more rebalance. It makes more duplicates, not fewer.', log: [['INFO', 'Application restarted'], ['INFO', '[groupId=invoice-consumer] (Re-)joining group']] },
      ],
      relapse: 8,
      back: [['INFO', '08:05 Rolling update to 1.4.3'], ['INFO', '[groupId=invoice-consumer] Revoking previously assigned partitions shipments.v1-2'], ['WARN', 'Duplicates are back: a record read again after a rebalance is still invoiced again.']],
    },
    permanent: {
      file: 'src/main/mule/invoice-consumer.xml',
      where: 'Anypoint Studio: invoice-consumerFlow, an idempotent check after the listener',
      lang: 'xml',
      before: INVOICE_BEFORE,
      options: [
        {
          label: 'Add an idempotent check on shipmentId in a persistent store, and pass it as Idempotency-Key to billing',
          ok: true,
          note: 'Kafka gives at least once delivery: after a rebalance some records are always read again. The consumer must make a second read harmless. The validator rejects a shipmentId it has seen, the handler commits and moves on, and the persistent object store is shared by all replicas and survives a redeploy. The Idempotency-Key covers a crash between the POST and the store. The commit key is saved in a variable first, because the HTTP call replaces the attributes.',
          after: `<os:object-store name="invoiced-shipments" persistent="true"
    entryTtl="14" entryTtlUnit="DAYS"/>

<flow name="invoice-consumerFlow">
  <kafka:message-listener config-ref="Shipments_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <idempotent-message-validator
      idExpression="#[payload.shipmentId]"
      objectStore="invoiced-shipments"/>
  <ee:transform doc:name="Shipment to invoice"/>
  <http:request config-ref="Billing_API" method="POST" path="/v1/invoices">
    <http:headers>#[{ 'Idempotency-Key': payload.shipmentId }]</http:headers>
  </http:request>
  <kafka:commit config-ref="Shipments_Consumer"
      commitKey="#[vars.commitKey]"/>
  <error-handler>
    <on-error-continue type="MULE:DUPLICATE_MESSAGE">
      <logger level="INFO" message="#['skip repeated ' ++ payload.shipmentId]"/>
      <kafka:commit config-ref="Shipments_Consumer"
          commitKey="#[vars.commitKey]"/>
    </on-error-continue>
  </error-handler>
</flow>`,
        },
        {
          label: 'Switch the listener to ackMode IMMEDIATE so nothing is read twice',
          ok: false,
          note: 'Committing on receipt trades duplicates for losses: a crash after the commit and before the POST means a shipment is never billed.',
          after: `<flow name="invoice-consumerFlow">
  <kafka:message-listener config-ref="Shipments_Consumer" ackMode="IMMEDIATE"
      outputMimeType="application/json"/>
  <ee:transform doc:name="Shipment to invoice"/>
  <http:request config-ref="Billing_API" method="POST" path="/v1/invoices"/>
</flow>`,
        },
        {
          label: 'Add the idempotent check with the default in-memory store',
          ok: false,
          note: 'An in-memory store belongs to one replica and is empty after a redeploy. The record read again after a rebalance goes to a different replica, or to a fresh one, which has never seen the key.',
          after: `<flow name="invoice-consumerFlow">
  <kafka:message-listener config-ref="Shipments_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <idempotent-message-validator idExpression="#[payload.shipmentId]"/>
  <ee:transform doc:name="Shipment to invoice"/>
  <http:request config-ref="Billing_API" method="POST" path="/v1/invoices"/>
  <kafka:commit config-ref="Shipments_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>`,
        },
        {
          label: 'Raise session.timeout.ms so the group rebalances less',
          ok: false,
          note: 'A deploy or a scale always rebalances the group, whatever the timeout. A longer timeout only means a crashed replica is noticed later.',
          after: `<flow name="invoice-consumerFlow">
  <kafka:message-listener config-ref="Shipments_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Shipment to invoice"/>
  <http:request config-ref="Billing_API" method="POST" path="/v1/invoices"/>
  <kafka:commit config-ref="Shipments_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>
<!-- global.xml, Shipments_Consumer:
<kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
    sessionTimeout="2" sessionTimeoutTimeUnit="MINUTES"> -->`,
        },
      ],
    },
    retest: [
      ['INFO', 'Rolling update to 1.5.0, group invoice-consumer rebalanced'],
      ['INFO', 'invoice-consumerFlow: 6 records of shipments.v1-1 read again by replica-2'],
      ['INFO', 'invoice-consumerFlow: MULE:DUPLICATE_MESSAGE for 6 shipments, skipped and committed, 0 invoices created twice'],
    ],
    cause: 'The flow commits after the invoice, which is right, but a rebalance takes the partition away between the POST and the commit. The commit fails, the new owner starts from the last committed offset, and the same shipment is invoiced again. Kafka consumers get at least once delivery, and this consumer was not idempotent.',
    runbook: {
      quick: 'Credit the duplicate invoices and avoid deploys and scaling until the fix is in.',
      permanent: 'Make the consumer idempotent on the business key: an idempotent message validator with a persistent object store shared by all replicas, an On Error Continue for MULE:DUPLICATE_MESSAGE that commits, and an Idempotency-Key on the call to billing.',
      where: ['src/main/mule/invoice-consumer.xml: the validator and the error handler of invoice-consumerFlow', 'A persistent object store invoiced-shipments with a TTL longer than the topic retention you replay from'],
      prevent: ['A unique key on INVOICES.shipment_id in the billing database', 'Test every consumer by replaying a partition from an older offset before go-live'],
    },
  },
]
