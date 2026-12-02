// Pausing a timed exam or interview round. The session keeps the time already spent paused (pausedMs) and, while a
// pause is on, when it began (pausedAt). Everything is wall-clock times saved in the session, so a pause started on one
// device shows on another after a sync, and a sleeping tab cannot stretch the clock.

export const pausedMs = (s, now = Date.now()) => (s.pausedMs ?? 0) + (s.pausedAt ? Math.max(0, now - Date.parse(s.pausedAt)) : 0)

// when the time runs out: the time limit after the start, moved on by every pause
export const endMs = (s, now = Date.now()) => Date.parse(s.startedIso) + s.minutes * 60000 + pausedMs(s, now)

// the clock of the round itself: wall time less the paused time, for time spent on each problem
export const workNow = (s, now = Date.now()) => now - pausedMs(s, now)

// minutes the round really took, without the pauses
export const minutesWorked = (s) => (Date.parse(s.finishedIso) - Date.parse(s.startedIso) - (s.pausedMs ?? 0)) / 60000

// a stored session's pause fields, checked: a bad value would stop the clock for good or make it NaN
export function cleanPause(s) {
  const ms = Number.isFinite(s.pausedMs) && s.pausedMs >= 0 ? s.pausedMs : 0
  const at = typeof s.pausedAt === 'string' && !isNaN(Date.parse(s.pausedAt)) ? s.pausedAt : null
  return { ...s, allowPause: s.allowPause === true, pausedMs: ms, pausedAt: at }
}

export const pauseSession = (s) => (s.pausedAt ? s : { ...s, pausedAt: new Date().toISOString(), pauses: (s.pauses ?? 0) + 1 })
export const resumeSession = (s) => (s.pausedAt ? { ...s, pausedMs: pausedMs(s), pausedAt: null } : s)

// The setup choice is kept for the next round, in this browser only.
const ALLOW_KEY = 'pl.pause.allow'
export function readAllowPause() {
  try {
    return localStorage.getItem(ALLOW_KEY) === 'on'
  } catch {
    return false
  }
}
export function saveAllowPause(on) {
  try {
    localStorage.setItem(ALLOW_KEY, on ? 'on' : 'off')
  } catch {
    // storage blocked: the choice lasts for this visit
  }
}
