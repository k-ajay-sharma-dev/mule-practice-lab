import { useEffect, useState } from 'react'
import { failureOf, systemOf } from '../failure-lab/systems/index.js'
import { checkIncident } from '../lab/incident-file.js'
import { useStudio } from './store.js'
import { useHost } from './host.js'
import './tasks/task.css'

// The Studio task of a production incident: what the fixed file must do, hints, and the check of the file. The check
// runs as the learner types; when it passes the lab is told.
export default function IncidentTaskView() {
  const host = useHost()
  const { state } = useStudio()
  const task = host.task
  const f = failureOf(systemOf(task.sys), task.incident)
  const [hints, setHints] = useState(0)
  const [asked, setAsked] = useState(false)
  const text = state.project.files[task.path] ?? ''
  const result = f ? checkIncident(f, text) : null
  const ok = Boolean(result?.ok)
  useEffect(() => {
    if (ok && !host.taskDone) host.finishTask?.()
  }, [ok, host])
  if (!f) return <div className="tk-root tk-empty">This incident has no task in Studio.</div>
  const g = f.guide
  return (
    <div className="tk-root tk-flow">
      <div className="tk-head">
        <b className="tk-title">Fix: {f.title}</b>
        <span className="tk-tag">{state.project.name}</span>
        <span className="tk-spacer" />
      </div>
      <div className="tk-cols">
        <div className="tk-brief">
          <div className="tk-md">
            <p><b>What happened.</b> {g.plain.happened}</p>
            <p><b>What you have to do.</b> {g.plain.goal}</p>
            <p>Fix <code>{task.path}</code> in the Configuration XML tab (or the text editor for other files). Only some parts of it are wrong: the rest must stay as it is.</p>
          </div>
        </div>
        <div className="tk-side">
          {ok && <div className="tk-solved" role="status"><span>The file is fixed. Commit and push, then redeploy in Runtime Manager.</span></div>}
          <div className="tk-bar">
            <button type="button" className="tk-btn tk-primary" onClick={() => setAsked(true)}>Check my fix</button>
            <button type="button" className="tk-btn" disabled={hints >= g.edit.hints.length} onClick={() => setHints(hints + 1)}>
              Hint ({hints} of {g.edit.hints.length})
            </button>
          </div>
          {hints > 0 && (
            <div className="tk-hintbox">
              {g.edit.hints.slice(0, hints).map((h) => (
                <span key={h}>{h}</span>
              ))}
            </div>
          )}
          {asked && result.error && <p className="tk-err">{result.error}</p>}
          {asked && !ok && !result.error && (result.notes ? (
            <ul className="tk-fails">
              {result.notes.filter((n) => !n.ok).map((n) => (
                <li key={n.id}>{n.note}</li>
              ))}
            </ul>
          ) : (
            <p className="tk-err">The file does not hold the fix yet.</p>
          ))}
        </div>
      </div>
    </div>
  )
}
