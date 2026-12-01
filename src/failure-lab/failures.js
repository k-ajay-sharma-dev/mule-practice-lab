// Failure Lab: one common integration pipeline and the ways each part of it can fail.
// A file arrives on a server, a Mule app picks it up and puts the records on an ActiveMQ queue, a second Mule app
// takes them off the queue and delivers them to a database or a REST API. Each failure is a short story of steps,
// played on the pipeline diagram: once with the fix in place, and once without it, to show why the fix matters.
// {Src}, {src}, {auth}, {authErr}, {Tgt} and {tgt} are filled in from the chosen source and target.

export const SOURCES = {
  sftp: { Src: 'SFTP server', src: 'the SFTP server', auth: 'SSH key', authErr: 'the SSH key is no longer accepted' },
  ftp: { Src: 'FTP server', src: 'the FTP server', auth: 'password', authErr: '530 Login incorrect' },
  blob: { Src: 'Azure Blob Storage', src: 'the Blob container', auth: 'SAS token', authErr: '403, the SAS token has expired' },
  share: { Src: 'Azure File Share', src: 'the file share', auth: 'SAS token', authErr: '403, the SAS token has expired' },
}
export const TARGETS = {
  db: { Tgt: 'Database', tgt: 'the database' },
  api: { Tgt: 'REST API', tgt: 'the REST API' },
}

// the boxes on the diagram, in order; dlq and alert sit under the main row
export const NODES = [
  ['source', (c) => c.Src, 'where the file arrives'],
  ['pick', () => 'Mule app 1', 'picks up and checks the file'],
  ['queue', () => 'ActiveMQ', 'holds the records as messages'],
  ['process', () => 'Mule app 2', 'transforms and delivers'],
  ['target', (c) => c.Tgt, 'where the data ends up'],
  ['alert', () => 'Alert email', 'tells support'],
  ['dlq', () => 'Dead letter queue', 'parks messages that keep failing'],
]
export const NODE_IDS = NODES.map(([id]) => id)

export const GROUPS = [
  ['source', 'The file server'],
  ['pick', 'The file itself'],
  ['queue', 'ActiveMQ'],
  ['process', 'The Mule app'],
  ['target', 'The target'],
]

const s = (node, tone, text) => ({ node, tone, text })
const OK = (n = 1000) => ({ received: n, delivered: n })

