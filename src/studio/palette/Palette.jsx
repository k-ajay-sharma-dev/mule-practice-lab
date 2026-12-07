// The Mule Palette view: a search box and two panes. The left pane lists the modules, the right pane lists the items of the chosen module.
import { useEffect, useMemo, useRef, useState } from 'react'
import { addBatchStep, addFlow, batchJobFor, createNode, insertNode } from '../../flow/model.js'
import { ComponentIcon, UiIcon } from '../icons/StudioIcons.jsx'
import { PALETTE_DRAG, useStudio } from '../store.js'
import { buildTree } from './paletteTree.js'
import './palette.css'

// the favourites a new Studio starts with
const FAVORITES = ['logger', 'http-listener', 'http-request', 'transform', 'set-payload', 'flow-ref', 'choice']

export default function Palette({ wide = false }) {
  const studio = useStudio()
  const { state, designOf, setDesign, select: choose, log, setBottom } = studio
  // as in Studio: choosing (or adding) a component or a flow brings the Mule Properties view forward, whatever view was
  // in front; a paused debugger stays where it is
  const select = (id, flowId) => {
    choose(id, flowId)
    if ((id || flowId) && !state.session) setBottom('properties')
  }
  const tree = useMemo(buildTree, [])
  const [query, setQuery] = useState('')
  const [module, setModule] = useState('Favorites')
  const [gearOpen, setGearOpen] = useState(false)
  const [favs, setFavs] = useState(FAVORITES)
  const [menu, setMenu] = useState(null)
  const [toast, setToast] = useState('')
  const [picked, setPicked] = useState(null)
  const timer = useRef(null)

  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!menu && !gearOpen) return undefined
    const close = () => {
      setMenu(null)
      setGearOpen(false)
    }
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [menu, gearOpen])

  const say = (text) => {
    setToast(text)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setToast(''), 3000)
  }

  const q = query.trim().toLowerCase()
  const match = (i) => !q || i.label.toLowerCase().includes(q)
  const toggleFav = (type) => setFavs((f) => (f.includes(type) ? f.filter((t) => t !== type) : [...f, type]))

  const addToFlow = (item) => {
    const path = state.active
    const design = path ? designOf(path).design : null
    if (!design) {
      say('Open a Mule configuration file first')
      return
    }
    if (item.kind === 'block') {
      const next = addFlow(design, item.type)
      setDesign(path, next)
      select(null, next.flows.at(-1).id)
      return
    }
    if (item.kind === 'step') {
      const flow = design.flows.find((f) => f.id === state.selectedFlow) ?? design.flows[0]
      const job = flow && batchJobFor(design, state.selected ? `${state.selected}:steps` : `${flow.id}:steps`)
      if (!job) {
        say('Add a Batch Job first')
        return
      }
      const added = addBatchStep(design, job.id)
      setDesign(path, added.design)
      select(added.id, flow.id)
      return
    }
    // a component added to a file with no flow gets a flow around it
    const holds = design.flows.filter((f) => f.kind !== 'error-handler')
    const base = holds.length ? design : addFlow(design, 'flow')
    const flow = base.flows.find((f) => f.id === state.selectedFlow && f.kind !== 'error-handler') ?? (holds[0] || base.flows.at(-1))
    const node = createNode(item.type)
    let next
    if (item.kind === 'source') {
      if (flow.kind !== 'flow' || flow.source) {
        log('WARN', `${flow.name} already has a source or cannot have one.`)
        say('This flow cannot take another source')
        return
      }
      next = insertNode(base, `${flow.id}:source`, 0, node)
    } else if (item.kind === 'handler') {
      if (flow.kind === 'sub-flow') return
      next = insertNode(base, `${flow.id}:errorHandlers`, (flow.errorHandlers ?? []).length, node)
    } else {
      next = insertNode(base, `${flow.id}:steps`, flow.steps.length, node)
    }
    setDesign(path, next)
    select(node.id, flow.id)
  }

  const leaf = (item, suffix = false) => (
    <div
      key={item.type}
      className={`st-pal-item${picked === item.type ? ' st-pal-sel' : ''}`}
      draggable
      title={item.label}
      onClick={() => setPicked(item.type)}
      onDoubleClick={() => addToFlow(item)}
      onContextMenu={(e) => {
        e.preventDefault()
        setPicked(item.type)
        setMenu({ x: e.clientX, y: e.clientY, type: item.type })
      }}
      onDragStart={(e) => {
        e.dataTransfer.setData(PALETTE_DRAG, item.type)
        e.dataTransfer.effectAllowed = 'copy'
        const icon = e.currentTarget.querySelector('.st-icon')
        if (icon) e.dataTransfer.setDragImage(icon, 8, 8)
      }}
    >
      <ComponentIcon type={item.type} size={16} />
      <span className="st-pal-label" title={item.label}>
        {item.label}
        {suffix && <span className="st-pal-mod"> ({modOf[item.type] ?? 'Core'})</span>}
      </span>
    </div>
  )

  const heading = (key, text) => (
    <div key={key} className="st-pal-head">
      {text}
    </div>
  )

  const coreItems = tree.core.flatMap((c) => c.items)
  const all = [...coreItems, ...tree.modules.flatMap((m) => m.items)]
  const byType = Object.fromEntries(all.map((i) => [i.type, i]))
  const modOf = Object.fromEntries(tree.modules.flatMap((m) => m.items.map((i) => [i.type, m.name])))
  const favList = favs.map((t) => byType[t]).filter(Boolean)

  // sections of the right pane: [{ key, title, items }]
  const sectionsOf = (name, withTitle) => {
    if (name === 'Favorites') return [{ key: 'fav', title: withTitle ? 'Favorites' : null, items: favList, suffix: true }]
    if (name === 'Core') return tree.core.map((c) => ({ key: `core/${c.name}`, title: c.name, items: c.items }))
    const m = tree.modules.find((x) => x.name === name)
    if (!m) return []
    const sources = m.items.filter((i) => i.kind === 'source')
    const rest = m.items.filter((i) => i.kind !== 'source')
    if (!sources.length) return [{ key: name, title: null, items: rest }]
    return [
      { key: `${name}/s`, title: 'Sources', items: sources },
      { key: `${name}/o`, title: 'Operations', items: rest },
    ]
  }

  let sections
  if (q) {
    sections = []
    for (const name of ['Core', ...tree.modules.map((m) => m.name)]) {
      const parts = sectionsOf(name, false)
        .map((s) => ({ ...s, items: s.items.filter(match) }))
        .filter((s) => s.items.length)
      if (!parts.length) continue
      sections.push({ key: `m/${name}`, title: null, items: parts.flatMap((s) => s.items), suffix: true })
    }
  } else {
    sections = sectionsOf(module, false)
  }

  const moduleRows = [
    ['Favorites', <UiIcon key="i" name="star" size={16} />],
    ['Core', <UiIcon key="i" name="mule" size={16} />],
    ...tree.modules.map((m) => [m.name, <ComponentIcon key="i" type={m.items[0].type} size={16} />]),
  ]

  return (
    <div className={`st-pal${wide ? ' st-pal-wide' : ''}`}>
      {!wide && <div className="st-pal-title">
        <span className="st-pal-tabicon">
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 4h10M3 8h10M3 12h10" stroke="#6d879c" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </span>
        <span className="st-pal-name">Mule Palette</span>
        <button className="st-pal-x" title="Dock the palette at the bottom" aria-label="Dock the palette" onClick={() => studio.toggle('palBottom')}>
          ⬓
        </button>
        <button className="st-pal-x" title="Close" onClick={() => studio.toggle('palette')}>
          <UiIcon name="close" size={10} />
        </button>
      </div>}
      <div className="st-pal-searchrow">
        <input className="st-pal-input" value={query} placeholder="Search in palette" onChange={(e) => setQuery(e.target.value)} />
        <button className="st-pal-clear" onClick={() => setQuery('')}>
          Clear
        </button>
        <button
          className="st-pal-x st-pal-gear"
          title="Palette settings"
          onClick={(e) => {
            e.stopPropagation()
            setGearOpen((v) => !v)
          }}
        >
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="2.3" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="M8 1.800v2.200M8 12v2.200M1.800 8H4M12 8h2.200M3.600 3.600l1.500 1.500M10.900 10.900l1.500 1.500M12.400 3.600l-1.500 1.500M5.100 10.900l-1.500 1.500" stroke="currentColor" strokeWidth="1.400" strokeLinecap="round" />
          </svg>
        </button>
        {gearOpen && (
          <div className="st-pal-gearmenu" onClick={(e) => e.stopPropagation()}>
            <div className="st-pal-mi" onClick={() => setGearOpen(false)}>
              <span className="st-pal-tick">{'\u2713'}</span>Show all modules
            </div>
          </div>
        )}
      </div>
      <div className="st-pal-panes">
        <div className="st-pal-mods">
          <div className="st-pal-mrow st-pal-muted" title="Not available in this replica">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 8c-1-2-2-3-3.200-3a3 3 0 0 0 0 6C6 11 7 10 8 8c1-2 2-3 3.200-3a3 3 0 0 1 0 6C10 11 9 10 8 8z" fill="none" stroke="currentColor" strokeWidth="1.300" />
            </svg>
            <span className="st-pal-label">Search in Exchange...</span>
          </div>
          <div className="st-pal-mrow" onClick={() => say('Modules are added when you use their components in this replica')}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="8" r="6.300" fill="#2f7fd1" />
              <path d="M8 4.800v6.400M4.800 8h6.400" stroke="#fff" strokeWidth="1.500" strokeLinecap="round" />
            </svg>
            <span className="st-pal-label">Add Modules</span>
          </div>
          {moduleRows.map(([name, icon]) => (
            <div
              key={name}
              className={`st-pal-mrow${!q && module === name ? ' st-pal-msel' : ''}`}
              onClick={() => {
                setQuery('')
                setModule(name)
              }}
            >
              {icon}
              <span className="st-pal-label" title={name}>{name}</span>
            </div>
          ))}
        </div>
        <div className={`st-pal-items${q || module === 'Favorites' ? ' st-pal-list' : ''}`}>
          {sections.map((s) => (
            <div key={s.key}>
              {s.title && heading(s.key, s.title)}
              {s.items.map((i) => leaf(i, Boolean(s.suffix)))}
            </div>
          ))}
          {!q && module === 'Favorites' && !favList.length && <div className="st-pal-hint">Right click a component and choose Add to Favorites</div>}
          {q && !sections.length && <div className="st-pal-hint">No matching components</div>}
        </div>
      </div>
      {toast && <div className="st-pal-toast">{toast}</div>}
      {menu && (
        <div className="st-pal-menu" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
          <div
            className="st-pal-mi"
            onClick={() => {
              toggleFav(menu.type)
              setMenu(null)
            }}
          >
            {favs.includes(menu.type) ? 'Remove from Favorites' : 'Add to Favorites'}
          </div>
        </div>
      )}
    </div>
  )
}
