// Package Explorer view of Studio: the project tree, with the context menu of Studio.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStudio } from '../store.js'
import { useHost } from '../host.js'
import { FileIcon, UiIcon } from '../icons/StudioIcons.jsx'
import { nameProblem } from '../chrome/actions.js'
import { MINIMAL_MULE, PROJECT_KEY, allKeys, ancestorKeys, baseName, buildTree, dirName, filterTree, flatten } from './tree.js'
import './explorer.css'

const startExpanded = () =>
  new Set([PROJECT_KEY, 'd:src/main/mule', 'd:src/main/resources', 'd:src/test/munit', 'd:src/test/resources'])

export default function Explorer() {
  const { state, openFile, setFile, deleteFile, renameFile, log, setBottom } = useStudio()
  const host = useHost()
  const [expanded, setExpanded] = useState(startExpanded)
  const [sel, setSel] = useState(null)
  const [extra, setExtra] = useState([])
  const [linked, setLinked] = useState(false)
  const [seenActive, setSeenActive] = useState(null)
  const [menu, setMenu] = useState(null)
  const treeRef = useRef(null)

  const [dlg, setDlg] = useState(null) // the dialog in front: new file, new folder, delete, message
  const [ren, setRen] = useState(null) // the inline rename: { key, value, error }
  const [clip, setClip] = useState(null) // the copied node: { path, kind }
  const [dropKey, setDropKey] = useState(null)
  const [filter, setFilter] = useState(null) // null: no filter bar, else the text
  const filterRef = useRef(null)

  const files = state.project.files
  const root = useMemo(() => buildTree(state.project.name, files, extra), [state.project.name, files, extra])
  const shown = useMemo(() => (filter ? filterTree(root, filter) : root), [root, filter])
  const rows = useMemo(() => flatten(shown, filter ? allKeys(shown) : expanded), [shown, expanded, filter])

  // link with editor: follow the active file
  const follow = (path) => {
    if (!path) return
    setSel('f:' + path)
    setExpanded((prev) => new Set([...prev, ...ancestorKeys(path)]))
  }
  if (linked && state.active !== seenActive) {
    setSeenActive(state.active)
    follow(state.active)
  }

  useEffect(() => {
    if (!menu) return undefined
    const close = () => setMenu(null)
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', close)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('scroll', close, true)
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
  const message = (title, text) => setDlg({ type: 'message', title, text })

  // the problem with a new name inside a folder, or null
  const nameError = (folder, name, own) => {
    const bad = nameProblem(name)
    if (bad) return bad
    const path = (folder ? folder + '/' : '') + name.trim()
    if (path !== own && exists(path)) return 'A file or folder with the name "' + name.trim() + '" already exists.'
    return null
  }

  const askNew = (folder, mule, isFolder) => {
    const init = isFolder ? 'new-folder' : mule ? 'new-config.xml' : 'new-file.txt'
    setDlg({ type: 'new', folder, mule, isFolder, value: init, error: null })
  }

  const createNew = (d) => {
    let n = d.value.trim()
    if (d.mule && !n.toLowerCase().endsWith('.xml')) n += '.xml'
    const error = nameError(d.folder, n, null)
    if (error) return setDlg({ ...d, error })
    const path = (d.folder ? d.folder + '/' : '') + n
    setDlg(null)
    if (d.isFolder) {
      setExtra([...extra, path])
      setSel('d:' + path)
    } else {
      setFile(path, d.mule ? MINIMAL_MULE : '')
      setSel('f:' + path)
      openFile(path)
    }
    toggle(d.folder ? 'd:' + d.folder : PROJECT_KEY, true)
    log('INFO', 'Created ' + path)
  }

  // move or rename a file or folder to a new path
  const relocate = (n, to) => {
    if (n.kind === 'file') renameFile(n.path, to)
    else {
      for (const f of Object.keys(files)) if (f.startsWith(n.path + '/')) renameFile(f, to + f.slice(n.path.length))
      setExtra(extra.map((f) => (f === n.path || f.startsWith(n.path + '/') ? to + f.slice(n.path.length) : f)))
      setExpanded((prev) => new Set([...prev].map((k) => (k === 'd:' + n.path || k.startsWith('d:' + n.path + '/') ? 'd:' + to + k.slice(n.path.length + 2) : k))))
    }
    setSel((n.kind === 'file' ? 'f:' : 'd:') + to)
  }

  const canEdit = (n) => n && !n.readOnly && !n.root && n.kind !== 'project' && !!n.path

  const rename = (n) => {
    if (!canEdit(n)) return
    setRen({ key: n.key, value: baseName(n.path), error: null })
  }

  const commitRename = (n) => {
    const r = ren
    if (!r) return
    const name = r.value.trim()
    if (!name || name === baseName(n.path)) return setRen(null)
    const dir = dirName(n.path)
    const error = nameError(dir, name, n.path)
    if (error) return setRen({ ...r, error })
    const to = (dir ? dir + '/' : '') + name
    setRen(null)
    relocate(n, to)
    log('INFO', 'Renamed ' + n.path + ' to ' + to)
  }

  const move = (n, folder) => {
    if (!canEdit(n)) return
    if (dirName(n.path) === folder) return
    if (n.kind === 'folder' && (folder === n.path || folder.startsWith(n.path + '/'))) return message('Move', 'A folder cannot be moved into itself.')
    const to = (folder ? folder + '/' : '') + baseName(n.path)
    if (exists(to)) return message('Move', 'A file or folder with the name "' + baseName(n.path) + '" already exists in ' + (folder || state.project.name) + '.')
    relocate(n, to)
    toggle(folder ? 'd:' + folder : PROJECT_KEY, true)
    log('INFO', 'Moved ' + n.path + ' to ' + to)
  }

  const remove = (n) => {
    if (!canEdit(n)) return
    const inside = Object.keys(files).filter((f) => f.startsWith(n.path + '/'))
    setDlg({ type: 'delete', node: n, count: inside.length })
  }

  const doRemove = (n) => {
    const inside = Object.keys(files).filter((f) => f.startsWith(n.path + '/'))
    setDlg(null)
    if (n.kind === 'file') deleteFile(n.path)
    else {
      inside.forEach(deleteFile)
      setExtra(extra.filter((f) => f !== n.path && !f.startsWith(n.path + '/')))
    }
    setSel(null)
    log('INFO', 'Deleted ' + n.path)
  }

  const copy = (n) => {
    if (!canEdit(n)) return
    setClip({ path: n.path, kind: n.kind })
    log('DEBUG', 'Copied ' + n.path)
  }

  // the free path for a copy of `path` inside `folder`
  const copyPath = (folder, path) => {
    const dir = folder ? folder + '/' : ''
    let to = dir + baseName(path)
    if (!exists(to)) return to
    to = dir + 'Copy of ' + baseName(path)
    for (let i = 2; exists(to); i++) to = dir + 'Copy (' + i + ') of ' + baseName(path)
    return to
  }

  const copyInto = (src, kind, folder) => {
    if (kind === 'folder' && (folder === src || folder.startsWith(src + '/'))) return message('Paste', 'A folder cannot be copied into itself.')
    const to = copyPath(folder, src)
    if (kind === 'file') {
      if (!(src in files)) return message('Paste', src + ' no longer exists.')
      setFile(to, files[src])
      openFile(to)
      setSel('f:' + to)
    } else {
      for (const f of Object.keys(files)) if (f.startsWith(src + '/')) setFile(to + f.slice(src.length), files[f])
      setExtra([...extra.filter((f) => !f.startsWith(to + '/')), ...extra.filter((f) => f === src || f.startsWith(src + '/')).map((f) => to + f.slice(src.length)), to])
      setSel('d:' + to)
    }
    toggle(folder ? 'd:' + folder : PROJECT_KEY, true)
    log('INFO', 'Created ' + to)
  }

  // the folder a paste goes into: the selected folder, or the folder of the selected file
  const targetFolder = (n) => (!n || n.kind === 'project' ? '' : n.kind === 'folder' ? n.path : n.kind === 'file' ? dirName(n.path) : null)
  const paste = (n) => {
    const folder = targetFolder(n)
    if (!clip || folder === null) return
    copyInto(clip.path, clip.kind, folder)
  }
  const duplicate = (n) => {
    if (canEdit(n)) copyInto(n.path, n.kind, dirName(n.path))
  }

  const refresh = () => {
    setExtra((x) => [...x])
    log('INFO', 'Refreshing ' + state.project.name + ': the workspace is up to date')
  }

  const showFilter = () => {
    setFilter((f) => f ?? '')
    setTimeout(() => filterRef.current?.focus(), 0)
  }

  const copyName = (n) => {
    const text = n.path ?? n.label
    if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {})
    log('DEBUG', 'Copied ' + text)
  }

  const properties = (n) => {
    const lines = ['Resource: ' + (n.path ?? n.label), 'Type: ' + n.kind]
    if (n.kind === 'file') lines.push('Size: ' + (files[n.path] ?? '').length + ' characters')
    message('Properties for ' + (n.path ?? n.label), lines.join('\n'))
  }

  const onKeyDown = (e) => {
    if (e.target !== e.currentTarget || dlg) return
    const i = rows.findIndex((r) => r.node.key === sel)
    const row = rows[i]
    const go = (j) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, j))]
      if (r) setSel(r.node.key)
    }
    const mod = e.ctrlKey || e.metaKey
    const k = e.key.toLowerCase()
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
    else if (e.key === 'Delete' && selected) remove(selected)
    else if (e.key === 'F2' && selected) rename(selected)
    else if (e.key === 'F5') refresh()
    else if (mod && k === 'c' && selected) copy(selected)
    else if (mod && k === 'v') paste(selected)
    else if (mod && k === 'd' && selected) duplicate(selected)
    else if (mod && k === 'f') showFilter()
    else if (e.key === 'Escape' && filter !== null) setFilter(null)
    else return
    e.preventDefault()
  }

  const showMenu = (e, n) => {
    e.preventDefault()
    setSel(n.key)
    setMenu({ node: n, x: e.clientX, y: e.clientY })
  }

  const act = (fn) => () => {
    setMenu(null)
    fn()
  }

  const startDrag = (e, n) => {
    if (!canEdit(n)) return e.preventDefault()
    e.dataTransfer.setData('text/plain', n.path)
    e.dataTransfer.effectAllowed = 'move'
  }
  const dropTarget = (n) => (n.kind === 'folder' ? n.path : n.kind === 'project' ? '' : null)
  const dragOver = (e, n) => {
    if (dropTarget(n) === null) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (dropKey !== n.key) setDropKey(n.key)
  }
  const drop = (e, n) => {
    e.preventDefault()
    setDropKey(null)
    const folder = dropTarget(n)
    const path = e.dataTransfer.getData('text/plain')
    if (folder === null || !path) return
    const from = rows.find((r) => r.node.path === path)?.node ?? flattenAll().find((x) => x.path === path)
    if (from) move(from, folder)
  }
  // a dragged node can be hidden by a fold or a filter after the drag began, so the whole tree is searched
  const flattenAll = () => flatten(root, allKeys(root)).map((r) => r.node)

  const linkToggle = () => {
    const on = !linked
    setLinked(on)
    setSeenActive(null)
    if (on) follow(state.active)
  }

  return (
    <div className="st-ex">
      <div className="st-ex-title">
        <span className="st-ex-title-icon"><UiIcon name="folder" size={14} /></span>
        <span className="st-ex-title-text">Package Explorer</span>
        <button type="button" className="st-ex-btn" title="Collapse All" aria-label="Collapse All" onClick={() => setExpanded(new Set([PROJECT_KEY]))}>
          <UiIcon name="chevronDown" size={14} />
        </button>
        <button type="button" className={'st-ex-btn' + (linked ? ' on' : '')} title="Link with Editor" aria-label="Link with Editor" aria-pressed={linked} onClick={linkToggle}>
          <svg className="st-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M6.500 9.500l3-3M5 8L3.500 9.500a2.100 2.100 0 0 0 3 3L8 11M11 8l1.500-1.500a2.100 2.100 0 0 0-3-3L8 5" fill="none" stroke="currentColor" strokeWidth="1.400" strokeLinecap="round" />
          </svg>
        </button>
        <button type="button" className={'st-ex-btn' + (filter !== null ? ' on' : '')} title="Filter (Ctrl+F)" aria-label="Filter" aria-pressed={filter !== null} onClick={() => (filter === null ? showFilter() : setFilter(null))}>
          <svg className="st-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 3h12l-4.600 5.600V13l-2.800-1.500V8.600z" fill="none" stroke="currentColor" strokeWidth="1.300" strokeLinejoin="round" />
          </svg>
        </button>
        <button type="button" className="st-ex-btn" title="Refresh (F5)" aria-label="Refresh" onClick={refresh}>
          <UiIcon name="refresh" size={14} />
        </button>
      </div>
      {(state.task || host?.task) && (
        <button type="button" className="st-ex-task" onClick={() => setBottom(state.task ? 'task' : 'labtask')}>
          <span className="st-ex-task-icon"><UiIcon name="check" size={14} /></span>
          <span>Anypoint Task</span>
        </button>
      )}
      {filter !== null && (
        <div className="st-ex-filter">
          <input
            ref={filterRef}
            value={filter}
            placeholder="type filter text"
            aria-label="Filter text"
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setFilter(null)
                treeRef.current?.focus()
              } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
                treeRef.current?.focus()
                const first = rows.find((r) => r.node.kind === 'file')
                if (first) setSel(first.node.key)
              }
            }}
          />
          <button type="button" className="st-ex-btn" title="Clear" aria-label="Clear filter" onClick={() => setFilter('')}>
            <UiIcon name="close" size={10} />
          </button>
        </div>
      )}
      <div
        className="st-ex-tree"
        ref={treeRef}
        role="tree"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setDropKey(null)
        }}
      >
        {filter && rows.length <= 1 && <div className="st-ex-empty">No file or folder matches "{filter}".</div>}
        {rows.map(({ node: n, depth }) => {
          const isOpen = filter ? !!n.children : expanded.has(n.key)
          const dirty = n.kind === 'file' && state.dirty[n.path]
          const editing = ren?.key === n.key
          return (
            <div
              key={n.key}
              role="treeitem"
              aria-expanded={n.children ? isOpen : undefined}
              aria-selected={sel === n.key}
              draggable={canEdit(n) && !editing}
              className={'st-ex-row' + (sel === n.key ? ' sel' : '') + (dropKey === n.key ? ' drop' : '') + (clip && clip.path === n.path ? ' cut' : '')}
              style={{ paddingLeft: 4 + depth * 14 }}
              onClick={() => {
                setSel(n.key)
                if (!editing) treeRef.current?.focus()
              }}
              onDoubleClick={() => !editing && open(n)}
              onContextMenu={(e) => showMenu(e, n)}
              onDragStart={(e) => startDrag(e, n)}
              onDragOver={(e) => dragOver(e, n)}
              onDrop={(e) => drop(e, n)}
              onDragEnd={() => setDropKey(null)}
            >
              <span
                className="st-ex-chev"
                onClick={(e) => {
                  if (!n.children || filter) return
                  e.stopPropagation()
                  setSel(n.key)
                  toggle(n.key)
                }}
              >
                {n.children ? <UiIcon name={isOpen ? 'chevronDown' : 'chevronRight'} size={10} /> : null}
              </span>
              <span className="st-ex-icon">
                {n.kind === 'library' || (n.kind === 'library-item' && !n.jar) ? (
                  <UiIcon name="mule" size={16} />
                ) : (
                  <FileIcon path={n.jar ? n.label : (n.path ?? '')} kind={n.kind === 'project' ? 'project' : n.jar ? 'file' : n.kind} open={isOpen} size={16} />
                )}
              </span>
              {editing ? (
                <span className="st-ex-edit">
                  <input
                    autoFocus
                    value={ren.value}
                    aria-label="New name"
                    className={ren.error ? 'bad' : ''}
                    onFocus={(e) => {
                      const dot = ren.value.lastIndexOf('.')
                      e.target.setSelectionRange(0, n.kind === 'file' && dot > 0 ? dot : ren.value.length)
                    }}
                    onChange={(e) => setRen({ ...ren, value: e.target.value, error: null })}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      e.stopPropagation()
                      if (e.key === 'Enter') commitRename(n)
                      else if (e.key === 'Escape') {
                        setRen(null)
                        treeRef.current?.focus()
                      }
                    }}
                    onBlur={() => (ren.error ? setRen(null) : commitRename(n))}
                  />
                  {ren.error && <span className="st-ex-tip" role="alert">{ren.error}</span>}
                </span>
              ) : (
                <span className="st-ex-label">{(dirty ? '*' : '') + n.label}</span>
              )}
              {!editing && n.key === 'd:src/main/mule' && <span className="st-ex-note">(Flows)</span>}
              {!editing && n.path === 'pom.xml' && <span className="st-ex-note">[Mule Server 4.6.0 EE]</span>}
              {!editing && n.key === 'lib:server' && <span className="st-ex-note">[runtime]</span>}
            </div>
          )
        })}
        {menu && (
          <Menu
            key={`${menu.node.key}-${menu.x}-${menu.y}`}
            menu={menu}
            act={act}
            canPaste={!!clip}
            ops={{ askNew, open, rename, remove, copy, paste, duplicate, copyName, properties, refresh, showFilter }}
            canEdit={canEdit}
          />
        )}
      </div>
      {dlg && <Dialog dlg={dlg} setDlg={setDlg} onCreate={createNew} onDelete={doRemove} onClose={() => { setDlg(null); treeRef.current?.focus() }} />}
    </div>
  )
}

