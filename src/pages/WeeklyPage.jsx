import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { categoryBySlug } from '../data/categories.js'
import { problemById, problems } from '../data/problems.js'
import { TICKET_PATH } from '../lab/brightmart-ticket-path.js'
import { SCENARIOS } from '../lab/brightmart-scenarios.js'
import { PLATFORM_GROUPS, platformLabLink } from '../store/lab-groups.js'
import { readSolvedLabs } from '../store/labs.js'
import { onRemoteChange, writeLocal } from '../store/local.js'
import { statusOf, todayKey, useProgress, useReview } from '../store/progress.js'
import { useSolvedTickets } from '../store/tickets.js'
import { buildWeek, cleanPlan, DEFAULT_HOURS, HOURS, isDone, keyOf, manualOf, mondayOf, monthOf, groupOf, stageOf, weekDays, weekNumber, WEEKS } from '../study/week.js'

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

const GROUP_LABELS = {
  lab: 'Platform Lab',
  ticket: 'Support tickets',
  scenario: 'Guided scenarios',
  project: 'Your own project',
  mock: 'Interview practice',
  apply: 'Job search',
  explain: 'Revise',
}
const labelOf = (group) => GROUP_LABELS[group] ?? categoryBySlug.get(group)?.label ?? group

function describe(item) {
  if (item.kind === 'problem') {
    const p = problemById.get(item.id)
    return p && { title: p.title, to: `/${p.category}/${p.id}` }
  }
  if (item.kind === 'lab') return LAB_TITLES.has(item.id) && { title: LAB_TITLES.get(item.id), to: platformLabLink(item.id) }
  if (item.kind === 'ticket') return TICKET_TITLES.has(item.id) && { title: TICKET_TITLES.get(item.id), to: '/platform-lab?apps=break' }
  if (item.kind === 'scenario') return SCENARIO_TITLES.has(item.id) && { title: SCENARIO_TITLES.get(item.id), to: '/platform-lab?apps=guided' }
  return manualOf(item.id)
}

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

export default function WeeklyPage() {
  const progress = useProgress()
  const review = useReview()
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
  const stale = !local || local.week !== week
  useEffect(() => {
    if (!stale) return
    const start = local?.start ?? week
    const hours = local?.hours ?? DEFAULT_HOURS
    const seen = [...new Set([...(local?.seen ?? []), ...(local?.ticked ?? [])])]
    save({ start, week, hours, ticked: [], seen, items: buildWeek({ number: weekNumber(start, week), hours, context, seen }) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stale])

  if (stale) return null

  const number = weekNumber(local.start, week)
  const stage = stageOf(number)
  const items = local.items.filter(describe)
  const done = (item) => isDone(item, context, local.ticked)
  const doneCount = items.filter(done).length
  const groups = new Map()
  for (const item of items) {
    const g = groupOf(item, context)
    groups.set(g, [...(groups.get(g) ?? []), item])
  }

  const today = todayKey()
  const due = Object.entries(review).filter(([id, r]) => r.due <= today && problemById.has(id)).length
  const solved = problems.filter((p) => statusOf(progress[p.id]) === 'solved').length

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
    <div className="week-page">
      <header className="week-head">
        <div>
          <h1>Weekly Plan</h1>
          <p className="muted small">
            Week {Math.min(number, WEEKS)} of {WEEKS} · {weekDays(week)} · Month {monthOf(number)}: <strong>{stage.title}</strong>
          </p>
          <p className="muted small">By the end of this month: {stage.goal}</p>
        </div>
        <div className="week-side">
          <label className="small muted">
            Hours this week{' '}
            <select className="input" value={local.hours} onChange={(e) => changeHours(Number(e.target.value))}>
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
          </label>
          <span className="small muted">
            {solved} problems, {Object.keys(solvedLabs).length} labs, {Object.keys(solvedTickets).length} tickets solved so far
          </span>
          {due > 0 && (
            <Link className="small" to="/review">
              {due} due for review
            </Link>
          )}
        </div>
      </header>

      <div className="week-progress">
        <div className="progress-bar">
          <div style={{ width: `${items.length ? (doneCount / items.length) * 100 : 0}%` }} />
        </div>
        <span className="small muted">
          {doneCount} of {items.length} done
        </span>
        {items.length > 0 && doneCount === items.length && (
          <button className="btn btn-sm" onClick={addMore}>
            Add more
          </button>
        )}
      </div>

      <div className="week-grid">
        {[...groups].map(([group, list]) => (
          <section key={group} className="week-card">
            <h2>
              {labelOf(group)}
              <span className="mono muted">
                {list.filter(done).length}/{list.length}
              </span>
            </h2>
            <ul>
              {list.map((item) => {
                const { title, to } = describe(item)
                const complete = done(item)
                const manual = item.kind === 'do' || item.kind === 'scenario'
                return (
                  <li key={keyOf(item)} className={complete ? 'done' : ''}>
                    <input
                      type="checkbox"
                      checked={complete}
                      disabled={!manual}
                      onChange={() => toggle(keyOf(item))}
                      aria-label={`${title}: ${complete ? 'done' : manual ? 'mark as done' : 'ticks itself when you solve it'}`}
                      title={manual ? 'Tick it when you have done it' : 'Ticks itself when you solve it'}
                    />
                    {to ? (
                      <Link to={to} title={title}>
                        {title}
                      </Link>
                    ) : (
                      <span title={title}>{title}</span>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
      </div>
      <p className="muted small">
        Solved work is never planned again. What you don't finish comes back next week.
      </p>
    </div>
  )
}
