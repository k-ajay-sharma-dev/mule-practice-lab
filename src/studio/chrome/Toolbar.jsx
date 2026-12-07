import { useContext } from 'react'
import { UiIcon } from '../icons/StudioIcons.jsx'
import { useActions } from './actions.js'
import { TaskPanelCtx, useHost } from '../host.js'
import { windowTitle } from './TitleBar.jsx'
import './chrome.css'

function Btn({ icon, tip, onClick, disabled, pressed }) {
  return (
    <button
      type="button"
      className={`st-tb-btn${pressed ? ' is-pressed' : ''}`}
      title={tip}
      aria-label={tip}
      disabled={disabled}
      onClick={onClick}
    >
      <UiIcon name={icon} size={16} />
    </button>
  )
}

export default function Toolbar() {
  const a = useActions()
  const { state } = a
  const host = useHost()
  const panel = useContext(TaskPanelCtx)
  const hasTask = Boolean(panel || host?.task || state.task)
  const act = state.active
  return (
    <div className="st-toolbar" role="toolbar" aria-label="Main toolbar">
      <Btn icon="new" tip="New Mule Configuration File" onClick={a.newConfig} />
      <Btn icon="save" tip="Save (Ctrl+S)" disabled={!act || !state.dirty[act]} onClick={a.saveActive} />
      <Btn icon="saveAll" tip="Save All (Ctrl+Shift+S)" disabled={!a.hasDirty} onClick={a.saveAll} />
      <span className="st-tb-sep" />
      <Btn icon="run" tip="Run (Ctrl+F11)" disabled={state.running} onClick={a.run} />
      <Btn icon="debug" tip="Debug (F11)" disabled={state.running} onClick={a.debug} />
      <Btn icon="stop" tip="Stop (Ctrl+F2)" disabled={!state.running} onClick={a.stop} />
      {state.session && (
        <>
          <button type="button" className="st-tb-btn" title="Resume (F8)" aria-label="Resume (F8)" onClick={a.debugResume}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <rect x="3" y="3" width="2" height="10" fill="#2e7d32" />
              <path d="M7 3l7 5-7 5z" fill="#2e7d32" />
            </svg>
          </button>
          <button type="button" className="st-tb-btn" title="Step Over (F6)" aria-label="Step Over (F6)" onClick={a.debugStep}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 9a6 6 0 0 1 12 0" fill="none" stroke="#2f7fd1" strokeWidth="1.6" />
              <path d="M11.500 6.500L14 9l-3 1.500z" fill="#2f7fd1" />
              <circle cx="8" cy="12.500" r="1.500" fill="#2f7fd1" />
            </svg>
          </button>
        </>
      )}
      <span className="st-tb-sep" />
      <Btn icon="search" tip="Search (Ctrl+Shift+R)" onClick={() => a.toggle('openResource')} />
      <button type="button" className="st-tb-btn" title="Open Build Task" aria-label="Open Build Task" onClick={() => window.dispatchEvent(new Event('st-open-tasks'))} style={{ width: 'auto', padding: '0 6px', gap: 4, display: 'inline-flex', alignItems: 'center' }}>
        <UiIcon name="list" size={16} />
        <span>Tasks</span>
      </button>
      {hasTask && (
        <button type="button" className="st-tb-btn" title="Show Anypoint Task" aria-label="Show Anypoint Task" onClick={() => window.dispatchEvent(new Event('st-open-task-dock'))} style={{ width: 'auto', padding: '0 6px', gap: 4, display: 'inline-flex', alignItems: 'center' }}>
          <UiIcon name="check" size={16} />
          <span>Anypoint Task</span>
        </button>
      )}
      {host ? (
        <span className="st-tb-title" title={windowTitle(state)}>{windowTitle(state)}</span>
      ) : (
        <span className="st-tb-spacer" />
      )}
      {host?.labBars && (
        <button type="button" className="st-persp-btn" title="Show or hide the lab clock and the platform header" onClick={() => window.dispatchEvent(new Event('pc-toggle-bars'))}>
          &#9776; Lab bar
        </button>
      )}
      <div className="st-persp" role="group" aria-label="Perspective">
        <button
          type="button"
          className={`st-persp-btn${state.perspective === 'design' ? ' is-pressed' : ''}`}
          aria-pressed={state.perspective === 'design'}
          title="Open the Mule Design perspective"
          onClick={() => a.setPerspective('design')}
        >
          <UiIcon name="mule" size={14} /> Mule Design
        </button>
        <button
          type="button"
          className={`st-persp-btn${state.perspective === 'debug' ? ' is-pressed' : ''}`}
          aria-pressed={state.perspective === 'debug'}
          title="Open the Mule Debug perspective"
          onClick={() => a.setPerspective('debug')}
        >
          <UiIcon name="debug" size={14} /> Mule Debug
        </button>
      </div>
    </div>
  )
}
