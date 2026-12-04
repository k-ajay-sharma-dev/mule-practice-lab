// Package Explorer view of Studio: the project tree, with the context menu of Studio.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStudio } from '../store.js'
import { FileIcon, UiIcon } from '../icons/StudioIcons.jsx'
import { MINIMAL_MULE, PROJECT_KEY, ancestorKeys, baseName, buildTree, dirName, flatten } from './tree.js'
import './explorer.css'

const startExpanded = () =>
  new Set([PROJECT_KEY, 'd:src/main/mule', 'd:src/main/resources', 'd:src/test/munit', 'd:src/test/resources'])

export default function Explorer() {
  const { state, openFile, setFile, deleteFile, renameFile, log } = useStudio()
  const [expanded, setExpanded] = useState(startExpanded)
  const [sel, setSel] = useState(null)
  const [extra, setExtra] = useState([])
  const [linked, setLinked] = useState(false)
  const [seenActive, setSeenActive] = useState(null)
  const [menu, setMenu] = useState(null)
  const treeRef = useRef(null)

  const files = state.project.files
  const root = useMemo(() => buildTree(state.project.name, files, extra), [state.project.name, files, extra])
  const rows = useMemo(() => flatten(root, expanded), [root, expanded])

  // link with editor: follow the active file
  if (linked && state.active !== seenActive) {
    setSeenActive(state.active)
    if (state.active) {
      setSel('f:' + state.active)
      setExpanded(new Set([...expanded, ...ancestorKeys(state.active)]))
    }
  }

  useEffect(() => {
    if (!menu) return undefined
    const close = () => setMenu(null)
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
    }
  }, [menu])

  const toggle = (key, on) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      const open = on ?? !next.has(key)
      if (open) next.add(key)
      else next.delete(key)
      return next
    })

  const selected = rows.find((r) => r.node.key === sel)?.node ?? null

  const open = (n) => {
    if (n.kind === 'file') openFile(n.path)
    else if (n.children) toggle(n.key)
  }

  const exists = (p) => p in files || extra.includes(p) || Object.keys(files).some((f) => f.startsWith(p + '/'))

  const newFile = (folder, mule) => {
    const name = window.prompt(mule ? 'Mule Configuration File name:' : 'File name:', mule ? 'new-config.xml' : 'new-file.txt')
    if (!name || !name.trim()) return
    let n = name.trim()
    if (mule && !n.endsWith('.xml')) n += '.xml'
    const path = (folder ? folder + '/' : '') + n
    if (exists(path)) {
      window.alert('A file or folder with the name "' + n + '" already exists.')
      return
    }
    setFile(path, mule ? MINIMAL_MULE : '')
    toggle('d:' + folder, true)
    setSel('f:' + path)
    openFile(path)
    log('INFO', 'Created ' + path)
  }

  const newFolder = (folder) => {
    const name = window.prompt('Folder name:', 'new-folder')
    if (!name || !name.trim()) return
    const path = (folder ? folder + '/' : '') + name.trim().replace(/^\/+|\/+$/g, '')
    if (exists(path)) {
      window.alert('A file or folder with the name "' + name.trim() + '" already exists.')
      return
    }
    setExtra([...extra, path])
    toggle('d:' + folder, true)
    setSel('d:' + path)
  }

  const rename = (n) => {
    if (!n.path || n.root) return
    const name = window.prompt('New name for ' + n.path + ':', baseName(n.path))
    if (!name || !name.trim() || name.trim() === baseName(n.path)) return
    const dir = dirName(n.path)
    const to = (dir ? dir + '/' : '') + name.trim()
    if (exists(to)) {
      window.alert('A file or folder with the name "' + name.trim() + '" already exists.')
      return
    }
    if (n.kind === 'file') {
      renameFile(n.path, to)
      setSel('f:' + to)
    } else {
      for (const f of Object.keys(files)) if (f.startsWith(n.path + '/')) renameFile(f, to + f.slice(n.path.length))
      setExtra(extra.map((f) => (f === n.path || f.startsWith(n.path + '/') ? to + f.slice(n.path.length) : f)))
      setSel('d:' + to)
    }
    log('INFO', 'Renamed ' + n.path + ' to ' + to)
  }

  const remove = (n) => {
    if (!n.path || n.root) return
    const inside = Object.keys(files).filter((f) => f.startsWith(n.path + '/'))
    const text =
      n.kind === 'file'
        ? 'Are you sure you want to delete "' + n.path + '"?'
        : 'Are you sure you want to delete the folder "' + n.path + '" and its ' + inside.length + ' file(s)?'
    if (!window.confirm(text)) return
    if (n.kind === 'file') deleteFile(n.path)
    else {
      inside.forEach(deleteFile)
      setExtra(extra.filter((f) => f !== n.path && !f.startsWith(n.path + '/')))
    }
    setSel(null)
    log('INFO', 'Deleted ' + n.path)
  }

  const copyName = (n) => {
    const text = n.path ?? n.label
    if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {})
    log('DEBUG', 'Copied ' + text)
  }

  const properties = (n) => {
    const lines = ['Resource: ' + (n.path ?? n.label), 'Type: ' + n.kind]
    if (n.kind === 'file') lines.push('Size: ' + (files[n.path] ?? '').length + ' characters')
    window.alert(lines.join('\n'))
  }

  const onKeyDown = (e) => {
    const i = rows.findIndex((r) => r.node.key === sel)
    const row = rows[i]
    const go = (j) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, j))]
      if (r) setSel(r.node.key)
    }
    if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(rows.length - 1)
    else if (e.key === 'ArrowRight' && row?.node.children) {
      if (!expanded.has(row.node.key)) toggle(row.node.key, true)
      else go(i + 1)
    } else if (e.key === 'ArrowLeft' && row) {
      if (row.node.children && expanded.has(row.node.key)) toggle(row.node.key, false)
      else if (row.parent) setSel(row.parent)
    } else if (e.key === 'Enter' && row) open(row.node)
    else if (e.key === 'Delete' && selected && !selected.readOnly) remove(selected)
    else if (e.key === 'F2' && selected && !selected.readOnly) rename(selected)
    else if (e.key === 'F5') return
    else return
    e.preventDefault()
  }

  const showMenu = (e, n) => {
    e.preventDefault()
    setSel(n.key)
    const r = treeRef.current.getBoundingClientRect()
    setMenu({ node: n, x: Math.min(e.clientX - r.left, r.width - 190), y: Math.min(e.clientY - r.top, r.height - 220) })
  }

  const act = (fn) => () => {
    setMenu(null)
    fn()
  }

  return (
    <div className="st-ex">
      <div className="st-ex-title">
        <span className="st-ex-title-icon"><UiIcon name="folder" size={14} /></span>
        <span className="st-ex-title-text">Package Explorer</span>
        <button type="button" className="st-ex-btn" title="Collapse All" aria-label="Collapse All" onClick={() => setExpanded(new Set([PROJECT_KEY]))}>
          <UiIcon name="chevronDown" size={14} />
        </button>
        <button
          type="button"
          className={'st-ex-btn' + (linked ? ' on' : '')}
          title="Link with Editor"
          aria-label="Link with Editor"
          aria-pressed={linked}
          onClick={() => {
            setLinked(!linked)
            setSeenActive(null)
          }}
        >
          <UiIcon name="refresh" size={14} />
        </button>
        <button type="button" className="st-ex-btn" title="Close" aria-label="Close" onClick={() => {}}>
          <UiIcon name="close" size={14} />
        </button>
      </div>
      <div className="st-ex-tree" ref={treeRef} role="tree" tabIndex={0} onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()}>
        {rows.map(({ node: n, depth }) => {
          const isOpen = expanded.has(n.key)
          const dirty = n.kind === 'file' && state.dirty[n.path]
          return (
            <div
              key={n.key}
              role="treeitem"
              aria-expanded={n.children ? isOpen : undefined}
              aria-selected={sel === n.key}
              className={'st-ex-row' + (sel === n.key ? ' sel' : '')}
              style={{ paddingLeft: 4 + depth * 14 }}
              onClick={() => {
                setSel(n.key)
                treeRef.current?.focus()
              }}
              onDoubleClick={() => open(n)}
              onContextMenu={(e) => showMenu(e, n)}
            >
              <span
                className="st-ex-chev"
                onClick={(e) => {
                  if (!n.children) return
                  e.stopPropagation()
                  setSel(n.key)
                  toggle(n.key)
                }}
              >
                {n.children ? <UiIcon name={isOpen ? 'chevronDown' : 'chevronRight'} size={10} /> : null}
              </span>
              <span className="st-ex-icon">
                {n.kind === 'library' || n.kind === 'library-item' ? (
                  <UiIcon name="mule" size={16} />
                ) : (
                  <FileIcon path={n.path ?? ''} kind={n.kind === 'project' ? 'project' : n.kind} open={isOpen} size={16} />
                )}
              </span>
              <span className="st-ex-label">{(dirty ? '*' : '') + n.label}</span>
              {n.key === 'd:src/main/mule' && <span className="st-ex-note">(Flows)</span>}
              {n.path === 'pom.xml' && <span className="st-ex-note">[Mule Server 4.6.0 EE]</span>}
            </div>
          )
        })}
        {menu && (
          <Menu
            menu={menu}
            act={act}
            onNewFile={newFile}
            onNewFolder={newFolder}
            onOpen={open}
            onRename={rename}
            onDelete={remove}
            onCopy={copyName}
            onProps={properties}
            onRefresh={() => setExtra([...extra])}
          />
        )}
      </div>
    </div>
  )
}

