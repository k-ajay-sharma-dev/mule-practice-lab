// Dialogs of the menus: Save As, Run Configurations, About Anypoint Studio, Keyboard Shortcuts.
import { useEffect, useRef, useState } from 'react'
import { scenarioOf } from '../run.js'
import './chrome.css'

export const STUDIO_VERSION = '7.19.0'
export const MULE_VERSION = '4.6.0'

function Dialog({ title, onClose, children, foot, wide }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return (
    <div className="st-dialog-back" onMouseDown={onClose}>
      <div className={`st-dialog${wide ? ' st-dialog-wide' : ''}`} role="dialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <div className="st-dialog-title">
          <span>{title}</span>
          <button type="button" className="st-dialog-x" aria-label="Close the dialog" title="Close" onClick={onClose}>
            &#10005;
          </button>
        </div>
        <div className="st-dialog-body">{children}</div>
        <div className="st-dialog-foot">{foot}</div>
      </div>
    </div>
  )
}

export function AboutDialog({ name, onClose }) {
  return (
    <Dialog
      title="About Anypoint Studio"
      onClose={onClose}
      foot={
        <button type="button" className="st-btn" autoFocus onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="st-about-name">Anypoint Studio</div>
      <div>Version: {STUDIO_VERSION}</div>
      <div>Mule runtime: Mule Server {MULE_VERSION} EE</div>
      <div>Java: 17 (Temurin)</div>
      <div>Workspace project: {name}</div>
      <div className="st-about-note">A learning replica of the Studio screen. It is not the real product.</div>
    </Dialog>
  )
}

export const SHORTCUTS = [
  ['File', [['Ctrl+S', 'Save'], ['Ctrl+Shift+S', 'Save All'], ['Ctrl+W', 'Close the editor'], ['Ctrl+Shift+W', 'Close all editors'], ['Ctrl+Shift+T', 'Open Build Task']]],
  ['Edit', [['Ctrl+Z', 'Undo'], ['Ctrl+Y', 'Redo'], ['Ctrl+X / C / V', 'Cut, Copy, Paste (components on the canvas, text in the XML editor)'], ['Ctrl+A', 'Select All (text editors)'], ['Ctrl+D', 'Duplicate the selected component'], ['Delete', 'Delete the selected component'], ['Ctrl+F', 'Find/Replace in the XML editor']]],
  ['Navigate', [['Ctrl+Shift+R', 'Open Resource']]],
  ['Project', [['Ctrl+B', 'Build All']]],
  ['Run and debug', [['Ctrl+F11', 'Run'], ['F11', 'Debug'], ['Ctrl+F2', 'Stop'], ['F8', 'Resume'], ['F6', 'Step Over'], ['Ctrl+Shift+B', 'Toggle Breakpoint']]],
  ['Menus', [['Alt+F, E, N, S, P, R, W, H', 'Open a menu by its underlined letter'], ['Arrow keys', 'Move in the menus'], ['Esc', 'Close the menu']]],
]

export function ShortcutsDialog({ onClose }) {
  return (
    <Dialog
      wide
      title="Keyboard Shortcuts"
      onClose={onClose}
      foot={
        <button type="button" className="st-btn" autoFocus onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="st-keys">
        {SHORTCUTS.map(([group, rows]) => (
          <div key={group}>
            <div className="st-keys-group">{group}</div>
            {rows.map(([k, d]) => (
              <div key={k} className="st-keys-row">
                <kbd>{k}</kbd>
                <span>{d}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Dialog>
  )
}

export function SaveAsDialog({ path, exists, onSave, onClose }) {
  const [value, setValue] = useState(path)
  const ref = useRef(null)
  useEffect(() => {
    ref.current?.focus()
    const name = path.split('/').pop()
    const at = path.length - name.length
    ref.current?.setSelectionRange(at, path.length - (/\.[^./]+$/.exec(name)?.[0].length ?? 0))
  }, [path])
  const v = value.trim()
  let error = ''
  if (!v) error = 'Enter the path of the file.'
  else if (!/^[\w.-]+(\/[\w.-]+)*$/.test(v) || v.split('/').includes('..')) error = 'The path can use letters, digits, dot, underscore, hyphen and / only.'
  else if (v === path) error = 'This is the file that is open. Enter a new path.'
  else if (exists(v)) error = `${v} already exists.`
  return (
    <Dialog
      title="Save As"
      onClose={onClose}
      foot={
        <>
          <button type="button" className="st-btn st-btn-primary" disabled={!!error} onClick={() => onSave(v)}>
            OK
          </button>
          <button type="button" className="st-btn" onClick={onClose}>
            Cancel
          </button>
        </>
      }
    >
      <label className="st-form-label" htmlFor="st-saveas">
        Save the file in the project as (path from the project root):
      </label>
      <input
        id="st-saveas"
        ref={ref}
        className="st-form-input"
        value={value}
        spellCheck={false}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !error) onSave(v)
        }}
      />
      <div className="st-form-error" role="alert">
        {error}
      </div>
    </Dialog>
  )
}

export function RunConfigDialog({ state, mode, onRun, onClose }) {
  const props = Object.entries(scenarioOf(state.project.files).properties ?? {})
  const name = state.project.name
  return (
    <Dialog
      wide
      title={mode === 'debug' ? 'Debug Configurations' : 'Run Configurations'}
      onClose={onClose}
      foot={
        <>
          <button type="button" className="st-btn st-btn-primary" disabled={state.running} onClick={() => onRun(mode)}>
            {mode === 'debug' ? 'Debug' : 'Run'}
          </button>
          <button type="button" className="st-btn" autoFocus onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <div className="st-rc">
        <div className="st-rc-tree">
          <div>Mule Applications</div>
          <div className="st-rc-leaf">{name}</div>
          <div>MUnit</div>
        </div>
        <div className="st-rc-main">
          <div className="st-rc-row">
            <span>Name:</span>
            <input className="st-form-input" readOnly value={name} />
          </div>
          <div className="st-rc-row">
            <span>Project:</span>
            <input className="st-form-input" readOnly value={name} />
          </div>
          <div className="st-rc-row">
            <span>Mule runtime:</span>
            <input className="st-form-input" readOnly value={`Mule Server ${MULE_VERSION} EE`} />
          </div>
          <div className="st-rc-row">
            <span>Arguments:</span>
            <input className="st-form-input" readOnly value="-M-XX:-UseBiasedLocking -M-Dmule.testingMode=true" />
          </div>
          <div className="st-rc-head">Properties ({props.length})</div>
          <div className="st-rc-props" role="table" aria-label="Properties">
            <div className="st-rc-prow st-rc-phead" role="row">
              <span>Property</span>
              <span>Value</span>
            </div>
            {props.map(([k, val]) => (
              <div key={k} className="st-rc-prow" role="row">
                <span>{k}</span>
                <span>{String(val)}</span>
              </div>
            ))}
            {!props.length && <div className="st-rc-none">The project has no properties in config.yaml.</div>}
          </div>
        </div>
      </div>
    </Dialog>
  )
}
