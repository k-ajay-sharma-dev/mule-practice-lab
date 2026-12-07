// Production incidents of the anypointmq failures: what is done in the consoles. The contract is in ./index.js.
import { bindQueue, createQueue, setQueue } from '../platform-mq.js'
import { app, apply, mqDelete, mqRedrive, prop, queue, replicas, running, seedQueues } from './kit.js'
import { inStudio } from './second.js'

export const QUICK = {
  'anypointmq-concurrency-left-at-one': replicas(1, 6),
  'anypointmq-outage-fills-dlq': mqRedrive('orders-dlq', 'orders-queue'),
  'anypointmq-poison-loop': mqDelete('orders-queue', { order: 'O-7002', total: 'twelve' }, { order: 'O-7001', total: 42 }),
  'anypointmq-skipped-branch-no-ack': mqDelete('orders-dlq', { order: 'O-7002', test: true }, { order: 'O-7001', test: false }),
}

// the queue settings of Anypoint MQ are the fix, made in MQ and not in the application
const DAY = 86400000
const mqSetting = (seed, how, done, solve) => ({ where: 'MQ', seed, how: () => how, done, solve })
const queueNamed = (s, name) => s.queues.find((q) => q.name === name)
export const FIX = {
  'anypointmq-poison-loop': mqSetting(
    (s) => seedQueues(s, [queue('orders-dlq')]),
    'MQ: edit the settings of orders-queue. Assign the dead letter queue orders-dlq with 5 delivery attempts.',
    (s) => queueNamed(s, 'orders-queue')?.dlq === 'orders-dlq' && Number(queueNamed(s, 'orders-queue').attempts) <= 10,
    (s) => setQueue(s, 'orders-queue', { dlq: 'orders-dlq', attempts: 5 }),
  ),
  'anypointmq-ttl-expired-prices': mqSetting(
    (s) => seedQueues(s, [queue('price-dlq'), queue('price-queue', { ttl: 3600000, dlq: 'price-dlq', attempts: 5 })]),
    'MQ: edit price-queue. Its Default TTL must outlive the longest freeze of the web shop: 3 days.',
    (s) => queueNamed(s, 'price-queue')?.ttl >= 3 * DAY,
    (s) => setQueue(s, 'price-queue', { ttl: 3 * DAY }),
  ),
  'anypointmq-exchange-missing-binding': mqSetting(
    (s) => {
      seedQueues(s, ['inventory-queue', 'billing-queue', 'loyalty-queue'].map((n) => queue(n)))
      s.exchanges = [...(s.exchanges ?? []), { name: 'order-events', encrypted: true, bindings: ['inventory-queue', 'billing-queue'] }]
    },
    'MQ: open the message exchange order-events and bind loyalty-queue to it.',
    (s) => s.exchanges?.find((x) => x.name === 'order-events')?.bindings.includes('loyalty-queue') ?? false,
    (s) => bindQueue(s, 'order-events', 'loyalty-queue'),
  ),
}

// ---------- the second problem ----------

// a property that must not be readable: the Protect button of its row in Runtime Manager
const protect = (key, value) => ({
  where: 'Runtime Manager',
  how: (f) => `Runtime Manager, ${f.app}, Settings, Properties: protect ${key} (the Protect button of its row) and Apply Changes.`,
  seed: (s, f) => void (app(s, f).props = { ...app(s, f).props, [key]: value }),
  done: (s, f) => Boolean(app(s, f)?.secrets?.[key]) && !(key in app(s, f).props) && running(s, f),
  solve: (s, f) => {
    const { [key]: plain, ...props } = app(s, f).props
    return apply(s, f, { props, secrets: { ...app(s, f).secrets, [key]: plain ?? value } })
  },
})

// Studio, where the cause was fixed by a queue setting: no jar is built from a fixed incident file, so the deployed jar
// must be the one of the last commit and that commit must hold the change
const afterSetting = (action) => ({
  ...action,
  built: undefined,
  done: (s, f) => {
    const p = s.studio.find((x) => x.name === f.app)
    return Boolean(p?.jar) && app(s, f)?.jar === p.jar && action.built(p.files) && running(s, f)
  },
})

