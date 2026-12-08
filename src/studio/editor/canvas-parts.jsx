// The pieces of the Message Flow canvas: drop spots, component circles, scopes, routers, flow boxes.
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { COMPONENTS } from '../../flow/catalog.js'
import { ComponentIcon } from '../icons/StudioIcons.jsx'

export const CanvasCtx = createContext(null)
export const MOVE_DRAG = 'application/x-studio-move'

const labelOf = (node) => node.config?.displayName || (COMPONENTS[node.type]?.label ?? node.type)
const SUB_TYPES = new Set(['set-payload', 'logger', 'flow-ref', 'http-listener', 'http-request', 'set-variable'])
// a short line under the name of a component: the value, message, target or path
function subtitleOf(node) {
  if (!SUB_TYPES.has(node.type)) return ''
  let t = ''
  try {
    t = String(COMPONENTS[node.type]?.summary?.(node.config ?? {}) ?? '')
  } catch {
    return ''
  }
  t = t.replace(/\s+/g, ' ').replace(/^#\[|\]$/g, '').trim()
  return t.length > 22 ? `${t.slice(0, 21)}...` : t
}
const hasDrag = (e) => e.dataTransfer.types.length > 0

// The inside of a scope or a route takes a drop: whatever no spot or component in it took goes to its end. `skip` names
// a part (the title of a scope) where the drop belongs to the row outside, before or after the scope.
function useDropInto(ownerKey, count, skip) {
  const c = useContext(CanvasCtx)
  const [over, setOver] = useState(false)
  if (!ownerKey) return [false, {}]
  const outside = (e) => skip && e.target.closest?.(skip)
  return [
    over,
    {
      'data-into': true,
      onDragOverCapture: (e) => {
        // something deeper takes the drop over: only one place is marked at a time
        if (e.target.closest?.('.st-cv-spot, .st-cv-cell, [data-into]') !== e.currentTarget) setOver(false)
      },
      onDragOver: (e) => {
        if (!hasDrag(e)) return
        if (outside(e)) return setOver(false)
        e.preventDefault()
        e.stopPropagation()
        setOver(true)
      },
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOver(false)
      },
      onDrop: (e) => {
        setOver(false)
        if (outside(e)) return
        e.preventDefault()
        e.stopPropagation()
        c.drop(e, ownerKey, count)
      },
    },
  ]
}

// A small spot between two circles: an arrow, and a "+" when something is dragged over it or the mouse is on it.
export function Spot({ ownerKey, index, last = false, first = false }) {
  const c = useContext(CanvasCtx)
  const [over, setOver] = useState(false)
  return (
    <span
      className={`st-cv-spot${over ? ' st-over' : ''}${last ? ' st-last' : ''}${first ? ' st-first' : ''}`}
      onDragOver={(e) => {
        if (!hasDrag(e)) return
        e.preventDefault()
        e.stopPropagation()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setOver(false)
        c.drop(e, ownerKey, index)
      }}
      onClick={(e) => {
        e.stopPropagation()
        c.quickAdd(e, ownerKey, index)
      }}
      title="Click to add a component here"
    >
      <span className="st-cv-line" />
      <span className="st-cv-plus">+</span>
    </span>
  )
}

// A component and the spot before it. A drop anywhere on the cell goes before the component (left half) or after it (right
// half), so the learner does not have to hit the small spot between two components. In a stacked list (error handlers)
// the halves are the upper and the lower one.
function Cell({ ownerKey, index, vertical, children }) {
  const c = useContext(CanvasCtx)
  const [side, setSide] = useState(null)
  const half = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    const after = vertical ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2
    return after ? 'after' : 'before'
  }
  return (
    <span
      className={`st-cv-cell${side ? ` st-drop-${side}` : ''}`}
      // one insertion line at a time: a spot or a component inside this one takes the drop over
      onDragOverCapture={(e) => {
        if (e.target.closest?.('.st-cv-spot, .st-cv-cell, [data-into]') !== e.currentTarget) setSide(null)
      }}
      onDragOver={(e) => {
        if (!hasDrag(e)) return
        e.preventDefault()
        e.stopPropagation()
        setSide(half(e))
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setSide(null)
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        const s = half(e)
        setSide(null)
        c.drop(e, ownerKey, s === 'after' ? index + 1 : index)
      }}
    >
      {children}
    </span>
  )
}

