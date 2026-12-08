import { useEffect, useRef, useState } from 'react'
import { GROUPS, PLATFORM_LABS } from '../../lab/platform-labs.js'
import { drillBonus } from '../../store/lab-points.js'
import { defaultMysteryGroups } from './mystery.js'
import { readNavOpen, writeNavOpen } from './lab-prefs.js'
import './guided-home.css'

// The Guided Labs list: a toolbar (search, filter, progress, drills), a sidebar of lab groups in sections, and the labs
// of one group. A search looks through every group.

const INCIDENT_PREFIX = 'Production failures: '
// the sidebar sections, in the order the list and a search show them. A group named nowhere here goes to "More labs".
const SECTIONS = [
  ['Start and go live', ['Brightmart go-live', 'Full life cycle']],
  ['Build', ['Anypoint Studio', 'API-led project', 'Mule XML', 'End to end by system']],
  [
    'Operate and fix',
    ['Failed jobs', 'API operations', 'More production failures', 'API-led failures', 'Chained incidents', 'Versioning without breaking consumers', 'Your own servers', 'Runtime Fabric and gateways', 'Scaling and release', 'Observability', 'Deployments'],
  ],
  ['Integration and messaging', ['Files, SFTP and batch', 'Databases and queues', 'ActiveMQ', 'Kafka', 'Azure Service Bus', 'Email', 'Networking']],
  ['Security and governance', ['Security', 'Governance and access', 'Policies and quotas']],
  ['Business systems', ['Salesforce and SAP', 'B2B and EDI', 'Epic and healthcare', 'HR, ITSM and CRM', 'Data and cloud']],
  ['CI/CD', ['CI/CD with GitHub Actions']],
]

function arrange(browse) {
  const byName = new Map(browse)
  const listed = new Set(SECTIONS.flatMap(([, names]) => names))
  const incidents = browse.filter(([name]) => name.startsWith(INCIDENT_PREFIX))
  const rest = browse.filter(([name]) => !name.startsWith(INCIDENT_PREFIX) && !listed.has(name))
  return [
    ...SECTIONS.map(([title, names]) => [title, names.filter((n) => byName.has(n)).map((n) => [n, byName.get(n), n])]),
    ['More labs', rest.map(([n, labs]) => [n, labs, n])],
    ['Production incidents', incidents.map(([n, labs]) => [n, labs, n.slice(INCIDENT_PREFIX.length)])],
  ].filter(([, groups]) => groups.length)
}

const STATUSES = [
  ['all', 'All'],
  ['todo', 'To do'],
  ['solved', 'Solved'],
]

