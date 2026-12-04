// Azure Service Bus failures: what goes wrong in a Mule flow that reads from or sends to Azure Service Bus queues and
// topics, and the change to the flow or to the queue settings (kept as Bicep) that stops it for good. Shape: see sftp.js.

const QUEUE = (props) => `resource ordersQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'orders'
  properties: {
${props}
  }
}`

const BASE_PROPS = `    lockDuration: 'PT30S'
    maxDeliveryCount: 10
    defaultMessageTimeToLive: 'P7D'
    deadLetteringOnMessageExpiration: true
    requiresDuplicateDetection: false`

export default [
  {
    id: 'servicebus-lock-lost',
    title: 'Lock expires while the order is still in work',
    severity: 'P2',
    error: 'MessageLockLostException: The lock supplied is invalid. Either the lock expired, or the message has already been removed from the queue',
    symptom: 'Large orders take 70 seconds. The lock is 30 seconds, so each large order is delivered again, booked twice, and the complete fails.',
    story:
      'Brightmart sends orders to the Service Bus queue orders. orders-sb-consumer reads each one and creates it in the ERP, which takes 3 seconds for a small order and up to 70 seconds for an order of 900 lines. Last week someone turned off Enable Auto Lock Renewal on the listener to cut calls to Service Bus, so nothing extends the lock while an order is in work. Tonight 31 large orders were created twice in the ERP, and the log is full of lock lost errors.',
    app: 'orders-sb-consumer',
    flow: {
      name: 'orders-sbFlow',
      steps: [
        ['src', 'Azure Service Bus Message Listener', 'queue orders, ackMode MANUAL, auto lock renewal off'],
        ['map', 'Transform Message', 'order to ERP'],
        ['erp', 'HTTP Request', 'POST /erp/orders, up to 70 s'],
        ['done', 'Azure Service Bus Complete', 'lock token of the message'],
      ],
      handler: ['On Error Propagate', 'ANY: abandon'],
    },
    failAt: 'done',
    metrics: [
      { id: 'lockLost', label: 'Lock lost errors', start: 31, broken: 0.5, patched: 0, fixed: 0 },
      { id: 'dupes', label: 'Orders created twice in the ERP', start: 31, broken: 0.5, patched: -3, fixed: -3 },
    ],
    logs: {
      start: [['ERROR', 'orders-sbFlow: MessageLockLostException on complete, order PW-{n}, deliveryCount 2']],
      broken: [
        ['INFO', 'orders-sbFlow: order PW-{n}, 870 lines, ERP create started'],
        ['INFO', 'orders-sbFlow: order PW-{n} received again, deliveryCount 2 (lock expired at 30 s)'],
        ['ERROR', 'orders-sbFlow: MessageLockLostException on complete, order PW-{n}'],
      ],
      patched: [['INFO', 'orders-sbFlow: order PW-{n}, 12 lines, created and completed']],
      fixed: [['INFO', 'orders-sbFlow: order PW-{n} created and completed']],
    },
    evidence: [
      { title: 'Azure portal: queue orders, properties', text: 'Lock duration: 30 seconds\nMax delivery count: 10\nActive messages: 52\nDead-lettered messages: 0' },
      { title: 'Message Listener in orders-sb.xml, General tab', text: 'Acknowledgement mode: MANUAL\nEnable Auto Lock Renewal: false\nMax Auto Lock Renew Duration: PT5M (unused while renewal is off)' },
      { title: 'ERP: orders created for PW-55190', text: '01:14:02 created SO-771002 (870 lines)\n01:14:33 created SO-771019 (870 lines)' },
      { title: 'infra/servicebus.bicep', text: QUEUE(BASE_PROPS) },
    ],
    guide: {
      plain: {
        happened: 'Large orders are created twice in the ERP, and the log is full of lock lost errors.',
        why: 'When the app reads an order, Service Bus hides it from other readers for 30 seconds. A large order takes 70 seconds, so the hiding ends while the work is still running and the order is handed out again.',
        goal: 'Find which setting gives each order only 30 seconds, then change the queue so the lock lasts longer than the slowest order.',
      },
      terms: [
        ['Lock', 'While one app works on a message, Service Bus hides it from the other readers for a set time. That hiding is the lock.'],
        ['Lock duration', 'How long the lock lasts. It is a setting of the queue and here it is 30 seconds.'],
        ['Delivery count', 'How many times Service Bus has handed out the same message. A count of 2 means the order came back.'],
        ['Auto lock renewal', 'A listener setting that keeps extending the lock while the app is still working. Here it is switched off.'],
        ['Complete', 'The step that tells Service Bus the work is done so the message can be deleted. It fails when the lock is already gone.'],
      ],
      tools: [
        { id: 'queue', title: 'Azure portal: queue orders, overview', relevant: true, text: 'Queue orders\nLock duration           30 seconds\nMax delivery count      10\nMessage time to live    7 days\nActive messages         52', says: 'The queue hides a message for only 30 seconds. An order that works longer than that loses its lock.' },
        { id: 'listener', title: 'The Message Listener in orders-sb.xml', relevant: true, text: 'ackMode                   MANUAL\nautoLockRenewal           false\nmaxAutoLockRenewDuration  PT5M (not used while renewal is off)', says: 'Nothing extends the lock while an order is in work, so the lock of the queue is the only protection.' },
        { id: 'erp', title: 'ERP: sales orders made from PW-55190', relevant: true, text: 'SO-771002   created 01:14:02   870 lines\nSO-771019   created 01:14:33   870 lines\nSource order id on both: PW-55190', says: 'The same order was created twice, 31 seconds apart. It was handed out again while the first run was still working.' },
        { id: 'worker', title: 'Runtime Manager: worker of orders-sb-consumer', relevant: false, text: 'Worker size 1 vCore\nCPU 18%   Memory 52%\nRestarts today 0', says: 'The worker has room to spare. This is not a size problem.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy orders-app   Rights: Listen, Send\nKey changed 2026-09-02\nAuthorization failures today 0', says: 'The app can read and send. This is not an access problem.' },
        { id: 'net', title: 'Network: link to the namespace', relevant: false, text: 'Link state attached\nDisconnects in the last 24 hours 0\nLatency 14 ms', says: 'The connection never dropped. The errors come from the lock, not from the network.' },
      ],
      edit: {
        hints: [
          'Compare two times: how long a large order takes, and how long Service Bus hides a message from other readers.',
          'The listener has auto lock renewal off, so the queue has to hold the lock for the whole order. Look at lockDuration in the Bicep file.',
          'Set lockDuration to PT5M. It is the longest lock a queue allows and it is well above 70 seconds.',
        ],
        template: `resource ordersQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'orders'
  properties: {
    lockDuration: '[[lock|PT30S]]'
    maxDeliveryCount: [[max|10]]
    defaultMessageTimeToLive: 'P7D'
    deadLetteringOnMessageExpiration: true
    requiresDuplicateDetection: false
  }
}`,
        pass: { lock: 'PT5M' },
        fields: {
          lock: {
            accept: (v) => {
              const m = /^PT(?:(\d+)M)?(?:(\d+)S)?$/i.exec(v.replace(/^['"]|['"]$/g, ''))
              if (!m || (!m[1] && !m[2])) return false
              const s = Number(m[1] || 0) * 60 + Number(m[2] || 0)
              return s >= 90 && s <= 300
            },
            note: 'The lock is still shorter than the slowest order, or it is not a valid time. A queue allows at most 5 minutes.',
          },
          max: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 3 && Number(v) <= 100, note: 'Keep maxDeliveryCount between 3 and 100. A very low number sends good orders to the dead letter queue after one hiccup.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'orders-sbFlow: order PW-55207, 870 lines, ERP create started'],
          ['ERROR', 'orders-sbFlow: MessageLockLostException on complete, order PW-55207, the lock still ends before the work does'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Cancel the 31 duplicate sales orders in the ERP and hold the large orders for manual entry tonight', ok: true, note: 'The duplicates are reversed and no new ones are made tonight. The next large order is delivered twice again.', log: [['INFO', 'ERP: 31 duplicate sales orders cancelled'], ['INFO', 'Brightmart: orders over 500 lines held for manual entry']] },
        { label: 'Restart orders-sb-consumer', ok: false, note: 'The lock duration is set on the queue and renewal is still off. After the restart a large order still outlives its 30 second lock.' },
        { label: 'Raise maxDeliveryCount to 50', ok: false, note: 'More deliveries means more chances to create the same order again. The lock is still too short.' },
      ],
      relapse: 10,
      back: [['INFO', 'orders-sbFlow: order PW-60221, 910 lines, ERP create started'], ['ERROR', 'orders-sbFlow: MessageLockLostException on complete'], ['WARN', 'Large orders are created twice again.']],
    },
    permanent: {
      file: 'infra/servicebus.bicep',
      where: 'The Bicep template of the Service Bus namespace: the orders queue',
      lang: 'bicep',
      before: QUEUE(BASE_PROPS),
      options: [
        {
          label: 'Set the lock duration to 5 minutes, above the slowest order',
          ok: true,
          note: 'With auto lock renewal off, the lock duration of the queue alone keeps the message locked. PT5M is the largest lock a queue allows and well above the 70 second worst case, so the lock holds until the flow completes the message. Turning Enable Auto Lock Renewal back on in the listener is also wise, but only covers work shorter than Max Auto Lock Renew Duration (PT5M by default). The ERP call also sends the order id as its key, so a redelivery after a crash is refused by the ERP.',
          after: QUEUE(`    lockDuration: 'PT5M'
    maxDeliveryCount: 10
    defaultMessageTimeToLive: 'P7D'
    deadLetteringOnMessageExpiration: true
    requiresDuplicateDetection: false`),
        },
        {
          label: 'Lower maxDeliveryCount to 1',
          ok: false,
          note: 'The second delivery now goes to the dead letter queue in place of the ERP, but the first try still loses its lock and its complete fails. Large orders land in the dead letter queue even though they were created.',
          after: QUEUE(`    lockDuration: 'PT30S'
    maxDeliveryCount: 1
    defaultMessageTimeToLive: 'P7D'
    deadLetteringOnMessageExpiration: true
    requiresDuplicateDetection: false`),
        },
        {
          label: 'Turn on duplicate detection for the queue',
          ok: false,
          note: 'Duplicate detection drops a second send of the same message id. A redelivery after a lock expiry is the same message coming back, not a new send, so it is not caught.',
          after: QUEUE(`    lockDuration: 'PT30S'
    maxDeliveryCount: 10
    defaultMessageTimeToLive: 'P7D'
    deadLetteringOnMessageExpiration: true
    requiresDuplicateDetection: true
    duplicateDetectionHistoryTimeWindow: 'PT10M'`),
        },
      ],
    },
    retest: [
      ['INFO', 'orders-sbFlow: order PW-{n}, 940 lines, ERP create started'],
      ['DEBUG', 'orders-sbFlow: 74 s in work, lock valid until 5 minutes'],
      ['INFO', 'orders-sbFlow: order PW-{n} created and completed, delivered once'],
    ],
    second: {
      title: 'A crashed worker keeps its orders locked for 5 minutes',
      symptom: 'Large orders are created once now. After each deploy or restart about 30 orders wait 5 minutes before anyone works on them, and small orders miss their 2 minute promise.',
      error: 'No error: orders stay locked with deliveryCount 1 until the 5 minute lock ends after a worker restart',
      log: [
        ['INFO', 'orders-sbFlow: worker 2 restarted by a deploy, 36 orders were in work'],
        ['WARN', 'orders-sbFlow: order PW-{n} still locked by the old worker, lock ends in 4 min 20 s'],
        ['DEBUG', 'orders-sbFlow: ERP create takes 3 s, worker 1 has 0 calls in work and is waiting'],
        ['WARN', 'orders-sbFlow: small order PW-{n} waited 287 s, the promise is 120 s'],
      ],
      causes: [
        { label: 'The ERP create got slower after the first change, so small orders take longer to finish.', ok: false },
        { label: 'The queue lock is 5 minutes, so the messages of a dead worker stay hidden for 5 minutes before they can be taken again.', ok: true },
        { label: 'maxDeliveryCount is too high, so the order is held back until it has been tried 10 times.', ok: false },
        { label: 'The listener has too few concurrent calls, so the new orders queue behind the large ones.', ok: false },
      ],
      fixWhere: 'infra/servicebus.bicep (lockDuration of the orders queue) and the Message Listener in orders-sb.xml (Enable Auto Lock Renewal, Max Auto Lock Renew Duration)',
      fix: [
        { label: 'Set lockDuration back to PT1M and turn on Enable Auto Lock Renewal with Max Auto Lock Renew Duration PT5M', ok: true, note: 'A live worker renews the lock while a large order is in work, and a dead worker stops renewing, so its messages come back after about a minute.', log: [['INFO', 'orders queue: lockDuration PT1M'], ['INFO', 'orders-sbFlow: auto lock renewal on, renew up to PT5M']] },
        { label: 'Raise maxDeliveryCount to 50', ok: false, note: 'The delivery count is 1. The orders wait for the lock to end, not for more tries.', log: [['INFO', 'orders queue: maxDeliveryCount 50']] },
        { label: 'Add a third worker to take the waiting orders', ok: false, note: 'A new worker cannot take a message that is locked by another receiver. It waits for the same lock.', log: [['INFO', 'Runtime Manager: orders-sb-consumer scaled to 3 workers']] },
        { label: 'Set lockDuration to PT30S again', ok: false, note: 'That brings back the lock lost errors and the duplicate orders for orders that take 70 seconds, because renewal is still off.', log: [['INFO', 'orders queue: lockDuration PT30S']] },
      ],
      deployed: [['INFO', 'orders-sbFlow: order PW-{n} in work for 74 s, lock renewed 2 times'], ['INFO', 'orders-sbFlow: worker restarted, 30 orders available again after 58 s']],
      lesson: 'A long lock fixes slow work but also delays recovery from a crash, and that only shows at the next deploy. Pair a short lock with auto lock renewal, and check how long the messages of a dead worker stay hidden.',
    },
    cause: 'In peek lock mode the message is hidden from other receivers only for the lock duration. Auto lock renewal was turned off on the listener, the queue had a 30 second lock, and large orders take 70 seconds, so the lock ran out, the message was delivered again and created again, and the first complete failed with lock lost.',
    runbook: {
      quick: 'Cancel the duplicates in the target system and keep large messages away from the automatic path for tonight.',
      permanent: 'Set lockDuration above the slowest message (up to 5 minutes). Keep Enable Auto Lock Renewal on in the listener, and for work longer than 5 minutes set Max Auto Lock Renew Duration above the slowest message. Make the target call idempotent on the business key.',
      where: ['infra/servicebus.bicep: lockDuration of the orders queue', 'The Message Listener in orders-sb.xml: Enable Auto Lock Renewal and Max Auto Lock Renew Duration', 'The ERP call: send the order id so a second create is refused'],
      prevent: ['Alert on lock lost errors and on deliveryCount above 1', 'Measure the slowest message before choosing the lock duration', 'Review any change that turns off auto lock renewal'],
    },
  },

  {
    id: 'servicebus-dlq-unnoticed',
    title: 'Messages pile up in the dead letter queue unseen',
    severity: 'P2',
    error: 'No error in the app: messages moved to orders/$DeadLetterQueue with reason MaxDeliveryCountExceeded',
    symptom: 'Customers ask where their orders are. 1,900 orders have sat in the dead letter queue for three days.',
    story:
      'orders-sb-consumer reads the queue orders. On Friday the ERP rejected orders with a new product code for three days. Each message failed 10 times and Service Bus moved it to the dead letter queue. The app logged a warning per try, nobody watched the dead letter queue, and on Monday customer service found 1,900 orders missing.',
    app: 'orders-sb-consumer',
    flow: {
      name: 'orders-sbFlow',
      steps: [
        ['src', 'Azure Service Bus Message Listener', 'queue orders'],
        ['map', 'Transform Message', 'order to ERP'],
        ['erp', 'HTTP Request', 'POST /erp/orders'],
      ],
      handler: ['On Error Propagate', 'ANY: abandon, logs a warning'],
      after: [
        ['src', 'Azure Service Bus Message Listener', 'queue orders'],
        ['map', 'Transform Message', 'order to ERP'],
        ['erp', 'HTTP Request', 'POST /erp/orders'],
        ['dlq', 'orders-dlqFlow', 'reads orders/$DeadLetterQueue, files a ticket, parks the order'],
      ],
    },
    failAt: 'erp',
    metrics: [
      { id: 'dlq', label: 'Orders in the dead letter queue', start: 1900, broken: 5, patched: -150, fixed: -150 },
      { id: 'hours', label: 'Hours since the oldest one arrived', start: 72, broken: 0.25, patched: -6, fixed: -6 },
      { id: 'tickets', label: 'Support tickets opened for dead letters', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [['WARN', 'orders-sbFlow: HTTP:BAD_REQUEST unknown product code GX-{n}, message abandoned, deliveryCount 10']],
      broken: [['WARN', 'orders-sbFlow: HTTP:BAD_REQUEST unknown product code GX-{n}, message abandoned, deliveryCount 10']],
      patched: [['INFO', 'dlq-resubmit: order PW-{n} sent back to orders and created']],
      fixed: [['INFO', 'orders-sbFlow: order PW-{n} created and completed']],
    },
    evidence: [
      { title: 'Azure portal: queue orders', text: 'Active messages: 0\nDead-lettered messages: 1,900\nOldest dead letter: Fri 01:12' },
      { title: 'One dead letter', text: 'DeadLetterReason: MaxDeliveryCountExceeded\nDeadLetterErrorDescription: Message could not be consumed after 10 delivery attempts.\nbody: {"orderId":"PW-61022","lines":[{"sku":"GX-4410"}]}' },
    ],
    guide: {
      plain: {
        happened: 'Customers ask where their orders are. 1,900 orders have been waiting in a side queue for three days.',
        why: 'When an order fails 10 times, Service Bus moves it to a dead letter queue. That is a safe parking place, but nothing in this project reads it and nobody is told.',
        goal: 'Find where the orders are, then add a flow to the file that reads the dead letter queue, parks each order and opens a ticket.',
      },
      terms: [
        ['Dead letter queue', 'A side queue of every queue. Service Bus moves a message there when it cannot be delivered or keeps failing.'],
        ['Delivery attempt', 'One try to process a message. After 10 failed tries the message is moved to the dead letter queue.'],
        ['Parked table', 'A database table where a failed order is saved so a person can fix it and send it again.'],
        ['Ticket', 'A task in the support system. It makes sure a person sees the problem.'],
        ['Resubmit', 'Sending a dead letter back to the main queue to try again, after the cause is fixed.'],
      ],
      tools: [
        { id: 'queue', title: 'Azure portal: queue orders, overview', relevant: true, text: 'Queue orders\nActive messages        0\nDead-letter messages   1,900\nOldest dead letter     Fri 01:12', says: 'Nothing waits in the main queue. All 1,900 orders are in the dead letter queue, and the oldest is three days old.' },
        { id: 'peek', title: 'Service Bus Explorer: peek one dead letter', relevant: true, text: 'Message PW-61022   state DeadLettered\nDeadLetterReason   MaxDeliveryCountExceeded\nDeliveryCount      10\nBody {"orderId":"PW-61022","lines":[{"sku":"GX-4410"}]}', says: 'Service Bus moved the order after 10 failed tries. The product code GX-4410 is the clue to why it failed.' },
        { id: 'files', title: 'Project files of orders-sb-consumer', relevant: true, text: 'src/main/mule/orders-sb.xml      reads queue orders\nsrc/main/mule/global.xml         configs\n(no flow reads orders/$DeadLetterQueue)', says: 'The app reads the main queue only. No flow looks at the dead letter queue, so nobody sees these orders.' },
        { id: 'worker', title: 'Runtime Manager: orders-sb-consumer', relevant: false, text: 'Status Running\nWorker CPU 3%\nRestarts today 0', says: 'The app is healthy and does what it was built to do. Nothing in it is broken.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy orders-app   Rights: Listen, Send\nAuthorization failures today 0', says: 'The app can read the queue. This is not an access problem.' },
        { id: 'net', title: 'Network: link to the namespace', relevant: false, text: 'Link state attached\nDisconnects in the last 24 hours 0\nLatency 12 ms', says: 'The connection is fine. The messages are safe, they are only in a place nobody looks at.' },
      ],
      edit: {
        hints: [
          'The orders are not lost. They sit in the dead letter queue, which is a queue of its own, and no flow reads it.',
          'The new flow needs three things: a listener on the dead letter queue, an insert into PARKED_ORDERS, and a call to open-support-ticket.',
          'The first two boxes hold the old comment, replace them. The listener reads orders/$DeadLetterQueue with ackMode AUTO. Then type the insert, its parameters and the ticket call, each on one line.',
        ],
        template: `[[open|<!-- orders-sb-consumer has no flow for the dead letter queue.]]
[[src|Dead letters stay in orders/$DeadLetterQueue until someone looks. -->]]
[[ins|]]
[[par|]]
[[tick|]]`,
        pass: {
          open: '<flow name="orders-dlqFlow">',
          src: '<azure-service-bus-messaging:message-listener config-ref="Service_Bus" ackMode="AUTO" destinationName="orders/$DeadLetterQueue"/>',
          ins: '<db:insert config-ref="Ops_DB"> <db:sql>INSERT INTO PARKED_ORDERS (order_id, reason, body) VALUES (:id, :reason, :body)</db:sql>',
          par: '<db:input-parameters>#[{ id: payload.orderId, reason: attributes.deadLetterReason, body: write(payload, \'application/json\') }]</db:input-parameters> </db:insert>',
          tick: '<flow-ref name="open-support-ticket"/> </flow>',
        },
        fields: {
          open: { accept: (v) => /^<flow\s+name=["'][\w-]+["']\s*>$/.test(v), note: 'The new flow has no start yet. It needs a flow tag with a name.' },
          src: { accept: (v) => /^<azure-service-bus-messaging:message-listener\b(?=[^>]*\bconfig-ref=["']Service_Bus["'])(?=[^>]*\backMode=["']AUTO["'])(?=[^>]*\bdestinationName=["']orders\/\$DeadLetterQueue["'])[^>]*\/>$/i.test(v), note: 'The flow does not read the dead letter queue yet. The listener needs destinationName orders/$DeadLetterQueue and ackMode AUTO.' },
          ins: { accept: (v) => /^<db:insert\s+config-ref=["']Ops_DB["']\s*>\s*<db:sql>\s*INSERT\s+INTO\s+PARKED_ORDERS\s*\(\s*order_id\s*,\s*reason\s*,\s*body\s*\)\s*VALUES\s*\(\s*:id\s*,\s*:reason\s*,\s*:body\s*\)\s*<\/db:sql>$/i.test(v), note: 'Nothing is parked yet. The flow must insert the order into PARKED_ORDERS with its id, reason and body.' },
          par: { accept: (v) => /^<db:input-parameters>\s*#\[\{(?=[^}]*\bid\s*:\s*payload\.orderId)(?=[^}]*\breason\s*:\s*attributes\.deadLetterReason)(?=[^}]*\bbody\s*:\s*write\()[^}]*\}\]\s*<\/db:input-parameters>\s*<\/db:insert>$/.test(v), note: 'The insert needs the id, the dead letter reason and the body as parameters, and it must be closed.' },
          tick: { accept: (v) => /^<flow-ref\s+name=["']open-support-ticket["']\s*\/>\s*<\/flow>$/.test(v), note: 'The flow does not open a ticket yet, so nobody is told. Call open-support-ticket and close the flow.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'orders-sbFlow: HTTP:BAD_REQUEST unknown product code GX-4410, message abandoned, deliveryCount 10'],
          ['WARN', 'Service Bus: 1,900 dead letters still in orders/$DeadLetterQueue, nothing parked and no ticket opened'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Load the new product codes in the ERP, then resubmit the dead letters with Service Bus Explorer', ok: true, note: 'The cause in the ERP is fixed first, so the 1,900 orders go through on the resubmit. The next time messages are dead lettered, nobody is told again.', log: [['INFO', 'ERP: 214 new product codes loaded'], ['INFO', 'Service Bus Explorer: 1,900 dead letters resubmitted to orders']] },
        { label: 'Restart orders-sb-consumer', ok: false, note: 'The app reads the queue orders, not its dead letter queue. The 1,900 orders stay where they are.' },
        { label: 'Resubmit the dead letters at once, before the ERP is fixed', ok: false, note: 'Each order fails 10 more times on the same product code and goes back to the dead letter queue.' },
      ],
      relapse: 10,
      back: [['WARN', 'orders-sbFlow: HTTP:BAD_REQUEST customer account blocked, message abandoned, deliveryCount 10'], ['WARN', 'Orders go to the dead letter queue again and nothing reports them.']],
    },
    permanent: {
      file: 'src/main/mule/orders-dlq.xml',
      where: 'Anypoint Studio: a new flow in orders-sb-consumer that reads the dead letter queue',
      lang: 'xml',
      before: `<!-- orders-sb-consumer has no flow for the dead letter queue.
     Dead letters stay in orders/$DeadLetterQueue until someone looks. -->`,
      options: [
        {
          label: 'Add a flow that reads the dead letter queue, files a ticket and parks the order',
          ok: true,
          note: 'Every dead letter now becomes a ticket with the order id and the reason, and the message is copied to a table where support can fix and resubmit it. Nothing waits silently for days.',
          after: `<flow name="orders-dlqFlow">
  <azure-service-bus-messaging:message-listener config-ref="Service_Bus"
      ackMode="AUTO"
      destinationName="orders/$DeadLetterQueue"/>
  <db:insert config-ref="Ops_DB">
    <db:sql>INSERT INTO PARKED_ORDERS (order_id, reason, body)
            VALUES (:id, :reason, :body)</db:sql>
    <db:input-parameters>#[{
      id: payload.orderId,
      reason: attributes.deadLetterReason,
      body: write(payload, 'application/json')
    }]</db:input-parameters>
  </db:insert>
  <flow-ref name="open-support-ticket"/>
</flow>`,
        },
        {
          label: 'Raise maxDeliveryCount to 2000 so messages stay in the main queue',
          ok: false,
          note: 'A bad order now loops 2,000 times in the main queue, taking the consumer\'s time, and still nobody is told it is failing.',
          after: `<!-- infra/servicebus.bicep changed in place of a flow:
     maxDeliveryCount: 2000 -->`,
        },
        {
          label: 'Catch the error with On Error Continue so messages are completed',
          ok: false,
          note: 'The dead letter queue stays empty because each failed order is now completed and deleted. The orders are lost in place of parked.',
          after: `<error-handler>
  <on-error-continue type="ANY">
    <logger level="WARN" message="#[error.description]"/>
  </on-error-continue>
</error-handler>`,
        },
      ],
    },
    retest: [
      ['WARN', 'orders-sbFlow: HTTP:BAD_REQUEST customer account blocked, deliveryCount 10, moved to the dead letter queue'],
      ['INFO', 'orders-dlqFlow: order PW-{n} parked, reason MaxDeliveryCountExceeded'],
      ['INFO', 'orders-dlqFlow: ticket INC-{n} opened for integration-support'],
    ],
    second: {
      title: 'One ticket per dead letter floods support',
      symptom: 'A bad ERP release dead letters 1,900 orders in one night and support gets 1,900 tickets. Real incidents are buried and the ticket system slows down.',
      error: 'No error: open-support-ticket created 1,412 tickets for one cause, then the ticket API answered 429',
      log: [
        ['INFO', 'orders-dlqFlow: 1,900 dead letters read, all dated Friday, 1,900 different order ids, 1,900 tickets'],
        ['WARN', 'open-support-ticket: 1,412 tickets opened in 40 minutes, all with the reason unknown product code GX-4410'],
        ['ERROR', 'open-support-ticket: HTTP:TOO_MANY_REQUESTS from the ticket API, ticket for order PW-{n} not opened'],
      ],
      causes: [
        { label: 'The dead letter flow reads each message twice, so every order gets two tickets.', ok: false },
        { label: 'The ticket API is down, so tickets fail and are made again later.', ok: false },
        { label: 'The flow opens one ticket per order and not one per reason, so a single cause creates a ticket for every order and passes the API limit.', ok: true },
        { label: 'The ERP release is still broken, so new dead letters keep arriving all night.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-dlq.xml: the step open-support-ticket in orders-dlqFlow, with a small table TICKET_GROUPS',
      fix: [
        { label: 'Ask for a bigger plan of the ticket API', ok: false, note: 'Support still gets 1,900 tickets for one cause. The limit moves, the noise stays.', log: [['INFO', 'Ticket API: plan raised to 2,000 per hour']] },
        { label: 'Add a 2 second pause between tickets', ok: false, note: 'The flow stays under the limit but still opens 1,900 tickets, now over an hour.', log: [['INFO', 'orders-dlqFlow: 2 s between tickets']] },
        { label: 'Open one ticket per reason code per hour and add each order to PARKED_ORDERS under that ticket', ok: true, note: 'One cause gives one ticket with a count and a list of orders. A new reason opens a new ticket, so real incidents stay visible.', log: [['INFO', 'orders-dlqFlow: ticket per reason code, one hour window']] },
        { label: 'Stop opening tickets and read a daily dead letter report', ok: false, note: 'This brings back the original problem: nobody sees dead letters until the next morning.', log: [['INFO', 'orders-dlqFlow: ticket step removed']] },
      ],
      deployed: [['INFO', 'orders-dlqFlow: reason GX-4410 grouped, ticket INC-{n} updated, 1,900 orders parked under it']],
      lesson: 'The ticket flow worked for a handful of dead letters and only broke for a mass failure. Group alerts by cause, and test a flood of 2,000 messages before you trust a notification flow.',
    },
    cause: 'Service Bus moves a message to the dead letter queue after maxDeliveryCount failed tries. That keeps it safe, but nothing in the design read the dead letter queue or alerted on it, so 1,900 orders waited three days unseen.',
    runbook: {
      quick: 'Fix the cause in the target first, then resubmit the dead letters to the main queue with Service Bus Explorer.',
      permanent: 'Give every queue a dead letter flow (or an Azure Monitor alert on the dead lettered message count) that turns each dead letter into a ticket and parks the message for a controlled resubmit.',
      where: ['src/main/mule/orders-dlq.xml: a listener on orders/$DeadLetterQueue', 'Azure Monitor: an alert on DeadletteredMessages above 0'],
      prevent: ['A daily report of the dead letter count of every queue', 'A runbook step for resubmitting dead letters after the cause is fixed'],
    },
  },

  {
    id: 'servicebus-receive-and-delete',
    title: 'Receive and delete loses messages on a crash',
    severity: 'P1',
    error: 'java.lang.OutOfMemoryError: Java heap space (worker restarted while 40 messages were in work)',
    symptom: 'After every worker restart some payments are missing. The messages were already deleted when they were received.',
    story:
      'Brightmart sends payment confirmations to the queue payments. payments-sb-consumer was set to receive and delete to make it faster. Tonight the worker ran out of memory and restarted. The 40 payments it had in work were gone from the queue and never posted to the ledger.',
    app: 'payments-sb-consumer',
    flow: {
      name: 'payments-sbFlow',
      steps: [
        ['src', 'Azure Service Bus Message Listener', 'queue payments, receive and delete'],
        ['map', 'Transform Message', 'payment to ledger'],
        ['ledger', 'Database Insert', 'LEDGER_ENTRIES'],
      ],
      handler: ['On Error Propagate', 'ANY: logs'],
      after: [
        ['src', 'Azure Service Bus Message Listener', 'queue payments, peek lock, MANUAL'],
        ['map', 'Transform Message', 'payment to ledger'],
        ['ledger', 'Database Insert', 'LEDGER_ENTRIES'],
        ['done', 'Azure Service Bus Complete', 'after the insert'],
      ],
      handlerAfter: ['On Error Propagate', 'Azure Service Bus Abandon: the message comes back'],
    },
    failAt: 'ledger',
    metrics: [
      { id: 'lost', label: 'Payments lost', start: 40, broken: 1, patched: -5, fixed: -5 },
      { id: 'unmatched', label: 'Bank lines without a ledger entry', start: 40, broken: 1, patched: -5, fixed: -5 },
    ],
    logs: {
      start: [['ERROR', 'java.lang.OutOfMemoryError: Java heap space'], ['WARN', 'Worker restarted, 40 messages in work were not finished']],
      broken: [
        ['INFO', 'payments-sbFlow: payment PY-{n} received (removed from the queue)'],
        ['ERROR', 'payments-sbFlow: DB:CONNECTIVITY Connection reset, payment PY-{n} not posted'],
      ],
      patched: [['INFO', 'bank-reconcile: payment PY-{n} rebuilt from the bank file and posted']],
      fixed: [['INFO', 'payments-sbFlow: payment PY-{n} posted and completed']],
    },
    evidence: [
      { title: 'The listener in payments-sb.xml', text: '<azure-service-bus-messaging:message-listener config-ref="Service_Bus"\n    ackMode="IMMEDIATE" destinationName="payments"/>' },
      { title: 'Bank reconciliation', text: 'Bank lines today: 6,210\nLedger entries today: 6,170\nUnmatched: 40' },
    ],
    guide: {
      plain: {
        happened: 'About 40 payments go missing every time the worker restarts. The bank shows them and the ledger does not.',
        why: 'The listener deletes each message from the queue the moment it receives it. If the app crashes while it works on the payment, there is no copy left to try again.',
        goal: 'Find the setting that deletes the message too early, then change the file so a message is deleted only after the payment is saved.',
      },
      terms: [
        ['Receive and delete', 'The queue deletes the message as soon as the app gets it. If the app fails afterwards, the message is gone.'],
        ['Peek lock', 'The queue hides the message but keeps it until the app says the work is done. A crash brings the message back.'],
        ['ackMode', 'The listener setting that chooses how a message is acknowledged. IMMEDIATE deletes at once, MANUAL waits for the flow.'],
        ['Complete', 'Tells the queue the work is done, so the message can be deleted.'],
        ['Abandon', 'Tells the queue the work failed, so the message comes back for another try.'],
      ],
      tools: [
        { id: 'xml', title: 'The listener in payments-sb.xml', relevant: true, text: 'message-listener   destinationName payments\n                   ackMode IMMEDIATE\n(no complete-message and no abandon-message in the flow)', says: 'IMMEDIATE means receive and delete. The message leaves the queue before the flow has done anything with it.' },
        { id: 'bank', title: 'Bank reconciliation of today', relevant: true, text: 'Bank lines        6,210\nLedger entries    6,170\nUnmatched         40', says: 'Exactly 40 payments are missing, the same number that were in work when the worker restarted.' },
        { id: 'log', title: 'Runtime Manager: log of payments-sb-consumer', relevant: true, text: 'ERROR java.lang.OutOfMemoryError: Java heap space\nWARN  Worker restarted, 40 messages in work were not finished\nINFO  Queue payments: 0 active, 0 dead-lettered', says: 'The worker crashed with 40 payments in work. The queue does not hold them, so they are gone and not waiting.' },
        { id: 'ttl', title: 'Queue payments: expiry settings', relevant: false, text: 'Message time to live   14 days\nMessages expired today   0', says: 'Nothing expired. The payments did not time out in the queue.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy payments-app   Rights: Listen, Send\nAuthorization failures today 0', says: 'The app can read and send. This is not an access problem.' },
        { id: 'net', title: 'Network: link to the namespace', relevant: false, text: 'Link state attached\nDisconnects in the last 24 hours 0\nLatency 13 ms', says: 'The connection is stable. The payments were lost inside the app, not on the way.' },
      ],
      edit: {
        hints: [
          'The payments were deleted from the queue before they were saved. Look at how the listener acknowledges a message.',
          'MANUAL keeps the message in the queue until the flow completes it. So: change the mode, complete after the insert, and abandon when an error happens.',
          'Set ackMode to MANUAL. Add a complete-message line with the lock token after the insert. In the error handler replace the logger with abandon-message. Its box ends before the last ]"/> which is already in the file.',
        ],
        template: `<azure-service-bus-messaging:message-listener config-ref="Service_Bus"
    ackMode="[[ack|IMMEDIATE]]" destinationName="payments"/>
<ee:transform doc:name="Payment to ledger"/>
<db:insert config-ref="Ledger_DB">...</db:insert>
[[done|]]
<error-handler>
  <on-error-propagate type="ANY">
    [[ab|<logger level="ERROR" message="#[error.description]]]"/>
  </on-error-propagate>
</error-handler>`,
        pass: {
          ack: 'MANUAL',
          done: '<azure-service-bus-messaging:complete-message config-ref="Service_Bus" lockToken="#[attributes.lockToken]"/>',
          ab: '<azure-service-bus-messaging:abandon-message config-ref="Service_Bus" lockToken="#[attributes.lockToken',
        },
        fields: {
          ack: { accept: (v) => /^manual$/i.test(v), note: 'With this ackMode the message is still deleted when it is received. Only MANUAL keeps it until the flow completes it.' },
          done: { accept: (v) => /^<azure-service-bus-messaging:complete-message\s+config-ref=["']Service_Bus["']\s+lockToken=["']#\[attributes\.lockToken\]["']\s*\/>$/.test(v), note: 'The flow never completes the message after the insert, so the lock would end and the payment would come back.' },
          ab: { accept: (v) => /^<azure-service-bus-messaging:abandon-message\s+config-ref=["']Service_Bus["']\s+lockToken="#\[attributes\.lockToken$/.test(v), note: 'On an error the flow only logs. It must abandon the message so it comes back for another try.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'java.lang.OutOfMemoryError: Java heap space'],
          ['WARN', 'Worker restarted, 40 messages in work were not finished and are not in the queue payments'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Rebuild the 40 missing payments from the bank file and post them', ok: true, note: 'The ledger matches the bank again. The next restart or database error loses payments again.', log: [['INFO', 'bank-reconcile: 40 unmatched bank lines found'], ['INFO', 'bank-reconcile: posting the missing ledger entries']] },
        { label: 'Look in the dead letter queue of payments', ok: false, note: 'In receive and delete mode a message is deleted on receipt. It cannot be abandoned or dead lettered, so it is not there.' },
        { label: 'Scale the worker to 2 vCores so it does not run out of memory', ok: false, note: 'This crash may not repeat, but any error after the receive, a database reset included, still loses the payment.' },
      ],
      relapse: 8,
      back: [['ERROR', 'payments-sbFlow: DB:CONNECTIVITY Connection reset, payment not posted'], ['WARN', 'Payments are lost again: messages are still deleted on receipt.']],
    },
    permanent: {
      file: 'src/main/mule/payments-sb.xml',
      where: 'Anypoint Studio: the listener and the error handler of payments-sbFlow',
      lang: 'xml',
      before: `<azure-service-bus-messaging:message-listener config-ref="Service_Bus"
    ackMode="IMMEDIATE" destinationName="payments"/>
<ee:transform doc:name="Payment to ledger"/>
<db:insert config-ref="Ledger_DB">...</db:insert>
<error-handler>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#[error.description]"/>
  </on-error-propagate>
</error-handler>`,
      options: [
        {
          label: 'Use peek lock with a manual complete after the insert and abandon on error',
          ok: true,
          note: 'ackMode MANUAL receives in peek lock mode, and IMMEDIATE is receive and delete. The message stays in the queue, locked, until the flow completes it. A crash or error leaves it there, it comes back when the lock ends or on abandon, and after maxDeliveryCount it is dead lettered in place of lost.',
          after: `<azure-service-bus-messaging:message-listener config-ref="Service_Bus"
    ackMode="MANUAL" destinationName="payments"/>
<ee:transform doc:name="Payment to ledger"/>
<db:insert config-ref="Ledger_DB">...</db:insert>
<azure-service-bus-messaging:complete-message config-ref="Service_Bus"
    lockToken="#[attributes.lockToken]"/>
<error-handler>
  <on-error-propagate type="ANY">
    <azure-service-bus-messaging:abandon-message config-ref="Service_Bus"
        lockToken="#[attributes.lockToken]"/>
  </on-error-propagate>
</error-handler>`,
        },
        {
          label: 'Keep receive and delete and wrap the insert in until-successful',
          ok: false,
          note: 'Retries help with a short database blip, but the message is already deleted. A crash in the middle or a longer outage still loses the payment.',
          after: `<azure-service-bus-messaging:message-listener config-ref="Service_Bus"
    ackMode="IMMEDIATE" destinationName="payments"/>
<ee:transform doc:name="Payment to ledger"/>
<until-successful maxRetries="5" millisBetweenRetries="3000">
  <db:insert config-ref="Ledger_DB">...</db:insert>
</until-successful>
<error-handler>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#[error.description]"/>
  </on-error-propagate>
</error-handler>`,
        },
        {
          label: 'Keep receive and delete and log the full payment on error so it can be keyed again',
          ok: false,
          note: 'Payment data now sits in the logs, which is a security problem, and a crash writes no log at all.',
          after: `<azure-service-bus-messaging:message-listener config-ref="Service_Bus"
    ackMode="IMMEDIATE" destinationName="payments"/>
<ee:transform doc:name="Payment to ledger"/>
<db:insert config-ref="Ledger_DB">...</db:insert>
<error-handler>
  <on-error-propagate type="ANY">
    <logger level="ERROR" message="#[write(payload, 'application/json')]"/>
  </on-error-propagate>
</error-handler>`,
        },
      ],
    },
    retest: [
      ['WARN', 'Worker restarted during a deploy, 22 messages in work'],
      ['INFO', 'Service Bus: 22 locks expired, messages available again in payments'],
      ['INFO', 'payments-sbFlow: 22 payments posted and completed after the restart'],
    ],
    second: {
      title: 'A failed complete books the same payment twice',
      symptom: 'Payments are no longer lost, but 22 payments are in the ledger twice after a short network problem. The bank shows each of them once.',
      error: 'AmqpException: link detached on complete-message after the insert had already committed, payment delivered again',
      log: [
        ['INFO', 'payments-sbFlow: payment PY-{n} inserted in LEDGER_ENTRIES in 180 ms'],
        ['ERROR', 'payments-sbFlow: AmqpException link detached on complete, payment PY-{n}'],
        ['WARN', 'payments-sbFlow: payment PY-{n} received again, deliveryCount 2, same message id, lock was 1 minute'],
        ['INFO', 'LEDGER_ENTRIES: second row written for payment PY-{n}'],
      ],
      causes: [
        { label: 'The lock of 1 minute is too short, so the message comes back while the insert is still running.', ok: false },
        { label: 'The publisher sends each payment twice, so the queue holds two messages.', ok: false },
        { label: 'The error handler abandons the message before the insert has finished.', ok: false },
        { label: 'The complete is a separate step after the committed insert, so a failure of the complete delivers a payment that is already posted.', ok: true },
      ],
      fixWhere: 'src/main/mule/payments-sb.xml: the Database Insert in payments-sbFlow, and a unique index on LEDGER_ENTRIES.payment_id',
      fix: [
        { label: 'Insert with a unique key on payment_id and treat a repeated key as already posted, then complete', ok: true, note: 'A second delivery of the same payment finds the row, skips the insert and completes the message. The ledger holds one row however often the message comes back.', log: [['INFO', 'LEDGER_ENTRIES: unique index on payment_id'], ['INFO', 'payments-sbFlow: payment already posted, completed']] },
        { label: 'Wrap the complete in until-successful with 10 retries', ok: false, note: 'It helps with a short blip. If the worker restarts or the link is gone for longer, the message still comes back after the lock ends.', log: [['INFO', 'payments-sbFlow: complete retried up to 10 times']] },
        { label: 'Raise lockDuration to PT5M', ok: false, note: 'The lock was valid. The complete failed because of the link, so a longer lock changes nothing.', log: [['INFO', 'payments queue: lockDuration PT5M']] },
        { label: 'Turn on duplicate detection on the payments queue', ok: false, note: 'Duplicate detection drops a second send. A redelivery is the same message coming back, so it is not caught.', log: [['INFO', 'payments queue: requiresDuplicateDetection true']] },
      ],
      deployed: [['INFO', 'payments-sbFlow: payment PY-{n} received again, already in LEDGER_ENTRIES, completed']],
      lesson: 'Peek lock gives at least once delivery, so a message can come back after its work is done. Once the first fix stops the loss, the next question is what a second delivery does to the target.',
    },
    cause: 'Receive and delete removes the message from the queue the moment it is handed to the app. If anything fails after that, a crash, a restart or a database error, there is no copy left to deliver again.',
    runbook: {
      quick: 'Rebuild the lost messages from another source of truth (here the bank file) and post them.',
      permanent: 'Use peek lock: complete the message only after the work is saved, abandon it on error, and let maxDeliveryCount send it to the dead letter queue when it keeps failing.',
      where: ['src/main/mule/payments-sb.xml: ackMode of the listener, complete-message and abandon-message'],
      prevent: ['Allow receive and delete only for data that can be lost, such as telemetry', 'A daily reconciliation of the target against the source'],
    },
  },

  {
    id: 'servicebus-duplicate-send',
    title: 'A retried send creates two shipments',
    severity: 'P2',
    error: 'No error: the same shipment request arrives twice in the queue',
    symptom: 'Some parcels are booked twice with the carrier. The sender retried a send that had worked.',
    story:
      'shipments-sb-publisher sends a booking request to the queue shipments for each packed order, with the order id as the message id. When a send times out it retries it. Tonight the namespace was slow and 46 sends timed out on the client after Service Bus had already stored them. Bayline Carriers booked 46 parcels twice.',
    app: 'shipments-sb-publisher',
    flow: {
      name: 'shipments-publishFlow',
      steps: [
        ['src', 'Database Listener', 'packed orders'],
        ['map', 'Transform Message', 'booking request'],
        ['send', 'Azure Service Bus Send', 'queue shipments, messageId order id, retried on timeout'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'send',
    metrics: [
      { id: 'dupes', label: 'Duplicate bookings at the carrier', start: 46, broken: 1, patched: -6, fixed: -6 },
      { id: 'cost', label: 'Extra carrier cost (EUR)', start: 690, broken: 15, patched: 0, fixed: 0 },
    ],
    logs: {
      start: [['WARN', 'shipments-publishFlow: send timed out for order PW-{n}, retrying'], ['INFO', 'shipments-publishFlow: send for order PW-{n} succeeded on retry']],
      broken: [
        ['WARN', 'shipments-publishFlow: send timed out for order PW-{n}, retrying'],
        ['INFO', 'shipments-consumer: booking for PW-{n} received twice, two parcels booked'],
      ],
      patched: [['INFO', 'carrier-cancel: duplicate parcel for PW-{n} cancelled']],
      fixed: [['INFO', 'shipments-publishFlow: order PW-{n} sent']],
    },
    evidence: [
      { title: 'Queue shipments: two messages for PW-70188', text: 'MessageId: PW-70188  Enqueued 01:22:04.110\nMessageId: PW-70188  Enqueued 01:22:09.870' },
      { title: 'infra/servicebus.bicep (shipments)', text: 'requiresDuplicateDetection: false' },
    ],
    guide: {
      plain: {
        happened: 'Some parcels are booked twice with the carrier. 46 orders got two shipment requests.',
        why: 'A send to Service Bus timed out on the app side, but the message had already arrived. The app tried again, so the queue got a second copy with the same id.',
        goal: 'Find where the second copy comes from, then change the queue so it drops a message whose id it has already seen.',
      },
      terms: [
        ['Message id', 'A label on each message. Here it is the order id, so two copies of one order have the same id.'],
        ['Duplicate detection', 'A queue setting. Service Bus drops a new message when its id was already seen a short while ago.'],
        ['Time window', 'How long Service Bus remembers the ids it has seen. A copy that arrives after the window is accepted.'],
        ['Timeout', 'The app gave up waiting for an answer, although the other side may have done the work.'],
        ['Retry', 'Trying the same action again after it failed or timed out.'],
      ],
      tools: [
        { id: 'queue', title: 'Queue shipments: messages for PW-70188', relevant: true, text: 'Message 1   id PW-70188   enqueued 01:22:04\nMessage 2   id PW-70188   enqueued 01:22:09\nBody of both: the same booking request', says: 'The queue holds two messages with the same id, five seconds apart. The send ran twice.' },
        { id: 'log', title: 'Log of shipments-sb-publisher', relevant: true, text: 'WARN send timed out for order PW-70188, retrying\nINFO send for order PW-70188 succeeded on retry\n46 timeouts between 01:15 and 02:00', says: 'The first send timed out on the client, although Service Bus had already stored it. The retry sent it again.' },
        { id: 'props', title: 'Queue shipments: properties', relevant: true, text: 'Duplicate detection     Disabled\nLock duration           1 minute\nMax delivery count      10', says: 'Duplicate detection is off, so a second message with the same id is kept.' },
        { id: 'carrier', title: 'Carrier portal: booking service', relevant: false, text: 'Service status up\nBookings today 2,310\nRejected bookings 0', says: 'The carrier books what it receives. It booked twice because it received two requests.' },
        { id: 'worker', title: 'Runtime Manager: shipments-sb-publisher', relevant: false, text: 'Worker size 0.2 vCore\nCPU 22%   Memory 48%\nRestarts today 0', says: 'The worker is healthy. This is not a size problem.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy shipments-app   Rights: Send\nAuthorization failures today 0', says: 'The app is allowed to send. This is not an access problem.' },
      ],
      edit: {
        hints: [
          'The two messages have the same id. Service Bus has a feature that can recognise that and drop the second one.',
          'It is a setting of the queue in the Bicep file. It also needs a time window: how long Service Bus remembers the ids.',
          'Set requiresDuplicateDetection to true and add the line duplicateDetectionHistoryTimeWindow: \'PT10M\' below it.',
        ],
        template: `resource shipmentsQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'shipments'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: [[max|10]]
    requiresDuplicateDetection: [[dup|false]]
    [[win|]]
  }
}`,
        pass: { dup: 'true', win: 'duplicateDetectionHistoryTimeWindow: \'PT10M\'' },
        fields: {
          dup: { accept: (v) => /^true$/i.test(v), note: 'Duplicate detection is still off, so a retried send is kept as a second message.' },
          win: { accept: (v) => /^duplicateDetectionHistoryTimeWindow\s*:\s*(['"])(PT(?:[2-9]|[1-5]\d|60)M|PT(?:[1-9]|1\d|2[0-4])H|P[1-7]D)\1$/i.test(v), note: 'The window is missing or wrong. It must be a time in the form PT10M and longer than the time a retry can take.' },
          max: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 3 && Number(v) <= 100, note: 'Keep maxDeliveryCount between 3 and 100. It is not the cause here, so it should stay as it is.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'shipments-publishFlow: send timed out for order PW-70231, retrying'],
          ['INFO', 'shipments-consumer: booking for PW-70231 received twice, two parcels booked, the queue still keeps both copies'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Cancel the duplicate parcels with the carrier before pickup', ok: true, note: 'Cancelled before pickup costs nothing. The next slow night makes new duplicates.', log: [['INFO', 'Carrier portal: 46 duplicate parcels cancelled']] },
        { label: 'Turn off the retry on send', ok: false, note: 'The duplicates stop, but a send that really failed is now lost and the parcel is never booked.' },
        { label: 'Restart shipments-sb-publisher', ok: false, note: 'The timeouts came from a slow namespace. The duplicates are already in the queue.' },
      ],
      relapse: 10,
      back: [['WARN', 'shipments-publishFlow: send timed out, retrying'], ['INFO', 'shipments-consumer: booking received twice, two parcels booked']],
    },
    permanent: {
      file: 'infra/servicebus.bicep',
      where: 'The Bicep template of the Service Bus namespace: the shipments queue',
      lang: 'bicep',
      before: `resource shipmentsQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'shipments'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
    requiresDuplicateDetection: false
  }
}`,
      options: [
        {
          label: 'Turn on duplicate detection with a 10 minute window',
          ok: true,
          note: 'The sender already uses the order id as the message id. With duplicate detection, Service Bus drops any second message with the same id within 10 minutes, so a retried send is accepted but stored once. The queue must be created again for this setting.',
          after: `resource shipmentsQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'shipments'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
    requiresDuplicateDetection: true
    duplicateDetectionHistoryTimeWindow: 'PT10M'
  }
}`,
        },
        {
          label: 'Make the queue session enabled',
          ok: false,
          note: 'Sessions keep messages of one session in order. They do not drop a second copy of the same message.',
          after: `resource shipmentsQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'shipments'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
    requiresSession: true
    requiresDuplicateDetection: false
  }
}`,
        },
        {
          label: 'Lower maxDeliveryCount to 1',
          ok: false,
          note: 'Delivery count is about the receiver. The two copies are two separate messages, each delivered once.',
          after: `resource shipmentsQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'shipments'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 1
    requiresDuplicateDetection: false
  }
}`,
        },
      ],
    },
    retest: [
      ['WARN', 'shipments-publishFlow: send timed out for order PW-{n}, retrying'],
      ['DEBUG', 'Service Bus: message id PW-{n} already seen within 10 minutes, second copy dropped'],
      ['INFO', 'shipments-consumer: booking for PW-{n} received once, one parcel booked'],
    ],
    second: {
      title: 'A corrected booking is dropped as a duplicate',
      symptom: 'Duplicate parcels have stopped. Now 18 orders whose address was corrected soon after packing reach the carrier with the old address, because the corrected booking never arrives.',
      error: 'No error: the second send is accepted by Service Bus and silently dropped',
      log: [
        ['INFO', 'shipments-publishFlow: order PW-{n} sent, revision 1, address Elm Street 4'],
        ['INFO', 'shipments-publishFlow: order PW-{n} sent, revision 2, address Elm Street 14'],
        ['DEBUG', 'Service Bus: message id PW-{n} already seen within 10 minutes, second copy dropped'],
        ['WARN', 'shipments-consumer: booking for PW-{n} received once, with the old address'],
      ],
      causes: [
        { label: 'The message id is the order id only, so a corrected booking of the same order inside the 10 minute window counts as a duplicate.', ok: true },
        { label: 'The carrier API ignores address changes on a booking that exists.', ok: false },
        { label: 'The retry on send is still active and sends revision 1 again.', ok: false },
        { label: 'The queue is session enabled and revision 2 waits in another session.', ok: false },
      ],
      fixWhere: 'shipments-publishFlow: the messageId of the Azure Service Bus Send',
      fix: [
        { label: 'Raise the duplicate detection window to 24 hours', ok: false, note: 'A longer window drops more corrected bookings, not fewer.', log: [['INFO', 'shipments queue: duplicate detection window P1D']] },
        { label: 'Wait 10 minutes before a corrected booking is sent', ok: false, note: 'It delays the correction, and parcels are often picked up inside 10 minutes. The id is still the same for the next change.', log: [['INFO', 'shipments-publishFlow: corrected bookings held 10 minutes']] },
        { label: 'Build the message id from the order id and the revision, for example PW-70188-r2', ok: true, note: 'A retry of the same revision has the same id and is dropped. A new revision has a new id and is delivered.', log: [['INFO', 'shipments-publishFlow: messageId order id plus revision']] },
        { label: 'Turn duplicate detection off again', ok: false, note: 'The corrected booking arrives, but so do the duplicate parcels from retried sends.', log: [['INFO', 'shipments queue: requiresDuplicateDetection false']] },
      ],
      deployed: [['INFO', 'shipments-publishFlow: order PW-{n} revision 2 sent with message id PW-{n}-r2'], ['INFO', 'shipments-consumer: booking for PW-{n} updated with the new address']],
      lesson: 'Duplicate detection trusts the message id completely. It only showed after the first fix because before it nothing was dropped. Choose an id that is the same for a retry and different for a real change.',
    },
    cause: 'A send can time out on the client after the broker has stored the message. The retry then stores a second copy. The queue did not have duplicate detection, so both copies were delivered and both parcels booked.',
    runbook: {
      quick: 'Find the order ids with two bookings and cancel the second parcel before pickup.',
      permanent: 'Set a stable message id (the business key) on the send and turn on requiresDuplicateDetection with a window longer than the retry period. Make the consumer idempotent as well.',
      where: ['infra/servicebus.bicep: requiresDuplicateDetection and duplicateDetectionHistoryTimeWindow', 'The send operation: messageId from the order id'],
      prevent: ['Never use a random message id for business messages', 'Alert on two bookings for the same order at the carrier'],
    },
  },

  {
    id: 'servicebus-subscription-filter',
    title: 'The EU subscription receives every region',
    severity: 'P2',
    error: 'No error: the EU warehouse app receives US and APAC orders as well',
    symptom: 'The EU warehouse ships orders meant for other regions. Its subscription has the right filter, and still receives everything.',
    story:
      'Brightmart publishes all orders to the topic orders with a region property. The subscription eu-warehouse should only get region EU. A filter rule region = \'EU\' was added in the portal last week. Since then the EU warehouse app has picked 600 orders from other regions.',
    app: 'eu-warehouse-sb-consumer',
    flow: {
      name: 'eu-warehouseFlow',
      steps: [
        ['src', 'Azure Service Bus Message Listener', 'topic orders, subscription eu-warehouse'],
        ['map', 'Transform Message', 'order to pick list'],
        ['wms', 'HTTP Request', 'POST /eu-wms/picks'],
      ],
      handler: ['On Error Propagate', 'ANY'],
    },
    failAt: 'src',
    metrics: [
      { id: 'wrong', label: 'Orders from other regions picked in the EU', start: 600, broken: 4, patched: 0, fixed: 0 },
      { id: 'held', label: 'Wrong pick lists not yet stopped', start: 120, broken: 4, patched: -20, fixed: -20 },
    ],
    logs: {
      start: [['INFO', 'eu-warehouseFlow: order NW-{n} region US, pick list sent to EU WMS']],
      broken: [
        ['INFO', 'eu-warehouseFlow: order NW-{n} region EU, pick list sent'],
        ['INFO', 'eu-warehouseFlow: order NW-{n} region APAC, pick list sent'],
      ],
      patched: [['INFO', 'eu-warehouseFlow: order NW-{n} region EU, pick list sent']],
      fixed: [['INFO', 'eu-warehouseFlow: order NW-{n} region EU, pick list sent']],
    },
    evidence: [
      { title: 'Azure portal: subscription eu-warehouse, rules', text: '$Default   SqlFilter 1=1\neu-only    SqlFilter region = \'EU\'' },
      { title: 'infra/servicebus.bicep (eu-warehouse)', text: 'resource euWarehouse ... name: \'eu-warehouse\'\n// no rules declared' },
    ],
    guide: {
      plain: {
        happened: 'The EU warehouse picks orders that belong to other regions. 600 orders were picked in the wrong place.',
        why: 'The subscription has a filter for region EU, but it also still has the default rule that lets every message in. Rules work together, so the default rule wins.',
        goal: 'Find the extra rule, then change the file so the only rule of the subscription is the EU filter.',
      },
      terms: [
        ['Topic and subscription', 'A topic is a mailbox that many readers share. Each subscription is one reader with its own copy of the messages.'],
        ['Filter rule', 'A test on a subscription. Only the messages that pass the test reach the reader.'],
        ['$Default rule', 'The rule every new subscription gets. Its filter is 1=1, so it lets every message in.'],
        ['SQL filter', 'A rule written like a database condition, for example region = \'EU\'.'],
        ['OR', 'With several rules a message gets in when any one rule matches. One rule that matches everything cancels the others.'],
      ],
      tools: [
        { id: 'rules', title: 'Azure portal: subscription eu-warehouse, rules', relevant: true, text: 'Rules of eu-warehouse\n$Default   SQL filter   1=1\neu-only    SQL filter   region = \'EU\'\nA message gets in when any rule matches', says: 'There are two rules. The $Default rule 1=1 matches every message, so the EU rule changes nothing.' },
        { id: 'peek', title: 'Service Bus Explorer: peek of eu-warehouse', relevant: true, text: 'NW-90112   region US\nNW-90115   region APAC\nNW-90118   region EU', says: 'Orders of other regions are inside the EU subscription, so the filter does not hold them back.' },
        { id: 'bicep', title: 'infra/servicebus.bicep: the eu-warehouse subscription', relevant: true, text: 'resource euWarehouse ... name: \'eu-warehouse\'\nproperties: lockDuration, maxDeliveryCount\n(no rules resource is declared)', says: 'The template declares no rules. $Default comes from Service Bus itself, and the EU rule was added by hand in the portal.' },
        { id: 'wms', title: 'EU warehouse system: pick list endpoint', relevant: false, text: 'POST /eu-wms/picks\nStatus 200 OK\nAverage answer 160 ms', says: 'The warehouse system accepts every pick list it gets. It does not look at the region, so it is not the cause.' },
        { id: 'worker', title: 'Runtime Manager: eu-warehouse-sb-consumer', relevant: false, text: 'Status Running\nCPU 11%   Memory 40%\nRestarts today 0', says: 'The app is healthy and reads what its subscription gives it.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy eu-warehouse-app   Rights: Listen\nAuthorization failures today 0', says: 'The app can read its subscription. This is not an access problem.' },
      ],
      edit: {
        hints: [
          'Count the rules of the subscription in the portal. A message gets in when any one rule matches it.',
          'The $Default rule is not in the template, so every deploy keeps it. Declare a rule with the name $Default yourself and give it the EU filter, so it replaces the catch all.',
          "Name the rule '$Default' and write sqlExpression: 'region = \\'EU\\'' with a backslash before each quote inside the expression.",
        ],
        template: `resource euWarehouse 'Microsoft.ServiceBus/namespaces/topics/subscriptions@2022-10-01-preview' = {
  parent: ordersTopic
  name: 'eu-warehouse'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: [[max|10]]
  }
}

[[head|]]
  [[nm|]]
  [[prop|]]
  [[expr|]]`,
        pass: {
          head: `resource euOnly 'Microsoft.ServiceBus/namespaces/topics/subscriptions/rules@2022-10-01-preview' = { parent: euWarehouse`,
          nm: `name: '$Default'`,
          prop: `properties: { filterType: 'SqlFilter'`,
          expr: `sqlFilter: { sqlExpression: 'region = \\'EU\\'' } } }`,
        },
        fields: {
          head: { accept: (v) => /^resource\s+\w+\s+'Microsoft\.ServiceBus\/namespaces\/topics\/subscriptions\/rules@[\w.-]+'\s*=\s*\{\s*parent\s*:\s*euWarehouse$/.test(v), note: 'There is no rule resource yet. Declare a rules resource with the parent euWarehouse.' },
          nm: { accept: (v) => /^name\s*:\s*['"]\$Default['"]$/.test(v), note: 'The rule must be named $Default. Under another name it sits next to the catch all rule and does nothing.' },
          prop: { accept: (v) => /^properties\s*:\s*\{\s*filterType\s*:\s*'SqlFilter'$/i.test(v), note: 'The rule needs a SqlFilter inside its properties.' },
          expr: { accept: (v) => /^sqlFilter\s*:\s*\{\s*sqlExpression\s*:\s*'region\s*=\s*\\'EU\\''\s*\}\s*\}\s*\}$/.test(v), note: 'The expression must be region = \'EU\', with a backslash before each inner quote, and the three braces must close the filter, the properties and the resource.' },
          max: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 3 && Number(v) <= 100, note: 'Keep maxDeliveryCount between 3 and 100. It is not the cause here, so it should stay as it is.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'Pipeline: infra/servicebus.bicep deployed, subscription eu-warehouse updated'],
          ['INFO', 'eu-warehouseFlow: order NW-90140 region APAC, pick list sent to EU WMS, the $Default rule still passes every region'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Delete the $Default rule of eu-warehouse in the portal and stop the wrong pick lists', ok: true, note: 'Only eu-only is left, so only EU orders reach the subscription. The next pipeline deploy creates the subscription again with its $Default rule.', log: [['INFO', 'Azure portal: rule $Default deleted from eu-warehouse'], ['INFO', 'EU WMS: 120 pick lists for other regions cancelled']] },
        { label: 'Add a choice in the flow that skips orders whose region is not EU', ok: false, note: 'It stops the picks, but it is a flow change, not a quick fix, and the subscription still receives every order of every region.' },
        { label: 'Restart eu-warehouse-sb-consumer', ok: false, note: 'The rules live on the subscription in Service Bus. The app sees whatever the subscription gives it.' },
      ],
      relapse: 10,
      back: [['INFO', 'Pipeline: infra/servicebus.bicep deployed, subscription eu-warehouse updated'], ['INFO', 'eu-warehouseFlow: order NW-90112 region US, pick list sent to EU WMS'], ['WARN', 'The $Default rule is back and so are the other regions.']],
    },
    permanent: {
      file: 'infra/servicebus.bicep',
      where: 'The Bicep template of the Service Bus namespace: the eu-warehouse subscription',
      lang: 'bicep',
      before: `resource euWarehouse 'Microsoft.ServiceBus/namespaces/topics/subscriptions@2022-10-01-preview' = {
  parent: ordersTopic
  name: 'eu-warehouse'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
  }
}`,
      options: [
        {
          label: 'Declare the $Default rule in Bicep with the EU filter',
          ok: true,
          note: 'A subscription always gets a $Default rule that passes every message, and any extra rule is added next to it. Defining $Default itself as region = \'EU\' replaces the catch all, and keeping it in Bicep means every deploy sets it again.',
          after: `resource euWarehouse 'Microsoft.ServiceBus/namespaces/topics/subscriptions@2022-10-01-preview' = {
  parent: ordersTopic
  name: 'eu-warehouse'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
  }
}

resource euOnly 'Microsoft.ServiceBus/namespaces/topics/subscriptions/rules@2022-10-01-preview' = {
  parent: euWarehouse
  name: '$Default'
  properties: {
    filterType: 'SqlFilter'
    sqlFilter: {
      sqlExpression: 'region = \\'EU\\''
    }
  }
}`,
        },
        {
          label: 'Add a second rule eu-only next to the subscription',
          ok: false,
          note: 'Rules are combined with OR. With $Default (1=1) still there, every message matches and the new rule changes nothing.',
          after: `resource euWarehouse 'Microsoft.ServiceBus/namespaces/topics/subscriptions@2022-10-01-preview' = {
  parent: ordersTopic
  name: 'eu-warehouse'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
  }
}

resource euOnly 'Microsoft.ServiceBus/namespaces/topics/subscriptions/rules@2022-10-01-preview' = {
  parent: euWarehouse
  name: 'eu-only'
  properties: {
    filterType: 'SqlFilter'
    sqlFilter: {
      sqlExpression: 'region = \\'EU\\''
    }
  }
}`,
        },
        {
          label: 'Use a correlation filter on the label EU',
          ok: false,
          note: 'The publisher puts the region in a custom property, not in the label, so the filter would match nothing. And next to $Default it would still let everything through.',
          after: `resource euWarehouse 'Microsoft.ServiceBus/namespaces/topics/subscriptions@2022-10-01-preview' = {
  parent: ordersTopic
  name: 'eu-warehouse'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
  }
}

resource euLabel 'Microsoft.ServiceBus/namespaces/topics/subscriptions/rules@2022-10-01-preview' = {
  parent: euWarehouse
  name: 'eu-label'
  properties: {
    filterType: 'CorrelationFilter'
    correlationFilter: {
      label: 'EU'
    }
  }
}`,
        },
      ],
    },
    retest: [
      ['INFO', 'Pipeline: infra/servicebus.bicep deployed, subscription eu-warehouse rule $Default region = \'EU\''],
      ['DEBUG', 'Service Bus: order NW-{n} region US not matched by eu-warehouse'],
      ['INFO', 'eu-warehouseFlow: only EU orders received, 0 from other regions'],
    ],
    second: {
      title: 'Marketplace orders of the EU reach no warehouse',
      symptom: 'Other regions no longer reach the EU warehouse, but 260 EU orders from the marketplace channel never arrive. They are published to the topic and delivered to no subscription.',
      error: 'No error: 260 published messages match no subscription and are dropped by the topic',
      log: [
        ['INFO', 'orders-publishFlow: order NW-{n} published, region EU-N, channel marketplace'],
        ['INFO', 'eu-warehouseFlow: order NW-{n} region EU, pick list sent'],
        ['DEBUG', 'Service Bus: order NW-{n} region EU-N not matched by eu-warehouse, dead letter count 0'],
        ['WARN', 'orders-publishFlow: order NW-{n} delivered to 0 subscriptions'],
      ],
      causes: [
        { label: 'The listener of the EU warehouse is down.', ok: false },
        { label: 'The subscription dead letters the marketplace orders because of a filter error.', ok: false },
        { label: 'The rule is region = EU, and marketplace orders carry the sub regions EU-N and EU-S, so no rule matches them.', ok: true },
        { label: 'The publisher fails to publish the marketplace orders to the topic.', ok: false },
      ],
      fixWhere: 'infra/servicebus.bicep: the sqlExpression of the $Default rule under the eu-warehouse subscription',
      fix: [
        { label: 'Add a second subscription eu-marketplace with the same filter', ok: false, note: 'The filter is the same, so it matches nothing in the same way.', log: [['INFO', 'Pipeline: subscription eu-marketplace created, rule region = EU']] },
        { label: 'Change the publisher to send region EU for every marketplace order', ok: false, note: 'It loses the sub region that other apps read, and the next new region code breaks the filter again.', log: [['INFO', 'orders-publishFlow: region EU for all EU orders']] },
        { label: 'Add a correlation filter on the channel marketplace', ok: false, note: 'It would also pass marketplace orders of the US and APAC to the EU warehouse.', log: [['INFO', 'Pipeline: rule on channel marketplace added']] },
        { label: 'Change the $Default rule to region LIKE EU%', ok: true, note: 'A SQL filter can match a prefix. EU, EU-N and EU-S now match, and US and APAC still do not.', log: [['INFO', 'Pipeline: eu-warehouse rule $Default region LIKE EU%']] },
      ],
      deployed: [['INFO', 'Service Bus: order NW-{n} region EU-N matched by eu-warehouse'], ['INFO', 'eu-warehouseFlow: order NW-{n} region EU-N, pick list sent']],
      lesson: 'The exact match was right for the data you looked at. It only lost messages once the filter was the single path, because a message that matches no rule vanishes. Test every region value the publisher can send.',
    },
    cause: 'Every new subscription gets a $Default rule with the filter 1=1. The EU filter was added as a second rule, and rules are combined with OR, so the catch all rule still let every order through.',
    runbook: {
      quick: 'Remove the $Default rule in the portal and cancel the wrong pick lists.',
      permanent: 'Declare the subscription rules in Bicep and define $Default itself with the filter, so the catch all is replaced on every deploy.',
      where: ['infra/servicebus.bicep: a rules resource named $Default under the eu-warehouse subscription'],
      prevent: ['Never change filters in the portal: change them in the template', 'A test message per region after each deploy, checked against each subscription'],
    },
  },

  {
    id: 'servicebus-session-order',
    title: 'Updates of one customer are applied out of order',
    severity: 'P2',
    error: 'No error: update 3 of customer C-{n} is applied before update 2, and update 2 then overwrites it',
    symptom: 'Customer records show an old address or an old status. Each update arrived in the right order, but the CRM applied them in another order.',
    story:
      'Brightmart publishes every change to a customer account to the queue customer-updates: address first, then phone, then the blocked flag. crm-sb-consumer runs on 2 workers with 8 concurrent calls each, so 16 messages are in work at once. When two updates of one customer are taken together, the slower one finishes last and wins. 140 customers now have stale data, and 12 blocked customers are shown as active.',
    app: 'crm-sb-consumer',
    flow: {
      name: 'customer-updatesFlow',
      steps: [
        ['src', 'Azure Service Bus Message Listener', 'queue customer-updates, 2 workers, 8 concurrent calls'],
        ['map', 'Transform Message', 'update to CRM change'],
        ['crm', 'HTTP Request', 'PUT /crm/customers/{id}'],
        ['done', 'Azure Service Bus Complete', 'lock token of the message'],
      ],
      handler: ['On Error Propagate', 'ANY: abandon'],
    },
    failAt: 'crm',
    metrics: [
      { id: 'stale', label: 'Customers with stale data in the CRM', start: 140, broken: 3, patched: -12, fixed: -12 },
      { id: 'blocked', label: 'Blocked customers shown as active', start: 12, broken: 0.5, patched: -2, fixed: -2 },
    ],
    logs: {
      start: [['WARN', 'customer-updatesFlow: customer C-{n} update seq 2 finished after update seq 3, CRM kept seq 2']],
      broken: [
        ['INFO', 'customer-updatesFlow: customer C-{n} update seq 2 received on worker 1'],
        ['INFO', 'customer-updatesFlow: customer C-{n} update seq 3 received on worker 2'],
        ['WARN', 'customer-updatesFlow: customer C-{n} update seq 2 finished after update seq 3, CRM kept seq 2'],
      ],
      patched: [['INFO', 'crm-resync: customer C-{n} rebuilt from the customer master']],
      fixed: [['INFO', 'customer-updatesFlow: customer C-{n} update seq {n} applied in order']],
    },
    evidence: [
      { title: 'Queue customer-updates: messages of customer C-20417', text: 'seq 1  address     enqueued 02:10:01.220\nseq 2  phone       enqueued 02:10:01.640\nseq 3  blocked     enqueued 02:10:02.015' },
      { title: 'CRM audit trail of C-20417', text: '02:10:02.380 seq 1 applied\n02:10:02.790 seq 3 applied (blocked = true)\n02:10:03.410 seq 2 applied (blocked = false restored from old record)' },
      { title: 'infra/servicebus.bicep', text: 'resource updatesQueue ... name: \'customer-updates\'\n  requiresSession: false' },
    ],
    guide: {
      plain: {
        happened: 'Customer records show an old address or status. 140 customers are wrong and 12 blocked customers show as active.',
        why: 'The updates of one customer were sent in the right order, but up to 16 messages are handled at the same time. A slow earlier update can finish last and overwrite the newer one.',
        goal: 'Find why the order is lost, then change the queue so all updates of one customer go to one worker, one after the other.',
      },
      terms: [
        ['Session', 'A group of messages that share a session id. One receiver holds a session at a time and gets its messages in order.'],
        ['Session id', 'The label that puts messages into a group. Here it would be the customer id.'],
        ['Concurrent calls', 'How many messages one worker handles at the same time. Here it is 8 per worker.'],
        ['Competing readers', 'Several readers on one queue, each taking different messages at the same time. The order of finishing is not guaranteed.'],
        ['Audit trail', 'The list of changes a system recorded, with the time of each. It shows the order in which updates were really applied.'],
      ],
      tools: [
        { id: 'sent', title: 'Queue customer-updates: messages of C-20417', relevant: true, text: 'Customer C-20417, order of sending\n1   address change   02:10:01.220\n2   phone change     02:10:01.640\n3   blocked flag     02:10:02.015', says: 'The three updates were sent in the right order, so the sender is not the problem.' },
        { id: 'crm', title: 'CRM: audit trail of C-20417', relevant: true, text: '02:10:02.380   address applied (1)\n02:10:02.790   blocked = true applied (3)\n02:10:03.410   phone applied (2), blocked = false restored from the old record', says: 'Update 2 finished after update 3 and wrote the old blocked flag back. The workers took them together.' },
        { id: 'workers', title: 'Runtime Manager: crm-sb-consumer', relevant: true, text: 'Workers 2\nConcurrent calls per worker 8\nMessages in work at one time: up to 16', says: 'Up to 16 messages are in work at once, so two updates of one customer can run side by side.' },
        { id: 'api', title: 'CRM API: PUT /crm/customers/{id}', relevant: false, text: 'Status 200 OK\nErrors today 0\nAverage answer 140 ms, slowest 410 ms', says: 'The CRM accepts every update. It applies what it receives, in the order it receives it.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy crm-app   Rights: Listen\nAuthorization failures today 0', says: 'The app can read the queue. This is not an access problem.' },
        { id: 'net', title: 'Network: link to the namespace', relevant: false, text: 'Link state attached\nDisconnects in the last 24 hours 0\nLatency 15 ms', says: 'The connection is stable. Messages arrive complete, only their handling overlaps.' },
      ],
      edit: {
        hints: [
          'The messages were sent in order but finished in another order. Several workers and calls take messages at the same time.',
          'To keep the order for one customer, Service Bus needs a way to give all messages of one customer to one receiver at a time. That is a session.',
          'Set requiresSession to true on the queue. The publisher then sends the customer id as the session id.',
        ],
        template: `resource updatesQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'customer-updates'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: [[max|10]]
    requiresSession: [[ses|false]]
  }
}`,
        pass: { ses: 'true' },
        fields: {
          ses: { accept: (v) => /^true$/i.test(v), note: 'The queue is still not session enabled, so competing readers take the updates of one customer in parallel.' },
          max: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 3 && Number(v) <= 100, note: 'Keep maxDeliveryCount between 3 and 100. It is not the cause here, so it should stay as it is.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'customer-updatesFlow: customer C-20533 update seq 2 received on worker 1, seq 3 received on worker 2'],
          ['WARN', 'customer-updatesFlow: customer C-20533 update seq 2 finished after update seq 3, CRM kept seq 2'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Rebuild the 140 customers in the CRM from the customer master', ok: true, note: 'The CRM matches the master again and the 12 blocked customers are blocked. The next two updates taken together can swap again.', log: [['INFO', 'crm-resync: 140 customers rebuilt from the customer master'], ['INFO', 'CRM: 12 customers set to blocked']] },
        { label: 'Stop one of the two workers', ok: false, note: 'The other worker still takes 8 messages at once, and two updates of one customer can still be in work together.' },
        { label: 'Restart crm-sb-consumer', ok: false, note: 'Order is not kept by a restart. The same workers read the same queue with the same concurrency.' },
      ],
      relapse: 8,
      back: [['WARN', 'customer-updatesFlow: customer C-{n} update seq 2 finished after update seq 3, CRM kept seq 2'], ['WARN', 'Updates of one customer are applied out of order again.']],
    },
    permanent: {
      file: 'infra/servicebus.bicep',
      where: 'The Bicep template of the Service Bus namespace: the customer-updates queue',
      lang: 'bicep',
      before: `resource updatesQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'customer-updates'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
    requiresSession: false
  }
}`,
      options: [
        {
          label: 'Make the queue session enabled and send each message with the customer id as the session id',
          ok: true,
          note: 'A session is locked by one receiver at a time and its messages come in the order they were sent. Different customers still run in parallel on all workers, but the updates of one customer are handled one after the other. The publisher sets sessionId to the customer id and the listener is set to read sessions.',
          after: `resource updatesQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'customer-updates'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
    requiresSession: true
  }
}`,
        },
        {
          label: 'Turn off partitioning on the queue',
          ok: false,
          note: 'A queue without partitions keeps the order of the log, but competing receivers still take several messages together. The order of finishing is not the order of sending.',
          after: `resource updatesQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'customer-updates'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
    enablePartitioning: false
    requiresSession: false
  }
}`,
        },
        {
          label: 'Turn on duplicate detection for the queue',
          ok: false,
          note: 'Duplicate detection drops a second copy of the same message id. The three updates are three different messages, so nothing is dropped and the order is not changed.',
          after: `resource updatesQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'customer-updates'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
    requiresSession: false
    requiresDuplicateDetection: true
    duplicateDetectionHistoryTimeWindow: 'PT10M'
  }
}`,
        },
      ],
    },
    retest: [
      ['INFO', 'customer-updatesFlow: session C-{n} locked by worker 1, 3 updates in the queue'],
      ['DEBUG', 'customer-updatesFlow: worker 2 reads other sessions, C-{n} waits for its lock'],
      ['INFO', 'customer-updatesFlow: customer C-{n} updates seq 1, 2 and 3 applied in order'],
    ],
    second: {
      title: 'The backlog grows while the workers wait on idle sessions',
      symptom: 'Updates of one customer are in order now, but the queue grows by 9,000 messages an hour while both workers sit at 5 percent CPU.',
      error: 'No error: workers wait on quiet sessions while 9,400 updates wait in the queue',
      log: [
        ['INFO', 'customer-updatesFlow: worker 1 holds 8 sessions, 6 have no message waiting'],
        ['WARN', 'customer-updatesFlow: session C-{n} idle, waiting 60 s for the next message before it is released'],
        ['DEBUG', 'customer-updatesFlow: CRM call 140 ms, worker CPU 5 percent, deliveryCount 1 on all messages'],
        ['WARN', 'Service Bus: queue customer-updates has 9,400 active messages, 16 sessions in work'],
      ],
      causes: [
        { label: 'The CRM is slow and holds the calls, so the workers cannot take more.', ok: false },
        { label: 'Each worker keeps 8 sessions locked and waits 60 seconds on a quiet session before it takes another, so most of the 16 slots do nothing.', ok: true },
        { label: 'The lock of 1 minute expires on the idle sessions and the messages are delivered again.', ok: false },
        { label: 'The queue needs more partitions to hold the load.', ok: false },
      ],
      fixWhere: 'The Message Listener in crm-sb.xml: session idle timeout and maximum concurrent sessions',
      fix: [
        { label: 'Add 4 more workers', ok: false, note: 'Each new worker also holds 8 sessions and waits 60 seconds on the quiet ones, so the cost grows and the wait stays.', log: [['INFO', 'Runtime Manager: crm-sb-consumer scaled to 6 workers']] },
        { label: 'Raise lockDuration to PT5M', ok: false, note: 'The delivery count is 1. The lock is not the wait.', log: [['INFO', 'customer-updates queue: lockDuration PT5M']] },
        { label: 'Set the session idle timeout to 2 seconds and the maximum concurrent sessions to 32', ok: true, note: 'A quiet session is released after 2 seconds and the worker takes the next customer. More sessions in parallel use the idle CPU. The order inside a session is kept.', log: [['INFO', 'crm-sb.xml: sessionIdleTimeout PT2S, maxConcurrentSessions 32']] },
        { label: 'Turn sessions off again', ok: false, note: 'The backlog drains, and the updates of one customer are applied out of order again.', log: [['INFO', 'customer-updates queue: requiresSession false']] },
      ],
      deployed: [['INFO', 'customer-updatesFlow: session C-{n} released after 2 s idle'], ['INFO', 'customer-updatesFlow: 32 sessions in work per worker, backlog falling']],
      lesson: 'Sessions trade parallelism for order. With few messages per customer the workers wait on locks and not on the CRM, so the first fix showed it only under real volume. Check idle time and session limits next time.',
    },
    cause: 'Several receivers on one queue take messages in parallel, so the order of finishing is not the order of sending. Without sessions nothing ties the updates of one customer to one receiver, and a slower earlier update overwrote a later one.',
    runbook: {
      quick: 'Rebuild the affected records in the target from the source of truth.',
      permanent: 'Use a session enabled queue and send the business key (the customer id) as the session id, and read it with a session listener. Keep updates idempotent with a version or sequence number.',
      where: ['infra/servicebus.bicep: requiresSession on the customer-updates queue', 'The publisher: sessionId from the customer id', 'The listener in crm-sb.xml: read sessions'],
      prevent: ['Send a sequence number with each update and refuse an older one in the CRM', 'Test two updates of one customer sent together before a go live'],
    },
  },

  {
    id: 'servicebus-message-too-large',
    title: 'Large orders are refused as too big for the queue',
    severity: 'P2',
    error: 'MessageSizeExceededException: The received message (delivery-id:0, size:312450 bytes) exceeds the limit (262144 bytes) currently allowed on the link.',
    symptom: 'Orders with many lines are never sent. The publisher fails with a size error, retries, and the order does not reach the warehouse.',
    story:
      'Brightmart packs an order into a JSON message and sends it to the queue fulfilment. Most orders are 4 KB. Wholesale orders of 2,000 lines are about 300 KB. The namespace is on the Standard tier, where a message can be 256 KB at most, so every wholesale order fails on the send. Since Monday 64 wholesale orders have not reached the warehouse.',
    app: 'fulfilment-sb-publisher',
    flow: {
      name: 'fulfilment-publishFlow',
      steps: [
        ['src', 'Database Listener', 'confirmed orders'],
        ['map', 'Transform Message', 'order to JSON'],
        ['send', 'Azure Service Bus Send', 'queue fulfilment, whole order as the body'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Database Listener', 'confirmed orders'],
        ['map', 'Transform Message', 'order to JSON'],
        ['store', 'HTTP Request', 'PUT the order to the claims container'],
        ['send', 'Azure Service Bus Send', 'queue fulfilment, small message with the claim reference'],
      ],
    },
    failAt: 'send',
    metrics: [
      { id: 'stuck', label: 'Wholesale orders not sent', start: 64, broken: 2, patched: -8, fixed: -8 },
      { id: 'late', label: 'Hours since the oldest one was confirmed', start: 48, broken: 0.25, patched: -4, fixed: -4 },
    ],
    logs: {
      start: [['ERROR', 'fulfilment-publishFlow: MessageSizeExceededException, order PW-{n}, 312450 bytes, limit 262144']],
      broken: [
        ['INFO', 'fulfilment-publishFlow: order PW-{n}, 2,000 lines, 312450 bytes, send started'],
        ['ERROR', 'fulfilment-publishFlow: MessageSizeExceededException, order PW-{n}, limit 262144'],
      ],
      patched: [['INFO', 'warehouse-manual: order PW-{n} keyed in by hand']],
      fixed: [['INFO', 'fulfilment-publishFlow: order PW-{n} sent, 612 bytes']],
    },
    evidence: [
      { title: 'Azure portal: namespace', text: 'Pricing tier: Standard\nMax message size: 256 KB' },
      { title: 'Sizes of orders sent last week', text: 'under 10 KB: 41,200\n10 KB to 256 KB: 380\nover 256 KB: 64 (all refused)' },
    ],
    guide: {
      plain: {
        happened: 'Wholesale orders are never sent. 64 orders have not reached the warehouse since Monday.',
        why: 'Service Bus on the Standard tier refuses any message over 256 KB. A wholesale order of 2,000 lines is about 300 KB, and trying again does not make it smaller.',
        goal: 'Find the limit, then change the flow file so the big order goes to storage and the queue only carries a small message that points to it.',
      },
      terms: [
        ['Message size limit', 'The largest message a queue accepts. On the Standard tier it is 256 KB.'],
        ['Standard tier', 'The price level of the namespace. It sets the size limits.'],
        ['Claim check', 'A pattern: store the large data somewhere else and send only a small note that says where it is.'],
        ['Message body', 'The content of a message. Here it is the whole order as JSON.'],
        ['Blob storage', 'Azure storage for files of any size. It has no 256 KB limit.'],
      ],
      tools: [
        { id: 'log', title: 'Log of fulfilment-sb-publisher', relevant: true, text: 'INFO  order PW-71102, 2,000 lines, 312450 bytes, send started\nERROR MessageSizeExceededException: size 312450 exceeds the limit 262144\nERROR the same error on all 5 retries', says: 'The message is 312450 bytes and the limit is 262144. The size is the problem, not the content.' },
        { id: 'ns', title: 'Azure portal: namespace overview', relevant: true, text: 'Namespace brightmart-sb\nPricing tier    Standard\nMax message size 256 KB', says: 'A Standard namespace refuses every message over 256 KB.' },
        { id: 'sizes', title: 'Order sizes of last week', relevant: true, text: 'Under 10 KB             41,200 orders\n10 KB to 256 KB            380 orders\nOver 256 KB                 64 orders, all refused', says: 'Only the 64 largest orders fail. Smaller orders go through, so the size alone decides.' },
        { id: 'queue', title: 'Queue fulfilment: properties', relevant: false, text: 'Max queue size 5 GB\nSize used 12 MB\nActive messages 0', says: 'The queue is almost empty. Its total size is not the limit that was hit.' },
        { id: 'worker', title: 'Runtime Manager: fulfilment-sb-publisher', relevant: false, text: 'Worker size 0.2 vCore\nCPU 19%   Memory 51%\nRestarts today 0', says: 'The worker is healthy. This is not a size problem of the worker.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy fulfilment-app   Rights: Send\nAuthorization failures today 0', says: 'The app is allowed to send. This is not an access problem.' },
      ],
      edit: {
        hints: [
          'The queue is not full. One single message is too big. Look at what the flow puts in the body of the message.',
          'Keep the order out of the message. Save it first, then send a small message that says where it is saved.',
          'Add a set-variable for claimPath, an http:request PUT to Claims_Storage, and make the body hold only orderId and claim.',
        ],
        template: `<flow name="fulfilment-publishFlow">
  <db:listener config-ref="Orders_DB" table="CONFIRMED_ORDERS"/>
  <ee:transform doc:name="Order to JSON"/>
  [[var|]]
  [[put|]]
  <azure-service-bus-messaging:send-message config-ref="Service_Bus"
      destinationName="fulfilment">
    <azure-service-bus-messaging:body>#[[[body|payload]]]</azure-service-bus-messaging:body>
  </azure-service-bus-messaging:send-message>
</flow>`,
        pass: {
          var: `<set-variable variableName="claimPath" value="#['claims/' ++ payload.orderId ++ '.json']"/>`,
          put: '<http:request method="PUT" config-ref="Claims_Storage" path="#[vars.claimPath]"/>',
          body: 'output application/json --- { orderId: vars.orderId, claim: vars.claimPath }',
        },
        fields: {
          var: { accept: (v) => /^<set-variable\s+(?=[^>]*variableName=["']claimPath["'])(?=[^>]*value="#\['claims\/'\s*\+\+\s*payload\.orderId\s*\+\+\s*'\.json'\]")[^>]*\/>$/.test(v), note: 'The flow does not build a path for the stored order yet. Set claimPath to claims/ plus the order id plus .json.' },
          put: { accept: (v) => /^<http:request\s+(?=[^>]*\bmethod=["']PUT["'])(?=[^>]*\bconfig-ref=["']Claims_Storage["'])(?=[^>]*\bpath=["']#\[vars\.claimPath\]["'])[^>]*\/>$/i.test(v), note: 'The order is never saved to storage. Add a PUT request to Claims_Storage with the claim path.' },
          body: { accept: (v) => /^output\s+application\/json\s*---\s*\{(?=[^}]*\borderId\s*:\s*vars\.orderId)(?=[^}]*\bclaim\s*:\s*vars\.claimPath)(?![^}]*payload)[^{}]*\}$/.test(v), note: 'The body must be small: only the order id and the claim path. It must not hold the order itself.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'fulfilment-publishFlow: order PW-71180, 2,000 lines, 312450 bytes, send started'],
          ['ERROR', 'fulfilment-publishFlow: MessageSizeExceededException, order PW-71180, the body still holds the whole order'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Send the 64 wholesale orders to the warehouse as a file and key them in by hand tonight', ok: true, note: 'The 64 orders reach the warehouse. The next wholesale order over 256 KB fails on the send again.', log: [['INFO', 'Brightmart: 64 wholesale orders sent to the warehouse as a file'], ['INFO', 'warehouse-manual: orders being keyed in']] },
        { label: 'Restart fulfilment-sb-publisher', ok: false, note: 'The size limit is a rule of the Standard tier. The same 312450 byte message is refused after the restart.' },
        { label: 'Raise maxSizeInMegabytes on the queue', ok: false, note: 'That setting is the total size of the queue, not the size of one message.' },
      ],
      relapse: 8,
      back: [['ERROR', 'fulfilment-publishFlow: MessageSizeExceededException, order PW-{n}, limit 262144'], ['WARN', 'Wholesale orders are refused again.']],
    },
    permanent: {
      file: 'src/main/mule/fulfilment-publish.xml',
      where: 'Anypoint Studio: the flow fulfilment-publishFlow, before the send',
      lang: 'xml',
      before: `<flow name="fulfilment-publishFlow">
  <db:listener config-ref="Orders_DB" table="CONFIRMED_ORDERS"/>
  <ee:transform doc:name="Order to JSON"/>
  <azure-service-bus-messaging:send-message config-ref="Service_Bus"
      destinationName="fulfilment">
    <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
  </azure-service-bus-messaging:send-message>
</flow>`,
      options: [
        {
          label: 'Store the order in a blob container and send a small message with its reference',
          ok: true,
          note: 'This is the claim check pattern. The order body goes to storage, where size is not a problem, and the queue carries only the order id and the blob path (about 600 bytes). The consumer reads the blob by that path. It works on any tier and for any order size.',
          after: `<flow name="fulfilment-publishFlow">
  <db:listener config-ref="Orders_DB" table="CONFIRMED_ORDERS"/>
  <ee:transform doc:name="Order to JSON"/>
  <set-variable variableName="claimPath" value="#['claims/' ++ payload.orderId ++ '.json']"/>
  <http:request method="PUT" config-ref="Claims_Storage" path="#[vars.claimPath]"/>
  <azure-service-bus-messaging:send-message config-ref="Service_Bus"
      destinationName="fulfilment">
    <azure-service-bus-messaging:body>#[output application/json --- { orderId: vars.orderId, claim: vars.claimPath }]</azure-service-bus-messaging:body>
  </azure-service-bus-messaging:send-message>
</flow>`,
        },
        {
          label: 'Compress the body with gzip before the send',
          ok: false,
          note: 'Compression may bring some orders under 256 KB, but not all, and the limit comes back when orders grow or a product list is added. The design still depends on the size.',
          after: `<flow name="fulfilment-publishFlow">
  <db:listener config-ref="Orders_DB" table="CONFIRMED_ORDERS"/>
  <ee:transform doc:name="Order to gzip JSON"/>
  <azure-service-bus-messaging:send-message config-ref="Service_Bus"
      destinationName="fulfilment">
    <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
  </azure-service-bus-messaging:send-message>
</flow>`,
        },
        {
          label: 'Retry the send with until-successful',
          ok: false,
          note: 'The same message is the same size on every try. It fails 5 times in a row and the order is still not sent.',
          after: `<flow name="fulfilment-publishFlow">
  <db:listener config-ref="Orders_DB" table="CONFIRMED_ORDERS"/>
  <ee:transform doc:name="Order to JSON"/>
  <until-successful maxRetries="5" millisBetweenRetries="5000">
    <azure-service-bus-messaging:send-message config-ref="Service_Bus"
        destinationName="fulfilment">
      <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
    </azure-service-bus-messaging:send-message>
  </until-successful>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'fulfilment-publishFlow: order PW-{n}, 2,000 lines, 312450 bytes, stored at claims/PW-{n}.json'],
      ['INFO', 'fulfilment-publishFlow: order PW-{n} sent, 612 bytes'],
      ['INFO', 'fulfilment-consumer: order PW-{n} read from the claim and sent to the warehouse'],
    ],
    second: {
      title: 'Claims are deleted before late messages are read',
      symptom: 'Large orders reach the warehouse. Orders that sat in the dead letter queue for 5 weeks fail on resubmit because the order body is gone.',
      error: 'HTTP:NOT_FOUND BlobNotFound for claims/PW-71240.json',
      log: [
        ['INFO', 'fulfilment-consumer: order PW-{n} resubmitted from the dead letter queue, claim claims/PW-{n}.json'],
        ['ERROR', 'fulfilment-consumer: HTTP:NOT_FOUND BlobNotFound for claims/PW-{n}.json'],
        ['DEBUG', 'Claims_Storage: lifecycle rule delete-claims removed 11,200 blobs older than 30 days'],
        ['WARN', 'fulfilment-consumer: 38 orders older than 30 days have no claim, newer orders read fine'],
      ],
      causes: [
        { label: 'The consumer reads the wrong container path for resubmitted orders.', ok: false },
        { label: 'The storage SAS token of the consumer has expired.', ok: false },
        { label: 'The publisher did not store the body for these orders.', ok: false },
        { label: 'The lifecycle rule deletes claims after 30 days, while a dead lettered order can wait longer for review.', ok: true },
      ],
      fixWhere: 'infra/storage.bicep: the lifecycle management rule delete-claims on the claims container',
      fix: [
        { label: 'Put the full order in the message again for orders over 200 KB', ok: false, note: 'A Standard tier message is limited to 256 KB, so the large orders fail on the send again.', log: [['INFO', 'fulfilment-publishFlow: body inline above 200 KB']] },
        { label: 'Ask support to review dead letters within 30 days', ok: false, note: 'It is a rule for people, not a limit in the system, and the first late review breaks it again.', log: [['INFO', 'Support runbook: dead letters reviewed within 30 days']] },
        { label: 'Move the claims to the Archive access tier', ok: false, note: 'An archived blob cannot be read until it is rehydrated, which takes hours, so the resubmit still fails.', log: [['INFO', 'Claims_Storage: tier Archive after 7 days']] },
        { label: 'Delete claims after 60 days, longer than the 14 day time to live plus the 45 day review limit', ok: true, note: 'The claim lives as long as any message that points to it can still be resubmitted. The storage cost of 60 days of claims is small.', log: [['INFO', 'Claims_Storage: lifecycle rule delete-claims after 60 days']] },
      ],
      deployed: [['INFO', 'fulfilment-consumer: order PW-{n} resubmitted after 41 days, claim read and sent to the warehouse']],
      lesson: 'A claim check moves the body out of the message, so the claim must live as long as the message can. It only showed weeks later, when the first late resubmit arrived. Match the retention of the body to the longest life of the message.',
    },
    cause: 'A Standard tier namespace refuses any message over 256 KB. The flow put the whole order in the message body, so orders of 2,000 lines were too big and failed on every send, retried or not.',
    runbook: {
      quick: 'Move the refused orders to the target by another route and key them in.',
      permanent: 'Use the claim check pattern: store large bodies in blob storage and send the reference. The consumer reads the body by its reference. Keep the message small whatever the tier.',
      where: ['src/main/mule/fulfilment-publish.xml: store the body, then send orderId and claim', 'The consumer flow: read the blob by the claim before it processes the order'],
      prevent: ['Alert on message size above 200 KB', 'Add a storage lifecycle rule that deletes claims after 30 days'],
    },
  },

  {
    id: 'servicebus-ttl-expired-lost',
    title: 'Messages expire during a stop and are lost',
    severity: 'P1',
    error: 'No error: 830 messages expired in queue returns after 1 hour and were deleted',
    symptom: 'After a night when the consumer was stopped, 830 return requests never arrived. The queue is empty and the dead letter queue is empty too.',
    story:
      'Brightmart sends return requests to the queue returns. The queue was created with a message time to live of 1 hour, so stale messages do not pile up. Last night a deploy left returns-sb-consumer stopped for 5 hours. Every message older than 1 hour expired. Dead lettering on expiration was off, so Service Bus deleted them with no trace and 830 refunds were never started.',
    app: 'returns-sb-consumer',
    flow: {
      name: 'returnsFlow',
      steps: [
        ['src', 'Azure Service Bus Message Listener', 'queue returns'],
        ['map', 'Transform Message', 'return to refund'],
        ['refund', 'HTTP Request', 'POST /payments/refunds'],
      ],
      handler: ['On Error Propagate', 'ANY: abandon'],
    },
    failAt: 'src',
    metrics: [
      { id: 'lost', label: 'Return requests lost', start: 830, broken: 3, patched: -60, fixed: -60 },
      { id: 'refunds', label: 'Customers waiting for a refund', start: 830, broken: 3, patched: -60, fixed: -60 },
    ],
    logs: {
      start: [['WARN', 'returnsFlow: queue returns is empty after the restart, 830 messages missing']],
      broken: [
        ['INFO', 'returnsFlow: consumer stopped, messages waiting in returns'],
        ['WARN', 'Service Bus: message RT-{n} older than PT1H removed from returns'],
      ],
      patched: [['INFO', 'returns-replay: return RT-{n} read from the shop table and sent again']],
      fixed: [['INFO', 'returnsFlow: return RT-{n} refunded and completed']],
    },
    evidence: [
      { title: 'Azure portal: queue returns', text: 'Active messages: 0\nDead-lettered messages: 0\nMessage time to live: 1 hour\nDead lettering on message expiration: Disabled' },
      { title: 'infra/servicebus.bicep (returns)', text: 'defaultMessageTimeToLive: \'PT1H\'\ndeadLetteringOnMessageExpiration: false' },
    ],
    guide: {
      plain: {
        happened: '830 return requests never arrived. The queue is empty and so is the dead letter queue.',
        why: 'The queue keeps a message for only 1 hour and then deletes it. The consumer was stopped for 5 hours, and the option to keep expired messages was off, so nothing was kept.',
        goal: 'Find the two settings that deleted the messages, then change the file so messages live for days and any that still expire go to the dead letter queue.',
      },
      terms: [
        ['Time to live', 'How long a message may wait in the queue before it expires. Here it is 1 hour.'],
        ['Expire', 'A message runs out of time to live. Service Bus then deletes it or moves it, depending on a setting.'],
        ['Dead lettering on expiration', 'A queue setting. When it is on, an expired message goes to the dead letter queue instead of being deleted.'],
        ['Dead letter queue', 'A side queue that keeps messages that could not be delivered, so a person can read and resend them.'],
        ['Duration format', 'A way to write a time: PT1H is 1 hour and P14D is 14 days.'],
      ],
      tools: [
        { id: 'queue', title: 'Azure portal: queue returns, overview', relevant: true, text: 'Queue returns\nMessage time to live                  1 hour\nDead lettering on message expiration  Disabled\nActive messages 0   Dead-letter messages 0', says: 'Messages live for 1 hour and are deleted without a trace when they expire. The dead letter queue is empty because that option is off.' },
        { id: 'deploy', title: 'Runtime Manager: deploy history of returns-sb-consumer', relevant: true, text: 'Yesterday 21:35   deploy started, app stopped\nYesterday 21:41   deploy failed, app stays stopped\nToday 02:35       app started again by hand', says: 'The consumer was stopped for about 5 hours, which is far longer than the 1 hour life of the messages.' },
        { id: 'bicep', title: 'infra/servicebus.bicep: the returns queue', relevant: true, text: 'defaultMessageTimeToLive              PT1H\ndeadLetteringOnMessageExpiration      false', says: 'The template confirms both settings, so a redeploy of the queue keeps them.' },
        { id: 'refund', title: 'Refund API: /payments/refunds', relevant: false, text: 'Status up\nRequests last night 0\nErrors 0', says: 'The refund API is healthy and got no requests. The returns never reached it.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy returns-app   Rights: Listen, Send\nAuthorization failures today 0', says: 'The app can read and send. This is not an access problem.' },
        { id: 'net', title: 'Network: link to the namespace', relevant: false, text: 'Link state attached\nDisconnects in the last 24 hours 0\nLatency 12 ms', says: 'The connection is stable. The messages did not get lost on the way.' },
      ],
      edit: {
        hints: [
          'Two settings of the queue decide how long a message lives and what happens when its time runs out.',
          'The time to live must be longer than the longest stop you accept: days, not hours. And a message that still expires should be kept, not deleted.',
          'Set defaultMessageTimeToLive to P14D and deadLetteringOnMessageExpiration to true.',
        ],
        template: `resource returnsQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'returns'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: [[max|10]]
    defaultMessageTimeToLive: '[[ttl|PT1H]]'
    deadLetteringOnMessageExpiration: [[dl|false]]
  }
}`,
        pass: { ttl: 'P14D', dl: 'true' },
        fields: {
          ttl: { accept: (v) => /^P(?:[2-9]|[12]\d|30)D$/i.test(v.replace(/^['"]|['"]$/g, '')), note: 'The time to live is too short for a long stop, or it is not a valid time. Use days, for example P14D.' },
          dl: { accept: (v) => /^true$/i.test(v), note: 'Expired messages are still deleted with no trace. They should be moved to the dead letter queue.' },
          max: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 3 && Number(v) <= 100, note: 'Keep maxDeliveryCount between 3 and 100. It is not the cause here, so it should stay as it is.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'returns-sb-consumer stopped for 5 hours during a deploy, 830 messages waiting'],
          ['WARN', 'Service Bus: message RT-81245 older than the time to live removed from returns, nothing kept in the dead letter queue'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Read the return requests of last night from the shop table and send them to the queue again', ok: true, note: 'The 830 returns are sent again and the refunds start. The next long stop expires the new messages in the same way.', log: [['INFO', 'returns-replay: 830 return requests found in the shop table'], ['INFO', 'returns-replay: 830 messages sent to returns']] },
        { label: 'Look for the messages in the dead letter queue', ok: false, note: 'Dead lettering on expiration is off, so an expired message is deleted and not moved anywhere.' },
        { label: 'Restart returns-sb-consumer', ok: false, note: 'The consumer is running. The messages are not there to read because they expired.' },
      ],
      relapse: 10,
      back: [['WARN', 'Service Bus: message RT-{n} older than PT1H removed from returns'], ['WARN', 'Return requests expire during a stop again.']],
    },
    permanent: {
      file: 'infra/servicebus.bicep',
      where: 'The Bicep template of the Service Bus namespace: the returns queue',
      lang: 'bicep',
      before: `resource returnsQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'returns'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
    defaultMessageTimeToLive: 'PT1H'
    deadLetteringOnMessageExpiration: false
  }
}`,
      options: [
        {
          label: 'Set a time to live of 14 days and dead letter the messages that still expire',
          ok: true,
          note: 'A return request is a business record, so it must live longer than the longest stop you can think of. 14 days covers a long outage. With deadLetteringOnMessageExpiration on, a message that does expire goes to the dead letter queue where it can be read, so nothing disappears.',
          after: `resource returnsQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'returns'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
    defaultMessageTimeToLive: 'P14D'
    deadLetteringOnMessageExpiration: true
  }
}`,
        },
        {
          label: 'Raise the time to live to 14 days and keep dead lettering off',
          ok: false,
          note: 'This covers a long stop, but any message that still expires, for example after a longer outage, is deleted with no trace again.',
          after: `resource returnsQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'returns'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 10
    defaultMessageTimeToLive: 'P14D'
    deadLetteringOnMessageExpiration: false
  }
}`,
        },
        {
          label: 'Raise maxDeliveryCount to 100',
          ok: false,
          note: 'Delivery count only counts tries by a receiver. The messages expired before any receiver took them, so the count never moved.',
          after: `resource returnsQueue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: sbNamespace
  name: 'returns'
  properties: {
    lockDuration: 'PT1M'
    maxDeliveryCount: 100
    defaultMessageTimeToLive: 'PT1H'
    deadLetteringOnMessageExpiration: false
  }
}`,
        },
      ],
    },
    retest: [
      ['WARN', 'returns-sb-consumer stopped for 6 hours during a deploy, 410 messages waiting'],
      ['INFO', 'Service Bus: 410 messages kept in returns, time to live P14D'],
      ['INFO', 'returnsFlow: 410 returns refunded and completed after the restart'],
    ],
    second: {
      title: 'The backlog after a restart overloads the refund API',
      symptom: 'Nothing expires now. After a long stop the restart sends all 410 returns at once, and 60 of them are dead lettered after 429 errors from the refund API.',
      error: 'HTTP:TOO_MANY_REQUESTS from /payments/refunds, Retry-After 30',
      log: [
        ['INFO', 'returnsFlow: restarted, 410 messages waiting, 8 concurrent calls'],
        ['ERROR', 'returnsFlow: HTTP:TOO_MANY_REQUESTS from /payments/refunds, return RT-{n}, limit 100 per minute'],
        ['WARN', 'returnsFlow: return RT-{n} abandoned, deliveryCount 9'],
        ['WARN', 'Service Bus: 60 messages moved to returns/$DeadLetterQueue, MaxDeliveryCountExceeded'],
      ],
      causes: [
        { label: 'The time to live is too short again and the messages expire.', ok: false },
        { label: 'The refund API is down, so every refund fails.', ok: false },
        { label: 'The listener drains the backlog at full speed, passes the 100 per minute limit, and each abandoned message comes back at once until its delivery count is 10.', ok: true },
        { label: 'The lock of the queue is too short for the refund call.', ok: false },
      ],
      fixWhere: 'The Message Listener of returnsFlow in returns-sb.xml: maxConcurrentCalls',
      fix: [
        { label: 'Raise maxDeliveryCount to 100', ok: false, note: 'The flow still calls the API far above its limit, so more messages fail on the way. The dead letters only come later.', log: [['INFO', 'returns queue: maxDeliveryCount 100']] },
        { label: 'Wrap the refund call in until-successful with 5 retries, 1 second apart', ok: false, note: 'Each retry is one more call, so the flow goes further over the limit.', log: [['INFO', 'returnsFlow: refund call retried 5 times']] },
        { label: 'Restart returns-sb-consumer when the first 429 appears', ok: false, note: 'The restart opens all the locks again and the same burst follows.', log: [['INFO', 'Runtime Manager: returns-sb-consumer restarted']] },
        { label: 'Set maxConcurrentCalls to 1, so the calls run one after another at about 70 per minute', ok: true, note: 'One call takes about 850 ms, so the flow stays under the 100 per minute limit by itself. The backlog of 410 takes 6 minutes and nothing is dead lettered.', log: [['INFO', 'returns-sb.xml: maxConcurrentCalls 1']] },
      ],
      deployed: [['INFO', 'returnsFlow: restarted, 410 messages waiting, 1 concurrent call'], ['INFO', 'returnsFlow: 410 returns refunded in 6 minutes, 0 above deliveryCount 1']],
      lesson: 'A long queue is also a burst for the system behind it. The first fix keeps the messages, so after a stop they all arrive together. Set the speed of the listener from the limit of the target.',
    },
    cause: 'Messages have a time to live. When one runs out, Service Bus either deletes it or, if dead lettering on expiration is on, moves it to the dead letter queue. The queue had a 1 hour time to live and dead lettering off, so a 5 hour stop deleted 830 return requests.',
    runbook: {
      quick: 'Rebuild the lost messages from the source system and send them to the queue again.',
      permanent: 'Set the time to live of a business queue above the longest stop you accept (days, not hours) and turn on deadLetteringOnMessageExpiration so an expired message can be read and resent.',
      where: ['infra/servicebus.bicep: defaultMessageTimeToLive and deadLetteringOnMessageExpiration of the returns queue'],
      prevent: ['Alert when the oldest message in a queue is older than half its time to live', 'Use a short time to live only for data that is useless after that time'],
    },
  },

  {
    id: 'servicebus-dlq-resubmit-loop',
    title: 'The dead letter flow sends a bad order back for ever',
    severity: 'P2',
    error: 'HTTP:BAD_REQUEST unknown product code GX-4410 (order PW-61022, resubmit 41)',
    symptom: 'The same 38 orders fail, are dead lettered, and are sent back to the queue again and again. The ERP error log grows by thousands of lines a day.',
    story:
      'Brightmart added a flow orders-dlqFlow that reads orders/$DeadLetterQueue and sends each message back to the queue orders, so a failed order gets another chance. It works for short ERP outages. Last week 38 orders with a product code that does not exist in the ERP were dead lettered. The flow sent them back, each failed 10 times, was dead lettered, and was sent back again. Some orders are now at resubmit 40.',
    app: 'orders-sb-consumer',
    flow: {
      name: 'orders-dlqFlow',
      steps: [
        ['src', 'Azure Service Bus Message Listener', 'orders/$DeadLetterQueue'],
        ['resend', 'Azure Service Bus Send', 'queue orders, same body'],
        ['done', 'Azure Service Bus Complete', 'dead letter message'],
      ],
      handler: ['On Error Propagate', 'ANY: abandon'],
      after: [
        ['src', 'Azure Service Bus Message Listener', 'orders/$DeadLetterQueue'],
        ['check', 'Choice', 'resubmitCount below 3'],
        ['resend', 'Azure Service Bus Send', 'queue orders, resubmitCount plus 1'],
        ['park', 'Database Insert', 'PARKED_ORDERS and a ticket, when the count is 3'],
        ['done', 'Azure Service Bus Complete', 'dead letter message'],
      ],
    },
    failAt: 'resend',
    metrics: [
      { id: 'loops', label: 'Orders stuck in the resubmit loop', start: 38, broken: 0, patched: -38, fixed: -38 },
      { id: 'errors', label: 'ERP errors per hour from these orders', start: 1500, broken: 40, patched: -300, fixed: -300 },
      { id: 'parked', label: 'Orders parked for support', start: 0, broken: 0, patched: 0, fixed: 0, retest: 1 },
    ],
    logs: {
      start: [['WARN', 'orders-dlqFlow: order PW-{n} sent back to orders, resubmit 41']],
      broken: [
        ['WARN', 'orders-sbFlow: HTTP:BAD_REQUEST unknown product code GX-{n}, deliveryCount 10, moved to the dead letter queue'],
        ['WARN', 'orders-dlqFlow: order PW-{n} sent back to orders, resubmit 42'],
      ],
      patched: [['INFO', 'ops: orders-dlqFlow stopped, 38 orders moved to PARKED_ORDERS']],
      fixed: [['INFO', 'orders-dlqFlow: order PW-{n} resubmitted once and created']],
    },
    evidence: [
      { title: 'Dead letter message of order PW-61022', text: 'DeadLetterReason: MaxDeliveryCountExceeded\napplicationProperties.resubmitCount: (not set)\nenqueued 6 days ago, resubmitted 41 times' },
      { title: 'ERP error log, last 24 hours', text: 'HTTP 400 unknown product code GX-4410: 34,100 lines\nHTTP 400 any other reason: 120 lines' },
    ],
    guide: {
      plain: {
        happened: 'The same 38 orders fail again and again. The ERP error log grows by thousands of lines every day.',
        why: 'A bad order fails 10 times and goes to the dead letter queue. The flow sends it back to the main queue and it fails 10 times again. Nothing counts the rounds or stops them.',
        goal: 'Find why the loop never ends, then change the flow file so an order is sent back at most 3 times and is then parked with a ticket.',
      },
      terms: [
        ['Dead letter queue', 'A side queue where Service Bus puts a message that keeps failing.'],
        ['Resubmit', 'Sending a dead letter back to the main queue to try again.'],
        ['Application property', 'An extra named value attached to a message, such as a counter. It travels with the message.'],
        ['Parked', 'Saved in a table for a person to fix. It is neither lost nor tried again.'],
        ['Loop', 'The same steps repeated with no end, because nothing decides to stop.'],
      ],
      tools: [
        { id: 'dead', title: 'Service Bus Explorer: dead letter of order PW-61022', relevant: true, text: 'DeadLetterReason    MaxDeliveryCountExceeded\nresubmitCount       (not set)\nFirst enqueued      6 days ago\nSent back by orders-dlqFlow   41 times', says: 'This order was sent back 41 times, and nothing on the message counts the rounds.' },
        { id: 'erp', title: 'ERP error log, last 24 hours', relevant: true, text: 'HTTP 400 unknown product code GX-4410    34,100 lines\nHTTP 400 any other reason                   120 lines', says: 'Almost every error comes from one product code that does not exist. The order itself is bad, so every try fails.' },
        { id: 'flow', title: 'orders-dlq.xml: the flow orders-dlqFlow', relevant: true, text: 'message-listener   orders/$DeadLetterQueue\nsend-message       queue orders (always)\ncomplete-message\n(no choice, no counter, no park step)', says: 'The flow sends every dead letter back and never decides to stop.' },
        { id: 'queue', title: 'Queue orders: properties', relevant: false, text: 'Max delivery count 10\nLock duration 1 minute\nActive messages 22', says: 'The queue behaves as set: 10 tries and then the dead letter queue. That is normal.' },
        { id: 'worker', title: 'Runtime Manager: orders-sb-consumer', relevant: false, text: 'Status Running\nCPU 9%   Memory 44%\nRestarts today 0', says: 'The worker is healthy. This is not a size problem.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy orders-app   Rights: Listen, Send\nAuthorization failures today 0', says: 'The app can read and send. This is not an access problem.' },
      ],
      edit: {
        hints: [
          'Look at the dead letter message: nothing on it says how often it was sent back. Without a counter the flow cannot stop.',
          'Read a counter from the message and send the order back only while it is below 3, adding 1 each time. At 3, insert the order into PARKED_ORDERS and open a ticket.',
          'Fill the boxes from top to bottom: tries, the choice with its when, the properties line, then the three boxes of the park branch. In XML the less than sign is written &lt;.',
        ],
        template: `<flow name="orders-dlqFlow">
  <azure-service-bus-messaging:message-listener config-ref="Service_Bus"
      ackMode="MANUAL" destinationName="orders/$DeadLetterQueue"/>
  [[tries|]]
  [[when|]]
  <azure-service-bus-messaging:send-message config-ref="Service_Bus"
      destinationName="orders">
    <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
    [[props|]]
  </azure-service-bus-messaging:send-message>
  [[park1|]]
  [[park2|]]
  [[park3|]]
  <azure-service-bus-messaging:complete-message config-ref="Service_Bus"
      lockToken="#[attributes.lockToken]"/>
</flow>`,
        pass: {
          tries: '<set-variable variableName="tries" value="#[(attributes.applicationProperties.resubmitCount default 0) as Number]"/>',
          when: '<choice> <when expression="#[vars.tries &lt; 3]">',
          props: '<azure-service-bus-messaging:properties>#[{ resubmitCount: vars.tries + 1 }]</azure-service-bus-messaging:properties>',
          park1: '</when> <otherwise> <db:insert config-ref="Ops_DB"> <db:sql>INSERT INTO PARKED_ORDERS (order_id, reason, body) VALUES (:id, :reason, :body)</db:sql>',
          park2: '<db:input-parameters>#[{ id: payload.orderId, reason: attributes.deadLetterReason, body: write(payload, \'application/json\') }]</db:input-parameters> </db:insert>',
          park3: '<flow-ref name="open-support-ticket"/> </otherwise> </choice>',
        },
        fields: {
          tries: { accept: (v) => /^<set-variable\s+(?=[^>]*variableName=["']tries["'])(?=[^>]*value="#\[\(?attributes\.applicationProperties\.resubmitCount\s+default\s+0\)?\s+as\s+Number\]")[^>]*\/>$/.test(v), note: 'The flow does not read the counter from the message yet. Read resubmitCount, with 0 as the default, into the variable tries.' },
          when: { accept: (v) => /^<choice>\s*<when\s+expression="#\[vars\.tries\s*(?:&lt;\s*[2-5]|&lt;=\s*[1-4])\]">$/.test(v), note: 'The choice must send the order back only below the limit. Use vars.tries &lt; 3, with &lt; for the less than sign.' },
          props: { accept: (v) => /^<azure-service-bus-messaging:properties>\s*#\[\{\s*resubmitCount\s*:\s*vars\.tries\s*\+\s*1\s*\}\]\s*<\/azure-service-bus-messaging:properties>$/.test(v), note: 'The resent message must carry the counter plus 1, or the count never grows and the loop stays.' },
          park1: { accept: (v) => /^<\/when>\s*<otherwise>\s*<db:insert\s+config-ref=["']Ops_DB["']\s*>\s*<db:sql>\s*INSERT\s+INTO\s+PARKED_ORDERS\s*\(\s*order_id\s*,\s*reason\s*,\s*body\s*\)\s*VALUES\s*\(\s*:id\s*,\s*:reason\s*,\s*:body\s*\)\s*<\/db:sql>$/i.test(v), note: 'At the limit the order must be inserted into PARKED_ORDERS in an otherwise branch, in place of being sent back.' },
          park2: { accept: (v) => /^<db:input-parameters>\s*#\[\{(?=[^}]*\bid\s*:\s*payload\.orderId)(?=[^}]*\breason\s*:\s*attributes\.deadLetterReason)(?=[^}]*\bbody\s*:\s*write\()[^}]*\}\]\s*<\/db:input-parameters>\s*<\/db:insert>$/.test(v), note: 'The insert needs the id, the dead letter reason and the body as parameters, and it must be closed.' },
          park3: { accept: (v) => /^<flow-ref\s+name=["']open-support-ticket["']\s*\/>\s*<\/otherwise>\s*<\/choice>$/.test(v), note: 'A parked order must open a ticket, or nobody learns about it. Call open-support-ticket and close the choice.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'orders-sbFlow: HTTP:BAD_REQUEST unknown product code GX-4410, order PW-61022 moved to the dead letter queue again'],
          ['WARN', 'orders-dlqFlow: order PW-61022 sent back to orders, resubmit 43, nothing stops the loop yet'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Stop orders-dlqFlow and move the 38 orders to the parked table by hand', ok: true, note: 'The loop stops and the ERP log goes quiet. Nothing resubmits dead letters while the flow is stopped, so the next bad order stays in the dead letter queue unseen, and a restart brings the loop back.', log: [['INFO', 'orders-dlqFlow stopped'], ['INFO', 'ops: 38 orders moved to PARKED_ORDERS']] },
        { label: 'Purge the dead letter queue', ok: false, note: 'The 38 orders are deleted with it, and the good orders waiting for a resubmit as well. The flow itself is unchanged.' },
        { label: 'Raise maxDeliveryCount on orders to 20', ok: false, note: 'Each cycle now takes longer and writes more errors, but the order is dead lettered and resubmitted in the same way.' },
      ],
      relapse: 10,
      back: [['INFO', 'orders-dlqFlow started again after a deploy'], ['WARN', 'orders-dlqFlow: order PW-{n} sent back to orders, resubmit 1'], ['WARN', 'The dead letter flow loops on a bad order again.']],
    },
    permanent: {
      file: 'src/main/mule/orders-dlq.xml',
      where: 'Anypoint Studio: the flow orders-dlqFlow, the step that sends a dead letter back',
      lang: 'xml',
      before: `<flow name="orders-dlqFlow">
  <azure-service-bus-messaging:message-listener config-ref="Service_Bus"
      ackMode="MANUAL" destinationName="orders/$DeadLetterQueue"/>
  <azure-service-bus-messaging:send-message config-ref="Service_Bus"
      destinationName="orders">
    <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
  </azure-service-bus-messaging:send-message>
  <azure-service-bus-messaging:complete-message config-ref="Service_Bus"
      lockToken="#[attributes.lockToken]"/>
</flow>`,
      options: [
        {
          label: 'Count the resubmits in a message property and park the order after 3',
          ok: true,
          note: 'Each resubmit adds 1 to resubmitCount. After 3 the flow stops sending the order back, parks it with its reason, and opens a ticket. A short ERP outage is still covered by the first resubmits, and a bad order cannot loop.',
          after: `<flow name="orders-dlqFlow">
  <azure-service-bus-messaging:message-listener config-ref="Service_Bus"
      ackMode="MANUAL" destinationName="orders/$DeadLetterQueue"/>
  <set-variable variableName="tries" value="#[(attributes.applicationProperties.resubmitCount default 0) as Number]"/>
  <choice>
    <when expression="#[vars.tries &lt; 3]">
      <azure-service-bus-messaging:send-message config-ref="Service_Bus"
          destinationName="orders">
        <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
        <azure-service-bus-messaging:properties>#[{ resubmitCount: vars.tries + 1 }]</azure-service-bus-messaging:properties>
      </azure-service-bus-messaging:send-message>
    </when>
    <otherwise>
      <db:insert config-ref="Ops_DB">
        <db:sql>INSERT INTO PARKED_ORDERS (order_id, reason, body) VALUES (:id, :reason, :body)</db:sql>
        <db:input-parameters>#[{ id: payload.orderId, reason: attributes.deadLetterReason, body: write(payload, 'application/json') }]</db:input-parameters>
      </db:insert>
      <flow-ref name="open-support-ticket"/>
    </otherwise>
  </choice>
  <azure-service-bus-messaging:complete-message config-ref="Service_Bus"
      lockToken="#[attributes.lockToken]"/>
</flow>`,
        },
        {
          label: 'Wait 10 minutes before each resubmit',
          ok: false,
          note: 'The loop is slower, so the ERP log is quieter, but a bad order is still sent back for ever and never reaches a person.',
          after: `<flow name="orders-dlqFlow">
  <azure-service-bus-messaging:message-listener config-ref="Service_Bus"
      ackMode="MANUAL" destinationName="orders/$DeadLetterQueue"/>
  <until-successful maxRetries="1" millisBetweenRetries="600000">
    <azure-service-bus-messaging:send-message config-ref="Service_Bus"
        destinationName="orders">
      <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
    </azure-service-bus-messaging:send-message>
  </until-successful>
  <azure-service-bus-messaging:complete-message config-ref="Service_Bus"
      lockToken="#[attributes.lockToken]"/>
</flow>`,
        },
        {
          label: 'Complete the dead letter message without sending it back when the reason is a bad request',
          ok: false,
          note: 'The loop stops, but the order is deleted with no copy and no ticket. The customer never gets the order and nobody knows.',
          after: `<flow name="orders-dlqFlow">
  <azure-service-bus-messaging:message-listener config-ref="Service_Bus"
      ackMode="MANUAL" destinationName="orders/$DeadLetterQueue"/>
  <choice>
    <when expression="#[attributes.deadLetterReason contains 'BAD_REQUEST']">
      <logger level="WARN" message="#['Dropped ' ++ payload.orderId]"/>
    </when>
    <otherwise>
      <azure-service-bus-messaging:send-message config-ref="Service_Bus"
          destinationName="orders">
        <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
      </azure-service-bus-messaging:send-message>
    </otherwise>
  </choice>
  <azure-service-bus-messaging:complete-message config-ref="Service_Bus"
      lockToken="#[attributes.lockToken]"/>
</flow>`,
        },
      ],
    },
    retest: [
      ['WARN', 'orders-sbFlow: HTTP:BAD_REQUEST unknown product code GX-{n}, order PW-{n} moved to the dead letter queue again'],
      ['INFO', 'orders-dlqFlow: order PW-{n} at resubmit 3, not sent back'],
      ['INFO', 'orders-dlqFlow: order PW-{n} parked, ticket INC-{n} opened for integration-support'],
    ],
    second: {
      title: 'A short ERP outage parks good orders within minutes',
      symptom: 'Bad orders are parked after 3 resubmits. But a 12 minute ERP outage this morning parked 2,300 good orders, because all 3 resubmits ran within 4 minutes.',
      error: 'No error: orders with a valid body parked at resubmit 3, reason MaxDeliveryCountExceeded, 4 minutes after the first failure',
      log: [
        ['ERROR', 'orders-sbFlow: HTTP:CONNECTIVITY ERP not reachable, order PW-{n}, deliveryCount 10'],
        ['INFO', 'orders-dlqFlow: order PW-{n} sent back to orders, resubmit 1, at once'],
        ['WARN', 'orders-dlqFlow: order PW-{n} at resubmit 3, 4 min after the first failure, parked'],
        ['INFO', 'ERP: reachable again after 12 minutes'],
      ],
      causes: [
        { label: 'Each resubmit goes back at once, so all 3 chances are used up inside the outage.', ok: true },
        { label: 'The ERP rejects the valid orders after the outage.', ok: false },
        { label: 'The count is not read, so the orders are parked after the first resubmit.', ok: false },
        { label: 'The ticket step parks the orders before the third resubmit.', ok: false },
      ],
      fixWhere: 'src/main/mule/orders-dlq.xml: the send in orders-dlqFlow, its scheduledEnqueueTime property',
      fix: [
        { label: 'Raise the resubmit limit from 3 to 50', ok: false, note: 'Bad orders now loop 50 times before they are parked, and a longer outage still runs out.', log: [['INFO', 'orders-dlqFlow: resubmit limit 50']] },
        { label: 'Send each resubmit with a scheduled enqueue time, 10 minutes after the first failure and 30 minutes after the second', ok: true, note: 'The 3 chances are spread over 40 minutes, which covers a short outage. A bad order is still parked after 3 and never loops.', log: [['INFO', 'orders-dlqFlow: resubmit 1 at +10 min, resubmit 2 at +30 min']] },
        { label: 'Park the order at once on HTTP:CONNECTIVITY and resubmit it by hand', ok: false, note: 'Every outage then needs a person to resubmit thousands of good orders.', log: [['INFO', 'orders-dlqFlow: connectivity errors parked']] },
        { label: 'Raise maxDeliveryCount on orders to 50', ok: false, note: 'The 50 tries run in seconds while the ERP is down, so the order is dead lettered as fast as before.', log: [['INFO', 'orders queue: maxDeliveryCount 50']] },
      ],
      deployed: [['INFO', 'orders-dlqFlow: order PW-{n} resubmit 1 scheduled in 10 minutes'], ['INFO', 'orders-dlqFlow: ERP back, order PW-{n} created at resubmit 1']],
      lesson: 'A resubmit limit counts tries, not time. It only showed once an outage was shorter than the tries needed. Spread retries over time, with a growing wait.',
    },
    cause: 'A flow that returns every dead letter to the main queue has no end for an order that can never succeed. The message goes through 10 tries, the dead letter queue and a resubmit, over and over, and nothing counts the cycles or hands the order to a person.',
    runbook: {
      quick: 'Stop the resubmit flow and move the looping orders to a parked table.',
      permanent: 'Put a resubmit count on the message (an application property), resend only below a limit such as 3, then park the order with its reason and open a ticket.',
      where: ['src/main/mule/orders-dlq.xml: the resubmitCount check, the send and the park step'],
      prevent: ['Alert on a resubmit count above 3', 'Never resubmit automatically a failure that is caused by the data of the message']
    },
  },

  {
    id: 'servicebus-listener-stays-down',
    title: 'The listener stops after a network drop and never comes back',
    severity: 'P1',
    error: 'com.azure.core.amqp.exception.AmqpException: The link \'G4:88213:orders-sb\' is force detached. Code: publisher(link88213). Details: AmqpMessagePublisher.IdleTimerExpired: Idle timeout: 00:10:00.',
    symptom: 'The app shows as running and the logs are quiet, but no order is read. The queue grows all night.',
    story:
      'Brightmart sends orders to the queue orders. orders-sb-consumer reads them with a Message Listener. At 02:10 a firewall dropped idle connections to the namespace and the AMQP link was detached. The connector logged one error and never opened a new link, because the connection has no reconnection strategy. The worker stayed green in Runtime Manager while 4,200 orders waited until the morning.',
    app: 'orders-sb-consumer',
    flow: {
      name: 'orders-sbFlow',
      steps: [
        ['src', 'Azure Service Bus Message Listener', 'queue orders, no reconnection strategy'],
        ['map', 'Transform Message', 'order to ERP'],
        ['erp', 'HTTP Request', 'POST /erp/orders'],
      ],
      handler: ['On Error Propagate', 'ANY: abandon'],
    },
    failAt: 'src',
    metrics: [
      { id: 'backlog', label: 'Orders waiting in the queue', start: 4200, broken: 60, patched: -900, fixed: -900 },
      { id: 'age', label: 'Minutes since the last order was read', start: 380, broken: 1, patched: -80, fixed: -80 },
    ],
    logs: {
      start: [['ERROR', 'orders-sbFlow: AmqpException link force detached, IdleTimerExpired, no new link opened']],
      broken: [
        ['ERROR', 'orders-sbFlow: AmqpException link force detached, IdleTimerExpired'],
        ['WARN', 'orders-sbFlow: listener has received 0 messages for 30 minutes, queue orders has {n} active messages'],
      ],
      patched: [['INFO', 'orders-sbFlow: listener started, order PW-{n} created and completed']],
      fixed: [['INFO', 'orders-sbFlow: order PW-{n} created and completed']],
    },
    evidence: [
      { title: 'Azure portal: queue orders, metrics', text: 'Active messages: 4,213 (growing since 02:10)\nIncoming messages: 61 per minute\nOutgoing messages: 0 per minute since 02:10' },
      { title: 'The connection in orders-sb.xml', text: '<azure-service-bus-messaging:connection\n    connectionString="${sb.connectionString}"/>\n<!-- no reconnection element -->' },
      { title: 'Runtime Manager', text: 'Application status: Running\nWorker CPU: 1%\nLast log line: 02:10:07' },
    ],
    guide: {
      plain: {
        happened: 'The app says it is running, but it reads no orders. 4,200 orders waited in the queue all night.',
        why: 'A firewall closed the idle connection to Service Bus at 02:10. The app logged one error and never opened a new connection, because the connection has no instruction to reconnect.',
        goal: 'Find the missing setting, then change the connection in the file so it reconnects by itself for as long as it takes.',
      },
      terms: [
        ['AMQP link', 'The open connection between the app and Service Bus that carries the messages.'],
        ['Idle timeout', 'A connection that carries nothing for a while is closed. Here the firewall closed it after 10 minutes.'],
        ['Firewall', 'A network guard between the app and Service Bus. It can cut connections that look unused.'],
        ['Reconnection strategy', 'A setting that tells a connector to try again after the connection drops.'],
        ['Reconnect forever', 'A strategy that never gives up and tries again at a fixed interval.'],
      ],
      tools: [
        { id: 'queue', title: 'Azure portal: queue orders, metrics', relevant: true, text: 'Active messages    4,213 and growing since 02:10\nIncoming           61 per minute\nOutgoing           0 per minute since 02:10', says: 'Orders keep arriving but nothing leaves the queue since 02:10. Nobody is reading.' },
        { id: 'rm', title: 'Runtime Manager: orders-sb-consumer', relevant: true, text: 'Status Running\nWorker CPU 1%\nLast log line 02:10:07 AmqpException link force detached\nRestarts today 0', says: 'The app looks green but has written nothing since 02:10. It is running and doing nothing.' },
        { id: 'xml', title: 'orders-sb.xml: the Service Bus connection', relevant: true, text: 'connection   connectionString ${sb.connectionString}\n(no reconnection element)', says: 'The connection has no reconnection strategy, so it never opens a new link after a drop.' },
        { id: 'erp', title: 'ERP: POST /erp/orders', relevant: false, text: 'Status up\nRequests since 02:10 0\nErrors 0', says: 'The ERP is healthy and gets no requests. The app calls it only after it reads an order.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy orders-app   Rights: Listen, Send\nAuthorization failures today 0', says: 'The key is valid and the rights are right. This is not an access problem.' },
        { id: 'dlq', title: 'Queue orders: dead letter queue', relevant: false, text: 'Dead-letter messages 0\nActive messages 4,213', says: 'No order failed. They are waiting, not rejected.' },
      ],
      edit: {
        hints: [
          'The app stays Running while the link is gone. Compare the connection in the file with what a connection needs after a drop.',
          'The Service Bus connection can hold a reconnection element. A strategy that never gives up also covers long outages.',
          'Close the connection tag with > in place of />, add reconnect-forever with frequency 5000 inside a reconnection element, then close the connection.',
        ],
        template: `<azure-service-bus-messaging:config name="Service_Bus">
  <azure-service-bus-messaging:connection
      connectionString="\${sb.connectionString}"[[end|/>]]
  [[strat|]]
  [[close|]]
</azure-service-bus-messaging:config>`,
        pass: {
          end: '>',
          strat: '<reconnection> <reconnect-forever frequency="5000"/> </reconnection>',
          close: '</azure-service-bus-messaging:connection>',
        },
        fields: {
          end: { accept: (v) => /^>$/.test(v), note: 'The connection tag is still closed at once, so there is no room for a reconnection strategy inside it.' },
          strat: { accept: (v) => { const m = /^<reconnection>\s*<reconnect-forever\s+frequency="(\d+)"\s*\/>\s*<\/reconnection>$/.exec(v); return Boolean(m) && Number(m[1]) >= 1000 && Number(m[1]) <= 60000 }, note: 'The connection needs a reconnect-forever strategy with a frequency between 1,000 and 60,000 milliseconds. A strategy with a count gives up.' },
          close: { accept: (v) => /^<\/azure-service-bus-messaging:connection>$/.test(v), note: 'The connection tag is not closed after the reconnection element.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['ERROR', 'orders-sbFlow: AmqpException link force detached, IdleTimerExpired'],
          ['WARN', 'orders-sbFlow: listener has received 0 messages for 30 minutes, no new link opened'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Restart orders-sb-consumer so the listener opens a new link', ok: true, note: 'The listener reads again and the backlog drains. The next dropped link detaches it in the same way.', log: [['INFO', 'Runtime Manager: orders-sb-consumer restarted'], ['INFO', 'orders-sbFlow: listener started, reading orders']] },
        { label: 'Purge the queue orders to clear the backlog', ok: false, note: 'The 4,200 orders are deleted and never reach the ERP. The listener is still detached.' },
        { label: 'Scale the worker to 2 vCores', ok: false, note: 'The worker is at 1 percent CPU. More power does not open a new link.' },
      ],
      relapse: 10,
      back: [['ERROR', 'orders-sbFlow: AmqpException link force detached, IdleTimerExpired'], ['WARN', 'The listener is detached again and nothing is read.']],
    },
    permanent: {
      file: 'src/main/mule/orders-sb.xml',
      where: 'Anypoint Studio: the Service Bus connection of orders-sb-consumer',
      lang: 'xml',
      before: `<azure-service-bus-messaging:config name="Service_Bus">
  <azure-service-bus-messaging:connection
      connectionString="\${sb.connectionString}"/>
</azure-service-bus-messaging:config>`,
      options: [
        {
          label: 'Add a reconnection strategy that reconnects for ever every 5 seconds',
          ok: true,
          note: 'When the link is detached the connector now tries again every 5 seconds until it works, and the listener starts reading again by itself. The retry never gives up, so a long outage is covered too.',
          after: `<azure-service-bus-messaging:config name="Service_Bus">
  <azure-service-bus-messaging:connection
      connectionString="\${sb.connectionString}">
    <reconnection>
      <reconnect-forever frequency="5000"/>
    </reconnection>
  </azure-service-bus-messaging:connection>
</azure-service-bus-messaging:config>`,
        },
        {
          label: 'Reconnect 3 times, 5 seconds apart',
          ok: false,
          note: 'A short blip is covered, but a firewall or namespace problem that lasts a minute uses up the 3 tries and the listener stays down again.',
          after: `<azure-service-bus-messaging:config name="Service_Bus">
  <azure-service-bus-messaging:connection
      connectionString="\${sb.connectionString}">
    <reconnection>
      <reconnect count="3" frequency="5000"/>
    </reconnection>
  </azure-service-bus-messaging:connection>
</azure-service-bus-messaging:config>`,
        },
        {
          label: 'Add a reconnection strategy to the ERP HTTP request configuration',
          ok: false,
          note: 'The ERP call was never the problem. The detached link belongs to the Service Bus connection, which still has no strategy.',
          after: `<http:request-config name="ERP_Request">
  <http:request-connection host="erp.example.com" port="443" protocol="HTTPS">
    <reconnection>
      <reconnect-forever frequency="5000"/>
    </reconnection>
  </http:request-connection>
</http:request-config>`,
        },
      ],
    },
    retest: [
      ['ERROR', 'orders-sbFlow: AmqpException link force detached, IdleTimerExpired'],
      ['INFO', 'orders-sbFlow: reconnecting to namespace, try 2, next try in 5 s'],
      ['INFO', 'orders-sbFlow: listener reconnected, order PW-{n} created and completed'],
    ],
    second: {
      title: 'Reconnect for ever hides a rotated key',
      symptom: 'The listener reconnects after drops. Last night the namespace key was rotated and the app tried every 5 seconds for 7 hours, green in Runtime Manager, while 5,100 orders waited.',
      error: 'com.azure.core.amqp.exception.AmqpException: Unauthorized access. Claim is not valid or has expired',
      log: [
        ['WARN', 'orders-sbFlow: reconnecting to namespace, try {n}, next try in 5 s'],
        ['ERROR', 'orders-sbFlow: AmqpException Unauthorized, the shared access key is no longer valid'],
        ['DEBUG', 'Key Vault: sb-connection-string rotated at 01:55, orders-sb-consumer still holds the old value'],
        ['WARN', 'Service Bus: queue orders has 5,100 active messages and 0 outgoing since 01:55'],
      ],
      causes: [
        { label: 'The firewall dropped the idle link again.', ok: false },
        { label: 'A reconnect every 5 seconds is too fast and the namespace throttles the app.', ok: false },
        { label: 'The connector has too few retries and gave up after the first minute.', ok: false },
        { label: 'The reconnect never gives up, so it repeats a call that can never work, and nothing alerts on a queue with messages and no readers.', ok: true },
      ],
      fixWhere: 'infra/monitoring.bicep: a metric alert rule for the orders queue',
      fix: [
        { label: 'Change reconnect-forever to reconnect with a count of 100', ok: false, note: 'After 100 tries the connector stops and the listener is down again, still with no message to anyone.', log: [['INFO', 'orders-sb.xml: reconnect count 100']] },
        { label: 'Restart orders-sb-consumer every night at 03:00', ok: false, note: 'It would read the new key only at the next restart, and a rotation at 04:00 still leaves 23 hours with no reader.', log: [['INFO', 'Runtime Manager: nightly restart 03:00']] },
        { label: 'Alert the on call group when the orders queue has more than 100 active messages and 0 outgoing messages for 10 minutes', ok: true, note: 'A real outage is now visible within 10 minutes whatever the reason, and a person can fix the key. The reconnect still covers the short drops.', log: [['INFO', 'Azure Monitor: alert orders-no-readers created']] },
        { label: 'Lower the reconnect frequency to 1 second', ok: false, note: 'It tries the same wrong key five times as often and fills the log faster.', log: [['INFO', 'orders-sb.xml: reconnect-forever frequency 1000']] },
      ],
      deployed: [['WARN', 'Azure Monitor: alert orders-no-readers fired, 140 active messages and 0 outgoing for 10 minutes'], ['INFO', 'on call: key reloaded, orders-sb-consumer reading again']],
      lesson: 'A retry that never ends turns a loud failure into a silent one. It showed only when the cause was not a network drop. Pair every endless retry with an alert on the symptom.',
    },
    cause: 'A firewall dropped the idle AMQP link. The connection had no reconnection strategy, so the connector logged the error once and never opened a new link. The app stayed Running with a listener that read nothing.',
    runbook: {
      quick: 'Restart the app so the listener opens a new link, and watch the backlog drain.',
      permanent: 'Give every Service Bus connection a reconnection strategy that never gives up (reconnect-forever with a short frequency), and alert on a queue that has active messages and no outgoing messages.',
      where: ['src/main/mule/orders-sb.xml: the reconnection element of the Service Bus connection'],
      prevent: ['Alert when the outgoing message rate is 0 for 10 minutes while active messages are above 0', 'Test a dropped link in a lower environment before a go live']
    },
  },

  {
    id: 'servicebus-batch-send-too-big',
    title: 'The nightly price batch is refused as too big',
    severity: 'P2',
    error: 'MessageSizeExceededException: The size of the batch (3,640,100 bytes) exceeds the maximum message size allowed on the link (262144 bytes).',
    symptom: 'The nightly price update sends nothing. Tests with 150 prices worked, and the real run of 3,000 prices fails.',
    story:
      'Brightmart changes prices every night. prices-sb-publisher reads 3,000 price changes of about 1.2 KB each and sends them to the queue prices in one batch call. In the test environment there were 150 rows, so the batch was 180 KB. In production the batch is 3.6 MB and the send is refused as a whole, so no store gets the new prices before it opens.',
    app: 'prices-sb-publisher',
    flow: {
      name: 'prices-publishFlow',
      steps: [
        ['src', 'Scheduler', 'every night at 01:00'],
        ['read', 'Database Select', '3,000 price changes'],
        ['send', 'Azure Service Bus Send', 'queue prices, all rows as one batch'],
      ],
      handler: ['On Error Propagate', 'ANY'],
      after: [
        ['src', 'Scheduler', 'every night at 01:00'],
        ['read', 'Database Select', '3,000 price changes'],
        ['send', 'For Each', 'batchSize 100, one send per batch'],
      ],
    },
    failAt: 'send',
    metrics: [
      { id: 'unsent', label: 'Price changes not sent', start: 3000, broken: 0, patched: -3000, fixed: -3000 },
      { id: 'stores', label: 'Stores opening with old prices', start: 212, broken: 0, patched: -212, fixed: -212 },
    ],
    logs: {
      start: [['ERROR', 'prices-publishFlow: MessageSizeExceededException, batch of 3000 messages, 3640100 bytes, limit 262144']],
      broken: [
        ['INFO', 'prices-publishFlow: 3000 price changes read, sending one batch'],
        ['ERROR', 'prices-publishFlow: MessageSizeExceededException, batch of 3000 messages, limit 262144'],
      ],
      patched: [['INFO', 'prices-manual: price file loaded in the store system by hand']],
      fixed: [['INFO', 'prices-publishFlow: batch {n} of 30 sent, 100 price changes']],
    },
    evidence: [
      { title: 'Test run (150 rows) and production run (3,000 rows)', text: 'test: 150 messages, 180 KB, sent\nprod: 3,000 messages, 3.6 MB, refused' },
      { title: 'Azure portal: namespace', text: 'Pricing tier: Standard\nMax message and batch size: 256 KB' },
    ],
    guide: {
      plain: {
        happened: 'The nightly price update sends nothing. 212 stores open with old prices.',
        why: 'The flow sends all 3,000 price changes in one batch of about 3.6 MB. Service Bus on the Standard tier accepts at most 256 KB for one batch, and it refuses the whole batch at once.',
        goal: 'Find the size limit, then change the flow file so the prices go out in small groups that each fit under it.',
      },
      terms: [
        ['Batch', 'Many messages sent together in one call to Service Bus.'],
        ['Batch size limit', 'The largest total size of one call. On the Standard tier it is 256 KB.'],
        ['For Each batch size', 'A For Each setting that hands the rows on in groups of a chosen size, one group at a time.'],
        ['Standard tier', 'The price level of the namespace. It sets the size limits.'],
        ['Group', 'A small part of the rows sent in one call. A group of 100 rows is about 120 KB here.'],
      ],
      tools: [
        { id: 'runs', title: 'Runs of the nightly flow: test and production', relevant: true, text: 'Test environment   150 price changes     about 180 KB   sent\nProduction         3,000 price changes   about 3.6 MB   refused', says: 'The test batch was under the limit and the production batch is far over it. The number of rows is what changed.' },
        { id: 'log', title: 'Log of prices-sb-publisher', relevant: true, text: 'INFO  3000 price changes read, sending one batch\nERROR MessageSizeExceededException: batch of 3,640,100 bytes exceeds 262144 bytes\n(no message of the batch was stored)', says: 'The whole batch is refused as one piece. Not a single price went out.' },
        { id: 'ns', title: 'Azure portal: namespace overview', relevant: true, text: 'Namespace brightmart-sb\nPricing tier Standard\nMax message and batch size 256 KB', says: 'A Standard namespace refuses any call larger than 256 KB.' },
        { id: 'db', title: 'Database: PRICE_CHANGES', relevant: false, text: 'Rows with sent = 0   3,000\nQuery time 220 ms', says: 'The query returns the right 3,000 rows and is fast. The data is fine.' },
        { id: 'store', title: 'Store system: price import', relevant: false, text: 'Status up\nImports waiting 0\nErrors 0', says: 'The store system is healthy and waits for prices. It received none.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy prices-app   Rights: Send\nAuthorization failures today 0', says: 'The app is allowed to send. This is not an access problem.' },
      ],
      edit: {
        hints: [
          'Compare the size of the test run with the size of the production run. The limit is about the bytes of one call, not about the number of rows.',
          '3,000 rows are 3.6 MB, so one row is about 1.2 KB. Pick a group size whose total stays well under 256 KB.',
          'Put the send inside a foreach with batchSize 100. That is about 120 KB per group.',
        ],
        template: `<flow name="prices-publishFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 1 * * ?"/></scheduling-strategy>
  </scheduler>
  <db:select config-ref="Prices_DB">
    <db:sql>SELECT sku, price, valid_from FROM PRICE_CHANGES WHERE sent = 0</db:sql>
  </db:select>
  [[open|]]
  <azure-service-bus-messaging:send-message-batch config-ref="Service_Bus"
      destinationName="[[dest|prices]]">
    <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
  </azure-service-bus-messaging:send-message-batch>
  [[close|]]
</flow>`,
        pass: { open: '<foreach batchSize="100">', close: '</foreach>' },
        fields: {
          open: { accept: (v) => { const m = /^<foreach\s+batchSize=["'](\d+)["']\s*>$/.exec(v); return Boolean(m) && Number(m[1]) >= 1 && Number(m[1]) <= 200 }, note: 'The send is not cut into groups, or the groups are still too big. Use a foreach batchSize of at most 200 rows, about 240 KB.' },
          close: { accept: (v) => /^<\/foreach>$/.test(v), note: 'The foreach is not closed after the send.' },
          dest: { accept: (v) => /^prices$/.test(v), note: 'The queue name must stay prices. It is not the cause here.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'prices-publishFlow: 3000 price changes read, groups of 1000'],
          ['ERROR', 'prices-publishFlow: MessageSizeExceededException, group of 1000 messages, about 1.2 MB, limit 262144'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Send the price file to the store system by hand before the stores open', ok: true, note: 'The stores open with the right prices. Tomorrow night the batch is too big again.', log: [['INFO', 'Brightmart: price file for 3,000 items loaded by hand'], ['INFO', 'Stores: 212 stores updated']] },
        { label: 'Run the flow again', ok: false, note: 'The batch has the same 3.6 MB size on every run, so it is refused again.' },
        { label: 'Raise maxSizeInMegabytes on the queue prices', ok: false, note: 'That is the total size of the queue. The limit on one batch stays 256 KB.' },
      ],
      relapse: 10,
      back: [['ERROR', 'prices-publishFlow: MessageSizeExceededException, batch of 3000 messages, limit 262144'], ['WARN', 'The price batch is refused again.']],
    },
    permanent: {
      file: 'src/main/mule/prices-publish.xml',
      where: 'Anypoint Studio: the flow prices-publishFlow, around the send',
      lang: 'xml',
      before: `<flow name="prices-publishFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 1 * * ?"/></scheduling-strategy>
  </scheduler>
  <db:select config-ref="Prices_DB">
    <db:sql>SELECT sku, price, valid_from FROM PRICE_CHANGES WHERE sent = 0</db:sql>
  </db:select>
  <azure-service-bus-messaging:send-message-batch config-ref="Service_Bus"
      destinationName="prices">
    <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
  </azure-service-bus-messaging:send-message-batch>
</flow>`,
      options: [
        {
          label: 'Send the rows in groups of 100 with a For Each batch size',
          ok: true,
          note: 'Each group of 100 rows is about 120 KB, well under the 256 KB limit, and the group size does not depend on how many rows the night has. If a group fails, the error names it and the other groups are not refused with it.',
          after: `<flow name="prices-publishFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 1 * * ?"/></scheduling-strategy>
  </scheduler>
  <db:select config-ref="Prices_DB">
    <db:sql>SELECT sku, price, valid_from FROM PRICE_CHANGES WHERE sent = 0</db:sql>
  </db:select>
  <foreach batchSize="100">
    <azure-service-bus-messaging:send-message-batch config-ref="Service_Bus"
        destinationName="prices">
      <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
    </azure-service-bus-messaging:send-message-batch>
  </foreach>
</flow>`,
        },
        {
          label: 'Send the rows in groups of 1000',
          ok: false,
          note: 'A group of 1000 rows is about 1.2 MB. It is still over 256 KB and is refused in the same way.',
          after: `<flow name="prices-publishFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 1 * * ?"/></scheduling-strategy>
  </scheduler>
  <db:select config-ref="Prices_DB">
    <db:sql>SELECT sku, price, valid_from FROM PRICE_CHANGES WHERE sent = 0</db:sql>
  </db:select>
  <foreach batchSize="1000">
    <azure-service-bus-messaging:send-message-batch config-ref="Service_Bus"
        destinationName="prices">
      <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
    </azure-service-bus-messaging:send-message-batch>
  </foreach>
</flow>`,
        },
        {
          label: 'Retry the whole batch send with until-successful',
          ok: false,
          note: 'The batch has the same size on every try. It fails 5 times in a row and the prices are still not sent.',
          after: `<flow name="prices-publishFlow">
  <scheduler>
    <scheduling-strategy><cron expression="0 0 1 * * ?"/></scheduling-strategy>
  </scheduler>
  <db:select config-ref="Prices_DB">
    <db:sql>SELECT sku, price, valid_from FROM PRICE_CHANGES WHERE sent = 0</db:sql>
  </db:select>
  <until-successful maxRetries="5" millisBetweenRetries="5000">
    <azure-service-bus-messaging:send-message-batch config-ref="Service_Bus"
        destinationName="prices">
      <azure-service-bus-messaging:body>#[payload]</azure-service-bus-messaging:body>
    </azure-service-bus-messaging:send-message-batch>
  </until-successful>
</flow>`,
        },
      ],
    },
    retest: [
      ['INFO', 'prices-publishFlow: 3000 price changes read, 30 groups of 100'],
      ['INFO', 'prices-publishFlow: group 17 of 30 sent, 122 KB'],
      ['INFO', 'prices-publishFlow: 30 groups sent, 3000 price changes in the queue prices'],
    ],
    second: {
      title: 'A rerun after a failed group sends the old groups again',
      symptom: 'The price batch is sent in groups now. When group 17 timed out the flow stopped, and the rerun at 02:10 sent groups 1 to 16 a second time, over 140 later manual price changes.',
      error: 'TimeoutException on group 17 of 30, flow stopped, groups 18 to 30 not sent',
      log: [
        ['ERROR', 'prices-publishFlow: TimeoutException on group 17 of 30, flow stopped'],
        ['INFO', 'prices-publishFlow: run again at 02:10, 3000 price changes read, 30 groups of 100'],
        ['DEBUG', 'prices-publishFlow: message ids are new on every run, run id 02-10'],
        ['WARN', 'price-apply: 1,600 price changes applied twice, 140 manual prices overwritten'],
      ],
      causes: [
        { label: 'The flow does not mark rows as sent, so a rerun reads all 3,000 rows again, including the groups that went through.', ok: true },
        { label: 'Groups of 100 are still too big and cause the timeout.', ok: false },
        { label: 'The scheduler fired twice and started two runs.', ok: false },
        { label: 'The Database Select returns every row twice.', ok: false },
      ],
      fixWhere: 'src/main/mule/prices-publish.xml: inside the foreach, after the send-message-batch',
      fix: [
        { label: 'Turn on duplicate detection on the prices queue with a 24 hour window', ok: false, note: 'The message ids are new on every run, so Service Bus does not see a repeat. The rows must be marked instead.', log: [['INFO', 'prices queue: requiresDuplicateDetection true']] },
        { label: 'Wrap the foreach in On Error Continue so the failed group is skipped', ok: false, note: 'The failed group is lost without a sign, and a later rerun still sends the groups that went through.', log: [['INFO', 'prices-publishFlow: errors continued']] },
        { label: 'Mark the rows of each group as sent (UPDATE PRICE_CHANGES SET sent = 1) right after its send', ok: true, note: 'The select already reads only rows with sent = 0, so a rerun starts at group 17 and sends only what is left.', log: [['INFO', 'prices-publishFlow: group {n} sent, 100 rows marked sent']] },
        { label: 'Retry the failed group forever until it works', ok: false, note: 'The flow can block all night on one group, and a restart still reads every row again.', log: [['INFO', 'prices-publishFlow: group retried without a limit']] },
      ],
      deployed: [['INFO', 'prices-publishFlow: rerun read 1,400 unsent rows, groups 17 to 30 sent'], ['INFO', 'price-apply: 1,400 price changes applied, 0 applied twice']],
      lesson: 'Cutting a send into groups creates the case of a half finished run, which a single big send never had. Make each group record its own success so a rerun continues and does not restart.',
    },
    cause: 'A send of many messages in one call is limited to the maximum message size of the tier, 256 KB on Standard. The test run had 150 rows and fit. The production run was 3.6 MB, so the whole batch was refused.',
    runbook: {
      quick: 'Load the data into the target by another route for tonight.',
      permanent: 'Never send an open ended list in one call. Cut it into groups with a For Each batch size chosen from the average message size, so each group stays well under the batch limit.',
      where: ['src/main/mule/prices-publish.xml: the foreach batchSize around the send'],
      prevent: ['Test with the row count of production, not 150 rows', 'Alert on the size of a batch above 200 KB']
    },
  },

  {
    id: 'servicebus-deferred-forgotten',
    title: 'Deferred payments are never picked up again',
    severity: 'P2',
    error: 'No error: 310 messages sit in the queue as Deferred and the listener never receives them',
    symptom: 'The queue shows 0 active messages and the app is quiet, yet 310 payments are not in the ledger.',
    story:
      'Brightmart sends a payment confirmation to the queue payments. Sometimes it arrives before its order is in the ledger system. payments-sb-consumer defers such a message so the next ones can go on. A deferred message is not delivered again by a listener. It can only be received by its sequence number, and the app never stored that number. After a busy weekend 310 payments are deferred and nobody knows which.',
    app: 'payments-sb-consumer',
    flow: {
      name: 'payments-sbFlow',
      steps: [
        ['src', 'Azure Service Bus Message Listener', 'queue payments, MANUAL'],
        ['check', 'Database Select', 'order exists in LEDGER_ORDERS'],
        ['defer', 'Azure Service Bus Defer', 'order not found yet'],
        ['post', 'Database Insert', 'LEDGER_ENTRIES'],
      ],
      handler: ['On Error Propagate', 'ANY: abandon'],
      after: [
        ['src', 'Azure Service Bus Message Listener', 'queue payments, MANUAL'],
        ['check', 'Database Select', 'order exists in LEDGER_ORDERS'],
        ['defer', 'Azure Service Bus Defer', 'order not found yet'],
        ['keep', 'Database Insert', 'DEFERRED_PAYMENTS: sequence number and order id'],
        ['pick', 'payments-deferredFlow', 'every 2 minutes, receives each deferred message by sequence number'],
      ],
    },
    failAt: 'defer',
    metrics: [
      { id: 'deferred', label: 'Payments deferred and forgotten', start: 310, broken: 8, patched: -40, fixed: -40 },
      { id: 'unmatched', label: 'Bank lines without a ledger entry', start: 310, broken: 8, patched: -40, fixed: -40 },
    ],
    logs: {
      start: [['WARN', 'payments-sbFlow: order {n} not in the ledger yet, payment PY-{n} deferred, sequence number {n}']],
      broken: [
        ['WARN', 'payments-sbFlow: order PW-{n} not in the ledger yet, payment PY-{n} deferred'],
        ['INFO', 'payments-sbFlow: payment PY-{n} deferred, sequence number not stored'],
      ],
      patched: [['INFO', 'service-bus-explorer: deferred message {n} received and sent again to payments']],
      fixed: [['INFO', 'payments-deferredFlow: payment PY-{n} received by sequence number and posted']],
    },
    evidence: [
      { title: 'Azure portal: queue payments', text: 'Active messages: 0\nDeferred messages: 310\nDead-lettered messages: 0' },
      { title: 'Bank reconciliation', text: 'Bank lines today: 5,980\nLedger entries today: 5,670\nUnmatched: 310' },
    ],
    guide: {
      plain: {
        happened: 'The queue shows 0 active messages, yet 310 payments are not in the ledger.',
        why: 'When a payment arrives before its order, the app defers it. A deferred message is not delivered again by a listener. It can only be asked for by its sequence number, and the app never saved that number.',
        goal: 'Find where the 310 payments are, then change the file so the number is saved when a message is deferred and a second flow asks for each deferred message later.',
      },
      terms: [
        ['Defer', 'Put a message aside in the queue so the next ones can go on. A deferred message is not handed out again by itself.'],
        ['Sequence number', 'A number Service Bus gives to each message. It is the only key to get a deferred message back.'],
        ['Active and deferred', 'Active messages are ready for a listener. Deferred messages stay in the queue but are hidden from listeners.'],
        ['Scheduler', 'A flow trigger that starts the flow again and again at a fixed time interval.'],
        ['Receive deferred', 'The operation that fetches one deferred message by its sequence number.'],
      ],
      tools: [
        { id: 'queue', title: 'Azure portal: queue payments, message counts', relevant: true, text: 'Queue payments\nActive messages        0\nDeferred messages     310\nDead-letter messages    0', says: 'The listener sees an empty queue, but 310 messages are deferred. They are still there, waiting for someone to ask for them.' },
        { id: 'bank', title: 'Reconciliation report of today', relevant: true, text: 'Payments in the bank file    5,980\nPayments in the ledger       5,670\nDifference                     310', says: 'The difference of 310 equals the number of deferred messages.' },
        { id: 'xml', title: 'payments-sb.xml: the branch that defers', relevant: true, text: 'when isEmpty(vars.order)\n  defer-message  lockToken\n(no insert, no variable and no other flow keeps the sequence number)', says: 'The sequence number is the only key to a deferred message, and the app never saves it.' },
        { id: 'ledger', title: 'Database: LEDGER_ORDERS', relevant: false, text: 'Rows added today 6,300\nAverage insert 38 ms\nErrors 0', says: 'The ledger database is healthy. The payments never reached it, they are waiting in the queue.' },
        { id: 'worker', title: 'Runtime Manager: payments-sb-consumer', relevant: false, text: 'Status Running\nCPU 16%   Memory 47%\nRestarts today 0', says: 'The app is healthy and reads every active message. This is not a size problem.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy payments-app   Rights: Listen, Send\nAuthorization failures today 0', says: 'The app can read and send. This is not an access problem.' },
      ],
      edit: {
        hints: [
          'A deferred message does not show for a listener, so the app has to ask for it by its sequence number. Check what the app does with that number now.',
          'Two changes: save the sequence number in a table when you defer, and add a flow that reads the table and receives each message by its number.',
          'The first two boxes save the number before the defer. The other four build payments-deferredFlow, which runs every 2 minutes.',
        ],
        template: `<choice>
  <when expression="#[isEmpty(vars.order)]">
    [[ins|]]
    [[par|]]
    <azure-service-bus-messaging:defer-message config-ref="Service_Bus"
        lockToken="#[attributes.lockToken]"/>
  </when>
  <otherwise>
    <db:insert config-ref="Ledger_DB">...</db:insert>
    <azure-service-bus-messaging:complete-message config-ref="Service_Bus"
        lockToken="#[attributes.lockToken]"/>
  </otherwise>
</choice>

[[f1|]]
[[f2|]]
[[f3|]]
[[f4|]]`,
        pass: {
          ins: '<db:insert config-ref="Ops_DB"> <db:sql>INSERT INTO DEFERRED_PAYMENTS (sequence_number, order_id, deferred_at) VALUES (:seq, :orderId, SYSDATETIME())</db:sql>',
          par: '<db:input-parameters>#[{ seq: attributes.sequenceNumber, orderId: payload.orderId }]</db:input-parameters> </db:insert>',
          f1: '<flow name="payments-deferredFlow"> <scheduler> <scheduling-strategy><fixed-frequency frequency="2" timeUnit="MINUTES"/></scheduling-strategy> </scheduler>',
          f2: '<db:select config-ref="Ops_DB"> <db:sql>SELECT sequence_number FROM DEFERRED_PAYMENTS ORDER BY deferred_at</db:sql> </db:select>',
          f3: '<foreach> <azure-service-bus-messaging:receive-deferred-message config-ref="Service_Bus" destinationName="payments" sequenceNumber="#[payload.sequence_number]"/>',
          f4: '<flow-ref name="post-payment-when-order-exists"/> </foreach> </flow>',
        },
        fields: {
          ins: { accept: (v) => /^<db:insert\s+config-ref=["']Ops_DB["']\s*>\s*<db:sql>\s*INSERT\s+INTO\s+DEFERRED_PAYMENTS\s*\(\s*sequence_number\s*,\s*order_id\s*,\s*deferred_at\s*\)\s*VALUES\s*\(\s*:seq\s*,\s*:orderId\s*,\s*SYSDATETIME\(\)\s*\)\s*<\/db:sql>$/i.test(v), note: 'The sequence number is not saved yet. Insert it with the order id into DEFERRED_PAYMENTS before the defer.' },
          par: { accept: (v) => /^<db:input-parameters>\s*#\[\{(?=[^}]*\bseq\s*:\s*attributes\.sequenceNumber)(?=[^}]*\borderId\s*:\s*payload\.orderId)[^}]*\}\]\s*<\/db:input-parameters>\s*<\/db:insert>$/.test(v), note: 'The insert must take the sequence number from attributes.sequenceNumber and the order id from the payload, and it must be closed.' },
          f1: { accept: (v) => { const m = /^<flow\s+name=["']payments-deferredFlow["']\s*>\s*<scheduler>\s*<scheduling-strategy>\s*<fixed-frequency\s+frequency="(\d+)"\s+timeUnit="MINUTES"\s*\/>\s*<\/scheduling-strategy>\s*<\/scheduler>$/.exec(v); return Boolean(m) && Number(m[1]) >= 1 && Number(m[1]) <= 10 }, note: 'The second flow does not exist yet. It needs a scheduler that runs every few minutes, in MINUTES.' },
          f2: { accept: (v) => /^<db:select\s+config-ref=["']Ops_DB["']\s*>\s*<db:sql>\s*SELECT\s+sequence_number\s+FROM\s+DEFERRED_PAYMENTS(?:\s+ORDER\s+BY\s+deferred_at)?\s*<\/db:sql>\s*<\/db:select>$/i.test(v), note: 'The flow must read the saved sequence numbers from DEFERRED_PAYMENTS.' },
          f3: { accept: (v) => /^<foreach>\s*<azure-service-bus-messaging:receive-deferred-message\b(?=[^>]*\bconfig-ref=["']Service_Bus["'])(?=[^>]*\bdestinationName=["']payments["'])(?=[^>]*\bsequenceNumber="#\[payload\.sequence_number\]")[^>]*\/>$/.test(v), note: 'For each saved row the flow must receive the deferred message of the queue payments by its sequence number.' },
          f4: { accept: (v) => /^<flow-ref\s+name=["']post-payment-when-order-exists["']\s*\/>\s*<\/foreach>\s*<\/flow>$/.test(v), note: 'After the receive the flow must post the payment, and the foreach and the flow must be closed.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['WARN', 'payments-sbFlow: order PW-70522 not in the ledger yet, payment PY-90114 deferred, sequence number not stored'],
          ['WARN', 'Service Bus: 312 deferred messages in payments, no flow receives them'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Receive the 310 deferred messages by sequence number with Service Bus Explorer and send them to payments again', ok: true, note: 'The payments are posted and the ledger matches the bank. The next deferred message is forgotten in the same way.', log: [['INFO', 'Service Bus Explorer: 310 deferred messages received by sequence number'], ['INFO', 'Service Bus Explorer: 310 messages sent to payments']] },
        { label: 'Restart payments-sb-consumer', ok: false, note: 'A listener never receives deferred messages, so the 310 stay deferred after any restart.' },
        { label: 'Look in the dead letter queue of payments', ok: false, note: 'Deferred messages are not dead lettered. They stay in the queue with the state Deferred until they are received by sequence number.' },
      ],
      relapse: 10,
      back: [['WARN', 'payments-sbFlow: payment PY-{n} deferred, sequence number not stored'], ['WARN', 'Deferred payments are piling up again.']],
    },
    permanent: {
      file: 'src/main/mule/payments-sb.xml',
      where: 'Anypoint Studio: the branch of payments-sbFlow that defers a message, and a new flow that receives deferred messages',
      lang: 'xml',
      before: `<choice>
  <when expression="#[isEmpty(vars.order)]">
    <azure-service-bus-messaging:defer-message config-ref="Service_Bus"
        lockToken="#[attributes.lockToken]"/>
  </when>
  <otherwise>
    <db:insert config-ref="Ledger_DB">...</db:insert>
    <azure-service-bus-messaging:complete-message config-ref="Service_Bus"
        lockToken="#[attributes.lockToken]"/>
  </otherwise>
</choice>`,
      options: [
        {
          label: 'Store the sequence number when deferring and add a flow that receives the deferred messages',
          ok: true,
          note: 'The sequence number is the only key to a deferred message. Saving it with the order id lets payments-deferredFlow come back every 2 minutes, receive each message by its number, post it when the order is there, and delete the row. Rows older than a day open a ticket.',
          after: `<choice>
  <when expression="#[isEmpty(vars.order)]">
    <db:insert config-ref="Ops_DB">
      <db:sql>INSERT INTO DEFERRED_PAYMENTS (sequence_number, order_id, deferred_at)
              VALUES (:seq, :orderId, SYSDATETIME())</db:sql>
      <db:input-parameters>#[{ seq: attributes.sequenceNumber, orderId: payload.orderId }]</db:input-parameters>
    </db:insert>
    <azure-service-bus-messaging:defer-message config-ref="Service_Bus"
        lockToken="#[attributes.lockToken]"/>
  </when>
  <otherwise>
    <db:insert config-ref="Ledger_DB">...</db:insert>
    <azure-service-bus-messaging:complete-message config-ref="Service_Bus"
        lockToken="#[attributes.lockToken]"/>
  </otherwise>
</choice>

<flow name="payments-deferredFlow">
  <scheduler>
    <scheduling-strategy><fixed-frequency frequency="2" timeUnit="MINUTES"/></scheduling-strategy>
  </scheduler>
  <db:select config-ref="Ops_DB">
    <db:sql>SELECT sequence_number FROM DEFERRED_PAYMENTS ORDER BY deferred_at</db:sql>
  </db:select>
  <foreach>
    <azure-service-bus-messaging:receive-deferred-message config-ref="Service_Bus"
        destinationName="payments" sequenceNumber="#[payload.sequence_number]"/>
    <flow-ref name="post-payment-when-order-exists"/>
  </foreach>
</flow>`,
        },
        {
          label: 'Abandon the message when the order is missing',
          ok: false,
          note: 'The message comes back at once, fails the same check, and burns its 10 deliveries in seconds. Then it is dead lettered although the order would have arrived a minute later.',
          after: `<choice>
  <when expression="#[isEmpty(vars.order)]">
    <azure-service-bus-messaging:abandon-message config-ref="Service_Bus"
        lockToken="#[attributes.lockToken]"/>
  </when>
  <otherwise>
    <db:insert config-ref="Ledger_DB">...</db:insert>
    <azure-service-bus-messaging:complete-message config-ref="Service_Bus"
        lockToken="#[attributes.lockToken]"/>
  </otherwise>
</choice>`,
        },
        {
          label: 'Complete the message and log a warning when the order is missing',
          ok: false,
          note: 'The message is deleted with the payment inside it. The ledger never gets the payment and only a log line remains.',
          after: `<choice>
  <when expression="#[isEmpty(vars.order)]">
    <logger level="WARN" message="#['Order missing for ' ++ payload.orderId]"/>
    <azure-service-bus-messaging:complete-message config-ref="Service_Bus"
        lockToken="#[attributes.lockToken]"/>
  </when>
  <otherwise>
    <db:insert config-ref="Ledger_DB">...</db:insert>
    <azure-service-bus-messaging:complete-message config-ref="Service_Bus"
        lockToken="#[attributes.lockToken]"/>
  </otherwise>
</choice>`,
        },
      ],
    },
    retest: [
      ['WARN', 'payments-sbFlow: order PW-{n} not in the ledger yet, payment PY-{n} deferred, sequence number {n} stored'],
      ['INFO', 'payments-deferredFlow: 1 deferred payment found, order PW-{n} now in the ledger'],
      ['INFO', 'payments-deferredFlow: payment PY-{n} received by sequence number, posted and completed'],
    ],
    second: {
      title: 'Deferred payments are dead lettered while they wait for an order',
      symptom: 'Deferred payments are received now, but 45 of them go to the dead letter queue after 20 minutes because the order reaches the ledger system later than that.',
      error: 'DeadLetterReason: MaxDeliveryCountExceeded on deferred payment, the order was missing at every receive',
      log: [
        ['INFO', 'payments-deferredFlow: payment PY-{n} received by sequence number, order PW-{n} still missing, abandoned, deliveryCount 4'],
        ['WARN', 'payments-deferredFlow: payment PY-{n} abandoned again, deliveryCount 9'],
        ['WARN', 'Service Bus: payment PY-{n} moved to payments/$DeadLetterQueue, MaxDeliveryCountExceeded'],
        ['DEBUG', 'LEDGER_ORDERS: order PW-{n} arrived 34 minutes after its payment'],
      ],
      causes: [
        { label: 'The deferred flow runs too rarely to pick the payments up.', ok: false },
        { label: 'The lock duration is too short for the deferred receive and the lock expires.', ok: false },
        { label: 'The stored sequence number is wrong, so the receive picks another message.', ok: false },
        { label: 'Each receive raises the delivery count, even when the order is still missing, so 10 receives in 20 minutes dead letter the payment.', ok: true },
      ],
      fixWhere: 'src/main/mule/payments-sb.xml: the Database Select of payments-deferredFlow',
      fix: [
        { label: 'Select only the deferred rows whose order is now in LEDGER_ORDERS, and receive only those', ok: true, note: 'A payment is received once, when its order is there, so its delivery count stays low however long the order takes. Old rows still open a ticket after a day.', log: [['INFO', 'payments-deferredFlow: select joined with LEDGER_ORDERS']] },
        { label: 'Run payments-deferredFlow every minute', ok: false, note: 'Each minute is one more receive, so the count reaches 10 in 10 minutes and more payments are dead lettered.', log: [['INFO', 'payments-deferredFlow: every 1 minute']] },
        { label: 'Complete the message and log a warning when the order is still missing', ok: false, note: 'The payment is deleted with the message, so it is lost.', log: [['INFO', 'payments-deferredFlow: completed on missing order']] },
        { label: 'Raise maxDeliveryCount on payments to 1000', ok: false, note: 'A payment whose order never comes would cycle for 33 hours with no end, and every cycle writes logs and calls the database.', log: [['INFO', 'payments queue: maxDeliveryCount 1000']] },
      ],
      deployed: [['INFO', 'payments-deferredFlow: 6 deferred rows, 1 order now in the ledger, 1 payment received'], ['INFO', 'payments-deferredFlow: payment PY-{n} posted at deliveryCount 1']],
      lesson: 'A deferred message is only safe if you leave it alone until it can be handled. The delivery count only mattered once the first fix made the flow receive it again and again. Check the readiness before every receive.',
    },
    cause: 'Defer takes a message out of normal delivery and keeps it in the queue. Only a receive by its sequence number brings it back. The flow deferred messages and did not save the number or start any flow that receives them, so they stayed deferred for ever.',
    runbook: {
      quick: 'Receive the deferred messages by sequence number with a tool and send them to the queue again.',
      permanent: 'When deferring, save the sequence number with the business key, and run a flow that receives deferred messages by that number and removes the row when done. Alert on deferred messages older than a day.',
      where: ['src/main/mule/payments-sb.xml: the insert before defer-message', 'A flow payments-deferredFlow with receive-deferred-message'],
      prevent: ['Alert on the deferred message count of every queue', 'Prefer a scheduled resend with a retry limit when the wait is short']
    },
  },

  {
    id: 'servicebus-prefetch-lock-expiry',
    title: 'Fast messages are dead lettered before they are processed',
    severity: 'P2',
    error: 'DeadLetterReason: MaxDeliveryCountExceeded (messages were processed in 2 seconds each, but waited in the prefetch buffer)',
    symptom: 'Orders that process in 2 seconds still land in the dead letter queue with a delivery count of 10. In the test environment the same app is fine.',
    story:
      'Brightmart sends 6,000 orders to the queue orders in the morning. orders-sb-consumer has prefetchCount 1000 and 4 concurrent calls, and each order takes 2 seconds. The queue lock is 30 seconds and starts when a message is handed to the buffer, not when the flow takes it. The buffer needs about 250 seconds to drain, so most locks expire in the buffer, the orders are delivered again and again, and 900 reach delivery count 10. In the test environment only 20 orders arrive at a time, so it never showed.',
    app: 'orders-sb-consumer',
    flow: {
      name: 'orders-sbFlow',
      steps: [
        ['src', 'Azure Service Bus Message Listener', 'queue orders, prefetchCount 1000, 4 concurrent calls'],
        ['map', 'Transform Message', 'order to ERP'],
        ['erp', 'HTTP Request', 'POST /erp/orders, about 2 s'],
      ],
      handler: ['On Error Propagate', 'ANY: abandon'],
    },
    failAt: 'src',
    metrics: [
      { id: 'dlq', label: 'Orders dead lettered after 10 deliveries', start: 900, broken: 30, patched: -150, fixed: -150 },
      { id: 'expired', label: 'Lock expired events per minute', start: 340, broken: 20, patched: -60, fixed: -60 },
    ],
    logs: {
      start: [['WARN', 'orders-sbFlow: order PW-{n} received with deliveryCount 9, lock was lost before the flow started']],
      broken: [
        ['INFO', 'orders-sbFlow: prefetch buffer holds 1000 messages, 4 in work'],
        ['WARN', 'orders-sbFlow: order PW-{n} lock expired in the buffer, deliveryCount {n}'],
        ['WARN', 'Service Bus: order PW-{n} moved to orders/$DeadLetterQueue, MaxDeliveryCountExceeded'],
      ],
      patched: [['INFO', 'Service Bus Explorer: 900 dead letters resubmitted to orders']],
      fixed: [['INFO', 'orders-sbFlow: order PW-{n} created and completed, deliveryCount 1']],
    },
    evidence: [
      { title: 'The listener in orders-sb.xml', text: '<azure-service-bus-messaging:message-listener config-ref="Service_Bus"\n    ackMode="MANUAL" destinationName="orders"\n    prefetchCount="1000" maxConcurrentCalls="4"/>' },
      { title: 'One dead letter', text: 'DeadLetterReason: MaxDeliveryCountExceeded\nDeliveryCount: 10\nOrder body: valid, creates in the ERP in 2 s when tried by hand' },
      { title: 'Test environment', text: 'Orders per burst: 20\nPrefetch buffer drains in 10 s, inside the 30 s lock' },
    ],
    guide: {
      plain: {
        happened: 'Orders that take only 2 seconds still end up in the dead letter queue after 10 deliveries. 900 orders are there.',
        why: 'The listener grabs up to 1000 messages in advance, and Service Bus starts the 30 second lock of each one at once. With 4 calls of 2 seconds each, most messages wait longer than 30 seconds in the buffer, so their lock ends before the flow reaches them.',
        goal: 'Find the setting that makes the buffer too big, then change the listener so each message starts while its lock is still valid.',
      },
      terms: [
        ['Prefetch', 'The listener fetches messages ahead of time into a buffer, so they are ready when a call is free.'],
        ['Buffer', 'The waiting room in the app for the prefetched messages. Their locks already run while they wait.'],
        ['Lock', 'Service Bus hides a message for a set time while one app works on it. Here it is 30 seconds.'],
        ['Concurrent calls', 'How many messages the app works on at the same time. Here it is 4.'],
        ['Delivery count', 'How many times a message was handed out. At 10 it is moved to the dead letter queue.'],
      ],
      tools: [
        { id: 'xml', title: 'The listener in orders-sb.xml', relevant: true, text: 'message-listener   destinationName orders\n  ackMode MANUAL\n  prefetchCount 1000\n  maxConcurrentCalls 4', says: 'The buffer takes up to 1000 messages while only 4 are worked on at a time.' },
        { id: 'dead', title: 'Service Bus Explorer: one dead letter', relevant: true, text: 'DeadLetterReason MaxDeliveryCountExceeded\nDeliveryCount 10\nBody valid, creates in the ERP in 2 s when tried by hand', says: 'The order itself is fine. It was handed out 10 times and was never worked on while its lock was valid.' },
        { id: 'envs', title: 'Test environment and production compared', relevant: true, text: 'Test         20 orders per burst     buffer drains in 10 s, inside the 30 s lock\nProduction   6,000 orders each morning   buffer drains in about 250 s', says: 'A small burst drains inside the lock and a big one does not. That is why only production shows the problem.' },
        { id: 'erp', title: 'ERP: POST /erp/orders', relevant: false, text: 'Status up\nAverage create 2.0 s\nErrors 0', says: 'The ERP is healthy and answers in 2 seconds. It is not the cause.' },
        { id: 'worker', title: 'Runtime Manager: orders-sb-consumer', relevant: false, text: 'Status Running\nCPU 14%   Memory 46%\nRestarts today 0', says: 'The worker is healthy. This is not a size problem.' },
        { id: 'access', title: 'Service Bus: shared access policy of the app', relevant: false, text: 'Policy orders-app   Rights: Listen, Send\nAuthorization failures today 0', says: 'The app can read and send. This is not an access problem.' },
      ],
      edit: {
        hints: [
          'Work out how long the last message in a buffer of 1000 waits when 4 calls take 2 seconds each. Compare that time to the 30 second lock.',
          'The buffer should drain in a small part of the lock. Keep the prefetch count to a small multiple of the number of concurrent calls.',
          'Set prefetchCount to 8, twice the number of concurrent calls. Leave maxConcurrentCalls at 4.',
        ],
        template: `<azure-service-bus-messaging:message-listener config-ref="Service_Bus"
    ackMode="MANUAL" destinationName="orders"
    prefetchCount="[[pre|1000]]" maxConcurrentCalls="[[calls|4]]"/>`,
        pass: { pre: '8' },
        fields: {
          pre: { accept: (v) => /^\d+$/.test(v) && Number(v) <= 16, note: 'The buffer is still too big. At 2 seconds per order and 4 calls, more than about 16 waiting messages take too much of the 30 second lock.' },
          calls: { accept: (v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 16, note: 'Keep maxConcurrentCalls between 1 and 16. More calls would overload the ERP.' },
        },
        wrongLog: [
          ['INFO', 'Deploying the new version of the application...'],
          ['INFO', 'orders-sbFlow: prefetch buffer holds 1000 messages, 4 in work'],
          ['WARN', 'orders-sbFlow: order PW-61877 lock expired in the buffer, deliveryCount 6'],
        ],
      },
    },
    quick: {
      options: [
        { label: 'Resubmit the 900 dead letters to orders during a quiet hour', ok: true, note: 'With only 900 messages the buffer drains inside the lock, so they are created. The next big morning burst dead letters the orders again.', log: [['INFO', 'Service Bus Explorer: 900 dead letters resubmitted to orders'], ['INFO', 'orders-sbFlow: 900 orders created and completed']] },
        { label: 'Fix the product data in the ERP', ok: false, note: 'The orders are valid and create in 2 seconds. The ERP is not the cause.' },
        { label: 'Restart orders-sb-consumer', ok: false, note: 'The buffer fills again with 1000 messages and their locks run out in the same way.' },
      ],
      relapse: 8,
      back: [['WARN', 'orders-sbFlow: order PW-{n} lock expired in the buffer'], ['WARN', 'The morning burst dead letters fast orders again.']],
    },
    permanent: {
      file: 'src/main/mule/orders-sb.xml',
      where: 'Anypoint Studio: the Message Listener of orders-sbFlow',
      lang: 'xml',
      before: `<azure-service-bus-messaging:message-listener config-ref="Service_Bus"
    ackMode="MANUAL" destinationName="orders"
    prefetchCount="1000" maxConcurrentCalls="4"/>`,
      options: [
        {
          label: 'Set prefetchCount to 8, about twice the concurrent calls',
          ok: true,
          note: 'The buffer now holds 8 messages that wait 4 seconds at most, far inside the 30 second lock. The 4 concurrent calls stay busy and every message starts while its lock is valid. A rule of thumb is a buffer that drains in a fraction of the lock.',
          after: `<azure-service-bus-messaging:message-listener config-ref="Service_Bus"
    ackMode="MANUAL" destinationName="orders"
    prefetchCount="8" maxConcurrentCalls="4"/>`,
        },
        {
          label: 'Raise prefetchCount to 5000 so the buffer is always full',
          ok: false,
          note: 'A bigger buffer waits even longer for the 4 calls. More locks expire and more orders are dead lettered.',
          after: `<azure-service-bus-messaging:message-listener config-ref="Service_Bus"
    ackMode="MANUAL" destinationName="orders"
    prefetchCount="5000" maxConcurrentCalls="4"/>`,
        },
        {
          label: 'Raise maxConcurrentCalls to 64 and keep prefetchCount 1000',
          ok: false,
          note: 'The buffer drains faster, but 64 parallel calls overload the ERP and cause time outs, and a burst of 6,000 can still outrun the 30 second lock.',
          after: `<azure-service-bus-messaging:message-listener config-ref="Service_Bus"
    ackMode="MANUAL" destinationName="orders"
    prefetchCount="1000" maxConcurrentCalls="64"/>`,
        },
      ],
    },
    retest: [
      ['INFO', 'orders-sbFlow: burst of 6000 orders, prefetch buffer holds 8, 4 in work'],
      ['DEBUG', 'orders-sbFlow: oldest message in the buffer waited 3 s, lock valid for 27 s'],
      ['INFO', 'orders-sbFlow: 6000 orders created and completed, 0 above deliveryCount 1'],
    ],
    second: {
      title: 'The morning burst now takes 50 minutes',
      symptom: 'No order is dead lettered, but the burst of 6,000 orders takes about 50 minutes and the promise is 15 minutes. The ERP and the workers are mostly idle.',
      error: 'No error: 3,100 orders still wait after 25 minutes while the ERP uses 4 of 20 allowed concurrent calls',
      log: [
        ['INFO', 'orders-sbFlow: burst of 6000 orders, 4 in work, prefetch buffer holds 8 and is never empty'],
        ['WARN', 'orders-sbFlow: 3,100 orders still waiting after 25 minutes, the promise is 15 minutes'],
        ['DEBUG', 'orders-sbFlow: ERP create 2 s, ERP shows 4 of 20 allowed concurrent calls in use, worker CPU 12 percent'],
        ['DEBUG', 'orders-sbFlow: deliveryCount 1 on every order, no lock expired'],
      ],
      causes: [
        { label: 'The locks still expire in the buffer and the orders are delivered again.', ok: false },
        { label: 'Only 4 concurrent calls run while the ERP allows 20, so the burst drains at 2 orders per second.', ok: true },
        { label: 'The ERP is slow and holds each call for too long.', ok: false },
        { label: 'A prefetchCount of 8 is too small and the calls wait for messages.', ok: false },
      ],
      fixWhere: 'The Message Listener of orders-sbFlow in orders-sb.xml: maxConcurrentCalls and prefetchCount',
      fix: [
        { label: 'Raise prefetchCount to 1000 again', ok: false, note: 'The locks run out in the buffer again and the orders are dead lettered, which was the first problem.', log: [['INFO', 'orders-sb.xml: prefetchCount 1000']] },
        { label: 'Raise lockDuration to PT5M', ok: false, note: 'No lock expired. The wait is the number of calls, not the lock.', log: [['INFO', 'orders queue: lockDuration PT5M']] },
        { label: 'Set a timeout of 1 second on the ERP call', ok: false, note: 'The create takes 2 seconds, so every call would fail and be tried again.', log: [['INFO', 'orders-sbFlow: ERP timeout 1000 ms']] },
        { label: 'Set maxConcurrentCalls to 16 and prefetchCount to 32, so the buffer still drains in about 4 seconds', ok: true, note: 'The burst drains at 8 orders per second, so 6,000 orders take about 12 minutes, and 16 calls stay under the 20 allowed by the ERP. The buffer stays far inside the lock.', log: [['INFO', 'orders-sb.xml: maxConcurrentCalls 16, prefetchCount 32']] },
      ],
      deployed: [['INFO', 'orders-sbFlow: burst of 6000 orders, 16 in work, prefetch buffer holds 32'], ['INFO', 'orders-sbFlow: 6000 orders created in 12 minutes, 0 above deliveryCount 1']],
      lesson: 'The old setting hid a speed limit behind the dead letters. Once locks were safe, the number of concurrent calls set the time. Size the calls from the limit of the target and check the time of a full burst.',
    },
    cause: 'With prefetch, the broker locks messages as soon as they enter the receiver buffer. The buffer held 1000 messages for 4 calls of 2 seconds, so most waited longer than the 30 second lock. Their locks expired before the flow started, delivery counts rose, and the messages were dead lettered unprocessed.',
    runbook: {
      quick: 'Resubmit the dead letters in a quiet hour when the buffer drains inside the lock.',
      permanent: 'Size prefetchCount to a small multiple of the concurrent calls so the buffer drains in a fraction of the lock duration. Test with the volume of production, not with 20 messages.',
      where: ['src/main/mule/orders-sb.xml: prefetchCount and maxConcurrentCalls of the Message Listener'],
      prevent: ['Alert on a delivery count above 1 for messages that processed fast', 'Load test a burst of real size before a go live']
    },
  },
]
