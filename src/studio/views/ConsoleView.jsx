import { useEffect, useRef, useState } from 'react'
import { useStudio } from '../store.js'
import { UiIcon } from '../icons/StudioIcons.jsx'

export default function ConsoleView() {
  const { state, clearConsole, setRunning, log } = useStudio()
  const [lock, setLock] = useState(false)
  const box = useRef(null)
  const lines = state.consoleLines
  useEffect(() => {
    if (!lock && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [lines.length, lock])
  const app = state.project?.name ?? 'brightmart-orders'
  const stop = () => {
    setRunning(false)
    log('INFO', 'Application stopped')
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
        <span className="st-con-sub">
          {state.running ? `${app} [Mule Applications] <running>` : `${app} [Mule Applications] <terminated>`}
        </span>
      </div>
      <div className="st-con-lines" ref={box}>
        {lines.length === 0 && <div className="st-pv-empty">Console is clear.</div>}
        {lines.map((l) => (
          <div key={l.id} className={`st-con-line st-lvl-${l.level}`}>
            {l.level} {l.text}
          </div>
        ))}
      </div>
    </div>
  )
}
