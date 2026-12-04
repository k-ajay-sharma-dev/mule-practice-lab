// Actions shared by the menu bar, the toolbar and the keyboard: run, debug, stop, breakpoints, save, new file.
import { isMuleFile, useStudio } from '../store.js'
import { projectDesign, scenarioOf } from '../run.js'
import { runSuites } from '../munit.js'
import { useHost } from '../host.js'
import { useProblems } from '../views/ProblemsView.jsx'

// The reason a file or folder name is not allowed, or null.
export function nameProblem(name) {
  if (!name || !name.trim()) return 'The name must not be empty.'
  if (/[\\/:*?"<>|]/.test(name)) return 'The name must not contain any of \\ / : * ? " < > |'
  if (name === '.' || name === '..' || /[. ]$/.test(name)) return 'The name must not end with a dot or a space, nor be . or ..'
  return null
}

export function useActions() {
  const s = useStudio()
  const host = useHost()
  const { state } = s
  const name = state.project.name
  const problems = useProblems()

  const saveAll = () => s.save(Object.keys(state.dirty).filter((p) => state.dirty[p]))
  const saveActive = () => {
    if (state.active) s.save([state.active])
  }

  // The reason the application cannot start, or null.
  const startBlocker = () => {
    for (const path of Object.keys(state.project.files).sort()) {
      if (!isMuleFile(path)) continue
      const { design, error } = s.designOf(path)
      if (!design) return `${path.split('/').pop()} is not valid XML (${error})`
    }
    const bad = problems.filter((p) => p.type === 'error')
    if (bad.length) return `${bad.length} error${bad.length === 1 ? '' : 's'} in the Problems view (${bad[0].text})`
    return null
  }

  const startLines = (mode) => {
    const design = projectDesign(state.project.files, s.designOf)
    const props = scenarioOf(state.project.files).properties ?? {}
    const port = props['http.port'] || 8081
    s.log('INFO', 'Mule runtime 4.6.0 starts')
    s.log('INFO', `Deploying app '${name}'`)
    for (const t of design.flows) {
      const src = t.source
      if (!src) continue
      const c = src.config ?? {}
      if (src.type === 'http-listener') {
        const methods = String(c.allowedMethods || 'GET').toUpperCase()
        s.log('INFO', `Flow ${t.name}: HTTP listener ready on http://0.0.0.0:${port}${c.path || '/'} for ${methods}`)
      } else if (src.type === 'scheduler') {
        const when = c.strategy === 'cron' ? `cron ${c.expression ?? ''}` : `every ${c.frequency ?? 60000} ${String(c.timeUnit || 'MILLISECONDS').toLowerCase()}`
        s.log('INFO', `Scheduler in flow ${t.name} starts: ${when}`)
      } else {
        s.log('INFO', `Flow ${t.name}: source ${src.type} ready`)
      }
    }
    const line = '*'.repeat(60)
    s.log('INFO', line)
    s.log('INFO', '+ Application                       + Status   +')
    s.log('INFO', `+ app '${name}' + DEPLOYED`)
    s.log('INFO', line)
    if (mode === 'debug') s.log('INFO', 'Debugger attached to the application, add breakpoints and send a request.')
  }

  const start = (mode) => {
    if (state.running) return
    const why = startBlocker()
    s.setBottom('console')
    if (why) {
      s.log('ERROR', `Cannot start the application: ${why}`)
      return
    }
    saveAll()
    s.setRunning(true, mode)
    if (mode === 'debug') s.setPerspective('debug')
    startLines(mode)
  }
  const run = () => start('run')
  const debug = () => start('debug')
  const stop = () => {
    if (!state.running) return
    s.setRunning(false)
    if (state.perspective === 'debug') s.setPerspective('design')
    s.log('INFO', 'Application stopped')
  }

  // Run As > MUnit Test: every suite of src/test/munit runs against the flows of the project
  const munit = () => {
    saveAll()
    const suites = runSuites(state.project.files, s.designOf)
    const tests = suites.flatMap((x) => x.tests)
    const failed = tests.filter((t) => t.pass === false).length
    s.setMunit({ suites, at: Date.now() })
    s.setBottom('munit')
    s.log('INFO', `MUnit: ${tests.length - failed - tests.filter((t) => t.ignore).length} of ${tests.length} tests passed${failed ? `, ${failed} failed` : ''}`)
  }

  const toggleSelectedBreakpoint = () => {
    if (state.selected) s.toggleBreakpoint(state.selected)
  }
  const hasBreakpoints = Object.keys(state.breakpoints ?? {}).length > 0

  const newConfig = () => {
    const input = window.prompt('New Mule Configuration File. Name of the file:', 'new-config.xml')
    if (!input) return
    let file = input.trim().replace(/\.xml$/i, '')
    if (!/^[\w.-]+$/.test(file)) {
      window.alert('The name can only use letters, digits, dot, underscore and hyphen.')
      return
    }
    file = `src/main/mule/${file}.xml`
    if (state.project.files[file] !== undefined) {
      window.alert(`${file} already exists.`)
      return
    }
    s.setFile(file, '<?xml version="1.0" encoding="UTF-8"?>\n<mule xmlns="http://www.mulesoft.org/schema/mule/core">\n</mule>\n')
    s.openFile(file)
  }
  const pathTaken = (path) => path in state.project.files || Object.keys(state.project.files).some((f) => f.startsWith(path + '/'))
  const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')

  // Rename (F2): the active file, or the given path, gets a new name in the same folder
  const rename = (path = state.active, input) => {
    if (!path || !(path in state.project.files)) return false
    const base = path.split('/').pop()
    const name = (input ?? window.prompt(`Rename ${path}:`, base))?.trim()
    if (!name || name === base) return false
    const bad = nameProblem(name)
    const to = (dirOf(path) ? dirOf(path) + '/' : '') + name
    if (bad || pathTaken(to)) {
      window.alert(bad ?? `A file or folder with the name "${name}" already exists.`)
      return false
    }
    s.renameFile(path, to)
    s.log('INFO', `Renamed ${path} to ${to}`)
    return true
  }

  // Refresh (F5): Studio reads the files of the workspace again, here only the log tells it
  const refresh = () => s.log('INFO', `Refreshing ${name}: the workspace is up to date`)

  // Save As: the active file is written under a new path of the project and that one is opened
  const saveAs = (path = state.active, input) => {
    if (!path || !(path in state.project.files)) return false
    const to = (input ?? window.prompt('Save As. Path of the new file in the project:', path))?.trim().replace(/^\/+/, '')
    if (!to || to === path) return false
    const bad = nameProblem(to.split('/').pop())
    if (bad || pathTaken(to)) {
      window.alert(bad ?? `${to} already exists.`)
      return false
    }
    s.setFile(to, state.project.files[path])
    s.save([to])
    s.openFile(to)
    s.log('INFO', `Saved ${path} as ${to}`)
    return true
  }

  // Revert: the file goes back to the text of the last save
  const revert = (path = state.active) => {
    if (!path || !state.dirty[path] || state.saved[path] === undefined) return false
    if (!window.confirm(`Discard the changes of ${path.split('/').pop()} since the last save?`)) return false
    s.setFile(path, state.saved[path])
    return true
  }
  const canRevert = !!state.active && !!state.dirty[state.active]

  // Duplicate: a copy of the file beside it, named "Copy of ..."
  const duplicate = (path = state.active) => {
    if (!path || !(path in state.project.files)) return false
    const dir = dirOf(path) ? dirOf(path) + '/' : ''
    let to = dir + 'Copy of ' + path.split('/').pop()
    for (let i = 2; pathTaken(to); i++) to = `${dir}Copy (${i}) of ${path.split('/').pop()}`
    s.setFile(to, state.project.files[path])
    s.openFile(to)
    s.log('INFO', `Created ${to}`)
    return true
  }

  const closeAll = () => [...state.openTabs].forEach((p) => s.closeTab(p))
  const hasDirty = Object.values(state.dirty).some(Boolean)
  return { ...s, host, run, debug, munit, stop, saveAll, saveActive, newConfig, closeAll, rename, refresh, saveAs, revert, canRevert, duplicate, hasDirty, toggleSelectedBreakpoint, hasBreakpoints }
}
