import { useEffect, useMemo, useRef, useState } from 'react'
import Markdown from '../../components/Markdown.jsx'
import { ladderFor, recordHint, revealReference } from '../../components/PracticeAids.jsx'
import { loadProblem, problemsFor } from '../../data/problems.js'
import { designChecks, missingHint, runChecks } from '../../flow/checks.js'
import { toXml } from '../../flow/xml.js'
import { updateEntry, useEntry } from '../../store/progress.js'
import { projectDesign } from '../run.js'
import { useStudio } from '../store.js'
import { clock, Requirements, SystemsBrief } from './task-parts.jsx'
import './task.css'

const MODEL_PATH = 'src/main/mule/model-answer.xml'
const HINT_NAMES = ['Hint 1: the requirement', 'Hint 2: what is missing', 'Hint 3: from the model answer']

export default function TaskView({ onHide = null }) {
  const { state } = useStudio()
  const problem = state.task?.problem
  if (!problem) return <div className="tk-root tk-empty">No task is open.</div>
  return <TaskBody key={problem.id} problem={problem} onHide={onHide} />
}

function TaskBody({ problem, onHide = null }) {
  const { state, designOf, setFile, openFile, startTask, closeTask, setBottom } = useStudio()
  const entry = useEntry(problem.id)
  const checks = useMemo(() => designChecks(problem), [problem])
  const [live, setLive] = useState({ design: { flows: [] }, results: [] })
  const [checked, setChecked] = useState(false)
  const [hintLevel, setHintLevel] = useState(0)
  const [showAnswer, setShowAnswer] = useState(false)
  const [next, setNext] = useState({ busy: false, error: '' })
  const startedAt = useRef(Date.now())
  const solvedAt = useRef(null)
  const saved = useRef(false)

  // The checks follow the files of the project (not the model answer file), 300 ms after the last change.
  const files = state.project.files
  useEffect(() => {
    const timer = setTimeout(() => {
      const mine = { ...files }
      delete mine[MODEL_PATH]
      let design = { flows: [] }
      try {
        design = projectDesign(mine, designOf)
      } catch {
        design = { flows: [] }
      }
      let results
      try {
        results = runChecks(design, checks)
      } catch {
        results = checks.map((c) => ({ label: c.label, pass: false }))
      }
      setLive({ design, results })
    }, 300)
    return () => clearTimeout(timer)
  }, [files, designOf, checks])

  const { design, results } = live
  const passed = results.filter((r) => r.pass).length
  const total = checks.length
  const allPass = total > 0 && passed === total

  useEffect(() => {
    if (!allPass || saved.current) return
    saved.current = true
    solvedAt.current = Date.now()
    updateEntry(problem.id, { flow: design, status: 'solved', rebuilding: false }, { graded: true })
  }, [allPass, design, problem.id])

  const firstFail = results.findIndex((r) => !r.pass)
  const ladder = useMemo(
    () => ladderFor(problem.description, problem.solution ?? '', checks, (i) => missingHint(design, checks[i].rule)),
    [problem, checks, design],
  )
  const hintFor = (i) => missingHint(design, checks[i].rule)
  const hintTexts = firstFail >= 0 && hintLevel > 0 ? ladder(firstFail) : null

  function moreHint() {
    if (firstFail < 0 || hintLevel >= 3) return
    const level = hintLevel + 1
    setHintLevel(level)
    recordHint(problem.id, entry, firstFail, level)
  }

  function showModel() {
    if (!problem.referenceFlow) return
    if (!window.confirm('Show the model answer? It opens as a new file. Seeing it is recorded on this task.')) return
    setFile(MODEL_PATH, toXml(problem.referenceFlow))
    openFile(MODEL_PATH)
    revealReference(problem.id, entry)
    setShowAnswer(true)
  }

  async function nextTask() {
    const list = problemsFor('flows')
    const at = list.findIndex((p) => p.id === problem.id)
    const target = list[at + 1]
    if (!target) return setNext({ busy: false, error: 'This was the last task of the list.' })
    setNext({ busy: true, error: '' })
    try {
      const full = await loadProblem(target.id)
      if (!full) throw new Error('The next task could not be found.')
      startTask(full)
    } catch (e) {
      setNext({ busy: false, error: e.message || 'The next task could not be loaded.' })
    }
  }

  const hintBody = !hintTexts
    ? null
    : hintLevel === 1
      ? checks[firstFail].label
      : hintLevel === 2
        ? hintTexts.missing
        : hintTexts.piece || hintTexts.missing

  return (
    <div className="tk-root">
      <div className="tk-head">
        <b className="tk-title" title={problem.title}>{problem.title}</b>
        <span className="tk-level" data-level={problem.level}>{problem.level}</span>
        {(problem.tags ?? []).slice(0, 4).map((t) => (
          <span key={t} className="tk-tag">{t}</span>
        ))}
        <span className="tk-spacer" />
        <button className="tk-link" onClick={onHide ?? (() => setBottom('properties'))}>Hide task</button>
        <button className="tk-link" onClick={closeTask}>Close task</button>
      </div>
      <div className="tk-cols">
        <div className="tk-brief">
          <div className="tk-md">
            <Markdown>{problem.description}</Markdown>
          </div>
          <SystemsBrief design={problem.referenceFlow} />
          {showAnswer && (
            <details className="tk-answer" open>
              <summary>Model answer</summary>
              <div className="tk-md">
                <Markdown>{problem.solution ?? ''}</Markdown>
              </div>
            </details>
          )}
        </div>
        <div className="tk-side">
          {allPass && (
            <div className="tk-solved" role="status">
              <span>Solved. Well done.</span>
              <span className="tk-time">{clock((solvedAt.current ?? Date.now()) - startedAt.current)}</span>
              <button className="tk-btn tk-primary" onClick={nextTask} disabled={next.busy}>Next task</button>
              {next.error && <span className="tk-err">{next.error}</span>}
            </div>
          )}
          {total === 0 ? (
            <p className="tk-note">This task has no automatic requirements. Build the flow, then open the model answer to compare.</p>
          ) : (
            <>
              <div className="tk-bar">
                <b className="tk-count">{passed} of {total} requirements met</b>
                <span className="tk-spacer" />
                <button className="tk-btn tk-primary" onClick={() => setChecked(true)}>Check my work</button>
                <button className="tk-btn" onClick={moreHint} disabled={firstFail < 0 || hintLevel >= 3}>
                  {hintLevel ? `Hints (${hintLevel} of 3)` : 'Hints'}
                </button>
                {problem.referenceFlow && <button className="tk-btn" onClick={showModel}>Show the model answer</button>}
              </div>
              {hintBody && (
                <div className="tk-hintbox">
                  <b>{HINT_NAMES[hintLevel - 1]}</b>
                  {hintLevel === 3 ? <div className="tk-md"><Markdown>{hintBody}</Markdown></div> : <span>{hintBody}</span>}
                </div>
              )}
              <Requirements checks={checks} results={results} checked={checked} hintFor={hintFor} />
            </>
          )}
        </div>
      </div>
    </div>
  )
}
