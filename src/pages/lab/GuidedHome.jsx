import { useEffect, useRef, useState } from 'react'
import { GROUPS, PLATFORM_LABS } from '../../lab/platform-labs.js'
import { drillBonus } from '../../store/lab-points.js'
import { defaultMysteryGroups } from './mystery.js'
import { INCIDENT_PREFIX, TRACKS, trackOf } from './tracks.js'
import './guided-home.css'

// The Platform Lab list. The overview offers the lab to go on with, the learning tracks and the challenges; a track
// shows the labs of one of its groups as a table; a search looks through every lab.

// a group no track names still shows, under "More labs"
const MORE = { id: 'more', title: 'More labs', purpose: 'Other practice.', groups: [] }

function arrange(browse) {
  return [...TRACKS, MORE]
    .map((track) => {
      const mine = browse.filter(([name]) => trackOf(name) === track.id)
      if (track.groups.length) mine.sort((a, b) => track.groups.indexOf(a[0]) - track.groups.indexOf(b[0]))
      const groups = mine.map(([name, labs]) => ({ name, labs, short: name.startsWith(INCIDENT_PREFIX) ? name.slice(INCIDENT_PREFIX.length) : name }))
      return { ...track, groups, labs: groups.flatMap((g) => g.labs) }
    })
    .filter((track) => track.labs.length)
}

const ICONS = {
  golive: 'M5 21V4M5 4h12l-2.5 4L17 12H5',
  build: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14',
  release: 'M12 15V4M8 8l4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
  integrate: 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4',
  secure: 'M12 3l-7 3v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6l-7-3zM9 12l2 2 4-4',
  operate: 'M3 12h4l3 7 4-14 3 7h4',
  systems: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  incidents: 'M12 4L2.5 20h19L12 4zM12 10v4M12 17v.5',
  more: 'M5 12h.5M12 12h.5M19 12h.5',
  search: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM16 16l4 4',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  next: 'M9 5l7 7-7 7',
  back: 'M15 5l-7 7 7 7',
  drill: 'M12 6a8 8 0 1 1 0 16 8 8 0 0 1 0-16zM12 10v4l2.5 2M9 2h6',
  mystery: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7v.5M12 17v.5',
}

function Icon({ name, size = 20 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name] ?? ICONS.more} />
    </svg>
  )
}

const STATUSES = [
  ['all', 'All'],
  ['todo', 'To do'],
  ['solved', 'Solved'],
]

