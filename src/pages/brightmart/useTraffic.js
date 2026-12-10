// Runs the background life of Brightmart (brightmart-traffic.js) on a real-time clock while a Brightmart app or the
// Platform Lab is open. Only one browser tab drives it: the tab that holds the lease in localStorage ('bm.traffic.lease'),
// renewed every few seconds. Another tab takes over when the lease runs out (the tab closed, or the browser throttles it).
// The other tabs see the activity through the saved console, like any other change.
import { useEffect } from 'react'
import { MAX_MINUTES, TIME_SCALE, tick } from '../../lab/brightmart-traffic.js'
import { tickScenarios } from '../../lab/brightmart-scenarios.js'
import { saveConsoleNow, useOpenConsole } from '../anypoint/OpenConsole.jsx'

export const LEASE_KEY = 'bm.traffic.lease'
const RENEW_MS = 4000 // how often the tab looks at the lease
const LEASE_MS = 12000 // a lease not renewed for this long is free
// how often the driving tab lets the practice time pass with its activity: often and a little at a time, because each
// action is a real call through the engine and takes a few hundred milliseconds
const TICK_MS = 4000
const TAB = `tab-${Math.random().toString(36).slice(2, 10)}`

const now = () => Date.now()
function readLease() {
  try {
    return JSON.parse(localStorage.getItem(LEASE_KEY)) ?? null
  } catch {
    return null
  }
}
function writeLease(value) {
  try {
    if (value) localStorage.setItem(LEASE_KEY, JSON.stringify(value))
    else localStorage.removeItem(LEASE_KEY)
  } catch {
    // storage blocked: this tab drives alone
  }
}

// Who drives the activity: 'this tab', 'another tab' or 'nobody'
export function trafficDriver() {
  const lease = readLease()
  if (!lease || lease.until < now()) return 'nobody'
  return lease.owner === TAB ? 'this tab' : 'another tab'
}

// takes or renews the lease; true when this tab holds it
function hold() {
  const lease = readLease()
  if (lease && lease.owner !== TAB && lease.until >= now()) return false
  writeLease({ owner: TAB, until: now() + LEASE_MS })
  // two tabs may have written at once: the one whose write stayed drives
  return readLease()?.owner === TAB
}

// one timer for the tab, however many screens use the hook
let users = 0
let timer = null
let lastRun = 0
let holding = false
let waiting = false // a beat waits for the browser to be idle

function beat(setState) {
  const had = holding
  holding = hold()
  // a tab that just took over starts from now: the time before was the other tab's
  if (!holding || !had) {
    lastRun = now()
    return
  }
  if (now() - lastRun < TICK_MS - 500 || waiting) return
  // the activity runs when the browser has a moment, so it does not land in the middle of a click or of typing
  waiting = true
  const idle = typeof requestIdleCallback === 'function' ? (fn) => requestIdleCallback(fn, { timeout: 1000 }) : (fn) => fn()
  idle(() => {
    waiting = false
    if (timer !== null && holding) run(setState)
  })
}

function run(setState) {
  const elapsed = now() - lastRun
  lastRun = now()
  const minutes = Math.min(MAX_MINUTES, (elapsed / 60000) * TIME_SCALE)
  let changed = false
  setState((s) => {
    let next = s
    try {
      next = tick(s, minutes)
    } catch (e) {
      console.warn('Brightmart background activity stopped for this beat:', e)
    }
    // the guided scenario under way: what it does itself once a step is done (only this tab, which holds the lease)
    try {
      next = tickScenarios(next)
    } catch (e) {
      console.warn('Brightmart guided scenario not checked this beat:', e)
    }
    changed = next !== s
    return next
  })
  if (changed) saveConsoleNow()
}

const release = () => {
  if (readLease()?.owner === TAB) writeLease(null)
  holding = false
}

// Mount once in each screen that should keep Brightmart alive while it is open.
export function useTraffic() {
  const [, setState] = useOpenConsole()
  useEffect(() => {
    users += 1
    if (users === 1) {
      lastRun = now()
      holding = false
      timer = setInterval(() => beat(setState), RENEW_MS)
      window.addEventListener('beforeunload', release)
    }
    return () => {
      users -= 1
      if (users > 0) return
      clearInterval(timer)
      timer = null
      window.removeEventListener('beforeunload', release)
      release()
    }
  }, [setState])
}
