// The Message Flow canvas of Studio: flows as boxes, circles for components, drag and drop, context menu, zoom.
import { useEffect, useMemo, useRef, useState } from 'react'
import { COMPONENTS } from '../../flow/catalog.js'
import {
  acceptsKind,
  addFlow,
  createNode,
  findItem,
  getContainer,
  insertNode,
  moveNode,
  newId,
  removeNode,
  updateConfig,
} from '../../flow/model.js'
import { PALETTE_DRAG, useStudio } from '../store.js'
import { ComponentIcon, UiIcon } from '../icons/StudioIcons.jsx'
import { CanvasCtx, FlowBox, MOVE_DRAG } from './canvas-parts.jsx'
import './canvas.css'

const NONE = {}
let clip = null // the copied component, shared by every canvas

function fresh(node) {
  node.id = newId()
  for (const slot of ['steps', 'otherwise', 'errorHandlers', 'onComplete']) node[slot]?.forEach(fresh)
  node.routes?.forEach((r) => {
    r.id = newId('r')
    r.steps.forEach(fresh)
  })
  return node
}

// where a component sits: the container key and its index
function placeOf(design, id) {
  const f = findItem(design, id)
  if (!f || f.ctx.isFlow || f.ctx.isRoute) return null
  const owner = f.ctx.ancestors.at(-1) ?? f.ctx.flow
  const key = `${owner.id}:${f.ctx.slot}`
  const list = getContainer(design, key)
  return Array.isArray(list) ? { key, index: list.findIndex((n) => n.id === id) } : null
}

// The quick add list: the components that can go to this place, filtered while typing. Enter takes the first one.
function QuickAdd({ at, onPick, onClose }) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return Object.entries(COMPONENTS)
      .filter(([, def]) => acceptsKind(at.key, def.kind))
      .filter(([type, def]) => words.every((w) => `${def.label} ${type}`.toLowerCase().includes(w)))
      .slice(0, 60)
  }, [q, at.key])
  const left = Math.max(8, Math.min(at.x, window.innerWidth - 268))
  const top = Math.max(8, Math.min(at.y + 8, window.innerHeight - 330))
  return (
    <div className="st-cv-quick-back" onClick={(e) => (e.stopPropagation(), onClose())} onContextMenu={(e) => (e.preventDefault(), onClose())}>
      <div className="st-cv-quick" style={{ left, top }} role="dialog" aria-label="Add a component" onClick={(e) => e.stopPropagation()}>
        <input
          autoFocus
          placeholder="Type to find a component..."
          value={q}
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            else if (e.key === 'ArrowDown') setSel((i) => Math.min(list.length - 1, i + 1))
            else if (e.key === 'ArrowUp') setSel((i) => Math.max(0, i - 1))
            else if (e.key === 'Enter' && list[sel]) onPick(list[sel][0])
            else return
            e.preventDefault()
            e.stopPropagation()
          }}
        />
        <ul>
          {list.map(([type, def], i) => (
            <li key={type} className={i === sel ? 'st-on' : ''} onMouseEnter={() => setSel(i)} onClick={() => onPick(type)}>
              <ComponentIcon type={type} size={18} />
              <span>{def.label}</span>
            </li>
          ))}
          {!list.length && <li className="st-none">No component matches.</li>}
        </ul>
      </div>
    </div>
  )
}

