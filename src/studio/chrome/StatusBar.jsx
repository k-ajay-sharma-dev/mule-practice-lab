import { useEffect, useState } from 'react'
import { useActions } from './actions.js'
import './chrome.css'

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

// As sparse as the real one: it is empty until there is something to say (cursor of a text editor, a running
// application, a breakpoint), which Studio writes at the right end.
export default function StatusBar() {
  const a = useActions()
  const { state } = a
  const cursor = useCursor(`${state.active}|${state.views[state.active] ?? ''}`)
  const runLabel = state.runMode === 'debug' ? 'Running (debug)' : 'Running'
  return (
    <div className="st-statusbar">
      <span className="st-sb-grow" />
      {cursor && (
        <span className="st-sb-cell" title="Cursor position">
          {cursor.line} : {cursor.col}
        </span>
      )}
      {state.session && <span className="st-sb-cell st-sb-paused">Paused at a breakpoint</span>}
      {state.running && (
        <button type="button" className="st-sb-cell st-sb-btn" title="Click to stop the application" aria-label={`${runLabel}. Stop the application`} onClick={a.stop}>
          <span className="st-sb-dot is-on" />
          {runLabel} {state.project.name}
        </button>
      )}
      <span className="st-tb-grip" aria-hidden="true" />
    </div>
  )
}
