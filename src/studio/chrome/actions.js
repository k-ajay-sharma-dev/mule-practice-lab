// Actions shared by the menu bar, the toolbar and the keyboard: run, debug, stop, save, new file.
import { useStudio } from '../store.js'

export function useActions() {
  const s = useStudio()
  const { state } = s
  const name = state.project.name

  const startLines = () => {
    s.log('INFO', 'Starting Mule runtime 4.6.0 ...')
    s.log('INFO', `Deploying app '${name}'`)
    s.log('INFO', `Started app '${name}'`)
    s.log('INFO', 'Listening on http://0.0.0.0:8081/')
  }
  const saveAll = () => s.save(Object.keys(state.dirty).filter((p) => state.dirty[p]))
  const saveActive = () => {
    if (state.active) s.save([state.active])
  }
  const run = () => {
    if (state.running) return
    saveAll()
    s.setRunning(true)
    s.setBottom('console')
    startLines()
  }
  const debug = () => {
    if (state.running) return
    saveAll()
    s.setRunning(true)
    s.setPerspective('debug')
    s.setBottom('console')
    s.log('DEBUG', 'Debugger attached on port 6666')
    startLines()
  }
  const stop = () => {
    if (!state.running) return
    s.setRunning(false)
    s.log('INFO', 'Application stopped')
  }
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
    s.setFile(file, '<?xml version="1.0" encoding="UTF-8"?>\n<mule/>\n')
    s.openFile(file)
  }
  const closeAll = () => [...state.openTabs].forEach((p) => s.closeTab(p))
  const hasDirty = Object.values(state.dirty).some(Boolean)
  return { ...s, run, debug, stop, saveAll, saveActive, newConfig, closeAll, hasDirty }
}
