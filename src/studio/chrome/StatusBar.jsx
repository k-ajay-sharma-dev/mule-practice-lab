import { useStudio } from '../store.js'
import './chrome.css'

export default function StatusBar() {
  const { state } = useStudio()
  const act = state.active
  const file = act ? act.split('/').pop() : null
  const sel = state.selected ? 'Component selected' : null
  return (
    <div className="st-statusbar">
      <span className="st-sb-cell st-sb-grow">
        {file ? (
          <>
            {file} | {state.project.name}
            {state.dirty[act] ? ' | modified' : ''}
            {sel ? ` | ${sel}` : ''}
          </>
        ) : (
          state.project.name
        )}
      </span>
      <span className="st-sb-cell">Mule Server 4.6.0 EE</span>
      <span className="st-sb-cell">
        <span className={`st-sb-dot${state.running ? ' is-on' : ''}`} />
        {state.running ? (state.runMode === 'debug' ? 'Running (debug)' : 'Running') : 'Stopped'}
      </span>
      {state.session && <span className="st-sb-cell st-sb-paused">Paused at a breakpoint</span>}
      <span className="st-sb-cell">128M of 512M</span>
      <span className="st-sb-cell">Anypoint Studio 7.19</span>
    </div>
  )
}
