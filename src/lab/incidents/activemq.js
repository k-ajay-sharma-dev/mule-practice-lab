// Production incidents of the activemq failures: what is done in the consoles. The contract is in ./index.js.
import { stopApp } from '../platform.js'
import { createDestination, moveAll, parseUrl } from '../platform-jms.js'
import { app, apply, jmsMove, jmsPurge, jmsQueue, prop, restart, running, seedJms, stop } from './kit.js'
import { inStudio } from './second.js'

const BROKER = 'brightmart-amq'
const props = (s, f) => app(s, f)?.props ?? {}
const moveAllText = (from, to) => `ActiveMQ web console of ${BROKER}, Queues: open ${from} (Browse), choose ${to} under the list and Move all messages`
const moved = (s, from, to) => !jmsQueue(s, from).length && jmsQueue(s, to).length > 0
const move = (s, from, to) => moveAll(s, BROKER, from, to).state

const oneStatusConsumer = {
  where: 'Runtime Manager',
  how: (f) => `Runtime Manager, ${f.app}, Settings: set Replica Count to 1 and the property orders.status.consumers to 1, then Apply Changes. The status repair query runs after it.`,
  seed: (s, f) => {
    app(s, f).replicas = 2
    app(s, f).props = { ...app(s, f).props, 'orders.status.consumers': '8' }
  },
  done: (s, f) => app(s, f)?.replicas === 1 && String(props(s, f)['orders.status.consumers']).trim() === '1' && running(s, f),
  solve: (s, f) => apply(s, f, { replicas: 1, props: { ...props(s, f), 'orders.status.consumers': '1' } }),
}

// one consumer for tonight (Runtime Manager), then the returns that gave up are replayed (ActiveMQ)
const RESTOCK = ['DLQ.RETURNS.RESTOCK', 'RETURNS.RESTOCK']
const oneRestockConsumer = {
  where: 'Runtime Manager and ActiveMQ',
  how: (f) => `First Runtime Manager, ${f.app}, Settings, Properties: set restock.consumers to 1 and Apply Changes. Then ${moveAllText(...RESTOCK)}.`,
  seed: (s, f) => {
    app(s, f).props = { ...app(s, f).props, 'restock.consumers': '12' }
    seedJms(s, RESTOCK[1], 1, '{"return":"RT-5100","sku":"SKU-4471","qty":1}')
    seedJms(s, RESTOCK[0], 3, '{"return":"RT-5099","sku":"SKU-2210","qty":2}')
  },
  done: (s, f) => String(props(s, f)['restock.consumers']).trim() === '1' && running(s, f) && moved(s, ...RESTOCK),
  solve: (s, f) => move(apply(s, f, { props: { ...props(s, f), 'restock.consumers': '1' } }), ...RESTOCK),
}

const ROUTED = ['ORDER.ROUTED', 'ORDER.INTAKE']
const routeAgain = {
  where: 'Runtime Manager and ActiveMQ',
  how: (f) => `First Runtime Manager: stop ${f.app}. Then ${moveAllText(...ROUTED)}, so the fixed forwarder routes them again.`,
  seed: (s) => {
    seedJms(s, ROUTED[1], 1, '{"order":"NW-48920","region":"SOUTH"}')
    seedJms(s, ROUTED[0], 3, '{"order":"NW-48911","region":"NORTH"}')
  },
  done: (s, f) => app(s, f)?.status === 'Stopped' && moved(s, ...ROUTED),
  solve: (s, f) => move(stopApp(s, f.app), ...ROUTED),
}

// the cut off scan of tonight, and the empty queue to move it to: the web console moves only to a queue that exists
const SCAN = ['SHIPMENT.EVENTS', 'DLQ.SHIPMENT.EVENTS']
const parkScan = {
  ...jmsMove(...SCAN),
  how: () => `ActiveMQ web console of ${BROKER}, Queues: Browse ${SCAN[0]}, open the message (Details), choose ${SCAN[1]} in the list under it and click Move.`,
  seed: (s) => {
    seedJms(s, SCAN[0], 1, '<shipment><scan>BL-88')
    s.jms = createDestination(s, BROKER, 'queue', SCAN[1]).state.jms
  },
}

