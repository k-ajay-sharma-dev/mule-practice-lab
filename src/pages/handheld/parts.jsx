// The building blocks of every handheld screen: the scan field, the soft keys and the task card.
import { useEffect, useRef, useState } from 'react'

const KEY_NAMES = { Escape: 'Esc' }
const typing = (el) => el && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(el.tagName)

// The hardware keys of the device and the keyboard both send key presses; the soft keys of the screen in front answer
// them. keys: [{ k: 'Enter' | 'Esc' | 'F1'..'F4', label, run, off }]
export function Keys({ keys }) {
  useEffect(() => {
    const onKey = (e) => {
      const name = KEY_NAMES[e.key] ?? e.key
      const key = keys.find((x) => x && x.k === name && !x.off)
      if (!key) return
      // Enter in a scan field submits that field; Enter on its own confirms the screen
      if (name === 'Enter' && typing(e.target)) return
      e.preventDefault()
      key.run()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keys])
  const shown = keys.filter((x) => x && !x.hidden)
  return (
    <nav className="hh-keys" aria-label="Soft keys">
      {shown.map((x) => (
        <button key={x.k} type="button" tabIndex={-1} disabled={x.off} className={`hh-key hh-key-${x.tone ?? 'plain'}`} onMouseDown={(e) => e.preventDefault()} onClick={x.run}>
          <kbd>{x.k === 'Enter' ? 'ENT' : x.k.toUpperCase()}</kbd>
          <span>{x.label}</span>
        </button>
      ))}
    </nav>
  )
}

// A field the scanner types into (or the worker keys in), confirmed with Enter. onScan(value) returns false when the
// scan was refused: the field is cleared for the next try. hints: the labels within reach of the worker, each one a tap
// away; expected: what the trigger of the device reads when aimed at the right label.
export function Scan({ label, hints = [], expected, onScan, numeric = false, placeholder = '', note }) {
  const [value, setValue] = useState('')
  const ref = useRef(null)
  useEffect(() => {
    ref.current?.focus()
  }, [label])
  const submit = (v) => {
    const ok = onScan(String(v ?? '').trim())
    if (ok === false) setValue('')
    ref.current?.focus()
  }
  useEffect(() => {
    if (expected === undefined) return undefined
    const onTrigger = () => {
      setValue('')
      onScan(String(expected))
    }
    window.addEventListener('hh-trigger', onTrigger)
    return () => window.removeEventListener('hh-trigger', onTrigger)
  }, [expected, onScan])
  const id = `hh-${label.replace(/\W+/g, '-').toLowerCase()}`
  return (
    <form
      className="hh-scan"
      onSubmit={(e) => {
        e.preventDefault()
        submit(value)
        setValue('')
      }}
    >
      <label className="hh-scan-label" htmlFor={id}>
        {label}
      </label>
      <div className="hh-scan-row">
        <span className="hh-scan-icon" aria-hidden="true">
          {numeric ? '#' : '▮▯▮▮'}
        </span>
        <input id={id} ref={ref} value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} inputMode={numeric ? 'numeric' : 'text'} enterKeyHint="go" placeholder={placeholder} />
        <button type="submit" className="hh-scan-go" tabIndex={-1} onMouseDown={(e) => e.preventDefault()}>
          OK
        </button>
      </div>
      {note && <p className="hh-scan-note">{note}</p>}
      {hints.length > 0 && (
        <div className="hh-hints">
          <span>{numeric ? 'Key in' : 'Labels in reach'}</span>
          {hints.map((h) => (
            <button
              key={h}
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setValue('')
                submit(h)
              }}
            >
              {h}
            </button>
          ))}
        </div>
      )}
    </form>
  )
}

// The labels in reach: the right one and a few neighbours, in a fixed order, so a wrong scan is possible
export function reach(right, others, n = 2) {
  const near = [...new Set(others.filter((x) => x && x !== right))].slice(0, n)
  return [...near, right].sort()
}

export function Field({ name, children, big = false, tone }) {
  return (
    <div className={`hh-field${big ? ' hh-field-big' : ''}${tone ? ` hh-field-${tone}` : ''}`}>
      <span className="hh-field-name">{name}</span>
      <span className="hh-field-value">{children}</span>
    </div>
  )
}

export function Title({ children, step }) {
  return (
    <div className="hh-title">
      <h2>{children}</h2>
      {step && <span className="hh-title-step">{step}</span>}
    </div>
  )
}

export function Empty({ children }) {
  return <div className="hh-empty">{children}</div>
}