function Dialog({ dlg, setDlg, onCreate, onDelete, onClose }) {
  const keys = (e, ok) => {
    e.stopPropagation()
    if (e.key === 'Escape') onClose()
    else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') ok?.()
  }
  if (dlg.type === 'new') {
    const what = dlg.isFolder ? 'Folder' : dlg.mule ? 'Mule Configuration File' : 'File'
    return (
      <div className="st-ex-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="st-ex-dialog" role="dialog" aria-label={'New ' + what} onKeyDown={(e) => keys(e, () => onCreate(dlg))}>
          <div className="st-ex-dtitle">New {what}</div>
          <label className="st-ex-dlabel">
            Parent folder
            <input value={dlg.folder || '/'} readOnly tabIndex={-1} />
          </label>
          <label className="st-ex-dlabel">
            {what} name
            <input
              autoFocus
              value={dlg.value}
              className={dlg.error ? 'bad' : ''}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setDlg({ ...dlg, value: e.target.value, error: null })}
            />
          </label>
          <div className="st-ex-derr" role="alert">{dlg.error}</div>
          <div className="st-ex-dbtns">
            <button type="button" className="st-ex-dbtn" onClick={() => onCreate(dlg)}>Finish</button>
            <button type="button" className="st-ex-dbtn" onClick={onClose}>Cancel</button>
          </div>
        </div>
      </div>
    )
  }
  if (dlg.type === 'delete') {
    const n = dlg.node
    return (
      <div className="st-ex-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="st-ex-dialog" role="alertdialog" aria-label="Delete Resources" onKeyDown={(e) => keys(e, () => onDelete(n))}>
          <div className="st-ex-dtitle">Delete Resources</div>
          <p className="st-ex-dtext">
            {n.kind === 'file'
              ? 'Are you sure you want to delete "' + n.path + '"?'
              : 'Are you sure you want to delete the folder "' + n.path + '" and its ' + dlg.count + ' file(s)?'}
          </p>
          <div className="st-ex-dbtns">
            <button type="button" autoFocus className="st-ex-dbtn" onClick={() => onDelete(n)}>OK</button>
            <button type="button" className="st-ex-dbtn" onClick={onClose}>Cancel</button>
          </div>
        </div>
      </div>
    )
  }
  return (
    <div className="st-ex-modal" onMouseDown={(e) => e.stopPropagation()}>
      <div className="st-ex-dialog" role="alertdialog" aria-label={dlg.title} onKeyDown={(e) => keys(e, onClose)}>
        <div className="st-ex-dtitle">{dlg.title}</div>
        <p className="st-ex-dtext">{dlg.text}</p>
        <div className="st-ex-dbtns">
          <button type="button" autoFocus className="st-ex-dbtn" onClick={onClose}>OK</button>
        </div>
      </div>
    </div>
  )
}

