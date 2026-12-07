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

// The window title bar as the operating system draws it. Inside a page of the site the toolbar shows the title instead,
// so the editor gets the line.
export default function TitleBar() {
  const { state } = useStudio()
  const host = useHost()
  if (host) return null
  const text = windowTitle(state)
  return (
    <div className="st-titlebar">
      <span className="st-titlebar-icon">
        <UiIcon name="mule" size={16} />
      </span>
      <span className="st-titlebar-text">{text}</span>
      <span className="st-winbtns">
          <span className="st-winbtn" title="Minimize">_</span>
          <span className="st-winbtn" title="Maximize">&#9633;</span>
          <button type="button" className="st-winbtn st-winbtn-close" title="Close Studio and go back" aria-label="Close Studio" onClick={() => { window.location.hash = '#/' }}>&#10005;</button>
      </span>
    </div>
  )
}
