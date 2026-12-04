// The Transform Message editor of Studio, as the real one is laid out: the Input tree on the left, the DataWeave code
// (line numbers, colours) in the middle with its Output toolbar, and a Preview of what the script gives on a sample payload.
// The script is the component's `script`; the sample payload only lives here, as the "Context" of the real editor does.
import { useMemo, useRef, useState } from 'react'
import { evalScript, render } from '../../sim/dw/index.js'
import { tokenize } from '../../editor/highlight.js'
import { useStudio } from '../store.js'

const FORMATS = ['application/json', 'application/xml', 'application/csv', 'application/java', 'text/plain']
const SAMPLE = '{\n  "id": 1001,\n  "customer": { "name": "Ada Lovelace", "email": "ada@example.com" },\n  "lines": [\n    { "sku": "A-1", "qty": 2, "price": 9.5 },\n    { "sku": "B-7", "qty": 1, "price": 20 }\n  ]\n}'

const typeOf = (v) => (Array.isArray(v) ? 'Array' : v === null ? 'Null' : typeof v === 'object' ? 'Object' : typeof v === 'number' ? 'Number' : typeof v === 'boolean' ? 'Boolean' : 'String')

// the fields of the sample as rows of a tree: { path, label, type, depth }
function rowsOf(value, path, depth, open, out = []) {
  if (value && typeof value === 'object') {
    const entries = Array.isArray(value) ? (value.length ? [['0', value[0]]] : []) : Object.entries(value)
    for (const [k, v] of entries) {
      const p = Array.isArray(value) ? `${path}[0]` : `${path}.${k}`
      const label = Array.isArray(value) ? `${path.split('.').pop()}[0]` : k
      const branch = v && typeof v === 'object'
      out.push({ path: p, label: Array.isArray(value) ? '[0]' : label, type: typeOf(v), depth, branch })
      if (branch && open[p] !== false) rowsOf(v, p, depth + 1, open, out)
    }
  }
  return out
}

function outputLine(script) {
  return /^\s*output\s+(\S+)/m.exec(script)?.[1] ?? 'application/json'
}
function withFormat(script, mime) {
  if (/^\s*output\s+\S+/m.test(script)) return script.replace(/^(\s*output\s+)\S+/m, `$1${mime}`)
  return script.replace(/^(\s*%dw\s*[\d.]+\s*)$/m, `$1\noutput ${mime}`)
}

