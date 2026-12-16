import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import NavIcon from '../components/NavIcons.jsx'
import { categoryBySlug } from '../data/categories.js'
import { problemById, problems } from '../data/problems.js'
import { TICKET_PATH } from '../lab/brightmart-ticket-path.js'
import { SCENARIOS } from '../lab/brightmart-scenarios.js'
import { PLATFORM_GROUPS, platformLabLink } from '../store/lab-groups.js'
import { readSolvedLabs } from '../store/labs.js'
import { onRemoteChange, writeLocal } from '../store/local.js'
import { statusOf, todayKey, useActivity, useProgress, useReview } from '../store/progress.js'
import { useSolvedTickets } from '../store/tickets.js'
import { buildWeek, cleanPlan, DEFAULT_HOURS, groupOf, HOURS, isDone, keyOf, manualOf, mondayOf, monthOf, stageOf, STAGES, VERSION, weekDays, weekNumber, WEEKS } from '../study/week.js'
import './weekly.css'

const PLAN_KEY = 'pl.week'

// the groups of the Platform Lab that matter most for a job come first
const FIRST_GROUPS = ['API-led project', 'API operations', 'Failed jobs', 'Full life cycle', 'Anypoint Studio']
const rank = (name) => (FIRST_GROUPS.includes(name) ? FIRST_GROUPS.indexOf(name) : FIRST_GROUPS.length)
const LABS = [...PLATFORM_GROUPS].sort((a, b) => rank(a.name) - rank(b.name)).flatMap((g) => g.labs)
const TICKETS = TICKET_PATH.flatMap((g) => g.tickets.map(([id, title]) => ({ id, title })))
const titles = (list) => new Map(list.map((x) => [x.id, x.title]))
const LAB_TITLES = titles(LABS)
const TICKET_TITLES = titles(TICKETS)
const SCENARIO_TITLES = titles(SCENARIOS)

// label, icon and colour of each kind of work
const GROUPS = {
  dataweave: ['DataWeave Lab', 'dataweave', 'connectors'],
  java: ['Java Lab', 'java', 'enterprise'],
  mulesoft: ['Platform & Runtime', 'mulesoft', 'files'],
  flows: ['Flow Design', 'flows', 'routers'],
  'api-design': ['API Design', 'api-design', 'sources'],
  lab: ['Platform Lab', 'lab', 'database'],
  ticket: ['Support tickets', 'incidents', 'errors'],
  scenario: ['Guided scenarios', 'tracks', 'messaging'],
  project: ['Your own project', 'projects', 'modules'],
  mock: ['Interview practice', 'mock', 'scopes'],
  apply: ['Job search', 'stories', 'scopes'],
  explain: ['Revise', 'interview', 'core'],
}
const groupLook = (group) => GROUPS[group] ?? [categoryBySlug.get(group)?.label ?? group, group, 'core']
// minutes for what has no estimate of its own
const MINUTES = { lab: 45, ticket: 25, scenario: 30, project: 120, mock: 45, apply: 60, explain: 30 }

function describe(item) {
  if (item.kind === 'problem') {
    const p = problemById.get(item.id)
    return p && { title: p.title, to: `/${p.category}/${p.id}`, minutes: p.estMinutes, level: p.level.toLowerCase() }
  }
  if (item.kind === 'lab') return LAB_TITLES.has(item.id) && { title: LAB_TITLES.get(item.id), to: platformLabLink(item.id), minutes: MINUTES.lab }
  if (item.kind === 'ticket') return TICKET_TITLES.has(item.id) && { title: TICKET_TITLES.get(item.id), to: '/platform-lab?apps=break', minutes: MINUTES.ticket }
  if (item.kind === 'scenario') return SCENARIO_TITLES.has(item.id) && { title: SCENARIO_TITLES.get(item.id), to: '/platform-lab?apps=guided', minutes: MINUTES.scenario }
  return manualOf(item.id) && { ...manualOf(item.id), minutes: MINUTES[item.id] }
}

