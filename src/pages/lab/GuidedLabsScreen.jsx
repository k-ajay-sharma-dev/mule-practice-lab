import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { GUIDED_LABS, labById, runCheck } from '../../lab/labs.js'
import { GROUPS, PLATFORM_LABS } from '../../lab/platform-labs.js'
import { PIPELINE_LABS } from '../../lab/pipeline-labs.js'
import PipelineScreen from './PipelineScreen.jsx'
import { policyByType } from '../../lab/policies.js'
import Assumed from './Assumed.jsx'
import { AppsTab, NodesTab, PoliciesTab, TiersTab } from './ConfigTabs.jsx'
import { formFor, RuntimeWorkbench } from './RuntimeManagerScreen.jsx'
import { topologyOf } from '../../lab/engine.js'
import { markLabSolved, mergeSolvedLabs, readSolvedLabs, writeSolvedLabs } from '../../store/labs.js'
import { useSyncStatus } from '../../sync/status.js'
import { readDrills } from '../../store/lab-points.js'
import { noteSolve } from '../../store/solves.js'
import { beginHideHowOverride, endHideHowOverride, readLastLab, readMysteryGroups, writeLastLab, writeMysteryGroups } from './lab-prefs.js'
import { nextOnPath, PATH, PATH_IDS } from './start-path.js'
import GuidedHome from './GuidedHome.jsx'
import { defaultMysteryGroups, maskLab, pickMystery, recordMystery } from './mystery.js'
import PostIncident from './Writeup.jsx'
import { trackOf } from './tracks.js'
import { LabNav } from './lab-nav.js'
import './lab-toolbar.css'
import { FAILURE_SYSTEMS } from '../../store/lab-groups.js'
import { readSolvedFailures } from '../../store/failures.js'

// the failure data is large, so it is downloaded when an incident is opened
const IncidentLab = lazy(() => import('./IncidentLab.jsx'))
const PlatformLab = lazy(() => import('../anypoint/PlatformLab.jsx').then((m) => ({ default: m.PlatformLab })))

const PROGRESS_KEY = 'pl.lab.guided'
const ALL = [...PLATFORM_LABS, ...PIPELINE_LABS, ...GUIDED_LABS]
const platformIds = new Set(PLATFORM_LABS.map((l) => l.id))
const pipelineIds = new Set(PIPELINE_LABS.map((l) => l.id))
const SECTIONS = [
  ...GROUPS.map((name) => [name, PLATFORM_LABS.filter((l) => l.group === name)]),
  ['CI/CD with GitHub Actions', PIPELINE_LABS],
  ['Policies and quotas', GUIDED_LABS.filter((l) => l.kind !== 'runtime')],
  ['Deployments', GUIDED_LABS.filter((l) => l.kind === 'runtime')],
]

// the production failures, one group per system: each opens as an incident in the console (lab/incident.js)
const INCIDENT_SECTIONS = FAILURE_SYSTEMS.filter((s) => s.failures.length).map((s) => [
  `Production failures: ${s.name}`,
  s.failures.map((f) => ({ id: `fx-${f.id}`, failureId: f.id, system: s.id, title: f.title, scenario: f.symptom ?? '' })),
])
const INCIDENTS = INCIDENT_SECTIONS.flatMap(([, labs]) => labs)
const BROWSE = [...INCIDENT_SECTIONS, ...SECTIONS]
const groupOf = new Map(BROWSE.flatMap(([name, labs]) => labs.map((l) => [l.id, name])))

// the console groups an on call drill picks from: things that break in production
const DRILL_GROUPS = ['Failed jobs', 'More production failures', 'API-led failures', 'Versioning without breaking consumers', 'Your own servers', 'Files, SFTP and batch', 'Databases and queues', 'Kafka', 'Security']
const isConfig = (c) =>
  Array.isArray(c?.apps) && Array.isArray(c?.tiers) && Array.isArray(c?.policies) && [...c.policies, ...(c.automated ?? [])].every((p) => policyByType.has(p?.type))
