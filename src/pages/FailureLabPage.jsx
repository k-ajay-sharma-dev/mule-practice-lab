import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { GROUPS, RESULT_KEYS, SOURCES, TARGETS, failuresFor, nodeLabel } from '../failure-lab/failures.js'
import './failure-lab.css'

// Failure Lab: one common integration pipeline. Pick a source, a target and something to break, then watch the
// steps play on the diagram, with the fix in place or without it. Nothing is saved.
const STEP_MS = 1400
const MAIN = ['source', 'pick', 'queue', 'process', 'target']
const SOURCE_NAMES = { sftp: 'SFTP', ftp: 'FTP', blob: 'Azure Blob', share: 'Azure File Share' }
const TARGET_NAMES = { db: 'Database (Oracle, SQL Server)', api: 'REST API' }
const num = (n) => Number(n).toLocaleString('en-US')

export default function FailureLabPage() {
  const [params, setParams] = useSearchParams()
  const source = SOURCES[params.get('src')] ? params.get('src') : 'sftp'
  const target = TARGETS[params.get('to')] ? params.get('to') : 'db'
  const list = useMemo(() => failuresFor(source, target), [source, target])
  const f = list.find((x) => x.id === params.get('f')) ?? list[0]
  const [mode, setMode] = useState(null) // null, 'fix' or 'without'
  const [shown, setShown] = useState(0)
  const [answer, setAnswer] = useState(false)

  const set = (k, v) => {
    const next = new URLSearchParams(params)
    next.set(k, v)
    setParams(next, { replace: true })
  }
  useEffect(() => {
    setMode(null)
    setShown(0)
    setAnswer(false)
  }, [f.id, source, target])

  const steps = mode === 'without' ? f.without : mode === 'fix' ? [...f.fix, ...f.recover] : []
  const done = mode && shown >= steps.length
  useEffect(() => {
    if (!mode || shown >= steps.length) return
    const t = setTimeout(() => setShown((n) => n + 1), shown === 0 ? 300 : STEP_MS)
    return () => clearTimeout(t)
  }, [mode, shown, steps.length])

  const play = (m) => {
    setMode(m)
    setShown(0)
  }
  const visible = steps.slice(0, shown)
  // each box shows the tone of the last step that touched it; the box of the step being read is highlighted
  const tone = {}
  for (const st of visible) tone[st.node] = st.tone
  const current = !done && visible.at(-1)?.node

  return (
    <div className="fl-page">
      <p className="eyebrow">// failure lab</p>
      <h1>Failure Lab</h1>
      <p className="muted fl-intro">
        A common integration: a file arrives on a server, <b>Mule app 1</b> checks it and puts the records on an <b>ActiveMQ</b> queue, and <b>Mule app 2</b> delivers them. Pick what breaks, then play it with the fix in place, or without it to see why the fix matters.
      </p>

      <div className="fl-setup">
        <label>
          Files come from
          <select className="input" value={source} onChange={(e) => set('src', e.target.value)}>
            {Object.keys(SOURCES).map((k) => (
              <option key={k} value={k}>
                {SOURCE_NAMES[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Data goes to
          <select className="input" value={target} onChange={(e) => set('to', e.target.value)}>
            {Object.keys(TARGETS).map((k) => (
              <option key={k} value={k}>
                {TARGET_NAMES[k]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <Pipeline source={source} target={target} tone={tone} current={current} breaks={mode ? null : f.at} />

      <div className="fl-body">
        <label className="fl-pick">
          What breaks
          <select className="input" value={f.id} onChange={(e) => set('f', e.target.value)}>
            <option value="normal">Nothing breaks</option>
            {GROUPS.map(([g, label]) => (
              <optgroup key={g} label={label}>
                {list
                  .filter((x) => x.at === g)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.title}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <nav className="fl-menu" aria-label="What breaks">
          <span className="fl-label">What breaks</span>
          <button type="button" className={f.id === 'normal' ? 'on' : ''} onClick={() => set('f', 'normal')}>
            Nothing breaks
          </button>
          {GROUPS.map(([g, label]) => (
            <div key={g}>
              <b>{label}</b>
              {list
                .filter((x) => x.at === g)
                .map((x) => (
                  <button key={x.id} type="button" className={x.id === f.id ? 'on' : ''} onClick={() => set('f', x.id)}>
                    {x.title}
                  </button>
                ))}
            </div>
          ))}
        </nav>

        <section className="fl-story">
          <div className="fl-story-head">
            <h2>{f.title}</h2>
            <span className="fl-pattern" title="The pattern that handles it">
              {f.pattern}
            </span>
          </div>
          <p className="fl-breaks">{f.breaks}</p>
          <div className="fl-play">
            <button type="button" className={`btn btn-sm ${mode === 'fix' ? 'btn-primary' : ''}`} onClick={() => play('fix')}>
              ▶ {f.id === 'normal' ? 'Play' : 'Play with the fix'}
            </button>
            {f.without && (
              <button type="button" className={`btn btn-sm fl-without${mode === 'without' ? ' on' : ''}`} onClick={() => play('without')}>
                ▶ Play without the fix
              </button>
            )}
            {mode && !done && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShown(steps.length)}>
                Show all steps
              </button>
            )}
          </div>

          {!mode && <p className="muted small">Press play. Each step lights up its box on the diagram above.</p>}
          {mode && (
            <ol className="fl-steps">
              {visible.map((st, i) => (
                <li key={`${mode}-${i}`} className={st.tone}>
                  {mode === 'fix' && i === f.fix.length && <span className="fl-then">Then it recovers</span>}
                  <span className="fl-n">{i + 1}</span>
                  <span className="fl-node">{nodeLabel(st.node, source, target)[0]}</span>
                  <span className="fl-text">{st.text}</span>
                </li>
              ))}
            </ol>
          )}
          {done && <Result r={f.result[mode]} mode={mode} />}

          <div className="fl-interview">
            <span className="fl-label">In the interview</span>
            <p className="fl-q">“{f.ask}”</p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAnswer((v) => !v)}>
              {answer ? 'Hide the answer' : 'Show a good answer'}
            </button>
            {answer && <p className="fl-answer">{f.answer}</p>}
          </div>
        </section>
      </div>
    </div>
  )
}

function Pipeline({ source, target, tone, current, breaks }) {
  const box = (id) => {
    const [name, what] = nodeLabel(id, source, target)
    return (
      <div key={id} className={`fl-box fl-b-${id} ${tone[id] ?? ''}${current === id ? ' now' : ''}${breaks === id ? ' breaks' : ''}`}>
        <b>{name}</b>
        <span>{what}</span>
        {breaks === id && <em>breaks here</em>}
      </div>
    )
  }
  return (
    <div className="fl-pipeline" aria-label="The pipeline">
      <div className="fl-row">{MAIN.map(box)}</div>
      <div className="fl-row fl-side">
        <div />
        {box('alert')}
        {box('dlq')}
      </div>
    </div>
  )
}

function Result({ r, mode }) {
  const bad = ['lost', 'dup', 'waiting']
  return (
    <div className={`fl-result ${mode}`}>
      <span className="fl-label">{mode === 'fix' ? 'Result with the fix' : 'Result without the fix'}</span>
      <div>
        {RESULT_KEYS.filter(([k]) => k === 'received' || k === 'delivered' || r[k] > 0).map(([k, label]) => (
          <div key={k} className={bad.includes(k) ? 'bad' : k === 'delivered' && r.delivered === r.received ? 'good' : ''}>
            <b className="mono">{num(r[k])}</b>
            <span>{label}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