export const QUICK = {
  'activemq-manual-ack-never-sent': restart(),
  'activemq-prefetch-starvation': restart(),
  'activemq-ack-before-insert': stop(),
  'activemq-request-reply-timeout': prop('quote.flatRate.enabled', 'false', 'true'),
  'activemq-poison-redelivered-forever': parkScan,
  'activemq-giant-message-flow-control': jmsPurge('CATALOG.EXPORT'),
  'activemq-message-order-consumers': oneStatusConsumer,
  'activemq-no-failover-url': prop('amq.brokerUrl', 'tcp://amq-a.example.internal:61616', 'tcp://amq-b.example.internal:61616'),
  'activemq-consumers-exceed-db-pool': oneRestockConsumer,
  'activemq-properties-dropped-selector': routeAgain,
}

export const FIX = {}

// ---------- the second problem in Runtime Manager ----------

// the property amq.brokerUrl overrides the value of the properties file; the options may come in any order
const brokerUrl = (from, to, ok, how) => ({
  ...prop('amq.brokerUrl', from, to),
  how: (f) => `Runtime Manager, ${f.app}, Settings, Properties: ${how} Then Apply Changes.`,
  done: (s, f) => running(s, f) && ok(String(props(s, f)['amq.brokerUrl'] ?? '').trim()),
})
const PLAIN = 'tcp://amq.example.internal:61616'
const POLICY = 'jms.redeliveryPolicy.'
const delayed = brokerUrl(
  PLAIN,
  `${PLAIN}?${POLICY}initialRedeliveryDelay=5000&${POLICY}useExponentialBackOff=true&${POLICY}maximumRedeliveryDelay=120000&${POLICY}maximumRedeliveries=25`,
  (url) => {
    const p = parseUrl(url).params
    const n = (key) => Number(p[POLICY + key])
    return n('initialRedeliveryDelay') >= 1000 && String(p[`${POLICY}useExponentialBackOff`]) === 'true' && n('maximumRedeliveryDelay') >= 60000 && n('maximumRedeliveries') >= 25 && n('maximumRedeliveries') <= 100
  },
  `add to amq.brokerUrl, after a ?, these options joined with &: ${POLICY}initialRedeliveryDelay=5000, ${POLICY}useExponentialBackOff=true, ${POLICY}maximumRedeliveryDelay=120000 and ${POLICY}maximumRedeliveries=25.`,
)
const BOTH = 'failover:(tcp://amq-a.example.internal:61616,tcp://amq-b.example.internal:61616)?randomize=false&initialReconnectDelay=1000&timeout=30000'
const bounded = brokerUrl(
  'tcp://amq-b.example.internal:61616',
  `${BOTH}&startupMaxReconnectAttempts=10&maxReconnectAttempts=30`,
  (url) => url.startsWith('failover:') && url.includes('amq-a.') && url.includes('amq-b.') && /[?&]startupMaxReconnectAttempts=[1-9]\d?(&|$)/.test(url) && /[?&]maxReconnectAttempts=[1-9]\d?(&|$)/.test(url),
  `the property amq.brokerUrl still overrides the file. Set it to ${BOTH}&startupMaxReconnectAttempts=10&maxReconnectAttempts=30.`,
)
// the property is already there from tonight, so nothing is seeded for the second change
delete bounded.seed
const recreate = {
  where: 'Runtime Manager',
  how: (f) => `Runtime Manager, ${f.app}, Settings, Runtime: set Deployment model to Recreate and Apply Changes, so the old replica lets go of the client ID before the new one starts.`,
  done: (s, f) => app(s, f)?.model === 'Recreate' && running(s, f),
  solve: (s, f) => apply(s, f, { model: 'Recreate' }),
}

// ---------- the second problem in Studio ----------

const listener = (destination, more) => `<jms:listener config-ref="AMQ_Config" destination="${destination}"${more}/>`
const CONSUMERS = (name, destination, from, to, say) =>
  inStudio({ name, before: `<flow name="${name}">\n${listener(destination, ` numberOfConsumers="${from}"`)}\n</flow>`, after: `<flow name="${name}">\n${listener(destination, ` numberOfConsumers="${to}"`)}\n</flow>`, need: [new RegExp(`numberOfConsumers\\s*=\\s*"${to}"`)], say })

