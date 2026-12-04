import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { failureOf, systemOf } from '../failure-lab/systems/index.js'
import { StudioProvider, useStudio } from './store.js'
import TitleBar from './chrome/TitleBar.jsx'
import MenuBar from './chrome/MenuBar.jsx'
import Toolbar from './chrome/Toolbar.jsx'
import StatusBar from './chrome/StatusBar.jsx'
import Explorer from './explorer/Explorer.jsx'
import EditorArea from './editor/EditorArea.jsx'
import Palette from './palette/Palette.jsx'
import BottomViews from './views/BottomViews.jsx'
import IconDialog from './chrome/IconDialog.jsx'
import TaskBrowser from './tasks/TaskBrowser.jsx'
import './studio.css'

// The Anypoint Studio screen: title bar, menu bar, toolbar, Package Explorer on the left, the editor in the middle with
// the Mule Properties, Problems and Console views under it, the Mule Palette on the right, and the status bar.
function Screen() {
  const { state, startFailure } = useStudio()
  // #/studio?sys=sftp&f=<id> opens a failure of the Failure Lab as a file to fix
  const [params] = useSearchParams()
  const wanted = `${params.get('sys')}/${params.get('f')}`
  useEffect(() => {
    const sys = systemOf(params.get('sys'))
    const failure = failureOf(sys, params.get('f'))
    if (failure?.guide) startFailure(sys, failure)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted])
  return (
    <div className={`st-root st-${state.theme}`} data-perspective={state.perspective}>
      <TitleBar />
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
      <TaskBrowser />
    </div>
  )
}

export default function StudioPage() {
  return (
    <StudioProvider>
      <Screen />
    </StudioProvider>
  )
}
