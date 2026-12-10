// Saving a console state in the browser. Shared by the open console and the guided labs.
import { useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { rebrandText } from '../../lab/rebrand.js'
import { LAB_CHECKPOINT_KEY } from '../../store/local.js'

export const isState = (s) => Number.isFinite(s?.clock) && ['apps', 'apis', 'projects', 'assets', 'studio', 'queues', 'mail', 'events', 'traffic', 'clients', 'monAlerts', 'rmAlerts'].every((k) => Array.isArray(s[k])) && typeof s.seen === 'object' && typeof s.creds === 'object'
export function read(key) {
  try {
    // a save from before the retailer was renamed gets the new names
    return JSON.parse(rebrandText(localStorage.getItem(key)))
  } catch {
    return null
  }
}
// A save that does not fit makes room by dropping what matters least, then tries again, so the work of the lab in front of
// the learner is not lost without a word: the runs of the labs used longest ago go first (with their marks), then the marks
// of the newest lab, then the copy that the last lab keeps under its own key (the run is also stored under its lab id).
function makeRoom(key) {
  const drop = (k) => {
    if (k === key || localStorage.getItem(k) === null) return false
    localStorage.removeItem(k)
    return true
  }
  const ids = read(RUNS) ?? []
  for (const old of ids.slice(1).reverse()) {
    const gone = [drop(runKey(old)), drop(marksKey(old))].some(Boolean)
    if (gone) {
      try {
        localStorage.setItem(RUNS, JSON.stringify(ids.filter((x) => x !== old)))
      } catch {
        // the list is small: when even it does not fit, the next try finds the room the runs left
      }
      return true
    }
  }
  if (ids[0] && drop(marksKey(ids[0]))) return true
  return key.startsWith(RUN) && drop(LAB_CHECKPOINT_KEY)
}
export function write(key, value) {
  let text
  try {
    text = JSON.stringify(value)
    // each try that fails drops one more thing, and there are only a few things to drop
    for (let i = 0; i < 20; i++) {
      try {
        localStorage.setItem(key, text)
        return true
      } catch {
        if (!makeRoom(key)) break
      }
    }
  } catch {
    // storage blocked or full: the console lasts for this visit
  }
  return false
}
// changes that are not in the console state yet (an edit in Studio): each gives its own before the page unloads
const waiting = new Set()
export function beforeLeaving(take) {
  waiting.add(take)
  return () => void waiting.delete(take)
}
// Each guided lab keeps its own run, so opening another lab loses nothing. A run can be large and the browser gives a
// site only a few megabytes, so the ones used longest ago are dropped.
const RUN = 'pl.lab.run.'
const RUNS = 'pl.lab.runs'
const KEPT = 6
export const runKey = (id) => RUN + id
export function keepRun(id) {
  const ids = [id, ...(read(RUNS) ?? []).filter((x) => x !== id)]
  for (const old of ids.slice(KEPT)) {
    localStorage.removeItem(runKey(old))
    localStorage.removeItem(marksKey(old))
  }
  write(RUNS, ids.slice(0, KEPT))
}

// The state of a lab as each step began, for the button that starts one step again: { [step index]: state }. It is kept
// on this device only, next to the run, and the earliest ones go first when it gets large.
const MARKS = 'pl.lab.marks.'
const MARKS_MAX = 700000
export const marksKey = (id) => MARKS + id
export const readMarks = (id) => {
  const marks = read(marksKey(id))
  return marks && typeof marks === 'object' && !Array.isArray(marks) ? marks : {}
}
export function writeMarks(id, marks) {
  const keep = { ...marks }
  let text = JSON.stringify(keep)
  for (const i of Object.keys(keep).map(Number).sort((a, b) => a - b)) {
    if (text.length <= MARKS_MAX) break
    delete keep[i]
    text = JSON.stringify(keep)
  }
  try {
    localStorage.setItem(marksKey(id), text)
  } catch {
    // storage full: the button then has no starting point for the steps after this one
  }
}

// states that came from another tab: they are saved already
export const fromElsewhere = new WeakSet()

// a save after each click would write a large text many times, so it waits until the clicks pause
export function useSaved(key, value) {
  const latest = useRef(value)
  latest.current = value
  // what this tab has already saved: a tab where nothing changed must not write over the work done in another one
  const written = useRef(value)
  useEffect(() => {
    if (written.current === value) return undefined
    if (fromElsewhere.has(value)) {
      written.current = value
      return undefined
    }
    const timer = setTimeout(() => {
      written.current = value
      write(key, value)
    }, 500)
    return () => clearTimeout(timer)
  }, [key, value])
  // leaving or reloading the page does not unmount: take what is still waiting, then write
  useEffect(() => {
    const save = () => {
      if (written.current === latest.current || fromElsewhere.has(latest.current)) return
      written.current = latest.current
      write(key, latest.current)
    }
    const leaving = () => {
      flushSync(() => waiting.forEach((take) => take()))
      save()
    }
    window.addEventListener('pagehide', leaving)
    return () => {
      window.removeEventListener('pagehide', leaving)
      save()
    }
  }, [key])
}