const isRuntimeState = (s) => Number.isFinite(s?.clock) && Array.isArray(s?.apps)
const isSaved = (lab, config) => (lab.kind === 'runtime' ? isRuntimeState(config) : isConfig(config))

// Solved labs live in their own key, which cloud sync carries. The states of labs in progress stay in this browser.
function loadProgress() {
  let saved = null
  try {
    saved = JSON.parse(localStorage.getItem(PROGRESS_KEY))
  } catch {
    // unreadable: start from nothing
  }
  const configs = Object.fromEntries(Object.entries(saved?.configs ?? {}).filter(([id, config]) => labById.has(id) && isSaved(labById.get(id), config)))
  // labs solved before sync existed were kept as { id: true } in pl.lab.guided: move them over once
  const before = Object.fromEntries(Object.keys(saved?.solved ?? {}).filter((id) => saved.solved[id]).map((id) => [id, '2026-01-01T00:00:00.000Z']))
  const solved = readSolvedLabs()
  if (Object.keys(before).some((id) => !solved[id])) {
    const merged = mergeSolvedLabs(solved, before)
    writeSolvedLabs(merged)
    return { solved: merged, configs }
  }
  return { solved, configs }
}

function saveProgress({ solved, configs }) {
  try {
    // solved stays here too, so an older copy of the site still shows it
    localStorage.setItem(PROGRESS_KEY, JSON.stringify({ solved: Object.fromEntries(Object.keys(solved).map((id) => [id, true])), configs }))
  } catch {
    // storage blocked: progress lasts for this visit
  }
}

