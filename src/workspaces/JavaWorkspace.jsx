import { useState } from 'react'
import CodeEditor from '../components/CodeEditor.jsx'
import { CodeBlock } from '../components/CopyButton.jsx'
import FollowUps from '../components/FollowUps.jsx'
import Markdown from '../components/Markdown.jsx'
import RunningMessage from '../components/RunningMessage.jsx'
import { runProgram, sameOutput } from '../java/run.js'
import { scheduleReview, updateEntry, useEntry, workedStatus } from '../store/progress.js'
import NotesBox from './NotesBox.jsx'
import { useAutosave } from './useAutosave.js'

const LEFT_TABS = ['description', 'hints', 'solution', 'notes']
const title = (t) => t[0].toUpperCase() + t.slice(1)

export default function JavaWorkspace({ problem }) {
  const entry = useEntry(problem.id)
  const [code, setCode] = useState(typeof entry.code === 'string' ? entry.code : problem.starterCode)
  const [leftTab, setLeftTab] = useState('description')
  const [ioTab, setIoTab] = useState('test')
  const [hintsShown, setHintsShown] = useState(0)
  const [busy, setBusy] = useState(null) // 'run' | 'submit' | null
  const [runResult, setRunResult] = useState(null)
  const [testResults, setTestResults] = useState(null)

  useAutosave(code, (value) => updateEntry(problem.id, { code: value, status: workedStatus(problem.id) }))

  const testCases = [problem.sample, ...problem.tests]

  async function run() {
    setBusy('run')
    setIoTab('output')
    setRunResult(await runProgram(code, problem.sample.run))
    setBusy(null)
  }

  async function submit() {
    setBusy('submit')
    setIoTab('tests')
    const results = []
    for (const t of testCases) {
      const r = await runProgram(code, t.run)
      results.push({ ...t, passed: r.ok && sameOutput(r.output, t.expected), output: r.output, error: r.ok ? null : r.error })
    }
    const allPassed = results.every((r) => r.passed)
    setTestResults({ results, allPassed })
    if (allPassed) updateEntry(problem.id, { status: 'solved', code }, { graded: true })
    else scheduleReview(problem.id)
    setBusy(null)
  }

  function reset() {
    setCode(problem.starterCode)
    setRunResult(null)
    setTestResults(null)
  }

  return (
    <div className="workspace">
      <section className="panel left-panel">
        <div className="panel-tabs">
          {LEFT_TABS.map((t) => (
            <button key={t} className={`panel-tab ${leftTab === t ? 'active' : ''}`} onClick={() => setLeftTab(t)}>
              {title(t)}
            </button>
          ))}
        </div>
        <div className="panel-body">
          {leftTab === 'description' && (
            <>
              <Markdown>{problem.description}</Markdown>
              <div className="io-block">
                <div className="io-label">Sample test</div>
                <CodeBlock>{problem.sample.run}</CodeBlock>
              </div>
              <div className="io-block">
                <div className="io-label">Expected output</div>
                <CodeBlock>{problem.sample.expected}</CodeBlock>
              </div>
              <p className="muted small">
                Submit also runs {problem.tests.length} more test{problem.tests.length > 1 ? 's' : ''}. The code runs here in your browser, on a runner for the common parts of Java: no streams, threads or interfaces of your own.
              </p>
            </>
          )}

          {leftTab === 'hints' && (
            <div className="stack">
              {problem.hints.slice(0, hintsShown).map((h, i) => (
                <div key={i} className="hint">
                  <span className="hint-num">Hint {i + 1}</span>
                  <Markdown>{h}</Markdown>
                </div>
              ))}
              {hintsShown < problem.hints.length ? (
                <button className="btn" onClick={() => setHintsShown((n) => n + 1)}>
                  Show hint {hintsShown + 1}
                </button>
              ) : (
                <p className="muted small">No more hints.</p>
              )}
            </div>
          )}

          {leftTab === 'solution' &&
            (entry.revealed ? (
              <div className="stack">
                <CodeBlock>{problem.solution}</CodeBlock>
                <Markdown>{problem.explanation}</Markdown>
                <FollowUps items={problem.followUps} />
              </div>
            ) : (
              <div className="reveal-gate">
                <p className="muted">Try it yourself first. Revealing the solution is recorded on this problem.</p>
                <button className="btn" onClick={() => updateEntry(problem.id, { revealed: true })}>
                  Reveal solution
                </button>
              </div>
            ))}

          {leftTab === 'notes' && <NotesBox problemId={problem.id} />}
        </div>
      </section>

      <section className="panel right-panel">
        <div className="editor-toolbar">
          <span className="mono small muted">Java</span>
          <div className="toolbar-actions">
            <button className="btn btn-ghost" onClick={reset} disabled={!!busy}>
              Reset
            </button>
            <button className="btn" onClick={run} disabled={!!busy} title="Run (Ctrl+Enter)">
              {busy === 'run' ? 'Running…' : '▶ Run'}
            </button>
            <button className="btn btn-primary" onClick={submit} disabled={!!busy}>
              {busy === 'submit' ? 'Grading…' : 'Submit'}
            </button>
          </div>
        </div>

        <div className="editor-wrap">
          <CodeEditor value={code} language="java" onChange={setCode} onRun={() => !busy && run()} />
        </div>

        <div className="io-panel">
          <div className="panel-tabs">
            {['test', 'output', 'tests'].map((t) => (
              <button key={t} className={`panel-tab ${ioTab === t ? 'active' : ''}`} onClick={() => setIoTab(t)}>
                {title(t)}
              </button>
            ))}
          </div>
          <div className="io-body">
            {ioTab === 'test' && <CodeEditor value={problem.sample.run} language="java" readOnly />}
            {ioTab === 'output' && <Output result={runResult} busy={busy === 'run'} expected={problem.sample.expected} />}
            {ioTab === 'tests' && <Tests data={testResults} busy={busy === 'submit'} />}
          </div>
        </div>
      </section>
    </div>
  )
}

