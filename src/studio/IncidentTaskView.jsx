import { useEffect, useMemo, useState } from 'react'
import { failureOf, systemOf } from '../failure-lab/systems/index.js'
import { checkIncident, holds, studioChanges, studioHow, textChanges, textHow } from '../lab/incident-file.js'
import { SECOND } from '../lab/incidents/index.js'
import { useStudio } from './store.js'
import { useHost } from './host.js'
import './tasks/task.css'
import CopyForAi from '../components/CopyForAi.jsx'
import { LAB_KINDS, taskPrompt } from '../study/lab-prompt.js'

// The Studio task of a production incident, one small task for each change, each with how to do it and its own tick.
// The ticks run as the learner types; when the file is fixed the lab is told.
export default function IncidentTaskView() {
  const host = useHost()
  const { state } = useStudio()
  const task = host.task
  const f = failureOf(systemOf(task.sys), task.incident)
  const result = f ? checkIncident(f, state.project.files[task.path] ?? '') : null
  const ok = Boolean(result?.ok)
  // how each change is made with the screens of Studio: it depends on the incident only
  const inStudio = useMemo(() => {
    if (!f) return {}
    const files = task.second ? (SECOND[f.id]?.files ?? []) : []
    return files.length ? Object.assign({}, ...files.map((x) => textHow(x.path, x.before, x.after))) : studioHow(f)
  }, [f, task.second])
  useEffect(() => {
    if (ok && !host.taskDone) host.finishTask?.()
  }, [ok, host])
  if (!f) return <div className="tk-root tk-empty">This incident has no task in Studio.</div>
  const later = SECOND[f.id]
  // once the new problem shows, the view holds the second change and no longer the first fix
  if (task.second && later?.path && later.built) {
    const built = later.built(state.project.files)
    const rows = (later.files ?? []).flatMap((x) => textChanges(x.path, x.before, x.after).map((c) => ({ ...c, inStudio: inStudio[c.id], done: built || (!c.moved && holds(state.project.files[x.path] ?? '', c)) })))
    return <Tasks title={`New problem: ${f.second.title}`} project={state.project.name} happened={f.second.symptom} goal={f.second.fix.find((o) => o.ok).label} rows={rows} done={built} how={rows.length ? null : later.how(f)} />
  }
  const text = state.project.files[task.path] ?? ''
  const rows = studioChanges(f).map((c) => ({ ...c, inStudio: inStudio[c.id], done: ok || (c.drops ? holds(text, { find: c.find, put: '', kept: c.kept }) : Boolean(result.notes?.find((n) => n.id === c.id)?.ok)) }))
  return <Tasks title={`Fix: ${f.title}`} project={state.project.name} happened={f.guide.plain.happened} goal={f.guide.plain.goal} hints={f.guide.edit.hints} rows={rows} done={ok} error={result.error} />
}

