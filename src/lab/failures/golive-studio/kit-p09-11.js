// What go-live parts 9 to 11 share for their Studio steps: a project at a stage of its code gets a task (the checks on its
// files), the step is done when the task is done and the project was committed that day, and a solved lab has done both.
import { commitStudio } from '../../github.js'
import { loosened } from '../../loosen.js'
import { markStudioTask, saveStudioFiles } from '../../platform.js'
import { filesOf, ph } from './code-p09-11.js'

export { chk } from '../../studio-project/kit.js'
export { ph }

const esc = (key) => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// the pattern for a property in code: ${key}, or p('key') inside an expression
export const prop = (key) => `(?:${esc(ph(key))}|p\\('${esc(key)}'\\))`
// the Headers of an HTTP Request holding the property: the canvas writes them inside CDATA, a hand written file may not
export const inHeaders = (key) => '<http:headers>(?:<!\\[CDATA\\[)?[^<]*' + prop(key)
// the pattern for ${key} only
export const holder = (key) => esc(ph(key))

// the lab's start state with the files of the stage in a project (no task)
export function withFiles(state, name, stage) {
  const s = structuredClone(state)
  const p = s.studio.find((x) => x.name === name)
  p.files = filesOf(p, stage)
  return s
}

// Studio opens the first project whose task is open, so the projects are listed in the order of the steps of the part
export function inOrder(state, names) {
  const rank = (p) => (names.includes(p.name) ? names.indexOf(p.name) : names.length)
  return { ...state, studio: [...state.studio].sort((a, b) => rank(a) - rank(b)) }
}

// the lab's start state with a task for a project: its files at `stage`, the model answer is the files at `after`
export function withTask(state, name, { stage, after = stage + 1, title, brief, checks }) {
  const s = withFiles(state, name, stage)
  const p = s.studio.find((x) => x.name === name)
  delete p.taskDone
  s.studioTasks = { ...s.studioTasks, [name]: { title, hints: true, doneText: 'The project is changed. The task is done.', brief, checks: loosened(checks), fixed: '', fixedFiles: filesOf(p, after) } }
  return s
}

// the task is done and the project was committed since `since`, so the jar that Runtime Manager deploys has the change
export function studioDone(s, name, since) {
  const p = s.studio?.find((x) => x.name === name)
  if (!p?.taskDone) return false
  const repo = p.pkg && p.pkg !== 'api' ? p.pkg : name
  return (s.github?.repos?.[repo]?.commits ?? []).some((c) => c.t >= since)
}

export const studioStep = ({ name, title, how, since }) => ({ title, how, done: (s) => studioDone(s, name, since) })

// what the learner does in Studio: the files of the model answer, the task done, the project committed
export function solveTask(state, name, after) {
  const p = state.studio.find((x) => x.name === name)
  return commitStudio(markStudioTask(saveStudioFiles(state, name, filesOf(p, after)), name), name)
}
