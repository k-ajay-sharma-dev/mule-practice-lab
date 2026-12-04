import { UiIcon } from '../icons/StudioIcons.jsx'
import { useActions } from './actions.js'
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
      <span className="st-tb-sep" />
      <Btn icon="search" tip="Search" disabled />
      <span className="st-tb-spacer" />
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
