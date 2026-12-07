// Production incidents of the anypointmq failures: what is done in the consoles. The contract is in ./index.js.
import { bindQueue, setQueue } from '../platform-mq.js'
import { replicas, queue, seedQueues, mqRedrive, mqDelete } from './kit.js'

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

export const OVERRIDES = {}
