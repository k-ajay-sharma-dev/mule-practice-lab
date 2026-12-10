// The control of the background life of Brightmart: how busy the other customers, the warehouse and the suppliers are,
// what happened last and how much. The activity itself runs in useTraffic.js.
import { useEffect, useState } from 'react'
import { activityOf, PACES, paceOf, setPace, summary } from '../../lab/brightmart-traffic.js'
import { when } from '../../lab/brightmart-sor.js'
import { saveConsoleNow, useOpenConsole } from '../anypoint/OpenConsole.jsx'
import { trafficDriver } from './useTraffic.js'
import './traffic.css'

const COUNTS = [
  ['order', 'Orders'],
  ['stage', 'Order steps'],
  ['scan', 'Carrier scans'],
  ['receipt', 'Deliveries in'],
  ['po', 'Reorders'],
  ['cancel', 'Cancelled'],
  ['return', 'Returned'],
  ['failed', 'Failed'],
]
const DRIVER = {
  'this tab': 'Running in this tab',
  'another tab': 'Running in another tab',
  nobody: 'Waiting: it runs while a Brightmart app or the Platform Lab is open',
}

// lines: how many of the latest activities to list (0 for none)
export default function TrafficControl({ lines = 5 }) {
  const [state, setState] = useOpenConsole()
  const [driver, setDriver] = useState(trafficDriver)
  useEffect(() => {
    const timer = setInterval(() => setDriver(trafficDriver()), 5000)
    return () => clearInterval(timer)
  }, [])
  const info = summary(state)
  const pace = paceOf(info.pace)
  const recent = activityOf(state).slice(0, lines)
  const change = (e) => {
    setState((s) => setPace(s, e.target.value))
    saveConsoleNow()
  }
  return (
    <section className="bm-traffic" aria-label="Background activity">
      <div className="bm-traffic-head">
        <label className="bm-traffic-pace">
          <span>Other customers and staff</span>
          <select value={pace.id} onChange={change}>
            {PACES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}: {p.blurb}
              </option>
            ))}
          </select>
        </label>
        <span className={`bm-traffic-driver${pace.id === 'off' ? '' : ` is-${driver.replace(' ', '-')}`}`}>{pace.id === 'off' ? 'Off' : DRIVER[driver]}</span>
      </div>
      <p className={`bm-traffic-last${info.last && !info.last.ok ? ' is-failed' : ''}`}>
        {info.last ? (
          <>
            <span className="bm-traffic-time">{when(info.last.t)}</span> {info.last.text}
          </>
        ) : (
          'Nothing has happened yet.'
        )}
      </p>
      <dl className="bm-traffic-counts">
        {COUNTS.map(([k, label]) => (
          <div key={k} className={k === 'failed' && info.counts.failed ? 'is-failed' : ''}>
            <dt>{label}</dt>
            <dd>{info.counts[k] ?? 0}</dd>
          </div>
        ))}
        <div>
          <dt>Open now</dt>
          <dd>{info.open}</dd>
        </div>
      </dl>
      {recent.length > 1 && (
        <ul className="bm-traffic-log">
          {recent.slice(1).map((x, i) => (
            <li key={`${x.t}-${i}`} className={x.ok ? '' : 'is-failed'}>
              <span className="bm-traffic-time">{when(x.t)}</span> {x.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
