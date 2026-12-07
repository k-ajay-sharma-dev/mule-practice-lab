import { useStudio } from '../store.js'
import { useHost } from '../host.js'
import { UiIcon } from '../icons/StudioIcons.jsx'
import './chrome.css'

export function windowTitle(state) {
  const name = state.project.name
  const task = state.task?.problem?.title ? ` [Task: ${state.task.problem.title}]` : ''
  const text = state.active ? `${name}/${state.active}${task} - Anypoint Studio` : `${task ? `${task.trim()} - ` : ''}Anypoint Studio`
  return text
}

const glyph = (d) => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
    <path d={d} fill="none" stroke="currentColor" />
  </svg>
)

// The window title bar as the operating system draws it. Inside a page of the site the toolbar shows the title instead,
// so the editor gets the line.
export default function TitleBar() {
  const { state } = useStudio()
  const host = useHost()
  const win = host?.window
  if (host && !win?.big) return null
  const text = windowTitle(state)
  return (
    <div className="st-titlebar">
      <span className="st-titlebar-icon">
        <UiIcon name="mule" size={16} />
      </span>
      <span className="st-titlebar-text">workspace - {text}</span>
      <span className="st-winbtns">
        <span className="st-winbtn" title="Minimize">{glyph('M0 5.5h10')}</span>
        {win ? (
          <button type="button" className="st-winbtn" title="Restore Down: back to the lab page" aria-label="Restore Down" onClick={() => win.resize(false)}>{glyph('M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2')}</button>
        ) : (
          <span className="st-winbtn" title="Restore Down">{glyph('M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2')}</span>
        )}
        <button type="button" className="st-winbtn st-winbtn-close" title="Close Studio and go back" aria-label="Close Studio" onClick={() => { if (win) win.resize(false); else window.location.hash = '#/' }}>{glyph('M.5.5l9 9M9.5.5l-9 9')}</button>
      </span>
    </div>
  )
}
