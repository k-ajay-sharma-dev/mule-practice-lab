import { useEffect, useMemo, useRef, useState } from 'react'
import { useStudio } from '../store.js'
import { UiIcon } from '../icons/StudioIcons.jsx'

const pad = (n, w = 2) => String(n).padStart(w, '0')
// 2026-12-04 10:11:12,345 as the Mule log shows it
const stamp = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())},${pad(d.getMilliseconds(), 3)}`

const cell = (text, width) => ` ${text}`.padEnd(width).slice(0, width)
const BANNER_RULE = '*'.repeat(78)

// The deploy banner of the real Studio is a table: APPLICATION, DOMAIN and STATUS columns between rows of stars.
// The run writes it as plain lines; here they are laid out as the table.
function showText(l) {
  const app = /^\+ app '(.*)' \+ DEPLOYED$/.exec(l.text)
  if (app) return `*${cell(app[1], 36)}*${cell('default', 20)}*${cell('DEPLOYED', 18)}*`
  if (/^\+ Application\s+\+ Status\s+\+$/.test(l.text)) return `*${cell('- - + APPLICATION + - -', 36)}*${cell('- + DOMAIN + -', 20)}*${cell('- + STATUS + -', 18)}*`
  if (/^\*{10,}$/.test(l.text)) return BANNER_RULE
  return l.text
}

export default function ConsoleView() {
  const { state, clearConsole, setRunning, log } = useStudio()
  const [lock, setLock] = useState(false)
  const [times, setTimes] = useState(true)
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState('ALL')
  const [copied, setCopied] = useState(false)
  const box = useRef(null)
  const seen = useRef(new Map())
  const [startedAt, setStartedAt] = useState(null)
  const lines = state.consoleLines
  // a line gets its time the first time it is shown
  const stamped = useMemo(() => {
    const now = new Date()
    return lines.map((l) => {
      if (!seen.current.has(l.id)) seen.current.set(l.id, now)
      return { ...l, at: stamp(seen.current.get(l.id)), shown: showText(l) }
    })
  }, [lines])
  const q = query.trim().toLowerCase()
  const visible = stamped.filter((l) => (level === 'ALL' || l.level === level) && (!q || l.shown.toLowerCase().includes(q)))
  useEffect(() => {
    if (!lock && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [visible.length, lock])
  const app = state.project?.name ?? 'brightmart-orders'
  useEffect(() => {
    if (state.running) setStartedAt(new Date())
  }, [state.running])
  const stop = () => {
    setRunning(false)
    log('INFO', 'Application stopped')
  }
  // nothing was run yet: there is no console, as Eclipse says it
  const none = lines.length === 0 && !state.running && !startedAt
  const lineText = (l) => `${l.level.padEnd(5)} ${times ? `${l.at} ` : ''}${l.shown}`
  const copy = async () => {
    const text = (visible.length ? visible : stamped).map(lineText).join('\n')
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const area = document.createElement('textarea')
      area.value = text
      document.body.appendChild(area)
      area.select()
      document.execCommand('copy')
      area.remove()
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1200)
  }
  return (
    <div className="st-con">
      <div className="st-con-bar">
        <button className="st-vbtn" title="Terminate" disabled={!state.running} onClick={stop}>
          <UiIcon name="stop" size={14} />
        </button>
        <button className="st-vbtn" title="Clear Console" onClick={clearConsole}>
          <UiIcon name="clear" size={14} />
        </button>
        <button className="st-vbtn" data-on={lock} title="Scroll Lock" aria-pressed={lock} onClick={() => setLock(!lock)}>
          Scroll lock
        </button>
        <button className="st-vbtn" data-on={times} title="Show the time of each line" aria-pressed={times} onClick={() => setTimes(!times)}>
          Time
        </button>
        <button className="st-vbtn" title="Copy the lines to the clipboard" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        <select className="st-con-level" aria-label="Log level" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="ALL">All levels</option>
          <option value="ERROR">Error</option>
          <option value="WARN">Warn</option>
          <option value="INFO">Info</option>
          <option value="DEBUG">Debug</option>
        </select>
        <input className="st-pv-filter" placeholder="Filter" aria-label="Filter the console" value={query} onChange={(e) => setQuery(e.target.value)} />
        {!none && <span className="st-con-sub">
          {state.running ? `${app} [Mule Applications] <running>` : `${app} [Mule Applications] <terminated>`}
          {startedAt ? ` (${stamp(startedAt).slice(0, 19)})` : ''}
        </span>}
      </div>
      <div className="st-con-lines" ref={box}>
        {none && <div className="st-pv-empty">No consoles to display at this time.</div>}
        {lines.length > 0 && visible.length === 0 && <div className="st-pv-empty">No line matches the filter.</div>}
        {visible.map((l) => (
          <div key={l.id} className={`st-con-line st-lvl-${l.level}`}>
            <span className="st-con-level-tag">{l.level.padEnd(5)}</span> {times && <span className="st-con-time">{l.at} </span>}
            {l.shown}
          </div>
        ))}
      </div>
    </div>
  )
}
