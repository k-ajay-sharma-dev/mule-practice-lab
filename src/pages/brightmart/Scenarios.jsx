// Guided scenarios: how the Brightmart apps, the API layers and the systems hang together, learnt by doing it in the
// real apps. Each step is checked against the shared practice state, live: what is done in another tab (the shop, the
// phone, Operations, the handheld, the console) shows here as soon as that tab saves. The scenarios and their checks are
// in lab/brightmart-scenarios.js; the progress lives in state.scenarios, so it survives a reload.
import { useEffect, useState } from 'react'
import { answerStep, latchAll, leaveScenario, overview, progressOf, startScenario } from '../../lab/brightmart-scenarios.js'
import { SHOP_ENV } from '../../lab/brightmart-shop.js'
import { saveConsoleNow } from '../anypoint/OpenConsole.jsx'
import { labHref } from './live-trace.js'
import './scenarios.css'

// the window each app opens in, the same names as the links of the Brightmart apps tab
const targetOf = (href) => {
  if (href.startsWith('#/shop')) return 'brightmart-shop'
  if (href.startsWith('#/phone')) return 'brightmart-phone'
  if (href.startsWith('#/handheld')) return 'brightmart-handheld'
  if (href.startsWith('#/partners')) return 'brightmart-partners'
  if (href.startsWith('#/ops') || href.startsWith('#/signin')) return 'brightmart-ops'
  return 'brightmart-journey'
}

function toSandbox(update) {
  update((s) => (s.env === SHOP_ENV ? s : { ...s, env: SHOP_ENV }))
  saveConsoleNow()
}

function OpenLink({ item, update }) {
  if (item.href)
    return (
      <a className="scn-open" href={item.href} target={targetOf(item.href)} rel="noopener">
        {item.label}
        <span className="scn-sr"> (opens in a new tab)</span>
      </a>
    )
  // a place of the Anypoint console opens in a tab of its own, so the steps stay in view; the apps run on Sandbox, so the console opens on that environment
  return (
    <a className="scn-open" href={labHref(item.place)} target="brightmart-console" rel="noopener" onClick={() => toSandbox(update)}>
      {item.label}
      <span className="scn-sr"> (opens in a new tab)</span>
    </a>
  )
}

const MARK = { done: 'Done', current: 'Now', todo: '' }

export default function Scenarios({ state, update }) {
  const list = overview(state)
  const [picked, setPicked] = useState(null)
  const selected = picked ?? list.find((x) => x.started && !x.complete)?.id ?? list[0].id

  // a step seen done stays done, also when the world moves on later
  useEffect(() => {
    if (latchAll(state) !== state) update((s) => latchAll(s))
  }, [state, update])

  return (
    <section className="scn" aria-label="Guided scenarios">
      <h3 className="scn-title">Guided scenarios</h3>
      <p className="scn-muted">
        Each scenario is a piece of Brightmart's day, done in the real apps. Open the apps from the steps (they open in tabs of their own), do what the step says, and the step ticks itself off when the
        practice environment shows it was really done. Every step tells what happened behind the screen: the Experience, Process and System APIs and the systems they reached.
      </p>
      <div className="scn-layout">
        <ol className="scn-list" aria-label="Scenarios">
          {list.map((x, i) => (
            <li key={x.id}>
              <button type="button" className={`scn-item${x.id === selected ? ' is-active' : ''}`} aria-current={x.id === selected ? 'true' : undefined} onClick={() => setPicked(x.id)}>
                <span className="scn-num">{i + 1}</span>
                <span className="scn-name">
                  {x.title}
                  <span className="scn-level">{x.level}</span>
                </span>
                <span className={`scn-count${x.complete ? ' is-complete' : x.started ? ' is-started' : ''}`}>{x.complete ? 'Complete' : x.started ? `${x.done} of ${x.total}` : `${x.total} steps`}</span>
              </button>
              <progress className="scn-bar" max={x.total} value={x.done} aria-label={`${x.title}: ${x.done} of ${x.total} steps`} />
            </li>
          ))}
        </ol>
        <Scenario key={selected} id={selected} state={state} update={update} />
      </div>
    </section>
  )
}

