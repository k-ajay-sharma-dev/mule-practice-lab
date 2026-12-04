import { useEffect } from 'react'
import StudioPage from '../../studio/StudioPage.jsx'

// A Studio of its own inside the Platform Lab: no project of a lab behind it. Open Build Task (File menu, toolbar or
// Ctrl+Shift+T) lists the flow tasks; each one opens as a new project with the systems of the task behind Run, Debug and
// the Test Client. It opens the task list once, when the learner arrives.
// The curated tasks, easy first, on the topics of the interviews: queues, Azure Blob, SFTP and FTP, SQL Server, Oracle,
// email, batch and large files.
export const CURATED = [
  // beginner
  'fl-151', // Anypoint MQ: acknowledge only after the row is saved
  'fl-152', // JMS: route each message to the queue of its sales channel
  'fl-153', // Anypoint MQ: split one big message into one per sale
  'fl-163', // Azure Blob: a name of its own for every upload
  'fl-200', // FTP into SQL Server: wait for the upload, archive or park
  'fl-187', // SFTP: nightly store master data CSV
  'fl-058', // Oracle update, then an ActiveMQ topic
  'fl-081', // email: the exception digest with a CSV attachment
  'fl-259', // a 3 GB SFTP file into SQL Server through a batch job
  'fl-260', // large files: park an oversized file, check the size from the attributes
  // intermediate
  'fl-057', // SFTP into Oracle with bulk insert
  'fl-039', // batch job: accept policies and On Complete
  'fl-016', // email: invoice attachments from a mailbox
  'fl-079', // IMAP attachments to Azure Blob, move only on success
  'fl-073', // HTTP invoices into Azure Blob with date folders
  'fl-071', // FTP price files into SQL Server with archive and error folders
  'fl-217', // large file into SQL Server through a batch job
  'fl-154', // JMS: validate, refuse a repeat, send an ACK
  'fl-060', // ActiveMQ virtual topic into Oracle with manual ack
  // advanced
  'fl-072', // polling a bank SFTP folder safely
  'fl-080', // POP3 mailbox: land first
  'fl-148', // Kafka retry topic and dead letter topic
  'fl-078', // SQL Server outbox to an SQS FIFO queue
  'fl-170', // 200,000 line blob into Oracle staging in a batch aggregator
  'fl-194', // multi GB settlement file from SFTP into the database
]

export default function StudioWorkspace() {
  useEffect(() => {
    const t = setTimeout(() => window.dispatchEvent(new Event('st-open-tasks')), 150)
    return () => clearTimeout(t)
  }, [])
  return (
    <main className="pc-main pc-studio">
      <StudioPage embedded curated={CURATED} />
    </main>
  )
}
