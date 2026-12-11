// The guided lab p-golive-24: Production failures of FIFO queues, SQL Server locks, bulk loads and Kafka rebalances.
// See platform-labs.js for the shape of a lab.
//
// It starts from the solved state of part 24 (everything live in Production, built lazily from golive.lab.js) and puts one bad
// night on top of it: seven failures in Anypoint MQ, SQL Server and Kafka, each one found in the console of its own system, with
// three chains where the first fix shows the second. The apps are variants of the live apps (golive-24/pkgs.js) and the
// engine produces the logs and the screens.
import { addMonAlert, advance, mark, MINUTE, runNow } from '../platform.js'
import { ask, OPS } from '../platform-kit.js'
import { setQueue } from '../platform-mq.js'
import { killSession } from '../platform-db.js'
import { closeTicket, toReview } from '../platform-release.js'
import { LABS as GOLIVE } from './golive.lab.js'
import { CHANGE, editApp, FIFO, FIFO_DLQ, inject, K_CLUSTER, K_GROUP, K_TOPIC, light, OH, RQ, SF, SQL, WE } from './golive-24/base.js'
import { alertsClear, closed, settleFacts } from './golive-24/checks.js'
import { LOAD } from './golive-24/pkgs.js'
import { ack, fifo } from './golive-24/ch-mq.js'
import { blocking, bulk, deadlock } from './golive-24/ch-sql.js'
import { poison, rebalance } from './golive-24/ch-kafka.js'

const saved = (s) => JSON.parse(JSON.stringify(s))
let SOLVED = null
// part 24 solved, played once: the first start of the lab takes a few seconds
const part16 = () => {
  if (!SOLVED) {
    const l = GOLIVE.find((x) => x.id === 'p-golive-16')
    SOLVED = saved(l.solve(saved(l.start())))
  }
  return SOLVED
}

const intro = {
  title: 'Read the reports of the morning',
  how: 'Open the Inbox from the menu under Lab tools. Five reports came in since 06:10 and some of them hide two causes. The emergency change CHG0041333 covers the apps of this morning.',
  done: (s) => Boolean(s.seen?.inbox),
}

const closing = [
  {
    title: 'Let the alerts of the night clear',
    how: `Move the clock 6 minutes. Monitoring, Alerts, Production: the alerts of ${OH}, ${RQ} and ${WE} are OK again.`,
    done: alertsClear,
  },
  ask(
    'What the seven causes have in common',
    'Seven causes in one night: a poison message in a queue group, a lock that ends before the work does, an open transaction, two writers in opposite order, one transaction for a whole file, a batch longer than the poll interval and a record that cannot be read. What do they share, and what catches them early?',
    [
      'They are bugs of the Mule flows, so more MUnit tests are the answer',
      'Each is a limit or a scope that was right for a small load and is wrong for the real one: a group, a lock, a transaction, a batch. A test with the real amount of data, a dead letter queue or topic on every path, short transactions, alerts on slowness as well as on errors, and a look at the numbers of a new job in its first night show them in minutes',
      'They happen only at night, so changes should be frozen at night',
      'They are random and nothing helps',
    ],
    1,
    'The flows did what they were told. What failed is the size of something around them: a group of one, a lock of 2 minutes, a transaction for 120,000 rows, a batch of 500 events. Each is a number that can be written down and tested before the first night.',
  ),
  {
    title: 'Close the emergency change with the review',
    how: `Change board, ${CHANGE}, Move to Review. Close code Successful with issues. Close notes: the seven causes, the fix of each, and one prevention for each (at least 60 characters). Close change.`,
    done: closed,
  },
]

// the right answer of a question does not always sit in the same place: each question gets its own order of the options
const ORDERS = [[1, 3, 0, 2], [2, 0, 3, 1], [3, 2, 1, 0], [0, 1, 2, 3]]
let turn = 0
const mixed = (step) => {
  if (!step.ask) return step
  const order = ORDERS[turn++ % ORDERS.length]
  return { ...step, options: order.map((k) => step.options[k]), right: order.indexOf(step.right) }
}
const STEPS = [intro, ...fifo, ...ack, ...blocking, ...deadlock, ...bulk, ...rebalance, ...poison, ...closing].map(mixed)
const ANSWERS = Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask))

