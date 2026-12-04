import { useEffect, useMemo, useState } from 'react'
import { useStudio } from '../store.js'
import { useHost } from '../host.js'
import { checkFix, checkLabTask, projectCounts, requirementsOf, wrapMule } from '../lab-task.js'
import './task.css'

// The Studio task of a Platform Lab: build the flow of the integration in the project. The components of the team's XML
// are the requirements; each is ticked when the project has it. When all are ticked the host (the lab) is told.
export default function LabTaskView({ onHide = null }) {
  const host = useHost()
  const { state, designOf, setFile, openFile, setBottom } = useStudio()
  const [shown, setShown] = useState(false)
  const task = host?.task
  const requirements = useMemo(() => {
    try {
      return task ? requirementsOf(task.xml) : []
    } catch {
      return []
    }
  }, [task])
  const files = state.project.files
  const fix = Boolean(task?.checks)
  const [have, setHave] = useState({})
  const [snap, setSnap] = useState(files)
  useEffect(() => {
    const timer = setTimeout(() => (fix ? setSnap(files) : setHave(projectCounts(files, designOf))), 300)
    return () => clearTimeout(timer)
  }, [files, designOf, fix])
  const results = fix ? checkFix(task.checks, snap) : checkLabTask(requirements, have)
  const passed = results.filter((r) => r.pass).length
  const all = results.length > 0 && passed === results.length
  useEffect(() => {
    if (all && !host?.taskDone) host?.finishTask?.()
  }, [all, host])
  if (!task) return <div className="tk-root tk-empty">This lab has no task in Studio.</div>
  const MODEL = 'src/main/mule/model-answer.xml'
  const showModel = () => {
    if (!window.confirm('Show the model answer? It opens as a new file. The task counts only what is in your own files.')) return
    // the files of the model answer open outside src/, so the checks never count them
    const modelPath = (p) => `model-answer/${p.replace(/^src\/main\//, '')}`
    for (const [path, text] of Object.entries(task.fixedFiles ?? {})) setFile(modelPath(path), text)
    const body = fix ? task.fixed : task.xml
    if (body) setFile(MODEL, wrapMule(body))
    const first = Object.keys(task.fixedFiles ?? {}).find((p) => p.endsWith('.xml')) ?? Object.keys(task.fixedFiles ?? {})[0]
    openFile(body ? MODEL : modelPath(first))
    setShown(true)
  }
  const done = all || host?.taskDone
  return (
    <div className="tk-root">
      <div className="tk-head">
        <b className="tk-title">{task.build ? 'Build the project' : fix ? 'Find the cause and fix the flow' : 'Build the integration flow'}</b>
        <span className="tk-tag">{state.project.name}</span>
        <span className="tk-spacer" />
        <button className="tk-link" onClick={onHide ?? (() => setBottom('properties'))}>Hide task</button>
        <button className="tk-link" onClick={showModel} disabled={shown}>{shown ? 'Model answer is open' : 'Show the model answer'}</button>
      </div>
      <div className="tk-cols">
        <div className="tk-brief">
          <div className="tk-md">
            {task.brief ? (
              <div style={{ whiteSpace: 'pre-wrap' }}>
                {task.brief.split(/`([^`]+)`/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}
              </div>
            ) : (
              <>
                <p>The APIkit scaffold only answers with the examples of the specification. The integration needs a flow that moves the data. Build it in this project: add the components on the right to a flow of <code>{state.project.name}.xml</code>, with the connector configurations they need, and set each one from the request in the Inbox.</p>
                <p>Use the canvas (drag from the Mule Palette) or Configuration XML. Each line names the component and the setting that tells it apart (the variable, the path, the table, the format). It ticks when the project has that component with that setting.</p>
              </>
            )}
          </div>
        </div>
        <div className="tk-side">
          {done && <div className="tk-solved" role="status"><span>{task.build ? 'The project is built. The task is done.' : fix ? 'The flow is fixed. The task is done.' : 'The flow is built. The task is done.'}</span></div>}
          <div className="tk-bar"><b className="tk-count">{done ? results.length : passed} of {results.length} {task.build ? 'parts of the project in place' : fix ? 'conditions met' : 'parts of the flow in place'}</b></div>
          <ul className="tk-reqs">
            {results.map((r, i) => (
              <li key={r.label + i} data-pass={done || r.pass} style={{ listStyle: 'none', color: done || r.pass ? '#2e7d32' : 'inherit' }}>
                {r.group && r.group !== results[i - 1]?.group && <div style={{ fontWeight: 700, color: 'var(--tk-ink, #333)', margin: '10px 0 3px' }}>{r.group}</div>}
                {done || r.pass ? '✔' : '○'} {r.label}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}
