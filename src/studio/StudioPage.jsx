import { useContext, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { failureOf, systemOf } from '../failure-lab/systems/index.js'
import { StudioProvider, useStudio } from './store.js'
import { useKeepClear } from '../lib/keepClear.js'
import { HostCtx, TaskPanelCtx, useHost } from './host.js'
import TitleBar from './chrome/TitleBar.jsx'
import MenuBar from './chrome/MenuBar.jsx'
import Toolbar from './chrome/Toolbar.jsx'
import StatusBar from './chrome/StatusBar.jsx'
import LeftColumn from './explorer/LeftColumn.jsx'
import EditorArea from './editor/EditorArea.jsx'
import Palette from './palette/Palette.jsx'
import OpenResource from './chrome/OpenResource.jsx'
import BottomViews from './views/BottomViews.jsx'
import IconDialog from './chrome/IconDialog.jsx'
import ImportApiDialog from './chrome/ImportApiDialog.jsx'
import TaskBrowser from './tasks/TaskBrowser.jsx'
import TaskView from './tasks/TaskView.jsx'
import LabTaskView from './tasks/LabTaskView.jsx'
import IncidentTaskView from './IncidentTaskView.jsx'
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
function Screen({ embedded }) {
  const dockRef = useKeepClear()
  const { state, undo, redo, toggle, setView, setBottom } = useStudio()
  const host = useHost()
  // the task a page shows inside the Studio it embeds (a flow design problem in full screen)
  const panel = useContext(TaskPanelCtx)
  const taskKey = panel ? 'panel' : host?.task ? 'host-task' : state.task?.problem?.id ?? null
  const hasTask = Boolean(taskKey)
  const [taskDock, setTaskDock] = useState(Boolean(taskKey))
  // a Check made outside Studio opens the task again to show the result
  useEffect(() => {
    if (panel?.focus) setTaskDock(true)
  }, [panel?.focus])
  // Ctrl+Z and Ctrl+Y (Ctrl+Shift+Z) anywhere in this Studio but in a text field, which keeps its own undo
  const onKeyDown = (e) => {
    const mod = e.ctrlKey || e.metaKey
    // Open Resource and Find work from a text field too
    if (mod && e.shiftKey && e.key.toLowerCase() === 'r') {
      e.preventDefault()
      toggle('openResource')
      return
    }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'f' && state.active && /\.xml$/.test(state.active)) {
      e.preventDefault()
      setView(state.active, 'xml')
      if (!state.find) toggle('find')
      return
    }
    if (!mod || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return
    const k = e.key.toLowerCase()
    if (k === 'z' && !e.shiftKey) undo()
    else if (k === 'y' || (k === 'z' && e.shiftKey)) redo()
    else return
    e.preventDefault()
  }
  // The size of the side views and of the bottom views is the learner's: drag the edge between them and the editor.
  // Double-click a file tab to give the whole window to the editor, and again to bring the views back.
  const [size, setSize] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('studio-sizes')) ?? {}
    } catch {
      return {}
    }
  })
  const [max, setMax] = useState(false)
  useEffect(() => {
    if (taskKey) setTaskDock(true)
  }, [taskKey])
  useEffect(() => {
    if (hasTask && taskDock) setBottom('properties')
  }, [hasTask, taskDock, setBottom])
  useEffect(() => {
    const open = () => setTaskDock(true)
    window.addEventListener('st-open-task-dock', open)
    return () => window.removeEventListener('st-open-task-dock', open)
  }, [])
  useEffect(() => {
    try {
      localStorage.setItem('studio-pal-bottom', state.palBottom ? '1' : '0')
    } catch {
      /* the place of the palette is not kept */
    }
  }, [state.palBottom])
  // Window > Reset Perspective
  useEffect(() => {
    const reset = () => setSize({})
    window.addEventListener('st-reset-sizes', reset)
    return () => window.removeEventListener('st-reset-sizes', reset)
  }, [])
  const keep = (next) => {
    setSize(next)
    try {
      localStorage.setItem('studio-sizes', JSON.stringify(next))
    } catch {
      /* the sizes are not kept */
    }
  }
  const drag = (key, axis, lo, hi, sign) => (e) => {
    e.preventDefault()
    const box = e.currentTarget.parentElement.getBoundingClientRect()
    const from = axis === 'x' ? box.width : box.height
    const start = axis === 'x' ? e.clientX : e.clientY
    const move = (m) => setSize((s) => ({ ...s, [key]: Math.round(Math.max(lo, Math.min(hi, from + sign * ((axis === 'x' ? m.clientX : m.clientY) - start)))) }))
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      setSize((s) => {
        keep(s)
        return s
      })
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }
  const vars = {}
  if (size.exp) vars['--st-exp-w'] = `${size.exp}px`
  if (size.pal) vars['--st-pal-w'] = `${size.pal}px`
  if (size.bot) vars['--st-bot-h'] = `${size.bot}px`
  if (size.out) vars['--st-out-h'] = `${size.out}px`
  const edge = (key, axis, lo, hi, sign, label) => (
    <div
      className={`st-split st-split-${axis}`}
      role="separator"
      aria-label={label}
      title={`${label}. Drag to resize, double-click to reset.`}
      onMouseDown={drag(key, axis, lo, hi, sign)}
      onDoubleClick={(e) => {
        e.stopPropagation()
        const { [key]: _gone, ...rest } = size
        keep(rest)
      }}
    />
  )
  return (
    <div
      className={`st-root st-${state.theme}${embedded ? ' st-embedded' : ''}${host && !host.window?.big ? ' st-notitle' : ''}${max ? ' st-max' : ''}`}
      data-perspective={state.perspective}
      style={vars}
      onKeyDown={onKeyDown}
      onDoubleClick={(e) => e.target.closest?.('.st-ed-tab') && setMax((m) => !m)}
      onClick={(e) => e.target.closest?.('.st-ed-max') && setMax((m) => !m)}
    >
      {!host && <FailureFromUrl />}
      <TitleBar />
      {/* inside a page of the site the menu and the toolbar share one line, so the editor gets the height */}
      <div className={host && !host.window?.big ? 'st-topline' : 'st-toprows'}>
        <MenuBar />
        <Toolbar />
      </div>
      <div className="st-body" data-explorer={state.explorer} data-palette={state.palette && !state.palBottom && !(hasTask && taskDock)} data-task={hasTask && taskDock}>
        {state.explorer && (
          <aside className="st-explorer" aria-label="Package Explorer">
            <LeftColumn edge={edge('out', 'y', 60, 500, -1, 'Outline height')} />
            {edge('exp', 'x', 140, 520, 1, 'Package Explorer width')}
          </aside>
        )}
        <section className="st-center">
          <div className="st-editor">
            <EditorArea />
          </div>
          <div className="st-bottom">
            {edge('bot', 'y', 110, 640, -1, 'Bottom views height')}
            <BottomViews paletteDocked={hasTask && taskDock && state.palette} />
          </div>
        </section>
        {hasTask && taskDock ? (
          <aside ref={dockRef} className="st-task-dock" aria-label="Anypoint Task">
            <div className="st-task-dock-title">
              <span>Anypoint Task</span>
              {host?.task && (
                <button type="button" className="st-task-mail" title="Open or close the Inbox of the lab" onClick={() => window.dispatchEvent(new Event('pc-toggle-inbox'))}>
                  Inbox
                </button>
              )}
              <button type="button" title="Close the task (the Anypoint Task button opens it again)" aria-label="Close the task" onClick={() => setTaskDock(false)}>×</button>
            </div>
            <div className="st-task-dock-body">
              {panel ? panel.node : host?.task?.incident ? <IncidentTaskView /> : host?.task ? <LabTaskView /> : <TaskView />}
            </div>
          </aside>
        ) : state.palette && !state.palBottom && (
          <aside className="st-palette" aria-label="Mule Palette">
            {edge('pal', 'x', 170, 560, -1, 'Mule Palette width')}
            <Palette />
          </aside>
        )}
      </div>
      <StatusBar />
      <IconDialog />
      {state.openResource && <OpenResource />}
      <ImportApiDialog />
      {!host && <TaskBrowser />}
    </div>
  )
}

// Standalone: the full screen at /studio. Inside the Platform Lab: `host` and `start` come from the console (EmbeddedStudio).
export default function StudioPage({ host = null, start = null, embedded = false, taskPanel = null }) {
  return (
    <HostCtx.Provider value={host}>
      <StudioProvider start={start} host={host}>
        <TaskPanelCtx.Provider value={taskPanel}>
          <Screen embedded={embedded} />
        </TaskPanelCtx.Provider>
      </StudioProvider>
    </HostCtx.Provider>
  )
}