function Output({ result, busy, expected }) {
  if (busy) return <RunningMessage />
  if (!result) return <div className="io-message muted">Click Run to execute your code with the sample test. System.out.println shows here.</div>
  if (!result.ok) return <CodeBlock className="io-message error">{`${result.output}${result.error}`}</CodeBlock>
  const matches = sameOutput(result.output, expected)
  return (
    <div className="tests-view">
      <div className={`match-banner ${matches ? 'pass' : 'fail'}`}>{matches ? '✓ Output matches the expected output' : '✗ Output differs from the expected output'}</div>
      <CodeBlock>{result.output || '(nothing printed)'}</CodeBlock>
    </div>
  )
}

function Tests({ data, busy }) {
  if (busy) return <RunningMessage>Running the tests…</RunningMessage>
  if (!data) return <div className="io-message muted">Submit runs the sample plus every other test.</div>
  return (
    <div className="tests-view">
      <div className={`match-banner ${data.allPassed ? 'pass' : 'fail'}`}>
        {data.results.filter((r) => r.passed).length} / {data.results.length} tests passed
        {data.allPassed && ' — solved!'}
      </div>
      <ul className="test-list">
        {data.results.map((r) => (
          <li key={r.name} className={r.passed ? 'pass' : 'fail'}>
            <span>{r.passed ? '✓' : '✗'}</span> {r.name}
            {r.error && <pre className="test-error">{r.error}</pre>}
            {!r.passed && (
              <details className="test-detail">
                <summary>Show why it failed</summary>
                <div className="io-label">Test</div>
                <CodeBlock>{r.run}</CodeBlock>
                <div className="io-label">Expected output</div>
                <CodeBlock>{r.expected}</CodeBlock>
                <div className="io-label">Your output</div>
                <CodeBlock>{r.output || '(nothing printed)'}</CodeBlock>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
