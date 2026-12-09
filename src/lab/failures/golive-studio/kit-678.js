// Helpers of the Studio tasks of go-live parts 6, 7 and 8 (see index.js for the shape of a part file).
// A small task is a Studio project of the lab (state.studio) and its task (state.studioTasks[project name]): a brief, and the
// lines that tick when the files of the project meet them, as the troubleshooting labs have (lab/studio-fix.js). Every line
// is a check on the Mule files of the project, config.yaml or the other files; `fixedFiles` is the model answer, which only
// feeds the "How to do it" under each line. Only the settings of the day are in a task, nothing else.
import { chk } from '../../studio-project/kit.js'
import { loosened } from '../../loosen.js'
import { wrapMule } from '../../../studio/lab-task.js'
import { commitStudio } from '../../github.js'
import { markStudioTask } from '../../platform.js'

export { chk }
export const M = 'src/main/mule/'
export const RES = 'src/main/resources/'
// `@{name}` stands for a property placeholder in the model answers
export const X = (s) => wrapMule(s.replace(/@\{/g, '${'))
export const EMPTY = X('')

const POM = (name) => `<project>\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>com.brightmart</groupId>\n  <artifactId>${name}</artifactId>\n  <version>1.0.0</version>\n  <packaging>mule-application</packaging>\n</project>\n`

// The Studio project of an app of the go-live: its name is the package of the app, so the jar that Commit and Push builds is
// the one the console deploys. `main` is the flow file the learner starts in; global.xml is empty, for the Global Elements.
export const projectOf = (name, main, yaml = 'http:\n  port: "8081"\n') => ({
  name,
  assetId: name,
  version: '1.0.0',
  raml: '',
  pkg: name,
  autodiscovery: null,
  jar: null,
  files: {
    [`${M}${name}.xml`]: X(main),
    [`${M}global.xml`]: EMPTY,
    [`${RES}config.yaml`]: yaml,
    'pom.xml': POM(name),
    'mule-artifact.json': '{\n  "minMuleVersion": "4.6.0"\n}\n',
  },
})

const WHERE = 'Make each change in the file the line names. Global elements are made in the Global Elements tab of the file (Create), a flow in the canvas or in the Configuration XML tab. The canvas keeps the settings it has no field for.'

// the task of a project; hints puts "How to do it" under each line, read from the model answer
export const taskOf = ({ title, brief, checks, files, countText = 'settings in place', doneText = 'Every setting is in place. The task is done.' }) => ({
  title,
  brief: `${brief}\n\n${WHERE}`,
  checks: loosened(checks),
  fixed: '',
  fixedFiles: files,
  hints: true,
  countText,
  doneText,
})

// the lab's start state with the Studio projects and their tasks. `drop` names the packages whose ready-made jar leaves the
// list of files: the jar of that app now comes from the commit in Studio.
export function startWith(state, { projects = [], tasks = {}, drop = [] }) {
  return {
    ...state,
    studio: [...(state.studio ?? []).filter((p) => !projects.some((x) => x.name === p.name)), ...projects],
    studioTasks: { ...(state.studioTasks ?? {}), ...tasks },
    jars: (state.jars ?? []).filter((j) => !drop.includes(typeof j === 'string' ? j : j.pkg)),
  }
}

// a step is done when the task of each project is done and the project is committed (the jar is built)
export const committed = (s, names) => names.every((n) => Boolean(s.studio?.find((p) => p.name === n)?.taskDone && s.studio.find((p) => p.name === n).jar))

// what the learner's Studio work does to the state: the task is done and the project is committed
export const solved = (s, names) => names.reduce((n, name) => commitStudio(markStudioTask(n, name), name), s)

// ---------- patterns for the checks ----------

// a property in config.yaml, nested (a: b: value) or flat (a.b: value); `value` is a regular expression
export const yamlKey = (path, value) => {
  const parts = path.split('.')
  const last = parts.at(-1)
  const head = parts.slice(0, -1)
  const Q = `["']?`
  const sibling = `(?:\\s+[\\w.]+:\\s*(?:"[^"]*"|'[^']*'|[^\\s"']*))*?\\s+`
  const end = `${Q}(?:\\s|$)`
  const nested = head.length ? `${head.map((h) => `${h}:`).join(sibling)}${sibling}${last}:\\s*${Q}${value}${end}` : `${last}:\\s*${Q}${value}${end}`
  return `(?:${nested}|${path.replace(/\./g, '\\.')}:\\s*${Q}${value}${end})`
}
// every one of these properties is in the file
export const yamlAll = (list) => `^${list.map(([path, value]) => `(?=.*?${yamlKey(path, value)})`).join('')}`
// <tag with all of these attributes, in any order>
export const tagWith = (tag, ...attrs) => `<${tag}\\s` + attrs.map((a) => `(?=[^>]*${a})`).join('')
// inside one element, in any order: <open ...> that holds every one of the parts before its closing tag
export const holding = (open, close, ...parts) => `${open}(?![\\w-])${parts.map((p) => `(?=(?:(?!${close}).)*?${p})`).join('')}`
// every one of these patterns is somewhere in the file
export const allOf = (...patterns) => `^${patterns.map((p) => `(?=.*?${p})`).join('')}`
export const ph = (name) => `\\$\\{${name.replace(/\./g, '\\.')}\\}`
