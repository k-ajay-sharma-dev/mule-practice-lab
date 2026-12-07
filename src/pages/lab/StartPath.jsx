import { useState } from 'react'
import { PLATFORM_GROUPS } from '../../store/lab-groups.js'
import { readSolvedLabs } from '../../store/labs.js'
import { useSyncStatus } from '../../sync/status.js'
import { BRANCHES, nextOnPath, PATH, PATH_IDS } from './start-path.js'
import './start-path.css'

const titles = new Map(PLATFORM_GROUPS.flatMap((g) => g.labs.map((l) => [l.id, l.title])))
const groups = new Map(PLATFORM_GROUPS.map((g) => [g.name, g.labs]))

// The Start here view of the Platform Lab: seven steps with their core labs, and one button for the next one.
export default function StartPath({ onOpen }) {
  useSyncStatus() // a sync can bring labs solved on another device
  const solved = readSolvedLabs()
  const done = (ids) => ids.filter((id) => solved[id]).length
  const next = nextOnPath(solved)
  const current = PATH.find((s) => s.labs.includes(next))?.id
  const [open, setOpen] = useState(current ?? PATH[0].id)
  const total = done(PATH_IDS)

  const lab = (id, n) => (
    <li key={id}>
      <button type="button" className={`sp-lab${id === next ? ' sp-next' : ''}`} onClick={() => onOpen(id)}>
        <span className={`sp-mark${solved[id] ? ' sp-done' : ''}`} aria-hidden="true">
          {solved[id] ? '✓' : n}
        </span>
        <span>{titles.get(id) ?? id}</span>
        {solved[id] ? <span className="lab-badge lab-approved">solved</span> : id === next && <span className="lab-badge">next</span>}
      </button>
    </li>
  )

  const practice = (name) => {
    const labs = groups.get(name) ?? []
    return (
      <details key={name} className="sp-group">
        <summary>
          {name}{' '}
          <span className="muted">
            {done(labs.map((l) => l.id))}/{labs.length}
          </span>
        </summary>
        <ul className="sp-list">{labs.map((l, i) => lab(l.id, i + 1))}</ul>
      </details>
    )
  }

  return (
    <div className="sp">
      <section className="sp-top">
        <div>
          <b>
            {total} of {PATH_IDS.length} labs on the route
          </b>
          <p className="muted small">One project, from the first design to support in Production. Work from step 1 to step 7.</p>
          <progress value={total} max={PATH_IDS.length} aria-label="Progress on the route" />
        </div>
        {next ? (
          <button type="button" className="btn btn-primary" onClick={() => onOpen(next)}>
            {total ? 'Continue' : 'Start'}: {titles.get(next) ?? next}
          </button>
        ) : (
          <b>Route finished.</b>
        )}
      </section>

      <ol className="sp-steps">
        {PATH.map((s, i) => (
          <li key={s.id} className={`sp-step${s.id === current ? ' sp-current' : ''}`}>
            <button type="button" className="sp-head" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}>
              <span className={`sp-num${done(s.labs) === s.labs.length ? ' sp-done' : ''}`}>{i + 1}</span>
              <span className="sp-name">
                <b>{s.title}</b>
                <span className="muted small">{s.goal}</span>
              </span>
              <span className="muted small">
                {done(s.labs)}/{s.labs.length}
              </span>
            </button>
            {open === s.id && (
              <div className="sp-body">
                <ul className="sp-list">{s.labs.map((id, n) => lab(id, n + 1))}</ul>
                <p className="muted small">More practice</p>
                {s.more.map(practice)}
              </div>
            )}
          </li>
        ))}
      </ol>

      <section>
        <h2>Optional: other systems</h2>
        <p className="muted small">Take these after step 3 if your project uses them.</p>
        {BRANCHES.map(practice)}
      </section>
    </div>
  )
}
