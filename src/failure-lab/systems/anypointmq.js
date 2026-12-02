// Anypoint MQ failures: what goes wrong in a Mule flow that publishes to or subscribes from an Anypoint MQ queue, and
// the change to the flow, the subscriber or the queue settings that stops it for good. Shape: see sftp.js.

const SUB_AUTO = `<flow name="orders-consumeFlow">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ"
      destination="orders-queue" acknowledgementMode="AUTO"/>
  <ee:transform doc:name="Order to WMS"/>
  <http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>
  <error-handler>
    <on-error-continue type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-continue>
  </error-handler>
</flow>`

export default [
  {
    id: 'anypointmq-auto-ack-loss',
    title: 'Failed orders are acknowledged and lost',
    severity: 'P1',
    error: 'HTTP:SERVICE_UNAVAILABLE: HTTP POST on resource /v1/orders failed: service unavailable (503)',
    symptom: 'The warehouse API was down for 40 minutes. The queue is empty, and 214 orders never reached the warehouse.',
    story:
      'Northwind Supplies publishes every web order to orders-queue. orders-mq-consumer takes each message and posts it to the warehouse API. Tonight the warehouse API was in maintenance from 01:20 to 02:00. The consumer logged 214 errors, yet orders-queue shows 0 messages in flight and the warehouse has none of those orders.',
    app: 'orders-mq-consumer',
    flow: {
      name: 'orders-consumeFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'orders-queue, acknowledgementMode AUTO'],
        ['map', 'Transform Message', 'order to WMS JSON'],
        ['wms', 'HTTP Request', 'POST /v1/orders on the warehouse API'],
      ],
      handler: ['On Error Continue', 'ANY: logs the error'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'orders-queue, acknowledgementMode MANUAL'],
        ['map', 'Transform Message', 'order to WMS JSON'],
        ['wms', 'HTTP Request', 'POST /v1/orders on the warehouse API'],
        ['ack', 'Anypoint MQ Ack', 'only after the warehouse said 201'],
      ],
      handlerAfter: ['On Error Propagate', 'Anypoint MQ Nack: the message goes back to the queue'],
    },
    failAt: 'wms',
    metrics: [
      { id: 'lost', label: 'Orders acknowledged but not in the warehouse', start: 214, broken: 3, patched: -10, fixed: -10 },
      { id: 'errors', label: 'Errors in the last 5 minutes', start: 20, broken: 1, patched: -4, fixed: -4 },
      { id: 'waiting', label: 'Messages kept in orders-queue for a retry', start: 0, broken: 0, patched: 0, fixed: 0, retest: 18 },
    ],
    logs: {
      start: [
        ['ERROR', 'orders-consumeFlow: HTTP:SERVICE_UNAVAILABLE POST /v1/orders returned 503, order NW-{n}'],
        ['INFO', 'Anypoint MQ: message {id} acknowledged (flow completed)'],
      ],
      broken: [
        ['ERROR', 'orders-consumeFlow: HTTP:SERVICE_UNAVAILABLE POST /v1/orders returned 503, order NW-{n}'],
        ['INFO', 'Anypoint MQ: message {id} acknowledged (flow completed)'],
      ],
      patched: [['INFO', 'orders-replay: order NW-{n} published again to orders-queue, warehouse returned 201']],
      fixed: [['INFO', 'orders-consumeFlow: order NW-{n} posted, warehouse returned 201, message acknowledged']],
    },
    evidence: [
      { title: 'Anypoint MQ: orders-queue', text: 'Messages in queue: 0\nMessages in flight: 0\nMessages received last hour: 1,402' },
      { title: 'The flow in orders-consume.xml', text: SUB_AUTO },
      { title: 'Warehouse API status page', text: '01:20 Planned maintenance started, API returns 503\n02:00 Maintenance finished' },
    ],
    quick: {
      options: [
        { label: 'Take the 214 order numbers from the error log and publish them again from the order system', ok: true, note: 'The orders reach the warehouse. Check the warehouse first for any that did get in, so none is sent twice. The next outage loses orders again.', log: [['INFO', 'orders-replay: 214 order ids read from the error log'], ['INFO', 'orders-replay: publishing to orders-queue']] },
        { label: 'Restart orders-mq-consumer', ok: false, note: 'The messages were acknowledged, so Anypoint MQ deleted them. There is nothing left in the queue to read again.', log: [['INFO', 'Application restarted'], ['INFO', 'Anypoint MQ: orders-queue, 0 messages']] },
        { label: 'Look for the orders in the dead letter queue', ok: false, note: 'A message only goes to a dead letter queue when it is not acknowledged. These were acknowledged as a success.' },
      ],
      relapse: 10,
      back: [['ERROR', 'orders-consumeFlow: HTTP:CONNECTIVITY Connection refused, warehouse API restarting'], ['INFO', 'Anypoint MQ: message acknowledged (flow completed)'], ['WARN', 'Orders are lost again: the flow still acknowledges a message whatever happened to it.']],
    },
    permanent: {
      file: 'src/main/mule/orders-consume.xml',
      where: 'Anypoint Studio: the subscriber and the error handler of orders-consumeFlow',
      lang: 'xml',
      before: SUB_AUTO,
      options: [
        {
          label: 'Acknowledge by hand after the warehouse accepts the order, nack on error',
          ok: true,
          note: 'With MANUAL mode nothing is acknowledged until the ack operation runs, and it runs only after a 201. On a failure the nack puts the message back in the queue for the next try, and the queue\'s dead letter queue catches the ones that never work.',
          after: `<flow name="orders-consumeFlow">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ"
      destination="orders-queue" acknowledgementMode="MANUAL"/>
  <ee:transform doc:name="Order to WMS"/>
  <http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>
  <anypoint-mq:ack config-ref="Anypoint_MQ"
      ackToken="#[attributes.ackToken]"/>
  <error-handler>
    <on-error-propagate type="ANY">
      <logger level="WARN" message="#['nack ' ++ attributes.messageId]"/>
      <anypoint-mq:nack config-ref="Anypoint_MQ"
          ackToken="#[attributes.ackToken]"/>
    </on-error-propagate>
  </error-handler>
</flow>`,
        },
        {
          label: 'Use acknowledgementMode IMMEDIATE so messages are handled faster',
          ok: false,
          note: 'IMMEDIATE acknowledges the message as soon as it arrives, before the warehouse call. Every failure is still lost, and now a crash in the middle loses them too.',
          after: `<flow name="orders-consumeFlow">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ"
      destination="orders-queue" acknowledgementMode="IMMEDIATE"/>
  <ee:transform doc:name="Order to WMS"/>
  <http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>
  <error-handler>
    <on-error-continue type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-continue>
  </error-handler>
</flow>`,
        },
        {
          label: 'Wrap the HTTP request in until-successful, 3 retries 10 seconds apart',
          ok: false,
          note: 'Three tries over 30 seconds do not outlast a 40 minute outage. After the last try On Error Continue still ends the flow as a success, so AUTO acknowledges the message and it is gone.',
          after: `<flow name="orders-consumeFlow">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ"
      destination="orders-queue" acknowledgementMode="AUTO"/>
  <ee:transform doc:name="Order to WMS"/>
  <until-successful maxRetries="3" millisBetweenRetries="10000">
    <http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>
  </until-successful>
  <error-handler>
    <on-error-continue type="ANY">
      <logger level="ERROR" message="#[error.description]"/>
    </on-error-continue>
  </error-handler>
</flow>`,
        },
      ],
    },
    retest: [
      ['ERROR', 'orders-consumeFlow: HTTP:SERVICE_UNAVAILABLE POST /v1/orders returned 503 (warehouse maintenance)'],
      ['WARN', 'orders-consumeFlow: nack message {id}, back in orders-queue'],
      ['INFO', 'Anypoint MQ: 18 messages waiting in orders-queue'],
      ['INFO', 'orders-consumeFlow: warehouse back, 18 orders posted and acknowledged'],
    ],
    cause: 'AUTO mode acknowledges the message when the flow ends without an error. On Error Continue turns every failure into a normal end, so each failed order was acknowledged and Anypoint MQ deleted it. The queue had no copy left to retry.',
    runbook: {
      quick: 'Find the failed order ids in the log, check which ones the warehouse has, and publish the missing ones again from the order system.',
      permanent: 'Use acknowledgementMode MANUAL: ack after the downstream call succeeds, nack in an On Error Propagate. Or keep AUTO and let errors propagate. Never end a failed message with On Error Continue unless you parked it somewhere first.',
      where: ['src/main/mule/orders-consume.xml: anypoint-mq:subscriber, anypoint-mq:ack and the error-handler'],
      prevent: ['Give every queue a dead letter queue so a message that keeps failing is kept, not looped or lost', 'Reconcile daily: orders published against orders in the warehouse'],
    },
  },

  {
    id: 'anypointmq-ack-timeout-duplicates',
    title: 'Slow invoices come back and post twice',
    severity: 'P2',
    error: 'No error: the same message is processed on two replicas',
    symptom: 'Large invoices take 90 seconds to post. Each one is delivered again after 60 seconds and booked twice.',
    story:
      'Bayline Carriers sends freight invoices to invoices-queue. invoices-mq-consumer runs on 2 replicas and posts each invoice to the finance API, which takes about 5 seconds for a small invoice and up to 90 seconds for a large one with 3,000 lines. Since month end the finance team sees large invoices booked twice.',
    app: 'invoices-mq-consumer',
    flow: {
      name: 'invoices-consumeFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'invoices-queue, ack timeout 60 s'],
        ['map', 'Transform Message', 'invoice to finance JSON'],
        ['post', 'HTTP Request', 'POST /invoices, up to 90 s'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'invoices-queue, ack timeout 10 min'],
        ['idem', 'Idempotent Message Validator', 'key: invoice number'],
        ['map', 'Transform Message', 'invoice to finance JSON'],
        ['post', 'HTTP Request', 'POST /invoices, up to 90 s'],
      ],
    },
    failAt: 'src',
    metrics: [
      { id: 'redelivered', label: 'Messages delivered again while still in work', start: 9, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'dupes', label: 'Invoices booked twice', start: 9, broken: 0.5, patched: -1, fixed: -1 },
    ],
    logs: {
      start: [
        ['INFO', 'replica-0 invoices-consumeFlow: invoice BC-{n}, 3120 lines, posting'],
        ['INFO', 'replica-1 invoices-consumeFlow: invoice BC-{n}, 3120 lines, posting (deliveryCount 2)'],
      ],
      broken: [
        ['INFO', 'replica-0 invoices-consumeFlow: invoice BC-{n}, 2875 lines, posting'],
        ['WARN', 'Anypoint MQ: ack timeout of 60000 ms reached for message {id}, message released'],
        ['INFO', 'replica-1 invoices-consumeFlow: invoice BC-{n}, 2875 lines, posting (deliveryCount 2)'],
        ['WARN', 'replica-0: anypoint-mq ack failed, the lock on message {id} expired'],
      ],
      patched: [['INFO', 'invoices-consumeFlow: invoice BC-{n}, 64 lines, posted in 4 s']],
      fixed: [['INFO', 'invoices-consumeFlow: invoice BC-{n} posted and acknowledged']],
    },
    evidence: [
      { title: 'Finance API: invoices received for BC-88412', text: '01:12:04 POST /invoices BC-88412 from replica-0, 201 after 87 s\n01:13:05 POST /invoices BC-88412 from replica-1, 201 after 84 s' },
      { title: 'The subscriber in invoices-consume.xml', text: '<anypoint-mq:subscriber config-ref="Anypoint_MQ"\n    destination="invoices-queue" acknowledgementMode="AUTO"\n    acknowledgementTimeout="60"\n    acknowledgementTimeoutUnit="SECONDS"/>' },
      { title: 'Message attributes of the second delivery', text: 'messageId: 7b1f0c2e\ndeliveryCount: 2' },
    ],
    quick: {
      options: [
        { label: 'Hold the large invoices in the finance team\'s manual queue and reverse the double postings', ok: true, note: 'The finance team reverses the second posting of each duplicate and keys the large invoices by hand tonight. Next month end the large invoices come back and post twice again.', log: [['INFO', 'Finance: 9 duplicate postings reversed'], ['INFO', 'Bayline: large invoices sent to the manual queue for tonight']] },
        { label: 'Scale invoices-mq-consumer to 1 replica', ok: false, note: 'With one replica the redelivered message is picked by the same app, or held in its prefetch buffer, and still posted a second time. The lock still expires at 60 seconds.' },
        { label: 'Purge invoices-queue', ok: false, note: 'Purging deletes every invoice waiting, the good ones too, and the next large invoice is posted twice all the same.' },
      ],
      relapse: 10,
      back: [['INFO', 'Month end: 40 large invoices in invoices-queue'], ['WARN', 'Anypoint MQ: ack timeout of 60000 ms reached for message, message released'], ['WARN', 'Large invoices post twice again: the lock is still shorter than the work.']],
    },
    permanent: {
      file: 'src/main/mule/invoices-consume.xml',
      where: 'Anypoint Studio: the subscriber of invoices-consumeFlow',
      lang: 'xml',
      before: `<anypoint-mq:subscriber config-ref="Anypoint_MQ"
    destination="invoices-queue" acknowledgementMode="AUTO"
    acknowledgementTimeout="60"
    acknowledgementTimeoutUnit="SECONDS"/>
<ee:transform doc:name="Invoice to finance"/>
<http:request config-ref="Finance_API" method="POST" path="/invoices"/>`,
      options: [
        {
          label: 'Set the ack timeout above the slowest invoice and add an idempotent check',
          ok: true,
          note: 'The lock now lasts 10 minutes, well above the 90 second worst case, so a message is not released while it is still in work. The idempotent validator on the invoice number, kept in a persistent object store, stops a second posting if a redelivery still happens after a crash.',
          after: `<anypoint-mq:subscriber config-ref="Anypoint_MQ"
    destination="invoices-queue" acknowledgementMode="AUTO"
    acknowledgementTimeout="\${mq.ackTimeoutMinutes}"
    acknowledgementTimeoutUnit="MINUTES">
  <anypoint-mq:subscriber-type>
    <anypoint-mq:prefetch maxLocalMessages="2"/>
  </anypoint-mq:subscriber-type>
</anypoint-mq:subscriber>
<idempotent-message-validator
    idExpression="#[payload.invoiceNumber]"
    objectStore="posted-invoices"/>
<ee:transform doc:name="Invoice to finance"/>
<http:request config-ref="Finance_API" method="POST" path="/invoices"/>`,
        },
        {
          label: 'Change acknowledgementMode to IMMEDIATE',
          ok: false,
          note: 'The duplicates stop because the message is acknowledged on arrival, but a finance API error or a restart now loses the invoice for good.',
          after: `<anypoint-mq:subscriber config-ref="Anypoint_MQ"
    destination="invoices-queue" acknowledgementMode="IMMEDIATE"/>
<ee:transform doc:name="Invoice to finance"/>
<http:request config-ref="Finance_API" method="POST" path="/invoices"/>`,
        },
        {
          label: 'Set a responseTimeout of 55 seconds on the HTTP request',
          ok: false,
          note: 'The large invoices now fail at 55 seconds, while the finance API may still book them. The message is retried and the invoice can still post twice, now with an error each time.',
          after: `<anypoint-mq:subscriber config-ref="Anypoint_MQ"
    destination="invoices-queue" acknowledgementMode="AUTO"
    acknowledgementTimeout="60"
    acknowledgementTimeoutUnit="SECONDS"/>
<ee:transform doc:name="Invoice to finance"/>
<http:request config-ref="Finance_API" method="POST" path="/invoices"
    responseTimeout="55000"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'Month end: invoice BC-{n}, 3400 lines, posting'],
      ['DEBUG', 'invoices-consumeFlow: still in work after 95 s, lock valid for 10 minutes'],
      ['INFO', 'invoices-consumeFlow: invoice BC-{n} posted in 97 s and acknowledged, delivered once'],
    ],
    cause: 'The acknowledgement timeout is the lock on a message. It was 60 seconds, shorter than the 90 seconds a large invoice takes. When it ran out Anypoint MQ released the message and the other replica took it and posted it again. Nothing in the flow checks whether an invoice was already posted.',
    runbook: {
      quick: 'Reverse the second postings and take the large invoices out of the automatic path for tonight.',
      permanent: 'Set acknowledgementTimeout above the slowest message with room to spare, keep the prefetch small so messages do not wait in a local buffer while their lock runs, and add an idempotent message validator on the business key.',
      where: ['src/main/mule/invoices-consume.xml: acknowledgementTimeout and subscriber-type of the subscriber', 'An object store named posted-invoices (persistent) for the idempotent check'],
      prevent: ['Log deliveryCount and alert when it is above 1 for normal traffic', 'Load test with the largest real message before go-live'],
    },
  },

  {
    id: 'anypointmq-poison-loop',
    title: 'One bad message loops forever',
    severity: 'P2',
    error: 'MULE:EXPRESSION: Unexpected character \'<\' at payload@[1:1], expected JSON',
    symptom: 'One message fails every few seconds with the same parse error. Its delivery count is in the thousands.',
    story:
      'orders-mq-consumer reads orders-queue. At 01:05 a partner test tool published an XML body to the JSON queue. The transform fails, the message goes back to the queue and comes again a few seconds later. orders-queue has no dead letter queue, so it has been tried 4,000 times and fills the log.',
    app: 'orders-mq-consumer',
    flow: {
      name: 'orders-consumeFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'orders-queue, AUTO'],
        ['map', 'Transform Message', 'JSON order to WMS JSON'],
        ['wms', 'HTTP Request', 'POST /v1/orders'],
      ],
      handler: ['On Error Propagate', 'ANY: message is nacked'],
    },
    failAt: 'map',
    metrics: [
      { id: 'tries', label: 'Delivery count of the bad message', start: 4000, broken: 40, patched: 0, fixed: 0 },
      { id: 'errors', label: 'Errors in the log (last 5 minutes)', start: 600, broken: 40, patched: -150, fixed: -150 },
      { id: 'dlq', label: 'Messages in orders-dlq', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [['ERROR', 'orders-consumeFlow: MULE:EXPRESSION Unexpected character \'<\' at payload@[1:1], message {id}, deliveryCount 4000']],
      broken: [
        ['ERROR', 'orders-consumeFlow: MULE:EXPRESSION Unexpected character \'<\' at payload@[1:1], deliveryCount {n}'],
        ['INFO', 'orders-consumeFlow: order NW-{n} posted, warehouse returned 201'],
      ],
      patched: [['INFO', 'orders-consumeFlow: order NW-{n} posted, warehouse returned 201']],
      fixed: [['INFO', 'orders-consumeFlow: order NW-{n} posted, warehouse returned 201']],
    },
    evidence: [
      { title: 'Anypoint MQ: orders-queue settings', text: 'Type: Standard\nDefault TTL: 7 days\nDefault lock TTL: 2 minutes\nDead letter queue: none\nMax deliveries: none' },
      { title: 'The bad message', text: 'messageId: 3e90a1b4\ndeliveryCount: 4012\nbody: <order><id>TEST-1</id></order>' },
    ],
    quick: {
      options: [
        { label: 'Take the bad message off the queue in the MQ console and keep a copy of it', ok: true, note: 'The loop stops and the log goes quiet. The next bad message loops in the same way, because the queue still has no limit.', log: [['INFO', 'MQ console: message 3e90a1b4 copied and deleted from orders-queue']] },
        { label: 'Restart orders-mq-consumer', ok: false, note: 'The message is still in the queue. The restarted app reads it within seconds and fails the same way.', log: [['INFO', 'Application restarted'], ['ERROR', 'orders-consumeFlow: MULE:EXPRESSION Unexpected character \'<\' at payload@[1:1]']] },
        { label: 'Purge orders-queue', ok: false, note: 'Purging removes the 300 good orders waiting behind it as well.' },
      ],
      relapse: 8,
      back: [['ERROR', 'orders-consumeFlow: MULE:EXPRESSION Unexpected end of input at payload@[1:812], deliveryCount 37'], ['WARN', 'A new bad message loops: the queue still has no dead letter queue.']],
    },
    permanent: {
      file: 'mq-config/orders-queue.json',
      where: 'Anypoint MQ: the settings of orders-queue, kept in the repository and applied by the pipeline through the MQ Admin API',
      lang: 'json',
      before: `{
  "queueId": "orders-queue",
  "fifo": false,
  "encrypted": true,
  "defaultTtl": 604800000,
  "defaultLockTtl": 120000
}`,
      options: [
        {
          label: 'Give orders-queue a dead letter queue after 5 deliveries',
          ok: true,
          note: 'After 5 failed deliveries Anypoint MQ moves the message to orders-dlq on its own. The loop ends, the message is kept for support, and an alert on orders-dlq depth tells someone to look.',
          after: `{
  "queueId": "orders-queue",
  "fifo": false,
  "encrypted": true,
  "defaultTtl": 604800000,
  "defaultLockTtl": 120000,
  "deadLetterQueueId": "orders-dlq",
  "maxDeliveries": 5
}`,
        },
        {
          label: 'Lower the default TTL to 1 hour so a stuck message expires',
          ok: false,
          note: 'The bad message loops for an hour before it vanishes, and good orders that wait through a long warehouse outage expire and vanish too.',
          after: `{
  "queueId": "orders-queue",
  "fifo": false,
  "encrypted": true,
  "defaultTtl": 3600000,
  "defaultLockTtl": 120000
}`,
        },
        {
          label: 'Raise the default lock TTL to 10 minutes so it retries less often',
          ok: false,
          note: 'A nack releases the message at once, so the lock does not slow the loop. Even if it did, the message would still be tried forever.',
          after: `{
  "queueId": "orders-queue",
  "fifo": false,
  "encrypted": true,
  "defaultTtl": 604800000,
  "defaultLockTtl": 600000
}`,
        },
      ],
    },
    retest: [
      ['ERROR', 'orders-consumeFlow: MULE:EXPRESSION Unexpected end of input at payload@[1:812], deliveryCount 5'],
      ['INFO', 'Anypoint MQ: message {id} moved to orders-dlq after 5 deliveries'],
      ['WARN', 'Alert: orders-dlq has 1 message, sent to integration-support'],
    ],
    cause: 'A message that can never be parsed fails the same way every time. On Error Propagate nacks it, so it goes back to the queue, and orders-queue has no dead letter queue or delivery limit to stop it. It is tried forever and takes a share of the consumer on every try.',
    runbook: {
      quick: 'Copy the bad message for the record, delete it from the queue in the MQ console, and tell the sender.',
      permanent: 'Set a dead letter queue and maxDeliveries on every queue. Keep the queue settings in the repository and apply them from the pipeline so every environment has them.',
      where: ['mq-config/orders-queue.json: deadLetterQueueId and maxDeliveries', 'Anypoint MQ console: Destinations, orders-queue, Dead letter queue'],
      prevent: ['Alert when a dead letter queue holds any message', 'Validate the message type at the start of the flow and log the deliveryCount attribute'],
    },
  },

  {
    id: 'anypointmq-message-too-large',
    title: 'Catalog message is over the size limit',
    severity: 'P2',
    error: 'ANYPOINT-MQ:PUBLISHING: Message body size 14.2 MB exceeds the maximum allowed size of 10 MB',
    symptom: 'The nightly catalog publish fails for the largest category. Prices on the web shop stay a day old.',
    story:
      'Pelican Wholesale runs catalog-mq-publisher every night. It reads all products of a category from the product database, with base64 images, and publishes one message per category to catalog-queue. The web shop app subscribes. Tonight the Garden category grew past 3,000 products and the publish fails.',
    app: 'catalog-mq-publisher',
    flow: {
      name: 'catalog-publishFlow',
      steps: [
        ['src', 'Scheduler', '01:00 every night'],
        ['db', 'Database Select', 'products and images of one category'],
        ['map', 'Transform Message', 'category to JSON, images base64'],
        ['pub', 'Anypoint MQ Publish', 'catalog-queue, whole category'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', '01:00 every night'],
        ['db', 'Database Select', 'products and images of one category'],
        ['map', 'Transform Message', 'category to JSON, images base64'],
        ['store', 'Amazon S3 Put Object', 'the full body in the claim check bucket'],
        ['pub', 'Anypoint MQ Publish', 'catalog-queue, a small claim check'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'failed', label: 'Categories not published', start: 1, broken: 0.25, patched: -1, fixed: -1 },
      { id: 'stale', label: 'Products with old prices on the web shop', start: 3120, broken: 60, patched: -800, fixed: -800 },
    ],
    logs: {
      start: [['ERROR', 'catalog-publishFlow: ANYPOINT-MQ:PUBLISHING Message body size 14.2 MB exceeds the maximum allowed size of 10 MB, category GARDEN']],
      broken: [
        ['INFO', 'catalog-publishFlow: category TOOLS, 1210 products, 6.1 MB, published'],
        ['ERROR', 'catalog-publishFlow: ANYPOINT-MQ:PUBLISHING Message body size 14.2 MB exceeds the maximum allowed size of 10 MB, category GARDEN'],
      ],
      patched: [['INFO', 'catalog-publishFlow: category GARDEN part {n}, 800 products, 3.6 MB, published']],
      fixed: [['INFO', 'catalog-publishFlow: category {n}, body stored in S3, claim check published (0.4 KB)']],
    },
    evidence: [
      { title: 'Message size by category last night', text: 'TOOLS     6.1 MB\nKITCHEN   8.7 MB\nGARDEN   14.2 MB  failed\nLIMIT    10.0 MB' },
      { title: 'The publish in catalog-publish.xml', text: '<anypoint-mq:publish config-ref="Anypoint_MQ"\n    destination="catalog-queue">\n  <anypoint-mq:body>#[payload]</anypoint-mq:body>\n</anypoint-mq:publish>' },
    ],
    quick: {
      options: [
        { label: 'Run the publish again for Garden by hand in 4 smaller runs of 800 products', ok: true, note: 'Each run stays under 10 MB and the web shop gets the Garden prices tonight. The category keeps growing, and the next night the scheduled run fails again.', log: [['INFO', 'catalog-publishFlow: manual run, category GARDEN, products 1 to 800']] },
        { label: 'Ask Anypoint support to raise the message size limit', ok: false, note: 'The 10 MB limit is fixed for Anypoint MQ. It is not raised per organization.' },
        { label: 'Publish without the images', ok: false, note: 'The web shop replaces every Garden product image with an empty one. You trade old prices for missing pictures.' },
      ],
      relapse: 8,
      back: [['INFO', 'catalog-publishFlow: scheduled run, category GARDEN, 3140 products'], ['ERROR', 'catalog-publishFlow: ANYPOINT-MQ:PUBLISHING Message body size 14.4 MB exceeds the maximum allowed size of 10 MB']],
    },
    permanent: {
      file: 'src/main/mule/catalog-publish.xml',
      where: 'Anypoint Studio: the publish step of catalog-publishFlow',
      lang: 'xml',
      before: `<anypoint-mq:publish config-ref="Anypoint_MQ"
    destination="catalog-queue">
  <anypoint-mq:body>#[payload]</anypoint-mq:body>
</anypoint-mq:publish>`,
      options: [
        {
          label: 'Store the body in S3 and publish a claim check',
          ok: true,
          note: 'The large body goes to object storage and the message carries only its key, its size and a checksum. The subscriber reads the key and fetches the body. The message stays under 1 KB whatever the category size, and a lifecycle rule cleans the bucket after 7 days.',
          after: `<set-variable variableName="claimKey"
    value="#['catalog/' ++ vars.category ++ '/' ++ uuid() ++ '.json']"/>
<s3:put-object config-ref="ClaimCheck_S3"
    bucketName="\${claimcheck.bucket}" key="#[vars.claimKey]"/>
<anypoint-mq:publish config-ref="Anypoint_MQ"
    destination="catalog-queue">
  <anypoint-mq:body>#[output application/json --- {
    category: vars.category,
    bucket: p('claimcheck.bucket'),
    key: vars.claimKey,
    products: vars.productCount
  }]</anypoint-mq:body>
</anypoint-mq:publish>`,
        },
        {
          label: 'Compress the body with gzip before the publish',
          ok: false,
          note: 'Base64 images hardly compress. The Garden body goes from 14.2 MB to about 12 MB and still fails, and a larger category fails later anyway.',
          after: `<compression:compress>
  <compression:compressor>
    <compression:gzip-compressor/>
  </compression:compressor>
</compression:compress>
<anypoint-mq:publish config-ref="Anypoint_MQ"
    destination="catalog-queue">
  <anypoint-mq:body>#[payload]</anypoint-mq:body>
</anypoint-mq:publish>`,
        },
        {
          label: 'Publish to a FIFO queue in place of the standard one',
          ok: false,
          note: 'FIFO queues have the same 10 MB limit and less throughput. The publish fails in the same way.',
          after: `<anypoint-mq:publish config-ref="Anypoint_MQ"
    destination="catalog-queue.fifo"
    messageGroupId="#[vars.category]">
  <anypoint-mq:body>#[payload]</anypoint-mq:body>
</anypoint-mq:publish>`,
        },
      ],
    },
    retest: [
      ['INFO', 'catalog-publishFlow: category GARDEN, 3200 products, body 14.6 MB'],
      ['INFO', 'catalog-publishFlow: body stored at catalog/GARDEN/{id}.json, claim check published (0.4 KB)'],
      ['INFO', 'webshop-catalog-consumer: claim check for GARDEN read, body fetched from S3, 3200 prices updated'],
    ],
    cause: 'Anypoint MQ accepts messages up to 10 MB. The flow sends a whole category with its images as one message, so its size grows with the category. Garden passed the limit tonight and the publish was refused.',
    runbook: {
      quick: 'Publish the large category again in smaller runs, under 10 MB each.',
      permanent: 'Use the claim check pattern: store the large body in object storage (S3, Azure Blob) and publish a small message with the key. Or send images by URL and publish only the product data.',
      where: ['src/main/mule/catalog-publish.xml: before the anypoint-mq:publish', 'The subscriber flow of the web shop: read the key and fetch the body'],
      prevent: ['Log the message size and alert above 7 MB, well before the limit', 'Design messages around one business record, not a whole category'],
    },
  },

  {
    id: 'anypointmq-outage-fills-dlq',
    title: 'Outage sends good orders to the dead letter queue',
    severity: 'P2',
    error: 'HTTP:CONNECTIVITY: Connection refused (warehouse API)',
    symptom: 'The warehouse API was down 30 minutes. 3,200 good orders went to orders-dlq and stayed there.',
    story:
      'orders-queue has a dead letter queue after 5 deliveries. At 01:30 the warehouse API went down. orders-mq-consumer kept taking messages, failed each one 5 times within a minute, and Anypoint MQ moved them to orders-dlq. The API came back at 02:00, but the 3,200 orders in orders-dlq are not retried by anything.',
    app: 'orders-mq-consumer',
    flow: {
      name: 'orders-consumeFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'orders-queue, MANUAL, no circuit breaker'],
        ['map', 'Transform Message', 'order to WMS JSON'],
        ['wms', 'HTTP Request', 'POST /v1/orders'],
        ['ack', 'Anypoint MQ Ack', 'after 201'],
      ],
      handler: ['On Error Propagate', 'Anypoint MQ Nack'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'orders-queue, circuit breaker on connectivity errors'],
        ['map', 'Transform Message', 'order to WMS JSON'],
        ['wms', 'HTTP Request', 'POST /v1/orders'],
        ['ack', 'Anypoint MQ Ack', 'after 201'],
      ],
    },
    failAt: 'wms',
    metrics: [
      { id: 'dlq', label: 'Good orders in orders-dlq', start: 3200, broken: 40, patched: -300, fixed: -300 },
      { id: 'calls', label: 'Calls to the down API per minute', start: 900, broken: 0, patched: -300, fixed: -300 },
    ],
    logs: {
      start: [['ERROR', 'orders-consumeFlow: HTTP:CONNECTIVITY Connection refused, order NW-{n}, deliveryCount 5'], ['INFO', 'Anypoint MQ: message {id} moved to orders-dlq after 5 deliveries']],
      broken: [
        ['ERROR', 'orders-consumeFlow: HTTP:CONNECTIVITY Connection refused, order NW-{n}, deliveryCount 5'],
        ['INFO', 'Anypoint MQ: message {id} moved to orders-dlq after 5 deliveries'],
      ],
      patched: [['INFO', 'orders-consumeFlow: order NW-{n} from the moved batch posted, warehouse returned 201']],
      fixed: [['INFO', 'orders-consumeFlow: order NW-{n} posted, warehouse returned 201']],
    },
    evidence: [
      { title: 'Anypoint MQ: queues', text: 'orders-queue   in queue 0     in flight 0\norders-dlq     in queue 3,200' },
      { title: 'The subscriber in orders-consume.xml', text: '<anypoint-mq:subscriber config-ref="Anypoint_MQ"\n    destination="orders-queue" acknowledgementMode="MANUAL"/>' },
      { title: 'One message in orders-dlq', text: 'deliveryCount: 5\nbody: {"orderId":"NW-50731","lines":3, ...}\nfirst delivery 01:31:02, last delivery 01:31:40' },
    ],
    quick: {
      options: [
        { label: 'Once the warehouse is up, move the messages from orders-dlq back to orders-queue in the MQ console', ok: true, note: 'The orders are posted. Check the dead letter queue for real bad messages first and leave those out. The next outage fills orders-dlq again.', log: [['INFO', 'MQ console: 3,200 messages moved from orders-dlq to orders-queue']] },
        { label: 'Raise maxDeliveries on orders-queue to 1000', ok: false, note: 'Good orders stay in the queue longer, but a real poison message now loops 1,000 times, and a long outage still pushes everything to the dead letter queue.' },
        { label: 'Restart orders-mq-consumer', ok: false, note: 'The orders are in orders-dlq, which the app does not read. A restart changes nothing.' },
      ],
      relapse: 10,
      back: [['ERROR', 'orders-consumeFlow: HTTP:CONNECTIVITY Connection refused (warehouse failover)'], ['INFO', 'Anypoint MQ: message moved to orders-dlq after 5 deliveries'], ['WARN', 'Good orders pile up in the dead letter queue again.']],
    },
    permanent: {
      file: 'src/main/mule/orders-consume.xml',
      where: 'Anypoint Studio: the subscriber of orders-consumeFlow, Circuit breaker',
      lang: 'xml',
      before: `<anypoint-mq:subscriber config-ref="Anypoint_MQ"
    destination="orders-queue" acknowledgementMode="MANUAL"/>`,
      options: [
        {
          label: 'Add a circuit breaker for connectivity errors on the subscriber',
          ok: true,
          note: 'After 5 connectivity errors in a row the breaker opens and the subscriber stops taking messages for 60 seconds. The orders wait in orders-queue with their delivery count untouched, and only a message that fails on its own data reaches the dead letter queue.',
          after: `<anypoint-mq:subscriber config-ref="Anypoint_MQ"
    destination="orders-queue" acknowledgementMode="MANUAL">
  <anypoint-mq:circuit-breaker
      onErrorTypes="HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE"
      errorsThreshold="5"
      tripTimeout="60" tripTimeoutUnit="SECONDS"/>
</anypoint-mq:subscriber>`,
        },
        {
          label: 'Add until-successful with 5 retries around the HTTP request',
          ok: false,
          note: 'Each message now waits through 5 retries before its nack, so the flow is slower, but after 5 deliveries a 30 minute outage still sends every order to the dead letter queue.',
          after: `<anypoint-mq:subscriber config-ref="Anypoint_MQ"
    destination="orders-queue" acknowledgementMode="MANUAL"/>
<until-successful maxRetries="5" millisBetweenRetries="2000">
  <http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>
</until-successful>`,
        },
        {
          label: 'Add a reconnection strategy to the Anypoint MQ connection',
          ok: false,
          note: 'The connection to Anypoint MQ is fine. The warehouse API is the one that is down, so reconnecting to the broker changes nothing.',
          after: `<anypoint-mq:subscriber config-ref="Anypoint_MQ"
    destination="orders-queue" acknowledgementMode="MANUAL">
  <reconnect-forever frequency="30000"/>
</anypoint-mq:subscriber>`,
        },
      ],
    },
    retest: [
      ['ERROR', 'orders-consumeFlow: HTTP:CONNECTIVITY Connection refused, 5 errors in a row'],
      ['WARN', 'Anypoint MQ subscriber: circuit breaker open, consumption paused for 60 s'],
      ['INFO', 'Anypoint MQ subscriber: circuit breaker half open, test message posted, warehouse returned 201'],
      ['INFO', 'orders-consumeFlow: 1,850 waiting orders posted, 0 sent to orders-dlq'],
    ],
    cause: 'The subscriber keeps pulling messages while the API it calls is down. Each message fails in seconds, so it reaches the 5 delivery limit within a minute and goes to the dead letter queue. The dead letter queue was meant for bad data, but an outage filled it with good orders and nothing replays them.',
    runbook: {
      quick: 'When the API is back, move the good orders from the dead letter queue to the main queue, leaving real bad messages out.',
      permanent: 'Add a circuit breaker to the subscriber for connectivity error types, so an outage pauses consumption in place of burning delivery attempts. Keep the dead letter queue for data errors.',
      where: ['src/main/mule/orders-consume.xml: anypoint-mq:circuit-breaker in the subscriber'],
      prevent: ['Alert on the dead letter queue depth and on the circuit breaker opening', 'Write a replay flow from the dead letter queue to the main queue, run by support with an approval'],
    },
  },
]
