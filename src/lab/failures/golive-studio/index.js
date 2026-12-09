// Anypoint Studio inside the Brightmart go-live labs. golive.lab.js holds the console steps; each part gets its Studio
// steps from its own file here (part-01.js ... part-16.js), so the parts can be worked on without touching one another.
//
// A part file default-exports null (no Studio yet) or a spec:
//   {
//     start(state) -> state     the lab's start state with its Studio project(s): state.studio, state.studioTasks, files
//     steps: [{ after, step }]  Studio steps put into the lab. `after` is the title (or part of the title) of the existing
//                               step that the new one follows, or -1 for the very start. Steps with the same `after` keep
//                               the order they are listed in. `step` is { title, how, code?, done(state) } like any step
//     solve(state) -> state     what a learner's Studio work does to the state; it runs after the lab's own solve()
//   }
// The questions of a lab are listed by step number in `answers`; the numbers are moved to follow the new steps.
import p01 from './part-01.js'
import p02 from './part-02.js'
import p03 from './part-03.js'
import p04 from './part-04.js'
import p05 from './part-05.js'
import p06 from './part-06.js'
import p07 from './part-07.js'
import p08 from './part-08.js'
import p09 from './part-09.js'
import p10 from './part-10.js'
import p11 from './part-11.js'
import p12 from './part-12.js'
import p13 from './part-13.js'
import p14 from './part-14.js'
import p15 from './part-15.js'
import p16 from './part-16.js'

const SPECS = { 'p-golive-1': p01, 'p-golive-2': p02, 'p-golive-3': p03, 'p-golive-4': p04, 'p-golive-5': p05, 'p-golive-6': p06, 'p-golive-7': p07, 'p-golive-8': p08, 'p-golive-9': p09, 'p-golive-10': p10, 'p-golive-11': p11, 'p-golive-12': p12, 'p-golive-13': p13, 'p-golive-14': p14, 'p-golive-15': p15, 'p-golive-16': p16 }

// Studio in the console opens the first project whose task is open, so the projects are listed in the order of the Studio steps
// of the part (a project that no Studio step names keeps its place after them)
function inStudioOrder(state, studioSteps) {
  if (!state.studio?.length) return state
  const names = []
  for (const step of studioSteps) {
    const text = `${step.title} ${step.how}`
    const found = state.studio.map((p) => [text.indexOf(p.name), p.name]).filter(([at]) => at >= 0).sort((x, y) => x[0] - y[0])
    for (const [, name] of found) if (!names.includes(name)) names.push(name)
  }
  const rank = (p) => (names.includes(p.name) ? names.indexOf(p.name) : names.length)
  return { ...state, studio: state.studio.map((p, i) => [p, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(([p]) => p) }
}

export function withStudio(lab) {
  const spec = SPECS[lab.id]
  if (!spec) return lab
  const position = (after) => {
    if (after === -1) return -1
    const at = lab.steps.findIndex((s) => s.title === after || s.title.includes(after))
    if (at < 0) throw new Error(`${lab.id}: no step "${after}" for a Studio step to follow`)
    return at
  }
  // the new steps after each old one, in the order of the list
  const added = new Map()
  for (const { after, step } of spec.steps ?? []) added.set(position(after), [...(added.get(position(after)) ?? []), step])
  const steps = [...(added.get(-1) ?? [])]
  const moved = {}
  lab.steps.forEach((step, i) => {
    moved[i] = steps.length
    steps.push(step, ...(added.get(i) ?? []))
  })
  const own = new Set((spec.steps ?? []).map((x) => x.step))
  const answers = lab.answers && Object.fromEntries(Object.entries(lab.answers).map(([i, v]) => [moved[i], v]))
  return {
    ...lab,
    steps,
    ...(answers && { answers }),
    start: () => inStudioOrder(spec.start ? spec.start(lab.start()) : lab.start(), steps.filter((s) => own.has(s))),
    solve: (start) => (spec.solve ? spec.solve(lab.solve(start)) : lab.solve(start)),
  }
}
