// The Message Flow canvas of Studio: flows as boxes, circles for components, drag and drop, context menu, zoom.
import { useEffect, useMemo, useRef, useState } from 'react'
import { BLOCKS } from '../palette/paletteTree.js'
import { COMPONENTS } from '../../flow/catalog.js'
import {
  acceptsKind,
  addBatchStep,
  addFlow,
  batchJobFor,
  createNode,
  findItem,
  insertNode,
  moveNode,
  removeNode,
  removeRoute,
  updateConfig,
} from '../../flow/model.js'
import { PALETTE_DRAG, useStudio } from '../store.js'
import { useActions } from '../chrome/actions.js'
import { ComponentIcon } from '../icons/StudioIcons.jsx'
import { CanvasCtx, FlowBox, MOVE_DRAG } from './canvas-parts.jsx'
import { copy as clipCopy, hasClip, paste as clipPaste } from '../clipboard.js'
import { useFlowLine } from './canvas-align.js'
import './canvas.css'

const NONE = {}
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
  const actions = useActions()
  const { state, designOf, setDesign, select: choose, log, setBottom } = st
  // as in Studio: choosing (or adding) a component or a flow brings the Mule Properties view forward, whatever view was
  // in front; a paused debugger stays where it is
  const select = (id, flowId) => {
    choose(id, flowId)
    if ((id || flowId) && !state.session) setBottom('properties')
  }
  const { design, error } = designOf(path)
  const [zoom, setZoom] = useState(1)
  const [menu, setMenu] = useState(null)
  const [fold, setFold] = useState({ n: 0, mode: 'expand', only: null })
  const [renameId, setRenameId] = useState(null)
  const ref = useRef(null)
  const sheet = useRef(null)
  useFlowLine(sheet)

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
    if (BLOCKS.includes(type)) return addBlock(type)
    if (type === 'batch-step') {
      const job = batchJobFor(d, key, index)
      if (!job) return log('WARN', 'A Batch Step goes inside a Batch Job. Add a Batch Job first.')
      const added = addBatchStep(d, job.id)
      commit(added.design)
      select(added.id, findItem(added.design, added.id).ctx.flow.id)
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

  // a Flow, Sub Flow or Error Handler dragged from the palette is a new block at the end of the file
  const addBlock = (type) => {
    const next = addFlow(dRef.current, type)
    commit(next)
    select(null, next.flows.at(-1).id)
  }

  const ctx = useMemo(
    () => ({
      breakpoints,
      stopId,
      marks,
      selected: state.selected,
      selectedFlow: state.selectedFlow,
      fold,
      select,
      renameId,
      clearRename: () => setRenameId(null),
      // double click on a Flow Reference: select the flow it points to and scroll to it
      goFlow: (name) => {
        const f = dRef.current.flows.find((x) => x.name === name)
        if (!f) return log('WARN', `There is no flow named '${name ?? ''}' in this file.`)
        select(null, f.id)
        ref.current?.querySelector(`[data-flow-id="${f.id}"]`)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
        return undefined
      },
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
        const type = e.dataTransfer.getData(PALETTE_DRAG)
        if (BLOCKS.includes(type)) return addBlock(type)
        const movedId = e.dataTransfer.getData(MOVE_DRAG)
        const movedType = movedId ? findItem(dRef.current, movedId)?.item?.type : null
        const kind = COMPONENTS[movedType ?? type]?.kind
        if (flow.kind === 'error-handler') {
          if (kind === 'handler') return drop(e, `${flow.id}:errorHandlers`, flow.errorHandlers?.length ?? 0)
          log('WARN', 'Only On Error Continue or On Error Propagate can go in an Error Handler.')
          return undefined
        }
        if (kind === 'source') return drop(e, `${flow.id}:source`, 0)
        if (kind === 'handler') return drop(e, `${flow.id}:errorHandlers`, flow.errorHandlers?.length ?? 0)
        return drop(e, `${flow.id}:steps`, flow.steps.length)
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.selected, state.selectedFlow, fold, renameId, select, log, path, breakpoints, stopId, marks],
  )

  const del = (id) => {
    if (!id) return
    // a branch of a router (a batch step, a When) goes too, though the last one stays
    commit(findItem(dRef.current, id)?.ctx.isRoute ? removeRoute(dRef.current, id) : removeNode(dRef.current, id))
    // nothing stays chosen, so a second Delete does not take the flow with it
    select(null, null)
  }
  // a Flow, Sub Flow or Error Handler goes with everything in it (Undo brings it back)
  const delFlow = (id) => {
    if (!id) return
    commit({ ...dRef.current, flows: dRef.current.flows.filter((f) => f.id !== id) })
    select(null, null)
  }
  const copy = (id) => clipCopy(dRef.current, id)
  const paste = (at) => {
    const r = clipPaste(dRef.current, { nodeId: at?.nodeId, flowId: at?.flowId ?? state.selectedFlow })
    if (!r.design) {
      if (r.error && hasClip()) log('WARN', r.error)
      return
    }
    commit(r.design)
    select(r.newId, r.flowId)
  }

  const onKeyDown = (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return
    const mod = e.ctrlKey || e.metaKey
    if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected) {
      e.preventDefault()
      del(state.selected)
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedFlow) {
      e.preventDefault()
      delFlow(state.selectedFlow)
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
    else if (e.key === 'Enter' && state.selected) {
      e.preventDefault()
      st.setBottom?.('properties')
    } else if (e.key.startsWith('Arrow') && !mod) {
      const els = [...(ref.current?.querySelectorAll('[data-nid]') ?? [])].filter((el) => el.offsetParent)
      if (!els.length) return
      const cur = els.findIndex((el) => el.dataset.nid === state.selected)
      let next = null
      if (cur < 0) next = els[0]
      else if (e.key === 'ArrowRight') next = els[cur + 1]
      else if (e.key === 'ArrowLeft') next = els[cur - 1]
      else {
        const r0 = els[cur].getBoundingClientRect()
        const cx = r0.left + r0.width / 2
        const cy = r0.top + r0.height / 2
        const dir = e.key === 'ArrowDown' ? 1 : -1
        let best = Infinity
        els.forEach((el, i) => {
          if (i === cur || el.contains(els[cur]) || els[cur].contains(el)) return
          const r = el.getBoundingClientRect()
          const dy = (r.top + r.height / 2 - cy) * dir
          if (dy < 8) return
          const score = dy + Math.abs(r.left + r.width / 2 - cx) * 2
          if (score < best) (best = score), (next = el)
        })
      }
      if (!next) return
      e.preventDefault()
      select(next.dataset.nid, next.closest('[data-flow-id]')?.dataset.flowId)
      next.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    }
  }

  // the menu stays inside the window: near the bottom or the right edge it opens upwards or leftwards
  const onScreen = (el) => {
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    el.style.left = `${Math.max(4, Math.min(menu.x, window.innerWidth - width - 4))}px`
    el.style.top = `${Math.max(4, Math.min(menu.y, window.innerHeight - height - 4))}px`
    el.style.maxHeight = `${window.innerHeight - 8}px`
    el.style.overflowY = 'auto'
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
          <button title="Zoom out" aria-label="Zoom out" onClick={() => step(-0.1)}>-</button>
          <span className="st-cv-zoom">{Math.round(zoom * 100)}%</span>
          <button title="Zoom in" aria-label="Zoom in" onClick={() => step(0.1)}>+</button>
          <button title="Fit" onClick={fit}>Fit</button>
        </div>
        <div
          className="st-cv-scroll"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(PALETTE_DRAG)) e.preventDefault()
          }}
          onDrop={(e) => {
            const type = e.dataTransfer.getData(PALETTE_DRAG)
            const empty = !dRef.current.flows.length && COMPONENTS[type]
            if (!BLOCKS.includes(type) && !empty) return
            e.preventDefault()
            if (!empty) return addBlock(type)
            // dropped on an empty canvas: a new flow holds the component, as in Studio
            const base = addFlow(dRef.current, 'flow')
            const flow = base.flows.at(-1)
            const node = createNode(type)
            const key = COMPONENTS[type].kind === 'source' ? `${flow.id}:source` : COMPONENTS[type].kind === 'handler' ? `${flow.id}:errorHandlers` : `${flow.id}:steps`
            commit(insertNode(base, key, 0, node))
            select(node.id, flow.id)
          }}
        >
          <div className="st-cv-sheet" ref={sheet} style={{ zoom }}>
            {design.flows.length === 0 && <p className="st-cv-empty">To get started, drag an operation or scope from the Mule Palette</p>}
            {design.flows.map((f) => (
              <FlowBox key={f.id} flow={f} />
            ))}
          </div>
        </div>
        {quick && <QuickAdd at={quick} onPick={addHere} onClose={() => setQuick(null)} />}
        {menu && (
          <ul className="st-cv-menu" ref={onScreen} key={`${menu.x}:${menu.y}`} style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
            <li className={state.running ? 'st-off' : ''} onClick={() => (actions.run(), setMenu(null))}>Run project {pname}</li>
            <li className={state.running ? 'st-off' : ''} onClick={() => (actions.debug(), setMenu(null))}>Debug project {pname}</li>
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
            <li className={menu.node ? '' : 'st-off'} onClick={() => (menu.node && (copy(menu.node.id), del(menu.node.id)), setMenu(null))}>Cut</li>
            <li className={menu.node ? '' : 'st-off'} onClick={() => (menu.node && copy(menu.node.id), setMenu(null))}>Copy</li>
            <li className={hasClip() ? '' : 'st-off'} onClick={() => (paste({ nodeId: menu.node?.id, flowId: menu.flow?.id }), setMenu(null))}>Paste</li>
            <li className={menu.node || menu.flow ? '' : 'st-off'} onClick={() => (menu.node ? del(menu.node.id) : delFlow(menu.flow?.id), setMenu(null))}>Delete</li>
            <li className="st-rule" />
            <li onClick={() => (commit(addFlow(design, 'flow')), setMenu(null))}>Add Flow</li>
            <li onClick={() => (commit(addFlow(design, 'sub-flow')), setMenu(null))}>Add Sub Flow</li>
            <li onClick={() => (commit(addFlow(design, 'error-handler')), setMenu(null))}>Add Error Handler</li>
            <li className={menu.flow ? '' : 'st-off'} onClick={() => (setRenameId(menu.flow.id), setMenu(null))}>Rename Flow</li>
            <li className={menu.flow ? '' : 'st-off'} onClick={() => (delFlow(menu.flow?.id), setMenu(null))}>Delete Flow</li>
            <li className="st-rule" />
            <li
              className={menu.flow ? '' : 'st-off'}
              onClick={() => (setFold((f) => ({ n: f.n + 1, mode: 'collapse', only: menu.flow.id })), setMenu(null))}
            >
              Collapse Flow
            </li>
            <li
              className={menu.flow ? '' : 'st-off'}
              onClick={() => (setFold((f) => ({ n: f.n + 1, mode: 'expand', only: menu.flow.id })), setMenu(null))}
            >
              Expand Flow
            </li>
            <li onClick={() => (setFold((f) => ({ n: f.n + 1, mode: 'collapse', only: null })), setMenu(null))}>Collapse All</li>
            <li onClick={() => (setFold((f) => ({ n: f.n + 1, mode: 'expand', only: null })), setMenu(null))}>Expand All</li>
          </ul>
        )}
      </div>
    </CanvasCtx.Provider>
  )
}
