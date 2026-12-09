import { useEffect, useState } from 'react'
import './landscape.css'
import { appNamed, mark } from '../../lab/platform.js'
import { allApps, BACKEND_SYSTEM, CHANNELS, channelsOf, downstreamApps, downstreamSystems, INTEGRATIONS, layerOf, systemsOfApp, SYSTEMS, upstreamApps, callersOf } from '../../lab/landscape-model.js'
import { markDepends, markOpened, runScenario, SCENARIOS, scenariosUsing } from '../../lab/landscape-run.js'
import { Btn, Input, Note, Tabs } from './parts.jsx'
import { StepCard } from './LandscapeTrace.jsx'
import Lineage from './LandscapeLineage.jsx'

const BACKENDS_OF = (id) => Object.entries(BACKEND_SYSTEM).filter(([, v]) => v === id).map(([k]) => k)

function useStatus(state) {
  const env = state.env
  const appState = (name) => appNamed(state, name, env)?.status ?? 'Not deployed'
  const systemDown = (id) => BACKENDS_OF(id).some((b) => state.backends?.[b]?.up === false)
  return { appState, systemDown }
}

function Node({ id, label, sub, kind, status, picked, hit, fail, onPick }) {
  const cls = ['ls-node', `ls-k-${kind}`, status === 'down' && 'ls-down', picked && 'ls-picked', hit && 'ls-hit', fail && 'ls-fail'].filter(Boolean).join(' ')
  return (
    <button type="button" className={cls} onClick={() => onPick(id)} aria-pressed={picked} title={sub}>
      <b>{label}</b>
      {status === 'down' && <i>{kind === 'system' ? 'down' : 'stopped'}</i>}
    </button>
  )
}

function LandscapeMap({ state, picked, onPick, last }) {
  const { appState, systemDown } = useStatus(state)
  const hit = new Set(last?.plan?.apps ?? [])
  const hitSys = new Set(last?.plan?.systems ?? [])
  const fail = new Set((last?.failed ?? []).map((f) => f.app))
  const apps = allApps()
  const col = (title, nodes) => (
    <div className="ls-col" key={title}>
      <h5>{title}</h5>
      {nodes}
    </div>
  )
  const appNode = (name) => <Node key={name} id={name} label={name.replace(/-(exp|prc|sys)-api$/, '')} sub={name} kind="app" status={['Running', 'Starting'].includes(appState(name)) ? 'up' : 'down'} picked={picked === name} hit={hit.has(name)} fail={fail.has(name)} onPick={onPick} />
  const ofLayer = (l) => apps.filter((n) => layerOf(n) === l && !INTEGRATIONS[n])
  return (
    <div className="ls-map" role="group" aria-label="The landscape">
      {col('Channels', CHANNELS.map((c) => <Node key={c.id} id={`ch:${c.id}`} label={c.name} sub={c.who} kind="channel" status="up" picked={picked === `ch:${c.id}`} onPick={onPick} />))}
      {col('Experience APIs', ofLayer('Experience').map(appNode))}
      {col('Process APIs', ofLayer('Process').map(appNode))}
      {col('System APIs of the estate', ofLayer('System').map(appNode))}
      {col('Integration System APIs (parts 1 to 7)', Object.keys(INTEGRATIONS).map(appNode))}
      {col('Systems', Object.entries(SYSTEMS).map(([id, x]) => <Node key={id} id={`sys:${id}`} label={x.name} sub={x.hint} kind="system" status={systemDown(id) ? 'down' : 'up'} picked={picked === `sys:${id}`} hit={hitSys.has(id)} onPick={onPick} />))}
    </div>
  )
}

const list = (names) => (names.length ? names.join(', ') : 'none')

function Depends({ state, picked, go }) {
  const { appState, systemDown } = useStatus(state)
  if (!picked) return <Note>Pick an app, a system or a channel on the map to see what depends on it.</Note>
  if (picked.startsWith('ch:')) {
    const c = CHANNELS.find((x) => `ch:${x.id}` === picked)
    const used = SCENARIOS.filter((s) => s.channel === c.id)
    return (
      <div className="ls-dep">
        <h4>{c.name}</h4>
        <p>{c.who}. It enters the landscape at {list(c.entry)}.</p>
        <p>Scenarios of this channel: {list(used.map((s) => s.title))}.</p>
        <p>Systems it can reach: {list([...new Set(c.entry.flatMap(downstreamSystems))].map((id) => SYSTEMS[id]?.name ?? id))}.</p>
      </div>
    )
  }
  if (picked.startsWith('sys:')) {
    const id = picked.slice(4)
    const fronts = allApps().filter((a) => systemsOfApp(a).includes(id))
    const above = new Set(fronts.flatMap((a) => [...upstreamApps(a)]))
    const sc = scenariosUsing('system', id)
    return (
      <div className="ls-dep">
        <h4>{SYSTEMS[id].name} {systemDown(id) && <span className="ls-status">is down</span>}</h4>
        <p>{SYSTEMS[id].hint}. System APIs in front of it: {list(fronts)}.</p>
        <p>Apps above those: {list([...above])}.</p>
        <p>Channels that lose something if it is down: {list([...new Set([...fronts, ...above].flatMap((a) => channelsOf(a).map((c) => c.name)))])}.</p>
        <p><b>Scenarios that break:</b> {list(sc.map((s) => s.title))}.</p>
        <Btn onClick={() => go({ product: SYSTEMS[id].product, env: state.env })}>Open {SYSTEMS[id].product}</Btn>
      </div>
    )
  }
  const sc = scenariosUsing('app', picked)
  const integration = INTEGRATIONS[picked]
  return (
    <div className="ls-dep">
      <h4>{picked} <span className="ls-status">{layerOf(picked)}, {appState(picked)}</span></h4>
      {integration && <p>{integration.what}. Started by {integration.source}.</p>}
      <p>Called directly by: {list(callersOf(picked))}.</p>
      <p>Everything above it: {list([...upstreamApps(picked)])}.</p>
      <p>Channels: {list(channelsOf(picked).map((c) => c.name))}.</p>
      <p>It calls: {list([...downstreamApps(picked)])}. Systems below it: {list(downstreamSystems(picked).map((id) => SYSTEMS[id]?.name ?? id))}.</p>
      <p><b>Scenarios that break when it is down:</b> {list(sc.map((s) => s.title))}.</p>
      <Btn onClick={() => go({ product: 'Runtime Manager', app: picked, tab: 'Dashboard', env: state.env })}>Open in Runtime Manager</Btn>
    </div>
  )
}

