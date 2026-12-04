import { useState } from 'react'
import { useActions } from '../chrome/actions.js'
import './munit.css'

const mark = (pass, ignore) => (ignore ? '○' : pass ? '✔' : '✖')

export default function MunitView() {
  const a = useActions()
  const { state } = a
  const [open, setOpen] = useState({})
  const run = state.munit
  const tests = run ? run.suites.flatMap((s) => s.tests) : []
  const failed = tests.filter((t) => t.pass === false).length
  const ignored = tests.filter((t) => t.ignore).length
  const passed = tests.length - failed - ignored
  const hasSuites = Object.keys(state.project.files).some((p) => p.startsWith('src/test/munit/'))

  return (
    <div className="st-mu">
      <div className="st-mu-bar">
        <button className="st-mu-run" onClick={a.munit} disabled={!hasSuites}>Run MUnit tests</button>
        {run ? (
          <span className="st-mu-sum" data-bad={failed > 0}>
            Runs: {tests.length} &nbsp; Passed: {passed} &nbsp; Failed: {failed}{ignored ? `   Ignored: ${ignored}` : ''}
          </span>
        ) : (
          <span className="st-mu-sum">{hasSuites ? 'No test has run yet. Use Run > Run As > MUnit Test.' : 'There is no MUnit suite in src/test/munit.'}</span>
        )}
      </div>
      {run && (
        <div className="st-mu-bar-fill" data-bad={failed > 0} style={{ width: tests.length ? `${(passed / tests.length) * 100}%` : '0%' }} />
      )}
      <div className="st-mu-tree">
        {run?.suites.map((s) => (
          <div key={s.path}>
            <div className="st-mu-suite">{s.path.split('/').pop()}{s.error ? ` (not valid XML: ${s.error})` : ''}</div>
            {s.tests.map((t) => {
              const id = `${s.path}:${t.name}`
              const isOpen = open[id] ?? t.pass === false
              return (
                <div key={id}>
                  <div className="st-mu-test" data-state={t.ignore ? 'ignore' : t.pass ? 'pass' : 'fail'} onClick={() => setOpen({ ...open, [id]: !isOpen })}>
                    <span className="st-mu-mark">{mark(t.pass, t.ignore)}</span>
                    <b>{t.name}</b>
                    {t.description && <span className="st-mu-desc">{t.description}</span>}
                  </div>
                  {isOpen && (
                    <div className="st-mu-lines">
                      {t.lines.map((l, i) => (
                        <div key={i} className="st-mu-line" data-ok={l.ok}>{l.ok ? '✔' : '✖'} {l.text}</div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
