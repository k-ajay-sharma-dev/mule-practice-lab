// The state of the Studio screen, shared by every region (explorer, canvas, palette, properties, console, menus).
// One project is open. Its files are text: the Mule XML of a file is the source of truth, and the design of the canvas is
// read from it (src/flow/import.js fromXml) and written back to it (src/flow/xml.js toXml) when the canvas changes.
//
//   const s = useStudio()
//   s.state.project.files            { 'src/main/mule/orders.xml': '<mule>...' , ... }
//   s.designOf(path)                 { design, error }  the parsed design of an XML file (cached by text)
//   s.setDesign(path, design)        the canvas changed: writes the XML of the file
//   s.setFile(path, text)            a text editor changed a file
//   s.openFile(path) / closeTab(path) / setView(path, 'flow' | 'global' | 'xml') / select(nodeId)
//   s.log(level, text)               a line for the Console view
//
// Drag and drop between the palette and the canvas: dataTransfer type PALETTE_DRAG carries the component type (a key of
// COMPONENTS in src/flow/catalog.js). The canvas drops it with insertNode (src/flow/model.js).
import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react'
import { fromXml } from '../flow/import.js'
import { toXml } from '../flow/xml.js'
import { keepGlobals } from '../flow/preserve.js'
import { sampleProject } from './sample.js'
import { failureFile, failurePath } from './failure.js'
import { consoleLine, execute, logsUpTo, nextBreak, nextStop, projectDesign, scenarioOf, taskProject, taskScenario } from './run.js'

export const PALETTE_DRAG = 'application/x-mule-component'
export const FILE_ROOTS = ['src/main/mule', 'src/main/resources', 'src/test/munit', 'src/test/resources']

// the Studio theme: the one last chosen in the Window menu, else the theme of the site
const THEME_KEY = 'studio-theme'
const startTheme = () => {
  try {
    return localStorage.getItem(THEME_KEY) ?? (localStorage.getItem('pl.theme') === 'light' ? 'light' : 'dark')
  } catch {
    return 'dark'
  }
}

const initial = () => {
  const project = sampleProject()
  const first = Object.keys(project.files).find((p) => p.startsWith('src/main/mule/') && p.endsWith('.xml'))
  return {
    project,
    openTabs: first ? [first] : [],
    active: first ?? null,
    views: {}, // path -> 'flow' | 'global' | 'xml'
    selected: null, // the id of the selected component on the canvas
    selectedFlow: null, // the id of the selected flow
    perspective: 'design', // 'design' | 'debug'
    bottom: 'properties', // 'properties' | 'problems' | 'console'
    theme: startTheme(), // 'light' | 'dark'
    palette: true,
    explorer: true,
    consoleLines: [],
    running: false,
    runMode: null, // 'run' | 'debug' | null: how the application was started
    breakpoints: {}, // component id -> true
    session: null, // a debugger session paused at a breakpoint: { result, index, trigger, flow, logged }
    task: null, // the build task that is open: { problem } (a flow problem of the site, see run.js taskProject)
    failure: null, // a Failure Lab failure open in Studio: { sys, id, path }
    munit: null, // the last MUnit run: { suites, at }
    lastResponse: null, // the last request sent from the Test Client: { trigger, result, at }
    scenarioCase: '', // the failure case of the lab task chosen in the Test Client (its label), '' for the normal backend
    // the Mule Palette is a view of the bottom row (the way many developers keep it); the learner can move it back to the right
    palBottom: (() => {
      try {
        return localStorage.getItem('studio-pal-bottom') !== '0'
      } catch {
        return true
      }
    })(),
    openResource: false, // the Open Resource dialog
    find: false, // the Find/Replace bar of the XML editor
    past: [], // Undo: [{ path, text }] the texts before each edit
    future: [], // Redo
    dirty: {}, // path -> true when changed since the last save
    saved: {}, // path -> the text at the last save
  }
}

