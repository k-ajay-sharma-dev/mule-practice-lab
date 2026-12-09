// Chapters 4 and 5 of go-live part 18: the warehouse events (a poison event and a dead letter topic that cannot be
// written) and the stock file of a partner (a new SFTP host key). Backend causes behind System APIs.
import { ask, sawLogs } from '../../platform-kit.js'
import { K_APP, K_CLUSTER, K_DLT, K_GROUP, K_TOPIC, K_USER, POISON_PARTITION, SFTP_APP, SFTP_HOST, STOCK_FILE } from './base.js'
import { dltProved, dltWritable, knownFixed, seen, stockLoaded } from './checks.js'

export const events = [
  {
    title: 'Read the lag of each partition',
    how: `Kafka, ${K_CLUSTER}, Consumers, ${K_GROUP}. Read the lag of every partition of ${K_TOPIC} and the member that owns it.`,
    done: (s) => seen(s, `kafka-group:${K_GROUP}`) && seen(s, `kafka:${K_CLUSTER}`),
  },
  ask(
    'What the lag pattern says',
    `Partition ${POISON_PARTITION} has a lag of 6 and the other five partitions have 0. The group has three members, all connected. What does this say?`,
    [
      `The group is too small, add replicas of ${K_APP}`,
      `The group works and one partition is stuck on a record. Capacity would raise the lag everywhere. A lag on one partition only means the member that owns it cannot get past one record`,
      'The brokers are slow',
      'The producer sends too many orders on partition 2',
    ],
    1,
    'Lag on all partitions is capacity. Lag on one partition with the others at 0 is a record that does not get through: the member retries it, and every record behind it on the same partition waits, which keeps their order.',
  ),
  sawLogs(K_APP),
  {
    title: 'Read the record that blocks the partition',
    how: `Kafka, ${K_CLUSTER}, Topics, ${K_TOPIC}, partition ${POISON_PARTITION}: the first record without a commit. Then the topic ${K_DLT}: it has no record.`,
    done: (s) => seen(s, `kafka-topic:${K_TOPIC}`) && seen(s, `kafka-topic:${K_DLT}`),
  },
  ask(
    'Why the member cannot go on',
    `The record is not JSON with an orderId, so ${K_APP} must move it to ${K_DLT} and go on. Its log says TopicAuthorizationException on ${K_DLT}. What is the cause?`,
    [
      `${K_DLT} does not exist and Kafka must create it`,
      `The service user ${K_USER} lost its right to write ${K_DLT}: an ACL is gone since the clean-up of 06:25. The move fails, the offset is not committed, and the same record comes back each minute`,
      'The record is too large for the topic',
      'The consumer group has no READ ACL',
    ],
    1,
    'The consumer reads fine, so the READ ACLs are there. Moving a poison event needs WRITE on the dead letter topic, a right that is used rarely and so is often removed by mistake in a clean-up.',
  ),
  {
    title: 'Give the user the right to write the dead letter topic',
    how: `Kafka, ${K_CLUSTER}, ACLs, Create ACL: principal ${K_USER}, resource Topic ${K_DLT} (literal), operation Write, Allow.`,
    done: dltWritable,
  },
  {
    title: 'Watch the partition move on',
    how: `Move the clock 3 minutes. ${K_GROUP}: the lag is 0 on every partition. ${K_DLT} holds one record, with the topic, the partition and the offset of the original and the exception in its headers.`,
    done: dltProved,
  },
  ask(
    'The record and the orders behind it',
    `The five orders behind the poison event on partition ${POISON_PARTITION} came through after the fix, and the poison event sits in ${K_DLT}. What is left to do?`,
    [
      'Nothing, a record in a dead letter topic is deleted by Kafka',
      'Read the dead letter record, find the system that wrote a cancel text into the order topic and correct it at the source. Orders were late, not lost. A dead letter topic is a work queue for people, so someone has to own it',
      'Reset the offsets of the group to the start of the topic',
      'Delete the topic and create it again',
    ],
    1,
    'A dead letter topic keeps the evidence. It has an owner, an alert on its size and a way to replay a record once its cause is gone. Resetting offsets would process every order twice.',
  ),
  ask(
    'Seeing it earlier',
    'Which two signals would have shown the problem within minutes?',
    [
      'The CPU of the brokers and the disk of the brokers',
      'The lag per partition above a limit for some minutes, and any record in the dead letter topic or any error of the move to it. Add a review for the ACL clean-up scripts, with a list of the rights that must stay',
      'The number of topics',
      'The size of the jar of the consumer',
    ],
    1,
    'A Message Error Count alert fired, but at the speed of one error a minute it is lost among others. Lag per partition and the size of the dead letter topic describe the symptom that matters to the business.',
  ),
]

export const stock = [
  sawLogs(SFTP_APP),
  ask(
    'What the host key message means',
    `The log of ${SFTP_APP} says: HostKey has been changed: ${SFTP_HOST}. The user, the key file and the folders did not change. What is it?`,
    [
      'The password of the partner user is wrong',
      'The server now presents another host key than the one in known_hosts. The partner moved its server at 06:15. The check protects against someone posing as the server, so the app refuses until a person trusts the new key',
      'The firewall blocks port 22',
      'The file is too large for the folder',
    ],
    1,
    'The host key proves which server answers. A changed key is either a planned move or an attack. A wrong password gives an authentication error, a firewall a timeout, a bad file a different step.',
  ),
  {
    title: 'Read the host key of the server',
    how: `SFTP and FTP from the console menu (Files and data): type ${SFTP_HOST} in the Host field, or pick it in the Site Manager, then open the Server tab under the file lists. Read the host key, its fingerprint and the known_hosts line, and the server log: the new key was made at 06:15.`,
    done: (s) => seen(s, `server:${SFTP_HOST}`) || seen(s, `sftp:${SFTP_HOST}`),
  },
  ask(
    'Trusting the new key',
    'The known_hosts line of the server is in front of you. How do you decide that you may use it?',
    [
      'Copy it from the screen and be done, the server is reachable anyway',
      'Compare the fingerprint with one the partner sends over another channel, for example the ticket or a call. Then replace the line. Never switch off the host key check to make the error go',
      'Delete known_hosts so that the app accepts any key',
      'Ask the partner to move back to the old hardware',
    ],
    1,
    'The first connection to a new key is where an attacker would sit. An out of band comparison closes that gap. Switching the check off removes the protection for good.',
  ),
  {
    title: 'Replace the known_hosts line',
    how: `Runtime Manager, Production, ${SFTP_APP}, Settings, Properties: sftp.knownHosts gets the line of the Server tab, so the old key is gone. Apply Changes.`,
    done: knownFixed,
  },
  {
    title: `See ${STOCK_FILE} load`,
    how: `Move the clock 2 minutes. The log of ${SFTP_APP} reads ${STOCK_FILE}, loads its 3 rows and moves it to the archive folder.`,
    done: stockLoaded,
  },
  ask(
    'The next rotation',
    'Hosting companies move servers and rotate keys. How do you make the next change less painful?',
    [
      'Switch off the host key check for this partner',
      'Ask the partner to announce a rotation, accept two keys in known_hosts for the change window, and alert on connection errors of the listener so that you find out in minutes, not when the partner calls',
      'Poll less often so there are fewer errors',
      'Use FTP, it has no host keys',
    ],
    1,
    'Two keys during a window let both servers work. The alert on SFTP:CONNECTIVITY is what turns a morning of lost files into a short gap.',
  ),
]