// A row of steps with a drop spot before, between and after them. Error handlers are stacked, as in Studio.
export function Steps({ ownerKey, list, flow, empty = 'Process', vertical = false }) {
  const c = useContext(CanvasCtx)
  const items = list ?? []
  const [into, drop] = useDropInto(ownerKey, items.length)
  return (
    <div className={`st-cv-steps${vertical ? ' st-vertical' : ''}${into ? ' st-into' : ''}`} {...drop}>
      {items.length === 0 && (
        <>
          <Spot ownerKey={ownerKey} index={0} first last />
          <button
            type="button"
            className="st-cv-hint st-cv-hint-action"
            onClick={(e) => {
              e.stopPropagation()
              c.quickAdd(e, ownerKey, 0)
            }}
            title="Drag a component here, or click to choose one"
          >
            {empty} <span className="st-cv-hint-plus" aria-hidden="true">+</span>
          </button>
        </>
      )}
      {items.map((n, i) => (
        <Cell key={n.id} ownerKey={ownerKey} index={i} vertical={vertical}>
          <Spot ownerKey={ownerKey} index={i} first={i === 0} />
          <Node node={n} flow={flow} />
        </Cell>
      ))}
      {items.length > 0 && <Spot ownerKey={ownerKey} index={items.length} last />}
    </div>
  )
}

