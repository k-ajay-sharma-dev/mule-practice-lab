// Chapters 7 to 9 of go-live part 27: the refund ledger on ActiveMQ (a broker address with one host, then a poison refund that
// is redelivered for ever) and the pickup notices on Azure Service Bus (a lock that ends before the work does).
import { ask, sawLogs } from '../../platform-kit.js'
import { AMQ, AMQ_DLQ, AMQ_FAILOVER, AMQ_POISON, AMQ_Q, PICKUPS, pickupBody, RL, SB_NS, SB_Q, SP, TEST_PICKUP } from './base.js'
import { ledgerFixed, ledgerProved, lockFixed, pickupProved, poisonParked, poisonProved, redeliveryFixed, seen, STUDIO } from './checks.js'

export const activemq = [
  {
    title: 'Read the home page of the broker',
    how: `ActiveMQ, ${AMQ}, Home: which node is master now, the history of the broker, and the connections. Then Queues: ${AMQ_Q} has messages waiting and no consumer.`,
    done: (s) => seen(s, `jms:${AMQ}`),
  },
  sawLogs(RL),
  {
    title: `Read the address of ${RL}`,
    how: `Runtime Manager, Production, ${RL}, Settings, Properties: jms.url. Then the history of its deployments: compare the value before last week with the one after.`,
    done: (s) => seen(s, `history:${RL}`),
  },
  ask(
    'Why the listener did not follow the broker',
    `The broker is healthy: amq2 took the lock on the shared store and is master since amq1 was patched. The log of ${RL} says that the listener stopped when the transport to the broker was lost, and no reconnection strategy is set. Why is the app not connected to amq2?`,
    [
      'The slave needs a day to take over from the master',
      'The password of mule-refunds expired at the restart',
      'The queue RETURNS.REFUNDS is full',
      'The address of the app has one host, amq1. A failover list with both hosts is what makes a client follow the master, so the app waits for a node that is down',
    ],
    3,
    'The history of the broker shows that amq2 became master at once, and the queue is not full: it has messages waiting. A wrong password would show as a security error, not as a lost transport. With one host there is nobody to follow the master to.',
  ),
  { ...STUDIO.steps[0].step },
  {
    title: 'Put the failover address into Production',
    how: `Runtime Manager, Production, ${RL}, Settings, Properties: jms.url ${AMQ_FAILOVER}. Apply Changes. The emergency change covers this app. The Studio project holds the same value for the next deploy.`,
    done: ledgerFixed,
  },
  {
    title: 'Watch the listener come back',
    how: `Move the clock 3 minutes. The log of ${RL} says that it is connected to amq2 and books the first refunds in the ledger. Watch the log for the lines after those.`,
    done: ledgerProved,
  },
  {
    title: `Read ${AMQ_Q} again`,
    how: `ActiveMQ, ${AMQ}, Queues, ${AMQ_Q}: the messages that still wait, and for the one at the head its redelivery count. The consumers of the queue show how many messages the app has been given.`,
    done: (s) => seen(s, `jms-dest:${AMQ_Q}`) && (poisonParked(s) || (s.jms?.brokers?.[AMQ]?.queues?.[AMQ_Q]?.messages ?? []).some((m) => m.redeliveries >= 5)),
  },
  ask(
    'Why the refunds behind it wait',
    `Two refunds were booked, three wait, and ${AMQ_POISON} at the head has been delivered more than 90 times. Its amount is 0, so the app cannot read it as a refund. The prefetch of the app is 1. Why do the three behind it wait?`,
    [
      'The broker is slow after the failover',
      'The prefetch of 1 is the bug: it has to be 1000',
      'The refund with the amount 0 fails on every delivery, and jms.maxRedelivery is -1, which means no limit. It never goes to the dead letter queue, so the listener keeps working on it and the messages behind it never get their turn',
      'The dead letter queue does not exist on this broker',
    ],
    2,
    'The policy of the broker has an individual dead letter queue for this queue, so it exists, and it is used once the redelivery limit is passed. A larger prefetch would hand the poison and the others to one consumer and does not remove the loop. The limit is what is missing.',
  ),
  {
    title: 'Give the redelivery a limit',
    how: `Runtime Manager, Production, ${RL}, Settings, Properties: jms.maxRedelivery 3. Apply Changes. Keep jms.redeliveryPolicy.maximumRedeliveries out of the address: when it is there, it wins over this property.`,
    done: redeliveryFixed,
  },
  {
    title: 'See the poison refund parked',
    how: `Move the clock 3 minutes. ${AMQ_Q} is empty, the log books the refunds behind it, and ${AMQ_DLQ} holds ${AMQ_POISON} for the returns team.`,
    done: poisonProved,
  },
  ask(
    `What to do with ${AMQ_POISON}`,
    `${AMQ_POISON} sits in ${AMQ_DLQ}. It has the amount 0, a return of a free sample that the returns system sent as a refund. What is right?`,
    [
      'Delete it, a refund of 0 is nothing',
      'Send it to the queue again after raising the redeliveries',
      'Keep it as evidence, tell the returns team that no refund with the amount 0 must be sent, and alert on the depth of the dead letter queue',
      'Move it to ORDERS.IN, where somebody will read it',
    ],
    2,
    'Deleting hides a fault of the sender, and a resend fails the same way on every delivery. Another queue only moves the problem to someone who does not expect it. The fix belongs at the source, and the dead letter queue needs somebody to look at it.',
  ),
]

