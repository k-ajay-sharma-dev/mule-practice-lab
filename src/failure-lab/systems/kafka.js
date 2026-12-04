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

const TLS_BEFORE = `<kafka:consumer-config name="Rates_Consumer">
  <kafka:consumer-ssl-connection groupId="\${kafka.groupId}">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="rates.v1"/>
    </kafka:topic-patterns>
    <tls:context>
      <tls:trust-store path="truststore-2024.jks"
          password="\${secure::kafka.truststore.password}" type="jks"/>
    </tls:context>
  </kafka:consumer-ssl-connection>
</kafka:consumer-config>
<!-- truststore-2024.jks is packaged in src/main/resources and holds
     one entry: carrier-root-ca-2024 -->`

const LARGE_BEFORE = `<flow name="manifest-publishFlow">
  <http:listener config-ref="Api_Listener" path="/manifests/{manifestId}"/>
  <set-variable variableName="manifestId"
      value="#[attributes.uriParams.manifestId]"/>
  <ee:transform doc:name="Manifest to event"/>
  <kafka:publish config-ref="Manifest_Producer" topic="manifests.v1"
      key="#[vars.manifestId]"/>
</flow>
<!-- Manifest_Producer uses the defaults: max.request.size 1048576.
     The broker limit message.max.bytes is 1048588. -->`

const OFFSET_BEFORE = `<kafka:consumer-config name="Stock_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="LATEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="stock.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="stock-consumerFlow">
  <kafka:message-listener config-ref="Stock_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Stock event to row"/>
  <db:insert config-ref="Stock_DB">
    <db:sql>INSERT INTO STOCK_LEVEL (sku, store_id, qty, updated_at)
VALUES (:sku, :storeId, :qty, :updatedAt)</db:sql>
  </db:insert>
  <kafka:commit config-ref="Stock_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>
<!-- config.yaml in prod: kafka.groupId: "stock-consumer-v2"
     (it was "stock-consumer" until the 01:10 deploy) -->`

const BLOCK_BEFORE = `<flow name="order-intakeFlow">
  <http:listener config-ref="Api_Listener" path="/orders"/>
  <ee:transform doc:name="Order to event"/>
  <kafka:publish config-ref="Orders_Producer" topic="orders.v1"
      key="#[payload.orderId]"/>
  <ee:transform doc:name="201 response"/>
</flow>
<!-- Orders_Producer: producer-plaintext-connection with the defaults
     (max.block.ms 60000, request.timeout.ms 30000, delivery.timeout.ms 120000)
     HTTP clients of the API time out after 30 seconds -->`

const HOT_BEFORE = `<flow name="stock-publishFlow">
  <db:listener config-ref="Stock_DB" table="STOCK_MOVES"
      watermarkColumn="id" idColumn="id">
    <scheduler>
      <scheduling-strategy>
        <fixed-frequency frequency="1000"/>
      </scheduling-strategy>
    </scheduler>
  </db:listener>
  <ee:transform doc:name="Stock move to event"/>
  <kafka:publish config-ref="Stock_Producer" topic="stock.v1"
      key="#[payload.storeId]"/>
</flow>
<!-- stock.v1: 12 partitions. Stores: 140. The online fulfilment centre
     (storeId ONLINE-DC) is one of them and sends about 70% of all moves -->`

const TOMB_BEFORE = `<flow name="price-consumerFlow">
  <kafka:message-listener config-ref="Price_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Price event to row">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ sku: attributes.key, price: payload.price, currency: payload.currency }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <db:update config-ref="Pricing_DB">
    <db:sql>MERGE INTO PRICE_LIST t
USING (SELECT :sku AS sku, :price AS price, :currency AS currency FROM dual) s
ON (t.sku = s.sku)
WHEN MATCHED THEN UPDATE SET t.price = s.price, t.currency = s.currency
WHEN NOT MATCHED THEN INSERT (sku, price, currency)
  VALUES (s.sku, s.price, s.currency)</db:sql>
  </db:update>
  <kafka:commit config-ref="Price_Consumer"
      commitKey="#[vars.commitKey]"/>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>
<!-- prices.v1 is a compacted topic: key is the SKU, value is the price
     JSON. A null value (a tombstone) means the SKU is removed. -->`

const COMMITTED_BEFORE = `<kafka:consumer-config name="Manifest_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="manifests.v2"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="manifest-consumerFlow">
  <kafka:message-listener config-ref="Manifest_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Manifest to shipment rows"/>
  <db:insert config-ref="WMS_DB">...</db:insert>
  <kafka:commit config-ref="Manifest_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>
<!-- The Bayline manifest service writes manifests.v2 inside Kafka
     transactions (transactional.id manifest-writer-1) and aborts a
     transaction when its own database write fails. This consumer sets
     nothing for isolation.level, so it uses the default read_uncommitted. -->`

const BOOT_BEFORE = `<kafka:consumer-config name="Price_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="prices.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>
<!-- config-prod.yaml:
     kafka.bootstrap: "kafka-1.example.com:9092"
     The cluster has three brokers: kafka-1, kafka-2 and kafka-3.
     config-dev.yaml lists a single broker too: the dev cluster has one. -->`