function Tasks({ title, project, happened, goal, hints, rows, done, error, how }) {
  const next = rows.findIndex((r) => !r.done)
  const { state } = useStudio()
  // the files the changes are in, and the one on screen
  const files = () => [...new Set([...rows.map((r) => r.path), state.active])].filter((p) => state.project.files[p] !== undefined).map((p) => [p, state.project.files[p]])
  return (
    <div className="tk-root tk-flow">
      <div className="tk-head">
        <b className="tk-title">{title}</b>
        <span className="tk-tag">{project}</span>
        <span className="tk-spacer" />
        <CopyForAi className="tk-how-btn" about="Copies the task, your changes so far and the files." source={{ kinds: LAB_KINDS, build: (kind) => taskPrompt({ title, happened, goal, rows, files: files() }, kind) }} />
      </div>
      <div className="tk-cols">
        <div className="tk-brief">
          <div className="tk-md">
            <p><b>What happened.</b> {happened}</p>
            <p><b>What you have to do.</b> {goal}</p>
            {hints?.length > 0 && <><p><b>How to do it.</b></p>{rows.some((r) => r.inStudio) && <p>Without typing XML: open How to do it under each change for the component and the field to set. The same changes in the XML:</p>}{hints.flatMap(steps).map((h) => <p key={h}>{h}</p>)}</>}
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

// a value as it is typed into a field: short ones in the line, SQL and DataWeave below it
const Value = ({ value }) => (/\n/.test(value) || value.length > 60 ? <pre>{value}</pre> : <code>{value}</code>)

const Setting = ({ label, value }) => (value === '' ? <>clear <b>{label}</b></> : <>set <b>{label}</b> to <Value value={value} /></>)

// the change made on the canvas, in the Properties view or in Global Elements
function InStudio({ how, path }) {
  return (
    <>
      <div>With <code>{name(path)}</code> open on the Message Flow tab:</div>
      {how.lines.map((line, i) => (
        <div key={`${i} ${line.say}`}>
          {line.say}
          {line.values.length === 0 && '.'}
          {line.values.length === 1 && <>, <Setting label={line.values[0][0]} value={line.values[0][1]} />.</>}
          {line.values.length > 1 && <>, and:<ul>{line.values.map(([label, value]) => <li key={`${label} ${value}`}><Setting label={label} value={value} /></li>)}</ul></>}
        </div>
      ))}
      {how.rest && <div>Part of this change has no field: type that part in the XML, as below.</div>}
    </>
  )
}

function Change({ change: c, number, next }) {
  const [open, setOpen] = useState(null)
  // the change may be in another file than the one on screen, with much the same components in it
  const { state, openFile } = useStudio()
  const elsewhere = c.path && state.active !== c.path
  // the next change opens its help by itself; a done one keeps it, closed until asked for
  const shown = open ?? (next && !c.done)
  const where = c.component ? <> at <code>&lt;{c.component}&gt;</code></> : null
  return (
    <li data-state={c.done ? 'pass' : 'idle'}>
      <span className="tk-mark" aria-label={c.done ? 'done' : 'to do'}>{c.done ? '✔' : '○'}</span>
      <span className="tk-line">
        <span className="tk-label">{number}. {c.say ?? <>{c.move ? 'Move' : c.put ? (c.find ? 'Change' : 'Add') : 'Remove'}{' '}{c.component ? (c.all?.length ? c.all : [c.component]).map((t, i) => <span key={t}>{i > 0 && ', '}<code>&lt;{t}&gt;</code></span>) : 'the line'} in {name(c.path)}</>}</span>
        {!c.done && elsewhere && (
          <div className="tk-err">
            This change is in <b>{name(c.path)}</b>{state.active ? <>, but you have {name(state.active)} open</> : null}.{' '}
            <button type="button" className="tk-how-btn" onClick={() => openFile(c.path)}>Open {name(c.path)}</button>
          </div>
        )}
        {/* the help stays after the change is made, to look back at how it was done */}
        {(
          <div className="tk-how">
            <button type="button" className={`tk-how-btn${c.done ? ' is-done' : ''}`} aria-expanded={shown} onClick={() => setOpen(!shown)}>{shown ? '▾' : '▸'} {c.done ? 'How it was done' : 'How to do it'}</button>
            {shown && (
              <div className="tk-how-part">
                {c.inStudio && <InStudio how={c.inStudio} path={c.path} />}
                {c.move && <div>Move it, do not delete it. Already deleted it? Undo (Ctrl+Z), or add a new one in the new place with the values below.</div>}
                <div>{c.inStudio ? 'Or in the XML: open' : 'Open'} <code>{c.path}</code> (Configuration XML tab){where}.</div>
                {c.move ? (
                  <><div>Cut this and paste it after the line <code>{c.after}</code>:</div><pre>{c.put}</pre></>
                ) : (
                  <>
                    {c.find ? <><div>Find:</div><pre>{c.find}</pre></> : <div>{c.after ? <>Add after the line <code>{c.after}</code>:</> : 'Add at the top of the file:'}</div>}
                    {c.put ? <>{c.find && <div>Replace it with:</div>}<pre>{c.put}</pre></> : <div>Delete it.</div>}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </span>
    </li>
  )
}
