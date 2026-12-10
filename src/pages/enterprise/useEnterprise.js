// The shared practice environment as the enterprise apps use it: the same store as Anypoint Platform, the web shop and
// the phone (see anypoint/OpenConsole.jsx), so a change made in one tab shows in every other.
import { useCallback, useEffect } from 'react'
import { finishDeploys } from '../../lab/platform.js'
import { SHOP_ENV } from '../../lab/brightmart-shop.js'
import { encodePlace } from '../anypoint/console-route.js'
import { saveConsoleNow, useOpenConsole, useSaveConsole } from '../anypoint/OpenConsole.jsx'

const STARTING_MS = 6000

export function useEnterpriseState() {
  const [state, setState] = useOpenConsole()
  useSaveConsole(state)

  // an app started from another tab comes up, also when no console page is open to finish it
  const starting = (state.apps ?? []).some((a) => a.status === 'Starting')
  useEffect(() => {
    if (!starting) return undefined
    const timer = setTimeout(() => setState(finishDeploys), STARTING_MS)
    return () => clearTimeout(timer)
  }, [starting, setState])

  // update(fn: state => state): every change is saved at once, so the other tabs see it straight away
  const update = useCallback(
    (fn) => {
      setState(fn)
      saveConsoleNow()
    },
    [setState],
  )
  return [state, update]
}

// Opens Anypoint Platform in its own tab at a place of the console ({ product, ... } as the console routes it).
// The apps work on Sandbox, so the console opens on that environment.
export function openPlatformAt(update, place) {
  update((s) => (s.env === SHOP_ENV ? s : { ...s, env: SHOP_ENV }))
  const query = new URLSearchParams({ sys: 'Anypoint Platform', ...(place && { at: encodePlace(place) }) })
  window.open(`#/platform-lab?${query}`, 'brightmart-lab')
}
