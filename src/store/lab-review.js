import { useSyncExternalStore } from 'react'
import { onLocalChange, writeLocal } from './local.js'
import { REVIEW_INTERVALS, todayKey } from './progress.js'

// Spaced review of the labs you solved: Platform Lab guided labs (pl:<labId>) and Failure Lab failures (fl:<failureId>).
// pl.lab.review: { key: { step, due: 'YYYY-MM-DD', added, done? } }. The same intervals as the problems in pl.review.
// A solved lab joins the schedule the first time the Review page sees it. A success when due moves it to the next
// interval, a miss starts it over, and after the last step it is marked done so it does not join again.
export const LAB_REVIEW_KEY = 'pl.lab.review'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const valid = (r) => isObject(r) && Number.isInteger(r.step) && typeof r.due === 'string' && DAY.test(r.due)
const clean = (v) => (isObject(v) ? Object.fromEntries(Object.entries(v).filter(([, r]) => valid(r))) : {})

export function addDays(n, from = new Date()) {
  const d = new Date(from)
  d.setDate(d.getDate() + n)
  return todayKey(d)
}

// One snapshot, rebuilt only when the stored text changes (a sync writes the key straight to storage)
let last = { raw: undefined, value: {} }
function getSnapshot() {
  let raw = null
  try {
    raw = localStorage.getItem(LAB_REVIEW_KEY)
  } catch {
    // storage blocked: nothing scheduled
  }
  if (raw === last.raw) return last.value
  let value = {}
  try {
    value = clean(JSON.parse(raw))
  } catch {
    value = {}
  }
  last = { raw, value }
  return value
}

export const readLabReview = getSnapshot

function save(next) {
  writeLocal(LAB_REVIEW_KEY, JSON.stringify(next))
}

function subscribe(listener) {
  const off = onLocalChange((key) => key === LAB_REVIEW_KEY && listener())
  const storage = (e) => (e.key === LAB_REVIEW_KEY || e.key === null) && listener()
  window.addEventListener('storage', storage)
  return () => {
    off()
    window.removeEventListener('storage', storage)
  }
}

export function useLabReview() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

// solved: [{ key, day }] where day is the day it was solved, or null when that is not known.
// A new one is due the day after it was solved, and never before today.
export function scheduleSolved(solved) {
  const review = getSnapshot()
  const today = todayKey()
  const added = {}
  for (const { key, day } of solved) {
    if (review[key]) continue
    const after = day && DAY.test(day) ? addDays(REVIEW_INTERVALS[0], new Date(`${day}T00:00:00`)) : addDays(REVIEW_INTERVALS[0])
    added[key] = { step: 0, due: after < today ? today : after, added: today }
  }
  if (Object.keys(added).length) save({ ...review, ...added })
}

// Success moves it to the next interval or marks it done. A miss brings it back tomorrow.
export function labReviewOutcome(key, success) {
  const review = getSnapshot()
  const item = review[key]
  if (!item) return
  const today = todayKey()
  if (!success) return save({ ...review, [key]: { ...item, step: 0, due: addDays(REVIEW_INTERVALS[0]), done: undefined } })
  const step = item.step + 1
  if (step >= REVIEW_INTERVALS.length) return save({ ...review, [key]: { ...item, step, due: today, done: today } })
  save({ ...review, [key]: { ...item, step, due: addDays(REVIEW_INTERVALS[step]), reviewedAt: today } })
}

// Takes it off the schedule for good. It stays in the key as done, so it does not join again.
export function removeLabReview(key) {
  const review = getSnapshot()
  if (review[key]) save({ ...review, [key]: { ...review[key], done: todayKey() } })
}