const ACK = '<anypoint-mq:ack config-ref="Anypoint_MQ" ackToken="#[attributes.ackToken]"/>'

export const SECOND = {
  'anypointmq-ack-timeout-duplicates': prop('mq.ackTimeoutMinutes', '10', '3'),
  'anypointmq-concurrency-left-at-one': prop('mq.maxConcurrency', '16', '6'),
  'anypointmq-wrong-environment-client': protect('mule.key', 'lab-example-key-16'),
  'anypointmq-poison-loop': mqSetting(
    (s) => void (queueNamed(s, 'orders-dlq').ttl = 2 * DAY),
    'MQ: edit the settings of orders-dlq. A dead letter queue has its own Message TTL: set it to 14 days, so a message is still there after a long weekend.',
    (s) => queueNamed(s, 'orders-dlq')?.ttl >= 14 * DAY,
    (s) => setQueue(s, 'orders-dlq', { ttl: 14 * DAY }),
  ),
  'anypointmq-fifo-order-lost': mqSetting(
    (s) => seedQueues(s, [queue('shipments.fifo', { type: 'FIFO queue' })]),
    'MQ: add the FIFO queue shipments-dlq.fifo. Then edit shipments.fifo and assign it as the Dead Letter Queue with 3 delivery attempts.',
    (s) => {
      const q = queueNamed(s, 'shipments.fifo')
      return Boolean(q?.dlq && queueNamed(s, q.dlq)) && Number(q.attempts) <= 5
    },
    (s) => setQueue(createQueue(s, { name: 'shipments-dlq.fifo', fifo: true, ttl: 14 * DAY, lockTtl: 120000 }), 'shipments.fifo', { dlq: 'shipments-dlq.fifo', attempts: 3 }),
  ),
  'anypointmq-auto-ack-loss': inStudio({
    name: 'orders-post',
    before: `<http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>\n${ACK}`,
    after: `<idempotent-message-validator idExpression="#[payload.orderId]" objectStore="posted-orders"/>\n<http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>\n${ACK}`,
    need: [/<idempotent-message-validator\b[^>]*payload\.order/, /<idempotent-message-validator[\s\S]*<http:request/, /objectStore/],
    say: 'before the HTTP Request add an Idempotent Message Validator with idExpression #[payload.orderId] and the object store posted-orders.',
  }),
  'anypointmq-message-too-large': inStudio({
    name: 'catalog-consume',
    before: `<s3:get-object config-ref="ClaimCheck_S3" bucketName="#[payload.bucket]" key="#[payload.key]"/>\n<http:request config-ref="Shop_API" method="PUT" path="/catalog"/>`,
    after: `<s3:get-object config-ref="ClaimCheck_S3" bucketName="#[payload.bucket]" key="#[payload.key]">\n  <repeatable-file-store-stream/>\n</s3:get-object>\n<foreach collection="#[payload.products]">\n  <http:request config-ref="Shop_API" method="PUT" path="/catalog"/>\n</foreach>`,
    need: [/repeatable-file-store-stream/, /<foreach\b[\s\S]*<http:request/],
    say: 'give S3 Get Object a repeatable-file-store-stream and put the HTTP Request in a For Each over #[payload.products].',
  }),
  'anypointmq-outage-fills-dlq': inStudio({
    name: 'orders-drain',
    before: `<flow name="orders-drainFlow">\n  <anypoint-mq:subscriber config-ref="Anypoint_MQ" destination="orders-queue" acknowledgementMode="MANUAL"/>\n  <http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>\n  ${ACK}\n</flow>`,
    after: `<flow name="orders-drainFlow" maxConcurrency="5">\n  <anypoint-mq:subscriber config-ref="Anypoint_MQ" destination="orders-queue" acknowledgementMode="MANUAL"/>\n  <http:request config-ref="WMS_API" method="POST" path="/v1/orders"/>\n  ${ACK}\n</flow>`,
    need: [/<flow\b[^>]*maxConcurrency\s*=\s*"([2-9]|10)"/],
    say: 'set maxConcurrency of the flow to 5, under the 10 calls the warehouse API takes.',
  }),
  'anypointmq-publish-lost-after-commit': inStudio({
    name: 'orders-outbox',
    before: `<db:select config-ref="Orders_DB" transactionalAction="ALWAYS_JOIN">\n  <db:sql>SELECT TOP 100 order_id FROM order_outbox WHERE status = 'NEW' ORDER BY id</db:sql>\n</db:select>`,
    after: `<db:select config-ref="Orders_DB" transactionalAction="ALWAYS_JOIN">\n  <db:sql>SELECT TOP 100 order_id FROM order_outbox WITH (UPDLOCK, READPAST) WHERE status = 'NEW' ORDER BY id</db:sql>\n</db:select>`,
    need: [/UPDLOCK/i, /READPAST/i],
    say: 'in the SELECT of the outbox add WITH (UPDLOCK, READPAST) after the table name, so each replica takes its own rows.',
  }),
  'anypointmq-ttl-expired-prices': afterSetting(
    inStudio({
      name: 'price-write',
      before: `<db:update config-ref="Shop_DB">\n  <db:sql>UPDATE products SET price = :price, version = :version WHERE product_id = :id</db:sql>\n</db:update>`,
      after: `<db:update config-ref="Shop_DB">\n  <db:sql>UPDATE products SET price = :price, version = :version WHERE product_id = :id AND version &lt; :version</db:sql>\n</db:update>`,
      need: [/WHERE[\s\S]*version\s*(&lt;|<)\s*:version/i],
      say: 'add the condition AND version &lt; :version to the UPDATE, so an older message changes no row.',
    }),
  ),
  'anypointmq-exchange-missing-binding': afterSetting(
    inStudio({
      name: 'loyalty-points',
      before: `<http:request config-ref="Loyalty_API" method="POST" path="/points"/>\n${ACK}`,
      after: `<choice>\n  <when expression="#[payload.eventType == 'ORDER_PLACED']">\n    <http:request config-ref="Loyalty_API" method="POST" path="/points"/>\n  </when>\n</choice>\n${ACK}`,
      need: [/<when\b[^>]*eventType[^>]*ORDER_PLACED/, /<\/choice>[\s\S]*anypoint-mq:ack|<otherwise>[\s\S]*anypoint-mq:ack/],
      say: 'put the HTTP Request in a Choice when payload.eventType is ORDER_PLACED, and keep the ack after the Choice.',
    }),
  ),
  'anypointmq-binary-label-corrupted': inStudio({
    name: 'labels-consume',
    before: `<http:request config-ref="Print_API" method="POST" path="/print"/>`,
    after: `<choice>\n  <when expression="#[payload.encoding == 'base64']">\n    <http:request config-ref="Print_API" method="POST" path="/print"/>\n  </when>\n  <otherwise>\n    <http:request config-ref="Carrier_API" method="GET" path="#['/labels/' ++ payload.shipment]"/>\n    <http:request config-ref="Print_API" method="POST" path="/print"/>\n  </otherwise>\n</choice>`,
    need: [/<when\b[^>]*payload\.encoding/, /<otherwise>[\s\S]*<http:request/],
    say: "add a Choice: when payload.encoding is 'base64' print the label, otherwise first get it again with GET /labels/{shipment} on Carrier_API.",
  }),
  'anypointmq-skipped-branch-no-ack': inStudio({
    name: 'orders-route',
    before: `<choice>\n  <when expression="#[payload.test == true]">\n    ${ACK}\n  </when>\n</choice>`,
    after: `<choice>\n  <when expression="#[upper(payload.test as String default 'false') == 'TRUE']">\n    ${ACK}\n  </when>\n</choice>`,
    need: [/(upper|lower)\([^\]]*payload\.test[^\]]*==[^\]]*true/i],
    say: "change the when expression so that true, \"true\" and \"TRUE\" match: upper(payload.test as String default 'false') == 'TRUE'.",
  }),
}

export const OVERRIDES = {}
