import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { assetGroups, importSpec, markStudioTask, saveStudioFiles, setStudio } from '../../lab/platform.js'
import * as gh from '../../lab/github.js'
import { beforeLeaving } from './console-save.js'
import StudioPage from '../../studio/StudioPage.jsx'
import { autodiscoveryOf, studioFiles } from '../../studio/scaffold.js'

// Anypoint Studio inside the Platform Lab. A Studio project is the project of the lab (state.studio): File > Import makes
// it from an API published in Exchange, the files the learner edits are kept in it, API Autodiscovery in the main file
// becomes the autodiscovery of the project, and Team > Commit and Push builds the jar through the release pipeline.
export default function StudioInConsole({ state, update, place, go }) {
  // With several projects, Studio opens the first one whose task is still open (not done, or not committed yet), chosen when
  // the page opens so the project does not change under the learner who has just finished its task. Else the last project.
  // (a task with noJar needs no commit)
  const [pending] = useState(() => state.studio.find((p) => state.studioTasks?.[p.assetId] && !(p.taskDone && (p.jar || state.studioTasks[p.assetId].noJar)))?.name)
  const project = state.studio.find((p) => p.name === place.project) ?? state.studio.find((p) => p.name === pending) ?? state.studio.at(-1)
  const name = project?.name
  const live = useRef({ update, name })
  live.current = { update, name }
  const latest = useRef(null)
  const timer = useRef(null)

  // the lab's project takes the files and the autodiscovery that Studio holds now
  const mirror = useCallback((s, files) => {
    const p = s.studio.find((x) => x.name === live.current.name)
    if (!p) return s
    let n = s
    if (JSON.stringify(p.files ?? null) !== JSON.stringify(files)) n = saveStudioFiles(n, p.name, files)
    const found = autodiscoveryOf(files, p.name)
    if (JSON.stringify(found) !== JSON.stringify(p.autodiscovery ?? null)) n = setStudio(n, p.name, { autodiscovery: found })
    return n
  }, [])

  const onFiles = useCallback(
    (files) => {
      latest.current = files
      clearTimeout(timer.current)
      timer.current = setTimeout(() => live.current.update((s) => mirror(s, files)), 400)
    },
    [mirror],
  )
  // an edit still waiting for the timer goes to the lab when Studio closes or the page unloads
  useEffect(() => {
    const flush = () => {
      clearTimeout(timer.current)
      const files = latest.current
      if (files) live.current.update((s) => mirror(s, files))
    }
    const done = beforeLeaving(flush)
    return () => {
      done()
      flush()
    }
  }, [mirror])

  const projectAssetId = project?.assetId
  // Studio is a window of its own: it opens maximized, and Restore Down puts it inside the console
  const [big, setBig] = useState(() => sessionStorage.getItem('studio-lab-window') !== 'restored')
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
      hasProject: Boolean(name),
      jar: project?.jar ?? null,
      // the Studio task of the lab for this project: { xml } (the model answer), and whether it is done
      task: (projectAssetId && state.studioTasks?.[projectAssetId]) ?? null,
      taskDone: Boolean(project?.taskDone),
      finishTask: () => update((s) => markStudioTask(s, name)),
      onFiles,
      importApi: (assetId) => {
        update((s) => importSpec(s, assetId))
        go({ project: assetId })
      },
      commit: () => {
        clearTimeout(timer.current)
        update((s) => gh.commitStudio(latest.current ? mirror(s, latest.current) : s, name))
      },
    }),
    [assets, name, project?.jar, projectAssetId, project?.taskDone, state.studioTasks, onFiles, mirror, update, go, big, resize],
  )
  const start = useMemo(
    () => (project ? { project: { name: project.name, files: studioFiles(project) }, open: project.open ?? `src/main/mule/${project.name}.xml` } : { project: { name: 'workspace', files: {} }, open: null }),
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
