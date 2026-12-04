// The "Configuration XML" tab: the text of a Mule file in a code editor with line numbers and XML colours.
// A transparent textarea sits over a coloured pre. Both use the same font and padding, and the pre follows the scroll.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { parseXml } from '../../flow/xml-parse.js'
import { useStudio } from '../store.js'
import { UiIcon } from '../icons/StudioIcons.jsx'
import { caretPosition, tokenizeXml } from './xml-tools.js'
import './xml.css'

export default function XmlEditor({ path }) {
  const { state, setFile, save, undo, redo, toggle } = useStudio()
  const text = state.project.files[path] ?? ''
  const areaRef = useRef(null)
  const preRef = useRef(null)
  const gutterRef = useRef(null)
  const pending = useRef(null) // the caret to set after the next render
  const [caret, setCaret] = useState({ line: 1, col: 1 })
  const [needle, setNeedle] = useState('')
  const [swap, setSwap] = useState('')
  const [exact, setExact] = useState(false)
  const findRef = useRef(null)
  useEffect(() => {
    if (state.find) findRef.current?.focus()
  }, [state.find])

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

  // Find/Replace: the places of the text to find, as { at }
  const hits = useMemo(() => {
    if (!needle) return []
    const hay = exact ? text : text.toLowerCase()
    const n = exact ? needle : needle.toLowerCase()
    const out = []
    for (let i = hay.indexOf(n); i >= 0; i = hay.indexOf(n, i + n.length)) out.push(i)
    return out
  }, [text, needle, exact])
  const select = (from, to) => {
    const a = areaRef.current
    if (!a) return
    a.focus()
    a.setSelectionRange(from, to)
    // the line of the hit is brought into view
    const line = text.slice(0, from).split('\n').length - 1
    a.scrollTop = Math.max(0, line * 18 - a.clientHeight / 2)
    follow()
    where()
  }
  const next = (back = false) => {
    if (!hits.length) return
    const a = areaRef.current
    const here = a ? (back ? a.selectionStart - 1 : a.selectionEnd) : 0
    const at = back ? ([...hits].reverse().find((h) => h <= here - needle.length + 1 && h < here) ?? hits.at(-1)) : (hits.find((h) => h >= here) ?? hits[0])
    select(at, at + needle.length)
  }
  const replaceOne = () => {
    const a = areaRef.current
    if (!a || !needle) return
    const sel = text.slice(a.selectionStart, a.selectionEnd)
    if ((exact ? sel : sel.toLowerCase()) === (exact ? needle : needle.toLowerCase()) && sel) {
      const s = a.selectionStart
      change(text.slice(0, s) + swap + text.slice(a.selectionEnd), s + swap.length)
    } else next()
  }
  const replaceAll = () => {
    if (!hits.length) return
    let out = ''
    let last = 0
    for (const h of hits) {
      out += text.slice(last, h) + swap
      last = h + needle.length
    }
    change(out + text.slice(last), 0)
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
      {state.find && (
        <div className="st-xml-find" role="search">
          <input
            ref={findRef}
            aria-label="Find"
            placeholder="Find"
            value={needle}
            onChange={(e) => setNeedle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                next(e.shiftKey)
              } else if (e.key === 'Escape') toggle('find')
            }}
          />
          <input aria-label="Replace with" placeholder="Replace with" value={swap} onChange={(e) => setSwap(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && toggle('find')} />
          <button type="button" onClick={() => next(true)} disabled={!hits.length} title="Previous (Shift+Enter)">Previous</button>
          <button type="button" onClick={() => next()} disabled={!hits.length} title="Next (Enter)">Next</button>
          <button type="button" onClick={replaceOne} disabled={!needle}>Replace</button>
          <button type="button" onClick={replaceAll} disabled={!hits.length}>Replace All</button>
          <label className="st-xml-find-case"><input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} /> Case sensitive</label>
          <span className="st-xml-find-count">{needle ? (hits.length ? `${hits.length} found` : 'Not found') : ''}</span>
          <button type="button" className="st-xml-find-x" aria-label="Close find" onClick={() => toggle('find')}>x</button>
        </div>
      )}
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
