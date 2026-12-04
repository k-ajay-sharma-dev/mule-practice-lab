import { useEffect } from 'react'
import StudioPage from '../../studio/StudioPage.jsx'

// A Studio of its own inside the Platform Lab: no project of a lab behind it. Open Build Task (File menu, toolbar or
// Ctrl+Shift+T) lists the flow tasks; each one opens as a new project with the systems of the task behind Run, Debug and
// the Test Client. It opens the task list once, when the learner arrives.
// The curated tasks, easy first, on the topics of the interviews: queues, Azure Blob, SFTP and FTP, SQL Server, Oracle,
// email, batch and large files.
export const CURATED = [
  'fl-151', // Anypoint MQ: acknowledge only after the row is saved
  'fl-163', // Azure Blob: a name of its own for every upload
  'fl-200', // FTP into SQL Server: wait for the upload, archive or park
  'fl-058', // Oracle update, then an ActiveMQ topic
  'fl-081', // email: the exception digest with a CSV attachment
  'fl-259', // a 3 GB SFTP file into SQL Server through a batch job
  'fl-057', // SFTP into Oracle with bulk insert
  'fl-039', // batch job: accept policies and On Complete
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
