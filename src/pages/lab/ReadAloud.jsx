// Read aloud for the guided labs: the browser's own voice (the Web Speech API), so it needs no server and costs
// nothing. The text is spoken one sentence at a time, because some voices stop after a long utterance.
import { useEffect, useRef, useState } from 'react'
import { Btn } from '../anypoint/parts.jsx'

const RATE_KEY = 'pl.readRate'
const RATES = [0.8, 1, 1.2, 1.5]
export const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'

function readRate() {
  try {
    const n = Number(localStorage.getItem(RATE_KEY))
    return RATES.includes(n) ? n : 1
  } catch {
    return 1
  }
}
function saveRate(n) {
  try {
    localStorage.setItem(RATE_KEY, String(n))
  } catch {
    // storage blocked: the speed lasts for this visit
  }
}

// The voices only say their name, not who speaks: these names are women's voices of Windows, macOS, Edge and Chrome.
const FEMALE = /zira|aria|jenny|michelle|sonia|libby|natasha|clara|emma|ava|samantha|victoria|karen|moira|tessa|fiona|susan|hazel|heera|serena|allison|female|woman/i
// An English woman's voice on this computer if there is one (it works offline and keeps the text in the browser), then
// one online, then any English voice.
function pickVoice() {
  const voices = window.speechSynthesis.getVoices().filter((v) => /^en\b|^en-/i.test(v.lang))
  const woman = voices.filter((v) => FEMALE.test(v.name))
  return woman.find((v) => v.localService) ?? woman[0] ?? voices.find((v) => v.localService && v.default) ?? voices.find((v) => v.localService) ?? voices[0] ?? null
}

