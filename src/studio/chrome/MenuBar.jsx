import { useEffect, useRef, useState } from 'react'
import { removeNode, duplicateNode } from '../../flow/model.js'
import { isMuleFile, viewOf } from '../store.js'
import { useActions } from './actions.js'
import './chrome.css'

const SEP = { sep: true }

function buildMenus(a) {
  const { state } = a
  const act = state.active
  const canDesign = act && isMuleFile(act) && viewOf(state, act) !== 'xml'
  const delSelected = () => {
    if (!state.selected || !act) return
    const d = a.designOf(act).design
    if (d) a.setDesign(act, removeNode(d, state.selected))
    a.select(null)
  }
  const dupSelected = () => {
    if (!state.selected || !act) return
    const d = a.designOf(act).design
    if (!d) return
    const r = duplicateNode(d, state.selected)
    if (r.id) {
      a.setDesign(act, r.design)
      a.select(r.id)
    }
  }
  const view = (label, key, current) => ({
    label,
    check: current,
    onClick: () => a.toggle(key),
  })
  const bottomView = (label, value) => ({
    label,
    check: state.bottom === value,
    onClick: () => a.setBottom(value),
  })
  return [
    {
      label: 'File',
      items: [
        ...(a.host ? [] : [{ label: 'Open Build Task...', shortcut: 'Ctrl+Shift+T', onClick: () => window.dispatchEvent(new Event('st-open-tasks')) }, SEP]),
        { label: 'New', sub: [{ label: 'Mule Project', disabled: true }, { label: 'Mule Configuration File', onClick: a.newConfig }, { label: 'Mule Domain Project', disabled: true }, { label: 'Other...', shortcut: 'Ctrl+N', disabled: true }] },
        { label: 'Open File...', disabled: true },
        { label: 'Open Projects from File System...', disabled: true },
        SEP,
        { label: 'Close', shortcut: 'Ctrl+W', disabled: !act, onClick: () => act && a.closeTab(act) },
        { label: 'Close All', shortcut: 'Ctrl+Shift+W', disabled: !state.openTabs.length, onClick: a.closeAll },
        SEP,
        { label: 'Save', shortcut: 'Ctrl+S', disabled: !act || !state.dirty[act], onClick: a.saveActive },
        { label: 'Save As...', disabled: true },
        { label: 'Save All', shortcut: 'Ctrl+Shift+S', disabled: !a.hasDirty, onClick: a.saveAll },
        { label: 'Revert', disabled: !act || !state.dirty[act], onClick: () => act && a.setFile(act, state.saved[act] ?? '') },
        SEP,
        { label: 'Rename...', shortcut: 'F2', disabled: true },
        { label: 'Refresh', shortcut: 'F5', disabled: true },
        SEP,
        a.host
          ? { label: 'Import...', sub: [{ label: 'Anypoint Platform > API specification from Exchange...', onClick: () => window.dispatchEvent(new Event('st-import-api')) }] }
          : { label: 'Import...', disabled: true },
        { label: 'Export...', disabled: true },
        SEP,
        { label: 'Properties', shortcut: 'Alt+Enter', disabled: true },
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
        { label: 'Cut', shortcut: 'Ctrl+X', disabled: true },
        { label: 'Copy', shortcut: 'Ctrl+C', disabled: true },
        { label: 'Paste', shortcut: 'Ctrl+V', disabled: true },
        { label: 'Duplicate', shortcut: 'Ctrl+D', disabled: !state.selected || !canDesign, onClick: dupSelected },
        { label: 'Delete', shortcut: 'Delete', disabled: !state.selected || !canDesign, onClick: delSelected },
        SEP,
        { label: 'Select All', shortcut: 'Ctrl+A', disabled: true },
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
        { label: 'Open Type', shortcut: 'Ctrl+Shift+T', disabled: true },
        { label: 'Open Resource...', shortcut: 'Ctrl+Shift+R', onClick: () => a.toggle('openResource') },
        SEP,
        { label: 'Next Annotation', shortcut: 'Ctrl+.', disabled: true },
        { label: 'Previous Annotation', shortcut: 'Ctrl+,', disabled: true },
        SEP,
        { label: 'Back', shortcut: 'Alt+Left', disabled: true },
        { label: 'Forward', shortcut: 'Alt+Right', disabled: true },
      ],
    },
    {
      label: 'Search',
      items: [
        { label: 'Search...', disabled: true },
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
        { label: 'Build All', shortcut: 'Ctrl+B', disabled: true },
        { label: 'Build Project', disabled: true },
        { label: 'Clean...', disabled: true },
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
          sub: [{ label: '1 Mule Application', onClick: a.run, disabled: state.running }, { label: '2 MUnit Test', onClick: a.munit }, { label: 'Run Configurations...', disabled: true }],
        },
        {
          label: 'Debug As',
          sub: [{ label: '1 Mule Application', onClick: a.debug, disabled: state.running }, { label: 'Debug Configurations...', disabled: true }],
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
        { label: 'Run Configurations...', disabled: true },
        { label: 'Debug Configurations...', disabled: true },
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
            { label: 'Reset Perspective...', disabled: true },
          ],
        },
        {
          label: 'Show View',
          sub: [
            view('Package Explorer', 'explorer', state.explorer),
            view('Mule Palette', 'palette', state.palette),
            bottomView('Mule Properties', 'properties'),
            bottomView('Problems', 'problems'),
            bottomView('Console', 'console'),
            SEP,
            { label: 'Other...', shortcut: 'Alt+Shift+Q Q', disabled: true },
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
        { label: 'Help Contents', disabled: true },
        { label: 'Search', disabled: true },
        SEP,
        { label: 'Check for Updates', disabled: true },
        { label: 'Install New Software...', disabled: true },
        SEP,
        { label: 'About Anypoint Studio', about: true },
      ],
    },
  ]
}

