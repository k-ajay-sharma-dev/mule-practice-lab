import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { NAME, SCENARIOS, SOURCES, SYSTEMS, SETTING_NAME, apply, actionLabel, newState, num, time } from '../adapter/failure-sim.js'
import './failure-lab.css'

// Adapter Failure Lab: pick a failure, watch each app react, then watch the recovery. Nothing is saved.
const STEP_MS = 900
const GROUPS = [
  ['in', 'Inbound: platform to Brightmart'],
  ['out', 'Outbound: Brightmart to platform'],
  ['api', 'Files to a target API'],
]
const SETTINGS = [
  ['dupCheck', [['all', 'any earlier job'], ['completed', 'completed jobs only']]],
  ['write', [['merge', 'MERGE'], ['insert', 'INSERT']]],
  ['read', [['stream', 'streamed'], ['memory', 'whole file in memory']]],
  ['lock', [['on', 'on'], ['off', 'off']]],
  ['guard', [['on', 'on'], ['off', 'off']]],
  ['stable', [['on', 'on'], ['off', 'off']]],
  ['idem', [['on', 'on'], ['off', 'off']]],
]
const TABS = ['Job Log', 'Run Log', 'Rejects', 'Queues', 'Source folders', 'Azure Blob', 'Outbound rows', 'Sent']
const FIRST_TAB = { in: 'Job Log', out: 'Outbound rows', api: 'Queues' }

// Start over keeps the settings the learner changed, so a scenario can be replayed with MERGE or without the lock
const start = (sc, settings) => sc.setup.reduce(apply, newState(settings ?? sc.settings))

