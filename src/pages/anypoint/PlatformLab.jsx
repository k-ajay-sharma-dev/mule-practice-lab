import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { labDone, PLATFORM_LABS, stepDone } from '../../lab/platform-labs.js'
import { strayApps } from '../../lab/name-check.js'
import AnypointConsole from './AnypointConsole.jsx'
import CopyForAi from '../../components/CopyForAi.jsx'
import { LAB_KINDS, labPrompt } from '../../study/lab-prompt.js'
import { Btn, Copy } from './parts.jsx'
import ExplainAloud, { talkingPoints } from '../lab/ExplainAloud.jsx'
import ReadAloud, { readAuto, saveAuto, useAutoRead, useSpeech } from '../lab/ReadAloud.jsx'
import { setHideHow, useHideHow } from '../lab/lab-prefs.js'
import { labPointsFor, recordDrill } from '../../store/lab-points.js'
import { noteSolve } from '../../store/solves.js'
import { isState, keepRun, read, readMarks, runKey, useSaved, writeMarks } from './console-save.js'
import { LAB_CHECKPOINT_KEY, onRemoteChange, writeLocal } from '../../store/local.js'
import { review, withTicket } from '../../lab/jira.js'
import { addLateMarks, restoreRun } from '../../lab/late-steps.js'
import { sentences } from '../../lab/vault-lab.js'
import { fillStep, TICKED } from '../../lab/tick-step.js'
import { LabBench, LabPanel } from './LabPanels.jsx'

const LAB_KEY = 'pl.lab.console' // the lab worked on last, which also goes to the account
export const platformLabById = new Map(PLATFORM_LABS.map((l) => [l.id, l]))