// Scroll the component of the current debugger stop into view.
function useStopScroll(ref, current) {
  useEffect(() => {
    if (current) ref.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [ref, current])
}

function Tile({ node, flow }) {
  const c = useContext(CanvasCtx)
  const selected = c.selected === node.id
  const current = c.stopId === node.id
  const mark = c.marks?.[node.id]
  const ref = useRef(null)
  useStopScroll(ref, current)
  const sub = subtitleOf(node)
  return (
    <div
      ref={ref}
      data-nid={node.id}
      onDoubleClick={(e) => {
        if (node.type !== 'flow-ref') return
        e.stopPropagation()
        c.goFlow(node.config?.name)
      }}
      className={`st-cv-tile${selected ? ' st-sel' : ''}${current ? ' st-stop' : ''}${mark ? ` st-ran-${mark}` : ''}`}
      draggable
      onDragStart={(e) => {
        // or the scope around it would put its own id on the drag, and the whole scope would move
        e.stopPropagation()
        e.dataTransfer.setData(MOVE_DRAG, node.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onClick={(e) => {
        e.stopPropagation()
        c.select(node.id, flow.id)
      }}
      onContextMenu={(e) => c.menu(e, node, flow)}
      title={sub ? `${labelOf(node)}: ${COMPONENTS[node.type].summary(node.config ?? {})}` : labelOf(node)}
    >
      <span className="st-cv-icon">
        <ComponentIcon type={node.type} size={56} />
        {c.breakpoints?.[node.id] && <span className="st-cv-bp" title="Breakpoint" />}
        {mark === 'ok' && <span className="st-cv-ok" title="Ran" />}
        {mark === 'error' && <span className="st-cv-bad" title="Failed" />}
      </span>
      {current && <span className="st-cv-arrow" />}
      <Caption node={node} />
      {sub && <span className="st-cv-sub">{sub}</span>}
    </div>
  )
}

// under a component Studio writes its type in grey and, when it has one of its own, the display name below it
function Caption({ node }) {
  const type = COMPONENTS[node.type]?.label ?? node.type
  const name = node.config?.displayName
  if (!name || name === type) return <span className="st-cv-name">{type}</span>
  return (
    <>
      <span className="st-cv-type">{type}</span>
      <span className="st-cv-name">{name}</span>
    </>
  )
}

// Choice, Scatter-Gather and the other routers: the router's own icon on the left, its routes stacked on the right
function Router({ node, flow, children }) {
  const c = useContext(CanvasCtx)
  const selected = c.selected === node.id
  const current = c.stopId === node.id
  const mark = c.marks?.[node.id]
  const ref = useRef(null)
  useStopScroll(ref, current)
  return (
    <div
      ref={ref}
      data-nid={node.id}
      className={`st-cv-router${selected ? ' st-sel' : ''}${current ? ' st-stop' : ''}${mark ? ` st-ran-${mark}` : ''}`}
      onClick={(e) => {
        e.stopPropagation()
        c.select(node.id, flow.id)
      }}
      onContextMenu={(e) => c.menu(e, node, flow)}
      draggable
      onDragStart={(e) => {
        e.stopPropagation()
        e.dataTransfer.setData(MOVE_DRAG, node.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
    >
      {current && <span className="st-cv-arrow" />}
      <div className="st-cv-router-head" title={labelOf(node)}>
        <span className="st-cv-icon">
          <ComponentIcon type={node.type} size={56} />
          {c.breakpoints?.[node.id] && <span className="st-cv-bp" title="Breakpoint" />}
        </span>
        <Caption node={node} />
      </div>
      {children}
    </div>
  )
}

const routeTitle = (node, route, i) => {
  if (node.type === 'batch-job') return route.config?.name || `Batch Step ${i + 1}`
  if (node.type === 'choice') return `When: ${String(route.config?.expression ?? '').replace(/^#\[|\]$/g, '')}`
  return `Route ${i + 1}`
}

function Box({ node, flow, title, sub, into, children }) {
  const c = useContext(CanvasCtx)
  const [over, drop] = useDropInto(into, node.steps?.length ?? 0, '.st-cv-box-title, .st-cv-errors')
  const [shut, setShut] = useState(false)
  const selected = c.selected === node.id
  const current = c.stopId === node.id
  const mark = c.marks?.[node.id]
  const ref = useRef(null)
  useStopScroll(ref, current)
  return (
    <div
      ref={ref}
      data-nid={node.id}
      {...drop}
      className={`${over ? 'st-into ' : ''}st-cv-box st-kind-${COMPONENTS[node.type]?.kind}${selected ? ' st-sel' : ''}${current ? ' st-stop' : ''}${mark ? ` st-ran-${mark}` : ''}`}
      onClick={(e) => {
        e.stopPropagation()
        c.select(node.id, flow.id)
      }}
      onContextMenu={(e) => c.menu(e, node, flow)}
      draggable
      onDragStart={(e) => {
        e.stopPropagation()
        e.dataTransfer.setData(MOVE_DRAG, node.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
    >
      <div className="st-cv-box-title">
        <Tri open={!shut} onClick={() => setShut(!shut)} label={shut ? 'Expand' : 'Collapse'} />
        {c.breakpoints?.[node.id] && <span className="st-cv-bp st-inline" title="Breakpoint" />}
        <span>
          {title}
          {sub && <span className="st-cv-box-sub">{sub}</span>}
        </span>
      </div>
      {current && <span className="st-cv-arrow" />}
      {!shut && children}
    </div>
  )
}

export function Node({ node, flow }) {
  const c = useContext(CanvasCtx)
  const def = COMPONENTS[node.type]
  if (!def) return null
  if (def.kind === 'router') {
    // a Batch Job keeps its titled box: its steps side by side under Process Records, then On Complete
    const batch = node.type === 'batch-job'
    const Frame = batch ? Box : Router
    const routes = (
        <div className="st-cv-routes">
          {node.routes?.map((r, i) => (
            <div
              key={r.id}
              className={`st-cv-route${c.selected === r.id ? ' st-sel' : ''}`}
              onClick={(e) => {
                e.stopPropagation()
                c.select(r.id, flow.id)
              }}
            >
              <div className="st-cv-route-title" title={routeTitle(node, r, i)}>{routeTitle(node, r, i)}</div>
              <Steps ownerKey={`${r.id}:steps`} list={r.steps} flow={flow} empty={batch ? 'Processors' : 'Process'} />
            </div>
          ))}
          {node.otherwise && (
            <div className="st-cv-route st-default">
              <div className="st-cv-route-title">Default</div>
              <Steps ownerKey={`${node.id}:otherwise`} list={node.otherwise} flow={flow} />
            </div>
          )}
        </div>
    )
    return (
      <Frame node={node} flow={flow} title={labelOf(node)}>
        {batch ? (
          <div className="st-cv-batch">
            <div className="st-cv-phase">
              <div className="st-cv-phase-title">Process Records</div>
              {routes}
            </div>
            {node.onComplete && (
              <div className="st-cv-phase st-complete">
                <div className="st-cv-phase-title">On Complete</div>
                <Steps ownerKey={`${node.id}:onComplete`} list={node.onComplete} flow={flow} />
              </div>
            )}
          </div>
        ) : (
          routes
        )}
      </Frame>
    )
  }
  if (def.kind === 'scope' || def.kind === 'handler') {
    const type = def.kind === 'handler' ? node.config?.type : ''
    return (
      <Box node={node} flow={flow} title={labelOf(node)} sub={type && type !== 'ANY' ? `type: ${type}` : ''} into={`${node.id}:steps`}>
        <Steps ownerKey={`${node.id}:steps`} list={node.steps} flow={flow} />
        {node.onComplete && (
          <div className="st-cv-route">
            <div className="st-cv-route-title">On Complete</div>
            <Steps ownerKey={`${node.id}:onComplete`} list={node.onComplete} flow={flow} />
          </div>
        )}
        {node.errorHandlers && <ScopeErrors node={node} flow={flow} />}
      </Box>
    )
  }
  return <Tile node={node} flow={flow} />
}

const NO_HANDLER = 'Drop On Error Continue or On Error Propagate here'

// the Error handling part of a Try scope: closed while it is empty
function ScopeErrors({ node, flow }) {
  const count = node.errorHandlers.length
  const [open, setOpen] = useState(count > 0)
  useEffect(() => {
    if (count) setOpen(true)
  }, [count])
  // a drop on the heading or beside the handlers belongs to this Try, not to whatever is around it
  const [over, drop] = useDropInto(`${node.id}:errorHandlers`, count)
  return (
    <div className={`st-cv-errors${over ? ' st-into' : ''}`} {...drop} onClick={(e) => e.stopPropagation()}>
      <div className="st-cv-errors-head">
        <Tri open={open} onClick={() => setOpen(!open)} label="Toggle error handling" />
        <span onClick={() => setOpen(!open)}>Error handling</span>
      </div>
      {open && <Steps ownerKey={`${node.id}:errorHandlers`} list={node.errorHandlers} flow={flow} empty={NO_HANDLER} vertical />}
    </div>
  )
}

function FlowName({ flow }) {
  const c = useContext(CanvasCtx)
  const [edit, setEdit] = useState(null)
  useEffect(() => {
    if (c.renameId === flow.id) {
      setEdit(flow.name)
      c.clearRename()
    }
  }, [c.renameId]) // eslint-disable-line react-hooks/exhaustive-deps
  const done = (save) => {
    const v = (edit ?? '').trim()
    setEdit(null)
    if (save && v && v !== flow.name) c.rename(flow, v)
  }
  if (edit !== null) {
    return (
      <input
        className="st-cv-rename"
        autoFocus
        value={edit}
        onChange={(e) => setEdit(e.target.value)}
        onBlur={() => done(true)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') done(true)
          if (e.key === 'Escape') done(false)
        }}
      />
    )
  }
  return (
    <span
      className="st-cv-flow-name"
      onDoubleClick={(e) => {
        e.stopPropagation()
        setEdit(flow.name)
      }}
      title="Double click to rename"
    >
      {flow.name}
    </span>
  )
}

function Tri({ open, onClick, label }) {
  return (
    <button
      className={`st-cv-tri${open ? ' st-open' : ''}`}
      aria-label={label}
      aria-expanded={open}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    />
  )
}

export function FlowBox({ flow }) {
  const c = useContext(CanvasCtx)
  const isFlow = flow.kind === 'flow'
  const isErrorHandler = flow.kind === 'error-handler'
  const [errOpen, setErrOpen] = useState(!!flow.errorHandlers?.length)
  // a drop anywhere on the flow that no spot or component took goes to the end of the flow
  const [over, setOver] = useState(false)
  const [open, setOpen] = useState(true)
  const fold = c.fold
  useEffect(() => {
    if (fold.n > 0 && (!fold.only || fold.only === flow.id)) setOpen(fold.mode === 'expand')
  }, [fold.n, fold.mode]) // eslint-disable-line react-hooks/exhaustive-deps
  const handlers = flow.errorHandlers ?? []
  // a handler added from the Properties view is shown at once
  useEffect(() => {
    if (handlers.length) setErrOpen(true)
  }, [handlers.length])
  const hasResponse = isFlow && !!flow.source && /listener/.test(flow.source.type)
  return (
    <section
      data-flow-id={flow.id}
      className={`st-cv-flow${c.selectedFlow === flow.id && !c.selected ? ' st-sel' : ''}${over ? ' st-flow-over' : ''}`}
      onDragOver={(e) => {
        if (!hasDrag(e)) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        c.dropOnFlow(e, flow)
      }}
      onClick={(e) => {
        e.stopPropagation()
        c.select(null, flow.id)
      }}
      onContextMenu={(e) => c.menu(e, null, flow)}
    >
      <header className="st-cv-flow-head" title={isErrorHandler ? 'Error Handler' : isFlow ? 'Flow' : 'Sub Flow'}>
        <Tri open={open} onClick={() => setOpen(!open)} label={open ? 'Collapse flow' : 'Expand flow'} />
        <FlowName flow={flow} />
        {!open && <span className="st-cv-tag">{isErrorHandler ? `${handlers.length} handlers` : `${flow.steps?.length ?? 0} components`}</span>}
      </header>
      {open && (
        <>
          {!isErrorHandler && (
            <div className={`st-cv-flow-body${isFlow ? '' : ' st-sub'}`}>
              {isFlow && (
                <div className="st-cv-source">
                  {flow.source ? <Node node={flow.source} flow={flow} /> : <SourceDrop flow={flow} />}
                </div>
              )}
              {isFlow && <div className="st-cv-divider" />}
              <div className="st-cv-process">
                <Steps ownerKey={`${flow.id}:steps`} list={flow.steps} flow={flow} />
              </div>
              {hasResponse && (
                <>
                  <div className="st-cv-response">
                    <span className="st-cv-resp-icon">
                      <ComponentIcon type="response" size={56} />
                    </span>
                  </div>
                  <div className="st-cv-return" />
                </>
              )}
            </div>
          )}
          {isErrorHandler && <Steps ownerKey={`${flow.id}:errorHandlers`} list={handlers} flow={flow} empty={NO_HANDLER} vertical />}
          {isFlow && (
            <div className="st-cv-errors">
              <div className="st-cv-errors-head">
                <Tri open={errOpen} onClick={() => setErrOpen(!errOpen)} label="Toggle error handling" />
                <span onClick={() => setErrOpen(!errOpen)}>Error handling</span>
                {handlers.length > 0 && <span className="st-cv-tag">{handlers.length}</span>}
                {!handlers.length && flow.handlerRef && <span className="st-cv-tag">uses {flow.handlerRef}</span>}
              </div>
              {errOpen && (
                <Steps ownerKey={`${flow.id}:errorHandlers`} list={handlers} flow={flow} empty={NO_HANDLER} vertical />
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function SourceDrop({ flow }) {
  const c = useContext(CanvasCtx)
  const [over, setOver] = useState(false)
  return (
    <div
      title="Drag a connector here, or click to pick one"
      onClick={(e) => {
        e.stopPropagation()
        c.quickAdd(e, `${flow.id}:source`, 0)
      }}
      className={`st-cv-source-drop${over ? ' st-over' : ''}`}
      onDragOver={(e) => {
        if (!hasDrag(e)) return
        e.preventDefault()
        e.stopPropagation()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setOver(false)
        c.drop(e, `${flow.id}:source`, 0)
      }}
    >
      <span className="st-cv-ph">Source</span>
    </div>
  )
}
