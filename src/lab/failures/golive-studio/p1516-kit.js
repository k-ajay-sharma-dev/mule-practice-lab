// What go-live parts 15 and 16 share for their Studio work: the three API projects of the go-live (notifications-sys-api,
// orders-prc-api, web-shop-exp-api) get files the way a team has them, a Studio task (state.studioTasks) with the lines the
// Task tab ticks, and the commit that builds the jar. The shape is the fix task of studio-fix.js: the project holds what
// still has to change, and each line of the task ticks when the files meet it.
import { commitStudio } from '../../github.js'
import { loosened } from '../../loosen.js'
import { markStudioTask, saveStudioFiles } from '../../platform.js'
import { chk } from '../../studio-project/kit.js'
import { wrapMule } from '../../../studio/lab-task.js'
import { studioFiles } from '../../../studio/scaffold.js'

export { chk }
export const G_FIX = 'Change this'
export const G_KEEP = 'Keep what works'
export const YAML = 'src/main/resources/config.yaml'
export const GLOBAL = 'src/main/mule/global.xml'
export const LOG4J = 'src/main/resources/log4j2.xml'
export const mainOf = (name) => `src/main/mule/${name}.xml`

// the flow of the APIkit scaffold with this name, swapped for another text
const swapFlow = (xml, flowName, text) => {
  const at = xml.indexOf(`<flow name="${flowName}">`)
  if (at < 0) throw new Error(`no flow ${flowName} in the scaffold`)
  const end = xml.indexOf('</flow>', at) + '</flow>'.length
  return xml.slice(0, at) + text + xml.slice(end)
}

// the main file of a project: the APIkit scaffold with the namespaces of the connectors, API Autodiscovery of the project
// (apiId as given) and the flows swapped for the ones of the team
export function mainFile(project, { namespaces = [], apiId = '${api.id}', flows = {} } = {}) {
  let xml = studioFiles({ ...project, files: undefined })[mainOf(project.name)]
  for (const [name, text] of Object.entries(flows)) xml = swapFlow(xml, name, text)
  const ns = namespaces.map((p) => `\n      xmlns:${p}="http://www.mulesoft.org/schema/mule/${p}"`).join('')
  xml = xml.replace('\n      xmlns:doc=', `${ns}\n      xmlns:doc=`)
  const ad = `  <api-gateway:autodiscovery apiId="${apiId}" flowRef="${project.name}-main" doc:name="API Autodiscovery"/>\n\n`
  return xml.replace(`  <flow name="${project.name}-main">`, `${ad}  <flow name="${project.name}-main">`)
}

// the project of the go-live with the files of the task: { ...project, files, jar: null }. The jar is built again by the
// commit of the learner.
export function withFiles(project, files) {
  const base = studioFiles({ ...project, files: undefined })
  return { ...project, files: { ...base, ...files }, jar: null }
}

// One Studio task of a part. `files(project)` are the files of the project as the task finds them, `fix(files)` the files
// that change and `fixedFiles(project)` their text once done. The spec of a part is { start, solve } as index.js wants it.
export function studioTasks(tasks) {
  const of = (name) => tasks.find((t) => t.name === name)
  return {
    start(state) {
      const s = structuredClone(state)
      s.studioTasks = { ...s.studioTasks }
      s.studio = s.studio.map((p) => {
        const t = of(p.name)
        if (!t) return p
        s.studioTasks[p.name] = { title: t.title, brief: t.brief, checks: loosened(t.checks), fixed: '', fixedFiles: t.fixed(p), doneText: t.doneText, countText: t.countText ?? 'conditions met' }
        return withFiles(p, t.files(p))
      })
      return s
    },
    solve(state) {
      let s = state
      for (const t of tasks) {
        const p = s.studio.find((x) => x.name === t.name)
        s = commitStudio(markStudioTask(saveStudioFiles(s, t.name, { ...p.files, ...t.fixed(p) }), t.name), t.name)
      }
      return s
    },
  }
}

// the step of the lab: short, and only about the one thing the task is about. The lines stay in the Task tab of Studio.
export const studioStep = ({ title, name, about }) => ({
  title,
  how: `Open Anypoint Studio from the console menu and do the task of the project ${name} in its Task tab: ${about}. Then Project, Team, Commit and Push.`,
  done: (s) => {
    const p = s.studio?.find((x) => x.name === name)
    return Boolean(p?.taskDone && p.jar)
  },
})

export { wrapMule }
