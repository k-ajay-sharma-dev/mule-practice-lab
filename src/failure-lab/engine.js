// Failure Lab simulator. A failure is data (see systems/sftp.js for the shape); this file runs it as a small clock:
// each tick the counters move by the rates of the current mode, and the Mule console prints the next line of that
// mode. The modes are
//   broken   the failure as it is in production
//   patched  after a quick fix that works: things recover, and if the quick fix only buys time (quick.relapse) the
//            failure comes back after that many ticks
//   fixed    after the permanent change to the flow or the configuration is deployed. A few ticks later the same
//            trouble happens again (retest) and the app now handles it.
// Everything is a pure function, so scripts/check-failure-sim.js plays every failure the same way the page does.

import { noteFailureTime, readSolvedFailures, writeSolvedFailures } from '../store/failures.js'

export const MODES =['broken', 'patched', 'fixed']
export const SEVERITY = {
  P1: 'P1: down, nothing flows',
  P2: 'P2: data is wrong, lost or late',
  P3: 'P3: works, but costly or noisy',
}
const BASE = Date.UTC(2026, 10, 3, 2, 0, 0) // the night run of Tue 3 Nov 2026, 02:00
const TICK_MS = 15000 // one tick is 15 seconds of the night

const pad = (n, w = 2) => String(n).padStart(w, '0')
export function clockText(tick) {
  const d = new Date(BASE + tick * TICK_MS)
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad((tick * 137) % 1000, 3)}`
}

// {n} is a running number (an order, a file, a message) and {id} a short event id made from it
const fill = (text, n) => text.replaceAll('{n}', String(1000 + n)).replaceAll('{id}', ((n * 2654435761) >>> 0).toString(16).slice(0, 8))

function emit(sim, lines) {
  const out = lines.map(([lvl, text], k) => ({ t: sim.tick, lvl, text: fill(text, sim.n + k) }))
  return { ...sim, n: sim.n + lines.length, log: [...sim.log, ...out].slice(-200) }
}

export function start(f) {
  const values = Object.fromEntries(f.metrics.map((m) => [m.id, m.start]))
  const sim = { mode: 'broken', tick: 0, n: 0, values, history: { 0: values }, log: [], quickTries: [], fixTries: [], relapseAt: null, fixedAt: null, retested: false, done: false, quickOk: false, diagnosed: false, wrong: 0, second: null, secondTries: [] }
  return emit(sim, f.logs.start ?? [])
}

// one tick of the clock
export function step(f, sim) {
  let s = { ...sim, tick: sim.tick + 1 }
  const values = {}
  for (const m of f.metrics) {
    const rate = m[s.mode] ?? 0
    const v = (s.values[m.id] ?? 0) + rate
    values[m.id] = Math.max(0, m.max != null ? Math.min(m.max, v) : v)
  }
  s.values = values
  const lines = f.logs[s.mode]
  if (lines?.length) s = emit(s, [lines[(s.tick - 1) % lines.length]])
  // a quick fix that only bought time runs out
  if (s.mode === 'patched' && s.relapseAt != null && s.tick >= s.relapseAt) {
    s = emit({ ...s, mode: 'broken', relapseAt: null }, f.quick.back ?? [['WARN', 'The failure is back: the quick fix did not remove the cause.']])
  }
  // after the permanent fix, the same trouble comes back once, and the app now handles it
  // (a counter can move once at that moment by its retest amount, such as a file parked in /error)
  if (s.mode === 'fixed' && !s.retested && s.tick >= s.fixedAt + 3) {
    const moved = Object.fromEntries(f.metrics.map((m) => [m.id, Math.max(0, s.values[m.id] + (m.retest ?? 0))]))
    // a failure with a second problem is not over yet: the next layer shows up as soon as the first one is handled
    s = emit({ ...s, values: moved, retested: true, done: !f.second, second: f.second ? 'cause' : null }, [...f.retest, ...(f.second?.log ?? [])])
  }
  return { ...s, history: { ...s.history, [s.tick]: s.values } }
}

// a quick fix: the right one recovers the app (for a while, if relapse is set), a wrong one only prints what it did
export function tryQuick(f, sim, i) {
  const o = f.quick.options[i]
  if (sim.quickTries.includes(i) || sim.mode === 'fixed') return sim
  let s = { ...sim, quickTries: [...sim.quickTries, i] }
  s = emit(s, o.log ?? [])
  if (!o.ok) return { ...s, wrong: (s.wrong ?? 0) + 1 }
  return { ...s, quickOk: true, mode: 'patched', relapseAt: f.quick.relapse ? s.tick + f.quick.relapse : null }
}

// the root cause question: a wrong answer counts as a wrong try, the right one opens the fixes
export const tryDiagnose = (sim, ok) => (sim.diagnosed ? sim : ok ? { ...sim, diagnosed: true } : { ...sim, wrong: (sim.wrong ?? 0) + 1 })

// the second problem: first name it, then change the flow or the configuration for it. A wrong answer is a wrong try.
export function trySecondCause(f, sim, i) {
  if (sim.second !== 'cause' || sim.secondTries.includes(`c${i}`)) return sim
  const s = { ...sim, secondTries: [...sim.secondTries, `c${i}`] }
  return f.second.causes[i].ok ? { ...s, second: 'fix' } : { ...s, wrong: (s.wrong ?? 0) + 1 }
}
export function trySecondFix(f, sim, i) {
  if (sim.second !== 'fix' || sim.secondTries.includes(`f${i}`)) return sim
  const o = f.second.fix[i]
  const s = { ...sim, secondTries: [...sim.secondTries, `f${i}`] }
  if (!o.ok) return emit({ ...s, wrong: (s.wrong ?? 0) + 1 }, o.log ?? [])
  return emit({ ...s, second: 'done', done: true }, [...DEPLOY, ...(f.second.deployed ?? [['INFO', 'The second change is live. The new trouble is gone.']])])
}

export const DEPLOY = [
  ['INFO', 'Deploying the new version of the application...'],
  ['INFO', 'Application redeployed. Started app, flows running.'],
]

// the permanent fix: the right change is deployed and the failure is gone; a wrong one is refused with its reason
export function tryPermanent(f, sim, i) {
  const o = f.permanent.options[i]
  if (sim.mode === 'fixed' || sim.fixTries.includes(i)) return sim
  const s = { ...sim, fixTries: [...sim.fixTries, i] }
  if (!o.ok) return { ...s, wrong: (s.wrong ?? 0) + 1 }
  return emit({ ...s, mode: 'fixed', fixedAt: s.tick, relapseAt: null }, [...DEPLOY, ...(f.logs.deployed ?? [])])
}

// A guided failure has its fix typed into the real file (guide.edit): fields to fill in. checkEdit says which field is right.
export const checkEdit = (f, values) => Object.entries(f.guide.edit.fields).map(([id, fld]) => ({ id, ok: Boolean(fld.accept(String(values[id] ?? '').trim())), note: fld.note }))
export function tryEdit(f, sim, values) {
  if (sim.mode === 'fixed') return sim
  const bad = checkEdit(f, values).some((r) => !r.ok)
  const s = { ...sim, edits: (sim.edits ?? 0) + 1 }
  if (bad) return emit({ ...s, wrong: (s.wrong ?? 0) + 1 }, f.guide.edit.wrongLog ?? [])
  return emit({ ...s, mode: 'fixed', fixedAt: s.tick, relapseAt: null }, [...DEPLOY, ...(f.logs.deployed ?? [])])
}

// the failures solved, kept in fl.solved (store/failures.js). The write goes through writeLocal, so the sidebar count
// and the points update at once and cloud sync carries it. Returns true the first time a failure is solved.
export function solvedIds() {
  return new Set(readSolvedFailures())
}
export function markSolved(id) {
  const ids = readSolvedFailures()
  if (ids.includes(id)) return false
  noteFailureTime(id)
  writeSolvedFailures([...ids, id]) // storage may be off: the lab still works, it only forgets
  return true
}
