// The systems of the Failure Lab, in the order the page shows them. Each file holds the failures of one system in the
// shape described at the top of systems/sftp.js.
import sftp from './sftp.js'
import ftp from './ftp.js'
import blob from './blob.js'
import fileshare from './fileshare.js'
import anypointmq from './anypointmq.js'
import activemq from './activemq.js'
import servicebus from './servicebus.js'
import kafka from './kafka.js'
import sqlserver from './sqlserver.js'
import oracle from './oracle.js'
import batch from './batch.js'
import email from './email.js'
import http from './http.js'
import salesforce from './salesforce.js'

export const SYSTEMS = [
  { id: 'sftp', name: 'SFTP', group: 'Files', about: 'Vendor files on an SFTP server: partial files, bad files, reconnection, memory, duplicates, sessions', failures: sftp },
  { id: 'ftp', name: 'FTP and FTPS', group: 'Files', about: 'Active mode behind a cloud firewall, ASCII transfer corrupting gzip files, an FTPS truststore pinned to one certificate, a recursive listing of a huge folder, and password rotation with secure properties per environment', failures: ftp },
  { id: 'blob', name: 'Azure Blob Storage', group: 'Files', about: 'A multi-GB blob filling the heap, an in-memory stream buffer too small for month-end archives, a 2 GB export sent as one PUT, a 9 million row CSV loaded row by row, an expired SAS token and a listing that stops at the first 5,000 blobs', failures: blob },
  { id: 'fileshare', name: 'Azure File Share', group: 'Files', about: 'A file the writer still holds open, a share that hits its quota, file names the share refuses, a watermark that skips late copied files, and a lost mount that sends writes to the local disk', failures: fileshare },
  { id: 'anypointmq', name: 'Anypoint MQ', group: 'Messaging', about: 'AUTO ack losing failed orders, an ack timeout shorter than the work causing duplicates, a poison message looping with no dead letter queue, a message over the 10 MB limit, and an outage pushing good orders into the dead letter queue', failures: anypointmq },
  { id: 'activemq', name: 'ActiveMQ (JMS)', group: 'Messaging', about: 'Orders lost with no transaction, a bad message redelivered forever, topic messages missed without a durable subscription, events out of order across consumers, no failover broker URL, and one consumer hoarding the queue through prefetch', failures: activemq },
  { id: 'servicebus', name: 'Azure Service Bus', group: 'Messaging', about: 'Lock lost when processing outlasts the lock duration, dead letters piling up unseen, receive and delete losing messages on a crash, a retried send creating duplicates, and a subscription filter defeated by the default rule', failures: servicebus },
  { id: 'kafka', name: 'Kafka', group: 'Messaging', about: 'Rebalance loops from slow polls, offsets committed before the write, poison records that block a partition, events without a key arriving out of order, acks=1 losing events on a broker failure, and duplicates after a rebalance', failures: kafka },
  { id: 'sqlserver', name: 'SQL Server', group: 'Databases', about: 'A deadlock from two flows locking tables in opposite order, a missing index that turns an UPDATE into a table scan, a report with no paging, a runaway query with no queryTimeout, a pool smaller than the flow concurrency and an Always On failover that leaves the app on the old node', failures: sqlserver },
  { id: 'oracle', name: 'Oracle', group: 'Databases', about: 'A deadlock from rows locked in different orders, a number bind that turns a key lookup into a full scan, runaway queries with no queryTimeout, ORA-12519 from pools sized past the database limit, connections dropped by a firewall idle timeout and ORA-01000 open cursors from a lookup in a loop', failures: oracle },
  { id: 'batch', name: 'Batch jobs and large files', group: 'Batch and large files', about: 'Block size against record size and memory, maxFailedRecords 0 stopping the job, one database call per record in place of an aggregator, a redeploy starting the job twice on one file, and record variables that never reach On Complete', failures: batch },
  { id: 'email', name: 'Email (IMAP and SMTP)', group: 'APIs and apps', about: 'An IMAP listener that reads every mail again after a redeploy, logins refused once basic auth is off, the SMTP rate limit, a report too big to attach, and one alert mail per failed record flooding support', failures: email },
  { id: 'http', name: 'HTTP APIs', group: 'APIs and apps', about: 'A slow partner API hitting the 10 second timeout, a connection pool too small for the load, retries that hammer a rate limited API, a retried POST creating duplicate orders, a certificate missing in the truststore, and a validator that counts a 400 as success', failures: http },
  { id: 'salesforce', name: 'Salesforce', group: 'APIs and apps', about: 'API limit spent by one call per record, row locks from parallel child loads, duplicate records from a retried create, deleted records missed by query, and JWT login after the integration user is deactivated', failures: salesforce },
]

export const systemOf = (id) => SYSTEMS.find((s) => s.id === id)
export const failureOf = (sys, id) => sys?.failures.find((f) => f.id === id)