const FAILURES = [
  {
    id: 'normal',
    at: null,
    title: 'Nothing breaks',
    breaks: 'A normal run, to see what each part does.',
    fix: [
      s('source', 'ok', 'orders.csv (1,000 orders) arrives on {src}.'),
      s('pick', 'ok', 'Mule app 1 polls, finds the file, checks it is complete and new, and validates its structure.'),
      s('queue', 'ok', 'It publishes the orders to the queue in messages of 100.'),
      s('source', 'ok', 'Only then does it move the file to the archive folder.'),
      s('process', 'ok', 'Mule app 2 takes each message and transforms it with DataWeave.'),
      s('target', 'ok', 'It delivers the orders to {tgt} and acknowledges the message.'),
    ],
    result: { fix: OK() },
    pattern: 'Decouple with a queue',
    ask: 'Walk me through how a file gets from {src} to {tgt}.',
    answer: 'One app picks the file up, checks it and publishes the records to an ActiveMQ queue in small messages, then archives the file. A second app consumes the messages and delivers them. The queue in the middle means a slow or broken target never blocks the file pickup, and nothing is lost while the target is down.',
  },

  // ---------- the file server ----------
  {
    id: 'src-down',
    at: 'source',
    title: 'Server is down',
    breaks: '{Src} does not answer when Mule polls it.',
    fix: [
      s('source', 'bad', '{Src} refuses the connection.'),
      s('pick', 'warn', 'The poll fails. Nothing was read, so nothing is half done, and the file stays where it is.'),
      s('pick', 'info', 'The reconnection strategy retries a few times, then waits for the next scheduled poll.'),
      s('alert', 'warn', 'It is still down after 30 minutes, so an alert email goes to support.'),
    ],
    recover: [s('source', 'ok', '{Src} is back.'), s('pick', 'ok', 'The next poll picks the file up as normal.'), s('target', 'ok', 'All 1,000 orders are delivered.')],
    result: { fix: OK() },
    pattern: 'Retry on the next poll',
    ask: '{Src} is down when your flow polls it. What happens?',
    answer: 'The poll fails before anything is read, so there is nothing to undo and the file stays on the server. A reconnection strategy retries, and after that the next scheduled poll tries again. If it stays down past a set time, an alert goes to support. Nothing is lost.',
  },
  {
    id: 'src-auth',
    at: 'source',
    title: 'Login rejected',
    breaks: 'The {auth} Mule uses no longer works.',
    fix: [
      s('source', 'bad', '{Src} rejects the login: {authErr}.'),
      s('pick', 'warn', 'This will not fix itself. Retrying every poll only fills the logs and can lock the account.'),
      s('alert', 'warn', 'So the flow alerts support at once instead of retrying.'),
    ],
    recover: [s('pick', 'ok', 'Support renews the {auth} in the secure properties.'), s('pick', 'ok', 'The next poll logs in and picks the file up.'), s('target', 'ok', 'All 1,000 orders are delivered.')],
    without: [
      s('source', 'bad', '{Src} rejects the login: {authErr}.'),
      s('pick', 'bad', 'The flow retries every minute with the same {auth}.'),
      s('source', 'bad', 'After 5 failed logins the account is locked.'),
      s('alert', 'bad', 'Nobody is told. Files pile up on the server for hours.'),
    ],
    result: { fix: OK(), without: { received: 1000, delivered: 0, waiting: 1000 } },
    pattern: 'Alert, do not retry',
    ask: 'How is "login rejected" different from "server down"?',
    answer: 'Down is temporary, so retrying is right. A rejected {auth} will not fix itself, so retrying only fills the logs and can lock the account. We treat it as a non-retryable error: alert support at once, they renew the {auth} in the secure properties, and the next poll works. Better still, track when the {auth} expires and renew it before it does.',
  },
  {
    id: 'src-partial',
    at: 'source',
    title: 'File still being written',
    breaks: 'Mule polls while the sender is still writing the file.',
    fix: [
      s('source', 'info', 'The sender is still writing orders.csv: 400 of 1,000 orders so far.'),
      s('pick', 'ok', 'Mule only takes a file whose size has not changed between two polls, or one with a .done file next to it. It leaves this one alone.'),
    ],
    recover: [s('source', 'ok', 'The sender finishes the file.'), s('pick', 'ok', 'Next poll: the size is stable, so Mule takes it.'), s('target', 'ok', 'All 1,000 orders are delivered.')],
    without: [
      s('pick', 'bad', 'Mule takes the file at once and reads the 400 orders written so far.'),
      s('source', 'bad', 'It moves the file to the archive while the sender is still writing. The other 600 orders are lost.'),
      s('target', 'warn', 'Only 400 orders are delivered, and nobody notices.'),
    ],
    result: { fix: OK(), without: { received: 1000, delivered: 400, lost: 600 } },
    pattern: 'Wait for a complete file',
    ask: 'How do you avoid reading a file the sender is still writing?',
    answer: 'We only pick up a file once it is complete. Either its size has not changed between two polls, or the sender writes a trigger file such as orders.done when it has finished. Some teams have the sender upload under a temporary name and rename it at the end. Until then the file is left alone.',
  },
  {
    id: 'src-drop',
    at: 'source',
    title: 'Connection drops mid download',
    breaks: 'The connection to {src} drops halfway through a large file.',
    fix: [
      s('pick', 'bad', 'The connection drops halfway through downloading a 300 MB file.'),
      s('pick', 'ok', 'Mule compares the size it received with the size in the folder listing. They differ, so it throws the copy away.'),
      s('source', 'ok', 'The file was not archived, so it is still on the server.'),
    ],
    recover: [s('pick', 'ok', 'The next poll downloads it again in full.'), s('target', 'ok', 'All 1,000 orders are delivered.')],
    without: [
      s('pick', 'bad', 'The connection drops halfway through. Mule processes whatever arrived.'),
      s('source', 'bad', 'The file is archived as done.'),
      s('target', 'bad', 'Half the orders are delivered. The rest are lost.'),
    ],
    result: { fix: OK(), without: { received: 1000, delivered: 500, lost: 500 } },
    pattern: 'Check the size, archive last',
    ask: 'The connection drops halfway through a download. What stops you sending half a file?',
    answer: 'We check the bytes received against the size in the listing, or a checksum, before using the file. If they differ, the copy is thrown away. And the file is only archived after everything is safely published, so a failure leaves it on the server and the next poll tries again.',
  },
  {
    id: 'src-dup',
    at: 'source',
    title: 'Same file sent twice',
    breaks: 'The sender uploads the same file again by mistake.',
    fix: [
      s('source', 'warn', 'orders.csv arrives again, the same file as yesterday.'),
      s('pick', 'ok', 'Mule keeps the name and checksum of every file it processed in Object Store. It has seen this one.'),
      s('pick', 'ok', 'It moves the file to a duplicates folder and sends nothing.'),
      s('alert', 'info', 'An email tells the sender it was a repeat.'),
    ],
    without: [s('pick', 'bad', 'Mule processes the file again.'), s('target', 'bad', 'All 1,000 orders are saved a second time.')],
    result: { fix: { received: 1000, delivered: 0, skipped: 1000 }, without: { received: 1000, delivered: 1000, dup: 1000 } },
    pattern: 'Idempotent receiver',
    ask: 'The same file arrives twice. How do you stop it being processed twice?',
    answer: 'We record each processed file by name and checksum, in Object Store or a table. Before processing, we look it up. If it is there, the file is a duplicate: it goes to a duplicates folder and nothing is sent. The checksum matters, because a sender can reuse a file name for new data.',
  },
  {
    id: 'src-big',
    at: 'source',
    title: 'A 1.5 GB file',
    breaks: 'A file 100 times bigger than usual arrives.',
    fix: [
      s('source', 'info', 'A 1.5 GB file with 2 million orders arrives.'),
      s('pick', 'ok', 'Mule streams it: it reads a piece at a time instead of loading it all.'),
      s('process', 'ok', 'A batch job works through it in blocks of 1,000 records, so memory stays flat.'),
      s('target', 'ok', 'All 2 million orders are delivered.'),
    ],
    without: [
      s('pick', 'bad', 'Mule loads the whole file into memory.'),
      s('pick', 'bad', 'The worker runs out of memory and restarts.'),
      s('pick', 'bad', 'The file is still there, so the next poll takes it again and crashes again.'),
    ],
    result: { fix: OK(2000000), without: { received: 2000000, delivered: 0, waiting: 2000000 } },
    pattern: 'Stream and batch',
    ask: 'A 1.5 GB file arrives. What happens to your flow?',
    answer: 'If the flow loads the whole file, the worker runs out of memory and keeps crashing on the same file. We stream it instead, reading a piece at a time, and process it with a batch job in blocks, so memory use stays the same whatever the file size. We also keep large payloads off the queue: messages carry small chunks, not the file.',
  },

  // ---------- the file itself ----------
  {
    id: 'pick-schema',
    at: 'pick',
    title: 'Wrong file structure',
    breaks: 'The file has the wrong columns.',
    fix: [
      s('pick', 'bad', 'The file has the wrong columns. Its structure fails validation.'),
      s('pick', 'ok', 'Mule rejects the whole file before sending a single record. A broken structure means none of it can be trusted.'),
      s('source', 'ok', 'The file moves to an error folder, with the reason.'),
      s('alert', 'warn', 'Support and the sender get an email.'),
    ],
    without: [
      s('queue', 'bad', 'With no check, the records are published anyway.'),
      s('process', 'bad', 'DataWeave fails partway through the file.'),
      s('target', 'bad', 'The first 350 orders were already saved. The target holds part of a file.'),
    ],
    result: { fix: { received: 1000, delivered: 0, rejected: 1000 }, without: { received: 1000, delivered: 350, lost: 650 } },
    pattern: 'Validate before you send',
    ask: 'A file arrives with the wrong structure. Do you load the parts that look fine?',
    answer: 'No. If the structure is wrong, none of it can be trusted, so we reject the whole file before anything is sent. It goes to an error folder with the reason, and the sender is told. Loading part of it would leave the target half updated, which is harder to fix than a clean rejection.',
  },
  {
    id: 'pick-records',
    at: 'pick',
    title: 'Some bad records',
    breaks: '50 of the 1,000 orders have no customer ID.',
    fix: [
      s('pick', 'info', 'The structure is fine, but 50 orders have no customer ID.'),
      s('process', 'ok', 'Each record is checked. The 950 good ones carry on.'),
      s('source', 'ok', 'The 50 bad ones go to an error file, with the reason for each.'),
      s('target', 'ok', '950 orders are delivered.'),
      s('alert', 'warn', 'A summary email: 950 delivered, 50 rejected, error file attached.'),
    ],
    without: [s('process', 'bad', 'The first bad record fails the whole message.'), s('target', 'bad', 'The bad records hold back the good ones with them: 300 orders are not delivered.')],
    result: { fix: { received: 1000, delivered: 950, rejected: 50 }, without: { received: 1000, delivered: 700, lost: 300 } },
    pattern: 'Reject records, not files',
    ask: '50 of 1,000 records are bad. What happens to them, and to the other 950?',
    answer: 'The structure is valid, so we validate record by record. The good ones carry on. The bad ones go to an error file or table with the reason for each, and a summary goes to support and the sender. One bad record should never block the good ones.',
  },

  // ---------- ActiveMQ ----------
  {
    id: 'q-down',
    at: 'queue',
    title: 'ActiveMQ is down',
    breaks: 'The broker is unreachable when Mule app 1 publishes.',
    fix: [
      s('queue', 'bad', 'ActiveMQ refuses the connection.'),
      s('pick', 'warn', 'Publishing fails. Until Successful retries 3 times, then the flow stops with an error.'),
      s('source', 'ok', 'The file is only archived after every message is published, so it is still in the folder.'),
      s('alert', 'warn', 'Support gets an alert.'),
    ],
    recover: [s('queue', 'ok', 'ActiveMQ is back.'), s('pick', 'ok', 'The next poll picks the file up again and publishes it.'), s('target', 'ok', 'All 1,000 orders are delivered.')],
    without: [
      s('source', 'bad', 'The file was archived first, before publishing.'),
      s('queue', 'bad', 'Publishing fails. The orders now sit only in the archive.'),
      s('target', 'bad', 'Nothing picks them up again. All 1,000 are lost.'),
    ],
    result: { fix: OK(), without: { received: 1000, delivered: 0, lost: 1000 } },
    pattern: 'Archive last',
    ask: 'ActiveMQ is down when you try to publish. Do you lose the file?',
    answer: 'No, because we only archive the file after every message is published. If publishing fails, Until Successful retries, then the flow fails and the file is still in the folder. When the broker is back, the next poll picks it up again. The order of steps is what keeps it safe.',
  },
  {
    id: 'q-crash',
    at: 'queue',
    title: 'App crashes mid message',
    breaks: 'Mule app 2 restarts while it is processing a message.',
    fix: [
      s('process', 'bad', 'The worker restarts while processing message 4.'),
      s('queue', 'ok', 'Message 4 was never acknowledged, so ActiveMQ still has it.'),
      s('process', 'ok', 'After the restart the consumer gets message 4 again and finishes it.'),
      s('target', 'ok', 'All 1,000 orders are delivered.'),
    ],
    without: [
      s('queue', 'bad', 'The consumer used automatic acknowledgement, so message 4 left the queue as soon as it was received.'),
      s('process', 'bad', 'The worker restarts while processing it.'),
      s('target', 'bad', 'Message 4 is gone: 100 orders never arrive.'),
    ],
    result: { fix: OK(), without: { received: 1000, delivered: 900, lost: 100 } },
    pattern: 'Acknowledge after success',
    ask: 'The app crashes while processing a message. Is the message lost?',
    answer: 'Not if we acknowledge the message only after it has been delivered, with manual acknowledgement or a transaction. A crash before that means the broker never got the acknowledgement, so it redelivers the message. With automatic acknowledgement the message is gone the moment it is received, and a crash loses it.',
  },
  {
    id: 'q-poison',
    at: 'queue',
    title: 'Poison message',
    breaks: 'One message fails every time it is processed.',
    fix: [
      s('process', 'bad', 'Message 7 has an unexpected value, and DataWeave fails on it every time.'),
      s('queue', 'warn', 'It is rolled back and redelivered, 3 times.'),
      s('dlq', 'ok', 'After the redelivery limit, ActiveMQ moves it to the dead letter queue. Messages 8 to 10 carry on.'),
      s('alert', 'warn', 'Support is alerted about the dead letter.'),
    ],
    recover: [s('process', 'ok', 'Support fixes the mapping and replays message 7 from the dead letter queue.'), s('target', 'ok', 'All 1,000 orders are delivered.')],
    without: [
      s('queue', 'bad', 'There is no redelivery limit, so message 7 is retried forever.'),
      s('process', 'bad', 'The consumer is stuck on it. Messages 8 to 10 wait behind it.'),
      s('target', 'bad', 'Only 600 orders are delivered, and the queue keeps growing.'),
    ],
    result: { fix: OK(), without: { received: 1000, delivered: 600, waiting: 400 } },
    pattern: 'Redelivery limit and DLQ',
    ask: 'One message fails every time. How do you stop it blocking the queue?',
    answer: 'We set a redelivery limit. After a few attempts the broker moves the message to a dead letter queue, so the messages behind it carry on. Support is alerted, fixes the cause and replays the message from the dead letter queue. Without a limit, one bad message can stop the whole flow.',
  },
  {
    id: 'q-dup',
    at: 'queue',
    title: 'Message delivered twice',
    breaks: 'After a network blip, ActiveMQ delivers a message again.',
    fix: [
      s('queue', 'warn', 'ActiveMQ delivers message 3 a second time. Brokers promise at least once, not exactly once.'),
      s('process', 'ok', 'The consumer keeps each message ID in Object Store for a day. It has seen this one, so it skips it.'),
      s('target', 'ok', 'All 1,000 orders are delivered once each.'),
    ],
    without: [s('process', 'bad', 'The consumer processes message 3 again.'), s('target', 'bad', '100 orders are saved twice.')],
    result: { fix: OK(), without: { received: 1000, delivered: 1000, dup: 100 } },
    pattern: 'Idempotent consumer',
    ask: 'Your broker delivers the same message twice. What happens?',
    answer: 'Brokers guarantee at least once delivery, so duplicates are normal. The consumer is idempotent: it keeps processed message IDs in Object Store, with a time to live, and skips any it has seen. On a database target an upsert also helps, because writing the same row twice does no harm.',
  },
  {
    id: 'q-backlog',
    at: 'queue',
    title: 'Queue backs up',
    breaks: 'After a big sale, messages arrive faster than they are processed.',
    fix: [
      s('queue', 'warn', '50,000 messages pile up on the queue.'),
      s('process', 'ok', 'Raise the consumer\'s concurrency, so several messages are processed at once.'),
      s('target', 'info', 'Keep it under what {tgt} can take, or the target becomes the bottleneck.'),
      s('target', 'ok', 'The backlog clears in minutes instead of hours.'),
    ],
    without: [s('process', 'bad', 'One consumer works through the messages one by one.'), s('target', 'bad', 'Orders arrive 6 hours late. Nothing is lost, but the business sees stale data.')],
    result: { fix: OK(50000), without: { received: 50000, delivered: 50000 } },
    pattern: 'Scale the consumers',
    ask: 'The queue is backing up. What do you do?',
    answer: 'First check where the time goes. If the consumer is the bottleneck, raise its concurrency or add workers, so messages are processed in parallel. But only as far as the target can take, or we move the bottleneck there. A queue depth alert warns us before users see the delay.',
  },

  // ---------- the Mule app ----------
  {
    id: 'app-restart',
    at: 'process',
    title: 'Worker restarts mid batch',
    breaks: 'The worker restarts in the middle of a large batch job.',
    fix: [
      s('process', 'bad', 'The worker restarts at record 600 of 1,000.'),
      s('process', 'ok', 'The batch job keeps its records in a persistent queue, so after the restart it carries on from record 601.'),
      s('target', 'ok', 'All 1,000 orders are delivered, none twice.'),
    ],
    without: [
      s('process', 'bad', 'A plain For Each kept its progress in memory. After the restart, the flow starts the file again.'),
      s('target', 'bad', 'Records 1 to 600 are saved twice.'),
    ],
    result: { fix: OK(), without: { received: 1000, delivered: 1000, dup: 600 } },
    pattern: 'Persist progress',
    ask: 'The worker restarts halfway through processing a file. What happens?',
    answer: 'Progress must be stored outside the app\'s memory. A batch job keeps its records in persistent queues, so it carries on where it stopped. In a custom flow we save a checkpoint after each block, in Object Store or a table, and resume from it. Writes that are safe to repeat cover the block that was running.',
  },
  {
    id: 'app-email',
    at: 'process',
    title: 'Email server down',
    breaks: 'The SMTP server is down when the flow sends its summary email.',
    fix: [
      s('alert', 'bad', 'The SMTP server is down when the summary email is sent.'),
      s('process', 'ok', 'The email is sent in an Async scope with its own error handler, so the main flow is not affected.'),
      s('target', 'ok', 'All 1,000 orders are delivered. The email error is logged, and monitoring alerts on it.'),
    ],
    without: [
      s('alert', 'bad', 'The SMTP server is down when the summary email is sent.'),
      s('process', 'bad', 'The email error fails the whole flow, so a delivery that worked is reported as failed.'),
      s('target', 'bad', 'The message is redelivered and all 1,000 orders are sent twice.'),
    ],
    result: { fix: OK(), without: { received: 1000, delivered: 1000, dup: 1000 } },
    pattern: 'Keep side tasks apart',
    ask: 'The email server is down. Should the integration fail?',
    answer: 'No. The email is a side task, not the business outcome. We send it in an Async scope with its own error handler, so an email failure is logged and alerted on, but the main flow still succeeds. Otherwise a working delivery is reported as failed and may be repeated.',
  },

  // ---------- the target: database ----------
  {
    id: 'db-down',
    at: 'target',
    only: 'db',
    title: 'Database down',
    breaks: '{tgt} is unreachable when Mule app 2 writes.',
    fix: [
      s('target', 'bad', 'The database refuses the connection.'),
      s('process', 'warn', 'Until Successful retries 3 times, with a wait between.'),
      s('queue', 'ok', 'Still down: the message is rolled back, so it stays on the queue.'),
    ],
    recover: [s('target', 'ok', 'The database is back.'), s('process', 'ok', 'The messages are redelivered and saved.'), s('target', 'ok', 'All 1,000 orders are delivered.')],
    without: [
      s('queue', 'bad', 'The consumer acknowledged the message first.'),
      s('target', 'bad', 'Then the insert fails. 100 orders are gone.'),
    ],
    result: { fix: OK(), without: { received: 1000, delivered: 900, lost: 100 } },
    pattern: 'Retry, then roll back',
    ask: 'The database is down when you write. What happens to the data?',
    answer: 'Until Successful retries a few times for a short outage. If it is still down, the message is rolled back, so it stays on the queue and nothing is lost. When the database is back, the messages are redelivered and saved. The key is not to acknowledge the message before the write succeeds.',
  },
  {
    id: 'db-dupkey',
    at: 'target',
    only: 'db',
    title: 'Duplicate key error',
    breaks: 'Some orders are already in the table, from an earlier resend.',
    fix: [
      s('target', 'warn', '20 orders in this message already exist in the table.'),
      s('process', 'ok', 'The flow uses an upsert (MERGE in Oracle or SQL Server), so an existing row is updated, not inserted again.'),
      s('target', 'ok', 'All 100 orders in the message are saved. Running it twice does no harm.'),
    ],
    without: [
      s('target', 'bad', 'The INSERT hits the unique key, and the whole message of 100 fails.'),
      s('dlq', 'bad', 'After its retries it goes to the dead letter queue, the 80 new orders with it.'),
    ],
    result: { fix: OK(), without: { received: 1000, delivered: 900, dlq: 100 } },
    pattern: 'Upsert',
    ask: 'Your insert fails with a duplicate key error. How do you handle it?',
    answer: 'We make the write safe to repeat: an upsert, MERGE in Oracle or SQL Server, matched on the business key. A row that exists is updated, a new one is inserted. Then resends and redeliveries do no harm, and one existing row cannot fail a whole batch.',
  },
  {
    id: 'db-deadlock',
    at: 'target',
    only: 'db',
    title: 'Deadlock',
    breaks: 'Two writes lock the same rows and the database kills one.',
    fix: [
      s('target', 'bad', 'The database ends one transaction to break a deadlock.'),
      s('process', 'ok', 'A deadlock is temporary, so the flow waits a moment and retries that write.'),
      s('target', 'ok', 'The retry succeeds. All 1,000 orders are delivered.'),
    ],
    without: [s('process', 'bad', 'The deadlock is treated like any other error.'), s('dlq', 'bad', 'The message goes to the dead letter queue for no real reason.')],
    result: { fix: OK(), without: { received: 1000, delivered: 900, dlq: 100 } },
    pattern: 'Retry what is temporary',
    ask: 'You get deadlocks when several consumers write to the same table. What do you do?',
    answer: 'A deadlock is temporary, so we retry that write after a short wait. To make them rarer, keep transactions short, write rows in the same order, and lower the concurrency on that table if needed. Errors that will not go away, like bad data, should not be retried.',
  },
  {
    id: 'db-pool',
    at: 'target',
    only: 'db',
    title: 'Connection pool exhausted',
    breaks: 'More consumers than database connections.',
    fix: [
      s('process', 'bad', '16 consumer threads each want a connection, but the pool has 5.'),
      s('process', 'ok', 'Size the pool to match the concurrency, or lower the concurrency to what the database can take.'),
      s('target', 'ok', 'Writes stop waiting. All 1,000 orders are delivered on time.'),
    ],
    without: [
      s('process', 'bad', 'Threads wait for a free connection and time out.'),
      s('queue', 'bad', 'Messages are rolled back and redelivered over and over.'),
      s('target', 'warn', 'Orders arrive late, and the logs fill with timeouts.'),
    ],
    result: { fix: OK(), without: { received: 1000, delivered: 1000 } },
    pattern: 'Match pool to concurrency',
    ask: 'You see "cannot get a connection" timeouts under load. Why?',
    answer: 'The consumers run more threads than the pool has connections, so threads wait and time out. We set the pool size to match the concurrency, or lower the concurrency to what the database can handle. Raising one without the other moves the problem.',
  },

  // ---------- the target: REST API ----------
  {
    id: 'api-500',
    at: 'target',
    only: 'api',
    title: 'API returns 500',
    breaks: 'The API returns 500 for a couple of calls.',
    fix: [
      s('target', 'bad', 'The API returns 500 Internal Server Error.'),
      s('process', 'warn', 'A 500 may be temporary. The message is rolled back and redelivered.'),
      s('target', 'ok', 'On the next attempt it succeeds. All 1,000 orders are delivered.'),
    ],
    without: [s('process', 'bad', 'The message is acknowledged anyway, as if the call had worked.'), s('target', 'bad', '100 orders never arrive.')],
    result: { fix: OK(), without: { received: 1000, delivered: 900, lost: 100 } },
    pattern: 'Retry with backoff',
    ask: 'The API returns 500. What happens to that message?',
    answer: 'A 500 may be temporary, so we retry with a growing wait between attempts. The message stays on the queue until a call succeeds, so nothing is lost. After the retry limit it goes to the dead letter queue and support is alerted.',
  },
  {
    id: 'api-down',
    at: 'target',
    only: 'api',
    title: 'API down for an hour',
    breaks: 'The API is down for a long time.',
    fix: [
      s('target', 'bad', 'The API refuses every call.'),
      s('queue', 'warn', 'Each message is redelivered 3 times.'),
      s('dlq', 'ok', 'Then it moves to the dead letter queue, so the queue does not spin forever.'),
      s('alert', 'warn', 'Support is alerted.'),
    ],
    recover: [s('target', 'ok', 'The API is back.'), s('dlq', 'ok', 'Support replays the dead letter queue.'), s('target', 'ok', 'All 1,000 orders are delivered.')],
    without: [s('queue', 'bad', 'With no redelivery limit, the messages are retried thousands of times.'), s('target', 'bad', 'The flood of calls slows the API down further as it tries to come back.')],
    result: { fix: OK(), without: { received: 1000, delivered: 0, waiting: 1000 } },
    pattern: 'DLQ and replay',
    ask: 'The API is down for an hour. Where do the messages end up, and how do you recover?',
    answer: 'Each message is retried a few times, then moved to a dead letter queue, so the queue is not stuck and the API is not flooded. Support is alerted. When the API is back, the dead letters are replayed and every order goes through. Nothing is lost along the way.',
  },
  {
    id: 'api-429',
    at: 'target',
    only: 'api',
    title: 'Too many requests (429)',
    breaks: 'The API starts rate limiting the calls.',
    fix: [
      s('target', 'warn', 'The API answers 429 Too Many Requests, with Retry-After: 30.'),
      s('process', 'ok', 'Mule waits the 30 seconds, then tries again. It is not counted as a failed delivery.'),
      s('target', 'ok', 'All 1,000 orders are delivered.'),
    ],
    without: [s('process', 'bad', 'Mule retries at once, again and again.'), s('target', 'bad', 'The API blocks the client for an hour.')],
    result: { fix: OK(), without: { received: 1000, delivered: 400, waiting: 600 } },
    pattern: 'Respect Retry-After',
    ask: 'The API answers 429. What do you do?',
    answer: 'A 429 means slow down, not that our data is wrong. We wait the time in the Retry-After header, then retry, and do not count it as a failure. If it happens often, we lower the consumer\'s concurrency so we stay under the limit.',
  },
  {
    id: 'api-400',
    at: 'target',
    only: 'api',
    title: 'Bad request (400)',
    breaks: 'The API rejects one message as invalid.',
    fix: [
      s('target', 'bad', 'The API answers 400 Bad Request for message 5: an invalid date.'),
      s('process', 'ok', 'Sending the same data again gets the same answer, so there is no retry.'),
      s('dlq', 'ok', 'Message 5 goes straight to the dead letter queue with the API\'s response. The rest carry on.'),
    ],
    recover: [s('dlq', 'ok', 'Support corrects the date and replays message 5.'), s('target', 'ok', 'All 1,000 orders are delivered.')],
    without: [s('queue', 'bad', 'Message 5 is retried 3 times, each failing the same way.'), s('dlq', 'warn', 'It reaches the dead letter queue in the end, after wasted calls and a longer wait for the rest.')],
    result: { fix: OK(), without: { received: 1000, delivered: 900, dlq: 100 } },
    pattern: 'Do not retry 4xx',
    ask: 'A message gets 400 Bad Request. Do you retry it?',
    answer: 'No. A 400 means our data is wrong, and retrying sends the same wrong data. It goes straight to the dead letter queue with the response, so support can see why. Retries are for errors that can go away: 500s, timeouts and 429s.',
  },
  {
    id: 'api-401',
    at: 'target',
    only: 'api',
    title: 'Token expired (401)',
    breaks: 'The OAuth token expires in the middle of a run.',
    fix: [
      s('target', 'warn', 'The API answers 401: the OAuth token has expired.'),
      s('process', 'ok', 'Mule gets a new token from the token endpoint and retries that call once.'),
      s('target', 'ok', 'All 1,000 orders are delivered.'),
    ],
    without: [s('process', 'bad', 'The 401 is treated as a normal error.'), s('dlq', 'bad', 'Every message after it fails too, and all of them go to the dead letter queue.')],
    result: { fix: OK(), without: { received: 1000, delivered: 300, dlq: 700 } },
    pattern: 'Refresh and retry once',
    ask: 'A call returns 401 because the token expired. What happens?',
    answer: 'We get a new token and retry that call once. The OAuth connection in Mule can do this for us. If it is still 401 after a fresh token, the credentials themselves are wrong, so we alert instead of looping.',
  },
  {
    id: 'api-timeout',
    at: 'target',
    only: 'api',
    title: 'Timeout after the API saved',
    breaks: 'The call times out, but the API had already saved the orders.',
    fix: [
      s('target', 'warn', 'The API saves the orders, but its response arrives after Mule\'s timeout.'),
      s('process', 'warn', 'Mule sees a timeout, so the message is redelivered.'),
      s('target', 'ok', 'The message carries an idempotency key. The API has seen it, so it returns success without saving again.'),
    ],
    without: [s('process', 'bad', 'The message is redelivered with no idempotency key.'), s('target', 'bad', 'The API saves the same 100 orders a second time.')],
    result: { fix: OK(), without: { received: 1000, delivered: 1000, dup: 100 } },
    pattern: 'Idempotency key',
    ask: 'The call times out, but the API had already saved the data. Is it saved twice when you retry?',
    answer: 'Not if every request carries an idempotency key, such as the message ID in a header. The API recognises a key it has processed and returns success without saving again. A timeout does not tell you whether the work happened, so retries must be safe to repeat.',
  },
]

