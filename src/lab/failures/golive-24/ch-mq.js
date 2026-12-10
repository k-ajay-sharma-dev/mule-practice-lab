// Chapters 1 and 2 of go-live part 24: the returns on a FIFO Anypoint MQ queue. A return request that cannot be read holds back
// its message group, which is the default group of the whole queue (a dead letter queue and a Message Group ID per customer fix
// it). When the queue flows again, the refunds that take longer than the lock of the queue are booked twice (the acknowledgement
// timeout fixes it, an idempotent booking protects it). Evidence is in the logs of the app and in the queue pages.
import { ask, sawLogs } from '../../platform-kit.js'
import { FIFO, FIFO_DLQ, RQ } from './base.js'
import { ackFixed, dlqFixed, groupFixed, idemFixed, latched, seen } from './checks.js'

export const fifo = [
  sawLogs(RQ),
  {
    title: 'Read the FIFO queue',
    how: `MQ, Destinations, ${FIFO}, Details: Messages in flight, Messages ready, the Default Acknowledgment Timeout and the Dead Letter Queue. Then Message Browser, Get Messages, and read what the browser says.`,
    done: (s) => seen(s, `mq:${FIFO}`),
  },
  ask(
    'Why the returns behind it wait',
    `The log of ${RQ} says that message m-p1 fails again and again with MULE:EXPRESSION: it cannot read the amount "twelve euro". ${FIFO} has 1 message in flight and more than 60 ready, and nothing is acknowledged since 04:52. Get Messages shows no message at all. Why do the 60 wait?`,
    [
      'The queue is full and refuses the Subscriber',
      'A FIFO queue gives one message of a message group at a time. The portal sends no Message Group ID, so every return is in the default group, and the failed message m-p1 is in flight with a lock that grows with each delivery. Everything behind it in the group waits, and the browser has nothing to show',
      'The Subscriber is stopped, so the messages wait for the next deployment',
      'A colleague has the messages open in the Message Browser and holds their lock',
    ],
    1,
    'A full queue would refuse new messages, and the log shows that the Subscriber is running and takes the message. FIFO keeps the order inside a group by letting one message of the group be in flight. A message that fails comes back after a longer wait each time, and until it is acknowledged or moved, the group does not go on.',
  ),
  ask(
    'What to do with the message that cannot be read',
    'About 60 returns wait behind m-p1, and 20 of them are refunds that customers have asked for. What is the right way to get them moving?',
    [
      'Purge the queue. The portal sends the returns again later',
      'Raise the delivery attempts to 1000, so that the message gets through in the end',
      'Give the FIFO queue a FIFO dead letter queue with a few delivery attempts. After the attempts the message goes there, the group goes on, and the portal team corrects the amount',
      'Create a standard queue as the dead letter queue, because it is more familiar',
    ],
    2,
    'A purge deletes the 60 good returns too. A message that cannot be read fails the same way at attempt 1000. A dead letter queue has the type of its source queue, so a standard queue is refused, and a FIFO dead letter queue keeps the failed message for a person to correct.',
  ),
  {
    title: 'Give the queue a dead letter queue',
    how: `MQ, Destinations, ${FIFO}, Details, Edit settings: Dead Letter Queue Name ${FIFO_DLQ} (it is a FIFO queue and exists already), Delivery attempts before reroute 3, Save. The emergency change CHG0041333 covers the returns app.`,
    done: dlqFixed,
  },
  {
    title: 'See the group move again',
    how: `Move the clock 10 minutes. The lock of m-p1 ends, it is delivered once more and goes to ${FIFO_DLQ}. ${FIFO} shows 0 messages in flight and 0 ready, and the log of ${RQ} books the returns that waited.`,
    done: (s) => latched(s, 'parked'),
  },
  ask(
    'Which Message Group ID',
    'One bad message held the whole queue because every return is in one group. The portal can set the Message Group ID of each return. Which value is right?',
    [
      'One fixed value for every return, so the order of all returns is kept',
      'A new random value for each return, so that nothing ever waits',
      'The customer ID. The returns of one customer stay in order, the returns of different customers go on at the same time, and a failed message holds only its own customer',
      'The name of the queue',
    ],
    2,
    'One value for everything is what the default group already is. A random value gives up the order that a FIFO queue is chosen for. The customer is the unit that needs an order, so it is the unit of the group, and a failure stays small.',
  ),
  {
    title: 'Send a group for each customer',
    how: `Runtime Manager, Production, ${RQ}, Settings, Properties: mq.messageGroupId #[payload.customerId]. Apply Changes. The portal part of the app sets it on its Publish operation.`,
    done: groupFixed,
  },
  {
    title: 'See the groups',
    how: `Move the clock 6 minutes. The log of ${RQ} says that the next run published one Message Group ID for each customer (C-7, C-9, C-11, C-14).`,
    done: (s) => latched(s, 'groups'),
  },
]

