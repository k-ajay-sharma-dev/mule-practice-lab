// Brightmart Driver: the phone of the delivery driver. Today's route is what the warehouse loaded with the handheld;
// each stop ends delivered, failed or returned. The engine is lab/brightmart-driver.js: every outcome reaches the
// systems of the practice environment, and one that does not answer keeps it on the device until it does.
import { useEffect, useState } from 'react'
import * as D from '../../lab/brightmart-driver.js'
import { when } from '../../lab/brightmart-sor.js'
import LiveTrace from '../brightmart/LiveTrace.jsx'
import { canUseDriver, checkSignIn, clearSession, PRACTICE_PASSWORD, recordAudit, saveSession, useSession } from '../enterprise/auth.js'
import { useEnterpriseState } from '../enterprise/useEnterprise.js'
import { callOf, useScreenCall } from '../brightmart/screen-calls.js'
import { viaApi } from '../../lab/brightmart-shop.js'
import './driver.css'

const OUTCOMES = { delivered: 'Delivered', failed: 'Failed', returned: 'Returned' }
const parcelsText = (items) => items.map((i) => `${i.qty} x ${String(i.name ?? i.sku).replace(/^Brightmart /, '')}`).join(', ')

function SignIn({ update, session }) {
  const [user, setUser] = useState('pavel.marsh')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const submit = (e) => {
    e.preventDefault()
    const r = checkSignIn(user, password)
    const who = r.ok ? r.session : r.user
    const allowed = r.ok && canUseDriver(r.session)
    const result = allowed ? 'Success' : r.ok ? 'Failed: not a driver' : `Failed: ${r.reason.toLowerCase()}`
    update((s) => recordAudit(s, { who: who?.user ?? user, role: who?.role ?? '', portal: 'driver', result }))
    if (allowed) return saveSession(r.session)
    setError(r.ok ? 'This account has no Driver role. The driver app is for drivers.' : r.message)
    setPassword('')
  }
  return (
    <form className="drv-signin" onSubmit={submit}>
      <h2>Brightmart Driver</h2>
      {session && <p className="drv-note">Signed in as {session.name} ({session.role}). Sign in as a driver to see the route.</p>}
      <label htmlFor="drv-user">User name</label>
      <input id="drv-user" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} />
      <label htmlFor="drv-pass">Password</label>
      <input id="drv-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus />
      {error && (
        <p className="drv-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="drv-btn is-primary">
        Sign in
      </button>
      <p className="drv-note">Practice driver: pavel.marsh, password {PRACTICE_PASSWORD}</p>
    </form>
  )
}

function Stop({ stop, number, open, toggle, record, started }) {
  const [mode, setMode] = useState('delivered')
  const [receiver, setReceiver] = useState('')
  const reasons = mode === 'failed' ? D.FAIL_REASONS : D.RETURN_REASONS
  const [reason, setReason] = useState('')
  const submit = (e) => {
    e.preventDefault()
    record({ orderId: stop.orderId, outcome: mode, receiver, reason: reasons.includes(reason) ? reason : reasons[0] })
  }
  return (
    <li className={`drv-stop${open ? ' is-open' : ''}`}>
      <button type="button" className="drv-stop-head" onClick={toggle} aria-expanded={open}>
        <span className="drv-num">{number}</span>
        <span className="drv-stop-who">
          <b>{stop.name}</b>
          <small>
            {stop.orderId} · {stop.service}
            {stop.slot ? ` · ${stop.slot}` : ''}
          </small>
        </span>
        {stop.attempts > 0 && <span className="drv-tag is-failed">Attempt {stop.attempts + 1}</span>}
      </button>
      {open && (
        <div className="drv-stop-body">
          <p className="drv-note">
            {stop.trackingId}: {parcelsText(stop.items)}
          </p>
          {!started ? (
            <p className="drv-note">Start the route to record this stop.</p>
          ) : (
            <form onSubmit={submit}>
              <div className="drv-modes" role="radiogroup" aria-label="Outcome">
                {Object.entries(OUTCOMES).map(([id, label]) => (
                  <button key={id} type="button" role="radio" aria-checked={mode === id} onClick={() => setMode(id)}>
                    {label}
                  </button>
                ))}
              </div>
              {mode === 'delivered' ? (
                <label>
                  Received by
                  <input value={receiver} onChange={(e) => setReceiver(e.target.value)} placeholder="Name of the receiver" maxLength={40} />
                </label>
              ) : (
                <label>
                  Reason
                  <select value={reasons.includes(reason) ? reason : reasons[0]} onChange={(e) => setReason(e.target.value)}>
                    {reasons.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
              )}
              <button type="submit" className="drv-btn is-primary">
                {mode === 'delivered' ? 'Confirm delivery' : mode === 'failed' ? 'Record failed attempt' : 'Return to depot'}
              </button>
            </form>
          )}
        </div>
      )}
    </li>
  )
}

export default function Driver() {
  const [state, update] = useEnterpriseState()
  return <DriverApp state={state} update={update} />
}

// The phone itself, on a state of its caller. A guided lab shows it inside its step, on the data of the lab (embedded:
// without the page around it). `update` takes fn(state) => state and applies it at once.
export function DriverApp({ state, update, embedded }) {
  const session = useSession()
  const [openId, setOpenId] = useState(null)
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    if (embedded) return undefined
    const before = document.title
    document.title = 'Brightmart Driver'
    return () => {
      document.title = before
    }
  }, [embedded])

  // opening a stop reads the parcel; inside a lab the phone is on the data of the lab, which reading must not change
  useScreenCall(!embedded && session && openId ? callOf('driver', 'driver-exp-api', 'the stop', openId, `/shipments/${openId}`) : null, update)

  // one action of the engine on the newest state
  const run = (fn, args) => {
    let r = null
    update((s) => {
      r = fn(s, { ...args, user: session.user })
      return r.ok ? (embedded ? r.state : viaApi(s, r.state, 'driver')) : s
    })
    setMsg({ ok: r.ok, text: r.message })
    return r
  }
  const signOut = () => {
    update((s) => recordAudit(s, { who: session.user, role: session.role, portal: 'driver', event: 'sign-out', result: 'Signed out' }))
    clearSession()
    setMsg(null)
  }

  const driver = canUseDriver(session)
  const route = driver ? D.routeOf(state) : null
  const outbox = driver ? D.driverOutbox(state) : []
  const online = D.isOnline(state)

  return (
    <div className={embedded ? 'drv-page is-embedded' : 'drv-page'}>
      <div className="drv-phone">
        <header className="drv-status">
          <span>{when(state.clock).slice(11)}</span>
          <span className={online ? 'drv-net' : 'drv-net is-off'} title={online ? 'Carrier system answers' : 'Carrier system does not answer: check carriers-sys-api and Backends in the console'}>
            {online ? 'Online' : 'Offline'}
          </span>
        </header>
        {!driver ? (
          <div className="drv-body">
            <SignIn update={update} session={session} />
          </div>
        ) : (
          <>
            <div className="drv-bar">
              <div>
                <h1>Today&apos;s route</h1>
                <small>
                  {session.name} · {route.day}
                </small>
              </div>
              <button type="button" className="drv-link" onClick={signOut}>
                Sign out
              </button>
            </div>
            <div className="drv-body">
              {msg && (
                <p className={msg.ok ? 'drv-msg' : 'drv-error'} role={msg.ok ? 'status' : 'alert'}>
                  {msg.text}
                </p>
              )}
              {outbox.length > 0 && (
                <p className="drv-warn">
                  {outbox.length} action(s) saved on the device, sent when the system answers.
                </p>
              )}
              {D.driverProblems(state).slice(-2).map((p) => (
                <p key={p.id} className="drv-error">
                  {p.text}
                </p>
              ))}
              {route.notScanned > 0 && (
                <button type="button" className="drv-btn is-primary" onClick={() => run(D.startRoute)}>
                  {route.started ? `Add ${route.notScanned} newly loaded` : `Start route (${route.notScanned} ${route.notScanned === 1 ? 'stop' : 'stops'})`}
                </button>
              )}
              <h2>To deliver ({route.todo.length})</h2>
              {route.todo.length === 0 && (
                <p className="drv-note">
                  Nothing to deliver. Parcels appear here once the warehouse loads them: {embedded ? 'ship orders on the warehouse desk of the step before.' : <><a href="#/handheld" target="brightmart-handheld">handheld</a>, Pack and load.</>}
                </p>
              )}
              <ol className="drv-list">
                {route.todo.map((stop, i) => (
                  <Stop
                    key={stop.orderId}
                    stop={stop}
                    number={i + 1}
                    started={route.started}
                    open={openId === stop.orderId}
                    toggle={() => setOpenId(openId === stop.orderId ? null : stop.orderId)}
                    record={(args) => {
                      if (run(D.recordStop, args).ok) setOpenId(null)
                    }}
                  />
                ))}
              </ol>
              {route.done.length > 0 && <h2>Done today ({route.done.length})</h2>}
              <ul className="drv-list">
                {route.done.map((x) => {
                  const kind = x.outcome ?? x.pending.kind
                  return (
                    <li key={x.orderId} className="drv-done">
                      <span className="drv-stop-who">
                        <b>{x.name}</b>
                        <small>
                          {x.orderId} · {x.receiver ? `received by ${x.receiver}` : x.reason}
                        </small>
                      </span>
                      <span className={`drv-tag is-${kind}`}>
                        {OUTCOMES[kind]}
                        {x.pending ? ' · waiting' : ''}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          </>
        )}
      </div>
      {!embedded && <LiveTrace app="driver" />}
    </div>
  )
}