let lineId = 100
function reducer(s, a) {
  switch (a.type) {
    case 'open': {
      const openTabs = s.openTabs.includes(a.path) ? s.openTabs : [...s.openTabs, a.path]
      return { ...s, openTabs, active: a.path, selected: null }
    }
    case 'close': {
      const openTabs = s.openTabs.filter((p) => p !== a.path)
      const active = s.active === a.path ? (openTabs.at(-1) ?? null) : s.active
      return { ...s, openTabs, active, selected: s.active === a.path ? null : s.selected }
    }
    case 'activate':
      return { ...s, active: a.path, selected: null }
    case 'view':
      return { ...s, views: { ...s.views, [a.path]: a.view } }
    case 'select':
      return { ...s, selected: a.id, selectedFlow: a.flowId ?? s.selectedFlow }
    case 'selectFlow':
      return { ...s, selectedFlow: a.id }
    case 'file': {
      const before = s.project.files[a.path]
      if (before === a.text) return s
      const files = { ...s.project.files, [a.path]: a.text }
      // Undo: the text before this edit is kept; edits of one file less than a second apart (typing) are one step
      const last = s.past.at(-1)
      const merge = last && last.path === a.path && a.at - last.at < 800 && s.future.length === 0
      const past = merge ? [...s.past.slice(0, -1), { ...last, at: a.at }] : [...s.past, { path: a.path, text: before, at: a.at }].slice(-100)
      return { ...s, project: { ...s.project, files }, past, future: [], dirty: { ...s.dirty, [a.path]: a.text !== s.saved[a.path] } }
    }
    case 'undo':
    case 'redo': {
      const undo = a.type === 'undo'
      const from = undo ? s.past : s.future
      const step = from.at(-1)
      if (!step || s.project.files[step.path] === undefined) return s
      const now = s.project.files[step.path]
      const files = { ...s.project.files, [step.path]: step.text }
      const swap = { path: step.path, text: now, at: 0 }
      return {
        ...s,
        project: { ...s.project, files },
        past: undo ? from.slice(0, -1) : [...s.past, swap],
        future: undo ? [...s.future, swap] : from.slice(0, -1),
        openTabs: s.openTabs.includes(step.path) ? s.openTabs : [...s.openTabs, step.path],
        active: step.path,
        selected: null,
        dirty: { ...s.dirty, [step.path]: step.text !== s.saved[step.path] },
      }
    }
    case 'delete': {
      const files = { ...s.project.files }
      delete files[a.path]
      const openTabs = s.openTabs.filter((p) => p !== a.path)
      const keep = (h) => h.path !== a.path
      return { ...s, project: { ...s.project, files }, past: s.past.filter(keep), future: s.future.filter(keep), openTabs, active: s.active === a.path ? (openTabs.at(-1) ?? null) : s.active }
    }
    case 'rename': {
      const files = { ...s.project.files }
      files[a.to] = files[a.from]
      delete files[a.from]
      const swap = (p) => (p === a.from ? a.to : p)
      const keep = (h) => h.path !== a.from
      return { ...s, project: { ...s.project, files }, past: s.past.filter(keep), future: s.future.filter(keep), openTabs: s.openTabs.map(swap), active: swap(s.active) }
    }
    case 'save':
      return { ...s, saved: { ...s.saved, ...Object.fromEntries(a.paths.map((p) => [p, s.project.files[p]])) }, dirty: {} }
    case 'perspective':
      return { ...s, perspective: a.value }
    case 'bottom':
      return { ...s, bottom: a.value }
    case 'theme':
      return { ...s, theme: a.value }
    case 'toggle':
      return { ...s, [a.key]: !s[a.key] }
    case 'running':
      return { ...s, running: a.value, runMode: a.value ? (a.mode ?? s.runMode ?? 'run') : null, session: a.value ? s.session : null }
    case 'breakpoint': {
      const breakpoints = { ...s.breakpoints }
      if (breakpoints[a.id]) delete breakpoints[a.id]
      else breakpoints[a.id] = true
      return { ...s, breakpoints }
    }
    case 'clearBreakpoints':
      return { ...s, breakpoints: {} }
    case 'session':
      return { ...s, session: a.session }
    case 'response':
      return { ...s, lastResponse: a.response }
    case 'scenarioCase':
      return { ...s, scenarioCase: a.value }
    case 'munit':
      return { ...s, munit: a.value }
    case 'log':
      return { ...s, consoleLines: [...s.consoleLines, { id: ++lineId, level: a.level, text: a.text }].slice(-500) }
    case 'clearConsole':
      return { ...s, consoleLines: [] }
    case 'project': {
      const base = initial()
      return { ...base, project: a.project, saved: { ...a.project.files }, openTabs: a.open ? [a.open] : [], active: a.open ?? null, task: a.task ?? null, failure: a.failure ?? null, theme: s.theme, perspective: 'design' }
    }
    default:
      return s
  }
}

const Ctx = createContext(null)

