import { useEffect, useState } from 'react'
import { useActions } from './actions.js'
import { STUDIO_VERSION, MULE_VERSION } from './Dialogs.jsx'
import './chrome.css'

const MAX = 512
const AREA = '.st-xml-area, .st-ed-area'

// The Line and Column of the text editor that is open: read from the textarea itself.
function useCursor(active) {
  const [at, setAt] = useState(null)
  useEffect(() => {
    const read = () => {
      const el = document.querySelector(AREA)
      if (!el) return setAt(null)
      const before = el.value.slice(0, el.selectionStart)
      const next = { line: before.split('\n').length, col: el.selectionStart - (before.lastIndexOf('\n') + 1) + 1 }
      setAt((p) => (p && p.line === next.line && p.col === next.col ? p : next))
    }
    read()
    document.addEventListener('selectionchange', read)
    document.addEventListener('keyup', read)
    document.addEventListener('mouseup', read)
    document.addEventListener('input', read)
    const timer = setInterval(read, 700)
    return () => {
      document.removeEventListener('selectionchange', read)
      document.removeEventListener('keyup', read)
      document.removeEventListener('mouseup', read)
      document.removeEventListener('input', read)
      clearInterval(timer)
    }
  }, [active])
  return at
}

// The heap indicator of Eclipse: used of total memory. It moves a little, more when the application runs. Click: garbage collector.
function useMemory(running) {
  const [used, setUsed] = useState(128)
  useEffect(() => {
    const target = running ? 230 : 128
    const t = setInterval(() => setUsed((u) => Math.round(Math.max(96, Math.min(MAX - 40, u + (target - u) * 0.15 + (Math.random() - 0.5) * 10)))), 1500)
    return () => clearInterval(t)
  }, [running])
  return [used, () => setUsed(88)]
}

export default function StatusBar() {
  const a = useActions()
  const { state } = a
  const act = state.active
  const file = act ? act.split('/').pop() : null
  const sel = state.selected ? 'Component selected' : null
  const cursor = useCursor(`${act}|${state.views[act] ?? ''}`)
  const [used, gc] = useMemory(state.running)
  const runLabel = state.running ? (state.runMode === 'debug' ? 'Running (debug)' : 'Running') : 'Stopped'
  return (
    <div className="st-statusbar">
      <span className="st-sb-cell st-sb-grow" title={act ? `${state.project.name}/${act}` : undefined}>
        {file ? (
          <>
            {state.project.name}/{act}
            {state.dirty[act] ? ' | modified' : ''}
            {sel ? ` | ${sel}` : ''}
          </>
        ) : (
          state.project.name
        )}
      </span>
      {cursor && (
        <span className="st-sb-cell" title="Cursor position">
          Line {cursor.line}, Column {cursor.col}
        </span>
      )}
      <span className="st-sb-cell">Mule Server {MULE_VERSION} EE</span>
      <button
        type="button"
        className="st-sb-cell st-sb-btn"
        title={state.running ? 'Click to stop the application' : 'Click to run the application'}
        aria-label={`${runLabel}. ${state.running ? 'Stop' : 'Run'} the application`}
        onClick={() => (state.running ? a.stop() : a.run())}
      >
        <span className={`st-sb-dot${state.running ? ' is-on' : ''}`} />
        {runLabel}
      </button>
      {state.session && <span className="st-sb-cell st-sb-paused">Paused at a breakpoint</span>}
      <span className="st-sb-cell st-sb-mem" title="Heap memory. Click to run the garbage collector." onClick={gc} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && gc()}>
        <span className="st-sb-gauge" role="progressbar" aria-valuemin={0} aria-valuemax={MAX} aria-valuenow={used} aria-label="Memory">
          <span className="st-sb-gauge-fill" style={{ width: `${(used / MAX) * 100}%` }} />
          <span className="st-sb-gauge-text">
            {used}M of {MAX}M
          </span>
        </span>
      </span>
      <span className="st-sb-cell">Anypoint Studio {STUDIO_VERSION.replace(/\.0$/, '')}</span>
    </div>
  )
}
