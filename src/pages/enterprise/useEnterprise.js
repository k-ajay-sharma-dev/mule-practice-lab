// The shared practice environment as the enterprise apps use it: the same store as Anypoint Platform, the web shop and
// the phone (see anypoint/OpenConsole.jsx), so a change made in one tab shows in every other.
import { useCallback, useEffect, useMemo } from 'react'
import { finishDeploys } from '../../lab/platform.js'
import { staffAccounts } from '../../lab/brightmart-staff.js'
import { hasDirectory, setDirectory } from './auth.js'
import { SHOP_ENV } from '../../lab/brightmart-shop.js'
import { encodePlace } from '../anypoint/console-route.js'
import { saveConsoleNow, useOpenConsole, useSaveConsole } from '../anypoint/OpenConsole.jsx'

const STARTING_MS = 6000

// The accounts of the sign-in follow Workday (lab/brightmart-staff.js): the directory of the shared state is mirrored
// into auth.js, so the sign-in and the session of every app see a joiner, a mover and a leaver. The first mirror happens
// during the render, before the session is read; a later change tells the readers, so a leaver's session ends at once.
export function useStaffDirectory(given) {
  const [own] = useOpenConsole()
  const state = given ?? own
  const accounts = state.identity?.accounts
  const list = useMemo(() => staffAccounts({ identity: { accounts } }), [accounts])
  if (!hasDirectory()) setDirectory(list, { quiet: true })
  useEffect(() => setDirectory(list), [list])
}

export function useEnterpriseState() {
  const [state, setState] = useOpenConsole()
  useSaveConsole(state)
  useStaffDirectory(state)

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