export default function GuidedLabsScreen() {
  const [progress, setProgress] = useState(loadProgress)
  const [labId, setLabId] = useState(null)
  // The open lab is in the address (?lab=id), so the Back and Forward buttons of the browser move between the list and
  // the labs, and a lab has a link. A drill and a mystery show only drill or mystery, so the address gives nothing away.
  const [params, setParams] = useSearchParams()
  const inUrl = params.get('lab')
  // the list as it was left (a track's group, or the overview), so leaving a lab goes back there
  const listAddress = useRef('')
  if (!inUrl) listAddress.current = params.toString()
  const showInUrl = (value) => (value ?? null) !== inUrl && setParams(value ? { lab: value } : listAddress.current)
  const lab = ALL.find((l) => l.id === labId) ?? INCIDENTS.find((l) => l.id === labId)
  // incidents are solved where the failures always were (fl.solved)
  const [failures, setFailures] = useState(() => new Set(readSolvedFailures()))
  const isSolved = (l) => (l.failureId ? failures.has(l.failureId) : Boolean(progress.solved[l.id]))
  const onIncidentSolved = useCallback(() => setFailures(new Set(readSolvedFailures())), [])

  useEffect(() => saveProgress(progress), [progress])
  // a sync can bring labs solved on another device
  const { lastSync } = useSyncStatus()
  useEffect(() => {
    if (!lastSync) return
    setProgress((p) => ({ ...p, solved: readSolvedLabs() }))
    setFailures(new Set(readSolvedFailures()))
  }, [lastSync])

  // takes a value or an updater, because a running deployment advances its state on a timer
  const setConfig = useCallback(
    (next) =>
      setProgress((p) => {
        const value = typeof next === 'function' ? next(p.configs[labId] ?? labById.get(labId).start()) : next
        return { ...p, configs: { ...p.configs, [labId]: value } }
      }),
    [labId],
  )
  // points come from pl.lab.solved (store/lab-points.js), so a lab counts once; the celebration shows on the first solve only
  const markSolved = useCallback(() => {
    if (!readSolvedLabs()[labId]) noteSolve(`Lab solved: ${ALL.find((l) => l.id === labId)?.title ?? 'lab'}`)
    const solved = markLabSolved(labId)
    setProgress((p) => ({ ...p, solved }))
  }, [labId])

  // an on call drill: a random console lab from the failure groups, one not solved yet when there is one
  const [drill, setDrill] = useState(null) // { labId, startedAt }
  const [drills, setDrills] = useState(readDrills)
  function startDrill() {
    setMystery(null)
    const pool = PLATFORM_LABS.filter((l) => DRILL_GROUPS.includes(l.group) && l.id !== labId)
    const fresh = pool.filter((l) => !readSolvedLabs()[l.id])
    const from = fresh.length ? fresh : pool
    const picked = from[Math.floor(Math.random() * from.length)]
    if (!picked) return
    setDrill({ labId: picked.id, startedAt: Date.now() })
    setLabId(picked.id)
    showInUrl('drill')
  }
  const openLab = (id) => {
    setDrill(null)
    setMystery(null)
    setLabId(id)
    showInUrl(id)
  }

  // a mystery incident: a random console lab from the chosen groups, shown masked until it is solved or revealed
  const [mystery, setMystery] = useState(null) // { labId, runId, end: null | 'solved' | 'revealed' }
  const [mysteryGroups, setMysteryGroups] = useState(() => readMysteryGroups(defaultMysteryGroups(GROUPS)).filter((g) => GROUPS.includes(g)))
  const chooseGroups = (groups) => {
    setMysteryGroups(groups)
    writeMysteryGroups(groups)
  }
  function startMystery() {
    const picked = pickMystery(PLATFORM_LABS, mysteryGroups, readSolvedLabs(), labId)
    if (!picked) return
    setDrill(null)
    setMystery({ labId: picked.id, runId: Date.now(), end: null })
    setLabId(picked.id)
    showInUrl('mystery')
  }
  const solving = mystery?.labId === labId ? mystery : null
  const revealed = useRef(false)
  revealed.current = Boolean(solving?.end)
  const masked = useMemo(() => (solving && lab ? maskLab(lab, () => revealed.current, solving.runId) : null), [lab, solving?.runId]) // eslint-disable-line react-hooks/exhaustive-deps
  // the how text stays hidden while the mystery is open; the saved setting comes back after
  useEffect(() => {
    if (!solving || solving.end) return undefined
    beginHideHowOverride(true)
    return endHideHowOverride
  }, [solving?.runId, solving?.end]) // eslint-disable-line react-hooks/exhaustive-deps
  // the record is written outside the state updater, which React may run twice
  const mysteryNow = useRef(null)
  mysteryNow.current = mystery
  const endMystery = useCallback((end) => {
    const m = mysteryNow.current
    if (!m || m.end) return
    recordMystery(m.labId, end)
    mysteryNow.current = { ...m, end }
    setMystery(mysteryNow.current)
  }, [])
  const onMysterySolved = useCallback(() => {
    markSolved()
    endMystery('solved')
  }, [markSolved, endMystery])
  // Back, Forward or a link changed the address: show what it names. A drill or a mystery that is over cannot come back,
  // so its address goes back to the list.
  useEffect(() => {
    const now = drill?.labId === labId ? 'drill' : mystery?.labId === labId ? 'mystery' : labId
    if ((inUrl ?? null) === (now ?? null)) return
    if (inUrl === 'drill' || inUrl === 'mystery') {
      setParams({}, { replace: true })
      return
    }
    setDrill(null)
    setMystery(null)
    setLabId(inUrl && [...ALL, ...INCIDENTS].some((l) => l.id === inUrl) ? inUrl : null)
  }, [inUrl]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!labId) setDrills(readDrills())
  }, [labId])
  const drilling = drill?.labId === labId ? drill : null

  // The group the list shows is in the address too: ?group=name, or ?incidents=sftp for the production failures of a
  // system (?incidents alone, from old links, opens the first system with something left). Neither: the overview.
  const wanted = params.get('incidents')
  const named = params.get('group')
  const group =
    wanted !== null
      ? (INCIDENT_SECTIONS.find(([, labs]) => labs[0].system === wanted) ?? INCIDENT_SECTIONS.find(([, labs]) => labs.some((l) => !isSolved(l))) ?? INCIDENT_SECTIONS[0])?.[0]
      : BROWSE.some(([name]) => name === named)
        ? named
        : null
  const [find, setFind] = useState('')
  const [status, setStatus] = useState('all') // all, todo, solved
  // another group of the same track replaces the address, so Back leaves the track in one step
  const openGroup = (name) => {
    setFind('')
    if (!name) {
      setParams({})
      return
    }
    const incident = INCIDENT_SECTIONS.find(([n]) => n === name)
    setParams(incident ? { incidents: incident[1][0].system } : { group: name }, { replace: Boolean(group) && trackOf(group) === trackOf(name) })
  }

  // the lab opened last, for Continue on the list; a drill or a mystery is not remembered
  useEffect(() => {
    if (labId && drill?.labId !== labId && mystery?.labId !== labId) writeLastLab(labId)
  }, [labId]) // eslint-disable-line react-hooks/exhaustive-deps

  function restart() {
    setProgress((p) => ({ ...p, configs: Object.fromEntries(Object.entries(p.configs).filter(([id]) => id !== labId)) }))
  }

  if (!lab) {
    const lastId = readLastLab()
    const last = [...ALL, ...INCIDENTS].find((l) => l.id === lastId)
    const route = ALL.find((l) => l.id === nextOnPath(progress.solved))
    const routeDone = PATH_IDS.filter((id) => progress.solved[id]).length
    const step = PATH.findIndex((s) => s.labs.includes(route?.id))
    const resume =
      last && !isSolved(last)
        ? { label: 'Continue where you left off', action: 'Continue lab', lab: last, group: groupOf.get(last.id) }
        : route
          ? { label: routeDone ? 'Next on the core route' : 'Your first lab', action: 'Start lab', lab: route, group: groupOf.get(route.id), note: `Core route step ${step + 1} of ${PATH.length}: ${PATH[step].title}` }
          : null
    return (
      <GuidedHome
        browse={BROWSE}
        labs={ALL}
        incidents={INCIDENTS}
        isSolved={isSolved}
        group={group}
        onGroup={openGroup}
        find={find}
        onFind={setFind}
        status={status}
        onStatus={setStatus}
        lastId={lastId}
        resume={resume}
        route={{ done: routeDone, total: PATH_IDS.length }}
        onOpen={openLab}
        drills={drills}
        onDrill={startDrill}
        mysteryGroups={mysteryGroups}
        onMysteryGroups={chooseGroups}
        onMystery={startMystery}
      />
    )
  }

  const list = lab.failureId ? INCIDENTS : ALL
  const position = list.indexOf(lab)
  // one set of buttons: the console draws it in its lab bar, other labs get a bar of their own
  const nav = (
    <div className="lab-bar-group" role="group" aria-label="Labs">
      <button type="button" className="lab-btn" onClick={() => openLab(null)}>
        ← All labs
      </button>
      {solving ? (
        <>
          {!solving.end && (
            <button type="button" className="lab-btn" onClick={() => endMystery('revealed')}>
              Show which lab it was
            </button>
          )}
          <button type="button" className="lab-btn" onClick={startMystery}>
            Another mystery
          </button>
        </>
      ) : drilling ? (
        <button type="button" className="lab-btn" onClick={startDrill}>
          Another drill
        </button>
      ) : (
        <>
          <span className="lab-seg">
            <button type="button" className="lab-btn lab-btn-arrow" aria-label="Previous lab" title="Previous lab" disabled={position === 0} onClick={() => openLab(list[position - 1].id)}>
              ‹
            </button>
            <button type="button" className="lab-btn lab-btn-arrow" aria-label="Next lab" title="Next lab" disabled={position === list.length - 1} onClick={() => openLab(list[position + 1].id)}>
              ›
            </button>
          </span>
          {PATH_IDS.includes(labId) && nextOnPath(progress.solved, labId) && (
            <button type="button" className="lab-btn lab-btn-primary" onClick={() => openLab(nextOnPath(progress.solved, labId))}>
              Next on the route
            </button>
          )}
        </>
      )}
    </div>
  )
  const alone = (
    <div className="lab-bar lab-bar-alone">
      <div className="lab-bar-in">{nav}</div>
    </div>
  )
  const inConsole = Boolean(lab.failureId) || platformIds.has(labId)
  return (
    <LabNav.Provider value={nav}>
    <div className="lab-open">
      {!inConsole && alone}
      {solving && (
        <div className={`lab-mystery-bar small${solving.end ? ' ended' : ''}`} role="status">
          {solving.end ? (
            <>
              <b>{solving.end === 'solved' ? 'Solved. ' : ''}It was: {lab.title}</b> <span className="muted">({lab.group})</span>
            </>
          ) : (
            <>
              <b>Mystery incident.</b> The lab and its cause are hidden. Work from the scenario, the mail and the logs. The how text is hidden too. Open it on a step if you need it.
            </>
          )}
        </div>
      )}
      {lab.failureId ? (
        <Suspense fallback={<>{alone}<p className="muted">Loading the incident…</p></>}>
          <IncidentLab key={labId} failureId={lab.failureId} solved={isSolved(lab)} onSolved={onIncidentSolved} onBack={() => openLab(null)} />
        </Suspense>
      ) : pipelineIds.has(labId) ? (
        <PipelineScreen key={labId} guided={lab} solved={Boolean(progress.solved[labId])} onSolved={markSolved} />
      ) : platformIds.has(labId) ? (
        <Suspense fallback={<>{alone}<p className="muted">Loading the console…</p></>}>
          <PlatformLab
            key={solving ? `mystery-${solving.runId}` : drilling ? `drill-${drilling.startedAt}` : labId}
            lab={masked ?? lab}
            solved={solving ? solving.end === 'solved' || (solving.end === 'revealed' && Boolean(progress.solved[labId])) : Boolean(progress.solved[labId])}
            onSolved={solving ? onMysterySolved : markSolved}
            drill={drilling}
            onNewDrill={startDrill}
            onBack={() => openLab(null)}
          />
        </Suspense>
      ) : (
        <LabWorkspace
          key={labId}
          lab={lab}
          config={progress.configs[labId] ?? lab.start()}
          solved={Boolean(progress.solved[labId])}
          onChange={setConfig}
          onSolved={markSolved}
          onRestart={restart}
        />
      )}
      {progress.solved[labId] && (!solving || solving.end) && <PostIncident key={labId} lab={lab} />}
    </div>
    </LabNav.Provider>
  )
}