const fill = (text, c) => text.replace(/\{(\w+)\}/g, (m, k) => c[k] ?? m)
export const RESULT_KEYS = [
  ['received', 'Sent by the source'],
  ['delivered', 'Delivered'],
  ['rejected', 'Rejected'],
  ['dlq', 'In the dead letter queue'],
  ['dup', 'Saved twice'],
  ['skipped', 'Skipped as a repeat'],
  ['waiting', 'Stuck or waiting'],
  ['lost', 'Lost'],
]

// the failures for a source and target, with the text filled in
export function failuresFor(source, target) {
  const c = { ...SOURCES[source], ...TARGETS[target] }
  return FAILURES.filter((f) => !f.only || f.only === target).map((f) => {
    const steps = (list) => list?.map((x) => ({ ...x, text: fill(x.text, c) }))
    return {
      ...f,
      title: fill(f.title, c),
      breaks: fill(f.breaks, c),
      ask: fill(f.ask, c),
      answer: fill(f.answer, c),
      fix: steps(f.fix),
      recover: steps(f.recover) ?? [],
      without: steps(f.without),
      result: { fix: { lost: 0, dup: 0, dlq: 0, rejected: 0, skipped: 0, waiting: 0, ...f.result.fix }, without: f.result.without && { lost: 0, dup: 0, dlq: 0, rejected: 0, skipped: 0, waiting: 0, ...f.result.without } },
    }
  })
}
export const nodeLabel = (id, source, target) => {
  const c = { ...SOURCES[source], ...TARGETS[target] }
  const n = NODES.find(([k]) => k === id)
  return [n[1](c), n[2]]
}
