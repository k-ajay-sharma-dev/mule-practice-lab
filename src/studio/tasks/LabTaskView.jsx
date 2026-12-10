import { useEffect, useMemo, useState } from 'react'
import { useStudio } from '../store.js'
import { useHost } from '../host.js'
import { checkFix, checkLabTask, projectCounts, requirementsOf } from '../lab-task.js'
import { helpFor } from './task-help.js'
import './task.css'
import CopyForAi from '../../components/CopyForAi.jsx'
import { buildTaskPrompt, LAB_KINDS } from '../../study/lab-prompt.js'

// The Studio task of a Platform Lab: build the flow of the integration in the project. The components of the team's XML
// are the requirements; each is ticked when the project has it. When all are ticked the host (the lab) is told.
export default function LabTaskView() {
  const host = useHost()
  const { state, designOf } = useStudio()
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
  const done = all || host?.taskDone
  const next = results.findIndex((r) => !r.pass)
  // "How to do it" under each line: a build task has it; a small task of a go-live part asks for it with `hints` and brings its model answer in fixedFiles
  const showHow = task.build || (task.hints && task.checks && task.fixedFiles)
  // a task can bring its own title (the go-live labs: "Set the properties of the app"); the usual ones follow its kind
  const title = task.title ?? (task.build ? 'Build the project' : fix ? 'Find the cause and fix the flow' : 'Build the integration flow')
  const copy = (kind) => buildTaskPrompt({ title, brief: task.brief, results: results.map((r) => ({ ...r, pass: done || r.pass })), files, active: state.active }, kind)
  return (
    <div className="tk-root">
      <div className="tk-head">
        <b className="tk-title">{title}</b>
        <span className="tk-tag">{state.project.name}</span>
        {host?.projects?.length > 1 && (
          <label className="tk-tag" title="This lab has several Studio projects: pick the one a step names">
            Project{' '}
            <select value={state.project.name} aria-label="Studio project" onChange={(e) => host.openProject?.(e.target.value)}>
              {host.projects.map((p) => <option key={p.name} value={p.name}>{p.name}{p.done ? ' (done)' : ''}</option>)}
            </select>
          </label>
        )}
        <span className="tk-spacer" />
        <CopyForAi className="tk-how-btn" about="Copies the task, what is ticked so far and your files." source={{ kinds: LAB_KINDS, build: copy }} />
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
          {done && <div className="tk-solved" role="status"><span>{task.doneText ?? (task.build ? 'The project is built. The task is done.' : fix ? 'The flow is fixed. The task is done.' : 'The flow is built. The task is done.')}</span></div>}
          <div className="tk-bar"><b className="tk-count">{done ? results.length : passed} of {results.length} {task.countText ?? (task.build ? 'parts of the project in place' : fix ? 'conditions met' : 'parts of the flow in place')}</b></div>
          {showHow && (
            <p className="tk-how-note">
              {done ? (
                <>Every line keeps <b>How it was done</b>: open it to look back at the file, the flow and the XML of that part.</>
              ) : (
                <>Work from top to bottom. Open <b>How to do it</b> under a line for the file, the flow and the components to drag in. Some settings have no field on the canvas: type them in Configuration XML.</>
              )}
            </p>
          )}
          <ul className="tk-reqs">
            {results.map((r, i) => {
              const ok = done || r.pass
              return (
                <li key={r.label + i} className="tk-req" data-pass={ok}>
                  {r.group && r.group !== results[i - 1]?.group && <div className="tk-req-group">{r.group}</div>}
                  <div className="tk-req-row">
                    <span className={`tk-req-mark${ok ? ' is-ok' : i === next ? ' is-next' : ''}`} aria-label={ok ? 'Done' : i === next ? 'Next step' : 'To do'}>
                      {ok ? '✓' : ''}
                    </span>
                    <span className="tk-req-label">{r.label}</span>
                  </div>
                  {/* the help stays after a line is ticked, so the learner can look back at how it was done */}
                  {showHow && <How check={task.checks[i]} files={task.fixedFiles} next={!ok && i === next} done={ok} />}
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </div>
  )
}

// where the line is done and with what; the XML of that part stays closed until asked for
function How({ check, files, next, done }) {
  const [open, setOpen] = useState(false)
  const parts = open ? helpFor(check, files) : []
  return (
    <div className="tk-how">
      <button type="button" className={`tk-how-btn${done ? ' is-done' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '▾' : '▸'} {done ? 'How it was done' : 'How to do it'}
        {next && <span className="tk-next">next step</span>}
      </button>
      {open && !parts.length && <div className="tk-how-part">Read the line above: it names the file or setting to change.</div>}
      {parts.map((p, i) => (
        <div className="tk-how-part" key={i}>
          <div>Open <code>{p.file}</code>{p.flow && <> and find (or create) the flow <code>{p.flow}</code></>}.</div>
          {p.kind === 'text' && <div>It is a text file: open it from the Package Explorer and type the lines.</div>}
          {p.kind === 'global' && <div>This file has no flow: use its Global Elements tab or its Configuration XML tab.</div>}
          {p.kind === 'flow' && p.components.length > 0 && <div>Use from the Mule Palette: {p.components.join(', ')}.</div>}
          {p.unknown.length > 0 && <div>Not in the Mule Palette, type in Configuration XML: <code>{p.unknown.join(', ')}</code>.</div>}
          {p.address && <div>The address <code>{p.address}</code> goes in the Path field of HTTP Request (or the url attribute in the XML).</div>}
          {p.numbers.length > 0 && <div>The field {p.numbers.join(', ')} only takes a number: type the property in Configuration XML.</div>}
          {p.xmlOnly && <div><b>The canvas has no field for part of this line.</b> Type it in the Configuration XML tab of <code>{p.file}</code>, copying from the XML below.</div>}
          <details>
            <summary>Show the XML for this part</summary>
            <pre>{p.xml}</pre>
          </details>
        </div>
      ))}
    </div>
  )
}