// On call drill scoring: 100 to start, less for each hint, each wrong answer and each minute past the lab's time
const HINT_COST = [5, 10] // the next step's title, then its how text
const WRONG_COST = 5
const LATE_COST = 2 // per minute past the lab's minutes, at most 40
export function drillScore(lab, { hints, wrong }, seconds) {
  const hinted = Object.values(hints).reduce((sum, level) => sum + HINT_COST.slice(0, level).reduce((a, b) => a + b, 0), 0)
  const late = Math.min(40, Math.max(0, Math.floor(seconds / 60 - (lab.minutes ?? 10))) * LATE_COST)
  return Math.max(0, 100 - hinted - wrong * WRONG_COST - late)
}
const clock = (seconds) => {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0')
  return `${h ? `${h}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}`
}

// `drill` ({ startedAt }) opens the lab as an on call drill: a fresh start, the steps hidden, a timer and paid hints.
export function PlatformLab({ lab: base, solved, onSolved, drill, onNewDrill, onBack }) {
  // every lab runs through its Jira ticket: a first step picks it up and a last step closes it
  const lab = useMemo(() => withTicket(base, PLATFORM_LABS.indexOf(base)), [base])
  const [run, setRun] = useState(() => {
    // the last lab, which another device may have brought, else the own save of this lab
    const last = read(LAB_KEY)
    const saved = last?.id === lab.id ? last : read(runKey(lab.id))
    const kept = !drill && saved?.id === lab.id && isState(saved.state) ? restoreRun(lab, saved) : null
    return kept ?? { id: lab.id, state: lab.start(), answers: {}, ticketed: true }
  })
  const [round, setRound] = useState(0)
  const [oncall, setOncall] = useState(() => (drill ? { startedAt: drill.startedAt, hints: {}, wrong: 0, gaveUp: false, result: null, view: 'drill' } : null))
  const [explain, setExplain] = useState(false)
  const solvedBefore = useRef(solved)
  useSaved(LAB_KEY, run)
  useSaved(runKey(drill ? 'drill' : lab.id), run)
  useEffect(() => keepRun(drill ? 'drill' : lab.id), [drill, lab.id])
  const { state, answers } = run
  const update = useCallback((fn) => setRun((r) => {
    let next = fn(r.state)
    // a lab can react to what was done in a console (lab.settle)
    if (next !== r.state && base.settle) next = base.settle(next)
    return next === r.state ? r : { ...r, state: next }
  }), [base])
  const finished = labDone(lab, state, answers)
  useEffect(() => {
    if (finished && !solved) onSolved()
  }, [finished, solved, onSolved])
  // a lab that comes as a Jira ticket: its steps are the sub-tasks, and the reviewer comments once they are all done
  const done = lab.steps.map((step, i) => stepDone(step, i, state, answers))
  // The lab in progress goes to the account each time a step is finished, and not after every click. Another device that
  // opens the lab, or has it open, gets the same place. A state too large for one cloud document stays on this device.
  const doneCount = done.filter(Boolean).length
  const checkpoint = useRef({ count: null, run })
  checkpoint.current.run = run
  useEffect(() => {
    if (drill) return
    const before = checkpoint.current.count
    checkpoint.current.count = doneCount
    if (before === null || doneCount <= before) return
    const text = JSON.stringify(checkpoint.current.run)
    if (text.length < 900000) writeLocal(LAB_CHECKPOINT_KEY, text)
  }, [doneCount, drill])
  // a newer copy of this lab came from another device
  useEffect(() => {
    if (drill) return undefined
    return onRemoteChange((key) => {
      if (key !== LAB_CHECKPOINT_KEY) return
      const saved = read(LAB_CHECKPOINT_KEY)
      const kept = saved?.id === lab.id && isState(saved.state) ? restoreRun(lab, saved) : null
      if (!kept) return
      setRun(kept)
      setRound((n) => n + 1)
    })
  }, [drill, lab])
  // The state of the lab as each step began, so one step can be started again. A step gets its mark when it becomes the
  // first open step, and the marks of the steps after a step that is started again are dropped with it.
  const marks = useRef({ id: null, map: {} })
  const [, setMarked] = useState(0)
  const current = done.indexOf(false)
  useEffect(() => {
    if (drill || current < 0) return
    const m = marks.current
    if (m.id !== lab.id) {
      m.id = lab.id
      m.map = addLateMarks(lab, readMarks(lab.id), lab.start)
    }
    if (m.map[current]) return
    m.map[current] = checkpoint.current.run.state
    writeMarks(lab.id, m.map)
    setMarked((n) => n + 1)
  }, [drill, lab, current])
  const canReset = (i) => !drill && marks.current.id === lab.id && Boolean(marks.current.map[i])
  function resetStep(i) {
    const m = marks.current.map[i]
    if (!m) return
    for (const k of Object.keys(marks.current.map)) if (Number(k) > i) delete marks.current.map[k]
    writeMarks(lab.id, marks.current.map)
    setRun((r) => ({ ...r, state: m, answers: Object.fromEntries(Object.entries(r.answers).filter(([k]) => Number(k) < i)) }))
    setRound((n) => n + 1)
  }
  // the tick button: the step counts, and the consoles get what it needs. false: only the mark could be set
  function tickStep(i) {
    const step = lab.steps[i]
    const filled = step.ask ? null : fillStep(lab, state, i)
    setRun((r) => ({
      ...r,
      state: filled ? (base.settle ? base.settle(filled) : filled) : r.state,
      answers: { ...r.answers, [i]: step.ask ? step.right : TICKED },
    }))
    // you stay on your screen; only new Studio files need the console opened again, so an open editor cannot undo them
    if (filled && JSON.stringify(filled.studio) !== JSON.stringify(state.studio)) setRound((n) => n + 1)
    return Boolean(step.ask || filled)
  }
  const workDone = Boolean(state.jira?.started) && lab.steps.every((step, i) => step.ticket || done[i])
  const ticket = { issue: lab.jira, steps: lab.steps, done }
  useEffect(() => {
    if (workDone && !state.jira?.review) update((s) => review(s, lab.jira))
  }, [lab.jira, workDone, state.jira?.review, update])
  const drilling = oncall && !oncall.gaveUp && !oncall.result
  const ended = useRef(false)
  useEffect(() => {
    if (!finished || !drilling || ended.current) return
    ended.current = true
    const seconds = (Date.now() - oncall.startedAt) / 1000
    const score = drillScore(lab, oncall, seconds)
    const hints = Object.values(oncall.hints).reduce((a, b) => a + b, 0)
    const bonus = recordDrill({ id: lab.id, title: lab.title, seconds: Math.round(seconds), hints, wrong: oncall.wrong, score, gaveUp: false })
    if (bonus > 0) noteSolve('On call drill solved')
    setOncall((d) => ({ ...d, result: { seconds, score, hints, wrong: d.wrong, bonus, labPoints: solvedBefore.current ? 0 : labPointsFor(lab.id) } }))
  }, [finished, drilling, oncall, lab])
  function giveUp() {
    const seconds = (Date.now() - oncall.startedAt) / 1000
    recordDrill({ id: lab.id, title: lab.title, seconds: Math.round(seconds), hints: Object.values(oncall.hints).reduce((a, b) => a + b, 0), wrong: oncall.wrong, score: 0, gaveUp: true })
    setOncall((d) => ({ ...d, gaveUp: true, view: 'steps' }))
  }
  function restart() {
    marks.current = { id: lab.id, map: {} }
    writeMarks(lab.id, {})
    setRun({ id: lab.id, state: lab.start(), answers: {}, ticketed: true })
    setRound(round + 1)
  }
  function answer(i, value) {
    if (drilling && lab.steps[i].ask && value !== lab.steps[i].right && answers[i] !== value) setOncall((d) => ({ ...d, wrong: d.wrong + 1 }))
    setRun((r) => ({ ...r, answers: { ...r.answers, [i]: value } }))
  }
  const onExplain = () => setExplain(true)
  let guide
  if (oncall && oncall.view === 'drill' && drilling)
    guide = <DrillGuide lab={lab} state={state} answers={answers} drill={oncall} onHint={(i) => setOncall((d) => ({ ...d, hints: { ...d.hints, [i]: (d.hints[i] ?? 0) + 1 } }))} onAnswer={answer} onGiveUp={giveUp} />
  else if (oncall && oncall.view === 'drill' && oncall.result)
    guide = <DrillResult lab={lab} result={oncall.result} onExplain={onExplain} onSteps={() => setOncall((d) => ({ ...d, view: 'steps' }))} onNewDrill={onNewDrill} />
  else
    guide = <Guide lab={lab} state={state} answers={answers} finished={finished} gaveUp={Boolean(oncall?.gaveUp)} onAnswer={answer} onRestart={restart} onExplain={onExplain} canReset={canReset} onResetStep={resetStep} onTickStep={drill ? null : tickStep} />
  return (
    <>
      <LabBench.Provider value={{ state, update }}>
        <AnypointConsole key={round} state={state} onChange={update} title={drilling ? `On call: ${lab.title}` : lab.title} guide={guide} onBack={onBack} ticket={ticket} start="Jira" />
      </LabBench.Provider>
      {explain && <ExplainAloud lab={lab} onClose={() => setExplain(false)} />}
    </>
  )
}

function Timer({ since }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])
  return (
    <span className="pl-drill-timer mono" role="timer" aria-label="Time since the incident started">
      {clock((now - since) / 1000)}
    </span>
  )
}

// The drill panel: the scenario and a timer. The steps tick in the background; questions show when they are next.
const INCIDENT = 'Incident open. You are on call. Work in the console until the problem is fixed.'
// What the drill reads: the question of the incident lead if one is open, else the last hint bought for an open step,
// else the incident.
function drillReading(lab, current, done, hints) {
  const step = current >= 0 ? lab.steps[current] : null
  if (step?.ask) return { label: 'Read the question', text: questionText(step) }
  const hint = Object.keys(hints).map(Number).filter((i) => !done[i]).sort((a, b) => a - b).at(-1)
  if (hint !== undefined) {
    const h = lab.steps[hint]
    return { label: 'Read the hint', text: [`Hint: ${h.title}.`, hints[hint] > 1 ? h.how : ''].filter(Boolean).join(' ') }
  }
  return { label: 'Read the incident', text: `${INCIDENT} ${lab.scenario}`, incident: true }
}

function DrillGuide({ lab, state, answers, drill, onHint, onAnswer, onGiveUp }) {
  const done = lab.steps.map((step, i) => stepDone(step, i, state, answers))
  const count = done.filter(Boolean).length
  const current = done.indexOf(false)
  const target = lab.steps.findIndex((s, i) => !s.ask && !done[i])
  const level = target < 0 ? 2 : (drill.hints[target] ?? 0)
  const hinted = Object.keys(drill.hints).map(Number).sort((a, b) => a - b)
  const [confirm, setConfirm] = useState(false)
  const speech = useSpeech()
  const [auto, setAuto] = useState(readAuto)
  const reading = drillReading(lab, current, done, drill.hints)
  // the steps are hidden, so it reads what is on the screen: the incident, a question of the lead, a hint bought
  const beat = count + Object.values(drill.hints).reduce((a, b) => a + b, 0)
  useAutoRead(speech, { lab: `${lab.id}:drill`, step: beat, text: reading.text, intro: reading.incident ? 'On call drill.' : `On call drill. ${INCIDENT} ${lab.scenario}`, on: auto })
  return (
    <div className="pc-guide-in pl-drill">
      <div className="pc-guide-head">
        <b className="pc-grow">On call drill</b>
        <Timer since={drill.startedAt} />
      </div>
      <p className="pl-drill-page">{INCIDENT}</p>
      <p>{lab.scenario}</p>
      <div className="pc-progress" role="progressbar" aria-valuemin={0} aria-valuemax={done.length} aria-valuenow={count} aria-label="Steps done">
        <i style={{ width: `${(count / done.length) * 100}%` }} />
      </div>
      <p className="pc-dim">
        {count} of {done.length} steps done. Target time about {lab.minutes} min.
      </p>
      <div className="pl-guide-bar">
        <ReadAloud speech={speech} text={reading.text} label={reading.label} auto={auto} onAuto={(on) => (setAuto(on), saveAuto(on), on || speech.stop())} />
      </div>
      {current >= 0 && lab.steps[current].ask && (
        <div className="pl-drill-ask">
          <b>Question from the incident lead</b>
          <Step step={lab.steps[current]} index={current} answer={answers[current]} onAnswer={(v) => onAnswer(current, v)} />
        </div>
      )}
      {hinted.length > 0 && (
        <ol className="pl-drill-hints">
          {hinted.map((i) => (
            <li key={i} className={done[i] ? 'done' : ''}>
              <b>
                {done[i] ? '✓ ' : ''}
                {lab.steps[i].title}
              </b>
              {drill.hints[i] > 1 && <Step step={lab.steps[i]} index={i} />}
            </li>
          ))}
        </ol>
      )}
      <div className="pl-drill-actions">
        <Btn kind="outline" disabled={level >= 2} onClick={() => onHint(target)}>
          {level === 0 ? `Hint: the next step (${HINT_COST[0]} points)` : level === 1 ? `Hint: how to do it (${HINT_COST[1]} points)` : target < 0 ? 'No hints left' : 'No more hints for this step'}
        </Btn>
        {confirm ? (
          <>
            <Btn kind="danger" onClick={onGiveUp}>
              Yes, show all steps
            </Btn>
            <Btn onClick={() => setConfirm(false)}>Keep going</Btn>
          </>
        ) : (
          <Btn onClick={() => setConfirm(true)}>Give up</Btn>
        )}
      </div>
      <p className="pc-dim">
        Score so far, not counting time: {drillScore(lab, drill, 0)}. Each hint and wrong answer costs points, and so does each minute past the target.
      </p>
    </div>
  )
}

function resultText(lab, result) {
  const total = Math.round(result.seconds)
  const unit = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
  const m = Math.floor(total / 60)
  const sec = total % 60
  const time = [m ? unit(m, 'minute') : '', sec || !m ? unit(sec, 'second') : ''].filter(Boolean).join(' and ')
  // each part ends with a stop, so the voice does not run a title into the next label
  const points = talkingPoints(lab).map(([label, text]) => `${label}: ${/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`}`)
  return [`Incident resolved in ${time}.`, `Score ${result.score} of 100.`, 'What to say in the interview.', ...points].join(' ')
}

