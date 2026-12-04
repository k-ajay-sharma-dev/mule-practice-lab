import { useMemo, useState } from 'react'
import { useActions } from '../chrome/actions.js'
import { addTestFor, coverageOf, runSuites } from '../munit.js'
import { projectDesign } from '../run.js'
import './munit.css'

const mark = (pass, ignore) => (ignore ? '○' : pass ? '✔' : '✖')
const stateOf = (t) => (t.ignore ? 'ignore' : t.pass ? 'pass' : 'fail')

// expected and actual of a failed line, when its text says them
function compare(text) {
  let m = /^Assert .+? equals .+?: expected (.*) but it was (.*)$/s.exec(text)
  if (m) return { expected: m[1], actual: m[2] }
  m = /^Assert .+? (\w+\(.*?\))(?: \(.*\))?: it was (.*)$/s.exec(text)
  if (m) return { expected: m[1], actual: m[2] }
  m = /^(.+) is called (.+?)(?: time\(s\))?: it was called (\d+)$/.exec(text)
  if (m) return { expected: m[2], actual: `called ${m[3]} time(s)` }
  return null
}

function Line({ l }) {
  const c = l.ok ? null : compare(l.text)
  return (
    <div className="st-mu-line" data-ok={l.ok}>
      {l.ok ? '✔' : '✖'} {c ? l.text.split(/: (expected|it was)/)[0] : l.text}
      {c && (
        <div className="st-mu-cmp">
          <div><span>Expected</span><code>{c.expected}</code></div>
          <div><span>Actual</span><code>{c.actual}</code></div>
        </div>
      )}
    </div>
  )
}

export default function MunitView() {
  const a = useActions()
  const { state } = a
  const [open, setOpen] = useState({})
  const [picked, setPicked] = useState({})
  const [flow, setFlow] = useState('')
  const run = state.munit
  const tests = run ? run.suites.flatMap((s) => s.tests) : []
  const failed = tests.filter((t) => t.pass === false).length
  const ignored = tests.filter((t) => t.ignore).length
  const passed = tests.length - failed - ignored
  const hasSuites = Object.keys(state.project.files).some((p) => p.startsWith('src/test/munit/'))
  const flows = useMemo(() => projectDesign(state.project.files, a.designOf).flows.map((f) => f.name), [state.project.files, a.designOf])
  const cover = useMemo(() => (run ? coverageOf(state.project.files, a.designOf, run.suites) : []), [run, state.project.files, a.designOf])
  const chosen = Object.keys(picked).filter((k) => picked[k])
  const flowName = flow || flows[0] || ''

  const runSelected = () => {
    a.saveAll()
    const part = runSuites(state.project.files, a.designOf, chosen)
    const old = run?.suites ?? []
    const merged = runSuites(state.project.files, a.designOf, []).map((s) => {
      const fresh = part.find((p) => p.path === s.path)
      const prev = old.find((p) => p.path === s.path)
      return { ...s, tests: (fresh?.tests ?? []).concat((prev?.tests ?? []).filter((t) => !fresh?.tests.some((x) => x.name === t.name))) }
    })
    // keep the order of the files, tests that never ran are not listed
    a.setMunit({ suites: merged.filter((s) => s.tests.length), at: Date.now() })
    a.log('INFO', `MUnit: ${chosen.length} selected test(s) ran`)
  }
  const addTest = () => {
    if (!flowName) return
    const { path, text } = addTestFor(state.project.files, flowName)
    a.setFile(path, text)
    a.openFile(path)
    a.log('INFO', `MUnit: a basic test for flow ${flowName} was added to ${path}`)
  }
  const toggleSuite = (s, on) => setPicked({ ...picked, ...Object.fromEntries(s.tests.map((t) => [`${s.path}:${t.name}`, on])) })

  return (
    <div className="st-mu">
      <div className="st-mu-bar">
        <button className="st-mu-run" onClick={a.munit} disabled={!hasSuites}>Run all</button>
        <button className="st-mu-run" onClick={runSelected} disabled={!chosen.length}>Run selected ({chosen.length})</button>
        {run ? (
          <span className="st-mu-sum" data-bad={failed > 0}>
            Runs: {tests.length} &nbsp; Passed: {passed} &nbsp; Failed: {failed}{ignored ? `   Ignored: ${ignored}` : ''}
          </span>
        ) : (
          <span className="st-mu-sum">{hasSuites ? 'No test has run yet. Use Run > Run As > MUnit Test.' : 'There is no MUnit suite in src/test/munit.'}</span>
        )}
        <span className="st-mu-add">
          <select aria-label="Flow to test" value={flowName} onChange={(e) => setFlow(e.target.value)}>
            {flows.map((f) => <option key={f}>{f}</option>)}
          </select>
          <button className="st-mu-run" onClick={addTest} disabled={!flowName} title="Adds a basic test for this flow to a suite in src/test/munit">Add test for flow</button>
        </span>
      </div>
      {run && (
        <div className="st-mu-bar-fill" data-bad={failed > 0} style={{ width: tests.length ? `${(passed / tests.length) * 100}%` : '0%' }} />
      )}
      <div className="st-mu-body">
        <div className="st-mu-tree">
          {run?.suites.map((s) => {
            const bad = s.error || s.tests.some((t) => t.pass === false)
            return (
              <div key={s.path}>
                <div className="st-mu-suite" data-state={bad ? 'fail' : 'pass'}>
                  <input type="checkbox" aria-label={`Select suite ${s.path}`} checked={s.tests.length > 0 && s.tests.every((t) => picked[`${s.path}:${t.name}`])} onChange={(e) => toggleSuite(s, e.target.checked)} />
                  <span className="st-mu-mark">{bad ? '✖' : '✔'}</span>
                  {s.path.split('/').pop()}{s.error ? ` (not valid XML: ${s.error})` : ''}
                  <span className="st-mu-desc">{s.tests.filter((t) => t.pass).length}/{s.tests.length}</span>
                </div>
                {s.tests.map((t) => {
                  const id = `${s.path}:${t.name}`
                  const isOpen = open[id] ?? t.pass === false
                  return (
                    <div key={id}>
                      <div className="st-mu-test" data-state={stateOf(t)} onClick={() => setOpen({ ...open, [id]: !isOpen })}>
                        <input type="checkbox" aria-label={`Select ${t.name}`} checked={Boolean(picked[id])} onClick={(e) => e.stopPropagation()} onChange={(e) => setPicked({ ...picked, [id]: e.target.checked })} />
                        <span className="st-mu-mark">{mark(t.pass, t.ignore)}</span>
                        <b>{t.name}</b>
                        {t.description && <span className="st-mu-desc">{t.description}</span>}
                        {t.ms !== undefined && !t.ignore && <span className="st-mu-time">{t.ms} ms</span>}
                      </div>
                      {isOpen && (
                        <div className="st-mu-lines">
                          {t.lines.map((l, i) => <Line key={i} l={l} />)}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
        {run && cover.length > 0 && (
          <div className="st-mu-cover">
            <div className="st-mu-suite">Coverage</div>
            {cover.map((c) => (
              <div key={c.flow} className="st-mu-cov" title={`${c.hit} of ${c.total} components were run by the tests`}>
                <span className="st-mu-covname">{c.flow}</span>
                <span className="st-mu-covbar"><span style={{ width: `${c.percent}%` }} data-low={c.percent < 50} /></span>
                <span className="st-mu-covnum">{c.percent}% ({c.hit}/{c.total})</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