function LabWorkspace({ lab, config, solved, onChange, onSolved, onRestart }) {
  const [tab, setTab] = useState('policies')
  const [result, setResult] = useState(null)
  const [hints, setHints] = useState(0)
  const [showSolution, setShowSolution] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const isRuntime = lab.kind === 'runtime'

  const update = (patch) => {
    onChange({ ...config, ...patch })
    setResult(null)
  }

  const updateState = useCallback(
    (next) => {
      onChange(next)
      setResult(null)
    },
    [onChange],
  )

  function check() {
    const outcome = runCheck(lab, config)
    setResult(outcome)
    if (outcome.passed) onSolved()
  }

  function restart() {
    onRestart()
    setAttempt((a) => a + 1)
    setResult(null)
    setHints(0)
    setShowSolution(false)
  }

  return (
    <section className="lab-panel" aria-label={lab.title}>
      <div className="lab-panel-head">
        <h2>{lab.title}</h2>
        <button type="button" className="btn btn-sm btn-ghost" onClick={restart}>
          Restart this lab
        </button>
      </div>
      <p className="small">{lab.scenario}</p>
      <p className="small lab-goal">
        <b>Goal:</b> {lab.goal}
      </p>

      {isRuntime ? (
        <RuntimeWorkbench
          key={attempt}
          state={config}
          onChange={updateState}
          onReset={restart}
          resetLabel="Restart this lab"
          focus={lab.focus}
          startForm={() => formFor((config.apps.find((a) => a.name === lab.focus) ?? config.apps[0])?.config)}
        />
      ) : (
        <>
          <div className="lab-tabs" role="tablist">
            {[
              ['policies', `Policies (${config.policies.length + (config.automated?.length ?? 0)})`],
              ['apps', `Client Applications (${config.apps.length})`],
              ['tiers', `SLA Tiers (${config.tiers.length})`],
              ['nodes', `Nodes (${topologyOf(config).nodes})`],
            ].map(([key, label]) => (
              <button type="button" key={key} role="tab" aria-selected={tab === key} className={`lab-tab${tab === key ? ' active' : ''}`} onClick={() => setTab(key)}>
                {label}
              </button>
            ))}
          </div>
          {tab === 'policies' && (
            <PoliciesTab
              policies={config.policies}
              automated={config.automated}
              onChange={(policies) => update({ policies })}
              onAutomatedChange={(automated) => update({ automated })}
            />
          )}
          {tab === 'apps' && <AppsTab apps={config.apps} tiers={config.tiers} onChange={(apps) => update({ apps })} />}
          {tab === 'tiers' && <TiersTab tiers={config.tiers} onChange={(tiers) => update({ tiers })} />}
          {tab === 'nodes' && <NodesTab config={config} onChange={(topology) => update({ topology })} />}
        </>
      )}

      <div className="lab-actions">
        <button type="button" className="btn btn-primary" onClick={check}>
          Check my work
        </button>
        {hints < lab.hints.length && (
          <button type="button" className="btn btn-ghost" onClick={() => setHints(hints + 1)}>
            Show a hint
          </button>
        )}
        {hints === lab.hints.length && !showSolution && (
          <button type="button" className="btn btn-ghost" onClick={() => setShowSolution(true)}>
            Show the solution
          </button>
        )}
      </div>
      {hints > 0 && (
        <ul className="muted small">
          {lab.hints.slice(0, hints).map((hint) => (
            <li key={hint}>{hint}</li>
          ))}
        </ul>
      )}
      {showSolution && (
        <p className="small">
          <b>Solution:</b> {lab.solution}
        </p>
      )}
      {result && <CheckResult lab={lab} result={result} isRuntime={isRuntime} />}
      {!result && solved && <p className="muted small">You have solved this lab. Restart it to practise again.</p>}
    </section>
  )
}

function CheckResult({ lab, result, isRuntime }) {
  return (
    <div className="lab-result" aria-live="polite">
      <div className="lab-row-head">
        <span className={`lab-status ${result.passed ? 'lab-s2' : 'lab-s4'}`}>{result.passed ? 'Passed' : 'Not yet'}</span>
        <span className="lab-grow small">{isRuntime ? 'Every deployment was played to its end in the simulator.' : 'Real requests were sent through the simulator.'}</span>
      </div>
      <ul className="lab-checks small">
        {result.items.map((item) => (
          <li key={item.label} className={item.ok ? 'lab-pass' : 'lab-reject'}>
            <b>{item.ok ? 'Met' : 'Not met'}</b> {item.label}
            <span className="muted mono"> saw {item.seen}</span>
            {item.basis === 'assumed' && <Assumed />}
          </li>
        ))}
      </ul>
      {result.passed && (
        <p className="small">
          {lab.why}{' '}
          <a href={lab.docs} target="_blank" rel="noreferrer">
            {isRuntime ? 'Docs' : 'Policy docs'}
          </a>
        </p>
      )}
    </div>
  )
}