export default [
  {
    id: 'kafka-rebalance-loop',
    title: 'Slow polls throw the consumer out of its group',
    severity: 'P1',
    error: 'org.apache.kafka.clients.consumer.CommitFailedException: Commit cannot be completed since the group has already rebalanced',
    symptom: 'The consumer group rebalances every few minutes. Lag on orders.v1 climbs and the same orders are processed again and again.',
    story:
      'Brightmart publishes every web order to orders.v1 (6 partitions). orders-kafka-consumer uses the Batch message listener, takes up to 500 records per poll and, for each one, calls the credit API and inserts the order. Since 01:30 the credit API answers in about 1.2 seconds. A poll of 500 records now takes 10 minutes. Lag is 18,400 and growing, and the order team sees the same orders inserted twice.',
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
    guide: {
      plain: {
        happened: 'The app that reads web orders from Kafka keeps leaving its group, so the same orders are inserted again and again.',
        why: 'One poll hands the app 500 orders, and the app calls a slow credit service for each one, 1.2 seconds each. That is 10 minutes, and Kafka allows only 5 minutes between polls, so it removes the app from the group.',
        goal: 'Find the numbers that make one poll too long, then change the connection and the loop so one poll takes well under the limit.',
      },
      terms: [
        ['Poll', 'One request to Kafka for the next group of records.'],
        ['Consumer group', 'The apps that share the reading of a topic. Kafka gives each partition to one member of the group.'],
        ['Rebalance', 'Kafka takes the partitions away from the members and hands them out again. While it runs, nobody reads.'],
        ['Offset', 'The place in a partition up to which the records are done. A commit saves it.'],
        ['max.poll.interval.ms', 'The longest time the app may take between two polls before Kafka removes it from the group.'],
      ],
      tools: [
        { id: 'group', title: 'Kafka tool: describe the consumer group', relevant: true, text: 'kafka-consumer-groups --describe --group orders-consumer\nPARTITION  CURRENT-OFFSET  LAG   CONSUMER-ID\n0          88120           3084  -\n1          87990           3087  -\nConsumer group orders-consumer is rebalancing.', says: 'The group is rebalancing and no member owns a partition. The lag grows because nobody is reading.' },
        { id: 'credit', title: 'Anypoint Monitoring: the credit API', relevant: true, text: 'Credit API, response time p95\n00:00 to 01:30   180 ms\n01:30 to now     1,210 ms (credit bureau slow)', says: 'Each call now takes about 1.2 seconds, where it took 0.2 before. The slow calls inside the loop stretch one poll.' },
        { id: 'xml', title: 'The connection and the flow in the app', relevant: true, text: 'recordLimit="500"\nmaximumPollingInterval="5" MINUTES\nforeach collection="#[payload]"   (one call at a time)\nhttp:request GET /v1/credit/{customerId}   (no responseTimeout)', says: '500 records, one call at a time, 1.2 seconds each, is 600 seconds. The limit is 300 seconds.' },
        { id: 'db', title: 'Order database: the ORDERS table', relevant: false, text: 'Insert time p95: 12 ms\nActive sessions: 4 of 40\nLocks: none', says: 'The database is fast and not busy. It is not the slow step.' },
        { id: 'worker', title: 'Runtime Manager: health of the worker', relevant: false, text: 'CPU 9%, memory 38%\nRestarts tonight: 0\nStatus: Running', says: 'The worker is healthy and has not restarted. The app is not crashing, Kafka is removing it from the group.' },
        { id: 'brokers', title: 'Kafka brokers: cluster status', relevant: false, text: 'kafka-1 UP, kafka-2 UP, kafka-3 UP\nUnder replicated partitions: 0\nRecords arriving on orders.v1: 40 a second', says: 'The cluster is healthy. The brokers are not the cause.' },
      ],
      edit: {
        hints: [
          'One poll takes the records per poll times the time per record. Look at the record limit, the time allowed between polls and how the loop calls the credit API.',
          'Take fewer records, call the API a few at a time, give each call a time limit, and allow more time between polls. The old comment in the file no longer matches and must go.',
          'recordLimit reads the property kafka.recordLimit (50 in the config.yaml comment), maximumPollingInterval is 10, the loop is parallel-foreach with maxConcurrency 5, and the HTTP call has responseTimeout 5000.',
        ],
        template: `<kafka:consumer-config name="Orders_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      recordLimit="[[rl|500]]"
      maximumPollingInterval="[[mpi|5]]" maximumPollingIntervalTimeUnit="MINUTES">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="orders.v1"/>
    </kafka:topic-patterns>
    [[cmt|<!-- recordLimit is max.poll.records. maximumPollingInterval is max.poll.interval.ms: 5 minutes here, 60 seconds if not set -->]]
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>
[[yaml|]]

<flow name="orders-consumerFlow">
  <kafka:batch-message-listener config-ref="Orders_Consumer"
      ackMode="AUTO" pollTimeout="100" pollTimeoutTimeUnit="MILLISECONDS"/>
  <[[loop|foreach]] collection="#[payload]"[[conc|>]]
    <http:request config-ref="Credit_API" method="GET"
        [[rt|path="/v1/credit/{customerId}"/>]]
    <db:insert config-ref="Orders_DB">...</db:insert>
  [[loopEnd|</foreach>]]
</flow>`,
        pass: {
          rl: '${kafka.recordLimit}',
          mpi: '10',
          cmt: ' ',
          yaml: '<!-- config.yaml: kafka.recordLimit: "50" -->',
          loop: 'parallel-foreach',
          conc: ' maxConcurrency="5">',
          rt: 'path="/v1/credit/{customerId}" responseTimeout="5000"/>',
          loopEnd: '</parallel-foreach>',
        },
        fields: {
          rl: { accept: (v) => /^\$\{\s*kafka\.recordLimit\s*\}$/.test(v) || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 100), note: 'One poll still takes too many records. 500 records at 1.2 seconds is far more than the time allowed.' },
          mpi: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 10 && Number(v) <= 30, note: 'The time allowed between polls is still the 5 minutes that failed. Give it 10.' },
          cmt: { accept: (v) => v === '', note: 'The old comment still says 5 minutes and 60 seconds, which no longer matches the file. Remove it.' },
          yaml: { accept: (v) => { const m = v.match(/^<!--\s*config\.yaml\s*:\s*kafka\.recordLimit\s*:\s*["']?(\d+)["']?\s*-->$/); return !!m && Number(m[1]) >= 1 && Number(m[1]) <= 100 }, note: 'The record limit now comes from a property, so write its value where the next engineer will look: a config.yaml comment with a limit of 50.' },
          loop: { accept: (v) => /^parallel-foreach$/i.test(v), note: 'The loop still calls the credit API one record at a time. Use the parallel loop.' },
          conc: { accept: (v) => { const m = v.match(/^maxConcurrency\s*=\s*["'](\d+)["']\s*>$/i); return !!m && Number(m[1]) >= 2 && Number(m[1]) <= 5 }, note: 'The parallel loop needs a cap on how many calls run at once. Use maxConcurrency 5 and close the tag.' },
          rt: { accept: (v) => { const m = v.match(/^path\s*=\s*["']\/v1\/credit\/\{customerId\}["']\s+responseTimeout\s*=\s*["'](\d+)["']\s*\/>$/); return !!m && Number(m[1]) >= 1000 && Number(m[1]) <= 30000 }, note: 'A call to the credit API has no time limit, so one hung call can hold the whole poll. Add responseTimeout 5000.' },
          loopEnd: { accept: (v) => /^<\/parallel-foreach>$/i.test(v), note: 'The closing tag must match the new loop tag.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', '[groupId=orders-consumer] consumer poll timeout has expired, leaving the group'],
          ['ERROR', 'orders-consumerFlow: CommitFailedException, the group has already rebalanced, the change did not shorten the poll'],
        ],
      },
    },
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
    second: {
      title: 'The credit API starts refusing the parallel calls',
      symptom: 'The rebalances stopped, but polls now fail part way through. The failed records are read again and the credit API logs refusals.',
      error: 'HTTP:TOO_MANY_REQUESTS: HTTP GET on resource /v1/credit failed: too many requests (429)',
      log: [
        ['WARN', 'Credit API: 429 Too Many Requests returned in 40 ms for client orders-kafka-consumer, limit is 3 concurrent calls, Retry-After 2'],
        ['ERROR', 'orders-consumerFlow: HTTP:TOO_MANY_REQUESTS on 17 of 50 records, poll failed, offsets of orders.v1-0..2 not committed'],
        ['INFO', 'orders-consumerFlow: poll failed after 9 s, max.poll.interval.ms is 600000, no rebalance'],
      ],
      causes: [
        { label: 'The poll still takes longer than the 10 minute polling interval, so the consumer is thrown out of the group again.', ok: false },
        { label: 'The record limit of 50 is too high for the database, and the inserts are failing.', ok: false },
        { label: 'The credit API allows 3 concurrent calls for this client, and the parallel loop now sends 5 at a time.', ok: true },
        { label: 'The 5 second response timeout is too short for the credit bureau, so the calls are cut off.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-consumer.xml: maxConcurrency of the Parallel For Each and the HTTP Request inside it',
      fix: [
        { label: 'Raise the response timeout of the credit call to 30 seconds', ok: false, note: 'The calls are refused in 40 milliseconds. They do not time out, so a longer timeout changes nothing.', log: [['INFO', 'Credit_API: responseTimeout 30000']] },
        { label: 'Set maxConcurrency to 3 and retry only HTTP:TOO_MANY_REQUESTS with until-successful and a 2 second wait', ok: true, note: 'The loop now stays inside the limit the credit team set for this client, and a rare 429 is tried again after the Retry-After time instead of failing the whole poll. 50 records, 3 at a time, at 1.2 seconds is about 20 seconds.', log: [['INFO', 'orders-consumerFlow: maxConcurrency 3, until-successful on HTTP:TOO_MANY_REQUESTS']] },
        { label: 'Go back to 500 records per poll so there are fewer polls', ok: false, note: 'A poll of 500 records at 1.2 seconds is the first problem again, and the limit of 3 calls still applies inside it.', log: [['WARN', 'orders-consumerFlow: poll of 500 records, 61 refusals, poll failed']] },
        { label: 'Ask the credit team to remove the limit for this client', ok: false, note: 'The limit protects their service for every caller and they can change it at any time. A flow has to stay inside the limit it is given.' },
      ],
      deployed: [['INFO', 'orders-consumerFlow: poll of 50 records done in 21 s, 3 calls at a time, 0 refusals, offsets committed']],
      lesson: 'The parallel loop fixed the poll time, and the same step pushed the call rate over the limit of the credit API. When you add concurrency, read the limit of the slowest dependency first and set maxConcurrency below it.',
    },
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
    guide: {
      plain: {
        happened: 'The app that writes shipment events to the warehouse database lost 312 events, and Kafka shows no lag.',
        why: 'The app tells Kafka that an event is done before the database write has happened. When the app ran out of memory and restarted, the events that were still waiting to be written were gone.',
        goal: 'Find the step that ends the flow too early, then change the file so an event is marked done only after it is in the database.',
      },
      terms: [
        ['Offset commit', 'The note that tells Kafka a record is done, so it is not given out again.'],
        ['ackMode', 'The setting that decides when the commit happens. AUTO commits when the flow ends. MANUAL commits when you ask for it.'],
        ['Async scope', 'A block that runs its steps in the background while the flow carries on and ends.'],
        ['Lag', 'How many records are still waiting to be read.'],
        ['OutOfMemoryError', 'The app asked for more memory than it has, so it stopped.'],
      ],
      tools: [
        { id: 'group', title: 'Kafka tool: the consumer group', relevant: true, text: 'kafka-consumer-groups --describe --group shipments-consumer\nTOPIC         PARTITION  CURRENT  END    LAG\nshipments.v1  2          44120    44120  0\nshipments.v1  4          43987    43987  0', says: 'Every offset is at the end, so Kafka thinks all events were handled. Yet events are missing, so done was said too early.' },
        { id: 'count', title: 'Warehouse database: events since 01:00', relevant: true, text: 'SELECT COUNT(*) FROM SHIPMENT_EVENTS WHERE event_time > 2026-11-03 01:00\n5488 rows\nEvents on shipments.v1 in the same window: 5800', says: 'The table is 312 rows short of the topic. Those events were marked done and never written.' },
        { id: 'xml', title: 'The flow file shipments-consumer.xml', relevant: true, text: 'kafka:message-listener  ackMode="AUTO"\nasync\n  ee:transform\n  db:insert\nno kafka:commit anywhere', says: 'The flow ends at the async scope, so AUTO commits at once. The insert runs later in the background.' },
        { id: 'memory', title: 'Runtime Manager: memory of the worker', relevant: true, text: 'Worker size 1 vCore\nHeap used before each crash: 99%\nRestarts tonight: 2 (out of memory)', says: 'The worker ran out of memory twice. Each restart threw away the events that were waiting in memory.' },
        { id: 'dbhealth', title: 'Warehouse database: errors and constraints', relevant: false, text: 'Failed inserts tonight: 0\nUnique key violations: 0\nDisk: 61% used', says: 'No insert failed. The lost events never reached the database, so nothing could fail.' },
        { id: 'brokers', title: 'Kafka brokers: cluster status', relevant: false, text: 'kafka-1 UP  kafka-2 UP  kafka-3 UP\nUnder replicated partitions: 0\nshipments.v1 retention: 7 days', says: 'The cluster is healthy and still holds the records. The brokers lost nothing.' },
      ],
      edit: {
        hints: [
          'Two things are wrong at once: Kafka is told the event is done when the flow ends, and the flow ends before the insert.',
          'Take the insert out of the background, let the flow ask for the commit itself, and keep the commit key in a variable because the insert replaces the attributes.',
          'ackMode MANUAL, parallelConsumersAmount 4, a set-variable commitKey from attributes.consumerCommitKey, no async tags, a MERGE note in the insert, and kafka:commit with vars.commitKey after it.',
        ],
        template: `<flow name="shipments-consumerFlow">
  <kafka:message-listener config-ref="Shipments_Consumer" ackMode="[[ack|AUTO]]"
      [[par|]] outputMimeType="application/json"/>
[[var|]]
  [[asyncOpen|<async doc:name="Write in the background">]]
    <ee:transform doc:name="Event to WMS row"/>
    <db:insert config-ref="WMS_DB">[[merge|...]]</db:insert>
  [[asyncClose|</async>]]
[[commit|]]
</flow>`,
        pass: {
          ack: 'MANUAL',
          par: 'parallelConsumersAmount="4"',
          var: '<set-variable variableName="commitKey" value="#[attributes.consumerCommitKey]"/>',
          asyncOpen: ' ',
          merge: ' <!-- MERGE on event_id: a redelivered event is written once --> ... ',
          asyncClose: ' ',
          commit: '<kafka:commit config-ref="Shipments_Consumer" commitKey="#[vars.commitKey]"/>',
        },
        fields: {
          ack: { accept: (v) => /^MANUAL$/i.test(v), note: 'AUTO still commits when the flow ends. Use MANUAL and commit yourself.' },
          par: { accept: (v) => { const m = v.match(/^parallelConsumersAmount\s*=\s*["'](\d+)["']$/); return !!m && Number(m[1]) >= 2 && Number(m[1]) <= 6 }, note: 'One consumer reads one record at a time and falls behind. Add parallelConsumersAmount, at most 6 because the topic has 6 partitions.' },
          var: { accept: (v) => /^<set-variable\s+variableName\s*=\s*["']commitKey["']\s+value\s*=\s*["']#\[attributes\.consumerCommitKey\]["']\s*\/>$/.test(v), note: 'The commit key is lost when the insert replaces the attributes. Save attributes.consumerCommitKey in a variable called commitKey first.' },
          asyncOpen: { accept: (v) => v === '', note: 'The async scope is still there, so the flow still ends before the insert. Remove its opening tag.' },
          merge: { accept: (v) => /<!--[\s\S]*MERGE[\s\S]*event_id[\s\S]*-->/i.test(v), note: 'An event that Kafka gives again must be written once. Say in the insert that it is a MERGE on event_id.' },
          asyncClose: { accept: (v) => v === '', note: 'The async scope is still there. Remove its closing tag as well.' },
          commit: { accept: (v) => /^(?=.*<kafka:commit)(?=.*config-ref\s*=\s*["']Shipments_Consumer["'])(?=.*commitKey\s*=\s*["']#\[vars\.commitKey\]["']).*\/>$/.test(v), note: 'Nothing commits the offset yet. Add kafka:commit after the insert, with the saved commit key.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'shipments-consumerFlow: WMS insert took 2.8 s, async queue 4,100 events'],
          ['ERROR', 'java.lang.OutOfMemoryError: Java heap space, events committed but not written are lost again'],
        ],
      },
    },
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
    second: {
      title: 'Each record waits for its own insert and commit',
      symptom: 'Nothing crashes and nothing is lost now, but the warehouse is 40 minutes behind and the gap grows by about 300 events a minute.',
      error: 'No error: lag on shipments.v1 grows by about 300 a minute and no record fails',
      log: [
        ['INFO', 'shipments-consumerFlow: record shipments.v1-2@{n} insert 2.8 s, commit 35 ms, next record'],
        ['WARN', '[groupId=shipments-consumer] lag 9,600 and growing, 4 consumers busy all the time, about 6 events arrive a second'],
        ['INFO', 'shipments-consumerFlow: no rebalance, no error and no memory growth in the last 3 hours'],
      ],
      causes: [
        { label: 'One record at a time is written and committed, so each consumer does about one record every 2.8 seconds, which is less than the 6 a second that arrive.', ok: true },
        { label: 'The group is rebalancing and keeps losing its partitions.', ok: false },
        { label: 'The commit after each insert is slow and holds the consumer.', ok: false },
        { label: 'The async scope is back in the flow and the events pile up in memory.', ok: false },
      ],
      fixWhere: 'src/main/mule/shipments-consumer.xml: the listener, the loop and the insert of shipments-consumerFlow',
      fix: [
        { label: 'Raise parallelConsumersAmount from 4 to 12', ok: false, note: 'The topic has 6 partitions, so at most 6 consumers can read. The extra ones sit idle and each active one still waits 2.8 seconds per row.', log: [['INFO', 'shipments-consumerFlow: parallelConsumersAmount 12, 6 consumers have a partition, 6 are idle']] },
        { label: 'Go back to ackMode AUTO so the commit is not a step', ok: false, note: 'The commit takes 35 ms, so it is not where the time goes. AUTO commits before the write again and brings the lost events back.', log: [['WARN', 'shipments-consumerFlow: ackMode AUTO, offset committed before the insert']] },
        { label: 'Use the Batch message listener with recordLimit 100, write the poll with one Bulk insert as a MERGE, and commit once after it', ok: true, note: 'One trip to the database now writes 100 rows, so a poll takes about 3 seconds instead of 280. The commit still comes after the write, so a crash leaves the records uncommitted. Keep maximumPollingInterval well above the longest bulk write.', log: [['INFO', 'shipments-consumerFlow: batch listener, recordLimit 100, bulk MERGE']] },
        { label: 'Commit only after every 50th record to save time', ok: false, note: 'A crash between commits reads up to 49 records again, and the time is spent in the 2.8 second inserts, not in the 35 ms commits.' },
      ],
      deployed: [['INFO', 'shipments-consumerFlow: poll of 100 records written in one bulk MERGE in 3.1 s, offsets committed, lag falling']],
      lesson: 'The first fix made the flow safe by making it wait for each write, and that wait now sets the speed. After you move a commit behind the write, compare the records arriving each second with the records written each second.',
    },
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
      'Brightmart publishes orders to orders.v1. orders-kafka-consumer reads them with ackMode MANUAL and commits after the insert. At 01:50 a partner sent an order with qty "two". The transform fails, the error propagates, the offset is not committed and the connector reads the same record again. Partitions 0 to 5 flow except partition 3, where 2,200 orders wait.',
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
    guide: {
      plain: {
        happened: 'One bad order stops a whole partition. The same error repeats every second and the orders behind it wait.',
        why: 'The order has the quantity two written as a word, so the mapping to a number fails. The app does not commit, so Kafka hands out the same record again, for ever.',
        goal: 'Find the record that blocks the partition, then change the error handler so a bad record is parked and the partition moves on.',
      },
      terms: [
        ['Poison record', 'A record the app can never process, however many times it tries.'],
        ['Dead letter topic', 'A topic where unreadable records are parked with the reason, so people can look at them later.'],
        ['Partition', 'One ordered lane of a topic. The records wait in line behind a blocked one.'],
        ['Offset', 'The place in a partition up to which the records are done.'],
        ['On Error Continue', 'An error handler that lets the flow end normally after it has handled the error.'],
      ],
      tools: [
        { id: 'group', title: 'Kafka tool: the consumer group', relevant: true, text: 'kafka-consumer-groups --describe --group orders-consumer\nPARTITION  CURRENT  LAG\n2          90114    0\n3          88120    2200\n4          89876    0', says: 'Only partition 3 is stuck, always at offset 88120. The other partitions are fine.' },
        { id: 'record', title: 'Read the record at partition 3, offset 88120', relevant: true, text: 'kafka-console-consumer --partition 3 --offset 88120 --max-messages 1\n{"orderId":"PW-77120","sku":"SKU-4471","qty":"two","price":12.50}', says: 'The quantity is the word two. The mapping cannot turn it into a number, and it never will.' },
        { id: 'xml', title: 'The flow file orders-consumer.xml', relevant: true, text: 'kafka:message-listener  ackMode="MANUAL"\nkafka:commit  after the db:insert\nerror-handler: on-error-propagate type="ANY" (logs, then fails)', says: 'Every error propagates, so the commit is never reached and the offset stays. A data error and a database error are treated the same way.' },
        { id: 'db', title: 'Orders database', relevant: false, text: 'Insert time p95: 9 ms\nConnections: 6 of 40\nFailed inserts: 0', says: 'The database is healthy. The record fails before it reaches the insert.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'CPU 11%, memory 35%\nRestarts: 0\nStatus: Running', says: 'The worker is up and healthy. It is busy repeating one error.' },
        { id: 'brokers', title: 'Kafka brokers', relevant: false, text: '3 of 3 brokers UP\nUnder replicated partitions: 0\nPartitions 0, 1, 2, 4 and 5: no lag', says: 'The cluster is healthy and five partitions run. Only partition 3 has a problem.' },
      ],
      edit: {
        hints: [
          'A data error is the same on every try, and a connection error can heal by itself. They need different handlers.',
          'Add an On Error Continue for the data error that publishes the record to the dead letter topic and commits. Keep On Error Propagate for the connection errors only.',
          'On Error Continue for MULE:EXPRESSION with kafka:publish to orders.v1.dlt and kafka:commit, then On Error Propagate with type DB:CONNECTIVITY, KAFKA:CONNECTIVITY.',
        ],
        template: `<flow name="orders-consumerFlow">
  <kafka:message-listener config-ref="Orders_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="JSON to order"/>
  <db:insert config-ref="Orders_DB">...</db:insert>
  <kafka:commit config-ref="Orders_Consumer"
      commitKey="#[vars.commitKey]"/>
  <error-handler>
    [[dlt|]]
    <on-error-propagate type="[[etype|ANY]]">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>`,
        pass: {
          dlt: '<on-error-continue type="MULE:EXPRESSION"> <kafka:publish config-ref="Orders_Producer" topic="orders.v1.dlt" key="#[attributes.key]" headers="#[{ \'error\': error.description, \'source\': \'orders.v1-\' ++ attributes.partition ++ \'@\' ++ attributes.offset }]"/> <kafka:commit config-ref="Orders_Consumer" commitKey="#[vars.commitKey]"/> <flow-ref name="send-record-rejected-alert"/> </on-error-continue>',
          etype: 'DB:CONNECTIVITY, KAFKA:CONNECTIVITY',
        },
        fields: {
          dlt: { accept: (v) => /^<on-error-continue[^>]*MULE:EXPRESSION/.test(v) && /<kafka:publish[^>]*topic\s*=\s*["']orders\.v1\.dlt["']/.test(v) && /<kafka:commit/.test(v) && /<\/on-error-continue>$/.test(v), note: 'A data error still has nowhere to go. Catch MULE:EXPRESSION in an On Error Continue, publish the record to orders.v1.dlt, and commit.' },
          etype: { accept: (v) => /DB:CONNECTIVITY/.test(v) && /KAFKA:CONNECTIVITY/.test(v) && !/ANY/.test(v), note: 'Propagate only the errors that a retry can cure: the connection errors DB:CONNECTIVITY and KAFKA:CONNECTIVITY.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'orders-consumerFlow: MULE:EXPRESSION Unable to parse "two" as Number, record orders.v1-3@88120'],
          ['WARN', 'orders-consumerFlow: the record was not parked and not committed, partition 3 is still blocked'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Copy the bad record out, stop the app, move partition 3 past it with --reset-offsets --shift-by 1, then start', ok: true, note: 'The group skips offset 88120 and partition 3 drains. Send the saved record back to the partner to correct and publish again. The next bad record blocks its partition the same way.', log: [['INFO', 'kafka-consumer-groups: orders-consumer, orders.v1:3 offset 88120 to 88121'], ['INFO', 'Application started, orders.v1-3 reading from 88121']] },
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
    second: {
      title: 'Rejected records pile up on the dead letter topic',
      symptom: 'Partition 3 flows and no order is blocked, but 1,900 orders sit on orders.v1.dlt and the oldest is 5 days old. Nobody has looked at them.',
      error: 'No error: 1,900 orders wait on orders.v1.dlt and the oldest is 5 days old, retention is 7 days',
      log: [
        ['INFO', 'orders-consumerFlow: record orders.v1-3@{n} published to orders.v1.dlt, offset committed, alert sent'],
        ['WARN', 'orders.v1.dlt: oldest record is 5 days old, retention.ms is 7 days'],
        ['INFO', 'orders.v1.dlt: no consumer group is reading this topic'],
        ['INFO', 'send-record-rejected-alert: one mail a record to the shared team mailbox, 1,900 unread'],
      ],
      causes: [
        { label: 'The publish to the dead letter topic fails, so the records are lost.', ok: false },
        { label: 'Nothing reads or watches orders.v1.dlt, so a rejected order waits there until retention deletes it.', ok: true },
        { label: 'The consumer is behind again on partition 3.', ok: false },
        { label: 'The commit after the publish is not done, so the same records come back.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-consumer.xml: a new flow beside orders-consumerFlow, and an alert on the dead letter topic in Anypoint Monitoring',
      fix: [
        { label: 'Raise retention.ms of orders.v1.dlt from 7 to 30 days', ok: false, note: 'It gives more days, but nobody looks at the topic, so the records are deleted later instead.', log: [['INFO', 'orders.v1.dlt: retention.ms 2592000000']] },
        { label: 'Add a scheduler that publishes every dead letter record back to orders.v1 every 5 minutes', ok: false, note: 'A record that cannot be read is rejected again and comes back to the dead letter topic, every 5 minutes for ever.', log: [['WARN', 'orders-dlt-replayFlow: 1,900 records published to orders.v1, 1,900 rejected again']] },
        { label: 'Alert on the age of the oldest dead letter record, and add a flow an operator calls to publish a corrected record back to orders.v1', ok: true, note: 'Someone is told within the hour. A record the partner has corrected goes back on the topic with its original key, so the order is processed once and in the right partition.', log: [['INFO', 'orders-dlt-replayFlow: deployed, DLT age alert at 1 hour']] },
        { label: 'Stop publishing to the dead letter topic and write the record to the log', ok: false, note: 'Logs rotate, and the order is gone as before with only a line of text left.' },
      ],
      deployed: [['INFO', 'orders-dlt-replayFlow: 12 corrected records published to orders.v1 with their keys, DLT age alert set at 1 hour']],
      lesson: 'The dead letter topic moved the problem out of the partition, and with no owner it became a place where orders wait for ever. Whenever you add a parking place for failed records, add an alert on its age and a way to send fixed records back.',
    },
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
      'Brightmart publishes order events (CREATED, PAID, CANCELLED) to orders.v1, which has 6 partitions. order-events-api publishes each event with no key, and it runs with mule.kafka.publish.useNull=true, so the key is null. order-status-consumer runs 6 consumers and writes the latest status. Tonight 37 orders that customers cancelled show PAID, and the warehouse is about to ship them.',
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
    guide: {
      plain: {
        happened: 'Some orders that customers cancelled show as paid.',
        why: 'The app publishes the order events with no key, so Kafka sends each one to any partition. The PAID and CANCELLED events of one order land on different partitions and are read at different speeds, so PAID can be applied last.',
        goal: 'Find where the events get no key, then change the publish so all events of one order go to the same partition.',
      },
      terms: [
        ['Key', 'A value sent with a record. Kafka uses it to choose the partition, so the same key always goes to the same partition.'],
        ['Partition', 'One ordered lane of a topic. Each partition is read by one consumer of the group.'],
        ['Ordering', 'Kafka keeps the order of the records only inside one partition, not across partitions.'],
        ['Consumer lag', 'How many records a consumer still has to read. A slow consumer applies its events late.'],
        ['Null key', 'A record sent with no key. Kafka then spreads such records over all partitions.'],
      ],
      tools: [
        { id: 'events', title: 'Read the events of order NW-40188', relevant: true, text: 'kafka-console-consumer --topic orders.v1 --property print.key=true\npartition 1  key null  CREATED    01:12:04\npartition 2  key null  PAID       01:14:39\npartition 4  key null  CANCELLED  01:14:40', says: 'The three events of one order sit on three partitions, and every key is null.' },
        { id: 'lag', title: 'Kafka tool: lag of the status consumers', relevant: true, text: 'kafka-consumer-groups --describe --group order-status\nPARTITION  LAG\n2          940   (slow consumer, GC pauses)\nthe others 6 to 12', says: 'Partition 2 is far behind. CANCELLED on partition 4 is applied first, and PAID on partition 2 overwrites it later.' },
        { id: 'xml', title: 'The publish in order-events.xml', relevant: true, text: 'kafka:publish config-ref="Orders_Producer" topic="orders.v1"\nno key attribute\nvariable orderId is set from the URL and not used', says: 'The order id is in the flow already, but the publish does not use it as the key.' },
        { id: 'db', title: 'Order database: the order table', relevant: false, text: 'NW-40188  status CANCELLED  updated 01:14:41\nFailed updates tonight: 0', says: 'The order database is right. The wrong status is in the status consumer, which applied the events in the wrong order.' },
        { id: 'brokers', title: 'Kafka brokers', relevant: false, text: '3 of 3 brokers UP\nUnder replicated partitions: 0\norders.v1: 6 partitions, retention 7 days', says: 'The cluster is healthy. No event was lost, they only arrived in the wrong order.' },
        { id: 'api', title: 'API Manager: order-events-api', relevant: false, text: 'POST /orders/{orderId}/events  200 OK\np95 85 ms, errors 0', says: 'The API answers every call correctly. The problem starts after the answer, in Kafka.' },
      ],
      edit: {
        hints: [
          'Kafka picks the partition from the key. Look at what the publish sends as the key.',
          'The publish has no key. Use the value that is the same for every event of one order.',
          'Add key="#[vars.orderId]" to the publish. The order id is already saved in the variable orderId.',
        ],
        template: `<flow name="order-events-publishFlow">
  <http:listener config-ref="Api_Listener" path="/orders/{orderId}/events"/>
  <set-variable variableName="orderId"
      value="#[attributes.uriParams.orderId]"/>
  <ee:transform doc:name="Order event"/>
  <kafka:publish config-ref="Orders_Producer" topic="[[topic|orders.v1]]"[[key|/>]]
</flow>`,
        pass: {
          key: ' key="#[vars.orderId]"/>',
        },
        fields: {
          topic: { accept: (v) => /^orders\.v1$/.test(v), note: 'The topic name must stay orders.v1. The consumers read that topic.' },
          key: { accept: (v) => /^key\s*=\s*["']#\[\s*(vars\.orderId|attributes\.uriParams\.orderId)\s*\]["']\s*\/>$/.test(v), note: 'The publish has no key, or a key that changes with every event. Use the order id from the variable as the key.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'order-status-consumer: NW-41022 status CANCELLED overwritten by PAID (partition 2 behind partition 5)'],
          ['ERROR', 'order-events-publishFlow: the events of one order are still on different partitions'],
        ],
      },
    },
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
    second: {
      title: 'A retried send swaps two events inside one partition',
      symptom: 'Keyed events stay on one partition now, but 9 orders still end as PAID after a cancel, and each time a broker had changed leader a moment before.',
      error: 'No error: 9 orders show PAID after CANCELLED, and both events are on partition 3 in swapped order',
      log: [
        ['WARN', 'Orders_Producer: NOT_LEADER_OR_FOLLOWER from kafka-2, retrying the batch for orders.v1-3'],
        ['INFO', 'orders.v1-3 offset 5010 NW-{n} CANCELLED at 01:14:40, offset 5011 NW-{n} PAID at 01:14:39'],
        ['WARN', 'order-status-consumer: NW-{n} PAID applied after CANCELLED, read in offset order from one partition'],
      ],
      causes: [
        { label: 'The key hashes the two events to different partitions.', ok: false },
        { label: 'The consumer of partition 3 reads its records in the wrong order.', ok: false },
        { label: 'The topic got more partitions, so the keys moved.', ok: false },
        { label: 'The producer retried the first batch after a leader change while a later batch was already accepted, and without idempotence the log keeps them swapped.', ok: true },
      ],
      fixWhere: 'src/main/mule/global.xml: the Orders_Producer connection',
      fix: [
        { label: 'Turn on idempotence on Orders_Producer with producerAck ALL and at most 5 requests in flight', ok: true, note: 'The broker numbers every batch of a producer for each partition. A retried batch that arrives after a later one is refused and put back in its place, so the log keeps the order in which the events were sent.', log: [['INFO', 'Orders_Producer: idempotence true, producerAck ALL']] },
        { label: 'Make the consumer sort the events of an order by their time field', ok: false, note: 'It would have to hold events back and wait for late ones, with no way to know how long. The log order is the order Kafka guarantees, so the fix belongs on the producer.' },
        { label: 'Publish with a new UUID as the key so a retry lands on another partition', ok: false, note: 'A key that changes on every event brings back the first problem: the events of one order go to different partitions.', log: [['WARN', 'order-status-consumer: NW-{n} CANCELLED overwritten by PAID (partition 2 behind partition 5)']] },
        { label: 'Raise retries to 20 on the producer', ok: false, note: 'More retries make a swap more likely, not less, when two batches are in flight.' },
      ],
      deployed: [['INFO', 'Orders_Producer: idempotence enabled, the retried batch of orders.v1-3 was put back in sequence, order kept']],
      lesson: 'A key keeps the events of one order on one partition, but the order inside the partition is only kept when the send is idempotent. After you add a key, check the producer settings that decide what a retry does.',
    },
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
    guide: {
      plain: {
        happened: 'A broker crashed, and 1,460 tracking events that the app had sent successfully are not on the topic.',
        why: 'The app is told the event is saved as soon as the first broker has it, before a second broker holds a copy. When that broker died, the only copy was gone, and the app never knew.',
        goal: 'Find the setting that decides when Kafka says saved, then change the producer and the topic so an event counts as saved only when two brokers hold it.',
      },
      terms: [
        ['acks (producerAck)', 'The setting that says how many brokers must hold a record before the producer is told it worked.'],
        ['Leader and follower', 'For each partition one broker is the leader that takes the writes, and the others copy from it.'],
        ['Replication factor', 'How many copies of each partition exist. Here it is 3.'],
        ['min.insync.replicas', 'The smallest number of copies that must hold a write. If fewer are possible, the broker refuses the write.'],
        ['Idempotence', 'A producer setting that lets it retry a send without writing the record twice.'],
      ],
      tools: [
        { id: 'topic', title: 'Kafka tool: describe tracking.v1', relevant: true, text: 'kafka-topics --describe --topic tracking.v1\nPartitionCount: 6  ReplicationFactor: 3  min.insync.replicas=1\nPartition 2  Leader: 1  Replicas: 2,1,3  Isr: 1,3', says: 'The topic keeps 3 copies, but it accepts a write with only 1 in sync. The leader alone is enough.' },
        { id: 'count', title: 'Source table against the topic, 01:38 to 01:40', relevant: true, text: 'Rows of SCAN_EVENTS sent in the window: 4,210\nEvents on tracking.v1 in the window: 2,750', says: 'The table says 4,210 were sent and the topic holds 2,750. The 1,460 difference is what the broker lost.' },
        { id: 'xml', title: 'The producer in global.xml', relevant: true, text: 'producerAck="LEADER_ONLY"   (acks=1)\nno idempotence setting\ntopic note: min.insync.replicas 1 (cluster default)', says: 'The leader confirms alone. The producer setting and the topic setting both allow a single copy.' },
        { id: 'app', title: 'Runtime Manager: tracking-kafka-publisher', relevant: false, text: 'Publishes tonight: all confirmed\nErrors: 0\nWorker: CPU 14%, memory 42%', says: 'Mule saw a success for every publish. No error was raised, so nothing was retried. This is why the loss was silent.' },
        { id: 'net', title: 'Network and DNS', relevant: false, text: 'Latency to kafka-1, kafka-2, kafka-3: 1 ms\nPacket loss: 0%\nDNS lookups: ok', says: 'The network is fine. The events were not lost on the way.' },
        { id: 'readers', title: 'Consumer lag on tracking.v1', relevant: false, text: 'Consumers: 3 members\nLag: 0\nErrors: 0', says: 'The consumers read everything that is on the topic. The missing events never reached it.' },
      ],
      edit: {
        hints: [
          'Two settings let a single copy count as saved: one on the producer and one on the topic.',
          'The producer must wait for all in-sync copies and must retry safely. The topic must refuse a write when fewer than 2 copies are possible.',
          'producerAck ALL, idempotence true, and min.insync.replicas 2 written in the topic comment with its command.',
        ],
        template: `<kafka:producer-config name="Tracking_Producer">
  <kafka:producer-plaintext-connection producerAck="[[ack|LEADER_ONLY]]"[[opts|>]]
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
  </kafka:producer-plaintext-connection>
</kafka:producer-config>
[[cmt|<!-- producerAck: NONE is acks=0 (the default), LEADER_ONLY is acks=1, ALL is acks=all topic tracking.v1: 6 partitions, replication factor 3, min.insync.replicas 1 (cluster default) -->]]`,
        pass: {
          ack: 'ALL',
          opts: ' idempotence="true" deliveryTimeout="120" deliveryTimeoutTimeUnit="SECONDS">',
          cmt: '<!-- topic tracking.v1: replication factor 3, min.insync.replicas 2 kafka-configs --alter --entity-type topics --entity-name tracking.v1 --add-config min.insync.replicas=2 -->',
        },
        fields: {
          ack: { accept: (v) => /^all$/i.test(v), note: 'LEADER_ONLY lets the leader confirm alone. Use ALL so every in-sync copy must have the record.' },
          opts: { accept: (v) => /^idempotence\s*=\s*["']true["'](\s+\w+\s*=\s*["'][^"']*["'])*\s*>$/.test(v), note: 'Without idempotence a retried send can write a record twice. Add idempotence="true" and close the tag.' },
          cmt: { accept: (v) => /^<!--[\s\S]*min\.insync\.replicas[\s=:]*2\b[\s\S]*-->$/i.test(v), note: 'The topic still allows a write with one copy. Write min.insync.replicas 2 in the topic comment, with the command that sets it.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'tracking-publishFlow: scan BC-88120 published to tracking.v1-2, offset acknowledged by leader'],
          ['WARN', 'kafka-2: restarted, truncating tracking.v1-2 to the high watermark, records removed'],
        ],
      },
    },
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
    second: {
      title: 'Every publish now waits for two followers and the tracking API slows down',
      symptom: 'No events are lost now, but POST /tracking answers in 400 ms where it took 15 ms, and at peak the callers time out.',
      error: 'No error: POST /tracking p95 is 410 ms and callers time out at peak',
      log: [
        ['INFO', 'Tracking_Producer: acks all, 1 record a request, produce latency p95 118 ms (6 ms before)'],
        ['WARN', 'tracking-api: listener threads busy 30 of 30 at 600 events a second'],
        ['INFO', 'Kafka: 3 of 3 brokers in sync, 0 NotEnoughReplicas errors, 0 retries'],
      ],
      causes: [
        { label: 'A follower is out of sync, so the producer waits for it until the timeout.', ok: false },
        { label: 'min.insync.replicas 2 refuses writes while one broker is down.', ok: false },
        { label: 'Each publish is its own request and waits for followers in another zone, so one thread can do only about 8 a second.', ok: true },
        { label: 'Idempotence retries slow every send.', ok: false },
      ],
      fixWhere: 'src/main/mule/tracking-api.xml and src/main/mule/global.xml: the Kafka publish of the tracking flow and the Tracking_Producer connection',
      fix: [
        { label: 'Set producerAck back to LEADER_ONLY for the tracking events', ok: false, note: 'The speed comes back and so do the lost events when a broker fails.', log: [['WARN', 'Tracking_Producer: acks 1, latency p95 7 ms, events at risk again']] },
        { label: 'Scale tracking-api from 2 to 6 workers', ok: false, note: 'More threads wait on the same 118 ms and the cost goes up three times. The wait for each record is the problem, not the number of threads.', log: [['INFO', 'Scaling tracking-api to 6 workers']] },
        { label: 'Raise request.timeout.ms to 60 seconds so slow sends stop failing', ok: false, note: 'The sends are not failing, they are slow. A longer timeout lets each thread wait longer.' },
        { label: 'Group the events of a call into one Kafka Bulk Publish and set linger.ms to 5 with lz4 compression', ok: true, note: 'With acks all the cost is one round trip to the followers for every request. Fifty events in one request pay for that wait once, and linger.ms lets records from different threads share a batch.', log: [['INFO', 'Tracking_Producer: bulk publish, linger.ms 5, compression lz4']] },
      ],
      deployed: [['INFO', 'Tracking_Producer: bulk of 50 events acknowledged in 121 ms, POST /tracking p95 46 ms']],
      lesson: 'acks all is safe because the producer waits for the followers, and that wait is paid once for every request. After you raise the safety setting, measure the publish latency and send more records in each request.',
    },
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
    guide: {
      plain: {
        happened: 'Customers were billed twice. 18 shipments got two invoices.',
        why: 'A deploy or a scale makes the group rebalance. A record that was already invoiced but not yet committed goes to another replica, which invoices it again. Kafka can hand out a record more than once, and this app does not check.',
        goal: 'Find where a repeated record gets through, then change the flow so a shipment is invoiced once, even if Kafka hands it out twice.',
      },
      terms: [
        ['Rebalance', 'Kafka takes the partitions away from the members of a group and hands them out again.'],
        ['At least once delivery', 'Kafka may hand out a record more than once, but never less than once.'],
        ['Idempotent', 'Doing the same thing twice gives the same result as doing it once.'],
        ['Object store', 'A small store where the app remembers values. A persistent one survives a redeploy and is shared by all replicas.'],
        ['Idempotency-Key', 'A header that the billing API uses to recognise a call it has already seen.'],
      ],
      tools: [
        { id: 'invoices', title: 'Billing database: invoices per shipment', relevant: true, text: 'SELECT shipment_id, COUNT(*) FROM INVOICES GROUP BY shipment_id HAVING COUNT(*) > 1\nSH-551201  2\nSH-551207  2\nSH-551214  2\n18 rows', says: 'Eighteen shipments have two invoices. The same shipment was processed twice.' },
        { id: 'events', title: 'Runtime Manager: events of invoice-kafka-consumer', relevant: true, text: '01:31 Scaled from 2 to 4 replicas\n01:31 Group invoice-consumer rebalanced\n01:52 Rolling update, group rebalanced twice', says: 'Every duplicate comes right after a rebalance. A scale or a deploy moves partitions between replicas.' },
        { id: 'xml', title: 'The flow file invoice-consumer.xml', relevant: true, text: 'kafka:message-listener  ackMode="MANUAL"\nhttp:request POST /v1/invoices   (no headers)\nkafka:commit  after the invoice\nno check for a shipment seen before', says: 'The commit comes after the invoice, which is right. But a rebalance can take the partition between the two, and nothing stops the second invoice.' },
        { id: 'billing', title: 'Billing API: health', relevant: false, text: 'Requests a second: 12\nErrors: 0\nResponse time p95: 180 ms', says: 'The billing API works and answers well. It creates an invoice for every call it gets.' },
        { id: 'brokers', title: 'Kafka brokers', relevant: false, text: '3 of 3 brokers UP\nUnder replicated partitions: 0\nshipments.v1 retention: 7 days', says: 'The cluster is healthy. Kafka did what it promises: it gave the records again.' },
        { id: 'net', title: 'Network between the app and billing', relevant: false, text: 'Latency: 3 ms\nTimeouts: 0\nTLS: ok', says: 'The network is fine. The calls are not repeated by a retry on the wire.' },
      ],
      edit: {
        hints: [
          'A repeat is normal after a rebalance. The flow must remember which shipments it has handled, in a place all replicas share.',
          'Add a persistent object store, an idempotent check on the shipment id, an Idempotency-Key header on the call to billing, and a handler for the repeat that commits.',
          'Store invoiced-shipments with persistent true, validator on payload.shipmentId with that store, header Idempotency-Key from payload.shipmentId, and On Error Continue for MULE:DUPLICATE_MESSAGE with kafka:commit.',
        ],
        template: `[[store|]]

<flow name="invoice-consumerFlow">
  <kafka:message-listener config-ref="Shipments_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
[[validator|]]
  <ee:transform doc:name="Shipment to invoice"/>
  <http:request config-ref="Billing_API" method="POST" [[req|path="/v1/invoices"/>]]
  <kafka:commit config-ref="Shipments_Consumer"
      commitKey="#[vars.commitKey]"/>
[[handler|]]
</flow>`,
        pass: {
          store: '<os:object-store name="invoiced-shipments" persistent="true" entryTtl="14" entryTtlUnit="DAYS"/>',
          validator: '<idempotent-message-validator idExpression="#[payload.shipmentId]" objectStore="invoiced-shipments"/>',
          req: 'path="/v1/invoices"> <http:headers>#[{ \'Idempotency-Key\': payload.shipmentId }]</http:headers> </http:request>',
          handler: '<error-handler> <on-error-continue type="MULE:DUPLICATE_MESSAGE"> <logger level="INFO" message="#[\'skip repeated \' ++ payload.shipmentId]"/> <kafka:commit config-ref="Shipments_Consumer" commitKey="#[vars.commitKey]"/> </on-error-continue> </error-handler>',
        },
        fields: {
          store: { accept: (v) => /^(?=.*<os:object-store)(?=.*persistent\s*=\s*["']true["'])(?=.*name\s*=\s*["']invoiced-shipments["']).*\/>$/.test(v), note: 'The flow has no place to remember shipments. Add a persistent object store named invoiced-shipments, because an in-memory store is empty after a deploy.' },
          validator: { accept: (v) => /^(?=.*<idempotent-message-validator)(?=.*idExpression\s*=\s*["']#\[\s*payload\.shipmentId\s*\]["'])(?=.*objectStore\s*=\s*["']invoiced-shipments["']).*\/>$/.test(v), note: 'Nothing checks for a shipment seen before. Add an idempotent message validator on payload.shipmentId that uses the persistent store.' },
          req: { accept: (v) => /^path\s*=\s*["']\/v1\/invoices["']\s*>\s*<http:headers>.*Idempotency-Key.*shipmentId.*<\/http:headers>\s*<\/http:request>$/.test(v), note: 'The call to billing has no Idempotency-Key, so billing cannot recognise a repeat. Add the header with the shipment id.' },
          handler: { accept: (v) => /^<error-handler>[\s\S]*<on-error-continue[^>]*MULE:DUPLICATE_MESSAGE[\s\S]*<kafka:commit[\s\S]*<\/error-handler>$/.test(v), note: 'A shipment seen before raises MULE:DUPLICATE_MESSAGE. Catch it with an On Error Continue and commit, so the partition moves on.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'invoice-consumerFlow: shipment SH-551201 invoiced as INV-90412 (already invoiced by replica-0)'],
          ['WARN', 'Billing: two invoices for one shipment after the rebalance'],
        ],
      },
    },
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
    second: {
      title: 'The duplicate check forgets a shipment after an hour',
      symptom: 'Deploys no longer bill twice. But after ops moved the group offsets back to repair a gap, 380 shipments were invoiced a second time.',
      error: 'No error: 380 shipments invoiced twice after the group offsets were reset to yesterday 18:00',
      log: [
        ['WARN', 'invoice-consumerFlow: offsets reset by ops, replaying 2,300 records from 31 hours ago'],
        ['INFO', 'Object store Invoice_Keys: shared by 2 workers, entry for SH-{n} not found, entries expire after 1 hour'],
        ['INFO', 'Billing_API: Idempotency-Key kept 24 hours, key of SH-{n} not known, invoice created a second time'],
      ],
      causes: [
        { label: 'The commit still fails on a rebalance, so the invoice is posted twice.', ok: false },
        { label: 'The duplicate check keeps a shipment for 1 hour only, so a replay of older records finds no entry.', ok: true },
        { label: 'Billing ignores the Idempotency-Key header.', ok: false },
        { label: 'The store is not shared between the two workers.', ok: false },
      ],
      fixWhere: 'src/main/mule/invoice-consumer.xml: the entryTtl of the persistent object store used by the duplicate check',
      fix: [
        { label: 'Set entryTtl of the persistent store to 8 days, longer than the 7 day retention of the topic', ok: true, note: 'Any record Kafka can still hand out is now found in the store, so a replay of older records is skipped before billing is called. Billing keeps its own keys for 24 hours, which is too short to be the only guard.', log: [['INFO', 'Invoice_Keys: entryTtl 8 days']] },
        { label: 'Keep every key for ever with no expiry', ok: false, note: 'The store grows with every shipment and never shrinks, so every check gets slower and the storage cost has no end.' },
        { label: 'Send a new Idempotency-Key with every call to billing', ok: false, note: 'A key that changes on every call is never recognised, so billing creates an invoice every time.', log: [['WARN', 'Billing_API: 2,300 invoices created']] },
        { label: 'Tell ops never to reset offsets again', ok: false, note: 'The gap had to be repaired and the next outage will need the same. Messages can be handed out again at any time, so the flow has to cope.' },
      ],
      deployed: [['INFO', 'invoice-consumerFlow: replay of 2,300 records, 2,300 found in Invoice_Keys, 0 invoices created twice']],
      lesson: 'The check removed duplicates from deploys, and it only remembers what its time limit allows. Make the time limit of any duplicate check longer than the longest period the source can hand out the same message again.',
    },
    runbook: {
      quick: 'Credit the duplicate invoices and avoid deploys and scaling until the fix is in.',
      permanent: 'Make the consumer idempotent on the business key: an idempotent message validator with a persistent object store shared by all replicas, an On Error Continue for MULE:DUPLICATE_MESSAGE that commits, and an Idempotency-Key on the call to billing.',
      where: ['src/main/mule/invoice-consumer.xml: the validator and the error handler of invoice-consumerFlow', 'A persistent object store invoiced-shipments with a TTL longer than the topic retention you replay from'],
      prevent: ['A unique key on INVOICES.shipment_id in the billing database', 'Test every consumer by replaying a partition from an older offset before go-live'],
    },
  },

  {
    id: 'kafka-tls-truststore-expired-ca',
    title: 'Brokers get a new certificate and the consumer cannot connect',
    severity: 'P1',
    error: 'javax.net.ssl.SSLHandshakeException: PKIX path building failed: sun.security.provider.certpath.SunCertPathBuilderException: unable to find valid certification path to requested target',
    symptom: 'rates-kafka-consumer stopped reading at 03:05. It logs the same handshake error every 30 seconds and the rate cards in the pricing database are 4 hours old.',
    story:
      'Bayline Carriers publishes rate cards to rates.v1 over TLS. rates-kafka-consumer trusts a truststore-2024.jks that was packaged into the application. At 03:00 the Kafka team renewed the broker certificates, which are now signed by carrier-root-ca-2025. The old root is not in the truststore, so every connection to the brokers fails the handshake. Lag on rates.v1 is 4,800 and growing.',
    app: 'rates-kafka-consumer',
    flow: {
      name: 'rates-consumerFlow',
      steps: [
        ['src', 'Kafka Message listener', 'rates.v1 over TLS, truststore-2024.jks'],
        ['map', 'Transform Message', 'rate card to PRICING row'],
        ['db', 'Database Upsert', 'PRICING'],
        ['commit', 'Kafka Commit', 'after the upsert'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Kafka Message listener', 'rates.v1 over TLS, truststore path from a property, old and new roots'],
        ['map', 'Transform Message', 'rate card to PRICING row'],
        ['db', 'Database Upsert', 'PRICING'],
        ['commit', 'Kafka Commit', 'after the upsert'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'lag', label: 'Consumer lag on rates.v1', start: 4800, broken: 600, patched: -1500, fixed: -1800 },
      { id: 'handshakes', label: 'Failed TLS handshakes tonight', start: 480, broken: 30, patched: 0, fixed: 0 },
      { id: 'stale', label: 'Rate cards older than 1 hour', start: 640, broken: 40, patched: -120, fixed: -150 },
    ],
    logs: {
      start: [
        ['ERROR', '[Consumer clientId=rates-kafka-consumer-0, groupId=rates-consumer] Connection to node -1 (kafka-1.example.com/10.20.4.11:9093) failed authentication due to: SSL handshake failed'],
        ['ERROR', 'rates-kafka-consumer: javax.net.ssl.SSLHandshakeException: PKIX path building failed: unable to find valid certification path to requested target'],
      ],
      broken: [
        ['WARN', '[groupId=rates-consumer] Bootstrap broker kafka-1.example.com:9093 (id: -1 rack: null) disconnected'],
        ['ERROR', 'rates-kafka-consumer: SSLHandshakeException: PKIX path building failed, retrying in 30 s'],
        ['WARN', 'rates-consumerFlow: no poll for 4 h 12 min'],
      ],
      patched: [['INFO', 'rates-consumerFlow: rate card RC-{n} written to PRICING, offset committed']],
      fixed: [['INFO', 'rates-consumerFlow: rate card RC-{n} written to PRICING, offset committed (broker certificate signed by carrier-root-ca-2025)']],
    },
    evidence: [
      { title: 'openssl s_client -connect kafka-1.example.com:9093 (issuer of the broker certificate)', text: 'subject=CN = kafka-1.example.com\nissuer=CN = Carrier Root CA 2025\nnotBefore=Nov 18 03:00:00 2026 GMT  notAfter=Nov 18 03:00:00 2027 GMT\nVerify return code: 0 (ok) with the 2025 root' },
      { title: 'keytool -list -keystore truststore-2024.jks', text: 'Keystore type: JKS\nYour keystore contains 1 entry\n\ncarrier-root-ca-2024, Nov 20, 2024, trustedCertEntry\nCertificate fingerprint (SHA-256): 4B:19:...' },
      { title: 'The connection in global.xml', text: TLS_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'The consumer of rate cards cannot connect to Kafka any more. It logs the same handshake error every 30 seconds, and the rates are 4 hours old.',
        why: 'The Kafka team renewed the broker certificates. They are signed by a new root authority, and the app trusts only the old one, which sits in a file packed inside the app.',
        goal: 'Find which certificate the app does not trust, then move the trust file out of the build and keep both roots in it.',
      },
      terms: [
        ['Truststore', 'A file that lists the root authorities the app trusts. A broker certificate must lead back to one of them.'],
        ['Root CA', 'The authority at the top of a chain of certificates.'],
        ['Handshake', 'The first exchange when two sides set up a secure connection.'],
        ['PKIX path building', 'The check that builds a chain from the broker certificate up to a trusted root. It fails when no root matches.'],
        ['Property', 'A named value kept in a config file for each environment, so it can change without a new build.'],
      ],
      tools: [
        { id: 'cert', title: 'Check the broker certificate with openssl', relevant: true, text: 'openssl s_client -connect kafka-1.example.com:9093\nissuer=CN = Carrier Root CA 2025\nnotBefore=Nov 18 03:00:00 2026 GMT\nVerify return code: 0 (ok) with the 2025 root', says: 'The broker certificate is valid and signed by the 2025 root. The brokers are fine.' },
        { id: 'trust', title: 'List the truststore with keytool', relevant: true, text: 'keytool -list -keystore truststore-2024.jks\n1 entry: carrier-root-ca-2024, trustedCertEntry', says: 'The truststore holds only the 2024 root. The 2025 root is missing, so the chain cannot be built.' },
        { id: 'xml', title: 'The connection in global.xml', relevant: true, text: 'tls:trust-store path="truststore-2024.jks" type="jks"\nthe file is packaged in src/main/resources', says: 'The path is fixed in the XML and the file is inside the build. Changing a root means a new build.' },
        { id: 'net', title: 'Network: can the app reach the brokers?', relevant: false, text: 'kafka-1.example.com:9093   open, 2 ms\nPacket loss: 0%\nDNS: 10.20.4.11', says: 'The port answers. The failure comes after the connection opens, at the certificate check.' },
        { id: 'pass', title: 'Truststore password', relevant: false, text: 'Secure property kafka.truststore.password: set\nThe truststore opened without an error', says: 'The password works and the file opens. This is not an access problem.' },
        { id: 'brokers', title: 'Kafka brokers: health', relevant: false, text: '3 of 3 brokers UP\nListener 9093 (SSL) active\nUnder replicated partitions: 0', says: 'The cluster is healthy. The brokers run, only the trust is missing.' },
      ],
      edit: {
        hints: [
          'The app trusts only the roots in its truststore file, and the file name is written into the XML.',
          'Read the path from a property, and keep the old and the new root in that file. Leave the certificate checks on.',
          'path is ${kafka.truststore.path}, and the comment names that property and both roots, carrier-root-ca-2024 and carrier-root-ca-2025.',
        ],
        template: `<kafka:consumer-config name="Rates_Consumer">
  <kafka:consumer-ssl-connection groupId="\${kafka.groupId}">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="rates.v1"/>
    </kafka:topic-patterns>
    <tls:context>
      <tls:trust-store path="[[path|truststore-2024.jks]]"
          password="\${secure::kafka.truststore.password}" type="jks"/>
    </tls:context>
  </kafka:consumer-ssl-connection>
</kafka:consumer-config>
[[note|<!-- truststore-2024.jks is packaged in src/main/resources and holds one entry: carrier-root-ca-2024 -->]]`,
        pass: {
          path: '${kafka.truststore.path}',
          note: '<!-- config.yaml: kafka.truststore.path: "/opt/mule/certs/kafka-trust.jks" the file holds carrier-root-ca-2024 and carrier-root-ca-2025 -->',
        },
        fields: {
          path: { accept: (v) => /^\$\{\s*kafka\.truststore\.path\s*\}$/.test(v), note: 'The file name is fixed in the XML. Read the path from the property kafka.truststore.path, so a new file needs no build.' },
          note: { accept: (v) => /^<!--[\s\S]*kafka\.truststore\.path[\s\S]*-->$/.test(v) && /2024/.test(v) && /2025/.test(v), note: 'Say where the file is and which roots it holds: the config.yaml property and both roots, 2024 and 2025.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'rates-kafka-consumer: SSLHandshakeException: PKIX path building failed, retrying in 30 s'],
          ['WARN', 'rates-consumerFlow: no poll for 4 h 20 min'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Import carrier-root-ca-2025 into truststore-2024.jks with keytool and redeploy the same build', ok: true, note: 'The consumer now trusts the new root, connects, and drains the lag. The truststore is still a file packaged in the application, so the next root change needs the same rebuild at 3 in the morning.', log: [['INFO', 'keytool: carrier-root-ca-2025 added to truststore-2024.jks'], ['INFO', 'Application redeployed'], ['INFO', '[groupId=rates-consumer] Successfully joined group, assigned rates.v1-0..2']] },
        { label: 'Restart rates-kafka-consumer', ok: false, note: 'A restart reads the same truststore. The handshake fails again on the first connection.', log: [['INFO', 'Application restarted'], ['ERROR', 'rates-kafka-consumer: SSLHandshakeException: PKIX path building failed']] },
        { label: 'Switch the connection to the plain listener on port 9092', ok: false, note: 'The brokers closed the plain listener a year ago, and sending rate cards without TLS would break the security rules anyway.' },
        { label: 'Ask the Kafka team to put the old certificates back', ok: false, note: 'The old certificates have expired, which is why they were renewed. Clients would fail on the expired date instead.' },
      ],
      relapse: 12,
      back: [['WARN', 'Kafka team: intermediate certificate carrier-issuing-ca-02 rotated'], ['ERROR', 'rates-kafka-consumer: SSLHandshakeException: PKIX path building failed'], ['WARN', 'The handshake fails again: the truststore is a file inside the build and nobody planned its next change.']],
    },
    permanent: {
      file: 'src/main/mule/global.xml and config.yaml',
      where: 'Anypoint Studio: the TLS context of the Rates_Consumer connection, and the truststore file in each environment',
      lang: 'xml',
      before: TLS_BEFORE,
      options: [
        {
          label: 'Read the truststore path from a property, and keep the old and the new root in that file',
          ok: true,
          note: 'The truststore is configuration, not code. A new root is a file change plus a restart, with no build. While both roots are in the file, the consumer connects before and after the renewal, so the date of the broker change no longer matters. Certificate and hostname checks stay on.',
          after: `<kafka:consumer-config name="Rates_Consumer">
  <kafka:consumer-ssl-connection groupId="\${kafka.groupId}">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="rates.v1"/>
    </kafka:topic-patterns>
    <tls:context>
      <tls:trust-store path="\${kafka.truststore.path}"
          password="\${secure::kafka.truststore.password}" type="jks"/>
    </tls:context>
  </kafka:consumer-ssl-connection>
</kafka:consumer-config>
<!-- config.yaml: kafka.truststore.path: "/opt/mule/certs/kafka-trust.jks"
     the file holds carrier-root-ca-2024 and carrier-root-ca-2025 -->`,
        },
        {
          label: 'Set insecure="true" on the trust store so any certificate is accepted',
          ok: false,
          note: 'The handshake passes because nothing is checked. Anyone who can reach the network can pose as a broker and read or change the rate cards. This is the one change security review will reject.',
          after: `<kafka:consumer-config name="Rates_Consumer">
  <kafka:consumer-ssl-connection groupId="\${kafka.groupId}">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="rates.v1"/>
    </kafka:topic-patterns>
    <tls:context>
      <tls:trust-store path="truststore-2024.jks"
          password="\${secure::kafka.truststore.password}" type="jks"
          insecure="true"/>
    </tls:context>
  </kafka:consumer-ssl-connection>
</kafka:consumer-config>`,
        },
        {
          label: 'Replace the client key store with a new one signed by the 2025 root',
          ok: false,
          note: 'The key store is the identity the consumer shows to the broker. The error is that the consumer does not trust the identity of the broker, which is the trust store. A new client certificate changes nothing here.',
          after: `<kafka:consumer-config name="Rates_Consumer">
  <kafka:consumer-ssl-connection groupId="\${kafka.groupId}">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="rates.v1"/>
    </kafka:topic-patterns>
    <tls:context>
      <tls:trust-store path="truststore-2024.jks"
          password="\${secure::kafka.truststore.password}" type="jks"/>
      <tls:key-store path="client-2025.jks" alias="rates-consumer"
          keyPassword="\${secure::kafka.key.password}"
          password="\${secure::kafka.keystore.password}" type="jks"/>
    </tls:context>
  </kafka:consumer-ssl-connection>
</kafka:consumer-config>`,
        },
        {
          label: 'Turn off the hostname check (ssl.endpoint.identification.algorithm empty)',
          ok: false,
          note: 'The handshake failed at path building, before any hostname is compared. The chain still ends at a root the truststore does not hold, so it fails the same way. It also removes a protection for nothing.',
          after: `<kafka:consumer-config name="Rates_Consumer">
  <kafka:consumer-ssl-connection groupId="\${kafka.groupId}">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="rates.v1"/>
    </kafka:topic-patterns>
    <kafka:consumer-properties>
      <kafka:consumer-property key="ssl.endpoint.identification.algorithm" value=""/>
    </kafka:consumer-properties>
    <tls:context>
      <tls:trust-store path="truststore-2024.jks"
          password="\${secure::kafka.truststore.password}" type="jks"/>
    </tls:context>
  </kafka:consumer-ssl-connection>
</kafka:consumer-config>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Kafka team: broker certificates rotated again, now signed by carrier-root-ca-2026'],
      ['INFO', 'rates-kafka-consumer: truststore kafka-trust.jks replaced with 2025 and 2026 roots, application restarted, no build'],
      ['INFO', 'rates-consumerFlow: connected to kafka-1.example.com:9093, rate card RC-{n} written, 0 handshake errors'],
    ],
    cause: 'A TLS client only trusts the roots in its truststore. The brokers moved to a certificate signed by a new root, and the truststore packaged in the application held only the old one, so the chain could not be built. The truststore was part of the build, with no owner and no date for its next change.',
    second: {
      title: 'The new certificate names the brokers differently',
      symptom: 'The rates consumer trusts the new root now, but it still cannot connect. The handshake fails on a name check.',
      error: 'javax.net.ssl.SSLHandshakeException: No subject alternative DNS name matching kafka-1.example.com found.',
      log: [
        ['INFO', 'Rates_Consumer: truststore loaded, 2 entries (carrier-root-ca-2024, carrier-root-ca-2025)'],
        ['INFO', 'Rates_Consumer: certificate chain to carrier-root-ca-2025 built'],
        ['DEBUG', 'server certificate names: kafka-1.brokers.example.com, kafka-2.brokers.example.com, kafka-3.brokers.example.com'],
        ['ERROR', 'javax.net.ssl.SSLHandshakeException: No subject alternative DNS name matching kafka-1.example.com found'],
      ],
      causes: [
        { label: 'The certificate was issued for the new broker names (kafka-N.brokers.example.com) and the bootstrap property still lists the old names.', ok: true },
        { label: 'The truststore still lacks the new root.', ok: false },
        { label: 'The truststore password is wrong.', ok: false },
        { label: 'The client key store has expired, so the broker refuses the client.', ok: false },
      ],
      fixWhere: 'config-prod.yaml: the kafka.bootstrap property used by the Rates_Consumer connection',
      fix: [
        { label: 'Set ssl.endpoint.identification.algorithm to empty so the names are not checked', ok: false, note: 'It turns off the check that proves the client talks to the real brokers. Anyone with a certificate from the same root could answer.', log: [['WARN', 'Rates_Consumer: host name check off']] },
        { label: 'Use the broker IP addresses in kafka.bootstrap', ok: false, note: 'The certificate lists names, not addresses, so the name check fails the same way.', log: [['ERROR', 'javax.net.ssl.SSLHandshakeException: No subject alternative names matching IP address found']] },
        { label: 'Change kafka.bootstrap in config-prod.yaml to the three kafka-N.brokers.example.com names', ok: true, note: 'The names the client connects to now match the names in the certificate, and the check stays on. Only the property changes, the truststore and the flow stay as they are.', log: [['INFO', 'Rates_Consumer: kafka.bootstrap kafka-1, kafka-2, kafka-3 .brokers.example.com']] },
        { label: 'Add kafka-1.example.com to the truststore', ok: false, note: 'The truststore holds roots, not names. The name check compares the name used to connect with the names in the server certificate.' },
      ],
      deployed: [['INFO', 'Rates_Consumer: connected to kafka-1.brokers.example.com:9093 over TLS, partitions assigned']],
      lesson: 'The first fix made the chain trusted, and only then did the next check run: the name in the certificate against the name in the property. After a certificate change, check the trust and the names together.',
    },
    runbook: {
      quick: 'Add the new root to the truststore (keytool -importcert), redeploy, and let the consumer drain the lag. Never set insecure="true" to get past it.',
      permanent: 'Keep the truststore outside the build: its path is a property per environment, the file holds the old and the new root while a renewal is planned, and the TLS context keeps certificate and hostname checks on.',
      where: ['src/main/mule/global.xml: the tls:trust-store of the Rates_Consumer connection', 'config.yaml: kafka.truststore.path per environment, and the truststore file that goes with it'],
      prevent: ['The Kafka team announces a certificate change two weeks ahead and publishes the new root', 'Alert on certificate expiry of the brokers and of every truststore entry, 30 days before'],
    },
  },

  {
    id: 'kafka-record-too-large',
    title: 'A large manifest is rejected as too big for the topic',
    severity: 'P2',
    error: 'org.apache.kafka.common.errors.RecordTooLargeException: The message is 2412331 bytes when serialized which is larger than 1048576, which is the value of the max.request.size configuration.',
    symptom: 'Most manifests are published, but the big ones fail with a 500 and never reach manifests.v1. Carriers keep sending them again.',
    story:
      'Bayline Carriers sends a shipping manifest to manifest-publisher, which publishes the full manifest JSON as one record to manifests.v1. Normal manifests are 40 to 200 KB. Since the holiday peak some are 2 to 9 MB because they list every parcel of a truck. Those fail on the producer side. 140 manifests were rejected tonight and the carriers resend them, which fails again.',
    app: 'manifest-publisher',
    flow: {
      name: 'manifest-publishFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /manifests/{manifestId}'],
        ['map', 'Transform Message', 'manifest to event'],
        ['pub', 'Kafka Publish', 'manifests.v1, the whole manifest in one record'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to the caller'],
      after: [
        ['src', 'HTTP Listener', 'POST /manifests/{manifestId}'],
        ['store', 'HTTP Request', 'PUT the manifest file to the Blob store'],
        ['map', 'Transform Message', 'small event: id, blob path, parcel count, checksum'],
        ['pub', 'Kafka Publish', 'manifests.v1, a record of about 1 KB'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'rejected', label: 'Manifests rejected tonight', start: 140, broken: 8, patched: 0, fixed: 0 },
      { id: 'resent', label: 'Manifests the carriers sent again', start: 95, broken: 6, patched: -20, fixed: -30 },
      { id: 'big', label: 'Manifests in the Blob store, not yet announced', start: 0, broken: 0, patched: 0, fixed: 0, retest: 4 },
    ],
    logs: {
      start: [
        ['ERROR', 'manifest-publishFlow: KAFKA:CONNECTIVITY RecordTooLargeException: The message is 2412331 bytes, larger than max.request.size 1048576'],
        ['WARN', 'manifest-publishFlow: manifest MF-{n} returned 500 to carrier'],
      ],
      broken: [
        ['INFO', 'manifest-publishFlow: manifest MF-{n} 118 KB published to manifests.v1-2'],
        ['ERROR', 'manifest-publishFlow: RecordTooLargeException for manifest MF-{n}, 3.4 MB'],
        ['WARN', 'manifest-publishFlow: manifest MF-{n} sent again by the carrier, 3.4 MB'],
      ],
      patched: [['INFO', 'manifest-publishFlow: manifest MF-{n} 2.1 MB compressed to 310 KB, published to manifests.v1-2']],
      fixed: [['INFO', 'manifest-publishFlow: manifest MF-{n} stored in the Blob store, 1 KB reference published to manifests.v1-2']],
    },
    evidence: [
      { title: 'Manifest sizes in the last 24 hours (Anypoint Monitoring)', text: 'under 1 MB     1,812\n1 to 4 MB        118\n4 to 9 MB         22\nlargest        8.9 MB' },
      { title: 'kafka-configs --describe --entity-type topics --entity-name manifests.v1', text: 'max.message.bytes=1048588 (default)\nThe broker setting message.max.bytes is also 1048588.' },
      { title: 'The flow in manifest-publisher.xml', text: LARGE_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'Big shipping manifests are rejected and never reach Kafka. The carriers keep sending them again, and they fail again.',
        why: 'The whole manifest goes into one Kafka record, and Kafka allows about 1 MB for one record. Peak manifests are 2 to 9 MB.',
        goal: 'Find the size limit, then change the flow so the file goes to blob storage and Kafka gets a small record that points to it.',
      },
      terms: [
        ['Record', 'One message on a Kafka topic.'],
        ['max.request.size', 'The producer limit for one request. It is 1 MB by default.'],
        ['Blob store', 'Storage built for files. You write a file and read it back by its path.'],
        ['Checksum', 'A short code calculated from a file. If the file changes, the code changes, so a reader can check the file.'],
        ['Compression', 'Making data smaller before it is sent. It helps only up to a point.'],
      ],
      tools: [
        { id: 'sizes', title: 'Anypoint Monitoring: manifest sizes, last 24 hours', relevant: true, text: 'under 1 MB   1,812\n1 to 4 MB      118\n4 to 9 MB       22\nlargest        8.9 MB', says: 'Most manifests are small, but 140 are over the limit. The big ones are the ones that fail.' },
        { id: 'topic', title: 'Kafka tool: settings of manifests.v1', relevant: true, text: 'kafka-configs --describe --entity-type topics --entity-name manifests.v1\nmax.message.bytes=1048588 (default)\nbroker message.max.bytes=1048588', says: 'Kafka accepts about 1 MB for a record. The limit is on the broker as well, not only in the app.' },
        { id: 'xml', title: 'The flow in manifest-publisher.xml', relevant: true, text: 'kafka:publish topic="manifests.v1" key=vars.manifestId\nthe whole manifest is the payload\nManifest_Producer: defaults, max.request.size 1048576', says: 'The flow publishes the full manifest as the record. There is no step that stores the file.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'CPU 18%, memory 44%\nRestarts: 0\nStatus: Running', says: 'The worker is healthy. The error is a size limit, not a crash.' },
        { id: 'brokers', title: 'Kafka brokers: health', relevant: false, text: '3 of 3 brokers UP\nDisk use: 38%\nUnder replicated partitions: 0', says: 'The cluster is healthy and has space. The brokers refuse only the size.' },
        { id: 'blob', title: 'Blob store: space and access', relevant: false, text: 'Container manifests: 41 GB used of 5 TB\nWrite errors: 0\nAccess key: valid', says: 'The Blob store has room and works. It is the right place for big files.' },
      ],
      edit: {
        hints: [
          'Kafka is built for many small records. A file of several megabytes does not belong in a record.',
          'Write the file to the Blob store first, then publish a small event that points to it.',
          'Three additions: a variable blobPath, a PUT to Blob_API on that path, and a small event with the manifest id, the blob path, the parcel count and sha256.',
        ],
        template: `<flow name="manifest-publishFlow">
  <http:listener config-ref="Api_Listener" path="/manifests/{manifestId}"/>
  <set-variable variableName="manifestId"
      value="#[attributes.uriParams.manifestId]"/>
[[var|]]
  [[store|]]
  [[event|<ee:transform doc:name="Manifest to event"/>]]
  <kafka:publish config-ref="Manifest_Producer" topic="manifests.v1"
      key="#[vars.manifestId]"/>
</flow>
[[cmt|<!-- Manifest_Producer uses the defaults: max.request.size 1048576. The broker limit message.max.bytes is 1048588. -->]]`,
        pass: {
          var: '<set-variable variableName="blobPath" value="#[\'manifests/\' ++ now() as String {format: \'yyyy/MM/dd\'} ++ \'/\' ++ vars.manifestId ++ \'.json\']"/>',
          store: '<http:request config-ref="Blob_API" method="PUT" path="#[vars.blobPath]"> <http:headers>#[{ \'x-ms-blob-type\': \'BlockBlob\' }]</http:headers> </http:request>',
          event: '<ee:transform doc:name="Small event"> <ee:message> <ee:set-payload><![CDATA[%dw 2.0 output application/json --- { manifestId: vars.manifestId, blobPath: vars.blobPath, parcels: sizeOf(payload.parcels default []), sha256: payload.sha256 }]]></ee:set-payload> </ee:message> </ee:transform>',
          cmt: ' ',
        },
        fields: {
          var: { accept: (v) => /^(?=.*<set-variable)(?=.*variableName\s*=\s*["']blobPath["'])(?=.*vars\.manifestId).*\/>$/.test(v), note: 'The flow needs a path for the file in the Blob store. Save it in a variable called blobPath, built from the manifest id.' },
          store: { accept: (v) => /^(?=.*<http:request)(?=.*Blob_API)(?=.*method\s*=\s*["']PUT["'])(?=.*vars\.blobPath).*(<\/http:request>|\/>)$/.test(v), note: 'The file is never written to storage. Add a PUT to Blob_API on the blob path before the event is published.' },
          event: { accept: (v) => /^<ee:transform[\s\S]*blobPath[\s\S]*(sha256|checksum)[\s\S]*<\/ee:transform>$/i.test(v), note: 'The record still carries the whole manifest. Build a small event with the manifest id, the blob path, the parcel count and a checksum.' },
          cmt: { accept: (v) => v === '', note: 'The old comment lists the default size limits, and they no longer matter once the record is small. Remove it.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'manifest-publishFlow: KAFKA:CONNECTIVITY RecordTooLargeException: The message is 2412331 bytes, larger than max.request.size 1048576'],
          ['WARN', 'manifest-publishFlow: manifest MF-90412 returned 500 to carrier'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Turn on gzip compression in the producer (compressionType) and redeploy', ok: true, note: 'The JSON manifests compress to about 15 percent of their size, so the 2 to 3 MB ones fit under 1 MB and publish. The limit applies to the compressed batch. A manifest that is 9 MB, or one that does not compress well, still fails.', log: [['INFO', 'Manifest_Producer: compressionType GZIP'], ['INFO', 'Application redeployed']] },
        { label: 'Restart manifest-publisher', ok: false, note: 'A restart sends the same 2.4 MB record against the same 1 MB limit.', log: [['INFO', 'Application restarted'], ['ERROR', 'manifest-publishFlow: RecordTooLargeException for manifest MF-{n}']] },
        { label: 'Ask the carriers to stop sending manifests above 1 MB', ok: false, note: 'The carriers cannot cut a truck load into smaller manifests, and the business needs every parcel listed.' },
      ],
      relapse: 9,
      back: [['ERROR', 'manifest-publishFlow: RecordTooLargeException for manifest MF-{n}, 8.9 MB, 1.4 MB after compression'], ['WARN', 'Big manifests fail again: compression moved the limit, it did not remove it.']],
    },
    permanent: {
      file: 'src/main/mule/manifest-publisher.xml',
      where: 'Anypoint Studio: manifest-publishFlow, a store step before the Kafka Publish',
      lang: 'xml',
      before: LARGE_BEFORE,
      options: [
        {
          label: 'Store the manifest in the Blob store and publish a small event that points to it',
          ok: true,
          note: 'Kafka is built for many small records, so the payload goes to storage built for files and the record carries the path, the parcel count and a checksum. The record is about 1 KB whatever the manifest size. The file is written first, so a published reference always points to a file that exists. The consumer reads the file by path and checks the checksum.',
          after: `<flow name="manifest-publishFlow">
  <http:listener config-ref="Api_Listener" path="/manifests/{manifestId}"/>
  <set-variable variableName="manifestId"
      value="#[attributes.uriParams.manifestId]"/>
  <set-variable variableName="blobPath"
      value="#['manifests/' ++ now() as String {format: 'yyyy/MM/dd'}
              ++ '/' ++ vars.manifestId ++ '.json']"/>
  <http:request config-ref="Blob_API" method="PUT" path="#[vars.blobPath]">
    <http:headers>#[{ 'x-ms-blob-type': 'BlockBlob' }]</http:headers>
  </http:request>
  <ee:transform doc:name="Small event">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
{
  manifestId: vars.manifestId,
  blobPath: vars.blobPath,
  parcels: sizeOf(payload.parcels default []),
  sha256: payload.sha256
}]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <kafka:publish config-ref="Manifest_Producer" topic="manifests.v1"
      key="#[vars.manifestId]"/>
</flow>`,
        },
        {
          label: 'Raise max.request.size on the producer to 10 MB',
          ok: false,
          note: 'The producer now sends the record, and the broker rejects it, because message.max.bytes is still about 1 MB. Raising the broker, topic and every consumer fetch size as well makes every partition read and replicate multi megabyte records, which slows the whole cluster.',
          after: `<flow name="manifest-publishFlow">
  <http:listener config-ref="Api_Listener" path="/manifests/{manifestId}"/>
  <set-variable variableName="manifestId"
      value="#[attributes.uriParams.manifestId]"/>
  <ee:transform doc:name="Manifest to event"/>
  <kafka:publish config-ref="Manifest_Producer" topic="manifests.v1"
      key="#[vars.manifestId]"/>
</flow>
<!-- global.xml, Manifest_Producer:
<kafka:producer-plaintext-connection maximumRequestSize="10485760"> -->`,
        },
        {
          label: 'Cut the manifest into pieces of 500 parcels and publish each piece as a record',
          ok: false,
          note: 'Every record is under the limit, but nothing tells a consumer how many pieces to expect. If the publish fails after piece 3 of 6, the consumer holds half a manifest and cannot tell. It needs a piece number, a total and a reassembly store, which is more machinery than a file reference.',
          after: `<flow name="manifest-publishFlow">
  <http:listener config-ref="Api_Listener" path="/manifests/{manifestId}"/>
  <set-variable variableName="manifestId"
      value="#[attributes.uriParams.manifestId]"/>
  <foreach collection="#[payload.parcels as Array groupBy (item, index) -> floor(index / 500) pluck $]">
    <kafka:publish config-ref="Manifest_Producer" topic="manifests.v1"
        key="#[vars.manifestId]"/>
  </foreach>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'manifest-publishFlow: manifest MF-{n} 8.9 MB written to the Blob store'],
      ['INFO', 'manifest-publishFlow: reference of 1.1 KB published to manifests.v1-4, no size error'],
      ['INFO', 'manifest-consumerFlow: manifest MF-{n} read from the Blob store, checksum matches'],
    ],
    cause: 'The producer limits one request to max.request.size, 1 MB by default, and the broker limits one message to message.max.bytes. The flow published the whole manifest as one record, which was fine while manifests were small. Peak manifests are several megabytes and are refused before they leave the producer. Compression only moves the limit.',
    second: {
      title: 'Several large manifests at once fill the worker memory',
      symptom: 'The big manifests are accepted now, but at the evening peak the worker restarts. It happens when several carriers upload at the same time.',
      error: 'java.lang.OutOfMemoryError: Java heap space in manifest-publishFlow',
      log: [
        ['INFO', 'manifest-publishFlow: MF-{n} received, 38 MB, 7 uploads at once'],
        ['INFO', 'manifest-publishFlow: MF-{n} stored in the Blob store (201), record of 1 KB published'],
        ['WARN', 'Heap used 93% after a full GC on a 0.2 vCore worker'],
        ['ERROR', 'java.lang.OutOfMemoryError: Java heap space in manifest-publishFlow'],
      ],
      causes: [
        { label: 'The Kafka record is too large again.', ok: false },
        { label: 'The Blob store refuses the upload and the flow keeps the data.', ok: false },
        { label: 'The whole manifest of each upload is held in memory while it is read and sent to the Blob store, and 7 at once do not fit in the heap.', ok: true },
        { label: 'The producer buffer (buffer.memory) is full.', ok: false },
      ],
      fixWhere: 'src/main/mule/manifest-publisher.xml: the HTTP Listener and the HTTP Request that writes to the Blob store',
      fix: [
        { label: 'Raise max.request.size back to 50 MB', ok: false, note: 'The records are 1 KB, so that limit is not involved. The memory is used before the publish.', log: [['INFO', 'Manifest_Producer: max.request.size 52428800']] },
        { label: 'Use a repeatable file store stream (inMemorySize 512 KB) on the listener and the Blob PUT, send the body as a stream, and read the parcel count and checksum from the headers', ok: true, note: 'The body goes to the Blob store from a temporary file and is never held whole in the heap, so 7 uploads need a few MB, not 270 MB.', log: [['INFO', 'manifest-publishFlow: repeatable-file-store-stream, 7 uploads at once, heap 41%']] },
        { label: 'Move the app to a 1 vCore worker', ok: false, note: 'The heap grows five times and costs five times as much. Each manifest is still held whole, so a bigger peak fills it again.', log: [['INFO', 'Scaling manifest-publisher to 1 vCore']] },
        { label: 'Limit the listener to one request at a time', ok: false, note: 'Uploads queue behind each other and carriers time out. Each 38 MB manifest is still held whole.' },
      ],
      deployed: [['INFO', 'manifest-publishFlow: 9 uploads of 40 MB at once, stored from a stream, heap 44%, 9 records of 1 KB published']],
      lesson: 'The pointer record fixed the Kafka limit, and it moved the big payload into the memory of the worker. After you move a large payload, follow it through the flow and stream it from end to end.',
    },
    runbook: {
      quick: 'Turn on compression so most big manifests fit, and watch the size of the largest one. This buys time only.',
      permanent: 'Do not send large payloads through Kafka. Write the file to blob storage, publish a record with its path, size and checksum, and have the consumer fetch it. Keep every record small.',
      where: ['src/main/mule/manifest-publisher.xml: the store step and the Kafka Publish of manifest-publishFlow', 'The manifest consumer: read the file by blobPath and check sha256', 'A lifecycle rule on the Blob container that deletes manifests after 30 days'],
      prevent: ['Alert when a record is over 500 KB or a RecordTooLargeException is seen', 'Design rule: a topic carries events and references, not documents'],
    },
  },

  {
    id: 'kafka-offset-reset-skips',
    title: 'A new group id starts at the end of the topic and skips an hour',
    severity: 'P2',
    error: 'No error: [Consumer clientId=stock-kafka-consumer-0, groupId=stock-consumer-v2] Resetting offset for partition stock.v1-0 to position FetchPosition{offset=7731204} (policy latest)',
    symptom: 'After the 01:10 deploy, 41,000 stock updates from before it never reached the stock database. Stores show wrong quantities for fast selling items.',
    story:
      'Brightmart publishes every stock change to stock.v1 (3 partitions). stock-kafka-consumer applies them to the stock database. A config cleanup at 01:10 renamed kafka.groupId from stock-consumer to stock-consumer-v2. The new group has no committed offsets, and the connection uses autoOffsetReset LATEST, so it began at the end of the topic. The 52 minutes of events published during the deploy window were never read.',
    app: 'stock-kafka-consumer',
    flow: {
      name: 'stock-consumerFlow',
      steps: [
        ['src', 'Kafka Message listener', 'stock.v1, new group, autoOffsetReset LATEST'],
        ['map', 'Transform Message', 'stock event to row'],
        ['db', 'Database Insert', 'STOCK_LEVEL'],
        ['commit', 'Kafka Commit', 'after the insert'],
      ],
      handler: null,
      after: [
        ['src', 'Kafka Message listener', 'stock.v1, autoOffsetReset EARLIEST, group id fixed in config'],
        ['map', 'Transform Message', 'stock event to row'],
        ['db', 'Database MERGE', 'STOCK_LEVEL, only if the event is newer'],
        ['commit', 'Kafka Commit', 'after the MERGE'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'skipped', label: 'Stock updates never applied', start: 41000, broken: 800, patched: -41000, fixed: 0 },
      { id: 'wrong', label: 'SKUs with a wrong quantity in a store', start: 3300, broken: 60, patched: -3300, fixed: 0 },
      { id: 'replayed', label: 'Events applied again that were already applied', start: 0, broken: 0, patched: 0, fixed: 0, retest: 220 },
    ],
    logs: {
      start: [
        ['INFO', '[Consumer clientId=stock-kafka-consumer-0, groupId=stock-consumer-v2] Found no committed offset for partition stock.v1-0'],
        ['INFO', '[groupId=stock-consumer-v2] Resetting offset for partition stock.v1-0 to position FetchPosition{offset=7731204} (policy latest)'],
      ],
      broken: [
        ['INFO', 'stock-consumerFlow: event stock.v1-0@{n} applied, committed'],
        ['WARN', 'stock-reconcile: store ST-{n} SKU-{n} on hand 14 in the stock database, 9 in the store system'],
      ],
      patched: [['INFO', 'stock-replay: events from 00:18 read again, stock.v1-1@{n} applied']],
      fixed: [['INFO', 'stock-consumerFlow: event stock.v1-1@{n} applied only if newer, committed']],
    },
    evidence: [
      { title: 'kafka-consumer-groups --describe --group stock-consumer-v2', text: 'TOPIC     PARTITION  CURRENT-OFFSET  LOG-END-OFFSET  LAG\nstock.v1  0          7731204         7731390         186\nstock.v1  1          7702118         7702300         182\nstock.v1  2          7745903         7746070         167\n\nThe group started at 01:10. The old group stock-consumer stopped at offset 7690410 on partition 0.' },
      { title: 'Event count on stock.v1 between 00:18 and 01:10', text: 'Partition 0: 13,980 events (offsets 7690410 to 7704390)\nTotal for the 3 partitions: 41,000' },
      { title: 'The connection and the flow in stock-consumer.xml', text: OFFSET_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'After a deploy, 41,000 stock updates never reached the stock database. Stores show wrong quantities.',
        why: 'The deploy changed the group id, so Kafka saw a new group with no saved place. The app was set to start at the end of the topic, so it skipped everything published during the deploy.',
        goal: 'Find where a new group starts reading, then change the file so it starts at the beginning, and so a replay cannot overwrite newer data with older.',
      },
      terms: [
        ['Group id', 'The name of a consumer group. Kafka saves the place of each group by its name, so a new name is a new group.'],
        ['autoOffsetReset', 'What a group with no saved place does. LATEST starts at the end, EARLIEST starts at the oldest record still on the topic.'],
        ['Committed offset', 'The saved place of a group in a partition. A restart continues from there.'],
        ['MERGE', 'A database statement that updates a row when it exists and inserts it when it does not.'],
        ['Replay', 'Reading records again that were read before.'],
      ],
      tools: [
        { id: 'group', title: 'Kafka tool: describe the new group', relevant: true, text: 'kafka-consumer-groups --describe --group stock-consumer-v2\nstock.v1  0  CURRENT 7731204  END 7731390  LAG 186\nThe group started at 01:10.\nThe old group stock-consumer stopped at offset 7690410 on partition 0.', says: 'The new group began at the end of the topic. The old group stopped about 40,000 records earlier on this partition.' },
        { id: 'count', title: 'Count the events on stock.v1 between 00:18 and 01:10', relevant: true, text: 'Partition 0: 13,980 events (offsets 7690410 to 7704390)\nAll 3 partitions: 41,000 events', says: 'About 41,000 events were published while no group was reading them. Nobody ever read them.' },
        { id: 'xml', title: 'The consumer and the flow in stock-consumer.xml', relevant: true, text: 'groupId="${kafka.groupId}"   (stock-consumer-v2 in prod since 01:10)\nautoOffsetReset="LATEST"\ndb:insert   INSERT INTO STOCK_LEVEL   (a plain insert)', says: 'A group with no saved place starts at LATEST. The write is a plain insert, so a replay is not safe yet.' },
        { id: 'db', title: 'Stock database: health', relevant: false, text: 'Insert time p95: 6 ms\nFailed inserts: 0\nDisk: 48% used', says: 'The database is healthy and accepts every insert it gets. Nothing failed.' },
        { id: 'worker', title: 'Runtime Manager: the worker', relevant: false, text: 'CPU 12%, memory 40%\nRestarts: 0\nStatus: Running since 01:10', says: 'The app runs well since the deploy. It reads the topic, only from the wrong place.' },
        { id: 'brokers', title: 'Kafka brokers', relevant: false, text: '3 of 3 brokers UP\nstock.v1 retention: 7 days\nThe skipped records are still on the topic', says: 'The records are still there. The brokers did not lose them, the app never asked for them.' },
      ],
      edit: {
        hints: [
          'Two things are wrong: where a group with no saved place starts, and what happens to a row when old events are read again.',
          'Start at the oldest record, and write with a MERGE that updates a row only when the event is newer. Fix the old comment about the group id too.',
          'autoOffsetReset EARLIEST, db:update with a MERGE INTO STOCK_LEVEL that checks t.updated_at is lower than s.updated_at, closing tag db:update, and a comment that says the group id stays the same in every deploy.',
        ],
        template: `<kafka:consumer-config name="Stock_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="[[reset|LATEST]]">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="stock.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="stock-consumerFlow">
  <kafka:message-listener config-ref="Stock_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Stock event to row"/>
  <[[op|db:insert]] config-ref="Stock_DB">
    <db:sql>[[sql|INSERT INTO STOCK_LEVEL (sku, store_id, qty, updated_at) VALUES (:sku, :storeId, :qty, :updatedAt)]]</db:sql>
  [[opEnd|</db:insert>]]
  <kafka:commit config-ref="Stock_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>
[[cmt|<!-- config.yaml in prod: kafka.groupId: "stock-consumer-v2" (it was "stock-consumer" until the 01:10 deploy) -->]]`,
        pass: {
          reset: 'EARLIEST',
          op: 'db:update',
          sql: 'MERGE INTO STOCK_LEVEL t USING (SELECT :sku AS sku, :storeId AS store_id, :qty AS qty, :updatedAt AS updated_at) s ON (t.sku = s.sku AND t.store_id = s.store_id) WHEN MATCHED THEN UPDATE SET t.qty = s.qty, t.updated_at = s.updated_at WHERE t.updated_at &lt; s.updated_at WHEN NOT MATCHED THEN INSERT (sku, store_id, qty, updated_at) VALUES (s.sku, s.store_id, s.qty, s.updated_at)',
          opEnd: '</db:update>',
          cmt: '<!-- config.yaml: kafka.groupId is the same value in every deploy of this app, and a change of it is a reviewed change with a plan for the offsets -->',
        },
        fields: {
          reset: { accept: (v) => /^earliest$/i.test(v), note: 'LATEST starts at the end when a group has no saved place. Use EARLIEST so nothing is skipped.' },
          op: { accept: (v) => /^db:update$/.test(v), note: 'A plain insert fails or overwrites when events are read again. The write must be a MERGE, and a MERGE runs with db:update.' },
          sql: { accept: (v) => /^MERGE\s+INTO\s+STOCK_LEVEL[\s\S]*WHEN\s+MATCHED[\s\S]*updated_at\s*(&lt;|<)\s*s\.updated_at[\s\S]*WHEN\s+NOT\s+MATCHED/i.test(v), note: 'The write must update a row only when the event is newer, and insert it when the row does not exist. Use a MERGE with the updated_at check.' },
          opEnd: { accept: (v) => /^<\/db:update>$/.test(v), note: 'The closing tag must match db:update.' },
          cmt: { accept: (v) => /^<!--[\s\S]*kafka\.groupId[\s\S]*-->$/.test(v) && /(same value|review|plan)/i.test(v) && !/stock-consumer-v2/.test(v), note: 'The old comment records the renamed group id as if it were normal. Say that the group id is the same in every deploy and a change is reviewed.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', '[groupId=stock-consumer-v3] Found no committed offset for partition stock.v1-0, starting at the end (policy latest)'],
          ['WARN', 'stock-reconcile: store ST-0412 SKU-4471 on hand 14 in the stock database, 9 in the store system'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Stop the app, reset group stock-consumer-v2 to the offsets of the old group with --reset-offsets --to-offset (or --to-datetime 00:18), then start it', ok: true, note: 'The group reads the missed hour and the quantities are corrected. Another new group id, a new environment, or a group that expires after being idle starts at the end again. The stock table needs the replay to apply only newer events, or old events will overwrite newer rows.', log: [['INFO', 'kafka-consumer-groups: group stock-consumer-v2, stock.v1 offsets reset to 2026-11-18T00:18:00'], ['INFO', 'Application started, replaying from 00:18']] },
        { label: 'Restart stock-kafka-consumer', ok: false, note: 'The group already has committed offsets at the end of the topic. A restart continues from there, and the missed hour stays missed.', log: [['INFO', 'Application restarted'], ['INFO', '[groupId=stock-consumer-v2] Setting offset for partition stock.v1-0 to the committed offset 7731390']] },
        { label: 'Change the group id back to stock-consumer and redeploy', ok: false, note: 'The old group stopped at 00:18 and its offsets are still there, so this would work once. But the config in the repository still says v2, and the next deploy from it makes another new group at the end of the topic.' },
        { label: 'Reload the whole stock table from the nightly file', ok: false, note: 'The nightly file is from yesterday. It would undo the 14 hours of updates that were applied correctly before the rename.' },
      ],
      relapse: 9,
      back: [['INFO', 'Deploy 1.9.0 to the staging copy: groupId stock-consumer-test'], ['INFO', '[groupId=stock-consumer-test] Resetting offset for partition stock.v1-0 to position FetchPosition{offset=7801112} (policy latest)'], ['WARN', 'A new group id skips the backlog again: the consumer still starts at the end when it has no offsets.']],
    },
    permanent: {
      file: 'src/main/mule/global.xml and src/main/mule/stock-consumer.xml',
      where: 'Anypoint Studio: the Stock_Consumer connection (autoOffsetReset) and the database step of stock-consumerFlow',
      lang: 'xml',
      before: OFFSET_BEFORE,
      options: [
        {
          label: 'Use autoOffsetReset EARLIEST, and write with a MERGE that only accepts a newer event',
          ok: true,
          note: 'A group with no offsets, new or expired, now starts at the oldest record the topic still holds, and nothing is skipped. Reading old records means some are applied again, so the MERGE compares updated_at and ignores an event older than the row. A replay can then never overwrite a newer quantity.',
          after: `<kafka:consumer-config name="Stock_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="stock.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="stock-consumerFlow">
  <kafka:message-listener config-ref="Stock_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Stock event to row"/>
  <db:update config-ref="Stock_DB">
    <db:sql>MERGE INTO STOCK_LEVEL t
USING (SELECT :sku AS sku, :storeId AS store_id, :qty AS qty,
              :updatedAt AS updated_at) s
ON (t.sku = s.sku AND t.store_id = s.store_id)
WHEN MATCHED THEN UPDATE SET t.qty = s.qty, t.updated_at = s.updated_at
  WHERE t.updated_at &lt; s.updated_at
WHEN NOT MATCHED THEN INSERT (sku, store_id, qty, updated_at)
  VALUES (s.sku, s.store_id, s.qty, s.updated_at)</db:sql>
  </db:update>
  <kafka:commit config-ref="Stock_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>
<!-- config.yaml: kafka.groupId is the same value in every deploy of this
     app, and a change of it is a reviewed change with a plan for the offsets -->`,
        },
        {
          label: 'Use autoOffsetReset NONE so the app fails when the group has no offsets',
          ok: false,
          note: 'Nothing is skipped silently any more, which is better than LATEST. But the consumer now fails to start on every new group with NoOffsetForPartitionException, and someone must set the offsets by hand each time. The skip becomes an outage and the replay problem is still there.',
          after: `<kafka:consumer-config name="Stock_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="NONE">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="stock.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="stock-consumerFlow">
  <kafka:message-listener config-ref="Stock_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Stock event to row"/>
  <db:insert config-ref="Stock_DB">...</db:insert>
  <kafka:commit config-ref="Stock_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>`,
        },
        {
          label: 'Use autoOffsetReset EARLIEST and keep the plain INSERT',
          ok: false,
          note: 'The consumer reads from the start of the topic. With a plain INSERT, every event of a row that already exists fails on the primary key, and the ones that pass overwrite newer data with older. Replaying a topic needs an idempotent, order aware write.',
          after: `<kafka:consumer-config name="Stock_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="stock.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="stock-consumerFlow">
  <kafka:message-listener config-ref="Stock_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Stock event to row"/>
  <db:insert config-ref="Stock_DB">
    <db:sql>INSERT INTO STOCK_LEVEL (sku, store_id, qty, updated_at)
VALUES (:sku, :storeId, :qty, :updatedAt)</db:sql>
  </db:insert>
  <kafka:commit config-ref="Stock_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Deploy 1.9.1 with a new group id stock-consumer-v3 on the staging copy'],
      ['INFO', '[groupId=stock-consumer-v3] Resetting offset for partition stock.v1-0 to position FetchPosition{offset=7512004} (policy earliest)'],
      ['INFO', 'stock-consumerFlow: 220 events already applied were ignored as not newer, 0 events skipped, quantities match the store system'],
    ],
    cause: 'autoOffsetReset only applies when a group has no committed offset. Renaming the group id made a brand new group, and LATEST starts a new group at the end of the topic, so everything published while the old group was stopped and the new one was starting was never read. Nothing failed, so there was no alert.',
    second: {
      title: 'The newer-only check rejects events from a store with a fast clock',
      symptom: 'No events are skipped now, but one store shows quantities that are hours old. Its newest events are thrown away as too old.',
      error: 'No error: SKU-4471 in store 0412 shows 12 and the latest events say 9',
      log: [
        ['INFO', 'stock-consumerFlow: store 0412 event at 10:41:07 applied (store clock), record timestamp 10:16:02'],
        ['WARN', 'stock-consumerFlow: store 0412 event at 10:18:55 skipped, the row already has 10:41:07'],
        ['INFO', 'stock-consumerFlow: 0 events skipped for the other 139 stores'],
      ],
      causes: [
        { label: 'The consumer is behind again.', ok: false },
        { label: 'The group id changed again, so the offsets restarted.', ok: false },
        { label: 'The MERGE is not running for this store.', ok: false },
        { label: 'The newer-only check compares times from the store clocks, and the clock of store 0412 is about 25 minutes fast.', ok: true },
      ],
      fixWhere: 'src/main/mule/stock-consumer.xml: the MERGE of the Database operation and the STOCK_LEVEL table',
      fix: [
        { label: 'Remove the newer-only condition from the MERGE', ok: false, note: 'An old event that arrives after a newer one then overwrites the row, which is the reason the condition was added.', log: [['WARN', 'stock-consumerFlow: SKU-{n} overwritten by an older event']] },
        { label: 'Accept an event up to 30 minutes older than the row', ok: false, note: 'It hides this one skew and lets truly old events overwrite newer data, and the next clock that is an hour fast breaks it again.' },
        { label: 'Ask store 0412 to correct its clock', ok: false, note: 'It repairs one till today. The flow trusts a clock it does not control and will meet the next one.' },
        { label: 'Save the Kafka partition and offset in the row and accept an event only when its offset is higher', ok: true, note: 'Events of one key sit on one partition and Kafka keeps their order, so a higher offset is a newer event whatever the clock says.', log: [['INFO', 'stock-consumerFlow: MERGE compares partition and offset']] },
      ],
      deployed: [['INFO', 'stock-consumerFlow: store 0412 events applied by offset, the row of SKU-{n} now shows 9']],
      lesson: 'The newer-only check was the first fix, and it trusts a time that comes from the sender. Order events by something the broker assigns, like the offset, and not by a clock outside your control.',
    },
    runbook: {
      quick: 'Stop the consumer, move the group offsets back to the time it was last running (--reset-offsets --to-datetime), and start it. Make the write ignore older events first.',
      permanent: 'Set autoOffsetReset to EARLIEST for consumers that must not miss data, and make the write idempotent and order aware (MERGE that checks the event time or a version). Treat the group id as a fixed value in config.',
      where: ['src/main/mule/global.xml: autoOffsetReset of the Stock_Consumer connection', 'src/main/mule/stock-consumer.xml: the MERGE in stock-consumerFlow', 'config.yaml: kafka.groupId, changed only through a reviewed change'],
      prevent: ['Alert when a group id appears that has no committed offsets while the topic has records', 'Reconcile stock counts between the stock database and the store system every hour'],
    },
  },

  {
    id: 'kafka-publish-blocks-http',
    title: 'A Kafka outage makes every HTTP call to the order API hang',
    severity: 'P1',
    error: 'org.apache.kafka.common.errors.TimeoutException: Topic orders.v1 not present in metadata after 60000 ms.',
    symptom: 'When the brokers are not reachable, POST /orders hangs for 30 seconds and the callers get a gateway timeout. Within two minutes the API does not answer anything, not even the health check.',
    story:
      'Brightmart web checkout calls order-api, which publishes each order to orders.v1 inside the HTTP request. At 14:20 a network change cut the app from the Kafka brokers for 6 minutes. The producer waits up to 60 seconds (max.block.ms) to fetch metadata before it fails. The listener threads all sat in that wait, the checkout timed out at 30 seconds, and the API stopped answering. 1,900 checkouts failed and many customers placed the order twice.',
    app: 'order-api',
    flow: {
      name: 'order-intakeFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /orders'],
        ['map', 'Transform Message', 'order to event'],
        ['pub', 'Kafka Publish', 'orders.v1, waits up to 60 s for metadata'],
        ['resp', 'Transform Message', '201 response'],
      ],
      handler: ['On Error Propagate', 'ANY: 500 to the caller'],
      after: [
        ['src', 'HTTP Listener', 'POST /orders'],
        ['map', 'Transform Message', 'order to event'],
        ['pub', 'Kafka Publish', 'orders.v1, max.block.ms 3 s'],
        ['resp', 'Transform Message', '201 response'],
      ],
      handlerAfter: ['On Error Continue', 'KAFKA:CONNECTIVITY, KAFKA:TIMEOUT: save to ORDER_OUTBOX, answer 202'],
    },
    failAt: 'pub',
    metrics: [
      { id: 'timeouts', label: 'Checkout calls that timed out', start: 1900, broken: 120, patched: -400, fixed: -500 },
      { id: 'threads', label: 'Listener threads busy (of 30)', start: 30, broken: 0, patched: -22, fixed: -26, max: 30 },
      { id: 'outbox', label: 'Orders waiting in ORDER_OUTBOX', start: 0, broken: 0, patched: 0, fixed: 0, retest: 38 },
    ],
    logs: {
      start: [
        ['WARN', '[Producer clientId=order-api-producer] Connection to node -1 (kafka-1.example.com/10.20.4.11:9092) could not be established. Broker may not be available.'],
        ['ERROR', 'order-intakeFlow: KAFKA:TIMEOUT Topic orders.v1 not present in metadata after 60000 ms'],
      ],
      broken: [
        ['WARN', 'order-intakeFlow: POST /orders waiting for Kafka metadata, 28 s'],
        ['ERROR', 'order-api: HTTP listener has no free thread, request queued'],
        ['WARN', 'Checkout: POST /orders timed out after 30 s, customer retried'],
      ],
      patched: [['INFO', 'order-intakeFlow: Kafka not reachable, POST /orders answered 500 after 3 s']],
      fixed: [['INFO', 'order-intakeFlow: order NW-{n} saved to ORDER_OUTBOX, answered 202 in 3.1 s']],
    },
    evidence: [
      { title: 'Runtime Manager: order-api, last 10 minutes', text: '14:20  Listener threads busy 30 of 30\n14:21  p95 response time 30,000 ms (client timeout)\n14:23  Health check /status timed out, worker marked unhealthy\n14:26  Kafka connection restored' },
      { title: 'Order database: orders created twice for one cart', text: 'CART_ID   ORDERS\nC-902114  2\nC-902161  2\n... 212 rows (checkout retried after a timeout)' },
      { title: 'The flow in order-api.xml', text: BLOCK_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'When Kafka cannot be reached, the order API stops answering everything, even its health check. Customers tried again and placed orders twice.',
        why: 'Each order call waits up to 60 seconds for Kafka before it fails. The API has 30 threads and they were all stuck waiting. There was also nowhere to keep an order while Kafka was away.',
        goal: 'Find the wait, then change the file so a publish fails in seconds, and an order is saved to a table for later when Kafka is away.',
      },
      terms: [
        ['max.block.ms', 'How long a publish may wait for Kafka before it fails. The default is 60 seconds.'],
        ['Listener thread', 'One of the 30 workers that answer HTTP calls. While it waits, it can answer nobody else.'],
        ['Outbox', 'A table where an order is saved when it cannot be sent yet. Another flow sends the rows later.'],
        ['202 Accepted', 'An HTTP answer that says the call was received and the work is not finished yet.'],
        ['Health check', 'A call that the platform makes to see whether the app is alive.'],
      ],
      tools: [
        { id: 'rm', title: 'Runtime Manager: order-api, last 10 minutes', relevant: true, text: '14:20  Listener threads busy 30 of 30\n14:21  p95 response time 30,000 ms\n14:23  Health check /status timed out, worker unhealthy\n14:26  Kafka connection restored', says: 'All threads were busy at the same time. Even the health check could not get one.' },
        { id: 'twice', title: 'Order database: carts with two orders', relevant: true, text: 'CART_ID   ORDERS\nC-902114  2\nC-902161  2\n... 212 rows', says: 'Customers tried again after a timeout, and some orders went through twice. The wait causes lost and double orders.' },
        { id: 'xml', title: 'The flow and the producer settings', relevant: true, text: 'kafka:publish inside the HTTP flow\nOrders_Producer: defaults\nmax.block.ms 60000, request.timeout.ms 30000, delivery.timeout.ms 120000\nHTTP clients time out after 30 seconds', says: 'A publish can hold a thread for 60 seconds, twice as long as the caller waits. No error handler saves the order.' },
        { id: 'db', title: 'Order database: health', relevant: false, text: 'Connections: 9 of 40\nInsert time p95: 14 ms\nLocks: none', says: 'The database is healthy and fast. It is not the cause.' },
        { id: 'web', title: 'Checkout web app', relevant: false, text: 'Checkout page: 200 OK\nCDN cache hit: 94%\nCalls to POST /orders: time out after 30 s', says: 'The website is up. It only waits for an API that does not answer.' },
        { id: 'cpu', title: 'Runtime Manager: CPU and memory', relevant: false, text: 'CPU 6%, memory 41%\nNo restarts', says: 'The worker is idle on CPU and memory. The threads are waiting, not working.' },
      ],
      edit: {
        hints: [
          'Two problems meet here: a publish that waits far too long, and an order that has nowhere to go when the publish fails.',
          'Give the producer a short wait and short timeouts. Catch the Kafka errors, save the order in the outbox table, and answer 202.',
          'Orders_Producer with max.block.ms 3000, an On Error Continue for KAFKA:CONNECTIVITY and KAFKA:TIMEOUT that inserts into ORDER_OUTBOX and answers 202, and no old timeout comment.',
        ],
        template: `[[prod|]]

<flow name="order-intakeFlow">
  <http:listener config-ref="Api_Listener" path="/orders"/>
  <ee:transform doc:name="Order to event"/>
  <kafka:publish config-ref="Orders_Producer" topic="orders.v1"
      key="#[payload.orderId]"/>
  <ee:transform doc:name="201 response"/>
[[handler|]]
</flow>
[[cmt|<!-- Orders_Producer: producer-plaintext-connection with the defaults (max.block.ms 60000, request.timeout.ms 30000, delivery.timeout.ms 120000) HTTP clients of the API time out after 30 seconds -->]]`,
        pass: {
          prod: '<kafka:producer-config name="Orders_Producer"> <kafka:producer-plaintext-connection producerAck="ALL" idempotence="true" requestTimeout="5" requestTimeoutTimeUnit="SECONDS" deliveryTimeout="10" deliveryTimeoutTimeUnit="SECONDS"> <kafka:bootstrap-servers> <kafka:bootstrap-server value="${kafka.bootstrap}"/> </kafka:bootstrap-servers> <kafka:producer-properties> <kafka:producer-property key="max.block.ms" value="3000"/> </kafka:producer-properties> </kafka:producer-plaintext-connection> </kafka:producer-config>',
          handler: '<error-handler> <on-error-continue type="KAFKA:CONNECTIVITY, KAFKA:TIMEOUT"> <db:insert config-ref="Orders_DB"> <db:sql>INSERT INTO ORDER_OUTBOX (order_id, payload, created_at) VALUES (:orderId, :payload, SYSDATE)</db:sql> <db:input-parameters>#[{ orderId: payload.orderId, payload: write(payload, \'application/json\') }]</db:input-parameters> </db:insert> <ee:transform doc:name="202 response"/> </on-error-continue> </error-handler>',
          cmt: ' ',
        },
        fields: {
          prod: { accept: (v) => { const m = v.match(/max\.block\.ms["']\s+value\s*=\s*["'](\d+)["']/); return /^<kafka:producer-config[\s\S]*<\/kafka:producer-config>$/.test(v) && /name\s*=\s*["']Orders_Producer["']/.test(v) && !!m && Number(m[1]) >= 500 && Number(m[1]) <= 10000 }, note: 'The producer still waits 60 seconds for Kafka. Define Orders_Producer with max.block.ms of 3000 and short request and delivery timeouts.' },
          handler: { accept: (v) => /^<error-handler>[\s\S]*<on-error-continue[^>]*KAFKA:TIMEOUT[\s\S]*ORDER_OUTBOX[\s\S]*202[\s\S]*<\/error-handler>$/.test(v), note: 'When Kafka fails, the caller gets a 500 and the order is lost. Catch KAFKA:CONNECTIVITY and KAFKA:TIMEOUT, insert the order into ORDER_OUTBOX, and answer 202.' },
          cmt: { accept: (v) => v === '', note: 'The old comment lists default timeouts that no longer apply. Remove it.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'order-intakeFlow: POST /orders waiting for Kafka metadata, 28 s'],
          ['ERROR', 'order-api: HTTP listener has no free thread, request queued'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Set the producer property max.block.ms to 3000 and request.timeout.ms to 5000 and restart the app', ok: true, note: 'A publish now fails in about 3 seconds, so the threads are free and the API and the health check keep answering. The caller gets a 500 and the order is not saved anywhere, so the checkout has to be tried again.', log: [['INFO', 'Orders_Producer: max.block.ms 3000, request.timeout.ms 5000'], ['INFO', 'Application restarted']] },
        { label: 'Restart order-api', ok: false, note: 'The restart frees the threads for a moment. The brokers are still not reachable, and the new threads wait 60 seconds each again.', log: [['INFO', 'Application restarted'], ['WARN', 'order-intakeFlow: POST /orders waiting for Kafka metadata, 12 s']] },
        { label: 'Raise the timeout of the checkout client from 30 to 90 seconds', ok: false, note: 'The caller waits longer for a failure that comes after 60 seconds anyway, while the listener threads stay busy for as long. The API still stops answering.' },
        { label: 'Scale order-api from 2 to 4 workers', ok: false, note: 'Twice the threads, and twice the threads waiting 60 seconds. They are all used up a minute later.', log: [['INFO', 'Scaling order-api to 4 workers']] },
      ],
      relapse: 9,
      back: [['WARN', 'Kafka: broker kafka-1 restarted, producers cannot connect for 90 s'], ['ERROR', 'order-intakeFlow: KAFKA:TIMEOUT after 3 s, 500 to the caller'], ['WARN', 'Orders are lost for the checkout again: the API stays up but has nowhere to keep an order while Kafka is away.']],
    },
    permanent: {
      file: 'src/main/mule/order-api.xml and src/main/mule/global.xml',
      where: 'Anypoint Studio: the Kafka Publish and the error handler of order-intakeFlow, and the Orders_Producer connection',
      lang: 'xml',
      before: BLOCK_BEFORE,
      options: [
        {
          label: 'Fail the publish fast, and on a Kafka error save the order to an outbox table and answer 202',
          ok: true,
          note: 'The short max.block.ms keeps the threads free. The order is written to the database in the same call, so nothing is lost while Kafka is away, and the caller gets a 202 it can trust. A second flow publishes the outbox rows when Kafka is back, with the order id as the key, and the consumers skip an order they already have.',
          after: `<kafka:producer-config name="Orders_Producer">
  <kafka:producer-plaintext-connection producerAck="ALL"
      idempotence="true"
      requestTimeout="5" requestTimeoutTimeUnit="SECONDS"
      deliveryTimeout="10" deliveryTimeoutTimeUnit="SECONDS">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:producer-properties>
      <kafka:producer-property key="max.block.ms" value="3000"/>
    </kafka:producer-properties>
  </kafka:producer-plaintext-connection>
</kafka:producer-config>

<flow name="order-intakeFlow">
  <http:listener config-ref="Api_Listener" path="/orders"/>
  <ee:transform doc:name="Order to event"/>
  <kafka:publish config-ref="Orders_Producer" topic="orders.v1"
      key="#[payload.orderId]"/>
  <ee:transform doc:name="201 response"/>
  <error-handler>
    <on-error-continue type="KAFKA:CONNECTIVITY, KAFKA:TIMEOUT">
      <db:insert config-ref="Orders_DB">
        <db:sql>INSERT INTO ORDER_OUTBOX (order_id, payload, created_at)
VALUES (:orderId, :payload, SYSDATE)</db:sql>
        <db:input-parameters>#[{ orderId: payload.orderId,
                                  payload: write(payload, 'application/json') }]</db:input-parameters>
      </db:insert>
      <ee:transform doc:name="202 response"/>
    </on-error-continue>
  </error-handler>
</flow>`,
        },
        {
          label: 'Wrap the Kafka Publish in an async scope so the HTTP call returns at once',
          ok: false,
          note: 'The caller gets a 201 before anything is published, so an order the brokers never receive is reported as accepted. The threads of the async scope still wait 60 seconds, and the work queued behind them sits in memory until the worker runs out of heap.',
          after: `<flow name="order-intakeFlow">
  <http:listener config-ref="Api_Listener" path="/orders"/>
  <ee:transform doc:name="Order to event"/>
  <async doc:name="Publish in the background">
    <kafka:publish config-ref="Orders_Producer" topic="orders.v1"
        key="#[payload.orderId]"/>
  </async>
  <ee:transform doc:name="201 response"/>
</flow>`,
        },
        {
          label: 'Wrap the Kafka Publish in until-successful with 10 retries',
          ok: false,
          note: 'Each try still waits the full block time, and the caller is held for all of them. Ten tries with a long wait make the hang much worse, and the listener threads are used up even sooner.',
          after: `<flow name="order-intakeFlow">
  <http:listener config-ref="Api_Listener" path="/orders"/>
  <ee:transform doc:name="Order to event"/>
  <until-successful maxRetries="10" millisBetweenRetries="3000">
    <kafka:publish config-ref="Orders_Producer" topic="orders.v1"
        key="#[payload.orderId]"/>
  </until-successful>
  <ee:transform doc:name="201 response"/>
</flow>`,
        },
        {
          label: 'Set max.block.ms to 3000 and keep the 500 error with nothing saved',
          ok: false,
          note: 'The threads are free and the API stays up, which is the right first half. But the order is gone, the customer pays and sees an error, and the next try creates a second order in the cases where the first one did get through.',
          after: `<kafka:producer-config name="Orders_Producer">
  <kafka:producer-plaintext-connection producerAck="ALL"
      idempotence="true">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:producer-properties>
      <kafka:producer-property key="max.block.ms" value="3000"/>
    </kafka:producer-properties>
  </kafka:producer-plaintext-connection>
</kafka:producer-config>

<flow name="order-intakeFlow">
  <http:listener config-ref="Api_Listener" path="/orders"/>
  <ee:transform doc:name="Order to event"/>
  <kafka:publish config-ref="Orders_Producer" topic="orders.v1"
      key="#[payload.orderId]"/>
  <ee:transform doc:name="201 response"/>
</flow>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Network change: order-api cannot reach the Kafka brokers for 4 minutes'],
      ['INFO', 'order-intakeFlow: 38 orders saved to ORDER_OUTBOX, each answered 202 in about 3 s, listener threads busy 4 of 30'],
      ['INFO', 'order-outboxFlow: Kafka back, 38 orders published to orders.v1 with the order id as key, rows marked sent'],
    ],
    cause: 'The Kafka producer blocks the calling thread for up to max.block.ms, 60 seconds by default, while it waits for metadata. The publish sat inside the HTTP request, so each checkout call kept a listener thread for the whole wait. A 6 minute outage used all the threads, the health check failed too, and the callers timed out and tried again. There was no place to keep an order while Kafka was away.',
    second: {
      title: 'Two workers publish the same outbox rows',
      symptom: 'The outbox holds orders during an outage and empties after it. But every held order is on orders.v1 twice, and customers get two confirmation emails.',
      error: 'No error: 38 held orders are on orders.v1 twice and two confirmation emails go out',
      log: [
        ['INFO', 'ORDER_OUTBOX: 38 rows, one for each order, all with status NEW'],
        ['INFO', 'order-outboxFlow worker-0: selected 38 rows, published 38 to orders.v1'],
        ['INFO', 'order-outboxFlow worker-1: selected 38 rows, published 38 to orders.v1'],
        ['WARN', 'order-confirmation: NW-{n} email sent twice'],
      ],
      causes: [
        { label: 'The producer is not idempotent, so it sends each record twice.', ok: false },
        { label: 'Both workers run the outbox flow and select the same unsent rows before either marks them sent.', ok: true },
        { label: 'Kafka replays the records after the brokers come back.', ok: false },
        { label: 'The order flow saves each order to ORDER_OUTBOX twice.', ok: false },
      ],
      fixWhere: 'src/main/mule/order-api.xml: the Database select and update of order-outboxFlow',
      fix: [
        { label: 'Run order-api on one worker only', ok: false, note: 'It removes the second copy and also the spare worker, so a restart or a patch means no checkout at all.', log: [['INFO', 'Scaling order-api to 1 worker']] },
        { label: 'Add a random wait of up to 10 seconds before the select', ok: false, note: 'The two workers can still select the same rows. A wait changes the odds, not the rule.' },
        { label: 'Claim the rows in a transaction: select with FOR UPDATE SKIP LOCKED, set CLAIMED and the worker id, then publish and set SENT', ok: true, note: 'A row can be claimed by one worker only, and the other worker skips locked rows and takes different ones. A worker that crashes leaves CLAIMED rows that a later run releases after a time limit.', log: [['INFO', 'order-outboxFlow: rows claimed with SKIP LOCKED']] },
        { label: 'Make the email flow skip orders it has already mailed', ok: false, note: 'It hides one effect. Every other reader of orders.v1 still gets each held order twice.' },
      ],
      deployed: [['INFO', 'order-outboxFlow: worker-0 claimed 20 rows, worker-1 claimed 18 rows, 38 orders published once']],
      lesson: 'The outbox fixed the lost orders, and two workers running the same flow made the copies. Any flow that reads rows to send them on needs a claim step when the app runs on more than one worker.',
    },
    runbook: {
      quick: 'Lower max.block.ms and the request timeouts so a failed publish returns in seconds and frees the thread. Callers still see errors until Kafka is back.',
      permanent: 'Fail fast on the publish, and catch the Kafka errors in the flow: write the order to an outbox table and answer 202. A scheduled flow publishes the outbox rows with the order id as key and marks them sent. Use an idempotent producer and idempotent consumers.',
      where: ['src/main/mule/global.xml: max.block.ms, requestTimeout and deliveryTimeout on the Orders_Producer connection', 'src/main/mule/order-api.xml: the error handler of order-intakeFlow and the outbox flow that publishes the rows'],
      prevent: ['Load test the API with the brokers unreachable and check the health check still answers', 'Alert when ORDER_OUTBOX has rows older than 5 minutes'],
    },
  },
  {
    id: 'kafka-hot-key-skew',
    title: 'One busy store key overloads a single partition',
    severity: 'P2',
    error: 'No error: stock.v1 partition 7 has a lag of 240,000 while the other 11 partitions have none',
    symptom: 'Stock levels for the online fulfilment centre are hours late. Eleven consumers are idle and one is far behind, and adding consumers changes nothing.',
    story:
      'Brightmart publishes every stock move to stock.v1 (12 partitions) with the store id as the key. 140 stores send a few moves each, but the online fulfilment centre ONLINE-DC sends about 70% of all of them. Every ONLINE-DC move hashes to partition 7. During the evening peak that partition receives 900 moves a second, and its consumer can write 300. The lag on partition 7 is 240,000 and the stock shown on the website for fast sellers is 3 hours old.',
    app: 'stock-kafka-publisher',
    flow: {
      name: 'stock-publishFlow',
      steps: [
        ['src', 'Database On Table Row', 'STOCK_MOVES, new rows'],
        ['map', 'Transform Message', 'stock move to event'],
        ['pub', 'Kafka Publish', 'stock.v1, key storeId: ONLINE-DC is 70% of the events'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Database On Table Row', 'STOCK_MOVES, new rows'],
        ['map', 'Transform Message', 'stock move to event'],
        ['pub', 'Kafka Publish', 'stock.v1, key storeId and sku: spread over all partitions'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'lag', label: 'Lag on stock.v1 partition 7', start: 240000, broken: 15000, patched: -20000, fixed: -30000 },
      { id: 'extra', label: 'Events above an even share on the busiest partition (percent)', start: 63, broken: 0, patched: 0, fixed: -20, max: 100 },
      { id: 'late', label: 'Website stock older than 1 hour (SKUs)', start: 1900, broken: 120, patched: -250, fixed: -300 },
    ],
    logs: {
      start: [
        ['WARN', 'stock-consumerFlow: stock.v1-7 is 3 h 12 min behind, stock.v1-0..6 and 8..11 are current'],
        ['INFO', 'stock-publishFlow: move SKU-{n} for ONLINE-DC published to stock.v1-7'],
      ],
      broken: [
        ['INFO', 'stock-publishFlow: move SKU-{n} for ONLINE-DC published to stock.v1-7'],
        ['INFO', 'stock-publishFlow: move SKU-{n} for STORE-0{n} published to stock.v1-3'],
        ['WARN', 'stock-consumerFlow: stock.v1-7 lag {n} records, consumer-7 busy, consumers 0 to 6 and 8 to 11 idle'],
      ],
      patched: [['INFO', 'stock-publishFlow: ONLINE-DC feed limited to 280 moves a second, stock.v1-7 lag falling']],
      fixed: [['INFO', 'stock-publishFlow: move SKU-{n} for ONLINE-DC published to stock.v1-{n} (key ONLINE-DC:SKU-{n})']],
    },
    evidence: [
      { title: 'kafka-consumer-groups --describe --group stock-consumer', text: 'TOPIC     PARTITION  CURRENT-OFFSET  LOG-END-OFFSET  LAG\nstock.v1  6          9120044         9120051         7\nstock.v1  7          4380100         4620100         240000\nstock.v1  8          9087712         9087720         8\n\n12 partitions, 12 consumers, 11 of them at 0 to 10 lag.' },
      { title: 'Records written to stock.v1 in the last hour, by partition', text: 'partition 7   3,240,000  (ONLINE-DC)\nthe other 11    avg 120,000 each\nONLINE-DC share of all moves: 71%' },
      { title: 'The flow in stock-publisher.xml', text: HOT_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'The stock shown on the website is hours old. One consumer is far behind while eleven others have nothing to do.',
        why: 'Every stock move of the online centre has the store id as its key, so all of them go to the same partition. That centre sends 70 percent of all moves, and one consumer cannot write them fast enough.',
        goal: 'Find the partition that carries the load, then change the key so the busy store spreads over all partitions and the order of one SKU is kept.',
      },
      terms: [
        ['Partition', 'One ordered lane of a topic. One partition is read by one member of the group only.'],
        ['Key and hash', 'Kafka turns the key into a number and uses it to choose the partition. The same key always gives the same partition.'],
        ['Hot key', 'A key that carries far more traffic than the others.'],
        ['Lag', 'How many records a consumer still has to read.'],
        ['Consumer group', 'The apps that share the partitions of a topic. More members than partitions leaves some idle.'],
      ],
      tools: [
        { id: 'group', title: 'Kafka tool: lag per partition', relevant: true, text: 'kafka-consumer-groups --describe --group stock-consumer\nstock.v1  6  LAG 7\nstock.v1  7  LAG 240000\nstock.v1  8  LAG 8\n12 partitions, 12 consumers', says: 'Only partition 7 has lag. The other consumers are almost idle.' },
        { id: 'bypart', title: 'Records written in the last hour, by partition', relevant: true, text: 'partition 7     3,240,000   (ONLINE-DC)\nthe other 11    about 120,000 each\nONLINE-DC share of all moves: 71%', says: 'One store sends most of the moves, and they all land on partition 7.' },
        { id: 'xml', title: 'The flow in stock-publisher.xml', relevant: true, text: 'kafka:publish topic="stock.v1" key="#[payload.storeId]"\n12 partitions, 140 stores\nONLINE-DC sends about 70% of all moves', says: 'The key is the store id. One store with 70 percent of the traffic means one partition with 70 percent.' },
        { id: 'db', title: 'Stock database: health', relevant: false, text: 'Insert time p95: 9 ms\nConnections: 15 of 40\nErrors: 0', says: 'The database is healthy. The one busy consumer writes about 300 a second, which is its normal speed.' },
        { id: 'brokers', title: 'Kafka brokers: health', relevant: false, text: '3 of 3 brokers UP\nDisk use: 44%\nUnder replicated partitions: 0', says: 'The cluster is healthy. One partition is busy, the cluster is not.' },
        { id: 'net', title: 'Network and DNS', relevant: false, text: 'Latency: 1 ms\nPacket loss: 0%\nTimeouts: 0', says: 'The network is fine. The records arrive, one consumer cannot write them fast enough.' },
      ],
      edit: {
        hints: [
          'Kafka picks the partition from the key. A key that one store owns keeps all its traffic on one partition.',
          'Order only matters for one SKU in one store. Make the key as fine as that, and leave a comment for the next reader.',
          'The key is payload.storeId ++ \':\' ++ payload.sku, and the comment says the consumer MERGE already ignores a move older than the stored one.',
        ],
        template: `<flow name="stock-publishFlow">
  <db:listener config-ref="Stock_DB" table="STOCK_MOVES"
      watermarkColumn="id" idColumn="id">
    <scheduler>
      <scheduling-strategy>
        <fixed-frequency frequency="1000"/>
      </scheduling-strategy>
    </scheduler>
  </db:listener>
  <ee:transform doc:name="Stock move to event"/>
  <kafka:publish config-ref="Stock_Producer" topic="stock.v1"
      key="#[[[key|payload.storeId]]]"/>
</flow>
[[note|<!-- stock.v1: 12 partitions. Stores: 140. The online fulfilment centre (storeId ONLINE-DC) is one of them and sends about 70% of all moves -->]]`,
        pass: {
          key: 'payload.storeId ++ \':\' ++ payload.sku',
          note: '<!-- The consumer MERGE already ignores a move older than the stored one -->',
        },
        fields: {
          key: { accept: (v) => /^(payload\.storeId\s*\+\+\s*['"][^'"]*['"]\s*\+\+\s*payload\.sku|payload\.sku\s*\+\+\s*['"][^'"]*['"]\s*\+\+\s*payload\.storeId)$/.test(v), note: 'The key is still the store alone, so the busy store stays on one partition. Add the SKU to the key.' },
          note: { accept: (v) => /^<!--[\s\S]*(MERGE|older)[\s\S]*-->$/i.test(v), note: 'The old comment describes the problem, not the change. Replace it with a comment that says the consumer MERGE already ignores a move older than the stored one.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'stock-publishFlow: move SKU-4471 for ONLINE-DC published to stock.v1-7'],
          ['WARN', 'stock-consumerFlow: stock.v1-7 lag 241,000 records, consumer-7 busy, the other consumers idle'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Limit the ONLINE-DC feed to 280 moves a second until partition 7 has caught up', ok: true, note: 'The consumer of partition 7 can write 300 a second, so the lag drains slowly. Stock for the online centre is still late, and at the next evening peak the 900 a second come back.', log: [['INFO', 'stock-publishFlow: ONLINE-DC limited to 280 moves a second'], ['INFO', 'stock-consumerFlow: stock.v1-7 lag falling']] },
        { label: 'Scale stock-kafka-consumer from 12 to 24 replicas', ok: false, note: 'A partition is read by one consumer of the group. The 12 extra replicas have no partition to read and stay idle. Partition 7 is still read by one replica.', log: [['INFO', 'Scaling stock-kafka-consumer to 24 replicas'], ['INFO', '[groupId=stock-consumer] Assignment: 12 members, 12 partitions, 12 members idle']] },
        { label: 'Restart the consumer of partition 7', ok: false, note: 'The partition is assigned to the same or another replica, and it has the same 240,000 records and the same 300 a second to write them.', log: [['INFO', 'Application restarted'], ['WARN', 'stock-consumerFlow: stock.v1-7 is 3 h 14 min behind']] },
        { label: 'Reset the group offsets of partition 7 to the end', ok: false, note: 'The lag becomes 0 because 240,000 moves are skipped. The stock on the website is then wrong for every SKU in them.' },
      ],
      relapse: 8,
      back: [['INFO', '18:05 Evening peak: ONLINE-DC sends 900 moves a second'], ['WARN', 'stock-consumerFlow: stock.v1-7 lag {n} records and growing'], ['WARN', 'The lag is back: all ONLINE-DC moves still hash to one partition.']],
    },
    permanent: {
      file: 'src/main/mule/stock-publisher.xml',
      where: 'Anypoint Studio: the Kafka Publish of stock-publishFlow',
      lang: 'xml',
      before: HOT_BEFORE,
      options: [
        {
          label: 'Use storeId and sku together as the key',
          ok: true,
          note: 'Stock only has to be in order for one SKU in one store. A key of storeId and sku keeps those moves on one partition, in order, and spreads the 70% from ONLINE-DC over all 12 partitions because it has thousands of SKUs. Throughput is now limited by the number of partitions, not by one store.',
          after: `<flow name="stock-publishFlow">
  <db:listener config-ref="Stock_DB" table="STOCK_MOVES"
      watermarkColumn="id" idColumn="id">
    <scheduler>
      <scheduling-strategy>
        <fixed-frequency frequency="1000"/>
      </scheduling-strategy>
    </scheduler>
  </db:listener>
  <ee:transform doc:name="Stock move to event"/>
  <kafka:publish config-ref="Stock_Producer" topic="stock.v1"
      key="#[payload.storeId ++ ':' ++ payload.sku]"/>
</flow>
<!-- The consumer MERGE already ignores a move older than the stored one -->`,
        },
        {
          label: 'Increase stock.v1 from 12 to 48 partitions',
          ok: false,
          note: 'The key ONLINE-DC still hashes to exactly one partition, so one consumer still gets 70% of the traffic. More partitions also change which partition a key maps to, so the order of old and new moves of one key is broken at the moment of the change.',
          after: `<flow name="stock-publishFlow">
  <db:listener config-ref="Stock_DB" table="STOCK_MOVES"
      watermarkColumn="id" idColumn="id">
    <scheduler>
      <scheduling-strategy>
        <fixed-frequency frequency="1000"/>
      </scheduling-strategy>
    </scheduler>
  </db:listener>
  <ee:transform doc:name="Stock move to event"/>
  <kafka:publish config-ref="Stock_Producer" topic="stock.v1"
      key="#[payload.storeId]"/>
</flow>
<!-- kafka-topics --alter --topic stock.v1 --partitions 48 -->`,
        },
        {
          label: 'Publish with no key so the producer spreads the events',
          ok: false,
          note: 'The load is even, but the moves of one SKU in one store are now on different partitions and are applied in any order. An older quantity can overwrite a newer one, which is the problem a key exists to prevent.',
          after: `<flow name="stock-publishFlow">
  <db:listener config-ref="Stock_DB" table="STOCK_MOVES"
      watermarkColumn="id" idColumn="id">
    <scheduler>
      <scheduling-strategy>
        <fixed-frequency frequency="1000"/>
      </scheduling-strategy>
    </scheduler>
  </db:listener>
  <ee:transform doc:name="Stock move to event"/>
  <kafka:publish config-ref="Stock_Producer" topic="stock.v1"/>
</flow>`,
        },
        {
          label: 'Set the consumer parallelConsumersAmount to 4 on the listener',
          ok: false,
          note: 'Those four consumers join the same group, so they share the 12 partitions like any other member. Partition 7 still goes to one of them, and the other partitions are not the problem.',
          after: `<flow name="stock-publishFlow">
  <db:listener config-ref="Stock_DB" table="STOCK_MOVES"
      watermarkColumn="id" idColumn="id">
    <scheduler>
      <scheduling-strategy>
        <fixed-frequency frequency="1000"/>
      </scheduling-strategy>
    </scheduler>
  </db:listener>
  <ee:transform doc:name="Stock move to event"/>
  <kafka:publish config-ref="Stock_Producer" topic="stock.v1"
      key="#[payload.storeId]"/>
</flow>
<!-- stock-consumer.xml:
<kafka:message-listener config-ref="Stock_Consumer" ackMode="MANUAL"
    parallelConsumersAmount="4"/> -->`,
        },
      ],
    },
    retest: [
      ['INFO', '18:05 Evening peak: ONLINE-DC sends 900 moves a second'],
      ['INFO', 'stock-publishFlow: ONLINE-DC moves spread over stock.v1-0..11, about 75 a second on each partition'],
      ['INFO', 'stock-consumerFlow: every partition within 2 s of the end, no lag above 40'],
    ],
    cause: 'Kafka picks the partition from a hash of the key, so every record with the same key lands on the same partition, and a partition is read by one consumer of the group. The key was the store id, and one store sent 70% of the moves. One partition carried most of the traffic and its single consumer could not write fast enough, while the other 11 consumers had almost nothing to do. More consumers or more partitions cannot move one key to a second partition.',
    second: {
      title: 'The consumers now wait for each other on one total row',
      symptom: 'The partitions are balanced and the lag is low. But every few minutes the flow fails with a database deadlock, and the ONLINE-DC totals are late.',
      error: 'java.sql.SQLException: ORA-00060: deadlock detected while waiting for resource',
      log: [
        ['INFO', 'stock-consumerFlow: lag per partition between 0 and 6, balanced'],
        ['WARN', 'Stock_DB: waited 4.2 s for the row lock on STORE_TOTALS, store ONLINE-DC'],
        ['ERROR', 'stock-consumerFlow: ORA-00060 deadlock detected, record stock.v1-7@{n} read again'],
        ['INFO', 'Stock_DB pool: 7 of 20 connections in use'],
      ],
      causes: [
        { label: 'Each event also updates the one STORE_TOTALS row of ONLINE-DC, and 12 consumers now wait on that row and lock each other.', ok: true },
        { label: 'The partition skew is back and one partition carries most of the load.', ok: false },
        { label: 'The connection pool of Stock_DB is too small.', ok: false },
        { label: 'Two stores hash to the same partition and write the same rows.', ok: false },
      ],
      fixWhere: 'src/main/mule/stock-consumer.xml: the Database update on STORE_TOTALS in stock-consumerFlow, and a new scheduler flow',
      fix: [
        { label: 'Raise the Stock_DB pool to 40 connections', ok: false, note: 'More connections means more sessions waiting on the same row, and more deadlocks.', log: [['INFO', 'Stock_DB: maxPoolSize 40']] },
        { label: 'Stop updating STORE_TOTALS for each event, and refresh it with a scheduled MERGE from STOCK_LEVEL every minute', ok: true, note: 'No consumer touches the shared row any more, so there is nothing to wait on. The totals are at most a minute old, and every consumer writes only its own SKU rows.', log: [['INFO', 'stock-totalsFlow: STORE_TOTALS refreshed from STOCK_LEVEL']] },
        { label: 'Go back to the store id as the key so one consumer updates the total', ok: false, note: 'It brings back the hot partition and the hours of lag.', log: [['WARN', 'stock.v1 partition 7: lag 240,000']] },
        { label: 'Retry the update with until-successful when a deadlock is reported', ok: false, note: 'Each retry takes the same lock again, and the consumers keep deadlocking with each other. The retries add load.' },
      ],
      deployed: [['INFO', 'stock-totalsFlow: STORE_TOTALS refreshed in 1.4 s, 0 lock waits in the last hour']],
      lesson: 'The better key spread the work over all consumers, and it also let all of them reach the one row they all update. After you spread a load, look for a shared row or counter that every consumer touches.',
    },
    runbook: {
      quick: 'Limit the hot producer to what one consumer can write, and let the partition drain. Do not move offsets to the end: that skips records.',
      permanent: 'Choose a key that is as fine as the order you need. Order is needed per SKU in one store, so the key is storeId and sku. Check the spread after a change: the records per partition should be near even.',
      where: ['src/main/mule/stock-publisher.xml: the key attribute of kafka:publish', 'The consumer MERGE: it still ignores a move older than the stored one, for the first events after the change'],
      prevent: ['Alert when one partition holds more than twice the average lag or traffic of the others', 'Design rule: every topic documents its key, the order it keeps, and how many distinct values the key has'],
    },
  },

  {
    id: 'kafka-compacted-tombstone',
    title: 'A removal marker on a compacted topic stops the price feed',
    severity: 'P2',
    error: 'java.sql.SQLIntegrityConstraintViolationException: ORA-01400: cannot insert NULL into ("PRICING"."PRICE_LIST"."PRICE")',
    symptom: 'The price feed stops on one partition. The same Oracle error repeats and no price behind it is updated.',
    story:
      'Brightmart keeps prices on prices.v1, a compacted topic: the key is the SKU and the value is the latest price. When a SKU is discontinued, the catalog system writes a record with that key and a null value, called a tombstone. price-kafka-consumer reads the topic, maps payload.price and merges it into PRICE_LIST. A tombstone has no payload, so the price is null and the merge fails. The offset is not committed, the record is read again, and 1,800 price changes behind it on partition 2 wait.',
    app: 'price-kafka-consumer',
    flow: {
      name: 'price-consumerFlow',
      steps: [
        ['src', 'Kafka Message listener', 'prices.v1, ackMode MANUAL'],
        ['map', 'Transform Message', 'price event to row'],
        ['db', 'Database Update', 'MERGE into PRICE_LIST'],
        ['commit', 'Kafka Commit', 'after the merge'],
      ],
      handler: ['On Error Propagate', 'ANY: logs and fails'],
      after: [
        ['src', 'Kafka Message listener', 'prices.v1, ackMode MANUAL'],
        ['route', 'Choice', 'payload is null: a removal'],
        ['db', 'Database Update', 'MERGE into PRICE_LIST, or DELETE for a removal'],
        ['commit', 'Kafka Commit', 'after the change'],
      ],
    },
    failAt: 'db',
    metrics: [
      { id: 'lag', label: 'Lag on prices.v1 partition 2', start: 1800, broken: 120, patched: -250, fixed: -300 },
      { id: 'errors', label: 'Errors in the log (thousands)', start: 3, broken: 0.4, patched: 0, fixed: 0 },
      { id: 'removed', label: 'Discontinued SKUs removed from PRICE_LIST', start: 0, broken: 0, patched: 0, fixed: 0, retest: 3 },
    ],
    logs: {
      start: [
        ['ERROR', 'price-consumerFlow: DB:QUERY_EXECUTION ORA-01400: cannot insert NULL into ("PRICING"."PRICE_LIST"."PRICE"), record prices.v1-2@512400 key SKU-77120 value null'],
      ],
      broken: [
        ['ERROR', 'price-consumerFlow: DB:QUERY_EXECUTION ORA-01400, record prices.v1-2@512400 key SKU-77120 value null'],
        ['DEBUG', '[groupId=price-consumer] Seeking to offset 512400 for partition prices.v1-2'],
        ['INFO', 'price-consumerFlow: record prices.v1-4@{n} merged and committed'],
      ],
      patched: [['INFO', 'price-consumerFlow: record prices.v1-2@{n} merged and committed']],
      fixed: [['INFO', 'price-consumerFlow: record prices.v1-2@{n} merged and committed']],
    },
    evidence: [
      { title: 'kafka-console-consumer --topic prices.v1 --partition 2 --offset 512400 --max-messages 1 --property print.key=true', text: 'SKU-77120\tnull' },
      { title: 'kafka-configs --describe --topic prices.v1', text: 'cleanup.policy=compact\ndelete.retention.ms=86400000\nmin.cleanable.dirty.ratio=0.5' },
      { title: 'The flow in price-consumer.xml', text: TOMB_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'The price feed stopped on one partition. The same Oracle error repeats and 1,800 price changes behind it wait.',
        why: 'The catalog system marks a discontinued SKU with a record that has a key and no value. The flow expects a price in every record, so the database refuses the null and the same record is read again.',
        goal: 'Find the record that blocks the partition, then change the flow so that a record with no value deletes its SKU and every other record is merged as before.',
      },
      terms: [
        ['Compacted topic', 'A topic where Kafka keeps the latest record of each key. The key is the SKU here.'],
        ['Tombstone', 'A record with a key and a null value. On a compacted topic it means the key is deleted.'],
        ['Offset commit', 'The message to Kafka that a record is done. Without it the same record is read again.'],
        ['Partition order', 'Kafka keeps the order inside one partition. One record that fails holds back all the records behind it.'],
      ],
      tools: [
        { id: 'record', title: 'Kafka tool: the record at the committed offset', relevant: true, text: 'kafka-console-consumer --topic prices.v1 --partition 2 --offset 512400 --max-messages 1 --property print.key=true\nSKU-77120\tnull', says: 'The record has a key and a null value. This is a tombstone, not a broken price.' },
        { id: 'config', title: 'Kafka tool: the topic settings', relevant: true, text: 'kafka-configs --describe --topic prices.v1\ncleanup.policy=compact\ndelete.retention.ms=86400000', says: 'The topic is compacted. On a compacted topic a null value is how the producer says a key is deleted.' },
        { id: 'xml', title: 'The flow in price-consumer.xml', relevant: true, text: 'kafka:message-listener ackMode="MANUAL"\nee:transform: price: payload.price\ndb:update: MERGE INTO PRICE_LIST\nkafka:commit after the merge', says: 'Every record goes to the merge, and the commit is after it. A null value gives a null price and the commit is never reached.' },
        { id: 'oracle', title: 'Oracle: health of the pricing database', relevant: false, text: 'Sessions: 18 of 100\nLock waits: 0\nTablespace use: 61%', says: 'The database is healthy. It refuses one statement because of its NOT NULL rule, and that is the right behaviour.' },
        { id: 'brokers', title: 'Kafka brokers: health', relevant: false, text: '3 of 3 brokers UP\nDisk use: 38%\nUnder replicated partitions: 0', says: 'The cluster is healthy. One partition waits for one record.' },
        { id: 'net', title: 'Network and DNS', relevant: false, text: 'Latency: 1 ms\nPacket loss: 0%\nTimeouts: 0', says: 'The network is fine. The record arrives each time and fails inside the flow.' },
      ],
      edit: {
        hints: [
          'A record with a null value is not bad data on a compacted topic. It means the key is deleted, and the key is still on the record.',
          'Put a Choice before the database step. When the payload is empty, delete the SKU in attributes.key and keep the merge for the other records.',
          'Save attributes.key in a variable, test isEmpty(payload) in the Choice, run a db:delete with the SKU in the when branch, and put the transform and the merge in the otherwise branch.',
        ],
        template: `<flow name="price-consumerFlow">
  <kafka:message-listener config-ref="Price_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  [[sku|]]
  [[open|]]
  <ee:transform doc:name="Price event to row">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ sku: attributes.key, price: payload.price, currency: payload.currency }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <db:update config-ref="Pricing_DB">
    <db:sql>MERGE INTO PRICE_LIST t
USING (SELECT :sku AS sku, :price AS price, :currency AS currency FROM dual) s
ON (t.sku = s.sku)
WHEN MATCHED THEN UPDATE SET t.price = s.price, t.currency = s.currency
WHEN NOT MATCHED THEN INSERT (sku, price, currency)
  VALUES (s.sku, s.price, s.currency)</db:sql>
  </db:update>
  [[close|]]
  <kafka:commit config-ref="Price_Consumer"
      commitKey="#[vars.commitKey]"/>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>
<!-- prices.v1 is a compacted topic: key is the SKU, value is the price
     JSON. A null value (a tombstone) means the SKU is removed. -->`,
        pass: {
          sku: '<set-variable variableName="sku" value="#[attributes.key]"/>',
          open: '<choice> <when expression="#[isEmpty(payload)]"> <db:delete config-ref="Pricing_DB"> <db:sql>DELETE FROM PRICE_LIST WHERE sku = :sku</db:sql> <db:input-parameters>#[{ sku: vars.sku }]</db:input-parameters> </db:delete> </when> <otherwise>',
          close: '</otherwise> </choice>',
        },
        fields: {
          sku: { accept: (v) => /^<set-variable\s+variableName="sku"\s+value="#\[attributes\.key\]"\s*\/>$/.test(v), note: 'The delete needs the SKU, and the SKU is the key of the record. Save attributes.key in a variable named sku.' },
          open: { accept: (v) => /^<choice>\s*<when\s+expression="#\[isEmpty\(payload\)\]">\s*<db:delete\b[^>]*>\s*<db:sql>\s*DELETE\s+FROM\s+PRICE_LIST\s+WHERE\s+sku\s*=\s*:sku\s*<\/db:sql>\s*<db:input-parameters>\s*#\[\{\s*sku:\s*vars\.sku\s*\}\]\s*<\/db:input-parameters>\s*<\/db:delete>\s*<\/when>\s*<otherwise>$/.test(v), note: 'Open a Choice. When isEmpty(payload) is true, run a db:delete of PRICE_LIST where sku = :sku with vars.sku, close the when, and open otherwise.' },
          close: { accept: (v) => /^<\/otherwise>\s*<\/choice>$/.test(v), note: 'The merge must stay inside otherwise, and the commit must be after the Choice so both branches are committed. Close otherwise and the Choice here.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'price-consumerFlow: DB:QUERY_EXECUTION ORA-01400, record prices.v1-2@512400 key SKU-77120 value null'],
          ['WARN', 'Partition 2 is still blocked: the flow does not delete the SKU for a null value.'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Stop the app, delete SKU-77120 from PRICE_LIST by hand, move partition 2 past offset 512400 with --reset-offsets --shift-by 1, then start', ok: true, note: 'The tombstone is skipped, the SKU is removed the way the record asked, and the partition drains. The next discontinued SKU writes a new tombstone and blocks its partition the same way.', log: [['INFO', 'Pricing DB: SKU-77120 removed from PRICE_LIST'], ['INFO', 'kafka-consumer-groups: price-consumer, prices.v1:2 offset 512400 to 512401']] },
        { label: 'Restart price-kafka-consumer', ok: false, note: 'The committed offset of partition 2 is still 512400. The consumer reads the tombstone again and fails the same way.', log: [['INFO', 'Application restarted'], ['ERROR', 'price-consumerFlow: DB:QUERY_EXECUTION ORA-01400, record prices.v1-2@512400 key SKU-77120 value null']] },
        { label: 'Make the PRICE column in PRICE_LIST accept null', ok: false, note: 'The merge then writes a null price. The SKU stays in the price list with no price instead of being removed, and the website shows it with an empty price.' },
        { label: 'Delete the tombstone from the topic', ok: false, note: 'Kafka does not delete a single record on request. The broker removes tombstones itself after delete.retention.ms, and a consumer that reads the topic after that never learns the SKU was removed.' },
      ],
      relapse: 8,
      back: [['ERROR', 'price-consumerFlow: DB:QUERY_EXECUTION ORA-01400, record prices.v1-5@498120 key SKU-80411 value null'], ['WARN', 'Partition 5 is blocked: the flow still does not know that a null value means a removal.']],
    },
    permanent: {
      file: 'src/main/mule/price-consumer.xml',
      where: 'Anypoint Studio: price-consumerFlow, a Choice before the database step',
      lang: 'xml',
      before: TOMB_BEFORE,
      options: [
        {
          label: 'Route a null payload to a DELETE of the SKU in the key, then commit',
          ok: true,
          note: 'On a compacted topic a null value is a delete marker, not bad data. The key is still on the record, so the flow deletes that SKU from PRICE_LIST and commits. Every other record keeps the merge. A tombstone is handled as normal data, and a real error still propagates.',
          after: `<flow name="price-consumerFlow">
  <kafka:message-listener config-ref="Price_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <set-variable variableName="sku" value="#[attributes.key]"/>
  <choice>
    <when expression="#[isEmpty(payload)]">
      <db:delete config-ref="Pricing_DB">
        <db:sql>DELETE FROM PRICE_LIST WHERE sku = :sku</db:sql>
        <db:input-parameters>#[{ sku: vars.sku }]</db:input-parameters>
      </db:delete>
    </when>
    <otherwise>
      <ee:transform doc:name="Price event to row">
        <ee:message>
          <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ sku: attributes.key, price: payload.price, currency: payload.currency }]]></ee:set-payload>
        </ee:message>
      </ee:transform>
      <db:update config-ref="Pricing_DB">
        <db:sql>MERGE INTO PRICE_LIST t
USING (SELECT :sku AS sku, :price AS price, :currency AS currency FROM dual) s
ON (t.sku = s.sku)
WHEN MATCHED THEN UPDATE SET t.price = s.price, t.currency = s.currency
WHEN NOT MATCHED THEN INSERT (sku, price, currency)
  VALUES (s.sku, s.price, s.currency)</db:sql>
      </db:update>
    </otherwise>
  </choice>
  <kafka:commit config-ref="Price_Consumer"
      commitKey="#[vars.commitKey]"/>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-propagate>
  </error-handler>
</flow>
<!-- prices.v1 is a compacted topic: key is the SKU, value is the price
     JSON. A null value (a tombstone) means the SKU is removed. -->`,
        },
        {
          label: 'Default the price to 0 with payload.price default 0',
          ok: false,
          note: 'The merge now passes, but the discontinued SKU is written with price 0. The website can sell it for free. A removal must remove the row, not change the price to a number.',
          after: `<flow name="price-consumerFlow">
  <kafka:message-listener config-ref="Price_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Price event to row">
    <ee:message>
      <ee:set-payload><![CDATA[%dw 2.0
output application/java
---
{ sku: attributes.key, price: payload.price default 0, currency: payload.currency default "EUR" }]]></ee:set-payload>
    </ee:message>
  </ee:transform>
  <db:update config-ref="Pricing_DB">
    <db:sql>MERGE INTO PRICE_LIST t ...</db:sql>
  </db:update>
  <kafka:commit config-ref="Price_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>`,
        },
        {
          label: 'Send a record with a null value to a dead letter topic and commit',
          ok: false,
          note: 'The partition moves on, but the removal is never applied. The SKU stays in PRICE_LIST with its last price, and someone has to read the dead letter topic by hand to find the removals. A tombstone is valid data and has a meaning.',
          after: `<flow name="price-consumerFlow">
  <kafka:message-listener config-ref="Price_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Price event to row"/>
  <db:update config-ref="Pricing_DB">
    <db:sql>MERGE INTO PRICE_LIST t ...</db:sql>
  </db:update>
  <kafka:commit config-ref="Price_Consumer"
      commitKey="#[vars.commitKey]"/>
  <error-handler>
    <on-error-continue type="DB:QUERY_EXECUTION">
      <kafka:publish config-ref="Price_Producer" topic="prices.v1.dlt"
          key="#[attributes.key]"/>
      <kafka:commit config-ref="Price_Consumer"
          commitKey="#[vars.commitKey]"/>
    </on-error-continue>
  </error-handler>
</flow>`,
        },
        {
          label: 'Change the topic cleanup policy from compact to delete',
          ok: false,
          note: 'With delete, records are removed by age and no key is kept as the latest. The consumer would lose the last price of a SKU that did not change for a week, and a tombstone stays an empty value that the flow cannot read.',
          after: `<flow name="price-consumerFlow">
  <kafka:message-listener config-ref="Price_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Price event to row"/>
  <db:update config-ref="Pricing_DB">
    <db:sql>MERGE INTO PRICE_LIST t ...</db:sql>
  </db:update>
  <kafka:commit config-ref="Price_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>
<!-- kafka-configs --alter --topic prices.v1 --add-config cleanup.policy=delete,retention.ms=604800000 -->`,
        },
      ],
    },
    retest: [
      ['INFO', 'price-consumerFlow: catalog discontinues 3 SKUs, 3 tombstones on prices.v1-2'],
      ['INFO', 'price-consumerFlow: record prices.v1-2@512410 value null, SKU-80411 deleted from PRICE_LIST, offset committed'],
      ['INFO', 'price-consumerFlow: record prices.v1-2@512411 merged and committed, lag 0'],
    ],
    cause: 'On a compacted topic a record with a key and a null value is a tombstone: it means the key is deleted. The flow assumed every record had a JSON body, so the mapping gave a null price and the merge hit the NOT NULL column. With ackMode MANUAL an error leaves the offset uncommitted, so the same tombstone was read again, and Kafka keeps order inside a partition, so the 1,800 records behind it waited.',
    second: {
      title: 'A hard delete is refused because promotions still use the SKU',
      symptom: 'The null record is understood now, but the removal fails for some SKUs and the partition stops again on those.',
      error: 'java.sql.SQLIntegrityConstraintViolationException: ORA-02292: integrity constraint (PRICING.PROMO_ITEMS_FK) violated, child record found',
      log: [
        ['INFO', 'price-consumerFlow: tombstone for SKU-{n} found, routed to the delete'],
        ['INFO', 'Pricing_DB: SKU-{n} has 3 rows in PROMO_ITEMS'],
        ['ERROR', 'price-consumerFlow: ORA-02292 integrity constraint PRICING.PROMO_ITEMS_FK violated, child record found'],
      ],
      causes: [
        { label: 'The tombstone is parsed wrongly again and the price comes out null.', ok: false },
        { label: 'The key of the record is not the SKU, so the delete finds nothing.', ok: false },
        { label: 'The database user has no DELETE right on PRICE_LIST.', ok: false },
        { label: 'The PRICE_LIST row is referenced by rows in PROMO_ITEMS, so a hard delete is refused.', ok: true },
      ],
      fixWhere: 'src/main/mule/price-consumer.xml: the Database operation that handles the tombstone in price-consumerFlow',
      fix: [
        { label: 'Mark the row inactive with UPDATE (active = N and removed_at), and let readers ignore inactive SKUs', ok: true, note: 'Nothing is deleted, so the promotion rows keep their parent and the change can be reversed. The price service filters on active = Y, so the SKU is gone for its readers.', log: [['INFO', 'price-consumerFlow: SKU-{n} marked inactive']] },
        { label: 'Change the foreign key to ON DELETE CASCADE', ok: false, note: 'The delete then also removes the promotion rows, silently, and the marketing team loses data they still needed. It is a schema change that nobody asked for.', log: [['WARN', 'PROMO_ITEMS: 3 rows deleted by cascade for SKU-{n}']] },
        { label: 'Catch the error with On Error Continue and commit', ok: false, note: 'The offset moves on, but the SKU keeps its price for ever, which is the same stale data the delete was meant to remove.' },
        { label: 'Disable the PROMO_ITEMS_FK constraint', ok: false, note: 'Promotion rows then point at SKUs that do not exist. The error is gone and the data is not right.' },
      ],
      deployed: [['INFO', 'price-consumerFlow: tombstone for SKU-{n}, row marked inactive, offset committed']],
      lesson: 'The first fix made the delete run, and the database then showed what else depends on the row. When a message means remove, find out who else holds a reference before you choose between a delete and a flag.',
    },
    runbook: {
      quick: 'Remove the SKU by hand, stop the consumer, move that partition past the tombstone (--reset-offsets --shift-by 1), and start it.',
      permanent: 'Treat a null value as a delete of the key: a Choice on the payload, a DELETE by attributes.key, then the commit. Keep the merge for the other records and keep real errors propagating.',
      where: ['src/main/mule/price-consumer.xml: the Choice and the DELETE in price-consumerFlow'],
      prevent: ['Document on every compacted topic that a null value is a delete and how the consumer handles it', 'A test in the project with a record that has a key and a null value'],
    },
  },

  {
    id: 'kafka-read-uncommitted-aborted',
    title: 'Records from aborted transactions are processed',
    severity: 'P2',
    error: 'No error: 214 shipments exist in the warehouse system that the manifest service never completed',
    symptom: 'The warehouse has shipments with no real manifest behind them. Bayline Carriers says those manifests were rolled back.',
    story:
      'Bayline Carriers writes each manifest to manifests.v2 inside a Kafka transaction together with its own database update. When its database write fails, it aborts the transaction and writes the manifest again in a new one. manifest-kafka-consumer reads the topic with the default isolation level, read_uncommitted, so it also receives the records of the aborted transactions. During a database slow down at Bayline 214 manifests were aborted and written again, and the warehouse now has 214 shipments that exist twice with different ids, or never existed.',
    app: 'manifest-kafka-consumer',
    flow: {
      name: 'manifest-consumerFlow',
      steps: [
        ['src', 'Kafka Message listener', 'manifests.v2, default isolation read_uncommitted'],
        ['map', 'Transform Message', 'manifest to shipment rows'],
        ['db', 'Database Insert', 'WMS SHIPMENT'],
        ['commit', 'Kafka Commit', 'after the insert'],
      ],
      handler: null,
      after: [
        ['src', 'Kafka Message listener', 'manifests.v2, isolation.level read_committed'],
        ['map', 'Transform Message', 'manifest to shipment rows'],
        ['db', 'Database Insert', 'WMS SHIPMENT'],
        ['commit', 'Kafka Commit', 'after the insert'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'ghost', label: 'Shipments from aborted transactions', start: 214, broken: 12, patched: -40, fixed: -300 },
      { id: 'aborted', label: 'Aborted transactions read by the consumer', start: 214, broken: 12, patched: 0, fixed: -300 },
    ],
    logs: {
      start: [
        ['INFO', 'manifest-consumerFlow: manifests.v2-1@{n} MF-{n} inserted as shipment SH-{n}'],
        ['WARN', 'WMS: shipment SH-{n} has no matching manifest in the manifest service'],
      ],
      broken: [
        ['INFO', 'manifest-consumerFlow: manifests.v2-1@{n} MF-{n} inserted as shipment SH-{n}'],
        ['WARN', 'WMS: shipment SH-{n} has no matching manifest in the manifest service'],
        ['INFO', 'manifest-consumerFlow: manifests.v2-1@{n} MF-{n} inserted as shipment SH-{n} (same manifest, written again after an abort)'],
      ],
      patched: [['INFO', 'wms-cleanup: shipment SH-{n} cancelled, no manifest in the manifest service']],
      fixed: [['INFO', 'manifest-consumerFlow: manifests.v2-1@{n} MF-{n} inserted as shipment SH-{n}, transaction committed']],
    },
    evidence: [
      { title: 'kafka-console-consumer --topic manifests.v2 --partition 1 --isolation-level read_committed (count)', text: 'Records read: 5,812\n\nThe same range with --isolation-level read_uncommitted: 6,026\nDifference: 214 records of aborted transactions' },
      { title: 'Bayline manifest service log', text: '01:12:40 database timeout, aborting transaction manifest-writer-1 (MF-90412)\n01:12:41 MF-90412 written again in a new transaction, committed' },
      { title: 'The consumer and the flow in manifest-consumer.xml', text: COMMITTED_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'The warehouse has 214 shipments with no real manifest behind them. The carrier says those manifests were rolled back.',
        why: 'The carrier writes manifests inside a Kafka transaction and cancels it when its own database fails. The app reads every record, including those of cancelled transactions, because it uses the default setting.',
        goal: 'Find the setting that decides which records the app receives, then change the connection so it reads only committed transactions.',
      },
      terms: [
        ['Transaction', 'A group of records that are all kept or all cancelled together.'],
        ['Aborted transaction', 'A transaction the writer cancelled. Its records stay on the topic, marked as not valid.'],
        ['isolation.level', 'A consumer setting. read_uncommitted gives every record. read_committed gives only the records of finished transactions.'],
        ['Ghost shipment', 'A shipment in the warehouse that came from a cancelled manifest and should not exist.'],
        ['Consumer property', 'An extra Kafka setting added to the connection by name and value.'],
      ],
      tools: [
        { id: 'count', title: 'Count the records with two isolation levels', relevant: true, text: 'partition 1, read_committed:     5,812 records\npartition 1, read_uncommitted:   6,026 records\nDifference: 214 records of aborted transactions', says: 'The topic holds 214 records that belong to cancelled transactions. A consumer sees them unless it asks not to.' },
        { id: 'carrier', title: 'Log of the carrier manifest service', relevant: true, text: '01:12:40 database timeout, aborting transaction manifest-writer-1 (MF-90412)\n01:12:41 MF-90412 written again in a new transaction, committed', says: 'The carrier cancels and writes again on purpose. The first copy is the one the warehouse should never see.' },
        { id: 'xml', title: 'The consumer in manifest-consumer.xml', relevant: true, text: 'kafka:consumer-plaintext-connection  autoOffsetReset="EARLIEST"\nno consumer-properties\nisolation.level not set, so the default read_uncommitted', says: 'Nothing in the connection asks for committed records only. The default gives everything.' },
        { id: 'db', title: 'Warehouse database: health', relevant: false, text: 'Insert time p95: 20 ms\nFailed inserts: 0\nDisk: 55% used', says: 'Every insert worked. The database wrote exactly what it was given.' },
        { id: 'lag', title: 'Kafka tool: lag of the group', relevant: false, text: 'kafka-consumer-groups --describe --group manifest-consumer\nLAG 0 on all partitions', says: 'The consumer is fully caught up. It reads everything, which includes the cancelled records.' },
        { id: 'brokers', title: 'Kafka brokers: health', relevant: false, text: '3 of 3 brokers UP\nUnder replicated partitions: 0\nTransaction coordinator: ok', says: 'The cluster and its transactions work. Aborted transactions are a normal result, not a fault.' },
      ],
      edit: {
        hints: [
          'The consumer receives records of cancelled transactions because nothing tells it to skip them.',
          'Add a consumer property to the connection. It names the isolation level.',
          'Add kafka:consumer-properties with a kafka:consumer-property, key isolation.level and value read_committed. Keep autoOffsetReset as it is.',
        ],
        template: `<kafka:consumer-config name="Manifest_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="[[reset|EARLIEST]]">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="manifests.v2"/>
    </kafka:topic-patterns>
[[iso|]]
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="manifest-consumerFlow">
  <kafka:message-listener config-ref="Manifest_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Manifest to shipment rows"/>
  <db:insert config-ref="WMS_DB">...</db:insert>
  <kafka:commit config-ref="Manifest_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>
[[cmt|<!-- The Bayline manifest service writes manifests.v2 inside Kafka transactions (transactional.id manifest-writer-1) and aborts a transaction when its own database write fails. This consumer sets nothing for isolation.level, so it uses the default read_uncommitted. -->]]`,
        pass: {
          iso: '<kafka:consumer-properties> <kafka:consumer-property key="isolation.level" value="read_committed"/> </kafka:consumer-properties>',
          cmt: ' ',
        },
        fields: {
          reset: { accept: (v) => /^earliest$/i.test(v), note: 'Leave autoOffsetReset as EARLIEST. A new group must start at the oldest record.' },
          iso: { accept: (v) => /^<kafka:consumer-properties>[\s\S]*key\s*=\s*["']isolation\.level["']\s+value\s*=\s*["']read_committed["'][\s\S]*<\/kafka:consumer-properties>$/.test(v), note: 'The connection has no isolation.level, so it receives records of aborted transactions. Add the consumer property with the value read_committed.' },
          cmt: { accept: (v) => v === '', note: 'The old comment says the consumer uses the default read_uncommitted, which is no longer true. Remove it.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'manifest-consumerFlow: manifests.v2-1@5120 MF-90412 inserted as shipment SH-3301 (same manifest, written again after an abort)'],
          ['WARN', 'WMS: shipment SH-3301 has no matching manifest in the manifest service'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Ask Bayline for the list of aborted manifests and cancel those shipments through the warehouse API', ok: true, note: 'The warehouse is clean again. The consumer still reads the aborted records, so the next database timeout at Bayline creates new ones.', log: [['INFO', 'Bayline: list of 214 aborted manifest ids received'], ['INFO', 'wms-cleanup: 214 shipments cancelled']] },
        { label: 'Restart manifest-kafka-consumer', ok: false, note: 'The restart changes nothing about which records the consumer receives. It reads the aborted records again if it is moved back, and receives new ones as they come.', log: [['INFO', 'Application restarted'], ['WARN', 'WMS: shipment SH-{n} has no matching manifest in the manifest service']] },
        { label: 'Reset the group offsets to the start of the topic and replay it', ok: false, note: 'The replay reads the aborted records again with the same isolation level. The warehouse gets more copies, not fewer.' },
      ],
      relapse: 9,
      back: [['WARN', 'Bayline: database timeout, transaction manifest-writer-1 aborted (MF-91077)'], ['WARN', 'WMS: shipment SH-{n} has no matching manifest'], ['WARN', 'Ghost shipments are back: the consumer still reads records of aborted transactions.']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Manifest_Consumer connection, the consumer properties',
      lang: 'xml',
      before: COMMITTED_BEFORE,
      options: [
        {
          label: 'Set the consumer property isolation.level to read_committed',
          ok: true,
          note: 'With read_committed the consumer only receives records of transactions that were committed. Records of an aborted transaction are never delivered, and the consumer waits at an open transaction until it is committed or aborted. The consumer sees the topic as the manifest service meant it, so no filter in the flow is needed.',
          after: `<kafka:consumer-config name="Manifest_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="manifests.v2"/>
    </kafka:topic-patterns>
    <kafka:consumer-properties>
      <kafka:consumer-property key="isolation.level" value="read_committed"/>
    </kafka:consumer-properties>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="manifest-consumerFlow">
  <kafka:message-listener config-ref="Manifest_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Manifest to shipment rows"/>
  <db:insert config-ref="WMS_DB">...</db:insert>
  <kafka:commit config-ref="Manifest_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>`,
        },
        {
          label: 'Add an idempotent check on the manifest id before the insert',
          ok: false,
          note: 'It blocks a manifest id that was already inserted, which helps with the same manifest written twice. But the first copy that was aborted is the one inserted, and the real one is then skipped as a duplicate. The consumer cannot tell which copy was committed.',
          after: `<kafka:consumer-config name="Manifest_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="manifests.v2"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="manifest-consumerFlow">
  <kafka:message-listener config-ref="Manifest_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <idempotent-message-validator idExpression="#[payload.manifestId]"
      objectStore="seen-manifests"/>
  <ee:transform doc:name="Manifest to shipment rows"/>
  <db:insert config-ref="WMS_DB">...</db:insert>
  <kafka:commit config-ref="Manifest_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>`,
        },
        {
          label: 'Set transactional.id on the consumer to match the manifest service',
          ok: false,
          note: 'transactional.id is a producer setting. A consumer has no use for it and it does not change which records are delivered. Isolation is set with isolation.level on the consumer.',
          after: `<kafka:consumer-config name="Manifest_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="manifests.v2"/>
    </kafka:topic-patterns>
    <kafka:consumer-properties>
      <kafka:consumer-property key="transactional.id" value="manifest-writer-1"/>
    </kafka:consumer-properties>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="manifest-consumerFlow">
  <kafka:message-listener config-ref="Manifest_Consumer" ackMode="MANUAL"
      outputMimeType="application/json"/>
  <set-variable variableName="commitKey"
      value="#[attributes.consumerCommitKey]"/>
  <ee:transform doc:name="Manifest to shipment rows"/>
  <db:insert config-ref="WMS_DB">...</db:insert>
  <kafka:commit config-ref="Manifest_Consumer"
      commitKey="#[vars.commitKey]"/>
</flow>`,
        },
        {
          label: 'Use ackMode AUTO so the consumer commits sooner',
          ok: false,
          note: 'The ack mode decides when the consumer offset is committed. It has no effect on whether a record from an aborted transaction is delivered to the flow.',
          after: `<kafka:consumer-config name="Manifest_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="manifests.v2"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>

<flow name="manifest-consumerFlow">
  <kafka:message-listener config-ref="Manifest_Consumer" ackMode="AUTO"
      outputMimeType="application/json"/>
  <ee:transform doc:name="Manifest to shipment rows"/>
  <db:insert config-ref="WMS_DB">...</db:insert>
</flow>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Bayline: database timeout, transaction manifest-writer-1 aborted (MF-92001)'],
      ['INFO', 'manifest-consumerFlow: MF-92001 aborted copy not delivered, the committed copy inserted as shipment SH-{n}'],
      ['INFO', 'wms-reconcile: shipments and committed manifests match, 0 ghost shipments'],
    ],
    cause: 'A transactional producer writes the records to the topic before it decides to commit or abort. The consumer default is isolation.level read_uncommitted, so it receives every record, including those of transactions that were later aborted. The aborted copies were inserted as shipments. Only read_committed hides them.',
    second: {
      title: 'The same manifest is committed twice by the writer',
      symptom: 'Aborted manifests are gone. But 31 manifests now have their shipments twice in the warehouse system, and both copies come from committed transactions.',
      error: 'No error: 31 manifests have two sets of shipment rows in the warehouse system',
      log: [
        ['INFO', 'Manifest_Consumer: isolation.level read_committed, 3 aborted transactions skipped'],
        ['INFO', 'manifest-consumerFlow: manifest MF-{n} inserted from manifests.v2-1@{n}'],
        ['INFO', 'manifest-consumerFlow: manifest MF-{n} inserted from manifests.v2-1@{n}, a later offset'],
        ['WARN', 'WMS_DB: 2 sets of rows for manifest MF-{n}, both from committed transactions'],
      ],
      causes: [
        { label: 'The consumer is back on read_uncommitted, so aborted records get through.', ok: false },
        { label: 'The consumer reads the aborted records because of the control markers.', ok: false },
        { label: 'The Bayline writer retries a manifest in a new transaction after an abort, and both transactions committed.', ok: true },
        { label: 'The group is rebalancing and the same offset is read twice.', ok: false },
      ],
      fixWhere: 'src/main/mule/manifest-consumer.xml: the Database insert of manifest-consumerFlow',
      fix: [
        { label: 'Ask Bayline to stop retrying aborted manifests', ok: false, note: 'They retry on purpose so no manifest is lost. A second delivery of the same manifest is normal, and the consumer has to cope with it.' },
        { label: 'Delay every insert by 60 seconds to wait for a second copy', ok: false, note: 'There is no limit on how late the second copy comes, and every shipment is 60 seconds late for nothing.' },
        { label: 'Delete the duplicate rows with a nightly job', ok: false, note: 'The warehouse works with both copies until the job runs, and the job has to guess which copy is right.', log: [['INFO', 'WMS_DB: cleanup job scheduled for 02:00']] },
        { label: 'Use a MERGE on manifest id and parcel id in the insert, so a second committed copy updates the rows and adds none', ok: true, note: 'The second copy finds the rows already there, so it changes nothing. The same code also copes with a redelivery after a rebalance.', log: [['INFO', 'manifest-consumerFlow: MERGE on manifest id and parcel id']] },
      ],
      deployed: [['INFO', 'manifest-consumerFlow: manifest MF-{n} seen again from manifests.v2-1@{n}, MERGE added 0 rows']],
      lesson: 'read_committed removes the records that were rolled back, and it cannot remove a record that was written twice in committed transactions. Even with transactions, write the target so a second delivery adds nothing.',
    },
    runbook: {
      quick: 'Get the list of aborted manifests from the producer team and cancel those shipments. Do not replay the topic with the same settings.',
      permanent: 'When the producer uses transactions, the consumer sets isolation.level to read_committed in the consumer properties of the connection. Expect the consumer to wait for an open transaction, so watch for long transactions.',
      where: ['src/main/mule/global.xml: consumer-properties of the Manifest_Consumer connection'],
      prevent: ['Ask of every topic: does the producer use transactions? If yes, the consumer is read_committed', 'Reconcile shipments in the warehouse against committed manifests every day'],
    },
  },

  {
    id: 'kafka-single-bootstrap-broker',
    title: 'A restart fails while the one listed broker is being patched',
    severity: 'P1',
    error: '[Consumer clientId=price-kafka-consumer-0, groupId=price-consumer] Bootstrap broker kafka-1.example.com:9092 (id: -1 rack: null) disconnected',
    symptom: 'During a broker patch window a redeploy of the price consumer fails, and the app stays failed. The cluster itself is healthy: two of the three brokers are up.',
    story:
      'Brightmart runs a Kafka cluster with three brokers. The prod config of price-kafka-consumer lists one bootstrap server, kafka-1.example.com:9092, copied from dev where the cluster has one broker. At 02:00 the platform team patches kafka-1 for 25 minutes. A deploy of price-kafka-consumer at 02:10 and a worker restart at 02:15 cannot fetch metadata from the one address they know. Both stay failed until 02:30 and no price is updated.',
    app: 'price-kafka-consumer',
    flow: {
      name: 'price-consumerFlow',
      steps: [
        ['src', 'Kafka Message listener', 'prices.v1, bootstrap kafka-1 only'],
        ['map', 'Transform Message', 'price event to row'],
        ['db', 'Database Update', 'PRICE_LIST'],
      ],
      handler: null,
      after: [
        ['src', 'Kafka Message listener', 'prices.v1, bootstrap kafka-1, kafka-2, kafka-3'],
        ['map', 'Transform Message', 'price event to row'],
        ['db', 'Database Update', 'PRICE_LIST'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'down', label: 'Minutes without price updates', start: 20, broken: 1, patched: -20, fixed: -30 },
      { id: 'failed', label: 'Apps failed to start', start: 1, broken: 0, patched: -1, fixed: -1 },
    ],
    logs: {
      start: [
        ['WARN', '[Consumer clientId=price-kafka-consumer-0] Connection to node -1 (kafka-1.example.com/10.20.4.11:9092) could not be established. Broker may not be available.'],
        ['ERROR', 'price-consumerFlow: KAFKA:CONNECTIVITY Failed to connect to the cluster, bootstrap broker kafka-1.example.com:9092 disconnected'],
      ],
      broken: [
        ['WARN', '[Consumer clientId=price-kafka-consumer-0] Bootstrap broker kafka-1.example.com:9092 (id: -1 rack: null) disconnected'],
        ['ERROR', 'Application price-kafka-consumer failed to start: message source price-consumerFlow cannot connect'],
        ['INFO', 'kafka-2 and kafka-3: healthy, ISR complete for prices.v1'],
      ],
      patched: [['INFO', '[Consumer clientId=price-kafka-consumer-0] Cluster ID: kc-2, discovered nodes kafka-1, kafka-2, kafka-3']],
      fixed: [['INFO', '[Consumer clientId=price-kafka-consumer-0] Cluster ID: kc-2, bootstrap used kafka-2.example.com:9092']],
    },
    evidence: [
      { title: 'Runtime Manager: price-kafka-consumer, last 30 minutes', text: '02:10  Deployment started\n02:11  Application failed to start\n02:15  Worker restart, failed to start\n02:30  kafka-1 back, application started on retry' },
      { title: 'Kafka cluster status', text: 'kafka-1  PATCHING (02:00 to 02:25)\nkafka-2  UP\nkafka-3  UP\nprices.v1  all partitions have a leader on kafka-2 or kafka-3' },
      { title: 'The consumer and the config', text: BOOT_BEFORE },
    ],
    guide: {
      plain: {
        happened: 'During the patch window of one broker, a redeploy and a restart of the price consumer fail and the app stays down. The cluster itself is healthy.',
        why: 'The production config lists only kafka-1 as the address to start from. While that broker is patched, the app has no other address to try.',
        goal: 'Find the single address in the config, then list all three brokers, each one from its own property.',
      },
      terms: [
        ['Bootstrap server', 'An address the client contacts first. From it the client learns all the brokers of the cluster.'],
        ['Broker', 'One Kafka server in the cluster.'],
        ['Metadata', 'The list of brokers and partitions that Kafka sends to a client after it connects.'],
        ['Patch window', 'A planned time when an operator updates and restarts a server.'],
        ['Property file', 'A config file for one environment, with values such as addresses.'],
      ],
      tools: [
        { id: 'rm', title: 'Runtime Manager: price-kafka-consumer, last 30 minutes', relevant: true, text: '02:10  Deployment started\n02:11  Application failed to start\n02:15  Worker restart, failed to start\n02:30  kafka-1 back, started on retry', says: 'The app fails every start while kafka-1 is down and starts when it returns.' },
        { id: 'cluster', title: 'Kafka cluster status', relevant: true, text: 'kafka-1   PATCHING (02:00 to 02:25)\nkafka-2   UP\nkafka-3   UP\nprices.v1: every partition has a leader on kafka-2 or kafka-3', says: 'Two brokers are up and hold all the data. The cluster could serve the app.' },
        { id: 'config', title: 'The config file and the connection', relevant: true, text: 'config-prod.yaml   kafka.bootstrap: kafka-1.example.com:9092\nkafka:bootstrap-servers has one entry\nconfig-dev.yaml also lists one broker (the dev cluster has one)', says: 'Prod has one address, copied from dev. The app knows no other broker when it starts.' },
        { id: 'db', title: 'Database: PRICE_LIST', relevant: false, text: 'Update time p95: 8 ms\nFailed updates: 0\nConnections: 5 of 40', says: 'The database is healthy. The app never gets as far as writing.' },
        { id: 'net', title: 'Network and DNS', relevant: false, text: 'kafka-1.example.com resolves to 10.20.4.11\nkafka-2 and kafka-3 reachable, 2 ms', says: 'The names resolve and the other brokers answer. The network is not the cause.' },
        { id: 'access', title: 'Access settings', relevant: false, text: 'Connection type: plaintext, port 9092\nNo user or password configured\nFirewall: open to all three brokers', says: 'Nothing blocks the app. It can reach every broker, it only does not know their addresses.' },
      ],
      edit: {
        hints: [
          'The client needs only one address that answers, but it can try only the addresses it has.',
          'List all three brokers, each value read from its own property, and show the three properties in the comment.',
          'kafka.bootstrap.1, kafka.bootstrap.2 and kafka.bootstrap.3 as bootstrap-server values, and a config-prod.yaml comment that lists those three properties.',
        ],
        template: `<kafka:consumer-config name="Price_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server [[b1|value="\${kafka.bootstrap}"/>]]
    [[b2|]]
    [[b3|]]
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="prices.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>
[[cmt|<!-- config-prod.yaml: kafka.bootstrap: "kafka-1.example.com:9092" The cluster has three brokers: kafka-1, kafka-2 and kafka-3. config-dev.yaml lists a single broker too: the dev cluster has one. -->]]`,
        pass: {
          b1: 'value="${kafka.bootstrap.1}"/>',
          b2: '<kafka:bootstrap-server value="${kafka.bootstrap.2}"/>',
          b3: '<kafka:bootstrap-server value="${kafka.bootstrap.3}"/>',
          cmt: '<!-- config-prod.yaml: kafka.bootstrap.1: "kafka-1.example.com:9092" kafka.bootstrap.2: "kafka-2.example.com:9092" kafka.bootstrap.3: "kafka-3.example.com:9092" config-dev.yaml: all three point to kafka-dev.example.com:9092 -->',
        },
        fields: {
          b1: { accept: (v) => /^value\s*=\s*["']\$\{\s*kafka\.bootstrap\.\w+\s*\}["']\s*\/>$/.test(v), note: 'One address is not enough. Start with the first of three properties, kafka.bootstrap.1.' },
          b2: { accept: (v) => /^<kafka:bootstrap-server\s+value\s*=\s*["']\$\{\s*kafka\.bootstrap\.\w+\s*\}["']\s*\/>$/.test(v), note: 'Add a second bootstrap server, read from its own property.' },
          b3: { accept: (v) => /^<kafka:bootstrap-server\s+value\s*=\s*["']\$\{\s*kafka\.bootstrap\.\w+\s*\}["']\s*\/>$/.test(v), note: 'Add a third bootstrap server, read from its own property.' },
          cmt: { accept: (v) => /^<!--[\s\S]*-->$/.test(v) && /kafka\.bootstrap\.1/.test(v) && /kafka\.bootstrap\.2/.test(v) && /kafka\.bootstrap\.3/.test(v), note: 'The comment must show the three properties that the config file needs, one for each broker.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', '[Consumer clientId=price-kafka-consumer-0] Bootstrap broker kafka-1.example.com:9092 (id: -1 rack: null) disconnected'],
          ['ERROR', 'Application price-kafka-consumer failed to start: message source price-consumerFlow cannot connect'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Change kafka.bootstrap in the prod properties to kafka-2.example.com:9092 and redeploy', ok: true, note: 'The consumer starts through kafka-2, learns the whole cluster from it, and prices flow again. It is still one address: when kafka-2 is patched, the next restart fails the same way.', log: [['INFO', 'kafka.bootstrap set to kafka-2.example.com:9092'], ['INFO', 'Application started']] },
        { label: 'Restart price-kafka-consumer', ok: false, note: 'The restart connects to the same one address and the broker behind it is still being patched.', log: [['INFO', 'Application restarted'], ['ERROR', 'price-consumerFlow: KAFKA:CONNECTIVITY bootstrap broker kafka-1.example.com:9092 disconnected']] },
        { label: 'Scale price-kafka-consumer to 2 workers', ok: false, note: 'A new worker has the same one bootstrap address and fails to connect the same way. The healthy worker, if any, was already connected through metadata.', log: [['INFO', 'Scaling price-kafka-consumer to 2 workers'], ['ERROR', 'price-consumerFlow: KAFKA:CONNECTIVITY bootstrap broker kafka-1.example.com:9092 disconnected']] },
      ],
      relapse: 9,
      back: [['INFO', '02:00 Next patch window: kafka-2 restarts'], ['ERROR', 'price-consumerFlow: KAFKA:CONNECTIVITY bootstrap broker kafka-2.example.com:9092 disconnected'], ['WARN', 'The failure is back: the config still names one broker and a restart in its window cannot start.']],
    },
    permanent: {
      file: 'src/main/mule/global.xml and config-prod.yaml',
      where: 'Anypoint Studio: the bootstrap servers of Price_Consumer, and the property file of each environment',
      lang: 'xml',
      before: BOOT_BEFORE,
      options: [
        {
          label: 'List all three brokers as bootstrap servers, with the list in a property per environment',
          ok: true,
          note: 'The client only needs one address that answers. It tries the list in turn, gets the full broker list from the first one that responds, and uses that from then on. With three listed, a restart works with any one broker down. The property keeps dev at one and prod at three without a change to the XML.',
          after: `<kafka:consumer-config name="Price_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap.1}"/>
      <kafka:bootstrap-server value="\${kafka.bootstrap.2}"/>
      <kafka:bootstrap-server value="\${kafka.bootstrap.3}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="prices.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>
<!-- config-prod.yaml:
     kafka.bootstrap.1: "kafka-1.example.com:9092"
     kafka.bootstrap.2: "kafka-2.example.com:9092"
     kafka.bootstrap.3: "kafka-3.example.com:9092"
     config-dev.yaml: all three point to kafka-dev.example.com:9092 -->`,
        },
        {
          label: 'Lower the reconnect backoff so the client retries kafka-1 faster',
          ok: false,
          note: 'The client still knows only kafka-1 and the broker is down for 25 minutes. Faster retries to a down broker do not make it come back sooner.',
          after: `<kafka:consumer-config name="Price_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="prices.v1"/>
    </kafka:topic-patterns>
    <kafka:consumer-properties>
      <kafka:consumer-property key="reconnect.backoff.ms" value="50"/>
      <kafka:consumer-property key="reconnect.backoff.max.ms" value="500"/>
    </kafka:consumer-properties>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>`,
        },
        {
          label: 'Add a reconnect-forever strategy so the app starts and keeps trying',
          ok: false,
          note: 'The app deploys and waits for kafka-1 instead of failing, which is better than a failed status. But no price is read for the 25 minutes while two healthy brokers are available, and the single point of failure is still in the config.',
          after: `<kafka:consumer-config name="Price_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <reconnection failsDeployment="false">
      <reconnect-forever frequency="5000"/>
    </reconnection>
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="\${kafka.bootstrap}"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="prices.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>`,
        },
        {
          label: 'Move the single address to kafka-3 so it matches the busiest broker',
          ok: false,
          note: 'It is the same design with another name. Every broker is patched in its turn, and the restart that falls in the patch window of kafka-3 fails in the same way.',
          after: `<kafka:consumer-config name="Price_Consumer">
  <kafka:consumer-plaintext-connection groupId="\${kafka.groupId}"
      autoOffsetReset="EARLIEST">
    <kafka:bootstrap-servers>
      <kafka:bootstrap-server value="kafka-3.example.com:9092"/>
    </kafka:bootstrap-servers>
    <kafka:topic-patterns>
      <kafka:topic-pattern value="prices.v1"/>
    </kafka:topic-patterns>
  </kafka:consumer-plaintext-connection>
</kafka:consumer-config>`,
        },
      ],
    },
    retest: [
      ['INFO', '02:00 Platform patching: kafka-1 is stopped for 25 minutes'],
      ['INFO', 'Deploy of price-kafka-consumer 1.3.1: kafka-1 did not answer, bootstrap used kafka-2.example.com:9092, all 3 brokers discovered'],
      ['INFO', 'price-consumerFlow: started in 6 s, record prices.v1-2@{n} merged and committed'],
    ],
    cause: 'The bootstrap list is only used to find the cluster. It must have more than one address so that a restart works when one broker is down. The prod property was copied from dev where the cluster has one broker. The running app survived a broker outage because it already knew all three brokers from metadata, but an app that starts in the window only knows kafka-1.',
    second: {
      title: 'A real broker outage looks like a running app',
      symptom: 'Restarts work during a patch window now. But last night all brokers were unreachable for 3 hours, the app showed Running, and nobody was told while prices.v1 fell 56,000 records behind.',
      error: 'No error: price-kafka-consumer shows Running for 3 hours with no broker reachable and the lag on prices.v1 reaches 56,000',
      log: [
        ['INFO', 'Price_Consumer: bootstrap list kafka-1, kafka-2 and kafka-3 resolved'],
        ['WARN', 'Price_Consumer: no broker reachable, reconnect attempt 2,160, every 5 seconds, app status Running'],
        ['WARN', 'Runtime Manager: no alert fired, 0 failed deployments, 0 errors in the last 3 hours'],
      ],
      causes: [
        { label: 'The bootstrap list is wrong again and the app cannot find the brokers.', ok: false },
        { label: 'The brokers reject the group because of a TLS problem.', ok: false },
        { label: 'The connection retries for ever with no limit and nothing alerts, so a lasting outage looks like a running app.', ok: true },
        { label: 'The consumer was thrown out of the group and is waiting for a rebalance.', ok: false },
      ],
      fixWhere: 'src/main/mule/global.xml: the reconnection of the Price_Consumer connection, and an alert in Anypoint Monitoring',
      fix: [
        { label: 'Add a fourth broker address to the bootstrap list', ok: false, note: 'All the brokers in the list were unreachable, so a fourth address makes no difference when the whole cluster is out.', log: [['INFO', 'Price_Consumer: bootstrap list of 4 brokers']] },
        { label: 'Set the reconnection to frequency 15000 and count 20 with blocking false, and alert on the lag of price-consumer', ok: true, note: 'After 5 minutes the connection gives up and the app shows as failed, and the lag alert fires before the data is hours old. A person is told about a lasting outage while a short patch window is still covered by the retries.', log: [['INFO', 'Price_Consumer: reconnection count 20, lag alert at 5,000']] },
        { label: 'Restart the app every night with a scheduled job', ok: false, note: 'A restart does not tell anyone about an outage and it stops the consumer during the day for nothing.' },
        { label: 'Add a /health endpoint that answers 200', ok: false, note: 'The endpoint answers 200 while the consumer is disconnected, because it does not look at the connection.' },
      ],
      deployed: [['INFO', 'Price_Consumer: gave up after 20 attempts, app shown as failed, alert sent to the on-call team']],
      lesson: 'The first fix made the app survive a short outage by retrying, and a retry with no limit also hides a long outage. Give every reconnection an end and an alert, and watch the lag, not only the app status.',
    },
    runbook: {
      quick: 'Point the bootstrap property at a broker that is up and redeploy. This works only until that broker is patched.',
      permanent: 'List at least two, preferably all, brokers as bootstrap servers in prod, and keep the list in a property for each environment, not in the XML. Test a restart with one broker stopped.',
      where: ['src/main/mule/global.xml: the bootstrap-servers of every Kafka consumer and producer config', 'config-prod.yaml and the other property files: one entry per broker'],
      prevent: ['Review rule: a prod bootstrap list with one entry is a finding', 'Include a restart of one app in every broker patch test'],
    },
  },
]
