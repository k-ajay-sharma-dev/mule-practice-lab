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
      'Brightmart publishes every web order to orders-queue. orders-mq-consumer takes each message and posts it to the warehouse API. Tonight the warehouse API was in maintenance from 01:20 to 02:00. The consumer logged 214 errors, yet orders-queue shows 0 messages in flight and the warehouse has none of those orders.',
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
      'Brightmart runs catalog-mq-publisher every night. It reads all products of a category from the product database, with base64 images, and publishes one message per category to catalog-queue. The web shop app subscribes. Tonight the Garden category grew past 3,000 products and the publish fails.',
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

  {
    id: 'anypointmq-fifo-order-lost',
    title: 'Shipment events arrive out of order on a FIFO queue',
    severity: 'P2',
    error: 'No error: status DELIVERED is applied before status IN_TRANSIT',
    symptom: 'Some shipments show IN_TRANSIT after they were delivered. Customers get a delivered mail, then an in transit mail.',
    story:
      'Bayline Carriers sends shipment status events to Brightmart through bayline-events-publisher, which publishes to shipments.fifo. shipments-mq-consumer runs on 2 replicas and updates the order tracking page. The queue is FIFO, yet 120 shipments a day end with an old status. The publisher sets a new messageGroupId for every message.',
    app: 'bayline-events-publisher',
    flow: {
      name: 'bayline-eventsFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /events from Bayline Carriers'],
        ['map', 'Transform Message', 'event to tracking JSON'],
        ['pub', 'Anypoint MQ Publish', 'shipments.fifo, messageGroupId is a new uuid()'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'HTTP Listener', 'POST /events from Bayline Carriers'],
        ['map', 'Transform Message', 'event to tracking JSON'],
        ['pub', 'Anypoint MQ Publish', 'shipments.fifo, messageGroupId is the shipment number'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'stale', label: 'Shipments with an old status', start: 120, broken: 4, patched: -6, fixed: -6 },
      { id: 'mails', label: 'Wrong status mails to customers per hour', start: 35, broken: 2, patched: -3, fixed: -3 },
    ],
    logs: {
      start: [
        ['INFO', 'replica-0 shipments-consumeFlow: shipment BC-{n} status IN_TRANSIT applied'],
        ['INFO', 'replica-1 shipments-consumeFlow: shipment BC-{n} status DELIVERED applied'],
      ],
      broken: [
        ['INFO', 'bayline-eventsFlow: shipment BC-{n} event IN_TRANSIT published, messageGroupId 5c1e0a77'],
        ['INFO', 'bayline-eventsFlow: shipment BC-{n} event DELIVERED published, messageGroupId a93d41f0'],
        ['WARN', 'replica-1 shipments-consumeFlow: shipment BC-{n} event IN_TRANSIT applied after DELIVERED'],
      ],
      patched: [['INFO', 'shipments-replay: shipment BC-{n} status DELIVERED set again from the carrier history']],
      fixed: [['INFO', 'replica-0 shipments-consumeFlow: shipment BC-{n} events applied in order']],
    },
    evidence: [
      { title: 'Events of shipment BC-70231 in the carrier history', text: '02:11:04 PICKED_UP\n02:40:18 IN_TRANSIT\n03:02:51 DELIVERED' },
      { title: 'Tracking page audit for BC-70231', text: '02:11:05 PICKED_UP applied by replica-0\n03:02:52 DELIVERED applied by replica-1\n03:02:53 IN_TRANSIT applied by replica-0' },
      { title: 'The publish in bayline-events.xml', text: '<anypoint-mq:publish config-ref="Anypoint_MQ"\n    destination="shipments.fifo"\n    messageGroupId="#[uuid()]">\n  <anypoint-mq:body>#[payload]</anypoint-mq:body>\n</anypoint-mq:publish>' },
    ],
    quick: {
      options: [
        { label: 'Set the status again for the 120 shipments from the carrier history, in event order', ok: true, note: 'The tracking page shows the right status again. The publisher still gives every message its own group, so the next busy night mixes up events again.', log: [['INFO', 'shipments-replay: 120 shipments read from the carrier history'], ['INFO', 'shipments-replay: last status set for each']] },
        { label: 'Restart shipments-mq-consumer', ok: false, note: 'The wrong order is set when the messages are published, not when they are read. A restart changes nothing, and the old statuses stay.' },
        { label: 'Purge shipments.fifo', ok: false, note: 'Purging deletes events that were not read yet, so more shipments end with no status at all.' },
      ],
      relapse: 8,
      back: [['INFO', 'bayline-eventsFlow: shipment BC-{n} event IN_TRANSIT published, messageGroupId 0b7d22c9'], ['INFO', 'bayline-eventsFlow: shipment BC-{n} event DELIVERED published, messageGroupId e41f9a13'], ['WARN', 'Old statuses are back: every message is still its own group.']],
    },
    permanent: {
      file: 'src/main/mule/bayline-events.xml',
      where: 'Anypoint Studio: the publish step of bayline-eventsFlow',
      lang: 'xml',
      before: `<anypoint-mq:publish config-ref="Anypoint_MQ"
    destination="shipments.fifo"
    messageGroupId="#[uuid()]">
  <anypoint-mq:body>#[payload]</anypoint-mq:body>
</anypoint-mq:publish>`,
      options: [
        {
          label: 'Use the shipment number as the messageGroupId',
          ok: true,
          note: 'A FIFO queue keeps the order inside one message group and gives a group to one consumer at a time. All events of one shipment now stay in order, while different shipments are still read by both replicas at the same time.',
          after: `<anypoint-mq:publish config-ref="Anypoint_MQ"
    destination="shipments.fifo"
    messageGroupId="#[payload.shipmentNumber]">
  <anypoint-mq:body>#[payload]</anypoint-mq:body>
</anypoint-mq:publish>`,
        },
        {
          label: 'Use one fixed messageGroupId for every message',
          ok: false,
          note: 'The order is kept, because the whole queue is one group. But only one message is in work at a time, so the 2 replicas give no gain and a busy night builds a backlog of hours.',
          after: `<anypoint-mq:publish config-ref="Anypoint_MQ"
    destination="shipments.fifo"
    messageGroupId="bayline">
  <anypoint-mq:body>#[payload]</anypoint-mq:body>
</anypoint-mq:publish>`,
        },
        {
          label: 'Sort the events by time inside the transform before the publish',
          ok: false,
          note: 'The transform sees one event at a time, so there is nothing to sort. Each event is still published as its own group and read in any order.',
          after: `<ee:transform doc:name="Sort by time">
  <ee:message>
    <ee:set-payload><![CDATA[%dw 2.0
output application/json
---
(payload.events orderBy $.occurredAt)]]></ee:set-payload>
  </ee:message>
</ee:transform>
<anypoint-mq:publish config-ref="Anypoint_MQ"
    destination="shipments.fifo"
    messageGroupId="#[uuid()]">
  <anypoint-mq:body>#[payload]</anypoint-mq:body>
</anypoint-mq:publish>`,
        },
      ],
    },
    retest: [
      ['INFO', 'bayline-eventsFlow: shipment BC-{n} events PICKED_UP, IN_TRANSIT, DELIVERED published, messageGroupId BC-{n}'],
      ['INFO', 'replica-0 shipments-consumeFlow: shipment BC-{n} PICKED_UP and IN_TRANSIT applied'],
      ['INFO', 'replica-1 shipments-consumeFlow: shipment BC-{n} DELIVERED applied after IN_TRANSIT, 0 old statuses'],
    ],
    cause: 'A FIFO queue only orders messages inside one message group. The publisher gave every message a new uuid() as its group, so each event was its own group and the 2 replicas read them at the same time. The order of one shipment was lost.',
    runbook: {
      quick: 'Set the last known status again for the affected shipments from the carrier history.',
      permanent: 'Set messageGroupId to the business key whose order matters, here the shipment number. Pick a key with many values so groups still run in parallel.',
      where: ['src/main/mule/bayline-events.xml: messageGroupId of anypoint-mq:publish'],
      prevent: ['Keep the event time in the message and ignore an event older than the stored one', 'Test with 2 replicas and several events for one key, not one message at a time'],
    },
  },

  {
    id: 'anypointmq-publish-lost-after-commit',
    title: 'Orders saved in the database never reach the queue',
    severity: 'P1',
    error: 'ANYPOINT-MQ:CONNECTIVITY: Connection timed out while publishing to orders-queue',
    symptom: '48 orders exist in the order database but the warehouse never received them. Customers paid and nothing ships.',
    story:
      'The Brightmart order API saves each order in the database and then publishes it to orders-queue for the warehouse. At 14:10 the connection to Anypoint MQ timed out for 6 minutes. The API still answered 201 to the web shop, and 48 orders have a row and no message.',
    app: 'orders-api',
    flow: {
      name: 'orders-createFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /orders'],
        ['db', 'Database Insert', 'row in orders'],
        ['pub', 'Anypoint MQ Publish', 'orders-queue'],
      ],
      handler: ['On Error Continue', 'ANY: logs the error, answers 201'],
      after: [
        ['src', 'HTTP Listener', 'POST /orders'],
        ['db', 'Database Insert', 'rows in orders and order_outbox, one transaction'],
        ['out', 'Scheduler', 'every 10 seconds, reads order_outbox rows with status NEW'],
        ['pub', 'Anypoint MQ Publish', 'orders-queue, then status SENT'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'missing', label: 'Orders saved without a message', start: 48, broken: 2, patched: -5, fixed: -5 },
      { id: 'paid', label: 'Paid orders not shipping', start: 48, broken: 2, patched: -5, fixed: -5 },
    ],
    logs: {
      start: [
        ['ERROR', 'orders-createFlow: ANYPOINT-MQ:CONNECTIVITY Connection timed out while publishing, order NW-{n}'],
        ['INFO', 'orders-createFlow: order NW-{n} saved, answered 201'],
      ],
      broken: [
        ['ERROR', 'orders-createFlow: ANYPOINT-MQ:CONNECTIVITY Connection timed out while publishing, order NW-{n}'],
        ['INFO', 'orders-createFlow: order NW-{n} saved, answered 201'],
      ],
      patched: [['INFO', 'orders-replay: order NW-{n} published to orders-queue from the database']],
      fixed: [['INFO', 'orders-outboxFlow: order NW-{n} published, row marked SENT']],
    },
    evidence: [
      { title: 'Orders table against the warehouse, 14:10 to 14:16', text: 'Rows in orders: 211\nOrders received by the warehouse: 163\nMissing: 48' },
      { title: 'The flow in orders-create.xml', text: '<flow name="orders-createFlow">\n  <http:listener config-ref="HTTP_Listener" path="/orders"/>\n  <db:insert config-ref="Orders_DB">\n    <db:sql>INSERT INTO orders (order_id, body) VALUES (:id, :body)</db:sql>\n  </db:insert>\n  <anypoint-mq:publish config-ref="Anypoint_MQ" destination="orders-queue"/>\n  <error-handler>\n    <on-error-continue type="ANY">\n      <logger level="ERROR" message="#[error.description]"/>\n    </on-error-continue>\n  </error-handler>\n</flow>' },
    ],
    quick: {
      options: [
        { label: 'Select the 48 orders with no warehouse record and publish them again by hand', ok: true, note: 'The orders reach the warehouse. Check the warehouse first for any that did get in. The next time the queue is unreachable the same thing happens.', log: [['INFO', 'orders-replay: 48 order ids read from the database'], ['INFO', 'orders-replay: publishing to orders-queue']] },
        { label: 'Restart orders-api', ok: false, note: 'The messages were never published, and the app keeps no copy of them. A restart brings nothing back.' },
        { label: 'Raise the Anypoint MQ connection timeout to 60 seconds', ok: false, note: 'A 6 minute outage still outlasts it, and the customer waits a minute for each answer.' },
      ],
      relapse: 10,
      back: [['ERROR', 'orders-createFlow: ANYPOINT-MQ:CONNECTIVITY Connection timed out while publishing, order NW-{n}'], ['INFO', 'orders-createFlow: order NW-{n} saved, answered 201'], ['WARN', 'Saved orders have no message again: the row and the message are separate steps.']],
    },
    permanent: {
      file: 'src/main/mule/orders-create.xml',
      where: 'Anypoint Studio: orders-createFlow and a new orders-outboxFlow',
      lang: 'xml',
      before: `<db:insert config-ref="Orders_DB">
  <db:sql>INSERT INTO orders (order_id, body) VALUES (:id, :body)</db:sql>
</db:insert>
<anypoint-mq:publish config-ref="Anypoint_MQ" destination="orders-queue"/>
<error-handler>
  <on-error-continue type="ANY">
    <logger level="ERROR" message="#[error.description]"/>
  </on-error-continue>
</error-handler>`,
      options: [
        {
          label: 'Save an outbox row with the order and publish from the outbox',
          ok: true,
          note: 'The order and its outbox row are saved in one transaction, so both exist or neither does. A scheduled flow publishes the NEW rows and marks them SENT only after the publish worked, so an outage only delays the orders. A crash between publish and update sends a message twice, so the warehouse flow must check the order id.',
          after: `<try transactionalAction="ALWAYS_BEGIN">
  <db:insert config-ref="Orders_DB">
    <db:sql>INSERT INTO orders (order_id, body) VALUES (:id, :body)</db:sql>
    <db:input-parameters>#[{id: payload.orderId, body: write(payload, 'application/json')}]</db:input-parameters>
  </db:insert>
  <db:insert config-ref="Orders_DB">
    <db:sql>INSERT INTO order_outbox (order_id, status) VALUES (:id, 'NEW')</db:sql>
    <db:input-parameters>#[{id: payload.orderId}]</db:input-parameters>
  </db:insert>
</try>

<flow name="orders-outboxFlow">
  <scheduler>
    <scheduling-strategy>
      <fixed-frequency frequency="10" timeUnit="SECONDS"/>
    </scheduling-strategy>
  </scheduler>
  <db:select config-ref="Orders_DB">
    <db:sql>SELECT TOP 100 o.order_id, o.body FROM order_outbox x JOIN orders o ON o.order_id = x.order_id WHERE x.status = 'NEW' ORDER BY x.id</db:sql>
  </db:select>
  <foreach>
    <set-variable variableName="orderId" value="#[payload.order_id]"/>
    <anypoint-mq:publish config-ref="Anypoint_MQ" destination="orders-queue">
      <anypoint-mq:body>#[payload.body]</anypoint-mq:body>
    </anypoint-mq:publish>
    <db:update config-ref="Orders_DB">
      <db:sql>UPDATE order_outbox SET status = 'SENT' WHERE order_id = :id</db:sql>
      <db:input-parameters>#[{id: vars.orderId}]</db:input-parameters>
    </db:update>
  </foreach>
</flow>`,
        },
        {
          label: 'Publish first and save the order after the publish worked',
          ok: false,
          note: 'A failed publish now stops the order, which is honest. But a failed database insert after a good publish sends the warehouse an order that does not exist in the database, and the same gap is back in the other direction.',
          after: `<anypoint-mq:publish config-ref="Anypoint_MQ" destination="orders-queue"/>
<db:insert config-ref="Orders_DB">
  <db:sql>INSERT INTO orders (order_id, body) VALUES (:id, :body)</db:sql>
</db:insert>`,
        },
        {
          label: 'Wrap the publish in until-successful, 5 retries 5 seconds apart',
          ok: false,
          note: 'Retries last 25 seconds, and a 6 minute outage is longer. The retries also run in the memory of the app, so a restart in the middle loses the orders that were waiting.',
          after: `<db:insert config-ref="Orders_DB">
  <db:sql>INSERT INTO orders (order_id, body) VALUES (:id, :body)</db:sql>
</db:insert>
<until-successful maxRetries="5" millisBetweenRetries="5000">
  <anypoint-mq:publish config-ref="Anypoint_MQ" destination="orders-queue"/>
</until-successful>
<error-handler>
  <on-error-continue type="ANY">
    <logger level="ERROR" message="#[error.description]"/>
  </on-error-continue>
</error-handler>`,
        },
      ],
    },
    retest: [
      ['ERROR', 'orders-outboxFlow: ANYPOINT-MQ:CONNECTIVITY Connection timed out, order NW-{n} stays NEW'],
      ['INFO', 'orders-createFlow: 6 minutes of orders saved with an outbox row, answered 201'],
      ['INFO', 'orders-outboxFlow: Anypoint MQ reachable, 211 orders published and marked SENT'],
      ['INFO', 'orders-consumeFlow: 211 orders posted to the warehouse, 0 missing'],
    ],
    cause: 'Saving the order and publishing the message are two separate steps with no shared transaction. When the publish failed, On Error Continue hid the error and the API answered 201. The order was saved and nothing kept track that its message was missing.',
    runbook: {
      quick: 'Find orders with no warehouse record and publish them again from the database, after checking which ones the warehouse has.',
      permanent: 'Use an outbox: save the order and an outbox row in one transaction, publish from the outbox in a scheduled flow, and mark the row SENT only after the publish worked. Make the consumer check the order id.',
      where: ['src/main/mule/orders-create.xml: try scope with two inserts and the new orders-outboxFlow', 'Database: table order_outbox with an index on status'],
      prevent: ['Alert when an outbox row stays NEW for more than 5 minutes', 'Never end a failed publish with On Error Continue'],
    },
  },

  {
    id: 'anypointmq-ttl-expired-prices',
    title: 'Price updates expire while the consumer is stopped',
    severity: 'P2',
    error: 'No error: messages expired in price-queue after 1 hour',
    symptom: 'After a weekend freeze the web shop shows old prices for 1,800 products. The price queue is empty and nothing failed.',
    story:
      'Brightmart publishes price changes to price-queue and the web shop consumer applies them. On Friday evening the consumer was stopped for a 3 hour change freeze. When it started again the queue was empty, because price-queue has a default message TTL of 1 hour and the updates of that period had expired.',
    app: 'webshop-price-consumer',
    flow: {
      name: 'price-consumeFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'price-queue, MANUAL'],
        ['map', 'Transform Message', 'price change to shop JSON'],
        ['shop', 'HTTP Request', 'PUT /products/{id}/price'],
        ['ack', 'Anypoint MQ Ack', 'after 200'],
      ],
      handler: ['On Error Propagate', 'Anypoint MQ Nack'],
    },
    failAt: 'src',
    metrics: [
      { id: 'old', label: 'Products with an old price on the web shop', start: 1800, broken: 30, patched: -400, fixed: -400 },
      { id: 'expired', label: 'Messages expired in the last 24 hours', start: 1800, broken: 20, patched: -300, fixed: -300 },
    ],
    logs: {
      start: [
        ['INFO', 'price-consumeFlow: subscriber started, price-queue has 0 messages'],
        ['WARN', 'Anypoint MQ: 1800 messages in price-queue expired (TTL 3600000 ms)'],
      ],
      broken: [
        ['WARN', 'Anypoint MQ: message {id} in price-queue expired (TTL 3600000 ms), age 1 h'],
        ['INFO', 'price-consumeFlow: price of product P-{n} updated'],
      ],
      patched: [['INFO', 'price-replay: price of product P-{n} read from the price list and published']],
      fixed: [['INFO', 'price-consumeFlow: price of product P-{n} updated, version {n}']],
    },
    evidence: [
      { title: 'Anypoint MQ: price-queue settings', text: 'Type: Standard\nDefault TTL: 1 hour\nDefault lock TTL: 2 minutes\nDead letter queue: price-dlq\nMax deliveries: 5' },
      { title: 'Queue activity Friday', text: '18:00 consumer stopped\n18:00 to 21:00 published 2,950 price changes\n21:05 consumer started, messages in queue 1,150\nExpired: 1,800' },
    ],
    quick: {
      options: [
        { label: 'Publish the current price list again for the products that changed in the freeze', ok: true, note: 'The web shop gets the right prices again. The next stop of the consumer longer than 1 hour loses updates again.', log: [['INFO', 'price-replay: 1,800 products read from the price list'], ['INFO', 'price-replay: publishing to price-queue']] },
        { label: 'Restart webshop-price-consumer', ok: false, note: 'The expired messages were deleted by Anypoint MQ. There is nothing left to read, and the prices stay old.' },
        { label: 'Look in price-dlq for the missing updates', ok: false, note: 'A message only moves to the dead letter queue after failed deliveries. These expired while they waited, so they were never delivered.' },
      ],
      relapse: 10,
      back: [['INFO', 'price-consumeFlow: subscriber stopped for the monthly patch'], ['WARN', 'Anypoint MQ: 940 messages in price-queue expired (TTL 3600000 ms)'], ['WARN', 'Prices are old again: the TTL is still shorter than a stop of the consumer.']],
    },
    permanent: {
      file: 'mq-config/price-queue.json',
      where: 'Anypoint MQ: the settings of price-queue, kept in the repository and applied by the pipeline through the MQ Admin API',
      lang: 'json',
      before: `{
  "queueId": "price-queue",
  "fifo": false,
  "encrypted": true,
  "defaultTtl": 3600000,
  "defaultLockTtl": 120000,
  "deadLetterQueueId": "price-dlq",
  "maxDeliveries": 5
}`,
      options: [
        {
          label: 'Set the default TTL to 3 days, longer than any planned stop and a weekend',
          ok: true,
          note: 'Updates now wait up to 3 days for a stopped consumer. Keep a version or a change time in each message and let the consumer ignore a price older than the one stored, so a late message never overwrites a newer price.',
          after: `{
  "queueId": "price-queue",
  "fifo": false,
  "encrypted": true,
  "defaultTtl": 259200000,
  "defaultLockTtl": 120000,
  "deadLetterQueueId": "price-dlq",
  "maxDeliveries": 5
}`,
        },
        {
          label: 'Raise the default lock TTL to 3 hours',
          ok: false,
          note: 'The lock only protects a message while a consumer holds it. It does not change how long a waiting message lives, so the updates still expire after 1 hour.',
          after: `{
  "queueId": "price-queue",
  "fifo": false,
  "encrypted": true,
  "defaultTtl": 3600000,
  "defaultLockTtl": 10800000,
  "deadLetterQueueId": "price-dlq",
  "maxDeliveries": 5
}`,
        },
        {
          label: 'Raise maxDeliveries to 50',
          ok: false,
          note: 'Max deliveries counts failed tries. The messages were not delivered at all while they waited, so the limit never mattered, and a real bad message now loops 50 times.',
          after: `{
  "queueId": "price-queue",
  "fifo": false,
  "encrypted": true,
  "defaultTtl": 3600000,
  "defaultLockTtl": 120000,
  "deadLetterQueueId": "price-dlq",
  "maxDeliveries": 50
}`,
        },
      ],
    },
    retest: [
      ['INFO', 'price-consumeFlow: subscriber stopped for the change freeze, 3 hours'],
      ['INFO', 'Anypoint MQ: price-queue holds 2,950 messages, oldest age 2 h 58 min, 0 expired'],
      ['INFO', 'price-consumeFlow: subscriber started, 2,950 price changes applied, older versions skipped'],
    ],
    cause: 'A message that is not read before its TTL ends is deleted by Anypoint MQ, with no error and no dead letter. The queue kept price changes for 1 hour, and the consumer was stopped for 3 hours, so 1,800 updates expired.',
    runbook: {
      quick: 'Publish the current prices again for the products that changed while the consumer was stopped.',
      permanent: 'Set the TTL from the longest stop you accept, plus margin. Put a version in each message and ignore older ones, so a long TTL is safe.',
      where: ['mq-config/price-queue.json: defaultTtl', 'src/main/mule/price-consume.xml: skip a price with an older version than the stored one'],
      prevent: ['Alert on the oldest message age in the queue, well below the TTL', 'Plan a consumer stop with the TTL in mind, and run a full price sync after a long one'],
    },
  },

  {
    id: 'anypointmq-exchange-missing-binding',
    title: 'New loyalty queue gets no messages from the exchange',
    severity: 'P3',
    error: 'No error: loyalty-queue stays at 0 messages',
    symptom: 'Customers have not received loyalty points for 2 days. The loyalty consumer is running and its queue is empty.',
    story:
      'Brightmart publishes an event for every placed order to the exchange order-events. inventory-queue and billing-queue are bound to it and work. Two days ago the loyalty team created loyalty-queue and started loyalty-mq-consumer. The consumer shows no error and has received nothing. 5,400 orders have no points.',
    app: 'loyalty-mq-consumer',
    flow: {
      name: 'loyalty-consumeFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'loyalty-queue, MANUAL'],
        ['map', 'Transform Message', 'order event to points request'],
        ['pts', 'HTTP Request', 'POST /points on the loyalty API'],
        ['ack', 'Anypoint MQ Ack', 'after 201'],
      ],
      handler: ['On Error Propagate', 'Anypoint MQ Nack'],
    },
    failAt: 'src',
    metrics: [
      { id: 'missing', label: 'Orders without loyalty points', start: 5400, broken: 80, patched: -1500, fixed: -1500 },
      { id: 'waiting', label: 'Messages in loyalty-queue', start: 0, broken: 0, patched: 0, fixed: 0, retest: 40 },
    ],
    logs: {
      start: [
        ['INFO', 'loyalty-consumeFlow: subscriber started, loyalty-queue has 0 messages'],
        ['DEBUG', 'loyalty-consumeFlow: no message received in the last 60 s'],
      ],
      broken: [
        ['DEBUG', 'loyalty-consumeFlow: no message received in the last 60 s'],
        ['INFO', 'orders-eventFlow: order NW-{n} event published to order-events'],
      ],
      patched: [['INFO', 'loyalty-replay: order NW-{n} points of 120 added from the order export']],
      fixed: [['INFO', 'loyalty-consumeFlow: order NW-{n} points added, loyalty API returned 201']],
    },
    evidence: [
      { title: 'Anypoint MQ: exchange order-events', text: 'Messages published last hour: 210\nBindings:\n  inventory-queue  received 210\n  billing-queue    received 210' },
      { title: 'Anypoint MQ: loyalty-queue', text: 'Messages in queue: 0\nMessages received last hour: 0\nBound to: no exchange' },
    ],
    quick: {
      options: [
        { label: 'Load the last 2 days of orders from the order export and add the points through the loyalty API', ok: true, note: 'The customers get their points. Check the loyalty API for orders it already has. The next queue that someone creates for the exchange has the same gap.', log: [['INFO', 'loyalty-replay: 5,400 orders read from the order export'], ['INFO', 'loyalty-replay: posting to /points']] },
        { label: 'Restart loyalty-mq-consumer', ok: false, note: 'The app reads the queue correctly and the queue is empty. Nothing arrives because nothing is routed to it.' },
        { label: 'Point the loyalty subscriber at inventory-queue', ok: false, note: 'The subscriber then competes with the inventory consumer for the same messages. Each order goes to one of them, so inventory misses orders and loyalty gets half.' },
      ],
      relapse: 8,
      back: [['INFO', 'Loyalty team: loyalty-queue-v2 created for the new tier program'], ['DEBUG', 'loyalty-consumeFlow: no message received in the last 60 s'], ['WARN', 'The new queue is empty too: it is not bound to the exchange.']],
    },
    permanent: {
      file: 'mq-config/order-events-exchange.json',
      where: 'Anypoint MQ: the settings of the exchange order-events, kept in the repository and applied by the pipeline through the MQ Admin API',
      lang: 'json',
      before: `{
  "exchangeId": "order-events",
  "encrypted": true,
  "bindings": [
    { "queueId": "inventory-queue" },
    { "queueId": "billing-queue" }
  ]
}`,
      options: [
        {
          label: 'Bind loyalty-queue to the exchange',
          ok: true,
          note: 'The exchange copies every message to each bound queue, so loyalty-queue now gets its own copy of each order event and the other queues are not touched. Keep the bindings in the repository so a new queue is added by a reviewed change.',
          after: `{
  "exchangeId": "order-events",
  "encrypted": true,
  "bindings": [
    { "queueId": "inventory-queue" },
    { "queueId": "billing-queue" },
    { "queueId": "loyalty-queue" }
  ]
}`,
        },
        {
          label: 'Change the loyalty subscriber destination to order-events',
          ok: false,
          note: 'A subscriber reads from a queue, not from an exchange. An exchange keeps no messages, it only routes them, so the subscriber fails to start on that destination.',
          after: `<anypoint-mq:subscriber config-ref="Anypoint_MQ"
    destination="order-events" acknowledgementMode="MANUAL"/>`,
        },
        {
          label: 'Publish every order event twice, once to the exchange and once to loyalty-queue',
          ok: false,
          note: 'Loyalty gets its messages, but the publisher now knows every consumer. The next team has to change the publisher again, and a failed second publish leaves the two copies different.',
          after: `<anypoint-mq:publish config-ref="Anypoint_MQ" destination="order-events"/>
<anypoint-mq:publish config-ref="Anypoint_MQ" destination="loyalty-queue"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'orders-eventFlow: order NW-{n} event published to order-events'],
      ['INFO', 'Anypoint MQ: order-events delivered to inventory-queue, billing-queue and loyalty-queue'],
      ['INFO', 'loyalty-consumeFlow: order NW-{n} points added, loyalty API returned 201, 40 messages read'],
    ],
    cause: 'An exchange only copies a message to the queues bound to it. loyalty-queue was created and read by a consumer, but nobody bound it to order-events, so no message was routed to it. Publishing worked and nothing reported an error.',
    runbook: {
      quick: 'Add the missed points from the order export through the loyalty API, after checking which orders already have them.',
      permanent: 'Add the queue to the bindings of the exchange. Keep exchange bindings in the repository and apply them from the pipeline, together with the queue settings.',
      where: ['mq-config/order-events-exchange.json: bindings', 'Anypoint MQ console: Destinations, order-events, Bindings'],
      prevent: ['Alert on a queue that received no message for an hour while its exchange did', 'Add the binding to the checklist for every new queue'],
    },
  },

  {
    id: 'anypointmq-wrong-environment-client',
    title: 'Production publishes orders to the Sandbox queue',
    severity: 'P1',
    error: 'No error: 380 orders published to orders-queue in environment Sandbox',
    symptom: 'The warehouse received no orders since the 09:00 release. The production orders-queue is empty and the publisher logs no error.',
    story:
      'Brightmart released orders-api to production at 09:00. The app publishes every order to orders-queue and the warehouse consumer reads it. By noon 380 orders are saved and none reached the warehouse. The Anypoint MQ client id and secret are written in the XML, copied from the Sandbox client app. Sandbox has a queue with the same name, so every publish worked, in the wrong environment.',
    app: 'orders-api',
    flow: {
      name: 'orders-createFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /orders'],
        ['map', 'Transform Message', 'order to warehouse JSON'],
        ['pub', 'Anypoint MQ Publish', 'orders-queue, client app of Sandbox'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'HTTP Listener', 'POST /orders'],
        ['map', 'Transform Message', 'order to warehouse JSON'],
        ['pub', 'Anypoint MQ Publish', 'orders-queue, client app from config-prod.yaml'],
      ],
    },
    failAt: 'pub',
    metrics: [
      { id: 'missing', label: 'Orders saved and not in the production queue', start: 380, broken: 12, patched: -40, fixed: -40 },
      { id: 'sandbox', label: 'Messages in orders-queue of Sandbox', start: 380, broken: 12, patched: -40, fixed: -380 },
    ],
    logs: {
      start: [
        ['INFO', 'orders-createFlow: order NW-{n} published to orders-queue, message {id}'],
        ['DEBUG', 'orders-mq-consumer: no message received in the last 60 s'],
      ],
      broken: [
        ['INFO', 'orders-createFlow: order NW-{n} published to orders-queue, message {id}'],
        ['DEBUG', 'orders-mq-consumer: no message received in the last 60 s'],
      ],
      patched: [['INFO', 'orders-replay: order NW-{n} published again to the production orders-queue']],
      fixed: [['INFO', 'orders-createFlow: order NW-{n} published to orders-queue of Production, message {id}']],
    },
    evidence: [
      { title: 'Anypoint MQ: orders-queue in Production', text: 'Messages in queue: 0\nMessages received last 4 hours: 0\nMessages sent last 4 hours: 0' },
      { title: 'Anypoint MQ: orders-queue in Sandbox', text: 'Messages in queue: 380\nMessages received last 4 hours: 380\nClient app: orders-api-sandbox' },
      { title: 'The connection in global.xml', text: '<anypoint-mq:config name="Anypoint_MQ">\n  <anypoint-mq:default-connection\n      url="https://mq-eu-central-1.example.com/api/v1"\n      clientId="sandbox-client-id-example"\n      clientSecret="sandbox-client-secret-example"/>\n</anypoint-mq:config>' },
    ],
    quick: {
      options: [
        { label: 'Read the 380 orders from the Sandbox queue copy and the order table, then publish them to the production queue by hand', ok: true, note: 'The warehouse gets the orders. Check the warehouse for any that did arrive first. The app keeps the Sandbox client app, so new orders still go to the wrong place.', log: [['INFO', 'orders-replay: 380 order ids read from the database'], ['INFO', 'orders-replay: publishing to the production orders-queue']] },
        { label: 'Restart orders-api', ok: false, note: 'The restart reads the same XML with the same Sandbox client id, so the messages still go to the Sandbox queue.' },
        { label: 'Create a second queue named orders-queue-2 in Production', ok: false, note: 'The publisher never reaches Production. A new queue there stays empty, and the name does not choose the environment.' },
      ],
      relapse: 8,
      back: [['INFO', 'orders-createFlow: order NW-{n} published to orders-queue, message {id}'], ['DEBUG', 'orders-mq-consumer: no message received in the last 60 s'], ['WARN', 'Orders go to Sandbox again: the client app in the XML is still the Sandbox one.']],
    },
    permanent: {
      file: 'src/main/mule/global.xml',
      where: 'Anypoint Studio: the Anypoint MQ global element, with one properties file for each environment',
      lang: 'xml',
      before: `<anypoint-mq:config name="Anypoint_MQ">
  <anypoint-mq:default-connection
      url="https://mq-eu-central-1.example.com/api/v1"
      clientId="sandbox-client-id-example"
      clientSecret="sandbox-client-secret-example"/>
</anypoint-mq:config>`,
      options: [
        {
          label: 'Read the client id, secret and region from the properties file of the environment',
          ok: true,
          note: 'Each environment has its own client app, because a client app belongs to one environment. config-prod.yaml holds the production client id, and the secret is encrypted with the secure properties module. The same XML runs everywhere and the mule.env property picks the file.',
          after: `<configuration-properties file="config-\${mule.env}.yaml"/>
<secure-properties:config name="Secure_Props"
    file="secure-\${mule.env}.yaml" key="\${mule.key}">
  <secure-properties:encrypt algorithm="AES" mode="CBC"/>
</secure-properties:config>
<anypoint-mq:config name="Anypoint_MQ">
  <anypoint-mq:default-connection
      url="\${mq.url}"
      clientId="\${mq.clientId}"
      clientSecret="\${secure::mq.clientSecret}"/>
</anypoint-mq:config>`,
        },
        {
          label: 'Replace the Sandbox client id and secret with the production ones in the XML',
          ok: false,
          note: 'Production works, but the secret is now in the source and in every copy of the repository. The next deployment to Sandbox or QA publishes to Production, and a test order reaches the real warehouse.',
          after: `<anypoint-mq:config name="Anypoint_MQ">
  <anypoint-mq:default-connection
      url="https://mq-eu-central-1.example.com/api/v1"
      clientId="prod-client-id-example"
      clientSecret="prod-client-secret-example"/>
</anypoint-mq:config>`,
        },
        {
          label: 'Rename the queue to orders-queue-prod in the publish',
          ok: false,
          note: 'The client app still belongs to Sandbox, so the publish goes to a queue of that name in Sandbox, or fails with a not found error. The environment comes from the client app, not from the queue name.',
          after: `<anypoint-mq:publish config-ref="Anypoint_MQ"
    destination="orders-queue-prod"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'orders-createFlow: client app orders-api-prod, environment Production'],
      ['INFO', 'orders-createFlow: order NW-{n} published to orders-queue of Production, message {id}'],
      ['INFO', 'orders-mq-consumer: order NW-{n} posted to the warehouse, warehouse returned 201'],
    ],
    cause: 'A client app in Anypoint MQ belongs to one environment. The XML held the client id and secret of the Sandbox app, so the production app published to the Sandbox queue of the same name. The publish worked, so no error showed anywhere.',
    runbook: {
      quick: 'Take the order ids from the database, check which ones the warehouse has, and publish the missing orders to the production queue.',
      permanent: 'Never write the client id or secret in the XML. Read them from a properties file per environment, encrypt the secret, and log the client app name when the app starts.',
      where: ['src/main/mule/global.xml: anypoint-mq:default-connection', 'src/main/resources/config-prod.yaml and secure-prod.yaml'],
      prevent: ['Alert when a production queue received nothing for an hour in business hours', 'Check the client app name in the smoke test after each release'],
    },
  },

  {
    id: 'anypointmq-binary-label-corrupted',
    title: 'Shipping labels reach the printer damaged',
    severity: 'P2',
    error: 'HTTP:BAD_REQUEST: HTTP POST on resource /print failed: bad request (400), label is not a valid PDF',
    symptom: 'Labels printed from the queue are blank or rejected. The same PDF opens fine at the carrier.',
    story:
      'Bayline Carriers sends a PDF label for each shipment. bayline-labels-publisher puts the PDF into a JSON message with the shipment number and publishes it to labels-queue. labels-mq-consumer reads it and posts the PDF to the print service of the Brightmart warehouse. Since the release 90 labels a day fail. The print service says the file does not start with the PDF header.',
    app: 'bayline-labels-publisher',
    flow: {
      name: 'bayline-labelsFlow',
      steps: [
        ['src', 'HTTP Listener', 'POST /labels from Bayline Carriers'],
        ['map', 'Transform Message', 'PDF bytes read as a String in the JSON'],
        ['pub', 'Anypoint MQ Publish', 'labels-queue'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'HTTP Listener', 'POST /labels from Bayline Carriers'],
        ['map', 'Transform Message', 'PDF bytes written as Base64 in the JSON'],
        ['pub', 'Anypoint MQ Publish', 'labels-queue'],
      ],
    },
    failAt: 'map',
    metrics: [
      { id: 'bad', label: 'Labels rejected by the print service per hour', start: 90, broken: 6, patched: -12, fixed: -12 },
      { id: 'held', label: 'Shipments waiting for a label', start: 160, broken: 6, patched: -20, fixed: -20 },
    ],
    logs: {
      start: [
        ['INFO', 'bayline-labelsFlow: shipment BC-{n} label 48213 bytes published'],
        ['ERROR', 'labels-consumeFlow: HTTP:BAD_REQUEST POST /print returned 400, label is not a valid PDF, shipment BC-{n}'],
      ],
      broken: [
        ['INFO', 'bayline-labelsFlow: shipment BC-{n} label 48213 bytes published'],
        ['ERROR', 'labels-consumeFlow: HTTP:BAD_REQUEST POST /print returned 400, label is not a valid PDF, shipment BC-{n}'],
      ],
      patched: [['INFO', 'labels-replay: label of shipment BC-{n} fetched from the carrier and printed']],
      fixed: [['INFO', 'labels-consumeFlow: label of shipment BC-{n} decoded, 48213 bytes, print service returned 200']],
    },
    evidence: [
      { title: 'The transform in bayline-labels.xml', text: '%dw 2.0\noutput application/json\n---\n{\n  shipment: payload.shipmentNumber,\n  label: payload.file as String\n}' },
      { title: 'First bytes of the label, carrier against queue', text: 'Carrier:  25 50 44 46 2D 31 2E 37 0A 25 E2 E3 CF D3\nQueue:    25 50 44 46 2D 31 2E 37 0A 25 EF BF BD EF BF BD\nEF BF BD is the replacement character' },
    ],
    quick: {
      options: [
        { label: 'Fetch the 160 labels again from the Bayline Carriers API by shipment number and print them', ok: true, note: 'The labels print and the shipments move on. The publisher still mangles the next label that has bytes above 127, which is most of them.', log: [['INFO', 'labels-replay: 160 shipment numbers read from the held list'], ['INFO', 'labels-replay: labels fetched from the carrier API and printed']] },
        { label: 'Restart labels-mq-consumer', ok: false, note: 'The labels were damaged before they reached the queue. Reading them again does not repair the bytes.' },
        { label: 'Redeliver the failed messages from labels-dlq', ok: false, note: 'The messages in the dead letter queue hold the same damaged body. They fail again at the print service.' },
      ],
      relapse: 8,
      back: [['INFO', 'bayline-labelsFlow: shipment BC-{n} label 51877 bytes published'], ['ERROR', 'labels-consumeFlow: HTTP:BAD_REQUEST POST /print returned 400, label is not a valid PDF'], ['WARN', 'New labels are damaged: the transform still turns the PDF into text.']],
    },
    permanent: {
      file: 'src/main/mule/bayline-labels.xml',
      where: 'Anypoint Studio: the Transform Message of bayline-labelsFlow, and the decode step in labels-consumeFlow',
      lang: 'dataweave',
      before: `%dw 2.0
output application/json
---
{
  shipment: payload.shipmentNumber,
  label: payload.file as String
}`,
      options: [
        {
          label: 'Write the PDF bytes as Base64 and decode them in the consumer',
          ok: true,
          note: 'Base64 turns any bytes into plain characters that survive JSON and the queue. The consumer decodes the text back to the exact bytes before it posts to the print service. The message is a third larger, so keep the label well under the 10 MB limit.',
          after: `%dw 2.0
output application/json
import toBase64 from dw::core::Binaries
---
{
  shipment: payload.shipmentNumber,
  label: toBase64(payload.file as Binary),
  contentType: "application/pdf"
}

// labels-consumeFlow, before the print request:
// import fromBase64 from dw::core::Binaries
// output application/pdf --- fromBase64(payload.label)`,
        },
        {
          label: 'Add encoding="UTF-8" to the output directive',
          ok: false,
          note: 'The bytes of a PDF are not UTF-8 text. They are replaced when the file is read as a String, before the output directive runs, so the damage is already done.',
          after: `%dw 2.0
output application/json encoding="UTF-8"
---
{
  shipment: payload.shipmentNumber,
  label: payload.file as String
}`,
        },
        {
          label: 'Read the label as ISO-8859-1 in the consumer',
          ok: false,
          note: 'The consumer cannot get back bytes that were already replaced with the replacement character. A different charset on the reading side shows the same damaged data.',
          after: `%dw 2.0
output application/pdf
---
payload.label as Binary {encoding: "ISO-8859-1"}`,
        },
      ],
    },
    retest: [
      ['INFO', 'bayline-labelsFlow: shipment BC-{n} label 48213 bytes, Base64 64284 characters, published'],
      ['INFO', 'labels-consumeFlow: label decoded, 48213 bytes, header %PDF-1.7'],
      ['INFO', 'labels-consumeFlow: label of shipment BC-{n} printed, print service returned 200'],
    ],
    cause: 'A PDF is binary. The transform read the bytes as a String, and every byte that is not valid text was replaced by the replacement character. The damaged text went into the JSON and the queue, and no later step could restore the original bytes.',
    runbook: {
      quick: 'Fetch the labels again from the carrier by shipment number and print them.',
      permanent: 'Never turn binary into a String. Encode it as Base64 in the message, or store the file and send a key. Decode it in the consumer to Binary before the next call.',
      where: ['src/main/mule/bayline-labels.xml: the label field in the transform', 'The decode step before the print request in labels-consumeFlow'],
      prevent: ['Add the byte count to the message and check it after the decode', 'Test with a real file that has bytes above 127, not with a text sample'],
    },
  },

  {
    id: 'anypointmq-skipped-branch-no-ack',
    title: 'Skipped test orders return every 2 minutes and fill the dead letter queue',
    severity: 'P3',
    error: 'No error: message {id} released after lock TTL 120000 ms, deliveryCount 5, moved to orders-dlq',
    symptom: 'orders-dlq grows by 900 messages a day, all test orders. Real failures hide in the noise and support stopped looking.',
    story:
      'orders-mq-consumer reads orders-queue in MANUAL mode. A Choice router ends the flow for orders with the flag test set to true, after a log line, because those orders must not go to the warehouse. That branch never calls the ack. Each test order waits out its 2 minute lock, comes back, is skipped again, and after 5 deliveries goes to orders-dlq.',
    app: 'orders-mq-consumer',
    flow: {
      name: 'orders-consumeFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'orders-queue, MANUAL'],
        ['route', 'Choice', 'test orders: log and end, no ack'],
        ['wms', 'HTTP Request', 'POST /v1/orders'],
        ['ack', 'Anypoint MQ Ack', 'after 201'],
      ],
      handler: ['On Error Propagate', 'Anypoint MQ Nack'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'orders-queue, MANUAL'],
        ['route', 'Choice', 'test orders: log, then ack'],
        ['wms', 'HTTP Request', 'POST /v1/orders'],
        ['ack', 'Anypoint MQ Ack', 'after 201'],
      ],
    },
    failAt: 'route',
    metrics: [
      { id: 'dlq', label: 'Test orders in orders-dlq', start: 900, broken: 30, patched: -200, fixed: -900 },
      { id: 'flight', label: 'Messages in flight in orders-queue', start: 140, broken: 6, patched: -20, fixed: -20, retest: 0 },
    ],
    logs: {
      start: [
        ['INFO', 'orders-consumeFlow: order TEST-{n} skipped, test flag set'],
        ['WARN', 'Anypoint MQ: lock on message {id} expired, message released, deliveryCount 3'],
      ],
      broken: [
        ['INFO', 'orders-consumeFlow: order TEST-{n} skipped, test flag set'],
        ['WARN', 'Anypoint MQ: lock on message {id} expired, message released, deliveryCount 4'],
        ['INFO', 'Anypoint MQ: message {id} moved to orders-dlq after 5 deliveries'],
      ],
      patched: [['INFO', 'MQ console: 200 test messages deleted from orders-dlq']],
      fixed: [['INFO', 'orders-consumeFlow: order TEST-{n} skipped, test flag set, message acknowledged']],
    },
    evidence: [
      { title: 'Anypoint MQ: queues', text: 'orders-queue   in queue 12    in flight 140\norders-dlq     in queue 5,310 (900 added today)' },
      { title: 'The Choice in orders-consume.xml', text: '<choice>\n  <when expression="#[payload.test == true]">\n    <logger level="INFO"\n        message="#[\'order \' ++ payload.orderId ++ \' skipped, test flag set\']"/>\n  </when>\n  <otherwise>\n    <http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>\n    <anypoint-mq:ack config-ref="Anypoint_MQ"\n        ackToken="#[attributes.ackToken]"/>\n  </otherwise>\n</choice>' },
    ],
    quick: {
      options: [
        { label: 'Delete the test orders from orders-dlq in the MQ console after checking none is a real order', ok: true, note: 'The dead letter queue is quiet again and the real failures are visible. Test orders keep coming and the branch still never acknowledges them.', log: [['INFO', 'MQ console: 900 test messages deleted from orders-dlq']] },
        { label: 'Raise maxDeliveries of orders-queue to 50', ok: false, note: 'The test orders return 50 times before they move on, and they take consumer time on every return. The queue still never lets them go.' },
        { label: 'Restart orders-mq-consumer', ok: false, note: 'The locks of the messages in flight are released and they come back at once. The skipped messages are still not acknowledged.' },
      ],
      relapse: 8,
      back: [['INFO', 'orders-consumeFlow: order TEST-{n} skipped, test flag set'], ['WARN', 'Anypoint MQ: lock on message {id} expired, message released'], ['WARN', 'Test orders return again: the skip branch has no ack.']],
    },
    permanent: {
      file: 'src/main/mule/orders-consume.xml',
      where: 'Anypoint Studio: the Choice router of orders-consumeFlow, the branch for test orders',
      lang: 'xml',
      before: `<choice>
  <when expression="#[payload.test == true]">
    <logger level="INFO"
        message="#['order ' ++ payload.orderId ++ ' skipped, test flag set']"/>
  </when>
  <otherwise>
    <http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>
    <anypoint-mq:ack config-ref="Anypoint_MQ"
        ackToken="#[attributes.ackToken]"/>
  </otherwise>
</choice>`,
      options: [
        {
          label: 'Acknowledge the message in the skip branch too',
          ok: true,
          note: 'A skipped message is a handled message. In MANUAL mode every path must end in an ack or a nack. Now the test orders leave the queue on their first delivery, and only real failures reach the dead letter queue.',
          after: `<choice>
  <when expression="#[payload.test == true]">
    <logger level="INFO"
        message="#['order ' ++ payload.orderId ++ ' skipped, test flag set']"/>
    <anypoint-mq:ack config-ref="Anypoint_MQ"
        ackToken="#[attributes.ackToken]"/>
  </when>
  <otherwise>
    <http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>
    <anypoint-mq:ack config-ref="Anypoint_MQ"
        ackToken="#[attributes.ackToken]"/>
  </otherwise>
</choice>`,
        },
        {
          label: 'Raise the default lock TTL of orders-queue to 30 minutes',
          ok: false,
          note: 'A skipped message stays locked for 30 minutes before it returns, so the dead letter queue fills slower. The messages still never get acknowledged, and a real failed order now waits 30 minutes for its retry.',
          after: `{
  "queueId": "orders-queue",
  "fifo": false,
  "encrypted": true,
  "defaultTtl": 604800000,
  "defaultLockTtl": 1800000,
  "deadLetterQueueId": "orders-dlq",
  "maxDeliveries": 5
}`,
        },
        {
          label: 'Make the skip branch raise an error and nack the message',
          ok: false,
          note: 'A nack puts the message straight back, so the test order is read again at once, 5 times, and then it goes to the dead letter queue. It is worse than before and each test order now writes error logs.',
          after: `<when expression="#[payload.test == true]">
  <raise-error type="APP:TEST_ORDER" description="test order"/>
</when>`,
        },
      ],
    },
    retest: [
      ['INFO', 'orders-consumeFlow: order TEST-{n} skipped, test flag set'],
      ['INFO', 'orders-consumeFlow: message {id} acknowledged, deliveryCount 1'],
      ['INFO', 'Anypoint MQ: orders-queue in flight 0, orders-dlq 0 new messages in 24 hours'],
    ],
    cause: 'In MANUAL mode a message stays locked until the flow calls ack or nack. The skip branch of the Choice ended with a log line and no ack. Each test order waited for its lock to expire, came back, and after 5 deliveries went to the dead letter queue.',
    runbook: {
      quick: 'Delete the test orders from the dead letter queue after checking that none is a real order.',
      permanent: 'In MANUAL mode make sure every path ends in an ack or a nack, including skip, filter and early return branches. Prefer one ack at the end of the flow in a finally style step.',
      where: ['src/main/mule/orders-consume.xml: every branch of the Choice router'],
      prevent: ['Alert on messages in flight that stay above a normal level for 10 minutes', 'Alert on the dead letter queue growth rate, not only its depth'],
    },
  },

  {
    id: 'anypointmq-concurrency-left-at-one',
    title: 'The stock queue backlog grows during the sale',
    severity: 'P2',
    error: 'No error: oldest message in stock-queue is 3 h 10 min old',
    symptom: 'Stock levels on the web shop are hours behind. stock-queue holds 118,000 messages and the number grows during the sale.',
    story:
      'Brightmart publishes about 20 stock changes a second during the sale. stock-mq-consumer posts each change to the stock API, which answers in 330 ms. The consumer handles about 3 messages a second. During a debug session the flow was set to maxConcurrency 1 to read the logs in order, and the setting went to production with the release.',
    app: 'stock-mq-consumer',
    flow: {
      name: 'stock-consumeFlow',
      steps: [
        ['src', 'Anypoint MQ Subscriber', 'stock-queue, MANUAL'],
        ['map', 'Transform Message', 'change to stock JSON'],
        ['stk', 'HTTP Request', 'PUT /stock/{sku}, 330 ms, flow maxConcurrency 1'],
        ['ack', 'Anypoint MQ Ack', 'after 200'],
      ],
      handler: ['On Error Propagate', 'Anypoint MQ Nack'],
      after: [
        ['src', 'Anypoint MQ Subscriber', 'stock-queue, MANUAL, prefetch 32'],
        ['map', 'Transform Message', 'change to stock JSON'],
        ['stk', 'HTTP Request', 'PUT /stock/{sku}, 16 at a time'],
        ['ack', 'Anypoint MQ Ack', 'after 200'],
      ],
    },
    failAt: 'stk',
    metrics: [
      { id: 'backlog', label: 'Messages in stock-queue', start: 118000, broken: 900, patched: -15000, fixed: -15000 },
      { id: 'age', label: 'Age of the oldest message (minutes)', start: 190, broken: 3, patched: -30, fixed: -30 },
    ],
    logs: {
      start: [
        ['INFO', 'stock-consumeFlow: sku S-{n} updated in 331 ms, 3 messages per second'],
        ['WARN', 'Alert: stock-queue oldest message age 190 minutes'],
      ],
      broken: [
        ['INFO', 'stock-consumeFlow: sku S-{n} updated in 329 ms, 3 messages per second'],
        ['WARN', 'Alert: stock-queue received 1,180 and delivered 190 in the last minute'],
      ],
      patched: [['INFO', 'stock-consumeFlow: sku S-{n} updated, 4 replicas running, 11 messages per second']],
      fixed: [['INFO', 'stock-consumeFlow: sku S-{n} updated, 16 at a time, 46 messages per second']],
    },
    evidence: [
      { title: 'Anypoint MQ: stock-queue, last hour', text: 'Messages received: 71,400 (20 per second)\nMessages delivered: 10,800 (3 per second)\nMessages in queue: 118,000' },
      { title: 'The flow in stock-consume.xml', text: '<flow name="stock-consumeFlow" maxConcurrency="1">\n  <anypoint-mq:subscriber config-ref="Anypoint_MQ"\n      destination="stock-queue" acknowledgementMode="MANUAL"/>\n  <ee:transform doc:name="Change to stock"/>\n  <http:request config-ref="Stock_API" method="PUT" path="#[\'/stock/\' ++ payload.sku]"/>\n  <anypoint-mq:ack config-ref="Anypoint_MQ" ackToken="#[attributes.ackToken]"/>\n</flow>' },
      { title: 'Stock API limits', text: 'Allowed concurrent calls from one client: 40\nAverage response time: 330 ms' },
    ],
    quick: {
      options: [
        { label: 'Scale stock-mq-consumer to 6 replicas for the sale and watch the stock API', ok: true, note: 'Each replica still handles 3 a second, so the backlog drains at 18 a second at best, and it only barely beats the 20 a second arrival. The flow stays one thread per replica and the cost is 6 workers. After the sale the backlog is gone, and the next sale hits the same limit.', log: [['INFO', 'Runtime Manager: stock-mq-consumer scaled to 6 replicas'], ['INFO', 'stock-consumeFlow: 6 replicas running, 18 messages per second']] },
        { label: 'Purge stock-queue', ok: false, note: 'Purging deletes 118,000 stock changes. The shop then shows wrong stock for products that changed and may sell items that are gone.' },
        { label: 'Raise the prefetch of the subscriber to 500', ok: false, note: 'A larger buffer does not make the flow faster. The messages wait in the memory of the app while their locks run, and many return as duplicates.' },
      ],
      relapse: 8,
      back: [['INFO', 'Replicas scaled back to 1 after the sale'], ['WARN', 'Alert: stock-queue oldest message age 75 minutes'], ['WARN', 'The backlog builds again: the flow still handles one message at a time.']],
    },
    permanent: {
      file: 'src/main/mule/stock-consume.xml',
      where: 'Anypoint Studio: the flow properties and the subscriber of stock-consumeFlow',
      lang: 'xml',
      before: `<flow name="stock-consumeFlow" maxConcurrency="1">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ"
      destination="stock-queue" acknowledgementMode="MANUAL"/>
  <ee:transform doc:name="Change to stock"/>
  <http:request config-ref="Stock_API" method="PUT" path="#['/stock/' ++ payload.sku]"/>
  <anypoint-mq:ack config-ref="Anypoint_MQ" ackToken="#[attributes.ackToken]"/>
</flow>`,
      options: [
        {
          label: 'Set maxConcurrency from a property and keep the prefetch close to it',
          ok: true,
          note: 'The flow now works on 16 messages at once, about 48 a second on one replica, under the limit of 40 concurrent calls of the stock API. The prefetch of 32 keeps only a few messages waiting, so their locks do not run out. Dev keeps 1 in its own properties file when order matters in the logs.',
          after: `<flow name="stock-consumeFlow" maxConcurrency="\${mq.maxConcurrency}">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ"
      destination="stock-queue" acknowledgementMode="MANUAL">
    <anypoint-mq:subscriber-type>
      <anypoint-mq:prefetch maxLocalMessages="\${mq.prefetch}"/>
    </anypoint-mq:subscriber-type>
  </anypoint-mq:subscriber>
  <ee:transform doc:name="Change to stock"/>
  <http:request config-ref="Stock_API" method="PUT" path="#['/stock/' ++ payload.sku]"/>
  <anypoint-mq:ack config-ref="Anypoint_MQ" ackToken="#[attributes.ackToken]"/>
</flow>`,
        },
        {
          label: 'Put the HTTP request in an async scope',
          ok: false,
          note: 'The async scope returns at once, so the ack runs before the stock API answered. The queue empties fast and a failed update is lost, because the message is already acknowledged.',
          after: `<flow name="stock-consumeFlow" maxConcurrency="1">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ"
      destination="stock-queue" acknowledgementMode="MANUAL"/>
  <async>
    <http:request config-ref="Stock_API" method="PUT" path="#['/stock/' ++ payload.sku]"/>
  </async>
  <anypoint-mq:ack config-ref="Anypoint_MQ" ackToken="#[attributes.ackToken]"/>
</flow>`,
        },
        {
          label: 'Remove maxConcurrency and set prefetch maxLocalMessages to 1000',
          ok: false,
          note: 'The flow can work in parallel again, but 1000 messages are fetched and locked at once. The lock of the last ones runs out before they are reached, they return as duplicates, and 1000 parallel calls go over the 40 concurrent calls of the stock API.',
          after: `<flow name="stock-consumeFlow">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ"
      destination="stock-queue" acknowledgementMode="MANUAL">
    <anypoint-mq:subscriber-type>
      <anypoint-mq:prefetch maxLocalMessages="1000"/>
    </anypoint-mq:subscriber-type>
  </anypoint-mq:subscriber>
  <ee:transform doc:name="Change to stock"/>
  <http:request config-ref="Stock_API" method="PUT" path="#['/stock/' ++ payload.sku]"/>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'stock-consumeFlow: maxConcurrency 16, prefetch 32'],
      ['INFO', 'stock-consumeFlow: 46 messages per second, stock API calls in flight 16 of 40'],
      ['INFO', 'Anypoint MQ: stock-queue 118,000 messages down to 0, oldest message age 2 seconds'],
    ],
    cause: 'maxConcurrency 1 lets the flow work on one message at a time. With a 330 ms call that is 3 messages a second, while the sale sends 20 a second. The setting was made for debugging in dev and shipped to production, and no property file separated the two environments.',
    runbook: {
      quick: 'Add replicas for the sale and watch the stock API, then remove them when the backlog is gone.',
      permanent: 'Set maxConcurrency from a property per environment. Compute it from the arrival rate times the call time, stay under the limit of the downstream API, and keep the prefetch near the concurrency.',
      where: ['src/main/mule/stock-consume.xml: maxConcurrency of the flow and prefetch of the subscriber', 'src/main/resources/config-prod.yaml: mq.maxConcurrency and mq.prefetch'],
      prevent: ['Alert on the oldest message age and on arrival rate above delivery rate', 'Load test with the sale rate before each release, in an environment that uses the production properties']
    },
  },
]
