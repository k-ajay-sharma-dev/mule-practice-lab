import { useEffect, useRef, useState } from 'react'
import { removeNode, duplicateNode } from '../../flow/model.js'
import { isMuleFile, viewOf } from '../store.js'
import { copy as copyNode, hasClip, paste as pasteNode } from '../clipboard.js'
import { useActions } from './actions.js'
import { AboutDialog, MULE_VERSION, RunConfigDialog, SaveAsDialog, ShortcutsDialog } from './Dialogs.jsx'
import './chrome.css'

const SEP = { sep: true }
const FIELD = 'input, textarea, select, [contenteditable="true"]'
const MNEMONICS = { File: 'F', Edit: 'E', Navigate: 'N', Search: 'a', Project: 'P', Run: 'R', Window: 'W', Help: 'H' }

// The text field that had the focus before the menu was used (the menu buttons take the focus away).
const usable = (f) => f && f.isConnected && !f.disabled && f.type !== 'checkbox' && f.type !== 'radio' && f.type !== 'button'

function clipboardWrite(text) {
  navigator.clipboard?.writeText(text).catch(() => {})
}

function buildMenus(a, ui) {
  const { state } = a
  const act = state.active
  const canDesign = act && isMuleFile(act) && viewOf(state, act) !== 'xml'
  const field = usable(ui.field) ? ui.field : null
  const hasSel = !!field && field.selectionStart !== field.selectionEnd
  const writable = !!field && !field.readOnly
  const canvasSel = !field && canDesign && !!state.selected
  const designOfActive = () => (act ? a.designOf(act).design : null)

  const delSelected = () => {
    if (!state.selected || !act) return
    const d = designOfActive()
    if (d) a.setDesign(act, removeNode(d, state.selected))
    a.select(null)
  }
  const dupSelected = () => {
    if (!state.selected || !act) return
    const d = designOfActive()
    if (!d) return
    const r = duplicateNode(d, state.selected)
    if (r.id) {
      a.setDesign(act, r.design)
      a.select(r.id)
    }
  }
  // Edit > Cut, Copy, Paste, Select All: on the text field that had the focus, or on the components of the canvas
  const doCopy = () => {
    if (field) {
      field.focus()
      if (!document.execCommand('copy')) clipboardWrite(field.value.slice(field.selectionStart, field.selectionEnd))
    } else copyNode(designOfActive(), state.selected)
  }
  const doCut = () => {
    if (field) {
      field.focus()
      if (!document.execCommand('cut')) {
        clipboardWrite(field.value.slice(field.selectionStart, field.selectionEnd))
        document.execCommand('delete')
      }
    } else if (copyNode(designOfActive(), state.selected)) delSelected()
  }
  const doPaste = () => {
    if (field) {
      field.focus()
      navigator.clipboard
        ?.readText()
        .then((t) => {
          field.focus()
          document.execCommand('insertText', false, t)
        })
        .catch(() => a.log('WARN', 'The browser did not allow reading the clipboard. Use Ctrl+V.'))
      return
    }
    const d = designOfActive()
    const r = pasteNode(d, { nodeId: state.selected, flowId: state.selectedFlow })
    if (r.design) {
      a.setDesign(act, r.design)
      a.select(r.newId, r.flowId)
    } else a.log('WARN', r.error)
  }
  const doSelectAll = () => {
    field.focus()
    field.setSelectionRange(0, field.value.length)
  }

  // Project > Build: the log lines of a Maven build of the Mule application
  const jarName = () => {
    const v = /<artifactId>[^<]*<\/artifactId>\s*<version>([^<]+)</.exec(a.state.project.files['pom.xml'] ?? '')?.[1] ?? '1.0.0-SNAPSHOT'
    return `target/${state.project.name}-${v}-mule-application.jar`
  }
  const build = (what) => {
    const name = state.project.name
    const mule = Object.keys(state.project.files).filter(isMuleFile).sort()
    a.setBottom('console')
    a.log('INFO', `${what}: building '${name}'`)
    a.log('INFO', '--- mule-maven-plugin: process-sources ---')
    const bad = mule.map((p) => [p, a.designOf(p).error]).filter(([, e]) => e)
    a.log('INFO', `Validating ${mule.length} Mule configuration file${mule.length === 1 ? '' : 's'}`)
    if (bad.length) {
      for (const [p, e] of bad) a.log('ERROR', `${p.split('/').pop()} is not valid XML (${e})`)
      a.log('ERROR', `BUILD FAILURE: ${bad.length} file${bad.length === 1 ? '' : 's'} with errors`)
      return
    }
    a.log('INFO', 'Copying resources to target/classes')
    a.log('INFO', `Packaging ${jarName()}`)
    a.log('INFO', 'BUILD SUCCESS')
  }
  const clean = () => {
    a.setBottom('console')
    a.log('INFO', `Clean: project '${state.project.name}'`)
    a.log('INFO', '--- maven-clean-plugin: clean ---')
    a.log('INFO', 'Deleting target')
    a.log('INFO', 'BUILD SUCCESS')
  }
  const resetPerspective = () => {
    try {
      localStorage.removeItem('studio-sizes')
    } catch {
      /* nothing was kept */
    }
    for (const el of document.querySelectorAll('[style*="--st-"]')) {
      for (const v of ['--st-exp-w', '--st-pal-w', '--st-bot-h']) el.style.removeProperty(v)
    }
    window.dispatchEvent(new Event('st-reset-sizes'))
    if (!state.explorer) a.toggle('explorer')
    if (!state.palette) a.toggle('palette')
    a.setBottom('properties')
    a.setPerspective('design')
    a.log('INFO', 'The Mule Design perspective is reset: the views are back at their default places and sizes.')
  }

  const view = (label, key, current) => ({ label, check: current, onClick: () => a.toggle(key) })
  const bottomView = (label, value) => ({ label, check: state.bottom === value, onClick: () => a.setBottom(value) })
  const rename = a.renameActive ?? a.rename
  const refresh = a.refreshExplorer ?? a.refresh
  return [
    {
      label: 'File',
      items: [
        ...(a.host ? [] : [{ label: 'Open Build Task...', shortcut: 'Ctrl+Shift+T', onClick: () => window.dispatchEvent(new Event('st-open-tasks')) }, SEP]),
        { label: 'New', sub: [{ label: 'Mule Project', disabled: true }, { label: 'Mule Configuration File', onClick: a.newConfig }, { label: 'Mule Domain Project', disabled: true }, { label: 'Other...', disabled: true }] },
        { label: 'Open File...', disabled: true },
        { label: 'Open Projects from File System...', disabled: true },
        SEP,
        { label: 'Close', shortcut: 'Ctrl+W', disabled: !act, onClick: () => act && a.closeTab(act) },
        { label: 'Close All', shortcut: 'Ctrl+Shift+W', disabled: !state.openTabs.length, onClick: a.closeAll },
        SEP,
        { label: 'Save', shortcut: 'Ctrl+S', disabled: !act || !state.dirty[act], onClick: a.saveActive },
        { label: 'Save As...', disabled: !act, onClick: () => ui.dialog({ kind: 'saveas', path: act }) },
        { label: 'Save All', shortcut: 'Ctrl+Shift+S', disabled: !a.hasDirty, onClick: a.saveAll },
        { label: 'Revert', disabled: !act || !state.dirty[act], onClick: () => act && a.setFile(act, state.saved[act] ?? '') },
        SEP,
        { label: 'Rename...', disabled: !act || typeof rename !== 'function', onClick: () => rename?.(act) },
        { label: 'Refresh', disabled: typeof refresh !== 'function', onClick: () => refresh?.() },
        SEP,
        a.host
          ? { label: 'Import...', sub: [{ label: 'Anypoint Platform > API specification from Exchange...', onClick: () => window.dispatchEvent(new Event('st-import-api')) }] }
          : { label: 'Import...', disabled: true },
        { label: 'Export...', disabled: true },
        SEP,
        { label: 'Properties', disabled: true },
        SEP,
        { label: 'Switch Workspace', disabled: true },
        { label: 'Restart', disabled: true },
        { label: 'Exit', disabled: true },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: 'Ctrl+Z', disabled: !state.past.length, onClick: a.undo },
        { label: 'Redo', shortcut: 'Ctrl+Y', disabled: !state.future.length, onClick: a.redo },
        SEP,
        { label: 'Cut', shortcut: 'Ctrl+X', disabled: field ? !hasSel || !writable : !canvasSel, onClick: doCut },
        { label: 'Copy', shortcut: 'Ctrl+C', disabled: field ? !hasSel : !canvasSel, onClick: doCopy },
        { label: 'Paste', shortcut: 'Ctrl+V', disabled: field ? !writable : !(canDesign && hasClip()), onClick: doPaste },
        { label: 'Duplicate', shortcut: 'Ctrl+D', disabled: !state.selected || !canDesign, onClick: dupSelected },
        { label: 'Delete', shortcut: 'Delete', disabled: !state.selected || !canDesign, onClick: delSelected },
        SEP,
        { label: 'Select All', shortcut: 'Ctrl+A', disabled: !field, onClick: doSelectAll },
        { label: 'Find/Replace...', shortcut: 'Ctrl+F', disabled: !act || !isMuleFile(act), onClick: () => (a.setView(act, 'xml'), !state.find && a.toggle('find')) },
        SEP,
        { label: 'Content Assist', shortcut: 'Ctrl+Space', disabled: true },
      ],
    },
    {
      label: 'Navigate',
      items: [
        { label: 'Go Into', disabled: true },
        { label: 'Go To', sub: [{ label: 'Back', disabled: true }, { label: 'Forward', disabled: true }] },
        { label: 'Open Type', disabled: true },
        { label: 'Open Resource...', shortcut: 'Ctrl+Shift+R', onClick: () => a.toggle('openResource') },
        SEP,
        { label: 'Next Annotation', disabled: true },
        { label: 'Previous Annotation', disabled: true },
        SEP,
        { label: 'Back', disabled: true },
        { label: 'Forward', disabled: true },
      ],
    },
    {
      label: 'Search',
      items: [
        { label: 'Search...', onClick: () => a.toggle('openResource') },
        { label: 'File...', onClick: () => a.toggle('openResource') },
        { label: 'Mule Configuration...', disabled: true },
        SEP,
        { label: 'References', disabled: true },
        { label: 'Declarations', disabled: true },
      ],
    },
    {
      label: 'Project',
      items: [
        { label: 'Open Project', disabled: true },
        { label: 'Close Project', disabled: true },
        SEP,
        ...(a.host
          ? [
              { label: 'Team', sub: [{ label: 'Commit and Push...', disabled: !state.project.files || !a.host.hasProject, onClick: () => { a.saveAll(); a.host.commit(); a.log('INFO', 'Committed and pushed. The release pipeline builds the jar.') } }] },
              SEP,
            ]
          : []),
        { label: 'Build All', shortcut: 'Ctrl+B', onClick: () => build('Build All') },
        { label: 'Build Project', onClick: () => build('Build Project') },
        { label: 'Clean...', onClick: clean },
        { label: 'Build Automatically', check: true, disabled: true },
        SEP,
        { label: 'Properties', disabled: true },
      ],
    },
    {
      label: 'Run',
      items: [
        { label: 'Run', shortcut: 'Ctrl+F11', disabled: state.running, onClick: a.run },
        { label: 'Debug', shortcut: 'F11', disabled: state.running, onClick: a.debug },
        {
          label: 'Run As',
          sub: [{ label: '1 Mule Application', onClick: a.run, disabled: state.running }, { label: '2 MUnit Test', onClick: a.munit }, SEP, { label: 'Run Configurations...', onClick: () => ui.dialog({ kind: 'runconfig', mode: 'run' }) }],
        },
        {
          label: 'Debug As',
          sub: [{ label: '1 Mule Application', onClick: a.debug, disabled: state.running }, SEP, { label: 'Debug Configurations...', onClick: () => ui.dialog({ kind: 'runconfig', mode: 'debug' }) }],
        },
        SEP,
        { label: 'Stop', shortcut: 'Ctrl+F2', disabled: !state.running, onClick: a.stop },
        SEP,
        { label: 'Resume', shortcut: 'F8', disabled: !state.session, onClick: a.debugResume },
        { label: 'Step Over', shortcut: 'F6', disabled: !state.session, onClick: a.debugStep },
        { label: 'Terminate', shortcut: 'Ctrl+F2', disabled: !state.running, onClick: a.stop },
        SEP,
        { label: 'Toggle Breakpoint', shortcut: 'Ctrl+Shift+B', disabled: !state.selected, onClick: a.toggleSelectedBreakpoint },
        { label: 'Remove All Breakpoints', disabled: !a.hasBreakpoints, onClick: a.clearBreakpoints },
        SEP,
        { label: 'Run Configurations...', onClick: () => ui.dialog({ kind: 'runconfig', mode: 'run' }) },
        { label: 'Debug Configurations...', onClick: () => ui.dialog({ kind: 'runconfig', mode: 'debug' }) },
      ],
    },
    {
      label: 'Window',
      items: [
        { label: 'New Window', disabled: true },
        { label: 'New Editor', disabled: true },
        SEP,
        {
          label: 'Perspective',
          sub: [
            { label: 'Open Perspective', disabled: true },
            SEP,
            { label: 'Mule Design', check: state.perspective === 'design', onClick: () => a.setPerspective('design') },
            { label: 'Mule Debug', check: state.perspective === 'debug', onClick: () => a.setPerspective('debug') },
            SEP,
            { label: 'Reset Perspective...', onClick: resetPerspective },
          ],
        },
        {
          label: 'Show View',
          sub: [
            view('Package Explorer', 'explorer', state.explorer),
            view('Mule Palette', 'palette', state.palette),
            { label: 'Mule Palette at the bottom', check: state.palBottom, onClick: () => a.toggle('palBottom') },
            bottomView('Mule Properties', 'properties'),
            bottomView('Problems', 'problems'),
            bottomView('Console', 'console'),
            bottomView('Debugger', 'debugger'),
            bottomView('MUnit', 'munit'),
            SEP,
            { label: 'Other...', disabled: true },
          ],
        },
        SEP,
        {
          label: 'Appearance',
          sub: [
            { label: 'Light theme', check: state.theme === 'light', onClick: () => a.setTheme('light') },
            { label: 'Dark theme', check: state.theme === 'dark', onClick: () => a.setTheme('dark') },
          ],
        },
        SEP,
        {
          label: 'Preferences',
          sub: [
            { label: 'Light theme', check: state.theme === 'light', onClick: () => a.setTheme('light') },
            { label: 'Dark theme', check: state.theme === 'dark', onClick: () => a.setTheme('dark') },
            SEP,
            { label: 'Component icons...', onClick: () => window.dispatchEvent(new Event('st-open-icons')) },
          ],
        },
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'Welcome', disabled: true },
        { label: 'Help Contents', onClick: () => window.open('https://docs.mulesoft.com/studio/', '_blank', 'noopener') },
        { label: 'Search', disabled: true },
        { label: 'Key Assist...', shortcut: 'Ctrl+Shift+L', onClick: () => ui.dialog({ kind: 'keys' }) },
        SEP,
        { label: 'Check for Updates', onClick: () => (a.setBottom('console'), a.log('INFO', `Anypoint Studio 7.19 is up to date. Mule runtime ${MULE_VERSION} is the latest installed.`)) },
        { label: 'Install New Software...', disabled: true },
        SEP,
        { label: 'About Anypoint Studio', onClick: () => ui.dialog({ kind: 'about' }) },
      ],
    },
  ]
}