function Item({ item, close, onAbout }) {
  const [open, setOpen] = useState(false)
  if (item.sep) return <div className="st-menu-sep" role="separator" />
  const run = () => {
    if (item.disabled || item.sub) return
    close()
    if (item.about) onAbout()
    else item.onClick?.()
  }
  return (
    <div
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
            setOpen(true)
          }
        }}
      >
        <span className="st-menu-check">{item.check ? '✓' : ''}</span>
        <span className="st-menu-label">{item.label}</span>
        <span className="st-menu-shortcut">{item.sub ? '▸' : item.shortcut}</span>
      </button>
      {item.sub && open && (
        <div className="st-menu-drop st-menu-sub" role="menu">
          {item.sub.map((s, i) => (
            <Item key={i} item={s} close={close} onAbout={onAbout} />
          ))}
        </div>
      )}
    </div>
  )
}

function About({ onClose, name }) {
  return (
    <div className="st-dialog-back" onMouseDown={onClose}>
      <div className="st-dialog" role="dialog" aria-label="About Anypoint Studio" onMouseDown={(e) => e.stopPropagation()}>
        <div className="st-dialog-title">About Anypoint Studio</div>
        <div className="st-dialog-body">
          <div className="st-about-name">Anypoint Studio</div>
          <div>Version: 7.19.0</div>
          <div>Mule runtime: Mule Server 4.6.0 EE</div>
          <div>Workspace project: {name}</div>
          <div className="st-about-note">A learning replica of the Studio screen. It is not the real product.</div>
        </div>
        <div className="st-dialog-foot">
          <button type="button" className="st-btn" autoFocus onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

export default function MenuBar() {
  const a = useActions()
  const [openIdx, setOpenIdx] = useState(-1)
  const [about, setAbout] = useState(false)
  const ref = useRef(null)
  const menus = buildMenus(a)

  useEffect(() => {
    if (openIdx < 0) return undefined
    const onDown = (e) => {
      if (!ref.current?.contains(e.target)) setOpenIdx(-1)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [openIdx])

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      setOpenIdx(-1)
      return
    }
    if (e.key === 'ArrowLeft' && openIdx >= 0) {
      e.preventDefault()
      setOpenIdx((openIdx + menus.length - 1) % menus.length)
    } else if (e.key === 'ArrowRight' && openIdx >= 0) {
      e.preventDefault()
      setOpenIdx((openIdx + 1) % menus.length)
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && openIdx >= 0) {
      e.preventDefault()
      const items = [...ref.current.querySelectorAll('.st-menu-drop:not(.st-menu-sub) > .st-menu-item-wrap > .st-menu-item:not(:disabled)')]
      if (!items.length) return
      const at = items.indexOf(document.activeElement)
      const next = e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length
      items[next].focus()
    }
  }

  // Keyboard shortcuts of the menus that work in this replica.
  useEffect(() => {
    const onKey = (e) => {
      const mod = e.ctrlKey || e.metaKey
      const t = e.target
      const inField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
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
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="st-menubar" role="menubar" ref={ref} onKeyDown={onKeyDown}>
      {menus.map((m, i) => (
        <div key={m.label} className="st-menu">
          <button
            type="button"
            role="menuitem"
            className={`st-menu-top${openIdx === i ? ' is-open' : ''}`}
            aria-haspopup="menu"
            aria-expanded={openIdx === i}
            onClick={() => setOpenIdx(openIdx === i ? -1 : i)}
            onMouseEnter={() => openIdx >= 0 && setOpenIdx(i)}
          >
            {m.label}
          </button>
          {openIdx === i && (
            <div className="st-menu-drop" role="menu">
              {m.items.map((it, j) => (
                <Item key={j} item={it} close={() => setOpenIdx(-1)} onAbout={() => setAbout(true)} />
              ))}
            </div>
          )}
        </div>
      ))}
      {about && <About name={a.state.project.name} onClose={() => setAbout(false)} />}
    </div>
  )
}