function Menu({ menu, act, onNewFile, onNewFolder, onOpen, onRename, onDelete, onCopy, onProps, onRefresh }) {
  const n = menu.node
  const isFolder = n.kind === 'folder'
  const isProject = n.kind === 'project'
  const base = isFolder ? n.path : isProject ? '' : n.kind === 'file' ? dirName(n.path) : null
  const canNew = base !== null
  const mule = canNew && /^src\/(main\/mule|test\/munit)(\/|$)/.test(base)
  const editable = !n.readOnly && !n.root && !isProject && !!n.path
  const [sub, setSub] = useState(false)
  return (
    <ul className="st-ex-menu" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()} role="menu">
      <li
        className={'st-ex-mi' + (canNew ? '' : ' off')}
        onMouseEnter={() => setSub(true)}
        onMouseLeave={() => setSub(false)}
      >
        <span>New</span>
        <span className="st-ex-arrow">&#9656;</span>
        {canNew && sub && (
          <ul className="st-ex-menu st-ex-sub" role="menu">
            {mule && <li className="st-ex-mi" onClick={act(() => onNewFile(base, true))}>Mule Configuration File</li>}
            <li className="st-ex-mi" onClick={act(() => onNewFolder(base))}>Folder</li>
            <li className="st-ex-mi" onClick={act(() => onNewFile(base, false))}>File</li>
          </ul>
        )}
      </li>
      <li className="st-ex-sep" />
      <li className={'st-ex-mi' + (n.kind === 'file' || n.children ? '' : ' off')} onClick={act(() => onOpen(n))}>Open</li>
      <li className="st-ex-sep" />
      <li className={'st-ex-mi' + (editable ? '' : ' off')} onClick={editable ? act(() => onRename(n)) : undefined}>
        <span>Rename...</span>
        <span className="st-ex-key">F2</span>
      </li>
      <li className={'st-ex-mi' + (editable ? '' : ' off')} onClick={editable ? act(() => onDelete(n)) : undefined}>
        <span>Delete</span>
        <span className="st-ex-key">Delete</span>
      </li>
      <li className="st-ex-sep" />
      <li className="st-ex-mi" onClick={act(() => onCopy(n))}>Copy Qualified Name</li>
      <li className="st-ex-mi" onClick={act(onRefresh)}>
        <span>Refresh</span>
        <span className="st-ex-key">F5</span>
      </li>
      <li className="st-ex-sep" />
      <li className="st-ex-mi" onClick={act(() => onProps(n))}>Properties</li>
    </ul>
  )
}
