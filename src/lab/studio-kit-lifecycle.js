// Small Studio tasks of the "Full life cycle" labs and of the first go-live parts. A task is a Studio project with the
// files as a team leaves them, a brief for the Task tab and a list of checks on the files; each check ticks when the files
// of the project match. The step in the lab's panel stays short: the detail lives only in the Task tab of Studio.
//   projectOf({ name, pkg?, files })   the Studio project (state.studio) with its Mule files and its config.yaml
//   taskOf({ title, brief, checks, fixedFiles })   the task (state.studioTasks[name]); fixedFiles is the model answer that
//                                      "How to do it" shows under a line of the list
//   withProject(state, project, task)  the lab's start state with the project and its task
//   studioDone(name, { commit })       the step is done when the task is done (and the project is committed: the jar exists)
//   solveProject(state, name, { commit })   what a learner's Studio work does to the state
import { autodiscoveryOf, studioFiles } from '../studio/scaffold.js'
import { wrapMule } from '../studio/lab-task.js'
import { commitStudio } from './github.js'
import { loosened } from './loosen.js'
import { markStudioTask, saveStudioFiles, setStudio } from './platform.js'
import { chk } from './studio-project/kit.js'

export { chk, wrapMule }

// the pattern of a property placeholder, and of a protected one
export const P = (k) => `\\$\\{${k.replace(/\./g, '\\.')}\\}`
export const S = (k) => `\\$\\{secure::${k.replace(/\./g, '\\.')}\\}`

export const MAIN = (name) => `src/main/mule/${name}.xml`
export const GLOBAL = 'src/main/mule/global.xml'
export const YAML = 'src/main/resources/config.yaml'
export const LOG4J = 'src/main/resources/log4j2.xml'

const POM = (name) => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>1.0.0</version>\n  <packaging>mule-application</packaging>\n</project>\n`

export const projectOf = ({ name, pkg, files }) => ({
  name,
  assetId: name,
  version: '1.0.0',
  raml: '',
  autodiscovery: null,
  jar: null,
  ...(pkg && { pkg }),
  files: { [YAML]: 'http:\n  port: "8081"\n', 'pom.xml': POM(name), 'mule-artifact.json': '{\n  "minMuleVersion": "4.6.0"\n}\n', ...files },
})

const WHERE = 'Use the Global Elements tab and the Properties view of each component. The Configuration XML tab is for what has no field. The lines of the list tick when the files meet them.'

export const taskOf = ({ title, brief, checks, fixedFiles, doneText, countText, commit = true }) => ({
  title,
  ...(!commit && { noJar: true }),
  brief: `${brief}\n\n${WHERE}`,
  checks: loosened(checks),
  fixed: '',
  fixedFiles,
  hints: true,
  ...(doneText && { doneText }),
  ...(countText && { countText }),
})

export const withProject = (s, project, task) => ({
  ...s,
  studio: [...(s.studio ?? []).filter((p) => p.name !== project.name), project],
  studioTasks: { ...s.studioTasks, [project.name]: task },
})

// the jar of the package comes from Studio only (Commit and Push), not from the list of ready made files
export const withoutJar = (s, pkg) => ({ ...s, jars: (s.jars ?? []).filter((j) => (typeof j === 'string' ? j : j.pkg) !== pkg) })

export const studioDone = (name, { commit = true } = {}) => (s) => {
  const p = s.studio?.find((x) => x.name === name)
  return Boolean(p?.taskDone && (!commit || p.jar))
}

// the learner's finished work: the files of the model answer, the task ticked, and the commit that builds the jar
export function solveProject(s, name, { commit = true, files } = {}) {
  const p = s.studio.find((x) => x.name === name)
  const done = { ...studioFiles(p), ...(files ?? s.studioTasks[name].fixedFiles) }
  let next = saveStudioFiles(s, name, done)
  next = setStudio(next, name, { autodiscovery: autodiscoveryOf(done, name) })
  next = markStudioTask(next, name)
  return commit ? commitStudio(next, name) : next
}
