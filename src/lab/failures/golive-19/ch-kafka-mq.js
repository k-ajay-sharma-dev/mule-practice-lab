// Chapters 4 to 6 of go-live part 27: the order events on Kafka (a topic that asks for more in sync replicas than a broker
// failure leaves), and the returns on Anypoint MQ (a client secret that was regenerated, and a dead letter queue to redrive).
import { ask, sawLogs } from '../../platform-kit.js'
import { DLQ_GOOD, DLQ_POISON, K_CLUSTER, K_GROUP, K_TOPIC, MQ_CLIENT, OE, RQ, RQ_DLQ, RQ_QUEUE } from './base.js'
import { alerted, kafkaProved, poisonKept, redriven, returnsProved, secretFixed, seen, topicWritable } from './checks.js'

export const kafka = [
  sawLogs(OE),
  {
    title: 'Read the brokers, the topic and the group',
    how: `Kafka, ${K_CLUSTER}: Brokers, then Topics, ${K_TOPIC}: the in sync replicas of each partition and the configuration of the topic. Then Consumers, ${K_GROUP}: the lag of each partition.`,
    done: (s) => seen(s, `kafka:${K_CLUSTER}`) && seen(s, `kafka-topic:${K_TOPIC}`) && seen(s, `kafka-group:${K_GROUP}`),
  },
  ask(
    'Quiet screens and a lag of 0',
    `The pick screens are quiet since 04:10 and the group ${K_GROUP} has a lag of 0 on every partition. The log of ${OE} says: NotEnoughReplicasException, ISR 2, min.insync.replicas 3. What does this mean?`,
    [
      'The consumers are stuck, so the warehouse app has to be restarted',
      'The producer cannot write: the topic wants 3 replicas in sync and one broker is down, so every write with acks ALL is refused, and nothing new reaches the consumers, which is why their lag is 0',
      'Kafka lost the orders that were sent before',
      'The topic needs more partitions',
    ],
    1,
    'A lag of 0 means that the consumers have read everything that exists, and here nothing new exists. The refused writes were rejected with an error, not lost: the producer knows. A stuck consumer would show a lag that grows.',
  ),
  ask(
    'What to change on the topic',
    'Broker 3 has a failed disk and is back on Friday. The topic has replication factor 3. What do you change now?',
    [
      'min.insync.replicas to 1, so that one replica is enough',
      'acks to NONE in the producer, so it never waits',
      'min.insync.replicas back to 2: with 3 replicas one broker may be down and a write with acks ALL still sits on two of them',
      'Delete the topic and create it again',
    ],
    2,
    'With 1, a confirmed write could be on a single broker that fails next. With acks NONE the producer never learns about a lost write. Recreating the topic deletes the orders. 2 of 3 is the usual setting: it tolerates one failure and keeps two copies.',
  ),
  {
    title: `Set min.insync.replicas of ${K_TOPIC} to 2`,
    how: `Kafka, ${K_CLUSTER}, Topics, ${K_TOPIC}, Configuration: min.insync.replicas 2, Save. Broker 3 stays down, it is the disk that fails.`,
    done: topicWritable,
  },
  {
    title: 'Watch a test order go through',
    how: `Move the clock 3 minutes. The log of ${OE} says that the test orders of the monitor were published, and the partitions of ${K_TOPIC} show new offsets. The pick screens get orders again.`,
    done: kafkaProved,
  },
  {
    title: `Alert on ${OE} in Production`,
    how: `Monitoring, Alerts, Create Alert in Production: Resource Application, ${OE}, Metric Message Error Count, Above 0 for 1 minute, Severity High, to warehouse-oncall@brightmart.example. This was the one integration app of the order path without an alert, and it failed for two hours.`,
    done: (s) => alerted(s, OE),
  },
  ask(
    'The signal that was missing',
    'Which signal would have shown the problem at 04:10, before the Dublin DC called?',
    [
      'The lag of the consumer group above a limit',
      'The CPU and the disk of the brokers',
      'Partitions with fewer in sync replicas than min.insync.replicas, errors of the producer app, and a synthetic order every minute that must arrive at the consumer',
      'The number of topics of the cluster',
    ],
    2,
    'The lag was 0 all night, so an alert on lag stays silent when the producer fails. Broker CPU and disk are normal. The partitions below the minimum, the producer errors and a test order that stops arriving each show the loss in minutes.',
  ),
]

