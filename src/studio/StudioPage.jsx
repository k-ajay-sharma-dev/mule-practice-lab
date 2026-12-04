import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { failureOf, systemOf } from '../failure-lab/systems/index.js'
import { StudioProvider, useStudio } from './store.js'
import { HostCtx, useHost } from './host.js'
import TitleBar from './chrome/TitleBar.jsx'
import MenuBar from './chrome/MenuBar.jsx'
import Toolbar from './chrome/Toolbar.jsx'
import StatusBar from './chrome/StatusBar.jsx'
import Explorer from './explorer/Explorer.jsx'
import EditorArea from './editor/EditorArea.jsx'
import Palette from './palette/Palette.jsx'
import BottomViews from './views/BottomViews.jsx'
import IconDialog from './chrome/IconDialog.jsx'
import ImportApiDialog from './chrome/ImportApiDialog.jsx'
import TaskBrowser from './tasks/TaskBrowser.jsx'
import './studio.css'

// #/studio?sys=sftp&f=<id> opens a failure of the Failure Lab as a file to fix (standalone Studio only)
function FailureFromUrl() {
  const { startFailure } = useStudio()
  const [params] = useSearchParams()
  const wanted = `${params.get('sys')}/${params.get('f')}`
  useEffect(() => {
    const sys = systemOf(params.get('sys'))
    const failure = failureOf(sys, params.get('f'))
    if (failure?.guide) startFailure(sys, failure)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted])
  return null
}

// The Anypoint Studio screen: title bar, menu bar, toolbar, Package Explorer on the left, the editor in the middle with
// the Mule Properties, Problems and Console views under it, the Mule Palette on the right, and the status bar.
function Screen({ embedded, curated }) {
  const { state } = useStudio()
  const host = useHost()
  return (
    <div className={`st-root st-${state.theme}${embedded ? ' st-embedded' : ''}`} data-perspective={state.perspective}>
      {!host && !embedded && <FailureFromUrl />}
      <TitleBar embedded={embedded} />
      <MenuBar />
      <Toolbar />
      <div className="st-body" data-explorer={state.explorer} data-palette={state.palette}>
        {state.explorer && (
          <aside className="st-explorer" aria-label="Package Explorer">
            <Explorer />
          </aside>
        )}
        <section className="st-center">
          <div className="st-editor">
            <EditorArea />
          </div>
          <div className="st-bottom">
            <BottomViews />
          </div>
        </section>
        {state.palette && (
          <aside className="st-palette" aria-label="Mule Palette">
            <Palette />
          </aside>
        )}
      </div>
      <StatusBar />
      <IconDialog />
      <ImportApiDialog />
      {!host && <TaskBrowser curated={curated} />}
    </div>
  )
}

// Standalone: the full screen at /studio. Inside the Platform Lab: `host` and `start` come from the console (EmbeddedStudio).
export default function StudioPage({ host = null, start = null, embedded = false, curated = null }) {
  return (
    <HostCtx.Provider value={host}>
      <StudioProvider start={start} host={host}>
        <Screen embedded={embedded} curated={curated} />
      </StudioProvider>
    </HostCtx.Provider>
  )
}