const minutesOf = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`
const stepsOf = (l) => (l.failureId ? 'Incident' : l.steps ? `${l.steps.length} steps` : l.kind === 'runtime' ? 'Runtime Manager' : 'API Manager')
const timeOf = (l) => (l.failureId ? 'about 20 min' : l.minutes ? `${l.minutes} min` : '')

const Bar = ({ done, total }) => (
  <span className="plh-bar" aria-hidden="true">
    <i style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
  </span>
)

// rows: [lab, its number in the group]
function LabTable({ rows, isSolved, lastId, onOpen }) {
  return (
    <div className="plh-table">
      <div className="plh-cols plh-thead" aria-hidden="true">
        <span>#</span>
        <span>Lab</span>
        <span>Steps</span>
        <span>Time</span>
        <span>Status</span>
      </div>
      <ul>
        {rows.map(([lab, n]) => {
          const solved = isSolved(lab)
          const state = solved ? 'solved' : lab.id === lastId ? 'last' : 'todo'
          return (
            <li key={lab.id}>
              <button type="button" className={`plh-cols plh-row is-${state}`} onClick={() => onOpen(lab.id)}>
                <span className="plh-num">{n}</span>
                <span className="plh-name">
                  <b>{lab.title}</b>
                  <span title={lab.scenario}>{lab.scenario}</span>
                </span>
                <span className="plh-steps">{stepsOf(lab)}</span>
                <span className="plh-time">{timeOf(lab)}</span>
                <span className="plh-state">
                  {solved && <Icon name="check" size={14} />}
                  <span>{solved ? 'Solved' : state === 'last' ? 'Last opened' : 'To do'}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function DrillDetails({ drills, onOpen }) {
  const titles = new Map(PLATFORM_LABS.map((l) => [l.id, l.title]))
  const best = Object.entries(drills.best)
    .filter(([id]) => titles.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
  const recent = drills.history.slice(0, 5)
  return (
    <>
      <p className="muted">
        A random production failure opens in the console with the steps hidden. A timer counts up while you work. Hints show the next step and then how to do it, and each one costs points. Each lab gives up to 20 bonus points: your best score divided by 5.
      </p>
      {best.length === 0 && recent.length === 0 && <p className="muted">No drills yet. Your best scores show here.</p>}
      <div className="plh-lists">
        {best.length > 0 && (
          <div>
            <b>Best scores</b>
            <ol>
              {best.map(([id, score]) => (
                <li key={id}>
                  <button type="button" className="link-btn" onClick={() => onOpen(id)}>
                    {titles.get(id)}
                  </button>{' '}
                  <span className="mono">{score}</span> <span className="muted">(+{drillBonus(score)} points)</span>
                </li>
              ))}
            </ol>
          </div>
        )}
        {recent.length > 0 && (
          <div>
            <b>Recent drills</b>
            <ol>
              {recent.map((d) => (
                <li key={d.at}>
                  {d.title} <span className="muted">{d.gaveUp ? 'gave up' : `score ${d.score}, ${minutesOf(d.seconds)}, ${d.hints} hint${d.hints === 1 ? '' : 's'}`}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </>
  )
}

function MysteryDetails({ groups, count, onGroups }) {
  const toggle = (name, on) => onGroups(on ? GROUPS.filter((g) => g === name || groups.includes(g)) : groups.filter((g) => g !== name))
  return (
    <>
      <p className="muted">
        A random lab from the groups you choose opens with its title, its group and the step titles that give the cause away hidden. You see only the symptoms: the scenario, the mail and the logs. Steps still tick off as you work. The lab shows at the end. Labs you have not solved come first.
      </p>
      <fieldset className="plh-checks">
        <legend>
          Pick from these groups: {groups.length} of {GROUPS.length} chosen, {count} labs
        </legend>
        {GROUPS.map((name) => (
          <label key={name}>
            <input type="checkbox" checked={groups.includes(name)} onChange={(e) => toggle(name, e.target.checked)} /> {name}
          </label>
        ))}
      </fieldset>
      <div className="plh-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onGroups(defaultMysteryGroups(GROUPS))}>
          Production failures only
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onGroups(GROUPS)}>
          All groups
        </button>
      </div>
    </>
  )
}

function Challenges({ drills, onDrill, onOpen, mysteryGroups, onMysteryGroups, onMystery }) {
  const [panel, setPanel] = useState(null) // 'drill' or 'mystery': the details under the two cards
  const opener = useRef(null)
  const count = PLATFORM_LABS.filter((l) => mysteryGroups.includes(l.group)).length
  const closeOnEscape = (e) => {
    if (e.key !== 'Escape' || !panel) return
    setPanel(null)
    opener.current?.focus()
  }
  const more = (name, label) => (
    <button
      type="button"
      className="plh-link"
      aria-expanded={panel === name}
      aria-controls="plh-details"
      onClick={(e) => {
        opener.current = e.currentTarget
        setPanel(panel === name ? null : name)
      }}
    >
      {label}
    </button>
  )
  return (
    <section aria-labelledby="plh-challenge" onKeyDown={closeOnEscape}>
      <h2 id="plh-challenge" className="plh-h">
        Challenge yourself
      </h2>
      <div className="plh-challenges">
        <div className="plh-challenge">
          <span className="plh-icon">
            <Icon name="drill" />
          </span>
          <div>
            <h3>On call drill</h3>
            <p>A random production failure, steps hidden, with a timer running.</p>
          </div>
          <div className="plh-actions">
            <button type="button" className="btn btn-sm" onClick={onDrill}>
              Start drill
            </button>
            {more('drill', 'Rules and scores')}
          </div>
        </div>
        <div className="plh-challenge">
          <span className="plh-icon">
            <Icon name="mystery" />
          </span>
          <div>
            <h3>Mystery incident</h3>
            <p>Only the symptoms. The lab and its cause stay hidden.</p>
          </div>
          <div className="plh-actions">
            <button type="button" className="btn btn-sm" disabled={count === 0} onClick={onMystery}>
              Start mystery
            </button>
            {more('mystery', 'Rules and groups')}
          </div>
        </div>
      </div>
      <div id="plh-details" className="plh-details" hidden={!panel}>
        {panel === 'drill' && <DrillDetails drills={drills} onOpen={onOpen} />}
        {panel === 'mystery' && <MysteryDetails groups={mysteryGroups} count={count} onGroups={onMysteryGroups} />}
      </div>
    </section>
  )
}

function Hero({ resume, totals, onOpen, onGroup }) {
  const done = totals[0].done + totals[1].done
  const total = totals[0].total + totals[1].total
  return (
    <div className="plh-hero">
      <section className="plh-card plh-continue" aria-label={resume?.label ?? 'Core route finished'}>
        <p className="plh-kicker">{resume?.label ?? 'Core route finished'}</p>
        {resume ? (
          <>
            <h2>{resume.lab.title}</h2>
            <p className="plh-summary">{resume.lab.scenario}</p>
            <p className="plh-meta">
              <span>{resume.group}</span>
              <span>{stepsOf(resume.lab)}</span>
              {timeOf(resume.lab) && <span>{timeOf(resume.lab)}</span>}
              {resume.note && <span>{resume.note}</span>}
            </p>
            <div className="plh-actions">
              <button type="button" className="btn btn-primary" onClick={() => onOpen(resume.lab.id)}>
                {resume.action}
              </button>
              <button type="button" className="plh-link" onClick={() => onGroup(resume.group)}>
                See its group
              </button>
            </div>
          </>
        ) : (
          <p className="plh-summary">You have solved every lab on the core route. Pick any track below, or try a challenge.</p>
        )}
      </section>
      <section className="plh-card plh-progress" aria-label="Your progress">
        <p className="plh-kicker">Your progress</p>
        <p className="plh-total">
          <b>{done}</b> of {total} solved
        </p>
        <dl>
          {totals.map((t) => (
            <div key={t.label}>
              <dt>{t.label}</dt>
              <dd>
                {t.done}/{t.total}
              </dd>
              <Bar done={t.done} total={t.total} />
            </div>
          ))}
        </dl>
      </section>
    </div>
  )
}

function TrackView({ track, group, doneIn, onGroup, onHome, headingRef, children }) {
  const done = doneIn(track.labs)
  return (
    <>
      <div className="plh-trackhead">
        <button type="button" className="plh-link plh-back" onClick={onHome}>
          <Icon name="back" size={14} />
          All tracks
        </button>
        <div className="plh-tracktitle">
          <span className="plh-icon">
            <Icon name={track.id} />
          </span>
          <div>
            <h2 ref={headingRef} tabIndex={-1}>
              {track.title}
            </h2>
            <p>{track.purpose}</p>
          </div>
          <div className="plh-trackdone">
            <span>
              {done} of {track.labs.length} solved
            </span>
            <Bar done={done} total={track.labs.length} />
          </div>
        </div>
      </div>
      <div className="plh-split">
        <nav className="plh-nav" aria-label={`Groups in ${track.title}`}>
          <ul>
            {track.groups.map((g) => (
              <li key={g.name}>
                <button type="button" aria-current={g.name === group ? 'true' : undefined} onClick={() => onGroup(g.name)}>
                  <span>{g.short}</span>
                  <small className={doneIn(g.labs) === g.labs.length ? 'done' : ''}>
                    {doneIn(g.labs)}/{g.labs.length}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="plh-main">{children}</div>
      </div>
    </>
  )
}

export default function GuidedHome({ browse, labs, incidents, isSolved, group, onGroup, find, onFind, status, onStatus, lastId, resume, route, onOpen, drills, onDrill, mysteryGroups, onMysteryGroups, onMystery }) {
  const tracks = arrange(browse)
  const groups = tracks.flatMap((t) => t.groups)
  const doneIn = (list) => list.filter(isSolved).length
  const q = find.trim().toLowerCase()
  const keep = (l) => (status === 'all' || isSolved(l) === (status === 'solved')) && (!q || `${l.title} ${l.scenario}`.toLowerCase().includes(q))
  const rowsOf = (g) => g.labs.map((l, i) => [l, i + 1]).filter(([l]) => keep(l))
  const track = group ? tracks.find((t) => t.groups.some((g) => g.name === group)) : null
  const current = track?.groups.find((g) => g.name === group)
  const found = q ? groups.map((g) => [g, rowsOf(g)]).filter(([, rows]) => rows.length) : []
  const foundCount = found.reduce((n, [, rows]) => n + rows.length, 0)
  const table = { isSolved, lastId, onOpen }

  // going into or out of a track starts at its top, with the keyboard on its heading
  const root = useRef(null)
  const heading = useRef(null)
  const shownTrack = useRef(track?.id)
  useEffect(() => {
    if (shownTrack.current === track?.id) return
    shownTrack.current = track?.id
    heading.current?.focus({ preventScroll: true })
    if (root.current?.getBoundingClientRect().top < 0) window.scrollTo(0, 0)
  }, [track?.id])
  // picking a group far down brings the top of its list back into view
  useEffect(() => {
    const main = root.current?.querySelector('.plh-main')
    if (main?.getBoundingClientRect().top < 0) main.scrollIntoView()
  }, [group])

  const groupTable = (g) => {
    const rows = rowsOf(g)
    return rows.length ? (
      <LabTable rows={rows} {...table} />
    ) : (
      <p className="plh-empty">{status === 'solved' ? 'No lab in this group is solved yet.' : 'Every lab in this group is solved.'}</p>
    )
  }

  return (
    <div className="plh" ref={root}>
      <div className="plh-toolbar">
        <label className="plh-search">
          <Icon name="search" size={16} />
          <input type="search" placeholder={`Search all ${labs.length + incidents.length} labs and incidents`} aria-label="Find a lab" value={find} onChange={(e) => onFind(e.target.value)} />
        </label>
        {(q || current) && (
          <div className="plh-filter" role="group" aria-label="Show labs">
            {STATUSES.map(([key, label]) => (
              <button type="button" key={key} aria-pressed={status === key} onClick={() => onStatus(key)}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {q ? (
        <div className="plh-results">
          <p className="plh-count" role="status">
            {foundCount ? `${foundCount} ${foundCount === 1 ? 'lab matches' : 'labs match'} "${find.trim()}"` : `No lab matches "${find.trim()}".`}
          </p>
          {found.map(([g, rows]) => (
            <section key={g.name} aria-label={g.name}>
              <div className="plh-grouphead">
                <h3>{g.name}</h3>
                <button type="button" className="plh-link" onClick={() => onGroup(g.name)}>
                  Open group
                </button>
              </div>
              <LabTable rows={rows} {...table} />
            </section>
          ))}
        </div>
      ) : current ? (
        <TrackView track={track} group={group} doneIn={doneIn} onGroup={onGroup} onHome={() => onGroup(null)} headingRef={heading}>
          <select className="plh-pick" aria-label="Lab group" value={group} onChange={(e) => onGroup(e.target.value)}>
            {tracks.map((t) => (
              <optgroup key={t.id} label={t.title}>
                {t.groups.map((g) => (
                  <option key={g.name} value={g.name}>
                    {g.short} ({doneIn(g.labs)}/{g.labs.length})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <section aria-label={current.name}>
            <div className="plh-grouphead">
              <h3>{current.short}</h3>
              <span>
                {doneIn(current.labs)} of {current.labs.length} solved
              </span>
            </div>
            {groupTable(current)}
          </section>
        </TrackView>
      ) : (
        <>
          <Hero
            resume={resume}
            onOpen={onOpen}
            onGroup={onGroup}
            totals={[
              { label: 'Guided labs', done: doneIn(labs), total: labs.length },
              { label: 'Incidents', done: doneIn(incidents), total: incidents.length },
              { label: 'Core route', ...route },
            ]}
          />
          <section aria-labelledby="plh-tracks">
            <h2 id="plh-tracks" className="plh-h">
              Learning tracks
            </h2>
            <ul className="plh-tracks">
              {tracks.map((t) => {
                const done = doneIn(t.labs)
                // a track opens on its first group with something left to do
                const first = t.groups.find((g) => doneIn(g.labs) < g.labs.length) ?? t.groups[0]
                return (
                  <li key={t.id}>
                    <button type="button" className="plh-card plh-track" onClick={() => onGroup(first.name)}>
                      <span className="plh-icon">
                        <Icon name={t.id} />
                      </span>
                      <b>{t.title}</b>
                      <span className="plh-purpose">{t.purpose}</span>
                      <span className="plh-trackfoot">
                        <span>
                          {t.labs.length} labs · {t.groups.length} {t.id === 'incidents' ? 'systems' : 'groups'}
                        </span>
                        {done > 0 && <span className={done === t.labs.length ? 'done' : ''}>{done} solved</span>}
                      </span>
                      <Bar done={done} total={t.labs.length} />
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
          <Challenges drills={drills} onDrill={onDrill} onOpen={onOpen} mysteryGroups={mysteryGroups} onMysteryGroups={onMysteryGroups} onMystery={onMystery} />
        </>
      )}
    </div>
  )
}
