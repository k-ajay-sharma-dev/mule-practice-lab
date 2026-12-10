// The Brightmart apps tab of the Platform Lab: the web shop and the mobile app a customer uses, and next to them what
// happens behind them.
// It works on the same practice environment as the console, so an app stopped there breaks the shop here.
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { advance, MINUTE } from '../../lab/platform.js'
import { SHOP_ENV, shopCall } from '../../lab/brightmart-shop.js'
import { useOpenConsole, useSaveConsole } from '../anypoint/OpenConsole.jsx'
import { encodePlace } from '../anypoint/console-route.js'
import WebShop from './WebShop.jsx'
import MobileApp from './MobileApp.jsx'
import BehindScreen from './BehindScreen.jsx'
import './apps.css'

const KEEP = 20 // the actions the trace view remembers

export default function BrightmartApps() {
  const [state, setState] = useOpenConsole()
  const [steps, setSteps] = useState([])
  const [params, setParams] = useSearchParams()
  const [order, setOrder] = useState(null) // the order placed on the web, which the phone tracks too
  const channel = params.get('apps') === 'mobile' ? 'mobile' : 'web'
  useSaveConsole(state)

  const act = (op) => {
    const result = shopCall(state, op)
    // a minute passes after a call, so the next one has its own time and correlation ID
    setState(advance(result.state, MINUTE))
    setSteps((list) => [...list, result.step].slice(-KEEP))
    if (op.type === 'checkout' && result.ok && result.data) setOrder(result.data)
    return result
  }
  const go = (place) => {
    // the shop runs in Sandbox, so the console opens on that environment
    setState((s) => (s.env === SHOP_ENV ? s : { ...s, env: SHOP_ENV }))
    setParams({ sys: 'Anypoint Platform', at: encodePlace(place) })
  }

  return (
    <div className="bm-apps">
      <p className="muted small">
        Use Brightmart as a customer, on the web and on the phone. Every click is a real call through the APIs of the practice environment. Stop an app in Runtime Manager and try again to see what the customer sees.
      </p>
      <div className="bm-switch" role="tablist" aria-label="Brightmart app">
        {[['web', 'Web shop'], ['mobile', 'Mobile app']].map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={channel === key} onClick={() => setParams({ apps: key }, { replace: true })}>
            {label}
          </button>
        ))}
      </div>
      <div className="bm-split">
        {/* both stay mounted, so each keeps its page when you switch */}
        <div>
          <div hidden={channel !== 'web'}>
            <WebShop onAction={act} />
          </div>
          <div hidden={channel !== 'mobile'}>
            <MobileApp onAction={(op) => act({ ...op, channel: 'mobile' })} order={order} />
          </div>
        </div>
        <BehindScreen steps={steps} go={go} />
      </div>
    </div>
  )
}
