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

// an English voice on this computer if there is one: it works offline and keeps the text in the browser
function pickVoice() {
  const voices = window.speechSynthesis.getVoices().filter((v) => /^en\b|^en-/i.test(v.lang))
  return voices.find((v) => v.localService && v.default) ?? voices.find((v) => v.localService) ?? voices[0] ?? null
}

// sentences of at most about 200 characters, so no single utterance runs long
export function sentencesOf(text) {
  const clean = String(text ?? '')
    .replace(/[`*_#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return []
  const parts = clean.match(/[^.!?]+[.!?]+(?=\s|$)|[^.!?]+$/g) ?? [clean]
  const out = []
  for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
    if (p.length <= 200) out.push(p)
    else out.push(...(p.match(/.{1,200}(?:,\s|\s|$)/g) ?? [p]).map((x) => x.trim()).filter(Boolean))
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
  function speak(text) {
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
      if (i === parts.length - 1) u.onend = () => run.current === mine && setSpeaking(false)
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

// The button and the speed. `text` is what to read now; `label` says what it is.
export default function ReadAloud({ speech, text, label = 'Read aloud' }) {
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
    </span>
  )
}