export default function Landscape({ state, update, go }) {
  const [id, setId] = useState(SCENARIOS[0].id)
  const [tab, setTab] = useState('Trace')
  const [picked, setPicked] = useState(null)
  const [object, setObject] = useState('customer')
  const [params, setParams] = useState({ customerId: 'C-7', sku: 'H-100' })
  const seen = Boolean(state.seen['landscape:screen'])
  useEffect(() => {
    if (!seen) update((s) => mark(s, 'landscape:screen'))
  }, [seen, update])
  const sc = SCENARIOS.find((x) => x.id === id)
  const last = state.landscape?.last
  const open = (place) => {
    update((s) => markOpened(s, place.product))
    go(place)
  }
  const send = () => {
    update((s) => runScenario(s, id, params).state)
    setTab('Trace')
  }
  const pick = (x) => {
    setPicked(x)
    update((s) => markDepends(s, x.replace(/^(sys|ch):/, '')))
    setTab('What depends on this')
  }
  return (
    <main className="pc-main ls-main">
      <h2>Landscape</h2>
      <Note>
        The Brightmart landscape in {state.env}: send a business event and follow it from the channel through the Experience, Process and System APIs to the systems. Every hop is a real call of the apps in this lab. Stop an app in Runtime Manager, break a property or a secret, or stop a system in Backends, then send the same event again.
      </Note>
      <div className="ls-grid">
        <aside className="ls-side">
          <h3>Business events</h3>
          {CHANNELS.filter((c) => SCENARIOS.some((x) => x.channel === c.id)).map((c) => (
            <div key={c.id}>
              <h5>{c.name}</h5>
              {SCENARIOS.filter((x) => x.channel === c.id).map((x) => (
                <button key={x.id} type="button" className={`ls-pick${x.id === id ? ' on' : ''}`} onClick={() => setId(x.id)}>
                  {x.title}
                  {state.landscape?.runs?.some((r) => r.id === x.id && r.env === state.env) && <i className={state.landscape.runs.findLast((r) => r.id === x.id && r.env === state.env).ok ? 'ls-dot-ok' : 'ls-dot-bad'} />}
                </button>
              ))}
            </div>
          ))}
        </aside>
        <section className="ls-work">
          <div className="ls-send">
            <h3>{sc.title}</h3>
            <p>{sc.blurb}</p>
            <div className="ls-params">
              <label>Customer <Input value={params.customerId} onChange={(v) => setParams({ ...params, customerId: v })} aria-label="Customer ID" /></label>
              <label>SKU <Input value={params.sku} onChange={(v) => setParams({ ...params, sku: v })} aria-label="SKU" /></label>
              <Btn kind="primary" onClick={send}>Send</Btn>
            </div>
          </div>
          <Tabs tabs={['Trace', 'Change data', 'Map', 'What depends on this']} value={tab} onChange={setTab} />
          {tab === 'Trace' && (
            last ? (
              <div className="ls-trace">
                <h4>
                  {last.title} in {last.env}{' '}
                  <span className={`ls-status ${last.ok ? 'ls-ok' : 'ls-bad'}`}>{last.ok ? 'every hop answered' : 'failed'}</span>
                </h4>
                {!last.ok && <Blast last={last} />}
                {last.steps.map((st, i) => <StepCard key={i} step={st} index={i} go={open} env={last.env} />)}
              </div>
            ) : (
              <Note>Pick a business event on the left and press Send.</Note>
            )
          )}
          {tab === 'Change data' && <Lineage state={state} update={update} go={open} picked={object} setPicked={setObject} />}
          {tab === 'Map' && <LandscapeMap state={state} picked={picked} onPick={pick} last={last} />}
          {tab === 'What depends on this' && (
            <>
              <LandscapeMap state={state} picked={picked} onPick={pick} last={last} />
              <Depends state={state} picked={picked} go={open} />
            </>
          )}
        </section>
      </div>
    </main>
  )
}

// where it broke, and what else breaks with it
function Blast({ last }) {
  const apps = [...new Set(last.failed.map((f) => f.app))]
  const hit = [...new Set(apps.flatMap((a) => scenariosUsing('app', a).map((s) => s.title)))]
  const chans = [...new Set(apps.flatMap((a) => channelsOf(a).map((c) => c.name)))]
  return (
    <div className="ls-blast" role="alert">
      <b>It broke at {apps.join(', ')}.</b> {last.failed.map((f) => `${f.app}: ${f.stopped ? `the app is ${f.stopped}` : f.error ?? `answer ${f.status}`}`).join('; ')}.
      <br />
      Blast radius: channels {list(chans)}. Scenarios that break with it: {list(hit)}.
    </div>
  )
}
