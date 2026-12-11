import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { assetGroups, importSpec, markStudioTask, saveStudioFiles, setStudio } from '../../lab/platform.js'
import * as gh from '../../lab/github.js'
import { beforeLeaving } from './console-save.js'
import StudioPage from '../../studio/StudioPage.jsx'
import { autodiscoveryOf, studioFiles } from '../../studio/scaffold.js'

// the project is marked as one whose finished task still needs its commit (or not any more)
const withFlag = (s, name, needsCommit) => ({ ...s, studio: s.studio.map((p) => (p.name === name ? { ...p, needsCommit } : p)) })

// The layers of the running apps, by the ending of their names
const LAYERS = [
  ['Experience APIs', /-(exp-api|eapi)(-v\d+)?$/],
  ['Process APIs', /-(prc-api|papi)(-v\d+)?$/],
  ['System APIs', /-(sys-api|sapi)(-v\d+)?$/],
  ['Jobs and integrations', /./],
]
const grouped = (names) => {
  const left = new Set(names)
  return LAYERS.map(([label, re]) => {
    const list = [...left].filter((n) => re.test(n))
    list.forEach((n) => left.delete(n))
    return [label, list]
  }).filter(([, list]) => list.length)
}
// what the learner types into the code of a running app stays until the page is reloaded; nothing is deployed from it
const typed = new Map()

