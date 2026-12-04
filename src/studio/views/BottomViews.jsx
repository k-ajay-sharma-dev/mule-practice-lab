import { useStudio } from '../store.js'
import { ComponentIcon, UiIcon } from '../icons/StudioIcons.jsx'
import PropertiesView, { useSelectedItem } from './PropertiesView.jsx'
import ProblemsView, { useProblems } from './ProblemsView.jsx'
import ConsoleView from './ConsoleView.jsx'
import './views.css'

export default function BottomViews() {
  const { state, setBottom } = useStudio()
  const problems = useProblems()
  const sel = useSelectedItem()
  const debug = state.perspective === 'debug'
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
    ...(debug ? [{ id: 'debugger', label: 'Mule Debugger', icon: <UiIcon name="debug" size={16} /> }] : []),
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
        {current === 'debugger' && <div className="st-pv-empty">Run the application in debug mode to stop at a breakpoint</div>}
      </div>
    </div>
  )
}