const shipmentFlow = (count, handlers) => `<flow name="shipment-scanFlow">
  <jms:listener config-ref="AMQ_Config" destination="SHIPMENT.EVENTS" transactionalAction="ALWAYS_BEGIN">
    <redelivery-policy maxRedeliveryCount="${count}"/>
  </jms:listener>
  <db:update config-ref="Tracking_DB"/>
  <error-handler>
${handlers}
  </error-handler>
</flow>`
const quoteFlow = (attrs, handler) => `<flow name="quote-limitFlow"${attrs}>
  <http:listener config-ref="Checkout_HTTP" path="/quote"/>
  <jms:publish-consume config-ref="AMQ_Config" destination="QUOTE.REQUESTS"/>${handler}
</flow>`
const catalogExport = (path) => `<sftp:write config-ref="Catalog_SFTP" path="${path}"/>
<jms:publish config-ref="AMQ_Config" destination="CATALOG.EXPORT">
  <jms:message>
    <jms:body>${path}</jms:body>
  </jms:message>
</jms:publish>`
const dbConfig = (name, size) => `<db:config name="${name}">
  <db:oracle-connection host="\${db.host}" user="\${db.user}" password="\${secure::db.password}" serviceName="\${db.service}">
    <db:pooling-profile maxPoolSize="${size}" maxWait="5" maxWaitUnit="SECONDS"/>
  </db:oracle-connection>
</db:config>`
const ACTIVATE = '<http:request config-ref="Card_API" method="POST" path="/activations"/>'
const PUBLISH = (to) => `<jms:publish config-ref="AMQ_Config" destination="${to}"/>`
const PRINT = '<http:request config-ref="Printer_API" method="POST" path="/labels"/>'

