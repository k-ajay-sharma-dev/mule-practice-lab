// The practice environment for the till: the console every Brightmart app shares (also across tabs), the actions of
// the till engine (brightmart-pos.js) on it, and the store-and-forward sync while sales wait in the queue.
import { useEffect } from 'react'
import { finishDeploys } from '../../lab/platform.js'
import { queueOf, reach, syncQueue } from '../../lab/brightmart-pos.js'
import { viaApi } from '../../lab/brightmart-shop.js'
import { saveConsoleNow, useOpenConsole, useSaveConsole } from '../anypoint/OpenConsole.jsx'

const STARTING_MS = 6000
const SYNC_MS = 15000 // how often a till with a queue tries the store server again

export function usePos(store) {
  const [state, setState] = useOpenConsole()
  useSaveConsole(state)

  // an app started from another tab comes up, also when no console page is open to finish it
  const starting = state.apps.some((a) => a.status === 'Starting')
  useEffect(() => {
    if (!starting) return undefined
    const timer = setTimeout(() => setState(finishDeploys), STARTING_MS)
    return () => clearTimeout(timer)
  }, [starting, setState])

  // run(fn, ...args): one action of the engine on the newest state; kept when it went through
  // (setState of the shared console runs the updater at once, so the result is there to return)
  const run = (fn, ...args) => {
    let result = null
    setState((s) => {
      result = fn(s, ...args)
      return result.ok ? viaApi(s, result.state, 'pos') : s
    })
    if (result.ok) saveConsoleNow()
    return result
  }
  const update = (fn) => {
    setState(fn)
    saveConsoleNow()
  }

  // the queue goes out by itself once the store server answers again
  const waiting = queueOf(state, store).length
  const down = reach(state)
  const offline = Boolean(down)
  useEffect(() => {
    if (!waiting || offline || !store) return undefined
    const timer = setInterval(() => {
      setState((s) => {
        const r = syncQueue(s, { store })
        return r.synced.length || r.left !== queueOf(s, store).length ? r.state : s
      })
      saveConsoleNow()
    }, SYNC_MS)
    return () => clearInterval(timer)
  }, [waiting, offline, store, setState])

  return { state, run, update, waiting, down }
}