function Menu({ menu, act, ops, canPaste, canEdit }) {
  const n = menu.node
  const isFolder = n.kind === 'folder'
  const isProject = n.kind === 'project'
  const base = isFolder ? n.path : isProject ? '' : n.kind === 'file' ? dirName(n.path) : null
  const canNew = base !== null
  const mule = canNew && /^src\/(main\/mule|test\/munit)(\/|$)/.test(base)
  const editable = canEdit(n)
  const [sub, setSub] = useState(false)
  const [pos, setPos] = useState({ x: menu.x, y: menu.y })
  const [flipSub, setFlipSub] = useState(false)
  const menuRef = useRef(null)
  const subRef = useRef(null)

  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const pad = 4
    setPos({
      x: Math.max(pad, Math.min(menu.x, window.innerWidth - r.width - pad)),
      y: Math.max(pad, Math.min(menu.y, window.innerHeight - r.height - pad)),
    })
  }, [menu])

  useLayoutEffect(() => {
    if (!sub) {
      setFlipSub(false)
      return
    }
    if (!subRef.current || !menuRef.current) return
    const sr = subRef.current.getBoundingClientRect()
    const mr = menuRef.current.getBoundingClientRect()
    if (sr.right > window.innerWidth - 4 && mr.left - sr.width >= 4) setFlipSub(true)
  }, [sub])

  const item = (label, key, on, fn) => (
    <li className={'st-ex-mi' + (on ? '' : ' off')} onClick={on ? act(fn) : undefined}>
      <span>{label}</span>
      {key && <span className="st-ex-key">{key}</span>}
    </li>
  )
  return (
    <ul ref={menuRef} className="st-ex-menu" style={{ left: pos.x, top: pos.y }} onMouseDown={(e) => e.stopPropagation()} role="menu">
      <li
        className={'st-ex-mi' + (canNew ? '' : ' off')}
        onMouseEnter={() => canNew && setSub(true)}
        onMouseLeave={() => setSub(false)}
        onClick={(e) => {
          e.stopPropagation()
          if (canNew) setSub(true)
        }}
      >
        <span>New</span>
        <span className="st-ex-arrow">&#9656;</span>
        {canNew && sub && (
          <ul ref={subRef} className={'st-ex-menu st-ex-sub' + (flipSub ? ' flip-left' : '')} role="menu">
            {mule && <li className="st-ex-mi" onClick={act(() => ops.askNew(base, true, false))}>Mule Configuration File</li>}
            <li className="st-ex-mi" onClick={act(() => ops.askNew(base, false, true))}>Folder</li>
            <li className="st-ex-mi" onClick={act(() => ops.askNew(base, false, false))}>File</li>
          </ul>
        )}
      </li>
      <li className="st-ex-sep" />
      {item('Open', 'Enter', n.kind === 'file' || !!n.children, () => ops.open(n))}
      <li className="st-ex-sep" />
      {item('Copy', 'Ctrl+C', editable, () => ops.copy(n))}
      {item('Paste', 'Ctrl+V', canPaste && canNew, () => ops.paste(n))}
      {item('Duplicate', 'Ctrl+D', editable, () => ops.duplicate(n))}
      <li className="st-ex-sep" />
      {item('Rename...', 'F2', editable, () => ops.rename(n))}
      {item('Delete', 'Delete', editable, () => ops.remove(n))}
      <li className="st-ex-sep" />
      {item('Copy Qualified Name', '', true, () => ops.copyName(n))}
      {item('Filter...', 'Ctrl+F', true, ops.showFilter)}
      {item('Refresh', 'F5', true, ops.refresh)}
      <li className="st-ex-sep" />
      {item('Properties', '', true, () => ops.properties(n))}
    </ul>
  )
}