const itemButtons = (drop) => [...drop.querySelectorAll(':scope > .st-menu-item-wrap > .st-menu-item:not(:disabled)')]

function Item({ item, close }) {
  const [open, setOpen] = useState(false)
  const wrap = useRef(null)
  const viaKey = useRef(false)
  useEffect(() => {
    if (open && viaKey.current) {
      viaKey.current = false
      wrap.current?.querySelector(':scope > .st-menu-sub')?.querySelector('.st-menu-item:not(:disabled)')?.focus()
    }
  }, [open])
  if (item.sep) return <div className="st-menu-sep" role="separator" />
  const run = () => {
    if (item.disabled || item.sub) return
    close()
    item.onClick?.()
  }
  return (
    <div
      ref={wrap}
      className="st-menu-item-wrap"
      onMouseEnter={() => item.sub && !item.disabled && setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        role="menuitem"
        className="st-menu-item"
        disabled={item.disabled}
        aria-haspopup={item.sub ? 'menu' : undefined}
        aria-expanded={item.sub ? open : undefined}
        onClick={() => (item.sub ? setOpen(true) : run())}
        onKeyDown={(e) => {
          if (item.sub && (e.key === 'ArrowRight' || e.key === 'Enter')) {
            e.preventDefault()
            e.stopPropagation()
            viaKey.current = true
            if (open) wrap.current?.querySelector(':scope > .st-menu-sub .st-menu-item:not(:disabled)')?.focus()
            setOpen(true)
          }
        }}
      >
        <span className="st-menu-check">{item.check ? '✓' : ''}</span>
        <span className="st-menu-label">{item.label}</span>
        <span className="st-menu-shortcut">{item.sub ? '▸' : item.shortcut}</span>
      </button>
      {item.sub && open && (
        <div
          className="st-menu-drop st-menu-sub"
          role="menu"
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') {
              e.preventDefault()
              e.stopPropagation()
              setOpen(false)
              wrap.current?.querySelector(':scope > .st-menu-item')?.focus()
            }
          }}
        >
          {item.sub.map((s, i) => (
            <Item key={i} item={s} close={close} />
          ))}
        </div>
      )}
    </div>
  )
}

