import { useEffect, useState } from 'react'
import { failureOf, systemOf } from '../failure-lab/systems/index.js'
import { checkIncident, holds, studioChanges, textChanges } from '../lab/incident-file.js'
import { SECOND } from '../lab/incidents/index.js'
import { useStudio } from './store.js'
import { useHost } from './host.js'
import './tasks/task.css'

// The Studio task of a production incident, one small task for each change, each with how to do it and its own tick.
// The ticks run as the learner types; when the file is fixed the lab is told.
export default function IncidentTaskView() {
  const host = useHost()
  const { state } = useStudio()
  const task = host.task
  const f = failureOf(systemOf(task.sys), task.incident)
  const result = f ? checkIncident(f, state.project.files[task.path] ?? '') : null
  const ok = Boolean(result?.ok)
  useEffect(() => {
    if (ok && !host.taskDone) host.finishTask?.()
  }, [ok, host])
  if (!f) return <div className="tk-root tk-empty">This incident has no task in Studio.</div>
  const later = SECOND[f.id]
  // once the new problem shows, the view holds the second change and no longer the first fix
  if (task.second && later?.path && later.built) {
    const built = later.built(state.project.files)
    const rows = (later.files ?? []).flatMap((x) => textChanges(x.path, x.before, x.after).map((c) => ({ ...c, done: built || (!c.moved && holds(state.project.files[x.path] ?? '', c)) })))
    return <Tasks title={`New problem: ${f.second.title}`} project={state.project.name} happened={f.second.symptom} goal={f.second.fix.find((o) => o.ok).label} rows={rows} done={built} how={rows.length ? null : later.how(f)} />
  }
  const text = state.project.files[task.path] ?? ''
  const rows = studioChanges(f).map((c) => ({ ...c, done: ok || (c.drops ? holds(text, { find: c.find, put: '', kept: c.kept }) : Boolean(result.notes?.find((n) => n.id === c.id)?.ok)) }))
  return <Tasks title={`Fix: ${f.title}`} project={state.project.name} happened={f.guide.plain.happened} goal={f.guide.plain.goal} hints={f.guide.edit.hints} rows={rows} done={ok} error={result.error} />
}

function Tasks({ title, project, happened, goal, hints, rows, done, error, how }) {
  const next = rows.findIndex((r) => !r.done)
  return (
    <div className="tk-root tk-flow">
      <div className="tk-head">
        <b className="tk-title">{title}</b>
        <span className="tk-tag">{project}</span>
        <span className="tk-spacer" />
      </div>
      <div className="tk-cols">
        <div className="tk-brief">
          <div className="tk-md">
            <p><b>What happened.</b> {happened}</p>
            <p><b>What you have to do.</b> {goal}</p>
            {hints?.length > 0 && <><p><b>How to do it.</b></p>{hints.flatMap(steps).map((h) => <p key={h}>{h}</p>)}</>}
          </div>
        </div>
        <div className="tk-side">
          {done && <div className="tk-solved" role="status"><span>All changes are in. Project, Team, Commit and Push, then redeploy in Runtime Manager.</span></div>}
          {!done && error && <p className="tk-err">{error}</p>}
          {how && <p className="tk-note">{how}</p>}
          {rows.length > 0 && <div className="tk-bar"><b className="tk-count">{rows.filter((r) => r.done).length} of {rows.length} changes made</b></div>}
          <ol className="tk-list">
            {rows.map((r, i) => <Change key={r.id} change={r} number={i + 1} next={i === next} />)}
          </ol>
        </div>
      </div>
    </div>
  )
}

// a hint with numbered edits reads one edit to a line
const steps = (hint) => (/(^| )1\. /.test(hint) ? hint.split(/ (?=\d{1,2}\. )/) : [hint])

const name = (path) => path.split('/').at(-1)

function Change({ change: c, number, next }) {
  const [open, setOpen] = useState(null)
  const shown = open ?? next
  const where = c.component ? <> at <code>&lt;{c.component}&gt;</code></> : null
  return (
    <li data-state={c.done ? 'pass' : 'idle'}>
      <span className="tk-mark" aria-label={c.done ? 'done' : 'to do'}>{c.done ? '✔' : '○'}</span>
      <span className="tk-line">
        <span className="tk-label">{number}. {c.say ?? <>{c.put ? (c.find ? 'Change' : 'Add') : 'Remove'} {c.component ? (c.all?.length ? c.all : [c.component]).map((t, i) => <span key={t}>{i > 0 && ', '}<code>&lt;{t}&gt;</code></span>) : 'the line'} in {name(c.path)}</>}</span>
        {!c.done && (
          <div className="tk-how">
            <button type="button" className="tk-how-btn" aria-expanded={shown} onClick={() => setOpen(!shown)}>{shown ? '▾' : '▸'} How to do it</button>
            {shown && (
              <div className="tk-how-part">
                <div>Open <code>{c.path}</code> (Configuration XML tab){where}.</div>
                {c.find ? <><div>Find:</div><pre>{c.find}</pre></> : <div>{c.after ? <>Add after the line <code>{c.after}</code>:</> : 'Add at the top of the file:'}</div>}
                {c.put ? <>{c.find && <div>Replace it with:</div>}<pre>{c.put}</pre></> : <div>Delete it.</div>}
              </div>
            )}
          </div>
        )}
      </span>
    </li>
  )
}