export const bus = [
  sawLogs(SP),
  {
    title: 'Read the pickup queue',
    how: `Azure Service Bus from the console menu, ${SB_NS}, Queues, ${SB_Q}: lock duration, max delivery count, and the counts of active and dead-lettered messages. The activity log of the namespace shows who changed the queue and when.`,
    done: (s) => seen(s, `sb-entity:${SB_Q}`),
  },
  ask(
    'What the lock does to each pickup',
    `The listener of ${SP} needs about 40 seconds for each pickup: the SMS and the store system. The lock duration of the queue is 30 seconds and the max delivery count is 5. What happens to a message?`,
    [
      'The broker waits for the complete as long as the work takes',
      'The duplicate detection removes the second SMS',
      'The lock ends while the flow still works, the message is delivered again and the customer gets another SMS, the complete after 40 seconds fails with MessageLockLost, and after 5 deliveries the message is dead-lettered',
      'The message is lost after 30 seconds',
    ],
    2,
    'A message is locked for the lock duration only, and a complete after that is refused. Duplicate detection looks at the message ID when a message is sent, not at a redelivery. Nothing is lost: the message returns to the queue until its delivery count runs out.',
  ),
  {
    title: 'Open the dead letter queue',
    how: `${SB_Q}, Service Bus Explorer, the Dead-letter tab, Peek from start. Open a message and read DeadLetterReason and the delivery count. The log of ${SP} says how many SMS each pickup caused.`,
    done: (s) => seen(s, `sb-dlq:${SB_Q}`),
  },
  {
    title: 'Raise the lock duration',
    how: `${SB_Q}, Properties: Message lock duration above the 40 seconds of the work, for example 2 minutes (the most is 5 minutes). Save changes.`,
    done: lockFixed,
  },
  {
    title: 'Send a test pickup',
    how: `${SB_Q}, Service Bus Explorer, Send messages: Message ID ${TEST_PICKUP}, content type application/json, the body below. Send, then move the clock 3 minutes. The log sends one SMS at delivery count 1 and the queue shows nothing active.`,
    code: pickupBody(TEST_PICKUP, 9),
    done: pickupProved,
  },
  ask(
    'The four dead-lettered pickups',
    `${PICKUPS.join(', ')} are in the dead letter queue, and each customer has already got 5 SMS for them. What do you do with the four messages?`,
    [
      'Re-send them all, so that every customer is notified',
      'Purge them at once, nobody needs them',
      'Raise the max delivery count to 100 so that they come back',
      'Do not re-send: the customers were notified already, and the duplicate detection would drop the same message IDs for an hour anyway. Check with the pickup desk that the orders are ready, purge the dead letters, and write a short apology to the four customers',
    ],
    3,
    'A re-send would add more SMS to a customer who has five. A purge without a check could hide an order that is not on the pickup desk. Raising the count does not touch messages that are in the dead letter queue already.',
  ),
  ask(
    'The lock that came back to 30 seconds',
    'An infrastructure pipeline set the lock duration back to the default of 30 seconds at 05:12, because the queue is declared in its code with no value. What stops this next time?',
    [
      'The queue is declared in the infrastructure code with its lock duration, and a check compares it with the processing time of the listener. Renew the lock in the app for long work, and alert on the dead-lettered messages above 0',
      'Never use infrastructure code for queues',
      'A max delivery count of 1',
      'A shorter SMS call, so that no value matters',
    ],
    0,
    'The pipeline did what its code said. The value that matters has to be in the code, with a check that ties it to the work. A max delivery count of 1 would dead-letter every message at the first problem.',
  ),
]
