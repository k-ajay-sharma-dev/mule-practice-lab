// Brightmart RF: the handheld scanner of the warehouse. One task at a time, confirmed by scanning the label in front of
// the worker (or keying it in), Enter to confirm, Esc to go back, F-keys for the exceptions. Every confirmation goes to
// the warehouse management system or to SAP of the practice environment, so the web shop, the back office, SAP stock and
// the logs of the apps in Runtime Manager show it at once, also in other tabs.
import { useCallback, useEffect, useState } from 'react'
import { appStatus, isUp, when } from '../../lab/brightmart-sor.js'
import { beep, useWarehouse } from './feedback.js'
import { CountFlow, LookupFlow, PackFlow, PickFlow, PutawayFlow, ReceiveFlow } from './flows.jsx'
import { Keys } from './parts.jsx'
import { ReturnFlow } from './return-flow.jsx'
import { PASSWORD, readSession, signIn, signOut, USERS, withAudit } from './session.js'
import * as T from './tasks.js'
import './handheld.css'
import LiveTrace from '../brightmart/LiveTrace.jsx'
import { callOf, useScreenCall } from '../brightmart/screen-calls.js'

const FLOWS = { pick: PickFlow, pack: PackFlow, receive: ReceiveFlow, putaway: PutawayFlow, count: CountFlow, lookup: LookupFlow, return: ReturnFlow }

function menuOf(state) {
  const pick = T.pickWork(state)
  return [
    { id: 'pick', name: 'Pick', count: pick.tasks.length, note: pick.tasks.length ? `${pick.orders} orders` : pick.waiting.length ? `${pick.waiting.length} to release` : 'no work' },
    { id: 'pack', name: 'Pack and load', count: T.packQueue(state).length + T.loadQueue(state).length, note: `${T.packQueue(state).length} totes, ${T.loadQueue(state).length} to load` },
    { id: 'receive', name: 'Receive', count: T.receiveQueue(state).length, note: 'purchase orders' },
    { id: 'putaway', name: 'Putaway', count: T.putawayTasks(state).length, note: 'pallets at the dock' },
    { id: 'count', name: 'Cycle count', count: null, note: T.countTasks(state).length ? `next ${T.countTasks(state)[0].bin}` : 'no records yet' },
    { id: 'lookup', name: 'Lookup', count: null, note: 'item or location' },
    { id: 'return', name: 'Return to supplier', count: null, note: 'damaged or surplus' },
  ]
}

