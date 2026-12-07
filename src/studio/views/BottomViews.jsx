import { useEffect, useRef, useState } from 'react'
import { useStudio } from '../store.js'
import { TaskIcon } from '../tasks/task-parts.jsx'
import { ComponentIcon, UiIcon } from '../icons/StudioIcons.jsx'
import PropertiesView, { useSelectedItem } from './PropertiesView.jsx'
import ProblemsView, { useProblems } from './ProblemsView.jsx'
import ConsoleView from './ConsoleView.jsx'
import ClientView from './ClientView.jsx'
import DebuggerView from './DebuggerView.jsx'
import Palette from '../palette/Palette.jsx'
import MunitView from './MunitView.jsx'
import FailureView from '../tasks/FailureView.jsx'
import ViewButton from './ViewButtons.jsx'
import { useHost } from '../host.js'
import './views.css'

const ProgressIcon = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="1.500" y="8.500" width="13" height="5" fill="none" stroke="#8a949c" />
    <rect x="3" y="10" width="6" height="2" fill="#2e9e4f" />
    <path d="M4 3h6M8 1l2.500 2L8 5" fill="none" stroke="#2e9e4f" strokeWidth="1.300" />
  </svg>
)

export default function BottomViews({ paletteDocked = false }) {
  const { state, setBottom, toggle } = useStudio()
  const host = useHost()
  const taskInDock = Boolean(host?.task || state.task)
  const problems = useProblems()
  const errors = problems.filter((p) => p.type === 'error').length
  const sel = useSelectedItem()
  const debug = state.perspective === 'debug'
  const palHere = state.palBottom && state.palette
  // the Mule Debug perspective brings the debugger forward; docking the palette here brings the palette forward
  useEffect(() => {
    if (debug) setBottom('debugger')
  }, [debug, setBottom])
  useEffect(() => {
    if (palHere) setBottom('palette')
  }, [palHere, setBottom])
  const failureId = state.failure?.id
  useEffect(() => {
    if (failureId) setBottom('failure')
  }, [failureId, setBottom])
  const propTitle = sel && !sel.isFlow
    ? sel.item.config?.displayName || sel.def?.label || 'Mule Properties'
    : sel
      ? sel.item.name || 'Flow'
      : 'Mule Properties'
  const [closed, setClosed] = useState([])
  const tabs = [
    ...(palHere || paletteDocked ? [{ id: 'palette', label: 'Mule Palette', icon: <UiIcon name="palette" size={16} /> }] : []),
    {
      id: 'properties',
      label: propTitle,
      icon: sel && !sel.isFlow ? <ComponentIcon type={sel.icon ?? sel.item.type} size={16} /> : <UiIcon name="properties" size={16} />,
    },
    { id: 'console', label: 'Console', icon: <UiIcon name="console" size={16} /> },
    { id: 'problems', label: problems.length ? `Problems (${problems.length} ${problems.length === 1 ? 'item' : 'items'})` : 'Problems', icon: <UiIcon name="problems" size={16} /> },
    { id: 'progress', label: 'Progress', icon: ProgressIcon },
    { id: 'debugger', label: 'Mule Debugger', icon: <UiIcon name="debug" size={16} /> },
    ...(state.running
      ? [{
          id: 'client',
          label: 'Test Client',
          icon: (
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 8h10m-4-4 4 4-4 4" fill="none" stroke="#2f7fd1" strokeWidth="1.600" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ),
        }]
      : []),
    ...(!taskInDock && host?.task ? [{ id: 'labtask', label: 'Anypoint Task', icon: <TaskIcon size={16} /> }] : []),
    ...(state.failure ? [{ id: 'failure', label: 'Failure', icon: <TaskIcon size={16} /> }] : []),
    ...(state.munit ? [{ id: 'munit', label: 'MUnit', icon: <UiIcon name="run" size={16} /> }] : []),
    ...(!taskInDock && state.task ? [{ id: 'task', label: 'Anypoint Task', icon: <TaskIcon size={16} /> }] : []),
  ].filter((t) => !closed.includes(t.id))
  const current = tabs.some((t) => t.id === state.bottom) ? state.bottom : tabs.some((t) => t.id === 'properties') ? 'properties' : tabs[0]?.id
  // the x of a view closes it; anything that brings the view forward again (a menu, a selection, a run) reopens it
  useEffect(() => {
    setClosed((c) => (c.includes(state.bottom) ? c.filter((id) => id !== state.bottom) : c))
  }, [state.bottom])
  useEffect(() => {
    const reset = () => setClosed([])
    window.addEventListener('st-reset-sizes', reset)
    return () => window.removeEventListener('st-reset-sizes', reset)
  }, [])
  const close = (id) => {
    if (id === 'palette') {
      toggle('palette')
      setBottom('properties')
      return
    }
    const at = tabs.findIndex((t) => t.id === id)
    const next = tabs[at + 1] ?? tabs[at - 1]
    if (!next) return
    setBottom(next.id)
    setClosed((c) => [...c, id])
  }
  // errors that arrived while the Problems view was not in front are flagged on its tab until it is opened
  const [fresh, setFresh] = useState(false)
  const lastErrors = useRef(errors)
  useEffect(() => {
    if (errors > lastErrors.current && current !== 'problems') setFresh(true)
    lastErrors.current = errors
  }, [errors, current])
  useEffect(() => {
    if (current === 'problems') setFresh(false)
  }, [current])
  // minimize keeps only the tab strip, maximize gives the whole centre to the views. The row sizes belong to the
  // centre column, so they are set on it directly and removed again to restore the dragged height.
  const [mode, setMode] = useState('normal')
  const root = useRef(null)
  useEffect(() => {
    const centre = root.current?.closest('.st-center')
    if (!centre) return undefined
    if (mode === 'min') centre.style.gridTemplateRows = 'minmax(0, 1fr) 26px'
    else if (mode === 'max') centre.style.gridTemplateRows = '0px minmax(0, 1fr)'
    else centre.style.gridTemplateRows = ''
    return () => {
      centre.style.gridTemplateRows = ''
    }
  }, [mode])
  const pick = (id) => {
    setBottom(id)
    if (mode === 'min') setMode('normal')
  }
  return (
    <div className="st-views" ref={root} data-mode={mode}>
      <div className="st-views-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={t.id === current} data-on={t.id === current} onClick={() => pick(t.id)}>
            {t.icon}
            <span>{t.label}</span>
            {t.id === 'problems' && errors > 0 && (
              <i className={`st-views-badge${fresh ? ' is-new' : ''}`} title={`${errors} error${errors === 1 ? '' : 's'}${fresh ? ', new since you last looked' : ''}`}>
                {errors}
              </i>
            )}
            {t.id === current && (
              <em
                className="st-views-x"
                title="Close"
                onClick={(e) => {
                  e.stopPropagation()
                  close(t.id)
                }}
              >
                <UiIcon name="close" size={9} />
              </em>
            )}
          </button>
        ))}
        <span className="st-views-ctl">
          {current === 'palette' && (
            <button type="button" className="st-winbtn" title="Dock the palette at the right" aria-label="Dock the palette" onClick={() => toggle('palBottom')}>
              ◧
            </button>
          )}
          <ViewButton shape={mode === 'min' ? 'restore' : 'min'} title={mode === 'min' ? 'Restore' : 'Minimize'} aria-label="Minimize the views" onClick={() => setMode(mode === 'min' ? 'normal' : 'min')} />
          <ViewButton shape={mode === 'max' ? 'restore' : 'max'} title={mode === 'max' ? 'Restore' : 'Maximize'} aria-label="Maximize the views" onClick={() => setMode(mode === 'max' ? 'normal' : 'max')} />
        </span>
      </div>
      <div className="st-views-body" hidden={mode === 'min'}>
        {current === 'properties' && <PropertiesView />}
        {current === 'problems' && <ProblemsView />}
        {current === 'console' && <ConsoleView />}
        {current === 'client' && <ClientView />}
        {current === 'debugger' && <DebuggerView />}
        {current === 'progress' && <div className="st-pv-empty">No operations to display at this time.</div>}
        {current === 'palette' && <Palette wide />}
        {current === 'munit' && <MunitView />}
        {current === 'failure' && <FailureView />}
      </div>
    </div>
  )
}
