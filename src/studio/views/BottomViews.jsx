import { useEffect } from 'react'
import { useStudio } from '../store.js'
import TaskView from '../tasks/TaskView.jsx'
import { TaskIcon } from '../tasks/task-parts.jsx'
import { ComponentIcon, UiIcon } from '../icons/StudioIcons.jsx'
import PropertiesView, { useSelectedItem } from './PropertiesView.jsx'
import ProblemsView, { useProblems } from './ProblemsView.jsx'
import ConsoleView from './ConsoleView.jsx'
import ClientView from './ClientView.jsx'
import DebuggerView from './DebuggerView.jsx'
import MunitView from './MunitView.jsx'
import FailureView from '../tasks/FailureView.jsx'
import LabTaskView from '../tasks/LabTaskView.jsx'
import { useHost } from '../host.js'
import './views.css'

export default function BottomViews() {
  const { state, setBottom } = useStudio()
  const host = useHost()
  const labTask = Boolean(host?.task)
  useEffect(() => {
    if (labTask) setBottom('labtask')
  }, [labTask, setBottom])
  const problems = useProblems()
  const sel = useSelectedItem()
  const debug = state.perspective === 'debug'
  // a task that starts becomes the visible bottom view
  const taskId = state.task?.problem?.id
  useEffect(() => {
    if (taskId) setBottom('task')
  }, [taskId, setBottom])
  const failureId = state.failure?.id
  useEffect(() => {
    if (failureId) setBottom('failure')
  }, [failureId, setBottom])
  const propTitle = sel && !sel.isFlow
    ? sel.item.config?.displayName || sel.def?.label || 'Mule Properties'
    : sel
      ? sel.item.name || 'Flow'
      : 'Mule Properties'
  const tabs = [
    {
      id: 'properties',
      label: propTitle,
      icon: sel && !sel.isFlow ? <ComponentIcon type={sel.item.type} size={16} /> : <UiIcon name="properties" size={16} />,
    },
    { id: 'problems', label: problems.length ? `Problems (${problems.length})` : 'Problems', icon: <UiIcon name="problems" size={16} /> },
    { id: 'console', label: 'Console', icon: <UiIcon name="console" size={16} /> },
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
    ...(debug || state.session ? [{ id: 'debugger', label: 'Mule Debugger', icon: <UiIcon name="debug" size={16} /> }] : []),
    ...(host?.task ? [{ id: 'labtask', label: 'Task', icon: <TaskIcon size={16} /> }] : []),
    ...(state.failure ? [{ id: 'failure', label: 'Failure', icon: <TaskIcon size={16} /> }] : []),
    ...(state.munit ? [{ id: 'munit', label: 'MUnit', icon: <UiIcon name="run" size={16} /> }] : []),
    ...(state.task ? [{ id: 'task', label: 'Task', icon: <TaskIcon size={16} /> }] : []),
  ]
  const current = tabs.some((t) => t.id === state.bottom) ? state.bottom : 'properties'
  return (
    <div className="st-views">
      <div className="st-views-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={t.id === current} data-on={t.id === current} onClick={() => setBottom(t.id)}>
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>
      <div className="st-views-body">
        {current === 'properties' && <PropertiesView />}
        {current === 'problems' && <ProblemsView />}
        {current === 'console' && <ConsoleView />}
        {current === 'client' && <ClientView />}
        {current === 'debugger' && <DebuggerView />}
        {current === 'munit' && <MunitView />}
        {current === 'failure' && <FailureView />}
        {current === 'labtask' && <LabTaskView />}
        {current === 'task' && <TaskView />}
      </div>
    </div>
  )
}
