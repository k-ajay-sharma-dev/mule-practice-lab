// Chapters 6 and 7 of go-live part 24: the warehouse consumer group of Kafka. A batch takes longer than max.poll.interval.ms,
// so the member is removed from the group and nothing is committed (a rebalance loop with duplicates and a growing lag). When
// the loop is gone, one partition still does not move: a record that cannot be read stops the listener there.
import { ask, sawLogs } from '../../platform-kit.js'
import { K_CLUSTER, K_DLT, K_GROUP, K_TOPIC, POISON_PARTITION, WE } from './base.js'
import { dltMode, latched, pollFixed, seen, unstuck } from './checks.js'

export const rebalance = [
  sawLogs(WE),
  {
    title: 'Read the group',
    how: `Kafka from the console menu, ${K_CLUSTER}, Consumers, ${K_GROUP}: the State, the Members, the Generation, the Total lag and, at the bottom, the Group events. Open the page again after you have moved the clock one minute: the generation has moved on.`,
    done: (s) => seen(s, `kafka:${K_CLUSTER}`) && seen(s, `kafka-group:${K_GROUP}`),
  },
  ask(
    'What the events and the log say',
    `The group ${K_GROUP} has had a new generation every minute since 05:41. Each group event says: A member left: consumer poll timeout has expired (max.poll.interval.ms 300000 ms exceeded). The log of ${WE} says the same and then CommitFailedException. What does it mean?`,
    [
      'The brokers restart every minute, so the consumers have to join again',
      'Between two polls the consumer needed longer than max.poll.interval.ms, which is 5 minutes. The coordinator took the member out of the group, so its commit was refused and the partitions moved on',
      'The password of svc-warehouse is wrong, so the consumer cannot stay in the group',
      'The topic has too few partitions for 3 consumers',
    ],
    1,
    'Brokers restarting would show in Brokers, and a wrong password gives an authorization error at the first poll, not after a batch. The wording of the event is the setting that was exceeded. Three consumers for six partitions is a normal split.',
  ),
  ask(
    'Why the lag grows and the orders come again',
    `${WE} takes about 5 seconds for one order event in the warehouse system and polls up to 500 events (max.poll.records) for each member. After each loop the Total lag is higher, and the log says that events were stored again. Why?`,
    [
      'A batch of 80 to 170 events takes 7 to 14 minutes. The member is removed before it can commit, the next generation starts from the last committed offset, and the same events are read and stored again, so the lag does not fall and the duplicates grow',
      'Kafka delivers each record twice, by design',
      'The producer sends each order event twice',
      'The consumers commit too early, so the lag counts events that were not read',
    ],
    0,
    'Offsets are committed after the work. A member that is removed during the work never commits, so the work is repeated from the old offset with the next batch. The producer sends each event once, and committing too early would lose events, not repeat them.',
  ),
  {
    title: 'Make a batch fit the interval',
    how: `Runtime Manager, Production, ${WE}, Settings, Properties: kafka.maxPollRecords 50 (the warehouse needs about 5 seconds for one event, so a batch must stay at or below 60 events for an interval of 5 minutes, and above 15 to keep up). Or raise kafka.maxPollIntervalMs to a value above batch times 5 seconds, such as 3000000 for the 500 events of the default. Apply Changes.`,
    done: pollFixed,
  },
  {
    title: 'See a stable generation',
    how: `Move the clock 6 minutes. ${K_GROUP} stays Stable with 3 members, the generation does not move any more, and the lag falls. Check the Group events.`,
    done: (s) => latched(s, 'stable'),
  },
  ask(
    'What session.timeout.ms does',
    'A colleague wants to put session.timeout.ms to 10 minutes, so that the group is never left. Does that stop this loop?',
    [
      'Yes. A longer session timeout is the same as a longer poll interval',
      'No. The session timeout is the time without a heartbeat after which the coordinator drops a member, and a background thread sends the heartbeat. The loop comes from max.poll.interval.ms, the time between two calls of poll(), and only a smaller batch or a longer interval changes it',
      'Yes, but only with more partitions',
      'No. Kafka ignores session.timeout.ms for a consumer that uses a Message Listener',
    ],
    1,
    'There are two clocks. Heartbeats show that the consumer process is alive. The poll interval shows that the work loop makes progress. A consumer that is alive and stuck in a long batch is removed by the second one.',
  ),
]

