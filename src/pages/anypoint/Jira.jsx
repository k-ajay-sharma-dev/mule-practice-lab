// Jira: the team's software project in the style of Jira Cloud. A sprint board, the backlog and the issue view with its
// child issues, details and activity. A lab with a ticket puts it on the board, assigned to you: its steps are the
// sub-tasks, the status follows the work, and you close it with a root cause comment.
import { useEffect, useState } from 'react'
import './skins/jira.css'
import { dayText } from '../../lab/platform.js'
import * as jr from '../../lab/jira.js'
import { developmentOf } from '../../lab/github.js'

const TYPE_COLOR = { Bug: '#e2483d', Story: '#63ba3c', Task: '#4bade8', 'Sub-task': '#4bade8' }
function TypeIcon({ type }) {
  const c = TYPE_COLOR[type] ?? '#4bade8'
  return (
    <svg className="jr-type" width="16" height="16" viewBox="0 0 16 16" role="img" aria-label={type}>
      <rect width="16" height="16" rx="3" fill={c} />
      {type === 'Bug' && <circle cx="8" cy="8" r="3.5" fill="#fff" />}
      {type === 'Story' && <path d="M5 4h6v8l-3-2-3 2z" fill="#fff" />}
      {type === 'Task' && <path d="M4.5 8.2l2.3 2.3 4.7-5" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />}
      {type === 'Sub-task' && (
        <>
          <rect x="4" y="4" width="5" height="5" rx="1" fill="none" stroke="#fff" strokeWidth="1.4" />
          <rect x="7" y="7" width="5" height="5" rx="1" fill="#fff" />
        </>
      )}
    </svg>
  )
}
function PriorityIcon({ priority }) {
  const shape = {
    High: ['#e2483d', 'M3 10l5-4 5 4'],
    Medium: ['#e2b203', 'M3 6h10M3 10h10'],
    Low: ['#4688ec', 'M3 6l5 4 5-4'],
  }[priority] ?? ['#626f86', 'M3 8h10']
  return (
    <svg className="jr-prio" width="16" height="16" viewBox="0 0 16 16" role="img" aria-label={`Priority: ${priority}`}>
      <path d={shape[1]} stroke={shape[0]} strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
function Avatar({ name, size = 24 }) {
  if (!name)
    return (
      <span className="jr-avatar jr-avatar-none" style={{ width: size, height: size }} title="Unassigned" aria-label="Unassigned">
        ?
      </span>
    )
  const p = jr.PEOPLE[name] ?? { initials: name.slice(0, 2).toUpperCase(), color: '#626f86' }
  return (
    <span className="jr-avatar" style={{ width: size, height: size, background: p.color, fontSize: size * 0.42 }} title={name} aria-label={name}>
      {p.initials}
    </span>
  )
}
const LOZ = { 'To Do': 'todo', 'In Progress': 'prog', 'In Review': 'prog', Done: 'done' }
const Lozenge = ({ status }) => <span className={`jr-loz jr-loz-${LOZ[status]}`}>{status}</span>

export default function Jira({ state, update, ticket }) {
  const [view, setView] = useState('board')
  const [openKey, setOpenKey] = useState(null)
  const [find, setFind] = useState('')
  const [mine, setMine] = useState(false)
  const y = state.jira
  const now = state.clock

  // the ticket of the lab: its sub-tasks are the steps, except the step that closes it
  const subs = ticket ? ticket.steps.map((s, i) => ({ step: s, done: ticket.done[i] })).filter((x) => !x.step.ticket) : []
  const keys = ticket ? jr.childKeys(ticket.issue, subs.length) : []
  const status = ticket ? jr.statusOf(y, subs.map((x) => x.done)) : null
  const first = subs.findIndex((x) => !x.done)
  const children = subs.map((x, i) => ({ key: keys[i], type: 'Sub-task', summary: x.step.title, how: x.step.ask ? 'A question to answer. Answer it in the steps panel of the lab.' : x.step.how, status: x.done ? 'Done' : i === first && status !== 'To Do' ? 'In Progress' : 'To Do', assignee: jr.YOU }))
  const created = y?.created ?? ticket?.issue.created ?? now
  const own = ticket ? { ...ticket.issue, created, status, assignee: jr.YOU, mine: true, updated: Math.max(created, y?.started ?? 0, y?.review ?? 0, y?.closed ?? 0, ...(y?.comments ?? []).map((c) => c.t)) } : null
  const all = [own, ...jr.TEAM_ISSUES].filter(Boolean)
  const words = find.trim().toLowerCase()
  const shown = all.filter((i) => (!mine || i.assignee === jr.YOU) && (!words || `${i.key} ${i.summary}`.toLowerCase().includes(words)))
  const open = all.find((i) => i.key === openKey)

  // Escape closes the issue, the way the issue dialog of Jira closes
  useEffect(() => {
    if (!openKey) return undefined
    const key = (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setOpenKey(null)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [openKey])

  return (
    <main className="pc-main jr-app">
      <header className="jr-top">
        <span className="jr-grid" aria-hidden="true">
          ⋮⋮⋮
        </span>
        <span className="jr-logo">
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
            <rect width="22" height="22" rx="5" fill="#0c66e4" />
            <path d="M11 4.5l6.5 6.5-6.5 6.5-6.5-6.5z" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinejoin="round" />
            <circle cx="11" cy="11" r="1.8" fill="#fff" />
          </svg>
          <b>Jira</b>
        </span>
        <nav className="jr-top-nav" aria-label="Jira">
          <span>Your work</span>
          <span className="on">Projects</span>
          <span>Filters</span>
          <span>Dashboards</span>
        </nav>
        <span className="jr-create" title="Not part of the lab">
          + Create
        </span>
        <span className="jr-grow" />
        <span className="jr-search" aria-hidden="true">
          Search
        </span>
        <Avatar name={jr.YOU} />
      </header>
      <div className="jr-shell">
        <nav className="jr-side" aria-label="Project">
          <div className="jr-proj">
            <span className="jr-proj-icon" aria-hidden="true">
              BM
            </span>
            <span>
              <b>{jr.PROJECT.name}</b>
              <small>Software project</small>
            </span>
          </div>
          <h4>Planning</h4>
          <button type="button" disabled title="Not part of the lab">
            Timeline
          </button>
          <button type="button" className={view === 'backlog' ? 'on' : ''} aria-current={view === 'backlog' ? 'page' : undefined} onClick={() => setView('backlog')}>
            Backlog
          </button>
          <button type="button" className={view === 'board' ? 'on' : ''} aria-current={view === 'board' ? 'page' : undefined} onClick={() => setView('board')}>
            Board
          </button>
          <h4>Development</h4>
          <button type="button" disabled title="Not part of the lab">
            Code
          </button>
          <button type="button" disabled title="Not part of the lab">
            Releases
          </button>
        </nav>
        <section className="jr-page">
          <p className="jr-crumb">
            Projects <span>/</span> {jr.PROJECT.name}
          </p>
          <div className="jr-title">
            <h1>{view === 'board' ? jr.PROJECT.sprint : 'Backlog'}</h1>
            <span className="jr-grow" />
            {view === 'board' && (
              <button type="button" className="jr-btn" disabled title="The sprint ends on Friday">
                Complete sprint
              </button>
            )}
          </div>
          <div className="jr-tools">
            <input className="jr-input" type="search" aria-label={view === 'board' ? 'Search board' : 'Search backlog'} placeholder={view === 'board' ? 'Search board' : 'Search backlog'} value={find} onChange={(e) => setFind(e.target.value)} />
            <span className="jr-faces">
              {Object.keys(jr.PEOPLE).map((n) => (
                <Avatar key={n} name={n} size={28} />
              ))}
            </span>
            <button type="button" className={`jr-btn jr-quiet${mine ? ' on' : ''}`} aria-pressed={mine} onClick={() => setMine(!mine)}>
              Only my issues
            </button>
          </div>
          {!ticket && <p className="jr-note">No ticket in this lab is assigned to you. The board shows the rest of the team's sprint.</p>}
          {view === 'board' ? <Board issues={shown} open={setOpenKey} /> : <Backlog issues={shown} open={setOpenKey} />}
        </section>
      </div>
      {open && <Issue issue={open} subtasks={open.mine ? children : []} dev={open.mine ? developmentOf(state, open.key) : null} y={open.mine ? y : null} now={now} update={update} close={() => setOpenKey(null)} />}
    </main>
  )
}

function Card({ issue, open }) {
  return (
    <button type="button" className="jr-card" onClick={() => open(issue.key)}>
      <span className="jr-card-sum">{issue.summary}</span>
      {issue.labels?.length > 0 && (
        <span className="jr-labels">
          {issue.labels.slice(0, 2).map((l) => (
            <span key={l}>{l}</span>
          ))}
        </span>
      )}
      <span className="jr-card-foot">
        <TypeIcon type={issue.type} />
        <span className={`jr-key${issue.status === 'Done' ? ' jr-key-done' : ''}`}>{issue.key}</span>
        <span className="jr-grow" />
        {issue.points !== undefined && <span className="jr-points" title="Story point estimate">{issue.points}</span>}
        <PriorityIcon priority={issue.priority} />
        <Avatar name={issue.assignee} />
      </span>
    </button>
  )
}

function Board({ issues, open }) {
  return (
    <div className="jr-board">
      {jr.STATUSES.map((s) => {
        const list = issues.filter((i) => i.status === s)
        return (
          <section key={s} className="jr-col" aria-label={s}>
            <h3>
              {s} <span>{list.length}</span>
              {s === 'Done' && <span className="jr-tick" aria-hidden="true">✓</span>}
            </h3>
            {list.map((i) => (
              <Card key={i.key} issue={i} open={open} />
            ))}
          </section>
        )
      })}
    </div>
  )
}

function Backlog({ issues, open }) {
  return (
    <section className="jr-sprint">
      <h3>
        {jr.PROJECT.sprint} <small>({issues.length} issues)</small>
      </h3>
      <ul className="jr-rows">
        {issues.map((i) => (
          <li key={i.key}>
            <button type="button" onClick={() => open(i.key)}>
              <TypeIcon type={i.type} />
              <span className={`jr-key${i.status === 'Done' ? ' jr-key-done' : ''}`}>{i.key}</span>
              <span className="jr-row-sum">{i.summary}</span>
              <Lozenge status={i.status} />
              {i.points !== undefined && <span className="jr-points">{i.points}</span>}
              <PriorityIcon priority={i.priority} />
              <Avatar name={i.assignee} />
            </button>
          </li>
        ))}
        {issues.length === 0 && <li className="jr-none">No issues match.</li>}
      </ul>
    </section>
  )
}

// the moves Jira offers from each status of the lab ticket
const MOVES = { 'To Do': ['In Progress'], 'In Progress': ['In Review'], 'In Review': ['Done'], Done: [] }

function Issue({ issue, subtasks: children, dev, y, now, update, close }) {
  const [menu, setMenu] = useState(false)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('comments')
  const [draft, setDraft] = useState('')
  const [writing, setWriting] = useState(false)
  const [child, setChild] = useState(null)
  const doneCount = children.filter((c) => c.status === 'Done').length
  const comments = issue.mine ? (y?.comments ?? []) : []
  function move(to) {
    setMenu(false)
    setError('')
    if (to === 'In Progress') return update(jr.startWork)
    if (to === 'In Review') return setError('Automation moves the ticket to In Review when every sub-task is Done.')
    const why = jr.closeError({ jira: y }, issue.status, issue)
    if (why) return setError(why)
    update((s) => jr.close(s, issue))
  }
  const save = () => {
    update((s) => jr.addComment(s, issue, draft))
    setDraft('')
    setWriting(false)
    setError('')
  }
  return (
    <div className="jr-modal-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="jr-modal" role="dialog" aria-modal="true" aria-label={`${issue.key} ${issue.summary}`}>
        <div className="jr-modal-top">
          <span className="jr-crumb">
            {jr.PROJECT.name} <span>/</span> <TypeIcon type={issue.type} /> {issue.key}
          </span>
          <span className="jr-grow" />
          <button type="button" className="jr-x" aria-label="Close" onClick={close}>
            ✕
          </button>
        </div>
        <div className="jr-issue">
          <h2 className="jr-sum">{issue.summary}</h2>
          <div className="jr-main">
            <h4>Description</h4>
            {(Array.isArray(issue.description) ? issue.description : [issue.description]).map((p) => (
              <p key={p}>{p}</p>
            ))}
            {issue.acceptance && (
              <>
                <h4>Acceptance criteria</h4>
                <ul className="jr-ac">
                  {issue.acceptance.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </>
            )}
            {children.length > 0 && (
              <section className="jr-children">
                <h4>
                  Child issues <span className="jr-dim">{Math.round((doneCount / children.length) * 100)}% Done</span>
                </h4>
                <div className="jr-bar" role="progressbar" aria-valuemin={0} aria-valuemax={children.length} aria-valuenow={doneCount} aria-label="Child issues done">
                  <i style={{ width: `${(doneCount / children.length) * 100}%` }} />
                </div>
                <ul className="jr-rows">
                  {children.map((c) => (
                    <li key={c.key}>
                      <button type="button" aria-expanded={child === c.key} onClick={() => setChild(child === c.key ? null : c.key)}>
                        <TypeIcon type="Sub-task" />
                        <span className={`jr-key${c.status === 'Done' ? ' jr-key-done' : ''}`}>{c.key}</span>
                        <span className="jr-row-sum">{c.summary}</span>
                        <Lozenge status={c.status} />
                        <Avatar name={c.assignee} />
                      </button>
                      {child === c.key && <p className="jr-child-how">{c.how}</p>}
                    </li>
                  ))}
                </ul>
                <p className="jr-dim">A sub-task turns Done when the work in the console is done. The lab steps panel shows the same list.</p>
              </section>
            )}
            <h4>Activity</h4>
            <div className="jr-tabs" role="tablist" aria-label="Activity">
              {[
                ['comments', 'Comments'],
                ['history', 'History'],
              ].map(([k, t]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
                  {t}
                </button>
              ))}
            </div>
            {tab === 'comments' ? (
              <>
                {issue.mine && (
                  <div className="jr-comment-new">
                    <Avatar name={jr.YOU} size={32} />
                    {writing ? (
                      <div className="jr-editor">
                        <textarea className="jr-input" rows={4} autoFocus aria-label="Comment" value={draft} onChange={(e) => setDraft(e.target.value)} />
                        <div className="jr-row">
                          <button type="button" className="jr-btn jr-primary" disabled={!draft.trim()} onClick={save}>
                            Save
                          </button>
                          <button type="button" className="jr-btn jr-quiet" onClick={() => (setWriting(false), setDraft(''))}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button type="button" className="jr-input jr-fake" onClick={() => setWriting(true)}>
                        Add a comment...
                      </button>
                    )}
                  </div>
                )}
                <ul className="jr-comments">
                  {[...comments].reverse().map((c, i) => (
                    <li key={i}>
                      <Avatar name={c.by} size={32} />
                      <div>
                        <b>{c.by}</b> <span className="jr-dim" title={dayText(c.t)}>{jr.ago(c.t, now)}</span>
                        <p>{c.text}</p>
                      </div>
                    </li>
                  ))}
                  {comments.length === 0 && <li className="jr-none">No comments yet.</li>}
                </ul>
              </>
            ) : (
              <ul className="jr-comments">
                {(issue.mine ? jr.historyOf(issue, y) : [{ t: now, by: issue.reporter, text: 'created the issue' }]).reverse().map((h, i) => (
                  <li key={i}>
                    <Avatar name={h.by === 'Automation for Jira' ? null : h.by} size={32} />
                    <div>
                      <b>{h.by}</b> {h.text}
                      <div className="jr-dim">{dayText(h.t)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <aside className="jr-aside">
            <div className="jr-status">
              <button type="button" className={`jr-status-btn jr-loz-${LOZ[issue.status]}`} aria-haspopup="menu" aria-expanded={menu} disabled={!issue.mine || issue.status === 'Done'} title={issue.mine ? undefined : 'Assigned to someone else'} onClick={() => setMenu(!menu)}>
                {issue.status} ▾
              </button>
              {menu && (
                <div className="jr-menu" role="menu">
                  {MOVES[issue.status].map((to) => (
                    <button key={to} type="button" role="menuitem" onClick={() => move(to)}>
                      <span className="jr-arrow">→</span> <Lozenge status={to} />
                    </button>
                  ))}
                </div>
              )}
            </div>
            {error && (
              <p className="jr-error" role="alert">
                {error}
              </p>
            )}
            <details className="jr-details" open>
              <summary>Details</summary>
              <dl>
                <dt>Assignee</dt>
                <dd>
                  <Avatar name={issue.assignee} /> {issue.assignee ?? 'Unassigned'}
                </dd>
                <dt>Reporter</dt>
                <dd>
                  <Avatar name={issue.reporter} /> {issue.reporter}
                </dd>
                <dt>Labels</dt>
                <dd className="jr-labels">
                  {(issue.labels ?? []).map((l) => (
                    <span key={l}>{l}</span>
                  ))}
                </dd>
                <dt>Priority</dt>
                <dd>
                  <PriorityIcon priority={issue.priority} /> {issue.priority}
                </dd>
                <dt>Sprint</dt>
                <dd className="jr-link">{jr.PROJECT.sprint}</dd>
                <dt>Story point estimate</dt>
                <dd>{issue.points ?? 'None'}</dd>
                {issue.component && (
                  <>
                    <dt>Components</dt>
                    <dd>{issue.component}</dd>
                  </>
                )}
              </dl>
            </details>
            {dev && (
              <details className="jr-details jr-dev" open>
                <summary>Development</summary>
                {dev.branches.length + dev.prs.length + dev.commits.length === 0 ? (
                  <p className="jr-dim">Name a GitHub branch after {issue.key}, such as {issue.key}-short-name, and start the commit message with {issue.key}. Both then show here.</p>
                ) : (
                  <ul>
                    {dev.branches.map((b) => (
                      <li key={`b:${b.repo}:${b.name}`}>
                        <span aria-hidden="true">⑂</span> <code>{b.name}</code> <span className="jr-dim">in {b.repo}</span>
                      </li>
                    ))}
                    {dev.prs.map((p) => (
                      <li key={`p:${p.repo}:${p.id}`}>
                        <span aria-hidden="true">⇄</span> {p.repo} #{p.id} <Lozenge status={p.status === 'merged' ? 'Done' : p.status === 'open' ? 'In Review' : 'To Do'} /> <span className="jr-dim">{p.status === 'merged' ? 'merged' : p.status}</span>
                      </li>
                    ))}
                    {dev.commits.map((c) => (
                      <li key={`c:${c.repo}:${c.sha}`}>
                        <span aria-hidden="true">◉</span> <code>{c.sha}</code> {c.message} <span className="jr-dim">in {c.repo}{c.branch ? ` on ${c.branch}` : ' on main'}</span>
                        {c.description && <span className="jr-dim"> ({c.description})</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            )}
            {issue.mine && (
              <p className="jr-dim jr-dates">
                Created {dayText(issue.created)}
                <br />
                Updated {jr.ago(issue.updated, now)}
              </p>
            )}
          </aside>
        </div>
      </div>
    </div>
  )
}