export const SECOND = {
  'activemq-ack-before-insert': delayed,
  'activemq-durable-subscription': recreate,
  'activemq-no-failover-url': bounded,
  'activemq-poison-redelivered-forever': inStudio({
    name: 'shipment-errors',
    before: shipmentFlow(5, '    <on-error-propagate type="ANY"/>'),
    after: shipmentFlow(40, `    <on-error-continue type="MULE:EXPRESSION">\n      ${PUBLISH('DLQ.SHIPMENT.EVENTS')}\n    </on-error-continue>\n    <on-error-propagate type="ANY"/>`),
    need: [/<on-error-continue\b[^>]*MULE:EXPRESSION[\s\S]*DLQ\.SHIPMENT\.EVENTS/, /<on-error-propagate/, /maxRedeliveryCount\s*=\s*"[2-9]\d"/],
    say: 'add an On Error Continue for MULE:EXPRESSION that publishes to DLQ.SHIPMENT.EVENTS, keep On Error Propagate for the rest, and raise maxRedeliveryCount to 40.',
  }),
  'activemq-message-order-consumers': inStudio({
    name: 'status-update',
    before: '<db:update config-ref="Portal_DB">\n  <db:sql>UPDATE ORDERS SET status = :status WHERE order_id = :id</db:sql>\n</db:update>',
    after: '<db:update config-ref="Portal_DB" queryTimeout="10" queryTimeoutUnit="SECONDS">\n  <db:sql>UPDATE ORDERS SET status = :status WHERE order_id = :id</db:sql>\n</db:update>',
    need: [/queryTimeout\s*=\s*"([5-9]|[12]\d|30)"/],
    say: 'give the Database Update a query timeout of 10 seconds.',
  }),
  'activemq-prefetch-starvation': CONSUMERS('render-listener', 'INVOICE.RENDER', 4, 2, 'set numberOfConsumers to 2, so 2 replicas run 4 renders at most.'),
  'activemq-manual-ack-never-sent': CONSUMERS('tracking-listener', 'TRACK.UPDATES', 1, 4, 'set numberOfConsumers to 4, below the pool of 5.'),
  'activemq-request-reply-timeout': inStudio({
    name: 'quote-limit',
    before: quoteFlow('', ''),
    after: quoteFlow(' maxConcurrency="60"', '\n  <error-handler>\n    <on-error-continue type="JMS:TIMEOUT">\n      <set-payload value="#[{ shipping: \'FLAT_RATE\' }]"/>\n    </on-error-continue>\n  </error-handler>'),
    need: [/maxConcurrency\s*=\s*"60"/, /<on-error-continue\b[^>]*JMS:TIMEOUT/],
    say: 'set maxConcurrency of the flow to 60 and answer JMS:TIMEOUT with the flat rate in an On Error Continue.',
  }),
  'activemq-shared-consumer-queue': inStudio({
    name: 'points-call',
    before: '<http:request config-ref="Points_API" method="POST" path="/points"/>',
    after: "<http:request config-ref=\"Points_API\" method=\"POST\" path=\"/points\">\n  <http:headers>#[{ 'Idempotency-Key': payload.orderId }]</http:headers>\n</http:request>",
    need: [/<http:headers>[\s\S]*Idempotency-Key[\s\S]*orderId/],
    say: 'send the header Idempotency-Key with the order id (payload.orderId) on the POST.',
  }),
  'activemq-giant-message-flow-control': inStudio({
    name: 'catalog-pointer',
    before: catalogExport('/catalog/export.json'),
    after: catalogExport("#['/catalog/export-' ++ vars.exportId ++ '.json']"),
    need: [/<sftp:write\b[^>]*(exportId|now\(\))/, /<jms:body>[\s\S]*(exportId|now\(\)|vars\.)[\s\S]*<\/jms:body>/],
    say: "put the export date in the file name (#['/catalog/export-' ++ vars.exportId ++ '.json']), in the SFTP Write and in the pointer.",
  }),
  'activemq-consumers-exceed-db-pool': inStudio({
    name: 'global',
    before: dbConfig('Inventory_DB', 5),
    after: `${dbConfig('Inventory_DB', 5)}\n${dbConfig('Snapshot_DB', 2)}`,
    need: [/name\s*=\s*"Inventory_DB"/, /name\s*=\s*"Snapshot_DB"[\s\S]*maxPoolSize\s*=\s*"2"/],
    say: 'add a second database config Snapshot_DB with maxPoolSize 2 for the snapshot flow, and keep Inventory_DB.',
  }),
  'activemq-non-persistent-restart': inStudio({
    name: 'giftcard-card-system',
    before: ACTIVATE,
    after: `<try>\n  ${ACTIVATE}\n  <error-handler>\n    <on-error-continue type="HTTP:CONFLICT" when="#[error.errorMessage.payload.code == 'CARD_ALREADY_ACTIVE']">\n      <logger message="Card already active"/>\n    </on-error-continue>\n  </error-handler>\n</try>`,
    need: [/<on-error-continue\b[^>]*HTTP:CONFLICT/, /CARD_ALREADY_ACTIVE/],
    say: 'treat HTTP:CONFLICT with the code CARD_ALREADY_ACTIVE as success, in an On Error Continue around the activation call.',
  }),
  'activemq-properties-dropped-selector': inStudio({
    name: 'order-regions',
    before: PUBLISH('ORDER.ROUTED'),
    after: `<choice>\n  <when expression="#[['NORTH', 'SOUTH'] contains vars.region]">\n    ${PUBLISH('ORDER.ROUTED')}\n  </when>\n  <otherwise>\n    ${PUBLISH('ORDER.UNROUTED')}\n  </otherwise>\n</choice>`,
    need: [/<when\b[^>]*region/i, /NORTH/, /SOUTH/, /<otherwise>[\s\S]*ORDER\.UNROUTED/],
    say: 'add a Choice: NORTH and SOUTH (vars.region) go to ORDER.ROUTED, any other region to ORDER.UNROUTED.',
  }),
  'activemq-ttl-expired-during-outage': inStudio({
    name: 'label-print',
    before: PRINT,
    after: `<db:select config-ref="Orders_DB" target="order">\n  <db:sql>SELECT status, label_printed FROM ORDERS WHERE order_id = :id</db:sql>\n</db:select>\n<choice>\n  <when expression="#[vars.order[0].status != 'CANCELLED' and vars.order[0].label_printed == 0]">\n    ${PRINT}\n  </when>\n</choice>`,
    need: [/<db:select[\s\S]*label_printed[\s\S]*<http:request/, /CANCELLED/, /<when\b/],
    say: 'before the print call select status and label_printed of the order, and print only in a Choice for orders that are not CANCELLED and not printed yet.',
  }),
}

// a stopped application does not run, so there is no relapse to watch: that step goes
const noRelapse = (lab) => {
  const steps = lab.steps.filter((x) => x.id !== 'relapse')
  return { ...lab, steps, answers: Object.fromEntries(steps.flatMap((x, i) => (x.ask ? [[i, x.right]] : []))) }
}

export const OVERRIDES = {
  'activemq-ack-before-insert': noRelapse,
  'activemq-properties-dropped-selector': noRelapse,
}