function DrillResult({ lab, result, onExplain, onSteps, onNewDrill }) {
  const speech = useSpeech()
  const text = resultText(lab, result)
  const said = useRef(text)
  said.current = text
  // with auto read on, the result is read once, 5 seconds after the incident is resolved
  useEffect(() => {
    if (!readAuto()) return undefined
    const timer = setTimeout(() => speech.speak(said.current), 5000)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <div className="pc-guide-in pl-drill">
      <div className="pc-done pl-drill-result" role="status">
        <b>Incident resolved</b>
        <dl className="pl-drill-stats">
          <div>
            <dt>Time</dt>
            <dd className="mono">{clock(result.seconds)}</dd>
          </div>
          <div>
            <dt>Hints</dt>
            <dd>{result.hints}</dd>
          </div>
          <div>
            <dt>Wrong answers</dt>
            <dd>{result.wrong}</dd>
          </div>
          <div>
            <dt>Score</dt>
            <dd>
              <b>{result.score}</b> of 100
            </dd>
          </div>
        </dl>
        <p className="pc-dim">
          {result.labPoints ? `+${result.labPoints} points for solving the lab. ` : ''}
          {result.bonus ? `+${result.bonus} drill bonus points.` : 'No new bonus points: your best drill score for this lab is the one that counts.'}
        </p>
      </div>
      <div className="pl-guide-bar">
        <ReadAloud speech={speech} text={text} label="Read the result" />
      </div>
      <b>What to say in the interview</b>
      <dl className="pl-explain-points">
        {talkingPoints(lab).map(([label, text]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      <div className="pl-drill-actions">
        <Btn kind="primary" onClick={onExplain}>
          Explain this fix out loud
        </Btn>
        <Btn onClick={onSteps}>Show the steps</Btn>
        {onNewDrill && <Btn onClick={onNewDrill}>Another drill</Btn>}
      </div>
    </div>
  )
}

function Guide({ lab, state, answers, finished, gaveUp, onAnswer, onRestart, onExplain, canReset, onResetStep, onTickStep }) {
  const done = lab.steps.map((step, i) => stepDone(step, i, state, answers))
  const current = done.indexOf(false)
  const [open, setOpen] = useState(null)
  const [asking, setAsking] = useState(-1) // the step whose reset waits for a yes
  const [howShown, setHowShown] = useState({})
  const [ticking, setTicking] = useState(-1) // the step the tick button asks about
  const [onlyMarked, setOnlyMarked] = useState(-1)
  const hideHow = useHideHow()
  const shown = open ?? current
  const count = done.filter(Boolean).length
  const box = useRef(null)
  const speech = useSpeech()
  const reading = readingOf(lab, shown, hideHow && !done[shown] && !howShown[shown], finished)
  const [auto, setAuto] = useState(readAuto)
  const stray = useMemo(() => (finished ? [] : strayApps(lab, state, PLATFORM_LABS)), [lab, state, finished])
  useAutoRead(speech, { lab: lab.id, step: finished ? -1 : current, text: readingOf(lab, current, hideHow && !howShown[current], false).text, intro: `${lab.title}. ${lab.scenario}`, lesson: `Lab solved. ${lab.why}`, on: auto })
  useEffect(() => {
    setOpen(null)
    const aside = box.current?.parentElement
    const step = box.current?.querySelector('[aria-current="step"]')
    // only the guide scrolls, never the page around it
    if (aside) aside.scrollTop = step && current > 0 ? step.offsetTop - 60 : 0
  }, [current])
  return (
    <div ref={box} className="pc-guide-in">
      <div className="pc-guide-head">
        <b className="pc-grow">{lab.title}</b>
        <Btn onClick={onRestart}>Restart</Btn>
      </div>
      <p>{lab.scenario}</p>
      <p className="pl-ticket-note">
        This work came as Jira ticket <b>{lab.jira.key}</b>, assigned to you by mail. Move it to In Progress first: no step counts before that. The steps below are its sub-tasks, and the last step closes it.
      </p>
      <div className="pc-progress" role="progressbar" aria-valuemin={0} aria-valuemax={done.length} aria-valuenow={count} aria-label="Steps done">
        <i style={{ width: `${(count / done.length) * 100}%` }} />
      </div>
      <div className="pl-guide-bar">
        <p className="pc-dim pc-grow">
          {count} of {done.length} steps
        </p>
        <CopyForAi className="btn btn-sm" about="Copies the scenario, your steps, the open screen, what you did in the consoles, app errors and the files you changed." source={{ kinds: LAB_KINDS, build: (kind) => labPrompt({ lab, done, answers, state }, kind) }} />
        <ReadAloud speech={speech} text={reading.text} label={reading.label} auto={auto} onAuto={(on) => (setAuto(on), saveAuto(on), on || speech.stop())} />
        <label className="pc-dim pl-hide-how">
          <input type="checkbox" checked={hideHow} onChange={(e) => setHideHow(e.target.checked)} /> Hide the how text
        </label>
      </div>
      {stray.map((x) => (
        <p key={x.name} className="pl-name-note" role="status">
          Your app <b>{x.name}</b>{x.env === 'Production' ? ' in Production' : ''} has a name this lab does not use, so the steps do not see it. They look for <b>{x.expected}</b>. Deploy it with that name.
        </p>
      ))}
      {gaveUp && !finished && <p className="pc-dim">You gave up the drill, so all steps are open. Finish the lab to mark it solved.</p>}
      {finished && (
        <div className="pc-done" role="status">
          <b>Lab solved</b>
          <p>{lab.why}</p>
          <div className="pl-done-actions">
            <Btn kind="primary" onClick={onExplain}>
              Explain this fix out loud
            </Btn>
            <a href={lab.docs} target="_blank" rel="noreferrer">
              Docs
            </a>
          </div>
        </div>
      )}
      <ol className="pc-todo">
        {lab.steps.map((step, i) => (
          <li key={i} className={done[i] ? 'done' : i === current ? 'on' : ''} aria-current={i === current ? 'step' : undefined}>
            <button type="button" aria-expanded={shown === i} onClick={() => setOpen(shown === i ? -1 : i)}>
              <i>{done[i] ? '✓' : i + 1}</i>
              {step.title}
            </button>
            {shown === i && (canReset?.(i) || (onTickStep && !done[i])) && (
              <span className="pc-reset-wrap">
                {onTickStep && !done[i] && (
                  <button type="button" className="pc-reset pc-tick" title="Mark this step as done" aria-label={`Mark step ${i + 1} as done`} onClick={() => (setAsking(-1), setTicking(ticking === i ? -1 : i))}>
                    ✓
                  </button>
                )}
                {canReset?.(i) && (
                <button type="button" className="pc-reset" title="Start this step again" aria-label={`Start step ${i + 1} again`} onClick={() => (setTicking(-1), setAsking(asking === i ? -1 : i))}>
                  ↻
                </button>
                )}
              </span>
            )}
            {shown === i && ticking === i && !done[i] && (
              <div className="pc-step pc-reset-ask" role="alertdialog" aria-label="Mark this step as done">
                <p>
                  <b>Mark this step as done?</b> The lab puts what this step needs into the consoles for you. Your work for it may be replaced.
                </p>
                <div className="pc-reset-actions">
                  <Btn kind="primary" onClick={() => (setTicking(-1), setOnlyMarked(onTickStep(i) ? -1 : i))}>
                    Mark as done
                  </Btn>
                  <Btn kind="outline" onClick={() => setTicking(-1)}>
                    Not yet
                  </Btn>
                </div>
              </div>
            )}
            {shown === i && onlyMarked === i && (
              <p className="pl-name-note" role="status">
                Marked as done, but the lab could not fill the consoles for this step. A later step may need this work.
              </p>
            )}
            {shown === i && asking === i && (
              <div className="pc-step pc-reset-ask" role="alertdialog" aria-label="Start this step again">
                <p>
                  <b>Start this step again?</b> Everything you did for it is removed and the lab goes back to where it was when this step began.
                  {done.slice(i + 1).some(Boolean) ? ` The ${done.slice(i + 1).filter(Boolean).length} later step(s) you already did are taken back too.` : ''}
                </p>
                <div className="pc-reset-actions">
                  <Btn kind="primary" onClick={() => (setAsking(-1), onResetStep(i))}>
                    Remove my work
                  </Btn>
                  <Btn kind="outline" onClick={() => setAsking(-1)}>
                    Keep it
                  </Btn>
                </div>
              </div>
            )}
            {shown === i &&
              (!step.ask && hideHow && !done[i] && !howShown[i] ? (
                <div className="pc-step">
                  <Btn kind="outline" onClick={() => setHowShown((h) => ({ ...h, [i]: true }))}>
                    Show how
                  </Btn>
                </div>
              ) : (
                <Step step={step} index={i} answer={answers[i]} onAnswer={(v) => onAnswer(i, v)} />
              ))}
          </li>
        ))}
      </ol>
    </div>
  )
}

// What the read aloud button says: the open step, or the lab's lesson once it is solved, or the scenario. A question is
// read with its options and never with its answer.
// a question with its options, never its answer
const questionText = (step) => [`${step.title}.`, step.ask, ...step.options.map((o, i) => `Option ${i + 1}: ${o}.`)].join(' ')

function readingOf(lab, shown, howHidden, finished) {
  const step = lab.steps[shown]
  if (step?.ask) return { label: `Read step ${shown + 1}`, text: questionText(step) }
  if (step) return { label: `Read step ${shown + 1}`, text: [step.title + '.', howHidden ? 'The how text is hidden.' : step.how, !howHidden && step.code ? 'The code for this step is on the screen.' : ''].filter(Boolean).join(' ') }
  if (finished) return { label: 'Read the lesson', text: lab.why }
  return { label: 'Read the scenario', text: lab.scenario }
}

// a long step is read one action at a time
function How({ text }) {
  const lines = sentences(text)
  if (lines.length < 3) return <p className="pc-step-how">{text}</p>
  return (
    <ol className="pl-how">
      {lines.map((line, i) => (
        <li key={i}>{line}</li>
      ))}
    </ol>
  )
}

function Step({ step, index, answer, onAnswer }) {
  if (step.ask)
    return (
      <div className="pc-step">
        <p>{step.ask}</p>
        {step.options.map((o, i) => (
          <label key={o} className={`pc-check${answer === i ? (i === step.right ? ' right' : ' wrong') : ''}`}>
            <input type="radio" name={`q${index}`} aria-label={o} checked={answer === i} onChange={() => onAnswer(i)} />
            <span>{o}</span>
          </label>
        ))}
        {answer !== undefined && <p className={answer === step.right ? 'pc-good' : 'pc-bad'}>{answer === step.right ? step.reason : 'Not this one. Look again and choose another.'}</p>}
      </div>
    )
  return (
    <div className="pc-step">
      <How text={step.how} />
      {step.code && (
        <div className="pc-code">
          <Copy text={step.code} />
          <pre className="pc-pre">{step.code}</pre>
        </div>
      )}
      {step.panel && <LabPanel id={step.panel} />}
    </div>
  )
}
