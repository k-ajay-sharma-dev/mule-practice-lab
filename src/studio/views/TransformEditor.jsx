// The Transform Message editor of Studio, as the real one is laid out: the Input tree on the left, the DataWeave code
// (line numbers, colours) in the middle with its Output toolbar, and a Preview of what the script gives on a sample payload.
// The script is the component's `script`; the sample payload only lives here, as the "Context" of the real editor does.
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { evalScript, render } from '../../sim/dw/index.js'
import { mappingsOf } from './transform-map.js'
import { tokenize } from '../../editor/highlight.js'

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

// a pane width the learner drags, remembered for the next time
function useWidth(key, initial) {
  const [width, setWidth] = useState(() => Number(localStorage.getItem(key)) || initial)
  const set = (w) => {
    localStorage.setItem(key, String(Math.round(w)))
    setWidth(w)
  }
  return [width, set]
}

// the divider between two panes: dir is 1 for the pane on its left, -1 for the pane on its right
function Divider({ label, width, dir, onWidth, min = 90 }) {
  const start = (e) => {
    e.preventDefault()
    const el = e.currentTarget
    const x = e.clientX
    const room = el.parentElement.clientWidth - 160
    const move = (ev) => onWidth(Math.max(min, Math.min(room, width + dir * (ev.clientX - x))))
    const stop = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('lostpointercapture', stop)
    }
    el.setPointerCapture(e.pointerId)
    el.addEventListener('pointermove', move)
    el.addEventListener('lostpointercapture', stop)
  }
  const keys = (e) => {
    const step = e.key === 'ArrowRight' ? 20 : e.key === 'ArrowLeft' ? -20 : 0
    if (step) onWidth(Math.max(min, width + dir * step))
  }
  return <div className="st-tm-divider" role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0} onPointerDown={start} onKeyDown={keys} />
}