export const poison = [
  {
    title: 'Find the partition that does not move',
    how: `Kafka, ${K_CLUSTER}, Consumers, ${K_GROUP}: one partition keeps its lag while the others fall. Then Topics, ${K_TOPIC}, Messages: read the value of the record at the offset where partition ${POISON_PARTITION} stops. The log of ${WE} says RecordDeserializationException.`,
    done: (s) => seen(s, `kafka-topic:${K_TOPIC}`) && latched(s, 'stuck'),
  },
  ask(
    `Why only partition ${POISON_PARTITION}`,
    `The log says that ${K_TOPIC}-${POISON_PARTITION} at one offset cannot be deserialized, and the group has the same lag there at every minute while the other five partitions are read. Why does the poison stop only its partition?`,
    [
      'The three members split the topic by key, so only the owner of that key stops',
      'A partition is read in order by one member. The listener fails on the record, does not commit past it and reads it again, so nothing behind it in the partition is read. Other partitions belong to other positions and go on',
      'The other partitions are paused until the member is fixed',
      'Kafka removes the whole topic from the group when one record fails',
    ],
    1,
    'A consumer has one position for each partition. The error is raised before the offset can move on, so the same record is fetched again and again. The partitions are independent, which is why the rest of the topic looks healthy.',
  ),
  ask(
    'What to do with the record',
    'The value is binary: a producer of another team wrote it with a different serializer. What is the right way to get the partition moving?',
    [
      'Delete the topic and create it again',
      'Send the record to the dead letter topic with its partition, offset and error, commit the offset, and give the record to the other team. The partition goes on and no data is lost',
      'Change the log level of the app to ERROR, so that it stops writing the error',
      'Set auto.offset.reset to latest and restart, so that the consumer skips everything that waits',
    ],
    1,
    'Deleting the topic loses the orders. A quieter log does not move the offset. auto.offset.reset only applies when the group has no committed offset, and latest would jump over the orders that wait. A dead letter topic keeps the evidence and lets the group go on.',
  ),
  {
    title: 'Move the partition past the record',
    how: `Runtime Manager, Production, ${WE}, Settings, Properties: kafka.onDeserializeError dlt, Apply Changes. The consumer then sends the record to ${K_DLT} and commits. Or stop ${WE}, open Kafka, Consumers, ${K_GROUP}, Reset offset of partition ${POISON_PARTITION} to one past the bad record, and start the app again. Either way the partition passes the record.`,
    done: unstuck,
  },
  {
    title: 'See the lag at 0',
    how: `Move the clock 4 minutes. ${K_GROUP} shows a lag of 0 on all six partitions, the generation does not move, and ${WE} has no error in its log.`,
    done: (s) => latched(s, 'drained'),
  },
  {
    title: 'Make the dead letter topic the rule',
    how: `Runtime Manager, Production, ${WE}, Settings, Properties: kafka.onDeserializeError dlt (it stays so also when you passed the record with Reset offset). From now on a record that cannot be read goes to ${K_DLT} and does not stop its partition.`,
    done: dltMode,
  },
  ask(
    'Keep a producer from writing another format',
    'Another team wrote one record in another format to the order topic. What keeps this from stopping a partition again?',
    [
      'Nothing can. A topic accepts any bytes',
      'A schema in the schema registry with a compatibility rule that the producers use, an ACL that lets only the order service write the topic, and an alert on the dead letter topic, so that the first bad record is seen in minutes',
      'More replicas of the consumer',
      'A longer retention of the topic, so that the record is deleted before it is read',
    ],
    1,
    'The consumer cannot choose what it is given, so the check belongs at the writer: a registered schema, a rule for change and a write permission for one service. The dead letter topic then turns a rare bad record into a message for a person.',
  ),
]
