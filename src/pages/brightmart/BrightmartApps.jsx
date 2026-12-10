// The Brightmart apps tab of the Platform Lab: the web shop a customer uses, and next to it what happens behind it.
// It works on the same practice environment as the console, so an app stopped there breaks the shop here.
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { advance, MINUTE } from '../../lab/platform.js'
import { SHOP_ENV, shopCall } from '../../lab/brightmart-shop.js'
import { useOpenConsole, useSaveConsole } from '../anypoint/OpenConsole.jsx'
import { encodePlace } from '../anypoint/console-route.js'
import WebShop from './WebShop.jsx'
import BehindScreen from './BehindScreen.jsx'
import './apps.css'

const KEEP = 20 // the actions the trace view remembers

export default function BrightmartApps() {
  const [state, setState] = useOpenConsole()
  const [steps, setSteps] = useState([])
  const [, setParams] = useSearchParams()
  useSaveConsole(state)

  const act = (op) => {
    const result = shopCall(state, op)
    // a minute passes after a call, so the next one has its own time and correlation ID
    setState(advance(result.state, MINUTE))
    setSteps((list) => [...list, result.step].slice(-KEEP))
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
        Use the Brightmart web shop as a customer. Every click is a real call through the APIs of the practice environment. Stop an app in Runtime Manager and try again to see what the customer sees.
      </p>
      <div className="bm-split">
        <WebShop onAction={act} />
        <BehindScreen steps={steps} go={go} />
      </div>
    </div>
  )
}