export default function MessageFlow({ path }) {
  const st = useStudio()
  const { state, designOf, setDesign, select, log } = st
  const { design, error } = designOf(path)
  const [zoom, setZoom] = useState(1)
  const [menu, setMenu] = useState(null)
  const [fold, setFold] = useState({ n: 0, mode: 'expand' })
  const ref = useRef(null)
  const sheet = useRef(null)

  const pname = state.project?.name ?? 'project'
  const dRef = useRef(design)
  dRef.current = design
  const commit = (next) => next && next !== dRef.current && setDesign(path, next)

  useEffect(() => {
    if (!menu) return undefined
    const close = () => setMenu(null)
    window.addEventListener('click', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('blur', close)
    }
  }, [menu])

  const breakpoints = state.breakpoints ?? NONE
  const stopId = state.session?.result?.trace?.[state.session.index]?.id ?? null
  const marks = useMemo(() => {
    const out = {}
    const trace = state.lastResponse?.result?.trace
    if (state.running || !Array.isArray(trace)) return out
    for (const t of trace) {
      if (!t?.id) continue
      if (t.kind === 'error') out[t.id] = 'error'
      else if (t.kind === 'step' && out[t.id] !== 'error') out[t.id] = 'ok'
    }
    return out
  }, [state.lastResponse, state.running])

  // a component dropped on a place of the canvas: from the palette (a new one) or from the canvas (a move)
  const drop = (e, key, index) => {
    const d = dRef.current
    const movedId = e.dataTransfer.getData(MOVE_DRAG)
    const type = e.dataTransfer.getData(PALETTE_DRAG)
    if (movedId) {
      const item = findItem(d, movedId)?.item
      const kind = item && COMPONENTS[item.type]?.kind
      if (!kind || !acceptsKind(key, kind)) return log('WARN', `${COMPONENTS[item?.type]?.label ?? 'This component'} cannot go there.`)
      if (key.endsWith(':source')) return log('WARN', 'A source cannot be moved. Drag a new connector instead.')
      commit(moveNode(d, movedId, key, index))
      return undefined
    }
    const def = COMPONENTS[type]
    if (!def) return undefined
    if (!acceptsKind(key, def.kind)) {
      log('WARN', `${def.label} cannot be dropped there.`)
      return undefined
    }
    const node = createNode(type)
    commit(insertNode(d, key, index, node))
    select(node.id, key.split(':')[0])
    return undefined
  }

  // click on the "+" of a place: a list to search, and the component goes there (no dragging)
  const [quick, setQuick] = useState(null)
  const addHere = (type) => {
    const d = dRef.current
    const node = createNode(type)
    commit(insertNode(d, quick.key, quick.index, node))
    select(node.id, quick.key.split(':')[0])
    setQuick(null)
  }

  // while something is dragged the drop places are drawn large, so they are easy to hit
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    // after the browser has taken the drag image: a change of the page inside dragstart can cancel the drag
    const on = () => setTimeout(() => setDragging(true), 0)
    const off = () => setDragging(false)
    window.addEventListener('dragstart', on, true)
    window.addEventListener('dragend', off, true)
    window.addEventListener('drop', off, true)
    return () => {
      window.removeEventListener('dragstart', on, true)
      window.removeEventListener('dragend', off, true)
      window.removeEventListener('drop', off, true)
    }
  }, [])

  const ctx = useMemo(
    () => ({
      breakpoints,
      stopId,
      marks,
      selected: state.selected,
      selectedFlow: state.selectedFlow,
      fold,
      select,
      menu: (e, node, flow) => {
        e.preventDefault()
        e.stopPropagation()
        if (node) select(node.id, flow.id)
        else select(null, flow.id)
        setMenu({ x: e.clientX, y: e.clientY, node, flow })
      },
      rename: (flow, name) => commit(updateConfig(dRef.current, flow.id, { name })),
      drop: (e, key, index) => drop(e, key, index),
      quickAdd: (e, key, index) => setQuick({ x: e.clientX, y: e.clientY, key, index }),
      // a drop on the flow itself, away from every spot: a source goes to the source place, an error handler to the error
      // handling, anything else to the end of the flow
      dropOnFlow: (e, flow) => {
        const kind = COMPONENTS[e.dataTransfer.getData(PALETTE_DRAG)]?.kind
        if (kind === 'source') return drop(e, `${flow.id}:source`, 0)
        if (kind === 'handler') return drop(e, `${flow.id}:errorHandlers`, flow.errorHandlers?.length ?? 0)
        return drop(e, `${flow.id}:steps`, flow.steps.length)
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.selected, state.selectedFlow, fold, select, log, path, breakpoints, stopId, marks],
  )

  const del = (id) => {
    if (!id) return
    commit(removeNode(dRef.current, id))
    select(null, state.selectedFlow)
  }
  const copy = (id) => {
    const item = findItem(dRef.current, id)?.item
    if (item && COMPONENTS[item.type]) clip = structuredClone(item)
  }
  const paste = (at) => {
    if (!clip) return
    const d = dRef.current
    const kind = COMPONENTS[clip.type]?.kind
    const node = fresh(structuredClone(clip))
    const flow = d.flows.find((f) => f.id === (at?.flowId ?? state.selectedFlow)) ?? d.flows[0]
    let key
    let index
    const p = at?.nodeId ? placeOf(d, at.nodeId) : null
    if (p && acceptsKind(p.key, kind)) {
      key = p.key
      index = p.index + 1
    } else if (kind === 'source' && flow.source === null) {
      key = `${flow.id}:source`
      index = 0
    } else if (kind === 'handler' && flow.errorHandlers) {
      key = `${flow.id}:errorHandlers`
      index = flow.errorHandlers.length
    } else if (kind !== 'source' && kind !== 'handler') {
      key = `${flow.id}:steps`
      index = flow.steps.length
    } else {
      log('WARN', 'There is no place to paste this component.')
      return
    }
    commit(insertNode(d, key, index, node))
    select(node.id, flow.id)
  }

  const onKeyDown = (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return
    const mod = e.ctrlKey || e.metaKey
    if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected) {
      e.preventDefault()
      del(state.selected)
    } else if ((e.key === 'F9' || (mod && e.shiftKey && e.key.toLowerCase() === 'b')) && state.selected) {
      e.preventDefault()
      st.toggleBreakpoint?.(state.selected)
    } else if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault()
      st.save([path])
    } else if (mod && e.key.toLowerCase() === 'c' && state.selected) copy(state.selected)
    else if (mod && e.key.toLowerCase() === 'x' && state.selected) {
      copy(state.selected)
      del(state.selected)
    } else if (mod && e.key.toLowerCase() === 'v') paste({ nodeId: state.selected })
  }

  const fit = () => {
    const box = ref.current
    const el = sheet.current
    if (!box || !el) return
    const natural = el.scrollWidth / zoom
    setZoom(Math.max(0.4, Math.min(1, (box.clientWidth - 24) / natural)))
  }
  const step = (d) => setZoom((z) => Math.min(2, Math.max(0.4, Math.round((z + d) * 10) / 10)))

  if (error || !design) {
    return <div className="st-placeholder">This file cannot be shown on the canvas: {error ?? 'no design'}. Open the Configuration XML tab to fix it.</div>
  }

  return (
    <CanvasCtx.Provider value={ctx}>
      <div
        className={`st-cv${dragging ? ' st-dragging' : ''}`}
        ref={ref}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onClick={() => select(null, null)}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY, node: null, flow: null })
        }}
      >
        <div className="st-cv-toolbar" onClick={(e) => e.stopPropagation()}>
          <button title="Add Flow" onClick={() => commit(addFlow(design, 'flow'))}>
            <UiIcon name="add" size={12} /> Flow
          </button>
          <button title="Add Sub Flow" onClick={() => commit(addFlow(design, 'sub-flow'))}>
            <UiIcon name="add" size={12} /> Sub Flow
          </button>
          <span className="st-cv-sep" />
          <button title="Zoom out" aria-label="Zoom out" onClick={() => step(-0.1)}>-</button>
          <span className="st-cv-zoom">{Math.round(zoom * 100)}%</span>
          <button title="Zoom in" aria-label="Zoom in" onClick={() => step(0.1)}>+</button>
          <button title="Fit" onClick={fit}>Fit</button>
        </div>
        <div className="st-cv-scroll">
          <div className="st-cv-sheet" ref={sheet} style={{ zoom }}>
            {design.flows.length === 0 && <p className="st-cv-empty">To get started, drag an operation or scope from the Mule Palette</p>}
            {design.flows.map((f) => (
              <FlowBox key={f.id} flow={f} />
            ))}
          </div>
        </div>
        {quick && <QuickAdd at={quick} onPick={addHere} onClose={() => setQuick(null)} />}
        {menu && (
          <ul className="st-cv-menu" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
            <li onClick={() => (log('INFO', `Run project ${pname}`), setMenu(null))}>Run project {pname}</li>
            <li onClick={() => (log('INFO', `Debug project ${pname}`), setMenu(null))}>Debug project {pname}</li>
            <li className="st-rule" />
            <li className={st.state.past.length ? '' : 'st-off'} onClick={() => (st.undo(), setMenu(null))}>Undo</li>
            <li className={st.state.future.length ? '' : 'st-off'} onClick={() => (st.redo(), setMenu(null))}>Redo</li>
            <li className="st-rule" />
            <li onClick={() => (st.setView(path, 'xml'), setMenu(null))}>Go To XML...</li>
            <li
              className={menu.node ? '' : 'st-off'}
              onClick={() => (menu.node && st.toggleBreakpoint?.(menu.node.id), setMenu(null))}
            >
              {menu.node && breakpoints[menu.node.id] ? 'Remove Breakpoint' : 'Add Breakpoint'}
            </li>
            <li className={menu.node ? '' : 'st-off'} onClick={() => (menu.node && del(menu.node.id), setMenu(null))}>Delete</li>
            <li className="st-rule" />
            <li onClick={() => (setFold((f) => ({ n: f.n + 1, mode: 'collapse' })), setMenu(null))}>Collapse All</li>
            <li onClick={() => (setFold((f) => ({ n: f.n + 1, mode: 'expand' })), setMenu(null))}>Expand All</li>
          </ul>
        )}
      </div>
    </CanvasCtx.Provider>
  )
}