// In the practice console (no lab task) Studio also opens the code of every running app, chosen from a list above it.
export default function StudioInConsole(props) {
  const browsing = !props.state.studioTasks
  const [code, setCode] = useState(null)
  useEffect(() => {
    if (browsing) import('../../lab/app-code.json').then((m) => setCode(m.default))
  }, [browsing])
  if (!browsing) return <Studio {...props} />
  if (!code) return <p className="muted">Loading the code of the apps...</p>
  const { state, place, go } = props
  const own = state.studio.map((p) => p.name)
  const names = Object.keys(code).filter((n) => !own.includes(n))
  const picked = place.project && (code[place.project] || own.includes(place.project)) ? place.project : (own.at(-1) ?? names.find((n) => /-sys-api$/.test(n)) ?? names[0])
  const running = own.includes(picked) ? null : picked
  return (
    <div className="studio-browse">
      <div className="studio-pick">
        <label>
          Application{' '}
          <select value={picked} onChange={(e) => go({ project: e.target.value })}>
            {own.length > 0 && (
              <optgroup label="Your projects">
                {own.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </optgroup>
            )}
            {grouped(names).map(([label, list]) => (
              <optgroup key={label} label={label}>
                {list.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {running && <span>The code of a running app, to read and learn from. Changes here are not deployed.</span>}
      </div>
      <Studio {...props} key={picked} shown={running ? { name: running, files: typed.get(running) ?? code[running].files } : null} />
    </div>
  )
}

// Anypoint Studio inside the Platform Lab. A Studio project is the project of the lab (state.studio): File > Import makes
// it from an API published in Exchange, the files the learner edits are kept in it, API Autodiscovery in the main file
// becomes the autodiscovery of the project, and Team > Commit and Push builds the jar through the release pipeline.
function Studio({ state, update, place, go, shown }) {
  // With several projects, Studio opens the first one whose task is still open (not done, or not committed yet), chosen when
  // the page opens so the project does not change under the learner who has just finished its task. Else the last project.
  // (a task with noJar needs no commit)
  const [pending] = useState(() => state.studio.find((p) => state.studioTasks?.[p.assetId] && !(p.taskDone && (state.studioTasks[p.assetId].noJar || (p.jar && !p.needsCommit))))?.name)
  const project = shown ?? state.studio.find((p) => p.name === place.project) ?? state.studio.find((p) => p.name === pending) ?? state.studio.at(-1)
  const name = project?.name
  const live = useRef({ update, name })
  live.current = { update, name }
  const latest = useRef(null)
  const timer = useRef(null)

  // the lab's project takes the files and the autodiscovery that Studio holds now
  const mirror = useCallback((s, files, projectName) => {
    const p = s.studio.find((x) => x.name === (projectName ?? live.current.name))
    if (!p) return s
    let n = s
    if (JSON.stringify(p.files ?? null) !== JSON.stringify(files)) n = saveStudioFiles(n, p.name, files)
    const found = autodiscoveryOf(files, p.name)
    if (JSON.stringify(found) !== JSON.stringify(p.autodiscovery ?? null)) n = setStudio(n, p.name, { autodiscovery: found })
    return n
  }, [])

  // an edit that waits for the timer goes to the project it was made in, once: after that nothing is left to send, so a later
  // unmount (the lab started a step again) cannot put old files back into the restored project
  const send = useCallback(() => {
    clearTimeout(timer.current)
    const last = latest.current
    latest.current = null
    if (last) live.current.update((s) => mirror(s, last.files, last.name))
  }, [mirror])
  const onFiles = useCallback(
    (files) => {
      if (shown) {
        typed.set(shown.name, files)
        return
      }
      latest.current = { name: live.current.name, files }
      clearTimeout(timer.current)
      timer.current = setTimeout(send, 400)
    },
    [send, shown],
  )
  // an edit still waiting for the timer goes to the lab when Studio closes or the page unloads
  useEffect(() => {
    const done = beforeLeaving(send)
    return () => {
      done()
      send()
    }
  }, [send])

  const projectAssetId = project?.assetId
  // Studio is a window of its own: it opens maximized, and Restore Down puts it inside the console
  const [big, setBig] = useState(() => !shown && sessionStorage.getItem('studio-lab-window') !== 'restored')
  const resize = useCallback((value) => {
    sessionStorage.setItem('studio-lab-window', value ? 'maximized' : 'restored')
    setBig(value)
  }, [])
  const assets = useMemo(() => assetGroups(state).map((g) => ({ assetId: g[0].assetId, name: g[0].name, version: g[0].version })), [state])
  const host = useMemo(
    () => ({
      labBars: true, // the toolbar gets a button for the lab clock and the platform header
      window: { big, resize },
      assets,
      // a running app that is only being read has no repository to commit to
      hasProject: !shown && Boolean(name),
      jar: project?.jar ?? null,
      // the Studio task of the lab for this project: { xml } (the model answer), and whether it is done
      task: (projectAssetId && state.studioTasks?.[projectAssetId]) ?? null,
      taskDone: Boolean(project?.taskDone),
      // a task that is done waits for its Commit and Push: Studio opens it again until the commit is made
      finishTask: () => update((s) => withFlag(markStudioTask(s, name), name, true)),
      // the projects of the lab that have a task, to move from one to the other (the Task tab lists them when there are several)
      projects: state.studio.filter((p) => state.studioTasks?.[p.assetId]).map((p) => ({ name: p.name, done: Boolean(p.taskDone && (state.studioTasks[p.assetId].noJar || (p.jar && !p.needsCommit))) })),
      openProject: (to) => {
        // what the learner typed last goes to the project it belongs to before the other one opens
        send()
        go({ project: to })
      },
      onFiles,
      importApi: (assetId) => {
        update((s) => importSpec(s, assetId))
        go({ project: assetId })
      },
      commit: () => {
        clearTimeout(timer.current)
        const last = latest.current?.name === name ? latest.current : null
        latest.current = null
        update((s) => withFlag(gh.commitStudio(last ? mirror(s, last.files, name) : s, name), name, false))
      },
    }),
    [assets, name, project?.jar, projectAssetId, project?.taskDone, state.studio, state.studioTasks, onFiles, send, mirror, update, go, big, resize],
  )
  const start = useMemo(
    () => (project ? { project: { name: project.name, files: shown ? shown.files : studioFiles(project) }, open: project.open ?? `src/main/mule/${project.name}.xml` } : { project: { name: 'workspace', files: {} }, open: null }),
    // the project is read once, when Studio opens it: later changes of the lab state must not reset what the learner is editing
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [name],
  )

  return (
    <main className="pc-main pc-studio">
      <StudioPage key={name ?? 'none'} host={host} start={start} embedded={!big} />
    </main>
  )
}
