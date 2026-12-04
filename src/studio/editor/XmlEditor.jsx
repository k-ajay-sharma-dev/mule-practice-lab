// The "Configuration XML" tab: the text of a Mule file in a code editor with line numbers and XML colours.
// A transparent textarea sits over a coloured pre. Both use the same font and padding, and the pre follows the scroll.
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { parseXml } from '../../flow/xml-parse.js'
import { useStudio } from '../store.js'
import { UiIcon } from '../icons/StudioIcons.jsx'
import { caretPosition, tokenizeXml } from './xml-tools.js'
import './xml.css'

export default function XmlEditor({ path }) {
  const { state, setFile, save, undo, redo } = useStudio()
  const text = state.project.files[path] ?? ''
  const areaRef = useRef(null)
  const preRef = useRef(null)
  const gutterRef = useRef(null)
  const pending = useRef(null) // the caret to set after the next render
  const [caret, setCaret] = useState({ line: 1, col: 1 })

  const tokens = useMemo(() => tokenizeXml(text), [text])
  const lines = useMemo(() => text.split('\n').length, [text])
  const problem = useMemo(() => {
    try {
      parseXml(text)
      return ''
    } catch (e) {
      return e.message
    }
  }, [text])

  const follow = () => {
    const a = areaRef.current
    if (!a) return
    if (preRef.current) preRef.current.style.transform = `translate(${-a.scrollLeft}px, ${-a.scrollTop}px)`
    if (gutterRef.current) gutterRef.current.style.transform = `translateY(${-a.scrollTop}px)`
  }
  useLayoutEffect(() => {
    const a = areaRef.current
    if (pending.current !== null && a) {
      a.selectionStart = a.selectionEnd = pending.current
      pending.current = null
    }
    follow()
  })

  const where = () => {
    const a = areaRef.current
    if (a) setCaret(caretPosition(a.value, a.selectionStart))
  }
  const change = (value, at) => {
    pending.current = at
    setFile(path, value)
  }

  const onKeyDown = (e) => {
    const a = e.currentTarget
    const { selectionStart: s, selectionEnd: en, value } = a
    if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
      // the text is the project's: Undo and Redo go through the history of the project, with the canvas edits
      e.preventDefault()
      if (e.key.toLowerCase() === 'y' || e.shiftKey) redo()
      else undo()
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      save([path])
    } else if (e.key === 'Tab') {
      e.preventDefault()
      if (e.shiftKey) {
        const ls = value.lastIndexOf('\n', s - 1) + 1
        const lead = /^ {1,2}/.exec(value.slice(ls))?.[0].length ?? 0
        if (lead) change(value.slice(0, ls) + value.slice(ls + lead), Math.max(ls, s - lead))
      } else change(`${value.slice(0, s)}  ${value.slice(en)}`, s + 2)
    } else if (e.key === 'Enter' && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault()
      const ls = value.lastIndexOf('\n', s - 1) + 1
      const indent = /^[ \t]*/.exec(value.slice(ls, s))[0]
      change(`${value.slice(0, s)}\n${indent}${value.slice(en)}`, s + 1 + indent.length)
    }
  }

  return (
    <div className="st-xml-editor">
      <div className="st-xml-code">
        <div className="st-xml-gutter" aria-hidden="true">
          <div ref={gutterRef} className="st-xml-gutter-in">
            {Array.from({ length: lines }, (_, i) => (
              <div key={i} className={i + 1 === caret.line ? 'is-current' : ''}>
                {i + 1}
              </div>
            ))}
          </div>
        </div>
        <div className="st-xml-surface">
          <pre ref={preRef} className="st-xml-pre" aria-hidden="true">
            {tokens.map(([kind, s], i) => (kind === 'text' ? s : <span key={i} className={`st-x-${kind}`}>{s}</span>))}
            {'\n '}
          </pre>
          <textarea
            ref={areaRef}
            className="st-xml-area"
            value={text}
            wrap="off"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            aria-label={`Configuration XML of ${path}`}
            onChange={(e) => {
              setFile(path, e.target.value)
              setCaret(caretPosition(e.target.value, e.target.selectionStart))
            }}
            onKeyDown={onKeyDown}
            onKeyUp={where}
            onClick={where}
            onSelect={where}
            onScroll={follow}
          />
        </div>
      </div>
      {problem && (
        <div className="st-xml-problem" role="alert">
          <UiIcon name="error" size={14} />
          <span>{problem}</span>
        </div>
      )}
      <div className="st-xml-status">
        <span>
          Line {caret.line}, Column {caret.col}
        </span>
        <span>XML</span>
      </div>
    </div>
  )
}