// A long sentence in parts of at most 200 characters, cut after a comma when there is one past the middle (the pause of
// the voice falls where a reader pauses), else at the last space.
function chunks(text) {
  const out = []
  let rest = text
  while (rest.length > 200) {
    const head = rest.slice(0, 201)
    const comma = head.lastIndexOf(', ')
    const space = head.lastIndexOf(' ')
    const cut = comma >= 100 ? comma + 1 : space > 0 ? space : 200
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}

// sentences of at most about 200 characters, so no single utterance runs long
export function sentencesOf(text) {
  const clean = String(text ?? '')
    .replace(/[`*_#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return []
  // a sentence ends at . ! or ? before a space, so names like ines.park stay whole
  const parts = clean.split(/(?<=[.!?])\s+/)
  const out = []
  for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
    if (p.length <= 200) out.push(p)
    else out.push(...chunks(p))
  }
  return out
}

export function useSpeech() {
  const [speaking, setSpeaking] = useState(false)
  const [rate, setRateState] = useState(readRate)
  const run = useRef(0)
  useEffect(() => {
    if (!canSpeak) return undefined
    // the list of voices fills in after the page loads in some browsers
    const load = () => window.speechSynthesis.getVoices()
    load()
    window.speechSynthesis.addEventListener?.('voiceschanged', load)
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', load)
      run.current += 1
      window.speechSynthesis.cancel()
    }
  }, [])
  function stop() {
    run.current += 1
    if (canSpeak) window.speechSynthesis.cancel()
    setSpeaking(false)
  }
  // `onDone` runs when the whole text was read, not when it was stopped
  function speak(text, onDone) {
    if (!canSpeak) return
    stop()
    const parts = sentencesOf(text)
    if (!parts.length) return
    const mine = run.current
    const voice = pickVoice()
    setSpeaking(true)
    parts.forEach((part, i) => {
      const u = new SpeechSynthesisUtterance(part)
      if (voice) u.voice = voice
      u.lang = voice?.lang ?? 'en-US'
      u.rate = rate
      if (i === parts.length - 1)
        u.onend = () => {
          if (run.current !== mine) return
          setSpeaking(false)
          onDone?.()
        }
      u.onerror = () => run.current === mine && setSpeaking(false)
      window.speechSynthesis.speak(u)
    })
  }
  function setRate(n) {
    setRateState(n)
    saveRate(n)
  }
  return { speaking, speak, stop, rate, setRate }
}

// ---------- auto read ----------

const AUTO_KEY = 'pl.readAuto'
const FIRST_MS = 10000 // after the lab opens
const NEXT_MS = 5000 // after a step is done
const REPEAT_MS = 60000 // after the last reading of a step that is still not done
export function readAuto() {
  try {
    return localStorage.getItem(AUTO_KEY) !== 'off'
  } catch {
    return true
  }
}
export function saveAuto(on) {
  try {
    localStorage.setItem(AUTO_KEY, on ? 'on' : 'off')
  } catch {
    // storage blocked: the choice lasts for this visit
  }
}

// Reads the current step by itself: 10 seconds after the lab opens, 5 seconds after a step is done, and again a minute
// after each reading while the step is still not done. Stop ends the repeats of that step; the next step starts again.
// `intro` (the title and the scenario) comes first in the reading when the lab opens, not after a step or in a repeat.
// `step` is -1 when the lab is solved: if it was solved now, `lesson` is read once, 5 seconds later.
export function useAutoRead(speech, { lab, step, text, intro, lesson, on }) {
  const latest = useRef({ speech, text, intro, lesson })
  latest.current = { speech, text, intro, lesson }
  const last = useRef(null) // the lab and step of the last time this ran
  useEffect(() => {
    if (!canSpeak || !on) return undefined
    let timer
    let gone = false
    if (step < 0) {
      // solved while open, not opened already solved
      const now = last.current?.lab === lab && last.current.step >= 0
      last.current = { lab, step }
      if (!now) return undefined
      timer = setTimeout(() => !gone && latest.current.lesson && latest.current.speech.speak(latest.current.lesson), NEXT_MS)
      return () => {
        gone = true
        clearTimeout(timer)
      }
    }
    const read = () => {
      if (gone) return
      // a tab in the background waits for its next turn instead of talking
      if (document.hidden) {
        timer = setTimeout(read, REPEAT_MS)
        return
      }
      const { intro: first, text: now } = latest.current
      const opening = withIntro
      withIntro = false
      latest.current.speech.speak(opening && first ? `${first} ${now}` : now, () => {
        if (!gone) timer = setTimeout(read, REPEAT_MS)
      })
    }
    // 5 seconds only when a step of the same lab is now done; opening or reopening a lab waits 10
    const advanced = last.current?.lab === lab && step > last.current.step
    last.current = { lab, step }
    let withIntro = !advanced
    timer = setTimeout(read, advanced ? NEXT_MS : FIRST_MS)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [lab, step, on])
}

// The button and the speed. `text` is what to read now; `label` says what it is. `auto` and `onAuto` show the switch
// of the auto read.
export default function ReadAloud({ speech, text, label = 'Read aloud', auto, onAuto }) {
  if (!canSpeak) return null
  const { speaking, speak, stop, rate, setRate } = speech
  return (
    <span className="pl-read" role="group" aria-label="Read aloud">
      {speaking ? (
        <Btn kind="outline" className="pl-read-btn" onClick={stop} aria-label="Stop reading">
          ■ Stop
        </Btn>
      ) : (
        <Btn kind="outline" className="pl-read-btn" onClick={() => speak(text)} disabled={!text} title={label}>
          🔊 {label}
        </Btn>
      )}
      <select className="pl-read-rate" aria-label="Reading speed" value={rate} onChange={(e) => setRate(Number(e.target.value))}>
        {RATES.map((n) => (
          <option key={n} value={n}>
            {n}x
          </option>
        ))}
      </select>
      {onAuto && (
        <label className="pc-dim pl-read-auto" title="Reads the current step 10 seconds after the lab opens, 5 seconds after each step is done, and again every minute while it is not done">
          <input type="checkbox" checked={auto} onChange={(e) => onAuto(e.target.checked)} /> Auto read
        </label>
      )}
    </span>
  )
}