const lab = {
  id: 'p-golive-24',
  group: 'Brightmart go-live',
  title: 'Go-live part 32: Production failures of FIFO queues, SQL Server locks, bulk loads and Kafka rebalances',
  minutes: 160,
  scenario: `A bad Friday night after the go-live. Brightmart is live in Production and ${OPS} has five reports: the stock table of the morning is empty, the refunds of the returns portal have stopped and some are booked twice, the status of orders cannot be changed, the pick lists of Dublin are an hour behind and repeat themselves, and one aisle gets nothing at all. The causes sit in the queues and databases behind the System APIs: an Anypoint MQ FIFO queue, SQL Server and a Kafka consumer group. Find each cause in the console where its evidence is, fix it with the smallest change, prove it, and say how it is prevented. An emergency change covers the apps. Some causes hide behind others: the first fix shows the second.`,
  start() {
    return inject(part16())
  },
  steps: STEPS,
  // what the logs, the events and the newest calls showed is kept as a fact once it was true (see checks.js)
  settle: settleFacts,
  why: 'A failure of a queue, a database or a consumer group is read from the app outward, and the number that is wrong is usually a size: a group, a lock, a transaction, a batch. A FIFO queue lets one message of a group be in flight, so a message that cannot be read holds its whole group, and a Message Group ID for each customer keeps the damage small. A lock that ends before the work does gives a second delivery, so the acknowledgement timeout has to be longer than the slowest normal work, and the work has to be safe to repeat. A transaction holds its locks and its log until it ends, so it must never wait for another system, and two writers have to take the same tables in the same order. A load is cut into blocks with a transaction each, so one bad row costs one block. A consumer must finish a batch inside max.poll.interval.ms or the group removes it and the work comes again, and a record that cannot be read goes to a dead letter topic and not into a loop. The fix is as small as the cause and is done under a change. The prevention is a number written down and tested, a dead letter queue or topic on every path, and alerts on slowness as well as on errors.',
  docs: 'https://docs.mulesoft.com/mq/mq-queues',
  solve(start) {
    const keys = ['inbox', `logs:${RQ}`, `mq:${FIFO}`, `mq:${FIFO_DLQ}`, `logs:${OH}`, `db:${SQL}`, `db-activity:${SQL}`, `db-deadlock:${SQL}`, `logs:${SF}`, `schedules:${SF}`, `logs:${WE}`, `kafka:${K_CLUSTER}`, `kafka-group:${K_GROUP}`, `kafka-topic:${K_TOPIC}`]
    let s = keys.reduce((x, k) => mark(x, k), start)
    // each action is followed by the settle of the lab, as the console does
    const go = (fn) => {
      s = settleFacts(fn(s))
    }
    // 1. the FIFO queue: a dead letter queue, then a group for each customer
    go((x) => setQueue(x, FIFO, { dlq: FIFO_DLQ, attempts: 3 }))
    go((x) => advance(x, 10 * MINUTE))
    go((x) => editApp(x, RQ, { props: { 'mq.messageGroupId': '#[payload.customerId]' } }))
    go((x) => advance(x, 6 * MINUTE))
    // 2. the lock of the queue, then an idempotent booking
    go((x) => setQueue(x, FIFO, { lockTtl: 5 * MINUTE }))
    go((x) => advance(x, 6 * MINUTE))
    go((x) => editApp(x, RQ, { props: { 'booking.idempotent': 'true' } }))
    // 3. the open transaction: the session is killed, the export moves behind the commit
    const held = s.databases.servers[SQL].sessions.find((x) => x.kind === 'app' && x.hold)
    go((x) => killSession(x, SQL, held.id).state)
    go((x) => editApp(x, OH, { props: { 'tx.remoteCall': 'outside', 'db.queryTimeout': '5' } }))
    go((x) => advance(x, 12 * MINUTE))
    // 4. the deadlock: one order of the tables, a retry for the victim, an alert on slowness
    go((x) => editApp(x, OH, { props: { 'archive.lockOrder': 'orders-then-lines' } }))
    go((x) => editApp(x, OH, { props: { 'retry.on': '1205', 'retry.max': '3', 'retry.waitMs': '500' } }))
    go((x) => advance(x, 6 * MINUTE))
    go((x) => addMonAlert(x, { title: 'order-history-sys-api is slow in Production', resource: 'Application', name_: OH, metric: 'Average Response Time', severity: 'High', operator: 'Above', threshold: 5000, minutes: 2, recipients: 'orders-oncall@brightmart.example' }))
    // 5. the bulk load: blocks, a transaction for each, a fallback for the bad row
    go((x) => editApp(x, SF, { props: { 'bulk.size': '1000', 'tx.scope': 'per-block', 'bulk.fallback': 'row-by-row' } }))
    go((x) => runNow(x, SF, LOAD))
    // 6. the rebalance loop: a batch that fits the interval
    go((x) => editApp(x, WE, { props: { 'kafka.maxPollRecords': '50' } }))
    go((x) => advance(x, 6 * MINUTE))
    // 7. the record that cannot be read goes to the dead letter topic
    go((x) => editApp(x, WE, { props: { 'kafka.onDeserializeError': 'dlt' } }))
    go((x) => advance(x, 4 * MINUTE))
    go((x) => advance(x, 6 * MINUTE))
    go((x) => toReview(x, CHANGE).state)
    return light(closeTicket(s, CHANGE, 'Successful with issues', 'Seven causes: the return that could not be read in the default group of the FIFO queue, the lock of 2 minutes against a booking of 150 seconds, the archive transaction that waited for the export, the two writers that took two tables in opposite order, the one block and one transaction of the stock load, the batch of 500 events against a poll interval of 5 minutes and the binary record on partition 2. Each fixed with the smallest change and proved. Prevention: a dead letter queue and topic on every path, a group for each customer, idempotent bookings, short transactions, a slowness alert, blocks of a few thousand rows and a smaller batch.').state)
  },
  answers: ANSWERS,
}

export const LABS = [lab]