function Scenario({ id, state, update }) {
  const p = progressOf(state, id)
  const sc = p.scenario
  const [confirmReset, setConfirmReset] = useState(false)
  const start = () => {
    setConfirmReset(false)
    update((s) => startScenario(s, id))
  }
  return (
    <article className="scn-card" aria-labelledby={`scn-h-${id}`}>
      <header className="scn-head">
        <div>
          <p className="scn-label">
            {sc.level} · {p.complete ? 'Complete' : p.started ? `${p.done} of ${p.total} steps done` : 'Not started'}
          </p>
          <h4 className="scn-h" id={`scn-h-${id}`}>
            {sc.title}
          </h4>
        </div>
        <div className="scn-row">
          {!p.started && (
            <button type="button" className="scn-btn is-main" onClick={start}>
              Start
            </button>
          )}
          {p.started && !confirmReset && (
            <button type="button" className="scn-btn" onClick={() => setConfirmReset(true)}>
              Reset
            </button>
          )}
          {p.started && confirmReset && (
            <>
              <button type="button" className="scn-btn is-main" onClick={start}>
                Start again from step 1
              </button>
              <button type="button" className="scn-btn" onClick={() => setConfirmReset(false)}>
                Keep my progress
              </button>
            </>
          )}
          {p.started && (
            <button type="button" className="scn-btn" onClick={() => update((s) => leaveScenario(s, id))}>
              Leave
            </button>
          )}
        </div>
      </header>
      <p className="scn-summary">{sc.summary}</p>
      <p className="scn-roles">
        <span className="scn-label">Who takes part</span> {sc.roles.join('; ')}. Staff sign in with the practice password shown on the sign-in page.
      </p>
      {confirmReset && <p className="scn-note">Starting again counts only what you do from now on. What was already done in the apps and the systems stays as it is.</p>}
      {p.complete && (
        <div className="scn-done" role="status">
          <b>Scenario complete.</b> Every step was confirmed in the practice environment. Read the behind-the-screen notes of the steps again to see the whole path at once.
        </div>
      )}
      <ol className="scn-steps">
        {p.steps.map((st, i) => (
          <Step key={st.id} n={i + 1} step={st} fresh={st.status === 'done' && (p.steps[i + 1]?.status ?? 'current') !== 'done'} started={p.started} scenarioId={id} state={state} update={update} />
        ))}
      </ol>
    </article>
  )
}

// fresh: the step done last, opened by itself so its behind-the-screen note is read
function Step({ n, step, fresh, started, scenarioId, state, update }) {
  const current = started && step.status === 'current'
  const done = step.status === 'done'
  const [toggled, setOpen] = useState(null) // null: as the step's status has it
  const [hint, setHint] = useState(false)
  const open = toggled ?? fresh
  const expanded = current || open
  return (
    <li className={`scn-step is-${started ? step.status : 'todo'}`}>
      <div className="scn-step-head">
        <span className="scn-dot" aria-hidden="true">
          {done ? '✓' : n}
        </span>
        <span className="scn-step-title">
          {step.title}
          {started && MARK[step.status] && <span className={`scn-tag is-${step.status}`}>{MARK[step.status]}</span>}
        </span>
        {!current && (
          <button type="button" className="scn-link" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Less' : done ? 'What happened' : 'Show'}
          </button>
        )}
      </div>
      {done && step.detail && <p className="scn-detail is-ok">{step.detail}</p>}
      {expanded && (
        <div className="scn-body">
          <p>{step.do}</p>
          {step.as && (
            <p className="scn-as">
              Sign in as <code>{step.as}</code>
            </p>
          )}
          {step.open?.length > 0 && (
            <div className="scn-opens" aria-label="Open the app">
              {step.open.map((item) => (
                <OpenLink key={item.label} item={item} update={update} />
              ))}
            </div>
          )}
          {current && step.ask && <Ask key={step.id} step={step} saved={state.scenarios?.runs?.[scenarioId]?.answers?.[step.id] ?? ''} onSave={(text) => update((s) => answerStep(s, scenarioId, step.id, text))} />}
          {current && (
            <p className="scn-detail is-live" role="status" aria-live="polite">
              <span className="scn-label">Check</span> {step.detail || 'Waiting for the step to be done.'}
            </p>
          )}
          {!started && <p className="scn-muted">Start the scenario to have this step checked.</p>}
          {(current || !done) && (
            <div className="scn-row">
              <button type="button" className="scn-btn" aria-expanded={hint} onClick={() => setHint(!hint)}>
                {hint ? 'Hide the hint' : 'Hint'}
              </button>
            </div>
          )}
          {hint && <p className="scn-hint">{step.hint}</p>}
          {done && (
            <div className="scn-behind">
              <p className="scn-label">What just happened behind the scenes</p>
              <p>{step.behind}</p>
            </div>
          )}
        </div>
      )}
    </li>
  )
}

function Ask({ step, saved, onSave }) {
  const [text, setText] = useState(saved)
  const inputId = `scn-ask-${step.id}`
  return (
    <form
      className="scn-ask"
      onSubmit={(e) => {
        e.preventDefault()
        onSave(text.trim())
      }}
    >
      <label htmlFor={inputId}>{step.ask.label}</label>
      <input id={inputId} value={text} placeholder={step.ask.placeholder} autoComplete="off" spellCheck="false" onChange={(e) => setText(e.target.value)} />
      <button type="submit" className="scn-btn is-main" disabled={!text.trim()}>
        Check
      </button>
    </form>
  )
}