export default function MenuBar() {
  const a = useActions()
  const [openIdx, setOpenIdx] = useState(-1)
  const [dlg, setDlg] = useState(null)
  const ref = useRef(null)
  const fieldRef = useRef(null)
  const viaKey = useRef(false)
  // Windows underlines the letters of the menu names only while the keyboard is used (Alt)
  const [keys, setKeys] = useState(false)
  const menus = buildMenus(a, { field: fieldRef.current, dialog: setDlg })

  const open = (i, byKey) => {
    viaKey.current = !!byKey
    setOpenIdx(i)
  }
  const closeMenu = () => {
    setOpenIdx(-1)
    if (usable(fieldRef.current)) fieldRef.current.focus()
  }

  // which text field had the focus last, outside the menus
  useEffect(() => {
    const note = (e) => {
      if (ref.current?.contains(e.target)) return
      const f = e.target.closest?.(FIELD)
      fieldRef.current = f && usable(f) ? f : null
    }
    document.addEventListener('mousedown', note, true)
    document.addEventListener('focusin', note, true)
    return () => {
      document.removeEventListener('mousedown', note, true)
      document.removeEventListener('focusin', note, true)
    }
  }, [])

  useEffect(() => {
    if (openIdx < 0) return undefined
    const onDown = (e) => {
      if (!ref.current?.contains(e.target)) setOpenIdx(-1)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [openIdx])

  // a menu opened by the keyboard puts the focus on its first item
  useEffect(() => {
    if (openIdx >= 0 && viaKey.current) {
      viaKey.current = false
      ref.current?.querySelector('.st-menu-drop:not(.st-menu-sub) .st-menu-item:not(:disabled)')?.focus()
    }
  }, [openIdx])

  const onKeyDown = (e) => {
    if (openIdx < 0) return
    if (e.key === 'Escape') {
      e.preventDefault()
      closeMenu()
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      open((openIdx + menus.length - 1) % menus.length, true)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      open((openIdx + 1) % menus.length, true)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const drop = document.activeElement?.closest('.st-menu-drop') ?? ref.current.querySelector('.st-menu-drop')
      if (!drop) return
      const items = itemButtons(drop)
      if (!items.length) return
      const at = items.indexOf(document.activeElement)
      const next = e.key === 'ArrowDown' ? (at + 1) % items.length : at < 0 ? items.length - 1 : (at - 1 + items.length) % items.length
      items[next].focus()
    }
  }

  // Keyboard shortcuts of the menus that work in this replica, and the Alt+letter keys of the menu names.
  useEffect(() => {
    const onKey = (e) => {
      const mod = e.ctrlKey || e.metaKey
      const t = e.target
      if (e.key === 'Alt') setKeys(true)
      const inField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      if (e.altKey && !mod && !e.shiftKey) {
        const i = menus.findIndex((m) => MNEMONICS[m.label].toLowerCase() === e.key.toLowerCase())
        if (i >= 0) {
          e.preventDefault()
          open(i, true)
          return
        }
      }
      if (e.key === 'F10' && !mod) {
        e.preventDefault()
        open(openIdx >= 0 ? -1 : 0, true)
        return
      }
      // run and debug keys; the F keys also work inside a text field
      if (/^F\d+$/.test(e.key)) {
        if (e.key === 'F8' && !mod) {
          e.preventDefault()
          a.debugResume()
        } else if (e.key === 'F6' && !mod) {
          e.preventDefault()
          a.debugStep()
        } else if (e.key === 'F2' && mod) {
          e.preventDefault()
          a.stop()
        } else if (e.key === 'F11') {
          e.preventDefault()
          if (mod) a.run()
          else a.debug()
        }
        return
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'b') {
        if (inField) return
        e.preventDefault()
        a.toggleSelectedBreakpoint()
        return
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault()
        window.dispatchEvent(new Event('st-open-tasks'))
        return
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault()
        setDlg({ kind: 'keys' })
        return
      }
      if (!mod) return
      const k = e.key.toLowerCase()
      if (k === 's') {
        e.preventDefault()
        if (e.shiftKey) a.saveAll()
        else a.saveActive()
      } else if (k === 'w' && a.state.active) {
        e.preventDefault()
        if (e.shiftKey) a.closeAll()
        else a.closeTab(a.state.active)
      } else if (k === 'b' && !e.shiftKey && !inField) {
        e.preventDefault()
        document.querySelector('.st-menubar')?.dispatchEvent(new CustomEvent('st-build'))
      } else if (k === 'd' && !e.shiftKey && !inField) {
        const act = a.state.active
        if (!a.state.selected || !act || !isMuleFile(act) || viewOf(a.state, act) === 'xml') return
        e.preventDefault()
        const d = a.designOf(act).design
        const r = d ? duplicateNode(d, a.state.selected) : null
        if (r?.id) {
          a.setDesign(act, r.design)
          a.select(r.id)
        }
      }
    }
    const onUp = (e) => e.key === 'Alt' && setKeys(false)
    const onBlur = () => setKeys(false)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onUp)
      window.removeEventListener('blur', onBlur)
    }
  })

  // Ctrl+B runs Project > Build All
  useEffect(() => {
    const el = ref.current
    const go = () => menus.find((m) => m.label === 'Project')?.items.find((i) => i.label === 'Build All')?.onClick()
    el?.addEventListener('st-build', go)
    return () => el?.removeEventListener('st-build', go)
  })

  const exists = (p) => a.state.project.files[p] !== undefined
  const saveAs = (to) => {
    const from = dlg.path
    const text = a.state.project.files[from] ?? ''
    a.setFile(to, text)
    a.save([to])
    if (a.state.dirty[from]) a.setFile(from, a.state.saved[from] ?? '')
    a.openFile(to)
    a.log('INFO', `Saved ${from} as ${to}`)
    setDlg(null)
  }

  return (
    <div className={`st-menubar${keys ? ' show-keys' : ''}`} role="menubar" ref={ref} onKeyDown={onKeyDown}>
      {menus.map((m, i) => {
        const mn = MNEMONICS[m.label]
        const at = m.label.indexOf(mn)
        return (
          <div key={m.label} className="st-menu">
            <button
              type="button"
              role="menuitem"
              className={`st-menu-top${openIdx === i ? ' is-open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={openIdx === i}
              aria-keyshortcuts={`Alt+${mn.toUpperCase()}`}
              onClick={() => open(openIdx === i ? -1 : i)}
              onMouseEnter={() => openIdx >= 0 && open(i)}
            >
              {m.label.slice(0, at)}
              <u>{mn}</u>
              {m.label.slice(at + 1)}
            </button>
            {openIdx === i && (
              <div className="st-menu-drop" role="menu">
                {m.items.map((it, j) => (
                  <Item key={j} item={it} close={closeMenu} />
                ))}
              </div>
            )}
          </div>
        )
      })}
      {dlg?.kind === 'about' && <AboutDialog name={a.state.project.name} onClose={() => setDlg(null)} />}
      {dlg?.kind === 'keys' && <ShortcutsDialog onClose={() => setDlg(null)} />}
      {dlg?.kind === 'saveas' && <SaveAsDialog path={dlg.path} exists={exists} onSave={saveAs} onClose={() => setDlg(null)} />}
      {dlg?.kind === 'runconfig' && (
        <RunConfigDialog
          state={a.state}
          mode={dlg.mode}
          onClose={() => setDlg(null)}
          onRun={(mode) => {
            setDlg(null)
            if (mode === 'debug') a.debug()
            else a.run()
          }}
        />
      )}
    </div>
  )
}
