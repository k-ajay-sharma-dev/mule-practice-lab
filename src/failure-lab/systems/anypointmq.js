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
    guide: {
      plain: {
        happened: 'The warehouse API was down for 40 minutes, and 214 orders never reached the warehouse.',
        why: 'The queue shows nothing waiting, so Anypoint MQ believes every order was handled. The flow told it "done" even when the warehouse call failed.',
        goal: 'Find where the flow tells the queue "done", and change the file so the queue hears it only after the warehouse says yes.',
      },
      terms: [
        ['Acknowledge (ack)', 'A message to the queue that says "I handled this one, you can delete it".'],
        ['Nack', 'A message to the queue that says "I could not handle this one, keep it and give it out again".'],
        ['AUTO mode', 'The queue is told "done" by itself when the flow ends without an error.'],
        ['MANUAL mode', 'The flow must call ack or nack itself. Until then the message stays locked in the queue.'],
        ['On Error Continue', 'An error handler that logs the error and lets the flow end as if it had worked.'],
      ],
      tools: [
        { id: 'mq', title: 'Anypoint MQ: orders-queue', relevant: true, text: 'Messages in queue: 0\nMessages in flight: 0\nMessages received last hour: 1,402', says: 'The queue is empty although 214 orders failed. Anypoint MQ deleted them, so something told it they were done.' },
        { id: 'xml', title: 'The flow file orders-consume.xml', relevant: true, text: 'anypoint-mq:subscriber   acknowledgementMode="AUTO"\nhttp:request             POST /v1/orders\non-error-continue        type="ANY", logs error.description\n(no anypoint-mq:ack, no anypoint-mq:nack)', says: 'AUTO plus On Error Continue ends every failed order as a success, so the queue deletes the message.' },
        { id: 'log', title: 'Runtime Manager: application log', relevant: true, text: 'ERROR HTTP:SERVICE_UNAVAILABLE POST /v1/orders returned 503, order NW-50731\nINFO  Anypoint MQ: message 9c41 acknowledged (flow completed)\n(the same two lines, 214 times between 01:20 and 02:00)', says: 'Each 503 is followed by an acknowledgement of the same message. The failure was logged and the order was still marked done.' },
        { id: 'wms', title: 'Warehouse API status page', relevant: false, text: '01:20 Planned maintenance started, API returns 503\n02:00 Maintenance finished\nStatus now: healthy', says: 'The outage was planned and is over. It explains why the calls failed, not why the orders were lost.' },
        { id: 'dlq', title: 'Anypoint MQ: the dead letter queue of orders-queue', relevant: false, text: 'Messages in the dead letter queue: 0\nMoved in the last 24 hours: 0', says: 'Nothing was moved here, because the messages were acknowledged and never counted as failed.' },
        { id: 'net', title: 'Network and connection of the worker', relevant: false, text: 'Connection to Anypoint MQ: ok\nTLS handshake: ok\nTimeouts: 0', says: 'The app reaches the queue fine. This is not a connection problem.' },
      ],
      edit: {
        hints: [
          'Two places decide what the queue is told: how the subscriber acknowledges, and what the error handler does with a failure.',
          'Use MANUAL on the subscriber, put an ack after the warehouse call, make the handler propagate, and nack inside it.',
          `mode: MANUAL. ack: <anypoint-mq:ack config-ref="Anypoint_MQ" ackToken="#[attributes.ackToken]"/>. Handler: propagate, a WARN logger, and a nack with the same ackToken.`,
        ],
        template: `<flow name="orders-consumeFlow">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ"
      destination="orders-queue" acknowledgementMode="[[mode|AUTO]]"/>
  <ee:transform doc:name="Order to WMS"/>
  <http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>
  [[ack|]]
  <error-handler>
    <on-error-[[eo|continue]] type="ANY">
      [[lg|<logger level="ERROR" message="#[error.description]]]"/>
      [[nack|]]
    </on-error-[[ec|continue]]>
  </error-handler>
</flow>`,
        pass: {
          mode: 'MANUAL',
          ack: '<anypoint-mq:ack config-ref="Anypoint_MQ" ackToken="#[attributes.ackToken]"/>',
          eo: 'propagate',
          ec: 'propagate',
          lg: `<logger level="WARN" message="#['nack ' ++ attributes.messageId`,
          nack: '<anypoint-mq:nack config-ref="Anypoint_MQ" ackToken="#[attributes.ackToken]"/>',
        },
        fields: {
          mode: { accept: (v) => /^manual$/i.test(v.replace(/["']/g, '')), note: 'In AUTO mode the queue is still told "done" before the flow knows the warehouse answered.' },
          ack: { accept: (v) => /^<anypoint-mq:ack\s+(?=.*ackToken\s*=\s*["']#\[attributes\.ackToken\]["']).*\/>$/i.test(v), note: 'No ack runs after the warehouse call, so a good order is never told "done" in MANUAL mode.' },
          eo: { accept: (v) => /^propagate$/i.test(v), note: 'On Error Continue still ends a failed order as a success.' },
          ec: { accept: (v) => /^propagate$/i.test(v), note: 'The closing tag must match the opening tag: on-error-propagate.' },
          lg: { accept: (v) => /^<logger\b(?=[^>]*level\s*=\s*["']WARN["'])/i.test(v), note: 'The logger still says ERROR, so a message that goes back to the queue is not shown as a retry.' },
          nack: { accept: (v) => /^<anypoint-mq:nack\s+(?=.*ackToken\s*=\s*["']#\[attributes\.ackToken\]["']).*\/>$/i.test(v), note: 'The handler never nacks, so a failed order stays locked and is not given out again at once.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'orders-consumeFlow: HTTP:SERVICE_UNAVAILABLE POST /v1/orders returned 503, order NW-50731'],
          ['INFO', 'Anypoint MQ: message 9c41 acknowledged anyway, the order is lost again'],
        ],
      },
    },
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
    second: {
      title: 'Orders are posted twice after an acknowledgement fails',
      symptom: 'After the fix, the warehouse shows about 12 orders a day that were created twice. Each one has two different posting times.',
      error: 'No error: the warehouse API accepted the same order number twice (201 both times)',
      log: [
        ['INFO', 'orders-consumeFlow: order NW-{n} posted, warehouse returned 201'],
        ['WARN', 'orders-consumeFlow: ANYPOINT-MQ:CONNECTIVITY ack of message {id} failed, the lock was already released'],
        ['INFO', 'Anypoint MQ: the same message is delivered again, deliveryCount 2'],
        ['INFO', 'orders-consumeFlow: order NW-{n} posted, warehouse returned 201 (deliveryCount 2)'],
      ],
      causes: [
        { label: 'The warehouse API creates two orders for one request, so every order is doubled.', ok: false },
        { label: 'The ack runs after the HTTP request. When the ack fails, the message returns to the queue and the order is posted again, because nothing checks whether it was already posted.', ok: true },
        { label: 'The On Error Propagate nack runs after a good post and puts the message back.', ok: false },
        { label: 'The web shop publishes some orders twice to orders-queue.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-consume.xml: an Idempotent Message Validator before the HTTP request in orders-consumeFlow',
      fix: [
        { label: 'Add an Idempotent Message Validator on the order number, with a persistent object store, before the warehouse call', ok: true, note: 'A redelivered message now fails the check on its order number, and the flow acknowledges it without a second post. The object store must be persistent, so a restart does not forget the numbers.', log: [['INFO', 'orders-consumeFlow: order NW-{n} already posted, message acknowledged without a second post']] },
        { label: 'Retry the ack 5 times with until-successful', ok: false, note: 'When the lock is already released, a retry of the ack cannot succeed. A crash between the post and the ack still sends the message back.' },
        { label: 'Raise the lock TTL of orders-queue to 30 minutes', ok: false, note: 'A longer lock does not help once the ack call itself fails or the app stops after the post. It also makes a real failed order wait 30 minutes for its retry.' },
        { label: 'Set maxDeliveries of orders-queue to 1', ok: false, note: 'The second delivery goes to the dead letter queue, so the duplicate post stops. Every order that needs a retry after a warehouse error goes there too.' },
      ],
      deployed: [['INFO', 'orders-consumeFlow: 6 redeliveries acknowledged without a post, 0 duplicate orders in the warehouse report']],
      lesson: 'Acknowledging only after the work gives at least once delivery, so a message can come twice. Check for repeats on the business key, and test by stopping the app between the post and the ack.',
    },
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
    guide: {
      plain: {
        happened: 'Large invoices are booked twice in the finance system. Small ones are fine.',
        why: 'When a consumer takes a message, the queue locks it for 60 seconds. A large invoice needs about 90 seconds, so the lock runs out, the queue gives the message to the other replica, and both post it.',
        goal: 'Find the lock time in the subscriber, make it longer than the slowest invoice, and add a check that stops a second posting of the same invoice.',
      },
      terms: [
        ['Acknowledgement timeout', 'How long the queue keeps a message locked for one consumer before it gives it to someone else.'],
        ['Replica', 'One running copy of the app. Here two copies read the same queue.'],
        ['Redelivery', 'The queue gives the same message out again. The message then shows deliveryCount 2.'],
        ['Prefetch', 'How many messages a consumer takes in advance. They wait in its memory while their locks run.'],
        ['Idempotent', 'Safe to do twice: the second try is recognised and does nothing.'],
      ],
      tools: [
        { id: 'fin', title: 'Finance API: invoices received for BC-88412', relevant: true, text: 'BC-88412   replica-0   01:12:04   201 after 87 s\nBC-88412   replica-1   01:13:05   201 after 84 s', says: 'The same invoice was posted twice, 61 seconds apart, by two different replicas.' },
        { id: 'xml', title: 'The subscriber in invoices-consume.xml', relevant: true, text: 'acknowledgementMode="AUTO"\nacknowledgementTimeout="60"\nacknowledgementTimeoutUnit="SECONDS"\n(no idempotent check before the HTTP request)', says: 'The lock is 60 seconds, shorter than the 90 seconds a large invoice needs, and nothing stops a second posting.' },
        { id: 'attr', title: 'Message attributes of the second delivery', relevant: true, text: 'messageId: 7b1f0c2e\ndeliveryCount: 2\nLog: ack timeout of 60000 ms reached, message released', says: 'The same message came back because the queue released it while the first replica was still working.' },
        { id: 'api', title: 'Finance API: response times', relevant: false, text: 'Small invoice: about 5 s\nLarge invoice, 3,000 lines: up to 90 s\nErrors in the last 24 hours: 0', says: 'The finance API is slow for large invoices but answers 201 every time. It is not failing.' },
        { id: 'rep', title: 'Runtime Manager: replicas', relevant: false, text: 'invoices-mq-consumer: 2 replicas, both running\nRestarts in the last 24 hours: 0', says: 'Both replicas are healthy and none restarted. The duplicate does not come from a crash.' },
        { id: 'net', title: 'Network between the app and Anypoint MQ', relevant: false, text: 'Connection: ok\nTimeouts: 0\nTLS handshake: ok', says: 'The connection is fine. This is not a network problem.' },
      ],
      edit: {
        hints: [
          'The lock time is set on the subscriber. It must be longer than the slowest invoice, and the unit must match the number.',
          'Use a lock of minutes, not seconds, and open the subscriber so it can hold a small prefetch. Then add a check on the invoice number.',
          `t: \${mq.ackTimeoutMinutes} (a few minutes). u: MINUTES. sub: >. Add prefetch maxLocalMessages="2", close the subscriber, and add an idempotent-message-validator with idExpression #[payload.invoiceNumber] and an objectStore.`,
        ],
        template: `<anypoint-mq:subscriber config-ref="Anypoint_MQ"
    destination="invoices-queue" acknowledgementMode="AUTO"
    acknowledgementTimeout="[[t|60]]"
    acknowledgementTimeoutUnit="[[u|SECONDS]]"[[sub|/>]]
[[pf|]]
[[cl|]]
[[idem|]]
<ee:transform doc:name="Invoice to finance"/>
<http:request config-ref="Finance_API" method="POST" path="/invoices"/>`,
        pass: {
          t: '${mq.ackTimeoutMinutes}',
          u: 'MINUTES',
          sub: '>',
          pf: '<anypoint-mq:subscriber-type> <anypoint-mq:prefetch maxLocalMessages="2"/> </anypoint-mq:subscriber-type>',
          cl: '</anypoint-mq:subscriber>',
          idem: '<idempotent-message-validator idExpression="#[payload.invoiceNumber]" objectStore="posted-invoices"/>',
        },
        fields: {
          t: { accept: (v) => /^(\$\{[\w.]+\}|[3-9]|[12]\d|30)$/.test(v), note: 'The lock is still too short, or so long that a failed invoice waits for hours. A few minutes is right.' },
          u: { accept: (v) => /^minutes$/i.test(v), note: 'The unit is still seconds, so the lock stays shorter than the slowest invoice.' },
          sub: { accept: (v) => v === '>', note: 'The subscriber is still closed with />, so it cannot hold the prefetch setting.' },
          pf: { accept: (v) => /^<anypoint-mq:subscriber-type>\s*<anypoint-mq:prefetch\s+maxLocalMessages\s*=\s*["']([1-9]|10)["']\s*\/>\s*<\/anypoint-mq:subscriber-type>$/i.test(v), note: 'The subscriber has no small prefetch, so messages can wait in a local buffer while their locks run.' },
          cl: { accept: (v) => /^<\/anypoint-mq:subscriber>$/i.test(v), note: 'The subscriber element is not closed.' },
          idem: { accept: (v) => /^<idempotent-message-validator\b(?=.*idExpression\s*=\s*["']#\[payload\.invoiceNumber\]["']).*objectStore\s*=/i.test(v), note: 'Nothing checks the invoice number, so a redelivered invoice would still be posted a second time.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'replica-0 invoices-consumeFlow: invoice BC-88412, 2875 lines, posting'],
          ['WARN', 'Anypoint MQ: ack timeout reached for message 7b1f0c2e, message released, deliveryCount 2, the change did not stop the duplicate'],
        ],
      },
    },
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
    second: {
      title: 'Invoices wait 10 minutes after a release',
      symptom: 'After each release, 6 to 8 invoices reach finance about 10 minutes late. On normal days all is fine.',
      error: 'No error: invoices wait in invoices-queue under a lock held by a consumer that is gone',
      log: [
        ['INFO', 'Runtime Manager: replica-1 of invoices-mq-consumer stopped for the rolling release'],
        ['WARN', 'Anypoint MQ: 7 messages in flight on a stopped consumer, locked until the 10 minute ack timeout'],
        ['INFO', 'invoices-consumeFlow: invoice BC-{n}, 40 lines, posted in 4 s, 9 min 52 s after it was published'],
      ],
      causes: [
        { label: 'The finance API is slow after a release, so small invoices take minutes to post.', ok: false },
        { label: 'The idempotent validator holds the invoice until its object store entry expires.', ok: false },
        { label: 'The 10 minute lock of the messages on a stopped replica has to run out before another replica can take them.', ok: true },
        { label: 'The prefetch of 2 keeps the messages in a buffer of the other replica.', ok: false },
      ],
      fixWhere: 'src/main/mule/invoices-consume.xml and the application settings: acknowledgementTimeout of the subscriber and the graceful shutdown time',
      fix: [
        { label: 'Set the ack timeout back to 60 seconds', ok: false, note: 'The late invoices go away, and large invoices that take 90 seconds are released and posted twice again.' },
        { label: 'Set the ack timeout to 3 minutes and give the app a graceful shutdown time of 3 minutes, so a stopping replica finishes and acknowledges its messages', ok: true, note: 'A lock of 3 minutes is still twice the 90 second worst case, and a replica stopped in a normal release finishes its messages first, so no lock is left behind. A crash can still hold a message for 3 minutes, not 10.', log: [['INFO', 'invoices-consumeFlow: shutdown requested, waiting for 7 messages in work']] },
        { label: 'Scale invoices-mq-consumer to 4 replicas', ok: false, note: 'More replicas do not release a lock. The messages of the stopped replica stay hidden until the 10 minutes end.' },
        { label: 'Remove the idempotent validator', ok: false, note: 'The validator holds nothing back. Without it a real redelivery after a crash posts the invoice twice.' },
      ],
      deployed: [['INFO', 'invoices-consumeFlow: replica-1 stopped, 7 messages finished and acknowledged, 0 left locked']],
      lesson: 'A long lock protects a slow message, and it also hides a message for as long when its owner is gone. Pick the timeout from the slowest message with a small margin, stop apps gracefully, and test a rolling release under load.',
    },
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
    guide: {
      plain: {
        happened: 'One message fails every few seconds with the same parse error, and its delivery count is in the thousands.',
        why: 'A partner test tool put XML on a queue that expects JSON. The app can never read it, so it sends it back, and the queue gives it out again. Nothing tells the queue to stop.',
        goal: 'Find which queue setting is missing, then add it to the queue file so a message that keeps failing is moved aside after a few tries.',
      },
      terms: [
        ['Poison message', 'A message that can never be processed, so it fails every time it is tried.'],
        ['Delivery count', 'How many times the queue has given out the same message.'],
        ['Dead letter queue (DLQ)', 'A second queue that keeps the messages that failed too often, so someone can look at them.'],
        ['maxDeliveries', 'The number of tries after which the queue moves a message to the dead letter queue.'],
        ['Lock TTL', 'How long a message stays hidden from other consumers while one consumer holds it.'],
      ],
      tools: [
        { id: 'set', title: 'Anypoint MQ: orders-queue settings', relevant: true, text: 'Type: Standard\nDefault TTL: 7 days\nDefault lock TTL: 2 minutes\nDead letter queue: none\nMax deliveries: none', says: 'The queue has no dead letter queue and no limit on tries, so a failing message has nowhere to go.' },
        { id: 'msg', title: 'The bad message in the MQ console', relevant: true, text: 'messageId: 3e90a1b4\ndeliveryCount: 4012\nbody: <order><id>TEST-1</id></order>', says: 'The body is XML on a JSON queue, and it has been given out over 4,000 times.' },
        { id: 'log', title: 'Runtime Manager: application log', relevant: true, text: 'ERROR MULE:EXPRESSION Unexpected character < at payload@[1:1], deliveryCount 4000\n(the same line every few seconds since 01:05)\nINFO  order NW-50731 posted, warehouse returned 201', says: 'One message fails in a loop while the good orders around it still pass.' },
        { id: 'wms', title: 'Warehouse API dashboard', relevant: false, text: 'Requests per minute: normal\nErrors: 0\nAverage response time: 120 ms', says: 'The warehouse is healthy. The failure happens before the call to it.' },
        { id: 'wrk', title: 'Runtime Manager: worker health', relevant: false, text: 'Worker status: running\nRestarts in the last 24 hours: 0\nMemory: normal', says: 'The app is healthy, only busy with the same message. This is a result of the loop, not the cause.' },
        { id: 'net', title: 'Network between the app and Anypoint MQ', relevant: false, text: 'Connection: ok\nTimeouts: 0', says: 'The app reads the queue without trouble. This is not a connection problem.' },
      ],
      edit: {
        hints: [
          'The queue file has no place to say where a failing message should go, or after how many tries.',
          'Add two settings after the lock time: a dead letter queue id and a delivery limit. The first line needs a comma before it.',
          `c: a comma. dlq: "deadLetterQueueId": "orders-dlq", and max: "maxDeliveries": 5 (a small number, 5 is a good one).`,
        ],
        template: `{
  "queueId": "orders-queue",
  "fifo": false,
  "encrypted": true,
  "defaultTtl": 604800000,
  "defaultLockTtl": [[lock|120000]][[c|]]
  [[dlq|]]
  [[max|]]
}`,
        pass: {
          c: ',',
          dlq: '"deadLetterQueueId": "orders-dlq",',
          max: '"maxDeliveries": 5',
        },
        fields: {
          lock: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 30000 && Number(v) <= 600000, note: 'The lock time is not the problem. Keep it between 30 seconds and 10 minutes.' },
          c: { accept: (v) => v === ',', note: 'The line before the new settings needs a comma, or the file is not valid JSON.' },
          dlq: { accept: (v) => /^"deadLetterQueueId"\s*:\s*"orders-dlq"\s*,$/.test(v), note: 'The queue still has no dead letter queue, so a failing message has nowhere to go.' },
          max: { accept: (v) => /^"maxDeliveries"\s*:\s*([1-9]|10)$/.test(v), note: 'The queue has no sensible limit on tries. Use a small number so a bad message leaves after a few tries.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'orders-consumeFlow: MULE:EXPRESSION Unexpected character \'<\' at payload@[1:1], deliveryCount 4040'],
          ['WARN', 'Anypoint MQ: the message is still tried again, no dead letter queue or limit applies'],
        ],
      },
    },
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
    second: {
      title: 'Bad messages expire in the dead letter queue over the weekend',
      symptom: 'Support opened orders-dlq on Monday and found it empty, though the alert fired on Saturday. The partner asks which messages failed and nobody can say.',
      error: 'No error: messages expired in orders-dlq after 2 days',
      log: [
        ['INFO', 'Anypoint MQ: message {id} moved to orders-dlq after 5 deliveries'],
        ['WARN', 'Alert: orders-dlq has 7 messages, sent to integration-support (Saturday 03:10)'],
        ['INFO', 'Anypoint MQ: orders-dlq has 0 subscribers, 0 deliveries'],
        ['WARN', 'Anypoint MQ: 7 messages in orders-dlq expired (TTL 172800000 ms), oldest age 2 days'],
      ],
      causes: [
        { label: 'A consumer reads orders-dlq and acknowledges the messages.', ok: false },
        { label: 'maxDeliveries of 5 moves a message too early, so support never sees the original.', ok: false },
        { label: 'The alert did not fire, so nobody looked in time.', ok: false },
        { label: 'orders-dlq has its own default TTL of 2 days, shorter than the time until support looks on Monday.', ok: true },
      ],
      fixWhere: 'mq-config/orders-dlq.json: defaultTtl of the dead letter queue',
      fix: [
        { label: 'Raise the default TTL of orders-queue to 14 days', ok: false, note: 'The TTL of the main queue does not apply to messages that sit in the dead letter queue. orders-dlq keeps its own 2 days.' },
        { label: 'Add a flow that reads orders-dlq and acknowledges each message after logging it', ok: false, note: 'Acknowledging deletes the message, and a log line is a poor copy of the body. The original is gone.' },
        { label: 'Set the default TTL of orders-dlq to 14 days and alert when its oldest message is older than 1 day', ok: true, note: 'The dead letter queue now keeps a message across a long weekend and a holiday, and the age alert pulls support in before it expires. The setting is kept in the repository like the one of the main queue.' },
        { label: 'Lower maxDeliveries to 2', ok: false, note: 'Messages reach the dead letter queue sooner, and they still expire there after 2 days.' },
      ],
      deployed: [['INFO', 'Anypoint MQ: orders-dlq defaultTtl 1209600000 ms, 7 messages kept, oldest age 2 days 6 h']],
      lesson: 'A dead letter queue is a queue with its own settings, so a message can expire there like anywhere else. Set its TTL from the longest time support may need, and alert on message age as well as depth.',
    },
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
    guide: {
      plain: {
        happened: 'The nightly catalog publish fails for the Garden category, so the web shop keeps prices that are a day old.',
        why: 'Anypoint MQ accepts messages up to 10 MB. The flow sends a whole category with its images as one message, and Garden grew to 14.2 MB.',
        goal: 'Find what the flow puts in the message, then change the file so the big body is stored elsewhere and the message carries only a small pointer to it.',
      },
      terms: [
        ['Message size limit', 'The biggest message Anypoint MQ accepts. Here it is 10 MB, and it cannot be raised.'],
        ['Base64', 'A way to write an image as plain text. The text is about a third larger than the image.'],
        ['Claim check', 'You leave the big item in a store and send only a ticket. The reader uses the ticket to fetch the item.'],
        ['Object storage (S3)', 'A place to keep files. Each file is found by its key, which is like a path.'],
        ['Lifecycle rule', 'A bucket setting that deletes old files by itself after a set time.'],
      ],
      tools: [
        { id: 'size', title: 'Message size by category, last night', relevant: true, text: 'TOOLS     6.1 MB\nKITCHEN   8.7 MB\nGARDEN   14.2 MB  failed\nLimit    10.0 MB', says: 'Only Garden is over the limit, and Kitchen is close, so the size grows with the category.' },
        { id: 'xml', title: 'The publish in catalog-publish.xml', relevant: true, text: 'anypoint-mq:publish  destination="catalog-queue"\nanypoint-mq:body     #[payload]\n(the whole category, images included, is the body)', says: 'The body is the entire payload, so the message is as big as the category.' },
        { id: 'log', title: 'Runtime Manager: application log', relevant: true, text: 'INFO  category TOOLS, 1210 products, 6.1 MB, published\nERROR ANYPOINT-MQ:PUBLISHING Message body size 14.2 MB exceeds the maximum allowed size of 10 MB, category GARDEN', says: 'Small categories publish fine and only the large one is refused. The refusal is about size.' },
        { id: 'db', title: 'Product database: the Garden query', relevant: false, text: 'Garden products: more than 3,000\nQuery time: normal\nErrors: 0', says: 'The database returns every product without trouble. The problem starts at the publish.' },
        { id: 'shop', title: 'Runtime Manager: webshop-catalog-consumer', relevant: false, text: 'Status: running\nMessages waiting in catalog-queue: 0', says: 'The web shop consumer is healthy and waiting. It gets nothing for Garden because nothing was published.' },
        { id: 'acc', title: 'Anypoint MQ: client app and connection', relevant: false, text: 'Client app: valid\nConnection: ok\nOther categories published tonight: yes', says: 'Access works, since other categories went through. This is not a login problem.' },
      ],
      edit: {
        hints: [
          'The message must stay small whatever the category size. The body has to go somewhere else, and the message carries only where to find it.',
          'Add two lines before the publish: one that makes a unique key, one that puts the body in S3. Then make the message body a small JSON with the key.',
          `sv: a set-variable named claimKey with uuid() in the value. s3: <s3:put-object ... key="#[vars.claimKey]"/>. body: output application/json --- { category: vars.category, bucket: p('claimcheck.bucket'), key: vars.claimKey, products: vars.productCount }`,
        ],
        template: `[[sv|]]
[[s3|]]
<anypoint-mq:publish config-ref="Anypoint_MQ"
    destination="catalog-queue">
  <anypoint-mq:body>#[[[body|payload]]]</anypoint-mq:body>
</anypoint-mq:publish>`,
        pass: {
          sv: `<set-variable variableName="claimKey" value="#['catalog/' ++ vars.category ++ '/' ++ uuid() ++ '.json']"/>`,
          s3: '<s3:put-object config-ref="ClaimCheck_S3" bucketName="${claimcheck.bucket}" key="#[vars.claimKey]"/>',
          body: `output application/json --- { category: vars.category, bucket: p('claimcheck.bucket'), key: vars.claimKey, products: vars.productCount }`,
        },
        fields: {
          sv: { accept: (v) => /^<set-variable\b(?=.*variableName\s*=\s*["']claimKey["'])(?=.*uuid\(\)).*\/>$/i.test(v), note: 'No unique key is made, so two nights could write to the same S3 file.' },
          s3: { accept: (v) => /^<s3:put-object\b(?=.*key\s*=\s*["']#\[vars\.claimKey\]["']).*\/>$/i.test(v), note: 'The body is not stored in S3 under the key, so there is nothing for the reader to fetch.' },
          body: { accept: (v) => /key\s*:\s*vars\.claimKey/.test(v) && /bucket\s*:/.test(v) && !/^payload$/.test(v), note: 'The message still carries the whole category, or it carries no key to find the stored body.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'catalog-publishFlow: category TOOLS, 1210 products, 6.1 MB, published'],
          ['ERROR', 'catalog-publishFlow: ANYPOINT-MQ:PUBLISHING Message body size 14.4 MB exceeds the maximum allowed size of 10 MB, category GARDEN'],
        ],
      },
    },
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
    second: {
      title: 'The web shop runs out of memory on big categories',
      symptom: 'Garden publishes now, but the web shop consumer restarts every night while it loads the category. Prices of the big categories stay a day old.',
      error: 'java.lang.OutOfMemoryError: Java heap space while parsing the claim check body of GARDEN',
      log: [
        ['INFO', 'webshop-catalog-consumer: claim check for GARDEN read, body catalog/GARDEN/{id}.json fetched from S3, 14.6 MB'],
        ['ERROR', 'webshop-catalog-consumer: java.lang.OutOfMemoryError: Java heap space while parsing the body'],
        ['WARN', 'Runtime Manager: replica of webshop-catalog-consumer restarted, last exit out of memory, 0.1 vCore'],
      ],
      causes: [
        { label: 'The consumer loads the whole body and parses it into one object in memory, which is several times the 14.6 MB, on a small worker.', ok: true },
        { label: 'The claim check key is wrong, so the S3 object is not found.', ok: false },
        { label: 'The S3 lifecycle rule already deleted the object.', ok: false },
        { label: 'The publish to Anypoint MQ fails again over the size limit.', ok: false },
      ],
      fixWhere: 'src/main/mule/catalog-consume.xml in the web shop consumer: the S3 Get Object, its streaming strategy and the processing of the products',
      fix: [
        { label: 'Move webshop-catalog-consumer to 1 vCore', ok: false, note: 'The heap is larger and the body is still loaded whole. A category that grows by a third fails again, and the cost is 10 times higher.' },
        { label: 'Raise the S3 read timeout to 120 seconds', ok: false, note: 'The fetch is not slow. The app runs out of memory while it parses the body, so more time changes nothing.' },
        { label: 'Compress the body in S3 with gzip', ok: false, note: 'The consumer unzips it into the same large object in memory, and base64 images hardly shrink.' },
        { label: 'Read the S3 object as a stream and process the products one at a time with For Each', ok: true, note: 'A repeatable file store stream keeps the body on disk, and For Each over a streamed array handles one product at a time. Memory use stays flat whether the category has 3,000 or 30,000 products.', log: [['INFO', 'webshop-catalog-consumer: GARDEN streamed from S3, 3200 products updated, heap peak 180 MB']] },
      ],
      deployed: [['INFO', 'Runtime Manager: webshop-catalog-consumer, 0 restarts in 7 days, heap peak 180 MB of 512 MB']],
      lesson: 'The claim check moved the large body from the queue to the consumer. Every reader of the body has to stream it. Test the consumer with the largest category on the smallest worker size.',
    },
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
    guide: {
      plain: {
        happened: 'The warehouse API was down for 30 minutes, and 3,200 good orders ended in the dead letter queue.',
        why: 'The app kept taking orders while the warehouse was down. Each order failed 5 times in seconds, so the queue moved it aside as "bad". The orders are fine, and nothing sends them back.',
        goal: 'Find why the app keeps taking messages during an outage, then add a circuit breaker so it pauses and the orders wait in the main queue.',
      },
      terms: [
        ['Dead letter queue (DLQ)', 'A queue for messages that failed too often. It is meant for bad data, not for an outage.'],
        ['Delivery count', 'How many times the queue has given out the same message. After 5 it moves to the DLQ here.'],
        ['Circuit breaker', 'A switch that opens after several errors in a row and pauses the work for a while.'],
        ['Trip timeout', 'How long the breaker stays open before it lets one test message through.'],
        ['Connectivity error', 'The app could not reach the other system at all, for example "connection refused".'],
      ],
      tools: [
        { id: 'mq', title: 'Anypoint MQ: the queues', relevant: true, text: 'orders-queue   in queue 0       in flight 0\norders-dlq     in queue 3,200', says: 'The main queue is empty and the dead letter queue holds every order of the outage.' },
        { id: 'msg', title: 'One message in orders-dlq', relevant: true, text: 'deliveryCount: 5\nfirst delivery 01:31:02, last delivery 01:31:40\nbody: {"orderId":"NW-50731","lines":3, ...}', says: 'A good order was tried 5 times in 38 seconds. The data is fine, the tries came too fast.' },
        { id: 'xml', title: 'The subscriber in orders-consume.xml', relevant: true, text: 'anypoint-mq:subscriber  acknowledgementMode="MANUAL"\n(no circuit breaker)\n(nothing pauses the subscriber when the warehouse call fails)', says: 'The subscriber keeps pulling messages while every warehouse call fails, so each message burns its tries.' },
        { id: 'wms', title: 'Warehouse API status page', relevant: false, text: '01:30 API went down\n02:00 API back, answering 201', says: 'The API is healthy again. It explains the errors, not why the orders sit in the dead letter queue.' },
        { id: 'data', title: 'Order data check on a sample of the DLQ', relevant: false, text: 'Orders checked: 50\nValid JSON: 50\nAll fields present: 50', says: 'The orders themselves are good, so the data is not the problem.' },
        { id: 'net', title: 'Network between the app and Anypoint MQ', relevant: false, text: 'Connection to Anypoint MQ: ok\nTimeouts: 0', says: 'The queue connection is fine. The connection that was down is the one to the warehouse.' },
      ],
      edit: {
        hints: [
          'The subscriber needs a child element that pauses it after a few connectivity errors in a row.',
          'Open the subscriber, add the circuit breaker for HTTP:CONNECTIVITY errors with a small threshold and a trip timeout, and close the subscriber.',
          `o: >. cb: <anypoint-mq:circuit-breaker onErrorTypes="HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE" errorsThreshold="5" tripTimeout="60" tripTimeoutUnit="SECONDS"/>. cl: </anypoint-mq:subscriber>`,
        ],
        template: `<anypoint-mq:subscriber config-ref="Anypoint_MQ"
    destination="orders-queue" acknowledgementMode="MANUAL"[[o|/>]]
[[cb|]]
[[cl|]]`,
        pass: {
          o: '>',
          cb: '<anypoint-mq:circuit-breaker onErrorTypes="HTTP:CONNECTIVITY, HTTP:SERVICE_UNAVAILABLE" errorsThreshold="5" tripTimeout="60" tripTimeoutUnit="SECONDS"/>',
          cl: '</anypoint-mq:subscriber>',
        },
        fields: {
          o: { accept: (v) => v === '>', note: 'The subscriber is still closed with />, so it cannot hold a circuit breaker.' },
          cb: { accept: (v) => /^<anypoint-mq:circuit-breaker\b(?=.*onErrorTypes\s*=\s*["'][^"']*HTTP:CONNECTIVITY)(?=.*errorsThreshold\s*=\s*["']([1-9]|1\d|20)["'])(?=.*tripTimeout\s*=\s*["']\d+["']).*\/>$/i.test(v), note: 'There is no breaker for HTTP:CONNECTIVITY, or its threshold is too high, so the subscriber keeps taking messages during an outage.' },
          cl: { accept: (v) => /^<\/anypoint-mq:subscriber>$/i.test(v), note: 'The subscriber element is not closed.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'orders-consumeFlow: HTTP:CONNECTIVITY Connection refused, order NW-50731, deliveryCount 5'],
          ['INFO', 'Anypoint MQ: message moved to orders-dlq after 5 deliveries, no breaker paused the subscriber'],
        ],
      },
    },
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
    second: {
      title: 'Recovery floods the warehouse API and trips the breaker again',
      symptom: 'After the outage the waiting orders drain in bursts. The warehouse API answers 429 and the subscriber pauses again and again.',
      error: 'HTTP:TOO_MANY_REQUESTS: HTTP POST on resource /v1/orders failed: too many requests (429)',
      log: [
        ['INFO', 'Anypoint MQ subscriber: circuit breaker closed, 1,850 orders waiting in orders-queue'],
        ['INFO', 'orders-consumeFlow: messages fetched with deliveryCount 1, 38 flows running at the same time'],
        ['ERROR', 'orders-consumeFlow: HTTP:TOO_MANY_REQUESTS POST /v1/orders returned 429, 38 calls in flight, limit 10'],
        ['WARN', 'Anypoint MQ subscriber: circuit breaker open, 5 errors in a row, consumption paused for 60 s'],
      ],
      causes: [
        { label: 'The tripTimeout of 60 seconds is too short, so the warehouse API is still down when the breaker tries again.', ok: false },
        { label: 'The warehouse API is down again, so the breaker does its job.', ok: false },
        { label: 'The flow has no limit on parallel work, so the whole backlog goes to the API at once when the breaker closes.', ok: true },
        { label: 'The orders have a delivery count above 1 and are posted twice, which doubles the calls.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-consume.xml: maxConcurrency of orders-consumeFlow',
      fix: [
        { label: 'Set maxConcurrency of orders-consumeFlow to 5, under the limit of 10 calls of the warehouse API', ok: true, note: 'At most 5 orders are in work at a time, so a drain after an outage never goes above the limit of 10 concurrent calls. The backlog takes a little longer and no order is rejected.', log: [['INFO', 'orders-consumeFlow: maxConcurrency 5, 1,850 orders draining at 5 at a time']] },
        { label: 'Raise errorsThreshold of the breaker to 50', ok: false, note: 'The breaker opens later, so more orders go out in the flood and more of them fail with 429.' },
        { label: 'Raise tripTimeout to 10 minutes', ok: false, note: 'The pause is longer, but when it ends the whole backlog goes to the API at once again.' },
        { label: 'Wrap the HTTP request in until-successful with 10 retries', ok: false, note: 'Every 429 is tried again at once, which adds load to an API that already says it has too much.' },
      ],
      deployed: [['INFO', 'orders-consumeFlow: warehouse calls in flight 5 of 10, 0 responses with 429, breaker stays closed']],
      lesson: 'A breaker protects the API while it is down, and it opens the gate wide when it closes. Limit the parallel work so recovery runs at a rate the API accepts.',
    },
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
    guide: {
      plain: {
        happened: 'Some shipments show IN_TRANSIT after they were delivered, and customers get a delivered mail followed by an in transit mail.',
        why: 'A FIFO queue keeps order only inside one message group. The publisher gives every message a new random group, so the two replicas read the events of one shipment at the same time and in any order.',
        goal: 'Find what the publisher uses as the group, then change it to a value that is the same for all events of one shipment.',
      },
      terms: [
        ['FIFO queue', 'A queue that hands out messages in the order they came in, but only inside one group.'],
        ['messageGroupId', 'A label on a message. Messages with the same label stay in order and go to one consumer at a time.'],
        ['uuid()', 'A function that makes a new random id every time it runs, so no two messages share it.'],
        ['Replica', 'One running copy of the app. Two replicas read the queue in parallel.'],
        ['Business key', 'The value that identifies a thing in the business, here the shipment number.'],
      ],
      tools: [
        { id: 'hist', title: 'Carrier history of shipment BC-70231', relevant: true, text: 'PICKED_UP    02:11:04\nIN_TRANSIT   02:40:18\nDELIVERED    03:02:51', says: 'The carrier sent the events in the right order, so the order is lost after the carrier.' },
        { id: 'audit', title: 'Tracking page audit for BC-70231', relevant: true, text: '02:11:05 PICKED_UP    applied by replica-0\n03:02:52 DELIVERED    applied by replica-1\n03:02:53 IN_TRANSIT   applied by replica-0', says: 'Two replicas applied the events of one shipment, and the older event landed last.' },
        { id: 'xml', title: 'The publish in bayline-events.xml', relevant: true, text: 'anypoint-mq:publish  destination="shipments.fifo"\nmessageGroupId="#[uuid()]"', says: 'Every message gets a new random group, so there is no group in which the queue could keep the order.' },
        { id: 'queue', title: 'Anypoint MQ: shipments.fifo status', relevant: false, text: 'Type: FIFO\nOldest message age: 3 seconds\nErrors: 0', says: 'The queue is a FIFO queue and keeps up. Being FIFO is not enough on its own.' },
        { id: 'rt', title: 'Runtime Manager: shipments-mq-consumer', relevant: false, text: 'Replicas: 2, both running\nRestarts in 24 hours: 0', says: 'Both replicas are healthy. They show how events overlap, they do not break the order by themselves.' },
        { id: 'api', title: 'Bayline Carriers: POST /events', relevant: false, text: 'Accepted: 100%\nDuplicate events: 0', says: 'The carrier side works. No event is missing or sent twice.' },
      ],
      edit: {
        hints: [
          'The group id decides which messages stay in order. All events of one shipment must share the same group id.',
          'Replace the random uuid() with the field of the event that holds the shipment number. Leave the queue name as it is.',
          'grp: payload.shipmentNumber. The queue name stays shipments.fifo.',
        ],
        template: `<anypoint-mq:publish config-ref="Anypoint_MQ"
    destination="[[dest|shipments.fifo]]"
    messageGroupId="#[[[grp|uuid()]]]">
  <anypoint-mq:body>#[payload]</anypoint-mq:body>
</anypoint-mq:publish>`,
        pass: {
          grp: 'payload.shipmentNumber',
        },
        fields: {
          dest: { accept: (v) => /^shipments\.fifo$/.test(v), note: 'The queue must stay the FIFO queue, because only a FIFO queue keeps order in a group.' },
          grp: { accept: (v) => /^payload\s*(\.\s*"?shipmentNumber"?|\[\s*["']shipmentNumber["']\s*\])(\s+as\s+String)?$/.test(v), note: 'The group is still random or too wide. It must be the shipment number, the same for every event of one shipment.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'bayline-eventsFlow: shipment BC-70231 event DELIVERED published, messageGroupId a93d41f0'],
          ['WARN', 'replica-0 shipments-consumeFlow: shipment BC-70231 event IN_TRANSIT applied after DELIVERED, the group does not keep the order'],
        ],
      },
    },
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
    second: {
      title: 'One failing event blocks every later event of that shipment',
      symptom: 'A few shipments stop updating after one bad event. Their tracking page shows the old status for hours while all other shipments work.',
      error: 'No error: the group of shipment BC-70231 in shipments.fifo gets no delivery for 3 hours',
      log: [
        ['WARN', 'shipments-consumeFlow: shipment BC-{n} event IN_TRANSIT failed, TRACKING:UNKNOWN_STATUS, message {id} nacked'],
        ['INFO', 'Anypoint MQ: group BC-{n} in shipments.fifo, 3 later events wait behind message {id}'],
        ['INFO', 'Anypoint MQ: shipments.fifo, 41 groups blocked, other groups delivered 12,400 messages in the last hour'],
      ],
      causes: [
        { label: 'The messageGroupId is one fixed value, so one slow message holds up the whole queue.', ok: false },
        { label: 'On a FIFO queue a message that keeps failing stays at the head of its group, so the later events of that shipment cannot be delivered.', ok: true },
        { label: 'The consumer replicas are stopped.', ok: false },
        { label: 'The lock TTL is too long, so a nacked message waits for hours.', ok: false },
      ],
      fixWhere: 'mq-config/shipments-fifo.json: deadLetterQueueId and maxDeliveries of shipments.fifo',
      fix: [
        { label: 'Make the consumer acknowledge failed events with On Error Continue', ok: false, note: 'The group moves on, but the failed event is deleted and the status it carried is lost.' },
        { label: 'Scale shipments-mq-consumer to 6 replicas', ok: false, note: 'A group is given to one consumer at a time, so more replicas do not unblock the group that is stuck.' },
        { label: 'Give shipments.fifo a dead letter queue, shipments-dlq.fifo, with maxDeliveries 3', ok: true, note: 'After 3 failed deliveries the event moves to the dead letter queue and the group goes on with the next event. Support looks at the failed event, and a replay stays safe when the consumer ignores an event older than the stored one.', log: [['INFO', 'Anypoint MQ: shipments.fifo settings applied, deadLetterQueueId shipments-dlq.fifo, maxDeliveries 3']] },
        { label: 'Switch shipments.fifo to a standard queue', ok: false, note: 'A standard queue never blocks a group, and it brings back the old problem of events in the wrong order.' },
      ],
      deployed: [['INFO', 'Anypoint MQ: message {id} moved to shipments-dlq.fifo after 3 deliveries, group BC-{n} continues']],
      lesson: 'FIFO trades parallel work for order inside a group, so one stuck message holds back its whole group. Set a dead letter queue on every FIFO queue and alert on a group with no delivery.',
    },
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
    guide: {
      plain: {
        happened: 'Anypoint MQ timed out for 6 minutes. 48 paid orders were saved in the database and never reached the warehouse.',
        why: 'The flow saves the order and then publishes it, as two separate steps. When the publish failed, On Error Continue hid the error and the API still answered 201. Nothing remembers that the message is missing.',
        goal: 'Find why a saved order can exist without its message, then save a note about the message in the same transaction and publish from that note later.',
      },
      terms: [
        ['Transaction', 'Several database changes that succeed together or fail together. A failure undoes all of them.'],
        ['Outbox table', 'A table with one row for each message still to send. The row is saved in the same transaction as the order.'],
        ['On Error Continue', 'An error handler that logs the error and lets the flow end as a success. The caller never learns of the failure.'],
        ['Scheduler', 'A flow source that starts the flow by itself on a timer, here every 10 seconds.'],
        ['At least once', 'The message is sent again if there is any doubt, so the receiver must be able to meet the same order twice.'],
      ],
      tools: [
        { id: 'cmp', title: 'Orders table against the warehouse, 14:10 to 14:16', relevant: true, text: 'Rows in orders: 211\nOrders received by the warehouse: 163\nMissing: 48', says: 'The 48 orders exist as rows, so the save worked. Only the message is missing.' },
        { id: 'xml', title: 'The flow in orders-create.xml', relevant: true, text: 'db:insert INTO orders\nanypoint-mq:publish orders-queue\non-error-continue type="ANY": logs the error, flow ends as success\n(no transaction, no record of what was published)', says: 'The insert and the publish are separate, and the handler turns a failed publish into a success.' },
        { id: 'log', title: 'Runtime Manager: application log', relevant: true, text: 'ERROR ANYPOINT-MQ:CONNECTIVITY Connection timed out while publishing, order NW-50731\nINFO  order NW-50731 saved, answered 201\n(the same two lines, 48 times)', says: 'Each timeout is followed by a 201 for the same order. The error was logged and then hidden.' },
        { id: 'mq', title: 'Anypoint MQ status page', relevant: false, text: '14:10 Connection problems reported\n14:16 Resolved\nStatus now: healthy', says: 'The outage is over. It explains the timeout, not why the orders were lost with no trace.' },
        { id: 'wms', title: 'Warehouse consumer: orders-consumeFlow', relevant: false, text: 'Status: running\nMessages processed: 163\nErrors: 0', says: 'The consumer handled every message it received. It cannot process a message that was never published.' },
        { id: 'db', title: 'Order database health', relevant: false, text: 'Connections: normal\nInsert time: 12 ms\nErrors: 0', says: 'The database is healthy. All 211 inserts worked.' },
      ],
      edit: {
        hints: [
          'The order insert and a second insert must run inside one try with a transaction, so both rows exist or neither does.',
          'Insert a row in order_outbox next to the order and close the try. Replace the error handler. Add a new flow with a scheduler that reads the NEW rows, publishes each one and then sets it to SENT. The publish must be opened with > so it can hold a body.',
          `t: <try transactionalAction="ALWAYS_BEGIN">. ip: the db:input-parameters of the order insert. ob: the insert into order_outbox with status 'NEW', then </try>. fl: the flow with the scheduler, the select of NEW rows, foreach and set-variable. pe: >. rest: replaces the error handler with the body, </anypoint-mq:publish>, the update to 'SENT', </foreach> and </flow>.`,
        ],
        template: `[[t|]]
<db:insert config-ref="Orders_DB">
  <db:sql>INSERT INTO orders (order_id, body) VALUES (:id, :body)</db:sql>
  [[ip|]]
</db:insert>
[[ob|]]
[[fl|]]
<anypoint-mq:publish config-ref="Anypoint_MQ" destination="orders-queue"[[pe|/>]]
[[rest|<error-handler> <on-error-continue type="ANY"> <logger level="ERROR" message="#[error.description]"/> </on-error-continue> </error-handler>]]`,
        pass: {
          t: '<try transactionalAction="ALWAYS_BEGIN">',
          ip: `<db:input-parameters>#[{id: payload.orderId, body: write(payload, 'application/json')}]</db:input-parameters>`,
          ob: `<db:insert config-ref="Orders_DB"> <db:sql>INSERT INTO order_outbox (order_id, status) VALUES (:id, 'NEW')</db:sql> <db:input-parameters>#[{id: payload.orderId}]</db:input-parameters> </db:insert> </try>`,
          fl: `<flow name="orders-outboxFlow"> <scheduler> <scheduling-strategy> <fixed-frequency frequency="10" timeUnit="SECONDS"/> </scheduling-strategy> </scheduler> <db:select config-ref="Orders_DB"> <db:sql>SELECT TOP 100 o.order_id, o.body FROM order_outbox x JOIN orders o ON o.order_id = x.order_id WHERE x.status = 'NEW' ORDER BY x.id</db:sql> </db:select> <foreach> <set-variable variableName="orderId" value="#[payload.order_id]"/>`,
          pe: '>',
          rest: `<anypoint-mq:body>#[payload.body]</anypoint-mq:body> </anypoint-mq:publish> <db:update config-ref="Orders_DB"> <db:sql>UPDATE order_outbox SET status = 'SENT' WHERE order_id = :id</db:sql> <db:input-parameters>#[{id: vars.orderId}]</db:input-parameters> </db:update> </foreach> </flow>`,
        },
        fields: {
          t: { accept: (v) => /^<try\b(?=[^>]*transactionalAction\s*=\s*["']ALWAYS_BEGIN["'])[^>]*>$/i.test(v), note: 'The inserts are not in a try with a transaction, so a failure between them cannot undo the order.' },
          ip: { accept: (v) => /^<db:input-parameters>.*payload\.orderId.*<\/db:input-parameters>$/i.test(v), note: 'The order insert needs its input parameters, the order id from the payload and the body.' },
          ob: { accept: (v) => /<db:insert\b/i.test(v) && /INSERT\s+INTO\s+order_outbox/i.test(v) && /'NEW'/.test(v) && /<\/db:insert>\s*<\/try>$/i.test(v), note: 'The outbox row with status NEW must be inserted before the try is closed, so it shares the transaction with the order.' },
          fl: { accept: (v) => /^<flow\b[^>]*name\s*=\s*["']orders-outboxFlow["']/i.test(v) && /<scheduler/i.test(v) && /<db:select/i.test(v) && /status\s*=\s*'NEW'/i.test(v) && /<foreach/i.test(v), note: 'The new flow needs a scheduler, a select of the rows with status NEW and a foreach to go through them.' },
          pe: { accept: (v) => v === '>', note: 'The publish is still closed with />, so it cannot hold the body of the order.' },
          rest: { accept: (v) => /<anypoint-mq:body>[^<]*<\/anypoint-mq:body>/i.test(v) && /<\/anypoint-mq:publish>/i.test(v) && /UPDATE\s+order_outbox\s+SET\s+status\s*=\s*'SENT'/i.test(v) && /<\/foreach>\s*<\/flow>$/i.test(v), note: 'The error handler must go, so a failed publish is not hidden. After the publish the row must be set to SENT, and the foreach and the flow must be closed. Without the update the same order goes out every 10 seconds.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'orders-createFlow: ANYPOINT-MQ:CONNECTIVITY Connection timed out while publishing, order NW-50731'],
          ['INFO', 'orders-createFlow: order NW-50731 saved, answered 201, and no outbox row holds its message'],
        ],
      },
    },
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
    second: {
      title: 'Two replicas publish the same outbox rows',
      symptom: 'Since the outbox went live, the warehouse gets about 2 orders in 10 twice. The database shows each order once.',
      error: 'No error: the warehouse received the same order twice, from two different messages',
      log: [
        ['INFO', 'replica-0 orders-outboxFlow: 100 rows with status NEW read, first row 48110, last row 48209'],
        ['INFO', 'replica-1 orders-outboxFlow: 100 rows with status NEW read, first row 48110, last row 48209'],
        ['INFO', 'orders-consumeFlow: order NW-{n} received, message {id}, deliveryCount 1'],
        ['WARN', 'orders-consumeFlow: order NW-{n} received again, message {id}, deliveryCount 1'],
      ],
      causes: [
        { label: 'Both replicas run the scheduler and read the same NEW rows before either one marks them SENT.', ok: true },
        { label: 'The web shop calls POST /orders twice for some orders.', ok: false },
        { label: 'The ack timeout is too short, so the warehouse consumer gets one message twice.', ok: false },
        { label: 'The transaction writes two outbox rows for one order.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-create.xml: the Database Select of orders-outboxFlow',
      fix: [
        { label: 'Run orders-outboxFlow on 1 replica only', ok: false, note: 'One replica gives up the availability of the flow, and a rolling release still runs two replicas for a short time and doubles rows again.' },
        { label: 'Mark the rows SENT before the publish', ok: false, note: 'The duplicates stop, but a failure after the mark and before the publish loses the order, which is the problem the outbox was built to solve.' },
        { label: 'Raise the scheduler frequency to 60 seconds', ok: false, note: 'There are fewer runs, and still the same chance that two replicas read the same rows in the same second.' },
        { label: 'Read the rows in a transaction with UPDLOCK and READPAST in the SELECT', ok: true, note: 'Each replica locks the rows it reads and skips the rows another replica holds, so no row is read by two replicas. The rows are marked SENT in the same transaction after the publish worked, and the check on the order id in the warehouse flow stays as the last guard.', log: [['INFO', 'replica-1 orders-outboxFlow: 100 rows held by replica-0 skipped, 100 other rows read']] },
      ],
      deployed: [['INFO', 'orders-outboxFlow: replicas read different rows, 0 orders published twice in 24 hours']],
      lesson: 'A scheduler runs on every replica. A table used as a queue needs a claim step, so a row goes to one reader. Test the flow with two replicas, not one.',
    },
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
    guide: {
      plain: {
        happened: 'After a weekend freeze, the web shop shows old prices for 1,800 products, and the price queue is empty.',
        why: 'The queue keeps a waiting message for only 1 hour. The consumer was stopped for 3 hours, so Anypoint MQ deleted the price changes of that time without any error.',
        goal: 'Find how long the queue keeps a message, then change the queue file so updates wait longer than any planned stop.',
      },
      terms: [
        ['TTL (time to live)', 'How long a message may wait in the queue before Anypoint MQ deletes it.'],
        ['Expired message', 'A message that waited longer than its TTL. It is removed and nobody is told.'],
        ['Lock TTL', 'How long a message stays hidden while one consumer works on it. It is not the waiting time.'],
        ['Change freeze', 'A planned period when no changes or restarts are made, here with the consumer stopped.'],
        ['Milliseconds', 'The unit of these settings. 3,600,000 ms is 1 hour, and 86,400,000 ms is 1 day.'],
      ],
      tools: [
        { id: 'set', title: 'Anypoint MQ: price-queue settings', relevant: true, text: 'Type: Standard\nDefault TTL: 1 hour\nDefault lock TTL: 2 minutes\nDead letter queue: price-dlq, max deliveries 5', says: 'A message may wait only 1 hour. A 3 hour stop is longer than that.' },
        { id: 'act', title: 'Queue activity on Friday', relevant: true, text: '18:00 consumer stopped\n18:00 to 21:00 2,950 price changes published\n21:05 consumer started, 1,150 messages left\nExpired: 1,800', says: 'The messages from the first two hours of the freeze expired. Only the last hour was still there.' },
        { id: 'log', title: 'Runtime Manager: application log', relevant: true, text: 'WARN Anypoint MQ: 1800 messages in price-queue expired (TTL 3600000 ms)\nNo ERROR lines in the whole freeze', says: 'The log says the messages expired. Nothing failed, so nothing raised an alarm.' },
        { id: 'dlq', title: 'Anypoint MQ: price-dlq', relevant: false, text: 'Messages in price-dlq: 0\nMax deliveries of price-queue: 5', says: 'The dead letter queue is empty. The updates never failed a delivery, they waited too long.' },
        { id: 'shop', title: 'Web shop API: price updates', relevant: false, text: 'PUT /products/{id}/price accepted: 100%\nErrors: 0', says: 'The web shop accepts every update it receives. The missing ones never reached it.' },
        { id: 'rt', title: 'Runtime Manager: webshop-price-consumer', relevant: false, text: 'Status: running since 21:05\nRestarts: 0\nMemory: normal', says: 'The consumer is healthy after the freeze. The old updates are already gone.' },
      ],
      edit: {
        hints: [
          'One setting decides how long a waiting message lives. It is not the lock time and not the delivery limit.',
          'The TTL is in milliseconds. Pick a time longer than the longest planned stop and a weekend.',
          'ttl: 259200000, which is 3 days. Leave the lock time as it is.',
        ],
        template: `{
  "queueId": "price-queue",
  "fifo": false,
  "encrypted": true,
  "defaultTtl": [[ttl|3600000]],
  "defaultLockTtl": [[lock|120000]],
  "deadLetterQueueId": "price-dlq",
  "maxDeliveries": 5
}`,
        pass: {
          ttl: '259200000',
        },
        fields: {
          ttl: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 172800000 && Number(v) <= 1209600000, note: 'The waiting time is still too short for a weekend, or so long that bad data stays for weeks. Use a few days.' },
          lock: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 30000 && Number(v) <= 600000, note: 'The lock time is not the problem. Keep it between 30 seconds and 10 minutes.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'price-consumeFlow: subscriber stopped for the change freeze, 3 hours'],
          ['WARN', 'Anypoint MQ: 1800 messages in price-queue expired, the waiting time is still too short'],
        ],
      },
    },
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
    second: {
      title: 'An older price overwrites a newer one',
      symptom: 'After a busy price update, 40 products show the previous price on the web shop. The newest message is in the log as applied.',
      error: 'No error: a product ends at version 7 after version 8 was applied',
      log: [
        ['DEBUG', 'Anypoint MQ: product P-48210 published version 7 at 14:02:11.120, version 8 at 14:02:11.390'],
        ['INFO', 'replica-0 price-consumeFlow: product P-48210 version 7 checked against stored version 6, applying'],
        ['INFO', 'replica-1 price-consumeFlow: product P-48210 version 8 checked against stored version 6, applying'],
        ['WARN', 'webshop-api: product P-48210 set to version 8, then to version 7 40 ms later'],
      ],
      causes: [
        { label: 'The TTL of 3 days expired some version 8 messages, so only version 7 arrived.', ok: false },
        { label: 'The publisher sent version 7 after version 8.', ok: false },
        { label: 'The dead letter queue replayed an old version 7 later.', ok: false },
        { label: 'The version is checked first and written after, and with 2 replicas working at the same time both messages pass the check.', ok: true },
      ],
      fixWhere: 'src/main/mule/price-consume.xml: the call that writes the price to the web shop',
      fix: [
        { label: 'Set maxConcurrency to 1 on price-consumeFlow', ok: false, note: 'One thread per replica is still 2 replicas, and the check and the write of the 2 replicas still overlap. It also slows the drain after a freeze.' },
        { label: 'Send the version to the web shop and update only when it is higher, in one statement', ok: true, note: 'The web shop runs one UPDATE with WHERE version < the new version, so the database decides and an older message changes 0 rows. The consumer treats 0 rows as done and acknowledges the message.', log: [['INFO', 'price-consumeFlow: product P-48210 version 7 changed 0 rows, stored version 8 kept']] },
        { label: 'Sort the messages by version in the Transform Message', ok: false, note: 'The transform sees one message at a time, so there is nothing to sort against.' },
        { label: 'Lower the default TTL of price-queue to 1 hour again', ok: false, note: 'It only stops late messages, and this race is between 2 messages that are 40 ms apart.' },
      ],
      deployed: [['INFO', 'webshop-api: product P-48210 write of version 7 changed 0 rows, stored version 8 kept']],
      lesson: 'A check followed by a write is two steps, so two consumers can both pass the check. Put the version condition in the write itself, so one statement decides. Test with 2 replicas and 2 messages for one key.',
    },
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
    guide: {
      plain: {
        happened: 'Customers have not received loyalty points for 2 days. The loyalty app runs without errors and its queue stays empty.',
        why: 'The order events go to an exchange, and an exchange only copies a message to the queues bound to it. The new loyalty queue was never bound, so no event is routed to it.',
        goal: 'Find which queues the exchange feeds, then change the exchange file so the loyalty queue receives its own copy of every order event.',
      },
      terms: [
        ['Exchange', 'A mailbox that does not keep messages. It copies each message to every queue bound to it.'],
        ['Binding', 'The link between an exchange and a queue. Without it, no message is copied to that queue.'],
        ['Queue', 'A place where messages wait until a consumer reads them.'],
        ['Consumer', 'The app that reads messages from a queue. It reads only from its own queue.'],
        ['Routing', 'How a message finds its way from the publisher to the queues that should get it.'],
      ],
      tools: [
        { id: 'ex', title: 'Anypoint MQ: exchange order-events', relevant: true, text: 'Published in the last hour: 210\nBound queues:\n  inventory-queue   received 210\n  billing-queue     received 210', says: 'The exchange works and feeds two queues. The loyalty queue is not in the list.' },
        { id: 'q', title: 'Anypoint MQ: loyalty-queue', relevant: true, text: 'Messages in queue: 0\nReceived in the last hour: 0\nBound to: no exchange', says: 'The queue exists but is bound to nothing, so nothing can arrive in it.' },
        { id: 'file', title: 'The exchange file order-events-exchange.json', relevant: true, text: '"bindings":\n  inventory-queue\n  billing-queue\n(no loyalty-queue)', says: 'The bindings are kept in this file, and the loyalty queue is missing from it.' },
        { id: 'app', title: 'Runtime Manager: loyalty-mq-consumer', relevant: false, text: 'Status: running\nErrors: 0\nSubscriber started on loyalty-queue', says: 'The app is healthy and listens on the right queue. It has nothing to read.' },
        { id: 'pub', title: 'The publisher flow orders-eventFlow', relevant: false, text: 'Events published to order-events: 210 in the last hour\nErrors: 0', says: 'Publishing works. Two other queues get every event.' },
        { id: 'api', title: 'Loyalty API', relevant: false, text: 'POST /points: 0 requests today\nHealth: ok', says: 'The API is healthy and gets no requests, because the app has no messages to send on.' },
      ],
      edit: {
        hints: [
          'The exchange only knows the queues listed in its bindings. The loyalty queue must be added to the list.',
          'Add a new entry after the last one. The line before it needs a comma.',
          'c: a comma. new: { "queueId": "loyalty-queue" }',
        ],
        template: `{
  "exchangeId": "order-events",
  "encrypted": true,
  "bindings": [
    { "queueId": "inventory-queue" },
    { "queueId": "billing-queue" }[[c|]]
    [[new|]]
  ]
}`,
        pass: {
          c: ',',
          new: '{ "queueId": "loyalty-queue" }',
        },
        fields: {
          c: { accept: (v) => v === ',', note: 'The entry before the new one needs a comma, or the file is not valid JSON.' },
          new: { accept: (v) => /^\{\s*"queueId"\s*:\s*"loyalty-queue"\s*\}$/.test(v), note: 'The exchange still has no binding for loyalty-queue, so no copy of the events is made for it.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'orders-eventFlow: order NW-50731 event published to order-events'],
          ['DEBUG', 'loyalty-consumeFlow: no message received in the last 60 s, loyalty-queue is still not bound'],
        ],
      },
    },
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
    second: {
      title: 'Customers get points for shipped and cancelled orders too',
      symptom: 'Customers receive 3 times the points for an order, and cancelled orders keep their points.',
      error: 'No error: the loyalty API added 120 points for each event type of one order',
      log: [
        ['INFO', 'loyalty-consumeFlow: event ORDER_PLACED order NW-50731, 120 points added'],
        ['INFO', 'loyalty-consumeFlow: event ORDER_SHIPPED order NW-50731, 120 points added'],
        ['WARN', 'loyalty-consumeFlow: event ORDER_CANCELLED order NW-50731, 120 points added'],
      ],
      causes: [
        { label: 'The exchange copies every message twice to loyalty-queue.', ok: false },
        { label: 'The consumer was restarted and read the old messages again.', ok: false },
        { label: 'The exchange sends every event type of the order to loyalty-queue, and the flow posts points for each one.', ok: true },
        { label: 'The binding of loyalty-queue is set up twice.', ok: false },
      ],
      fixWhere: 'src/main/mule/loyalty-consume.xml: a Choice on the event type before the loyalty API call in loyalty-consumeFlow',
      fix: [
        { label: 'Add a Choice on eventType: post points only for ORDER_PLACED and acknowledge the other types without a call', ok: true, note: 'The flow does what the loyalty team needs and leaves the other types alone. In MANUAL mode every branch still ends in an ack, so the skipped events do not come back.', log: [['INFO', 'loyalty-consumeFlow: event ORDER_SHIPPED order NW-50731 acknowledged, no points posted']] },
        { label: 'Remove loyalty-queue from the bindings of order-events', ok: false, note: 'The wrong points stop, and so do the right ones. The queue is empty again.' },
        { label: 'Lower the points of each request to 40', ok: false, note: 'A placed order gets a third of its points, and a cancelled order still keeps some.' },
        { label: 'Ask the loyalty API to ignore a second request for the same order number', ok: false, note: 'The first event to arrive wins. If a shipped or cancelled event arrives before the placed one, the wrong event decides, and a cancelled order can still keep its points.' },
      ],
      deployed: [['INFO', 'loyalty-consumeFlow: 1 ORDER_PLACED event posted, 2 other events acknowledged, 120 points added once']],
      lesson: 'An exchange sends every message to every bound queue, so a new consumer sees all event types. Filter on the event type in the flow, or use a separate exchange when a team needs only a few types.',
    },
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
    guide: {
      plain: {
        happened: 'Since the 09:00 release, the warehouse gets no orders. The production queue is empty and the app logs no error.',
        why: 'The app has the client id and secret of the Sandbox environment written in its file. Sandbox has a queue with the same name, so every publish worked, in the wrong place.',
        goal: 'Find which environment the app talks to, then change the file so it reads its connection details from a properties file made for each environment.',
      },
      terms: [
        ['Client app', 'The identity an app uses to log in to Anypoint MQ. Each client app belongs to one environment.'],
        ['Environment', 'A separate copy of the platform, such as Sandbox or Production, with its own queues.'],
        ['Properties file', 'A file of settings. The XML refers to a setting by name, like ${mq.url}.'],
        ['Secure properties', 'A way to keep a secret encrypted in a file. The app decrypts it with a key at start.'],
        ['mule.env', 'A setting that names the environment, so the app picks config-prod.yaml in production.'],
      ],
      tools: [
        { id: 'prod', title: 'Anypoint MQ: orders-queue in Production', relevant: true, text: 'Messages in queue: 0\nReceived in the last 4 hours: 0\nSent in the last 4 hours: 0', says: 'Nothing has reached the production queue since the release.' },
        { id: 'sbx', title: 'Anypoint MQ: orders-queue in Sandbox', relevant: true, text: 'Messages in queue: 380\nReceived in the last 4 hours: 380\nClient app: orders-api-sandbox', says: 'All 380 orders are in the Sandbox queue, sent by the Sandbox client app.' },
        { id: 'xml', title: 'The connection in global.xml', relevant: true, text: 'anypoint-mq:default-connection\n  clientId="sandbox-client-id-example"\n  clientSecret="sandbox-client-secret-example"', says: 'The id and the secret are typed into the file, and they belong to Sandbox.' },
        { id: 'api', title: 'Runtime Manager: orders-api in Production', relevant: false, text: 'Status: running since 09:00\nErrors: 0\nOrders answered with 201: 380', says: 'The app is healthy and answers every order. It does not know the orders went to the wrong place.' },
        { id: 'cons', title: 'Runtime Manager: orders-mq-consumer', relevant: false, text: 'Status: running\nMessages received since 09:00: 0', says: 'The consumer is healthy and waits on the production queue. It has nothing to read.' },
        { id: 'net', title: 'Network and firewall to Anypoint MQ', relevant: false, text: 'Connection: ok\nPublishes accepted: 380', says: 'The connection works, which is why no error shows. It does not tell which environment it reached.' },
      ],
      edit: {
        hints: [
          'The XML must not hold any value that differs between environments. The URL, the id and the secret all come from properties.',
          'First load the properties files for the environment and the secure properties. Then replace the three typed values.',
          'url: ${mq.url}. cid: ${mq.clientId}. sec: ${secure::mq.clientSecret}. cp loads config-${mule.env}.yaml, and sp is the secure-properties config.',
        ],
        template: `[[cp|]]
[[sp|]]
<anypoint-mq:config name="Anypoint_MQ">
  <anypoint-mq:default-connection
      url="[[url|https://mq-eu-central-1.example.com/api/v1]]"
      clientId="[[cid|sandbox-client-id-example]]"
      clientSecret="[[sec|sandbox-client-secret-example]]"/>
</anypoint-mq:config>`,
        pass: {
          cp: '<configuration-properties file="config-${mule.env}.yaml"/>',
          sp: '<secure-properties:config name="Secure_Props" file="secure-${mule.env}.yaml" key="${mule.key}"> <secure-properties:encrypt algorithm="AES" mode="CBC"/> </secure-properties:config>',
          url: '${mq.url}',
          cid: '${mq.clientId}',
          sec: '${secure::mq.clientSecret}',
        },
        fields: {
          cp: { accept: (v) => /^<configuration-properties\s+file\s*=\s*["']config-\$\{mule\.env\}\.yaml["']\s*\/>$/.test(v), note: 'The app does not load a properties file chosen by mule.env, so the placeholders have nothing to read.' },
          sp: { accept: (v) => /^<secure-properties:config\b(?=.*file\s*=\s*["']secure-\$\{mule\.env\}\.yaml["'])(?=.*key\s*=\s*["']\$\{mule\.key\}["']).*<\/secure-properties:config>$/.test(v), note: 'The secure properties are not set up, so the secret cannot be kept encrypted per environment.' },
          url: { accept: (v) => /^\$\{[\w.]+\}$/.test(v), note: 'The URL is still typed into the file, so every environment gets the same one.' },
          cid: { accept: (v) => /^\$\{[\w.]+\}$/.test(v), note: 'The client id is still typed into the file, so the app keeps using the Sandbox client app.' },
          sec: { accept: (v) => /^\$\{secure::[\w.]+\}$/.test(v), note: 'The secret must come from the secure properties with the secure:: prefix, not be typed in the file.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'orders-createFlow: order NW-50731 published to orders-queue, message 4b21'],
          ['DEBUG', 'orders-mq-consumer: no message received in the last 60 s, the orders still go to Sandbox'],
        ],
      },
    },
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
    second: {
      title: 'The key of the secure properties is readable in Runtime Manager',
      symptom: 'A security scan flags that the key of the encrypted properties of orders-api is shown in plain text. Anyone with read access to the application can decrypt the client secret.',
      error: 'No error: mule.key is visible in the properties of orders-api in Production',
      log: [
        ['INFO', 'Runtime Manager: orders-api properties, mule.env prod, mule.key shown in plain text'],
        ['WARN', 'Audit: 14 users have the Read Applications permission in Production'],
        ['WARN', 'Security scan: with secure-prod.yaml from the repository and mule.key, mq.clientSecret decrypts'],
      ],
      causes: [
        { label: 'The client secret is still written in global.xml.', ok: false },
        { label: 'The key that opens the encrypted file is stored as a normal application property, which anyone with read access can see.', ok: true },
        { label: 'The AES algorithm of the secure properties config is weak and the scan broke it.', ok: false },
        { label: 'The file secure-prod.yaml is not encrypted.', ok: false },
      ],
      fixWhere: 'Runtime Manager: the property mule.key of orders-api, set as a secure property',
      fix: [
        { label: 'Move mule.key into config-prod.yaml in the repository', ok: false, note: 'The key then sits in the repository next to the file it opens. Everybody who can read the repository can decrypt the secret.' },
        { label: 'Change the algorithm to Blowfish', ok: false, note: 'A different algorithm does not help when the key is shown in plain text. Anyone with the key still decrypts the file.' },
        { label: 'Remove the encryption and rely on the permissions of the repository', ok: false, note: 'The secret is then plain text in the repository and in every copy of it. That is worse than before.' },
        { label: 'Set mule.key as a secure (hidden) application property in Runtime Manager and limit who can edit it', ok: true, note: 'A secure property is write only, so the value is not shown again in the console or the API, and it stays out of the repository. Rotate the key and the client secret once, because the old key was visible.', log: [['INFO', 'Runtime Manager: orders-api, mule.key saved as a secure property']] },
      ],
      deployed: [['INFO', 'Runtime Manager: orders-api, mule.key hidden, 0 users can read the value']],
      lesson: 'Encrypted properties move the secret problem to the key. Keep the key in the platform as a hidden property, and rotate both after the key was visible. Check who can read the key, not only the file.',
    },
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
    guide: {
      plain: {
        happened: 'Shipping labels reach the printer blank or damaged, and the print service rejects about 90 a day. The same PDF opens fine at the carrier.',
        why: 'A PDF is made of raw bytes, not text. The transform reads it as a String, and every byte that is not valid text is replaced by a placeholder. The damage is done before the message is published.',
        goal: 'Find where the PDF becomes text, then change the transform to write the bytes as Base64, a text form that keeps every byte.',
      },
      terms: [
        ['Binary', 'Raw bytes, such as a PDF or an image. It is not text and must not be treated as text.'],
        ['String', 'Text. Bytes that are not valid text are lost when binary data is read as a String.'],
        ['Replacement character', 'The symbol (bytes EF BF BD) a reader puts in place of a byte it cannot read as text.'],
        ['Base64', 'A way to write any bytes as plain letters and digits, so they survive JSON and a queue.'],
        ['PDF header', 'The first bytes of a PDF file, 25 50 44 46, which spell %PDF. A printer checks them first.'],
      ],
      tools: [
        { id: 'hex', title: 'First bytes of the label: carrier file against queue message', relevant: true, text: 'Carrier: 25 50 44 46 2D 31 2E 37 0A 25 E2 E3 CF D3\nQueue:   25 50 44 46 2D 31 2E 37 0A 25 EF BF BD EF BF BD\n(EF BF BD means a byte was replaced)', says: 'The header is fine, but the bytes after it were replaced. The data changed on the way into the queue.' },
        { id: 'xml', title: 'The transform in bayline-labels.xml', relevant: true, text: 'output application/json\nlabel: payload.file as String', says: 'The file is turned into a String, which is where the bytes are lost.' },
        { id: 'print', title: 'Print service: rejected labels', relevant: true, text: 'POST /print returned 400, label is not a valid PDF\nRejected today: about 90 labels', says: 'The printer receives a damaged file. The failure shows here, but the cause is earlier.' },
        { id: 'carrier', title: 'Bayline Carriers API: label download', relevant: false, text: 'GET label for the shipment: 200\nThe PDF opens fine in a viewer', says: 'The label is good at the source. It is damaged after the publisher touches it.' },
        { id: 'mq', title: 'Anypoint MQ: labels-queue', relevant: false, text: 'Messages in queue: 0\nMessage size: about 48 KB\nLimit: 10 MB', says: 'Messages are small and are delivered. The queue does not change the content.' },
        { id: 'net', title: 'Network between the consumer and the print service', relevant: false, text: 'Connection: ok\nTimeouts: 0', says: 'The print service is reached. It answers with a clear 400 about the file.' },
      ],
      edit: {
        hints: [
          'The transform must not turn the PDF into a String. Write the bytes as Base64, which is text that keeps every byte.',
          'Import toBase64 from dw::core::Binaries, wrap the file in it, and add a contentType field. Add a note for the consumer, which must decode it.',
          'imp: import toBase64 from dw::core::Binaries. lbl: toBase64(payload.file as Binary), . ct: contentType: "application/pdf". dec: a comment that says the consumer uses fromBase64.',
        ],
        template: `%dw 2.0
output application/json
[[imp|]]
---
{
  shipment: payload.shipmentNumber,
  label: [[lbl|payload.file as String]]
  [[ct|]]
}
[[dec|]]`,
        pass: {
          imp: 'import toBase64 from dw::core::Binaries',
          lbl: 'toBase64(payload.file as Binary),',
          ct: 'contentType: "application/pdf"',
          dec: '// labels-consumeFlow, before the print request: // import fromBase64 from dw::core::Binaries // output application/pdf --- fromBase64(payload.label)',
        },
        fields: {
          imp: { accept: (v) => /^import\s+toBase64\s+from\s+dw::core::Binaries$/.test(v), note: 'The Base64 function is not imported, so the transform cannot call toBase64.' },
          lbl: { accept: (v) => /^toBase64\(\s*payload\.file(\s+as\s+Binary)?\s*\)\s*,$/.test(v), note: 'The label is still read as a String, so the bytes are lost before they are encoded.' },
          ct: { accept: (v) => /^contentType\s*:\s*"application\/pdf"$/.test(v), note: 'The message does not say what the Base64 text is, so the consumer cannot know it is a PDF.' },
          dec: { accept: (v) => /fromBase64\s*\(\s*payload\.label\s*\)/.test(v), note: 'The consumer side is not described, and it must decode the text back to bytes with fromBase64.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'bayline-labelsFlow: shipment BC-70231 label 48213 bytes published'],
          ['ERROR', 'labels-consumeFlow: HTTP:BAD_REQUEST POST /print returned 400, label is not a valid PDF, the bytes are still damaged'],
        ],
      },
    },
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
    second: {
      title: 'Old messages in the queue fail to decode',
      symptom: 'After the release the consumer nacks about 60 labels in a loop. They are the ones published before the fix.',
      error: 'MULE:EXPRESSION: Illegal base64 character ef in payload.label',
      log: [
        ['ERROR', 'labels-consumeFlow: MULE:EXPRESSION Illegal base64 character ef, shipment BC-{n}, deliveryCount 3'],
        ['WARN', 'Anypoint MQ: message {id} nacked, published 2 days ago'],
        ['INFO', 'labels-consumeFlow: label of shipment BC-{n} decoded, 48213 bytes, print service returned 200, published 5 min ago'],
      ],
      causes: [
        { label: 'Messages published before the release hold damaged text, not Base64, and the new decode step cannot read them.', ok: true },
        { label: 'The publisher writes wrong padding in the Base64, so new labels fail too.', ok: false },
        { label: 'The print service rejects labels again.', ok: false },
        { label: 'The labels are too large for the queue.', ok: false },
      ],
      fixWhere: 'src/main/mule/labels-consume.xml: a Choice on a new encoding field at the start of labels-consumeFlow',
      fix: [
        { label: 'Purge labels-queue and labels-dlq', ok: false, note: 'Purging deletes the new, good labels that wait as well, and the shipments with a damaged label stay without one.' },
        { label: 'Catch the decode error with On Error Continue', ok: false, note: 'The messages are acknowledged and gone. The 60 shipments never get a label and nobody is told.' },
        { label: 'Add an encoding field to new messages and, for a message without it, fetch the label from the carrier API', ok: true, note: 'New messages say base64 and are decoded. Old messages have no field, so the consumer fetches a fresh label by shipment number and acknowledges the damaged message. Nothing is lost and the queue is clean.', log: [['INFO', 'labels-consumeFlow: shipment BC-{n} has no encoding field, label fetched from the carrier API']] },
        { label: 'Decode with a lenient setting that skips bad characters', ok: false, note: 'The text holds replacement characters in place of the original bytes. The result is a damaged PDF that the print service rejects.' },
      ],
      deployed: [['INFO', 'labels-consumeFlow: 60 old messages handled from the carrier API, labels-queue holds 0 damaged messages']],
      lesson: 'A new message format meets the old messages still in the queue. Put a version or encoding field in the message from the start, and let the consumer read both formats until the old ones are gone.',
    },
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
    guide: {
      plain: {
        happened: 'The dead letter queue grows by 900 test orders a day, and real failures hide in the noise.',
        why: 'The flow skips test orders in one branch of a Choice, but that branch never acknowledges the message. Each skipped order waits out its lock, comes back, and after 5 deliveries goes to the dead letter queue.',
        goal: 'Find the branch that ends without an ack, then add the ack so a skipped order leaves the queue on its first delivery.',
      },
      terms: [
        ['Choice', 'A router that sends the flow down one branch, depending on a condition.'],
        ['MANUAL mode', 'The flow must call ack or nack itself on every path. Until then the message stays locked.'],
        ['Lock', 'A message handed to a consumer is hidden from others until it is acknowledged or the lock runs out.'],
        ['Dead letter queue (DLQ)', 'A queue that keeps the messages which were delivered too many times.'],
        ['Skipped order', 'An order the flow chooses not to send to the warehouse, here because it is a test order.'],
      ],
      tools: [
        { id: 'mq', title: 'Anypoint MQ: the queues', relevant: true, text: 'orders-queue   in queue 12     in flight 140\norders-dlq     in queue 5,310 (900 added today)', says: 'Many messages stay in flight and the dead letter queue grows by 900 a day.' },
        { id: 'xml', title: 'The Choice in orders-consume.xml', relevant: true, text: 'when payload.test == true   -> logger "skipped, test flag set"\notherwise                   -> http:request, then anypoint-mq:ack\n(the skip branch has no ack)', says: 'Only the normal branch acknowledges. The skip branch ends after the log line.' },
        { id: 'log', title: 'Runtime Manager: application log', relevant: true, text: 'INFO order TEST-481 skipped, test flag set\nWARN lock on message 6e2f expired, message released, deliveryCount 4\nINFO message 6e2f moved to orders-dlq after 5 deliveries', says: 'The same test order is skipped again and again until it is moved to the dead letter queue.' },
        { id: 'wms', title: 'Warehouse API', relevant: false, text: 'POST /v1/orders: no test order received\nErrors: 0', says: 'The warehouse never sees a test order. The skip itself works.' },
        { id: 'lock', title: 'Anypoint MQ: lock TTL of orders-queue', relevant: false, text: 'Default lock TTL: 2 minutes\nMax deliveries: 5', says: 'A 2 minute lock is normal. It only decides how long a message waits before it returns.' },
        { id: 'net', title: 'Network between the app and Anypoint MQ', relevant: false, text: 'Connection: ok\nTimeouts: 0', says: 'The connection is fine. This is not a network problem.' },
      ],
      edit: {
        hints: [
          'In MANUAL mode every path of the flow must end in an ack or a nack. One branch of the Choice has neither.',
          'Add an ack in the skip branch, after the logger. It is the same ack the other branch uses.',
          'ack: <anypoint-mq:ack config-ref="Anypoint_MQ" ackToken="#[attributes.ackToken]"/>. Keep the test condition as it is.',
        ],
        template: `<choice>
  <when expression="#[[[expr|payload.test == true]]]">
    <logger level="INFO"
        message="#['order ' ++ payload.orderId ++ ' skipped, test flag set']"/>
    [[ack|]]
  </when>
  <otherwise>
    <http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>
    <anypoint-mq:ack config-ref="Anypoint_MQ"
        ackToken="#[attributes.ackToken]"/>
  </otherwise>
</choice>`,
        pass: {
          ack: '<anypoint-mq:ack config-ref="Anypoint_MQ" ackToken="#[attributes.ackToken]"/>',
        },
        fields: {
          expr: { accept: (v) => /^payload\.test\s*==\s*true$/.test(v), note: 'The test condition must keep catching the test orders, so leave it as it was.' },
          ack: { accept: (v) => /^<anypoint-mq:ack\s+(?=.*ackToken\s*=\s*["']#\[attributes\.ackToken\]["']).*\/>$/i.test(v), note: 'The skip branch still ends without an ack, so the test order comes back after its lock runs out.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'orders-consumeFlow: order TEST-481 skipped, test flag set'],
          ['WARN', 'Anypoint MQ: lock on message 6e2f expired, message released, the skip branch still has no ack'],
        ],
      },
    },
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
    second: {
      title: 'Test orders from the mobile app reach the warehouse',
      symptom: 'The warehouse report shows 30 orders a day that are test orders, picked for test addresses. The dead letter queue is quiet now.',
      error: 'No error: orders with the test flag as the text "true" are posted to the warehouse',
      log: [
        ['INFO', 'orders-consumeFlow: order TEST-{n} skipped, test flag set, message acknowledged'],
        ['INFO', 'orders-consumeFlow: order NW-{n} from mobile-app-qa posted, warehouse returned 201, payload.test is the text "true"'],
        ['WARN', 'Warehouse report: 31 orders from mobile-app-qa picked today, address Test Street 1'],
      ],
      causes: [
        { label: 'The skip branch does not acknowledge, so the order comes back and is posted.', ok: false },
        { label: 'The lock TTL is too short, so skipped orders return and are posted on the second try.', ok: false },
        { label: 'The web shop sends the test orders without a test field.', ok: false },
        { label: 'The Choice tests payload.test == true, and the mobile app sends the text "true", so these orders take the otherwise branch.', ok: true },
      ],
      fixWhere: 'src/main/mule/orders-consume.xml: the when expression of the Choice in orders-consumeFlow',
      fix: [
        { label: 'Skip every order whose id starts with TEST-', ok: false, note: 'The mobile test orders use normal NW- ids, so they do not match, and a real order that carries a TEST- id by mistake would be skipped.' },
        { label: 'Read the flag as text and compare it in upper case, with false as the default', ok: true, note: 'upper(payload.test as String default "false") == "TRUE" treats true, "true" and "TRUE" the same way, and an order with no field is real. The skip branch keeps its ack.', log: [['INFO', 'orders-consumeFlow: order NW-{n} test flag "true" read as text, skipped, message acknowledged']] },
        { label: 'Block the mobile-app-qa client in API Manager', ok: false, note: 'The test orders stop, and so does all testing of the mobile app. The flow still reads a text flag wrongly for the next client.' },
        { label: 'Ask the mobile team to send a boolean', ok: false, note: 'Fixing the sender is good, but it is not in this flow. Old app versions keep sending text, and a consumer that trusts one format breaks again.' },
      ],
      deployed: [['INFO', 'orders-consumeFlow: 31 test orders skipped and acknowledged today, 0 test orders in the warehouse report']],
      lesson: 'The quiet dead letter queue made the warehouse report readable, and it showed a second way for test orders to get through. Compare flags after a type check, and test with every sender, not only the one the rule was written for.',
    },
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
    guide: {
      plain: {
        happened: 'Stock levels on the web shop are hours behind. The stock queue holds 118,000 messages and grows during the sale.',
        why: 'Messages arrive at about 20 a second, but the flow handles only one at a time and each call takes 330 ms. That is about 3 a second. A setting for debugging went to production.',
        goal: 'Find the setting that limits the flow to one message at a time, then make it a property with a value that fits the speed of the stock API.',
      },
      terms: [
        ['maxConcurrency', 'How many messages one flow works on at the same time. 1 means one after the other.'],
        ['Backlog', 'The messages that wait in the queue because the consumer is slower than the senders.'],
        ['Prefetch', 'How many messages the subscriber takes in advance. They wait in memory while their locks run.'],
        ['Property placeholder', 'A name like ${mq.maxConcurrency} that is replaced by the value of the environment.'],
        ['Concurrent calls', 'Calls to the stock API that are in progress at the same moment. The API allows 40 from this client.'],
      ],
      tools: [
        { id: 'mq', title: 'Anypoint MQ: stock-queue, last hour', relevant: true, text: 'Received: 71,400 (20 per second)\nDelivered: 10,800 (3 per second)\nIn queue: 118,000', says: 'Messages come in 6 times faster than they are taken out, so the backlog grows.' },
        { id: 'xml', title: 'The flow in stock-consume.xml', relevant: true, text: 'flow name="stock-consumeFlow" maxConcurrency="1"\nanypoint-mq:subscriber  acknowledgementMode="MANUAL"\nhttp:request  PUT /stock/{sku}', says: 'maxConcurrency is 1, so the flow handles one message at a time.' },
        { id: 'limit', title: 'Stock API limits', relevant: true, text: 'Concurrent calls allowed from one client: 40\nAverage response time: 330 ms', says: 'A call takes 330 ms, so one at a time gives about 3 a second. The API would accept far more at once.' },
        { id: 'health', title: 'Stock API: health page', relevant: false, text: 'Status: ok\nErrors in the last hour: 0\nAverage response time: 330 ms', says: 'The API answers well. It is not the slow part, the app calls it too little at once.' },
        { id: 'rt', title: 'Runtime Manager: stock-mq-consumer', relevant: false, text: 'Status: running\nCPU: low\nRestarts in 24 hours: 0', says: 'The worker is healthy and not busy. It waits on each call instead of working in parallel.' },
        { id: 'net', title: 'Network between the app and Anypoint MQ', relevant: false, text: 'Connection: ok\nTimeouts: 0', says: 'The connection is fine. This is not a network problem.' },
      ],
      edit: {
        hints: [
          'The flow tag holds a limit of 1. It needs a value that lets many messages run together, but stays under the 40 calls the API allows.',
          'Use a property for it, so dev can keep 1 and production can use more. The subscriber also needs a small prefetch, kept near the concurrency.',
          'mc: ${mq.maxConcurrency}. sub: >. pf: a subscriber-type with a prefetch of ${mq.prefetch}. cl: </anypoint-mq:subscriber>',
        ],
        template: `<flow name="stock-consumeFlow" maxConcurrency="[[mc|1]]">
  <anypoint-mq:subscriber config-ref="Anypoint_MQ"
      destination="stock-queue" acknowledgementMode="MANUAL"[[sub|/>]]
  [[pf|]]
  [[cl|]]
  <ee:transform doc:name="Change to stock"/>
  <http:request config-ref="Stock_API" method="PUT" path="#['/stock/' ++ payload.sku]"/>
  <anypoint-mq:ack config-ref="Anypoint_MQ" ackToken="#[attributes.ackToken]"/>
</flow>`,
        pass: {
          mc: '${mq.maxConcurrency}',
          sub: '>',
          pf: '<anypoint-mq:subscriber-type> <anypoint-mq:prefetch maxLocalMessages="${mq.prefetch}"/> </anypoint-mq:subscriber-type>',
          cl: '</anypoint-mq:subscriber>',
        },
        fields: {
          mc: { accept: (v) => /^(\$\{[\w.]+\}|[7-9]|[12]\d|30)$/.test(v), note: 'The flow still works on one message at a time, or the number is over what the stock API accepts.' },
          sub: { accept: (v) => v === '>', note: 'The subscriber is still closed with />, so it cannot hold a prefetch setting.' },
          pf: { accept: (v) => /^<anypoint-mq:subscriber-type>\s*<anypoint-mq:prefetch\s+maxLocalMessages\s*=\s*["'](\$\{[\w.]+\}|([1-9]|[1-5]\d|64))["']\s*\/>\s*<\/anypoint-mq:subscriber-type>$/i.test(v), note: 'There is no small prefetch, so too many messages could be locked while they wait for their turn.' },
          cl: { accept: (v) => /^<\/anypoint-mq:subscriber>$/i.test(v), note: 'The subscriber element is not closed.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'stock-consumeFlow: sku S-4471 updated in 331 ms, 3 messages per second'],
          ['WARN', 'Alert: stock-queue oldest message age 195 minutes, the flow still works on one message at a time'],
        ],
      },
    },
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
    second: {
      title: 'Replicas times concurrency go over the stock API limit',
      symptom: 'During the next sale the consumer runs on 4 replicas. The stock API answers 429, and stock updates fail and come back.',
      error: 'HTTP:TOO_MANY_REQUESTS: HTTP PUT on resource /stock failed: too many requests (429)',
      log: [
        ['INFO', 'stock-consumeFlow: 4 replicas running, maxConcurrency 16 on each'],
        ['ERROR', 'stock-consumeFlow: HTTP:TOO_MANY_REQUESTS PUT /stock/S-{n} returned 429, 64 calls in flight, limit 40'],
        ['WARN', 'Anypoint MQ: message {id} nacked, deliveryCount 4'],
      ],
      causes: [
        { label: 'The stock API is slow, so calls pile up until they time out.', ok: false },
        { label: 'The limit of 40 concurrent calls is for the whole client, and 4 replicas with 16 each make 64.', ok: true },
        { label: 'The prefetch of 32 is too large and locks messages for too long.', ok: false },
        { label: 'maxConcurrency has no effect and the flow runs without a limit.', ok: false },
      ],
      fixWhere: 'src/main/resources/config-prod.yaml: mq.maxConcurrency, kept under the API limit divided by the number of replicas',
      fix: [
        { label: 'Set mq.maxConcurrency to 6, so 4 replicas make at most 24 calls', ok: true, note: '4 replicas times 6 is 24 calls, and a fifth replica during a release makes 30, both under the limit of 40. Each replica still handles about 18 messages a second, so the sale rate of 20 a second is covered.', log: [['INFO', 'stock-consumeFlow: maxConcurrency 6 on each of 4 replicas, 24 calls in flight at most']] },
        { label: 'Ask the stock API team to double the limit to 80', ok: false, note: 'It moves the problem. The limit protects the stock database, other clients share it, and the next scale up reaches the new limit too.' },
        { label: 'Try each 429 again with until-successful, 10 times', ok: false, note: 'The retries keep the calls in flight and add load, so more calls fail with 429 and the backlog grows.' },
        { label: 'Go back to 1 replica and keep maxConcurrency 16', ok: false, note: 'One replica fits the limit, but a restart or a release then stops the consumer, and there is no second replica to carry the sale.' },
      ],
      deployed: [['INFO', 'stock-consumeFlow: calls in flight 24 of 40, 0 responses with 429, oldest message age 3 seconds']],
      lesson: 'The first fix tuned one replica, and the quick fix of more replicas multiplied it. A downstream limit counts all replicas together. Work out replicas times concurrency before each scale up.',
    },
    runbook: {
      quick: 'Add replicas for the sale and watch the stock API, then remove them when the backlog is gone.',
      permanent: 'Set maxConcurrency from a property per environment. Compute it from the arrival rate times the call time, stay under the limit of the downstream API, and keep the prefetch near the concurrency.',
      where: ['src/main/mule/stock-consume.xml: maxConcurrency of the flow and prefetch of the subscriber', 'src/main/resources/config-prod.yaml: mq.maxConcurrency and mq.prefetch'],
      prevent: ['Alert on the oldest message age and on arrival rate above delivery rate', 'Load test with the sale rate before each release, in an environment that uses the production properties']
    },
  },
]
