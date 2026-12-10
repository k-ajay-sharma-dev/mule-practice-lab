// What the shop and the phone share, on the Platform Lab page and in a tab of their own: the practice environment,
// and the calls the customer makes against it.
import { useEffect } from 'react'
import { advance, finishDeploys, MINUTE } from '../../lab/platform.js'
import { ordersOf, shopCall, shopStock, signInFailed } from '../../lab/brightmart-shop.js'
import { saveConsoleNow, useOpenConsole, useSaveConsole } from '../anypoint/OpenConsole.jsx'

const KEEP = 12 // the actions the trace view remembers, in the state so every tab sees them
const STARTING_MS = 6000

export function useShop() {
  const [state, setState] = useOpenConsole()
  useSaveConsole(state)

  // an app started from here or from another tab comes up, also when no console page is open to finish it
  const starting = state.apps.some((a) => a.status === 'Starting')
  useEffect(() => {
    if (!starting) return undefined
    const timer = setTimeout(() => setState(finishDeploys), STARTING_MS)
    return () => clearTimeout(timer)
  }, [starting, setState])

  // on the newest state (setState of the shared console runs the updater at once), not the one of the last render, so a
  // traffic tick or another tab's change in between is kept
  const act = (op) => {
    let result = null
    setState((s) => {
      result = shopCall(s, op)
      // a minute passes after a call, so the next one has its own time and correlation ID
      const next = advance(result.state, MINUTE)
      return { ...next, shopTrace: [...(next.shopTrace ?? []), result.step].slice(-KEEP) }
    })
    saveConsoleNow()
    return result
  }
  // a wrong password in the shop or the phone: the identity provider reports it (Splunk counts it, ServiceNow gets an
  // incident after 5 in 15 minutes); the attempt takes a minute. Returns the state after it, for the lock of the form.
  const failSignIn = (details) => {
    let next = null
    setState((s) => (next = advance(signInFailed(s, details).state, MINUTE)))
    saveConsoleNow()
    return next
  }
  // stock: what SAP has available of every article, the figure the checkout reserves against;
  // sor: the back-office data (PIM names, price book, promotions) the pages show
  return { state, setState, act, orders: ordersOf(state), stock: shopStock(state), sor: state.systemsOfRecord, steps: state.shopTrace ?? [], failSignIn }
}