export default function FailureLabPage() {
  const [params, setParams] = useSearchParams()
  const sc = SCENARIOS.find((x) => x.id === params.get('s')) ?? SCENARIOS[0]
  const [sim, setSim] = useState(() => start(sc))
  const [phase, setPhase] = useState('ready') // ready, failing, failed, recovering, done
  const [pending, setPending] = useState([])
  const [played, setPlayed] = useState(0)
  const [showAnswer, setShowAnswer] = useState(false)
  const [tab, setTab] = useState('Job Log')
  const [source, setSource] = useState('sftp')
  const feed = useRef(null)

  const reset = (next = sc, settings) => {
    setSim(start(next, settings))
    setPhase('ready')
    setPending([])
    setPlayed(0)
    setShowAnswer(false)
    setTab(FIRST_TAB[next.flow])
  }
  const pick = (next) => {
    setParams({ s: next.id }, { replace: true })
    reset(next)
  }
  useEffect(() => {
    reset(sc)
    // a new scenario in the URL starts fresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sc.id])

  // play the queued actions one by one, so each step can be read
  useEffect(() => {
    if (!pending.length) {
      if (phase === 'failing') setPhase('failed')
      if (phase === 'recovering') setPhase('done')
      return
    }
    const t = setTimeout(() => {
      setSim((s) => apply(s, pending[0]))
      setPlayed((n) => n + 1)
      setPending((p) => p.slice(1))
    }, STEP_MS)
    return () => clearTimeout(t)
  }, [pending, phase])

  useEffect(() => {
    const el = feed.current
    if (el) el.scrollTop = el.scrollHeight
  }, [sim.events.length])

  const busy = pending.length > 0
  const act = (a) => !busy && setSim((s) => apply(s, a))
  const playFailure = () => {
    setPhase('failing')
    setPlayed(0)
    setPending(sc.script)
  }
  const playRecovery = () => {
    setPhase('recovering')
    setPlayed(sc.script.length)
    setPending(sc.recover)
  }
  const chips = [...sc.script, ...sc.recover]

  return (
    <div className="fl-page">
      <p className="eyebrow">// adapter failure lab</p>
      <h1>Adapter Failure Lab</h1>
      <p className="muted">
        Brightmart runs its merchandising system on Oracle. A planning platform sends it files and gets files back. Mule apps sit in the middle: inbound, outbound and a restart app, with a Job Log and a Run Log in Oracle. Pick a failure, watch what each app does, then watch the recovery.
      </p>

      <div className="fl-layout">
        <nav className="fl-list" aria-label="Scenarios">
          {GROUPS.map(([flow, label]) => (
            <div key={flow}>
              <b>{label}</b>
              {SCENARIOS.filter((x) => x.flow === flow).map((x) => (
                <button key={x.id} type="button" className={x.id === sc.id ? 'on' : ''} onClick={() => pick(x)}>
                  {x.title}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <label className="fl-pick">
          Scenario
          <select className="input" value={sc.id} onChange={(e) => pick(SCENARIOS.find((x) => x.id === e.target.value))}>
            {GROUPS.map(([flow, label]) => (
              <optgroup key={flow} label={label}>
                {SCENARIOS.filter((x) => x.flow === flow).map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        <div className="fl-main">
          <section className="fl-card fl-question">
            <span className="fl-label">The interviewer asks</span>
            <p className="fl-q">{sc.question}</p>
            <div className="fl-script">
              {chips.map((a, i) => (
                <span key={i} className={`fl-chip${i < played ? ' done' : ''}${i === played && busy ? ' now' : ''}${i >= sc.script.length ? ' rec' : ''}`}>
                  {i === sc.script.length && <em>Recovery</em>}
                  {actionLabel(a)}
                </span>
              ))}
            </div>
            <div className="fl-buttons">
              <button type="button" className="btn btn-primary btn-sm" disabled={busy || phase !== 'ready'} onClick={playFailure}>
                Play the failure
              </button>
              {sc.recover.length > 0 && (
                <button type="button" className="btn btn-sm" disabled={busy || phase !== 'failed'} onClick={playRecovery}>
                  Play the recovery
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => reset(sc, sim.settings)}>
                Start over
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowAnswer((v) => !v)}>
                {showAnswer ? 'Hide the answer' : 'Show the answer'}
              </button>
            </div>
            {showAnswer && (
              <div className="fl-answer">
                <span className="fl-label">What to say</span>
                <p>{sc.answer}</p>
              </div>
            )}
          </section>

          <section className="fl-card">
            <div className="fl-head">
              <span className="fl-label">Systems</span>
              <span className="fl-clock mono">{time(sim.clock)}</span>
            </div>
            <div className="fl-systems">
              {SYSTEMS.map(([key, name, what]) => (
                <button key={key} type="button" title={`${what}. Click to ${sim.up[key] ? 'take it down' : 'bring it back'}.`} className={`fl-sys ${sim.up[key] ? 'up' : 'down'}`} disabled={busy} onClick={() => act({ type: 'up', sys: key, value: !sim.up[key] })}>
                  <i aria-hidden="true" />
                  <b>{name}</b>
                  <span>{sim.up[key] ? 'Up' : 'Down'}</span>
                </button>
              ))}
            </div>
            <div className="fl-buttons">
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act({ type: 'notice', records: 10000 })}>
                Send a file
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act({ type: 'inbound' })}>
                Run inbound
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act({ type: 'redeliver' })}>
                Deliver again
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act(sim.rows.length ? { type: 'outbound' } : { type: 'seed', n: 450 })}>
                {sim.rows.length ? 'Trigger outbound' : 'Add item changes'}
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act({ type: 'restart' })}>
                Run restart
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act({ type: 'advance', sec: 3 * 3600 })}>
                Wait 3 hours
              </button>
            </div>
            <div className="fl-buttons fl-files">
              <span className="small muted">Files to API:</span>
              <select className="input" aria-label="Source" value={source} disabled={busy} onChange={(e) => setSource(e.target.value)}>
                {SOURCES.map((k) => (
                  <option key={k} value={k}>
                    {NAME[k]}
                  </option>
                ))}
              </select>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act({ type: 'drop', source, records: 1000 })}>
                Drop a file
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act({ type: 'poll', source })}>
                Poll
              </button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => act({ type: 'consume' })}>
                Post to API
              </button>
              <button type="button" className="btn btn-sm" disabled={busy || !sim.apiDlq.length} onClick={() => act({ type: 'replay' })}>
                Replay dead letters
              </button>
            </div>
            <div className="fl-settings">
              {SETTINGS.map(([key, opts]) => (
                <label key={key}>
                  {SETTING_NAME[key]}
                  <select className="input" value={sim.settings[key]} disabled={busy} onChange={(e) => act({ type: 'set', key, value: e.target.value })}>
                    {opts.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </section>

          <Totals sim={sim} flow={sc.flow} />

          <section className="fl-card">
            <span className="fl-label">What happens</span>
            <ol className="fl-feed" ref={feed} tabIndex={0} aria-live="polite">
              {sim.events.length === 0 && <li className="muted">Press Play the failure.</li>}
              {sim.events.map((e) => (
                <li key={e.id} className={e.tone}>
                  <span className="mono">{time(e.t)}</span>
                  <b>{e.who}</b>
                  <span>{e.text}</span>
                </li>
              ))}
            </ol>
          </section>

          <section className="fl-card">
            <div className="fl-tabs" role="tablist">
              {TABS.map((t) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
                  {t}
                </button>
              ))}
            </div>
            <Data tab={tab} sim={sim} />
          </section>
        </div>
      </div>
    </div>
  )
}

// the counters that matter for the flow being played
const FOR = { in: [0, 1, 2, 3, 4, 5, 7], out: [6, 7, 8], api: [9, 10, 11, 7] }
function Totals({ sim, flow }) {
  const items = [
    ['Rows in staging', sim.staging],
    ['Duplicate rows', sim.dupRows, sim.dupRows > 0],
    ['Rejected records', sim.rejects.reduce((n, r) => n + r.count, 0)],
    ['Dead letter queue', sim.dlq.length, sim.dlq.length > 0],
    ['Duplicate queue', sim.dupq.length],
    ['Acks sent', sim.acks.length],
    ['Outbound notices', sim.published.length],
    ['Alert emails', sim.emails.length, sim.emails.length > 0],
    ['Sent twice', sim.dupSent, sim.dupSent > 0],
    ['Orders at target API', sim.apiGot],
    ['Saved twice by API', sim.apiDup, sim.apiDup > 0],
    ['API dead letters', sim.apiDlq.length, sim.apiDlq.length > 0],
  ].filter((x, i) => FOR[flow].includes(i))
  return (
    <div className="fl-totals">
      {items.map(([label, n, warn]) => (
        <div key={label} className={warn ? 'warn' : ''}>
          <b className="mono">{num(n)}</b>
          <span>{label}</span>
        </div>
      ))}
    </div>
  )
}

function Table({ heads, rows, empty }) {
  if (!rows.length) return <p className="muted small fl-empty">{empty}</p>
  return (
    <div className="fl-table">
      <table>
        <thead>
          <tr>
            {heads.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const Status = ({ v }) => <span className={`fl-status s-${v.replace(/\s/g, '-').toLowerCase()}`}>{v}</span>

function Data({ tab, sim }) {
  const outRows = useMemo(() => {
    const groups = {}
    for (const r of sim.rows) {
      const k = `${r.lock ?? 'no lock'}|${r.sent >= r.ver ? 'sent' : r.sent ? 'changed since sent' : 'waiting'}|${r.ver}`
      groups[k] = (groups[k] ?? 0) + 1
    }
    return Object.entries(groups).map(([k, n]) => {
      const [lock, state, ver] = k.split('|')
      return [num(n), lock, state, ver]
    })
  }, [sim.rows])
  switch (tab) {
    case 'Job Log':
      return (
        <Table
          heads={['Job', 'Flow', 'Notice', 'Status', 'Step', 'Loaded', 'Rejected', 'Last update', 'Restarts', 'Reason']}
          rows={sim.jobs.map((j) => [j.id, j.flow === 'in' ? 'Inbound' : 'Outbound', j.ref ?? '', <Status key="s" v={j.status} />, j.step, j.flow === 'in' ? num(j.loaded ?? 0) : num(j.rows?.length ?? 0), j.flow === 'in' ? num(j.rejected ?? 0) : '', time(j.updated), j.restarts, j.reason])}
          empty="No jobs yet."
        />
      )
    case 'Run Log':
      return <Table heads={['Time', 'Job', 'Step', 'Status', 'Note']} rows={sim.runs.slice(-60).map((r) => [time(r.t), r.job, r.step, r.status, r.note])} empty="No steps recorded yet." />
    case 'Rejects':
      return <Table heads={['Job', 'Notice', 'Split', 'Records', 'Reason']} rows={sim.rejects.map((r) => [r.job, r.ref, r.split, num(r.count), r.reason])} empty="No rejected records." />
    case 'Queues':
      return (
        <Table
          heads={['Queue', 'Notice', 'Detail']}
          rows={[
            ...sim.outbox.map((m) => ["Sender's outbox", m.ref, 'waiting for the broker']),
            ...sim.queue.map((m) => ['Inbound queue', m.ref, `${num(m.count)} records${m.malformed ? ', malformed' : ''}`]),
            ...sim.dlq.map((m) => ['Dead letter queue', m.ref, m.reason]),
            ...sim.dupq.map((m) => ['Duplicate queue', m.ref, 'already in the Job Log']),
            ...sim.apiQ.map((m) => ['Orders to API', m.id, `${m.records} orders${m.tries ? `, delivery attempt ${m.tries + 1}` : ''}`]),
            ...sim.apiDlq.map((m) => ['API dead letter queue', m.id, m.reason]),
          ]}
          empty="All queues are empty."
        />
      )
    case 'Source folders':
      return (
        <Table
          heads={['Server', 'File', 'Orders', 'State']}
          rows={[...SOURCES.flatMap((k) => sim.src[k].map((f) => [NAME[k], f.name, num(f.writing ? f.written : f.records), f.writing ? 'still being written' : 'waiting in the folder'])), ...sim.archived.map((a) => [NAME[a.source], `archive/${a.name}`, '', 'archived'])]}
          empty="No files on SFTP, FTP, Blob or the File Share."
        />
      )
    case 'Azure Blob':
      return <Table heads={['File', 'Kind', 'Records', 'State']} rows={Object.entries(sim.files).map(([name, f]) => [name, f.kind, num(f.records), f.kind === 'in' ? (f.committed ? 'committed' : 'not committed') : f.job ?? ''])} empty="No files." />
    case 'Outbound rows':
      return <Table heads={['Rows', 'Processing lock', 'State', 'Version']} rows={outRows} empty="No outbound rows. Pick an outbound scenario." />
    case 'Sent':
      return (
        <Table
          heads={['Time', 'What', 'Detail']}
          rows={[...sim.acks.map((a) => [a.t, a.ok ? 'Acknowledgement' : 'Error acknowledgement', `${a.ref}: ${a.text}`]), ...sim.published.map((p) => [p.t, 'Outbound notice', `${p.job}: ${p.file}`]), ...sim.emails.map((m) => [m.t, 'Alert email', m.text])]
            .sort((a, b) => a[0] - b[0])
            .map(([t, ...r]) => [time(t), ...r])}
          empty="Nothing sent yet."
        />
      )
  }
  return null
}
