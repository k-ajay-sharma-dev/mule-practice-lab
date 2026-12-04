import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { SYSTEMS, systemOf, failureOf } from '../failure-lab/systems/index.js'
import { SEVERITY, checkEdit, clockText, markSolved, solvedIds, start, step, tryDiagnose, tryEdit, tryPermanent, tryQuick, trySecondCause, trySecondFix } from '../failure-lab/engine.js'
import { diagnosis } from '../failure-lab/diagnose.js'
import { lineDiff } from '../lab/git.js'
import { noteSolve } from '../store/solves.js'
import './failure-lab.css'

// Failure Lab: pick a system, pick a failure, and work it as on the job. The flow runs on a clock with the failure in
// it: you read the console, the counters and the evidence, get it working tonight with a quick fix, then change the
// flow or the configuration so it cannot happen again, deploy, and watch the same trouble come back and be handled.
const SPEEDS = [
  [1, 1500],
  [2, 750],
  [4, 350],
]

export default function FailureLabPage() {
  const [params, setParams] = useSearchParams()
  const sys = systemOf(params.get('sys'))
  const f = failureOf(sys, params.get('f'))
  const go = (next) => setParams(next, { replace: false })
  const [solved, setSolved] = useState(solvedIds)

  return (
    <div className="fl-page">
      <p className="eyebrow">// failure lab</p>
      <h1>Failure Lab</h1>
      {!sys && <Systems solved={solved} open={(id) => go({ sys: id })} />}
      {sys && !f && <Failures sys={sys} solved={solved} back={() => go({})} open={(id) => go({ sys: sys.id, f: id })} />}
      {sys && f && (
        <Incident
          key={f.id}
          sys={sys}
          f={f}
          home={() => go({})}
          back={() => go({ sys: sys.id })}
          onSolved={() => {
            // a first solve counts toward the points, so the celebration shows it
            if (!solvedIds().has(f.id)) noteSolve(`Failure solved: ${f.title ?? 'failure'}`)
            markSolved(f.id)
            setSolved(solvedIds())
          }}
          next={() => {
            const list = sys.failures
            const after = list[(list.indexOf(f) + 1) % list.length]
            go({ sys: sys.id, f: after.id })
          }}
        />
      )}
    </div>
  )
}

// ---------- the systems ----------