// `start` opens a given project instead of the sample: { project, open }. `host` is the Platform Lab (see host.js).
export function StudioProvider({ children, start = null, host = null }) {
  const [state, dispatch] = useReducer(reducer, undefined, () => {
    const s = initial()
    if (start) {
      const open = start.open ?? Object.keys(start.project.files).find(isMuleFile) ?? null
      return { ...s, project: start.project, openTabs: open ? [open] : [], active: open, saved: { ...start.project.files }, ...(start.explorer === false && { explorer: false }), ...(start.palette === false && { palette: false }) }
    }
    return { ...s, saved: { ...s.project.files } }
  })
  // the host hears of every change of the files
  const onFiles = host?.onFiles
  useEffect(() => {
    onFiles?.(state.project.files)
  }, [state.project.files, onFiles])
  const cache = useRef(new Map()) // path -> { text, result }
  const stateRef = useRef(state)
  stateRef.current = state

  const designOf = useCallback((path) => {
    const text = stateRef.current.project.files[path]
    if (typeof text !== 'string') return { design: null, error: 'No such file' }
    const hit = cache.current.get(path)
    if (hit && hit.text === text) return hit.result
    let result
    try {
      // a Mule file with no flows yet (a new file, an empty test suite) is a valid file with an empty design
      result = /<mule[\s>/]/.test(text) && !/<(flow|sub-flow|error-handler)[\s>]/.test(text)
        ? { design: { flows: [] }, error: null }
        : { design: fromXml(text, { includeErrorHandlers: true }).design, error: null }
    } catch (e) {
      result = { design: null, error: e.message }
    }
    cache.current.set(path, { text, result })
    return result
  }, [])

  // ---- run and debug (see run.js) ----
  const logged = useRef(0)
  const flushLogs = useCallback((result, upTo) => {
    const lines = logsUpTo(result, upTo)
    for (let i = logged.current; i < lines.length; i++) dispatch({ type: 'log', level: lines[i].level, text: consoleLine(lines[i], i) })
    logged.current = Math.max(logged.current, lines.length)
  }, [])
  const finish = useCallback((result, trigger) => {
    flushLogs(result, -1)
    const r = result.response
    if (result.limit) dispatch({ type: 'log', level: 'WARN', text: result.limit })
    else if (result.error && !r) dispatch({ type: 'log', level: 'ERROR', text: `The flow ended with ${result.error.type}: ${result.error.description}` })
    dispatch({ type: 'response', response: { trigger, result, at: Date.now() } })
    dispatch({ type: 'session', session: null })
  }, [flushLogs])
  // send one request, message, file or tick to the running application
  const send = useCallback((trigger) => {
    const s = stateRef.current
    if (!s.running) return { error: 'The application is not running. Use Run > Run As > Mule Application.' }
    const design = projectDesign(s.project.files, designOf)
    const chosen = host?.task?.cases?.find((c) => c.label === s.scenarioCase)
    const result = execute(design, s.task ? taskScenario(s.task.problem, s.project.files) : scenarioOf(s.project.files, host?.task?.scenario ?? host?.scenario, chosen?.patch), trigger)
    logged.current = 0
    if (s.runMode === 'debug') {
      const at = nextBreak(result, s.breakpoints, 0)
      if (at >= 0) {
        flushLogs(result, at - 1)
        dispatch({ type: 'log', level: 'INFO', text: `Debugger stopped at a breakpoint in flow ${result.trace[at].flow}` })
        dispatch({ type: 'perspective', value: 'debug' })
        dispatch({ type: 'bottom', value: 'debugger' })
        dispatch({ type: 'select', id: result.trace[at].id, flowId: null })
        dispatch({ type: 'session', session: { result, index: at, trigger } })
        return { paused: true }
      }
    }
    finish(result, trigger)
    return { result }
  }, [designOf, finish, flushLogs, host])
  const moveTo = useCallback((to) => {
    const sess = stateRef.current.session
    if (!sess) return
    if (to < 0) return finish(sess.result, sess.trigger)
    flushLogs(sess.result, to - 1)
    dispatch({ type: 'select', id: sess.result.trace[to].id, flowId: null })
    dispatch({ type: 'session', session: { ...sess, index: to } })
  }, [finish, flushLogs])
  const debugResume = useCallback(() => {
    const sess = stateRef.current.session
    if (sess) moveTo(nextBreak(sess.result, stateRef.current.breakpoints, sess.index + 1))
  }, [moveTo])
  const debugStep = useCallback(() => {
    const sess = stateRef.current.session
    if (sess) moveTo(nextStop(sess.result, sess.index))
  }, [moveTo])
  const debugStop = useCallback(() => {
    if (!stateRef.current.session) return
    dispatch({ type: 'log', level: 'INFO', text: 'Debug session terminated. The request was abandoned.' })
    dispatch({ type: 'session', session: null })
  }, [])

  const api = useMemo(
    () => ({
      send,
      debugResume,
      debugStep,
      debugStop,
      openFile: (path) => dispatch({ type: 'open', path }),
      closeTab: (path) => dispatch({ type: 'close', path }),
      activate: (path) => dispatch({ type: 'activate', path }),
      setView: (path, view) => dispatch({ type: 'view', path, view }),
      setScenarioCase: (value) => dispatch({ type: 'scenarioCase', value }),
      select: (id, flowId) => dispatch({ type: 'select', id, flowId }),
      selectFlow: (id) => dispatch({ type: 'selectFlow', id }),
      setFile: (path, text) => dispatch({ type: 'file', path, text, at: Date.now() }),
      // The design that wrote the text is kept for that text, so the components keep their ids (the selection stays on the
      // component being edited). A text typed in the XML editor is read again, and its components get new ids.
      setDesign: (path, design, base) => {
        // the file keeps its global elements (configs, the global error handler): the canvas knows flows only
        const before = base ?? stateRef.current.project.files[path]
        const others = Object.entries(stateRef.current.project.files)
          .filter(([p]) => p !== path && /^src\/main\/mule\/.+\.xml$/.test(p))
          .map(([, content]) => content)
        const text = keepGlobals(toXml(design, { comment: false }), before, others)
        const old = cache.current.get(path)?.result?.design
        const { sharedHandlers: _onCanvas, ...rest } = design
        const kept = { ...rest, ...(old?.defaultHandler && { defaultHandler: old.defaultHandler }) }
        cache.current.set(path, { text, result: { design: kept, error: null } })
        dispatch({ type: 'file', path, text, at: Date.now() })
      },
      // a change to the global elements only: the design stays as it is, so the selected component stays selected
      setGlobals: (path, text, design) => {
        cache.current.set(path, { text, result: { design, error: null } })
        dispatch({ type: 'file', path, text, at: Date.now() })
      },
      undo: () => dispatch({ type: 'undo' }),
      redo: () => dispatch({ type: 'redo' }),
      deleteFile: (path) => dispatch({ type: 'delete', path }),
      renameFile: (from, to) => dispatch({ type: 'rename', from, to }),
      save: (paths) => dispatch({ type: 'save', paths }),
      setPerspective: (value) => dispatch({ type: 'perspective', value }),
      setBottom: (value) => dispatch({ type: 'bottom', value }),
      setMunit: (value) => dispatch({ type: 'munit', value }),
      setTheme: (value) => {
        try {
          localStorage.setItem(THEME_KEY, value)
        } catch {
          // storage unavailable: the theme still applies for this visit
        }
        dispatch({ type: 'theme', value })
      },
      toggle: (key) => dispatch({ type: 'toggle', key }),
      setRunning: (value, mode) => dispatch({ type: 'running', value, mode }),
      toggleBreakpoint: (id) => dispatch({ type: 'breakpoint', id }),
      clearBreakpoints: () => dispatch({ type: 'clearBreakpoints' }),
      log: (level, text) => dispatch({ type: 'log', level, text }),
      clearConsole: () => dispatch({ type: 'clearConsole' }),
      loadProject: (project) => dispatch({ type: 'project', project }),
      // open a build task: a new project with an empty Mule file, and the problem's simulated systems behind Run
      startTask: (problem) => {
        const p = taskProject(problem)
        dispatch({ type: 'project', project: p.project, open: p.open, task: { problem } })
      },
      // a failure of the Failure Lab: its broken XML is the file to fix
      startFailure: (sys, failure) => {
        const path = failurePath(failure, sys)
        const name = `${sys.id}-${failure.id}`
        const project = {
          name,
          files: {
            [path]: failureFile(failure),
            'src/main/resources/config.yaml': '',
            'pom.xml': `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>1.0.0-SNAPSHOT</version>\n  <packaging>mule-application</packaging>\n</project>\n`,
            'mule-artifact.json': '{\n  "minMuleVersion": "4.6.0"\n}\n',
          },
        }
        dispatch({ type: 'project', project, open: path, failure: { sys: sys.id, id: failure.id, path } })
      },
      closeTask: () => dispatch({ type: 'project', project: sampleProject() , open: 'src/main/mule/orders.xml' }),
      designOf,
    }),
    [designOf, send, debugResume, debugStep, debugStop],
  )
  const value = useMemo(() => ({ state, ...api }), [state, api])
  return createElement(Ctx.Provider, { value }, children)
}

export function useStudio() {
  const v = useContext(Ctx)
  if (!v) throw new Error('useStudio needs a StudioProvider')
  return v
}

// the view of the active file: XML files of src/main/mule open on the canvas, the others as text
export const isMuleFile = (path) => /^src\/(main\/mule|test\/munit)\/.+\.xml$/.test(path)
export const viewOf = (state, path) => state.views[path] ?? (isMuleFile(path) ? 'flow' : 'xml')
