// Copy for AI is built for every problem and every Platform Lab, with every choice of its menu.
import { createServer } from 'vite'

const memory = new Map()
globalThis.localStorage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) }

const server = await createServer({ server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'silent', optimizeDeps: { noDiscovery: true } })
const { problems, loadProblem } = await server.ssrLoadModule('/src/data/problems.js')
const { exerciseOf } = await server.ssrLoadModule('/src/data/exercises.js')
const { buildPrompt, promptKinds } = await server.ssrLoadModule('/src/study/ai-prompt.js')
const { PLATFORM_LABS } = await server.ssrLoadModule('/src/lab/platform-labs.js')
const { labPrompt, LAB_KINDS } = await server.ssrLoadModule('/src/study/lab-prompt.js')

const bad = []
let built = 0
const check = (where, text) => {
  built++
  if (!text || text.length < 80 || /\[object Object\]|\bundefined\b\n/.test(text.slice(0, 300))) bad.push(`${where}: looks empty or broken`)
}
for (const meta of problems) {
  try {
    const problem = await loadProblem(meta.id)
    for (const kind of promptKinds(exerciseOf(problem))) check(`${meta.id} ${kind.key}`, buildPrompt(problem, {}, kind.key))
    const only = buildPrompt(problem, {}, 'question')
    if (/<my_work>|<my_plan>/.test(only)) bad.push(`${meta.id}: the question alone carries work`)
  } catch (e) {
    bad.push(`${meta.id}: ${e.message}`)
  }
}
for (const lab of PLATFORM_LABS) {
  try {
    const state = lab.start()
    for (const kind of LAB_KINDS) check(`${lab.id} ${kind.key}`, labPrompt({ lab, done: lab.steps.map(() => false), answers: {}, state }, kind.key))
  } catch (e) {
    bad.push(`${lab.id}: ${e.message}`)
  }
}
await server.close()
if (bad.length) {
  console.log(bad.slice(0, 20).join('\n'))
  console.log(`${bad.length} problems`)
  process.exit(1)
}
console.log(`Copy for AI built ${built} times for ${problems.length} problems and ${PLATFORM_LABS.length} labs.`)
