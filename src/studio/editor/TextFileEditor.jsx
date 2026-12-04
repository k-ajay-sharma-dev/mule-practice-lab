// A plain code editor: line number gutter, monospace text, a textarea on top.
import { useRef } from 'react'
import { useStudio } from '../store.js'

export default function TextFileEditor({ path }) {
  const { state, setFile, save } = useStudio()
  const gutter = useRef(null)
  const area = useRef(null)
  const text = state.project.files[path] ?? ''
  const lines = text.split('\n').length

  const sync = () => {
    if (gutter.current && area.current) gutter.current.scrollTop = area.current.scrollTop
  }

  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      save([path])
      return
    }
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      const el = e.target
      const { selectionStart: a, selectionEnd: b } = el
      const next = el.value.slice(0, a) + '  ' + el.value.slice(b)
      setFile(path, next)
      requestAnimationFrame(() => {
        if (area.current) area.current.selectionStart = area.current.selectionEnd = a + 2
      })
    }
  }

  const numbers = []
  for (let i = 1; i <= lines; i++) numbers.push(i)

  return (
    <div className="st-ed-text">
      <div className="st-ed-gutter" ref={gutter} aria-hidden="true">
        <div className="st-ed-gutter-inner">{numbers.join('\n')}</div>
      </div>
      <textarea
        ref={area}
        className="st-ed-area"
        value={text}
        spellCheck={false}
        wrap="off"
        autoCapitalize="off"
        autoCorrect="off"
        aria-label={path}
        onChange={(e) => setFile(path, e.target.value)}
        onScroll={sync}
        onKeyDown={onKeyDown}
      />
    </div>
  )
}