const minutesOf = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`
const metaOf = (l) => (l.failureId ? 'Incident · about 20 min' : l.steps ? `${l.steps.length} steps · ${l.minutes} min` : l.kind === 'runtime' ? 'Runtime Manager' : 'API Manager')

function Meter({ label, done, total }) {
  return (
    <div className="gl-meter">
      <span>
        <b>{done}</b>/{total} {label}
      </span>
      <span className="gl-track" aria-hidden="true">
        <i style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </span>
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
      <div className="gl-lists">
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
      <fieldset className="gl-checks">
        <legend>
          Pick from these groups: {groups.length} of {GROUPS.length} chosen, {count} labs
        </legend>
        {GROUPS.map((name) => (
          <label key={name}>
            <input type="checkbox" checked={groups.includes(name)} onChange={(e) => toggle(name, e.target.checked)} /> {name}
          </label>
        ))}
      </fieldset>
      <div className="gl-row">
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

export default function GuidedHome({ browse, labs, incidents, isSolved, group, onGroup, find, onFind, status, onStatus, resume, onOpen, drills, onDrill, mysteryGroups, onMysteryGroups, onMystery }) {
  const sections = arrange(browse)
  const groups = sections.flatMap(([, list]) => list)
  const doneIn = (list) => list.filter(isSolved).length
  const q = find.trim().toLowerCase()
  const keep = (l) => (status === 'all' || isSolved(l) === (status === 'solved')) && (!q || `${l.title} ${l.scenario}`.toLowerCase().includes(q))
  // a search looks through every group; otherwise only the chosen group shows
  const shown = (q ? groups : groups.filter(([name]) => name === group))
    .map(([name, all]) => [name, all.filter(keep), all])
    .filter(([, list]) => !q || list.length)
  const mysteryCount = PLATFORM_LABS.filter((l) => mysteryGroups.includes(l.group)).length

  // the section of the chosen group opens; the others stay as they were left
  const [navOpen, setNavOpen] = useState(readNavOpen)
  const current = sections.find(([, list]) => list.some(([name]) => name === group))?.[0]
  const [folded, setFolded] = useState(false) // the current section, folded by hand until another group is picked
  useEffect(() => setFolded(false), [group])
  const isOpen = (title) => (title === current ? !folded : Boolean(navOpen[title]))
  const toggleSection = (title) => {
    const open = !isOpen(title)
    if (title === current) setFolded(!open)
    const next = { ...navOpen, [title]: open }
    setNavOpen(next)
    writeNavOpen(next)
  }

  // keep the chosen group in view inside the sidebar, without scrolling the page
  const nav = useRef(null)
  useEffect(() => {
    const box = nav.current
    const on = box?.querySelector('[aria-current]')
    if (!on) return
    const [b, o] = [box.getBoundingClientRect(), on.getBoundingClientRect()]
    if (o.top < b.top || o.bottom > b.bottom) box.scrollTop += o.top - b.top - box.clientHeight / 2
  }, [group])

  // picking a group far down the list brings its top back into view
  const main = useRef(null)
  const pick = (name) => {
    onGroup(name)
    if (main.current?.getBoundingClientRect().top < 0) main.current.scrollIntoView()
  }

  const [panel, setPanel] = useState(null) // 'drill' or 'mystery': the details under the toolbar
  const opener = useRef(null)
  const showPanel = (name, button) => {
    opener.current = button
    setPanel(panel === name ? null : name)
  }
  const closeOnEscape = (e) => {
    if (e.key !== 'Escape' || !panel) return
    setPanel(null)
    opener.current?.focus()
  }

  const more = (name, label) => (
    <button type="button" className="gl-more" aria-label={label} title={label} aria-expanded={panel === name} aria-controls="gl-details" onClick={(e) => showPanel(name, e.currentTarget)}>
      <span aria-hidden="true">{panel === name ? '▴' : '▾'}</span>
    </button>
  )

  return (
    <div className="gl">
      <div className="gl-top" onKeyDown={closeOnEscape}>
        <div className="gl-toolbar">
          <input type="search" className="gl-find" placeholder="Find a lab in every group" aria-label="Find a lab" value={find} onChange={(e) => onFind(e.target.value)} />
          <div className="gl-seg" role="group" aria-label="Show labs">
            {STATUSES.map(([key, label]) => (
              <button type="button" key={key} aria-pressed={status === key} onClick={() => onStatus(key)}>
                {label}
              </button>
            ))}
          </div>
          <div className="gl-progress">
            <Meter label="labs" done={doneIn(labs)} total={labs.length} />
            <Meter label="incidents" done={doneIn(incidents)} total={incidents.length} />
          </div>
          <div className="gl-actions">
            <span className="gl-split">
              <button type="button" className="gl-act" onClick={onDrill}>
                On call drill
              </button>
              {more('drill', 'About on call drills and your scores')}
            </span>
            <span className="gl-split">
              <button type="button" className="gl-act" disabled={mysteryCount === 0} onClick={onMystery}>
                Mystery incident
              </button>
              {more('mystery', 'About mystery incidents and their groups')}
            </span>
          </div>
        </div>
        <div id="gl-details" className="gl-details" hidden={!panel}>
          {panel === 'drill' && (
            <section aria-label="On call drills">
              <h2>On call drills</h2>
              <DrillDetails drills={drills} onOpen={onOpen} />
            </section>
          )}
          {panel === 'mystery' && (
            <section aria-label="Mystery incident">
              <h2>Mystery incident</h2>
              <MysteryDetails groups={mysteryGroups} count={mysteryCount} onGroups={onMysteryGroups} />
            </section>
          )}
        </div>
      </div>

      <div className="gl-body">
        <nav className="gl-nav" aria-label="Lab groups" ref={nav}>
          {sections.map(([title, list], i) => {
            const all = list.flatMap(([, l]) => l)
            const done = doneIn(all)
            return (
              <div key={title} className="gl-section">
                <button type="button" className="gl-section-head" aria-expanded={isOpen(title)} aria-controls={`gl-section-${i}`} onClick={() => toggleSection(title)}>
                  <span>{title}</span>
                  <small className={done === all.length ? 'done' : ''}>
                    {done}/{all.length}
                  </small>
                  <span className="gl-track" aria-hidden="true">
                    <i style={{ width: `${(done / all.length) * 100}%` }} />
                  </span>
                </button>
                <ul id={`gl-section-${i}`} hidden={!isOpen(title)}>
                  {list.map(([name, inGroup, short]) => (
                    <li key={name}>
                      <button type="button" className="gl-group" aria-current={!q && name === group ? 'true' : undefined} onClick={() => pick(name)}>
                        <span>{short}</span>
                        <small className={doneIn(inGroup) === inGroup.length ? 'done' : ''}>
                          {doneIn(inGroup)}/{inGroup.length}
                        </small>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </nav>

        <div className="gl-main" ref={main}>
          <select className="gl-pick" aria-label="Lab group" value={group} onChange={(e) => pick(e.target.value)}>
            {sections.map(([title, list]) => (
              <optgroup key={title} label={title}>
                {list.map(([name, inGroup, short]) => (
                  <option key={name} value={name}>
                    {short} ({doneIn(inGroup)}/{inGroup.length})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {resume && !q && (
            <button type="button" className="gl-resume" onClick={() => onOpen(resume.lab.id)}>
              <span className="gl-resume-label">{resume.label}</span>
              <b>{resume.lab.title}</b>
              <span className="muted">{metaOf(resume.lab)}</span>
              <span className="gl-resume-go" aria-hidden="true">
                →
              </span>
            </button>
          )}
          {q && !shown.length && <p className="muted small">No lab matches "{find}".</p>}
          {shown.map(([name, list, all]) => (
            <section key={name} aria-label={name}>
              <div className="gl-head">
                <h2>{name}</h2>
                <span className="muted small">
                  {doneIn(all)} of {all.length} solved
                </span>
              </div>
              {!list.length && <p className="muted small">{status === 'solved' ? 'No lab in this group is solved yet.' : 'Every lab in this group is solved.'}</p>}
              <div className="gl-cards">
                {list.map((l) => (
                  <button type="button" key={l.id} className={`gl-card${isSolved(l) ? ' solved' : ''}`} onClick={() => onOpen(l.id)}>
                    <b title={l.title}>{l.title}</b>
                    <span className="gl-card-text">{l.scenario}</span>
                    <span className="gl-card-foot">
                      <span>{metaOf(l)}</span>
                      {isSolved(l) && <span className="gl-done">✓ solved</span>}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