export default function TransformEditor({ item, onPatch }) {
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
    if (parsed.error) return { error: `The sample payload is not JSON: ${parsed.error}` }
    try {
      const r = evalScript(script, { payload: parsed.value, attributes: {}, vars: {}, properties: {}, flowName: 'flow' })
      return { text: render(r.value, r.mime), mime: r.mime, value: r.value }
    } catch (e) {
      return { error: String(e.message ?? e) }
    }
  }, [script, parsed])

  // The Output tree (what the script gives) and the lines from the Input fields to the Output fields they feed
  const [map, setMap] = useState(false)
  // Input and Preview start narrow so the code has the room; the Mapping view needs two trees side by side
  const [inW, setInW] = useWidth('studio-tm-input', 160)
  const [mapW, setMapW] = useWidth('studio-tm-mapping', 380)
  const [outW, setOutW] = useWidth('studio-tm-preview', 220)
  const outRows = useMemo(() => (result?.value && typeof result.value === 'object' ? rowsOf(result.value, 'out', 1, open) : []), [result, open])
  const links = useMemo(() => mappingsOf(script), [script])
  const mapRef = useRef(null)
  const els = useRef({})
  const [wires, setWires] = useState({ h: 0, lines: [] })
  useLayoutEffect(() => {
    const box = mapRef.current
    if (!map || side !== 'Input' || !box) return
    // a field that is not drawn (folded, or not there) is reached by its nearest parent that is
    const find = (prefix, path) => {
      let p = path
      while (p) {
        const el = els.current[`${prefix}:${p}`]
        if (el) return el
        const cut = Math.max(p.lastIndexOf('.'), p.lastIndexOf('['))
        if (cut < 0) return null
        p = p.slice(0, cut)
      }
      return null
    }
    const mid = (el) => el.offsetTop + el.offsetHeight / 2
    const lines = []
    for (const l of links) {
      const a = find('in', l.from)
      const b = find('out', `out.${l.to}`)
      if (a && b) lines.push({ key: `${l.from}>${l.to}`, y1: mid(a), y2: mid(b) })
    }
    setWires({ h: box.scrollHeight, lines })
  }, [map, side, links, rows, outRows, open, result])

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
    <div className="st-tm" style={{ gridTemplateColumns: `${map ? mapW : inW}px 5px minmax(0, 1fr)` }}>
      <div className="st-tm-side">
        <div className="st-tm-sidetabs" role="tablist">
          {['Input', 'Context'].map((t) => (
            <button key={t} role="tab" aria-selected={side === t} data-on={side === t} onClick={() => setSide(t)}>{t}</button>
          ))}
        </div>
        {side === 'Input' ? (
          <div className="st-tm-tree" role="tree">
            <div className="st-tm-map" ref={mapRef}>
              <div className="st-tm-col">
                <div ref={(el) => (els.current['in:payload'] = el)} className="st-tm-row st-tm-top" onDoubleClick={() => insert('payload')} title="Double-click to use it in the script">
                  <b>Payload</b> <i>: {parsed.value ? typeOf(parsed.value) : 'Any'}</i>
                </div>
                {rows.map((r) => (
                  <div
                    key={r.path}
                    ref={(el) => (els.current[`in:${r.path}`] = el)}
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
              {map && (
                <>
                  <svg className="st-tm-wires" width="56" height={wires.h} aria-label="Mapping lines" role="img">
                    {wires.lines.map((l) => (
                      <g key={l.key}>
                        <path d={`M0 ${l.y1} C28 ${l.y1} 28 ${l.y2} 56 ${l.y2}`} fill="none" stroke="#4aa3df" strokeWidth="1.2" opacity="0.8" />
                        <circle cx="2" cy={l.y1} r="3" fill="#2f9ad8" />
                        <circle cx="54" cy={l.y2} r="3" fill="#2f9ad8" />
                      </g>
                    ))}
                  </svg>
                  <div className="st-tm-col" aria-label="Output">
                    <div ref={(el) => (els.current['out:out'] = el)} className="st-tm-row st-tm-top"><b>Output</b> <i>: {result?.value ? typeOf(result.value) : 'Any'}</i></div>
                    {outRows.map((r) => (
                      <div
                        key={r.path}
                        ref={(el) => (els.current[`out:${r.path}`] = el)}
                        role="treeitem"
                        className="st-tm-row"
                        style={{ paddingLeft: 8 + r.depth * 14 }}
                        onClick={() => r.branch && setOpen({ ...open, [r.path]: open[r.path] === false })}
                      >
                        <span className="st-tm-tri">{r.branch ? (open[r.path] === false ? '▸' : '▾') : ''}</span>
                        {r.label} <i>: {r.type}</i>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="st-tm-ctx">
            <label htmlFor="st-tm-sample">Sample payload (JSON)</label>
            <textarea id="st-tm-sample" spellCheck={false} value={sample} onChange={(e) => setSample(e.target.value)} />
            {parsed.error && <div className="st-tm-bad">{parsed.error}</div>}
          </div>
        )}
      </div>
      <Divider label="Resize the Input pane" width={map ? mapW : inW} dir={1} onWidth={map ? setMapW : setInW} />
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
          <button type="button" className="st-tm-prev" data-on={map} aria-pressed={map} title="Show the Output tree and the lines from the Input to it" onClick={() => { setSide('Input'); setMap(!map) }}>
            Mapping
          </button>
          <button type="button" className="st-tm-prev" data-on={preview} aria-pressed={preview} onClick={() => setPreview(!preview)}>
            Preview
          </button>
        </div>
        <div className="st-tm-split" style={{ gridTemplateColumns: preview ? `minmax(0, 1fr) 5px minmax(0, ${outW}px)` : 'minmax(0, 1fr)' }}>
          <Code value={script} onChange={change} taRef={taRef} />
          {preview && <Divider label="Resize the Preview pane" width={outW} dir={-1} onWidth={setOutW} />}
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
