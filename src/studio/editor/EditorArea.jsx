// The editor stack: tab strip of open files, then the editor of the active file.
// A Mule file has Message Flow, Global Elements and Configuration XML tabs at the bottom.
import { isMuleFile, useStudio, viewOf } from '../store.js'
import FileTabs from './FileTabs.jsx'
import TextFileEditor from './TextFileEditor.jsx'
import MessageFlow from './MessageFlow.jsx'
import GlobalElements from './GlobalElements.jsx'
import XmlEditor from './XmlEditor.jsx'
import './editor.css'

const VIEWS = [
  ['flow', 'Message Flow'],
  ['global', 'Global Elements'],
  ['xml', 'Configuration XML'],
]

function MuleEditor({ path }) {
  const { state, setView, designOf } = useStudio()
  const view = viewOf(state, path)
  const { error } = designOf(path)

  let body
  if (view === 'xml') body = <XmlEditor path={path} />
  else if (error) {
    body = (
      <div className="st-ed-error" role="alert">
        <strong>The file has an error: {error}</strong>
        <div>Open the Configuration XML tab to fix it.</div>
      </div>
    )
  } else if (view === 'global') body = <GlobalElements path={path} />
  else body = <MessageFlow path={path} />

  return (
    <div className="st-ed-mule">
      <div className="st-ed-surface">{body}</div>
      <div className="st-ed-views" role="tablist">
        {VIEWS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={view === id}
            className={'st-ed-view' + (view === id ? ' st-ed-view-active' : '')}
            onClick={() => setView(path, id)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}

export default function EditorArea() {
  const { state, activate, closeTab, save } = useStudio()
  const { openTabs, active, dirty } = state

  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && active) {
      e.preventDefault()
      save([active])
    }
  }

  return (
    <div className="st-ed" onKeyDown={onKeyDown}>
      {openTabs.length > 0 && <FileTabs tabs={openTabs} active={active} dirty={dirty} onActivate={activate} onClose={closeTab} />}
      <div className="st-ed-body">
        {!active ? (
          <div className="st-ed-empty">Open a file from the Package Explorer</div>
        ) : isMuleFile(active) ? (
          <MuleEditor key={active} path={active} />
        ) : (
          <TextFileEditor key={active} path={active} />
        )}
      </div>
    </div>
  )
}
