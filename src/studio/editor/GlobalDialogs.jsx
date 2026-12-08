// The dialogs of the Global Elements tab: Choose Global Type, the form of one type, the raw XML form for a type
// Studio does not know here, and the delete confirm.
import { useEffect, useMemo, useRef, useState } from 'react'
import { parseXml } from '../../flow/xml-parse.js'
import { UiIcon } from '../icons/StudioIcons.jsx'
import { GLOBAL_TYPES, defaultsOf, typeTree } from './global-types.js'

function Modal({ title, onClose, onOk, okLabel = 'OK', okDisabled = false, width = 460, children }) {
  useEffect(() => {
    const key = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className="st-xml-overlay" onMouseDown={(e) => e.stopPropagation()}>
      <div className="st-xml-dialog" style={{ width }} role="dialog" aria-label={title}>
        <div className="st-xml-dialog-title">
          <span>{title}</span>
          <button type="button" className="st-xml-x" onClick={onClose} aria-label="Close">
            <UiIcon name="close" size={12} />
          </button>
        </div>
        <div className="st-xml-dialog-body">{children}</div>
        <div className="st-xml-dialog-foot">
          <button type="button" className="st-xml-btn st-xml-btn-primary" onClick={onOk} disabled={okDisabled}>
            {okLabel}
          </button>
          <button type="button" className="st-xml-btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}

const matches = (t, q) => !q || `${t.label} ${t.path.join(' ')}`.toLowerCase().includes(q.toLowerCase())

export function ChooseTypeDialog({ onClose, onChoose }) {
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState(null)
  const [closed, setClosed] = useState({})
  const tree = useMemo(() => typeTree(GLOBAL_TYPES.filter((t) => matches(t, query))), [query])
  const pick = picked ?? null
  const choose = (t) => t && onChoose(t)

  const render = (nodes, depth, trail) =>
    nodes.map((n) => {
      const pad = { paddingLeft: 6 + depth * 16 }
      if (n.children) {
        const key = `${trail}/${n.label}`
        const open = query ? true : !closed[key]
        return (
          <div key={key}>
            <div className="st-xml-node" style={pad} onClick={() => setClosed((c) => ({ ...c, [key]: open }))}>
              <UiIcon name={open ? 'chevronDown' : 'chevronRight'} size={10} />
              <UiIcon name="folder" size={14} />
              <span>{n.label}</span>
            </div>
            {open && render(n.children, depth + 1, key)}
          </div>
        )
      }
      return (
        <div
          key={n.id}
          className={`st-xml-node st-xml-leaf${pick?.id === n.id ? ' is-selected' : ''}`}
          style={{ ...pad, paddingLeft: pad.paddingLeft + 14 }}
          onClick={() => setPicked(n)}
          onDoubleClick={() => choose(n)}
        >
          <UiIcon name="settings" size={14} />
          <span>{n.label}</span>
        </div>
      )
    })

  return (
    <Modal title="Choose Global Type" onClose={onClose} onOk={() => choose(pick)} okDisabled={!pick} width={420}>
      <div className="st-xml-hint">Select a global type</div>
      <input className="st-xml-input" placeholder="type filter text" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
      <div className="st-xml-tree">
        {tree.length ? render(tree, 0, '') : <div className="st-xml-empty">No global type matches.</div>}
      </div>
    </Modal>
  )
}

// `flows`: the names of the flows of the file; a field with choice 'flows' is picked from them, not typed
export function FormDialog({ type, initial, names, flows = [], submitError = '', onOk, onClose }) {
  const [values, setValues] = useState(() => ({ ...defaultsOf(type), ...(initial ?? {}) }))
  const [touched, setTouched] = useState({})
  const [tested, setTested] = useState(null) // null | { ok, text }
  const firstRef = useRef(null)
  useEffect(() => firstRef.current?.focus(), [])
  const set = (key, value) =>
    setValues((prev) => {
      setTested(null)
      const next = { ...prev, [key]: value }
      return type.onChange ? type.onChange(prev, next) : next
    })

  // a required field is not asked for while another setting says the same (optional)
  const fields = type.fields.filter((f) => !f.hide?.(values)).map((f) => (f.optional?.(values) ? { ...f, required: false } : f))
  let error = ''
  for (const f of fields) if (f.required && !String(values[f.key] ?? '').trim()) error = error || `${f.label} is required.`
  if (!error && type.fields.some((f) => f.key === 'name') && names.includes(values.name.trim())) error = `A global element named "${values.name.trim()}" already exists.`

  const submit = () => {
    if (error) return
    const clean = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]))
    onOk(clean)
  }
  return (
    <Modal title={`Global Element Properties: ${type.label}`} onClose={onClose} onOk={submit} okDisabled={!!error} width={480}>
      <form
        className="st-xml-form"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        {fields.map((f, i) => (
          <label key={f.key} className="st-xml-row">
            <span>
              {f.label}
              {f.required ? <b className="st-xml-req" title="Required"> *</b> : ''}
            </span>
            {f.choice === 'flows' && flows.length > 0 ? (
              <select
                ref={i === 0 ? firstRef : null}
                className="st-xml-input"
                value={values[f.key] ?? ''}
                onChange={(e) => set(f.key, e.target.value)}
                aria-label={f.label}
              >
                <option value="">Select a flow</option>
                {[...new Set([...flows, ...(values[f.key] && !flows.includes(values[f.key]) ? [values[f.key]] : [])])].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            ) : f.options ? (
              <select className="st-xml-input" value={values[f.key]} onChange={(e) => set(f.key, e.target.value)}>
                {f.options.map((o) => (
                  <option key={o} value={o}>{o || f.blank}</option>
                ))}
              </select>
            ) : (
              <input
                ref={i === 0 ? firstRef : null}
                className="st-xml-input"
                type={f.secret ? 'password' : 'text'}
                value={values[f.key] ?? ''}
                onChange={(e) => set(f.key, e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, [f.key]: true }))}
                spellCheck={false}
                aria-invalid={f.required && touched[f.key] && !String(values[f.key] ?? '').trim() ? 'true' : undefined}
              />
            )}
            {f.required && touched[f.key] && !String(values[f.key] ?? '').trim() && <em className="st-xml-fielderr">{f.label} is required.</em>}
          </label>
        ))}
        <button type="submit" hidden />
      </form>
      {type.test && (
        <div className="st-xml-test">
          <button
            type="button"
            className="st-xml-btn"
            onClick={() =>
              setTested(type.test(values) ? { ok: true, text: 'Test connection successful.' } : { ok: false, text: 'Test connection failed: the host (or URL) is empty.' })
            }
          >
            Test Connection...
          </button>
          {tested && <span className={tested.ok ? 'st-xml-testok' : 'st-xml-testbad'}>{tested.text}</span>}
        </div>
      )}
      <div className="st-xml-error-line">{error || submitError}</div>
    </Modal>
  )
}

export function RawDialog({ xml, submitError = '', onOk, onClose }) {
  const [text, setText] = useState(xml)
  let error = ''
  try {
    if (parseXml(text).length !== 1) error = 'Write exactly one element.'
  } catch (e) {
    error = e.message
  }
  return (
    <Modal title="Global Element Properties" onClose={onClose} onOk={() => !error && onOk(text.trim())} okDisabled={!!error} width={560}>
      <div className="st-xml-hint">Studio has no form for this element here. Edit its XML.</div>
      <textarea className="st-xml-input st-xml-raw" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} rows={10} />
      <div className="st-xml-error-line">{error || submitError}</div>
    </Modal>
  )
}

export function ConfirmDialog({ title, message, onOk, onClose }) {
  return (
    <Modal title={title} onClose={onClose} onOk={onOk} width={400}>
      <div className="st-xml-confirm">
        <UiIcon name="warning" size={24} />
        <span>{message}</span>
      </div>
    </Modal>
  )
}