function Code({ value, onChange, taRef }) {
  const preRef = useRef(null)
  const gutRef = useRef(null)
  const tokens = useMemo(() => tokenize(value, 'dataweave'), [value])
  const lines = value.split('\n').length
  const follow = (e) => {
    const a = e.currentTarget
    if (preRef.current) preRef.current.style.transform = `translate(${-a.scrollLeft}px, ${-a.scrollTop}px)`
    if (gutRef.current) gutRef.current.style.transform = `translateY(${-a.scrollTop}px)`
  }
  const onKeyDown = (e) => {
    const a = e.currentTarget
    if (e.key === 'Tab') {
      e.preventDefault()
      const s = a.selectionStart
      onChange(`${a.value.slice(0, s)}  ${a.value.slice(a.selectionEnd)}`, s + 2)
    } else if (e.key === 'Enter' && !e.ctrlKey) {
      e.preventDefault()
      const s = a.selectionStart
      const ls = a.value.lastIndexOf('\n', s - 1) + 1
      const indent = /^[ \t]*/.exec(a.value.slice(ls, s))[0]
      onChange(`${a.value.slice(0, s)}\n${indent}${a.value.slice(a.selectionEnd)}`, s + 1 + indent.length)
    }
  }
  return (
    <div className="st-tm-code">
      <div className="st-tm-gutter" aria-hidden="true">
        <div ref={gutRef}>
          {Array.from({ length: lines }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
      </div>
      <div className="st-tm-surface">
        <pre ref={preRef} className="st-tm-pre" aria-hidden="true">
          {tokens.map((t, i) => (
            <span key={i} className={`st-dw-${t.kind}`}>{t.text}</span>
          ))}
          {'\n'}
        </pre>
        <textarea
          ref={taRef}
          className="st-tm-area"
          aria-label="DataWeave script"
          spellCheck={false}
          value={value}
          onScroll={follow}
          onKeyDown={onKeyDown}
          onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
        />
      </div>
    </div>
  )
}

export default function TransformEditor({ item, onPatch }) {
  const { state, setView } = useStudio()
  const cfg = item.config ?? {}
  const script = cfg.script ?? ''
  const taRef = useRef(null)
  const caret = useRef(null)
  const [sample, setSample] = useState(SAMPLE)
  const [preview, setPreview] = useState(true)
  const [side, setSide] = useState('Input')
  const [open, setOpen] = useState({})

  const parsed = useMemo(() => {
    try {
      return { value: JSON.parse(sample), error: '' }
    } catch (e) {
      return { value: null, error: e.message }
    }
  }, [sample])
  const rows = useMemo(() => (parsed.value ? rowsOf(parsed.value, 'payload', 1, open) : []), [parsed, open])
  const result = useMemo(() => {
    if (!preview) return null
    if (parsed.error) return { error: `The sample payload is not JSON: ${parsed.error}` }
    try {
      const r = evalScript(script, { payload: parsed.value, attributes: {}, vars: {}, properties: {}, flowName: 'flow' })
      return { text: render(r.value, r.mime), mime: r.mime }
    } catch (e) {
      return { error: String(e.message ?? e) }
    }
  }, [preview, script, parsed])

  const change = (value, at) => {
    caret.current = at
    onPatch({ script: value })
    requestAnimationFrame(() => {
      const a = taRef.current
      if (a && caret.current !== null) a.selectionStart = a.selectionEnd = caret.current
      caret.current = null
    })
  }
  // double-click a field of the Input: its reference goes into the script at the caret
  const insert = (ref) => {
    const a = taRef.current
    // where the caret is; before the editor was ever clicked, at the end of the script (not before the %dw header)
    const live = a && document.activeElement === a
    const s = live ? a.selectionStart : script.length
    const e = live ? a.selectionEnd : s
    change(script.slice(0, s) + ref + script.slice(e), s + ref.length)
    a?.focus()
  }
  const mime = outputLine(script)
  const target = cfg.target ?? 'payload'

  return (
    <div className="st-tm">
      <div className="st-tm-side">
        <div className="st-tm-sidetabs" role="tablist">
          {['Input', 'Context'].map((t) => (
            <button key={t} role="tab" aria-selected={side === t} data-on={side === t} onClick={() => setSide(t)}>{t}</button>
          ))}
        </div>
        {side === 'Input' ? (
          <div className="st-tm-tree" role="tree">
            <div className="st-tm-row st-tm-top" onDoubleClick={() => insert('payload')} title="Double-click to use it in the script">
              <b>Payload</b> <i>: {parsed.value ? typeOf(parsed.value) : 'Any'}</i>
            </div>
            {rows.map((r) => (
              <div
                key={r.path}
                role="treeitem"
                className="st-tm-row"
                style={{ paddingLeft: 8 + r.depth * 14 }}
                onClick={() => r.branch && setOpen({ ...open, [r.path]: open[r.path] === false })}
                onDoubleClick={() => insert(r.path)}
                title={`Double-click to use ${r.path} in the script`}
              >
                <span className="st-tm-tri">{r.branch ? (open[r.path] === false ? '▸' : '▾') : ''}</span>
                {r.label} <i>: {r.type}</i>
              </div>
            ))}
            <div className="st-tm-row st-tm-top">Variables</div>
            <div className="st-tm-row st-tm-top">Attributes <i>: Object</i></div>
          </div>
        ) : (
          <div className="st-tm-ctx">
            <label htmlFor="st-tm-sample">Sample payload (JSON)</label>
            <textarea id="st-tm-sample" spellCheck={false} value={sample} onChange={(e) => setSample(e.target.value)} />
            {parsed.error && <div className="st-tm-bad">{parsed.error}</div>}
          </div>
        )}
      </div>
      <div className="st-tm-main">
        <div className="st-tm-bar">
          <span className="st-tm-lbl">Output</span>
          <select aria-label="Output to" value={target} onChange={(e) => onPatch({ target: e.target.value })}>
            <option value="payload">Payload</option>
            <option value="variable">Variable</option>
          </select>
          {target === 'variable' && (
            <input aria-label="Variable name" placeholder="variable name" value={cfg.variableName ?? ''} onChange={(e) => onPatch({ variableName: e.target.value })} />
          )}
          <select aria-label="Output format" value={FORMATS.includes(mime) ? mime : ''} onChange={(e) => onPatch({ script: withFormat(script, e.target.value) })}>
            {!FORMATS.includes(mime) && <option value="">{mime}</option>}
            {FORMATS.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
          <span className="st-tm-grow" />
          <button type="button" className="st-tm-prev" data-on={preview} aria-pressed={preview} onClick={() => setPreview(!preview)}>
            Preview
          </button>
        </div>
        <div className="st-tm-split" data-preview={preview}>
          <Code value={script} onChange={change} taRef={taRef} />
          {preview && (
            <div className="st-tm-out" aria-label="Preview">
              <div className="st-tm-outhead">Preview <i>{result?.mime ?? ''}</i></div>
              {result?.error ? <pre className="st-tm-bad">{result.error}</pre> : <pre>{result?.text}</pre>}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
