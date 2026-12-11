// The Brightmart apps tab of the Platform Lab: the applications people use (customers, staff, partners), what happens
// behind them, what happens to an order afterwards, and faults to find and fix.
import { useLocation, useSearchParams } from 'react-router-dom'
import { SHOP_ENV } from '../../lab/brightmart-shop.js'
import { encodePlace } from '../anypoint/console-route.js'
import { confirmReset } from '../anypoint/OpenConsole.jsx'
import { useShop } from './useShop.js'
import WebShop from './WebShop.jsx'
import MobileApp from './MobileApp.jsx'
import BehindScreen from './BehindScreen.jsx'
import OrderJourney from './OrderJourney.jsx'
import BreakIt from './BreakIt.jsx'
import OrderTracer from './OrderTracer.jsx'
import Scenarios from './Scenarios.jsx'
import Architecture from './Architecture.jsx'
import TrafficControl from './TrafficControl.jsx'
import './apps.css'

const SECTIONS = [
  ['web', 'Web shop'],
  ['mobile', 'Mobile app'],
  ['map', 'How it is wired'],
  ['guided', 'Guided scenarios'],
  ['trace', 'Trace an order'],
  ['journey', 'After the order'],
  ['break', 'Support tickets'],
]

const OPEN = [
  ['#/signin?next=/ops', 'Operations', 'brightmart-ops'],
  ['#/partners', 'Partner portal', 'brightmart-partners'],
  ['#/handheld', 'Handheld', 'brightmart-handheld'],
  ['#/pos', 'Store till', 'brightmart-pos'],
  ['#/driver', 'Driver app', 'brightmart-driver'],
  ['#/mail', 'Customer mail', 'brightmart-mail'],
  ['#/shop', 'Web shop', 'brightmart-shop'],
  ['#/phone', 'Mobile app', 'brightmart-phone'],
]

export default function BrightmartApps() {
  const { state, setState, act, orders, stock, steps, failSignIn } = useShop()
  const [params, setParams] = useSearchParams()
  const { pathname } = useLocation()
  const section = SECTIONS.some(([key]) => key === params.get('apps')) ? params.get('apps') : 'web'
  const go = (place) => {
    // the apps run in Sandbox, so the console opens on that environment
    setState((s) => (s.env === SHOP_ENV ? s : { ...s, env: SHOP_ENV }))
    setParams({ sys: 'Anypoint Platform', at: encodePlace(place) })
  }
  const customer = section === 'web' || section === 'mobile'

  return (
    <div className="bm-apps">
      <div className="bm-intro">
        <p className="muted small">
          Use Brightmart as its customers, staff and partners do. What you do reaches the APIs and the systems of the practice environment: look for it in the logs and in each system.
        </p>
        <button type="button" className="btn btn-sm btn-ghost" onClick={confirmReset} title="Every system working again, no support ticket or scenario active, no orders yet">
          Reset to default
        </button>
      </div>
      <div className="bm-head">
        <div className="bm-switch" role="tablist" aria-label="Brightmart apps">
          {SECTIONS.map(([key, label]) => (
            // a link, so a middle click or the browser's menu opens the section in a new tab; a plain click stays here
            <a
              key={key}
              href={`#${pathname}?apps=${key}`}
              role="tab"
              aria-selected={section === key}
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                e.preventDefault()
                setParams({ apps: key }, { replace: true })
              }}
            >
              {label}
            </a>
          ))}
        </div>
        {/* every application of Brightmart opens in a tab of its own; staff and partners sign in first */}
        <nav className="bm-open" aria-label="Open a Brightmart application in a new tab">
          <span className="bm-open-label">Open in a new tab</span>
          {OPEN.map(([href, label, target]) => (
            <a key={href} href={href} target={target} rel="noopener" aria-label={`${label} (opens in a new tab)`}>
              {label}
              <span className="bm-open-icon" aria-hidden="true">
                ↗
              </span>
            </a>
          ))}
        </nav>
      </div>
      {/* the shop and the phone stay mounted, so each keeps its page when you switch */}
      <div className="bm-split" hidden={!customer}>
        <div>
          <div hidden={section !== 'web'}>
            <WebShop auth={{ state, fail: failSignIn }} onAction={act} orders={orders} stock={stock} sor={state.systemsOfRecord} />
          </div>
          <div hidden={section !== 'mobile'}>
            <MobileApp auth={{ state, fail: failSignIn }} onAction={(op) => act({ ...op, channel: 'mobile' })} orders={orders} stock={stock} sor={state.systemsOfRecord} />
          </div>
        </div>
        <BehindScreen steps={steps} go={go} />
      </div>
      {section === 'map' && <Architecture state={state} update={setState} go={go} />}
      {section === 'guided' && <TrafficControl lines={5} />}
      {section === 'guided' && <Scenarios state={state} update={setState} go={go} />}
      {section === 'trace' && <OrderTracer state={state} update={setState} go={go} />}
      {section === 'journey' && <OrderJourney state={state} update={setState} go={go} />}
      {section === 'break' && <BreakIt state={state} update={setState} go={go} />}
    </div>
  )
}