export const mq = [
  sawLogs(RQ),
  {
    title: 'Read the queue',
    how: `MQ, Destinations, ${RQ_QUEUE}: messages ready, messages in flight and the number of acknowledged messages. Open Message Browser, Get Messages, and read the age of the oldest message.`,
    done: (s) => seen(s, `mq:${RQ_QUEUE}`),
  },
  ask(
    'Why nothing is taken from the queue',
    `${RQ_QUEUE} has 6 messages ready and 0 in flight, and nothing is acknowledged. The log says 401, invalid_client: Client authentication failed, the client secret is not valid. The app was not deployed today. What happened?`,
    [
      'The queue is full and refuses the Subscriber',
      'Another consumer holds the messages with a lock',
      'The message TTL has ended',
      `The client secret of the client app ${MQ_CLIENT} was regenerated in Anypoint MQ, and the app still sends the old one`,
    ],
    3,
    'A full queue would show messages in flight or a size limit, and a lock shows in flight messages. A TTL removes messages, it does not stop the Subscriber from connecting. A 401 invalid_client is the broker saying that the secret does not belong to the client ID any more.',
  ),
  {
    title: 'Put the new client secret into the app',
    how: `MQ, Client Apps, ${MQ_CLIENT}: Show the client secret and copy it. Runtime Manager, Production, ${RQ}, Settings, Properties: the protected property mq.clientSecret gets it (type it again, the value is hidden). Apply Changes.`,
    done: secretFixed,
  },
  {
    title: 'Watch the backlog go',
    how: `Move the clock 3 minutes. ${RQ_QUEUE} shows 0 messages ready, and the log of ${RQ} books the 6 refunds of the morning, one for each message.`,
    done: returnsProved,
  },
  ask(
    'Changing a client secret without a gap',
    'A client app has one secret, and regenerating it ends the old one at once. How do you change a secret without stopping the consumers?',
    [
      'Regenerate it at night, nobody returns anything then',
      'Create a second client app, deploy the app with its client ID and secret, check the log, and delete the first client app only then. An alert on the messages ready of the queue for more than a few minutes shows a Subscriber that cannot connect',
      'Ask the consumers to retry for ever',
      'Put the secret into the project, so it is the same in every environment',
    ],
    1,
    'Two client apps overlap, so there is no moment without a valid secret. A secret in the project is exposed and is the same everywhere, which is the opposite of a rotation.',
  ),
]

export const dlq = [
  {
    title: 'Open the dead letter queue',
    how: `MQ, Destinations, ${RQ_DLQ}, Message Browser, Get Messages. Four messages came from ${RQ_QUEUE} at about 23:20 last night, each with 3 deliveries. Open each one and read its body.`,
    done: (s) => seen(s, `mq:${RQ_DLQ}`),
  },
  ask(
    'What to do with the four messages',
    `A bad release of ${RQ} failed all returns for 20 minutes last night. Three of the messages in the dead letter queue are valid return requests (${DLQ_GOOD.join(', ')}). The fourth, ${DLQ_POISON}, has the amount "twelve euro". The app is healthy now. What is the right handling?`,
    [
      'Purge the dead letter queue, the messages are failed work',
      'Send the three valid bodies to the queue again and delete them from the dead letter queue. Keep the fourth for the portal team: the message is wrong, so a redrive fails the same way every time',
      'Raise the delivery attempts of the queue to 100 so that they come back by themselves',
      'Wait until the TTL of the dead letter queue removes them',
    ],
    1,
    'The three customers are owed refunds, so purging loses real money. Delivery attempts count the deliveries of a message that is on the queue, they do not move a message back out of the dead letter queue. The fourth message has a wrong type and needs a correction at the source.',
  ),
  {
    title: 'Redrive the three refunds',
    how: `MQ, Destinations, ${RQ_QUEUE}, Message Sender: send the body of each of the three valid messages, one after the other. Then delete each of them in Message Browser of ${RQ_DLQ} (acknowledge it there). Leave ${DLQ_POISON}. Or, in the Message Browser of ${RQ_DLQ}, Get Messages 3 and use Move the 3 shown under Move messages back (never Move all). Move the clock 2 minutes: the log books the three refunds.`,
    done: (s) => redriven(s) && poisonKept(s),
  },
  ask(
    'Dead letters that wait overnight',
    'Three customers waited a whole night for money that was ready to book. What makes sure that a dead letter queue is looked at the same hour?',
    [
      'A short TTL on the dead letter queue, so it empties itself',
      'No dead letter queue at all',
      'An alert on the number of messages in the dead letter queue above 0, an owner for it, and a written way to redrive',
      'More delivery attempts before a message is moved',
    ],
    2,
    'A TTL deletes refunds silently, and without a dead letter queue a failing message loops until it expires. More attempts only delay the move. A dead letter queue is a work queue for a person, and a person has to be told.',
  ),
]
