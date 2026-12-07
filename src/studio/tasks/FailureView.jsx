import { useState } from 'react'
import { markSolved, solvedIds } from '../../failure-lab/engine.js'
import { failureOf, systemOf } from '../../failure-lab/systems/index.js'
import { checkFailure } from '../failure.js'
import { useStudio } from '../store.js'
import './task.css'

// The bottom view of a failure opened from the Failure Lab: what happened, what to look at, and the check of the file.
export default function FailureView() {
  const { state, closeTask } = useStudio()
  const open = state.failure
  const sys = systemOf(open?.sys)
  const f = failureOf(sys, open?.id)
  const [hints, setHints] = useState(0)
  const [result, setResult] = useState(null)
  const [tool, setTool] = useState(null)
  // read on every render: a check that passes marks the failure solved in storage, and the next render shows it
  const done = f ? solvedIds().has(f.id) : false
  if (!f) return <div className="tk-root tk-empty">No failure is open.</div>
  const g = f.guide
  const text = state.project.files[open.path] ?? ''

  function check() {
    const r = checkFailure(f, text)
    setResult(r)
    if (r.ok) markSolved(f.id)
  }

  return (
    <div className="tk-root">
      <div className="tk-head">
        <b className="tk-title">{f.title}</b>
        <span className="tk-tag">{sys.name}</span>
        <span className="tk-spacer" />
        <a className="tk-link" href={`#/failure-lab?sys=${sys.id}&f=${f.id}`}>Open in the Failure Lab</a>
        <button className="tk-link" onClick={closeTask}>Close</button>
      </div>
      <div className="tk-cols">
        <div className="tk-brief">
          <div className="tk-md">
            <p><b>What happened.</b> {g.plain.happened}</p>
            <p><b>What you have to do.</b> {g.plain.goal}</p>
            <p>Fix the XML in <code>{open.path.split('/').pop()}</code>. Only some parts of it are wrong: the rest must stay as it is.</p>
          </div>
          {g.tools.filter((t) => t.relevant).map((t) => (
            <details key={t.id} open={tool === t.id} onToggle={(e) => e.target.open && setTool(t.id)}>
              <summary>{t.title}</summary>
              <pre className="tk-pre">{t.text}</pre>
            </details>
          ))}
        </div>
        <div className="tk-side">
          {(result?.ok || done) && <div className="tk-solved" role="status"><span>Fixed. This failure is solved.</span></div>}
          <div className="tk-bar">
            <button className="tk-btn tk-primary" onClick={check}>Check my fix</button>
            <button className="tk-btn" disabled={hints >= g.edit.hints.length} onClick={() => setHints(hints + 1)}>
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
          {result?.error && <p className="tk-err">{result.error}</p>}
          {result && !result.ok && !result.error && (
            result.notes ? (
              <ul className="tk-fails">
                {result.notes.filter((n) => !n.ok).map((n) => (
                  <li key={n.id}>{n.note}</li>
                ))}
              </ul>
            ) : (
              <p className="tk-err">The XML does not match the fix yet.</p>
            )
          )}
        </div>
      </div>
    </div>
  )
}