const timeText = (minutes) => (minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`)
const share = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0)

// the saved plan, re-read when a sync brings one from another device
const read = () => {
  try {
    return localStorage.getItem(PLAN_KEY)
  } catch {
    return null
  }
}
const subscribe = (listener) => onRemoteChange((key) => key === PLAN_KEY && listener())
const parse = (raw) => {
  try {
    return cleanPlan(JSON.parse(raw))
  } catch {
    return null
  }
}

function Ring({ value }) {
  const r = 52
  const length = 2 * Math.PI * r
  return (
    <svg className="wk-ring" viewBox="0 0 128 128" role="img" aria-label={`${value}% of this week done`}>
      <circle cx="64" cy="64" r={r} className="wk-ring-track" />
      {value > 0 && <circle cx="64" cy="64" r={r} className="wk-ring-fill" strokeDasharray={`${(value / 100) * length} ${length}`} transform="rotate(-90 64 64)" />}
      <text x="64" y="64" className="wk-ring-value">
        {value}%
      </text>
      <text x="64" y="84" className="wk-ring-note">
        this week
      </text>
    </svg>
  )
}

function Stat({ icon, label, value, note, to }) {
  const body = (
    <>
      <span className="wk-stat-icon">
        <NavIcon name={icon} />
      </span>
      <span className="wk-stat-label">{label}</span>
      <strong className="wk-stat-value">{value}</strong>
      <span className="wk-stat-note">{note}</span>
    </>
  )
  return to ? (
    <Link className="wk-card wk-stat" to={to}>
      {body}
    </Link>
  ) : (
    <div className="wk-card wk-stat">{body}</div>
  )
}

// problems solved on each day of this week
function Activity({ week, activity }) {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label, i) => {
    const d = new Date(`${week}T12:00:00`)
    d.setDate(d.getDate() + i)
    const key = todayKey(d)
    return { label, key, solved: activity[key]?.solved ?? 0 }
  })
  const top = Math.max(2, ...days.map((d) => d.solved))
  const total = days.reduce((n, d) => n + d.solved, 0)
  return (
    <section className="wk-card">
      <h2>
        Problems solved this week <span className="wk-count">{total}</span>
      </h2>
      <div className="wk-bars">
        {days.map((d) => (
          <div key={d.key} className={`wk-bar${d.key === todayKey() ? ' today' : ''}`} title={`${d.label}: ${d.solved} solved`}>
            <span className="wk-bar-value">{d.solved || ''}</span>
            <span className="wk-bar-area">
              <span style={{ height: `${(d.solved / top) * 100}%` }} />
            </span>
            <span className="wk-bar-day">{d.label}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

export default function WeeklyPage() {
  const progress = useProgress()
  const review = useReview()
  const activity = useActivity()
  const solvedTickets = useSolvedTickets()
  const [solvedLabs] = useState(readSolvedLabs)
  const remote = useSyncExternalStore(subscribe, read)
  const [local, setLocal] = useState(() => parse(read()))
  useEffect(() => setLocal(parse(remote)), [remote])

  const context = useMemo(
    () => ({ problems, progress, labs: LABS, solvedLabs, tickets: TICKETS, solvedTickets, scenarios: SCENARIOS }),
    [progress, solvedLabs, solvedTickets],
  )
  const week = mondayOf()

  function save(next) {
    setLocal(next)
    writeLocal(PLAN_KEY, JSON.stringify(next))
  }

  // a new week: what was not finished is still open, so it is picked again first
  const stale = !local || local.week !== week || local.v !== VERSION
  useEffect(() => {
    if (!stale) return
    const start = local?.start ?? week
    const hours = local?.hours ?? DEFAULT_HOURS
    const sameWeek = local?.week === week
    const ticked = sameWeek ? local.ticked : []
    const seen = [...new Set([...(local?.seen ?? []), ...(sameWeek ? [] : (local?.ticked ?? []))])]
    const keep = sameWeek ? local.items.filter((i) => isDone(i, context, ticked)) : []
    save({ v: VERSION, start, week, hours, ticked, seen, items: buildWeek({ number: weekNumber(start, week), hours, context, seen, keep }) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stale])

  if (stale) return null

  const number = weekNumber(local.start, week)
  const stage = stageOf(number)
  const month = monthOf(number)
  const items = local.items.filter(describe)
  const done = (item) => isDone(item, context, local.ticked)
  const doneCount = items.filter(done).length
  const percent = share(doneCount, items.length)
  const left = items.filter((i) => !done(i))
  const minutesLeft = left.reduce((n, i) => n + (describe(i).minutes ?? 0), 0)
  const next = left.find((i) => describe(i).to)
  const groups = new Map()
  for (const item of items) {
    const g = groupOf(item, context)
    groups.set(g, [...(groups.get(g) ?? []), item])
  }

  const today = todayKey()
  const due = Object.entries(review).filter(([id, r]) => r.due <= today && problemById.has(id)).length
  const solved = problems.filter((p) => statusOf(progress[p.id]) === 'solved').length
  const areas = ['dataweave', 'mulesoft', 'flows', 'api-design', 'incidents', 'java'].map((slug) => {
    const all = problems.filter((p) => p.category === slug)
    return { slug, label: groupLook(slug)[0], total: all.length, solved: all.filter((p) => statusOf(progress[p.id]) === 'solved').length }
  })
  areas.push({ slug: 'lab', label: 'Platform Lab', total: LABS.length, solved: LABS.filter((l) => solvedLabs[l.id]).length })

  const toggle = (key) => save({ ...local, ticked: local.ticked.includes(key) ? local.ticked.filter((x) => x !== key) : [...local.ticked, key] })

  function changeHours(hours) {
    const keep = items.filter(done)
    save({ ...local, hours, items: buildWeek({ number, hours, context, seen: local.seen, keep }) })
  }

  function addMore() {
    const extra = buildWeek({ number, hours: local.hours, context, seen: [...local.seen, ...local.ticked] }).filter(
      (i) => i.kind !== 'do' && !done(i) && !local.items.some((x) => keyOf(x) === keyOf(i)),
    )
    save({ ...local, items: [...local.items, ...extra] })
  }

  return (
    <div className="wk">
      <header className="wk-card wk-hero">
        <div className="wk-hero-text">
          <span className="wk-eyebrow">
            Week {Math.min(number, WEEKS)} of {WEEKS} · {weekDays(week)}
          </span>
          <h1>{stage.title}</h1>
          <p>Goal for month {month}: {stage.goal}</p>
          <div className="wk-actions">
            {next ? (
              <Link className="btn btn-primary wk-next" to={describe(next).to} title={describe(next).title}>
                <span>Continue: {describe(next).title}</span>
                <span aria-hidden="true">→</span>
              </Link>
            ) : (
              <button className="btn btn-primary" onClick={addMore}>
                {left.length ? 'Add more' : 'Week finished. Add more'}
              </button>
            )}
            <div className="wk-hours" role="group" aria-label="Hours this week">
              {HOURS.map((h) => (
                <button key={h} className={h === local.hours ? 'active' : ''} aria-pressed={h === local.hours} onClick={() => changeHours(h)}>
                  {h}h
                </button>
              ))}
            </div>
          </div>
        </div>
        <Ring value={percent} />
      </header>

      <div className="wk-stats">
        <Stat icon="weekly" label="Tasks done" value={`${doneCount}/${items.length}`} note="this week" />
        <Stat icon="mock" label="Time left" value={timeText(minutesLeft)} note="estimate for this week" />
        <Stat icon="dashboard" label="Solved so far" value={solved + Object.keys(solvedLabs).length + Object.keys(solvedTickets).length} note={`${solved} problems · ${Object.keys(solvedLabs).length} labs · ${Object.keys(solvedTickets).length} tickets`} to="/dashboard" />
        <Stat icon="review" label="Due for review" value={due} note={due ? 'open the review list' : 'nothing waiting'} to="/review" />
      </div>

      <ol className="wk-card wk-road" aria-label="The six months">
        {STAGES.map((s, i) => {
          const from = i ? STAGES[i - 1].to : 0
          const fill = share(Math.max(0, Math.min(number - 1, s.to) - from), s.to - from)
          return (
            <li key={s.title} className={i + 1 === month ? 'now' : ''} aria-current={i + 1 === month ? 'step' : undefined}>
              <span className="wk-road-bar">
                <span style={{ width: `${i + 1 === month ? Math.max(fill, 8) : fill}%` }} />
              </span>
              <span className="wk-road-month">Month {i + 1}</span>
              <span className="wk-road-title">{s.title}</span>
            </li>
          )
        })}
      </ol>

      <div className="wk-main">
        <div className="wk-tasks">
          {[...groups].map(([group, list]) => {
            const [label, icon, tone] = groupLook(group)
            const complete = list.filter(done).length
            const area = areas.find((a) => a.slug === (group === 'ticket' ? null : group))
            // solved work of this kind that is not in the list: the ones ticked here are already counted on the card
            const before = (group === 'ticket' ? Object.keys(solvedTickets).length : (area?.solved ?? 0)) - complete
            return (
              <section key={group} className="wk-card wk-group" style={{ '--tone': `var(--g-${tone})` }}>
                <h2>
                  <span className="wk-icon">
                    <NavIcon name={icon} />
                  </span>
                  {label}
                  <span className="wk-count">
                    {complete}/{list.length}
                  </span>
                </h2>
                {before > 0 && <p className="wk-before">{before} already solved, left out of this list</p>}
                <div className="wk-meter">
                  <span style={{ width: `${share(complete, list.length)}%` }} />
                </div>
                <ul>
                  {list.map((item) => {
                    const { title, to, minutes, level } = describe(item)
                    const isComplete = done(item)
                    const manual = item.kind === 'do' || item.kind === 'scenario'
                    return (
                      <li key={keyOf(item)} className={isComplete ? 'done' : ''}>
                        <input
                          type="checkbox"
                          checked={isComplete}
                          disabled={!manual}
                          onChange={() => toggle(keyOf(item))}
                          aria-label={`${title}: ${isComplete ? 'done' : manual ? 'mark as done' : 'ticks itself when you solve it'}`}
                          title={manual ? 'Tick it when you have done it' : 'Ticks itself when you solve it'}
                        />
                        <span className="wk-task">
                          {to ? <Link to={to}>{title}</Link> : <span>{title}</span>}
                          <span className="wk-meta">
                            {level && <span className={`wk-level ${level}`}>{level}</span>}
                            {minutes && <span>{timeText(minutes)}</span>}
                          </span>
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>

        <aside className="wk-side">
          <Activity week={week} activity={activity} />
          <section className="wk-card">
            <h2>Overall progress</h2>
            <ul className="wk-areas">
              {areas.map((a) => (
                <li key={a.slug}>
                  <Link to={a.slug === 'lab' ? '/platform-lab' : `/${a.slug}`}>{a.label}</Link>
                  <span className="wk-count">
                    {a.solved}/{a.total}
                  </span>
                  <span className="wk-meter">
                    <span style={{ width: `${share(a.solved, a.total)}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <p className="muted small">Solved work is never planned again. What you don't finish comes back next week.</p>
        </aside>
      </div>
    </div>
  )
}
