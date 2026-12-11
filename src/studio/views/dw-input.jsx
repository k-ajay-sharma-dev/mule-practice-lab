// A text box that colours DataWeave while it is typed, as the expression fields of Studio do. The real input stays on
// top with see-through text (so the caret, selection and keyboard work as usual) and a coloured copy is drawn behind it.
import { useRef } from 'react'
import { BUILTINS, KEYWORDS } from '../../editor/dataweave.js'
import './dw-input.css'

const KEY = new Set(KEYWORDS)
const FUNCTIONS = new Set(BUILTINS)
// the parts of the message every expression reads from
const ROOTS = new Set(['payload', 'attributes', 'vars', 'error', 'message', 'correlationId', 'authentication', 'flow', 'app', 'mule', 'server', 'p'])
const PART = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(\b\d+(?:\.\d+)?\b)|(\$+\w*|[A-Za-z_]\w*)|(:[A-Za-z_]\w*)|(->|\+\+|--|~=|==|!=|>=|<=|[=<>+\-*/!])/g

function colour(text) {
  const out = []
  let last = 0
  for (const m of text.matchAll(PART)) {
    const [all, comment, string, number, word, , operator] = m
    let kind = comment ? 'comment' : string ? 'string' : number ? 'number' : operator ? 'operator' : null
    if (word) kind = KEY.has(word) ? 'keyword' : ROOTS.has(word) || word.startsWith('$') ? 'root' : FUNCTIONS.has(word) ? 'function' : null
    if (!kind) continue
    if (m.index > last) out.push(text.slice(last, m.index))
    out.push(<span key={m.index} className={`dw-${kind}`}>{all}</span>)
    last = m.index + all.length
  }
  out.push(text.slice(last))
  return out
}

// <DwInput> takes what <input> takes; <DwInput area> what <textarea> takes
// colours={false} is the same box as plain text, so the input is not replaced (and keeps the focus) when fx goes on or off
export function DwInput({ area = false, colours = true, value, ...props }) {
  const behind = useRef(null)
  const Tag = area ? 'textarea' : 'input'
  const text = String(value ?? '')
  const scroll = (e) => {
    behind.current.scrollTop = e.target.scrollTop
    behind.current.scrollLeft = e.target.scrollLeft
  }
  return (
    <span className={`dw-box${area ? ' is-area' : ''}${colours ? '' : ' is-plain'}`}>
      <span ref={behind} className="dw-behind" aria-hidden="true">
        {colours ? colour(text) : null}
        {area ? '\n' : null}
      </span>
      <Tag {...props} value={value} spellCheck={colours ? false : undefined} onScroll={scroll} />
    </span>
  )
}
