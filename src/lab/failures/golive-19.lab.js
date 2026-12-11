// The guided lab p-golive-19: Production failures of the databases and the messaging of the live Brightmart landscape.
// See platform-labs.js for the shape of a lab.
//
// It starts from the solved state of part 16 (everything live in Production, built lazily from golive.lab.js) and puts one bad
// night on top of it: nine failures in SQL Server, Oracle, Kafka, Anypoint MQ, ActiveMQ and Azure Service Bus, each one found
// in the console of its own system, with two chains where the first fix shows the second.
import { addMonAlert, advance, mark, MINUTE, stopApp } from '../platform.js'
import { ask, OPS } from '../platform-kit.js'
import { setTopicConfig } from '../platform-kafka.js'
import { moveBack } from '../platform-mq.js'
import { killSession, runSql } from '../platform-db.js'
import { explorerSend, updateEntity } from '../platform-servicebus.js'
import { closeTicket, toReview } from '../platform-release.js'
import { LABS as GOLIVE } from './golive.lab.js'
import { editApp } from './golive-18/base.js'
import {
  AMQ, AMQ_FAILOVER, AMQ_Q, CE, CHANGE, inject, K_CLUSTER, K_GROUP, K_TOPIC, LEGACY, light, OE, OH, ORA, ORA_USER, pickupBody, RL, RQ, RQ_DLQ, RQ_QUEUE, SB_NS, SB_Q, SECRET, SP, TEST_PICKUP, VAULT,
} from './golive-19/base.js'
import { alertsClear, closed, mqSecret, settleFacts, STUDIO } from './golive-19/checks.js'
import { activemq, bus } from './golive-19/ch-amq-sb.js'
import { dlq, kafka, mq } from './golive-19/ch-kafka-mq.js'
import { oracle, pool, sql } from './golive-19/ch-sql-oracle.js'

const saved = (s) => JSON.parse(JSON.stringify(s))
let SOLVED = null
// part 16 solved, played once: the first start of the lab takes a few seconds
const part16 = () => {
  if (!SOLVED) {
    const l = GOLIVE.find((x) => x.id === 'p-golive-16')
    SOLVED = saved(l.solve(saved(l.start())))
  }
  return SOLVED
}

const closing = [
  {
    title: 'Let the alerts of the night clear',
    how: 'Move the clock 6 minutes. Monitoring, Alerts, Production: the alerts of carrier-events-sys-api and refund-ledger-sys-api are OK again.',
    done: alertsClear,
  },
  ask(
    'What the nine causes have in common',
    'Nine causes in one night: a secret version, a locked user, a reporting session, a topic setting, a client secret, a dead letter queue, a broker address, a redelivery limit and a lock duration. What do most of them share, and what catches them early?',
    [
      'They are bugs in the Mule flows, so more MUnit tests are the answer',
      'They are random and nothing helps',
      'Each one is a value in a system next to the app (a vault, a broker, a database, a queue) that a job, a pipeline or a person changed without the apps that depend on it knowing. A test order or message that crosses every path each minute, an alert on every integration app, and a check of the few values that matter after each change show them within minutes',
      'They only happen at night, so changes should be frozen at night',
    ],
    2,
    'A flow is tested before it ships, and these values change underneath it. The defence is the same for all nine: write down the values that matter, check them after every change, and watch the business path with something that runs all the time.',
  ),
  {
    title: 'Close the emergency change with the review',
    how: `Change board, ${CHANGE}, Move to Review. Close code Successful with issues. Close notes: the nine causes, the fix of each, and one prevention for each (at least 60 characters). Close change.`,
    done: closed,
  },
]

const STEPS = [
  { title: 'Read the reports of the morning', how: 'Open the Inbox from the menu under Lab tools. Six reports came in since 05:40 and some of them hide two causes. The emergency change CHG0041301 covers the apps of this morning.', done: (s) => Boolean(s.seen?.inbox) },
  ...sql,
  ...oracle,
  ...pool,
  ...kafka,
  ...mq,
  ...dlq,
  ...activemq,
  ...bus,
  ...closing,
]
const ANSWERS = Object.fromEntries(STEPS.map((x, i) => [i, x.right]).filter(([i]) => STEPS[i].ask))

