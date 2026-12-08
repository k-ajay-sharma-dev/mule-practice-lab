import { writeLocal } from './local.js'

// The Failure Lab failures you solved: a list of failure ids. Small, so cloud sync and backups carry it. Writes go
// through writeLocal, so the sidebar count and the points update at once and sync knows the key changed.
export const FAILURE_SOLVED_KEY = 'fl.solved'

// a solved failure counts as much as a console lab of the Platform Lab: it is a long exercise with two fixes
export const FAILURE_POINTS = 30

const clean = (v) => (Array.isArray(v) ? [...new Set(v.filter((id) => typeof id === 'string' && id))] : [])

export function readSolvedFailures() {
  try {
    return clean(JSON.parse(localStorage.getItem(FAILURE_SOLVED_KEY)))
  } catch {
    return []
  }
}

// A failure solved on any device stays solved
export const mergeSolvedFailures = (a, b) => clean([...clean(a), ...clean(b)])

export const FAILURE_TIMES_KEY = 'fl.solved.at'
export function readFailureTimes() {
  try {
    const v = JSON.parse(localStorage.getItem(FAILURE_TIMES_KEY))
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  } catch {
    return {}
  }
}
export function noteFailureTime(id) {
  const times = readFailureTimes()
  if (!times[id]) writeLocal(FAILURE_TIMES_KEY, JSON.stringify({ ...times, [id]: new Date().toISOString() }))
}

export function writeSolvedFailures(ids) {
  writeLocal(FAILURE_SOLVED_KEY, JSON.stringify(clean(ids)))
}
