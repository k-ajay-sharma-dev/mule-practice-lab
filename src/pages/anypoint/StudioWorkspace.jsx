import { useEffect } from 'react'
import StudioPage from '../../studio/StudioPage.jsx'

// A Studio of its own inside the Platform Lab: no project of a lab behind it. Open Build Task (File menu, toolbar or
// Ctrl+Shift+T) lists the flow tasks; each one opens as a new project with the systems of the task behind Run, Debug and
// the Test Client. It opens the task list once, when the learner arrives.
export default function StudioWorkspace() {
  useEffect(() => {
    const t = setTimeout(() => window.dispatchEvent(new Event('st-open-tasks')), 150)
    return () => clearTimeout(t)
  }, [])
  return (
    <main className="pc-main pc-studio">
      <StudioPage embedded />
    </main>
  )
}
