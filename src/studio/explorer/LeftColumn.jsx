// The left column of the Mule Design perspective: Package Explorer, and under it Outline, APIkit Consoles and MUnit.
import { useState } from 'react'
import { walk } from '../../flow/model.js'
import { COMPONENTS } from '../../flow/catalog.js'
import { useStudio } from '../store.js'
import { ComponentIcon } from '../icons/StudioIcons.jsx'
import ViewButton from '../views/ViewButtons.jsx'
import Explorer from './Explorer.jsx'

const TABS = [
  ['outline', 'Outline'],
  ['apikit', 'APIkit Consoles'],
  ['munit', 'MUnit'],
]

function Outline() {
  const { state, designOf, select, setBottom } = useStudio()
  const design = state.active && /\.xml$/.test(state.active) ? designOf(state.active).design : null
  const rows = []
  if (design) {
    walk(design, (item, ctx) => {
      if (ctx.isRoute) return
      if (ctx.isFlow) rows.push({ id: item.id, flowId: item.id, flow: true, label: item.name || 'Flow' })
      else rows.push({ id: item.id, flowId: ctx.flow.id, type: item.type, label: item.config?.displayName || COMPONENTS[item.type]?.label || item.type })
    })
  }
  if (!rows.length) return <div className="st-out-none">An outline is not available.</div>
  const pick = (r) => {
    select(r.flow ? null : r.id, r.flowId)
    if (!state.session) setBottom('properties')
  }
  return rows.map((r) => (
    <button key={r.id} type="button" className={`st-out-row${r.flow ? '' : ' st-out-child'}${(state.selected ?? state.selectedFlow) === r.id ? ' sel' : ''}`} onClick={() => pick(r)}>
      {!r.flow && <ComponentIcon type={r.type} size={14} />}
      <span>{r.label}</span>
    </button>
  ))
}

export default function LeftColumn({ edge }) {
  const { state, setBottom } = useStudio()
  const [tab, setTab] = useState('outline')
  // 'normal', 'top' (Package Explorer maximized), 'bottom' (the lower views maximized), 'min' (lower views minimized)
  const [mode, setMode] = useState('normal')
  const flip = (to) => setMode((m) => (m === to ? 'normal' : to))
  return (
    <div className="st-left" data-mode={mode}>
      <div className="st-left-top">
        <Explorer
          controls={<ViewButton shape={mode === 'top' ? 'restore' : 'max'} title={mode === 'top' ? 'Restore' : 'Maximize'} aria-label="Maximize the Package Explorer" onClick={() => flip('top')} />}
        />
      </div>
      {mode !== 'top' && (
        <div className="st-out">
          {mode === 'normal' && edge}
          <div className="st-out-tabs" role="tablist">
            {TABS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                title={label}
                onClick={() => {
                  setTab(id)
                  if (mode === 'min') setMode('normal')
                }}
              >
                {label}
              </button>
            ))}
            <span className="st-out-ctl">
              <ViewButton shape={mode === 'min' ? 'restore' : 'min'} title={mode === 'min' ? 'Restore' : 'Minimize'} aria-label="Minimize the outline views" onClick={() => flip('min')} />
              <ViewButton shape={mode === 'bottom' ? 'restore' : 'max'} title={mode === 'bottom' ? 'Restore' : 'Maximize'} aria-label="Maximize the outline views" onClick={() => flip('bottom')} />
            </span>
          </div>
          {mode !== 'min' && (
            <div className="st-out-body">
              {tab === 'outline' && <Outline />}
              {tab === 'apikit' && <div className="st-out-none">There is no data to display</div>}
              {tab === 'munit' &&
                (state.munit ? (
                  <button type="button" className="st-out-row" onClick={() => setBottom('munit')}>Show the results of the last MUnit run</button>
                ) : (
                  <div className="st-out-none">There is no data to display</div>
                ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
