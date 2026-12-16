import { useSyncExternalStore } from 'react'
import { cleanHours } from '../study/week.js'
import { onLocalChange, onRemoteChange, writeLocal } from './local.js'

// Study hours per week, set in Settings and read by the Weekly Plan. Synced; the newest choice wins.
export const HOURS_KEY = 'pl.week.hours'

function read() {
  try {
    return cleanHours(Number(localStorage.getItem(HOURS_KEY)))
  } catch {
    return null
  }
}

export function saveWeekHours(hours) {
  if (cleanHours(hours)) writeLocal(HOURS_KEY, String(hours))
}

function subscribe(listener) {
  const changed = (key) => key === HOURS_KEY && listener()
  const offLocal = onLocalChange(changed)
  const offRemote = onRemoteChange(changed)
  return () => {
    offLocal()
    offRemote()
  }
}

// null while none has been chosen
export const useWeekHours = () => useSyncExternalStore(subscribe, read, read)