export const ack = [
  {
    title: 'Read the refunds that were booked twice',
    how: `Runtime Manager, Production, ${RQ}, Logs: the lines "was delivered again (Delivery Count 2) to replica 2" and "a second time". Then MQ, Destinations, ${FIFO}, Details: the Default Acknowledgment Timeout.`,
    done: (s) => latched(s, 'dupes') && seen(s, `logs:${RQ}`) && seen(s, `mq:${FIFO}`),
  },
  ask(
    'Why a refund is booked twice',
    'A refund of 50 or more goes through the fraud check of the ledger and takes about 150 seconds. The Default Acknowledgment Timeout of the queue is 2 minutes. Refunds below 50 take 3 seconds and are booked once. Why are the big ones booked twice?',
    [
      'The portal publishes every big return twice',
      'The lock of the message ends after 2 minutes, while replica 1 still waits for the ledger. The message is ready again and replica 2 takes it, so the same refund is booked by two replicas',
      'The dead letter queue copies each message that it has seen',
      'A FIFO queue delivers every message twice, by design',
    ],
    1,
    'The log shows one publish for each return. A FIFO queue delivers a message once, as long as it is acknowledged before its lock ends. The dead letter queue only gets a message after its delivery attempts. The acknowledgement comes after the booking, so a lock shorter than the booking gives a second delivery.',
  ),
  {
    title: 'Make the lock longer than the work',
    how: `MQ, Destinations, ${FIFO}, Details, Edit settings: Default Acknowledgment Timeout 5 minutes, Save. A value of at least 3 minutes is enough for the booking of 150 seconds. Setting mq.ackTimeout of ${RQ} in Runtime Manager (in milliseconds) is the same fix.`,
    done: ackFixed,
  },
  {
    title: 'See a refund booked once',
    how: `Move the clock 6 minutes. The next return of 60 or more is booked in 150 seconds with Delivery Count 1, and the log has no line about a second delivery after the change.`,
    done: (s) => latched(s, 'once'),
  },
  ask(
    'How long a lock should be',
    'The queue allows a Default Acknowledgment Timeout up to 12 hours. Why not set 12 hours and be done?',
    [
      'A longer timeout makes the queue faster',
      'The lock is also the wait after a failure: when a replica crashes while it works, the message stays in flight until the lock ends. A timeout a little longer than the slowest normal booking, here 3 to 5 minutes, covers the work and keeps that wait short',
      'The queue refuses a timeout above 10 minutes',
      '12 hours is the right value for every FIFO queue, because the order of a group must not be disturbed',
    ],
    1,
    'The limit is 12 hours, so the queue accepts it, but a message of a crashed consumer would wait that long and a whole FIFO group with it. The timeout is a trade between a lock that ends too early and a failure that is noticed too late.',
  ),
  {
    title: 'Book a return only once',
    how: `Runtime Manager, Production, ${RQ}, Settings, Properties: booking.idempotent true. Apply Changes. A message that is delivered again for any other reason (a restart, a lock that still ends in a busy hour) is then skipped when its return is booked already.`,
    done: idemFixed,
  },
  ask(
    'The refunds that are booked twice already',
    'The log names the returns that were booked a second time this morning. The fix stops new double bookings. What do you tell Finance about the old ones?',
    [
      'Nothing. The ledger removes duplicates at the end of the month',
      'The return IDs from the lines "a second time" are the list for the ledger team: the second booking of each one has to be reversed. The change prevents new ones, it does not remove old ones',
      'Move the messages of the dead letter queue back, so that the refunds are balanced',
      'Restart the app, which clears the double bookings',
    ],
    1,
    'A fix changes what happens from now on. Money that is booked twice stays booked twice until somebody reverses it, and the log with the return IDs is the evidence for it. The dead letter queue holds the message that could not be read, not the refunds.',
  ),
]