const lab = {
  id: 'p-golive-19',
  group: 'Brightmart go-live',
  title: 'Go-live part 27: Production failures of the databases and the messaging',
  minutes: 150,
  scenario: `A bad Thursday night after the go-live. Brightmart is live in Production and ${OPS} has six reports: the order history has stopped, the pick screens in Dublin are quiet, the carriers' scans are refused, the refunds of the returns portal are not booked, the refund ledger gets nothing, and customers get the pickup text five times. The causes sit in the systems behind the System APIs: SQL Server and its vault, Oracle, Kafka, Anypoint MQ, ActiveMQ and Azure Service Bus. Find each cause in the console where its evidence is, fix it with the smallest change, prove it, and say how it is prevented. An emergency change covers the apps. Some causes hide behind others: the first fix shows the second.`,
  start() {
    return STUDIO.start(inject(part16()))
  },
  steps: STEPS,
  // what the events and the newest log lines showed is kept as a fact once it was true (see checks.js)
  settle: settleFacts,
  why: 'A failure of a database or a broker is read from the app outward: the log of the System API names what its connector got back, and each answer points to a different side. Login failed means that the database is up and refused the password. A lag of 0 with quiet screens means that nothing is arriving, not that the consumers are stuck. A 401 invalid_client is a secret that the broker no longer knows. A listener that stopped with a lost transport is an address that cannot follow a master. A message delivered again and again with no limit blocks the ones behind it, and a lock that ends before the work does gives duplicates and then dead letters. The fix is as small as the cause and is done under a change. The prevention is the same for all of them: keep the values that matter in version control, check them after every change, put an alert on every integration app, and let a test message cross each path all the time.',
  docs: 'https://docs.mulesoft.com/runtime-manager/monitoring',
  solve(start) {
    const keys = ['inbox', `logs:${OH}`, `vault:${VAULT}`, `logs:${CE}`, `logs:${LEGACY}`, `db-activity:${ORA}`, `logs:${OE}`, `kafka:${K_CLUSTER}`, `kafka-topic:${K_TOPIC}`, `kafka-group:${K_GROUP}`, `logs:${RQ}`, `mq:${RQ_QUEUE}`, `mq:${RQ_DLQ}`, `jms:${AMQ}`, `logs:${RL}`, `history:${RL}`, `jms-dest:${AMQ_Q}`, `logs:${SP}`, `sb-entity:${SB_Q}`, `sb-dlq:${SB_Q}`]
    let s = keys.reduce((x, k) => mark(x, k), start)
    // 1. the order history reads the earlier version of the secret
    s = editApp(s, OH, { props: { 'kv.secret.version': s.systems.vaults[VAULT].secrets[SECRET].versions[0].id } })
    s = advance(s, 6 * MINUTE)
    // 2. the forgotten copy is stopped, the user is unlocked
    s = stopApp(s, LEGACY)
    s = runSql(s, ORA, `ALTER USER ${ORA_USER} ACCOUNT UNLOCK`).state
    s = advance(s, 4 * MINUTE)
    // 3. the reporting session is killed, the query timeout is back
    const blocker = s.databases.servers[ORA].sessions.find((x) => x.kind === 'console' && x.login === 'MULE_REPORT')
    s = killSession(s, ORA, blocker.id).state
    s = editApp(s, CE, { props: { 'db.queryTimeout': '5' } })
    s = advance(s, 3 * MINUTE)
    // 4. the topic wants two in sync replicas again
    s = setTopicConfig(s, K_CLUSTER, K_TOPIC, 'min.insync.replicas', '2').state
    s = addMonAlert(s, { title: 'order-events-sys-api failed in Production', resource: 'Application', name_: OE, metric: 'Message Error Count', severity: 'High', operator: 'Above', threshold: 0, minutes: 1, recipients: 'warehouse-oncall@brightmart.example' })
    s = advance(s, 3 * MINUTE)
    // 5. the client secret of the returns queue
    s = editApp(s, RQ, { secrets: { 'mq.clientSecret': mqSecret(s) } })
    s = advance(s, 3 * MINUTE)
    // 6. the three refunds of the dead letter queue are sent again
    const ids = s.queues.find((q) => q.name === RQ_DLQ).messages.filter((m) => !/twelve/.test(m.body)).map((m) => m.id)
    s = advance(moveBack(s, RQ_DLQ, RQ_QUEUE, ids), 2 * MINUTE)
    // 7 and 8. the broker address, then the redelivery limit
    s = STUDIO.solve(s)
    s = editApp(s, RL, { props: { 'jms.url': AMQ_FAILOVER } })
    s = advance(s, 3 * MINUTE)
    s = editApp(s, RL, { props: { 'jms.maxRedelivery': '3' } })
    s = advance(s, 3 * MINUTE)
    // 9. the lock of the pickup queue, and a test pickup
    s = updateEntity(s, SB_NS, SB_Q, { lockMs: 120000 })
    s = explorerSend(s, SB_NS, SB_Q, { body: pickupBody(TEST_PICKUP, 9), messageId: TEST_PICKUP, contentType: 'application/json', subject: 'PickupReady' }).state
    s = advance(s, 3 * MINUTE)
    s = advance(s, 6 * MINUTE)
    s = toReview(s, CHANGE).state
    return light(closeTicket(s, CHANGE, 'Successful with issues', 'Nine causes: the rotated secret of the order history, the user locked by a forgotten copy, the reporting session with no query timeout, the topic setting after a broker loss, the regenerated client secret, the dead letters of last night, the one host broker address, the endless redelivery and the lock duration of the pickup queue. Each one fixed with the smallest change and proved. Prevention: values in version control, an alert per app, a test message on every path.').state)
  },
  answers: ANSWERS,
}

export const LABS = [lab]
