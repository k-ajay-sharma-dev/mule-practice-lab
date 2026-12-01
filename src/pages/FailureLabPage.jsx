import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { GROUPS, RESULT_KEYS, SOURCES, TARGETS, failuresFor, nodeLabel } from '../failure-lab/failures.js'
import './failure-lab.css'

// Failure Lab: one common integration pipeline. Pick a source, a target and something to break, then step through
// what happens on the diagram, with the fix in place or without it. You go at your own pace: Next and Back, or
// auto play at a speed you choose. Nothing is saved.
const MAIN = ['source', 'pick', 'queue', 'process', 'target']
const SOURCE_NAMES = { sftp: 'SFTP', ftp: 'FTP', blob: 'Azure Blob', share: 'Azure File Share' }
const TARGET_NAMES = { db: 'Database (Oracle, SQL Server)', api: 'REST API' }
const SPEEDS = [
  ['slow', 'Slow', 5000],
  ['normal', 'Normal', 3000],
  ['fast', 'Fast', 1500],
]
const TONE_WORD = { ok: 'Works', warn: 'Careful', bad: 'Fails', info: 'Note' }
const num = (n) => Number(n).toLocaleString('en-US')

export default function FailureLabPage() {
  const [params, setParams] = useSearchParams()
  const source = SOURCES[params.get('src')] ? params.get('src') : 'sftp'
  const target = TARGETS[params.get('to')] ? params.get('to') : 'db'
  const list = useMemo(() => failuresFor(source, target), [source, target])
  const f = list.find((x) => x.id === params.get('f')) ?? list[0]
  const [mode, setMode] = useState('fix')
  const [at, setAt] = useState(0) // how many steps are shown
  const [auto, setAuto] = useState(false)
  const [speed, setSpeed] = useState('normal')
  const [answer, setAnswer] = useState(false)

  const set = (k, v) => {
    const next = new URLSearchParams(params)
    next.set(k, v)
    setParams(next, { replace: true })
  }
  const steps = mode === 'without' && f.without ? f.without : [...f.fix, ...f.recover]
  const total = steps.length
  const done = at >= total

  const restart = (m = mode) => {
    setMode(m)
    setAt(0)
    setAuto(false)
  }
  useEffect(() => {
    restart('fix')
    setAnswer(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.id, source, target])

  // auto play: one step every few seconds, and it stops by itself at the end
  useEffect(() => {
    if (!auto) return
    if (at >= total) {
      setAuto(false)
      return
    }
    const ms = SPEEDS.find(([k]) => k === speed)[2]
    const t = setTimeout(() => setAt((n) => n + 1), at === 0 ? 400 : ms)
    return () => clearTimeout(t)
  }, [auto, at, total, speed])

  const next = () => setAt((n) => Math.min(total, n + 1))
  const back = () => {
    setAuto(false)
    setAt((n) => Math.max(0, n - 1))
  }
  const jump = (n) => {
    setAuto(false)
    setAt(n)
  }
  // the arrow keys step forward and back, unless you are typing in a field
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest?.('input, select, textarea')) return
      if (e.key === 'ArrowRight') setAt((n) => Math.min(total, n + 1))
      else if (e.key === 'ArrowLeft') {
        setAuto(false)
        setAt((n) => Math.max(0, n - 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [total])

  const shown = steps.slice(0, at)
  const current = shown.at(-1)
  // each box shows the colour of the last step that touched it so far
  const tone = {}
  for (const st of shown) tone[st.node] = st.tone

  return (
    <div className="fl-page">
      <p className="eyebrow">// failure lab</p>
      <h1>Failure Lab</h1>
      <p className="muted fl-intro">
        A common integration: a file arrives on a server, <b>Mule app 1</b> checks it and puts the records on an <b>ActiveMQ</b> queue, and <b>Mule app 2</b> delivers them. Pick what breaks and step through what happens, at your own pace.
      </p>

      <div className="fl-layout">
        <aside className="fl-aside">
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
          </div>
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
        </aside>

        <section className="fl-main">
          <header className="fl-head">
            <div>
              <h2>{f.title}</h2>
              <p>{f.breaks}</p>
            </div>
            <span className="fl-pattern" title="The pattern that handles it">
              {f.pattern}
            </span>
          </header>

          {f.without && (
            <div className="fl-modes" role="tablist" aria-label="Play">
              <button type="button" role="tab" aria-selected={mode === 'fix'} className={mode === 'fix' ? 'on fix' : ''} onClick={() => restart('fix')}>
                ✓ With the fix
              </button>
              <button type="button" role="tab" aria-selected={mode === 'without'} className={mode === 'without' ? 'on without' : ''} onClick={() => restart('without')}>
                ✕ Without the fix
              </button>
            </div>
          )}

          <Pipeline source={source} target={target} tone={tone} current={current?.node} breaks={at === 0 ? f.at : null} />

          <div className="fl-control">
          <div className={`fl-now ${current?.tone ?? 'idle'}`} aria-live="polite">
            {current ? (
              <>
                <div className="fl-now-top">
                  <span className="fl-now-step">
                    Step {at} of {total}
                  </span>
                  <span className="fl-now-node">{nodeLabel(current.node, source, target)[0]}</span>
                  <span className="fl-now-tone">{TONE_WORD[current.tone]}</span>
                  {mode === 'fix' && at > f.fix.length && <span className="fl-now-rec">Recovery</span>}
                </div>
                <p>{current.text}</p>
              </>
            ) : (
              <p className="fl-now-hint">
                {mode === 'without' ? 'Without the fix: see what goes wrong.' : f.id === 'normal' ? 'A normal run, with nothing broken.' : 'With the fix in place.'} Press <b>Next</b> for the first step, or <b>Auto play</b>.
              </p>
            )}
          </div>

          <div className="fl-player">
            <button type="button" className="btn btn-sm" disabled={at === 0} onClick={back} title="Previous step (left arrow)">
              ◀ Back
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={done} onClick={next} title="Next step (right arrow)">
              Next ▶
            </button>
            <button type="button" className="btn btn-sm" disabled={done} onClick={() => setAuto((v) => !v)}>
              {auto ? '⏸ Pause' : '⏵ Auto play'}
            </button>
            <label className="fl-speed">
              Speed
              <select className="input" value={speed} onChange={(e) => setSpeed(e.target.value)}>
                {SPEEDS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="btn btn-ghost btn-sm" disabled={at === 0} onClick={() => restart()}>
              ↺ Start again
            </button>
            <div className="fl-dots">
              {steps.map((st, i) => (
                <button key={i} type="button" aria-label={`Go to step ${i + 1}`} className={`${i < at ? st.tone : ''}${i === at - 1 ? ' cur' : ''}`} onClick={() => jump(i + 1)} />
              ))}
            </div>
          </div>
          </div>
          <p className="small muted fl-keys">The right and left arrow keys also step forward and back. Click a dot to jump to a step.</p>

          {at > 0 && (
            <ol className="fl-steps">
              {shown.map((st, i) => (
                <li key={`${mode}-${i}`} className={`${st.tone}${i === at - 1 ? ' cur' : ''}`}>
                  {mode === 'fix' && i === f.fix.length && <span className="fl-then">Then it recovers</span>}
                  <button type="button" className="fl-n" onClick={() => jump(i + 1)} aria-label={`Go to step ${i + 1}`}>
                    {i + 1}
                  </button>
                  <span className="fl-node">{nodeLabel(st.node, source, target)[0]}</span>
                  <span className="fl-text">{st.text}</span>
                </li>
              ))}
            </ol>
          )}
          {done && <Result r={f.result[mode === 'without' && f.without ? 'without' : 'fix']} mode={mode} />}

          <section className="fl-interview">
            <span className="fl-label">In the interview</span>
            <p className="fl-q">“{f.ask}”</p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAnswer((v) => !v)}>
              {answer ? 'Hide the answer' : 'Show a good answer'}
            </button>
            {answer && <p className="fl-answer">{f.answer}</p>}
          </section>
        </section>
      </div>
    </div>
  )
}

const ICON = {
  source: <path d="M4 5h16v5H4zM4 14h16v5H4zM7 7.5h.01M7 16.5h.01" />,
  pick: <path d="M12 3l7 4v10l-7 4-7-4V7zM12 12l7-4M12 12v9M12 12L5 8" />,
  queue: <path d="M3 7h4v10H3zM10 7h4v10h-4zM17 7h4v10h-4z" />,
  process: <path d="M12 3l7 4v10l-7 4-7-4V7zM12 12l7-4M12 12v9M12 12L5 8" />,
  target: <path d="M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3v12c0 1.7-3.1 3-7 3s-7-1.3-7-3zM5 6c0 1.7 3.1 3 7 3s7-1.3 7-3M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" />,
  api: <path d="M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14" />,
  alert: <path d="M3 6h18v12H3zM3 6l9 7 9-7" />,
  dlq: <path d="M4 4h16v4H4zM6 8v12h12V8M10 12h4" />,
}

function Pipeline({ source, target, tone, current, breaks }) {
  const box = (id) => {
    const [name, what] = nodeLabel(id, source, target)
    return (
      <div key={id} className={`fl-box fl-b-${id} ${tone[id] ?? ''}${current === id ? ' now' : ''}${breaks === id ? ' breaks' : ''}`}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {id === 'target' && target === 'api' ? ICON.api : ICON[id]}
        </svg>
        <b>{name}</b>
        <span>{what}</span>
        {breaks === id && <em>breaks here</em>}
      </div>
    )
  }
  return (
    <div className="fl-pipeline" aria-label="The pipeline">
      <div className="fl-row">{MAIN.map(box)}</div>
      <div className="fl-row fl-under">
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
      <span className="fl-label">{mode === 'without' ? 'End result without the fix' : 'End result'}</span>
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