function Systems({ solved, open }) {
  const groups = [...new Set(SYSTEMS.map((s) => s.group))]
  const total = SYSTEMS.reduce((n, s) => n + s.failures.length, 0)
  return (
    <>
      <p className="muted fl-intro">Pick a system, then a failure. Each one runs live like a night on call. A wrong try costs a minute of the night.</p>
      <ol className="fl-how" aria-label="How a failure goes">
        <li>Read the console and the counters</li>
        <li>Name the root cause</li>
        <li>Quick fix: get it working now</li>
        <li>Permanent fix: change the app</li>
        <li>Handle the second problem</li>
      </ol>
      <p className="fl-count">
        {total} failures in {SYSTEMS.length} systems
      </p>
      {groups.map((g) => (
        <section key={g} className="fl-group">
          <h2>{g}</h2>
          <div className="fl-systems">
            {SYSTEMS.filter((s) => s.group === g).map((s) => {
              const done = s.failures.filter((x) => solved.has(x.id)).length
              return (
                <button key={s.id} type="button" className="fl-system" onClick={() => open(s.id)}>
                  <span className="fl-system-name">{s.name}</span>
                  <span className="fl-system-about">{s.about}</span>
                  <span className="fl-system-count">
                    {s.failures.length} failures{done ? ` · ${done} solved` : ''}
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      ))}
    </>
  )
}

// ---------- the failures of one system ----------

function Failures({ sys, solved, back, open }) {
  return (
    <>
      <nav className="fl-crumbs">
        <button type="button" onClick={back}>
          All systems
        </button>
        <span>/</span>
        <b>{sys.name}</b>
      </nav>
      <p className="muted fl-intro">{sys.about}.</p>
      <ul className="fl-failures">
        {sys.failures.map((x) => (
          <li key={x.id}>
            <button type="button" onClick={() => open(x.id)}>
              <span className={`fl-sev fl-${x.severity}`} title={SEVERITY[x.severity]}>
                {x.severity}
              </span>
              <span className="fl-failure-main">
                <b>
                  {x.title}
                  {solved.has(x.id) && <span className="fl-solved"> ✓ solved</span>}
                </b>
                <span className="muted">{x.symptom}</span>
                <code>{x.error}</code>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

// ---------- one failure, live ----------

function Incident({ sys, f, home, back, onSolved, next }) {
  const [sim, setSim] = useState(() => start(f))
  const [running, setRunning] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [tab, setTab] = useState('flow')
  const [panel, setPanel] = useState('quick')
  const [pick, setPick] = useState(null) // the permanent change being looked at
  const [answer, setAnswer] = useState(false)
  const reported = useRef(false)
  const dx = useMemo(() => diagnosis(sys, f), [sys, f])
  const [dxPicked, setDxPicked] = useState([])
  // a guided failure: the places opened, the file as typed, what the last deploy said, and the hints used
  const g = f.guide
  const [opened, setOpened] = useState([])
  const [values, setValues] = useState(() => (g ? initialValues(g.edit.template) : {}))
  const [editNotes, setEditNotes] = useState(null)
  const [hints, setHints] = useState(0)
  const looked = !g || g.tools.filter((t) => t.relevant).every((t) => opened.includes(t.id))

  // the clock
  useEffect(() => {
    if (!running) return
    const ms = SPEEDS.find(([k]) => k === speed)[1]
    const t = setInterval(() => setSim((s) => step(f, s)), ms)
    return () => clearInterval(t)
  }, [running, speed, f])

  useEffect(() => {
    if (sim.done && !reported.current) {
      reported.current = true
      onSolved()
    }
  }, [sim.done, onSolved])

  const restart = () => {
    setSim(start(f))
    setPick(null)
    setDxPicked([])
    setOpened([])
    setValues(g ? initialValues(g.edit.template) : {})
    setEditNotes(null)
    setHints(0)
    setPanel('quick')
    setRunning(true)
    reported.current = false
  }
  // a wrong try costs a minute of the night: the failure keeps running while you were wrong
  const penalty = () =>
    setSim((s) => {
      let x = s
      for (let k = 0; k < 4 && x.mode !== 'fixed'; k++) x = step(f, x)
      return x
    })
  const diagnose = (i) => {
    if (sim.diagnosed || dxPicked.includes(i)) return
    setDxPicked((p) => [...p, i])
    setSim((s) => tryDiagnose(s, i === dx.right))
    if (i !== dx.right) penalty()
  }
  const quick = (i) => {
    setSim((s) => tryQuick(f, s, i))
    if (f.quick.options[i].ok) setPanel('permanent')
    else penalty()
  }
  // opening a place takes a little time of the night
  const openTool = (id) => {
    if (opened.includes(id)) return
    setOpened((o) => [...o, id])
    setSim((s) => step(f, s))
  }
  const useHint = () => {
    if (hints >= g.edit.hints.length) return
    setHints((h) => h + 1)
    penalty()
  }
  const deployEdit = () => {
    setEditNotes(checkEdit(f, values))
    setSim((s) => tryEdit(f, s, values))
    if (checkEdit(f, values).some((r) => !r.ok)) penalty()
    else setTab('flow')
  }
  const deploy = () => {
    setSim((s) => tryPermanent(f, s, pick))
    if (f.permanent.options[pick].ok) setTab('flow')
    else penalty()
  }

  const stages = f.second ? ['Investigate', 'Quick fix', 'Permanent fix', 'Retest', 'Second problem'] : ['Investigate', 'Quick fix', 'Permanent fix', 'Retest']
  const inSecond = sim.second === 'cause' || sim.second === 'fix'
  const stage = sim.done ? stages.length : inSecond ? 4 : sim.mode === 'fixed' ? 3 : sim.quickOk ? 2 : sim.diagnosed ? 1 : 0
  const secondCause = (i) => {
    setSim((s) => trySecondCause(f, s, i))
    if (!f.second.causes[i].ok) penalty()
  }
  const secondFix = (i) => {
    setSim((s) => trySecondFix(f, s, i))
    if (!f.second.fix[i].ok) penalty()
  }
  const fixedOption = f.permanent.options.find((o) => o.ok)
  const fileNow = sim.mode === 'fixed' ? fixedOption.after : f.permanent.before

  return (
    <>
      <nav className="fl-crumbs">
        <button type="button" onClick={home}>
          All systems
        </button>
        <span>/</span>
        <button type="button" onClick={back}>
          {sys.name}
        </button>
        <span>/</span>
        <b>{f.title}</b>
      </nav>

      <header className="fl-incident-head">
        <div>
          <h2>
            <span className={`fl-sev fl-${f.severity}`} title={SEVERITY[f.severity]}>
              {f.severity}
            </span>{' '}
            {f.title}
          </h2>
          <p className="fl-meta">
            <span>
              App <code>{f.app}</code>
            </span>
            <span>
              Flow <code>{f.flow.name}</code>
            </span>
            <span className="fl-err">{f.error}</span>
          </p>
        </div>
        <StatusBadge sim={sim} />
      </header>
      {g ? <GuidePlain g={g} /> : <p className="fl-story">{sim.diagnosed || sim.done ? f.story : f.symptom}</p>}

      <ol className="fl-stages" aria-label="Where you are">
        {stages.map((name, i) => (
          <li key={name} className={stage > i ? 'done' : stage === i ? 'now' : ''}>
            <span>{stage > i ? '✓' : i + 1}</span> {name}
          </li>
        ))}
      </ol>

      <div className="fl-layout">
        <div className="fl-main">
      {sim.done ? (
            <div className="fl-solved-banner" role="status">
              <b>Solved.</b> The same trouble came back after your change and the app handled it. {f.second && <>{f.second.lesson} </>}{sim.wrong ? `${sim.wrong} wrong ${sim.wrong === 1 ? 'try' : 'tries'}, each cost a minute of the night.` : 'No wrong tries: a clean solve.'}
              <button type="button" className="fl-btn fl-primary" onClick={next}>
                Next failure →
              </button>
            </div>
          ) : (
            <section className="fl-card fl-actions">
              {inSecond && <SecondPanel f={f} sim={sim} cause={secondCause} fix={secondFix} />}
              {g && !sim.diagnosed && !inSecond && <GuideInvestigate g={g} opened={opened} open={openTool} looked={looked} />}
              {!sim.diagnosed && looked && <DiagnosePanel dx={dx} picked={dxPicked} diagnose={diagnose} />}
              {!inSecond && sim.mode === 'patched' && <p className="fl-hint">Running again on the quick fix. {f.quick.relapse ? 'Watch the console: a quick fix does not remove the cause.' : 'Now make sure it cannot happen again.'}</p>}
              {!inSecond && sim.quickOk && sim.mode === 'broken' && <p className="fl-hint">It is back. The quick fix only bought time: the change belongs in the app.</p>}
              {!inSecond && sim.mode === 'fixed' && <p className="fl-hint">Deployed. Watch the console: the same trouble comes back and the app now handles it.</p>}
              {sim.diagnosed && !inSecond && (
              <>
              <div className="fl-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={panel === 'quick'} onClick={() => setPanel('quick')}>
                  Quick fix: get it working now
                </button>
                <button type="button" role="tab" aria-selected={panel === 'permanent'} onClick={() => setPanel('permanent')}>
                  Permanent fix: change the app
                </button>
              </div>
              {panel === 'quick' && <QuickPanel f={f} sim={sim} quick={quick} />}
              {panel === 'permanent' && !g && <PermanentPanel f={f} sim={sim} pick={pick} setPick={setPick} deploy={deploy} />}
              {panel === 'permanent' && g && <CodeEditPanel f={f} sim={sim} values={values} setValues={setValues} notes={editNotes} hints={hints} useHint={useHint} deploy={deployEdit} />}
              </>
              )}
            </section>
          )}
        <section className="fl-card fl-left">
            <div className="fl-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'flow'} onClick={() => setTab('flow')}>
                Flow
              </button>
              {!g && (
                <button type="button" role="tab" aria-selected={tab === 'evidence'} onClick={() => setTab('evidence')}>
                  Evidence ({f.evidence.length})
                </button>
              )}
              <button type="button" role="tab" aria-selected={tab === 'file'} onClick={() => setTab('file')}>
                {f.permanent.file.split('/').pop()}
              </button>
            </div>
            {tab === 'flow' && <FlowView f={f} sim={sim} />}
            {tab === 'evidence' && (
              <div className="fl-evidence">
                {f.evidence.map((e) => (
                  <details key={e.title} open>
                    <summary>{e.title}</summary>
                    <pre>{e.text}</pre>
                  </details>
                ))}
              </div>
            )}
            {tab === 'file' && (
              <div className="fl-file">
                <p className="fl-path mono">{f.permanent.file}</p>
                <pre>{fileNow}</pre>
              </div>
            )}
          </section>
        </div>
        <aside className="fl-live" aria-label="The running app">
        <div className="fl-live-bar">
          <button type="button" className="fl-btn" onClick={() => setRunning(!running)} aria-pressed={!running}>
            {running ? '❚❚ Pause' : '▶ Run'}
          </button>
          <span className="fl-speed" role="group" aria-label="Speed">
            {SPEEDS.map(([k]) => (
              <button key={k} type="button" className={speed === k ? 'on' : ''} onClick={() => setSpeed(k)}>
                {k}x
              </button>
            ))}
          </span>
          <button type="button" className="fl-btn" onClick={restart}>
            ↺ Restart
          </button>
          <span className="fl-clock mono">{clockText(sim.tick)}</span>
        </div>
          <Counters f={f} sim={sim} />
          <Console sim={sim} />
        </aside>
      </div>

      <section className="fl-card fl-runbook">
        <div className="fl-runbook-head">
          <h3>Runbook</h3>
          {!sim.done && !answer && (
            <button type="button" className="fl-btn" onClick={() => setAnswer(true)}>
              Show the answer
            </button>
          )}
        </div>
        {sim.done || answer ? (
          <Runbook f={f} />
        ) : (
          <p className="muted">The cause, the quick fix, the permanent fix, where to change it and how to prevent it. It opens once you solve the failure, or now if you want it.</p>
        )}
      </section>
    </>
  )
}

// ---------- a guided failure ----------

const SLOT = /\[\[(\w+)\|(.*?)\]\]/g
const initialValues = (template) => Object.fromEntries([...template.matchAll(SLOT)].map((m) => [m[1], m[2]]))

// three plain lines before anything else: what broke, why, and what you are going to do
function GuidePlain({ g }) {
  return (
    <section className="fl-card fl-plain">
      <dl>
        <dt>What happened</dt>
        <dd>{g.plain.happened}</dd>
        <dt>Why</dt>
        <dd>{g.plain.why}</dd>
        <dt>Your job</dt>
        <dd>{g.plain.goal}</dd>
      </dl>
      <details>
        <summary>Words used here</summary>
        <ul>
          {g.terms.map(([w, text]) => (
            <li key={w}>
              <b>{w}:</b> {text}
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}

// where an engineer looks first. Each place you open shows what is there and what it tells you.
function GuideInvestigate({ g, opened, open, looked }) {
  return (
    <div className="fl-options">
      <p>
        <b>Step 1: look around.</b> Open the places that could show the cause. Each one takes a little time of the night.
      </p>
      <div className="fl-tools">
        {g.tools.map((t) => {
          const isOpen = opened.includes(t.id)
          return (
            <div key={t.id} className={`fl-tool ${isOpen ? 'open' : ''}`}>
              <button type="button" onClick={() => open(t.id)} aria-expanded={isOpen}>
                {isOpen ? '▾' : '▸'} {t.title}
              </button>
              {isOpen && (
                <>
                  <pre>{t.text}</pre>
                  <p>
                    <b>What it tells you:</b> {t.says}
                  </p>
                </>
              )}
            </div>
          )
        })}
      </div>
      {!looked && <p className="muted">You have not looked everywhere that matters yet. The question opens when you have.</p>}
      {looked && <p className="fl-hint">Now you have the facts. Step 2: name the cause.</p>}
    </div>
  )
}

// the fix typed into the real file: change the values inside the code, then commit and deploy
function CodeEditPanel({ f, sim, values, setValues, notes, hints, useHint, deploy }) {
  const e = f.guide.edit
  if (sim.mode === 'fixed') return <p className="muted">Deployed. Watch the console: the same trouble comes back and the app now handles it.</p>
  const parts = e.template.split(SLOT)
  // split with two capture groups gives: text, id, start value, text, id, start value, text ...
  const nodes = []
  for (let i = 0; i < parts.length; i += 3) {
    nodes.push(<span key={`t${i}`}>{parts[i]}</span>)
    if (i + 1 < parts.length) {
      const id = parts[i + 1]
      const note = notes?.find((n) => n.id === id)
      const v = values[id] ?? ''
      nodes.push(
        <input
          key={`i${i}`}
          className={`fl-slot ${note ? (note.ok ? 'ok' : 'bad') : ''}`}
          value={v}
          size={Math.max(4, v.length + 1)}
          placeholder="…"
          spellCheck={false}
          aria-label={`Value ${id}`}
          onChange={(ev) => setValues({ ...values, [id]: ev.target.value })}
        />,
      )
    }
  }
  return (
    <div className="fl-perm">
      <p className="fl-where">
        <span className="muted">Step 3: change the file.</span> The boxes in the code are the parts you can change. Type the right values, then commit and deploy.
        <br />
        <span className="muted">File:</span> <code>{f.permanent.file}</code>
      </p>
      <pre className="fl-edit">{nodes}</pre>
      {notes?.some((n) => !n.ok) && (
        <ul className="fl-edit-notes">
          {notes
            .filter((n) => !n.ok)
            .map((n) => (
              <li key={n.id}>{n.note}</li>
            ))}
        </ul>
      )}
      <div className="fl-edit-actions">
        <button type="button" className="fl-btn fl-primary" onClick={deploy}>
          Commit and deploy this change
        </button>
        <button type="button" className="fl-btn" disabled={hints >= e.hints.length} onClick={useHint}>
          Hint ({hints} of {e.hints.length}, each costs time)
        </button>
        <a className="fl-btn" href={`#/studio?sys=${SYSTEMS.find((s) => s.failures.includes(f))?.id}&f=${f.id}`}>
          Fix it in Anypoint Studio
        </a>
      </div>
      {hints > 0 && (
        <ol className="fl-edit-hints">
          {e.hints.slice(0, hints).map((h) => (
            <li key={h}>{h}</li>
          ))}
        </ol>
      )}
    </div>
  )
}

function DiagnosePanel({ dx, picked, diagnose }) {
  return (
    <div className="fl-options">
      <p>
        <b>Investigate first.</b> {dx.question}
      </p>
      {dx.options.map((text, i) => {
        const tried = picked.includes(i)
        return (
          <div key={i} className={`fl-option ${tried ? 'wrong' : ''}`}>
            <button type="button" disabled={tried} onClick={() => diagnose(i)}>
              {tried ? '✗ ' : ''}
              {text}
            </button>
            {tried && <p>Not this one. The evidence does not point here. Read the console and the counters again.</p>}
          </div>
        )
      })}
    </div>
  )
}

// the second problem: it shows up behind the first fix. Name it, then change the flow or the configuration for it.
function SecondPanel({ f, sim, cause, fix }) {
  const s = f.second
  return (
    <div className="fl-options">
      <p>
        <b>{s.title}.</b> {s.symptom} <code>{s.error}</code>
      </p>
      {sim.second === 'cause' && (
        <>
          <p>
            <b>The first fix held, and now this.</b> What is the second problem?
          </p>
          {s.causes.map((o, i) => {
            const tried = sim.secondTries.includes(`c${i}`)
            return (
              <div key={i} className={`fl-option ${tried ? 'wrong' : ''}`}>
                <button type="button" disabled={tried} onClick={() => cause(i)}>
                  {tried ? '✗ ' : ''}
                  {o.label}
                </button>
                {tried && <p>Not this one. Read the new lines of the console again.</p>}
              </div>
            )
          })}
        </>
      )}
      {sim.second === 'fix' && (
        <>
          <p>
            <b>Now the change for it.</b> {s.fixWhere}
          </p>
          {s.fix.map((o, i) => {
            const tried = sim.secondTries.includes(`f${i}`)
            return (
              <div key={i} className={`fl-option ${tried ? 'wrong' : ''}`}>
                <button type="button" disabled={tried} onClick={() => fix(i)}>
                  {tried ? '✗ ' : ''}
                  {o.label}
                </button>
                {tried && <p>{o.note}</p>}
              </div>
            )
          })}
        </>
      )}
    </div>
  )
}

function StatusBadge({ sim }) {
  const [text, cls] =
    sim.second === 'cause' || sim.second === 'fix' ? ['A second problem', 'bad'] : sim.mode === 'fixed' ? [sim.done ? 'Fixed and retested' : 'Fixed, waiting for the retest', 'ok'] : sim.mode === 'patched' ? ['Running on a quick fix', 'warn'] : ['Failing', 'bad']
  return <span className={`fl-status fl-${cls}`}>{text}</span>
}

// the flow, drawn like the canvas in Anypoint Studio: the processors in order and the error handler under them
function FlowView({ f, sim }) {
  const steps = sim.mode === 'fixed' && f.flow.after ? f.flow.after : f.flow.steps
  const handler = sim.mode === 'fixed' && f.flow.handlerAfter ? f.flow.handlerAfter : f.flow.handler
  const failing = sim.mode === 'broken'
  const failIdx = steps.findIndex((s) => s[0] === f.failAt)
  // the event moves one processor a tick; while failing it never gets past the step that fails
  const stop = failing && failIdx >= 0 ? failIdx : steps.length - 1
  const at = sim.tick % (stop + 1)
  return (
    <div className="fl-flow">
      <div className="fl-flow-name mono">{f.flow.name}</div>
      <ol className="fl-steps">
        {steps.map(([id, name, detail], i) => {
          const bad = failing && id === f.failAt
          const warn = sim.mode === 'patched' && id === f.failAt
          return (
            <li key={id + i} className={bad ? 'bad' : warn ? 'warn' : sim.mode === 'fixed' ? 'ok' : ''}>
              {i === at && <span className="fl-dot" aria-hidden="true" />}
              <b>{name}</b>
              <span>{detail}</span>
              {bad && <em>✖ fails here</em>}
              {warn && <em>quick fix in place</em>}
            </li>
          )
        })}
      </ol>
      {handler && (
        <div className={`fl-handler ${failing && f.failAt === 'handler' ? 'bad' : ''}`}>
          <span className="muted">Error handling</span> <b>{handler[0]}</b> <span>{handler[1]}</span>
        </div>
      )}
    </div>
  )
}

function Spark({ values }) {
  if (values.length < 2) return null
  const max = Math.max(...values, 1)
  const min = Math.min(...values, 0)
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - ((v - min) / (max - min || 1)) * 26}`).join(' ')
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="fl-spark" aria-hidden="true">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function Counters({ f, sim }) {
  const ticks = Object.keys(sim.history)
    .map(Number)
    .filter((t) => t > sim.tick - 30)
    .sort((a, b) => a - b)
  return (
    <div className="fl-card fl-counters">
      {f.metrics.map((m) => {
        const series = ticks.map((t) => sim.history[t][m.id])
        const v = sim.values[m.id]
        const before = series[Math.max(0, series.length - 5)] ?? v
        const trend = v > before + 0.01 ? '▲' : v < before - 0.01 ? '▼' : '■'
        return (
          <div key={m.id} className="fl-counter">
            <span className="fl-counter-label">{m.label}</span>
            <span className="fl-counter-value">
              {Math.round(v).toLocaleString('en-US')} <small>{trend}</small>
            </span>
            <Spark values={series} />
          </div>
        )
      })}
    </div>
  )
}

function Console({ sim }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (el) el.scrollTop = el.scrollHeight
  }, [sim.log.length])
  return (
    <div className="fl-console" ref={ref} aria-label="Mule console" tabIndex={0}>
      {sim.log.map((l, i) => (
        <div key={i} className={`fl-line fl-${l.lvl}`}>
          <span className="fl-t">{clockText(l.t)}</span> <span className="fl-lvl">{l.lvl.padEnd(5)}</span> {l.text}
        </div>
      ))}
    </div>
  )
}

function QuickPanel({ f, sim, quick }) {
  if (sim.mode === 'fixed') return <p className="muted">The permanent fix is deployed. No quick fix is needed now.</p>
  return (
    <div className="fl-options">
      <p className="muted">It is the middle of the night and the business needs it working. What do you do first?</p>
      {f.quick.options.map((o, i) => {
        const tried = sim.quickTries.includes(i)
        return (
          <div key={i} className={`fl-option ${tried ? (o.ok ? 'right' : 'wrong') : ''}`}>
            <button type="button" disabled={tried || sim.mode === 'patched'} onClick={() => quick(i)}>
              {tried ? (o.ok ? '✓ ' : '✗ ') : ''}
              {o.label}
            </button>
            {tried && <p>{o.note}</p>}
          </div>
        )
      })}
    </div>
  )
}

function PermanentPanel({ f, sim, pick, setPick, deploy }) {
  const p = f.permanent
  const diff = useMemo(() => (pick == null ? null : lineDiff(p.before, p.options[pick].after)), [p, pick])
  if (sim.mode === 'fixed') return <p className="muted">Deployed. Watch the console: the same trouble comes back and the app now handles it.</p>
  const tried = pick != null && sim.fixTries.includes(pick)
  return (
    <div className="fl-perm">
      <p className="fl-where">
        <span className="muted">Where:</span> {p.where}
        <br />
        <span className="muted">File:</span> <code>{p.file}</code>
      </p>
      <div className="fl-perm-grid">
        <div className="fl-options">
          {p.options.map((o, i) => {
            const t = sim.fixTries.includes(i)
            return (
              <div key={i} className={`fl-option ${t ? 'wrong' : ''} ${pick === i ? 'picked' : ''}`}>
                <button type="button" onClick={() => setPick(i)} aria-pressed={pick === i}>
                  {t ? '✗ ' : ''}
                  {o.label}
                </button>
                {t && <p>{o.note}</p>}
              </div>
            )
          })}
        </div>
        <div className="fl-diff-box">
          {diff ? (
            <>
              <pre className="fl-diff">
                {diff.map((l, i) => (
                  <div key={i} className={l.type === '+' ? 'add' : l.type === '-' ? 'del' : ''}>
                    <span aria-hidden="true">{l.type}</span>
                    {l.text}
                  </div>
                ))}
              </pre>
              <button type="button" className="fl-btn fl-primary" disabled={tried} onClick={deploy}>
                Commit and deploy this change
              </button>
            </>
          ) : (
            <p className="muted">Pick a change to see it as a diff of {p.file.split('/').pop()}.</p>
          )}
        </div>
      </div>
    </div>
  )
}

function Runbook({ f }) {
  const ok = f.permanent.options.find((o) => o.ok)
  return (
    <div className="fl-rb">
      <h4>What happened</h4>
      <p>{f.cause}</p>
      <h4>Quick fix</h4>
      <p>{f.runbook.quick}</p>
      <h4>Permanent fix</h4>
      <p>{f.runbook.permanent}</p>
      <p className="muted">{ok.note}</p>
      {f.second && (
        <>
          <h4>The second problem</h4>
          <p>{f.second.title}. {f.second.lesson}</p>
          <p className="muted">{f.second.fix.find((o) => o.ok).note}</p>
        </>
      )}
      <h4>Where to change it</h4>
      <ul>
        {f.runbook.where.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>
      <h4>Prevent it</h4>
      <ul>
        {f.runbook.prevent.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>
    </div>
  )
}