function SignIn({ onIn, audit }) {
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const submit = (e) => {
    e.preventDefault()
    const r = signIn(user, password)
    if (!r.ok) {
      audit({ who: user, result: `Failed: ${r.reason.toLowerCase()}` })
      beep('error')
      setError(r.message)
      setPassword('')
      return
    }
    audit({ who: r.session.user, result: 'Success' })
    beep('done')
    onIn(r.session)
  }
  return (
    <form className="hh-signin" onSubmit={submit}>
      <div className="hh-signin-brand">
        <b>BRIGHTMART</b>
        <span>RF · Warehouse DC-1000</span>
      </div>
      <label htmlFor="hh-user">User ID</label>
      <input id="hh-user" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus />
      <label htmlFor="hh-pass">Password</label>
      <input id="hh-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
      {error && (
        <p className="hh-msg hh-msg-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="hh-big">
        Sign in <kbd>ENT</kbd>
      </button>
      <div className="hh-signin-users">
        <span>Practice users (password {PASSWORD})</span>
        {Object.entries(USERS).map(([id, u]) => (
          <button key={id} type="button" onClick={() => (setUser(id), setPassword(''), document.getElementById('hh-pass')?.focus())}>
            {id} <small>{u.title}</small>
          </button>
        ))}
      </div>
    </form>
  )
}

function Menu({ state, open, session, onOut, sound, setSound }) {
  const items = menuOf(state)
  const [at, setAt] = useState(0)
  const keys = [
    ...items.map((m, i) => ({ k: String(i + 1), label: m.name, run: () => open(m.id), hidden: true })),
    { k: 'ArrowDown', label: '', run: () => setAt((x) => (x + 1) % items.length), hidden: true },
    { k: 'ArrowUp', label: '', run: () => setAt((x) => (x + items.length - 1) % items.length), hidden: true },
    { k: 'Enter', label: 'Open', run: () => open(items[at].id), tone: 'go' },
    { k: 'F2', label: sound ? 'Sound off' : 'Sound on', run: () => setSound(!sound) },
    { k: 'F4', label: 'Sign out', run: onOut },
  ]
  return (
    <>
      <div className="hh-title">
        <h2>Main menu</h2>
        <span className="hh-title-step">{session.name}</span>
      </div>
      <ol className="hh-menu">
        {items.map((m, i) => (
          <li key={m.id}>
            <button type="button" className={i === at ? 'is-at' : ''} onClick={() => open(m.id)} onMouseEnter={() => setAt(i)}>
              <kbd>{i + 1}</kbd>
              <span className="hh-menu-name">
                {m.name}
                <small>{m.note}</small>
              </span>
              {m.count !== null && <span className={`hh-count${m.count ? ' is-work' : ''}`}>{m.count}</span>}
            </button>
          </li>
        ))}
      </ol>
      <Keys keys={keys} />
    </>
  )
}

// what a screen of the handheld reads: the order to pick or pack, the delivery to receive, else the stock of the article
function handheldCall(screen, state) {
  const api = 'warehouse-handheld-exp-api'
  if (screen === 'pick') {
    const work = T.pickWork(state)
    const id = (work.tasks[0] ?? work.waiting[0])?.orderId
    return callOf('handheld', api, 'the order to pick', id, `/orders/${id}`)
  }
  if (screen === 'pack') {
    const id = (T.packQueue(state)[0] ?? T.loadQueue(state)[0])?.orderId
    return callOf('handheld', api, 'the order to pack', id, `/orders/${id}`)
  }
  if (screen === 'receive') {
    const id = T.receiveQueue(state)[0]?.id
    return callOf('handheld', api, 'the purchase order', id, `/purchase-orders/${id}`)
  }
  if (screen === 'menu') return null
  const sku = T.countTasks(state)[0]?.sku ?? 'H-100'
  return callOf('handheld', api, 'the stock of', sku, `/availability/${sku}`)
}

export default function Handheld() {
  const { state, run, update } = useWarehouse()
  const audit = useCallback((entry) => update((s) => withAudit(s, entry)), [update])
  const [session, setSession] = useState(readSession)
  const [screen, setScreen] = useState('menu')
  const [msg, setMsg] = useState(null)
  const [sound, setSound] = useState(true)

  useEffect(() => {
    const before = document.title
    document.title = 'Brightmart RF | Warehouse'
    return () => {
      document.title = before
    }
  }, [])

  useScreenCall(session ? handheldCall(screen, state) : null, update)

  const say = useCallback(
    (kind, text) => {
      beep(kind, sound)
      setMsg({ kind, text, n: Date.now() + Math.random() })
      return false
    },
    [sound],
  )
  const back = () => {
    setScreen('menu')
    setMsg(null)
  }
  const out = () => {
    if (session) audit({ who: session.user, event: 'sign-out', result: 'Signed out' })
    signOut(session)
    setSession(null)
    setScreen('menu')
    setMsg(null)
  }

  const online = isUp(state, 'wms') && appStatus(state, 'wms') === 'Running'
  const Flow = FLOWS[screen]
  return (
    <main className="hh-page">
      <div className="hh-device">
        <div className="hh-device-top" aria-hidden="true">
          <span className="hh-window" />
          <span className="hh-led" data-kind={msg?.kind ?? 'idle'} key={msg?.n} />
        </div>
        <section className="hh-screen" aria-label="Brightmart RF handheld">
          <header className="hh-status">
            <b>BM-RF</b>
            <span>{session ? session.user : 'signed out'}</span>
            <span className={online ? 'hh-net' : 'hh-net is-off'} title={online ? 'Warehouse system online' : 'Warehouse system offline: check warehouse-sys-api and Backends in the console'}>
              {online ? 'WMS ●' : 'WMS ○ OFFLINE'}
            </span>
            <span>{when(state.clock).slice(11)}</span>
          </header>
          <div className="hh-body">
            {!session ? (
              <SignIn
                audit={audit}
                onIn={(s) => {
                  setSession(s)
                  setMsg({ kind: 'ok', text: `Signed in as ${s.name}.`, n: Date.now() })
                }}
              />
            ) : Flow ? (
              <Flow key={screen} state={state} run={run} say={say} user={session} back={back} go={(id) => (setScreen(id), setMsg(null))} />
            ) : (
              <Menu state={state} session={session} open={(id) => (setScreen(id), setMsg(null))} onOut={out} sound={sound} setSound={setSound} />
            )}
          </div>
          {msg && (
            <p key={msg.n} className={`hh-msg hh-msg-${msg.kind}`} role={msg.kind === 'error' ? 'alert' : 'status'}>
              {msg.text}
            </p>
          )}
          {msg && <span key={`f${msg.n}`} className={`hh-flash hh-flash-${msg.kind}`} aria-hidden="true" />}
        </section>
        <div className="hh-hardware">
          <button type="button" className="hh-trigger" onMouseDown={(e) => e.preventDefault()} onClick={() => window.dispatchEvent(new Event('hh-trigger'))} disabled={!session}>
            SCAN
          </button>
          <div className="hh-pad" aria-label="Device keys">
            {['F1', 'F2', 'F3', 'F4', 'Esc', 'ArrowUp', 'ArrowDown', 'Enter'].map((k) => (
              <button
                key={k}
                type="button"
                tabIndex={-1}
                className={`hh-hw hh-hw-${k.toLowerCase()}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const field = document.activeElement
                  // Enter on the device confirms the field in focus, like the Enter key of a keyboard
                  if (k === 'Enter' && field?.form) return field.form.requestSubmit()
                  window.dispatchEvent(new KeyboardEvent('keydown', { key: k === 'Esc' ? 'Escape' : k, bubbles: true }))
                }}
              >
                {{ ArrowUp: '▲', ArrowDown: '▼', Enter: 'ENT', Esc: 'ESC' }[k] ?? k}
              </button>
            ))}
          </div>
        </div>
      </div>
      <aside className="hh-aside">
        <h1>Brightmart RF handheld</h1>
        <p>The scanner of the warehouse team. Each confirmation is posted to the warehouse management system or to SAP of the practice environment: open the Brightmart apps, SAP stock or the logs of warehouse-sys-api in another tab to see it arrive.</p>
        <p>
          Keyboard: <kbd>Enter</kbd> confirm, <kbd>Esc</kbd> back, <kbd>F2</kbd>–<kbd>F4</kbd> soft keys, <kbd>1</kbd>–<kbd>{menuOf(state).length}</kbd> menu. The SCAN trigger reads the label you should scan; tap a label in reach to scan a wrong one.
        </p>
        <p>
          <a href="#/platform-lab?apps=apps">Brightmart apps</a>
        </p>
      </aside>
      <LiveTrace app="handheld" />
    </main>
  )
}
