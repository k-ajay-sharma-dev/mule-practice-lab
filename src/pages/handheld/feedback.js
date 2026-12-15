// The sounds and buzz of the scanner: a short high beep for a good scan, a rising pair when a task is done, a low
// double buzz for an error (a picker hears it without looking at the screen).
import { viaApi } from '../../lab/brightmart-shop.js'
import { useEffect } from 'react'
import { finishDeploys } from '../../lab/platform.js'
import { saveConsoleNow, useOpenConsole, useSaveConsole } from '../anypoint/OpenConsole.jsx'

const TONES = {
  ok: { wave: 'sine', notes: [[1760, 0.07]], buzz: 30 },
  done: { wave: 'sine', notes: [[1320, 0.08], [1980, 0.12]], buzz: [30, 40, 30] },
  error: { wave: 'square', notes: [[330, 0.16], [220, 0.24]], buzz: [140, 70, 140] },
  warn: { wave: 'triangle', notes: [[880, 0.12], [660, 0.12]], buzz: 80 },
}

let audio = null
export function beep(kind, sound = true) {
  const tone = TONES[kind] ?? TONES.ok
  try {
    navigator.vibrate?.(tone.buzz)
  } catch {
    // no vibration on this device
  }
  if (!sound) return
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return
    audio ??= new Ctx()
    let t = audio.currentTime + 0.01
    for (const [freq, length] of tone.notes) {
      const osc = audio.createOscillator()
      const gain = audio.createGain()
      osc.type = tone.wave
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, t)
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.01)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + length)
      osc.connect(gain).connect(audio.destination)
      osc.start(t)
      osc.stop(t + length + 0.02)
      t += length + 0.04
    }
  } catch {
    // audio blocked until the first tap: the screen still flashes
  }
}

const STARTING_MS = 6000

// The practice environment the other Brightmart apps use, shared across tabs. run(fn, ...args) posts one action of the
// engine and keeps its new state when it went through.
export function useWarehouse() {
  const [state, setState] = useOpenConsole()
  useSaveConsole(state)
  // an app started from another tab comes up, also when no console page is open to finish it
  const starting = state.apps.some((a) => a.status === 'Starting')
  useEffect(() => {
    if (!starting) return undefined
    const timer = setTimeout(() => setState(finishDeploys), STARTING_MS)
    return () => clearTimeout(timer)
  }, [starting, setState])
  // on the newest state (setState of the shared console runs the updater at once, so the result is there to return)
  const run = (fn, ...args) => {
    let result = null
    setState((s) => {
      result = fn(s, ...args)
      return result.ok ? viaApi(s, result.state, 'handheld') : s
    })
    if (result.ok) saveConsoleNow()
    return result
  }
  // update(fn: state => state) on the newest state, saved at once (the sign-in audit uses it)
  const update = (fn) => {
    setState(fn)
    saveConsoleNow()
  }
  return { state, run, update }
}
