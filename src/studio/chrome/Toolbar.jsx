import { useContext, useEffect, useRef, useState } from 'react'
import { removeNode } from '../../flow/model.js'
import { isMuleFile, viewOf } from '../store.js'
import { UiIcon } from '../icons/StudioIcons.jsx'
import { useActions } from './actions.js'
import { TaskPanelCtx, useHost } from '../host.js'
import { windowTitle } from './TitleBar.jsx'
import { RunConfigDialog } from './Dialogs.jsx'
import ToolIcon from './ToolbarIcons.jsx'
import './chrome.css'

// Without onClick the button is only there as in Studio: it has the Studio tooltip and does nothing.
function Btn({ icon, tip, onClick, disabled, dim }) {
  const inert = !onClick
  return (
    <button
      type="button"
      className={`st-tb-btn${inert ? ' is-inert' : ''}${dim ? ' is-dim' : ''}`}
      title={tip}
      aria-label={tip}
      aria-disabled={inert || undefined}
      tabIndex={inert ? -1 : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <ToolIcon name={icon} />
    </button>
  )
}

const Grip = () => <span className="st-tb-grip" aria-hidden="true" />
const Line = () => <span className="st-tb-sep" aria-hidden="true" />

// The small arrow beside New, Debug and Run, with its list. Without items the arrow is greyed.
function Drop({ tip, items }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const away = (e) => !ref.current?.contains(e.target) && setOpen(false)
    const esc = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])
  return (
    <span className="st-tb-drop" ref={ref}>
      <button type="button" className="st-tb-arrow" title={tip} aria-label={tip} aria-haspopup="menu" aria-expanded={open} disabled={!items} onClick={() => setOpen(!open)}>
        <svg width="7" height="4" viewBox="0 0 7 4" aria-hidden="true">
          <path d="M0 0h7L3.500 4z" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div className="st-menu-drop st-tb-menu" role="menu">
          {items.map((it) => (
            <div key={it.label} className="st-menu-item-wrap">
              <button
                type="button"
                role="menuitem"
                className="st-menu-item"
                disabled={it.disabled}
                onClick={() => {
                  setOpen(false)
                  it.onClick()
                }}
              >
                <span className="st-menu-check" />
                <span className="st-menu-label">{it.label}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </span>
  )
}

export default function Toolbar() {
  const a = useActions()
  const { state } = a
  const host = useHost()
  const panel = useContext(TaskPanelCtx)
  const [config, setConfig] = useState(null)
  const hasTask = Boolean(panel || host?.task || state.task)
  const act = state.active
  const canDelete = Boolean(state.selected && act && isMuleFile(act) && viewOf(state, act) !== 'xml')
  const remove = () => {
    const design = a.designOf(act).design
    if (design) a.setDesign(act, removeNode(design, state.selected))
    a.select(null)
  }
  // Inside a page of the site the line is shared with the menu, so only the buttons that do something are kept.
  const full = !host || Boolean(host.window?.big)
  const persp = (value, icon, tip) => (
    <button
      type="button"
      className={`st-persp-icon${state.perspective === value ? ' is-pressed' : ''}`}
      aria-pressed={state.perspective === value}
      title={tip}
      aria-label={tip}
      onClick={() => a.setPerspective(value)}
    >
      <ToolIcon name={icon} />
    </button>
  )
  return (
    <div className="st-toolbar" role="toolbar" aria-label="Main toolbar">
      <div className="st-tb-main">
        <Grip />
        <Btn icon="new" tip="New Mule Configuration File" onClick={a.newConfig} />
        <Drop tip="New..." items={[{ label: 'Mule Configuration File', onClick: a.newConfig }]} />
        {full ? <Btn icon="exchange" tip="Search in Exchange" /> : <Btn icon="exchange" tip="Import API specification from Exchange" onClick={() => window.dispatchEvent(new Event('st-import-api'))} />}
        <Btn icon="save" tip="Save (Ctrl+S)" disabled={!act || !state.dirty[act]} onClick={a.saveActive} />
        <Btn icon="saveAll" tip="Save All (Ctrl+Shift+S)" disabled={!a.hasDirty} onClick={a.saveAll} />
        <Grip />
        <Btn icon="undo" tip="Undo (Ctrl+Z)" disabled={!state.past.length} onClick={a.undo} />
        <Btn icon="redo" tip="Redo (Ctrl+Y)" disabled={!state.future.length} onClick={a.redo} />
        {full && (
          <>
            <Grip />
            <Btn icon="publish" tip="Publish to Exchange" />
            <Line />
            <Btn icon="tree" tip="Generate Flows from REST API" />
            <Btn icon="munit" tip="Run MUnit suite" onClick={a.munit} />
            <Btn icon="server" tip="Deploy to Anypoint Platform" />
            <Grip />
            <Btn icon="camera" tip="Export Mule diagram as image" />
            <Btn icon="report" tip="Generate Flows Documentation" />
            <Grip />
            <Btn icon="gear" tip="Component icons (Preferences)" onClick={() => window.dispatchEvent(new Event('st-open-icons'))} />
          </>
        )}
        <Grip />
        <Btn icon="debug" tip="Debug (F11)" disabled={state.running} onClick={a.debug} />
        <Drop
          tip="Debug As..."
          items={[
            { label: '1 Mule Application', onClick: a.debug, disabled: state.running },
            { label: 'Debug Configurations...', onClick: () => setConfig('debug') },
          ]}
        />
        <Btn icon="run" tip="Run (Ctrl+F11)" disabled={state.running} onClick={a.run} />
        <Drop
          tip="Run As..."
          items={[
            { label: '1 Mule Application', onClick: a.run, disabled: state.running },
            { label: '2 MUnit Test', onClick: a.munit },
            { label: 'Run Configurations...', onClick: () => setConfig('run') },
          ]}
        />
        {state.running && <Btn icon="stop" tip="Stop (Ctrl+F2)" onClick={a.stop} />}
        {state.session && (
          <>
            <Btn icon="resume" tip="Resume (F8)" onClick={a.debugResume} />
            <Btn icon="step" tip="Step Over (F6)" onClick={a.debugStep} />
          </>
        )}
        {full && (
          <>
            <Grip />
            <Btn icon="lastEdit" tip="Last Edit Location" />
            <Btn icon="back" tip="Back" />
            <Drop tip="Back history" />
            <Btn icon="forward" tip="Forward" />
            <Drop tip="Forward history" />
            <Line />
            <Btn icon="pin" tip="Pin Editor" />
            <Grip />
            <Btn icon="prevNote" tip="Previous Edit" />
            <Btn icon="nextNote" tip="Next Edit" />
            <Btn icon="remove" tip="Delete" dim={!canDelete} onClick={canDelete ? remove : undefined} />
            <Btn icon="expandAll" tip="Expand All" />
            <Btn icon="collapseAll" tip="Collapse All" />
          </>
        )}
      </div>
      <button type="button" className="st-tb-btn st-tb-text" title="Open Build Task" aria-label="Open Build Task" onClick={() => window.dispatchEvent(new Event('st-open-tasks'))}>
        <ToolIcon name="tasks" />
        <span>Tasks</span>
      </button>
      {hasTask && (
        <button type="button" className="st-tb-btn st-tb-text" title="Show Anypoint Task" aria-label="Show Anypoint Task" onClick={() => window.dispatchEvent(new Event('st-open-task-dock'))}>
          <UiIcon name="check" size={16} />
          <span>Anypoint Task</span>
        </button>
      )}
      {host && !host.window?.big ? (
        <span className="st-tb-title" title={windowTitle(state)}>{windowTitle(state)}</span>
      ) : (
        <span className="st-tb-spacer" />
      )}
      {host?.window && !host.window.big && (
        <button type="button" className="st-persp-btn" title="Maximize the Studio window" onClick={() => host.window.resize(true)}>
          &#9633; Maximize
        </button>
      )}
      {host?.labBars && (
        <button type="button" className="st-persp-btn" title="Show or hide the lab clock and the platform header" onClick={() => { host.window?.resize(false); window.dispatchEvent(new Event('pc-toggle-bars')) }}>
          &#9776; Lab bar
        </button>
      )}
      <Btn icon="search" tip="Search (Ctrl+Shift+R)" onClick={() => a.toggle('openResource')} />
      <Grip />
      {full && (
        <>
          <Btn icon="openPerspective" tip="Open Perspective" />
          <Line />
        </>
      )}
      <div className="st-persp" role="group" aria-label="Perspective">
        {persp('debug', 'perspDebug', 'Open the Mule Debug perspective')}
        {persp('design', 'perspDesign', 'Open the Mule Design perspective')}
        {full && (
          <button type="button" className="st-persp-icon is-inert" title="API Design" aria-label="API Design" aria-disabled="true" tabIndex={-1}>
            <ToolIcon name="perspApi" />
          </button>
        )}
      </div>
      {config && (
        <RunConfigDialog
          state={state}
          mode={config}
          onClose={() => setConfig(null)}
          onRun={(mode) => {
            setConfig(null)
            if (mode === 'debug') a.debug()
            else a.run()
          }}
        />
      )}
    </div>
  )
}
